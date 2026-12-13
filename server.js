// Erik's site: the landing page, the writing, and the newsletter.
//
// Why this exists as a Cloud Run service rather than a bucket: GCS static
// website hosting cannot do HTTPS on a custom domain at all — not a missing
// setting, the capability isn't there — which is why the root domain used to
// read "Not Secure". Cloud Run gets a free Google-managed certificate through
// a domain mapping.
//
// It must still scale to zero. A static page plus an occasional newsletter on
// Cloud Run with min-instances 0 sits inside the free tier, whereas an HTTPS
// load balancer would have been a standing ~$18-25/month. Do not add a
// min-instance count, a warmup, or anything else that keeps an instance alive.

const crypto = require('crypto');
const express = require('express');
const compression = require('compression');
const path = require('path');

const { store } = require('./lib/store');
const tokens = require('./lib/tokens');
const markdown = require('./lib/markdown');
const email = require('./lib/email');
const ai = require('./lib/ai');
const view = require('./lib/render');
const passkeys = require('./lib/passkeys');
const sitepass = require('./shared/sitepass');
const identityLib = require('./shared/identity');
const insights = require('./lib/insights');
const notify = require('./lib/notify');
const uptime = require('./lib/uptime');
const digest = require('./lib/digest');
const reset = require('./shared/reset');
const identityStore = require('./lib/identity-store');
const analytics = require('./shared/analytics');
const views = require('./lib/views');
const activity = require('./lib/activity');
const inbox = require('./lib/inbox');
const kits = require('./lib/kits');
const kitPages = require('./lib/kits-pages');

const PORT = process.env.PORT || 8080;
const SITE_DIR = path.join(__dirname, 'site');
const SESSION_COOKIE = 'esadmin';
// Shared with the other apps' cron routes: a scheduler job config is readable
// by anyone with project access, so it is deliberately NOT the admin password.
const CRON_SECRET = process.env.CRON_SECRET || '';
const SESSION_DAYS = 30;
const CONFIRM_TTL_SECONDS = 14 * 24 * 60 * 60;
// One send call will not try to mail more than this. A big list is finished by
// pressing send again; every recipient is recorded, so nobody is mailed twice.
const MAX_SEND_PER_RUN = Number(process.env.MAX_SEND_PER_RUN || 500);

// The hosts this one service answers for. BASE_DOMAIN is the apex, and the
// apex is the canonical address of everything on it - www. redirects there
// (see canonicalHost below). ACCOUNT_HOST is a domain mapping onto this same
// service; see the account routes further down.
const BASE_DOMAIN = String(process.env.PASSKEY_RP_ID || 'strongtechnicalconsulting.com').toLowerCase();
const ACCOUNT_HOST = String(process.env.ACCOUNT_HOST || 'acct.strongtechnicalconsulting.com').toLowerCase();
const WWW_HOST = `www.${BASE_DOMAIN}`;
const CANONICAL_ORIGIN = `https://${BASE_DOMAIN}`;

// Every absolute link this service writes is built from SITE_ORIGIN: the
// canonical and og:url tags and the feed (lib/render.js, which reads it at
// call time), subscribe-confirm and unsubscribe links, and password-reset
// links. Production set it to the www host back when www was the address.
// Now that www redirects, a www link costs every reader a hop and tells search
// engines the canonical URL is one that 301s - so the www origin, or no value
// at all, is read as the apex. Anything else (a staging host, localhost) is
// taken as meant. Written back to the environment because lib/render.js and
// lib/notify.js read it from there.
const SITE_ORIGIN = (() => {
  const configured = String(process.env.SITE_ORIGIN || '').trim().replace(/\/+$/, '');
  let host = '';
  try { host = configured ? new URL(configured).hostname.toLowerCase() : ''; } catch (e) { host = ''; }
  return !configured || host === WWW_HOST ? CANONICAL_ORIGIN : configured;
})();
process.env.SITE_ORIGIN = SITE_ORIGIN;

const app = express();
// One hop: Cloud Run's front end, which APPENDS the address it saw to
// X-Forwarded-For. `true` trusted every hop, so req.ip was the leftmost entry
// - whatever the client chose to write - which walked straight past the
// per-IP limits (newsletter signups, the inbox's bad-token count, sign-in)
// and let anyone put any address in the audit log (2026-09-27).
app.set('trust proxy', 1);

// Two headers on every response (2026-09-27). nosniff stops a browser
// guessing a script or a page out of something served as another type.
// frame-ancestors 'self' stops another site framing the admin, account and
// reset pages to click on them; the landing frames the apps, never the other
// way round, so nothing legitimate is lost. Routes that set their own, like
// /admin/inbox's stricter policy, replace this one.
app.use((req, res, next) => {
  res.set('X-Content-Type-Options', 'nosniff');
  res.set('Content-Security-Policy', "frame-ancestors 'self'");
  next();
});

// Express does not parse cookies, and the shared passkey module reads its
// signed challenge from req.cookies (pk_reg, pk_who, pk_auth). Without this
// every Face ID enrolment and sign-in on the apex and acct. failed with
// "That took too long" however fast it was (found 2026-09-27). The same
// ten lines Friction and DataViz use; lib/tokens reads its own admin cookie
// from the header and is unaffected.
app.use((req, _res, next) => {
  if (req.cookies) return next();
  req.cookies = {};
  for (const part of (req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i <= 0) continue;
    try { req.cookies[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim()); } catch (e) { /* skip a malformed one */ }
  }
  next();
});

// gzip or brotli for text (HTML, CSS, JS, JSON, SVG, XML); images are already
// compressed and are left alone by the default filter. Two exclusions on top
// of it:
// - text/event-stream. Nothing here streams today, but a compressor holds
//   bytes back until it has a block worth emitting, which is exactly wrong for
//   a stream whose point is to arrive as it is written. The same goes for a
//   whitespace heartbeat like trip-planner's streamedJson: a route like that
//   must set `Cache-Control: no-transform` (which the middleware honours) or
//   call res.flush() after each write.
// - 206 partial content. A byte range of the uncompressed file, then
//   compressed, is not the range the client asked for.
// Express's static ETags are weak (W/"..."), which is what makes one ETag
// correct for both the compressed and the plain body.
app.use(compression({
  filter(req, res) {
    if (res.statusCode === 206) return false;
    if (/^text\/event-stream/i.test(String(res.getHeader('Content-Type') || ''))) return false;
    return compression.filter(req, res);
  },
}));

/* ------------------------------------------------------------------ *
 * One canonical host
 * ------------------------------------------------------------------ */

// This service answers on the apex and on www. Two addresses for every page
// splits links and search ranking between them and makes the canonical tag a
// guess, so the apex is THE address and a GET on www is sent there with a 301.
//
// Deliberately NOT redirected on www:
// - /api/*. Every app's view beacon POSTs to https://www.<domain>/api/beacon
//   (shared/beacon.js, synced into each app's repo), and pages fetch
//   /api/stats/public cross-origin. A CORS preflight that gets a redirect
//   fails outright, and so would the count.
// - Anything but GET and HEAD. A 301 turns a POST into a GET in every browser,
//   which would drop a subscribe form, or a one-click unsubscribe from an
//   email that still carries a www link, on the floor.
// - /healthz, only so it behaves the same locally and in CI. In production
//   Cloud Run's edge answers it before the container (see /api/health below);
//   the probe that reaches the app is /api/health, covered by /api/*.
// - /robots.txt. It is per host by definition (RFC 9309), and answering it
//   directly means a crawler that will not follow a redirect for it still
//   reads the rules, rather than treating "unreachable" as "allow all".
// - /.well-known/*. Per host by definition (RFC 8615) - and if a certificate
//   challenge for the www mapping ever reached the container, bouncing it to
//   another host would fail the renewal.
//
// Only the www host. The account host, the *.run.app URL, localhost and the
// tests are served exactly as before. The target is a fixed origin plus the
// request's own path, so a path like //elsewhere.example cannot turn this into
// an open redirect - but only an origin-form target (one starting with "/")
// is a path. Node also accepts absolute-form (`GET http://evil.com/y`, or
// `GET munity://x/y`, which glued onto the origin reads as the host
// strongtechnicalconsulting.community), so anything else is left alone rather
// than redirected. Keep the concatenation: new URL(originalUrl, origin) would
// resolve //elsewhere.example off-host. A day of cache rather than none:
// browsers otherwise keep a 301 for good, which would make a mistake here one
// nobody could take back.
const NOT_REDIRECTED = /^\/(?:api(?:\/|$)|healthz\/?$|robots\.txt$|\.well-known\/)/i;
app.use(function canonicalHost(req, res, next) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return next();
  if (String(req.hostname || '').toLowerCase() !== WWW_HOST) return next();
  if (!String(req.originalUrl || '').startsWith('/')) return next();
  if (NOT_REDIRECTED.test(req.path)) return next();
  res.set('Cache-Control', 'public, max-age=86400');
  return res.redirect(301, CANONICAL_ORIGIN + req.originalUrl);
});

// Lab Kits (2026-11-24): the licence service's Stripe webhook. It reads the
// RAW body - the signature is over the bytes - so it is mounted here, above
// the JSON parser, exactly as DataViz mounts its own. See lib/kits.js.
const kitService = kits.make({ store, sendMail: (msg) => email.sendAccount(msg) });
kits.mountWebhook(app, express, kitService);

// The ideas inbox reads its own body, capped at 128 KB and only AFTER its
// token or session has been checked (see "Ideas inbox" below), so a stranger
// cannot make this service read a megabyte by knocking on it.
const INBOX_API = /^\/api\/inbox(?:\/|$)/;
const jsonBody = express.json({ limit: '1mb' });
const formBody = express.urlencoded({ extended: false });
app.use((req, res, next) => (INBOX_API.test(req.path) ? next() : jsonBody(req, res, next)));
app.use((req, res, next) => (INBOX_API.test(req.path) ? next() : formBody(req, res, next)));

// Analytics. The public site only - the admin pages are one person, and
// their paths describe this site's own private structure. Serves an inert
// file unless GA_MEASUREMENT_ID is set on the service.
analytics.mount(app, 'landing');

app.get('/healthz', (req, res) => res.status(200).send('ok'));
// Cloud Run's edge swallows /healthz: in production it returns a 404 with no
// Server header, on the run.app URL and the custom domain alike, while every
// other path - including ones the app does not define - reaches the app. It
// works locally, which is why it went unnoticed: CI and boot checks were
// testing a route no external monitor could ever reach. /api/health is the
// same handler on a path the edge leaves alone.
app.get('/api/health', (req, res) => res.status(200).send('ok'));

