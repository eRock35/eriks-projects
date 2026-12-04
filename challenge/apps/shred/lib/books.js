// A schedule: started by the keeper's phone with NO account. Each owner in
// it has a link of their own that opens the rows they look after and
// nothing else; the approver has one link that opens the schedule to read
// and approve - both with no account.
//
// Pure helpers, no store: the server reads the document, decides with
// ShredCore, and writes what comes back.
//
//   books/<id>  {title, v,
//                host: {name, keyHash, owner?}, sign: {k},
//                people: {<pid>: {name, ts, k}},
//                rows: {<rid>: {label, cat, where, basis, n, unit, from,
//                               every, pid, ts, since, g?, hold?, cant?}},
//                ev: [{t, rid, label, d, at, by, cut, from, keep, c?, n?}],
//                approval?: {at, d, by, fp}, review?: {at, by, n},
//                log: [{t, at, by, i?, p?, x?}], createdAt, updatedAt}
//
// - The keeper's browser is known by an HttpOnly key (22 random
//   characters), never stored: `host.keyHash` = sha256 of the key and the
//   schedule id, different in every schedule.
// - `host.owner`, only for a keeper who signed in and asked to keep the
//   schedule: an HMAC of the account id AND the schedule id.
// - `people.<pid>.k` and `sign.k` are the keys in an owner's and the
//   approver's link. They are stored as they are, because the keeper has
//   to be able to show the links again; the keeper can replace either.
// - A schedule is deleted by the read that finds it 400 days after its
//   last change (there is no timer).

const crypto = require('crypto');
const Core = require('../public/shred-core');

const LIMITS = {
  booksPerIp: 10,                     // new schedules one address may start...
  booksWindowMs: 60 * 60 * 1000,      // ...an hour
  missesPerIp: 30,                    // DISTINCT wrong ids or links one address may try...
  missWindowMs: 15 * 60 * 1000,       // ...in 15 minutes, then even the right one waits
  writesPerIp: 900,                   // any writes, per address...
  writesWindowMs: 10 * 60 * 1000,     // ...in 10 minutes
  writesPerSeat: 300,                 // any writes, per keeper, owner's link or approver's link, in a schedule
  writesSeatWindowMs: 10 * 60 * 1000,
  kept: 30,                           // schedules one account keeps
};

const httpError = Core.fail;
const newGid = () => crypto.randomBytes(12).toString('base64url');      // 96 bits, 16 characters
const newKey = () => crypto.randomBytes(16).toString('base64url');      // 128 bits, 22 characters
const rand = (n) => crypto.randomInt(n);

function tagOf(key, id) { return crypto.createHash('sha256').update(`shred browser v1:${key}:${id}`).digest('base64url').slice(0, 32); }
const same = (a, b) => typeof a === 'string' && typeof b === 'string' && a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));

function hmacKey(secret, label) { return crypto.createHmac('sha256', String(secret)).update(label).digest(); }
/** The account's own list: one tag per account. */
function ownerTag(uid, secret) { return crypto.createHmac('sha256', hmacKey(secret, 'shred owner v1')).update(String(uid)).digest('base64url').slice(0, 27); }
/** A keeper's link to an account, different in every schedule. */
function seatTag(uid, gid, secret) { return crypto.createHmac('sha256', hmacKey(secret, 'shred seat v1')).update(`${uid}:${gid}`).digest('base64url').slice(0, 27); }

/** The keys every change to a schedule adds. */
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

/** Does this link key open the approver's page? */
function isSigner(doc, k) { return Boolean(doc && doc.sign && Core.isKey(k) && Core.isKey(doc.sign.k) && same(doc.sign.k, k)); }

module.exports = { LIMITS, isSigner, httpError, newGid, newKey, rand, tagOf, same, ownerTag, seatTag, touch, isHost, isHolder };
