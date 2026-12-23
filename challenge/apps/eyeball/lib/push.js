// Web push: the phone's tap on the shoulder when the day's five charts are up.
//
// A phone that turns alerts on hands its browser's push subscription (an
// https endpoint at Apple, Google, Mozilla or Microsoft, and two keys) to
// /api/push/subscribe with its time zone and its two alert choices. Nothing
// else about the phone is kept. Each alert is encrypted to that phone's keys
// and signed with this app's VAPID key pair, made once and kept in the store
// (`config/vapid`), or read from EYEBALL_VAPID_PUBLIC / EYEBALL_VAPID_PRIVATE
// when those are set.
//
// The lab bills per request and keeps no timers, so alerts go out from
// `tick()` in lib/daily.js: POST /api/tick, which a scheduler calls every
// fifteen minutes. A tick is safe to call by anyone, any number of times: it
// runs at most once a minute, and every alert has a key that is recorded
// when sent, so nothing goes out twice.

const crypto = require('crypto');
const webpush = require('web-push');
const { store } = require('./store');

const SUBJECT = 'https://challenge.strongtechnicalconsulting.com/eyeball/';

// Only the browsers' own push services: an endpoint is a URL this server
// will POST to, so it must never be one a caller chose.
const PUSH_HOSTS = [/^web\.push\.apple\.com$/, /^fcm\.googleapis\.com$/, /^updates\.push\.services\.mozilla\.com$/, /^[a-z0-9-]+\.notify\.windows\.com$/, /^android\.googleapis\.com$/];

function endpointOk(endpoint) {
  if (typeof endpoint !== 'string' || endpoint.length > 1000) return false;
  let u;
  try { u = new URL(endpoint); } catch (e) { return false; }
  if (u.protocol !== 'https:' || u.port || u.username || u.password) return false;
  return PUSH_HOSTS.some((re) => re.test(u.hostname));
}

function subId(endpoint) {
  return crypto.createHash('sha256').update(String(endpoint)).digest('hex').slice(0, 40);
}

const B64URL = /^[A-Za-z0-9_-]+={0,2}$/;
function cleanSubscription(s) {
  if (!s || typeof s !== 'object') return null;
  const keys = s.keys || {};
  if (!endpointOk(s.endpoint)) return null;
  if (typeof keys.p256dh !== 'string' || typeof keys.auth !== 'string') return null;
  if (!B64URL.test(keys.p256dh) || !B64URL.test(keys.auth) || keys.p256dh.length > 120 || keys.auth.length > 40) return null;
  // What every browser hands over: a P-256 point of 65 bytes and a secret of
  // 16. Nothing can be encrypted to keys of another size, so a record with
  // them would fail at every check, for good.
  if (Buffer.from(keys.p256dh, 'base64url').length !== 65 || Buffer.from(keys.auth, 'base64url').length < 16) return null;
  return { endpoint: s.endpoint, keys: { p256dh: keys.p256dh, auth: keys.auth } };
}

// hour: the hour of the phone's own day (0 to 23) the daily alert comes at.
// nudge: an evening word when a streak is about to end.
const DEFAULT_PREFS = { hour: 8, nudge: true };
function cleanPrefs(p) {
  const src = p && typeof p === 'object' ? p : {};
  const out = { ...DEFAULT_PREFS };
  // A whole number, or one as a form control hands it over ("7"). Never
  // Number() of anything else: Number('') and Number([]) are both 0.
  const h = typeof src.hour === 'number' ? src.hour : typeof src.hour === 'string' && /^\d{1,2}$/.test(src.hour) ? Number(src.hour) : NaN;
  if (Number.isInteger(h) && h >= 0 && h <= 23) out.hour = h;
  if (typeof src.nudge === 'boolean') out.nudge = src.nudge;
  return out;
}

/* ------------------------------------------------------------------ *
 * Keys
 * ------------------------------------------------------------------ */

let vapid = null;
async function keys() {
  if (vapid) return vapid;
  if (process.env.EYEBALL_VAPID_PUBLIC && process.env.EYEBALL_VAPID_PRIVATE) {
    vapid = { publicKey: process.env.EYEBALL_VAPID_PUBLIC, privateKey: process.env.EYEBALL_VAPID_PRIVATE };
    return vapid;
  }
  // Made once: the first instance to get here writes it inside a
  // transaction, and a second instance reads the same pair.
  const doc = await store.transact('config', 'vapid', async (cur) => {
    if (cur && cur.publicKey && cur.privateKey) return undefined;
    const k = webpush.generateVAPIDKeys();
    return { publicKey: k.publicKey, privateKey: k.privateKey, createdAt: new Date().toISOString() };
  });
  vapid = { publicKey: doc.publicKey, privateKey: doc.privateKey };
  return vapid;
}

/* ------------------------------------------------------------------ *
 * Sending
 * ------------------------------------------------------------------ */

let sender = async (sub, payload, opts) => webpush.sendNotification(sub, payload, opts);
function _setSender(fn) { sender = fn; }

/** Send one alert. Returns 'sent', 'gone' (the phone unsubscribed - its
 *  record is deleted) or 'failed'. An alert about today's charts is no use
 *  tomorrow: the push service drops one it could not deliver in three hours. */
async function send(doc, msg, { ttl = 3 * 3600, urgency = 'normal' } = {}) {
  const k = await keys();
  const payload = JSON.stringify({ title: msg.title, body: msg.body, tag: msg.tag || 'eyeball', url: msg.url || './' });
  try {
    await sender({ endpoint: doc.endpoint, keys: doc.keys }, payload, {
      vapidDetails: { subject: SUBJECT, publicKey: k.publicKey, privateKey: k.privateKey },
      TTL: ttl,
      urgency,
      topic: String(msg.tag || 'eyeball').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 32) || undefined,
      timeout: 8000,
    });
    return 'sent';
  } catch (e) {
    const code = e && e.statusCode;
    if (code === 404 || code === 410) {
      await store.remove('subs', doc.id).catch(() => {});
      return 'gone';
    }
    console.error(`[eyeball] push failed: ${code || (e && e.message) || 'error'}`);
    return 'failed';
  }
}

module.exports = { keys, send, endpointOk, subId, cleanSubscription, cleanPrefs, DEFAULT_PREFS, SUBJECT, _setSender };
