// The rules first (text, ids and the link, money, dates, a card, the door,
// a spend, where the cards stand, the example), then the look, the page's
// promises and the copy, then end to end against the memory store:
//   UNSPENT_MEMORY=1 node test/run.js   (or `npm test`)
//
// The HTTP half drives the real Express app mounted under /unspent, the
// way the lab mounts it, so the parser, the headers and the limiters run
// as deployed. The server's clock is stood on one day (`clock.now`). Every
// name here is made up; phone numbers are built from pieces so no file
// carries one, and the "card number" is not a real one.

const assert = require('assert');
const fs = require('fs');
const http = require('http');
const path = require('path');
const express = require('express');

if (process.env.UNSPENT_MEMORY !== '1') {
  console.error('run with UNSPENT_MEMORY=1');
  process.exit(1);
}

const { app, store, identityStore, clock, LIMITS } = require('../server');
const C = require('../public/unspent-core');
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

const VIEW_KEYS = ['cards', 'cur', 'id', 'spends', 't', 'title'];
const CARD_KEYS = ['amount', 'at', 'exp', 'from', 'shop'];
const SPEND_KEYS = ['amt', 'at', 'c', 'note'];

/* A list built by hand for the rules. */
const NOW = Date.parse('2026-12-27T19:00:00Z');
const TODAY = '2026-12-27';
const CID = (n) => `c${String(n).padStart(8, '0')}`;
const SID = (n) => `s${String(n).padStart(8, '0')}`;
let seq = 0;
const ctx = () => ({ now: NOW + (++seq) * 1000 });
const blank = () => ({ title: 'Gift cards', v: 0, cards: {}, spends: {} });
const apply = (doc, action) => { const c = C.act(doc, action, ctx()); return C.changed(c) ? C.patch(doc, c) : doc; };
const BOOKS = { shop: 'Maple Books', amount: 2500, from: 'Gran', exp: '2027-01-08' };
const COFFEE = { shop: 'Bean & Leaf', amount: 2000, from: 'Sam', exp: '' };
const CINEMA = { shop: 'Northside Cinema', amount: 4000, from: '', exp: '2027-03-12' };
const SPORTS = { shop: 'Harbor Sports', amount: 5000, from: 'Dad', exp: '2026-12-24' };
/** Four cards: one that runs out in twelve days, one with no date and two
 *  spends, one a long way off, one past its date. */
function wallet() {
  let d = blank();
  [BOOKS, COFFEE, CINEMA, SPORTS].forEach((card, i) => { d = apply(d, { t: 'card', id: CID(i + 1), card }); });
  d = apply(d, { t: 'spend', id: SID(1), spend: { c: CID(2), amt: 650, note: 'coffee and a bun' } });
  d = apply(d, { t: 'spend', id: SID(2), spend: { c: CID(2), amt: 475, note: '' } });
  return d;
}

test('text: a shop, a first name, a note and the list’s name - cleaned to one line and a length; an email address, a link, a card or phone number and markup are refused with a reason, never quietly changed', () => {
  assert.strictEqual(C.tidy(`  Maple${ZW}   Books\n`), 'Maple Books');
  assert.strictEqual(C.tidy(`a${RLO}b`), 'a b');
  assert.strictEqual(C.tidy(5), '');
  assert.strictEqual(C.cleanTitle('  Our   cards '), 'Our cards');
  throwsWith(() => C.cleanTitle('x'.repeat(61)), 400, /60 characters/);
  for (const bad of ['<b>Books</b>', `me${AT}example.com`, `me${FW_AT}example.com`, 'see www.example.com', 'https://x.example', 'shop.co', PHONE, 'Card 6035 7100 1234 5678', '6035710012345678']) {
    throwsWith(() => C.cleanCard({ ...BOOKS, shop: bad }, 1), 400);
    throwsWith(() => C.cleanCard({ ...BOOKS, from: bad }, 1), 400);
    throwsWith(() => C.cleanSpend({ c: CID(1), amt: 100, note: bad }, 1), 400);
    throwsWith(() => C.cleanTitle(bad), 400);
  }
  throwsWith(() => C.cleanCard({ ...BOOKS, shop: '6035 7100 1234 5678' }, 1), 400, /No phone or card numbers/);
  throwsWith(() => C.cleanCard({ ...BOOKS, shop: 'x'.repeat(31) }, 1), 400, /30 characters/);
  throwsWith(() => C.cleanCard({ ...BOOKS, from: 'x'.repeat(25) }, 1), 400, /24 characters/);
  throwsWith(() => C.cleanSpend({ c: CID(1), amt: 100, note: 'x'.repeat(41) }, 1), 400, /40 characters/);
  // A short number is fine: "Studio 54", a PIN-length number is not kept out by length alone - there is simply no field for one.
  assert.strictEqual(C.cleanCard({ ...BOOKS, shop: 'Studio 54' }, 1).shop, 'Studio 54');
  assert.strictEqual(C.fold(' MAPLE  books '), 'maple books');
});

test('ids and the link: a card’s and a spend’s ids are safe as keys inside a document; the link is an id and a key and nothing else', () => {
  assert.ok(C.isCardId('c0000000a') && C.isSpendId('s0000000a'));
  for (const bad of ['c0000000A', 'c000000', 's00000001', '__proto__', 'constructor', 'c00000001.amount', '', null, 5, {}]) assert.ok(!C.isCardId(bad), String(bad));
  for (const bad of ['c00000001', 's0000000', '__proto__', 's00000001.amt', '', null]) assert.ok(!C.isSpendId(bad), String(bad));
  const id = G.newListId(), key = G.newKey();
  assert.ok(C.isListId(id) && C.isKey(key));
  assert.deepStrictEqual(C.parseLink(`${id}.${key}`), { id, key });
  for (const bad of ['', id, `${id}.`, `${id}.${key}x`, `${id}/${key}`, `${id}.${key}.x`, null]) assert.strictEqual(C.parseLink(bad), null);
});

