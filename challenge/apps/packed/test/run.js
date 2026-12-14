// The rules first (text, days, ids and the link, people, a thing, the
// starter lists, the door, where things stand, the words, the example),
// then the look, the page's promises and the copy, then end to end against
// the memory store:
//   PACKED_MEMORY=1 node test/run.js   (or `npm test`)
//
// The HTTP half drives the real Express app mounted under /packed, the way
// the lab mounts it, so the parser, the headers and the limiters run as
// deployed. The server's clock is stood on one day (`clock.now`). Every
// name here is made up; phone numbers are built from pieces so no file
// carries one.

const assert = require('assert');
const fs = require('fs');
const http = require('http');
const path = require('path');
const express = require('express');

if (process.env.PACKED_MEMORY !== '1') {
  console.error('run with PACKED_MEMORY=1');
  process.exit(1);
}

const { app, store, identityStore, clock, LIMITS } = require('../server');
const C = require('../public/packed-core');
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

/* A list built by hand for the rules: four days before they leave. */
const NOW = Date.parse('2026-12-14T19:00:00Z');
const TODAY = '2026-12-14';
const IID = (n) => `i${String(n).padStart(8, '0')}`;
const PID = (n) => `p${String(n).padStart(8, '0')}`;
let seq = 0;
const ctx = () => ({ now: NOW + (++seq) * 1000, today: TODAY });
const blank = (over) => ({ id: 'AAAAbbbbCCCCdddd', title: 'Christmas at Grandma’s', when: '2026-12-18', nights: 4, weather: 'cold', v: 1, share: 'S'.repeat(22), people: {}, items: {}, updatedAt: new Date(NOW).toISOString(), ...(over || {}) });
const act = (doc, a) => C.patch(doc, C.act(doc, a, ctx()));
const MAJA = PID(1), ELSA = PID(2), NILS = PID(3);
/** Maja (adult), Elsa (child), Nils (baby); a few things each, two shared, two jobs. */
function family() {
  let d = blank();
  d = act(d, { t: 'person', id: MAJA, name: 'Maja', kind: 'adult' });
  d = act(d, { t: 'person', id: ELSA, name: 'Elsa', kind: 'kid' });
  d = act(d, { t: 'person', id: NILS, name: 'Nils', kind: 'baby' });
  const rows = [[MAJA, 'Tops', 4], [MAJA, 'Toothbrush', 1, true], [ELSA, 'Pyjamas', 2], [ELSA, 'The toy they sleep with', 1, true], [NILS, 'Nappies', 24], ['all', 'Tickets and ID', 1, true], ['all', 'The presents', 1], ['door', 'Heating turned down'], ['door', 'Door locked']];
  rows.forEach(([who, name, n, late], i) => { d = act(d, { t: 'add', id: IID(i + 1), item: { name, who, n, late } }); });
  return d;
}

/* ================================================================== *
 * The rules
 * ================================================================== */

test('text: cleaned to one line and a length; an email address, a link, a phone number and markup are refused with a reason, never quietly changed; hidden characters are taken out', () => {
  assert.strictEqual(C.cleanName('  Wash \n bag  '), 'Wash bag');
  assert.strictEqual(C.cleanName(`Co${ZW}at${RLO}`), 'Co at');
  assert.strictEqual(C.cleanName(42), '');
  assert.strictEqual(C.cleanWho('Auntie Bea'), 'Auntie Bea');
  throwsWith(() => C.cleanName(`ada${AT}example.com`), 400, /email/);
  throwsWith(() => C.cleanName(`ada${FW_AT}example.com`), 400, /email/); // a full-width @ is still one
  throwsWith(() => C.cleanName('see https://example.com'), 400, /links/);
  throwsWith(() => C.cleanTitle('book at stays.com'), 400, /links/);
  throwsWith(() => C.cleanWho(PHONE), 400, /phone/);
  throwsWith(() => C.cleanName('<b>coat</b>'), 400, /</);
  throwsWith(() => C.cleanName('x'.repeat(C.LIMITS.name + 1)), 400, /40/);
  throwsWith(() => C.cleanWho('x'.repeat(C.LIMITS.who + 1)), 400, /24/);
  for (const ok of ['Size 5 nappies', 'Grandma’s casserole dish', 'Passports (x4)', 'SPF 50', 'Jumper #2']) assert.strictEqual(C.cleanName(ok), ok);
});

test('days and the trip: a real day only, a month back to 400 days on; 1 to 30 nights; cold, mild or hot; the countdown in words', () => {
  assert.ok(C.isDay('2026-12-18') && !C.isDay('2026-02-30') && !C.isDay('18/12/2026') && !C.isDay(20261218) && !C.isDay(''));
  assert.strictEqual(C.daysTo('2026-12-18', TODAY), 4);
  assert.strictEqual(C.daysTo('nope', TODAY), null);
  assert.strictEqual(C.cleanWhen('2027-03-04', TODAY), '2027-03-04');
  throwsWith(() => C.cleanWhen('2026-10-01', TODAY), 400, /within/);
  throwsWith(() => C.cleanWhen('2028-06-01', TODAY), 400, /within/);
  throwsWith(() => C.cleanWhen('soon', TODAY), 400, /day you leave/);
  assert.strictEqual(C.dayWords('2026-12-18'), 'Friday, December 18');
  assert.deepStrictEqual(['2026-12-18', '2026-12-15', '2026-12-14', '2026-12-13'].map((w) => C.countdown(w, TODAY)), ['Leaving in 4 days', 'Leaving tomorrow', 'Leaving today', 'You’ve left']);
  assert.deepStrictEqual([1, 30, '4'].map(C.cleanNights), [1, 30, 4]);
  for (const n of [0, 31, 2.5, 'four', undefined, null, -1]) throwsWith(() => C.cleanNights(n), 400, /How many nights/);
  assert.ok(C.isWeather('cold') && C.isWeather('hot') && !C.isWeather('snow') && !C.isWeather('constructor'));
  assert.ok(C.isKind('baby') && !C.isKind('dog') && !C.isKind('__proto__'));
});

test('ids and the link: a thing’s id and a person’s id are safe as keys inside a document and cannot be mistaken for each other; the link is "<id>.<key>" and nothing else parses', () => {
  assert.ok(C.isItemId('i0123abcd') && !C.isItemId('i0123abc') && !C.isItemId('i0123ABCD') && !C.isItemId('__proto__') && !C.isItemId('i0123abcd.x') && !C.isItemId(7) && !C.isItemId('p0123abcd'));
  assert.ok(C.isPersonId('p0123abcd') && !C.isPersonId('i0123abcd') && !C.isPersonId('all') && !C.isPersonId('door') && !C.isPersonId('people'));
  const id = G.newListId(), key = G.newKey();
  assert.ok(C.isListId(id) && C.isKey(key) && !C.isListId(key) && !C.isKey(id));
  assert.deepStrictEqual(C.parseLink(`${id}.${key}`), { id, key });
  for (const bad of ['', id, `${id}.`, `${id}.${key}x`, `${id}/${key}`, null, `${key}.${id}`]) assert.strictEqual(C.parseLink(bad), null);
  assert.ok(G.canOpen({ share: key }, key) && !G.canOpen({ share: key }, G.newKey()) && !G.canOpen({ share: key }, '') && !G.canOpen({}, key) && !G.canOpen(null, key));
});

