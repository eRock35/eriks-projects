// The server over HTTP: its headers and where a write may come from, alerts
// on and off, the daily tick, and crews.
//
// Nothing here touches the network. Alerts go to a stand-in push service
// that writes down what it was handed, and the clock is moved by hand: the
// suite's "now" is 3 PM UTC on 11 January 2027, day 20 of the game - 10 AM
// that day in New York, midnight starting day 21 in Tokyo.

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const h = require('./harness');
const { test } = h;
const { store, clock, LIMITS } = require('../server');
const push = require('../lib/push');
const daily = require('../lib/daily');
const crews = require('../lib/crews');
const C = require('../public/eyeball-core');

const ROOT = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const has = (f) => fs.existsSync(path.join(ROOT, f));
const AT = String.fromCharCode(64);

const MIN = 60000;
const HOUR = 3600000;
const DAY = 86400000;
const at = (iso) => Date.parse(iso);
const T0 = at('2027-01-11T15:00:00Z');
const D0 = 20; // the day number of 11 January 2027
const NY = 'America/New_York';
const TOKYO = 'Asia/Tokyo';
let nowMs = T0;

/* ---------------- callers ---------------- */

// Everything Eyeball's own routes answered, kept so the last test can look
// through it for what must never be in an answer. (Not the page, not the
// shared account's routes, and not the one route whose answer is a key: the
// public half of the signing pair.)
const heard = [];
const hear = (p, text) => { if (p.startsWith('/api/') && !p.startsWith('/api/auth/') && p !== '/api/push/key') heard.push(text); };
let ipNo = 0;
/** A caller at an address of its own (each a different /64). */
function client() {
  const ip = `2001:db8:${(++ipNo).toString(16)}::1`;
  const call = async (method, p, body, headers) => {
    const r = await h.call(method, p, body, { 'X-Forwarded-For': ip, ...(headers || {}) });
    hear(p, r.text);
    return r;
  };
  call.ip = ip;
  return call;
}
/** One request from an address nobody has used: no limit gets in the way. */
const c = (method, p, body, headers) => client()(method, p, body, headers);
/** A body sent exactly as written (h.call always writes JSON). */
async function raw(p, text, headers) {
  const res = await fetch(`${h.base}${p}`, { method: 'POST', headers: { 'X-Forwarded-For': `2001:db8:${(++ipNo).toString(16)}::1`, ...(headers || {}) }, body: text, redirect: 'manual' });
  const t = await res.text();
  hear(p, t);
  let body = null;
  try { body = JSON.parse(t); } catch (e) { body = null; }
  return { status: res.status, body, text: t, headers: res.headers };
}

/* ---------------- phones ---------------- */

let phoneNo = 0;
const endpoints = [];
/** A phone's push subscription, as a browser hands it over. Made up. */
function phone(host) {
  phoneNo++;
  const p = { endpoint: `https://${host || 'fcm.googleapis.com'}/fcm/send/test-phone-${String(phoneNo).padStart(4, '0')}`, expirationTime: null, keys: { p256dh: `B${'p'.repeat(86)}`, auth: 'a'.repeat(22) } };
  endpoints.push(p.endpoint);
  return p;
}
const SUBSCRIBE = (p, over) => ({ subscription: p, tz: NY, prefs: { hour: 8, nudge: true }, ...over });
/** A phone's record, as the store keeps it. */
const subDoc = (p, over) => ({ endpoint: p.endpoint, keys: p.keys, tz: NY, prefs: { ...push.DEFAULT_PREFS }, lastDay: 0, streak: 0, sent: {}, createdAt: new Date(T0).toISOString(), updatedAt: new Date(T0).toISOString(), ...over });
async function keep(p, over) {
  const id = push.subId(p.endpoint);
  await store.set('subs', id, subDoc(p, over));
  return id;
}

const sent = [];
let pushAnswer = () => null; // return a status code to refuse
const standIn = async (sub, payload, opts) => {
  const code = pushAnswer(sub);
  sent.push({ sub, payload: JSON.parse(payload), opts, refused: code || null });
  if (code) throw Object.assign(new Error(`push service said ${code} for ${sub.endpoint}`), { statusCode: code });
};

/* ---------------- players ---------------- */

let playerNo = 0;
const players = [];
/** A player as a phone makes one up: an id, a secret, and the name to show. */
function player(name) {
  const n = String(++playerNo).padStart(4, '0');
  const p = { id: `p${n}${'idq7'.repeat(4).slice(0, 15)}`, secret: `S${n}_${'Kq-secret_'.repeat(3).slice(0, 27)}`, name: name || `Player ${playerNo}` };
  players.push(p);
  return p;
}
const who = (p) => ({ id: p.id, secret: p.secret });
/** A day's five answers: dead on, the sliders left where they start, or hard over. */
function answers(day, how) {
  return C.daily(day).map((p) => (how === 'perfect' ? p.truth : how === 'low' ? p.min : p.start));
}
async function makeCrew(name, p) {
  const r = await c('POST', '/api/crew', { name, player: p });
  assert.strictEqual(r.status, 200, r.text);
  return r.body.code;
}
async function joinCrew(code, p) {
  const r = await c('POST', '/api/crew/join', { code, player: p });
  assert.strictEqual(r.status, 200, r.text);
}
const post = (code, p, day, how, extra) => c('POST', '/api/crew/score', { code, player: who(p), day, answers: Array.isArray(how) ? how : answers(day, how), ...(extra || {}) });

/* ---------------- each test starts clean ---------------- */

async function wipe(...cols) {
  for (const col of cols) for (const d of await store.list(col)) await store.remove(col, d.id);
}
/** A test with the clock at T0, no phones, no crews, and the stand-in push service listening. */
function t(name, fn) {
  test(name, async () => {
    const realNow = clock.now;
    nowMs = T0;
    clock.now = () => nowMs;
    push._setSender(standIn);
    pushAnswer = () => null;
    sent.length = 0;
    daily._reset();
    await wipe('subs', 'crews', 'days');
    try { await fn(); } finally { clock.now = realNow; pushAnswer = () => null; daily._reset(); }
  });
}
/** A tick, whatever ran a moment ago. */
async function tickAt(ms) {
  nowMs = ms;
  daily._reset();
  return daily.tick();
}

/* ================================================================== *
 * Headers, and where a write may come from
 * ================================================================== */

t('server: every answer - the page, the API, a 404 - says no inline script, no sniffing, no referrer, and asks the phone for no sensor', async () => {
  const CSP = "script-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'self' https://strongtechnicalconsulting.com https://www.strongtechnicalconsulting.com";
  const PP = 'accelerometer=(), gyroscope=(), magnetometer=(), geolocation=(), camera=(), microphone=()';
  const page = await h.quiet(() => c('GET', '/'));
  assert.deepStrictEqual(page, [], 'the page is served without a word in the log');
  const answers0 = [await c('GET', '/'), await c('GET', '/api/health'), await c('GET', '/api/nope'), await c('POST', '/api/push/status', {}), await c('GET', '/api/auth/me'), await c('GET', '/eyeball-core.js'), await c('GET', '/api/crew/abcdefghjk?day=20')];
  for (const r of answers0) {
    assert.strictEqual(r.headers.get('content-security-policy'), CSP);
    assert.strictEqual(r.headers.get('x-content-type-options'), 'nosniff');
    assert.strictEqual(r.headers.get('referrer-policy'), 'no-referrer');
    assert.strictEqual(r.headers.get('permissions-policy'), PP);
    assert.strictEqual(r.headers.get('x-powered-by'), null);
  }
  assert.ok(!/unsafe-inline|unsafe-eval|\*/.test(CSP));
  assert.deepStrictEqual([answers0[5].status, answers0[5].headers.get('cache-control')], [200, 'public, max-age=300'], 'the rules the page runs are served as a file');
  // The page itself is page.test.js's to hold; here, only that it is served.
  if (has('public/index.html')) {
    assert.strictEqual(answers0[0].status, 200);
    assert.ok(String(answers0[0].headers.get('content-type')).startsWith('text/html'));
  } else {
    assert.deepStrictEqual([answers0[0].status, answers0[0].body], [404, { error: 'Not found.' }]);
  }
});

t('server: health says which store it is on; an API path that does not exist is a JSON 404, and any other path is the page', async () => {
  for (const p of ['/api/health', '/healthz']) {
    const r = await c('GET', p);
    assert.deepStrictEqual([r.status, r.body], [200, { ok: true, store: 'memory' }], p);
  }
  for (const [m, p] of [['GET', '/api/nope'], ['POST', '/api/nope'], ['GET', '/api/crew'], ['GET', '/api/push/subscribe'], ['DELETE', '/api/crew/abcdefghjk']]) {
    const r = await c(m, p, m === 'GET' ? undefined : {});
    assert.deepStrictEqual([r.status, r.body], [404, { error: 'Not found.' }], `${m} ${p}`);
  }
  if (has('public/index.html')) {
    const deep = await c('GET', '/crew/abcdefghjk');
    assert.ok(deep.status === 200 && String(deep.headers.get('content-type')).startsWith('text/html'), 'a link into the app opens the app');
  }
  if (has('public/sw.js')) {
    const sw = await c('GET', '/sw.js');
    assert.deepStrictEqual([sw.status, sw.headers.get('cache-control'), sw.headers.get('content-type')], [200, 'no-cache', 'text/javascript; charset=utf-8'], 'the service worker is never served stale');
  }
  // An address that will not decode is the caller's mistake: said so, and not logged (it could hold a code).
  const logged = await h.quiet(async () => {
    for (const p of ['/api/crew/%E0%A4%A?day=20', '/api/crew/%zz?day=20']) {
      const r = await c('GET', p);
      assert.deepStrictEqual([r.status, r.body], [400, { error: 'That request could not be read.' }], p);
    }
  });
  assert.deepStrictEqual(logged, []);
});

const WRITES = ['/api/push/subscribe', '/api/push/unsubscribe', '/api/push/status', '/api/push/played', '/api/push/test', '/api/tick', '/api/crew', '/api/crew/join', '/api/crew/leave', '/api/crew/score'];

t('server: writes come from this page - another site’s request is a 403 and a form post a 415, before anything is read, stored or sent', async () => {
  const p = phone();
  const body = { ...SUBSCRIBE(p), name: 'Dana', code: 'abcdefghjk', player: player('Dana'), day: D0, answers: answers(D0) };
  await keep(phone(), { prefs: { hour: 10, nudge: true } }); // a phone the tick would have something for
  const before = store._dump();
  for (const p0 of WRITES) {
    for (const hd of [{ 'Sec-Fetch-Site': 'cross-site' }, { 'Sec-Fetch-Site': 'same-site' }, { Origin: 'https://evil.example' }, { Origin: 'https://beacon.strongtechnicalconsulting.com' }, { Origin: 'null' }]) {
      const r = await c('POST', p0, body, hd);
      assert.deepStrictEqual([r.status, r.body], [403, { error: 'That came from another site.' }], `${p0} ${JSON.stringify(hd)}`);
    }
    for (const type of ['application/x-www-form-urlencoded', 'text/plain', 'multipart/form-data; boundary=x']) {
      const r = await raw(p0, JSON.stringify(body), { 'Content-Type': type });
      assert.deepStrictEqual([r.status, r.body], [415, { error: 'Send JSON.' }], `${p0} ${type}`);
    }
    const bare = await raw(p0, undefined, {});
    assert.strictEqual(bare.status, 415, `${p0} with no body`);
  }
  assert.strictEqual(store._dump(), before);
  assert.strictEqual(sent.length, 0);
  // The page's own request carries its own origin, and a scheduler none at all.
  const host = new URL(h.base).host;
  assert.strictEqual((await c('POST', '/api/push/status', body, { Origin: `http://${host}`, 'Sec-Fetch-Site': 'same-origin' })).status, 200);
  assert.strictEqual((await c('POST', '/api/push/status', body, { 'Sec-Fetch-Site': 'none' })).status, 200);
  assert.strictEqual((await c('POST', '/api/tick', {})).status, 200);
});

t('server: a body that is too big is a 413 and one that will not parse a 400 - with plain words, and neither is written to the log', async () => {
  const p = phone();
  const big = await raw('/api/push/subscribe', JSON.stringify({ ...SUBSCRIBE(p), pad: 'x'.repeat(9000) }), { 'Content-Type': 'application/json' });
  assert.deepStrictEqual([big.status, big.body], [413, { error: 'That is too much to send at once.' }]);
  const logged = await h.quiet(async () => {
    for (const p0 of ['/api/push/subscribe', '/api/crew', '/api/crew/score']) {
      const b = await raw(p0, '{"name": "Zzyzx <script>alert(1)</script>', { 'Content-Type': 'application/json' });
      assert.deepStrictEqual([b.status, b.body], [400, { error: 'That request could not be read.' }]);
      assert.ok(!b.text.includes('Zzyzx') && !b.text.includes('script'));
    }
  });
  assert.deepStrictEqual(logged, []);
  // JSON that is not an object has nothing in it to read.
  for (const text of ['[]', '[1,2]', '{}']) {
    const r = await raw('/api/crew/join', text, { 'Content-Type': 'application/json' });
    assert.deepStrictEqual([r.status, r.body.error], [404, 'No crew has that code.'], text);
    const s = await raw('/api/push/subscribe', text, { 'Content-Type': 'application/json' });
    assert.strictEqual(s.status, 400, text);
  }
  assert.deepStrictEqual(await store.list('subs'), []);
});