// The iPhone apps' association file (mobile/README.md), for the apex itself.
// The apex is the shared account's passkey relying party (PASSKEY_RP_ID), so
// Face ID sign-in inside an app's web view works only if this host names the
// app here under webcredentials. All five apps are listed. No applinks: the
// landing opens in the browser; each app's own host links to its app.
//
// Apple fetches it with no cookie and follows no redirect: /.well-known/ is
// already exempt from the www -> apex 301 above, and this answers before any
// gate. The Team ID is read from APPLE_TEAM_ID on each request and is never
// written in this public repo. Unset or malformed, the file does not exist
// (404), so nothing wrong is ever published.
const IOS_BUNDLE_IDS = ['trip', 'hopscotch', 'flight', 'insidejoke', 'football'].map((a) => `com.strongtechnicalconsulting.${a}`);
app.get('/.well-known/apple-app-site-association', (req, res) => {
  const team = String(process.env.APPLE_TEAM_ID || '').trim();
  if (!/^[A-Z0-9]{10}$/.test(team)) return res.status(404).json({ error: 'Not found.' });
  res.set('Cache-Control', 'public, max-age=3600');
  res.json({ webcredentials: { apps: IOS_BUNDLE_IDS.map((b) => `${team}.${b}`) } });
});

// The landing page's "iPhone apps" list (shared/get-app.js, list mode). Each
// link is a TestFlight public link from a Cloud Run setting, unset until
// Apple approves that app's build for external testing; anything that is not
// exactly such a link is left out, so a typo can never put a stray URL on the
// page. Nothing is shown at all until one is set.
const TESTFLIGHT_LINK = /^https:\/\/testflight\.apple\.com\/join\/[A-Za-z0-9]{4,20}$/;
const IPHONE_APPS = [
  { env: 'TESTFLIGHT_URL_TRIP', name: 'Trip Planner', blurb: 'Plan, share and live a trip in one place.' },
  { env: 'TESTFLIGHT_URL_HOPSCOTCH', name: 'Hopscotch', blurb: 'Your craft beer passport and brewery crawls.' },
  { env: 'TESTFLIGHT_URL_FLIGHT', name: 'Flight', blurb: 'Blind tastings and beer games for your crew.' },
  { env: 'TESTFLIGHT_URL_INSIDEJOKE', name: 'Inside Joke', blurb: 'Trivia made from your own photos and group chat.' },
  { env: 'TESTFLIGHT_URL_FOOTBALL', name: 'Football', blurb: 'The college football board, live scores and your slip.' },
];
app.get('/ios-apps.json', (_req, res) => {
  const apps = IPHONE_APPS
    .map((a) => ({ name: a.name, blurb: a.blurb, url: String(process.env[a.env] || '').trim() }))
    .filter((a) => TESTFLIGHT_LINK.test(a.url));
  res.set('Cache-Control', 'public, max-age=300');
  res.json({ apps });
});

// Lab Kits: the licence check the installer calls, the downloads, and the
// kit pages (hidden: noindex, linked from nowhere, no buy button without a
// Payment Link in the environment). All of it is in lib/kits.js.
kits.mountRoutes(app, kitService, kitPages);

/* ------------------------------------------------------------------ *
 * Admin session
 * ------------------------------------------------------------------ */

function adminPassword() {
  return process.env.ADMIN_PASSWORD || '';
}

// `via` records HOW the session was proved. A password-proved session must
// not be enough to replace the password - a stolen cookie would take the
// account permanently. A Face ID one is at least as strong as the password it
// is replacing, which is what makes "I forgot it" recoverable here without an
// email sender.
function issueAdminSession(res, via = 'password') {
  tokens.setSessionCookie(res, SESSION_COOKIE, `admin|${Date.now()}|${via}`, SESSION_DAYS * 24 * 60 * 60);
}

/** The CURRENT password: the stored one when there is one, the environment
 *  variable otherwise. Async for that reason - see shared/sitepass.js. */
async function adminPasswordOk(supplied) {
  return sitePassword.verify(supplied);
}

function adminSession(req) {
  const value = tokens.readSessionCookie(req, SESSION_COOKIE);
  if (!value) return null;
  // Sessions issued before `via` existed have two fields, not three. They are
  // treated as password-proved, which is the safe reading.
  const [marker, issuedAt, via] = value.split('|');
  if (marker !== 'admin') return null;
  const age = Date.now() - Number(issuedAt || 0);
  if (!(age >= 0 && age < SESSION_DAYS * 24 * 60 * 60 * 1000)) return null;
  return { issuedAt: Number(issuedAt || 0), via: via === 'passkey' ? 'passkey' : 'password' };
}

function isAdmin(req) {
  return !!adminSession(req);
}

// 404 rather than 401 for the admin surface, so its existence is not
// advertised to anyone poking at the site. The login route is the one door.
// Two doors, deliberately. The shared identity account is the new one; the
// original ADMIN_PASSWORD session stays working so a fault in the identity
// service cannot lock Erik out of the surface he would use to diagnose it.
// Retire the old door only once the new one has been used in anger.
// A change made with the admin cookie must come from this site's own pages.
// The cookie is sent by the browser to every subdomain's requests too (the
// lab is "same-site"), so a page elsewhere on the domain could otherwise post
// to /api/posts/:slug/send in Erik's signed-in browser. Browsers say where a
// request came from (Sec-Fetch-Site, Origin); anything not same-origin is
// refused. Requests with neither header (curl, tests, old browsers) pass, as
// they cannot carry someone else's cookie anyway.
function crossSiteWrite(req) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return false;
  const site = req.get('sec-fetch-site');
  if (site && site !== 'same-origin' && site !== 'none') return true;
  const origin = req.get('origin');
  if (!origin) return false;
  try { return new URL(origin).host !== req.get('host'); } catch (e) { return true; }
}

function requireAdmin(req, res, next) {
  if ((isAdmin(req) || isIdentityAdmin(req)) && crossSiteWrite(req)) {
    return res.status(403).json({ error: 'Admin changes must come from this site.' });
  }
  if (isAdmin(req) || isIdentityAdmin(req)) return next();
  if (req.path.startsWith('/api/')) return res.status(404).json({ error: 'Not found.' });
  return res.status(404).send(view.notice({
    title: 'Not found', heading: 'Not found', message: 'There is nothing at this address.',
  }));
}

// Failed admin sign-ins per address: 10 in 15 minutes, then a 429 until the
// window moves (2026-09-27). The 400 ms pause alone still allowed ~200,000
// guesses a day from one machine. Only failures count.
const adminLoginFailures = inbox.createLimiter({ max: 10, windowMs: 15 * 60 * 1000 });

app.post('/api/admin/login', async (req, res) => {
  const supplied = String((req.body && req.body.password) || '');
  if (!adminPassword() && !(await sitePassword.isCustom())) {
    return res.status(503).json({ error: 'Admin access is not configured on this deployment.' });
  }
  if (adminLoginFailures.blocked(req.ip)) {
    res.set('Retry-After', '900');
    return res.status(429).json({ error: 'Too many attempts. Wait a few minutes and try again.' });
  }
  if (!(await adminPasswordOk(supplied))) {
    adminLoginFailures.hit(req.ip);
    // A deliberate pause: this is the only password on the service, and it
    // makes a scripted guessing run expensive without affecting a real login.
    await new Promise((r) => setTimeout(r, 400));
    return res.status(401).json({ error: 'That password did not work.' });
  }
  issueAdminSession(res);
  res.json({ ok: true });
});

// Face ID / Touch ID for the admin. Mounted before the logout route only so
// it sits with the rest of the session handling; order does not matter here.
passkeys.create({
  store,
  tokens,
  rpName: 'Erik Strong',
  userName: 'admin',
  // A session minted by Face ID is marked as such, which is what lets it
  // stand in for a forgotten password below.
  issueSession: (res) => issueAdminSession(res, 'passkey'),
  requireAdmin,
  adminPasswordOk,
}).mount(app);

// The admin password can now be changed without a deploy. ADMIN_PASSWORD
// stays as the bootstrap: it is what works on a fresh deploy, and what still
// works if the stored one is ever cleared.
//
// There is no email sender on this service, so there is no reset link. The
// two doors are the current password and a Face ID session - the same trade
// documented in trip-planner's CLAUDE.md, and the reason enrolling a passkey
// is worth doing before you need it.
const sitePassword = sitepass.create({
  store: {
    get: (collection, id) => store().get(collection, id),
    set: (collection, id, value) => store().set(collection, id, value),
  },
  envPassword: adminPassword,
  canChange: async (req) => {
    const supplied = (req.body || {}).current;
    if (supplied && await sitePassword.verify(supplied)) return true;
    const session = adminSession(req);
    return !!(session && session.via === 'passkey');
  },
});
sitePassword.mount(app, '/api/admin/password');

// The shared account: one email + password + passkey for every app on this
// domain. See shared/identity.js for why santa-rosa-beach-trip is not on it
// and cannot be added by accident.
const ADMIN_EMAIL = String(process.env.ADMIN_EMAIL || '').trim().toLowerCase();
const identity = identityLib.create({
  // The shared identity database, NOT this app's own store - every app has to
  // read the same user records for the account to actually be shared.
  store: identityStore.store,
  secret: () => process.env.IDENTITY_SESSION_SECRET || '',
  app: 'landing',
  baseDomain: process.env.PASSKEY_RP_ID || '',
  rpName: 'Erik Strong',
  // This is the one service with the mail key, so identity sends
  // verification links from here directly; every other app forwards its
  // sends here (POST /api/id/verify/dispatch, signed). Account mail comes
  // From ACCOUNT_MAIL_FROM, never NEWSLETTER_FROM - see lib/email.js.
  sendMail: (msg) => email.sendAccount(msg),
  // Links land on this service's /verify, at the canonical origin.
  verifyOrigin: SITE_ORIGIN,
});
identity.mount(app);
// Price and record every model call this app makes.
ai.useMeter(identity.meter);

/** A shared account that owns the admin surface: the one named by
 *  ADMIN_EMAIL, or any account carrying the owner flag (`admin: true`), the
 *  same flag Football, Trip Planner and the Lab apps read (Erik, 2026-11-25:
 *  "all of mine ... so it stays consistent"). The flag is only ever set by
 *  hand on the identity record; an ordinary signed-in user is not an admin. */
function isIdentityAdmin(req) {
  if (!req.user) return false;
  if (req.user.admin === true) return true;
  return Boolean(ADMIN_EMAIL && req.user.email === ADMIN_EMAIL);
}

app.post('/api/admin/logout', (req, res) => {
  tokens.clearSessionCookie(res, SESSION_COOKIE);
  res.json({ ok: true });
});

// Nothing on this project can read Cloud Run logs, and the container this was
// built from cannot reach Resend or a DNS resolver. So the app asks Resend
// itself and reports the answer: whether the domain is verified, and what the
// last send failure actually said.
app.get('/api/admin/email-check', requireAdmin, async (req, res) => {
  const result = await email.listDomains();
  res.json({
    from: email.from(),
    configured: email.enabled(),
    lastFailure: email.lastFailure(),
    ...result,
  });
});

app.get('/api/admin/me', async (req, res) => {
  const session = adminSession(req);
  const admin = !!session || isIdentityAdmin(req);
  res.json({
    signedIn: !!session,
    // How this session was proved, so the page knows whether to ask for the
    // current password before changing it.
    via: session ? session.via : null,
    password: { custom: await sitePassword.isCustom(), minLength: sitePassword.MIN_LENGTH },
    // The sending address is Erik's, and this route answers anyone: it goes
    // only to the admin (2026-09-27). See "Erik's email address stays out of
    // pages" in CLAUDE.md.
    email: admin ? { enabled: email.enabled(), from: email.from() } : { enabled: email.enabled() },
    ai: { enabled: ai.enabled(), model: ai.MODEL },
    store: store().kind,
  });
});

