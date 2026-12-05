// A list: started by one phone with NO account. The household's link lets
// the other half open the same list, also with no account.
//
// Pure helpers, no store: the server reads the document, decides with
// EnvelopeCore, and writes what comes back.
//
//   lists/<id>  {title, year, budget, sign, by, notes, v, share,
//                host: {name, keyHash, owner?},
//                people: {<pid>: {role, amt, kind, o, name?, base?, note?,
//                                 lock?, given?, by?, last?}},
//                createdAt, updatedAt}
//
// - The starter's browser is known by an HttpOnly key (22 random
//   characters), never stored: `host.keyHash` = sha256 of the key and the
//   list id, different in every list.
// - `host.owner`, only for a starter who signed in and asked to keep the
//   list: an HMAC of the account id AND the list id.
// - `share` is the key in the household's link. It is stored as it is,
//   because the starter has to be able to show the link again; whoever
//   holds it can read the list and change who is on it and what is given,
//   never its details, its link or whether it exists. It can be replaced.
// - A list is deleted by the read that finds it 400 days after its last
//   change (there is no timer) - long enough to be there next December.

const crypto = require('crypto');
const Core = require('../public/envelope-core');

const LIMITS = {
  listsPerIp: 10,                     // new lists one address may start...
  listsWindowMs: 60 * 60 * 1000,      // ...an hour
  missesPerIp: 30,                    // DISTINCT wrong ids or links one address may try...
  missWindowMs: 15 * 60 * 1000,       // ...in 15 minutes, then even the right one waits
  writesPerIp: 900,                   // any writes, per address...
  writesWindowMs: 10 * 60 * 1000,     // ...in 10 minutes
  writesPerList: 400,                 // any writes to one list, in 10 minutes
  kept: 30,                           // lists one account keeps
};

const httpError = Core.fail;
const newListId = () => crypto.randomBytes(12).toString('base64url');   // 96 bits, 16 characters
const newKey = () => crypto.randomBytes(16).toString('base64url');      // 128 bits, 22 characters
const rand = (n) => crypto.randomInt(n);

function tagOf(key, id) { return crypto.createHash('sha256').update(`envelope browser v1:${key}:${id}`).digest('base64url').slice(0, 32); }
const same = (a, b) => typeof a === 'string' && typeof b === 'string' && a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));

function hmacKey(secret, label) { return crypto.createHmac('sha256', String(secret)).update(label).digest(); }
/** The account's own list of lists: one tag per account. */
function ownerTag(uid, secret) { return crypto.createHmac('sha256', hmacKey(secret, 'envelope owner v1')).update(String(uid)).digest('base64url').slice(0, 27); }
/** A starter's tie to an account, different in every list. */
function hostTag(uid, lid, secret) { return crypto.createHmac('sha256', hmacKey(secret, 'envelope host v1')).update(`${uid}:${lid}`).digest('base64url').slice(0, 27); }

/** The keys every change to a list adds. */
function touch(cur, now) { return { v: (cur.v || 0) + 1, updatedAt: new Date(now).toISOString() }; }

/** Is this browser (or, signed in, this account) the one that started it? */
function isHost(doc, key, tag) {
  const h = doc && doc.host;
  if (!h) return false;
  if (key && same(h.keyHash, tagOf(key, doc.id))) return true;
  return Boolean(tag && same(h.owner, tag));
}
/** Does this link key open the list? */
function canJoin(doc, k) { return Boolean(doc && Core.isKey(k) && Core.isKey(doc.share) && same(doc.share, k)); }

module.exports = { LIMITS, httpError, newListId, newKey, rand, tagOf, same, ownerTag, hostTag, touch, isHost, canJoin };
