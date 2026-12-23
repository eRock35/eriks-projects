// The sky over one place: where the space stations are, when they fly over
// and whether you will see them, plus the Sun, the Moon and the planets.
//
// Everything here is arithmetic on public data - no model, no guessing:
//
//   - satellites: SGP4 (satellite.js) on the orbital elements CelesTrak
//     publishes. CelesTrak now serves those as OMM records (CSV); SGP4 in
//     satellite.js 5 reads two-line elements, so `ommToTle` writes the two
//     lines from the record, checksum included (`test/run.js` round-trips a
//     published TLE through it, column for column);
//   - the Sun, the Moon and the planets: astronomy-engine;
//   - "can I see it": the satellite above 10 degrees, the Sun at least 6
//     degrees below your horizon (it is dark enough), and the satellite
//     itself in sunlight - outside the cylinder of Earth's shadow. That is
//     the same test the big pass-prediction sites use;
//   - brightness: the standard magnitude for the object at 1,000 km, made
//     fainter with distance and with the phase angle (a diffuse sphere).
//     It is an estimate, and labelled as one.

const satellite = require('satellite.js');
const Astronomy = require('astronomy-engine');

const RAD = Math.PI / 180;
const DEG = 180 / Math.PI;
const EARTH_R = 6378.137; // km
const AU_KM = 149597870.7;

/* ------------------------------------------------------------------ *
 * Orbital elements: CelesTrak's CSV (OMM keywords) to two-line elements
 * ------------------------------------------------------------------ */

/** CSV with a header row; columns are found by name, never by position. */
function parseOmmCsv(text) {
  const lines = String(text || '').replace(/\r/g, '').split('\n').filter((l) => l.trim());
  if (lines.length < 2) return [];
  const head = lines[0].split(',').map((h) => h.trim().toUpperCase());
  const out = [];
  for (const line of lines.slice(1)) {
    const cells = splitCsv(line);
    if (cells.length < head.length - 2) continue;
    const rec = {};
    head.forEach((h, i) => { rec[h] = cells[i] === undefined ? '' : cells[i].trim(); });
    if (!rec.NORAD_CAT_ID || !rec.EPOCH || !rec.MEAN_MOTION) continue;
    out.push(rec);
  }
  return out;
}

function splitCsv(line) {
  const out = [];
  let cur = '';
  let q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) {
      if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') q = false; else cur += c;
    } else if (c === '"') q = true;
    else if (c === ',') { out.push(cur); cur = ''; } else cur += c;
  }
  out.push(cur);
  return out;
}

function checksum(line68) {
  let sum = 0;
  for (const ch of line68) {
    if (ch >= '0' && ch <= '9') sum += Number(ch);
    else if (ch === '-') sum += 1;
  }
  return String(sum % 10);
}

/** " 12345-3" - the TLE's assumed-decimal exponent field (8 characters). */
function expField(x) {
  const v = Number(x) || 0;
  if (v === 0) return ' 00000-0';
  const sign = v < 0 ? '-' : ' ';
  let e = Math.floor(Math.log10(Math.abs(v))) + 1;
  let m = Math.round((Math.abs(v) / 10 ** e) * 1e5);
  if (m >= 1e5) { m = Math.round(m / 10); e += 1; }
  const es = e < 0 ? '-' : '+';
  return `${sign}${String(m).padStart(5, '0')}${es}${Math.min(9, Math.abs(e))}`;
}

/** " .00001234" / "-.00001234" - first derivative of mean motion (10 chars). */
function ndotField(x) {
  const v = Number(x) || 0;
  const s = Math.abs(v).toFixed(8); // "0.00001234"
  return `${v < 0 ? '-' : ' '}${s.slice(1)}`;
}

function fixed(x, width, places) {
  return Number(x).toFixed(places).padStart(width, ' ');
}

/** OMM record (CelesTrak CSV row) -> [line1, line2]. Five-digit catalog
 *  numbers only: the objects this app follows all have one. */
