// The three public feeds Overhead reads, each fetched by the server, kept,
// and asked again only when its publisher refreshes:
//
//   - CelesTrak orbital elements (OMM as CSV), two small groups: STATIONS
//     (the ISS and China's Tiangong) and VISUAL (the ~150 brightest
//     satellites, Hubble among them). CelesTrak refreshes every 2 hours and
//     asks clients not to fetch more often, to request compressed data and
//     to STOP on any non-200 answer rather than retry - so a failure here
//     backs off for an hour and the last good copy is used.
//   - Launch Library 2 (The Space Devs), upcoming launches. Its free tier is
//     15 requests an hour per address, so it is read once an hour - and
//     every ten minutes (six an hour) while a launch that is "Go" or "To be
//     confirmed" is within two hours: times slip and scrubs are called
//     late, and an alert should not go out on an hour-old time.
//   - Open-Meteo, hourly cloud cover for a place (rounded to ~10 km), kept
//     for an hour per place - in memory only, never in the store.
//
// With OVERHEAD_SAMPLE_FEEDS=1 (tests, a laptop with no network) every feed
// answers from data/sample.js instead and says so (`sample: true`), and the
// page shows a "Sample data" note. It is refused on Cloud Run.

const { store } = require('./store');
const sky = require('./sky');

const SAMPLE = process.env.OVERHEAD_SAMPLE_FEEDS === '1';
if (SAMPLE && process.env.K_SERVICE) {
  throw new Error('OVERHEAD_SAMPLE_FEEDS=1 is for local use only and is refused on Cloud Run.');
}

const UA = 'Overhead/1.0 (+https://challenge.strongtechnicalconsulting.com/overhead/)';
const CELESTRAK = 'https://celestrak.org/NORAD/elements/gp.php';
const LL2 = 'https://ll.thespacedevs.com/2.3.0/launches/upcoming/';
const METEO = 'https://api.open-meteo.com/v1/forecast';

const TLE_TTL = 2 * 3600 * 1000;
const LAUNCH_TTL = 3600 * 1000;
const LAUNCH_TTL_SOON = 10 * 60 * 1000;
const CLOUD_TTL = 3600 * 1000;
const BACKOFF = 3600 * 1000;
// A second way to the same orbits. CelesTrak turns some addresses away
// without an answer - the shared ones Cloud Run calls out from among them,
// the day Overhead shipped - and with no orbits there are no passes and no
// alerts. Two free services republish CelesTrak's element sets as the two
// printed lines: the TLE API (all three satellites followed here) and Where
// the ISS at? (the ISS alone). They are asked only while CelesTrak has given
// no copy under a day old, and only for the satellites followed by name.
const BACKUPS = [
  { name: 'tle-api', ids: [25544, 48274, 20580], url: (id) => `https://tle.ivanstanojevic.me/api/tle/${id}` },
  { name: 'wheretheiss', ids: [25544], url: (id) => `https://api.wheretheiss.at/v1/satellites/${id}/tles` },
];
const BACKUP_TTL = 6 * 3600 * 1000;
const CELESTRAK_GOOD_FOR = 24 * 3600 * 1000;
const ELEMENTS_MAX_AGE = 14 * 86400000; // older than this and SGP4 is guessing
const MEM_MAX = 400;

const clock = { now: () => Date.now() };
const mem = new Map(); // key -> { at, data }
const failedAt = new Map(); // feed -> when it last failed
const flying = new Map(); // feed -> the request for it that is out right now
let fetchImpl = (...a) => fetch(...a);

async function getText(url, { timeoutMs = 8000 } = {}) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const r = await fetchImpl(url, { headers: { 'User-Agent': UA, 'Accept-Encoding': 'gzip, br' }, signal: ctl.signal });
    if (r.status !== 200) throw Object.assign(new Error(`HTTP ${r.status}`), { status: r.status });
    return await r.text();
  } finally {
    clearTimeout(timer);
  }
}

