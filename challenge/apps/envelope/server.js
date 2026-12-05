// Envelope - the year-end thank-yous: the people who help a household all
// year, what each is getting, what to fetch from the bank and who has been
// thanked. See CLAUDE.md.
//
// What the server does:
//
//   - serves the page (and its service worker, so the list opens with the
//     network off once it has loaded);
//   - holds a LIST: one versioned document with its name, its budget and
//     the people on it. One phone starts it with no account; that browser
//     is recognised by an HttpOnly key, stored only as a hash per list;
//   - makes every change inside a transaction on the current document,
//     with EnvelopeCore's rules, so two phones ticking the same envelope
//     at once record it once;
//   - gives the household ONE link. Whoever holds it reads the list and
//     changes who is on it, the amounts and what has been given - never
//     its details, its link or whether it exists;
//   - signed in (free): the starter may keep a list on their account, so
//     it opens on their other phone - filed under HMACs of the account id,
//     never the id or the email;
//   - the shared account (sign-in) at /api/auth.
//
// NO MODEL IS CALLED ANYWHERE IN ENVELOPE. Every amount it offers is a
// row in EnvelopeCore's list of customs.

const path = require('path');
const express = require('express');

const { store, MEMORY, memoryIdentityStore } = require('./lib/store');
const Core = require('./public/envelope-core');
const G = require('./lib/lists');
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
  // The household's link carries its key in the #fragment, which is never
  // sent anywhere - and nothing here needs a Referer either.
  res.set('Referrer-Policy', 'no-referrer');
  if (/^\/api\/(l|lists|s|mine)(\/|$)/.test(req.path)) res.set('X-Robots-Tag', 'noindex, nofollow');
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
 * The shared account (keeping a list across your own phones needs it;
 * nothing else does)
 * ------------------------------------------------------------------ */