/* ------------------------------------------------------------------ *
 * Posts
 * ------------------------------------------------------------------ */

function postSummary(p) {
  return {
    slug: p.slug,
    title: p.title,
    subtitle: p.subtitle || '',
    excerpt: p.excerpt || '',
    status: p.status,
    createdAt: p.createdAt,
    updatedAt: p.updatedAt,
    publishedAt: p.publishedAt || null,
    sentAt: p.sentAt || null,
    sentCount: p.sentCount || 0,
    words: String(p.body || '').trim().split(/\s+/).filter(Boolean).length,
  };
}

async function publishedPosts(limit = 0) {
  const db = store();
  const rows = await db.list('posts', {
    where: [['status', '==', 'published']],
    orderBy: 'publishedAt',
    desc: true,
    limit,
  });
  return rows;
}

app.get('/api/posts', requireAdmin, async (req, res) => {
  try {
    const rows = await store().list('posts', { orderBy: 'updatedAt', desc: true });
    res.json(rows.map(postSummary));
  } catch (err) {
    console.error('GET /api/posts', err);
    res.status(500).json({ error: 'Could not load posts.' });
  }
});

app.post('/api/posts', requireAdmin, async (req, res) => {
  try {
    const db = store();
    const title = String((req.body && req.body.title) || '').trim() || 'Untitled';
    let slug = markdown.slugify(req.body && req.body.slug ? req.body.slug : title);
    if (await db.get('posts', slug)) slug = `${slug}-${Date.now().toString(36).slice(-4)}`;
    const now = new Date().toISOString();
    const post = {
      slug,
      title,
      subtitle: String((req.body && req.body.subtitle) || '').trim(),
      body: String((req.body && req.body.body) || ''),
      excerpt: '',
      emailSubject: '',
      status: 'draft',
      createdAt: now,
      updatedAt: now,
      publishedAt: null,
      sentAt: null,
      sentCount: 0,
    };
    post.excerpt = markdown.firstParagraph(post.body);
    await db.set('posts', slug, post);
    res.json(postSummary(post));
  } catch (err) {
    console.error('POST /api/posts', err);
    res.status(500).json({ error: 'Could not create that post.' });
  }
});

app.get('/api/posts/:slug', requireAdmin, async (req, res) => {
  const post = await store().get('posts', req.params.slug);
  if (!post) return res.status(404).json({ error: 'Not found.' });
  res.json(post);
});

app.patch('/api/posts/:slug', requireAdmin, async (req, res) => {
  try {
    const db = store();
    const post = await db.get('posts', req.params.slug);
    if (!post) return res.status(404).json({ error: 'Not found.' });
    const patch = { updatedAt: new Date().toISOString() };
    for (const field of ['title', 'subtitle', 'body', 'excerpt', 'emailSubject']) {
      if (req.body && typeof req.body[field] === 'string') patch[field] = req.body[field];
    }
    if (patch.body !== undefined && !patch.excerpt && !post.excerpt) {
      patch.excerpt = markdown.firstParagraph(patch.body);
    }

    // While a post is still a draft its URL follows the title, so renaming
    // "Untitled" does not leave the post living at /writing/untitled forever.
    // Once published the slug is frozen: a live URL that moves is a broken
    // link in someone's inbox.
    let merged = Object.assign({}, post, patch);
    const frozen = post.status === 'published' || Boolean(post.publishedAt);
    const desired = markdown.slugify(merged.title);
    if (!frozen && desired && desired !== post.slug && !(await db.get('posts', desired))) {
      merged = Object.assign({}, merged, { slug: desired });
      await db.set('posts', desired, merged);
      await db.remove('posts', post.slug);
      return res.json(postSummary(merged));
    }

    await db.update('posts', req.params.slug, patch);
    res.json(postSummary(merged));
  } catch (err) {
    console.error('PATCH /api/posts', err);
    res.status(500).json({ error: 'Could not save that.' });
  }
});

