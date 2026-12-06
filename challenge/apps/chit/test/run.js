// The rules first (text, money, codes and links, days, what a book and a
// sale may hold, selling, every movement on a card, what the shop owes,
// what each side is shown, the CSV, the example, the storage module), then
// the look, the page's promises and the copy, then end to end against the
// memory store:
//   CHIT_MEMORY=1 node test/run.js   (or `npm test`)
//
// The HTTP half drives the real Express app mounted under /chit, the way
// the lab mounts it, so the key cookie's path, the parser and the limiters
// run as deployed. Every name here is made up; phone numbers are built
// from pieces so no file carries one.

const assert = require('assert');
const fs = require('fs');
const http = require('http');
const path = require('path');
const { spawnSync } = require('child_process');
const express = require('express');

if (process.env.CHIT_MEMORY !== '1') {
  console.error('run with CHIT_MEMORY=1');
  process.exit(1);
}

const { app, store, identityStore, LIMITS } = require('../server');
const C = require('../public/chit-core');
const D = require('../public/demo');
const S = require('../public/chit-store');
const G = require('../lib/books');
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

/* A book and cards built by hand for the rules. */
const NOW = Date.parse('2026-12-06T19:30:00Z');
const TZ = 'America/New_York';
const BOOK = { id: 'AAAAbbbbCCCCdddd', shop: 'Tidewater Books', terms: C.TERMS, tz: TZ, v: 1, n: 0, share: 'S'.repeat(22), host: { name: 'Nora', keyHash: 'h', owner: 'o' }, updatedAt: new Date(NOW).toISOString() };
const owner = (over) => ({ now: NOW, role: 'owner', who: 'Nora', ...(over || {}) });
const till = (over) => ({ now: NOW, role: 'till', who: 'Eli', ...(over || {}) });
const sold = (amt, over, ctx) => C.sell(BOOK, { amt, pay: 'cash', ...(over || {}) }, { code: 'K7QFM2XD', ...(ctx || owner()) });
const use = (card, c, ctx, n) => C.actCard(card, { t: 'use', c, ...(n ? { n } : {}) }, ctx || till());

test('text: cleaned to one line and a length; an email address, a link, a phone number, a long number and markup are refused with a reason, never quietly changed', () => {
  assert.strictEqual(C.line(`  a\n\tb ${ZW}${RLO}c  `, 20), 'a b c');
  assert.strictEqual(C.line('<b>bold</b> <script>x', 30), 'bold x');
  assert.strictEqual(C.cleanName(' nora-99 '), 'nora');
  assert.strictEqual(C.cleanName('1234'), '');
  assert.strictEqual(C.cleanWho('  Ms   Okoro ', 'To'), 'Ms Okoro');
  assert.strictEqual(C.cleanWho('Class 4B', 'From'), 'Class 4B');
  assert.strictEqual(C.cleanWho('O’Neil & Sons!', 'To'), 'O’Neil & Sons');
  assert.strictEqual(Array.from(C.cleanWho('x'.repeat(80), 'To')).length, C.LIMITS.who);
  assert.strictEqual(C.cleanWho('!!!', 'To'), '');
  for (const bad of [`priya${AT}example.com`, `priya${FW_AT}example.com`, 'see https://evil.example', 'www.evil.example', `call ${PHONE}`, '4111 1111 1111 1111', 'a <b> c']) {
    assert.ok(C.refuse(bad), bad);
    throwsWith(() => C.field(bad, 50, 'X'), 400, /^X: No /);
    throwsWith(() => C.cleanWho(bad, 'To'), 400, /^To: No /);
    throwsWith(() => C.cleanBook({ shop: bad }), 400);
    throwsWith(() => C.cleanBook({ shop: 'Shop', terms: bad }), 400);
    throwsWith(() => C.cleanSale({ amt: '10', pay: 'cash', to: bad }), 400);
    throwsWith(() => C.cleanSale({ amt: '10', pay: 'cash', msg: bad }), 400);
    throwsWith(() => C.actCard(sold('10'), { t: 'void', why: bad }, owner()), 400);
    assert.strictEqual(C.cleanName(bad), '');
  }
  assert.strictEqual(C.esc('<a href="x">&\'</a>'), '&lt;a href=&quot;x&quot;&gt;&amp;&#39;&lt;/a&gt;');
  assert.deepStrictEqual([C.plural(1, 'card'), C.plural(2, 'card'), C.plural(0, 'card')], ['1 card', '2 cards', '0 cards']);
});

test('money is whole cents: "12.50", "$12.5", 12.5 and "1,250" are read exactly; a third decimal, a minus, a word or an exponent is refused; it is written back as $25 or $12.50, never a float', () => {
  assert.deepStrictEqual(['12.50', '$12.5', 12.5, '12', ' $ 1,250.05 ', 0.07, '0.7', '', undefined, null].map((v) => C.cents(v, 'X')), [1250, 1250, 1250, 1200, 125005, 7, 70, 0, 0, 0]);
  // The classic float traps come out exact.
  assert.strictEqual(C.cents('19.99', 'X'), 1999); assert.strictEqual(C.cents('0.29', 'X'), 29); assert.strictEqual(C.cents(1.15, 'X'), 115); assert.strictEqual(C.cents('4.35', 'X'), 435);
  for (const bad of ['12.505', '-5', 'ten', '1e3', NaN, Infinity, [], {}, true, '0x10', '12.', '.50', '1.2.3', '12345678']) throwsWith(() => C.cents(bad, 'The amount'), 400, /^The amount: dollars and cents, like 12\.50\.$/);
  assert.deepStrictEqual([0, 5, 50, 1250, 2500, 125005, 100000, -1250].map(C.usd), ['$0', '$0.05', '$0.50', '$12.50', '$25', '$1,250.05', '$1,000', '-$12.50']);
  assert.deepStrictEqual([1250, 2500, 5, 999].map(C.plain), ['12.50', '25', '0.05', '9.99']);
  for (let c = 0; c < 3000; c += 7) assert.strictEqual(C.cents(C.plain(c), 'X'), c);
});

test('a code is eight characters with no 0, 1, I or O; what is typed is forgiven its spaces, dashes and lower case, never guessed at; the till’s link and a card’s link ride after the # and only a whole, well-formed one is read', () => {
  assert.strictEqual(C.CODE_CHARS.length, 32); assert.ok(!/[01IO]/.test(C.CODE_CHARS));
  assert.strictEqual(C.newCode((n) => n - 1), 'ZZZZZZZZ'); assert.strictEqual(C.newCode(() => 0), '22222222');
  let i = 0; const code = C.newCode((n) => (i++ * 7) % n); assert.ok(C.isCode(code), code);
  assert.deepStrictEqual(['k7qf-m2xd', ' K7QF M2XD ', 'K7QFM2XD', 'k7qf–m2xd'].map(C.normCode), Array(4).fill('K7QFM2XD'));
  for (const bad of ['K7QF-M2X', 'K7QF-M2XDD', 'K7QF-M2X0', 'K7QF-M2XO', 'K7QF-M2X1', 'K7QF-M2XI', '', null, 7, {}, '__proto__']) assert.strictEqual(C.normCode(bad), '', String(bad));
  assert.strictEqual(C.showCode('K7QFM2XD'), 'K7QF-M2XD'); assert.strictEqual(C.showCode('nope'), '');
  const here = 'https://x.example/chit/', id = 'A'.repeat(16), k = 'k'.repeat(22);
  assert.strictEqual(C.tillLink(here, id, k), `${here}#till=${id}.${k}`);
  assert.deepStrictEqual(C.parseTill(new URL(C.tillLink(here, id, k)).hash), { id, k });
  assert.strictEqual(C.cardLink(here, id, 'K7QFM2XD'), `${here}#c=${id}.K7QFM2XD`);
  assert.deepStrictEqual(C.parseCard(new URL(C.cardLink(here, id, 'K7QFM2XD')).hash), { id, code: 'K7QFM2XD' });
  for (const bad of ['', '#till=', `#till=${id}`, `#till=${id}.${k}x`, `#till=${id}.${k}&x=1`, `#c=${id}.${k}`, null]) assert.strictEqual(C.parseTill(bad), null, String(bad));
  for (const bad of ['', `#c=${id}`, `#c=${id}.K7QFM2X0`, `#c=${id}.k7qfm2xd`, `#c=${id}.K7QFM2XDD`, `#till=${id}.${k}`]) assert.strictEqual(C.parseCard(bad), null, String(bad));
  assert.ok(C.isBookId(id) && C.isKey(k) && !C.isBookId('__proto__') && !C.isBookId(`${id}x`) && !C.isKey(7));
  assert.strictEqual(C.cardDocId(id, 'K7QFM2XD'), `${id}_K7QFM2XD`);
});

test('days are the shop’s own: a sale at 11pm in New York belongs to that evening, not to tomorrow in UTC; a zone nobody has heard of is UTC; a day steps back and forward over a month end', () => {
  const late = Date.parse('2026-12-07T04:00:00Z'); // 11pm on the 6th in New York
  assert.deepStrictEqual([C.dayKey(late, TZ), C.dayKey(late, 'UTC'), C.dayKey(late, 'Asia/Tokyo')], ['2026-12-06', '2026-12-07', '2026-12-07']);
  assert.deepStrictEqual(['America/New_York', 'Europe/London', 'America/Argentina/Buenos_Aires', 'UTC'].map(C.cleanTz), ['America/New_York', 'Europe/London', 'America/Argentina/Buenos_Aires', 'UTC']);
  for (const bad of ['Mars/Olympus', '', null, 7, '../etc', 'America/New_York; drop', '<b>', 'x'.repeat(60)]) assert.strictEqual(C.cleanTz(bad), 'UTC', String(bad));
  assert.strictEqual(C.dayKey(late, 'Mars/Olympus'), '2026-12-07');
  assert.deepStrictEqual([C.dayWords('2026-12-06'), C.dayWords('2026-01-01'), C.dayWords('nope')], ['Sun Dec 6', 'Thu Jan 1', '']);
  assert.deepStrictEqual([C.dayShift('2026-12-01', -1), C.dayShift('2026-12-31', 1), C.dayShift('2028-02-28', 1)], ['2026-11-30', '2027-01-01', '2028-02-29']);
  assert.strictEqual(C.timeWords(NOW, TZ), 'Dec 6, 2:30 PM'); assert.strictEqual(C.dateWords(NOW, TZ), 'Dec 6, 2026');
  assert.ok(C.isDay('2026-12-06') && !C.isDay('2026-13-40') && !C.isDay('x'));
});

