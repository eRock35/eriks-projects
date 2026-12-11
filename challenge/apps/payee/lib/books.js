// A book: one business's year-end list for one tax year, started by one
// phone with NO account. Each payee has a link of their own (no account
// either), and there is one read-only link for an accountant.
//
// Pure helpers, no store: the server reads the document, decides with
// PayeeCore, and writes what comes back.
//
//   books/<id>  {title, year, v, share,
//                host: {name, keyHash, owner?},
//                payees: {<pid>: {name, kind, ent, direct, card, note,
//                                 w9, asks?, askedOn?, filed?,
//                                 said?: {ent, sent, how, match, note, at},
//                                 k, at}},
//                createdAt, updatedAt}
//
// - The starter's browser is known by an HttpOnly key (22 random
//   characters), never stored: `host.keyHash` = sha256 of the key and the
//   book id, different in every book.
// - `host.owner`, only for a starter who signed in and asked to keep the
//   book: an HMAC of the account id AND the book id.
// - `share` is the key in the read-only link, and `payees.<pid>.k` the key
//   in that payee's own link. Both are stored as they are, because the
//   starter has to be able to show a link again. A payee's key opens their
//   own row and nothing else; the read-only key opens the book and changes
//   nothing but a "filed" tick. Either can be replaced.
// - A book is deleted by the read that finds it 200 days after its last
//   change (there is no timer).

const crypto = require('crypto');
const Core = require('../public/payee-core');

const LIMITS = {
  booksPerIp: 10,                     // new books one address may start...
  booksWindowMs: 60 * 60 * 1000,      // ...an hour
  missesPerIp: 30,                    // DISTINCT wrong ids or links one address may try...
  missWindowMs: 15 * 60 * 1000,       // ...in 15 minutes, then even the right one waits
  writesPerIp: 900,                   // any writes, per address...
  writesWindowMs: 10 * 60 * 1000,     // ...in 10 minutes
  writesPerBook: 400,                 // any writes to one book, in 10 minutes
  kept: 30,                           // books one account keeps
};

const httpError = Core.fail;
const newBookId = () => crypto.randomBytes(12).toString('base64url');  // 96 bits, 16 characters
const newKey = () => crypto.randomBytes(16).toString('base64url');      // 128 bits, 22 characters
const newPid = () => `p${crypto.randomBytes(8).toString('hex')}`;        // a payee's id: safe as a key inside a document

function tagOf(key, id) { return crypto.createHash('sha256').update(`payee browser v1:${key}:${id}`).digest('base64url').slice(0, 32); }
const same = (a, b) => typeof a === 'string' && typeof b === 'string' && a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));

function hmacKey(secret, label) { return crypto.createHmac('sha256', String(secret)).update(label).digest(); }
/** The account's own list of books: one tag per account. */
function ownerTag(uid, secret) { return crypto.createHmac('sha256', hmacKey(secret, 'payee owner v1')).update(String(uid)).digest('base64url').slice(0, 27); }
/** A starter's tie to an account, different in every book. */
function hostTag(uid, hid, secret) { return crypto.createHmac('sha256', hmacKey(secret, 'payee host v1')).update(`${uid}:${hid}`).digest('base64url').slice(0, 27); }

/** The keys every change to a book adds. */
function touch(cur, now) { return { v: (cur.v || 0) + 1, updatedAt: new Date(now).toISOString() }; }

/** Is this browser (or, signed in, this account) the one that started it? */
function isHost(doc, key, tag) {
  const h = doc && doc.host;
  if (!h) return false;
  if (key && same(h.keyHash, tagOf(key, doc.id))) return true;
  return Boolean(tag && same(h.owner, tag));
}
/** Does this key open the book to read? */
function canRead(doc, k) { return Boolean(doc && Core.isKey(k) && Core.isKey(doc.share) && same(doc.share, k)); }
/** Does this key open this payee's own row? */
function canAnswer(doc, pid, k) {
  const p = doc && Core.payeeOf(doc, pid);
  return Boolean(p && Core.isKey(k) && Core.isKey(p.k) && same(p.k, k));
}

module.exports = { LIMITS, httpError, newBookId, newKey, newPid, tagOf, same, ownerTag, hostTag, touch, isHost, canRead, canAnswer };
