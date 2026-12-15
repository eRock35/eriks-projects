// The rules first (text, days, distance and money, ids and the link, a
// trip, usual trips, the door, where things stand, the words and the
// spreadsheet, the example), then the look, the page's promises and the
// copy, then end to end against the memory store:
//   ODO_MEMORY=1 node test/run.js   (or `npm test`)
//
// The HTTP half drives the real Express app mounted under /odo, the way
// the lab mounts it, so the parser, the headers and the limiters run as
// deployed. The server's clock is stood on one day (`clock.now`). Every
// name here is made up; phone numbers are built from pieces so no file
// carries one.

const assert = require('assert');
const fs = require('fs');
const http = require('http');
const path = require('path');
const express = require('express');

if (process.env.ODO_MEMORY !== '1') {
  console.error('run with ODO_MEMORY=1');
  process.exit(1);
}

const { app, store, identityStore, clock, LIMITS } = require('../server');
const C = require('../public/odo-core');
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

/* A log built by hand for the rules. */
const NOW = Date.parse('2026-12-15T19:00:00Z');
const TODAY = '2026-12-15';
const TID = (n) => `t${String(n).padStart(8, '0')}`;
const RID = (n) => `r${String(n).padStart(8, '0')}`;
let seq = 0;
const ctx = () => ({ now: NOW + (++seq) * 1000, today: TODAY });
const blank = (over) => ({ id: 'AAAAbbbbCCCCdddd', title: 'Petal & Stem van', unit: 'mi', rate: 0, v: 1, share: 'S'.repeat(22), routes: {}, trips: {}, updatedAt: new Date(NOW).toISOString(), ...(over || {}) });
const act = (doc, a) => C.patch(doc, C.act(doc, a, ctx()));
const MARKET = { from: 'Shop', to: 'Flower market', why: 'supplies', tenths: 186, rt: true };
const BANK = { from: 'Shop', to: 'Bank', why: 'bank', tenths: 21, rt: true };
const CLIENT = { from: 'Shop', to: 'Okoro & Daughters', why: 'client', tenths: 93, rt: false };
/** Five trips: three this December, one in March, one last year. */
function van() {
  let d = blank();
  d = act(d, { t: 'route', id: RID(1), route: MARKET });
  const rows = [['2026-12-14', MARKET], ['2026-12-10', BANK], ['2026-12-01', { ...CLIENT, note: 'Quote' }], ['2026-03-09', MARKET], ['2025-11-20', BANK]];
  rows.forEach(([day, t], i) => { d = act(d, { t: 'add', id: TID(i + 1), trip: { ...t, d: day } }); });
  return d;
}

/* ================================================================== *
 * The rules
 * ================================================================== */

test('text: cleaned to one line and a length; an email address, a link, a phone number and markup are refused with a reason, never quietly changed; hidden characters are taken out', () => {
  assert.strictEqual(C.cleanPlace('  Flower \n market  '), 'Flower market');
  assert.strictEqual(C.cleanPlace(`Ba${ZW}nk${RLO}`), 'Ba nk');
  assert.strictEqual(C.cleanPlace(42), '');
  throwsWith(() => C.cleanPlace(`ada${AT}example.com`), 400, /email/);
  throwsWith(() => C.cleanNote(`ada${FW_AT}example.com`), 400, /email/); // a full-width @ is still one
  throwsWith(() => C.cleanNote('see https://example.com'), 400, /links/);
  throwsWith(() => C.cleanTitle('vans.com fleet'), 400, /links/);
  throwsWith(() => C.cleanNote(PHONE), 400, /phone/);
  throwsWith(() => C.cleanPlace('<b>Bank</b>'), 400, /</);
  throwsWith(() => C.cleanPlace('x'.repeat(C.LIMITS.place + 1)), 400, /40/);
  throwsWith(() => C.cleanNote('x'.repeat(C.LIMITS.note + 1)), 400, /60/);
  for (const ok of ['Okoro & Daughters', 'Unit 4, Mill Lane', 'Job #2291', 'St Mary’s (side door)', 'Depot 12']) assert.strictEqual(C.cleanPlace(ok), ok);
});

test('days: a real day only; a trip may be about two years back and no later than tomorrow', () => {
  assert.ok(C.isDay('2026-12-15') && !C.isDay('2026-02-30') && !C.isDay('15/12/2026') && !C.isDay(20261215) && !C.isDay(''));
  assert.deepStrictEqual(['2026-12-15', '2026-12-16', '2025-01-02', '2024-10-07'].map((d) => C.cleanDay(d, TODAY)), ['2026-12-15', '2026-12-16', '2025-01-02', '2024-10-07']);
  throwsWith(() => C.cleanDay('2026-12-17', TODAY), 400, /hasn’t happened/);
  throwsWith(() => C.cleanDay('2024-10-05', TODAY), 400, /too long ago/);
  throwsWith(() => C.cleanDay('yesterday', TODAY), 400, /day of the trip/);
  throwsWith(() => C.cleanDay(undefined, TODAY), 400);
  assert.strictEqual(C.dayWords('2026-12-15'), 'Tue Dec 15');
  assert.strictEqual(C.daysTo('2026-12-01', TODAY), -14);
});

test('distance is whole tenths and money whole cents: what is typed is parsed, never guessed; the odometer subtracts; a comma works as a decimal point; nothing here can drift', () => {
  assert.deepStrictEqual(['12.4', '12,4', '12', ' 7 ', '0.1', '9999.9', 0.5, 3].map(C.parseDistance), [124, 124, 120, 70, 1, 99999, 5, 30]);
  for (const bad of ['', '0', '0.0', '12.45', '-3', '1e3', '12 miles', '10000', null, undefined, {}, '1.2.3', 'NaN']) assert.strictEqual(C.parseDistance(bad), null, String(bad));
  assert.deepStrictEqual([C.fromOdometer('48210.4', '48241.6'), C.fromOdometer('48210', '48222'), C.fromOdometer(100, 100.5)], [312, 120, 5]);
  for (const [a, b] of [['48241', '48210'], ['100', '100'], ['', '5'], ['x', '9'], ['1', '99999999'], [null, null]]) assert.strictEqual(C.fromOdometer(a, b), null);
  assert.deepStrictEqual([124, 1240, 10, 5, 123456].map(C.distance), ['12.4', '124', '1', '0.5', '12,345.6']);
  assert.deepStrictEqual([C.withUnit(10, 'mi'), C.withUnit(124, 'mi'), C.withUnit(10, 'km'), C.withUnit(55, 'nope')], ['1 mile', '12.4 miles', '1 km', '5.5 miles']);
  for (const n of [0, 100000, 1.5, '12', 'twelve', null, -1, [12], true]) throwsWith(() => C.cleanTenths(n), 400, /How far/);
  // The rate is tenths of a cent.
  assert.deepStrictEqual(['72.5', '70', '', ' 58,5 ', '0', 67].map(C.parseRate), [725, 700, 0, 585, 0, 670]);
  for (const bad of ['72.55', '-1', 'seventy', '0.725', '1000', '$0.70', null]) assert.strictEqual(C.parseRate(bad === '0.725' ? '0.725' : bad), bad === null ? 0 : null, String(bad));
  assert.deepStrictEqual([725, 700, 5].map(C.rateWords), ['72.5', '70', '0.5']);
  for (const n of [-1, 5001, 72.5, '70', null, [700]]) throwsWith(() => C.cleanRate(n), 400, /cents/);
  // 35.9 miles at 72.5 cents is $26.0275: $26.03. Halves go up.
  assert.deepStrictEqual([C.centsFor(359, 725), C.centsFor(10, 725), C.centsFor(1, 5), C.centsFor(99999, 5000), C.centsFor(124, 0)], [2603, 73, 0, 4999950, 0]);
  assert.deepStrictEqual([2603, 5, 4999950, 123456789].map(C.money), ['$26.03', '$0.05', '$49,999.50', '$1,234,567.89']);
  // Ten thousand trips of 0.1 add up to exactly 1,000 - the reason for tenths.
  let sum = 0; for (let i = 0; i < 10000; i++) sum += C.parseDistance('0.1');
  assert.strictEqual(C.distance(sum), '1,000');
});

