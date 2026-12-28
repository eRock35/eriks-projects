// The rules first (text, ids and the links, logging, a thing's journey,
// the details, where the book stands, the board, the example), then the
// look, the page's promises and the copy, then end to end against the
// memory store:
//   MISLAID_MEMORY=1 node test/run.js   (or `npm test`)
//
// The HTTP half drives the real Express app mounted under /mislaid, the
// way the lab mounts it, so the parser, the headers and the limiters run
// as deployed. The server's clock is stood on one day (`clock.now`). Every
// description here is made up; phone numbers are built from pieces so no
// file carries one.

const assert = require('assert');
const fs = require('fs');
const http = require('http');
const path = require('path');
const express = require('express');

if (process.env.MISLAID_MEMORY !== '1') {
  console.error('run with MISLAID_MEMORY=1');
  process.exit(1);
}

const { app, store, identityStore, clock, LIMITS } = require('../server');
const C = require('../public/mislaid-core');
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
/* A book built by hand for the rules. */
const NOW = Date.parse('2026-12-23T15:00:00Z');
const HOUR = 3600000;
const MID = (n) => `m${String(n).padStart(8, '0')}`;
const blank = () => ({ title: 'Lost property', keep: 28, claim: '', v: 0, items: {} });
/** Apply one action at a given number of hours from NOW (negative: ago). */
const at = (doc, action, hours) => { const c = C.act(doc, action, { now: NOW + (hours || 0) * HOUR }); return C.changed(c) ? C.patch(doc, c) : doc; };
const PHONE_IT = { kind: 'phone', desc: 'Black, cracked corner', spot: 'Safe', pub: true };
const CARD = { kind: 'card', desc: 'Blue debit card', spot: 'safe', pub: false };
const KEYS = { kind: 'keys', desc: 'Three keys', spot: 'Office', pub: true };
/** A phone handed in two and a quarter hours ago and a card yesterday (kept
 *  off the board), both in the safe; a scarf 22 days ago with no place; a
 *  bag 30 days ago; keys handed back an hour ago; a coat that went to
 *  charity this morning. Things are kept 28 days. */
function book() {
  let d = at(blank(), { t: 'item', id: MID(1), item: PHONE_IT }, -2.25);
  d = at(d, { t: 'item', id: MID(2), item: CARD }, -26);
  d = at(d, { t: 'item', id: MID(3), item: { kind: 'wear', desc: 'Red scarf', pub: true } }, -22 * 24);
  d = at(d, { t: 'item', id: MID(4), item: { kind: 'bag', desc: 'Grey tote', spot: 'Office', pub: true } }, -30 * 24);
  d = at(d, { t: 'item', id: MID(5), item: KEYS }, -50);
  d = at(d, { t: 'back', id: MID(5), how: 'described' }, -1);
  d = at(d, { t: 'item', id: MID(6), item: { kind: 'coat', desc: 'Green parka', spot: 'Office', pub: true } }, -40 * 24);
  d = at(d, { t: 'gone', id: MID(6), how: 'charity' }, -3);
  return d;
}

test('text: the venue’s name, how to claim, a description and where a thing is kept - cleaned to one line and a length; an email address, a link, a phone or card number and markup are refused with a reason, never quietly changed', () => {
  assert.strictEqual(C.cleanTitle('  The   Anchor \n '), 'The Anchor');
  assert.strictEqual(C.cleanClaim(`Ask at the bar${RLO}${ZW}`), 'Ask at the bar');
  assert.deepStrictEqual([C.cleanClaim(undefined), C.cleanClaim(null), C.cleanTitle(undefined), C.fold('  The  SAFE ')], ['', '', '', 'the safe']);
  const item = (field) => (v) => C.cleanItem({ ...PHONE_IT, [field]: v });
  for (const f of [C.cleanTitle, C.cleanClaim, item('desc'), item('spot')]) {
    throwsWith(() => f(`a${AT}b.example`), 400, /email/);
    throwsWith(() => f(`a${FW_AT}b`), 400);
    throwsWith(() => f('www.x.example'), 400, /link/i);
    throwsWith(() => f(PHONE), 400, /phone or card numbers/);
    throwsWith(() => f('<b>x</b>'), 400, /No < or >/);
  }
  // The long number on a card is exactly what must not be written down.
  throwsWith(() => item('desc')(['Debit card ending 4929', '1234', '5678'].join(' ')), 400, /phone or card numbers/);
  throwsWith(() => C.cleanTitle('x'.repeat(61)), 400);
  throwsWith(() => C.cleanClaim('x'.repeat(81)), 400);
  throwsWith(() => item('desc')('x'.repeat(81)), 400);
  throwsWith(() => item('spot')('x'.repeat(31)), 400);
});

test('ids and the links: an item’s id is safe as a key inside a document; a link is an id and a key and nothing else; a book’s two keys open different things', () => {
  assert.ok(C.isItemId('m0123abcd'));
  for (const bad of ['m0123abc', 'm0123abcde', 'M0123ABCD', 'b1', 'm0123abc.', '__proto__', '', null, 5]) assert.ok(!C.isItemId(bad), String(bad));
  const id = G.newListId(), key = G.newKey(), look = G.newKey();
  assert.ok(C.isListId(id) && C.isKey(key) && !C.isKey(id) && !C.isListId(key));
  assert.deepStrictEqual(C.parseLink(`${id}.${key}`), { id, key });
  for (const bad of [`${id}.${key}x`, `${id}${key}`, `${id}.`, `.${key}`, '', null]) assert.strictEqual(C.parseLink(bad), null);
  const doc = { share: key, look };
  assert.deepStrictEqual([G.canOpen(doc, key), G.canOpen(doc, look), G.canOpen(doc, G.newKey()), G.canOpen(doc, ''), G.canOpen(null, key), G.canOpen({ share: key }, look)], ['edit', 'view', '', '', '', '']);
});

test('logging something: a kind from the list and a description are needed, where it is kept is not; it is on the board only on a real true; when it was found and whether it has gone are the rules’, never the page’s; the same tap twice logs once; three hundred to a book', () => {
  const d = at(blank(), { t: 'item', id: MID(1), item: { ...PHONE_IT, at: 5, out: 'back', how: 'known', outAt: 9, finder: 'x' } }, 0);
  assert.deepStrictEqual(d.items[MID(1)], { kind: 'phone', desc: 'Black, cracked corner', spot: 'Safe', pub: true, at: NOW, out: '', how: '', outAt: 0 });
  assert.ok(!C.changed(C.act(d, { t: 'item', id: MID(1), item: PHONE_IT }, { now: NOW + 5 })), 'the same thing twice');
  assert.deepStrictEqual(C.cleanItem({ kind: 'keys', desc: ' Three  keys ' }), { kind: 'keys', desc: 'Three keys', spot: '', pub: false });
  for (const pub of ['true', 1, 'yes', null, {}]) assert.strictEqual(C.cleanItem({ ...PHONE_IT, pub }).pub, false);
  throwsWith(() => C.cleanItem({ desc: 'x' }), 400, /What kind/);
  for (const kind of ['phones', 'PHONE', '__proto__', 'constructor', '', null, 3, {}]) throwsWith(() => C.cleanItem({ ...PHONE_IT, kind }), 400, /What kind/);
  throwsWith(() => C.cleanItem({ kind: 'phone' }), 400, /Describe it/);
  throwsWith(() => C.cleanItem({ kind: 'phone', desc: {} }), 400, /Describe it/);
  throwsWith(() => C.cleanItem(null), 400);
  for (const id of ['x', '__proto__', 'items', 'title', null, 5, `${MID(1)}.out`]) throwsWith(() => C.act(d, { t: 'item', id, item: PHONE_IT }, { now: NOW }), 400);
  // Correcting one changes only what differs, and never when it was found.
  assert.deepStrictEqual(C.act(d, { t: 'item', id: MID(1), item: { ...PHONE_IT, desc: 'Black, green case', pub: false } }, { now: NOW + 9 }).set, { [`items.${MID(1)}.desc`]: 'Black, green case', [`items.${MID(1)}.pub`]: false });
  // Valuables are marked quiet, so the page starts them off the board.
  assert.deepStrictEqual(C.KINDS.filter((k) => k.quiet).map((k) => k.id), ['wallet', 'card', 'jewel']);
  assert.strictEqual(C.KINDS.length, 11);
  const full = { ...blank(), items: Object.fromEntries(Array.from({ length: 300 }, (_, i) => [MID(i), { ...PHONE_IT, at: i + 1 }])) };
  throwsWith(() => C.act(full, { t: 'item', id: MID(5000), item: PHONE_IT }, { now: NOW }), 400, /300 things/);
  assert.ok(C.changed(C.act(full, { t: 'item', id: MID(5), item: KEYS }, { now: NOW })), 'one already there can still be corrected');
});

