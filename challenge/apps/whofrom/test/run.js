// The rules first (text, ids and the link, noting a present, ticking,
// where the thank-yous stand, a note's start, the example), then the look,
// the page's promises and the copy, then end to end against the memory
// store:
//   WHOFROM_MEMORY=1 node test/run.js   (or `npm test`)
//
// The HTTP half drives the real Express app mounted under /whofrom, the
// way the lab mounts it, so the parser, the headers and the limiters run
// as deployed. The server's clock is stood on one day (`clock.now`). Every
// name here is made up; phone numbers are built from pieces so no file
// carries one.

const assert = require('assert');
const fs = require('fs');
const http = require('http');
const path = require('path');
const express = require('express');

if (process.env.WHOFROM_MEMORY !== '1') {
  console.error('run with WHOFROM_MEMORY=1');
  process.exit(1);
}

const { app, store, identityStore, clock, LIMITS } = require('../server');
const C = require('../public/whofrom-core');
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
const NOW = Date.parse('2026-12-24T19:00:00Z');
const WID = (n) => `w${String(n).padStart(8, '0')}`;
let seq = 0;
const ctx = () => ({ now: NOW + (++seq) * 1000 });
const blank = () => ({ title: 'Presents', v: 0, gifts: {} });
const apply = (doc, action) => { const c = C.act(doc, action, ctx()); return C.changed(c) ? C.patch(doc, c) : doc; };
const SCOOTER = { what: 'Scooter', to: 'Mia', from: 'Grandma Jo' };
const BOOK = { what: 'Dinosaur book', to: 'mia', from: 'grandma jo' };
const LEGO = { what: 'Lego', to: 'Leo', from: 'Grandma Jo' };
/** Mia: a scooter and a book from Grandma Jo (typed two ways) and an art
 *  set from Uncle Dev. Leo: Lego from Grandma Jo and an iPad case from
 *  Uncle Dev. The scooter has been thanked for. */
function list() {
  let d = apply(blank(), { t: 'gift', id: WID(1), gift: SCOOTER });
  d = apply(d, { t: 'gift', id: WID(2), gift: BOOK });
  d = apply(d, { t: 'gift', id: WID(3), gift: LEGO });
  d = apply(d, { t: 'gift', id: WID(4), gift: { what: 'Art set', to: 'Mia', from: 'Uncle Dev' } });
  d = apply(d, { t: 'gift', id: WID(5), gift: { what: 'iPad case', to: 'Leo', from: 'Uncle Dev' } });
  d = apply(d, { t: 'thank', id: WID(1), on: true });
  return d;
}

test('text: what a present was, who opened it, who it was from and the list’s name - cleaned to one line and a length; an email address, a link, a phone number and markup are refused with a reason, never quietly changed', () => {
  assert.deepStrictEqual(C.cleanGift({ what: '  Roller   skates \n', to: ` Mia${RLO}${ZW} `, from: 'Grandma  and Grandad' }), { what: 'Roller skates', to: 'Mia', from: 'Grandma and Grandad' });
  for (const field of ['what', 'to', 'from']) {
    const f = (v) => C.cleanGift({ ...SCOOTER, [field]: v });
    throwsWith(() => f(`a${AT}b.example`), 400, /email/);
    throwsWith(() => f(`a${FW_AT}b`), 400);
    throwsWith(() => f('www.x.example'), 400, /link/i);
    throwsWith(() => f(PHONE), 400);
    throwsWith(() => f('<b>x</b>'), 400, /No < or >/);
  }
  throwsWith(() => C.cleanTitle(`x${AT}y.example`), 400);
  throwsWith(() => C.cleanTitle('x'.repeat(61)), 400);
  throwsWith(() => C.cleanGift({ ...SCOOTER, what: 'x'.repeat(41) }), 400);
  throwsWith(() => C.cleanGift({ ...SCOOTER, to: 'x'.repeat(25) }), 400);
  throwsWith(() => C.cleanGift({ ...SCOOTER, from: 'x'.repeat(25) }), 400);
  assert.deepStrictEqual([C.cleanTitle(undefined), C.fold('  Grandma  JO ')], ['', 'grandma jo']);
});

test('ids and the link: a present’s id is safe as a key inside a document; the link is an id and a key and nothing else', () => {
  assert.ok(C.isGiftId('w0123abcd'));
  for (const bad of ['w0123abc', 'w0123abcde', 'W0123ABCD', 's0123abcd', 'w0123abc.', '__proto__', '', null, 5]) assert.ok(!C.isGiftId(bad), String(bad));
  const id = G.newListId(), key = G.newKey();
  assert.ok(C.isListId(id) && C.isKey(key) && !C.isKey(id) && !C.isListId(key));
  assert.deepStrictEqual(C.parseLink(`${id}.${key}`), { id, key });
  for (const bad of [`${id}.${key}x`, `${id}${key}`, `${id}.`, `.${key}`, '', null]) assert.strictEqual(C.parseLink(bad), null);
  assert.notStrictEqual(G.newKey(), G.newKey());
});

