// The rules first (text, ids, which seat is next to which, what a plan may
// hold, the host's door, wishes, households, "Seat everyone", what each
// side is shown, the pasted list, the example, the storage module), then
// the look, the page's promises and the copy, then end to end against the
// memory store:
//   SEATED_MEMORY=1 node test/run.js   (or `npm test`)
//
// The HTTP half drives the real Express app mounted under /seated, the way
// the lab mounts it, so the key cookie's path, the parser and the limiters
// run as deployed. Every name here is made up; phone numbers are built
// from pieces so no file carries one.

const assert = require('assert');
const fs = require('fs');
const http = require('http');
const path = require('path');
const { spawnSync } = require('child_process');
const express = require('express');

if (process.env.SEATED_MEMORY !== '1') {
  console.error('run with SEATED_MEMORY=1');
  process.exit(1);
}

const { app, store, identityStore, LIMITS } = require('../server');
const C = require('../public/seated-core');
const D = require('../public/demo');
const S = require('../public/seated-store');
const G = require('../lib/plans');
const QR = require('../public/qr');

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

/* A plan built by hand for the rules. Ids count up, so they are easy to
 * read. */
const NOW = Date.parse('2026-12-04T15:00:00Z');
let seq = 0;
function ctx(over) {
  const ids = [];
  for (let i = 0; i < 170; i++) { seq++; ids.push(`x${String(seq).padStart(8, '0')}`); }
  return { now: NOW + seq, seed: 7, ids, keys: [`k${String(seq).padStart(21, '0')}`], ...(over || {}) };
}
const blank = (over) => ({ id: 'AAAAbbbbCCCCdddd', title: 'Dinner', when: '', v: 1, share: 'S'.repeat(22), host: { name: 'Ada', keyHash: 'h' }, tables: {}, guests: {}, rules: {}, updatedAt: new Date(NOW).toISOString(), ...(over || {}) });
const act = (doc, a, over) => C.patch(doc, C.act(doc, a, ctx(over)));
const gidOf = (doc, name) => C.guestIds(doc).find((id) => doc.guests[id].name === name);
const tidAt = (doc, i) => C.tableIds(doc)[i];
const LIST = 'The Okafors: Ada & Chidi, Zora\nGrandma Rose\nRob + Priya\nUncle Jim\nTess';
/** One long table of eight with ends, a round of four, eight guests. */
function plan() {
  let d = act(blank(), { t: 'addtable', name: 'Big', shape: 'heads', seats: 8 });
  d = act(d, { t: 'addtable', name: '', shape: 'round', seats: 4 });
  const p = C.parseGuests(LIST);
  return act(d, { t: 'addguests', guests: p.guests, pairs: p.pairs });
}
const sit = (d, name, ti, seat) => act(d, { t: 'seat', gid: gidOf(d, name), tid: tidAt(d, ti), seat });

test('text: cleaned to one line and a length; an email address, a link, a phone number and markup are refused with a reason, never quietly changed', () => {
  assert.strictEqual(C.line(`  a\n\tb ${ZW}${RLO}c  `, 20), 'a b c');
  assert.strictEqual(C.line('<b>bold</b> <script>x', 30), 'bold x');
  assert.strictEqual(C.cleanName(' ada-99 '), 'ada');
  assert.strictEqual(C.cleanName('1234'), '');
  assert.strictEqual(C.cleanGuest('  Grandma   Rose '), 'Grandma Rose');
  assert.strictEqual(C.cleanGuest('Great-aunt Bea (89!)'), 'Great-aunt Bea 89');
  assert.strictEqual(C.cleanGuest('O’Neil Jr.'), 'O’Neil Jr.');
  assert.strictEqual(Array.from(C.cleanGuest('x'.repeat(80))).length, C.LIMITS.guest);
  assert.strictEqual(C.cleanGuest('!!!'), '');
  for (const bad of [`rose${AT}example.com`, `rose${FW_AT}example.com`, 'see https://evil.example', 'www.evil.example', `call ${PHONE}`, 'a <b> c']) {
    assert.ok(C.refuse(bad), bad);
    throwsWith(() => C.field(bad, 50, 'X'), 400, /^X: No /);
    throwsWith(() => C.cleanGuest(bad), 400);
    throwsWith(() => C.cleanGrp(bad), 400);
    throwsWith(() => C.cleanPlan({ title: bad }), 400);
    throwsWith(() => C.cleanTable({ name: bad, shape: 'round', seats: 4 }), 400);
    assert.strictEqual(C.cleanName(bad), '');
  }
  assert.strictEqual(C.esc('<a href="x">&\'</a>'), '&lt;a href=&quot;x&quot;&gt;&amp;&#39;&lt;/a&gt;');
  assert.strictEqual(C.norm('  Zoë  O’Neil '), 'zoe o neil');
  assert.deepStrictEqual([C.initials('Grandma Rose'), C.initials('Tess'), C.initials('Great-aunt Bea')], ['GR', 'TE', 'GB']);
  assert.deepStrictEqual([C.short('Tess', 7), C.short('Great-aunt Bea', 9)], ['Tess', 'Great-au…']);
  assert.deepStrictEqual([C.listOf([]), C.listOf(['a']), C.listOf(['a', 'b']), C.listOf(['a', 'b', 'c']), C.listOf(['a', 'b', 'c', 'd'], 3)], ['', 'a', 'a and b', 'a, b and c', 'a, b and 2 more']);
  assert.deepStrictEqual([C.plural(1, 'wish', 'wishes'), C.plural(2, 'wish', 'wishes'), C.plural(0, 'seat')], ['1 wish', '2 wishes', '0 seats']);
});

test('ids and the guests’ link: the key rides after the #, and only a whole, well-formed link is read', () => {
  const rand = (n) => n - 1;
  assert.strictEqual(C.newId(rand, 8, 'g'), 'g99999999');
  assert.ok(C.isGid('g0000000a') && C.isTid('t0000000a') && C.isRid('r0000000a') && C.isPlanId('A'.repeat(16)) && C.isKey('k'.repeat(22)));
  for (const bad of ['', 'g123', 'G00000000', 'g0000000A', '__proto__', null, 7, {}]) assert.ok(!C.isGid(bad) && !C.isTid(bad) && !C.isRid(bad) && !C.isPlanId(bad) && !C.isKey(bad), String(bad));
  const link = C.seeLink('https://x.test/seated/', 'A'.repeat(16), 'k'.repeat(22));
  assert.strictEqual(link, `https://x.test/seated/#see=${'A'.repeat(16)}.${'k'.repeat(22)}`);
  assert.deepStrictEqual(C.parseSee(new URL(link).hash), { id: 'A'.repeat(16), k: 'k'.repeat(22) });
  for (const bad of ['#see=short.key', `#see=${'A'.repeat(16)}`, `#see=${'A'.repeat(16)}.${'k'.repeat(21)}`, `#see=${'A'.repeat(16)}.${'k'.repeat(22)}&x=1`, '#try', '']) assert.strictEqual(C.parseSee(bad), null, bad);
});

test('which seat is next to which: round the table; down each side of a long one and straight across; and the ends of a table that has them', () => {
  const sorted = (g) => ({ next: g.next.map((a) => a.slice().sort((x, y) => x - y)), across: g.across.map((a) => a.slice().sort((x, y) => x - y)) });
  assert.deepStrictEqual(sorted(C.geom('round', 4)), { next: [[1, 3], [0, 2], [1, 3], [0, 2]], across: [[], [], [], []] });
  assert.deepStrictEqual(sorted(C.geom('round', 2)).next, [[1], [0]]);
  // long, 5: left 0 1 2, right 3 4
  assert.deepStrictEqual(sorted(C.geom('long', 5)), { next: [[1], [0, 2], [1], [4], [3]], across: [[3], [4], [], [0], [1]] });
  // heads, 6: 0 top; left 1 2; right 3 4; 5 bottom
  assert.deepStrictEqual(sorted(C.geom('heads', 6)), { next: [[1, 3], [0, 2], [1, 5], [0, 4], [3, 5], [2, 4]], across: [[], [3], [4], [1], [2], []] });
  // heads, 5: left 1 2, right 3
  assert.deepStrictEqual(sorted(C.geom('heads', 5)).next, [[1, 3], [0, 2], [1, 4], [0, 4], [2, 3]]);
  // Every link runs both ways, nobody sits beside themselves, and every seat is drawn inside its box.
  for (const [k, , min, max] of C.SHAPES) for (let n = min; n <= max; n++) {
    const g = C.geom(k, n), L = C.layout(k, n);
    assert.deepStrictEqual([g.next.length, g.across.length, L.seats.length], [n, n, n], `${k} ${n}`);
    g.next.forEach((a, i) => a.forEach((j) => { assert.notStrictEqual(i, j); assert.ok(g.next[j].includes(i)); assert.ok(!g.across[i].includes(j), 'beside and across are different things'); }));
    g.across.forEach((a, i) => a.forEach((j) => assert.ok(g.across[j].includes(i))));
    if (n > 1) g.next.forEach((a, i) => assert.ok(a.length + g.across[i].length >= 1, `${k} ${n} seat ${i} has a neighbour`));
    const spots = new Set();
    L.seats.forEach((p) => { assert.ok(p.x - 27 >= 0 && p.x + 27 <= L.w && p.y - 27 >= 0 && p.y + 27 <= L.h, `${k} ${n} seat off the drawing`); assert.ok(['start', 'middle', 'end'].includes(p.anchor) && p.max >= 7); spots.add(`${p.x},${p.y}`); });
    assert.strictEqual(spots.size, n, 'no two seats in one place');
    // Seats never overlap: centres at least two radii apart.
    L.seats.forEach((p, i) => L.seats.forEach((q, j) => { if (i < j) assert.ok(Math.hypot(p.x - q.x, p.y - q.y) >= 44, `${k} ${n}: seats ${i} and ${j} overlap`); }));
  }
});

