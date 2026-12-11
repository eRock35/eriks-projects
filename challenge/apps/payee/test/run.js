// The rules first (text and tax numbers, money, ids and links, the dates,
// who gets a form, the pasted list, the door, what each side is shown,
// where things stand, the words and the CSV, the example, the storage
// module), then the look, the page's promises and the copy, then end to
// end against the memory store:
//   PAYEE_MEMORY=1 node test/run.js   (or `npm test`)
//
// The HTTP half drives the real Express app mounted under /payee, the way
// the lab mounts it, so the key cookie's path, the parser and the limiters
// run as deployed. The server's clock is stood on one afternoon
// (`clock.now`). Every name here is made up; tax and phone numbers are
// built from pieces so no file carries one.

const assert = require('assert');
const fs = require('fs');
const http = require('http');
const path = require('path');
const { spawnSync } = require('child_process');
const express = require('express');

if (process.env.PAYEE_MEMORY !== '1') {
  console.error('run with PAYEE_MEMORY=1');
  process.exit(1);
}

const { app, store, identityStore, clock, LIMITS } = require('../server');
const C = require('../public/payee-core');
const D = require('../public/demo');
const S = require('../public/payee-store');
const G = require('../lib/books');

const ROOT = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const tests = [];
const test = (name, fn) => tests.push({ name, fn });
const AT = String.fromCharCode(64);
const ch = (n) => String.fromCharCode(n);
const RLO = ch(0x202E), ZW = ch(0x200B), FW_AT = ch(0xFF20);
const PHONE = ['555', '201', '3344'].join(' ');
const SSN = ['123', '45', '6789'].join('-');
const EIN = ['12', '3456789'].join('-');
const NINE = ['1234', '56789'].join('');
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

/* A book built by hand for the rules: Ada's bakery, tax year 2026. */
const NOW = Date.parse('2026-12-11T15:00:00Z');
const TODAY = '2026-12-11';
const P = (n) => `p${String(n).padStart(16, '0')}`;
const K = (n) => `k${String(n).padStart(21, '0')}`;
const DANA = P(1), SAM = P(2), PIXEL = P(3), JUNO = P(4);
let seq = 0;
function ctx(over) { seq++; return { now: NOW + seq, role: 'host', me: '', ids: [P(100 + seq)], keys: [K(100 + seq)], ...(over || {}) }; }
const blank = (over) => ({ id: 'AAAAbbbbCCCCdddd', title: 'Maple Street Bakery', year: 2026, v: 1, share: 'S'.repeat(22), host: { name: 'Ada', keyHash: 'h' }, payees: {}, updatedAt: new Date(NOW).toISOString(), ...(over || {}) });
const act = (doc, a, over) => C.patch(doc, C.act(doc, a, ctx(over)));
const asPayee = (pid) => ({ role: 'payee', me: pid });
const reader = { role: 'reader', me: '' };
const add = (doc, pid, name, direct, over) => act(doc, { t: 'add', name, direct: direct * 100, ...(over || {}) }, { ids: [pid], keys: [K(Number(pid.slice(1)))] });
/** Dana (an individual, $4,200), Sam (not known, $3,100), Pixel & Ink (an S corporation, $6,400) and Juno (an individual, $1,650). */
function four() {
  let d = blank();
  d = add(d, DANA, 'Dana Ortiz', 4200, { ent: 'individual' });
  d = add(d, SAM, 'Sam Okafor', 3100);
  d = add(d, PIXEL, 'Pixel & Ink Design Inc', 6400, { ent: 'scorp' });
  d = add(d, JUNO, 'Juno Reyes', 1650, { ent: 'individual' });
  return d;
}
const V = (kind, ent, direct, card, year) => C.verdict({ kind, ent, direct: direct * 100, card: (card || 0) * 100 }, year || 2026);
const stateOf = (d, role, me) => C.state(C.view(d, role || 'host', me || ''), TODAY);
const rowOf = (d, pid) => stateOf(d).rows.find((r) => r.pid === pid);

test('text: cleaned to one line and a length; a tax number, an email address, a link, a phone number and markup are refused with a reason, never quietly changed; your own name is letters, a payee’s may be a business', () => {
  assert.strictEqual(C.line(`  a\n\tb ${ZW}${RLO} <b>c</b> `, 40), 'a b c');
  assert.strictEqual(C.line('x'.repeat(100), 10).length, 10);
  assert.strictEqual(C.esc('<a href="x">\'&'), '&lt;a href=&quot;x&quot;&gt;&#39;&amp;');
  for (const tin of [SSN, EIN, NINE, SSN.replace(/-/g, ' '), `TIN ${SSN}`, `ein:${EIN}`]) assert.strictEqual(C.refuse(tin), C.NO_TIN, tin);
  assert.match(C.NO_TIN, /never holds one/);
  assert.match(C.refuse(`dana${AT}example.com`), /No email/); assert.match(C.refuse(`dana${FW_AT}example.com`), /No email/);
  assert.match(C.refuse('see https://example.com'), /No links/); assert.match(C.refuse('www.example.com'), /No links/);
  assert.match(C.refuse(`call ${PHONE}`), /long numbers/); assert.match(C.refuse('<b>'), /No markup/);
  for (const ok of ['Suite 200', 'I have $3,400 - check the March invoice', 'Paid 12/04', 'Unit 4B, 2026']) assert.strictEqual(C.refuse(ok), '', ok);
  throwsWith(() => C.field(SSN, 40, 'The note'), 400, /^The note: That looks like a tax number/);
  assert.deepStrictEqual([C.cleanName(' ada9 '), C.cleanName('<i>Ada</i>'), C.cleanName(SSN), C.cleanName('123'), C.cleanName('x'.repeat(50)).length], ['ada', '', '', '', C.LIMITS.name]);
  assert.deepStrictEqual([C.payeeName('  Ortiz & Sons Plumbing, Inc. '), C.payeeName('Rosa’s Flour Supply'), C.payeeName('4 Corners Signs'), C.payeeName('!!!')], ['Ortiz & Sons Plumbing, Inc.', 'Rosa’s Flour Supply', '4 Corners Signs', '']);
  throwsWith(() => C.payeeName(`Dana ${SSN}`), 400, /tax number/);
  assert.strictEqual(C.payeeName('x'.repeat(200)).length, C.LIMITS.payee);
  assert.deepStrictEqual([C.payeeKey('Ortiz & Sons, Inc.'), C.payeeKey('ORTIZ AND SONS INC'), C.payeeKey('José Ruiz') === C.payeeKey('jose  ruiz')], ['ortizandsonsinc', 'ortizandsonsinc', true]);
  assert.deepStrictEqual([C.plural(1, 'form'), C.plural(2, 'form'), C.listOf(['a', 'b', 'c']), C.listOf(['a', 'b', 'c', 'd'], 3)], ['1 form', '2 forms', 'a, b and c', 'a, b and 2 more']);
});

test('money is whole cents: "$4,200.50", "4200" and a refund in brackets are read; anything else is not an amount; shown with commas and no stray cents', () => {
  assert.deepStrictEqual(['$4,200.50', '4200', '4,200', '0.5', '(150.00)', '-75', '$-75.10', ' 1 250 ', '12,34', '1.234', 'abc', '', '4200 USD'].map(C.parseMoney), [420050, 420000, 420000, 50, -15000, -7500, -7510, 125000, null, null, null, null, null]);
  assert.strictEqual(C.parseMoney('99999999999'), null, 'more than a book may hold');
  assert.deepStrictEqual([C.money(420050), C.money(420000), C.money(420000, true), C.money(5), C.money(-15000), C.money(1e8)], ['$4,200.50', '$4,200', '$4,200.00', '$0.05', '-$150', '$1,000,000']);
  assert.deepStrictEqual([C.isCents(0), C.isCents(C.LIMITS.maxCents), C.isCents(C.LIMITS.maxCents + 1), C.isCents(1.5), C.isCents(-1), C.isCents('5'), C.isCents(NaN)], [true, true, false, false, false, false, false]);
});

test('ids, keys and links: a payee’s id is safe as a key inside a document; a link’s key rides after the #, and only a whole, well-formed link is read', () => {
  assert.ok(C.isBookId('AAAAbbbbCCCCdddd') && !C.isBookId('short') && !C.isBookId('AAAAbbbbCCCCddd/'));
  assert.ok(C.isPid(DANA) && !C.isPid('__proto__') && !C.isPid('constructor') && !C.isPid(`${DANA}x`) && !C.isPid(7));
  assert.ok(C.isKey('k'.repeat(22)) && !C.isKey('k'.repeat(21)) && !C.isKey(null));
  let n = 0; const rand = (m) => (n++ * 7) % m;
  assert.ok(C.isKey(C.newKey(rand)) && C.isPid(C.newPid(rand)));
  const id = 'AAAAbbbbCCCCdddd', k = 'k'.repeat(22);
  const w = C.payLink('https://x.example/payee/', id, DANA, k), r = C.readLink('https://x.example/payee/', id, k);
  assert.deepStrictEqual([w, r], [`https://x.example/payee/#w=${id}.${DANA}.${k}`, `https://x.example/payee/#r=${id}.${k}`]);
  assert.deepStrictEqual(C.parseLink(new URL(w).hash), { kind: 'w', id, pid: DANA, k });
  assert.deepStrictEqual(C.parseLink(new URL(r).hash), { kind: 'r', id, pid: '', k });
  for (const bad of ['', '#w=', `#w=${id}.${k}`, `#w=${id}.${DANA}.${k}x`, `#r=${id}.${DANA}.${k}`, `#w=${id}.__proto__.${k}`, `#x=${id}.${k}`, null, 7]) assert.strictEqual(C.parseLink(bad), null, String(bad));
});

test('the dates: the 1099-NEC is due January 31 and moves to Monday when that is a weekend - Monday, February 1, 2027 for 2026 and Monday, February 2, 2026 for 2025; the 1099-MISC goes to the IRS at the end of February on paper, March 31 e-filed', () => {
  assert.deepStrictEqual(C.deadlines(2026), { nec: '2027-02-01', miscPayee: '2027-02-01', miscPaper: '2027-03-01', miscEfile: '2027-03-31' });
  assert.deepStrictEqual(C.deadlines(2025), { nec: '2026-02-02', miscPayee: '2026-02-02', miscPaper: '2026-03-02', miscEfile: '2026-03-31' });
  // Checked against the calendar itself, not the function.
  assert.deepStrictEqual([new Date('2027-01-31T12:00:00Z').getUTCDay(), new Date('2026-01-31T12:00:00Z').getUTCDay(), new Date('2027-02-28T12:00:00Z').getUTCDay()], [0, 6, 0]);
  assert.deepStrictEqual([C.deadlines(2023).nec, C.deadlines(2027).miscPaper, C.deadlines(2022).nec], ['2024-01-31', '2028-02-29', '2023-01-31']);
  assert.deepStrictEqual([C.roll('2027-01-30'), C.roll('2027-01-31'), C.roll('2027-02-01')], ['2027-02-01', '2027-02-01', '2027-02-01']);
  assert.deepStrictEqual([C.dayWords('2027-02-01'), C.dayWords('2027-02-01', true), C.dayWords('nope')], ['Mon, Feb 1', 'Monday, February 1, 2027', '']);
  assert.deepStrictEqual([C.untilWords(TODAY, '2027-02-01'), C.untilWords(TODAY, TODAY), C.untilWords(TODAY, '2026-12-12'), C.untilWords(TODAY, '2026-12-01'), C.untilWords('', TODAY)], ['in 52 days', 'today', 'tomorrow', '10 days ago', '']);
  assert.deepStrictEqual([C.cleanDay('2026-02-30'), C.cleanDay('2026-12-11'), C.cleanDay('12/11/2026')], ['', '2026-12-11', '']);
  // The year a new book is for: last year until the end of March, kept to the years offered.
  assert.deepStrictEqual(['2026-12-11', '2027-01-20', '2027-03-31', '2027-04-01', '2026-02-01', '2025-06-01', 'junk'].map(C.defaultYear), [2026, 2026, 2026, 2026, 2025, 2025, 2026]);
});

test('the threshold is the year’s: $600 for payments made in 2025, $2,000 for 2026 - and no later year is offered, because from 2027 the figure is indexed and not yet known', () => {
  assert.deepStrictEqual(C.YEARS, { 2025: 60000, 2026: 200000 });
  assert.deepStrictEqual([C.isYear(2026), C.isYear(2025), C.isYear(2027), C.isYear('2026'), C.isYear(2024)], [true, true, false, false, false]);
  assert.deepStrictEqual([V('services', 'individual', 1999.99).is, V('services', 'individual', 2000).is, V('services', 'individual', 599.99, 0, 2025).is, V('services', 'individual', 600, 0, 2025).is, V('services', 'individual', 1650, 0, 2025).is], ['under', 'form', 'under', 'form', 'form']);
  const u = V('services', 'individual', 1650);
  assert.deepStrictEqual([u.short, u.w9, u.form, u.amount], [35000, false, '', 0]);
  assert.strictEqual(u.why, '$1,650 so far - under the $2,000 line for 2026. Another $350 by cash, cheque or transfer and a 1099-NEC is due.');
  assert.deepStrictEqual([C.BACKUP_RATE, C.EFILE_AT], [24, 10]);
});

