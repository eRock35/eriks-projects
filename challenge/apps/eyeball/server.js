// Eyeball - a daily game for the eye: five charts a day, the same five for
// everyone, each asking for one number read off it by eye. How strong is
// the link, where is the average, what share is coral, where is it heading,
// how many dots.
//
// The game itself runs on the phone: the charts, the answers and a player's
// own record are all made and kept there (public/eyeball-core.js holds the
// rules, and the server runs the same file). What the server does:
//
//   - keeps the push subscriptions of phones that turned alerts on, with
//     their time zone, their two choices and the last day they said they
//     played, and sends "today's five are up" from POST /api/tick
//     (lib/push.js, lib/daily.js);
//   - keeps crews: a few friends, one code, a board of the day's scores -
//     scored here from the answers, never taken from the phone
//     (lib/crews.js);
//   - the shared account (sign-in) at /api/auth, as every lab app has.
//     Nothing in Eyeball needs it.
//
// NO MODEL IS CALLED ANYWHERE IN EYEBALL.

const path = require('path');
const express = require('express');

const { store, MEMORY, memoryIdentityStore } = require('./lib/store');
const identityLib = require('./lib/identity');
const push = require('./lib/push');
const daily = require('./lib/daily');
const crews = require('./lib/crews');

const PORT = process.env.PORT || 8080;
const clock = daily.clock;

const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use((req, res, next) => {
  // No inline script anywhere: every app in the lab shares one origin, so
  // one app's injection must not run script as the others.
  res.set('Content-Security-Policy', "script-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'self' https://strongtechnicalconsulting.com https://www.strongtechnicalconsulting.com");
  res.set('X-Content-Type-Options', 'nosniff');
  res.set('Referrer-Policy', 'no-referrer');
  // A game of looking at charts needs nothing from the phone but its screen.
  res.set('Permissions-Policy', 'accelerometer=(), gyroscope=(), magnetometer=(), geolocation=(), camera=(), microphone=()');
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
  app: 'eyeball',
  baseDomain: process.env.PASSKEY_RP_ID || '',
  rpName: 'Eyeball',
  mountPath: '/api/auth',
});
identity.mount(app);

/* ------------------------------------------------------------------ *
 * Errors and limits
 * ------------------------------------------------------------------ */

function httpError(status, message) { return Object.assign(new Error(message), { status, expose: true }); }
/** What the log gets of an error nobody planned for: its kind, its code if
 *  it has one, and where it was thrown. Never its message - a store's error
 *  can name the record it was reading, and a record's name here can be a
 *  crew's code or stand for a phone. */
