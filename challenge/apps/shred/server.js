// Shred - a small company's retention schedule: every kind of personal
// data it holds, how long each is kept, who looks after it, the clear-outs
// that are due and a line of evidence each time one is done. See CLAUDE.md.
//
// What the server does:
//
//   - serves the page (and its service worker, so the schedule opens with
//     the network off once it has loaded);
//   - holds a SCHEDULE: one versioned document with its name, its owners,
//     its rows, the evidence and the latest events. The keeper starts it
//     with no account; their browser is recognised by an HttpOnly key,
//     stored only as a hash per schedule;
//   - makes every change inside a transaction on the current document,
//     with ShredCore's rules, so two taps on one clear-out record it once;
//   - gives each owner a link of their own. Through it they are sent the
//     rows they look after and NOTHING about anybody else's
//     (ShredCore.view), and can record a clear-out or say what is in the
//     way;
//   - gives the approver one link: the schedule to read, and two things to
//     do - approve it as it stands, or ask for changes;
//   - signed in (free): the keeper may keep a schedule on their account,
//     so it opens on their other phone - filed under HMACs of the account
//     id, never the id or the email;
//   - the shared account (sign-in) at /api/auth.
//
// NO MODEL IS CALLED ANYWHERE IN SHRED. Every rule is ShredCore's.
// Shred itself deletes nothing in anyone's systems: it says what is due,
// and keeps the record that it was done.

const path = require('path');
const express = require('express');

const { store, MEMORY, memoryIdentityStore } = require('./lib/store');
const Core = require('./public/shred-core');
const G = require('./lib/books');
const identityLib = require('./lib/identity');

const PORT = process.env.PORT || 8080;

const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use((req, res, next) => {
  // No inline script anywhere: every app in the lab shares one origin, so
  // one app's injection must not run script as the others.
  res.set('Content-Security-Policy', "script-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'self' https://strongtechnicalconsulting.com https://www.strongtechnicalconsulting.com");
  res.set('X-Content-Type-Options', 'nosniff');
  // A person's link carries its key in the #fragment, which is never sent
  // anywhere - and nothing here needs a Referer either.
  res.set('Referrer-Policy', 'no-referrer');
  if (/^\/api\/(b|books|h|a|mine)(\/|$)/.test(req.path)) res.set('X-Robots-Tag', 'noindex, nofollow');
  next();
});

// Writes come from this app's own page: a JSON body, and never a request a
// browser marks as coming from another site.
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
  if (req.method !== 'DELETE' && !req.is('application/json')) return res.status(415).json({ error: 'Send JSON.' });
  return next();
});
app.use(express.json({ limit: '32kb' }));

/* ------------------------------------------------------------------ *
 * The shared account (keeping a schedule across the keeper's phones
 * needs it; nothing else does)
 * ------------------------------------------------------------------ */

const identityStore = MEMORY ? memoryIdentityStore() : require('./lib/identity-store').store;
const SECRET = () => process.env.IDENTITY_SESSION_SECRET || (MEMORY ? 'local-dev-secret' : '');
const identity = identityLib.create({
  store: identityStore,
  secret: SECRET,
  app: 'shred',
  baseDomain: process.env.PASSKEY_RP_ID || '',
  rpName: 'Shred',
  mountPath: '/api/auth',
});
identity.mount(app);

/* ------------------------------------------------------------------ *
 * Errors: only the app's own (marked `expose`) reach the page in their own
 * words. Anything else is logged - the first lines of its stack, never a
 * body - and answered with the route's fallback.
 * ------------------------------------------------------------------ */