test('who gets a form: services, rent, prizes and medical payments over the line, each in its own box; a corporation gets none - except a lawyer and medical payments; goods and wages never; a card payment is the processor’s to report', () => {
  const f = (v) => [v.is, v.form, v.box];
  assert.deepStrictEqual(f(V('services', 'individual', 4200)), ['form', 'NEC', '1']);
  assert.deepStrictEqual(f(V('services', 'partnership', 4200)), ['form', 'NEC', '1']);
  assert.deepStrictEqual(f(V('services', 'trust', 4200)), ['form', 'NEC', '1']);
  assert.deepStrictEqual(f(V('rent', 'individual', 18000)), ['form', 'MISC', '1']);
  assert.deepStrictEqual(f(V('other', 'individual', 2500)), ['form', 'MISC', '3']);
  assert.deepStrictEqual(f(V('medical', 'individual', 2500)), ['form', 'MISC', '6']);
  assert.deepStrictEqual(f(V('legal', 'partnership', 2500)), ['form', 'NEC', '1']);
  assert.deepStrictEqual([V('services', 'individual', 4200).boxName, V('rent', 'individual', 18000).boxName, V('medical', 'ccorp', 2500).boxName, V('other', 'trust', 2500).boxName], ['Nonemployee compensation', 'Rents', 'Medical and health care payments', 'Other income']);
  // Corporations: none, except a lawyer and medical payments.
  for (const ent of ['ccorp', 'scorp']) {
    for (const kind of ['services', 'rent', 'other']) assert.deepStrictEqual([V(kind, ent, 9000).is, V(kind, ent, 9000).w9], ['none', false], `${kind} ${ent}`);
    assert.deepStrictEqual(f(V('legal', ent, 2500)), ['form', 'NEC', '1']);
    assert.deepStrictEqual(f(V('medical', ent, 2500)), ['form', 'MISC', '6']);
  }
  assert.match(V('legal', 'ccorp', 2500).why, /Lawyers get one even when they are a corporation/);
  assert.match(V('medical', 'scorp', 2500).why, /reported even to a corporation/);
  assert.match(V('services', 'scorp', 9000).why, /payments to corporations for services are not reported/);
  // Never: goods, wages, a tax-exempt body - whatever the amount or the business.
  for (const ent of ['unknown', 'individual', 'ccorp']) { assert.strictEqual(V('goods', ent, 90000).is, 'none'); assert.strictEqual(V('wages', ent, 90000).is, 'none'); }
  assert.match(V('wages', 'individual', 90000).why, /W-2/); assert.match(V('goods', 'individual', 9).why, /Goods only/);
  assert.deepStrictEqual([V('services', 'exempt', 9000).is, V('rent', 'exempt', 9000).is], ['none', 'none']);
  // Not a U.S. person: neither yes nor no.
  assert.deepStrictEqual([V('services', 'foreign', 9000).is, V('services', 'foreign', 9000).w9], ['ask', false]);
  assert.match(V('services', 'foreign', 9000).why, /W-8, not a W-9/);
  // By card: left out of the sum; all by card is no form at all.
  assert.deepStrictEqual([V('services', 'individual', 0, 5000).is, V('services', 'individual', 1500, 5000).is, V('services', 'individual', 2000, 5000).amount], ['none', 'under', 200000]);
  assert.match(V('services', 'individual', 0, 5000).why, /the card company reports it \(on a 1099-K\) - not you/);
  assert.match(V('services', 'individual', 4200, 800).why, /The \$800 paid by card is left out/);
  assert.strictEqual(V('services', 'individual', 0).why, 'Nothing paid yet.');
  // Not known what kind of business: counted as due until the W-9 says otherwise.
  const p = V('services', 'unknown', 2600);
  assert.deepStrictEqual([p.is, p.form, p.w9, p.amount], ['pending', 'NEC', true, 260000]);
  assert.match(p.why, /Count on a 1099-NEC until their W-9 says otherwise/);
  assert.strictEqual(V('services', 'unknown', 100).is, 'under');
  // Junk in is the careful answer, never a crash.
  assert.deepStrictEqual([C.verdict({ kind: '__proto__', ent: 'constructor', direct: 'x', card: -5 }, 2026).why, C.verdict({}, 2026).is], ['Nothing paid yet.', 'none']);
  assert.strictEqual(C.formWords(V('rent', 'individual', 18000)), '1099-MISC, box 1'); assert.strictEqual(C.formWords(V('goods', 'individual', 1)), '');
  // Every kind and every business type has an answer with a reason.
  for (const k of C.KINDS) for (const e of C.ENTS) for (const amt of [0, 100, 5000]) { const v = V(k[0], e[0], amt, 50); assert.ok(v.why.length > 10 && ['form', 'pending', 'under', 'ask', 'none'].includes(v.is), `${k[0]} ${e[0]} ${amt}`); assert.strictEqual(v.w9, v.is === 'form' || v.is === 'pending'); }
  assert.deepStrictEqual([C.KINDS.length, C.ENTS.length, C.ENTS[0][0]], [7, 8, 'unknown']);
});

test('a pasted list: a name and an amount in any order, with dates, cheque numbers and a column saying how it was paid; one line a payment is added up per payee; "Visa" or "PayPal" counts as paid by card - a word inside a name does not; a header is skipped', () => {
  const text = ['Name, Amount, Method', 'Dana Ortiz Plumbing, "$4,200.00", check', '3/14/2026\tBright Window Cleaning\t1042\t450.00\tCheck #1042', '4/14/2026\tBright Window Cleaning\t1050\t450.00\tVisa', 'Hale & Finch Law Office; 2,500; legal retainer', 'Corner Unit LLC | 18000 | rent', 'Pat Kim 1,250.50', 'Refund Co, (150.00)', 'Times Square Deli, 300, PayPal', 'junk line', '', 'bright window cleaning, 100'].join('\n');
  const out = C.parseLines(text);
  assert.deepStrictEqual(out.rows.map((r) => [r.name, r.direct, r.card, r.kind, r.lines]), [
    ['Dana Ortiz Plumbing', 420000, 0, 'services', 1],
    ['Bright Window Cleaning', 55000, 45000, 'services', 3],
    ['Hale & Finch Law Office', 250000, 0, 'legal', 1],
    ['Corner Unit LLC', 1800000, 0, 'rent', 1],
    ['Pat Kim', 125050, 0, 'services', 1],
    ['Times Square Deli', 0, 30000, 'services', 1],
  ]);
  assert.deepStrictEqual([out.skipped, out.zero], [2, 1], 'the header and the junk line; the refund that came to nothing');
  // A refund comes off; the total never goes below nothing.
  assert.deepStrictEqual(C.parseLines('Dana, 500\nDana, (120.00)\nSam, -40').rows.map((r) => [r.name, r.direct]), [['Dana', 38000]]);
  // Methods that are yours to report stay direct.
  for (const m of ['check', 'cheque #88', 'cash', 'ACH', 'Zelle', 'wire', 'bank transfer']) assert.deepStrictEqual(C.parseLines(`Dana, 500, ${m}`).rows.map((r) => [r.name, r.direct, r.card]), [['Dana', 50000, 0]], m);
  for (const m of ['Visa', 'credit card', 'Debit Card', 'paypal', 'Venmo', 'Amex *1001', 'card']) assert.deepStrictEqual(C.parseLines(`Dana, 500, ${m}`).rows.map((r) => [r.direct, r.card]), [[0, 50000]], m);
  assert.deepStrictEqual(C.parseLines('500.00, Dana Ortiz').rows.map((r) => [r.name, r.direct]), [['Dana Ortiz', 50000]]);
  assert.deepStrictEqual(C.parseLines('Dana Ortiz: $500').rows.map((r) => [r.name, r.direct]), [['Dana Ortiz', 50000]]);
  assert.deepStrictEqual(C.parseLines(''), { rows: [], skipped: 0, zero: 0 });
  assert.deepStrictEqual(C.parseLines({ a: 1 }).rows, []);
  assert.strictEqual(C.parseLines(Array.from({ length: 900 }, (_, i) => `Payee ${String.fromCharCode(65 + (i % 26))}${String.fromCharCode(65 + Math.floor(i / 26) % 26)}, 10`).join('\n').slice(0, 5000)).rows.length > 100, true);
  // Markup and an address never become a name.
  assert.deepStrictEqual(C.parseLines(`<b>Dana</b>, 500\npay${AT}example.com, 700\nwww.example.com, 5`), { rows: [], skipped: 3, zero: 0 });
});

test('a pasted list with a tax number or an account number in it is refused whole, naming the line - nothing from it is kept', () => {
  for (const tin of [SSN, EIN, NINE]) {
    throwsWith(() => C.parseLines(`Dana Ortiz, 500\nSam Okafor, ${tin}, 3100`), 400, /^Line 2 has a nine-digit number in it - a tax number or an account number\. Take that column out and paste again: Payee never holds one\.$/);
  }
  assert.throws(() => C.parseLines(`Sam, ${SSN}, 5`), (e) => e.code === 'tin');
  // An amount is not a tax number, however large.
  assert.deepStrictEqual(C.parseLines('Dana, "$234,567.89"').rows.map((r) => r.direct), [23456789]);
  assert.strictEqual(C.tinLike('$123,456,789.00'), false); assert.strictEqual(C.tinLike('2026-12-11'), false); assert.strictEqual(C.tinLike('invoice 20261211'), false);
});

test('what a book may hold: a business name (or "My business") and a year that is offered - anything else is the default; a tax number in the name is refused', () => {
  assert.deepStrictEqual(C.cleanBook({ title: ' Maple Street Bakery ', year: 2025 }, TODAY), { title: 'Maple Street Bakery', year: 2025 });
  assert.deepStrictEqual(C.cleanBook({}, TODAY), { title: 'My business', year: 2026 });
  assert.deepStrictEqual(C.cleanBook({ title: '', year: 2031 }, '2026-01-15'), { title: 'My business', year: 2025 });
  assert.deepStrictEqual(C.cleanBook(null, TODAY).year, 2026);
  throwsWith(() => C.cleanBook({ title: `Bakery ${EIN}` }, TODAY), 400, /The business’s name: That looks like a tax number/);
});

test('adding a payee: a name, what for, how much each way, what kind of business; each gets a link key of their own; the same payee twice is refused, by any spelling; sixty and the book is full', () => {
  let d = blank();
  const c = C.act(d, { t: 'add', name: 'Dana Ortiz', kind: 'services', ent: 'individual', direct: 420000, card: 80000, note: 'Ovens' }, ctx({ ids: [DANA], keys: [K(1)] }));
  assert.deepStrictEqual(c.set[`payees.${DANA}`], { name: 'Dana Ortiz', kind: 'services', ent: 'individual', direct: 420000, card: 80000, note: 'Ovens', w9: '', k: K(1), at: c.set[`payees.${DANA}`].at });
  assert.strictEqual(c.made, DANA);
  d = C.patch(d, c);
  throwsWith(() => C.act(d, { t: 'add', name: 'DANA  ortiz', direct: 100 }, ctx()), 409, /Dana Ortiz is already on the list/);
  throwsWith(() => C.act(d, { t: 'add', name: '', direct: 100 }, ctx()), 400, /Type the payee’s name/);
  throwsWith(() => C.act(d, { t: 'add', name: 'Sam', direct: 1.5 }, ctx()), 400, /Paid directly: type an amount/);
  throwsWith(() => C.act(d, { t: 'add', name: 'Sam', direct: 100, card: -1 }, ctx()), 400, /Paid by card/);
  throwsWith(() => C.act(d, { t: 'add', name: 'Sam', direct: C.LIMITS.maxCents + 1 }, ctx()), 400);
  throwsWith(() => C.act(d, { t: 'add', name: 'Sam', direct: 100, note: `tin ${SSN}` }, ctx()), 400, /The note: That looks like a tax number/);
  throwsWith(() => C.act(d, { t: 'add', name: `Sam ${EIN}`, direct: 100 }, ctx()), 400, /tax number/);
  throwsWith(() => C.act(d, { t: 'add', name: 'Sam', direct: 100 }, ctx({ ids: [DANA] })), 500);
  throwsWith(() => C.act(d, { t: 'add', name: 'Sam', direct: 100 }, ctx({ keys: ['short'] })), 500);
  const s = C.act(d, { t: 'add', name: 'Sam', kind: 'nonsense', ent: '__proto__' }, ctx({ ids: [SAM], keys: [K(2)] })).set[`payees.${SAM}`];
  assert.deepStrictEqual([s.kind, s.ent, s.direct, s.card, s.note], ['services', 'unknown', 0, 0, '']);
  let full = blank();
  for (let i = 0; i < C.LIMITS.payees; i++) full = add(full, P(500 + i), `Payee number ${String.fromCharCode(65 + (i % 26))}${String.fromCharCode(65 + Math.floor(i / 26))}`, 10);
  assert.strictEqual(C.pids(full).length, 60);
  throwsWith(() => C.act(full, { t: 'add', name: 'One more', direct: 100 }, ctx()), 409, /This book is full: 60 payees/);
});

