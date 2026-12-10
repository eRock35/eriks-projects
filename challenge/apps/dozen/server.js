// Dozen - the cookie swap, sorted: who is baking what, how many, what is in
// it, the recipes afterwards and a vote for the favourite. See CLAUDE.md.
//
// What the server does:
//
//   - serves the page (and its service worker, so the sheet opens with the
//     network off once it has loaded);
//   - holds a SWAP: one versioned document with the details, every baker
//     and, on the day, the votes. One phone starts it with no account;
//     that browser is recognised by an HttpOnly key, stored only as a hash
//     per swap;
//   - gives the swap ONE link. Whoever holds it reads the sheet and joins
//     it under a first name; their phone is handed a key of its own, once,
//     and only that phone (or the starter) changes their row or casts
//     their vote;
//   - makes every change inside a transaction on the current document,
//     with DozenCore's rules, so two bakers claiming the same cookie at
//     once leave one of them with it, and a vote sent twice counts once;
//   - never sends a running count of the vote: who voted for what stays on
//     the server, and the count per cookie leaves only once the starter
//     has announced it;
//   - signed in (free): the starter may keep a swap on their account, so
//     it opens on their other phone - filed under HMACs of the account id,
//     never the id or the email;
//   - the shared account (sign-in) at /api/auth.
//
// NO MODEL IS CALLED ANYWHERE IN DOZEN. Every cookie idea it offers is a
// row in DozenCore's hand-written list.

const path = require('path');
const express = require('express');

const { store, MEMORY, memoryIdentityStore } = require('./lib/store');
const Core = require('./public/dozen-core');
const G = require('./lib/swaps');
const identityLib = require('./lib/identity');

const PORT = process.env.PORT || 8080;
// The server's clock, in one place, so the tests can stand on one day.
const clock = { now: () => Date.now() };

