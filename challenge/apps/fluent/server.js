// Fluent - an AI learning app: paths of short lessons with a check at the
// end of each, quizzes, spaced flashcards, longer articles, a "What's new"
// feed, a glossary and hands-on exercises. See CLAUDE.md.
//
// What the server does:
//
//   - serves the page and its content (public/content/*: lessons, articles,
//     glossary and the rest as data files, the code snippets as text files);
//   - mounts the shared account at /api/auth;
//   - signed in (free, optional): keeps ONE document of progress per account
//     so it follows the learner to another device - filed under an HMAC of
//     the account id, never the id or the email. The page merges it with
//     what the device holds (FluentCore.merge: nothing done is ever lost).
//
// Everything else works with no account: progress lives on the device.
//
// NO MODEL IS CALLED ANYWHERE IN FLUENT. Every lesson, question and model
// answer is written out in public/content.

const crypto = require('crypto');
const path = require('path');
const express = require('express');

const { store, MEMORY, memoryIdentityStore } = require('./lib/store');
const Core = require('./public/fluent-core');
const identityLib = require('./lib/identity');

const PORT = process.env.PORT || 8080;
const clock = { now: () => Date.now() };
const LIMITS = { bodyBytes: '256kb', savesPerUser: 120, savesWindowMs: 10 * 60 * 1000 };

const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use((req, res, next) => {
  // No inline script anywhere: every app in the lab shares one origin, so
  // one app's injection must not run script as the others.
  res.set('Content-Security-Policy', "script-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'self' https://strongtechnicalconsulting.com https://www.strongtechnicalconsulting.com");
  res.set('X-Content-Type-Options', 'nosniff');
  res.set('Referrer-Policy', 'no-referrer');
  if (req.path.startsWith('/api/')) res.set('X-Robots-Tag', 'noindex, nofollow');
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
app.use(express.json({ limit: LIMITS.bodyBytes }));

/* ------------------------------------------------------------------ *
 * The shared account (only for progress on a second device)
 * ------------------------------------------------------------------ */

const identityStore = MEMORY ? memoryIdentityStore() : require('./lib/identity-store').store;
const SECRET = () => process.env.IDENTITY_SESSION_SECRET || (MEMORY ? 'local-dev-secret' : '');
const identity = identityLib.create({
  store: identityStore,
  secret: SECRET,
  app: 'fluent',
  baseDomain: process.env.PASSKEY_RP_ID || '',
  rpName: 'Fluent',
  mountPath: '/api/auth',
});
identity.mount(app);

function httpError(status, message) { return Object.assign(new Error(message), { status, expose: true }); }
function fail(res, err, fallback = 'Something went wrong.') {
  const mine = Boolean(err && err.expose && err.status);
  if (!mine) console.error(err && err.stack ? err.stack.split('\n').slice(0, 4).join('\n').replace(/\{.*$/gm, '') : 'error');
  res.status(mine ? err.status : 500).json({ error: mine ? err.message : fallback });
}
const route = (fallback, fn) => async (req, res) => { try { await fn(req, res); } catch (err) { fail(res, err, fallback); } };

/** Where an account's progress is filed: an HMAC of the account id under a
 *  key derived from the session secret - never the id or the email. */
function ownerTag(uid) {
  const secret = SECRET();
  if (!secret) throw httpError(503, 'Keeping progress on an account isn’t available right now. This device still has it.');
  const key = crypto.createHmac('sha256', secret).update('fluent owner v1').digest();
  return crypto.createHmac('sha256', key).update(String(uid)).digest('base64url').slice(0, 27);
}
const saves = identityLib.createLimiter({ max: LIMITS.savesPerUser, windowMs: LIMITS.savesWindowMs });

app.get(['/api/health', '/healthz'], (_req, res) => res.json({ ok: true, store: store.kind }));

app.get('/api/me', (req, res) => {
  res.set('Cache-Control', 'no-store');
  if (!req.user) return res.json({ signedIn: false });
  res.json({ signedIn: true, email: req.user.email, sync: Boolean(SECRET()) });
});

/** The account's copy of the learner's progress (blank if there is none). */
app.get('/api/progress', identity.requireUser, route('Could not load your progress.', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const doc = await store.get('progress', ownerTag(req.user.id));
  res.json({ progress: Core.clean(doc && doc.p) });
}));

/** Save: what the page sends is MERGED into what the account holds, inside
 *  a transaction, so two devices saving at once both keep what they did and
 *  an old copy can never undo newer work. Answers the merged result. */
app.put('/api/progress', identity.requireUser, route('Could not save your progress. This device still has it.', async (req, res) => {
  const tag = ownerTag(req.user.id);
  if (!saves.hit(req.user.id)) throw httpError(429, 'That’s a lot of saving. Wait a few minutes; this device still has your progress.');
  const body = req.body || {};
  if (!body.progress || typeof body.progress !== 'object' || Array.isArray(body.progress)) throw httpError(400, 'Send your progress.');
  let merged = null;
  await store.transact('progress', tag, (cur) => {
    merged = Core.merge(cur && cur.p, body.progress);
    if (cur && Core.same(cur.p, merged)) return undefined;
    return { p: merged, updatedAt: new Date(clock.now()).toISOString() };
  });
  res.set('Cache-Control', 'no-store');
  res.json({ progress: merged });
}));

/** Forget the account's copy (the device keeps its own until it is reset). */
app.delete('/api/progress', identity.requireUser, route('Could not delete it.', async (req, res) => {
  await store.remove('progress', ownerTag(req.user.id));
  res.json({ ok: true });
}));

/* ------------------------------------------------------------------ *
 * The page
 * ------------------------------------------------------------------ */

const INDEX = path.join(__dirname, 'public', 'index.html');
app.use(express.static(path.join(__dirname, 'public'), {
  maxAge: '5m',
  // The snippets are code shown as text: say so, whatever their names end in.
  setHeaders(res, file) { if (/[\\/]snippets[\\/]/.test(file)) res.set('Content-Type', 'text/plain; charset=utf-8'); },
}));
app.get('*', (req, res, next) => {
  if (req.path.startsWith('/api/') || req.path.startsWith('/content/')) return next();
  res.sendFile(INDEX);
});
app.use('/content', (_req, res) => res.status(404).type('text/plain').send('Not found.'));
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
  // FLUENT_DEV_MOUNT=/fluent runs it the way the lab host does: mounted
  // under a prefix, with the bare prefix redirected to its slash form.
  const mount = String(process.env.FLUENT_DEV_MOUNT || '').replace(/\/+$/, '');
  let server = app;
  if (mount) {
    server = express();
    server.use((req, res, next) => (req.path === mount ? res.redirect(301, `${mount}/`) : next()));
    server.use(mount, app);
    server.get('/', (_req, res) => res.redirect(302, `${mount}/`));
  }
  server.listen(PORT, () => console.log(`fluent listening on ${PORT}${mount ? ` at ${mount}/` : ''}${MEMORY ? ' (memory store)' : ''}`));
}

module.exports = { app, identity, identityStore, store, clock, LIMITS, ownerTag };
