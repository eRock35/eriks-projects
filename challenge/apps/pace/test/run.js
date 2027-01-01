// The rules first (text, ids and the link, amounts, sharing a total out,
// the door, the turn of the year, where the year stands, the review, the
// spreadsheet, the example), then the look, the page's promises and the
// copy, then end to end against the memory store:
//   PACE_MEMORY=1 node test/run.js   (or `npm test`)
//
// The HTTP half drives the real Express app mounted under /pace, the
// way the lab mounts it, so the parser, the headers and the limiters run
// as deployed. The server's clock is stood on one day (`clock.now`). Every
// name and figure here is made up; phone numbers are built from pieces so
// no file carries one.

const assert = require('assert');
const fs = require('fs');
const http = require('http');
const path = require('path');
const express = require('express');

if (process.env.PACE_MEMORY !== '1') {
  console.error('run with PACE_MEMORY=1');
  process.exit(1);
}

const { app, store, identityStore, clock, LIMITS } = require('../server');
const C = require('../public/pace-core');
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

const VIEW_KEYS = ['act', 'cur', 'goal', 'id', 'last', 't', 'title', 'what', 'year'];

/* A year built by hand for the rules: a made-up bookshop. */
const NOW = Date.parse('2027-01-01T10:00:00Z');
const LAST = [18200, 16900, 19400, 20100, 21800, 24300, 26100, 25200, 22400, 23900, 31200, 48500];
const ACT8 = [19100, 17200, 21300, 20800, 24100, 25000, 27900, 26400];
const M = C.MONTHS;
const months = (list) => Object.fromEntries(list.map((n, i) => [M[i], n]));
const blank = () => ({ title: 'My business', what: 'Sales', cur: '$', year: 2027, goal: 0, v: 0, last: {}, act: {} });
const apply = (doc, action) => { const c = C.act(doc, action); return C.changed(c) ? C.patch(doc, c) : doc; };
const shop = (over) => ({ ...blank(), title: 'Harbour Books', year: 2026, goal: 320000, last: months(LAST), act: months(ACT8), ...(over || {}) });
const sum = (a) => a.reduce((s, n) => s + n, 0);

test('text: the name and what is being counted - cleaned to one line and a length; an email address, a link, a phone number and markup are refused with a reason, never quietly changed', () => {
  assert.strictEqual(C.cleanTitle('  Harbour \n Books  '), 'Harbour Books');
  assert.strictEqual(C.cleanWhat(`Sales${ZW}`), 'Sales');
  assert.strictEqual(C.tidy(`a${RLO}b`), 'a b');
  for (const fn of [C.cleanTitle, C.cleanWhat]) {
    throwsWith(() => fn('<b>x</b>'), 400, /No < or >/);
    throwsWith(() => fn(['x', 'example.com'].join(AT)), 400, /email/);
    throwsWith(() => fn(['x', 'example.com'].join(FW_AT)), 400, /email/);
    throwsWith(() => fn('see www.example.com'), 400, /links/);
    throwsWith(() => fn('shop.co'), 400, /links/);
    throwsWith(() => fn(PHONE), 400, /phone or card/);
  }
  throwsWith(() => C.cleanTitle('x'.repeat(61)), 400, /60 characters/);
  throwsWith(() => C.cleanWhat('x'.repeat(25)), 400, /24 characters/);
  assert.strictEqual(C.cleanTitle('x'.repeat(60)).length, 60);
  assert.strictEqual(C.cleanTitle(5), '');
  assert.strictEqual(C.whatOf({}), 'Sales');
  assert.strictEqual(C.whatOf({ what: 'Covers' }), 'Covers');
});

test('ids and the link: a month is one of twelve fixed keys, safe inside a document; the link is an id and a key and nothing else', () => {
  assert.deepStrictEqual([M.length, M[0], M[11], C.NAMES[0], C.NAMES[11]], [12, 'm01', 'm12', 'January', 'December']);
  for (const bad of ['m00', 'm13', 'm1', 'M01', '__proto__', 'constructor', 'last', '', null, 5, ['m01']]) assert.strictEqual(C.isMonth(bad), false, String(bad));
  assert.ok(M.every(C.isMonth));
  const id = 'A'.repeat(16), key = 'b'.repeat(22);
  assert.deepStrictEqual(C.parseLink(`${id}.${key}`), { id, key });
  for (const bad of [`${id}.${key}x`, `${id}${key}`, `${id}.`, `.${key}`, `${id}.${key}.${key}`, '', null, `${id}/${key}`]) assert.strictEqual(C.parseLink(bad), null);
  assert.ok(C.isListId(id) && C.isKey(key) && !C.isListId(key) && !C.isKey(id));
});

test('amounts are whole units, read by their shape - thousands commas or spaces, a sign in front, cents rounded away - never as a fraction; a month may be nothing at all; a goal is for twelve months', () => {
  const cases = { '18200': 18200, '18,200': 18200, '18 200': 18200, '$18,200': 18200, '£ 18200': 18200, '18200.49': 18200, '18200.5': 18201, '18,200.50': 18201, '0': 0, '0.4': 0, '99999999': 99999999, '1,234,567': 1234567 };
  for (const [typed, n] of Object.entries(cases)) assert.strictEqual(C.parseAmt(typed), n, typed);
  assert.strictEqual(C.parseAmt(18200), 18200);
  for (const bad of ['', 'lots', '-5', '1,5', '18,20', '1.234', '1e5', '100000000', '99999999.5', '18200,', '1,2345', '12k', ' ', null, undefined, {}, '0x10', '١٢']) assert.strictEqual(C.parseAmt(bad), null, String(bad));
  for (const n of [0, 1, 99999999]) assert.ok(C.isAmt(n));
  for (const n of [-1, 1.5, 1e8, '5', null, NaN, Infinity]) assert.ok(!C.isAmt(n), String(n));
  assert.ok(C.isGoal(99999999 * 12) && !C.isGoal(99999999 * 12 + 1) && !C.isGoal(-1) && !C.isGoal(1.5));
  assert.deepStrictEqual([C.show(0, '$'), C.show(18200, '$'), C.show(1234567, '£'), C.show(-2898, '$'), C.show(950), C.show(1000, '')], ['$0', '$18,200', '£1,234,567', '-$2,898', '950', '1,000']);
  assert.deepStrictEqual([C.curOf({ cur: '€' }), C.curOf({ cur: 'x' }), C.curOf({ cur: '' }), C.curOf({})], ['€', '$', '', '$']);
  assert.deepStrictEqual([C.yearOf({ year: 2027 }), C.yearOf({ year: '2027' }), C.yearOf({ year: 1999 }), C.yearOf({ year: 2101 }), C.yearOf({ year: 2026.5 })], [2027, 0, 0, 0, 0]);
  // "Last year plus 10%": in whole units, rounded to the nearest.
  assert.deepStrictEqual([C.goalFrom(298000, 10), C.goalFrom(298000, 0), C.goalFrom(298000, 7.5), C.goalFrom(3, 50), C.goalFrom(1000, -10)], [327800, 298000, 320350, 5, 900]);
  for (const bad of [[298000, NaN], [298000, 'x'], [-5, 10], [298000, 99999], [0, 10], [1.5, 10]]) assert.strictEqual(C.goalFrom(...bad), null, String(bad));
  assert.deepStrictEqual([C.pct(5.7), C.pct(-3), C.pct(0)], ['+5.7%', '-3%', '0%']);
});