test('what a book and a sale may hold: a shop’s name (required), a line for the cards (the usual one unless typed, empty if cleared), a zone; a sale is $1 to $500, paid by cash, card or other, with first names and a message if they like', () => {
  assert.deepStrictEqual(C.cleanBook({ shop: '  Tidewater   Books ', tz: TZ }), { shop: 'Tidewater Books', terms: C.TERMS, tz: TZ });
  assert.deepStrictEqual(C.cleanBook({ shop: 'A', terms: '', tz: 'nope' }), { shop: 'A', terms: '', tz: 'UTC' });
  throwsWith(() => C.cleanBook({}), 400, /shop’s name/); throwsWith(() => C.cleanBook(null), 400); throwsWith(() => C.cleanBook({ shop: '   ' }), 400);
  assert.strictEqual(Array.from(C.cleanBook({ shop: 'x'.repeat(200) }).shop).length, C.LIMITS.shop);
  assert.deepStrictEqual(C.cleanSale({ amt: '25', pay: 'card', to: ' Priya ', from: 'Sam', msg: ' Happy  birthday ' }), { amt: 2500, pay: 'card', to: 'Priya', from: 'Sam', msg: 'Happy birthday' });
  assert.deepStrictEqual(C.cleanSale({ amt: 1, pay: 'other' }), { amt: 100, pay: 'other', to: '', from: '', msg: '' });
  assert.strictEqual(C.cleanSale({ amt: '500', pay: 'cash' }).amt, 50000);
  throwsWith(() => C.cleanSale({ amt: '0.99', pay: 'cash' }), 400, /\$1 at least/);
  throwsWith(() => C.cleanSale({ amt: '', pay: 'cash' }), 400, /\$1 at least/);
  throwsWith(() => C.cleanSale({ amt: '500.01', pay: 'cash' }), 400, /\$500 at most on one card/);
  throwsWith(() => C.cleanSale({ amt: '10' }), 400, /how did they pay/); throwsWith(() => C.cleanSale({ amt: '10', pay: 'bitcoin' }), 400);
  throwsWith(() => C.cleanSale({ amt: '10.999', pay: 'cash' }), 400, /dollars and cents/);
  assert.deepStrictEqual(C.PRESETS, [1000, 2500, 5000, 10000]);
});

test('selling a card: the whole amount is on it, with its code, who sold it, when and how it was paid; only the shop sells, and only under a first name', () => {
  const c = sold('50', { to: 'Priya', from: 'Sam', msg: 'Happy birthday', pay: 'card' }, till());
  assert.deepStrictEqual(c, { book: BOOK.id, code: 'K7QFM2XD', amt: 5000, bal: 5000, pay: 'card', at: NOW, by: 'Eli', moves: [{ t: 'sell', c: 5000, at: NOW, by: 'Eli' }], to: 'Priya', from: 'Sam', msg: 'Happy birthday' });
  assert.deepStrictEqual(Object.keys(sold('10')).sort(), ['amt', 'at', 'bal', 'book', 'by', 'code', 'moves', 'pay']);
  assert.strictEqual(C.statusOf(c), 'full');
  for (const role of ['holder', '', undefined, 'admin']) throwsWith(() => C.sell(BOOK, { amt: '10', pay: 'cash' }, { now: NOW, role, who: 'Eve', code: 'K7QFM2XD' }), 403);
  throwsWith(() => C.sell(BOOK, { amt: '10', pay: 'cash' }, till({ who: '', code: 'K7QFM2XD' })), 400, /first name/);
  throwsWith(() => C.sell(BOOK, { amt: '10', pay: 'cash' }, till({ who: `eli${AT}example.com`, code: 'K7QFM2XD' })), 400);
  assert.throws(() => C.sell(BOOK, { amt: '10', pay: 'cash' }, owner({ code: 'nope' })), (e) => e.status === 500);
});

test('taking money off a card: to the cent, never more than is left - and the refusal says what to take here and what another way; nothing, a cancelled card and a spent card are refused; the same tap sent twice takes once', () => {
  let c = sold('50');
  c = use(c, '18.75', till({ now: NOW + 1000 }));
  assert.deepStrictEqual([c.bal, C.statusOf(c), C.usedOf(c), c.moves.length], [3125, 'part', 1875, 2]);
  assert.deepStrictEqual(c.moves[1], { t: 'use', c: 1875, at: NOW + 1000, by: 'Eli' });
  assert.throws(() => use(c, '40'), (e) => { assert.deepStrictEqual([e.status, e.code, e.bal], [409, 'short', 3125]); assert.strictEqual(e.message, 'Only $31.25 is left on this card - take $31.25 here and the other $8.75 another way.'); return true; });
  for (const bad of ['0', '', 0, '0.00']) throwsWith(() => use(c, bad), 400, /How much are they spending/);
  throwsWith(() => use(c, '-5'), 400); throwsWith(() => use(c, '1.005'), 400);
  c = use(c, '31.25');
  assert.deepStrictEqual([c.bal, C.statusOf(c)], [0, 'spent']);
  throwsWith(() => use(c, '0.01'), 409, /Nothing is left on this card/);
  // A tap with an id: the second copy changes nothing and takes nothing.
  let d = sold('20');
  const once = use(d, '5', till(), 'abc123def0');
  const twice = use(once, '5', till({ now: NOW + 5 }), 'abc123def0');
  assert.strictEqual(twice, once, 'the very same card comes back'); assert.strictEqual(once.bal, 1500);
  assert.strictEqual(use(once, '5', till(), 'zzz999zzz9').bal, 1000, 'a different tap is a different take');
  throwsWith(() => use(d, '5', till(), 'NOT OK!'), 400);
  // The owner takes too, and a stranger never.
  assert.strictEqual(use(d, '20', owner()).bal, 0);
  throwsWith(() => use(d, '5', { now: NOW, role: 'holder', who: 'Eve' }), 403);
  throwsWith(() => use(d, '5', till({ who: '' })), 400, /first name/);
  throwsWith(() => C.actCard(d, { t: 'burn' }, owner()), 400); throwsWith(() => C.actCard(null, { t: 'use', c: 1 }, owner()), 404);
  // The card given in is never changed.
  const before = JSON.stringify(d); use(d, '5'); assert.strictEqual(JSON.stringify(d), before);
});

test('a card holds sixty movements and then says so plainly - sell a new card for what is left', () => {
  let c = sold('100');
  for (let i = 0; i < C.LIMITS.moves - 1; i++) c = use(c, '0.50', till({ now: NOW + i }));
  assert.strictEqual(c.moves.length, C.LIMITS.moves);
  assert.throws(() => use(c, '0.50'), (e) => e.status === 409 && e.code === 'full' && /Sell a new card for what is left and cancel this one/.test(e.message));
  assert.strictEqual(c.bal, 10000 - 59 * 50);
});

test('taking it back: the till may undo its last redemption for fifteen minutes, the owner any time; once only, never after a cancel, and never a sale', () => {
  let c = use(sold('50'), '12.50', till({ now: NOW }));
  assert.ok(C.canUndo(c, 'till', NOW + 14 * 60000) && !C.canUndo(c, 'till', NOW + 16 * 60000) && C.canUndo(c, 'owner', NOW + 90 * DAY) && !C.canUndo(c, 'holder', NOW));
  throwsWith(() => C.actCard(c, { t: 'undo' }, till({ now: NOW + 16 * 60000 })), 403, /more than 15 minutes ago - ask the owner/);
  const back = C.actCard(c, { t: 'undo' }, till({ now: NOW + 60000, who: 'Mo' }));
  assert.deepStrictEqual([back.bal, C.statusOf(back), C.usedOf(back)], [5000, 'full', 0]);
  assert.deepStrictEqual(back.moves[2], { t: 'undo', c: 1250, at: NOW + 60000, by: 'Mo' });
  throwsWith(() => C.actCard(back, { t: 'undo' }, owner()), 409, /no redemption to take back/);
  assert.ok(!C.canUndo(back, 'owner', NOW));
  throwsWith(() => C.actCard(sold('50'), { t: 'undo' }, owner()), 409);
  assert.strictEqual(C.actCard(c, { t: 'undo' }, owner({ now: NOW + 90 * DAY })).bal, 5000);
  const dead = C.actCard(c, { t: 'void', why: 'Refunded' }, owner());
  throwsWith(() => C.actCard(dead, { t: 'undo' }, owner()), 409); assert.ok(!C.canUndo(dead, 'owner', NOW));
});

test('cancelling: the owner’s alone, with a reason; what was left comes off what is owed and the card stops; un-cancelling puts exactly that back; names and the message can be put right - and the till can do none of it', () => {
  const c = use(sold('50', { to: 'Priya' }), '20');
  for (const t of C.OWNER_ONLY) throwsWith(() => C.actCard(c, { t, why: 'x', to: 'x' }, till()), 403, /Only the owner can do that/);
  assert.deepStrictEqual(C.OWNER_ONLY, ['void', 'restore', 'edit']);
  throwsWith(() => C.actCard(c, { t: 'void', why: '  ' }, owner()), 400, /Say why/);
  const v = C.actCard(c, { t: 'void', why: ' Refunded in  cash ' }, owner({ now: NOW + 9 }));
  assert.deepStrictEqual([v.bal, C.statusOf(v), v.void], [0, 'void', { at: NOW + 9, by: 'Nora', why: 'Refunded in cash', c: 3000 }]);
  assert.deepStrictEqual(v.moves[2], { t: 'void', c: 3000, at: NOW + 9, by: 'Nora' });
  throwsWith(() => use(v, '1'), 409, /cancelled/); throwsWith(() => C.actCard(v, { t: 'void', why: 'again' }, owner()), 409);
  const r = C.actCard(v, { t: 'restore' }, owner());
  assert.deepStrictEqual([r.bal, r.void, C.statusOf(r), r.moves[3].t], [3000, undefined, 'part', 'restore']);
  throwsWith(() => C.actCard(r, { t: 'restore' }, owner()), 409);
  const e = C.actCard(c, { t: 'edit', to: '', from: 'Sam', msg: 'Enjoy' }, owner());
  assert.deepStrictEqual([e.to, e.from, e.msg, e.moves.length], [undefined, 'Sam', 'Enjoy', 2], 'an edit is not a movement');
  assert.strictEqual(C.actCard(e, { t: 'edit', to: '', from: 'Sam', msg: 'Enjoy' }, owner()), e, 'nothing changed, nothing written');
});

test('what the shop owes: sold = spent + cancelled + still owed, to the cent, on 300 made-up books of sales, takes, take-backs, cancels and un-cancels; nothing derived is stored', () => {
  let seed = 20261206;
  const rnd = (n) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
  for (let b = 0; b < 300; b++) {
    const cards = [];
    const n = 1 + rnd(8);
    for (let i = 0; i < n; i++) cards.push(C.sell(BOOK, { amt: C.plain(100 + rnd(49901)), pay: C.PAYS[rnd(3)][0] }, owner({ now: NOW - rnd(60) * DAY, code: C.newCode(rnd) })));
    for (let step = 0; step < 40; step++) {
      const i = rnd(cards.length), c = cards[i], now = NOW + step * 1000;
      try {
        const k = rnd(10);
        if (k < 6) cards[i] = use(c, C.plain(1 + rnd(Math.max(1, c.bal + 300))), till({ now }));
        else if (k < 8) cards[i] = C.actCard(c, { t: 'undo' }, owner({ now }));
        else if (k < 9) cards[i] = C.actCard(c, { t: 'void', why: 'Lost' }, owner({ now }));
        else cards[i] = C.actCard(c, { t: 'restore' }, owner({ now }));
      } catch (e) { assert.ok(e.expose, e.stack); }
    }
    const s = C.summary(cards, TZ);
    assert.strictEqual(s.sold, s.redeemed + s.voided + s.owed, `book ${b}`);
    assert.strictEqual(s.n, s.live + s.spent + s.void);
    for (const c of cards) {
      assert.ok(Number.isInteger(c.bal) && c.bal >= 0 && c.bal <= c.amt, 'a balance is whole cents, never negative, never more than it was sold for');
      assert.strictEqual(c.bal, c.void ? 0 : c.amt - C.usedOf(c));
      // The balance is also what the movements say, read in order.
      assert.strictEqual(c.moves.reduce((x, m) => x + (m.t === 'sell' || m.t === 'undo' || m.t === 'restore' ? m.c : -m.c), 0), c.bal);
      assert.deepStrictEqual(Object.keys(c).filter((k) => !['book', 'code', 'amt', 'bal', 'pay', 'at', 'by', 'moves', 'void'].includes(k)), []);
    }
    // The days add up to the book.
    const days = Object.values(s.days);
    assert.strictEqual(days.reduce((x, d) => x + d.sold, 0), s.sold); assert.strictEqual(days.reduce((x, d) => x + d.used, 0), s.redeemed);
    assert.strictEqual(days.reduce((x, d) => x + d.voided, 0), s.voided); assert.strictEqual(days.reduce((x, d) => x + d.n, 0), s.n);
    for (const d of days) assert.strictEqual(d.sold, d.cash + d.card + d.other);
  }
});