test('people: a first name and adult, child or baby; eight to a trip; the same person twice is one; a change of name or kind is a change, the same again is not', () => {
  assert.deepStrictEqual(C.cleanPerson({ name: ' Maja ', kind: 'adult', extra: 1 }, 5), { name: 'Maja', kind: 'adult', at: 5 });
  throwsWith(() => C.cleanPerson({ name: '', kind: 'adult' }, 1), 400, /first name/);
  throwsWith(() => C.cleanPerson({ name: 'Rex', kind: 'dog' }, 1), 400, /Adult, child or baby/);
  throwsWith(() => C.cleanPerson(null, 1), 400);
  let d = family();
  assert.deepStrictEqual(C.peopleOf(d).map((p) => [p.name, p.kind]), [['Maja', 'adult'], ['Elsa', 'kid'], ['Nils', 'baby']]);
  assert.ok(!C.changed(C.act(d, { t: 'person', id: MAJA, name: 'Maja', kind: 'adult' }, ctx())));
  d = act(d, { t: 'person', id: ELSA, name: 'Elsa-May', kind: 'kid' });
  assert.deepStrictEqual(C.peopleOf(d).map((p) => p.name), ['Maja', 'Elsa-May', 'Nils'], 'her place does not move');
  throwsWith(() => C.act(d, { t: 'person', id: 'people', name: 'X', kind: 'adult' }, ctx()), 400);
  throwsWith(() => C.act(d, { t: 'person', id: PID(9), name: '<i>', kind: 'adult' }, ctx()), 400);
  for (let i = 4; i <= C.LIMITS.people; i++) d = act(d, { t: 'person', id: PID(i), name: `Guest ${i}`, kind: 'adult' });
  assert.strictEqual(C.peopleOf(d).length, 8);
  throwsWith(() => C.act(d, { t: 'person', id: PID(9), name: 'Ninth', kind: 'adult' }, ctx()), 400, /8 people/);
  // ...but one of the eight can still be changed.
  assert.ok(C.changed(C.act(d, { t: 'person', id: PID(8), name: 'Renamed', kind: 'kid' }, ctx())));
});

test('a thing to pack: a name, whose it is (a person on the trip, everyone’s, or a job on the way out), how many (1 to 99) and whether it waits for the morning; anything else is refused or dropped', () => {
  const pids = [MAJA];
  assert.deepStrictEqual(C.cleanItem({ name: 'Tops', who: MAJA, n: 4, extra: 'x', done: true }, 9, pids), { name: 'Tops', who: MAJA, n: 4, late: false, at: 9 });
  assert.deepStrictEqual(C.cleanItem({ name: 'Tickets', who: 'all', late: true }, 1, pids), { name: 'Tickets', who: 'all', n: 1, late: true, at: 1 });
  // A job is not a thing: it has no count and never waits for the morning.
  assert.deepStrictEqual(C.cleanItem({ name: 'Bins out', who: 'door', n: 7, late: true }, 1, pids), { name: 'Bins out', who: 'door', n: 1, late: false, at: 1 });
  throwsWith(() => C.cleanItem({ name: '', who: 'all' }, 1, pids), 400, /what it is/);
  throwsWith(() => C.cleanItem(null, 1, pids), 400);
  for (const who of [ELSA, 'nobody', '', undefined, 'constructor', 'people', 7]) throwsWith(() => C.cleanItem({ name: 'Coat', who }, 1, pids), 400, /whose/);
  for (const n of [0, 100, 2.5, 'six', -1]) throwsWith(() => C.cleanItem({ name: 'Socks', who: 'all', n }, 1, pids), 400, /How many/);
  // Truthy is not true.
  assert.strictEqual(C.cleanItem({ name: 'x', who: 'all', late: 1 }, 1, pids).late, false);
  assert.deepStrictEqual([C.label({ name: 'Tops', n: 4 }), C.label({ name: 'Coat', n: 1 })], ['4 × Tops', 'Coat']);
});

test('the lists it starts you with: sized by the nights, changed by the weather, different for an adult, a child and a baby; every one a thing the rules accept; the morning things are marked', () => {
  const names = (k, n, w) => C.starter(k, n, w).map((t) => C.label(t));
  assert.deepStrictEqual(names('adult', 4, 'cold'), ['4 × Tops', '5 × Underwear', '5 × Socks', '2 × Trousers', 'Pyjamas', 'Wash bag', 'Toothbrush', 'Phone charger', 'Coat', 'Hat and gloves', '2 × Jumpers']);
  assert.deepStrictEqual(names('kid', 2, 'hot'), ['3 × Tops', '4 × Underwear', '4 × Socks', 'Trousers', '2 × Pyjamas', 'Toothbrush', 'The toy they sleep with', 'Swimsuit', 'Sun hat', '2 × Shorts']);
  assert.deepStrictEqual(names('baby', 4, 'mild'), ['24 × Nappies', 'Wipes', '6 × Sleepsuits', '6 × Vests', 'Feeding things', 'Change mat', 'Travel cot', 'Comforter']);
  assert.deepStrictEqual(names('baby', 1, 'cold').slice(-2), ['Pramsuit', 'Warm hat']);
  // A long trip does not mean thirty tops: you will wash.
  assert.deepStrictEqual(names('adult', 30, 'mild').slice(0, 4), ['7 × Tops', '8 × Underwear', '8 × Socks', '3 × Trousers']);
  assert.strictEqual(C.starter('baby', 30, 'mild')[0].n, 60);
  assert.deepStrictEqual(C.starter('adult', 3, 'mild').filter((t) => t.late).map((t) => t.name), ['Toothbrush', 'Phone charger']);
  assert.deepStrictEqual(C.starter('kid', 3, 'mild').filter((t) => t.late).map((t) => t.name), ['Toothbrush', 'The toy they sleep with']);
  assert.deepStrictEqual(C.starter('baby', 3, 'mild').filter((t) => t.late).map((t) => t.name), ['Comforter']);
  throwsWith(() => C.starter('dog', 3, 'mild'), 400); throwsWith(() => C.starter('adult', 3, 'snow'), 400); throwsWith(() => C.starter('adult', 0, 'mild'), 400);
  assert.deepStrictEqual(C.starterShared(false).map((t) => t.name), ['Tickets and ID', 'Wallet and keys', 'Medicines', 'Snacks for the journey', 'Spare charger']);
  assert.deepStrictEqual(C.starterShared(true).slice(-2).map((t) => t.name), ['The presents', 'Wrapping paper and tape']);
  assert.strictEqual(C.starterShared('yes').length, 5, 'only a real true takes the presents');
  assert.deepStrictEqual(C.starterDoor().map((t) => t.name), C.DOOR);
  assert.strictEqual(C.DOOR[C.DOOR.length - 1], 'Door locked');
  for (const k of ['adult', 'kid', 'baby']) for (const w of ['cold', 'mild', 'hot']) for (const n of [1, 7, 30]) for (const t of C.starter(k, n, w)) C.cleanItem({ ...t, who: 'all' }, 1, []);
  // Kinds of thing, no brand names.
  assert.ok(!/pampers|huggies|nike|apple|iphone|calpol|lego/i.test(JSON.stringify([C.starter('baby', 3, 'cold'), C.starter('kid', 3, 'hot'), C.starterShared(true)])));
});

test('adding: a thing goes on once (the same tap twice writes nothing); a starter list goes on whole or not at all; two hundred things to a list', () => {
  let d = family();
  assert.ok(!C.changed(C.act(d, { t: 'add', id: IID(1), item: { name: 'Other', who: 'all' } }, ctx())), 'the same id again is the same tap');
  throwsWith(() => C.act(d, { t: 'add', id: 'constructor', item: { name: 'Coat', who: 'all' } }, ctx()), 400);
  throwsWith(() => C.act(d, { t: 'add', id: IID(50), item: { name: 'Coat', who: PID(77) } }, ctx()), 400, /whose/);
  const items = {};
  C.starter('adult', 4, 'cold').forEach((t, i) => { items[IID(100 + i)] = { ...t, who: MAJA }; });
  const c = C.act(d, { t: 'bulk', items }, ctx());
  assert.strictEqual(Object.keys(c.set).length, 11);
  d = C.patch(d, c);
  assert.ok(!C.changed(C.act(d, { t: 'bulk', items }, ctx())), 'the same starter list again adds nothing');
  // They keep the order they were given.
  assert.deepStrictEqual(C.itemsOf(d).filter((it) => it.id >= IID(100)).map((it) => it.name).slice(0, 3), ['Tops', 'Underwear', 'Socks']);
  // One bad row and none go on.
  throwsWith(() => C.act(d, { t: 'bulk', items: { [IID(200)]: { name: 'Fine', who: 'all' }, [IID(201)]: { name: '<x>', who: 'all' } } }, ctx()), 400);
  throwsWith(() => C.act(d, { t: 'bulk', items: { nope: { name: 'x', who: 'all' } } }, ctx()), 400);
  for (const bad of [{}, [], null, 'x', undefined]) throwsWith(() => C.act(d, { t: 'bulk', items: bad }, ctx()), 400);
  const many = {}; for (let i = 0; i <= C.LIMITS.bulk; i++) many[IID(300 + i)] = { name: 'x', who: 'all' };
  throwsWith(() => C.act(d, { t: 'bulk', items: many }, ctx()), 400);
  // Fill it: 200, then no more - by one or by many.
  let n = C.itemsOf(d).length, k = 1000;
  while (n < C.LIMITS.items) { const batch = {}; for (let i = 0; i < Math.min(60, C.LIMITS.items - n); i++) batch[IID(k++)] = { name: 'Sock', who: 'all' }; d = act(d, { t: 'bulk', items: batch }); n = C.itemsOf(d).length; }
  assert.strictEqual(n, 200);
  throwsWith(() => C.act(d, { t: 'add', id: IID(9000), item: { name: 'One more', who: 'all' } }, ctx()), 400, /200 things/);
  throwsWith(() => C.act(d, { t: 'bulk', items: { [IID(9001)]: { name: 'One more', who: 'all' } } }, ctx()), 400, /200 things/);
});