const identityStore = MEMORY ? memoryIdentityStore() : require('./lib/identity-store').store;
const SECRET = () => process.env.IDENTITY_SESSION_SECRET || (MEMORY ? 'local-dev-secret' : '');
const identity = identityLib.create({
  store: identityStore,
  secret: SECRET,
  app: 'envelope',
  baseDomain: process.env.PASSKEY_RP_ID || '',
  rpName: 'Envelope',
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
 * Limits, per address or list, in memory (per instance: they slow a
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
const newLists = lim(L.listsPerIp, L.listsWindowMs);
const ipWrites = lim(L.writesPerIp, L.writesWindowMs);
const listWrites = lim(L.writesPerList, L.writesWindowMs);

// A wrong id or link counts once per DISTINCT value: a phone left open on a
// list that was deleted asks for the same dead id, and that is not guessing.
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
 * Who is asking: the starter's browser key (an HttpOnly cookie, 22
 * characters, stored only as sha256(key + list id)) - or, signed in, the
 * list they kept on their account - or the household's link.
 * ------------------------------------------------------------------ */

const KEY_COOKIE = 'envelope_k';
function readKey(req) {
  const m = /(?:^|;\s*)envelope_k=([A-Za-z0-9_-]{22})(?:;|$)/.exec(req.headers.cookie || '');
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
// nobody learns whether a list id is real.
const GONE = 'This list isn’t here any more. It may have been deleted, or the link was replaced.';

/** The list, if the id names a live one. One past its keep-by day is
 *  deleted by the read that finds it (there is no timer). */
async function loadList(req) {
  checkMisses(req);
  const lid = String(req.params.id || '');
  const doc = Core.isListId(lid) ? await store.get('lists', lid) : null;
  if (!doc) { misses.add(ipKey(req), `l:${lid.slice(0, 20)}`); throw httpError(404, GONE, { code: 'gone' }); }
  if (Core.expired(doc, Date.now())) { await store.remove('lists', doc.id); throw httpError(404, GONE, { code: 'gone' }); }
  return doc;
}
/** The list, for whoever started it - a stranger gets the same 404 a list
 *  that does not exist gets. */
async function hostList(req) {
  const doc = await loadList(req);
  if (!isHost(req, doc)) throw httpError(404, GONE, { code: 'gone' });
  return doc;
}
/** The list, for whoever holds the household's link. The key travels in a
 *  header, never in the address, so it is in no log. */
const linkKey = (req) => String(req.get('x-envelope-link') || '');
async function partnerList(req) {
  const doc = await loadList(req);
  if (!G.canJoin(doc, linkKey(req))) { misses.add(ipKey(req), `s:${doc.id}:${linkKey(req).slice(0, 24)}`); throw httpError(404, GONE, { code: 'gone' }); }
  return doc;
}
/** What one action may need: an id for every row and a key. */
function ctxFor(now, role, who) {
  return { now, role, who, ids: Array.from({ length: Core.LIMITS.batch + 2 }, () => Core.newId(G.rand, 8, 'x')), keys: [G.newKey()] };
}
/** One change to a list, decided on the CURRENT document inside a
 *  transaction (two phones tapping at once both read what is true).
 *  `who(cur)` answers {role, name} for the asker - or null. */
async function change(doc, who, action) {
  // The store's own answer differs by backend (Firestore hands back the
  // document as it was), so what was written is worked out here.
  let fresh = null;
  await store.transactKeys('lists', doc.id, (cur) => {
    if (!cur) throw httpError(404, GONE, { code: 'gone' });
    cur = { ...cur, id: doc.id };
    const me = who(cur);
    if (!me) throw httpError(404, GONE, { code: 'gone' });
    const now = Date.now();
    const c = Core.act(cur, action, ctxFor(now, me.role, me.name));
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
 * A list: no account
 * ------------------------------------------------------------------ */

/** Start a list: your first name, its details and, if sent, the first
 *  people (each cleaned like any other; one bad row refuses the lot). */
app.post('/api/lists', route('Could not start the list.', async (req, res) => {
  countWrite(req);
  const ip = ipKey(req);
  if (newLists.blocked(ip)) throw httpError(429, `That’s ${L.listsPerIp} lists from here this hour. Try again later.`);
  const b = req.body || {};
  const name = Core.cleanName(b.name);
  if (!name) throw httpError(400, 'Type your first name.');
  const now = Date.now();
  // The list is for the holiday coming: from November on that is this
  // year's, and in January (a late start) still the one just gone.
  const today = new Date(now);
  const year = today.getUTCMonth() === 0 ? today.getUTCFullYear() - 1 : today.getUTCFullYear();
  const d = Core.cleanList({ ...b, by: b.by || Core.defaultBy(year) }, year);
  const stamp = today.toISOString();
  const lid = G.newListId();
  let doc = { id: lid, ...d, year, v: 1, share: G.newKey(), host: { name }, people: {}, createdAt: stamp, updatedAt: stamp };
  if (Array.isArray(b.people) && b.people.length) {
    doc = Core.patch(doc, Core.act(doc, { t: 'add', people: b.people }, ctxFor(now, 'host', name)));
  }
  // Only now - everything typed was accepted - is this browser given a key.
  doc.host.keyHash = G.tagOf(mintKey(req, res), lid);
  const { id: _id, ...body } = doc;
  await store.transact('lists', lid, (cur) => { if (cur) throw httpError(409, 'Try again.'); return body; });
  newLists.hit(ip);
  res.set('Cache-Control', 'no-store');
  res.json({ id: lid, g: Core.view(doc, 'host') });
}));

/** Read: `?since=<t>` answers {same: true} when nothing has moved. */
function sendList(req, res, doc, role) {
  res.set('Cache-Control', 'no-store');
  const g = Core.view(doc, role);
  if (typeof req.query.since === 'string' && req.query.since === g.t) return res.json({ same: true, t: g.t });
  return res.json({ g });
}
app.get('/api/l/:id', route('Could not load the list.', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  sendList(req, res, await hostList(req), 'host');
}));

/** Every change: people added, changed or removed, an amount, a tick,
 *  "Trim to fit", the details. One door (EnvelopeCore.act). */
async function actRoute(req, res, doc, who, role) {
  if (!listWrites.hit(doc.id)) throw httpError(429, 'That’s a lot of taps. Wait a few minutes and try again.');
  const out = await change(doc, who, (req.body || {}).action);
  res.set('Cache-Control', 'no-store');
  res.json({ g: Core.view(out, role) });
}
app.post('/api/l/:id/act', route('Could not save that.', async (req, res) => {
  countWrite(req);
  const doc = await hostList(req);
  await actRoute(req, res, doc, (cur) => (isHost(req, cur) ? { role: 'host', name: cur.host.name } : null), 'host');
}));

/** Delete the list now (whoever started it). */
app.delete('/api/l/:id', route('Could not delete the list.', async (req, res) => {
  countWrite(req);
  const doc = await hostList(req);
  await store.remove('lists', doc.id);
  await forget(req, doc.id);
  res.json({ ok: true });
}));

/* ------------------------------------------------------------------ *
 * The household's link: the same list for the other half. They read it
 * and change who is on it and what is given - the core refuses them its
 * details, its link and next year's list, and there is no route here to
 * delete it.
 * ------------------------------------------------------------------ */

app.get('/api/s/:id', route('Could not load the list.', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  sendList(req, res, await partnerList(req), 'partner');
}));

app.post('/api/s/:id/act', route('Could not save that.', async (req, res) => {
  countWrite(req);
  const doc = await partnerList(req);
  // Their first name rides with the tap, so "given by" can say who.
  const name = Core.cleanName((req.body || {}).by) || 'Your other half';
  await actRoute(req, res, doc, (cur) => (G.canJoin(cur, linkKey(req)) ? { role: 'partner', name } : null), 'partner');
}));

/* ------------------------------------------------------------------ *
 * Signed in, free: the starter keeps a list on the account
 *
 *   lists/<id>.host.owner = HMAC(account id + list id)
 *   mine/<tag> = {s: {<list id>: {title, at}}}
 *
 * The tag is an HMAC of the account id under a key derived from the
 * session secret - never the id or the email.
 * ------------------------------------------------------------------ */

const keepWrites = lim(60, 10 * 60 * 1000);
function mineTag(req, write) {
  if (!SECRET()) throw httpError(503, 'Keeping lists on an account isn’t available right now. This phone still has them.');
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

app.get('/api/mine', identity.requireUser, route('Could not load your lists.', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const doc = await store.get('mine', mineTag(req, false));
  const s = (doc && doc.s) || {};
  res.json({ list: Object.keys(s).filter(Core.isListId).map((id) => ({ id, title: Core.line(s[id].title, Core.LIMITS.title), at: Number(s[id].at) || 0 })).sort((a, b) => b.at - a.at) });
}));

app.post('/api/l/:id/keep', identity.requireUser, route('Could not keep it on your account. This phone still has it.', async (req, res) => {
  const tag = mineTag(req, true);
  const doc = await hostList(req);
  const mine = tagFor(req, doc.id);
  if (!G.same(doc.host.owner, mine)) {
    // No `v` bump: nothing anyone is shown changed.
    await store.transactKeys('lists', doc.id, (cur) => (cur && cur.host ? { set: { 'host.owner': mine }, del: [] } : undefined));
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
  const lid = String(req.params.id || '');
  if (!Core.isListId(lid)) throw httpError(400, 'That is not a list.');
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
  // ENVELOPE_DEV_MOUNT=/envelope runs it the way the lab host does: mounted
  // under a prefix, with the bare prefix redirected to its slash form.
  const mount = String(process.env.ENVELOPE_DEV_MOUNT || '').replace(/\/+$/, '');
  let server = app;
  if (mount) {
    server = express();
    // Exact match only: Express's non-strict routing would also match the
    // slash form here and redirect it to itself forever.
    server.use((req, res, next) => (req.path === mount ? res.redirect(301, `${mount}/`) : next()));
    server.use(mount, app);
    server.get('/', (_req, res) => res.redirect(302, `${mount}/`));
  }
  server.listen(PORT, () => console.log(`envelope listening on ${PORT}${mount ? ` at ${mount}/` : ''}${MEMORY ? ' (memory store)' : ''}`));
}

module.exports = { app, identity, identityStore, store, misses, LIMITS: G.LIMITS };
