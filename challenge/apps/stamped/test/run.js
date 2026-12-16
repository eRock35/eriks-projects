// The rules first (text and addresses, days, ids and the link, a card, the
// three ticks, pasting names, the door, where things stand, the words, the
// example), then the look, the page's promises and the copy, then end to
// end against the memory store:
//   STAMPED_MEMORY=1 node test/run.js   (or `npm test`)
//
// The HTTP half drives the real Express app mounted under /stamped, the way
// the lab mounts it, so the parser, the headers and the limiters run as
// deployed. The server's clock is stood on one day (`clock.now`). Every
// name here is made up; phone numbers are built from pieces so no file
// carries one.

const assert = require('assert');
const fs = require('fs');
const http = require('http');
const path = require('path');
const express = require('express');

if (process.env.STAMPED_MEMORY !== '1') {
  console.error('run with STAMPED_MEMORY=1');
  process.exit(1);
}

const { app, store, identityStore, clock, LIMITS } = require('../server');
const C = require('../public/stamped-core');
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

/* A list built by hand for the rules: three days before the last posting day. */
const NOW = Date.parse('2026-12-16T19:00:00Z');
const TODAY = '2026-12-16';
const CID = (n) => `c${String(n).padStart(8, '0')}`;
let seq = 0;
const ctx = () => ({ now: NOW + (++seq) * 1000, today: TODAY });
const blank = (over) => ({ id: 'AAAAbbbbCCCCdddd', title: 'Christmas cards', when: '2026-12-19', v: 1, share: 'S'.repeat(22), cards: {}, updatedAt: new Date(NOW).toISOString(), ...(over || {}) });
const act = (doc, a) => C.patch(doc, C.act(doc, a, ctx()));
const mark = (doc, n, k, on) => act(doc, { t: 'mark', id: CID(n), k, on: on !== false });
const cardOf = (doc, n) => C.cardsOf(doc).find((c) => c.id === CID(n));
/** Six names: 1 Nonna (family, abroad), 2 Hendersons (friends), 3 Soren (friends, abroad),
 *  4 Dot (neighbours, by hand), 5 Farid (work), 6 The postie (other, by hand). */
function house() {
  let d = blank();
  const rows = [['Nonna Rosa', 'family', { abroad: true }], ['The Hendersons', 'friends', {}], ['Soren', 'friends', { abroad: true }], ['Dot next door', 'neighbours', { hand: true, note: 'She likes robins' }], ['Farid', 'work', {}], ['The postie', 'other', { hand: true }]];
  rows.forEach(([name, group, extra], i) => { d = act(d, { t: 'add', id: CID(i + 1), card: { name, group, ...extra } }); });
  return d;
}

/* ================================================================== *
 * The rules
 * ================================================================== */

test('text: cleaned to one line and a length; an email address, a link, a phone number and markup are refused with a reason, never quietly changed; hidden characters are taken out', () => {
  assert.strictEqual(C.cleanName('  The \n Hendersons  '), 'The Hendersons');
  assert.strictEqual(C.cleanName(`Do${ZW}t${RLO}`), 'Do t');
  assert.strictEqual(C.cleanName(42), '');
  throwsWith(() => C.cleanName(`ada${AT}example.com`), 400, /email/);
  throwsWith(() => C.cleanNote(`ada${FW_AT}example.com`), 400, /email/); // a full-width @ is still one
  throwsWith(() => C.cleanNote('see https://example.com'), 400, /links/);
  throwsWith(() => C.cleanTitle('cards.com list'), 400, /links/);
  throwsWith(() => C.cleanNote(PHONE), 400, /phone/);
  throwsWith(() => C.cleanName('<b>Dot</b>'), 400, /</);
  throwsWith(() => C.cleanName('x'.repeat(C.LIMITS.name + 1)), 400, /40/);
  throwsWith(() => C.cleanNote('x'.repeat(C.LIMITS.note + 1)), 400, /60/);
});

test('names, never where anyone lives: a street address, a UK postcode or a ZIP code in a name or a note is refused - and ordinary names with numbers in them are not', () => {
  for (const bad of ['12 Mill Lane', 'The Hendersons, 4 Station Road', 'Bea 221b Baker Street', 'Dot SW1A 1AA', 'Farid M1 1AE', 'Soren 30301', '7 Elm St.', '1600 Pennsylvania Avenue', '3 The Close', 'Jules, 90210-1234']) {
    assert.ok(C.looksLikeAddress(bad), bad);
    // Refused either as an address or, when it carries a long run of digits, as a number.
    throwsWith(() => C.cleanName(bad), 400, /No addresses|No phone or card numbers/);
    throwsWith(() => C.cleanNote(bad), 400, /No addresses|No phone or card numbers/);
  }
  for (const ok of ['The Hendersons', 'Number 14', 'Auntie Bea (90 this year)', 'Flat 3', 'Dr Lindqvist’s surgery', 'Mr and Mrs Otieno', 'Class 4B', 'The lane crew', 'St Mary’s choir', 'Dot next door', 'Way out west gang', '2 cards: one each', 'Court and Lane LLP']) {
    assert.ok(!C.looksLikeAddress(ok), ok);
    assert.strictEqual(C.cleanName(ok), ok);
  }
  // The list's own name is not a person: "Cards 2026" is fine there.
  assert.strictEqual(C.cleanTitle('Cards 2026'), 'Cards 2026');
});

test('days: a real day only; the last posting day is optional, a month back to 400 days on; the countdown in words', () => {
  assert.ok(C.isDay('2026-12-19') && !C.isDay('2026-02-30') && !C.isDay('19/12/2026') && !C.isDay(20261219) && !C.isDay(''));
  assert.deepStrictEqual([C.cleanWhen('', TODAY), C.cleanWhen(null, TODAY), C.cleanWhen('2026-12-19', TODAY), C.cleanWhen('2027-12-18', TODAY)], ['', '', '2026-12-19', '2027-12-18']);
  throwsWith(() => C.cleanWhen('2026-10-01', TODAY), 400, /within/);
  throwsWith(() => C.cleanWhen('2028-06-01', TODAY), 400, /within/);
  throwsWith(() => C.cleanWhen('soon', TODAY), 400, /last day to post/);
  assert.strictEqual(C.dayWords('2026-12-19'), 'Saturday, December 19');
  assert.deepStrictEqual(['2026-12-19', '2026-12-17', '2026-12-16', '2026-12-15', ''].map((w) => C.countdown(w, TODAY)), ['3 days left to post', 'Post by tomorrow', 'Post today', 'The last posting day has passed', '']);
});

test('ids and the link: a card’s id is safe as a key inside a document; the link is "<id>.<key>" and nothing else parses', () => {
  assert.ok(C.isCardId('c0123abcd') && !C.isCardId('c0123abc') && !C.isCardId('c0123ABCD') && !C.isCardId('__proto__') && !C.isCardId('c0123abcd.w') && !C.isCardId(7) && !C.isCardId('cards'));
  const id = G.newListId(), key = G.newKey();
  assert.ok(C.isListId(id) && C.isKey(key) && !C.isListId(key) && !C.isKey(id));
  assert.deepStrictEqual(C.parseLink(`${id}.${key}`), { id, key });
  for (const bad of ['', id, `${id}.`, `${id}.${key}x`, `${id}/${key}`, null, `${key}.${id}`]) assert.strictEqual(C.parseLink(bad), null);
  assert.ok(G.canOpen({ share: key }, key) && !G.canOpen({ share: key }, G.newKey()) && !G.canOpen({ share: key }, '') && !G.canOpen({}, key) && !G.canOpen(null, key));
});

