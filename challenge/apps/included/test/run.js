// The rules first (text, days, ids and the link, a present, the door, where
// things stand, the words, the example), then the look, the page's promises
// and the copy, then end to end against the memory store:
//   INCLUDED_MEMORY=1 node test/run.js   (or `npm test`)
//
// The HTTP half drives the real Express app mounted under /included, the
// way the lab mounts it, so the parser, the headers and the limiters run as
// deployed. The server's clock is stood on one day (`clock.now`). Every
// name here is made up; phone numbers are built from pieces so no file
// carries one.

const assert = require('assert');
const fs = require('fs');
const http = require('http');
const path = require('path');
const express = require('express');

if (process.env.INCLUDED_MEMORY !== '1') {
  console.error('run with INCLUDED_MEMORY=1');
  process.exit(1);
}

const { app, store, identityStore, clock, LIMITS } = require('../server');
const C = require('../public/included-core');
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

/* A list built by hand for the rules: twelve days before the 25th. */
const NOW = Date.parse('2026-12-13T19:00:00Z');
const TODAY = '2026-12-13';
const GID = (n) => `g${String(n).padStart(8, '0')}`;
let seq = 0;
const ctx = () => ({ now: NOW + (++seq), today: TODAY });
const blank = (over) => ({ id: 'AAAAbbbbCCCCdddd', title: 'Christmas morning', when: '2026-12-25', spare: false, v: 1, share: 'S'.repeat(22), items: {}, updatedAt: new Date(NOW).toISOString(), ...(over || {}) });
const act = (doc, a) => C.patch(doc, C.act(doc, a, ctx()));
const CAR = { name: 'Remote-control car', who: 'Kofi', cell: 'aa', n: 6, tool: true };
const CONSOLE = { name: 'Games console', who: 'Kofi', cell: '', charge: true, update: true };
const BIKE = { name: 'Bike', who: 'Ada', build: 60, tool: true };
const LIGHTS = { name: 'Fairy lights', cell: 'aa', n: 3, inc: true };
function house() {
  let d = blank();
  [CAR, CONSOLE, BIKE, LIGHTS, { name: 'Walkie-talkies', cell: 'aaa', n: 6 }, { name: 'Kitchen scales', cell: 'cr2032', n: 1 }].forEach((it, i) => { d = act(d, { t: 'add', id: GID(i + 1), item: it }); });
  return d;
}

/* ================================================================== *
 * The rules
 * ================================================================== */

test('text: cleaned to one line and a length; an email address, a link, a phone number and markup are refused with a reason, never quietly changed; hidden characters are taken out', () => {
  assert.strictEqual(C.cleanName('  Remote-control \n car  '), 'Remote-control car');
  assert.strictEqual(C.cleanName(`Bi${ZW}ke${RLO}`), 'Bi ke');
  assert.strictEqual(C.cleanName(42), '');
  assert.strictEqual(C.cleanWho('Auntie Bea'), 'Auntie Bea');
  throwsWith(() => C.cleanName(`ada${AT}example.com`), 400, /email/);
  throwsWith(() => C.cleanName(`ada${FW_AT}example.com`), 400, /email/); // a full-width @ is still one
  throwsWith(() => C.cleanName('see https://example.com'), 400, /links/);
  throwsWith(() => C.cleanName('buy at toys.com'), 400, /links/);
  throwsWith(() => C.cleanWho(PHONE), 400, /phone/);
  throwsWith(() => C.cleanName('<b>car</b>'), 400, /</);
  throwsWith(() => C.cleanName('x'.repeat(C.LIMITS.name + 1)), 400, /60/);
  throwsWith(() => C.cleanWho('x'.repeat(C.LIMITS.who + 1)), 400, /24/);
  // Ordinary present names are left alone - numbers and all.
  for (const ok of ['4x4 truck', 'Console (2 controllers)', 'Train set 1:87', 'Doll’s house', '1000-piece puzzle', 'RC car #2']) assert.strictEqual(C.cleanName(ok), ok);
});

test('days: a real day only; the list is for the next December 25 unless told otherwise; the day may be a month back or 400 days on; the countdown in words', () => {
  assert.ok(C.isDay('2026-12-25') && !C.isDay('2026-02-30') && !C.isDay('25/12/2026') && !C.isDay(20261225) && !C.isDay(''));
  assert.strictEqual(C.nextBigDay('2026-12-13'), '2026-12-25');
  assert.strictEqual(C.nextBigDay('2026-12-25'), '2026-12-25');
  assert.strictEqual(C.nextBigDay('2026-12-26'), '2027-12-25');
  assert.strictEqual(C.daysTo('2026-12-25', TODAY), 12);
  assert.strictEqual(C.daysTo('nope', TODAY), null);
  assert.strictEqual(C.cleanWhen('2027-03-04', TODAY), '2027-03-04');
  throwsWith(() => C.cleanWhen('2026-10-01', TODAY), 400, /within/);
  throwsWith(() => C.cleanWhen('2028-06-01', TODAY), 400, /within/);
  throwsWith(() => C.cleanWhen('soon', TODAY), 400, /day/);
  assert.strictEqual(C.dayWords('2026-12-25'), 'Friday, December 25');
  assert.deepStrictEqual(['2026-12-25', '2026-12-14', '2026-12-13', '2026-12-12'].map((w) => C.countdown(w, TODAY)), ['12 days to go', 'It’s tomorrow', 'It’s today', 'The day has passed']);
});

test('ids and the link: a present’s id is safe as a key inside a document; the link is "<id>.<key>" and nothing else parses', () => {
  assert.ok(C.isItemId('g0123abcd') && !C.isItemId('g0123abc') && !C.isItemId('g0123ABCD') && !C.isItemId('__proto__') && !C.isItemId('g0123abcd.x') && !C.isItemId(7));
  const id = G.newListId(), key = G.newKey();
  assert.ok(C.isListId(id) && C.isKey(key) && !C.isListId(key) && !C.isKey(id));
  assert.deepStrictEqual(C.parseLink(`${id}.${key}`), { id, key });
  for (const bad of ['', id, `${id}.`, `${id}.${key}x`, `${id}/${key}`, null, `${key}.${id}`]) assert.strictEqual(C.parseLink(bad), null);
  assert.notStrictEqual(G.newListId(), G.newListId());
  assert.ok(G.canOpen({ share: key }, key) && !G.canOpen({ share: key }, G.newKey()) && !G.canOpen({ share: key }, '') && !G.canOpen({}, key) && !G.canOpen(null, key));
});