function ommToTle(r) {
  const cat = String(parseInt(r.NORAD_CAT_ID, 10));
  if (!/^\d{1,5}$/.test(cat)) throw new Error('catalog number does not fit a TLE');
  // Six numbers make an orbit. One that is missing or not a number would be
  // printed as "NaN" and read back as an orbit that is never anywhere.
  for (const k of ['MEAN_MOTION', 'ECCENTRICITY', 'INCLINATION', 'RA_OF_ASC_NODE', 'ARG_OF_PERICENTER', 'MEAN_ANOMALY']) {
    if (r[k] === null || r[k] === undefined || String(r[k]).trim() === '' || !Number.isFinite(Number(r[k]))) throw new Error('bad elements');
  }
  if (!(Number(r.MEAN_MOTION) > 0 && Number(r.MEAN_MOTION) < 20) || !(Number(r.ECCENTRICITY) >= 0 && Number(r.ECCENTRICITY) < 1)) throw new Error('bad elements');
  // Parsed by hand: Date would drop the microseconds CelesTrak publishes.
  const em = /^(\d{4})-(\d\d)-(\d\d)T(\d\d):(\d\d):(\d\d(?:\.\d+)?)Z?$/.exec(String(r.EPOCH).trim());
  if (!em) throw new Error('bad epoch');
  const y = Number(em[1]);
  const dayStart = Date.UTC(y, Number(em[2]) - 1, Number(em[3]));
  const doyInt = Math.round((dayStart - Date.UTC(y, 0, 1)) / 86400000) + 1;
  const frac = (Number(em[4]) * 3600 + Number(em[5]) * 60 + Number(em[6])) / 86400;
  const epoch = `${String(y % 100).padStart(2, '0')}${(doyInt + frac).toFixed(8).padStart(12, '0')}`;
  // International designator: "1998-067A" -> "98067A  ".
  let intl = '';
  const m = /^(\d{4})-(\d{3})([A-Z]{0,3})$/.exec(String(r.OBJECT_ID || '').trim());
  if (m) intl = `${m[1].slice(2)}${m[2]}${m[3]}`;
  intl = intl.padEnd(8, ' ');
  const cls = (r.CLASSIFICATION_TYPE || 'U').slice(0, 1);
  const elset = String(parseInt(r.ELEMENT_SET_NO || '999', 10) % 10000).padStart(4, ' ');
  const l1 = `1 ${cat.padStart(5, '0')}${cls} ${intl} ${epoch} ${ndotField(r.MEAN_MOTION_DOT)} ${expField(r.MEAN_MOTION_DDOT)} ${expField(r.BSTAR)} 0 ${elset}`;
  const ecc = Math.round(Number(r.ECCENTRICITY) * 1e7);
  const rev = String(parseInt(r.REV_AT_EPOCH || '0', 10) % 100000).padStart(5, ' ');
  const l2 = `2 ${cat.padStart(5, '0')} ${fixed(r.INCLINATION, 8, 4)} ${fixed(r.RA_OF_ASC_NODE, 8, 4)} ${String(ecc).padStart(7, '0')} ${fixed(r.ARG_OF_PERICENTER, 8, 4)} ${fixed(r.MEAN_ANOMALY, 8, 4)} ${fixed(r.MEAN_MOTION, 11, 8)}${rev}`;
  return [l1 + checksum(l1), l2 + checksum(l2)];
}

/** satrec from an OMM record, with the record's own name and epoch. */
function satFromOmm(r) {
  const [l1, l2] = ommToTle(r);
  const rec = satellite.twoline2satrec(l1, l2);
  if (rec.error) throw new Error(`SGP4 refused the elements (${rec.error})`);
  return { id: Number(r.NORAD_CAT_ID), name: String(r.OBJECT_NAME || '').trim(), epoch: r.EPOCH, rec, tle: [l1, l2] };
}

/** satrec from the two printed lines, as a second source hands them over.
 *  They must be the named satellite's own lines, whole, with good checksums:
 *  what comes back from someone else's service is checked before SGP4 sees it. */
function satFromTle(id, name, line1, line2) {
  if (typeof line1 !== 'string' || typeof line2 !== 'string') throw new Error('bad elements');
  const a = line1.trimEnd();
  const b = line2.trimEnd();
  if (a.length !== 69 || b.length !== 69 || !/^1 [\x20-\x7e]+$/.test(a) || !/^2 [\x20-\x7e]+$/.test(b)) throw new Error('bad elements');
  const cat = String(id).padStart(5, '0');
  if (a.slice(2, 7) !== cat || b.slice(2, 7) !== cat) throw new Error('elements for another satellite');
  if (checksum(a.slice(0, 68)) !== a[68] || checksum(b.slice(0, 68)) !== b[68]) throw new Error('bad checksum');
  const yy = Number(a.slice(18, 20));
  const days = Number(a.slice(20, 32));
  if (!/^\d\d$/.test(a.slice(18, 20)) || !Number.isFinite(days) || days < 1 || days >= 367) throw new Error('bad epoch');
  const rec = satellite.twoline2satrec(a, b);
  if (rec.error) throw new Error(`SGP4 refused the elements (${rec.error})`);
  // Two-digit years: 57 to 99 are the 1900s, as everyone who prints these lines agrees.
  const epoch = new Date(Date.UTC(yy < 57 ? 2000 + yy : 1900 + yy, 0, 1) + (days - 1) * 86400000).toISOString();
  return { id: Number(id), name: String(name || '').trim(), epoch, rec, tle: [a, b] };
}

