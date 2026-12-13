// Dozen - the cookie swap: who is baking what, how many to bake, what is
// in each one, every recipe afterwards, and a vote for the best. See
// CLAUDE.md.
//
// What the server does:
//
//   - serves the page (and its service worker, so the swap opens with the
//     network off once it has loaded);
//   - holds a SWAP: one versioned document with its details and its
//     bakers. One phone starts it with no account; every browser in it is
//     recognised by an HttpOnly key, stored only as a hash per swap;
//   - makes every change inside a transaction on the current document,
//     with DozenCore's rules, so two bakers claiming the same cookie at
//     once cannot both have it;
//   - gives the host ONE link for the bakers. Whoever holds it reads the
//     swap, joins once as a baker and changes their own row - never
//     someone else's, the details, the link or whether it exists;
//   - counts the votes: a browser is sent its own picks and, once the
//     host reveals them, the winners - never who voted for whom;
//   - signed in (free): the host may keep a swap on their account, so it
//     opens on their other phone - filed under HMACs of the account id,
//     never the id or the email;
//   - the shared account (sign-in) at /api/auth.
//
// NO MODEL IS CALLED ANYWHERE IN DOZEN. The number to bake is arithmetic.

const path = require('path');
const express = require('express');

const { store, MEMORY, memoryIdentityStore } = require('./lib/store');
const Core = require('./public/dozen-core');
const G = require('./lib/swaps');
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
  // The bakers' link carries its key in the #fragment, which is never
  // sent anywhere - and nothing here needs a Referer either.
  res.set('Referrer-Policy', 'no-referrer');
  if (/^\/api\/(l|swaps|s|mine)(\/|$)/.test(req.path)) res.set('X-Robots-Tag', 'noindex, nofollow');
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
 * Who is asking: a browser key (an HttpOnly cookie, 22 characters, stored
 * only as sha256(key + swap id)) - the host's, or a baker's who joined
 * from the link. Signed in, the host is also known by the swap they kept
 * on their account.
 * ------------------------------------------------------------------ */

const KEY_COOKIE = 'dozen_k';
function readKey(req) {
  const m = /(?:^|;\s*)dozen_k=([A-Za-z0-9_-]{22})(?:;|$)/.exec(req.headers.cookie || '');
  return m ? m[1] : null;
}
function setKey(req, res, key) {
  res.append('Set-Cookie', `${KEY_COOKIE}=${key}; Path=${req.baseUrl || ''}/; Max-Age=${60 * 60 * 24 * 400}; SameSite=Lax; HttpOnly${req.secure ? '; Secure' : ''}`);
}
const tagFor = (req, sid) => (req.user && SECRET() ? G.hostTag(req.user.id, sid, SECRET()) : null);
const isHost = (req, doc) => G.isHost(doc, readKey(req), tagFor(req, doc.id));

// Unknown, expired and never-yours all read the same, word for word, so
// nobody learns whether a swap id is real.
const GONE = 'This swap isn’t here any more. It may have been deleted, or the link was replaced.';

/** The swap, if the id names a live one. One past its keep-by day is
 *  deleted by the read that finds it (there is no timer). */
async function loadSwap(req) {
  checkMisses(req);
  const sid = String(req.params.id || '');
  const doc = Core.isSwapId(sid) ? await store.get('swaps', sid) : null;
  if (!doc) { misses.add(ipKey(req), `l:${sid.slice(0, 20)}`); throw httpError(404, GONE, { code: 'gone' }); }
  if (Core.expired(doc, Date.now())) { await store.remove('swaps', doc.id); throw httpError(404, GONE, { code: 'gone' }); }
  return doc;
}
/** The swap, for its host - a stranger gets the same 404 a swap that does
 *  not exist gets. */
async function hostSwap(req) {
  const doc = await loadSwap(req);
  if (!isHost(req, doc)) throw httpError(404, GONE, { code: 'gone' });
  return doc;
}
/** The swap, for whoever holds the bakers' link. The key travels in a
 *  header, never in the address, so it is in no log. */
const linkKey = (req) => String(req.get('x-dozen-link') || '');
async function guestSwap(req) {
  const doc = await loadSwap(req);
  if (!G.canJoin(doc, linkKey(req))) { misses.add(ipKey(req), `s:${doc.id}:${linkKey(req).slice(0, 24)}`); throw httpError(404, GONE, { code: 'gone' }); }
  return doc;
}
/** What one action may need: an id and a key. */
function ctxFor(now, me) {
  return { now, role: me.role, me: me.me || '', kh: me.kh || '', ids: [Core.newId(G.rand, 8, 'x')], keys: [G.newKey()] };
}
/** One change to a swap, decided on the CURRENT document inside a
 *  transaction (two phones tapping at once both read what is true).
 *  `who(cur)` answers {role, me, kh} for the asker - or null. */