test('money is whole hundredths: what is typed is read by its shape - a point or a comma, a sign in front - never as a fraction; 0, a negative, three decimals, words and more than 10,000 are not money', () => {
  assert.deepStrictEqual(['25', '25.5', '25,50', '$25.00', '£ 7', '€0.01', '10000', ' 12.30 ', 12.3].map(C.parseMoney), [2500, 2550, 2550, 2500, 700, 1, 1000000, 1230, 1230]);
  for (const bad of ['', '0', '0.00', '-5', '1.234', '10000.01', '100000', 'ten', '1e3', '1,000.00', '12.', '.5', '$', null, undefined, {}, NaN]) assert.strictEqual(C.parseMoney(bad), null, String(bad));
  assert.ok(C.isMoney(1) && C.isMoney(1000000) && !C.isMoney(0) && !C.isMoney(1000001) && !C.isMoney(12.5) && !C.isMoney('1200') && !C.isMoney([1200]) && !C.isMoney(NaN));
  assert.deepStrictEqual([C.showMoney(2550, '$'), C.showMoney(5, '£'), C.showMoney(123456, ''), C.showMoney(0, '€'), C.showMoney(1000000), C.showMoney(-5, '$')], ['$25.50', '£0.05', '1,234.56', '€0.00', '10,000.00', '$0.00']);
  // Ten thousand lots of 0.10 are exactly 1,000.00.
  let t = 0; for (let i = 0; i < 10000; i++) t += C.parseMoney('0.10');
  assert.strictEqual(t, 100000);
  for (let n = 1; n <= 20000; n += 37) assert.strictEqual(C.parseMoney(C.showMoney(n).replace(/,/g, '')), n);
  assert.ok(!/parseFloat|Number\(form/.test(read('public/app.js')), 'the page reads money by its shape');
  assert.deepStrictEqual([C.curOf({}), C.curOf({ cur: '£' }), C.curOf({ cur: '' }), C.curOf({ cur: 'BTC' })], ['$', '£', '', '$']);
});

test('dates: a day is "2027-03-31", checked against the calendar and counted without a clock - leap years, month ends, and the same count the calendar gives', () => {
  assert.ok(C.isDay('2027-03-31') && C.isDay('2028-02-29') && C.isDay('2000-02-29'));
  for (const bad of ['2027-02-29', '2027-04-31', '2027-13-01', '2027-00-10', '2027-01-00', '1999-12-31', '2100-01-01', '27-03-31', '2027-3-31', '2027-03-31T00:00', '', null, 20270331, {}]) assert.ok(!C.isDay(bad), String(bad));
  for (const d of ['2000-01-01', '2026-12-27', '2027-01-01', '2028-02-29', '2028-03-01', '2099-12-31']) assert.strictEqual(C.dayNo(d), Date.parse(`${d}T00:00:00Z`) / DAY, d);
  assert.strictEqual(C.dayNo('2027-01-08') - C.dayNo(TODAY), 12);
  assert.deepStrictEqual([0, 1, -1, 12, -3].map(C.sayDays), ['today', 'tomorrow', 'yesterday', 'in 12 days', '3 days ago']);
});

test('a card: where it is for and what was on it are needed; who gave it and its date are not; nothing else is kept - and there is no field for a number or a PIN', () => {
  assert.deepStrictEqual(C.cleanCard({ ...BOOKS, number: '1234', pin: '9', balance: 3, at: 9 }, 7), { ...BOOKS, at: 7 });
  assert.deepStrictEqual(C.cleanCard({ shop: 'Scoops', amount: 1000 }, 1), { shop: 'Scoops', amount: 1000, from: '', exp: '', at: 1 });
  throwsWith(() => C.cleanCard({ ...BOOKS, shop: ' ' }, 1), 400, /Where can it be spent/);
  for (const amount of [0, -1, 12.5, '2500', 1000001, null, undefined, [2500], NaN]) throwsWith(() => C.cleanCard({ ...BOOKS, amount }, 1), 400, /How much is on it/);
  for (const exp of ['soon', '2027-02-30', 5, {}, '31/03/2027']) throwsWith(() => C.cleanCard({ ...BOOKS, exp }, 1), 400, /not a date/);
  throwsWith(() => C.cleanCard(null, 1), 400);
  const src = read('public/unspent-core.js');
  assert.ok(!/\bpin\b|barcode|cvv|\bnumber:/i.test(src.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '')), 'the rules have no field for a card’s number');
  // What is stored is read back strictly: a card with no shop or a bad amount is not a card.
  assert.deepStrictEqual(C.cardsOf({ cards: { [CID(1)]: { shop: 'A', amount: 100 }, [CID(2)]: { shop: '', amount: 100 }, [CID(3)]: { shop: 'B', amount: '100' }, nope: BOOKS, [CID(4)]: null, [CID(5)]: { shop: 'C', amount: 5, exp: 'x' } } }).map((c) => [c.id, c.exp]), [[CID(1), ''], [CID(5), '']]);
  assert.deepStrictEqual([C.cardsOf({}), C.cardsOf({ cards: [BOOKS] }), C.cardsOf(null)], [[], [], []]);
});

test('one door: a card goes in once (the same tap twice writes nothing) and is changed in place; it cannot have started with less than was spent from it; removing it takes its spends with it; 60 cards', () => {
  let d = blank();
  const c = C.act(d, { t: 'card', id: CID(1), card: BOOKS }, { now: 50 });
  assert.deepStrictEqual(c, { set: { [`cards.${CID(1)}`]: { ...BOOKS, at: 50 } }, del: [] });
  d = C.patch(d, c);
  assert.ok(!C.changed(C.act(d, { t: 'card', id: CID(1), card: BOOKS }, { now: 99 })), 'the same card again writes nothing');
  const edit = C.act(d, { t: 'card', id: CID(1), card: { ...BOOKS, amount: 3000 } }, { now: 99 });
  assert.deepStrictEqual(edit.set[`cards.${CID(1)}`], { ...BOOKS, amount: 3000, at: 50 }, 'a change keeps its place');
  d = apply(d, { t: 'spend', id: SID(1), spend: { c: CID(1), amt: 1000, note: '' } });
  throwsWith(() => C.act(d, { t: 'card', id: CID(1), card: { ...BOOKS, amount: 999 } }, ctx()), 400, /\$10\.00 has already been spent/);
  assert.ok(C.changed(C.act(d, { t: 'card', id: CID(1), card: { ...BOOKS, amount: 1000 } }, ctx())));
  throwsWith(() => C.act(d, { t: 'card', id: 'nope', card: BOOKS }, ctx()), 400);
  d = apply(d, { t: 'card', id: CID(2), card: COFFEE });
  d = apply(d, { t: 'spend', id: SID(2), spend: { c: CID(2), amt: 100, note: '' } });
  const gone = C.act(d, { t: 'uncard', id: CID(1) }, ctx());
  assert.deepStrictEqual(gone, { set: {}, del: [`cards.${CID(1)}`, `spends.${SID(1)}`] });
  d = C.patch(d, gone);
  assert.deepStrictEqual([Object.keys(d.cards), Object.keys(d.spends)], [[CID(2)], [SID(2)]]);
  assert.ok(!C.changed(C.act(d, { t: 'uncard', id: CID(1) }, ctx())) && !C.changed(C.act(d, { t: 'uncard', id: '__proto__' }, ctx())));
  let full = blank();
  for (let i = 0; i < 60; i++) full = apply(full, { t: 'card', id: CID(i), card: BOOKS });
  throwsWith(() => C.act(full, { t: 'card', id: CID(99), card: BOOKS }, ctx()), 400, /60 cards/);
  assert.ok(C.changed(C.act(full, { t: 'card', id: CID(5), card: COFFEE }, ctx())), 'a full list can still be changed');
  throwsWith(() => C.act(d, { t: 'nope' }, ctx()), 400, /not something this list can do/);
  throwsWith(() => C.act(d, null, ctx()), 400);
});