test('a card: a name, one of five groups, abroad or not, by hand or not, and a note; anything else is refused or dropped - ticks included', () => {
  assert.deepStrictEqual(C.cleanCard({ name: ' Nonna Rosa ', group: 'family', abroad: true, w: true, p: true, g: true, extra: 1 }, 9), { name: 'Nonna Rosa', group: 'family', abroad: true, hand: false, note: '', at: 9 });
  assert.deepStrictEqual(C.cleanCard({ name: 'Jules' }, 1), { name: 'Jules', group: 'other', abroad: false, hand: false, note: '', at: 1 });
  throwsWith(() => C.cleanCard({ name: '' }, 1), 400, /Type a name/);
  throwsWith(() => C.cleanCard(null, 1), 400);
  for (const group of ['enemies', '', 'constructor', 7, null]) throwsWith(() => C.cleanCard({ name: 'Jules', group }, 1), 400, /group/);
  // Truthy is not true.
  assert.deepStrictEqual([C.cleanCard({ name: 'x', abroad: 1, hand: 'yes' }, 1)].map((c) => [c.abroad, c.hand]), [[false, false]]);
  assert.deepStrictEqual(C.GROUPS.map((g) => g.id), ['family', 'friends', 'neighbours', 'work', 'other']);
  // Stored ticks: only real trues, and posted means written.
  assert.deepStrictEqual([C.flagsOf({ p: true }), C.flagsOf({ w: true }), C.flagsOf({ g: true }), C.flagsOf({ w: 1, p: 'yes', g: {} }), C.flagsOf(null)], [{ w: true, p: true }, { w: true }, { g: true }, {}, {}]);
});

test('the three ticks: written, posted, got theirs - posting a card writes it, un-writing a card un-posts it, "got theirs" stands alone; a tick twice writes nothing', () => {
  let d = house();
  // Posted straight away: written comes with it.
  const c = C.act(d, { t: 'mark', id: CID(2), k: 'p', on: true }, ctx());
  assert.deepStrictEqual(c, { set: { [`cards.${CID(2)}.w`]: true, [`cards.${CID(2)}.p`]: true }, del: [] });
  d = C.patch(d, c);
  assert.ok(!C.changed(C.act(d, { t: 'mark', id: CID(2), k: 'p', on: true }, ctx())));
  assert.ok(!C.changed(C.act(d, { t: 'mark', id: CID(2), k: 'w', on: true }, ctx())));
  // Un-posting leaves it written.
  d = mark(d, 2, 'p', false);
  assert.deepStrictEqual([cardOf(d, 2).w, cardOf(d, 2).p], [true, undefined]);
  // Un-writing a posted card un-posts it too.
  d = mark(d, 2, 'p');
  const off = C.act(d, { t: 'mark', id: CID(2), k: 'w', on: false }, ctx());
  assert.deepStrictEqual(off.del.sort(), [`cards.${CID(2)}.p`, `cards.${CID(2)}.w`]);
  // Got theirs is its own thing, either way round.
  d = mark(C.patch(d, off), 2, 'g');
  assert.deepStrictEqual([cardOf(d, 2).w, cardOf(d, 2).p, cardOf(d, 2).g], [undefined, undefined, true]);
  d = mark(d, 2, 'p');
  assert.deepStrictEqual([cardOf(d, 2).w, cardOf(d, 2).p, cardOf(d, 2).g], [true, true, true]);
  assert.deepStrictEqual(C.act(d, { t: 'mark', id: CID(2), k: 'g', on: false }, ctx()), { set: {}, del: [`cards.${CID(2)}.g`] });
  assert.ok(!C.changed(C.act(d, { t: 'mark', id: CID(1), k: 'w', on: 'true' }, ctx())), '`on` must be a real true');
  for (const k of ['x', '__proto__', 'name', 'at', '', null]) throwsWith(() => C.act(d, { t: 'mark', id: CID(1), k, on: true }, ctx()), 400, /not something a card can be/);
  throwsWith(() => C.act(d, { t: 'mark', id: CID(99), k: 'w', on: true }, ctx()), 404);
});

test('adding: a name goes on once (the same tap twice writes nothing); a pasted list goes on whole or not at all; three hundred names to a list', () => {
  let d = house();
  assert.ok(!C.changed(C.act(d, { t: 'add', id: CID(1), card: { name: 'Other' } }, ctx())), 'the same id again is the same tap');
  throwsWith(() => C.act(d, { t: 'add', id: 'constructor', card: { name: 'Jules' } }, ctx()), 400);
  throwsWith(() => C.act(d, { t: 'add', id: CID(50), card: { name: '12 Mill Lane' } }, ctx()), 400, /No addresses/);
  const cards = { [CID(10)]: { name: 'Jules', group: 'friends' }, [CID(11)]: { name: 'Priya and Tom', group: 'friends' } };
  const c = C.act(d, { t: 'bulk', cards }, ctx());
  assert.strictEqual(Object.keys(c.set).length, 2);
  d = C.patch(d, c);
  assert.ok(!C.changed(C.act(d, { t: 'bulk', cards }, ctx())), 'the same paste again adds nothing');
  throwsWith(() => C.act(d, { t: 'bulk', cards: { [CID(20)]: { name: 'Fine' }, [CID(21)]: { name: '4 Station Road' } } }, ctx()), 400, /No addresses/);
  assert.strictEqual(C.cardsOf(d).length, 8, 'one bad line and none went on');
  for (const bad of [{}, [], null, 'x', undefined, { nope: { name: 'x' } }]) throwsWith(() => C.act(d, { t: 'bulk', cards: bad }, ctx()), 400);
  const many = {}; for (let i = 0; i <= C.LIMITS.bulk; i++) many[CID(300 + i)] = { name: `Name ${i}` };
  throwsWith(() => C.act(d, { t: 'bulk', cards: many }, ctx()), 400, /60 names at a time/);
  let n = C.cardsOf(d).length, k = 1000;
  while (n < C.LIMITS.cards) { const batch = {}; for (let i = 0; i < Math.min(60, C.LIMITS.cards - n); i++) batch[CID(k++)] = { name: `Friend ${k}` }; d = act(d, { t: 'bulk', cards: batch }); n = C.cardsOf(d).length; }
  assert.strictEqual(n, 300);
  throwsWith(() => C.act(d, { t: 'add', id: CID(9000), card: { name: 'One more' } }, ctx()), 400, /300 names/);
  throwsWith(() => C.act(d, { t: 'bulk', cards: { [CID(9001)]: { name: 'One more' } } }, ctx()), 400, /300 names/);
});

test('pasting: one name a line, blank lines dropped, bullets and numbers taken off the front, the same name twice kept once whatever its capitals', () => {
  assert.deepStrictEqual(C.splitNames('- The Hendersons\n\n2. Jules\njules\n  Dot  \r\n* Priya and Tom\n• Farid\n3) Soren'), ['The Hendersons', 'Jules', 'Dot', 'Priya and Tom', 'Farid', 'Soren']);
  assert.deepStrictEqual([C.splitNames(''), C.splitNames(null), C.splitNames('\n\n  \n'), C.splitNames(42)], [[], [], [], ['42']]);
  // A leading number that is part of the name stays: only "1. " and "1) " are list marks.
  assert.deepStrictEqual(C.splitNames('3 doors down\n14 and 16'), ['3 doors down', '14 and 16']);
  // What it hands back still goes through the door's own checks.
  throwsWith(() => C.cleanCard({ name: C.splitNames('12 Mill Lane')[0] }, 1), 400, /No addresses/);
});

