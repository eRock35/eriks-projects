// The rules first (text, ids and the link, a dish, the door, doubles, where
// the dinner stands, the example), then the look, the page's promises and
// the copy, then end to end against the memory store:
//   PLATTER_MEMORY=1 node test/run.js   (or `npm test`)
//
// The HTTP half drives the real Express app mounted under /platter, the
// way the lab mounts it, so the parser, the headers and the limiters run
// as deployed. The server's clock is stood on one day (`clock.now`). Every
// name here is made up; phone numbers are built from pieces so no file
// carries one.

const assert = require('assert');
const fs = require('fs');
const http = require('http');
const path = require('path');
const express = require('express');

if (process.env.PLATTER_MEMORY !== '1') {
  console.error('run with PLATTER_MEMORY=1');
  process.exit(1);
}

const { app, store, identityStore, clock, LIMITS } = require('../server');
const C = require('../public/platter-core');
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

/* A dinner built by hand for the rules. */
const NOW = Date.parse('2026-12-22T19:00:00Z');
const PID = (n) => `p${String(n).padStart(8, '0')}`;
let seq = 0;
const ctx = () => ({ now: NOW + (++seq) * 1000 });
const blank = () => ({ title: 'Dinner', v: 0, want: {}, dishes: {} });
const apply = (doc, action) => { const c = C.act(doc, action, ctx()); return C.changed(c) ? C.patch(doc, c) : doc; };
const TURKEY = { name: 'Turkey', who: 'Jo', course: 'main', gf: true };
const SPUDS = { name: 'Roast potatoes', who: 'Sam', course: 'side', vgn: true, gf: true };
const PIE = { name: 'Pecan pie', who: 'Priya', course: 'dessert', veg: true, nuts: true };
/** Jo's turkey; roast potatoes from Sam AND from Leo; Priya's pecan pie;
 *  Sam's wine. The host hopes for two mains, two sides, a dessert and two
 *  drinks. */
function table() {
  let d = apply(blank(), { t: 'want', want: { main: 2, side: 2, dessert: 1, drink: 2 } });
  d = apply(d, { t: 'dish', id: PID(1), dish: TURKEY });
  d = apply(d, { t: 'dish', id: PID(2), dish: SPUDS });
  d = apply(d, { t: 'dish', id: PID(3), dish: { name: 'roast potato!', who: 'leo', course: 'side', veg: true } });
  d = apply(d, { t: 'dish', id: PID(4), dish: PIE });
  d = apply(d, { t: 'dish', id: PID(5), dish: { name: 'Red wine', who: 'SAM', course: 'drink', vgn: true } });
  return d;
}
const NO_WANT = { nibbles: 0, main: 0, side: 0, dessert: 0, drink: 0, other: 0 };

test('text: what a dish is, a first name and the dinner’s name - cleaned to one line and a length; an email address, a link, a phone number and markup are refused with a reason, never quietly changed', () => {
  assert.deepStrictEqual(C.cleanDish({ name: '  Roast   potatoes \n', who: ` Sam${RLO}${ZW} `, course: 'side' }, 1), { name: 'Roast potatoes', who: 'Sam', course: 'side', veg: false, vgn: false, gf: false, nuts: false, at: 1 });
  for (const field of ['name', 'who']) {
    const f = (v) => C.cleanDish({ ...TURKEY, [field]: v }, 1);
    throwsWith(() => f(`a${AT}b.example`), 400, /email/);
    throwsWith(() => f(`a${FW_AT}b`), 400);
    throwsWith(() => f('www.x.example'), 400, /link/i);
    throwsWith(() => f(PHONE), 400);
    throwsWith(() => f('<b>x</b>'), 400, /No < or >/);
  }
  throwsWith(() => C.cleanTitle(`x${AT}y.example`), 400);
  throwsWith(() => C.cleanTitle('x'.repeat(61)), 400);
  throwsWith(() => C.cleanDish({ ...TURKEY, name: 'x'.repeat(41) }, 1), 400);
  throwsWith(() => C.cleanDish({ ...TURKEY, who: 'x'.repeat(25) }, 1), 400);
  assert.deepStrictEqual([C.cleanTitle(undefined), C.fold('  Grandma  JO ')], ['', 'grandma jo']);
});

test('ids and the link: a dish’s id is safe as a key inside a document; the link is an id and a key and nothing else', () => {
  assert.ok(C.isDishId('p0123abcd'));
  for (const bad of ['p0123abc', 'p0123abcde', 'P0123ABCD', 's0123abcd', 'p0123abc.', '__proto__', '', null, 5]) assert.ok(!C.isDishId(bad), String(bad));
  const id = G.newListId(), key = G.newKey();
  assert.ok(C.isListId(id) && C.isKey(key) && !C.isKey(id) && !C.isListId(key));
  assert.deepStrictEqual(C.parseLink(`${id}.${key}`), { id, key });
  for (const bad of [`${id}.${key}x`, `${id}${key}`, `${id}.`, `.${key}`, '', null]) assert.strictEqual(C.parseLink(bad), null);
  assert.notStrictEqual(G.newKey(), G.newKey());
});

test('a dish: what it is, who is bringing it and its course are needed; four ticks that hold only a real true, and vegan is also vegetarian; nothing else posted is kept; six courses', () => {
  assert.deepStrictEqual(C.cleanDish({ ...TURKEY, veg: 'yes', nuts: 1, serves: 8, recipe: 'x', at: 99 }, 7), { name: 'Turkey', who: 'Jo', course: 'main', veg: false, vgn: false, gf: true, nuts: false, at: 7 });
  assert.deepStrictEqual([C.cleanDish(SPUDS, 1).veg, C.cleanDish(SPUDS, 1).vgn], [true, true]);
  throwsWith(() => C.cleanDish({ who: 'Jo', course: 'main' }, 1), 400, /What are you bringing/);
  throwsWith(() => C.cleanDish({ name: 'Turkey', course: 'main' }, 1), 400, /Who is bringing it/);
  throwsWith(() => C.cleanDish({ name: 'Turkey', who: 'Jo' }, 1), 400, /Which course/);
  for (const course of ['mains', 'MAIN', '__proto__', 'constructor', '', null, 2, {}]) throwsWith(() => C.cleanDish({ ...TURKEY, course }, 1), 400, /Which course/);
  throwsWith(() => C.cleanDish({ name: {}, who: 'Jo', course: 'main' }, 1), 400);
  throwsWith(() => C.cleanDish(null, 1), 400);
  assert.deepStrictEqual(C.COURSES.map((c) => c.id), ['nibbles', 'main', 'side', 'dessert', 'drink', 'other']);
  assert.deepStrictEqual(C.TAGS.map((t) => t.id), ['veg', 'vgn', 'gf', 'nuts']);
  // A damaged document still reads.
  assert.deepStrictEqual(C.dishesOf({ dishes: { nope: TURKEY, [PID(1)]: null, [PID(2)]: { name: '', who: 'Jo', course: 'main' }, [PID(3)]: { name: 'Ham', who: 'Jo', course: 'roast' }, [PID(4)]: { name: 'Kale', who: 'Jo', course: 'side', vgn: true, gf: 'true' } } }).map((d) => [d.id, d.veg, d.gf]), [[PID(4), true, false]]);
  assert.deepStrictEqual(C.wantOf({ want: { main: 3, side: -1, dessert: 2.5, drink: '2', other: 13, nope: 4 } }), { ...NO_WANT, main: 3 });
  assert.deepStrictEqual(C.wantOf({ want: 'x' }), NO_WANT);
});