test('importing a pasted list: new payees are added with a key each; someone already on the list has their amounts REPLACED, never added twice - so pasting the year again in January doubles nothing', () => {
  let d = four();
  const rows = C.parseLines('Dana Ortiz, 4,600\nNora Bell Catering, 3250, check\nNora Bell Catering, 100, visa\nCorner Unit LLC, 18000, rent').rows;
  const c = C.act(d, { t: 'import', rows }, ctx({ ids: [P(21), P(22), P(23)], keys: [K(21), K(22), K(23)] }));
  assert.deepStrictEqual([c.added, c.changed], [2, 1]);
  assert.deepStrictEqual(c.set[`payees.${DANA}.direct`], 460000);
  assert.deepStrictEqual([c.set[`payees.${P(21)}`].name, c.set[`payees.${P(21)}`].direct, c.set[`payees.${P(21)}`].card, c.set[`payees.${P(21)}`].k, c.set[`payees.${P(22)}`].kind, c.set[`payees.${P(22)}`].ent], ['Nora Bell Catering', 325000, 10000, K(21), 'rent', 'unknown']);
  d = C.patch(d, c);
  assert.strictEqual(C.pids(d).length, 6);
  const again = C.act(d, { t: 'import', rows }, ctx({ ids: [P(31), P(32), P(33)], keys: [K(31), K(32), K(33)] }));
  assert.deepStrictEqual([again.set, again.added, again.changed], [{}, 0, 0], 'the same paste twice changes nothing');
  // What was already known about someone stays: their business type, their W-9, their answers.
  d = act(d, { t: 'w9', pid: DANA, to: 'have' });
  d = act(d, { t: 'import', rows: [{ name: 'dana ortiz', direct: 500000, card: 0, kind: 'rent' }] });
  assert.deepStrictEqual([d.payees[DANA].direct, d.payees[DANA].w9, d.payees[DANA].ent, d.payees[DANA].kind, d.payees[DANA].name], [500000, 'have', 'individual', 'services', 'Dana Ortiz']);
  throwsWith(() => C.act(d, { t: 'import', rows: [] }, ctx()), 400, /Nothing to add/);
  throwsWith(() => C.act(d, { t: 'import', rows: 'x' }, ctx()), 400);
  throwsWith(() => C.act(d, { t: 'import', rows: [{ name: 'A B', direct: 1 }, { name: 'a  b', direct: 2 }] }, ctx({ ids: [P(41), P(42)], keys: [K(41), K(42)] })), 400, /in that list twice/);
  throwsWith(() => C.act(d, { t: 'import', rows: [{ name: `Sam ${SSN}`, direct: 1 }] }, ctx()), 400, /tax number/);
  throwsWith(() => C.act(d, { t: 'import', rows: [{ name: 'New One', direct: 1.5 }] }, ctx()), 400);
  throwsWith(() => C.act(d, { t: 'import', rows: Array.from({ length: 61 }, (_, i) => ({ name: `N ${i}`, direct: 1 })) }, ctx()), 400, /more than 60 payees at once/);
  throwsWith(() => C.act(d, { t: 'import', rows: [null, 7, { name: 'X Y', direct: 5 }] }, ctx()), 400);
  let big = blank();
  for (let i = 0; i < 59; i++) big = add(big, P(600 + i), `Payee ${String.fromCharCode(65 + (i % 26))}${String.fromCharCode(65 + Math.floor(i / 26))}`, 10);
  throwsWith(() => C.act(big, { t: 'import', rows: [{ name: 'New One', direct: 1 }, { name: 'New Two', direct: 1 }] }, ctx({ ids: [P(51), P(52)], keys: [K(51), K(52)] })), 409, /more than 60 payees in one book/);
});

test('editing and removing: the starter changes a name, the amounts, what for and the business type - and the answer changes with them; the same thing twice writes nothing; a removed payee is gone', () => {
  let d = four();
  assert.strictEqual(rowOf(d, PIXEL).v.is, 'none');
  d = act(d, { t: 'edit', pid: PIXEL, name: 'Pixel & Ink Design Inc', kind: 'services', ent: 'partnership', direct: 640000, card: 0, note: 'Menus' });
  assert.deepStrictEqual([rowOf(d, PIXEL).v.is, rowOf(d, PIXEL).v.form, d.payees[PIXEL].note], ['form', 'NEC', 'Menus']);
  const same = C.act(d, { t: 'edit', pid: PIXEL, name: 'Pixel & Ink Design Inc', kind: 'services', ent: 'partnership', direct: 640000, card: 0, note: 'Menus' }, ctx());
  assert.deepStrictEqual(same, { set: {}, del: [] });
  const one = C.act(d, { t: 'edit', pid: PIXEL, name: 'Pixel & Ink Design Inc', kind: 'services', ent: 'partnership', direct: 640000, card: 5000, note: 'Menus' }, ctx());
  assert.deepStrictEqual(one.set, { [`payees.${PIXEL}.card`]: 5000 }, 'a patch of what changed, never the whole payee');
  throwsWith(() => C.act(d, { t: 'edit', pid: PIXEL, name: 'Dana Ortiz', direct: 1 }, ctx()), 409, /already on the list/);
  throwsWith(() => C.act(d, { t: 'edit', pid: P(99), name: 'X', direct: 1 }, ctx()), 404, /isn’t on the list any more/);
  d = act(d, { t: 'edit', pid: JUNO, name: 'Juno Reyes', kind: 'services', ent: 'individual', direct: 200000, card: 0 });
  assert.strictEqual(rowOf(d, JUNO).v.is, 'form', 'the cheque that tips them over');
  d = act(d, { t: 'remove', pid: JUNO });
  assert.strictEqual(C.payeeOf(d, JUNO), null);
  throwsWith(() => C.act(d, { t: 'remove', pid: JUNO }, ctx()), 404);
  for (const pid of ['__proto__', 'constructor', 'toString', null, { length: 17 }]) throwsWith(() => C.act(d, { t: 'remove', pid }, ctx()), 404);
});

test('the W-9: not asked, asked (counted, with the day - once a day), sent by their word, on file by yours; "I don’t have it after all" starts again; a form is ticked filed by the starter or the accountant, only when there is a form', () => {
  let d = four();
  assert.deepStrictEqual([rowOf(d, DANA).step, rowOf(d, PIXEL).step, rowOf(d, JUNO).step], ['ask', 'none', 'none']);
  d = act(d, { t: 'ask', pid: DANA }, { now: NOW - 9 * DAY });
  assert.deepStrictEqual([d.payees[DANA].w9, d.payees[DANA].asks, d.payees[DANA].askedOn], ['asked', 1, '2026-12-02']);
  assert.deepStrictEqual(C.act(d, { t: 'ask', pid: DANA }, ctx({ now: NOW - 9 * DAY + 60000 })), { set: {}, del: [] }, 'twice in a day counts once');
  d = act(d, { t: 'ask', pid: DANA }, { now: NOW - 2 * DAY });
  assert.deepStrictEqual([d.payees[DANA].asks, d.payees[DANA].askedOn, rowOf(d, DANA).step, rowOf(d, DANA).waited], [2, '2026-12-09', 'asked', 2]);
  d = act(d, { t: 'w9', pid: DANA, to: 'have' });
  assert.strictEqual(rowOf(d, DANA).step, 'ready');
  throwsWith(() => C.act(d, { t: 'ask', pid: DANA }, ctx()), 409, /already have their W-9/);
  assert.deepStrictEqual(C.act(d, { t: 'w9', pid: DANA, to: 'have' }, ctx()), { set: {}, del: [] });
  throwsWith(() => C.act(d, { t: 'w9', pid: DANA, to: 'lost' }, ctx()), 400);
  d = act(d, { t: 'filed', pid: DANA, on: true });
  assert.deepStrictEqual([rowOf(d, DANA).step, d.payees[DANA].filed], ['filed', true]);
  d = act(d, { t: 'filed', pid: DANA, on: false });
  assert.ok(!('filed' in d.payees[DANA]));
  d = act(d, { t: 'filed', pid: DANA, on: true }, reader);
  assert.strictEqual(d.payees[DANA].filed, true, 'the accountant ticks it off');
  throwsWith(() => C.act(d, { t: 'filed', pid: PIXEL, on: true }, ctx()), 400, /no form to file for them/);
  throwsWith(() => C.act(d, { t: 'filed', pid: DANA, on: true }, ctx(asPayee(DANA))), 403);
  d = act(d, { t: 'w9', pid: DANA, to: '' });
  assert.deepStrictEqual([d.payees[DANA].w9, 'asks' in d.payees[DANA], 'askedOn' in d.payees[DANA]], ['', false, false]);
});

test('a payee’s own answers, from their own link: what kind of business they are, that the W-9 is sent and how, whether the amount matches, a note - never a tax number; "sent" moves the W-9 along and taking it back moves it back; your word on the business type outranks theirs', () => {
  let d = four();
  d = act(d, { t: 'ask', pid: SAM });
  assert.strictEqual(rowOf(d, SAM).v.is, 'pending');
  d = act(d, { t: 'answer', ent: 'individual', sent: true, how: 'email', match: 'no', note: 'I have $3,400' }, asPayee(SAM));
  const said = d.payees[SAM].said;
  assert.deepStrictEqual([said.ent, said.sent, said.how, said.match, said.note, typeof said.at], ['individual', true, 'email', 'no', 'I have $3,400', 'number']);
  const r = rowOf(d, SAM);
  assert.deepStrictEqual([d.payees[SAM].w9, r.step, r.v.is, r.ent, r.entFrom, r.flag], ['sent', 'sent', 'form', 'individual', 'them', true]);
  assert.deepStrictEqual(C.act(d, { t: 'answer', ent: 'individual', sent: true, how: 'email', match: 'no', note: 'I have $3,400' }, ctx(asPayee(SAM))), { set: {}, del: [] }, 'the same answers twice write nothing');
  // They say they are a corporation: no form - by their word, which the page marks as theirs.
  d = act(d, { t: 'answer', ent: 'scorp', sent: true, how: 'email', match: 'yes', note: '' }, asPayee(SAM));
  assert.deepStrictEqual([rowOf(d, SAM).v.is, rowOf(d, SAM).entFrom, rowOf(d, SAM).flag], ['none', 'them', false]);
  // Your word, from the form itself, outranks theirs.
  d = act(d, { t: 'edit', pid: SAM, name: 'Sam Okafor', kind: 'services', ent: 'individual', direct: 310000, card: 0 });
  assert.deepStrictEqual([rowOf(d, SAM).v.is, rowOf(d, SAM).entFrom], ['form', 'you']);
  // Taking "sent" back.
  d = act(d, { t: 'answer', ent: 'scorp', sent: false, how: 'email', match: 'yes', note: '' }, asPayee(SAM));
  assert.deepStrictEqual([d.payees[SAM].w9, d.payees[SAM].said.how], ['asked', '']);
  // Once you have it, their answers never take it away.
  d = act(d, { t: 'w9', pid: SAM, to: 'have' });
  d = act(d, { t: 'answer', ent: '', sent: false, how: '', match: '', note: 'thanks' }, asPayee(SAM));
  assert.deepStrictEqual([d.payees[SAM].w9, d.payees[SAM].said.ent], ['have', '']);
  for (const note of [SSN, EIN, `my ssn is ${NINE}`, `sam${AT}example.com`, PHONE]) throwsWith(() => C.act(d, { t: 'answer', sent: true, note }, ctx(asPayee(SAM))), 400, /^Your note: /);
  throwsWith(() => C.act(d, { t: 'answer', ent: 'unknown', sent: true }, ctx(asPayee(SAM))), 400, /Pick the kind of business/);
  throwsWith(() => C.act(d, { t: 'answer', ent: '__proto__', sent: true }, ctx(asPayee(SAM))), 400);
  throwsWith(() => C.act(d, { t: 'answer', sent: true }, ctx()), 403, /Only the payee, from their own link/);
  throwsWith(() => C.act(d, { t: 'answer', sent: true }, ctx(reader)), 403);
  throwsWith(() => C.act(d, { t: 'answer', sent: true }, ctx(asPayee(P(77)))), 404);
  const odd = act(four(), { t: 'answer', ent: 'trust', sent: 'yes', how: 'pigeon', match: 'maybe', note: '  ok  ' }, asPayee(SAM)).payees[SAM].said;
  assert.deepStrictEqual([odd.sent, odd.how, odd.match, odd.note], [true, '', '', 'ok']);
});