test('one thing’s journey: handed back, with how they showed it was theirs - or moved on, with where it went; one or the other, and undo first to change; the same tap twice writes nothing; a mistake can be undone or removed; clearing takes out only what has gone', () => {
  let d = book();
  assert.deepStrictEqual(C.itemsOf(d).map((it) => it.out).join(','), 'gone,,,back,,');
  assert.deepStrictEqual(C.act(d, { t: 'back', id: MID(1), how: 'unlocked' }, { now: 7 }).set, { [`items.${MID(1)}.out`]: 'back', [`items.${MID(1)}.how`]: 'unlocked', [`items.${MID(1)}.outAt`]: 7 });
  assert.ok(!C.changed(C.act(d, { t: 'back', id: MID(5), how: 'described' }, { now: NOW })), 'already handed back that way');
  assert.deepStrictEqual(C.act(d, { t: 'back', id: MID(5), how: 'id' }, { now: NOW }).set, { [`items.${MID(5)}.how`]: 'id' }, 'the proof corrected; the time stays');
  throwsWith(() => C.act(d, { t: 'gone', id: MID(5), how: 'binned' }, { now: NOW }), 400, /already been handed back/);
  throwsWith(() => C.act(d, { t: 'back', id: MID(6), how: 'known' }, { now: NOW }), 400, /already been moved on/);
  // A proof is not an end, and neither is anything else.
  for (const how of ['charity', 'nope', '__proto__', '', null, 5, {}]) throwsWith(() => C.act(d, { t: 'back', id: MID(1), how }, { now: NOW }), 400, /How did they show/);
  for (const how of ['described', 'nope', 'constructor', undefined]) throwsWith(() => C.act(d, { t: 'gone', id: MID(1), how }, { now: NOW }), 400, /Where did it go/);
  assert.deepStrictEqual([C.PROOFS.map((x) => x.id), C.ENDS.map((x) => x.id)], [['described', 'unlocked', 'id', 'known'], ['charity', 'police', 'binned']]);
  // Undo: held again, as if it had never left.
  d = at(d, { t: 'undo', id: MID(5) }, 0);
  assert.deepStrictEqual([d.items[MID(5)].out, d.items[MID(5)].how, d.items[MID(5)].outAt], ['', '', 0]);
  assert.ok(!C.changed(C.act(d, { t: 'undo', id: MID(5) }, { now: NOW })));
  for (const t of ['back', 'gone', 'undo']) for (const id of [MID(99), '__proto__', null, 5, `${MID(1)}.out`]) throwsWith(() => C.act(d, { t, id, how: 'described' }, { now: NOW }), 404);
  // Removed, and removed again; clear takes the coat that went to charity and leaves the rest.
  d = at(d, { t: 'unitem', id: MID(2) }, 0);
  assert.ok(d.items[MID(2)] === undefined && !C.changed(C.act(d, { t: 'unitem', id: MID(2) }, { now: NOW })) && !C.changed(C.act(d, { t: 'unitem', id: '__proto__' }, { now: NOW })));
  assert.deepStrictEqual(C.act(d, { t: 'clear' }, { now: NOW }), { set: {}, del: [`items.${MID(6)}`] });
  assert.ok(!C.changed(C.act(blank(), { t: 'clear' }, { now: NOW })));
  throwsWith(() => C.act(d, { t: 'nope' }, { now: NOW }), 400);
  throwsWith(() => C.act(d, null, { now: NOW }), 400);
});

test('the venue’s details: the name, the days things are kept (a whole number, 7 to 180) and how to claim change only when they differ', () => {
  const d = book();
  assert.deepStrictEqual(C.act(d, { t: 'details', title: ' The  Anchor ', keep: 14, claim: ' Ask at  the bar. ' }, { now: NOW }).set, { title: 'The Anchor', keep: 14, claim: 'Ask at the bar.' });
  assert.deepStrictEqual(C.act(d, { t: 'details', title: 'Lost property', keep: 28, claim: '' }, { now: NOW }).set, {});
  assert.deepStrictEqual(C.act(d, { t: 'details', title: '' }, { now: NOW }).set, {});
  for (const keep of [6, 181, 14.5, '14', null, [14], NaN]) throwsWith(() => C.act(d, { t: 'details', keep }, { now: NOW }), 400, /Days to keep things: 7 to 180/);
  throwsWith(() => C.act(d, { t: 'details', title: '<b>' }, { now: NOW }), 400);
  throwsWith(() => C.act(d, { t: 'details', claim: PHONE }, { now: NOW }), 400, /phone or card numbers/);
  assert.deepStrictEqual([C.keepOf({}), C.keepOf({ keep: 3 }), C.keepOf({ keep: '14' }), C.keepOf({ keep: 90 })], [28, 28, 28, 90]);
});

test('where the book stands, worked out on every read and never stored: what is held, newest first, with the days each has been here; what is past the keep-by days and what will be within a week; each place and how many are in it, however it was capitalised; and what has gone', () => {
  const p = C.plan(book(), NOW);
  assert.deepStrictEqual(p.held.map((it) => [it.id, it.days, it.left, it.over, it.soon]), [[MID(1), 0, 28, false, false], [MID(2), 1, 27, false, false], [MID(3), 22, 6, false, true], [MID(4), 30, -2, true, false]]);
  assert.deepStrictEqual([p.over.map((it) => it.desc), p.soon.map((it) => it.desc)], [['Grey tote'], ['Red scarf']]);
  assert.deepStrictEqual([p.spots, p.places], [[{ name: 'Safe', count: 2 }, { name: 'Office', count: 1 }, { name: '', count: 1 }], ['Safe', 'Office']]);
  assert.deepStrictEqual([p.log.map((it) => [it.id, it.out, it.how]), p.back, p.gone, p.count, p.onBoard, p.keep, p.full], [[[MID(5), 'back', 'described'], [MID(6), 'gone', 'charity']], 1, 1, 6, 3, 28, false]);
  // Keep things a fortnight and the scarf is over too; ninety days and nothing is.
  assert.deepStrictEqual(C.plan({ ...book(), keep: 14 }, NOW).over.map((it) => it.desc), ['Red scarf', 'Grey tote']);
  const long = C.plan({ ...book(), keep: 90 }, NOW);
  assert.deepStrictEqual([long.over, long.soon], [[], []]);
  // The day it turns: 27 days and 23 hours is not 28 days.
  const edge = at(blank(), { t: 'item', id: MID(1), item: PHONE_IT }, -(28 * 24 - 1));
  assert.deepStrictEqual([C.plan(edge, NOW).held[0].over, C.plan(edge, NOW + HOUR).held[0].over], [false, true]);
  const empty = C.plan(blank(), NOW);
  assert.deepStrictEqual([empty.held, empty.log, empty.spots, empty.count, empty.onBoard], [[], [], [], 0, 0]);
  for (const k of ['held', 'log', 'over', 'soon', 'spots']) assert.ok(!(k in book()), `${k} is stored`);
});