test('changing and removing: an edit keeps the ticks and the place; the same edit twice writes nothing; a name taken off twice is off once; next year clears every tick and keeps every name; the list’s details change only when they really change', () => {
  let d = mark(mark(house(), 2, 'p'), 2, 'g');
  d = act(d, { t: 'edit', id: CID(2), card: { name: 'The Henderson family', group: 'neighbours', hand: true } });
  const h = cardOf(d, 2);
  assert.deepStrictEqual([h.name, h.group, h.hand, h.w, h.p, h.g], ['The Henderson family', 'neighbours', true, true, true, true]);
  assert.ok(!C.changed(C.act(d, { t: 'edit', id: CID(2), card: { name: 'The Henderson family', group: 'neighbours', hand: true } }, ctx())));
  // An edit cannot set a tick.
  assert.strictEqual(cardOf(act(d, { t: 'edit', id: CID(5), card: { name: 'Farid', group: 'work', p: true, w: true } }), 5).p, undefined);
  throwsWith(() => C.act(d, { t: 'edit', id: CID(77), card: { name: 'x' } }, ctx()), 404);
  throwsWith(() => C.act(d, { t: 'edit', id: CID(2), card: { name: '<x>' } }, ctx()), 400);
  const gone = C.act(d, { t: 'del', id: CID(3) }, ctx());
  assert.deepStrictEqual(gone, { set: {}, del: [`cards.${CID(3)}`] });
  assert.ok(!C.changed(C.act(C.patch(d, gone), { t: 'del', id: CID(3) }, ctx())) && !C.changed(C.act(d, { t: 'del', id: 'cards' }, ctx())));
  // Next year.
  d = mark(d, 1, 'w');
  const next = C.act(d, { t: 'reset' }, ctx());
  assert.deepStrictEqual(next.del.sort(), [`cards.${CID(1)}.w`, `cards.${CID(2)}.g`, `cards.${CID(2)}.p`, `cards.${CID(2)}.w`]);
  const jan = C.patch(d, next);
  assert.deepStrictEqual([C.cardsOf(jan).length, C.cardsOf(jan).filter((c) => c.w || c.p || c.g).length], [6, 0]);
  assert.ok(!C.changed(C.act(jan, { t: 'reset' }, ctx())));
  // Details.
  assert.deepStrictEqual(C.act(d, { t: 'details', title: 'Cards 2027', when: '2027-12-18' }, ctx()).set, { title: 'Cards 2027', when: '2027-12-18' });
  assert.deepStrictEqual(C.act(d, { t: 'details', when: '' }, ctx()).set, { when: '' });
  assert.ok(!C.changed(C.act(d, { t: 'details', title: 'Christmas cards', when: '2026-12-19' }, ctx())));
  assert.deepStrictEqual(C.act({ ...d, title: 'Cards 2026' }, { t: 'details', title: '  ' }, ctx()).set, { title: 'Christmas cards' });
  throwsWith(() => C.act(d, { t: 'details', when: 'tomorrow' }, ctx()), 400);
  throwsWith(() => C.act(d, { t: 'details', title: `call ${PHONE}` }, ctx()), 400);
  for (const bad of [{ t: 'share' }, { t: 'constructor' }, {}, null, 'add', { t: 'v' }]) throwsWith(() => C.act(d, bad, ctx()), 400, /not something/);
});

test('where things stand, worked out on every read and never stored: groups by name, what is to write and to post with abroad first, the stamps to buy (abroad apart, by-hand left out), and whoever sent one and has not had yours', () => {
  let d = house();
  let p = C.plan(C.view(d), TODAY);
  assert.deepStrictEqual(p.groups.map((g) => [g.label, g.posted, g.total, g.cards.map((c) => c.name)]), [['Family', 0, 1, ['Nonna Rosa']], ['Friends', 0, 2, ['Soren', 'The Hendersons']], ['Neighbours', 0, 1, ['Dot next door']], ['Work', 0, 1, ['Farid']], ['Everyone else', 0, 1, ['The postie']]]);
  assert.deepStrictEqual([p.total, p.written, p.posted, p.left, p.got, p.stamps, p.stampsHome, p.stampsAbroad, p.byHand, p.abroadLeft, p.allPosted], [6, 0, 0, 6, 0, 4, 2, 2, 2, 2, false]);
  assert.deepStrictEqual(p.toWrite.map((c) => c.name), ['Nonna Rosa', 'Soren', 'Dot next door', 'Farid', 'The Hendersons', 'The postie'], 'abroad first, then by name');
  assert.deepStrictEqual([p.toPost, p.owe], [[], []]);
  assert.deepStrictEqual([p.days, p.countdown, p.dayWords], [3, '3 days left to post', 'Saturday, December 19']);
  // Nonna written and posted; Soren written; the Hendersons' and Dot's have arrived.
  d = mark(mark(mark(mark(d, 1, 'p'), 3, 'w'), 2, 'g'), 4, 'g');
  p = C.plan(C.view(d), TODAY);
  assert.deepStrictEqual([p.written, p.posted, p.left, p.got, p.stamps, p.stampsAbroad, p.byHand], [2, 1, 5, 2, 3, 1, 2]);
  assert.deepStrictEqual([p.toWrite.map((c) => c.name), p.toPost.map((c) => c.name), p.owe.map((c) => c.name)], [['Dot next door', 'Farid', 'The Hendersons', 'The postie'], ['Soren'], ['Dot next door', 'The Hendersons']]);
  // A card written but not posted still needs its stamp; one handed over never does.
  d = mark(d, 4, 'p');
  p = C.plan(C.view(d), TODAY);
  assert.deepStrictEqual([p.stamps, p.byHand, p.owe.map((c) => c.name)], [3, 1, ['The Hendersons']], 'Dot has hers: off the list nobody wants to be on');
  // Everything sent.
  for (const n of [2, 3, 5, 6]) d = mark(d, n, 'p');
  p = C.plan(C.view(d), TODAY);
  assert.deepStrictEqual([p.posted, p.left, p.stamps, p.byHand, p.owe.length, p.allPosted, p.toWrite.length, p.toPost.length], [6, 0, 0, 0, 0, true, 0, 0]);
  // No day set: no countdown. An empty list is not "all posted".
  const none = C.plan(C.view(blank({ when: '' })), TODAY);
  assert.deepStrictEqual([none.countdown, none.dayWords, none.days, none.allPosted, none.groups.length], ['', '', null, false, 0]);
  assert.deepStrictEqual(Object.keys(d).sort(), ['cards', 'id', 'share', 'title', 'updatedAt', 'v', 'when'], 'nothing derived is in the document');
});

test('what is left, in words: who sent one and has not had yours, who is to write and to post, and the stamps - and "all sent" when they are', () => {
  let d = mark(mark(mark(house(), 1, 'p'), 3, 'w'), 2, 'g');
  assert.strictEqual(C.leftText(C.view(d), TODAY), ['Christmas cards: 1 of 6 sent', 'They sent one, we haven’t: The Hendersons', 'To write: Dot next door, Farid, The Hendersons, The postie', 'Written, to post: Soren (abroad)', 'Stamps to buy: 3 (1 for abroad)'].join('\n'));
  for (const n of [2, 3, 4, 5, 6]) d = mark(d, n, 'p');
  assert.strictEqual(C.leftText(C.view(d), TODAY), 'Christmas cards: 6 of 6 sent\nAll sent.');
  assert.strictEqual(C.leftText(C.view(blank()), TODAY), 'No names on the list yet.');
});

