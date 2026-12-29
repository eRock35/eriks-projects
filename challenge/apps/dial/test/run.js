// The rules first (text, ids and the link, numbers, dates, a meter, a
// reading, the details, where each meter stands, the spreadsheet, the
// example), then the look, the page's promises and the copy, then end to
// end against the memory store:
//   DIAL_MEMORY=1 node test/run.js   (or `npm test`)
//
// The HTTP half drives the real Express app mounted under /dial, the
// way the lab mounts it, so the parser, the headers and the limiters run
// as deployed. The server's clock is stood on one day (`clock.now`). Every
// name here is made up; phone numbers are built from pieces so no file
// carries one.

const assert = require('assert');
const fs = require('fs');
const http = require('http');
const path = require('path');
const express = require('express');

if (process.env.DIAL_MEMORY !== '1') {
  console.error('run with DIAL_MEMORY=1');
  process.exit(1);
}

const { app, store, identityStore, clock, LIMITS } = require('../server');
const C = require('../public/dial-core');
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

const VIEW_KEYS = ['cur', 'id', 'meters', 'reads', 't', 'title'];
const METER_KEYS = ['at', 'name', 'price', 'unit'];
const READ_KEYS = ['at', 'day', 'm', 'val'];

/* Meters built by hand for the rules. */
const NOW = Date.parse('2026-12-29T19:00:00Z');
const TODAY = '2026-12-29';
const MID = (n) => `m${String(n).padStart(8, '0')}`;
const RID = (n) => `r${String(n).padStart(8, '0')}`;
let seq = 0;
const ctx = () => ({ now: NOW + (++seq) * 1000, today: TODAY });
const blank = () => ({ title: 'Home', v: 0, meters: {}, reads: {} });
const apply = (doc, action) => { const c = C.act(doc, action, ctx()); return C.changed(c) ? C.patch(doc, c) : doc; };
const POWER = { name: 'Electricity', unit: 'kWh', price: 2874 };
const WATER = { name: 'Water', unit: 'm³', price: 0 };
/** Electricity read three times a month apart; water read once, six weeks ago. */
function home() {
  let d = blank();
  d = apply(d, { t: 'meter', id: MID(1), meter: POWER });
  d = apply(d, { t: 'meter', id: MID(2), meter: WATER });
  d = apply(d, { t: 'read', id: RID(1), read: { m: MID(1), val: 40849000, day: '2026-10-29' } });
  d = apply(d, { t: 'read', id: RID(2), read: { m: MID(1), val: 41120000, day: '2026-11-28' } });
  d = apply(d, { t: 'read', id: RID(3), read: { m: MID(1), val: 41432000, day: '2026-12-28' } });
  d = apply(d, { t: 'read', id: RID(4), read: { m: MID(2), val: 623000, day: '2026-11-18' } });
  return d;
}

test('text: a meter’s name and the home’s name - cleaned to one line and a length; an email address, a link, a phone or account number and markup are refused with a reason, never quietly changed', () => {
  assert.strictEqual(C.tidy(`  Night${ZW}   rate\n`), 'Night rate');
  assert.strictEqual(C.tidy(`a${RLO}b`), 'a b');
  assert.strictEqual(C.cleanTitle('  The   flat '), 'The flat');
  throwsWith(() => C.cleanTitle('x'.repeat(61)), 400, /60 characters/);
  for (const bad of ['<b>Gas</b>', `me${AT}example.com`, `me${FW_AT}example.com`, 'see www.example.com', 'https://x.example', 'meter.co', PHONE, 'Account 8500123456']) {
    throwsWith(() => C.cleanMeter({ ...POWER, name: bad }, 1), 400);
    throwsWith(() => C.cleanTitle(bad), 400);
  }
  throwsWith(() => C.cleanMeter({ ...POWER, name: 'x'.repeat(31) }, 1), 400, /30 characters/);
  assert.strictEqual(C.fold(' ELECTRICITY '), 'electricity');
});

test('ids and the link: a meter’s and a reading’s ids are safe as keys inside a document; the link is an id and a key and nothing else', () => {
  assert.ok(C.isMeterId('m0000000a') && C.isReadId('r0000000a'));
  for (const bad of ['m0000000A', 'm000000', 'r00000001', '__proto__', 'constructor', 'm00000001.price', '', null, 5, {}]) assert.ok(!C.isMeterId(bad), String(bad));
  for (const bad of ['m00000001', 'r0000000', '__proto__', 'r00000001.val', '', null]) assert.ok(!C.isReadId(bad), String(bad));
  const id = G.newListId(), key = G.newKey();
  assert.deepStrictEqual(C.parseLink(`${id}.${key}`), { id, key });
  for (const bad of ['', id, `${id}.`, `${id}.${key}x`, `${id}/${key}`, null]) assert.strictEqual(C.parseLink(bad), null);
});