app.post('/api/posts/:slug/publish', requireAdmin, async (req, res) => {
  const db = store();
  const post = await db.get('posts', req.params.slug);
  if (!post) return res.status(404).json({ error: 'Not found.' });
  const patch = {
    status: 'published',
    publishedAt: post.publishedAt || new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  if (!post.excerpt) patch.excerpt = markdown.firstParagraph(post.body);
  await db.update('posts', post.slug, patch);
  res.json(postSummary(Object.assign({}, post, patch)));
});

app.post('/api/posts/:slug/unpublish', requireAdmin, async (req, res) => {
  const db = store();
  const post = await db.get('posts', req.params.slug);
  if (!post) return res.status(404).json({ error: 'Not found.' });
  await db.update('posts', post.slug, { status: 'draft', updatedAt: new Date().toISOString() });
  res.json(postSummary(Object.assign({}, post, { status: 'draft' })));
});

app.delete('/api/posts/:slug', requireAdmin, async (req, res) => {
  await store().remove('posts', req.params.slug);
  res.json({ ok: true });
});

/* ------------------------------------------------------------------ *
 * Subscribers
 * ------------------------------------------------------------------ */

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

// Best effort only: Cloud Run may run several instances, so this throttles the
// common case (one bot hammering one instance) rather than acting as a real
// distributed limiter.
const recentSignups = new Map();
function signupAllowed(ip) {
  const now = Date.now();
  const hits = (recentSignups.get(ip) || []).filter((t) => now - t < 60 * 60 * 1000);
  hits.push(now);
  recentSignups.set(ip, hits);
  if (recentSignups.size > 5000) recentSignups.clear();
  return hits.length <= 5;
}

// Signup form bot traps (2026-09-27). A confirmation email goes to whatever
// address is typed, so a bot filling the form can make this domain mail
// strangers, which is spam from us and costs the domain its sending
// reputation. Each trap answers exactly as a real signup does, so a bot
// learns nothing from the response:
//   - `website` is a field people never see; anything in it is a bot.
//   - `t` is when the page drew the form (set by its script). Under two
//     seconds from draw to submit is not a person. No `t` (no JavaScript)
//     is allowed through, still under the per-IP limit.
//   - one confirmation per address per 6 hours, so one inbox cannot be
//     flooded by repeating its address;
//   - at most 40 confirmation emails an hour from one instance, all addresses.
const BOT_TOO_FAST_MS = 2000;
const RESEND_AFTER_MS = 6 * 60 * 60 * 1000;
const CONFIRMS_PER_HOUR = 40;
const confirmsSent = [];
function looksLikeBot(body) {
  if (!body) return false;
  if (typeof body.website === 'string' && body.website.trim()) return true;
  const t = Number(body.t);
  return Number.isFinite(t) && t > 0 && Date.now() - t < BOT_TOO_FAST_MS;
}
function confirmBudget() {
  const now = Date.now();
  while (confirmsSent.length && now - confirmsSent[0] > 60 * 60 * 1000) confirmsSent.shift();
  return confirmsSent.length < CONFIRMS_PER_HOUR;
}

function unsubscribeUrlFor(id) {
  return `${view.origin()}/unsubscribe?t=${tokens.makeToken('unsub', id, 0)}`;
}

async function handleSubscribe(req) {
  const address = String((req.body && req.body.email) || '').trim().toLowerCase();
  if (!EMAIL_RE.test(address) || address.length > 254) {
    return { ok: false, status: 400, message: 'That does not look like an email address.' };
  }
  if (!signupAllowed(req.ip || 'unknown')) {
    return { ok: false, status: 429, message: 'Too many signups from here. Try again later.' };
  }
  const DONE = { ok: true, message: 'Check your inbox to confirm.' };
  if (looksLikeBot(req.body)) return DONE;

  const db = store();
  const id = tokens.emailId(address);
  const existing = await db.get('subscribers', id);
  const now = new Date().toISOString();

  if (existing && existing.status === 'confirmed') {
    // Deliberately the same answer as a new signup: telling a stranger that an
    // address is already subscribed leaks who is on the list.
    return DONE;
  }
  // Asked again soon after: the first confirmation is still in their inbox.
  const lastSent = existing && existing.status === 'pending' ? Date.parse(existing.lastSentAt || '') : NaN;
  if (Number.isFinite(lastSent) && Date.now() - lastSent < RESEND_AFTER_MS) return DONE;
  if (email.enabled() && !confirmBudget()) {
    return { ok: false, status: 429, message: 'Signups are busy right now. Try again in an hour.' };
  }

  await db.set('subscribers', id, {
    email: address,
    status: 'pending',
    createdAt: (existing && existing.createdAt) || now,
    confirmedAt: null,
    unsubscribedAt: null,
    source: String((req.body && req.body.source) || 'site').slice(0, 40),
    lastSentAt: email.enabled() ? now : null,
  });

  if (email.enabled()) {
    const confirmUrl = `${view.origin()}/subscribe/confirm?t=${tokens.makeToken('confirm', id, CONFIRM_TTL_SECONDS)}`;
    const body = view.confirmEmail({ confirmUrl, unsubscribeUrl: unsubscribeUrlFor(id) });
    try {
      await email.sendOne({
        to: address,
        subject: body.subject,
        html: body.html,
        text: body.text,
        headers: { 'List-Unsubscribe': `<${unsubscribeUrlFor(id)}>` },
      });
      confirmsSent.push(Date.now());
    } catch (err) {
      console.error('confirm email failed', err.message);
      return { ok: false, status: 502, message: 'Could not send the confirmation email. Try again shortly.' };
    }
  } else {
    console.warn(`[subscribe] no mail provider configured; ${address} is pending with no confirmation sent.`);
  }
  return DONE;
}

app.post('/api/subscribe', async (req, res) => {
  try {
    const result = await handleSubscribe(req);
    // The form posts without JavaScript too, so answer in whichever shape the
    // caller can use.
    const wantsHtml = (req.headers.accept || '').includes('text/html') && !req.is('application/json');
    if (wantsHtml) {
      return res.status(result.ok ? 200 : (result.status || 400)).send(view.notice({
        title: result.ok ? 'Almost there' : 'That did not work',
        heading: result.ok ? 'Check your inbox' : 'That did not work',
        message: result.message,
      }));
    }
    return res.status(result.ok ? 200 : (result.status || 400)).json(result.ok ? { ok: true, message: result.message } : { error: result.message });
  } catch (err) {
    console.error('POST /api/subscribe', err);
    res.status(500).json({ error: 'Something went wrong. Try again.' });
  }
});

app.get('/subscribe/confirm', async (req, res) => {
  const id = tokens.readToken('confirm', req.query.t);
  if (!id) {
    return res.status(400).send(view.notice({
      title: 'Link expired', heading: 'That link has expired',
      message: 'Confirmation links are good for two weeks. Subscribe again and a fresh one will arrive.',
    }));
  }
  const db = store();
  const sub = await db.get('subscribers', id);
  if (!sub) {
    return res.status(404).send(view.notice({
      title: 'Not found', heading: 'We could not find that subscription',
      message: 'Try subscribing again from the writing page.',
    }));
  }
  await db.update('subscribers', id, {
    status: 'confirmed',
    confirmedAt: sub.confirmedAt || new Date().toISOString(),
    unsubscribedAt: null,
  });
  res.send(view.notice({
    title: 'Subscribed', heading: "You're on the list",
    message: 'New posts will land in your inbox. Every email has a one-tap unsubscribe.',
  }));
});

app.get('/unsubscribe', async (req, res) => {
  const id = tokens.readToken('unsub', req.query.t);
  if (!id) {
    return res.status(400).send(view.notice({
      title: 'Unsubscribe', heading: 'That link is not valid',
      message: 'Reply to any of the emails and it will be handled by hand.',
    }));
  }
  const sub = await store().get('subscribers', id);
  res.send(view.unsubscribeConfirm(String(req.query.t), (sub && sub.email) || tokens.emailFromId(id)));
});

// Both the button on the page above and the one-click header POST land here.
// Gmail and Yahoo require one-click unsubscribe to work without a login, so
// this route must never be behind any gate.
app.post('/unsubscribe', async (req, res) => {
  const token = (req.body && req.body.t) || req.query.t;
  const id = tokens.readToken('unsub', token);
  if (!id) return res.status(400).send('Invalid unsubscribe link.');
  const db = store();
  const sub = await db.get('subscribers', id);
  if (sub) {
    await db.update('subscribers', id, { status: 'unsubscribed', unsubscribedAt: new Date().toISOString() });
  }
  if ((req.headers['content-type'] || '').includes('form-urlencoded') && (req.headers.accept || '').includes('text/html')) {
    return res.send(view.notice({
      title: 'Unsubscribed', heading: 'Unsubscribed',
      message: 'You will not get any more emails. No hard feelings.',
    }));
  }
  res.status(200).send('Unsubscribed');
});

app.get('/api/subscribers', requireAdmin, async (req, res) => {
  try {
    const db = store();
    const [confirmed, pending, unsubscribed] = await Promise.all([
      db.count('subscribers', [['status', '==', 'confirmed']]),
      db.count('subscribers', [['status', '==', 'pending']]),
      db.count('subscribers', [['status', '==', 'unsubscribed']]),
    ]);
    res.json({ confirmed, pending, unsubscribed });
  } catch (err) {
    console.error('GET /api/subscribers', err);
    res.status(500).json({ error: 'Could not load subscribers.' });
  }
});

/* ------------------------------------------------------------------ *
 * Sending a post
 * ------------------------------------------------------------------ */

app.post('/api/posts/:slug/send', requireAdmin, async (req, res) => {
  try {
    const db = store();
    const post = await db.get('posts', req.params.slug);
    if (!post) return res.status(404).json({ error: 'Not found.' });
    if (post.status !== 'published') {
      return res.status(400).json({ error: 'Publish the post before sending it.' });
    }
    if (!email.enabled()) {
      return res.status(503).json({ error: 'No mail provider is configured on this deployment.' });
    }

    const testTo = req.body && req.body.testTo ? String(req.body.testTo).trim() : '';
    if (testTo) {
      if (!EMAIL_RE.test(testTo)) return res.status(400).json({ error: 'That test address is not valid.' });
      const body = view.postEmail(post, { unsubscribeUrl: `${view.origin()}/unsubscribe?t=test` });
      await email.sendOne({ to: testTo, subject: `[test] ${body.subject}`, html: body.html, text: body.text });
      return res.json({ test: true, to: testTo });
    }

    const subscribers = await db.list('subscribers', { where: [['status', '==', 'confirmed']] });
    const recipientsCollection = `posts_${post.slug}_recipients`;
    const alreadySent = await db.list(recipientsCollection, {});
    const done = new Set(alreadySent.filter((r) => r.ok).map((r) => r.id));

    const queue = subscribers.filter((s) => !done.has(s.id)).slice(0, MAX_SEND_PER_RUN);
    if (!queue.length) {
      return res.json({ sent: 0, alreadySent: done.size, remaining: 0, total: subscribers.length });
    }

    const messages = queue.map((sub) => {
      const unsubscribeUrl = unsubscribeUrlFor(sub.id);
      const body = view.postEmail(post, { unsubscribeUrl });
      return {
        to: sub.email,
        subject: body.subject,
        html: body.html,
        text: body.text,
        headers: {
          'List-Unsubscribe': `<${unsubscribeUrl}>`,
          'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
        },
        _id: sub.id,
      };
    });

    const results = await email.sendMany(messages);
    const now = new Date().toISOString();
    let sent = 0;
    let failed = 0;
    for (let i = 0; i < results.length; i += 1) {
      const result = results[i];
      const sub = queue[i];
      if (result.ok) sent += 1; else failed += 1;
      await db.set(recipientsCollection, sub.id, {
        email: sub.email,
        ok: Boolean(result.ok),
        messageId: result.id || null,
        error: result.error || null,
        at: now,
      });
    }

    const totalSent = done.size + sent;
    await db.update('posts', post.slug, {
      sentAt: post.sentAt || now,
      sentCount: totalSent,
      updatedAt: now,
    });

    res.json({
      sent,
      failed,
      alreadySent: done.size,
      total: subscribers.length,
      remaining: Math.max(0, subscribers.length - totalSent),
    });
  } catch (err) {
    console.error('POST /api/posts/:slug/send', err);
    res.status(500).json({ error: err.message || 'The send failed.' });
  }
});

/* ------------------------------------------------------------------ *
 * Claude
 * ------------------------------------------------------------------ */

app.post('/api/ai/assist', requireAdmin, async (req, res) => {
  try {
    const mode = String((req.body && req.body.mode) || '');
    const result = await ai.assist(mode, {
      title: req.body && req.body.title,
      body: req.body && req.body.body,
      notes: req.body && req.body.notes,
      instruction: req.body && req.body.instruction,
    });
    res.json(result);
  } catch (err) {
    const status = err.code === 'ai-quota' ? 429 : err.code === 'ai-disabled' ? 503 : err.code === 'bad-mode' ? 400 : 500;
    if (status === 500) console.error('POST /api/ai/assist', err);
    res.status(status).json({ error: err.message || 'That did not work.' });
  }
});

/* ------------------------------------------------------------------ *
 * Public pages
 * ------------------------------------------------------------------ */

app.get('/writing', async (req, res) => {
  try {
    res.set('Cache-Control', 'public, max-age=120');
    res.send(view.writingIndex(await publishedPosts()));
  } catch (err) {
    console.error('GET /writing', err);
    res.status(500).send(view.notice({ title: 'Error', heading: 'Something broke', message: 'Try again in a moment.' }));
  }
});

app.get('/writing/:slug', async (req, res) => {
  try {
    const post = await store().get('posts', req.params.slug);
    if (!post || post.status !== 'published') {
      return res.status(404).send(view.notice({
        title: 'Not found', heading: 'No post here',
        message: 'It may have moved, or it may not be published yet.',
      }));
    }
    res.set('Cache-Control', 'public, max-age=300');
    res.send(view.postPage(post));
  } catch (err) {
    console.error('GET /writing/:slug', err);
    res.status(500).send(view.notice({ title: 'Error', heading: 'Something broke', message: 'Try again in a moment.' }));
  }
});

app.get('/feed.xml', async (req, res) => {
  try {
    res.set('Content-Type', 'application/rss+xml; charset=utf-8');
    res.set('Cache-Control', 'public, max-age=600');
    res.send(view.feed(await publishedPosts(50)));
  } catch (err) {
    console.error('GET /feed.xml', err);
    res.status(500).send('Feed unavailable');
  }
});

// Cross-app view counts. The beacon lands here now rather than inside one of
// the apps it counts - see lib/views.js for why that moved.
//
// And "Live now" on the home page (GET /api/activity), which reads the same
// counters: told only the app key of each counted view, plus today's totals.
// One database client for both. See lib/activity.js for what it will and
// will not say.
const viewsDb = views.defaultDb();
let activityFeed = null;
const viewCounter = views.createViews({ requireAdmin, db: viewsDb, onView: (a) => activityFeed && activityFeed.recordView(a) });
viewCounter.mount(app);
activityFeed = activity.createActivity({ todayCounts: () => viewCounter.today(), leaderStore: activity.firestoreLeaderStore(viewsDb) });
activityFeed.mount(app);

app.get('/robots.txt', (req, res) => {
  // The account subdomain serves this same app, so without a per-host answer
  // it would hand crawlers the marketing site's robots.txt and invite them to
  // index a page titled "Your account" with a sign-in form on it. Nothing
  // there is secret - it is all behind a session - but an account page has no
  // business in a search index.
  if (String(req.hostname || '').toLowerCase() === ACCOUNT_HOST) {
    return res.type('text/plain').send('User-agent: *\nDisallow: /\n');
  }
  // Canonical URLs whichever host was asked: www answers this directly rather
  // than redirecting (see canonicalHost), and must still point at the apex.
  // The feed stays listed too - search engines take RSS as a sitemap, and it
  // is the one that says what is new.
  res.type('text/plain').send(
    'User-agent: *\nDisallow: /admin\n'
    + `Sitemap: ${CANONICAL_ORIGIN}/sitemap.xml\n`
    + `Sitemap: ${CANONICAL_ORIGIN}/feed.xml\n`,
  );
});

// Every public page, at its canonical (apex) address. The posts come from the
// same query /writing uses, so a post is listed exactly when it is readable.
// The pages the admin surface and the account host serve are not listed.
const SITEMAP_PAGES = ['/', '/challenge', '/writing', '/privacy', '/terms'];

function xmlEscape(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]));
}

function isoOrNull(value) {
  const d = new Date(value || '');
  return isNaN(d.getTime()) ? null : d.toISOString();
}

app.get('/sitemap.xml', async (req, res) => {
  // The account host serves this same app, and its robots.txt says stay out;
  // a sitemap there listing the apex's pages would be a cross-host sitemap,
  // which search engines ignore at best.
  if (String(req.hostname || '').toLowerCase() === ACCOUNT_HOST) {
    return res.status(404).type('text/plain').send('Not found');
  }
  let posts = [];
  try {
    posts = await publishedPosts();
  } catch (err) {
    // The static pages are still worth listing. Leaving a URL out of a sitemap
    // is not a removal request, so a store hiccup costs nothing lasting.
    console.error('GET /sitemap.xml', err);
  }
  const newest = posts.map((p) => isoOrNull(p.updatedAt || p.publishedAt)).filter(Boolean).sort().pop() || null;
  const entries = SITEMAP_PAGES.map((p) => ({ loc: CANONICAL_ORIGIN + p, lastmod: p === '/writing' ? newest : null }))
    .concat(posts.map((p) => ({
      loc: `${CANONICAL_ORIGIN}/writing/${encodeURIComponent(p.slug)}`,
      lastmod: isoOrNull(p.updatedAt || p.publishedAt),
    })));
  const body = '<?xml version="1.0" encoding="UTF-8"?>\n'
    + '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
    + entries.map((e) => `  <url><loc>${xmlEscape(e.loc)}</loc>${e.lastmod ? `<lastmod>${e.lastmod}</lastmod>` : ''}</url>\n`).join('')
    + '</urlset>\n';
  res.set('Content-Type', 'application/xml; charset=utf-8');
  res.set('Cache-Control', 'public, max-age=600');
  res.send(body);
});