test('what the page is sent: the list and its version - never the link key; a shared list is kept 400 days after its last change, so it is there next December; a document someone damaged still reads', () => {
  const d = house();
  const v = C.view(d);
  assert.deepStrictEqual(Object.keys(v).sort(), ['cards', 'id', 't', 'title', 'when']);
  assert.ok(!JSON.stringify(v).includes('S'.repeat(22)));
  assert.strictEqual(v.t, String(d.v));
  assert.ok(!C.expired(d, NOW + 399 * DAY) && C.expired(d, NOW + 401 * DAY) && C.expired({}, NOW) && C.expired({ updatedAt: 'x' }, NOW));
  const hurt = { ...d, when: 'someday', cards: { ...d.cards, nope: { name: 'x' }, [CID(90)]: { name: '<b>' }, [CID(91)]: null, [CID(92)]: { name: '12 Mill Lane' }, [CID(93)]: { name: 'Ok', group: 'nonsense' }, [CID(94)]: { name: 'Fine', w: 'yes', p: 1 } } };
  const hv = C.view(hurt);
  assert.deepStrictEqual([hv.when, Object.keys(hv.cards).length], ['', 7]);
  assert.ok(hv.cards[CID(94)] && hv.cards[CID(94)].w === undefined && !hv.cards[CID(92)] && !hv.cards[CID(93)]);
  assert.deepStrictEqual([C.cardsOf({ cards: 'x' }), C.cardsOf({ cards: [] }), C.cardsOf(null)], [[], [], []]);
});

test('sharing a list a phone already holds: its name, day and names are cleaned on the way in, ticks are kept, and nothing else posted is read', () => {
  const d = mark(mark(house(), 1, 'p'), 2, 'g');
  const sent = { ...C.view(d), share: 'mine', v: 99, createdAt: 'x', evil: true };
  sent.cards[CID(3)].w = 'yes';
  const got = C.cleanList(sent, TODAY, NOW);
  assert.deepStrictEqual(Object.keys(got).sort(), ['cards', 'title', 'when']);
  assert.deepStrictEqual([got.cards[CID(1)].p, got.cards[CID(1)].w, got.cards[CID(2)].g, got.cards[CID(3)].w, Object.keys(got.cards).length], [true, true, true, undefined, 6]);
  assert.deepStrictEqual(C.cleanList({}, TODAY, NOW), { title: 'Christmas cards', when: '', cards: {} });
  throwsWith(() => C.cleanList({ cards: { bad: { name: 'x' } } }, TODAY, NOW), 400);
  throwsWith(() => C.cleanList({ cards: { [CID(1)]: { name: `x${AT}y.zz` } } }, TODAY, NOW), 400, /email/);
  throwsWith(() => C.cleanList({ cards: { [CID(1)]: { name: 'Bea', note: '4 Station Road' } } }, TODAY, NOW), 400, /No addresses/);
  throwsWith(() => C.cleanList({ title: '<h1>' }, TODAY, NOW), 400);
  throwsWith(() => C.cleanList({ when: '2031-01-01' }, TODAY, NOW), 400);
  const many = {}; for (let i = 1; i <= 301; i++) many[CID(i)] = { name: `N ${i}` };
  throwsWith(() => C.cleanList({ cards: many }, TODAY, NOW), 400, /300/);
  assert.deepStrictEqual(C.cleanList({ cards: [{ name: 'x' }] }, TODAY, NOW).cards, {}, 'an array is not a list');
});

test('no clock and no dice in the rules: "now", today and every id are handed in', () => {
  const src = read('public/stamped-core.js');
  assert.ok(!/Date\.now|Math\.random|new Date\(\)|crypto|performance\.now/.test(src.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '')));
  const a = C.act(blank(), { t: 'add', id: CID(1), card: { name: 'Jules' } }, { now: 5, today: TODAY });
  const b = C.act(blank(), { t: 'add', id: CID(1), card: { name: 'Jules' } }, { now: 5, today: TODAY });
  assert.deepStrictEqual(a, b);
  const d = blank(); const before = JSON.stringify(d);
  C.patch(d, a);
  assert.strictEqual(JSON.stringify(d), before, 'patch never changes what it was given');
});

test('the example: built by the same rules, every name clean and none an address; eighteen names, five sent, nine stamps to buy, three who sent one and have not had theirs; its last posting day is always three days off', () => {
  const d = D.make(TODAY);
  const p = C.plan(C.view(d), TODAY);
  assert.deepStrictEqual([p.total, p.written, p.posted, p.toWrite.length, p.toPost.length, p.stamps, p.stampsAbroad, p.byHand, p.countdown, d.when], [18, 9, 5, 9, 4, 9, 1, 4, '3 days left to post', '2026-12-19']);
  assert.deepStrictEqual(p.owe.map((c) => c.name), ['Dot next door', 'The Abara family', 'The Hendersons']);
  assert.deepStrictEqual(p.groups.map((g) => [g.label, g.posted, g.total]), [['Family', 3, 5], ['Friends', 1, 5], ['Neighbours', 1, 3], ['Work', 0, 2], ['Everyone else', 0, 3]]);
  for (const [name, group, , extra] of D.ROWS) { assert.strictEqual(C.cleanName(name), name); assert.ok(C.groupOf(group)); if (extra.note) assert.strictEqual(C.cleanNote(extra.note), extra.note); }
  assert.strictEqual(D.make('2027-06-29').when, '2027-07-02');
  assert.ok(read('public/app.js').includes('if (state.demo) return;'), 'the example is never saved');
});

/* ================================================================== *
 * The look, the page's promises and the copy
 * ================================================================== */