/* ------------------------------------------------------------------ *
 * The Sun, from astronomy-engine
 * ------------------------------------------------------------------ */

function astroObserver(obs) {
  return new Astronomy.Observer(obs.lat, obs.lon, (obs.h || 0.3) * 1000);
}

/** Geocentric Sun vector in km (J2000 axes; within a degree of SGP4's TEME
 *  frame - far closer than the edge of Earth's shadow is sharp). */
function sunVectorKm(date) {
  const v = Astronomy.GeoVector(Astronomy.Body.Sun, date, true);
  return { x: v.x * AU_KM, y: v.y * AU_KM, z: v.z * AU_KM };
}

function bodyAltAz(body, date, obs) {
  const o = astroObserver(obs);
  const eq = Astronomy.Equator(body, date, o, true, true);
  const hor = Astronomy.Horizon(date, o, eq.ra, eq.dec, 'normal');
  return { az: hor.azimuth, el: hor.altitude, ra: eq.ra, dec: eq.dec, distAu: eq.dist };
}

function sunAlt(date, obs) {
  return bodyAltAz(Astronomy.Body.Sun, date, obs).el;
}

/* ------------------------------------------------------------------ *
 * A satellite seen from a place
 * ------------------------------------------------------------------ */

function observerGd(obs) {
  return { latitude: obs.lat * RAD, longitude: obs.lon * RAD, height: obs.h || 0.3 };
}

/** Where a satellite is at `date`: in the sky (az/el/range) and over the
 *  ground (lat/lon/altitude), with its speed. Null if SGP4 fails (decayed). */
function look(sat, date, obs) {
  const pv = satellite.propagate(sat.rec, date);
  if (!pv || !pv.position || typeof pv.position === 'boolean') return null;
  const gmst = satellite.gstime(date);
  const ecf = satellite.eciToEcf(pv.position, gmst);
  const la = satellite.ecfToLookAngles(observerGd(obs), ecf);
  const gd = satellite.eciToGeodetic(pv.position, gmst);
  const v = pv.velocity;
  return {
    az: (la.azimuth * DEG + 360) % 360,
    el: la.elevation * DEG,
    range: la.rangeSat,
    eci: pv.position,
    lat: gd.latitude * DEG,
    lon: ((gd.longitude * DEG + 540) % 360) - 180,
    altKm: gd.height,
    speedKms: Math.sqrt(v.x * v.x + v.y * v.y + v.z * v.z),
  };
}

/** Is the satellite in sunlight? Earth's shadow as a cylinder. */
function sunlit(eci, sun) {
  const sl = Math.hypot(sun.x, sun.y, sun.z);
  const s = { x: sun.x / sl, y: sun.y / sl, z: sun.z / sl };
  const proj = eci.x * s.x + eci.y * s.y + eci.z * s.z;
  if (proj > 0) return true;
  const px = eci.x - proj * s.x;
  const py = eci.y - proj * s.y;
  const pz = eci.z - proj * s.z;
  return Math.hypot(px, py, pz) > EARTH_R;
}

/** The observer's position in the same inertial frame (km). */
function observerEci(obs, date) {
  const gmst = satellite.gstime(date);
  const ecf = satellite.geodeticToEcf(observerGd(obs));
  return satellite.ecfToEci(ecf, gmst);
}