const httpError = G.httpError;
function fail(res, err, fallback = 'Something went wrong.') {
  const mine = Boolean(err && err.expose && err.status);
  if (!mine) console.error(err && err.stack ? err.stack.split('\n').slice(0, 4).join('\n').replace(/\{.*$/gm, '') : 'error');
  const body = { error: mine ? err.message : fallback };
  if (mine && err.code) body.code = err.code;
  res.status(mine ? err.status : 500).json(body);
}
const route = (fallback, fn) => async (req, res) => { try { await fn(req, res); } catch (err) { fail(res, err, fallback); } };

/* ------------------------------------------------------------------ *
 * Limits, per address or seat, in memory (per instance: they slow a
 * script, they do not stop a determined one - CLAUDE.md says so)
 * ------------------------------------------------------------------ */

function ipKey(req) {
  const ip = identityLib.clientIp(req);
  if (ip.startsWith('::ffff:')) return ip.slice(7);
  if (ip.includes(':') && !ip.includes('.')) return ip.split(':').slice(0, 4).join(':'); // IPv6 by its /64
  return ip;
}
const lim = (max, windowMs) => identityLib.createLimiter({ max, windowMs });
const L = G.LIMITS;
const newBooks = lim(L.booksPerIp, L.booksWindowMs);
const ipWrites = lim(L.writesPerIp, L.writesWindowMs);
const seatWrites = lim(L.writesPerSeat, L.writesSeatWindowMs);

// A wrong id or link counts once per DISTINCT value: a phone left open on a
// schedule that closed asks for the same dead id, and that is not guessing.
function distinct(max, windowMs) {
  const m = new Map();
  const state = (k) => { const e = m.get(k); return !e || Date.now() - e.since > windowMs ? { since: Date.now(), seen: new Set() } : e; };
  return {
    map: m,
    add(k, what) { const e = state(k); e.seen.add(what); m.set(k, e); if (m.size > 10000) m.delete(m.keys().next().value); },
    blocked(k) { return state(k).seen.size >= max; },
  };
}
const misses = distinct(L.missesPerIp, L.missWindowMs);
function checkMisses(req) {
  if (misses.blocked(ipKey(req))) throw httpError(429, 'Too many wrong links from here. Try again in a few minutes.');
}
function countWrite(req) {
  if (!ipWrites.hit(ipKey(req))) throw httpError(429, 'That’s a lot from here. Wait a minute and try again.');
}
function seatGate(doc, seat) {
  if (!seatWrites.hit(`${doc.id}:${seat}`)) throw httpError(429, 'That’s a lot of taps. Wait a few minutes and try again.');
}

/* ------------------------------------------------------------------ *
 * Who is asking: the keeper's browser key (an HttpOnly cookie, 22
 * characters, stored only as sha256(key + schedule id)) - or, signed in,
 * the seat a keeper kept on their account - or a person's own link.
 * ------------------------------------------------------------------ */

const KEY_COOKIE = 'shred_k';
function readKey(req) {
  const m = /(?:^|;\s*)shred_k=([A-Za-z0-9_-]{22})(?:;|$)/.exec(req.headers.cookie || '');
  return m ? m[1] : null;
}
function mintKey(req, res) {
  const have = readKey(req);
  if (have) return have;
  const key = G.newKey();
  res.append('Set-Cookie', `${KEY_COOKIE}=${key}; Path=${req.baseUrl || ''}/; Max-Age=${60 * 60 * 24 * 400}; SameSite=Lax; HttpOnly${req.secure ? '; Secure' : ''}`);
  req.headers.cookie = `${req.headers.cookie ? `${req.headers.cookie}; ` : ''}${KEY_COOKIE}=${key}`;
  return key;
}
const seatOf = (req, gid) => (req.user && SECRET() ? G.seatTag(req.user.id, gid, SECRET()) : null);
const isKeeper = (req, doc) => G.isHost(doc, readKey(req), seatOf(req, doc.id));

// Unknown, expired and never-yours all read the same, word for word, so
// nobody learns whether a schedule id is real.
const GONE = 'This schedule isn’t here any more. It may have been deleted, or the link was replaced.';

/** The schedule, if the id names a live one. One past its keep-by day is
 *  deleted by the read that finds it (there is no timer). */
async function loadBook(req) {
  checkMisses(req);
  const gid = String(req.params.id || '');
  const doc = Core.isGid(gid) ? await store.get('books', gid) : null;
  if (!doc) { misses.add(ipKey(req), `g:${gid.slice(0, 20)}`); throw httpError(404, GONE, { code: 'gone' }); }
  if (Core.expired(doc, Date.now())) { await store.remove('books', doc.id); throw httpError(404, GONE, { code: 'gone' }); }
  return doc;
}
/** The schedule, for its keeper - a stranger gets the same 404 a schedule
 *  that does not exist gets. */
async function keeperBook(req) {
  const doc = await loadBook(req);
  if (!isKeeper(req, doc)) throw httpError(404, GONE, { code: 'gone' });
  return doc;
}
/** The schedule, for the person whose link this is. The key travels in a
 *  header, never in the address, so it is in no log. */
const linkKey = (req) => String(req.get('x-shred-link') || '');
async function holderBook(req) {
  const doc = await loadBook(req);
  const pid = String(req.params.pid || '');
  if (!G.isHolder(doc, pid, linkKey(req))) { misses.add(ipKey(req), `h:${doc.id}:${pid.slice(0, 12)}:${linkKey(req).slice(0, 24)}`); throw httpError(404, GONE, { code: 'gone' }); }
  return { doc, pid };
}
/** One change to a schedule, decided on the CURRENT document inside a
 *  transaction (two phones tapping at once both read what is true).
 *  `allowed(cur)` says whether whoever asked still may. */
async function change(doc, allowed, decide) {
  // The store's own answer differs by backend (Firestore hands back the
  // document as it was), so what was written is worked out here.
  let fresh = null;
  await store.transactKeys('books', doc.id, (cur) => {
    if (!cur) throw httpError(404, GONE, { code: 'gone' });
    cur = { ...cur, id: doc.id };
    if (!allowed(cur)) throw httpError(404, GONE, { code: 'gone' });
    const now = Date.now();
    const c = decide(cur, now);
    if (!c || (!Object.keys(c.set || {}).length && !(c.del || []).length)) { fresh = cur; return undefined; }
    const write = { set: { ...c.set, ...G.touch(cur, now) }, del: c.del || [] };
    fresh = Core.patch(cur, write);
    return write;
  });
  return fresh;
}
const ids = (n) => Array.from({ length: n }, () => Core.newId(G.rand, 8, 'x'));
const keys = (n) => Array.from({ length: n }, () => G.newKey());
/** The day it is where the person is. The page says its own calendar day;
 *  it is believed only within a day of the server's (every time zone is),
 *  so nobody can date a clear-out last month. */
function dayFor(req, now) {
  const utc = new Date(now).toISOString().slice(0, 10);
  const said = (req.body || {}).day;
  return Core.isDay(said) && Math.abs(Core.dayDiff(said, utc)) <= 1 ? said : utc;
}
/** What one keeper's action may need: an id and a key for every row. */
function ctxFor(doc, action, now, day) {
  const a = action && typeof action === 'object' ? action : {};
  const n = Math.min(Core.LIMITS.batch, Math.max(Array.isArray(a.names) ? a.names.length : 0, Array.isArray(a.rows) ? a.rows.length : 0, 1));
  return { now, today: day, by: doc.host && doc.host.name, ids: ids(n * 2), keys: keys(n + 1) };
}

/* ------------------------------------------------------------------ *
 * Public
 * ------------------------------------------------------------------ */

app.get(['/api/health', '/healthz'], (_req, res) => res.json({ ok: true, store: store.kind }));

app.get('/api/me', (req, res) => {
  res.set('Cache-Control', 'no-store');
  if (!req.user) return res.json({ signedIn: false });
  res.json({ signedIn: true, email: req.user.email, keep: Boolean(SECRET()) });
});

/* ------------------------------------------------------------------ *
 * A schedule: no account
 * ------------------------------------------------------------------ */

/** Start a schedule: the keeper's first name, its details and, if sent,
 *  the first items (each cleaned like any other; one bad row refuses the
 *  lot). */
app.post('/api/books', route('Could not start the schedule.', async (req, res) => {
  countWrite(req);
  const ip = ipKey(req);
  if (newBooks.blocked(ip)) throw httpError(429, `That’s ${L.booksPerIp} schedules from here this hour. Try again later.`);
  const b = req.body || {};
  const name = Core.cleanName(b.name);
  if (!name) throw httpError(400, 'Type your first name, so owners know who is asking.');
  const g = Core.cleanBook(b);
  const now = Date.now();
  const stamp = new Date(now).toISOString();
  const gid = G.newGid();
  let doc = { id: gid, ...g, v: 1, host: { name }, sign: { k: G.newKey() }, people: {}, rows: {}, ev: [], log: [], createdAt: stamp, updatedAt: stamp };
  if (Array.isArray(b.rows) && b.rows.length) {
    const action = { t: 'addrows', rows: b.rows };
    doc = Core.patch(doc, Core.act(doc, action, ctxFor(doc, action, now, dayFor(req, now))));
  }
  // Only now - everything typed was accepted - is this browser given a key.
  doc.host.keyHash = G.tagOf(mintKey(req, res), gid);
  const { id: _id, ...body } = doc;
  await store.transact('books', gid, (cur) => { if (cur) throw httpError(409, 'Try again.'); return body; });
  newBooks.hit(ip);
  res.set('Cache-Control', 'no-store');
  res.json({ id: gid, g: Core.view(doc, { role: 'host' }) });
}));

/** Read: `?since=<t>` answers {same: true} when nothing has moved. */
app.get('/api/b/:id', route('Could not load the schedule.', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const doc = await keeperBook(req);
  const g = Core.view(doc, { role: 'host' });
  if (typeof req.query.since === 'string' && req.query.since === g.t) return res.json({ same: true, t: g.t });
  res.json({ g });
}));

