// The rules first (text, ids and the link, a present, the door, where
// things stand, the example), then the look, the page's promises and the
// copy, then end to end against the memory store:
//   STASHED_MEMORY=1 node test/run.js   (or `npm test`)
//
// The HTTP half drives the real Express app mounted under /stashed, the
// way the lab mounts it, so the parser, the headers and the limiters run
// as deployed. The server's clock is stood on one day (`clock.now`). Every
// name here is made up; phone numbers are built from pieces so no file
// carries one.

const assert = require('assert');
const fs = require('fs');
const http = require('http');
const path = require('path');
const express = require('express');

if (process.env.STASHED_MEMORY !== '1') {
  console.error('run with STASHED_MEMORY=1');
  process.exit(1);
}

const { app, store, identityStore, clock, LIMITS } = require('../server');
const C = require('../public/stashed-core');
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

/* A list built by hand for the rules. */
const NOW = Date.parse('2026-12-20T19:00:00Z');
const SID = (n) => `s${String(n).padStart(8, '0')}`;
let seq = 0;
const ctx = () => ({ now: NOW + (++seq) * 1000 });
const blank = () => ({ title: 'Presents', v: 0, gifts: {} });
const apply = (doc, action) => { const c = C.act(doc, action, ctx()); return C.changed(c) ? C.patch(doc, c) : doc; };
const SCOOTER = { name: 'Scooter', who: 'Mia', spot: 'The garage' };
const BOOK = { name: 'Book', who: 'mia', spot: 'the garage', w: true };
const LEGO = { name: 'Lego', who: 'Leo', spot: '' };
/** Mia: a scooter and a (wrapped) book in the garage. Leo: Lego, nobody
 *  wrote down where. Grandma: slippers under the bed, wrapped and labelled. */
function list() {
  let d = apply(blank(), { t: 'gift', id: SID(1), gift: SCOOTER });
  d = apply(d, { t: 'gift', id: SID(2), gift: BOOK });
  d = apply(d, { t: 'gift', id: SID(3), gift: LEGO });
  d = apply(d, { t: 'gift', id: SID(4), gift: { name: 'Slippers', who: 'Grandma Jo', spot: 'Under our bed', w: true } });
  d = apply(d, { t: 'tick', id: SID(4), k: 't', on: true });
  return d;
}

test('text: what a present is, a first name, a hiding place and the list’s name - cleaned to one line and a length; an email address, a link, a phone number and markup are refused with a reason, never quietly changed', () => {
  assert.deepStrictEqual(C.cleanGift({ name: '  Roller   skates \n', who: ' Mia ', spot: ` The loft${RLO}${ZW}` }, 1), { name: 'Roller skates', who: 'Mia', spot: 'The loft', w: false, t: false, o: false, at: 1 });
  for (const field of ['name', 'who', 'spot']) {
    const f = (v) => C.cleanGift({ ...SCOOTER, [field]: v }, 1);
    throwsWith(() => f(`a${AT}b.example`), 400, /email/);
    throwsWith(() => f(`a${FW_AT}b`), 400);
    throwsWith(() => f('www.x.example'), 400, /link/i);
    throwsWith(() => f(PHONE), 400);
    throwsWith(() => f('<b>x</b>'), 400, /No < or >/);
  }
  throwsWith(() => C.cleanTitle(`x${AT}y.example`), 400);
  throwsWith(() => C.cleanTitle('x'.repeat(61)), 400);
  throwsWith(() => C.cleanGift({ ...SCOOTER, name: 'x'.repeat(41) }, 1), 400);
  throwsWith(() => C.cleanGift({ ...SCOOTER, who: 'x'.repeat(25) }, 1), 400);
  throwsWith(() => C.cleanGift({ ...SCOOTER, spot: 'x'.repeat(31) }, 1), 400);
  assert.deepStrictEqual([C.cleanTitle(undefined), C.fold('  The  GARAGE ')], ['', 'the garage']);
});

test('ids and the link: a present’s id is safe as a key inside a document; the link is an id and a key and nothing else', () => {
  assert.ok(C.isGiftId('s0123abcd'));
  for (const bad of ['s0123abc', 's0123abcde', 'S0123ABCD', 'g0123abcd', 's0123abc.', '__proto__', '', null, 5]) assert.ok(!C.isGiftId(bad), String(bad));
  const id = G.newListId(), key = G.newKey();
  assert.ok(C.isListId(id) && C.isKey(key) && !C.isKey(id) && !C.isListId(key));
  assert.deepStrictEqual(C.parseLink(`${id}.${key}`), { id, key });
  for (const bad of [`${id}.${key}x`, `${id}${key}`, `${id}.`, `.${key}`, '', null]) assert.strictEqual(C.parseLink(bad), null);
  assert.notStrictEqual(G.newKey(), G.newKey());
});

test('a present: what it is and who it is for are needed, where it is hidden is not; three ticks that hold only a real true; nothing else posted is kept; the usual hiding places are there to tap', () => {
  assert.deepStrictEqual(C.cleanGift({ ...SCOOTER, w: true, t: 'yes', o: 1, price: 40, shop: 'x', at: 99 }, 7), { ...SCOOTER, w: true, t: false, o: false, at: 7 });
  assert.strictEqual(C.cleanGift({ name: 'Lego', who: 'Leo' }, 1).spot, '');
  assert.strictEqual(C.cleanGift({ name: 'Lego', who: 'Leo', spot: null }, 1).spot, '');
  throwsWith(() => C.cleanGift({ who: 'Leo' }, 1), 400, /What is it/);
  throwsWith(() => C.cleanGift({ name: 'Lego' }, 1), 400, /Who is it for/);
  throwsWith(() => C.cleanGift({ name: {}, who: 'Leo' }, 1), 400, /What is it/);
  throwsWith(() => C.cleanGift(null, 1), 400);
  assert.ok(C.SPOTS.length >= 6 && C.SPOTS.every((s) => C.cleanGift({ ...SCOOTER, spot: s }, 1).spot === s));
  assert.deepStrictEqual(C.TICKS, ['w', 't', 'o']);
  // A damaged document still reads.
  assert.deepStrictEqual(C.giftsOf({ gifts: { nope: SCOOTER, [SID(1)]: null, [SID(2)]: { name: '', who: 'Mia' }, [SID(3)]: { name: 'Lego' }, [SID(4)]: { name: 'Kite', who: 'Mia', w: 'true', spot: 5 } } }).map((g) => [g.id, g.w, g.spot]), [[SID(4), false, '']]);
});