t('server: the shared account is mounted like every lab app’s, and nothing in Eyeball asks who you are', async () => {
  const me = await c('GET', '/api/auth/me');
  assert.deepStrictEqual([me.status, me.body.signedIn], [200, false]);
  const src = read('server.js') + read('lib/crews.js') + read('lib/daily.js') + read('lib/push.js');
  assert.ok(read('server.js').includes("mountPath: '/api/auth'"));
  assert.ok(!/requireUser|requireAuth|requireBudget|req\.user\b|anthropic|claude-/i.test(src), 'no account is asked for and no model is called');
});

/* ================================================================== *
 * Alerts: the pieces
 * ================================================================== */

t('push: the push service is one of the browsers’ own, never an address a caller chose; a subscription is its endpoint and two keys and nothing else', async () => {
  for (const ok of ['https://web.push.apple.com/QGX-abc_123', 'https://fcm.googleapis.com/fcm/send/abc:def', 'https://updates.push.services.mozilla.com/wpush/v2/gAAA', 'https://db5p.notify.windows.com/w/?token=abc', 'https://android.googleapis.com/gcm/send/x']) assert.ok(push.endpointOk(ok), ok);
  for (const bad of ['http://fcm.googleapis.com/fcm/send/x', 'https://fcm.googleapis.com:8443/x', `https://user:pw${AT}fcm.googleapis.com/x`, 'https://fcm.googleapis.com.evil.example/x', 'https://evil.example/fcm.googleapis.com', 'https://evilfcm.googleapis.com/x', 'https://notify.windows.com.evil.example/x', 'https://169.254.169.254/latest/meta-data', 'https://localhost/x', 'file:///etc/passwd', 'javascript:alert(1)', '', null, undefined, {}, ['https://fcm.googleapis.com/x', 'y'], `https://fcm.googleapis.com/${'x'.repeat(1000)}`]) assert.ok(!push.endpointOk(bad), String(bad));
  const p = phone();
  assert.deepStrictEqual(push.cleanSubscription({ ...p, extra: 'x', userAgent: 'y' }), { endpoint: p.endpoint, keys: p.keys });
  assert.deepStrictEqual(push.cleanSubscription({ ...p, keys: { ...p.keys, more: 1 } }), { endpoint: p.endpoint, keys: p.keys });
  for (const bad of [null, 'x', {}, { endpoint: p.endpoint }, { ...p, keys: { p256dh: p.keys.p256dh } }, { ...p, keys: { ...p.keys, auth: 5 } }, { ...p, keys: { ...p.keys, p256dh: 'has spaces' } }, { ...p, keys: { ...p.keys, p256dh: 'x'.repeat(121) } }, { ...p, keys: { ...p.keys, auth: 'x'.repeat(41) } }, { ...p, endpoint: 'https://evil.example/x' }, { ...p, keys: { ...p.keys, p256dh: p.keys.p256dh.slice(0, 80) } }, { ...p, keys: { ...p.keys, p256dh: `${p.keys.p256dh}pp` } }, { ...p, keys: { ...p.keys, auth: 'a'.repeat(21) } }, { ...p, keys: { p256dh: 'abc', auth: 'abc' } }]) assert.strictEqual(push.cleanSubscription(bad), null, JSON.stringify(bad));
  // A real pair of keys, as web-push itself would make them, passes.
  const ecdh = crypto.createECDH('prime256v1'); ecdh.generateKeys();
  const realKeys = { p256dh: ecdh.getPublicKey().toString('base64url'), auth: crypto.randomBytes(16).toString('base64url') };
  assert.deepStrictEqual(push.cleanSubscription({ endpoint: p.endpoint, keys: realKeys }), { endpoint: p.endpoint, keys: realKeys });
  assert.ok(/^[0-9a-f]{40}$/.test(push.subId(p.endpoint)) && push.subId(p.endpoint) === push.subId(p.endpoint) && push.subId(p.endpoint) !== push.subId(phone().endpoint));
});

t('push: the signing keys are made once and kept; an alert is a title, a body, a tag and a relative link, signed as Eyeball and dropped by the push service after three hours', async () => {
  const k = await push.keys();
  assert.ok(/^[A-Za-z0-9_-]{87}$/.test(k.publicKey) && /^[A-Za-z0-9_-]{43}$/.test(k.privateKey));
  const point = Buffer.from(k.publicKey, 'base64url');
  assert.deepStrictEqual([point.length, point[0]], [65, 4]); // an uncompressed P-256 point, as pushManager.subscribe wants
  const kept = await store.get('config', 'vapid');
  assert.deepStrictEqual([kept.publicKey, kept.privateKey], [k.publicKey, k.privateKey]);
  assert.deepStrictEqual(await push.keys(), k);
  const key = await c('GET', '/api/push/key');
  assert.deepStrictEqual([key.status, key.headers.get('cache-control'), key.body], [200, 'public, max-age=3600', { key: k.publicKey }], 'the private half never leaves');
  const p = phone();
  const id = await keep(p);
  const doc = { id, ...p };
  assert.strictEqual(await push.send(doc, { title: 'T', body: 'B', tag: 'daily-20', url: './' }), 'sent');
  assert.deepStrictEqual(sent[0].payload, { title: 'T', body: 'B', tag: 'daily-20', url: './' });
  assert.deepStrictEqual(sent[0].sub, { endpoint: p.endpoint, keys: p.keys });
  const o = sent[0].opts;
  assert.deepStrictEqual([o.TTL, o.urgency, o.topic, o.timeout], [10800, 'normal', 'daily-20', 8000]);
  assert.deepStrictEqual(o.vapidDetails, { subject: 'https://challenge.strongtechnicalconsulting.com/eyeball/', publicKey: k.publicKey, privateKey: k.privateKey });
  await push.send(doc, { title: 'T', body: 'B' });
  assert.deepStrictEqual([sent[1].payload.tag, sent[1].payload.url, sent[1].opts.topic], ['eyeball', './', 'eyeball']);
  // The push service says the phone is gone: its record goes too. Any other
  // refusal leaves it, and the log gets the status and nothing of the phone.
  const logged = await h.quiet(async () => {
    pushAnswer = () => 500;
    assert.strictEqual(await push.send(doc, { title: 'T', body: 'B' }), 'failed');
    assert.ok(await store.get('subs', id));
    for (const code of [410, 404]) {
      await keep(p);
      pushAnswer = () => code;
      assert.strictEqual(await push.send(doc, { title: 'T', body: 'B' }), 'gone');
      assert.strictEqual(await store.get('subs', id), null);
    }
  });
  assert.deepStrictEqual(logged, ['[eyeball] push failed: 500']);
});

t('push: a phone’s two choices are an hour of its day and the evening nudge - anything else sent as a choice falls back to 8 AM and on', async () => {
  assert.deepStrictEqual(push.DEFAULT_PREFS, { hour: 8, nudge: true });
  for (const [given, want] of [
    [undefined, { hour: 8, nudge: true }], [null, { hour: 8, nudge: true }], ['x', { hour: 8, nudge: true }], [[], { hour: 8, nudge: true }],
    [{ hour: 0, nudge: false }, { hour: 0, nudge: false }], [{ hour: 23 }, { hour: 23, nudge: true }], [{ hour: 7, nudge: true, extra: 'x' }, { hour: 7, nudge: true }],
    [{ hour: 24 }, { hour: 8, nudge: true }], [{ hour: -1 }, { hour: 8, nudge: true }], [{ hour: 7.5 }, { hour: 8, nudge: true }], [{ hour: NaN }, { hour: 8, nudge: true }],
    [{ hour: '7' }, { hour: 7, nudge: true }], [{ hour: '07' }, { hour: 7, nudge: true }], [{ hour: '' }, { hour: 8, nudge: true }], [{ hour: ' 7' }, { hour: 8, nudge: true }], [{ hour: '7pm' }, { hour: 8, nudge: true }],
    [{ hour: [7] }, { hour: 8, nudge: true }], [{ hour: null }, { hour: 8, nudge: true }], [{ hour: true }, { hour: 8, nudge: true }], [{ hour: { valueOf: 7 } }, { hour: 8, nudge: true }],
    [{ nudge: 'no' }, { hour: 8, nudge: true }], [{ nudge: 0 }, { hour: 8, nudge: true }], [{ nudge: null }, { hour: 8, nudge: true }],
  ]) assert.deepStrictEqual(push.cleanPrefs(given), want, JSON.stringify(given));
  const before = { ...push.DEFAULT_PREFS };
  push.cleanPrefs({ hour: 3 }).hour = 5;
  assert.deepStrictEqual(push.DEFAULT_PREFS, before, 'the defaults are never handed out to be changed');
});

/* ================================================================== *
 * Alerts over HTTP
 * ================================================================== */

t('alerts on and off: a phone hands over its push address, its time zone and its choices; it can ask whether the server still has it, change its mind, try an alert, and be forgotten', async () => {
  const me = client();
  const p = phone('web.push.apple.com');
  const id = push.subId(p.endpoint);
  assert.deepStrictEqual((await me('POST', '/api/push/status', { subscription: p })).body, { on: false, prefs: null });
  const on = await me('POST', '/api/push/subscribe', { ...SUBSCRIBE(p, { prefs: { hour: 7, nudge: false } }), name: 'Dana', email: 'x', userAgent: 'y', sent: { 'daily-20': 1 }, createdAt: '1999', id: 'chosen', lat: 33.95, lon: -84.55 }, { 'User-Agent': 'TestPhone/1.0', Cookie: 'who=me' });
  assert.deepStrictEqual([on.status, on.body], [200, { ok: true, prefs: { hour: 7, nudge: false }, created: true }]);
  const doc = await store.get('subs', id);
  // All that is kept of a phone. No place, no name, no address it called from, nothing about its browser.
  assert.deepStrictEqual(doc, { id, endpoint: p.endpoint, keys: p.keys, tz: NY, prefs: { hour: 7, nudge: false }, lastDay: 0, streak: 0, sent: {}, createdAt: new Date(T0).toISOString(), updatedAt: new Date(T0).toISOString() });
  assert.deepStrictEqual((await me('POST', '/api/push/status', { subscription: p })).body, { on: true, prefs: { hour: 7, nudge: false } });
  // Changing a choice or a zone: the same record, its sent marks and its first day kept.
  await store.merge('subs', id, { sent: { 'daily-20': T0 } });
  nowMs = T0 + 5 * MIN;
  const again = await me('POST', '/api/push/subscribe', SUBSCRIBE(p, { tz: TOKYO, prefs: { hour: 21 } }));
  assert.deepStrictEqual(again.body, { ok: true, prefs: { hour: 21, nudge: true }, created: false });
  const moved = await store.get('subs', id);
  assert.deepStrictEqual([moved.tz, moved.prefs, moved.createdAt, moved.updatedAt, moved.sent], [TOKYO, { hour: 21, nudge: true }, new Date(T0).toISOString(), new Date(T0 + 5 * MIN).toISOString(), { 'daily-20': T0 }]);
  assert.strictEqual((await store.list('subs')).length, 1);
  // A test alert goes to that phone and nobody else, three an hour.
  const tested = await me('POST', '/api/push/test', { subscription: p });
  assert.deepStrictEqual([tested.status, tested.body], [200, { ok: true }]);
  assert.deepStrictEqual([sent.length, sent[0].sub.endpoint, sent[0].payload, sent[0].opts.TTL, sent[0].opts.urgency], [1, p.endpoint, { title: 'Eyeball can reach you', body: 'Alerts are on. You’ll hear from me when each day’s five charts are up.', tag: 'test', url: './' }, 600, 'normal']);
  await me('POST', '/api/push/test', { subscription: p }); await me('POST', '/api/push/test', { subscription: p });
  const fourth = await c('POST', '/api/push/test', { subscription: p });
  assert.deepStrictEqual([fourth.status, fourth.body.error, sent.length], [429, 'That’s three test alerts this hour. Try again later.', 3]);
  // Off: the record is deleted, and asking again is harmless.
  assert.deepStrictEqual((await me('POST', '/api/push/unsubscribe', { subscription: p })).body, { ok: true });
  assert.strictEqual(await store.get('subs', id), null);
  assert.deepStrictEqual((await me('POST', '/api/push/status', { subscription: p })).body, { on: false, prefs: null });
  assert.deepStrictEqual((await me('POST', '/api/push/unsubscribe', { subscription: p })).body, { ok: true });
  const off = await me('POST', '/api/push/test', { subscription: p });
  assert.deepStrictEqual([off.status, off.body.error], [404, 'Alerts are off on this phone. Turn them on first.']);
  // A test alert the push service refuses says what to do about it.
  const q = phone();
  await c('POST', '/api/push/subscribe', SUBSCRIBE(q));
  await h.quiet(async () => {
    pushAnswer = () => 500;
    const failed = await c('POST', '/api/push/test', { subscription: q });
    assert.deepStrictEqual([failed.status, failed.body.error], [502, 'The test alert could not be sent. Try again in a minute.']);
    pushAnswer = () => 410;
    const gone = await c('POST', '/api/push/test', { subscription: q });
    assert.deepStrictEqual([gone.status, gone.body.error], [502, 'This phone’s alert subscription has expired. Turn alerts off and on again.']);
  });
  assert.strictEqual(await store.get('subs', push.subId(q.endpoint)), null);
});