test('sharing a total out: every share is a whole number, none is more than one unit from its exact share, and together they are the total to the unit - for a small year and for the largest there can be', () => {
  const check = (total, w) => {
    const out = C.split(total, w);
    assert.strictEqual(sum(out), total, `${total} over ${w}`);
    const sw = sum(w);
    out.forEach((n, i) => { assert.ok(Number.isInteger(n) && n >= 0); assert.ok(Math.abs(n - (total * w[i]) / sw) < 1.000001, `${n} for ${w[i]}`); });
    return out;
  };
  assert.deepStrictEqual(check(320000, LAST), [19544, 18148, 20832, 21584, 23409, 26094, 28027, 27060, 24054, 25664, 33503, 52081]);
  assert.deepStrictEqual(check(100, [1, 1, 1]), [34, 33, 33], 'the unit left over goes to the earliest of equals');
  assert.deepStrictEqual(check(10, [0, 5, 5]), [0, 5, 5]);
  assert.deepStrictEqual(check(7, [1, 0, 0]), [7, 0, 0], 'nothing is ever given to a month that weighs nothing');
  check(1, LAST); check(11, M.map(() => 1)); check(1199999988, M.map(() => 99999999)); check(1199999987, M.map((m, i) => 99999999 - i * 7919));
  assert.deepStrictEqual(C.split(0, LAST), M.map(() => 0));
  assert.deepStrictEqual(C.split(500, M.map(() => 0)), M.map(() => 0), 'no shape, no shares');
  assert.deepStrictEqual(C.split(500, [1, 'x', -4, 1.5, null]), [500, 0, 0, 0, 0], 'a weight that is not an amount weighs nothing');
});

test('one door: a month of either year is an amount or is taken out; all twelve of last year at once; the goal; the details - and the same thing twice writes nothing', () => {
  let d = blank();
  assert.deepStrictEqual(C.act(d, { t: 'month', of: 'last', m: 'm01', amt: 18200 }), { set: { 'last.m01': 18200 }, del: [] });
  d = apply(d, { t: 'month', of: 'last', m: 'm01', amt: 18200 });
  assert.ok(!C.changed(C.act(d, { t: 'month', of: 'last', m: 'm01', amt: 18200 })));
  d = apply(d, { t: 'month', of: 'act', m: 'm03', amt: 0 });
  assert.deepStrictEqual([d.last, d.act], [{ m01: 18200 }, { m03: 0 }], 'a month with nothing in it is still a month');
  assert.deepStrictEqual(C.act(d, { t: 'month', of: 'act', m: 'm03', amt: null }), { set: {}, del: ['act.m03'] });
  assert.ok(!C.changed(C.act(d, { t: 'month', of: 'act', m: 'm04', amt: null })), 'taking out what is not there');
  for (const bad of [{ of: 'goal', m: 'm01', amt: 1 }, { of: 'last', m: 'm13', amt: 1 }, { of: 'last', m: '__proto__', amt: 1 }, { of: 'act', m: 'm01', amt: 1.5 }, { of: 'act', m: 'm01', amt: -1 }, { of: 'act', m: 'm01', amt: '100' }, { of: 'act', m: 'm01', amt: 1e8 }, { of: 'act', m: 'm01' }, { of: ['last'], m: 'm01', amt: 1 }]) throwsWith(() => C.act(d, { t: 'month', ...bad }), 400);
  // All twelve at once: only the months that differ are written.
  assert.deepStrictEqual(Object.keys(C.act(d, { t: 'lastall', amts: LAST }).set).length, 11);
  d = apply(d, { t: 'lastall', amts: LAST });
  assert.deepStrictEqual(d.last, months(LAST));
  assert.ok(!C.changed(C.act(d, { t: 'lastall', amts: LAST })));
  for (const bad of [LAST.slice(0, 11), [...LAST, 1], LAST.map(String), [...LAST.slice(0, 11), null], 'x', undefined, { length: 12 }]) throwsWith(() => C.act(d, { t: 'lastall', amts: bad }), 400, /Twelve amounts/);
  assert.deepStrictEqual(C.act(d, { t: 'goal', amt: 320000 }), { set: { goal: 320000 }, del: [] });
  d = apply(d, { t: 'goal', amt: 320000 });
  assert.ok(!C.changed(C.act(d, { t: 'goal', amt: 320000 })));
  assert.strictEqual(apply(d, { t: 'goal', amt: 0 }).goal, 0, '0 is "no target"');
  for (const bad of [-1, 1.5, '5', null, undefined, 99999999 * 12 + 1]) throwsWith(() => C.act(d, { t: 'goal', amt: bad }), 400, /whole number for the year/);
  assert.deepStrictEqual(C.act(d, { t: 'details', title: ' Harbour Books ', what: 'Covers', cur: '£', year: 2028 }).set, { title: 'Harbour Books', what: 'Covers', cur: '£', year: 2028 });
  d = apply(d, { t: 'details', title: 'Harbour Books', what: 'Covers', cur: '£', year: 2028 });
  assert.ok(!C.changed(C.act(d, { t: 'details', title: 'Harbour Books', what: 'Covers', cur: '£', year: 2028 })));
  assert.deepStrictEqual(C.act(d, { t: 'details', title: '', what: '' }).set, { title: 'My business', what: 'Sales' });
  throwsWith(() => C.act(d, { t: 'details', title: 'x', cur: '¥' }), 400, /signs/);
  for (const y of [1999, 2101, '2027', 2027.5, null]) throwsWith(() => C.act(d, { t: 'details', title: 'x', year: y }), 400, /A year from 2000 to 2100/);
  for (const a of [{ t: 'nope' }, {}, null, 'goal', { t: 'constructor' }]) throwsWith(() => C.act(d, a), 400, /not something this can do/);
});

test('the year turns: what came in this year becomes last year, a month that never came in leaves no number behind, the goal is cleared and the year moves on by one - once, however many times it is tapped', () => {
  const d = shop({ last: months(LAST) });
  const c = C.act(d, { t: 'roll', from: 2026 });
  const next = C.patch(d, c);
  assert.deepStrictEqual([next.year, next.goal, next.act, next.last], [2027, 0, {}, months(ACT8)]);
  assert.deepStrictEqual(c.del.filter((k) => k.startsWith('last.')).sort(), ['last.m09', 'last.m10', 'last.m11', 'last.m12'], 'September to December of the old year are not kept as if they were the new one');
  assert.ok(!C.changed(C.act(next, { t: 'roll', from: 2026 })), 'the same tap again');
  throwsWith(() => C.act(next, { t: 'roll', from: 2027 }), 400, /Nothing is in for this year yet/);
  throwsWith(() => C.act(d, { t: 'roll' }), 400);
  throwsWith(() => C.act(d, { t: 'roll', from: '2026' }), 400);
  throwsWith(() => C.act(shop({ year: 2100 }), { t: 'roll', from: 2100 }), 400, /as far as this goes/);
  // A month that is the same in both years is not written again; with no goal, none is written.
  const same = C.act(shop({ goal: 0, act: { m01: 18200 } }), { t: 'roll', from: 2026 });
  assert.deepStrictEqual([same.set, same.del.length], [{ year: 2027 }, 12]);
});

