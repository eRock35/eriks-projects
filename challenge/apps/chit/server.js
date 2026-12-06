// Chit - gift cards for a shop with no gift card system: sell one from a
// phone, look it up by its code, take a bit off it at a time, and always
// know what the shop still owes. See CLAUDE.md.
//
// What the server does:
//
//   - serves the page (and its service worker);
//   - holds a BOOK (the shop, its line for the cards, its time zone) and
//     its CARDS, one document each. One phone starts a book with no
//     account; that browser is recognised by an HttpOnly key, stored only
//     as a hash per book;
//   - makes every movement on a card inside a transaction on that card,
//     with ChitCore's rules, so two tills can never both spend the same
//     money and a tap sent twice takes once;
//   - gives the shop ONE till link. Whoever holds it sells a card, finds
//     one BY ITS CODE and redeems it - and never lists the cards, cancels
//     one, or sees what the shop owes;
//   - answers a card's own link (its code, in a header) with what is left
//     on it and nothing about the till;
//   - signed in (free): the owner may keep a book on their account, so it
//     opens on their other phone - filed under HMACs of the account id,
//     never the id or the email;
//   - the shared account (sign-in) at /api/auth.
//
// NO MODEL IS CALLED ANYWHERE IN CHIT, and no payment is taken by it: it
// records that a card was sold, the shop's own till takes the money.

const path = require('path');
const express = require('express');

const { store, MEMORY, memoryIdentityStore } = require('./lib/store');
const Core = require('./public/chit-core');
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
  // A card's link carries its code in the #fragment, which is never sent
  // anywhere - and nothing here needs a Referer either.
  res.set('Referrer-Policy', 'no-referrer');
  if (/^\/api\/(b|books|t|c|mine)(\/|$)/.test(req.path)) res.set('X-Robots-Tag', 'noindex, nofollow');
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
app.use(express.json({ limit: '16kb' }));

/* ------------------------------------------------------------------ *
 * The shared account (keeping a book across your own phones needs it;
 * nothing else does)
 * ------------------------------------------------------------------ */

const identityStore = MEMORY ? memoryIdentityStore() : require('./lib/identity-store').store;
const SECRET = () => process.env.IDENTITY_SESSION_SECRET || (MEMORY ? 'local-dev-secret' : '');
const identity = identityLib.create({
  store: identityStore,
  secret: SECRET,
  app: 'chit',
  baseDomain: process.env.PASSKEY_RP_ID || '',
  rpName: 'Chit',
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
  if (mine && typeof err.bal === 'number') body.bal = err.bal;
  res.status(mine ? err.status : 500).json(body);
}
const route = (fallback, fn) => async (req, res) => { try { res.set('Cache-Control', 'no-store'); await fn(req, res); } catch (err) { fail(res, err, fallback); } };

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
const bookSales = lim(L.salesPerBook, L.salesWindowMs);
const bookExports = lim(L.exportsPerBook, L.writesWindowMs);

// A wrong id, link or code counts once per DISTINCT value: a phone left
// open on a book that was deleted asks for the same dead id, and a code
// typed wrong twice the same way is one slip - neither is guessing.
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
  if (misses.blocked(ipKey(req))) throw httpError(429, 'Too many wrong links or codes from here. Try again in a few minutes.');
}
function countWrite(req) {
  if (!ipWrites.hit(ipKey(req))) throw httpError(429, 'That’s a lot from here. Wait a minute and try again.');
}

/* ------------------------------------------------------------------ *
 * Who is asking: the owner's browser key (an HttpOnly cookie, 22
 * characters, stored only as sha256(key + book id)) - or, signed in, the
 * book they kept on their account - or the till's link - or a card's code.
 * ------------------------------------------------------------------ */