/** Estimated visual magnitude: std mag at 1,000 km, diffuse-sphere phase. */
function magnitude(stdMag, eci, sun, obsEci, rangeKm) {
  const toSun = { x: sun.x - eci.x, y: sun.y - eci.y, z: sun.z - eci.z };
  const toObs = { x: obsEci.x - eci.x, y: obsEci.y - eci.y, z: obsEci.z - eci.z };
  const a = Math.hypot(toSun.x, toSun.y, toSun.z);
  const b = Math.hypot(toObs.x, toObs.y, toObs.z);
  const cos = (toSun.x * toObs.x + toSun.y * toObs.y + toSun.z * toObs.z) / (a * b);
  const phase = Math.acos(Math.max(-1, Math.min(1, cos))); // 0 = fully lit
  const f = (Math.sin(phase) + (Math.PI - phase) * Math.cos(phase)) / Math.PI;
  if (f <= 1e-4) return null;
  return stdMag + 5 * Math.log10(rangeKm / 1000) - 2.5 * Math.log10(f);
}

const COMPASS = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
function compass(az) { return COMPASS[Math.round((((az % 360) + 360) % 360) / 22.5) % 16]; }
const COMPASS_WORDS = {
  N: 'north', NNE: 'north-northeast', NE: 'northeast', ENE: 'east-northeast', E: 'east', ESE: 'east-southeast',
  SE: 'southeast', SSE: 'south-southeast', S: 'south', SSW: 'south-southwest', SW: 'southwest', WSW: 'west-southwest',
  W: 'west', WNW: 'west-northwest', NW: 'northwest', NNW: 'north-northwest',
};

/* ------------------------------------------------------------------ *
 * Passes
 * ------------------------------------------------------------------ */

const MIN_EL = 10; // below this, trees and houses hide it
const DARK_SUN = -6; // civil twilight's end: dark enough to see it

/** How good a visible pass is, in words people use. */
function quality(maxEl, mag) {
  if (mag !== null && mag <= -2.5 && maxEl >= 40) return 'brilliant';
  if ((mag !== null && mag <= -1.2) || maxEl >= 35) return 'good';
  return 'faint';
}

/**
 * Visible passes of one satellite over `obs` between `from` and `from+hours`.
 * Steps 20 s through the window, then refines each edge to the second.
 */
function passes(sat, obs, from, hours = 240, { stdMag = 0 } = {}) {
  const out = [];
  const t0 = from.getTime();
  const t1 = t0 + hours * 3600000;
  const STEP = 20000;
  let up = null; // the pass being walked
  const sample = (t) => {
    const d = new Date(t);
    const l = look(sat, d, obs);
    if (!l) return null;
    return { t, l };
  };
  for (let t = t0; t <= t1; t += STEP) {
    const s = sample(t);
    if (!s) break;
    if (s.l.el > 0) {
      if (!up) up = { points: [] };
      up.points.push(s);
    } else if (up) {
      const p = finish(up, sat, obs, stdMag);
      if (p) out.push(p);
      up = null;
    }
  }
  return out;
}

/** Turn the raw samples of one rise-to-set into a pass, if any of it is visible. */
function finish(up, sat, obs, stdMag) {
  // Re-walk the above-horizon stretch every 2 s for the visible part.
  const a = up.points[0].t - 20000;
  const b = up.points[up.points.length - 1].t + 20000;
  let vis = null;
  let best = null;
  const path = [];
  for (let t = a; t <= b; t += 2000) {
    const d = new Date(t);
    const l = look(sat, d, obs);
    if (!l || l.el < MIN_EL) {
      if (vis && vis.end === null) vis.end = t - 2000;
      continue;
    }
    const sun = sunVectorKm(d);
    const lit = sunlit(l.eci, sun);
    const dark = lit ? sunAlt(d, obs) <= DARK_SUN : false;
    const visible = lit && dark;
    if (visible) {
      if (!vis) vis = { start: t, end: null, startLook: l, points: [] };
      else if (vis.end !== null) {
        // a second visible stretch in one pass (in and out of shadow): keep the first
        continue;
      }
      vis.endLook = l;
      if ((t - vis.start) % 10000 === 0) path.push([round1(l.az), round1(l.el)]);
      if (!best || l.el > best.l.el) {
        const mag = magnitude(stdMag, l.eci, sun, observerEci(obs, d), l.range);
        best = { t, l, mag };
      }
    } else if (vis && vis.end === null) {
      vis.end = t - 2000;
      vis.exit = lit ? 'twilight' : 'shadow';
    }
  }
  if (!vis || !best) return null;
  if (vis.end === null) vis.end = b;
  const durS = Math.round((vis.end - vis.start) / 1000);
  if (durS < 45) return null;
  const end = vis.endLook;
  path.push([round1(end.az), round1(end.el)]);
  const mag = best.mag === null ? null : Math.round(best.mag * 10) / 10;
  return {
    sat: sat.id,
    name: sat.name,
    start: new Date(vis.start).toISOString(),
    peak: new Date(best.t).toISOString(),
    end: new Date(vis.end).toISOString(),
    durationS: durS,
    startAz: round1(vis.startLook.az),
    startEl: round1(vis.startLook.el),
    startDir: compass(vis.startLook.az),
    peakAz: round1(best.l.az),
    maxEl: round1(best.l.el),
    peakDir: compass(best.l.az),
    endAz: round1(end.az),
    endEl: round1(end.el),
    endDir: compass(end.az),
    // Fades into Earth's shadow before it reaches the horizon?
    fades: vis.exit === 'shadow' && end.el > MIN_EL + 2,
    rangeKm: Math.round(best.l.range),
    mag,
    quality: quality(best.l.el, mag),
    path,
  };
}

