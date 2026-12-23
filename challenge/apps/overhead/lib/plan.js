// What the page and the alerts are built from: one place's sky, worked out
// from the feeds and kept for a while so a busy evening costs little.

const sky = require('./sky');
const feeds = require('./feeds');

const clock = feeds.clock;

/** Places are rounded to 0.01 degree (about a kilometre) before anything is
 *  worked out or kept: pass times do not change over that distance, and the
 *  server never holds where someone is more exactly than that. */
function place(lat, lon) {
  // A number, or a number as text. Number([34]) is 34 and Number('') is 0.
  const plain = (v) => typeof v === 'number' || (typeof v === 'string' && v.trim() !== '');
  if (!plain(lat) || !plain(lon)) return null;
  const la = Number(lat);
  const lo = Number(lon);
  if (!Number.isFinite(la) || !Number.isFinite(lo) || la < -85 || la > 85 || lo < -180 || lo > 180) return null;
  return { lat: Math.round(la * 100) / 100, lon: Math.round(lo * 100) / 100 };
}

function tzOk(tz) {
  if (typeof tz !== 'string' || tz.length > 64 || !/^[A-Za-z_]+(\/[A-Za-z0-9_+-]+){0,2}$/.test(tz)) return false;
  try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return true; } catch (e) { return false; }
}

function localDate(d, tz) {
  // en-CA formats as YYYY-MM-DD.
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}
function localHour(d, tz) {
  return Number(new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: 'numeric', hourCycle: 'h23' }).format(d));
}
function timeText(d, tz) {
  return new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: 'numeric', minute: '2-digit' }).format(d);
}

/* ------------------------------------------------------------------ *
 * Passes, cached per satellite, place, element set and hour
 * ------------------------------------------------------------------ */

const passCache = new Map();
const PASS_HOURS = 240; // ten days

/** `only`: a list of satellite numbers, when the caller wants fewer than
 *  everything followed (alerts never ask for Hubble, which saves a third
 *  of the sums for a place nobody has opened the page for). */
async function passesFor(p, only) {
  const { sats, key } = await feeds.satellites();
  const now = clock.now();
  const hour = Math.floor(now / 3600000) * 3600000;
  const out = [];
  for (const s of sats.filter((x) => x.followed && (!only || only.includes(x.id)))) {
    const ck = `${s.id}:${p.lat},${p.lon}:${key}:${hour}`;
    let list = passCache.get(ck);
    if (!list) {
      list = sky.passes(s, p, new Date(hour), PASS_HOURS, { stdMag: s.stdMag }).map((x) => ({ ...x, short: s.short, full: s.name }));
      passCache.set(ck, list);
      if (passCache.size > 300) passCache.delete(passCache.keys().next().value);
    }
    out.push(...list);
  }
  return out.filter((x) => Date.parse(x.end) > now).sort((a, b) => a.start.localeCompare(b.start));
}

/* ------------------------------------------------------------------ *
 * The page's two reads
 * ------------------------------------------------------------------ */

async function tonight(p, tz) {
  const now = new Date(clock.now());
  const [ps, sat, ln, cl] = await Promise.all([passesFor(p), feeds.satellites(), feeds.launches(), feeds.clouds(p.lat, p.lon)]);
  const n = sky.night(p, now);
  const withSky = ps.map((x) => ({ ...x, cloud: feeds.cloudAt(cl.hours, Date.parse(x.start)) }));
  const iss = sat.sats.find((s) => s.id === 25544);
  let issNow = null;
  if (iss) {
    const l = sky.look(iss, now, p);
    if (l) {
      issNow = {
        lat: Math.round(l.lat * 100) / 100,
        lon: Math.round(l.lon * 100) / 100,
        altKm: Math.round(l.altKm),
        speedKmh: Math.round(l.speedKms * 3600),
        az: Math.round(l.az * 10) / 10,
        el: Math.round(l.el * 10) / 10,
        distanceKm: Math.round(l.range),
        ground: sky.groundTrack(iss, now, 10, 10),
        t0: now.toISOString(),
      };
    }
  }
  const launches = ln.list
    .filter((l) => l.net && Date.parse(l.net) > now.getTime() - 2 * 3600000)
    .slice(0, 10)
    .map((l) => ({ ...l, view: sky.launchView(p, { lat: l.lat, lon: l.lon }, l.net) }));
  const cloudsAhead = cl.hours.filter(([t]) => t >= now.getTime() - 3600000 && t < now.getTime() + 36 * 3600000);
  return {
    sample: Boolean(sat.sample || ln.sample || cl.sample),
    place: p,
    tz,
    now: now.toISOString(),
    night: n,
    moon: sky.moon(p, now),
    planets: sky.planets(p, now, n),
    passes: withSky,
    iss: issNow,
    clouds: cloudsAhead,
    launches,
    showers: sky.nextShowers(now, 3, (d) => localDate(d, tz)),
    feeds: { elementsAt: sat.at ? new Date(sat.at).toISOString() : null, elementsFrom: sat.at ? sat.from || 'celestrak' : null, launchesAt: ln.at ? new Date(ln.at).toISOString() : null, cloudsAt: cl.at ? new Date(cl.at).toISOString() : null },
  };
}

/** The live sky: every known satellite that is up (or about to be) in the
 *  next ten minutes, as a path the page moves the dot along, plus the Sun,
 *  the Moon and the planets now. */
async function live(p) {
  const now = new Date(clock.now());
  const { sats, sample } = await feeds.satellites();
  const out = [];
  for (const s of sats) {
    const tr = sky.track(s, p, now, 10, 5);
    if (tr) out.push({ id: s.id, name: s.followed ? s.short : null, followed: Boolean(s.followed), track: tr });
  }
  return { sample: Boolean(sample), t0: now.toISOString(), step: 5, sats: out, bodies: sky.bodiesNow(p, now) };
}

function _reset() { passCache.clear(); }

module.exports = { place, tzOk, localDate, localHour, timeText, passesFor, tonight, live, clock, _reset };