test('what a day’s till should show, in a sentence: cards sold and how they were paid, what was paid with gift cards, what was cancelled - and plainly nothing on a quiet day', () => {
  assert.strictEqual(C.dayText(undefined), 'No gift cards sold or spent.'); assert.strictEqual(C.dayText(C.blankDay()), 'No gift cards sold or spent.');
  assert.strictEqual(C.dayText({ ...C.blankDay(), n: 1, sold: 2500, cash: 2500 }), '1 card sold for $25 (cash).');
  assert.strictEqual(C.dayText({ ...C.blankDay(), n: 3, sold: 12500, cash: 5000, card: 5000, other: 2500, used: 999, uses: 1 }), '3 cards sold for $125 ($50 cash, $50 card, $25 other). $9.99 paid with gift cards.');
  assert.strictEqual(C.dayText({ ...C.blankDay(), used: 3125, uses: 2, voided: 5000 }), '$31.25 paid with gift cards, in 2 goes. $50 cancelled.');
  // A take at 11pm and its take-back the next morning land on their own days.
  const late = Date.parse('2026-12-07T04:00:00Z');
  let c = use(sold('50', null, owner({ now: NOW })), '10', till({ now: late }));
  c = C.actCard(c, { t: 'undo' }, owner({ now: late + 12 * 3600000 }));
  const s = C.summary([c], TZ);
  assert.deepStrictEqual([s.days['2026-12-06'].used, s.days['2026-12-07'].used, s.redeemed], [1000, -1000, 0]);
  assert.deepStrictEqual(Object.keys(C.summary([c], 'UTC').days), ['2026-12-06', '2026-12-07']);
});

test('the longest unspent and the latest: the five cards with money on them sold longest ago; the newest movements across every card, newest first', () => {
  const cards = [];
  for (let i = 0; i < 8; i++) cards.push(C.sell(BOOK, { amt: '10', pay: 'cash' }, owner({ now: NOW - i * DAY, code: C.newCode(() => i) })));
  cards[7] = use(cards[7], '10'); cards[6] = C.actCard(cards[6], { t: 'void', why: 'Lost' }, owner());
  const s = C.summary(cards, TZ);
  assert.deepStrictEqual(s.oldest.map((c) => c.code), [5, 4, 3, 2, 1].map((i) => cards[i].code));
  assert.deepStrictEqual(Object.keys(s.oldest[0]).sort(), ['amt', 'at', 'bal', 'code', 'from', 'last', 'status', 'to']);
  const r = C.recent(cards, 3);
  assert.deepStrictEqual(r.map((m) => m.t).sort(), ['sell', 'use', 'void']);
  assert.ok(r[0].at >= r[1].at && r[1].at >= r[2].at);
  assert.deepStrictEqual(Object.keys(r[0]).sort(), ['at', 'by', 'c', 'code', 't', 'to']);
  assert.strictEqual(C.recent(cards).length, 10);
  assert.deepStrictEqual([C.moveAmt({ t: 'use', c: 1250 }), C.moveAmt({ t: 'sell', c: 5000 }), C.moveAmt({ t: 'undo', c: 5 }), C.moveAmt({ t: 'void', c: 100 }), C.moveAmt({ t: 'restore', c: 100 })], ['-$12.50', '+$50', '+$0.05', '-$1', '+$1']);
});

test('what each side is shown: the shop sees who did what; whoever holds a card sees amounts and days - never a name from the till, how it was paid for, why it was cancelled or a tap’s id; nobody is sent a key hash, and only the owner the till link’s key', () => {
  let c = use(sold('50', { to: 'Priya', from: 'Sam', msg: 'Enjoy', pay: 'card' }), '5', till(), 'abc123def0');
  c = C.actCard(c, { t: 'void', why: 'Refunded - buyer changed her mind' }, owner());
  const o = C.cardView(c, 'owner'), t = C.cardView(c, 'till'), h = C.cardView(c, 'holder');
  assert.deepStrictEqual(o, t);
  assert.deepStrictEqual(Object.keys(o).sort(), ['amt', 'at', 'bal', 'by', 'code', 'from', 'moves', 'msg', 'pay', 'status', 'to', 'void']);
  assert.deepStrictEqual(Object.keys(h).sort(), ['amt', 'at', 'bal', 'code', 'from', 'moves', 'msg', 'status', 'to']);
  assert.deepStrictEqual(h.moves, [{ t: 'sell', c: 5000, at: NOW }, { t: 'use', c: 500, at: NOW }, { t: 'void', c: 4500, at: NOW }]);
  assert.ok(!/Nora|Eli|Refunded|abc123def0|"pay"|"book"/.test(JSON.stringify(h)));
  assert.ok(!JSON.stringify(o).includes('abc123def0') && !JSON.stringify(o).includes(BOOK.id));
  for (const role of [undefined, 'stranger', '']) assert.deepStrictEqual(C.cardView(c, role), h);
  const bo = C.bookView(BOOK, 'owner'), bt = C.bookView(BOOK, 'till');
  assert.deepStrictEqual(bo, { id: BOOK.id, shop: 'Tidewater Books', terms: C.TERMS, tz: TZ, role: 'owner', host: { name: 'Nora' }, n: 0, t: '1', share: BOOK.share });
  assert.strictEqual(bt.share, undefined); assert.strictEqual(bt.role, 'till');
  assert.strictEqual(C.bookView(BOOK, 'holder').role, 'till', 'anything that is not the owner is shown no more than a till');
  for (const v of [bo, bt]) assert.ok(!/keyHash|"owner":"o"|"h"/.test(JSON.stringify(v)));
});

test('the spreadsheets: every card, and every movement with the balance after it; a cell that starts like a formula is made harmless, and commas and quotes are quoted', () => {
  assert.deepStrictEqual(['=SUM(A1)', '+1', '-1', `${AT}x`, '\tx', 'plain', 'a,b', 'say "hi"', 'two\nlines'].map(C.csvCell), ['\'=SUM(A1)', '\'+1', '\'-1', `'${AT}x`, '\'\tx', 'plain', '"a,b"', '"say ""hi"""', '"two\nlines"']);
  const d = D.build();
  const cards = C.cardsCsv(d.cards, D.TZ).split('\r\n');
  assert.strictEqual(cards[0], 'Code,Sold on,Sold for,Left,Status,To,From,Paid by,Sold by,Cancelled because');
  assert.strictEqual(cards.length, d.cards.length + 2, 'a header, a row a card, a last line break');
  assert.strictEqual(cards[1], 'Q4WN-7RKD,2026-06-14,20,20,Unspent,,,Cash,Nora,');
  assert.ok(cards.includes('K7QF-M2XD,2026-11-28,50,18.75,Part spent,Priya,Sam,Card,Nora,'));
  assert.ok(cards.includes('H9SX-E5NB,2026-12-04,50,0,Cancelled,,,Card,Eli,Rung up twice by mistake'));
  const moves = C.movesCsv(d.cards, D.TZ).split('\r\n');
  assert.strictEqual(moves[0], 'Day,Time,Code,What,Amount,Left after,By');
  assert.strictEqual(moves.length, d.cards.reduce((n, c) => n + c.moves.length, 0) + 2);
  assert.ok(moves.includes('2026-12-02,1:40 PM,K7QF-M2XD,Spent,\'-18.75,31.25,Eli'), 'a minus is defused like any formula');
  assert.ok(moves.includes('2026-12-04,12:31 PM,H9SX-E5NB,Cancelled,\'-50,0,Nora'));
  const days = moves.slice(1, -1).map((r) => r.slice(0, 10)); assert.deepStrictEqual(days, days.slice().sort(), 'in the order it happened');
  // A hostile name cannot become a formula in the owner's spreadsheet.
  const evil = C.cardView(C.sell(BOOK, { amt: '10', pay: 'cash', to: '=cmd', msg: 'x' }, owner({ code: 'K7QFM2XD' })), 'owner');
  assert.strictEqual(evil.to, 'cmd', 'the name was cleaned on the way in'); assert.ok(!/,=|,\+|,@/.test(C.cardsCsv([evil], TZ)));
});

test('the words to send with a card: who it is for, how much, the shop, the link - and that the link is the card', () => {
  const d = D.build();
  assert.strictEqual(C.cardText(d.book, d.cards[1], 'LINK'), 'Priya, here is a $50 gift card for Tidewater Books, from Sam. “Happy birthday - go wild in the poetry section.” Open it to see what is left and show the code at the till: LINK - keep this link to yourself, it is the card.');
  assert.strictEqual(C.cardText(d.book, d.cards[0], 'LINK'), 'Here is a $20 gift card for Tidewater Books. Open it to see what is left and show the code at the till: LINK - keep this link to yourself, it is the card.');
});

test('the book’s own changes are the owner’s: its name and its line for the cards (a patch of only what changed), a new till link; a book is kept three years after its last change', () => {
  assert.deepStrictEqual(C.actBook(BOOK, { t: 'details', shop: 'Tidewater Books & Tea', terms: C.TERMS }, owner()), { set: { shop: 'Tidewater Books & Tea' }, del: [] });
  assert.deepStrictEqual(C.actBook(BOOK, { t: 'details', shop: BOOK.shop }, owner()), { set: {}, del: [] });
  assert.deepStrictEqual(C.actBook(BOOK, { t: 'details', shop: BOOK.shop, terms: '', tz: 'Europe/London' }, owner()), { set: { terms: '', tz: 'Europe/London' }, del: [] });
  throwsWith(() => C.actBook(BOOK, { t: 'details', shop: '' }, owner()), 400);
  assert.deepStrictEqual(C.actBook(BOOK, { t: 'relink' }, owner({ keys: ['n'.repeat(22)] })), { set: { share: 'n'.repeat(22) }, del: [] });
  assert.throws(() => C.actBook(BOOK, { t: 'relink' }, owner({ keys: ['short'] })), (e) => e.status === 500);
  for (const t of ['details', 'relink']) for (const role of ['till', 'holder', undefined]) throwsWith(() => C.actBook(BOOK, { t, shop: 'X' }, { role, keys: ['n'.repeat(22)] }), 403);
  throwsWith(() => C.actBook(BOOK, { t: 'sell' }, owner()), 400);
  const p = C.patch(BOOK, { set: { shop: 'X', 'host.owner': 'tag' }, del: ['host.keyHash'] });
  assert.deepStrictEqual([p.shop, p.host, BOOK.shop, BOOK.host.keyHash], ['X', { name: 'Nora', owner: 'tag' }, 'Tidewater Books', 'h']);
  assert.strictEqual(C.LIMITS.keepDays, 1100);
  assert.ok(!C.expired({ updatedAt: new Date(NOW - 1099 * DAY).toISOString() }, NOW) && C.expired({ updatedAt: new Date(NOW - 1101 * DAY).toISOString() }, NOW) && C.expired({}, NOW) && C.expired(null, NOW));
});

