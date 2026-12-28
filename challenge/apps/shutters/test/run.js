// The rules first (text, days, ids and the links, hours, the week, special
// days, the door, open now, the sign), then the look, the page's promises
// and the copy, then end to end against the memory store:
//   SHUTTERS_MEMORY=1 node test/run.js   (or `npm test`)
//
// The HTTP half drives the real Express app mounted under /shutters, the
// way the lab mounts it, so the parser, the headers and the limiters run
// as deployed. The server's clock is stood on one day (`clock.now`). Every
// name here is made up; phone numbers are built from pieces so no file
// carries one.

const assert = require('assert');
const fs = require('fs');
const http = require('http');
const path = require('path');
const express = require('express');

if (process.env.SHUTTERS_MEMORY !== '1') {
  console.error('run with SHUTTERS_MEMORY=1');
  process.exit(1);
}

const { app, store, identityStore, clock, LIMITS } = require('../server');
const C = require('../public/shutters-core');
const D = require('../public/demo');
const G = require('../lib/lists');

const ROOT = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const tests = [];
const test = (name, fn) => tests.push({ name, fn });
const AT = String.fromCharCode(64);
const ch = (n) => String.fromCharCode(n);
const RLO = ch(0x202E), ZW = ch(0x200B), FW_AT = ch(0xFF20);
const PHONE = ['555', '201', '3344'].join(' ');
const DAY = 86400000;
const throwsWith = (fn, status, re) => assert.throws(fn, (e) => { assert.strictEqual(e.status, status, e.message); assert.ok(e.expose); if (re) assert.match(e.message, re); return true; });

function lum(hex) {
  const v = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2];
}
function ratio(a, b) { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); }
function cieLab(h) {
  const lin = (c) => { c /= 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  const [r, g, b] = [1, 3, 5].map((i) => lin(parseInt(h.slice(i, i + 2), 16)));
  const f = (t) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  const x = f((r * 0.4124 + g * 0.3576 + b * 0.1805) / 0.95047), y = f(r * 0.2126 + g * 0.7152 + b * 0.0722), z = f((r * 0.0193 + g * 0.1192 + b * 0.9505) / 1.08883);
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
}
const labDist = (a, b) => { const x = cieLab(a), y = cieLab(b); return Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]); };

/* A shop built by hand for the rules. Saturday, December 19, 2026. */
const NOW = Date.parse('2026-12-19T15:00:00Z');
const TODAY = '2026-12-19';
let seq = 0;
const ctx = () => ({ now: NOW + (++seq) * 1000, today: TODAY });
const blank = () => ({ title: 'Our shop', h24: false, v: 0, week: {}, days: {} });
const apply = (doc, action) => { const c = C.act(doc, action, ctx()); return C.changed(c) ? C.patch(doc, c) : doc; };
const NINE = { o: '09:00', c: '17:30' };
const EVE = { o: '09:00', c: '14:00', label: 'Christmas Eve' };
const M = (h, m) => h * 60 + (m || 0);
/** Mon-Fri 9 to 5:30, Saturday 10 to 4, Sunday closed; short on the
 *  24th, closed the 25th and 26th. */
function shop() {
  let d = apply(blank(), { t: 'details', title: 'Fern & Fable' });
  d = apply(d, { t: 'week', day: 'sat', hours: { o: '10:00', c: '16:00' } });
  d = apply(d, { t: 'day', id: 'd20261224', hours: EVE });
  d = apply(d, { t: 'day', id: 'd20261225', hours: { x: true, label: 'Christmas Day' } });
  d = apply(d, { t: 'day', id: 'd20261226', hours: { x: true } });
  return d;
}

test('text: the shop’s name and a few words beside a special day - cleaned to one line and a length; an email address, a link, a phone number and markup are refused with a reason, never quietly changed', () => {
  assert.strictEqual(C.cleanTitle('  Fern   &\n Fable  '), 'Fern & Fable');
  assert.strictEqual(C.cleanLabel(`Christmas Eve${RLO}${ZW}`), 'Christmas Eve');
  assert.deepStrictEqual([C.cleanLabel(undefined), C.cleanLabel(null), C.cleanTitle(undefined)], ['', '', '']);
  for (const f of [C.cleanTitle, C.cleanLabel]) {
    throwsWith(() => f(`a${AT}b.example`), 400, /email/);
    throwsWith(() => f(`a${FW_AT}b`), 400);
    throwsWith(() => f('www.x.example'), 400, /link/i);
    throwsWith(() => f(PHONE), 400);
    throwsWith(() => f('<b>x</b>'), 400, /No < or >/);
  }
  throwsWith(() => C.cleanTitle('x'.repeat(61)), 400);
  throwsWith(() => C.cleanLabel('x'.repeat(31)), 400);
});

test('days: a real day only; which day of the week it is; a special day’s id is the day with no dashes, safe as a key inside a document', () => {
  assert.ok(C.isDay('2026-12-19') && C.isDay('2028-02-29'));
  for (const bad of ['2026-02-30', '2026-13-01', '26-12-19', '', null, 20261219]) assert.ok(!C.isDay(bad), String(bad));
  assert.deepStrictEqual(['2026-12-19', '2026-12-20', '2026-12-21', '2026-12-25', '2027-01-01'].map(C.weekdayOf), ['sat', 'sun', 'mon', 'fri', 'fri']);
  assert.deepStrictEqual([C.dayShort('2026-12-24'), C.dayShort('2027-01-01')], ['Thu, Dec 24', 'Fri, Jan 1']);
  assert.deepStrictEqual([C.idOfDay('2026-12-24'), C.dayOfId('d20261224')], ['d20261224', '2026-12-24']);
  assert.ok(C.isDayId('d20261224'));
  for (const bad of ['d20261232', 'd2026122', 'd202612245', '20261224', 'D20261224', '2026-12-24', 'd2026-12-24', '__proto__', '', null, 5]) assert.ok(!C.isDayId(bad), String(bad));
  assert.ok(/^[a-z][a-z0-9]*$/.test(C.idOfDay(TODAY)), 'no dash and no leading digit: a field path takes it');
});

test('the links: a list id and a key and nothing else; the two keys of one shop are different', () => {
  const id = G.newListId(), key = G.newKey();
  assert.ok(C.isListId(id) && C.isKey(key) && !C.isKey(id) && !C.isListId(key));
  assert.deepStrictEqual(C.parseLink(`${id}.${key}`), { id, key });
  for (const bad of [`${id}.${key}x`, `${id}${key}`, `${id}.`, `.${key}`, '', null]) assert.strictEqual(C.parseLink(bad), null);
  const other = G.newKey();
  const doc = { share: key, look: other };
  assert.deepStrictEqual([G.canOpen(doc, key), G.canOpen(doc, other), G.canOpen(doc, G.newKey()), G.canOpen(doc, ''), G.canOpen(doc, undefined), G.canOpen(null, key), G.canOpen({ share: key }, other)], ['edit', 'view', '', '', '', '', '']);
  // A document with no customers' key (or a damaged one) gives nobody a way in through it.
  assert.strictEqual(G.canOpen({ share: key, look: '' }, ''), '');
  assert.strictEqual(G.canOpen({ share: key, look: 'short' }, 'short'), '');
});

test('hours: opens and closes on a 24-hour clock, closing after opening on the same day - or closed all day; nothing else posted is kept; times read as 9am or 09:00', () => {
  assert.deepStrictEqual(C.cleanHours({ ...NINE, extra: 1, label: 'x' }), NINE);
  assert.deepStrictEqual(C.cleanHours({ x: true, o: '09:00', c: '10:00' }), { x: true });
  for (const bad of [{ o: '9:00', c: '17:30' }, { o: '09:00' }, { o: '09:00', c: '24:00' }, { o: '09:60', c: '17:30' }, { o: 900, c: 1730 }, { o: '09:00', c: '5pm' }, { x: 'yes' }, {}, null, 'closed']) throwsWith(() => C.cleanHours(bad), 400, /both times/);
  throwsWith(() => C.cleanHours({ o: '17:30', c: '09:00' }), 400, /after opening/);
  throwsWith(() => C.cleanHours({ o: '09:00', c: '09:00' }), 400, /after opening/);
  assert.deepStrictEqual(C.cleanHours({ o: '00:00', c: '23:59' }), { o: '00:00', c: '23:59' });
  assert.deepStrictEqual(['00:00', '00:05', '09:00', '11:59', '12:00', '12:30', '17:30', '23:59'].map((t) => C.timeWords(t, false)), ['12am', '12:05am', '9am', '11:59am', '12pm', '12:30pm', '5:30pm', '11:59pm']);
  assert.strictEqual(C.timeWords('17:30', true), '17:30');
  assert.deepStrictEqual([C.hoursWords(NINE, false), C.hoursWords(NINE, true), C.hoursWords({ x: true }, false), C.hoursWords(null, false)], ['9am - 5:30pm', '09:00 - 17:30', 'Closed', 'Closed']);
  assert.ok(C.sameHours(NINE, { ...NINE }) && C.sameHours({ x: true }, { x: true }) && !C.sameHours(NINE, { x: true }) && !C.sameHours({ x: true }, NINE) && !C.sameHours(NINE, { o: '09:00', c: '17:00' }));
});

