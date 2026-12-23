// Overhead - the sky over you, live: where the space station is right now,
// when it next flies over and whether you will see it, tonight's Moon and
// planets, rocket launches you could watch from your yard, and a push alert
// before any of it happens. See CLAUDE.md.
//
// What the server does:
//
//   - fetches and keeps three public feeds (lib/feeds.js): CelesTrak's
//     orbital elements, Launch Library 2's launches, Open-Meteo's clouds;
//   - works out one place's sky from them (lib/sky.js, lib/plan.js) for
//     GET /api/tonight and GET /api/live - the place is rounded to about a
//     kilometre first, and not kept;
//   - keeps the push subscriptions of phones that turned alerts on, with
//     that rounded place and their choices, and sends alerts from POST
//     /api/tick (lib/alerts.js);
//   - the shared account (sign-in) at /api/auth, as every lab app has.
//     Nothing in Overhead needs it.
//
// NO MODEL IS CALLED ANYWHERE IN OVERHEAD.

const path = require('path');
const express = require('express');

const { store, MEMORY, memoryIdentityStore } = require('./lib/store');
const identityLib = require('./lib/identity');
const plan = require('./lib/plan');
const push = require('./lib/push');
const alerts = require('./lib/alerts');
const feeds = require('./lib/feeds');
const core = require('./public/overhead-core');

const PORT = process.env.PORT || 8080;
const clock = plan.clock;

const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use((req, res, next) => {
  // No inline script anywhere: every app in the lab shares one origin, so
  // one app's injection must not run script as the others.
  res.set('Content-Security-Policy', "script-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'self' https://strongtechnicalconsulting.com https://www.strongtechnicalconsulting.com");
  res.set('X-Content-Type-Options', 'nosniff');
  res.set('Referrer-Policy', 'no-referrer');
  // The compass needs the phone's motion sensors, on this page only.
  res.set('Permissions-Policy', 'accelerometer=(self), gyroscope=(self), magnetometer=(self), geolocation=(self), camera=(), microphone=()');
  next();
});

// Writes come from this app's own page (or a scheduler with no browser at
// all): a JSON body, and never a request a browser marks as cross-site.
app.use((req, res, next) => {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return next();
  if (!req.path.startsWith('/api/') || req.path.startsWith('/api/auth/')) return next();
  const site = String(req.get('sec-fetch-site') || '');
  if (site && site !== 'same-origin' && site !== 'none') return res.status(403).json({ error: 'That came from another site.' });
  const origin = req.get('origin');
  if (origin) {
    let ok = false;
    try { ok = new URL(origin).host === req.get('host'); } catch (e) { ok = false; }
    if (!ok) return res.status(403).json({ error: 'That came from another site.' });
  }
  if (!req.is('application/json')) return res.status(415).json({ error: 'Send JSON.' });
  return next();
});
app.use(express.json({ limit: '8kb' }));

/* ------------------------------------------------------------------ *
 * The shared account (nothing here needs it; it is mounted so the lab's
 * one sign-in and its confirm-your-email banner behave as everywhere)
 * ------------------------------------------------------------------ */

const identityStore = MEMORY ? memoryIdentityStore() : require('./lib/identity-store').store;
const SECRET = () => process.env.IDENTITY_SESSION_SECRET || (MEMORY ? 'local-dev-secret' : '');
const identity = identityLib.create({
  store: identityStore,
  secret: SECRET,
  app: 'overhead',
  baseDomain: process.env.PASSKEY_RP_ID || '',
  rpName: 'Overhead',
  mountPath: '/api/auth',
});
identity.mount(app);

/* ------------------------------------------------------------------ *
 * Errors and limits
 * ------------------------------------------------------------------ */

