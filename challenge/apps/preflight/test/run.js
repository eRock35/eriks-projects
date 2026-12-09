// The rules first (text, money, days, check digits, every NACHA rule, the
// XML reader and every pain.001 rule, the examples, the hand-off slip, an
// answer, the storage module), then the look, the page's promises and the
// copy, then end to end against the memory store:
//   PREFLIGHT_MEMORY=1 node test/run.js   (or `npm test`)
//
// The HTTP half drives the real Express app mounted under /preflight, the
// way the lab mounts it, so the key cookie's path, the parser and the
// limiters run as deployed. Every company, person, routing number and
// account number here is made up.

const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const path = require('path');
const { spawnSync } = require('child_process');
const express = require('express');

if (process.env.PREFLIGHT_MEMORY !== '1') {
  console.error('run with PREFLIGHT_MEMORY=1');
  process.exit(1);
}

const { app, store, identityStore, LIMITS } = require('../server');
const C = require('../public/preflight-core');
const D = require('../public/demo');
const S = require('../public/preflight-store');
const G = require('../lib/slips');

const ROOT = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const tests = [];
const test = (name, fn) => tests.push({ name, fn });
const AT = String.fromCharCode(64);
const ch = (n) => String.fromCharCode(n);
const BOM = ch(0xFEFF), RLO = ch(0x202E), ZW = ch(0x200B), E_ACUTE = ch(0xE9), U_UML = ch(0xFC);
const PHONE = ['555', '201', '3344'].join(' ');
const DAY = 86400000;
const TODAY = '2026-12-09';
const throwsWith = (fn, status, re) => assert.throws(fn, (e) => { assert.strictEqual(e.status, status, e.message); assert.ok(e.expose); if (re) assert.match(e.message, re); return true; });
const sha = (text) => crypto.createHash('sha256').update(Buffer.from(text, 'utf8')).digest('hex');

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

/* A small file built by hand for the rules: two batches.
 *   line 1 file header        7 batch 2 header (CCD, 200)
 *   2 batch 1 header (PPD)    8 a credit with an addenda record
 *   3-5 three credits         9 its addenda record
 *   6 batch 1 control        10 a debit   11 batch 2 control   12 file control */