test('the usual week: a new shop starts nine to half past five with Sunday closed; one day changes at a time and the same hours twice write nothing; days that share hours are joined on the sign', () => {
  assert.deepStrictEqual(C.weekOf(blank()), C.USUAL);
  let d = blank();
  // The first save of a day writes it even when it matches the starting point.
  assert.deepStrictEqual(C.act(d, { t: 'week', day: 'mon', hours: NINE }, ctx()).set, { 'week.mon': NINE });
  d = apply(d, { t: 'week', day: 'mon', hours: NINE });
  assert.ok(!C.changed(C.act(d, { t: 'week', day: 'mon', hours: NINE }, ctx())));
  d = apply(d, { t: 'week', day: 'mon', hours: { x: true } });
  d = apply(d, { t: 'week', day: 'sun', hours: { o: '11:00', c: '16:00' } });
  assert.deepStrictEqual(C.weekLines(d), [{ days: 'Mon', hours: 'Closed' }, { days: 'Tue - Sat', hours: '9am - 5:30pm' }, { days: 'Sun', hours: '11am - 4pm' }]);
  assert.deepStrictEqual(C.weekLines(blank()), [{ days: 'Mon - Sat', hours: '9am - 5:30pm' }, { days: 'Sun', hours: 'Closed' }]);
  const all = Object.fromEntries(C.WEEK.map((k) => [k, NINE]));
  assert.deepStrictEqual(C.weekLines({ week: all, h24: true }), [{ days: 'Mon - Sun', hours: '09:00 - 17:30' }]);
  // Days that match but are not next to each other are not joined.
  assert.strictEqual(C.weekLines({ week: { ...all, wed: { x: true } } }).length, 3);
  for (const day of ['monday', 'Mon', '', null, 0, '__proto__']) throwsWith(() => C.act(d, { t: 'week', day, hours: NINE }, ctx()), 400, /Which day of the week/);
  throwsWith(() => C.act(d, { t: 'week', day: 'mon', hours: { o: '10:00', c: '09:00' } }, ctx()), 400);
  // A damaged week reads as the starting point, day by day.
  assert.deepStrictEqual(C.weekOf({ week: { mon: { o: 'x', c: 'y' }, tue: null, wed: { o: '17:00', c: '09:00' }, thu: { x: true } } }), { ...C.USUAL, thu: { x: true } });
});

test('special days: closed or different hours, with a few words; from a week back to about a year ahead; changed in place, taken out once, and the ones that have passed cleared in one go; forty to a shop', () => {
  let d = shop();
  assert.deepStrictEqual(C.daysOf(d).map((x) => [x.id, x.label, x.x === true, x.o || '']), [['d20261224', 'Christmas Eve', false, '09:00'], ['d20261225', 'Christmas Day', true, ''], ['d20261226', '', true, '']]);
  assert.deepStrictEqual(Object.keys(d.days.d20261224).sort(), ['c', 'label', 'o']);
  assert.ok(!C.changed(C.act(d, { t: 'day', id: 'd20261224', hours: EVE }, ctx())), 'the same twice');
  assert.deepStrictEqual(C.act(d, { t: 'day', id: 'd20261224', hours: { ...EVE, label: 'Xmas Eve' } }, ctx()).set.d20261224, undefined);
  assert.strictEqual(apply(d, { t: 'day', id: 'd20261224', hours: { ...EVE, label: 'Xmas Eve' } }).days.d20261224.label, 'Xmas Eve');
  assert.deepStrictEqual(apply(d, { t: 'day', id: 'd20261224', hours: { x: true } }).days.d20261224, { x: true, label: '' });
  throwsWith(() => C.act(d, { t: 'day', id: 'd20261211', hours: EVE }, ctx()), 400, /has gone/);
  assert.ok(C.changed(C.act(d, { t: 'day', id: 'd20261212', hours: EVE }, ctx())), 'a week back is still allowed');
  throwsWith(() => C.act(d, { t: 'day', id: 'd20280301', hours: EVE }, ctx()), 400, /next year or so/);
  for (const id of ['2026-12-24', 'd20261232', '__proto__', 'days', null, 5, 'd20261224.o']) throwsWith(() => C.act(d, { t: 'day', id, hours: EVE }, ctx()), 400, /Which day/);
  throwsWith(() => C.act(d, { t: 'day', id: 'd20261227', hours: { o: '10:00' } }, ctx()), 400);
  throwsWith(() => C.act(d, { t: 'day', id: 'd20261227', hours: { ...EVE, label: '<i>x</i>' } }, ctx()), 400);
  d = apply(d, { t: 'unday', id: 'd20261226' });
  assert.ok(d.days.d20261226 === undefined && !C.changed(C.act(d, { t: 'unday', id: 'd20261226' }, ctx())) && !C.changed(C.act(d, { t: 'unday', id: '__proto__' }, ctx())));
  // A week later the 24th and 25th have passed: one tap clears them.
  const later = C.act(d, { t: 'tidy' }, { now: 1, today: '2026-12-27' });
  assert.deepStrictEqual(later.del.sort(), ['days.d20261224', 'days.d20261225']);
  assert.ok(!C.changed(C.act(d, { t: 'tidy' }, ctx())));
  const full = { ...blank(), days: Object.fromEntries(Array.from({ length: 40 }, (_, i) => [C.idOfDay(C.addDays(TODAY, i)), { x: true, label: '' }])) };
  throwsWith(() => C.act(full, { t: 'day', id: C.idOfDay(C.addDays(TODAY, 50)), hours: EVE }, ctx()), 400, /40 special days/);
  assert.ok(C.changed(C.act(full, { t: 'day', id: C.idOfDay(TODAY), hours: EVE }, ctx())), 'one already there can still change');
});

test('the days people ask about: the next Christmas Eve, Christmas Day, Boxing Day, New Year’s Eve and New Year’s Day within six weeks that have no hours yet - by fixed date, with no law in it', () => {
  assert.deepStrictEqual(C.suggest(blank(), TODAY).map((s) => [s.id, s.label]), [['d20261224', 'Christmas Eve'], ['d20261225', 'Christmas Day'], ['d20261226', 'Boxing Day'], ['d20261231', 'New Year’s Eve'], ['d20270101', 'New Year’s Day']]);
  assert.deepStrictEqual(C.suggest(shop(), TODAY).map((s) => s.label), ['New Year’s Eve', 'New Year’s Day']);
  assert.deepStrictEqual(C.suggest(blank(), '2026-12-27').map((s) => s.label), ['New Year’s Eve', 'New Year’s Day']);
  assert.deepStrictEqual(C.suggest(blank(), '2026-07-01'), []);
  assert.strictEqual(C.suggest(blank(), '2026-11-15').length, 3, 'six weeks out: the first three');
  const src = read('public/shutters-core.js').replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.ok(!/bank holiday|public holiday|statutory|by law|Easter|Thanksgiving/i.test(src), 'no calendar of moving or legal holidays');
});

test('the shop’s details: its name and whether times read 9am or 09:00; an empty name is the usual one; only a real true or false picks the clock', () => {
  const d = shop();
  assert.deepStrictEqual(C.act(d, { t: 'details', title: ' Fern  & Fable ', h24: false }, ctx()).set, {});
  assert.deepStrictEqual(C.act(d, { t: 'details', title: 'Fable', h24: true }, ctx()).set, { title: 'Fable', h24: true });
  assert.deepStrictEqual(C.act(d, { t: 'details', title: '' }, ctx()).set, { title: 'Our shop' });
  assert.deepStrictEqual(C.act(d, { t: 'details' }, ctx()).set, {});
  for (const h24 of ['24', 1, null, {}]) throwsWith(() => C.act(d, { t: 'details', h24 }, ctx()), 400, /Pick a clock/);
  throwsWith(() => C.act(d, { t: 'details', title: '<b>' }, ctx()), 400);
  throwsWith(() => C.act(d, { t: 'nope' }, ctx()), 400);
  throwsWith(() => C.act(d, null, ctx()), 400);
});