test('a spend: it comes off one card, once, with the rules’ time; never more than is left - to the cent; undoing puts it back; a spend on a card that has gone is not counted', () => {
  let d = apply(blank(), { t: 'card', id: CID(1), card: BOOKS });
  const c = C.act(d, { t: 'spend', id: SID(1), spend: { c: CID(1), amt: 1250, note: ' a  paperback ', at: 1, by: 'x' } }, { now: 77 });
  assert.deepStrictEqual(c, { set: { [`spends.${SID(1)}`]: { c: CID(1), amt: 1250, note: 'a paperback', at: 77 } }, del: [] });
  d = C.patch(d, c);
  assert.ok(!C.changed(C.act(d, { t: 'spend', id: SID(1), spend: { c: CID(1), amt: 1, note: '' } }, ctx())), 'the same tap twice takes it off once');
  throwsWith(() => C.act(d, { t: 'spend', id: SID(2), spend: { c: CID(1), amt: 1251, note: '' } }, ctx()), 400, /Only \$12\.50 is left/);
  d = apply(d, { t: 'spend', id: SID(2), spend: { c: CID(1), amt: 1250, note: '' } });
  throwsWith(() => C.act(d, { t: 'spend', id: SID(3), spend: { c: CID(1), amt: 1, note: '' } }, ctx()), 400, /Nothing is left/);
  throwsWith(() => C.act(d, { t: 'spend', id: SID(3), spend: { c: CID(9), amt: 1, note: '' } }, ctx()), 400, /not on the list/);
  throwsWith(() => C.act(d, { t: 'spend', id: 'x', spend: { c: CID(1), amt: 1 } }, ctx()), 400);
  for (const amt of [0, -100, 1.5, '100', null, 1000001]) throwsWith(() => C.act(d, { t: 'spend', id: SID(3), spend: { c: CID(1), amt, note: '' } }, ctx()), 400, /How much did you spend/);
  throwsWith(() => C.act(d, { t: 'spend', id: SID(3), spend: { c: '__proto__', amt: 1 } }, ctx()), 400, /Which card/);
  const undo = C.act(d, { t: 'unspend', id: SID(2) }, ctx());
  assert.deepStrictEqual(undo, { set: {}, del: [`spends.${SID(2)}`] });
  d = C.patch(d, undo);
  assert.strictEqual(C.plan(d, TODAY).cards[0].left, 1250);
  assert.ok(!C.changed(C.act(d, { t: 'unspend', id: SID(2) }, ctx())) && !C.changed(C.act(d, { t: 'unspend', id: 'constructor' }, ctx())));
  // Stored spends are read back strictly.
  const odd = { cards: { [CID(1)]: BOOKS }, spends: { [SID(1)]: { c: CID(1), amt: 100 }, [SID(2)]: { c: CID(7), amt: 100 }, [SID(3)]: { c: CID(1), amt: '100' }, nope: { c: CID(1), amt: 100 }, [SID(4)]: null } };
  assert.deepStrictEqual(C.spendsOf(odd).map((s) => s.id), [SID(1)]);
  let many = apply(blank(), { t: 'card', id: CID(1), card: { ...BOOKS, amount: 1000000 } });
  for (let i = 0; i < 400; i++) many = apply(many, { t: 'spend', id: SID(i), spend: { c: CID(1), amt: 1, note: '' } });
  throwsWith(() => C.act(many, { t: 'spend', id: SID(900), spend: { c: CID(1), amt: 1, note: '' } }, ctx()), 400, /400 spends/);
});

test('the details: the list’s name and one of four money signs; the same again writes nothing', () => {
  let d = blank();
  assert.deepStrictEqual(C.act(d, { t: 'details', title: ' Our cards ', cur: '£' }, ctx()), { set: { title: 'Our cards', cur: '£' }, del: [] });
  d = apply(d, { t: 'details', title: 'Our cards', cur: '£' });
  assert.ok(!C.changed(C.act(d, { t: 'details', title: 'Our cards', cur: '£' }, ctx())));
  assert.ok(!C.changed(C.act(d, { t: 'details', title: 'Our cards' }, ctx())), 'no sign named: the sign stays');
  assert.deepStrictEqual(C.act(d, { t: 'details', title: '', cur: '' }, ctx()).set, { title: 'Gift cards', cur: '' });
  for (const cur of ['USD', '¥', 5, null, '<']) throwsWith(() => C.act(d, { t: 'details', title: 'x', cur }, ctx()), 400, /Pick one of the signs/);
  throwsWith(() => C.act(d, { t: 'details', title: '<b>' }, ctx()), 400);
  d = apply(apply(d, { t: 'card', id: CID(1), card: BOOKS }), { t: 'spend', id: SID(1), spend: { c: CID(1), amt: 2000, note: '' } });
  throwsWith(() => C.act(d, { t: 'spend', id: SID(2), spend: { c: CID(1), amt: 501, note: '' } }, ctx()), 400, /Only £5\.00 is left/);
});

test('where the cards stand on a given day, worked out on every read and never stored: what is left on each and in all, soonest to run out first, the day on a card is its last good day, and past-date and used-up cards are not counted as money to spend', () => {
  const d = wallet();
  const p = C.plan(d, TODAY);
  assert.deepStrictEqual(p.cards.map((r) => [r.shop, r.left, r.spent, r.days, r.state]), [
    ['Maple Books', 2500, 0, 12, 'soon'],
    ['Northside Cinema', 4000, 0, 75, 'ok'],
    ['Bean & Leaf', 875, 1125, null, 'ok'],
    ['Harbor Sports', 5000, 0, -3, 'lapsed'],
  ]);
  assert.deepStrictEqual([p.count, p.left, p.spent, p.lost, p.soonLeft, p.undated, p.full, p.names], [4, 7375, 1125, 5000, 2500, 1, false, ['Gran', 'Sam', 'Dad']]);
  assert.deepStrictEqual([p.live.length, p.soon.length, p.lapsed.length, p.used.length, p.shops], [3, 1, 1, 0, []]);
  assert.deepStrictEqual(p.cards[2].spends.map((s) => s.amt), [475, 650], 'a card’s spends, newest first');
  // The edges of "soon" and "past its date".
  const on = (exp, today) => C.plan({ cards: { [CID(1)]: { ...BOOKS, exp } } }, today).cards[0];
  assert.deepStrictEqual([on('2027-01-08', '2027-01-08').state, on('2027-01-08', '2027-01-08').days], ['soon', 0], 'still good on the day printed');
  assert.strictEqual(on('2027-01-08', '2027-01-09').state, 'lapsed');
  assert.deepStrictEqual([on('2027-01-26', TODAY).state, on('2027-01-27', TODAY).state], ['soon', 'ok'], '30 days is soon, 31 is not');
  assert.strictEqual(on('2027-01-08', 'not a day').state, 'ok', 'no readable today: nothing is called late');
  // Used up: nothing left, whatever its date; it leaves the money to spend.
  let u = apply(d, { t: 'spend', id: SID(5), spend: { c: CID(1), amt: 2500, note: '' } });
  let q = C.plan(u, TODAY);
  assert.deepStrictEqual([q.used.map((r) => r.shop), q.left, q.soon.length, q.cards[q.cards.length - 1].state], [['Maple Books'], 4875, 0, 'used']);
  // Two live cards for one shop, whatever the capitals: named once, the sooner first.
  u = apply(d, { t: 'card', id: CID(5), card: { shop: 'maple books', amount: 1500, from: '', exp: '2027-07-15' } });
  q = C.plan(u, TODAY);
  assert.deepStrictEqual(q.shops, [{ shop: 'Maple Books', n: 2, left: 4000 }]);
  assert.ok(q.cards.findIndex((r) => r.id === CID(1)) < q.cards.findIndex((r) => r.id === CID(5)));
  // Nothing derived is in the document.
  assert.ok(!/"left"|"state"|"days"|"spent"/.test(JSON.stringify(d)));
  assert.deepStrictEqual(C.plan(blank(), TODAY), { cards: [], live: [], soon: [], lapsed: [], used: [], count: 0, left: 0, spent: 0, lost: 0, soonLeft: 0, shops: [], undated: 0, full: false, names: [] });
});

