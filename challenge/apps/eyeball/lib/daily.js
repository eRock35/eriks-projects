// Which alerts are due, for whom - and sending each exactly once.
//
// A day in Eyeball is a calendar day where the player is, so each phone is
// asked about on its own clock (its time zone is kept with its
// subscription). With n the number of the day it is there, a phone gets:
//
//   - daily: "Eyeball #n is up", in the hour it chose (8 AM unless it said
//     otherwise) if it has not played day n yet. The check that sends these
//     runs every fifteen minutes and can run late or be skipped, so the
//     alert is due for two hours from the chosen hour - never past
//     midnight, when it would be about a day that is over;
//   - nudge: at 8 or 9 in the evening, if it left that switch on, has a
//     streak of two days or more that is still alive (it played day n - 1),
//     and has not played day n. A phone whose daily alert comes at 7 PM or
//     later gets none: the two would arrive together.
//
// Every alert has a key (`daily-<n>`, `nudge-<n>`); the keys sent are kept
// on the phone's record for four days, so a tick that runs twice sends
// nothing twice.
//
// What a phone has played is only what its own page said (POST
// /api/push/played): the day number it last finished and its streak then.
// Nothing here is a score, and nothing is checked - a phone that lies about
// it changes the wording of its own alerts and nothing else.

const C = require('../public/eyeball-core');
const { store } = require('./store');
const push = require('./push');

// The one clock the server reads. Tests move it.
const clock = { now: () => Date.now() };

// Every phone with alerts on is read on each tick, and at a busy hour each
// one's push goes out inside that one request. Five hundred is what a few
// ticks can carry; past it a new phone is told alerts are full (everything
// else still works).
const MAX_PHONES = 500;

let lastTick = 0;
let cursor = 0;
const MIN_GAP = 55 * 1000;
const KEEP_SENT = 4 * 86400000;
const WINDOW_H = 2; // how long after its hour a daily alert is still worth sending
const NUDGE_HOURS = [20, 21];
const TTL_S = 3 * 3600;
// One tick is one request, and a request must end. Past this it stops and
// the next tick starts where this one left off.
const BUDGET_MS = 40 * 1000;
const timer = { now: () => Date.now() };

/* ------------------------------------------------------------------ *
 * Days
 * ------------------------------------------------------------------ */

/** The day number it is by the UTC calendar. Wherever a phone is, its own
 *  "today" is this day, the one before or the one after. */
function today() {
  return C.dayNumber(new Date(clock.now()).toISOString().slice(0, 10));
}

/** Is this a day somebody somewhere could be playing right now? */
function openDay(n) {
  return C.validDay(n) && Math.abs(n - today()) <= 1;
}

/** A day number a phone says it last played: a real day, and not one that
 *  has not begun anywhere yet. Anything else is 0, "none". */
function cleanDay(v) {
  return C.validDay(v) && v <= today() + 1 ? v : 0;
}
function cleanStreak(v) {
  return Number.isInteger(v) && v >= 0 && v <= 10000 ? v : 0;
}
const whole = (v) => (Number.isInteger(v) && v >= 0 ? v : 0);

// The zones this engine lists, and UTC, which it leaves off the list.
const ZONES = new Set([...Intl.supportedValuesOf('timeZone'), 'UTC']);
/** The time zone a phone names, as a name this server can tell the time in -
 *  or null. A browser may spell a zone the older or the newer way round from
 *  this engine's list (Asia/Kolkata and Asia/Calcutta, Europe/Kyiv and
 *  Europe/Kiev): Intl knows both, and the name kept is the one it answers
 *  with. Only names are taken - never an offset such as +05:00. */
function cleanZone(tz) {
  if (typeof tz !== 'string' || tz.length > 64) return null;
  if (ZONES.has(tz)) return tz;
  if (!/^[A-Za-z_]+(\/[A-Za-z0-9_+-]+){0,2}$/.test(tz)) return null;
  try { return new Intl.DateTimeFormat('en-US', { timeZone: tz }).resolvedOptions().timeZone; } catch (e) { return null; }
}

/** What a phone says it has played, set against what is kept for it: the
 *  later day stands, and the streak that came with it. (An old request
 *  that arrives late must not wind a streak back.) */
