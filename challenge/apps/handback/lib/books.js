// A register: started by the keeper's phone with NO account. Each person in
// it has a link of their own that opens their own kit and nothing else -
// also with no account.
//
// Pure helpers, no store: the server reads the document, decides with
// HandbackCore, and writes what comes back.
//
//   books/<id>  {title, note, cur, v,
//                host: {name, keyHash, owner?},
//                people: {<pid>: {name, ts, k, leave?: {last, at, lines, done?}}},
//                items:  {<iid>: {kind, label, tag, value, pid, ts, since,
//                                 ack?, flag?, way?, cond?, off?}},
//                log: [{t, at, by, i?, p?, x?}], createdAt, updatedAt}
//
// - The keeper's browser is known by an HttpOnly key (22 random
//   characters), never stored: `host.keyHash` = sha256 of the key and the
//   register id, different in every register.
// - `host.owner`, only for a keeper who signed in and asked to keep the
//   register: an HMAC of the account id AND the register id.
// - `people.<pid>.k` is the key in that person's link. It is stored as it
//   is, because the keeper has to be able to show the link again; it opens
//   that one person's list and nothing else, and the keeper can replace it.
// - A register is deleted by the read that finds it 400 days after its
//   last change (there is no timer).

const crypto = require('crypto');
const Core = require('../public/handback-core');

const LIMITS = {
  booksPerIp: 10,                     // new registers one address may start...
  booksWindowMs: 60 * 60 * 1000,      // ...an hour
  missesPerIp: 30,                    // DISTINCT wrong ids or links one address may try...
  missWindowMs: 15 * 60 * 1000,       // ...in 15 minutes, then even the right one waits
  writesPerIp: 900,                   // any writes, per address...
  writesWindowMs: 10 * 60 * 1000,     // ...in 10 minutes
  writesPerSeat: 300,                 // any writes, per keeper or per person's link, in a register
  writesSeatWindowMs: 10 * 60 * 1000,
  kept: 30,                           // registers one account keeps
};

const httpError = Core.fail;
const newGid = () => crypto.randomBytes(12).toString('base64url');      // 96 bits, 16 characters
const newKey = () => crypto.randomBytes(16).toString('base64url');      // 128 bits, 22 characters
const rand = (n) => crypto.randomInt(n);

function tagOf(key, id) { return crypto.createHash('sha256').update(`handback browser v1:${key}:${id}`).digest('base64url').slice(0, 32); }
const same = (a, b) => typeof a === 'string' && typeof b === 'string' && a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));

function hmacKey(secret, label) { return crypto.createHmac('sha256', String(secret)).update(label).digest(); }
/** The account's own list: one tag per account. */
function ownerTag(uid, secret) { return crypto.createHmac('sha256', hmacKey(secret, 'handback owner v1')).update(String(uid)).digest('base64url').slice(0, 27); }
/** A keeper's link to an account, different in every register. */
function seatTag(uid, gid, secret) { return crypto.createHmac('sha256', hmacKey(secret, 'handback seat v1')).update(`${uid}:${gid}`).digest('base64url').slice(0, 27); }

/** The keys every change to a register adds. */
function touch(cur, now) { return { v: (cur.v || 0) + 1, updatedAt: new Date(now).toISOString() }; }

/** Is this browser (or, signed in, this account's seat) the keeper? */
function isHost(doc, key, seat) {
  const h = doc && doc.host;
  if (!h) return false;
  if (key && same(h.keyHash, tagOf(key, doc.id))) return true;
  return Boolean(seat && same(h.owner, seat));
}
/** Does this link key open this person's list? */
function isHolder(doc, pid, k) {
  const p = Core.isPid(pid) && Core.own(doc.people, pid) ? doc.people[pid] : null;
  return Boolean(p && Core.isKey(k) && same(p.k, k));
}

module.exports = { LIMITS, httpError, newGid, newKey, rand, tagOf, same, ownerTag, seatTag, touch, isHost, isHolder };