/* ------------------------------------------------------------------ *
 * Admin surface
 * ------------------------------------------------------------------ */

// The login page is public by necessity; everything behind it is not.
app.get('/admin/login', (req, res) => res.sendFile(path.join(SITE_DIR, 'admin-login.html')));
// /admin is the OVERVIEW, not the blog editor. Landing an admin panel on a
// text editor buries the things that actually need attention - an access
// request someone is waiting on, an app that has stopped running - behind a
// list of posts. Writing is one tool among several and lives at its own path.
const adminGate = (req, res, next) =>
  (isAdmin(req) || isIdentityAdmin(req)) ? next() : res.redirect('/admin/login');

app.get('/admin', adminGate, (_req, res) => res.sendFile(path.join(SITE_DIR, 'admin-insights.html')));
app.get('/admin/writing', adminGate, (_req, res) => res.sendFile(path.join(SITE_DIR, 'admin.html')));
// The cross-app view dashboard. It sits with the other admin pages because
// adminGate is defined just above - the routes it gates cannot be registered
// before it exists.
app.get('/admin/views', adminGate, (_req, res) => res.sendFile(path.join(SITE_DIR, 'views.html')));

/* ------------------------------------------------------------------ *
 * Ideas inbox
 * ------------------------------------------------------------------ */

// Erik's private inbox: ideas texted in by "Hey Siri, Idea" or typed at
// /admin/inbox, kept for the daily Claude run to read and annotate. The logic
// is lib/inbox.js; these are the doors. No model call, no timer, nothing after
// the response. Never log an item's text or a token.
//
// Two ways in: the admin session (the page) or the bearer token the page
// generates (the Shortcut, the daily run). A missing or wrong token is a 401
// with a sentence Siri can read out, not the admin surface's 404 - the
// Shortcut needs to be able to say "make a new token", and the route's
// existence is no secret (it is in this public repo).
const inboxBook = inbox.createInbox(() => store());
const inboxPerToken = inbox.createLimiter({ max: 30, windowMs: 60 * 1000 });
// Failed tokens per address: each costs a Firestore read, so junk is capped.
const inboxBadTokens = inbox.createLimiter({ max: 20, windowMs: 60 * 1000 });

/** A write made with the admin COOKIE must come from the inbox page itself.
 *  The custom header forces a CORS preflight from any other origin - and
 *  challenge.<domain> hosts generated apps on the same site, where SameSite
 *  cookies are still sent - and this route answers no preflight. A bearer
 *  token needs none of this: browsers never attach one on their own. */
function inboxPageWrite(req) {
  const site = String(req.get('Sec-Fetch-Site') || '');
  return req.get('X-Inbox-Page') === '1' && (!site || site === 'same-origin' || site === 'none');
}

function inboxRefuse(res, status, error) {
  // `message` as well as `error`, because the Shortcut speaks `message`.
  return res.status(status).json({ ok: false, error, message: error });
}

async function inboxAuth(req, res, next) {
  res.set('Cache-Control', 'no-store');
  if (isAdmin(req) || isIdentityAdmin(req)) {
    if (req.method !== 'GET' && !inboxPageWrite(req)) return inboxRefuse(res, 403, 'Use the inbox page for that.');
    req.inboxVia = 'admin';
    return next();
  }
  const presented = inbox.bearer(req);
  if (!presented) return inboxRefuse(res, 401, 'No inbox token. Make one on the inbox page under Set up Siri.');
  const ip = req.ip || 'unknown';
  if (inboxBadTokens.blocked(ip)) return inboxRefuse(res, 429, 'Too many wrong tokens. Wait a minute.');
  let info = null;
  try {
    info = await inboxBook.checkScoped(presented);
  } catch (err) {
    console.error('inbox token check failed', err.code || 'error');
    return inboxRefuse(res, 503, 'The inbox is unavailable right now. Try again shortly.');
  }
  if (!info) {
    inboxBadTokens.hit(ip);
    return inboxRefuse(res, 401, 'That inbox token did not work. Make a new one on the inbox page.');
  }
  if (!inboxPerToken.hit(info.hash)) return inboxRefuse(res, 429, 'Slow down - that is 30 in a minute.');
  // 'phone' or 'agent'. The original single token is a phone token.
  req.inboxVia = info.scope;
  req.inboxToken = info;
  return next();
}

/** Which doors a route admits. The admin session admits everything. */
function inboxScopes(...allowed) {
  return (req, res, next) => {
    if (req.inboxVia === 'admin' || allowed.includes(req.inboxVia)) return next();
    const what = req.inboxVia === 'phone'
      ? 'This phone token can send and reply, not read the inbox.'
      : 'The agent token reads and annotates asks, nothing else.';
    return inboxRefuse(res, 403, what);
  };
}

// JSON (the Shortcut's "Request Body: JSON"), a form, or bare text/plain.
// Read only after inboxAuth, and never more than 128 KB of it.
const inboxParsers = [
  express.json({ limit: inbox.BODY_LIMIT }),
  express.urlencoded({ extended: false, limit: inbox.BODY_LIMIT }),
  express.text({ limit: inbox.BODY_LIMIT, type: 'text/plain' }),
];
function inboxBody(req, res, next) {
  let i = 0;
  const step = (err) => {
    if (err) {
      return err.type === 'entity.too.large'
        ? inboxRefuse(res, 413, 'That is too long for the inbox.')
        : inboxRefuse(res, 400, 'That body could not be read.');
    }
    if (i >= inboxParsers.length) return next();
    return inboxParsers[i++](req, res, step);
  };
  step();
}

function inboxError(res, err, where) {
  if (err && err.status) return inboxRefuse(res, err.status, err.message);
  console.error(where, (err && err.code) || 'error');
  return inboxRefuse(res, 500, 'The inbox could not do that. Try again.');
}

// The page. Its script is a file of its own so the page can carry a CSP with
// no inline script at all - the list draws text other people's Shortcuts
// could have sent, if a token ever leaked.
app.get('/admin/inbox', adminGate, (_req, res) => {
  res.set('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'");
  res.set('Cache-Control', 'no-store');
  res.sendFile(path.join(SITE_DIR, 'inbox.html'));
});
// The static middleware would otherwise serve the page's bare shell here.
app.get(['/inbox', '/inbox.html'], (_req, res) => res.redirect('/admin/inbox'));

// The token. Admin only, and 404 to anyone else like the rest of /admin.
app.get('/api/inbox/token', requireAdmin, async (_req, res) => {
  res.set('Cache-Control', 'no-store');
  try { res.json(await inboxBook.tokenInfo()); } catch (err) { inboxError(res, err, 'GET /api/inbox/token'); }
});
app.post('/api/inbox/token', requireAdmin, async (req, res) => {
  res.set('Cache-Control', 'no-store');
  if (!inboxPageWrite(req)) return inboxRefuse(res, 403, 'Use the inbox page for that.');
  // Shown once: the response is the only place the plaintext ever exists.
  try { res.json({ ok: true, ...(await inboxBook.issueToken()) }); } catch (err) { inboxError(res, err, 'POST /api/inbox/token'); }
});
app.delete('/api/inbox/token', requireAdmin, async (req, res) => {
  res.set('Cache-Control', 'no-store');
  if (!inboxPageWrite(req)) return inboxRefuse(res, 403, 'Use the inbox page for that.');
  try { await inboxBook.revokeToken(); res.json({ ok: true }); } catch (err) { inboxError(res, err, 'DELETE /api/inbox/token'); }
});

app.post('/api/inbox', inboxAuth, inboxScopes('phone'), inboxBody, async (req, res) => {
  const fromToken = req.inboxVia !== 'admin';
  try {
    // "Errand: ..." / "Ask: ..." (or kind 'ask') is a request for the
    // concierge rather than an idea.
    const askNote = inbox.askNoteFrom(req.body);
    if (askNote !== null) {
      const out = await inboxBook.addAsk({
        note: askNote, source: fromToken ? 'siri' : 'page',
        by: fromToken ? req.inboxToken.ref : 'admin', limited: fromToken,
      });
      if (fromToken) await inboxBook.touchScoped(req.inboxToken);
      return res.json({ ok: true, id: out.item.id, duplicate: out.duplicate, message: out.duplicate ? 'Already saved.' : inbox.savedAskMessage(out.item), item: out.item });
    }
    const input = inbox.readInput(req.body);
    if (!input.text) return inboxRefuse(res, 400, 'Nothing to save - I did not catch any words.');
    const item = await inboxBook.add({ ...input, source: fromToken ? 'siri' : 'page' });
    if (fromToken) await inboxBook.touchScoped(req.inboxToken);
    res.json({ ok: true, id: item.id, message: inbox.savedMessage(item.text), item });
  } catch (err) {
    inboxError(res, err, 'POST /api/inbox');
  }
});

/* The concierge's front door: asks from the phone (share sheet, Action
   button, Siri), worked by a Claude Code routine holding an agent token,
   answered by Erik with one tap. No model call anywhere here. */

// Up to 1.5 MB, for one shrunk screenshot - mounted on this route alone and
// only after inboxAuth, so a stranger's megabyte is never read.
const captureJson = express.json({ limit: inbox.CAPTURE_BODY_LIMIT });
function captureBody(req, res, next) {
  captureJson(req, res, (err) => {
    if (err) {
      return err.type === 'entity.too.large'
        ? inboxRefuse(res, 413, 'That is too big for the inbox. Shrink the picture.')
        : inboxRefuse(res, 400, 'That body could not be read.');
    }
    if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) return inboxRefuse(res, 400, 'Send JSON: {text, url, title, image, note}.');
    return next();
  });
}

app.post('/api/inbox/capture', inboxAuth, inboxScopes('phone'), captureBody, async (req, res) => {
  const fromToken = req.inboxVia !== 'admin';
  const b = req.body;
  try {
    const out = await inboxBook.addAsk({
      note: typeof b.note === 'string' ? b.note : '',
      capture: { text: b.text, url: b.url, title: b.title, app: b.app, image: b.image },
      source: ['share', 'screen', 'siri'].includes(b.source) ? b.source : (fromToken ? 'share' : 'page'),
      by: fromToken ? req.inboxToken.ref : 'admin',
      limited: fromToken,
    });
    if (fromToken) await inboxBook.touchScoped(req.inboxToken);
    res.json({ ok: true, id: out.item.id, duplicate: out.duplicate, message: out.duplicate ? 'Already saved.' : inbox.savedAskMessage(out.item) });
  } catch (err) {
    inboxError(res, err, 'POST /api/inbox/capture');
  }
});

// The phone's only read: the questions waiting on Erik and the newest answer.
app.get('/api/inbox/answers', inboxAuth, inboxScopes('phone'), async (req, res) => {
  try {
    if (req.inboxVia !== 'admin') await inboxBook.touchScoped(req.inboxToken);
    res.json({ ok: true, ...(await inboxBook.answers()) });
  } catch (err) {
    inboxError(res, err, 'GET /api/inbox/answers');
  }
});