test('open now: inside the hours it is open until closing, and "closing soon" in the last half hour; before opening it opens today; after closing it opens on the next day that is not closed - a special day wins over the week; the minute it closes it is closed', () => {
  const d = shop();
  const s = (day, m) => C.status(d, day, m);
  // Saturday the 19th: 10 to 4.
  assert.deepStrictEqual(s(TODAY, M(9, 59)), { open: false, next: { day: TODAY, o: '10:00' }, words: 'Closed - opens today at 10am', label: '' });
  assert.deepStrictEqual(s(TODAY, M(10)), { open: true, until: '16:00', soon: false, words: 'Open until 4pm', label: '' });
  assert.deepStrictEqual([s(TODAY, M(15, 29)).soon, s(TODAY, M(15, 30)).soon, s(TODAY, M(15, 59)).open, s(TODAY, M(16)).open], [false, true, true, false]);
  // Closed Sunday, so Saturday evening says Monday.
  assert.strictEqual(s(TODAY, M(16)).words, 'Closed - opens Mon, Dec 21 at 9am');
  assert.strictEqual(s('2026-12-20', M(12)).words, 'Closed - opens tomorrow at 9am');
  // Christmas Eve shuts at two; the 25th and 26th are closed, the 27th is a Sunday.
  assert.deepStrictEqual([s('2026-12-24', M(13, 59)).words, s('2026-12-24', M(13, 59)).label], ['Open until 2pm', 'Christmas Eve']);
  assert.strictEqual(s('2026-12-24', M(14)).words, 'Closed - opens Mon, Dec 28 at 9am');
  assert.deepStrictEqual([s('2026-12-25', M(11)).words, s('2026-12-25', M(11)).label], ['Closed - opens Mon, Dec 28 at 9am', 'Christmas Day']);
  // The 26th is a Saturday the week would have opened: the special day wins.
  assert.deepStrictEqual(C.hoursOn(d, '2026-12-26'), { x: true, label: '', special: true });
  assert.deepStrictEqual(C.hoursOn(d, '2026-12-19'), { o: '10:00', c: '16:00', label: '', special: false });
  // A 24-hour clock reads the same answer its own way.
  assert.strictEqual(C.status({ ...d, h24: true }, TODAY, M(11)).words, 'Open until 16:00');
  // A shop closed every day says only that.
  const shut = { week: Object.fromEntries(C.WEEK.map((k) => [k, { x: true }])) };
  assert.deepStrictEqual(C.status(shut, TODAY, M(11)), { open: false, next: null, words: 'Closed', label: '' });
});

test('where things stand, worked out on every read and never stored: the special days still to come with what the day usually is, how many have passed, and the next fourteen days with their hours', () => {
  const p = C.plan(shop(), TODAY, M(11));
  assert.deepStrictEqual(p.coming.map((d) => [d.name, d.label, d.hours, d.usual]), [['Thu, Dec 24', 'Christmas Eve', '9am - 2pm', '9am - 5:30pm'], ['Fri, Dec 25', 'Christmas Day', 'Closed', '9am - 5:30pm'], ['Sat, Dec 26', '', 'Closed', '10am - 4pm']]);
  assert.deepStrictEqual([p.next.length, p.past, p.full, p.status.open], [14, 0, false, true]);
  assert.deepStrictEqual(p.next.slice(0, 3).map((n) => [n.name, n.hours, n.closed, n.special]), [['Today', '10am - 4pm', false, false], ['Sun, Dec 20', 'Closed', true, false], ['Mon, Dec 21', '9am - 5:30pm', false, false]]);
  assert.deepStrictEqual(p.next.filter((n) => n.special).map((n) => [n.name, n.label, n.hours]), [['Thu, Dec 24', 'Christmas Eve', '9am - 2pm'], ['Fri, Dec 25', 'Christmas Day', 'Closed'], ['Sat, Dec 26', '', 'Closed']]);
  const later = C.plan(shop(), '2026-12-26', M(11));
  assert.deepStrictEqual([later.coming.length, later.past], [1, 2]);
  for (const k of ['status', 'coming', 'next', 'weekLines', 'suggest']) assert.ok(!(k in shop()), `${k} is stored`);
});

test('the words to paste: the special days still to come, then the usual week; with no special days it is just the opening hours', () => {
  assert.deepStrictEqual(C.signText(shop(), TODAY).split('\n'), [
    'Fern & Fable - holiday hours',
    'Thu, Dec 24 (Christmas Eve): 9am - 2pm', 'Fri, Dec 25 (Christmas Day): Closed', 'Sat, Dec 26: Closed',
    '', 'All other days, our usual hours:',
    'Mon - Fri: 9am - 5:30pm', 'Sat: 10am - 4pm', 'Sun: Closed',
  ]);
  assert.deepStrictEqual(C.signText(blank(), TODAY).split('\n'), ['Our shop - opening hours', 'Mon - Sat: 9am - 5:30pm', 'Sun: Closed']);
  assert.ok(C.signText(shop(), '2026-12-27').startsWith('Fern & Fable - opening hours\n'), 'once the days have passed they are off the sign');
});

test('what the page is sent: the shop and its version - never either link key; hours on a link are kept 400 days after their last change; a document someone damaged is still readable', () => {
  const v = C.view({ ...shop(), id: G.newListId(), share: G.newKey(), look: G.newKey(), v: 7, createdAt: 'x', updatedAt: 'y' });
  assert.deepStrictEqual(Object.keys(v).sort(), ['days', 'h24', 'id', 't', 'title', 'week']);
  assert.strictEqual(v.t, '7');
  assert.ok(!/share|look/.test(JSON.stringify(v)));
  const broken = C.view({ title: 5, h24: 'yes', week: 'x', days: { nope: EVE, d20261224: null, d20261225: { o: '10:00' }, d20261226: { x: true, label: 5 }, d20261232: { x: true } }, v: 'x' });
  assert.deepStrictEqual([broken.title, broken.h24, broken.week, Object.keys(broken.days), broken.days.d20261226, broken.t], ['Our shop', false, C.USUAL, ['d20261226'], { x: true, label: '' }, '0']);
  assert.ok(!C.expired({ updatedAt: new Date(NOW - 400 * DAY).toISOString() }, NOW));
  assert.ok(C.expired({ updatedAt: new Date(NOW - 400 * DAY - 1).toISOString() }, NOW));
  assert.ok(C.expired({}, NOW) && C.expired({ updatedAt: 'never' }, NOW));
});

test('putting hours a phone already holds on a link: the name, the clock, the week and the special days are cleaned on the way in, and nothing else posted is read', () => {
  const held = C.view(shop());
  const d = C.cleanList({ ...held, share: 'x', look: 'y', v: 9, id: 'mine', owner: 'me' }, TODAY);
  assert.deepStrictEqual(Object.keys(d).sort(), ['days', 'h24', 'title', 'week']);
  assert.deepStrictEqual([d.title, d.h24, d.week.sat, Object.keys(d.days).length, d.days.d20261224], ['Fern & Fable', false, { o: '10:00', c: '16:00' }, 3, EVE]);
  assert.deepStrictEqual(C.cleanList({}, TODAY), { title: 'Our shop', h24: false, week: C.USUAL, days: {} });
  assert.strictEqual(C.cleanList({ h24: 'true' }, TODAY).h24, false);
  // A special day that has passed may ride along; a malformed one may not.
  assert.ok(C.cleanList({ days: { d20260101: { x: true } } }, TODAY).days.d20260101);
  throwsWith(() => C.cleanList({ days: { nope: EVE } }, TODAY), 400);
  throwsWith(() => C.cleanList({ days: { d20261224: { o: '14:00', c: '09:00' } } }, TODAY), 400);
  throwsWith(() => C.cleanList({ days: { d20261224: { ...EVE, label: `x${AT}y.example` } } }, TODAY), 400);
  throwsWith(() => C.cleanList({ week: { mon: { o: 'early', c: 'late' } } }, TODAY), 400);
  throwsWith(() => C.cleanList({ title: '<b>' }, TODAY), 400);
  throwsWith(() => C.cleanList({ days: Object.fromEntries(Array.from({ length: 41 }, (_, i) => [C.idOfDay(C.addDays(TODAY, i)), { x: true }])) }, TODAY), 400, /40 special days/);
});

test('no clock and no dice in the rules: "now", today and the minute of the day are handed in', () => {
  const src = read('public/shutters-core.js').replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.ok(!/Date\.now|Math\.random|new Date\(\)|crypto|performance\.now|getHours|getTimezoneOffset/.test(src));
  const h = shop();
  assert.deepStrictEqual(C.plan(h, TODAY, 600), C.plan(h, TODAY, 600));
});

