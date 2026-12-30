// The rules first (text, ids and the link, days, a person, time off, the
// details, where the chart stands, too many off at once, the spreadsheet,
// the example), then the look, the page's promises and the copy, then end
// to end against the memory store:
//   DAYOFF_MEMORY=1 node test/run.js   (or `npm test`)
//
// The HTTP half drives the real Express app mounted under /dayoff, the
// way the lab mounts it, so the parser, the headers and the limiters run
// as deployed. The server's clock is stood on one day (`clock.now`). Every
// name here is made up; phone numbers are built from pieces so no file
// carries one.

const assert = require('assert');
const fs = require('fs');
const http = require('http');
const path = require('path');
const express = require('express');

if (process.env.DAYOFF_MEMORY !== '1') {
  console.error('run with DAYOFF_MEMORY=1');
  process.exit(1);
}

const { app, store, identityStore, clock, LIMITS } = require('../server');
const C = require('../public/dayoff-core');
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

const VIEW_KEYS = ['allow', 'id', 'max', 'offs', 'people', 't', 'title'];
const PERSON_KEYS = ['allow', 'at', 'name'];
const OFF_KEYS = ['at', 'from', 'note', 'p', 'to'];

/* A chart built by hand for the rules. */
const NOW = Date.parse('2026-12-30T10:00:00Z');
const TODAY = '2026-12-30';
const PID = (n) => `p${String(n).padStart(8, '0')}`;
const OID = (n) => `o${String(n).padStart(8, '0')}`;
let seq = 0;
const ctx = () => ({ now: NOW + (++seq) * 1000, today: TODAY });
const blank = () => ({ title: 'The team', allow: 0, max: 0, v: 0, people: {}, offs: {} });
const apply = (doc, action) => { const c = C.act(doc, action, ctx()); return C.changed(c) ? C.patch(doc, c) : doc; };
/** Three people, 20 days each (Ben has 10 of his own), one off at a time:
 *  Ana over the new year, Ben for two weeks in January, Cy for two days
 *  in the middle of Ben's. */
function team() {
  let d = { ...blank(), allow: 20, max: 1 };
  d = apply(d, { t: 'person', id: PID(1), person: { name: 'Ana' } });
  d = apply(d, { t: 'person', id: PID(2), person: { name: 'Ben', allow: 10 } });
  d = apply(d, { t: 'person', id: PID(3), person: { name: 'Cy' } });
  d = apply(d, { t: 'off', id: OID(1), off: { p: PID(1), from: '2026-12-29', to: '2027-01-05', note: 'Skiing' } });
  d = apply(d, { t: 'off', id: OID(2), off: { p: PID(2), from: '2027-01-04', to: '2027-01-15' } });
  d = apply(d, { t: 'off', id: OID(3), off: { p: PID(3), from: '2027-01-11', to: '2027-01-12' } });
  return d;
}

test('text: a first name, a note and the team’s name - cleaned to one line and a length; an email address, a link, a phone number and markup are refused with a reason, never quietly changed', () => {
  assert.strictEqual(C.tidy(`  Ana${ZW}   B\n`), 'Ana B');
  assert.strictEqual(C.tidy(`a${RLO}b`), 'a b');
  assert.strictEqual(C.cleanTitle('  The   studio '), 'The studio');
  throwsWith(() => C.cleanTitle('x'.repeat(61)), 400, /60 characters/);
  for (const bad of ['<b>Ana</b>', `me${AT}example.com`, `me${FW_AT}example.com`, 'see www.example.com', 'https://x.example', 'ana.co', PHONE]) {
    throwsWith(() => C.cleanPerson({ name: bad }, 1), 400);
    throwsWith(() => C.cleanOff({ p: PID(1), from: '2027-03-01', note: bad }, 1), 400);
    throwsWith(() => C.cleanTitle(bad), 400);
  }
  throwsWith(() => C.cleanPerson({ name: 'x'.repeat(25) }, 1), 400, /24 characters/);
  throwsWith(() => C.cleanOff({ p: PID(1), from: '2027-03-01', note: 'x'.repeat(41) }, 1), 400, /40 characters/);
});

test('ids and the link: a person’s and a booking’s ids are safe as keys inside a document; the link is an id and a key and nothing else', () => {
  assert.ok(C.isPersonId('p0000000a') && C.isOffId('o0000000a'));
  for (const bad of ['p0000000A', 'p000000', 'o00000001', '__proto__', 'constructor', 'p00000001.allow', '', null, 5, {}]) assert.ok(!C.isPersonId(bad), String(bad));
  for (const bad of ['p00000001', 'o0000000', '__proto__', 'o00000001.to', '', null]) assert.ok(!C.isOffId(bad), String(bad));
  const id = G.newListId(), key = G.newKey();
  assert.deepStrictEqual(C.parseLink(`${id}.${key}`), { id, key });
  for (const bad of ['', id, `${id}.`, `${id}.${key}x`, `${id}/${key}`, null]) assert.strictEqual(C.parseLink(bad), null);
});

test('days: a day is checked against the calendar and counted without a clock; the day of the week and the working days between two days agree with the calendar for every stretch tried; a stretch is said the short way', () => {
  for (const bad of ['2027-02-29', '2027-04-31', '2027-13-01', '1999-12-31', '2100-01-01', '', null]) assert.ok(!C.isDay(bad), String(bad));
  for (const d of ['2000-01-01', '2026-12-30', '2027-01-01', '2028-02-29', '2099-12-31']) { assert.strictEqual(C.dayOf(C.dayNo(d)), d); assert.strictEqual(C.dowOf(C.dayNo(d)), new Date(`${d}T00:00:00Z`).getUTCDay(), d); }
  const slow = (a, b) => { let n = 0; for (let d = a; d <= b; d++) { const w = new Date(d * DAY).getUTCDay(); if (w !== 0 && w !== 6) n += 1; } return n; };
  for (let a = C.dayNo('2026-12-20'); a < C.dayNo('2027-01-12'); a++) for (let b = a - 1; b < a + 45; b++) assert.strictEqual(C.workdays(a, b), slow(a, b), `${a}-${b}`);
  assert.deepStrictEqual([C.workdays(C.dayNo('2027-03-01'), C.dayNo('2027-03-12')), C.workdays(C.dayNo('2027-03-06'), C.dayNo('2027-03-07')), C.workdays(C.dayNo('2027-01-01'), C.dayNo('2027-12-31'))], [10, 0, 261]);
  assert.deepStrictEqual([C.sayRange('2027-03-03', '2027-03-03', 2027), C.sayRange('2027-03-03', '2027-03-07', 2027), C.sayRange('2027-02-26', '2027-03-04', 2027), C.sayRange('2027-02-26', '2027-03-04', 2026), C.sayRange('2026-12-29', '2027-01-05', 2027), C.sayRange('x', 'y', 2027)], ['3 Mar', '3-7 Mar', '26 Feb - 4 Mar', '26 Feb - 4 Mar 2027', '29 Dec 2026 - 5 Jan 2027', '']);
});

