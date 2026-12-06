// A book: one shop's gift cards, started by one phone with NO account. The
// till link lets staff sell and redeem cards, also with no account.
//
// Pure helpers, no store: the server reads the documents, decides with
// ChitCore, and writes what comes back.
//
//   books/<id>             {shop, terms, tz, v, n, share,
//                           host: {name, keyHash, owner?},
//                           createdAt, updatedAt}
//   cards/<id>_<code>      {book, code, amt, bal, pay, at, by, to?, from?,
//                           msg?, void?: {at, by, why, c},
//                           moves: [{t, c, at, by, n?}]}
//
// - The owner's browser is known by an HttpOnly key (22 random characters),
//   never stored: `host.keyHash` = sha256 of the key and the book id,
//   different in every book.
// - `host.owner`, only for an owner who signed in and asked to keep the
//   book: an HMAC of the account id AND the book id.
// - `share` is the key in the till's link. It is stored as it is, because
//   the owner has to be able to show the link again; whoever holds it can
//   sell a card, look one up BY ITS CODE and redeem it - never list the
//   cards, cancel one, see what the shop owes or change the book. It can
//   be replaced.
// - A card's code is stored as it is: it is the shop's own voucher number,
//   and the owner has to be able to read it back to a customer.
// - A book, with its cards, is deleted by the read that finds it three
//   years after its last change (there is no timer).

const crypto = require('crypto');
const Core = require('../public/chit-core');

const LIMITS = {
  booksPerIp: 10,                     // new books one address may start...
  booksWindowMs: 60 * 60 * 1000,      // ...an hour
  missesPerIp: 30,                    // DISTINCT wrong ids, links or codes one address may try...
  missWindowMs: 15 * 60 * 1000,       // ...in 15 minutes, then even the right one waits
  writesPerIp: 900,                   // any writes, per address...
  writesWindowMs: 10 * 60 * 1000,     // ...in 10 minutes
  writesPerBook: 600,                 // any writes to one book, in 10 minutes
  salesPerBook: 300,                  // cards one book may sell...
  salesWindowMs: 60 * 60 * 1000,      // ...an hour
  exportsPerBook: 30,                 // whole-book downloads, in 10 minutes
  kept: 30,                           // books one account keeps
};

const httpError = Core.fail;
const newBookId = () => crypto.randomBytes(12).toString('base64url');   // 96 bits, 16 characters
const newKey = () => crypto.randomBytes(16).toString('base64url');      // 128 bits, 22 characters
const rand = (n) => crypto.randomInt(n);

function tagOf(key, id) { return crypto.createHash('sha256').update(`chit browser v1:${key}:${id}`).digest('base64url').slice(0, 32); }
const same = (a, b) => typeof a === 'string' && typeof b === 'string' && a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));

function hmacKey(secret, label) { return crypto.createHmac('sha256', String(secret)).update(label).digest(); }
/** The account's own list of books: one tag per account. */
function ownerTag(uid, secret) { return crypto.createHmac('sha256', hmacKey(secret, 'chit owner v1')).update(String(uid)).digest('base64url').slice(0, 27); }
/** An owner's tie to an account, different in every book. */
function hostTag(uid, bid, secret) { return crypto.createHmac('sha256', hmacKey(secret, 'chit host v1')).update(`${uid}:${bid}`).digest('base64url').slice(0, 27); }

/** The keys every change to a book - or to one of its cards - adds. */
function touch(cur, now) { return { v: (Number(cur.v) || 0) + 1, updatedAt: new Date(now).toISOString() }; }

/** Is this browser (or, signed in, this account) the one that started it? */
function isHost(doc, key, tag) {
  const h = doc && doc.host;
  if (!h) return false;
  if (key && same(h.keyHash, tagOf(key, doc.id))) return true;
  return Boolean(tag && same(h.owner, tag));
}
/** Does this link key open the till? */
function canTill(doc, k) { return Boolean(doc && Core.isKey(k) && Core.isKey(doc.share) && same(doc.share, k)); }

module.exports = { LIMITS, httpError, newBookId, newKey, rand, tagOf, same, ownerTag, hostTag, touch, isHost, canTill };