// {k, choice}: one of the question's own choices, nothing typed.
app.post('/api/inbox/:id/reply', inboxAuth, inboxScopes('phone'), inboxBody, async (req, res) => {
  try {
    const out = await inboxBook.reply(req.params.id, req.body, { via: req.inboxVia });
    if (req.inboxVia !== 'admin') await inboxBook.touchScoped(req.inboxToken);
    res.json({ ok: true, ...out });
  } catch (err) {
    inboxError(res, err, 'POST /api/inbox/:id/reply');
  }
});

// The agent: claim (new -> doing, one run only), read the capture once, the
// picture once, then PATCH the outcome.
app.post('/api/inbox/:id/claim', inboxAuth, inboxScopes('agent'), async (req, res) => {
  try {
    const item = await inboxBook.claim(req.params.id);
    if (req.inboxVia !== 'admin') await inboxBook.touchScoped(req.inboxToken);
    res.json({ ok: true, item });
  } catch (err) {
    inboxError(res, err, 'POST /api/inbox/:id/claim');
  }
});

app.get('/api/inbox/:id/context', inboxAuth, inboxScopes('agent'), async (req, res) => {
  try {
    res.json({ ok: true, item: await inboxBook.askDetail(req.params.id, { scope: req.inboxVia }) });
  } catch (err) {
    inboxError(res, err, 'GET /api/inbox/:id/context');
  }
});

app.get('/api/inbox/:id/image', inboxAuth, inboxScopes('agent'), async (req, res) => {
  try {
    const img = await inboxBook.takeImage(req.params.id, { scope: req.inboxVia });
    res.set('X-Content-Type-Options', 'nosniff');
    res.type(img.mediaType).send(img.buffer);
  } catch (err) {
    inboxError(res, err, 'GET /api/inbox/:id/image');
  }
});

// Tokens: several at once, each for the phone or the agent. Admin only, and
// 404 to anyone else like the rest of /admin; minting needs the page itself.
app.get('/api/inbox/tokens', requireAdmin, async (_req, res) => {
  res.set('Cache-Control', 'no-store');
  try { res.json({ ok: true, tokens: await inboxBook.listTokens() }); } catch (err) { inboxError(res, err, 'GET /api/inbox/tokens'); }
});
app.post('/api/inbox/tokens', requireAdmin, inboxBody, async (req, res) => {
  res.set('Cache-Control', 'no-store');
  if (!inboxPageWrite(req)) return inboxRefuse(res, 403, 'Use the inbox page for that.');
  const b = req.body && typeof req.body === 'object' ? req.body : {};
  // Shown once: the response is the only place the plaintext ever exists.
  try { res.json({ ok: true, ...(await inboxBook.mintToken({ scope: b.scope, label: b.label })) }); } catch (err) { inboxError(res, err, 'POST /api/inbox/tokens'); }
});
app.delete('/api/inbox/tokens/:ref', requireAdmin, async (req, res) => {
  res.set('Cache-Control', 'no-store');
  if (!inboxPageWrite(req)) return inboxRefuse(res, 403, 'Use the inbox page for that.');
  try { await inboxBook.revokeRef(req.params.ref); res.json({ ok: true }); } catch (err) { inboxError(res, err, 'DELETE /api/inbox/tokens/:ref'); }
});

// ?status=new|seen|doing|done|parked|all. Counts ride along for the filters.
// ?status=...&kind=ideas|ask|all&order=newest|oldest|updated&limit=. The page
// reads everything; the agent reads asks and only asks; the phone reads
// nothing here. Counts ride along for the page's filters.
app.get('/api/inbox', inboxAuth, inboxScopes('agent'), async (req, res) => {
  try {
    const status = String(req.query.status || 'all');
    const agent = req.inboxVia === 'agent';
    const kind = agent ? inbox.ASK : (['ideas', 'ask', 'all'].includes(req.query.kind) ? req.query.kind : 'ideas');
    const order = ['newest', 'oldest', 'updated'].includes(req.query.order) ? req.query.order : 'newest';
    const items = await inboxBook.list({ status, kind, order, limit: req.query.limit });
    if (agent) {
      await inboxBook.touchScoped(req.inboxToken);
      return res.json({ items });
    }
    res.json({ items, counts: await inboxBook.counts({ kind }) });
  } catch (err) {
    inboxError(res, err, 'GET /api/inbox');
  }
});

// {status, claudeNote, kind, tags} on an idea - a tap on the page. On an ask,
// {status, claudeNote, ask: {question, choices, expiresAt, add}} - the agent's
// outcome, validated (see lib/inbox.js).
app.patch('/api/inbox/:id', inboxAuth, inboxScopes('agent'), inboxBody, async (req, res) => {
  try {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const item = await inboxBook.patch(req.params.id, body, { scope: req.inboxVia });
    if (req.inboxVia !== 'admin') await inboxBook.touchScoped(req.inboxToken);
    res.json({ ok: true, item });
  } catch (err) {
    inboxError(res, err, 'PATCH /api/inbox/:id');
  }
});

// Deleting is the page's alone; the token can annotate but not erase.
app.delete('/api/inbox/:id', inboxAuth, async (req, res) => {
  if (req.inboxVia !== 'admin') return inboxRefuse(res, 403, 'Delete from the inbox page.');
  try {
    await inboxBook.remove(req.params.id);
    res.json({ ok: true });
  } catch (err) {
    inboxError(res, err, 'DELETE /api/inbox/:id');
  }
});

// The dashboard: who is using the apps, what happened, what it cost, what is
// broken. Its own page rather than another tab inside admin.html, which is
// already carrying the whole writing flow.
// Kept so older links and bookmarks still land somewhere sensible.
app.get('/admin/insights', adminGate, (_req, res) => res.redirect(301, '/admin'));

// Granting per-app access. This is the other half of the `access` map: apps
// read it, and this is the only place it is written. Without it the map is
// unreachable and every app would be permanently closed to new accounts.
const GRANTABLE = {
  friction: ['member'],
  football: ['research'],
  dataviz: ['pro'],
  'trip-planner': ['member'],
};

app.post('/api/admin/access', requireAdmin, async (req, res) => {
  try {
    const { uid, app: appKey, level } = req.body || {};
    if (!uid || !appKey) return res.status(400).json({ error: 'uid and app are required.' });
    if (!Object.prototype.hasOwnProperty.call(GRANTABLE, appKey)) {
      return res.status(400).json({ error: 'Unknown app.' });
    }
    // null revokes. Anything else must be a level that app actually defines,
    // or the grant would sit in the record looking effective and do nothing.
    if (level !== null && level !== undefined && !GRANTABLE[appKey].includes(level)) {
      return res.status(400).json({ error: `${appKey} does not define the level "${level}".` });
    }
    const access = await identity.setAccess(uid, appKey, level ?? null);
    await identity.log('access.changed', req, {
      uid, detail: `${appKey}=${level || 'revoked'}`,
    });
    res.json({ ok: true, access });
  } catch (err) {
    res.status(err.status || 500).json({ error: err.status ? err.message : 'Could not change that.' });
  }
});

app.post('/api/admin/access/deny', requireAdmin, async (req, res) => {
  try {
    const { uid, app: appKey } = req.body || {};
    if (!uid || !appKey) return res.status(400).json({ error: 'uid and app are required.' });
    await identity.denyRequest(uid, appKey);
    await identity.log('access.denied-request', req, { uid, detail: appKey });
    res.json({ ok: true });
  } catch (err) {
    res.status(err.status || 500).json({ error: err.status ? err.message : 'Could not change that.' });
  }
});

// Give someone credit without a payment. The paid route is DataViz's Stripe
// checkout; this is for comping a friend, or refunding a bad run.
app.post('/api/admin/credit', requireAdmin, async (req, res) => {
  try {
    const { uid, usd } = req.body || {};
    const amount = Number(usd);
    if (!uid || !Number.isFinite(amount) || amount === 0) {
      return res.status(400).json({ error: 'uid and a non-zero usd are required.' });
    }
    if (Math.abs(amount) > 100) return res.status(400).json({ error: 'Keep it under $100 a time.' });
    const user = await identityStore.store.get('users', uid);
    if (!user) return res.status(404).json({ error: 'No such account.' });
    // Negative is allowed, so a mistake can be taken back.
    await identityStore.store.bump('users', uid, { toppedUpUsd: amount });
    await identity.log('credit.granted', req, { uid, detail: `${amount > 0 ? '+' : ''}$${amount}` });
    const after = await identityStore.store.get('users', uid);
    res.json({ ok: true, budget: identityLib.budgetFor(after) });
  } catch (err) {
    res.status(err.status || 500).json({ error: 'Could not change that.' });
  }
});

app.get('/api/admin/grantable', requireAdmin, (_req, res) => res.json({ apps: GRANTABLE }));

/* ------------------------------------------------------------------ *
 * Owner AI grants: /admin/ai (Erik, 2026-11-23)
 * ------------------------------------------------------------------ */