test('a person: a first name is needed; an allowance of their own is a whole number of days or nothing; no two share a name; changing one keeps their place; taking one off takes their time off too; thirty to a chart', () => {
  assert.deepStrictEqual(C.cleanPerson({ name: ' Ana ', allow: 12, role: 'x', at: 9 }, 7), { name: 'Ana', allow: 12, at: 7 });
  assert.deepStrictEqual(C.cleanPerson({ name: 'Ana' }, 1), { name: 'Ana', allow: null, at: 1 });
  assert.strictEqual(C.cleanPerson({ name: 'Ana', allow: 0 }, 1).allow, 0, 'their own "not counting" is not the same as the team’s');
  throwsWith(() => C.cleanPerson({ name: ' ' }, 1), 400, /Who is it/);
  for (const allow of [-1, 2.5, '20', 61, [5], NaN]) throwsWith(() => C.cleanPerson({ name: 'Ana', allow }, 1), 400, /whole number of days, 0 to 60/);
  let d = team();
  assert.ok(!C.changed(C.act(d, { t: 'person', id: PID(1), person: { name: 'Ana' } }, ctx())), 'the same again writes nothing');
  throwsWith(() => C.act(d, { t: 'person', id: PID(9), person: { name: 'ANA' } }, ctx()), 400, /already a ANA on the chart\. Add an initial/);
  throwsWith(() => C.act(d, { t: 'person', id: PID(2), person: { name: 'ana' } }, ctx()), 400, /already a/);
  const was = d.people[PID(2)].at;
  d = apply(d, { t: 'person', id: PID(2), person: { name: 'Ben K', allow: null } });
  assert.deepStrictEqual(d.people[PID(2)], { name: 'Ben K', allow: null, at: was });
  throwsWith(() => C.act(d, { t: 'person', id: 'nope', person: { name: 'Dee' } }, ctx()), 400);
  assert.deepStrictEqual(C.act(d, { t: 'unperson', id: PID(2) }, ctx()), { set: {}, del: [`people.${PID(2)}`, `offs.${OID(2)}`] });
  assert.ok(!C.changed(C.act(d, { t: 'unperson', id: PID(9) }, ctx())) && !C.changed(C.act(d, { t: 'unperson', id: '__proto__' }, ctx())));
  let full = blank();
  for (let i = 0; i < 30; i++) full = apply(full, { t: 'person', id: PID(i), person: { name: `Person ${i}` } });
  throwsWith(() => C.act(full, { t: 'person', id: PID(99), person: { name: 'One more' } }, ctx()), 400, /30 people/);
  assert.deepStrictEqual(C.peopleOf({ people: { [PID(1)]: { name: 'A' }, [PID(2)]: { name: '' }, nope: { name: 'B' }, [PID(3)]: null, [PID(4)]: { name: 'C', allow: 'lots' } } }).map((p) => [p.id, p.allow]), [[PID(1), null], [PID(4), null]]);
  throwsWith(() => C.act(d, { t: 'nope' }, ctx()), 400, /not something this chart can do/);
});

test('time off: who, a first day and a last day (or one day); it cannot end before it starts, run past 60 days or be all weekend; nobody is off twice on one day; changing a stretch keeps it; 600 to a chart', () => {
  assert.deepStrictEqual(C.cleanOff({ p: PID(1), from: '2027-03-01', to: '2027-03-05', note: ' Away ', days: 9, ok: true }, 7), { p: PID(1), from: '2027-03-01', to: '2027-03-05', note: 'Away', at: 7 });
  assert.strictEqual(C.cleanOff({ p: PID(1), from: '2027-03-01' }, 1).to, '2027-03-01');
  assert.strictEqual(C.cleanOff({ p: PID(1), from: '2027-03-01', to: '' }, 1).to, '2027-03-01');
  throwsWith(() => C.cleanOff({ p: PID(1), from: '2027-03-05', to: '2027-03-01' }, 1), 400, /ends before it starts/);
  throwsWith(() => C.cleanOff({ p: PID(1), from: '2027-03-06', to: '2027-03-07' }, 1), 400, /all at the weekend/);
  throwsWith(() => C.cleanOff({ p: PID(1), from: '2027-03-01', to: '2027-04-30' }, 1), 400, /60 days at most/);
  assert.ok(C.cleanOff({ p: PID(1), from: '2027-03-01', to: '2027-04-29' }, 1));
  for (const from of ['soon', '2027-02-30', 5, null, '']) throwsWith(() => C.cleanOff({ p: PID(1), from }, 1), 400, /Which day does it start/);
  throwsWith(() => C.cleanOff({ p: PID(1), from: '2027-03-01', to: 'later' }, 1), 400, /Which day does it end/);
  throwsWith(() => C.cleanOff({ p: '__proto__', from: '2027-03-01' }, 1), 400, /Who is it for/);
  const d = team();
  const book = (off, id) => C.act(d, { t: 'off', id: id || OID(9), off }, { now: 5 });
  for (const [from, to] of [['2027-01-05', '2027-01-06'], ['2026-12-01', '2026-12-29'], ['2027-01-01', '2027-01-01'], ['2026-12-20', '2027-01-20']]) throwsWith(() => book({ p: PID(1), from, to }), 400, /Ana is already off 29 Dec 2026 - 5 Jan 2027\. Change that one instead\./);
  assert.ok(C.changed(book({ p: PID(1), from: '2027-01-06', to: '2027-01-08' })), 'the day after is free');
  assert.ok(C.changed(book({ p: PID(3), from: '2026-12-29', to: '2027-01-05' })), 'someone else on the same days is a clash to show, not to refuse');
  throwsWith(() => book({ p: PID(7), from: '2027-03-01' }), 400, /not on the chart any more/);
  throwsWith(() => C.act(d, { t: 'off', id: 'x', off: { p: PID(1), from: '2027-03-01' } }, ctx()), 400);
  // Changing a stretch: it does not clash with itself; the same again writes nothing; it can change hands.
  assert.ok(!C.changed(book({ p: PID(1), from: '2026-12-29', to: '2027-01-05', note: 'Skiing' }, OID(1))));
  const moved = book({ p: PID(1), from: '2026-12-30', to: '2027-01-06', note: 'Skiing' }, OID(1));
  assert.deepStrictEqual(moved.set[`offs.${OID(1)}`], { p: PID(1), from: '2026-12-30', to: '2027-01-06', note: 'Skiing', at: d.offs[OID(1)].at });
  throwsWith(() => book({ p: PID(2), from: '2026-12-29', to: '2027-01-05' }, OID(1)), 400, /Ben is already off 4-15 Jan 2027/);
  assert.deepStrictEqual(C.act(d, { t: 'unoff', id: OID(2) }, ctx()), { set: {}, del: [`offs.${OID(2)}`] });
  assert.ok(!C.changed(C.act(d, { t: 'unoff', id: OID(99) }, ctx())) && !C.changed(C.act(d, { t: 'unoff', id: 'constructor' }, ctx())));
  const offs = {}; for (let i = 0; i < 600; i++) offs[OID(i)] = { p: PID(1), from: C.dayOf(C.dayNo('2020-01-06') + i * 7), to: C.dayOf(C.dayNo('2020-01-06') + i * 7), at: i + 1 };
  throwsWith(() => C.act({ people: { [PID(1)]: { name: 'Ana' } }, offs }, { t: 'off', id: OID(5000), off: { p: PID(1), from: '2019-06-03' } }, ctx()), 400, /600 stretches/);
  const odd = { people: { [PID(1)]: { name: 'Ana' } }, offs: { [OID(1)]: { p: PID(1), from: '2027-03-01', to: '2027-03-02' }, [OID(2)]: { p: PID(7), from: '2027-03-01', to: '2027-03-02' }, [OID(3)]: { p: PID(1), from: '2027-03-05', to: '2027-03-01' }, [OID(4)]: { p: PID(1), from: 'x', to: 'y' }, nope: { p: PID(1), from: '2027-04-01', to: '2027-04-01' }, [OID(5)]: null } };
  assert.deepStrictEqual(C.offsOf(odd).map((o) => o.id), [OID(1)]);
});

test('the details: the team’s name, days off a year (0: not counting) and how many may be off at once (0: no limit); the same again writes nothing', () => {
  let d = blank();
  assert.deepStrictEqual(C.act(d, { t: 'details', title: ' The studio ', allow: 25, max: 2 }, ctx()), { set: { title: 'The studio', allow: 25, max: 2 }, del: [] });
  d = apply(d, { t: 'details', title: 'The studio', allow: 25, max: 2 });
  assert.ok(!C.changed(C.act(d, { t: 'details', title: 'The studio', allow: 25, max: 2 }, ctx())));
  assert.ok(!C.changed(C.act(d, { t: 'details', title: 'The studio' }, ctx())), 'nothing else named: nothing else moves');
  assert.deepStrictEqual(C.act(d, { t: 'details', title: '', allow: 0, max: 0 }, ctx()).set, { title: 'The team', allow: 0, max: 0 });
  for (const allow of [-1, 1.5, '25', 61, null]) throwsWith(() => C.act(d, { t: 'details', title: 'x', allow }, ctx()), 400, /whole number of days/);
  for (const max of [-1, 1.5, '2', 31, null]) throwsWith(() => C.act(d, { t: 'details', title: 'x', max }, ctx()), 400, /How many can be off at once/);
  throwsWith(() => C.act(d, { t: 'details', title: '<b>' }, ctx()), 400);
  assert.deepStrictEqual([C.allowOf({}), C.allowOf({ allow: 'x' }), C.maxOf({}), C.maxOf({ max: 99 })], [0, 0, 0, 0]);
});