const KEY_COOKIE = 'chit_k';
function readKey(req) {
  const m = /(?:^|;\s*)chit_k=([A-Za-z0-9_-]{22})(?:;|$)/.exec(req.headers.cookie || '');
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
const tagFor = (req, bid) => (req.user && SECRET() ? G.hostTag(req.user.id, bid, SECRET()) : null);
const isHost = (req, doc) => G.isHost(doc, readKey(req), tagFor(req, doc.id));

// Unknown, expired and never-yours all read the same, word for word, so
// nobody learns whether a book id is real.
const GONE = 'This book isn’t here any more. It may have been deleted, or the link was replaced.';
// And one sentence for a card's own link, whatever is wrong with it.
const NO_CARD_LINK = 'This link doesn’t open a gift card. Check it with the shop that sold it.';

const cardsOf = (bid) => store.list('cards', { where: [['book', '==', bid]] });
async function removeBook(bid) {
  const cards = await cardsOf(bid);
  await store.removeMany('cards', cards.map((c) => c.id));
  await store.remove('books', bid);
}
/** The book, if the id names a live one. One past its keep-by day is
 *  deleted, with its cards, by the read that finds it (there is no timer). */
async function loadBook(req, gone) {
  checkMisses(req);
  const bid = String(req.params.id || '');
  const doc = Core.isBookId(bid) ? await store.get('books', bid) : null;
  if (!doc) { misses.add(ipKey(req), `b:${bid.slice(0, 20)}`); throw httpError(404, gone || GONE, { code: 'gone' }); }
  if (Core.expired(doc, Date.now())) { await removeBook(doc.id); throw httpError(404, gone || GONE, { code: 'gone' }); }
  return doc;
}
/** The book, for whoever started it - a stranger gets the same 404 a book
 *  that does not exist gets. */
async function ownerBook(req) {
  const doc = await loadBook(req);
  if (!isHost(req, doc)) throw httpError(404, GONE, { code: 'gone' });
  return doc;
}
/** The book, for whoever holds the till's link. The key travels in a
 *  header, never in the address, so it is in no log. */
const linkKey = (req) => String(req.get('x-chit-link') || '');
async function tillBook(req) {
  const doc = await loadBook(req);
  if (!G.canTill(doc, linkKey(req))) { misses.add(ipKey(req), `t:${doc.id}:${linkKey(req).slice(0, 24)}`); throw httpError(404, GONE, { code: 'gone' }); }
  return doc;
}
/** The two sides of the counter: {book, role, who, still(cur)}. `still`
 *  re-checks the asker against the book as it is NOW, inside a transaction. */
async function ownerSide(req) {
  const book = await ownerBook(req);
  return { book, role: 'owner', who: book.host.name, still: (cur) => isHost(req, cur) };
}
async function tillSide(req) {
  const book = await tillBook(req);
  // Their first name rides with the tap, so every movement says who.
  return { book, role: 'till', who: Core.cleanName((req.body || {}).by), still: (cur) => G.canTill(cur, linkKey(req)) };
}

/** A card moved: the book's version moves with it, so the owner's page
 *  knows to read again, and the book's keep-by day moves on. */
async function touchBook(bid) {
  try {
    await store.transactKeys('books', bid, (cur) => (cur ? { set: G.touch(cur, Date.now()), del: [] } : undefined));
  } catch (e) { console.error('touch failed'); }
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

/** Start a book: your first name and the shop's. Nothing else is taken
 *  from the page. */
app.post('/api/books', route('Could not start the book.', async (req, res) => {
  countWrite(req);
  const ip = ipKey(req);
  if (newBooks.blocked(ip)) throw httpError(429, `That’s ${L.booksPerIp} books from here this hour. Try again later.`);
  const b = req.body || {};
  const name = Core.cleanName(b.name);
  if (!name) throw httpError(400, 'Type your first name.');
  const d = Core.cleanBook(b);
  const stamp = new Date().toISOString();
  const bid = G.newBookId();
  const doc = { id: bid, ...d, v: 1, n: 0, share: G.newKey(), host: { name }, createdAt: stamp, updatedAt: stamp };
  // Only now - everything typed was accepted - is this browser given a key.
  doc.host.keyHash = G.tagOf(mintKey(req, res), bid);
  const { id: _id, ...body } = doc;
  await store.transact('books', bid, (cur) => { if (cur) throw httpError(409, 'Try again.'); return body; });
  newBooks.hit(ip);
  res.json({ id: bid, b: Core.bookView(doc, 'owner'), cards: [], sum: Core.summary([], d.tz), recent: [] });
}));

/** The owner's read: the book, every card (without its movements), what
 *  the shop owes and the newest movements. `?since=<t>` answers
 *  {same: true} from the book alone when nothing has moved. */
app.get('/api/b/:id', route('Could not load the book.', async (req, res) => {
  const book = await ownerBook(req);
  const b = Core.bookView(book, 'owner');
  if (typeof req.query.since === 'string' && req.query.since === b.t) return res.json({ same: true, t: b.t });
  const cards = await cardsOf(book.id);
  res.json({ b, cards: cards.map(Core.light).sort((x, y) => y.at - x.at || (x.code < y.code ? -1 : 1)), sum: Core.summary(cards, b.tz), recent: Core.recent(cards, 12) });
}));

/** Everything, for the CSV: every card with every movement. */
app.get('/api/b/:id/export', route('Could not load the book.', async (req, res) => {
  const book = await ownerBook(req);
  if (!bookExports.hit(book.id)) throw httpError(429, 'That’s a lot of downloads. Wait a few minutes.');
  const cards = await cardsOf(book.id);
  res.json({ cards: cards.map((c) => Core.cardView(c, 'owner')) });
}));

/** The book's own changes: its details, a new till link. */
app.post('/api/b/:id/act', route('Could not save that.', async (req, res) => {
  countWrite(req);
  const book = await ownerBook(req);
  if (!bookWrites.hit(book.id)) throw httpError(429, 'That’s a lot of taps. Wait a few minutes and try again.');
  let fresh = null;
  await store.transactKeys('books', book.id, (cur) => {
    if (!cur) throw httpError(404, GONE, { code: 'gone' });
    cur = { ...cur, id: book.id };
    if (!isHost(req, cur)) throw httpError(404, GONE, { code: 'gone' });
    const now = Date.now();
    const c = Core.actBook(cur, (req.body || {}).action, { now, role: 'owner', who: cur.host.name, keys: [G.newKey()] });
    if (!Object.keys(c.set).length) { fresh = cur; return undefined; }
    const write = { set: { ...c.set, ...G.touch(cur, now) }, del: [] };
    fresh = Core.patch(cur, write);
    return write;
  });
  res.json({ b: Core.bookView(fresh, 'owner') });
}));

/** Delete the book and every card in it, now (whoever started it). */
app.delete('/api/b/:id', route('Could not delete the book.', async (req, res) => {
  countWrite(req);
  const book = await ownerBook(req);
  await removeBook(book.id);
  await forget(req, book.id);
  res.json({ ok: true });
}));

/* ------------------------------------------------------------------ *
 * The counter: sell a card, find one by its code, move money on it.
 * The same three routes for the owner (/api/b) and for the till link
 * (/api/t) - the rules decide what each may do.
 * ------------------------------------------------------------------ */

const CODE_HELP = 'A code is eight letters and numbers, like K7QF-M2XD. There is no O, I, 0 or 1 in one.';

async function sellRoute(req, res, side) {
  const { book, role, who } = side;
  if (!bookWrites.hit(book.id)) throw httpError(429, 'That’s a lot of taps. Wait a few minutes and try again.');
  const sale = (req.body || {}).sale;
  // Refused for a plain reason before anything is reserved.
  Core.sell(book, sale, { now: Date.now(), role, who, code: '22222222' });
  if (!bookSales.hit(book.id)) throw httpError(429, `That’s ${L.salesPerBook} cards this hour, which is as many as one book sells. Try again later.`);
  // A place in the book first: the count, the version and the keep-by day
  // move together, and a till whose link was just replaced stops here.
  await store.transactKeys('books', book.id, (cur) => {
    if (!cur) throw httpError(404, GONE, { code: 'gone' });
    cur = { ...cur, id: book.id };
    if (!side.still(cur)) throw httpError(404, GONE, { code: 'gone' });
    if ((Number(cur.n) || 0) >= Core.LIMITS.cards) throw httpError(409, `This book holds ${Core.LIMITS.cards} cards, and that is all one book holds. Download the CSV and start a new book.`, { code: 'full' });
    return { set: { n: (Number(cur.n) || 0) + 1, ...G.touch(cur, Date.now()) }, del: [] };
  });
  let card = null;
  for (let i = 0; i < 6 && !card; i++) {
    const made = Core.sell(book, sale, { now: Date.now(), role, who, code: Core.newCode(G.rand) });
    try {
      await store.transact('cards', Core.cardDocId(book.id, made.code), (cur) => { if (cur) throw Object.assign(new Error('clash'), { clash: true }); return made; });
      card = made;
    } catch (e) { if (!e || !e.clash) throw e; }
  }
  if (!card) throw new Error('no free code');
  res.json({ card: Core.cardView(card, role) });
}

async function findCard(req, book) {
  checkMisses(req);
  const code = Core.normCode((req.body || {}).code);
  if (!code) throw httpError(400, CODE_HELP);
  const card = await store.get('cards', Core.cardDocId(book.id, code));
  if (!card || card.book !== book.id) {
    misses.add(ipKey(req), `c:${book.id}:${code}`);
    throw httpError(404, 'No card with that code in this book. Check each character - there is no O, I, 0 or 1 in a code.', { code: 'nocard' });
  }
  return card;
}
async function findRoute(req, res, side) {
  res.json({ card: Core.cardView(await findCard(req, side.book), side.role) });
}

/** One movement on one card, decided on the CURRENT card inside a
 *  transaction: two tills taking from it at once both read what is true. */
async function cardRoute(req, res, side) {
  const { book, role, who } = side;
  if (!bookWrites.hit(book.id)) throw httpError(429, 'That’s a lot of taps. Wait a few minutes and try again.');
  const found = await findCard(req, book);
  const action = (req.body || {}).action;
  let out = null, moved = false;
  await store.transact('cards', found.id, (cur) => {
    if (!cur) throw httpError(404, 'That card isn’t here any more.', { code: 'nocard' });
    const { id: _id, ...card } = cur;
    const next = Core.actCard(card, action, { now: Date.now(), role, who });
    out = next;
    if (next === card) return undefined;
    moved = true;
    return next;
  });
  if (moved) await touchBook(book.id);
  res.json({ card: Core.cardView(out, role), same: !moved });
}

for (const [prefix, side] of [['/api/b', ownerSide], ['/api/t', tillSide]]) {
  app.post(`${prefix}/:id/sell`, route('Could not sell the card. Nothing was recorded.', async (req, res) => { countWrite(req); await sellRoute(req, res, await side(req)); }));
  app.post(`${prefix}/:id/find`, route('Could not look that up.', async (req, res) => { await findRoute(req, res, await side(req)); }));
  app.post(`${prefix}/:id/card`, route('Could not save that. Look the card up again before trying.', async (req, res) => { countWrite(req); await cardRoute(req, res, await side(req)); }));
}

/** The till's read: the shop's name and its line for the cards. No card,
 *  no count, no total. */
app.get('/api/t/:id', route('Could not load the till.', async (req, res) => {
  const b = Core.bookView(await tillBook(req), 'till');
  if (typeof req.query.since === 'string' && req.query.since === b.t) return res.json({ same: true, t: b.t });
  delete b.n;
  res.json({ b });
}));

/* ------------------------------------------------------------------ *
 * A card's own link: what is left on it, for whoever holds it. The code
 * travels in a header. Read-only; every refusal is the same sentence.
 * ------------------------------------------------------------------ */

app.get('/api/c/:id', route('Could not load the card.', async (req, res) => {
  const book = await loadBook(req, NO_CARD_LINK);
  const code = Core.normCode(req.get('x-chit-card'));
  const card = code ? await store.get('cards', Core.cardDocId(book.id, code)) : null;
  if (!card || card.book !== book.id) {
    misses.add(ipKey(req), `h:${book.id}:${String(req.get('x-chit-card') || '').slice(0, 12)}`);
    throw httpError(404, NO_CARD_LINK, { code: 'gone' });
  }
  res.json({ shop: Core.str(book.shop), terms: Core.str(book.terms), tz: Core.cleanTz(book.tz), card: Core.cardView(card, 'holder') });
}));

/* ------------------------------------------------------------------ *
 * Signed in, free: the owner keeps a book on the account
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
async function forget(req, bid) {
  if (!req.user || !SECRET()) return;
  try {
    await store.transact('mine', G.ownerTag(req.user.id, SECRET()), (cur) => {
      if (!cur || !cur.s || !Core.own(cur.s, bid)) return undefined;
      const s = { ...cur.s }; delete s[bid];
      return { ...cur, s };
    });
  } catch (e) { console.error('forget failed'); }
}

app.get('/api/mine', identity.requireUser, route('Could not load your books.', async (req, res) => {
  const doc = await store.get('mine', mineTag(req, false));
  const s = (doc && doc.s) || {};
  res.json({ list: Object.keys(s).filter(Core.isBookId).map((id) => ({ id, title: Core.line(s[id].title, Core.LIMITS.shop), at: Number(s[id].at) || 0 })).sort((a, b) => b.at - a.at) });
}));

app.post('/api/b/:id/keep', identity.requireUser, route('Could not keep it on your account. This phone still has it.', async (req, res) => {
  const tag = mineTag(req, true);
  const doc = await ownerBook(req);
  const mine = tagFor(req, doc.id);
  if (!G.same(doc.host.owner, mine)) {
    // No `v` bump: nothing anyone is shown changed.
    await store.transactKeys('books', doc.id, (cur) => (cur && cur.host ? { set: { 'host.owner': mine }, del: [] } : undefined));
  }
  const now = Date.now();
  await store.transact('mine', tag, (cur) => {
    const s = { ...((cur && cur.s) || {}) };
    s[doc.id] = { title: doc.shop, at: now };
    const all = Object.keys(s).sort((a, b) => (Number(s[b].at) || 0) - (Number(s[a].at) || 0));
    for (const id of all.slice(L.kept)) delete s[id];
    return { owner: tag, s, updatedAt: now };
  });
  res.json({ ok: true });
}));

app.delete('/api/mine/:id', identity.requireUser, route('Could not remove it.', async (req, res) => {
  mineTag(req, true);
  const bid = String(req.params.id || '');
  if (!Core.isBookId(bid)) throw httpError(400, 'That is not a book.');
  await forget(req, bid);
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
  // CHIT_DEV_MOUNT=/chit runs it the way the lab host does: mounted under a
  // prefix, with the bare prefix redirected to its slash form.
  const mount = String(process.env.CHIT_DEV_MOUNT || '').replace(/\/+$/, '');
  let server = app;
  if (mount) {
    server = express();
    // Exact match only: Express's non-strict routing would also match the
    // slash form here and redirect it to itself forever.
    server.use((req, res, next) => (req.path === mount ? res.redirect(301, `${mount}/`) : next()));
    server.use(mount, app);
    server.get('/', (_req, res) => res.redirect(302, `${mount}/`));
  }
  server.listen(PORT, () => console.log(`chit listening on ${PORT}${mount ? ` at ${mount}/` : ''}${MEMORY ? ' (memory store)' : ''}`));
}

module.exports = { app, identity, identityStore, store, misses, LIMITS: G.LIMITS };