test('one door: a dish goes in once (the same tap twice writes nothing) and is changed in place keeping its place in the order; taking one off; how many of each course is hoped for, 0 to 12, only the courses named; the name; eighty dishes to a dinner', () => {
  let d = table();
  assert.deepStrictEqual(C.dishesOf(d).map((x) => x.name), ['Turkey', 'Roast potatoes', 'roast potato!', 'Pecan pie', 'Red wine']);
  assert.ok(!C.changed(C.act(d, { t: 'dish', id: PID(1), dish: TURKEY }, ctx())));
  const at = d.dishes[PID(1)].at;
  d = apply(d, { t: 'dish', id: PID(1), dish: { ...TURKEY, name: 'Goose', who: 'Dev' } });
  assert.deepStrictEqual(d.dishes[PID(1)], { name: 'Goose', who: 'Dev', course: 'main', veg: false, vgn: false, gf: true, nuts: false, at });
  throwsWith(() => C.act(d, { t: 'dish', id: PID(1), dish: { ...TURKEY, name: '' } }, ctx()), 400);
  for (const id of ['x', '__proto__', 'dishes', null, 5, `${PID(1)}.veg`]) throwsWith(() => C.act(d, { t: 'dish', id, dish: TURKEY }, ctx()), 400);
  d = apply(d, { t: 'undish', id: PID(3) });
  assert.ok(d.dishes[PID(3)] === undefined && !C.changed(C.act(d, { t: 'undish', id: PID(3) }, ctx())) && !C.changed(C.act(d, { t: 'undish', id: '__proto__' }, ctx())));
  // What is hoped for.
  assert.deepStrictEqual(C.act(d, { t: 'want', want: { main: 3 } }, ctx()), { set: { 'want.main': 3 }, del: [] });
  assert.ok(!C.changed(C.act(d, { t: 'want', want: { main: 2, side: 2 } }, ctx())));
  assert.deepStrictEqual(C.wantOf(apply(d, { t: 'want', want: { dessert: 0, other: 12 } })), { nibbles: 0, main: 2, side: 2, dessert: 0, drink: 2, other: 12 });
  for (const n of [-1, 13, 1.5, '2', null, {}, true]) throwsWith(() => C.act(d, { t: 'want', want: { main: n } }, ctx()), 400, /How many/);
  for (const k of ['mains', '__proto__x', 'constructor', 'title']) throwsWith(() => C.act(d, { t: 'want', want: { [k]: 1 } }, ctx()), 400, /not a course/);
  for (const w of [null, 'x', [1], undefined]) throwsWith(() => C.act(d, { t: 'want', want: w }, ctx()), 400, /how many of each/);
  assert.deepStrictEqual(C.act(d, { t: 'details', title: ' Christmas  dinner ' }, ctx()).set, { title: 'Christmas dinner' });
  assert.deepStrictEqual(C.act(d, { t: 'details', title: '' }, ctx()).set, {}, 'an empty name is the usual one, which it already has');
  throwsWith(() => C.act(d, { t: 'details', title: '<b>' }, ctx()), 400);
  const full = { ...blank(), dishes: Object.fromEntries(Array.from({ length: 80 }, (_, i) => [PID(i), { ...TURKEY, at: i }])) };
  throwsWith(() => C.act(full, { t: 'dish', id: PID(5000), dish: TURKEY }, ctx()), 400, /80 dishes/);
  assert.ok(C.changed(C.act(full, { t: 'dish', id: PID(5), dish: { ...TURKEY, name: 'Ham' } }, ctx())), 'one already there can still change');
  throwsWith(() => C.act(d, { t: 'nope' }, ctx()), 400);
  throwsWith(() => C.act(d, null, ctx()), 400);
});

test('the same dish twice: "Roast potatoes" and "roast potato!" are one dish, as are pies and pie, berries and berry, sandwiches and sandwich - while roast potatoes and roast parsnips are not', () => {
  const same = [['Roast potatoes', 'roast potato!'], ['Mince pies', 'mince pie'], ['Berries', 'berry'], ['Sandwiches', 'SANDWICH'], ['Cheese  board', 'cheese-board'], ['Pigs in blankets', 'pig in blanket']];
  for (const [a, b] of same) assert.strictEqual(C.gist(a), C.gist(b), `${a} / ${b}`);
  const differ = [['Roast potatoes', 'Roast parsnips'], ['Mash', 'Mashed swede'], ['Trifle', 'Truffles'], ['Red wine', 'White wine']];
  for (const [a, b] of differ) assert.notStrictEqual(C.gist(a), C.gist(b), `${a} / ${b}`);
});