test('where the chart stands for a year, worked out on every read and never stored: each person’s working days booked in THAT year, gone and to come, what is left and what is over; who is off today and who is next', () => {
  const d = team();
  const p = C.plan(d, TODAY, 2027);
  // Ana's stretch runs 29 Dec - 5 Jan: three of its working days are in 2027 (1, 4 and 5 Jan).
  assert.deepStrictEqual(p.people.map((c) => [c.name, c.allow, c.own, c.used, c.taken, c.booked, c.left, c.over]), [['Ana', 20, false, 3, 0, 3, 17, 0], ['Ben', 10, true, 10, 0, 10, 0, 0], ['Cy', 20, false, 2, 0, 2, 18, 0]]);
  assert.deepStrictEqual([p.year, p.today, p.count, p.booked, p.allow, p.max, p.over, p.full], [2027, TODAY, 3, 3, 20, 1, 0, false]);
  assert.deepStrictEqual(p.off, [{ name: 'Ana', to: '2027-01-05', id: OID(1) }]);
  assert.deepStrictEqual(p.next.map((r) => r.name), ['Ben', 'Cy']);
  assert.deepStrictEqual(p.rows.map((r) => [r.name, r.days, r.inYear, r.now, r.past]), [['Ana', 6, 3, true, false], ['Ben', 10, 10, false, false], ['Cy', 2, 2, false, false]]);
  // The same chart read for 2026: only Ana's three days at the end of it, two of them gone by the 30th.
  const q = C.plan(d, TODAY, 2026);
  assert.deepStrictEqual(q.people.map((c) => [c.name, c.used, c.taken, c.booked]), [['Ana', 3, 2, 1], ['Ben', 0, 0, 0], ['Cy', 0, 0, 0]]);
  assert.deepStrictEqual([q.rows.length, q.booked], [1, 1]);
  // No year named: the year today is in. No readable today: nobody is off, nothing has gone.
  assert.strictEqual(C.plan(d, TODAY).year, 2026);
  const blind = C.plan(d, 'not a day', 2027);
  assert.deepStrictEqual([blind.off, blind.next, blind.people[0].taken, blind.today], [[], [], 0, '']);
  // Over: Ben books one more day than he has. Not counting: left is null and nobody is over.
  const over = apply(d, { t: 'off', id: OID(4), off: { p: PID(2), from: '2027-02-01', to: '2027-02-03' } });
  const b = C.plan(over, TODAY, 2027).people[1];
  assert.deepStrictEqual([b.used, b.left, b.over, C.plan(over, TODAY, 2027).over], [13, 0, 3, 1]);
  const free = C.plan({ ...d, allow: 0 }, TODAY, 2027).people;
  assert.deepStrictEqual(free.map((c) => [c.left, c.over]), [[null, 0], [0, 0], [null, 0]]);
  assert.ok(!/"used"|"left"|"over"|"days"|"inYear"/.test(JSON.stringify(d)), 'nothing derived is in the document');
});

test('too many off at once: every stretch of working days when more are off than the team allows, with who - joined across a weekend, split when the people change, and never a weekend on its own; no limit, no list', () => {
  const d = team();
  assert.deepStrictEqual(C.plan(d, TODAY, 2027).clashes, [
    { from: '2027-01-04', to: '2027-01-05', who: ['Ana', 'Ben'], n: 2, past: false },
    { from: '2027-01-11', to: '2027-01-12', who: ['Ben', 'Cy'], n: 2, past: false },
  ]);
  assert.deepStrictEqual(C.plan({ ...d, max: 2 }, TODAY, 2027).clashes, []);
  assert.deepStrictEqual(C.plan({ ...d, max: 0 }, TODAY, 2027).clashes, []);
  assert.strictEqual(C.plan(d, '2027-01-06', 2027).clashes[0].past, true);
  // Three off over two weeks is one run, weekend and all; a fourth joining for a day splits it in three.
  let s = { ...blank(), max: 2 };
  ['Ana', 'Ben', 'Cy', 'Dee'].forEach((name, i) => { s = apply(s, { t: 'person', id: PID(i + 1), person: { name } }); });
  [1, 2, 3].forEach((i) => { s = apply(s, { t: 'off', id: OID(i), off: { p: PID(i), from: '2027-08-09', to: '2027-08-20' } }); });
  assert.deepStrictEqual(C.plan(s, TODAY, 2027).clashes.map((c) => [c.from, c.to, c.n]), [['2027-08-09', '2027-08-20', 3]]);
  s = apply(s, { t: 'off', id: OID(4), off: { p: PID(4), from: '2027-08-11', to: '2027-08-11' } });
  assert.deepStrictEqual(C.plan(s, TODAY, 2027).clashes.map((c) => [c.from, c.to, c.who.join()]), [['2027-08-09', '2027-08-10', 'Ana,Ben,Cy'], ['2027-08-11', '2027-08-11', 'Ana,Ben,Cy,Dee'], ['2027-08-12', '2027-08-20', 'Ana,Ben,Cy']]);
  // Two stretches that only meet over a weekend are no clash.
  let w = { ...blank(), max: 1 };
  ['Ana', 'Ben'].forEach((name, i) => { w = apply(w, { t: 'person', id: PID(i + 1), person: { name } }); });
  w = apply(w, { t: 'off', id: OID(1), off: { p: PID(1), from: '2027-08-09', to: '2027-08-15' } });
  w = apply(w, { t: 'off', id: OID(2), off: { p: PID(2), from: '2027-08-14', to: '2027-08-20' } });
  assert.deepStrictEqual(C.plan(w, TODAY, 2027).clashes, []);
  // A clash is only listed in the year it falls in.
  assert.deepStrictEqual(C.plan(d, TODAY, 2026).clashes, []);
});

test('the spreadsheet: a year’s time off by first day with the working days in that year, then each person’s allowance, booked and left; a name or note that would start a formula is made safe', () => {
  const lines = C.csv(team(), TODAY, 2027).split('\r\n');
  assert.deepStrictEqual(lines, ['Person,From,To,Working days in 2027,Note', 'Ana,2026-12-29,2027-01-05,3,Skiing', 'Ben,2027-01-04,2027-01-15,10,', 'Cy,2027-01-11,2027-01-12,2,', '', 'Person,Allowance,Booked,Left', 'Ana,20,3,17', 'Ben,10,10,0', 'Cy,20,2,18', '']);
  assert.deepStrictEqual(['=SUM(A1)', '+1', '-1', `${AT}x`, 'a,b', 'say "hi"', 'plain'].map(C.cell), ["'=SUM(A1)", "'+1", "'-1", `'${AT}x`, '"a,b"', '"say ""hi"""', 'plain']);
  let d = apply(blank(), { t: 'person', id: PID(1), person: { name: '=Ana, "the boss"' } });
  d = apply(d, { t: 'off', id: OID(1), off: { p: PID(1), from: '2027-03-01', note: '-1 day' } });
  const odd = C.csv(d, TODAY, 2027).split('\r\n');
  assert.deepStrictEqual([odd[1], odd[4]], ['"\'=Ana, ""the boss""",2027-03-01,2027-03-01,1,\'-1 day', '"\'=Ana, ""the boss""",,1,']);
});