test('noting a present: what it was, who opened it and who it was from are all needed; it starts un-thanked whatever the page says; nothing else posted is kept; the same tap twice notes it once; a correction changes only what differs and never the tick; two hundred to a list', () => {
  const d = apply(blank(), { t: 'gift', id: WID(1), gift: { ...SCOOTER, th: true, at: 5, price: 80, shop: 'x' } });
  assert.deepStrictEqual(Object.keys(d.gifts[WID(1)]).sort(), ['at', 'from', 'th', 'to', 'what']);
  assert.deepStrictEqual([d.gifts[WID(1)].th, d.gifts[WID(1)].at > NOW], [false, true]);
  assert.ok(!C.changed(C.act(d, { t: 'gift', id: WID(1), gift: SCOOTER }, ctx())));
  throwsWith(() => C.cleanGift({ to: 'Mia', from: 'Gran' }), 400, /What was it/);
  throwsWith(() => C.cleanGift({ what: 'Scooter', from: 'Gran' }), 400, /Who opened it/);
  throwsWith(() => C.cleanGift({ what: 'Scooter', to: 'Mia' }), 400, /Who was it from/);
  throwsWith(() => C.cleanGift({ what: {}, to: 'Mia', from: 'Gran' }), 400, /What was it/);
  throwsWith(() => C.cleanGift(null), 400);
  for (const id of ['x', '__proto__', 'gifts', 'title', null, 5, `${WID(1)}.th`]) throwsWith(() => C.act(d, { t: 'gift', id, gift: SCOOTER }, ctx()), 400);
  // A correction.
  const l = list();
  assert.deepStrictEqual(C.act(l, { t: 'gift', id: WID(1), gift: { ...SCOOTER, what: 'Stunt scooter', th: false } }, ctx()), { set: { [`gifts.${WID(1)}.what`]: 'Stunt scooter' }, del: [] });
  const fixed = apply(l, { t: 'gift', id: WID(1), gift: { what: 'Stunt scooter', to: 'Mia', from: 'Uncle Dev' } });
  assert.deepStrictEqual([fixed.gifts[WID(1)].from, fixed.gifts[WID(1)].th, fixed.gifts[WID(1)].at], ['Uncle Dev', true, l.gifts[WID(1)].at]);
  throwsWith(() => C.act(l, { t: 'gift', id: WID(1), gift: { ...SCOOTER, what: '' } }, ctx()), 400);
  // Taken off, and taken off again.
  const less = apply(l, { t: 'ungift', id: WID(3) });
  assert.ok(less.gifts[WID(3)] === undefined && !C.changed(C.act(less, { t: 'ungift', id: WID(3) }, ctx())) && !C.changed(C.act(less, { t: 'ungift', id: '__proto__' }, ctx())));
  assert.deepStrictEqual(C.act(l, { t: 'details', title: ' Christmas  2026 ' }, ctx()).set, { title: 'Christmas 2026' });
  assert.deepStrictEqual(C.act(l, { t: 'details', title: '' }, ctx()).set, {}, 'an empty name is the usual one, which it already has');
  throwsWith(() => C.act(l, { t: 'details', title: '<b>' }, ctx()), 400);
  const full = { ...blank(), gifts: Object.fromEntries(Array.from({ length: 200 }, (_, i) => [WID(i), { ...SCOOTER, th: false, at: i + 1 }])) };
  throwsWith(() => C.act(full, { t: 'gift', id: WID(5000), gift: SCOOTER }, ctx()), 400, /200 presents/);
  assert.ok(C.changed(C.act(full, { t: 'gift', id: WID(5), gift: LEGO }, ctx())), 'one already there can still be corrected');
  throwsWith(() => C.act(l, { t: 'nope' }, ctx()), 400);
  throwsWith(() => C.act(l, null, ctx()), 400);
  // A damaged document still reads.
  assert.deepStrictEqual(C.giftsOf({ gifts: { nope: SCOOTER, [WID(1)]: null, [WID(2)]: { what: '', to: 'Mia', from: 'x' }, [WID(3)]: { what: 'Lego', to: 'Leo' }, [WID(4)]: { what: 'Kite', to: 'Mia', from: 'Gran', th: 'true', at: 'x' } } }), [{ id: WID(4), what: 'Kite', to: 'Mia', from: 'Gran', th: false, at: 0 }]);
});

test('ticking: one present thanked for, or a whole note at once - everything one person was given by one giver, however the names were capitalised; the same tick twice writes nothing; only a real true or false', () => {
  let d = list();
  assert.deepStrictEqual(C.act(d, { t: 'thank', id: WID(2), on: true }, ctx()), { set: { [`gifts.${WID(2)}.th`]: true }, del: [] });
  assert.ok(!C.changed(C.act(d, { t: 'thank', id: WID(1), on: true }, ctx())));
  assert.strictEqual(apply(d, { t: 'thank', id: WID(1), on: false }).gifts[WID(1)].th, false);
  for (const on of ['true', 1, null, undefined, {}]) throwsWith(() => C.act(d, { t: 'thank', id: WID(1), on }, ctx()), 400, /Tick it or untick it/);
  for (const id of [WID(99), '__proto__', null, 5, `${WID(1)}.th`]) throwsWith(() => C.act(d, { t: 'thank', id, on: true }, ctx()), 404);
  // The whole note: only what is not already ticked is written.
  assert.deepStrictEqual(C.act(d, { t: 'thanks', to: ' MIA ', from: 'grandma  JO', on: true }, ctx()), { set: { [`gifts.${WID(2)}.th`]: true }, del: [] });
  d = apply(d, { t: 'thanks', to: 'Mia', from: 'Grandma Jo', on: true });
  assert.deepStrictEqual([d.gifts[WID(1)].th, d.gifts[WID(2)].th, d.gifts[WID(3)].th, d.gifts[WID(4)].th], [true, true, false, false], 'Leo’s present from her and Mia’s from someone else are not touched');
  assert.ok(!C.changed(C.act(d, { t: 'thanks', to: 'Mia', from: 'Grandma Jo', on: true }, ctx())));
  assert.deepStrictEqual(Object.keys(C.act(d, { t: 'thanks', to: 'Mia', from: 'Grandma Jo', on: false }, ctx()).set).length, 2);
  assert.ok(!C.changed(C.act(d, { t: 'thanks', to: 'Nobody', from: 'Grandma Jo', on: true }, ctx())), 'a pair that is not there changes nothing');
  for (const on of ['true', 1, null, undefined]) throwsWith(() => C.act(d, { t: 'thanks', to: 'Mia', from: 'Grandma Jo', on }, ctx()), 400, /Tick it or untick it/);
  throwsWith(() => C.act(d, { t: 'thanks', to: '<b>', from: 'Grandma Jo', on: true }, ctx()), 400);
  assert.ok(!C.changed(C.act(d, { t: 'thanks', to: 'Mia', from: {}, on: true }, ctx())), 'a name that is not text matches nobody');
});