test('what a meter says is whole thousandths, read by its shape: digits, thousands commas or a decimal comma, leading zeros, up to three places - never a fraction, a minus or a word; a price is whole ten-thousandths', () => {
  assert.deepStrictEqual(['12345', '012345', '12,345', '12,345.6', '12345,6', '12345.678', '0', '0.5', '99999999.999', 41432].map(C.parseVal), [12345000, 12345000, 12345000, 12345600, 12345600, 12345678, 0, 500, 99999999999, 41432000]);
  for (const bad of ['', '-5', '1.2345', '123456789', 'lots', '1e3', '12 345', '1,2345', '.5', '5.', null, undefined, {}, NaN]) assert.strictEqual(C.parseVal(bad), null, String(bad));
  assert.ok(C.isVal(0) && C.isVal(99999999999) && !C.isVal(-1) && !C.isVal(1e11) && !C.isVal(1.5) && !C.isVal('5') && !C.isVal([5]) && !C.isVal(NaN));
  assert.deepStrictEqual([12345600, 312000, 250, 0, 41432000, 1000].map(C.showVal), ['12,345.6', '312', '0.25', '0', '41,432', '1']);
  for (let n = 0; n <= 5000000; n += 7919) assert.strictEqual(C.parseVal(C.showVal(n)), n);
  assert.deepStrictEqual(['0.2874', '0,2874', '$1.12', '15', '', '100', '0'].map(C.parsePrice), [2874, 2874, 11200, 150000, 0, 1000000, 0]);
  for (const bad of ['-1', '0.28745', '100.0001', '1000', 'cheap', '1 2']) assert.strictEqual(C.parsePrice(bad), null, String(bad));
  assert.deepStrictEqual([2874, 11200, 150000, 5].map(C.showPrice), ['0.2874', '1.12', '15.00', '0.0005']);
  assert.ok(C.isPrice(0) && C.isPrice(1000000) && !C.isPrice(1000001) && !C.isPrice(0.5) && !C.isPrice('1'));
  // 312 units at 0.2874 is 89.67; no price, no cost.
  assert.deepStrictEqual([C.costOf(312000, 2874), C.costOf(312000, 0), C.costOf(0, 2874), C.costOf(1000, 10000)], [8967, 0, 0, 100]);
  assert.ok(!/parseFloat|Number\(form/.test(read('public/app.js')), 'the page reads numbers by their shape');
});

test('dates: a day is "2027-03-31", checked against the calendar and counted without a clock, there and back', () => {
  assert.ok(C.isDay('2027-03-31') && C.isDay('2028-02-29'));
  for (const bad of ['2027-02-29', '2027-04-31', '2027-13-01', '1999-12-31', '2100-01-01', '27-03-31', '', null, 20270331]) assert.ok(!C.isDay(bad), String(bad));
  for (const d of ['2000-01-01', '2026-12-29', '2027-01-01', '2028-02-29', '2028-03-01', '2099-12-31']) { assert.strictEqual(C.dayNo(d), Date.parse(`${d}T00:00:00Z`) / DAY, d); assert.strictEqual(C.dayOf(C.dayNo(d)), d); }
  for (let n = C.dayNo('2000-01-01'); n <= C.dayNo('2099-12-31'); n += 97) assert.strictEqual(C.dayNo(C.dayOf(n)), n);
  assert.deepStrictEqual([C.sayDay('2026-12-28'), C.sayDay('2027-03-01'), C.sayDay('x')], ['28 Dec 2026', '1 Mar 2027', '']);
});

test('a meter: a name and what it counts in are needed, a price is not; no two meters share a name; changing one keeps its place; removing it takes its readings; eight to a home', () => {
  assert.deepStrictEqual(C.cleanMeter({ ...POWER, serial: 'x', at: 9 }, 7), { ...POWER, at: 7 });
  assert.deepStrictEqual(C.cleanMeter({ name: 'Gas', unit: 'm³' }, 1), { name: 'Gas', unit: 'm³', price: 0, at: 1 });
  throwsWith(() => C.cleanMeter({ ...POWER, name: ' ' }, 1), 400, /What is it a meter for/);
  for (const unit of ['kwh', 'therms', '', null, 5, '__proto__']) throwsWith(() => C.cleanMeter({ ...POWER, unit }, 1), 400, /Pick what it counts in/);
  for (const price of [-1, 0.5, '2874', 1000001, [1], NaN]) throwsWith(() => C.cleanMeter({ ...POWER, price }, 1), 400, /A price is an amount/);
  let d = home();
  assert.ok(!C.changed(C.act(d, { t: 'meter', id: MID(1), meter: POWER }, ctx())), 'the same again writes nothing');
  throwsWith(() => C.act(d, { t: 'meter', id: MID(3), meter: { ...WATER, name: 'ELECTRICITY' } }, ctx()), 400, /already a meter with that name/);
  throwsWith(() => C.act(d, { t: 'meter', id: MID(2), meter: { ...WATER, name: 'electricity' } }, ctx()), 400, /already a meter/);
  const was = d.meters[MID(1)].at;
  d = apply(d, { t: 'meter', id: MID(1), meter: { ...POWER, name: 'Power', price: 3000 } });
  assert.deepStrictEqual(d.meters[MID(1)], { name: 'Power', unit: 'kWh', price: 3000, at: was });
  throwsWith(() => C.act(d, { t: 'meter', id: 'nope', meter: POWER }, ctx()), 400);
  const gone = C.act(d, { t: 'unmeter', id: MID(1) }, ctx());
  assert.deepStrictEqual(gone, { set: {}, del: [`meters.${MID(1)}`, `reads.${RID(1)}`, `reads.${RID(2)}`, `reads.${RID(3)}`] });
  assert.ok(!C.changed(C.act(d, { t: 'unmeter', id: MID(9) }, ctx())) && !C.changed(C.act(d, { t: 'unmeter', id: '__proto__' }, ctx())));
  let full = blank();
  for (let i = 0; i < 8; i++) full = apply(full, { t: 'meter', id: MID(i), meter: { ...POWER, name: `Meter ${i}` } });
  throwsWith(() => C.act(full, { t: 'meter', id: MID(99), meter: WATER }, ctx()), 400, /8 meters/);
  assert.deepStrictEqual(C.metersOf({ meters: { [MID(1)]: POWER, [MID(2)]: { name: '', unit: 'kWh' }, [MID(3)]: { name: 'x', unit: 'volts' }, nope: POWER, [MID(4)]: null, [MID(5)]: { name: 'y', unit: 'L', price: 'free' } } }).map((m) => [m.id, m.price]), [[MID(1), 2874], [MID(5), 0]]);
  throwsWith(() => C.act(d, { t: 'nope' }, ctx()), 400, /not something this list can do/);
});

test('a reading: which meter, the number and the day; a meter only goes up, so a number under the reading before it - or over the one after - is refused in words; the same number as before is fine; a day that has not happened is not', () => {
  const d = home();
  const at = (val, day, id) => C.act(d, { t: 'read', id: id || RID(9), read: { m: MID(1), val, day } }, { now: 5, today: TODAY });
  assert.deepStrictEqual(at(41500000, '2026-12-29'), { set: { [`reads.${RID(9)}`]: { m: MID(1), val: 41500000, day: '2026-12-29', at: 5 } }, del: [] });
  throwsWith(() => at(41431999, '2026-12-29'), 400, /lower than the reading on 28 Dec 2026 \(41,432\)\. A meter only goes up - check the digits\. If the meter was replaced, add the new one as its own meter\./);
  assert.ok(C.changed(at(41432000, '2026-12-29')), 'nothing used is a reading too');
  throwsWith(() => at(41120001, '2026-11-10'), 400, /higher than the reading on 28 Nov 2026 \(41,120\), which came after it/);
  throwsWith(() => at(40848999, '2026-11-10'), 400, /lower than the reading on 29 Oct 2026/);
  assert.ok(C.changed(at(41000000, '2026-11-10')), 'a reading can be filled in between two others');
  assert.ok(C.changed(at(100, '2026-01-01')), 'and before the first');
  // Tomorrow is allowed (a phone ahead of the server); the day after is not.
  assert.ok(C.changed(at(41500000, '2026-12-30')));
  throwsWith(() => at(41500000, '2026-12-31'), 400, /has not happened yet/);
  for (const val of [-1, 1.5, '41500', null, 1e11, [5]]) throwsWith(() => at(val, '2026-12-29'), 400, /What does the meter say/);
  for (const day of ['today', '2026-02-30', 5, null, '']) throwsWith(() => at(41500000, day), 400, /Which day was it read/);
  throwsWith(() => C.act(d, { t: 'read', id: RID(9), read: { m: MID(7), val: 5, day: TODAY } }, ctx()), 400, /not on the list any more/);
  throwsWith(() => C.act(d, { t: 'read', id: RID(9), read: { m: '__proto__', val: 5, day: TODAY } }, ctx()), 400, /Which meter/);
  throwsWith(() => C.act(d, { t: 'read', id: 'x', read: { m: MID(1), val: 5, day: TODAY } }, ctx()), 400);
  assert.ok(!C.changed(at(1, '2026-12-29', RID(3))), 'the same tap twice writes once');
  // The other meter's readings do not bound this one.
  assert.ok(C.changed(C.act(d, { t: 'read', id: RID(9), read: { m: MID(2), val: 623000, day: TODAY } }, ctx())));
});

test('one reading a meter a day: a second that day replaces the first (and must still fit between its neighbours); removing a reading; 1,200 to a home', () => {
  const d = home();
  const again = C.act(d, { t: 'read', id: RID(9), read: { m: MID(1), val: 41440500, day: '2026-12-28' } }, { now: 5, today: TODAY });
  assert.deepStrictEqual(again, { set: { [`reads.${RID(9)}`]: { m: MID(1), val: 41440500, day: '2026-12-28', at: 5 } }, del: [`reads.${RID(3)}`] });
  assert.ok(!C.changed(C.act(d, { t: 'read', id: RID(9), read: { m: MID(1), val: 41432000, day: '2026-12-28' } }, ctx())), 'the same number that day changes nothing');
  throwsWith(() => C.act(d, { t: 'read', id: RID(9), read: { m: MID(1), val: 41000000, day: '2026-12-28' } }, ctx()), 400, /lower than the reading on 28 Nov 2026/);
  const next = C.patch(d, again);
  assert.deepStrictEqual(C.readsOf(next).filter((r) => r.m === MID(1)).map((r) => r.val), [40849000, 41120000, 41440500]);
  const gone = C.act(d, { t: 'unread', id: RID(2) }, ctx());
  assert.deepStrictEqual(gone, { set: {}, del: [`reads.${RID(2)}`] });
  assert.ok(!C.changed(C.act(d, { t: 'unread', id: RID(99) }, ctx())) && !C.changed(C.act(d, { t: 'unread', id: 'constructor' }, ctx())));
  const reads = {}; for (let i = 0; i < 1200; i++) reads[RID(i)] = { m: MID(1), val: i, day: C.dayOf(C.dayNo('2020-01-01') + i), at: i + 1 };
  const full = { meters: { [MID(1)]: POWER }, reads };
  throwsWith(() => C.act(full, { t: 'read', id: RID(5000), read: { m: MID(1), val: 5000, day: '2026-12-01' } }, ctx()), 400, /1200 readings/);
  assert.ok(C.changed(C.act(full, { t: 'read', id: RID(5000), read: { m: MID(1), val: 1199500, day: C.dayOf(C.dayNo('2020-01-01') + 1199) } }, ctx())), 'a full home can still replace a day’s reading');
  // Stored readings are read back strictly.
  const odd = { meters: { [MID(1)]: POWER }, reads: { [RID(1)]: { m: MID(1), val: 5, day: '2026-01-01' }, [RID(2)]: { m: MID(7), val: 5, day: '2026-01-01' }, [RID(3)]: { m: MID(1), val: '5', day: '2026-01-02' }, [RID(4)]: { m: MID(1), val: 5, day: 'soon' }, nope: { m: MID(1), val: 5, day: '2026-01-03' }, [RID(5)]: null } };
  assert.deepStrictEqual(C.readsOf(odd).map((r) => r.id), [RID(1)]);
});

test('the details: the home’s name and one of four money signs; the same again writes nothing', () => {
  let d = blank();
  assert.deepStrictEqual(C.act(d, { t: 'details', title: ' The flat ', cur: '£' }, ctx()), { set: { title: 'The flat', cur: '£' }, del: [] });
  d = apply(d, { t: 'details', title: 'The flat', cur: '£' });
  assert.ok(!C.changed(C.act(d, { t: 'details', title: 'The flat', cur: '£' }, ctx())));
  assert.deepStrictEqual(C.act(d, { t: 'details', title: '', cur: '' }, ctx()).set, { title: 'Home', cur: '' });
  for (const cur of ['USD', '¥', 5, null, '<']) throwsWith(() => C.act(d, { t: 'details', title: 'x', cur }, ctx()), 400, /Pick one of the signs/);
  throwsWith(() => C.act(d, { t: 'details', title: '<b>' }, ctx()), 400);
});

test('where each meter stands, worked out on every read and never stored: what was used between the last two readings, the days, the rate a day, about what it cost, more or less than the time before, the whole span, and a meter nobody has read for over 35 days', () => {
  const d = home();
  const p = C.plan(d, TODAY);
  const [e, w] = p.meters;
  assert.deepStrictEqual([e.last.used, e.last.days, e.last.perDay, e.last.cost, e.last.val, e.since, e.late, e.count], [312000, 30, 10400, 8967, 41432000, 1, false, 3]);
  // 271 in 30 days is 9.033 a day; 10.4 is 15% more.
  assert.strictEqual(e.change, 15);
  assert.deepStrictEqual(e.span, { used: 583000, days: 60, from: '2026-10-29', perDay: 9717, cost: 16755 });
  assert.deepStrictEqual([w.last.first, w.last.used, w.since, w.late, w.change, w.span], [true, 0, 41, true, null, null]);
  assert.deepStrictEqual([p.count, p.reads, p.late, p.full, p.cur], [2, 4, 1, false, '$']);
  assert.deepStrictEqual(p.rows.map((r) => [r.day, r.name, r.first, r.used]), [['2026-12-28', 'Electricity', false, 312000], ['2026-11-28', 'Electricity', false, 271000], ['2026-11-18', 'Water', true, 0], ['2026-10-29', 'Electricity', true, 0]], 'newest first');
  // The edge of "late": 35 days is not, 36 is.
  const one = (day) => C.plan({ meters: { [MID(1)]: POWER }, reads: { [RID(1)]: { m: MID(1), val: 5, day } } }, TODAY).meters[0];
  assert.deepStrictEqual([one('2026-11-24').late, one('2026-11-23').late, one('2026-11-23').since], [false, true, 36]);
  // Two readings: no "time before" to compare with. No readings: nothing at all.
  let two = apply(apply(apply(blank(), { t: 'meter', id: MID(1), meter: WATER }), { t: 'read', id: RID(1), read: { m: MID(1), val: 612000, day: '2026-08-18' } }), { t: 'read', id: RID(2), read: { m: MID(1), val: 623000, day: '2026-11-18' } });
  const c = C.plan(two, TODAY).meters[0];
  assert.deepStrictEqual([c.last.used, c.last.days, c.last.perDay, c.last.cost, c.change], [11000, 92, 120, 0, null]);
  const none = C.plan(apply(blank(), { t: 'meter', id: MID(1), meter: WATER }), TODAY).meters[0];
  assert.deepStrictEqual([none.last, none.since, none.late, none.span, none.count], [null, null, false, null, 0]);
  // Less than before is a negative change; a flat stretch before gives none.
  two = apply(two, { t: 'read', id: RID(3), read: { m: MID(1), val: 625000, day: '2026-12-28' } });
  assert.strictEqual(C.plan(two, TODAY).meters[0].change, -58);
  assert.strictEqual(C.plan(d, 'not a day').meters[0].since, null);
  assert.ok(!/"used"|"perDay"|"cost"|"days"|"late"/.test(JSON.stringify(d)), 'nothing derived is in the document');
});

test('the spreadsheet: every reading oldest first, with what was used since the one before, the days, the rate and the cost as plain numbers; a name that would start a formula is made safe', () => {
  const lines = C.csv(home(), TODAY).split('\r\n');
  assert.strictEqual(lines[0], 'Date,Meter,Reading,Unit,Used since the last reading,Days,Used a day,About what it cost');
  assert.deepStrictEqual(lines.slice(1, 5), ['2026-10-29,Electricity,40849,kWh,,,,', '2026-11-18,Water,623,m³,,,,', '2026-11-28,Electricity,41120,kWh,271,30,9.033,77.89', '2026-12-28,Electricity,41432,kWh,312,30,10.4,89.67']);
  assert.strictEqual(lines.length, 6);
  assert.deepStrictEqual(['=SUM(A1)', '+1', '-1', `${AT}x`, 'a,b', 'say "hi"', 'plain'].map(C.cell), ["'=SUM(A1)", "'+1", "'-1", `'${AT}x`, '"a,b"', '"say ""hi"""', 'plain']);
  let d = apply(blank(), { t: 'meter', id: MID(1), meter: { name: '=Night, "cheap" rate', unit: 'kWh', price: 0 } });
  d = apply(d, { t: 'read', id: RID(1), read: { m: MID(1), val: 1234567890, day: '2026-12-01' } });
  d = apply(d, { t: 'read', id: RID(2), read: { m: MID(1), val: 1236000000, day: '2026-12-11' } });
  assert.strictEqual(C.csv(d, TODAY).split('\r\n')[2], '2026-12-11,"\'=Night, ""cheap"" rate",1236000,kWh,1432.11,10,143.211,');
  assert.strictEqual(C.csv(blank(), TODAY), 'Date,Meter,Reading,Unit,Used since the last reading,Days,Used a day,About what it cost\r\n');
});

test('what the page is sent: the list and its version - never the link key; a list on a link is kept 800 days after its last change', () => {
  const v = C.view({ ...home(), id: G.newListId(), share: G.newKey(), v: 7, createdAt: 'x', updatedAt: 'y' });
  assert.deepStrictEqual(Object.keys(v).sort(), VIEW_KEYS);
  assert.strictEqual(v.t, '7');
  assert.ok(!JSON.stringify(v).includes('share'));
  assert.deepStrictEqual([Object.keys(v.meters[MID(1)]).sort(), Object.keys(v.reads[RID(1)]).sort()], [METER_KEYS, READ_KEYS]);
  assert.deepStrictEqual([C.view({ title: 5, meters: 'x', v: 'x' }).title, C.view({}).t, C.view({}).cur, C.view({}).meters], ['Home', '0', '$', {}]);
  assert.ok(!C.expired({ updatedAt: new Date(NOW - 800 * DAY).toISOString() }, NOW));
  assert.ok(C.expired({ updatedAt: new Date(NOW - 800 * DAY - 1).toISOString() }, NOW));
  assert.ok(C.expired({}, NOW) && C.expired({ updatedAt: 'never' }, NOW));
});

test('putting a list a phone already holds on a link: its name, sign, meters and readings are cleaned on the way in; a reading must belong to a meter that is there, one a meter a day, and each meter must still only go up; nothing else posted is read', () => {
  const held = C.view(home());
  const d = C.cleanList({ ...held, share: 'x', v: 9, id: 'mine', owner: 'me' }, NOW);
  assert.deepStrictEqual(Object.keys(d).sort(), ['cur', 'meters', 'reads', 'title']);
  assert.deepStrictEqual([Object.keys(d.meters).length, Object.keys(d.reads).length, d.reads[RID(1)].at, d.cur], [2, 4, held.reads[RID(1)].at, '$']);
  assert.deepStrictEqual(C.cleanList({}, NOW), { title: 'Home', cur: '$', meters: {}, reads: {} });
  const M = { [MID(1)]: POWER };
  throwsWith(() => C.cleanList({ meters: { nope: POWER } }, NOW), 400);
  throwsWith(() => C.cleanList({ meters: { [MID(1)]: { ...POWER, name: '<b>' } } }, NOW), 400);
  throwsWith(() => C.cleanList({ cur: 'BTC' }, NOW), 400);
  throwsWith(() => C.cleanList({ title: `x${AT}y.example` }, NOW), 400);
  throwsWith(() => C.cleanList({ meters: M, reads: { [RID(1)]: { m: MID(2), val: 5, day: TODAY } } }, NOW), 400);
  throwsWith(() => C.cleanList({ meters: M, reads: { nope: { m: MID(1), val: 5, day: TODAY } } }, NOW), 400);
  throwsWith(() => C.cleanList({ meters: M, reads: { [RID(1)]: { m: MID(1), val: 5, day: '2026-12-01' }, [RID(2)]: { m: MID(1), val: 6, day: '2026-12-01' } } }, NOW), 400);
  throwsWith(() => C.cleanList({ meters: M, reads: { [RID(1)]: { m: MID(1), val: 9, day: '2026-12-01' }, [RID(2)]: { m: MID(1), val: 6, day: '2026-12-02' } } }, NOW), 400);
  assert.ok(C.cleanList({ meters: M, reads: { [RID(1)]: { m: MID(1), val: 6, day: '2026-12-01' }, [RID(2)]: { m: MID(1), val: 6, day: '2026-12-02' } } }, NOW));
  throwsWith(() => C.cleanList({ meters: Object.fromEntries(Array.from({ length: 9 }, (_, i) => [MID(i), { ...POWER, name: `M${i}` }])) }, NOW), 400, /8 meters/);
  throwsWith(() => C.cleanList({ meters: M, reads: Object.fromEntries(Array.from({ length: 1201 }, (_, i) => [RID(i), { m: MID(1), val: i, day: C.dayOf(C.dayNo('2020-01-01') + i) }])) }, NOW), 400, /1200 readings/);
});

test('no clock and no dice in the rules: "now", today and every id are handed in', () => {
  const src = read('public/dial-core.js').replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.ok(!/Date\.now|Math\.random|new Date\(|Date\.UTC|crypto|performance\.now/.test(src));
  const l = home();
  assert.deepStrictEqual(C.plan(l, TODAY), C.plan(l, TODAY));
  assert.notStrictEqual(C.plan(l, '2027-06-01').meters[0].late, C.plan(l, TODAY).meters[0].late);
});

test('the example: built by the same rules with no dice; three meters and eleven readings - electricity up 15% a day, gas up 34%, and a water meter nobody has read for 41 days - so there is something to see', () => {
  const d = D.make(NOW);
  assert.deepStrictEqual(D.make(NOW), d);
  const t = Object.values(d.reads).map((r) => r.day).sort().pop();
  const today = C.dayOf(C.dayNo(t) + 1);
  assert.deepStrictEqual(C.cleanList(C.view(d), NOW), { title: 'The flat', cur: '$', meters: d.meters, reads: d.reads });
  const p = C.plan(d, today);
  assert.deepStrictEqual([p.count, p.reads, p.late], [3, 11, 1]);
  assert.deepStrictEqual(p.meters.map((c) => [c.name, c.last.used, c.last.days, c.last.perDay, c.last.cost, c.change, c.since, c.late]), [['Electricity', 312000, 30, 10400, 8967, 15, 1, false], ['Gas', 110700, 30, 3690, 12398, 34, 1, false], ['Water', 11000, 92, 120, 0, null, 41, true]]);
  assert.ok(!/Math\.random|Date\.now/.test(read('public/demo.js')));
});

test('every text colour holds 4.5:1 on its surface in both themes; the lab card’s two colours hold white text, stand 20+ in CIE Lab from the cards that demand it and are the farthest left from every other card (11.6+) and its emoji is on no other card - drop #107 on 2026-12-29; 44px targets; motion only when asked for; no gradients', () => {
  const css = read('public/app.css');
  const tokens = (block) => Object.fromEntries([...block.matchAll(/--([a-z0-9-]+):\s*(#[0-9a-f]{6})/gi)].map((m) => [m[1], m[2].toLowerCase()]));
  const light = tokens(css.slice(css.indexOf(':root {'), css.indexOf('@media (prefers-color-scheme: dark)')));
  const darkBlock = css.slice(css.indexOf(':root[data-theme="dark"]'));
  const dark = tokens(darkBlock.slice(0, darkBlock.indexOf('}')));
  assert.deepStrictEqual(tokens(css.slice(css.indexOf('@media (prefers-color-scheme: dark)'), css.indexOf(':root[data-theme="dark"]'))), dark, 'both dark blocks agree');
  assert.deepStrictEqual([light.bg, dark.bg, light.accent, dark.accent], ['#ffffff', '#000000', '#001a76', '#c3ccf5']);
  for (const [name, t] of [['light', light], ['dark', dark]]) {
    const ok = (fg, bg, min) => assert.ok(ratio(t[fg], t[bg]) >= (min || 4.5), `${name} ${fg} on ${bg}: ${ratio(t[fg], t[bg]).toFixed(2)}`);
    for (const fg of ['text', 'muted', 'link']) for (const bg of ['bg', 'card2', 'sheet']) ok(fg, bg);
    ok('accent-ink', 'accent'); ok('link', 'accent-bg'); ok('text', 'accent-bg'); ok('bg', 'text'); ok('accent', 'bg'); ok('accent', 'sheet');
    for (const k of ['good', 'warn', 'bad']) { ok(k, `${k}-bg`); ok(k, 'bg'); ok(k, 'sheet'); }
    ok('brand', 'bg', 3); ok('line2', 'bg', 1.3);
  }
  const LAB = require('../../../lab');
  const lab = LAB.get('dial');
  assert.ok(lab, 'Dial is in lab.js');
  assert.deepStrictEqual([lab.dropped, lab.status, lab.onAsk, LAB.APPS.indexOf(lab) + 1], ['2026-12-29', 'testing', undefined, 107]);
  assert.deepStrictEqual([lab.color, lab.color2, light.brand], ['#001a76', '#cc427a', '#001a76']);
  assert.ok(ratio('#ffffff', lab.color) >= 4.5 && ratio('#ffffff', lab.color2) >= 4.5, 'the lab card colours hold white text');
  // 20+ from each card whose own test demands 20 of every other card, and
  // 11.6+ from every other card that existed when Dial dropped: these
  // are the farthest there were. A later card answers for its own distance.
  const STRICT = ['snug', 'ladle', 'spotted', 'reset', 'trek', 'stars', 'punch', 'arrivals', 'baste', 'doorbuster'];
  const mineAt = LAB.APPS.indexOf(lab);
  const VS = String.fromCharCode(0xFE0F);
  LAB.APPS.forEach((a, i) => {
    if (a.slug === 'dial') return;
    assert.notStrictEqual(a.emoji.split(VS).join(''), lab.emoji.split(VS).join(''), `${a.slug} has the same emoji`);
    if (i > mineAt) return;
    const min = STRICT.includes(a.slug) ? 20 : 11.6;
    for (const c of [a.color, a.color2]) for (const mine of [lab.color, lab.color2]) assert.ok(labDist(mine, c) >= min, `${mine} is ${labDist(mine, c).toFixed(1)} from ${a.slug}'s ${c}`);
  });
  // What the comment in lab.js says was measured.
  assert.ok([LAB.get('shred').color, LAB.get('shred').color2].some((c) => labDist(lab.color, c).toFixed(2) === '11.61'));
  assert.ok([LAB.get('takeback').color, LAB.get('takeback').color2].some((c) => labDist(lab.color2, c).toFixed(2) === '11.64'));
  assert.deepStrictEqual([ratio('#ffffff', lab.color).toFixed(2), ratio('#ffffff', lab.color2).toFixed(2)], ['14.90', '4.54']);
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
  for (const f of ['public/app.css', 'public/app.js', 'public/index.html', 'public/dial-core.js', 'public/demo.js', 'public/manifest.webmanifest', 'public/icon.svg', 'server.js', 'lib/lists.js', 'lib/store.js', 'package.json']) assert.ok(!/kitty|unspent|petty|2e1e3e|d9c8ec|da3c26|\bunent\b|brought forward/i.test(read(f)), `${f} still talks about the app it was built from`);
});

test('the page’s promises: no inline script, handler or style attribute anywhere; every script and style is this app’s own and relative; the verify banner is wired; the link’s key travels in a header and leaves the address bar; every name is escaped; every button the page draws has a handler, every form a reader, and every action it sends has a rule', () => {
  const html = read('public/index.html');
  assert.ok(!/<script(?![^>]*\bsrc=)/i.test(html), 'an inline script');
  assert.ok(!/\son[a-z]+\s*=/i.test(html) && !/\sstyle\s*=/i.test(html) && !/<style/i.test(html));
  const srcs = [...html.matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]);
  assert.deepStrictEqual(srcs, ['dial-core.js', 'demo.js', 'verify-banner.js', 'app.js']);
  assert.ok(html.includes('<script src="verify-banner.js" data-mount="api/auth" defer></script>'));
  for (const m of html.replace(/<!-- lab:og[\s\S]*?\/lab:og -->/, '').matchAll(/(?:href|src)="([^"]+)"/g)) assert.ok(!/^(https?:)?\/\//.test(m[1]) && !m[1].startsWith('/'), `${m[1]} is not relative`);
  for (const f of [...srcs, 'app.css', 'icon.svg', 'manifest.webmanifest']) assert.ok(fs.existsSync(path.join(ROOT, 'public', f)), `${f} does not exist`);
  assert.ok(html.includes('<title>Dial - your meter readings</title>'));
  const js = read('public/app.js');
  assert.ok(!/style\s*=|\.style\.|setAttribute\('style|\son[a-z]+=|<script/i.test(js), 'the page writes a style or a handler');
  assert.ok(!/geolocation|getUserMedia|Notification|navigator\.contacts|eval\(|new Function|MediaRecorder|document\.cookie/.test(js));
  assert.ok(js.includes("const BASE = location.pathname.replace(/[^/]*$/, '');") && js.includes('fetch(BASE + url'));
  assert.ok(!/fetch\(['"]\//.test(js), 'a URL that is not relative to BASE');
  assert.ok(js.includes("headers['X-Dial-Link'] = state.share.key"));
  assert.ok(js.indexOf("history.replaceState(null, '', location.pathname + location.search);") < js.indexOf('await takeLink(link);'));
  assert.ok(!/api\/l\/[^`'"]*\.key/.test(js), 'the key is never put in a URL the server sees');
  // Everything drawn from the list is escaped.
  for (const raw of ['${c.name}', '${r.name}', '${c.unit}', '${r.unit}', '>${state.doc.title}<', '"${state.doc.title}"', '${Core.sayDay(']) assert.ok(!js.replace(/toast\([^\n]*\);/g, '').includes(raw), `${raw} is drawn unescaped`);
  // An answer that arrives after the page moved on (the example opened) is dropped.
  assert.strictEqual((js.match(/if \(state\.share !== sh\) return/g) || []).length, 4);
  // Every data-act the page writes has a handler, and every handler is used.
  const acts = new Set([...(html + js).matchAll(/data-act="([a-z-]+)"/g)].map((m) => m[1]));
  const block = js.slice(js.indexOf('const acts = {'), js.indexOf("document.addEventListener('click'"));
  const handled = new Set([...block.matchAll(/^ {4}(?:async )?'?([a-z-]+)'?\(/gm)].map((m) => m[1]));
  assert.strictEqual(acts.size, 20, [...acts].join());
  for (const a of acts) assert.ok(handled.has(a), `nothing handles data-act="${a}"`);
  for (const a of handled) assert.ok(acts.has(a), `a handler nothing calls: ${a}`);
  const forms = new Set([...js.matchAll(/data-form="([a-z]+)"/g)].map((m) => m[1]));
  assert.deepStrictEqual([...forms].sort(), ['details', 'meter', 'read']);
  assert.ok(js.includes('const forms = { meter: submitMeter, read: submitRead, details: submitDetails };'));
  // Every action the page sends is one the door knows - and it sends them all.
  const core = read('public/dial-core.js');
  const sent = new Set([...js.matchAll(/\{ t: '([a-z]+)'/g)].map((m) => m[1]));
  assert.deepStrictEqual([...sent].sort(), ['details', 'meter', 'read', 'unmeter', 'unread']);
  for (const t of sent) assert.ok(core.includes(`a.t === '${t}'`), `no rule for ${t}`);
  assert.strictEqual((core.match(/a\.t === '[a-z]+'/g) || []).length, sent.size, 'a rule the page never uses');
  const tabs = [...html.matchAll(/data-act="tab" data-tab="([a-z]+)"/g)].map((m) => m[1]);
  assert.deepStrictEqual(tabs, ['meters', 'reads', 'more', 'meters', 'reads', 'more']);
  assert.ok(js.includes("state.tab === 'reads' ? readsPage(p) : state.tab === 'more' ? morePage(p) : metersPage(p)"));
  // The page has a box for a reading, a day and a price - and none for an account, an address or a supplier.
  const inputs = [...js.matchAll(/<(?:input|select)[^>]* name="([a-z]+)"/g)].map((m) => m[1]);
  assert.deepStrictEqual([...new Set(inputs)].sort(), ['cur', 'day', 'name', 'price', 'title', 'unit', 'val']);
  // Today is this phone's own calendar day, not UTC's; the spreadsheet is made on the phone.
  assert.ok(js.includes('d.getFullYear()') && !/toISOString\(\)\.slice\(0, 10\)/.test(js));
  assert.ok(js.includes("new Blob([text], { type: 'text/csv' })") && js.includes('Core.csv(state.doc, today())') && !/FormData|\.upload/.test(js));
  // Every class the page writes exists in the stylesheet.
  const css = read('public/app.css');
  const classes = new Set([...js.matchAll(/class="([a-z0-9 -]+)"/g)].flatMap((m) => m[1].split(' ')).filter(Boolean));
  assert.ok(classes.size >= 40, String(classes.size));
  for (const c of [...classes, 'sheet', 'toast', 'tabbar', 'topnav', 'vh']) assert.ok(new RegExp(`\\.${c}[ .{:,\\[>+]`).test(css), `.${c} has no style`);
  assert.ok(js.includes("document.visibilityState === 'visible' && !sheetOpen() && state.tab !== 'more') refresh(true); }, 20000);"));
  const man = JSON.parse(read('public/manifest.webmanifest'));
  assert.deepStrictEqual([man.start_url, man.name], ['./', 'Dial']);
});

test('the copy and the switches: no model is called and none is claimed; the page says what is kept, that it does not read the meter or tell the supplier, and that the cost is a guide and not the bill; the memory switch is refused on Cloud Run; the notes carry no address or session link', () => {
  const pkg = JSON.parse(read('package.json'));
  assert.deepStrictEqual(Object.keys(pkg.dependencies).sort(), ['@google-cloud/firestore', '@simplewebauthn/server', 'express']);
  assert.ok(pkg.scripts.test.includes('REQUIRE_VERIFIED_FOR_FREE_AI=0') && pkg.scripts.test.includes('DIAL_MEMORY=1'));
  const server = read('server.js');
  assert.ok(!/anthropic|claude|openai|messages\.create|FAKE_AI/i.test(server.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '')), 'the server has no model client');
  assert.ok(!/requireBudget|recordUsage/.test(server));
  const page = read('public/app.js') + read('public/index.html');
  assert.ok(page.includes('Free, no sign-in, no AI.') && page.includes('No email, no account, no AI, no address, and nothing about who opened it.'));
  // It keeps what is typed: it never reads a meter, talks to a supplier, predicts a bill or promises a saving.
  assert.ok(!/\bAI-powered|smart suggestions|we use AI|powered by|guaranteed|smart meter|we(’|')ll submit|submits? your reading|your bill will be|predict|forecast|save you|you(’|')ll save|we(’|')ll remind|notify you|carbon/i.test(page), 'it does not promise what it cannot do');
  assert.ok(page.includes('it does not read your meter, send anything to your supplier, or know your tariff'));
  assert.ok(page.includes('Dial does not read your meter and sends nothing to your supplier: giving them a reading is still for you to do.'));
  assert.ok(page.includes('A real bill adds standing charges and taxes, and may charge different prices at different times - so treat it as a guide, and the bill as the bill.'));
  assert.ok(page.includes('Anyone with it can see every reading and add or remove one'));
  assert.ok(page.includes('deleted 800 days after it was last changed') && page.includes('Until you put it on a link, all of it stays on this phone.'));
  // Every cost on the page is "about".
  for (const m of read('public/app.js').matchAll(/\$\{money\(([a-z.]+cost)\)\}/gi)) { const i = m.index; assert.ok(/about (<span class="num">)?$/.test(read('public/app.js').slice(Math.max(0, i - 30), i)), `a cost with no "about": ${m[0]}`); }
  assert.deepStrictEqual([C.LIMITS.keepDays, C.LIMITS.lateDays, C.LIMITS.meters, C.LIMITS.reads], [800, 35, 8, 1200]);
  const store = read('lib/store.js');
  assert.ok(store.includes("if (MEMORY && process.env.K_SERVICE)") && store.includes("process.env.DIAL_COLLECTION_PREFIX"));
  const md = read('CLAUDE.md');
  for (const need of ['No model', '800 days', 'X-Dial-Link', 'Not built, on purpose', 'everyday', 'only goes up', 'Duly', 'Snug', 'thousandths', '`fits`', 'not the bill']) assert.ok(md.includes(need), `CLAUDE.md does not mention ${need}`);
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
// The server stands on the evening of Tuesday, December 29, 2026.
let tick = 0;
clock.now = () => NOW + (++tick);
const GONE = 'This list isn’t here any more. It may have been deleted, or the link was switched off.';
const H = 'X-Dial-Link';
const LIST = (over) => ({ title: 'The flat', cur: '$', meters: { [MID(1)]: POWER }, reads: { [RID(1)]: { m: MID(1), val: 40849000, day: '2026-10-29' }, [RID(2)]: { m: MID(1), val: 41120000, day: '2026-11-28' } }, ...(over || {}) });
/** A phone puts its list on a link; `open` is any phone that holds the link. */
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
const DOC_KEYS = ['createdAt', 'cur', 'id', 'meters', 'reads', 'share', 'title', 'updatedAt', 'v'];

test('signed out: the page, its headers and the health check answer; nothing needs an account; an unknown API path is a JSON 404', async () => {
  const c = client();
  const page = await c('GET', '/');
  assert.strictEqual(page.status, 200);
  assert.ok(page.text.includes('<title>Dial - your meter readings</title>'));
  assert.strictEqual(page.headers.get('content-security-policy'), "script-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'self' https://strongtechnicalconsulting.com https://www.strongtechnicalconsulting.com");
  assert.strictEqual(page.headers.get('x-content-type-options'), 'nosniff');
  assert.strictEqual(page.headers.get('referrer-policy'), 'no-referrer');
  assert.strictEqual(page.headers.get('x-powered-by'), null);
  for (const f of ['app.js', 'app.css', 'dial-core.js', 'demo.js', 'verify-banner.js', 'icon.svg', 'manifest.webmanifest']) assert.strictEqual((await c('GET', `/${f}`)).status, 200, f);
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
  assert.strictEqual((await c('POST', '/api/lists', LIST(), { 'Sec-Fetch-Site': 'same-origin', Origin: base.replace(/\/dial$/, '') })).status, 200);
  const sw = await share();
  assert.strictEqual((await client()('DELETE', `/api/l/${sw.id}`, undefined, { [H]: sw.key, 'Sec-Fetch-Site': 'cross-site' })).status, 403);
  assert.strictEqual((await sw.open().get()).status, 200);
});

test('putting a list on a link: no account; the phone sends what it holds and is answered once with the id and key; what is stored is the cleaned list and nothing else that was posted; a full one fits in one request', async () => {
  const c = client();
  const r = await c('POST', '/api/lists', { ...LIST(), share: 'A'.repeat(22), v: 50, id: 'mine', createdAt: 'x', owner: { name: 'x' }, meters: { [MID(1)]: { ...POWER, serial: 'S1', supplier: 'x' } }, reads: { [RID(1)]: { m: MID(1), val: 41120000, day: '2026-11-28', by: 'x' } } });
  assert.strictEqual(r.status, 200, r.text);
  assert.ok(C.isListId(r.data.id) && C.isKey(r.data.key) && r.data.key !== 'A'.repeat(22));
  assert.strictEqual(r.headers.get('cache-control'), 'no-store');
  assert.strictEqual(r.headers.get('x-robots-tag'), 'noindex, nofollow');
  assert.deepStrictEqual(Object.keys(r.data.g).sort(), VIEW_KEYS);
  const doc = await store.get('lists', r.data.id);
  assert.deepStrictEqual(Object.keys(doc).sort(), DOC_KEYS);
  assert.deepStrictEqual([Object.keys(doc.meters[MID(1)]).sort(), Object.keys(doc.reads[RID(1)]).sort()], [METER_KEYS, READ_KEYS]);
  assert.strictEqual(r.set.length, 0, 'no cookie is set: the link is the only key');
  const e = await client()('POST', '/api/lists', {});
  assert.deepStrictEqual([e.status, e.data.g.title, Object.keys(e.data.g.meters).length, e.data.g.cur], [200, 'Home', 0, '$']);
  const demo = await client()('POST', '/api/lists', C.view(D.make(NOW)));
  assert.deepStrictEqual([demo.status, Object.keys(demo.data.g.meters).length, Object.keys(demo.data.g.reads).length], [200, 3, 11]);
  const meters = {}; for (let i = 0; i < 8; i++) meters[MID(i)] = { name: `A meter with a thirty-letter ${i}`, unit: 'units', price: 1000000 };
  const reads = {}; for (let i = 0; i < 1200; i++) reads[RID(i)] = { m: MID(i % 8), val: 90000000000 + i, day: C.dayOf(C.dayNo('2024-01-01') + Math.floor(i / 8)), at: NOW + i };
  const max = await client()('POST', '/api/lists', { title: 'x'.repeat(60), cur: '£', meters, reads });
  assert.deepStrictEqual([max.status, Object.keys(max.data.g.meters).length, Object.keys(max.data.g.reads).length], [200, 8, 1200]);
  const bad = await client()('POST', '/api/lists', LIST({ title: `mail me ${['x', 'example.com'].join(AT)}` }));
  assert.deepStrictEqual([bad.status, /email/.test(bad.data.error)], [400, true]);
  assert.strictEqual((await client()('POST', '/api/lists', LIST({ reads: { [RID(1)]: { m: MID(1), val: 9, day: '2026-12-01' }, [RID(2)]: { m: MID(1), val: 8, day: '2026-12-02' } } }))).status, 400, 'a meter cannot arrive going down');
});

test('two phones, one list: the second opens the link and adds a reading, the first sees it on the next read; "since" answers "same" when nothing moved; a reading under the last one is refused whoever sends it; the server knows what day it is', async () => {
  const sw = await share();
  const a = sw.open(), b = sw.open();
  const first = await b.get();
  assert.deepStrictEqual([first.status, Object.keys(first.data.g.reads).length, first.data.g.t, first.data.g.cur], [200, 2, '1', '$']);
  assert.deepStrictEqual((await b.get('?since=1')).data, { same: true, t: '1' });
  const add = await b.act({ t: 'read', id: RID(3), read: { m: MID(1), val: 41432000, day: '2026-12-28', at: 5 } });
  assert.deepStrictEqual([add.status, add.data.g.reads[RID(3)].val, add.data.g.t], [200, 41432000, '2']);
  assert.ok(add.data.g.reads[RID(3)].at > NOW, 'the server’s time, not the page’s');
  const p = C.plan((await a.get('?since=1')).data.g, TODAY);
  assert.deepStrictEqual([p.meters[0].last.used, p.meters[0].last.cost], [312000, 8967]);
  assert.strictEqual((await b.act({ t: 'read', id: RID(3), read: { m: MID(1), val: 41432000, day: '2026-12-28' } })).data.g.t, '2', 'the same tap again changes nothing');
  const low = await a.act({ t: 'read', id: RID(4), read: { m: MID(1), val: 41400000, day: TODAY } });
  assert.deepStrictEqual([low.status, /lower than the reading on 28 Dec 2026 \(41,432\)/.test(low.data.error)], [400, true]);
  const future = await a.act({ t: 'read', id: RID(4), read: { m: MID(1), val: 41500000, day: '2027-01-05' } });
  assert.deepStrictEqual([future.status, /has not happened yet/.test(future.data.error)], [400, true]);
  // Both phones read the meter on the same day: the later one stands, and there is one reading for that day.
  const both = await Promise.all([a.act({ t: 'read', id: RID(5), read: { m: MID(1), val: 41450000, day: TODAY } }), b.act({ t: 'read', id: RID(6), read: { m: MID(1), val: 41451000, day: TODAY } })]);
  assert.deepStrictEqual(both.map((r) => r.status), [200, 200]);
  const g = (await a.get()).data.g;
  assert.strictEqual(Object.values(g.reads).filter((r) => r.m === MID(1) && r.day === TODAY).length, 1);
  assert.strictEqual((await a.act({ t: 'meter', id: MID(2), meter: { ...WATER, name: 'electricity' } })).status, 400);
  assert.strictEqual((await a.act({ t: 'meter', id: MID(2), meter: WATER })).data.g.meters[MID(2)].unit, 'm³');
  assert.strictEqual((await a.act({ t: 'details', title: 'Ours', cur: '£' })).data.g.cur, '£');
  assert.strictEqual((await b.act({ t: 'unread', id: RID(3) })).data.g.reads[RID(3)], undefined);
  const gone = await a.act({ t: 'unmeter', id: MID(1) });
  assert.deepStrictEqual([Object.keys(gone.data.g.meters), Object.keys(gone.data.g.reads)], [[MID(2)], []]);
  assert.strictEqual((await a.act({ t: 'nope' })).status, 400);
  assert.strictEqual((await a.act(undefined)).status, 400);
});

test('many taps at once: twenty phones each add a reading for a different day at the same moment and all twenty are kept, still only going up; the same reading sent twenty times is written once', async () => {
  const sw = await share({ reads: {} });
  const taps = await Promise.all(Array.from({ length: 20 }, (_, i) => sw.open().act({ t: 'read', id: RID(100 + i), read: { m: MID(1), val: 5000000, day: C.dayOf(C.dayNo('2026-12-01') + i) } })));
  assert.ok(taps.every((r) => r.status === 200), taps.map((r) => r.status).join());
  let g = (await sw.open().get()).data.g;
  assert.deepStrictEqual([Object.keys(g.reads).length, g.t], [20, '21']);
  const same = await Promise.all(Array.from({ length: 20 }, () => sw.open().act({ t: 'read', id: RID(500), read: { m: MID(1), val: 5000001, day: '2026-12-25' } })));
  assert.ok(same.every((r) => r.status === 200));
  g = (await sw.open().get()).data.g;
  assert.deepStrictEqual([Object.keys(g.reads).length, g.t], [21, '22'], 'one write for the twenty, not twenty');
  // Without the queue the same adds lose rows - the queue is what keeps them.
  const lid = G.newListId();
  await store.set('lists', lid, { reads: {}, v: 1 });
  await Promise.all([1, 2, 3].map((i) => store._unsafeUpdate('lists', lid, (cur) => ({ ...cur, reads: { ...cur.reads, [RID(i)]: 1 } }))));
  assert.ok(Object.keys((await store.get('lists', lid)).reads).length < 3);
});

test('the same 404, word for word, for an id that never was, a malformed one, a wrong key, no key and a list that was deleted - on every route', async () => {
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
    const r = await c(m, p, m === 'POST' ? { action: { t: 'unread', id: RID(1) } } : undefined, h);
    assert.deepStrictEqual([r.status, r.data], [404, { error: GONE, code: 'gone' }], `${m} ${p}`);
  }
  assert.strictEqual(Object.keys((await sw.open().get()).data.g.reads).length, 2, 'nothing was changed by any of it');
  const a = sw.open(), b = sw.open();
  assert.deepStrictEqual((await a.del()).data, { ok: true });
  assert.deepStrictEqual((await b.get()).data, { error: GONE, code: 'gone' });
  assert.deepStrictEqual((await b.act({ t: 'unread', id: RID(1) })).data, { error: GONE, code: 'gone' });
  assert.strictEqual(await store.get('lists', sw.id), null);
  assert.strictEqual((await other.open().get()).status, 200);
});

test('a list on a link is deleted by the read that finds it 800 days after its last change, and a change starts the 800 days again', async () => {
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

test('the limiters: ten lists on a link an hour from one address; thirty distinct wrong ids or keys and an address waits, even with the right one - while the same dead link asked for again and again is not guessing', async () => {
  const c = client('203.0.113.9');
  for (let i = 0; i < LIMITS.listsPerIp; i++) assert.strictEqual((await c('POST', '/api/lists', {})).status, 200);
  const over = await c('POST', '/api/lists', {});
  assert.deepStrictEqual([over.status, /10 lists put on a link/.test(over.data.error)], [429, true]);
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

test('hostile input: a huge body is a 413, broken JSON a 400, markup and addresses never get in, ids and units that look like object keys do nothing, a number that is not a whole count of thousandths is refused, and nothing the server did not mean to say is said', async () => {
  const sw = await share();
  const p = sw.open();
  const big = await p.c('POST', `/api/l/${sw.id}/act`, JSON.stringify({ action: { t: 'details', title: 'x'.repeat(300000) } }), { [H]: sw.key });
  assert.deepStrictEqual([big.status, big.data.error], [413, 'That is too much to send at once.']);
  const broken = await p.c('POST', `/api/l/${sw.id}/act`, '{"action": ', { [H]: sw.key });
  assert.deepStrictEqual([broken.status, broken.data.error], [400, 'That request could not be read.']);
  for (const text of ['<script>alert(1)</script>', `me${AT}example.com`, 'http://x.example/y', PHONE, `${RLO}<b>`]) {
    for (const action of [{ t: 'meter', id: MID(9), meter: { ...WATER, name: text } }, { t: 'meter', id: MID(1), meter: { ...POWER, name: text } }, { t: 'meter', id: MID(9), meter: { ...WATER, unit: text } }, { t: 'meter', id: MID(9), meter: { ...WATER, price: text } }, { t: 'read', id: RID(9), read: { m: MID(1), val: 41500000, day: text } }, { t: 'read', id: RID(9), read: { m: MID(1), val: text, day: TODAY } }, { t: 'details', title: text }, { t: 'details', title: 'x', cur: text }]) {
      const r = await p.act(action);
      assert.strictEqual(r.status, 400, `${action.t}: ${text}`);
      assert.ok(!r.text.includes('<script>'));
    }
  }
  for (const id of ['__proto__', 'constructor', 'meters', 'title', `${MID(1)}.price`, '', null, 5, { a: 1 }]) {
    assert.strictEqual((await p.act({ t: 'meter', id, meter: WATER })).status, 400);
    assert.strictEqual((await p.act({ t: 'unmeter', id })).status, 200);
    assert.strictEqual((await p.act({ t: 'unread', id })).status, 200);
    assert.strictEqual((await p.act({ t: 'read', id, read: { m: MID(1), val: 41500000, day: TODAY } })).status, 400);
    assert.strictEqual((await p.act({ t: 'read', id: RID(9), read: { m: id, val: 41500000, day: TODAY } })).status, 400);
    assert.strictEqual((await p.act({ t: 'meter', id: MID(9), meter: { ...WATER, unit: id } })).status, 400);
  }
  for (const body of ['{"action":{"t":"read","id":"r00000009","read":{"m":"m00000001","val":4.15e7,"day":"2026-12-29"}}}'.replace('4.15e7', '41500000.5'), '{"action":{"t":"read","id":"r00000009","read":{"m":"m00000001","val":"41500000","day":"2026-12-29"}}}', '{"action":{"t":"read","id":"r00000009","read":{"m":"m00000001","val":-1,"day":"2026-12-29"}}}', '{"action":{"t":"read","id":"r00000009","read":{"m":"m00000001","val":1e12,"day":"2026-12-29"}}}', '{"action":{"t":"read","id":"r00000009","read":{"__proto__":{"m":"m00000001","val":41500000,"day":"2026-12-29"}}}}']) {
    assert.strictEqual((await p.c('POST', `/api/l/${sw.id}/act`, body, { [H]: sw.key })).status, 400, body);
  }
  const g = (await p.get()).data.g;
  assert.deepStrictEqual([Object.keys(g.meters), g.meters[MID(1)], Object.keys(g.reads).sort(), g.title, g.cur, g.t].map((x) => JSON.stringify(x)), [[MID(1)], { ...POWER, at: g.meters[MID(1)].at }, [RID(1), RID(2)], 'The flat', '$', '1'].map((x) => JSON.stringify(x)));
  assert.strictEqual(({}).polluted, undefined);
  assert.strictEqual(({}).m, undefined);
  const real = store.transactKeys;
  store.transactKeys = async () => { throw new Error('secret detail at /srv/app'); };
  const quiet = console.error; console.error = () => {};
  try {
    const r = await p.act({ t: 'unread', id: RID(1) });
    assert.deepStrictEqual([r.status, r.data], [500, { error: 'Could not save that.' }]);
  } finally { store.transactKeys = real; console.error = quiet; }
});

test('the shared account is mounted like every lab app’s - and nothing in Dial asks for it or spends from it', async () => {
  const c = client();
  const r = await c('POST', '/api/auth/register', { email: ['wren', 'example.com'].join(AT), password: 'a long enough password' });
  assert.strictEqual(r.status, 200, r.text);
  assert.strictEqual((await c('GET', '/api/auth/me')).data.signedIn, true);
  const sw = await share(undefined, c);
  assert.strictEqual((await c('GET', `/api/l/${sw.id}`)).status, 404, 'being signed in opens nothing');
  assert.strictEqual((await sw.open().get()).status, 200);
  assert.ok(identityStore);
});

test('what the store holds: lists on a link and nothing else - each meter’s name, unit and price, each reading’s number and day, the sign and the link key; no supplier, no account number, no address of any kind, no account id, no cookie', async () => {
  const c = client();
  await c('POST', '/api/auth/register', { email: ['ivo', 'example.com'].join(AT), password: 'a long enough password' });
  const sw = await share(undefined, c);
  await sw.open(c).act({ t: 'meter', id: MID(3), meter: { ...WATER, serial: 'S9', supplier: 'Aqua', by: 'Ivo' } });
  const all = JSON.parse(store._dump());
  assert.deepStrictEqual(all.map((x) => x[0]), ['lists']);
  const dump = store._dump();
  assert.ok(!dump.includes('example.com') && !dump.includes(c.ip), 'no address of either kind');
  assert.ok(!/"serial"|"supplier"|"by"|"ip"|"ua"|"Ivo"|"Aqua"/.test(dump));
  const doc = await store.get('lists', sw.id);
  assert.deepStrictEqual(Object.keys(doc).sort(), DOC_KEYS);
  assert.deepStrictEqual([doc.share, doc.v], [sw.key, 2]);
});

/* ---------------- run ---------------- */

(async () => {
  const hostApp = express();
  hostApp.set('trust proxy', 1);
  hostApp.disable('x-powered-by');
  hostApp.use('/dial', app);
  const server = http.createServer(hostApp).listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/dial`;
  let failed = 0;
  for (const t of tests) {
    try { await t.fn(); console.log(`  ok  ${t.name}`); } catch (err) { failed++; console.log(`  FAIL ${t.name}\n       ${err.stack.split('\n').slice(0, 8).join('\n       ')}`); }
  }
  server.close();
  console.log(`\n${tests.length - failed}/${tests.length} passed`);
  process.exit(failed ? 1 : 0);
})();