test('the board: for each thing still held that staff chose to show, its kind and the hour it was logged - no description, no place, no id; what is kept off it, handed back or moved on is not there at all, not even as a count; and the staff preview shows exactly what the public is sent', () => {
  const d = { ...book(), id: G.newListId(), share: G.newKey(), look: G.newKey(), v: 12, title: 'The Anchor', claim: 'Ask at the bar.' };
  const b = C.board(d);
  assert.deepStrictEqual(Object.keys(b).sort(), ['board', 'claim', 'id', 'items', 'keep', 't', 'title']);
  assert.deepStrictEqual([b.board, b.t, b.title, b.claim], [true, '12', 'The Anchor', 'Ask at the bar.']);
  assert.deepStrictEqual(b.items, { b1: { kind: 'bag', at: NOW - 30 * 24 * HOUR }, b2: { kind: 'wear', at: NOW - 22 * 24 * HOUR }, b3: { kind: 'phone', at: NOW - 3 * HOUR } }, 'the phone logged at a quarter to one reads as twelve');
  const text = JSON.stringify(b);
  assert.ok(!/cracked|debit|scarf|tote|keys|parka|Safe|Office|"desc"|"spot"|"pub"|"out"|"how"|card|coat|share|look|m0000/.test(text), text);
  const s = C.shown(b);
  assert.deepStrictEqual([s.count, s.groups.map((g) => [g.id, g.many, g.rows.length]), s.rows.map((r) => r.kind)], [3, [['phone', 'Phones', 1], ['bag', 'Bags', 1], ['wear', 'Hats, scarves and gloves', 1]], ['phone', 'wear', 'bag']]);
  assert.deepStrictEqual(C.shown(d), s, 'the preview and the board agree');
  // Handed back: off the board. Taken off the board: off the board.
  assert.deepStrictEqual(Object.keys(C.board(at(d, { t: 'back', id: MID(1), how: 'unlocked' }, 0)).items), ['b1', 'b2']);
  assert.deepStrictEqual(C.shown(at(d, { t: 'item', id: MID(4), item: { kind: 'bag', desc: 'Grey tote', spot: 'Office', pub: false } }, 0)).rows.map((r) => r.kind), ['phone', 'wear']);
  // The staff's view keeps the descriptions and still no key.
  const v = C.view(d);
  assert.deepStrictEqual([Object.keys(v).sort(), v.items[MID(1)].desc, Object.keys(v.items[MID(1)]).sort()], [['claim', 'id', 'items', 'keep', 't', 'title'], 'Black, cracked corner', ['at', 'desc', 'how', 'kind', 'out', 'outAt', 'pub', 'spot']]);
  assert.ok(!/share|look/.test(JSON.stringify(v)));
  // A damaged board still reads.
  assert.deepStrictEqual(C.shown({ board: true, items: { b1: null, b2: { kind: 'zz', at: 5 }, b3: { kind: 'keys', at: 'x' }, x: 'y' } }).rows, [{ kind: 'keys', at: 0 }]);
});

test('what is kept and for how long: a book on a link is deleted 180 days after its last change; a document someone damaged is still readable', () => {
  assert.ok(!C.expired({ updatedAt: new Date(NOW - 180 * DAY).toISOString() }, NOW));
  assert.ok(C.expired({ updatedAt: new Date(NOW - 180 * DAY - 1).toISOString() }, NOW));
  assert.ok(C.expired({}, NOW) && C.expired({ updatedAt: 'never' }, NOW));
  const broken = C.view({ title: 5, keep: 'x', claim: 9, v: 'x', items: { nope: PHONE_IT, [MID(1)]: null, [MID(2)]: { kind: 'zz', desc: 'x' }, [MID(3)]: { kind: 'keys', desc: '' }, [MID(4)]: { kind: 'keys', desc: 'Fob', spot: 7, pub: 'yes', at: 'x', out: 'back', how: 'charity', outAt: 9 }, [MID(5)]: { kind: 'coat', desc: 'Parka', out: 'gone', how: 'police', outAt: 9 } } });
  assert.deepStrictEqual([broken.title, broken.keep, broken.claim, broken.t, Object.keys(broken.items)], ['Lost property', 28, '', '0', [MID(4), MID(5)]]);
  assert.deepStrictEqual(broken.items[MID(4)], { kind: 'keys', desc: 'Fob', spot: '', pub: false, at: 0, out: '', how: '', outAt: 0 }, 'a proof that is not one means it never left');
  assert.deepStrictEqual([broken.items[MID(5)].out, broken.items[MID(5)].how, broken.items[MID(5)].outAt], ['gone', 'police', 9]);
});

test('putting a book a phone already holds on a link: its name, settings and items are cleaned on the way in, what has gone stays gone, and nothing else posted is read', () => {
  const held = C.view(book());
  const d = C.cleanList({ ...held, share: 'x', look: 'y', v: 9, id: 'mine', owner: 'me' }, NOW);
  assert.deepStrictEqual(Object.keys(d).sort(), ['claim', 'items', 'keep', 'title']);
  assert.deepStrictEqual(d.items, book().items);
  assert.deepStrictEqual(C.cleanList({}, NOW), { title: 'Lost property', keep: 28, claim: '', items: {} });
  assert.strictEqual(C.cleanList({ items: { [MID(1)]: PHONE_IT } }, NOW).items[MID(1)].at, NOW, 'no time posted: now');
  throwsWith(() => C.cleanList({ items: { nope: PHONE_IT } }, NOW), 400);
  throwsWith(() => C.cleanList({ items: { [MID(1)]: { ...PHONE_IT, out: 'back', how: 'charity' } } }, NOW), 400);
  throwsWith(() => C.cleanList({ items: { [MID(1)]: { ...PHONE_IT, out: 'lost' } } }, NOW), 400);
  throwsWith(() => C.cleanList({ items: { [MID(1)]: { kind: 'phone' } } }, NOW), 400);
  throwsWith(() => C.cleanList({ items: { [MID(1)]: { ...PHONE_IT, kind: 'gold' } } }, NOW), 400);
  throwsWith(() => C.cleanList({ items: { [MID(1)]: { ...PHONE_IT, desc: `x${AT}y.example` } } }, NOW), 400);
  throwsWith(() => C.cleanList({ keep: 3 }, NOW), 400);
  throwsWith(() => C.cleanList({ title: '<b>' }, NOW), 400);
  throwsWith(() => C.cleanList({ items: Object.fromEntries(Array.from({ length: 301 }, (_, i) => [MID(i), PHONE_IT])) }, NOW), 400, /300 things/);
});

