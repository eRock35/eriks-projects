// Crews: a few friends, one code, and a board of the day's scores.
//
// Nobody signs in to be in a crew. A phone makes itself a player id and a
// secret once and keeps both; whoever starts a crew gets a ten-letter code
// to pass on, and whoever has the code can join it. What is kept:
//
//   crews/<code>      { name, createdAt, members: { <player id>: { name,
//                       key, joinedAt } } }
//   days/<code>_<day> { scores: { <player id>: { total, s: [5], at } } }
//
// `key` is a SHA-256 of the player's secret, never the secret: the secret is
// a long random string the page made (not a password someone chose), so one
// plain hash is enough to make the record useless to whoever reads it, and
// it is compared in constant time. The id says whose row a score is; the
// secret proves it. Neither is ever sent back - a board is names and scores.
//
// A score is worked out HERE, from the day's five answers and the same rules
// the page runs (public/eyeball-core.js). A phone never sends a score, so a
// board cannot hold a total the rules could not give. It can still hold a
// perfect one from someone who read the answers out of the rules, which are
// public: a crew is a game among friends, not a contest.
//
// The first score a player posts for a day stands. A day is open while it
// is "today" somewhere on Earth: the UTC day, the one before, the one after.

const crypto = require('crypto');
const C = require('../public/eyeball-core');
const { store } = require('./store');
const daily = require('./daily');

const MAX_MEMBERS = 30;
const MAX_CREWS = 2000;
const WEEK = 7;

const ID = /^[a-z0-9]{16,32}$/;
const SECRET = /^[A-Za-z0-9_-]{24,64}$/;
// What cleanCode reads: no 0 o 1 i l, which look alike when a code is read
// out or typed from a screenshot.
const ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';

const NAME_ERR = 'Use up to 16 letters, numbers or spaces for a name.';
const CREW_NAME_ERR = 'Use up to 24 letters, numbers or spaces for the crew’s name.';
const NO_CREW = 'No crew has that code.';
const NOT_MEMBER = 'Only a member of that crew can do that.';

function err(status, message) { return Object.assign(new Error(message), { status, expose: true }); }
const own = (map, key) => (map && Object.prototype.hasOwnProperty.call(map, key) ? map[key] : null);

/* ------------------------------------------------------------------ *
 * What a phone sends
 * ------------------------------------------------------------------ */

function keyOf(secret) { return crypto.createHash('sha256').update(String(secret)).digest('hex'); }

const HASH = /^[0-9a-f]{64}$/;
function sameKey(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || !HASH.test(a) || !HASH.test(b)) return false;
  return crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
}

function cleanName(v) {
  const name = C.cleanName(v);
  if (!name) throw err(400, NAME_ERR);
  return name;
}
/** A crew's own name: the same rule, with room for 24. */
function cleanCrewName(v) {
  const name = C.cleanName(v, C.CREW_NAME_MAX);
  if (!name) throw err(400, CREW_NAME_ERR);
  return name;
}

/** { id, key } (and { name } when one is wanted) from the body's `player`.
 *  The secret goes no further than this function. */
function cleanPlayer(p, { named = false } = {}) {
  if (!p || typeof p !== 'object' || typeof p.id !== 'string' || typeof p.secret !== 'string' || !ID.test(p.id) || !SECRET.test(p.secret)) {
    throw err(400, 'This phone’s player could not be read.');
  }
  const out = { id: p.id, key: keyOf(p.secret) };
  if (named) out.name = cleanName(p.name);
  return out;
}

function cleanCode(v) {
  const code = C.cleanCode(v);
  if (!code) throw err(404, NO_CREW);
  return code;
}

/** A day scores can still be posted for, or read: a whole number, and
 *  "today" somewhere. */
function cleanDay(v) {
  if (!daily.openDay(v)) throw err(400, 'That day is not open.');
  return v;
}

function newCode() {
  let s = '';
  for (let i = 0; i < 10; i++) s += ALPHABET[crypto.randomInt(ALPHABET.length)];
  return s;
}

/* ------------------------------------------------------------------ *
 * Crews
 * ------------------------------------------------------------------ */

async function create(name, player, now) {
  // Counted by reading them: a list of at most MAX_CREWS + 1 records, and
  // only when a crew is really about to be made.
  const have = await store.list('crews', { limit: MAX_CREWS + 1 });
  if (have.length >= MAX_CREWS) throw err(503, 'Crews are full for now - Eyeball is a trial with room for a limited number of crews. Everything else still works.');
  const at = new Date(now).toISOString();
  // Ten letters out of thirty: two crews drawing the same code is not going
  // to happen, but a crew must never be handed to a stranger if it does.
  for (let tries = 0; tries < 4; tries++) {
    const code = newCode();
    let made = false;
    await store.transact('crews', code, (cur) => {
      made = !cur;
      if (cur) return undefined;
      return { name, createdAt: at, members: { [player.id]: { name: player.name, key: player.key, joinedAt: at } } };
    });
    if (made) return { code, name };
  }
  throw err(503, 'Could not make a crew just now. Try again.');
}