function httpError(status, message) { return Object.assign(new Error(message), { status, expose: true }); }
function fail(res, err, fallback = 'Something went wrong.') {
  const mine = Boolean(err && err.expose && err.status);
  if (!mine) console.error(err && err.stack ? err.stack.split('\n').slice(0, 4).join('\n').replace(/\{.*$/gm, '') : 'error');
  res.status(mine ? err.status : 500).json({ error: mine ? err.message : fallback });
}
const route = (fallback, fn) => async (req, res) => { try { await fn(req, res); } catch (err) { fail(res, err, fallback); } };

function ipKey(req) {
  const ip = identityLib.clientIp(req);
  if (ip.startsWith('::ffff:')) return ip.slice(7);
  if (ip.includes(':') && !ip.includes('.')) return ip.split(':').slice(0, 4).join(':'); // IPv6 by its /64
  return ip;
}
const lim = (max, windowMs) => identityLib.createLimiter({ max, windowMs });
// maxPhones: every phone with alerts on is worked through on each tick, a
// second or so of sums for each new place each hour, inside one request. A
// hundred is what that can carry; past it a new phone is told alerts are
// full (everything else still works).
const LIMITS = { readsPerIp: 120, readWindowMs: 10 * 60000, writesPerIp: 30, writeWindowMs: 10 * 60000, testsPerPhone: 3, testWindowMs: 3600000, phonesPerIp: 10, phoneWindowMs: 24 * 3600000, maxPhones: 100 };
const reads = lim(LIMITS.readsPerIp, LIMITS.readWindowMs);
const writes = lim(LIMITS.writesPerIp, LIMITS.writeWindowMs);
const tests = lim(LIMITS.testsPerPhone, LIMITS.testWindowMs);
const newPhones = lim(LIMITS.phonesPerIp, LIMITS.phoneWindowMs);
function countRead(req) { if (!reads.hit(ipKey(req))) throw httpError(429, 'That’s a lot from here. Wait a minute and try again.'); }
function countWrite(req) { if (!writes.hit(ipKey(req))) throw httpError(429, 'That’s a lot from here. Wait a minute and try again.'); }

function placeFrom(src) {
  const p = plan.place(src.lat, src.lon);
  if (!p) throw httpError(400, 'That place could not be read. Pick it again.');
  return p;
}
function tzFrom(src) {
  const tz = src.tz || 'America/New_York';
  if (!plan.tzOk(tz)) throw httpError(400, 'That time zone could not be read.');
  return tz;
}

app.get(['/api/health', '/healthz'], (_req, res) => res.json({ ok: true, store: store.kind }));

/* ------------------------------------------------------------------ *
 * The sky
 * ------------------------------------------------------------------ */

app.get('/api/tonight', route('Could not work out the sky just now.', async (req, res) => {
  countRead(req);
  const p = placeFrom(req.query);
  const tz = tzFrom(req.query);
  const body = await plan.tonight(p, tz);
  res.set('Cache-Control', 'private, max-age=60');
  res.json(body);
}));

app.get('/api/live', route('Could not work out the sky just now.', async (req, res) => {
  countRead(req);
  const p = placeFrom(req.query);
  const body = await plan.live(p);
  res.set('Cache-Control', 'private, max-age=30');
  res.json(body);
}));

// One pass as a calendar file. The page links here rather than building a
// file itself: a phone's own browser knows what to do with a calendar file
// it is served (iOS offers "Add to Calendar"), which is not true of one
// made in the page. The pass is found again here - the caller names it by
// satellite and start time, and gets the server's own numbers, never theirs.
// Start times move by a second or two when new orbits are published, so the
// nearest pass of that satellite within 90 seconds is the one meant.
app.get('/api/pass.ics', route('Could not make that calendar entry.', async (req, res) => {
  countRead(req);
  const p = placeFrom(req.query);
  const tz = tzFrom(req.query);
  const sat = Number(req.query.sat);
  const start = Date.parse(String(req.query.start || ''));
  if (!Number.isInteger(sat) || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d{1,3})?Z$/.test(String(req.query.start || '')) || !Number.isFinite(start)) throw httpError(400, 'That pass could not be read.');
  let pass = null;
  for (const x of await plan.passesFor(p)) {
    if (x.sat !== sat) continue;
    const off = Math.abs(Date.parse(x.start) - start);
    if (off <= 90000 && (!pass || off < Math.abs(Date.parse(pass.start) - start))) pass = x;
  }
  if (!pass) throw httpError(404, 'That pass has gone by, or its time has moved. Open Overhead for the latest.');
  res.set('Content-Type', 'text/calendar; charset=utf-8');
  res.set('Content-Disposition', `inline; filename="${String(pass.short).toLowerCase().replace(/[^a-z0-9]/g, '') || 'station'}-pass.ics"`);
  res.set('Cache-Control', 'private, max-age=300');
  res.send(core.passIcs(pass, tz, clock.now()));
}));

/* ------------------------------------------------------------------ *
 * Alerts
 * ------------------------------------------------------------------ */

app.get('/api/push/key', route('Alerts are not available just now.', async (_req, res) => {
  const k = await push.keys();
  res.set('Cache-Control', 'public, max-age=3600');
  res.json({ key: k.publicKey });
}));

function subFrom(body) {
  const sub = push.cleanSubscription(body && body.subscription);
  if (!sub) throw httpError(400, 'This browser’s alert subscription could not be read. Turn alerts off and on again.');
  return sub;
}

app.post('/api/push/subscribe', route('Could not turn alerts on.', async (req, res) => {
  countWrite(req);
  const sub = subFrom(req.body);
  const p = placeFrom(req.body);
  const tz = tzFrom(req.body);
  const prefs = push.cleanPrefs(req.body.prefs);
  const id = push.subId(sub.endpoint);
  const now = new Date(clock.now()).toISOString();
  let isNew = false;
  if (!(await store.get('subs', id))) {
    // Counted only for a phone the server has not seen: a list of at most
    // maxPhones + 1 documents.
    const have = await store.list('subs', { limit: LIMITS.maxPhones + 1 });
    if (have.length >= LIMITS.maxPhones) throw httpError(503, 'Alerts are full for now - Overhead is a trial with room for a limited number of phones. Everything else still works.');
  }
  await store.transact('subs', id, (cur) => {
    if (!cur) {
      isNew = true;
      if (!newPhones.hit(ipKey(req))) throw httpError(429, 'Too many phones from here today.');
    }
    return { endpoint: sub.endpoint, keys: sub.keys, lat: p.lat, lon: p.lon, tz, prefs, sent: (cur && cur.sent) || {}, createdAt: (cur && cur.createdAt) || now, updatedAt: now };
  });
  res.json({ ok: true, prefs, created: isNew });
}));

