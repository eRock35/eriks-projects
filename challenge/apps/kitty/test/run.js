// The rules first (text, ids and the link, money, an entry, the door, a
// count, undo, a new book, where the tin stands, the spreadsheet, the
// example), then the look, the page's promises and the copy, then end to
// end against the memory store:
//   KITTY_MEMORY=1 node test/run.js   (or `npm test`)
//
// The HTTP half drives the real Express app mounted under /kitty, the
// way the lab mounts it, so the parser, the headers and the limiters run
// as deployed. The server's clock is stood on one day (`clock.now`). Every
// name here is made up; phone numbers are built from pieces so no file
// carries one.

const assert = require('assert');
const fs = require('fs');
const http = require('http');
const path = require('path');
const express = require('express');

if (process.env.KITTY_MEMORY !== '1') {
  console.error('run with KITTY_MEMORY=1');
  process.exit(1);
}

const { app, store, identityStore, clock, LIMITS } = require('../server');
const C = require('../public/kitty-core');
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

const VIEW_KEYS = ['cur', 'ents', 'id', 'low', 't', 'title'];
const ENT_KEYS = ['amt', 'at', 'by', 'k', 'what'];

/* A book built by hand for the rules. */
const NOW = Date.parse('2026-12-28T10:00:00Z');
const MIN = 60000;
const EID = (n) => `e${String(n).padStart(8, '0')}`;
let seq = 0;
const ctx = () => ({ now: NOW + (++seq) * 1000 });
const blank = () => ({ title: 'Petty cash', v: 0, ents: {} });
const apply = (doc, action, at) => { const c = C.act(doc, action, at === undefined ? ctx() : { now: at }); return C.changed(c) ? C.patch(doc, c) : doc; };
const FLOAT = { k: 'in', amt: 10000, what: 'Float from the bank', by: 'Dana' };
const MILK = { k: 'out', amt: 640, what: 'Milk and coffee', by: 'Sam' };
const STAMPS = { k: 'out', amt: 1250, what: 'Stamps', by: 'Priya' };
/** A float, two spends, a count 2.50 short, one more spend: 71.10 in the tin. */
function tin() {
  let d = blank();
  [FLOAT, MILK, STAMPS, { k: 'count', amt: 7860, what: 'Counted twice', by: 'Dana' }, { k: 'out', amt: 750, what: 'Tape', by: 'Sam' }].forEach((ent, i) => { d = apply(d, { t: 'ent', id: EID(i + 1), ent }, NOW + i * 3600000); });
  return d;
}
const T_END = NOW + 4 * 3600000; // when tin()'s newest entry was made

test('text: what the money was for, a name or initials and the book’s name - cleaned to one line and a length; an email address, a link, a phone number and markup are refused with a reason, never quietly changed', () => {
  assert.strictEqual(C.tidy(`  Milk${ZW}   and coffee\n`), 'Milk and coffee');
  assert.strictEqual(C.tidy(`a${RLO}b`), 'a b');
  assert.strictEqual(C.tidy(5), '');
  assert.strictEqual(C.cleanTitle('  The   studio '), 'The studio');
  throwsWith(() => C.cleanTitle('x'.repeat(61)), 400, /60 characters/);
  for (const bad of ['<b>Milk</b>', `me${AT}example.com`, `me${FW_AT}example.com`, 'see www.example.com', 'https://x.example', 'shop.co', PHONE]) {
    throwsWith(() => C.cleanEnt({ ...MILK, what: bad }, 1), 400);
    throwsWith(() => C.cleanEnt({ ...MILK, by: bad }, 1), 400);
    throwsWith(() => C.cleanTitle(bad), 400);
  }
  throwsWith(() => C.cleanEnt({ ...MILK, what: 'x'.repeat(41) }, 1), 400, /40 characters/);
  throwsWith(() => C.cleanEnt({ ...MILK, by: 'x'.repeat(25) }, 1), 400, /24 characters/);
});

test('ids and the link: an entry’s id is safe as a key inside a document; the link is an id and a key and nothing else', () => {
  assert.ok(C.isEntId('e0000000a'));
  for (const bad of ['e0000000A', 'e000000', 'c00000001', '__proto__', 'constructor', 'e00000001.amt', '', null, 5, {}]) assert.ok(!C.isEntId(bad), String(bad));
  const id = G.newListId(), key = G.newKey();
  assert.ok(C.isListId(id) && C.isKey(key));
  assert.deepStrictEqual(C.parseLink(`${id}.${key}`), { id, key });
  for (const bad of ['', id, `${id}.`, `${id}.${key}x`, `${id}/${key}`, `${id}.${key}.x`, null]) assert.strictEqual(C.parseLink(bad), null);
});