const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use((req, res, next) => {
  // No inline script anywhere: every app in the lab shares one origin, so
  // one app's injection must not run script as the others.
  res.set('Content-Security-Policy', "script-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'self' https://strongtechnicalconsulting.com https://www.strongtechnicalconsulting.com");
  res.set('X-Content-Type-Options', 'nosniff');
  // The swap's link carries its key in the #fragment, which is never
  // sent anywhere - and nothing here needs a Referer either.
  res.set('Referrer-Policy', 'no-referrer');
  if (/^\/api\/(h|swaps|s|mine)(\/|$)/.test(req.path)) res.set('X-Robots-Tag', 'noindex, nofollow');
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
 * The shared account (keeping a swap across your own phones needs it;
 * nothing else does)
 * ------------------------------------------------------------------ */

const identityStore = MEMORY ? memoryIdentityStore() : require('./lib/identity-store').store;
const SECRET = () => process.env.IDENTITY_SESSION_SECRET || (MEMORY ? 'local-dev-secret' : '');
const identity = identityLib.create({
  store: identityStore,
  secret: SECRET,
  app: 'dozen',
  baseDomain: process.env.PASSKEY_RP_ID || '',
  rpName: 'Dozen',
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
 * Limits, per address or swap, in memory (per instance: they slow a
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
const newSwaps = lim(L.swapsPerIp, L.swapsWindowMs);
const ipWrites = lim(L.writesPerIp, L.writesWindowMs);
const swapWrites = lim(L.writesPerSwap, L.writesWindowMs);

// A wrong id or link counts once per DISTINCT value: a phone left open on a
// swap that was deleted asks for the same dead id, and that is not guessing.
function distinct(max, windowMs) {
  const m = new Map();
  const state = (k) => { const e = m.get(k); return !e || clock.now() - e.since > windowMs ? { since: clock.now(), seen: new Set() } : e; };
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
 * Who is asking: the starter's browser key (an HttpOnly cookie, 22
 * characters, stored only as sha256(key + swap id)) - or, signed in, the
 * swap they kept on their account - or the swap's link.
 * ------------------------------------------------------------------ */

const KEY_COOKIE = 'dozen_k';
function readKey(req) {
  const m = /(?:^|;\s*)dozen_k=([A-Za-z0-9_-]{22})(?:;|$)/.exec(req.headers.cookie || '');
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
const tagFor = (req, lid) => (req.user && SECRET() ? G.hostTag(req.user.id, lid, SECRET()) : null);
const isHost = (req, doc) => G.isHost(doc, readKey(req), tagFor(req, doc.id));

// Unknown, expired and never-yours all read the same, word for word, so
// nobody learns whether a swap id is real.
const GONE = 'This swap isn’t here any more. It may have been deleted, or the link was replaced.';

/** The swap, if the id names a live one. One past its keep-by day is
 *  deleted by the read that finds it (there is no timer). */
async function loadSwap(req) {
  checkMisses(req);
  const lid = String(req.params.id || '');
  const doc = Core.isSwapId(lid) ? await store.get('swaps', lid) : null;
  if (!doc) { misses.add(ipKey(req), `l:${lid.slice(0, 20)}`); throw httpError(404, GONE, { code: 'gone' }); }
  if (Core.expired(doc, clock.now())) { await store.remove('swaps', doc.id); throw httpError(404, GONE, { code: 'gone' }); }
  return doc;
}
/** The swap, for whoever started it - a stranger gets the same 404 a swap
 *  that does not exist gets. */
async function hostSwap(req) {
  const doc = await loadSwap(req);
  if (!isHost(req, doc)) throw httpError(404, GONE, { code: 'gone' });
  return doc;
}
/** The swap, for whoever holds its link. The key travels in a header,
 *  never in the address, so it is in no log. A baker's own key rides
 *  beside it (X-Dozen-Me: "<baker id>.<key>"); a wrong or missing one just
 *  makes them a reader. */
const linkKey = (req) => String(req.get('x-dozen-link') || '');
async function guestSwap(req) {
  const doc = await loadSwap(req);
  if (!G.canJoin(doc, linkKey(req))) { misses.add(ipKey(req), `s:${doc.id}:${linkKey(req).slice(0, 24)}`); throw httpError(404, GONE, { code: 'gone' }); }
  return doc;
}
const meOf = (req, doc) => G.bakerFor(doc, Core.parseMe(req.get('x-dozen-me')));
/** What one action may need: who is asking, a fresh baker id, a fresh key
 *  (a new link, or a joining phone's own) and that key's hash. */
function ctxFor(now, role, me, id) {
  const ids = [G.newBid()], keys = [G.newKey()];
  return { now, role, me, ids, keys, th: G.bakerTag(keys[0], id, ids[0]) };
}
/** One change to a swap, decided on the CURRENT document inside a
 *  transaction (two phones tapping at once both read what is true).
 *  `who(cur)` answers {role, me} for the asker - or null. Answers the
 *  document as written, and - for a phone that has just joined - the baker
 *  id and key it must keep. */
async function change(doc, who, action) {
  // The store's own answer differs by backend (Firestore hands back the
  // document as it was), so what was written is worked out here.
  let fresh = null, joined = null, asker = null;
  await store.transactKeys('swaps', doc.id, (cur) => {
    joined = null;
    if (!cur) throw httpError(404, GONE, { code: 'gone' });
    cur = { ...cur, id: doc.id };
    asker = who(cur);
    if (!asker) throw httpError(404, GONE, { code: 'gone' });
    const now = clock.now();
    const ctx = ctxFor(now, asker.role, asker.me, doc.id);
    const c = Core.act(cur, action, ctx);
    if (!c || (!Object.keys(c.set || {}).length && !(c.del || []).length)) { fresh = cur; return undefined; }
    const write = { set: { ...c.set, ...G.touch(cur, now) }, del: c.del || [] };
    fresh = Core.patch(cur, write);
    if (action && action.t === 'join' && c.made) joined = { bid: c.made, k: ctx.keys[0] };
    return write;
  });
  return { doc: fresh, joined, me: joined ? joined.bid : asker.me };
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
 * A swap: no account
 * ------------------------------------------------------------------ */

/** Start a swap: your first name and the details (a name, a day or none
 *  yet, how many of each everyone takes home, extras to taste, how many
 *  bakers you expect). Whoever starts it is the first baker on the sheet. */
app.post('/api/swaps', route('Could not start the swap.', async (req, res) => {
  countWrite(req);
  const ip = ipKey(req);
  if (newSwaps.blocked(ip)) throw httpError(429, `That’s ${L.swapsPerIp} swaps from here this hour. Try again later.`);
  const b = req.body || {};
  const name = Core.cleanName(b.name);
  if (!name) throw httpError(400, 'Type your first name.');
  const now = clock.now();
  const d = Core.cleanSwap(b);
  const stamp = new Date(now).toISOString();
  const sid = G.newSwapId(), bid = G.newBid();
  const doc = { id: sid, ...d, phase: 'plan', v: 1, share: G.newKey(), host: { name, bid }, bakers: { [bid]: { name, at: now } }, votes: {}, createdAt: stamp, updatedAt: stamp };
  // Only now - everything typed was accepted - is this browser given a key.
  doc.host.keyHash = G.tagOf(mintKey(req, res), sid);
  const { id: _id, ...body } = doc;
  await store.transact('swaps', sid, (cur) => { if (cur) throw httpError(409, 'Try again.'); return body; });
  newSwaps.hit(ip);
  res.set('Cache-Control', 'no-store');
  res.json({ id: sid, g: Core.view(doc, 'host', bid) });
}));

/** Read: `?since=<t>` answers {same: true} when nothing has moved. */
function sendSwap(req, res, doc, role, me) {
  res.set('Cache-Control', 'no-store');
  const g = Core.view(doc, role, me);
  if (typeof req.query.since === 'string' && req.query.since === g.t) return res.json({ same: true, t: g.t });
  return res.json({ g });
}
app.get('/api/h/:id', route('Could not load the swap.', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const doc = await hostSwap(req);
  sendSwap(req, res, doc, 'host', doc.host.bid);
}));

/** Every change: a baker joining, a cookie claimed, what is in it, a
 *  recipe, a vote, the details. One door (DozenCore.act). */
async function actRoute(req, res, doc, who, role) {
  if (!swapWrites.hit(doc.id)) throw httpError(429, 'That’s a lot of taps. Wait a few minutes and try again.');
  const out = await change(doc, who, (req.body || {}).action);
  res.set('Cache-Control', 'no-store');
  const body = { g: Core.view(out.doc, role, out.me) };
  // A phone that has just joined is handed its own key - this once.
  if (out.joined) body.me = `${out.joined.bid}.${out.joined.k}`;
  res.json(body);
}
app.post('/api/h/:id/act', route('Could not save that.', async (req, res) => {
  countWrite(req);
  const doc = await hostSwap(req);
  await actRoute(req, res, doc, (cur) => (isHost(req, cur) ? { role: 'host', me: cur.host.bid } : null), 'host');
}));

/** Delete the swap now (whoever started it). */
app.delete('/api/h/:id', route('Could not delete the swap.', async (req, res) => {
  countWrite(req);
  const doc = await hostSwap(req);
  await store.remove('swaps', doc.id);
  await forget(req, doc.id);
  res.json({ ok: true });
}));

/* ------------------------------------------------------------------ *
 * The swap's link: the same sheet for every other baker. They read it and
 * join it; a phone that has joined changes its own row and casts its own
 * vote. The core refuses them the details, the link and anyone else's row,
 * and there is no route here to delete the swap.
 * ------------------------------------------------------------------ */

app.get('/api/s/:id', route('Could not load the swap.', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const doc = await guestSwap(req);
  sendSwap(req, res, doc, 'guest', meOf(req, doc));
}));

app.post('/api/s/:id/act', route('Could not save that.', async (req, res) => {
  countWrite(req);
  const doc = await guestSwap(req);
  await actRoute(req, res, doc, (cur) => (G.canJoin(cur, linkKey(req)) ? { role: 'guest', me: meOf(req, cur) } : null), 'guest');
}));

/* ------------------------------------------------------------------ *
 * Signed in, free: the starter keeps a swap on the account
 *
 *   swaps/<id>.host.owner = HMAC(account id + swap id)
 *   mine/<tag> = {s: {<swap id>: {title, at}}}
 *
 * The tag is an HMAC of the account id under a key derived from the
 * session secret - never the id or the email.
 * ------------------------------------------------------------------ */

const keepWrites = lim(60, 10 * 60 * 1000);
function mineTag(req, write) {
  if (!SECRET()) throw httpError(503, 'Keeping swaps on an account isn’t available right now. This phone still has them.');
  if (write && !keepWrites.hit(req.user.id)) throw httpError(429, 'That’s a lot of saving. Wait a few minutes.');
  return G.ownerTag(req.user.id, SECRET());
}
async function forget(req, lid) {
  if (!req.user || !SECRET()) return;
  try {
    await store.transact('mine', G.ownerTag(req.user.id, SECRET()), (cur) => {
      if (!cur || !cur.s || !Core.own(cur.s, lid)) return undefined;
      const s = { ...cur.s }; delete s[lid];
      return { ...cur, s };
    });
  } catch (e) { console.error('forget failed'); }
}

app.get('/api/mine', identity.requireUser, route('Could not load your swaps.', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const doc = await store.get('mine', mineTag(req, false));
  const s = (doc && doc.s) || {};
  res.json({ list: Object.keys(s).filter(Core.isSwapId).map((id) => ({ id, title: Core.line(s[id].title, Core.LIMITS.title), at: Number(s[id].at) || 0 })).sort((a, b) => b.at - a.at) });
}));

app.post('/api/h/:id/keep', identity.requireUser, route('Could not keep it on your account. This phone still has it.', async (req, res) => {
  const tag = mineTag(req, true);
  const doc = await hostSwap(req);
  const mine = tagFor(req, doc.id);
  if (!G.same(doc.host.owner, mine)) {
    // No `v` bump: nothing anyone is shown changed.
    await store.transactKeys('swaps', doc.id, (cur) => (cur && cur.host ? { set: { 'host.owner': mine }, del: [] } : undefined));
  }
  const now = clock.now();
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
  const lid = String(req.params.id || '');
  if (!Core.isSwapId(lid)) throw httpError(400, 'That is not a swap.');
  await forget(req, lid);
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
  // DOZEN_DEV_MOUNT=/dozen runs it the way the lab host does: mounted
  // under a prefix, with the bare prefix redirected to its slash form.
  const mount = String(process.env.DOZEN_DEV_MOUNT || '').replace(/\/+$/, '');
  let server = app;
  if (mount) {
    server = express();
    // Exact match only: Express's non-strict routing would also match the
    // slash form here and redirect it to itself forever.
    server.use((req, res, next) => (req.path === mount ? res.redirect(301, `${mount}/`) : next()));
    server.use(mount, app);
    server.get('/', (_req, res) => res.redirect(302, `${mount}/`));
  }
  server.listen(PORT, () => console.log(`dozen listening on ${PORT}${mount ? ` at ${mount}/` : ''}${MEMORY ? ' (memory store)' : ''}`));
}

module.exports = { app, identity, identityStore, store, misses, clock, LIMITS: G.LIMITS };
