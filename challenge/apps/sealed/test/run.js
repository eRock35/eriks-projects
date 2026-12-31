// The rules first (text, ids and the link, the day it opens, a prediction,
// shut and open, the details, what leaves the server, where the capsule
// stands, the example), then the look, the page's promises and the copy,
// then end to end against the memory store:
//   SEALED_MEMORY=1 node test/run.js   (or `npm test`)
//
// The HTTP half drives the real Express app mounted under /sealed, the
// way the lab mounts it, so the parser, the headers and the limiters run
// as deployed. The server's clock is stood on New Year's Eve
// (`clock.now`) and moved forward a year to open the capsule. Every name
// here is made up; phone numbers are built from pieces so no file carries
// one.

const assert = require('assert');
const fs = require('fs');
const http = require('http');
const path = require('path');
const express = require('express');

if (process.env.SEALED_MEMORY !== '1') {
  console.error('run with SEALED_MEMORY=1');
  process.exit(1);
}

const { app, store, identityStore, clock, LIMITS } = require('../server');
const C = require('../public/sealed-core');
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

const VIEW_KEYS = ['id', 'notes', 'open', 't', 'title'];
const NOTE_KEYS = ['at', 'hit', 'text', 'who'];

/* A capsule built by hand for the rules. */
const NOW = Date.parse('2026-12-31T22:00:00Z');
const TODAY = '2026-12-31';
const OPEN = '2027-12-31';
const NID = (n) => `n${String(n).padStart(8, '0')}`;
let seq = 0;
const ctx = (today) => ({ now: NOW + (++seq) * 1000, today: today || TODAY });
const blank = () => ({ title: 'Time capsule', open: OPEN, v: 0, notes: {} });
const apply = (doc, action, today) => { const c = C.act(doc, action, ctx(today)); return C.changed(c) ? C.patch(doc, c) : doc; };
const SNOW = { who: 'Ana', text: 'It snows in April' };
const DOG = { who: 'Ben', text: 'Somebody here gets a dog' };
const MOVE = { who: 'Ana', text: 'Ben moves house' };
/** Three predictions from two people, sealed tonight for a year. */
function capsule() {
  let d = blank();
  [SNOW, DOG, MOVE].forEach((note, i) => { d = apply(d, { t: 'note', id: NID(i + 1), note }); });
  return d;
}
const WORDS = /snows|a dog|moves house/;

test('text: a prediction, a first name and the capsule’s name - cleaned to one line and a length; an email address, a link, a phone number and markup are refused with a reason, never quietly changed', () => {
  assert.strictEqual(C.tidy(`  It${ZW}   snows\n`), 'It snows');
  assert.strictEqual(C.tidy(`a${RLO}b`), 'a b');
  assert.strictEqual(C.cleanTitle('  New   Year '), 'New Year');
  throwsWith(() => C.cleanTitle('x'.repeat(61)), 400, /60 characters/);
  for (const bad of ['<b>Snow</b>', `me${AT}example.com`, `me${FW_AT}example.com`, 'see www.example.com', 'https://x.example', 'ana.co', PHONE]) {
    throwsWith(() => C.cleanNote({ ...SNOW, text: bad }, 1), 400);
    throwsWith(() => C.cleanNote({ ...SNOW, who: bad }, 1), 400);
    throwsWith(() => C.cleanTitle(bad), 400);
  }
  throwsWith(() => C.cleanNote({ ...SNOW, text: 'x'.repeat(141) }, 1), 400, /140 characters/);
  throwsWith(() => C.cleanNote({ ...SNOW, who: 'x'.repeat(25) }, 1), 400, /24 characters/);
  assert.strictEqual(C.cleanNote({ who: 'Ana', text: 'In 2027 we finally go to Japan, for 3 weeks' }, 1).text, 'In 2027 we finally go to Japan, for 3 weeks', 'a year and a number are just words');
});

test('ids and the link: a prediction’s id is safe as a key inside a document; the link is an id and a key and nothing else', () => {
  assert.ok(C.isNoteId('n0000000a'));
  for (const bad of ['n0000000A', 'n000000', 'o00000001', '__proto__', 'constructor', 'n00000001.text', '', null, 5, {}]) assert.ok(!C.isNoteId(bad), String(bad));
  const id = G.newListId(), key = G.newKey();
  assert.deepStrictEqual(C.parseLink(`${id}.${key}`), { id, key });
  for (const bad of ['', id, `${id}.`, `${id}.${key}x`, `${id}/${key}`, null]) assert.strictEqual(C.parseLink(bad), null);
});

test('the day it opens: a real day, after today and no more than two years off; a capsule is sealed until that day and open on it - and with no readable day on either side it stays shut', () => {
  assert.strictEqual(C.cleanOpen('2027-12-31', TODAY), '2027-12-31');
  assert.strictEqual(C.cleanOpen('2027-01-01', TODAY), '2027-01-01', 'tomorrow will do');
  throwsWith(() => C.cleanOpen(TODAY, TODAY), 400, /after today/);
  throwsWith(() => C.cleanOpen('2026-06-01', TODAY), 400, /after today/);
  assert.ok(C.cleanOpen('2028-12-31', TODAY), '731 days: two New Year’s Eves from tonight');
  throwsWith(() => C.cleanOpen('2029-01-01', TODAY), 400, /Two years is the longest/);
  for (const bad of ['next year', '2027-02-30', 20271231, null, '', {}]) throwsWith(() => C.cleanOpen(bad, TODAY), 400, /Which day does it open/);
  const d = capsule();
  assert.deepStrictEqual([C.isSealed(d, TODAY), C.isSealed(d, '2027-12-30'), C.isSealed(d, '2027-12-31'), C.isSealed(d, '2028-06-01')], [true, true, false, false]);
  assert.deepStrictEqual([C.isSealed(d, 'not a day'), C.isSealed(d, undefined), C.isSealed({ ...d, open: 'soon' }, '2099-01-01'), C.isSealed({ notes: d.notes }, '2099-01-01'), C.isSealed(null, '2099-01-01')], [true, true, true, true, true], 'it fails closed');
  assert.deepStrictEqual([C.sayDay('2027-12-31'), C.dayNo('2027-12-31') - C.dayNo(TODAY)], ['31 Dec 2027', 365]);
});