test('one door: a present goes in once (the same tap twice writes nothing) and is changed in place keeping its ticks; a new one can arrive already wrapped but never labelled or fetched; moving it to a new hiding place un-fetches it; a hundred and twenty to a list', () => {
  let d = list();
  assert.deepStrictEqual(C.giftsOf(d).map((g) => g.name), ['Scooter', 'Book', 'Lego', 'Slippers']);
  assert.ok(!C.changed(C.act(d, { t: 'gift', id: SID(1), gift: SCOOTER }, ctx())));
  const fresh = C.act(blank(), { t: 'gift', id: SID(9), gift: { ...SCOOTER, w: true, t: true, o: true } }, ctx()).set[`gifts.${SID(9)}`];
  assert.deepStrictEqual([fresh.w, fresh.t, fresh.o], [true, false, false]);
  // Changing what it is keeps its ticks, whatever the page sends for them.
  d = apply(d, { t: 'tick', id: SID(2), k: 'o', on: true });
  const at = d.gifts[SID(2)].at;
  d = apply(d, { t: 'gift', id: SID(2), gift: { name: 'Dinosaur book', who: 'Mia', spot: 'the garage', w: false, t: true, o: false } });
  assert.deepStrictEqual(d.gifts[SID(2)], { name: 'Dinosaur book', who: 'Mia', spot: 'the garage', w: true, t: false, o: true, at });
  // Hidden somewhere else: it is not out any more.
  d = apply(d, { t: 'gift', id: SID(2), gift: { name: 'Dinosaur book', who: 'Mia', spot: 'The loft' } });
  assert.deepStrictEqual([d.gifts[SID(2)].spot, d.gifts[SID(2)].o, d.gifts[SID(2)].w], ['The loft', false, true]);
  throwsWith(() => C.act(d, { t: 'gift', id: SID(2), gift: { name: '', who: 'Mia' } }, ctx()), 400);
  for (const id of ['x', '__proto__', 'gifts', null, 5, `${SID(1)}.w`]) throwsWith(() => C.act(d, { t: 'gift', id, gift: SCOOTER }, ctx()), 400);
  d = apply(d, { t: 'ungift', id: SID(3) });
  assert.ok(d.gifts[SID(3)] === undefined && !C.changed(C.act(d, { t: 'ungift', id: SID(3) }, ctx())) && !C.changed(C.act(d, { t: 'ungift', id: '__proto__' }, ctx())));
  assert.deepStrictEqual(C.act(d, { t: 'details', title: ' Christmas  2026 ' }, ctx()).set, { title: 'Christmas 2026' });
  assert.deepStrictEqual(C.act(d, { t: 'details', title: '' }, ctx()).set, {}, 'an empty name is the usual one, which it already has');
  throwsWith(() => C.act(d, { t: 'details', title: '<b>' }, ctx()), 400);
  const full = { ...blank(), gifts: Object.fromEntries(Array.from({ length: 120 }, (_, i) => [SID(i), { ...SCOOTER, at: i }])) };
  throwsWith(() => C.act(full, { t: 'gift', id: SID(5000), gift: SCOOTER }, ctx()), 400, /120 presents/);
  assert.ok(C.changed(C.act(full, { t: 'gift', id: SID(5), gift: { ...SCOOTER, name: 'Bike' } }, ctx())), 'one already there can still change');
  throwsWith(() => C.act(d, { t: 'nope' }, ctx()), 400);
  throwsWith(() => C.act(d, null, ctx()), 400);
});

test('ticking: wrapped, labelled and fetched each flip one field; the same tick twice writes nothing; only a real true or false, only those three, only a present that is there', () => {
  let d = list();
  assert.deepStrictEqual(C.act(d, { t: 'tick', id: SID(1), k: 'w', on: true }, ctx()), { set: { [`gifts.${SID(1)}.w`]: true }, del: [] });
  d = apply(d, { t: 'tick', id: SID(1), k: 'w', on: true });
  assert.ok(!C.changed(C.act(d, { t: 'tick', id: SID(1), k: 'w', on: true }, ctx())));
  assert.strictEqual(apply(d, { t: 'tick', id: SID(1), k: 'w', on: false }).gifts[SID(1)].w, false);
  for (const k of ['x', 'name', 'at', '__proto__', '', null, 1]) throwsWith(() => C.act(d, { t: 'tick', id: SID(1), k, on: true }, ctx()), 400, /not something to tick/);
  for (const on of ['true', 1, null, undefined, {}]) throwsWith(() => C.act(d, { t: 'tick', id: SID(1), k: 'w', on }, ctx()), 400, /Tick it or untick it/);
  for (const id of [SID(99), '__proto__', null, 5, `${SID(1)}.w`]) throwsWith(() => C.act(d, { t: 'tick', id, k: 'w', on: true }, ctx()), 404);
});