test('money is whole hundredths: what is typed is read by its shape - a point or a comma, a sign in front - never as a fraction; only a count may be nothing at all', () => {
  assert.deepStrictEqual(['25', '25.5', '25,50', '$25.00', '£ 7', '€0.01', '10000', ' 12.30 ', 12.3].map(C.parseMoney), [2500, 2550, 2550, 2500, 700, 1, 1000000, 1230, 1230]);
  for (const bad of ['', '0', '0.00', '-5', '1.234', '10000.01', '100000', 'ten', '1e3', '1,000.00', '12.', '.5', '$', null, undefined, {}, NaN]) assert.strictEqual(C.parseMoney(bad), null, String(bad));
  assert.deepStrictEqual(['0', '0.0', '0,00', '$0', '85.5', '10000'].map(C.parseCount), [0, 0, 0, 0, 8550, 1000000]);
  for (const bad of ['', '-0', '00', '0.001', 'none', '-1', null]) assert.strictEqual(C.parseCount(bad), null, String(bad));
  assert.ok(C.isMoney(1) && C.isMoney(1000000) && !C.isMoney(0) && !C.isMoney(1000001) && !C.isMoney(12.5) && !C.isMoney('1200') && !C.isMoney([1200]) && !C.isMoney(NaN));
  assert.ok(C.isCount(0) && C.isCount(5) && !C.isCount(-1) && !C.isCount('0') && !C.isCount(null) && !C.isCount(0.5));
  assert.deepStrictEqual([C.showMoney(2550, '$'), C.showMoney(5, '£'), C.showMoney(123456, ''), C.showMoney(0, '€'), C.showMoney(1000000)], ['$25.50', '£0.05', '1,234.56', '€0.00', '10,000.00']);
  let t = 0; for (let i = 0; i < 10000; i++) t += C.parseMoney('0.10');
  assert.strictEqual(t, 100000);
  assert.ok(!/parseFloat|Number\(form/.test(read('public/app.js')), 'the page reads money by its shape');
  assert.deepStrictEqual([C.curOf({}), C.curOf({ cur: '£' }), C.curOf({ cur: '' }), C.curOf({ cur: 'BTC' }), C.lowOf({}), C.lowOf({ low: 2000 }), C.lowOf({ low: -5 }), C.lowOf({ low: '20' })], ['$', '£', '', '$', 0, 2000, 0, 0]);
});

test('an entry: money in, money out or a count; an amount and a name are always needed, a reason when money goes out; nothing else is kept', () => {
  assert.deepStrictEqual(C.cleanEnt({ ...MILK, receipt: 'x', at: 9, bal: 1 }, 7), { ...MILK, at: 7 });
  assert.deepStrictEqual(C.cleanEnt({ k: 'in', amt: 5000, by: 'D' }, 1), { k: 'in', amt: 5000, what: '', by: 'D', at: 1 });
  assert.deepStrictEqual(C.cleanEnt({ k: 'count', amt: 0, by: 'D' }, 1), { k: 'count', amt: 0, what: '', by: 'D', at: 1 });
  throwsWith(() => C.cleanEnt({ ...MILK, what: ' ' }, 1), 400, /What was it for/);
  throwsWith(() => C.cleanEnt({ ...MILK, by: '' }, 1), 400, /Who\?/);
  for (const k of ['spend', 'IN', '', null, 5, '__proto__']) throwsWith(() => C.cleanEnt({ ...MILK, k }, 1), 400, /In, out or a count/);
  for (const amt of [0, -1, 12.5, '640', 1000001, null, undefined, [640], NaN]) { throwsWith(() => C.cleanEnt({ ...MILK, amt }, 1), 400, /How much\?/); throwsWith(() => C.cleanEnt({ ...FLOAT, amt }, 1), 400, /How much\?/); }
  for (const amt of [-1, 12.5, '0', 1000001, null]) throwsWith(() => C.cleanEnt({ k: 'count', amt, by: 'D' }, 1), 400, /How much is in the tin/);
  throwsWith(() => C.cleanEnt(null, 1), 400);
  // What is stored is read back strictly.
  assert.deepStrictEqual(C.entsOf({ ents: { [EID(1)]: { ...FLOAT, at: 2 }, [EID(2)]: { ...MILK, by: '' }, [EID(3)]: { ...MILK, amt: '640' }, nope: MILK, [EID(4)]: null, [EID(5)]: { k: 'gone', amt: 5, by: 'x' }, [EID(6)]: { k: 'count', amt: 0, by: 'x', at: 1 } } }).map((e) => e.id), [EID(6), EID(1)]);
  assert.deepStrictEqual([C.entsOf({}), C.entsOf({ ents: [MILK] }), C.entsOf(null)], [[], [], []]);
});

test('one door: an entry goes in once, with the rules’ time and always after the one before it; money out is never more than the book says is in the tin - to the cent; 1,500 entries', () => {
  let d = blank();
  const c = C.act(d, { t: 'ent', id: EID(1), ent: { ...FLOAT, at: 1, bal: 9 } }, { now: 500 });
  assert.deepStrictEqual(c, { set: { [`ents.${EID(1)}`]: { ...FLOAT, at: 500 } }, del: [] });
  d = C.patch(d, c);
  assert.ok(!C.changed(C.act(d, { t: 'ent', id: EID(1), ent: MILK }, { now: 900 })), 'the same tap twice writes once');
  // A phone whose clock is behind still writes after the entry before it.
  assert.strictEqual(C.act(d, { t: 'ent', id: EID(2), ent: MILK }, { now: 100 }).set[`ents.${EID(2)}`].at, 501);
  throwsWith(() => C.act(d, { t: 'ent', id: EID(2), ent: { ...MILK, amt: 10001 } }, ctx()), 400, /Only \$100\.00 should be in the tin\. If there is more, count it first\./);
  d = apply(d, { t: 'ent', id: EID(2), ent: { ...MILK, amt: 10000 } });
  throwsWith(() => C.act(d, { t: 'ent', id: EID(3), ent: { ...MILK, amt: 1 } }, ctx()), 400, /the tin is empty/);
  throwsWith(() => C.act(blank(), { t: 'ent', id: EID(3), ent: MILK }, ctx()), 400, /the tin is empty/);
  assert.ok(C.changed(C.act(d, { t: 'ent', id: EID(3), ent: { k: 'count', amt: 0, by: 'D' } }, ctx())), 'an empty tin can be counted');
  throwsWith(() => C.act(d, { t: 'ent', id: 'nope', ent: FLOAT }, ctx()), 400);
  throwsWith(() => C.act(d, { t: 'nope' }, ctx()), 400, /not something this book can do/);
  throwsWith(() => C.act(d, null, ctx()), 400);
  const ents = {}; for (let i = 0; i < 1500; i++) ents[EID(i)] = { k: 'in', amt: 1, what: '', by: 'D', at: i + 1 };
  throwsWith(() => C.act({ ents }, { t: 'ent', id: EID(9999), ent: FLOAT }, ctx()), 400, /This book is full \(1500 entries\)/);
});

test('a count says what is in the tin: the difference from what the book expected is its own, forever, and the sums carry on from what was counted', () => {
  const rows = C.walk(C.entsOf(tin()));
  assert.deepStrictEqual(rows.map((r) => [r.k, r.before, r.bal, r.diff]), [['in', 0, 10000, 0], ['out', 10000, 9360, 0], ['out', 9360, 8110, 0], ['count', 8110, 7860, -250], ['out', 7860, 7110, 0]]);
  assert.strictEqual(C.balOf(C.entsOf(tin())), 7110);
  assert.deepStrictEqual([C.sayDiff(-250, '$'), C.sayDiff(100, '£'), C.sayDiff(0, '$')], ['$2.50 short', '£1.00 over', 'to the cent']);
  // More in the tin than the book said: over, and money can then come out of it.
  let d = apply(tin(), { t: 'ent', id: EID(6), ent: { k: 'count', amt: 8000, what: '', by: 'Dana' } }, T_END + 1000);
  assert.deepStrictEqual([C.plan(d, T_END + 2000).last.diff, C.plan(d, T_END + 2000).bal, C.plan(d, T_END + 2000).over, C.plan(d, T_END + 2000).short], [890, 8000, 890, 250]);
  assert.ok(C.changed(C.act(d, { t: 'ent', id: EID(7), ent: { ...MILK, amt: 8000 } }, { now: T_END + 3000 })));
  // A first entry can be a count: the book starts from what is there.
  d = apply(blank(), { t: 'ent', id: EID(1), ent: { k: 'count', amt: 4200, what: 'Opening count', by: 'D' } });
  assert.deepStrictEqual([C.plan(d, NOW + 1e6).bal, C.plan(d, NOW + 1e6).last.diff], [4200, 4200]);
  // A stored book that pays out more than it holds is read as an empty tin, never below nothing.
  assert.deepStrictEqual(C.walk([{ k: 'in', amt: 100 }, { k: 'out', amt: 500 }]).map((r) => r.bal), [100, 0]);
});

test('undo: only the newest entry, and only for 15 minutes - to the millisecond; after that it is part of the book', () => {
  const d = tin();
  const undo = C.act(d, { t: 'unent', id: EID(5) }, { now: T_END + 15 * MIN });
  assert.deepStrictEqual(undo, { set: {}, del: [`ents.${EID(5)}`] });
  throwsWith(() => C.act(d, { t: 'unent', id: EID(5) }, { now: T_END + 15 * MIN + 1 }), 400, /part of the book now\. Put it right with a new entry/);
  throwsWith(() => C.act(d, { t: 'unent', id: EID(4) }, { now: T_END + 1000 }), 400, /Only the newest entry can be undone/);
  throwsWith(() => C.act(d, { t: 'unent', id: EID(1) }, { now: T_END + 1000 }), 400, /Only the newest/);
  const back = C.patch(d, undo);
  assert.strictEqual(C.plan(back, T_END).bal, 7860);
  // With the newest gone, the one before it is the newest - but its 15 minutes ran out long ago.
  throwsWith(() => C.act(back, { t: 'unent', id: EID(4) }, { now: T_END + 1000 }), 400, /part of the book now/);
  assert.ok(!C.changed(C.act(d, { t: 'unent', id: EID(99) }, ctx())) && !C.changed(C.act(d, { t: 'unent', id: '__proto__' }, ctx())));
  const p = C.plan(d, T_END + 60000);
  assert.deepStrictEqual(p.rows.map((r) => r.undo), [true, false, false, false, false]);
  assert.ok(!C.plan(d, T_END + 15 * MIN + 1).rows.some((r) => r.undo));
});

test('a new book: every entry goes and what should be in the tin is brought forward as the first line; an empty tin brings nothing forward; the same tap twice does it once', () => {
  const d = tin();
  const c = C.act(d, { t: 'carry', id: EID(50), by: ' Dana ' }, { now: T_END + 5000 });
  assert.deepStrictEqual(c.set, { [`ents.${EID(50)}`]: { k: 'in', amt: 7110, what: 'Brought forward', by: 'Dana', at: T_END + 5000 } });
  assert.deepStrictEqual(c.del.sort(), [1, 2, 3, 4, 5].map((i) => `ents.${EID(i)}`));
  const next = C.patch(d, c);
  assert.deepStrictEqual([Object.keys(next.ents), C.plan(next, T_END + 6000).bal, C.plan(next, T_END + 6000).last], [[EID(50)], 7110, null]);
  assert.ok(!C.changed(C.act(next, { t: 'carry', id: EID(50), by: 'Dana' }, ctx())), 'sent twice, done once');
  assert.ok(!C.changed(C.act(blank(), { t: 'carry', id: EID(50), by: 'Dana' }, ctx())), 'nothing to clear');
  throwsWith(() => C.act(d, { t: 'carry', id: EID(50), by: '' }, ctx()), 400, /Who\?/);
  throwsWith(() => C.act(d, { t: 'carry', id: 'x', by: 'D' }, ctx()), 400);
  let empty = apply(tin(), { t: 'ent', id: EID(6), ent: { ...MILK, amt: 7110 } }, T_END + 1000);
  const e = C.act(empty, { t: 'carry', id: EID(51), by: 'D' }, { now: T_END + 2000 });
  assert.deepStrictEqual([e.set, e.del.length], [{}, 6]);
});

test('the details: the book’s name, one of four money signs and a low mark; the same again writes nothing', () => {
  let d = blank();
  assert.deepStrictEqual(C.act(d, { t: 'details', title: ' The studio ', cur: '£', low: 2000 }, ctx()), { set: { title: 'The studio', cur: '£', low: 2000 }, del: [] });
  d = apply(d, { t: 'details', title: 'The studio', cur: '£', low: 2000 });
  assert.ok(!C.changed(C.act(d, { t: 'details', title: 'The studio', cur: '£', low: 2000 }, ctx())));
  assert.ok(!C.changed(C.act(d, { t: 'details', title: 'The studio' }, ctx())), 'nothing else named: nothing else moves');
  assert.deepStrictEqual(C.act(d, { t: 'details', title: '', cur: '', low: 0 }, ctx()).set, { title: 'Petty cash', cur: '', low: 0 });
  for (const cur of ['USD', '¥', 5, null, '<']) throwsWith(() => C.act(d, { t: 'details', title: 'x', cur }, ctx()), 400, /Pick one of the signs/);
  for (const low of [-1, 1.5, '20', null, 1000001, [5]]) throwsWith(() => C.act(d, { t: 'details', title: 'x', low }, ctx()), 400, /low mark/);
  throwsWith(() => C.act(d, { t: 'details', title: '<b>' }, ctx()), 400);
});

test('where the tin stands, worked out on every read and never stored: what should be in it, the last count, what has moved since, what counts have found short or over, and the low mark', () => {
  const d = tin();
  const p = C.plan(d, T_END + 60000);
  assert.deepStrictEqual([p.count, p.bal, p.totalIn, p.totalOut, p.short, p.over, p.full, p.cur, p.low, p.isLow], [5, 7110, 10000, 2640, 250, 0, false, '$', 0, false]);
  assert.deepStrictEqual(p.last, { at: NOW + 3 * 3600000, amt: 7860, diff: -250, by: 'Dana' });
  assert.deepStrictEqual(p.since, { n: 1, ins: 0, outs: 1, inAmt: 0, outAmt: 750 });
  assert.deepStrictEqual(p.rows.map((r) => [r.id, r.bal]), [[EID(5), 7110], [EID(4), 7860], [EID(3), 8110], [EID(2), 9360], [EID(1), 10000]], 'newest first, each with what was in the tin after it');
  assert.deepStrictEqual([C.plan({ ...d, low: 7110 }, T_END).isLow, C.plan({ ...d, low: 7111 }, T_END).isLow, C.plan({ low: 5000, ents: {} }, T_END).isLow], [false, true, false], 'under the mark, not at it; an empty book is not "low"');
  const none = C.plan(blank(), NOW);
  assert.deepStrictEqual([none.rows, none.bal, none.last, none.since], [[], 0, null, { n: 0, ins: 0, outs: 0, inAmt: 0, outAmt: 0 }]);
  assert.ok(!/"bal"|"diff"|"before"|"undo"/.test(JSON.stringify(d)), 'nothing derived is in the document');
});

test('the spreadsheet: oldest first, a column each for in, out and counted, the difference and the running balance; a cell that would start a formula is made safe, and one with a comma or a quote is quoted', () => {
  const stamp = (at) => [`day${(at - NOW) / 3600000}`, '10:00'];
  const text = C.csv(tin(), T_END, stamp);
  const lines = text.split('\r\n');
  assert.strictEqual(lines[0], 'Date,Time,Type,In,Out,Counted,Difference,Balance,What for,Who');
  assert.deepStrictEqual(lines.slice(1, 6), [
    'day0,10:00,In,100.00,,,,100.00,Float from the bank,Dana',
    'day1,10:00,Out,,6.40,,,93.60,Milk and coffee,Sam',
    'day2,10:00,Out,,12.50,,,81.10,Stamps,Priya',
    'day3,10:00,Count,,,78.60,-2.50,78.60,Counted twice,Dana',
    'day4,10:00,Out,,7.50,,,71.10,Tape,Sam',
  ]);
  assert.ok(text.endsWith('\r\n') && lines.length === 7);
  assert.deepStrictEqual(['=SUM(A1)', '+1', '-1', `${AT}x`, 'a,b', 'say "hi"', 'plain', '', null].map(C.cell), ["'=SUM(A1)", "'+1", "'-1", `'${AT}x`, '"a,b"', '"say ""hi"""', 'plain', '', '']);
  let d = apply(blank(), { t: 'ent', id: EID(1), ent: { k: 'in', amt: 123456, what: '=HYPERLINK("x")', by: '-Dana, the boss' } });
  d = apply(d, { t: 'ent', id: EID(2), ent: { k: 'count', amt: 123556, what: '', by: 'D' } });
  const odd = C.csv(d, NOW + 1e6, () => ['d', 't']).split('\r\n');
  assert.strictEqual(odd[1], 'd,t,In,1234.56,,,,1234.56,"\'=HYPERLINK(""x"")","\'-Dana, the boss"');
  assert.strictEqual(odd[2], 'd,t,Count,,,1235.56,1.00,1235.56,,D', 'money is a plain number: no sign, no thousands comma');
  assert.strictEqual(C.csv(blank(), NOW, stamp), 'Date,Time,Type,In,Out,Counted,Difference,Balance,What for,Who\r\n');
});

test('what the page is sent: the book and its version - never the link key; a book on a link is kept 400 days after its last change', () => {
  const v = C.view({ ...tin(), id: G.newListId(), share: G.newKey(), v: 7, createdAt: 'x', updatedAt: 'y' });
  assert.deepStrictEqual(Object.keys(v).sort(), VIEW_KEYS);
  assert.strictEqual(v.t, '7');
  assert.ok(!JSON.stringify(v).includes('share'));
  assert.deepStrictEqual(Object.keys(v.ents[EID(1)]).sort(), ENT_KEYS);
  assert.deepStrictEqual([C.view({ title: 5, ents: 'x', v: 'x' }).title, C.view({}).t, C.view({}).cur, C.view({}).low, C.view({}).ents], ['Petty cash', '0', '$', 0, {}]);
  assert.ok(!C.expired({ updatedAt: new Date(NOW - 400 * DAY).toISOString() }, NOW));
  assert.ok(C.expired({ updatedAt: new Date(NOW - 400 * DAY - 1).toISOString() }, NOW));
  assert.ok(C.expired({}, NOW) && C.expired({ updatedAt: 'never' }, NOW));
});

test('putting a book a phone already holds on a link: its name, sign, low mark and entries are cleaned on the way in; an entry keeps its own time and cannot be from tomorrow; a book that pays out more than it holds is refused; nothing else posted is read', () => {
  const held = C.view(tin());
  const d = C.cleanList({ ...held, low: 2000, share: 'x', v: 9, id: 'mine', owner: 'me' }, T_END);
  assert.deepStrictEqual(Object.keys(d).sort(), ['cur', 'ents', 'low', 'title']);
  assert.deepStrictEqual([Object.keys(d.ents).length, d.ents[EID(4)].at, d.cur, d.low], [5, NOW + 3 * 3600000, '$', 2000]);
  assert.deepStrictEqual(C.cleanList({}, NOW), { title: 'Petty cash', cur: '$', low: 0, ents: {} });
  const one = (ent) => ({ ents: { [EID(1)]: ent } });
  throwsWith(() => C.cleanList({ ents: { nope: { ...FLOAT, at: NOW } } }, NOW), 400);
  throwsWith(() => C.cleanList(one({ ...FLOAT, at: NOW, what: '<b>' }), NOW), 400);
  throwsWith(() => C.cleanList(one(FLOAT), NOW), 400, /could not be read/);
  throwsWith(() => C.cleanList(one({ ...FLOAT, at: NOW + DAY + 1 }), NOW), 400, /could not be read/);
  assert.ok(C.cleanList(one({ ...FLOAT, at: NOW + DAY }), NOW));
  for (const at of [0, -5, 'soon', null, Infinity]) throwsWith(() => C.cleanList(one({ ...FLOAT, at }), NOW), 400);
  throwsWith(() => C.cleanList({ cur: 'BTC' }, NOW), 400);
  throwsWith(() => C.cleanList({ low: -1 }, NOW), 400);
  throwsWith(() => C.cleanList({ title: `x${AT}y.example` }, NOW), 400);
  throwsWith(() => C.cleanList(one({ ...MILK, at: NOW }), NOW), 400, /could not be read/);
  throwsWith(() => C.cleanList({ ents: { [EID(1)]: { ...FLOAT, at: 2 }, [EID(2)]: { ...MILK, amt: 10001, at: 3 } } }, NOW), 400);
  throwsWith(() => C.cleanList({ ents: { [EID(1)]: { ...FLOAT, at: 3 }, [EID(2)]: { ...MILK, at: 2 } } }, NOW), 400, /could not be read/);
  throwsWith(() => C.cleanList({ ents: Object.fromEntries(Array.from({ length: 1501 }, (_, i) => [EID(i), { ...FLOAT, at: i + 1 }])) }, NOW), 400, /1500 entries/);
});

test('no clock and no dice in the rules: "now" and every id are handed in', () => {
  const src = read('public/kitty-core.js').replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.ok(!/Date\.now|Math\.random|new Date\(|Date\.UTC|crypto|performance\.now/.test(src));
  const l = tin();
  assert.deepStrictEqual(C.plan(l, T_END), C.plan(l, T_END));
});

test('the example: built by the same rules with no dice, every name clean; a float, six spends, a count 2.50 short and a tin under its low mark - so there is something to see', () => {
  const d = D.make(NOW);
  assert.deepStrictEqual(D.make(NOW), d);
  assert.deepStrictEqual(C.cleanList(C.view(d), NOW), { title: 'Tidewater Studio', cur: '$', low: 2000, ents: d.ents });
  const p = C.plan(d, NOW);
  assert.deepStrictEqual([p.count, p.bal, p.isLow, p.totalIn, p.totalOut, p.short, p.last.diff, p.since], [8, 1611, true, 10000, 8139, 250, -250, { n: 3, ins: 0, outs: 3, inAmt: 0, outAmt: 3850 }]);
  assert.ok(!p.rows.some((r) => r.undo), 'nothing in the example is new enough to undo');
  assert.ok(!/Math\.random|Date\.now/.test(read('public/demo.js')));
});

test('every text colour holds 4.5:1 on its surface in both themes; the lab card’s two colours hold white text, stand 20+ in CIE Lab from the cards that demand it and are the farthest left from every other card (11.6+) and its emoji is on no other card - drop #106 on 2026-12-28; 44px targets; motion only when asked for; no gradients', () => {
  const css = read('public/app.css');
  const tokens = (block) => Object.fromEntries([...block.matchAll(/--([a-z0-9-]+):\s*(#[0-9a-f]{6})/gi)].map((m) => [m[1], m[2].toLowerCase()]));
  const light = tokens(css.slice(css.indexOf(':root {'), css.indexOf('@media (prefers-color-scheme: dark)')));
  const darkBlock = css.slice(css.indexOf(':root[data-theme="dark"]'));
  const dark = tokens(darkBlock.slice(0, darkBlock.indexOf('}')));
  assert.deepStrictEqual(tokens(css.slice(css.indexOf('@media (prefers-color-scheme: dark)'), css.indexOf(':root[data-theme="dark"]'))), dark, 'both dark blocks agree');
  assert.deepStrictEqual([light.bg, dark.bg, light.accent, dark.accent], ['#ffffff', '#000000', '#2e1e3e', '#d9c8ec']);
  for (const [name, t] of [['light', light], ['dark', dark]]) {
    const ok = (fg, bg, min) => assert.ok(ratio(t[fg], t[bg]) >= (min || 4.5), `${name} ${fg} on ${bg}: ${ratio(t[fg], t[bg]).toFixed(2)}`);
    for (const fg of ['text', 'muted', 'link']) for (const bg of ['bg', 'card2', 'sheet']) ok(fg, bg);
    ok('accent-ink', 'accent'); ok('link', 'accent-bg'); ok('text', 'accent-bg'); ok('bg', 'text'); ok('accent', 'bg'); ok('accent', 'sheet');
    for (const k of ['good', 'warn', 'bad']) { ok(k, `${k}-bg`); ok(k, 'bg'); ok(k, 'sheet'); }
    ok('brand', 'bg', 3); ok('line2', 'bg', 1.3);
  }
  const LAB = require('../../../lab');
  const lab = LAB.get('kitty');
  assert.ok(lab, 'Kitty is in lab.js');
  assert.deepStrictEqual([lab.dropped, lab.status, lab.onAsk, LAB.APPS.indexOf(lab) + 1], ['2026-12-28', 'testing', undefined, 106]);
  assert.deepStrictEqual([lab.color, lab.color2, light.brand], ['#2e1e3e', '#da3c26', '#2e1e3e']);
  assert.ok(ratio('#ffffff', lab.color) >= 4.5 && ratio('#ffffff', lab.color2) >= 4.5, 'the lab card colours hold white text');
  // 20+ from each card whose own test demands 20 of every other card, and
  // 11.6+ from every other card that existed when Kitty dropped: these
  // are the farthest there were. A later card answers for its own distance.
  const STRICT = ['snug', 'ladle', 'spotted', 'reset', 'trek', 'stars', 'punch', 'arrivals', 'baste', 'doorbuster'];
  const mineAt = LAB.APPS.indexOf(lab);
  const VS = String.fromCharCode(0xFE0F);
  LAB.APPS.forEach((a, i) => {
    if (a.slug === 'kitty') return;
    assert.notStrictEqual(a.emoji.split(VS).join(''), lab.emoji.split(VS).join(''), `${a.slug} has the same emoji`);
    if (i > mineAt) return;
    const min = STRICT.includes(a.slug) ? 20 : 11.6;
    for (const c of [a.color, a.color2]) for (const mine of [lab.color, lab.color2]) assert.ok(labDist(mine, c) >= min, `${mine} is ${labDist(mine, c).toFixed(1)} from ${a.slug}'s ${c}`);
  });
  // What the comment in lab.js says was measured.
  assert.ok([LAB.get('cutoff').color, LAB.get('cutoff').color2].some((c) => labDist(lab.color, c).toFixed(2) === '11.61'));
  assert.ok([LAB.get('rep').color, LAB.get('rep').color2].some((c) => labDist(lab.color2, c).toFixed(2) === '11.74'));
  assert.deepStrictEqual([ratio('#ffffff', lab.color).toFixed(2), ratio('#ffffff', lab.color2).toFixed(2)], ['15.31', '4.51']);
  assert.strictEqual(lab.features.length, 4);
  assert.ok(read('public/icon.svg').includes(lab.color));
  // Targets.
  assert.match(css, /\.btn \{[^}]*min-height: 48px/); assert.match(css, /\.btn\.small \{[^}]*min-height: 44px/);
  assert.match(css, /\.tabbar button \{[^}]*min-height: 48px/); assert.match(css, /\.input \{[^}]*min-height: 48px/);
  assert.match(css, /\.link-btn \{[^}]*min-height: 44px/); assert.match(css, /\.gbtn \{[^}]*min-height: 44px/);
  assert.match(css, /\.item \{[^}]*min-height: 56px/); assert.match(css, /\.check \{[^}]*min-height: 48px/);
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
  for (const f of ['public/app.css', 'public/app.js', 'public/index.html', 'public/kitty-core.js', 'public/demo.js', 'public/manifest.webmanifest', 'public/icon.svg', 'server.js', 'lib/lists.js', 'lib/store.js', 'package.json']) assert.ok(!/unspent|platter|\bgift\b|424866|c6cdea|ae48d0|runs out|\buncard\b/i.test(read(f)), `${f} still talks about the app it was built from`);
});

test('the page’s promises: no inline script, handler or style attribute anywhere; every script and style is this app’s own and relative; the verify banner is wired; the link’s key travels in a header and leaves the address bar; every name is escaped; every button the page draws has a handler, every form a reader, and every action it sends has a rule', () => {
  const html = read('public/index.html');
  assert.ok(!/<script(?![^>]*\bsrc=)/i.test(html), 'an inline script');
  assert.ok(!/\son[a-z]+\s*=/i.test(html) && !/\sstyle\s*=/i.test(html) && !/<style/i.test(html));
  const srcs = [...html.matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]);
  assert.deepStrictEqual(srcs, ['kitty-core.js', 'demo.js', 'verify-banner.js', 'app.js']);
  assert.ok(html.includes('<script src="verify-banner.js" data-mount="api/auth" defer></script>'));
  for (const m of html.replace(/<!-- lab:og[\s\S]*?\/lab:og -->/, '').matchAll(/(?:href|src)="([^"]+)"/g)) assert.ok(!/^(https?:)?\/\//.test(m[1]) && !m[1].startsWith('/'), `${m[1]} is not relative`);
  for (const f of [...srcs, 'app.css', 'icon.svg', 'manifest.webmanifest']) assert.ok(fs.existsSync(path.join(ROOT, 'public', f)), `${f} does not exist`);
  assert.ok(html.includes('<title>Kitty - the petty cash book</title>'));
  const js = read('public/app.js');
  assert.ok(!/style\s*=|\.style\.|setAttribute\('style|\son[a-z]+=|<script/i.test(js), 'the page writes a style or a handler');
  assert.ok(!/geolocation|getUserMedia|Notification|navigator\.contacts|eval\(|new Function|MediaRecorder|document\.cookie/.test(js));
  assert.ok(js.includes("const BASE = location.pathname.replace(/[^/]*$/, '');") && js.includes('fetch(BASE + url'));
  assert.ok(!/fetch\(['"]\//.test(js), 'a URL that is not relative to BASE');
  assert.ok(js.includes("headers['X-Kitty-Link'] = state.share.key"));
  assert.ok(js.indexOf("history.replaceState(null, '', location.pathname + location.search);") < js.indexOf('await takeLink(link);'));
  assert.ok(!/api\/l\/[^`'"]*\.key/.test(js), 'the key is never put in a URL the server sees');
  // Everything drawn from the book is escaped.
  for (const raw of ['${r.what}', '${r.what ||', '${r.by}', '${p.last.by}', '>${state.doc.title}<', '"${state.doc.title}"', '${myName()}"', '${dayWords(', '>${clock(']) assert.ok(!js.includes(raw), `${raw} is drawn unescaped`);
  // An answer that arrives after the page moved on (the example opened) is dropped.
  assert.strictEqual((js.match(/if \(state\.share !== sh\) return/g) || []).length, 4);
  // Every data-act the page writes has a handler, and every handler is used.
  const acts = new Set([...(html + js).matchAll(/data-act="([a-z-]+)"/g)].map((m) => m[1]));
  const block = js.slice(js.indexOf('const acts = {'), js.indexOf("document.addEventListener('click'"));
  const handled = new Set([...block.matchAll(/^ {4}(?:async )?'?([a-z-]+)'?\(/gm)].map((m) => m[1]));
  assert.strictEqual(acts.size, 18, [...acts].join());
  for (const a of acts) assert.ok(handled.has(a), `nothing handles data-act="${a}"`);
  for (const a of handled) assert.ok(acts.has(a), `a handler nothing calls: ${a}`);
  const forms = new Set([...js.matchAll(/data-form="([a-z]+)"/g)].map((m) => m[1]));
  assert.deepStrictEqual([...forms].sort(), ['carry', 'details', 'ent']);
  assert.ok(js.includes('const forms = { ent: submitEnt, carry: submitCarry, details: submitDetails };'));
  // Every action the page sends is one the door knows - and it sends them all.
  const core = read('public/kitty-core.js');
  const sent = new Set([...js.matchAll(/\{ t: '([a-z]+)'/g)].map((m) => m[1]));
  assert.deepStrictEqual([...sent].sort(), ['carry', 'details', 'ent', 'unent']);
  for (const t of sent) assert.ok(core.includes(`a.t === '${t}'`), `no rule for ${t}`);
  assert.strictEqual((core.match(/a\.t === '[a-z]+'/g) || []).length, sent.size, 'a rule the page never uses');
  const tabs = [...html.matchAll(/data-act="tab" data-tab="([a-z]+)"/g)].map((m) => m[1]);
  assert.deepStrictEqual(tabs, ['tin', 'book', 'more', 'tin', 'book', 'more']);
  assert.ok(js.includes("state.tab === 'book' ? bookPage(p) : state.tab === 'more' ? morePage(p) : tinPage(p)"));
  // The spreadsheet is made on the phone and handed to the browser: nothing is uploaded.
  assert.ok(js.includes("new Blob([text], { type: 'text/csv' })") && js.includes('Core.csv(state.doc, Date.now(), stamp)') && !/FormData|\.upload/.test(js));
  // The page never sends a time with an entry: the rules give it one.
  assert.ok(!/ent: \{[^}]*\bat\b/.test(js));
  // Every class the page writes exists in the stylesheet.
  const css = read('public/app.css');
  const classes = new Set([...js.matchAll(/class="([a-z0-9 -]+)"/g)].flatMap((m) => m[1].split(' ')).filter(Boolean));
  assert.ok(classes.size >= 40, String(classes.size));
  for (const c of [...classes, 'low', 'in', 'sheet', 'toast', 'tabbar', 'topnav', 'vh']) assert.ok(new RegExp(`\\.${c}[ .{:,\\[>+]`).test(css), `.${c} has no style`);
  assert.ok(js.includes("document.visibilityState === 'visible' && !sheetOpen() && state.tab !== 'more') refresh(true); }, 20000);"));
  const man = JSON.parse(read('public/manifest.webmanifest'));
  assert.deepStrictEqual([man.start_url, man.name], ['./', 'Kitty']);
});

test('the copy and the switches: no model is called and none is claimed; the page says what is kept, that anyone with the link can write in the book, that an entry sets after 15 minutes, and that it is a cash book and not accounts; the memory switch is refused on Cloud Run; the notes carry no address or session link', () => {
  const pkg = JSON.parse(read('package.json'));
  assert.deepStrictEqual(Object.keys(pkg.dependencies).sort(), ['@google-cloud/firestore', '@simplewebauthn/server', 'express']);
  assert.ok(pkg.scripts.test.includes('REQUIRE_VERIFIED_FOR_FREE_AI=0') && pkg.scripts.test.includes('KITTY_MEMORY=1'));
  const server = read('server.js');
  assert.ok(!/anthropic|claude|openai|messages\.create|FAKE_AI/i.test(server.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '')), 'the server has no model client');
  assert.ok(!/requireBudget|recordUsage/.test(server));
  const page = read('public/app.js') + read('public/index.html');
  assert.ok(page.includes('Free, no sign-in, no AI.') && page.includes('No email, no account, no AI, and nothing about who opened it.'));
  // It is a record of what was typed: never accounts, never an audit, never proof of who.
  assert.ok(!/\bAI-powered|smart suggestions|we use AI|powered by|guaranteed|audit-proof|tamper-proof|compliant|HMRC|\bIRS\b|tax-ready|fraud|theft|stolen/i.test(page), 'it does not promise what it cannot do');
  assert.ok(page.includes('It is a cash book, not accounts software'));
  assert.ok(page.includes('It does not hold receipts, work out tax or post to your accounts, and it cannot tell who typed a name.'));
  assert.ok(page.includes('How long you must keep cash records is for you and your accountant'));
  assert.ok(page.includes('Anyone with it can read the book and write in it'));
  assert.ok(page.includes('An entry can be undone for 15 minutes, while it is the newest.'));
  assert.ok(page.includes('deleted 400 days after it was last changed') && page.includes('Until you put it on a link, all of it stays on this phone.'));
  assert.deepStrictEqual([C.LIMITS.keepDays, C.LIMITS.undoMins, C.LIMITS.ents], [400, 15, 1500]);
  assert.ok(server.includes("limit: '256kb'"));
  const store = read('lib/store.js');
  assert.ok(store.includes("if (MEMORY && process.env.K_SERVICE)") && store.includes("process.env.KITTY_COLLECTION_PREFIX"));
  const md = read('CLAUDE.md');
  for (const need of ['No model', '400 days', 'X-Kitty-Link', 'Not built, on purpose', 'business', '15 minutes', 'Tally', 'Tipout', 'hundredths', '`walk`', 'not accounts']) assert.ok(md.includes(need), `CLAUDE.md does not mention ${need}`);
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
// The server stands on the morning of Monday, December 28, 2026.
let tick = 0;
clock.now = () => NOW + (++tick);
const GONE = 'This book isn’t here any more. It may have been deleted, or the link was switched off.';
const H = 'X-Kitty-Link';
const LIST = (over) => ({ title: 'Studio tin', cur: '$', low: 2000, ents: { [EID(1)]: { ...FLOAT, at: NOW - 2 * DAY }, [EID(2)]: { ...MILK, at: NOW - DAY } }, ...(over || {}) });
/** A phone puts its book on a link; `open` is any phone that holds the link. */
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
const DOC_KEYS = ['createdAt', 'cur', 'ents', 'id', 'low', 'share', 'title', 'updatedAt', 'v'];

test('signed out: the page, its headers and the health check answer; nothing needs an account; an unknown API path is a JSON 404', async () => {
  const c = client();
  const page = await c('GET', '/');
  assert.strictEqual(page.status, 200);
  assert.ok(page.text.includes('<title>Kitty - the petty cash book</title>'));
  assert.strictEqual(page.headers.get('content-security-policy'), "script-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'self' https://strongtechnicalconsulting.com https://www.strongtechnicalconsulting.com");
  assert.strictEqual(page.headers.get('x-content-type-options'), 'nosniff');
  assert.strictEqual(page.headers.get('referrer-policy'), 'no-referrer');
  assert.strictEqual(page.headers.get('x-powered-by'), null);
  for (const f of ['app.js', 'app.css', 'kitty-core.js', 'demo.js', 'verify-banner.js', 'icon.svg', 'manifest.webmanifest']) assert.strictEqual((await c('GET', `/${f}`)).status, 200, f);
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
  assert.strictEqual((await c('POST', '/api/lists', LIST(), { 'Sec-Fetch-Site': 'same-origin', Origin: base.replace(/\/kitty$/, '') })).status, 200);
  const sw = await share();
  assert.strictEqual((await client()('DELETE', `/api/l/${sw.id}`, undefined, { [H]: sw.key, 'Sec-Fetch-Site': 'cross-site' })).status, 403);
  assert.strictEqual((await sw.open().get()).status, 200);
});

test('putting a book on a link: no account; the phone sends what it holds and is answered once with the id and key; what is stored is the cleaned book and nothing else that was posted; a full one fits in one request', async () => {
  const c = client();
  const r = await c('POST', '/api/lists', { ...LIST(), share: 'A'.repeat(22), v: 50, id: 'mine', createdAt: 'x', owner: { name: 'x' }, ents: { [EID(1)]: { ...FLOAT, at: NOW - 2 * DAY, receipt: 'x', bal: 5 } } });
  assert.strictEqual(r.status, 200, r.text);
  assert.ok(C.isListId(r.data.id) && C.isKey(r.data.key) && r.data.key !== 'A'.repeat(22));
  assert.strictEqual(r.headers.get('cache-control'), 'no-store');
  assert.strictEqual(r.headers.get('x-robots-tag'), 'noindex, nofollow');
  assert.deepStrictEqual(Object.keys(r.data.g).sort(), VIEW_KEYS);
  const doc = await store.get('lists', r.data.id);
  assert.deepStrictEqual(Object.keys(doc).sort(), DOC_KEYS);
  assert.deepStrictEqual(Object.keys(doc.ents[EID(1)]).sort(), ENT_KEYS);
  assert.strictEqual(doc.ents[EID(1)].at, NOW - 2 * DAY, 'an entry made before the link keeps its own time');
  assert.strictEqual(r.set.length, 0, 'no cookie is set: the link is the only key');
  const e = await client()('POST', '/api/lists', {});
  assert.deepStrictEqual([e.status, e.data.g.title, Object.keys(e.data.g.ents).length, e.data.g.cur, e.data.g.low], [200, 'Petty cash', 0, '$', 0]);
  const demo = await client()('POST', '/api/lists', C.view(D.make(NOW)));
  assert.deepStrictEqual([demo.status, Object.keys(demo.data.g.ents).length, demo.data.g.low], [200, 8, 2000]);
  const ents = {}; for (let i = 0; i < 1500; i++) ents[EID(i)] = { k: i % 2 ? 'out' : 'in', amt: 999999, what: 'What it was for, in all of forty letters', by: 'A twenty-four char name.', at: NOW - 1500000 + i };
  const max = await client()('POST', '/api/lists', { title: 'x'.repeat(60), cur: '£', low: 1000000, ents });
  assert.deepStrictEqual([max.status, Object.keys(max.data.g.ents).length], [200, 1500]);
  const bad = await client()('POST', '/api/lists', LIST({ title: `mail me ${['x', 'example.com'].join(AT)}` }));
  assert.deepStrictEqual([bad.status, /email/.test(bad.data.error)], [400, true]);
  assert.strictEqual((await client()('POST', '/api/lists', LIST({ ents: { [EID(1)]: FLOAT } }))).status, 400, 'an entry with no time');
  assert.strictEqual((await client()('POST', '/api/lists', LIST({ ents: { [EID(1)]: { ...MILK, at: NOW - DAY } } }))).status, 400, 'money out of an empty tin');
});

test('two phones, one book: the second opens the link and writes in it, the first sees it on the next read; "since" answers "same" when nothing moved; the time on an entry is the server’s; only the newest entry can be undone', async () => {
  const sw = await share();
  const a = sw.open(), b = sw.open();
  const first = await b.get();
  assert.deepStrictEqual([first.status, Object.keys(first.data.g.ents).length, first.data.g.t, first.data.g.low], [200, 2, '1', 2000]);
  assert.deepStrictEqual((await b.get('?since=1')).data, { same: true, t: '1' });
  const out = await b.act({ t: 'ent', id: EID(3), ent: { ...STAMPS, at: 5 } });
  assert.deepStrictEqual([out.status, out.data.g.ents[EID(3)].amt, out.data.g.t], [200, 1250, '2']);
  assert.ok(out.data.g.ents[EID(3)].at > NOW, 'the server’s time, not the page’s');
  assert.strictEqual(C.plan((await a.get('?since=1')).data.g, NOW).bal, 8110);
  assert.strictEqual((await b.act({ t: 'ent', id: EID(3), ent: STAMPS })).data.g.t, '2', 'the same tap again changes nothing');
  const count = await a.act({ t: 'ent', id: EID(4), ent: { k: 'count', amt: 7860, what: '', by: 'Dana' } });
  assert.deepStrictEqual([C.plan(count.data.g, NOW).last.diff, C.plan(count.data.g, NOW).bal], [-250, 7860]);
  const older = await b.act({ t: 'unent', id: EID(3) });
  assert.deepStrictEqual([older.status, /Only the newest entry can be undone/.test(older.data.error)], [400, true]);
  assert.strictEqual(C.plan((await a.act({ t: 'unent', id: EID(4) })).data.g, NOW).bal, 8110);
  const late = clock.now;
  try {
    clock.now = () => NOW + 16 * MIN;
    const set = await b.act({ t: 'unent', id: EID(3) });
    assert.deepStrictEqual([set.status, /part of the book now/.test(set.data.error)], [400, true]);
  } finally { clock.now = late; }
  const over = await a.act({ t: 'ent', id: EID(5), ent: { ...MILK, amt: 8111 } });
  assert.deepStrictEqual([over.status, /Only \$81\.10 should be in the tin/.test(over.data.error)], [400, true]);
  assert.deepStrictEqual((await a.act({ t: 'details', title: 'Ours', cur: '£', low: 5000 })).data.g.low, 5000);
  const carry = await b.act({ t: 'carry', id: EID(9), by: 'Sam' });
  assert.deepStrictEqual([Object.keys(carry.data.g.ents), carry.data.g.ents[EID(9)].amt, carry.data.g.ents[EID(9)].what], [[EID(9)], 8110, 'Brought forward']);
  assert.strictEqual((await a.act({ t: 'nope' })).status, 400);
  assert.strictEqual((await a.act(undefined)).status, 400);
});

test('many taps at once: twenty phones each take 1.00 out at the same moment and exactly 20.00 comes out, each entry with a later time than the last; six more on a tin with 5.00 and one is refused; the same entry sent twenty times is written once', async () => {
  const sw = await share({ ents: { [EID(1)]: { k: 'in', amt: 2500, what: 'Float', by: 'Dana', at: NOW - DAY } } });
  const taps = await Promise.all(Array.from({ length: 20 }, (_, i) => sw.open().act({ t: 'ent', id: EID(100 + i), ent: { ...MILK, amt: 100 } })));
  assert.ok(taps.every((r) => r.status === 200), taps.map((r) => r.status).join());
  let g = (await sw.open().get()).data.g;
  assert.deepStrictEqual([C.plan(g, NOW).bal, g.t, Object.keys(g.ents).length], [500, '21', 21]);
  const ats = C.entsOf(g).map((e) => e.at);
  assert.strictEqual(new Set(ats).size, 21, 'no two entries share a time, so the book has one order');
  const over = await Promise.all(Array.from({ length: 6 }, (_, i) => sw.open().act({ t: 'ent', id: EID(200 + i), ent: { ...MILK, amt: 100 } })));
  assert.deepStrictEqual(over.map((r) => r.status).sort(), [200, 200, 200, 200, 200, 400], 'never more than the book says is in the tin');
  const same = await Promise.all(Array.from({ length: 20 }, () => sw.open().act({ t: 'ent', id: EID(500), ent: FLOAT })));
  assert.ok(same.every((r) => r.status === 200));
  g = (await sw.open().get()).data.g;
  assert.deepStrictEqual([C.plan(g, NOW).bal, g.t], [10000, '27'], 'one write for the twenty, not twenty');
  // Without the queue the same adds lose rows - the queue is what keeps them.
  const lid = G.newListId();
  await store.set('lists', lid, { ents: {}, v: 1 });
  await Promise.all([1, 2, 3].map((i) => store._unsafeUpdate('lists', lid, (cur) => ({ ...cur, ents: { ...cur.ents, [EID(i)]: 1 } }))));
  assert.ok(Object.keys((await store.get('lists', lid)).ents).length < 3);
});

test('the same 404, word for word, for an id that never was, a malformed one, a wrong key, no key and a book that was deleted - on every route', async () => {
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
    const r = await c(m, p, m === 'POST' ? { action: { t: 'unent', id: EID(2) } } : undefined, h);
    assert.deepStrictEqual([r.status, r.data], [404, { error: GONE, code: 'gone' }], `${m} ${p}`);
  }
  assert.strictEqual(Object.keys((await sw.open().get()).data.g.ents).length, 2, 'nothing was changed by any of it');
  const a = sw.open(), b = sw.open();
  assert.deepStrictEqual((await a.del()).data, { ok: true });
  assert.deepStrictEqual((await b.get()).data, { error: GONE, code: 'gone' });
  assert.deepStrictEqual((await b.act({ t: 'unent', id: EID(2) })).data, { error: GONE, code: 'gone' });
  assert.strictEqual(await store.get('lists', sw.id), null);
  assert.strictEqual((await other.open().get()).status, 200);
});

test('a book on a link is deleted by the read that finds it 400 days after its last change, and a change starts the 400 days again', async () => {
  const sw = await share();
  const p = sw.open();
  const real = clock.now;
  try {
    clock.now = () => NOW + 399 * DAY;
    assert.strictEqual((await p.get()).status, 200);
    assert.strictEqual((await p.act({ t: 'details', title: 'Still here' })).status, 200);
    clock.now = () => NOW + 798 * DAY;
    assert.strictEqual((await p.get()).status, 200, 'kept: it changed on day 399');
    clock.now = () => NOW + 800 * DAY;
    assert.deepStrictEqual((await p.get()).data, { error: GONE, code: 'gone' });
    assert.strictEqual(await store.get('lists', sw.id), null, 'and it is really gone');
  } finally { clock.now = real; }
});

test('the limiters: ten books on a link an hour from one address; thirty distinct wrong ids or keys and an address waits, even with the right one - while the same dead link asked for again and again is not guessing', async () => {
  const c = client('203.0.113.9');
  for (let i = 0; i < LIMITS.listsPerIp; i++) assert.strictEqual((await c('POST', '/api/lists', {})).status, 200);
  const over = await c('POST', '/api/lists', {});
  assert.deepStrictEqual([over.status, /10 books put on a link/.test(over.data.error)], [429, true]);
  assert.strictEqual((await client('203.0.113.10')('POST', '/api/lists', {})).status, 200, 'another address is not held up');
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

test('hostile input: a huge body is a 413, broken JSON a 400, markup and addresses never get in, ids and kinds that look like object keys do nothing, money that is not a whole number of hundredths is refused, and nothing the server did not mean to say is said', async () => {
  const sw = await share();
  const p = sw.open();
  const big = await p.c('POST', `/api/l/${sw.id}/act`, JSON.stringify({ action: { t: 'details', title: 'x'.repeat(300000) } }), { [H]: sw.key });
  assert.deepStrictEqual([big.status, big.data.error], [413, 'That is too much to send at once.']);
  const broken = await p.c('POST', `/api/l/${sw.id}/act`, '{"action": ', { [H]: sw.key });
  assert.deepStrictEqual([broken.status, broken.data.error], [400, 'That request could not be read.']);
  for (const text of ['<script>alert(1)</script>', `me${AT}example.com`, 'http://x.example/y', PHONE, `${RLO}<b>`]) {
    for (const action of [{ t: 'ent', id: EID(9), ent: { ...STAMPS, what: text } }, { t: 'ent', id: EID(9), ent: { ...STAMPS, by: text } }, { t: 'ent', id: EID(9), ent: { ...STAMPS, k: text } }, { t: 'carry', id: EID(9), by: text }, { t: 'details', title: text }, { t: 'details', title: 'x', cur: text }, { t: 'details', title: 'x', low: text }]) {
      const r = await p.act(action);
      assert.strictEqual(r.status, 400, `${action.t}: ${text}`);
      assert.ok(!r.text.includes('<script>'));
    }
  }
  for (const id of ['__proto__', 'constructor', 'ents', 'title', `${EID(1)}.amt`, '', null, 5, { a: 1 }]) {
    assert.strictEqual((await p.act({ t: 'ent', id, ent: STAMPS })).status, 400);
    assert.strictEqual((await p.act({ t: 'unent', id })).status, 200);
    assert.strictEqual((await p.act({ t: 'carry', id, by: 'D' })).status, 400);
    assert.strictEqual((await p.act({ t: 'ent', id: EID(9), ent: { ...STAMPS, k: id } })).status, 400);
  }
  for (const body of ['{"action":{"t":"ent","id":"e00000009","ent":{"k":"out","amt":1e-2,"what":"x","by":"D"}}}', '{"action":{"t":"ent","id":"e00000009","ent":{"k":"out","amt":"100","what":"x","by":"D"}}}', '{"action":{"t":"ent","id":"e00000009","ent":{"k":"in","amt":-100,"by":"D"}}}', '{"action":{"t":"ent","id":"e00000009","ent":{"k":"in","amt":1e9,"by":"D"}}}', '{"action":{"t":"ent","id":"e00000009","ent":{"k":"count","amt":[100],"by":"D"}}}', '{"action":{"t":"ent","id":"e00000009","ent":{"__proto__":{"k":"in","amt":100,"by":"D"}}}}']) {
    assert.strictEqual((await p.c('POST', `/api/l/${sw.id}/act`, body, { [H]: sw.key })).status, 400, body);
  }
  const g = (await p.get()).data.g;
  assert.deepStrictEqual([Object.keys(g.ents).sort(), g.ents[EID(2)], g.title, g.cur, g.low, g.t].map((x) => JSON.stringify(x)), [[EID(1), EID(2)], { ...MILK, at: NOW - DAY }, 'Studio tin', '$', 2000, '1'].map((x) => JSON.stringify(x)));
  assert.strictEqual(({}).polluted, undefined);
  assert.strictEqual(({}).k, undefined);
  const real = store.transactKeys;
  store.transactKeys = async () => { throw new Error('secret detail at /srv/app'); };
  const quiet = console.error; console.error = () => {};
  try {
    const r = await p.act({ t: 'ent', id: EID(9), ent: STAMPS });
    assert.deepStrictEqual([r.status, r.data], [500, { error: 'Could not save that.' }]);
  } finally { store.transactKeys = real; console.error = quiet; }
});

test('the shared account is mounted like every lab app’s - and nothing in Kitty asks for it or spends from it', async () => {
  const c = client();
  const r = await c('POST', '/api/auth/register', { email: ['wren', 'example.com'].join(AT), password: 'a long enough password' });
  assert.strictEqual(r.status, 200, r.text);
  assert.strictEqual((await c('GET', '/api/auth/me')).data.signedIn, true);
  const sw = await share(undefined, c);
  assert.strictEqual((await c('GET', `/api/l/${sw.id}`)).status, 404, 'being signed in opens nothing');
  assert.strictEqual((await sw.open().get()).status, 200);
  assert.ok(identityStore);
});

test('what the store holds: books on a link and nothing else - each entry’s kind, amount, reason, name and time, the sign, the low mark and the link key; no address of any kind, no account id, no cookie', async () => {
  const c = client();
  await c('POST', '/api/auth/register', { email: ['ivo', 'example.com'].join(AT), password: 'a long enough password' });
  const sw = await share(undefined, c);
  await sw.open(c).act({ t: 'ent', id: EID(3), ent: { ...STAMPS, receipt: 'r1', uid: 'Ivo' } });
  const all = JSON.parse(store._dump());
  assert.deepStrictEqual(all.map((x) => x[0]), ['lists']);
  const dump = store._dump();
  assert.ok(!dump.includes('example.com') && !dump.includes(c.ip), 'no address of either kind');
  assert.ok(!/"receipt"|"uid"|"ip"|"ua"|"Ivo"/.test(dump));
  const doc = await store.get('lists', sw.id);
  assert.deepStrictEqual(Object.keys(doc).sort(), DOC_KEYS);
  assert.deepStrictEqual([doc.share, doc.v], [sw.key, 2]);
});

/* ---------------- run ---------------- */

(async () => {
  const hostApp = express();
  hostApp.set('trust proxy', 1);
  hostApp.disable('x-powered-by');
  hostApp.use('/kitty', app);
  const server = http.createServer(hostApp).listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/kitty`;
  let failed = 0;
  for (const t of tests) {
    try { await t.fn(); console.log(`  ok  ${t.name}`); } catch (err) { failed++; console.log(`  FAIL ${t.name}\n       ${err.stack.split('\n').slice(0, 8).join('\n       ')}`); }
  }
  server.close();
  console.log(`\n${tests.length - failed}/${tests.length} passed`);
  process.exit(failed ? 1 : 0);
})();