async function join(code, player, now) {
  let name = '';
  await store.transact('crews', code, (cur) => {
    if (!cur) throw err(404, NO_CREW);
    const members = { ...(cur.members || {}) };
    const me = own(members, player.id);
    if (me) {
      // Already in: the same phone changing the name it shows. The same id
      // with another secret is somebody else.
      if (!sameKey(me.key, player.key)) throw err(403, NOT_MEMBER);
      members[player.id] = { ...me, name: player.name };
    } else {
      if (Object.keys(members).length >= MAX_MEMBERS) throw err(409, 'That crew is full.');
      members[player.id] = { name: player.name, key: player.key, joinedAt: new Date(now).toISOString() };
    }
    name = cur.name;
    return { ...cur, members };
  });
  return { code, name };
}

/** Out of the crew. Their scores for past days stay where they are and stop
 *  being shown (a board lists members only); the last one out takes the crew
 *  and its days with them. */
async function leave(code, player) {
  let emptied = null;
  await store.transact('crews', code, (cur) => {
    emptied = null;
    if (!cur) throw err(404, NO_CREW);
    const me = own(cur.members, player.id);
    if (!me) return undefined; // already out
    if (!sameKey(me.key, player.key)) throw err(403, NOT_MEMBER);
    const members = { ...cur.members };
    delete members[player.id];
    if (!Object.keys(members).length) { emptied = { createdAt: cur.createdAt }; return null; }
    return { ...cur, members };
  });
  if (emptied) await forgetDays(code, emptied.createdAt).catch(() => {});
  return { ok: true };
}

/** Every day a crew could have scores for: from the day before it was made
 *  (a day runs a day early in the east) to tomorrow. At most the last 400. */
async function forgetDays(code, createdAt) {
  const last = daily.today() + 1;
  const made = C.dayNumber(String(createdAt || '').slice(0, 10));
  const first = Math.max(1, last - 399, Number.isFinite(made) ? made - 1 : 1);
  const ids = [];
  for (let d = first; d <= last; d++) ids.push(`${code}_${d}`);
  if (ids.length) await store.removeMany('days', ids);
}

function memberOf(crew, player) {
  const me = own(crew.members, player.id);
  if (!me || !sameKey(me.key, player.key)) throw err(403, NOT_MEMBER);
  return me;
}

/* ------------------------------------------------------------------ *
 * Scores and boards
 * ------------------------------------------------------------------ */

async function score(code, player, day, answers, now) {
  const crew = await store.get('crews', code);
  if (!crew) throw err(404, NO_CREW);
  memberOf(crew, player);
  const r = C.scoreDay(day, answers);
  if (!r) throw err(400, 'Those are not a day’s five answers.');
  let out = null;
  await store.transact('days', `${code}_${day}`, (cur) => {
    const scores = { ...((cur && cur.scores) || {}) };
    const had = own(scores, player.id);
    // The first one stands: a second go at the same charts is not the same game.
    if (had) { out = { ok: true, total: had.total, scores: had.s, kept: true }; return undefined; }
    scores[player.id] = { total: r.total, s: r.scores, at: now };
    out = { ok: true, total: r.total, scores: r.scores };
    return { scores };
  });
  return out;
}

/** A crew's board for one day, and the seven days ending on it. Names and
 *  scores only: `me` marks the asker's own row, and no id leaves here. */
async function board(code, day, me) {
  const crew = await store.get('crews', code);
  if (!crew) throw err(404, NO_CREW);
  const members = crew.members || {};
  const days = [];
  for (let d = day; d > day - WEEK && d >= 1; d--) days.push(d);
  const docs = await Promise.all(days.map((d) => store.get('days', `${code}_${d}`)));
  const today = [];
  const week = new Map();
  docs.forEach((doc, i) => {
    for (const [id, s] of Object.entries((doc && doc.scores) || {})) {
      const m = own(members, id);
      if (!m || !s || !Number.isInteger(s.total)) continue; // someone who has left
      if (i === 0) today.push({ name: m.name, total: s.total, scores: Array.isArray(s.s) ? s.s : [], me: id === me, at: Number(s.at) || 0 });
      const w = week.get(id) || { name: m.name, total: 0, days: 0, me: id === me, joinedAt: String(m.joinedAt || '') };
      w.total += s.total;
      w.days += 1;
      week.set(id, w);
    }
  });
  today.sort((a, b) => b.total - a.total || a.at - b.at);
  // Level on points: the one who got there in fewer days, then whoever has been in the crew longer.
  const weekRows = Array.from(week.values()).sort((a, b) => b.total - a.total || a.days - b.days || a.joinedAt.localeCompare(b.joinedAt));
  return {
    code,
    name: crew.name,
    day,
    members: Object.keys(members).length,
    today: today.map(({ at, ...row }) => row),
    week: weekRows.map(({ joinedAt, ...row }) => row),
  };
}

module.exports = { create, join, leave, score, board, cleanPlayer, cleanName, cleanCrewName, cleanCode, cleanDay, newCode, keyOf, sameKey, MAX_MEMBERS, MAX_CREWS, ALPHABET, NAME_ERR, CREW_NAME_ERR };