test('ticking, changing and removing: a tick twice writes nothing and un-ticking removes the key; an edit keeps the tick and the place; a thing taken off twice is off once', () => {
  let d = family();
  const c = C.act(d, { t: 'tick', id: IID(1), on: true }, ctx());
  assert.deepStrictEqual(c, { set: { [`items.${IID(1)}.done`]: true }, del: [] });
  d = C.patch(d, c);
  assert.ok(!C.changed(C.act(d, { t: 'tick', id: IID(1), on: true }, ctx())));
  assert.ok(!C.changed(C.act(d, { t: 'tick', id: IID(2), on: 'true' }, ctx())), '`on` must be a real true');
  throwsWith(() => C.act(d, { t: 'tick', id: IID(99), on: true }, ctx()), 404);
  throwsWith(() => C.act(d, { t: 'tick', id: '__proto__', on: true }, ctx()), 404);
  d = act(d, { t: 'edit', id: IID(1), item: { name: 'Tops', who: MAJA, n: 5 } });
  assert.deepStrictEqual([C.itemsOf(d)[0].n, C.itemsOf(d)[0].done, C.itemsOf(d)[0].id], [5, true, IID(1)]);
  assert.ok(!C.changed(C.act(d, { t: 'edit', id: IID(1), item: { name: 'Tops', who: MAJA, n: 5 } }, ctx())));
  // Handing a thing to someone else is an edit.
  d = act(d, { t: 'edit', id: IID(1), item: { name: 'Tops', who: ELSA, n: 5 } });
  assert.strictEqual(C.plan(C.view(d), TODAY).groups[1].items.some((it) => it.id === IID(1)), true);
  throwsWith(() => C.act(d, { t: 'edit', id: IID(1), item: { name: 'Tops', who: PID(50) } }, ctx()), 400);
  throwsWith(() => C.act(d, { t: 'edit', id: IID(98), item: { name: 'Tops', who: 'all' } }, ctx()), 404);
  assert.deepStrictEqual(C.act(d, { t: 'tick', id: IID(1), on: false }, ctx()), { set: {}, del: [`items.${IID(1)}.done`] });
  const gone = C.act(d, { t: 'del', id: IID(3) }, ctx());
  assert.deepStrictEqual(gone, { set: {}, del: [`items.${IID(3)}`] });
  d = C.patch(d, gone);
  assert.ok(!C.changed(C.act(d, { t: 'del', id: IID(3) }, ctx())) && !C.changed(C.act(d, { t: 'del', id: 'items' }, ctx())));
});

test('someone is not coming: they and their things come off together, and nobody else’s; packing for the way home unticks everything and removes nothing; the trip’s details change only when they really change', () => {
  let d = family();
  for (const id of [1, 3, 6, 8]) d = act(d, { t: 'tick', id: IID(id), on: true });
  const c = C.act(d, { t: 'unperson', id: ELSA }, ctx());
  assert.deepStrictEqual(c.del.sort(), [`items.${IID(3)}`, `items.${IID(4)}`, `people.${ELSA}`].sort());
  const after = C.patch(d, c);
  assert.deepStrictEqual([C.peopleOf(after).map((p) => p.name), C.itemsOf(after).length], [['Maja', 'Nils'], 7]);
  assert.ok(!C.changed(C.act(after, { t: 'unperson', id: ELSA }, ctx())) && !C.changed(C.act(d, { t: 'unperson', id: 'all' }, ctx())) && !C.changed(C.act(d, { t: 'unperson', id: 'people' }, ctx())));
  const again = C.act(d, { t: 'reset' }, ctx());
  assert.deepStrictEqual(again.del.sort(), [1, 3, 6, 8].map((n) => `items.${IID(n)}.done`).sort());
  const home = C.patch(d, again);
  assert.deepStrictEqual([C.itemsOf(home).length, C.itemsOf(home).filter((it) => it.done).length], [9, 0]);
  assert.ok(!C.changed(C.act(home, { t: 'reset' }, ctx())));
  assert.deepStrictEqual(C.act(d, { t: 'details', title: 'Skiing', when: '2027-02-06', nights: 7, weather: 'hot' }, ctx()).set, { title: 'Skiing', when: '2027-02-06', nights: 7, weather: 'hot' });
  assert.ok(!C.changed(C.act(d, { t: 'details', title: 'Christmas at Grandma’s', when: '2026-12-18', nights: 4, weather: 'cold' }, ctx())));
  assert.deepStrictEqual(C.act(d, { t: 'details', title: '   ' }, ctx()).set, { title: 'Our trip' });
  throwsWith(() => C.act(d, { t: 'details', when: 'tomorrow' }, ctx()), 400);
  throwsWith(() => C.act(d, { t: 'details', nights: 99 }, ctx()), 400);
  throwsWith(() => C.act(d, { t: 'details', weather: 'windy' }, ctx()), 400);
  throwsWith(() => C.act(d, { t: 'details', title: `call ${PHONE}` }, ctx()), 400);
  for (const bad of [{ t: 'share' }, { t: 'constructor' }, {}, null, 'add', { t: 'v' }]) throwsWith(() => C.act(d, bad, ctx()), 400, /not something/);
});

test('where things stand, worked out on every read and never stored: a group for each person and one for everyone, the morning list across all of them, the jobs on the way out, the ring', () => {
  let d = family();
  let p = C.plan(C.view(d), TODAY);
  assert.deepStrictEqual(p.groups.map((g) => [g.name, g.kind, g.packed, g.total]), [['Maja', 'adult', 0, 2], ['Elsa', 'kid', 0, 2], ['Nils', 'baby', 0, 1], ['Everyone', '', 0, 2]]);
  assert.deepStrictEqual([p.total, p.packed, p.left, p.lateLeft, p.doorTotal, p.doorDone, p.allPacked, p.ready], [7, 0, 7, 3, 2, 0, false, false]);
  assert.deepStrictEqual(p.late.map((it) => [it.name, it.whose]), [['Toothbrush', 'Maja'], ['The toy they sleep with', 'Elsa'], ['Tickets and ID', 'Everyone']]);
  assert.deepStrictEqual(p.door.map((it) => it.name), ['Heating turned down', 'Door locked']);
  assert.deepStrictEqual([p.days, p.countdown, p.dayWords, p.nightsWords], [4, 'Leaving in 4 days', 'Friday, December 18', '4 nights']);
  // The jobs are not things: they never count toward the ring.
  for (const id of [8, 9]) d = act(d, { t: 'tick', id: IID(id), on: true });
  p = C.plan(C.view(d), TODAY);
  assert.deepStrictEqual([p.packed, p.doorDone, p.allPacked, p.ready], [0, 2, false, false]);
  for (const id of [1, 2, 3, 4, 5, 6]) d = act(d, { t: 'tick', id: IID(id), on: true });
  p = C.plan(C.view(d), TODAY);
  assert.deepStrictEqual([p.packed, p.left, p.lateLeft, p.allPacked], [6, 1, 0, false]);
  d = act(d, { t: 'tick', id: IID(7), on: true });
  p = C.plan(C.view(d), TODAY);
  assert.deepStrictEqual([p.allPacked, p.ready], [true, true]);
  // Packed but the door not locked: all in, not ready.
  p = C.plan(C.view(act(d, { t: 'tick', id: IID(9), on: false })), TODAY);
  assert.deepStrictEqual([p.allPacked, p.ready], [true, false]);
  // An empty list is not "all packed"; one night is "1 night".
  assert.strictEqual(C.plan(C.view(blank()), TODAY).allPacked, false);
  assert.strictEqual(C.plan(C.view(blank({ nights: 1 })), TODAY).nightsWords, '1 night');
  // Nothing derived is in the document.
  assert.deepStrictEqual(Object.keys(d).sort(), ['id', 'items', 'nights', 'people', 'share', 'title', 'updatedAt', 'v', 'weather', 'when']);
});

