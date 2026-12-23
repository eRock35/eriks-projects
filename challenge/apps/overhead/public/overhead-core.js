// Overhead's rules, with nothing of the page in them: how a time, a pass, a
// launch and the sky are put into words, where a star is from a place, how a
// satellite's dot moves between the points the server sent, the Moon's
// shape, a calendar entry for a pass, and what a phone can be asked to do.
//
// The page (app.js) draws what these say; the server uses the same file for
// the calendar entry; test/run.js runs all of it in Node. No DOM here, and
// nothing is fetched.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.OverheadCore = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const RAD = Math.PI / 180;
  const DEG = 180 / Math.PI;
  const MIN = 60000;
  const HOUR = 3600000;
  const DAY = 86400000;
  const mod = (x, m) => ((x % m) + m) % m;
  const clamp = (x, a, b) => Math.max(a, Math.min(b, x));

  /* ---------------------------------------------------------------- *
   * A place
   * ---------------------------------------------------------------- */

  /** Rounded to 0.01 degree (about a kilometre) BEFORE it is kept or sent
   *  anywhere - the server's own rule (lib/plan.js `place`), applied on the
   *  phone first so a finer position never leaves it. */
  function roundPlace(lat, lon) {
    // A number, or a number as text. Number([34]) is 34 and Number('') is 0.
    const plain = (v) => typeof v === 'number' || (typeof v === 'string' && v.trim() !== '');
    if (!plain(lat) || !plain(lon)) return null;
    const la = Number(lat);
    const lo = Number(lon);
    if (!Number.isFinite(la) || !Number.isFinite(lo) || la < -85 || la > 85 || lo < -180 || lo > 180) return null;
    return { lat: Math.round(la * 100) / 100, lon: Math.round(lo * 100) / 100 };
  }

  function coordText(lat, lon) {
    const f = (v, pos, neg) => `${Math.abs(v).toFixed(2)}° ${v >= 0 ? pos : neg}`;
    return `${f(lat, 'N', 'S')}, ${f(lon, 'E', 'W')}`;
  }

  /** "Marietta|GA|US|33.95|-84.55" -> a city. Null for anything else. */
  function parseCity(row) {
    const p = String(row || '').split('|');
    if (p.length !== 5) return null;
    const place = roundPlace(p[3], p[4]);
    if (!p[0] || !/^[A-Z]{2}$/.test(p[2]) || !place) return null;
    return { name: p[0], state: /^[A-Z]{2}$/.test(p[1]) ? p[1] : '', country: p[2], lat: place.lat, lon: place.lon };
  }

  /** Lower case, no accents, one space - what a search is matched on. */
  function fold(s) {
    return String(s == null ? '' : s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[’'`.]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
  }

  /** Cities whose name starts with what was typed, then ones that hold it;
   *  the list is biggest first, so each group stays in that order. "atlanta
   *  ga" and "portland, or" match on the state as well. */
  function searchCities(rows, q, limit) {
    const want = fold(String(q || '').replace(/,/g, ' '));
    const max = limit || 8;
    if (want.length < 2) return [];
    const starts = [];
    const holds = [];
    for (const row of rows || []) {
      const c = parseCity(row);
      if (!c) continue;
      const name = fold(c.name);
      const full = `${name} ${c.state.toLowerCase()}`.trim();
      if (name.startsWith(want) || full.startsWith(want)) starts.push(c);
      else if (name.includes(want)) holds.push(c);
      if (starts.length >= max) break;
    }
    return starts.concat(holds).slice(0, max);
  }

  function distanceKm(a, b) {
    const dLat = (b.lat - a.lat) * RAD;
    const dLon = (b.lon - a.lon) * RAD;
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * RAD) * Math.cos(b.lat * RAD) * Math.sin(dLon / 2) ** 2;
    return 2 * 6371 * Math.asin(Math.sqrt(h));
  }

  /** The listed city nearest a place, if one is within `maxKm` - so a phone
   *  that shared its position can be told "near Marietta" without anything
   *  being looked up. */
  function nearestCity(rows, place, maxKm) {
    let best = null;
    let bestKm = maxKm === undefined ? 40 : maxKm;
    for (const row of rows || []) {
      const c = parseCity(row);
      if (!c || Math.abs(c.lat - place.lat) > 1) continue;
      const km = distanceKm(place, c);
      if (km <= bestKm) { best = c; bestKm = km; }
    }
    return best;
  }

  function cityLabel(c, regionName) {
    if (!c) return '';
    if (c.country === 'US' && c.state) return `${c.name}, ${c.state}`;
    const region = typeof regionName === 'function' ? regionName(c.country) : '';
    return region ? `${c.name}, ${region}` : c.name;
  }

  /* ---------------------------------------------------------------- *
   * Times, in the phone's own time zone
   * ---------------------------------------------------------------- */

  const fmts = new Map();
  function fmt(tz, opts) {
    const key = `${tz}|${JSON.stringify(opts)}`;
    let f = fmts.get(key);
    if (!f) {
      f = new Intl.DateTimeFormat('en-US', { timeZone: tz, ...opts });
      fmts.set(key, f);
    }
    return f;
  }
  const ms = (t) => (typeof t === 'number' ? t : Date.parse(t));

  function tzOk(tz) {
    if (typeof tz !== 'string' || tz.length > 64 || !/^[A-Za-z_]+(\/[A-Za-z0-9_+-]+){0,2}$/.test(tz)) return false;
    try { fmt(tz, { hour: 'numeric' }); return true; } catch (e) { return false; }
  }

  /** "6:23 PM" */
  function timeText(t, tz) {
    return fmt(tz, { hour: 'numeric', minute: '2-digit' }).format(new Date(ms(t))).replace(/\u202f/g, ' ');
  }
  /** "2026-12-23", the calendar day there. */
  function dayKey(t, tz) {
    const p = {};
    for (const part of fmt(tz, { year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(ms(t)))) p[part.type] = part.value;
    return `${p.year}-${p.month}-${p.day}`;
  }
  function hourOf(t, tz) {
    return Number(fmt(tz, { hour: 'numeric', hourCycle: 'h23' }).format(new Date(ms(t)))) % 24;
  }
  /** "Sat, Dec 26" */
  function dateText(t, tz) {
    return fmt(tz, { weekday: 'short', month: 'short', day: 'numeric' }).format(new Date(ms(t)));
  }
  /** "Saturday, December 26" */
  function longDate(t, tz) {
    return fmt(tz, { weekday: 'long', month: 'long', day: 'numeric' }).format(new Date(ms(t)));
  }
  /** "Dec 26" */
  function shortDate(t, tz) {
    return fmt(tz, { month: 'short', day: 'numeric' }).format(new Date(ms(t)));
  }

  /** Today / Tonight (from 5 PM) / Tomorrow / "Sat, Dec 26". */
  function dayLabel(t, tz, now) {
    const key = dayKey(t, tz);
    if (key === dayKey(now, tz)) return hourOf(t, tz) >= 17 ? 'Tonight' : 'Today';
    if (key === dayKey(ms(now) + DAY, tz) || key === nextDayKey(now, tz)) return 'Tomorrow';
    return dateText(t, tz);
  }
  // The day after `now` there, even across a clock change (a 23- or 25-hour day).
  function nextDayKey(now, tz) {
    const today = dayKey(now, tz);
    for (let h = 1; h <= 30; h++) {
      const k = dayKey(ms(now) + h * HOUR, tz);
      if (k !== today) return k;
    }
    return today;
  }
  /** "Tonight 6:23 PM", "Tomorrow 5:41 AM", "Sat, Dec 26 · 6:02 PM" */
  function whenText(t, tz, now) {
    const d = dayLabel(t, tz, now);
    return /^(Today|Tonight|Tomorrow)$/.test(d) ? `${d} ${timeText(t, tz)}` : `${d} · ${timeText(t, tz)}`;
  }

  /** How long until: "in 14 min", "in 2 h 5 min", "in 3 days". */
  function countdown(msLeft) {
    const left = Number(msLeft);
    if (!Number.isFinite(left) || left <= 0) return 'now';
    if (left < MIN) return 'in under a minute';
    const mins = Math.round(left / MIN);
    if (mins < 60) return `in ${mins} min`;
    if (left < 24 * HOUR) {
      const h = Math.floor(mins / 60);
      const m = mins % 60;
      return m ? `in ${h} h ${m} min` : `in ${h} h`;
    }
    if (left < 48 * HOUR) return `in ${Math.round(left / HOUR)} h`;
    return `in ${Math.round(left / DAY)} days`;
  }
  /** How long since: "just now", "12 min ago", "3 h ago", "2 days ago". */
  function ago(msSince) {
    const s = Number(msSince);
    if (!Number.isFinite(s) || s < 90000) return 'just now';
    if (s < HOUR) return `${Math.round(s / MIN)} min ago`;
    if (s < 36 * HOUR) return `${Math.round(s / HOUR)} h ago`;
    return `${Math.round(s / DAY)} days ago`;
  }
  /** A pass's length: "6 min", "about a minute", "45 sec". */
  function lengthText(seconds) {
    const s = Math.max(0, Math.round(Number(seconds) || 0));
    if (s < 50) return `${s} sec`;
    if (s < 90) return 'about a minute';
    return `${Math.round(s / 60)} min`;
  }

  /* ---------------------------------------------------------------- *
   * Directions and heights, in words
   * ---------------------------------------------------------------- */

  const COMPASS = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
  const COMPASS_WORDS = {
    N: 'north', NNE: 'north-northeast', NE: 'northeast', ENE: 'east-northeast', E: 'east', ESE: 'east-southeast',
    SE: 'southeast', SSE: 'south-southeast', S: 'south', SSW: 'south-southwest', SW: 'southwest', WSW: 'west-southwest',
    W: 'west', WNW: 'west-northwest', NW: 'northwest', NNW: 'north-northwest',
  };
  function compass(az) { return COMPASS[Math.round(mod(Number(az) || 0, 360) / 22.5) % 16]; }
  function dirWords(d) { return COMPASS_WORDS[d] || COMPASS_WORDS[compass(d)] || ''; }

  /** How high something is, the way you would say it to someone outside. */
  function heightWords(el) {
    const e = Number(el);
    if (!(e >= 0)) return 'below the horizon';
    if (e < 20) return 'low';
    if (e < 35) return 'a third of the way up';
    if (e < 55) return 'about halfway up';
    if (e < 75) return 'high';
    return 'almost straight overhead';
  }

  /* ---------------------------------------------------------------- *
   * Passes
   * ---------------------------------------------------------------- */

  const HUBBLE = 20580;
  const QUALITY = { brilliant: 'Very bright', good: 'Bright', faint: 'Faint' };
  function qualityLabel(q) { return QUALITY[q] || 'Faint'; }

  /** What a magnitude looks like. An estimate, and the page says so. */
  function magWords(mag) {
    const m = Number(mag);
    if (mag === null || mag === undefined || !Number.isFinite(m)) return '';
    if (m <= -3.5) return 'as bright as Venus';
    if (m <= -1.5) return 'brighter than any star';
    if (m <= 0.5) return 'as bright as the brightest stars';
    if (m <= 2.5) return 'like one of the brighter stars';
    return 'faint - easy to miss';
  }

  /** The server's alert rule for "worth getting your shoes on": not Hubble
   *  (too faint), and not a faint pass that stays under 30 degrees. */
  function worthALook(p) {
    return Boolean(p) && p.sat !== HUBBLE && !(Number(p.maxEl) < 30 && p.quality === 'faint');
  }

  /** The pass to put at the top of the page: the next one worth a look, or
   *  failing that the next of any kind. One already under way counts until
   *  it ends. */
  function nextUp(passes, now) {
    const t = ms(now);
    const live = (passes || []).filter((p) => ms(p.end) > t).sort((a, b) => ms(a.start) - ms(b.start));
    const best = live.find(worthALook);
    if (best) return { pass: best, best: true };
    return live.length ? { pass: live[0], best: false } : null;
  }

  /** before / during / after, for one pass at one moment. */
  function passPhase(p, now) {
    const t = ms(now);
    if (t < ms(p.start)) return 'before';
    return t <= ms(p.end) ? 'during' : 'after';
  }

  /** "Rises in the west-southwest, climbs to 47° and sets in the southeast."
   *  A pass that starts or ends in mid-sky says so: the station is leaving
   *  or entering Earth's shadow, and that is the part people remember. */
  function passSentence(p) {
    const start = Number(p.startEl) > 14
      ? `Appears ${Math.round(p.startEl)}° up in the ${dirWords(p.startDir)}`
      : `Rises in the ${dirWords(p.startDir)}`;
    const top = `climbs to ${Math.round(p.maxEl)}°`;
    const end = p.fades
      ? `fades out ${Math.round(p.endEl)}° up in the ${dirWords(p.endDir)} as it enters Earth’s shadow`
      : `sets in the ${dirWords(p.endDir)}`;
    return `${start}, ${top} and ${end}.`;
  }

  /** Cloud cover in the hour a pass starts: words and a tone, or null when
   *  the forecast does not reach that far (three days). */
  function cloudWords(cc) {
    if (cc === null || cc === undefined || !Number.isFinite(Number(cc))) return null;
    const c = Number(cc);
    if (c <= 20) return { label: 'Clear sky', tone: 'good', cc: c };
    if (c <= 50) return { label: 'Some cloud', tone: 'good', cc: c };
    if (c <= 80) return { label: 'Mostly cloudy', tone: 'warn', cc: c };
    return { label: 'Overcast', tone: 'bad', cc: c };
  }

  /** Passes -> [{key, label, passes}] by the calendar day there. */
  function groupByDay(passes, tz, now) {
    const out = [];
    const at = new Map();
    for (const p of passes || []) {
      const key = dayKey(p.start, tz);
      if (!at.has(key)) {
        const d = dayLabel(p.start, tz, now);
        const label = /^(Today|Tonight)$/.test(d) ? 'Today' : d === 'Tomorrow' ? 'Tomorrow' : longDate(p.start, tz);
        at.set(key, out.length);
        out.push({ key, label, passes: [] });
      }
      out[at.get(key)].passes.push(p);
    }
    return out;
  }

  /* ---------------------------------------------------------------- *
   * A calendar entry for a pass (RFC 5545)
   * ---------------------------------------------------------------- */

  function icsStamp(t) {
    return new Date(ms(t)).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
  }
  function icsText(s) {
    return String(s == null ? '' : s).replace(/\\/g, '\\\\').replace(/\r?\n/g, '\\n').replace(/([,;])/g, '\\$1');
  }
  /** Lines of at most 75 octets, continued with CRLF + space. Folded on
   *  whole characters, so a degree sign is never cut in half. */
  function icsFold(line) {
    const out = [];
    let cur = '';
    let bytes = 0;
    for (const ch of line) {
      const n = ch.codePointAt(0) < 0x80 ? 1 : ch.codePointAt(0) < 0x800 ? 2 : ch.codePointAt(0) < 0x10000 ? 3 : 4;
      if (bytes + n > (out.length ? 74 : 75)) { out.push(cur); cur = ''; bytes = 0; }
      cur += ch;
      bytes += n;
    }
    out.push(cur);
    return out.join('\r\n ');
  }
  /** One pass as a calendar file: the visible part of it, in UTC, with a
   *  reminder ten minutes ahead. `tz` only words the description. */
  function passIcs(p, tz, stampNow) {
    const name = p.short || p.name || 'Space station';
    const bright = p.quality === 'faint' ? '' : `${qualityLabel(p.quality)}. `;
    const desc = `${bright}${passSentence(p)} Visible for ${lengthText(p.durationS)} from ${timeText(p.start, tz)}. Clouds can hide it - look up Overhead before you go out.`;
    const lines = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//The Challenge Lab//Overhead//EN',
      'CALSCALE:GREGORIAN',
      'METHOD:PUBLISH',
      'BEGIN:VEVENT',
      `UID:overhead-${Number(p.sat) || 0}-${icsStamp(p.start)}@challenge.strongtechnicalconsulting.com`,
      `DTSTAMP:${icsStamp(stampNow === undefined ? Date.now() : stampNow)}`,
      `DTSTART:${icsStamp(p.start)}`,
      `DTEND:${icsStamp(p.end)}`,
      `SUMMARY:${icsText(`${name} flies over`)}`,
      `DESCRIPTION:${icsText(desc)}`,
      'TRANSP:TRANSPARENT',
      'BEGIN:VALARM',
      'ACTION:DISPLAY',
      `DESCRIPTION:${icsText(`${name} flies over in 10 minutes. Look ${dirWords(p.startDir)}.`)}`,
      'TRIGGER:-PT10M',
      'END:VALARM',
      'END:VEVENT',
      'END:VCALENDAR',
    ];
    return `${lines.map(icsFold).join('\r\n')}\r\n`;
  }

  /* ---------------------------------------------------------------- *
   * Launches and meteor showers
   * ---------------------------------------------------------------- */

  /** When a launch is, as exactly as its publisher says it knows: a time
   *  ("Tomorrow 8:12 PM"), an hour ("Tomorrow, around 8 PM"), a day, a
   *  month or only a year. A date that is not set to the minute is never
   *  shown as if it were. `top` and `sub` say the same in two short lines,
   *  for a list. */
  function launchWhen(l, tz, now) {
    if (!l || !l.net || !Number.isFinite(ms(l.net))) return { text: 'No date yet', exact: false, level: 'none', top: 'TBD', sub: '' };
    const prec = String(l.precision || '').toLowerCase();
    const at = new Date(ms(l.net));
    // "Tomorrow", or "Dec 26" - the day without its weekday, for a narrow column.
    const day = dayLabel(l.net, tz, now).replace(/^[A-Z][a-z]{2}, /, '');
    if (prec === 'second' || prec === 'minute') return { text: whenText(l.net, tz, now), exact: true, level: 'minute', top: timeText(l.net, tz), sub: day };
    if (prec === 'hour') {
      const hour = fmt(tz, { hour: 'numeric' }).format(at).replace(/\u202f/g, ' ');
      return { text: `${dayLabel(l.net, tz, now)}, around ${hour}`, exact: false, level: 'hour', top: `~${hour}`, sub: day };
    }
    // A quarter, a half or a year: the date it carries is only the end of
    // that stretch, so its month would be a guess. The year is not.
    if (/quarter|half|year|decade/.test(prec)) {
      const year = fmt(tz, { year: 'numeric' }).format(at);
      return { text: `${year}, no date set`, exact: false, level: 'year', top: year, sub: 'no date yet' };
    }
    if (/month|week/.test(prec)) {
      return { text: `${fmt(tz, { month: 'long', year: 'numeric' }).format(at)}, no day set`, exact: false, level: 'month', top: fmt(tz, { month: 'short' }).format(at), sub: 'no day yet' };
    }
    const d = dayLabel(l.net, tz, now);
    return { text: `${d === 'Tonight' ? 'Today' : d}, time not set`, exact: false, level: 'day', top: shortDate(l.net, tz), sub: 'time not set' };
  }

  /** Could this launch be seen from here, and why or why not, in a line.
   *  `view` is the server's lib/sky.js launchView. */
  function launchViewText(l, when) {
    const v = l && l.view;
    if (!v) return { see: false, text: '' };
    if (when && !when.exact && when.level !== 'hour') {
      if (v.distanceKm > 1200) return { see: false, text: `Too far to see from here (${v.distanceKm.toLocaleString('en-US')} km).` };
      return { see: false, maybe: true, text: `Close enough to see if it goes at night - ${v.distanceKm.toLocaleString('en-US')} km to your ${v.dirWords}.` };
    }
    if (v.visible) {
      return {
        see: true,
        text: `You could see this one. Look low in the ${v.dirWords} a few minutes after liftoff${v.twilight ? ' - in twilight the plume can glow in sunlight high above you' : ''}.`,
      };
    }
    if (v.distanceKm > 1200) return { see: false, text: `Too far to see from here (${v.distanceKm.toLocaleString('en-US')} km).` };
    return { see: false, text: `Close enough, but the sky will be light here. At night you would look ${v.dirWords}.` };
  }

  const STATUS = { Go: ['Go', 'good'], TBC: ['To be confirmed', 'quiet'], TBD: ['To be determined', 'quiet'], Hold: ['On hold', 'warn'], 'In Flight': ['In flight', 'good'], Success: ['Launched', 'good'], Failure: ['Failed', 'bad'] };
  function launchStatus(l) {
    const s = STATUS[l && l.status];
    return s ? { label: s[0], tone: s[1] } : { label: (l && l.statusName) || 'Planned', tone: 'quiet' };
  }

  /** A shower's peak night: "Tonight", "Tomorrow night" or "the night of Sat, Jan 3". */
  function showerWhen(s, tz, now) {
    const today = dayKey(now, tz);
    if (s.night === today) return 'Tonight';
    if (s.night === nextDayKey(now, tz)) return 'Tomorrow night';
    const [y, m, d] = String(s.night).split('-').map(Number);
    // Noon UTC of that date reads as the same calendar day in every zone this far from the date line.
    return `The night of ${fmt('UTC', { weekday: 'short', month: 'short', day: 'numeric' }).format(new Date(Date.UTC(y, m - 1, d, 12)))}`;
  }
  function moonlightWords(s) {
    if (s.moonlight === 'bright') return `A bright Moon (${s.moonIllum}% lit) will hide the faint ones.`;
    if (s.moonlight === 'some') return `Some moonlight (${s.moonIllum}% lit).`;
    return Number(s.moonIllum) < 5 ? 'Dark skies - no Moon to speak of.' : `Dark skies - the Moon is only ${s.moonIllum}% lit.`;
  }

  /* ---------------------------------------------------------------- *
   * The planets tonight
   * ---------------------------------------------------------------- */

  function planetBrightness(mag) {
    const m = Number(mag);
    if (m <= -3) return 'unmistakably bright';
    if (m <= -1) return 'very bright';
    if (m <= 1) return 'bright';
    return 'modest';
  }
  /** One planet's evening: when it is best and where, or null when it does
   *  not get 8 degrees above the horizon in the dark. Mercury and Venus
   *  close to the Sun are called what they are - a twilight catch. */
  function planetLine(p, tz) {
    if (!p || !p.tonight) return null;
    const t = p.tonight;
    return `Best around ${timeText(t.at, tz)}: ${heightWords(t.el)} in the ${dirWords(t.dir)} (${Math.round(t.el)}°).`;
  }

  /* ---------------------------------------------------------------- *
   * Where a star is (the Sky tab)
   * ---------------------------------------------------------------- */

  const J2000 = Date.UTC(2000, 0, 1, 12, 0, 0);

  /** Greenwich mean sidereal time, degrees. */
  function gmstDeg(t) {
    const d = (ms(t) - J2000) / DAY;
    return mod(280.46061837 + 360.98564736629 * d, 360);
  }

  /** J2000 right ascension and declination moved to the date by the yearly
   *  precession rates (m = 46.1", n = 20.04" a year). Good to an arcminute
   *  for a few decades either side of 2000, which is far finer than a dot
   *  on a phone. */
  function precess(raDeg, decDeg, t) {
    const years = (ms(t) - J2000) / (365.25 * DAY);
    const m = (46.1244 / 3600) * years;
    const n = (20.0431 / 3600) * years;
    const a = raDeg * RAD;
    const d = clamp(decDeg, -89.5, 89.5) * RAD;
    return [mod(raDeg + m + n * Math.sin(a) * Math.tan(d), 360), clamp(decDeg + n * Math.cos(a), -90, 90)];
  }

  /** Azimuth (from north, through east) and altitude of a point on the sky
   *  with right ascension `ra` and declination `dec` (degrees, of date),
   *  from latitude/longitude at time t. No refraction. */
  function altAz(ra, dec, lat, lon, t) {
    const H = (gmstDeg(t) + lon - ra) * RAD;
    const phi = lat * RAD;
    const del = dec * RAD;
    const sinAlt = Math.sin(phi) * Math.sin(del) + Math.cos(phi) * Math.cos(del) * Math.cos(H);
    const y = -Math.cos(del) * Math.sin(H);
    const x = Math.sin(del) * Math.cos(phi) - Math.cos(del) * Math.sin(phi) * Math.cos(H);
    return { az: mod(Math.atan2(y, x) * DEG, 360), el: Math.asin(clamp(sinAlt, -1, 1)) * DEG };
  }

  /** The chart is the sky seen as a map of the dome above you: the zenith
   *  in the middle, the horizon the rim, north at the top and EAST ON THE
   *  RIGHT - so with the phone flat in your hand, what is drawn to the right
   *  is to your right. `rot` turns it (the compass heading). Returns x, y in
   *  -1..1 (y down), and r > 1 for anything below the horizon. */
  function project(az, el, rot) {
    const r = (90 - el) / 90;
    const a = (az - (rot || 0)) * RAD;
    return { x: r * Math.sin(a), y: -r * Math.cos(a), r };
  }

  /** A satellite's place at `now` on a track of [az, el] points `stepS`
   *  seconds apart from t0. Null before the first point or after the last. */
  function trackAt(track, t0, stepS, now) {
    if (!Array.isArray(track) || track.length < 2) return null;
    const f = (ms(now) - ms(t0)) / (stepS * 1000);
    if (!(f >= 0) || f > track.length - 1) return null;
    const i = Math.min(track.length - 2, Math.floor(f));
    const k = f - i;
    const a = track[i];
    const b = track[i + 1];
    const dAz = mod(b[0] - a[0] + 180, 360) - 180;
    return { az: mod(a[0] + dAz * k, 360), el: a[1] + (b[1] - a[1]) * k };
  }

  /** The same for a ground track of [lat, lon, altKm]. */
  function groundAt(ground, t0, stepS, now) {
    if (!Array.isArray(ground) || ground.length < 2) return null;
    const f = (ms(now) - ms(t0)) / (stepS * 1000);
    if (!(f >= 0) || f > ground.length - 1) return null;
    const i = Math.min(ground.length - 2, Math.floor(f));
    const k = f - i;
    const a = ground[i];
    const b = ground[i + 1];
    const dLon = mod(b[1] - a[1] + 180, 360) - 180;
    return { lat: a[0] + (b[0] - a[0]) * k, lon: mod(a[1] + dLon * k + 180, 360) - 180, altKm: a[2] + (b[2] - a[2]) * k };
  }

  /** Is the middle of this cell of the dot map land? (land.js) */
  function landBit(bytes, cols, rows, col, row) {
    if (col < 0 || row < 0 || col >= cols || row >= rows) return false;
    const i = row * cols + col;
    return Boolean((bytes[i >> 3] >> (i & 7)) & 1);
  }

  /* ---------------------------------------------------------------- *
   * The Moon's shape
   * ---------------------------------------------------------------- */

  /** An SVG path for the lit part of the Moon in a circle of radius r at
   *  (cx, cy). `phase` is the phase angle: 0 new, 90 first quarter, 180
   *  full, 270 last quarter. North of the equator a waxing Moon is lit on
   *  the right; `south` flips it for the other half of the world. */
  function moonPath(phase, r, cx, cy, south) {
    const p = mod(Number(phase) || 0, 360);
    const waxing = p < 180;
    const rx = Math.abs(Math.cos(p * RAD)) * r;
    const gibbous = p > 90 && p < 270;
    let litRight = waxing;
    if (south) litRight = !litRight;
    const limb = litRight ? 1 : 0;
    // The terminator runs back from the bottom to the top: on the lit
    // side's far side when gibbous, on its near side when a crescent.
    const term = litRight ? (gibbous ? 1 : 0) : (gibbous ? 0 : 1);
    const f = (v) => Math.round(v * 100) / 100;
    return `M${f(cx)} ${f(cy - r)}A${f(r)} ${f(r)} 0 0 ${limb} ${f(cx)} ${f(cy + r)}A${f(rx)} ${f(r)} 0 0 ${term} ${f(cx)} ${f(cy - r)}Z`;
  }

  /* ---------------------------------------------------------------- *
   * The compass
   * ---------------------------------------------------------------- */

  /** Which way the top of the phone points, in degrees from north, from a
   *  deviceorientation event - or null when the event cannot say (a laptop,
   *  or a phone that only reports a relative angle). */
  function headingFrom(ev, screenAngle) {
    if (!ev) return null;
    let h = null;
    if (typeof ev.webkitCompassHeading === 'number' && Number.isFinite(ev.webkitCompassHeading) && ev.webkitCompassHeading >= 0) h = ev.webkitCompassHeading;
    else if (ev.absolute === true && typeof ev.alpha === 'number' && Number.isFinite(ev.alpha)) h = 360 - ev.alpha;
    if (h === null) return null;
    return mod(h + (Number(screenAngle) || 0), 360);
  }
  /** A step from `prev` toward `next` round the circle, so the chart turns
   *  the short way and does not jitter with every twitch of the sensor. */
  function easeAngle(prev, next, k) {
    if (prev === null || prev === undefined || !Number.isFinite(prev)) return mod(next, 360);
    const d = mod(next - prev + 180, 360) - 180;
    return mod(prev + d * clamp(k === undefined ? 0.2 : k, 0, 1), 360);
  }

  /* ---------------------------------------------------------------- *
   * Alerts: what a phone can be asked, and its choices
   * ---------------------------------------------------------------- */

  const DEFAULT_PREFS = { passes: true, bright: true, clear: true, early: false, lead: 15, launches: true, showers: true };
  const LEADS = [5, 10, 15, 30];
  /** The server's rule (lib/push.js cleanPrefs), so the page never shows a
   *  choice the server would not keep. */
  function cleanPrefs(p) {
    const src = p && typeof p === 'object' ? p : {};
    const out = { ...DEFAULT_PREFS };
    for (const k of ['passes', 'bright', 'clear', 'early', 'launches', 'showers']) if (typeof src[k] === 'boolean') out[k] = src[k];
    if (LEADS.includes(Number(src.lead))) out.lead = Number(src.lead);
    return out;
  }

  /** The VAPID public key as the bytes pushManager.subscribe wants. */
  function keyBytes(b64url) {
    const s = String(b64url || '').replace(/-/g, '+').replace(/_/g, '/');
    const pad = s + '='.repeat((4 - (s.length % 4)) % 4);
    const bin = typeof atob === 'function' ? atob(pad) : Buffer.from(pad, 'base64').toString('binary');
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  /** What kind of device this is, for the install steps and for knowing
   *  whether alerts can work here at all:
   *    ios      an iPhone or iPad (alerts only once it is on the Home Screen)
   *    android  an Android phone or tablet
   *    desktop  anything else
   *  `standalone` is true when the page was opened from the Home Screen. */
  function device(env) {
    const ua = String((env && env.ua) || '');
    const touch = Number((env && env.maxTouchPoints) || 0);
    const iPadOS = /Macintosh/.test(ua) && touch > 1;
    const ios = /iPhone|iPad|iPod/.test(ua) || iPadOS;
    const android = /Android/.test(ua);
    const kind = ios ? 'ios' : android ? 'android' : 'desktop';
    // On iOS only Safari could add to the Home Screen before 16.4; since then
    // every browser's share sheet can. In-app browsers (a link opened inside
    // another app) cannot, and say so with their own markers.
    const inApp = /FBAN|FBAV|Instagram|LinkedInApp|Line\/|Twitter|GSA\//.test(ua);
    return { kind, standalone: Boolean(env && env.standalone), inApp };
  }

  /** Where alerts stand on this phone, as one word the page can act on:
   *    on            subscribed here and on the server
   *    off           could be turned on right now
   *    install       an iPhone that is not on the Home Screen yet
   *    blocked       notifications were refused for this site
   *    unsupported   this browser cannot do web push at all
   */
  function alertState(env) {
    const d = device(env);
    const has = Boolean(env && env.hasServiceWorker && env.hasPush && env.hasNotification);
    if (!has) return d.kind === 'ios' && !d.standalone ? 'install' : 'unsupported';
    if (env.permission === 'denied') return 'blocked';
    if (env.subscribed && env.permission === 'granted') return 'on';
    return 'off';
  }


  /* ---------------------------------------------------------------- *
   * Distances and speeds, in the reader's own units
   * ---------------------------------------------------------------- */

  const KM_TO_MI = 0.621371;
  /** Miles where people think in miles (the US, the UK, Liberia, Myanmar),
   *  kilometres everywhere else. A choice in the page overrides it. */
  function defaultUnits(lang) {
    return /[-_](US|GB|LR|MM)\b/i.test(String(lang || '')) ? 'mi' : 'km';
  }
  const whole = (n) => Math.round(n).toLocaleString('en-US');
  function distText(km, units) {
    const k = Number(km);
    if (!Number.isFinite(k)) return '';
    return units === 'mi' ? `${whole(k * KM_TO_MI)} mi` : `${whole(k)} km`;
  }
  /** Rounded to the nearest ten: the last digit of an orbital speed is noise. */
  function speedText(kmh, units) {
    const k = Number(kmh);
    if (!Number.isFinite(k)) return '';
    const v = units === 'mi' ? k * KM_TO_MI : k;
    return `${(Math.round(v / 10) * 10).toLocaleString('en-US')} ${units === 'mi' ? 'mph' : 'km/h'}`;
  }

  /** Where a point above the ground (latitude, longitude, height in km) is
   *  in the sky of a place: azimuth, altitude and distance. A round Earth -
   *  within about half a degree of the server's own figure, which is what
   *  "it is above your horizon right now" needs between two reads. */
  function lookFromGround(place, sub) {
    const R = 6371;
    const vec = (lat, lon, r) => [r * Math.cos(lat * RAD) * Math.cos(lon * RAD), r * Math.cos(lat * RAD) * Math.sin(lon * RAD), r * Math.sin(lat * RAD)];
    const o = vec(place.lat, place.lon, R);
    const s = vec(sub.lat, sub.lon, R + (Number(sub.altKm) || 0));
    const d = [s[0] - o[0], s[1] - o[1], s[2] - o[2]];
    const range = Math.hypot(d[0], d[1], d[2]);
    const up = [o[0] / R, o[1] / R, o[2] / R];
    const east = [-Math.sin(place.lon * RAD), Math.cos(place.lon * RAD), 0];
    const north = [-Math.sin(place.lat * RAD) * Math.cos(place.lon * RAD), -Math.sin(place.lat * RAD) * Math.sin(place.lon * RAD), Math.cos(place.lat * RAD)];
    const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    return { az: mod(Math.atan2(dot(d, east), dot(d, north)) * DEG, 360), el: Math.asin(clamp(dot(d, up) / range, -1, 1)) * DEG, rangeKm: range };
  }

  /* ---------------------------------------------------------------- *
   * Clouds over the night ahead
   * ---------------------------------------------------------------- */

  /** 0 clear, 1 some cloud, 2 mostly cloudy, 3 overcast - cloudWords' bands. */
  function cloudBand(cc) {
    const c = Number(cc);
    return c <= 20 ? 0 : c <= 50 ? 1 : c <= 80 ? 2 : 3;
  }
  /** The forecast hours that overlap [from, to], as [hourStartMs, percent]. */
  function cloudHours(hours, from, to) {
    const a = ms(from);
    const b = ms(to);
    return (hours || []).filter((h) => Array.isArray(h) && h[0] + HOUR > a && h[0] < b && h[1] !== null && h[1] !== '' && Number.isFinite(Number(h[1])));
  }
  /** One plain line for a stretch of forecast hours, or '' with none. */
  function cloudSummary(list) {
    const n = (list || []).length;
    if (!n) return '';
    const bands = list.map((h) => cloudBand(h[1]));
    const share = (test) => bands.filter(test).length / n;
    if (share((b) => b === 0) === 1) return 'Clear all night.';
    if (share((b) => b === 3) >= 0.8) return 'Overcast most of the night.';
    if (share((b) => b <= 1) >= 0.8) return 'Mostly clear.';
    if (share((b) => b >= 2) >= 0.7) return 'Mostly cloudy.';
    // A night of two halves is worth saying which half.
    const half = Math.floor(n / 2);
    const avg = (arr) => arr.reduce((s, h) => s + Number(h[1]), 0) / (arr.length || 1);
    const first = avg(list.slice(0, half));
    const second = avg(list.slice(half));
    if (half && first <= 40 && second >= 65) return 'Clear early, clouding over later.';
    if (half && first >= 65 && second <= 40) return 'Cloudy early, clearing later.';
    return 'Cloud comes and goes.';
  }

  return {
    RAD, DEG, MIN, HOUR, DAY, mod, clamp,
    roundPlace, coordText, parseCity, fold, searchCities, distanceKm, nearestCity, cityLabel,
    tzOk, timeText, dayKey, hourOf, dateText, longDate, shortDate, dayLabel, whenText, countdown, ago, lengthText,
    compass, dirWords, heightWords, COMPASS_WORDS,
    HUBBLE, qualityLabel, magWords, worthALook, nextUp, passPhase, passSentence, cloudWords, groupByDay,
    passIcs, icsFold, icsText, icsStamp,
    launchWhen, launchViewText, launchStatus, showerWhen, moonlightWords,
    planetBrightness, planetLine,
    gmstDeg, precess, altAz, project, trackAt, groundAt, landBit,
    moonPath, headingFrom, easeAngle,
    DEFAULT_PREFS, LEADS, cleanPrefs, keyBytes, device, alertState,
    defaultUnits, distText, speedText, lookFromGround, cloudBand, cloudHours, cloudSummary,
  };
});