test('every text colour holds 4.5:1 on its surface in both themes; the lab card’s two colours hold white text, stand 20+ in CIE Lab from the cards that demand it and are the farthest left from every other card (13.5+, as at the drop before) and its emoji is on no other card - drop #93 on 2026-12-16; 44px targets; motion only when asked for; no gradients', () => {
  const css = read('public/app.css');
  const tokens = (block) => Object.fromEntries([...block.matchAll(/--([a-z0-9-]+):\s*(#[0-9a-f]{6})/gi)].map((m) => [m[1], m[2].toLowerCase()]));
  const light = tokens(css.slice(css.indexOf(':root {'), css.indexOf('@media (prefers-color-scheme: dark)')));
  const darkBlock = css.slice(css.indexOf(':root[data-theme="dark"]'));
  const dark = tokens(darkBlock.slice(0, darkBlock.indexOf('}')));
  assert.deepStrictEqual(tokens(css.slice(css.indexOf('@media (prefers-color-scheme: dark)'), css.indexOf(':root[data-theme="dark"]'))), dark, 'both dark blocks agree');
  assert.deepStrictEqual([light.bg, dark.bg, light.accent, dark.accent], ['#ffffff', '#000000', '#602e18', '#f2bca4']);
  for (const [name, t] of [['light', light], ['dark', dark]]) {
    const ok = (fg, bg, min) => assert.ok(ratio(t[fg], t[bg]) >= (min || 4.5), `${name} ${fg} on ${bg}: ${ratio(t[fg], t[bg]).toFixed(2)}`);
    for (const fg of ['text', 'muted', 'link']) for (const bg of ['bg', 'card2', 'sheet']) ok(fg, bg);
    ok('accent-ink', 'accent'); ok('link', 'accent-bg'); ok('text', 'accent-bg'); ok('bg', 'text'); ok('accent', 'bg'); ok('accent', 'sheet');
    for (const k of ['good', 'warn', 'bad']) { ok(k, `${k}-bg`); ok(k, 'bg'); ok(k, 'sheet'); }
    ok('brand', 'bg', 3); ok('good', 'card2', 3); ok('line2', 'bg', 1.3);
  }
  const LAB = require('../../../lab');
  const lab = LAB.get('stamped');
  assert.ok(lab, 'Stamped is in lab.js');
  assert.deepStrictEqual([lab.dropped, lab.status, lab.onAsk, LAB.APPS.indexOf(lab) + 1], ['2026-12-16', 'testing', undefined, 93]);
  assert.deepStrictEqual([lab.color, lab.color2, light.brand], ['#602e18', '#00004e', '#602e18']);
  assert.ok(ratio('#ffffff', lab.color) >= 4.5 && ratio('#ffffff', lab.color2) >= 4.5, 'the lab card colours hold white text');
  const STRICT = ['snug', 'ladle', 'spotted', 'reset', 'trek', 'stars', 'punch', 'arrivals', 'baste', 'doorbuster'];
  const mineAt = LAB.APPS.indexOf(lab);
  const VS = String.fromCharCode(0xFE0F);
  LAB.APPS.forEach((a, i) => {
    if (a.slug === 'stamped') return;
    assert.notStrictEqual(a.emoji.split(VS).join(''), lab.emoji.split(VS).join(''), `${a.slug} has the same emoji`);
    if (i > mineAt) return;
    const min = STRICT.includes(a.slug) ? 20 : 13.5;
    for (const c of [a.color, a.color2]) for (const mine of [lab.color, lab.color2]) assert.ok(labDist(mine, c) >= min, `${mine} is ${labDist(mine, c).toFixed(1)} from ${a.slug}'s ${c}`);
  });
  // What the comment in lab.js says was measured.
  assert.ok([LAB.get('tally').color, LAB.get('tally').color2].some((c) => labDist(lab.color, c).toFixed(1) === '13.9'));
  assert.ok([LAB.get('tells').color, LAB.get('tells').color2].some((c) => labDist(lab.color2, c).toFixed(1) === '14.0'));
  assert.deepStrictEqual([ratio('#ffffff', lab.color).toFixed(2), ratio('#ffffff', lab.color2).toFixed(2)], ['11.04', '18.92']);
  assert.strictEqual(lab.features.length, 4);
  assert.ok(read('public/icon.svg').includes(lab.color));
  // Targets.
  assert.match(css, /\.btn \{[^}]*min-height: 48px/); assert.match(css, /\.btn\.small \{[^}]*min-height: 44px/);
  assert.match(css, /\.tabbar button \{[^}]*min-height: 48px/); assert.match(css, /\.input \{[^}]*min-height: 48px/);
  assert.match(css, /\.link-btn \{[^}]*min-height: 44px/); assert.match(css, /\.ibtn \{[^}]*width: 44px; height: 44px/);
  assert.match(css, /\.mk \{[^}]*min-height: 44px/); assert.match(css, /\.check \{[^}]*min-height: 48px/);
  assert.match(css, /body \{[^}]*overflow-x: hidden/);
  // The tick chips do not share a class with the brand dot (found in the browser: the dot was drawn as a chip).
  assert.ok(!/^\.mark\b/m.test(css) && /\.brand \.mark \{[^}]*width: 10px/.test(css));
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
  for (const f of ['public/app.css', 'public/app.js', 'public/index.html', 'public/stamped-core.js', 'public/demo.js', 'public/manifest.webmanifest', 'public/icon.svg', 'server.js', 'lib/lists.js', 'lib/store.js', 'package.json']) assert.ok(!/\bpack(ed|ing)?\b|suitcase|luggage|nappies|toothbrush|\bbags?\b|\.thing\b|\.tick\b|X-Packed|480026|way out|nights/i.test(read(f)), `${f} still talks about the app it was built from`);
});

test('the page’s promises: no inline script, handler or style attribute anywhere; every script and style is this app’s own and relative; the verify banner is wired; the link’s key travels in a header and leaves the address bar; every button the page draws has a handler, every form a reader, and every action it sends has a rule', () => {
  const html = read('public/index.html');
  assert.ok(!/<script(?![^>]*\bsrc=)/i.test(html), 'an inline script');
  assert.ok(!/\son[a-z]+\s*=/i.test(html) && !/\sstyle\s*=/i.test(html) && !/<style/i.test(html));
  const srcs = [...html.matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]);
  assert.deepStrictEqual(srcs, ['stamped-core.js', 'demo.js', 'verify-banner.js', 'app.js']);
  assert.ok(html.includes('<script src="verify-banner.js" data-mount="api/auth" defer></script>'));
  for (const m of html.replace(/<!-- lab:og[\s\S]*?\/lab:og -->/, '').matchAll(/(?:href|src)="([^"]+)"/g)) assert.ok(!/^(https?:)?\/\//.test(m[1]) && !m[1].startsWith('/'), `${m[1]} is not relative`);
  for (const f of [...srcs, 'app.css', 'icon.svg', 'manifest.webmanifest']) assert.ok(fs.existsSync(path.join(ROOT, 'public', f)), `${f} does not exist`);
  const js = read('public/app.js');
  assert.ok(!/style\s*=|\.style\.|setAttribute\('style|\son[a-z]+=|<script/i.test(js), 'the page writes a style or a handler');
  assert.ok(!/geolocation|getUserMedia|Notification|navigator\.contacts|eval\(|new Function|MediaRecorder|document\.cookie/.test(js), 'it never reads the phone’s contacts');
  assert.ok(js.includes("const BASE = location.pathname.replace(/[^/]*$/, '');") && js.includes('fetch(BASE + url'));
  assert.ok(!/fetch\(['"]\//.test(js), 'a URL that is not relative to BASE');
  assert.ok(js.includes("headers['X-Stamped-Link'] = state.share.key"));
  assert.ok(js.indexOf("history.replaceState(null, '', location.pathname + location.search);") < js.indexOf('await takeLink(link);'));
  assert.ok(!/api\/l\/[^`'"]*\.key/.test(js), 'the key is never put in a URL the server sees');
  // Everything drawn from the list is escaped.
  for (const raw of ['>${c.name}<', '${c.note}', '>${state.doc.title}<', '>${g.label}<', '${p.dayWords}', '${p.countdown}<', '${v.name}"', '${v.note}"']) assert.ok(!js.includes(raw), `${raw} is drawn unescaped`);
  // Every data-act the page writes has a handler, and every handler is used.
  const acts = new Set([...(html + js).matchAll(/data-act="([a-z-]+)"/g)].map((m) => m[1]));
  const block = js.slice(js.indexOf('const acts = {'), js.indexOf("document.addEventListener('click'"));
  const handled = new Set([...block.matchAll(/^ {4}(?:async )?'?([a-z-]+)'?\(/gm)].map((m) => m[1]));
  assert.ok(acts.size >= 20, String(acts.size));
  for (const a of acts) assert.ok(handled.has(a), `nothing handles data-act="${a}"`);
  for (const a of handled) assert.ok(acts.has(a), `a handler nothing calls: ${a}`);
  const forms = new Set([...js.matchAll(/data-form="([a-z]+)"/g)].map((m) => m[1]));
  assert.deepStrictEqual([...forms].sort(), ['card', 'details', 'paste']);
  assert.ok(js.includes('const forms = { card: submitCard, paste: submitPaste, details: submitDetails };'));
  // Every action the page sends is one the door knows - and it sends them all.
  const core = read('public/stamped-core.js');
  const sent = new Set([...js.matchAll(/\{ t: '([a-z]+)'/g)].map((m) => m[1]));
  assert.deepStrictEqual([...sent].sort(), ['add', 'bulk', 'del', 'details', 'edit', 'mark', 'reset']);
  for (const t of sent) assert.ok(core.includes(`a.t === '${t}'`), `no rule for ${t}`);
  assert.strictEqual((core.match(/a\.t === '[a-z]+'/g) || []).length, sent.size, 'a rule the page never uses');
  const tabs = [...html.matchAll(/data-act="tab" data-tab="([a-z]+)"/g)].map((m) => m[1]);
  assert.deepStrictEqual(tabs, ['list', 'owe', 'more', 'list', 'owe', 'more']);
  assert.ok(js.includes("state.tab === 'owe' ? todoPage(p) : state.tab === 'more' ? morePage(p) : listPage(p)"));
  // Every class the page writes for this app exists in the stylesheet.
  const css = read('public/app.css');
  for (const c of ['stand', 'ring', 'track', 'fill', 'cardrow', 'head', 'marks', 'mk', 'got', 'box', 'note', 'linkbox', 'pre', 'ibtn', 'ribbon', 'steps', 'hero', 'lede', 'empty', 'check', 'field', 'input', 'sheet', 'toast', 'tabbar', 'topnav', 'section-title', 'g-head', 'btn-row', 'danger', 'ghost', 'block', 'close', 'err', 'tag', 'num', 'mt8', 'mt16', 'mb0', 'first', 'just', 'all', 'grow', 'hint', 'list', 'small', 'muted', 'card']) assert.ok(new RegExp(`\\.${c}[ .{:,\\[>+]`).test(css), `.${c} has no style`);
  // A by-hand card's second tick says what happens to it, and every tick says whether it is on.
  assert.ok(js.includes("k === 'p' && c.hand ? 'Handed over' : label") && js.includes('aria-pressed="${c[k] === true}"'));
  assert.ok(js.includes('role="img" aria-label="${done} of ${total} sent"'));
  // A pasted name already on the list is left out before anything is sent.
  assert.ok(js.includes('const fresh = names.filter((n) => !have.has(n.toLowerCase()));'));
  assert.ok(js.includes("document.visibilityState === 'visible' && !sheetOpen()) refresh(true); }, 8000);"));
  const man = JSON.parse(read('public/manifest.webmanifest'));
  assert.deepStrictEqual([man.start_url, man.name], ['./', 'Stamped']);
});

test('the copy and the switches: no model is called and none is claimed; the page says what is kept, that it holds names and never an address, and that it does not know the last posting dates; the memory switch is refused on Cloud Run; the notes carry no address or session link', () => {
  const pkg = JSON.parse(read('package.json'));
  assert.deepStrictEqual(Object.keys(pkg.dependencies).sort(), ['@google-cloud/firestore', '@simplewebauthn/server', 'express']);
  assert.ok(pkg.scripts.test.includes('REQUIRE_VERIFIED_FOR_FREE_AI=0') && pkg.scripts.test.includes('STAMPED_MEMORY=1'));
  const server = read('server.js');
  assert.ok(!/anthropic|claude|openai|messages\.create|FAKE_AI/i.test(server.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '')), 'the server has no model client');
  assert.ok(!/requireBudget|recordUsage/.test(server));
  const page = read('public/app.js') + read('public/index.html');
  assert.ok(page.includes('Free, no sign-in, no AI.') && page.includes('No email, no account, no AI.'));
  assert.ok(!/\bAI-powered|smart suggestions|we use AI|powered by/i.test(page));
  assert.ok(page.includes('Names only - never an address; your address book keeps those.') && page.includes('Never an address: one typed by mistake is refused.'));
  assert.ok(page.includes('Stamped does not know your post office’s last posting dates'));
  assert.ok(page.includes('deleted 400 days after it was last changed') && page.includes('Until you share, all of it stays on this phone.'));
  assert.ok(page.includes('The link stops working and the shared copy is deleted.'));
  // No posting date is built in: the rules hold no date at all.
  assert.ok(!/20\d\d-\d\d-\d\d/.test(read('public/stamped-core.js').replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '').replace(/'YYYY-MM-DD'/g, '')));
  assert.strictEqual(C.LIMITS.keepDays, 400);
  const store = read('lib/store.js');
  assert.ok(store.includes("if (MEMORY && process.env.K_SERVICE)") && store.includes("process.env.STAMPED_COLLECTION_PREFIX"));
  const md = read('CLAUDE.md');
  for (const need of ['No model', '400 days', 'X-Stamped-Link', 'Not built, on purpose', 'never an address', 'everyday']) assert.ok(md.includes(need), `CLAUDE.md does not mention ${need}`);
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
// The server stands on the evening of Wednesday, December 16, 2026.
let tick = 0;
clock.now = () => NOW + (++tick);
const GONE = 'This list isn’t here any more. It may have been deleted, or sharing was stopped.';
const LIST = (over) => ({ title: 'Christmas cards', when: '2026-12-19', cards: { [CID(1)]: { name: 'Nonna Rosa', group: 'family', abroad: true }, [CID(2)]: { name: 'The Hendersons', group: 'friends' } }, ...(over || {}) });
/** A phone shares its list; `open` is any phone that holds the link. */
async function share(over, c) {
  c = c || client();
  const r = await c('POST', '/api/lists', LIST(over));
  assert.strictEqual(r.status, 200, r.text);
  const sw = { id: r.data.id, key: r.data.key, g: r.data.g };
  sw.open = (phone) => {
    const p = phone || client();
    const h = { 'X-Stamped-Link': sw.key };
    return { c: p, get: (q) => p('GET', `/api/l/${sw.id}${q || ''}`, undefined, h), act: (action) => p('POST', `/api/l/${sw.id}/act`, { action }, h), del: () => p('DELETE', `/api/l/${sw.id}`, undefined, h) };
  };
  return sw;
}

test('signed out: the page, its headers and the health check answer; nothing needs an account; an unknown API path is a JSON 404', async () => {
  const c = client();
  const page = await c('GET', '/');
  assert.strictEqual(page.status, 200);
  assert.ok(page.text.includes('<title>Stamped'));
  assert.strictEqual(page.headers.get('content-security-policy'), "script-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'self' https://strongtechnicalconsulting.com https://www.strongtechnicalconsulting.com");
  assert.strictEqual(page.headers.get('x-content-type-options'), 'nosniff');
  assert.strictEqual(page.headers.get('referrer-policy'), 'no-referrer');
  assert.strictEqual(page.headers.get('x-powered-by'), null);
  for (const f of ['app.js', 'app.css', 'stamped-core.js', 'demo.js', 'verify-banner.js', 'icon.svg', 'manifest.webmanifest']) assert.strictEqual((await c('GET', `/${f}`)).status, 200, f);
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
  assert.strictEqual((await c('POST', '/api/lists', LIST(), { 'Sec-Fetch-Site': 'same-origin', Origin: base.replace(/\/stamped$/, '') })).status, 200);
  const sw = await share();
  assert.strictEqual((await client()('DELETE', `/api/l/${sw.id}`, undefined, { 'X-Stamped-Link': sw.key, 'Sec-Fetch-Site': 'cross-site' })).status, 403);
  assert.strictEqual((await sw.open().get()).status, 200);
});

test('sharing a list: no account; the phone sends what it holds and is answered once with the id and key; what is stored is the cleaned list and nothing else that was posted; a full list fits in one request', async () => {
  const c = client();
  const r = await c('POST', '/api/lists', { ...LIST(), share: 'A'.repeat(22), v: 50, id: 'mine', createdAt: 'x', host: { name: 'x' }, cards: { [CID(1)]: { name: 'Nonna Rosa', group: 'family', abroad: true, p: true, evil: 1 } } });
  assert.strictEqual(r.status, 200, r.text);
  assert.ok(C.isListId(r.data.id) && C.isKey(r.data.key) && r.data.key !== 'A'.repeat(22));
  assert.strictEqual(r.headers.get('cache-control'), 'no-store');
  assert.strictEqual(r.headers.get('x-robots-tag'), 'noindex, nofollow');
  assert.deepStrictEqual(Object.keys(r.data.g).sort(), ['cards', 'id', 't', 'title', 'when']);
  const doc = await store.get('lists', r.data.id);
  assert.deepStrictEqual(Object.keys(doc).sort(), ['cards', 'createdAt', 'id', 'share', 'title', 'updatedAt', 'v', 'when']);
  assert.deepStrictEqual(Object.keys(doc.cards[CID(1)]).sort(), ['abroad', 'at', 'group', 'hand', 'name', 'note', 'p', 'w']);
  assert.strictEqual(r.set.length, 0, 'no cookie is set: the link is the only key');
  const e = await client()('POST', '/api/lists', {});
  assert.deepStrictEqual([e.status, e.data.g.title, e.data.g.when, Object.keys(e.data.g.cards).length], [200, 'Christmas cards', '', 0]);
  const full = {}; for (let i = 0; i < 300; i++) full[CID(i)] = { name: `The family at the end of the ro ${i}`, group: 'friends', note: 'A note about as long as a note usually gets to be', w: true };
  const max = await client()('POST', '/api/lists', { cards: full });
  assert.deepStrictEqual([max.status, Object.keys(max.data.g.cards).length], [200, 300]);
  const bad = await client()('POST', '/api/lists', LIST({ title: `mail me ${['x', 'example.com'].join(AT)}` }));
  assert.deepStrictEqual([bad.status, /email/.test(bad.data.error)], [400, true]);
  const addr = await client()('POST', '/api/lists', LIST({ cards: { [CID(1)]: { name: 'Bea, 4 Station Road' } } }));
  assert.deepStrictEqual([addr.status, /No addresses/.test(addr.data.error)], [400, true]);
  assert.strictEqual((await client()('POST', '/api/lists', LIST({ when: '2031-01-01' }))).status, 400);
});

test('two phones, one list: the second opens the link, both add and tick, each sees the other’s change on its next read; "since" answers "same" when nothing moved', async () => {
  const sw = await share();
  const a = sw.open(), b = sw.open();
  const first = await b.get();
  assert.deepStrictEqual([first.status, Object.keys(first.data.g.cards).length, first.data.g.t], [200, 2, '1']);
  assert.deepStrictEqual((await b.get('?since=1')).data, { same: true, t: '1' });
  const t = await b.act({ t: 'mark', id: CID(1), k: 'p', on: true });
  assert.deepStrictEqual([t.status, t.data.g.cards[CID(1)].w, t.data.g.cards[CID(1)].p, t.data.g.t], [200, true, true, '2']);
  const bulk = await a.act({ t: 'bulk', cards: { [CID(10)]: { name: 'Jules', group: 'friends' }, [CID(11)]: { name: 'Dot next door', group: 'neighbours', hand: true } } });
  assert.deepStrictEqual([bulk.status, Object.keys(bulk.data.g.cards).length, bulk.data.g.t], [200, 4, '3']);
  const seen = await b.get('?since=2');
  assert.deepStrictEqual([Object.keys(seen.data.g.cards).length, seen.data.g.cards[CID(1)].p, seen.data.g.t], [4, true, '3']);
  // The same taps again change nothing and the version stays.
  assert.strictEqual((await b.act({ t: 'mark', id: CID(1), k: 'p', on: true })).data.g.t, '3');
  assert.strictEqual((await a.act({ t: 'add', id: CID(10), card: { name: 'Jules' } })).data.g.t, '3');
  // A card arrives from the Hendersons; an edit; one taken off; the day moved.
  assert.strictEqual((await a.act({ t: 'mark', id: CID(2), k: 'g', on: true })).data.g.cards[CID(2)].g, true);
  assert.strictEqual((await b.act({ t: 'edit', id: CID(10), card: { name: 'Jules and Sam', group: 'friends' } })).data.g.cards[CID(10)].name, 'Jules and Sam');
  assert.strictEqual((await a.act({ t: 'del', id: CID(11) })).data.g.cards[CID(11)], undefined);
  const det = await b.act({ t: 'details', title: 'Cards', when: '2026-12-18' });
  assert.deepStrictEqual([det.data.g.title, det.data.g.when], ['Cards', '2026-12-18']);
  const p = C.plan((await a.get()).data.g, TODAY);
  assert.deepStrictEqual([p.total, p.posted, p.stamps, p.owe.map((c) => c.name), p.countdown], [3, 1, 2, ['The Hendersons'], '2 days left to post']);
  // Next year, from either phone.
  const jan = await b.act({ t: 'reset' });
  assert.deepStrictEqual([Object.keys(jan.data.g.cards).length, Object.values(jan.data.g.cards).filter((c) => c.w || c.p || c.g).length], [3, 0]);
  // What the rules refuse comes back in their words.
  const no = await a.act({ t: 'add', id: CID(50), card: { name: '12 Mill Lane' } });
  assert.deepStrictEqual([no.status, /No addresses/.test(no.data.error)], [400, true]);
  assert.strictEqual((await a.act({ t: 'mark', id: CID(40), k: 'w', on: true })).status, 404);
  assert.strictEqual((await a.act({ t: 'nope' })).status, 400);
  assert.strictEqual((await a.act(undefined)).status, 400);
});

test('many taps at once: twenty phones each add a name at the same moment and all twenty are on the list; twenty phones tick the same card and it is ticked once', async () => {
  const sw = await share();
  const adds = await Promise.all(Array.from({ length: 20 }, (_, i) => sw.open().act({ t: 'add', id: CID(100 + i), card: { name: `Friend ${i}` } })));
  assert.ok(adds.every((r) => r.status === 200), adds.map((r) => r.status).join());
  const g = (await sw.open().get()).data.g;
  assert.deepStrictEqual([Object.keys(g.cards).length, g.t], [22, '21']);
  const ticks = await Promise.all(Array.from({ length: 20 }, () => sw.open().act({ t: 'mark', id: CID(1), k: 'p', on: true })));
  assert.ok(ticks.every((r) => r.status === 200));
  assert.strictEqual((await sw.open().get()).data.g.t, '22', 'one write, not twenty');
  // Without the queue the same adds lose rows - the queue is what keeps them.
  const lid = G.newListId();
  await store.set('lists', lid, { cards: {}, v: 1 });
  await Promise.all([1, 2, 3].map((i) => store._unsafeUpdate('lists', lid, (cur) => ({ ...cur, cards: { ...cur.cards, [CID(i)]: 1 } }))));
  assert.ok(Object.keys((await store.get('lists', lid)).cards).length < 3);
});

test('the same 404, word for word, for an id that never was, a malformed one, a wrong key, no key and a list that was deleted - on every route', async () => {
  const sw = await share();
  const other = await share();
  const c = client();
  const tries = [
    ['GET', `/api/l/${G.newListId()}`, { 'X-Stamped-Link': sw.key }],
    ['GET', '/api/l/short', { 'X-Stamped-Link': sw.key }],
    ['GET', `/api/l/${sw.id}`, { 'X-Stamped-Link': other.key }],
    ['GET', `/api/l/${sw.id}`, {}],
    ['GET', `/api/l/${sw.id}`, { 'X-Stamped-Link': 'x' }],
    ['GET', `/api/l/${sw.id}?key=${sw.key}`, {}], // the key in the address opens nothing
    ['POST', `/api/l/${sw.id}/act`, { 'X-Stamped-Link': other.key }],
    ['DELETE', `/api/l/${sw.id}`, { 'X-Stamped-Link': other.key }],
    ['DELETE', `/api/l/${G.newListId()}`, { 'X-Stamped-Link': sw.key }],
  ];
  for (const [m, p, h] of tries) {
    const r = await c(m, p, m === 'POST' ? { action: { t: 'del', id: CID(1) } } : undefined, h);
    assert.deepStrictEqual([r.status, r.data], [404, { error: GONE, code: 'gone' }], `${m} ${p}`);
  }
  assert.strictEqual(Object.keys((await sw.open().get()).data.g.cards).length, 2, 'nothing was changed by any of it');
  // Stop sharing: gone at once for both phones, and the document is not kept.
  const a = sw.open(), b = sw.open();
  assert.deepStrictEqual((await a.del()).data, { ok: true });
  assert.deepStrictEqual((await b.get()).data, { error: GONE, code: 'gone' });
  assert.deepStrictEqual((await b.act({ t: 'del', id: CID(1) })).data, { error: GONE, code: 'gone' });
  assert.strictEqual(await store.get('lists', sw.id), null);
  assert.strictEqual((await other.open().get()).status, 200);
});

test('a shared list is deleted by the read that finds it 400 days after its last change - so it is still there next December - and a change starts the 400 days again', async () => {
  const sw = await share();
  const p = sw.open();
  const real = clock.now;
  try {
    clock.now = () => NOW + 365 * DAY;
    assert.strictEqual((await p.get()).status, 200, 'a year on, it opens');
    assert.strictEqual((await p.act({ t: 'reset' })).status, 200);
    assert.strictEqual((await p.act({ t: 'mark', id: CID(1), k: 'w', on: true })).status, 200);
    clock.now = () => NOW + 764 * DAY;
    assert.strictEqual((await p.get()).status, 200, 'kept: it changed on day 365');
    clock.now = () => NOW + 766 * DAY;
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
  for (let i = 0; i < 40; i++) assert.strictEqual((await patient('GET', `/api/l/${dead}`, undefined, { 'X-Stamped-Link': sw.key })).status, 404);
  assert.strictEqual((await patient('GET', `/api/l/${sw.id}`, undefined, { 'X-Stamped-Link': sw.key })).status, 200);
  // Guessing: thirty different ids, then even the right link waits.
  const guesser = client('203.0.113.30');
  for (let i = 0; i < LIMITS.missesPerIp; i++) assert.strictEqual((await guesser('GET', `/api/l/${G.newListId()}`, undefined, { 'X-Stamped-Link': sw.key })).status, 404);
  const held = await guesser('GET', `/api/l/${sw.id}`, undefined, { 'X-Stamped-Link': sw.key });
  assert.deepStrictEqual([held.status, /Too many wrong links/.test(held.data.error)], [429, true]);
  // Guessing keys on a real list counts the same way.
  const keys = client('203.0.113.40');
  for (let i = 0; i < LIMITS.missesPerIp; i++) assert.strictEqual((await keys('GET', `/api/l/${sw.id}`, undefined, { 'X-Stamped-Link': G.newKey() })).status, 404);
  assert.strictEqual((await keys('GET', `/api/l/${sw.id}`, undefined, { 'X-Stamped-Link': sw.key })).status, 429);
  assert.deepStrictEqual([LIMITS.writesPerIp, LIMITS.writesPerList], [600, 400]);
});

test('hostile input: a huge body is a 413, broken JSON a 400, markup and addresses of every kind never get in, ids that look like object keys do nothing, and nothing the server did not mean to say is said', async () => {
  const sw = await share();
  const p = sw.open();
  const big = await p.c('POST', `/api/l/${sw.id}/act`, JSON.stringify({ action: { t: 'add', id: CID(9), card: { name: 'x'.repeat(200000) } } }), { 'X-Stamped-Link': sw.key });
  assert.deepStrictEqual([big.status, big.data.error], [413, 'That is too much to send at once.']);
  const broken = await p.c('POST', `/api/l/${sw.id}/act`, '{"action": ', { 'X-Stamped-Link': sw.key });
  assert.deepStrictEqual([broken.status, broken.data.error], [400, 'That request could not be read.']);
  for (const text of ['<script>alert(1)</script>', `me${AT}example.com`, 'http://x.example/y', PHONE, `${RLO}<b>`, '12 Mill Lane', 'Bea SW1A 1AA']) {
    for (const field of ['name', 'note']) {
      const r = await p.act({ t: 'add', id: CID(9), card: { name: 'Bea', [field]: text } });
      assert.strictEqual(r.status, 400, `${field}: ${text}`);
      assert.ok(!r.text.includes('<script>'));
    }
    assert.strictEqual((await p.act({ t: 'edit', id: CID(1), card: { name: text } })).status, 400);
    assert.strictEqual((await p.act({ t: 'bulk', cards: { [CID(9)]: { name: text } } })).status, 400);
  }
  for (const id of ['__proto__', 'constructor', 'cards', `${CID(1)}.w`, '', null, 5, { a: 1 }]) {
    assert.strictEqual((await p.act({ t: 'add', id, card: { name: 'Bea' } })).status, 400);
    assert.strictEqual((await p.act({ t: 'del', id })).status, 200);
    assert.strictEqual((await p.act({ t: 'mark', id, k: 'w', on: true })).status, 404);
    assert.strictEqual((await p.act({ t: 'edit', id, card: { name: 'Bea' } })).status, 404);
  }
  for (const k of ['__proto__', 'constructor', 'name', 'at', '', null]) assert.strictEqual((await p.act({ t: 'mark', id: CID(1), k, on: true })).status, 400);
  const g = (await p.get()).data.g;
  assert.deepStrictEqual([Object.keys(g.cards).sort(), g.cards[CID(1)].name, g.cards[CID(1)].w], [[CID(1), CID(2)], 'Nonna Rosa', undefined]);
  assert.strictEqual(({}).polluted, undefined);
  // An error that is not the app's own is answered with the route's words, not its own.
  const real = store.transactKeys;
  store.transactKeys = async () => { throw new Error('secret detail at /srv/app'); };
  const quiet = console.error; console.error = () => {};
  try {
    const r = await p.act({ t: 'del', id: CID(1) });
    assert.deepStrictEqual([r.status, r.data], [500, { error: 'Could not save that.' }]);
  } finally { store.transactKeys = real; console.error = quiet; }
});

test('the shared account is mounted like every lab app’s - and nothing in Stamped asks for it or spends from it', async () => {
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

test('what the store holds: shared lists and nothing else - names, groups, notes, ticks and the link key; no address of any kind, no account id, no cookie', async () => {
  const c = client();
  await c('POST', '/api/auth/register', { email: ['ivo', 'example.com'].join(AT), password: 'a long enough password' });
  const sw = await share(undefined, c);
  await sw.open(c).act({ t: 'mark', id: CID(1), k: 'p', on: true });
  const all = JSON.parse(store._dump());
  assert.deepStrictEqual(all.map((x) => x[0]), ['lists']);
  const dump = store._dump();
  assert.ok(!dump.includes('example.com') && !dump.includes(c.ip), 'no address of either kind');
  const doc = await store.get('lists', sw.id);
  assert.deepStrictEqual(Object.keys(doc).sort(), ['cards', 'createdAt', 'id', 'share', 'title', 'updatedAt', 'v', 'when']);
  assert.deepStrictEqual([doc.share, doc.v], [sw.key, 2]);
  for (const card of Object.values(doc.cards)) assert.ok(!C.looksLikeAddress(card.name) && !C.looksLikeAddress(card.note));
});

/* ---------------- run ---------------- */

(async () => {
  const hostApp = express();
  hostApp.set('trust proxy', 1);
  hostApp.disable('x-powered-by');
  hostApp.use('/stamped', app);
  const server = http.createServer(hostApp).listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/stamped`;
  let failed = 0;
  for (const t of tests) {
    try { await t.fn(); console.log(`  ok  ${t.name}`); } catch (err) { failed++; console.log(`  FAIL ${t.name}\n       ${err.stack.split('\n').slice(0, 8).join('\n       ')}`); }
  }
  server.close();
  console.log(`\n${tests.length - failed}/${tests.length} passed`);
  process.exit(failed ? 1 : 0);
})();