async function change(doc, who, action) {
  // The store's own answer differs by backend (Firestore hands back the
  // document as it was), so what was written is worked out here.
  let fresh = null;
  await store.transactKeys('swaps', doc.id, (cur) => {
    if (!cur) throw httpError(404, GONE, { code: 'gone' });
    cur = { ...cur, id: doc.id };
    const me = who(cur);
    if (!me) throw httpError(404, GONE, { code: 'gone' });
    const now = Date.now();
    const c = Core.act(cur, action, ctxFor(now, me));
    if (!c || (!Object.keys(c.set || {}).length && !(c.del || []).length)) { fresh = cur; return undefined; }
    const write = { set: { ...c.set, ...G.touch(cur, now) }, del: c.del || [] };
    fresh = Core.patch(cur, write);
    return write;
  });
  return fresh;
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

/** Start a swap: your first name, its details and, if you know it yet,
 *  your own cookie. The host is its first baker. */
app.post('/api/swaps', route('Could not start the swap.', async (req, res) => {
  countWrite(req);
  const ip = ipKey(req);
  if (newSwaps.blocked(ip)) throw httpError(429, `That’s ${L.swapsPerIp} swaps from here this hour. Try again later.`);
  const b = req.body || {};
  const name = Core.cleanName(b.name);
  if (!name) throw httpError(400, 'Type your first name.');
  const now = Date.now();
  const d = Core.cleanSwap(b, name);
  const stamp = new Date(now).toISOString();
  const sid = G.newSwapId();
  const have = readKey(req), key = have || G.newKey();
  const kh = G.tagOf(key, sid);
  let doc = { id: sid, ...d, phase: 'plan', v: 1, share: G.newKey(), host: { name, keyHash: kh }, bakers: {}, createdAt: stamp, updatedAt: stamp };
  const mine = Core.isObj(b.bake) ? b.bake : {};
  doc = Core.patch(doc, Core.act(doc, { t: 'join', name, cookie: mine.cookie, al: mine.al, note: mine.note, recipe: mine.recipe }, ctxFor(now, { role: 'host', kh })));
  const { id: _id, ...body } = doc;
  await store.transact('swaps', sid, (cur) => { if (cur) throw httpError(409, 'Try again.'); return body; });
  // Only now - everything typed was accepted - is this browser given a key.
  if (!have) setKey(req, res, key);
  newSwaps.hit(ip);
  res.set('Cache-Control', 'no-store');
  res.json({ id: sid, g: Core.view(doc, 'host', G.hostBaker(doc)) });
}));

/** Read: `?since=<t>` answers {same: true} when nothing has moved. */
function sendSwap(req, res, doc, role, me) {
  res.set('Cache-Control', 'no-store');
  const g = Core.view(doc, role, me);
  if (typeof req.query.since === 'string' && req.query.since === g.t) return res.json({ same: true, t: g.t });
  return res.json({ g });
}
app.get('/api/l/:id', route('Could not load the swap.', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const doc = await hostSwap(req);
  sendSwap(req, res, doc, 'host', G.hostBaker(doc));
}));

/** Every change: joining, a cookie, what is in it, the recipe, dropping
 *  out, the lock, a vote, the details. One door (DozenCore.act). */
async function actRoute(req, res, doc, who) {
  if (!swapWrites.hit(doc.id)) throw httpError(429, 'That’s a lot of taps. Wait a few minutes and try again.');
  const out = await change(doc, who, (req.body || {}).action);
  const me = who(out);
  res.set('Cache-Control', 'no-store');
  return { out, me };
}
app.post('/api/l/:id/act', route('Could not save that.', async (req, res) => {
  countWrite(req);
  const doc = await hostSwap(req);
  const who = (cur) => (isHost(req, cur) ? { role: 'host', me: G.hostBaker(cur), kh: cur.host.keyHash } : null);
  const { out, me } = await actRoute(req, res, doc, who);
  res.json({ g: Core.view(out, 'host', me.me) });
}));

/** Delete the swap now (its host). */
app.delete('/api/l/:id', route('Could not delete the swap.', async (req, res) => {
  countWrite(req);
  const doc = await hostSwap(req);
  await store.remove('swaps', doc.id);
  await forget(req, doc.id);
  res.json({ ok: true });
}));

/* ------------------------------------------------------------------ *
 * The bakers' link: the same swap for everyone baking. They read it, join
 * once and change their own row - the core refuses them anyone else's,
 * the details, the lock and the link, and there is no route here to
 * delete it.
 * ------------------------------------------------------------------ */

app.get('/api/s/:id', route('Could not load the swap.', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const doc = await guestSwap(req);
  sendSwap(req, res, doc, 'guest', G.bakerOf(doc, readKey(req)));
}));

app.post('/api/s/:id/act', route('Could not save that.', async (req, res) => {
  countWrite(req);
  const doc = await guestSwap(req);
  // A browser gets its key when it joins - and only if the join is accepted.
  const have = readKey(req);
  const joining = !have && Core.isObj((req.body || {}).action) && req.body.action.t === 'join';
  const key = have || (joining ? G.newKey() : null);
  const who = (cur) => (G.canJoin(cur, linkKey(req)) ? { role: 'guest', me: G.bakerOf(cur, key), kh: key ? G.tagOf(key, cur.id) : '' } : null);
  const { out, me } = await actRoute(req, res, doc, who);
  if (joining && me && me.me) setKey(req, res, key);
  res.json({ g: Core.view(out, 'guest', me ? me.me : '') });
}));

/* ------------------------------------------------------------------ *
 * Signed in, free: the host keeps a swap on the account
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

app.get('/api/mine', identity.requireUser, route('Could not load your swaps.', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const doc = await store.get('mine', mineTag(req, false));
  const s = (doc && doc.s) || {};
  res.json({ list: Object.keys(s).filter(Core.isSwapId).map((id) => ({ id, title: Core.line(s[id].title, Core.LIMITS.title), at: Number(s[id].at) || 0 })).sort((a, b) => b.at - a.at) });
}));

app.post('/api/l/:id/keep', identity.requireUser, route('Could not keep it on your account. This phone still has it.', async (req, res) => {
  const tag = mineTag(req, true);
  const doc = await hostSwap(req);
  const mine = tagFor(req, doc.id);
  if (!G.same(doc.host.owner, mine)) {
    // No `v` bump: nothing anyone is shown changed.
    await store.transactKeys('swaps', doc.id, (cur) => (cur && cur.host ? { set: { 'host.owner': mine }, del: [] } : undefined));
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
  if (!Core.isSwapId(sid)) throw httpError(400, 'That is not a swap.');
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

module.exports = { app, identity, identityStore, store, misses, LIMITS: G.LIMITS };