function round1(x) { return Math.round(x * 10) / 10; }

/** A satellite's next 10 minutes as a list of [az, el] every `stepS`
 *  seconds, for the live sky (the page moves the dot between points). */
function track(sat, obs, from, minutes = 10, stepS = 5) {
  const pts = [];
  let any = false;
  for (let s = 0; s <= minutes * 60; s += stepS) {
    const l = look(sat, new Date(from.getTime() + s * 1000), obs);
    if (!l) return null;
    if (l.el > -2) any = true;
    pts.push([round1(l.az), round1(l.el)]);
  }
  return any ? pts : null;
}

/** Same, over the ground: [lat, lon, altKm] - for "the ISS right now". */
function groundTrack(sat, from, minutes = 10, stepS = 10) {
  const pts = [];
  for (let s = 0; s <= minutes * 60; s += stepS) {
    const l = look(sat, new Date(from.getTime() + s * 1000), { lat: 0, lon: 0 });
    if (!l) return null;
    pts.push([Math.round(l.lat * 100) / 100, Math.round(l.lon * 100) / 100, Math.round(l.altKm)]);
  }
  return pts;
}

/* ------------------------------------------------------------------ *
 * The Moon and the planets
 * ------------------------------------------------------------------ */

const PLANETS = [
  ['Mercury', Astronomy.Body.Mercury],
  ['Venus', Astronomy.Body.Venus],
  ['Mars', Astronomy.Body.Mars],
  ['Jupiter', Astronomy.Body.Jupiter],
  ['Saturn', Astronomy.Body.Saturn],
];

function riseSet(body, obs, from) {
  const o = astroObserver(obs);
  const r = Astronomy.SearchRiseSet(body, o, +1, from, 1.5);
  const s = Astronomy.SearchRiseSet(body, o, -1, from, 1.5);
  return { rise: r ? r.date.toISOString() : null, set: s ? s.date.toISOString() : null };
}

function phaseName(angle) {
  // angle: 0 new, 90 first quarter, 180 full, 270 last quarter
  const a = ((angle % 360) + 360) % 360;
  if (a < 10 || a >= 350) return 'New Moon';
  if (a < 80) return 'Waxing crescent';
  if (a < 100) return 'First quarter';
  if (a < 170) return 'Waxing gibbous';
  if (a < 190) return 'Full Moon';
  if (a < 260) return 'Waning gibbous';
  if (a < 280) return 'Last quarter';
  return 'Waning crescent';
}

function moon(obs, date) {
  const p = bodyAltAz(Astronomy.Body.Moon, date, obs);
  const phase = Astronomy.MoonPhase(date);
  const ill = Astronomy.Illumination(Astronomy.Body.Moon, date);
  const nextFull = Astronomy.SearchMoonPhase(180, date, 40);
  const nextNew = Astronomy.SearchMoonPhase(0, date, 40);
  return {
    az: round1(p.az),
    el: round1(p.el),
    phaseAngle: round1(phase),
    phase: phaseName(phase),
    illum: Math.round(ill.phase_fraction * 100),
    waxing: phase < 180,
    ...riseSet(Astronomy.Body.Moon, obs, date),
    nextFull: nextFull ? nextFull.date.toISOString() : null,
    nextNew: nextNew ? nextNew.date.toISOString() : null,
  };
}

/** Each bright planet: where it is now, and how high it gets tonight while
 *  the sky is dark (sampled every 15 minutes from dusk to dawn). */