test('ids and the link: a trip’s id and a usual trip’s id are safe as keys inside a document and cannot be mistaken for each other; the link is "<id>.<key>" and nothing else parses', () => {
  assert.ok(C.isTripId('t0123abcd') && !C.isTripId('t0123abc') && !C.isTripId('t0123ABCD') && !C.isTripId('__proto__') && !C.isTripId('t0123abcd.x') && !C.isTripId(7) && !C.isTripId('r0123abcd') && !C.isTripId('trips'));
  assert.ok(C.isRouteId('r0123abcd') && !C.isRouteId('t0123abcd') && !C.isRouteId('routes'));
  const id = G.newListId(), key = G.newKey();
  assert.ok(C.isListId(id) && C.isKey(key) && !C.isListId(key) && !C.isKey(id));
  assert.deepStrictEqual(C.parseLink(`${id}.${key}`), { id, key });
  for (const bad of ['', id, `${id}.`, `${id}.${key}x`, `${id}/${key}`, null, `${key}.${id}`]) assert.strictEqual(C.parseLink(bad), null);
  assert.ok(G.canOpen({ share: key }, key) && !G.canOpen({ share: key }, G.newKey()) && !G.canOpen({ share: key }, '') && !G.canOpen({}, key) && !G.canOpen(null, key));
});

test('a trip: the day, where from, where to, what for and how far - the five things a log needs - plus a note and "there and back"; anything else is refused or dropped', () => {
  assert.deepStrictEqual(C.cleanTrip({ ...MARKET, d: '2026-12-14', note: ' Poinsettias ', extra: 1, at: 5 }, 9, TODAY), { d: '2026-12-14', from: 'Shop', to: 'Flower market', why: 'supplies', note: 'Poinsettias', tenths: 186, rt: true, at: 9 });
  throwsWith(() => C.cleanTrip({ ...MARKET }, 1, TODAY), 400, /day of the trip/);
  throwsWith(() => C.cleanTrip({ ...MARKET, d: '2026-12-14', from: '' }, 1, TODAY), 400, /where from and where to/);
  throwsWith(() => C.cleanTrip({ ...MARKET, d: '2026-12-14', to: '   ' }, 1, TODAY), 400, /where from and where to/);
  throwsWith(() => C.cleanTrip({ ...MARKET, d: '2026-12-14', why: 'holiday' }, 1, TODAY), 400, /what the trip was for/);
  throwsWith(() => C.cleanTrip({ ...MARKET, d: '2026-12-14', why: 'constructor' }, 1, TODAY), 400);
  throwsWith(() => C.cleanTrip({ ...MARKET, d: '2026-12-14', tenths: 18.6 }, 1, TODAY), 400, /How far/);
  throwsWith(() => C.cleanTrip({ ...MARKET, d: '2026-12-14', note: `ring ${PHONE}` }, 1, TODAY), 400, /phone/);
  throwsWith(() => C.cleanTrip(null, 1, TODAY), 400);
  // Truthy is not true: only a real `true` doubles a trip.
  assert.strictEqual(C.cleanTrip({ ...MARKET, d: '2026-12-14', rt: 'yes' }, 1, TODAY).rt, false);
  assert.deepStrictEqual([C.total({ tenths: 186, rt: true }), C.total({ tenths: 186, rt: false })], [372, 186]);
  assert.deepStrictEqual(C.WHY.map((w) => w.id), ['client', 'site', 'supplies', 'delivery', 'bank', 'other']);
  assert.ok(!C.WHY.some((w) => /commut|personal|home/i.test(w.label)), 'every purpose offered is a business one');
  assert.strictEqual(C.tripLabel(MARKET), 'Shop → Flower market');
});

test('logging: a trip goes in once (the same tap twice writes nothing); newest day first; an edit keeps its place in the day; a trip taken out twice is out once; fifteen hundred to a log', () => {
  let d = van();
  assert.deepStrictEqual(C.tripsOf(d).map((t) => t.d), ['2026-12-14', '2026-12-10', '2026-12-01', '2026-03-09', '2025-11-20']);
  assert.ok(!C.changed(C.act(d, { t: 'add', id: TID(1), trip: { ...BANK, d: '2026-12-15' } }, ctx())), 'the same id again is the same tap');
  throwsWith(() => C.act(d, { t: 'add', id: 'constructor', trip: { ...BANK, d: TODAY } }, ctx()), 400);
  throwsWith(() => C.act(d, { t: 'add', id: RID(5), trip: { ...BANK, d: TODAY } }, ctx()), 400);
  throwsWith(() => C.act(d, { t: 'add', id: TID(9), trip: { ...BANK, d: '2027-01-01' } }, ctx()), 400, /hasn’t happened/);
  // Two trips on one day: the one logged last comes first.
  d = act(d, { t: 'add', id: TID(6), trip: { ...BANK, d: '2026-12-14' } });
  assert.deepStrictEqual(C.tripsOf(d).slice(0, 2).map((t) => t.id), [TID(6), TID(1)]);
  d = act(d, { t: 'edit', id: TID(1), trip: { ...MARKET, d: '2026-12-14', tenths: 190, note: 'Diversion' } });
  assert.deepStrictEqual([C.tripsOf(d)[1].tenths, C.tripsOf(d)[1].note, C.tripsOf(d)[1].id], [190, 'Diversion', TID(1)]);
  assert.ok(!C.changed(C.act(d, { t: 'edit', id: TID(1), trip: { ...MARKET, d: '2026-12-14', tenths: 190, note: 'Diversion' } }, ctx())));
  throwsWith(() => C.act(d, { t: 'edit', id: TID(77), trip: { ...BANK, d: TODAY } }, ctx()), 404);
  throwsWith(() => C.act(d, { t: 'edit', id: TID(1), trip: { ...BANK, d: TODAY, to: '<x>' } }, ctx()), 400);
  const gone = C.act(d, { t: 'del', id: TID(3) }, ctx());
  assert.deepStrictEqual(gone, { set: {}, del: [`trips.${TID(3)}`] });
  d = C.patch(d, gone);
  assert.ok(!C.changed(C.act(d, { t: 'del', id: TID(3) }, ctx())) && !C.changed(C.act(d, { t: 'del', id: 'trips' }, ctx())));
  const full = blank(); for (let i = 0; i < C.LIMITS.trips; i++) full.trips[TID(i)] = { ...BANK, d: '2026-06-01', note: '', at: i };
  throwsWith(() => C.act(full, { t: 'add', id: TID(9999), trip: { ...BANK, d: TODAY } }, ctx()), 400, /1500 trips/);
});

test('usual trips: saved once, changed in place, taken off without touching what was logged; thirty to a log; the log’s own details change only when they really change', () => {
  let d = van();
  assert.deepStrictEqual(C.routesOf(d).map((r) => [r.to, r.tenths, r.rt]), [['Flower market', 186, true]]);
  assert.ok(!C.changed(C.act(d, { t: 'route', id: RID(1), route: MARKET }, ctx())));
  d = act(d, { t: 'route', id: RID(2), route: BANK });
  d = act(d, { t: 'route', id: RID(1), route: { ...MARKET, tenths: 190 } });
  assert.deepStrictEqual(C.routesOf(d).map((r) => [r.to, r.tenths]), [['Flower market', 190], ['Bank', 21]], 'changed in place, order kept');
  assert.strictEqual(C.tripsOf(d).find((t) => t.id === TID(1)).tenths, 186, 'a trip already logged keeps what was logged');
  throwsWith(() => C.act(d, { t: 'route', id: TID(3), route: BANK }, ctx()), 400);
  throwsWith(() => C.act(d, { t: 'route', id: RID(3), route: { ...BANK, to: '' } }, ctx()), 400);
  const off = C.act(d, { t: 'unroute', id: RID(1) }, ctx());
  assert.deepStrictEqual(off, { set: {}, del: [`routes.${RID(1)}`] });
  assert.strictEqual(C.tripsOf(C.patch(d, off)).length, 5);
  assert.ok(!C.changed(C.act(C.patch(d, off), { t: 'unroute', id: RID(1) }, ctx())) && !C.changed(C.act(d, { t: 'unroute', id: 'routes' }, ctx())));
  let many = blank(); for (let i = 1; i <= C.LIMITS.routes; i++) many = act(many, { t: 'route', id: RID(i), route: BANK });
  throwsWith(() => C.act(many, { t: 'route', id: RID(31), route: BANK }, ctx()), 400, /30 usual trips/);
  assert.ok(C.changed(C.act(many, { t: 'route', id: RID(30), route: MARKET }, ctx())), 'one of the thirty can still be changed');
  // Details.
  assert.deepStrictEqual(C.act(d, { t: 'details', title: 'Second van', unit: 'km', rate: 725 }, ctx()).set, { title: 'Second van', unit: 'km', rate: 725 });
  assert.ok(!C.changed(C.act(d, { t: 'details', title: 'Petal & Stem van', unit: 'mi', rate: 0 }, ctx())));
  assert.deepStrictEqual(C.act(d, { t: 'details', title: '  ' }, ctx()).set, { title: 'Mileage log' });
  throwsWith(() => C.act(d, { t: 'details', unit: 'furlongs' }, ctx()), 400, /Miles or kilometres/);
  throwsWith(() => C.act(d, { t: 'details', rate: 72.5 }, ctx()), 400, /cents/);
  throwsWith(() => C.act(d, { t: 'details', title: `call ${PHONE}` }, ctx()), 400);
  for (const bad of [{ t: 'share' }, { t: 'constructor' }, {}, null, 'add', { t: 'v' }]) throwsWith(() => C.act(d, bad, ctx()), 400, /not something/);
});

