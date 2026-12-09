// A hand-off: one payment file's check result, sent by one phone or laptop
// with NO account to someone who approves it or sends it back, also with
// no account.
//
// Pure helpers, no store: the server reads the document, decides with
// PreflightCore, and writes what comes back.
//
//   slips/<id>   {title, from, note, slip, key, v, dec: [{by, v, note, at,
//                 same}], host: {keyHash, owner?}, createdAt, updatedAt}
//
// - The sender's browser is known by an HttpOnly key (22 random
//   characters), never stored: `host.keyHash` = sha256 of the key and the
//   slip id, different in every slip.
// - `host.owner`, only for a sender who signed in and asked to keep it: an
//   HMAC of the account id AND the slip id.
// - `key` is the key in the hand-off link. It is stored as it is, because
//   the sender has to be able to show the link again. Whoever holds it
//   reads the slip and answers it; nothing else.
// - A slip is deleted by the read that finds it thirty days after its last
//   change (there is no timer).

const crypto = require('crypto');
const Core = require('../public/preflight-core');

const LIMITS = {
  slipsPerIp: 20,                     // new hand-offs one address may start...
  slipsWindowMs: 60 * 60 * 1000,      // ...an hour
  missesPerIp: 30,                    // DISTINCT wrong ids or links one address may try...
  missWindowMs: 15 * 60 * 1000,       // ...in 15 minutes, then even the right one waits
  writesPerIp: 300,                   // any writes, per address...
  writesWindowMs: 10 * 60 * 1000,     // ...in 10 minutes
  writesPerSlip: 40,                  // answers to one slip, in 10 minutes
  kept: 40,                           // hand-offs one account keeps
};

const httpError = Core.fail;
const newId = () => crypto.randomBytes(12).toString('base64url');    // 96 bits, 16 characters
const newKey = () => crypto.randomBytes(16).toString('base64url');   // 128 bits, 22 characters

function tagOf(key, id) { return crypto.createHash('sha256').update(`preflight browser v1:${key}:${id}`).digest('base64url').slice(0, 32); }
const same = (a, b) => typeof a === 'string' && typeof b === 'string' && a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));

function hmacKey(secret, label) { return crypto.createHmac('sha256', String(secret)).update(label).digest(); }
/** The account's own list of hand-offs: one tag per account. */
function ownerTag(uid, secret) { return crypto.createHmac('sha256', hmacKey(secret, 'preflight owner v1')).update(String(uid)).digest('base64url').slice(0, 27); }
/** A sender's tie to an account, different in every slip. */
function hostTag(uid, sid, secret) { return crypto.createHmac('sha256', hmacKey(secret, 'preflight host v1')).update(`${uid}:${sid}`).digest('base64url').slice(0, 27); }

/** Is this browser (or, signed in, this account) the one that sent it? */
function isHost(doc, key, tag) {
  const h = doc && doc.host;
  if (!h) return false;
  if (key && same(h.keyHash, tagOf(key, doc.id))) return true;
  return Boolean(tag && same(h.owner, tag));
}
/** Does this link key open the slip? */
function canRead(doc, k) { return Boolean(doc && Core.isKey(k) && Core.isKey(doc.key) && same(doc.key, k)); }

module.exports = { LIMITS, httpError, newId, newKey, tagOf, same, ownerTag, hostTag, isHost, canRead };