t('alerts: what a phone has played is its own to say - the last day and its streak, as whole numbers in range, the later day standing; anything else counts as "none"', async () => {
  assert.strictEqual(daily.today(), D0);
  const p = phone();
  const id = push.subId(p.endpoint);
  const none = await c('POST', '/api/push/played', { subscription: p, day: D0, streak: 1 });
  assert.deepStrictEqual([none.status, none.body], [404, { error: 'Alerts are off on this phone.' }]);
  assert.strictEqual(await store.get('subs', id), null, 'saying so does not turn alerts on');
  // Said when alerts are turned on, so a phone that has played today is not told today's five are waiting.
  await c('POST', '/api/push/subscribe', SUBSCRIBE(p, { lastDay: D0 - 1, streak: 4 }));
  const state = async () => { const d = await store.get('subs', id); return [d.lastDay, d.streak]; };
  assert.deepStrictEqual(await state(), [D0 - 1, 4]);
  nowMs = T0 + MIN;
  const ok = await c('POST', '/api/push/played', { subscription: p, day: D0, streak: 5, total: 431, name: 'Dana' });
  assert.deepStrictEqual([ok.status, ok.body], [200, { ok: true }]);
  const doc = await store.get('subs', id);
  assert.deepStrictEqual(Object.keys(doc).sort(), ['createdAt', 'endpoint', 'id', 'keys', 'lastDay', 'prefs', 'sent', 'streak', 'tz', 'updatedAt']);
  assert.deepStrictEqual([doc.lastDay, doc.streak, doc.createdAt, doc.updatedAt], [D0, 5, new Date(T0).toISOString(), new Date(T0 + MIN).toISOString()]);
  // An older day arriving late does not wind anything back; the same day again may correct the streak.
  await c('POST', '/api/push/played', { subscription: p, day: D0 - 1, streak: 1 });
  assert.deepStrictEqual(await state(), [D0, 5]);
  await c('POST', '/api/push/played', { subscription: p, day: D0, streak: 6 });
  assert.deepStrictEqual(await state(), [D0, 6]);
  // Tomorrow has begun somewhere east of here; the day after has not begun anywhere.
  for (const day of [D0 + 2, 100000, 100001, 0, -3, 20.5, '21', null, [21], { n: 21 }, true, NaN]) {
    const r = await c('POST', '/api/push/played', { subscription: p, day, streak: 9 });
    assert.deepStrictEqual([r.status, await state()], [200, [D0, 6]], `day ${JSON.stringify(day)}`);
  }
  await c('POST', '/api/push/played', { subscription: p, day: D0 + 1, streak: 7 });
  assert.deepStrictEqual(await state(), [D0 + 1, 7]);
  for (const streak of [-1, 10001, 2.5, '7', null, [7], undefined]) {
    await c('POST', '/api/push/played', { subscription: p, day: D0 + 1, streak });
    assert.deepStrictEqual(await state(), [D0 + 1, 0], `streak ${JSON.stringify(streak)}`);
  }
  await c('POST', '/api/push/played', { subscription: p, day: D0 + 1, streak: 10000 });
  assert.deepStrictEqual(await state(), [D0 + 1, 10000]);
  // Turning alerts on again without saying so (or with nonsense) forgets nothing.
  await c('POST', '/api/push/subscribe', SUBSCRIBE(p));
  assert.deepStrictEqual(await state(), [D0 + 1, 10000]);
  await c('POST', '/api/push/subscribe', SUBSCRIBE(p, { lastDay: 'x', streak: {} }));
  assert.deepStrictEqual(await state(), [D0 + 1, 10000]);
  // A new phone that says something unreadable starts at none.
  for (const [lastDay, streak, want] of [[D0 + 2, 3, [0, 3]], ['19', '3', [0, 0]], [-1, -1, [0, 0]], [D0 + 1, 2, [D0 + 1, 2]], [1, 1, [1, 1]]]) {
    const q = phone();
    assert.strictEqual((await c('POST', '/api/push/subscribe', SUBSCRIBE(q, { lastDay, streak }))).status, 200);
    const d = await store.get('subs', push.subId(q.endpoint));
    assert.deepStrictEqual([d.lastDay, d.streak], want, JSON.stringify([lastDay, streak]));
  }
});

t('alerts: what is refused - a push address that is not a browser’s push service, keys that are not keys, a time zone that is not one - each with a plain reason and nothing stored', async () => {
  const p = phone();
  const SUB_ERR = 'This browser’s alert subscription could not be read. Turn alerts off and on again.';
  for (const sub of [null, 'x', {}, [], { endpoint: 'https://evil.example/hook', keys: p.keys }, { endpoint: 'http://fcm.googleapis.com/x', keys: p.keys }, { endpoint: 'https://169.254.169.254/x', keys: p.keys }, { endpoint: 'https://fcm.googleapis.com.evil.example/x', keys: p.keys }, { endpoint: p.endpoint }, { endpoint: p.endpoint, keys: { p256dh: '<script>', auth: p.keys.auth } }, { endpoint: [p.endpoint], keys: p.keys }, { endpoint: { toString: 'x' }, keys: p.keys }]) {
    for (const p0 of ['/api/push/subscribe', '/api/push/unsubscribe', '/api/push/status', '/api/push/played', '/api/push/test']) {
      const r = await c('POST', p0, { ...SUBSCRIBE(sub), day: D0 });
      assert.deepStrictEqual([r.status, r.body], [400, { error: SUB_ERR }], `${p0} ${JSON.stringify(sub)}`);
    }
  }
  for (const tz of ['Mars/Phobos', 'America/Atlantis', '', undefined, null, 5, ['UTC'], { tz: 'UTC' }, '+05:00', 'UTC+5', 'America/New_York; DROP', '../../etc/passwd', `${'A'.repeat(70)}/B`, '<script>']) {
    const r = await c('POST', '/api/push/subscribe', SUBSCRIBE(p, { tz }));
    assert.deepStrictEqual([r.status, r.body], [400, { error: 'That time zone could not be read.' }], JSON.stringify(tz));
  }
  assert.deepStrictEqual(await store.list('subs'), []);
  // Real zones, and UTC. A zone a browser spells the other way round from
  // this engine's list is still that zone, kept under a name the list has.
  const listed = new Set([...Intl.supportedValuesOf('timeZone'), 'UTC']);
  assert.ok(listed.has(NY) && listed.has(TOKYO) && listed.size > 300);
  for (const tz of [NY, TOKYO, 'UTC', 'Europe/London', 'Australia/Lord_Howe', 'America/Argentina/Buenos_Aires', 'America/Buenos_Aires', 'Asia/Kolkata', 'Asia/Calcutta', 'Europe/Kyiv', 'Europe/Kiev', 'america/new_york']) {
    const q = phone();
    const r = await c('POST', '/api/push/subscribe', SUBSCRIBE(q, { tz }));
    assert.strictEqual(r.status, 200, tz);
    const doc = await store.get('subs', push.subId(q.endpoint));
    if (listed.has(tz)) assert.strictEqual(doc.tz, tz);
    assert.ok(/^[A-Z][A-Za-z_]+(\/[A-Z][A-Za-z_]+){0,2}$/.test(doc.tz), `${tz} was kept as ${doc.tz}`);
    assert.deepStrictEqual(C.zoned(T0, doc.tz), C.zoned(T0, tz), 'and it is the same day and hour there');
    assert.doesNotThrow(() => daily.dueFor(doc, T0), 'the check can tell the time in it');
  }
  assert.strictEqual(daily.cleanZone('america/new_york'), NY);
  // Choices that are not choices fall back to the defaults; nothing odd is kept.
  const r = await raw('/api/push/subscribe', `{"subscription":${JSON.stringify(p)},"tz":"UTC","prefs":{"__proto__":{"nudge":false},"constructor":{"x":1},"hour":"<b>","nudge":"no","extra":"x"}}`, { 'Content-Type': 'application/json' });
  assert.deepStrictEqual([r.status, r.body.prefs], [200, { hour: 8, nudge: true }]);
  assert.deepStrictEqual(Object.keys((await store.get('subs', push.subId(p.endpoint))).prefs).sort(), ['hour', 'nudge']);
  assert.strictEqual({}.nudge, undefined);
});

t('alerts: the limits - five hundred phones in all, ten new phones a day from one address, forty writes and a hundred and twenty reads in ten minutes - each with words for a person', async () => {
  assert.deepStrictEqual(LIMITS, { readsPerIp: 120, readWindowMs: 600000, writesPerIp: 40, writeWindowMs: 600000, testsPerPhone: 3, testWindowMs: 3600000, phonesPerIp: 10, phoneWindowMs: 86400000, maxPhones: 500, crewsPerIp: 5, crewWindowMs: 86400000, maxMembers: 30, maxCrews: 2000 });
  // Ten new phones from one address in a day.
  const me = client();
  const mine = [];
  for (let i = 0; i < 10; i++) { const p = phone(); mine.push(p); assert.strictEqual((await me('POST', '/api/push/subscribe', SUBSCRIBE(p))).status, 200, `phone ${i + 1}`); }
  const eleventh = await me('POST', '/api/push/subscribe', SUBSCRIBE(phone()));
  assert.deepStrictEqual([eleventh.status, eleventh.body], [429, { error: 'Too many phones from here today.' }]);
  assert.strictEqual((await store.list('subs')).length, 10);
  // One it already knows can still change its choices.
  assert.strictEqual((await me('POST', '/api/push/subscribe', SUBSCRIBE(mine[0], { prefs: { hour: 9 } }))).body.created, false);
  // Five hundred phones in all.
  for (let i = 10; i < LIMITS.maxPhones; i++) await keep(phone());
  const full = await c('POST', '/api/push/subscribe', SUBSCRIBE(phone()));
  assert.deepStrictEqual([full.status, full.body], [503, { error: 'Alerts are full for now - Eyeball is a trial with room for a limited number of phones. Everything else still works.' }]);
  assert.strictEqual((await store.list('subs')).length, LIMITS.maxPhones);
  assert.strictEqual((await c('POST', '/api/push/subscribe', SUBSCRIBE(mine[1], { prefs: { hour: 6 } }))).status, 200, 'a phone already in can still change');
  assert.strictEqual((await c('POST', '/api/push/played', { subscription: mine[1], day: D0, streak: 1 })).status, 200);
  assert.strictEqual((await c('POST', '/api/crew', { name: 'Still open', player: player('Dana') })).status, 200, 'everything else still works');
  // One leaves, one can come in.
  await c('POST', '/api/push/unsubscribe', { subscription: mine[2] });
  assert.strictEqual((await c('POST', '/api/push/subscribe', SUBSCRIBE(phone()))).status, 200);
  await wipe('subs');
  // Forty writes in ten minutes from one address, whatever they are.
  const w = client();
  const one = phone();
  const kinds = [['/api/push/unsubscribe', { subscription: one }], ['/api/push/played', { subscription: one, day: D0 }], ['/api/crew/join', { code: 'abcdefghjk', player: player('Sam') }], ['/api/crew/leave', {}]];
  for (let i = 0; i < 40; i++) assert.notStrictEqual((await w('POST', ...kinds[i % kinds.length])).status, 429, `write ${i + 1}`);
  for (const [p0, body] of [...kinds, ['/api/push/subscribe', SUBSCRIBE(one)], ['/api/push/test', { subscription: one }], ['/api/crew', { name: 'One more', player: player('Sam') }], ['/api/crew/score', {}]]) {
    const r = await w('POST', p0, body);
    assert.deepStrictEqual([r.status, r.body], [429, { error: 'That’s a lot from here. Wait a minute and try again.' }], p0);
  }
  assert.deepStrictEqual(await store.list('subs'), []);
  assert.strictEqual((await w('GET', '/api/crew/abcdefghjk?day=20')).status, 404, 'reads are counted apart');
  assert.strictEqual((await w('POST', '/api/tick', {})).status, 200, 'and the tick is not counted at all: it holds itself back');
  // A hundred and twenty reads.
  const rd = client();
  for (let i = 0; i < 120; i++) assert.strictEqual((await rd(i % 2 ? 'GET' : 'POST', i % 2 ? '/api/crew/abcdefghjk?day=20' : '/api/push/status', i % 2 ? undefined : { subscription: one })).status, i % 2 ? 404 : 200, `read ${i + 1}`);
  for (const [m, p0, body] of [['GET', '/api/crew/abcdefghjk?day=20'], ['POST', '/api/push/status', { subscription: one }]]) {
    const r = await rd(m, p0, body);
    assert.deepStrictEqual([r.status, r.body], [429, { error: 'That’s a lot from here. Wait a minute and try again.' }], p0);
  }
  assert.strictEqual((await c('POST', '/api/push/status', { subscription: one })).status, 200, 'another address is not held up');
  // An IPv6 address is counted by its /64, so one phone cannot walk through its own block.
  for (let i = 0; i < 120; i++) await h.call('GET', '/api/crew/abcdefghjk?day=20', undefined, { 'X-Forwarded-For': `2001:db8:ffff:1:${(i + 1).toString(16)}:0:0:1` });
  assert.strictEqual((await h.call('GET', '/api/crew/abcdefghjk?day=20', undefined, { 'X-Forwarded-For': '2001:db8:ffff:1:aaaa:0:0:1' })).status, 429);
  assert.strictEqual((await h.call('GET', '/api/crew/abcdefghjk?day=20', undefined, { 'X-Forwarded-For': '2001:db8:ffff:2:aaaa:0:0:1' })).status, 404);
});

/* ================================================================== *
 * The daily tick
 * ================================================================== */

const keysDue = (doc, ms) => daily.dueFor(doc, ms).map((d) => d.key);
const DEFAULT_BODY = 'Five charts, about a minute. How sharp is your eye today?';