test('the example: built by the same rules with no dice; a bookshop closed on Mondays with six special days in December - and next December’s once the new year has begun', () => {
  const d = D.make(TODAY);
  assert.deepStrictEqual(D.make(TODAY), d, 'the same day draws the same example');
  assert.deepStrictEqual(C.cleanList(C.view(d), TODAY), { title: 'Marlow Street Books', h24: false, week: d.week, days: d.days });
  const p = C.plan(d, TODAY, M(9));
  assert.deepStrictEqual(p.coming.map((x) => [x.day, x.label, x.hours]), [['2026-12-23', 'Late-night shopping', '9am - 8pm'], ['2026-12-24', 'Christmas Eve', '9am - 2pm'], ['2026-12-25', 'Christmas Day', 'Closed'], ['2026-12-26', 'Boxing Day', 'Closed'], ['2026-12-31', 'New Year’s Eve', '10am - 3pm'], ['2027-01-01', 'New Year’s Day', 'Closed']]);
  assert.strictEqual(p.status.words, 'Closed - opens today at 10am');
  assert.deepStrictEqual(C.weekLines(d)[0], { days: 'Mon', hours: 'Closed' });
  // Between Christmas and New Year only what is left; from January 2, next December's.
  assert.deepStrictEqual(Object.keys(D.make('2026-12-28').days), ['d20261231', 'd20270101']);
  assert.deepStrictEqual(Object.keys(D.make('2027-01-01').days), ['d20270101']);
  assert.deepStrictEqual(Object.keys(D.make('2027-01-02').days)[0], 'd20271223');
  for (const day of ['2027-01-02', '2027-07-01']) for (const id of Object.keys(D.make(day).days)) assert.ok(C.changed(C.act(blank(), { t: 'day', id, hours: { x: true } }, { now: 1, today: day })), `${id} is within reach on ${day}`);
  assert.ok(!/Math\.random|Date\.now|new Date\(\)/.test(read('public/demo.js')));
});