/**
 * One cached feed: memory first, then the store's copy, then the network -
 * but never the network inside `ttl` of the last fetch, nor within an hour
 * of a failure. A stale copy beats no copy. `ttl` is a number of
 * milliseconds, or a function of the copy held (how long THAT copy is good
 * for). `memoryOnly`: never written to the store - the cloud forecast is
 * keyed by a place, and nothing about a place is stored unless a phone has
 * turned alerts on.
 */
async function cached(key, ttl, load, { memoryOnly = false, name = key } = {}) {
  const now = clock.now();
  const life = (doc) => (typeof ttl === 'function' ? ttl(doc.data) : ttl);
  const m = mem.get(key);
  if (m && now - m.at < life(m)) return m;
  let doc = m || null;
  if (!doc && !memoryOnly) {
    try {
      const d = await store.get('cache', key);
      if (d && d.data) doc = { at: d.at, data: JSON.parse(d.data) };
    } catch (e) { /* the store being down must not take the page with it */ }
    if (doc && now - doc.at < life(doc)) { keep(key, doc); return doc; }
  }
  const failed = failedAt.get(key);
  if (failed && now - failed < BACKOFF) {
    if (doc) keep(key, doc);
    return doc;
  }
  // One request at a time for a feed: a page that needs the same feed twice
  // in one answer waits for the first asking, and does not ask again.
  if (flying.has(key)) return flying.get(key);
  const going = (async () => {
    try {
      const data = await load();
      const fresh = { at: now, data };
      keep(key, fresh);
      failedAt.delete(key);
      if (!memoryOnly) store.set('cache', key, { at: now, data: JSON.stringify(data) }).catch(() => {});
      return fresh;
    } catch (e) {
      failedAt.set(key, now);
      if (failedAt.size > MEM_MAX) failedAt.delete(failedAt.keys().next().value);
      // `name`, never the key: a cloud forecast's key holds a place.
      console.error(`[overhead] feed ${name} failed: ${e && e.message ? e.message : 'error'}`);
      if (doc) keep(key, doc);
      return doc;
    } finally {
      flying.delete(key);
    }
  })();
  flying.set(key, going);
  return going;
}

/** Held in memory, the newest MEM_MAX of them: one per place asked about
 *  would otherwise grow for as long as the instance lives. */
function keep(key, doc) {
  mem.delete(key);
  mem.set(key, doc);
  while (mem.size > MEM_MAX) mem.delete(mem.keys().next().value);
}

/* ------------------------------------------------------------------ *
 * Satellites
 * ------------------------------------------------------------------ */

// Who Overhead follows by name, and how bright each is at 1,000 km, fully lit
// (the "standard magnitude" pass predictors use).
const FOLLOW = {
  25544: { short: 'ISS', name: 'International Space Station', stdMag: -1.8 },
  48274: { short: 'Tiangong', name: 'Tiangong space station', stdMag: -0.8 },
  20580: { short: 'Hubble', name: 'Hubble Space Telescope', stdMag: 2.2 },
};

let satCache = { at: 0, key: '', sats: [] };

async function loadGroup(group) {
  if (SAMPLE) return require('../data/sample').omm[group] || [];
  const text = await getText(`${CELESTRAK}?GROUP=${group}&FORMAT=CSV`, { timeoutMs: 6000 });
  const rows = sky.parseOmmCsv(text);
  if (!rows.length) throw new Error('empty element set');
  return rows;
}

/** The followed satellites' printed lines from the second sources: each
 *  satellite from the first source that has good lines for it. */
async function loadBackup() {
  if (SAMPLE) return [];
  const got = await Promise.all(Object.keys(FOLLOW).map(Number).map(async (id) => {
    for (const src of BACKUPS) {
      if (!src.ids.includes(id)) continue;
      try {
        const j = JSON.parse(await getText(src.url(id), { timeoutMs: 6000 }));
        const s = sky.satFromTle(id, FOLLOW[id].name, j && j.line1, j && j.line2);
        if (clock.now() - Date.parse(s.epoch) > ELEMENTS_MAX_AGE) throw new Error('old elements');
        return { id, line1: s.tle[0], line2: s.tle[1], from: src.name };
      } catch (e) { /* the next source */ }
    }
    return null;
  }));
  const rows = got.filter(Boolean);
  if (!rows.length) throw new Error('no second source answered');
  return rows;
}

