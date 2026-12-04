// A plan: started by the host's phone with NO account. The guests' link
// opens the chart to read, also with no account.
//
// Pure helpers, no store: the server reads the document, decides with
// SeatedCore, and writes what comes back.
//
//   plans/<id>  {title, when, v, share,
//                host: {name, keyHash, owner?},
//                tables: {<tid>: {name, shape, seats, o}},
//                guests: {<gid>: {name, ts, grp?, tid?, seat?, lock?}},
//                rules:  {<rid>: {t: 'with' | 'apart', a, b}},
//                createdAt, updatedAt}
//
// - The host's browser is known by an HttpOnly key (22 random characters),
//   never stored: `host.keyHash` = sha256 of the key and the plan id,
//   different in every plan.
// - `host.owner`, only for a host who signed in and asked to keep the
//   plan: an HMAC of the account id AND the plan id.
// - `share` is the key in the guests' link. It is stored as it is, because
//   the host has to be able to show the link again; it opens the chart to
//   read and nothing else, and the host can replace it.
// - A plan is deleted by the read that finds it 120 days after its last
//   change (there is no timer).

const crypto = require('crypto');
const Core = require('../public/seated-core');

const LIMITS = {
  plansPerIp: 10,                     // new plans one address may start...
  plansWindowMs: 60 * 60 * 1000,      // ...an hour
  missesPerIp: 30,                    // DISTINCT wrong ids or links one address may try...
  missWindowMs: 15 * 60 * 1000,       // ...in 15 minutes, then even the right one waits
  writesPerIp: 900,                   // any writes, per address...
  writesWindowMs: 10 * 60 * 1000,     // ...in 10 minutes
  writesPerPlan: 400,                 // any writes to one plan, in 10 minutes
  arrangesPerPlan: 40,                // "Seat everyone", per plan, in 10 minutes
  kept: 30,                           // plans one account keeps
};

const httpError = Core.fail;
const newPlanId = () => crypto.randomBytes(12).toString('base64url');   // 96 bits, 16 characters
const newKey = () => crypto.randomBytes(16).toString('base64url');      // 128 bits, 22 characters
const rand = (n) => crypto.randomInt(n);
const newSeed = () => crypto.randomInt(1, 2 ** 31);

function tagOf(key, id) { return crypto.createHash('sha256').update(`seated browser v1:${key}:${id}`).digest('base64url').slice(0, 32); }
const same = (a, b) => typeof a === 'string' && typeof b === 'string' && a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));

function hmacKey(secret, label) { return crypto.createHmac('sha256', String(secret)).update(label).digest(); }
/** The account's own list: one tag per account. */
function ownerTag(uid, secret) { return crypto.createHmac('sha256', hmacKey(secret, 'seated owner v1')).update(String(uid)).digest('base64url').slice(0, 27); }
/** A host's link to an account, different in every plan. */
function seatTag(uid, pid, secret) { return crypto.createHmac('sha256', hmacKey(secret, 'seated host v1')).update(`${uid}:${pid}`).digest('base64url').slice(0, 27); }

/** The keys every change to a plan adds. */
function touch(cur, now) { return { v: (cur.v || 0) + 1, updatedAt: new Date(now).toISOString() }; }

/** Is this browser (or, signed in, this account) the host? */
function isHost(doc, key, seat) {
  const h = doc && doc.host;
  if (!h) return false;
  if (key && same(h.keyHash, tagOf(key, doc.id))) return true;
  return Boolean(seat && same(h.owner, seat));
}
/** Does this link key open the chart? */
function canSee(doc, k) { return Boolean(doc && Core.isKey(k) && Core.isKey(doc.share) && same(doc.share, k)); }

module.exports = { LIMITS, httpError, newPlanId, newKey, newSeed, rand, tagOf, same, ownerTag, seatTag, touch, isHost, canSee };