test('where the year stands, worked out on every read and never stored: the goal is shared out by last year’s shape; the months that are in are held against their own shares; what is left is shared over the months to come; "at this pace" scales the months in by the same shape', () => {
  const p = C.plan(shop(), '2026-09-10');
  assert.deepStrictEqual(p.rows.map((r) => r.plan), [19544, 18148, 20832, 21584, 23409, 26094, 28027, 27060, 24054, 25664, 33503, 52081]);
  assert.strictEqual(sum(p.rows.map((r) => r.plan)), 320000);
  assert.deepStrictEqual([p.year, p.lastYear, p.shaped, p.n, p.ytd, p.planYtd, p.diff, p.state, p.left, p.toGo, p.next, p.reached], [2026, 2025, true, 8, 181800, 184698, -2898, 'behind', 138200, 4, 8, false]);
  assert.deepStrictEqual(p.rows.map((r) => r.diff), [-444, -948, 468, -784, 691, -1094, -127, -660, null, null, null, null]);
  assert.deepStrictEqual(p.rows.map((r) => r.need), [null, null, null, null, null, null, null, null, 24569, 26214, 34221, 53196]);
  assert.strictEqual(sum(p.rows.map((r) => r.need || 0)), p.left, 'what the months to come must bring adds up to what is left');
  assert.deepStrictEqual([p.lastSame, p.vsLast, p.growth, p.pace], [172000, 5.7, 7.4, 314979]);
  assert.strictEqual(p.pace, Math.round((181800 / 172000) * 298000));
  assert.deepStrictEqual(p.due, [], 'September is not over on the 10th of September');
  // What is over and not in, by the day it is read on.
  assert.deepStrictEqual(C.plan(shop(), '2026-11-02').due, ['September', 'October']);
  assert.deepStrictEqual(C.plan(shop(), '2027-01-01').due, ['September', 'October', 'November', 'December']);
  assert.deepStrictEqual(C.plan(shop(), '2026-08-31').due, []);
  assert.deepStrictEqual(C.plan(shop({ act: { m03: 5 } }), '2026-04-01').due, ['January', 'February']);
  assert.deepStrictEqual(C.plan(shop(), '2025-12-31').due, [], 'a year that has not started owes nothing');
  for (const bad of [undefined, null, 'soon', 20260910, '2026-9-10']) assert.deepStrictEqual(C.plan(shop(), bad).due, []);
  // The states.
  const st = (over, today) => C.plan(shop(over), today || '2026-09-10').state;
  assert.deepStrictEqual([st({ goal: 0 }), st({ act: {} }), st({ act: { m01: 19545 } }), st({ act: { m01: 19544 } }), st({ act: { m01: 19543 } }), st({ goal: 181800 }), st({ goal: 181801 }), st({ act: months(LAST) }), st({ act: months(LAST), goal: 298000 })], ['none', 'start', 'ahead', 'on', 'behind', 'reached', 'ahead', 'missed', 'reached']);
  // Reached: nothing more is needed, and no pace is guessed for a full year.
  const done = C.plan(shop({ goal: 150000 }), '2026-09-10');
  assert.deepStrictEqual([done.reached, done.left, done.rows.map((r) => r.need || 0).every((n) => n === 0)], [true, 0, true]);
  assert.strictEqual(C.plan(shop({ act: months(LAST) }), '2027-01-01').pace, null);
  assert.strictEqual(C.plan(shop({ act: {} }), '2026-01-01').pace, null);
  // No goal: the sums that need one are not made up.
  const free = C.plan(shop({ goal: 0 }), '2026-09-10');
  assert.deepStrictEqual([free.rows.every((r) => r.plan === 0 && r.diff === null && r.need === null), free.growth, free.pace, free.vsLast], [true, null, 314979, 5.7]);
  assert.deepStrictEqual(C.plan(shop(), '2026-09-10'), C.plan(shop(), '2026-09-10'));
});

test('without twelve months of last year there is no shape: every month counts the same, and the page is told so; one month of last year still compares with the same month of this', () => {
  const p = C.plan(shop({ last: { m01: 18200 }, goal: 120000, act: { m01: 9100 } }), '2026-02-10');
  assert.deepStrictEqual([p.shaped, p.lastN, p.rows.map((r) => r.plan).every((n) => n === 10000), p.diff, p.vsLast, p.growth, p.pace], [false, 1, true, -900, -50, null, 109200]);
  assert.deepStrictEqual(p.rows.slice(1).map((r) => r.need).reduce((s, n) => s + n, 0), 110900);
  assert.strictEqual(C.plan(shop({ last: months(LAST.map(() => 0)), goal: 120 }), '2026-02-10').shaped, false, 'twelve months of nothing is no shape');
  assert.strictEqual(C.plan(shop({ last: { m02: 5 }, act: { m01: 9 } }), '2026-02-10').vsLast, null, 'nothing to compare January with');
  const none = C.plan(blank(), '2027-01-01');
  assert.deepStrictEqual([none.state, none.n, none.lastN, none.best, none.worst, none.ytd, none.due, none.next, none.toGo], ['none', 0, 0, -1, -1, 0, [], 0, 12]);
  // A month of nothing in last year's shape gets no share, and nothing is divided by it.
  const z = C.plan(shop({ last: months([0, ...LAST.slice(1)]), act: { m01: 500 } }), '2026-02-10');
  assert.deepStrictEqual([z.rows[0].plan, z.pace, z.planYtd, z.diff, z.state], [0, null, 0, 500, 'ahead']);
  assert.strictEqual(sum(z.rows.map((r) => r.plan)), 320000);
});

test('the year in review: the total, the best month and the quietest, what the best three brought, the two halves, each month’s share of the year and a bar against the best', () => {
  const p = C.plan(shop(), '2026-09-10');
  assert.deepStrictEqual([p.lastTotal, p.lastN, p.best, p.worst, p.top3, p.top3Pct, p.h1, p.h2], [298000, 12, 11, 1, 105800, 36, 120700, 177300]);
  assert.deepStrictEqual(p.rows.map((r) => r.share), [61, 57, 65, 67, 73, 82, 88, 85, 75, 80, 105, 163], 'tenths of a percent');
  assert.deepStrictEqual([p.rows[11].bar, p.rows[1].bar, p.rows[0].bar], [100, 35, 38]);
  const part = C.plan(shop({ last: { m02: 300, m05: 100, m06: 300 } }), '2026-09-10');
  assert.deepStrictEqual([part.lastTotal, part.best, part.worst, part.top3, part.rows[4].bar, part.rows[0].bar, part.rows[0].share], [700, 1, 4, 0, 33, 0, 0], 'the first of equals is the best');
});

test('the spreadsheet: a row a month and a total, plain numbers with a minus sign where one belongs, blanks where nothing is in; a label that would start a formula is made safe', () => {
  const lines = C.csv(shop(), '2026-09-10').split('\r\n');
  assert.strictEqual(lines.length, 15);
  assert.strictEqual(lines[0], 'Sales: month,2025,Share of last year %,Plan 2026,Actual 2026,Against plan,Still needed');
  assert.strictEqual(lines[1], 'January,18200,6.1,19544,19100,-444,');
  assert.strictEqual(lines[3], 'March,19400,6.5,20832,21300,468,');
  assert.strictEqual(lines[12], 'December,48500,16.3,52081,,,53196');
  assert.strictEqual(lines[13], 'Total,298000,100.0,320000,181800,-2898,138200');
  assert.strictEqual(lines[14], '');
  const bare = C.csv(blank(), '2027-01-01').split('\r\n');
  assert.deepStrictEqual([bare[0], bare[1], bare[13]], ['Sales: month,2026,Share of last year %,Plan 2027,Actual 2027,Against plan,Still needed', 'January,,,,,,', 'Total,,,,,,']);
  assert.ok(C.csv(shop({ what: '=SUM(A1)' }), '2026-09-10').startsWith('\'=SUM(A1): month,'));
  assert.ok(C.csv(shop({ what: 'Teas, coffees' }), '2026-09-10').startsWith('"Teas, coffees: month",'));
  assert.deepStrictEqual([C.cell('=1+1'), C.cell('+1'), C.cell('-1'), C.cell(`${AT}x`), C.cell('a"b'), C.cell('plain'), C.cell(null)], ['\'=1+1', '\'+1', '\'-1', `'${AT}x`, '"a""b"', 'plain', '']);
});

test('what the page is sent: the year and its version - never the link key or anything else the document holds; numbers on a link are kept 500 days after their last change', () => {
  const doc = { ...shop(), id: 'A'.repeat(16), v: 7, share: 'k'.repeat(22), createdAt: 'x', updatedAt: new Date(NOW).toISOString(), owner: 'x', last: { ...months(LAST), m13: 5, junk: 1 }, act: { m01: 19100, m02: -5, m03: '7', m04: 1.5 } };
  const v = C.view(doc);
  assert.deepStrictEqual(Object.keys(v).sort(), VIEW_KEYS);
  assert.deepStrictEqual([v.t, v.id, v.last, v.act, v.goal, v.year], ['7', 'A'.repeat(16), months(LAST), { m01: 19100 }, 320000, 2026]);
  assert.ok(!JSON.stringify(v).includes('k'.repeat(22)));
  assert.deepStrictEqual(C.view({}), { id: '', title: 'My business', what: 'Sales', cur: '$', year: 0, goal: 0, t: '0', last: {}, act: {} });
  assert.strictEqual(C.expired(doc, NOW + 500 * DAY), false);
  assert.strictEqual(C.expired(doc, NOW + 500 * DAY + 1), true);
  assert.strictEqual(C.expired({}, NOW), true, 'a document with no date is not kept');
});