test('only whoever started the book adds, imports, edits, asks, removes, changes the details or replaces a link: the accountant’s link and a payee’s link get a 403 for all of it', () => {
  const d = four();
  assert.deepStrictEqual(C.HOST_ONLY, ['add', 'import', 'edit', 'w9', 'ask', 'remove', 'details', 'relink', 'rekey']);
  const tries = [{ t: 'add', name: 'X', direct: 1 }, { t: 'import', rows: [{ name: 'X', direct: 1 }] }, { t: 'edit', pid: DANA, name: 'X', direct: 1 }, { t: 'w9', pid: DANA, to: 'have' }, { t: 'ask', pid: DANA }, { t: 'remove', pid: DANA }, { t: 'details', title: 'X' }, { t: 'relink' }, { t: 'rekey', pid: DANA }];
  for (const who of [reader, asPayee(SAM), { role: 'guest', me: '' }, { role: '', me: '' }]) for (const a of tries) throwsWith(() => C.act(d, a, ctx(who)), 403, /Only whoever started the book/);
  for (const a of [null, 'add', 7, [], {}, { t: 7 }, { t: '__proto__' }, { t: 'constructor' }, { t: 'vote' }]) throwsWith(() => C.act(d, a, ctx()), 400, /not something Payee can do/);
  let e = act(d, { t: 'details', title: 'Maple St Bakery LLC', year: 2025, name: 'Adaeze' });
  assert.deepStrictEqual([e.title, e.year, e.host.name], ['Maple St Bakery LLC', 2025, 'Adaeze']);
  assert.strictEqual(rowOf(e, JUNO).v.is, 'form', 'the year changed, so the line did: $1,650 is over $600');
  throwsWith(() => C.act(d, { t: 'details', title: 'X', name: '123' }, ctx()), 400, /Type your first name/);
  assert.deepStrictEqual(C.act(d, { t: 'details', title: d.title, year: 2026, name: 'Ada' }, ctx()), { set: {}, del: [] });
  e = act(d, { t: 'relink' }, { keys: [K(900)] }); assert.strictEqual(e.share, K(900));
  e = act(d, { t: 'rekey', pid: DANA }, { keys: [K(901)] }); assert.deepStrictEqual([e.payees[DANA].k, e.payees[SAM].k], [K(901), K(2)]);
  throwsWith(() => C.act(d, { t: 'relink' }, ctx({ keys: [] })), 500); throwsWith(() => C.act(d, { t: 'rekey', pid: P(99) }, ctx()), 404);
});

test('what each side is shown: the starter gets the book and every link key; the accountant the same book and no key of any kind; a payee ONE row - their own name, what was paid directly, their W-9 and their own answers - never another payee, a total, a note or what went by card; nobody is sent a key hash or an account tag', () => {
  let d = four();
  d = act(d, { t: 'edit', pid: SAM, name: 'Sam Okafor', kind: 'services', ent: 'unknown', direct: 310000, card: 45000, note: 'Slow to reply' });
  d = act(d, { t: 'answer', ent: 'individual', sent: true, how: 'post', match: 'yes', note: 'All good' }, asPayee(SAM));
  d.host.owner = 'OWNER-TAG';
  const h = C.view(d, 'host', ''), r = C.view(d, 'reader', ''), p = C.view(d, 'payee', SAM);
  assert.deepStrictEqual(Object.keys(h).sort(), ['host', 'id', 'me', 'payees', 'role', 'share', 't', 'title', 'year']);
  assert.deepStrictEqual([h.share, h.payees[DANA].k, h.payees[SAM].k, h.role], ['S'.repeat(22), K(1), K(2), 'host']);
  assert.deepStrictEqual(Object.keys(r).sort(), ['host', 'id', 'me', 'payees', 'role', 't', 'title', 'year']);
  for (const k of [K(1), K(2), K(3), K(4), 'S'.repeat(22)]) assert.ok(!JSON.stringify(r).includes(k), 'the read-only view carries a key');
  assert.deepStrictEqual({ ...h.payees[SAM], k: undefined }, { ...r.payees[SAM], k: undefined });
  assert.strictEqual(r.payees[SAM].note, 'Slow to reply');
  assert.deepStrictEqual(p, { id: d.id, t: String(d.v), title: 'Maple Street Bakery', year: 2026, host: { name: 'Ada' }, role: 'payee', me: SAM, p: { name: 'Sam Okafor', kind: 'services', direct: 310000, w9: 'sent', said: { ent: 'individual', sent: true, how: 'post', match: 'yes', note: 'All good', at: p.p.said.at }, expect: 'NEC' } });
  const ps = JSON.stringify(p);
  for (const hidden of ['Dana', 'Pixel', 'Juno', 'Slow to reply', '45000', K(2), 'S'.repeat(22), 'payees']) assert.ok(!ps.includes(hidden), `a payee is sent ${hidden}`);
  for (const v of [h, r, p]) { const s = JSON.stringify(v); assert.ok(!s.includes('keyHash') && !s.includes('OWNER-TAG') && !s.includes('"h"')); assert.deepStrictEqual(v.host, { name: 'Ada' }); }
  assert.strictEqual(C.view(d, 'payee', P(99)), null); assert.strictEqual(C.view(d, 'payee', '__proto__'), null);
  assert.strictEqual(C.view(d, 'payee', PIXEL).p.expect, '', 'a corporation is told no form is coming');
  assert.strictEqual(C.view(d, 'nonsense', '').role, 'reader', 'an unknown role is the careful one');
  // A stored record with junk in it is shown clean.
  const junk = C.view({ ...d, year: 1999, payees: { [DANA]: { name: 'D', kind: 'x', ent: 'y', direct: -5, card: 'z', w9: 'q', asks: -3, askedOn: 'soon', filed: 1, said: { ent: 'unknown', how: 'pigeon', match: 'maybe' } }, __proto__: { name: 'x' }, bad: null } }, 'reader', '');
  assert.deepStrictEqual([Object.keys(junk.payees), junk.year], [[DANA], 2026]);
  assert.deepStrictEqual(junk.payees[DANA], { name: 'D', kind: 'services', ent: 'unknown', direct: 0, card: 0, w9: '', asks: 0, askedOn: '', filed: true, note: '', said: { ent: '', sent: false, how: '', match: '', note: '', at: 0 }, at: 0 });
});

test('where things stand, worked out on every read and never stored: the forms by kind, whose W-9 is still to come (never asked first, then longest waiting), what is ready, who is close to the line, who says the amount is wrong, the days left - and "late" after the day', () => {
  const d = D.build(), g = C.view(d, 'host', ''), s = C.state(g, TODAY);
  assert.deepStrictEqual([s.n, s.forms.length, s.nec.length, s.misc.length, s.pending.length, s.under.length, s.none.length, s.askAcct.length], [9, 5, 4, 1, 1, 1, 3, 0]);
  assert.deepStrictEqual(s.chase.map((r) => [r.name, r.step]), [['Hale & Finch Law Office', 'ask'], ['Sam Okafor', 'sent'], ['Bright Window Cleaning', 'asked']]);
  assert.deepStrictEqual([s.ready.map((r) => r.name), s.flags.map((r) => r.name), s.under.map((r) => [r.name, r.v.short])], [['Corner Unit Partners', 'Dana Ortiz'], ['Sam Okafor'], [['Juno Reyes', 35000]]]);
  assert.deepStrictEqual([s.report, s.paid, s.first, s.left, s.late, s.until, s.efile, s.done], [3040000, 5030000, '2027-02-01', 52, false, 'in 52 days', false, false]);
  assert.strictEqual(C.headWords(g, s), 'Tax year 2026 · 9 payees · 5 forms to file · due Mon, Feb 1 (in 52 days)');
  assert.deepStrictEqual(s.rows.map((r) => r.name), [...s.rows.map((r) => r.name)].sort((a, b) => (C.payeeKey(a) < C.payeeKey(b) ? -1 : 1)), 'by name');
  const late = C.state(g, '2027-02-04');
  assert.deepStrictEqual([late.left, late.late, late.until], [-3, true, '3 days ago']);
  assert.strictEqual(C.state(g, '').left, null);
  // Only rent on the list: the first date is the 1099-MISC's.
  const rent = stateOf(add(blank(), P(1), 'Corner Unit', 18000, { kind: 'rent', ent: 'individual' }));
  assert.deepStrictEqual([rent.nec.length, rent.misc.length, rent.misc[0].due], [0, 1, '2027-02-01']);
  // All filed.
  let f = d; for (const r of s.forms) { f = act(f, { t: 'w9', pid: r.pid, to: 'have' }); f = act(f, { t: 'filed', pid: r.pid, on: true }); }
  const fs2 = stateOf(f);
  assert.deepStrictEqual([fs2.done, fs2.filed.length, fs2.chase.length], [true, 5, 0]);
  assert.strictEqual(C.headWords(C.view(f, 'host', ''), fs2), 'Tax year 2026 · 9 payees · 5 forms to file');
  // Ten forms: the e-file rule.
  let ten = blank(); for (let i = 0; i < 10; i++) ten = add(ten, P(700 + i), `Contractor ${String.fromCharCode(65 + i)}`, 2500, { ent: 'individual' });
  assert.strictEqual(stateOf(ten).efile, true);
  const empty = stateOf(blank());
  assert.deepStrictEqual([empty.n, empty.forms.length, empty.done, empty.first], [0, 0, false, '2027-02-01']);
  assert.strictEqual(C.headWords(C.view(blank(), 'host', ''), empty), 'Tax year 2026 · 0 payees');
  // Nothing derived is in the document.
  for (const k of ['verdict', 'step', 'form', 'box', 'due', 'why']) assert.ok(!JSON.stringify(d).includes(`"${k}"`), k);
});

test('the words: the ask names the business, carries the payee’s own link and says never to send a tax number; the summary lists every form with its box, amount and due date; the spreadsheet is quoted and never something a spreadsheet would run', () => {
  const d = D.build(), g = C.view(d, 'host', '');
  const sam = g.payees[D.SAM], ask = C.askText(g, sam, 'LINK');
  assert.deepStrictEqual(ask.split('\n').length, 4);
  assert.ok(ask.startsWith('Hi Sam - it’s Ada at Maple Street Bakery. I’m doing my 2026 year-end tax forms and I need a W-9 from you (the one-page IRS form: irs.gov/FormW9).'));
  assert.ok(ask.includes('\nLINK\n') && ask.endsWith('The link never asks for your tax number - please don’t put it in a message either.'));
  const sum = C.summaryText(g, TODAY);
  for (const line of ['Maple Street Bakery - 1099s for 2026', '1099-NEC (4) - to the payee and the IRS by Monday, February 1, 2027', '  Dana Ortiz: box 1, $4,200.00 - W-9: on file', '  Bright Window Cleaning: box 1, $2,600.00 - W-9: asked (business type not confirmed)', '1099-MISC (1) - to the payee by Monday, February 1, 2027; to the IRS by Monday, March 1, 2027 on paper or Wednesday, March 31, 2027 e-filed', 'Under the $2,000 line: Juno Reyes ($1,650).', 'Says the amount does not match their records: Sam Okafor.', 'Worked out from the IRS’s general rules - not tax advice.']) assert.ok(sum.split('\n').includes(line), line);
  assert.ok(C.summaryText(C.view(blank(), 'host', ''), TODAY).includes('No forms to file from what is listed.'));
  const csv = C.csv(g, TODAY), lines = csv.split('\r\n');
  assert.strictEqual(lines[0], '"Payee","Paid for","Business type","Paid directly","Paid by card","Form","Box","Amount to report","W-9","Filed","Why","Note"');
  assert.strictEqual(lines.length, 11); assert.strictEqual(lines[10], '');
  assert.ok(lines.includes('"Corner Unit Partners","Rent","Partnership","18000.00","0.00","1099-MISC","1","18000.00","On file","","$18,000 in rent, not by card, to a partnership.",""'));
  assert.ok(lines.some((l) => l.startsWith('"Sam Okafor","Services","Individual (their word)","3100.00","0.00","1099-NEC","1","3100.00","They say sent",')));
  assert.ok(lines.some((l) => l.startsWith('"Tally Signs","Services","Individual","0.00","2300.00","","","","","",')));
  assert.deepStrictEqual(['=1+1', '+x', '-x', `${AT}x`, 'a"b', 'plain'].map(C.cell), ['"\'=1+1"', '"\'+x"', '"\'-x"', `"'${AT}x"`, '"a""b"', '"plain"']);
  const evil = C.csv(C.view(act(blank(), { t: 'add', name: '-Formula Co', direct: 500000, ent: 'individual' }), 'host', ''), TODAY);
  assert.ok(evil.includes('"Formula Co"') || evil.includes('"\'-Formula Co"'), 'a name never starts a formula');
  for (const k of [K(1), g.share]) assert.ok(!csv.includes(k) && !sum.includes(k));
  assert.deepStrictEqual([C.w9Words({ w9: 'asked', asks: 3 }), C.w9Words({ w9: '' }), C.w9Words({ w9: 'have' })], ['Asked 3 times', 'Not asked', 'On file']);
});

test('a book is kept 200 days after its last change; a change is a patch of keys, never the whole book', () => {
  assert.strictEqual(C.LIMITS.keepDays, 200);
  const d = blank();
  assert.deepStrictEqual([C.expired(d, NOW + 200 * DAY), C.expired(d, NOW + 200 * DAY + 1), C.expired({}, NOW), C.expired(null, NOW)], [false, true, true, true]);
  const c = C.act(four(), { t: 'w9', pid: DANA, to: 'have' }, ctx());
  assert.deepStrictEqual(c, { set: { [`payees.${DANA}.w9`]: 'have' }, del: [] });
  const before = four(), after = C.patch(before, c);
  assert.strictEqual(before.payees[DANA].w9, '', 'the original is not touched');
  assert.strictEqual(after.payees[DANA].w9, 'have');
  assert.deepStrictEqual(C.patch(before, { set: { 'a.b.c': 1 }, del: ['payees.nope.x', 'zzz.y'] }).a, { b: { c: 1 } });
});