t('the daily alert comes at the hour the phone chose, on the phone’s own clock: 8 AM in New York is 1 PM UTC, and 8 AM in Tokyo is already the next day’s game', async () => {
  const ny = subDoc(phone(), { tz: NY });
  assert.deepStrictEqual(keysDue(ny, at('2027-01-11T12:59:59Z')), [], '7:59 AM: not yet');
  assert.deepStrictEqual(keysDue(ny, at('2027-01-11T13:00:00Z')), ['daily-20']);
  assert.deepStrictEqual(daily.dueFor(ny, at('2027-01-11T13:00:00Z'))[0].msg, { title: 'Eyeball #20 is up', body: DEFAULT_BODY, tag: 'daily-20', url: './' });
  // Tokyo is nine hours ahead: at 11 PM UTC on the 11th it is 8 AM on the 12th there, day 21.
  const tokyo = subDoc(phone(), { tz: TOKYO });
  assert.strictEqual(daily.today(), D0);
  assert.deepStrictEqual(keysDue(tokyo, at('2027-01-11T22:59:59Z')), []);
  assert.deepStrictEqual(daily.dueFor(tokyo, at('2027-01-11T23:00:00Z')).map((d) => [d.key, d.msg.title]), [['daily-21', 'Eyeball #21 is up']]);
  assert.deepStrictEqual(keysDue(ny, at('2027-01-11T23:00:00Z')), [], 'and 6 PM in New York: nothing');
  // Another hour, another zone: 9 PM in Tokyo, 6 AM in London, noon UTC.
  assert.deepStrictEqual(keysDue(subDoc(phone(), { tz: TOKYO, prefs: { hour: 21, nudge: true } }), at('2027-01-11T12:00:00Z')), ['daily-20']);
  assert.deepStrictEqual(keysDue(subDoc(phone(), { tz: 'Europe/London', prefs: { hour: 6, nudge: true } }), at('2027-01-11T06:30:00Z')), ['daily-20']);
  assert.deepStrictEqual(keysDue(subDoc(phone(), { tz: 'UTC', prefs: { hour: 12, nudge: true } }), at('2027-01-11T12:00:00Z')), ['daily-20']);
  // A zone on the half hour, and one the far side of the date line.
  assert.deepStrictEqual(keysDue(subDoc(phone(), { tz: 'Asia/Kolkata' }), at('2027-01-11T02:30:00Z')), ['daily-20'], '8:00 AM in India is 2:30 UTC');
  assert.deepStrictEqual(keysDue(subDoc(phone(), { tz: 'Asia/Kolkata' }), at('2027-01-11T02:29:00Z')), []);
  assert.deepStrictEqual(keysDue(subDoc(phone(), { tz: 'Pacific/Kiritimati' }), at('2027-01-10T18:00:00Z')), ['daily-20'], 'UTC+14: the 11th starts there while it is still the 10th in UTC');
  assert.deepStrictEqual(keysDue(subDoc(phone(), { tz: 'Pacific/Pago_Pago' }), at('2027-01-11T19:00:00Z')), ['daily-20'], 'UTC-11');
});

t('the daily alert is due for two hours from its hour, so a check that runs late still sends it - but never past midnight, and never before day 1', async () => {
  const ny = subDoc(phone(), { tz: NY });
  for (const [iso, due] of [['2027-01-11T12:45:00Z', false], ['2027-01-11T13:00:00Z', true], ['2027-01-11T13:47:00Z', true], ['2027-01-11T14:59:59Z', true], ['2027-01-11T15:00:00Z', false], ['2027-01-11T20:00:00Z', false]]) {
    assert.deepStrictEqual(keysDue(ny, at(iso)), due ? ['daily-20'] : [], iso);
  }
  // 11 PM means 11 PM: at midnight it is another day, whose alert comes at its own 11 PM.
  const late = subDoc(phone(), { tz: NY, prefs: { hour: 23, nudge: true } });
  assert.deepStrictEqual(keysDue(late, at('2027-01-12T03:59:00Z')), [], '10:59 PM');
  assert.deepStrictEqual(keysDue(late, at('2027-01-12T04:00:00Z')), ['daily-20']);
  assert.deepStrictEqual(keysDue(late, at('2027-01-12T04:59:59Z')), ['daily-20']);
  assert.deepStrictEqual(keysDue(late, at('2027-01-12T05:00:00Z')), [], 'midnight');
  assert.deepStrictEqual(keysDue(late, at('2027-01-12T05:59:00Z')), []);
  // Midnight as the chosen hour is the first two hours of the day.
  const first = subDoc(phone(), { tz: NY, prefs: { hour: 0, nudge: true } });
  assert.deepStrictEqual([keysDue(first, at('2027-01-11T04:59:00Z')), keysDue(first, at('2027-01-11T05:00:00Z')), keysDue(first, at('2027-01-11T06:59:00Z')), keysDue(first, at('2027-01-11T07:00:00Z'))], [[], ['daily-20'], ['daily-20'], []]);
  // The night the clocks go forward there is no 2 AM in New York: 1:59 is followed by 3:00, and the alert comes then.
  const two = subDoc(phone(), { tz: NY, prefs: { hour: 2, nudge: true } });
  assert.deepStrictEqual([keysDue(two, at('2027-03-14T06:59:00Z')), keysDue(two, at('2027-03-14T07:00:00Z')), keysDue(two, at('2027-03-14T08:00:00Z'))], [[], ['daily-82'], []]);
  // The game begins on 23 December 2026, wherever the phone is.
  assert.strictEqual(C.LAUNCH, '2026-12-23');
  assert.deepStrictEqual(keysDue(ny, at('2026-12-22T13:00:00Z')), [], 'the day before day 1');
  assert.deepStrictEqual(daily.dueFor(ny, at('2026-12-23T13:00:00Z')).map((d) => d.msg.title), ['Eyeball #1 is up']);
  assert.deepStrictEqual(keysDue(subDoc(phone(), { tz: TOKYO }), at('2026-12-22T23:00:00Z')), ['daily-1'], 'day 1 starts in Tokyo while it is still the 22nd in UTC');
});

t('the daily alert is not sent to a phone that has played today, and it speaks of a streak only while the streak is alive and two days or more', async () => {
  const when = at('2027-01-11T13:00:00Z');
  const body = (over) => { const d = daily.dueFor(subDoc(phone(), over), when); return d.length ? d[0].msg.body : null; };
  assert.strictEqual(body({ lastDay: D0 }), null, 'played today');
  assert.strictEqual(body({ lastDay: D0 + 1 }), null, 'played "tomorrow": its clock is ahead of the zone it gave');
  assert.strictEqual(body({ lastDay: D0 - 1, streak: 4 }), 'Five charts, about a minute. Your streak is 4 days.');
  assert.strictEqual(body({ lastDay: D0 - 1, streak: 2 }), 'Five charts, about a minute. Your streak is 2 days.');
  assert.strictEqual(body({ lastDay: D0 - 1, streak: 10000 }), 'Five charts, about a minute. Your streak is 10000 days.');
  assert.strictEqual(body({ lastDay: D0 - 1, streak: 1 }), DEFAULT_BODY, 'one day is not a streak');
  assert.strictEqual(body({ lastDay: D0 - 1, streak: 0 }), DEFAULT_BODY);
  assert.strictEqual(body({ lastDay: D0 - 2, streak: 9 }), DEFAULT_BODY, 'missed yesterday: the streak is over');
  assert.strictEqual(body({ lastDay: 0, streak: 9 }), DEFAULT_BODY, 'never played');
  // A record with something odd in it is read as "none", not passed on.
  for (const over of [{ lastDay: 'x', streak: 'y' }, { lastDay: null, streak: null }, { lastDay: D0 - 1, streak: '<b>' }, { lastDay: D0 - 1, streak: 3.5 }, { lastDay: -1, streak: -1 }, { prefs: null }]) assert.strictEqual(body(over), DEFAULT_BODY, JSON.stringify(over));
  // On day 1 nobody has a streak, whatever a phone says.
  assert.strictEqual(daily.dueFor(subDoc(phone(), { lastDay: 0, streak: 5 }), at('2026-12-23T13:00:00Z'))[0].msg.body, DEFAULT_BODY);
  // Over HTTP: the page says a day is done, and the phone is left alone for that day.
  const [a, b] = [phone(), phone()];
  for (const p of [a, b]) await c('POST', '/api/push/subscribe', SUBSCRIBE(p, { lastDay: D0 - 1, streak: 3 }));
  nowMs = at('2027-01-11T12:50:00Z');
  assert.strictEqual((await c('POST', '/api/push/played', { subscription: a, day: D0, streak: 4 })).status, 200);
  assert.deepStrictEqual(await tickAt(when), { ok: true, phones: 2, checked: 2, sent: 1, gone: 0 });
  assert.deepStrictEqual(sent.map((s) => [s.sub.endpoint, s.payload.body]), [[b.endpoint, 'Five charts, about a minute. Your streak is 3 days.']]);
  // Tomorrow it is told again, with the streak it earned.
  sent.length = 0;
  assert.deepStrictEqual(await tickAt(when + DAY), { ok: true, phones: 2, checked: 2, sent: 2, gone: 0 });
  assert.deepStrictEqual(sent.map((s) => [s.sub.endpoint, s.payload.title, s.payload.body]).sort(), [[a.endpoint, 'Eyeball #21 is up', 'Five charts, about a minute. Your streak is 4 days.'], [b.endpoint, 'Eyeball #21 is up', DEFAULT_BODY]].sort());
});

t('the nudge: at 8 or 9 in the evening, to a phone with a streak of two or more that it has not yet kept today - if it left the nudge on and its daily alert is not an evening one', async () => {
  const run = { tz: NY, lastDay: D0 - 1, streak: 5 };
  const eight = at('2027-01-12T01:00:00Z'); // 8 PM on the 11th in New York - and already the 12th in UTC
  assert.deepStrictEqual(daily.dueFor(subDoc(phone(), run), eight), [{ key: 'nudge-20', msg: { title: 'Your 5-day streak ends tonight', body: 'Today’s five charts take about a minute.', tag: 'nudge-20', url: './' } }]);
  for (const [iso, due] of [['2027-01-12T00:59:59Z', false], ['2027-01-12T01:00:00Z', true], ['2027-01-12T02:00:00Z', true], ['2027-01-12T02:59:59Z', true], ['2027-01-12T03:00:00Z', false], ['2027-01-12T04:30:00Z', false], ['2027-01-11T18:00:00Z', false]]) {
    assert.deepStrictEqual(keysDue(subDoc(phone(), run), at(iso)), due ? ['nudge-20'] : [], iso);
  }
  for (const [over, why] of [
    [{ lastDay: D0 }, 'played today'], [{ lastDay: D0 + 1 }, 'played ahead'], [{ lastDay: D0 - 2 }, 'the streak is already over'], [{ lastDay: 0 }, 'never played'],
    [{ streak: 1 }, 'one day is not a streak'], [{ streak: 0 }, 'no streak'], [{ streak: 'x' }, 'no streak that can be read'],
    [{ prefs: { hour: 8, nudge: false } }, 'the nudge is off'],
    [{ prefs: { hour: 19, nudge: true } }, 'its daily alert came an hour ago'], [{ prefs: { hour: 20, nudge: true } }, 'its daily alert is this hour'], [{ prefs: { hour: 23, nudge: true } }, 'its daily alert is still to come'],
  ]) {
    assert.ok(!keysDue(subDoc(phone(), { ...run, ...over }), eight).includes('nudge-20'), why);
  }
  assert.deepStrictEqual(keysDue(subDoc(phone(), { ...run, prefs: { hour: 18, nudge: true } }), eight), ['nudge-20'], '6 PM is early enough');
  assert.deepStrictEqual(keysDue(subDoc(phone(), { ...run, prefs: { hour: 20, nudge: true } }), eight), ['daily-20'], 'an evening phone gets its daily alert, and that is all');
  // A whole day, a check every fifteen minutes: the daily alert in the morning, one nudge in the evening, nothing else.
  const p = phone();
  const id = await keep(p, run);
  const day = [];
  for (let ms = at('2027-01-11T05:00:00Z'); ms < at('2027-01-12T05:00:00Z'); ms += 15 * MIN) {
    nowMs = ms;
    const r = await daily.tick();
    assert.ok(r.ok, 'fifteen minutes apart is never skipped');
    if (r.sent) day.push([new Date(ms).toISOString().slice(11, 16), sent[sent.length - 1].payload.title]);
  }
  assert.deepStrictEqual(day, [['13:00', 'Eyeball #20 is up'], ['01:00', 'Your 5-day streak ends tonight']]);
  assert.deepStrictEqual((await store.get('subs', id)).sent, { 'daily-20': at('2027-01-11T13:00:00Z'), 'nudge-20': at('2027-01-12T01:00:00Z') });
  assert.ok(sent.every((s) => s.opts.TTL === 3 * 3600 && s.opts.urgency === 'normal' && s.payload.url === './'));
});

