// Hatful - the names-in-a-hat party game. Everyone puts slips in from
// their own phone; one phone runs the three rounds. A guest's link can
// add a slip and nothing else, and is never sent what is on one.
// See CLAUDE.md.
//
// A list lives on ONE PHONE until someone shares it; the page does all of
// its sums itself. What the server does:
//
//   - serves the page;
//   - holds a SHARED list: one versioned document, made when a phone asks
//     for a link. Whoever holds the link reads and changes the same list,
//     with no account;
//   - makes every change inside a transaction on the current document,
//     with HatfulCore's rules, so two phones ticking at once both land;
//   - the shared account (sign-in) at /api/auth, as every lab app has.
//     Nothing in Hatful needs it.
//
// NO MODEL IS CALLED ANYWHERE IN HATFUL.

const path = require('path');
const express = require('express');

const { store, MEMORY, memoryIdentityStore } = require('./lib/store');
const Core = require('./public/hatful-core');
const G = require('./lib/lists');
const identityLib = require('./lib/identity');

const PORT = process.env.PORT || 8080;
// The server's clock, in one place, so the tests can stand on one day.
const clock = { now: () => Date.now() };
const today = () => new Date(clock.now()).toISOString().slice(0, 10);

const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use((req, res, next) => {
  // No inline script anywhere: every app in the lab shares one origin, so
  // one app's injection must not run script as the others.
  res.set('Content-Security-Policy', "script-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'self' https://strongtechnicalconsulting.com https://www.strongtechnicalconsulting.com");
  res.set('X-Content-Type-Options', 'nosniff');
  // The list's link carries its key in the #fragment, which is never sent
  // anywhere - and nothing here needs a Referer either.
  res.set('Referrer-Policy', 'no-referrer');
  if (/^\/api\/(lists|l)(\/|$)/.test(req.path)) res.set('X-Robots-Tag', 'noindex, nofollow');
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
app.use(express.json({ limit: '64kb' }));

/* ------------------------------------------------------------------ *
 * The shared account (nothing here needs it; it is mounted so the lab's
 * one sign-in and its confirm-your-email banner behave as everywhere)
 * ------------------------------------------------------------------ */

const identityStore = MEMORY ? memoryIdentityStore() : require('./lib/identity-store').store;
const SECRET = () => process.env.IDENTITY_SESSION_SECRET || (MEMORY ? 'local-dev-secret' : '');
const identity = identityLib.create({
  store: identityStore,
  secret: SECRET,
  app: 'hatful',
  baseDomain: process.env.PASSKEY_RP_ID || '',
  rpName: 'Hatful',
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
  const state = (k) => { const e = m.get(k); return !e || clock.now() - e.since > windowMs ? { since: clock.now(), seen: new Set() } : e; };
  return {
    map: m,
    add(k, what) { const e = state(k); e.seen.add(what); m.set(k, e); if (m.size > 10000) m.delete(m.keys().next().value); },
    blocked(k) { return state(k).seen.size >= max; },
  };
}
const misses = distinct(L.missesPerIp, L.missWindowMs);
function countWrite(req) {
  if (!ipWrites.hit(ipKey(req))) throw httpError(429, 'That’s a lot from here. Wait a minute and try again.');
}

// Unknown, expired and a wrong link all read the same, word for word, so
// nobody learns whether a list id is real.
const GONE = 'This game isn’t here any more. It may have been deleted, or the link was switched off.';

/** The key travels in a header, never in the address, so it is in no log. */
const linkKey = (req) => String(req.get('x-hatful-link') || '');

/** The list, for whoever holds its link. One past its keep-by day is
 *  deleted by the read that finds it (there is no timer). */
async function loadList(req, needEdit) {
  if (misses.blocked(ipKey(req))) throw httpError(429, 'Too many wrong links from here. Try again in a few minutes.');
  const lid = String(req.params.id || '');
  const doc = Core.isListId(lid) ? await store.get('lists', lid) : null;
  if (!doc) { misses.add(ipKey(req), `l:${lid.slice(0, 20)}`); throw httpError(404, GONE, { code: 'gone' }); }
  if (Core.expired(doc, clock.now())) { await store.remove('lists', doc.id); throw httpError(404, GONE, { code: 'gone' }); }
  const can = G.canOpen(doc, linkKey(req));
  if (!can) { misses.add(ipKey(req), `k:${doc.id}:${linkKey(req).slice(0, 24)}`); throw httpError(404, GONE, { code: 'gone' }); }
  // A guest's link reads, and may put a slip in (decided in the act
  // route). Asked for anything else, it is the same 404.
  if (needEdit && can !== 'edit') throw httpError(404, GONE, { code: 'gone' });
  doc.can = can;
  return doc;
}

/* ------------------------------------------------------------------ *
 * Public
 * ------------------------------------------------------------------ */

app.get(['/api/health', '/healthz'], (_req, res) => res.json({ ok: true, store: store.kind }));

/* ------------------------------------------------------------------ *
 * A shared list: no account
 * ------------------------------------------------------------------ */

/** Put a game on a link: the phone sends what it holds (its name, its
 *  settings and the slips - nothing else posted is read) and is answered with the id
 *  and two keys: the host's, and the guests'. */
app.post('/api/lists', route('Could not share the list.', async (req, res) => {
  countWrite(req);
  const ip = ipKey(req);
  if (newLists.blocked(ip)) throw httpError(429, `That’s ${L.listsPerIp} games put on a link from here this hour. Try again later.`);
  const now = clock.now();
  const d = Core.cleanList(req.body, now);
  const stamp = new Date(now).toISOString();
  const lid = G.newListId();
  const key = G.newKey();
  const look = G.newKey();
  const body = { ...d, v: 1, share: key, look, createdAt: stamp, updatedAt: stamp };
  await store.transact('lists', lid, (cur) => { if (cur) throw httpError(409, 'Try again.'); return body; });
  newLists.hit(ip);
  res.set('Cache-Control', 'no-store');
  res.json({ id: lid, key, look, g: Core.view({ id: lid, ...body }) });
}));

/** Read: `?since=<t>` answers {same: true} when nothing has moved. */
app.get('/api/l/:id', route('Could not load the list.', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const doc = await loadList(req);
  // The host's link is sent the game; a guest's link only how full the
  // hat is and who has put how many in - never what is on a slip.
  const g = doc.can === 'edit' ? Core.view(doc) : Core.hat(doc);
  if (typeof req.query.since === 'string' && req.query.since === g.t) return res.json({ same: true, t: g.t });
  // The host's link is also told the guests' key, so a second device can
  // show the link to hand out. A guest's link never is.
  return res.json(doc.can === 'edit' ? { g, can: 'edit', look: doc.look } : { g, can: 'view' });
}));

/** Every change, through one door (HatfulCore.act), decided on the
 *  CURRENT document inside a transaction. */
app.post('/api/l/:id/act', route('Could not save that.', async (req, res) => {
  countWrite(req);
  const doc = await loadList(req);
  if (!listWrites.hit(doc.id)) throw httpError(429, 'That’s a lot of taps. Wait a few minutes and try again.');
  const action = (req.body || {}).action;
  // A guest's link does ONE thing: put a slip in the hat. Anything else it
  // asks for is the same 404 as a wrong link.
  const guestMay = (a) => Boolean(a && typeof a === 'object' && a.t === 'slip');
  if (doc.can !== 'edit' && !guestMay(action)) throw httpError(404, GONE, { code: 'gone' });
  let fresh = null;
  let can = '';
  await store.transactKeys('lists', doc.id, (cur) => {
    can = cur ? G.canOpen(cur, linkKey(req)) : '';
    if (!can || (can !== 'edit' && !guestMay(action))) throw httpError(404, GONE, { code: 'gone' });
    cur = { ...cur, id: doc.id };
    const now = clock.now();
    const c = Core.act(cur, action, { now });
    if (!Core.changed(c)) { fresh = cur; return undefined; }
    const write = { set: { ...c.set, ...G.touch(cur, now) }, del: c.del || [] };
    fresh = Core.patch(cur, write);
    return write;
  });
  res.set('Cache-Control', 'no-store');
  // A guest is answered with the hat's count, never with what is in it.
  res.json({ g: can === 'edit' ? Core.view(fresh) : Core.hat(fresh) });
}));

/** Stop sharing: the list is deleted here. Each phone keeps its own copy. */
app.delete('/api/l/:id', route('Could not stop sharing.', async (req, res) => {
  countWrite(req);
  const doc = await loadList(req, true);
  await store.remove('lists', doc.id);
  res.json({ ok: true });
}));

/* ------------------------------------------------------------------ *
 * The page
 * ------------------------------------------------------------------ */

const INDEX = path.join(__dirname, 'public', 'index.html');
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
  // HATFUL_DEV_MOUNT=/hatful runs it the way the lab host does: mounted
  // under a prefix, with the bare prefix redirected to its slash form.
  const mount = String(process.env.HATFUL_DEV_MOUNT || '').replace(/\/+$/, '');
  let server = app;
  if (mount) {
    server = express();
    // Exact match only: Express's non-strict routing would also match the
    // slash form here and redirect it to itself forever.
    server.use((req, res, next) => (req.path === mount ? res.redirect(301, `${mount}/`) : next()));
    server.use(mount, app);
    server.get('/', (_req, res) => res.redirect(302, `${mount}/`));
  }
  server.listen(PORT, () => console.log(`hatful listening on ${PORT}${mount ? ` at ${mount}/` : ''}${MEMORY ? ' (memory store)' : ''}`));
}

module.exports = { app, identity, identityStore, store, misses, clock, LIMITS: G.LIMITS };