/** Every change the keeper makes: the details, owners and rows added,
 *  changed or removed, a row given to someone or put on hold, a
 *  clear-out recorded or taken back. One door (ShredCore.act). */
app.post('/api/b/:id/act', route('Could not save that.', async (req, res) => {
  countWrite(req);
  const doc = await keeperBook(req);
  seatGate(doc, 'keeper');
  const action = (req.body || {}).action;
  const out = await change(doc, (cur) => isKeeper(req, cur), (cur, now) => Core.act(cur, action, ctxFor(cur, action, now, dayFor(req, now))));
  res.set('Cache-Control', 'no-store');
  res.json({ g: Core.view(out, { role: 'host' }) });
}));

/** Delete the schedule now (the keeper). */
app.delete('/api/b/:id', route('Could not delete the schedule.', async (req, res) => {
  countWrite(req);
  const doc = await keeperBook(req);
  await store.remove('books', doc.id);
  await forget(req, doc.id);
  res.json({ ok: true });
}));

/* ------------------------------------------------------------------ *
 * An owner's own link: the rows they look after, and nothing about anyone else's
 * ------------------------------------------------------------------ */

app.get('/api/h/:id/:pid', route('Could not load your list.', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const { doc, pid } = await holderBook(req);
  const g = Core.view(doc, { role: 'owner', pid });
  if (typeof req.query.since === 'string' && req.query.since === g.t) return res.json({ same: true, t: g.t });
  res.json({ g });
}));

