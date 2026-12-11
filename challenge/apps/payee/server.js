// Payee - who gets a 1099 this January, and whose W-9 you are still
// missing. See CLAUDE.md.
//
// What the server does:
//
//   - serves the page (and its service worker, so the book opens with the
//     network off once it has loaded);
//   - holds a BOOK: one versioned document with the business's name, the
//     tax year and every payee. One phone starts it with no account; that
//     browser is recognised by an HttpOnly key, stored only as a hash per
//     book;
//   - gives every payee a link of their OWN. Whoever holds it sees one
//     row - theirs - and answers three things: what kind of business they
//     are, whether their W-9 is on its way, and whether the amount matches
//     their own records. There is nowhere to type a tax number, and one
//     typed anyway is refused;
//   - gives the book ONE read-only link, for an accountant: the whole
//     book, no keys, and the only change it can make is ticking a form
//     "filed";
//   - makes every change inside a transaction on the current document,
//     with PayeeCore's rules, so two phones at once both read what is true;
//   - signed in (free): the starter may keep a book on their account, so
//     it opens on their other phone - filed under HMACs of the account id,
//     never the id or the email;
//   - the shared account (sign-in) at /api/auth.
//
// NO MODEL IS CALLED ANYWHERE IN PAYEE. Who gets a form is a table of
// rules in PayeeCore, each one the IRS's own.

const path = require('path');
const express = require('express');

const { store, MEMORY, memoryIdentityStore } = require('./lib/store');
const Core = require('./public/payee-core');
const G = require('./lib/books');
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
  // Every link carries its key in the #fragment, which is never sent
  // anywhere - and nothing here needs a Referer either.
  res.set('Referrer-Policy', 'no-referrer');
  if (/^\/api\/(h|books|r|w|mine)(\/|$)/.test(req.path)) res.set('X-Robots-Tag', 'noindex, nofollow');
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
 * The shared account (keeping a book across your own phones needs it;
 * nothing else does)
 * ------------------------------------------------------------------ */

