// A plan: one shop's last days to order, started by one phone with NO
// account. Customers read the published plan by its link and change
// nothing.
//
// Pure helpers, no store: the server reads the document, decides with
// CutoffCore, and writes what comes back.
//
//   plans/<id>  {title, occasion, target, tz, cut, ships, closed, pad,
//                note, after, live, v,
//                host: {name, keyHash, owner?},
//                methods: {<mid>: {name, kind, handle, days, sat, on, at}},
//                createdAt, updatedAt}
//
// - The owner's browser is known by an HttpOnly key (22 random
//   characters), never stored: `host.keyHash` = sha256 of the key and the
//   plan id, different in every plan.
// - `host.owner`, only for an owner who signed in and asked to keep the
//   plan: an HMAC of the account id AND the plan id.
// - The customers' link carries the plan's id and nothing else. It opens
//   only a plan that is published, and only to read: the shop posts that
//   link in public, so nothing a customer is sent is a secret.
// - A plan is deleted by the read that finds it 120 days after its last
//   change (there is no timer).

const crypto = require('crypto');
const Core = require('../public/cutoff-core');

const LIMITS = {
  plansPerIp: 10,                     // new plans one address may start...
  plansWindowMs: 60 * 60 * 1000,      // ...an hour
  missesPerIp: 30,                    // DISTINCT wrong ids one address may try...
  missWindowMs: 15 * 60 * 1000,       // ...in 15 minutes, then even the right one waits
  writesPerIp: 900,                   // any writes, per address...
  writesWindowMs: 10 * 60 * 1000,     // ...in 10 minutes
  writesPerPlan: 400,                 // any writes to one plan, in 10 minutes
  kept: 30,                           // plans one account keeps
};

const httpError = Core.fail;
const newPlanId = () => crypto.randomBytes(12).toString('base64url');  // 96 bits, 16 characters
const newKey = () => crypto.randomBytes(16).toString('base64url');      // 128 bits, 22 characters
const newMid = () => `m${crypto.randomBytes(8).toString('hex')}`;        // an option's id: safe as a key inside a document

function tagOf(key, id) { return crypto.createHash('sha256').update(`cutoff browser v1:${key}:${id}`).digest('base64url').slice(0, 32); }
const same = (a, b) => typeof a === 'string' && typeof b === 'string' && a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));

function hmacKey(secret, label) { return crypto.createHmac('sha256', String(secret)).update(label).digest(); }
/** The account's own list of plans: one tag per account. */
function ownerTag(uid, secret) { return crypto.createHmac('sha256', hmacKey(secret, 'cutoff owner v1')).update(String(uid)).digest('base64url').slice(0, 27); }
/** An owner's tie to an account, different in every plan. */
function hostTag(uid, hid, secret) { return crypto.createHmac('sha256', hmacKey(secret, 'cutoff host v1')).update(`${uid}:${hid}`).digest('base64url').slice(0, 27); }

/** The keys every change to a plan adds. */
function touch(cur, now) { return { v: (cur.v || 0) + 1, updatedAt: new Date(now).toISOString() }; }

/** Is this browser (or, signed in, this account) the one that started it? */
function isHost(doc, key, tag) {
  const h = doc && doc.host;
  if (!h) return false;
  if (key && same(h.keyHash, tagOf(key, doc.id))) return true;
  return Boolean(tag && same(h.owner, tag));
}

module.exports = { LIMITS, httpError, newPlanId, newKey, newMid, tagOf, same, ownerTag, hostTag, touch, isHost };
