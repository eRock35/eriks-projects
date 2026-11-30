// Aisle - count the whole shop in an afternoon: every phone takes a
// section, counts are checked against the books, and what differs is
// counted again. See CLAUDE.md.
//
// What the server does:
//
//   - serves the page (and its service worker, so the count opens with the
//     network off once it has loaded);
//   - holds a COUNT: one versioned document with its name, the sections,
//     the items (a name, maybe a code, the number on the books and a unit
//     cost), the phones that joined and every number counted. The organizer
//     starts it with no account; a browser is recognised by an HttpOnly
//     key, stored only as a hash per count;
//   - takes numbers counted inside a transaction on the current document,
//     with AisleCore's rules: a count that matches the books is done, one
//     that does not needs a second count, two that agree are done;
//   - sends each phone only what it may see (AisleCore.view): a counter is
//     never sent a cost, in a blind count never what the books say nor
//     anyone else's number - and nobody a key hash or another phone's tag;
//   - signed in (free): the organizer may keep a count on their account, so
//     it opens on their other phone - filed under HMACs of the account id,
//     never the id or the email;
//   - the shared account (sign-in) at /api/auth.
//
// NO MODEL IS CALLED ANYWHERE IN AISLE. Every rule is AisleCore's, the same
// on every phone.

const path = require('path');
const express = require('express');

const { store, MEMORY, memoryIdentityStore } = require('./lib/store');
const Core = require('./public/aisle-core');
const G = require('./lib/counts');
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
  // Join codes travel in the address's #fragment, which is never sent
  // anywhere - and nothing here needs a Referer either.
  res.set('Referrer-Policy', 'no-referrer');
  if (/^\/api\/(c|counts|join|mine)(\/|$)/.test(req.path)) res.set('X-Robots-Tag', 'noindex, nofollow');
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
 * The shared account (keeping a count across the organizer's phones
 * needs it; nothing else does)
 * ------------------------------------------------------------------ */