test('a plan’s details and a table: a name is needed for the dinner; a shape and a number of seats that shape allows; refused with a reason', () => {
  assert.deepStrictEqual(C.cleanPlan({ title: ' Christmas  dinner ', when: 'Friday the 25th' }), { title: 'Christmas dinner', when: 'Friday the 25th' });
  throwsWith(() => C.cleanPlan({}), 400, /Give the dinner a name/);
  assert.deepStrictEqual(C.cleanTable({ name: ' Kids ', shape: 'round', seats: 4 }), { name: 'Kids', shape: 'round', seats: 4 });
  for (const bad of [{ shape: 'oval', seats: 4 }, { shape: '__proto__', seats: 4 }, {}]) throwsWith(() => C.cleanTable(bad), 400, /shape/);
  for (const bad of [{ shape: 'round', seats: 13 }, { shape: 'round', seats: 1 }, { shape: 'heads', seats: 3 }, { shape: 'long', seats: 17 }, { shape: 'long', seats: 4.5 }, { shape: 'long', seats: '8' }]) throwsWith(() => C.cleanTable(bad), 400, /seats \d+ to \d+/);
  let d = act(blank(), { t: 'details', title: 'Lunch', when: 'Sunday' });
  assert.deepStrictEqual([d.title, d.when], ['Lunch', 'Sunday']);
  for (let i = 0; i < C.LIMITS.tables; i++) d = act(d, { t: 'addtable', shape: 'round', seats: 6 });
  throwsWith(() => act(d, { t: 'addtable', shape: 'round', seats: 6 }), 409, /12 tables/);
  assert.deepStrictEqual(C.state(d).tables.map((t) => t.name).slice(0, 3), ['Table 1', 'Table 2', 'Table 3'], 'a table with no name is numbered, in the order they were added');
  throwsWith(() => act(d, { t: 'dance' }), 400, /does not know/);
  for (const a of [null, 7, 'seat', []]) throwsWith(() => C.act(d, a, ctx()), 400);
});

test('a pasted guest list: a household or a person to a line; "&", "+" and "and" seat two together; a name twice or a line that cannot be read is reported, never dropped quietly', () => {
  const p = C.parseGuests(LIST);
  assert.deepStrictEqual(p.guests, [{ name: 'Ada', grp: 'The Okafors' }, { name: 'Chidi', grp: 'The Okafors' }, { name: 'Zora', grp: 'The Okafors' }, { name: 'Grandma Rose' }, { name: 'Rob' }, { name: 'Priya' }, { name: 'Uncle Jim' }, { name: 'Tess' }]);
  assert.deepStrictEqual(p.pairs, [['Ada', 'Chidi'], ['Rob', 'Priya']]);
  assert.deepStrictEqual(p.errors, []);
  assert.deepStrictEqual(C.parseGuests('Uncle Jim and Aunt Mel; Andy\r\n\r\nSandy\tMandy').guests.map((g) => g.name), ['Uncle Jim', 'Aunt Mel', 'Andy', 'Sandy', 'Mandy'], '"and" inside a name is not a join');
  assert.deepStrictEqual(C.parseGuests('Solo: Bea').guests, [{ name: 'Bea' }], 'a household of one is just a guest');
  const bad = C.parseGuests(`Ada\nada\nBob, bob\n${'rose' + AT + 'example.com'}\n123\nFam:\nOK`);
  assert.deepStrictEqual(bad.guests.map((g) => g.name), ['Ada', 'OK']);
  assert.deepStrictEqual(bad.errors.map((e) => e.line), [2, 3, 4, 5, 6]);
  assert.match(bad.errors[0].why, /twice/); assert.match(bad.errors[2].why, /No email/); assert.match(bad.errors[4].why, /No names/);
  assert.deepStrictEqual(C.parseGuests('').guests, []);
});

test('guests: added in one go or not at all, told apart by name, households kept; renamed; taken off the list with their wishes; the caps hold', () => {
  let d = plan();
  assert.strictEqual(C.guestIds(d).length, 8);
  assert.deepStrictEqual(C.guestIds(d).map((id) => d.guests[id].name), ['Ada', 'Chidi', 'Grandma Rose', 'Priya', 'Rob', 'Tess', 'Uncle Jim', 'Zora'], 'in name order');
  assert.deepStrictEqual(Object.keys(d.guests[gidOf(d, 'Ada')]).sort(), ['grp', 'name', 'ts']);
  assert.deepStrictEqual(Object.keys(d.guests[gidOf(d, 'Tess')]).sort(), ['name', 'ts']);
  assert.strictEqual(C.ruleIds(d).length, 2, 'the two pairs are wishes');
  throwsWith(() => act(d, { t: 'addguests', guests: [{ name: 'Bea' }, { name: 'tess' }] }), 409, /tess is already on the list/);
  throwsWith(() => act(d, { t: 'addguests', guests: [{ name: 'Bea' }, { name: 'BEA' }] }), 409);
  throwsWith(() => act(d, { t: 'addguests', guests: [{ name: 'Bea' }, { name: '!!' }] }), 400, /at least one letter/);
  throwsWith(() => act(d, { t: 'addguests', guests: [] }), 400);
  throwsWith(() => act(d, { t: 'addguests', guests: [{ name: 'Bea' }], pairs: [['Bea', 'Tess']] }), 400, /two of the people being added/);
  throwsWith(() => act(d, { t: 'addguests', guests: Array.from({ length: 81 }, (_, i) => ({ name: `G ${'abcdefghij'[i % 10]}${i}` })) }), 400, /80 guests at a time/);
  d = act(d, { t: 'addguests', guests: ['Bea', { name: 'constructor' }, { name: 'hasOwnProperty', grp: '__proto__' }] });
  assert.strictEqual(C.guestIds(d).length, 11, 'names that look like object keys are just names');
  assert.deepStrictEqual({}.polluted, undefined);
  d = act(d, { t: 'editguest', gid: gidOf(d, 'Bea'), name: 'Great-aunt Bea', grp: 'The Lees' });
  assert.deepStrictEqual([d.guests[gidOf(d, 'Great-aunt Bea')].grp], ['The Lees']);
  d = act(d, { t: 'editguest', gid: gidOf(d, 'Great-aunt Bea'), name: 'Great-aunt Bea', grp: '' });
  assert.ok(!('grp' in d.guests[gidOf(d, 'Great-aunt Bea')]));
  throwsWith(() => act(d, { t: 'editguest', gid: gidOf(d, 'Tess'), name: 'rob' }), 409);
  throwsWith(() => act(d, { t: 'editguest', gid: 'g00000000', name: 'x' }), 404);
  throwsWith(() => act(d, { t: 'editguest', gid: '__proto__', name: 'x' }), 404);
  const rob = gidOf(d, 'Rob');
  d = act(d, { t: 'delguest', gid: rob });
  assert.ok(!(rob in d.guests));
  assert.strictEqual(C.ruleIds(d).length, 1, 'Rob’s wish went with him');
  assert.ok(!Object.values(d.rules).some((r) => r.a === rob || r.b === rob));
  let full = blank();
  full = act(full, { t: 'addguests', guests: Array.from({ length: 80 }, (_, i) => ({ name: `Guest ${String.fromCharCode(97 + (i % 26))}${String.fromCharCode(97 + Math.floor(i / 26))}` })) });
  full = act(full, { t: 'addguests', guests: Array.from({ length: 70 }, (_, i) => ({ name: `Other ${String.fromCharCode(97 + (i % 26))}${String.fromCharCode(97 + Math.floor(i / 26))}` })) });
  throwsWith(() => act(full, { t: 'addguests', guests: [{ name: 'One more' }] }), 409, /150 guests/);
});

test('a seat: taken, swapped with whoever is in it, taken away; a locked guest is not bumped; a table made smaller or removed stands its guests up', () => {
  let d = plan();
  d = sit(d, 'Grandma Rose', 0, 0);
  d = sit(d, 'Tess', 0, 1);
  assert.deepStrictEqual(C.state(d).tables[0].seats.slice(0, 2), [gidOf(d, 'Grandma Rose'), gidOf(d, 'Tess')]);
  // Rob has no seat and takes Tess's: Tess has none now.
  d = sit(d, 'Rob', 0, 1);
  assert.strictEqual(C.state(d).where[gidOf(d, 'Tess')], null);
  // Tess to seat 2, then swaps with Rob.
  d = sit(d, 'Tess', 0, 2);
  d = sit(d, 'Tess', 0, 1);
  assert.deepStrictEqual([C.state(d).where[gidOf(d, 'Tess')].seat, C.state(d).where[gidOf(d, 'Rob')].seat], [1, 2]);
  assert.deepStrictEqual(C.act(d, { t: 'seat', gid: gidOf(d, 'Tess'), tid: tidAt(d, 0), seat: 1 }, ctx()), { set: {}, del: [] }, 'already there');
  // A lock: only once seated; nobody is put in a locked guest's seat.
  throwsWith(() => act(d, { t: 'lock', gid: gidOf(d, 'Zora'), on: 1 }), 409, /Give Zora a seat first/);
  d = act(d, { t: 'lock', gid: gidOf(d, 'Grandma Rose'), on: 1 });
  throwsWith(() => sit(d, 'Rob', 0, 0), 409, /Grandma Rose is locked in that seat/);
  d = sit(d, 'Grandma Rose', 1, 0);
  assert.strictEqual(d.guests[gidOf(d, 'Grandma Rose')].lock, 1, 'moved by hand, she is still locked - in her new seat');
  d = act(d, { t: 'unseat', gid: gidOf(d, 'Grandma Rose') });
  assert.deepStrictEqual(Object.keys(d.guests[gidOf(d, 'Grandma Rose')]).sort(), ['name', 'ts'], 'no seat, no lock');
  for (const [seat, tid] of [[8, tidAt(d, 0)], [-1, tidAt(d, 0)], [1.5, tidAt(d, 0)], ['1', tidAt(d, 0)]]) throwsWith(() => act(d, { t: 'seat', gid: gidOf(d, 'Rob'), tid, seat }), 400, /no such seat/);
  throwsWith(() => act(d, { t: 'seat', gid: gidOf(d, 'Rob'), tid: 't00000000', seat: 0 }), 404);
  throwsWith(() => act(d, { t: 'seat', gid: 'g00000000', tid: tidAt(d, 0), seat: 0 }), 404);
  // A smaller table: seat 2 goes, Rob stands; Tess in seat 1 stays.
  d = act(d, { t: 'edittable', tid: tidAt(d, 0), name: 'Big', shape: 'long', seats: 2 });
  assert.strictEqual(C.state(d).where[gidOf(d, 'Rob')], null);
  assert.strictEqual(C.state(d).where[gidOf(d, 'Tess')].seat, 1);
  assert.strictEqual(tidAt(d, 0), C.tableIds(d)[0], 'it keeps its place in the order');
  d = act(d, { t: 'deltable', tid: tidAt(d, 0) });
  assert.strictEqual(C.tableIds(d).length, 1);
  assert.strictEqual(C.state(d).tot.seated, 0);
  // A stored seat that no longer makes sense is simply no seat.
  const odd = plan(); odd.guests[gidOf(odd, 'Rob')].tid = 't99999999'; odd.guests[gidOf(odd, 'Rob')].seat = 0;
  odd.guests[gidOf(odd, 'Tess')].tid = tidAt(odd, 0); odd.guests[gidOf(odd, 'Tess')].seat = 99;
  odd.guests[gidOf(odd, 'Ada')].tid = tidAt(odd, 0); odd.guests[gidOf(odd, 'Ada')].seat = 3;
  odd.guests[gidOf(odd, 'Chidi')].tid = tidAt(odd, 0); odd.guests[gidOf(odd, 'Chidi')].seat = 3;
  assert.deepStrictEqual([C.state(odd).tot.seated, C.state(odd).tables[0].seats[3]], [1, gidOf(odd, 'Ada')], 'two in one seat: one has it');
});