test('what is left, in words: by person, with counts - and "nothing" when it is all in', () => {
  let d = family();
  d = act(d, { t: 'tick', id: IID(1), on: true });
  assert.strictEqual(C.leftText(C.view(d), TODAY), ['Still to pack for Christmas at Grandma’s', 'Maja: Toothbrush', 'Elsa: 2 × Pyjamas, The toy they sleep with', 'Nils: 24 × Nappies', 'Everyone: Tickets and ID, The presents'].join('\n'));
  assert.ok(!/Heating|Door locked/.test(C.leftText(C.view(d), TODAY)), 'jobs are not things to pack');
  for (const id of [2, 3, 4, 5, 6, 7]) d = act(d, { t: 'tick', id: IID(id), on: true });
  assert.match(C.leftText(C.view(d), TODAY), /Nothing - it is all in\./);
  assert.match(C.leftText(C.view(blank()), TODAY), /Nothing on the list yet\./);
});

test('what the page is sent: the list and its version - never the link key; a list is kept 60 days after its last change; a document someone damaged still reads, and a thing whose person is gone is not shown', () => {
  const d = family();
  const v = C.view(d);
  assert.deepStrictEqual(Object.keys(v).sort(), ['id', 'items', 'nights', 'people', 't', 'title', 'weather', 'when']);
  assert.ok(!JSON.stringify(v).includes('S'.repeat(22)));
  assert.strictEqual(v.t, String(d.v));
  assert.ok(!C.expired(d, NOW + 59 * DAY) && C.expired(d, NOW + 61 * DAY) && C.expired({}, NOW) && C.expired({ updatedAt: 'x' }, NOW));
  const hurt = { ...d, nights: 'lots', weather: 'odd', people: { ...d.people, nope: { name: 'x', kind: 'adult' }, [PID(90)]: { name: '<b>', kind: 'adult' }, [PID(91)]: null }, items: { ...d.items, nope: { name: 'x', who: 'all' }, [IID(90)]: { name: '<b>', who: 'all' }, [IID(91)]: null, [IID(92)]: { name: 'Orphan', who: PID(55) }, [IID(93)]: { name: 'Ok', who: 'all', done: 'yes' } } };
  const hv = C.view(hurt);
  assert.deepStrictEqual([hv.nights, hv.weather, Object.keys(hv.people).length, Object.keys(hv.items).length], [3, 'mild', 3, 10]);
  assert.ok(hv.items[IID(93)] && hv.items[IID(93)].done === undefined && !hv.items[IID(92)]);
  assert.deepStrictEqual([C.itemsOf({ items: 'x' }), C.itemsOf(null), C.peopleOf({ people: [] }), C.peopleOf(null)], [[], [], [], []]);
});

test('sharing a list a phone already holds: the trip, its people and its things are cleaned on the way in, ticks are kept, and nothing else posted is read', () => {
  const d = act(family(), { t: 'tick', id: IID(2), on: true });
  const sent = { ...C.view(d), share: 'mine', v: 99, createdAt: 'x', evil: true };
  sent.items[IID(1)].done = 'yes';
  const got = C.cleanList(sent, TODAY, NOW);
  assert.deepStrictEqual(Object.keys(got).sort(), ['items', 'nights', 'people', 'title', 'weather', 'when']);
  assert.deepStrictEqual([got.items[IID(2)].done, got.items[IID(1)].done, Object.keys(got.people).length, Object.keys(got.items).length], [true, undefined, 3, 9]);
  assert.deepStrictEqual(C.cleanList({}, TODAY, NOW), { title: 'Our trip', when: TODAY, nights: 3, weather: 'mild', people: {}, items: {} });
  throwsWith(() => C.cleanList({ items: { bad: { name: 'x', who: 'all' } } }, TODAY, NOW), 400);
  throwsWith(() => C.cleanList({ people: { bad: { name: 'x', kind: 'adult' } } }, TODAY, NOW), 400);
  throwsWith(() => C.cleanList({ items: { [IID(1)]: { name: 'Coat', who: MAJA } } }, TODAY, NOW), 400, /whose/); // a thing for someone not on the trip
  throwsWith(() => C.cleanList({ people: { [MAJA]: { name: `x${AT}y.zz`, kind: 'adult' } } }, TODAY, NOW), 400, /email/);
  throwsWith(() => C.cleanList({ title: '<h1>' }, TODAY, NOW), 400);
  throwsWith(() => C.cleanList({ nights: 0 }, TODAY, NOW), 400); throwsWith(() => C.cleanList({ weather: 'x' }, TODAY, NOW), 400);
  const many = {}; for (let i = 1; i <= 201; i++) many[IID(i)] = { name: 'x', who: 'all' };
  throwsWith(() => C.cleanList({ items: many }, TODAY, NOW), 400, /200/);
  const crowd = {}; for (let i = 1; i <= 9; i++) crowd[PID(i)] = { name: 'x', kind: 'adult' };
  throwsWith(() => C.cleanList({ people: crowd }, TODAY, NOW), 400, /8 people/);
  assert.deepStrictEqual(C.cleanList({ items: [{ name: 'x', who: 'all' }], people: ['x'] }, TODAY, NOW).items, {}, 'an array is not a list');
});

test('no clock and no dice in the rules: "now", today and every id are handed in', () => {
  const src = read('public/packed-core.js');
  assert.ok(!/Date\.now|Math\.random|new Date\(\)|crypto|performance\.now/.test(src.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '')));
  const a = C.act(family(), { t: 'add', id: IID(70), item: { name: 'Coat', who: 'all' } }, { now: 5, today: TODAY });
  seq = 0;
  const b = C.act(family(), { t: 'add', id: IID(70), item: { name: 'Coat', who: 'all' } }, { now: 5, today: TODAY });
  assert.deepStrictEqual(a.set[`items.${IID(70)}`], b.set[`items.${IID(70)}`]);
  const d = blank(); const before = JSON.stringify(d);
  C.patch(d, a);
  assert.strictEqual(JSON.stringify(d), before, 'patch never changes what it was given');
});

test('the example: built by the same rules, every text clean; four people, fifty things, seventeen in, nine for the morning, seven jobs; it always leaves in three days', () => {
  const d = D.make(TODAY);
  const p = C.plan(C.view(d), TODAY);
  assert.deepStrictEqual([p.people.length, p.total, p.packed, p.lateLeft, p.doorTotal, p.countdown, d.when], [4, 50, 17, 9, 7, 'Leaving in 3 days', '2026-12-17']);
  assert.deepStrictEqual(p.groups.map((g) => [g.name, g.packed, g.total]), [['Maja', 9, 11], ['Jonas', 0, 11], ['Elsa', 4, 10], ['Nils', 2, 10], ['Everyone', 2, 8]]);
  assert.strictEqual(Object.keys(C.view(d).items).length, 57);
  for (const [id, name, kind] of D.PEOPLE) { assert.ok(C.isPersonId(id)); assert.strictEqual(C.cleanWho(name), name); assert.ok(C.isKind(kind)); }
  assert.strictEqual(D.make('2027-06-29').when, '2027-07-02');
  assert.ok(read('public/app.js').includes('if (state.demo) return;'), 'the example is never saved');
});

/* ================================================================== *
 * The look, the page's promises and the copy
 * ================================================================== */