test('where things stand, worked out on every read and never stored: one year at a time - the total, every month, each purpose, what it is worth at the rate, the months as groups, and how long since anything was logged', () => {
  let d = van();
  let p = C.plan(C.view(d), TODAY);
  assert.deepStrictEqual([p.year, p.years, p.thisYear, p.count, p.tenths, C.distance(p.tenths)], ['2026', ['2026', '2025'], true, 4, 879, '87.9']);
  assert.deepStrictEqual(p.months.filter((m) => m.count).map((m) => [m.short, m.count, m.tenths]), [['Mar', 1, 372], ['Dec', 3, 507]]);
  assert.strictEqual(p.months.length, 12);
  assert.strictEqual(p.peak, 507);
  assert.deepStrictEqual(p.why.map((w) => [w.id, w.count, w.tenths]), [['client', 1, 93], ['supplies', 2, 744], ['bank', 1, 42]]);
  assert.deepStrictEqual(p.groups.map((g) => [g.name, g.trips.length, g.tenths]), [['December 2026', 3, 507], ['March 2026', 1, 372]]);
  assert.deepStrictEqual([p.cents, p.rate, p.quiet, p.last], [null, 0, 1, '2026-12-14']);
  assert.strictEqual(p.months.reduce((s, m) => s + m.tenths, 0), p.tenths, 'the months add up to the year');
  assert.strictEqual(p.why.reduce((s, w) => s + w.tenths, 0), p.tenths, 'and so do the purposes');
  // A rate prices the year: 87.9 miles at 72.5 cents is $63.7275.
  d = act(d, { t: 'details', rate: 725 });
  assert.deepStrictEqual([C.plan(C.view(d), TODAY).cents, C.money(C.plan(C.view(d), TODAY).cents)], [6373, '$63.73']);
  // Last year is its own page, and is never "quiet".
  p = C.plan(C.view(d), TODAY, '2025');
  assert.deepStrictEqual([p.year, p.thisYear, p.count, p.tenths, p.quiet, p.cents], ['2025', false, 1, 42, null, 305]);
  // A year with nothing, and a year that is not a year.
  assert.deepStrictEqual([C.plan(C.view(d), TODAY, '2019').count, C.plan(C.view(d), TODAY, 'DROP').year, C.plan(C.view(d), TODAY, undefined).year], [0, '2026', '2026']);
  // Three weeks on with nothing logged: the nudge.
  assert.strictEqual(C.plan(C.view(d), '2027-01-05').quiet, 22);
  assert.deepStrictEqual(C.plan(C.view(d), '2027-01-05').years, ['2027', '2026', '2025'], 'a new year is offered as soon as it starts');
  const empty = C.plan(C.view(blank()), TODAY);
  assert.deepStrictEqual([empty.count, empty.tenths, empty.quiet, empty.cents, empty.peak, empty.groups.length], [0, 0, null, null, 0, 0]);
  assert.deepStrictEqual(Object.keys(d).sort(), ['id', 'rate', 'routes', 'share', 'title', 'trips', 'unit', 'updatedAt', 'v'], 'nothing derived is in the document');
});

test('the summary in words and the spreadsheet: every trip of the year oldest first with a total that matches, quoted where it must be - and no cell can start a formula', () => {
  let d = act(van(), { t: 'details', rate: 725 });
  assert.strictEqual(C.summaryText(C.view(d), TODAY), ['Petal & Stem van: 2026', '4 trips, 87.9 miles', 'At 72.5 cents a mile: $63.73', 'Client visit: 9.3 miles (1)', 'Supplies: 74.4 miles (2)', 'Bank or post: 4.2 miles (1)'].join('\n'));
  assert.strictEqual(C.summaryText(C.view(blank()), TODAY), 'Petal & Stem van: 2026\nNo trips logged.');
  const out = C.csv(C.view(d), TODAY);
  assert.strictEqual(out, ['Date,From,To,Purpose,Note,One way (miles),There and back,Total (miles)', '2026-03-09,Shop,Flower market,Supplies,,18.6,yes,37.2', '2026-12-01,Shop,Okoro & Daughters,Client visit,Quote,9.3,no,9.3', '2026-12-10,Shop,Bank,Bank or post,,2.1,yes,4.2', '2026-12-14,Shop,Flower market,Supplies,,18.6,yes,37.2', 'Total,,,,,,,87.9', ''].join('\r\n'));
  assert.match(C.csv(C.view(act(d, { t: 'details', unit: 'km' })), TODAY), /One way \(km\).*Total \(km\)/);
  assert.strictEqual(C.csv(C.view(d), TODAY, '2025').split('\r\n').length, 4);
  // Hostile cells: a formula, a quote, a comma, a line break.
  assert.deepStrictEqual(['=SUM(A1)', '+1', '-2', `${AT}x`, 'a,b', 'say "hi"', 'x\ny', 'plain', '', null].map(C.cell), ["'=SUM(A1)", "'+1", "'-2", `'${AT}x`, '"a,b"', '"say ""hi"""', '"x\ny"', 'plain', '', '']);
  d = act(d, { t: 'add', id: TID(50), trip: { from: '=HYPERLINK("x")', to: 'Depot, north', why: 'other', tenths: 10, d: '2026-12-15', note: '-1+1' } });
  const line = C.csv(C.view(d), TODAY).split('\r\n').find((l) => l.startsWith('2026-12-15'));
  assert.strictEqual(line, `2026-12-15,"'=HYPERLINK(""x"")","Depot, north",Other business,'-1+1,1,no,1`);
  // A thousand-mile total has no comma in the file (a comma would be a new column).
  let far = blank(); far = act(far, { t: 'add', id: TID(1), trip: { ...BANK, d: TODAY, tenths: 60000 } });
  assert.ok(C.csv(C.view(far), TODAY).includes(',12000\r\nTotal,,,,,,,12000\r\n'));
});

test('what the page is sent: the log and its version - never the link key; a log on a link is kept 400 days after its last change; a document someone damaged still reads', () => {
  const d = van();
  const v = C.view(d);
  assert.deepStrictEqual(Object.keys(v).sort(), ['id', 'rate', 'routes', 't', 'title', 'trips', 'unit']);
  assert.ok(!JSON.stringify(v).includes('S'.repeat(22)));
  assert.strictEqual(v.t, String(d.v));
  assert.ok(!C.expired(d, NOW + 399 * DAY) && C.expired(d, NOW + 401 * DAY) && C.expired({}, NOW) && C.expired({ updatedAt: 'x' }, NOW));
  const hurt = { ...d, unit: 'leagues', rate: 'lots', trips: { ...d.trips, nope: { ...BANK, d: TODAY }, [TID(90)]: { ...BANK, d: TODAY, to: '<b>' }, [TID(91)]: null, [TID(92)]: { ...BANK, d: 'someday' }, [TID(93)]: { ...BANK, d: '2019-01-01' } }, routes: { ...d.routes, nope: BANK, [RID(9)]: { from: 'x' } } };
  const hv = C.view(hurt);
  assert.deepStrictEqual([hv.unit, hv.rate, Object.keys(hv.trips).length, Object.keys(hv.routes).length], ['mi', 0, 6, 1]);
  assert.ok(hv.trips[TID(93)], 'a stored trip from years back still reads: only new ones are held to the two years');
  assert.deepStrictEqual([C.tripsOf({ trips: 'x' }), C.tripsOf(null), C.routesOf({ routes: [] }), C.routesOf(null)], [[], [], [], []]);
});