test('where things stand, worked out on every read and never stored: each person’s pile, however their name was capitalised; who has most and fewest; each hiding place with what is still in it; what to wrap; what is wrapped with no name on; and when everything is out', () => {
  const p = C.plan(list());
  assert.deepStrictEqual(p.people.map((x) => [x.name, x.count, x.wrapped]), [['Mia', 2, 1], ['Leo', 1, 0], ['Grandma Jo', 1, 1]]);
  assert.deepStrictEqual(p.even, { most: 'Mia', least: 'Leo', gap: 1 });
  assert.deepStrictEqual(p.spots.map((s) => [s.name, s.known, s.left.length, s.gifts.length]), [['The garage', true, 2, 2], ['Under our bed', true, 1, 1], ['No place written down', false, 1, 1]]);
  assert.deepStrictEqual([p.count, p.wrapped, p.out, p.nowhere, p.allOut, p.ready], [4, 2, 0, 1, false, false]);
  assert.deepStrictEqual([p.toWrap.map((g) => g.name), p.toTag.map((g) => g.name)], [['Scooter', 'Lego'], ['Book']]);
  assert.deepStrictEqual([p.names, p.places], [['Mia', 'Leo', 'Grandma Jo'], ['The garage', 'Under our bed']]);
  // Wrap and label everything; fetch everything.
  let d = list();
  for (const id of [SID(1), SID(3)]) d = apply(d, { t: 'tick', id, k: 'w', on: true });
  for (const id of [SID(1), SID(2), SID(3)]) d = apply(d, { t: 'tick', id, k: 't', on: true });
  assert.deepStrictEqual([C.plan(d).ready, C.plan(d).allOut], [true, false]);
  for (const id of [SID(1), SID(2), SID(3)]) d = apply(d, { t: 'tick', id, k: 'o', on: true });
  assert.deepStrictEqual([C.plan(d).allOut, C.plan(d).out, C.plan(d).nowhere], [false, 3, 0], 'a fetched present with no place is no longer a worry');
  d = apply(d, { t: 'tick', id: SID(4), k: 'o', on: true });
  assert.deepStrictEqual([C.plan(d).allOut, C.plan(d).left.length, C.plan(d).spots.every((s) => s.left.length === 0)], [true, 0, true]);
  // One person: no piles to compare. Even piles: a gap of nothing.
  assert.strictEqual(C.plan(apply(blank(), { t: 'gift', id: SID(1), gift: SCOOTER })).even, null);
  assert.strictEqual(C.plan(apply(list(), { t: 'gift', id: SID(5), gift: { name: 'Kite', who: 'LEO' } })).even.most, 'Mia');
  const even = apply(apply(blank(), { t: 'gift', id: SID(1), gift: SCOOTER }), { t: 'gift', id: SID(2), gift: LEGO });
  assert.strictEqual(C.plan(even).even.gap, 0);
  const empty = C.plan(blank());
  assert.deepStrictEqual([empty.count, empty.allOut, empty.ready, empty.even, empty.spots], [0, false, false, null, []]);
  for (const k of ['people', 'spots', 'toWrap', 'even', 'left']) assert.ok(!(k in list()), `${k} is stored`);
});

test('what the page is sent: the list and its version - never the link key; a list on a link is kept 60 days after its last change', () => {
  const v = C.view({ ...list(), id: G.newListId(), share: G.newKey(), v: 7, createdAt: 'x', updatedAt: 'y' });
  assert.deepStrictEqual(Object.keys(v).sort(), ['gifts', 'id', 't', 'title']);
  assert.strictEqual(v.t, '7');
  assert.ok(!JSON.stringify(v).includes('share'));
  assert.deepStrictEqual(Object.keys(v.gifts[SID(1)]).sort(), ['at', 'name', 'o', 'spot', 't', 'w', 'who']);
  assert.deepStrictEqual([C.view({ title: 5, gifts: 'x', v: 'x' }).title, C.view({}).t], ['Presents', '0']);
  assert.ok(!C.expired({ updatedAt: new Date(NOW - 60 * DAY).toISOString() }, NOW));
  assert.ok(C.expired({ updatedAt: new Date(NOW - 60 * DAY - 1).toISOString() }, NOW));
  assert.ok(C.expired({}, NOW) && C.expired({ updatedAt: 'never' }, NOW));
});

test('putting a list a phone already holds on a link: its name and presents are cleaned on the way in, ticks included, and nothing else posted is read', () => {
  const held = C.view(apply(list(), { t: 'tick', id: SID(1), k: 'o', on: true }));
  const d = C.cleanList({ ...held, share: 'x', v: 9, id: 'mine', owner: 'me' }, NOW);
  assert.deepStrictEqual(Object.keys(d).sort(), ['gifts', 'title']);
  assert.deepStrictEqual([Object.keys(d.gifts).length, d.gifts[SID(1)].o, d.gifts[SID(4)].t, d.gifts[SID(2)].w], [4, true, true, true]);
  assert.deepStrictEqual(C.cleanList({}, NOW), { title: 'Presents', gifts: {} });
  throwsWith(() => C.cleanList({ gifts: { nope: SCOOTER } }, NOW), 400);
  throwsWith(() => C.cleanList({ gifts: { [SID(1)]: { ...SCOOTER, name: '<b>' } } }, NOW), 400);
  throwsWith(() => C.cleanList({ gifts: { [SID(1)]: { name: 'Lego' } } }, NOW), 400);
  throwsWith(() => C.cleanList({ title: `x${AT}y.example` }, NOW), 400);
  throwsWith(() => C.cleanList({ gifts: Object.fromEntries(Array.from({ length: 121 }, (_, i) => [SID(i), SCOOTER])) }, NOW), 400, /120 presents/);
});