t('one check over every phone: each alert goes out once however often the check runs, at most one check a minute, and what is kept of it is a mark per alert for four days', async () => {
  const when = at('2027-01-11T13:00:00Z');
  const [a, b, d, e] = [phone(), phone('web.push.apple.com'), phone(), phone()];
  const ids = [await keep(a), await keep(b, { sent: { 'daily-15': when - 5 * DAY, 'daily-19': when - DAY, 'nudge-19': when - 4 * DAY + MIN } }), await keep(d, { lastDay: D0 }), await keep(e, { tz: TOKYO })];
  nowMs = when;
  assert.deepStrictEqual(await daily.tick(), { ok: true, phones: 4, checked: 4, sent: 2, gone: 0 });
  assert.deepStrictEqual(sent.map((s) => s.sub.endpoint).sort(), [a.endpoint, b.endpoint].sort());
  assert.ok(sent.every((s) => s.payload.title === 'Eyeball #20 is up' && s.payload.tag === 'daily-20' && s.opts.topic === 'daily-20' && s.opts.TTL === 10800 && s.opts.urgency === 'normal'));
  // Again at once: nothing runs. A minute later: it runs and sends nothing twice.
  assert.deepStrictEqual(await daily.tick(), { skipped: true });
  nowMs += 54 * 1000; assert.deepStrictEqual(await daily.tick(), { skipped: true });
  nowMs += 2 * 1000; assert.deepStrictEqual(await daily.tick(), { ok: true, phones: 4, checked: 4, sent: 0, gone: 0 });
  nowMs += 15 * MIN; assert.deepStrictEqual(await daily.tick(), { ok: true, phones: 4, checked: 4, sent: 0, gone: 0 });
  nowMs += 15 * MIN; assert.deepStrictEqual(await daily.tick(), { ok: true, phones: 4, checked: 4, sent: 0, gone: 0 });
  assert.strictEqual(sent.length, 2);
  assert.deepStrictEqual((await store.get('subs', ids[0])).sent, { 'daily-20': when });
  assert.deepStrictEqual((await store.get('subs', ids[1])).sent, { 'daily-19': when - DAY, 'nudge-19': when - 4 * DAY + MIN, 'daily-20': when }, 'a mark older than four days is dropped when the next is written');
  assert.deepStrictEqual([(await store.get('subs', ids[2])).sent, (await store.get('subs', ids[3])).sent], [{}, {}]);
  // A mark changes nothing else on the record.
  const { sent: _marks, ...rest } = await store.get('subs', ids[0]);
  const { sent: _none, ...was } = { id: ids[0], ...subDoc(a) };
  assert.deepStrictEqual(rest, was);
  assert.strictEqual(daily.safeKey('daily-20'), 'daily-20');
  assert.strictEqual(daily.safeKey('a.b/c d'), 'a_b_c_d', 'a mark’s name is one the store will take');
});

t('the check over HTTP: anyone may call it, it answers with counts and nothing about any phone, twice inside a minute is skipped, and it sends each alert once', async () => {
  const p = phone('web.push.apple.com');
  assert.strictEqual((await c('POST', '/api/push/subscribe', SUBSCRIBE(p, { tz: TOKYO, prefs: { hour: 0 } }))).status, 200);
  // Midnight in Tokyo, as day 21 begins there.
  const r = await c('POST', '/api/tick', {});
  assert.deepStrictEqual([r.status, r.body, r.headers.get('cache-control')], [200, { ok: true, phones: 1, checked: 1, sent: 1, gone: 0 }, 'no-store']);
  assert.ok(!r.text.includes('apple') && !r.text.includes('Tokyo'));
  assert.deepStrictEqual([sent.length, sent[0].sub.endpoint, sent[0].payload], [1, p.endpoint, { title: 'Eyeball #21 is up', body: DEFAULT_BODY, tag: 'daily-21', url: './' }]);
  const again = await c('POST', '/api/tick', {});
  assert.deepStrictEqual([again.status, again.body, again.headers.get('cache-control')], [200, { skipped: true }, 'no-store']);
  nowMs += 30 * 1000;
  assert.deepStrictEqual((await c('POST', '/api/tick', { phones: 'all', force: true })).body, { skipped: true }, 'nothing a caller sends changes that');
  nowMs += 15 * MIN;
  assert.deepStrictEqual((await c('POST', '/api/tick', {})).body, { ok: true, phones: 1, checked: 1, sent: 0, gone: 0 });
  assert.strictEqual(sent.length, 1);
  // A scheduler's request is the same request: no cookie, no key, an empty JSON body.
  nowMs += 15 * MIN;
  const bare = await raw('/api/tick', '{}', { 'Content-Type': 'application/json' });
  assert.deepStrictEqual([bare.status, bare.body], [200, { ok: true, phones: 1, checked: 1, sent: 0, gone: 0 }]);
});

t('a push that fails is not marked, so the next check tries again; a phone the push service says is gone is forgotten; one phone that cannot be worked out does not stop the others', async () => {
  const when = at('2027-01-11T13:00:00Z');
  const [a, b, d] = [phone(), phone(), phone()];
  const ids = [await keep(a), await keep(b), await keep(d)];
  nowMs = when;
  const logged = await h.quiet(async () => {
    pushAnswer = (sub) => (sub.endpoint === a.endpoint ? 503 : sub.endpoint === b.endpoint ? 410 : null);
    assert.deepStrictEqual(await daily.tick(), { ok: true, phones: 3, checked: 3, sent: 1, gone: 1 });
  });
  assert.deepStrictEqual(logged, ['[eyeball] push failed: 503']);
  assert.strictEqual(await store.get('subs', ids[1]), null);
  assert.deepStrictEqual([(await store.get('subs', ids[0])).sent, (await store.get('subs', ids[2])).sent], [{}, { 'daily-20': when }]);
  // Fifteen minutes on the push service is well again: the one that failed gets its alert, still inside its two hours.
  pushAnswer = () => null;
  sent.length = 0;
  nowMs += 15 * MIN;
  assert.deepStrictEqual(await daily.tick(), { ok: true, phones: 2, checked: 2, sent: 1, gone: 0 });
  assert.deepStrictEqual(sent.map((s) => s.sub.endpoint), [a.endpoint]);
  assert.deepStrictEqual((await store.get('subs', ids[0])).sent, { 'daily-20': when + 15 * MIN });
  // A phone turned off between the read and the write is not written back.
  const g = phone();
  const gid = await keep(g);
  pushAnswer = (sub) => { if (sub.endpoint === g.endpoint) store.remove('subs', gid); return null; };
  nowMs += 15 * MIN;
  assert.deepStrictEqual(await daily.tick(), { ok: true, phones: 3, checked: 3, sent: 1, gone: 0 });
  assert.strictEqual(await store.get('subs', gid), null);
  pushAnswer = () => null;
  // A record with a zone no clock knows (it could not have come in through the door) is skipped with one line.
  await wipe('subs');
  const [x, y, z] = [phone(), phone(), phone()];
  await keep(x); await keep(y, { tz: 'Mars/Phobos' }); await keep(z);
  sent.length = 0;
  const lines = await h.quiet(async () => { assert.deepStrictEqual(await tickAt(when), { ok: true, phones: 3, checked: 3, sent: 2, gone: 0 }); });
  assert.deepStrictEqual(lines, ['[eyeball] tick: could not work out alerts']);
  assert.deepStrictEqual(sent.map((s) => s.sub.endpoint).sort(), [x.endpoint, z.endpoint].sort());
});

t('a check that runs long stops at forty seconds and the next one carries on from there, so a busy hour is worked through over a few checks and nobody is told twice', async () => {
  const when = at('2027-01-11T13:00:00Z');
  const five = [phone(), phone(), phone(), phone(), phone()];
  for (const p of five) await keep(p);
  const order = five.map((p) => p.endpoint).sort((a, b) => push.subId(a).localeCompare(push.subId(b)));
  const realTimer = daily.timer.now;
  let fake = 0;
  daily.timer.now = () => { fake += 15000; return fake; }; // each look at the clock is fifteen seconds on
  try {
    assert.strictEqual(daily.BUDGET_MS, 40000);
    nowMs = when;
    assert.deepStrictEqual(await daily.tick(), { ok: true, phones: 5, checked: 2, sent: 2, gone: 0 });
    nowMs += 15 * MIN; assert.deepStrictEqual(await daily.tick(), { ok: true, phones: 5, checked: 2, sent: 2, gone: 0 });
    nowMs += 15 * MIN; assert.deepStrictEqual(await daily.tick(), { ok: true, phones: 5, checked: 2, sent: 1, gone: 0 });
    assert.deepStrictEqual(sent.map((s) => s.sub.endpoint), order, 'each phone once, in turn');
    daily.timer.now = realTimer;
    nowMs += 15 * MIN; assert.deepStrictEqual(await daily.tick(), { ok: true, phones: 5, checked: 5, sent: 0, gone: 0 });
  } finally { daily.timer.now = realTimer; }
  assert.strictEqual(sent.length, 5);
  // Five hundred phones is the most there can be, and a check reads them all.
  assert.strictEqual(daily.MAX_PHONES, 500);
  await wipe('subs');
  for (let i = 0; i < 500; i++) await keep(phone(), { lastDay: i % 2 ? D0 : 0 });
  sent.length = 0;
  assert.deepStrictEqual(await tickAt(when), { ok: true, phones: 500, checked: 500, sent: 250, gone: 0 });
  assert.strictEqual(new Set(sent.map((s) => s.sub.endpoint)).size, 250);
});

/* ================================================================== *
 * Crews
 * ================================================================== */

const NAME_ERR = 'Use up to 16 letters, numbers or spaces for a name.';
const CREW_NAME_ERR = 'Use up to 24 letters, numbers or spaces for the crew’s name.';
const NO_CREW = 'No crew has that code.';
const NOT_MEMBER = 'Only a member of that crew can do that.';
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');

