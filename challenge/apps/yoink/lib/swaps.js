// A swap: started by the organizer's phone with NO account, joined by
// everyone else with a link (or the six-character code) and a first name -
// also with no account.
//
// Pure helpers, no store: the server reads the document, decides with
// YoinkCore, and writes what comes back.
//
//   swaps/<id>  {code, title, note, where, steals, finale, open, signup, v,
//                host: {name, keyHash, owner?, pid?},
//                players: {<pid>: {name, ts, by?}},
//                members: {<tag>: {name, ts, pid?}},
//                gifts: {<pid>: {what, ts}}      (apart only: what each brings)
//                started, order: [pid], wrap: [pid] (apart: gift n is wrap[n-1]'s),
//                log: [{t, p, what | n | g, at, by}], createdAt, updatedAt}
//
// - A browser is known by an HttpOnly key (22 random characters), never
//   stored: `tag` = sha256 of the key and the swap id, different in every
//   swap, so two swaps cannot be linked to one phone. A member's key in
//   `members` is its tag; the organizer's is `host.keyHash`.
// - `host.owner`, only for an organizer who signed in and asked to keep the
//   swap: an HMAC of the account id AND the swap id.
// - A swap is deleted by the read that finds it 30 days after its last
//   change (there is no timer).

const crypto = require('crypto');
const Core = require('../public/yoink-core');

const LIMITS = {
  swapsPerIp: 10,                     // new swaps one address may start...
  swapsWindowMs: 60 * 60 * 1000,       // ...an hour
  joinsPerIp: 60,                     // new phones one address may add...
  joinsWindowMs: 60 * 60 * 1000,      // ...an hour (a whole party on one wifi)
  missesPerIp: 30,                    // DISTINCT wrong codes or ids one address may try...
  missWindowMs: 15 * 60 * 1000,       // ...in 15 minutes, then even the right one waits
  writesPerIp: 900,                   // any writes, per address...
  writesWindowMs: 10 * 60 * 1000,     // ...in 10 minutes
  writesPerMember: 200,               // any writes, per browser in a swap
  writesMemberWindowMs: 10 * 60 * 1000,
  kept: 30,                           // swaps one account keeps
};

const httpError = Core.fail;

function randomFrom(alphabet, len) {
  let out = '';
  while (out.length < len) {
    for (const b of crypto.randomBytes(len * 2)) {
      if (b < 256 - (256 % alphabet.length)) out += alphabet[b % alphabet.length];
      if (out.length === len) break;
    }
  }
  return out;
}
const newCode = () => randomFrom(Core.CODE_ALPHABET, Core.CODE_LEN);    // 32^6, about 1.07 billion
const newGid = () => crypto.randomBytes(12).toString('base64url');      // 96 bits, 16 characters
const newKey = () => crypto.randomBytes(16).toString('base64url');      // 22 characters
const rand = (n) => crypto.randomInt(n);

function tagOf(key, id) { return crypto.createHash('sha256').update(`yoink browser v1:${key}:${id}`).digest('base64url').slice(0, 32); }
const same = (a, b) => typeof a === 'string' && typeof b === 'string' && a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));

function hmacKey(secret, label) { return crypto.createHmac('sha256', String(secret)).update(label).digest(); }
/** The account's own list: one tag per account. */
function ownerTag(uid, secret) { return crypto.createHmac('sha256', hmacKey(secret, 'yoink owner v1')).update(String(uid)).digest('base64url').slice(0, 27); }
/** An organizer's link to an account, different in every swap. */
function seatTag(uid, gid, secret) { return crypto.createHmac('sha256', hmacKey(secret, 'yoink seat v1')).update(`${uid}:${gid}`).digest('base64url').slice(0, 27); }

/** The keys every change to a swap adds. */
function touch(cur, now) { return { v: (cur.v || 0) + 1, updatedAt: new Date(now).toISOString() }; }

/** Is this browser (or, signed in, this account's seat) the organizer? */
function isHost(doc, key, seat) {
  const h = doc && doc.host;
  if (!h) return false;
  if (key && same(h.keyHash, tagOf(key, doc.id))) return true;
  return Boolean(seat && same(h.owner, seat));
}

module.exports = { LIMITS, httpError, newCode, newGid, newKey, rand, tagOf, same, ownerTag, seatTag, touch, isHost };