test('a prediction: a first name and the words are needed and nothing else is kept; it goes in once, with the rules’ time, only while the capsule is shut; 200 to a capsule', () => {
  assert.deepStrictEqual(C.cleanNote({ ...SNOW, hit: true, at: 9, secret: 'x' }, 7), { ...SNOW, hit: null, at: 7 }, 'nobody arrives already right');
  throwsWith(() => C.cleanNote({ ...SNOW, who: ' ' }, 1), 400, /Whose prediction/);
  throwsWith(() => C.cleanNote({ ...SNOW, text: '' }, 1), 400, /What do you predict/);
  throwsWith(() => C.cleanNote(null, 1), 400);
  let d = blank();
  const c = C.act(d, { t: 'note', id: NID(1), note: { ...SNOW, at: 1 } }, { now: 50, today: TODAY });
  assert.deepStrictEqual(c, { set: { [`notes.${NID(1)}`]: { ...SNOW, hit: null, at: 50 } }, del: [] });
  d = C.patch(d, c);
  assert.ok(!C.changed(C.act(d, { t: 'note', id: NID(1), note: DOG }, ctx())), 'the same tap twice adds once');
  throwsWith(() => C.act(d, { t: 'note', id: 'nope', note: DOG }, ctx()), 400);
  throwsWith(() => C.act(d, { t: 'note', id: NID(2), note: DOG }, ctx('2027-12-31')), 400, /It is open now\. Nothing more can go in/);
  assert.ok(C.changed(C.act(d, { t: 'note', id: NID(2), note: DOG }, ctx('2027-12-30'))), 'the day before, it still takes one');
  throwsWith(() => C.act({ title: 'x', notes: {} }, { t: 'note', id: NID(1), note: SNOW }, ctx()), 400, /Say when it opens first/);
  let full = blank();
  for (let i = 0; i < 200; i++) full = apply(full, { t: 'note', id: NID(i), note: SNOW });
  throwsWith(() => C.act(full, { t: 'note', id: NID(999), note: DOG }, ctx()), 400, /200 predictions/);
  assert.deepStrictEqual(C.notesOf({ notes: { [NID(1)]: SNOW, [NID(2)]: { who: '', text: 'x' }, nope: SNOW, [NID(3)]: null, [NID(4)]: { who: 'Cy', text: '', hit: 'yes' } } }).map((n) => [n.id, n.text, n.hit]), [[NID(1), SNOW.text, null], [NID(4), '', null]]);
  throwsWith(() => C.act(d, { t: 'nope' }, ctx()), 400, /not something this capsule can do/);
  throwsWith(() => C.act(d, null, ctx()), 400);
});

test('while it is shut a prediction can be taken out and nothing can be marked; once it is open what was said stays in, and each one is marked came true, did not, or not yet', () => {
  const d = capsule();
  assert.deepStrictEqual(C.act(d, { t: 'unnote', id: NID(2) }, ctx()), { set: {}, del: [`notes.${NID(2)}`] });
  assert.ok(!C.changed(C.act(d, { t: 'unnote', id: NID(9) }, ctx())) && !C.changed(C.act(d, { t: 'unnote', id: '__proto__' }, ctx())));
  throwsWith(() => C.act(d, { t: 'unnote', id: NID(2) }, ctx('2027-12-31')), 400, /What was said stays in/);
  throwsWith(() => C.act(d, { t: 'mark', id: NID(1), hit: true }, ctx()), 400, /still sealed/);
  throwsWith(() => C.act(d, { t: 'mark', id: NID(1), hit: true }, ctx('2027-12-30')), 400, /still sealed/);
  const hit = C.act(d, { t: 'mark', id: NID(1), hit: true }, ctx('2027-12-31'));
  assert.deepStrictEqual(hit, { set: { [`notes.${NID(1)}.hit`]: true }, del: [] });
  let o = C.patch(d, hit);
  assert.deepStrictEqual(o.notes[NID(1)], { ...SNOW, hit: true, at: d.notes[NID(1)].at }, 'only the mark moves');
  assert.ok(!C.changed(C.act(o, { t: 'mark', id: NID(1), hit: true }, ctx('2027-12-31'))));
  o = apply(o, { t: 'mark', id: NID(1), hit: false }, '2027-12-31');
  assert.strictEqual(o.notes[NID(1)].hit, false);
  o = apply(o, { t: 'mark', id: NID(1), hit: null }, '2027-12-31');
  assert.strictEqual(o.notes[NID(1)].hit, null);
  for (const bad of ['yes', 1, 0, undefined, {}]) throwsWith(() => C.act(d, { t: 'mark', id: NID(1), hit: bad }, ctx('2027-12-31')), 400, /Came true, or did not/);
  assert.ok(!C.changed(C.act(d, { t: 'mark', id: NID(9), hit: true }, ctx('2027-12-31'))));
  throwsWith(() => C.act(d, { t: 'mark', id: 'constructor', hit: true }, ctx('2027-12-31')), 400);
});

test('the details: the name can always change; the day it opens can change only while the capsule is empty - with something in it, nobody can bring the day forward and read it', () => {
  let d = blank();
  assert.deepStrictEqual(C.act(d, { t: 'details', title: ' New Year at Ana’s ', open: '2028-01-01' }, ctx()), { set: { title: 'New Year at Ana’s', open: '2028-01-01' }, del: [] });
  assert.ok(!C.changed(C.act(d, { t: 'details', title: 'Time capsule', open: OPEN }, ctx())));
  throwsWith(() => C.act(d, { t: 'details', title: 'x', open: TODAY }, ctx()), 400, /after today/);
  throwsWith(() => C.act(d, { t: 'details', title: 'x', open: 'soon' }, ctx()), 400, /Which day/);
  d = capsule();
  for (const open of ['2027-01-01', '2027-12-30', '2028-01-01', TODAY, 'soon', null]) throwsWith(() => C.act(d, { t: 'details', title: 'x', open }, ctx()), 400, /fixed once something is in it/);
  assert.deepStrictEqual(C.act(d, { t: 'details', title: 'Renamed', open: OPEN }, ctx()).set, { title: 'Renamed' }, 'the same day is no change');
  assert.deepStrictEqual(C.act(d, { t: 'details', title: 'Renamed' }, ctx()).set, { title: 'Renamed' });
  throwsWith(() => C.act(d, { t: 'details', title: '<b>' }, ctx()), 400);
  // Emptied again, the day is free again.
  let e = d; for (const id of [NID(1), NID(2), NID(3)]) e = apply(e, { t: 'unnote', id });
  assert.ok(C.changed(C.act(e, { t: 'details', title: 'x', open: '2028-01-01' }, ctx())));
});