t('a crew: one person makes it and gets a ten-letter code; what is kept is its name, who is in it by a made-up id, and a hash of each phone’s secret - never the secret', async () => {
  const dana = player('Dana');
  const made = await c('POST', '/api/crew', { name: '  Chart   Club ', player: dana, code: 'abcdefghjk', members: { x: 1 }, createdAt: '1999' }, { 'User-Agent': 'TestPhone/1.0', Cookie: 'who=me' });
  assert.deepStrictEqual([made.status, Object.keys(made.body).sort(), made.body.name], [200, ['code', 'name'], 'Chart Club']);
  const code = made.body.code;
  assert.ok(/^[abcdefghjkmnpqrstuvwxyz23456789]{10}$/.test(code) && code !== 'abcdefghjk' && C.cleanCode(code) === code, code);
  const doc = await store.get('crews', code);
  assert.deepStrictEqual(doc, { id: code, name: 'Chart Club', createdAt: new Date(T0).toISOString(), members: { [dana.id]: { name: 'Dana', key: sha(dana.secret), joinedAt: new Date(T0).toISOString() } } });
  assert.ok(!store._dump().includes(dana.secret));
  // Codes are drawn, not counted: a thousand of them, all different, none with a letter that reads as another.
  assert.strictEqual(crews.ALPHABET, 'abcdefghjkmnpqrstuvwxyz23456789');
  const drawn = new Set();
  for (let i = 0; i < 1000; i++) drawn.add(crews.newCode());
  assert.strictEqual(drawn.size, 1000);
  assert.ok([...drawn].every((x) => /^[a-hjkmnp-z2-9]{10}$/.test(x) && C.cleanCode(x) === x));
  assert.ok(new Set([...drawn].join('')).size === 31, 'every letter of the alphabet turns up');
  assert.ok(/crypto\.randomInt\(/.test(read('lib/crews.js')) && !/Math\.random/.test(read('lib/crews.js')), 'a code is drawn with the system’s own dice');
  // A second crew by the same person is another crew.
  const other = await makeCrew('Second', dana);
  assert.notStrictEqual(other, code);
  assert.strictEqual((await store.list('crews')).length, 2);
});

t('joining: the code is all it takes; joining again from the same phone only changes the name shown; the same id with another secret is somebody else and is refused', async () => {
  const [dana, sam] = [player('Dana'), player('Sam')];
  const code = await makeCrew('Chart Club', dana);
  nowMs = T0 + HOUR;
  // A code as people pass it on: capitals, spaces, a dash.
  const spoken = `${code.slice(0, 5).toUpperCase()}-${code.slice(5)} `;
  const joined = await c('POST', '/api/crew/join', { code: spoken, player: sam });
  assert.deepStrictEqual([joined.status, joined.body], [200, { code, name: 'Chart Club' }]);
  let doc = await store.get('crews', code);
  assert.deepStrictEqual(Object.keys(doc.members).sort(), [dana.id, sam.id].sort());
  assert.deepStrictEqual(doc.members[sam.id], { name: 'Sam', key: sha(sam.secret), joinedAt: new Date(T0 + HOUR).toISOString() });
  assert.deepStrictEqual(doc.members[dana.id].joinedAt, new Date(T0).toISOString());
  // Again, with a new name: still two members, joined when they first joined.
  nowMs = T0 + 2 * HOUR;
  const renamed = await c('POST', '/api/crew/join', { code, player: { ...sam, name: 'Sam the Sharp' } });
  assert.deepStrictEqual([renamed.status, renamed.body], [200, { code, name: 'Chart Club' }]);
  doc = await store.get('crews', code);
  assert.deepStrictEqual([Object.keys(doc.members).length, doc.members[sam.id]], [2, { name: 'Sam the Sharp', key: sha(sam.secret), joinedAt: new Date(T0 + HOUR).toISOString() }]);
  // Somebody who has learned an id but not its secret.
  const before = store._dump();
  for (const p of [{ ...sam, secret: `X${sam.secret.slice(1)}`, name: 'Not Sam' }, { ...dana, secret: sam.secret, name: 'Not Dana' }]) {
    const r = await c('POST', '/api/crew/join', { code, player: p });
    assert.deepStrictEqual([r.status, r.body], [403, { error: NOT_MEMBER }]);
  }
  assert.strictEqual(store._dump(), before);
  // A code nobody has, and things that are not codes.
  for (const bad of ['abcdefghjk', code.slice(0, 9), `${code}a`, code.replace(/.$/, '0'), '', null, undefined, 5, [code], { code }]) {
    const r = await c('POST', '/api/crew/join', { code: bad, player: player('Lost') });
    assert.deepStrictEqual([r.status, r.body], [404, { error: NO_CREW }], JSON.stringify(bad));
  }
  assert.strictEqual(store._dump(), before);
});

t('names: up to 16 letters, numbers and spaces for a player, 24 for a crew - a link, an address or markup is refused, and nothing is kept of it', async () => {
  const dana = player('Dana');
  const code = await makeCrew('Chart Club', dana);
  const before = store._dump();
  const bad = ['', '   ', 'x'.repeat(17), 'http://evil.example', 'https://evil.example/a', 'evil.example', 'www.evil.example', `dana${AT}example.com`, `${AT}dana`, 'call 555-0100 now!', 'a/b', 'a:b', '<b>Dana</b>', '<script>', 'Dana;--', 'Dana\u202Eanad', 'Dana 🎯', 'a_b', 5, null, undefined, ['Dana'], { name: 'Dana' }, true];
  for (const name of bad) {
    // A crew's name has room for 24, so its too-long is longer.
    const asCrew = await c('POST', '/api/crew', { name: name === 'x'.repeat(17) ? 'x'.repeat(25) : name, player: player('Fine') });
    assert.deepStrictEqual([asCrew.status, asCrew.body], [400, { error: CREW_NAME_ERR }], JSON.stringify(name));
    const tries = [
      await c('POST', '/api/crew', { name: 'Fine', player: { ...player(), name } }),
      await c('POST', '/api/crew/join', { code, player: { ...player(), name } }),
      await c('POST', '/api/crew/join', { code, player: { ...dana, name } }),
    ];
    for (const r of tries) assert.deepStrictEqual([r.status, r.body], [400, { error: NAME_ERR }], JSON.stringify(name));
  }
  assert.strictEqual(store._dump(), before);
  // Names people have.
  for (const [given, kept] of [['Dana', 'Dana'], ['  Sam   Q  ', 'Sam Q'], ['Zoë', 'Zoë'], ['Zoe\u0308', 'Zoë'], ['Sam’s eye', 'Sam’s eye'], ["Dana's crew", "Dana's crew"], ['Ana-Li 2', 'Ana-Li 2'], ['x'.repeat(16), 'x'.repeat(16)], ['図表クラブ 2', '図表クラブ 2'], ['Клуб 7', 'Клуб 7']]) {
    const p = { ...player(), name: given };
    const r = await c('POST', '/api/crew', { name: given, player: p });
    assert.deepStrictEqual([r.status, r.body.name], [200, kept], given);
    assert.strictEqual((await store.get('crews', r.body.code)).members[p.id].name, kept);
  }
  const long = await c('POST', '/api/crew', { name: 'Sales Insights Team East', player: player('Dana') });
  assert.deepStrictEqual([long.status, long.body.name, long.body.name.length], [200, 'Sales Insights Team East', 24]);
});

t('a player is an id and a secret the phone made up: anything else in their place is refused on every crew route, with nothing stored and nothing sent back of it', async () => {
  const dana = player('Dana');
  const code = await makeCrew('Chart Club', dana);
  const before = store._dump();
  const good = player('Sam');
  const bad = [
    undefined, null, 'x', 5, [], {}, { id: good.id }, { secret: good.secret },
    { ...good, id: 'short' }, { ...good, id: 'x'.repeat(15) }, { ...good, id: 'x'.repeat(33) }, { ...good, id: good.id.toUpperCase() }, { ...good, id: `${good.id.slice(0, -1)}_` }, { ...good, id: `${good.id.slice(0, -1)}.` }, { ...good, id: '__proto__xxxxxxxxxxx' }, { ...good, id: 12345678901234567890 }, { ...good, id: [good.id] }, { ...good, id: null },
    { ...good, secret: 'k'.repeat(23) }, { ...good, secret: 'k'.repeat(65) }, { ...good, secret: `${'k'.repeat(30)} ` }, { ...good, secret: `${'k'.repeat(30)}+/=` }, { ...good, secret: 123456789012345678901234 }, { ...good, secret: [good.secret] }, { ...good, secret: null },
  ];
  for (const p of bad) {
    for (const [p0, body] of [['/api/crew', { name: 'Fine', player: p }], ['/api/crew/join', { code, player: p }], ['/api/crew/leave', { code, player: p }], ['/api/crew/score', { code, player: p, day: D0, answers: answers(D0) }]]) {
      const r = await c('POST', p0, body);
      assert.deepStrictEqual([r.status, r.body], [400, { error: 'This phone’s player could not be read.' }], `${p0} ${JSON.stringify(p)}`);
    }
  }
  assert.strictEqual(store._dump(), before);
  // The shortest and the longest that are taken.
  for (const p of [{ id: 'a1'.repeat(8), secret: 'Ab-_'.repeat(6), name: 'Short' }, { id: 'z9'.repeat(16), secret: 'Zy_-'.repeat(16), name: 'Long' }]) {
    players.push(p);
    assert.strictEqual((await c('POST', '/api/crew/join', { code, player: p })).status, 200, p.name);
  }
});

t('a score is worked out by the server from the day’s five answers, with the same rules the page runs - a phone cannot send a score, only answers', async () => {
  const [dana, sam, lee] = [player('Dana'), player('Sam'), player('Lee')];
  const code = await makeCrew('Chart Club', dana);
  await joinCrew(code, sam); await joinCrew(code, lee);
  const mine = answers(D0, 'start');
  const want = C.scoreDay(D0, mine);
  assert.ok(want.total > 0 && want.total < 500 && want.scores.length === C.ROUNDS, 'a middling game');
  nowMs = T0 + MIN;
  const r = await post(code, dana, D0, mine, { total: 500, scores: [100, 100, 100, 100, 100], s: [100, 100, 100, 100, 100], score: 500, at: 1, name: 'Dana the Great' });
  assert.deepStrictEqual([r.status, r.body], [200, { ok: true, total: want.total, scores: want.scores }]);
  const doc = await store.get('days', `${code}_${D0}`);
  assert.deepStrictEqual(doc, { id: `${code}_${D0}`, scores: { [dana.id]: { total: want.total, s: want.scores, at: T0 + MIN } } });
  // Dead on is 500, and the rules say so, not the phone.
  const best = await post(code, sam, D0, 'perfect');
  assert.deepStrictEqual(best.body, { ok: true, ...C.scoreDay(D0, answers(D0, 'perfect')) });
  assert.strictEqual(best.body.total, 500);
  // A score with no answers, or with answers that are not that day's five, is not a score.
  const p0 = C.daily(D0);
  const notAnswers = [undefined, null, 'x', 500, {}, [], mine.slice(0, 4), [...mine, 1], mine.map(String), mine.map((v, i) => (i === 2 ? null : v)), mine.map((v, i) => (i === 0 ? p0[0].max + 1 : v)), mine.map((v, i) => (i === 4 ? p0[4].min - 1 : v)), mine.map((v, i) => (i === 1 ? NaN : v)), [100, 100, 100, 100, 1e9], mine.map((v) => [v])];
  for (const a of notAnswers) {
    const bad = await c('POST', '/api/crew/score', { code, player: who(lee), day: D0, answers: a, total: 500, scores: [100, 100, 100, 100, 100] });
    assert.deepStrictEqual([bad.status, bad.body], [400, { error: 'Those are not a day’s five answers.' }], JSON.stringify(a));
  }
  assert.deepStrictEqual(Object.keys((await store.get('days', `${code}_${D0}`)).scores).sort(), [dana.id, sam.id].sort());
  // Each day has its own five charts: the same answers score differently on another day.
  const other = await post(code, lee, D0 + 1, answers(D0 + 1, 'start'));
  assert.deepStrictEqual(other.body, { ok: true, ...C.scoreDay(D0 + 1, answers(D0 + 1, 'start')) });
  assert.notDeepStrictEqual(C.scoreDay(D0 + 1, answers(D0 + 1, 'start')).scores, want.scores);
  assert.ok(!/req\.body\.(total|scores|score)\b/.test(read('server.js')), 'the route never reads a score from the body');
});

t('the first score a player posts for a day stands: a second go is answered with the first, unchanged', async () => {
  const dana = player('Dana');
  const code = await makeCrew('Chart Club', dana);
  nowMs = T0 + MIN;
  const first = await post(code, dana, D0, 'low');
  const low = C.scoreDay(D0, answers(D0, 'low'));
  assert.deepStrictEqual(first.body, { ok: true, total: low.total, scores: low.scores });
  const before = store._dump();
  nowMs = T0 + HOUR;
  for (const how of ['perfect', 'start', 'low']) {
    const again = await post(code, dana, D0, how);
    assert.deepStrictEqual([again.status, again.body], [200, { ok: true, total: low.total, scores: low.scores, kept: true }], how);
  }
  assert.strictEqual(store._dump(), before);
  // Not by leaving and coming back, either: the score is still there, and still stands.
  await c('POST', '/api/crew/join', { code, player: player('Sam') });
  await c('POST', '/api/crew/leave', { code, player: who(dana) });
  await joinCrew(code, dana);
  assert.deepStrictEqual((await post(code, dana, D0, 'perfect')).body, { ok: true, total: low.total, scores: low.scores, kept: true });
  // Another day is another game. Two posts at the same moment keep one.
  const both = await Promise.all([post(code, dana, D0 + 1, 'perfect'), post(code, dana, D0 + 1, 'low')]);
  assert.deepStrictEqual(both.map((r) => r.status), [200, 200]);
  assert.strictEqual(both.filter((r) => r.body.kept).length, 1);
  assert.strictEqual(both[0].body.total, both[1].body.total);
});

t('a score can be posted for the day it is somewhere on Earth - the UTC day, the one before, the one after - and no other; the same goes for reading a board', async () => {
  const dana = player('Dana');
  const code = await makeCrew('Chart Club', dana);
  assert.strictEqual(daily.today(), D0);
  for (const day of [D0 - 1, D0, D0 + 1]) {
    assert.strictEqual((await post(code, dana, day, 'start')).status, 200, `day ${day}`);
    const b = await c('GET', `/api/crew/${code}?day=${day}`);
    assert.deepStrictEqual([b.status, b.body.day, b.body.today.length], [200, day, 1]);
  }
  const before = store._dump();
  for (const day of [D0 - 2, D0 + 2, 1, 0, -1, 100000, 100001, D0 + 0.5, String(D0), null, undefined, [D0], { day: D0 }, true, NaN]) {
    const r = await c('POST', '/api/crew/score', { code, player: who(dana), day, answers: C.validDay(day) ? answers(day) : answers(D0) });
    assert.deepStrictEqual([r.status, r.body], [400, { error: 'That day is not open.' }], JSON.stringify(day));
  }
  for (const q of [`day=${D0 - 2}`, `day=${D0 + 2}`, 'day=0', 'day=-1', 'day=1', 'day=20.0', 'day=2e1', 'day=0x14', 'day=', '', 'day=today', `day=${D0}&day=${D0}`, 'day=9999999']) {
    const r = await c('GET', `/api/crew/${code}?${q}`);
    assert.deepStrictEqual([r.status, r.body], [400, { error: 'That day is not open.' }], q);
  }
  assert.strictEqual(store._dump(), before);
  // The clock moves on, and so does what is open.
  nowMs = T0 + 2 * DAY;
  assert.strictEqual((await post(code, dana, D0, 'start')).status, 400);
  assert.strictEqual((await post(code, dana, D0 + 3, 'start')).status, 200);
  // On the first day there is no day before it.
  nowMs = at('2026-12-23T08:00:00Z');
  assert.strictEqual(daily.today(), 1);
  assert.deepStrictEqual([(await post(code, dana, 0, answers(1))).status, (await post(code, dana, 1, 'start')).status, (await post(code, dana, 2, 'start')).status], [400, 200, 200]);
  assert.deepStrictEqual((await c('GET', `/api/crew/${code}?day=1`)).body.week.map((w) => [w.total, w.days]), [[C.scoreDay(1, answers(1)).total, 1]]);
});

t('only a member posts to a crew’s board: someone not in it, or in it with the wrong secret, is refused, and so is anyone at a crew that does not exist', async () => {
  const [dana, sam, eve] = [player('Dana'), player('Sam'), player('Eve')];
  const code = await makeCrew('Chart Club', dana);
  const other = await makeCrew('Other Crew', sam);
  const before = store._dump();
  for (const [p, why] of [[eve, 'not a member'], [sam, 'a member of another crew'], [{ id: dana.id, secret: eve.secret }, 'the right id with the wrong secret'], [{ id: dana.id, secret: dana.secret.toLowerCase() }, 'the secret in another case'], [{ id: dana.id, secret: `${dana.secret}k` }, 'the secret and one letter more']]) {
    const r = await c('POST', '/api/crew/score', { code, player: who(p), day: D0, answers: answers(D0, 'perfect') });
    assert.deepStrictEqual([r.status, r.body], [403, { error: NOT_MEMBER }], why);
    // Refused the same way whatever else is wrong with it: the answers are not looked at first.
    const blind = await c('POST', '/api/crew/score', { code, player: who(p), day: D0, answers: 'x' });
    assert.deepStrictEqual([blind.status, blind.body], [403, { error: NOT_MEMBER }], why);
  }
  const nowhere = await c('POST', '/api/crew/score', { code: 'abcdefghjk', player: who(dana), day: D0, answers: answers(D0) });
  assert.deepStrictEqual([nowhere.status, nowhere.body], [404, { error: NO_CREW }]);
  assert.strictEqual(store._dump(), before);
  assert.deepStrictEqual(await store.list('days'), []);
  // The secret is checked as a hash, in constant time.
  assert.ok(crews.sameKey(sha('a'), sha('a')) && !crews.sameKey(sha('a'), sha('b')) && !crews.sameKey(sha('a'), 'short') && !crews.sameKey(undefined, undefined) && !crews.sameKey('', '') && !crews.sameKey('é'.repeat(64), 'é'.repeat(64)) && !crews.sameKey(sha('a').toUpperCase(), sha('a')));
  assert.ok(read('lib/crews.js').includes('crypto.timingSafeEqual('));
  assert.strictEqual(crews.keyOf(dana.secret), sha(dana.secret));
  assert.strictEqual((await post(other, sam, D0, 'start')).status, 200, 'in their own crew they post as anyone does');
});

t('the board: today’s scores best first (level scores, whoever posted first), each with its five rounds, the asker’s own row marked - names and numbers, and nobody’s id', async () => {
  const [dana, sam, lee, kit, ada] = [player('Dana'), player('Sam'), player('Lee'), player('Kit'), player('Ada')];
  nowMs = T0 - HOUR;
  const code = await makeCrew('Chart Club', dana);
  for (const p of [sam, lee, kit, ada]) { nowMs += MIN; await joinCrew(code, p); }
  const [low, mid, top] = ['low', 'start', 'perfect'].map((how) => C.scoreDay(D0, answers(D0, how)));
  assert.ok(low.total < mid.total && mid.total < top.total);
  nowMs = T0 + 1 * MIN; await post(code, lee, D0, 'start');
  nowMs = T0 + 2 * MIN; await post(code, dana, D0, 'low');
  nowMs = T0 + 3 * MIN; await post(code, sam, D0, 'perfect');
  nowMs = T0 + 4 * MIN; await post(code, kit, D0, 'start'); // level with Lee, three minutes later
  const b = await c('GET', `/api/crew/${code}?day=${D0}&me=${kit.id}`);
  assert.deepStrictEqual([b.status, b.headers.get('cache-control')], [200, 'no-store']);
  assert.deepStrictEqual(b.body, {
    code,
    name: 'Chart Club',
    day: D0,
    members: 5,
    today: [
      { name: 'Sam', total: top.total, scores: top.scores, me: false },
      { name: 'Lee', total: mid.total, scores: mid.scores, me: false },
      { name: 'Kit', total: mid.total, scores: mid.scores, me: true },
      { name: 'Dana', total: low.total, scores: low.scores, me: false },
    ],
    week: [
      { name: 'Sam', total: top.total, days: 1, me: false },
      { name: 'Lee', total: mid.total, days: 1, me: false },
      { name: 'Kit', total: mid.total, days: 1, me: true },
      { name: 'Dana', total: low.total, days: 1, me: false },
    ],
  });
  // Whoever asks, the same board; `me` marks one row at most, and only for an id that is in it.
  for (const [q, mine] of [[`&me=${sam.id}`, 'Sam'], ['', null], ['&me=', null], [`&me=${ada.id}`, null], [`&me=${player('Eve').id}`, null], ['&me=x', null], [`&me=${sam.id}&me=${lee.id}`, null], [`&me=${sam.id.toUpperCase()}`, null], [`&me=${encodeURIComponent(sam.secret)}`, null]]) {
    const r = await c('GET', `/api/crew/${code}?day=${D0}${q}`);
    assert.strictEqual(r.status, 200, q);
    assert.deepStrictEqual(r.body.today.map((x) => x.name), ['Sam', 'Lee', 'Kit', 'Dana'], q);
    assert.deepStrictEqual([...r.body.today, ...r.body.week].filter((x) => x.me).map((x) => x.name), mine ? [mine, mine] : [], q);
  }
  // A new name shows at once, on scores already posted.
  await c('POST', '/api/crew/join', { code, player: { ...sam, name: 'Sharp Sam' } });
  assert.strictEqual((await c('GET', `/api/crew/${code}?day=${D0}`)).body.today[0].name, 'Sharp Sam');
  // A day nobody has played yet: the crew, and two empty lists... but for the week behind it.
  const next = await c('GET', `/api/crew/${code}?day=${D0 + 1}`);
  assert.deepStrictEqual([next.body.day, next.body.members, next.body.today, next.body.week.length], [D0 + 1, 5, [], 4]);
  // "Whoever posted first" is read from the time kept with each score, not from the order the store hands them back in.
  const level = (when) => ({ total: 200, s: [40, 40, 40, 40, 40], at: when });
  await store.set('days', `${code}_${D0 + 1}`, { scores: { [kit.id]: level(T0 + 9 * MIN), [ada.id]: level(T0 + 7 * MIN), [lee.id]: level(T0 + 8 * MIN), [dana.id]: { ...level(T0), total: 201 } } });
  assert.deepStrictEqual((await c('GET', `/api/crew/${code}?day=${D0 + 1}`)).body.today.map((x) => x.name), ['Dana', 'Ada', 'Lee', 'Kit']);
  // A record with something in it that is not a score (it could not have come in through the door) is left off, not passed on.
  await store.set('days', `${code}_${D0 + 1}`, { scores: { [kit.id]: level(T0), [ada.id]: { total: '<b>', s: 'x', at: 'y' }, [lee.id]: null, [dana.id]: { s: [1] } } });
  assert.deepStrictEqual((await c('GET', `/api/crew/${code}?day=${D0 + 1}`)).body.today, [{ name: 'Kit', total: 200, scores: [40, 40, 40, 40, 40], me: false }]);
  // The code as people type it; and a code nobody has.
  assert.strictEqual((await c('GET', `/api/crew/${code.toUpperCase()}?day=${D0}`)).body.code, code);
  for (const bad of ['abcdefghjk', 'nope', code.slice(1), `${code}${code}`, 'join', 'score', '%20', `${code}%00`]) {
    const r = await c('GET', `/api/crew/${bad}?day=${D0}`);
    assert.deepStrictEqual([r.status, r.body], [404, { error: NO_CREW }], bad);
  }
});

t('the week: each member’s points over the seven days ending on the board’s day - only those who played, a day older than that not counted', async () => {
  const [dana, sam, lee, kit] = [player('Dana'), player('Sam'), player('Lee'), player('Kit')];
  const start = T0 - 8 * DAY; // day 12
  nowMs = start;
  const code = await makeCrew('Chart Club', dana);
  for (const p of [sam, lee, kit]) { nowMs += MIN; await joinCrew(code, p); }
  const total = (day, how) => C.scoreDay(day, answers(day, how)).total;
  // Dana plays every day from day 12 to day 20, Sam on three of them, Lee once (dead on), Kit never.
  for (let day = D0 - 8; day <= D0; day++) {
    nowMs = T0 - (D0 - day) * DAY;
    assert.strictEqual(daily.today(), day);
    assert.strictEqual((await post(code, dana, day, 'start')).status, 200);
    if ([D0 - 7, D0 - 6, D0 - 3, D0].includes(day)) await post(code, sam, day, 'low');
    if (day === D0 - 2) await post(code, lee, day, 'perfect');
  }
  const span = (from, to, how) => { let s = 0; for (let d = from; d <= to; d++) s += total(d, how); return s; };
  const danaWeek = span(D0 - 6, D0, 'start');
  const samWeek = total(D0 - 6, 'low') + total(D0 - 3, 'low') + total(D0, 'low');
  const want = [{ name: 'Dana', total: danaWeek, days: 7, me: true }, { name: 'Lee', total: 500, days: 1, me: false }, { name: 'Sam', total: samWeek, days: 3, me: false }].sort((a, b) => b.total - a.total);
  const b = await c('GET', `/api/crew/${code}?day=${D0}&me=${dana.id}`);
  assert.deepStrictEqual(b.body.week, want);
  assert.ok(danaWeek !== span(D0 - 7, D0, 'start') && danaWeek !== span(D0 - 5, D0, 'start'), 'seven days, not eight and not six');
  assert.deepStrictEqual(b.body.week.map((w) => w.name).includes('Kit'), false, 'someone who has not played is not ranked last: they are not ranked');
  assert.strictEqual(b.body.members, 4);
  assert.deepStrictEqual(b.body.today.map((x) => [x.name, x.total]), [['Dana', total(D0, 'start')], ['Sam', total(D0, 'low')]].sort((x, y) => y[1] - x[1]));
  // Yesterday's board has yesterday's week: days 13 to 19.
  const y = await c('GET', `/api/crew/${code}?day=${D0 - 1}`);
  const row = (name) => y.body.week.find((w) => w.name === name);
  assert.deepStrictEqual([row('Dana'), row('Sam'), row('Lee')], [{ name: 'Dana', total: span(D0 - 7, D0 - 1, 'start'), days: 7, me: false }, { name: 'Sam', total: total(D0 - 7, 'low') + total(D0 - 6, 'low') + total(D0 - 3, 'low'), days: 3, me: false }, { name: 'Lee', total: 500, days: 1, me: false }]);
  // Level on the week: fewer days first, then whoever joined first.
  await wipe('days');
  const tie = { total: 300, s: [60, 60, 60, 60, 60], at: T0 };
  await store.set('days', `${code}_${D0}`, { scores: { [kit.id]: { ...tie, total: 300 }, [lee.id]: { ...tie, total: 150 }, [sam.id]: { ...tie, total: 150 } } });
  await store.set('days', `${code}_${D0 - 1}`, { scores: { [lee.id]: { ...tie, total: 150 }, [dana.id]: { ...tie, total: 300 }, [sam.id]: { ...tie, total: 150 } } });
  assert.deepStrictEqual((await c('GET', `/api/crew/${code}?day=${D0}`)).body.week.map((w) => [w.name, w.total, w.days]), [['Dana', 300, 1], ['Kit', 300, 1], ['Sam', 300, 2], ['Lee', 300, 2]]);
});

t('leaving: the one who leaves is off every board at once though their old scores stay in the store; the last one out takes the crew and its days with them', async () => {
  const [dana, sam, lee] = [player('Dana'), player('Sam'), player('Lee')];
  nowMs = T0 - DAY;
  const code = await makeCrew('Chart Club', dana);
  await joinCrew(code, sam); await joinCrew(code, lee);
  for (const p of [dana, sam, lee]) await post(code, p, D0 - 1, 'start');
  nowMs = T0;
  for (const p of [dana, sam]) await post(code, p, D0, 'start');
  const names = async (day) => { const b = (await c('GET', `/api/crew/${code}?day=${day}`)).body; return [b.members, b.today.map((x) => x.name).sort(), b.week.map((x) => x.name).sort()]; };
  assert.deepStrictEqual(await names(D0), [3, ['Dana', 'Sam'], ['Dana', 'Lee', 'Sam']]);
  // Not by someone else, and not with a guess at the secret.
  const before = store._dump();
  for (const p of [{ id: sam.id, secret: lee.secret }, { id: sam.id, secret: `${sam.secret}x` }]) {
    const r = await c('POST', '/api/crew/leave', { code, player: p });
    assert.deepStrictEqual([r.status, r.body], [403, { error: NOT_MEMBER }]);
  }
  assert.strictEqual(store._dump(), before);
  const gone = await c('POST', '/api/crew/leave', { code, player: { ...sam, name: 'ignored' } });
  assert.deepStrictEqual([gone.status, gone.body], [200, { ok: true }]);
  assert.deepStrictEqual(await names(D0), [2, ['Dana'], ['Dana', 'Lee']]);
  assert.deepStrictEqual(await names(D0 - 1), [2, ['Dana', 'Lee'], ['Dana', 'Lee']]);
  assert.deepStrictEqual(Object.keys((await store.get('crews', code)).members).sort(), [dana.id, lee.id].sort());
  assert.ok((await store.get('days', `${code}_${D0}`)).scores[sam.id], 'the score itself is still there');
  // Out is out: no more scores, and leaving twice is harmless.
  assert.strictEqual((await post(code, sam, D0 + 1, 'start')).status, 403);
  assert.deepStrictEqual((await c('POST', '/api/crew/leave', { code, player: who(sam) })).body, { ok: true });
  assert.deepStrictEqual((await c('POST', '/api/crew/leave', { code, player: who(player('Eve')) })).body, { ok: true }, 'nor does it say who was ever in');
  // Back in with the same phone, their week is back too.
  await joinCrew(code, sam);
  assert.deepStrictEqual(await names(D0), [3, ['Dana', 'Sam'], ['Dana', 'Lee', 'Sam']]);
  // One by one they go. The crew lasts as long as one member does.
  await c('POST', '/api/crew/leave', { code, player: who(sam) });
  await c('POST', '/api/crew/leave', { code, player: who(dana) });
  assert.deepStrictEqual(await names(D0), [1, [], ['Lee']]);
  assert.strictEqual((await store.list('days')).length, 2);
  const other = await makeCrew('Other Crew', dana);
  await post(other, dana, D0, 'start');
  assert.deepStrictEqual((await c('POST', '/api/crew/leave', { code, player: who(lee) })).body, { ok: true });
  assert.strictEqual(await store.get('crews', code), null);
  assert.deepStrictEqual((await store.list('days')).map((d) => d.id), [`${other}_${D0}`], 'its days go with it, and nobody else’s');
  for (const r of [await c('GET', `/api/crew/${code}?day=${D0}`), await c('POST', '/api/crew/join', { code, player: sam }), await c('POST', '/api/crew/leave', { code, player: who(lee) }), await post(code, lee, D0, 'start')]) {
    assert.deepStrictEqual([r.status, r.body], [404, { error: NO_CREW }]);
  }
});

t('crews have room for thirty: the thirty-first is told the crew is full, a member can still change their name, and a place opens when someone leaves', async () => {
  const dana = player('Dana');
  const code = await makeCrew('Chart Club', dana);
  const crowd = [];
  for (let i = 2; i <= LIMITS.maxMembers; i++) { const p = player(`Member ${i}`); crowd.push(p); await joinCrew(code, p); }
  assert.strictEqual(Object.keys((await store.get('crews', code)).members).length, 30);
  const late = player('Late');
  const full = await c('POST', '/api/crew/join', { code, player: late });
  assert.deepStrictEqual([full.status, full.body], [409, { error: 'That crew is full.' }]);
  assert.strictEqual((await c('POST', '/api/crew/join', { code, player: { ...crowd[3], name: 'Renamed' } })).status, 200);
  assert.strictEqual(Object.keys((await store.get('crews', code)).members).length, 30);
  assert.strictEqual((await c('GET', `/api/crew/${code}?day=${D0}`)).body.members, 30);
  // Thirty people joining at the same moment do not make thirty-one.
  await c('POST', '/api/crew/leave', { code, player: who(crowd[0]) });
  const rush = await Promise.all([player('Rush A'), player('Rush B'), player('Rush C')].map((p) => c('POST', '/api/crew/join', { code, player: p })));
  assert.deepStrictEqual(rush.map((r) => r.status).sort(), [200, 409, 409]);
  assert.strictEqual(Object.keys((await store.get('crews', code)).members).length, 30);
});

t('crews: five new crews a day from one address and two thousand in all - each with words for a person, and nothing made past either', async () => {
  const me = client();
  const dana = player('Dana');
  for (let i = 1; i <= 5; i++) assert.strictEqual((await me('POST', '/api/crew', { name: `Crew ${i}`, player: dana })).status, 200, `crew ${i}`);
  const sixth = await me('POST', '/api/crew', { name: 'Crew 6', player: dana });
  assert.deepStrictEqual([sixth.status, sixth.body], [429, { error: 'Too many crews from here today.' }]);
  assert.strictEqual((await store.list('crews')).length, 5);
  const made = (await store.list('crews'))[0].id;
  assert.strictEqual((await me('POST', '/api/crew/join', { code: made, player: player('Sam') })).status, 200, 'joining is not making');
  const fussy = client();
  for (let i = 0; i < 8; i++) assert.strictEqual((await fussy('POST', '/api/crew', { name: i % 2 ? '' : 'Fine', player: i % 2 ? dana : { id: 'x' } })).status, 400);
  for (let i = 1; i <= 5; i++) assert.strictEqual((await fussy('POST', '/api/crew', { name: `Fine ${i}`, player: dana })).status, 200, 'tries that were refused did not use up the five');
  assert.strictEqual((await fussy('POST', '/api/crew', { name: 'Fine 6', player: dana })).status, 429);
  // Two thousand in all.
  await wipe('crews');
  const at0 = new Date(T0).toISOString();
  const letter = (n) => crews.ALPHABET[n % 31];
  const seed = (i) => `seed${letter(Math.floor(i / 961))}${letter(Math.floor(i / 31))}${letter(i)}xyz`;
  for (let i = 0; i < LIMITS.maxCrews; i++) await store.set('crews', seed(i), { name: 'Seeded', createdAt: at0, members: { [dana.id]: { name: 'Dana', key: sha(dana.secret), joinedAt: at0 } } });
  assert.strictEqual(C.cleanCode(seed(1999)), seed(1999));
  assert.strictEqual((await store.list('crews')).length, 2000);
  const full = await c('POST', '/api/crew', { name: 'One too many', player: dana });
  assert.deepStrictEqual([full.status, full.body], [503, { error: 'Crews are full for now - Eyeball is a trial with room for a limited number of crews. Everything else still works.' }]);
  assert.strictEqual((await store.list('crews')).length, 2000);
  const seeded = (await store.list('crews'))[7].id;
  assert.strictEqual((await c('POST', '/api/crew/join', { code: seeded, player: player('Sam') })).status, 200, 'the crews there are carry on');
  assert.strictEqual((await post(seeded, dana, D0, 'start')).status, 200);
  // One empties, one can be made.
  await store.remove('crews', (await store.list('crews'))[9].id);
  assert.strictEqual((await c('POST', '/api/crew', { name: 'Room again', player: dana })).status, 200);
});

/* ================================================================== *
 * What is kept, what is said, what is logged
 * ================================================================== */

t('what the store holds after a busy day: phones with alerts on, crews, their days and the signing keys - and nothing about who called, from where, or with what', async () => {
  const hd = { 'User-Agent': 'TestPhone/1.0', Cookie: 'who=me', Referer: 'https://example.com/from-here' };
  const me = client();
  const [dana, sam] = [player('Dana'), player('Sam')];
  const p = phone();
  await me('POST', '/api/push/subscribe', SUBSCRIBE(p, { lastDay: D0 - 1, streak: 2 }), hd);
  await me('POST', '/api/push/status', { subscription: p }, hd);
  await me('POST', '/api/push/played', { subscription: p, day: D0, streak: 3 }, hd);
  await me('POST', '/api/push/test', { subscription: p }, hd);
  const code = (await me('POST', '/api/crew', { name: 'Chart Club', player: dana }, hd)).body.code;
  await me('POST', '/api/crew/join', { code, player: sam }, hd);
  await me('POST', '/api/crew/score', { code, player: who(dana), day: D0, answers: answers(D0) }, hd);
  await me('GET', `/api/crew/${code}?day=${D0}&me=${dana.id}`, undefined, hd);
  await me('GET', '/', undefined, hd);
  await me('POST', '/api/tick', {}, hd);
  const cols = Object.fromEntries(JSON.parse(store._dump()).filter(([, docs]) => docs.length));
  assert.deepStrictEqual(Object.keys(cols).sort(), ['config', 'crews', 'days', 'subs']);
  assert.deepStrictEqual(cols.config.map(([id]) => id), ['vapid']);
  assert.deepStrictEqual(cols.subs.map(([id, d]) => [id, Object.keys(d).sort(), Object.keys(d.prefs).sort(), Object.keys(d.keys).sort()]), [[push.subId(p.endpoint), ['createdAt', 'endpoint', 'keys', 'lastDay', 'prefs', 'sent', 'streak', 'tz', 'updatedAt'], ['hour', 'nudge'], ['auth', 'p256dh']]]);
  assert.deepStrictEqual(cols.crews.map(([id, d]) => [id, Object.keys(d).sort(), Object.keys(d.members).sort()]), [[code, ['createdAt', 'members', 'name'], [dana.id, sam.id].sort()]]);
  for (const m of Object.values(cols.crews[0][1].members)) assert.deepStrictEqual(Object.keys(m).sort(), ['joinedAt', 'key', 'name']);
  assert.deepStrictEqual(cols.days.map(([id, d]) => [id, Object.keys(d), Object.keys(d.scores), Object.keys(d.scores[dana.id]).sort()]), [[`${code}_${D0}`, ['scores'], [dana.id], ['at', 's', 'total']]]);
  const all = store._dump();
  for (const never of ['TestPhone', 'who=me', 'from-here', me.ip, '2001:db8', dana.secret, sam.secret, AT]) assert.ok(!all.includes(never), `${never} was kept`);
});

t('nothing a person sent is written to the log: not a body, a push address, a name, a code or a player - whether the request went well, was refused, or broke something', async () => {
  const [dana, sam] = [player('Zzyzx Dana'), player('Zzyzx Sam')];
  const p = phone();
  const real = { log: console.log, warn: console.warn, info: console.info };
  const lines = [];
  for (const k of Object.keys(real)) console[k] = (...a) => lines.push(a.join(' '));
  const realGet = store.get;
  let code = '';
  try {
    lines.push(...await h.quiet(async () => {
      await c('POST', '/api/push/subscribe', SUBSCRIBE(p));
      code = (await c('POST', '/api/crew', { name: 'Zzyzx Crew', player: dana })).body.code;
      await c('POST', '/api/crew/join', { code, player: sam });
      await post(code, dana, D0, 'start');
      await c('GET', `/api/crew/${code}?day=${D0}&me=${dana.id}`);
      // Refused.
      await c('POST', '/api/crew/join', { code, player: { ...sam, secret: `${sam.secret}x` } });
      await c('POST', '/api/crew', { name: 'Zzyzx http://evil.example', player: dana });
      await c('POST', '/api/push/subscribe', SUBSCRIBE({ endpoint: 'https://zzyzx.example/hook', keys: p.keys }));
      await raw('/api/crew/score', `{"code":"${code}","player":{"id":"${dana.id}"`, { 'Content-Type': 'application/json' });
      // The push service refuses, with the phone's address in its own error.
      pushAnswer = () => 500;
      await c('POST', '/api/push/test', { subscription: p });
      pushAnswer = () => null;
      // The store breaks under every route, with the record's name in its error.
      store.get = async (col, id) => { throw new Error(`store down reading ${col}/${id} {"name":"Zzyzx"}`); };
      const broke = [
        await c('POST', '/api/push/subscribe', SUBSCRIBE(p)), await c('POST', '/api/push/status', { subscription: p }), await c('POST', '/api/push/test', { subscription: p }),
        await post(code, dana, D0, 'start'), await c('GET', `/api/crew/${code}?day=${D0}&me=${dana.id}`),
      ];
      store.get = realGet;
      assert.deepStrictEqual(broke.map((r) => [r.status, r.body.error]), [[500, 'Could not turn alerts on.'], [500, 'Could not check alerts.'], [500, 'Could not send a test alert.'], [500, 'Could not post that score.'], [500, 'Could not read that crew.']]);
      for (const r of broke) assert.ok(!r.text.includes('store down') && !r.text.includes('Zzyzx'), 'what broke is not told to the caller');
    }));
  } finally { store.get = realGet; for (const k of Object.keys(real)) console[k] = real[k]; }
  assert.ok(lines.length >= 6, 'the failures were logged');
  const text = lines.join('\n');
  for (const never of ['Zzyzx', 'zzyzx', code, dana.id, dana.secret, sam.secret, sha(dana.secret), push.subId(p.endpoint), 'test-phone', p.keys.p256dh, 'evil.example', 'store down']) assert.ok(!text.includes(never), `${never} was logged`);
  assert.ok(text.includes('[eyeball] push failed: 500'));
  // What is logged of a failure nobody planned for: what kind it was and where, so it can be found.
  assert.ok(lines.filter((l) => /^Error\n\s+at .*server\.test\.js:\d+:\d+/.test(l)).length === 5, lines.join('\n'));
});

t('nobody’s id, secret, key or push address is in anything any route answered in this whole run, and the files say what they do without an address, a to-do or a session link', async () => {
  assert.ok(heard.length > 800 && players.length > 100 && endpoints.length > 500, `${heard.length} answers, ${players.length} players, ${endpoints.length} phones`);
  const all = heard.join('\n');
  // Every id and secret here was made by player(): p0001idq7idq7..., S0001_Kq-secret_...; every push address by phone().
  for (const marker of ['idq7idq7', 'Kq-secret_', 'kq-secret_', 'test-phone-', 'pppppppp', 'a1a1a1a1', 'Ab-_Ab-_', 'z9z9z9z9', 'Zy_-Zy_-']) {
    const where = heard.find((text) => text.includes(marker));
    assert.ok(!where, `an answer held ${marker}: ${String(where).slice(0, 120)}`);
  }
  assert.ok(players.every((p) => /^[a-z0-9]{16,32}$/.test(p.id) && /^[A-Za-z0-9_-]{24,64}$/.test(p.secret) && (p.id.includes('idq7idq7') || p.id.includes('a1a1a1a1') || p.id.includes('z9z9z9z9'))));
  for (const p of players) assert.ok(!all.includes(sha(p.secret)), 'an answer held the hash of a secret');
  assert.ok(!/"(id|key|secret|keys|endpoint|subscription|player|joinedAt|createdAt|updatedAt|at|s|tz|lastDay|streak)"\s*:|"members"\s*:\s*[{[]/.test(all), 'no answer has a field for one either');
  const fields = new Set();
  for (const text of heard) { try { JSON.stringify(JSON.parse(text), (k, v) => { if (k && !/^\d+$/.test(k)) fields.add(k); return v; }); } catch (e) { assert.fail(`an API answer was not JSON: ${text.slice(0, 60)}`); } }
  assert.deepStrictEqual([...fields].sort(), ['checked', 'code', 'created', 'day', 'days', 'error', 'gone', 'hour', 'kept', 'me', 'members', 'name', 'nudge', 'ok', 'on', 'phones', 'prefs', 'scores', 'sent', 'skipped', 'store', 'today', 'total', 'week'], 'every field any route ever answers with');
  assert.ok(!all.includes((await push.keys()).privateKey));
  // The files.
  const address = new RegExp(`[A-Za-z0-9._%+-]+${AT}[A-Za-z0-9-]+\\.[A-Za-z]{2,}`);
  for (const f of ['server.js', 'lib/push.js', 'lib/daily.js', 'lib/crews.js', 'lib/store.js', 'test/server.test.js']) {
    const src = read(f);
    assert.ok(!address.test(src), `${f} has an address in it`);
    assert.ok(!new RegExp(['TO', 'DO'].join('') + '|FIX' + 'ME|claude\\.ai/' + 'code|session' + '_0').test(src), `${f} has a note that should not ship`);
    if (!f.startsWith('test/')) assert.ok(!/console\.log\([^)]*(req|body|endpoint|name|code\b)/.test(src.replace(/console\.log\(`eyeball listening[^\n]*/, '')), `${f} logs something of a request`);
  }
  const head = read('lib/store.js').split('\n').slice(0, 32).join('\n');
  for (const need of ['subs/<sha256 of the push endpoint>', 'crews/<code>', 'days/<code>_<day>', 'config/vapid', 'Never an email, never an account id, never an IP']) assert.ok(head.includes(need), `lib/store.js does not describe ${need}`);
  assert.ok(!/kilometre|CelesTrak|cache\/<feed>|eyeball_cache/.test(read('lib/store.js')), 'lib/store.js still describes another app');
  assert.ok(read('server.js').includes('NO MODEL IS CALLED ANYWHERE IN EYEBALL.'));
});