test('what the page is sent: the list and its version - never the link key; a list on a link is kept 400 days after its last change', () => {
  const v = C.view({ ...wallet(), id: G.newListId(), share: G.newKey(), v: 7, createdAt: 'x', updatedAt: 'y' });
  assert.deepStrictEqual(Object.keys(v).sort(), VIEW_KEYS);
  assert.strictEqual(v.t, '7');
  assert.ok(!JSON.stringify(v).includes('share'));
  assert.deepStrictEqual(Object.keys(v.cards[CID(1)]).sort(), CARD_KEYS);
  assert.deepStrictEqual(Object.keys(v.spends[SID(1)]).sort(), SPEND_KEYS);
  assert.deepStrictEqual([C.view({ title: 5, cards: 'x', v: 'x' }).title, C.view({}).t, C.view({}).cur, C.view({}).cards], ['Gift cards', '0', '$', {}]);
  assert.ok(!C.expired({ updatedAt: new Date(NOW - 400 * DAY).toISOString() }, NOW));
  assert.ok(C.expired({ updatedAt: new Date(NOW - 400 * DAY - 1).toISOString() }, NOW));
  assert.ok(C.expired({}, NOW) && C.expired({ updatedAt: 'never' }, NOW));
});

test('putting a list a phone already holds on a link: its name, sign, cards and spends are cleaned on the way in; a spend must belong to a card that is there and a card cannot be overspent; nothing else posted is read', () => {
  const held = C.view(wallet());
  const d = C.cleanList({ ...held, share: 'x', v: 9, id: 'mine', owner: 'me' }, NOW);
  assert.deepStrictEqual(Object.keys(d).sort(), ['cards', 'cur', 'spends', 'title']);
  assert.deepStrictEqual([Object.keys(d.cards).length, Object.keys(d.spends).length, d.cards[CID(1)].at, d.spends[SID(1)].at, d.cur], [4, 2, held.cards[CID(1)].at, held.spends[SID(1)].at, '$']);
  assert.deepStrictEqual(C.cleanList({}, NOW), { title: 'Gift cards', cur: '$', cards: {}, spends: {} });
  throwsWith(() => C.cleanList({ cards: { nope: BOOKS } }, NOW), 400);
  throwsWith(() => C.cleanList({ cards: { [CID(1)]: { ...BOOKS, shop: '<b>' } } }, NOW), 400);
  throwsWith(() => C.cleanList({ cards: { [CID(1)]: { shop: 'Books' } } }, NOW), 400);
  throwsWith(() => C.cleanList({ cur: 'BTC' }, NOW), 400);
  throwsWith(() => C.cleanList({ title: `x${AT}y.example` }, NOW), 400);
  throwsWith(() => C.cleanList({ cards: { [CID(1)]: BOOKS }, spends: { [SID(1)]: { c: CID(2), amt: 100 } } }, NOW), 400);
  throwsWith(() => C.cleanList({ cards: { [CID(1)]: BOOKS }, spends: { [SID(1)]: { c: CID(1), amt: 2000 }, [SID(2)]: { c: CID(1), amt: 501 } } }, NOW), 400);
  throwsWith(() => C.cleanList({ cards: { [CID(1)]: BOOKS }, spends: { nope: { c: CID(1), amt: 1 } } }, NOW), 400);
  throwsWith(() => C.cleanList({ cards: Object.fromEntries(Array.from({ length: 61 }, (_, i) => [CID(i), BOOKS])) }, NOW), 400, /60 cards/);
  throwsWith(() => C.cleanList({ cards: { [CID(1)]: { ...BOOKS, amount: 1000000 } }, spends: Object.fromEntries(Array.from({ length: 401 }, (_, i) => [SID(i), { c: CID(1), amt: 1 }])) }, NOW), 400, /400 spends/);
});