test('a present: a name, an optional first name, a battery from the list and how many (1 to 12), in the box or not, and what else it needs; anything else is refused or dropped', () => {
  const it = C.cleanItem({ ...CAR, extra: 'x', done: { b: true }, at: 5 }, 9);
  assert.deepStrictEqual(it, { name: 'Remote-control car', who: 'Kofi', cell: 'aa', n: 6, inc: false, charge: false, build: 0, tool: true, update: false, done: {}, at: 9 });
  assert.deepStrictEqual(C.cleanItem({ name: 'Puzzle', n: 9, inc: true }, 1), { name: 'Puzzle', who: '', cell: '', n: 0, inc: false, charge: false, build: 0, tool: false, update: false, done: {}, at: 1 });
  throwsWith(() => C.cleanItem({ name: '' }, 1), 400, /what the present is/);
  throwsWith(() => C.cleanItem(null, 1), 400);
  throwsWith(() => C.cleanItem({ name: 'Car', cell: 'aaaa', n: 2 }, 1), 400, /battery/);
  for (const n of [0, 13, 2.5, 'six', undefined]) throwsWith(() => C.cleanItem({ name: 'Car', cell: 'aa', n }, 1), 400, /How many/);
  throwsWith(() => C.cleanItem({ name: 'Bike', build: 25 }, 1), 400, /build/);
  // Truthy is not true: only a real `true` switches anything on.
  assert.deepStrictEqual([C.cleanItem({ name: 'x', charge: 1, tool: 'yes', update: {} }, 1)].map((i) => [i.charge, i.tool, i.update]), [[false, false, false]]);
  // What each needs, in the page's order.
  assert.deepStrictEqual([CAR, CONSOLE, BIKE, LIGHTS, { name: 'Puzzle' }].map((x) => C.needsOf(C.cleanItem(x, 1))), [['b'], ['c', 'u'], ['a'], [], []]);
  assert.deepStrictEqual(C.CELLS.map((c) => [c.id, c.pack]), [['aa', 4], ['aaa', 4], ['c', 2], ['d', 2], ['v9', 1], ['cr2032', 1], ['lr44', 1]]);
  assert.deepStrictEqual([10, 45, 60, 90, 120].map(C.minutes), ['10 min', '45 min', '1 h', '1 h 30 min', '2 h']);
});

test('the usual presents: sixteen guesses, every one a present the rules accept, with a name of its own', () => {
  assert.strictEqual(C.PRESETS.length, 16);
  assert.strictEqual(new Set(C.PRESETS.map((p) => p.id)).size, 16);
  assert.strictEqual(new Set(C.PRESETS.map((p) => p.label)).size, 16);
  for (const p of C.PRESETS) {
    const it = C.cleanItem({ name: p.label, cell: p.cell, n: p.n, charge: p.charge, build: p.build, tool: p.tool, update: p.update }, 1);
    assert.ok(C.needsOf(it).length > 0, `${p.label} needs nothing`);
    assert.ok(/^[a-z]+$/.test(p.id));
  }
  // No brand names: the usual ones are kinds of thing.
  assert.ok(!/lego|playstation|xbox|nintendo|switch|ipad|barbie|hot wheels|duracell|energizer|apple|amazon/i.test(JSON.stringify(C.PRESETS)));
});

test('adding: a present goes on once (the same tap twice writes nothing), sixty to a list, and a posted id that is not an id is refused', () => {
  let d = blank();
  const c = C.act(d, { t: 'add', id: GID(1), item: CAR }, ctx());
  assert.deepStrictEqual(Object.keys(c.set), [`items.${GID(1)}`]);
  d = C.patch(d, c);
  assert.ok(!C.changed(C.act(d, { t: 'add', id: GID(1), item: BIKE }, ctx())), 'the same id again is the same tap');
  assert.strictEqual(C.itemsOf(d)[0].name, 'Remote-control car');
  throwsWith(() => C.act(d, { t: 'add', id: 'constructor', item: CAR }, ctx()), 400);
  throwsWith(() => C.act(d, { t: 'add', id: GID(2), item: { name: '' } }, ctx()), 400);
  for (let i = 2; i <= C.LIMITS.items; i++) d = act(d, { t: 'add', id: GID(i), item: { name: `Present ${i}` } });
  assert.strictEqual(C.itemsOf(d).length, 60);
  throwsWith(() => C.act(d, { t: 'add', id: GID(61), item: CAR }, ctx()), 400, /60 presents/);
  // Oldest first, as they were added.
  assert.deepStrictEqual(C.itemsOf(d).slice(0, 3).map((i) => i.id), [GID(1), GID(2), GID(3)]);
});

test('ticking: only what the present needs can be ticked; a tick twice writes nothing; un-ticking removes the key; ready means every need is done', () => {
  let d = house();
  throwsWith(() => C.act(d, { t: 'tick', id: GID(1), k: 'c', on: true }, ctx()), 400, /does not need/);
  throwsWith(() => C.act(d, { t: 'tick', id: GID(4), k: 'b', on: true }, ctx()), 400, /does not need/); // in the box: nothing to buy
  throwsWith(() => C.act(d, { t: 'tick', id: GID(1), k: '__proto__', on: true }, ctx()), 400);
  throwsWith(() => C.act(d, { t: 'tick', id: GID(99), k: 'b', on: true }, ctx()), 404);
  const c = C.act(d, { t: 'tick', id: GID(2), k: 'c', on: true }, ctx());
  assert.deepStrictEqual(c, { set: { [`items.${GID(2)}.done.c`]: true }, del: [] });
  d = C.patch(d, c);
  assert.ok(!C.changed(C.act(d, { t: 'tick', id: GID(2), k: 'c', on: true }, ctx())));
  assert.ok(!C.isReady(C.itemsOf(d)[1]), 'charged but not updated');
  d = act(d, { t: 'tick', id: GID(2), k: 'u', on: true });
  assert.ok(C.isReady(C.itemsOf(d)[1]));
  const off = C.act(d, { t: 'tick', id: GID(2), k: 'u', on: false }, ctx());
  assert.deepStrictEqual(off, { set: {}, del: [`items.${GID(2)}.done.u`] });
  assert.deepStrictEqual(C.itemsOf(C.patch(d, off))[1].done, { c: true });
  // `on` must be a real true.
  assert.ok(!C.changed(C.act(house(), { t: 'tick', id: GID(2), k: 'c', on: 'true' }, ctx())));
  // A present that needs nothing is ready as it is.
  assert.ok(C.isReady(C.itemsOf(d)[3]));
});

test('"Got them": every present that takes one battery, bought in one tap - and taken back in one; presents with theirs in the box are left alone', () => {
  let d = house();
  d = act(d, { t: 'add', id: GID(7), item: { name: 'Toy keyboard', cell: 'aa', n: 4 } });
  const c = C.act(d, { t: 'got', cell: 'aa', on: true }, ctx());
  assert.deepStrictEqual(Object.keys(c.set).sort(), [`items.${GID(1)}.done.b`, `items.${GID(7)}.done.b`]);
  d = C.patch(d, c);
  assert.ok(!C.changed(C.act(d, { t: 'got', cell: 'aa', on: true }, ctx())));
  const back = C.act(d, { t: 'got', cell: 'aa', on: false }, ctx());
  assert.deepStrictEqual(back.del.sort(), [`items.${GID(1)}.done.b`, `items.${GID(7)}.done.b`]);
  throwsWith(() => C.act(d, { t: 'got', cell: 'zz', on: true }, ctx()), 400);
  assert.ok(!C.changed(C.act(d, { t: 'got', cell: 'd', on: true }, ctx())), 'nothing takes D cells');
});

