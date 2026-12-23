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
//     for an hour per place.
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

const clock = { now: () => Date.now() };
const mem = new Map(); // key -> { at, data }
const failedAt = new Map(); // feed -> when it last failed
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
 * for).
 */
async function cached(key, ttl, load) {
  const now = clock.now();
  const life = (doc) => (typeof ttl === 'function' ? ttl(doc.data) : ttl);
  const m = mem.get(key);
  if (m && now - m.at < life(m)) return m;
  let doc = m || null;
  if (!doc) {
    try {
      const d = await store.get('cache', key);
      if (d && d.data) doc = { at: d.at, data: JSON.parse(d.data) };
    } catch (e) { /* the store being down must not take the page with it */ }
    if (doc && now - doc.at < life(doc)) { mem.set(key, doc); return doc; }
  }
  const failed = failedAt.get(key);
  if (failed && now - failed < BACKOFF) {
    if (doc) mem.set(key, doc);
    return doc;
  }
  try {
    const data = await load();
    const fresh = { at: now, data };
    mem.set(key, fresh);
    failedAt.delete(key);
    store.set('cache', key, { at: now, data: JSON.stringify(data) }).catch(() => {});
    return fresh;
  } catch (e) {
    failedAt.set(key, now);
    console.error(`[overhead] feed ${key} failed: ${e && e.message ? e.message : 'error'}`);
    if (doc) mem.set(key, doc);
    return doc;
  }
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
  const text = await getText(`${CELESTRAK}?GROUP=${group}&FORMAT=CSV`);
  const rows = sky.parseOmmCsv(text);
  if (!rows.length) throw new Error('empty element set');
  return rows;
}

/** Every satellite Overhead knows, as SGP4 records, newest elements. */
async function satellites() {
  const st = await cached('tle-stations', TLE_TTL, () => loadGroup('STATIONS'));
  const vi = await cached('tle-visual', TLE_TTL, () => loadGroup('VISUAL'));
  const key = `${st ? st.at : 0}/${vi ? vi.at : 0}`;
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
  satCache = { at: Math.min(st ? st.at : 0, vi ? vi.at : 0), key, sats, sample: SAMPLE };
  return satCache;
}

/* ------------------------------------------------------------------ *
 * Launches
 * ------------------------------------------------------------------ */

function slimLaunch(l) {
  const pad = l.pad || {};
  const loc = pad.location || {};
  const lat = Number(pad.latitude !== undefined ? pad.latitude : loc.latitude);
  const lon = Number(pad.longitude !== undefined ? pad.longitude : loc.longitude);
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
    lat: Number.isFinite(lat) ? lat : null,
    lon: Number.isFinite(lon) ? lon : null,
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
    return t.map((s, i) => [s * 1000, Math.round(Number(cc[i]))]).filter((x) => Number.isFinite(x[1]));
  });
  return { at: c ? c.at : 0, hours: c ? c.data : [], sample: SAMPLE };
}

/** Cloud cover (percent) in the hour that holds `t`, or null if unknown. */
function cloudAt(hours, t) {
  for (const [h, cc] of hours) if (t >= h && t < h + 3600000) return cc;
  return null;
}

function _reset() { mem.clear(); failedAt.clear(); satCache = { at: 0, key: '', sats: [] }; }
function _setFetch(f) { fetchImpl = f; }

module.exports = { satellites, launches, clouds, cloudAt, launchTtl, FOLLOW, SAMPLE, clock, slimLaunch, UA, _reset, _setFetch };