/** Every satellite Overhead knows, as SGP4 records, newest elements.
 *  `at` is when the stations' elements were read (0: there are none);
 *  `from` is 'celestrak' or 'backup'. */
async function satellites() {
  const [st, vi] = await Promise.all([
    cached('tle-stations', TLE_TTL, () => loadGroup('STATIONS')),
    cached('tle-visual', TLE_TTL, () => loadGroup('VISUAL')),
  ]);
  const good = st && clock.now() - st.at < CELESTRAK_GOOD_FOR;
  const bk = good ? null : await cached('tle-backup', BACKUP_TTL, loadBackup);
  const key = `${st ? st.at : 0}/${vi ? vi.at : 0}/${bk ? bk.at : 0}`;
  if (satCache.key === key && satCache.sats.length) return satCache;
  // Of the stations group, keep only the stations themselves: the rest are
  // docked modules, cargo ships and debris riding along.
  const rows = new Map();
  for (const r of (vi ? vi.data : [])) rows.set(Number(r.NORAD_CAT_ID), r);
  for (const r of (st ? st.data : [])) if (FOLLOW[Number(r.NORAD_CAT_ID)]) rows.set(Number(r.NORAD_CAT_ID), r);
  const sats = [];
  for (const r of rows.values()) {
    const id = Number(r.NORAD_CAT_ID);
    try {
      const s = sky.satFromOmm(r);
      if (FOLLOW[id]) Object.assign(s, FOLLOW[id], { followed: true });
      sats.push(s);
    } catch (e) { /* an element set SGP4 will not take is skipped */ }
  }
  // The second source's lines take the place of an old or missing copy.
  let backed = false;
  for (const r of (bk ? bk.data : [])) {
    if (!FOLLOW[r.id]) continue;
    try {
      const s = Object.assign(sky.satFromTle(r.id, FOLLOW[r.id].name, r.line1, r.line2), FOLLOW[r.id], { followed: true });
      const i = sats.findIndex((x) => x.id === r.id);
      if (i >= 0) sats[i] = s; else sats.push(s);
      backed = true;
    } catch (e) { /* lines SGP4 will not take are skipped */ }
  }
  satCache = { at: backed ? bk.at : (st ? st.at : 0), from: backed ? 'backup' : 'celestrak', key, sats, sample: SAMPLE };
  return satCache;
}

/* ------------------------------------------------------------------ *
 * Launches
 * ------------------------------------------------------------------ */

