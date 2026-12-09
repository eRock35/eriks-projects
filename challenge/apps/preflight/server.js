// Preflight - check a payment file before the bank does, and hand the
// result to whoever approves it. See CLAUDE.md.
//
// THE FILE NEVER COMES HERE. It is checked in the browser, by
// public/preflight-core.js, and stays on that device. What the server does:
//
//   - serves the page (and its service worker);
//   - holds a HAND-OFF: a label for the file, the sender's first name and
//     note, and the SLIP - counts, totals, batches, which checks failed and
//     the file's SHA-256 fingerprint - rebuilt field by field from what was
//     posted, so nothing else can ride along. One browser sends it with no
//     account; that browser is recognised by an HttpOnly key, stored only
//     as a hash per slip;
//   - gives the hand-off ONE link. Whoever holds it reads the slip and
//     answers: approved, or sent back with a line saying why. The sender's
//     own browser may not answer its own hand-off;
//   - signed in (free): the sender may keep hand-offs on their account, so
//     they open on another device - filed under HMACs of the account id,
//     never the id or the email;
//   - the shared account (sign-in) at /api/auth.
//
// NO MODEL IS CALLED ANYWHERE IN PREFLIGHT.

const path = require('path');
const express = require('express');

const { store, MEMORY, memoryIdentityStore } = require('./lib/store');
const Core = require('./public/preflight-core');
const G = require('./lib/slips');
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
  // A hand-off's link carries its key in the #fragment, which is never
  // sent anywhere - and nothing here needs a Referer either.
  res.set('Referrer-Policy', 'no-referrer');
  if (/^\/api\/(s|slips|mine)(\/|$)/.test(req.path)) res.set('X-Robots-Tag', 'noindex, nofollow');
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
// A slip lists at most 200 findings and 120 batches: 96 KB is room for the
// biggest one and nowhere near room for a payment file.
app.use(express.json({ limit: '96kb' }));

/* ------------------------------------------------------------------ *
 * The shared account (keeping hand-offs across your own devices needs
 * it; nothing else does)
 * ------------------------------------------------------------------ */