function latest(cur, day, streak) {
  const given = { lastDay: cleanDay(day), streak: cleanStreak(streak) };
  if (!cur) return given;
  const had = { lastDay: whole(cur.lastDay), streak: whole(cur.streak) };
  return given.lastDay >= had.lastDay ? given : had;
}

/* ------------------------------------------------------------------ *
 * The words
 * ------------------------------------------------------------------ */

function dailyMessage(n, streak) {
  return {
    title: `Eyeball #${n} is up`,
    body: streak >= 2 ? `Five charts, about a minute. Your streak is ${streak} days.` : 'Five charts, about a minute. How sharp is your eye today?',
    tag: `daily-${n}`,
    url: './',
  };
}

function nudgeMessage(n, streak) {
  return {
    title: `Your ${streak}-day streak ends tonight`,
    body: 'Today’s five charts take about a minute.',
    tag: `nudge-${n}`,
    url: './',
  };
}

/* ------------------------------------------------------------------ *
 * Who is due what
 * ------------------------------------------------------------------ */

/** The alerts due for one phone right now (not yet filtered by `sent`). */
function dueFor(sub, now) {
  const out = [];
  const pr = push.cleanPrefs(sub.prefs);
  const z = C.zoned(now, sub.tz);
  const n = C.dayNumber(z.ymd);
  if (!C.validDay(n)) return out; // before day 1 there is nothing to play
  const last = whole(sub.lastDay);
  if (last >= n) return out; // today's five are done
  // A streak is alive while yesterday was played; one of a single day is
  // not worth a word.
  const streak = last >= 1 && last === n - 1 ? whole(sub.streak) : 0;
  // No wrap past midnight: an alert chosen for 11 PM is due at 11 PM only.
  if (z.hour >= pr.hour && z.hour < pr.hour + WINDOW_H) out.push({ key: `daily-${n}`, msg: dailyMessage(n, streak) });
  if (pr.nudge && pr.hour < 19 && NUDGE_HOURS.includes(z.hour) && streak >= 2) out.push({ key: `nudge-${n}`, msg: nudgeMessage(n, streak) });
  return out;
}

/** One run over every phone. At most once a minute, whoever calls it. */
async function tick() {
  const now = clock.now();
  if (now - lastTick < MIN_GAP) return { skipped: true };
  lastTick = now;
  // A little over the most there can be: two phones that arrive in the
  // same moment can both be let in at the last place.
  const subs = (await store.list('subs', { limit: MAX_PHONES + 100 })).sort((a, b) => String(a.id).localeCompare(String(b.id)));
  let sent = 0;
  let gone = 0;
  let done = 0;
  const began = timer.now();
  const from = subs.length ? cursor % subs.length : 0;
  for (let k = 0; k < subs.length; k++) {
    if (timer.now() - began > BUDGET_MS) { cursor = (from + k) % subs.length; break; }
    const sub = subs[(from + k) % subs.length];
    done++;
    let due;
    try { due = dueFor(sub, now); } catch (e) { console.error('[eyeball] tick: could not work out alerts'); continue; }
    const already = sub.sent || {};
    const fresh = due.filter((d) => !already[safeKey(d.key)]);
    if (!fresh.length) continue;
    const marks = {};
    for (const d of fresh) {
      const r = await push.send(sub, d.msg, { ttl: TTL_S, urgency: 'normal' });
      if (r === 'gone') { gone++; break; }
      if (r === 'sent') { sent++; marks[safeKey(d.key)] = now; }
    }
    if (Object.keys(marks).length) {
      await store.transact('subs', sub.id, (cur) => {
        if (!cur) return undefined;
        const kept = {};
        for (const [k2, t] of Object.entries(cur.sent || {})) if (now - t < KEEP_SENT) kept[k2] = t;
        return { ...cur, sent: { ...kept, ...marks } };
      }).catch(() => {});
    }
  }
  if (done === subs.length) cursor = 0;
  return { ok: true, phones: subs.length, checked: done, sent, gone };
}

// Firestore field names: no dots, no slashes.
function safeKey(k) { return String(k).replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 120); }

function _reset() { lastTick = 0; cursor = 0; }

module.exports = { clock, tick, dueFor, dailyMessage, nudgeMessage, today, openDay, cleanDay, cleanStreak, cleanZone, latest, safeKey, timer, BUDGET_MS, MAX_PHONES, _reset };
