// A sing: one evening of carols, started by one phone with NO account.
// The sing's link lets everyone else follow the words, also with no
// account.
//
// Pure helpers, no store: the server reads the document, decides with
// CarolCore, and writes what comes back.
//
//   sings/<id>  {title, when, phase, v, share,
//                host: {name, sid, keyHash, owner?},
//                singers: {<sid>: {name, ask, th?, at}},
//                set: [{id, s, n, tr}], pos: {i, p}, sung: {<item id>: 1},
//                createdAt, updatedAt}
//
// - The leader's browser is known by an HttpOnly key (22 random
//   characters), never stored: `host.keyHash` = sha256 of the key and the
//   sing id, different in every sing.
// - `host.owner`, only for a leader who signed in and asked to keep the
//   sing: an HMAC of the account id AND the sing id.
// - `share` is the key in the sing's link. It is stored as it is, because
//   the leader has to be able to show the link again; whoever holds it
//   can follow the words and add a first name - never change the set
//   list, the leader's place, the details or the link, or learn whether a
//   sing exists. It can be replaced.
// - A singer who added a first name is known by a key their own phone
//   holds (22 random characters, handed over once). `singers.<sid>.th` =
//   sha256 of that key, the sing id and the singer id.
// - A sing is deleted by the read that finds it 30 days after its last
//   change (there is no timer).

const crypto = require('crypto');
const Core = require('../public/carol-core');

const LIMITS = {
  singsPerIp: 10,                    // new sings one address may start...
  singsWindowMs: 60 * 60 * 1000,     // ...an hour
  missesPerIp: 30,                    // DISTINCT wrong ids or links one address may try...
  missWindowMs: 15 * 60 * 1000,       // ...in 15 minutes, then even the right one waits
  writesPerIp: 900,                   // any writes, per address...
  writesWindowMs: 10 * 60 * 1000,     // ...in 10 minutes
  writesPerSing: 400,                // any writes to one sing, in 10 minutes
  kept: 30,                           // sings one account keeps
};

const httpError = Core.fail;
const newSingId = () => crypto.randomBytes(12).toString('base64url');  // 96 bits, 16 characters
const newKey = () => crypto.randomBytes(16).toString('base64url');      // 128 bits, 22 characters
const newSid = () => `s${crypto.randomBytes(8).toString('hex')}`;        // a singer's id: safe as a key inside a document
const newItemId = () => `i${crypto.randomBytes(4).toString('hex')}`;     // a place on the set list

function tagOf(key, id) { return crypto.createHash('sha256').update(`carol browser v1:${key}:${id}`).digest('base64url').slice(0, 32); }
const same = (a, b) => typeof a === 'string' && typeof b === 'string' && a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));

function hmacKey(secret, label) { return crypto.createHmac('sha256', String(secret)).update(label).digest(); }
/** What is kept for a singer's own phone: never the key itself. */
function singerTag(key, id, sid) { return crypto.createHash('sha256').update(`carol singer v1:${key}:${id}:${sid}`).digest('base64url').slice(0, 32); }
/** Which singer a phone is: the one whose stored hash its key makes - or ''. */
function singerFor(doc, me) {
  const b = me && Core.singerOf(doc, me.sid);
  return b && same(b.th, singerTag(me.k, doc.id, me.sid)) ? me.sid : '';
}
/** The account's own list of sings: one tag per account. */
function ownerTag(uid, secret) { return crypto.createHmac('sha256', hmacKey(secret, 'carol owner v1')).update(String(uid)).digest('base64url').slice(0, 27); }
/** A leader's tie to an account, different in every sing. */
function hostTag(uid, hid, secret) { return crypto.createHmac('sha256', hmacKey(secret, 'carol host v1')).update(`${uid}:${hid}`).digest('base64url').slice(0, 27); }

/** The keys every change to a sing adds. */
function touch(cur, now) { return { v: (cur.v || 0) + 1, updatedAt: new Date(now).toISOString() }; }

/** Is this browser (or, signed in, this account) the one that started it? */
function isHost(doc, key, tag) {
  const h = doc && doc.host;
  if (!h) return false;
  if (key && same(h.keyHash, tagOf(key, doc.id))) return true;
  return Boolean(tag && same(h.owner, tag));
}
/** Does this link key open the sing? */
function canJoin(doc, k) { return Boolean(doc && Core.isKey(k) && Core.isKey(doc.share) && same(doc.share, k)); }

module.exports = { LIMITS, httpError, newSingId, newKey, newSid, newItemId, tagOf, singerTag, singerFor, same, ownerTag, hostTag, touch, isHost, canJoin };