const identityStore = MEMORY ? memoryIdentityStore() : require('./lib/identity-store').store;
const SECRET = () => process.env.IDENTITY_SESSION_SECRET || (MEMORY ? 'local-dev-secret' : '');
const identity = identityLib.create({
  store: identityStore,
  secret: SECRET,
  app: 'preflight',
  baseDomain: process.env.PASSKEY_RP_ID || '',
  rpName: 'Preflight',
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
const route = (fallback, fn) => async (req, res) => { try { res.set('Cache-Control', 'no-store'); await fn(req, res); } catch (err) { fail(res, err, fallback); } };

/* ------------------------------------------------------------------ *
 * Limits, per address or slip, in memory (per instance: they slow a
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
const newSlips = lim(L.slipsPerIp, L.slipsWindowMs);
const ipWrites = lim(L.writesPerIp, L.writesWindowMs);
const slipWrites = lim(L.writesPerSlip, L.writesWindowMs);

// A wrong id or link counts once per DISTINCT value: a page left open on a
// hand-off that was withdrawn asks for the same dead id, and that is not
// guessing.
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

/* ------------------------------------------------------------------ *
 * Who is asking: the sender's browser key (an HttpOnly cookie, 22
 * characters, stored only as sha256(key + slip id)) - or, signed in, the
 * hand-off they kept on their account - or the hand-off's link.
 * ------------------------------------------------------------------ */

const KEY_COOKIE = 'preflight_k';
function readKey(req) {
  const m = /(?:^|;\s*)preflight_k=([A-Za-z0-9_-]{22})(?:;|$)/.exec(req.headers.cookie || '');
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
const tagFor = (req, sid) => (req.user && SECRET() ? G.hostTag(req.user.id, sid, SECRET()) : null);
const isHost = (req, doc) => G.isHost(doc, readKey(req), tagFor(req, doc.id));
// The link's key travels in a header, never in the address, so it is in no log.
const linkKey = (req) => String(req.get('x-preflight-link') || '');

// Unknown, expired, withdrawn and never-yours all read the same, word for
// word, so nobody learns whether an id is real.
const GONE = 'This hand-off isn’t here any more. It may have been withdrawn, or it is more than 30 days old.';

/** The slip and who is asking: 'owner' (the browser or account that sent
 *  it) or 'reviewer' (whoever holds its link). One past its keep-by day is
 *  deleted by the read that finds it (there is no timer). */
async function load(req) {
  checkMisses(req);
  const sid = String(req.params.id || '');
  const doc = Core.isId(sid) ? await store.get('slips', sid) : null;
  if (!doc) { misses.add(ipKey(req), `s:${sid.slice(0, 20)}`); throw httpError(404, GONE, { code: 'gone' }); }
  if (Core.expired(doc, Date.now())) { await store.remove('slips', doc.id); throw httpError(404, GONE, { code: 'gone' }); }
  if (isHost(req, doc)) return { doc, role: 'owner' };
  if (G.canRead(doc, linkKey(req))) return { doc, role: 'reviewer' };
  misses.add(ipKey(req), `k:${doc.id}:${linkKey(req).slice(0, 24)}`);
  throw httpError(404, GONE, { code: 'gone' });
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
 * A hand-off: no account
 * ------------------------------------------------------------------ */

/** Send one: your first name, a label for the file, a note, and the slip.
 *  Nothing else is taken from the page. */
app.post('/api/slips', route('Could not make the hand-off. Nothing was sent.', async (req, res) => {
  countWrite(req);
  const ip = ipKey(req);
  if (newSlips.blocked(ip)) throw httpError(429, `That’s ${L.slipsPerIp} hand-offs from here this hour. Try again later.`);
  const d = Core.cleanSend(req.body);
  const stamp = new Date().toISOString();
  const sid = G.newId();
  const doc = { id: sid, ...d, key: G.newKey(), v: 1, dec: [], host: {}, createdAt: stamp, updatedAt: stamp };
  // Only now - everything posted was accepted - is this browser given a key.
  doc.host.keyHash = G.tagOf(mintKey(req, res), sid);
  const { id: _id, ...body } = doc;
  await store.transact('slips', sid, (cur) => { if (cur) throw httpError(409, 'Try again.'); return body; });
  newSlips.hit(ip);
  res.json({ id: sid, s: Core.slipView(doc, 'owner') });
}));

/** Read one: the sender, or whoever holds its link. `?since=<t>` answers
 *  {same: true} when nothing has changed. */
app.get('/api/s/:id', route('Could not load the hand-off.', async (req, res) => {
  const { doc, role } = await load(req);
  const s = Core.slipView(doc, role);
  if (typeof req.query.since === 'string' && req.query.since === s.t) return res.json({ same: true, t: s.t });
  res.json({ s });
}));

/** Answer one: approved, or sent back. Decided on the CURRENT slip inside
 *  a transaction, so two answers at once are both kept, in order. */
app.post('/api/s/:id/decide', route('Could not save your answer. Nothing was recorded.', async (req, res) => {
  countWrite(req);
  const { doc, role } = await load(req);
  if (!slipWrites.hit(doc.id)) throw httpError(429, 'That’s a lot of answers. Wait a few minutes and try again.');
  let fresh = null;
  await store.transactKeys('slips', doc.id, (cur) => {
    if (!cur) throw httpError(404, GONE, { code: 'gone' });
    cur = { ...cur, id: doc.id };
    // Still allowed, as the slip is NOW.
    if (role !== 'owner' && !G.canRead(cur, linkKey(req))) throw httpError(404, GONE, { code: 'gone' });
    const now = Date.now();
    const dec = Core.decide(cur, req.body, { now, owner: role === 'owner' || isHost(req, cur) });
    const set = { dec, v: (Number(cur.v) || 0) + 1, updatedAt: new Date(now).toISOString() };
    fresh = { ...cur, ...set };
    return { set, del: [] };
  });
  res.json({ s: Core.slipView(fresh, role) });
}));

/** Withdraw one, now (whoever sent it). Its link stops working. */
app.delete('/api/s/:id', route('Could not withdraw it.', async (req, res) => {
  countWrite(req);
  const { doc, role } = await load(req);
  if (role !== 'owner') throw httpError(404, GONE, { code: 'gone' });
  await store.remove('slips', doc.id);
  await forget(req, doc.id);
  res.json({ ok: true });
}));

/* ------------------------------------------------------------------ *
 * Signed in, free: the sender keeps a hand-off on the account
 *
 *   slips/<id>.host.owner = HMAC(account id + slip id)
 *   mine/<tag> = {s: {<slip id>: {title, at}}}
 *
 * The tag is an HMAC of the account id under a key derived from the
 * session secret - never the id or the email.
 * ------------------------------------------------------------------ */

const keepWrites = lim(80, 10 * 60 * 1000);
function mineTag(req, write) {
  if (!SECRET()) throw httpError(503, 'Keeping hand-offs on an account isn’t available right now. This device still has them.');
  if (write && !keepWrites.hit(req.user.id)) throw httpError(429, 'That’s a lot of saving. Wait a few minutes.');
  return G.ownerTag(req.user.id, SECRET());
}
async function forget(req, sid) {
  if (!req.user || !SECRET()) return;
  try {
    await store.transact('mine', G.ownerTag(req.user.id, SECRET()), (cur) => {
      if (!cur || !cur.s || !Core.own(cur.s, sid)) return undefined;
      const s = { ...cur.s }; delete s[sid];
      return { ...cur, s };
    });
  } catch (e) { console.error('forget failed'); }
}

app.get('/api/mine', identity.requireUser, route('Could not load your hand-offs.', async (req, res) => {
  const doc = await store.get('mine', mineTag(req, false));
  const s = (doc && doc.s) || {};
  res.json({ list: Object.keys(s).filter(Core.isId).map((id) => ({ id, title: Core.cleanTitle(s[id].title), at: Number(s[id].at) || 0 })).sort((a, b) => b.at - a.at) });
}));

app.post('/api/s/:id/keep', identity.requireUser, route('Could not keep it on your account. This device still has it.', async (req, res) => {
  const tag = mineTag(req, true);
  const { doc, role } = await load(req);
  if (role !== 'owner') throw httpError(404, GONE, { code: 'gone' });
  const mine = tagFor(req, doc.id);
  if (!G.same(doc.host.owner, mine)) {
    // No `v` bump: nothing anyone is shown changed.
    await store.transactKeys('slips', doc.id, (cur) => (cur && cur.host ? { set: { 'host.owner': mine }, del: [] } : undefined));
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
  const sid = String(req.params.id || '');
  if (!Core.isId(sid)) throw httpError(400, 'That is not a hand-off.');
  await forget(req, sid);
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
  if (err && err.type === 'entity.too.large') return res.status(413).json({ error: 'That is too much to send at once. A hand-off carries a summary, never the file.' });
  if (err && err.type === 'entity.parse.failed') return res.status(400).json({ error: 'That request could not be read.' });
  console.error(err && err.stack ? err.stack.split('\n').slice(0, 2).join('\n') : 'error');
  res.status(500).json({ error: 'Something went wrong.' });
});

if (require.main === module) {
  // PREFLIGHT_DEV_MOUNT=/preflight runs it the way the lab host does:
  // mounted under a prefix, with the bare prefix redirected to its slash form.
  const mount = String(process.env.PREFLIGHT_DEV_MOUNT || '').replace(/\/+$/, '');
  let server = app;
  if (mount) {
    server = express();
    // Exact match only: Express's non-strict routing would also match the
    // slash form here and redirect it to itself forever.
    server.use((req, res, next) => (req.path === mount ? res.redirect(301, `${mount}/`) : next()));
    server.use(mount, app);
    server.get('/', (_req, res) => res.redirect(302, `${mount}/`));
  }
  server.listen(PORT, () => console.log(`preflight listening on ${PORT}${mount ? ` at ${mount}/` : ''}${MEMORY ? ' (memory store)' : ''}`));
}

module.exports = { app, identity, identityStore, store, misses, LIMITS: G.LIMITS };