const identityStore = MEMORY ? memoryIdentityStore() : require('./lib/identity-store').store;
const SECRET = () => process.env.IDENTITY_SESSION_SECRET || (MEMORY ? 'local-dev-secret' : '');
const identity = identityLib.create({
  store: identityStore,
  secret: SECRET,
  app: 'aisle',
  baseDomain: process.env.PASSKEY_RP_ID || '',
  rpName: 'Aisle',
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
 * Limits, per address or browser, in memory (per instance: they slow a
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
const newCounts = lim(L.countsPerIp, L.countsWindowMs);
const newJoins = lim(L.joinsPerIp, L.joinsWindowMs);
const ipWrites = lim(L.writesPerIp, L.writesWindowMs);
const memberWrites = lim(L.writesPerMember, L.writesMemberWindowMs);

// A wrong code or id counts once per DISTINCT value: a phone left open on a
// count that was deleted asks for the same dead id, and that is not guessing.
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
  if (misses.blocked(ipKey(req))) throw httpError(429, 'Too many wrong codes from here. Try again in a few minutes.');
}
function countWrite(req) {
  if (!ipWrites.hit(ipKey(req))) throw httpError(429, 'That’s a lot from here. Wait a minute and try again.');
}
function writeGate(doc, who) {
  if (!memberWrites.hit(`${doc.id}:${who.tag}`)) throw httpError(429, 'That’s a lot of taps. Wait a few minutes and try again.');
}

/* ------------------------------------------------------------------ *
 * Who is asking: this browser's key (an HttpOnly cookie, 22 characters,
 * stored only as sha256(key + count id)) - or, signed in, the seat an
 * organizer kept on their account.
 * ------------------------------------------------------------------ */

const KEY_COOKIE = 'aisle_k';
function readKey(req) {
  const m = /(?:^|;\s*)aisle_k=([A-Za-z0-9_-]{22})(?:;|$)/.exec(req.headers.cookie || '');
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

/** {role: 'host', tag, name} | {role: 'member', tag, name} | null */
function whoIs(req, doc) {
  const key = readKey(req);
  const tag = key ? G.tagOf(key, doc.id) : '';
  if (G.isHost(doc, key, seatOf(req, doc.id))) return { role: 'host', tag: doc.host.keyHash, name: doc.host.name };
  const m = tag && Core.own(doc.members, tag) ? doc.members[tag] : null;
  return m ? { role: 'member', tag, name: m.name } : null;
}

// Unknown, expired and never-yours all read the same, word for word, so
// nobody learns whether a count id is real.
const GONE = 'This count isn’t here any more. It may have been deleted, or it closed a month after its last change.';
const NO_CODE = 'No count has that code. Check it with whoever is running it.';

/** The count, if the id names a live one. One past its keep-by day is
 *  deleted by the read that finds it (there is no timer). */
async function loadCount(req) {
  checkMisses(req);
  const gid = String(req.params.id || '');
  const doc = Core.isGid(gid) ? await store.get('counts', gid) : null;
  if (!doc) { misses.add(ipKey(req), `g:${gid.slice(0, 20)}`); throw httpError(404, GONE, { code: 'gone' }); }
  if (Core.expired(doc, Date.now())) { await store.remove('counts', doc.id); throw httpError(404, GONE, { code: 'gone' }); }
  return doc;
}
/** The count and who is asking - a stranger gets the same 404 a count that
 *  does not exist gets. */
async function memberCount(req, role) {
  const doc = await loadCount(req);
  const who = whoIs(req, doc);
  if (!who) throw httpError(404, GONE, { code: 'gone' });
  if (role === 'host' && who.role !== 'host') throw httpError(403, Core.HOST_ONLY, { code: 'not-organizer' });
  return { doc, who };
}
/** One change to a count, decided on the CURRENT document inside a
 *  transaction (two phones counting at once both read what is true). */
async function change(doc, req, decide) {
  // The store's own answer differs by backend (Firestore hands back the
  // document as it was), so what was written is worked out here.
  let fresh = null;
  await store.transactKeys('counts', doc.id, (cur) => {
    if (!cur) throw httpError(404, GONE, { code: 'gone' });
    cur = { ...cur, id: doc.id };
    const who = whoIs(req, cur);
    if (!who) throw httpError(404, GONE, { code: 'gone' });
    const now = Date.now();
    const c = decide(cur, who, now);
    if (!c || (!Object.keys(c.set || {}).length && !(c.del || []).length)) { fresh = cur; return undefined; }
    const write = { set: { ...c.set, ...G.touch(cur, now) }, del: c.del || [] };
    fresh = Core.patch(cur, write);
    return write;
  });
  return { doc: fresh, who: whoIs(req, fresh) };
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
 * A count: no account
 * ------------------------------------------------------------------ */

async function freshCode() {
  for (let i = 0; i < 8; i++) {
    const c = G.newCode();
    if (!(await store.list('counts', { where: [['code', '==', c]], limit: 1 })).length) return c;
  }
  throw httpError(503, 'Could not make a code. Try again.');
}

/** Start a count: the organizer's first name, its name, whether it is
 *  blind and, if pasted, the stock list (read like any other; one refused
 *  line refuses the lot). */
app.post('/api/counts', route('Could not start the count.', async (req, res) => {
  countWrite(req);
  const ip = ipKey(req);
  if (newCounts.blocked(ip)) throw httpError(429, `That’s ${L.countsPerIp} counts from here this hour. Try again later.`);
  const b = req.body || {};
  const name = Core.cleanName(b.name);
  if (!name) throw httpError(400, 'Type your first name, so the counters know who is running it.');
  const g = Core.cleanCount(b);
  const now = Date.now();
  const stamp = new Date(now).toISOString();
  const gid = G.newGid();
  let doc = { id: gid, code: '', ...g, v: 1, closed: 0, host: { name }, members: {}, secs: {}, items: {}, cn: {}, createdAt: stamp, updatedAt: stamp };
  if (typeof b.text === 'string' && b.text.trim()) doc = Core.patch(doc, Core.act(doc, { t: 'additems', text: b.text }, { now, rand: G.rand }));
  // Only now - everything typed was accepted - is this browser given a key.
  doc.code = await freshCode();
  doc.host.keyHash = G.tagOf(mintKey(req, res), gid);
  const { id: _id, ...body } = doc;
  await store.transact('counts', gid, (cur) => { if (cur) throw httpError(409, 'Try again.'); return body; });
  newCounts.hit(ip);
  res.set('Cache-Control', 'no-store');
  res.json({ id: gid, g: Core.view(doc, { role: 'host', tag: doc.host.keyHash, name }) });
}));

async function byCode(req) {
  checkMisses(req);
  const code = Core.normalizeCode(req.params.code);
  const rows = Core.isCode(code) ? await store.list('counts', { where: [['code', '==', code]], limit: 1 }) : [];
  const doc = rows[0];
  if (!doc) { misses.add(ipKey(req), `j:${code}`); throw httpError(404, NO_CODE); }
  if (Core.expired(doc, Date.now())) { await store.remove('counts', doc.id); throw httpError(404, NO_CODE); }
  return doc;
}

/** What a code opens before joining: the count's name, who runs it and
 *  how big it is - no items, no numbers. */
app.get('/api/join/:code', route('Could not look that up.', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const doc = await byCode(req);
  const who = whoIs(req, doc);
  res.json({ title: doc.title, items: Core.itemIds(doc).length, sections: Core.secIds(doc).length, closed: Boolean(doc.closed), host: doc.host.name, already: who ? doc.id : null });
}));

/** Join: a first name, and nothing else. */
app.post('/api/join/:code', route('Could not join.', async (req, res) => {
  countWrite(req);
  const ip = ipKey(req);
  const doc = await byCode(req);
  if (whoIs(req, doc)) return res.json({ id: doc.id, isNew: false });
  const name = Core.cleanName((req.body || {}).name);
  if (!name) throw httpError(400, 'Type your first name - it goes beside what you count.');
  if (newJoins.blocked(ip)) throw httpError(429, 'Too many new phones from here. Try again later.');
  const FULL = `This count has ${Core.LIMITS.members} phones in it - that’s the most one can have.`;
  if (Object.keys(doc.members || {}).length >= Core.LIMITS.members) throw httpError(409, FULL);
  const tag = G.tagOf(mintKey(req, res), doc.id);
  let made = false;
  await store.transactKeys('counts', doc.id, (cur) => {
    if (!cur) throw httpError(404, NO_CODE);
    if (Core.own(cur.members, tag)) return undefined;
    if (Object.keys(cur.members || {}).length >= Core.LIMITS.members) throw httpError(409, FULL);
    made = true;
    const now = Date.now();
    return { set: { [`members.${tag}`]: { name, ts: now }, ...G.touch(cur, now) }, del: [] };
  });
  if (made) newJoins.hit(ip);
  res.json({ id: doc.id, isNew: made });
}));

/** Read: `?since=<t>` answers {same: true} when nothing has moved. */
app.get('/api/c/:id', route('Could not load the count.', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const { doc, who } = await memberCount(req);
  if (typeof req.query.since === 'string' && req.query.since === `v${doc.v || 0}`) return res.json({ same: true, t: req.query.since });
  res.json({ g: Core.view(doc, who) });
}));

/** Numbers counted: `{counts: [{i, q, again?, n?}]}` - one tap, or
 *  everything a phone saved up with no signal. All of them are decided, in
 *  order, on the current document in ONE write. One that is refused (the
 *  item was settled meanwhile) does not stop the rest: it comes back in
 *  `refused` with its reason. */
app.post('/api/c/:id/count', route('Could not save that count.', async (req, res) => {
  countWrite(req);
  const { doc, who } = await memberCount(req);
  writeGate(doc, who);
  const list = (req.body || {}).counts;
  if (!Array.isArray(list) || !list.length) throw httpError(400, 'Nothing to save.');
  if (list.length > Core.LIMITS.batch) throw httpError(400, `That is more than ${Core.LIMITS.batch} counts at once.`);
  let refused = [];
  const out = await change(doc, req, (cur, w, now) => {
    refused = [];
    let work = cur; const set = {}; const del = [];
    list.forEach((c, n) => {
      try {
        const ch = Core.count(work, c, w, { now: now + n });
        if (!ch) return;
        work = Core.patch(work, ch);
        // A whole-key write replaces any dotted write under it made earlier in this batch.
        for (const k of Object.keys(ch.set)) { for (const old of Object.keys(set)) if (old.startsWith(`${k}.`)) delete set[old]; set[k] = ch.set[k]; }
      } catch (err) {
        if (!err || !err.expose) throw err;
        refused.push({ i: Core.isId(c && c.i) ? c.i : '', error: err.message, code: err.code || '' });
      }
    });
    // Dotted writes under a key written whole in this batch are folded into it.
    for (const k of Object.keys(set)) {
      const m = /^(cn\.[a-z0-9]+)\.b$/.exec(k);
      if (m && set[m[1]]) { set[m[1]] = { ...set[m[1]], b: set[k] }; delete set[k]; }
    }
    return { set, del };
  });
  if (refused.length === list.length && list.length === 1) throw httpError(refused[0].code === 'closed' || refused[0].code === 'done' ? 409 : 400, refused[0].error, { code: refused[0].code || undefined });
  res.set('Cache-Control', 'no-store');
  res.json({ g: Core.view(out.doc, out.who), refused });
}));

/** What anyone in the count does for themselves: take a section, give it
 *  back, add something that was not on the list. */
app.post('/api/c/:id/me', route('Could not save that.', async (req, res) => {
  countWrite(req);
  const { doc, who } = await memberCount(req);
  writeGate(doc, who);
  const action = (req.body || {}).action;
  const out = await change(doc, req, (cur, w, now) => Core.me(cur, action, w, { now, rand: G.rand }));
  res.set('Cache-Control', 'no-store');
  res.json({ g: Core.view(out.doc, out.who) });
}));

/** Every change the organizer makes: the details, the list, sections, an
 *  item settled or reopened, the count closed, a phone removed. One door
 *  (AisleCore.act). */
app.post('/api/c/:id/act', route('Could not save that.', async (req, res) => {
  countWrite(req);
  const { doc, who } = await memberCount(req, 'host');
  writeGate(doc, who);
  const action = (req.body || {}).action;
  const out = await change(doc, req, (cur, w, now) => {
    if (w.role !== 'host') throw httpError(403, Core.HOST_ONLY, { code: 'not-organizer' });
    return Core.act(cur, action, { now, rand: G.rand });
  });
  res.set('Cache-Control', 'no-store');
  res.json({ g: Core.view(out.doc, out.who) });
}));

/** Leave (anyone but the organizer). What they counted stays, under their
 *  first name; a section they had is free again. */
app.delete('/api/c/:id/me', route('Could not do that.', async (req, res) => {
  countWrite(req);
  const { doc, who } = await memberCount(req);
  if (who.role === 'host') throw httpError(409, 'You’re the organizer - delete the count instead.');
  await store.transactKeys('counts', doc.id, (cur) => {
    if (!cur || !Core.own(cur.members, who.tag)) return undefined;
    const del = [`members.${who.tag}`];
    for (const sid of Core.secIds(cur)) if (cur.secs[sid].who === who.tag) del.push(`secs.${sid}.who`, `secs.${sid}.whoName`);
    return { set: G.touch(cur, Date.now()), del };
  });
  res.json({ ok: true });
}));

/** Delete the count now (the organizer). */
app.delete('/api/c/:id', route('Could not delete the count.', async (req, res) => {
  countWrite(req);
  const { doc } = await memberCount(req, 'host');
  await store.remove('counts', doc.id);
  await forget(req, doc.id);
  res.json({ ok: true });
}));

/* ------------------------------------------------------------------ *
 * Signed in, free: the organizer keeps a count on the account
 *
 *   counts/<id>.host.owner = HMAC(account id + count id)
 *   mine/<tag> = {s: {<count id>: {title, at}}}
 *
 * The tag is an HMAC of the account id under a key derived from the
 * session secret - never the id or the email.
 * ------------------------------------------------------------------ */

const keepWrites = lim(60, 10 * 60 * 1000);
function mineTag(req, write) {
  if (!SECRET()) throw httpError(503, 'Keeping counts on an account isn’t available right now. This phone still has them.');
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

app.get('/api/mine', identity.requireUser, route('Could not load your counts.', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const doc = await store.get('mine', mineTag(req, false));
  const s = (doc && doc.s) || {};
  res.json({ list: Object.keys(s).filter(Core.isGid).map((id) => ({ id, title: Core.line(s[id].title, Core.LIMITS.title), role: 'host', at: Number(s[id].at) || 0 })).sort((a, b) => b.at - a.at) });
}));

app.post('/api/c/:id/keep', identity.requireUser, route('Could not keep it on your account. This phone still has it.', async (req, res) => {
  const tag = mineTag(req, true);
  const { doc } = await memberCount(req, 'host');
  const seat = seatOf(req, doc.id);
  if (!G.same(doc.host.owner, seat)) {
    // No `v` bump: nothing anyone is shown changed.
    await store.transactKeys('counts', doc.id, (cur) => (cur && cur.host ? { set: { 'host.owner': seat }, del: [] } : undefined));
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
  if (!Core.isGid(gid)) throw httpError(400, 'That is not a count.');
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
  // AISLE_DEV_MOUNT=/aisle runs it the way the lab host does: mounted
  // under a prefix, with the bare prefix redirected to its slash form.
  const mount = String(process.env.AISLE_DEV_MOUNT || '').replace(/\/+$/, '');
  let server = app;
  if (mount) {
    server = express();
    // Exact match only: Express's non-strict routing would also match the
    // slash form here and redirect it to itself forever.
    server.use((req, res, next) => (req.path === mount ? res.redirect(301, `${mount}/`) : next()));
    server.use(mount, app);
    server.get('/', (_req, res) => res.redirect(302, `${mount}/`));
  }
  server.listen(PORT, () => console.log(`aisle listening on ${PORT}${mount ? ` at ${mount}/` : ''}${MEMORY ? ' (memory store)' : ''}`));
}

module.exports = { app, identity, identityStore, store, misses, LIMITS: G.LIMITS };