test('where the dinner stands, worked out on every read and never stored: each course against what was hoped for, the gaps, the doubles and who is on them, each person however their name was capitalised, what a vegetarian, a vegan and someone avoiding gluten can eat (drinks apart), what has nuts in, and whether there is a main without meat', () => {
  const p = C.plan(table());
  assert.deepStrictEqual(p.courses.map((c) => [c.id, c.want, c.have, c.short]), [['nibbles', 0, 0, 0], ['main', 2, 1, 1], ['side', 2, 2, 0], ['dessert', 1, 1, 0], ['drink', 2, 1, 1], ['other', 0, 0, 0]]);
  assert.deepStrictEqual([p.gaps.map((c) => c.id), p.short, p.wanted, p.count, p.sorted], [['main', 'drink'], 2, 7, 5, false]);
  assert.deepStrictEqual(p.doubles, [{ name: 'Roast potatoes', who: ['Sam', 'leo'], ids: [PID(2), PID(3)] }]);
  assert.deepStrictEqual(p.courses[2].dishes.map((d) => d.doubled), [true, true]);
  assert.strictEqual(p.courses[1].dishes[0].doubled, false);
  assert.deepStrictEqual(p.people.map((x) => [x.name, x.dishes.length]), [['Jo', 1], ['Sam', 2], ['leo', 1], ['Priya', 1]]);
  assert.deepStrictEqual(p.names, ['Jo', 'Sam', 'leo', 'Priya']);
  assert.deepStrictEqual(p.eats, { veg: 3, vgn: 1, gf: 2, nuts: ['Pecan pie'], of: 4 });
  assert.deepStrictEqual([p.vegMain, p.mains], [false, 1]);
  // A nut roast arrives and someone brings fizz: nothing is short, and there is a main without meat.
  let d = apply(table(), { t: 'dish', id: PID(6), dish: { name: 'Nut roast', who: 'Nell', course: 'main', vgn: true, nuts: true } });
  d = apply(d, { t: 'dish', id: PID(7), dish: { name: 'Fizz', who: 'Nell', course: 'drink' } });
  const q = C.plan(d);
  assert.deepStrictEqual([q.sorted, q.short, q.gaps, q.vegMain, q.eats.nuts, q.eats.of], [true, 0, [], true, ['Pecan pie', 'Nut roast'], 5]);
  // More than was hoped for is not a gap, and never a negative one.
  d = apply(d, { t: 'want', want: { side: 1 } });
  assert.strictEqual(C.plan(d).courses[2].short, 0);
  // Nothing hoped for: nothing is short, and it is not called sorted either.
  const free = C.plan(apply(blank(), { t: 'dish', id: PID(1), dish: TURKEY }));
  assert.deepStrictEqual([free.wanted, free.short, free.sorted, free.doubles], [0, 0, false, []]);
  const empty = C.plan(blank());
  assert.deepStrictEqual([empty.count, empty.sorted, empty.people, empty.eats], [0, false, [], { veg: 0, vgn: 0, gf: 0, nuts: [], of: 0 }]);
  for (const k of ['courses', 'gaps', 'doubles', 'people', 'eats', 'short']) assert.ok(!(k in table()), `${k} is stored`);
});