app.post('/api/h/:id/:pid/act', route('Could not save that.', async (req, res) => {
  countWrite(req);
  const { doc, pid } = await holderBook(req);
  seatGate(doc, pid);
  const action = (req.body || {}).action;
  const k = linkKey(req);
  const out = await change(doc, (cur) => G.isHolder(cur, pid, k), (cur, now) => Core.mine(cur, pid, action, { now, today: dayFor(req, now) }));
  res.set('Cache-Control', 'no-store');
  res.json({ g: Core.view(out, { role: 'owner', pid }) });
}));

/* ------------------------------------------------------------------ *
 * The approver's link: the schedule to read; approve it, or ask for
 * changes. Nothing else.
 * ------------------------------------------------------------------ */

async function signerBook(req) {
  const doc = await loadBook(req);
  if (!G.isSigner(doc, linkKey(req))) { misses.add(ipKey(req), `a:${doc.id}:${linkKey(req).slice(0, 24)}`); throw httpError(404, GONE, { code: 'gone' }); }
  return doc;
}
app.get('/api/a/:id', route('Could not load the schedule.', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const doc = await signerBook(req);
  const g = Core.view(doc, { role: 'approver' });
  if (typeof req.query.since === 'string' && req.query.since === g.t) return res.json({ same: true, t: g.t });
  res.json({ g });
}));
app.post('/api/a/:id/act', route('Could not save that.', async (req, res) => {
  countWrite(req);
  const doc = await signerBook(req);
  seatGate(doc, 'approver');
  const action = (req.body || {}).action;
  const k = linkKey(req);
  const out = await change(doc, (cur) => G.isSigner(cur, k), (cur, now) => Core.sign(cur, action, { now, today: dayFor(req, now) }));
  res.set('Cache-Control', 'no-store');
  res.json({ g: Core.view(out, { role: 'approver' }) });
}));