test('what leaves the server: before the day every prediction’s words are taken out - who and when stay - and on the day they are all there; the kept form never has the link key', () => {
  const doc = { ...capsule(), id: G.newListId(), share: G.newKey(), v: 7, createdAt: 'x', updatedAt: 'y' };
  const v = C.view(doc);
  assert.deepStrictEqual(Object.keys(v).sort(), VIEW_KEYS);
  assert.ok(!JSON.stringify(v).includes('share') && v.t === '7');
  const s = C.seal(v, TODAY);
  assert.deepStrictEqual(Object.keys(s).sort(), [...VIEW_KEYS, 'sealed'].sort());
  assert.strictEqual(s.sealed, true);
  assert.ok(!WORDS.test(JSON.stringify(s)), 'no words');
  assert.deepStrictEqual(Object.values(s.notes).map((n) => [n.who, n.text, n.hit, typeof n.at]), [['Ana', '', null, 'number'], ['Ben', '', null, 'number'], ['Ana', '', null, 'number']]);
  assert.ok(WORDS.test(JSON.stringify(v)), 'sealing copies: the kept form is untouched');
  for (const day of ['2027-12-30', 'not a day', undefined, null]) assert.ok(!WORDS.test(JSON.stringify(C.seal(v, day))), String(day));
  const o = C.seal(v, '2027-12-31');
  assert.deepStrictEqual([o.sealed, Object.values(o.notes).map((n) => n.text)], [false, [SNOW.text, DOG.text, MOVE.text]]);
  // A mark made on a stored doc is hidden too while it is shut (it could only have been forged).
  assert.strictEqual(C.seal(C.view({ ...doc, notes: { [NID(1)]: { ...SNOW, hit: true, at: 1 } } }), TODAY).notes[NID(1)].hit, null);
  assert.deepStrictEqual([C.view({ title: 5, notes: 'x', v: 'x' }).title, C.view({}).t, C.view({}).open, C.view({}).notes], ['Time capsule', '0', '', {}]);
  assert.ok(!C.expired({ updatedAt: new Date(NOW - 1100 * DAY).toISOString() }, NOW));
  assert.ok(C.expired({ updatedAt: new Date(NOW - 1100 * DAY - 1).toISOString() }, NOW));
  assert.ok(C.expired({}, NOW) && C.expired({ updatedAt: 'never' }, NOW));
  assert.ok(C.LIMITS.keepDays > C.LIMITS.maxDays + 365, 'a capsule sealed for two years is still there a year after it opens');
});

test('where the capsule stands, worked out on every read and never stored: shut, who is in and how many, and the days to go; open, each person’s predictions and how many came true, and who called it best once every one is marked', () => {
  const d = capsule();
  const p = C.plan(d, TODAY);
  assert.deepStrictEqual([p.sealed, p.open, p.set, p.daysTo, p.count, p.hollow, p.marked, p.winners, p.full, p.names], [true, OPEN, true, 365, 3, false, 0, [], false, ['Ana', 'Ben']]);
  assert.deepStrictEqual(p.people.map((x) => [x.who, x.n, x.notes.length]), [['Ana', 2, 0], ['Ben', 1, 0]], 'shut: counts, and no words even in the plan');
  assert.ok(!WORDS.test(JSON.stringify(p)));
  assert.strictEqual(C.plan(d, '2027-12-30').daysTo, 1);
  // People fold by case; the first spelling is the one shown.
  assert.deepStrictEqual(C.plan(apply(d, { t: 'note', id: NID(4), note: { who: 'ANA', text: 'x' } }), TODAY).people.map((x) => [x.who, x.n]), [['Ana', 3], ['Ben', 1]]);
  let o = d;
  const q = C.plan(o, '2027-12-31');
  assert.deepStrictEqual([q.sealed, q.daysTo, q.marked, q.hits, q.winners, q.people.map((x) => [x.who, x.hits, x.misses, x.open, x.notes.map((n) => n.text)])], [false, 0, 0, 0, [], [['Ana', 0, 0, 2, [SNOW.text, MOVE.text]], ['Ben', 0, 0, 1, [DOG.text]]]]);
  o = apply(o, { t: 'mark', id: NID(1), hit: true }, '2027-12-31'); o = apply(o, { t: 'mark', id: NID(2), hit: true }, '2027-12-31');
  assert.deepStrictEqual([C.plan(o, '2027-12-31').marked, C.plan(o, '2027-12-31').winners], [2, []], 'nobody has won until every one is marked');
  o = apply(o, { t: 'mark', id: NID(3), hit: false }, '2027-12-31');
  assert.deepStrictEqual([C.plan(o, '2028-01-05').winners, C.plan(o, '2028-01-05').hits], [['Ana', 'Ben'], 2], 'a tie names both');
  o = apply(o, { t: 'mark', id: NID(2), hit: false }, '2027-12-31');
  assert.deepStrictEqual(C.plan(o, '2028-01-05').winners, ['Ana']);
  o = apply(o, { t: 'mark', id: NID(1), hit: false }, '2027-12-31');
  assert.deepStrictEqual(C.plan(o, '2028-01-05').winners, [], 'nobody right: nobody wins');
  // A copy that came from the server sealed, read by a phone whose calendar says it is the day: open, but hollow.
  const hollow = C.plan(C.seal(C.view(d), '2027-12-30'), '2027-12-31');
  assert.deepStrictEqual([hollow.sealed, hollow.hollow], [false, true]);
  const none = C.plan({ title: 'x', notes: {} }, TODAY);
  assert.deepStrictEqual([none.sealed, none.set, none.daysTo, none.count, none.people], [true, false, null, 0, []]);
  assert.ok(!/"sealed"|"daysTo"|"winners"|"hits"/.test(JSON.stringify(d)), 'nothing derived is in the document');
});

test('putting a capsule a phone already holds on a link: its name, the day and the predictions are cleaned on the way in; the day must still be ahead; a hollow copy - one whose words are already sealed away - cannot be put on a link again; nothing else posted is read', () => {
  const held = C.view(capsule());
  const d = C.cleanList({ ...held, share: 'x', v: 9, id: 'mine', owner: 'me', sealed: false }, NOW, TODAY);
  assert.deepStrictEqual(Object.keys(d).sort(), ['notes', 'open', 'title']);
  assert.deepStrictEqual([Object.keys(d.notes).length, d.notes[NID(1)].at, d.notes[NID(1)].text, d.open], [3, held.notes[NID(1)].at, SNOW.text, OPEN]);
  assert.deepStrictEqual(C.cleanList({ open: OPEN }, NOW, TODAY), { title: 'Time capsule', open: OPEN, notes: {} });
  throwsWith(() => C.cleanList({}, NOW, TODAY), 400, /Which day does it open/);
  throwsWith(() => C.cleanList({ open: TODAY }, NOW, TODAY), 400, /after today/);
  throwsWith(() => C.cleanList({ ...held, open: '2030-01-01' }, NOW, TODAY), 400, /Two years/);
  throwsWith(() => C.cleanList(C.seal(held, TODAY), NOW, TODAY), 400, /What do you predict/);
  throwsWith(() => C.cleanList({ open: OPEN, notes: { nope: SNOW } }, NOW, TODAY), 400);
  throwsWith(() => C.cleanList({ open: OPEN, notes: { [NID(1)]: { ...SNOW, text: '<b>' } } }, NOW, TODAY), 400);
  throwsWith(() => C.cleanList({ open: OPEN, title: `x${AT}y.example` }, NOW, TODAY), 400);
  assert.strictEqual(C.cleanList({ open: OPEN, notes: { [NID(1)]: { ...SNOW, hit: true } } }, NOW, TODAY).notes[NID(1)].hit, null, 'nothing arrives already marked');
  throwsWith(() => C.cleanList({ open: OPEN, notes: Object.fromEntries(Array.from({ length: 201 }, (_, i) => [NID(i), SNOW])) }, NOW, TODAY), 400, /200 predictions/);
});