test('the dinner in words, for the group chat: every course that has a dish or a gap, each dish with who is bringing it, and what is still needed - no ticks, no link', () => {
  const s = C.sayText({ ...table(), title: 'Sunday lunch' });
  assert.strictEqual(s, ['Sunday lunch - who’s bringing what', '', 'Mains:', '- Turkey (Jo)', '- still needed: 1 more', '', 'Sides:', '- Roast potatoes (Sam)', '- roast potato! (leo)', '', 'Desserts:', '- Pecan pie (Priya)', '', 'Drinks:', '- Red wine (SAM)', '- still needed: 1 more'].join('\n'));
  assert.strictEqual(C.sayText(blank()), 'Dinner - who’s bringing what\nNothing yet.');
  assert.ok(!/http|#l=/.test(s));
});

test('what the page is sent: the dinner and its version - never the link key; a dinner on a link is kept 60 days after its last change', () => {
  const v = C.view({ ...table(), id: G.newListId(), share: G.newKey(), v: 7, createdAt: 'x', updatedAt: 'y' });
  assert.deepStrictEqual(Object.keys(v).sort(), ['dishes', 'id', 't', 'title', 'want']);
  assert.strictEqual(v.t, '7');
  assert.ok(!JSON.stringify(v).includes('share'));
  assert.deepStrictEqual(Object.keys(v.dishes[PID(1)]).sort(), ['at', 'course', 'gf', 'name', 'nuts', 'veg', 'vgn', 'who']);
  assert.deepStrictEqual([C.view({ title: 5, dishes: 'x', v: 'x' }).title, C.view({}).t, C.view({}).want], ['Dinner', '0', NO_WANT]);
  assert.ok(!C.expired({ updatedAt: new Date(NOW - 60 * DAY).toISOString() }, NOW));
  assert.ok(C.expired({ updatedAt: new Date(NOW - 60 * DAY - 1).toISOString() }, NOW));
  assert.ok(C.expired({}, NOW) && C.expired({ updatedAt: 'never' }, NOW));
});

test('putting a dinner a phone already holds on a link: its name, what is hoped for and its dishes are cleaned on the way in, and nothing else posted is read', () => {
  const held = C.view(table());
  const d = C.cleanList({ ...held, share: 'x', v: 9, id: 'mine', owner: 'me' }, NOW);
  assert.deepStrictEqual(Object.keys(d).sort(), ['dishes', 'title', 'want']);
  assert.deepStrictEqual([Object.keys(d.dishes).length, d.dishes[PID(2)].veg, d.dishes[PID(4)].nuts, d.want.main, d.dishes[PID(1)].at], [5, true, true, 2, held.dishes[PID(1)].at]);
  assert.deepStrictEqual(C.cleanList({}, NOW), { title: 'Dinner', want: NO_WANT, dishes: {} });
  throwsWith(() => C.cleanList({ dishes: { nope: TURKEY } }, NOW), 400);
  throwsWith(() => C.cleanList({ dishes: { [PID(1)]: { ...TURKEY, name: '<b>' } } }, NOW), 400);
  throwsWith(() => C.cleanList({ dishes: { [PID(1)]: { name: 'Ham', who: 'Jo' } } }, NOW), 400);
  throwsWith(() => C.cleanList({ want: { main: 99 } }, NOW), 400, /How many/);
  throwsWith(() => C.cleanList({ title: `x${AT}y.example` }, NOW), 400);
  throwsWith(() => C.cleanList({ dishes: Object.fromEntries(Array.from({ length: 81 }, (_, i) => [PID(i), TURKEY])) }, NOW), 400, /80 dishes/);
});

test('no clock and no dice in the rules: "now" and every id are handed in', () => {
  const src = read('public/platter-core.js').replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.ok(!/Date\.now|Math\.random|new Date\(|crypto|performance\.now/.test(src));
  assert.strictEqual(C.act(blank(), { t: 'dish', id: PID(1), dish: TURKEY }, { now: 5 }).set[`dishes.${PID(1)}`].at, 5);
  const l = table();
  assert.deepStrictEqual(C.plan(l), C.plan(l));
});

test('the example: built by the same rules with no dice, every name clean; eleven dishes from eight people, three gaps, two people on roast potatoes and no main without meat - so there is something to see', () => {
  const d = D.make();
  assert.deepStrictEqual(D.make(), d);
  assert.deepStrictEqual(C.cleanList(C.view(d), NOW), { title: 'Christmas dinner', want: d.want, dishes: d.dishes });
  const p = C.plan(d);
  assert.deepStrictEqual([p.count, p.wanted, p.short, p.gaps.map((c) => [c.id, c.short]), p.people.length], [11, 15, 5, [['main', 1], ['dessert', 2], ['drink', 2]], 8]);
  assert.deepStrictEqual([p.doubles.map((x) => [x.name, x.who]), p.vegMain, p.eats], [[['Roast potatoes', ['Sam', 'Leo']]], false, { veg: 7, vgn: 5, gf: 7, nuts: ['Sprouts with chestnuts', 'Christmas pudding'], of: 11 }]);
  assert.ok(!/Math\.random|Date\.now|new Date\(/.test(read('public/demo.js')));
});

test('every text colour holds 4.5:1 on its surface in both themes; the lab card’s two colours hold white text, stand 20+ in CIE Lab from the cards that demand it and are the farthest left from every other card (12.4+) and its emoji is on no other card - drop #99 on 2026-12-22; 44px targets; motion only when asked for; no gradients', () => {
  const css = read('public/app.css');
  const tokens = (block) => Object.fromEntries([...block.matchAll(/--([a-z0-9-]+):\s*(#[0-9a-f]{6})/gi)].map((m) => [m[1], m[2].toLowerCase()]));
  const light = tokens(css.slice(css.indexOf(':root {'), css.indexOf('@media (prefers-color-scheme: dark)')));
  const darkBlock = css.slice(css.indexOf(':root[data-theme="dark"]'));
  const dark = tokens(darkBlock.slice(0, darkBlock.indexOf('}')));
  assert.deepStrictEqual(tokens(css.slice(css.indexOf('@media (prefers-color-scheme: dark)'), css.indexOf(':root[data-theme="dark"]'))), dark, 'both dark blocks agree');
  assert.deepStrictEqual([light.bg, dark.bg, light.accent, dark.accent], ['#ffffff', '#000000', '#7400e0', '#d9b8ff']);
  for (const [name, t] of [['light', light], ['dark', dark]]) {
    const ok = (fg, bg, min) => assert.ok(ratio(t[fg], t[bg]) >= (min || 4.5), `${name} ${fg} on ${bg}: ${ratio(t[fg], t[bg]).toFixed(2)}`);
    for (const fg of ['text', 'muted', 'link']) for (const bg of ['bg', 'card2', 'sheet']) ok(fg, bg);
    ok('accent-ink', 'accent'); ok('link', 'accent-bg'); ok('text', 'accent-bg'); ok('bg', 'text'); ok('accent', 'bg'); ok('accent', 'sheet');
    for (const k of ['good', 'warn', 'bad']) { ok(k, `${k}-bg`); ok(k, 'bg'); ok(k, 'sheet'); }
    ok('brand', 'bg', 3); ok('line2', 'bg', 1.3);
  }
  const LAB = require('../../../lab');
  const lab = LAB.get('platter');
  assert.ok(lab, 'Platter is in lab.js');
  assert.deepStrictEqual([lab.dropped, lab.status, lab.onAsk, LAB.APPS.indexOf(lab) + 1], ['2026-12-22', 'testing', undefined, 99]);
  assert.deepStrictEqual([lab.color, lab.color2, light.brand], ['#7400e0', '#000e2c', '#7400e0']);
  assert.ok(ratio('#ffffff', lab.color) >= 4.5 && ratio('#ffffff', lab.color2) >= 4.5, 'the lab card colours hold white text');
  // 20+ from each card whose own test demands 20 of every other card, and
  // 12.4+ from every other card that existed when Platter dropped: these
  // are the farthest there were. A later card answers for its own distance.
  const STRICT = ['snug', 'ladle', 'spotted', 'reset', 'trek', 'stars', 'punch', 'arrivals', 'baste', 'doorbuster'];
  const mineAt = LAB.APPS.indexOf(lab);
  const VS = String.fromCharCode(0xFE0F);
  LAB.APPS.forEach((a, i) => {
    if (a.slug === 'platter') return;
    assert.notStrictEqual(a.emoji.split(VS).join(''), lab.emoji.split(VS).join(''), `${a.slug} has the same emoji`);
    if (i > mineAt) return;
    const min = STRICT.includes(a.slug) ? 20 : 12.4;
    for (const c of [a.color, a.color2]) for (const mine of [lab.color, lab.color2]) assert.ok(labDist(mine, c) >= min, `${mine} is ${labDist(mine, c).toFixed(1)} from ${a.slug}'s ${c}`);
  });
  // What the comment in lab.js says was measured.
  assert.ok([LAB.get('settle').color, LAB.get('settle').color2].some((c) => labDist(lab.color, c).toFixed(2) === '12.44'));
  assert.ok([LAB.get('tieout').color, LAB.get('tieout').color2].some((c) => labDist(lab.color2, c).toFixed(2) === '12.51'));
  assert.deepStrictEqual([ratio('#ffffff', lab.color).toFixed(2), ratio('#ffffff', lab.color2).toFixed(2)], ['7.45', '19.11']);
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
  for (const f of ['public/app.css', 'public/app.js', 'public/index.html', 'public/platter-core.js', 'public/demo.js', 'public/manifest.webmanifest', 'public/icon.svg', 'server.js', 'lib/lists.js', 'lib/store.js', 'package.json']) assert.ok(!/stashed|\bgifts?\b|\bpresents?\b|hiding place|\bwrapped\b|c6004a|\.mk\b|\bspots?\b|\bungift\b/i.test(read(f)), `${f} still talks about the app it was built from`);
});

test('the page’s promises: no inline script, handler or style attribute anywhere; every script and style is this app’s own and relative; the verify banner is wired; the link’s key travels in a header and leaves the address bar; every name is escaped; every button the page draws has a handler, every form a reader, and every action it sends has a rule', () => {
  const html = read('public/index.html');
  assert.ok(!/<script(?![^>]*\bsrc=)/i.test(html), 'an inline script');
  assert.ok(!/\son[a-z]+\s*=/i.test(html) && !/\sstyle\s*=/i.test(html) && !/<style/i.test(html));
  const srcs = [...html.matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]);
  assert.deepStrictEqual(srcs, ['platter-core.js', 'demo.js', 'verify-banner.js', 'app.js']);
  assert.ok(html.includes('<script src="verify-banner.js" data-mount="api/auth" defer></script>'));
  for (const m of html.replace(/<!-- lab:og[\s\S]*?\/lab:og -->/, '').matchAll(/(?:href|src)="([^"]+)"/g)) assert.ok(!/^(https?:)?\/\//.test(m[1]) && !m[1].startsWith('/'), `${m[1]} is not relative`);
  for (const f of [...srcs, 'app.css', 'icon.svg', 'manifest.webmanifest']) assert.ok(fs.existsSync(path.join(ROOT, 'public', f)), `${f} does not exist`);
  assert.ok(html.includes('<title>Platter - who’s bringing what</title>'));
  const js = read('public/app.js');
  assert.ok(!/style\s*=|\.style\.|setAttribute\('style|\son[a-z]+=|<script/i.test(js), 'the page writes a style or a handler');
  assert.ok(!/geolocation|getUserMedia|Notification|navigator\.contacts|eval\(|new Function|MediaRecorder|document\.cookie/.test(js));
  assert.ok(js.includes("const BASE = location.pathname.replace(/[^/]*$/, '');") && js.includes('fetch(BASE + url'));
  assert.ok(!/fetch\(['"]\//.test(js), 'a URL that is not relative to BASE');
  assert.ok(js.includes("headers['X-Platter-Link'] = state.share.key"));
  assert.ok(js.indexOf("history.replaceState(null, '', location.pathname + location.search);") < js.indexOf('await takeLink(link);'));
  assert.ok(!/api\/l\/[^`'"]*\.key/.test(js), 'the key is never put in a URL the server sees');
  // Everything drawn from the dinner is escaped.
  for (const raw of ['${d.name}<', '>${d.name}', '${d.who}<', '>${d.who}', '${per.name}<', '>${state.doc.title}<', '"${d.name}"', '"${d.who}"', '${g.name}', '${g.who', '${p.eats.nuts.join']) assert.ok(!js.includes(raw), `${raw} is drawn unescaped`);
  // An answer that arrives after the page moved on (the example opened) is dropped.
  assert.strictEqual((js.match(/if \(state\.share !== sh\) return/g) || []).length, 4);
  // Every data-act the page writes has a handler, and every handler is used.
  const acts = new Set([...(html + js).matchAll(/data-act="([a-z-]+)"/g)].map((m) => m[1]));
  const block = js.slice(js.indexOf('const acts = {'), js.indexOf("document.addEventListener('click'"));
  const handled = new Set([...block.matchAll(/^ {4}(?:async )?'?([a-z-]+)'?\(/gm)].map((m) => m[1]));
  assert.ok(acts.size >= 17, String(acts.size));
  for (const a of acts) assert.ok(handled.has(a), `nothing handles data-act="${a}"`);
  for (const a of handled) assert.ok(acts.has(a), `a handler nothing calls: ${a}`);
  const forms = new Set([...js.matchAll(/data-form="([a-z]+)"/g)].map((m) => m[1]));
  assert.deepStrictEqual([...forms].sort(), ['details', 'dish', 'want']);
  assert.ok(js.includes('const forms = { dish: submitDish, want: submitWant, details: submitDetails };'));
  // Every action the page sends is one the door knows - and it sends them all.
  const core = read('public/platter-core.js');
  const sent = new Set([...js.matchAll(/\{ t: '([a-z]+)'/g)].map((m) => m[1]));
  assert.deepStrictEqual([...sent].sort(), ['details', 'dish', 'undish', 'want']);
  for (const t of sent) assert.ok(core.includes(`a.t === '${t}'`), `no rule for ${t}`);
  assert.strictEqual((core.match(/a\.t === '[a-z]+'/g) || []).length, sent.size, 'a rule the page never uses');
  const tabs = [...html.matchAll(/data-act="tab" data-tab="([a-z]+)"/g)].map((m) => m[1]);
  assert.deepStrictEqual(tabs, ['table', 'people', 'more', 'table', 'people', 'more']);
  assert.ok(js.includes("state.tab === 'people' ? peoplePage(p) : state.tab === 'more' ? morePage(p) : tablePage(p)"));
  // Every class the page writes exists in the stylesheet.
  const css = read('public/app.css');
  const classes = new Set([...js.matchAll(/class="([a-z0-9 -]+)"/g)].flatMap((m) => m[1].split(' ')).filter(Boolean));
  assert.ok(classes.size >= 40, String(classes.size));
  for (const c of [...classes, 'short', 'sheet', 'toast', 'tabbar', 'topnav', 'gbtn', 'picks', 'vh']) assert.ok(new RegExp(`\\.${c}[ .{:,\\[>+]`).test(css), `.${c} has no style`);
  assert.ok(js.includes("document.visibilityState === 'visible' && !sheetOpen() && state.tab !== 'more') refresh(true); }, 15000);"));
  const man = JSON.parse(read('public/manifest.webmanifest'));
  assert.deepStrictEqual([man.start_url, man.name], ['./', 'Platter']);
});

test('the copy and the switches: no model is called and none is claimed; the page says what is kept, that a link lets its holder change any dish, and that the ticks about who can eat what are only what the cook said; the memory switch is refused on Cloud Run; the notes carry no address or session link', () => {
  const pkg = JSON.parse(read('package.json'));
  assert.deepStrictEqual(Object.keys(pkg.dependencies).sort(), ['@google-cloud/firestore', '@simplewebauthn/server', 'express']);
  assert.ok(pkg.scripts.test.includes('REQUIRE_VERIFIED_FOR_FREE_AI=0') && pkg.scripts.test.includes('PLATTER_MEMORY=1'));
  const server = read('server.js');
  assert.ok(!/anthropic|claude|openai|messages\.create|FAKE_AI/i.test(server.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '')), 'the server has no model client');
  assert.ok(!/requireBudget|recordUsage/.test(server));
  const page = read('public/app.js') + read('public/index.html');
  assert.ok(page.includes('Free, no sign-in, no AI.') && page.includes('No email, no account, no AI, and nothing about who opened it.'));
  // It is a list of what cooks ticked, and never a promise about anyone's allergy.
  assert.ok(!/\bAI-powered|smart suggestions|we use AI|powered by|guaranteed|allergen|nut-free|\bsafe\b|suitable for|dairy/i.test(page), 'it does not promise a safety it cannot check');
  assert.ok(page.includes('Platter does not check them. If an allergy is serious, ask the cook.'));
  assert.ok(page.includes('The ticks about who can eat what are what the cook said - if an allergy is serious, ask them.'));
  assert.ok(page.includes('Anyone with it can add a dish, and change or remove any dish'));
  assert.ok(page.includes('deleted 60 days after it was last changed') && page.includes('Until you put it on a link, all of it stays on this phone.'));
  assert.strictEqual(C.LIMITS.keepDays, 60);
  const store = read('lib/store.js');
  assert.ok(store.includes("if (MEMORY && process.env.K_SERVICE)") && store.includes("process.env.PLATTER_COLLECTION_PREFIX"));
  const md = read('CLAUDE.md');
  for (const need of ['No model', '60 days', 'X-Platter-Link', 'Not built, on purpose', 'everyday', 'ask the cook', 'Baste', 'Seated', 'Dozen', '`gist`']) assert.ok(md.includes(need), `CLAUDE.md does not mention ${need}`);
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
// The server stands on the evening of Tuesday, December 22, 2026.
let tick = 0;
clock.now = () => NOW + (++tick);
const GONE = 'This dinner isn’t here any more. It may have been deleted, or the link was switched off.';
const H = 'X-Platter-Link';
const LIST = (over) => ({ title: 'Christmas dinner', want: { main: 2 }, dishes: { [PID(1)]: TURKEY, [PID(2)]: SPUDS }, ...(over || {}) });
/** A phone puts its dinner on a link; `open` is any phone that holds the link. */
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
const DOC_KEYS = ['createdAt', 'dishes', 'id', 'share', 'title', 'updatedAt', 'v', 'want'];
const VIEW_KEYS = ['dishes', 'id', 't', 'title', 'want'];
const DISH_KEYS = ['at', 'course', 'gf', 'name', 'nuts', 'veg', 'vgn', 'who'];

test('signed out: the page, its headers and the health check answer; nothing needs an account; an unknown API path is a JSON 404', async () => {
  const c = client();
  const page = await c('GET', '/');
  assert.strictEqual(page.status, 200);
  assert.ok(page.text.includes('<title>Platter - who’s bringing what</title>'));
  assert.strictEqual(page.headers.get('content-security-policy'), "script-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'self' https://strongtechnicalconsulting.com https://www.strongtechnicalconsulting.com");
  assert.strictEqual(page.headers.get('x-content-type-options'), 'nosniff');
  assert.strictEqual(page.headers.get('referrer-policy'), 'no-referrer');
  assert.strictEqual(page.headers.get('x-powered-by'), null);
  for (const f of ['app.js', 'app.css', 'platter-core.js', 'demo.js', 'verify-banner.js', 'icon.svg', 'manifest.webmanifest']) assert.strictEqual((await c('GET', `/${f}`)).status, 200, f);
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
  assert.strictEqual((await c('POST', '/api/lists', LIST(), { 'Sec-Fetch-Site': 'same-origin', Origin: base.replace(/\/platter$/, '') })).status, 200);
  const sw = await share();
  assert.strictEqual((await client()('DELETE', `/api/l/${sw.id}`, undefined, { [H]: sw.key, 'Sec-Fetch-Site': 'cross-site' })).status, 403);
  assert.strictEqual((await sw.open().get()).status, 200);
});

test('putting a dinner on a link: no account; the phone sends what it holds and is answered once with the id and key; what is stored is the cleaned dinner and nothing else that was posted; a full one fits in one request', async () => {
  const c = client();
  const r = await c('POST', '/api/lists', { ...LIST(), share: 'A'.repeat(22), v: 50, id: 'mine', createdAt: 'x', owner: { name: 'x' }, dishes: { [PID(1)]: { ...TURKEY, serves: 8, recipe: 'Brine it' } } });
  assert.strictEqual(r.status, 200, r.text);
  assert.ok(C.isListId(r.data.id) && C.isKey(r.data.key) && r.data.key !== 'A'.repeat(22));
  assert.strictEqual(r.headers.get('cache-control'), 'no-store');
  assert.strictEqual(r.headers.get('x-robots-tag'), 'noindex, nofollow');
  assert.deepStrictEqual(Object.keys(r.data.g).sort(), VIEW_KEYS);
  const doc = await store.get('lists', r.data.id);
  assert.deepStrictEqual(Object.keys(doc).sort(), DOC_KEYS);
  assert.deepStrictEqual(Object.keys(doc.dishes[PID(1)]).sort(), DISH_KEYS);
  assert.strictEqual(r.set.length, 0, 'no cookie is set: the link is the only key');
  const e = await client()('POST', '/api/lists', {});
  assert.deepStrictEqual([e.status, e.data.g.title, Object.keys(e.data.g.dishes).length, e.data.g.want], [200, 'Dinner', 0, NO_WANT]);
  const demo = await client()('POST', '/api/lists', C.view(D.make()));
  assert.deepStrictEqual([demo.status, Object.keys(demo.data.g.dishes).length, demo.data.g.want.side], [200, 11, 5]);
  const dishes = {}; for (let i = 0; i < 80; i++) dishes[PID(i)] = { name: 'A dish whose name runs to forty letters.', who: 'A twenty-four char name', course: 'dessert', veg: true, vgn: true, gf: true, nuts: true };
  const max = await client()('POST', '/api/lists', { title: 'x'.repeat(60), want: { nibbles: 12, main: 12, side: 12, dessert: 12, drink: 12, other: 12 }, dishes });
  assert.deepStrictEqual([max.status, Object.keys(max.data.g.dishes).length], [200, 80]);
  const bad = await client()('POST', '/api/lists', LIST({ title: `mail me ${['x', 'example.com'].join(AT)}` }));
  assert.deepStrictEqual([bad.status, /email/.test(bad.data.error)], [400, true]);
  assert.strictEqual((await client()('POST', '/api/lists', LIST({ dishes: { [PID(1)]: { name: 'Ham' } } }))).status, 400);
  assert.strictEqual((await client()('POST', '/api/lists', LIST({ want: { main: 40 } }))).status, 400);
});

test('a host and a guest, one dinner: the guest opens the link and adds a dish, the host sees it on the next read and changes what is hoped for; "since" answers "same" when nothing moved', async () => {
  const sw = await share();
  const a = sw.open(), b = sw.open();
  const first = await b.get();
  assert.deepStrictEqual([first.status, Object.keys(first.data.g.dishes).length, first.data.g.t, first.data.g.want.main], [200, 2, '1', 2]);
  assert.deepStrictEqual((await b.get('?since=1')).data, { same: true, t: '1' });
  const add = await b.act({ t: 'dish', id: PID(3), dish: PIE });
  assert.deepStrictEqual([add.status, add.data.g.dishes[PID(3)].who, add.data.g.t], [200, 'Priya', '2']);
  assert.strictEqual((await a.act({ t: 'want', want: { dessert: 2 } })).data.g.want.dessert, 2);
  const seen = await b.get('?since=2');
  assert.deepStrictEqual([Object.keys(seen.data.g.dishes).length, seen.data.g.want.dessert, seen.data.g.t], [3, 2, '3']);
  // The same taps again change nothing and the version stays.
  assert.strictEqual((await b.act({ t: 'dish', id: PID(3), dish: PIE })).data.g.t, '3');
  assert.strictEqual((await a.act({ t: 'want', want: { dessert: 2, main: 2 } })).data.g.t, '3');
  // Two people change the same dish: whichever lands second decides, and nothing else is lost.
  await a.act({ t: 'dish', id: PID(2), dish: { ...SPUDS, name: 'Mash' } });
  const moved = await b.act({ t: 'dish', id: PID(2), dish: { ...SPUDS, who: 'Leo' } });
  assert.deepStrictEqual([moved.data.g.dishes[PID(2)].name, moved.data.g.dishes[PID(2)].who], ['Roast potatoes', 'Leo']);
  assert.strictEqual((await b.act({ t: 'details', title: 'Boxing Day' })).data.g.title, 'Boxing Day');
  assert.strictEqual((await a.act({ t: 'undish', id: PID(1) })).data.g.dishes[PID(1)], undefined);
  const p = C.plan((await a.get()).data.g);
  assert.deepStrictEqual([p.count, p.gaps.map((c) => [c.id, c.short]), p.eats.of], [2, [['main', 2], ['dessert', 1]], 2]);
  assert.strictEqual((await a.act({ t: 'nope' })).status, 400);
  assert.strictEqual((await a.act(undefined)).status, 400);
});

test('many taps at once: twenty guests each add a dish at the same moment and all twenty are on the table; the same dish sent twenty times is on once; twenty identical changes write once', async () => {
  const sw = await share();
  const adds = await Promise.all(Array.from({ length: 20 }, (_, i) => sw.open().act({ t: 'dish', id: PID(100 + i), dish: { ...PIE, name: `Pudding ${i}` } })));
  assert.ok(adds.every((r) => r.status === 200), adds.map((r) => r.status).join());
  const g = (await sw.open().get()).data.g;
  assert.deepStrictEqual([Object.keys(g.dishes).length, g.t], [22, '21']);
  const same = await Promise.all(Array.from({ length: 20 }, () => sw.open().act({ t: 'dish', id: PID(500), dish: PIE })));
  assert.ok(same.every((r) => r.status === 200));
  const wants = await Promise.all(Array.from({ length: 20 }, () => sw.open().act({ t: 'want', want: { drink: 4 } })));
  assert.ok(wants.every((r) => r.status === 200));
  const g2 = (await sw.open().get()).data.g;
  assert.deepStrictEqual([Object.keys(g2.dishes).length, g2.want.drink, g2.t], [23, 4, '23'], 'two writes, not forty');
  // Without the queue the same adds lose rows - the queue is what keeps them.
  const lid = G.newListId();
  await store.set('lists', lid, { dishes: {}, v: 1 });
  await Promise.all([1, 2, 3].map((i) => store._unsafeUpdate('lists', lid, (cur) => ({ ...cur, dishes: { ...cur.dishes, [PID(i)]: 1 } }))));
  assert.ok(Object.keys((await store.get('lists', lid)).dishes).length < 3);
});

test('the same 404, word for word, for an id that never was, a malformed one, a wrong key, no key and a dinner that was deleted - on every route', async () => {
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
    const r = await c(m, p, m === 'POST' ? { action: { t: 'undish', id: PID(1) } } : undefined, h);
    assert.deepStrictEqual([r.status, r.data], [404, { error: GONE, code: 'gone' }], `${m} ${p}`);
  }
  assert.strictEqual(Object.keys((await sw.open().get()).data.g.dishes).length, 2, 'nothing was changed by any of it');
  const a = sw.open(), b = sw.open();
  assert.deepStrictEqual((await a.del()).data, { ok: true });
  assert.deepStrictEqual((await b.get()).data, { error: GONE, code: 'gone' });
  assert.deepStrictEqual((await b.act({ t: 'undish', id: PID(1) })).data, { error: GONE, code: 'gone' });
  assert.strictEqual(await store.get('lists', sw.id), null);
  assert.strictEqual((await other.open().get()).status, 200);
});

test('a dinner on a link is deleted by the read that finds it 60 days after its last change, and a change starts the 60 days again', async () => {
  const sw = await share();
  const p = sw.open();
  const real = clock.now;
  try {
    clock.now = () => NOW + 59 * DAY;
    assert.strictEqual((await p.get()).status, 200);
    assert.strictEqual((await p.act({ t: 'details', title: 'Still here' })).status, 200);
    clock.now = () => NOW + 118 * DAY;
    assert.strictEqual((await p.get()).status, 200, 'kept: it changed on day 59');
    clock.now = () => NOW + 120 * DAY;
    assert.deepStrictEqual((await p.get()).data, { error: GONE, code: 'gone' });
    assert.strictEqual(await store.get('lists', sw.id), null, 'and it is really gone');
  } finally { clock.now = real; }
});

test('the limiters: ten dinners on a link an hour from one address; thirty distinct wrong ids or keys and an address waits, even with the right one - while the same dead link asked for again and again is not guessing', async () => {
  const c = client('203.0.113.9');
  for (let i = 0; i < LIMITS.listsPerIp; i++) assert.strictEqual((await c('POST', '/api/lists', {})).status, 200);
  const over = await c('POST', '/api/lists', {});
  assert.deepStrictEqual([over.status, /10 dinners put on a link/.test(over.data.error)], [429, true]);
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

test('hostile input: a huge body is a 413, broken JSON a 400, markup and addresses never get in, ids and courses that look like object keys do nothing, and nothing the server did not mean to say is said', async () => {
  const sw = await share();
  const p = sw.open();
  const big = await p.c('POST', `/api/l/${sw.id}/act`, JSON.stringify({ action: { t: 'details', title: 'x'.repeat(70000) } }), { [H]: sw.key });
  assert.deepStrictEqual([big.status, big.data.error], [413, 'That is too much to send at once.']);
  const broken = await p.c('POST', `/api/l/${sw.id}/act`, '{"action": ', { [H]: sw.key });
  assert.deepStrictEqual([broken.status, broken.data.error], [400, 'That request could not be read.']);
  for (const text of ['<script>alert(1)</script>', `me${AT}example.com`, 'http://x.example/y', PHONE, `${RLO}<b>`]) {
    for (const action of [{ t: 'dish', id: PID(9), dish: { ...PIE, name: text } }, { t: 'dish', id: PID(9), dish: { ...PIE, who: text } }, { t: 'dish', id: PID(1), dish: { ...TURKEY, who: text } }, { t: 'dish', id: PID(9), dish: { ...PIE, course: text } }, { t: 'details', title: text }]) {
      const r = await p.act(action);
      assert.strictEqual(r.status, 400, `${action.t}: ${text}`);
      assert.ok(!r.text.includes('<script>'));
    }
  }
  for (const id of ['__proto__', 'constructor', 'dishes', 'title', `${PID(1)}.veg`, '', null, 5, { a: 1 }]) {
    assert.strictEqual((await p.act({ t: 'dish', id, dish: PIE })).status, 400);
    assert.strictEqual((await p.act({ t: 'undish', id })).status, 200);
    assert.strictEqual((await p.act({ t: 'dish', id: PID(9), dish: { ...PIE, course: id } })).status, 400);
  }
  for (const body of ['{"action":{"t":"want","want":{"__proto__":3}}}', '{"action":{"t":"want","want":{"constructor":3}}}', '{"action":{"t":"want","want":{"main":1e3}}}', '{"action":{"t":"want","want":[3]}}']) {
    assert.strictEqual((await p.c('POST', `/api/l/${sw.id}/act`, body, { [H]: sw.key })).status, 400, body);
  }
  const g = (await p.get()).data.g;
  assert.deepStrictEqual([Object.keys(g.dishes).sort(), g.dishes[PID(1)], g.title, g.want, g.t].map((x) => JSON.stringify(x)), [[PID(1), PID(2)], { name: 'Turkey', who: 'Jo', course: 'main', veg: false, vgn: false, gf: true, nuts: false, at: g.dishes[PID(1)].at }, 'Christmas dinner', { ...NO_WANT, main: 2 }, '1'].map((x) => JSON.stringify(x)));
  assert.strictEqual(({}).polluted, undefined);
  assert.strictEqual(({}).main, undefined);
  const real = store.transactKeys;
  store.transactKeys = async () => { throw new Error('secret detail at /srv/app'); };
  const quiet = console.error; console.error = () => {};
  try {
    const r = await p.act({ t: 'undish', id: PID(1) });
    assert.deepStrictEqual([r.status, r.data], [500, { error: 'Could not save that.' }]);
  } finally { store.transactKeys = real; console.error = quiet; }
});

test('the shared account is mounted like every lab app’s - and nothing in Platter asks for it or spends from it', async () => {
  const c = client();
  const r = await c('POST', '/api/auth/register', { email: ['wren', 'example.com'].join(AT), password: 'a long enough password' });
  assert.strictEqual(r.status, 200, r.text);
  assert.strictEqual((await c('GET', '/api/auth/me')).data.signedIn, true);
  const sw = await share(undefined, c);
  assert.strictEqual((await c('GET', `/api/l/${sw.id}`)).status, 404, 'being signed in opens nothing');
  assert.strictEqual((await sw.open().get()).status, 200);
  assert.ok(identityStore);
});

test('what the store holds: dinners on a link and nothing else - each dish, a first name, its course, four ticks, what is hoped for and the link key; no address of any kind, no account id, no cookie', async () => {
  const c = client();
  await c('POST', '/api/auth/register', { email: ['ivo', 'example.com'].join(AT), password: 'a long enough password' });
  const sw = await share(undefined, c);
  await sw.open(c).act({ t: 'dish', id: PID(3), dish: { ...PIE, serves: 8, by: 'Ivo' } });
  const all = JSON.parse(store._dump());
  assert.deepStrictEqual(all.map((x) => x[0]), ['lists']);
  const dump = store._dump();
  assert.ok(!dump.includes('example.com') && !dump.includes(c.ip), 'no address of either kind');
  assert.ok(!/"serves"|"by"|"recipe"|"ip"|"ua"|"Ivo"/.test(dump));
  const doc = await store.get('lists', sw.id);
  assert.deepStrictEqual(Object.keys(doc).sort(), DOC_KEYS);
  assert.deepStrictEqual([doc.share, doc.v], [sw.key, 2]);
});

/* ---------------- run ---------------- */

(async () => {
  const hostApp = express();
  hostApp.set('trust proxy', 1);
  hostApp.disable('x-powered-by');
  hostApp.use('/platter', app);
  const server = http.createServer(hostApp).listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/platter`;
  let failed = 0;
  for (const t of tests) {
    try { await t.fn(); console.log(`  ok  ${t.name}`); } catch (err) { failed++; console.log(`  FAIL ${t.name}\n       ${err.stack.split('\n').slice(0, 8).join('\n       ')}`); }
  }
  server.close();
  console.log(`\n${tests.length - failed}/${tests.length} passed`);
  process.exit(failed ? 1 : 0);
})();