const spec = () => ({
  dest: D.BANK, origin: '1234567890', destName: 'HARBOR STATE BANK', originName: 'TIDEWATER BOOKS', date: '261209',
  batches: [
    { svc: '220', company: 'TIDEWATER BOOKS', id: '1234567890', sec: 'PPD', desc: 'PAYROLL', eff: '261211', odfi: D.ODFI, entries: [
      { tc: '22', rt: D.RT[0], acct: '900800700601', cents: 125000, name: 'NORA OKORO' },
      { tc: '22', rt: D.RT[1], acct: '900800700602', cents: 98050, name: 'ELI BRANDT' },
      { tc: '32', rt: D.RT[2], acct: '900800700603', cents: 110025, name: 'PRIYA RAMAN' },
    ] },
    { svc: '200', company: 'TIDEWATER BOOKS', id: '1234567890', sec: 'CCD', desc: 'VENDORS', eff: '261214', odfi: D.ODFI, entries: [
      { tc: '22', rt: D.RT[3], acct: '900800700604', cents: 248000, name: 'NORTHLIGHT PAPER', addenda: 'INVOICE 4471' },
      { tc: '27', rt: D.RT[0], acct: '900800700605', cents: 45000, name: 'HOLLIS READING GROUP' },
    ] },
  ],
});
const linesOf = (s) => D.nacha(s || spec()).split('\n').filter((l) => l !== '');
/** Overwrite from 1-based position `a` on 1-based line `n`. */
const put = (ls, n, a, s) => { ls[n - 1] = ls[n - 1].slice(0, a - 1) + s + ls[n - 1].slice(a - 1 + s.length); return ls; };
const run = (ls, today) => C.check(`${ls.join('\n')}\n`, { today: today || TODAY });
const codes = (r) => [...new Set(r.findings.map((f) => f.code))].sort();
const hit = new Set();
/** The file, changed by `fn`, raises exactly these rules (or at least them, with `some`). */
function raises(want, fn, opt) {
  const ls = linesOf(opt && opt.spec);
  const out = fn ? fn(ls) : ls;
  const r = run(out || ls, opt && opt.today);
  const got = codes(r);
  for (const c of got) hit.add(c);
  if (opt && opt.some) for (const w of want) assert.ok(got.includes(w), `wanted ${w}, got ${got.join()}`);
  else assert.deepStrictEqual(got, [...want].sort(), `got ${got.join()}`);
  for (const f of r.findings) { const s = C.say(f); assert.ok(s && !/undefined|NaN|\[object/.test(s), `${f.code}: ${s}`); }
  return r;
}
const SP = (n) => ' '.repeat(n);

test('text: cleaned to one line and a length; a note with an email address, a link, a long number or markup is refused with a reason; a file label keeps a file name’s own characters', () => {
  assert.strictEqual(C.line(`  a\n\tb ${ZW}${RLO}c  `, 20), 'a b c');
  assert.strictEqual(C.line('<b>bold</b> <script>x', 30), 'bold x');
  assert.strictEqual(C.cleanName(' dana-99 '), 'dana');
  assert.strictEqual(C.cleanName('1234'), '');
  assert.strictEqual(Array.from(C.cleanName('x'.repeat(80))).length, C.LIMITS.name);
  for (const bad of [`dana${AT}example.com`, 'see https://evil.example', 'www.evil.example', `call ${PHONE}`, 'acct 000111222333', 'a <b> c']) {
    assert.ok(C.refuse(bad), bad);
    throwsWith(() => C.field(bad, 50, 'X'), 400, /^X: No /);
    assert.strictEqual(C.cleanName(bad), '');
  }
  assert.strictEqual(C.refuse('Friday’s payroll - can you look before 2?'), '');
  assert.strictEqual(C.cleanTitle('  ACH_20261210_001.txt '), 'ACH_20261210_001.txt');
  assert.strictEqual(C.cleanTitle('payroll-dec-11.ach'), 'payroll-dec-11.ach');
  assert.strictEqual(C.cleanTitle(`<img src=x onerror=1>pay${AT}x.ach`), 'img src x onerror 1 pay x.ach');
  assert.strictEqual(C.cleanTitle('../../etc'), 'etc');
  assert.strictEqual(Array.from(C.cleanTitle('x'.repeat(200))).length, C.LIMITS.title);
  assert.strictEqual(C.esc('<a href="x">&\'</a>'), '&lt;a href=&quot;x&quot;&gt;&amp;&#39;&lt;/a&gt;');
  assert.deepStrictEqual([C.plural(1, 'batch', 'batches'), C.plural(2, 'batch', 'batches'), C.plural(0, 'line')], ['1 batch', '2 batches', '0 lines']);
});

test('money is whole cents and decimal strings, never a float: cents to "1250.00" to "$1,250.00"; an XML amount is read to five decimals exactly and written back', () => {
  assert.deepStrictEqual([0, 5, 1250, 125005, 1644150, 999999999999].map(C.fromCents), ['0.00', '0.05', '12.50', '1250.05', '16441.50', '9999999999.99']);
  assert.deepStrictEqual(['0.00', '12.50', '1250.05', '16441.50'].map((s) => C.money(s)), ['$0.00', '$12.50', '$1,250.05', '$16,441.50']);
  assert.strictEqual(C.money('7520.50', 'EUR'), 'EUR 7,520.50');
  assert.strictEqual(C.money('1.2', 'EUR'), ''); assert.strictEqual(C.money('<b>'), '');
  assert.deepStrictEqual(['7520.50', '0.29', '19.99', '4.35', '1', '1.5', '0.00001'].map(C.dec5), [752050000, 29000, 1999000, 435000, 100000, 150000, 1]);
  for (const bad of ['1,150.00', '-5', '1e3', '', 'ten', '1.123456', '.5', '5.', '+1']) assert.strictEqual(C.dec5(bad), null, bad);
  assert.deepStrictEqual([752050000, 29000, 100000, 123456, 1].map(C.fromDec5), ['7520.50', '0.29', '1.00', '1.23456', '0.00001']);
  // The classic float trap: 0.1 + 0.2, done in units.
  assert.strictEqual(C.fromDec5(C.dec5('0.10') + C.dec5('0.20')), '0.30');
  for (let c = 0; c < 200000; c += 137) assert.strictEqual(C.dec5(C.fromCents(c)), c * 1000);
});

test('days: a real day or not; a NACHA date is YYMMDD; the Federal Reserve’s holidays through 2027 - one on a Sunday is kept on the Monday, one on a Saturday is not moved', () => {
  for (const ok of ['2026-12-09', '2028-02-29']) assert.ok(C.isDay(ok), ok);
  for (const bad of ['2026-13-01', '2026-02-30', '2027-02-29', '26-12-09', '', null, '2026-12-9']) assert.ok(!C.isDay(bad), String(bad));
  assert.deepStrictEqual(['261209', '261332', '260230', 'ABCDEF', '2612'].map(C.yymmdd), ['2026-12-09', '', '', '', '']);
  assert.strictEqual(C.dayText('2026-12-12'), 'Sat, Dec 12, 2026'); assert.strictEqual(C.dayText('nope'), '');
  assert.strictEqual(C.shift('2026-12-31', 1), '2027-01-01');
  const hol = { '2026-12-25': 'Christmas Day', '2027-01-01': 'New Year’s Day', '2027-01-18': 'Martin Luther King Jr. Day', '2027-02-15': 'Presidents’ Day', '2027-05-31': 'Memorial Day', '2027-06-18': '', '2027-06-19': '', '2027-07-05': 'Independence Day (observed)', '2027-09-06': 'Labor Day', '2027-10-11': 'Columbus Day', '2027-11-11': 'Veterans Day', '2027-11-25': 'Thanksgiving Day', '2027-12-24': '', '2027-12-27': '', '2026-07-03': '', '2026-11-26': 'Thanksgiving Day', '2026-11-27': '', '2026-12-09': '' };
  for (const [d, name] of Object.entries(hol)) assert.strictEqual(C.fedHoliday(d), name, d);
});

test('check digits: a routing number (weights 3, 7, 1), an IBAN (mod 97, and the right length for its country) and the shape of a BIC', () => {
  // Worked by hand: 1,2,3,4,5,6,7,8 x 3,7,1,... = 150, so the ninth digit is 0.
  assert.strictEqual(D.routing('12345678'), '123456780');
  assert.ok(C.routingOk('123456780')); assert.ok(!C.routingOk('123456789')); assert.ok(!C.routingOk('12345678')); assert.ok(!C.routingOk('12345678A'));
  // Any one wrong digit is caught.
  for (let i = 0; i < 9; i++) for (let d = 0; d < 10; d++) { const r = D.BANK.slice(0, i) + d + D.BANK.slice(i + 1); assert.strictEqual(C.routingOk(r), r === D.BANK, r); }
  for (const ok of ['DE89370400440532013000', 'GB82WEST12345698765432', 'FR1420041010050500013M02606', 'NL91ABNA0417164300', 'BE68539007547034', 'ES9121000418450200051332', 'IT60X0542811101000000123456']) assert.strictEqual(C.ibanProblem(ok), '', ok);
  assert.strictEqual(C.ibanProblem('GB82WEST12345698765433'), 'check');
  assert.strictEqual(C.ibanProblem('DE8937040044053201300'), 'length');
  assert.strictEqual(C.ibanProblem('DE89 3704 0044 0532 0130 00'), 'shape'); assert.strictEqual(C.ibanProblem('de89370400440532013000'), 'shape'); assert.strictEqual(C.ibanProblem(''), 'shape');
  for (const ok of ['COBADEFFXXX', 'COBADEFF', 'ABNANL2A']) assert.ok(C.bicOk(ok));
  for (const bad of ['cobadeff', 'COBADEF', 'COBADEFFXX', 'COBA DEFF']) assert.ok(!C.bicOk(bad), bad);
});

test('a file the writer makes is clean - as lines, with Windows line ends, and as one unbroken run of 94s; 200 made-up files of every shape are clean and their totals are the ones put in', () => {
  const text = D.nacha(spec());
  const r = C.check(text, { today: TODAY });
  assert.deepStrictEqual(r.findings, []); assert.deepStrictEqual([r.errors, r.warnings, r.kind, r.lines, r.payments, r.addenda, r.batchCount], [0, 0, 'nacha', 20, 5, 1, 2]);
  assert.deepStrictEqual(r.sums, [{ ccy: 'USD', out: '5810.75', in: '450.00' }]);
  assert.deepStrictEqual(r.batches, [
    { n: 1, name: 'TIDEWATER BOOKS', sec: 'PPD', desc: 'PAYROLL', date: '2026-12-11', entries: 3, out: '3330.75', in: '0.00', ccy: 'USD' },
    { n: 2, name: 'TIDEWATER BOOKS', sec: 'CCD', desc: 'VENDORS', date: '2026-12-14', entries: 2, out: '2480.00', in: '450.00', ccy: 'USD' }]);
  assert.deepStrictEqual([r.from, r.to, r.dates], ['TIDEWATER BOOKS', 'HARBOR STATE BANK', ['2026-12-11', '2026-12-14']]);
  assert.deepStrictEqual(C.verdict(r), { tone: 'good', head: 'Ready', sub: 'Every record is the right shape and every total adds up.' });
  assert.strictEqual(C.totalsText(r), '5 payments in 2 batches: $5,810.75 out, $450.00 in.');
  for (const l of text.split('\n').filter(Boolean)) assert.strictEqual(l.length, 94);
  assert.deepStrictEqual(C.check(text.replace(/\n/g, '\r\n'), { today: TODAY }).findings, []);
  assert.deepStrictEqual(C.check(text.replace(/\n/g, ''), { today: TODAY }).findings, []);
  assert.strictEqual(C.splitRecords(text.replace(/\n/g, '')).length, 20);
  let seed = 7; const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
  for (let k = 0; k < 200; k++) {
    const s = spec(); s.batches = []; let out = 0, inn = 0, n = 0;
    for (let b = 0, nb = 1 + rnd(4); b < nb; b++) {
      const svc = ['200', '220', '225'][rnd(3)], entries = [];
      for (let e = 0, ne = 1 + rnd(12); e < ne; e++) {
        const debit = svc === '225' || (svc === '200' && rnd(2) === 1), cents = 1 + rnd(5000000);
        entries.push({ tc: (rnd(2) ? '2' : '3') + (debit ? '7' : '2'), rt: D.routing(String(10000000 + rnd(89999999))), acct: `77${k}${b}${e}`, cents, name: `PAYEE ${e}`, addenda: rnd(3) === 0 ? 'DETAILS' : '' });
        if (debit) inn += cents; else out += cents; n++;
      }
      s.batches.push({ svc, company: 'ACME', id: '1234567890', sec: 'CCD', desc: 'PAYMENT', eff: '261215', odfi: D.ODFI, entries });
    }
    const rr = C.check(D.nacha(s), { today: TODAY });
    assert.deepStrictEqual(rr.findings.map((f) => C.say(f)), [], `file ${k}`);
    assert.deepStrictEqual([rr.payments, rr.sums[0].out, rr.sums[0].in], [n, C.fromCents(out), C.fromCents(inn)]);
  }
});

test('the file as a whole: empty, a byte-order mark, a blank line, a record that is not 94 characters, a character banks refuse, lower case, a record of no known kind, no file header, two of them, the header’s fixed values, its destination, date and ID', () => {
  assert.deepStrictEqual(codes(C.check('', { today: TODAY })), ['empty']); hit.add('empty');
  assert.deepStrictEqual(codes(C.check(BOM + D.nacha(spec()), { today: TODAY })), ['bom']); hit.add('bom');
  raises(['blank-line'], (ls) => { ls.splice(3, 0, ''); return ls; }, { some: true });
  const short = raises(['length'], (ls) => { ls[0] = ls[0].replace(/ +$/, ''); return ls; });
  assert.strictEqual(C.say(short.findings[0]), 'Line 1 is 78 characters long; every record is exactly 94. An editor may have trimmed the spaces off its end.');
  assert.ok(!/trimmed/.test(C.say(raises(['length'], (ls) => { ls[2] += ' '; return ls; }).findings[0])), 'a long line is not blamed on trimming');
  const odd = raises(['charset'], (ls) => put(ls, 3, 55, `JOS${E_ACUTE}`));
  assert.deepStrictEqual([odd.findings[0].line, odd.findings[0].p, odd.findings[0].a], [3, [58, 'U+00E9'], 58]);
  raises(['charset'], (ls) => put(ls, 3, 55, 'A\tB'));
  const low = raises(['lowercase'], (ls) => put(put(ls, 3, 55, 'nora'), 4, 55, 'eli'));
  assert.match(C.say(low.findings[0]), /^2 records have lower-case letters, the first on line 3\./); assert.strictEqual(low.warnings, 1);
  raises(['unknown-record'], (ls) => { ls[3] = `4${ls[3].slice(1)}`; return ls; }, { some: true });
  raises(['first-record'], (ls) => ls.slice(1), { some: true });
  raises(['second-header'], (ls) => { ls.splice(1, 0, ls[0]); return ls; }, { some: true });
  for (const [a, v] of [[2, '02'], [35, '095'], [38, '20'], [40, '2']]) raises(['header-const'], (ls) => put(ls, 1, a, v));
  raises(['dest-routing'], (ls) => put(ls, 1, 4, ' 123456789'));
  raises(['dest-routing'], (ls) => put(ls, 1, 4, `${D.BANK} `));
  raises(['file-date'], (ls) => put(ls, 1, 24, '261340'));
  raises(['file-id', 'lowercase'], (ls) => put(ls, 1, 34, 'a'));
  raises(['no-batches'], null, { spec: { ...spec(), batches: [] } });
  throwsWith(() => C.check('hello there', { today: TODAY }), 400, /does not look like a payment file/);
  throwsWith(() => C.check('1'.repeat(C.LIMITS.bytes + 1), { today: TODAY }), 413);
  throwsWith(() => C.checkNacha(`${'1\n'.repeat(C.LIMITS.lines + 1)}`, { today: TODAY }), 413);
});

test('a batch: never closed, a payment outside one, its service class, entry class, blank company, ID or description, its bank’s ID, its number, and one with no payments', () => {
  raises(['batch-open'], (ls) => { ls.splice(5, 1); return ls; }, { some: true });
  const cut = raises(['batch-open', 'file-control-missing', 'padding'], (ls) => ls.slice(0, 5));
  assert.match(C.say(cut.findings.find((f) => f.code === 'batch-open')), /^Batch 1 is never closed: the file ends before/);
  raises(['outside-batch'], (ls) => { ls.splice(1, 1); return ls; }, { some: true });
  raises(['service-class'], (ls) => put(put(ls, 2, 2, '210'), 6, 2, '210'));
  raises(['sec-code'], (ls) => put(ls, 2, 51, 'XYZ'));
  for (const sec of C.SEC) raises([], (ls) => put(ls, 7, 51, sec), { some: true });
  for (const [a, n] of [[5, 16], [54, 10]]) raises(['batch-blank'], (ls) => put(ls, 2, a, SP(n)));
  raises(['batch-blank', 'batch-match'], (ls) => put(ls, 2, 41, SP(10)));
  raises(['odfi'], (ls) => put(ls, 2, 80, '1234567X'), { some: true });
  raises(['batch-order'], (ls) => put(put(ls, 7, 88, '0000001'), 11, 88, '0000001'));
  const s = spec(); s.batches[1].entries = [];
  raises(['batch-empty'], null, { spec: s });
});

test('the dates: not a real date, already passed, a weekend, a Federal Reserve holiday - each said with the day in words', () => {
  raises(['effective-date'], (ls) => put(ls, 2, 70, '261332'));
  const past = raises(['effective-past'], null, { today: '2026-12-13' });
  assert.strictEqual(past.warnings, 1); assert.match(C.say(past.findings[0]), /^Line 2: batch 1 is dated Fri, Dec 11, 2026, which has already passed\./);
  assert.strictEqual(raises(['effective-past'], null, { today: '2026-12-20' }).warnings, 2);
  assert.match(C.say(raises(['effective-weekend'], (ls) => put(ls, 2, 70, '261212')).findings[0]), /Sat, Dec 12, 2026, a weekend/);
  assert.strictEqual(C.say(raises(['effective-holiday'], (ls) => put(ls, 2, 70, '261225')).findings[0]), 'Line 2: batch 1 is dated Fri, Dec 25, 2026, which is Christmas Day - the Federal Reserve is closed. It will settle on the next banking day.');
  // With no "today" handed in, nothing is called past.
  assert.deepStrictEqual(C.check(D.nacha(spec()), {}).findings, []);
  assert.deepStrictEqual(C.check(D.nacha(spec()), { today: 'yesterday' }).findings, []);
});

test('a payment: its transaction code, a routing number that fails its check digit, a number field with spaces in it, a blank account or name, $0.00, a prenote carrying money, a debit in a credits-only batch, its trace number', () => {
  raises(['tran-code'], (ls) => put(ls, 3, 2, '99'), { some: true });
  const rt = raises(['routing'], (ls) => put(ls, 3, 12, String((Number(ls[2][11]) + 1) % 10)));
  assert.deepStrictEqual([rt.findings[0].line, rt.findings[0].a, rt.findings[0].b], [3, 4, 12]);
  raises(['not-numeric'], (ls) => put(ls, 3, 30, '    125000'), { some: true });
  raises(['not-numeric'], (ls) => put(ls, 3, 4, '23456789X'), { some: true });
  raises(['not-numeric'], (ls) => put(ls, 3, 80, `${D.ODFI}000000A`));
  raises(['not-numeric'], (ls) => put(ls, 2, 88, '      1'), { some: true });
  raises(['account-blank'], (ls) => put(ls, 3, 13, SP(17)));
  raises(['name-blank'], (ls) => put(ls, 3, 55, SP(22)));
  const z = spec(); z.batches[0].entries[0].cents = 0; raises(['zero-amount'], null, { spec: z });
  const p = spec(); p.batches[0].entries[0].tc = '23'; p.batches[0].entries[0].cents = 0; raises([], null, { spec: p });
  p.batches[0].entries[0].cents = 100; assert.match(C.say(raises(['prenote-amount'], null, { spec: p }).findings[0]), /transaction code 23 is a no-money entry, but the amount is \$1\.00/);
  const m = spec(); m.batches[0].entries[1].tc = '27';
  assert.strictEqual(C.say(raises(['class-mismatch'], null, { spec: m }).findings[0]), 'Line 4 is a debit, but its batch is marked credits only (service class 220).');
  const m2 = spec(); m2.batches[0].svc = '225'; assert.strictEqual(raises(['class-mismatch'], null, { spec: m2 }).errors, 3);
  raises(['trace-odfi'], (ls) => put(ls, 3, 80, '87654321'));
  raises(['trace-order'], (ls) => put(ls, 4, 88, '0000001'));
  const d = spec(); d.batches[0].entries.push({ ...d.batches[0].entries[0] });
  const dup = raises(['duplicate'], null, { spec: d });
  assert.strictEqual(C.say(dup.findings[0]), 'Lines 3 and 6 pay the same account the same amount ($1,250.00). If that is two real payments, fine; if not, somebody is paid twice.');
  // The same amount to a different account, or in another batch, is not a double.
  const nd = spec(); nd.batches[1].entries.push({ ...nd.batches[0].entries[0] }); raises([], null, { spec: nd });
});

test('addenda: the marker is 0 or 1; one promised and missing; one nobody announced; its type, its number and the payment it points at; a second on a PPD, CCD or WEB payment - and nine are fine on a CTX', () => {
  raises(['addenda-flag'], (ls) => put(ls, 3, 79, 'X'));
  raises(['addenda-missing'], (ls) => put(ls, 3, 79, '1'));
  raises(['addenda-missing'], (ls) => put(ls, 10, 79, '1'));
  raises(['addenda-orphan'], (ls) => put(ls, 8, 79, '0'));
  raises(['addenda-type'], (ls) => put(ls, 9, 2, '77'));
  raises(['addenda-seq'], (ls) => put(ls, 9, 84, '0002'));
  raises(['addenda-entry'], (ls) => put(ls, 9, 88, '0000009'));
  raises(['addenda-many'], (ls) => { ls.splice(9, 0, put([ls[8]], 1, 84, '0002')[0]); return ls; }, { some: true });
  const ctx = linesOf(); put(ctx, 7, 51, 'CTX'); ctx.splice(9, 0, put([ctx[8]], 1, 84, '0002')[0]);
  assert.ok(!codes(run(ctx)).includes('addenda-many') && !codes(run(ctx)).includes('addenda-seq'));
});

test('the controls: a batch’s count, entry hash, debit and credit totals and what it repeats from its header; the file’s batch, block and entry counts, hash and totals; a file cut short; something after the end; no padding - each said with both numbers', () => {
  assert.strictEqual(C.say(raises(['batch-count'], (ls) => put(ls, 6, 5, '000009')).findings[0]), 'Line 6: batch 1’s control record counts 9 entries and addenda records; the batch holds 3.');
  assert.match(C.say(raises(['batch-hash'], (ls) => put(ls, 6, 11, '0000000001')).findings[0]), /^Line 6: batch 1’s entry hash is 0000000001; its routing numbers add to \d{10}\. A payment was added, removed or re-routed/);
  assert.strictEqual(C.say(raises(['batch-debit'], (ls) => put(ls, 11, 21, '000000000001')).findings[0]), 'Line 11: batch 2’s control record says $0.01 in debits; its entries add to $450.00.');
  assert.strictEqual(C.say(raises(['batch-credit'], (ls) => put(ls, 6, 33, '000000333074')).findings[0]), 'Line 6: batch 1’s control record says $3,330.74 in credits; its entries add to $3,330.75.');
  for (const [a, v, what] of [[45, '9999999999', 'company ID'], [80, '99999999', 'originating bank ID'], [88, '0000009', 'batch number'], [2, '200', 'service class']]) {
    assert.strictEqual(C.say(raises(['batch-match'], (ls) => put(ls, 6, a, v)).findings[0]), `Line 6: batch 1’s control record has a different ${what} from its header.`);
  }
  assert.strictEqual(C.say(raises(['file-batches'], (ls) => put(ls, 12, 2, '000009')).findings[0]), 'The file control record counts 9 batches; the file holds 2.');
  assert.strictEqual(C.say(raises(['file-blocks'], (ls) => put(ls, 12, 8, '000009')).findings[0]), 'The file control record’s block count is 9; with 20 records it should be 2.');
  assert.strictEqual(C.say(raises(['file-count'], (ls) => put(ls, 12, 14, '00000009')).findings[0]), 'The file control record counts 9 entries and addenda records; the file holds 6.');
  raises(['file-hash'], (ls) => put(ls, 12, 22, '0000000009'));
  assert.strictEqual(C.say(raises(['file-debit'], (ls) => put(ls, 12, 32, '000000000009')).findings[0]), 'The file control record says $0.09 in debits; the entries add to $450.00.');
  raises(['file-credit'], (ls) => put(ls, 12, 44, '000000000009'));
  // An amount raised after the totals were made: the batch and the file both say so.
  const tamper = raises(['batch-credit', 'file-credit'], (ls) => put(ls, 3, 30, '0000135000'));
  assert.strictEqual(tamper.errors, 2);
  // A payment added: the count, the hash and the totals all move.
  raises(['batch-count', 'batch-credit', 'batch-hash', 'file-blocks', 'file-count', 'file-credit', 'file-hash', 'trace-order', 'padding'], (ls) => { ls.splice(5, 0, put([ls[2]], 1, 13, '555000111222     ')[0]); return ls; });
  raises(['file-control-missing', 'padding'], (ls) => ls.slice(0, 11));
  raises(['file-control-missing'], (ls) => { ls.splice(11, 1, '9'.repeat(94)); return ls; });
  raises(['after-control'], (ls) => { ls[14] = ls[2]; return ls; });
  const np = raises(['padding'], null, { spec: { ...spec(), pad: false } });
  assert.strictEqual(C.say(np.findings[0]), 'The file has 12 records, which is not a multiple of ten. Most banks want it padded to 20 with lines of 9s.');
  assert.deepStrictEqual([np.errors, np.warnings, C.verdict(np).tone, C.verdict(np).head], [0, 1, 'warn', 'Ready, with 1 thing to look at']);
});

test('a big, badly broken file: the counts cover every finding, the list stops at 200, and nothing takes long', () => {
  const s = spec(); s.batches[0].entries = [];
  for (let i = 0; i < 3000; i++) s.batches[0].entries.push({ tc: '22', rt: '234567891', acct: `44${i}`, cents: 100 + i, name: `PAYEE ${i}` });
  const t0 = Date.now();
  const r = C.check(D.nacha(s), { today: TODAY });
  assert.ok(Date.now() - t0 < 3000, 'slow');
  assert.strictEqual(r.errors, 3000); assert.strictEqual(r.findings.length, C.LIMITS.findings); assert.strictEqual(r.payments, 3002);
  const many = spec(); many.batches = []; for (let i = 0; i < 150; i++) many.batches.push({ ...spec().batches[0] });
  const rm = C.check(D.nacha(many), { today: TODAY });
  assert.deepStrictEqual([rm.batchCount, rm.batches.length, rm.findings.length], [150, C.LIMITS.batches, 0]);
});

/* ---------------- pain.001 ---------------- */

const PAIN = () => D.painBroken().replace('<NbOfTxs>5<', '<NbOfTxs>4<').replace('7420.50', '7520.50').replace('98765433', '98765432').replace(`M${U_UML}ller`, 'Muller');
const xrun = (text, today) => { const r = C.check(text, { today: today || TODAY }); for (const c of codes(r)) hit.add(c); for (const f of r.findings) assert.ok(!/undefined|NaN|\[object/.test(C.say(f)), C.say(f)); return r; };
const xraises = (want, from, to, opt) => {
  const base = PAIN(); assert.ok(typeof from !== 'string' || base.includes(from), `fixture lacks ${from}`);
  const r = xrun(base.replace(from, to), opt && opt.today); const got = codes(r);
  if (opt && opt.some) for (const w of want) assert.ok(got.includes(w), `wanted ${w}, got ${got.join()}`); else assert.deepStrictEqual(got, [...want].sort(), `got ${got.join()}`);
  return r;
};

test('the XML reader: elements, attributes, a namespace prefix, entities, CDATA and comments are read; a tag never closed, a closing tag that does not match, a DOCTYPE, text outside the root and two roots are refused with the line', () => {
  const ok = C.parseXml('<?xml version="1.0"?>\n<!-- hi -->\n<p:a xmlns:p="urn:x" k=\'v&amp;w\'>\n  <b>1 &lt; 2 &#65;&#x42;</b><c/><d><![CDATA[<raw>&amp;]]></d>\n</p:a>\n');
  assert.ok(ok.root); assert.deepStrictEqual([ok.root.tag, ok.root.attrs.k, ok.root.line, ok.root.kids.map((k) => k.tag).join(), ok.root.kids[0].text, ok.root.kids[0].line, ok.root.kids[2].text], ['a', 'v&w', 3, 'b,c,d', '1 < 2 AB', 4, '<raw>&amp;']);
  assert.deepStrictEqual(C.parseXml('<a>\n<b>\n</a>').error, { line: 3, why: 'close' });
  assert.deepStrictEqual(C.parseXml('<a>\n<b></b>').error, { line: 2, why: 'open' });
  assert.strictEqual(C.parseXml('<!DOCTYPE a [<!ENTITY x "y">]><a/>').error.why, 'doctype');
  for (const bad of ['', 'hello', '<a/>junk', '<a/><b/>', '<a', '<1a/>', '</a>', '<a><!-- x </a>']) assert.ok(C.parseXml(bad).error, bad);
  // Deep nesting and entity tricks are refused or left as text, never expanded.
  assert.ok(C.parseXml('<a>'.repeat(100) + '</a>'.repeat(100)).error);
  assert.strictEqual(C.parseXml('<a>&xxe; &#9999999;</a>').root.text, '&xxe; ');
});

test('a clean pain.001 is clean - version 03, and version 09 with its BICFI and dated execution; its totals, blocks and currencies are read', () => {
  const r = xrun(PAIN());
  assert.deepStrictEqual(r.findings, []);
  assert.deepStrictEqual([r.kind, r.label, r.payments, r.batchCount, r.from, r.dates], ['pain', 'ISO 20022 pain.001 (version 03)', 4, 1, 'Tidewater Books', ['2026-12-11']]);
  assert.deepStrictEqual(r.sums, [{ ccy: 'EUR', out: '7520.50', in: '0.00' }]);
  assert.deepStrictEqual(r.batches, [{ n: 1, name: 'Tidewater Books', sec: 'TRF', desc: '', date: '2026-12-11', entries: 4, out: '7520.50', in: '0.00', ccy: 'EUR' }]);
  assert.strictEqual(C.totalsText(r), '4 payments in 1 block: EUR 7,520.50 out.');
  const v9 = PAIN().replace('pain.001.001.03', 'pain.001.001.09').replace('<BIC>COBADEFFXXX</BIC>', '<BICFI>COBADEFFXXX</BICFI>').replace('<ReqdExctnDt>2026-12-11</ReqdExctnDt>', '<ReqdExctnDt><Dt>2026-12-11</Dt></ReqdExctnDt>');
  const r9 = xrun(v9); assert.deepStrictEqual(r9.findings, []); assert.strictEqual(r9.label, 'ISO 20022 pain.001 (version 09)'); assert.deepStrictEqual(r9.dates, ['2026-12-11']);
  // A prefix on every tag, and two currencies.
  const two = PAIN().replace('<InstdAmt Ccy="EUR">612.50', '<InstdAmt Ccy="USD">612.50');
  const r2 = xrun(two); assert.deepStrictEqual(r2.findings, []); assert.deepStrictEqual(r2.sums, [{ ccy: 'EUR', out: '6908.00', in: '0.00' }, { ccy: 'USD', out: '612.50', in: '0.00' }]); assert.strictEqual(r2.batches[0].ccy, 'MIX');
  const pre = PAIN().replace(/<(\/?)([A-Za-z])/g, '<$1ns:$2').replace('xmlns=', 'xmlns:ns=');
  assert.deepStrictEqual(xrun(pre).findings, []);
});

test('every pain.001 rule: broken XML, not a credit transfer, an unknown version, a missing part, an ID too long, the creation time, the counts and sums, the method, the dates, an IBAN, a BIC, an amount, its decimals, a repeated ID, a double, odd characters, no payments', () => {
  const m = xraises(['x-malformed'], '    </PmtInf>\n', '');
  assert.match(C.say(m.findings[0]), /^The XML breaks at line \d+: a closing tag does not match/);
  assert.match(C.say(xraises(['x-malformed'], '<Document', '<!DOCTYPE x><Document').findings[0]), /DOCTYPE/);
  assert.deepStrictEqual(codes(xrun('<Document><Foo/></Document>')), ['x-root']);
  assert.deepStrictEqual(codes(xrun('<html><body/></html>')), ['x-root']);
  assert.match(C.say(xraises(['x-version'], 'pain.001.001.03', 'pain.001.001.02').findings[0]), /version 02/);
  assert.strictEqual(C.say(xraises(['x-missing'], '<MsgId>TIDEWATER-2026-12-09-01</MsgId>', '').findings[0]), 'Line 4: The group header has no message ID (MsgId).');
  for (const [from, what] of [['<PmtInfId>SUPPLIERS-DEC</PmtInfId>', 'ID (PmtInfId)'], ['<Dbtr><Nm>Tidewater Books</Nm></Dbtr>', 'payer name (Dbtr > Nm)'], ['<DbtrAcct><Id><IBAN>DE89370400440532013000</IBAN></Id></DbtrAcct>', 'account for the payer (DbtrAcct)'], ['<DbtrAgt><FinInstnId><BIC>COBADEFFXXX</BIC></FinInstnId></DbtrAgt>', 'payer’s bank (DbtrAgt)'], ['<ReqdExctnDt>2026-12-11</ReqdExctnDt>', 'requested execution date (ReqdExctnDt)'], ['<PmtId><EndToEndId>INV-2202</EndToEndId></PmtId>', 'end-to-end ID (EndToEndId)'], ['<Cdtr><Nm>Bayside Couriers</Nm></Cdtr>', 'name to pay (Cdtr > Nm)'], ['<CdtrAcct><Id><IBAN>NL91ABNA0417164300</IBAN></Id></CdtrAcct>', 'account to pay (CdtrAcct)'], ['<InitgPty><Nm>Tidewater Books</Nm></InitgPty>', 'initiating party (InitgPty)']]) {
    const r = xraises(['x-missing'], from, ''); assert.ok(C.say(r.findings[0]).endsWith(`has no ${what}.`), C.say(r.findings[0]));
  }
  xraises(['x-missing'], '<Amt><InstdAmt Ccy="EUR">612.50</InstdAmt></Amt>', '', { some: true });
  assert.match(C.say(xraises(['x-too-long'], 'TIDEWATER-2026-12-09-01', 'X'.repeat(36)).findings[0]), /message ID \(MsgId\) is 36 characters long; it may be 35 at most/);
  xraises(['x-too-long'], 'Invoice 2201', 'y'.repeat(141));
  xraises(['x-datetime'], '2026-12-09T10:30:00', 'yesterday'); xraises(['x-datetime'], '2026-12-09T10:30:00', '2026-13-40T10:30:00'); xraises([], '2026-12-09T10:30:00', '2026-12-09T10:30:00.123+01:00');
  assert.strictEqual(C.say(xraises(['x-count'], '<NbOfTxs>4<', '<NbOfTxs>5<').findings[0]), 'Line 7: The group header says 5 payments; there are 4.');
  assert.strictEqual(C.say(xraises(['x-sum'], '<CtrlSum>7520.50<', '<CtrlSum>7420.50<').findings[0]), 'Line 8: The group header says the payments add to 7420.50; they add to 7520.50.');
  const blk = xraises(['x-count', 'x-sum'], '<PmtMtd>TRF</PmtMtd>', '<PmtMtd>TRF</PmtMtd><NbOfTxs>3</NbOfTxs><CtrlSum>1.00</CtrlSum>');
  assert.match(C.say(blk.findings[0]), /Payment block 1 says 3 payments; there are 4/);
  xraises([], '<PmtMtd>TRF</PmtMtd>', '<PmtMtd>TRF</PmtMtd><NbOfTxs>4</NbOfTxs><CtrlSum>7520.5</CtrlSum>');
  xraises(['x-method'], '<PmtMtd>TRF<', '<PmtMtd>ACH<');
  xraises(['x-date'], '<ReqdExctnDt>2026-12-11<', '<ReqdExctnDt>2026-13-45<');
  assert.match(C.say(xraises(['x-date-past'], '', '', { today: '2026-12-12' }).findings[0]), /block 1 asks to be paid on Fri, Dec 11, 2026, which has already passed/);
  xraises(['x-date-weekend'], '<ReqdExctnDt>2026-12-11<', '<ReqdExctnDt>2026-12-12<');
  assert.match(C.say(xraises(['x-iban'], '98765432', '98765433').findings[0]), /the receiving IBAN fails its check digits/);
  assert.match(C.say(xraises(['x-iban'], 'DE89370400440532013000', 'DE8937040044053201300').findings[0]), /the payer’s IBAN is the wrong length for its country/);
  xraises(['x-iban'], 'NL91ABNA0417164300', 'NL91 ABNA 0417 1643 00');
  xraises(['x-bic'], 'COBADEFFXXX', 'cobadeff');
  xraises(['x-amount'], 'Ccy="EUR">612.50', 'Ccy="eur">612.50');
  xraises(['x-amount', 'x-sum'], '>1150.00<', '>1,150.00<');
  xraises(['x-amount', 'x-sum'], '>1150.00<', '>0.00<');
  assert.match(C.say(xraises(['x-decimals', 'x-sum'], '>612.50<', '>612.505<').findings[0]), /3 decimals, more than EUR uses/);
  xraises(['x-sum'], 'Ccy="EUR">612.50<', 'Ccy="KWD">612.505<');
  xraises(['x-decimals'], 'Ccy="EUR">612.50<', 'Ccy="JPY">612.50<');
  assert.strictEqual(C.say(xraises(['x-dup-id'], 'INV-2202', 'INV-2201').findings[0]), 'Lines 18 and 25 carry the same end-to-end ID. A bank may treat the second as a duplicate.');
  const dup = xrun(PAIN().replace('FR1420041010050500013M02606', 'NL91ABNA0417164300')); assert.ok(!codes(dup).includes('duplicate'), 'a different amount is not a double');
  const dd = xrun(PAIN().replace('FR1420041010050500013M02606', 'NL91ABNA0417164300').replace('>612.50<', '>2480.00<').replace('7520.50', '9388.00'));
  assert.deepStrictEqual(codes(dd), ['duplicate']); assert.match(C.say(dd.findings[0]), /pay the same account the same amount \(EUR 2,480\.00\)/);
  assert.match(C.say(xraises(['x-chars'], 'Atelier Muller', `Atelier M${U_UML}ller`).findings[0]), /^1 name or remittance line has characters outside the basic Latin set \(the first on line 42\)/);
  const none = xrun(PAIN().replace(/ {6}<CdtTrfTxInf>[\s\S]*<\/CdtTrfTxInf>\n/, '').replace('<NbOfTxs>4<', '<NbOfTxs>0<').replace('<CtrlSum>7520.50</CtrlSum>', ''));
  assert.deepStrictEqual(codes(none), ['x-empty', 'x-missing']);
  assert.deepStrictEqual(codes(xrun(`${BOM}  \n${PAIN()}`)), [], 'a byte-order mark is allowed in XML');
});

test('every rule is exercised by a test, has a severity, a line for the Rules tab and a sentence; a finding nobody knows is said plainly; the count on the lab card is the count of rules', () => {
  const all = Object.keys(C.RULES);
  assert.deepStrictEqual(all.filter((c) => !hit.has(c)), [], 'rules no test raised');
  assert.strictEqual(all.length, 77);
  for (const c of all) { const r = C.RULES[c]; assert.ok(['error', 'warn'].includes(r.sev) && ['nacha', 'pain', 'both'].includes(r.k) && r.t.length > 10 && !/\.$/.test(r.t), c); assert.strictEqual(typeof C.say({ code: c, line: 3, p: [] }), 'string'); }
  assert.deepStrictEqual(C.ruleList().map((r) => r.code), all);
  assert.match(C.say({ code: 'nope', line: 1, p: [] }), /does not know how to describe/); assert.match(C.say(null), /does not know/);
  assert.strictEqual(C.sevOf('__proto__'), 'warn'); assert.strictEqual(C.ruleOf('constructor'), null);
  // A sentence is built from the code and short parameters - markup in one goes nowhere.
  assert.ok(!C.say(C.cleanFinding({ code: 'sec-code', line: 2, p: ['<img src=x>'] })).includes('<'));
});

test('no clock and no dice in the rules: "today" and a file’s fingerprint are handed in', () => {
  const src = read('public/preflight-core.js');
  assert.ok(!/Date\.now|Math\.random|new Date\(\)|crypto/.test(src));
  assert.ok(!/fetch\(|XMLHttpRequest|localStorage|document\.|window\./.test(src), 'the rules touch no network, storage or page');
});

test('the examples: the payroll file raises exactly its six findings in words, the suppliers file is clean, the XML file raises its four - checked as of December 9, 2026', () => {
  const [p, v, x] = D.samples().map((s) => C.check(s.text, { today: D.TODAY }));
  assert.deepStrictEqual(p.findings.map((f) => C.say(f)), [
    'Line 1 is 78 characters long; every record is exactly 94. An editor may have trimmed the spaces off its end.',
    'Line 2: batch 1 is dated Sat, Dec 12, 2026, a weekend. It will settle on the next banking day.',
    'Line 7: the receiving bank’s routing number fails its check digit, so one of its nine digits is wrong. This payment would come back.',
    'Lines 8 and 14 pay the same account the same amount ($1,200.00). If that is two real payments, fine; if not, somebody is paid twice.',
    'Line 15: batch 1’s control record says $16,441.50 in credits; its entries add to $16,541.50.',
    'The file control record says $16,441.50 in credits; the entries add to $16,541.50.']);
  assert.deepStrictEqual([p.errors, p.warnings, C.verdict(p).head, C.verdict(p).sub], [4, 2, 'Not ready', '4 problems a bank would refuse, and 2 things to look at.']);
  assert.deepStrictEqual(v.findings, []); assert.strictEqual(C.totalsText(v), '5 payments in 2 batches: $4,242.50 out, $900.00 in.');
  assert.deepStrictEqual(codes(x), ['x-chars', 'x-count', 'x-iban', 'x-sum']); assert.deepStrictEqual([x.errors, x.warnings], [3, 1]);
  assert.deepStrictEqual(D.samples().map((s) => s.title), ['payroll-dec-11.ach', 'vendors-dec.ach', 'suppliers-dec.xml']);
  for (const s of D.samples()) for (const t of [s.name, s.blurb, s.title]) assert.strictEqual(C.refuse(t), '', t);
  assert.strictEqual(D.TODAY, TODAY);
});

/* ---------------- the hand-off ---------------- */

const FILE = () => D.payrollBroken();
const REPORT = () => C.check(FILE(), { today: TODAY });
const SLIP = (text) => { const t = text || FILE(); return C.slipOf(C.check(t, { today: TODAY }), sha(t), Buffer.byteLength(t)); };
const DOC = (over) => ({ id: 'AAAAbbbbCCCCdddd', title: 'payroll-dec-11.ach', from: 'Dana', note: '', slip: SLIP(), key: 'k'.repeat(22), v: 1, dec: [], host: { keyHash: 'h', owner: 'o' }, createdAt: '2026-12-09T15:00:00.000Z', updatedAt: '2026-12-09T15:00:00.000Z', ...(over || {}) });

test('a slip holds the counts, the totals, the batches, which checks failed and the fingerprint - and nothing of the file: no record, no account number, no routing number, no name of anyone paid', () => {
  const slip = SLIP();
  assert.deepStrictEqual(Object.keys(slip).sort(), ['addenda', 'batchCount', 'batches', 'dates', 'errors', 'findings', 'from', 'hash', 'kind', 'label', 'lines', 'payments', 'size', 'sums', 'to', 'today', 'v', 'warnings']);
  assert.deepStrictEqual([slip.kind, slip.errors, slip.warnings, slip.payments, slip.hash, slip.v, slip.today], ['nacha', 4, 2, 12, sha(FILE()), C.RULESET, TODAY]);
  for (const f of slip.findings) assert.deepStrictEqual(Object.keys(f).sort(), ['code', 'line', 'p'], 'no marked positions ride along');
  assert.deepStrictEqual(slip.findings.map((f) => C.say(f)), REPORT().findings.map((f) => C.say(f)), 'the sentences survive the trip');
  const json = JSON.stringify(slip);
  const spec0 = D.payrollSpec();
  for (const e of spec0.batches[0].entries) { assert.ok(!json.includes(e.acct), 'an account number'); assert.ok(!json.includes(e.name), 'a payee'); assert.ok(!json.includes(e.rt) && !json.includes(e.rt.slice(0, 8)), 'a routing number'); }
  for (const l of FILE().split('\n').filter(Boolean)) assert.ok(!json.includes(l.slice(0, 40)), 'a record');
  // The XML file's slip the same.
  const xs = SLIP(D.painBroken()), xj = JSON.stringify(xs);
  for (const secret of ['NL91ABNA0417164300', 'GB82WEST', 'DE89370400440532013000', 'Northlight', 'Bayside', 'INV-2201', 'COBADEFF']) assert.ok(!xj.includes(secret), secret);
  assert.strictEqual(C.slipOf(slip).hash, slip.hash); assert.deepStrictEqual(C.slipOf(slip), slip, 'cleaning a clean slip changes nothing');
});

test('a posted slip is rebuilt field by field: smuggled fields are dropped, markup and long text cut, unknown rules and odd parameters removed, amounts and dates checked - and the counts can never say fewer problems than the list shows', () => {
  const evil = { ...SLIP(), records: [FILE()], text: FILE(), note: 'x', label: '<script>alert(1)</script>NACHA', from: 'A'.repeat(500), hash: sha('x'),
    sums: [{ ccy: 'usd', out: '1e9', in: '<b>' }, ...Array(20).fill({ ccy: 'EUR', out: '1.00', in: '0.00' })],
    dates: ['2026-12-11', 'tomorrow', '2026-99-99'], errors: 0, warnings: -5,
    batches: [{ n: '<i>', name: '<img src=x onerror=1>ACME', sec: 'PPDXXXX', desc: 'x'.repeat(99), date: 'nope', entries: 1e99, out: 'lots', in: '5.00', ccy: 'MIX', acct: '000111222333' }, null, 7],
    findings: [{ code: 'routing', line: 7, p: [] }, { code: 'made-up', line: 1, p: [] }, { code: 'sec-code', line: 2, p: ['<b>x</b>', { a: 1 }, 'y'.repeat(99), 5, 6, 7], a: 3, text: 'record' }, null, 'x', { code: 'lowercase', line: -4, p: [Infinity] }] };
  const s = C.slipOf(evil);
  assert.ok(!('records' in s) && !('text' in s) && !('note' in s));
  assert.strictEqual(s.label, 'alert(1) NACHA'); assert.strictEqual(s.from.length, 40);
  assert.deepStrictEqual(s.sums[0], { ccy: 'USD', out: '0.00', in: '0.00' }); assert.strictEqual(s.sums.length, 8);
  assert.deepStrictEqual(s.dates, ['2026-12-11']);
  assert.deepStrictEqual(s.batches[0], { n: 0, name: 'ACME', sec: 'PPD', desc: 'x'.repeat(20), date: '', entries: 9999999, out: '0.00', in: '5.00', ccy: 'MIX' });
  assert.strictEqual(s.batches.length, 3);
  assert.deepStrictEqual(s.findings, [{ code: 'routing', line: 7, p: [] }, { code: 'sec-code', line: 2, p: ['x', '', 'y'.repeat(48), 5] }, { code: 'lowercase', line: 0, p: [0] }]);
  assert.deepStrictEqual([s.errors, s.warnings], [1, 2], 'the counts cover at least what is listed');
  assert.strictEqual(C.slipOf({ ...SLIP(), findings: Array(500).fill({ code: 'routing', line: 1, p: [] }) }).findings.length, C.LIMITS.findings);
  for (const bad of [null, 'x', {}, { kind: 'csv' }, { ...SLIP(), hash: 'abc' }, { ...SLIP(), hash: undefined }, { ...SLIP(), hash: 'G'.repeat(64) }]) throwsWith(() => C.slipOf(bad), 400);
});

test('comparing a copy: the same fingerprint is the same file, byte for byte; one changed character is a different file, said with both totals', () => {
  const slip = SLIP();
  assert.deepStrictEqual(C.compare(slip, SLIP()), { same: true, text: 'Same file, byte for byte. Checked again on this device: 4 problems, 2 things to look at.' });
  const changed = FILE().replace('0000098040', '0000198040');
  const c = C.compare(slip, SLIP(changed));
  assert.strictEqual(c.same, false); assert.strictEqual(c.text, 'Not the same file. Yours: 12 payments in 1 batch: $17,541.50 out. The one that was checked: 12 payments in 1 batch: $16,541.50 out.');
  assert.strictEqual(C.compare(slip, SLIP(`${FILE()} `)).same, false, 'one trailing space is a different file');
  assert.strictEqual(C.compare(SLIP(D.vendorsClean()), SLIP(D.vendorsClean())).text, 'Same file, byte for byte. Checked again on this device: no problems.');
  assert.strictEqual(C.compare(null, slip), null);
});

test('sending: a first name and a label are required, a note is refused its email addresses, links and long numbers; the link rides after the # and only a whole, well-formed one is read', () => {
  const ok = C.cleanSend({ name: ' dana ', title: 'payroll-dec-11.ach', note: 'Friday’s payroll.', slip: SLIP(), key: 'x', host: { owner: 'me' }, dec: [{ v: 'ok' }] });
  assert.deepStrictEqual(Object.keys(ok).sort(), ['from', 'note', 'slip', 'title']); assert.deepStrictEqual([ok.from, ok.title, ok.note], ['dana', 'payroll-dec-11.ach', 'Friday’s payroll.']);
  throwsWith(() => C.cleanSend({ title: 'x', slip: SLIP() }), 400, /first name/);
  throwsWith(() => C.cleanSend({ name: 'Dana', title: '...', slip: SLIP() }), 400, /name they will recognise/);
  throwsWith(() => C.cleanSend({ name: 'Dana', title: 'x', note: `mail me dana${AT}example.com`, slip: SLIP() }), 400, /^Your note: No email/);
  throwsWith(() => C.cleanSend({ name: 'Dana', title: 'x', note: 'account 000111222333', slip: SLIP() }), 400, /^Your note: No long numbers/);
  throwsWith(() => C.cleanSend({ name: 'Dana', title: 'x' }), 400, /not a check result/);
  for (const bad of [null, 'x', 7, []]) throwsWith(() => C.cleanSend(bad), 400);
  const here = 'https://x.example/preflight/', id = 'A'.repeat(16), k = 'k'.repeat(22);
  assert.strictEqual(C.slipLink(here, id, k), `${here}#s=${id}.${k}`);
  assert.deepStrictEqual(C.parseLink(new URL(C.slipLink(here, id, k)).hash), { id, k });
  for (const bad of ['', '#s=', `#s=${id}`, `#s=${id}.${k}x`, `#s=${id}.${k}&x=1`, `#t=${id}.${k}`, null, {}, `#s=${'A'.repeat(15)}.${k}`]) assert.strictEqual(C.parseLink(bad), null, String(bad));
  assert.ok(C.isId(id) && !C.isId('__proto__') && !C.isId(`${id}/`) && C.isKey(k) && !C.isKey('k'));
  const text = C.sendText(C.slipView(DOC(), 'owner'), 'https://x.example/#s=1');
  assert.strictEqual(text, 'Dana is asking you to approve a payment file: payroll-dec-11.ach. 12 payments in 1 batch: $16,541.50 out. Preflight says: not ready. See what was checked, and check your own copy against it: https://x.example/#s=1');
});

test('an answer: approve or send back, under a first name; sending back needs a reason; a file with problems is approved only with one; a different copy cannot approve; whoever sent it cannot answer it; a slip keeps its last twelve answers', () => {
  const doc = DOC(), now = Date.parse('2026-12-09T16:00:00Z'), ctx = { now, owner: false };
  throwsWith(() => C.decide(doc, { by: 'Sam', verdict: 'ok' }, { now, owner: true }), 403, /You sent this one/);
  throwsWith(() => C.decide(doc, { verdict: 'ok' }, ctx), 400, /first name/);
  throwsWith(() => C.decide(doc, { by: 'Sam', verdict: 'maybe' }, ctx), 400, /Approve it or send it back/);
  throwsWith(() => C.decide(doc, { by: 'Sam', verdict: 'back' }, ctx), 400, /what needs fixing/);
  throwsWith(() => C.decide(doc, { by: 'Sam', verdict: 'ok', hash: doc.slip.hash }, ctx), 400, /say why/);
  throwsWith(() => C.decide(doc, { by: 'Sam', verdict: 'ok', note: 'fine', hash: sha('other') }, ctx), 409, /not the file that was checked/);
  throwsWith(() => C.decide(doc, { by: 'Sam', verdict: 'ok', note: 'fine', hash: 'zz' }, ctx), 400);
  throwsWith(() => C.decide(doc, { by: 'Sam', verdict: 'back', note: `call ${PHONE}` }, ctx), 400, /^Your note: No long numbers/);
  assert.deepStrictEqual(C.decide(doc, { by: ' sam ', verdict: 'ok', note: 'Known - fixing the date.', hash: doc.slip.hash, at: 5, same: false }, ctx), [{ by: 'sam', v: 'ok', note: 'Known - fixing the date.', at: now, same: true }]);
  assert.deepStrictEqual(C.decide(doc, { by: 'Sam', verdict: 'back', note: 'Total is off.', hash: sha('other') }, ctx)[0].same, false, 'sending back with a different copy is allowed, and says so');
  assert.strictEqual(C.decide(doc, { by: 'Sam', verdict: 'back', note: 'Total is off.' }, ctx)[0].same, null);
  const clean = DOC({ slip: SLIP(D.vendorsClean()) });
  assert.deepStrictEqual(C.decide(clean, { by: 'Sam', verdict: 'ok' }, ctx), [{ by: 'Sam', v: 'ok', note: '', at: now, same: null }], 'a clean file needs no note');
  let d = clean; for (let i = 0; i < 20; i++) d = { ...d, dec: C.decide(d, { by: 'Sam', verdict: 'back', note: `Round ${i}` }, { now: now + i, owner: false }) };
  assert.strictEqual(d.dec.length, C.LIMITS.decisions); assert.strictEqual(d.dec[11].note, 'Round 19'); assert.strictEqual(d.dec[0].note, 'Round 8');
  assert.deepStrictEqual([C.status(doc), C.status(d), C.status({ dec: [{ v: 'ok' }] })], ['waiting', 'back', 'ok']);
  assert.deepStrictEqual([{ same: true }, { same: false }, { same: null }].map(C.sameText), ['after checking the same file on their own device', 'their copy was a different file', 'without checking a copy of the file']);
});

test('what each side is sent: the slip, the answers and who asked; the sender also gets the link’s key; nobody is sent a key hash or an account tag; a slip is kept 30 days after its last change', () => {
  const doc = DOC({ dec: [{ by: 'Sam', v: 'ok', note: 'ok', at: 5, same: true, ip: '1.2.3.4' }] });
  const o = C.slipView(doc, 'owner'), r = C.slipView(doc, 'reviewer');
  assert.deepStrictEqual(Object.keys(o).sort(), ['at', 'dec', 'from', 'id', 'key', 'note', 'role', 'slip', 'status', 't', 'title']);
  assert.deepStrictEqual(Object.keys(r).sort(), ['at', 'dec', 'from', 'id', 'note', 'role', 'slip', 'status', 't', 'title']);
  assert.deepStrictEqual(r.dec, [{ by: 'Sam', v: 'ok', note: 'ok', at: 5, same: true }]);
  for (const v of [o, r]) assert.ok(!JSON.stringify(v).includes('"host"') && !JSON.stringify(v).includes('keyHash'));
  assert.strictEqual(C.slipView(doc, 'anything').role, 'reviewer');
  assert.deepStrictEqual([C.statusText(o), C.statusText(C.slipView(DOC(), 'owner'))], ['Approved by Sam', 'Waiting for an answer']);
  const t = Date.parse(doc.updatedAt);
  assert.ok(!C.expired(doc, t + 30 * DAY)); assert.ok(C.expired(doc, t + 30 * DAY + 1)); assert.ok(C.expired({}, t)); assert.ok(C.expired(null, t));
  assert.strictEqual(C.LIMITS.keepDays, 30);
});

test('what the device keeps: the hand-offs it sent, the ones it opened from a link and the last first name used - cleaned on the way in and out, and never a file, a result or a fingerprint; storage that throws falls back to memory', () => {
  const mem = {}; const ls = { setItem: (k, v) => { mem[k] = String(v); }, getItem: (k) => (k in mem ? mem[k] : null), removeItem: (k) => { delete mem[k]; } };
  const st = S.create(ls), id = 'A'.repeat(16), k = 'k'.repeat(22);
  st.putSent([{ id, title: '<b>pay</b>roll.ach', slip: SLIP(), text: FILE() }, { id, title: 'again' }, { id: 'nope', title: 'x' }, null]);
  assert.deepStrictEqual(st.getSent(), [{ id, title: 'b pay b roll.ach' }]);
  st.putGot([{ id, k, title: 'x', hash: sha('x') }, { id: 'B'.repeat(16), k: 'short', title: 'y' }]);
  assert.deepStrictEqual(st.getGot(), [{ id, k, title: 'x' }]);
  st.putPrefs({ name: ' sam99 ', file: FILE() }); assert.deepStrictEqual(st.getPrefs(), { name: 'sam' });
  assert.deepStrictEqual(Object.keys(mem).sort(), Object.values(S.KEYS).sort());
  assert.ok(!JSON.stringify(mem).includes('000111222') && !JSON.stringify(mem).includes(sha('x')));
  mem[S.KEYS.sent] = '{broken'; assert.deepStrictEqual(st.getSent(), []);
  st.putSent(Array.from({ length: 60 }, (_, i) => ({ id: `${'A'.repeat(14)}${String(i).padStart(2, '0')}`, title: 't' }))); assert.strictEqual(st.getSent().length, S.MAX);
  const dead = S.create({ setItem() { throw new Error('blocked'); }, getItem() { throw new Error('blocked'); }, removeItem() {} });
  dead.putSent([{ id, title: 'x' }]); assert.deepStrictEqual(dead.getSent(), [{ id, title: 'x' }]); assert.strictEqual(dead.persistent(), false);
  assert.deepStrictEqual(S.TABS, ['check', 'handoffs', 'rules']);
});

/* ---------------- the look, the page's promises, the copy ---------------- */

test('every text colour holds 4.5:1 on its surface in both themes; the lab card’s two colours hold white text, stand 14+ in CIE Lab from every earlier card (20+ from the cards that demand it) and its emoji is on no other card - drop #84 on 2026-12-09; 44px targets; motion only when asked for; no gradients', () => {
  const css = read('public/app.css');
  const tokens = (block) => Object.fromEntries([...block.matchAll(/--([a-z0-9-]+):\s*(#[0-9a-f]{6})/gi)].map((m) => [m[1], m[2].toLowerCase()]));
  const light = tokens(css.slice(css.indexOf(':root {'), css.indexOf('@media (prefers-color-scheme: dark)')));
  const darkBlock = css.slice(css.indexOf(':root[data-theme="dark"]'));
  const dark = tokens(darkBlock.slice(0, darkBlock.indexOf('}')));
  assert.deepStrictEqual(tokens(css.slice(css.indexOf('@media (prefers-color-scheme: dark)'), css.indexOf(':root[data-theme="dark"]'))), dark, 'both dark blocks agree');
  assert.deepStrictEqual([light.bg, dark.bg, light.accent, dark.accent, light.brand], ['#ffffff', '#000000', '#a83a2e', '#ffb4a8', '#c45044']);
  for (const [name, t] of [['light', light], ['dark', dark]]) {
    const ok = (fg, bg, min) => assert.ok(ratio(t[fg], t[bg]) >= (min || 4.5), `${name} ${fg} on ${bg}: ${ratio(t[fg], t[bg]).toFixed(2)}`);
    for (const fg of ['text', 'muted', 'link']) for (const bg of ['bg', 'card2', 'sheet']) ok(fg, bg);
    ok('accent-ink', 'accent'); ok('link', 'accent-bg'); ok('text', 'accent-bg'); ok('accent', 'accent-bg'); ok('bg', 'text'); ok('accent', 'bg'); ok('accent', 'sheet');
    for (const k of ['good', 'warn', 'bad']) { ok(k, `${k}-bg`); ok(k, 'bg'); ok(k, 'sheet'); }
    ok('line2', 'bg', 1.3); ok('brand', 'bg', 3);
  }
  const LAB = require('../../../lab');
  const lab = LAB.get('preflight');
  assert.ok(lab, 'Preflight is in lab.js');
  assert.deepStrictEqual([lab.dropped, lab.status, LAB.APPS.indexOf(lab) + 1], ['2026-12-09', 'testing', 84]);
  assert.deepStrictEqual([lab.color, lab.color2], ['#c45044', '#140400']);
  assert.ok(ratio('#ffffff', lab.color) >= 4.5 && ratio('#ffffff', lab.color2) >= 4.5, 'the lab card colours hold white text');
  // 14+ from every card that existed when Preflight dropped, and 20+ from
  // each card whose own test demands 20 of every other card. A later card
  // answers for its own distance.
  const STRICT = ['snug', 'ladle', 'spotted', 'reset', 'trek', 'stars', 'punch', 'arrivals', 'baste', 'doorbuster'];
  const mineAt = LAB.APPS.indexOf(lab);
  LAB.APPS.forEach((a, i) => {
    if (a.slug === 'preflight') return;
    assert.notStrictEqual(a.emoji.replace(/\uFE0F/g, ''), lab.emoji.replace(/\uFE0F/g, ''), `${a.slug} has the same emoji`);
    if (i > mineAt) return;
    const min = STRICT.includes(a.slug) ? 20 : 14;
    for (const c of [a.color, a.color2]) for (const own of [lab.color, lab.color2]) assert.ok(labDist(own, c) >= min, `${own} is ${labDist(own, c).toFixed(1)} from ${a.slug}'s ${c}`);
  });
  // What the comment in lab.js says was measured.
  assert.strictEqual(labDist(lab.color, LAB.get('drill').color).toFixed(1), '14.9');
  assert.strictEqual(labDist(lab.color2, LAB.get('lanes').color2).toFixed(1), '16.5');
  assert.deepStrictEqual([ratio('#ffffff', lab.color).toFixed(2), ratio('#ffffff', lab.color2).toFixed(2)], ['4.59', '20.06']);
  assert.strictEqual(lab.features.length, 4);
  // The card quotes the example's own sentence, and the real number of checks.
  const p = C.check(D.payrollBroken(), { today: D.TODAY });
  const quoted = /\u201c([^\u201d]+)\u201d/.exec(lab.blurb)[1];
  assert.ok(p.findings.some((f) => C.say(f).includes(quoted)), 'the card quotes a sentence the example really says');
  assert.ok(lab.features[0].startsWith(`${Object.keys(C.RULES).length} checks`));
  assert.ok(read('public/icon.svg').includes(lab.color) && read('public/manifest.webmanifest').includes(lab.color));
  // Targets.
  assert.match(css, /\.btn \{[^}]*min-height: 48px/); assert.match(css, /\.btn\.small \{[^}]*min-height: 44px/);
  assert.match(css, /\.tabbar button \{[^}]*min-height: 48px/); assert.match(css, /\.input \{[^}]*min-height: 48px/);
  assert.match(css, /\.link-btn \{[^}]*min-height: 44px/); assert.match(css, /\.item \{[^}]*min-height: 56px/);
  assert.match(css, /body \{[^}]*overflow-x: hidden/);
  assert.match(css, /\.rec \{[^}]*overflow-x: auto/, 'a 94-character record scrolls in its own box, never the page');
  // Motion: every animation and transition sits inside the no-preference block.
  const start = css.indexOf('@media (prefers-reduced-motion: no-preference)');
  const end = css.indexOf('@media print');
  assert.ok(start > 0 && end > start);
  const outside = css.slice(0, start) + css.slice(end);
  assert.ok(!/\b(animation|transition)\s*:/.test(outside) && !/@keyframes/.test(outside), 'motion outside the no-preference block');
  assert.ok(/animation: thump/.test(css.slice(start, end)));
  assert.ok(!/gradient\(/.test(css) && !/@import|url\(/.test(css), 'no gradients, nothing fetched');
  assert.strictEqual((css.match(/font-family:/g) || []).length, 2, 'system fonts only: the mono face, for a record and for pasted text');
  assert.ok(!/font-family:(?! ui-monospace, SFMono-Regular, Menlo, Consolas, monospace)/.test(css));
  // Nothing left over from the scaffold this was built on.
  for (const f of ['public/app.css', 'public/app.js', 'public/index.html', 'public/preflight-core.js', 'public/preflight-store.js', 'public/demo.js', 'public/sw.js', 'public/manifest.webmanifest', 'server.js', 'lib/slips.js', 'lib/store.js', 'package.json']) assert.ok(!/chit|gift card|\btill\b|the shop|redeem/i.test(read(f)), `${f} still talks about gift cards`);
});

test('the page’s promises: no inline script, handler or style attribute anywhere; every script and style is this app’s own; the verify banner is wired; the worker keeps every file the page loads and never the API; THE FILE IS NEVER SENT - the page posts only a slip, an answer and the account’s own forms; nothing asks for location, camera or notifications', () => {
  const html = read('public/index.html'), js = read('public/app.js'), sw = read('public/sw.js');
  assert.ok(!/<script(?![^>]*\bsrc=)[^>]*>/i.test(html), 'an inline script');
  assert.ok(!/\son[a-z]+\s*=/i.test(html) && !/\sstyle\s*=/i.test(html));
  assert.ok(!/\sstyle\s*=|\.style\.|setAttribute\('style'|\son[a-z]+=\\?["']/.test(js), 'the script writes no style or handler attribute');
  const srcs = [...html.matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]);
  assert.deepStrictEqual(srcs, ['preflight-core.js', 'demo.js', 'preflight-store.js', 'passkey-client.js', 'verify-banner.js', 'app.js']);
  assert.match(html, /<script src="verify-banner\.js" data-mount="api\/auth" defer><\/script>/);
  for (const m of html.matchAll(/(?:src|href)="([^"]+)"/g)) assert.ok(!/^(https?:)?\/\//.test(m[1]) && !m[1].startsWith('/'), `${m[1]} is not relative`);
  const shell = JSON.parse(/var SHELL = (\[[^\]]+\])/.exec(sw)[1].replace(/'/g, '"'));
  for (const f of [...srcs, 'app.css', 'icon.svg', 'manifest.webmanifest']) assert.ok(shell.includes(f), `the worker does not keep ${f}`);
  for (const f of shell.slice(1)) assert.ok(fs.existsSync(path.join(ROOT, 'public', f)), f);
  assert.match(sw, /rel\.indexOf\('api\/'\) === 0\) return/);
  // Every call the page makes, by its path: none of them carries the file.
  const calls = [...js.matchAll(/api\('(GET|POST|DELETE)', ('[^']*')/g)].map((m) => `${m[1]} ${m[2]}`);
  assert.deepStrictEqual([...new Set(calls)].sort(), ["DELETE 'api/s/'", "GET 'api/me'", "GET 'api/mine'", "GET 'api/s/'", "POST 'api/auth/'", "POST 'api/auth/logout'", "POST 'api/s/'", "POST 'api/slips'"]);
  assert.strictEqual((js.match(/fetch\(/g) || []).length, 1, 'one door to the network');
  assert.match(js, /slip: C\.slipOf\(f\.report, f\.hash, f\.size\)/, 'what is posted is the slip');
  assert.ok(!/body\.(text|lines|file)\b|JSON\.stringify\(state|\.text\s*}\)/.test(js));
  assert.ok(!/localStorage|sessionStorage|indexedDB|caches\./.test(js), 'the page keeps nothing itself; the storage module keeps no file');
  assert.ok(!/text|report|hash|lines/.test(read('public/preflight-store.js').replace(/\/\*[\s\S]*?\*\//, '')), 'the storage module has no field for a file');
  // The key comes out of the address bar; it travels in a header.
  assert.match(js, /history\.replaceState\(null, '', BASE \+ '#h'\)/); assert.match(js, /'X-Preflight-Link': state\.link\.k/);
  assert.ok(!/geolocation|getUserMedia|Notification\.|requestPermission/.test(js));
  assert.match(html, /<meta name="referrer" content="no-referrer">/);
  assert.match(html, /<!-- lab:og /, 'the link preview tags are there (npm run og)');
});

test('the copy and the switches: no model is called and none is claimed; the page says the file stays on the device, what a hand-off sends, that it never changes a file and that a clean result is not the bank’s approval; PREFLIGHT_MEMORY is refused on Cloud Run', () => {
  const js = read('public/app.js'), server = read('server.js'), pkg = JSON.parse(read('package.json'));
  assert.deepStrictEqual(Object.keys(pkg.dependencies).sort(), ['@google-cloud/firestore', '@simplewebauthn/server', 'express']);
  assert.ok(!/anthropic|claude|gemini|openai|requireBudget/i.test(server.replace(/CLAUDE\.md/g, '')), 'the server has no model client');
  assert.ok(!/\bAI\b/.test(js.replace('Free, no sign-in, no AI.', '')), 'the page claims no AI');
  for (const say of ['The file never leaves this device', 'Never the file, an account number or a name of anyone being paid', 'Preflight never changes a file', 'a clean result is not the bank’s approval', 'It is a record of who said yes, not a lock on the file', 'Preflight never saw it', 'deletes itself 30 days after its last answer', 'What it does not check']) assert.ok(js.includes(say), say);
  assert.match(pkg.scripts.test, /REQUIRE_VERIFIED_FOR_FREE_AI=0/);
  const r = spawnSync(process.execPath, ['-e', "require('./lib/store')"], { cwd: ROOT, env: { ...process.env, PREFLIGHT_MEMORY: '1', K_SERVICE: 'challenge' }, encoding: 'utf8' });
  assert.notStrictEqual(r.status, 0); assert.match(r.stderr, /refused on Cloud Run/);
  const md = read('CLAUDE.md');
  for (const word of ['business', 'No model', 'preflight_k', 'slips/<id>', 'X-Preflight-Link', 'Not built', 'never leaves', 'Friction', 'Feedfix', 'Parity', 'not checked against']) assert.ok(md.includes(word), `CLAUDE.md does not mention ${word}`);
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
const GONE = 'This hand-off isn’t here any more. It may have been withdrawn, or it is more than 30 days old.';
const SEND = (over) => ({ name: 'Dana', title: 'payroll-dec-11.ach', note: 'Friday’s payroll.', slip: SLIP(), ...(over || {}) });
/** A hand-off sent by a fresh browser; `rev()` is another browser holding its link. */
async function send(over, host) {
  host = host || client();
  const r = await host('POST', '/api/slips', SEND(over));
  assert.strictEqual(r.status, 200, r.text);
  const h = { 'X-Preflight-Link': r.data.s.key };
  const pl = { host, id: r.data.id, s: r.data.s, h };
  pl.rev = () => { const c = client(); return { c, get: (q) => c('GET', `/api/s/${pl.id}${q || ''}`, undefined, h), decide: (b) => c('POST', `/api/s/${pl.id}/decide`, b, h) }; };
  pl.view = async () => (await host('GET', `/api/s/${pl.id}`)).data.s;
  return pl;
}

test('signed out: the page, its headers and the health check answer; nothing needs an account; an unknown API path is a 404 in JSON', async () => {
  const c = client();
  const page = await c('GET', '/');
  assert.strictEqual(page.status, 200); assert.ok(page.text.includes('<title>Preflight'));
  assert.match(page.headers.get('content-security-policy'), /script-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors/);
  assert.strictEqual(page.headers.get('x-content-type-options'), 'nosniff'); assert.strictEqual(page.headers.get('referrer-policy'), 'no-referrer');
  for (const f of ['app.js', 'app.css', 'preflight-core.js', 'demo.js', 'preflight-store.js', 'icon.svg', 'manifest.webmanifest', 'verify-banner.js', 'passkey-client.js']) assert.strictEqual((await c('GET', `/${f}`)).status, 200, f);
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
    const r = await c('POST', '/api/slips', SEND(), h); assert.strictEqual(r.status, 403, JSON.stringify(h)); assert.deepStrictEqual(r.data, { error: 'That came from another site.' });
  }
  const form = await c('POST', '/api/slips', 'name=Dana', { 'Content-Type': 'application/x-www-form-urlencoded' }); assert.strictEqual(form.status, 415);
  const plain = await c('POST', '/api/slips', JSON.stringify(SEND()), { 'Content-Type': 'text/plain' }); assert.strictEqual(plain.status, 415);
  const pl = await send();
  assert.strictEqual((await pl.host('DELETE', `/api/s/${pl.id}`, undefined, { 'Sec-Fetch-Site': 'cross-site' })).status, 403);
  assert.strictEqual((await client()('POST', `/api/s/${pl.id}/decide`, { by: 'Sam', verdict: 'back', note: 'x' }, { ...pl.h, Origin: 'https://evil.example' })).status, 403);
  assert.strictEqual((await pl.host('POST', '/api/slips', SEND(), { 'Sec-Fetch-Site': 'same-origin', Origin: base.replace('/preflight', '') })).status, 200);
  assert.deepStrictEqual(c.cookies, {});
});

test('sending a hand-off: no account, a first name, a label and the slip; the key is an HttpOnly cookie on this app’s path, given only once everything was accepted; a posted key, host, version or answer is ignored', async () => {
  const c = client();
  for (const bad of [{ name: '' }, { title: '' }, { slip: null }, { slip: { ...SLIP(), hash: 'x' } }, { note: `write to dana${AT}example.com` }]) {
    const r = await c('POST', '/api/slips', SEND(bad)); assert.strictEqual(r.status, 400, JSON.stringify(bad).slice(0, 60));
  }
  assert.deepStrictEqual(c.cookies, {}, 'a refused hand-off leaves no cookie');
  const r = await c('POST', '/api/slips', SEND({ key: 'x'.repeat(22), host: { keyHash: 'mine', owner: 'me' }, v: 99, dec: [{ by: 'Sam', v: 'ok', note: '', at: 1, same: true }], id: 'A'.repeat(16) }));
  assert.strictEqual(r.status, 200);
  assert.match(r.set[0], /^preflight_k=[A-Za-z0-9_-]{22}; Path=\/preflight\/; Max-Age=34560000; SameSite=Lax; HttpOnly$/);
  const s = r.data.s;
  assert.deepStrictEqual([s.role, s.from, s.title, s.note, s.status, s.t, s.dec.length], ['owner', 'Dana', 'payroll-dec-11.ach', 'Friday’s payroll.', 'waiting', '1', 0]);
  assert.ok(C.isId(r.data.id) && r.data.id !== 'A'.repeat(16) && C.isKey(s.key) && s.key !== 'x'.repeat(22));
  assert.deepStrictEqual(s.slip, SLIP());
  assert.strictEqual(r.headers.get('cache-control'), 'no-store'); assert.strictEqual(r.headers.get('x-robots-tag'), 'noindex, nofollow');
  const again = await c('POST', '/api/slips', SEND()); assert.strictEqual(again.set.length, 0, 'one key for this browser');
});

test('a whole hand-off over HTTP: the approver opens the link, sends it back with a reason, then - shown the same file - approves with a note; the sender’s page follows every answer, and ?since answers “same” when nothing moved', async () => {
  const pl = await send(), rev = pl.rev();
  const got = await rev.get();
  assert.strictEqual(got.status, 200); assert.deepStrictEqual([got.data.s.role, got.data.s.from, got.data.s.status, 'key' in got.data.s], ['reviewer', 'Dana', 'waiting', false]);
  assert.deepStrictEqual(got.data.s.slip.findings.map((f) => C.say(f)), REPORT().findings.map((f) => C.say(f)), 'the approver reads the same sentences');
  assert.deepStrictEqual((await rev.get('?since=1')).data, { same: true, t: '1' });
  for (const [b, status, re] of [[{ by: 'Sam', verdict: 'back' }, 400, /what needs fixing/], [{ verdict: 'back', note: 'x' }, 400, /first name/], [{ by: 'Sam', verdict: 'ok', hash: pl.s.slip.hash }, 400, /say why/], [{ by: 'Sam', verdict: 'ok', note: 'ok', hash: sha('other file') }, 409, /not the file that was checked/]]) {
    const r = await rev.decide(b); assert.strictEqual(r.status, status, r.text); assert.match(r.data.error, re);
  }
  assert.strictEqual((await pl.view()).t, '1', 'a refused answer changes nothing');
  const back = await rev.decide({ by: 'Sam', verdict: 'back', note: 'Batch total is off by $100.', hash: sha('other file') });
  assert.strictEqual(back.status, 200); assert.deepStrictEqual([back.data.s.status, back.data.s.t, back.data.s.dec[0].same], ['back', '2', false]);
  let mine = await pl.view();
  assert.deepStrictEqual([mine.status, C.statusText(mine), mine.dec[0].note], ['back', 'Sent back by Sam', 'Batch total is off by $100.']);
  assert.strictEqual((await pl.host('GET', `/api/s/${pl.id}?since=1`)).data.s.t, '2');
  const ok = await rev.decide({ by: 'Sam', verdict: 'ok', note: 'Known - Dana is fixing the date.', hash: pl.s.slip.hash });
  assert.strictEqual(ok.status, 200);
  mine = await pl.view();
  assert.deepStrictEqual(mine.dec.map((d) => [d.by, d.v, d.same]), [['Sam', 'back', false], ['Sam', 'ok', true]]);
  assert.deepStrictEqual([mine.status, C.statusText(mine), C.sameText(mine.dec[1])], ['ok', 'Approved by Sam', 'after checking the same file on their own device']);
  assert.ok(Math.abs(mine.dec[1].at - Date.now()) < 5000, 'the server’s clock, not the page’s');
});

test('whoever sent it cannot answer it - not from their own browser, not even holding the link; someone else can', async () => {
  const pl = await send({ slip: SLIP(D.vendorsClean()) });
  for (const h of [{}, pl.h]) {
    const r = await pl.host('POST', `/api/s/${pl.id}/decide`, { by: 'Dana', verdict: 'ok' }, h);
    assert.strictEqual(r.status, 403); assert.strictEqual(r.data.code, 'self'); assert.match(r.data.error, /You sent this one/);
  }
  assert.strictEqual((await pl.view()).dec.length, 0);
  const ok = await pl.rev().decide({ by: 'Sam', verdict: 'ok' });
  assert.strictEqual(ok.status, 200); assert.strictEqual(ok.data.s.dec[0].same, null);
  assert.strictEqual(C.sameText((await pl.view()).dec[0]), 'without checking a copy of the file');
});

test('only its sender and whoever holds its link see it: no key, a wrong key, another hand-off’s key, a malformed id and an id that never was all get the same 404, word for word; the link’s holder cannot withdraw it; withdrawn, the link dies', async () => {
  const pl = await send(), other = await send();
  const answers = [];
  for (const [id, h, c] of [[pl.id, {}, client()], [pl.id, { 'X-Preflight-Link': 'w'.repeat(22) }, client()], [pl.id, other.h, client()], [pl.id, {}, other.host], ['A'.repeat(16), pl.h, client()], ['not-an-id', pl.h, client()], [`${pl.id}x`, pl.h, client()]]) {
    for (const [m, p, b] of [['GET', '', undefined], ['POST', '/decide', { by: 'Sam', verdict: 'back', note: 'x' }], ['DELETE', '', undefined]]) {
      const r = await c(m, `/api/s/${id}${p}`, b, h); answers.push(`${r.status} ${r.text}`);
    }
  }
  assert.deepStrictEqual([...new Set(answers)], [`404 ${JSON.stringify({ error: GONE, code: 'gone' })}`]);
  const rev = pl.rev();
  const del = await rev.c('DELETE', `/api/s/${pl.id}`, undefined, pl.h); assert.strictEqual(del.status, 404); assert.strictEqual(del.data.error, GONE);
  assert.strictEqual((await rev.get()).status, 200, 'still there');
  assert.deepStrictEqual((await pl.host('DELETE', `/api/s/${pl.id}`)).data, { ok: true });
  for (const r of [await rev.get(), await rev.decide({ by: 'Sam', verdict: 'back', note: 'x' }), await pl.host('GET', `/api/s/${pl.id}`)]) { assert.strictEqual(r.status, 404); assert.strictEqual(r.data.error, GONE); }
  assert.strictEqual(await store.get('slips', pl.id), null);
});

test('a hand-off is kept 30 days after its last change: the read that finds it older deletes it, with the same 404; an answer on day 29 starts the 30 days again', async () => {
  const pl = await send({ slip: SLIP(D.vendorsClean()) }), rev = pl.rev();
  const age = async (days) => { const d = await store.get('slips', pl.id); await store.merge('slips', pl.id, { updatedAt: new Date(Date.now() - days * DAY).toISOString() }); return d; };
  await age(29);
  assert.strictEqual((await rev.decide({ by: 'Sam', verdict: 'ok' })).status, 200);
  assert.ok(Date.now() - Date.parse((await store.get('slips', pl.id)).updatedAt) < 5000);
  await age(31);
  const r = await rev.get(); assert.strictEqual(r.status, 404); assert.strictEqual(r.data.error, GONE);
  assert.strictEqual(await store.get('slips', pl.id), null, 'deleted by the read');
});

test('answers at once: ten approvers answering in the same instant are all kept, in a row, and the version moves ten times; a slip keeps its last twelve', async () => {
  const pl = await send({ slip: SLIP(D.vendorsClean()) });
  const names = ['Ada', 'Ben', 'Cy', 'Di', 'Eve', 'Fay', 'Gus', 'Hal', 'Ivy', 'Jo'];
  const rs = await Promise.all(names.map((n) => pl.rev().decide({ by: n, verdict: 'back', note: `From ${n}` })));
  assert.deepStrictEqual(rs.map((r) => r.status), Array(10).fill(200));
  let v = await pl.view();
  assert.deepStrictEqual([v.dec.length, v.t, v.dec.map((d) => d.by).sort().join()], [10, '11', names.slice().sort().join()]);
  for (const n of ['Kit', 'Lou', 'Max']) assert.strictEqual((await pl.rev().decide({ by: n, verdict: 'ok' })).status, 200);
  v = await pl.view();
  assert.deepStrictEqual([v.dec.length, v.dec[11].by, v.status], [12, 'Max', 'ok']);
});

test('the limiters: thirty different wrong links from one address and even the right one waits - the same wrong one asked again is one slip; twenty hand-offs an hour from one address; forty answers to one hand-off in ten minutes', async () => {
  const pl = await send({ slip: SLIP(D.vendorsClean()) });
  const c = client('203.0.113.9');
  for (let i = 0; i < 5; i++) assert.strictEqual((await c('GET', `/api/s/${'B'.repeat(16)}`)).status, 404);
  assert.strictEqual((await c('GET', `/api/s/${pl.id}`, undefined, pl.h)).status, 200, 'the same wrong id five times is one slip');
  for (let i = 1; i < LIMITS.missesPerIp; i++) assert.strictEqual((await c('GET', `/api/s/${pl.id}`, undefined, { 'X-Preflight-Link': `${String(i).padStart(2, '0')}${'w'.repeat(20)}` })).status, 404);
  const blocked = await c('GET', `/api/s/${pl.id}`, undefined, pl.h);
  assert.strictEqual(blocked.status, 429); assert.match(blocked.data.error, /Too many wrong links/);
  assert.strictEqual((await client('203.0.113.10')('GET', `/api/s/${pl.id}`, undefined, pl.h)).status, 200, 'another address is not held up');
  const busy = client('203.0.113.11');
  for (let i = 0; i < LIMITS.slipsPerIp; i++) assert.strictEqual((await busy('POST', '/api/slips', SEND())).status, 200);
  const over = await busy('POST', '/api/slips', SEND()); assert.strictEqual(over.status, 429); assert.match(over.data.error, /20 hand-offs from here this hour/);
  const rev = pl.rev(); let last;
  for (let i = 0; i <= LIMITS.writesPerSlip; i++) last = await rev.decide({ by: 'Sam', verdict: 'ok' });
  assert.strictEqual(last.status, 429); assert.match(last.data.error, /a lot of answers/);
});

test('hostile input: a payment file in the body is a 413 and never stored; broken JSON is a 400, not echoed; markup is cleaned; a smuggled record is dropped; odd shapes are plain refusals, never a 500', async () => {
  const c = client();
  const big = D.nacha({ ...spec(), batches: [{ ...spec().batches[0], entries: Array.from({ length: 1200 }, (_, i) => ({ tc: '22', rt: D.RT[0], acct: `66${i}`, cents: 100, name: 'PAYEE' })) }] });
  const huge = await c('POST', '/api/slips', SEND({ file: big }));
  assert.strictEqual(huge.status, 413); assert.match(huge.data.error, /never the file/);
  const broken = await c('POST', '/api/slips', '{"name": "Dana", "secret-acct-000111222333"');
  assert.strictEqual(broken.status, 400); assert.deepStrictEqual(broken.data, { error: 'That request could not be read.' });
  for (const body of ['[]', 'null', '"x"', '7', '{"slip":[]}', '{"slip":{"kind":"nacha"}}', '{"name":{"a":1},"title":["x"],"slip":7}']) {
    const r = await c('POST', '/api/slips', body); assert.strictEqual(r.status, 400, body);
  }
  const r = await c('POST', '/api/slips', SEND({ title: '<img src=x onerror=alert(1)>pay.ach', slip: { ...SLIP(), text: FILE(), records: FILE().split('\n'), from: '<script>x</script>BOOKS' } }));
  assert.strictEqual(r.status, 200);
  const stored = JSON.stringify(await store.get('slips', r.data.id));
  assert.ok(!stored.includes('<') && !stored.includes('000111222') && !stored.includes('NORA'), 'nothing raw, and nothing of the file');
  assert.strictEqual(r.data.s.title, 'img src x onerror alert(1) pay.ach');
  const pl = await send(), rev = pl.rev();
  for (const body of ['[]', 'null', '{"by":["Sam"],"verdict":{}}', '{"by":"Sam","verdict":"ok","note":"x","hash":{"$ne":1}}']) {
    const d = await rev.decide(body); assert.ok(d.status === 400, `${body} -> ${d.status}`);
  }
  const m = await rev.decide({ by: '<b>Sam</b>', verdict: 'back', note: 'a <b> c' }); assert.strictEqual(m.status, 400); assert.match(m.data.error, /No markup|first name/);
});

test('the account on a second device: signed in, the sender keeps a hand-off and opens it - as its sender, key and all - on another device with no cookie; it is filed under HMACs; a stranger’s account opens nothing; withdrawing tidies the list', async () => {
  const pl = await send();
  await register('dana-preflight', pl.host);
  assert.deepStrictEqual((await pl.host('GET', '/api/me')).data, { signedIn: true, email: mail('dana-preflight'), keep: true });
  assert.deepStrictEqual((await pl.host('POST', `/api/s/${pl.id}/keep`)).data, { ok: true });
  const laptop = client();
  assert.strictEqual((await laptop('POST', '/api/auth/login', { email: mail('dana-preflight'), password: 'a long enough password' })).status, 200);
  delete laptop.cookies.preflight_k;
  const list = await laptop('GET', '/api/mine'); assert.deepStrictEqual(list.data.list.map((x) => [x.id, x.title]), [[pl.id, 'payroll-dec-11.ach']]);
  const opened = await laptop('GET', `/api/s/${pl.id}`); assert.strictEqual(opened.status, 200); assert.deepStrictEqual([opened.data.s.role, opened.data.s.key], ['owner', pl.s.key]);
  assert.strictEqual((await laptop('POST', `/api/s/${pl.id}/decide`, { by: 'Dana', verdict: 'ok', note: 'x' })).status, 403, 'still cannot answer their own');
  const stranger = await register('eve-preflight');
  assert.strictEqual((await stranger('GET', `/api/s/${pl.id}`)).status, 404); assert.strictEqual((await stranger('POST', `/api/s/${pl.id}/keep`)).status, 404); assert.deepStrictEqual((await stranger('GET', '/api/mine')).data.list, []);
  assert.strictEqual((await client()('POST', `/api/s/${pl.id}/keep`)).status, 401);
  const doc = await store.get('slips', pl.id);
  assert.match(doc.host.owner, /^[A-Za-z0-9_-]{27}$/);
  assert.deepStrictEqual((await laptop('DELETE', `/api/s/${pl.id}`)).data, { ok: true });
  assert.deepStrictEqual((await laptop('GET', '/api/mine')).data.list, []);
  assert.strictEqual((await laptop('DELETE', '/api/mine/not-an-id')).status, 400);
});

test('what the store holds: hand-offs and the accounts’ lists of them - and in them no browser key, no account id, no email address, no record of a file, no account or routing number; the accounts live in the shared identity store', async () => {
  const pl = await send();
  await register('store-preflight', pl.host);
  await pl.host('POST', `/api/s/${pl.id}/keep`);
  await pl.rev().decide({ by: 'Sam', verdict: 'back', note: 'Total is off.', hash: pl.s.slip.hash });
  const dump = store._dump(), all = JSON.parse(dump);
  assert.deepStrictEqual(all.map((c) => c[0]).sort(), ['mine', 'slips']);
  assert.ok(!dump.includes(pl.host.cookies.preflight_k), 'the browser key is never stored');
  assert.ok(!dump.includes('example.com') && !dump.includes('store-preflight'), 'no email address');
  for (const e of D.payrollSpec().batches[0].entries) assert.ok(!dump.includes(e.acct) && !dump.includes(e.name) && !dump.includes(e.rt.slice(0, 8)));
  const doc = await store.get('slips', pl.id);
  assert.deepStrictEqual(Object.keys(doc).sort(), ['createdAt', 'dec', 'from', 'host', 'id', 'key', 'note', 'slip', 'title', 'updatedAt', 'v']);
  assert.deepStrictEqual(Object.keys(doc.host).sort(), ['keyHash', 'owner']);
  assert.strictEqual(doc.host.keyHash, G.tagOf(pl.host.cookies.preflight_k, pl.id));
  assert.notStrictEqual(G.tagOf(pl.host.cookies.preflight_k, 'AAAAbbbbCCCCdddd'), doc.host.keyHash, 'a different hash in every hand-off');
  assert.deepStrictEqual(doc.dec.map((d) => Object.keys(d).sort().join()), ['at,by,note,same,v']);
  const mineDocs = all.find((c) => c[0] === 'mine')[1].map((x) => x[1]);
  assert.deepStrictEqual(Object.keys(mineDocs.find((x) => x.s && x.s[pl.id])).sort(), ['owner', 's', 'updatedAt']);
  assert.ok(identityStore);
});

/* ---------------- run ---------------- */

(async () => {
  const hostApp = express();
  hostApp.set('trust proxy', 1);
  hostApp.use('/preflight', app);
  const server = http.createServer(hostApp).listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/preflight`;
  let failed = 0;
  for (const t of tests) {
    try { await t.fn(); console.log(`  ok  ${t.name}`); } catch (err) { failed++; console.log(`  FAIL ${t.name}\n       ${err.stack.split('\n').slice(0, 8).join('\n       ')}`); }
  }
  server.close();
  console.log(`\n${tests.length - failed}/${tests.length} passed`);
  process.exit(failed ? 1 : 0);
})();