test('wishes: together is side by side or straight across, apart is anything but; each is met, broken (and why) or waiting for a seat; one wish a pair', () => {
  let d = plan();
  const [ada, chidi, rob, priya, jim, tess] = ['Ada', 'Chidi', 'Rob', 'Priya', 'Uncle Jim', 'Tess'].map((n) => gidOf(d, n));
  d = act(d, { t: 'addrule', w: 'apart', a: rob, b: jim });
  throwsWith(() => act(d, { t: 'addrule', w: 'with', a: jim, b: rob }), 409, /already a wish for those two/);
  throwsWith(() => act(d, { t: 'addrule', w: 'with', a: rob, b: rob }), 400, /two different people/);
  throwsWith(() => act(d, { t: 'addrule', w: 'near', a: rob, b: tess }), 400, /Together, or apart/);
  throwsWith(() => act(d, { t: 'addrule', w: 'with', a: rob, b: 'g00000000' }), 404);
  let s = C.state(d);
  assert.deepStrictEqual([s.tot.wishes, s.tot.wait, s.tot.met, s.tot.broken, s.done], [3, 3, 0, 0, false]);
  assert.match(s.rules.find((r) => r.a === ada).why, /Ada and Chidi have no seat yet/);
  // heads of 8: 0 top; left 1 2 3; right 4 5 6; 7 bottom.
  d = sit(d, 'Ada', 0, 1); d = sit(d, 'Chidi', 0, 4);     // straight across: together
  d = sit(d, 'Rob', 0, 2); d = sit(d, 'Priya', 0, 6);     // same table, far apart: broken
  d = sit(d, 'Uncle Jim', 0, 3);                          // beside Rob: broken
  s = C.state(d);
  assert.deepStrictEqual(s.rules.map((r) => r.s), ['met', 'broken', 'broken']);
  assert.deepStrictEqual(s.issues.map((i) => i.text), ['Rob and Priya should be together - they are at the same table, but not side by side.', 'Rob and Uncle Jim should be apart - they are right beside each other.']);
  assert.deepStrictEqual(Object.keys(s.bad).sort(), [jim, priya, rob].sort(), 'whoever is in a broken wish is marked');
  assert.strictEqual(s.done, false);
  d = sit(d, 'Priya', 1, 0);
  assert.match(C.state(d).issues[0].text, /they are at different tables/);
  d = sit(d, 'Priya', 0, 5);                              // across from Rob
  d = sit(d, 'Uncle Jim', 0, 7);                          // the bottom end: beside 3 and 6, not Rob
  s = C.state(d);
  assert.deepStrictEqual([s.tot.met, s.tot.broken, s.issues.length], [3, 0, 0]);
  assert.strictEqual(s.done, false, 'three people still have no seat');
  d = sit(d, 'Tess', 0, 3); d = sit(d, 'Zora', 1, 0); d = sit(d, 'Grandma Rose', 0, 0);
  assert.strictEqual(C.state(d).done, true);
  const rid = C.ruleIds(d)[0];
  d = act(d, { t: 'delrule', rid });
  assert.strictEqual(C.ruleIds(d).length, 2);
  throwsWith(() => act(d, { t: 'delrule', rid }), 404);
  throwsWith(() => act(d, { t: 'delrule', rid: '__proto__' }), 404);
  let many = act(blank(), { t: 'addguests', guests: Array.from({ length: 30 }, (_, i) => ({ name: `Guest ${String.fromCharCode(97 + (i % 26))}${i > 25 ? 'x' : ''}` })) });
  const ids = C.guestIds(many);
  let n = 0;
  for (let i = 0; i < ids.length && n < C.LIMITS.rules; i++) for (let j = i + 1; j < ids.length && n < C.LIMITS.rules; j++) { many = act(many, { t: 'addrule', w: 'apart', a: ids[i], b: ids[j] }); n++; }
  throwsWith(() => act(many, { t: 'addrule', w: 'with', a: ids[28], b: ids[29] }), 409, /80 wishes/);
});

test('households: kept at one table where they can be - a note, never a broken wish; whoever is locked was put there on purpose and does not count; not enough seats is said first', () => {
  let d = plan();
  d = sit(d, 'Ada', 0, 1); d = sit(d, 'Chidi', 0, 4); d = sit(d, 'Zora', 1, 0);
  let s = C.state(d);
  assert.deepStrictEqual(s.groups.map((g) => [g.grp, g.gids.length, g.tables, g.split]), [['The Okafors', 3, 2, true]]);
  assert.deepStrictEqual(s.notes, ['The Okafors are split across 2 tables.']);
  assert.deepStrictEqual(s.issues, [], 'a split household is not a broken wish');
  d = act(d, { t: 'lock', gid: gidOf(d, 'Zora'), on: 1 });
  s = C.state(d);
  assert.deepStrictEqual([s.notes, s.groups[0].split, s.tot.locked], [[], false, 1], 'Zora was locked at the other table on purpose');
  let tight = act(blank(), { t: 'addtable', shape: 'round', seats: 2 });
  tight = act(tight, { t: 'addguests', guests: ['A', 'B', 'Cy'].map((x) => ({ name: `${x} person` })) });
  assert.strictEqual(C.state(tight).issues[0].text, '3 guests and 2 seats - add 1 more seat.');
  tight = act(tight, { t: 'arrange' });
  assert.deepStrictEqual([C.state(tight).tot.seated, C.state(tight).unseated.length, C.state(tight).done], [2, 1, false]);
});

test('"Seat everyone": every wish it can keep is kept, whoever is locked stays exactly put, nobody shares a seat, households sit together, tables fill evenly - and the same seed gives the same chart', () => {
  let d = plan();
  d = act(d, { t: 'addrule', w: 'apart', a: gidOf(d, 'Rob'), b: gidOf(d, 'Uncle Jim') });
  d = sit(d, 'Grandma Rose', 0, 0);
  d = act(d, { t: 'lock', gid: gidOf(d, 'Grandma Rose'), on: 1 });
  for (const seed of [1, 2, 3, 42, 2026, 99999]) {
    const e = act(d, { t: 'arrange' }, { seed });
    const s = C.state(e);
    assert.deepStrictEqual([s.tot.seated, s.tot.broken, s.tot.wait, s.done], [8, 0, 0, true], `seed ${seed}`);
    assert.deepStrictEqual(s.where[gidOf(e, 'Grandma Rose')], { tid: tidAt(e, 0), seat: 0 }, 'locked: not moved');
    assert.deepStrictEqual(s.notes, [], `seed ${seed}: the Okafors at one table`);
    const all = s.tables.flatMap((t) => t.seats.filter(Boolean));
    assert.strictEqual(new Set(all).size, 8, 'nobody twice');
    assert.deepStrictEqual(C.act(d, { t: 'arrange' }, ctx({ seed })), C.act(d, { t: 'arrange' }, ctx({ seed })), 'the same seed, the same chart');
  }
  // Wishes that cannot all be kept: three people who must each sit beside
  // the other two at a long table of two a side. It keeps what it can and
  // says what it could not.
  let hard = act(blank(), { t: 'addtable', shape: 'long', seats: 4 });
  hard = act(hard, { t: 'addguests', guests: ['Ann', 'Ben', 'Cal', 'Dee'].map((name) => ({ name })) });
  const [a, b, c, e4] = ['Ann', 'Ben', 'Cal', 'Dee'].map((n) => gidOf(hard, n));
  for (const [x, y] of [[a, b], [a, c], [a, e4]]) hard = act(hard, { t: 'addrule', w: 'apart', a: x, b: y });
  hard = act(hard, { t: 'arrange' });
  let s = C.state(hard);
  assert.deepStrictEqual([s.tot.seated, s.tot.broken, s.tot.met], [4, 2, 1], 'Ann sits beside one and across from another whatever happens: the third wish is kept');
  assert.strictEqual(s.done, false);
  // Twenty guests, three rounds of eight, nothing to keep: 7, 7 and 6.
  let even = blank();
  for (let i = 0; i < 3; i++) even = act(even, { t: 'addtable', shape: 'round', seats: 8 });
  even = act(even, { t: 'addguests', guests: Array.from({ length: 20 }, (_, i) => ({ name: `Guest ${String.fromCharCode(97 + i)}`, grp: i < 6 ? 'Smiths' : i < 10 ? 'Lees' : '' })) });
  even = act(even, { t: 'arrange' });
  s = C.state(even);
  assert.deepStrictEqual(s.tables.map((t) => t.taken).sort(), [6, 7, 7]);
  assert.deepStrictEqual(s.notes, [], 'both households at one table each');
  // Nobody is left with an empty chair on both sides.
  for (const t of s.tables) { const g = C.geom(t.shape, t.n); t.seats.forEach((gid, i) => { if (gid) assert.ok(g.next[i].some((j) => t.seats[j]), 'someone stranded'); }); }
  // Clearing stands up everyone but the locked.
  const cleared = act(act(d, { t: 'arrange' }), { t: 'clear' });
  assert.deepStrictEqual([C.state(cleared).tot.seated, C.state(cleared).tot.locked], [1, 1]);
  throwsWith(() => act(blank(), { t: 'arrange' }), 409, /Add a table first/);
  throwsWith(() => act(act(blank(), { t: 'addtable', shape: 'round', seats: 4 }), { t: 'arrange' }), 409, /Add your guests first/);
  // The biggest plan there can be is still quick.
  let big = blank();
  for (let i = 0; i < 12; i++) big = act(big, { t: 'addtable', shape: i % 2 ? 'round' : 'long', seats: i % 2 ? 12 : 14 });
  for (let k = 0; k < 2; k++) big = act(big, { t: 'addguests', guests: Array.from({ length: 75 }, (_, i) => ({ name: `P${'abcdefghijklmnopqrstuvwxyz'[i % 26]}${'abc'[Math.floor(i / 26)]} ${k ? 'east' : 'west'}`, grp: `House ${'abcdefghijklmnopqrst'[i % 20]}${k}` })) });
  const t0 = Date.now();
  big = act(big, { t: 'arrange' });
  assert.ok(Date.now() - t0 < 4000, `arranging 150 took ${Date.now() - t0}ms`);
  assert.strictEqual(C.state(big).tot.seated, 150);
});

