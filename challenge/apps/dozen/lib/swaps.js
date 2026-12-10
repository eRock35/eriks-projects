// A swap: one cookie swap, started by one phone with NO account. The
// swap's link lets every other baker open the same sheet, also with no
// account.
//
// Pure helpers, no store: the server reads the document, decides with
// DozenCore, and writes what comes back.
//
//   swaps/<id>  {title, when, take, plate, expect, phase, v, share,
//                host: {name, bid, keyHash, owner?},
//                bakers: {<bid>: {name, cookie, al: [...], said, yield,
//                                 note, recipe, th?, at}},
//                votes: {<bid>: <bid>},
//                createdAt, updatedAt}
//
// - The starter's browser is known by an HttpOnly key (22 random
//   characters), never stored: `host.keyHash` = sha256 of the key and the
//   swap id, different in every swap.
// - `host.owner`, only for a starter who signed in and asked to keep the
//   swap: an HMAC of the account id AND the swap id.
// - `share` is the key in the swap's link. It is stored as it is, because
//   the starter has to be able to show the link again; whoever holds it
//   can read the sheet and join it - never change its details, its link,
//   another baker's cookie, or learn whether a swap exists. It can be
//   replaced.
// - A baker who joined from the link is known by a key their own phone
//   holds (22 random characters, handed over once, when they join).
//   `bakers.<bid>.th` = sha256 of that key, the swap id and the baker id.
//   A baker the starter added by hand has none: only the starter changes
//   their row.
// - A swap is deleted by the read that finds it 60 days after its last
//   change (there is no timer).

const crypto = require('crypto');
const Core = require('../public/dozen-core');

const LIMITS = {
  swapsPerIp: 10,                    // new swaps one address may start...
  swapsWindowMs: 60 * 60 * 1000,     // ...an hour
  missesPerIp: 30,                    // DISTINCT wrong ids or links one address may try...
  missWindowMs: 15 * 60 * 1000,       // ...in 15 minutes, then even the right one waits
  writesPerIp: 900,                   // any writes, per address...
  writesWindowMs: 10 * 60 * 1000,     // ...in 10 minutes
  writesPerSwap: 400,                // any writes to one swap, in 10 minutes
  kept: 30,                           // swaps one account keeps
};

const httpError = Core.fail;
const newSwapId = () => crypto.randomBytes(12).toString('base64url');  // 96 bits, 16 characters
const newKey = () => crypto.randomBytes(16).toString('base64url');      // 128 bits, 22 characters
const newBid = () => `b${crypto.randomBytes(8).toString('hex')}`;        // a baker's id: safe as a key inside a document

function tagOf(key, id) { return crypto.createHash('sha256').update(`dozen browser v1:${key}:${id}`).digest('base64url').slice(0, 32); }
const same = (a, b) => typeof a === 'string' && typeof b === 'string' && a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));

function hmacKey(secret, label) { return crypto.createHmac('sha256', String(secret)).update(label).digest(); }
/** What is kept for a baker's own phone: never the key itself. */
function bakerTag(key, id, bid) { return crypto.createHash('sha256').update(`dozen baker v1:${key}:${id}:${bid}`).digest('base64url').slice(0, 32); }
/** Which baker a phone is: the one whose stored hash its key makes - or ''. */
function bakerFor(doc, me) {
  const b = me && Core.bakerOf(doc, me.bid);
  return b && same(b.th, bakerTag(me.k, doc.id, me.bid)) ? me.bid : '';
}
/** The account's own list of swaps: one tag per account. */
function ownerTag(uid, secret) { return crypto.createHmac('sha256', hmacKey(secret, 'dozen owner v1')).update(String(uid)).digest('base64url').slice(0, 27); }
/** A starter's tie to an account, different in every swap. */
function hostTag(uid, hid, secret) { return crypto.createHmac('sha256', hmacKey(secret, 'dozen host v1')).update(`${uid}:${hid}`).digest('base64url').slice(0, 27); }

/** The keys every change to a swap adds. */
function touch(cur, now) { return { v: (cur.v || 0) + 1, updatedAt: new Date(now).toISOString() }; }

/** Is this browser (or, signed in, this account) the one that started it? */
function isHost(doc, key, tag) {
  const h = doc && doc.host;
  if (!h) return false;
  if (key && same(h.keyHash, tagOf(key, doc.id))) return true;
  return Boolean(tag && same(h.owner, tag));
}
/** Does this link key open the swap? */
function canJoin(doc, k) { return Boolean(doc && Core.isKey(k) && Core.isKey(doc.share) && same(doc.share, k)); }

module.exports = { LIMITS, httpError, newSwapId, newKey, newBid, tagOf, bakerTag, bakerFor, same, ownerTag, hostTag, touch, isHost, canJoin };