test('where the thank-yous stand, worked out on every read and never stored: each person and what they opened, newest first; one note for each giver and each person they gave to, with everything in it; a note is done only when all of it is ticked; givers with nothing left go last', () => {
  const p = C.plan(list());
  assert.deepStrictEqual(p.people.map((x) => [x.name, x.gifts.map((g) => g.what)]), [['Mia', ['Art set', 'Dinosaur book', 'Scooter']], ['Leo', ['iPad case', 'Lego']]]);
  assert.deepStrictEqual(p.notes.map((n) => [n.from, n.to, n.gifts.map((g) => g.what), n.done, n.some]), [['Grandma Jo', 'Mia', ['Scooter', 'Dinosaur book'], false, true], ['Grandma Jo', 'Leo', ['Lego'], false, false], ['Uncle Dev', 'Mia', ['Art set'], false, false], ['Uncle Dev', 'Leo', ['iPad case'], false, false]]);
  assert.deepStrictEqual([p.count, p.thanked, p.written, p.left, p.allDone, p.names, p.from, p.last.what, p.full], [5, 1, 0, 4, false, ['Mia', 'Leo'], ['Grandma Jo', 'Uncle Dev'], 'iPad case', false]);
  assert.deepStrictEqual(p.givers.map((g) => [g.name, g.left, g.notes.length]), [['Grandma Jo', 2, 2], ['Uncle Dev', 2, 2]]);
  // Both of Grandma Jo's notes written: she goes to the end.
  let d = apply(list(), { t: 'thanks', to: 'Mia', from: 'Grandma Jo', on: true });
  assert.deepStrictEqual([C.plan(d).written, C.plan(d).givers.map((g) => [g.name, g.left])], [1, [['Grandma Jo', 1], ['Uncle Dev', 2]]]);
  d = apply(d, { t: 'thanks', to: 'Leo', from: 'Grandma Jo', on: true });
  assert.deepStrictEqual(C.plan(d).givers.map((g) => [g.name, g.left]), [['Uncle Dev', 2], ['Grandma Jo', 0]]);
  d = apply(apply(d, { t: 'thanks', to: 'Mia', from: 'Uncle Dev', on: true }), { t: 'thank', id: WID(5), on: true });
  assert.deepStrictEqual([C.plan(d).allDone, C.plan(d).left, C.plan(d).thanked], [true, 0, 5]);
  // A new present from someone already thanked opens their note again.
  d = apply(d, { t: 'gift', id: WID(6), gift: { what: 'Socks', to: 'Leo', from: 'uncle dev' } });
  assert.deepStrictEqual([C.plan(d).allDone, C.plan(d).left, C.plan(d).notes.find((n) => n.to === 'Leo' && n.from === 'Uncle Dev').some], [false, 1, true]);
  const empty = C.plan(blank());
  assert.deepStrictEqual([empty.count, empty.notes, empty.people, empty.allDone, empty.last], [0, [], [], false, null]);
  for (const k of ['people', 'notes', 'givers', 'written', 'left']) assert.ok(!(k in list()), `${k} is stored`);
});

test('a start for a note: a fixed sentence with the giver, the presents and the person in it - "the scooter and the dinosaur book", brand names and numbers left as typed - and the whole list in words', () => {
  const p = C.plan(list());
  assert.strictEqual(C.noteText(p.notes[0]), 'Dear Grandma Jo,\n\nThank you so much for the scooter and the dinosaur book.\n\nLove from Mia');
  assert.strictEqual(C.noteText(p.notes[3]), 'Dear Uncle Dev,\n\nThank you so much for the iPad case.\n\nLove from Leo');
  assert.deepStrictEqual(['Scooter', 'iPad case', 'LEGO set', '2 books', 'a kite', 'X'].map(C.inline), ['scooter', 'iPad case', 'LEGO set', '2 books', 'a kite', 'X']);
  assert.deepStrictEqual([C.listed([]), C.listed(['a']), C.listed(['a', 'b']), C.listed(['a', 'b', 'c'])], ['', 'a', 'a and b', 'a, b and c']);
  assert.strictEqual(C.sayText(list()), ['Presents - who gave what', '', 'Mia:', '- Scooter (from Grandma Jo)', '- Dinosaur book (from grandma jo)', '- Art set (from Uncle Dev)', '', 'Leo:', '- Lego (from Grandma Jo)', '- iPad case (from Uncle Dev)'].join('\n'));
  assert.strictEqual(C.sayText(blank()), 'Presents - who gave what\nNothing yet.');
});

test('what the page is sent: the list and its version - never the link key; a list on a link is kept 90 days after its last change', () => {
  const v = C.view({ ...list(), id: G.newListId(), share: G.newKey(), v: 7, createdAt: 'x', updatedAt: 'y' });
  assert.deepStrictEqual(Object.keys(v).sort(), ['gifts', 'id', 't', 'title']);
  assert.strictEqual(v.t, '7');
  assert.ok(!JSON.stringify(v).includes('share'));
  assert.deepStrictEqual(Object.keys(v.gifts[WID(1)]).sort(), ['at', 'from', 'th', 'to', 'what']);
  assert.deepStrictEqual([C.view({ title: 5, gifts: 'x', v: 'x' }).title, C.view({}).t], ['Presents', '0']);
  assert.ok(!C.expired({ updatedAt: new Date(NOW - 90 * DAY).toISOString() }, NOW));
  assert.ok(C.expired({ updatedAt: new Date(NOW - 90 * DAY - 1).toISOString() }, NOW));
  assert.ok(C.expired({}, NOW) && C.expired({ updatedAt: 'never' }, NOW));
});

test('putting a list a phone already holds on a link: its name and presents are cleaned on the way in, ticks included, and nothing else posted is read', () => {
  const mine = list();
  const held = C.view(mine);
  const d = C.cleanList({ ...held, share: 'x', v: 9, id: 'mine', owner: 'me' }, NOW);
  assert.deepStrictEqual(Object.keys(d).sort(), ['gifts', 'title']);
  assert.deepStrictEqual(d.gifts, mine.gifts);
  assert.deepStrictEqual(C.cleanList({}, NOW), { title: 'Presents', gifts: {} });
  assert.deepStrictEqual(C.cleanList({ gifts: { [WID(1)]: { ...SCOOTER, th: 'yes' } } }, NOW).gifts[WID(1)], { ...SCOOTER, th: false, at: NOW });
  throwsWith(() => C.cleanList({ gifts: { nope: SCOOTER } }, NOW), 400);
  throwsWith(() => C.cleanList({ gifts: { [WID(1)]: { ...SCOOTER, what: '<b>' } } }, NOW), 400);
  throwsWith(() => C.cleanList({ gifts: { [WID(1)]: { what: 'Lego', to: 'Leo' } } }, NOW), 400);
  throwsWith(() => C.cleanList({ title: `x${AT}y.example` }, NOW), 400);
  throwsWith(() => C.cleanList({ gifts: Object.fromEntries(Array.from({ length: 201 }, (_, i) => [WID(i), SCOOTER])) }, NOW), 400, /200 presents/);
});