test('every text colour holds 4.5:1 on its surface in both themes; the lab card’s two colours hold white text, stand 20+ in CIE Lab from the cards that demand it and are the farthest left from every other card (13.2+: nothing reaches 13.5 any more) and its emoji is on no other card - drop #96 on 2026-12-19; 44px targets; motion only when asked for; no gradients', () => {
  const css = read('public/app.css');
  const tokens = (block) => Object.fromEntries([...block.matchAll(/--([a-z0-9-]+):\s*(#[0-9a-f]{6})/gi)].map((m) => [m[1], m[2].toLowerCase()]));
  const light = tokens(css.slice(css.indexOf(':root {'), css.indexOf('@media (prefers-color-scheme: dark)')));
  const darkBlock = css.slice(css.indexOf(':root[data-theme="dark"]'));
  const dark = tokens(darkBlock.slice(0, darkBlock.indexOf('}')));
  assert.deepStrictEqual(tokens(css.slice(css.indexOf('@media (prefers-color-scheme: dark)'), css.indexOf(':root[data-theme="dark"]'))), dark, 'both dark blocks agree');
  assert.deepStrictEqual([light.bg, dark.bg, light.accent, dark.accent], ['#ffffff', '#000000', '#883a84', '#e9b3e6']);
  for (const [name, t] of [['light', light], ['dark', dark]]) {
    const ok = (fg, bg, min) => assert.ok(ratio(t[fg], t[bg]) >= (min || 4.5), `${name} ${fg} on ${bg}: ${ratio(t[fg], t[bg]).toFixed(2)}`);
    for (const fg of ['text', 'muted', 'link']) for (const bg of ['bg', 'card2', 'sheet']) ok(fg, bg);
    ok('accent-ink', 'accent'); ok('link', 'accent-bg'); ok('text', 'accent-bg'); ok('bg', 'text'); ok('accent', 'bg'); ok('accent', 'sheet');
    for (const k of ['good', 'warn', 'bad']) { ok(k, `${k}-bg`); ok(k, 'bg'); ok(k, 'sheet'); }
    ok('brand', 'bg', 3); ok('line2', 'bg', 1.3);
  }
  const LAB = require('../../../lab');
  const lab = LAB.get('shutters');
  assert.ok(lab, 'Shutters is in lab.js');
  assert.deepStrictEqual([lab.dropped, lab.status, lab.onAsk, LAB.APPS.indexOf(lab) + 1], ['2026-12-19', 'testing', undefined, 96]);
  assert.deepStrictEqual([lab.color, lab.color2, light.brand], ['#883a84', '#767462', '#883a84']);
  assert.ok(ratio('#ffffff', lab.color) >= 4.5 && ratio('#ffffff', lab.color2) >= 4.5, 'the lab card colours hold white text');
  // 20+ from each card whose own test demands 20 of every other card, and
  // 13.2+ from every other card that existed when Shutters dropped: no
  // colour reaches 13.5 any more, so these are the farthest there were. A
  // later card answers for its own distance.
  const STRICT = ['snug', 'ladle', 'spotted', 'reset', 'trek', 'stars', 'punch', 'arrivals', 'baste', 'doorbuster'];
  const mineAt = LAB.APPS.indexOf(lab);
  const VS = String.fromCharCode(0xFE0F);
  LAB.APPS.forEach((a, i) => {
    if (a.slug === 'shutters') return;
    assert.notStrictEqual(a.emoji.split(VS).join(''), lab.emoji.split(VS).join(''), `${a.slug} has the same emoji`);
    if (i > mineAt) return;
    const min = STRICT.includes(a.slug) ? 20 : 13.2;
    for (const c of [a.color, a.color2]) for (const mine of [lab.color, lab.color2]) assert.ok(labDist(mine, c) >= min, `${mine} is ${labDist(mine, c).toFixed(1)} from ${a.slug}'s ${c}`);
  });
  // What the comment in lab.js says was measured.
  assert.ok([LAB.get('sorted').color, LAB.get('sorted').color2].some((c) => labDist(lab.color, c).toFixed(2) === '13.27'));
  assert.ok([LAB.get('stroll').color, LAB.get('stroll').color2].some((c) => labDist(lab.color2, c).toFixed(2) === '13.47'));
  assert.deepStrictEqual([ratio('#ffffff', lab.color).toFixed(2), ratio('#ffffff', lab.color2).toFixed(2)], ['7.03', '4.72']);
  assert.strictEqual(lab.features.length, 4);
  assert.ok(read('public/icon.svg').includes(lab.color));
  // Targets.
  assert.match(css, /\.btn \{[^}]*min-height: 48px/); assert.match(css, /\.btn\.small \{[^}]*min-height: 44px/);
  assert.match(css, /\.tabbar button \{[^}]*min-height: 48px/); assert.match(css, /\.input \{[^}]*min-height: 48px/);
  assert.match(css, /\.link-btn \{[^}]*min-height: 44px/); assert.match(css, /\.gbtn \{[^}]*min-height: 44px/);
  assert.match(css, /\.item \{[^}]*min-height: 56px/); assert.match(css, /\.check \{[^}]*min-height: 48px/);
  assert.match(css, /body \{[^}]*overflow-x: hidden/);
  // The sign prints alone: everything else is hidden on paper.
  const print = css.slice(css.indexOf('@media print'));
  assert.ok(/\.top, \.tabbar,[^{]*\.noprint[^{]*\{ display: none !important; \}/.test(print) && /\.sign \{[^}]*border: 3px solid #000/.test(print));
  // Motion: every animation and transition sits inside the no-preference block.
  const start = css.indexOf('@media (prefers-reduced-motion: no-preference)');
  const end = css.indexOf('@media print');
  assert.ok(start > 0 && end > start);
  const outside = css.slice(0, start) + css.slice(end);
  assert.ok(!/\b(animation|transition)\s*:/.test(outside) && !/@keyframes/.test(outside), 'motion outside the no-preference block');
  assert.ok(!/gradient\(/.test(css) && !/@import|url\(/.test(css), 'no gradients, nothing fetched');
  assert.ok(!/font-family:/.test(css), 'system fonts only');
  // Nothing left over from the app this one's scaffold came from.
  for (const f of ['public/app.css', 'public/app.js', 'public/index.html', 'public/shutters-core.js', 'public/demo.js', 'public/manifest.webmanifest', 'public/icon.svg', 'server.js', 'lib/lists.js', 'lib/store.js', 'package.json']) assert.ok(!/bunked|\bguests?\b|\bbeds?\b|bunk|sleeps|9e6a4c|\.nbtn|\.bedrow|60 days|sleeping/i.test(read(f)), `${f} still talks about the app it was built from`);
});

test('the page’s promises: no inline script, handler or style attribute anywhere; every script and style is this app’s own and relative; the verify banner is wired; the staff key travels in a header and leaves the address bar while the customers’ key stays so the page can be reloaded; a customer’s page stores nothing; every name is escaped; every button the page draws has a handler, every form a reader, and every action it sends has a rule', () => {
  const html = read('public/index.html');
  assert.ok(!/<script(?![^>]*\bsrc=)/i.test(html), 'an inline script');
  assert.ok(!/\son[a-z]+\s*=/i.test(html) && !/\sstyle\s*=/i.test(html) && !/<style/i.test(html));
  const srcs = [...html.matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]);
  assert.deepStrictEqual(srcs, ['shutters-core.js', 'demo.js', 'verify-banner.js', 'app.js']);
  assert.ok(html.includes('<script src="verify-banner.js" data-mount="api/auth" defer></script>'));
  for (const m of html.replace(/<!-- lab:og[\s\S]*?\/lab:og -->/, '').matchAll(/(?:href|src)="([^"]+)"/g)) assert.ok(!/^(https?:)?\/\//.test(m[1]) && !m[1].startsWith('/'), `${m[1]} is not relative`);
  for (const f of [...srcs, 'app.css', 'icon.svg', 'manifest.webmanifest']) assert.ok(fs.existsSync(path.join(ROOT, 'public', f)), `${f} does not exist`);
  const js = read('public/app.js');
  assert.ok(!/style\s*=|\.style\.|setAttribute\('style|\son[a-z]+=|<script/i.test(js), 'the page writes a style or a handler');
  assert.ok(!/geolocation|getUserMedia|Notification|navigator\.contacts|eval\(|new Function|MediaRecorder|document\.cookie/.test(js));
  assert.ok(js.includes("const BASE = location.pathname.replace(/[^/]*$/, '');") && js.includes('fetch(BASE + url'));
  assert.ok(!/fetch\(['"]\//.test(js), 'a URL that is not relative to BASE');
  assert.ok(js.includes("if (key) headers['X-Shutters-Link'] = key;") && js.includes("else if (state.share) headers['X-Shutters-Link'] = state.share.key;"));
  assert.ok(!/api\/l\/[^`'"]*\.key/.test(js), 'a key is never put in a URL the server sees');
  // The staff link: out of the address bar before anything else.
  const open = js.slice(js.indexOf('async function openLink(link)'), js.indexOf('async function takeLink(link)'));
  assert.ok(open.indexOf("history.replaceState(null, '', location.pathname + location.search);") < open.indexOf('await'));
  assert.ok(js.includes("if (out.can !== 'edit') throw"), 'a customers’ key pasted as a staff link opens nothing to edit');
  // The customers' link: read with its own key, nothing kept on the phone.
  const view = js.slice(js.indexOf('async function openView(link)'), js.indexOf('/* ---------------------------------------------------------------- *\n   * The example'));
  assert.ok(!/replaceState|ls\.set|setDoc|save\(\)|localStorage/.test(view), 'the customer’s page stores or strips something');
  assert.ok(view.includes("await api('GET', `api/l/${link.id}`, undefined, link.key)"));
  const viewer = js.slice(js.indexOf('function viewerPage()'), js.indexOf('function render()'));
  assert.ok(!/data-act=/.test(viewer), 'the customer’s page has nothing to tap');
  // Everything drawn from the shop is escaped.
  for (const raw of ['>${state.doc.title}<', '>${g.title}<', '${d.label}', '${n.label}', '${s.label}<', '${d.name}<', '${n.name}<', '${d.hours}<', '${n.hours}<', '${w.days}<', '${w.hours}<', '${s.words}<', '${d.usual}<', '${cur.label}"', '${fresh.label}"']) assert.ok(!js.includes(raw), `${raw} is drawn unescaped`);
  // An answer that arrives after the page moved on (the example opened) is dropped.
  assert.strictEqual((js.match(/if \(state\.share !== sh\) return/g) || []).length, 4);
  // Every data-act the page writes has a handler, and every handler is used.
  const acts = new Set([...(html + js).matchAll(/data-act="([a-z-]+)"/g)].map((m) => m[1]));
  const block = js.slice(js.indexOf('const acts = {'), js.indexOf("document.addEventListener('click'"));
  const handled = new Set([...block.matchAll(/^ {4}(?:async )?'?([a-z-]+)'?\(/gm)].map((m) => m[1]));
  assert.ok(acts.size >= 20, String(acts.size));
  for (const a of acts) assert.ok(handled.has(a), `nothing handles data-act="${a}"`);
  for (const a of handled) assert.ok(acts.has(a), `a handler nothing calls: ${a}`);
  const forms = new Set([...js.matchAll(/data-form="([a-z]+)"/g)].map((m) => m[1]));
  assert.deepStrictEqual([...forms].sort(), ['day', 'details', 'week']);
  assert.ok(js.includes('const forms = { week: submitWeek, day: submitDay, details: submitDetails };'));
  // Every action the page sends is one the door knows - and it sends them all.
  const core = read('public/shutters-core.js');
  const sent = new Set([...js.matchAll(/\{ t: '([a-z]+)'/g)].map((m) => m[1]));
  assert.deepStrictEqual([...sent].sort(), ['day', 'details', 'tidy', 'unday', 'week']);
  for (const t of sent) assert.ok(core.includes(`a.t === '${t}'`), `no rule for ${t}`);
  assert.strictEqual((core.match(/a\.t === '[a-z]+'/g) || []).length, sent.size, 'a rule the page never uses');
  const tabs = [...html.matchAll(/data-act="tab" data-tab="([a-z]+)"/g)].map((m) => m[1]);
  assert.deepStrictEqual(tabs, ['hours', 'sign', 'more', 'hours', 'sign', 'more']);
  assert.ok(js.includes("state.tab === 'sign' ? signPage(p) : state.tab === 'more' ? morePage() : hoursPage(p)"));
  // Every class the page writes for this app exists in the stylesheet.
  const css = read('public/app.css');
  for (const c of ['stand', 'ok', 'warn', 'shut', 'hh', 'closed', 'hlist', 'hrow', 'hd', 'hl', 'special', 'sign', 'sign-shop', 'sign-head', 'sign-sub', 'noprint', 'gbtn', 'picks', 'check', 'linkbox', 'pre', 'ribbon', 'steps', 'hero', 'lede', 'addbar', 'two', 'field', 'input', 'sheet', 'toast', 'tabbar', 'topnav', 'section-title', 'g-head', 'btn-row', 'danger', 'ghost', 'block', 'close', 'err', 'tag', 'num', 'mt16', 'mt24', 'mb0', 'first', 'item', 'grow', 'list', 'small', 'muted', 'card', 'link-btn', 'quietline']) assert.ok(new RegExp(`\\.${c}[ .{:,\\[>+]`).test(css), `.${c} has no style`);
  assert.ok(js.includes('window.print()') && js.includes('id="sign"'));
  const man = JSON.parse(read('public/manifest.webmanifest'));
  assert.deepStrictEqual([man.start_url, man.name], ['./', 'Shutters']);
});

test('the copy and the switches: no model is called and none is claimed; the page says what is kept, what each link can do, that it updates no other site and whose clock "open now" goes by; the memory switch is refused on Cloud Run; the notes carry no address or session link', () => {
  const pkg = JSON.parse(read('package.json'));
  assert.deepStrictEqual(Object.keys(pkg.dependencies).sort(), ['@google-cloud/firestore', '@simplewebauthn/server', 'express']);
  assert.ok(pkg.scripts.test.includes('REQUIRE_VERIFIED_FOR_FREE_AI=0') && pkg.scripts.test.includes('SHUTTERS_MEMORY=1'));
  const server = read('server.js');
  assert.ok(!/anthropic|claude|openai|messages\.create|FAKE_AI/i.test(server.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '')), 'the server has no model client');
  assert.ok(!/requireBudget|recordUsage/.test(server));
  const page = read('public/app.js') + read('public/index.html');
  assert.ok(page.includes('Free, no sign-in, no AI.') && page.includes('No email, no account, no AI, and nothing about who looked.'));
  assert.ok(!/\bAI-powered|smart suggestions|we use AI|powered by|guaranteed|syncs? (with|to) Google|updates your Google/i.test(page));
  assert.ok(page.includes('Shutters does not update your map listing or any other site: paste the words there yourself.'));
  assert.ok(page.includes('It can only read.') && page.includes('This one changes the hours. Anyone with it can - so keep it to people who should.'));
  assert.ok(page.includes('“Open now” goes by the clock of the phone that is looking') && page.includes('“Open now” goes by your phone’s clock.'));
  assert.ok(page.includes('Hours that run past midnight are not handled: close at 23:59.'));
  assert.ok(page.includes('deleted 400 days after they were last changed') && page.includes('Until you put them on a link, all of it stays on this phone.'));
  assert.strictEqual(C.LIMITS.keepDays, 400);
  const store = read('lib/store.js');
  assert.ok(store.includes("if (MEMORY && process.env.K_SERVICE)") && store.includes("process.env.SHUTTERS_COLLECTION_PREFIX"));
  const md = read('CLAUDE.md');
  for (const need of ['No model', '400 days', 'X-Shutters-Link', 'Not built, on purpose', 'business', '`look`', 'past midnight', 'the same 404', 'd20261224']) assert.ok(md.includes(need), `CLAUDE.md does not mention ${need}`);
  assert.ok(!/claude\.ai\/code\/session|Claude-Session/.test(md));
  assert.ok(!md.includes(AT), 'no address in the notes');
});

/* ================================================================== *
 * Over HTTP
 * ================================================================== */

let base;
let ip6 = 1;
function client(addr) {
  const cookies = {};
  const ip = addr || `2001:db8:${(ip6++).toString(16)}::1`;
  const call = async function (method, p, body, headers = {}) {
    const cookie = Object.entries(cookies).map(([k, v]) => `${k}=${v}`).join('; ');
    const res = await fetch(base + p, {
      method,
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': ip, ...(cookie ? { Cookie: cookie } : {}), ...headers },
      body: body === undefined ? undefined : (typeof body === 'string' ? body : JSON.stringify(body)),
    });
    const set = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
    for (const c of set) { const [kv] = c.split(';'); const i = kv.indexOf('='); cookies[kv.slice(0, i)] = kv.slice(i + 1); }
    const t = await res.text();
    let data = {}; try { data = JSON.parse(t); } catch (e) { data = { text: t }; }
    return { status: res.status, data, text: t, headers: res.headers, set };
  };
  call.ip = ip;
  return call;
}
// The server stands on the afternoon of Saturday, December 19, 2026.
let tick = 0;
clock.now = () => NOW + (++tick);
const GONE = 'These hours aren’t here any more. They may have been deleted, or the link was switched off.';
const H = 'X-Shutters-Link';
const LIST = (over) => ({ title: 'Fern & Fable', week: { sat: { o: '10:00', c: '16:00' } }, days: { d20261224: EVE, d20261225: { x: true, label: 'Christmas Day' } }, ...(over || {}) });
/** A phone puts its hours on a link. `open` is a device with the staff
 *  link; `look` is a customer with the customers' link. */
async function share(over, c) {
  c = c || client();
  const r = await c('POST', '/api/lists', LIST(over));
  assert.strictEqual(r.status, 200, r.text);
  const sw = { id: r.data.id, key: r.data.key, lookKey: r.data.look, g: r.data.g };
  const holder = (key) => (phone) => {
    const p = phone || client();
    const h = { [H]: key };
    return { c: p, get: (q) => p('GET', `/api/l/${sw.id}${q || ''}`, undefined, h), act: (action) => p('POST', `/api/l/${sw.id}/act`, { action }, h), del: () => p('DELETE', `/api/l/${sw.id}`, undefined, h) };
  };
  sw.open = holder(sw.key);
  sw.look = holder(sw.lookKey);
  return sw;
}
const DOC_KEYS = ['createdAt', 'days', 'h24', 'id', 'look', 'share', 'title', 'updatedAt', 'v', 'week'];

test('signed out: the page, its headers and the health check answer; nothing needs an account; an unknown API path is a JSON 404', async () => {
  const c = client();
  const page = await c('GET', '/');
  assert.strictEqual(page.status, 200);
  assert.ok(page.text.includes('<title>Shutters'));
  assert.strictEqual(page.headers.get('content-security-policy'), "script-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'self' https://strongtechnicalconsulting.com https://www.strongtechnicalconsulting.com");
  assert.strictEqual(page.headers.get('x-content-type-options'), 'nosniff');
  assert.strictEqual(page.headers.get('referrer-policy'), 'no-referrer');
  assert.strictEqual(page.headers.get('x-powered-by'), null);
  for (const f of ['app.js', 'app.css', 'shutters-core.js', 'demo.js', 'verify-banner.js', 'icon.svg', 'manifest.webmanifest']) assert.strictEqual((await c('GET', `/${f}`)).status, 200, f);
  assert.deepStrictEqual((await c('GET', '/api/health')).data, { ok: true, store: 'memory' });
  assert.strictEqual((await c('GET', '/api/auth/me')).data.signedIn, false);
  const nf = await c('GET', '/api/nope');
  assert.deepStrictEqual([nf.status, nf.data.error], [404, 'Not found.']);
  assert.strictEqual((await c('GET', '/anything')).status, 200);
});

test('writes come from this page: another site’s request is a 403, a form post a 415 - before anything is read or stored', async () => {
  const c = client();
  const before = store._dump();
  const cross = await c('POST', '/api/lists', LIST(), { 'Sec-Fetch-Site': 'cross-site' });
  assert.deepStrictEqual([cross.status, cross.data.error], [403, 'That came from another site.']);
  assert.strictEqual((await c('POST', '/api/lists', LIST(), { 'Sec-Fetch-Site': 'same-site' })).status, 403);
  assert.strictEqual((await c('POST', '/api/lists', LIST(), { Origin: 'https://evil.example' })).status, 403);
  assert.strictEqual((await c('POST', '/api/lists', 'title=x', { 'Content-Type': 'application/x-www-form-urlencoded' })).status, 415);
  assert.strictEqual((await c('POST', '/api/lists', '{}', { 'Content-Type': 'text/plain' })).status, 415);
  assert.strictEqual(store._dump(), before, 'nothing was stored');
  assert.strictEqual((await c('POST', '/api/lists', LIST(), { 'Sec-Fetch-Site': 'same-origin', Origin: base.replace(/\/shutters$/, '') })).status, 200);
  const sw = await share();
  assert.strictEqual((await client()('DELETE', `/api/l/${sw.id}`, undefined, { [H]: sw.key, 'Sec-Fetch-Site': 'cross-site' })).status, 403);
  assert.strictEqual((await sw.open().get()).status, 200);
});

test('putting hours on a link: no account; the phone sends what it holds and is answered once with the id and two different keys; what is stored is the cleaned shop and nothing else that was posted; a full shop fits in one request', async () => {
  const c = client();
  const r = await c('POST', '/api/lists', { ...LIST(), share: 'A'.repeat(22), look: 'B'.repeat(22), v: 50, id: 'mine', createdAt: 'x', owner: { name: 'x' }, days: { d20261224: { ...EVE, phone: 'x' } } });
  assert.strictEqual(r.status, 200, r.text);
  assert.ok(C.isListId(r.data.id) && C.isKey(r.data.key) && C.isKey(r.data.look));
  assert.ok(r.data.key !== r.data.look && r.data.key !== 'A'.repeat(22) && r.data.look !== 'B'.repeat(22));
  assert.strictEqual(r.headers.get('cache-control'), 'no-store');
  assert.strictEqual(r.headers.get('x-robots-tag'), 'noindex, nofollow');
  assert.deepStrictEqual(Object.keys(r.data.g).sort(), ['days', 'h24', 'id', 't', 'title', 'week']);
  const doc = await store.get('lists', r.data.id);
  assert.deepStrictEqual(Object.keys(doc).sort(), DOC_KEYS);
  assert.deepStrictEqual(doc.days.d20261224, EVE);
  assert.strictEqual(r.set.length, 0, 'no cookie is set: the links are the only keys');
  const e = await client()('POST', '/api/lists', {});
  assert.deepStrictEqual([e.status, e.data.g.title, e.data.g.week, Object.keys(e.data.g.days).length], [200, 'Our shop', C.USUAL, 0]);
  const demo = await client()('POST', '/api/lists', C.view(D.make(TODAY)));
  assert.deepStrictEqual([demo.status, Object.keys(demo.data.g.days).length], [200, 6]);
  const days = {}; for (let i = 0; i < 40; i++) days[C.idOfDay(C.addDays(TODAY, i))] = { o: '09:00', c: '17:30', label: 'A label thirty characters long' };
  const max = await client()('POST', '/api/lists', { title: 'x'.repeat(60), days });
  assert.deepStrictEqual([max.status, Object.keys(max.data.g.days).length], [200, 40]);
  const bad = await client()('POST', '/api/lists', LIST({ title: `mail me ${['x', 'example.com'].join(AT)}` }));
  assert.deepStrictEqual([bad.status, /email/.test(bad.data.error)], [400, true]);
  assert.strictEqual((await client()('POST', '/api/lists', LIST({ week: { mon: { o: '18:00', c: '09:00' } } }))).status, 400);
  assert.strictEqual((await client()('POST', '/api/lists', LIST({ days: { 'd2026-12-24': EVE } }))).status, 400);
});

test('the customers’ link reads and nothing else: it gets the hours and never a key; asked to change or delete anything it is the same 404 as a wrong link, and nothing moves; the staff link is told the customers’ key so a second device can hand it out', async () => {
  const sw = await share();
  const staff = sw.open(), customer = sw.look();
  const seen = await customer.get();
  assert.deepStrictEqual([seen.status, Object.keys(seen.data).sort(), seen.data.can, seen.data.g.title], [200, ['can', 'g'], 'view', 'Fern & Fable']);
  assert.ok(!seen.text.includes(sw.key) && !seen.text.includes(sw.lookKey), 'no key in what a customer is sent');
  assert.deepStrictEqual((await customer.get('?since=1')).data, { same: true, t: '1' });
  const mine = await staff.get();
  assert.deepStrictEqual([Object.keys(mine.data).sort(), mine.data.can, mine.data.look], [['can', 'g', 'look'], 'edit', sw.lookKey]);
  assert.ok(!mine.text.includes(sw.key), 'the staff key itself is never sent back');
  for (const action of [{ t: 'week', day: 'mon', hours: { x: true } }, { t: 'day', id: 'd20261226', hours: { x: true } }, { t: 'unday', id: 'd20261224' }, { t: 'tidy' }, { t: 'details', title: 'Mine now' }, { t: 'nope' }, undefined]) {
    const r = await customer.act(action);
    assert.deepStrictEqual([r.status, r.data], [404, { error: GONE, code: 'gone' }], JSON.stringify(action));
  }
  assert.deepStrictEqual((await customer.del()).data, { error: GONE, code: 'gone' });
  const after = (await staff.get()).data.g;
  assert.deepStrictEqual([after.t, after.title, Object.keys(after.days).length], ['1', 'Fern & Fable', 2], 'nothing moved');
  // The staff change a day; the customer's next read has it.
  assert.strictEqual((await staff.act({ t: 'day', id: 'd20261226', hours: { x: true, label: 'Boxing Day' } })).status, 200);
  const next = await customer.get('?since=1');
  assert.deepStrictEqual([next.data.g.t, next.data.g.days.d20261226], ['2', { x: true, label: 'Boxing Day' }]);
  assert.strictEqual(C.status(next.data.g, '2026-12-26', M(11)).open, false);
  // One shop's customers' key opens no other shop, and is not a staff key anywhere.
  const other = await share();
  assert.strictEqual((await client()('GET', `/api/l/${other.id}`, undefined, { [H]: sw.lookKey })).status, 404);
  // Switching the links off ends both.
  assert.deepStrictEqual((await staff.del()).data, { ok: true });
  assert.deepStrictEqual((await customer.get()).data, { error: GONE, code: 'gone' });
});

test('two devices, one shop: the second opens the staff link, both change hours, each sees the other’s on its next read; "since" answers "same" when nothing moved; "today" is the server’s day', async () => {
  const sw = await share();
  const a = sw.open(), b = sw.open();
  const first = await b.get();
  assert.deepStrictEqual([first.status, Object.keys(first.data.g.days).length, first.data.g.t], [200, 2, '1']);
  assert.deepStrictEqual((await b.get('?since=1')).data, { same: true, t: '1' });
  const add = await b.act({ t: 'day', id: 'd20261231', hours: { o: '10:00', c: '15:00', label: 'New Year’s Eve' } });
  assert.deepStrictEqual([add.status, add.data.g.days.d20261231.c, add.data.g.t], [200, '15:00', '2']);
  assert.deepStrictEqual((await a.act({ t: 'week', day: 'sun', hours: { o: '11:00', c: '16:00' } })).data.g.week.sun, { o: '11:00', c: '16:00' });
  const seen = await b.get('?since=2');
  assert.deepStrictEqual([Object.keys(seen.data.g.days).length, seen.data.g.week.sun.o, seen.data.g.t], [3, '11:00', '3']);
  // The same taps again change nothing and the version stays.
  assert.strictEqual((await b.act({ t: 'day', id: 'd20261231', hours: { o: '10:00', c: '15:00', label: 'New Year’s Eve' } })).data.g.t, '3');
  assert.strictEqual((await a.act({ t: 'week', day: 'sun', hours: { o: '11:00', c: '16:00' } })).data.g.t, '3');
  assert.strictEqual((await b.act({ t: 'unday', id: 'd20261225' })).data.g.days.d20261225, undefined);
  const det = await a.act({ t: 'details', title: 'Fable & Fern', h24: true });
  assert.deepStrictEqual([det.data.g.title, det.data.g.h24], ['Fable & Fern', true]);
  assert.strictEqual(C.signText((await b.get()).data.g, TODAY).split('\n')[1], 'Thu, Dec 24 (Christmas Eve): 09:00 - 14:00');
  // A special day is checked against the server's day, whatever the device's clock says.
  const past = await a.act({ t: 'day', id: 'd20261201', hours: { x: true } });
  assert.deepStrictEqual([past.status, past.data.error], [400, 'That day has gone.']);
  assert.strictEqual((await a.act({ t: 'tidy' })).data.g.t, '5', 'nothing has passed: nothing is cleared');
  assert.strictEqual((await a.act({ t: 'nope' })).status, 400);
  assert.strictEqual((await a.act(undefined)).status, 400);
});

test('many taps at once: twenty devices each add a special day at the same moment and all twenty are there; the same day sent twenty times is there once', async () => {
  const sw = await share();
  const adds = await Promise.all(Array.from({ length: 20 }, (_, i) => sw.open().act({ t: 'day', id: C.idOfDay(C.addDays(TODAY, 20 + i)), hours: { x: true } })));
  assert.ok(adds.every((r) => r.status === 200), adds.map((r) => r.status).join());
  const g = (await sw.open().get()).data.g;
  assert.deepStrictEqual([Object.keys(g.days).length, g.t], [22, '21']);
  const same = await Promise.all(Array.from({ length: 20 }, () => sw.open().act({ t: 'day', id: 'd20270301', hours: EVE })));
  assert.ok(same.every((r) => r.status === 200));
  const g2 = (await sw.open().get()).data.g;
  assert.deepStrictEqual([Object.keys(g2.days).length, g2.t], [23, '22'], 'one write, not twenty');
  // Without the queue the same adds lose rows - the queue is what keeps them.
  const lid = G.newListId();
  await store.set('lists', lid, { days: {}, v: 1 });
  await Promise.all([1, 2, 3].map((i) => store._unsafeUpdate('lists', lid, (cur) => ({ ...cur, days: { ...cur.days, [`d2027010${i}`]: 1 } }))));
  assert.ok(Object.keys((await store.get('lists', lid)).days).length < 3);
});

test('the same 404, word for word, for an id that never was, a malformed one, a wrong key, no key and a shop that was deleted - on every route', async () => {
  const sw = await share();
  const other = await share();
  const c = client();
  const tries = [
    ['GET', `/api/l/${G.newListId()}`, { [H]: sw.key }],
    ['GET', '/api/l/short', { [H]: sw.key }],
    ['GET', `/api/l/${sw.id}`, { [H]: other.key }],
    ['GET', `/api/l/${sw.id}`, { [H]: other.lookKey }],
    ['GET', `/api/l/${sw.id}`, {}],
    ['GET', `/api/l/${sw.id}`, { [H]: 'x' }],
    ['GET', `/api/l/${sw.id}?key=${sw.key}`, {}], // the key in the address opens nothing
    ['POST', `/api/l/${sw.id}/act`, { [H]: other.key }],
    ['POST', `/api/l/${sw.id}/act`, { [H]: sw.lookKey }],
    ['DELETE', `/api/l/${sw.id}`, { [H]: other.key }],
    ['DELETE', `/api/l/${sw.id}`, { [H]: sw.lookKey }],
    ['DELETE', `/api/l/${G.newListId()}`, { [H]: sw.key }],
  ];
  for (const [m, p, h] of tries) {
    const r = await c(m, p, m === 'POST' ? { action: { t: 'unday', id: 'd20261224' } } : undefined, h);
    assert.deepStrictEqual([r.status, r.data], [404, { error: GONE, code: 'gone' }], `${m} ${p}`);
  }
  assert.strictEqual(Object.keys((await sw.open().get()).data.g.days).length, 2, 'nothing was changed by any of it');
  const a = sw.open(), b = sw.open();
  assert.deepStrictEqual((await a.del()).data, { ok: true });
  assert.deepStrictEqual((await b.get()).data, { error: GONE, code: 'gone' });
  assert.deepStrictEqual((await b.act({ t: 'tidy' })).data, { error: GONE, code: 'gone' });
  assert.strictEqual(await store.get('lists', sw.id), null);
  assert.strictEqual((await other.open().get()).status, 200);
});

test('hours on a link are deleted by the read that finds them 400 days after their last change - a customer’s read included - and a change starts the 400 days again', async () => {
  const sw = await share();
  const p = sw.open(), customer = sw.look();
  const real = clock.now;
  try {
    clock.now = () => NOW + 399 * DAY;
    assert.strictEqual((await customer.get()).status, 200);
    assert.strictEqual((await p.act({ t: 'details', title: 'Still here' })).status, 200);
    clock.now = () => NOW + 798 * DAY;
    assert.strictEqual((await customer.get()).status, 200, 'kept: it changed on day 399; reading does not reset it');
    clock.now = () => NOW + 800 * DAY;
    assert.deepStrictEqual((await customer.get()).data, { error: GONE, code: 'gone' });
    assert.strictEqual(await store.get('lists', sw.id), null, 'and it is really gone');
  } finally { clock.now = real; }
});

test('the limiters: ten shops on a link an hour from one address; thirty distinct wrong ids or keys and an address waits, even with the right one - while the same dead link asked for again and again is not guessing', async () => {
  const c = client('203.0.113.9');
  for (let i = 0; i < LIMITS.listsPerIp; i++) assert.strictEqual((await c('POST', '/api/lists', {})).status, 200);
  const over = await c('POST', '/api/lists', {});
  assert.deepStrictEqual([over.status, /10 shared lists/.test(over.data.error)], [429, true]);
  assert.strictEqual((await client('203.0.113.10')('POST', '/api/lists', {})).status, 200, 'another address is not held up');
  const sw = await share();
  const dead = G.newListId();
  const patient = client('203.0.113.20');
  for (let i = 0; i < 40; i++) assert.strictEqual((await patient('GET', `/api/l/${dead}`, undefined, { [H]: sw.lookKey })).status, 404);
  assert.strictEqual((await patient('GET', `/api/l/${sw.id}`, undefined, { [H]: sw.lookKey })).status, 200);
  const guesser = client('203.0.113.30');
  for (let i = 0; i < LIMITS.missesPerIp; i++) assert.strictEqual((await guesser('GET', `/api/l/${G.newListId()}`, undefined, { [H]: sw.key })).status, 404);
  const held = await guesser('GET', `/api/l/${sw.id}`, undefined, { [H]: sw.key });
  assert.deepStrictEqual([held.status, /Too many wrong links/.test(held.data.error)], [429, true]);
  const keys = client('203.0.113.40');
  for (let i = 0; i < LIMITS.missesPerIp; i++) assert.strictEqual((await keys('GET', `/api/l/${sw.id}`, undefined, { [H]: G.newKey() })).status, 404);
  assert.strictEqual((await keys('GET', `/api/l/${sw.id}`, undefined, { [H]: sw.key })).status, 429);
  assert.deepStrictEqual([LIMITS.writesPerIp, LIMITS.writesPerList], [600, 400]);
});

test('hostile input: a huge body is a 413, broken JSON a 400, markup and addresses never get in, ids that look like object keys do nothing, and nothing the server did not mean to say is said', async () => {
  const sw = await share();
  const p = sw.open();
  const big = await p.c('POST', `/api/l/${sw.id}/act`, JSON.stringify({ action: { t: 'details', title: 'x'.repeat(70000) } }), { [H]: sw.key });
  assert.deepStrictEqual([big.status, big.data.error], [413, 'That is too much to send at once.']);
  const broken = await p.c('POST', `/api/l/${sw.id}/act`, '{"action": ', { [H]: sw.key });
  assert.deepStrictEqual([broken.status, broken.data.error], [400, 'That request could not be read.']);
  for (const text of ['<script>alert(1)</script>', `me${AT}example.com`, 'http://x.example/y', PHONE, `${RLO}<b>`]) {
    for (const action of [{ t: 'day', id: 'd20261228', hours: { x: true, label: text } }, { t: 'details', title: text }, { t: 'week', day: 'mon', hours: { o: text, c: text } }, { t: 'day', id: 'd20261228', hours: { o: '09:00', c: text } }]) {
      const r = await p.act(action);
      assert.strictEqual(r.status, 400, `${action.t}: ${text}`);
      assert.ok(!r.text.includes('<script>'));
    }
  }
  for (const id of ['__proto__', 'constructor', 'days', 'week', 'd20261224.o', '', null, 5, { a: 1 }]) {
    assert.strictEqual((await p.act({ t: 'day', id, hours: { x: true } })).status, 400);
    assert.strictEqual((await p.act({ t: 'week', day: id, hours: { x: true } })).status, 400);
    assert.strictEqual((await p.act({ t: 'unday', id })).status, 200);
  }
  const g = (await p.get()).data.g;
  assert.deepStrictEqual([Object.keys(g.days).sort(), g.week.mon, g.title, g.t], [['d20261224', 'd20261225'], NINE, 'Fern & Fable', '1']);
  assert.strictEqual(({}).polluted, undefined);
  const real = store.transactKeys;
  store.transactKeys = async () => { throw new Error('secret detail at /srv/app'); };
  const quiet = console.error; console.error = () => {};
  try {
    const r = await p.act({ t: 'unday', id: 'd20261224' });
    assert.deepStrictEqual([r.status, r.data], [500, { error: 'Could not save that.' }]);
  } finally { store.transactKeys = real; console.error = quiet; }
});

test('the shared account is mounted like every lab app’s - and nothing in Shutters asks for it or spends from it', async () => {
  const c = client();
  const r = await c('POST', '/api/auth/register', { email: ['wren', 'example.com'].join(AT), password: 'a long enough password' });
  assert.strictEqual(r.status, 200, r.text);
  assert.strictEqual((await c('GET', '/api/auth/me')).data.signedIn, true);
  const sw = await share(undefined, c);
  assert.strictEqual((await c('GET', `/api/l/${sw.id}`)).status, 404, 'being signed in opens nothing');
  assert.strictEqual((await sw.open().get()).status, 200);
  assert.ok(identityStore);
});

test('what the store holds: shops on a link and nothing else - a name, a week, special days and the two keys; no address of any kind, no account id, no cookie, and nothing about who looked', async () => {
  const c = client();
  await c('POST', '/api/auth/register', { email: ['ivo', 'example.com'].join(AT), password: 'a long enough password' });
  const sw = await share(undefined, c);
  await sw.open(c).act({ t: 'day', id: 'd20261226', hours: { x: true, label: 'Boxing Day', by: 'Ivo' } });
  for (let i = 0; i < 5; i++) await sw.look().get();
  const all = JSON.parse(store._dump());
  assert.deepStrictEqual(all.map((x) => x[0]), ['lists']);
  const dump = store._dump();
  assert.ok(!dump.includes('example.com') && !dump.includes(c.ip), 'no address of either kind');
  assert.ok(!/"by"|"views"|"seen"|"ip"|"ua"|"Ivo"/.test(dump));
  const doc = await store.get('lists', sw.id);
  assert.deepStrictEqual(Object.keys(doc).sort(), DOC_KEYS);
  assert.deepStrictEqual([doc.share, doc.look, doc.v], [sw.key, sw.lookKey, 2], 'five customers looked and nothing was written');
});

/* ---------------- run ---------------- */

(async () => {
  const hostApp = express();
  hostApp.set('trust proxy', 1);
  hostApp.disable('x-powered-by');
  hostApp.use('/shutters', app);
  const server = http.createServer(hostApp).listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/shutters`;
  let failed = 0;
  for (const t of tests) {
    try { await t.fn(); console.log(`  ok  ${t.name}`); } catch (err) { failed++; console.log(`  FAIL ${t.name}\n       ${err.stack.split('\n').slice(0, 8).join('\n       ')}`); }
  }
  server.close();
  console.log(`\n${tests.length - failed}/${tests.length} passed`);
  process.exit(failed ? 1 : 0);
})();