test('every text colour holds 4.5:1 on its surface in both themes; the lab card’s two colours hold white text, stand 14+ in CIE Lab from every earlier card (20+ from the cards that demand it) and its emoji is on no other card - drop #91 on 2026-12-14; 44px targets; motion only when asked for; no gradients', () => {
  const css = read('public/app.css');
  const tokens = (block) => Object.fromEntries([...block.matchAll(/--([a-z0-9-]+):\s*(#[0-9a-f]{6})/gi)].map((m) => [m[1], m[2].toLowerCase()]));
  const light = tokens(css.slice(css.indexOf(':root {'), css.indexOf('@media (prefers-color-scheme: dark)')));
  const darkBlock = css.slice(css.indexOf(':root[data-theme="dark"]'));
  const dark = tokens(darkBlock.slice(0, darkBlock.indexOf('}')));
  assert.deepStrictEqual(tokens(css.slice(css.indexOf('@media (prefers-color-scheme: dark)'), css.indexOf(':root[data-theme="dark"]'))), dark, 'both dark blocks agree');
  assert.deepStrictEqual([light.bg, dark.bg, light.accent, dark.accent], ['#ffffff', '#000000', '#480026', '#f2a9c6']);
  for (const [name, t] of [['light', light], ['dark', dark]]) {
    const ok = (fg, bg, min) => assert.ok(ratio(t[fg], t[bg]) >= (min || 4.5), `${name} ${fg} on ${bg}: ${ratio(t[fg], t[bg]).toFixed(2)}`);
    for (const fg of ['text', 'muted', 'link']) for (const bg of ['bg', 'card2', 'sheet']) ok(fg, bg);
    ok('accent-ink', 'accent'); ok('link', 'accent-bg'); ok('text', 'accent-bg'); ok('bg', 'text'); ok('accent', 'bg'); ok('accent', 'sheet');
    for (const k of ['good', 'warn', 'bad']) { ok(k, `${k}-bg`); ok(k, 'bg'); ok(k, 'sheet'); }
    // The brand dot and the tick boxes are shapes, not text: 3:1 (a hairline less).
    ok('brand', 'bg', 3); ok('good', 'card2', 3); ok('line2', 'bg', 1.3);
  }
  const LAB = require('../../../lab');
  const lab = LAB.get('packed');
  assert.ok(lab, 'Packed is in lab.js');
  assert.deepStrictEqual([lab.dropped, lab.status, lab.onAsk, LAB.APPS.indexOf(lab) + 1], ['2026-12-14', 'testing', undefined, 91]);
  assert.deepStrictEqual([lab.color, lab.color2, light.brand], ['#480026', '#744678', '#480026']);
  assert.ok(ratio('#ffffff', lab.color) >= 4.5 && ratio('#ffffff', lab.color2) >= 4.5, 'the lab card colours hold white text');
  // 14+ from every card that existed when Packed dropped, and 20+ from
  // each card whose own test demands 20 of every other card. A later card
  // answers for its own distance.
  const STRICT = ['snug', 'ladle', 'spotted', 'reset', 'trek', 'stars', 'punch', 'arrivals', 'baste', 'doorbuster'];
  const mineAt = LAB.APPS.indexOf(lab);
  const VS = String.fromCharCode(0xFE0F);
  LAB.APPS.forEach((a, i) => {
    if (a.slug === 'packed') return;
    assert.notStrictEqual(a.emoji.split(VS).join(''), lab.emoji.split(VS).join(''), `${a.slug} has the same emoji`);
    if (i > mineAt) return;
    const min = STRICT.includes(a.slug) ? 20 : 14;
    for (const c of [a.color, a.color2]) for (const mine of [lab.color, lab.color2]) assert.ok(labDist(mine, c) >= min, `${mine} is ${labDist(mine, c).toFixed(1)} from ${a.slug}'s ${c}`);
  });
  // What the comment in lab.js says was measured.
  assert.ok([LAB.get('hike').color, LAB.get('hike').color2].some((c) => labDist(lab.color, c).toFixed(1) === '14.1'));
  assert.ok([LAB.get('yoink').color, LAB.get('yoink').color2].some((c) => labDist(lab.color2, c).toFixed(1) === '14.1'));
  assert.deepStrictEqual([ratio('#ffffff', lab.color).toFixed(2), ratio('#ffffff', lab.color2).toFixed(2)], ['16.11', '7.27']);
  assert.strictEqual(lab.features.length, 4);
  assert.ok(read('public/icon.svg').includes(lab.color));
  // Targets.
  assert.match(css, /\.btn \{[^}]*min-height: 48px/); assert.match(css, /\.btn\.small \{[^}]*min-height: 44px/);
  assert.match(css, /\.tabbar button \{[^}]*min-height: 48px/); assert.match(css, /\.input \{[^}]*min-height: 48px/);
  assert.match(css, /\.link-btn \{[^}]*min-height: 44px/); assert.match(css, /\.ibtn \{[^}]*width: 44px; height: 44px/);
  assert.match(css, /\.tick \{[^}]*min-height: 56px/); assert.match(css, /\.check \{[^}]*min-height: 48px/);
  assert.match(css, /body \{[^}]*overflow-x: hidden/);
  // Motion: every animation and transition sits inside the no-preference block.
  const start = css.indexOf('@media (prefers-reduced-motion: no-preference)');
  const end = css.indexOf('@media print');
  assert.ok(start > 0 && end > start);
  const outside = css.slice(0, start) + css.slice(end);
  assert.ok(!/\b(animation|transition)\s*:/.test(outside) && !/@keyframes/.test(outside), 'motion outside the no-preference block');
  assert.ok(/animation: thump/.test(css.slice(start, end)));
  assert.ok(!/gradient\(/.test(css) && !/@import|url\(/.test(css), 'no gradients, nothing fetched');
  assert.ok(!/font-family:/.test(css), 'system fonts only');
  // Nothing left over from the app this one's scaffold came from.
  for (const f of ['public/app.css', 'public/app.js', 'public/index.html', 'public/packed-core.js', 'public/demo.js', 'public/manifest.webmanifest', 'public/icon.svg', 'server.js', 'lib/lists.js', 'lib/store.js', 'package.json', 'CLAUDE.md']) assert.ok(!/batter|screwdriver|\bgifts?\b|console|\bAAA?\b|night before|\.need\b|\.buy\b|spare pack|X-Included|006ef4/i.test(read(f).replace(/console\.(error|log)/g, '')), `${f} still talks about the app it was built from`);
});

test('the page’s promises: no inline script, handler or style attribute anywhere; every script and style is this app’s own and relative; the verify banner is wired; the link’s key travels in a header and leaves the address bar; every button the page draws has a handler, every form a reader, and every action it sends has a rule', () => {
  const html = read('public/index.html');
  assert.ok(!/<script(?![^>]*\bsrc=)/i.test(html), 'an inline script');
  assert.ok(!/\son[a-z]+\s*=/i.test(html) && !/\sstyle\s*=/i.test(html) && !/<style/i.test(html));
  const srcs = [...html.matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]);
  assert.deepStrictEqual(srcs, ['packed-core.js', 'demo.js', 'verify-banner.js', 'app.js']);
  assert.ok(html.includes('<script src="verify-banner.js" data-mount="api/auth" defer></script>'));
  for (const m of html.replace(/<!-- lab:og[\s\S]*?\/lab:og -->/, '').matchAll(/(?:href|src)="([^"]+)"/g)) assert.ok(!/^(https?:)?\/\//.test(m[1]) && !m[1].startsWith('/'), `${m[1]} is not relative`);
  for (const f of [...srcs, 'app.css', 'icon.svg', 'manifest.webmanifest']) assert.ok(fs.existsSync(path.join(ROOT, 'public', f)), `${f} does not exist`);
  const js = read('public/app.js');
  assert.ok(!/style\s*=|\.style\.|setAttribute\('style|\son[a-z]+=|<script/i.test(js), 'the page writes a style or a handler');
  assert.ok(!/geolocation|getUserMedia|Notification|navigator\.contacts|eval\(|new Function|MediaRecorder|document\.cookie/.test(js));
  assert.ok(js.includes("const BASE = location.pathname.replace(/[^/]*$/, '');") && js.includes('fetch(BASE + url'));
  assert.ok(!/fetch\(['"]\//.test(js), 'a URL that is not relative to BASE');
  assert.ok(js.includes("headers['X-Packed-Link'] = state.share.key"));
  assert.ok(js.indexOf("history.replaceState(null, '', location.pathname + location.search);") < js.indexOf('await takeLink(link);'));
  assert.ok(!/api\/l\/[^`'"]*\.key/.test(js), 'the key is never put in a URL the server sees');
  // Everything drawn from the list is escaped.
  for (const raw of ['${it.name}', '${x.name}', '${g.name}', '>${state.doc.title}<', '${Core.label(it)}', '${p.dayWords}', '${it.whose}', '${name}<']) assert.ok(!js.includes(raw), `${raw} is drawn unescaped`);
  // Every data-act the page writes has a handler, and every handler is used.
  const acts = new Set([...(html + js).matchAll(/data-act="([a-z-]+)"/g)].map((m) => m[1]));
  const block = js.slice(js.indexOf('const acts = {'), js.indexOf("document.addEventListener('click'"));
  const handled = new Set([...block.matchAll(/^ {4}(?:async )?'?([a-z-]+)'?\(/gm)].map((m) => m[1]));
  assert.ok(acts.size >= 22, String(acts.size));
  for (const a of acts) assert.ok(handled.has(a), `nothing handles data-act="${a}"`);
  for (const a of handled) assert.ok(acts.has(a), `a handler nothing calls: ${a}`);
  // Every form the page draws is read.
  const forms = new Set([...js.matchAll(/data-form="([a-z]+)"/g)].map((m) => m[1]));
  assert.deepStrictEqual([...forms].sort(), ['details', 'person', 'thing', 'trip']);
  assert.ok(js.includes('const forms = { trip: submitTrip, thing: submitThing, person: submitPerson, details: submitDetails };'));
  // Every action the page sends is one the door knows - and it sends them all.
  const core = read('public/packed-core.js');
  const sent = new Set([...js.matchAll(/\{ t: '([a-z]+)'/g)].map((m) => m[1]));
  assert.deepStrictEqual([...sent].sort(), ['add', 'bulk', 'del', 'details', 'edit', 'person', 'reset', 'tick', 'unperson']);
  for (const t of sent) assert.ok(core.includes(`a.t === '${t}'`), `no rule for ${t}`);
  assert.strictEqual((core.match(/a\.t === '[a-z]+'/g) || []).length, sent.size, 'a rule the page never uses');
  const tabs = [...html.matchAll(/data-act="tab" data-tab="([a-z]+)"/g)].map((m) => m[1]);
  assert.deepStrictEqual(tabs, ['pack', 'door', 'more', 'pack', 'door', 'more']);
  assert.ok(js.includes("state.tab === 'door' ? doorPage(p) : state.tab === 'more' ? morePage(p) : packPage(p)"));
  // Every class the page writes for this app exists in the stylesheet.
  const css = read('public/app.css');
  for (const c of ['stand', 'ring', 'track', 'fill', 'thing', 'tick', 'box', 'note', 'linkbox', 'pre', 'ibtn', 'ribbon', 'steps', 'hero', 'lede', 'empty', 'addbar', 'check', 'two', 'field', 'input', 'sheet', 'toast', 'tabbar', 'topnav', 'section-title', 'g-head', 'btn-row', 'danger', 'ghost', 'block', 'close', 'err', 'tag', 'num', 'mt16', 'mb0', 'first', 'just', 'all', 'item', 'grow', 'hint', 'list', 'small', 'muted', 'card']) assert.ok(new RegExp(`\\.${c}[ .{:,\\[>+]`).test(css), `.${c} has no style`);
  assert.ok(js.includes('role="img" aria-label="${done} of ${total} ready"') && js.includes('aria-pressed="${it.done === true}"'));
  assert.ok(js.includes("document.visibilityState === 'visible' && !sheetOpen()) refresh(true); }, 8000);"));
  const man = JSON.parse(read('public/manifest.webmanifest'));
  assert.deepStrictEqual([man.start_url, man.name], ['./', 'Packed']);
});

test('the copy and the switches: no model is called and none is claimed; the page says what is kept, that the starter lists are guesses and that nothing needs an account; the memory switch is refused on Cloud Run; the notes carry no address or session link', () => {
  const pkg = JSON.parse(read('package.json'));
  assert.deepStrictEqual(Object.keys(pkg.dependencies).sort(), ['@google-cloud/firestore', '@simplewebauthn/server', 'express']);
  assert.ok(pkg.scripts.test.includes('REQUIRE_VERIFIED_FOR_FREE_AI=0') && pkg.scripts.test.includes('PACKED_MEMORY=1'));
  const server = read('server.js');
  assert.ok(!/anthropic|claude|openai|messages\.create|FAKE_AI/i.test(server.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '')), 'the server has no model client');
  assert.ok(!/requireBudget|recordUsage/.test(server));
  const page = read('public/app.js') + read('public/index.html');
  assert.ok(page.includes('Free, no sign-in, no AI.') && page.includes('No email, no address, no account, no AI.'));
  assert.ok(!/\bAI-powered|smart suggestions|we use AI|powered by/i.test(page));
  assert.ok(page.includes('deleted 60 days after it was last changed') && page.includes('Until you share, all of it stays on this phone.'));
  assert.ok(page.includes('The lists it starts you with are guesses. You know your family.'));
  assert.ok(page.includes('The link stops working and the shared copy is deleted.'));
  assert.ok(page.includes('Changing the nights or the weather does not change what is already on the list.'));
  assert.strictEqual(C.LIMITS.keepDays, 60);
  const store = read('lib/store.js');
  assert.ok(store.includes("if (MEMORY && process.env.K_SERVICE)") && store.includes("process.env.PACKED_COLLECTION_PREFIX"));
  const md = read('CLAUDE.md');
  for (const need of ['No model', '60 days', 'X-Packed-Link', 'Not built, on purpose', 'guesses', 'everyday']) assert.ok(md.includes(need), `CLAUDE.md does not mention ${need}`);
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
// The server stands on the evening of Monday, December 14, 2026.
let tick = 0;
clock.now = () => NOW + (++tick);
const GONE = 'This list isn’t here any more. It may have been deleted, or sharing was stopped.';
const LIST = (over) => ({ title: 'Christmas at Grandma’s', when: '2026-12-18', nights: 4, weather: 'cold', people: { [MAJA]: { name: 'Maja', kind: 'adult' } }, items: { [IID(1)]: { name: 'Tops', who: MAJA, n: 4 }, [IID(2)]: { name: 'Tickets and ID', who: 'all', late: true } }, ...(over || {}) });
/** A phone shares its list; `open` is any phone that holds the link. */
async function share(over, c) {
  c = c || client();
  const r = await c('POST', '/api/lists', LIST(over));
  assert.strictEqual(r.status, 200, r.text);
  const sw = { id: r.data.id, key: r.data.key, g: r.data.g };
  sw.open = (phone) => {
    const p = phone || client();
    const h = { 'X-Packed-Link': sw.key };
    return { c: p, get: (q) => p('GET', `/api/l/${sw.id}${q || ''}`, undefined, h), act: (action) => p('POST', `/api/l/${sw.id}/act`, { action }, h), del: () => p('DELETE', `/api/l/${sw.id}`, undefined, h) };
  };
  return sw;
}

test('signed out: the page, its headers and the health check answer; nothing needs an account; an unknown API path is a JSON 404', async () => {
  const c = client();
  const page = await c('GET', '/');
  assert.strictEqual(page.status, 200);
  assert.ok(page.text.includes('<title>Packed'));
  assert.strictEqual(page.headers.get('content-security-policy'), "script-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'self' https://strongtechnicalconsulting.com https://www.strongtechnicalconsulting.com");
  assert.strictEqual(page.headers.get('x-content-type-options'), 'nosniff');
  assert.strictEqual(page.headers.get('referrer-policy'), 'no-referrer');
  assert.strictEqual(page.headers.get('x-powered-by'), null);
  for (const f of ['app.js', 'app.css', 'packed-core.js', 'demo.js', 'verify-banner.js', 'icon.svg', 'manifest.webmanifest']) assert.strictEqual((await c('GET', `/${f}`)).status, 200, f);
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
  assert.strictEqual((await c('POST', '/api/lists', LIST(), { 'Sec-Fetch-Site': 'same-origin', Origin: base.replace(/\/packed$/, '') })).status, 200);
  const sw = await share();
  assert.strictEqual((await client()('DELETE', `/api/l/${sw.id}`, undefined, { 'X-Packed-Link': sw.key, 'Sec-Fetch-Site': 'cross-site' })).status, 403);
  assert.strictEqual((await sw.open().get()).status, 200);
});

test('sharing a list: no account; the phone sends what it holds and is answered once with the id and key; what is stored is the cleaned list and nothing else that was posted', async () => {
  const c = client();
  const r = await c('POST', '/api/lists', { ...LIST(), share: 'A'.repeat(22), v: 50, id: 'mine', createdAt: 'x', host: { name: 'x' }, items: { [IID(1)]: { name: 'Tops', who: MAJA, n: 4, done: true, evil: 1 } } });
  assert.strictEqual(r.status, 200, r.text);
  assert.ok(C.isListId(r.data.id) && C.isKey(r.data.key) && r.data.key !== 'A'.repeat(22));
  assert.strictEqual(r.headers.get('cache-control'), 'no-store');
  assert.strictEqual(r.headers.get('x-robots-tag'), 'noindex, nofollow');
  assert.deepStrictEqual(Object.keys(r.data.g).sort(), ['id', 'items', 'nights', 'people', 't', 'title', 'weather', 'when']);
  assert.strictEqual(r.data.g.t, '1');
  const doc = await store.get('lists', r.data.id);
  assert.deepStrictEqual(Object.keys(doc).sort(), ['createdAt', 'id', 'items', 'nights', 'people', 'share', 'title', 'updatedAt', 'v', 'weather', 'when']);
  assert.deepStrictEqual(Object.keys(doc.items[IID(1)]).sort(), ['at', 'done', 'late', 'n', 'name', 'who']);
  assert.deepStrictEqual(Object.keys(doc.people[MAJA]).sort(), ['at', 'kind', 'name']);
  assert.strictEqual(r.set.length, 0, 'no cookie is set: the link is the only key');
  // An empty list can be shared too, and leaves today.
  const e = await client()('POST', '/api/lists', {});
  assert.deepStrictEqual([e.status, e.data.g.title, e.data.g.when, e.data.g.nights, Object.keys(e.data.g.items).length], [200, 'Our trip', TODAY, 3, 0]);
  // A whole family's lists fit in one request.
  const d = D.make(TODAY);
  const big = await client()('POST', '/api/lists', C.view(d));
  assert.deepStrictEqual([big.status, Object.keys(big.data.g.items).length, Object.keys(big.data.g.people).length], [200, 57, 4]);
  // What is refused says why.
  const bad = await client()('POST', '/api/lists', LIST({ title: `mail me ${['x', 'example.com'].join(AT)}` }));
  assert.deepStrictEqual([bad.status, /email/.test(bad.data.error)], [400, true]);
  assert.strictEqual((await client()('POST', '/api/lists', LIST({ when: '2031-01-01' }))).status, 400);
  assert.strictEqual((await client()('POST', '/api/lists', LIST({ items: { [IID(1)]: { name: 'Coat', who: ELSA } } }))).status, 400);
});

test('three phones, one list: each opens the link, adds and ticks, and sees the others’ changes on its next read; "since" answers "same" when nothing moved', async () => {
  const sw = await share();
  const a = sw.open(), b = sw.open(), c = sw.open();
  const first = await b.get();
  assert.deepStrictEqual([first.status, Object.keys(first.data.g.items).length, first.data.g.t], [200, 2, '1']);
  assert.deepStrictEqual((await b.get('?since=1')).data, { same: true, t: '1' });
  const t = await b.act({ t: 'tick', id: IID(1), on: true });
  assert.deepStrictEqual([t.status, t.data.g.items[IID(1)].done, t.data.g.t], [200, true, '2']);
  // A adds Elsa and her starter list; C sees both.
  assert.strictEqual((await a.act({ t: 'person', id: ELSA, name: 'Elsa', kind: 'kid' })).data.g.people[ELSA].kind, 'kid');
  const items = {}; C.starter('kid', 4, 'cold').forEach((x, i) => { items[IID(100 + i)] = { ...x, who: ELSA }; });
  const bulk = await a.act({ t: 'bulk', items });
  assert.deepStrictEqual([bulk.status, Object.keys(bulk.data.g.items).length, bulk.data.g.t], [200, 12, '4']);
  const seen = await c.get('?since=2');
  assert.deepStrictEqual([Object.keys(seen.data.g.items).length, seen.data.g.items[IID(1)].done, seen.data.g.t], [12, true, '4']);
  // The same taps again change nothing and the version stays.
  assert.strictEqual((await a.act({ t: 'bulk', items })).data.g.t, '4');
  assert.strictEqual((await b.act({ t: 'tick', id: IID(1), on: true })).data.g.t, '4');
  // An edit, one taken off, the trip moved, then home again.
  assert.strictEqual((await c.act({ t: 'edit', id: IID(1), item: { name: 'Tops', who: MAJA, n: 5 } })).data.g.items[IID(1)].n, 5);
  assert.strictEqual((await a.act({ t: 'del', id: IID(2) })).data.g.items[IID(2)], undefined);
  const det = await b.act({ t: 'details', title: 'Skiing', when: '2027-02-06', nights: 7, weather: 'cold' });
  assert.deepStrictEqual([det.data.g.title, det.data.g.when, det.data.g.nights], ['Skiing', '2027-02-06', 7]);
  const home = await c.act({ t: 'reset' });
  assert.strictEqual(Object.values(home.data.g.items).filter((it) => it.done).length, 0);
  // Elsa is not coming after all.
  const out = await a.act({ t: 'unperson', id: ELSA });
  assert.deepStrictEqual([Object.keys(out.data.g.people), Object.keys(out.data.g.items)], [[MAJA], [IID(1)]]);
  // What the rules refuse comes back in their words.
  const no = await a.act({ t: 'add', id: IID(500), item: { name: 'Coat', who: ELSA } });
  assert.deepStrictEqual([no.status, no.data.error], [400, 'Pick whose it is.']);
  assert.strictEqual((await a.act({ t: 'tick', id: IID(40), on: true })).status, 404);
  assert.strictEqual((await a.act({ t: 'nope' })).status, 400);
  assert.strictEqual((await a.act(undefined)).status, 400);
});

test('many taps at once: twenty phones each add a thing at the same moment and all twenty are on the list; twenty phones tick the same thing and it is ticked once', async () => {
  const sw = await share();
  const adds = await Promise.all(Array.from({ length: 20 }, (_, i) => sw.open().act({ t: 'add', id: IID(100 + i), item: { name: `Thing ${i}`, who: 'all' } })));
  assert.ok(adds.every((r) => r.status === 200), adds.map((r) => r.status).join());
  const g = (await sw.open().get()).data.g;
  assert.deepStrictEqual([Object.keys(g.items).length, g.t], [22, '21']);
  const ticks = await Promise.all(Array.from({ length: 20 }, () => sw.open().act({ t: 'tick', id: IID(1), on: true })));
  assert.ok(ticks.every((r) => r.status === 200));
  assert.strictEqual((await sw.open().get()).data.g.t, '22', 'one write, not twenty');
  // Without the queue the same adds lose rows - the queue is what keeps them.
  const lid = G.newListId();
  await store.set('lists', lid, { items: {}, v: 1 });
  await Promise.all([1, 2, 3].map((i) => store._unsafeUpdate('lists', lid, (cur) => ({ ...cur, items: { ...cur.items, [IID(i)]: 1 } }))));
  assert.ok(Object.keys((await store.get('lists', lid)).items).length < 3);
});

test('the same 404, word for word, for an id that never was, a malformed one, a wrong key, no key and a list that was deleted - on every route', async () => {
  const sw = await share();
  const other = await share();
  const c = client();
  const tries = [
    ['GET', `/api/l/${G.newListId()}`, { 'X-Packed-Link': sw.key }],
    ['GET', '/api/l/short', { 'X-Packed-Link': sw.key }],
    ['GET', `/api/l/${sw.id}`, { 'X-Packed-Link': other.key }],
    ['GET', `/api/l/${sw.id}`, {}],
    ['GET', `/api/l/${sw.id}`, { 'X-Packed-Link': 'x' }],
    ['GET', `/api/l/${sw.id}?key=${sw.key}`, {}], // the key in the address opens nothing
    ['POST', `/api/l/${sw.id}/act`, { 'X-Packed-Link': other.key }],
    ['DELETE', `/api/l/${sw.id}`, { 'X-Packed-Link': other.key }],
    ['DELETE', `/api/l/${G.newListId()}`, { 'X-Packed-Link': sw.key }],
  ];
  for (const [m, p, h] of tries) {
    const r = await c(m, p, m === 'POST' ? { action: { t: 'del', id: IID(1) } } : undefined, h);
    assert.deepStrictEqual([r.status, r.data], [404, { error: GONE, code: 'gone' }], `${m} ${p}`);
  }
  assert.strictEqual(Object.keys((await sw.open().get()).data.g.items).length, 2, 'nothing was changed by any of it');
  // Stop sharing: gone at once for both phones, and the document is not kept.
  const a = sw.open(), b = sw.open();
  assert.deepStrictEqual((await a.del()).data, { ok: true });
  assert.deepStrictEqual((await b.get()).data, { error: GONE, code: 'gone' });
  assert.deepStrictEqual((await b.act({ t: 'del', id: IID(1) })).data, { error: GONE, code: 'gone' });
  assert.strictEqual(await store.get('lists', sw.id), null);
  assert.strictEqual((await other.open().get()).status, 200);
});

test('a shared list is deleted by the read that finds it 60 days after its last change - and a change starts the 60 days again', async () => {
  const sw = await share();
  const p = sw.open();
  const real = clock.now;
  try {
    clock.now = () => NOW + 59 * DAY;
    assert.strictEqual((await p.get()).status, 200);
    assert.strictEqual((await p.act({ t: 'tick', id: IID(1), on: true })).status, 200);
    clock.now = () => NOW + 118 * DAY;
    assert.strictEqual((await p.get()).status, 200, 'kept: it changed on day 59');
    clock.now = () => NOW + 120 * DAY;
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
  for (let i = 0; i < 40; i++) assert.strictEqual((await patient('GET', `/api/l/${dead}`, undefined, { 'X-Packed-Link': sw.key })).status, 404);
  assert.strictEqual((await patient('GET', `/api/l/${sw.id}`, undefined, { 'X-Packed-Link': sw.key })).status, 200);
  // Guessing: thirty different ids, then even the right link waits.
  const guesser = client('203.0.113.30');
  for (let i = 0; i < LIMITS.missesPerIp; i++) assert.strictEqual((await guesser('GET', `/api/l/${G.newListId()}`, undefined, { 'X-Packed-Link': sw.key })).status, 404);
  const held = await guesser('GET', `/api/l/${sw.id}`, undefined, { 'X-Packed-Link': sw.key });
  assert.deepStrictEqual([held.status, /Too many wrong links/.test(held.data.error)], [429, true]);
  // Guessing keys on a real list counts the same way.
  const keys = client('203.0.113.40');
  for (let i = 0; i < LIMITS.missesPerIp; i++) assert.strictEqual((await keys('GET', `/api/l/${sw.id}`, undefined, { 'X-Packed-Link': G.newKey() })).status, 404);
  assert.strictEqual((await keys('GET', `/api/l/${sw.id}`, undefined, { 'X-Packed-Link': sw.key })).status, 429);
  assert.deepStrictEqual([LIMITS.writesPerIp, LIMITS.writesPerList], [600, 400]);
});

test('hostile input: a huge body is a 413, broken JSON a 400, markup and addresses never get in, ids that look like object keys do nothing, and nothing the server did not mean to say is said', async () => {
  const sw = await share();
  const p = sw.open();
  const big = await p.c('POST', `/api/l/${sw.id}/act`, JSON.stringify({ action: { t: 'add', id: IID(9), item: { name: 'x'.repeat(80000), who: 'all' } } }), { 'X-Packed-Link': sw.key });
  assert.deepStrictEqual([big.status, big.data.error], [413, 'That is too much to send at once.']);
  const broken = await p.c('POST', `/api/l/${sw.id}/act`, '{"action": ', { 'X-Packed-Link': sw.key });
  assert.deepStrictEqual([broken.status, broken.data.error], [400, 'That request could not be read.']);
  for (const name of ['<script>alert(1)</script>', `me${AT}example.com`, 'http://x.example/y', PHONE, `${RLO}<b>`]) {
    const r = await p.act({ t: 'add', id: IID(9), item: { name, who: 'all' } });
    assert.strictEqual(r.status, 400, name);
    assert.ok(!r.text.includes('<script>'));
    assert.strictEqual((await p.act({ t: 'person', id: PID(9), name, kind: 'adult' })).status, 400, name);
  }
  for (const id of ['__proto__', 'constructor', 'items', 'people', `${IID(1)}.done`, '', null, 5, { a: 1 }]) {
    assert.strictEqual((await p.act({ t: 'add', id, item: { name: 'Coat', who: 'all' } })).status, 400);
    assert.strictEqual((await p.act({ t: 'person', id, name: 'X', kind: 'adult' })).status, 400);
    assert.strictEqual((await p.act({ t: 'del', id })).status, 200);
    assert.strictEqual((await p.act({ t: 'unperson', id })).status, 200);
    assert.strictEqual((await p.act({ t: 'tick', id, on: true })).status, 404);
  }
  for (const who of ['__proto__', 'constructor', 'people', MAJA.toUpperCase(), null]) assert.strictEqual((await p.act({ t: 'add', id: IID(9), item: { name: 'Coat', who } })).status, 400);
  const g = (await p.get()).data.g;
  assert.deepStrictEqual([Object.keys(g.items).sort(), Object.keys(g.people)], [[IID(1), IID(2)], [MAJA]]);
  assert.strictEqual(({}).polluted, undefined);
  // An error that is not the app's own is answered with the route's words, not its own.
  const real = store.transactKeys;
  store.transactKeys = async () => { throw new Error('secret detail at /srv/app'); };
  const quiet = console.error; console.error = () => {};
  try {
    const r = await p.act({ t: 'del', id: IID(1) });
    assert.deepStrictEqual([r.status, r.data], [500, { error: 'Could not save that.' }]);
  } finally { store.transactKeys = real; console.error = quiet; }
});

test('the shared account is mounted like every lab app’s - and nothing in Packed asks for it or spends from it', async () => {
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

test('what the store holds: shared lists and nothing else - first names, what goes in each bag, ticks and the link key; no address, no account id, no cookie', async () => {
  const c = client();
  await c('POST', '/api/auth/register', { email: ['ivo', 'example.com'].join(AT), password: 'a long enough password' });
  const sw = await share(undefined, c);
  await sw.open(c).act({ t: 'tick', id: IID(1), on: true });
  const all = JSON.parse(store._dump());
  assert.deepStrictEqual(all.map((x) => x[0]), ['lists']);
  const dump = store._dump();
  assert.ok(!dump.includes('example.com') && !dump.includes(c.ip), 'no address of either kind');
  const doc = await store.get('lists', sw.id);
  assert.deepStrictEqual(Object.keys(doc).sort(), ['createdAt', 'id', 'items', 'nights', 'people', 'share', 'title', 'updatedAt', 'v', 'weather', 'when']);
  assert.deepStrictEqual([doc.share, doc.v], [sw.key, 2]);
});

/* ---------------- run ---------------- */

(async () => {
  const hostApp = express();
  hostApp.set('trust proxy', 1);
  hostApp.disable('x-powered-by');
  hostApp.use('/packed', app);
  const server = http.createServer(hostApp).listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/packed`;
  let failed = 0;
  for (const t of tests) {
    try { await t.fn(); console.log(`  ok  ${t.name}`); } catch (err) { failed++; console.log(`  FAIL ${t.name}\n       ${err.stack.split('\n').slice(0, 8).join('\n       ')}`); }
  }
  server.close();
  console.log(`\n${tests.length - failed}/${tests.length} passed`);
  process.exit(failed ? 1 : 0);
})();