test('changing and removing: an edit keeps the ticks that still apply and drops the rest; the same edit twice writes nothing; a present taken off twice is off once', () => {
  let d = house();
  d = act(d, { t: 'tick', id: GID(2), k: 'c', on: true });
  d = act(d, { t: 'tick', id: GID(2), k: 'u', on: true });
  // The console turns out not to need an update: the charge tick stays, the update tick goes.
  d = act(d, { t: 'edit', id: GID(2), item: { ...CONSOLE, update: false } });
  assert.deepStrictEqual(C.itemsOf(d)[1].done, { c: true });
  assert.ok(!C.changed(C.act(d, { t: 'edit', id: GID(2), item: { ...CONSOLE, update: false } }, ctx())));
  // Its place in the list does not move.
  assert.deepStrictEqual(C.itemsOf(d).map((i) => i.id), [1, 2, 3, 4, 5, 6].map(GID));
  throwsWith(() => C.act(d, { t: 'edit', id: GID(50), item: CAR }, ctx()), 404);
  throwsWith(() => C.act(d, { t: 'edit', id: GID(2), item: { name: '<x>' } }, ctx()), 400);
  const gone = C.act(d, { t: 'del', id: GID(3) }, ctx());
  assert.deepStrictEqual(gone, { set: {}, del: [`items.${GID(3)}`] });
  d = C.patch(d, gone);
  assert.ok(!C.changed(C.act(d, { t: 'del', id: GID(3) }, ctx())));
  assert.ok(!C.changed(C.act(d, { t: 'del', id: 'items' }, ctx())));
  assert.strictEqual(C.itemsOf(d).length, 5);
});

test('the list’s own details: its name, its day and spares - each only when it really changes; an unknown action is refused', () => {
  const d = house();
  assert.deepStrictEqual(C.act(d, { t: 'details', title: 'Ada’s birthday', when: '2027-02-06', spare: true }, ctx()).set, { title: 'Ada’s birthday', when: '2027-02-06', spare: true });
  assert.ok(!C.changed(C.act(d, { t: 'details', title: 'Christmas morning', when: '2026-12-25', spare: false }, ctx())));
  assert.deepStrictEqual(C.act(d, { t: 'details', title: '   ' }, ctx()).set, { title: 'Our list' });
  throwsWith(() => C.act(d, { t: 'details', when: 'tomorrow' }, ctx()), 400);
  throwsWith(() => C.act(d, { t: 'details', title: `call ${PHONE}` }, ctx()), 400);
  for (const bad of [{ t: 'share' }, { t: 'constructor' }, {}, null, 'add', { t: 'v' }]) throwsWith(() => C.act(d, bad, ctx()), 400, /not something/);
});

test('where things stand, worked out on every read and never stored: batteries by size with packs and spares, what is in the box, the night-before lists, the screwdriver, the ring', () => {
  let d = house();
  let p = C.plan(C.view(d), TODAY);
  assert.deepStrictEqual(p.shop.map((r) => [r.cell, r.need, r.spare, r.total, r.packs, r.got]), [['aa', 6, 0, 6, 2, false], ['aaa', 6, 0, 6, 2, false], ['cr2032', 1, 0, 1, 1, false]]);
  assert.deepStrictEqual(p.boxed, ['Fairy lights'], 'the lights’ three AA are in the box and not on the shopping list');
  assert.deepStrictEqual([p.count, p.ready, p.toBuy, p.left, p.allReady], [6, 1, 13, 3, false]);
  assert.deepStrictEqual([p.charge.map((r) => r.label), p.build.map((r) => r.label), p.update.map((r) => r.label)], [['Games console (Kofi)'], ['Bike (Ada)'], ['Games console (Kofi)']]);
  assert.deepStrictEqual([p.buildLeft, p.buildWords], [60, '1 h']);
  assert.deepStrictEqual(p.tools, ['Remote-control car (Kofi)', 'Bike (Ada)']);
  assert.deepStrictEqual([p.days, p.countdown, p.dayWords], [12, '12 days to go', 'Friday, December 25']);
  // Spares: one more pack of AA and of AAA, never of a coin cell.
  d = act(d, { t: 'details', spare: true });
  p = C.plan(C.view(d), TODAY);
  assert.deepStrictEqual(p.shop.map((r) => [r.cell, r.spare, r.total, r.packs]), [['aa', 4, 10, 3], ['aaa', 4, 10, 3], ['cr2032', 0, 1, 1]]);
  // Bought: nothing left to buy of that size, no spare added to nothing, and the row says so.
  d = act(d, { t: 'got', cell: 'aa', on: true });
  p = C.plan(C.view(d), TODAY);
  assert.deepStrictEqual(p.shop.map((r) => [r.cell, r.total, r.got, r.bought]), [['aa', 0, true, 6], ['aaa', 10, false, 0], ['cr2032', 1, false, 0]]);
  assert.deepStrictEqual(p.tools, ['Bike (Ada)'], 'the car is ready, so it no longer asks for the screwdriver');
  // Everything done: the ring closes.
  for (const [id, k] of [[2, 'c'], [2, 'u'], [3, 'a'], [5, 'b'], [6, 'b']]) d = act(d, { t: 'tick', id: GID(id), k, on: true });
  p = C.plan(C.view(d), TODAY);
  assert.deepStrictEqual([p.ready, p.toBuy, p.left, p.allReady, p.buildWords, p.tools.length], [6, 0, 0, true, '', 0]);
  // An empty list is not "all ready".
  assert.strictEqual(C.plan(C.view(blank()), TODAY).allReady, false);
  // Nothing derived is in the document.
  assert.deepStrictEqual(Object.keys(d).sort(), ['id', 'items', 'share', 'spare', 'title', 'updatedAt', 'v', 'when']);
  // Pack sums: 14 AA is four packs of four.
  let e = blank();
  e = act(e, { t: 'add', id: GID(1), item: { name: 'A', cell: 'aa', n: 8 } });
  e = act(e, { t: 'add', id: GID(2), item: { name: 'B', cell: 'aa', n: 6 } });
  e = act(e, { t: 'add', id: GID(3), item: { name: 'C', cell: 'c', n: 3 } });
  assert.deepStrictEqual(C.plan(C.view(e), TODAY).shop.map((r) => [r.total, r.packs]), [[14, 4], [3, 2]]);
});

test('the shopping list in words: sizes, packs and spares, the screwdriver - and never a name', () => {
  let d = act(house(), { t: 'details', spare: true });
  const text = C.shopText(C.view(d), TODAY);
  assert.strictEqual(text, ['Batteries for Christmas morning', '10 x AA - 3 packs of 4 (4 spare)', '10 x AAA - 3 packs of 4 (4 spare)', '1 x CR2032 coin cell', 'And a small cross-head screwdriver.'].join('\n'));
  assert.ok(!/Kofi|Ada/.test(text), 'the list you might show a shop assistant names nobody');
  for (const c of ['aa', 'aaa', 'cr2032']) d = act(d, { t: 'got', cell: c, on: true });
  assert.match(C.shopText(C.view(d), TODAY), /All bought\./);
  assert.match(C.shopText(C.view(blank()), TODAY), /Nothing to buy\./);
});