test('no clock and no dice in the rules: "now" and every id are handed in', () => {
  const src = read('public/mislaid-core.js').replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.ok(!/Date\.now|Math\.random|new Date\(|crypto|performance\.now/.test(src));
  const b = book();
  assert.deepStrictEqual(C.plan(b, NOW), C.plan(b, NOW));
});

test('the example: built from a fixed list and the time it is opened at; nine things held in five places, one past its 28 days and one two days off, two handed back and one gone to charity - and a card the board says nothing about', () => {
  const d = D.make(NOW);
  assert.deepStrictEqual(D.make(NOW), d);
  assert.deepStrictEqual(C.cleanList(C.view(d), NOW).items, d.items);
  const p = C.plan(d, NOW);
  assert.deepStrictEqual([p.held.length, p.over.map((it) => it.desc), p.soon.map((it) => [it.desc, it.left]), p.spots.length, p.back, p.gone, p.onBoard], [9, ['One black leather glove, left hand'], [['Grey tote with a gym kit in it', 2]], 5, 2, 1, 8]);
  const b = C.board(d);
  assert.deepStrictEqual(C.shown(b).groups.map((g) => [g.id, g.rows.length]), [['phone', 1], ['keys', 1], ['coat', 1], ['bag', 1], ['wear', 2], ['umbrella', 1], ['glasses', 1]]);
  assert.ok(!/debit|tartan|Safe|card|wallet/.test(JSON.stringify(b)));
  assert.ok(!/Math\.random|Date\.now|new Date\(/.test(read('public/demo.js')));
});

test('every text colour holds 4.5:1 on its surface in both themes; the lab card’s two colours hold white text, stand 20+ in CIE Lab from the cards that demand it and are the farthest left from every other card (12.1+) and its emoji is on no other card - drop #101 on 2026-12-23; 44px targets; motion only when asked for; no gradients', () => {
  const css = read('public/app.css');
  const tokens = (block) => Object.fromEntries([...block.matchAll(/--([a-z0-9-]+):\s*(#[0-9a-f]{6})/gi)].map((m) => [m[1], m[2].toLowerCase()]));
  const light = tokens(css.slice(css.indexOf(':root {'), css.indexOf('@media (prefers-color-scheme: dark)')));
  const darkBlock = css.slice(css.indexOf(':root[data-theme="dark"]'));
  const dark = tokens(darkBlock.slice(0, darkBlock.indexOf('}')));
  assert.deepStrictEqual(tokens(css.slice(css.indexOf('@media (prefers-color-scheme: dark)'), css.indexOf(':root[data-theme="dark"]'))), dark, 'both dark blocks agree');
  assert.deepStrictEqual([light.bg, dark.bg, light.accent, dark.accent], ['#ffffff', '#000000', '#58003e', '#f0b6d6']);
  for (const [name, t] of [['light', light], ['dark', dark]]) {
    const ok = (fg, bg, min) => assert.ok(ratio(t[fg], t[bg]) >= (min || 4.5), `${name} ${fg} on ${bg}: ${ratio(t[fg], t[bg]).toFixed(2)}`);
    for (const fg of ['text', 'muted', 'link']) for (const bg of ['bg', 'card2', 'sheet']) ok(fg, bg);
    ok('accent-ink', 'accent'); ok('link', 'accent-bg'); ok('text', 'accent-bg'); ok('bg', 'text'); ok('accent', 'bg'); ok('accent', 'sheet');
    for (const k of ['good', 'warn', 'bad']) { ok(k, `${k}-bg`); ok(k, 'bg'); ok(k, 'sheet'); }
    ok('muted', 'card2'); // the "Not on the board" tag
    ok('brand', 'bg', 3); ok('line2', 'bg', 1.3);
  }
  const LAB = require('../../../lab');
  const lab = LAB.get('mislaid');
  assert.ok(lab, 'Mislaid is in lab.js');
  assert.deepStrictEqual([lab.dropped, lab.status, lab.onAsk, LAB.APPS.indexOf(lab) + 1], ['2026-12-23', 'testing', undefined, 101]);
  assert.deepStrictEqual([lab.color, lab.color2, light.brand], ['#58003e', '#18828c', '#58003e']);
  assert.ok(ratio('#ffffff', lab.color) >= 4.5 && ratio('#ffffff', lab.color2) >= 4.5, 'the lab card colours hold white text');
  // 20+ from each card whose own test demands 20 of every other card, and
  // 12.1+ from every other card that existed when Mislaid dropped: these
  // are the farthest there were. A later card answers for its own distance.
  const STRICT = ['snug', 'ladle', 'spotted', 'reset', 'trek', 'stars', 'punch', 'arrivals', 'baste', 'doorbuster'];
  const mineAt = LAB.APPS.indexOf(lab);
  const VS = String.fromCharCode(0xFE0F);
  LAB.APPS.forEach((a, i) => {
    if (a.slug === 'mislaid') return;
    assert.notStrictEqual(a.emoji.split(VS).join(''), lab.emoji.split(VS).join(''), `${a.slug} has the same emoji`);
    if (i > mineAt) return;
    const min = STRICT.includes(a.slug) ? 20 : 12.1;
    for (const c of [a.color, a.color2]) for (const mine of [lab.color, lab.color2]) assert.ok(labDist(mine, c) >= min, `${mine} is ${labDist(mine, c).toFixed(1)} from ${a.slug}'s ${c}`);
  });
  // What the comment in lab.js says was measured.
  const wf = [LAB.get('waterfall').color, LAB.get('waterfall').color2];
  assert.ok(wf.some((c) => labDist(lab.color, c).toFixed(2) === '12.38'));
  assert.ok(wf.some((c) => labDist(lab.color2, c).toFixed(2) === '12.17'));
  assert.deepStrictEqual([ratio('#ffffff', lab.color).toFixed(2), ratio('#ffffff', lab.color2).toFixed(2)], ['14.15', '4.55']);
  assert.strictEqual(lab.features.length, 4);
  assert.ok(read('public/icon.svg').includes(lab.color));
  // Targets.
  assert.match(css, /\.btn \{[^}]*min-height: 48px/); assert.match(css, /\.btn\.small \{[^}]*min-height: 44px/);
  assert.match(css, /\.tabbar button \{[^}]*min-height: 48px/); assert.match(css, /\.input \{[^}]*min-height: 48px/);
  assert.match(css, /\.link-btn \{[^}]*min-height: 44px/); assert.match(css, /\.tk \{[^}]*min-height: 64px/);
  assert.match(css, /\.gbtn \{[^}]*min-height: 44px/); assert.match(css, /\.check \{[^}]*min-height: 48px/);
  assert.match(css, /body \{[^}]*overflow-x: hidden/);
  // Motion: every animation and transition sits inside the no-preference block.
  const start = css.indexOf('@media (prefers-reduced-motion: no-preference)');
  const end = css.indexOf('@media print');
  assert.ok(start > 0 && end > start);
  const outside = css.slice(0, start) + css.slice(end);
  assert.ok(!/\b(animation|transition)\s*:/.test(outside) && !/@keyframes/.test(outside), 'motion outside the no-preference block');
  assert.ok(!/gradient\(/.test(css) && !/@import|url\(/.test(css), 'no gradients, nothing fetched');
  assert.ok(!/font-family:/.test(css), 'system fonts only');
  // Nothing left over from the app this one's scaffold came from (the
  // store's own comments talk about its queue of transactions).
  for (const f of ['public/app.css', 'public/app.js', 'public/index.html', 'public/mislaid-core.js', 'public/demo.js', 'public/manifest.webmanifest', 'public/icon.svg', 'server.js', 'lib/lists.js', 'lib/store.js', 'package.json']) {
    const text = f === 'lib/store.js' ? read(f).replace(/queue/gi, '') : read(f);
    assert.ok(!/nextup|\bqueued?\b|\btickets?\b|barber|now serving|3c444e|\.bns\b|\.big-n|newday|walk-in|take a number/i.test(text), `${f} still talks about the app it was built from`);
  }
});

test('the page’s promises: no inline script, handler or style attribute anywhere; every script and style is this app’s own and relative; the verify banner is wired; the staff key travels in a header and leaves the address bar while the board’s key stays so the page can be reloaded; the public page stores nothing, has nothing to press and never reads a description; every word typed is escaped; every button the page draws has a handler, every form a reader, and every action it sends has a rule', () => {
  const html = read('public/index.html');
  assert.ok(!/<script(?![^>]*\bsrc=)/i.test(html), 'an inline script');
  assert.ok(!/\son[a-z]+\s*=/i.test(html) && !/\sstyle\s*=/i.test(html) && !/<style/i.test(html));
  const srcs = [...html.matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]);
  assert.deepStrictEqual(srcs, ['mislaid-core.js', 'demo.js', 'verify-banner.js', 'app.js']);
  assert.ok(html.includes('<script src="verify-banner.js" data-mount="api/auth" defer></script>'));
  for (const m of html.replace(/<!-- lab:og[\s\S]*?\/lab:og -->/, '').matchAll(/(?:href|src)="([^"]+)"/g)) assert.ok(!/^(https?:)?\/\//.test(m[1]) && !m[1].startsWith('/'), `${m[1]} is not relative`);
  for (const f of [...srcs, 'app.css', 'icon.svg', 'manifest.webmanifest']) assert.ok(fs.existsSync(path.join(ROOT, 'public', f)), `${f} does not exist`);
  const js = read('public/app.js');
  assert.ok(!/style\s*=|\.style\.|setAttribute\('style|\son[a-z]+=|<script/i.test(js), 'the page writes a style or a handler');
  assert.ok(!/geolocation|getUserMedia|Notification|navigator\.contacts|eval\(|new Function|MediaRecorder|document\.cookie|type="file"|capture=/.test(js));
  assert.ok(js.includes("const BASE = location.pathname.replace(/[^/]*$/, '');") && js.includes('fetch(BASE + url'));
  assert.ok(!/fetch\(['"]\//.test(js), 'a URL that is not relative to BASE');
  assert.ok(js.includes("if (key) headers['X-Mislaid-Link'] = key;") && js.includes("else if (state.share) headers['X-Mislaid-Link'] = state.share.key;"));
  assert.ok(!/api\/l\/[^`'"]*\.key/.test(js), 'a key is never put in a URL the server sees');
  const open = js.slice(js.indexOf('async function openLink(link)'), js.indexOf('async function takeLink(link)'));
  assert.ok(open.indexOf("history.replaceState(null, '', location.pathname + location.search);") < open.indexOf('await'));
  assert.ok(js.includes("if (out.can !== 'edit') throw"), 'a board key pasted as a staff link opens no book');
  // The board link: read with its own key, nothing kept on the phone.
  const view = js.slice(js.indexOf('async function openView(link)'), js.indexOf('/* ---------------------------------------------------------------- *\n   * The example'));
  assert.ok(view.length > 200 && !/replaceState|ls\.set|setDoc|save\(\)|localStorage/.test(view), 'the public page stores or strips something');
  assert.ok(view.includes("await api('GET', `api/l/${link.id}`, undefined, link.key)"));
  const viewer = js.slice(js.indexOf('function viewerPage()'), js.indexOf('function render()'));
  assert.ok(viewer.length > 100 && !/data-act=/.test(viewer));
  // The board draws a kind and a time: nothing in it reads a description, a place or an id.
  const board = js.slice(js.indexOf('function boardHtml(g)'), js.indexOf('function boardPage(p)'));
  assert.ok(board.length > 100 && !/\.desc|\.spot|\.id\b|itemsOf|data-act=|<form/.test(board), 'the board reads more than a kind and a time');
  // Everything typed is escaped where it is drawn.
  for (const raw of ['>${state.doc.title}<', '>${g.title}<', '${it.desc}', '${it.spot}', '${s.name}<', '${g.claim}', '"${state.doc.title}"', '"${state.doc.claim}"', '>${s}<']) assert.ok(!js.includes(raw), `${raw} is drawn unescaped`);
  assert.ok(js.includes('value="${esc(state.doc.claim)}"') && js.includes('<div class="d">${esc(it.desc)}</div>'));
  // An answer that arrives after the page moved on (the example opened) is dropped.
  assert.strictEqual((js.match(/if \(state\.share !== sh\) return/g) || []).length, 4);
  // Every data-act the page writes has a handler, and every handler is
  // used ("back" and "gone" are written by the one sheet that offers the
  // choices, by name).
  const acts = new Set([...(html + js).matchAll(/data-act="([a-z-]+)"/g)].map((m) => m[1]));
  assert.ok(js.includes("chooseSheet(it, 'back', ") && js.includes("chooseSheet(it, 'gone', ") && js.includes('data-act="${act}" data-id="${it.id}" data-how="${x.id}"'));
  acts.add('back'); acts.add('gone');
  const block = js.slice(js.indexOf('const acts = {'), js.indexOf("document.addEventListener('click'"));
  const handled = new Set([...block.matchAll(/^ {4}(?:async )?'?([a-z-]+)'?\(/gm)].map((m) => m[1]));
  assert.ok(acts.size >= 27, String(acts.size));
  for (const a of acts) assert.ok(handled.has(a), `nothing handles data-act="${a}"`);
  for (const a of handled) assert.ok(acts.has(a), `a handler nothing calls: ${a}`);
  const forms = new Set([...js.matchAll(/data-form="([a-z]+)"/g)].map((m) => m[1]));
  assert.deepStrictEqual([...forms].sort(), ['details', 'item']);
  assert.ok(js.includes('const forms = { item: submitItem, details: submitDetails };'));
  // Every action the page sends is one the door knows - and it sends them all.
  const core = read('public/mislaid-core.js');
  const sent = new Set([...js.matchAll(/\{ t: '([a-z]+)'/g)].map((m) => m[1]));
  assert.deepStrictEqual([...sent].sort(), ['back', 'clear', 'details', 'gone', 'item', 'undo', 'unitem']);
  assert.deepStrictEqual([...new Set([...core.matchAll(/a\.t === '([a-z]+)'/g)].map((m) => m[1]))].sort(), [...sent].sort(), 'a rule the page never uses, or the other way round');
  const tabs = [...html.matchAll(/data-act="tab" data-tab="([a-z]+)"/g)].map((m) => m[1]);
  assert.deepStrictEqual(tabs, ['held', 'log', 'board', 'more', 'held', 'log', 'board', 'more']);
  assert.ok(js.includes("state.tab === 'log' ? logPage(p) : state.tab === 'board' ? boardPage(p) : state.tab === 'more' ? morePage(p) : heldPage(p)"));
  // Every class the page writes exists in the stylesheet.
  const css = read('public/app.css');
  const classes = new Set([...js.matchAll(/class="([a-z0-9 -]+)"/g)].flatMap((m) => m[1].split(' ')).filter(Boolean));
  assert.ok(classes.size >= 45, String(classes.size));
  for (const c of [...classes, 'sheet', 'toast', 'tabbar', 'topnav']) assert.ok(new RegExp(`\\.${c}[ .{:,\\[>+]`).test(css), `.${c} has no style`);
  // A button says which thing it is to someone who cannot see the row.
  assert.ok(js.includes('aria-label="More for ${esc(kindLabel(it.kind))}: ${esc(it.desc)}"') && js.includes('<span class="vh">${esc(kindLabel(it.kind))}: </span>Hand back'));
  // A new thing's kind decides whether the board box starts ticked.
  assert.ok(js.includes("if (f && !f.dataset.id) f.elements.pub.checked = !Core.kindOf(e.target.value).quiet;"));
  const man = JSON.parse(read('public/manifest.webmanifest'));
  assert.deepStrictEqual([man.start_url, man.name], ['./', 'Mislaid']);
});

test('the copy and the switches: no model is called and none is claimed; the page says what is kept, that the board is never sent a description, that it contacts nobody, and that it counts days and does not know the law; the memory switch is refused on Cloud Run; the notes carry no address or session link', () => {
  const pkg = JSON.parse(read('package.json'));
  assert.deepStrictEqual(Object.keys(pkg.dependencies).sort(), ['@google-cloud/firestore', '@simplewebauthn/server', 'express']);
  assert.ok(pkg.scripts.test.includes('REQUIRE_VERIFIED_FOR_FREE_AI=0') && pkg.scripts.test.includes('MISLAID_MEMORY=1'));
  const server = read('server.js');
  assert.ok(!/anthropic|claude|openai|messages\.create|FAKE_AI|twilio|sendgrid|sms/i.test(server.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '')), 'the server has no model client and sends no messages');
  assert.ok(!/requireBudget|recordUsage/.test(server));
  const page = read('public/app.js') + read('public/index.html');
  assert.ok(page.includes('Free, no sign-in, no AI.') && page.includes('No names, no email, no phone number, no account, no AI, and nothing about who looked.'));
  assert.ok(!/\bAI-powered|smart suggestions|we use AI|powered by|guaranteed|we(’|')ll (text|email|contact)|notif(y|ies)|SMS|legally|compliant|reunite|insur/i.test(page), 'it does not promise what it cannot do');
  assert.ok(page.includes('The board link is never sent a description or a place.') && page.includes('Never the description.'));
  assert.ok(page.includes('Mislaid counts the days you type; it does not know the rules.'));
  assert.ok(page.includes('Mislaid contacts nobody; people look at the board when they like.'));
  assert.ok(page.includes('Never the number or the name on a card.') && page.includes('Don’t type what is printed on a card or an ID'));
  assert.ok(page.includes('Anyone with it can change it - so keep it to staff.') && page.includes('It can only read.'));
  assert.ok(page.includes('Some things are kept off this list, so ask even if yours is not here.'));
  assert.ok(page.includes('deleted 180 days after it was last changed') && page.includes('Until you put it on a link, all of it stays on this phone.'));
  assert.strictEqual(C.LIMITS.keepDays, 180);
  const store = read('lib/store.js');
  assert.ok(store.includes("if (MEMORY && process.env.K_SERVICE)") && store.includes("process.env.MISLAID_COLLECTION_PREFIX"));
  const md = read('CLAUDE.md');
  for (const need of ['No model', '180 days', 'X-Mislaid-Link', 'Not built, on purpose', 'business', '`board(doc)`', 'never a description', 'The same 404', '`quiet`', 'does not know the rules']) assert.ok(md.includes(need), `CLAUDE.md does not mention ${need}`);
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
// The server stands on the afternoon of Wednesday, December 23, 2026.
let tick = 0;
clock.now = () => NOW + (++tick);
const GONE = 'This book isn’t here any more. It may have been deleted, or the link was switched off.';
const H = 'X-Mislaid-Link';
const LIST = (over) => ({ title: 'The Anchor', keep: 14, claim: 'Ask at the bar.', items: { [MID(1)]: { ...PHONE_IT, at: NOW - 2 * HOUR }, [MID(2)]: { ...CARD, at: NOW - HOUR } }, ...(over || {}) });
/** A phone puts its book on a link. `open` is a phone with the staff
 *  link; `look` is anyone with the board link. */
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
const DOC_KEYS = ['claim', 'createdAt', 'id', 'items', 'keep', 'look', 'share', 'title', 'updatedAt', 'v'];
const VIEW_KEYS = ['claim', 'id', 'items', 'keep', 't', 'title'];
const ITEM_KEYS = ['at', 'desc', 'how', 'kind', 'out', 'outAt', 'pub', 'spot'];

test('signed out: the page, its headers and the health check answer; nothing needs an account; an unknown API path is a JSON 404', async () => {
  const c = client();
  const page = await c('GET', '/');
  assert.strictEqual(page.status, 200);
  assert.ok(page.text.includes('<title>Mislaid - the lost property book</title>'));
  assert.strictEqual(page.headers.get('content-security-policy'), "script-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'self' https://strongtechnicalconsulting.com https://www.strongtechnicalconsulting.com");
  assert.strictEqual(page.headers.get('x-content-type-options'), 'nosniff');
  assert.strictEqual(page.headers.get('referrer-policy'), 'no-referrer');
  assert.strictEqual(page.headers.get('x-powered-by'), null);
  for (const f of ['app.js', 'app.css', 'mislaid-core.js', 'demo.js', 'verify-banner.js', 'icon.svg', 'manifest.webmanifest']) assert.strictEqual((await c('GET', `/${f}`)).status, 200, f);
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
  assert.strictEqual((await c('POST', '/api/lists', LIST(), { 'Sec-Fetch-Site': 'same-origin', Origin: base.replace(/\/mislaid$/, '') })).status, 200);
  const sw = await share();
  assert.strictEqual((await client()('DELETE', `/api/l/${sw.id}`, undefined, { [H]: sw.key, 'Sec-Fetch-Site': 'cross-site' })).status, 403);
  assert.strictEqual((await sw.open().get()).status, 200);
});

test('putting a book on a link: no account; the phone sends what it holds and is answered once with the id and two different keys; what is stored is the cleaned book and nothing else that was posted; a full book fits in one request', async () => {
  const c = client();
  const r = await c('POST', '/api/lists', { ...LIST(), share: 'A'.repeat(22), look: 'B'.repeat(22), v: 50, id: 'mine', createdAt: 'x', items: { [MID(1)]: { ...PHONE_IT, owner: 'x', finder: 'y', photo: 'z' } } });
  assert.strictEqual(r.status, 200, r.text);
  assert.ok(C.isListId(r.data.id) && C.isKey(r.data.key) && C.isKey(r.data.look));
  assert.ok(r.data.key !== r.data.look && r.data.key !== 'A'.repeat(22) && r.data.look !== 'B'.repeat(22));
  assert.strictEqual(r.headers.get('cache-control'), 'no-store');
  assert.strictEqual(r.headers.get('x-robots-tag'), 'noindex, nofollow');
  assert.deepStrictEqual(Object.keys(r.data.g).sort(), VIEW_KEYS);
  const doc = await store.get('lists', r.data.id);
  assert.deepStrictEqual(Object.keys(doc).sort(), DOC_KEYS);
  assert.deepStrictEqual([Object.keys(doc.items[MID(1)]).sort(), doc.keep, doc.claim], [ITEM_KEYS, 14, 'Ask at the bar.']);
  assert.strictEqual(r.set.length, 0, 'no cookie is set: the links are the only keys');
  const e = await client()('POST', '/api/lists', {});
  assert.deepStrictEqual([e.status, e.data.g.title, e.data.g.keep, Object.keys(e.data.g.items).length], [200, 'Lost property', 28, 0]);
  const demo = await client()('POST', '/api/lists', C.view(D.make(NOW)));
  assert.deepStrictEqual([demo.status, Object.keys(demo.data.g.items).length, C.plan(demo.data.g, NOW).back], [200, 12, 2]);
  const items = {}; for (let i = 0; i < 300; i++) items[MID(i)] = { kind: 'jewel', desc: 'A description that runs to the full eighty characters it is allowed, and stops..', spot: 'A place of thirty characters..', pub: true, at: NOW, out: 'back', how: 'described', outAt: NOW };
  assert.strictEqual(items[MID(0)].desc.length, 80);
  const max = await client()('POST', '/api/lists', { title: 'x'.repeat(60), claim: 'y'.repeat(80), keep: 180, items });
  assert.deepStrictEqual([max.status, Object.keys(max.data.g.items).length], [200, 300]);
  const bad = await client()('POST', '/api/lists', LIST({ title: `mail me ${['x', 'example.com'].join(AT)}` }));
  assert.deepStrictEqual([bad.status, /email/.test(bad.data.error)], [400, true]);
  assert.strictEqual((await client()('POST', '/api/lists', LIST({ items: { [MID(1)]: { kind: 'phone' } } }))).status, 400);
  assert.strictEqual((await client()('POST', '/api/lists', LIST({ keep: 2 }))).status, 400);
});

test('the board link reads and nothing else: it is sent each shown thing’s kind and hour and never a description, a place, an id or a key - and nothing at all about the card kept off it; asked to change or delete anything it is the same 404 as a wrong link, and nothing moves; the staff link is told the board’s key', async () => {
  const sw = await share();
  const staff = sw.open(), visitor = sw.look();
  const seen = await visitor.get();
  assert.deepStrictEqual([seen.status, Object.keys(seen.data).sort(), seen.data.can, seen.data.g.board, seen.data.g.items], [200, ['can', 'g'], 'view', true, { b1: { kind: 'phone', at: NOW - 2 * HOUR } }]);
  assert.ok(!/cracked|debit|Safe|safe|"desc"|"spot"|"pub"|card|m0000/.test(seen.text) && !seen.text.includes(sw.key) && !seen.text.includes(sw.lookKey), 'a description, a place, an id or a key reached the board');
  assert.deepStrictEqual([seen.data.g.title, seen.data.g.claim], ['The Anchor', 'Ask at the bar.']);
  assert.deepStrictEqual((await visitor.get('?since=1')).data, { same: true, t: '1' });
  const mine = await staff.get();
  assert.deepStrictEqual([Object.keys(mine.data).sort(), mine.data.can, mine.data.look, mine.data.g.items[MID(2)].desc], [['can', 'g', 'look'], 'edit', sw.lookKey, 'Blue debit card']);
  assert.ok(!mine.text.includes(sw.key), 'the staff key itself is never sent back');
  for (const action of [{ t: 'item', id: MID(9), item: KEYS }, { t: 'item', id: MID(2), item: { ...CARD, pub: true } }, { t: 'back', id: MID(1), how: 'described' }, { t: 'gone', id: MID(1), how: 'binned' }, { t: 'undo', id: MID(1) }, { t: 'unitem', id: MID(1) }, { t: 'clear' }, { t: 'details', title: 'Mine now' }, { t: 'nope' }, undefined]) {
    const r = await visitor.act(action);
    assert.deepStrictEqual([r.status, r.data], [404, { error: GONE, code: 'gone' }], JSON.stringify(action));
  }
  assert.deepStrictEqual((await visitor.del()).data, { error: GONE, code: 'gone' });
  const after = (await staff.get()).data.g;
  assert.deepStrictEqual([after.t, Object.keys(after.items).length, after.items[MID(1)].out, after.items[MID(2)].pub], ['1', 2, '', false], 'nothing moved');
  // Staff hand the phone back; the visitor's next read no longer lists it.
  assert.strictEqual((await staff.act({ t: 'back', id: MID(1), how: 'unlocked' })).status, 200);
  const next = await visitor.get('?since=1');
  assert.deepStrictEqual([next.data.g.t, next.data.g.items], ['2', {}]);
  const other = await share();
  assert.strictEqual((await client()('GET', `/api/l/${other.id}`, undefined, { [H]: sw.lookKey })).status, 404);
  assert.deepStrictEqual((await staff.del()).data, { ok: true });
  assert.deepStrictEqual((await visitor.get()).data, { error: GONE, code: 'gone' });
});

test('two staff phones, one book: one logs, the other sees it on its next read; both hand the same thing back and one write is made; it cannot then be moved on until that is undone; the times are the server’s', async () => {
  const sw = await share();
  const a = sw.open(), b = sw.open();
  const first = await b.get();
  assert.deepStrictEqual([first.status, Object.keys(first.data.g.items).length, first.data.g.keep, first.data.g.t], [200, 2, 14, '1']);
  assert.deepStrictEqual((await b.get('?since=1')).data, { same: true, t: '1' });
  const add = await b.act({ t: 'item', id: MID(3), item: { ...KEYS, at: 5, out: 'back', how: 'known', outAt: 5 } });
  assert.deepStrictEqual([add.status, add.data.g.items[MID(3)].at > NOW, add.data.g.items[MID(3)].out, add.data.g.t], [200, true, '', '2'], 'when it was found and whether it has gone are the server’s');
  const [x, y] = await Promise.all([a.act({ t: 'back', id: MID(3), how: 'described' }), b.act({ t: 'back', id: MID(3), how: 'described' })]);
  assert.deepStrictEqual([x.status, y.status], [200, 200]);
  const seen = await b.get('?since=2');
  assert.deepStrictEqual([seen.data.g.t, seen.data.g.items[MID(3)].out, seen.data.g.items[MID(3)].how, seen.data.g.items[MID(3)].outAt > NOW], ['3', 'back', 'described', true], 'one write for the two taps');
  assert.strictEqual((await a.act({ t: 'gone', id: MID(3), how: 'charity' })).status, 400);
  assert.strictEqual((await a.act({ t: 'undo', id: MID(3) })).data.g.items[MID(3)].out, '');
  assert.strictEqual((await b.act({ t: 'gone', id: MID(3), how: 'charity' })).data.g.items[MID(3)].how, 'charity');
  assert.strictEqual((await b.act({ t: 'back', id: MID(77), how: 'described' })).status, 404);
  assert.strictEqual((await a.act({ t: 'item', id: MID(2), item: { ...CARD, spot: 'Office drawer' } })).data.g.items[MID(2)].spot, 'Office drawer');
  const det = await a.act({ t: 'details', title: 'The Anchor, upstairs', keep: 7, claim: 'Ask after 4.' });
  assert.deepStrictEqual([det.data.g.title, det.data.g.keep, det.data.g.claim], ['The Anchor, upstairs', 7, 'Ask after 4.']);
  assert.strictEqual((await a.act({ t: 'details', keep: 3 })).status, 400);
  const cleared = await b.act({ t: 'clear' });
  assert.deepStrictEqual(Object.keys(cleared.data.g.items), [MID(1), MID(2)]);
  assert.strictEqual((await a.act({ t: 'unitem', id: MID(2) })).data.g.items[MID(2)], undefined);
  assert.strictEqual((await a.act({ t: 'nope' })).status, 400);
  assert.strictEqual((await a.act(undefined)).status, 400);
});

test('many taps at once: twenty phones each log something at the same moment and all twenty are in the book; the same thing sent twenty times is logged once; twenty identical hand-backs write once', async () => {
  const sw = await share();
  const adds = await Promise.all(Array.from({ length: 20 }, (_, i) => sw.open().act({ t: 'item', id: MID(100 + i), item: { ...KEYS, desc: `Keys ${i}` } })));
  assert.ok(adds.every((r) => r.status === 200), adds.map((r) => r.status).join());
  const g = (await sw.open().get()).data.g;
  assert.deepStrictEqual([Object.keys(g.items).length, g.t], [22, '21']);
  const same = await Promise.all(Array.from({ length: 20 }, () => sw.open().act({ t: 'item', id: MID(500), item: KEYS })));
  assert.ok(same.every((r) => r.status === 200));
  const backs = await Promise.all(Array.from({ length: 20 }, () => sw.open().act({ t: 'back', id: MID(1), how: 'id' })));
  assert.ok(backs.every((r) => r.status === 200));
  const g2 = (await sw.open().get()).data.g;
  assert.deepStrictEqual([Object.keys(g2.items).length, g2.items[MID(1)].out, g2.t], [23, 'back', '23'], 'two writes, not forty');
  // Without the queue the same adds lose rows - the queue is what keeps them.
  const lid = G.newListId();
  await store.set('lists', lid, { items: {}, v: 1 });
  await Promise.all([1, 2, 3].map((i) => store._unsafeUpdate('lists', lid, (cur) => ({ ...cur, items: { ...cur.items, [MID(i)]: 1 } }))));
  assert.ok(Object.keys((await store.get('lists', lid)).items).length < 3);
});

test('the same 404, word for word, for an id that never was, a malformed one, a wrong key, no key, another book’s key of either kind and a book that was deleted - on every route', async () => {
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
    const r = await c(m, p, m === 'POST' ? { action: { t: 'unitem', id: MID(1) } } : undefined, h);
    assert.deepStrictEqual([r.status, r.data], [404, { error: GONE, code: 'gone' }], `${m} ${p}`);
  }
  assert.strictEqual(Object.keys((await sw.open().get()).data.g.items).length, 2, 'nothing was changed by any of it');
  const a = sw.open(), b = sw.open();
  assert.deepStrictEqual((await a.del()).data, { ok: true });
  assert.deepStrictEqual((await b.get()).data, { error: GONE, code: 'gone' });
  assert.deepStrictEqual((await b.act({ t: 'clear' })).data, { error: GONE, code: 'gone' });
  assert.strictEqual(await store.get('lists', sw.id), null);
  assert.strictEqual((await other.open().get()).status, 200);
});

test('a book on a link is deleted by the read that finds it 180 days after its last change - a board’s read included - and a change starts the 180 days again', async () => {
  const sw = await share();
  const p = sw.open(), visitor = sw.look();
  const real = clock.now;
  try {
    clock.now = () => NOW + 179 * DAY;
    assert.strictEqual((await visitor.get()).status, 200);
    assert.strictEqual((await p.act({ t: 'details', title: 'Still here' })).status, 200);
    clock.now = () => NOW + 358 * DAY;
    assert.strictEqual((await visitor.get()).status, 200, 'kept: it changed on day 179; reading does not reset it');
    clock.now = () => NOW + 360 * DAY;
    assert.deepStrictEqual((await visitor.get()).data, { error: GONE, code: 'gone' });
    assert.strictEqual(await store.get('lists', sw.id), null, 'and it is really gone');
  } finally { clock.now = real; }
});

test('the limiters: ten books on a link an hour from one address; thirty distinct wrong ids or keys and an address waits, even with the right one - while a board left open on a book that was switched off is not guessing', async () => {
  const c = client('203.0.113.9');
  for (let i = 0; i < LIMITS.listsPerIp; i++) assert.strictEqual((await c('POST', '/api/lists', {})).status, 200);
  const over = await c('POST', '/api/lists', {});
  assert.deepStrictEqual([over.status, /10 books put on a link/.test(over.data.error)], [429, true]);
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

test('hostile input: a huge body is a 413, broken JSON a 400, markup, addresses and card numbers never get in, ids, kinds and proofs that look like object keys do nothing, and nothing the server did not mean to say is said', async () => {
  const sw = await share();
  const p = sw.open();
  const big = await p.c('POST', `/api/l/${sw.id}/act`, JSON.stringify({ action: { t: 'details', title: 'x'.repeat(140000) } }), { [H]: sw.key });
  assert.deepStrictEqual([big.status, big.data.error], [413, 'That is too much to send at once.']);
  const broken = await p.c('POST', `/api/l/${sw.id}/act`, '{"action": ', { [H]: sw.key });
  assert.deepStrictEqual([broken.status, broken.data.error], [400, 'That request could not be read.']);
  for (const text of ['<script>alert(1)</script>', `me${AT}example.com`, 'http://x.example/y', PHONE, `${RLO}<b>`]) {
    for (const action of [{ t: 'item', id: MID(9), item: { ...KEYS, desc: text } }, { t: 'item', id: MID(9), item: { ...KEYS, spot: text } }, { t: 'item', id: MID(1), item: { ...PHONE_IT, desc: text } }, { t: 'item', id: MID(9), item: { ...KEYS, kind: text } }, { t: 'details', title: text }, { t: 'details', claim: text }]) {
      const r = await p.act(action);
      assert.strictEqual(r.status, 400, `${action.t}: ${text}`);
      assert.ok(!r.text.includes('<script>'));
    }
  }
  for (const id of ['__proto__', 'constructor', 'items', 'title', `${MID(1)}.out`, '', null, 5, { a: 1 }]) {
    assert.strictEqual((await p.act({ t: 'item', id, item: KEYS })).status, 400);
    assert.strictEqual((await p.act({ t: 'unitem', id })).status, 200);
    for (const t of ['back', 'gone', 'undo']) assert.strictEqual((await p.act({ t, id, how: 'described' })).status, 404, `${t} ${JSON.stringify(id)}`);
    assert.strictEqual((await p.act({ t: 'back', id: MID(1), how: id })).status, 400);
    assert.strictEqual((await p.act({ t: 'gone', id: MID(1), how: id })).status, 400);
    assert.strictEqual((await p.act({ t: 'item', id: MID(9), item: { ...KEYS, kind: id } })).status, 400);
  }
  const g = (await p.get()).data.g;
  assert.deepStrictEqual([Object.keys(g.items).sort(), g.items[MID(1)].out, g.items[MID(1)].desc, g.title, g.keep, g.t], [[MID(1), MID(2)], '', 'Black, cracked corner', 'The Anchor', 14, '1']);
  assert.strictEqual(({}).polluted, undefined);
  const real = store.transactKeys;
  store.transactKeys = async () => { throw new Error('secret detail at /srv/app'); };
  const quiet = console.error; console.error = () => {};
  try {
    const r = await p.act({ t: 'back', id: MID(1), how: 'described' });
    assert.deepStrictEqual([r.status, r.data], [500, { error: 'Could not save that.' }]);
  } finally { store.transactKeys = real; console.error = quiet; }
});

test('the shared account is mounted like every lab app’s - and nothing in Mislaid asks for it or spends from it', async () => {
  const c = client();
  const r = await c('POST', '/api/auth/register', { email: ['wren', 'example.com'].join(AT), password: 'a long enough password' });
  assert.strictEqual(r.status, 200, r.text);
  assert.strictEqual((await c('GET', '/api/auth/me')).data.signedIn, true);
  const sw = await share(undefined, c);
  assert.strictEqual((await c('GET', `/api/l/${sw.id}`)).status, 404, 'being signed in opens nothing');
  assert.strictEqual((await sw.open().get()).status, 200);
  assert.ok(identityStore);
});

test('what the store holds: books on a link and nothing else - a name, the settings, the items and the two keys; no owner’s or finder’s name, no phone number, no address of any kind, no account id, no cookie, and nothing about who looked at the board', async () => {
  const c = client();
  await c('POST', '/api/auth/register', { email: ['ivo', 'example.com'].join(AT), password: 'a long enough password' });
  const sw = await share(undefined, c);
  await sw.open(c).act({ t: 'item', id: MID(3), item: { ...KEYS, owner: 'Bea', finder: 'Ivo', phone: 'x' } });
  await sw.open(c).act({ t: 'back', id: MID(3), how: 'known', to: 'Bea', by: 'Ivo' });
  for (let i = 0; i < 5; i++) await sw.look().get();
  const all = JSON.parse(store._dump());
  assert.deepStrictEqual(all.map((x) => x[0]), ['lists']);
  const dump = store._dump();
  assert.ok(!dump.includes('example.com') && !dump.includes(c.ip), 'no address of either kind');
  assert.ok(!/"(owner|finder|phone|to|by|views|seen|ip|ua)":|"Ivo"|"Bea"/.test(dump));
  const doc = await store.get('lists', sw.id);
  assert.deepStrictEqual(Object.keys(doc).sort(), DOC_KEYS);
  assert.deepStrictEqual([doc.share, doc.look, doc.v, Object.keys(doc.items[MID(3)]).sort()], [sw.key, sw.lookKey, 3, ITEM_KEYS], 'five visitors looked and nothing was written');
});

/* ---------------- run ---------------- */

(async () => {
  const hostApp = express();
  hostApp.set('trust proxy', 1);
  hostApp.disable('x-powered-by');
  hostApp.use('/mislaid', app);
  const server = http.createServer(hostApp).listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/mislaid`;
  let failed = 0;
  for (const t of tests) {
    try { await t.fn(); console.log(`  ok  ${t.name}`); } catch (err) { failed++; console.log(`  FAIL ${t.name}\n       ${err.stack.split('\n').slice(0, 8).join('\n       ')}`); }
  }
  server.close();
  console.log(`\n${tests.length - failed}/${tests.length} passed`);
  process.exit(failed ? 1 : 0);
})();