test('no clock and no dice in the rules: "now" and every id are handed in', () => {
  const src = read('public/stashed-core.js').replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.ok(!/Date\.now|Math\.random|new Date\(|crypto|performance\.now/.test(src));
  assert.strictEqual(C.act(blank(), { t: 'gift', id: SID(1), gift: SCOOTER }, { now: 5 }).set[`gifts.${SID(1)}`].at, 5);
  const l = list();
  assert.deepStrictEqual(C.plan(l), C.plan(l));
});

test('the example: built by the same rules with no dice, every name clean; three people, five hiding places, one present with no place and one pile two short - so there is something to see', () => {
  const d = D.make();
  assert.deepStrictEqual(D.make(), d);
  assert.deepStrictEqual(C.cleanList(C.view(d), NOW), { title: 'Christmas presents', gifts: d.gifts });
  const p = C.plan(d);
  assert.deepStrictEqual([p.count, p.wrapped, p.people.map((x) => [x.name, x.count]), p.even], [11, 7, [['Mia', 5], ['Leo', 3], ['Grandma Jo', 3]], { most: 'Mia', least: 'Leo', gap: 2 }]);
  assert.deepStrictEqual([p.spots.filter((s) => s.known).length, p.nowhere, p.toWrap.length, p.toTag.length, p.out], [5, 1, 4, 2, 0]);
  assert.ok(!/Math\.random|Date\.now|new Date\(/.test(read('public/demo.js')));
});

test('every text colour holds 4.5:1 on its surface in both themes; the lab card’s two colours hold white text, stand 20+ in CIE Lab from the cards that demand it and are the farthest left from every other card (12.8+: nothing reaches 13 any more) and its emoji is on no other card - drop #97 on 2026-12-20; 44px targets; motion only when asked for; no gradients', () => {
  const css = read('public/app.css');
  const tokens = (block) => Object.fromEntries([...block.matchAll(/--([a-z0-9-]+):\s*(#[0-9a-f]{6})/gi)].map((m) => [m[1], m[2].toLowerCase()]));
  const light = tokens(css.slice(css.indexOf(':root {'), css.indexOf('@media (prefers-color-scheme: dark)')));
  const darkBlock = css.slice(css.indexOf(':root[data-theme="dark"]'));
  const dark = tokens(darkBlock.slice(0, darkBlock.indexOf('}')));
  assert.deepStrictEqual(tokens(css.slice(css.indexOf('@media (prefers-color-scheme: dark)'), css.indexOf(':root[data-theme="dark"]'))), dark, 'both dark blocks agree');
  assert.deepStrictEqual([light.bg, dark.bg, light.accent, dark.accent], ['#ffffff', '#000000', '#c6004a', '#ffb0c6']);
  for (const [name, t] of [['light', light], ['dark', dark]]) {
    const ok = (fg, bg, min) => assert.ok(ratio(t[fg], t[bg]) >= (min || 4.5), `${name} ${fg} on ${bg}: ${ratio(t[fg], t[bg]).toFixed(2)}`);
    for (const fg of ['text', 'muted', 'link']) for (const bg of ['bg', 'card2', 'sheet']) ok(fg, bg);
    ok('accent-ink', 'accent'); ok('link', 'accent-bg'); ok('text', 'accent-bg'); ok('bg', 'text'); ok('accent', 'bg'); ok('accent', 'sheet');
    for (const k of ['good', 'warn', 'bad']) { ok(k, `${k}-bg`); ok(k, 'bg'); ok(k, 'sheet'); }
    ok('brand', 'bg', 3); ok('line2', 'bg', 1.3);
  }
  const LAB = require('../../../lab');
  const lab = LAB.get('stashed');
  assert.ok(lab, 'Stashed is in lab.js');
  assert.deepStrictEqual([lab.dropped, lab.status, lab.onAsk, LAB.APPS.indexOf(lab) + 1], ['2026-12-20', 'testing', undefined, 97]);
  assert.deepStrictEqual([lab.color, lab.color2, light.brand], ['#c6004a', '#1e003a', '#c6004a']);
  assert.ok(ratio('#ffffff', lab.color) >= 4.5 && ratio('#ffffff', lab.color2) >= 4.5, 'the lab card colours hold white text');
  // 20+ from each card whose own test demands 20 of every other card, and
  // 12.8+ from every other card that existed when Stashed dropped: these
  // are the farthest there were. A later card answers for its own distance.
  const STRICT = ['snug', 'ladle', 'spotted', 'reset', 'trek', 'stars', 'punch', 'arrivals', 'baste', 'doorbuster'];
  const mineAt = LAB.APPS.indexOf(lab);
  const VS = String.fromCharCode(0xFE0F);
  LAB.APPS.forEach((a, i) => {
    if (a.slug === 'stashed') return;
    assert.notStrictEqual(a.emoji.split(VS).join(''), lab.emoji.split(VS).join(''), `${a.slug} has the same emoji`);
    if (i > mineAt) return;
    const min = STRICT.includes(a.slug) ? 20 : 12.8;
    for (const c of [a.color, a.color2]) for (const mine of [lab.color, lab.color2]) assert.ok(labDist(mine, c) >= min, `${mine} is ${labDist(mine, c).toFixed(1)} from ${a.slug}'s ${c}`);
  });
  // What the comment in lab.js says was measured.
  assert.ok([LAB.get('envelope').color, LAB.get('envelope').color2].some((c) => labDist(lab.color, c).toFixed(2) === '12.85'));
  assert.ok([LAB.get('fluent').color, LAB.get('fluent').color2].some((c) => labDist(lab.color2, c).toFixed(2) === '12.98'));
  assert.deepStrictEqual([ratio('#ffffff', lab.color).toFixed(2), ratio('#ffffff', lab.color2).toFixed(2)], ['6.00', '18.81']);
  assert.strictEqual(lab.features.length, 4);
  assert.ok(read('public/icon.svg').includes(lab.color));
  // Targets.
  assert.match(css, /\.btn \{[^}]*min-height: 48px/); assert.match(css, /\.btn\.small \{[^}]*min-height: 44px/);
  assert.match(css, /\.tabbar button \{[^}]*min-height: 48px/); assert.match(css, /\.input \{[^}]*min-height: 48px/);
  assert.match(css, /\.link-btn \{[^}]*min-height: 44px/); assert.match(css, /\.gbtn \{[^}]*min-height: 44px/);
  assert.match(css, /\.item \{[^}]*min-height: 56px/); assert.match(css, /\.mk \{[^}]*min-height: 44px/);
  assert.match(css, /body \{[^}]*overflow-x: hidden/);
  // Motion: every animation and transition sits inside the no-preference block.
  const start = css.indexOf('@media (prefers-reduced-motion: no-preference)');
  const end = css.indexOf('@media print');
  assert.ok(start > 0 && end > start);
  const outside = css.slice(0, start) + css.slice(end);
  assert.ok(!/\b(animation|transition)\s*:/.test(outside) && !/@keyframes/.test(outside), 'motion outside the no-preference block');
  assert.ok(!/gradient\(/.test(css) && !/@import|url\(/.test(css), 'no gradients, nothing fetched');
  assert.ok(!/font-family:/.test(css), 'system fonts only');
  // The brand's dot is the only `.mark`; a tick is `.mk` (the two once collided in a sibling app).
  assert.ok(!/class="mark"/.test(read('public/app.js')) && /\.brand \.mark/.test(css));
  // Nothing left over from the app this one's scaffold came from.
  for (const f of ['public/app.css', 'public/app.js', 'public/index.html', 'public/stashed-core.js', 'public/manifest.webmanifest', 'public/icon.svg', 'server.js', 'lib/lists.js', 'lib/store.js', 'package.json']) assert.ok(!/bunked|\bguests?\b|\bbeds?\b|bunk|sleeps|9e6a4c|\.nbtn|\.bedrow|sleeping|\bnights?\b/i.test(read(f).replace(/on the night|under our bed/gi, '')), `${f} still talks about the app it was built from`);
});

test('the page’s promises: no inline script, handler or style attribute anywhere; every script and style is this app’s own and relative; the verify banner is wired; the link’s key travels in a header and leaves the address bar; the tab title gives nothing away; every name is escaped; every button the page draws has a handler, every form a reader, and every action it sends has a rule', () => {
  const html = read('public/index.html');
  assert.ok(!/<script(?![^>]*\bsrc=)/i.test(html), 'an inline script');
  assert.ok(!/\son[a-z]+\s*=/i.test(html) && !/\sstyle\s*=/i.test(html) && !/<style/i.test(html));
  const srcs = [...html.matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]);
  assert.deepStrictEqual(srcs, ['stashed-core.js', 'demo.js', 'verify-banner.js', 'app.js']);
  assert.ok(html.includes('<script src="verify-banner.js" data-mount="api/auth" defer></script>'));
  for (const m of html.replace(/<!-- lab:og[\s\S]*?\/lab:og -->/, '').matchAll(/(?:href|src)="([^"]+)"/g)) assert.ok(!/^(https?:)?\/\//.test(m[1]) && !m[1].startsWith('/'), `${m[1]} is not relative`);
  for (const f of [...srcs, 'app.css', 'icon.svg', 'manifest.webmanifest']) assert.ok(fs.existsSync(path.join(ROOT, 'public', f)), `${f} does not exist`);
  // The tab says "Stashed" and nothing about presents, and the page never changes it.
  assert.ok(html.includes('<title>Stashed</title>'));
  const js = read('public/app.js');
  assert.ok(!/document\.title/.test(js));
  assert.ok(!/style\s*=|\.style\.|setAttribute\('style|\son[a-z]+=|<script/i.test(js), 'the page writes a style or a handler');
  assert.ok(!/geolocation|getUserMedia|Notification|navigator\.contacts|eval\(|new Function|MediaRecorder|document\.cookie/.test(js));
  assert.ok(js.includes("const BASE = location.pathname.replace(/[^/]*$/, '');") && js.includes('fetch(BASE + url'));
  assert.ok(!/fetch\(['"]\//.test(js), 'a URL that is not relative to BASE');
  assert.ok(js.includes("headers['X-Stashed-Link'] = state.share.key"));
  assert.ok(js.indexOf("history.replaceState(null, '', location.pathname + location.search);") < js.indexOf('await takeLink(link);'));
  assert.ok(!/api\/l\/[^`'"]*\.key/.test(js), 'the key is never put in a URL the server sees');
  // Everything drawn from the list is escaped.
  for (const raw of ['${g.name}<', '>${g.name}', '${g.who}', '${g.spot}', '${per.name}<', '${s.name}<', '>${state.doc.title}<', '${p.even.least}', '${p.even.most}', '>${n}<', '>${s}<', '"${g.name}"', '"${g.who}"', '"${g.spot}"']) assert.ok(!js.includes(raw), `${raw} is drawn unescaped`);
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
  assert.deepStrictEqual([...forms].sort(), ['details', 'gift']);
  assert.ok(js.includes('const forms = { gift: submitGift, details: submitDetails };'));
  // Every action the page sends is one the door knows - and it sends them all.
  const core = read('public/stashed-core.js');
  const sent = new Set([...js.matchAll(/\{ t: '([a-z]+)'/g)].map((m) => m[1]));
  assert.deepStrictEqual([...sent].sort(), ['details', 'gift', 'tick', 'ungift']);
  for (const t of sent) assert.ok(core.includes(`a.t === '${t}'`), `no rule for ${t}`);
  assert.strictEqual((core.match(/a\.t === '[a-z]+'/g) || []).length, sent.size, 'a rule the page never uses');
  const tabs = [...html.matchAll(/data-act="tab" data-tab="([a-z]+)"/g)].map((m) => m[1]);
  assert.deepStrictEqual(tabs, ['gifts', 'wrap', 'fetch', 'more', 'gifts', 'wrap', 'fetch', 'more']);
  assert.ok(js.includes("state.tab === 'wrap' ? wrapPage(p) : state.tab === 'fetch' ? fetchPage(p) : state.tab === 'more' ? morePage() : giftsPage(p)"));
  // Every class the page writes for this app exists in the stylesheet.
  const css = read('public/app.css');
  for (const c of ['stand', 'ok', 'note-line', 'grow-row', 'mk', 'missing', 'gbtn', 'picks', 'check', 'linkbox', 'pre', 'ribbon', 'steps', 'hero', 'lede', 'empty', 'addbar', 'field', 'input', 'sheet', 'toast', 'tabbar', 'topnav', 'section-title', 'g-head', 'btn-row', 'danger', 'ghost', 'block', 'close', 'err', 'tag', 'num', 'vh', 'mt16', 'mb0', 'first', 'item', 'grow', 'list', 'small', 'muted', 'card', 'link-btn']) assert.ok(new RegExp(`\\.${c}[ .{:,\\[>+]`).test(css), `.${c} has no style`);
  // A tick says which present it is to someone who cannot see the row.
  assert.ok(js.includes('aria-pressed="${g[k]}"><span class="vh">${esc(g.name)}: </span>${label}</button>'));
  assert.ok(js.includes("document.visibilityState === 'visible' && !sheetOpen()) refresh(true); }, 8000);"));
  const man = JSON.parse(read('public/manifest.webmanifest'));
  assert.deepStrictEqual([man.start_url, man.name], ['./', 'Stashed']);
});

test('the copy and the switches: no model is called and none is claimed; the page says what is kept, that a link lets its holder change the list, and that there is no lock on it; the memory switch is refused on Cloud Run; the notes carry no address or session link', () => {
  const pkg = JSON.parse(read('package.json'));
  assert.deepStrictEqual(Object.keys(pkg.dependencies).sort(), ['@google-cloud/firestore', '@simplewebauthn/server', 'express']);
  assert.ok(pkg.scripts.test.includes('REQUIRE_VERIFIED_FOR_FREE_AI=0') && pkg.scripts.test.includes('STASHED_MEMORY=1'));
  const server = read('server.js');
  assert.ok(!/anthropic|claude|openai|messages\.create|FAKE_AI/i.test(server.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '')), 'the server has no model client');
  assert.ok(!/requireBudget|recordUsage/.test(server));
  const page = read('public/app.js') + read('public/index.html');
  assert.ok(page.includes('Free, no sign-in, no AI.') && page.includes('No email, no account, no AI, and nothing about who opened it.'));
  assert.ok(!/\bAI-powered|smart suggestions|we use AI|powered by|guaranteed|private mode|hidden from|\blocked\b|passcode/i.test(page), 'it does not promise a secrecy it does not have');
  assert.ok(page.includes('There is no lock on it. Anyone holding this phone, unlocked, can open the page and read the list.'));
  assert.ok(page.includes('anyone who opens it can read it, so mind who borrows your phone'));
  assert.ok(page.includes('Anyone with it can read the list and change it - so not the family chat.'));
  assert.ok(page.includes('deleted 60 days after it was last changed') && page.includes('Until you put it on a link, all of it stays on this phone.'));
  assert.strictEqual(C.LIMITS.keepDays, 60);
  const store = read('lib/store.js');
  assert.ok(store.includes("if (MEMORY && process.env.K_SERVICE)") && store.includes("process.env.STASHED_COLLECTION_PREFIX"));
  const md = read('CLAUDE.md');
  for (const need of ['No model', '60 days', 'X-Stashed-Link', 'Not built, on purpose', 'everyday', 'no lock', 'Kindly', 'Included', 'un-fetches']) assert.ok(md.includes(need), `CLAUDE.md does not mention ${need}`);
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
// The server stands on the evening of Sunday, December 20, 2026.
let tick = 0;
clock.now = () => NOW + (++tick);
const GONE = 'This list isn’t here any more. It may have been deleted, or the link was switched off.';
const H = 'X-Stashed-Link';
const LIST = (over) => ({ title: 'Christmas presents', gifts: { [SID(1)]: SCOOTER, [SID(2)]: BOOK }, ...(over || {}) });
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
const DOC_KEYS = ['createdAt', 'gifts', 'id', 'share', 'title', 'updatedAt', 'v'];

test('signed out: the page, its headers and the health check answer; nothing needs an account; an unknown API path is a JSON 404', async () => {
  const c = client();
  const page = await c('GET', '/');
  assert.strictEqual(page.status, 200);
  assert.ok(page.text.includes('<title>Stashed</title>'));
  assert.strictEqual(page.headers.get('content-security-policy'), "script-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'self' https://strongtechnicalconsulting.com https://www.strongtechnicalconsulting.com");
  assert.strictEqual(page.headers.get('x-content-type-options'), 'nosniff');
  assert.strictEqual(page.headers.get('referrer-policy'), 'no-referrer');
  assert.strictEqual(page.headers.get('x-powered-by'), null);
  for (const f of ['app.js', 'app.css', 'stashed-core.js', 'demo.js', 'verify-banner.js', 'icon.svg', 'manifest.webmanifest']) assert.strictEqual((await c('GET', `/${f}`)).status, 200, f);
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
  assert.strictEqual((await c('POST', '/api/lists', LIST(), { 'Sec-Fetch-Site': 'same-origin', Origin: base.replace(/\/stashed$/, '') })).status, 200);
  const sw = await share();
  assert.strictEqual((await client()('DELETE', `/api/l/${sw.id}`, undefined, { [H]: sw.key, 'Sec-Fetch-Site': 'cross-site' })).status, 403);
  assert.strictEqual((await sw.open().get()).status, 200);
});

test('putting a list on a link: no account; the phone sends what it holds and is answered once with the id and key; what is stored is the cleaned list and nothing else that was posted; a full list fits in one request', async () => {
  const c = client();
  const r = await c('POST', '/api/lists', { ...LIST(), share: 'A'.repeat(22), v: 50, id: 'mine', createdAt: 'x', owner: { name: 'x' }, gifts: { [SID(1)]: { ...SCOOTER, price: 40, shop: 'Toy shop' } } });
  assert.strictEqual(r.status, 200, r.text);
  assert.ok(C.isListId(r.data.id) && C.isKey(r.data.key) && r.data.key !== 'A'.repeat(22));
  assert.strictEqual(r.headers.get('cache-control'), 'no-store');
  assert.strictEqual(r.headers.get('x-robots-tag'), 'noindex, nofollow');
  assert.deepStrictEqual(Object.keys(r.data.g).sort(), ['gifts', 'id', 't', 'title']);
  const doc = await store.get('lists', r.data.id);
  assert.deepStrictEqual(Object.keys(doc).sort(), DOC_KEYS);
  assert.deepStrictEqual(Object.keys(doc.gifts[SID(1)]).sort(), ['at', 'name', 'o', 'spot', 't', 'w', 'who']);
  assert.strictEqual(r.set.length, 0, 'no cookie is set: the link is the only key');
  const e = await client()('POST', '/api/lists', {});
  assert.deepStrictEqual([e.status, e.data.g.title, Object.keys(e.data.g.gifts).length], [200, 'Presents', 0]);
  const demo = await client()('POST', '/api/lists', C.view(D.make()));
  assert.deepStrictEqual([demo.status, Object.keys(demo.data.g.gifts).length], [200, 11]);
  const gifts = {}; for (let i = 0; i < 120; i++) gifts[SID(i)] = { name: 'A present whose name is forty characters', who: 'A twenty-four char name', spot: 'A hiding place of thirty chars', w: true, t: true, o: true };
  const max = await client()('POST', '/api/lists', { title: 'x'.repeat(60), gifts });
  assert.deepStrictEqual([max.status, Object.keys(max.data.g.gifts).length], [200, 120]);
  const bad = await client()('POST', '/api/lists', LIST({ title: `mail me ${['x', 'example.com'].join(AT)}` }));
  assert.deepStrictEqual([bad.status, /email/.test(bad.data.error)], [400, true]);
  assert.strictEqual((await client()('POST', '/api/lists', LIST({ gifts: { [SID(1)]: { name: 'Lego' } } }))).status, 400);
});

test('two phones, one list: the second opens the link, both add and tick, each sees the other’s on its next read; "since" answers "same" when nothing moved', async () => {
  const sw = await share();
  const a = sw.open(), b = sw.open();
  const first = await b.get();
  assert.deepStrictEqual([first.status, Object.keys(first.data.g.gifts).length, first.data.g.t], [200, 2, '1']);
  assert.deepStrictEqual((await b.get('?since=1')).data, { same: true, t: '1' });
  const add = await b.act({ t: 'gift', id: SID(3), gift: LEGO });
  assert.deepStrictEqual([add.status, add.data.g.gifts[SID(3)].who, add.data.g.t], [200, 'Leo', '2']);
  assert.strictEqual((await a.act({ t: 'tick', id: SID(1), k: 'w', on: true })).data.g.gifts[SID(1)].w, true);
  const seen = await b.get('?since=2');
  assert.deepStrictEqual([Object.keys(seen.data.g.gifts).length, seen.data.g.gifts[SID(1)].w, seen.data.g.t], [3, true, '3']);
  // The same taps again change nothing and the version stays.
  assert.strictEqual((await b.act({ t: 'gift', id: SID(3), gift: LEGO })).data.g.t, '3');
  assert.strictEqual((await a.act({ t: 'tick', id: SID(1), k: 'w', on: true })).data.g.t, '3');
  // One fetches it while the other moves it: whichever lands second decides, and nothing is lost.
  await a.act({ t: 'tick', id: SID(1), k: 'o', on: true });
  const moved = await b.act({ t: 'gift', id: SID(1), gift: { ...SCOOTER, spot: 'The loft' } });
  assert.deepStrictEqual([moved.data.g.gifts[SID(1)].spot, moved.data.g.gifts[SID(1)].o, moved.data.g.gifts[SID(1)].w], ['The loft', false, true]);
  assert.strictEqual((await b.act({ t: 'details', title: 'Birthday' })).data.g.title, 'Birthday');
  assert.strictEqual((await a.act({ t: 'ungift', id: SID(2) })).data.g.gifts[SID(2)], undefined);
  assert.strictEqual((await b.act({ t: 'tick', id: SID(2), k: 'w', on: true })).status, 404, 'a present someone took off cannot be ticked');
  const p = C.plan((await a.get()).data.g);
  assert.deepStrictEqual([p.count, p.even, p.nowhere], [2, { most: 'Mia', least: 'Mia', gap: 0 }, 1]);
  assert.strictEqual((await a.act({ t: 'nope' })).status, 400);
  assert.strictEqual((await a.act(undefined)).status, 400);
});

test('many taps at once: twenty phones each add a present at the same moment and all twenty are on the list; the same present sent twenty times is on once; twenty ticks of one box write once', async () => {
  const sw = await share();
  const adds = await Promise.all(Array.from({ length: 20 }, (_, i) => sw.open().act({ t: 'gift', id: SID(100 + i), gift: { ...LEGO, name: `Present ${i}` } })));
  assert.ok(adds.every((r) => r.status === 200), adds.map((r) => r.status).join());
  const g = (await sw.open().get()).data.g;
  assert.deepStrictEqual([Object.keys(g.gifts).length, g.t], [22, '21']);
  const same = await Promise.all(Array.from({ length: 20 }, () => sw.open().act({ t: 'gift', id: SID(500), gift: LEGO })));
  assert.ok(same.every((r) => r.status === 200));
  const ticks = await Promise.all(Array.from({ length: 20 }, () => sw.open().act({ t: 'tick', id: SID(1), k: 'o', on: true })));
  assert.ok(ticks.every((r) => r.status === 200));
  const g2 = (await sw.open().get()).data.g;
  assert.deepStrictEqual([Object.keys(g2.gifts).length, g2.gifts[SID(1)].o, g2.t], [23, true, '23'], 'two writes, not forty');
  // Without the queue the same adds lose rows - the queue is what keeps them.
  const lid = G.newListId();
  await store.set('lists', lid, { gifts: {}, v: 1 });
  await Promise.all([1, 2, 3].map((i) => store._unsafeUpdate('lists', lid, (cur) => ({ ...cur, gifts: { ...cur.gifts, [SID(i)]: 1 } }))));
  assert.ok(Object.keys((await store.get('lists', lid)).gifts).length < 3);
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
    const r = await c(m, p, m === 'POST' ? { action: { t: 'ungift', id: SID(1) } } : undefined, h);
    assert.deepStrictEqual([r.status, r.data], [404, { error: GONE, code: 'gone' }], `${m} ${p}`);
  }
  assert.strictEqual(Object.keys((await sw.open().get()).data.g.gifts).length, 2, 'nothing was changed by any of it');
  const a = sw.open(), b = sw.open();
  assert.deepStrictEqual((await a.del()).data, { ok: true });
  assert.deepStrictEqual((await b.get()).data, { error: GONE, code: 'gone' });
  assert.deepStrictEqual((await b.act({ t: 'ungift', id: SID(1) })).data, { error: GONE, code: 'gone' });
  assert.strictEqual(await store.get('lists', sw.id), null);
  assert.strictEqual((await other.open().get()).status, 200);
});

test('a list on a link is deleted by the read that finds it 60 days after its last change, and a change starts the 60 days again', async () => {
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

test('the limiters: ten shared lists an hour from one address; thirty distinct wrong ids or keys and an address waits, even with the right one - while the same dead link asked for again and again is not guessing', async () => {
  const c = client('203.0.113.9');
  for (let i = 0; i < LIMITS.listsPerIp; i++) assert.strictEqual((await c('POST', '/api/lists', {})).status, 200);
  const over = await c('POST', '/api/lists', {});
  assert.deepStrictEqual([over.status, /10 shared lists/.test(over.data.error)], [429, true]);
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

test('hostile input: a huge body is a 413, broken JSON a 400, markup and addresses never get in, ids that look like object keys do nothing, and nothing the server did not mean to say is said', async () => {
  const sw = await share();
  const p = sw.open();
  const big = await p.c('POST', `/api/l/${sw.id}/act`, JSON.stringify({ action: { t: 'details', title: 'x'.repeat(70000) } }), { [H]: sw.key });
  assert.deepStrictEqual([big.status, big.data.error], [413, 'That is too much to send at once.']);
  const broken = await p.c('POST', `/api/l/${sw.id}/act`, '{"action": ', { [H]: sw.key });
  assert.deepStrictEqual([broken.status, broken.data.error], [400, 'That request could not be read.']);
  for (const text of ['<script>alert(1)</script>', `me${AT}example.com`, 'http://x.example/y', PHONE, `${RLO}<b>`]) {
    for (const action of [{ t: 'gift', id: SID(9), gift: { ...LEGO, name: text } }, { t: 'gift', id: SID(9), gift: { ...LEGO, who: text } }, { t: 'gift', id: SID(9), gift: { ...LEGO, spot: text } }, { t: 'gift', id: SID(1), gift: { ...SCOOTER, spot: text } }, { t: 'details', title: text }]) {
      const r = await p.act(action);
      assert.strictEqual(r.status, 400, `${action.t}: ${text}`);
      assert.ok(!r.text.includes('<script>'));
    }
  }
  for (const id of ['__proto__', 'constructor', 'gifts', 'title', `${SID(1)}.w`, '', null, 5, { a: 1 }]) {
    assert.strictEqual((await p.act({ t: 'gift', id, gift: LEGO })).status, 400);
    assert.strictEqual((await p.act({ t: 'ungift', id })).status, 200);
    assert.strictEqual((await p.act({ t: 'tick', id, k: 'w', on: true })).status, 404);
    assert.strictEqual((await p.act({ t: 'tick', id: SID(1), k: id, on: true })).status, 400);
  }
  const g = (await p.get()).data.g;
  assert.deepStrictEqual([Object.keys(g.gifts).sort(), g.gifts[SID(1)], g.title, g.t].map((x) => JSON.stringify(x)), [[SID(1), SID(2)], { ...SCOOTER, w: false, t: false, o: false, at: g.gifts[SID(1)].at }, 'Christmas presents', '1'].map((x) => JSON.stringify(x)));
  assert.strictEqual(({}).polluted, undefined);
  const real = store.transactKeys;
  store.transactKeys = async () => { throw new Error('secret detail at /srv/app'); };
  const quiet = console.error; console.error = () => {};
  try {
    const r = await p.act({ t: 'ungift', id: SID(1) });
    assert.deepStrictEqual([r.status, r.data], [500, { error: 'Could not save that.' }]);
  } finally { store.transactKeys = real; console.error = quiet; }
});

test('the shared account is mounted like every lab app’s - and nothing in Stashed asks for it or spends from it', async () => {
  const c = client();
  const r = await c('POST', '/api/auth/register', { email: ['wren', 'example.com'].join(AT), password: 'a long enough password' });
  assert.strictEqual(r.status, 200, r.text);
  assert.strictEqual((await c('GET', '/api/auth/me')).data.signedIn, true);
  const sw = await share(undefined, c);
  assert.strictEqual((await c('GET', `/api/l/${sw.id}`)).status, 404, 'being signed in opens nothing');
  assert.strictEqual((await sw.open().get()).status, 200);
  assert.ok(identityStore);
});

test('what the store holds: lists on a link and nothing else - what each present is, a first name, a hiding place, three ticks and the link key; no price, no address of any kind, no account id, no cookie', async () => {
  const c = client();
  await c('POST', '/api/auth/register', { email: ['ivo', 'example.com'].join(AT), password: 'a long enough password' });
  const sw = await share(undefined, c);
  await sw.open(c).act({ t: 'gift', id: SID(3), gift: { ...LEGO, price: 30, from: 'Ivo' } });
  const all = JSON.parse(store._dump());
  assert.deepStrictEqual(all.map((x) => x[0]), ['lists']);
  const dump = store._dump();
  assert.ok(!dump.includes('example.com') && !dump.includes(c.ip), 'no address of either kind');
  assert.ok(!/"price"|"from"|"shop"|"ip"|"ua"|"Ivo"/.test(dump));
  const doc = await store.get('lists', sw.id);
  assert.deepStrictEqual(Object.keys(doc).sort(), DOC_KEYS);
  assert.deepStrictEqual([doc.share, doc.v], [sw.key, 2]);
});

/* ---------------- run ---------------- */

(async () => {
  const hostApp = express();
  hostApp.set('trust proxy', 1);
  hostApp.disable('x-powered-by');
  hostApp.use('/stashed', app);
  const server = http.createServer(hostApp).listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/stashed`;
  let failed = 0;
  for (const t of tests) {
    try { await t.fn(); console.log(`  ok  ${t.name}`); } catch (err) { failed++; console.log(`  FAIL ${t.name}\n       ${err.stack.split('\n').slice(0, 8).join('\n       ')}`); }
  }
  server.close();
  console.log(`\n${tests.length - failed}/${tests.length} passed`);
  process.exit(failed ? 1 : 0);
})();