function planets(obs, date, night) {
  return PLANETS.map(([name, body]) => {
    const now = bodyAltAz(body, date, obs);
    const mag = Astronomy.Illumination(body, date).mag;
    let best = null;
    if (night && night.dark && night.dawn) {
      for (let t = Date.parse(night.dark); t <= Date.parse(night.dawn); t += 15 * 60000) {
        const p = bodyAltAz(body, new Date(t), obs);
        if (!best || p.el > best.el) best = { t, el: p.el, az: p.az };
      }
    }
    const elong = Astronomy.AngleFromSun(body, date);
    return {
      name,
      az: round1(now.az),
      el: round1(now.el),
      dir: compass(now.az),
      mag: Math.round(mag * 10) / 10,
      elongation: round1(elong),
      tonight: best && best.el >= 8 ? { at: new Date(best.t).toISOString(), el: round1(best.el), az: round1(best.az), dir: compass(best.az) } : null,
    };
  });
}

/** Tonight's dark hours: when the Sun sets, when it is dark enough
 *  (-6 deg), when it gets light again (-6 deg) and sunrise. If it is
 *  already dark, `dark` is now-ish (the start of this dark spell). */
function night(obs, date) {
  const o = astroObserver(obs);
  const sunNow = sunAlt(date, obs);
  const back = new Date(date.getTime() - 14 * 3600000);
  let set; let dark;
  if (sunNow <= DARK_SUN) {
    // already dark: find the dusk that started it
    const d = Astronomy.SearchAltitude(Astronomy.Body.Sun, o, -1, back, 1, DARK_SUN);
    const s = Astronomy.SearchRiseSet(Astronomy.Body.Sun, o, -1, back, 1);
    dark = d ? d.date : date;
    set = s ? s.date : null;
  } else {
    const s = Astronomy.SearchRiseSet(Astronomy.Body.Sun, o, -1, date, 1);
    const d = Astronomy.SearchAltitude(Astronomy.Body.Sun, o, -1, date, 1, DARK_SUN);
    set = s ? s.date : null;
    dark = d ? d.date : null;
  }
  const dawnFrom = dark || date;
  const dawn = Astronomy.SearchAltitude(Astronomy.Body.Sun, o, +1, dawnFrom, 1, DARK_SUN);
  const rise = Astronomy.SearchRiseSet(Astronomy.Body.Sun, o, +1, dawnFrom, 1);
  return {
    sunEl: round1(sunNow),
    isDark: sunNow <= DARK_SUN,
    sunset: set ? set.toISOString() : null,
    dark: dark ? dark.toISOString() : null,
    dawn: dawn ? dawn.date.toISOString() : null,
    sunrise: rise ? rise.date.toISOString() : null,
  };
}

/** Sun, Moon and planets as dots for the live sky. */
function bodiesNow(obs, date) {
  const out = [];
  const sun = bodyAltAz(Astronomy.Body.Sun, date, obs);
  out.push({ id: 'sun', name: 'Sun', kind: 'sun', az: round1(sun.az), el: round1(sun.el) });
  const m = bodyAltAz(Astronomy.Body.Moon, date, obs);
  out.push({ id: 'moon', name: 'Moon', kind: 'moon', az: round1(m.az), el: round1(m.el), phaseAngle: round1(Astronomy.MoonPhase(date)) });
  for (const [name, body] of PLANETS) {
    const p = bodyAltAz(body, date, obs);
    out.push({ id: name.toLowerCase(), name, kind: 'planet', az: round1(p.az), el: round1(p.el), mag: Math.round(Astronomy.Illumination(body, date).mag * 10) / 10 });
  }
  return out;
}

/* ------------------------------------------------------------------ *
 * Rocket launches: can you see one from here?
 * ------------------------------------------------------------------ */

function distanceKm(a, b) {
  const dLat = (b.lat - a.lat) * RAD;
  const dLon = (b.lon - a.lon) * RAD;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * RAD) * Math.cos(b.lat * RAD) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

function bearing(a, b) {
  const y = Math.sin((b.lon - a.lon) * RAD) * Math.cos(b.lat * RAD);
  const x = Math.cos(a.lat * RAD) * Math.sin(b.lat * RAD) - Math.sin(a.lat * RAD) * Math.cos(b.lat * RAD) * Math.cos((b.lon - a.lon) * RAD);
  return (Math.atan2(y, x) * DEG + 360) % 360;
}