test('no clock and no dice in the rules: "now", today and every id are handed in', () => {
  const src = read('public/unspent-core.js').replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.ok(!/Date\.now|Math\.random|new Date\(|Date\.UTC|crypto|performance\.now/.test(src));
  assert.strictEqual(C.act(blank(), { t: 'card', id: CID(1), card: BOOKS }, { now: 5 }).set[`cards.${CID(1)}`].at, 5);
  const l = wallet();
  assert.deepStrictEqual(C.plan(l, TODAY), C.plan(l, TODAY));
  assert.notDeepStrictEqual(C.plan(l, TODAY).cards.map((r) => r.state), C.plan(l, '2027-06-01').cards.map((r) => r.state));
});

test('the example: built by the same rules with no dice, every name clean; six cards - one about to run out, two for one shop, one past its date, one used up - so there is something to see', () => {
  const d = D.make(NOW);
  assert.deepStrictEqual(D.make(NOW), d);
  assert.deepStrictEqual(C.cleanList(C.view(d), NOW), { title: 'Our gift cards', cur: '$', cards: d.cards, spends: d.spends });
  const p = C.plan(d, TODAY);
  assert.deepStrictEqual([p.count, p.left, p.spent, p.lost, p.live.length, p.undated], [6, 8875, 2125, 5000, 4, 1]);
  assert.deepStrictEqual([p.soon.map((r) => [r.shop, r.days, r.left]), p.shops, p.lapsed.map((r) => r.shop), p.used.map((r) => r.shop)], [[['Maple Books', 12, 2500]], [{ shop: 'Maple Books', n: 2, left: 4000 }], ['Harbor Sports'], ['Scoops Ice Cream']]);
  assert.ok(!/Math\.random|Date\.now/.test(read('public/demo.js')));
});

test('every text colour holds 4.5:1 on its surface in both themes; the lab card’s two colours hold white text, stand 20+ in CIE Lab from the cards that demand it and are the farthest left from every other card (11.8+) and its emoji is on no other card - drop #105 on 2026-12-27; 44px targets; motion only when asked for; no gradients', () => {
  const css = read('public/app.css');
  const tokens = (block) => Object.fromEntries([...block.matchAll(/--([a-z0-9-]+):\s*(#[0-9a-f]{6})/gi)].map((m) => [m[1], m[2].toLowerCase()]));
  const light = tokens(css.slice(css.indexOf(':root {'), css.indexOf('@media (prefers-color-scheme: dark)')));
  const darkBlock = css.slice(css.indexOf(':root[data-theme="dark"]'));
  const dark = tokens(darkBlock.slice(0, darkBlock.indexOf('}')));
  assert.deepStrictEqual(tokens(css.slice(css.indexOf('@media (prefers-color-scheme: dark)'), css.indexOf(':root[data-theme="dark"]'))), dark, 'both dark blocks agree');
  assert.deepStrictEqual([light.bg, dark.bg, light.accent, dark.accent], ['#ffffff', '#000000', '#424866', '#c6cdea']);
  for (const [name, t] of [['light', light], ['dark', dark]]) {
    const ok = (fg, bg, min) => assert.ok(ratio(t[fg], t[bg]) >= (min || 4.5), `${name} ${fg} on ${bg}: ${ratio(t[fg], t[bg]).toFixed(2)}`);
    for (const fg of ['text', 'muted', 'link']) for (const bg of ['bg', 'card2', 'sheet']) ok(fg, bg);
    ok('accent-ink', 'accent'); ok('link', 'accent-bg'); ok('text', 'accent-bg'); ok('bg', 'text'); ok('accent', 'bg'); ok('accent', 'sheet');
    for (const k of ['good', 'warn', 'bad']) { ok(k, `${k}-bg`); ok(k, 'bg'); ok(k, 'sheet'); }
    ok('brand', 'bg', 3); ok('line2', 'bg', 1.3);
  }
  const LAB = require('../../../lab');
  const lab = LAB.get('unspent');
  assert.ok(lab, 'Unspent is in lab.js');
  assert.deepStrictEqual([lab.dropped, lab.status, lab.onAsk, LAB.APPS.indexOf(lab) + 1], ['2026-12-27', 'testing', undefined, 105]);
  assert.deepStrictEqual([lab.color, lab.color2, light.brand], ['#424866', '#ae48d0', '#424866']);
  assert.ok(ratio('#ffffff', lab.color) >= 4.5 && ratio('#ffffff', lab.color2) >= 4.5, 'the lab card colours hold white text');
  // 20+ from each card whose own test demands 20 of every other card, and
  // 11.8+ from every other card that existed when Unspent dropped: these
  // are the farthest there were. A later card answers for its own distance.
  const STRICT = ['snug', 'ladle', 'spotted', 'reset', 'trek', 'stars', 'punch', 'arrivals', 'baste', 'doorbuster'];
  const mineAt = LAB.APPS.indexOf(lab);
  const VS = String.fromCharCode(0xFE0F);
  LAB.APPS.forEach((a, i) => {
    if (a.slug === 'unspent') return;
    assert.notStrictEqual(a.emoji.split(VS).join(''), lab.emoji.split(VS).join(''), `${a.slug} has the same emoji`);
    if (i > mineAt) return;
    const min = STRICT.includes(a.slug) ? 20 : 11.8;
    for (const c of [a.color, a.color2]) for (const mine of [lab.color, lab.color2]) assert.ok(labDist(mine, c) >= min, `${mine} is ${labDist(mine, c).toFixed(1)} from ${a.slug}'s ${c}`);
  });
  // What the comment in lab.js says was measured.
  assert.ok([LAB.get('yoink').color, LAB.get('yoink').color2].some((c) => labDist(lab.color, c).toFixed(2) === '11.83'));
  assert.ok([LAB.get('insidejoke').color, LAB.get('insidejoke').color2].some((c) => labDist(lab.color2, c).toFixed(2) === '12.06'));
  assert.deepStrictEqual([ratio('#ffffff', lab.color).toFixed(2), ratio('#ffffff', lab.color2).toFixed(2)], ['8.93', '4.53']);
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
  for (const f of ['public/app.css', 'public/app.js', 'public/index.html', 'public/unspent-core.js', 'public/demo.js', 'public/manifest.webmanifest', 'public/icon.svg', 'server.js', 'lib/lists.js', 'lib/store.js', 'package.json']) assert.ok(!/platter|\bdinners?\b|\bdish(es)?\b|\bcourses?\b|vegetarian|7400e0|d9b8ff|\bundish\b|potato/i.test(read(f)), `${f} still talks about the app it was built from`);
});

test('the page’s promises: no inline script, handler or style attribute anywhere; every script and style is this app’s own and relative; the verify banner is wired; the link’s key travels in a header and leaves the address bar; every name is escaped; every button the page draws has a handler, every form a reader, and every action it sends has a rule', () => {
  const html = read('public/index.html');
  assert.ok(!/<script(?![^>]*\bsrc=)/i.test(html), 'an inline script');
  assert.ok(!/\son[a-z]+\s*=/i.test(html) && !/\sstyle\s*=/i.test(html) && !/<style/i.test(html));
  const srcs = [...html.matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]);
  assert.deepStrictEqual(srcs, ['unspent-core.js', 'demo.js', 'verify-banner.js', 'app.js']);
  assert.ok(html.includes('<script src="verify-banner.js" data-mount="api/auth" defer></script>'));
  for (const m of html.replace(/<!-- lab:og[\s\S]*?\/lab:og -->/, '').matchAll(/(?:href|src)="([^"]+)"/g)) assert.ok(!/^(https?:)?\/\//.test(m[1]) && !m[1].startsWith('/'), `${m[1]} is not relative`);
  for (const f of [...srcs, 'app.css', 'icon.svg', 'manifest.webmanifest']) assert.ok(fs.existsSync(path.join(ROOT, 'public', f)), `${f} does not exist`);
  assert.ok(html.includes('<title>Unspent - what’s left on your gift cards</title>'));
  const js = read('public/app.js');
  assert.ok(!/style\s*=|\.style\.|setAttribute\('style|\son[a-z]+=|<script/i.test(js), 'the page writes a style or a handler');
  assert.ok(!/geolocation|getUserMedia|Notification|navigator\.contacts|eval\(|new Function|MediaRecorder|document\.cookie|BarcodeDetector/.test(js));
  assert.ok(js.includes("const BASE = location.pathname.replace(/[^/]*$/, '');") && js.includes('fetch(BASE + url'));
  assert.ok(!/fetch\(['"]\//.test(js), 'a URL that is not relative to BASE');
  assert.ok(js.includes("headers['X-Unspent-Link'] = state.share.key"));
  assert.ok(js.indexOf("history.replaceState(null, '', location.pathname + location.search);") < js.indexOf('await takeLink(link);'));
  assert.ok(!/api\/l\/[^`'"]*\.key/.test(js), 'the key is never put in a URL the server sees');
  // Everything drawn from the list is escaped.
  for (const raw of ['${r.shop}<', '>${r.shop}', ' ${r.shop}', '${r.from}', '${s.note}', '>${state.doc.title}<', '${g.shop}', '.shop}<', '.shop} ', '${showDay(']) assert.ok(!js.replace(/toast\([^\n]*\);/g, '').includes(raw), `${raw} is drawn unescaped`);
  // An answer that arrives after the page moved on (the example opened) is dropped.
  assert.strictEqual((js.match(/if \(state\.share !== sh\) return/g) || []).length, 4);
  // Every data-act the page writes has a handler, and every handler is used.
  const acts = new Set([...(html + js).matchAll(/data-act="([a-z-]+)"/g)].map((m) => m[1]));
  const block = js.slice(js.indexOf('const acts = {'), js.indexOf("document.addEventListener('click'"));
  const handled = new Set([...block.matchAll(/^ {4}(?:async )?'?([a-z-]+)'?\(/gm)].map((m) => m[1]));
  assert.strictEqual(acts.size, 20, [...acts].join());
  for (const a of acts) assert.ok(handled.has(a), `nothing handles data-act="${a}"`);
  for (const a of handled) assert.ok(acts.has(a), `a handler nothing calls: ${a}`);
  const forms = new Set([...js.matchAll(/data-form="([a-z]+)"/g)].map((m) => m[1]));
  assert.deepStrictEqual([...forms].sort(), ['card', 'details', 'spend']);
  assert.ok(js.includes('const forms = { card: submitCard, spend: submitSpend, details: submitDetails };'));
  // Every action the page sends is one the door knows - and it sends them all.
  const core = read('public/unspent-core.js');
  const sent = new Set([...js.matchAll(/\{ t: '([a-z]+)'/g)].map((m) => m[1]));
  assert.deepStrictEqual([...sent].sort(), ['card', 'details', 'spend', 'uncard', 'unspend']);
  for (const t of sent) assert.ok(core.includes(`a.t === '${t}'`), `no rule for ${t}`);
  assert.strictEqual((core.match(/a\.t === '[a-z]+'/g) || []).length, sent.size, 'a rule the page never uses');
  const tabs = [...html.matchAll(/data-act="tab" data-tab="([a-z]+)"/g)].map((m) => m[1]);
  assert.deepStrictEqual(tabs, ['cards', 'spent', 'more', 'cards', 'spent', 'more']);
  assert.ok(js.includes("state.tab === 'spent' ? spentPage(p) : state.tab === 'more' ? morePage(p) : cardsPage(p)"));
  // The page has no box for a card's number, and the date is a date input.
  const inputs = [...js.matchAll(/<(?:input|select)[^>]* name="([a-z]+)"/g)].map((m) => m[1]);
  assert.deepStrictEqual([...new Set(inputs)].sort(), ['amount', 'amt', 'cur', 'exp', 'from', 'note', 'shop', 'title']);
  assert.ok(js.includes('type="date" name="exp"'));
  // Today is this phone's own calendar day, not UTC's.
  assert.ok(js.includes('d.getFullYear()') && !/toISOString\(\)\.slice\(0, 10\)/.test(js));
  // Every class the page writes exists in the stylesheet.
  const css = read('public/app.css');
  const classes = new Set([...js.matchAll(/class="([a-z0-9 -]+)"/g)].flatMap((m) => m[1].split(' ')).filter(Boolean));
  assert.ok(classes.size >= 40, String(classes.size));
  for (const c of [...classes, 'sheet', 'toast', 'tabbar', 'topnav', 'vh']) assert.ok(new RegExp(`\\.${c}[ .{:,\\[>+]`).test(css), `.${c} has no style`);
  assert.ok(js.includes("document.visibilityState === 'visible' && !sheetOpen() && state.tab !== 'more') refresh(true); }, 20000);"));
  const man = JSON.parse(read('public/manifest.webmanifest'));
  assert.deepStrictEqual([man.start_url, man.name], ['./', 'Unspent']);
});

test('the copy and the switches: no model is called and none is claimed; the page says what is kept, that it never takes a card’s number or PIN, that what is left is your own sums and that the shop decides about a past date; the memory switch is refused on Cloud Run; the notes carry no address or session link', () => {
  const pkg = JSON.parse(read('package.json'));
  assert.deepStrictEqual(Object.keys(pkg.dependencies).sort(), ['@google-cloud/firestore', '@simplewebauthn/server', 'express']);
  assert.ok(pkg.scripts.test.includes('REQUIRE_VERIFIED_FOR_FREE_AI=0') && pkg.scripts.test.includes('UNSPENT_MEMORY=1'));
  const server = read('server.js');
  assert.ok(!/anthropic|claude|openai|messages\.create|FAKE_AI/i.test(server.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '')), 'the server has no model client');
  assert.ok(!/requireBudget|recordUsage/.test(server));
  const page = read('public/app.js') + read('public/index.html');
  assert.ok(page.includes('Free, no sign-in, no AI.') && page.includes('No email, no account, no AI, and nothing about who opened it.'));
  // It is a list of what was typed: it never reads a real balance and never promises what a shop will do.
  assert.ok(!/\bAI-powered|smart suggestions|we use AI|powered by|guaranteed|check(s|ing)? your balance|live balance|real-time|we(’|')ll remind|notify you|scan the/i.test(page), 'it does not promise what it cannot do');
  assert.ok(page.includes('Never type a card’s number or PIN here'));
  assert.ok(page.includes('Never a card’s number, PIN or barcode: there is no box for one, and a long number typed anywhere is refused.'));
  assert.ok(page.includes('what is left is your own sums, and the shop’s till has the last word'));
  assert.ok(page.includes('Dates and rules about what happens after them vary by shop and by country; if a card is past its date, ask.'));
  assert.ok(page.includes('Anyone with it can see every card and change the list'));
  assert.ok(page.includes('deleted 400 days after it was last changed') && page.includes('Until you put it on a link, all of it stays on this phone.'));
  assert.strictEqual(C.LIMITS.keepDays, 400);
  const store = read('lib/store.js');
  assert.ok(store.includes("if (MEMORY && process.env.K_SERVICE)") && store.includes("process.env.UNSPENT_COLLECTION_PREFIX"));
  const md = read('CLAUDE.md');
  for (const need of ['No model', '400 days', 'X-Unspent-Link', 'Not built, on purpose', 'everyday', "never a card's number", 'Chit', 'Takeback', 'hundredths', '`dayNo`']) assert.ok(md.includes(need), `CLAUDE.md does not mention ${need}`);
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
// The server stands on the evening of Sunday, December 27, 2026.
let tick = 0;
clock.now = () => NOW + (++tick);
const GONE = 'This list isn’t here any more. It may have been deleted, or the link was switched off.';
const H = 'X-Unspent-Link';
const LIST = (over) => ({ title: 'Our cards', cur: '$', cards: { [CID(1)]: BOOKS, [CID(2)]: COFFEE }, spends: { [SID(1)]: { c: CID(2), amt: 650, note: 'coffee' } }, ...(over || {}) });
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
const DOC_KEYS = ['cards', 'createdAt', 'cur', 'id', 'share', 'spends', 'title', 'updatedAt', 'v'];

test('signed out: the page, its headers and the health check answer; nothing needs an account; an unknown API path is a JSON 404', async () => {
  const c = client();
  const page = await c('GET', '/');
  assert.strictEqual(page.status, 200);
  assert.ok(page.text.includes('<title>Unspent - what’s left on your gift cards</title>'));
  assert.strictEqual(page.headers.get('content-security-policy'), "script-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'self' https://strongtechnicalconsulting.com https://www.strongtechnicalconsulting.com");
  assert.strictEqual(page.headers.get('x-content-type-options'), 'nosniff');
  assert.strictEqual(page.headers.get('referrer-policy'), 'no-referrer');
  assert.strictEqual(page.headers.get('x-powered-by'), null);
  for (const f of ['app.js', 'app.css', 'unspent-core.js', 'demo.js', 'verify-banner.js', 'icon.svg', 'manifest.webmanifest']) assert.strictEqual((await c('GET', `/${f}`)).status, 200, f);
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
  assert.strictEqual((await c('POST', '/api/lists', LIST(), { 'Sec-Fetch-Site': 'same-origin', Origin: base.replace(/\/unspent$/, '') })).status, 200);
  const sw = await share();
  assert.strictEqual((await client()('DELETE', `/api/l/${sw.id}`, undefined, { [H]: sw.key, 'Sec-Fetch-Site': 'cross-site' })).status, 403);
  assert.strictEqual((await sw.open().get()).status, 200);
});

test('putting a list on a link: no account; the phone sends what it holds and is answered once with the id and key; what is stored is the cleaned list and nothing else that was posted; a full one fits in one request', async () => {
  const c = client();
  const r = await c('POST', '/api/lists', { ...LIST(), share: 'A'.repeat(22), v: 50, id: 'mine', createdAt: 'x', owner: { name: 'x' }, cards: { [CID(1)]: { ...BOOKS, number: '99', pin: '1' }, [CID(2)]: COFFEE } });
  assert.strictEqual(r.status, 200, r.text);
  assert.ok(C.isListId(r.data.id) && C.isKey(r.data.key) && r.data.key !== 'A'.repeat(22));
  assert.strictEqual(r.headers.get('cache-control'), 'no-store');
  assert.strictEqual(r.headers.get('x-robots-tag'), 'noindex, nofollow');
  assert.deepStrictEqual(Object.keys(r.data.g).sort(), VIEW_KEYS);
  const doc = await store.get('lists', r.data.id);
  assert.deepStrictEqual(Object.keys(doc).sort(), DOC_KEYS);
  assert.deepStrictEqual(Object.keys(doc.cards[CID(1)]).sort(), CARD_KEYS);
  assert.deepStrictEqual(Object.keys(doc.spends[SID(1)]).sort(), SPEND_KEYS);
  assert.strictEqual(r.set.length, 0, 'no cookie is set: the link is the only key');
  const e = await client()('POST', '/api/lists', {});
  assert.deepStrictEqual([e.status, e.data.g.title, Object.keys(e.data.g.cards).length, e.data.g.cur], [200, 'Gift cards', 0, '$']);
  const demo = await client()('POST', '/api/lists', C.view(D.make(NOW)));
  assert.deepStrictEqual([demo.status, Object.keys(demo.data.g.cards).length, Object.keys(demo.data.g.spends).length], [200, 6, 4]);
  const cards = {}; for (let i = 0; i < 60; i++) cards[CID(i)] = { shop: 'A shop whose name is thirty c.', amount: 1000000, from: 'A twenty-four char name.', exp: '2027-12-31' };
  const spends = {}; for (let i = 0; i < 400; i++) spends[SID(i)] = { c: CID(i % 60), amt: 123456, note: 'A note that runs to all of forty letters', at: NOW + i };
  const max = await client()('POST', '/api/lists', { title: 'x'.repeat(60), cur: '£', cards, spends });
  assert.deepStrictEqual([max.status, Object.keys(max.data.g.cards).length, Object.keys(max.data.g.spends).length], [200, 60, 400]);
  const bad = await client()('POST', '/api/lists', LIST({ title: `mail me ${['x', 'example.com'].join(AT)}` }));
  assert.deepStrictEqual([bad.status, /email/.test(bad.data.error)], [400, true]);
  assert.strictEqual((await client()('POST', '/api/lists', LIST({ cards: { [CID(1)]: { shop: 'Books' } }, spends: {} }))).status, 400);
  assert.strictEqual((await client()('POST', '/api/lists', LIST({ spends: { [SID(1)]: { c: CID(2), amt: 2001 } } }))).status, 400, 'a card cannot arrive overspent');
});

test('two phones, one list: the second opens the link and takes a spend off, the first sees it on the next read; "since" answers "same" when nothing moved; the time on a spend is the server’s', async () => {
  const sw = await share();
  const a = sw.open(), b = sw.open();
  const first = await b.get();
  assert.deepStrictEqual([first.status, Object.keys(first.data.g.cards).length, first.data.g.t, first.data.g.cur], [200, 2, '1', '$']);
  assert.deepStrictEqual((await b.get('?since=1')).data, { same: true, t: '1' });
  const sp = await b.act({ t: 'spend', id: SID(2), spend: { c: CID(1), amt: 1000, note: 'a paperback', at: 5 } });
  assert.deepStrictEqual([sp.status, sp.data.g.spends[SID(2)].amt, sp.data.g.t], [200, 1000, '2']);
  assert.ok(sp.data.g.spends[SID(2)].at > NOW, 'the server’s time, not the page’s');
  const seen = await a.get('?since=1');
  assert.strictEqual(C.plan(seen.data.g, TODAY).cards.find((r) => r.id === CID(1)).left, 1500);
  // The same taps again change nothing and the version stays.
  assert.strictEqual((await b.act({ t: 'spend', id: SID(2), spend: { c: CID(1), amt: 1000, note: 'a paperback' } })).data.g.t, '2');
  // Both phones spend the last of one card at once: one lands, the other is told what is left.
  const both = await Promise.all([a.act({ t: 'spend', id: SID(3), spend: { c: CID(1), amt: 1500, note: '' } }), b.act({ t: 'spend', id: SID(4), spend: { c: CID(1), amt: 1500, note: '' } })]);
  assert.deepStrictEqual(both.map((r) => r.status).sort(), [200, 400]);
  assert.match(both.find((r) => r.status === 400).data.error, /Nothing is left on that card/);
  assert.strictEqual((await a.act({ t: 'card', id: CID(1), card: { ...BOOKS, amount: 2000 } })).status, 400, 'it cannot have started with less than was spent');
  assert.strictEqual((await a.act({ t: 'details', title: 'Ours', cur: '£' })).data.g.cur, '£');
  const undo = both.find((r) => r.status === 200).data.g.spends[SID(3)] ? SID(3) : SID(4);
  assert.strictEqual(C.plan((await b.act({ t: 'unspend', id: undo })).data.g, TODAY).cards.find((r) => r.id === CID(1)).left, 1500);
  const gone = await a.act({ t: 'uncard', id: CID(2) });
  assert.deepStrictEqual([Object.keys(gone.data.g.cards), Object.keys(gone.data.g.spends)], [[CID(1)], [SID(2)]]);
  assert.strictEqual((await a.act({ t: 'nope' })).status, 400);
  assert.strictEqual((await a.act(undefined)).status, 400);
});

test('many taps at once: twenty phones each take 1.00 off one card at the same moment and exactly 20.00 comes off; twenty-one on a card with 20.00 and one is refused; the same spend sent twenty times comes off once', async () => {
  const sw = await share();
  const taps = await Promise.all(Array.from({ length: 20 }, (_, i) => sw.open().act({ t: 'spend', id: SID(100 + i), spend: { c: CID(1), amt: 100, note: '' } })));
  assert.ok(taps.every((r) => r.status === 200), taps.map((r) => r.status).join());
  let g = (await sw.open().get()).data.g;
  assert.deepStrictEqual([C.plan(g, TODAY).cards.find((r) => r.id === CID(1)).left, g.t], [500, '21']);
  const over = await Promise.all(Array.from({ length: 6 }, (_, i) => sw.open().act({ t: 'spend', id: SID(200 + i), spend: { c: CID(1), amt: 100, note: '' } })));
  assert.deepStrictEqual(over.map((r) => r.status).sort(), [200, 200, 200, 200, 200, 400], 'never more than was on the card');
  const same = await Promise.all(Array.from({ length: 20 }, () => sw.open().act({ t: 'spend', id: SID(500), spend: { c: CID(2), amt: 100, note: '' } })));
  assert.ok(same.every((r) => r.status === 200));
  g = (await sw.open().get()).data.g;
  const p = C.plan(g, TODAY);
  assert.deepStrictEqual([p.cards.find((r) => r.id === CID(1)).left, p.cards.find((r) => r.id === CID(2)).left, g.t], [0, 1250, '27'], 'one write for the twenty, not twenty');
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
    const r = await c(m, p, m === 'POST' ? { action: { t: 'uncard', id: CID(1) } } : undefined, h);
    assert.deepStrictEqual([r.status, r.data], [404, { error: GONE, code: 'gone' }], `${m} ${p}`);
  }
  assert.strictEqual(Object.keys((await sw.open().get()).data.g.cards).length, 2, 'nothing was changed by any of it');
  const a = sw.open(), b = sw.open();
  assert.deepStrictEqual((await a.del()).data, { ok: true });
  assert.deepStrictEqual((await b.get()).data, { error: GONE, code: 'gone' });
  assert.deepStrictEqual((await b.act({ t: 'uncard', id: CID(1) })).data, { error: GONE, code: 'gone' });
  assert.strictEqual(await store.get('lists', sw.id), null);
  assert.strictEqual((await other.open().get()).status, 200);
});

test('a list on a link is deleted by the read that finds it 400 days after its last change, and a change starts the 400 days again', async () => {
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

test('hostile input: a huge body is a 413, broken JSON a 400, markup, addresses and card numbers never get in, ids that look like object keys do nothing, money that is not a whole number of hundredths is refused, and nothing the server did not mean to say is said', async () => {
  const sw = await share();
  const p = sw.open();
  const big = await p.c('POST', `/api/l/${sw.id}/act`, JSON.stringify({ action: { t: 'details', title: 'x'.repeat(70000) } }), { [H]: sw.key });
  assert.deepStrictEqual([big.status, big.data.error], [413, 'That is too much to send at once.']);
  const broken = await p.c('POST', `/api/l/${sw.id}/act`, '{"action": ', { [H]: sw.key });
  assert.deepStrictEqual([broken.status, broken.data.error], [400, 'That request could not be read.']);
  for (const text of ['<script>alert(1)</script>', `me${AT}example.com`, 'http://x.example/y', PHONE, '6035 7100 1234 5678', `${RLO}<b>`]) {
    for (const action of [{ t: 'card', id: CID(9), card: { ...CINEMA, shop: text } }, { t: 'card', id: CID(9), card: { ...CINEMA, from: text } }, { t: 'card', id: CID(1), card: { ...BOOKS, shop: text } }, { t: 'card', id: CID(9), card: { ...CINEMA, exp: text } }, { t: 'spend', id: SID(9), spend: { c: CID(1), amt: 100, note: text } }, { t: 'details', title: text }, { t: 'details', title: 'x', cur: text }]) {
      const r = await p.act(action);
      assert.strictEqual(r.status, 400, `${action.t}: ${text}`);
      assert.ok(!r.text.includes('<script>'));
    }
  }
  for (const id of ['__proto__', 'constructor', 'cards', 'title', `${CID(1)}.amount`, '', null, 5, { a: 1 }]) {
    assert.strictEqual((await p.act({ t: 'card', id, card: CINEMA })).status, 400);
    assert.strictEqual((await p.act({ t: 'uncard', id })).status, 200);
    assert.strictEqual((await p.act({ t: 'unspend', id })).status, 200);
    assert.strictEqual((await p.act({ t: 'spend', id, spend: { c: CID(1), amt: 100 } })).status, 400);
    assert.strictEqual((await p.act({ t: 'spend', id: SID(9), spend: { c: id, amt: 100 } })).status, 400);
  }
  for (const body of ['{"action":{"t":"spend","id":"s00000009","spend":{"c":"c00000001","amt":1e-2}}}', '{"action":{"t":"spend","id":"s00000009","spend":{"c":"c00000001","amt":"100"}}}', '{"action":{"t":"spend","id":"s00000009","spend":{"c":"c00000001","amt":-100}}}', '{"action":{"t":"card","id":"c00000009","card":{"shop":"X","amount":1e9}}}', '{"action":{"t":"card","id":"c00000009","card":{"shop":"X","amount":[100]}}}', '{"action":{"t":"spend","id":"s00000009","spend":{"__proto__":{"c":"c00000001","amt":100}}}}']) {
    assert.strictEqual((await p.c('POST', `/api/l/${sw.id}/act`, body, { [H]: sw.key })).status, 400, body);
  }
  const g = (await p.get()).data.g;
  assert.deepStrictEqual([Object.keys(g.cards).sort(), g.cards[CID(1)], Object.keys(g.spends), g.title, g.cur, g.t].map((x) => JSON.stringify(x)), [[CID(1), CID(2)], { ...BOOKS, at: g.cards[CID(1)].at }, [SID(1)], 'Our cards', '$', '1'].map((x) => JSON.stringify(x)));
  assert.strictEqual(({}).polluted, undefined);
  assert.strictEqual(({}).c, undefined);
  const real = store.transactKeys;
  store.transactKeys = async () => { throw new Error('secret detail at /srv/app'); };
  const quiet = console.error; console.error = () => {};
  try {
    const r = await p.act({ t: 'uncard', id: CID(1) });
    assert.deepStrictEqual([r.status, r.data], [500, { error: 'Could not save that.' }]);
  } finally { store.transactKeys = real; console.error = quiet; }
});

test('the shared account is mounted like every lab app’s - and nothing in Unspent asks for it or spends from it', async () => {
  const c = client();
  const r = await c('POST', '/api/auth/register', { email: ['wren', 'example.com'].join(AT), password: 'a long enough password' });
  assert.strictEqual(r.status, 200, r.text);
  assert.strictEqual((await c('GET', '/api/auth/me')).data.signedIn, true);
  const sw = await share(undefined, c);
  assert.strictEqual((await c('GET', `/api/l/${sw.id}`)).status, 404, 'being signed in opens nothing');
  assert.strictEqual((await sw.open().get()).status, 200);
  assert.ok(identityStore);
});

test('what the store holds: lists on a link and nothing else - each card’s shop, amount, giver and date, each spend, the sign and the link key; no card number, no address of any kind, no account id, no cookie', async () => {
  const c = client();
  await c('POST', '/api/auth/register', { email: ['ivo', 'example.com'].join(AT), password: 'a long enough password' });
  const sw = await share(undefined, c);
  await sw.open(c).act({ t: 'card', id: CID(3), card: { ...CINEMA, number: '4444', pin: '77', by: 'Ivo' } });
  const all = JSON.parse(store._dump());
  assert.deepStrictEqual(all.map((x) => x[0]), ['lists']);
  const dump = store._dump();
  assert.ok(!dump.includes('example.com') && !dump.includes(c.ip), 'no address of either kind');
  assert.ok(!/"number"|"pin"|"by"|"ip"|"ua"|"Ivo"|"4444"/.test(dump));
  const doc = await store.get('lists', sw.id);
  assert.deepStrictEqual(Object.keys(doc).sort(), DOC_KEYS);
  assert.deepStrictEqual([doc.share, doc.v], [sw.key, 2]);
});

/* ---------------- run ---------------- */

(async () => {
  const hostApp = express();
  hostApp.set('trust proxy', 1);
  hostApp.disable('x-powered-by');
  hostApp.use('/unspent', app);
  const server = http.createServer(hostApp).listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/unspent`;
  let failed = 0;
  for (const t of tests) {
    try { await t.fn(); console.log(`  ok  ${t.name}`); } catch (err) { failed++; console.log(`  FAIL ${t.name}\n       ${err.stack.split('\n').slice(0, 8).join('\n       ')}`); }
  }
  server.close();
  console.log(`\n${tests.length - failed}/${tests.length} passed`);
  process.exit(failed ? 1 : 0);
})();