test('what the page is sent: the list and its version - never the link key; a list is kept 60 days after its last change; a document someone damaged still reads', () => {
  const d = house();
  const v = C.view(d);
  assert.deepStrictEqual(Object.keys(v).sort(), ['id', 'items', 'spare', 't', 'title', 'when']);
  assert.ok(!JSON.stringify(v).includes('S'.repeat(22)));
  assert.strictEqual(v.t, String(d.v));
  assert.ok(!C.expired(d, NOW + 59 * DAY) && C.expired(d, NOW + 61 * DAY) && C.expired({}, NOW) && C.expired({ updatedAt: 'x' }, NOW));
  // Rows that are not presents are skipped, not thrown on.
  const hurt = { ...d, items: { ...d.items, nope: { name: 'x' }, [GID(90)]: { name: '<b>' }, [GID(91)]: null, [GID(92)]: { name: 'Ok', done: 'yes' } } };
  assert.ok(C.itemsOf(hurt).some((i) => i.name === 'Ok' && Object.keys(i.done).length === 0));
  assert.strictEqual(C.itemsOf(hurt).length, 7);
  assert.deepStrictEqual(C.itemsOf({ items: 'x' }), []);
  assert.deepStrictEqual(C.itemsOf(null), []);
});

test('sharing a list a phone already holds: its name, day, spares and presents are cleaned on the way in, ticks that apply are kept, and nothing else posted is read', () => {
  const d = act(house(), { t: 'tick', id: GID(2), k: 'c', on: true });
  const sent = { ...C.view(d), share: 'mine', v: 99, createdAt: 'x', evil: true };
  sent.items[GID(1)].done = { b: true, c: true, zz: true };
  const got = C.cleanList(sent, TODAY, NOW);
  assert.deepStrictEqual(Object.keys(got).sort(), ['items', 'spare', 'title', 'when']);
  assert.deepStrictEqual(got.items[GID(1)].done, { b: true }, 'a tick for something the present does not need is dropped');
  assert.deepStrictEqual(got.items[GID(2)].done, { c: true });
  assert.deepStrictEqual(C.cleanList({}, TODAY, NOW), { title: 'Our list', when: '2026-12-25', spare: false, items: {} });
  throwsWith(() => C.cleanList({ items: { bad: CAR } }, TODAY, NOW), 400);
  throwsWith(() => C.cleanList({ items: { [GID(1)]: { name: `x${AT}y.zz` } } }, TODAY, NOW), 400, /email/);
  throwsWith(() => C.cleanList({ title: '<h1>' }, TODAY, NOW), 400);
  const many = {}; for (let i = 1; i <= 61; i++) many[GID(i)] = { name: 'x' };
  throwsWith(() => C.cleanList({ items: many }, TODAY, NOW), 400, /60/);
  assert.deepStrictEqual(C.cleanList({ items: [CAR] }, TODAY, NOW).items, {}, 'an array is not a list of presents');
});

test('no clock and no dice in the rules: "now", today and every id are handed in', () => {
  const src = read('public/included-core.js');
  assert.ok(!/Date\.now|Math\.random|new Date\(\)|crypto|performance\.now/.test(src.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '')));
  // The same list and the same tap give the same answer.
  const a = C.act(blank(), { t: 'add', id: GID(1), item: CAR }, { now: 5, today: TODAY });
  const b = C.act(blank(), { t: 'add', id: GID(1), item: CAR }, { now: 5, today: TODAY });
  assert.deepStrictEqual(a, b);
  // patch never changes what it was given.
  const d = blank(); const before = JSON.stringify(d);
  C.patch(d, a);
  assert.strictEqual(JSON.stringify(d), before);
});

test('the example: built by the same rules, every text clean; eight presents, four ready, thirteen batteries to buy with spares, an hour of building left', () => {
  const d = D.make(TODAY);
  const p = C.plan(C.view(d), TODAY);
  assert.deepStrictEqual([p.count, p.ready, p.toBuy, p.left, p.buildWords, d.when], [8, 4, 13, 2, '1 h', '2026-12-25']);
  assert.deepStrictEqual(p.shop.map((r) => [r.cell, r.total, r.got]), [['aa', 0, true], ['aaa', 13, false], ['cr2032', 0, true]]);
  assert.deepStrictEqual(p.boxed, ['Fairy lights']);
  for (const [id, it] of D.ROWS) { assert.ok(C.isItemId(id)); assert.strictEqual(C.cleanName(it.name), it.name); assert.strictEqual(C.cleanWho(it.who || ''), it.who || ''); }
  // It is for whichever December 25 is next, whenever it is opened.
  assert.strictEqual(D.make('2027-06-01').when, '2027-12-25');
  assert.ok(read('public/app.js').includes('if (state.demo) return;'), 'the example is never saved');
});

/* ================================================================== *
 * The look, the page's promises and the copy
 * ================================================================== */