test('no clock and no dice in the rules: "now", today, every id and every key are handed in', () => {
  const src = read('public/payee-core.js').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  assert.ok(!/Date\.now|new Date\(\)|Math\.random|crypto|performance\.now|setTimeout|setInterval/.test(src));
  assert.ok(!/localStorage|document\.|window\.|fetch\(|navigator\./.test(src), 'the rules touch nothing but what they are given');
  const a = C.act(blank(), { t: 'add', name: 'Dana', direct: 5 }, { now: 5, role: 'host', me: '', ids: [DANA], keys: [K(1)] });
  const b = C.act(blank(), { t: 'add', name: 'Dana', direct: 5 }, { now: 5, role: 'host', me: '', ids: [DANA], keys: [K(1)] });
  assert.deepStrictEqual(a, b);
  assert.strictEqual(a.set[`payees.${DANA}`].at, 5);
});

test('the made-up bakery: built by the same rules, every text clean; nine payees who between them show every answer Payee gives; Sam says the amount is wrong; the same every time', () => {
  const d = D.build(), g = C.view(d, 'host', ''), s = C.state(g, D.TODAY);
  assert.deepStrictEqual([g.title, g.year, s.n, D.TODAY], ['Maple Street Bakery', 2026, 9, '2026-12-11']);
  assert.deepStrictEqual(new Set(s.rows.map((r) => r.v.is)), new Set(['form', 'pending', 'under', 'none']));
  assert.deepStrictEqual(new Set(s.rows.map((r) => r.step)), new Set(['none', 'ask', 'asked', 'sent', 'ready']));
  for (const r of s.rows) for (const v of [r.name, r.note, r.said ? r.said.note : '']) assert.ok(!C.refuse(v) && C.line(v, 200) === v, v);
  assert.ok(!JSON.stringify(d).includes(AT));
  const sam = C.view(d, 'payee', D.SAM);
  assert.deepStrictEqual([sam.p.name, sam.p.direct, sam.p.w9, sam.p.said.match, sam.p.expect], ['Sam Okafor', 310000, 'sent', 'no', 'NEC']);
  assert.ok(Object.keys(g.payees).every(C.isPid) && Object.values(g.payees).every((p) => C.isKey(p.k)) && C.isKey(g.share));
  assert.deepStrictEqual(D.build(), D.build(), 'the same every time');
  assert.strictEqual(new Date(D.NOW).getUTCDay(), 5, 'the page says it is a Friday');
});

test('what the phone keeps: its books, the links opened here (a payee’s own, or a read-only one), the last name used and the last copy - cleaned on the way in and out, and working with storage blocked', () => {
  const mem = {}; const ls = { getItem: (k) => (k in mem ? mem[k] : null), setItem: (k, v) => { mem[k] = String(v); }, removeItem: (k) => { delete mem[k]; } };
  const st = S.create(ls);
  assert.deepStrictEqual([st.getList(), st.getJoin(), st.getPrefs(), st.getLast(), st.persistent()], [[], [], { name: '', cur: '', tab: '' }, null, true]);
  const id = 'A'.repeat(16), k = 'k'.repeat(22);
  st.putList([{ id, title: '<b>Bakery</b>' }, { id, title: 'twice' }, { id: 'bad' }, null]);
  assert.deepStrictEqual(st.getList(), [{ id, title: 'Bakery' }]);
  st.putJoin([{ id, kind: 'w', pid: DANA, k, title: 'T' }, { id, kind: 'w', pid: DANA, k, title: 'again' }, { id, kind: 'r', k, title: 'U', pid: 'junk' }, { id, kind: 'w', pid: 'nope', k }, { id, kind: 'x', k }, { id: 'C'.repeat(16), kind: 'r', k: 'short' }]);
  assert.deepStrictEqual(st.getJoin(), [{ id, kind: 'w', pid: DANA, k, title: 'T' }, { id, kind: 'r', pid: '', k, title: 'U' }]);
  st.putPrefs({ name: ' ada9 ', cur: id, tab: 'forms', extra: 1 });
  assert.deepStrictEqual(st.getPrefs(), { name: 'ada', cur: id, tab: 'forms' });
  st.putPrefs({ tab: 'vote', cur: 'x' });
  assert.deepStrictEqual(st.getPrefs(), { name: '', cur: '', tab: '' });
  const g = C.view(four(), 'payee', SAM);
  st.putLast(g, 5); assert.deepStrictEqual(st.getLast(), { g, at: 5 });
  st.putLast({ id: 'nope' }, 5); assert.deepStrictEqual(st.getLast().g.id, g.id, 'a copy that is not a book is not kept');
  const hg = C.view(four(), 'host', ''); st.putLast(hg, 6); assert.strictEqual(st.getLast().g.role, 'host');
  mem[S.KEYS.last] = '{broken'; assert.strictEqual(st.getLast(), null);
  st.clearLast(); assert.ok(!(S.KEYS.last in mem));
  assert.deepStrictEqual(Object.values(S.KEYS), ['payee-list-v1', 'payee-join-v1', 'payee-prefs-v1', 'payee-last-v1']);
  assert.deepStrictEqual(S.TABS, ['today', 'payees', 'forms', 'more']);
  assert.strictEqual(S.cleanList(Array.from({ length: 50 }, (_, i) => ({ id: String(i).padStart(16, 'A'), title: 't' }))).length, S.MAX);
  const dead = S.create({ setItem() { throw new Error('blocked'); }, getItem() { throw new Error('blocked'); }, removeItem() {} });
  dead.putPrefs({ name: 'Ada' });
  assert.deepStrictEqual([dead.getPrefs().name, dead.persistent()], ['Ada', false]);
  const src = read('public/app.js');
  assert.ok(!/localStorage|sessionStorage|indexedDB|document\.cookie/.test(src), 'the page touches storage only through payee-store.js');
});

test('every text colour holds 4.5:1 on its surface in both themes; the lab card’s two colours hold white text, stand 14+ in CIE Lab from every earlier card (20+ from the cards that demand it) and its emoji is on no other card - drop #86 on 2026-12-11; 44px targets; motion only when asked for; no gradients', () => {
  const css = read('public/app.css');
  const tokens = (block) => Object.fromEntries([...block.matchAll(/--([a-z0-9-]+):\s*(#[0-9a-f]{6})/gi)].map((m) => [m[1], m[2].toLowerCase()]));
  const light = tokens(css.slice(css.indexOf(':root {'), css.indexOf('@media (prefers-color-scheme: dark)')));
  const darkBlock = css.slice(css.indexOf(':root[data-theme="dark"]'));
  const dark = tokens(darkBlock.slice(0, darkBlock.indexOf('}')));
  assert.deepStrictEqual(tokens(css.slice(css.indexOf('@media (prefers-color-scheme: dark)'), css.indexOf(':root[data-theme="dark"]'))), dark, 'both dark blocks agree');
  assert.deepStrictEqual([light.bg, dark.bg, light.accent, dark.accent], ['#ffffff', '#000000', '#00008c', '#b9bcff']);
  for (const [name, t] of [['light', light], ['dark', dark]]) {
    const ok = (fg, bg, min) => assert.ok(ratio(t[fg], t[bg]) >= (min || 4.5), `${name} ${fg} on ${bg}: ${ratio(t[fg], t[bg]).toFixed(2)}`);
    for (const fg of ['text', 'muted', 'link']) for (const bg of ['bg', 'card2', 'sheet']) ok(fg, bg);
    ok('accent-ink', 'accent'); ok('link', 'accent-bg'); ok('text', 'accent-bg'); ok('accent', 'accent-bg'); ok('bg', 'text'); ok('accent', 'bg'); ok('accent', 'sheet');
    for (const k of ['good', 'warn', 'bad']) { ok(k, `${k}-bg`); ok(k, 'bg'); ok(k, 'sheet'); }
    // The tick's ring, the brand dot and the meter are shapes, not text: 3:1 (a hairline less).
    ok('muted', 'bg', 3); ok('line2', 'bg', 1.3); ok('brand', 'bg', 3); ok('good', 'card2', 3); ok('bg', 'good', 3);
  }
  const LAB = require('../../../lab');
  const lab = LAB.get('payee');
  assert.ok(lab, 'Payee is in lab.js');
  assert.deepStrictEqual([lab.dropped, lab.status, LAB.APPS.indexOf(lab) + 1], ['2026-12-11', 'testing', 86]);
  assert.deepStrictEqual([lab.color, lab.color2, light.brand], ['#00008c', '#6c304c', '#00008c']);
  assert.ok(ratio('#ffffff', lab.color) >= 4.5 && ratio('#ffffff', lab.color2) >= 4.5, 'the lab card colours hold white text');
  // 14+ from every card that existed when Payee dropped, and 20+ from each
  // card whose own test demands 20 of every other card. A later card
  // answers for its own distance.
  const STRICT = ['snug', 'ladle', 'spotted', 'reset', 'trek', 'stars', 'punch', 'arrivals', 'baste', 'doorbuster'];
  const mineAt = LAB.APPS.indexOf(lab);
  LAB.APPS.forEach((a, i) => {
    if (a.slug === 'payee') return;
    assert.notStrictEqual(a.emoji.replace(/️/g, ''), lab.emoji.replace(/️/g, ''), `${a.slug} has the same emoji`);
    if (i > mineAt) return;
    const min = STRICT.includes(a.slug) ? 20 : 14;
    for (const c of [a.color, a.color2]) for (const mine of [lab.color, lab.color2]) assert.ok(labDist(mine, c) >= min, `${mine} is ${labDist(mine, c).toFixed(1)} from ${a.slug}'s ${c}`);
  });
  // What the comment in lab.js says was measured.
  assert.ok([LAB.get('sniff').color, LAB.get('sniff').color2].some((c) => labDist(lab.color, c).toFixed(1) === '16.0'));
  assert.ok([LAB.get('tipout').color, LAB.get('tipout').color2].some((c) => labDist(lab.color2, c).toFixed(1) === '14.9'));
  assert.deepStrictEqual([ratio('#ffffff', lab.color).toFixed(2), ratio('#ffffff', lab.color2).toFixed(2)], ['15.23', '9.70']);
  assert.strictEqual(lab.features.length, 4);
  // The card's facts are the app's facts.
  assert.ok(lab.blurb.includes('under $2,000 for 2026 (it was $600 for 2025)') && C.YEARS[2026] === 200000 && C.YEARS[2025] === 60000);
  assert.ok(lab.blurb.includes(`(${C.dayWords(C.deadlines(2026).nec, true)})`), 'the card’s due date is the app’s');
  assert.ok(read('public/icon.svg').includes(lab.color) && read('public/manifest.webmanifest').includes(lab.color));
  // Targets.
  assert.match(css, /\.btn \{[^}]*min-height: 48px/); assert.match(css, /\.btn\.small \{[^}]*min-height: 44px/);
  assert.match(css, /\.tabbar button \{[^}]*min-height: 48px/); assert.match(css, /\.input \{[^}]*min-height: 48px/);
  assert.match(css, /\.link-btn \{[^}]*min-height: 44px/); assert.match(css, /\.item \{[^}]*min-height: 56px/);
  assert.match(css, /\.seg button \{[^}]*min-height: 44px/); assert.match(css, /\.rowbtn \{[^}]*min-height: 44px/);
  assert.match(css, /\.tick \{[^}]*width: 44px; height: 44px/); assert.match(css, /\.check \{[^}]*min-height: 48px/);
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
  for (const f of ['public/app.css', 'public/app.js', 'public/index.html', 'public/payee-core.js', 'public/payee-store.js', 'public/demo.js', 'public/sw.js', 'public/manifest.webmanifest', 'server.js', 'lib/books.js', 'lib/store.js', 'package.json', 'CLAUDE.md']) assert.ok(!/\bcookies?\b(?!')|\bbakers?\b|\bswaps?\b|snickerdoodle|dozen|\bvotes?\b|\brecipe/i.test(read(f).replace(/headers\.cookie|Set-Cookie|KEY_COOKIE|HttpOnly cookie|a cookie|the cookie|its cookie|\bCookie\b|cookie's|\.cookies/g, '').replace(/It is \*\*not a repeat\*\*[\s\S]*?\n\n/, '').replace(/Built 2026-12-11[\s\S]*?\n\n/, '')), `${f} still talks about the cookie swap`);
});

test('the page’s promises: no inline script, handler or style attribute anywhere; every script and style is this app’s own; the verify banner is wired; the worker keeps every file the page loads and never the API; every link key travels in a header, never in a URL', () => {
  const html = read('public/index.html');
  assert.ok(!/<script(?![^>]*\bsrc=)/i.test(html), 'an inline script');
  assert.ok(!/\son[a-z]+\s*=/i.test(html) && !/\sstyle\s*=/i.test(html) && !/<style/i.test(html));
  const srcs = [...html.matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]);
  assert.deepStrictEqual(srcs, ['payee-core.js', 'demo.js', 'payee-store.js', 'passkey-client.js', 'verify-banner.js', 'app.js']);
  assert.ok(html.includes('<script src="verify-banner.js" data-mount="api/auth" defer></script>'));
  for (const m of html.replace(/<!-- lab:og[\s\S]*?\/lab:og -->/, '').matchAll(/(?:href|src)="([^"]+)"/g)) assert.ok(!/^(https?:)?\/\//.test(m[1]) && !m[1].startsWith('/'), `${m[1]} is not relative`);
  const js = read('public/app.js');
  assert.ok(!/style\s*=|\.style\.|setAttribute\('style|\son[a-z]+=|innerHTML\s*=\s*[^;]*<script/i.test(js), 'the page writes a style or a handler');
  assert.ok(!/geolocation|getUserMedia|Notification|navigator\.contacts|eval\(|new Function/.test(js));
  assert.match(js, /navigator\.serviceWorker\.register\('sw\.js', \{ scope: '\.\/' \}\)/);
  assert.match(js, /var BASE = new URL\('\.', document\.baseURI\)\.pathname;/);
  assert.ok(!/fetch\(['"]\//.test(js), 'a URL that is not relative to BASE');
  // The one address the page links to that is not its own: the IRS's blank form.
  assert.deepStrictEqual([...js.matchAll(/https?:\/\/[^\s"'<)]+/g)].map((m) => m[0]), ['https://www.irs.gov/FormW9']);
  assert.ok(js.includes('target="_blank" rel="noopener noreferrer"'));
  // A link's key goes in a header; the link comes out of the address bar.
  assert.ok(js.includes("h[link.kind === 'r' ? 'X-Payee-Read' : 'X-Payee-Link'] = link.k;") && js.includes("history.replaceState(null, '', BASE + '#' + (link.kind === 'w' ? 'mine' : 'today'));"));
  assert.ok(!/api\/[rw]\/[^'"]*\+[^;]*\.k\b/.test(js), 'a key is never put in a URL');
  // A link opened in a tab that already has the page open fires popstate and then hashchange; the second must not drop the link's key while the book is loading.
  assert.ok(js.includes('state.opening = link.id;') && js.includes('if (state.opening) return;') && js.includes("state.opening = ''; state.link = link;"));
  assert.ok(js.indexOf('if (state.opening) return;') > js.indexOf('if (link) { enterLink(link); return; }') && js.indexOf('if (state.opening) return;') < js.indexOf('state.g = null; state.demo = null; state.link = null;'));
  const sw = read('public/sw.js');
  const shell = JSON.parse(/var SHELL = (\[[^\]]+\]);/.exec(sw)[1].replace(/'/g, '"'));
  for (const f of [...srcs, 'app.css', 'icon.svg', 'manifest.webmanifest']) assert.ok(shell.includes(f), `${f} is not kept for offline`);
  for (const f of shell.slice(1)) assert.ok(fs.existsSync(path.join(ROOT, 'public', f)), `${f} does not exist`);
  assert.ok(sw.includes("rel.indexOf('api/') === 0") && sw.includes("k.indexOf('payee-') === 0"));
  const man = JSON.parse(read('public/manifest.webmanifest'));
  assert.deepStrictEqual([man.start_url, man.scope, man.name], ['./', './', 'Payee']);
  // Every tab in the markup is one the store knows: four in the header, four in the pill.
  const tabs = [...html.matchAll(/data-act="tab" data-tab="([a-z]+)"/g)].map((m) => m[1]);
  assert.deepStrictEqual(tabs, [...S.TABS, ...S.TABS]);
  // Every data-act the page writes has a branch in the one click listener.
  const acts = new Set([...(html + js).matchAll(/data-act="([a-z0-9]+)"/g)].map((m) => m[1]));
  assert.ok(acts.size >= 28, String(acts.size));
  for (const a of acts) assert.ok(js.includes(`a === '${a}'`), `nothing handles data-act="${a}"`);
  // Every action the page sends is one the door knows - and the page sends them all.
  const core = read('public/payee-core.js');
  const sent = new Set([...js.matchAll(/\{ t: (?:pid \? 'edit' : 'add'|'([a-z0-9]+)')/g)].map((m) => m[1] || 'edit'));
  if (/pid \? 'edit' : 'add'/.test(js)) sent.add('add');
  assert.deepStrictEqual([...sent].sort(), ['add', 'answer', 'ask', 'details', 'edit', 'filed', 'import', 'rekey', 'relink', 'remove', 'w9']);
  for (const t of sent) assert.ok(core.includes(`case '${t}':`), `no rule for ${t}`);
  assert.strictEqual((core.match(/case '[a-z0-9]+': \{/g) || []).length, sent.size, 'a rule the page never uses');
  // Every class the page writes for this app exists in the stylesheet.
  const css = read('public/app.css');
  for (const c of ['now', 'inner', 'what', 'how', 'caution', 'meter', 'track', 'fill', 'tick', 'mk', 'row', 'chips', 'chip', 'fin', 'bow', 'who', 'addbar', 'big', 'ribbon', 'steps', 'first', 'seg', 'two', 'empty', 'quietline', 'amt', 'rowbtn', 'said', 'rules', 'preview', 'moneyin', 'count', 'stack', 'check', 'hint', 'noprint', 'warn']) assert.ok(new RegExp(`\\.${c}[ .{:,\\[]`).test(css), `.${c} has no style`);
  // The filed tick is a real button that says what it will do.
  assert.ok(js.includes('class="tick" type="button" data-act="filed"') && js.includes("'filed - tap to undo' : 'mark as filed'"));
  // No field anywhere for a tax number, an address, an email or a phone.
  const names = new Set([...js.matchAll(/name="([a-z]+)"/g)].map((m) => m[1]));
  assert.deepStrictEqual([...names].sort(), ['email', 'name', 'note', 'password', 'sent', 'text', 'title']);
  assert.deepStrictEqual([...new Set([...js.matchAll(/(?:moneyField|selectHtml|segHtml)\('([a-z]+)'/g)].map((m) => m[1]))].sort(), ['card', 'direct', 'ent', 'how', 'kind', 'match', 'year']);
  assert.ok(!/\b(ssn|tin|ein|taxid|address|phone|routing)\b/i.test([...js.matchAll(/(?:name|id)="([^"]+)"/g)].map((m) => m[1]).join(' ')));
});

test('the copy and the switches: no model is called and none is claimed; the page says what is kept, that it is not tax advice, that it files nothing and that a tax number never goes in; PAYEE_MEMORY is refused on Cloud Run', () => {
  const server = read('server.js');
  assert.ok(!/anthropic|messages\.create|LAB_AI_GUARD|requireBudget/i.test(server.replace(/\/\/.*$/gm, '')), 'Payee calls no model');
  const pkg = JSON.parse(read('package.json'));
  assert.deepStrictEqual(Object.keys(pkg.dependencies).sort(), ['@google-cloud/firestore', '@simplewebauthn/server', 'express']);
  assert.match(pkg.scripts.test, /REQUIRE_VERIFIED_FOR_FREE_AI=0/);
  assert.strictEqual(pkg.name, 'payee');
  const js = read('public/app.js');
  assert.ok(!/\bAI\b|Claude|\bsmart\b|optimal|generated/i.test(js.replace(/\/\*[\s\S]*?\*\//, '')), 'the page claims no AI');
  for (const line of ['It never asks for a tax number, an address, an email or a bank detail - and refuses one typed by mistake.', 'It is not tax advice, and it does not know your state’s rules', 'A change needs a signal - changes are not saved up for later.', 'Nothing is sent to anyone - you send every link yourself.', 'Payee does not file anything', 'Don’t type your tax number here.', 'An example with a made-up bakery', 'Their word, not a W-9.', 'A list with one in it is refused whole.', 'nothing about anyone else', 'amounts are replaced, never added twice', 'Paste the whole year, not one month.']) assert.ok(js.includes(line), `the page does not say: ${line}`);
  assert.ok(js.includes(' days deletes itself') && C.LIMITS.keepDays === 200);
  // The page never says "you must" or "you don't need to" as its own judgement without the rule beside it: every verdict carries a why.
  assert.ok(js.includes("esc(v.why)") && js.includes('esc(r.v.why)'));
  const r = spawnSync(process.execPath, ['-e', "require('./lib/store')"], { cwd: ROOT, env: { ...process.env, PAYEE_MEMORY: '1', K_SERVICE: 'challenge' }, encoding: 'utf8' });
  assert.notStrictEqual(r.status, 0); assert.match(r.stderr, /refused on Cloud Run/);
  const md = read('CLAUDE.md');
  for (const word of ['business', 'No model', 'payee_k', 'books/<id>', 'X-Payee-Link', 'X-Payee-Read', 'Not built', 'verdict', 'Chaser', '$2,000', 'not tax advice', 'parseLines']) assert.ok(md.includes(word), `CLAUDE.md does not mention ${word}`);
  assert.ok(!/claude\.ai\/code\/session|Claude-Session/.test(md));
  assert.ok(!md.includes(AT), 'no address in the notes');
  // No file in the app carries anything shaped like a tax number.
  for (const f of ['public/app.js', 'public/payee-core.js', 'public/demo.js', 'server.js', 'lib/books.js', 'CLAUDE.md', 'test/run.js', 'public/index.html']) assert.ok(!C.tinLike(read(f).replace(/\b\d{13}\b/g, '')), `${f} carries a nine-digit number`);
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
// The server stands on the afternoon of Friday, December 11, 2026.
let tick = 0;
clock.now = () => NOW + (++tick);
const NEW = (over) => ({ name: 'Ada', title: 'Maple Street Bakery', year: 2026, ...(over || {}) });
async function start(over, host) {
  host = host || client();
  const r = await host('POST', '/api/books', NEW(over));
  assert.strictEqual(r.status, 200, r.text);
  return { host, id: r.data.id, g: r.data.g };
}
const actOn = (bk, action) => bk.host('POST', `/api/h/${bk.id}/act`, { action });
const viewOf = async (bk) => (await bk.host('GET', `/api/h/${bk.id}`)).data.g;
const GONE = 'This book isn’t here any more. It may have been deleted, or the link was replaced.';
/** A phone that opened one payee's own link. */
function payee(bk, pid, k) {
  const c = client();
  const h = () => ({ 'X-Payee-Link': k });
  return { c, get: (q) => c('GET', `/api/w/${bk.id}/${pid}${q || ''}`, undefined, h()), act: (action) => c('POST', `/api/w/${bk.id}/${pid}/act`, { action }, h()) };
}
/** A phone that opened the read-only link. */
function accountant(bk, k) {
  const c = client();
  const h = () => ({ 'X-Payee-Read': k });
  return { c, get: (q) => c('GET', `/api/r/${bk.id}${q || ''}`, undefined, h()), act: (action) => c('POST', `/api/r/${bk.id}/act`, { action }, h()) };
}
/** Ada's book with Dana, Sam, Pixel & Ink and Juno on it. */
async function book() {
  const bk = await start();
  const r = await actOn(bk, { t: 'import', rows: C.parseLines('Dana Ortiz, 4200, check\nSam Okafor, 3100\nPixel & Ink Design Inc, 6400\nJuno Reyes, 1650').rows });
  assert.deepStrictEqual([r.status, r.data.added, r.data.changed], [200, 4, 0], r.text);
  const g = r.data.g, by = {};
  for (const [pid, p] of Object.entries(g.payees)) by[p.name.split(' ')[0].toLowerCase()] = { pid, k: p.k };
  return { bk, g, by };
}

test('signed out: the page, its headers and the health check answer; nothing needs an account; an unknown API path is a 404 in JSON', async () => {
  const c = client();
  const page = await c('GET', '/');
  assert.strictEqual(page.status, 200); assert.match(page.text, /<title>Payee - 1099s, sorted before January<\/title>/);
  assert.match(page.headers.get('content-security-policy'), /script-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors/);
  assert.strictEqual(page.headers.get('x-content-type-options'), 'nosniff'); assert.strictEqual(page.headers.get('referrer-policy'), 'no-referrer');
  assert.deepStrictEqual((await c('GET', '/api/health')).data, { ok: true, store: 'memory' });
  assert.deepStrictEqual((await c('GET', '/api/me')).data, { signedIn: false });
  const sw = await c('GET', '/sw.js'); assert.strictEqual(sw.headers.get('cache-control'), 'no-cache');
  for (const f of ['app.js', 'app.css', 'payee-core.js', 'payee-store.js', 'demo.js', 'icon.svg', 'manifest.webmanifest', 'verify-banner.js', 'passkey-client.js']) assert.strictEqual((await c('GET', `/${f}`)).status, 200, f);
  assert.strictEqual((await c('GET', '/some/deep/link')).status, 200, 'the page answers for any path of its own');
  const nope = await c('GET', '/api/nope'); assert.deepStrictEqual([nope.status, nope.data], [404, { error: 'Not found.' }]);
  assert.strictEqual((await c('GET', '/api/mine')).status, 401);
  assert.ok(Object.keys(c.cookies).every((k) => k !== 'payee_k'), 'looking sets no key');
});

test('writes come from this page: another site’s request is a 403, a form post a 415 - before anything is read', async () => {
  const c = client();
  const cross = await c('POST', '/api/books', NEW(), { 'Sec-Fetch-Site': 'cross-site' });
  assert.deepStrictEqual([cross.status, cross.data.error], [403, 'That came from another site.']);
  assert.strictEqual((await c('POST', '/api/books', NEW(), { Origin: 'https://evil.example' })).status, 403);
  assert.strictEqual((await c('POST', '/api/books', NEW(), { 'Sec-Fetch-Site': 'same-site' })).status, 403, 'a sibling subdomain is another site');
  const form = await c('POST', '/api/books', 'name=Ada', { 'Content-Type': 'application/x-www-form-urlencoded' });
  assert.strictEqual(form.status, 415);
  const { bk, by } = await book();
  assert.strictEqual((await bk.host('POST', `/api/h/${bk.id}/act`, { action: { t: 'remove', pid: by.dana.pid } }, { 'Sec-Fetch-Site': 'cross-site' })).status, 403);
  assert.strictEqual((await bk.host('DELETE', `/api/h/${bk.id}`, undefined, { Origin: 'https://evil.example' })).status, 403);
  const p = payee(bk, by.sam.pid, by.sam.k);
  assert.strictEqual((await p.c('POST', `/api/w/${bk.id}/${by.sam.pid}/act`, { action: { t: 'answer', sent: true } }, { 'X-Payee-Link': by.sam.k, 'Sec-Fetch-Site': 'cross-site' })).status, 403);
  assert.strictEqual(Object.keys((await viewOf(bk)).payees).length, 4, 'nothing was changed');
  assert.strictEqual((await c('POST', '/api/books', NEW(), { 'Sec-Fetch-Site': 'same-origin', Origin: base.replace(/\/payee$/, '') })).status, 200);
});

test('starting a book: no account, a first name, the business and the year; the key is an HttpOnly cookie on this app’s path, given only once everything was accepted; a posted host, link, version or payees is ignored', async () => {
  const c = client();
  const bad = await c('POST', '/api/books', NEW({ name: '' }));
  assert.deepStrictEqual([bad.status, bad.data.error], [400, 'Type your first name.']);
  const tin = await c('POST', '/api/books', NEW({ title: `Bakery ${EIN}` }));
  assert.strictEqual(tin.status, 400); assert.match(tin.data.error, /tax number/);
  assert.ok(!('payee_k' in c.cookies), 'a refused start hands out no key');
  const r = await c('POST', '/api/books', NEW({ host: { name: 'Eve', keyHash: 'x', owner: 'y' }, share: 'k'.repeat(22), v: 99, payees: { [DANA]: { name: 'Planted', direct: 5 } }, id: 'AAAAbbbbCCCCdddd', year: 2031 }));
  assert.strictEqual(r.status, 200);
  const g = r.data.g;
  assert.deepStrictEqual([g.role, g.title, g.year, g.host, g.payees, g.t, C.isBookId(r.data.id), r.data.id !== 'AAAAbbbbCCCCdddd', C.isKey(g.share), g.share !== 'k'.repeat(22)], ['host', 'Maple Street Bakery', 2026, { name: 'Ada' }, {}, '1', true, true, true, true]);
  const set = r.set.find((x) => x.startsWith('payee_k='));
  assert.match(set, /^payee_k=[A-Za-z0-9_-]{22}; Path=\/payee\/; Max-Age=34560000; SameSite=Lax; HttpOnly$/);
  assert.strictEqual(r.headers.get('cache-control'), 'no-store');
  const again = await c('POST', '/api/books', NEW({ title: 'Second' }));
  assert.ok(!again.set.some((x) => x.startsWith('payee_k=')), 'the same browser keeps its key');
  const same = await c('GET', `/api/h/${r.data.id}?since=${g.t}`);
  assert.deepStrictEqual(same.data, { same: true, t: '1' });
  assert.strictEqual(same.headers.get('cache-control'), 'no-store'); assert.strictEqual(same.headers.get('x-robots-tag'), 'noindex, nofollow');
  assert.deepStrictEqual(Object.keys((await c('GET', `/api/h/${r.data.id}?since=0`)).data), ['g']);
  assert.strictEqual((await c('POST', '/api/books', NEW({ year: 2025 }))).data.g.year, 2025);
});

test('a book over HTTP: paste the year, each payee gets an answer; the ask is noted; Sam opens his own link, says the amount is wrong and that his W-9 is sent; Ada sees it, ticks the W-9 off; the accountant reads the book and ticks the form filed', async () => {
  const { bk, g, by } = await book();
  const s0 = C.state(g, TODAY);
  assert.deepStrictEqual(s0.rows.map((r) => [r.name, r.v.is]), [['Dana Ortiz', 'pending'], ['Juno Reyes', 'under'], ['Pixel & Ink Design Inc', 'pending'], ['Sam Okafor', 'pending']]);
  let r = await actOn(bk, { t: 'edit', pid: by.pixel.pid, name: 'Pixel & Ink Design Inc', kind: 'services', ent: 'scorp', direct: 640000, card: 0 });
  assert.strictEqual(r.status, 200);
  r = await actOn(bk, { t: 'ask', pid: by.sam.pid });
  assert.deepStrictEqual([r.data.g.payees[by.sam.pid].w9, r.data.g.payees[by.sam.pid].asks, r.data.g.payees[by.sam.pid].askedOn], ['asked', 1, TODAY]);
  const sam = payee(bk, by.sam.pid, by.sam.k);
  const mine = await sam.get();
  assert.deepStrictEqual([mine.status, mine.data.g.role, mine.data.g.p.name, mine.data.g.p.direct, mine.data.g.p.w9, mine.data.g.p.expect, mine.data.g.title, mine.data.g.host], [200, 'payee', 'Sam Okafor', 310000, 'asked', 'NEC', 'Maple Street Bakery', { name: 'Ada' }]);
  assert.strictEqual(mine.headers.get('cache-control'), 'no-store'); assert.strictEqual(mine.headers.get('x-robots-tag'), 'noindex, nofollow');
  for (const hidden of ['Dana', 'Pixel', 'Juno', by.dana.k, g.share, by.sam.k]) assert.ok(!mine.text.includes(hidden), `Sam is sent ${hidden}`);
  const tin = await sam.act({ t: 'answer', ent: 'individual', sent: true, how: 'email', match: 'no', note: SSN });
  assert.deepStrictEqual([tin.status, tin.data.error], [400, `Your note: ${C.NO_TIN}`]);
  const ans = await sam.act({ t: 'answer', ent: 'individual', sent: true, how: 'email', match: 'no', note: 'I have $3,400' });
  assert.deepStrictEqual([ans.status, ans.data.g.p.w9, ans.data.g.p.said.match, Object.keys(ans.data).sort()], [200, 'sent', 'no', ['g']]);
  const seen = await bk.host('GET', `/api/h/${bk.id}?since=${r.data.g.t}`);
  const st = C.state(seen.data.g, TODAY), row = st.rows.find((x) => x.pid === by.sam.pid);
  assert.deepStrictEqual([row.step, row.flag, row.v.is, row.entFrom, row.said.note, st.flags.length], ['sent', true, 'form', 'them', 'I have $3,400', 1]);
  r = await actOn(bk, { t: 'w9', pid: by.sam.pid, to: 'have' });
  assert.strictEqual(C.state(r.data.g, TODAY).ready.length, 1);
  const acct = accountant(bk, g.share);
  const read1 = await acct.get();
  assert.deepStrictEqual([read1.status, read1.data.g.role, Object.keys(read1.data.g.payees).length, 'share' in read1.data.g], [200, 'reader', 4, false]);
  for (const k of [by.sam.k, by.dana.k, g.share]) assert.ok(!read1.text.includes(k), 'the accountant is sent a key');
  const filed = await acct.act({ t: 'filed', pid: by.sam.pid, on: true });
  assert.deepStrictEqual([filed.status, filed.data.g.payees[by.sam.pid].filed, filed.data.g.role], [200, true, 'reader']);
  assert.strictEqual((await viewOf(bk)).payees[by.sam.pid].filed, true);
  assert.strictEqual((await sam.get()).data.g.p.w9, 'have');
  // Pasting the year again doubles nothing.
  r = await actOn(bk, { t: 'import', rows: C.parseLines('Dana Ortiz, 4200, check\nSam Okafor, 3400\nNora Bell, 2250').rows });
  assert.deepStrictEqual([r.data.added, r.data.changed, r.data.g.payees[by.sam.pid].direct, r.data.g.payees[by.dana.pid].direct, Object.keys(r.data.g.payees).length], [1, 1, 340000, 420000, 5]);
  const one = await actOn(bk, { t: 'add', name: 'Hale & Finch Law Office', kind: 'legal', ent: 'ccorp', direct: 250000 });
  assert.ok(C.isPid(one.data.made) && C.isKey(one.data.g.payees[one.data.made].k));
});

test('the read-only link reads the book and ticks a form filed - nothing else; a payee’s link answers for its own row - nothing else; each key opens only its own door', async () => {
  const { bk, g, by } = await book();
  const acct = accountant(bk, g.share), sam = payee(bk, by.sam.pid, by.sam.k);
  for (const action of [{ t: 'add', name: 'X Y', direct: 5 }, { t: 'import', rows: [{ name: 'X Y', direct: 5 }] }, { t: 'edit', pid: by.dana.pid, name: 'X', direct: 1 }, { t: 'w9', pid: by.dana.pid, to: 'have' }, { t: 'ask', pid: by.dana.pid }, { t: 'remove', pid: by.dana.pid }, { t: 'details', title: 'Mine now' }, { t: 'relink' }, { t: 'rekey', pid: by.dana.pid }]) {
    for (const who of [acct, sam]) { const r = await who.act(action); assert.deepStrictEqual([r.status, r.data.error], [403, 'Only whoever started the book can do that.'], JSON.stringify(action)); }
  }
  assert.strictEqual((await acct.act({ t: 'answer', sent: true })).status, 403);
  assert.strictEqual((await sam.act({ t: 'filed', pid: by.sam.pid, on: true })).status, 403);
  assert.strictEqual((await acct.c('DELETE', `/api/r/${bk.id}`, undefined, { 'X-Payee-Read': g.share })).status, 404, 'there is no route to delete from a link');
  // Each key, at each door.
  const tries = [
    ['GET', `/api/r/${bk.id}`, { 'X-Payee-Read': by.sam.k }], ['GET', `/api/r/${bk.id}`, { 'X-Payee-Link': g.share }], ['GET', `/api/r/${bk.id}`, {}],
    ['GET', `/api/w/${bk.id}/${by.sam.pid}`, { 'X-Payee-Link': by.dana.k }], ['GET', `/api/w/${bk.id}/${by.dana.pid}`, { 'X-Payee-Link': by.sam.k }], ['GET', `/api/w/${bk.id}/${by.sam.pid}`, { 'X-Payee-Link': g.share }],
    ['GET', `/api/w/${bk.id}/${by.sam.pid}`, { 'X-Payee-Read': by.sam.k }], ['GET', `/api/w/${bk.id}/${by.sam.pid}`, {}], ['GET', `/api/w/${bk.id}/__proto__`, { 'X-Payee-Link': by.sam.k }],
    ['GET', `/api/h/${bk.id}`, { 'X-Payee-Read': g.share }], ['GET', `/api/h/${bk.id}`, { 'X-Payee-Link': by.sam.k }],
  ];
  for (const [m, p, h] of tries) { const r = await client()(m, p, undefined, h); assert.deepStrictEqual([r.status, r.data.error], [404, GONE], `${p} ${JSON.stringify(h)}`); }
  // A key in the address is not read.
  assert.strictEqual((await client()('GET', `/api/r/${bk.id}?k=${g.share}`)).status, 404);
  // Replacing a link stops the old one at once; the others stand.
  const re = await actOn(bk, { t: 'rekey', pid: by.sam.pid });
  const k2 = re.data.g.payees[by.sam.pid].k;
  assert.ok(C.isKey(k2) && k2 !== by.sam.k);
  assert.deepStrictEqual([(await sam.get()).status, (await payee(bk, by.sam.pid, k2).get()).status, (await payee(bk, by.dana.pid, by.dana.k).get()).status, (await acct.get()).status], [404, 200, 200, 200]);
  const rl = await actOn(bk, { t: 'relink' });
  assert.deepStrictEqual([(await acct.get()).status, (await accountant(bk, rl.data.g.share).get()).status, (await payee(bk, by.dana.pid, by.dana.k).get()).status], [404, 200, 200]);
  // A payee taken off the list: their link reads the same 404.
  await actOn(bk, { t: 'remove', pid: by.dana.pid });
  const off = await payee(bk, by.dana.pid, by.dana.k).get();
  assert.deepStrictEqual([off.status, off.data.error], [404, GONE]);
});

test('many taps at once: twenty phones add the same payee and one is on the list; twenty different payees at once are all there, each with a key of its own; an answer sent twenty times is written once', async () => {
  const bk = await start();
  const same = await Promise.all(Array.from({ length: 20 }, () => actOn(bk, { t: 'add', name: 'Dana Ortiz', direct: 420000 })));
  assert.deepStrictEqual([same.filter((r) => r.status === 200).length, same.filter((r) => r.status === 409).length], [1, 19]);
  const many = await Promise.all(Array.from({ length: 20 }, (_, i) => actOn(bk, { t: 'add', name: `Contractor ${String.fromCharCode(65 + i)}`, direct: 250000 })));
  assert.ok(many.every((r) => r.status === 200));
  const g = await viewOf(bk);
  assert.strictEqual(Object.keys(g.payees).length, 21);
  assert.strictEqual(new Set(Object.values(g.payees).map((p) => p.k)).size, 21);
  assert.strictEqual(g.t, '22', 'one version a change, none lost');
  const [pid, p] = Object.entries(g.payees)[0];
  const who = payee(bk, pid, p.k);
  const answers = await Promise.all(Array.from({ length: 20 }, () => who.act({ t: 'answer', ent: 'individual', sent: true, how: 'hand', match: 'yes', note: '' })));
  assert.ok(answers.every((r) => r.status === 200));
  assert.strictEqual((await viewOf(bk)).t, '23');
});

test('only whoever started it runs it: a stranger - with no cookie, another book’s cookie or a made-up one - gets the same 404 for reading, changing and deleting', async () => {
  const { bk } = await book();
  const other = await start();
  const forged = client(); forged.cookies.payee_k = 'x'.repeat(22);
  for (const who of [client(), other.host, forged]) {
    for (const [m, p, b] of [['GET', `/api/h/${bk.id}`], ['POST', `/api/h/${bk.id}/act`, { action: { t: 'details', title: 'Mine now' } }], ['DELETE', `/api/h/${bk.id}`], ['POST', `/api/h/${bk.id}/keep`, {}]]) {
      const r = await who(m, p, b);
      assert.ok(r.status === 404 || (p.endsWith('/keep') && r.status === 401), `${m} ${p} -> ${r.status}`);
      if (r.status === 404) assert.strictEqual(r.data.error, GONE);
    }
  }
  assert.strictEqual((await viewOf(bk)).title, 'Maple Street Bakery');
});

test('the same 404, word for word, for an id that never was, a malformed one, one that is not yours and one that expired - and the read that finds an expired one deletes it; the starter deletes one at once and every link dies with it', async () => {
  const c = client();
  for (const id of ['AAAAbbbbCCCCdddd', 'short', '__proto__', 'a'.repeat(200), '%00', 'AAAAbbbbCCCCddd.']) { const r = await c('GET', `/api/h/${encodeURIComponent(id)}`); assert.deepStrictEqual([r.status, r.data], [404, { error: GONE, code: 'gone' }], id); }
  const old = await start();
  const doc = await store.get('books', old.id);
  const { id: _i, ...body } = doc;
  await store.set('books', old.id, { ...body, updatedAt: new Date(NOW - 201 * DAY).toISOString() });
  const gone = await old.host('GET', `/api/h/${old.id}`);
  assert.deepStrictEqual([gone.status, gone.data.error], [404, GONE]);
  assert.strictEqual(await store.get('books', old.id), null, 'the read that found it deleted it');
  const fresh = await start();
  const d2 = await store.get('books', fresh.id);
  const { id: _j, ...b2 } = d2;
  await store.set('books', fresh.id, { ...b2, updatedAt: new Date(NOW - 199 * DAY).toISOString() });
  assert.strictEqual((await fresh.host('GET', `/api/h/${fresh.id}`)).status, 200);
  const { bk, g, by } = await book();
  assert.deepStrictEqual((await bk.host('DELETE', `/api/h/${bk.id}`)).data, { ok: true });
  assert.strictEqual(await store.get('books', bk.id), null);
  for (const r of [await bk.host('GET', `/api/h/${bk.id}`), await accountant(bk, g.share).get(), await payee(bk, by.sam.pid, by.sam.k).get()]) assert.deepStrictEqual([r.status, r.data.error], [404, GONE]);
});

test('the limiters: thirty different wrong ids or keys from one address and even a right one waits; the same dead link asked again and again is not guessing; ten new books an hour from one address', async () => {
  const { bk, g } = await book();
  const guesser = client();
  for (let i = 0; i < LIMITS.missesPerIp; i++) assert.strictEqual((await guesser('GET', `/api/r/${bk.id}`, undefined, { 'X-Payee-Read': `${String(i).padStart(4, '0')}${'x'.repeat(18)}` })).status, 404);
  const blocked = await guesser('GET', `/api/r/${bk.id}`, undefined, { 'X-Payee-Read': g.share });
  assert.deepStrictEqual([blocked.status, blocked.data.error], [429, 'Too many wrong links from here. Try again in a few minutes.']);
  assert.strictEqual((await accountant(bk, g.share).get()).status, 200, 'another address is not held up');
  const stale = client();
  for (let i = 0; i < LIMITS.missesPerIp + 5; i++) assert.strictEqual((await stale('GET', '/api/h/AAAAbbbbCCCCdddd')).status, 404, 'the same dead id is one miss');
  const maker = client();
  for (let i = 0; i < LIMITS.booksPerIp; i++) assert.strictEqual((await maker('POST', '/api/books', NEW())).status, 200);
  const eleventh = await maker('POST', '/api/books', NEW());
  assert.deepStrictEqual([eleventh.status, eleventh.data.error], [429, 'That’s 10 books from here this hour. Try again later.']);
  assert.deepStrictEqual([LIMITS.writesPerBook, LIMITS.writesPerIp, LIMITS.kept, LIMITS.missesPerIp], [400, 900, 30, 30]);
});

test('hostile input: a huge body is a 413, broken JSON a 400, markup never comes back, a tax number is refused wherever it is typed, and ids that look like object keys are just refused', async () => {
  const { bk, by } = await book();
  const big = await actOn(bk, { t: 'add', name: 'x'.repeat(80000), direct: 1 });
  assert.deepStrictEqual([big.status, big.data.error], [413, 'That is too much to send at once.']);
  const broken = await bk.host('POST', `/api/h/${bk.id}/act`, '{"action": ');
  assert.deepStrictEqual([broken.status, broken.data.error], [400, 'That request could not be read.']);
  const before = (await viewOf(bk)).t;
  for (const action of [null, 'add', 7, [], { t: '__proto__' }, { t: 'constructor' }, { t: 'edit', pid: '__proto__', name: 'x' }, { t: 'remove', pid: 'constructor' }, { t: 'w9', pid: { length: 17 }, to: 'have' }, { t: 'w9', pid: by.dana.pid, to: '__proto__' }, { t: 'add', name: '<img src=x onerror=alert(1)>', direct: 5 }, { t: 'add', name: `pay${AT}example.com`, direct: 5 }, { t: 'add', name: `Sam ${SSN}`, direct: 5 }, { t: 'add', name: 'Sam Two', direct: 5, note: EIN }, { t: 'add', name: 'Sam Two', direct: '500' }, { t: 'add', name: 'Sam Two', direct: 1e12 }, { t: 'add', name: { toString: 1 }, direct: 5 }, { t: 'import', rows: [{ name: `X ${NINE}`, direct: 5 }] }, { t: 'import', rows: { length: 2 } }, { t: 'details', title: '<script>alert(1)</script>' }, { t: 'details', title: `Bakery ${SSN}` }, { t: 'filed', pid: 'toString', on: true }, { t: 'rekey', pid: 'hasOwnProperty' }]) {
    const r = await actOn(bk, action);
    assert.ok([400, 404].includes(r.status), `${JSON.stringify(action)} -> ${r.status}`);
  }
  assert.strictEqual((await viewOf(bk)).t, before, 'nothing refused was half-written');
  const r = await actOn(bk, { t: 'add', name: `Nora${RLO} Bell${ZW}`, kind: 'toString', ent: 'constructor', direct: 500000, note: { a: 1 } });
  const made = r.data.g.payees[r.data.made];
  assert.deepStrictEqual([r.status, made.name, made.kind, made.ent, made.note], [200, 'Nora Bell', 'services', 'unknown', '']);
  assert.ok(!JSON.stringify(await viewOf(bk)).includes('<'));
  assert.ok(!store._dump().includes(SSN) && !store._dump().includes(EIN) && !store._dump().includes(NINE), 'a tax number reached the store');
  assert.deepStrictEqual({}.polluted, undefined);
});

test('signed in (free): the starter keeps a book on their account and opens it as the starter on another phone; nothing is filed under the account id or the email', async () => {
  const { bk } = await book();
  await register('ada', bk.host);
  assert.deepStrictEqual((await bk.host('GET', '/api/me')).data, { signedIn: true, email: mail('ada'), keep: true });
  const t0 = (await viewOf(bk)).t;
  assert.deepStrictEqual((await bk.host('POST', `/api/h/${bk.id}/keep`, {})).data, { ok: true });
  const phone2 = client();
  assert.strictEqual((await phone2('POST', '/api/auth/login', { email: mail('ada'), password: 'a long enough password' })).status, 200);
  assert.deepStrictEqual((await phone2('GET', '/api/mine')).data.list.map((x) => [x.id, x.title]), [[bk.id, 'Maple Street Bakery']]);
  const g = (await phone2('GET', `/api/h/${bk.id}`)).data.g;
  assert.deepStrictEqual([g.role, Object.keys(g.payees).length, C.isKey(g.share)], ['host', 4, true]);
  assert.strictEqual(g.t, t0, 'keeping it changed nothing anyone is shown');
  assert.strictEqual((await phone2('POST', `/api/h/${bk.id}/act`, { action: { t: 'add', name: 'Nora Bell', direct: 225000 } })).status, 200);
  const eve = await register('eve');
  assert.strictEqual((await eve('GET', `/api/h/${bk.id}`)).status, 404);
  assert.strictEqual((await eve('POST', `/api/h/${bk.id}/keep`, {})).status, 404);
  assert.deepStrictEqual((await eve('GET', '/api/mine')).data.list, []);
  const dump = store._dump();
  assert.ok(!dump.includes(mail('ada')) && !dump.includes('ada%40') && !dump.includes(Buffer.from(mail('ada')).toString('base64url')), 'the email (or the id made from it) is in the app’s own store');
  assert.deepStrictEqual((await phone2('DELETE', `/api/mine/${bk.id}`)).data, { ok: true });
  assert.deepStrictEqual((await phone2('GET', '/api/mine')).data.list, []);
  assert.strictEqual((await phone2('DELETE', '/api/mine/nope')).status, 400);
  await bk.host('POST', `/api/h/${bk.id}/keep`, {});
  await bk.host('DELETE', `/api/h/${bk.id}`);
  assert.deepStrictEqual((await bk.host('GET', '/api/mine')).data.list, []);
});

test('what the store holds: books and the accounts’ lists of them - and in them no browser key, no account id, no email address and nothing shaped like a tax number; a payee holds only the fields the rules know', async () => {
  const { bk, g, by } = await book();
  await register('host2', bk.host);
  await bk.host('POST', `/api/h/${bk.id}/keep`, {});
  await actOn(bk, { t: 'ask', pid: by.sam.pid });
  await payee(bk, by.sam.pid, by.sam.k).act({ t: 'answer', ent: 'individual', sent: true, how: 'email', match: 'yes', note: 'ok' });
  await actOn(bk, { t: 'w9', pid: by.dana.pid, to: 'have' }); await actOn(bk, { t: 'filed', pid: by.dana.pid, on: true });
  const all = JSON.parse(store._dump());
  assert.deepStrictEqual(all.map((c) => c[0]).sort(), ['books', 'mine']);
  const dump = store._dump();
  assert.ok(!dump.includes(bk.host.cookies.payee_k), 'a browser key is stored');
  assert.ok(!dump.includes(AT) && !dump.includes('example.com'));
  const doc = await store.get('books', bk.id);
  assert.deepStrictEqual(Object.keys(doc).sort(), ['createdAt', 'host', 'id', 'payees', 'share', 'title', 'updatedAt', 'v', 'year']);
  assert.deepStrictEqual(Object.keys(doc.host).sort(), ['keyHash', 'name', 'owner']);
  assert.strictEqual(doc.host.keyHash, G.tagOf(bk.host.cookies.payee_k, bk.id));
  assert.notStrictEqual(G.tagOf(bk.host.cookies.payee_k, 'AAAAbbbbCCCCdddd'), doc.host.keyHash, 'a different hash in every book');
  assert.ok(Object.keys(doc.payees).every(C.isPid));
  for (const p of Object.values(doc.payees)) for (const text of [p.name, p.note, p.said ? p.said.note : '']) assert.ok(!C.tinLike(text), 'something shaped like a tax number is stored');
  for (const p of Object.values(doc.payees)) assert.ok(Object.keys(p).every((x) => ['name', 'kind', 'ent', 'direct', 'card', 'note', 'w9', 'asks', 'askedOn', 'filed', 'said', 'k', 'at'].includes(x)), Object.keys(p).join(' '));
  assert.deepStrictEqual(Object.keys(doc.payees[by.sam.pid].said).sort(), ['at', 'ent', 'how', 'match', 'note', 'sent']);
  assert.deepStrictEqual([doc.payees[by.sam.pid].k, doc.share], [by.sam.k, g.share], 'the link keys are kept as they are, so the starter can show a link again');
  const mineDocs = all.find((c) => c[0] === 'mine')[1].map((x) => x[1]);
  assert.deepStrictEqual(Object.keys(mineDocs.find((x) => x.s && x.s[bk.id])).sort(), ['owner', 's', 'updatedAt']);
  assert.ok(identityStore);
});

/* ---------------- run ---------------- */

(async () => {
  const hostApp = express();
  hostApp.set('trust proxy', 1);
  hostApp.use('/payee', app);
  const server = http.createServer(hostApp).listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/payee`;
  let failed = 0;
  for (const t of tests) {
    try { await t.fn(); console.log(`  ok  ${t.name}`); } catch (err) { failed++; console.log(`  FAIL ${t.name}\n       ${err.stack.split('\n').slice(0, 8).join('\n       ')}`); }
  }
  server.close();
  console.log(`\n${tests.length - failed}/${tests.length} passed`);
  process.exit(failed ? 1 : 0);
})();