test('find your seat: the table, who is beside you and who is across - and the whole chart in words', () => {
  let d = plan();
  d = sit(d, 'Grandma Rose', 0, 0); d = sit(d, 'Ada', 0, 1); d = sit(d, 'Chidi', 0, 4); d = sit(d, 'Rob', 0, 2); d = sit(d, 'Zora', 1, 0);
  assert.deepStrictEqual(C.around(d, gidOf(d, 'Ada')), { tid: tidAt(d, 0), table: 'Big', seat: 1, beside: ['Grandma Rose', 'Rob'], across: ['Chidi'], head: false });
  assert.strictEqual(C.aroundText(d, gidOf(d, 'Ada')), 'Big, next to Grandma Rose and Rob, across from Chidi.');
  assert.strictEqual(C.aroundText(d, gidOf(d, 'Grandma Rose')), 'Big, at the head, next to Ada and Chidi.');
  assert.strictEqual(C.aroundText(d, gidOf(d, 'Zora')), 'Table 2.');
  assert.strictEqual(C.aroundText(d, gidOf(d, 'Tess')), 'Tess has no seat yet.');
  assert.strictEqual(C.around(d, gidOf(d, 'Tess')), null);
  assert.strictEqual(C.chartText({ ...d, when: 'Friday' }), 'Dinner - Friday\n\nBig (4 seats taken of 8)\nGrandma Rose, Ada, Rob, Chidi\n\nTable 2 (1 seat taken of 4)\nZora\n\nNo seat yet: Priya, Tess, Uncle Jim');
});

test('what each side is shown: a guest with the link gets who sits where and nothing else - no wish, no household, no lock, no link key; the host never gets a key hash or an account tag', () => {
  let d = plan();
  d = act(d, { t: 'addrule', w: 'apart', a: gidOf(d, 'Rob'), b: gidOf(d, 'Uncle Jim') });
  d = act(d, { t: 'arrange' });
  d = act(d, { t: 'lock', gid: gidOf(d, 'Rob'), on: 1 });
  d.host.owner = 'OWNERTAG';
  const h = C.view(d, 'host'), g = C.view(d, 'guest');
  assert.deepStrictEqual(Object.keys(h).sort(), ['guests', 'host', 'id', 'role', 'rules', 'share', 't', 'tables', 'title', 'when']);
  assert.deepStrictEqual(h.host, { name: 'Ada' });
  assert.ok(!JSON.stringify(h).includes('OWNERTAG') && !JSON.stringify(h).includes('keyHash'));
  assert.deepStrictEqual(Object.keys(g).sort(), ['guests', 'host', 'id', 'role', 't', 'tables', 'title', 'when']);
  for (const gu of Object.values(g.guests)) assert.deepStrictEqual(Object.keys(gu).sort(), ['name', 'seat', 'tid']);
  const txt = JSON.stringify(g);
  for (const secret of ['apart', 'rules', 'Okafors', 'grp', 'lock', d.share, 'keyHash', 'OWNERTAG']) assert.ok(!txt.includes(secret), `a guest is sent ${secret}`);
  // The same chart either way, and the page's sums run on both.
  assert.deepStrictEqual(C.state(g).tables.map((t) => t.seats), C.state(h).tables.map((t) => t.seats));
  assert.deepStrictEqual([C.state(g).tot.wishes, C.state(g).groups.length, C.state(g).tot.locked], [0, 0, 0]);
  assert.strictEqual(C.state(h).tot.wishes, 3);
  assert.strictEqual(C.aroundText(g, gidOf(d, 'Rob')), C.aroundText(d, gidOf(d, 'Rob')));
  // The link can be replaced.
  const d2 = act(d, { t: 'relink' });
  assert.ok(C.isKey(d2.share) && d2.share !== d.share);
  throwsWith(() => C.act(d, { t: 'relink' }, { keys: ['short'] }), 500);
});

test('a plan is kept 120 days after its last change; a change is a patch of keys, never the whole plan', () => {
  const d = blank();
  assert.strictEqual(C.expired(d, NOW + 119 * DAY), false);
  assert.strictEqual(C.expired(d, NOW + 121 * DAY), true);
  assert.strictEqual(C.expired({}, NOW), true);
  const p = plan();
  const c = C.act(p, { t: 'seat', gid: gidOf(p, 'Rob'), tid: tidAt(p, 0), seat: 2 }, ctx());
  assert.deepStrictEqual(Object.keys(c.set).sort(), [`guests.${gidOf(p, 'Rob')}.seat`, `guests.${gidOf(p, 'Rob')}.tid`]);
  assert.deepStrictEqual(c.del, []);
  const before = JSON.stringify(p);
  C.patch(p, c);
  assert.strictEqual(JSON.stringify(p), before, 'patch copies, it does not change what it was given');
});

