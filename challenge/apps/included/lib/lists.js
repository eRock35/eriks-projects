// A shared list: started by one phone with NO account, opened on another
// by its link, also with no account.
//
// Pure helpers, no store: the server reads the document, decides with
// IncludedCore, and writes what comes back.
//
//   lists/<id>  {title, when, spare, v, share,
//                items: {<gid>: {name, who, cell, n, inc, charge, build,
//                                tool, update, done: {b, c, a, u}, at}},
//                createdAt, updatedAt}
//
// - `share` is the key in the list's link (128 random bits). It is stored
//   as it is and never sent back after the list is made: whoever holds the
//   link holds the list, and both phones may change it - that is the point.
// - A list is deleted by the read that finds it 60 days after its last
//   change (there is no timer).

const crypto = require('crypto');
const Core = require('../public/included-core');

const LIMITS = {
  listsPerIp: 10,                     // new shared lists one address may start...
  listsWindowMs: 60 * 60 * 1000,      // ...an hour
  missesPerIp: 30,                    // DISTINCT wrong ids or links one address may try...
  missWindowMs: 15 * 60 * 1000,       // ...in 15 minutes, then even the right one waits
  writesPerIp: 600,                   // any writes, per address...
  writesWindowMs: 10 * 60 * 1000,     // ...in 10 minutes
  writesPerList: 400,                 // any writes to one list, in 10 minutes
};

const httpError = Core.fail;
const newListId = () => crypto.randomBytes(12).toString('base64url');  // 96 bits, 16 characters
const newKey = () => crypto.randomBytes(16).toString('base64url');     // 128 bits, 22 characters
const same = (a, b) => typeof a === 'string' && typeof b === 'string' && a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));

/** The keys every change to a list adds. */
function touch(cur, now) { return { v: (cur.v || 0) + 1, updatedAt: new Date(now).toISOString() }; }
/** Does this link key open the list? */
function canOpen(doc, k) { return Boolean(doc && Core.isKey(k) && Core.isKey(doc.share) && same(doc.share, k)); }

module.exports = { LIMITS, httpError, newListId, newKey, same, touch, canOpen };