test('putting a year a phone already holds on a link: its name, what is counted, the sign, the year, the goal and the months are checked on the way in - nothing else is read, and anything that is not what the page makes is refused whole', () => {
  const sent = { ...C.view(shop()), share: 'x', v: 9, owner: 'me' };
  assert.deepStrictEqual(C.cleanList(sent), { title: 'Harbour Books', what: 'Sales', cur: '$', year: 2026, goal: 320000, last: months(LAST), act: months(ACT8) });
  assert.deepStrictEqual(C.cleanList({ year: 2027 }), { title: 'My business', what: 'Sales', cur: '$', year: 2027, goal: 0, last: {}, act: {} });
  const bad = (over, re) => throwsWith(() => C.cleanList({ ...sent, ...over }), 400, re || /could not be read/);
  bad({ year: undefined }); bad({ year: '2026' }); bad({ year: 1999 });
  bad({ goal: -1 }); bad({ goal: '5' }); bad({ cur: '¥' });
  bad({ last: { m13: 5 } }); bad({ last: { m01: '5' } }); bad({ act: { m01: 1.5 } }); bad({ act: [1, 2] }); bad({ last: 'x' }); bad({ last: null }); bad({ act: { m01: 1e8 } });
  bad({ act: JSON.parse('{"__proto__": 5}') });
  bad({ title: '<b>' }, /No < or >/); bad({ what: ['x', 'example.com'].join(AT) }, /email/);
  for (const b of [null, undefined, 'x', 5, []]) throwsWith(() => C.cleanList(b), 400);
});