test('what the page is sent: the chart and its version - never the link key; a chart on a link is kept 800 days after its last change', () => {
  const v = C.view({ ...team(), id: G.newListId(), share: G.newKey(), v: 7, createdAt: 'x', updatedAt: 'y' });
  assert.deepStrictEqual(Object.keys(v).sort(), VIEW_KEYS);
  assert.strictEqual(v.t, '7');
  assert.ok(!JSON.stringify(v).includes('share'));
  assert.deepStrictEqual([Object.keys(v.people[PID(1)]).sort(), Object.keys(v.offs[OID(1)]).sort()], [PERSON_KEYS, OFF_KEYS]);
  assert.deepStrictEqual([C.view({ title: 5, people: 'x', v: 'x' }).title, C.view({}).t, C.view({}).allow, C.view({}).max, C.view({}).people], ['The team', '0', 0, 0, {}]);
  assert.ok(!C.expired({ updatedAt: new Date(NOW - 800 * DAY).toISOString() }, NOW));
  assert.ok(C.expired({ updatedAt: new Date(NOW - 800 * DAY - 1).toISOString() }, NOW));
  assert.ok(C.expired({}, NOW) && C.expired({ updatedAt: 'never' }, NOW));
});

test('putting a chart a phone already holds on a link: its name, settings, people and time off are cleaned on the way in; time off must belong to someone who is there, no two people share a name, and nobody is off twice on a day; nothing else posted is read', () => {
  const held = C.view(team());
  const d = C.cleanList({ ...held, share: 'x', v: 9, id: 'mine', owner: 'me' }, NOW);
  assert.deepStrictEqual(Object.keys(d).sort(), ['allow', 'max', 'offs', 'people', 'title']);
  assert.deepStrictEqual([Object.keys(d.people).length, Object.keys(d.offs).length, d.offs[OID(1)].at, d.allow, d.max, d.people[PID(2)].allow], [3, 3, held.offs[OID(1)].at, 20, 1, 10]);
  assert.deepStrictEqual(C.cleanList({}, NOW), { title: 'The team', allow: 0, max: 0, people: {}, offs: {} });
  const P = { [PID(1)]: { name: 'Ana' } };
  throwsWith(() => C.cleanList({ people: { nope: { name: 'Ana' } } }, NOW), 400);
  throwsWith(() => C.cleanList({ people: { [PID(1)]: { name: '<b>' } } }, NOW), 400);
  throwsWith(() => C.cleanList({ people: { [PID(1)]: { name: 'Ana' }, [PID(2)]: { name: 'ana' } } }, NOW), 400);
  throwsWith(() => C.cleanList({ allow: 99 }, NOW), 400);
  throwsWith(() => C.cleanList({ max: -1 }, NOW), 400);
  throwsWith(() => C.cleanList({ title: `x${AT}y.example` }, NOW), 400);
  throwsWith(() => C.cleanList({ people: P, offs: { [OID(1)]: { p: PID(2), from: '2027-03-01' } } }, NOW), 400);
  throwsWith(() => C.cleanList({ people: P, offs: { nope: { p: PID(1), from: '2027-03-01' } } }, NOW), 400);
  throwsWith(() => C.cleanList({ people: P, offs: { [OID(1)]: { p: PID(1), from: '2027-03-01', to: '2027-03-05' }, [OID(2)]: { p: PID(1), from: '2027-03-05', to: '2027-03-08' } } }, NOW), 400);
  assert.ok(C.cleanList({ people: P, offs: { [OID(1)]: { p: PID(1), from: '2027-03-01', to: '2027-03-05' }, [OID(2)]: { p: PID(1), from: '2027-03-08', to: '2027-03-08' } } }, NOW));
  throwsWith(() => C.cleanList({ people: Object.fromEntries(Array.from({ length: 31 }, (_, i) => [PID(i), { name: `P${i}` }])) }, NOW), 400, /30 people/);
});