test('no clock and no dice in the rules: "now" and every id are handed in', () => {
  const src = read('public/whofrom-core.js').replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.ok(!/Date\.now|Math\.random|new Date\(|crypto|performance\.now/.test(src));
  assert.strictEqual(C.act(blank(), { t: 'gift', id: WID(1), gift: SCOOTER }, { now: 5 }).set[`gifts.${WID(1)}`].at, 5);
  const l = list();
  assert.deepStrictEqual(C.plan(l), C.plan(l));
});

test('the example: built by the same rules with no dice, every name clean; thirteen presents for three people from six givers, twelve notes and three of them written - so there is something to see', () => {
  const d = D.make();
  assert.deepStrictEqual(D.make(), d);
  assert.deepStrictEqual(C.cleanList(C.view(d), NOW), { title: 'Christmas morning', gifts: d.gifts });
  const p = C.plan(d);
  assert.deepStrictEqual([p.count, p.thanked, p.notes.length, p.written, p.left, p.people.map((x) => [x.name, x.gifts.length])], [13, 4, 12, 3, 9, [['Mia', 6], ['Leo', 5], ['Dad', 2]]]);
  assert.deepStrictEqual([p.givers.length, p.givers[5].name, p.givers[5].left, p.last.to], [6, 'Auntie Mel', 0, 'Leo']);
  assert.ok(!/Math\.random|Date\.now|new Date\(/.test(read('public/demo.js')));
});

test('every text colour holds 4.5:1 on its surface in both themes; the lab card’s two colours hold white text, stand 20+ in CIE Lab from the cards that demand it and are the farthest left from every other card (12.1+) and its emoji is on no other card - drop #102 on 2026-12-24; 44px targets; motion only when asked for; no gradients', () => {
  const css = read('public/app.css');
  const tokens = (block) => Object.fromEntries([...block.matchAll(/--([a-z0-9-]+):\s*(#[0-9a-f]{6})/gi)].map((m) => [m[1], m[2].toLowerCase()]));
  const light = tokens(css.slice(css.indexOf(':root {'), css.indexOf('@media (prefers-color-scheme: dark)')));
  const darkBlock = css.slice(css.indexOf(':root[data-theme="dark"]'));
  const dark = tokens(darkBlock.slice(0, darkBlock.indexOf('}')));
  assert.deepStrictEqual(tokens(css.slice(css.indexOf('@media (prefers-color-scheme: dark)'), css.indexOf(':root[data-theme="dark"]'))), dark, 'both dark blocks agree');
  assert.deepStrictEqual([light.bg, dark.bg, light.accent, dark.accent], ['#ffffff', '#000000', '#3e5e42', '#b9dcbd']);
  for (const [name, t] of [['light', light], ['dark', dark]]) {
    const ok = (fg, bg, min) => assert.ok(ratio(t[fg], t[bg]) >= (min || 4.5), `${name} ${fg} on ${bg}: ${ratio(t[fg], t[bg]).toFixed(2)}`);
    for (const fg of ['text', 'muted', 'link']) for (const bg of ['bg', 'card2', 'sheet']) ok(fg, bg);
    ok('accent-ink', 'accent'); ok('link', 'accent-bg'); ok('text', 'accent-bg'); ok('bg', 'text'); ok('accent', 'bg'); ok('accent', 'sheet');
    for (const k of ['good', 'warn', 'bad']) { ok(k, `${k}-bg`); ok(k, 'bg'); ok(k, 'sheet'); }
    ok('brand', 'bg', 3); ok('line2', 'bg', 1.3);
  }
  const LAB = require('../../../lab');
  const lab = LAB.get('whofrom');
  assert.ok(lab, 'Whofrom is in lab.js');
  assert.deepStrictEqual([lab.dropped, lab.status, lab.onAsk, LAB.APPS.indexOf(lab) + 1], ['2026-12-24', 'testing', undefined, 102]);
  assert.deepStrictEqual([lab.color, lab.color2, light.brand], ['#3e5e42', '#b0622c', '#3e5e42']);
  assert.ok(ratio('#ffffff', lab.color) >= 4.5 && ratio('#ffffff', lab.color2) >= 4.5, 'the lab card colours hold white text');
  // 20+ from each card whose own test demands 20 of every other card, and
  // 12.1+ from every other card that existed when Whofrom dropped: these
  // are the farthest there were. A later card answers for its own distance.
  const STRICT = ['snug', 'ladle', 'spotted', 'reset', 'trek', 'stars', 'punch', 'arrivals', 'baste', 'doorbuster'];
  const mineAt = LAB.APPS.indexOf(lab);
  const VS = String.fromCharCode(0xFE0F);
  LAB.APPS.forEach((a, i) => {
    if (a.slug === 'whofrom') return;
    assert.notStrictEqual(a.emoji.split(VS).join(''), lab.emoji.split(VS).join(''), `${a.slug} has the same emoji`);
    if (i > mineAt) return;
    const min = STRICT.includes(a.slug) ? 20 : 12.1;
    for (const c of [a.color, a.color2]) for (const mine of [lab.color, lab.color2]) assert.ok(labDist(mine, c) >= min, `${mine} is ${labDist(mine, c).toFixed(1)} from ${a.slug}'s ${c}`);
  });
  // What the comment in lab.js says was measured.
  assert.ok([LAB.get('fluent').color, LAB.get('fluent').color2].some((c) => labDist(lab.color, c).toFixed(2) === '12.14'));
  assert.ok([LAB.get('leash').color, LAB.get('leash').color2].some((c) => labDist(lab.color2, c).toFixed(2) === '12.13'));
  assert.deepStrictEqual([ratio('#ffffff', lab.color).toFixed(2), ratio('#ffffff', lab.color2).toFixed(2)], ['7.28', '4.54']);
  assert.strictEqual(lab.features.length, 4);
  assert.ok(read('public/icon.svg').includes(lab.color));
  // Targets.
  assert.match(css, /\.btn \{[^}]*min-height: 48px/); assert.match(css, /\.btn\.small \{[^}]*min-height: 44px/);
  assert.match(css, /\.tabbar button \{[^}]*min-height: 48px/); assert.match(css, /\.input \{[^}]*min-height: 48px/);
  assert.match(css, /\.link-btn \{[^}]*min-height: 44px/); assert.match(css, /\.gbtn \{[^}]*min-height: 44px/);
  assert.match(css, /\.item \{[^}]*min-height: 56px/); assert.match(css, /\.mk \{[^}]*min-height: 44px/); assert.match(css, /\.tn \{[^}]*min-height: 64px/);
  assert.match(css, /body \{[^}]*overflow-x: hidden/);
  // Motion: every animation and transition sits inside the no-preference block.
  const start = css.indexOf('@media (prefers-reduced-motion: no-preference)');
  const end = css.indexOf('@media print');
  assert.ok(start > 0 && end > start);
  const outside = css.slice(0, start) + css.slice(end);
  assert.ok(!/\b(animation|transition)\s*:/.test(outside) && !/@keyframes/.test(outside), 'motion outside the no-preference block');
  assert.ok(!/gradient\(/.test(css) && !/@import|url\(/.test(css), 'no gradients, nothing fetched');
  assert.ok(!/font-family:/.test(css), 'system fonts only');
  // The brand's dot is the only `.mark`; a tick is `.mk`.
  assert.ok(!/class="mark"/.test(read('public/app.js')) && /\.brand \.mark/.test(css));
  // Nothing left over from the app this one's scaffold came from.
  for (const f of ['public/app.css', 'public/app.js', 'public/index.html', 'public/whofrom-core.js', 'public/demo.js', 'public/manifest.webmanifest', 'public/icon.svg', 'server.js', 'lib/lists.js', 'lib/store.js', 'package.json']) assert.ok(!/platter|\bdish(es)?\b|\bcourses?\b|7400e0|vegetarian|\.tally|\.gap\b|potluck|\bdinners?\b|bringing/i.test(read(f)), `${f} still talks about the app it was built from`);
});

test('the page’s promises: no inline script, handler or style attribute anywhere; every script and style is this app’s own and relative; the verify banner is wired; the link’s key travels in a header and leaves the address bar; every name is escaped; a present half typed survives a redraw; every button the page draws has a handler, every form a reader, and every action it sends has a rule', () => {
  const html = read('public/index.html');
  assert.ok(!/<script(?![^>]*\bsrc=)/i.test(html), 'an inline script');
  assert.ok(!/\son[a-z]+\s*=/i.test(html) && !/\sstyle\s*=/i.test(html) && !/<style/i.test(html));
  const srcs = [...html.matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]);
  assert.deepStrictEqual(srcs, ['whofrom-core.js', 'demo.js', 'verify-banner.js', 'app.js']);
  assert.ok(html.includes('<script src="verify-banner.js" data-mount="api/auth" defer></script>'));
  for (const m of html.replace(/<!-- lab:og[\s\S]*?\/lab:og -->/, '').matchAll(/(?:href|src)="([^"]+)"/g)) assert.ok(!/^(https?:)?\/\//.test(m[1]) && !m[1].startsWith('/'), `${m[1]} is not relative`);
  for (const f of [...srcs, 'app.css', 'icon.svg', 'manifest.webmanifest']) assert.ok(fs.existsSync(path.join(ROOT, 'public', f)), `${f} does not exist`);
  assert.ok(html.includes('<title>Whofrom - who gave what</title>'));
  const js = read('public/app.js');
  assert.ok(!/style\s*=|\.style\.|setAttribute\('style|\son[a-z]+=|<script/i.test(js), 'the page writes a style or a handler');
  assert.ok(!/geolocation|getUserMedia|Notification|navigator\.contacts|eval\(|new Function|MediaRecorder|document\.cookie|mailto:|sms:/.test(js));
  assert.ok(js.includes("const BASE = location.pathname.replace(/[^/]*$/, '');") && js.includes('fetch(BASE + url'));
  assert.ok(!/fetch\(['"]\//.test(js), 'a URL that is not relative to BASE');
  assert.ok(js.includes("headers['X-Whofrom-Link'] = state.share.key"));
  assert.ok(js.indexOf("history.replaceState(null, '', location.pathname + location.search);") < js.indexOf('await takeLink(link);'));
  assert.ok(!/api\/l\/[^`'"]*\.key/.test(js), 'the key is never put in a URL the server sees');
  // Everything drawn from the list is escaped.
  for (const raw of ['>${g.what}<', '${g.from}<', 'from ${g.from}', '>${per.name}<', '>${gv.name}<', 'From ${n.to}<', '>${n}<', '>${state.doc.title}<', '"${state.doc.title}"', '"${g.what}"', '"${g.to}"', '"${g.from}"', '>${Core.noteText(n)}<']) assert.ok(!js.includes(raw), `${raw} is drawn unescaped`);
  assert.ok(js.includes('<span class="t">${esc(g.what)}</span>') && js.includes('<div class="pre" id="notetext">${esc(Core.noteText(n))}</div>') && js.includes('${esc(Core.listed(n.gifts.map((g) => g.what)))}'));
  // The chips are read back by index from lists the page built, never from the DOM.
  assert.ok(js.includes('const s = list[Number(el.dataset.i)];') && js.includes('const n = notesNow[Number(el.dataset.i)];'));
  assert.ok(js.includes('// Redrawing must not eat a present that is half typed.'));
  // An answer that arrives after the page moved on (the example opened) is dropped.
  assert.strictEqual((js.match(/if \(state\.share !== sh\) return/g) || []).length, 4);
  // Every data-act the page writes has a handler, and every handler is used.
  const acts = new Set([...(html + js).matchAll(/data-act="([a-z-]+)"/g)].map((m) => m[1]));
  const block = js.slice(js.indexOf('const acts = {'), js.indexOf("document.addEventListener('click'"));
  const handled = new Set([...block.matchAll(/^ {4}(?:async )?'?([a-z-]+)'?\(/gm)].map((m) => m[1]));
  assert.ok(acts.size >= 22, String(acts.size));
  for (const a of acts) assert.ok(handled.has(a), `nothing handles data-act="${a}"`);
  for (const a of handled) assert.ok(acts.has(a), `a handler nothing calls: ${a}`);
  const forms = new Set([...js.matchAll(/data-form="([a-z]+)"/g)].map((m) => m[1]));
  assert.deepStrictEqual([...forms].sort(), ['details', 'edit', 'gift']);
  assert.ok(js.includes('const forms = { gift: submitGift, edit: submitEdit, details: submitDetails };'));
  // Every action the page sends is one the door knows - and it sends them all.
  const core = read('public/whofrom-core.js');
  const sent = new Set([...js.matchAll(/\{ t: '([a-z]+)'/g)].map((m) => m[1]));
  assert.deepStrictEqual([...sent].sort(), ['details', 'gift', 'thank', 'thanks', 'ungift']);
  assert.deepStrictEqual([...new Set([...core.matchAll(/a\.t === '([a-z]+)'/g)].map((m) => m[1]))].sort(), [...sent].sort(), 'a rule the page never uses, or the other way round');
  const tabs = [...html.matchAll(/data-act="tab" data-tab="([a-z]+)"/g)].map((m) => m[1]);
  assert.deepStrictEqual(tabs, ['open', 'thanks', 'more', 'open', 'thanks', 'more']);
  assert.ok(js.includes("main.innerHTML = state.tab === 'thanks' ? thanksPage(p) : morePage(p);"));
  // Every class the page writes exists in the stylesheet.
  const css = read('public/app.css');
  const classes = new Set([...js.matchAll(/class="([a-z0-9 -]+)"/g)].flatMap((m) => m[1].split(' ')).filter(Boolean));
  assert.ok(classes.size >= 40, String(classes.size));
  for (const c of [...classes, 'short', 'ok', 'sheet', 'toast', 'tabbar', 'topnav']) assert.ok(new RegExp(`\\.${c}[ .{:,\\[>+]`).test(css), `.${c} has no style`);
  // A tick says which note it is to someone who cannot see the row.
  assert.ok(js.includes('aria-pressed="${n.done}"><span class="vh">${esc(n.to)} to ${esc(n.from)}: </span>'));
  assert.ok(js.includes("document.visibilityState === 'visible' && !sheetOpen() && state.tab !== 'more') refresh(true); }, 8000);"));
  const man = JSON.parse(read('public/manifest.webmanifest'));
  assert.deepStrictEqual([man.start_url, man.name], ['./', 'Whofrom']);
});

test('the copy and the switches: no model is called and none is claimed; the page says what is kept, that a link lets its holder change the list, and that the note’s start is a fixed sentence it sends nowhere; the memory switch is refused on Cloud Run; the notes carry no address or session link', () => {
  const pkg = JSON.parse(read('package.json'));
  assert.deepStrictEqual(Object.keys(pkg.dependencies).sort(), ['@google-cloud/firestore', '@simplewebauthn/server', 'express']);
  assert.ok(pkg.scripts.test.includes('REQUIRE_VERIFIED_FOR_FREE_AI=0') && pkg.scripts.test.includes('WHOFROM_MEMORY=1'));
  const server = read('server.js');
  assert.ok(!/anthropic|claude|openai|messages\.create|FAKE_AI|sendgrid|twilio/i.test(server.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '')), 'the server has no model client and sends nothing');
  assert.ok(!/requireBudget|recordUsage/.test(server));
  const page = read('public/app.js') + read('public/index.html');
  assert.ok(page.includes('Free, no sign-in, no AI.') && page.includes('No email, no account, no AI, and nothing about who opened it.'));
  assert.ok(!/\bAI-powered|smart suggestions|we use AI|powered by|guaranteed|written for you|we(’|')ll (send|email|post)|personali[sz]ed|heartfelt/i.test(page), 'it does not promise a note it cannot write or send');
  assert.ok(page.includes('The start for each note is a fixed sentence with your words dropped in. Nobody wrote it for you, and it sends nothing'));
  assert.ok(page.includes('A start, not the note'));
  assert.ok(page.includes('Anyone with it can read the list and change it.'));
  assert.ok(page.includes('deleted 90 days after it was last changed') && page.includes('Until you put it on a link, all of it stays on this phone.'));
  assert.strictEqual(C.LIMITS.keepDays, 90);
  const store = read('lib/store.js');
  assert.ok(store.includes("if (MEMORY && process.env.K_SERVICE)") && store.includes("process.env.WHOFROM_COLLECTION_PREFIX"));
  const md = read('CLAUDE.md');
  for (const need of ['No model', '90 days', 'X-Whofrom-Link', 'Not built, on purpose', 'everyday', '`noteText`', 'fixed sentence', 'Stashed', 'Kindly', 'Stamped']) assert.ok(md.includes(need), `CLAUDE.md does not mention ${need}`);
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
// The server stands on the evening of Thursday, December 24, 2026.
let tick = 0;
clock.now = () => NOW + (++tick);
const GONE = 'This list isn’t here any more. It may have been deleted, or the link was switched off.';
const H = 'X-Whofrom-Link';
const LIST = (over) => ({ title: 'Christmas morning', gifts: { [WID(1)]: SCOOTER, [WID(2)]: BOOK }, ...(over || {}) });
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
const GIFT_KEYS = ['at', 'from', 'th', 'to', 'what'];

test('signed out: the page, its headers and the health check answer; nothing needs an account; an unknown API path is a JSON 404', async () => {
  const c = client();
  const page = await c('GET', '/');
  assert.strictEqual(page.status, 200);
  assert.ok(page.text.includes('<title>Whofrom - who gave what</title>'));
  assert.strictEqual(page.headers.get('content-security-policy'), "script-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'self' https://strongtechnicalconsulting.com https://www.strongtechnicalconsulting.com");
  assert.strictEqual(page.headers.get('x-content-type-options'), 'nosniff');
  assert.strictEqual(page.headers.get('referrer-policy'), 'no-referrer');
  assert.strictEqual(page.headers.get('x-powered-by'), null);
  for (const f of ['app.js', 'app.css', 'whofrom-core.js', 'demo.js', 'verify-banner.js', 'icon.svg', 'manifest.webmanifest']) assert.strictEqual((await c('GET', `/${f}`)).status, 200, f);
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
  assert.strictEqual((await c('POST', '/api/lists', LIST(), { 'Sec-Fetch-Site': 'same-origin', Origin: base.replace(/\/whofrom$/, '') })).status, 200);
  const sw = await share();
  assert.strictEqual((await client()('DELETE', `/api/l/${sw.id}`, undefined, { [H]: sw.key, 'Sec-Fetch-Site': 'cross-site' })).status, 403);
  assert.strictEqual((await sw.open().get()).status, 200);
});

test('putting a list on a link: no account; the phone sends what it holds and is answered once with the id and key; what is stored is the cleaned list and nothing else that was posted; a full list fits in one request', async () => {
  const c = client();
  const r = await c('POST', '/api/lists', { ...LIST(), share: 'A'.repeat(22), v: 50, id: 'mine', createdAt: 'x', owner: { name: 'x' }, gifts: { [WID(1)]: { ...SCOOTER, price: 80, shop: 'Toy shop', th: true } } });
  assert.strictEqual(r.status, 200, r.text);
  assert.ok(C.isListId(r.data.id) && C.isKey(r.data.key) && r.data.key !== 'A'.repeat(22));
  assert.strictEqual(r.headers.get('cache-control'), 'no-store');
  assert.strictEqual(r.headers.get('x-robots-tag'), 'noindex, nofollow');
  assert.deepStrictEqual(Object.keys(r.data.g).sort(), ['gifts', 'id', 't', 'title']);
  const doc = await store.get('lists', r.data.id);
  assert.deepStrictEqual(Object.keys(doc).sort(), DOC_KEYS);
  assert.deepStrictEqual([Object.keys(doc.gifts[WID(1)]).sort(), doc.gifts[WID(1)].th], [GIFT_KEYS, true]);
  assert.strictEqual(r.set.length, 0, 'no cookie is set: the link is the only key');
  const e = await client()('POST', '/api/lists', {});
  assert.deepStrictEqual([e.status, e.data.g.title, Object.keys(e.data.g.gifts).length], [200, 'Presents', 0]);
  const demo = await client()('POST', '/api/lists', C.view(D.make()));
  assert.deepStrictEqual([demo.status, Object.keys(demo.data.g.gifts).length, C.plan(demo.data.g).written], [200, 13, 3]);
  const gifts = {}; for (let i = 0; i < 200; i++) gifts[WID(i)] = { what: 'A present whose name is forty characters', to: 'A twenty-four char name', from: 'A twenty-four char name', th: true };
  const max = await client()('POST', '/api/lists', { title: 'x'.repeat(60), gifts });
  assert.deepStrictEqual([max.status, Object.keys(max.data.g.gifts).length], [200, 200]);
  const bad = await client()('POST', '/api/lists', LIST({ title: `mail me ${['x', 'example.com'].join(AT)}` }));
  assert.deepStrictEqual([bad.status, /email/.test(bad.data.error)], [400, true]);
  assert.strictEqual((await client()('POST', '/api/lists', LIST({ gifts: { [WID(1)]: { what: 'Lego', to: 'Leo' } } }))).status, 400);
});

test('two phones, one list: the second opens the link, both note presents, each sees the other’s on its next read; a whole note ticked at once; "since" answers "same" when nothing moved', async () => {
  const sw = await share();
  const a = sw.open(), b = sw.open();
  const first = await b.get();
  assert.deepStrictEqual([first.status, Object.keys(first.data.g.gifts).length, first.data.g.t], [200, 2, '1']);
  assert.deepStrictEqual((await b.get('?since=1')).data, { same: true, t: '1' });
  const add = await b.act({ t: 'gift', id: WID(3), gift: { ...LEGO, th: true, at: 5, price: 30 } });
  assert.deepStrictEqual([add.status, add.data.g.gifts[WID(3)].to, add.data.g.gifts[WID(3)].th, add.data.g.gifts[WID(3)].at > NOW, add.data.g.t], [200, 'Leo', false, true, '2'], 'a new present is not thanked for, and its time is the server’s');
  const note = await a.act({ t: 'thanks', to: 'Mia', from: 'Grandma Jo', on: true });
  assert.deepStrictEqual([note.data.g.gifts[WID(1)].th, note.data.g.gifts[WID(2)].th, note.data.g.gifts[WID(3)].th, note.data.g.t], [true, true, false, '3'], 'one write for the two presents');
  const seen = await b.get('?since=2');
  assert.deepStrictEqual([Object.keys(seen.data.g.gifts).length, C.plan(seen.data.g).written, seen.data.g.t], [3, 1, '3']);
  // The same taps again change nothing and the version stays.
  assert.strictEqual((await b.act({ t: 'gift', id: WID(3), gift: LEGO })).data.g.t, '3');
  assert.strictEqual((await a.act({ t: 'thanks', to: 'mia', from: 'GRANDMA JO', on: true })).data.g.t, '3');
  assert.strictEqual((await b.act({ t: 'thank', id: WID(1), on: false })).data.g.gifts[WID(1)].th, false);
  // One corrects who it was from while the other ticks it: both land.
  await a.act({ t: 'gift', id: WID(3), gift: { ...LEGO, from: 'Uncle Dev' } });
  const both = await b.act({ t: 'thank', id: WID(3), on: true });
  assert.deepStrictEqual([both.data.g.gifts[WID(3)].from, both.data.g.gifts[WID(3)].th], ['Uncle Dev', true]);
  assert.strictEqual((await b.act({ t: 'details', title: 'Leo’s birthday' })).data.g.title, 'Leo’s birthday');
  assert.strictEqual((await a.act({ t: 'ungift', id: WID(2) })).data.g.gifts[WID(2)], undefined);
  assert.strictEqual((await b.act({ t: 'thank', id: WID(2), on: true })).status, 404, 'a present someone took off cannot be ticked');
  assert.strictEqual((await a.act({ t: 'nope' })).status, 400);
  assert.strictEqual((await a.act(undefined)).status, 400);
});

test('many taps at once: twenty phones each note a present at the same moment and all twenty are on the list; the same present sent twenty times is on once; twenty ticks of one note write once', async () => {
  const sw = await share();
  const adds = await Promise.all(Array.from({ length: 20 }, (_, i) => sw.open().act({ t: 'gift', id: WID(100 + i), gift: { ...LEGO, what: `Present ${i}` } })));
  assert.ok(adds.every((r) => r.status === 200), adds.map((r) => r.status).join());
  const g = (await sw.open().get()).data.g;
  assert.deepStrictEqual([Object.keys(g.gifts).length, g.t], [22, '21']);
  const same = await Promise.all(Array.from({ length: 20 }, () => sw.open().act({ t: 'gift', id: WID(500), gift: LEGO })));
  assert.ok(same.every((r) => r.status === 200));
  const ticks = await Promise.all(Array.from({ length: 20 }, () => sw.open().act({ t: 'thanks', to: 'Mia', from: 'Grandma Jo', on: true })));
  assert.ok(ticks.every((r) => r.status === 200));
  const g2 = (await sw.open().get()).data.g;
  assert.deepStrictEqual([Object.keys(g2.gifts).length, g2.gifts[WID(1)].th, g2.gifts[WID(2)].th, g2.t], [23, true, true, '23'], 'two writes, not forty');
  // Without the queue the same adds lose rows - the queue is what keeps them.
  const lid = G.newListId();
  await store.set('lists', lid, { gifts: {}, v: 1 });
  await Promise.all([1, 2, 3].map((i) => store._unsafeUpdate('lists', lid, (cur) => ({ ...cur, gifts: { ...cur.gifts, [WID(i)]: 1 } }))));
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
    const r = await c(m, p, m === 'POST' ? { action: { t: 'ungift', id: WID(1) } } : undefined, h);
    assert.deepStrictEqual([r.status, r.data], [404, { error: GONE, code: 'gone' }], `${m} ${p}`);
  }
  assert.strictEqual(Object.keys((await sw.open().get()).data.g.gifts).length, 2, 'nothing was changed by any of it');
  const a = sw.open(), b = sw.open();
  assert.deepStrictEqual((await a.del()).data, { ok: true });
  assert.deepStrictEqual((await b.get()).data, { error: GONE, code: 'gone' });
  assert.deepStrictEqual((await b.act({ t: 'ungift', id: WID(1) })).data, { error: GONE, code: 'gone' });
  assert.strictEqual(await store.get('lists', sw.id), null);
  assert.strictEqual((await other.open().get()).status, 200);
});

test('a list on a link is deleted by the read that finds it 90 days after its last change, and a change starts the 90 days again', async () => {
  const sw = await share();
  const p = sw.open();
  const real = clock.now;
  try {
    clock.now = () => NOW + 89 * DAY;
    assert.strictEqual((await p.get()).status, 200);
    assert.strictEqual((await p.act({ t: 'details', title: 'Still here' })).status, 200);
    clock.now = () => NOW + 178 * DAY;
    assert.strictEqual((await p.get()).status, 200, 'kept: it changed on day 89');
    clock.now = () => NOW + 180 * DAY;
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

test('hostile input: a huge body is a 413, broken JSON a 400, markup and addresses never get in, ids that look like object keys do nothing, and nothing the server did not mean to say is said', async () => {
  const sw = await share();
  const p = sw.open();
  const big = await p.c('POST', `/api/l/${sw.id}/act`, JSON.stringify({ action: { t: 'details', title: 'x'.repeat(70000) } }), { [H]: sw.key });
  assert.deepStrictEqual([big.status, big.data.error], [413, 'That is too much to send at once.']);
  const broken = await p.c('POST', `/api/l/${sw.id}/act`, '{"action": ', { [H]: sw.key });
  assert.deepStrictEqual([broken.status, broken.data.error], [400, 'That request could not be read.']);
  for (const text of ['<script>alert(1)</script>', `me${AT}example.com`, 'http://x.example/y', PHONE, `${RLO}<b>`]) {
    for (const action of [{ t: 'gift', id: WID(9), gift: { ...LEGO, what: text } }, { t: 'gift', id: WID(9), gift: { ...LEGO, to: text } }, { t: 'gift', id: WID(9), gift: { ...LEGO, from: text } }, { t: 'gift', id: WID(1), gift: { ...SCOOTER, from: text } }, { t: 'thanks', to: text, from: 'Grandma Jo', on: true }, { t: 'thanks', to: 'Mia', from: text, on: true }, { t: 'details', title: text }]) {
      const r = await p.act(action);
      assert.strictEqual(r.status, 400, `${action.t}: ${text}`);
      assert.ok(!r.text.includes('<script>'));
    }
  }
  for (const id of ['__proto__', 'constructor', 'gifts', 'title', `${WID(1)}.th`, '', null, 5, { a: 1 }]) {
    assert.strictEqual((await p.act({ t: 'gift', id, gift: LEGO })).status, 400);
    assert.strictEqual((await p.act({ t: 'ungift', id })).status, 200);
    assert.strictEqual((await p.act({ t: 'thank', id, on: true })).status, 404);
    assert.strictEqual((await p.act({ t: 'thank', id: WID(1), on: id })).status, 400);
    assert.strictEqual((await p.act({ t: 'thanks', to: 'Mia', from: 'Grandma Jo', on: id })).status, 400);
  }
  for (const who of [{ a: 1 }, ['Mia'], 5, null]) assert.strictEqual((await p.act({ t: 'thanks', to: who, from: who, on: true })).status, 200, 'a name that is not text matches nobody and changes nothing');
  const g = (await p.get()).data.g;
  assert.deepStrictEqual([Object.keys(g.gifts).sort(), g.gifts[WID(1)].what, g.gifts[WID(1)].th, g.gifts[WID(2)].th, g.title, g.t], [[WID(1), WID(2)], 'Scooter', false, false, 'Christmas morning', '1']);
  assert.strictEqual(({}).polluted, undefined);
  const real = store.transactKeys;
  store.transactKeys = async () => { throw new Error('secret detail at /srv/app'); };
  const quiet = console.error; console.error = () => {};
  try {
    const r = await p.act({ t: 'ungift', id: WID(1) });
    assert.deepStrictEqual([r.status, r.data], [500, { error: 'Could not save that.' }]);
  } finally { store.transactKeys = real; console.error = quiet; }
});

test('the shared account is mounted like every lab app’s - and nothing in Whofrom asks for it or spends from it', async () => {
  const c = client();
  const r = await c('POST', '/api/auth/register', { email: ['wren', 'example.com'].join(AT), password: 'a long enough password' });
  assert.strictEqual(r.status, 200, r.text);
  assert.strictEqual((await c('GET', '/api/auth/me')).data.signedIn, true);
  const sw = await share(undefined, c);
  assert.strictEqual((await c('GET', `/api/l/${sw.id}`)).status, 404, 'being signed in opens nothing');
  assert.strictEqual((await sw.open().get()).status, 200);
  assert.ok(identityStore);
});

test('what the store holds: lists on a link and nothing else - what each present was, two first names, a tick and the link key; no price, no address of any kind, no account id, no cookie', async () => {
  const c = client();
  await c('POST', '/api/auth/register', { email: ['ivo', 'example.com'].join(AT), password: 'a long enough password' });
  const sw = await share(undefined, c);
  await sw.open(c).act({ t: 'gift', id: WID(3), gift: { ...LEGO, price: 30, noted_by: 'Ivo' } });
  const all = JSON.parse(store._dump());
  assert.deepStrictEqual(all.map((x) => x[0]), ['lists']);
  const dump = store._dump();
  assert.ok(!dump.includes('example.com') && !dump.includes(c.ip), 'no address of either kind');
  assert.ok(!/"(price|noted_by|shop|ip|ua)":|"Ivo"/.test(dump));
  const doc = await store.get('lists', sw.id);
  assert.deepStrictEqual(Object.keys(doc).sort(), DOC_KEYS);
  assert.deepStrictEqual([doc.share, doc.v, Object.keys(doc.gifts[WID(3)]).sort()], [sw.key, 2, GIFT_KEYS]);
});

/* ---------------- run ---------------- */

(async () => {
  const hostApp = express();
  hostApp.set('trust proxy', 1);
  hostApp.disable('x-powered-by');
  hostApp.use('/whofrom', app);
  const server = http.createServer(hostApp).listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/whofrom`;
  let failed = 0;
  for (const t of tests) {
    try { await t.fn(); console.log(`  ok  ${t.name}`); } catch (err) { failed++; console.log(`  FAIL ${t.name}\n       ${err.stack.split('\n').slice(0, 8).join('\n       ')}`); }
  }
  server.close();
  console.log(`\n${tests.length - failed}/${tests.length} passed`);
  process.exit(failed ? 1 : 0);
})();