test('putting a log a phone already holds on a link: its name, unit, rate, usual trips and trips are cleaned on the way in, and nothing else posted is read', () => {
  const d = act(van(), { t: 'details', rate: 700 });
  const sent = { ...C.view(d), share: 'mine', v: 99, createdAt: 'x', evil: true };
  const got = C.cleanList(sent, TODAY, NOW);
  assert.deepStrictEqual(Object.keys(got).sort(), ['rate', 'routes', 'title', 'trips', 'unit']);
  assert.deepStrictEqual([got.rate, Object.keys(got.trips).length, Object.keys(got.routes).length, got.trips[TID(3)].note], [700, 5, 1, 'Quote']);
  assert.deepStrictEqual(C.cleanList({}, TODAY, NOW), { title: 'Mileage log', unit: 'mi', rate: 0, routes: {}, trips: {} });
  throwsWith(() => C.cleanList({ trips: { bad: { ...BANK, d: TODAY } } }, TODAY, NOW), 400);
  throwsWith(() => C.cleanList({ routes: { bad: BANK } }, TODAY, NOW), 400);
  throwsWith(() => C.cleanList({ trips: { [TID(1)]: { ...BANK, d: TODAY, to: `x${AT}y.zz` } } }, TODAY, NOW), 400, /email/);
  throwsWith(() => C.cleanList({ trips: { [TID(1)]: { ...BANK, d: '2030-01-01' } } }, TODAY, NOW), 400);
  throwsWith(() => C.cleanList({ title: '<h1>' }, TODAY, NOW), 400);
  throwsWith(() => C.cleanList({ unit: 'x' }, TODAY, NOW), 400); throwsWith(() => C.cleanList({ rate: -5 }, TODAY, NOW), 400);
  const many = {}; for (let i = 0; i <= C.LIMITS.trips; i++) many[TID(i)] = { ...BANK, d: TODAY };
  throwsWith(() => C.cleanList({ trips: many }, TODAY, NOW), 400, /1500/);
  assert.deepStrictEqual(C.cleanList({ trips: [{ ...BANK, d: TODAY }], routes: ['x'] }, TODAY, NOW).trips, {}, 'an array is not a log');
});

test('no clock and no dice in the rules: "now", today and every id are handed in', () => {
  const src = read('public/odo-core.js');
  assert.ok(!/Date\.now|Math\.random|new Date\(\)|crypto|performance\.now/.test(src.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '')));
  assert.ok(!/parseFloat|toFixed|\* ?0\.\d/.test(src), 'no sum in the rules uses a fraction');
  const a = C.act(blank(), { t: 'add', id: TID(1), trip: { ...BANK, d: TODAY } }, { now: 5, today: TODAY });
  const b = C.act(blank(), { t: 'add', id: TID(1), trip: { ...BANK, d: TODAY } }, { now: 5, today: TODAY });
  assert.deepStrictEqual(a, b);
  const d = blank(); const before = JSON.stringify(d);
  C.patch(d, a);
  assert.strictEqual(JSON.stringify(d), before, 'patch never changes what it was given');
});

test('the example: built by the same rules with no dice, every text clean; a florist’s van with four usual trips and a trip in every month so far - and never one in the future', () => {
  const d = D.make(TODAY);
  const p = C.plan(C.view(d), TODAY);
  assert.deepStrictEqual([p.count, C.distance(p.tenths), p.routes.length, p.quiet, p.cents], [202, '5,186.4', 4, 1, null]);
  assert.ok(p.months.every((m) => m.count > 0));
  assert.deepStrictEqual(D.make(TODAY), D.make(TODAY), 'the same day gives the same example');
  for (const t of C.tripsOf(d)) { assert.ok(t.d <= TODAY, t.d); assert.strictEqual(C.cleanPlace(t.to), t.to); C.cleanTrip(t, 1, TODAY); }
  for (const [id, r] of D.ROUTES) { assert.ok(C.isRouteId(id)); C.cleanRoute(r, 1); }
  // Opened in March, it has three months in it.
  const march = C.plan(C.view(D.make('2027-03-10')), '2027-03-10');
  assert.deepStrictEqual([march.year, march.months.filter((m) => m.count).length], ['2027', 3]);
  assert.ok(read('public/app.js').includes('if (state.demo) return;'), 'the example is never saved');
});

/* ================================================================== *
 * The look, the page's promises and the copy
 * ================================================================== */