test('no clock and no dice in the rules: "now", every code and every link key are handed in', () => {
  const src = read('public/chit-core.js').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  assert.ok(!/Date\.now|Math\.random|new Date\(\)|crypto|localStorage|fetch\(|document\.|window\./.test(src));
  const demo = read('public/demo.js').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.ok(!/Date\.now|Math\.random|new Date\(\)/.test(demo));
  assert.deepStrictEqual(D.build(), D.build(), 'the example is the same every time');
});

test('the made-up shop: built by the same rules, every text clean; ten cards sold for $405, $66.24 spent, one cancelled, $288.76 owed across eight cards - and today’s till line is the one on the lab card', () => {
  const d = D.build(), s = C.summary(d.cards, D.TZ);
  assert.deepStrictEqual([s.n, s.live, s.spent, s.void, s.sold, s.redeemed, s.voided, s.owed], [10, 8, 1, 1, 40500, 6624, 5000, 28876]);
  assert.strictEqual(s.sold, s.redeemed + s.voided + s.owed);
  const today = C.dayKey(D.NOW, D.TZ);
  assert.strictEqual(today, '2026-12-06'); assert.strictEqual(C.dayWords(today), 'Sun Dec 6');
  assert.strictEqual(C.dayText(s.days[today]), '2 cards sold for $75 ($50 cash, $25 card). $9.99 paid with gift cards.');
  assert.strictEqual(s.oldest[0].code, 'Q4WN7RKD');
  assert.strictEqual(new Set(d.cards.map((c) => c.code)).size, 10);
  for (const c of d.cards) {
    assert.ok(C.isCode(c.code) && c.book === d.book.id);
    for (const k of ['to', 'from', 'msg']) if (c[k]) assert.strictEqual(C.refuse(c[k]), '', c[k]);
    assert.ok(c.at < D.NOW && c.moves.every((m) => m.at <= D.NOW && ['Nora', 'Eli'].includes(m.by)));
  }
  assert.deepStrictEqual(C.cleanBook(d.book), { shop: d.book.shop, terms: d.book.terms, tz: d.book.tz });
  // Eli's last take was 85 minutes before "now": the till can no longer undo it, Nora can.
  const r6 = d.cards.find((c) => c.code === 'R6ZKC2GW');
  assert.ok(!C.canUndo(r6, 'till', D.NOW) && C.canUndo(r6, 'owner', D.NOW));
  assert.ok(read('public/demo.js').includes('$288.76 still owed across eight cards'));
});

test('what the phone keeps: its books, the tills and the cards opened from links, the last name used - cleaned on the way in and out, and never a balance; storage that throws falls back to memory', () => {
  const mem = {};
  const ls = { getItem: (k) => (k in mem ? mem[k] : null), setItem: (k, v) => { mem[k] = String(v); }, removeItem: (k) => { delete mem[k]; } };
  const st = S.create(ls);
  assert.ok(st.persistent());
  const id = 'A'.repeat(16), k = 'k'.repeat(22);
  st.putList([{ id, title: '<b>Shop</b>' }, { id, title: 'again' }, { id: 'bad' }, null]);
  assert.deepStrictEqual(st.getList(), [{ id, title: 'Shop' }]);
  st.putJoin([{ id, k, title: 'T' }, { id: 'B'.repeat(16), k: 'short' }]);
  assert.deepStrictEqual(st.getJoin(), [{ id, k, title: 'T' }]);
  st.putCards([{ id, code: 'K7QFM2XD', title: 'T', bal: 5000 }, { id, code: 'K7QFM2XD' }, { id, code: 'k7qfm2xd' }, { id, code: 'M8VDJ4PY', title: '' }]);
  assert.deepStrictEqual(st.getCards(), [{ id, code: 'K7QFM2XD', title: 'T' }, { id, code: 'M8VDJ4PY', title: '' }], 'no balance is kept on the phone');
  st.putPrefs({ name: ' eli9 ', cur: id, tab: 'owed', junk: 1 });
  assert.deepStrictEqual(st.getPrefs(), { name: 'eli', cur: id, tab: 'owed' });
  mem[S.KEYS.prefs] = '{not json'; assert.deepStrictEqual(st.getPrefs(), { name: '', cur: '', tab: '' });
  mem[S.KEYS.list] = JSON.stringify(Array.from({ length: 60 }, (_, i) => ({ id: String(i).padStart(16, 'x'), title: 't' }))); assert.strictEqual(st.getList().length, S.MAX);
  assert.deepStrictEqual(Object.values(S.KEYS).sort(), ['chit-cards-v1', 'chit-join-v1', 'chit-list-v1', 'chit-prefs-v1']);
  assert.deepStrictEqual(S.TABS, ['till', 'cards', 'owed', 'more']);
  const broken = S.create({ getItem() { throw new Error('no'); }, setItem() { throw new Error('no'); }, removeItem() { throw new Error('no'); } });
  assert.ok(!broken.persistent()); broken.putPrefs({ name: 'Eli' }); assert.strictEqual(broken.getPrefs().name, 'Eli');
  assert.ok(!/bal|amt|moves/.test(read('public/chit-store.js').replace(/\/\*[\s\S]*?\*\//, '')));
});

test('every text colour holds 4.5:1 on its surface in both themes; the lab card’s two colours hold white text, stand 14+ in CIE Lab from every earlier card (20+ from the cards that demand it) and its emoji is on no other card - drop #82 on 2026-12-06; 44px targets; motion only when asked for; no gradients', () => {
  const css = read('public/app.css');
  const tokens = (block) => Object.fromEntries([...block.matchAll(/--([a-z0-9-]+):\s*(#[0-9a-f]{6})/gi)].map((m) => [m[1], m[2].toLowerCase()]));
  const light = tokens(css.slice(css.indexOf(':root {'), css.indexOf('@media (prefers-color-scheme: dark)')));
  const darkBlock = css.slice(css.indexOf(':root[data-theme="dark"]'));
  const dark = tokens(darkBlock.slice(0, darkBlock.indexOf('}')));
  assert.deepStrictEqual(tokens(css.slice(css.indexOf('@media (prefers-color-scheme: dark)'), css.indexOf(':root[data-theme="dark"]'))), dark, 'both dark blocks agree');
  assert.deepStrictEqual([light.bg, dark.bg, light.accent, dark.accent], ['#ffffff', '#000000', '#700014', '#ffb0bc']);
  for (const [name, t] of [['light', light], ['dark', dark]]) {
    const ok = (fg, bg, min) => assert.ok(ratio(t[fg], t[bg]) >= (min || 4.5), `${name} ${fg} on ${bg}: ${ratio(t[fg], t[bg]).toFixed(2)}`);
    for (const fg of ['text', 'muted', 'link']) for (const bg of ['bg', 'card2', 'sheet']) ok(fg, bg);
    ok('accent-ink', 'accent'); ok('link', 'accent-bg'); ok('text', 'accent-bg'); ok('accent', 'accent-bg'); ok('bg', 'text'); ok('accent', 'bg'); ok('accent', 'sheet');
    for (const k of ['good', 'warn', 'bad']) { ok(k, `${k}-bg`); ok(k, 'bg'); ok(k, 'sheet'); }
    ok('line2', 'bg', 1.3); ok('brand', 'bg', 3);
  }
  const LAB = require('../../../lab');
  const lab = LAB.get('chit');
  assert.ok(lab, 'Chit is in lab.js');
  assert.deepStrictEqual([lab.dropped, lab.status, LAB.APPS.indexOf(lab) + 1], ['2026-12-06', 'testing', 82]);
  assert.deepStrictEqual([lab.color, lab.color2, light.brand, light.accent], ['#700014', '#1c3400', '#700014', '#700014']);
  assert.ok(ratio('#ffffff', lab.color) >= 4.5 && ratio('#ffffff', lab.color2) >= 4.5, 'the lab card colours hold white text');
  // 14+ from every card that existed when Chit dropped, and 20+ from each
  // card whose own test demands 20 of every other card. A later card
  // answers for its own distance.
  const STRICT = ['snug', 'ladle', 'spotted', 'reset', 'trek', 'stars', 'punch', 'arrivals', 'baste', 'doorbuster'];
  const mineAt = LAB.APPS.indexOf(lab);
  LAB.APPS.forEach((a, i) => {
    if (a.slug === 'chit') return;
    assert.notStrictEqual(a.emoji.replace(/️/g, ''), lab.emoji.replace(/️/g, ''), `${a.slug} has the same emoji`);
    if (i > mineAt) return;
    const min = STRICT.includes(a.slug) ? 20 : 14;
    for (const c of [a.color, a.color2]) for (const own of [lab.color, lab.color2]) assert.ok(labDist(own, c) >= min, `${own} is ${labDist(own, c).toFixed(1)} from ${a.slug}'s ${c}`);
  });
  // What the comment in lab.js says was measured.
  assert.strictEqual(labDist(lab.color, LAB.get('aisle').color2).toFixed(1), '15.3');
  assert.strictEqual(labDist(lab.color2, LAB.get('tally').color).toFixed(1), '15.6');
  assert.deepStrictEqual([ratio('#ffffff', lab.color).toFixed(2), ratio('#ffffff', lab.color2).toFixed(2)], ['12.36', '13.63']);
  assert.strictEqual(lab.features.length, 4);
  const d = D.build();
  assert.ok(lab.blurb.includes(C.dayText(C.summary(d.cards, D.TZ).days['2026-12-06'])), 'the card quotes the example’s own till line');
  assert.ok(lab.blurb.includes(C.showCode(d.cards[1].code)) && lab.blurb.includes(`${C.usd(C.LIMITS.min)} to ${C.usd(C.LIMITS.max)}`));
  assert.ok(read('public/icon.svg').includes(lab.color) && read('public/manifest.webmanifest').includes(lab.color));
  // Targets.
  assert.match(css, /\.btn \{[^}]*min-height: 48px/); assert.match(css, /\.btn\.small \{[^}]*min-height: 44px/);
  assert.match(css, /\.tabbar button \{[^}]*min-height: 48px/); assert.match(css, /\.input \{[^}]*min-height: 48px/);
  assert.match(css, /\.link-btn \{[^}]*min-height: 44px/); assert.match(css, /\.item \{[^}]*min-height: 56px/);
  assert.match(css, /\.seg button \{[^}]*min-height: 44px/); assert.match(css, /\.gbtn \{[^}]*min-height: 44px/);
  assert.match(css, /\.act \{[^}]*min-height: 124px/);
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
  // Nothing left over from the scaffold this was built on.
  for (const f of ['public/app.css', 'public/app.js', 'public/index.html', 'public/chit-core.js', 'public/chit-store.js', 'public/demo.js', 'public/sw.js', 'public/manifest.webmanifest', 'server.js', 'lib/books.js', 'lib/store.js', 'package.json']) assert.ok(!/envelope|household|thank-you|\btips?\b|other half|trim to fit|customs/i.test(read(f)), `${f} still talks about a tip list`);
});

test('the page’s promises: no inline script, handler or style attribute anywhere; every script and style is this app’s own; the verify banner is wired; the worker keeps every file the page loads and never the API; a key or a code goes in a header and comes out of the address bar; nothing asks for location, camera or notifications', () => {
  const html = read('public/index.html');
  assert.ok(!/<script(?![^>]*\bsrc=)/i.test(html), 'an inline script');
  assert.ok(!/\son[a-z]+\s*=/i.test(html) && !/\sstyle\s*=/i.test(html) && !/<style/i.test(html));
  const srcs = [...html.matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]);
  assert.deepStrictEqual(srcs, ['chit-core.js', 'demo.js', 'chit-store.js', 'qr.js', 'passkey-client.js', 'verify-banner.js', 'app.js']);
  assert.ok(html.includes('<script src="verify-banner.js" data-mount="api/auth" defer></script>'));
  for (const m of html.matchAll(/(?:href|src)="([^"]+)"/g)) assert.ok(!/^(https?:)?\/\//.test(m[1]) && !m[1].startsWith('/'), `${m[1]} is not relative`);
  const js = read('public/app.js');
  assert.ok(!/style\s*=|\.style\.|setAttribute\('style|\son[a-z]+=|innerHTML\s*=\s*[^;]*<script/i.test(js), 'the page writes a style or a handler');
  assert.ok(!/geolocation|getUserMedia|Notification|navigator\.contacts|eval\(|new Function|BarcodeDetector/.test(js));
  assert.match(js, /navigator\.serviceWorker\.register\('sw\.js', \{ scope: '\.\/' \}\)/);
  assert.match(js, /var BASE = new URL\('\.', document\.baseURI\)\.pathname;/);
  assert.ok(!/fetch\(['"]\//.test(js), 'a URL that is not relative to BASE');
  assert.ok(js.includes("{ 'X-Chit-Link': link.k }") && js.includes("{ 'X-Chit-Card': h.code }"));
  assert.ok(js.includes("history.replaceState(null, '', BASE + '#till');") && js.includes("history.replaceState(null, '', BASE + '#card');"));
  assert.ok(!/api\/[tc]\/[^'"]*\+[^;]*\.(k|code)\b/.test(js), 'a key or a code is never put in a URL');
  const sw = read('public/sw.js');
  const shell = JSON.parse(/var SHELL = (\[[^\]]+\]);/.exec(sw)[1].replace(/'/g, '"'));
  for (const f of [...srcs, 'app.css', 'icon.svg', 'manifest.webmanifest']) assert.ok(shell.includes(f), `${f} is not kept for offline`);
  for (const f of shell.slice(1)) assert.ok(fs.existsSync(path.join(ROOT, 'public', f)), `${f} does not exist`);
  assert.ok(sw.includes("rel.indexOf('api/') === 0") && sw.includes("k.indexOf('chit-') === 0"));
  const man = JSON.parse(read('public/manifest.webmanifest'));
  assert.deepStrictEqual([man.start_url, man.scope, man.name], ['./', './', 'Chit']);
  // Every tab in the markup is one the store knows: four in the header, four in the pill.
  const tabs = [...html.matchAll(/data-act="tab" data-tab="([a-z]+)"/g)].map((m) => m[1]);
  assert.deepStrictEqual(tabs, [...S.TABS, ...S.TABS]);
  // Every data-act the page writes has a branch in the one click listener.
  const acts = new Set([...(html + js).matchAll(/data-act="([a-z]+)"/g)].map((m) => m[1]));
  assert.ok(acts.size >= 30, String(acts.size));
  for (const a of acts) assert.ok(js.includes(`a === '${a}'`), `nothing handles data-act="${a}"`);
  // Every movement the page sends is one the door knows.
  const core = read('public/chit-core.js');
  const sent = new Set([...js.matchAll(/\{ t: '([a-z]+)'/g)].map((m) => m[1]));
  assert.deepStrictEqual([...sent].sort(), ['details', 'edit', 'relink', 'restore', 'undo', 'use', 'void']);
  for (const t of sent) assert.ok(core.includes(`case '${t}':`), `no rule for ${t}`);
  // Every class the page writes for this app exists in the stylesheet.
  const css = read('public/app.css');
  for (const c of ['sum', 'eq', 'acts', 'act', 'main', 'codeform', 'code', 'money', 'picks', 'gbtn', 'gc', 'shop', 'bal', 'of', 'tofrom', 'msg', 'foot', 'codek', 'terms', 'off', 'amt', 'codet', 'daynav', 'daysay', 'took', 'ok', 'left', 'search', 'caution', 'qrbox', 'figs', 'ribbon', 'steps', 'quietline', 'two', 'seg', 'row', 'print-only']) assert.ok(new RegExp(`\\.${c}[ .{:,\\[]`).test(css), `.${c} has no style`);
  // A take carries an id for the tap; the owner's tabs are hidden from a till.
  assert.ok(js.includes("{ t: 'use', c: C.plain(c), n: C.newId(dice, 10, '') }"));
  assert.ok(js.includes("el.hidden = Boolean(tabs && !isOwner() && (el.dataset.tab === 'cards' || el.dataset.tab === 'owed'));"));
  // Printing one card shows only the card.
  assert.ok(css.includes('body.pc > :not(#print) { display: none !important; }') && html.includes('<div class="print-only" id="print"></div>'));
  assert.strictEqual(typeof QR.svg, 'function');
});

test('the copy and the switches: no model is called and none is claimed; the page says it takes no payment, what it keeps, that cards never expire, that it is not advice and that nothing is saved up offline; CHIT_MEMORY is refused on Cloud Run', () => {
  const server = read('server.js');
  assert.ok(!/anthropic|messages\.create|LAB_AI_GUARD|requireBudget|stripe/i.test(server.replace(/\/\/.*$/gm, '')), 'Chit calls no model and takes no payment');
  const pkg = JSON.parse(read('package.json'));
  assert.deepStrictEqual(Object.keys(pkg.dependencies).sort(), ['@google-cloud/firestore', '@simplewebauthn/server', 'express']);
  assert.match(pkg.scripts.test, /REQUIRE_VERIFIED_FOR_FREE_AI=0/);
  assert.strictEqual(pkg.name, 'chit');
  const js = read('public/app.js');
  assert.ok(!/\bAI\b|Claude|smart|magic|guarantee|legally|compliant|secure payment/i.test(js.replace(/\/\*[\s\S]*?\*\//, '')), 'the page claims no AI and makes no legal promise');
  for (const line of ['it does not take the payment', 'never asks for a customer’s email, phone number or address, and never sees a payment card', 'nothing is saved up for later, so a card is never spent twice', 'Nothing is sent to anyone - you send the link yourself.', 'It cannot list your cards, cancel one, or see what you owe.', 'whoever has the link or the code can spend the card', 'A book nobody touches for three years is deleted', 'esc(C.NO_EXPIRY)', 'esc(C.NOT_ADVICE)']) assert.ok(js.includes(line), `the page does not say: ${line}`);
  assert.ok((js.match(/esc\(C\.NO_EXPIRY\)/g) || []).length >= 3, 'no-expiry is said on the home page, when starting, in More and on a card');
  assert.ok(/never expire/.test(C.NO_EXPIRY) && /at least five years/.test(C.NO_EXPIRY) && /not legal or accounting advice/.test(C.NOT_ADVICE));
  assert.ok(/Not redeemable for cash except where the law requires/.test(C.TERMS));
  assert.ok(!/name="(address|email|phone)"/.test(js.replace(/name="email" type="email"/, '')), 'only the account sheet has an email field');
  const r = spawnSync(process.execPath, ['-e', "require('./lib/store')"], { cwd: ROOT, env: { ...process.env, CHIT_MEMORY: '1', K_SERVICE: 'challenge' }, encoding: 'utf8' });
  assert.notStrictEqual(r.status, 0); assert.match(r.stderr, /refused on Cloud Run/);
  const md = read('CLAUDE.md');
  for (const word of ['business', 'No model', 'chit_k', 'books/<id>', 'cards/<book id>_<code>', 'X-Chit-Link', 'X-Chit-Card', 'Not built', 'sold = spent + cancelled + still owed', 'Tally', 'Stroll', 'never expire']) assert.ok(md.includes(word), `CLAUDE.md does not mention ${word}`);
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
const NEW = (over) => ({ name: 'Nora', shop: 'Tidewater Books', tz: TZ, ...(over || {}) });
async function start(over, host) {
  host = host || client();
  const r = await host('POST', '/api/books', NEW(over));
  assert.strictEqual(r.status, 200, r.text);
  const pl = { host, id: r.data.id, b: r.data.b };
  pl.sell = async (sale) => { const s = await host('POST', `/api/b/${pl.id}/sell`, { sale: { pay: 'cash', ...sale } }); assert.strictEqual(s.status, 200, s.text); return s.data.card; };
  pl.find = (code) => host('POST', `/api/b/${pl.id}/find`, { code });
  pl.card = (code, action) => host('POST', `/api/b/${pl.id}/card`, { code, action });
  pl.view = async () => (await host('GET', `/api/b/${pl.id}`)).data;
  return pl;
}
const GONE = 'This book isn’t here any more. It may have been deleted, or the link was replaced.';
const NO_CARD_LINK = 'This link doesn’t open a gift card. Check it with the shop that sold it.';
/** A phone that opened the till's link. */
function tillOf(pl, name, share) {
  const c = client(), h = { 'X-Chit-Link': share || pl.b.share }, by = name === undefined ? 'Eli' : name;
  return {
    c,
    get: (q) => c('GET', `/api/t/${pl.id}${q || ''}`, undefined, h),
    sell: (sale, who) => c('POST', `/api/t/${pl.id}/sell`, { sale: { pay: 'cash', ...sale }, by: who === undefined ? by : who }, h),
    find: (code) => c('POST', `/api/t/${pl.id}/find`, { code, by }, h),
    card: (code, action, who) => c('POST', `/api/t/${pl.id}/card`, { code, action, by: who === undefined ? by : who }, h),
  };
}
const holder = (pl, code, c) => (c || client())('GET', `/api/c/${pl.id}`, undefined, code === undefined ? {} : { 'X-Chit-Card': code });

test('signed out: the page, its headers and the health check answer; nothing needs an account; an unknown API path is a 404 in JSON', async () => {
  const c = client();
  const page = await c('GET', '/');
  assert.strictEqual(page.status, 200); assert.ok(page.text.includes('<title>Chit'));
  assert.match(page.headers.get('content-security-policy'), /script-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors/);
  assert.strictEqual(page.headers.get('x-content-type-options'), 'nosniff'); assert.strictEqual(page.headers.get('referrer-policy'), 'no-referrer');
  for (const f of ['app.js', 'app.css', 'chit-core.js', 'demo.js', 'chit-store.js', 'qr.js', 'icon.svg', 'manifest.webmanifest', 'verify-banner.js', 'passkey-client.js']) assert.strictEqual((await c('GET', `/${f}`)).status, 200, f);
  const sw = await c('GET', '/sw.js'); assert.strictEqual(sw.headers.get('cache-control'), 'no-cache');
  assert.deepStrictEqual((await c('GET', '/api/health')).data, { ok: true, store: 'memory' });
  assert.deepStrictEqual((await c('GET', '/api/me')).data, { signedIn: false });
  const nope = await c('GET', '/api/nope'); assert.strictEqual(nope.status, 404); assert.deepStrictEqual(nope.data, { error: 'Not found.' });
  assert.strictEqual((await c('GET', '/api/mine')).status, 401);
  assert.strictEqual((await c('GET', '/some/deep/link')).status, 200, 'any other path is the page');
  assert.deepStrictEqual(c.cookies, {}, 'looking sets no cookie');
});

test('writes come from this page: another site’s request is a 403, a form post a 415 - before anything is read', async () => {
  const c = client();
  for (const h of [{ 'Sec-Fetch-Site': 'cross-site' }, { 'Sec-Fetch-Site': 'same-site' }, { Origin: 'https://evil.example' }, { Origin: 'null' }]) {
    const r = await c('POST', '/api/books', NEW(), h);
    assert.strictEqual(r.status, 403, JSON.stringify(h)); assert.deepStrictEqual(r.data, { error: 'That came from another site.' });
  }
  const form = await c('POST', '/api/books', 'name=Nora&shop=X', { 'Content-Type': 'application/x-www-form-urlencoded' });
  assert.strictEqual(form.status, 415);
  const pl = await start();
  const card = await pl.sell({ amt: '50' });
  const cross = await pl.host('POST', `/api/b/${pl.id}/card`, { code: card.code, action: { t: 'use', c: '50' } }, { 'Sec-Fetch-Site': 'cross-site' });
  assert.strictEqual(cross.status, 403);
  assert.strictEqual((await pl.host('POST', `/api/b/${pl.id}/sell`, 'sale=1', { 'Content-Type': 'text/plain' })).status, 415);
  assert.strictEqual((await pl.host('DELETE', `/api/b/${pl.id}`, undefined, { Origin: 'https://evil.example' })).status, 403);
  assert.strictEqual((await pl.find(card.code)).data.card.bal, 5000, 'nothing moved');
  assert.strictEqual((await pl.host('POST', `/api/b/${pl.id}/find`, { code: card.code }, { 'Sec-Fetch-Site': 'same-origin', Origin: base.replace('/chit', '') })).status, 200);
});

test('starting a book: no account, a first name and the shop’s; the key is an HttpOnly cookie on this app’s path, given only once everything was accepted; a posted host, link, count or version is ignored', async () => {
  const c = client();
  for (const bad of [{ name: '' }, { name: '99' }, { shop: '' }, { shop: `shop${AT}example.com` }, { terms: 'see https://x.example' }]) {
    const r = await c('POST', '/api/books', NEW(bad));
    assert.strictEqual(r.status, 400, JSON.stringify(bad)); assert.deepStrictEqual(c.cookies, {}, 'no key for a book that was refused');
  }
  const r = await c('POST', '/api/books', NEW({ host: { name: 'Mallory', keyHash: 'x', owner: 'x' }, share: 'm'.repeat(22), v: 99, n: 999, id: 'M'.repeat(16), cards: [{ code: 'K7QFM2XD', bal: 1e9 }] }));
  assert.strictEqual(r.status, 200);
  assert.match(r.set.join(';'), /^chit_k=[A-Za-z0-9_-]{22}; Path=\/chit\/; Max-Age=34560000; SameSite=Lax; HttpOnly$/);
  const { b } = r.data;
  assert.deepStrictEqual([b.shop, b.terms, b.tz, b.role, b.host, b.n, b.t], ['Tidewater Books', C.TERMS, TZ, 'owner', { name: 'Nora' }, 0, '1']);
  assert.ok(C.isKey(b.share) && b.share !== 'm'.repeat(22) && C.isBookId(r.data.id) && r.data.id !== 'M'.repeat(16));
  assert.deepStrictEqual([r.data.cards, r.data.recent, r.data.sum.owed], [[], [], 0]);
  const again = await c('GET', `/api/b/${r.data.id}`);
  assert.strictEqual(again.status, 200); assert.strictEqual(again.headers.get('cache-control'), 'no-store'); assert.strictEqual(again.headers.get('x-robots-tag'), 'noindex, nofollow');
  assert.deepStrictEqual((await c('GET', `/api/b/${r.data.id}?since=1`)).data, { same: true, t: '1' });
  // A second book from the same phone keeps the same cookie, with its own hash.
  const two = await c('POST', '/api/books', NEW({ shop: 'Second Shop' }));
  assert.deepStrictEqual(two.set, []);
  const [d1, d2] = [await store.get('books', r.data.id), await store.get('books', two.data.id)];
  assert.notStrictEqual(d1.host.keyHash, d2.host.keyHash);
});

test('a whole day over HTTP: sell three cards, take $18.75 then too much (refused, with what to take here), take the rest, take it back; the owner’s page follows every movement - the list, what is owed, today’s till line, the latest', async () => {
  const pl = await start();
  const a = await pl.sell({ amt: '50', pay: 'card', to: 'Priya', from: 'Sam', msg: 'Happy birthday' });
  const b = await pl.sell({ amt: '25' });
  const c = await pl.sell({ amt: '12.50', pay: 'other' });
  assert.ok(C.isCode(a.code) && new Set([a.code, b.code, c.code]).size === 3);
  assert.deepStrictEqual([a.amt, a.bal, a.status, a.by, a.pay, a.to, a.from, a.msg], [5000, 5000, 'full', 'Nora', 'card', 'Priya', 'Sam', 'Happy birthday']);
  let r = await pl.card(a.code, { t: 'use', c: '18.75', n: 'tap0000001' });
  assert.deepStrictEqual([r.status, r.data.card.bal, r.data.same], [200, 3125, false]);
  r = await pl.card(a.code, { t: 'use', c: '40' });
  assert.deepStrictEqual([r.status, r.data.code, r.data.bal], [409, 'short', 3125]); assert.match(r.data.error, /take \$31\.25 here and the other \$8\.75 another way/);
  r = await pl.card(a.code.toLowerCase().replace(/(.{4})/, '$1-'), { t: 'use', c: '31.25' });
  assert.deepStrictEqual([r.status, r.data.card.bal, r.data.card.status], [200, 0, 'spent']);
  r = await pl.card(a.code, { t: 'undo' });
  assert.deepStrictEqual([r.status, r.data.card.bal, r.data.card.moves.map((m) => m.t)], [200, 3125, ['sell', 'use', 'use', 'undo']]);
  const v = await pl.view();
  assert.strictEqual(v.b.t, '7', 'the version moved with every sale and every movement that happened: 1 + 3 + 3');
  assert.strictEqual(v.b.n, 3);
  assert.deepStrictEqual(v.cards.map((x) => x.code), [c.code, b.code, a.code], 'newest first');
  assert.deepStrictEqual(v.cards[2], { code: a.code, amt: 5000, bal: 3125, to: 'Priya', from: 'Sam', at: a.at, status: 'part', last: v.cards[2].last });
  assert.ok(!JSON.stringify(v.cards).includes('moves'));
  assert.deepStrictEqual([v.sum.n, v.sum.live, v.sum.sold, v.sum.redeemed, v.sum.voided, v.sum.owed], [3, 3, 8750, 1875, 0, 6875]);
  const today = C.dayKey(Date.now(), TZ);
  assert.strictEqual(C.dayText(v.sum.days[today]), '3 cards sold for $87.50 ($25 cash, $50 card, $12.50 other). $18.75 paid with gift cards.');
  assert.deepStrictEqual(v.recent.slice(0, 2).map((m) => [m.t, m.code, m.c, m.by, m.to]), [['undo', a.code, 3125, 'Nora', 'Priya'], ['use', a.code, 3125, 'Nora', 'Priya']]);
  assert.deepStrictEqual((await pl.host('GET', `/api/b/${pl.id}?since=7`)).data, { same: true, t: '7' });
  // The spreadsheet's data: every card, whole.
  const ex = await pl.host('GET', `/api/b/${pl.id}/export`);
  assert.strictEqual(ex.status, 200); assert.strictEqual(ex.data.cards.length, 3);
  assert.ok(C.movesCsv(ex.data.cards, TZ).includes(`${C.showCode(a.code)},Taken back,31.25,31.25,Nora`));
});

test('the till’s link sells, finds by code and takes - under a first name it must give; it never lists the cards, sees what is owed, downloads the book, cancels, un-cancels or edits; no key, a wrong key and the owner’s cookie alone all get the same 404; a replaced link stops at once', async () => {
  const pl = await start();
  const t = tillOf(pl);
  const seen = await t.get();
  assert.deepStrictEqual(seen.data, { b: { id: pl.id, shop: 'Tidewater Books', terms: C.TERMS, tz: TZ, role: 'till', host: { name: 'Nora' }, t: '1' } });
  assert.ok(!/share|cards|sum|keyHash/.test(seen.text));
  let r = await t.sell({ amt: '50', to: 'Wren' }, '');
  assert.strictEqual(r.status, 400); assert.match(r.data.error, /first name/);
  r = await t.sell({ amt: '50', to: 'Wren' });
  assert.strictEqual(r.status, 200); const card = r.data.card;
  assert.deepStrictEqual([card.by, card.bal, card.to], ['Eli', 5000, 'Wren']);
  assert.strictEqual((await t.find(card.code)).data.card.bal, 5000);
  r = await t.card(card.code, { t: 'use', c: '9.99' }, 'Mo');
  assert.deepStrictEqual([r.status, r.data.card.bal, r.data.card.moves[1].by], [200, 4001, 'Mo']);
  assert.strictEqual((await t.card(card.code, { t: 'use', c: '1' }, '')).status, 400);
  assert.strictEqual((await t.card(card.code, { t: 'undo' })).data.card.bal, 5000, 'the till takes back its own last take');
  for (const action of [{ t: 'void', why: 'Lost' }, { t: 'restore' }, { t: 'edit', to: 'Mallory' }]) {
    r = await t.card(card.code, action);
    assert.strictEqual(r.status, 403, action.t); assert.match(r.data.error, /Only the owner can do that/);
  }
  // The owner's routes do not open with the till's key.
  for (const [m, p] of [['GET', `/api/b/${pl.id}`], ['GET', `/api/b/${pl.id}/export`], ['POST', `/api/b/${pl.id}/act`], ['POST', `/api/b/${pl.id}/find`], ['DELETE', `/api/b/${pl.id}`]]) {
    r = await t.c(m, p, m === 'POST' ? { code: card.code, action: { t: 'relink' } } : undefined, { 'X-Chit-Link': pl.b.share });
    assert.strictEqual(r.status, 404, p); assert.strictEqual(r.data.error, GONE);
  }
  // No key, a wrong key, and the owner's cookie with no key.
  for (const c of [client()]) {
    assert.strictEqual((await c('GET', `/api/t/${pl.id}`)).data.error, GONE);
    assert.strictEqual((await c('GET', `/api/t/${pl.id}`, undefined, { 'X-Chit-Link': 'w'.repeat(22) })).data.error, GONE);
    assert.strictEqual((await c('POST', `/api/t/${pl.id}/sell`, { sale: { amt: '10', pay: 'cash' }, by: 'Eve' }, { 'X-Chit-Link': 'w'.repeat(22) })).status, 404);
    assert.strictEqual((await c('POST', `/api/t/${pl.id}/card`, { code: card.code, action: { t: 'use', c: '1' }, by: 'Eve' })).status, 404);
  }
  assert.strictEqual((await pl.host('GET', `/api/t/${pl.id}`)).status, 404, 'the owner’s cookie is not a till key');
  // Replace the link: the old one stops for reading, selling and taking.
  r = await pl.host('POST', `/api/b/${pl.id}/act`, { action: { t: 'relink' } });
  assert.strictEqual(r.status, 200); assert.ok(C.isKey(r.data.b.share) && r.data.b.share !== pl.b.share);
  assert.strictEqual((await t.get()).status, 404); assert.strictEqual((await t.sell({ amt: '10' })).status, 404); assert.strictEqual((await t.card(card.code, { t: 'use', c: '1' })).status, 404); assert.strictEqual((await t.find(card.code)).status, 404);
  const t2 = tillOf(pl, 'Eli', r.data.b.share);
  assert.strictEqual((await t2.card(card.code, { t: 'use', c: '1' })).data.card.bal, 4900);
  assert.strictEqual((await pl.view()).sum.owed, 4900);
});

test('the owner’s own changes: the details, cancelling with a reason, un-cancelling, names and a message; a card of another book is not found in this one', async () => {
  const pl = await start();
  let r = await pl.host('POST', `/api/b/${pl.id}/act`, { action: { t: 'details', shop: 'Tidewater Books & Tea', terms: '' } });
  assert.deepStrictEqual([r.status, r.data.b.shop, r.data.b.terms, r.data.b.t], [200, 'Tidewater Books & Tea', '', '2']);
  r = await pl.host('POST', `/api/b/${pl.id}/act`, { action: { t: 'details', shop: 'Tidewater Books & Tea', terms: '' } });
  assert.strictEqual(r.data.b.t, '2', 'nothing changed, nothing written');
  assert.strictEqual((await pl.host('POST', `/api/b/${pl.id}/act`, { action: { t: 'details', shop: '' } })).status, 400);
  assert.strictEqual((await pl.host('POST', `/api/b/${pl.id}/act`, { action: { t: 'nope' } })).status, 400);
  const card = await pl.sell({ amt: '50' });
  await pl.card(card.code, { t: 'use', c: '20' });
  r = await pl.card(card.code, { t: 'void', why: 'Refunded in cash' });
  assert.deepStrictEqual([r.status, r.data.card.status, r.data.card.bal, r.data.card.void.c, r.data.card.void.why, r.data.card.void.by], [200, 'void', 0, 3000, 'Refunded in cash', 'Nora']);
  let v = await pl.view();
  assert.deepStrictEqual([v.sum.sold, v.sum.redeemed, v.sum.voided, v.sum.owed, v.sum.void], [5000, 2000, 3000, 0, 1]);
  assert.strictEqual((await pl.card(card.code, { t: 'use', c: '1' })).status, 409);
  r = await pl.card(card.code, { t: 'restore' });
  assert.deepStrictEqual([r.data.card.status, r.data.card.bal], ['part', 3000]);
  r = await pl.card(card.code, { t: 'edit', to: 'Wren', from: '', msg: 'For the long winter evenings' });
  assert.deepStrictEqual([r.data.card.to, r.data.card.msg, r.data.same], ['Wren', 'For the long winter evenings', false]);
  r = await pl.card(card.code, { t: 'edit', to: 'Wren', from: '', msg: 'For the long winter evenings' });
  assert.strictEqual(r.data.same, true);
  assert.strictEqual((await pl.card(card.code, { t: 'edit', to: `w${AT}example.com` })).status, 400);
  // Another shop's book knows nothing of this code.
  const other = await start({ shop: 'Other Shop' });
  r = await other.find(card.code);
  assert.strictEqual(r.status, 404); assert.strictEqual(r.data.code, 'nocard'); assert.match(r.data.error, /No card with that code in this book/);
  assert.strictEqual((await other.card(card.code, { t: 'use', c: '1' })).status, 404);
  assert.strictEqual((await pl.find('nope')).status, 400); assert.match((await pl.find('K7QF-M2X0')).data.error, /There is no O, I, 0 or 1 in one/);
});

test('a card’s own link: whoever holds it sees the shop, what is left and what happened - never a name from the till, how it was paid for or why it was cancelled; it cannot write; a wrong code, no code, a wrong book and a deleted book all get the same sentence', async () => {
  const pl = await start();
  const t = tillOf(pl);
  const card = (await t.sell({ amt: '50', pay: 'card', to: 'Priya', from: 'Sam', msg: 'Enjoy' })).data.card;
  await t.card(card.code, { t: 'use', c: '12.50' });
  let r = await holder(pl, card.code);
  assert.strictEqual(r.status, 200); assert.strictEqual(r.headers.get('cache-control'), 'no-store'); assert.strictEqual(r.headers.get('x-robots-tag'), 'noindex, nofollow');
  assert.deepStrictEqual(Object.keys(r.data).sort(), ['card', 'shop', 'terms', 'tz']);
  assert.deepStrictEqual([r.data.shop, r.data.terms, r.data.card.bal, r.data.card.amt, r.data.card.to, r.data.card.from, r.data.card.msg, r.data.card.status], ['Tidewater Books', C.TERMS, 3750, 5000, 'Priya', 'Sam', 'Enjoy', 'part']);
  assert.deepStrictEqual(r.data.card.moves.map((m) => Object.keys(m).sort().join()), ['at,c,t', 'at,c,t']);
  assert.ok(!/Eli|Nora|"pay"|"by"|share|keyHash/.test(r.text));
  assert.strictEqual((await holder(pl, C.showCode(card.code).toLowerCase())).status, 200, 'typed with a dash and in lower case');
  await pl.card(card.code, { t: 'void', why: 'Reported stolen by the buyer' });
  r = await holder(pl, card.code);
  assert.deepStrictEqual([r.data.card.status, r.data.card.bal], ['void', 0]); assert.ok(!/stolen|void":\{/.test(r.text));
  // No way to write with a code alone.
  const c = client();
  for (const p of [`/api/c/${pl.id}`, `/api/c/${pl.id}/card`, `/api/c/${pl.id}/use`]) assert.strictEqual((await c('POST', p, { code: card.code, action: { t: 'restore' } }, { 'X-Chit-Card': card.code })).status, 404);
  assert.strictEqual((await c('POST', `/api/b/${pl.id}/card`, { code: card.code, action: { t: 'restore' } }, { 'X-Chit-Card': card.code })).status, 404);
  // Every refusal is one sentence.
  const other = await start({ shop: 'Other Shop' });
  for (const res of [await holder(pl, 'ZZZZZZZZ'), await holder(pl, undefined), await holder(pl, 'nope'), await holder(other, card.code), await holder({ id: 'N'.repeat(16) }, card.code), await holder({ id: 'bad id' }, card.code)]) {
    assert.strictEqual(res.status, 404); assert.deepStrictEqual(res.data, { error: NO_CARD_LINK, code: 'gone' });
  }
  await pl.host('DELETE', `/api/b/${pl.id}`);
  assert.deepStrictEqual((await holder(pl, card.code)).data, { error: NO_CARD_LINK, code: 'gone' });
});

test('many tills at once: twenty phones each taking $5 from a $50 card - exactly ten are served, the card ends on $0 and is never overdrawn; the same tap sent twenty times takes once; twenty sales at once make twenty cards with twenty codes', async () => {
  const pl = await start();
  const card = await pl.sell({ amt: '50' });
  const tills = Array.from({ length: 20 }, (_, i) => tillOf(pl, `Till${String.fromCharCode(65 + i)}`));
  const res = await Promise.all(tills.map((t) => t.card(card.code, { t: 'use', c: '5' })));
  assert.strictEqual(res.filter((r) => r.status === 200).length, 10);
  const short = res.filter((r) => r.status === 409);
  assert.strictEqual(short.length, 10); assert.ok(short.every((r) => r.data.code === 'short' && r.data.bal === 0));
  const after = (await pl.find(card.code)).data.card;
  assert.deepStrictEqual([after.bal, after.status, after.moves.length], [0, 'spent', 11]);
  assert.strictEqual(new Set(after.moves.slice(1).map((m) => m.by)).size, 10, 'ten different tills, each recorded');
  // Without the transaction, the same race overspends: this is what the queue prevents.
  const raw = await pl.sell({ amt: '50' });
  const docId = C.cardDocId(pl.id, raw.code);
  await Promise.all(Array.from({ length: 5 }, () => store._unsafeUpdate('cards', docId, (cur) => { const { id: _i, ...c } = cur; return C.actCard(c, { t: 'use', c: '50' }, till()); })));
  assert.strictEqual((await store.get('cards', docId)).moves.length, 2, 'five phones each believe they took the whole $50');
  // One tap, sent twenty times.
  const c2 = await pl.sell({ amt: '50' });
  const same = await Promise.all(tills.map((t) => t.card(c2.code, { t: 'use', c: '5', n: 'tap1234567' })));
  assert.ok(same.every((r) => r.status === 200 && r.data.card.bal === 4500));
  assert.strictEqual(same.filter((r) => r.data.same === false).length, 1);
  // Twenty sales at once.
  const soldNow = await Promise.all(tills.map((t) => t.sell({ amt: '10' })));
  assert.ok(soldNow.every((r) => r.status === 200));
  assert.strictEqual(new Set(soldNow.map((r) => r.data.card.code)).size, 20);
  const v = await pl.view();
  assert.deepStrictEqual([v.b.n, v.cards.length, v.sum.sold, v.sum.redeemed, v.sum.owed], [23, 23, 35000, 10500, 24500]);
  assert.strictEqual(v.sum.sold, v.sum.redeemed + v.sum.voided + v.sum.owed);
});

test('only whoever started it runs it: a stranger - with no cookie, another book’s cookie or a made-up one - gets the same 404 for reading, selling, finding, changing, downloading and deleting', async () => {
  const pl = await start();
  const card = await pl.sell({ amt: '50' });
  const other = await start({ shop: 'Other Shop' });
  const fake = client(); fake.cookies.chit_k = 'f'.repeat(22);
  for (const c of [client(), other.host, fake]) {
    for (const [m, p, body] of [['GET', `/api/b/${pl.id}`], ['GET', `/api/b/${pl.id}/export`], ['POST', `/api/b/${pl.id}/sell`, { sale: { amt: '10', pay: 'cash' } }], ['POST', `/api/b/${pl.id}/find`, { code: card.code }], ['POST', `/api/b/${pl.id}/card`, { code: card.code, action: { t: 'use', c: '50' } }], ['POST', `/api/b/${pl.id}/act`, { action: { t: 'relink' } }], ['DELETE', `/api/b/${pl.id}`]]) {
      const r = await c(m, p, body);
      assert.strictEqual(r.status, 404, `${m} ${p}`); assert.deepStrictEqual(r.data, { error: GONE, code: 'gone' });
    }
  }
  assert.strictEqual((await pl.find(card.code)).data.card.bal, 5000);
  assert.strictEqual((await pl.view()).b.share, pl.b.share);
});

test('the same 404, word for word, for an id that never was, a malformed one and one that expired - and the read that finds an expired book deletes it and every card in it; the owner deletes one at once and its codes and links die with it', async () => {
  const c = client();
  for (const id of ['N'.repeat(16), 'short', '__proto__', 'constructor', `${'N'.repeat(16)}x`]) {
    const r = await c('GET', `/api/b/${id}`);
    assert.strictEqual(r.status, 404, id); assert.deepStrictEqual(r.data, { error: GONE, code: 'gone' });
  }
  const old = await start();
  const card = await old.sell({ amt: '50' });
  await old.sell({ amt: '25' });
  const keep = await start({ shop: 'Kept' });
  const kept = await keep.sell({ amt: '10' });
  const doc = await store.get('books', old.id);
  const { id: _id, ...body } = doc;
  await store.set('books', old.id, { ...body, updatedAt: new Date(Date.now() - 1101 * DAY).toISOString() });
  const r = await old.host('GET', `/api/b/${old.id}`);
  assert.deepStrictEqual([r.status, r.data], [404, { error: GONE, code: 'gone' }]);
  assert.strictEqual(await store.get('books', old.id), null);
  assert.strictEqual((await store.list('cards', { where: [['book', '==', old.id]] })).length, 0, 'its cards went with it');
  assert.strictEqual((await holder(old, card.code)).status, 404);
  assert.strictEqual((await keep.find(kept.code)).status, 200, 'another shop’s cards are untouched');
  // A movement keeps a book alive: its keep-by day moves with every card.
  const live = await start();
  const lc = await live.sell({ amt: '50' });
  const ld = await store.get('books', live.id); const { id: _l, ...lbody } = ld;
  await store.set('books', live.id, { ...lbody, updatedAt: new Date(Date.now() - 1000 * DAY).toISOString() });
  await live.card(lc.code, { t: 'use', c: '1' });
  assert.ok(Date.now() - Date.parse((await store.get('books', live.id)).updatedAt) < 60000);
  // Deleting.
  const t = tillOf(live);
  assert.deepStrictEqual((await live.host('DELETE', `/api/b/${live.id}`)).data, { ok: true });
  assert.strictEqual((await store.list('cards', { where: [['book', '==', live.id]] })).length, 0);
  assert.strictEqual((await t.get()).status, 404); assert.strictEqual((await live.host('GET', `/api/b/${live.id}`)).status, 404);
});

test('a book holds a thousand cards and then says so, selling nothing; one hour of one book sells 300', async () => {
  const pl = await start();
  await store.transactKeys('books', pl.id, () => ({ set: { n: C.LIMITS.cards }, del: [] }));
  const r = await pl.host('POST', `/api/b/${pl.id}/sell`, { sale: { amt: '10', pay: 'cash' } });
  assert.deepStrictEqual([r.status, r.data.code], [409, 'full']); assert.match(r.data.error, /holds 1000 cards.*Download the CSV and start a new book/);
  assert.strictEqual((await store.list('cards', { where: [['book', '==', pl.id]] })).length, 0);
  assert.deepStrictEqual([LIMITS.salesPerBook, LIMITS.writesPerBook, LIMITS.booksPerIp, LIMITS.missesPerIp, LIMITS.kept], [300, 600, 10, 30, 30]);
  // A sale refused for a plain reason reserves no place in the book.
  const p2 = await start();
  for (const sale of [{ amt: '0', pay: 'cash' }, { amt: '10' }, { amt: '10', pay: 'cash', to: `x${AT}example.com` }, null]) assert.strictEqual((await p2.host('POST', `/api/b/${p2.id}/sell`, { sale })).status, 400);
  assert.strictEqual((await p2.view()).b.n, 0);
});

test('the limiters: thirty different wrong codes from one address and even the right one waits - the same wrong code typed again is one slip; ten new books an hour from one address', async () => {
  const pl = await start();
  const card = await pl.sell({ amt: '50' });
  const guess = client('203.0.113.77');
  const h = { 'X-Chit-Card': 'ZZZZZZZZ' };
  for (let i = 0; i < 40; i++) assert.strictEqual((await guess('GET', `/api/c/${pl.id}`, undefined, h)).status, 404, 'the same wrong code is not thirty guesses');
  let rnd = 5;
  for (let i = 0; i < LIMITS.missesPerIp - 1; i++) assert.strictEqual((await guess('GET', `/api/c/${pl.id}`, undefined, { 'X-Chit-Card': C.newCode((n) => (rnd = (rnd * 31 + 7) % 9973) % n) })).status, 404);
  const blocked = await guess('GET', `/api/c/${pl.id}`, undefined, { 'X-Chit-Card': card.code });
  assert.strictEqual(blocked.status, 429); assert.match(blocked.data.error, /Too many wrong links or codes from here/);
  assert.strictEqual((await holder(pl, card.code)).status, 200, 'another address is not held up');
  // A till guessing codes is counted the same way.
  const t = tillOf(pl); let g = 3;
  for (let i = 0; i < LIMITS.missesPerIp; i++) assert.strictEqual((await t.find(C.newCode((n) => (g = (g * 17 + 3) % 7919) % n))).status, 404);
  assert.strictEqual((await t.find(card.code)).status, 429);
  assert.strictEqual((await t.card(card.code, { t: 'use', c: '50' })).status, 429);
  assert.strictEqual((await pl.find(card.code)).data.card.bal, 5000);
  const maker = client('203.0.113.78');
  for (let i = 0; i < LIMITS.booksPerIp; i++) assert.strictEqual((await maker('POST', '/api/books', NEW())).status, 200);
  const over = await maker('POST', '/api/books', NEW());
  assert.strictEqual(over.status, 429); assert.match(over.data.error, /10 books from here this hour/);
});

test('hostile input: markup and long text are cleaned or refused, never stored raw; a huge body is a 413 and broken JSON a 400, neither echoed; odd shapes are plain refusals, never a 500', async () => {
  const pl = await start();
  const marked = await pl.host('POST', `/api/b/${pl.id}/sell`, { sale: { amt: '50', pay: 'cash', to: 'Wren<img src=x onerror=alert(1)>' } });
  assert.deepStrictEqual([marked.status, marked.data.error], [400, 'To: No markup, please.']);
  const card = await pl.sell({ amt: '50', to: `Wren${RLO}${ZW}`, msg: 'x'.repeat(5000) });
  assert.strictEqual(card.to, 'Wren'); assert.strictEqual(Array.from(card.msg).length, C.LIMITS.msg);
  for (const body of [{ sale: 'x' }, { sale: [] }, { sale: { amt: {}, pay: 'cash' } }, { sale: { amt: '10', pay: ['cash'] } }, { sale: { amt: '1e2', pay: 'cash' } }, {}, []]) {
    const r = await pl.host('POST', `/api/b/${pl.id}/sell`, body); assert.strictEqual(r.status, 400, JSON.stringify(body));
  }
  for (const action of [null, 'use', [], { t: 'use' }, { t: 'use', c: {} }, { t: 'use', c: '1', n: { $ne: 1 } }, { t: '__proto__' }, { t: 'use', c: '-1' }, { t: 'use', c: 'Infinity' }]) {
    const r = await pl.card(card.code, action); assert.ok(r.status === 400 || r.status === 409, `${JSON.stringify(action)} -> ${r.status}`);
  }
  for (const code of [null, {}, [], 7, 'x'.repeat(4000), '../../books']) assert.strictEqual((await pl.find(code)).status, 400);
  assert.strictEqual((await pl.find(card.code)).data.card.bal, 5000);
  const big = await pl.host('POST', `/api/b/${pl.id}/sell`, JSON.stringify({ sale: { amt: '10', pay: 'cash', msg: 'y'.repeat(40000) } }));
  assert.strictEqual(big.status, 413); assert.ok(!big.text.includes('yyyy'));
  const broken = await pl.host('POST', `/api/b/${pl.id}/sell`, '{"sale": <script>');
  assert.strictEqual(broken.status, 400); assert.deepStrictEqual(broken.data, { error: 'That request could not be read.' });
  const dump = store._dump();
  assert.ok(!/<img|onerror|<script/.test(dump));
});

test('the account on a second phone: signed in, the owner keeps a book and opens it - whole - on another phone with no cookie; it is filed under HMACs, a stranger’s account opens nothing, and deleting it tidies the list', async () => {
  const pl = await start();
  const card = await pl.sell({ amt: '50' });
  assert.strictEqual((await pl.host('POST', `/api/b/${pl.id}/keep`, {})).status, 401);
  await register('nora', pl.host);
  assert.deepStrictEqual((await pl.host('GET', '/api/me')).data, { signedIn: true, email: mail('nora'), keep: true });
  assert.deepStrictEqual((await pl.host('POST', `/api/b/${pl.id}/keep`, {})).data, { ok: true });
  assert.deepStrictEqual((await pl.host('POST', `/api/b/${pl.id}/keep`, {})).data, { ok: true }, 'again changes nothing');
  const mine = (await pl.host('GET', '/api/mine')).data.list;
  assert.deepStrictEqual(mine.map((x) => [x.id, x.title]), [[pl.id, 'Tidewater Books']]);
  // The other phone: the account, no chit_k.
  const phone2 = client();
  const login = await phone2('POST', '/api/auth/login', { email: mail('nora'), password: 'a long enough password' });
  assert.strictEqual(login.status, 200); assert.ok(!phone2.cookies.chit_k);
  const v = await phone2('GET', `/api/b/${pl.id}`);
  assert.deepStrictEqual([v.status, v.data.b.role, v.data.cards.length, v.data.b.share], [200, 'owner', 1, pl.b.share]);
  assert.strictEqual((await phone2('POST', `/api/b/${pl.id}/card`, { code: card.code, action: { t: 'void', why: 'Lost' } })).status, 200);
  // Someone else's account.
  const eve = await register('eve');
  assert.strictEqual((await eve('GET', `/api/b/${pl.id}`)).status, 404); assert.strictEqual((await eve('POST', `/api/b/${pl.id}/keep`, {})).status, 404);
  assert.deepStrictEqual((await eve('GET', '/api/mine')).data, { list: [] });
  assert.strictEqual((await eve('DELETE', `/api/mine/${pl.id}`)).status, 200); assert.strictEqual((await eve('DELETE', '/api/mine/bad')).status, 400);
  assert.strictEqual((await pl.host('GET', '/api/mine')).data.list.length, 1);
  await phone2('DELETE', `/api/b/${pl.id}`);
  assert.deepStrictEqual((await pl.host('GET', '/api/mine')).data, { list: [] });
});

test('what the store holds: books, cards and the accounts’ lists of books - and in them no browser key, no account id, no email address; a card holds its code, its money, first names and its movements, nothing else; the accounts live in the shared identity store', async () => {
  const pl = await start();
  await register('owner2', pl.host);
  await pl.host('POST', `/api/b/${pl.id}/keep`, {});
  const t = tillOf(pl);
  const card = (await t.sell({ amt: '50', to: 'Priya', from: 'Sam', msg: 'Enjoy', pay: 'card' })).data.card;
  await t.card(card.code, { t: 'use', c: '5', n: 'tap7654321' });
  await pl.card(card.code, { t: 'void', why: 'Refunded' });
  const all = JSON.parse(store._dump());
  assert.deepStrictEqual(all.map((c) => c[0]).sort(), ['books', 'cards', 'mine']);
  const dump = store._dump();
  assert.ok(!dump.includes(pl.host.cookies.chit_k), 'a browser key is stored');
  assert.ok(!dump.includes(AT) && !dump.includes('example.com'));
  const doc = await store.get('books', pl.id);
  assert.deepStrictEqual(Object.keys(doc).sort(), ['createdAt', 'host', 'id', 'n', 'share', 'shop', 'terms', 'tz', 'updatedAt', 'v']);
  assert.deepStrictEqual(Object.keys(doc.host).sort(), ['keyHash', 'name', 'owner']);
  assert.strictEqual(doc.host.keyHash, G.tagOf(pl.host.cookies.chit_k, pl.id));
  assert.notStrictEqual(G.tagOf(pl.host.cookies.chit_k, 'AAAAbbbbCCCCdddd'), doc.host.keyHash, 'a different hash in every book');
  const stored = await store.get('cards', C.cardDocId(pl.id, card.code));
  assert.deepStrictEqual(Object.keys(stored).sort(), ['amt', 'at', 'bal', 'book', 'by', 'code', 'from', 'id', 'moves', 'msg', 'pay', 'to', 'void']);
  assert.deepStrictEqual(stored.moves.map((m) => Object.keys(m).sort().join()), ['at,by,c,t', 'at,by,c,n,t', 'at,by,c,t']);
  assert.deepStrictEqual([stored.book, stored.bal, stored.void.c], [pl.id, 0, 4500]);
  const mineDocs = all.find((c) => c[0] === 'mine')[1].map((x) => x[1]);
  assert.deepStrictEqual(Object.keys(mineDocs.find((x) => x.s && x.s[pl.id])).sort(), ['owner', 's', 'updatedAt']);
  assert.ok(identityStore);
});

/* ---------------- run ---------------- */

(async () => {
  const hostApp = express();
  hostApp.set('trust proxy', 1);
  hostApp.use('/chit', app);
  const server = http.createServer(hostApp).listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/chit`;
  let failed = 0;
  for (const t of tests) {
    try { await t.fn(); console.log(`  ok  ${t.name}`); } catch (err) { failed++; console.log(`  FAIL ${t.name}\n       ${err.stack.split('\n').slice(0, 8).join('\n       ')}`); }
  }
  server.close();
  console.log(`\n${tests.length - failed}/${tests.length} passed`);
  process.exit(failed ? 1 : 0);
})();