// Erik approves individual people to use more AI: extra owner-given credit
// (`extraUsd`, on top of the free allowance and anything they bought) and
// higher Lab AI guard burst limits (`perMinute` / `perDay`), optionally until
// a date, with a note. Stored as `aiGrant` on users/<uid> through patchUser,
// read by shared/identity.js budgetFor and challenge/lib/ai-guard.js allow().
// The monthly provider caps are never affected. Every change is in the
// identity event log as ai.grant / ai.grant.revoked.
app.get('/admin/ai', adminGate, (_req, res) => {
  res.set('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'");
  res.set('Cache-Control', 'no-store');
  res.sendFile(path.join(SITE_DIR, 'admin-ai.html'));
});

const AI_GRANT_LIMITS = { usd: identityLib.GRANT_MAX_USD, perMinute: 1000, perDay: 100000, noteChars: 200, days: 366 };
const jsonOnly = (req, res, next) => (req.is('application/json') ? next() : res.status(415).json({ error: 'Send JSON.' }));
const actorOf = (req) => (req.user && req.user.id ? `uid:${req.user.id}` : 'admin-password');

/** A clean grant from the page's body; throws a message for a 400. */
function readAiGrant(body, now = Date.now()) {
  const b = body || {};
  const num = (v, name, max, whole) => {
    if (v === undefined || v === null || v === '') return 0;
    const x = Number(v);
    if (!Number.isFinite(x) || x < 0 || x > max || (whole && !Number.isInteger(x))) {
      throw new Error(`${name} must be ${whole ? 'a whole number' : 'a number'} from 0 to ${max}.`);
    }
    return whole ? x : Math.round(x * 100) / 100;
  };
  const extraUsd = num(b.extraUsd, 'Extra credit', AI_GRANT_LIMITS.usd, false);
  const perMinute = num(b.perMinute, 'Per minute', AI_GRANT_LIMITS.perMinute, true);
  const perDay = num(b.perDay, 'Per day', AI_GRANT_LIMITS.perDay, true);
  if (!extraUsd && !perMinute && !perDay) throw new Error('Give some credit or higher limits, or revoke instead.');
  if (perMinute && perDay && perDay < perMinute) throw new Error('Per day must be at least per minute.');
  let until = null;
  if (b.until) {
    // A date from the page means the end of that day, UTC.
    const raw = String(b.until);
    const end = /^\d{4}-\d{2}-\d{2}$/.test(raw) ? Date.parse(raw + 'T23:59:59.999Z') : Date.parse(raw);
    if (!Number.isFinite(end)) throw new Error('That end date is not a date.');
    if (end <= now) throw new Error('That end date has passed.');
    if (end > now + AI_GRANT_LIMITS.days * 86400000) throw new Error('End it within a year.');
    until = new Date(end).toISOString();
  }
  const note = String(b.note || '').replace(/[\u0000-\u001f\u007f<>]/g, ' ').trim().slice(0, AI_GRANT_LIMITS.noteChars);
  return { extraUsd, perMinute, perDay, until, note };
}

async function aiPerson(uid) {
  const user = await identity.getUser(uid);
  if (!user) return null;
  const month = await insights.spendThisMonth(uid);
  return {
    uid,
    email: user.email || null,
    createdAt: user.createdAt || null,
    admin: user.admin === true,
    budget: identityLib.budgetFor(user),
    aiGrant: user.aiGrant && typeof user.aiGrant === 'object' ? user.aiGrant : null,
    grantActive: Boolean(identityLib.activeAiGrant(user)),
    month,
  };
}

app.get('/api/admin/ai', requireAdmin, async (req, res) => {
  res.set('Cache-Control', 'no-store');
  try {
    const email = String(req.query.email || '').trim().toLowerCase();
    if (!email || email.length > 254 || !email.includes('@')) {
      return res.status(400).json({ error: 'Type the email address the person signed up with.' });
    }
    const person = await aiPerson(identityLib.uidFor(email));
    if (!person) return res.status(404).json({ error: 'No account with that address.' });
    res.json({ person, limits: AI_GRANT_LIMITS });
  } catch (err) {
    res.status(500).json({ error: 'Could not look that up.' });
  }
});

app.post('/api/admin/ai/grant', requireAdmin, jsonOnly, async (req, res) => {
  try {
    const uid = String((req.body && req.body.uid) || '');
    if (!uid) return res.status(400).json({ error: 'uid is required.' });
    let g;
    try { g = readAiGrant(req.body); } catch (e) { return res.status(400).json({ error: e.message }); }
    const user = await identity.getUser(uid);
    if (!user) return res.status(404).json({ error: 'No such account.' });
    const aiGrant = { ...g, by: actorOf(req), at: new Date().toISOString() };
    await identity.patchUser(uid, { aiGrant });
    const what = [
      g.extraUsd ? `+$${g.extraUsd.toFixed(2)}` : null,
      g.perMinute ? `${g.perMinute}/min` : null,
      g.perDay ? `${g.perDay}/day` : null,
    ].filter(Boolean).join(' ');
    const detail = `for uid:${uid} ${what}${g.until ? ` until ${g.until}` : ''} by ${aiGrant.by}${g.note ? ` - ${g.note}` : ''}`;
    await identity.log('ai.grant', req, { detail: detail.slice(0, 500) });
    res.json({ ok: true, person: await aiPerson(uid) });
  } catch (err) {
    res.status(500).json({ error: 'Could not save that.' });
  }
});

app.post('/api/admin/ai/revoke', requireAdmin, jsonOnly, async (req, res) => {
  try {
    const uid = String((req.body && req.body.uid) || '');
    if (!uid) return res.status(400).json({ error: 'uid is required.' });
    const user = await identity.getUser(uid);
    if (!user) return res.status(404).json({ error: 'No such account.' });
    await identity.patchUser(uid, { aiGrant: null });
    await identity.log('ai.grant.revoked', req, { detail: `for uid:${uid} by ${actorOf(req)}` });
    res.json({ ok: true, person: await aiPerson(uid) });
  } catch (err) {
    res.status(500).json({ error: 'Could not save that.' });
  }
});

// The Lab's shared ceiling, read from its public status (nothing per user).
app.get('/api/admin/ai/lab', requireAdmin, async (_req, res) => {
  res.set('Cache-Control', 'no-store');
  const base = String(process.env.LAB_URL || 'https://challenge.strongtechnicalconsulting.com').replace(/\/+$/, '');
  try {
    const r = await fetch(`${base}/api/lab/ai-guard`, { redirect: 'error', signal: AbortSignal.timeout(3000) });
    if (!r.ok) throw new Error('status');
    const d = await r.json();
    const row = (x) => (x && typeof x === 'object' ? {
      capUsd: Number.isFinite(Number(x.capUsd)) ? Number(x.capUsd) : null,
      monthUsd: x.monthUsd === null || !Number.isFinite(Number(x.monthUsd)) ? null : Number(x.monthUsd),
    } : null);
    res.json({ ok: true, claude: row(d.claude), gemini: row(d.gemini) });
  } catch (err) {
    res.json({ ok: false, error: 'The lab did not answer.' });
  }
});

// The notifier tick. Cloud Scheduler calls this; it sends only when there is
// something to say, so a quiet day produces no mail at all.
//
// Either a cron key or an admin session, so it can also be fired by hand from
// the dashboard to see what is currently outstanding.
/* ------------------------------------------------------------------ *
 * Forgotten passwords, self-service
 * ------------------------------------------------------------------ */

// Hosted here for every app on the domain. This is the only service with the
// Resend key, and one account means one place to reset it. The apps' sign-in
// pages link straight to /reset rather than each running their own flow.
//
// This replaces the admin-issues-a-temporary-password arrangement, which was
// written when there was no mail sender on the project. There is one now, and
// nobody should have to ask a person to get back into their own account.
// The apex unless SITE_ORIGIN names some other host - see SITE_ORIGIN at the
// top. The reset page posts back to its own origin, and the session it issues
// is scoped to the parent domain, so the signed-in state reaches every app.
const RESET_ORIGIN = SITE_ORIGIN;

// A reset mails whoever owns the address, so an open form is a way to fill
// someone's inbox from this domain. Three per address an hour and twenty per
// IP an hour (2026-09-27); past either, the answer is the same one a real
// request gets and nothing is sent, so the limit tells nobody anything.
const resetByAddress = inbox.createLimiter({ max: 3, windowMs: 60 * 60 * 1000 });
const resetByIp = inbox.createLimiter({ max: 20, windowMs: 60 * 60 * 1000 });

app.post('/api/id/reset/request', identityLib.sameOriginOnly, async (req, res) => {
  const address = String((req.body || {}).email || '').trim().toLowerCase();
  // One answer for every input. Anything else turns this into a way of asking
  // which addresses have accounts.
  const same = { ok: true, message: 'If that address has an account, a reset link is on its way.' };
  const byIp = resetByIp.hit(req.ip);
  const byAddress = resetByAddress.hit(identityLib.uidFor(address));
  if (!byIp || !byAddress) {
    await new Promise((r) => setTimeout(r, 150 + Math.floor(Math.random() * 250)));
    return res.json(same);
  }
  try {
    const uid = identityLib.uidFor(address);
    const user = await identityStore.store.get('users', uid);
    if (user && user.password && user.password.hash && email.accountEnabled()) {
      const link = `${RESET_ORIGIN}/reset?t=${encodeURIComponent(reset.makeToken(uid, user.password.hash))}`;
      const body = reset.emailBody({ link, origin: RESET_ORIGIN });
      // Account mail, From ACCOUNT_MAIL_FROM: this used to go out From
      // NEWSLETTER_FROM, Erik's own address, to anyone who reset (2026-09-27).
      await email.sendAccount({
        to: user.email, subject: body.subject, html: body.html, text: body.text,
        signal: AbortSignal.timeout(8000),
      });
      await identity.log('password.reset.requested', req, { uid, email: user.email });
    }
  } catch (err) {
    // A send failure must not change the answer either, or the timing and the
    // wording become the oracle the identical answer was protecting.
    console.error('reset/request', err.message);
  }
  res.json(same);
});

app.post('/api/id/reset/complete', identityLib.sameOriginOnly, async (req, res) => {
  try {
    const { token, password } = req.body || {};
    const raw = String(token || '');
    const uid = raw.includes('.')
      ? Buffer.from(raw.slice(0, raw.indexOf('.')), 'base64url').toString().split('.')[0]
      : '';
    const user = uid ? await identityStore.store.get('users', uid) : null;
    if (!user || !user.password || reset.readToken(raw, user.password.hash) !== uid) {
      return res.status(400).json({ error: 'That link has expired or has already been used.' });
    }
    const next = String(password || '');
    if (next.length < identityLib.MIN_PASSWORD) {
      return res.status(400).json({ error: `Use at least ${identityLib.MIN_PASSWORD} characters.` });
    }
    // Only the two fields that change: a whole-record write would carry the
    // balance read above over any charge made since. The new hash ends every
    // session issued against the old password, in every app.
    const fields = { password: identityLib.makeHash(next), passwordChangedAt: new Date().toISOString() };
    await identity.patchUser(uid, fields);
    identity.issueSession(res, req, uid, 'password', { ...user, ...fields });
    await identity.log('password.reset', req, { uid, email: user.email });
    res.json({ ok: true, email: user.email });
  } catch (err) {
    console.error('reset/complete', err);
    res.status(500).json({ error: 'Could not set that password.' });
  }
});

app.get('/reset', (_req, res) => res.sendFile(path.join(SITE_DIR, 'reset.html')));

/* ------------------------------------------------------------------ *
 * Confirming an email address (2026-09-27)
 * ------------------------------------------------------------------ */

// Every verification link, from every app, lands here: this is the service
// that mailed it. The token is checked by identity (signature, 48-hour
// expiry, the account still exists and still has the address the link was
// sent to). The failure page is the same for every reason, so it never says
// whether an account exists. `next` is honoured only when it is an https URL
// on this domain (identity.safeNext), so the link is not an open redirect.
function verifyPage({ ok, next }) {
  const esc = (s) => String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  let host = '';
  try { host = next ? new URL(next).hostname : ''; } catch (e) { host = ''; }
  const heading = ok ? 'Email confirmed' : 'That link didn\u2019t work';
  const message = ok
    ? 'Thanks. Your address is confirmed, so the free AI credit and anything shared with you are switched on, in every app.'
    : 'That link has expired - sign in and ask for a new one.';
  const action = ok
    ? (next
      ? `<a class="btn" href="${esc(next)}">Back to the app</a><p class="foot">${esc(host)}</p>`
      : '<a class="btn" href="/">Go to the home page</a>')
    : '<a class="btn" href="/account">Go to your account</a><p class="foot">Signed in, it has a button to send a new link.</p>';
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="color-scheme" content="light dark">
<meta name="robots" content="noindex, nofollow">
<title>${esc(heading)}</title>
<style>
  :root {
    color-scheme: light;
    --bg: #f5f5f7; --card: #fcfcfb; --text: #0b0b0b; --dim: #52514e;
    --muted: #6e6d6a; --line: rgba(60,60,67,.16); --tint: #1f6fcc;
    --good: #0b7a0b; --bad: #c0392b;
  }
  @media (prefers-color-scheme: dark) {
    :root {
      color-scheme: dark;
      --bg: #000; --card: #1a1a19; --text: #fff; --dim: #c3c2b7;
      --muted: #a3a29c; --line: rgba(84,84,88,.5); --tint: #1f6fcc;
      --good: #4cd964; --bad: #ff6b5e;
    }
  }
  * { box-sizing: border-box; }
  body {
    margin: 0; background: var(--bg); color: var(--text);
    font: 16px/1.5 -apple-system, BlinkMacSystemFont, "SF Pro Text", "Helvetica Neue", Arial, sans-serif;
    display: flex; align-items: center; justify-content: center;
    min-height: 100vh; padding: 24px 16px;
  }
  .card { background: var(--card); border: 1px solid var(--line); border-radius: 18px; padding: 26px 22px; width: 100%; max-width: 27em; }
  .mark { width: 44px; height: 44px; border-radius: 50%; display: flex; align-items: center; justify-content: center;
          font-size: 22px; font-weight: 700; margin-bottom: 14px; color: #fff; background: ${ok ? 'var(--good)' : 'var(--bad)'}; }
  @media (prefers-color-scheme: dark) { .mark { color: #000; } }
  h1 { font-size: 20px; margin: 0 0 6px; letter-spacing: -.01em; }
  p.sub { color: var(--dim); font-size: 15px; margin: 0 0 18px; }
  .btn { display: flex; align-items: center; justify-content: center; width: 100%; min-height: 46px;
         font-weight: 600; border-radius: 11px; background: var(--tint); color: #fff; text-decoration: none; }
  .foot { margin: 12px 0 0; font-size: 13.5px; color: var(--muted); text-align: center; }
</style>
</head>
<body>
<main class="card">
  <div class="mark" aria-hidden="true">${ok ? '&#10003;' : '!'}</div>
  <h1>${esc(heading)}</h1>
  <p class="sub">${esc(message)}</p>
  ${action}
</main>
</body>
</html>`;
}

app.get('/verify', async (req, res) => {
  // The token is in this URL: keep it out of caches and out of the Referer
  // sent to wherever the button leads.
  res.set('Cache-Control', 'no-store');
  res.set('Referrer-Policy', 'no-referrer');
  let result = { ok: false };
  try {
    result = await identity.confirmEmail(String(req.query.t || ''), req);
  } catch (err) {
    console.error('verify', err && err.message);
    result = { ok: false };
  }
  const next = typeof req.query.next === 'string' ? identityLib.safeNext(req.query.next) : null;
  res.status(result.ok ? 200 : 400).type('html').send(verifyPage({ ok: result.ok, next }));
});

// One place to manage the shared account: profile, password, passkeys, your
// own API key, and leaving. It lives on the landing service rather than in a
// service of its own because identity is already mounted here - a new Cloud
// Run service would have needed new secrets and a new runtime account to say
// exactly what this page says. The subdomain is a domain mapping onto this
// same service, which costs nothing and needs no second deployment.
// ACCOUNT_HOST and BASE_DOMAIN are defined at the top, beside the canonical
// host they are read with.
const accountPage = (_req, res) => res.sendFile(path.join(SITE_DIR, 'account.html'));

// `/account` on any other host of this domain is the old URL, and it stays -
// as a redirect, not as a second copy. Deleting it would break the landing
// footer, anything bookmarked, and the links other apps shipped with before
// the subdomain existed, and would buy nothing: one canonical URL is what
// "only one place" actually means, and a 301 is how you say it.
//
// Scoped to hosts under the base domain so localhost, the *.run.app URL and
// the tests still serve the page directly. A redirect to production is a
// strange thing to hit while developing.
app.get('/account', (req, res) => {
  const host = String(req.hostname || '').toLowerCase();
  if (host !== ACCOUNT_HOST && host.endsWith(BASE_DOMAIN)) {
    return res.redirect(301, `https://${ACCOUNT_HOST}`);
  }
  return accountPage(req, res);
});

// On acct.<domain> the account page IS the site. Registered before the static
// middleware so it wins the root path, and scoped by hostname so the landing
// page at the apex is untouched. Everything else - /api/id/*, /reset,
// /passkey-client.js - keeps working on this host too, which matters: the
// page fetches them relative to wherever it was served from.
app.get('/', (req, res, next) => {
  if (String(req.hostname || '').toLowerCase() === ACCOUNT_HOST) return accountPage(req, res);
  return next();
});

/** The scheduler's key, compared in constant time like Friction's cronOk,
 *  so the comparison does not leak how much of a guess was right. */
function cronKeyOk(req) {
  const sent = String(req.get('X-Cron-Key') || '');
  if (!CRON_SECRET || !sent) return false;
  const a = crypto.createHash('sha256').update(sent).digest();
  const b = crypto.createHash('sha256').update(CRON_SECRET).digest();
  return crypto.timingSafeEqual(a, b);
}

app.post('/api/cron/notify', async (req, res) => {
  const viaCron = cronKeyOk(req);
  if (!viaCron && !isAdmin(req) && !isIdentityAdmin(req)) {
    return res.status(404).json({ error: 'Not found.' });
  }
  try {
    const origin = `${req.protocol}://${req.get('host')}`;
    // Two independent jobs on one tick. An app being down and a new signup
    // are different emails with different urgency, so they are not merged -
    // but they share the cron, the mailer and the admin address.
    const [summary, health, weekly] = await Promise.allSettled([
      notify.run({ origin }),
      runUptime(),
      runWeekly(origin, req.query.force === '1'),
    ]);
    const val = (r) => (r.status === 'fulfilled' ? r.value : { error: String(r.reason).slice(0, 200) });
    res.json({ digest: val(summary), uptime: val(health), weekly: val(weekly) });
  } catch (err) {
    console.error('POST /api/cron/notify', err);
    res.status(500).json({ error: 'Could not run the notifier.' });
  }
});

/** The weekly roundup, if a week has passed and anything moved. */
async function runWeekly(origin, force) {
  const due = await digest.runIfDue({ origin, force });
  if (!due.due) return due;
  const to = process.env.ADMIN_EMAIL || '';
  if (!email.enabled() || !to) {
    return { sent: false, reason: email.enabled() ? 'no ADMIN_EMAIL set' : 'Resend is not configured' };
  }
  const mail = digest.compose(due.found, origin);
  await email.sendOne({ to, subject: mail.subject, html: mail.html, text: mail.text });
  // Only after a successful send, so a mail outage retries next tick instead
  // of silently skipping a week.
  const { Firestore } = require('@google-cloud/firestore');
  await new Firestore({ projectId: process.env.GOOGLE_CLOUD_PROJECT || 'metal-celerity-236019', databaseId: process.env.IDENTITY_DATABASE_ID || 'identity' })
    .collection('control').doc('weekly-digest')
    .set({ lastSentAt: new Date().toISOString(), lastSubject: mail.subject }, { merge: true });
  return { sent: true, to, subject: mail.subject, items: due.found.count };
}

/** Probe every app and email only when something changed state. */
async function runUptime() {
  const checked = await uptime.check();
  const mail = uptime.compose(checked);
  const summary = {
    probed: checked.results.length,
    down: checked.results.filter((r) => !r.ok).map((r) => r.key),
    nowDown: checked.nowDown.map((r) => r.key),
    recovered: checked.recovered.map((r) => r.key),
  };
  if (!mail) return { ...summary, sent: false, reason: 'no change' };
  const to = process.env.ADMIN_EMAIL || '';
  if (!email.enabled() || !to) {
    return { ...summary, sent: false, reason: email.enabled() ? 'no ADMIN_EMAIL set' : 'Resend is not configured' };
  }
  await email.sendOne({ to, subject: mail.subject, html: mail.html, text: mail.text });
  return { ...summary, sent: true, subject: mail.subject };
}

// Is each app answering, and what has gone down or come back lately. Read
// from what the 15-minute probe last wrote: no probing on request, so a page
// view never makes nine outbound calls.
app.get('/api/admin/uptime', requireAdmin, async (req, res) => {
  try {
    res.set('Cache-Control', 'no-store');
    res.json(await uptime.status());
  } catch (err) {
    console.error('GET /api/admin/uptime', err);
    res.status(500).json({ error: 'Could not read uptime.' });
  }
});

// What the notifier WOULD say right now, without sending or advancing the
// watermark. The dashboard uses it; it is also the way to check the thing
// works without waiting for a tick or spending a send.
app.get('/api/admin/notify/preview', requireAdmin, async (req, res) => {
  try {
    const found = await notify.gather();
    const origin = `${req.protocol}://${req.get('host')}`;
    res.json({
      count: found.count,
      since: found.since,
      mailConfigured: require('./lib/email').enabled(),
      to: process.env.ADMIN_EMAIL || null,
      preview: found.count ? notify.compose(found, origin) : null,
    });
  } catch (err) {
    res.status(500).json({ error: 'Could not build a preview.' });
  }
});

app.get('/api/admin/insights', requireAdmin, async (req, res) => {
  try {
    res.json(await insights.all());
  } catch (err) {
    console.error('GET /api/admin/insights', err);
    res.status(500).json({ error: 'Could not gather the dashboard data.' });
  }
});

/* ------------------------------------------------------------------ *
 * Static files and the landing page
 * ------------------------------------------------------------------ */

// Images and fonts under /assets keep for a week; everything else - the HTML
// above all, and the CSS, which changes with it - for five minutes. None of
// these names are fingerprinted, so an image replaced in place can show the
// old one for up to a week: give a changed image a new name instead
// (erik-420.jpg -> erik-420-v2.jpg). ETags stay on, so once the week is up a
// browser revalidates with a 304 rather than downloading it again.
const ASSETS_DIR = path.join(SITE_DIR, 'assets') + path.sep;
const LONG_CACHE = /\.(?:jpe?g|png|gif|webp|avif|svg|ico|woff2?|ttf|otf)$/i;
const WEEK_SECONDS = 7 * 24 * 60 * 60;

app.use(express.static(SITE_DIR, {
  extensions: ['html'],
  // The page changes rarely but should not go stale for long when it does.
  maxAge: '5m',
  // Runs before `send` writes its own Cache-Control, and `send` leaves one
  // that is already set alone.
  setHeaders(res, filePath) {
    if (filePath.startsWith(ASSETS_DIR) && LONG_CACHE.test(filePath)) {
      res.setHeader('Cache-Control', `public, max-age=${WEEK_SECONDS}`);
    }
  },
}));

// Anything unrecognised still shows the landing page, so a mistyped link is
// never a dead end, but with a 404 status: answering 200 told search engines
// that every made-up path was a copy of the home page. A path that looks like
// a file (/favicon.ico, /x.png) gets a plain 404 rather than a page of HTML.
app.get('*', (req, res) => {
  if (/\.[a-z0-9]{1,6}$/i.test(req.path)) return res.status(404).type('text/plain').send('Not found');
  res.status(404).sendFile(path.join(SITE_DIR, 'index.html'));
});

app.listen(PORT, () => {
  console.log(`Site listening on :${PORT} (store: ${store().kind}, mail: ${email.enabled() ? 'on' : 'off'}, ai: ${ai.enabled() ? 'on' : 'off'})`);
});