/* ------------------------------------------------------------------ *
 * Signed in, free: the keeper keeps a schedule on the account
 *
 *   books/<id>.host.owner = HMAC(account id + schedule id)
 *   mine/<tag> = {s: {<schedule id>: {title, at}}}
 *
 * The tag is an HMAC of the account id under a key derived from the
 * session secret - never the id or the email.
 * ------------------------------------------------------------------ */

const keepWrites = lim(60, 10 * 60 * 1000);
function mineTag(req, write) {
  if (!SECRET()) throw httpError(503, 'Keeping schedules on an account isn’t available right now. This phone still has them.');
  if (write && !keepWrites.hit(req.user.id)) throw httpError(429, 'That’s a lot of saving. Wait a few minutes.');
  return G.ownerTag(req.user.id, SECRET());
}
async function forget(req, gid) {
  if (!req.user || !SECRET()) return;
  try {
    await store.transact('mine', G.ownerTag(req.user.id, SECRET()), (cur) => {
      if (!cur || !cur.s || !Core.own(cur.s, gid)) return undefined;
      const s = { ...cur.s }; delete s[gid];
      return { ...cur, s };
    });
  } catch (e) { console.error('forget failed'); }
}

app.get('/api/mine', identity.requireUser, route('Could not load your schedules.', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const doc = await store.get('mine', mineTag(req, false));
  const s = (doc && doc.s) || {};
  res.json({ list: Object.keys(s).filter(Core.isGid).map((id) => ({ id, title: Core.line(s[id].title, Core.LIMITS.title), at: Number(s[id].at) || 0 })).sort((a, b) => b.at - a.at) });
}));

app.post('/api/b/:id/keep', identity.requireUser, route('Could not keep it on your account. This phone still has it.', async (req, res) => {
  const tag = mineTag(req, true);
  const doc = await keeperBook(req);
  const seat = seatOf(req, doc.id);
  if (!G.same(doc.host.owner, seat)) {
    // No `v` bump: nothing anyone is shown changed.
    await store.transactKeys('books', doc.id, (cur) => (cur && cur.host ? { set: { 'host.owner': seat }, del: [] } : undefined));
  }
  const now = Date.now();
  await store.transact('mine', tag, (cur) => {
    const s = { ...((cur && cur.s) || {}) };
    s[doc.id] = { title: doc.title, at: now };
    const all = Object.keys(s).sort((a, b) => (Number(s[b].at) || 0) - (Number(s[a].at) || 0));
    for (const id of all.slice(L.kept)) delete s[id];
    return { owner: tag, s, updatedAt: now };
  });
  res.json({ ok: true });
}));

app.delete('/api/mine/:id', identity.requireUser, route('Could not remove it.', async (req, res) => {
  mineTag(req, true);
  const gid = String(req.params.id || '');
  if (!Core.isGid(gid)) throw httpError(400, 'That is not a schedule.');
  await forget(req, gid);
  res.json({ ok: true });
}));

/* ------------------------------------------------------------------ *
 * The page
 * ------------------------------------------------------------------ */

const INDEX = path.join(__dirname, 'public', 'index.html');
// The service worker is always re-checked, so a new deploy's worker is
// picked up on the next visit.
app.get('/sw.js', (_req, res) => {
  res.set('Cache-Control', 'no-cache');
  res.sendFile(path.join(__dirname, 'public', 'sw.js'));
});
app.use(express.static(path.join(__dirname, 'public'), { maxAge: '5m' }));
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
  // SHRED_DEV_MOUNT=/shred runs it the way the lab host does: mounted
  // under a prefix, with the bare prefix redirected to its slash form.
  const mount = String(process.env.SHRED_DEV_MOUNT || '').replace(/\/+$/, '');
  let server = app;
  if (mount) {
    server = express();
    // Exact match only: Express's non-strict routing would also match the
    // slash form here and redirect it to itself forever.
    server.use((req, res, next) => (req.path === mount ? res.redirect(301, `${mount}/`) : next()));
    server.use(mount, app);
    server.get('/', (_req, res) => res.redirect(302, `${mount}/`));
  }
  server.listen(PORT, () => console.log(`shred listening on ${PORT}${mount ? ` at ${mount}/` : ''}${MEMORY ? ' (memory store)' : ''}`));
}

module.exports = { app, identity, identityStore, store, misses, LIMITS: G.LIMITS };