test('no clock and no dice in the rules: "now", every id, every link key and the seed are handed in', () => {
  const core = read('public/seated-core.js');
  assert.ok(!/Date\.now|new Date\(\)|Math\.random|crypto/.test(core.replace(/\/\*[\s\S]*?\*\//g, '')), 'the rules read a clock or roll dice');
  const demo = read('public/demo.js');
  assert.ok(!/Date\.now|new Date\(\)|Math\.random/.test(demo));
  const r1 = C.rng(5), r2 = C.rng(5), r3 = C.rng(6);
  const a = [r1(), r1(), r1()], b = [r2(), r2(), r2()], c = [r3(), r3(), r3()];
  assert.deepStrictEqual(a, b); assert.notDeepStrictEqual(a, c);
  for (const x of a) assert.ok(x >= 0 && x < 1);
});

test('the made-up dinner: built by the same rules, every text clean; thirteen people, Grandma Rose and the kids locked, three wishes broken - and one tap of "Seat everyone" meets all five', () => {
  const d = D.build();
  let s = C.state(d);
  assert.deepStrictEqual([s.tot.guests, s.tot.seated, s.tot.seats, s.tot.wishes, s.tot.met, s.tot.broken, s.tot.locked, s.done], [13, 13, 14, 5, 2, 3, 4, false]);
  assert.deepStrictEqual(s.notes, []);
  assert.deepStrictEqual(s.tables.map((t) => [t.name, t.shape, t.n, t.taken]), [['The big table', 'heads', 10, 10], ['Kids’ table', 'round', 4, 3]]);
  assert.deepStrictEqual(D.build(), d, 'the same every time');
  for (const id of C.guestIds(d)) assert.strictEqual(C.cleanGuest(d.guests[id].name), d.guests[id].name);
  const e = C.patch(d, C.act(d, { t: 'arrange' }, { now: 1, seed: D.SEED }));
  s = C.state(e);
  assert.deepStrictEqual([s.tot.met, s.tot.broken, s.done], [5, 0, true]);
  assert.strictEqual(C.around(e, gidOf(e, 'Grandma Rose')).head, true);
  assert.deepStrictEqual(s.tables[1].seats.filter(Boolean).map((id) => e.guests[id].name).sort(), ['Kai', 'Milo', 'Zora'], 'no grown-up was sent to the kids’ table');
  const guest = C.view(e, 'guest');
  assert.ok(!JSON.stringify(guest).includes('rules'));
  assert.match(C.aroundText(guest, gidOf(e, 'Great-aunt Bea')), /Grandma Rose/);
});

test('what the phone keeps: its plans, the charts opened from a link, the last name used and the last copy - cleaned on the way in and out; storage that throws falls back to memory', () => {
  const mem = {};
  const ls = { getItem: (k) => (k in mem ? mem[k] : null), setItem: (k, v) => { mem[k] = String(v); }, removeItem: (k) => { delete mem[k]; } };
  const st = S.create(ls);
  assert.ok(st.persistent());
  st.putList([{ id: 'A'.repeat(16), title: '<b>Dinner</b>' }, { id: 'A'.repeat(16), title: 'twice' }, { id: 'bad', title: 'x' }, null]);
  assert.deepStrictEqual(st.getList(), [{ id: 'A'.repeat(16), title: 'Dinner' }]);
  st.putSee([{ id: 'B'.repeat(16), k: 'k'.repeat(22), title: 'Lunch', extra: 1 }, { id: 'C'.repeat(16), k: 'short', title: 'x' }]);
  assert.deepStrictEqual(st.getSee(), [{ id: 'B'.repeat(16), k: 'k'.repeat(22), title: 'Lunch' }]);
  st.putPrefs({ name: ' ada9 ', cur: 'nope', tab: 'wishes' });
  assert.deepStrictEqual(st.getPrefs(), { name: 'ada', cur: '', tab: 'wishes' });
  st.putPrefs({ tab: 'cards' });
  assert.strictEqual(st.getPrefs().tab, '');
  const g = C.view(plan(), 'guest');
  st.putLast(g, 5);
  assert.deepStrictEqual(st.getLast(), { g, at: 5 });
  st.putLast({ id: 'nope' }, 5);
  assert.deepStrictEqual(st.getLast().g.id, g.id, 'a bad copy does not replace a good one');
  st.clearLast(); assert.strictEqual(st.getLast(), null);
  mem[S.KEYS.list] = '{not json';
  assert.deepStrictEqual(st.getList(), []);
  const broken = S.create({ getItem() { throw new Error('no'); }, setItem() { throw new Error('no'); }, removeItem() { throw new Error('no'); } });
  assert.ok(!broken.persistent());
  broken.putPrefs({ name: 'Ada' });
  assert.strictEqual(broken.getPrefs().name, 'Ada');
  assert.deepStrictEqual(Object.values(S.KEYS).every((k) => /^seated-[a-z]+-v1$/.test(k)), true);
  assert.deepStrictEqual(S.TABS, ['chart', 'guests', 'wishes', 'more']);
});

test('every text colour holds 4.5:1 on its surface in both themes; the lab card’s two colours hold white text, stand 14+ in CIE Lab from every earlier card (20+ from the cards that demand it) and its emoji is on no other card - drop #79 on 2026-12-04; 44px targets; motion only when asked for; no gradients', () => {
  const css = read('public/app.css');
  const tokens = (block) => Object.fromEntries([...block.matchAll(/--([a-z0-9-]+):\s*(#[0-9a-f]{6})/gi)].map((m) => [m[1], m[2].toLowerCase()]));
  const light = tokens(css.slice(css.indexOf(':root {'), css.indexOf('@media (prefers-color-scheme: dark)')));
  const darkBlock = css.slice(css.indexOf(':root[data-theme="dark"]'));
  const dark = tokens(darkBlock.slice(0, darkBlock.indexOf('}')));
  assert.deepStrictEqual(tokens(css.slice(css.indexOf('@media (prefers-color-scheme: dark)'), css.indexOf(':root[data-theme="dark"]'))), dark, 'both dark blocks agree');
  assert.deepStrictEqual([light.bg, dark.bg, light.accent, dark.accent], ['#ffffff', '#000000', '#780444', '#ffb0d0']);
  for (const [name, t] of [['light', light], ['dark', dark]]) {
    const ok = (fg, bg, min) => assert.ok(ratio(t[fg], t[bg]) >= (min || 4.5), `${name} ${fg} on ${bg}: ${ratio(t[fg], t[bg]).toFixed(2)}`);
    for (const fg of ['text', 'muted', 'link']) for (const bg of ['bg', 'card2', 'sheet']) ok(fg, bg);
    ok('accent-ink', 'accent'); ok('link', 'accent-bg'); ok('text', 'accent-bg'); ok('accent', 'accent-bg'); ok('bg', 'text'); ok('accent', 'bg'); ok('accent', 'sheet');
    for (const k of ['good', 'warn', 'bad']) { ok(k, `${k}-bg`); ok(k, 'bg'); ok(k, 'sheet'); }
    // A seat's outline and a broken wish's ring are shapes, not text: 3:1.
    ok('line2', 'bg', 1.3); ok('bad', 'bg', 3); ok('accent', 'card2', 3);
  }
  const LAB = require('../../../lab');
  const lab = LAB.get('seated');
  assert.ok(lab, 'Seated is in lab.js');
  assert.deepStrictEqual([lab.dropped, lab.status, LAB.APPS.indexOf(lab) + 1], ['2026-12-04', 'testing', 79]);
  assert.deepStrictEqual([lab.color, lab.color2, light.brand, light.accent], ['#780444', '#b4600c', '#780444', '#780444']);
  assert.ok(ratio('#ffffff', lab.color) >= 4.5 && ratio('#ffffff', lab.color2) >= 4.5, 'the lab card colours hold white text');
  // 14+ from every card that existed when Seated dropped, and 20+ from
  // each card whose own test demands 20 of every other card. A later card
  // answers for its own distance.
  const STRICT = ['snug', 'ladle', 'spotted', 'reset', 'trek', 'stars', 'punch', 'arrivals', 'baste', 'doorbuster'];
  const mineAt = LAB.APPS.indexOf(lab);
  LAB.APPS.forEach((a, i) => {
    if (a.slug === 'seated') return;
    assert.notStrictEqual(a.emoji.replace(/️/g, ''), lab.emoji.replace(/️/g, ''), `${a.slug} has the same emoji`);
    if (i > mineAt) return;
    const min = STRICT.includes(a.slug) ? 20 : 14;
    for (const c of [a.color, a.color2]) for (const own of [lab.color, lab.color2]) assert.ok(labDist(own, c) >= min, `${own} is ${labDist(own, c).toFixed(1)} from ${a.slug}'s ${c}`);
  });
  // What the comment in lab.js says was measured.
  assert.strictEqual(labDist(lab.color, LAB.get('jars').color2).toFixed(1) === '14.1' || labDist(lab.color, LAB.get('jars').color).toFixed(1) === '14.1', true);
  assert.strictEqual(labDist(lab.color2, LAB.get('zoned').color2).toFixed(1) === '14.5' || labDist(lab.color2, LAB.get('zoned').color).toFixed(1) === '14.5', true);
  assert.deepStrictEqual([ratio('#ffffff', lab.color).toFixed(2), ratio('#ffffff', lab.color2).toFixed(2)], ['11.06', '4.55']);
  assert.strictEqual(lab.features.length, 4);
  assert.ok(read('public/icon.svg').includes(lab.color) && read('public/manifest.webmanifest').includes(lab.color));
  // Targets.
  assert.match(css, /\.btn \{[^}]*min-height: 48px/); assert.match(css, /\.btn\.small \{[^}]*min-height: 44px/);
  assert.match(css, /\.tabbar button \{[^}]*min-height: 48px/); assert.match(css, /\.input \{[^}]*min-height: 48px/);
  assert.match(css, /\.link-btn \{[^}]*min-height: 44px/); assert.match(css, /\.item \{[^}]*min-height: 56px/);
  assert.match(css, /\.seg button \{[^}]*min-height: 44px/); assert.match(css, /\.opts button \{[^}]*min-height: 48px/);
  assert.match(css, /\.gbtn \{[^}]*min-height: 44px/); assert.match(css, /\.pick button \{[^}]*min-height: 44px;[^}]*min-width: 44px/);
  assert.match(css, /body \{[^}]*overflow-x: hidden/);
  // A seat is drawn 44 across with a 54 target behind it.
  const js = read('public/app.js');
  assert.ok(js.includes('class="hit" cx="\' + p.x + \'" cy="\' + p.y + \'" r="27"') && js.includes('class="dot" cx="\' + p.x + \'" cy="\' + p.y + \'" r="22"'));
  // Motion: every animation and transition sits inside the no-preference block.
  const start = css.indexOf('@media (prefers-reduced-motion: no-preference)');
  const end = css.indexOf('@media print');
  assert.ok(start > 0 && end > start);
  const outside = css.slice(0, start) + css.slice(end);
  assert.ok(!/\b(animation|transition)\s*:/.test(outside) && !/@keyframes/.test(outside), 'motion outside the no-preference block');
  assert.ok(/animation: thump/.test(css.slice(start, end)));
  assert.ok(!/gradient\(/.test(css) && !/@import|url\(/.test(css), 'no gradients, nothing fetched');
  assert.ok(!/font-family:/.test(css), 'system fonts only');
  // Nothing left over from the scaffold this was built on.
  for (const f of ['public/app.css', 'public/app.js', 'public/index.html', 'public/seated-core.js', 'public/seated-store.js', 'public/demo.js', 'public/sw.js', 'public/manifest.webmanifest', 'server.js', 'lib/plans.js', 'lib/store.js', 'package.json']) assert.ok(!/handback|\bkit\b|keeper|receipt|stockroom|check(ed)? in\b|leaving/i.test(read(f)), `${f} still talks about a kit register`);
});

test('the page’s promises: no inline script, handler or style attribute anywhere; every script and style is this app’s own; the verify banner is wired; the worker keeps every file the page loads and never the API; nothing asks for location, camera or notifications', () => {
  const html = read('public/index.html');
  assert.ok(!/<script(?![^>]*\bsrc=)/i.test(html), 'an inline script');
  assert.ok(!/\son[a-z]+\s*=/i.test(html) && !/\sstyle\s*=/i.test(html) && !/<style/i.test(html));
  const srcs = [...html.matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]);
  assert.deepStrictEqual(srcs, ['seated-core.js', 'demo.js', 'seated-store.js', 'qr.js', 'passkey-client.js', 'verify-banner.js', 'app.js']);
  assert.ok(html.includes('<script src="verify-banner.js" data-mount="api/auth" defer></script>'));
  for (const m of html.matchAll(/(?:href|src)="([^"]+)"/g)) assert.ok(!/^(https?:)?\/\//.test(m[1]) && !m[1].startsWith('/'), `${m[1]} is not relative`);
  const js = read('public/app.js');
  assert.ok(!/style\s*=|\.style\.|setAttribute\('style|\son[a-z]+=|innerHTML\s*=\s*[^;]*<script/i.test(js), 'the page writes a style or a handler');
  assert.ok(!/geolocation|getUserMedia|Notification|navigator\.contacts|eval\(|new Function/.test(js));
  assert.match(js, /navigator\.serviceWorker\.register\('sw\.js', \{ scope: '\.\/' \}\)/);
  assert.match(js, /var BASE = new URL\('\.', document\.baseURI\)\.pathname;/);
  assert.ok(!/fetch\(['"]\//.test(js), 'a URL that is not relative to BASE');
  // The guests' key goes in a header and comes out of the address bar.
  assert.ok(js.includes("{ 'X-Seated-Link': link.k }") && js.includes("history.replaceState(null, '', BASE + '#see');"));
  assert.ok(!/api\/s\/[^'"]*\+[^;]*\.k\b/.test(js), 'the key is never put in a URL');
  const sw = read('public/sw.js');
  const shell = JSON.parse(/var SHELL = (\[[^\]]+\]);/.exec(sw)[1].replace(/'/g, '"'));
  for (const f of [...srcs, 'app.css', 'icon.svg', 'manifest.webmanifest']) assert.ok(shell.includes(f), `${f} is not kept for offline`);
  for (const f of shell.slice(1)) assert.ok(fs.existsSync(path.join(ROOT, 'public', f)), `${f} does not exist`);
  assert.ok(sw.includes("rel.indexOf('api/') === 0") && sw.includes("k.indexOf('seated-') === 0"));
  const man = JSON.parse(read('public/manifest.webmanifest'));
  assert.deepStrictEqual([man.start_url, man.scope, man.name], ['./', './', 'Seated']);
  // Every tab in the markup is one the store knows: four in the header, four in the pill.
  const tabs = [...html.matchAll(/data-act="tab" data-tab="([a-z]+)"/g)].map((m) => m[1]);
  assert.deepStrictEqual(tabs, [...S.TABS, ...S.TABS]);
  // Every data-act the page writes has a branch in the one click listener.
  const acts = new Set([...(html + js).matchAll(/data-act="([a-z]+)"/g)].map((m) => m[1]));
  assert.ok(acts.size >= 35, String(acts.size));
  for (const a of acts) assert.ok(js.includes(`a === '${a}'`), `nothing handles data-act="${a}"`);
  // Every action the page sends is one the door knows.
  const core = read('public/seated-core.js');
  const sent = new Set([...js.matchAll(/\{ t: (?:t \? )?'([a-z]+)'(?: : '([a-z]+)')?/g)].flatMap((m) => [m[1], m[2]].filter(Boolean)));
  assert.ok(sent.size >= 14, [...sent].join(' '));
  for (const t of sent) assert.ok(core.includes(`case '${t}':`), `no rule for ${t}`);
  // Every class the page writes for this app exists in the stylesheet.
  const css = read('public/app.css');
  for (const c of ['tbl', 'tbl-head', 'tbl-shape', 'seat', 'hit', 'dot', 'ini', 'no', 'nm', 'lk', 'lk-in', 'tables', 'tray', 'gbtn', 'pick', 'issues', 'notes', 'found', 'cards', 'pcard', 'fin', 'bow', 'figs', 'av', 'qrbox', 'addbar', 'empty', 'big', 'opts', 'ro', 's-met', 's-broken', 's-wait', 's-quiet']) assert.ok(new RegExp(`\\.${c}[ .{:,]`).test(css), `.${c} has no style`);
  // A seat can be worked from a keyboard: a button role, a tab stop, and Enter or Space.
  assert.ok(js.includes('role="button" tabindex="0" data-act="seat"') && js.includes("e.key === 'Enter' || e.key === ' '"));
  assert.strictEqual(typeof QR.svg, 'function');
});

test('the copy and the switches: no model is called and none is claimed; the page says what is kept, that guests never see a wish, and never asks for an address; SEATED_MEMORY is refused on Cloud Run', () => {
  const server = read('server.js');
  assert.ok(!/anthropic|messages\.create|LAB_AI_GUARD|requireBudget/i.test(server.replace(/\/\/.*$/gm, '')), 'Seated calls no model');
  const pkg = JSON.parse(read('package.json'));
  assert.deepStrictEqual(Object.keys(pkg.dependencies).sort(), ['@google-cloud/firestore', '@simplewebauthn/server', 'express']);
  assert.match(pkg.scripts.test, /REQUIRE_VERIFIED_FOR_FREE_AI=0/);
  assert.strictEqual(pkg.name, 'seated');
  const js = read('public/app.js');
  assert.ok(!/\bAI\b|Claude|smart|magic|optimal|perfect/i.test(js.replace(/\/\*[\s\S]*?\*\//, '')), 'the page claims no AI and no perfection');
  for (const line of ['it never asks for an email, a phone number or an address', 'never your wishes, the households or the locks', 'Moving someone needs a signal - changes are not saved up for later.', 'Nothing is sent to anyone - you send the link yourself.', 'This page shows who sits where and nothing else.', 'as few wishes as possible are broken', 'a preference, not a wish']) assert.ok(js.includes(line), `the page does not say: ${line}`);
  assert.ok(js.includes(' days deletes itself.') && C.LIMITS.keepDays === 120);
  assert.ok(!/name="(address|email|phone)"/.test(js.replace(/name="email" type="email"/, '')), 'only the account sheet has an email field');
  const r = spawnSync(process.execPath, ['-e', "require('./lib/store')"], { cwd: ROOT, env: { ...process.env, SEATED_MEMORY: '1', K_SERVICE: 'challenge' }, encoding: 'utf8' });
  assert.notStrictEqual(r.status, 0); assert.match(r.stderr, /refused on Cloud Run/);
  const md = read('CLAUDE.md');
  for (const word of ['everyday', 'No model', 'seated_k', 'plans/<id>', 'X-Seated-Link', 'Not built', 'Seat everyone', 'never a wish']) assert.ok(md.includes(word), `CLAUDE.md does not mention ${word}`);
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
  call.cookies = cookies;
  call.ip = ip;
  return call;
}
const mail = (who) => `${who}${AT}example.com`;
async function register(who, c) {
  c = c || client();
  const r = await c('POST', '/api/auth/register', { email: mail(who), password: 'a long enough password' });
  assert.strictEqual(r.status, 200, JSON.stringify(r.data));
  return c;
}
const PARSED = C.parseGuests(LIST);
const NEW = (over) => ({ name: 'Ada', title: 'Dinner', when: 'Friday', tables: [{ name: 'Big', shape: 'heads', seats: 8 }, { name: '', shape: 'round', seats: 4 }], guests: PARSED.guests, pairs: PARSED.pairs, ...(over || {}) });
async function start(over, host) {
  host = host || client();
  const r = await host('POST', '/api/plans', NEW(over));
  assert.strictEqual(r.status, 200, r.text);
  return { host, id: r.data.id, g: r.data.g };
}
const actOn = (pl, action) => pl.host('POST', `/api/p/${pl.id}/act`, { action });
const viewOf = async (pl) => (await pl.host('GET', `/api/p/${pl.id}`)).data.g;
const GONE = 'This seating plan isn’t here any more. It may have been deleted, or the link was replaced.';
/** A phone that opened the guests' link. */
function guest(pl, g) {
  const c = client(), h = { 'X-Seated-Link': (g || pl.g).share };
  return { c, get: (q) => c('GET', `/api/s/${pl.id}${q || ''}`, undefined, h) };
}

test('signed out: the page, its headers and the health check answer; nothing needs an account; an unknown API path is a 404 in JSON', async () => {
  const c = client();
  const page = await c('GET', '/');
  assert.strictEqual(page.status, 200); assert.ok(page.text.includes('<title>Seated'));
  assert.match(page.headers.get('content-security-policy'), /script-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors/);
  assert.strictEqual(page.headers.get('x-content-type-options'), 'nosniff'); assert.strictEqual(page.headers.get('referrer-policy'), 'no-referrer');
  assert.deepStrictEqual((await c('GET', '/api/health')).data, { ok: true, store: 'memory' });
  assert.deepStrictEqual((await c('GET', '/api/me')).data, { signedIn: false });
  for (const f of ['app.js', 'app.css', 'seated-core.js', 'seated-store.js', 'demo.js', 'qr.js', 'verify-banner.js', 'passkey-client.js', 'icon.svg', 'manifest.webmanifest']) assert.strictEqual((await c('GET', `/${f}`)).status, 200, f);
  const sw = await c('GET', '/sw.js'); assert.strictEqual(sw.headers.get('cache-control'), 'no-cache');
  assert.strictEqual((await c('GET', '/some/deep/link')).status, 200, 'any other path is the page');
  const nope = await c('GET', '/api/nope'); assert.deepStrictEqual([nope.status, nope.data], [404, { error: 'Not found.' }]);
  assert.strictEqual((await c('GET', '/api/mine')).status, 401);
  assert.deepStrictEqual(Object.keys(c.cookies), [], 'looking around sets no cookie');
});

test('writes come from this page: another site’s request is a 403, a form post a 415 - before anything is read', async () => {
  const c = client();
  for (const h of [{ 'Sec-Fetch-Site': 'cross-site' }, { 'Sec-Fetch-Site': 'same-site' }, { Origin: 'https://evil.example' }, { Origin: 'null' }]) {
    const r = await c('POST', '/api/plans', NEW(), h);
    assert.deepStrictEqual([r.status, r.data.error], [403, 'That came from another site.'], JSON.stringify(h));
  }
  const form = await c('POST', '/api/plans', 'name=Ada&title=x', { 'Content-Type': 'application/x-www-form-urlencoded' });
  assert.strictEqual(form.status, 415);
  const pl = await start();
  const cross = await pl.host('POST', `/api/p/${pl.id}/act`, { action: { t: 'clear' } }, { 'Sec-Fetch-Site': 'cross-site' });
  assert.strictEqual(cross.status, 403);
  assert.strictEqual((await pl.host('DELETE', `/api/p/${pl.id}`, undefined, { Origin: 'https://evil.example' })).status, 403);
  assert.deepStrictEqual(Object.keys(c.cookies), []);
  const ok = await c('POST', '/api/plans', NEW(), { 'Sec-Fetch-Site': 'same-origin', Origin: base.replace(/\/seated$/, '') });
  assert.strictEqual(ok.status, 200);
});

test('starting a plan: no account, a first name and a name for the dinner; tables and the pasted list go in whole or not at all; the key is an HttpOnly cookie on this app’s path, given only once everything was accepted', async () => {
  const c = client();
  for (const [body, re] of [[{ title: 'x' }, /first name/], [{ name: 'Ada' }, /Give the dinner a name/], [NEW({ guests: [{ name: 'ok' }, { name: '' }] }), /at least one letter/], [NEW({ title: `x${AT}y.co` }), /No email/], [NEW({ tables: [{ shape: 'round', seats: 99 }] }), /seats 2 to 12/], [NEW({ tables: Array.from({ length: 13 }, () => ({ shape: 'round', seats: 4 })) }), /12 tables/], [NEW({ guests: Array.from({ length: 81 }, (_, i) => ({ name: `G${'abcdefghij'[i % 10]} ${'abcdefghij'[Math.floor(i / 10)]}` })), pairs: [] }), /at a time/]]) {
    const r = await c('POST', '/api/plans', body);
    assert.strictEqual(r.status, 400, r.text); assert.match(r.data.error, re);
    assert.deepStrictEqual(r.set, [], 'a refusal sets no cookie');
  }
  const pl = await start(null, c);
  assert.match(pl.host.cookies.seated_k, /^[A-Za-z0-9_-]{22}$/);
  const r2 = await client()('POST', '/api/plans', NEW());
  assert.match(r2.set[0], /^seated_k=[A-Za-z0-9_-]{22}; Path=\/seated\/; Max-Age=34560000; SameSite=Lax; HttpOnly$/);
  const g = pl.g;
  assert.deepStrictEqual([g.role, g.title, g.when, g.host, Object.keys(g.tables).length, Object.keys(g.guests).length, Object.keys(g.rules).length], ['host', 'Dinner', 'Friday', { name: 'Ada' }, 2, 8, 2]);
  assert.ok(C.isPlanId(pl.id) && C.isKey(g.share));
  assert.deepStrictEqual(C.state(g).tables.map((t) => t.name), ['Big', 'Table 2'], 'the tables keep the order they were typed in');
  assert.deepStrictEqual(await viewOf(pl), g);
  const same = await pl.host('GET', `/api/p/${pl.id}?since=${g.t}`);
  assert.deepStrictEqual(same.data, { same: true, t: g.t });
  assert.strictEqual(same.headers.get('cache-control'), 'no-store'); assert.strictEqual(same.headers.get('x-robots-tag'), 'noindex, nofollow');
  const empty = await start({ guests: undefined, pairs: undefined, tables: undefined });
  assert.deepStrictEqual([Object.keys(empty.g.guests).length, Object.keys(empty.g.tables).length], [0, 0]);
});

test('a whole dinner over HTTP: the host adds a wish, locks Grandma at the head, taps "Seat everyone" - every wish is met; a guest opens the link and finds their seat, and is never sent a wish', async () => {
  const pl = await start();
  let g = pl.g;
  let r = await actOn(pl, { t: 'addrule', w: 'apart', a: gidOf(g, 'Rob'), b: gidOf(g, 'Uncle Jim') });
  assert.strictEqual(r.status, 200, r.text);
  r = await actOn(pl, { t: 'seat', gid: gidOf(g, 'Grandma Rose'), tid: tidAt(g, 0), seat: 0 });
  r = await actOn(pl, { t: 'lock', gid: gidOf(g, 'Grandma Rose'), on: true });
  assert.strictEqual(r.data.g.guests[gidOf(g, 'Grandma Rose')].lock, 1);
  r = await actOn(pl, { t: 'arrange' });
  assert.strictEqual(r.status, 200, r.text);
  g = r.data.g;
  let s = C.state(g);
  assert.deepStrictEqual([s.tot.seated, s.tot.wishes, s.tot.met, s.tot.broken, s.done], [8, 3, 3, 0, true]);
  assert.deepStrictEqual(s.where[gidOf(g, 'Grandma Rose')], { tid: tidAt(g, 0), seat: 0 });
  assert.ok(Number(g.t) > Number(pl.g.t));
  // The guests' link.
  const gu = guest(pl, g);
  const seen = await gu.get();
  assert.strictEqual(seen.status, 200, seen.text);
  assert.deepStrictEqual(seen.data.g, C.view({ ...g, v: Number(g.t), host: g.host }, 'guest'));
  assert.strictEqual(seen.data.g.role, 'guest');
  for (const secret of ['rules', 'apart', 'Okafors', 'lock', g.share, 'keyHash']) assert.ok(!seen.text.includes(secret), `a guest was sent ${secret}`);
  assert.strictEqual(C.aroundText(seen.data.g, gidOf(g, 'Rob')), C.aroundText(g, gidOf(g, 'Rob')));
  assert.deepStrictEqual((await gu.get(`?since=${seen.data.g.t}`)).data, { same: true, t: seen.data.g.t });
  assert.strictEqual(seen.headers.get('x-robots-tag'), 'noindex, nofollow');
  // The host moves someone by hand; the guest's next look has it.
  const tess = gidOf(g, 'Tess'), at = s.where[tess], rob = gidOf(g, 'Rob'), robAt = s.where[rob];
  r = await actOn(pl, { t: 'seat', gid: tess, tid: robAt.tid, seat: robAt.seat });
  s = C.state(r.data.g);
  assert.deepStrictEqual([s.where[tess], s.where[rob]], [robAt, at], 'they swapped');
  const again = await gu.get(`?since=${seen.data.g.t}`);
  assert.deepStrictEqual(C.state(again.data.g).where[tess], robAt);
  // Details, a table changed, a guest removed.
  r = await actOn(pl, { t: 'details', title: 'Christmas dinner', when: '' });
  assert.deepStrictEqual([r.data.g.title, r.data.g.when], ['Christmas dinner', '']);
  r = await actOn(pl, { t: 'delguest', gid: rob });
  assert.deepStrictEqual([Object.keys(r.data.g.guests).length, Object.keys(r.data.g.rules).length], [7, 1]);
  r = await actOn(pl, { t: 'clear' });
  assert.deepStrictEqual(C.state(r.data.g).tot.seated, 1, 'only Grandma Rose, who is locked');
});

test('the guests’ link opens the chart to read and nothing else: no key, a wrong key and the host’s cookie alone all get the same 404; there is nothing to write to; a replaced link stops at once', async () => {
  const pl = await start(), other = await start();
  const gu = guest(pl);
  assert.strictEqual((await gu.get()).status, 200);
  for (const h of [{}, { 'X-Seated-Link': 'k'.repeat(22) }, { 'X-Seated-Link': other.g.share }, { 'X-Seated-Link': '' }, { 'X-Seated-Link': `${pl.g.share}x` }]) {
    const r = await client()('GET', `/api/s/${pl.id}`, undefined, h);
    assert.deepStrictEqual([r.status, r.data], [404, { error: GONE, code: 'gone' }], JSON.stringify(h));
  }
  assert.strictEqual((await pl.host('GET', `/api/s/${pl.id}`)).status, 404, 'the host’s cookie is not the link');
  assert.strictEqual((await client()('GET', `/api/s/${pl.id}?k=${pl.g.share}`)).status, 404, 'the key is never read from the address');
  // A guest cannot change anything, read the host's copy, or delete.
  const h = { 'X-Seated-Link': pl.g.share };
  assert.strictEqual((await gu.c('POST', `/api/p/${pl.id}/act`, { action: { t: 'clear' } }, h)).status, 404);
  assert.strictEqual((await gu.c('GET', `/api/p/${pl.id}`, undefined, h)).status, 404);
  assert.strictEqual((await gu.c('DELETE', `/api/p/${pl.id}`, undefined, h)).status, 404);
  assert.strictEqual((await gu.c('POST', `/api/s/${pl.id}`, { action: { t: 'clear' } }, h)).status, 404);
  assert.strictEqual((await gu.c('POST', `/api/s/${pl.id}/act`, { action: { t: 'clear' } }, h)).status, 404);
  assert.deepStrictEqual(Object.keys(gu.c.cookies), [], 'a guest is given no cookie');
  const r = await actOn(pl, { t: 'relink' });
  assert.ok(C.isKey(r.data.g.share) && r.data.g.share !== pl.g.share);
  assert.strictEqual((await gu.get()).status, 404, 'the old link stopped');
  assert.strictEqual((await guest(pl, r.data.g).get()).status, 200);
});

test('many taps at once: twenty phones putting twenty guests in one seat leave one guest in it and nobody twice; twenty "Seat everyone" at once leave a whole chart', async () => {
  const pl = await start({ guests: Array.from({ length: 20 }, (_, i) => ({ name: `Guest ${String.fromCharCode(97 + i)}` })), pairs: [], tables: [{ shape: 'long', seats: 16 }, { shape: 'round', seats: 6 }] });
  const g = pl.g, tid = tidAt(g, 0);
  const rs = await Promise.all(C.guestIds(g).map((gid) => actOn(pl, { t: 'seat', gid, tid, seat: 3 })));
  assert.ok(rs.every((r) => r.status === 200), rs.map((r) => r.status).join(' '));
  let now = await viewOf(pl);
  assert.strictEqual(Object.values(now.guests).filter((x) => x.tid === tid && x.seat === 3).length, 1, 'one guest in the seat');
  assert.strictEqual(C.state(now).tot.seated, 1);
  assert.strictEqual(Number(now.t), Number(g.t) + 20, 'every tap was a change of its own');
  const as = await Promise.all(Array.from({ length: 20 }, () => actOn(pl, { t: 'arrange' })));
  assert.ok(as.every((r) => r.status === 200));
  now = await viewOf(pl);
  const s = C.state(now);
  assert.strictEqual(s.tot.seated, 20);
  const spots = Object.values(now.guests).map((x) => `${x.tid}:${x.seat}`);
  assert.strictEqual(new Set(spots).size, 20, 'nobody shares a seat');
});

test('only the host runs it: a stranger - with no cookie, another plan’s cookie or a made-up one - gets the same 404 for reading, changing and deleting; and the page cannot send a key, an owner or a version', async () => {
  const pl = await start(), other = await start();
  const forged = client(); forged.cookies.seated_k = 'x'.repeat(22);
  for (const c of [client(), other.host, forged]) {
    for (const [m, p, b] of [['GET', `/api/p/${pl.id}`], ['POST', `/api/p/${pl.id}/act`, { action: { t: 'clear' } }], ['DELETE', `/api/p/${pl.id}`]]) {
      const r = await c(m, p, b);
      assert.deepStrictEqual([r.status, r.data], [404, { error: GONE, code: 'gone' }], `${m} ${p}`);
    }
  }
  const sneaky = await client()('POST', '/api/plans', NEW({ host: { name: 'Eve', keyHash: 'x', owner: 'y' }, share: 'k'.repeat(22), v: 99, id: pl.id, rules: { r00000001: { t: 'apart' } } }));
  assert.strictEqual(sneaky.status, 200);
  assert.notStrictEqual(sneaky.data.id, pl.id);
  const doc = await store.get('plans', sneaky.data.id);
  assert.deepStrictEqual([doc.host.name, doc.v, doc.host.owner, Object.keys(doc.rules).length], ['Ada', 1, undefined, 2]);
  assert.ok(doc.share !== 'k'.repeat(22) && doc.host.keyHash !== 'x');
  assert.strictEqual((await viewOf(pl)).title, 'Dinner', 'the first plan is untouched');
});

test('the same 404, word for word, for an id that never was, a malformed one, one that is not yours and one that expired - and the read that finds an expired one deletes it; the host deletes one at once and the link dies with it', async () => {
  const pl = await start(), c = client();
  for (const id of ['AAAAbbbbCCCCdddd', 'short', '__proto__', 'a'.repeat(200), pl.id]) {
    const r = await c('GET', `/api/p/${encodeURIComponent(id)}`);
    assert.deepStrictEqual([r.status, r.data], [404, { error: GONE, code: 'gone' }], id);
  }
  const old = await start();
  const gu = guest(old);
  const doc = await store.get('plans', old.id);
  const { id: _id, ...body } = doc;
  await store.set('plans', old.id, { ...body, updatedAt: new Date(Date.now() - 121 * DAY).toISOString() });
  const gone = await gu.get();
  assert.deepStrictEqual([gone.status, gone.data.error], [404, GONE]);
  assert.strictEqual(await store.get('plans', old.id), null, 'the read that found it deleted it');
  assert.strictEqual((await old.host('GET', `/api/p/${old.id}`)).status, 404);
  const fresh = await start();
  const d2 = await store.get('plans', fresh.id);
  const { id: _i2, ...b2 } = d2;
  await store.set('plans', fresh.id, { ...b2, updatedAt: new Date(Date.now() - 119 * DAY).toISOString() });
  assert.strictEqual((await fresh.host('GET', `/api/p/${fresh.id}`)).status, 200);
  const gu2 = guest(pl);
  assert.deepStrictEqual((await pl.host('DELETE', `/api/p/${pl.id}`)).data, { ok: true });
  assert.deepStrictEqual([(await pl.host('GET', `/api/p/${pl.id}`)).status, (await gu2.get()).status], [404, 404]);
});

test('the limiters: thirty distinct wrong ids or links and an address waits, even with the right one (the same dead id over and over is not guessing); ten new plans an address an hour; forty "Seat everyone" a plan in ten minutes', async () => {
  const pl = await start();
  const ip = '198.51.100.7', c = client(ip);
  for (let i = 0; i < 40; i++) assert.strictEqual((await c('GET', '/api/p/AAAAbbbbCCCCdddd')).status, 404, 'the same dead id is not guessing');
  for (let i = 0; i < LIMITS.missesPerIp - 1; i++) {
    const r = await c('GET', `/api/s/${pl.id}`, undefined, { 'X-Seated-Link': `${String(i).padStart(4, '0')}${'A'.repeat(18)}` });
    assert.strictEqual(r.status, 404, String(i));
  }
  const blocked = await c('GET', `/api/s/${pl.id}`, undefined, { 'X-Seated-Link': pl.g.share });
  assert.deepStrictEqual([blocked.status, blocked.data.error], [429, 'Too many wrong links from here. Try again in a few minutes.']);
  assert.strictEqual((await guest(pl).get()).status, 200, 'another address is not held up');
  const maker = client('198.51.100.8');
  for (let i = 0; i < LIMITS.plansPerIp; i++) assert.strictEqual((await maker('POST', '/api/plans', NEW({ guests: undefined, pairs: undefined }))).status, 200);
  const eleventh = await maker('POST', '/api/plans', NEW({ guests: undefined, pairs: undefined }));
  assert.deepStrictEqual([eleventh.status, eleventh.data.error], [429, 'That’s 10 plans from here this hour. Try again later.']);
  const small = await start({ guests: [{ name: 'Ann' }, { name: 'Ben' }], pairs: [], tables: [{ shape: 'round', seats: 2 }] });
  for (let i = 0; i < LIMITS.arrangesPerPlan - 1; i++) assert.strictEqual((await actOn(small, { t: 'arrange' })).status, 200, String(i));
  await actOn(small, { t: 'arrange' });
  const tired = await actOn(small, { t: 'arrange' });
  assert.strictEqual(tired.status, 429); assert.match(tired.data.error, /you can still move people by hand/);
  assert.strictEqual((await actOn(small, { t: 'clear' })).status, 200, 'everything else still works');
});

test('hostile input: a huge body is a 413, broken JSON a 400, markup never comes back, and names that look like object keys are just names', async () => {
  const pl = await start();
  const big = await pl.host('POST', `/api/p/${pl.id}/act`, { action: { t: 'addguests', guests: [{ name: 'x'.repeat(40000) }] } });
  assert.deepStrictEqual([big.status, big.data.error], [413, 'That is too much to send at once.']);
  const broken = await pl.host('POST', `/api/p/${pl.id}/act`, '{"action": ');
  assert.deepStrictEqual([broken.status, broken.data.error], [400, 'That request could not be read.']);
  const g = pl.g;
  for (const action of [null, 'arrange', 7, [], { t: '__proto__' }, { t: 'constructor' }, { t: 'seat', gid: '__proto__', tid: tidAt(g, 0), seat: 0 }, { t: 'seat', gid: gidOf(g, 'Rob'), tid: 'constructor', seat: 0 }, { t: 'addguests', guests: 'lots' }, { t: 'addguests', guests: { length: 3 } }, { t: 'addrule', w: 'with', a: 'constructor', b: 'toString' }, { t: 'delrule', rid: 'constructor' }, { t: 'edittable', tid: 'hasOwnProperty', shape: 'round', seats: 4 }]) {
    const r = await actOn(pl, action);
    assert.ok(r.status === 400 || r.status === 404, `${JSON.stringify(action)} -> ${r.status}`);
  }
  let r = await actOn(pl, { t: 'addguests', guests: [{ name: '<img src=x onerror=alert(1)>Eve' }, { name: 'constructor' }] });
  assert.strictEqual(r.status, 400, 'markup is refused, and the whole batch with it');
  r = await actOn(pl, { t: 'addguests', guests: [{ name: 'constructor' }, { name: 'hasOwnProperty' }, { name: `Zo${RLO}e${ZW}`, grp: 'toString' }] });
  assert.strictEqual(r.status, 200, r.text);
  assert.ok(['constructor', 'hasOwnProperty', 'Zoe'].every((n) => gidOf(r.data.g, n)));
  r = await actOn(pl, { t: 'addtable', name: 'Dock <script>alert(1)</script>', shape: 'round', seats: 4 });
  assert.strictEqual(r.status, 400);
  r = await actOn(pl, { t: 'arrange' });
  assert.strictEqual(r.status, 200);
  assert.ok(!JSON.stringify(await viewOf(pl)).includes('<'));
  assert.deepStrictEqual({}.polluted, undefined);
});

test('signed in (free): the host keeps a plan on their account and opens it as the host on another phone; nothing is filed under the account id or the email', async () => {
  const pl = await start();
  await register('ada', pl.host);
  assert.deepStrictEqual((await pl.host('GET', '/api/me')).data, { signedIn: true, email: mail('ada'), keep: true });
  assert.deepStrictEqual((await pl.host('POST', `/api/p/${pl.id}/keep`, {})).data, { ok: true });
  const phone2 = client();
  assert.strictEqual((await phone2('POST', '/api/auth/login', { email: mail('ada'), password: 'a long enough password' })).status, 200);
  assert.deepStrictEqual((await phone2('GET', '/api/mine')).data.list.map((x) => [x.id, x.title]), [[pl.id, 'Dinner']]);
  const g = (await phone2('GET', `/api/p/${pl.id}`)).data.g;
  assert.strictEqual(g.role, 'host');
  assert.strictEqual(g.t, pl.g.t, 'keeping it changed nothing anyone is shown');
  assert.strictEqual((await phone2('POST', `/api/p/${pl.id}/act`, { action: { t: 'arrange' } })).status, 200);
  const eve = await register('eve');
  assert.strictEqual((await eve('GET', `/api/p/${pl.id}`)).status, 404);
  assert.strictEqual((await eve('POST', `/api/p/${pl.id}/keep`, {})).status, 404);
  assert.deepStrictEqual((await eve('GET', '/api/mine')).data.list, []);
  const dump = store._dump();
  assert.ok(!dump.includes(mail('ada')) && !dump.includes('ada%40') && !dump.includes(Buffer.from(mail('ada')).toString('base64url')), 'the email (or the id made from it) is in the app’s own store');
  assert.deepStrictEqual((await phone2('DELETE', `/api/mine/${pl.id}`)).data, { ok: true });
  assert.deepStrictEqual((await phone2('GET', '/api/mine')).data.list, []);
  assert.strictEqual((await phone2('DELETE', '/api/mine/nope')).status, 400);
  await pl.host('POST', `/api/p/${pl.id}/keep`, {});
  await pl.host('DELETE', `/api/p/${pl.id}`);
  assert.deepStrictEqual((await pl.host('GET', '/api/mine')).data.list, []);
});

test('what the store holds: plans and the accounts’ lists - and in them no browser key, no account id, no email address; the accounts live in the shared identity store', async () => {
  const pl = await start();
  await register('host2', pl.host);
  await pl.host('POST', `/api/p/${pl.id}/keep`, {});
  await actOn(pl, { t: 'arrange' });
  const all = JSON.parse(store._dump());
  assert.deepStrictEqual(all.map((c) => c[0]).sort(), ['mine', 'plans']);
  const dump = store._dump();
  assert.ok(!dump.includes(pl.host.cookies.seated_k), 'a browser key is stored');
  assert.ok(!dump.includes(AT) && !dump.includes('example.com'));
  const doc = await store.get('plans', pl.id);
  assert.deepStrictEqual(Object.keys(doc).sort(), ['createdAt', 'guests', 'host', 'id', 'rules', 'share', 'tables', 'title', 'updatedAt', 'v', 'when']);
  assert.deepStrictEqual(Object.keys(doc.host).sort(), ['keyHash', 'name', 'owner']);
  assert.strictEqual(doc.host.keyHash, G.tagOf(pl.host.cookies.seated_k, pl.id));
  assert.notStrictEqual(G.tagOf(pl.host.cookies.seated_k, 'AAAAbbbbCCCCdddd'), doc.host.keyHash, 'a different hash in every plan');
  for (const g of Object.values(doc.guests)) assert.ok(Object.keys(g).every((k) => ['name', 'ts', 'grp', 'tid', 'seat', 'lock'].includes(k)), Object.keys(g).join(' '));
  for (const t of Object.values(doc.tables)) assert.deepStrictEqual(Object.keys(t).sort(), ['name', 'o', 'seats', 'shape']);
  const mineDocs = all.find((c) => c[0] === 'mine')[1].map((x) => x[1]);
  assert.deepStrictEqual(Object.keys(mineDocs.find((x) => x.s && x.s[pl.id])).sort(), ['owner', 's', 'updatedAt']);
  assert.ok(identityStore);
});

/* ---------------- run ---------------- */

(async () => {
  const hostApp = express();
  hostApp.set('trust proxy', 1);
  hostApp.use('/seated', app);
  const server = http.createServer(hostApp).listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/seated`;
  let failed = 0;
  for (const t of tests) {
    try { await t.fn(); console.log(`  ok  ${t.name}`); } catch (err) { failed++; console.log(`  FAIL ${t.name}\n       ${err.stack.split('\n').slice(0, 8).join('\n       ')}`); }
  }
  server.close();
  console.log(`\n${tests.length - failed}/${tests.length} passed`);
  process.exit(failed ? 1 : 0);
})();
