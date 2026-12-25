// A shared list: started by one phone with NO account, opened on another
// by its link, also with no account.
//
// Pure helpers, no store: the server reads the document, decides with
// HatfulCore, and writes what comes back.
//
//   lists/<id>  {title, per, secs, teams, round, turn, v, share, look,
//                slips: {<hid>: {text, by, at}},
//                got: {r1: {<hid>: team}, r2: {...}, r3: {...}},
//                createdAt, updatedAt}
//
// - `share` is the key in the host's link (128 random bits): whoever
//   holds it runs the game. `look` is the key in the guests' link: it
//   reads how full the hat is and may put a slip in - nothing else, and
//   it is never sent what is on a slip. Both are stored as they are;
//   neither is ever in what `view` or `hat` sends.
// - A game is deleted by the read that finds it 14 days after its last
//   change (there is no timer).

const crypto = require('crypto');
const Core = require('../public/hatful-core');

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
/** What this link key opens: 'edit' (the owner's link), 'view' (the
 *  customers' link, which can only read) or '' (nothing). */
function canOpen(doc, k) {
  if (!doc || !Core.isKey(k)) return '';
  if (Core.isKey(doc.share) && same(doc.share, k)) return 'edit';
  if (Core.isKey(doc.look) && same(doc.look, k)) return 'view';
  return '';
}

module.exports = { LIMITS, httpError, newListId, newKey, same, touch, canOpen };