function slimLaunch(l) {
  const pad = l.pad || {};
  const loc = pad.location || {};
  // A pad with no position has none: Number(null) is 0, which is a real place.
  const has = (v) => v !== undefined && v !== null && String(v).trim() !== '';
  const num = (v) => (has(v) ? Number(v) : NaN);
  const lat = num(has(pad.latitude) ? pad.latitude : loc.latitude);
  const lon = num(has(pad.longitude) ? pad.longitude : loc.longitude);
  const mission = l.mission || {};
  const conf = (l.rocket && l.rocket.configuration) || {};
  const vids = Array.isArray(mission.vid_urls) ? mission.vid_urls : (Array.isArray(l.vid_urls) ? l.vid_urls : []);
  const watch = vids.map((v) => (v && v.url) || '').find((u) => /^https:\/\/(www\.)?(youtube\.com|youtu\.be|x\.com|twitter\.com|spacex\.com|nasa\.gov|plus\.nasa\.gov|blueorigin\.com|rocketlabcorp\.com|rocketlabusa\.com|ulalaunch\.com)\//i.test(u)) || null;
  return {
    id: String(l.id || '').slice(0, 64),
    name: String(l.name || '').slice(0, 140),
    net: l.net || null,
    precision: (l.net_precision && l.net_precision.name) || null,
    windowEnd: l.window_end || null,
    status: (l.status && (l.status.abbrev || l.status.name)) || null,
    statusName: (l.status && l.status.name) || null,
    provider: (l.launch_service_provider && l.launch_service_provider.name) || null,
    rocket: conf.full_name || conf.name || null,
    mission: mission.name || null,
    missionText: mission.description ? String(mission.description).slice(0, 600) : null,
    orbit: (mission.orbit && (mission.orbit.name || mission.orbit.abbrev)) || null,
    pad: pad.name || null,
    place: loc.name || null,
    lat: Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? lat : null,
    lon: Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? lon : null,
    watch,
  };
}

/** How long a copy of the launch list is good for: ten minutes while one
 *  that could still go is within two hours (or left within the last half
 *  hour - a hold is announced late too), an hour otherwise. */
function launchTtl(list) {
  const now = clock.now();
  const soon = (Array.isArray(list) ? list : []).some((l) => {
    if (!l || !l.net || !['Go', 'TBC'].includes(l.status)) return false;
    const left = Date.parse(l.net) - now;
    return left < 2 * 3600 * 1000 && left > -30 * 60 * 1000;
  });
  return soon ? LAUNCH_TTL_SOON : LAUNCH_TTL;
}

async function launches() {
  const c = await cached('launches', launchTtl, async () => {
    if (SAMPLE) return require('../data/sample').launches(clock.now());
    const text = await getText(`${LL2}?limit=15&hide_recent_previous=true`, { timeoutMs: 10000 });
    const j = JSON.parse(text);
    return (j.results || []).map(slimLaunch);
  });
  return { at: c ? c.at : 0, list: c ? c.data : [], sample: SAMPLE };
}

/* ------------------------------------------------------------------ *
 * Clouds
 * ------------------------------------------------------------------ */

/** Hourly cloud cover (percent) for the next three days, keyed by the
 *  hour's start in ms. Places are rounded to 0.1 degree (~10 km). */
async function clouds(lat, lon) {
  const la = Math.round(lat * 10) / 10;
  const lo = Math.round(lon * 10) / 10;
  const c = await cached(`clouds:${la},${lo}`, CLOUD_TTL, async () => {
    if (SAMPLE) return require('../data/sample').clouds(clock.now());
    const url = `${METEO}?latitude=${la}&longitude=${lo}&hourly=cloud_cover&forecast_days=3&timezone=GMT&timeformat=unixtime`;
    const j = JSON.parse(await getText(url));
    const t = (j.hourly && j.hourly.time) || [];
    const cc = (j.hourly && j.hourly.cloud_cover) || [];
    // An hour with no figure stays unknown: Number(null) is 0, which would read as a clear sky.
    return t.map((s, i) => [Number(s) * 1000, cc[i] === null || cc[i] === undefined || cc[i] === '' ? NaN : Math.round(Number(cc[i]))]).filter((x) => Number.isFinite(x[0]) && Number.isFinite(x[1]) && x[1] >= 0 && x[1] <= 100);
  }, { memoryOnly: true, name: 'clouds' });
  return { at: c ? c.at : 0, hours: c ? c.data : [], sample: SAMPLE };
}

/** Cloud cover (percent) in the hour that holds `t`, or null if unknown. */
function cloudAt(hours, t) {
  for (const [h, cc] of hours) if (t >= h && t < h + 3600000) return cc;
  return null;
}

function _reset() { mem.clear(); failedAt.clear(); flying.clear(); satCache = { at: 0, key: '', sats: [] }; }
function _setFetch(f) { fetchImpl = f; }

module.exports = { satellites, launches, clouds, cloudAt, launchTtl, FOLLOW, BACKUPS, SAMPLE, clock, slimLaunch, UA, MEM_MAX, _reset, _setFetch, _held: () => mem.size };