test('every text colour holds 4.5:1 on its surface in both themes; the lab card’s two colours hold white text, stand 14+ in CIE Lab from every earlier card (20+ from the cards that demand it) and its emoji is on no other card - drop #90 on 2026-12-13, built on Erik’s ask; 44px targets; motion only when asked for; no gradients', () => {
  const css = read('public/app.css');
  const tokens = (block) => Object.fromEntries([...block.matchAll(/--([a-z0-9-]+):\s*(#[0-9a-f]{6})/gi)].map((m) => [m[1], m[2].toLowerCase()]));
  const light = tokens(css.slice(css.indexOf(':root {'), css.indexOf('@media (prefers-color-scheme: dark)')));
  const darkBlock = css.slice(css.indexOf(':root[data-theme="dark"]'));
  const dark = tokens(darkBlock.slice(0, darkBlock.indexOf('}')));
  assert.deepStrictEqual(tokens(css.slice(css.indexOf('@media (prefers-color-scheme: dark)'), css.indexOf(':root[data-theme="dark"]'))), dark, 'both dark blocks agree');
  assert.deepStrictEqual([light.bg, dark.bg, light.accent, dark.accent], ['#ffffff', '#000000', '#006ef4', '#8fc0ff']);
  for (const [name, t] of [['light', light], ['dark', dark]]) {
    const ok = (fg, bg, min) => assert.ok(ratio(t[fg], t[bg]) >= (min || 4.5), `${name} ${fg} on ${bg}: ${ratio(t[fg], t[bg]).toFixed(2)}`);
    for (const fg of ['text', 'muted', 'link']) for (const bg of ['bg', 'card2', 'sheet']) ok(fg, bg);
    ok('accent-ink', 'accent'); ok('link', 'accent-bg'); ok('text', 'accent-bg'); ok('bg', 'text');
    for (const k of ['good', 'warn', 'bad']) { ok(k, `${k}-bg`); ok(k, 'bg'); ok(k, 'sheet'); }
    // The ring, the brand dot and the tick boxes are shapes, not text: 3:1 (a hairline less).
    ok('accent', 'bg', 3); ok('accent', 'sheet', 3); ok('brand', 'bg', 3); ok('good', 'card2', 3); ok('line2', 'bg', 1.3);
  }
  const LAB = require('../../../lab');
  const lab = LAB.get('included');
  assert.ok(lab, 'Included is in lab.js');
  assert.deepStrictEqual([lab.dropped, lab.status, lab.onAsk, LAB.APPS.indexOf(lab) + 1], ['2026-12-13', 'testing', true, 90]);
  assert.deepStrictEqual([lab.color, lab.color2, light.brand], ['#006ef4', '#787842', '#006ef4']);
  assert.ok(ratio('#ffffff', lab.color) >= 4.5 && ratio('#ffffff', lab.color2) >= 4.5, 'the lab card colours hold white text');
  // 14+ from every card that existed when Included dropped, and 20+ from
  // each card whose own test demands 20 of every other card. A later card
  // answers for its own distance.
  const STRICT = ['snug', 'ladle', 'spotted', 'reset', 'trek', 'stars', 'punch', 'arrivals', 'baste', 'doorbuster'];
  const mineAt = LAB.APPS.indexOf(lab);
  const VS = String.fromCharCode(0xFE0F);
  LAB.APPS.forEach((a, i) => {
    if (a.slug === 'included') return;
    assert.notStrictEqual(a.emoji.split(VS).join(''), lab.emoji.split(VS).join(''), `${a.slug} has the same emoji`);
    if (i > mineAt) return;
    const min = STRICT.includes(a.slug) ? 20 : 14;
    for (const c of [a.color, a.color2]) for (const mine of [lab.color, lab.color2]) assert.ok(labDist(mine, c) >= min, `${mine} is ${labDist(mine, c).toFixed(1)} from ${a.slug}'s ${c}`);
  });
  // What the comment in lab.js says was measured.
  assert.ok([LAB.get('rep').color, LAB.get('rep').color2].some((c) => labDist(lab.color, c).toFixed(1) === '14.8'));
  assert.ok([LAB.get('rush').color, LAB.get('rush').color2].some((c) => labDist(lab.color2, c).toFixed(1) === '14.4'));
  assert.deepStrictEqual([ratio('#ffffff', lab.color).toFixed(2), ratio('#ffffff', lab.color2).toFixed(2)], ['4.63', '4.60']);
  assert.strictEqual(lab.features.length, 4);
  // The daily drop of its date is Cutoff, which sits before it.
  assert.deepStrictEqual(LAB.APPS.filter((a) => a.dropped === '2026-12-13').map((a) => [a.slug, a.onAsk === true]), [['cutoff', false], ['included', true]]);
  assert.ok(read('public/icon.svg').includes(lab.color));
  // Targets.
  assert.match(css, /\.btn \{[^}]*min-height: 48px/); assert.match(css, /\.btn\.small \{[^}]*min-height: 44px/);
  assert.match(css, /\.tabbar button \{[^}]*min-height: 48px/); assert.match(css, /\.input \{[^}]*min-height: 48px/);
  assert.match(css, /\.link-btn \{[^}]*min-height: 44px/); assert.match(css, /\.gbtn \{[^}]*min-height: 44px/);
  assert.match(css, /\.ibtn \{[^}]*width: 44px; height: 44px/); assert.match(css, /\.need \{[^}]*min-height: 44px/);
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
  for (const f of ['public/app.css', 'public/app.js', 'public/index.html', 'public/included-core.js', 'public/demo.js', 'public/manifest.webmanifest', 'server.js', 'lib/lists.js', 'lib/store.js', 'package.json']) assert.ok(!/\bcarol|\bsings?\b|\bsingers?\b|songbook|\bverse|leadbar|qrbox/i.test(read(f)), `${f} still talks about the app it was built from`);
});

test('the page’s promises: no inline script, handler or style attribute anywhere; every script and style is this app’s own and relative; the verify banner is wired; the link’s key travels in a header and leaves the address bar; every button the page draws has a handler and every action it sends has a rule', () => {
  const html = read('public/index.html');
  assert.ok(!/<script(?![^>]*\bsrc=)/i.test(html), 'an inline script');
  assert.ok(!/\son[a-z]+\s*=/i.test(html) && !/\sstyle\s*=/i.test(html) && !/<style/i.test(html));
  const srcs = [...html.matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]);
  assert.deepStrictEqual(srcs, ['included-core.js', 'demo.js', 'verify-banner.js', 'app.js']);
  assert.ok(html.includes('<script src="verify-banner.js" data-mount="api/auth" defer></script>'));
  for (const m of html.replace(/<!-- lab:og[\s\S]*?\/lab:og -->/, '').matchAll(/(?:href|src)="([^"]+)"/g)) assert.ok(!/^(https?:)?\/\//.test(m[1]) && !m[1].startsWith('/'), `${m[1]} is not relative`);
  for (const f of [...srcs, 'app.css', 'icon.svg', 'manifest.webmanifest']) assert.ok(fs.existsSync(path.join(ROOT, 'public', f)), `${f} does not exist`);
  const js = read('public/app.js');
  assert.ok(!/style\s*=|\.style\.|setAttribute\('style|\son[a-z]+=|<script/i.test(js), 'the page writes a style or a handler');
  assert.ok(!/geolocation|getUserMedia|Notification|navigator\.contacts|eval\(|new Function|MediaRecorder|document\.cookie/.test(js));
  assert.ok(js.includes("const BASE = location.pathname.replace(/[^/]*$/, '');") && js.includes('fetch(BASE + url'));
  assert.ok(!/fetch\(['"]\//.test(js), 'a URL that is not relative to BASE');
  // The key goes in a header and comes out of the address bar before anything else happens.
  assert.ok(js.includes("headers['X-Included-Link'] = state.share.key"));
  assert.ok(js.indexOf("history.replaceState(null, '', location.pathname + location.search);") < js.indexOf('await takeLink(link);'));
  assert.ok(!/api\/l\/[^`'"]*\.key/.test(js), 'the key is never put in a URL the server sees');
  // Everything drawn from the list is escaped.
  for (const raw of ['${it.name}', '${it.who}', '>${state.doc.title}<', '${r.label}', '${f.label}']) assert.ok(!js.includes(raw), `${raw} is drawn unescaped`);
  // Every data-act the page writes has a handler, and every handler is used.
  const acts = new Set([...(html + js).matchAll(/data-act="([a-z-]+)"/g)].map((m) => m[1]));
  const block = js.slice(js.indexOf('const acts = {'), js.indexOf("document.addEventListener('click'"));
  const handled = new Set([...block.matchAll(/^ {4}(?:async )?'?([a-z-]+)'?\(/gm)].map((m) => m[1]));
  assert.ok(acts.size >= 20, String(acts.size));
  for (const a of acts) if (a !== 'spare') assert.ok(handled.has(a), `nothing handles data-act="${a}"`);
  for (const a of handled) assert.ok(acts.has(a), `a handler nothing calls: ${a}`);
  // Every action the page sends is one the door knows - and it sends them all.
  const core = read('public/included-core.js');
  const sent = new Set([...js.matchAll(/\{ t: '([a-z]+)'/g)].map((m) => m[1]));
  assert.deepStrictEqual([...sent].sort(), ['add', 'del', 'details', 'edit', 'got', 'tick']);
  for (const t of sent) assert.ok(core.includes(`a.t === '${t}'`), `no rule for ${t}`);
  assert.strictEqual((core.match(/a\.t === '[a-z]+'/g) || []).length, sent.size, 'a rule the page never uses');
  // Every tab in the markup is one the page draws: four in the header, four in the pill.
  const tabs = [...html.matchAll(/data-act="tab" data-tab="([a-z]+)"/g)].map((m) => m[1]);
  assert.deepStrictEqual(tabs, ['gifts', 'shop', 'eve', 'more', 'gifts', 'shop', 'eve', 'more']);
  // Every class the page writes for this app exists in the stylesheet.
  const css = read('public/app.css');
  for (const c of ['stand', 'ring', 'track', 'fill', 'gift', 'head', 'needs', 'need', 'box', 'readytag', 'buy', 'got', 'tick', 'note', 'linkbox', 'pre', 'picks', 'gbtn', 'ibtn', 'ribbon', 'steps', 'hero', 'lede', 'empty', 'addbar', 'check', 'two', 'field', 'input', 'sheet', 'toast', 'tabbar', 'topnav', 'section-title', 'g-head', 'btn-row', 'danger', 'quiet', 'ghost', 'block', 'close', 'err', 'tag', 'num', 'mt8', 'mt16', 'mt24', 'mb0', 'first', 'just', 'all']) assert.ok(new RegExp(`\\.${c}[ .{:,\\[>+]`).test(css), `.${c} has no style`);
  // The ring says what it shows to a screen reader, and toggles say whether they are on.
  assert.ok(js.includes('role="img" aria-label="${done} of ${total} ready"') && js.includes('aria-pressed="${it.done[k] === true}"'));
  // A shared list is re-read only while the page is showing.
  assert.ok(js.includes("document.visibilityState === 'visible' && !sheetOpen()) refresh(true); }, 8000);"));
  const man = JSON.parse(read('public/manifest.webmanifest'));
  assert.deepStrictEqual([man.start_url, man.name], ['./', 'Included']);
});

test('the copy and the switches: no model is called and none is claimed; the page says what is kept, that the usual counts are guesses and that nothing needs an account; the memory switch is refused on Cloud Run; the notes carry no address or session link', () => {
  const pkg = JSON.parse(read('package.json'));
  assert.deepStrictEqual(Object.keys(pkg.dependencies).sort(), ['@google-cloud/firestore', '@simplewebauthn/server', 'express']);
  assert.ok(pkg.scripts.test.includes('REQUIRE_VERIFIED_FOR_FREE_AI=0') && pkg.scripts.test.includes('INCLUDED_MEMORY=1'));
  const server = read('server.js');
  assert.ok(!/anthropic|claude|openai|messages\.create|FAKE_AI/i.test(server.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '')), 'the server has no model client');
  assert.ok(!/requireBudget|recordUsage/.test(server));
  const page = read('public/app.js') + read('public/index.html');
  assert.ok(page.includes('Free, no sign-in, no AI.') && page.includes('No email, no address, no account, no AI.'));
  assert.ok(!/\bAI-powered|smart suggestions|we use AI|powered by/i.test(page));
  assert.ok(page.includes('deleted 60 days after it was last changed') && page.includes('Until you share, all of it stays on this phone.'));
  assert.ok(page.includes('Battery counts for the usual presents are guesses. The box is right.'));
  assert.ok(page.includes('The link stops working and the shared copy is deleted.'));
  assert.strictEqual(C.LIMITS.keepDays, 60);
  const store = read('lib/store.js');
  assert.ok(store.includes("if (MEMORY && process.env.K_SERVICE)") && store.includes("process.env.INCLUDED_COLLECTION_PREFIX"));
  const md = read('CLAUDE.md');
  for (const need of ['No model', 'onAsk', '60 days', 'X-Included-Link', 'Not built, on purpose', 'guesses']) assert.ok(md.includes(need), `CLAUDE.md does not mention ${need}`);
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
// The server stands on the evening of Sunday, December 13, 2026.
let tick = 0;
clock.now = () => NOW + (++tick);
const GONE = 'This list isn’t here any more. It may have been deleted, or sharing was stopped.';
const LIST = (over) => ({ title: 'Christmas morning', when: '2026-12-25', spare: false, items: { [GID(1)]: CAR, [GID(2)]: CONSOLE }, ...(over || {}) });
/** A phone shares its list; `open` is any phone that holds the link. */
async function share(over, c) {
  c = c || client();
  const r = await c('POST', '/api/lists', LIST(over));
  assert.strictEqual(r.status, 200, r.text);
  const sw = { id: r.data.id, key: r.data.key, g: r.data.g };
  sw.open = (phone) => {
    const p = phone || client();
    const h = { 'X-Included-Link': sw.key };
    return { c: p, get: (q) => p('GET', `/api/l/${sw.id}${q || ''}`, undefined, h), act: (action) => p('POST', `/api/l/${sw.id}/act`, { action }, h), del: () => p('DELETE', `/api/l/${sw.id}`, undefined, h) };
  };
  return sw;
}

test('signed out: the page, its headers and the health check answer; nothing needs an account; an unknown API path is a JSON 404', async () => {
  const c = client();
  const page = await c('GET', '/');
  assert.strictEqual(page.status, 200);
  assert.ok(page.text.includes('<title>Included'));
  assert.strictEqual(page.headers.get('content-security-policy'), "script-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'self' https://strongtechnicalconsulting.com https://www.strongtechnicalconsulting.com");
  assert.strictEqual(page.headers.get('x-content-type-options'), 'nosniff');
  assert.strictEqual(page.headers.get('referrer-policy'), 'no-referrer');
  assert.strictEqual(page.headers.get('x-powered-by'), null);
  for (const f of ['app.js', 'app.css', 'included-core.js', 'demo.js', 'verify-banner.js', 'icon.svg', 'manifest.webmanifest']) assert.strictEqual((await c('GET', `/${f}`)).status, 200, f);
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
  assert.strictEqual((await c('POST', '/api/lists', LIST(), { 'Sec-Fetch-Site': 'same-origin', Origin: base.replace(/\/included$/, '') })).status, 200);
  const sw = await share();
  assert.strictEqual((await client()('DELETE', `/api/l/${sw.id}`, undefined, { 'X-Included-Link': sw.key, 'Sec-Fetch-Site': 'cross-site' })).status, 403);
  assert.strictEqual((await sw.open().get()).status, 200);
});

test('sharing a list: no account; the phone sends what it holds and is answered once with the id and key; what is stored is the cleaned list and nothing else that was posted', async () => {
  const c = client();
  const r = await c('POST', '/api/lists', { ...LIST(), share: 'A'.repeat(22), v: 50, id: 'mine', createdAt: 'x', host: { name: 'x' }, items: { [GID(1)]: { ...CAR, done: { b: true, zz: true }, evil: 1 } } });
  assert.strictEqual(r.status, 200, r.text);
  assert.ok(C.isListId(r.data.id) && C.isKey(r.data.key) && r.data.key !== 'A'.repeat(22));
  assert.strictEqual(r.headers.get('cache-control'), 'no-store');
  assert.strictEqual(r.headers.get('x-robots-tag'), 'noindex, nofollow');
  assert.deepStrictEqual(Object.keys(r.data.g).sort(), ['id', 'items', 'spare', 't', 'title', 'when']);
  assert.strictEqual(r.data.g.t, '1');
  const doc = await store.get('lists', r.data.id);
  assert.deepStrictEqual(Object.keys(doc).sort(), ['createdAt', 'id', 'items', 'share', 'spare', 'title', 'updatedAt', 'v', 'when']);
  assert.deepStrictEqual(Object.keys(doc.items[GID(1)]).sort(), ['at', 'build', 'cell', 'charge', 'done', 'inc', 'n', 'name', 'tool', 'update', 'who']);
  assert.deepStrictEqual(doc.items[GID(1)].done, { b: true });
  assert.strictEqual(r.set.length, 0, 'no cookie is set: the link is the only key');
  // An empty list can be shared too, and gets the next December 25.
  const e = await client()('POST', '/api/lists', {});
  assert.deepStrictEqual([e.status, e.data.g.title, e.data.g.when, Object.keys(e.data.g.items).length], [200, 'Our list', '2026-12-25', 0]);
  // What is refused says why.
  const bad = await client()('POST', '/api/lists', LIST({ title: `mail me ${['x', 'example.com'].join(AT)}` }));
  assert.deepStrictEqual([bad.status, /email/.test(bad.data.error)], [400, true]);
  assert.strictEqual((await client()('POST', '/api/lists', LIST({ when: '2031-01-01' }))).status, 400);
});

test('two phones, one list: the second opens the link, both add and tick, each sees the other’s change on its next read; "since" answers "same" when nothing moved', async () => {
  const sw = await share();
  const a = sw.open(), b = sw.open();
  const first = await b.get();
  assert.deepStrictEqual([first.status, Object.keys(first.data.g.items).length, first.data.g.t], [200, 2, '1']);
  assert.deepStrictEqual((await b.get('?since=1')).data, { same: true, t: '1' });
  // B ticks the console's charge; A adds the bike.
  const t = await b.act({ t: 'tick', id: GID(2), k: 'c', on: true });
  assert.deepStrictEqual([t.status, t.data.g.items[GID(2)].done, t.data.g.t], [200, { c: true }, '2']);
  const add = await a.act({ t: 'add', id: GID(3), item: BIKE });
  assert.deepStrictEqual([add.status, add.data.g.t, add.data.g.items[GID(2)].done.c], [200, '3', true]);
  const seen = await b.get('?since=2');
  assert.deepStrictEqual([Object.keys(seen.data.g.items).length, seen.data.g.t], [3, '3']);
  // The same tap again changes nothing and the version stays.
  assert.strictEqual((await a.act({ t: 'add', id: GID(3), item: BIKE })).data.g.t, '3');
  assert.strictEqual((await b.act({ t: 'tick', id: GID(2), k: 'c', on: true })).data.g.t, '3');
  // Bought all the AA in one tap; an edit; one taken off; the day moved.
  assert.strictEqual((await a.act({ t: 'got', cell: 'aa', on: true })).data.g.items[GID(1)].done.b, true);
  assert.strictEqual((await b.act({ t: 'edit', id: GID(1), item: { ...CAR, n: 8 } })).data.g.items[GID(1)].n, 8);
  assert.strictEqual((await a.act({ t: 'del', id: GID(2) })).data.g.items[GID(2)], undefined);
  const det = await b.act({ t: 'details', title: 'Ada’s birthday', when: '2027-02-06', spare: true });
  assert.deepStrictEqual([det.data.g.title, det.data.g.when, det.data.g.spare], ['Ada’s birthday', '2027-02-06', true]);
  const p = C.plan((await a.get()).data.g, TODAY);
  assert.deepStrictEqual([p.count, p.ready, p.shop.map((r) => [r.cell, r.got, r.bought])], [2, 1, [['aa', true, 8]]]);
  // What the rules refuse comes back in their words.
  const no = await a.act({ t: 'tick', id: GID(3), k: 'b', on: true });
  assert.deepStrictEqual([no.status, no.data.error], [400, 'That present does not need that.']);
  assert.strictEqual((await a.act({ t: 'tick', id: GID(40), k: 'b', on: true })).status, 404);
  assert.strictEqual((await a.act({ t: 'nope' })).status, 400);
  assert.strictEqual((await a.act(undefined)).status, 400);
});

test('many taps at once: twenty phones each add a present at the same moment and all twenty are on the list; twenty phones tick the same thing and it is ticked once', async () => {
  const sw = await share({ items: { [GID(1)]: CAR } });
  const adds = await Promise.all(Array.from({ length: 20 }, (_, i) => sw.open().act({ t: 'add', id: GID(100 + i), item: { name: `Present ${i}`, cell: 'aaa', n: 2 } })));
  assert.ok(adds.every((r) => r.status === 200), adds.map((r) => r.status).join());
  const g = (await sw.open().get()).data.g;
  assert.strictEqual(Object.keys(g.items).length, 21);
  assert.strictEqual(g.t, '21');
  const ticks = await Promise.all(Array.from({ length: 20 }, () => sw.open().act({ t: 'tick', id: GID(1), k: 'b', on: true })));
  assert.ok(ticks.every((r) => r.status === 200));
  assert.strictEqual((await sw.open().get()).data.g.t, '22', 'one write, not twenty');
  // Without the queue the same adds lose rows - the queue is what keeps them.
  const lid = G.newListId();
  await store.set('lists', lid, { items: {}, v: 1 });
  await Promise.all([1, 2, 3].map((i) => store._unsafeUpdate('lists', lid, (cur) => ({ ...cur, items: { ...cur.items, [GID(i)]: 1 } }))));
  assert.ok(Object.keys((await store.get('lists', lid)).items).length < 3);
});

test('the same 404, word for word, for an id that never was, a malformed one, a wrong key, no key and a list that was deleted - on every route', async () => {
  const sw = await share();
  const other = await share();
  const c = client();
  const tries = [
    ['GET', `/api/l/${G.newListId()}`, { 'X-Included-Link': sw.key }],
    ['GET', '/api/l/short', { 'X-Included-Link': sw.key }],
    ['GET', `/api/l/${sw.id}`, { 'X-Included-Link': other.key }],
    ['GET', `/api/l/${sw.id}`, {}],
    ['GET', `/api/l/${sw.id}`, { 'X-Included-Link': 'x' }],
    ['GET', `/api/l/${sw.id}?key=${sw.key}`, {}], // the key in the address opens nothing
    ['POST', `/api/l/${sw.id}/act`, { 'X-Included-Link': other.key }],
    ['DELETE', `/api/l/${sw.id}`, { 'X-Included-Link': other.key }],
    ['DELETE', `/api/l/${G.newListId()}`, { 'X-Included-Link': sw.key }],
  ];
  for (const [m, p, h] of tries) {
    const r = await c(m, p, m === 'POST' ? { action: { t: 'del', id: GID(1) } } : undefined, h);
    assert.deepStrictEqual([r.status, r.data], [404, { error: GONE, code: 'gone' }], `${m} ${p}`);
  }
  assert.strictEqual(Object.keys((await sw.open().get()).data.g.items).length, 2, 'nothing was changed by any of it');
  // Stop sharing: gone at once for both phones, and the document is not kept.
  const a = sw.open(), b = sw.open();
  assert.deepStrictEqual((await a.del()).data, { ok: true });
  assert.deepStrictEqual((await b.get()).data, { error: GONE, code: 'gone' });
  assert.deepStrictEqual((await b.act({ t: 'del', id: GID(1) })).data, { error: GONE, code: 'gone' });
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
    assert.strictEqual((await p.act({ t: 'tick', id: GID(1), k: 'b', on: true })).status, 200);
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
  for (let i = 0; i < 40; i++) assert.strictEqual((await patient('GET', `/api/l/${dead}`, undefined, { 'X-Included-Link': sw.key })).status, 404);
  assert.strictEqual((await patient('GET', `/api/l/${sw.id}`, undefined, { 'X-Included-Link': sw.key })).status, 200);
  // Guessing: thirty different ids, then even the right link waits.
  const guesser = client('203.0.113.30');
  for (let i = 0; i < LIMITS.missesPerIp; i++) assert.strictEqual((await guesser('GET', `/api/l/${G.newListId()}`, undefined, { 'X-Included-Link': sw.key })).status, 404);
  const held = await guesser('GET', `/api/l/${sw.id}`, undefined, { 'X-Included-Link': sw.key });
  assert.deepStrictEqual([held.status, /Too many wrong links/.test(held.data.error)], [429, true]);
  // Guessing keys on a real list counts the same way.
  const keys = client('203.0.113.40');
  for (let i = 0; i < LIMITS.missesPerIp; i++) assert.strictEqual((await keys('GET', `/api/l/${sw.id}`, undefined, { 'X-Included-Link': G.newKey() })).status, 404);
  assert.strictEqual((await keys('GET', `/api/l/${sw.id}`, undefined, { 'X-Included-Link': sw.key })).status, 429);
  assert.deepStrictEqual([LIMITS.writesPerIp, LIMITS.writesPerList], [600, 400]);
});

test('hostile input: a huge body is a 413, broken JSON a 400, markup and addresses never get in, ids that look like object keys do nothing, and nothing the server did not mean to say is said', async () => {
  const sw = await share();
  const p = sw.open();
  const big = await p.c('POST', `/api/l/${sw.id}/act`, JSON.stringify({ action: { t: 'add', id: GID(9), item: { name: 'x'.repeat(40000) } } }), { 'X-Included-Link': sw.key });
  assert.deepStrictEqual([big.status, big.data.error], [413, 'That is too much to send at once.']);
  const broken = await p.c('POST', `/api/l/${sw.id}/act`, '{"action": ', { 'X-Included-Link': sw.key });
  assert.deepStrictEqual([broken.status, broken.data.error], [400, 'That request could not be read.']);
  for (const name of ['<script>alert(1)</script>', `me${AT}example.com`, 'http://x.example/y', PHONE, `${RLO}<b>`]) {
    const r = await p.act({ t: 'add', id: GID(9), item: { name } });
    assert.strictEqual(r.status, 400, name);
    assert.ok(!r.text.includes('<script>'));
  }
  for (const id of ['__proto__', 'constructor', 'items', `${GID(1)}.done`, '', null, 5, { a: 1 }]) {
    assert.strictEqual((await p.act({ t: 'add', id, item: CAR })).status, 400);
    assert.strictEqual((await p.act({ t: 'del', id })).status, 200);
    assert.strictEqual((await p.act({ t: 'tick', id, k: 'b', on: true })).status, 404);
  }
  for (const k of ['__proto__', 'constructor', 'done', '', null]) assert.strictEqual((await p.act({ t: 'tick', id: GID(1), k, on: true })).status, 400);
  const g = (await p.get()).data.g;
  assert.deepStrictEqual(Object.keys(g.items).sort(), [GID(1), GID(2)]);
  assert.strictEqual(({}).polluted, undefined);
  // An error that is not the app's own is answered with the route's words, not its own.
  const real = store.transactKeys;
  store.transactKeys = async () => { throw new Error('secret detail at /srv/app'); };
  const quiet = console.error; console.error = () => {};
  try {
    const r = await p.act({ t: 'del', id: GID(1) });
    assert.deepStrictEqual([r.status, r.data], [500, { error: 'Could not save that.' }]);
  } finally { store.transactKeys = real; console.error = quiet; }
});

test('the shared account is mounted like every lab app’s - and nothing in Included asks for it or spends from it', async () => {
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

test('what the store holds: shared lists and nothing else - present names, first names, ticks and the link key; no address, no account id, no cookie', async () => {
  const c = client();
  await c('POST', '/api/auth/register', { email: ['ivo', 'example.com'].join(AT), password: 'a long enough password' });
  const sw = await share(undefined, c);
  await sw.open(c).act({ t: 'tick', id: GID(1), k: 'b', on: true });
  const all = JSON.parse(store._dump());
  assert.deepStrictEqual(all.map((x) => x[0]), ['lists']);
  const dump = store._dump();
  assert.ok(!dump.includes('example.com') && !dump.includes(c.ip), 'no address of either kind');
  const doc = await store.get('lists', sw.id);
  assert.deepStrictEqual(Object.keys(doc).sort(), ['createdAt', 'id', 'items', 'share', 'spare', 'title', 'updatedAt', 'v', 'when']);
  assert.strictEqual(doc.share, sw.key);
  assert.strictEqual(doc.v, 2);
});

/* ---------------- run ---------------- */

(async () => {
  const hostApp = express();
  hostApp.set('trust proxy', 1);
  hostApp.disable('x-powered-by');
  hostApp.use('/included', app);
  const server = http.createServer(hostApp).listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/included`;
  let failed = 0;
  for (const t of tests) {
    try { await t.fn(); console.log(`  ok  ${t.name}`); } catch (err) { failed++; console.log(`  FAIL ${t.name}\n       ${err.stack.split('\n').slice(0, 8).join('\n       ')}`); }
  }
  server.close();
  console.log(`\n${tests.length - failed}/${tests.length} passed`);
  process.exit(failed ? 1 : 0);
})();