test('every text colour holds 4.5:1 on its surface in both themes; the lab card’s two colours hold white text, stand 20+ in CIE Lab from the cards that demand it and are the farthest left from every other card (13.5+: the first drop with no colour at 14) and its emoji is on no other card - drop #92 on 2026-12-15; 44px targets; motion only when asked for; no gradients', () => {
  const css = read('public/app.css');
  const tokens = (block) => Object.fromEntries([...block.matchAll(/--([a-z0-9-]+):\s*(#[0-9a-f]{6})/gi)].map((m) => [m[1], m[2].toLowerCase()]));
  const light = tokens(css.slice(css.indexOf(':root {'), css.indexOf('@media (prefers-color-scheme: dark)')));
  const darkBlock = css.slice(css.indexOf(':root[data-theme="dark"]'));
  const dark = tokens(darkBlock.slice(0, darkBlock.indexOf('}')));
  assert.deepStrictEqual(tokens(css.slice(css.indexOf('@media (prefers-color-scheme: dark)'), css.indexOf(':root[data-theme="dark"]'))), dark, 'both dark blocks agree');
  assert.deepStrictEqual([light.bg, dark.bg, light.accent, dark.accent], ['#ffffff', '#000000', '#402c5c', '#cbbcf2']);
  for (const [name, t] of [['light', light], ['dark', dark]]) {
    const ok = (fg, bg, min) => assert.ok(ratio(t[fg], t[bg]) >= (min || 4.5), `${name} ${fg} on ${bg}: ${ratio(t[fg], t[bg]).toFixed(2)}`);
    for (const fg of ['text', 'muted', 'link']) for (const bg of ['bg', 'card2', 'sheet']) ok(fg, bg);
    ok('accent-ink', 'accent'); ok('link', 'accent-bg'); ok('text', 'accent-bg'); ok('bg', 'text'); ok('accent', 'bg'); ok('accent', 'sheet');
    for (const k of ['good', 'warn', 'bad']) { ok(k, `${k}-bg`); ok(k, 'bg'); ok(k, 'sheet'); }
    // The brand dot and the bars are shapes, not text: 3:1 (a hairline less).
    ok('brand', 'bg', 3); ok('accent', 'card2', 3); ok('line2', 'bg', 1.3);
  }
  const LAB = require('../../../lab');
  const lab = LAB.get('odo');
  assert.ok(lab, 'Odo is in lab.js');
  assert.deepStrictEqual([lab.dropped, lab.status, lab.onAsk, LAB.APPS.indexOf(lab) + 1], ['2026-12-15', 'testing', undefined, 92]);
  assert.deepStrictEqual([lab.color, lab.color2, light.brand], ['#402c5c', '#140018', '#402c5c']);
  assert.ok(ratio('#ffffff', lab.color) >= 4.5 && ratio('#ffffff', lab.color2) >= 4.5, 'the lab card colours hold white text');
  // 20+ from each card whose own test demands 20 of every other card, and
  // 13.5+ from every other card that existed when Odo dropped: the rule's
  // 14 could no longer be met, so these are the farthest there were. A
  // later card answers for its own distance.
  const STRICT = ['snug', 'ladle', 'spotted', 'reset', 'trek', 'stars', 'punch', 'arrivals', 'baste', 'doorbuster'];
  const mineAt = LAB.APPS.indexOf(lab);
  const VS = String.fromCharCode(0xFE0F);
  LAB.APPS.forEach((a, i) => {
    if (a.slug === 'odo') return;
    assert.notStrictEqual(a.emoji.split(VS).join(''), lab.emoji.split(VS).join(''), `${a.slug} has the same emoji`);
    if (i > mineAt) return;
    const min = STRICT.includes(a.slug) ? 20 : 13.5;
    for (const c of [a.color, a.color2]) for (const mine of [lab.color, lab.color2]) assert.ok(labDist(mine, c) >= min, `${mine} is ${labDist(mine, c).toFixed(1)} from ${a.slug}'s ${c}`);
  });
  // What the comment in lab.js says was measured.
  assert.ok([LAB.get('yoink').color, LAB.get('yoink').color2].some((c) => labDist(lab.color, c).toFixed(1) === '14.0'));
  assert.ok([LAB.get('triage').color, LAB.get('triage').color2].some((c) => labDist(lab.color2, c).toFixed(1) === '13.7'));
  assert.deepStrictEqual([ratio('#ffffff', lab.color).toFixed(2), ratio('#ffffff', lab.color2).toFixed(2)], ['12.12', '20.14']);
  assert.strictEqual(lab.features.length, 4);
  assert.ok(read('public/icon.svg').includes(lab.color));
  // Targets.
  assert.match(css, /\.btn \{[^}]*min-height: 48px/); assert.match(css, /\.btn\.small \{[^}]*min-height: 44px/);
  assert.match(css, /\.tabbar button \{[^}]*min-height: 48px/); assert.match(css, /\.input \{[^}]*min-height: 48px/);
  assert.match(css, /\.link-btn \{[^}]*min-height: 44px/); assert.match(css, /\.gbtn \{[^}]*min-height: 44px/);
  assert.match(css, /\.trip \{[^}]*min-height: 60px/); assert.match(css, /\.check \{[^}]*min-height: 48px/);
  assert.match(css, /\.seg button \{[^}]*min-height: 44px/);
  assert.match(css, /body \{[^}]*overflow-x: hidden/);
  // Motion: every animation and transition sits inside the no-preference block.
  const start = css.indexOf('@media (prefers-reduced-motion: no-preference)');
  const end = css.indexOf('@media print');
  assert.ok(start > 0 && end > start);
  const outside = css.slice(0, start) + css.slice(end);
  assert.ok(!/\b(animation|transition)\s*:/.test(outside) && !/@keyframes/.test(outside), 'motion outside the no-preference block');
  assert.ok(!/gradient\(/.test(css) && !/@import|url\(/.test(css), 'no gradients, nothing fetched');
  assert.ok(!/font-family:/.test(css), 'system fonts only');
  // Nothing left over from the app this one's scaffold came from.
  for (const f of ['public/app.css', 'public/app.js', 'public/index.html', 'public/odo-core.js', 'public/demo.js', 'public/manifest.webmanifest', 'public/icon.svg', 'server.js', 'lib/lists.js', 'lib/store.js', 'package.json']) assert.ok(!/\bpack(ed|ing)?\b|suitcase|luggage|nappies|toothbrush|\bbags?\b|\.thing\b|\.tick\b|\.ring\b|X-Packed|480026|way out/i.test(read(f)), `${f} still talks about the app it was built from`);
});

test('the page’s promises: no inline script, handler or style attribute anywhere; every script and style is this app’s own and relative; the verify banner is wired; the link’s key travels in a header and leaves the address bar; it never asks where you are; every button the page draws has a handler, every form a reader, and every action it sends has a rule', () => {
  const html = read('public/index.html');
  assert.ok(!/<script(?![^>]*\bsrc=)/i.test(html), 'an inline script');
  assert.ok(!/\son[a-z]+\s*=/i.test(html) && !/\sstyle\s*=/i.test(html) && !/<style/i.test(html));
  const srcs = [...html.matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]);
  assert.deepStrictEqual(srcs, ['odo-core.js', 'demo.js', 'verify-banner.js', 'app.js']);
  assert.ok(html.includes('<script src="verify-banner.js" data-mount="api/auth" defer></script>'));
  for (const m of html.replace(/<!-- lab:og[\s\S]*?\/lab:og -->/, '').matchAll(/(?:href|src)="([^"]+)"/g)) assert.ok(!/^(https?:)?\/\//.test(m[1]) && !m[1].startsWith('/'), `${m[1]} is not relative`);
  for (const f of [...srcs, 'app.css', 'icon.svg', 'manifest.webmanifest']) assert.ok(fs.existsSync(path.join(ROOT, 'public', f)), `${f} does not exist`);
  const js = read('public/app.js');
  assert.ok(!/style\s*=|\.style\.|setAttribute\('style|\son[a-z]+=|<script/i.test(js), 'the page writes a style or a handler');
  assert.ok(!/geolocation|getCurrentPosition|watchPosition|getUserMedia|Notification|navigator\.contacts|eval\(|new Function|MediaRecorder|document\.cookie/.test(js), 'it never asks where you are');
  assert.ok(js.includes("const BASE = location.pathname.replace(/[^/]*$/, '');") && js.includes('fetch(BASE + url'));
  assert.ok(!/fetch\(['"]\//.test(js), 'a URL that is not relative to BASE');
  assert.ok(js.includes("headers['X-Odo-Link'] = state.share.key"));
  assert.ok(js.indexOf("history.replaceState(null, '', location.pathname + location.search);") < js.indexOf('await takeLink(link);'));
  assert.ok(!/api\/l\/[^`'"]*\.key/.test(js), 'the key is never put in a URL the server sees');
  // Everything drawn from the log is escaped.
  for (const raw of ['${t.from}', '${t.to}', '>${r.to}', '${t.note}', '>${state.doc.title}<', '${Core.tripLabel(t)}', '${Core.tripLabel(r)}', '${g.name}<', '${w.label}<', '${v.from}"', '${v.note}"']) assert.ok(!js.includes(raw), `${raw} is drawn unescaped`);
  // The spreadsheet is made on the phone, from the same rules, and is not sent anywhere.
  assert.ok(js.includes("new Blob([Core.csv(state.doc, today(), p.year)], { type: 'text/csv;charset=utf-8' })") && js.includes('URL.revokeObjectURL(url)'));
  // Every data-act the page writes has a handler, and every handler is used.
  const acts = new Set([...(html + js).matchAll(/data-act="([a-z-]+)"/g)].map((m) => m[1]));
  const block = js.slice(js.indexOf('const acts = {'), js.indexOf("document.addEventListener('click'"));
  const handled = new Set([...block.matchAll(/^ {4}(?:async )?'?([a-z-]+)'?\(/gm)].map((m) => m[1]));
  assert.ok(acts.size >= 22, String(acts.size));
  for (const a of acts) assert.ok(handled.has(a), `nothing handles data-act="${a}"`);
  for (const a of handled) assert.ok(acts.has(a), `a handler nothing calls: ${a}`);
  const forms = new Set([...js.matchAll(/data-form="([a-z]+)"/g)].map((m) => m[1]));
  assert.deepStrictEqual([...forms].sort(), ['details', 'route', 'trip']);
  assert.ok(js.includes('const forms = { trip: submitTrip, route: submitRoute, details: submitDetails };'));
  // Every action the page sends is one the door knows - and it sends them all.
  const core = read('public/odo-core.js');
  const sent = new Set([...js.matchAll(/\{ t: '([a-z]+)'/g)].map((m) => m[1]));
  assert.deepStrictEqual([...sent].sort(), ['add', 'del', 'details', 'edit', 'route', 'unroute']);
  for (const t of sent) assert.ok(core.includes(`a.t === '${t}'`), `no rule for ${t}`);
  assert.strictEqual((core.match(/a\.t === '[a-z]+'/g) || []).length, sent.size, 'a rule the page never uses');
  const tabs = [...html.matchAll(/data-act="tab" data-tab="([a-z]+)"/g)].map((m) => m[1]);
  assert.deepStrictEqual(tabs, ['log', 'year', 'more', 'log', 'year', 'more']);
  assert.ok(js.includes("state.tab === 'year' ? yearPage(p) : state.tab === 'more' ? morePage(p) : logPage(p)"));
  // Every class the page writes for this app exists in the stylesheet.
  const css = read('public/app.css');
  for (const c of ['stand', 'trip', 'when', 'far', 'months', 'mrow', 'mname', 'meter', 'track', 'fill', 'picks', 'gbtn', 'seg', 'note', 'linkbox', 'pre', 'ribbon', 'steps', 'hero', 'lede', 'empty', 'addbar', 'check', 'two', 'field', 'input', 'sheet', 'toast', 'tabbar', 'topnav', 'section-title', 'g-head', 'btn-row', 'danger', 'ghost', 'block', 'close', 'err', 'tag', 'num', 'mt8', 'mt16', 'mt24', 'mb0', 'first', 'item', 'grow', 'hint', 'list', 'small', 'muted', 'card']) assert.ok(new RegExp(`\\.${c}[ .{:,\\[>+]`).test(css), `.${c} has no style`);
  assert.ok(js.includes('aria-pressed="${y === p.year}"') && js.includes('role="group" aria-label="Year"'));
  assert.ok(js.includes("document.visibilityState === 'visible' && !sheetOpen()) refresh(true); }, 20000);"));
  const man = JSON.parse(read('public/manifest.webmanifest'));
  assert.deepStrictEqual([man.start_url, man.name], ['./', 'Odo']);
});

test('the copy and the switches: no model is called and none is claimed; the page says what is kept, that it is a record and not tax advice, that it does not know the rate and that a link lets its holder change the log; the memory switch is refused on Cloud Run; the notes carry no address or session link', () => {
  const pkg = JSON.parse(read('package.json'));
  assert.deepStrictEqual(Object.keys(pkg.dependencies).sort(), ['@google-cloud/firestore', '@simplewebauthn/server', 'express']);
  assert.ok(pkg.scripts.test.includes('REQUIRE_VERIFIED_FOR_FREE_AI=0') && pkg.scripts.test.includes('ODO_MEMORY=1'));
  const server = read('server.js');
  assert.ok(!/anthropic|claude|openai|messages\.create|FAKE_AI/i.test(server.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '')), 'the server has no model client');
  assert.ok(!/requireBudget|recordUsage/.test(server));
  const page = read('public/app.js') + read('public/index.html');
  assert.ok(page.includes('Free, no sign-in, no AI.') && page.includes('No email, no account, no AI, and it never asks for your location.'));
  assert.ok(!/\bAI-powered|smart suggestions|we use AI|powered by|IRS-approved|IRS compliant|audit-proof|guaranteed/i.test(page));
  assert.ok(page.includes('It is a record, not tax advice.') && page.includes('It is not tax advice: check this year’s rate and rules, or ask your accountant.'));
  assert.ok(page.includes('Odo does not know it; type it and the year is priced.'));
  assert.ok(page.includes('it does not convert them'));
  assert.ok(page.includes('Anyone with it can read the log - and change it'));
  assert.ok(page.includes('deleted 400 days after it was last changed') && page.includes('Until you put it on a link, all of it stays on this phone.'));
  // No rate is built in: the rules hold no number that could go stale.
  assert.ok(!/\b(0?\.?7[0-9](\.5)?|6[5-9](\.5)?) ?(cents|¢)/.test(read('public/odo-core.js').replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '')));
  assert.strictEqual(C.LIMITS.keepDays, 400);
  const store = read('lib/store.js');
  assert.ok(store.includes("if (MEMORY && process.env.K_SERVICE)") && store.includes("process.env.ODO_COLLECTION_PREFIX"));
  const md = read('CLAUDE.md');
  for (const need of ['No model', '400 days', 'X-Odo-Link', 'Not built, on purpose', 'tenths', 'business', 'not tax advice']) assert.ok(md.includes(need), `CLAUDE.md does not mention ${need}`);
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
// The server stands on the evening of Tuesday, December 15, 2026.
let tick = 0;
clock.now = () => NOW + (++tick);
const GONE = 'This log isn’t here any more. It may have been deleted, or the link was switched off.';
const LIST = (over) => ({ title: 'Petal & Stem van', unit: 'mi', rate: 0, routes: { [RID(1)]: MARKET }, trips: { [TID(1)]: { ...MARKET, d: '2026-12-14' }, [TID(2)]: { ...BANK, d: '2026-12-10' } }, ...(over || {}) });
/** A phone puts its log on a link; `open` is any device that holds the link. */
async function share(over, c) {
  c = c || client();
  const r = await c('POST', '/api/lists', LIST(over));
  assert.strictEqual(r.status, 200, r.text);
  const sw = { id: r.data.id, key: r.data.key, g: r.data.g };
  sw.open = (phone) => {
    const p = phone || client();
    const h = { 'X-Odo-Link': sw.key };
    return { c: p, get: (q) => p('GET', `/api/l/${sw.id}${q || ''}`, undefined, h), act: (action) => p('POST', `/api/l/${sw.id}/act`, { action }, h), del: () => p('DELETE', `/api/l/${sw.id}`, undefined, h) };
  };
  return sw;
}

test('signed out: the page, its headers and the health check answer; nothing needs an account; an unknown API path is a JSON 404', async () => {
  const c = client();
  const page = await c('GET', '/');
  assert.strictEqual(page.status, 200);
  assert.ok(page.text.includes('<title>Odo'));
  assert.strictEqual(page.headers.get('content-security-policy'), "script-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'self' https://strongtechnicalconsulting.com https://www.strongtechnicalconsulting.com");
  assert.strictEqual(page.headers.get('x-content-type-options'), 'nosniff');
  assert.strictEqual(page.headers.get('referrer-policy'), 'no-referrer');
  assert.strictEqual(page.headers.get('x-powered-by'), null);
  for (const f of ['app.js', 'app.css', 'odo-core.js', 'demo.js', 'verify-banner.js', 'icon.svg', 'manifest.webmanifest']) assert.strictEqual((await c('GET', `/${f}`)).status, 200, f);
  assert.deepStrictEqual((await c('GET', '/api/health')).data, { ok: true, store: 'memory' });
  assert.strictEqual((await c('GET', '/api/auth/me')).data.signedIn, false);
  const nf = await c('GET', '/api/nope');
  assert.deepStrictEqual([nf.status, nf.data.error], [404, 'Not found.']);
  // A deep link is the page (the example opens from #try).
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
  // The page's own request is fine.
  assert.strictEqual((await c('POST', '/api/lists', LIST(), { 'Sec-Fetch-Site': 'same-origin', Origin: base.replace(/\/odo$/, '') })).status, 200);
  const sw = await share();
  assert.strictEqual((await client()('DELETE', `/api/l/${sw.id}`, undefined, { 'X-Odo-Link': sw.key, 'Sec-Fetch-Site': 'cross-site' })).status, 403);
  assert.strictEqual((await sw.open().get()).status, 200);
});

test('putting a log on a link: no account; the phone sends what it holds and is answered once with the id and key; what is stored is the cleaned log and nothing else that was posted; a whole year fits in one request', async () => {
  const c = client();
  const r = await c('POST', '/api/lists', { ...LIST(), share: 'A'.repeat(22), v: 50, id: 'mine', createdAt: 'x', host: { name: 'x' }, trips: { [TID(1)]: { ...MARKET, d: '2026-12-14', evil: 1 } } });
  assert.strictEqual(r.status, 200, r.text);
  assert.ok(C.isListId(r.data.id) && C.isKey(r.data.key) && r.data.key !== 'A'.repeat(22));
  assert.strictEqual(r.headers.get('cache-control'), 'no-store');
  assert.strictEqual(r.headers.get('x-robots-tag'), 'noindex, nofollow');
  assert.deepStrictEqual(Object.keys(r.data.g).sort(), ['id', 'rate', 'routes', 't', 'title', 'trips', 'unit']);
  const doc = await store.get('lists', r.data.id);
  assert.deepStrictEqual(Object.keys(doc).sort(), ['createdAt', 'id', 'rate', 'routes', 'share', 'title', 'trips', 'unit', 'updatedAt', 'v']);
  assert.deepStrictEqual(Object.keys(doc.trips[TID(1)]).sort(), ['at', 'd', 'from', 'note', 'rt', 'tenths', 'to', 'why']);
  assert.strictEqual(r.set.length, 0, 'no cookie is set: the link is the only key');
  const e = await client()('POST', '/api/lists', {});
  assert.deepStrictEqual([e.status, e.data.g.title, e.data.g.unit, e.data.g.rate, Object.keys(e.data.g.trips).length], [200, 'Mileage log', 'mi', 0, 0]);
  // The example's 202 trips - and a log at its limit of 1,500.
  const big = await client()('POST', '/api/lists', C.view(D.make(TODAY)));
  assert.deepStrictEqual([big.status, Object.keys(big.data.g.trips).length, Object.keys(big.data.g.routes).length], [200, 202, 4]);
  const full = {}; for (let i = 0; i < 1500; i++) full[TID(i)] = { ...CLIENT, d: '2026-06-01', note: 'A note about as long as one usually is' };
  const max = await client()('POST', '/api/lists', { trips: full });
  assert.deepStrictEqual([max.status, Object.keys(max.data.g.trips).length], [200, 1500]);
  const bad = await client()('POST', '/api/lists', LIST({ title: `mail me ${['x', 'example.com'].join(AT)}` }));
  assert.deepStrictEqual([bad.status, /email/.test(bad.data.error)], [400, true]);
  assert.strictEqual((await client()('POST', '/api/lists', LIST({ trips: { [TID(1)]: { ...BANK, d: '2031-01-01' } } }))).status, 400);
  assert.strictEqual((await client()('POST', '/api/lists', LIST({ rate: 72.5 }))).status, 400);
});

test('two devices, one log: the second opens the link, both log and change trips, each sees the other’s on its next read; "since" answers "same" when nothing moved; "today" is the server’s day', async () => {
  const sw = await share();
  const a = sw.open(), b = sw.open();
  const first = await b.get();
  assert.deepStrictEqual([first.status, Object.keys(first.data.g.trips).length, first.data.g.t], [200, 2, '1']);
  assert.deepStrictEqual((await b.get('?since=1')).data, { same: true, t: '1' });
  const add = await b.act({ t: 'add', id: TID(3), trip: { ...CLIENT, d: TODAY, note: 'Quote' } });
  assert.deepStrictEqual([add.status, add.data.g.trips[TID(3)].note, add.data.g.t], [200, 'Quote', '2']);
  assert.strictEqual((await a.act({ t: 'route', id: RID(2), route: BANK })).data.g.routes[RID(2)].to, 'Bank');
  const seen = await b.get('?since=2');
  assert.deepStrictEqual([Object.keys(seen.data.g.trips).length, Object.keys(seen.data.g.routes).length, seen.data.g.t], [3, 2, '3']);
  // The same taps again change nothing and the version stays.
  assert.strictEqual((await b.act({ t: 'add', id: TID(3), trip: { ...CLIENT, d: TODAY } })).data.g.t, '3');
  assert.strictEqual((await a.act({ t: 'route', id: RID(2), route: BANK })).data.g.t, '3');
  assert.strictEqual((await a.act({ t: 'edit', id: TID(1), trip: { ...MARKET, d: '2026-12-14', tenths: 190 } })).data.g.trips[TID(1)].tenths, 190);
  assert.strictEqual((await b.act({ t: 'del', id: TID(2) })).data.g.trips[TID(2)], undefined);
  assert.strictEqual((await a.act({ t: 'unroute', id: RID(1) })).data.g.routes[RID(1)], undefined);
  const det = await b.act({ t: 'details', title: 'Second van', unit: 'km', rate: 725 });
  assert.deepStrictEqual([det.data.g.title, det.data.g.unit, det.data.g.rate], ['Second van', 'km', 725]);
  const p = C.plan((await a.get()).data.g, TODAY);
  assert.deepStrictEqual([p.count, p.tenths, p.cents], [2, 473, 3429]);
  // A trip dated after the server's tomorrow is refused, whatever the device's clock says.
  const future = await a.act({ t: 'add', id: TID(9), trip: { ...BANK, d: '2026-12-17' } });
  assert.deepStrictEqual([future.status, future.data.error], [400, 'That day hasn’t happened yet.']);
  assert.strictEqual((await a.act({ t: 'add', id: TID(9), trip: { ...BANK, d: '2026-12-16' } })).status, 200, 'tomorrow is allowed: a device may be a time zone ahead');
  assert.strictEqual((await a.act({ t: 'edit', id: TID(40), trip: { ...BANK, d: TODAY } })).status, 404);
  assert.strictEqual((await a.act({ t: 'nope' })).status, 400);
  assert.strictEqual((await a.act(undefined)).status, 400);
});

test('many taps at once: twenty devices each log a trip at the same moment and all twenty are in the log; the same trip sent twenty times is in once', async () => {
  const sw = await share();
  const adds = await Promise.all(Array.from({ length: 20 }, (_, i) => sw.open().act({ t: 'add', id: TID(100 + i), trip: { ...BANK, d: TODAY } })));
  assert.ok(adds.every((r) => r.status === 200), adds.map((r) => r.status).join());
  const g = (await sw.open().get()).data.g;
  assert.deepStrictEqual([Object.keys(g.trips).length, g.t], [22, '21']);
  const same = await Promise.all(Array.from({ length: 20 }, () => sw.open().act({ t: 'add', id: TID(500), trip: { ...MARKET, d: TODAY } })));
  assert.ok(same.every((r) => r.status === 200));
  const g2 = (await sw.open().get()).data.g;
  assert.deepStrictEqual([Object.keys(g2.trips).length, g2.t], [23, '22'], 'one write, not twenty');
  // Without the queue the same adds lose rows - the queue is what keeps them.
  const lid = G.newListId();
  await store.set('lists', lid, { trips: {}, v: 1 });
  await Promise.all([1, 2, 3].map((i) => store._unsafeUpdate('lists', lid, (cur) => ({ ...cur, trips: { ...cur.trips, [TID(i)]: 1 } }))));
  assert.ok(Object.keys((await store.get('lists', lid)).trips).length < 3);
});

test('the same 404, word for word, for an id that never was, a malformed one, a wrong key, no key and a list that was deleted - on every route', async () => {
  const sw = await share();
  const other = await share();
  const c = client();
  const tries = [
    ['GET', `/api/l/${G.newListId()}`, { 'X-Odo-Link': sw.key }],
    ['GET', '/api/l/short', { 'X-Odo-Link': sw.key }],
    ['GET', `/api/l/${sw.id}`, { 'X-Odo-Link': other.key }],
    ['GET', `/api/l/${sw.id}`, {}],
    ['GET', `/api/l/${sw.id}`, { 'X-Odo-Link': 'x' }],
    ['GET', `/api/l/${sw.id}?key=${sw.key}`, {}], // the key in the address opens nothing
    ['POST', `/api/l/${sw.id}/act`, { 'X-Odo-Link': other.key }],
    ['DELETE', `/api/l/${sw.id}`, { 'X-Odo-Link': other.key }],
    ['DELETE', `/api/l/${G.newListId()}`, { 'X-Odo-Link': sw.key }],
  ];
  for (const [m, p, h] of tries) {
    const r = await c(m, p, m === 'POST' ? { action: { t: 'del', id: TID(1) } } : undefined, h);
    assert.deepStrictEqual([r.status, r.data], [404, { error: GONE, code: 'gone' }], `${m} ${p}`);
  }
  assert.strictEqual(Object.keys((await sw.open().get()).data.g.trips).length, 2, 'nothing was changed by any of it');
  // Stop sharing: gone at once for both phones, and the document is not kept.
  const a = sw.open(), b = sw.open();
  assert.deepStrictEqual((await a.del()).data, { ok: true });
  assert.deepStrictEqual((await b.get()).data, { error: GONE, code: 'gone' });
  assert.deepStrictEqual((await b.act({ t: 'del', id: TID(1) })).data, { error: GONE, code: 'gone' });
  assert.strictEqual(await store.get('lists', sw.id), null);
  assert.strictEqual((await other.open().get()).status, 200);
});

test('a log on a link is deleted by the read that finds it 400 days after its last change - long enough to outlive the year it records - and a change starts the 400 days again', async () => {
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

test('the limiters: ten shared lists an hour from one address; thirty distinct wrong ids or keys and an address waits, even with the right one - while the same dead link asked for again and again is not guessing', async () => {
  const c = client('203.0.113.9');
  for (let i = 0; i < LIMITS.listsPerIp; i++) assert.strictEqual((await c('POST', '/api/lists', {})).status, 200);
  const over = await c('POST', '/api/lists', {});
  assert.deepStrictEqual([over.status, /10 shared lists/.test(over.data.error)], [429, true]);
  assert.strictEqual((await client('203.0.113.10')('POST', '/api/lists', {})).status, 200, 'another address is not held up');
  // A phone left open on a deleted list asks for the same id every 8 seconds: never blocked.
  const sw = await share();
  const dead = G.newListId();
  const patient = client('203.0.113.20');
  for (let i = 0; i < 40; i++) assert.strictEqual((await patient('GET', `/api/l/${dead}`, undefined, { 'X-Odo-Link': sw.key })).status, 404);
  assert.strictEqual((await patient('GET', `/api/l/${sw.id}`, undefined, { 'X-Odo-Link': sw.key })).status, 200);
  // Guessing: thirty different ids, then even the right link waits.
  const guesser = client('203.0.113.30');
  for (let i = 0; i < LIMITS.missesPerIp; i++) assert.strictEqual((await guesser('GET', `/api/l/${G.newListId()}`, undefined, { 'X-Odo-Link': sw.key })).status, 404);
  const held = await guesser('GET', `/api/l/${sw.id}`, undefined, { 'X-Odo-Link': sw.key });
  assert.deepStrictEqual([held.status, /Too many wrong links/.test(held.data.error)], [429, true]);
  // Guessing keys on a real list counts the same way.
  const keys = client('203.0.113.40');
  for (let i = 0; i < LIMITS.missesPerIp; i++) assert.strictEqual((await keys('GET', `/api/l/${sw.id}`, undefined, { 'X-Odo-Link': G.newKey() })).status, 404);
  assert.strictEqual((await keys('GET', `/api/l/${sw.id}`, undefined, { 'X-Odo-Link': sw.key })).status, 429);
  assert.deepStrictEqual([LIMITS.writesPerIp, LIMITS.writesPerList], [600, 400]);
});

test('hostile input: a huge body is a 413, broken JSON a 400, markup and addresses never get in, ids that look like object keys do nothing, and nothing the server did not mean to say is said', async () => {
  const sw = await share();
  const p = sw.open();
  const big = await p.c('POST', `/api/l/${sw.id}/act`, JSON.stringify({ action: { t: 'add', id: TID(9), trip: { ...BANK, d: TODAY, note: 'x'.repeat(600000) } } }), { 'X-Odo-Link': sw.key });
  assert.deepStrictEqual([big.status, big.data.error], [413, 'That is too much to send at once.']);
  const broken = await p.c('POST', `/api/l/${sw.id}/act`, '{"action": ', { 'X-Odo-Link': sw.key });
  assert.deepStrictEqual([broken.status, broken.data.error], [400, 'That request could not be read.']);
  for (const text of ['<script>alert(1)</script>', `me${AT}example.com`, 'http://x.example/y', PHONE, `${RLO}<b>`]) {
    for (const field of ['from', 'to', 'note']) {
      const r = await p.act({ t: 'add', id: TID(9), trip: { ...BANK, d: TODAY, [field]: text } });
      assert.strictEqual(r.status, 400, `${field}: ${text}`);
      assert.ok(!r.text.includes('<script>'));
    }
    assert.strictEqual((await p.act({ t: 'route', id: RID(9), route: { ...BANK, to: text } })).status, 400);
    assert.strictEqual((await p.act({ t: 'details', title: text })).status, 400);
  }
  for (const id of ['__proto__', 'constructor', 'trips', 'routes', `${TID(1)}.tenths`, '', null, 5, { a: 1 }]) {
    assert.strictEqual((await p.act({ t: 'add', id, trip: { ...BANK, d: TODAY } })).status, 400);
    assert.strictEqual((await p.act({ t: 'route', id, route: BANK })).status, 400);
    assert.strictEqual((await p.act({ t: 'del', id })).status, 200);
    assert.strictEqual((await p.act({ t: 'unroute', id })).status, 200);
    assert.strictEqual((await p.act({ t: 'edit', id, trip: { ...BANK, d: TODAY } })).status, 404);
  }
  for (const tenths of [-5, 0, 1e9, 'far', null, 1.5, { a: 1 }, [10]]) assert.strictEqual((await p.act({ t: 'add', id: TID(9), trip: { ...BANK, d: TODAY, tenths } })).status, 400, String(tenths));
  for (const rate of [-1, 1e9, '70', 72.5, null]) assert.strictEqual((await p.act({ t: 'details', rate })).status, 400, String(rate));
  const g = (await p.get()).data.g;
  assert.deepStrictEqual([Object.keys(g.trips).sort(), Object.keys(g.routes), g.rate, g.title], [[TID(1), TID(2)], [RID(1)], 0, 'Petal & Stem van']);
  assert.strictEqual(({}).polluted, undefined);
  // An error that is not the app's own is answered with the route's words, not its own.
  const real = store.transactKeys;
  store.transactKeys = async () => { throw new Error('secret detail at /srv/app'); };
  const quiet = console.error; console.error = () => {};
  try {
    const r = await p.act({ t: 'del', id: TID(1) });
    assert.deepStrictEqual([r.status, r.data], [500, { error: 'Could not save that.' }]);
  } finally { store.transactKeys = real; console.error = quiet; }
});

test('the shared account is mounted like every lab app’s - and nothing in Odo asks for it or spends from it', async () => {
  const c = client();
  const r = await c('POST', '/api/auth/register', { email: ['wren', 'example.com'].join(AT), password: 'a long enough password' });
  assert.strictEqual(r.status, 200, r.text);
  const me = await c('GET', '/api/auth/me');
  assert.strictEqual(me.data.signedIn, true);
  // Signed in or not, a list is opened by its link and nothing else.
  const sw = await share(undefined, c);
  assert.strictEqual((await c('GET', `/api/l/${sw.id}`)).status, 404, 'being signed in opens nothing');
  assert.strictEqual((await sw.open().get()).status, 200);
  assert.ok(identityStore);
});

test('what the store holds: logs on a link and nothing else - place names, purposes, notes, distances and the link key; no address, no account id, no cookie, nothing about where a device is', async () => {
  const c = client();
  await c('POST', '/api/auth/register', { email: ['ivo', 'example.com'].join(AT), password: 'a long enough password' });
  const sw = await share(undefined, c);
  await sw.open(c).act({ t: 'add', id: TID(3), trip: { ...CLIENT, d: TODAY } });
  const all = JSON.parse(store._dump());
  assert.deepStrictEqual(all.map((x) => x[0]), ['lists']);
  const dump = store._dump();
  assert.ok(!dump.includes('example.com') && !dump.includes(c.ip), 'no address of either kind');
  assert.ok(!/"lat"|"lng"|"lon"|"coords"|"ip"|"ua"/.test(dump));
  const doc = await store.get('lists', sw.id);
  assert.deepStrictEqual(Object.keys(doc).sort(), ['createdAt', 'id', 'rate', 'routes', 'share', 'title', 'trips', 'unit', 'updatedAt', 'v']);
  assert.deepStrictEqual([doc.share, doc.v], [sw.key, 2]);
});

/* ---------------- run ---------------- */

(async () => {
  const hostApp = express();
  hostApp.set('trust proxy', 1);
  hostApp.disable('x-powered-by');
  hostApp.use('/odo', app);
  const server = http.createServer(hostApp).listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/odo`;
  let failed = 0;
  for (const t of tests) {
    try { await t.fn(); console.log(`  ok  ${t.name}`); } catch (err) { failed++; console.log(`  FAIL ${t.name}\n       ${err.stack.split('\n').slice(0, 8).join('\n       ')}`); }
  }
  server.close();
  console.log(`\n${tests.length - failed}/${tests.length} passed`);
  process.exit(failed ? 1 : 0);
})();
