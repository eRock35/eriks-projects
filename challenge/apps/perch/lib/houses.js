// A house: one household's plan for the elf, started by one phone with NO
// account. The household's link lets the other grown-up open the same
// plan, also with no account.
//
// Pure helpers, no store: the server reads the document, decides with
// PerchCore, and writes what comes back.
//
//   houses/<id>  {title, elf, pace, year, start, end, have: [...], v, share,
//                 host: {name, keyHash, owner?},
//                 nights: {<d20261208>: {idea? | own?, lock?, done?, by?}},
//                 createdAt, updatedAt}
//
// - The starter's browser is known by an HttpOnly key (22 random
//   characters), never stored: `host.keyHash` = sha256 of the key and the
//   house id, different in every house.
// - `host.owner`, only for a starter who signed in and asked to keep the
//   plan: an HMAC of the account id AND the house id.
// - `share` is the key in the household's link. It is stored as it is,
//   because the starter has to be able to show the link again; whoever
//   holds it can read the plan, change the ideas and tick nights off, never
//   its details, its link or whether it exists. It can be replaced.
// - A house is deleted by the read that finds it 60 days after its last
//   change (there is no timer): the elf goes home on Christmas Eve.

const crypto = require('crypto');
const Core = require('../public/perch-core');

const LIMITS = {
  housesPerIp: 10,                    // new plans one address may start...
  housesWindowMs: 60 * 60 * 1000,     // ...an hour
  missesPerIp: 30,                    // DISTINCT wrong ids or links one address may try...
  missWindowMs: 15 * 60 * 1000,       // ...in 15 minutes, then even the right one waits
  writesPerIp: 900,                   // any writes, per address...
  writesWindowMs: 10 * 60 * 1000,     // ...in 10 minutes
  writesPerHouse: 400,                // any writes to one plan, in 10 minutes
  kept: 30,                           // plans one account keeps
};

const httpError = Core.fail;
const newHouseId = () => crypto.randomBytes(12).toString('base64url');  // 96 bits, 16 characters
const newKey = () => crypto.randomBytes(16).toString('base64url');      // 128 bits, 22 characters
const newSeed = () => crypto.randomInt(2 ** 31);                         // the seed of one shuffle

function tagOf(key, id) { return crypto.createHash('sha256').update(`perch browser v1:${key}:${id}`).digest('base64url').slice(0, 32); }
const same = (a, b) => typeof a === 'string' && typeof b === 'string' && a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));

function hmacKey(secret, label) { return crypto.createHmac('sha256', String(secret)).update(label).digest(); }
/** The account's own list of plans: one tag per account. */
function ownerTag(uid, secret) { return crypto.createHmac('sha256', hmacKey(secret, 'perch owner v1')).update(String(uid)).digest('base64url').slice(0, 27); }
/** A starter's tie to an account, different in every house. */
function hostTag(uid, hid, secret) { return crypto.createHmac('sha256', hmacKey(secret, 'perch host v1')).update(`${uid}:${hid}`).digest('base64url').slice(0, 27); }

/** The keys every change to a house adds. */
function touch(cur, now) { return { v: (cur.v || 0) + 1, updatedAt: new Date(now).toISOString() }; }

/** Is this browser (or, signed in, this account) the one that started it? */
function isHost(doc, key, tag) {
  const h = doc && doc.host;
  if (!h) return false;
  if (key && same(h.keyHash, tagOf(key, doc.id))) return true;
  return Boolean(tag && same(h.owner, tag));
}
/** Does this link key open the house? */
function canJoin(doc, k) { return Boolean(doc && Core.isKey(k) && Core.isKey(doc.share) && same(doc.share, k)); }

module.exports = { LIMITS, httpError, newHouseId, newKey, newSeed, tagOf, same, ownerTag, hostTag, touch, isHost, canJoin };