function logLine(err) {
  if (!err || !err.stack) return 'error';
  const stack = String(err.stack);
  const head = `${err.name}: ${err.message}`;
  const frames = (stack.startsWith(head) ? stack.slice(head.length) : stack).split('\n').filter((l) => /^\s+at .*:\d+:\d+\)?$/.test(l)).slice(0, 3);
  const code = typeof err.code === 'number' || typeof err.code === 'string' ? ` (${String(err.code).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 40)})` : '';
  return [`${String(err.name || 'Error').replace(/[^A-Za-z]/g, '').slice(0, 40)}${code}`, ...frames].join('\n');
}
function fail(res, err, fallback = 'Something went wrong.') {
  const mine = Boolean(err && err.expose && err.status);
  if (!mine) console.error(logLine(err));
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
// maxPhones, maxMembers and maxCrews say how big a trial this is: see
// lib/daily.js and lib/crews.js. The rest slow one address down. All of it
// is counted in memory, per instance.
const LIMITS = {
  readsPerIp: 120, readWindowMs: 10 * 60000,
  writesPerIp: 40, writeWindowMs: 10 * 60000,
  testsPerPhone: 3, testWindowMs: 3600000,
  phonesPerIp: 10, phoneWindowMs: 24 * 3600000, maxPhones: daily.MAX_PHONES,
  crewsPerIp: 5, crewWindowMs: 24 * 3600000, maxMembers: crews.MAX_MEMBERS, maxCrews: crews.MAX_CREWS,
};
const reads = lim(LIMITS.readsPerIp, LIMITS.readWindowMs);
const writes = lim(LIMITS.writesPerIp, LIMITS.writeWindowMs);
const tests = lim(LIMITS.testsPerPhone, LIMITS.testWindowMs);
const newPhones = lim(LIMITS.phonesPerIp, LIMITS.phoneWindowMs);
const newCrews = lim(LIMITS.crewsPerIp, LIMITS.crewWindowMs);
function countRead(req) { if (!reads.hit(ipKey(req))) throw httpError(429, 'That’s a lot from here. Wait a minute and try again.'); }
function countWrite(req) { if (!writes.hit(ipKey(req))) throw httpError(429, 'That’s a lot from here. Wait a minute and try again.'); }

app.get(['/api/health', '/healthz'], (_req, res) => res.json({ ok: true, store: store.kind }));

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
// No zone is guessed for a phone that names none: an alert at the wrong
// hour of someone's day is worse than no alert.
function tzFrom(body) {
  const tz = daily.cleanZone(body && body.tz);
  if (!tz) throw httpError(400, 'That time zone could not be read.');
  return tz;
}

app.post('/api/push/subscribe', route('Could not turn alerts on.', async (req, res) => {
  countWrite(req);
  const sub = subFrom(req.body);
  const tz = tzFrom(req.body);
  const prefs = push.cleanPrefs(req.body.prefs);
  const id = push.subId(sub.endpoint);
  const now = new Date(clock.now()).toISOString();
  if (!(await store.get('subs', id))) {
    // Counted only for a phone the server has not seen: a list of at most
    // maxPhones + 1 documents.
    const have = await store.list('subs', { limit: LIMITS.maxPhones + 1 });
    if (have.length >= LIMITS.maxPhones) throw httpError(503, 'Alerts are full for now - Eyeball is a trial with room for a limited number of phones. Everything else still works.');
    if (!newPhones.hit(ipKey(req))) throw httpError(429, 'Too many phones from here today.');
  }
  let isNew = false;
  await store.transact('subs', id, (cur) => {
    isNew = !cur;
    // What it has played is the phone's to say, and optional here: turning
    // alerts on after today's game must not bring "today's five are up".
    const played = daily.latest(cur, req.body.lastDay, req.body.streak);
    return { endpoint: sub.endpoint, keys: sub.keys, tz, prefs, lastDay: played.lastDay, streak: played.streak, sent: (cur && cur.sent) || {}, createdAt: (cur && cur.createdAt) || now, updatedAt: now };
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

/** The page says so when a day's five are done, so the phone is not told
 *  they are waiting, and so its alerts can speak of its streak. The later
 *  day stands (lib/daily.js `latest`). */
app.post('/api/push/played', route('Could not note that game.', async (req, res) => {
  countWrite(req);
  const sub = subFrom(req.body);
  const now = new Date(clock.now()).toISOString();
  let found = false;
  await store.transact('subs', push.subId(sub.endpoint), (cur) => {
    found = Boolean(cur);
    if (!cur) return undefined;
    const played = daily.latest(cur, req.body.day, req.body.streak);
    return { ...cur, lastDay: played.lastDay, streak: played.streak, updatedAt: now };
  });
  if (!found) throw httpError(404, 'Alerts are off on this phone.');
  res.json({ ok: true });
}));

app.post('/api/push/test', route('Could not send a test alert.', async (req, res) => {
  countWrite(req);
  const sub = subFrom(req.body);
  const id = push.subId(sub.endpoint);
  const doc = await store.get('subs', id);
  if (!doc) throw httpError(404, 'Alerts are off on this phone. Turn them on first.');
  if (!tests.hit(id)) throw httpError(429, 'That’s three test alerts this hour. Try again later.');
  const r = await push.send({ ...doc, id }, {
    title: 'Eyeball can reach you',
    body: 'Alerts are on. You’ll hear from me when each day’s five charts are up.',
    tag: 'test',
    url: './',
  }, { ttl: 600, urgency: 'normal' });
  if (r !== 'sent') throw httpError(502, r === 'gone' ? 'This phone’s alert subscription has expired. Turn alerts off and on again.' : 'The test alert could not be sent. Try again in a minute.');
  res.json({ ok: true });
}));

// Called every fifteen minutes by a scheduler. Safe for anyone to call: it
// runs at most once a minute and never sends twice. The answer is counts
// only - nothing about any phone.
app.post('/api/tick', route('Tick failed.', async (_req, res) => {
  const r = await daily.tick();
  res.set('Cache-Control', 'no-store');
  res.json(r);
}));

/* ------------------------------------------------------------------ *
 * Crews
 * ------------------------------------------------------------------ */

app.post('/api/crew', route('Could not make that crew.', async (req, res) => {
  countWrite(req);
  const name = crews.cleanCrewName(req.body.name);
  const player = crews.cleanPlayer(req.body.player, { named: true });
  if (!newCrews.hit(ipKey(req))) throw httpError(429, 'Too many crews from here today.');
  res.json(await crews.create(name, player, clock.now()));
}));

app.post('/api/crew/join', route('Could not join that crew.', async (req, res) => {
  countWrite(req);
  const code = crews.cleanCode(req.body.code);
  const player = crews.cleanPlayer(req.body.player, { named: true });
  res.json(await crews.join(code, player, clock.now()));
}));

app.post('/api/crew/leave', route('Could not leave that crew.', async (req, res) => {
  countWrite(req);
  const code = crews.cleanCode(req.body.code);
  const player = crews.cleanPlayer(req.body.player);
  res.json(await crews.leave(code, player));
}));

// The body carries the day's five ANSWERS. Whatever else is in it - a
// total, a list of scores - is not read: the score is worked out here.
app.post('/api/crew/score', route('Could not post that score.', async (req, res) => {
  countWrite(req);
  const code = crews.cleanCode(req.body.code);
  const player = crews.cleanPlayer(req.body.player);
  const day = crews.cleanDay(req.body.day);
  res.json(await crews.score(code, player, day, req.body.answers, clock.now()));
}));

// A board: names and scores. `me` is the asker's own player id, used only
// to mark their row; no id is in the answer.
app.get('/api/crew/:code', route('Could not read that crew.', async (req, res) => {
  countRead(req);
  const code = crews.cleanCode(req.params.code);
  const day = crews.cleanDay(/^\d{1,6}$/.test(String(req.query.day)) ? Number(req.query.day) : NaN);
  const me = typeof req.query.me === 'string' && /^[a-z0-9]{16,32}$/.test(req.query.me) ? req.query.me : '';
  res.set('Cache-Control', 'no-store');
  res.json(await crews.board(code, day, me));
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
  // The caller's own mistake - an address that will not decode, a file that
  // is not there - is answered as one and not logged: the error quotes the
  // address, and the address of a board holds a crew's code.
  const status = Number(err && (err.status || err.statusCode));
  if (status === 404) return res.status(404).json({ error: 'Not found.' });
  if (status >= 400 && status < 500) return res.status(400).json({ error: 'That request could not be read.' });
  console.error(logLine(err));
  res.status(500).json({ error: 'Something went wrong.' });
});

if (require.main === module) {
  // EYEBALL_DEV_MOUNT=/eyeball runs it the way the lab host does: mounted
  // under a prefix, with the bare prefix redirected to its slash form.
  const mount = String(process.env.EYEBALL_DEV_MOUNT || '').replace(/\/+$/, '');
  let server = app;
  if (mount) {
    server = express();
    server.use((req, res, next) => (req.path === mount ? res.redirect(301, `${mount}/`) : next()));
    server.use(mount, app);
    server.get('/', (_req, res) => res.redirect(302, `${mount}/`));
  }
  server.listen(PORT, () => console.log(`eyeball listening on ${PORT}${mount ? ` at ${mount}/` : ''}${MEMORY ? ' (memory store)' : ''}`));
}

module.exports = { app, identity, identityStore, store, clock, LIMITS };