test('no clock and no dice in the rules: "now", today and every id are handed in', () => {
  const src = read('public/dayoff-core.js').replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.ok(!/Date\.now|Math\.random|new Date\(|Date\.UTC|crypto|performance\.now/.test(src));
  const l = team();
  assert.deepStrictEqual(C.plan(l, TODAY, 2027), C.plan(l, TODAY, 2027));
  assert.notDeepStrictEqual(C.plan(l, '2027-01-12', 2027).off, C.plan(l, TODAY, 2027).off);
});

test('the example: built by the same rules with no dice and no clock, for the year ahead; five people and ten bookings - a week in August with three off, one person with their own allowance and one over theirs - so there is something to see', () => {
  assert.deepStrictEqual(['2026-12-30', '2026-10-01', '2026-09-30', '2027-01-01', 'x'].map(D.year), [2027, 2027, 2026, 2027, 2027]);
  const d = D.make(TODAY);
  assert.deepStrictEqual(D.make(TODAY), d);
  assert.deepStrictEqual(C.cleanList(C.view(d), NOW), { title: 'The studio', allow: 20, max: 2, people: d.people, offs: d.offs });
  const p = C.plan(d, TODAY, D.year(TODAY));
  assert.deepStrictEqual([p.year, p.count, p.booked, p.over, p.off], [2027, 5, 10, 1, []]);
  assert.deepStrictEqual(p.people.map((c) => [c.name, c.allow, c.used, c.left, c.over]), [['Ana', 20, 15, 5, 0], ['Ben', 20, 15, 5, 0], ['Cy', 20, 5, 15, 0], ['Priya', 12, 10, 2, 0], ['Sam', 20, 25, 0, 5]]);
  assert.deepStrictEqual(p.clashes, [{ from: '2027-08-09', to: '2027-08-13', who: ['Ana', 'Ben', 'Cy'], n: 3, past: false }]);
  // In any year it still reads, has a clash and has someone over.
  for (const y of [2028, 2030, 2033]) { const q = C.plan(D.make(`${y - 1}-11-01`), `${y - 1}-11-01`, y); assert.ok(q.booked === 10 && q.clashes.length === 1 && q.clashes[0].n === 3 && q.over === 1 && q.people.map((c) => c.used).join() === '15,15,5,10,25', String(y)); }
  assert.ok(!/Math\.random|Date\.now/.test(read('public/demo.js')));
});

test('every text colour holds 4.5:1 on its surface in both themes; the lab card’s two colours hold white text, stand 20+ in CIE Lab from the cards that demand it and are the farthest left from every other card (11.5+) and its emoji is on no other card - drop #108 on 2026-12-30; 44px targets; motion only when asked for; no gradients', () => {
  const css = read('public/app.css');
  const tokens = (block) => Object.fromEntries([...block.matchAll(/--([a-z0-9-]+):\s*(#[0-9a-f]{6})/gi)].map((m) => [m[1], m[2].toLowerCase()]));
  const light = tokens(css.slice(css.indexOf(':root {'), css.indexOf('@media (prefers-color-scheme: dark)')));
  const darkBlock = css.slice(css.indexOf(':root[data-theme="dark"]'));
  const dark = tokens(darkBlock.slice(0, darkBlock.indexOf('}')));
  assert.deepStrictEqual(tokens(css.slice(css.indexOf('@media (prefers-color-scheme: dark)'), css.indexOf(':root[data-theme="dark"]'))), dark, 'both dark blocks agree');
  assert.deepStrictEqual([light.bg, dark.bg, light.accent, dark.accent], ['#ffffff', '#000000', '#0b5d80', '#a8dcf2']);
  for (const [name, t] of [['light', light], ['dark', dark]]) {
    const ok = (fg, bg, min) => assert.ok(ratio(t[fg], t[bg]) >= (min || 4.5), `${name} ${fg} on ${bg}: ${ratio(t[fg], t[bg]).toFixed(2)}`);
    for (const fg of ['text', 'muted', 'link']) for (const bg of ['bg', 'card2', 'sheet']) ok(fg, bg);
    ok('accent-ink', 'accent'); ok('link', 'accent-bg'); ok('text', 'accent-bg'); ok('bg', 'text'); ok('accent', 'bg'); ok('accent', 'sheet');
    for (const k of ['good', 'warn', 'bad']) { ok(k, `${k}-bg`); ok(k, 'bg'); ok(k, 'sheet'); }
    ok('brand', 'bg', 3); ok('line2', 'bg', 1.3);
  }
  const LAB = require('../../../lab');
  const lab = LAB.get('dayoff');
  assert.ok(lab, 'Dayoff is in lab.js');
  assert.deepStrictEqual([lab.dropped, lab.status, lab.onAsk, LAB.APPS.indexOf(lab) + 1], ['2026-12-30', 'testing', undefined, 108]);
  assert.deepStrictEqual([lab.color, lab.color2, light.brand], ['#107eac', '#5a64fa', '#107eac']);
  assert.ok(ratio('#ffffff', lab.color) >= 4.5 && ratio('#ffffff', lab.color2) >= 4.5, 'the lab card colours hold white text');
  // 20+ from each card whose own test demands 20 of every other card, and
  // 11.5+ from every other card that existed when Dayoff dropped: these
  // are the farthest there were. A later card answers for its own distance.
  const STRICT = ['snug', 'ladle', 'spotted', 'reset', 'trek', 'stars', 'punch', 'arrivals', 'baste', 'doorbuster'];
  const mineAt = LAB.APPS.indexOf(lab);
  const VS = String.fromCharCode(0xFE0F);
  LAB.APPS.forEach((a, i) => {
    if (a.slug === 'dayoff') return;
    assert.notStrictEqual(a.emoji.split(VS).join(''), lab.emoji.split(VS).join(''), `${a.slug} has the same emoji`);
    if (i > mineAt) return;
    const min = STRICT.includes(a.slug) ? 20 : 11.5;
    for (const c of [a.color, a.color2]) for (const mine of [lab.color, lab.color2]) assert.ok(labDist(mine, c) >= min, `${mine} is ${labDist(mine, c).toFixed(1)} from ${a.slug}'s ${c}`);
  });
  // What the comment in lab.js says was measured.
  assert.ok([LAB.get('insidejoke').color, LAB.get('insidejoke').color2].some((c) => labDist(lab.color, c).toFixed(2) === '11.56'));
  assert.ok([LAB.get('chaser').color, LAB.get('chaser').color2].some((c) => labDist(lab.color2, c).toFixed(2) === '11.59'));
  assert.deepStrictEqual([ratio('#ffffff', lab.color).toFixed(2), ratio('#ffffff', lab.color2).toFixed(2)], ['4.56', '4.53']);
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
  for (const f of ['public/app.css', 'public/app.js', 'public/index.html', 'public/dayoff-core.js', 'public/demo.js', 'public/manifest.webmanifest', 'public/icon.svg', 'server.js', 'lib/lists.js', 'lib/store.js', 'package.json']) assert.ok(!/\bdial\b|kitty|meter readings?|kWh|001a76|c3ccf5|cc427a|\bunmeter\b|supplier/i.test(read(f)), `${f} still talks about the app it was built from`);
});

test('the page’s promises: no inline script, handler or style attribute anywhere; every script and style is this app’s own and relative; the verify banner is wired; the link’s key travels in a header and leaves the address bar; every name is escaped; every button the page draws has a handler, every form a reader, and every action it sends has a rule', () => {
  const html = read('public/index.html');
  assert.ok(!/<script(?![^>]*\bsrc=)/i.test(html), 'an inline script');
  assert.ok(!/\son[a-z]+\s*=/i.test(html) && !/\sstyle\s*=/i.test(html) && !/<style/i.test(html));
  const srcs = [...html.matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]);
  assert.deepStrictEqual(srcs, ['dayoff-core.js', 'demo.js', 'verify-banner.js', 'app.js']);
  assert.ok(html.includes('<script src="verify-banner.js" data-mount="api/auth" defer></script>'));
  for (const m of html.replace(/<!-- lab:og[\s\S]*?\/lab:og -->/, '').matchAll(/(?:href|src)="([^"]+)"/g)) assert.ok(!/^(https?:)?\/\//.test(m[1]) && !m[1].startsWith('/'), `${m[1]} is not relative`);
  for (const f of [...srcs, 'app.css', 'icon.svg', 'manifest.webmanifest']) assert.ok(fs.existsSync(path.join(ROOT, 'public', f)), `${f} does not exist`);
  assert.ok(html.includes('<title>Dayoff - the team’s time off</title>'));
  const js = read('public/app.js');
  assert.ok(!/style\s*=|\.style\.|setAttribute\('style|\son[a-z]+=|<script/i.test(js), 'the page writes a style or a handler');
  assert.ok(!/geolocation|getUserMedia|Notification|navigator\.contacts|eval\(|new Function|MediaRecorder|document\.cookie/.test(js));
  assert.ok(js.includes("const BASE = location.pathname.replace(/[^/]*$/, '');") && js.includes('fetch(BASE + url'));
  assert.ok(!/fetch\(['"]\//.test(js), 'a URL that is not relative to BASE');
  assert.ok(js.includes("headers['X-Dayoff-Link'] = state.share.key"));
  assert.ok(js.indexOf("history.replaceState(null, '', location.pathname + location.search);") < js.indexOf('await takeLink(link);'));
  assert.ok(!/api\/l\/[^`'"]*\.key/.test(js), 'the key is never put in a URL the server sees');
  // Everything drawn from the chart is escaped.
  for (const raw of ['${c.name}', '${r.name}', '${o.name}', '${r.note}', '>${state.doc.title}<', '"${state.doc.title}"', '${range(r, p)}', '${Core.sayRange(', 'c.who.join(']) assert.ok(!js.replace(/toast\([^\n]*\);/g, '').includes(raw), `${raw} is drawn unescaped`);
  // An answer that arrives after the page moved on (the example opened) is dropped.
  assert.strictEqual((js.match(/if \(state\.share !== sh\) return/g) || []).length, 4);
  // Every data-act the page writes has a handler, and every handler is used.
  const acts = new Set([...(html + js).matchAll(/data-act="([a-z-]+)"/g)].map((m) => m[1]));
  const block = js.slice(js.indexOf('const acts = {'), js.indexOf("document.addEventListener('click'"));
  const handled = new Set([...block.matchAll(/^ {4}(?:async )?'?([a-z-]+)'?\(/gm)].map((m) => m[1]));
  assert.strictEqual(acts.size, 21, [...acts].join());
  for (const a of acts) assert.ok(handled.has(a), `nothing handles data-act="${a}"`);
  for (const a of handled) assert.ok(acts.has(a), `a handler nothing calls: ${a}`);
  const forms = new Set([...js.matchAll(/data-form="([a-z]+)"/g)].map((m) => m[1]));
  assert.deepStrictEqual([...forms].sort(), ['details', 'off', 'person']);
  assert.ok(js.includes('const forms = { person: submitPerson, off: submitOff, details: submitDetails };'));
  // Every action the page sends is one the door knows - and it sends them all.
  const core = read('public/dayoff-core.js');
  const sent = new Set([...js.matchAll(/\{ t: '([a-z]+)'/g)].map((m) => m[1]));
  assert.deepStrictEqual([...sent].sort(), ['details', 'off', 'person', 'unoff', 'unperson']);
  for (const t of sent) assert.ok(core.includes(`a.t === '${t}'`), `no rule for ${t}`);
  assert.strictEqual((core.match(/a\.t === '[a-z]+'/g) || []).length, sent.size, 'a rule the page never uses');
  const tabs = [...html.matchAll(/data-act="tab" data-tab="([a-z]+)"/g)].map((m) => m[1]);
  assert.deepStrictEqual(tabs, ['chart', 'people', 'more', 'chart', 'people', 'more']);
  assert.ok(js.includes("state.tab === 'people' ? peoplePage(p) : state.tab === 'more' ? morePage(p) : chartPage(p)"));
  // The page asks for a name, days and a note - never a reason, a surname, an email or a date of birth.
  const inputs = [...js.matchAll(/<(?:input|select)[^>]* name="([a-z]+)"/g)].map((m) => m[1]);
  assert.deepStrictEqual([...new Set(inputs)].sort(), ['allow', 'from', 'max', 'name', 'note', 'p', 'title', 'to']);
  // Today is this phone's own calendar day, not UTC's; the spreadsheet is made on the phone.
  assert.ok(js.includes('d.getFullYear()') && !/toISOString\(\)\.slice\(0, 10\)/.test(js));
  assert.ok(js.includes("new Blob([text], { type: 'text/csv' })") && js.includes('Core.csv(state.doc, today(), p.year)') && !/FormData|\.upload/.test(js));
  // Every class the page writes exists in the stylesheet.
  const css = read('public/app.css');
  const classes = new Set([...js.matchAll(/class="([a-z0-9 -]+)"/g)].flatMap((m) => m[1].split(' ')).filter(Boolean));
  assert.ok(classes.size >= 40, String(classes.size));
  for (const c of [...classes, 'sheet', 'toast', 'tabbar', 'topnav', 'vh']) assert.ok(new RegExp(`\\.${c}[ .{:,\\[>+]`).test(css), `.${c} has no style`);
  assert.ok(js.includes("document.visibilityState === 'visible' && !sheetOpen() && state.tab !== 'more') refresh(true); }, 20000);"));
  const man = JSON.parse(read('public/manifest.webmanifest'));
  assert.deepStrictEqual([man.start_url, man.name], ['./', 'Dayoff']);
});

test('the copy and the switches: no model is called and none is claimed; the page says what is kept, that anyone with the link can change anything and nobody approves, and that it knows no public holidays or contracts; the memory switch is refused on Cloud Run; the notes carry no address or session link', () => {
  const pkg = JSON.parse(read('package.json'));
  assert.deepStrictEqual(Object.keys(pkg.dependencies).sort(), ['@google-cloud/firestore', '@simplewebauthn/server', 'express']);
  assert.ok(pkg.scripts.test.includes('REQUIRE_VERIFIED_FOR_FREE_AI=0') && pkg.scripts.test.includes('DAYOFF_MEMORY=1'));
  const server = read('server.js');
  assert.ok(!/anthropic|claude|openai|messages\.create|FAKE_AI/i.test(server.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '')), 'the server has no model client');
  assert.ok(!/requireBudget|recordUsage/.test(server));
  const page = read('public/app.js') + read('public/index.html');
  assert.ok(page.includes('Free, no sign-in, no AI.') && page.includes('No email, no account, no AI, and nothing about who opened it.'));
  // It is a shared tally: never an approval, an entitlement, a legal minimum or a record of why someone was off.
  assert.ok(!/\bAI-powered|smart suggestions|we use AI|powered by|guaranteed|approved|pending approval|request(ed)? leave|statutory|legal minimum|entitled to|compliant|sick|medical|maternity|we(’|')ll remind|notify you/i.test(page), 'it does not promise what it cannot do');
  assert.ok(page.includes('It is a shared chart, not an approval system: anyone with the link can book or change time off, and nobody is asked to say yes.'));
  assert.ok(page.includes('It counts Monday to Friday and does not know your public holidays or your contracts.'));
  assert.ok(page.includes('treat the numbers as the team’s own tally, not as a record of anyone’s entitlement'));
  assert.ok(page.includes('Keep the reason out of the note unless the person is happy for the team to see it.'));
  assert.ok(page.includes('Anyone with it can see everyone’s time off and book, change or remove any of it'));
  assert.ok(page.includes('deleted 800 days after it was last changed') && page.includes('Until you put it on a link, all of it stays on this phone.'));
  assert.deepStrictEqual([C.LIMITS.keepDays, C.LIMITS.people, C.LIMITS.offs, C.LIMITS.span, C.LIMITS.maxAllow], [800, 30, 600, 60, 60]);
  const store = read('lib/store.js');
  assert.ok(store.includes("if (MEMORY && process.env.K_SERVICE)") && store.includes("process.env.DAYOFF_COLLECTION_PREFIX"));
  const md = read('CLAUDE.md');
  for (const need of ['No model', '800 days', 'X-Dayoff-Link', 'Not built, on purpose', 'business', 'Monday to Friday', 'Rota', 'not an approval', '`workdays(a, b)`', 'calendar year']) assert.ok(md.includes(need), `CLAUDE.md does not mention ${need}`);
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
// The server stands on the morning of Wednesday, December 30, 2026.
let tick = 0;
clock.now = () => NOW + (++tick);
const GONE = 'This chart isn’t here any more. It may have been deleted, or the link was switched off.';
const H = 'X-Dayoff-Link';
const LIST = (over) => ({ title: 'The studio', allow: 20, max: 1, people: { [PID(1)]: { name: 'Ana' }, [PID(2)]: { name: 'Ben' } }, offs: { [OID(1)]: { p: PID(1), from: '2026-12-29', to: '2027-01-05', note: 'Skiing' } }, ...(over || {}) });
/** A phone puts its chart on a link; `open` is any phone that holds the link. */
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
const DOC_KEYS = ['allow', 'createdAt', 'id', 'max', 'offs', 'people', 'share', 'title', 'updatedAt', 'v'];

test('signed out: the page, its headers and the health check answer; nothing needs an account; an unknown API path is a JSON 404', async () => {
  const c = client();
  const page = await c('GET', '/');
  assert.strictEqual(page.status, 200);
  assert.ok(page.text.includes('<title>Dayoff - the team’s time off</title>'));
  assert.strictEqual(page.headers.get('content-security-policy'), "script-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'self' https://strongtechnicalconsulting.com https://www.strongtechnicalconsulting.com");
  assert.strictEqual(page.headers.get('x-content-type-options'), 'nosniff');
  assert.strictEqual(page.headers.get('referrer-policy'), 'no-referrer');
  assert.strictEqual(page.headers.get('x-powered-by'), null);
  for (const f of ['app.js', 'app.css', 'dayoff-core.js', 'demo.js', 'verify-banner.js', 'icon.svg', 'manifest.webmanifest']) assert.strictEqual((await c('GET', `/${f}`)).status, 200, f);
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
  assert.strictEqual((await c('POST', '/api/lists', LIST(), { 'Sec-Fetch-Site': 'same-origin', Origin: base.replace(/\/dayoff$/, '') })).status, 200);
  const sw = await share();
  assert.strictEqual((await client()('DELETE', `/api/l/${sw.id}`, undefined, { [H]: sw.key, 'Sec-Fetch-Site': 'cross-site' })).status, 403);
  assert.strictEqual((await sw.open().get()).status, 200);
});

test('putting a chart on a link: no account; the phone sends what it holds and is answered once with the id and key; what is stored is the cleaned chart and nothing else that was posted; a full one fits in one request', async () => {
  const c = client();
  const r = await c('POST', '/api/lists', { ...LIST(), share: 'A'.repeat(22), v: 50, id: 'mine', createdAt: 'x', owner: { name: 'x' }, people: { [PID(1)]: { name: 'Ana', role: 'boss', dob: 'x' } }, offs: { [OID(1)]: { p: PID(1), from: '2027-03-01', to: '2027-03-05', note: 'Away', reason: 'x', ok: true } } });
  assert.strictEqual(r.status, 200, r.text);
  assert.ok(C.isListId(r.data.id) && C.isKey(r.data.key) && r.data.key !== 'A'.repeat(22));
  assert.strictEqual(r.headers.get('cache-control'), 'no-store');
  assert.strictEqual(r.headers.get('x-robots-tag'), 'noindex, nofollow');
  assert.deepStrictEqual(Object.keys(r.data.g).sort(), VIEW_KEYS);
  const doc = await store.get('lists', r.data.id);
  assert.deepStrictEqual(Object.keys(doc).sort(), DOC_KEYS);
  assert.deepStrictEqual([Object.keys(doc.people[PID(1)]).sort(), Object.keys(doc.offs[OID(1)]).sort()], [PERSON_KEYS, OFF_KEYS]);
  assert.strictEqual(r.set.length, 0, 'no cookie is set: the link is the only key');
  const e = await client()('POST', '/api/lists', {});
  assert.deepStrictEqual([e.status, e.data.g.title, Object.keys(e.data.g.people).length, e.data.g.allow, e.data.g.max], [200, 'The team', 0, 0, 0]);
  const demo = await client()('POST', '/api/lists', C.view(D.make(TODAY)));
  assert.deepStrictEqual([demo.status, Object.keys(demo.data.g.people).length, Object.keys(demo.data.g.offs).length], [200, 5, 10]);
  const people = {}; for (let i = 0; i < 30; i++) people[PID(i)] = { name: `A twenty-four letter n${String(i).padStart(2, '0')}`, allow: 60 };
  const offs = {}; for (let i = 0; i < 600; i++) { const day = C.dayOf(C.dayNo('2024-01-01') + Math.floor(i / 30) * 7); offs[OID(i)] = { p: PID(i % 30), from: day, to: day, note: 'A note that runs to all of forty letters', at: NOW + i }; }
  const max = await client()('POST', '/api/lists', { title: 'x'.repeat(60), allow: 60, max: 30, people, offs });
  assert.deepStrictEqual([max.status, Object.keys(max.data.g.people).length, Object.keys(max.data.g.offs).length], [200, 30, 600]);
  const bad = await client()('POST', '/api/lists', LIST({ title: `mail me ${['x', 'example.com'].join(AT)}` }));
  assert.deepStrictEqual([bad.status, /email/.test(bad.data.error)], [400, true]);
  assert.strictEqual((await client()('POST', '/api/lists', LIST({ offs: { [OID(1)]: { p: PID(1), from: '2027-03-01', to: '2027-03-05' }, [OID(2)]: { p: PID(1), from: '2027-03-05' } } }))).status, 400, 'nobody arrives off twice on a day');
});

test('two phones, one chart: the second opens the link and books time off, the first sees it on the next read; "since" answers "same" when nothing moved; a double booking is refused whoever sends it; two people booking the same person at once leave one stretch', async () => {
  const sw = await share();
  const a = sw.open(), b = sw.open();
  const first = await b.get();
  assert.deepStrictEqual([first.status, Object.keys(first.data.g.people).length, first.data.g.t, first.data.g.allow, first.data.g.max], [200, 2, '1', 20, 1]);
  assert.deepStrictEqual((await b.get('?since=1')).data, { same: true, t: '1' });
  const add = await b.act({ t: 'off', id: OID(2), off: { p: PID(2), from: '2027-01-04', to: '2027-01-15', at: 5, days: 99 } });
  assert.deepStrictEqual([add.status, add.data.g.offs[OID(2)].to, add.data.g.t, Object.keys(add.data.g.offs[OID(2)]).sort()], [200, '2027-01-15', '2', OFF_KEYS]);
  assert.ok(add.data.g.offs[OID(2)].at > NOW, 'the server’s time, not the page’s');
  const p = C.plan((await a.get('?since=1')).data.g, TODAY, 2027);
  assert.deepStrictEqual([p.people.map((c) => c.used), p.clashes.map((c) => [c.from, c.to])], [[3, 10], [['2027-01-04', '2027-01-05']]]);
  assert.strictEqual((await b.act({ t: 'off', id: OID(2), off: { p: PID(2), from: '2027-01-04', to: '2027-01-15' } })).data.g.t, '2', 'the same tap again changes nothing');
  const twice = await a.act({ t: 'off', id: OID(3), off: { p: PID(2), from: '2027-01-15', to: '2027-01-18' } });
  assert.deepStrictEqual([twice.status, /Ben is already off 4-15 Jan 2027/.test(twice.data.error)], [400, true]);
  const both = await Promise.all([a.act({ t: 'off', id: OID(4), off: { p: PID(1), from: '2027-06-07', to: '2027-06-11' } }), b.act({ t: 'off', id: OID(5), off: { p: PID(1), from: '2027-06-10', to: '2027-06-14' } })]);
  assert.deepStrictEqual(both.map((r) => r.status).sort(), [200, 400]);
  assert.strictEqual((await a.act({ t: 'person', id: PID(3), person: { name: 'ben' } })).status, 400);
  assert.strictEqual((await a.act({ t: 'person', id: PID(3), person: { name: 'Cy', allow: 5 } })).data.g.people[PID(3)].allow, 5);
  assert.deepStrictEqual((await a.act({ t: 'details', title: 'Ours', allow: 25, max: 2 })).data.g.max, 2);
  assert.strictEqual((await b.act({ t: 'unoff', id: OID(2) })).data.g.offs[OID(2)], undefined);
  const gone = await a.act({ t: 'unperson', id: PID(1) });
  assert.deepStrictEqual([Object.keys(gone.data.g.people).sort(), Object.keys(gone.data.g.offs)], [[PID(2), PID(3)], []]);
  assert.strictEqual((await a.act({ t: 'nope' })).status, 400);
  assert.strictEqual((await a.act(undefined)).status, 400);
});

test('many taps at once: twenty phones each book a different week for one person at the same moment and all twenty are kept; twenty phones booking the SAME week leave exactly one; the same booking sent twenty times is written once', async () => {
  const sw = await share({ offs: {} });
  const taps = await Promise.all(Array.from({ length: 20 }, (_, i) => { const day = C.dayOf(C.dayNo('2027-02-01') + i * 7); return sw.open().act({ t: 'off', id: OID(100 + i), off: { p: PID(1), from: day, to: day } }); }));
  assert.ok(taps.every((r) => r.status === 200), taps.map((r) => r.status).join());
  let g = (await sw.open().get()).data.g;
  assert.deepStrictEqual([Object.keys(g.offs).length, g.t], [20, '21']);
  const race = await Promise.all(Array.from({ length: 20 }, (_, i) => sw.open().act({ t: 'off', id: OID(200 + i), off: { p: PID(2), from: '2027-08-09', to: '2027-08-13' } })));
  assert.deepStrictEqual([race.filter((r) => r.status === 200).length, race.filter((r) => r.status === 400).length], [1, 19], 'nobody is off twice');
  const same = await Promise.all(Array.from({ length: 20 }, () => sw.open().act({ t: 'off', id: OID(500), off: { p: PID(2), from: '2027-09-06', to: '2027-09-07' } })));
  assert.ok(same.every((r) => r.status === 200));
  g = (await sw.open().get()).data.g;
  assert.deepStrictEqual([Object.keys(g.offs).length, g.t], [22, '23'], 'one write for the twenty, not twenty');
  // Without the queue the same adds lose rows - the queue is what keeps them.
  const lid = G.newListId();
  await store.set('lists', lid, { offs: {}, v: 1 });
  await Promise.all([1, 2, 3].map((i) => store._unsafeUpdate('lists', lid, (cur) => ({ ...cur, offs: { ...cur.offs, [OID(i)]: 1 } }))));
  assert.ok(Object.keys((await store.get('lists', lid)).offs).length < 3);
});

test('the same 404, word for word, for an id that never was, a malformed one, a wrong key, no key and a chart that was deleted - on every route', async () => {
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
    const r = await c(m, p, m === 'POST' ? { action: { t: 'unoff', id: OID(1) } } : undefined, h);
    assert.deepStrictEqual([r.status, r.data], [404, { error: GONE, code: 'gone' }], `${m} ${p}`);
  }
  assert.strictEqual(Object.keys((await sw.open().get()).data.g.offs).length, 1, 'nothing was changed by any of it');
  const a = sw.open(), b = sw.open();
  assert.deepStrictEqual((await a.del()).data, { ok: true });
  assert.deepStrictEqual((await b.get()).data, { error: GONE, code: 'gone' });
  assert.deepStrictEqual((await b.act({ t: 'unoff', id: OID(1) })).data, { error: GONE, code: 'gone' });
  assert.strictEqual(await store.get('lists', sw.id), null);
  assert.strictEqual((await other.open().get()).status, 200);
});

test('a chart on a link is deleted by the read that finds it 800 days after its last change, and a change starts the 800 days again', async () => {
  const sw = await share();
  const p = sw.open();
  const real = clock.now;
  try {
    clock.now = () => NOW + 799 * DAY;
    assert.strictEqual((await p.get()).status, 200);
    assert.strictEqual((await p.act({ t: 'details', title: 'Still here' })).status, 200);
    clock.now = () => NOW + 1598 * DAY;
    assert.strictEqual((await p.get()).status, 200, 'kept: it changed on day 799');
    clock.now = () => NOW + 1600 * DAY;
    assert.deepStrictEqual((await p.get()).data, { error: GONE, code: 'gone' });
    assert.strictEqual(await store.get('lists', sw.id), null, 'and it is really gone');
  } finally { clock.now = real; }
});

test('the limiters: ten charts on a link an hour from one address; thirty distinct wrong ids or keys and an address waits, even with the right one - while the same dead link asked for again and again is not guessing', async () => {
  const c = client('203.0.113.9');
  for (let i = 0; i < LIMITS.listsPerIp; i++) assert.strictEqual((await c('POST', '/api/lists', {})).status, 200);
  const over = await c('POST', '/api/lists', {});
  assert.deepStrictEqual([over.status, /10 charts put on a link/.test(over.data.error)], [429, true]);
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

test('hostile input: a huge body is a 413, broken JSON a 400, markup and addresses never get in, ids that look like object keys do nothing, numbers and dates that are not what they should be are refused, and nothing the server did not mean to say is said', async () => {
  const sw = await share();
  const p = sw.open();
  const big = await p.c('POST', `/api/l/${sw.id}/act`, JSON.stringify({ action: { t: 'details', title: 'x'.repeat(300000) } }), { [H]: sw.key });
  assert.deepStrictEqual([big.status, big.data.error], [413, 'That is too much to send at once.']);
  const broken = await p.c('POST', `/api/l/${sw.id}/act`, '{"action": ', { [H]: sw.key });
  assert.deepStrictEqual([broken.status, broken.data.error], [400, 'That request could not be read.']);
  for (const text of ['<script>alert(1)</script>', `me${AT}example.com`, 'http://x.example/y', PHONE, `${RLO}<b>`]) {
    for (const action of [{ t: 'person', id: PID(9), person: { name: text } }, { t: 'person', id: PID(1), person: { name: text } }, { t: 'person', id: PID(9), person: { name: 'Dee', allow: text } }, { t: 'off', id: OID(9), off: { p: PID(1), from: '2027-03-01', note: text } }, { t: 'off', id: OID(9), off: { p: PID(1), from: text } }, { t: 'off', id: OID(9), off: { p: PID(1), from: '2027-03-01', to: text } }, { t: 'details', title: text }, { t: 'details', title: 'x', allow: text }, { t: 'details', title: 'x', max: text }]) {
      const r = await p.act(action);
      assert.strictEqual(r.status, 400, `${action.t}: ${text}`);
      assert.ok(!r.text.includes('<script>'));
    }
  }
  for (const id of ['__proto__', 'constructor', 'people', 'title', `${PID(1)}.allow`, '', null, 5, { a: 1 }]) {
    assert.strictEqual((await p.act({ t: 'person', id, person: { name: 'Dee' } })).status, 400);
    assert.strictEqual((await p.act({ t: 'unperson', id })).status, 200);
    assert.strictEqual((await p.act({ t: 'unoff', id })).status, 200);
    assert.strictEqual((await p.act({ t: 'off', id, off: { p: PID(1), from: '2027-03-01' } })).status, 400);
    assert.strictEqual((await p.act({ t: 'off', id: OID(9), off: { p: id, from: '2027-03-01' } })).status, 400);
  }
  for (const body of ['{"action":{"t":"details","title":"x","allow":2.5}}', '{"action":{"t":"details","title":"x","max":1e9}}', '{"action":{"t":"person","id":"p00000009","person":{"name":"Dee","allow":-1}}}', '{"action":{"t":"off","id":"o00000009","off":{"p":"p00000001","from":20270301}}}', '{"action":{"t":"off","id":"o00000009","off":{"__proto__":{"p":"p00000001","from":"2027-03-01"}}}}']) {
    assert.strictEqual((await p.c('POST', `/api/l/${sw.id}/act`, body, { [H]: sw.key })).status, 400, body);
  }
  const g = (await p.get()).data.g;
  assert.deepStrictEqual([Object.keys(g.people).sort(), g.people[PID(1)].name, Object.keys(g.offs), g.title, g.allow, g.max, g.t].map((x) => JSON.stringify(x)), [[PID(1), PID(2)], 'Ana', [OID(1)], 'The studio', 20, 1, '1'].map((x) => JSON.stringify(x)));
  assert.strictEqual(({}).polluted, undefined);
  assert.strictEqual(({}).p, undefined);
  const real = store.transactKeys;
  store.transactKeys = async () => { throw new Error('secret detail at /srv/app'); };
  const quiet = console.error; console.error = () => {};
  try {
    const r = await p.act({ t: 'unoff', id: OID(1) });
    assert.deepStrictEqual([r.status, r.data], [500, { error: 'Could not save that.' }]);
  } finally { store.transactKeys = real; console.error = quiet; }
});

test('the shared account is mounted like every lab app’s - and nothing in Dayoff asks for it or spends from it', async () => {
  const c = client();
  const r = await c('POST', '/api/auth/register', { email: ['wren', 'example.com'].join(AT), password: 'a long enough password' });
  assert.strictEqual(r.status, 200, r.text);
  assert.strictEqual((await c('GET', '/api/auth/me')).data.signedIn, true);
  const sw = await share(undefined, c);
  assert.strictEqual((await c('GET', `/api/l/${sw.id}`)).status, 404, 'being signed in opens nothing');
  assert.strictEqual((await sw.open().get()).status, 200);
  assert.ok(identityStore);
});

test('what the store holds: charts on a link and nothing else - a first name and an allowance for each person, each stretch’s days and note, two settings and the link key; no reason field, no address of any kind, no account id, no cookie', async () => {
  const c = client();
  await c('POST', '/api/auth/register', { email: ['ivo', 'example.com'].join(AT), password: 'a long enough password' });
  const sw = await share(undefined, c);
  await sw.open(c).act({ t: 'off', id: OID(3), off: { p: PID(2), from: '2027-05-03', reason: 'Clinic', by: 'Ivo', approved: true } });
  const all = JSON.parse(store._dump());
  assert.deepStrictEqual(all.map((x) => x[0]), ['lists']);
  const dump = store._dump();
  assert.ok(!dump.includes('example.com') && !dump.includes(c.ip), 'no address of either kind');
  assert.ok(!/"reason"|"approved"|"by"|"ip"|"ua"|"Ivo"|"Clinic"/.test(dump));
  const doc = await store.get('lists', sw.id);
  assert.deepStrictEqual(Object.keys(doc).sort(), DOC_KEYS);
  assert.deepStrictEqual([doc.share, doc.v], [sw.key, 2]);
});

/* ---------------- run ---------------- */

(async () => {
  const hostApp = express();
  hostApp.set('trust proxy', 1);
  hostApp.disable('x-powered-by');
  hostApp.use('/dayoff', app);
  const server = http.createServer(hostApp).listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/dayoff`;
  let failed = 0;
  for (const t of tests) {
    try { await t.fn(); console.log(`  ok  ${t.name}`); } catch (err) { failed++; console.log(`  FAIL ${t.name}\n       ${err.stack.split('\n').slice(0, 8).join('\n       ')}`); }
  }
  server.close();
  console.log(`\n${tests.length - failed}/${tests.length} passed`);
  process.exit(failed ? 1 : 0);
})();