app.post('/api/push/unsubscribe', route('Could not turn alerts off.', async (req, res) => {
  countWrite(req);
  const sub = subFrom(req.body);
  await store.remove('subs', push.subId(sub.endpoint));
  res.json({ ok: true });
}));

/** Does the server still have this phone? (The page asks on open, so a
 *  phone whose record was removed shows alerts as off, not falsely on.) */
app.post('/api/push/status', route('Could not check alerts.', async (req, res) => {
  countRead(req);
  const sub = subFrom(req.body);
  const doc = await store.get('subs', push.subId(sub.endpoint));
  res.json({ on: Boolean(doc), prefs: doc ? push.cleanPrefs(doc.prefs) : null });
}));

app.post('/api/push/test', route('Could not send a test alert.', async (req, res) => {
  countWrite(req);
  const sub = subFrom(req.body);
  const id = push.subId(sub.endpoint);
  const doc = await store.get('subs', id);
  if (!doc) throw httpError(404, 'Alerts are off on this phone. Turn them on first.');
  if (!tests.hit(id)) throw httpError(429, 'That’s three test alerts this hour. Try again later.');
  const r = await push.send({ ...doc, id }, {
    title: 'Overhead is watching the sky',
    body: 'Alerts are on. You’ll hear from me before the space station flies over a sky you can see it in.',
    tag: 'test',
    url: './',
  }, { ttl: 600, urgency: 'normal' });
  if (r !== 'sent') throw httpError(502, r === 'gone' ? 'This phone’s alert subscription has expired. Turn alerts off and on again.' : 'The test alert could not be sent. Try again in a minute.');
  res.json({ ok: true });
}));

// Called every ten minutes by .github/workflows/overhead-tick.yml. Safe for
// anyone to call: it runs at most once a minute and never sends twice. The
// answer is counts only - nothing about any phone.
app.post('/api/tick', route('Tick failed.', async (_req, res) => {
  const r = await alerts.tick();
  res.set('Cache-Control', 'no-store');
  res.json(r);
}));

/* ------------------------------------------------------------------ *
 * The page
 * ------------------------------------------------------------------ */

const PUBLIC = path.join(__dirname, 'public');
const INDEX = path.join(PUBLIC, 'index.html');
// The service worker must never be served stale, or a fix to it waits a day.
app.get('/sw.js', (_req, res) => {
  res.set('Cache-Control', 'no-cache');
  res.set('Content-Type', 'text/javascript; charset=utf-8');
  res.sendFile(path.join(PUBLIC, 'sw.js'));
});
app.use(express.static(PUBLIC, { maxAge: '5m' }));
app.get('*', (req, res, next) => {
  if (req.path.startsWith('/api/')) return next();
  res.sendFile(INDEX);
});
app.use('/api', (_req, res) => res.status(404).json({ error: 'Not found.' }));
// eslint-disable-next-line no-unused-vars
app.use((err, _req, res, _next) => {
  // Never log a parse error's message: V8 quotes the start of the body in it.
  if (err && err.type === 'entity.too.large') return res.status(413).json({ error: 'That is too much to send at once.' });
  if (err && err.type === 'entity.parse.failed') return res.status(400).json({ error: 'That request could not be read.' });
  console.error(err && err.stack ? err.stack.split('\n').slice(0, 2).join('\n') : 'error');
  res.status(500).json({ error: 'Something went wrong.' });
});

if (require.main === module) {
  // OVERHEAD_DEV_MOUNT=/overhead runs it the way the lab host does: mounted
  // under a prefix, with the bare prefix redirected to its slash form.
  const mount = String(process.env.OVERHEAD_DEV_MOUNT || '').replace(/\/+$/, '');
  let server = app;
  if (mount) {
    server = express();
    server.use((req, res, next) => (req.path === mount ? res.redirect(301, `${mount}/`) : next()));
    server.use(mount, app);
    server.get('/', (_req, res) => res.redirect(302, `${mount}/`));
  }
  server.listen(PORT, () => console.log(`overhead listening on ${PORT}${mount ? ` at ${mount}/` : ''}${MEMORY ? ' (memory store)' : ''}${feeds.SAMPLE ? ' (sample feeds)' : ''}`));
}

module.exports = { app, identity, identityStore, store, clock, LIMITS };