test('no clock and no dice in the rules: "today" is handed in', () => {
  const src = read('public/pace-core.js').replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.ok(!/Date\.now|Math\.random|new Date\(|Date\.UTC|crypto|performance\.now/.test(src));
  assert.ok(!/parseFloat|toFixed\(2\)/.test(src), 'amounts are never read as fractions');
});

test('the example: built by the same rules with no dice, every name clean; a made-up bookshop eight months into a year that is already that far along, a little behind - and it reads the same whenever it is opened', () => {
  const d = D.make('2027-01-01');
  assert.deepStrictEqual(D.make('2027-01-01'), d);
  assert.deepStrictEqual(C.cleanList(C.view(d)), { title: 'Harbour Books', what: 'Sales', cur: '$', year: 2026, goal: 320000, last: months(LAST), act: months(ACT8) });
  assert.deepStrictEqual([D.LAST, D.ACT], [LAST, ACT8]);
  assert.deepStrictEqual([D.make('2027-08-31').year, D.make('2027-09-01').year, D.make('2027-12-31').year, D.make('').year], [2026, 2027, 2027, 2026]);
  for (const day of ['2027-01-01', '2027-06-15', '2027-09-01', '2028-02-29']) {
    const x = D.make(day);
    const p = C.plan(x, D.today(x));
    assert.deepStrictEqual([p.n, p.ytd, p.diff, p.state, p.left, p.toGo, p.pace, p.due, p.vsLast], [8, 181800, -2898, 'behind', 138200, 4, 314979, [], 5.7], day);
    assert.ok(D.today(x) <= `${day.slice(0, 4)}-12-31` && x.year <= Number(day.slice(0, 4)), 'never a year that has not happened');
  }
  assert.ok(!/Math\.random|Date\.now|new Date/.test(read('public/demo.js')));
});


test('every text colour holds 4.5:1 on its surface in both themes; the lab card’s two colours hold white text, stand 20+ in CIE Lab from the cards that demand it and are the farthest left from every other card (11.4+) and its emoji is on no other card - drop #110 on 2027-01-01; 44px targets; motion only when asked for; no gradients', () => {
  const css = read('public/app.css');
  const tokens = (block) => Object.fromEntries([...block.matchAll(/--([a-z0-9-]+):\s*(#[0-9a-f]{6})/gi)].map((m) => [m[1], m[2].toLowerCase()]));
  const light = tokens(css.slice(css.indexOf(':root {'), css.indexOf('@media (prefers-color-scheme: dark)')));
  const darkBlock = css.slice(css.indexOf(':root[data-theme="dark"]'));
  const dark = tokens(darkBlock.slice(0, darkBlock.indexOf('}')));
  assert.deepStrictEqual(tokens(css.slice(css.indexOf('@media (prefers-color-scheme: dark)'), css.indexOf(':root[data-theme="dark"]'))), dark, 'both dark blocks agree');
  assert.deepStrictEqual([light.bg, dark.bg, light.accent, dark.accent], ['#ffffff', '#000000', '#600c5e', '#f0c4ee']);
  for (const [name, t] of [['light', light], ['dark', dark]]) {
    const ok = (fg, bg, min) => assert.ok(ratio(t[fg], t[bg]) >= (min || 4.5), `${name} ${fg} on ${bg}: ${ratio(t[fg], t[bg]).toFixed(2)}`);
    for (const fg of ['text', 'muted', 'link']) for (const bg of ['bg', 'card2', 'sheet']) ok(fg, bg);
    ok('accent-ink', 'accent'); ok('link', 'accent-bg'); ok('text', 'accent-bg'); ok('bg', 'text'); ok('accent', 'bg'); ok('accent', 'sheet');
    for (const k of ['good', 'warn', 'bad']) { ok(k, `${k}-bg`); ok(k, 'bg'); ok(k, 'sheet'); }
    // The bars are the brand colour on the quiet surface: a shape, at 3:1.
    ok('brand', 'bg', 3); ok('brand', 'card2', 3); ok('line2', 'bg', 1.3);
  }
  const LAB = require('../../../lab');
  const lab = LAB.get('pace');
  assert.ok(lab, 'Pace is in lab.js');
  assert.deepStrictEqual([lab.dropped, lab.status, lab.onAsk, LAB.APPS.indexOf(lab) + 1], ['2027-01-01', 'testing', undefined, 110]);
  assert.deepStrictEqual([lab.color, lab.color2, light.brand], ['#600c5e', '#cc4c32', '#600c5e']);
  assert.ok(ratio('#ffffff', lab.color) >= 4.5 && ratio('#ffffff', lab.color2) >= 4.5, 'the lab card colours hold white text');
  // 20+ from each card whose own test demands 20 of every other card, and
  // 11.4+ from every other card that existed when Pace dropped: these
  // are the farthest there were. A later card answers for its own distance.
  const STRICT = ['snug', 'ladle', 'spotted', 'reset', 'trek', 'stars', 'punch', 'arrivals', 'baste', 'doorbuster'];
  const mineAt = LAB.APPS.indexOf(lab);
  const VS = String.fromCharCode(0xFE0F);
  LAB.APPS.forEach((a, i) => {
    if (a.slug === 'pace') return;
    assert.notStrictEqual(a.emoji.split(VS).join(''), lab.emoji.split(VS).join(''), `${a.slug} has the same emoji`);
    if (i > mineAt) return;
    const min = STRICT.includes(a.slug) ? 20 : 11.4;
    for (const c of [a.color, a.color2]) for (const mine of [lab.color, lab.color2]) assert.ok(labDist(mine, c) >= min, `${mine} is ${labDist(mine, c).toFixed(1)} from ${a.slug}'s ${c}`);
  });
  // What the comment in lab.js says was measured.
  assert.ok([LAB.get('envelope').color, LAB.get('envelope').color2].some((c) => labDist(lab.color, c).toFixed(2) === '11.49'));
  assert.ok([LAB.get('preflight').color, LAB.get('preflight').color2].some((c) => labDist(lab.color2, c).toFixed(2) === '11.51'));
  assert.deepStrictEqual([ratio('#ffffff', lab.color).toFixed(2), ratio('#ffffff', lab.color2).toFixed(2)], ['12.27', '4.52']);
  assert.strictEqual(lab.features.length, 4);
  assert.ok(read('public/icon.svg').includes(lab.color));
  // Targets.
  assert.match(css, /\.btn \{[^}]*min-height: 48px/); assert.match(css, /\.btn\.small \{[^}]*min-height: 44px/);
  assert.match(css, /\.tabbar button \{[^}]*min-height: 48px/); assert.match(css, /\.input \{[^}]*min-height: 48px/);
  assert.match(css, /\.link-btn \{[^}]*min-height: 44px/); assert.match(css, /\.chipbtn \{[^}]*min-height: 44px/);
  assert.match(css, /\.rd \{[^}]*min-height: 56px/);
  assert.match(css, /body \{[^}]*overflow-x: hidden/);
  // Motion: every animation and transition sits inside the no-preference block.
  const start = css.indexOf('@media (prefers-reduced-motion: no-preference)');
  const end = css.indexOf('@media print');
  assert.ok(start > 0 && end > start);
  const outside = css.slice(0, start) + css.slice(end);
  assert.ok(!/\b(animation|transition)\s*:/.test(outside) && !/@keyframes/.test(outside), 'motion outside the no-preference block');
  assert.ok(!/gradient\(/.test(css) && !/@import|url\(/.test(css), 'no gradients, nothing fetched');
  assert.ok(!/font-family:/.test(css), 'system fonts only');
  assert.ok(!/class="mark"/.test(read('public/app.js')) && /\.brand \.mark/.test(css));
  // Nothing left over from the app this one's scaffold came from.
  for (const f of ['public/app.css', 'public/app.js', 'public/index.html', 'public/pace-core.js', 'public/demo.js', 'public/manifest.webmanifest', 'public/icon.svg', 'server.js', 'lib/lists.js', 'lib/store.js', 'package.json']) assert.ok(!/kitty|petty|\btin\b|2e1e3e|d9c8ec|da3c26|low mark|\bunent\b|hundredths/i.test(read(f).replace(/<!-- lab:og[\s\S]*?\/lab:og -->/, '')), `${f} still talks about the app it was built from`);
});

test('the page’s promises: no inline script, handler or style attribute anywhere; every script and style is this app’s own and relative; the verify banner is wired; the link’s key travels in a header and leaves the address bar; every name is escaped; every button the page draws has a handler, every form a reader, and every action it sends has a rule', () => {
  const html = read('public/index.html');
  assert.ok(!/<script(?![^>]*\bsrc=)/i.test(html), 'an inline script');
  assert.ok(!/\son[a-z]+\s*=/i.test(html) && !/\sstyle\s*=/i.test(html) && !/<style/i.test(html));
  const srcs = [...html.matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]);
  assert.deepStrictEqual(srcs, ['pace-core.js', 'demo.js', 'verify-banner.js', 'app.js']);
  assert.ok(html.includes('<script src="verify-banner.js" data-mount="api/auth" defer></script>'));
  for (const m of html.replace(/<!-- lab:og[\s\S]*?\/lab:og -->/, '').matchAll(/(?:href|src)="([^"]+)"/g)) assert.ok(!/^(https?:)?\/\//.test(m[1]) && !m[1].startsWith('/'), `${m[1]} is not relative`);
  for (const f of [...srcs, 'app.css', 'icon.svg', 'manifest.webmanifest']) assert.ok(fs.existsSync(path.join(ROOT, 'public', f)), `${f} does not exist`);
  assert.ok(html.includes('<title>Pace - this year’s target, month by month</title>'));
  const js = read('public/app.js');
  assert.ok(!/style\s*=|\.style\.|setAttribute\('style|\son[a-z]+=|<script/i.test(js), 'the page writes a style or a handler');
  assert.ok(!/geolocation|getUserMedia|Notification|navigator\.contacts|eval\(|new Function|MediaRecorder|document\.cookie/.test(js));
  assert.ok(js.includes("const BASE = location.pathname.replace(/[^/]*$/, '');") && js.includes('fetch(BASE + url'));
  assert.ok(!/fetch\(['"]\//.test(js), 'a URL that is not relative to BASE');
  assert.ok(js.includes("headers['X-Pace-Link'] = state.share.key"));
  assert.ok(js.indexOf("history.replaceState(null, '', location.pathname + location.search);") < js.indexOf('await takeLink(link);'));
  assert.ok(!/api\/l\/[^`'"]*\.key/.test(js), 'the key is never put in a URL the server sees');
  // Everything typed is escaped where it is drawn.
  for (const raw of ['>${state.doc.title}<', '"${state.doc.title}"', '"${state.doc.what}"', '>${p.what}', ' ${p.what}', '>${state.doc.what}']) assert.ok(!js.includes(raw), `${raw} is drawn unescaped`);
  assert.ok((js.match(/esc\(p\.what\)/g) || []).length >= 6 && (js.match(/esc\(state\.doc\.title\)/g) || []).length >= 3);
  // The bars are progress elements: no width is ever written as a style.
  assert.ok(js.includes('<progress class="bar"') && js.includes('<progress class="bar thin"'));
  // An answer that arrives after the page moved on (the example opened) is dropped.
  assert.strictEqual((js.match(/if \(state\.share !== sh\) return/g) || []).length, 4);
  // Every data-act the page writes has a handler, and every handler is used.
  const acts = new Set([...(html + js).matchAll(/data-act="([a-z-]+)"/g)].map((m) => m[1]));
  const block = js.slice(js.indexOf('const acts = {'), js.indexOf("document.addEventListener('click'"));
  const handled = new Set([...block.matchAll(/^ {4}(?:async )?'?([a-z-]+)'?\(/gm)].map((m) => m[1]));
  assert.strictEqual(acts.size, 23, [...acts].join());
  for (const a of acts) assert.ok(handled.has(a), `nothing handles data-act="${a}"`);
  for (const a of handled) assert.ok(acts.has(a), `a handler nothing calls: ${a}`);
  const forms = new Set([...js.matchAll(/data-form="([a-z]+)"/g)].map((m) => m[1]));
  assert.deepStrictEqual([...forms].sort(), ['details', 'goal', 'month', 'paste']);
  assert.ok(js.includes('const forms = { month: submitMonth, goal: submitGoal, paste: submitPaste, details: submitDetails };'));
  // Every action the page sends is one the door knows - and it sends them all.
  const core = read('public/pace-core.js');
  const sent = new Set([...js.matchAll(/\{ t: '([a-z]+)'/g)].map((m) => m[1]));
  assert.deepStrictEqual([...sent].sort(), ['details', 'goal', 'lastall', 'month', 'roll']);
  for (const t of sent) assert.ok(core.includes(`a.t === '${t}'`), `no rule for ${t}`);
  assert.strictEqual((core.match(/a\.t === '[a-z]+'/g) || []).length, sent.size, 'a rule the page never uses');
  const tabs = [...html.matchAll(/data-act="tab" data-tab="([a-z]+)"/g)].map((m) => m[1]);
  assert.deepStrictEqual(tabs, ['year', 'last', 'more', 'year', 'last', 'more']);
  assert.ok(js.includes("state.tab === 'last' ? lastPage(p) : state.tab === 'more' ? morePage(p) : yearPage(p)"));
  // The spreadsheet is made on the phone and handed to the browser: nothing is uploaded.
  assert.ok(js.includes("new Blob([text], { type: 'text/csv' })") && js.includes('Core.csv(state.doc, state.demo ? Demo.today(state.doc) : today())') && !/FormData|\.upload/.test(js));
  // The example is read by its own day, so it never shows months "not in yet".
  assert.ok(js.includes('Core.plan(state.doc, state.demo ? Demo.today(state.doc) : today())'));
  // Every class the page writes exists in the stylesheet.
  const css = read('public/app.css');
  const classes = new Set([...js.matchAll(/class="([a-z0-9 -]+)"/g)].flatMap((m) => m[1].split(' ')).filter(Boolean));
  assert.ok(classes.size >= 40, String(classes.size));
  for (const c of [...classes, 'low', 'ok', 'up', 'down', 'sheet', 'toast', 'tabbar', 'topnav', 'vh']) assert.ok(new RegExp(`\\.${c}[ .{:,\\[>+]`).test(css), `.${c} has no style`);
  assert.ok(js.includes("document.visibilityState === 'visible' && !sheetOpen() && state.tab !== 'more') refresh(true); }, 20000);"));
  const man = JSON.parse(read('public/manifest.webmanifest'));
  assert.deepStrictEqual([man.start_url, man.name], ['./', 'Pace']);
});

test('the copy and the switches: no model is called and none is claimed; the page says what is kept, that anyone with the link can change the numbers, and that it is a sum - not a forecast and not accounts; the memory switch is refused on Cloud Run; the notes carry no address or session link', () => {
  const pkg = JSON.parse(read('package.json'));
  assert.deepStrictEqual(Object.keys(pkg.dependencies).sort(), ['@google-cloud/firestore', '@simplewebauthn/server', 'express']);
  assert.ok(pkg.scripts.test.includes('REQUIRE_VERIFIED_FOR_FREE_AI=0') && pkg.scripts.test.includes('PACE_MEMORY=1'));
  const server = read('server.js');
  assert.ok(!/anthropic|claude|openai|messages\.create|FAKE_AI/i.test(server.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '')), 'the server has no model client');
  assert.ok(!/requireBudget|recordUsage/.test(server));
  const page = read('public/app.js') + read('public/index.html').replace(/<!-- lab:og[\s\S]*?\/lab:og -->/, '');
  assert.ok(page.includes('Free, no sign-in, no AI.') && page.includes('No email, no account, no AI, and nothing about who opened it.'));
  // It is arithmetic on what was typed: never a prediction, never advice, never accounts.
  assert.ok(!/\bAI-powered|smart suggestions|we use AI|powered by|guaranteed|\bpredict|\bwill reach|you will (hit|make|reach)|on track to|projected|forecasts? (your|the)|financial advice|audit|tax-ready|HMRC|\bIRS\b|profit/i.test(page), 'it does not promise what it cannot do');
  assert.ok(page.includes('a target and a pace, not a forecast and not your accounts'));
  assert.ok(page.includes('It is a sum, not a forecast.'));
  assert.ok(page.includes('It does not read your till or your bank, it is not your accounts, and “at this pace” is a sum from last year’s shape, not a promise about this one.'));
  assert.ok(page.includes('Anyone with it can see the numbers and change them'));
  assert.ok(page.includes('At this pace the year ends at about'));
  assert.ok(page.includes('deleted 500 days after they were last changed') && page.includes('Until you put it on a link, all of it stays on this phone.'));
  assert.ok(page.includes('Every month counts the same until all twelve months of'));
  assert.deepStrictEqual([C.LIMITS.keepDays, C.LIMITS.max, C.LIMITS.title, C.LIMITS.what], [500, 99999999, 60, 24]);
  assert.ok(server.includes("limit: '256kb'"));
  const store = read('lib/store.js');
  assert.ok(store.includes("if (MEMORY && process.env.K_SERVICE)") && store.includes("process.env.PACE_COLLECTION_PREFIX"));
  const md = read('CLAUDE.md');
  for (const need of ['No model', '500 days', 'X-Pace-Link', 'Not built, on purpose', 'business', 'New Year', 'Hike', 'Tally', 'largest remainder', '`split(total, weights)`', 'not a forecast', 'whole units']) assert.ok(md.includes(need), `CLAUDE.md does not mention ${need}`);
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
// The server stands on the morning of New Year's Day, 2027.
let tick = 0;
clock.now = () => NOW + (++tick);
const GONE = 'These numbers aren’t here any more. They may have been deleted, or the link was switched off.';
const H = 'X-Pace-Link';
const LIST = (over) => ({ title: 'Harbour Books', what: 'Sales', cur: '$', year: 2027, goal: 320000, last: months(LAST), act: { m01: 19100 }, ...(over || {}) });
/** A phone puts its year on a link; `open` is any phone that holds the link. */
async function share(over, c) {
  c = c || client();
  const r = await c('POST', '/api/lists', LIST(over));
  assert.strictEqual(r.status, 200, r.text);
  const sw = { id: r.data.id, key: r.data.key, g: r.data.g };
  sw.open = (phone) => {
    const p = phone || client();
    const h = { [H]: sw.key };
    return { c: p, get: (q) => p('GET', `/api/l/${sw.id}${q || ''}`, undefined, h), act: (action) => p('POST', `/api/l/${sw.id}/act`, { action }, h), del: () => p('DELETE', `/api/l/${sw.id}`, undefined, h) };
  };
  return sw;
}
const DOC_KEYS = ['act', 'createdAt', 'cur', 'goal', 'id', 'last', 'share', 'title', 'updatedAt', 'v', 'what', 'year'];


test('signed out: the page, its headers and the health check answer; nothing needs an account; an unknown API path is a JSON 404', async () => {
  const c = client();
  const page = await c('GET', '/');
  assert.strictEqual(page.status, 200);
  assert.ok(page.text.includes('<title>Pace - this year’s target, month by month</title>'));
  assert.strictEqual(page.headers.get('content-security-policy'), "script-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'self' https://strongtechnicalconsulting.com https://www.strongtechnicalconsulting.com");
  assert.strictEqual(page.headers.get('x-content-type-options'), 'nosniff');
  assert.strictEqual(page.headers.get('referrer-policy'), 'no-referrer');
  assert.strictEqual(page.headers.get('x-powered-by'), null);
  for (const f of ['app.js', 'app.css', 'pace-core.js', 'demo.js', 'verify-banner.js', 'icon.svg', 'manifest.webmanifest']) assert.strictEqual((await c('GET', `/${f}`)).status, 200, f);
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
  assert.strictEqual((await c('POST', '/api/lists', LIST(), { 'Sec-Fetch-Site': 'same-origin', Origin: base.replace(/\/pace$/, '') })).status, 200);
  const sw = await share();
  assert.strictEqual((await client()('DELETE', `/api/l/${sw.id}`, undefined, { [H]: sw.key, 'Sec-Fetch-Site': 'cross-site' })).status, 403);
  assert.strictEqual((await sw.open().get()).status, 200);
});

test('putting a year on a link: no account; the phone sends what it holds and is answered once with the id and key; what is stored is the checked year and nothing else that was posted; the largest there can be fits in one request', async () => {
  const c = client();
  const r = await c('POST', '/api/lists', { ...LIST(), share: 'A'.repeat(22), v: 50, id: 'mine', createdAt: 'x', owner: { name: 'x' }, notes: 'x' });
  assert.strictEqual(r.status, 200, r.text);
  assert.ok(C.isListId(r.data.id) && C.isKey(r.data.key) && r.data.key !== 'A'.repeat(22));
  assert.strictEqual(r.headers.get('cache-control'), 'no-store');
  assert.strictEqual(r.headers.get('x-robots-tag'), 'noindex, nofollow');
  assert.deepStrictEqual(Object.keys(r.data.g).sort(), VIEW_KEYS);
  const doc = await store.get('lists', r.data.id);
  assert.deepStrictEqual(Object.keys(doc).sort(), DOC_KEYS);
  assert.deepStrictEqual([doc.last, doc.act, doc.goal, doc.year, doc.v], [months(LAST), { m01: 19100 }, 320000, 2027, 1]);
  assert.strictEqual(r.set.length, 0, 'no cookie is set: the link is the only key');
  const e = await client()('POST', '/api/lists', { year: 2027 });
  assert.deepStrictEqual([e.status, e.data.g.title, e.data.g.what, e.data.g.goal, e.data.g.last, e.data.g.act], [200, 'My business', 'Sales', 0, {}, {}]);
  const demo = await client()('POST', '/api/lists', C.view(D.make('2027-01-01')));
  assert.deepStrictEqual([demo.status, demo.data.g.year, Object.keys(demo.data.g.act).length], [200, 2026, 8]);
  const full = months(M.map(() => 99999999));
  const max = await client()('POST', '/api/lists', { title: 'x'.repeat(60), what: 'y'.repeat(24), cur: '£', year: 2100, goal: 99999999 * 12, last: full, act: full });
  assert.deepStrictEqual([max.status, C.plan(max.data.g, '2100-06-01').ytd], [200, 1199999988]);
  const bad = await client()('POST', '/api/lists', LIST({ title: `mail me ${['x', 'example.com'].join(AT)}` }));
  assert.deepStrictEqual([bad.status, /email/.test(bad.data.error)], [400, true]);
  for (const over of [{ year: undefined }, { last: { m13: 1 } }, { act: { m01: 1.5 } }, { goal: -5 }]) assert.strictEqual((await client()('POST', '/api/lists', LIST(over))).status, 400, JSON.stringify(over));
  assert.strictEqual((await client()('POST', '/api/lists', {})).status, 400, 'a year is needed');
});

test('two phones, one year: the second opens the link and adds a month, the first sees it on the next read; "since" answers "same" when nothing moved; the goal, the details and the turn of the year reach both', async () => {
  const sw = await share();
  const a = sw.open(), b = sw.open();
  const first = await b.get();
  assert.deepStrictEqual([first.status, first.data.g.act, first.data.g.t, first.data.g.goal], [200, { m01: 19100 }, '1', 320000]);
  assert.deepStrictEqual((await b.get('?since=1')).data, { same: true, t: '1' });
  const feb = await b.act({ t: 'month', of: 'act', m: 'm02', amt: 17200 });
  assert.deepStrictEqual([feb.status, feb.data.g.act, feb.data.g.t], [200, { m01: 19100, m02: 17200 }, '2']);
  const seen = (await a.get('?since=1')).data.g;
  assert.deepStrictEqual([C.plan(seen, '2027-03-05').ytd, C.plan(seen, '2027-03-05').diff], [36300, -1392]);
  assert.strictEqual((await b.act({ t: 'month', of: 'act', m: 'm02', amt: 17200 })).data.g.t, '2', 'the same tap again changes nothing');
  assert.deepStrictEqual((await a.act({ t: 'month', of: 'act', m: 'm02', amt: null })).data.g.act, { m01: 19100 });
  assert.strictEqual((await a.act({ t: 'goal', amt: 327800 })).data.g.goal, 327800);
  assert.deepStrictEqual((await b.act({ t: 'lastall', amts: LAST.map((n) => n + 1) })).data.g.last.m12, 48501);
  const det = await a.act({ t: 'details', title: 'Ours', what: 'Covers', cur: '£', year: 2027 });
  assert.deepStrictEqual([det.data.g.title, det.data.g.what, det.data.g.cur], ['Ours', 'Covers', '£']);
  const roll = await b.act({ t: 'roll', from: 2027 });
  assert.deepStrictEqual([roll.status, roll.data.g.year, roll.data.g.goal, roll.data.g.act, roll.data.g.last], [200, 2028, 0, {}, { m01: 19100 }]);
  const again = await a.act({ t: 'roll', from: 2027 });
  assert.deepStrictEqual([again.status, again.data.g.year, again.data.g.t], [200, 2028, roll.data.g.t], 'the other phone tapping it too does not roll twice');
  assert.strictEqual((await a.act({ t: 'nope' })).status, 400);
  assert.strictEqual((await a.act(undefined)).status, 400);
});

test('many taps at once: twelve phones each add a different month at the same moment and all twelve are in; the same month sent twenty times is written once; two phones turning the year at once turn it once', async () => {
  const sw = await share({ act: {} });
  const taps = await Promise.all(M.map((m, i) => sw.open().act({ t: 'month', of: 'act', m, amt: 1000 + i })));
  assert.ok(taps.every((r) => r.status === 200), taps.map((r) => r.status).join());
  let g = (await sw.open().get()).data.g;
  assert.deepStrictEqual([Object.keys(g.act).length, C.plan(g, '2028-01-01').ytd, g.t], [12, 12066, '13']);
  const same = await Promise.all(Array.from({ length: 20 }, () => sw.open().act({ t: 'month', of: 'act', m: 'm01', amt: 5 })));
  assert.ok(same.every((r) => r.status === 200));
  g = (await sw.open().get()).data.g;
  assert.deepStrictEqual([g.act.m01, g.t], [5, '14'], 'one write for the twenty, not twenty');
  const rolls = await Promise.all(Array.from({ length: 6 }, () => sw.open().act({ t: 'roll', from: 2027 })));
  assert.ok(rolls.every((r) => r.status === 200));
  g = (await sw.open().get()).data.g;
  assert.deepStrictEqual([g.year, g.t, g.last.m01, g.act], [2028, '15', 5, {}]);
  // Without the queue the same adds lose months - the queue is what keeps them.
  const lid = G.newListId();
  await store.set('lists', lid, { act: {}, v: 1 });
  await Promise.all([1, 2, 3].map((i) => store._unsafeUpdate('lists', lid, (cur) => ({ ...cur, act: { ...cur.act, [M[i]]: 1 } }))));
  assert.ok(Object.keys((await store.get('lists', lid)).act).length < 3);
});


test('the same 404, word for word, for an id that never was, a malformed one, a wrong key, no key and numbers that were deleted - on every route', async () => {
  const sw = await share();
  const other = await share();
  const c = client();
  const tries = [
    ['GET', `/api/l/${G.newListId()}`, { [H]: sw.key }],
    ['GET', '/api/l/short', { [H]: sw.key }],
    ['GET', `/api/l/${sw.id}`, { [H]: other.key }],
    ['GET', `/api/l/${sw.id}`, {}],
    ['GET', `/api/l/${sw.id}`, { [H]: 'x' }],
    ['GET', `/api/l/${sw.id}?key=${sw.key}`, {}], // the key in the address opens nothing
    ['POST', `/api/l/${sw.id}/act`, { [H]: other.key }],
    ['DELETE', `/api/l/${sw.id}`, { [H]: other.key }],
    ['DELETE', `/api/l/${G.newListId()}`, { [H]: sw.key }],
  ];
  for (const [m, p, h] of tries) {
    const r = await c(m, p, m === 'POST' ? { action: { t: 'goal', amt: 5 } } : undefined, h);
    assert.deepStrictEqual([r.status, r.data], [404, { error: GONE, code: 'gone' }], `${m} ${p}`);
  }
  assert.deepStrictEqual([(await sw.open().get()).data.g.goal, (await sw.open().get()).data.g.t], [320000, '1'], 'nothing was changed by any of it');
  const a = sw.open(), b = sw.open();
  assert.deepStrictEqual((await a.del()).data, { ok: true });
  assert.deepStrictEqual((await b.get()).data, { error: GONE, code: 'gone' });
  assert.deepStrictEqual((await b.act({ t: 'goal', amt: 5 })).data, { error: GONE, code: 'gone' });
  assert.strictEqual(await store.get('lists', sw.id), null);
  assert.strictEqual((await other.open().get()).status, 200);
});

test('numbers on a link are deleted by the read that finds them 500 days after their last change, and a change starts the 500 days again', async () => {
  const sw = await share();
  const p = sw.open();
  const real = clock.now;
  try {
    clock.now = () => NOW + 499 * DAY;
    assert.strictEqual((await p.get()).status, 200);
    assert.strictEqual((await p.act({ t: 'details', title: 'Still here', what: 'Sales' })).status, 200);
    clock.now = () => NOW + 998 * DAY;
    assert.strictEqual((await p.get()).status, 200, 'kept: it changed on day 499');
    clock.now = () => NOW + 1000 * DAY;
    assert.deepStrictEqual((await p.get()).data, { error: GONE, code: 'gone' });
    assert.strictEqual(await store.get('lists', sw.id), null, 'and it is really gone');
  } finally { clock.now = real; }
});

test('the limiters: ten years on a link an hour from one address; thirty distinct wrong ids or keys and an address waits, even with the right one - while the same dead link asked for again and again is not guessing', async () => {
  const c = client('203.0.113.9');
  for (let i = 0; i < LIMITS.listsPerIp; i++) assert.strictEqual((await c('POST', '/api/lists', { year: 2027 })).status, 200);
  const over = await c('POST', '/api/lists', { year: 2027 });
  assert.deepStrictEqual([over.status, /10 sets of numbers put on a link/.test(over.data.error)], [429, true]);
  assert.strictEqual((await client('203.0.113.10')('POST', '/api/lists', { year: 2027 })).status, 200, 'another address is not held up');
  const sw = await share();
  const dead = G.newListId();
  const patient = client('203.0.113.20');
  for (let i = 0; i < 40; i++) assert.strictEqual((await patient('GET', `/api/l/${dead}`, undefined, { [H]: sw.key })).status, 404);
  assert.strictEqual((await patient('GET', `/api/l/${sw.id}`, undefined, { [H]: sw.key })).status, 200);
  const guesser = client('203.0.113.30');
  for (let i = 0; i < LIMITS.missesPerIp; i++) assert.strictEqual((await guesser('GET', `/api/l/${G.newListId()}`, undefined, { [H]: sw.key })).status, 404);
  const held = await guesser('GET', `/api/l/${sw.id}`, undefined, { [H]: sw.key });
  assert.deepStrictEqual([held.status, /Too many wrong links/.test(held.data.error)], [429, true]);
  const keys = client('203.0.113.40');
  for (let i = 0; i < LIMITS.missesPerIp; i++) assert.strictEqual((await keys('GET', `/api/l/${sw.id}`, undefined, { [H]: G.newKey() })).status, 404);
  assert.strictEqual((await keys('GET', `/api/l/${sw.id}`, undefined, { [H]: sw.key })).status, 429);
  assert.deepStrictEqual([LIMITS.writesPerIp, LIMITS.writesPerList], [600, 400]);
});

test('hostile input: a huge body is a 413, broken JSON a 400, markup and addresses never get in, months and fields that look like object keys do nothing, an amount that is not a whole number in range is refused, and nothing the server did not mean to say is said', async () => {
  const sw = await share();
  const p = sw.open();
  const big = await p.c('POST', `/api/l/${sw.id}/act`, JSON.stringify({ action: { t: 'details', title: 'x'.repeat(300000) } }), { [H]: sw.key });
  assert.deepStrictEqual([big.status, big.data.error], [413, 'That is too much to send at once.']);
  const broken = await p.c('POST', `/api/l/${sw.id}/act`, '{"action": ', { [H]: sw.key });
  assert.deepStrictEqual([broken.status, broken.data.error], [400, 'That request could not be read.']);
  for (const text of ['<script>alert(1)</script>', `me${AT}example.com`, 'http://x.example/y', PHONE, `${RLO}<b>`]) {
    for (const action of [{ t: 'details', title: text }, { t: 'details', title: 'x', what: text }, { t: 'details', title: 'x', cur: text }, { t: 'details', title: 'x', year: text }, { t: 'month', of: text, m: 'm01', amt: 1 }, { t: 'month', of: 'act', m: text, amt: 1 }, { t: 'month', of: 'act', m: 'm01', amt: text }, { t: 'goal', amt: text }, { t: 'lastall', amts: LAST.map(() => text) }, { t: 'roll', from: text }]) {
      const r = await p.act(action);
      assert.strictEqual(r.status, 400, `${action.t}: ${text}`);
      assert.ok(!r.text.includes('<script>'));
    }
  }
  for (const k of ['__proto__', 'constructor', 'last', 'title', 'm01.x', 'act.m01', '', null, 5, { a: 1 }, ['m01']]) {
    assert.strictEqual((await p.act({ t: 'month', of: 'act', m: k, amt: 1 })).status, 400);
    if (k !== 'last') assert.strictEqual((await p.act({ t: 'month', of: k, m: 'm01', amt: 1 })).status, 400);
    assert.strictEqual((await p.act({ t: 'month', of: 'act', m: k, amt: null })).status, 400);
  }
  for (const body of ['{"action":{"t":"month","of":"act","m":"m02","amt":1e-2}}', '{"action":{"t":"month","of":"act","m":"m02","amt":"100"}}', '{"action":{"t":"month","of":"act","m":"m02","amt":-100}}', '{"action":{"t":"month","of":"act","m":"m02","amt":1e9}}', '{"action":{"t":"month","of":"act","m":"m02","amt":[100]}}', '{"action":{"t":"goal","amt":1e12}}', '{"action":{"__proto__":{"t":"goal","amt":5}}}', '{"action":{"t":"lastall","amts":{"length":12}}}']) {
    assert.strictEqual((await p.c('POST', `/api/l/${sw.id}/act`, body, { [H]: sw.key })).status, 400, body);
  }
  const g = (await p.get()).data.g;
  assert.deepStrictEqual([g.last, g.act, g.title, g.what, g.cur, g.year, g.goal, g.t].map((x) => JSON.stringify(x)), [months(LAST), { m01: 19100 }, 'Harbour Books', 'Sales', '$', 2027, 320000, '1'].map((x) => JSON.stringify(x)));
  assert.strictEqual(({}).polluted, undefined);
  assert.strictEqual(({}).t, undefined);
  const real = store.transactKeys;
  store.transactKeys = async () => { throw new Error('secret detail at /srv/app'); };
  const quiet = console.error; console.error = () => {};
  try {
    const r = await p.act({ t: 'goal', amt: 5 });
    assert.deepStrictEqual([r.status, r.data], [500, { error: 'Could not save that.' }]);
  } finally { store.transactKeys = real; console.error = quiet; }
});


test('the shared account is mounted like every lab app’s - and nothing in Pace asks for it or spends from it', async () => {
  const c = client();
  const r = await c('POST', '/api/auth/register', { email: ['wren', 'example.com'].join(AT), password: 'a long enough password' });
  assert.strictEqual(r.status, 200, r.text);
  assert.strictEqual((await c('GET', '/api/auth/me')).data.signedIn, true);
  const sw = await share(undefined, c);
  assert.strictEqual((await c('GET', `/api/l/${sw.id}`)).status, 404, 'being signed in opens nothing');
  assert.strictEqual((await sw.open().get()).status, 200);
  assert.ok(identityStore);
});

test('what the store holds: years on a link and nothing else - a name, what is counted, a sign, the year, the goal, two sets of months and the link key; no address of any kind, no account id, no cookie', async () => {
  const c = client();
  await c('POST', '/api/auth/register', { email: ['ivo', 'example.com'].join(AT), password: 'a long enough password' });
  const sw = await share(undefined, c);
  await sw.open(c).act({ t: 'month', of: 'act', m: 'm02', amt: 17200, by: 'Ivo', uid: 'u1', note: 'n1' });
  const all = JSON.parse(store._dump());
  assert.deepStrictEqual(all.map((x) => x[0]), ['lists']);
  const dump = store._dump();
  assert.ok(!dump.includes('example.com') && !dump.includes(c.ip), 'no address of either kind');
  assert.ok(!/"by"|"uid"|"note"|"ip"|"ua"|"Ivo"/.test(dump));
  const doc = await store.get('lists', sw.id);
  assert.deepStrictEqual(Object.keys(doc).sort(), DOC_KEYS);
  assert.deepStrictEqual([doc.share, doc.v, doc.act], [sw.key, 2, { m01: 19100, m02: 17200 }]);
});


/* ---------------- run ---------------- */

(async () => {
  const hostApp = express();
  hostApp.set('trust proxy', 1);
  hostApp.disable('x-powered-by');
  hostApp.use('/pace', app);
  const server = http.createServer(hostApp).listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/pace`;
  let failed = 0;
  for (const t of tests) {
    try { await t.fn(); console.log(`  ok  ${t.name}`); } catch (err) { failed++; console.log(`  FAIL ${t.name}\n       ${err.stack.split('\n').slice(0, 8).join('\n       ')}`); }
  }
  server.close();
  console.log(`\n${tests.length - failed}/${tests.length} passed`);
  process.exit(failed ? 1 : 0);
})();