/**
 * Could a launch be seen from `obs`? A rocket is in view once it is high
 * enough to clear the curve of the Earth between you: h = d^2 / 2R (no
 * refraction, flat-horizon). Orbital launches pass 100 km within about
 * three minutes, so anything under ~1,200 km away can show - IF it is dark
 * where you are (a twilight launch, with the Sun still lighting the plume
 * high up, is the famous "jellyfish").
 */
function launchView(obs, pad, net) {
  if (!pad || !Number.isFinite(pad.lat) || !Number.isFinite(pad.lon) || !net) return null;
  const d = distanceKm(obs, pad);
  const clearKm = (d * d) / (2 * 6371);
  const sun = sunAlt(new Date(net), obs);
  const dark = sun <= -4;
  const twilight = sun <= -4 && sun >= -15;
  const near = d <= 1200;
  return {
    distanceKm: Math.round(d),
    bearing: Math.round(bearing(obs, pad)),
    dir: compass(bearing(obs, pad)),
    dirWords: COMPASS_WORDS[compass(bearing(obs, pad))],
    clearsHorizonKm: Math.round(clearKm),
    sunEl: round1(sun),
    visible: near && dark,
    twilight: near && twilight,
  };
}

/* ------------------------------------------------------------------ *
 * Meteor showers - the major annual ones. Peak nights move by a day or so
 * from year to year; the dates are the usual peak and labelled "around".
 * ------------------------------------------------------------------ */

const SHOWERS = [
  { id: 'quadrantids', name: 'Quadrantids', month: 1, day: 3, zhr: 110, radiant: 'northeast, after midnight', parent: 'asteroid 2003 EH1' },
  { id: 'lyrids', name: 'Lyrids', month: 4, day: 22, zhr: 18, radiant: 'east, after 10 PM', parent: 'comet Thatcher' },
  { id: 'eta-aquariids', name: 'Eta Aquariids', month: 5, day: 5, zhr: 50, radiant: 'east, before dawn', parent: 'Halley’s Comet' },
  { id: 'perseids', name: 'Perseids', month: 8, day: 12, zhr: 100, radiant: 'northeast, after 11 PM', parent: 'comet Swift-Tuttle' },
  { id: 'orionids', name: 'Orionids', month: 10, day: 21, zhr: 20, radiant: 'east, after midnight', parent: 'Halley’s Comet' },
  { id: 'leonids', name: 'Leonids', month: 11, day: 17, zhr: 15, radiant: 'east, after midnight', parent: 'comet Tempel-Tuttle' },
  { id: 'geminids', name: 'Geminids', month: 12, day: 13, zhr: 150, radiant: 'east, all night', parent: 'asteroid 3200 Phaethon' },
  { id: 'ursids', name: 'Ursids', month: 12, day: 22, zhr: 10, radiant: 'north, all night', parent: 'comet Tuttle' },
];

/** The next `n` showers from `date`, each with how bright the Moon is on
 *  its peak night (moonlight drowns the faint ones). `localDate(d)` gives
 *  the observer's calendar date as YYYY-MM-DD. */
function nextShowers(date, n, localDate) {
  const today = localDate(date);
  const y = Number(today.slice(0, 4));
  const all = [];
  for (const yr of [y, y + 1]) {
    for (const s of SHOWERS) {
      const iso = `${yr}-${String(s.month).padStart(2, '0')}-${String(s.day).padStart(2, '0')}`;
      if (iso < today) continue;
      // The Moon at 5 AM UTC after the peak evening - around midnight in the eastern Americas.
      const at = new Date(Date.UTC(yr, s.month - 1, s.day + 1, 5, 0, 0));
      const ill = Astronomy.Illumination(Astronomy.Body.Moon, at).phase_fraction;
      all.push({ ...s, night: iso, moonIllum: Math.round(ill * 100), moonlight: ill > 0.6 ? 'bright' : ill > 0.3 ? 'some' : 'dark' });
    }
  }
  return all.sort((a, b) => a.night.localeCompare(b.night)).slice(0, n);
}

module.exports = {
  parseOmmCsv, ommToTle, satFromOmm, satFromTle, checksum, expField, ndotField,
  look, sunlit, magnitude, passes, track, groundTrack, quality,
  moon, planets, night, bodiesNow, sunAlt, sunVectorKm,
  launchView, distanceKm, bearing, compass, COMPASS_WORDS,
  nextShowers, SHOWERS, MIN_EL, DARK_SUN,
};