test('no clock and no dice in the rules: "now", today and every id are handed in', () => {
  const src = read('public/sealed-core.js').replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.ok(!/Date\.now|Math\.random|new Date\(|Date\.UTC|crypto|performance\.now/.test(src));
  const l = capsule();
  assert.deepStrictEqual(C.plan(l, TODAY), C.plan(l, TODAY));
  assert.notStrictEqual(C.plan(l, TODAY).sealed, C.plan(l, '2028-01-01').sealed);
});

test('the example: built by the same rules with no dice and no clock; a capsule that opens on the day it is looked at - nine predictions from four people, six of them marked and four come true - so the page shows what the wait is for', () => {
  const d = D.make(TODAY);
  assert.deepStrictEqual(D.make(TODAY), d);
  assert.strictEqual(d.open, TODAY);
  const p = C.plan(d, TODAY);
  assert.deepStrictEqual([p.sealed, p.hollow, p.count, p.marked, p.hits, p.winners], [false, false, 9, 6, 4, []]);
  assert.deepStrictEqual(p.people.map((x) => [x.who, x.n, x.hits, x.misses, x.open]), [['Ana', 2, 2, 0, 0], ['Ben', 2, 1, 1, 0], ['Cy', 3, 1, 1, 1], ['Priya', 2, 0, 0, 2]]);
  for (const n of C.notesOf(d)) assert.deepStrictEqual(C.cleanNote(n, n.at), { who: n.who, text: n.text, hit: null, at: n.at }, n.text);
  assert.strictEqual(D.make('nonsense').open, '2026-12-31');
  assert.ok(!/Math\.random|Date\.now|new Date\(/.test(read('public/demo.js')));
});

test('every text colour holds 4.5:1 on its surface in both themes; the lab card’s two colours hold white text, stand 20+ in CIE Lab from the cards that demand it and are the farthest left from every other card (11.5+) and its emoji is on no other card - drop #109 on 2026-12-31; 44px targets; motion only when asked for; no gradients', () => {
  const css = read('public/app.css');
  const tokens = (block) => Object.fromEntries([...block.matchAll(/--([a-z0-9-]+):\s*(#[0-9a-f]{6})/gi)].map((m) => [m[1], m[2].toLowerCase()]));
  const light = tokens(css.slice(css.indexOf(':root {'), css.indexOf('@media (prefers-color-scheme: dark)')));
  const darkBlock = css.slice(css.indexOf(':root[data-theme="dark"]'));
  const dark = tokens(darkBlock.slice(0, darkBlock.indexOf('}')));
  assert.deepStrictEqual(tokens(css.slice(css.indexOf('@media (prefers-color-scheme: dark)'), css.indexOf(':root[data-theme="dark"]'))), dark, 'both dark blocks agree');
  assert.deepStrictEqual([light.bg, dark.bg, light.accent, dark.accent], ['#ffffff', '#000000', '#2a4e18', '#b9dba6']);
  for (const [name, t] of [['light', light], ['dark', dark]]) {
    const ok = (fg, bg, min) => assert.ok(ratio(t[fg], t[bg]) >= (min || 4.5), `${name} ${fg} on ${bg}: ${ratio(t[fg], t[bg]).toFixed(2)}`);
    for (const fg of ['text', 'muted', 'link']) for (const bg of ['bg', 'card2', 'sheet']) ok(fg, bg);
    ok('accent-ink', 'accent'); ok('link', 'accent-bg'); ok('text', 'accent-bg'); ok('bg', 'text'); ok('accent', 'bg'); ok('accent', 'sheet');
    for (const k of ['good', 'warn', 'bad']) { ok(k, `${k}-bg`); ok(k, 'bg'); ok(k, 'sheet'); }
    ok('brand', 'bg', 3); ok('line2', 'bg', 1.3);
  }
  const LAB = require('../../../lab');
  const lab = LAB.get('sealed');
  assert.ok(lab, 'Sealed is in lab.js');
  assert.deepStrictEqual([lab.dropped, lab.status, lab.onAsk, LAB.APPS.indexOf(lab) + 1], ['2026-12-31', 'testing', undefined, 109]);
  assert.deepStrictEqual([lab.color, lab.color2, light.brand], ['#2a4e18', '#da383c', '#2a4e18']);
  assert.ok(ratio('#ffffff', lab.color) >= 4.5 && ratio('#ffffff', lab.color2) >= 4.5, 'the lab card colours hold white text');
  // 20+ from each card whose own test demands 20 of every other card, and
  // 11.5+ from every other card that existed when Sealed dropped: these
  // are the farthest there were. A later card answers for its own distance.
  const STRICT = ['snug', 'ladle', 'spotted', 'reset', 'trek', 'stars', 'punch', 'arrivals', 'baste', 'doorbuster'];
  const mineAt = LAB.APPS.indexOf(lab);
  const VS = String.fromCharCode(0xFE0F);
  LAB.APPS.forEach((a, i) => {
    if (a.slug === 'sealed') return;
    assert.notStrictEqual(a.emoji.split(VS).join(''), lab.emoji.split(VS).join(''), `${a.slug} has the same emoji`);
    if (i > mineAt) return;
    const min = STRICT.includes(a.slug) ? 20 : 11.5;
    for (const c of [a.color, a.color2]) for (const mine of [lab.color, lab.color2]) assert.ok(labDist(mine, c) >= min, `${mine} is ${labDist(mine, c).toFixed(1)} from ${a.slug}'s ${c}`);
  });
  // What the comment in lab.js says was measured.
  assert.ok([LAB.get('shred').color, LAB.get('shred').color2].some((c) => labDist(lab.color, c).toFixed(2) === '11.50'));
  assert.ok([LAB.get('rep').color, LAB.get('rep').color2].some((c) => labDist(lab.color2, c).toFixed(2) === '11.54'));
  assert.deepStrictEqual([ratio('#ffffff', lab.color).toFixed(2), ratio('#ffffff', lab.color2).toFixed(2)], ['9.54', '4.55']);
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
  for (const f of ['public/app.css', 'public/app.js', 'public/index.html', 'public/sealed-core.js', 'public/demo.js', 'public/manifest.webmanifest', 'public/icon.svg', 'server.js', 'lib/lists.js', 'lib/store.js', 'package.json']) assert.ok(!/dayoff|\bdial\b|time off|allowance|0b5d80|107eac|5a64fa|a8dcf2|\bunperson\b|workdays/i.test(read(f)), `${f} still talks about the app it was built from`);
});

test('the page’s promises: no inline script, handler or style attribute anywhere; every script and style is this app’s own and relative; the verify banner is wired; the link’s key travels in a header and leaves the address bar; every name and prediction is escaped; every button the page draws has a handler, every form a reader, and every action it sends has a rule', () => {
  const html = read('public/index.html');
  assert.ok(!/<script(?![^>]*\bsrc=)/i.test(html), 'an inline script');
  assert.ok(!/\son[a-z]+\s*=/i.test(html) && !/\sstyle\s*=/i.test(html) && !/<style/i.test(html));
  const srcs = [...html.matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]);
  assert.deepStrictEqual(srcs, ['sealed-core.js', 'demo.js', 'verify-banner.js', 'app.js']);
  assert.ok(html.includes('<script src="verify-banner.js" data-mount="api/auth" defer></script>'));
  for (const m of html.replace(/<!-- lab:og[\s\S]*?\/lab:og -->/, '').matchAll(/(?:href|src)="([^"]+)"/g)) assert.ok(!/^(https?:)?\/\//.test(m[1]) && !m[1].startsWith('/'), `${m[1]} is not relative`);
  for (const f of [...srcs, 'app.css', 'icon.svg', 'manifest.webmanifest']) assert.ok(fs.existsSync(path.join(ROOT, 'public', f)), `${f} does not exist`);
  assert.ok(html.includes('<title>Sealed - predictions for next year</title>'));
  const js = read('public/app.js');
  assert.ok(!/style\s*=|\.style\.|setAttribute\('style|\son[a-z]+=|<script/i.test(js), 'the page writes a style or a handler');
  assert.ok(!/geolocation|getUserMedia|Notification|navigator\.contacts|eval\(|new Function|MediaRecorder|document\.cookie/.test(js));
  assert.ok(js.includes("const BASE = location.pathname.replace(/[^/]*$/, '');") && js.includes('fetch(BASE + url'));
  assert.ok(!/fetch\(['"]\//.test(js), 'a URL that is not relative to BASE');
  assert.ok(js.includes("headers['X-Sealed-Link'] = state.share.key"));
  assert.ok(js.indexOf("history.replaceState(null, '', location.pathname + location.search);") < js.indexOf('await takeLink(link);'));
  assert.ok(!/api\/l\/[^`'"]*\.key/.test(js), 'the key is never put in a URL the server sees');
  // Everything drawn from the capsule is escaped.
  for (const raw of ['${x.who}', '${n.text}', '${n.who}', '>${state.doc.title}<', '"${state.doc.title}"', '${Core.sayDay(', '${listOf(', '${me}"']) assert.ok(!js.replace(/toast\([^\n]*\);/g, '').replace(/text: `[^\n]*/g, '').includes(raw), `${raw} is drawn unescaped`);
  // The shut page never draws a prediction's words, whatever the copy on this phone holds.
  const shut = js.slice(js.indexOf('function sealedPage'), js.indexOf('function openPage'));
  assert.ok(shut.length > 200 && !/\.text\b|notes/.test(shut), 'the sealed page reads the words');
  // An answer that arrives after the page moved on (the example opened) is dropped.
  assert.strictEqual((js.match(/if \(state\.share !== sh\) return/g) || []).length, 4);
  // A capsule that came sealed is asked for whole once this phone thinks it is the day; and a destroyed one leaves nothing hollow behind.
  assert.ok(js.includes("?since=${stale ? 'open' : encodeURIComponent(String(state.doc.v))}"));
  assert.ok(js.includes("if (Core.notesOf(state.doc).some((n) => !n.text)) { ls.del(LIST_KEY); state.doc = blank(); state.made = false;"));
  // Every data-act the page writes has a handler, and every handler is used.
  const acts = new Set([...(html + js).matchAll(/data-act="([a-z-]+)"/g)].map((m) => m[1]));
  const block = js.slice(js.indexOf('const acts = {'), js.indexOf("document.addEventListener('click'"));
  const handled = new Set([...block.matchAll(/^ {4}(?:async )?'?([a-z-]+)'?\(/gm)].map((m) => m[1]));
  assert.strictEqual(acts.size, 17, [...acts].join());
  for (const a of acts) assert.ok(handled.has(a), `nothing handles data-act="${a}"`);
  for (const a of handled) assert.ok(acts.has(a), `a handler nothing calls: ${a}`);
  const forms = new Set([...js.matchAll(/data-form="([a-z]+)"/g)].map((m) => m[1]));
  assert.deepStrictEqual([...forms].sort(), ['details', 'note']);
  assert.ok(js.includes('const forms = { note: submitNote, details: submitDetails };'));
  // Every action the page sends is one the door knows. `unnote` is a rule the page does not offer: sealed, nobody can tell which is theirs.
  const core = read('public/sealed-core.js');
  const sent = new Set([...js.matchAll(/\{ t: '([a-z]+)'/g)].map((m) => m[1]));
  assert.deepStrictEqual([...sent].sort(), ['details', 'mark', 'note']);
  for (const t of sent) assert.ok(core.includes(`a.t === '${t}'`), `no rule for ${t}`);
  assert.deepStrictEqual((core.match(/a\.t === '([a-z]+)'/g) || []).map((s) => s.slice(9, -1)).sort(), ['details', 'mark', 'note', 'unnote']);
  const tabs = [...html.matchAll(/data-act="tab" data-tab="([a-z]+)"/g)].map((m) => m[1]);
  assert.deepStrictEqual(tabs, ['capsule', 'more', 'capsule', 'more']);
  assert.ok(js.includes("state.tab === 'more' ? morePage(p) : p.sealed ? sealedPage(p) : openPage(p)"));
  assert.ok(js.includes('d.getFullYear()') && !/toISOString\(\)\.slice\(0, 10\)/.test(js), 'today is this phone’s own calendar day');
  // Every class the page writes exists in the stylesheet.
  const css = read('public/app.css');
  const classes = new Set([...js.matchAll(/class="([a-z0-9 -]+)"/g)].flatMap((m) => m[1].split(' ')).filter(Boolean));
  assert.ok(classes.size >= 35, String(classes.size));
  for (const c of [...classes, 'hit', 'miss', 'sheet', 'toast', 'tabbar', 'topnav', 'vh']) assert.ok(new RegExp(`\\.${c}[ .{:,\\[>+]`).test(css), `.${c} has no style`);
  assert.ok(js.includes("document.visibilityState === 'visible' && !sheetOpen() && state.tab !== 'more') refresh(true); }, 20000);"));
  const man = JSON.parse(read('public/manifest.webmanifest'));
  assert.deepStrictEqual([man.start_url, man.name], ['./', 'Sealed']);
});

test('the copy and the switches: no model is called and none is claimed; the page says what sealed means and what it does not - not encryption, not a vault, hidden only on one phone, lost with the link; the server seals every answer; the memory switch is refused on Cloud Run; the notes carry no address or session link', () => {
  const pkg = JSON.parse(read('package.json'));
  assert.deepStrictEqual(Object.keys(pkg.dependencies).sort(), ['@google-cloud/firestore', '@simplewebauthn/server', 'express']);
  assert.ok(pkg.scripts.test.includes('REQUIRE_VERIFIED_FOR_FREE_AI=0') && pkg.scripts.test.includes('SEALED_MEMORY=1'));
  const server = read('server.js');
  assert.ok(!/anthropic|claude|openai|messages\.create|FAKE_AI/i.test(server.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '')), 'the server has no model client');
  assert.ok(!/requireBudget|recordUsage/.test(server));
  // Every place the server answers with a capsule, it answers with a sealed one.
  const views = server.match(/Core\.view\(/g) || [];
  assert.deepStrictEqual([views.length, (server.match(/Core\.seal\(Core\.view\(/g) || []).length], [3, 3], 'a view leaves the server unsealed');
  const page = read('public/app.js') + read('public/index.html');
  assert.ok(page.includes('Free, no sign-in, no AI.') && page.includes('No email, no account, no AI, and nothing about who opened it.'));
  // It is a party game: never a vault, never secure, never guaranteed to be there.
  assert.ok(!/\bAI-powered|smart suggestions|we use AI|powered by|guaranteed|encrypted|end-to-end|secure(ly)?\b|tamper|nobody can ever|we(’|')ll remind|notify you|we(’|')ll email/i.test(page), 'it does not promise what it cannot do');
  assert.ok(page.includes('it is a party game, not a vault: don’t seal anything that matters'));
  assert.ok(page.includes('Sealed means the server will not send the words to any phone before the day. It is not encryption and it is not a vault: whoever runs the server could read them, and a capsule that is only on one phone is merely hidden from view.'));
  assert.ok(page.includes('If the link is lost, so is the capsule - there is no way to look it up.'));
  assert.ok(page.includes('anything in it is only hidden, not locked'));
  assert.ok(page.includes('Keep it kind; everyone will hear it read out.'));
  assert.ok(page.includes('deleted 1,100 days after it was last changed'));
  assert.deepStrictEqual([C.LIMITS.keepDays, C.LIMITS.maxDays, C.LIMITS.notes, C.LIMITS.text], [1100, 731, 200, 140]);
  const store = read('lib/store.js');
  assert.ok(store.includes("if (MEMORY && process.env.K_SERVICE)") && store.includes("process.env.SEALED_COLLECTION_PREFIX"));
  const md = read('CLAUDE.md');
  for (const need of ['No model', '1,100 days', 'X-Sealed-Link', 'Not built, on purpose', 'everyday', 'New Year', '`seal`', 'not encryption', 'fails closed', 'UTC']) assert.ok(md.includes(need), `CLAUDE.md does not mention ${need}`);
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
// The server stands on New Year's Eve, 2026, at ten at night (UTC).
let tick = 0;
clock.now = () => NOW + (++tick);
const GONE = 'This capsule isn’t here any more. It may have been deleted, or the link was switched off.';
const H = 'X-Sealed-Link';
const LIST = (over) => ({ title: 'New Year at Ana’s', open: OPEN, notes: { [NID(1)]: SNOW, [NID(2)]: DOG, [NID(3)]: MOVE }, ...(over || {}) });
/** A phone puts its capsule on a link; `open` is any phone that holds the link. */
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
const DOC_KEYS = ['createdAt', 'id', 'notes', 'open', 'share', 'title', 'updatedAt', 'v'];

test('signed out: the page, its headers and the health check answer; nothing needs an account; an unknown API path is a JSON 404', async () => {
  const c = client();
  const page = await c('GET', '/');
  assert.strictEqual(page.status, 200);
  assert.ok(page.text.includes('<title>Sealed - predictions for next year</title>'));
  assert.strictEqual(page.headers.get('content-security-policy'), "script-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'self' https://strongtechnicalconsulting.com https://www.strongtechnicalconsulting.com");
  assert.strictEqual(page.headers.get('x-content-type-options'), 'nosniff');
  assert.strictEqual(page.headers.get('referrer-policy'), 'no-referrer');
  assert.strictEqual(page.headers.get('x-powered-by'), null);
  for (const f of ['app.js', 'app.css', 'sealed-core.js', 'demo.js', 'verify-banner.js', 'icon.svg', 'manifest.webmanifest']) assert.strictEqual((await c('GET', `/${f}`)).status, 200, f);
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
  assert.strictEqual((await c('POST', '/api/lists', LIST(), { 'Sec-Fetch-Site': 'same-origin', Origin: base.replace(/\/sealed$/, '') })).status, 200);
  const sw = await share();
  assert.strictEqual((await client()('DELETE', `/api/l/${sw.id}`, undefined, { [H]: sw.key, 'Sec-Fetch-Site': 'cross-site' })).status, 403);
  assert.strictEqual((await sw.open().get()).status, 200);
});

test('putting a capsule on a link: no account; the phone sends what it holds and is answered once with the id and key - and already with no words; what is stored is the cleaned capsule and nothing else that was posted; a full one fits in one request', async () => {
  const c = client();
  const r = await c('POST', '/api/lists', { ...LIST(), share: 'A'.repeat(22), v: 50, id: 'mine', createdAt: 'x', owner: { name: 'x' }, sealed: false, notes: { [NID(1)]: { ...SNOW, hit: true, secret: 'x' } } });
  assert.strictEqual(r.status, 200, r.text);
  assert.ok(C.isListId(r.data.id) && C.isKey(r.data.key) && r.data.key !== 'A'.repeat(22));
  assert.strictEqual(r.headers.get('cache-control'), 'no-store');
  assert.strictEqual(r.headers.get('x-robots-tag'), 'noindex, nofollow');
  assert.deepStrictEqual(Object.keys(r.data.g).sort(), [...VIEW_KEYS, 'sealed'].sort());
  assert.ok(r.data.g.sealed === true && !WORDS.test(r.text), 'the answer to the phone that sealed it has no words either');
  const doc = await store.get('lists', r.data.id);
  assert.deepStrictEqual(Object.keys(doc).sort(), DOC_KEYS);
  assert.deepStrictEqual([Object.keys(doc.notes[NID(1)]).sort(), doc.notes[NID(1)].text, doc.notes[NID(1)].hit], [NOTE_KEYS, SNOW.text, null]);
  assert.strictEqual(r.set.length, 0, 'no cookie is set: the link is the only key');
  const e = await client()('POST', '/api/lists', { open: OPEN });
  assert.deepStrictEqual([e.status, e.data.g.title, Object.keys(e.data.g.notes).length, e.data.g.open], [200, 'Time capsule', 0, OPEN]);
  assert.strictEqual((await client()('POST', '/api/lists', {})).status, 400, 'a capsule needs a day');
  assert.strictEqual((await client()('POST', '/api/lists', { open: TODAY })).status, 400, 'and not today');
  assert.strictEqual((await client()('POST', '/api/lists', C.view(D.make(TODAY)))).status, 400, 'the example opens today: it cannot be sealed');
  const notes = {}; for (let i = 0; i < 200; i++) notes[NID(i)] = { who: 'A twenty-four char name.', text: 'x'.repeat(140), at: NOW + i };
  const max = await client()('POST', '/api/lists', { title: 'x'.repeat(60), open: '2028-12-31', notes });
  assert.deepStrictEqual([max.status, Object.keys(max.data.g.notes).length], [200, 200]);
  const bad = await client()('POST', '/api/lists', LIST({ title: `mail me ${['x', 'example.com'].join(AT)}` }));
  assert.deepStrictEqual([bad.status, /email/.test(bad.data.error)], [400, true]);
  const hollow = await client()('POST', '/api/lists', C.seal(C.view({ ...LIST(), v: 1 }), TODAY));
  assert.strictEqual(hollow.status, 400, 'a copy whose words are sealed away cannot be put on a link again');
});

test('the seal over HTTP: from the night it is sealed to the day before it opens, no answer the server gives - to the phone that wrote it, to another phone, to a read, a write, a refusal or a "since" - carries a single word; on the day every phone is sent all of it', async () => {
  const sw = await share();
  const a = sw.open(), b = sw.open();
  const log = [];
  const keep = (r) => { log.push(r.text); return r; };
  keep(await a.get()); keep(await b.get('?since=0')); keep(await b.get('?since=open')); keep(await b.get('?since=1'));
  const add = keep(await b.act({ t: 'note', id: NID(4), note: { who: 'Cy', text: 'Ana moves house to the coast', at: 5, hit: true } }));
  assert.deepStrictEqual([add.status, add.data.g.sealed, add.data.g.notes[NID(4)].text, add.data.g.notes[NID(4)].who, add.data.g.t], [200, true, '', 'Cy', '2']);
  assert.ok(add.data.g.notes[NID(4)].at > NOW, 'the server’s time, not the page’s');
  keep(await a.act({ t: 'note', id: NID(4), note: { who: 'Cy', text: 'Ana moves house to the coast' } }));
  keep(await a.act({ t: 'mark', id: NID(1), hit: true }));
  keep(await a.act({ t: 'details', title: 'Ours', open: '2027-01-01' }));
  keep(await a.act({ t: 'details', title: 'Ours' }));
  keep(await a.act({ t: 'note', id: NID(5), note: { who: 'Cy', text: '<b>moves house</b>' } }));
  const real = clock.now;
  try {
    clock.now = () => Date.parse('2027-12-30T23:59:59Z');
    keep(await a.get()); keep(await b.get('?since=open'));
    assert.strictEqual(log.length, 12);
    for (const text of log) assert.ok(!/snows|a dog|moves house|the coast/.test(text), `sealed words were sent: ${text.slice(0, 120)}`);
    assert.deepStrictEqual([log[8 - 1].includes('fixed once something is in it'), JSON.parse(log[7 - 1]).error], [true, 'It is still sealed.']);
    // The stored capsule has every word; only what leaves is sealed.
    const doc = await store.get('lists', sw.id);
    assert.deepStrictEqual(Object.values(doc.notes).map((n) => n.text).sort(), ['Ana moves house to the coast', DOG.text, MOVE.text, SNOW.text].sort());
    // The day: UTC midnight.
    clock.now = () => Date.parse('2027-12-31T00:00:00Z');
    const open = await b.get('?since=open');
    assert.deepStrictEqual([open.data.g.sealed, Object.values(open.data.g.notes).map((n) => n.text).sort()], [false, ['Ana moves house to the coast', DOG.text, MOVE.text, SNOW.text].sort()]);
    // A phone asking with the version it already has gets "same": that is why the page asks with "open" once it thinks it is the day.
    assert.deepStrictEqual((await b.get(`?since=${open.data.g.t}`)).data, { same: true, t: open.data.g.t });
    // Open: marks land, and nothing more goes in or comes out.
    const hit = await a.act({ t: 'mark', id: NID(1), hit: true });
    assert.deepStrictEqual([hit.status, hit.data.g.notes[NID(1)].hit, hit.data.g.notes[NID(1)].text], [200, true, SNOW.text]);
    assert.strictEqual((await b.act({ t: 'mark', id: NID(2), hit: 'yes' })).status, 400);
    const late = await b.act({ t: 'note', id: NID(6), note: { who: 'Dee', text: 'Too late' } });
    assert.deepStrictEqual([late.status, /It is open now/.test(late.data.error)], [400, true]);
    assert.strictEqual((await b.act({ t: 'unnote', id: NID(1) })).status, 400);
    assert.deepStrictEqual(C.plan((await a.get()).data.g, '2027-12-31').people.map((x) => [x.who, x.hits]), [['Ana', 1], ['Ben', 0], ['Cy', 0]]);
  } finally { clock.now = real; }
  assert.strictEqual((await a.act({ t: 'nope' })).status, 400);
  assert.strictEqual((await a.act(undefined)).status, 400);
});

test('many taps at once: twenty phones each seal a prediction at the same moment and all twenty are in, with none of them readable; the same prediction sent twenty times is in once', async () => {
  const sw = await share({ notes: {} });
  const taps = await Promise.all(Array.from({ length: 20 }, (_, i) => sw.open().act({ t: 'note', id: NID(100 + i), note: { who: `Guest ${i}`, text: `It snows on day ${i}` } })));
  assert.ok(taps.every((r) => r.status === 200 && !/snows/.test(r.text)), taps.map((r) => r.status).join());
  let g = (await sw.open().get()).data.g;
  assert.deepStrictEqual([Object.keys(g.notes).length, g.t, C.plan(g, TODAY).people.length], [20, '21', 20]);
  const same = await Promise.all(Array.from({ length: 20 }, () => sw.open().act({ t: 'note', id: NID(500), note: DOG })));
  assert.ok(same.every((r) => r.status === 200));
  g = (await sw.open().get()).data.g;
  assert.deepStrictEqual([Object.keys(g.notes).length, g.t], [21, '22'], 'one write for the twenty, not twenty');
  // Without the queue the same adds lose rows - the queue is what keeps them.
  const lid = G.newListId();
  await store.set('lists', lid, { notes: {}, v: 1 });
  await Promise.all([1, 2, 3].map((i) => store._unsafeUpdate('lists', lid, (cur) => ({ ...cur, notes: { ...cur.notes, [NID(i)]: 1 } }))));
  assert.ok(Object.keys((await store.get('lists', lid)).notes).length < 3);
});

test('the same 404, word for word, for an id that never was, a malformed one, a wrong key, no key and a capsule that was deleted - on every route', async () => {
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
    const r = await c(m, p, m === 'POST' ? { action: { t: 'unnote', id: NID(1) } } : undefined, h);
    assert.deepStrictEqual([r.status, r.data], [404, { error: GONE, code: 'gone' }], `${m} ${p}`);
  }
  assert.strictEqual(Object.keys((await sw.open().get()).data.g.notes).length, 3, 'nothing was changed by any of it');
  const a = sw.open(), b = sw.open();
  assert.deepStrictEqual((await a.del()).data, { ok: true });
  assert.deepStrictEqual((await b.get()).data, { error: GONE, code: 'gone' });
  assert.deepStrictEqual((await b.act({ t: 'unnote', id: NID(1) })).data, { error: GONE, code: 'gone' });
  assert.strictEqual(await store.get('lists', sw.id), null);
  assert.strictEqual((await other.open().get()).status, 200);
});

test('a capsule on a link is deleted by the read that finds it 1,100 days after its last change, and a change starts the 1,100 days again', async () => {
  const sw = await share();
  const p = sw.open();
  const real = clock.now;
  try {
    clock.now = () => NOW + 1099 * DAY;
    assert.strictEqual((await p.get()).status, 200);
    assert.strictEqual((await p.act({ t: 'details', title: 'Still here' })).status, 200);
    clock.now = () => NOW + 2198 * DAY;
    assert.strictEqual((await p.get()).status, 200, 'kept: it changed on day 1,099');
    clock.now = () => NOW + 2200 * DAY;
    assert.deepStrictEqual((await p.get()).data, { error: GONE, code: 'gone' });
    assert.strictEqual(await store.get('lists', sw.id), null, 'and it is really gone');
  } finally { clock.now = real; }
});

test('the limiters: ten capsules on a link an hour from one address; thirty distinct wrong ids or keys and an address waits, even with the right one - while the same dead link asked for again and again is not guessing', async () => {
  const c = client('203.0.113.9');
  for (let i = 0; i < LIMITS.listsPerIp; i++) assert.strictEqual((await c('POST', '/api/lists', { open: OPEN })).status, 200);
  const over = await c('POST', '/api/lists', { open: OPEN });
  assert.deepStrictEqual([over.status, /10 capsules put on a link/.test(over.data.error)], [429, true]);
  assert.strictEqual((await client('203.0.113.10')('POST', '/api/lists', { open: OPEN })).status, 200, 'another address is not held up');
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

test('hostile input: a huge body is a 413, broken JSON a 400, markup and addresses never get in, ids that look like object keys do nothing, the day cannot be talked forward, and nothing the server did not mean to say is said', async () => {
  const sw = await share();
  const p = sw.open();
  const big = await p.c('POST', `/api/l/${sw.id}/act`, JSON.stringify({ action: { t: 'details', title: 'x'.repeat(300000) } }), { [H]: sw.key });
  assert.deepStrictEqual([big.status, big.data.error], [413, 'That is too much to send at once.']);
  const broken = await p.c('POST', `/api/l/${sw.id}/act`, '{"action": ', { [H]: sw.key });
  assert.deepStrictEqual([broken.status, broken.data.error], [400, 'That request could not be read.']);
  for (const text of ['<script>alert(1)</script>', `me${AT}example.com`, 'http://x.example/y', PHONE, `${RLO}<b>`]) {
    for (const action of [{ t: 'note', id: NID(9), note: { who: 'Cy', text } }, { t: 'note', id: NID(9), note: { who: text, text: 'Fine' } }, { t: 'details', title: text }, { t: 'details', title: 'x', open: text }]) {
      const r = await p.act(action);
      assert.strictEqual(r.status, 400, `${action.t}: ${text}`);
      assert.ok(!r.text.includes('<script>'));
    }
  }
  for (const id of ['__proto__', 'constructor', 'notes', 'title', `${NID(1)}.text`, `${NID(1)}.hit`, '', null, 5, { a: 1 }]) {
    assert.strictEqual((await p.act({ t: 'note', id, note: DOG })).status, 400);
    assert.strictEqual((await p.act({ t: 'unnote', id })).status, 200);
    assert.strictEqual((await p.act({ t: 'mark', id, hit: true })).status, 400);
  }
  // Every way of saying "open it now" is refused, and the read is still sealed.
  for (const body of ['{"action":{"t":"details","title":"x","open":"2026-12-31"}}', '{"action":{"t":"details","title":"x","open":"2000-01-01"}}', '{"action":{"t":"details","title":"x","open":null}}', '{"action":{"t":"details","title":"x","open":""}}', '{"action":{"t":"details","title":"x","open":{"__proto__":1}}}', '{"action":{"t":"open"}}', '{"action":{"t":"seal","sealed":false}}']) {
    assert.strictEqual((await p.c('POST', `/api/l/${sw.id}/act`, body, { [H]: sw.key })).status, 400, body);
  }
  for (const q of ['?since=open', '?sealed=false', '?today=2099-01-01', '?open=2000-01-01']) { const r = await p.get(q); assert.ok(r.data.g.sealed === true && !WORDS.test(r.text), q); }
  const early = await p.c('GET', `/api/l/${sw.id}`, undefined, { [H]: sw.key, 'X-Today': '2099-01-01', Date: 'Fri, 01 Jan 2099 00:00:00 GMT' });
  assert.ok(early.data.g.sealed === true && !WORDS.test(early.text), 'a header cannot move the server’s clock');
  const g = (await p.get()).data.g;
  assert.deepStrictEqual([Object.keys(g.notes).sort(), g.title, g.open, g.t].map((x) => JSON.stringify(x)), [[NID(1), NID(2), NID(3)], 'New Year at Ana’s', OPEN, '1'].map((x) => JSON.stringify(x)));
  assert.strictEqual(({}).polluted, undefined);
  assert.strictEqual(({}).hit, undefined);
  const real = store.transactKeys;
  store.transactKeys = async () => { throw new Error('secret detail at /srv/app'); };
  const quiet = console.error; console.error = () => {};
  try {
    const r = await p.act({ t: 'note', id: NID(9), note: DOG });
    assert.deepStrictEqual([r.status, r.data], [500, { error: 'Could not save that.' }]);
  } finally { store.transactKeys = real; console.error = quiet; }
});

test('the shared account is mounted like every lab app’s - and nothing in Sealed asks for it or spends from it', async () => {
  const c = client();
  const r = await c('POST', '/api/auth/register', { email: ['wren', 'example.com'].join(AT), password: 'a long enough password' });
  assert.strictEqual(r.status, 200, r.text);
  assert.strictEqual((await c('GET', '/api/auth/me')).data.signedIn, true);
  const sw = await share(undefined, c);
  assert.strictEqual((await c('GET', `/api/l/${sw.id}`)).status, 404, 'being signed in opens nothing');
  assert.strictEqual((await sw.open().get()).status, 200);
  assert.ok(identityStore);
});

test('what the store holds: capsules on a link and nothing else - each prediction’s first name, words, mark and time, the day it opens and the link key; no address of any kind, no account id, no cookie', async () => {
  const c = client();
  await c('POST', '/api/auth/register', { email: ['ivo', 'example.com'].join(AT), password: 'a long enough password' });
  const sw = await share(undefined, c);
  await sw.open(c).act({ t: 'note', id: NID(4), note: { who: 'Cy', text: 'Fine', uid: 'Ivo', device: 'x' } });
  const all = JSON.parse(store._dump());
  assert.deepStrictEqual(all.map((x) => x[0]), ['lists']);
  const dump = store._dump();
  assert.ok(!dump.includes('example.com') && !dump.includes(c.ip), 'no address of either kind');
  assert.ok(!/"uid"|"device"|"ip"|"ua"|"Ivo"/.test(dump));
  const doc = await store.get('lists', sw.id);
  assert.deepStrictEqual(Object.keys(doc).sort(), DOC_KEYS);
  assert.deepStrictEqual([doc.share, doc.v], [sw.key, 2]);
});

/* ---------------- run ---------------- */

(async () => {
  const hostApp = express();
  hostApp.set('trust proxy', 1);
  hostApp.disable('x-powered-by');
  hostApp.use('/sealed', app);
  const server = http.createServer(hostApp).listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/sealed`;
  let failed = 0;
  for (const t of tests) {
    try { await t.fn(); console.log(`  ok  ${t.name}`); } catch (err) { failed++; console.log(`  FAIL ${t.name}\n       ${err.stack.split('\n').slice(0, 8).join('\n       ')}`); }
  }
  server.close();
  console.log(`\n${tests.length - failed}/${tests.length} passed`);
  process.exit(failed ? 1 : 0);
})();