const identityStore = MEMORY ? memoryIdentityStore() : require('./lib/identity-store').store;
const SECRET = () => process.env.IDENTITY_SESSION_SECRET || (MEMORY ? 'local-dev-secret' : '');
const identity = identityLib.create({
  store: identityStore,
  secret: SECRET,
  app: 'payee',
  baseDomain: process.env.PASSKEY_RP_ID || '',
  rpName: 'Payee',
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
 * Limits, per address or book, in memory (per instance: they slow a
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
const bookWrites = lim(L.writesPerBook, L.writesWindowMs);

// A wrong id or link counts once per DISTINCT value: a phone left open on a
// book that was deleted asks for the same dead id, and that is not guessing.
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
 * characters, stored only as sha256(key + book id)) - or, signed in, the
 * book they kept on their account - or one of the book’s links.
 * ------------------------------------------------------------------ */

const KEY_COOKIE = 'payee_k';
function readKey(req) {
  const m = /(?:^|;\s*)payee_k=([A-Za-z0-9_-]{22})(?:;|$)/.exec(req.headers.cookie || '');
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
// nobody learns whether a book id is real.
const GONE = 'This book isn’t here any more. It may have been deleted, or the link was replaced.';

/** The book, if the id names a live one. One past its keep-by day is
 *  deleted by the read that finds it (there is no timer). */
async function loadBook(req) {
  checkMisses(req);
  const lid = String(req.params.id || '');
  const doc = Core.isBookId(lid) ? await store.get('books', lid) : null;
  if (!doc) { misses.add(ipKey(req), `l:${lid.slice(0, 20)}`); throw httpError(404, GONE, { code: 'gone' }); }
  if (Core.expired(doc, clock.now())) { await store.remove('books', doc.id); throw httpError(404, GONE, { code: 'gone' }); }
  return doc;
}
/** The book, for whoever started it - a stranger gets the same 404 a book
 *  that does not exist gets. */
async function hostBook(req) {
  const doc = await loadBook(req);
  if (!isHost(req, doc)) throw httpError(404, GONE, { code: 'gone' });
  return doc;
}
/** The book, for whoever holds its read-only link. The key travels in a
 *  header, never in the address, so it is in no log. */
const readKeyOf = (req) => String(req.get('x-payee-read') || '');
async function readerBook(req) {
  const doc = await loadBook(req);
  if (!G.canRead(doc, readKeyOf(req))) { misses.add(ipKey(req), `r:${doc.id}:${readKeyOf(req).slice(0, 24)}`); throw httpError(404, GONE, { code: 'gone' }); }
  return doc;
}
/** The book, for one payee holding their own link: the same 404 for a
 *  payee who was taken off, a wrong key and a key for somebody else's row. */
const linkKeyOf = (req) => String(req.get('x-payee-link') || '');
async function payeeBook(req) {
  const doc = await loadBook(req);
  const pid = String(req.params.pid || '');
  if (!G.canAnswer(doc, pid, linkKeyOf(req))) { misses.add(ipKey(req), `w:${doc.id}:${pid.slice(0, 17)}:${linkKeyOf(req).slice(0, 24)}`); throw httpError(404, GONE, { code: 'gone' }); }
  return doc;
}
/** What one action may need: who is asking, and fresh ids and keys (an
 *  import may add as many payees as a book holds). */
function ctxFor(now, role, me) {
  const n = Core.LIMITS.payees;
  return { now, role, me, ids: Array.from({ length: n }, G.newPid), keys: Array.from({ length: n }, G.newKey) };
}
/** One change to a book, decided on the CURRENT document inside a
 *  transaction (two phones tapping at once both read what is true).
 *  `who(cur)` answers {role, me} for the asker - or null. */
async function change(doc, who, action) {
  // The store's own answer differs by backend (Firestore hands back the
  // document as it was), so what was written is worked out here.
  let fresh = null, asker = null, info = null;
  await store.transactKeys('books', doc.id, (cur) => {
    if (!cur) throw httpError(404, GONE, { code: 'gone' });
    cur = { ...cur, id: doc.id };
    asker = who(cur);
    if (!asker) throw httpError(404, GONE, { code: 'gone' });
    const now = clock.now();
    const c = Core.act(cur, action, ctxFor(now, asker.role, asker.me));
    info = c ? { made: c.made, added: c.added, changed: c.changed } : null;
    if (!c || (!Object.keys(c.set || {}).length && !(c.del || []).length)) { fresh = cur; return undefined; }
    const write = { set: { ...c.set, ...G.touch(cur, now) }, del: c.del || [] };
    fresh = Core.patch(cur, write);
    return write;
  });
  return { doc: fresh, me: asker.me, info };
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
 * A book: no account
 * ------------------------------------------------------------------ */

/** Start a book: your first name, the business's name and the tax year. */
app.post('/api/books', route('Could not start the book.', async (req, res) => {
  countWrite(req);
  const ip = ipKey(req);
  if (newBooks.blocked(ip)) throw httpError(429, `That’s ${L.booksPerIp} books from here this hour. Try again later.`);
  const b = req.body || {};
  const name = Core.cleanName(b.name);
  if (!name) throw httpError(400, 'Type your first name.');
  const now = clock.now();
  const d = Core.cleanBook(b, Core.dayFrom(now));
  const stamp = new Date(now).toISOString();
  const sid = G.newBookId();
  const doc = { id: sid, ...d, v: 1, share: G.newKey(), host: { name }, payees: {}, createdAt: stamp, updatedAt: stamp };
  // Only now - everything typed was accepted - is this browser given a key.
  doc.host.keyHash = G.tagOf(mintKey(req, res), sid);
  const { id: _id, ...body } = doc;
  await store.transact('books', sid, (cur) => { if (cur) throw httpError(409, 'Try again.'); return body; });
  newBooks.hit(ip);
  res.set('Cache-Control', 'no-store');
  res.json({ id: sid, g: Core.view(doc, 'host', '') });
}));

/** Read: `?since=<t>` answers {same: true} when nothing has moved. */
function sendBook(req, res, doc, role, me) {
  res.set('Cache-Control', 'no-store');
  const g = Core.view(doc, role, me);
  if (!g) throw httpError(404, GONE, { code: 'gone' });
  if (typeof req.query.since === 'string' && req.query.since === g.t) return res.json({ same: true, t: g.t });
  return res.json({ g });
}
app.get('/api/h/:id', route('Could not load the book.', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  sendBook(req, res, await hostBook(req), 'host', '');
}));

/** Every change, through one door (PayeeCore.act). */
async function actRoute(req, res, doc, who, role) {
  if (!bookWrites.hit(doc.id)) throw httpError(429, 'That’s a lot of taps. Wait a few minutes and try again.');
  const out = await change(doc, who, (req.body || {}).action);
  res.set('Cache-Control', 'no-store');
  const g = Core.view(out.doc, role, out.me);
  if (!g) throw httpError(404, GONE, { code: 'gone' });
  const body = { g };
  if (out.info && out.info.made) body.made = out.info.made;
  if (out.info && typeof out.info.added === 'number') { body.added = out.info.added; body.changed = out.info.changed; }
  res.json(body);
}
app.post('/api/h/:id/act', route('Could not save that.', async (req, res) => {
  countWrite(req);
  const doc = await hostBook(req);
  await actRoute(req, res, doc, (cur) => (isHost(req, cur) ? { role: 'host', me: '' } : null), 'host');
}));

/** Delete the book now (whoever started it). Every link dies with it. */
app.delete('/api/h/:id', route('Could not delete the book.', async (req, res) => {
  countWrite(req);
  const doc = await hostBook(req);
  await store.remove('books', doc.id);
  await forget(req, doc.id);
  res.json({ ok: true });
}));

/* ------------------------------------------------------------------ *
 * The read-only link: the whole book for an accountant, with no key of
 * any kind in it. The one change the core allows it is a "filed" tick.
 * ------------------------------------------------------------------ */

app.get('/api/r/:id', route('Could not load the book.', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  sendBook(req, res, await readerBook(req), 'reader', '');
}));
app.post('/api/r/:id/act', route('Could not save that.', async (req, res) => {
  countWrite(req);
  const doc = await readerBook(req);
  await actRoute(req, res, doc, (cur) => (G.canRead(cur, readKeyOf(req)) ? { role: 'reader', me: '' } : null), 'reader');
}));

/* ------------------------------------------------------------------ *
 * A payee's own link: one row, theirs. They say what kind of business
 * they are, whether the W-9 is on its way and whether the amount matches.
 * ------------------------------------------------------------------ */

app.get('/api/w/:id/:pid', route('Could not load that.', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  sendBook(req, res, await payeeBook(req), 'payee', String(req.params.pid));
}));
app.post('/api/w/:id/:pid/act', route('Could not save that.', async (req, res) => {
  countWrite(req);
  const doc = await payeeBook(req);
  const pid = String(req.params.pid);
  await actRoute(req, res, doc, (cur) => (G.canAnswer(cur, pid, linkKeyOf(req)) ? { role: 'payee', me: pid } : null), 'payee');
}));

/* ------------------------------------------------------------------ *
 * Signed in, free: the starter keeps a book on the account
 *
 *   books/<id>.host.owner = HMAC(account id + book id)
 *   mine/<tag> = {s: {<book id>: {title, at}}}
 *
 * The tag is an HMAC of the account id under a key derived from the
 * session secret - never the id or the email.
 * ------------------------------------------------------------------ */

const keepWrites = lim(60, 10 * 60 * 1000);
function mineTag(req, write) {
  if (!SECRET()) throw httpError(503, 'Keeping books on an account isn’t available right now. This phone still has them.');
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

app.get('/api/mine', identity.requireUser, route('Could not load your books.', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const doc = await store.get('mine', mineTag(req, false));
  const s = (doc && doc.s) || {};
  res.json({ list: Object.keys(s).filter(Core.isBookId).map((id) => ({ id, title: Core.line(s[id].title, Core.LIMITS.title), at: Number(s[id].at) || 0 })).sort((a, b) => b.at - a.at) });
}));

app.post('/api/h/:id/keep', identity.requireUser, route('Could not keep it on your account. This phone still has it.', async (req, res) => {
  const tag = mineTag(req, true);
  const doc = await hostBook(req);
  const mine = tagFor(req, doc.id);
  if (!G.same(doc.host.owner, mine)) {
    // No `v` bump: nothing anyone is shown changed.
    await store.transactKeys('books', doc.id, (cur) => (cur && cur.host ? { set: { 'host.owner': mine }, del: [] } : undefined));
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
  if (!Core.isBookId(lid)) throw httpError(400, 'That is not a book.');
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
  // PAYEE_DEV_MOUNT=/payee runs it the way the lab host does: mounted
  // under a prefix, with the bare prefix redirected to its slash form.
  const mount = String(process.env.PAYEE_DEV_MOUNT || '').replace(/\/+$/, '');
  let server = app;
  if (mount) {
    server = express();
    // Exact match only: Express's non-strict routing would also match the
    // slash form here and redirect it to itself forever.
    server.use((req, res, next) => (req.path === mount ? res.redirect(301, `${mount}/`) : next()));
    server.use(mount, app);
    server.get('/', (_req, res) => res.redirect(302, `${mount}/`));
  }
  server.listen(PORT, () => console.log(`payee listening on ${PORT}${mount ? ` at ${mount}/` : ''}${MEMORY ? ' (memory store)' : ''}`));
}

module.exports = { app, identity, identityStore, store, misses, clock, LIMITS: G.LIMITS };
