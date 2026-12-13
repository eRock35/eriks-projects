// A swap: started by one phone with NO account. The bakers' link lets
// everyone baking open the same swap, also with no account.
//
// Pure helpers, no store: the server reads the document, decides with
// DozenCore, and writes what comes back.
//
//   swaps/<id>  {title, day, note, each, extra, dupes, phase, lock?: {n, at},
//                v, share, host: {name, keyHash, owner?},
//                bakers: {<bid>: {name, o, kh?, h?, m?, cookie?, al?, note?,
//                                 recipe?, out?, baked?}},
//                votes?: {<voter bid>: {taste?, looks?, bold?}},
//                createdAt, updatedAt}
//
// - A browser is known by an HttpOnly key (22 random characters), never
//   stored: `host.keyHash` and each baker's `kh` = sha256 of the key and
//   the swap id, different in every swap.
// - `host.owner`, only for a host who signed in and asked to keep the
//   swap: an HMAC of the account id AND the swap id.
// - `share` is the key in the bakers' link. It is stored as it is, because
//   the host has to be able to show the link again; whoever holds it can
//   read the swap, join once and change their own row. It can be replaced.
// - A swap is deleted by the read that finds it 400 days after its last
//   change (there is no timer) - the recipes are still there next December.

const crypto = require('crypto');
const Core = require('../public/dozen-core');

const LIMITS = {
  swapsPerIp: 10,                     // new swaps one address may start...
  swapsWindowMs: 60 * 60 * 1000,      // ...an hour
  missesPerIp: 30,                    // DISTINCT wrong ids or links one address may try...
  missWindowMs: 15 * 60 * 1000,       // ...in 15 minutes, then even the right one waits
  writesPerIp: 900,                   // any writes, per address...
  writesWindowMs: 10 * 60 * 1000,     // ...in 10 minutes
  writesPerSwap: 600,                 // any writes to one swap, in 10 minutes
  kept: 30,                           // swaps one account keeps
};

const httpError = Core.fail;
const newSwapId = () => crypto.randomBytes(12).toString('base64url');   // 96 bits, 16 characters
const newKey = () => crypto.randomBytes(16).toString('base64url');      // 128 bits, 22 characters
const rand = (n) => crypto.randomInt(n);

function tagOf(key, id) { return crypto.createHash('sha256').update(`dozen browser v1:${key}:${id}`).digest('base64url').slice(0, 32); }
const same = (a, b) => typeof a === 'string' && typeof b === 'string' && a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));

function hmacKey(secret, label) { return crypto.createHmac('sha256', String(secret)).update(label).digest(); }
/** The account's own list of swaps: one tag per account. */
function ownerTag(uid, secret) { return crypto.createHmac('sha256', hmacKey(secret, 'dozen owner v1')).update(String(uid)).digest('base64url').slice(0, 27); }
/** A host's tie to an account, different in every swap. */
function hostTag(uid, sid, secret) { return crypto.createHmac('sha256', hmacKey(secret, 'dozen host v1')).update(`${uid}:${sid}`).digest('base64url').slice(0, 27); }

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
/** The baker row this browser joined as - or ''. */
function bakerOf(doc, key) {
  if (!key || !doc) return '';
  const tag = tagOf(key, doc.id);
  return Core.bakerIds(doc).find((bid) => same(doc.bakers[bid].kh, tag)) || '';
}
/** The host's own baker row (whichever of their phones is asking). */
function hostBaker(doc) { return Core.bakerIds(doc).find((bid) => doc.bakers[bid].h) || ''; }

module.exports = { LIMITS, httpError, newSwapId, newKey, rand, tagOf, same, ownerTag, hostTag, touch, isHost, canJoin, bakerOf, hostBaker };
