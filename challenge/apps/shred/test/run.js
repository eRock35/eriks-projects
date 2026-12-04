// The rules first (text, days, periods and cut-off dates, ids and the two
// links, what a schedule may hold, the keeper's door, when a clear-out is
// due, recording one, holds, an owner's own door, the approver's door and
// what an approval covers, what each side is shown, the references, the
// reminder, the pasted list and the CSVs, the example, the storage
// module), then the look, the page's promises and the copy, then end to end
// against the memory store:
//   SHRED_MEMORY=1 node test/run.js   (or `npm test`)
//
// The HTTP half drives the real Express app mounted under /shred, the way
// the lab mounts it, so the key cookie's path, the parser and the limiters
// run as deployed. Every name here is made up; phone numbers are built
// from pieces so no file carries one.

const assert = require('assert');
const fs = require('fs');
const http = require('http');
const path = require('path');
const { spawnSync } = require('child_process');
const express = require('express');

if (process.env.SHRED_MEMORY !== '1') {
  console.error('run with SHRED_MEMORY=1');
  process.exit(1);
}

const { app, store, identityStore, LIMITS } = require('../server');
const C = require('../public/shred-core');
const D = require('../public/demo');
const S = require('../public/shred-store');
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

/* A schedule built by hand for the rules. Ids count up, so they are easy
 * to read. */
const TODAY = '2026-12-03';
const NOW = Date.parse('2026-12-03T15:00:00Z');
const DAY = 86400000;
let seq = 0;
function ctx(day, over) {
  const ids = [], keys = [];
  for (let i = 0; i < 90; i++) { seq++; ids.push(`x${String(seq).padStart(8, '0')}`); keys.push(`k${String(seq).padStart(21, '0')}`); }
  day = day || TODAY;
  return { now: Date.parse(`${day}T15:00:00Z`), today: day, by: 'Sam', ids, keys, ...(over || {}) };
}
const blank = (over) => ({ id: 'AAAAbbbbCCCCdddd', title: 'Harbour', v: 1, host: { name: 'Sam', keyHash: 'h' }, sign: { k: 'S'.repeat(22) }, people: {}, rows: {}, ev: [], log: [], updatedAt: new Date(NOW).toISOString(), ...(over || {}) });
const act = (doc, a, day, over) => C.patch(doc, C.act(doc, a, ctx(day, over)));
const mine = (doc, pid, a, day) => C.patch(doc, C.mine(doc, pid, a, ctx(day)));
const sign = (doc, a, day) => C.patch(doc, C.sign(doc, a, ctx(day)));
const pidOf = (doc, name) => C.personIds(doc).find((id) => doc.people[id].name === name);
const ridOf = (doc, label) => C.rowIds(doc).find((id) => doc.rows[id].label === label);
const ROWS = [
  { label: 'Rejected CVs', n: 6, unit: 'm', from: 'end', every: 3, where: 'Hiring inbox', basis: 'need', who: 'Maya' },
  { label: 'Payroll records', n: 7, unit: 'y', from: 'fy', every: 12, where: 'Payroll system', basis: 'law', who: 'Jo' },
  { label: 'CCTV footage', n: 30, unit: 'd', every: 1, who: 'Leo' },
  { label: 'Staff health notes', who: 'Maya' },
];
/** Four rows, three owners, started on 2026-09-01. */
const sched = () => act(blank(), { t: 'addrows', rows: ROWS }, '2026-09-01');
const row = (doc, label, day) => C.state(doc, day || TODAY).rows.find((r) => r.label === label);

/* ---------------- the rules ---------------- */

test('text: cleaned to one line and a length; an email address, a link, a phone number and markup are refused with a reason - in every field', () => {
  assert.strictEqual(C.line(`  a\n\tb ${ZW}c${RLO}  `, 20), 'a b c');
  assert.strictEqual(C.line('x'.repeat(100), 10).length, 10);
  assert.strictEqual(C.line('<b>bold</b> <script>x', 40), 'bold x');
  assert.strictEqual(C.esc('<a href="x">&\'</a>'), '&lt;a href=&quot;x&quot;&gt;&amp;&#39;&lt;/a&gt;');
  assert.strictEqual(C.cleanName('  sam <3 '), 'sam');
  assert.strictEqual(C.cleanName('1234'), '');
  assert.strictEqual(C.cleanPerson('Maya R.'), 'Maya R.');
  for (const bad of [`maya${AT}example.com`, `maya${FW_AT}example.com`, 'see https://example.com', 'www.example.com', `call ${PHONE}`, '<i>x</i>']) {
    assert.ok(C.refuse(bad), bad);
    throwsWith(() => C.cleanPerson(bad), 400);
    throwsWith(() => C.cleanSay(bad), 400);
    throwsWith(() => C.cleanRow({ label: bad }), 400);
    throwsWith(() => C.cleanRow({ label: 'ok', where: bad }), 400);
    throwsWith(() => C.cleanBook({ title: bad }), 400);
  }
  assert.strictEqual(C.refuse('Payroll records 2019'), '');
  assert.deepStrictEqual([C.cleanCount(''), C.cleanCount('214'), C.cleanCount('1,840'), C.cleanCount(7)], [0, 214, 1840, 7]);
  for (const bad of ['-1', '1.5', 'lots', '12345678']) throwsWith(() => C.cleanCount(bad), 400, /whole number/);
  assert.strictEqual(C.plural(1, 'kind'), '1 kind'); assert.strictEqual(C.plural(2, 'person', 'people'), '2 people');
  assert.strictEqual(C.listOf(['a', 'b', 'c']), 'a, b and c');
  assert.strictEqual(C.listOf(['a', 'b', 'c', 'd', 'e'], 3), 'a, b and 3 more');
  assert.strictEqual(C.initials('Maya R.'), 'MR');
});

test('days: a day must exist; months are calendar months (Jan 31 + 1 is the end of February, never March); the day of an instant on the phone’s own clock', () => {
  assert.ok(C.isDay('2026-12-03')); assert.ok(C.isDay('2028-02-29'));
  for (const bad of ['2026-02-30', '2026-13-01', '26-12-03', '', null, 20261203]) assert.ok(!C.isDay(bad), String(bad));
  assert.strictEqual(C.dayDiff('2026-12-03', '2026-11-20'), 13);
  assert.strictEqual(C.addDays('2026-12-31', 1), '2027-01-01');
  assert.strictEqual(C.addMonths('2026-01-31', 1), '2026-02-28');
  assert.strictEqual(C.addMonths('2028-01-31', 1), '2028-02-29');
  assert.strictEqual(C.addMonths('2026-12-03', -6), '2026-06-03');
  assert.strictEqual(C.addMonths('2026-03-31', -1), '2026-02-28');
  assert.strictEqual(C.addMonths('2026-11-30', 3), '2027-02-28');
  assert.strictEqual(C.addMonths('2026-12-03', -84), '2019-12-03');
  assert.strictEqual(C.dayOf(Date.parse('2026-12-04T03:00:00Z'), 300), '2026-12-03');
  assert.strictEqual(C.dayOf(Date.parse('2026-12-03T23:30:00Z'), -60), '2026-12-04');
  assert.deepStrictEqual([C.sayDay('2026-12-03'), C.shortDay('2026-12-03'), C.fullDay('2026-06-03'), C.sayDay('nope')], ['Thu, Dec 3', 'Dec 3', 'Jun 3, 2026', '']);
});

test('ids and the two links: an owner’s key and the approver’s ride after the #, and only a whole, well-formed link is read', () => {
  const rand = (() => { let i = 0; return (n) => (i++ * 7) % n; })();
  const id = C.newId(rand, 8, 'r');
  assert.ok(C.isRid(id)); assert.ok(!C.isPid(id)); assert.ok(C.isPid(`p${id.slice(1)}`));
  assert.ok(C.isGid('AAAAbbbbCCCCdddd')); assert.ok(!C.isGid('AAAAbbbbCCCCddd')); assert.ok(!C.isGid('__proto__'));
  const k = 'K'.repeat(22);
  const link = C.mineLink('https://x.test/shred/', 'AAAAbbbbCCCCdddd', 'p00000001', k);
  assert.strictEqual(link, `https://x.test/shred/#me=AAAAbbbbCCCCdddd.p00000001.${k}`);
  assert.deepStrictEqual(C.parseMine(link.split('#')[1]), { id: 'AAAAbbbbCCCCdddd', pid: 'p00000001', k });
  const ok = C.okLink('https://x.test/shred/', 'AAAAbbbbCCCCdddd', k);
  assert.deepStrictEqual(C.parseOk(`#${ok.split('#')[1]}`), { id: 'AAAAbbbbCCCCdddd', k });
  for (const bad of ['', 'me=AAAAbbbbCCCCdddd.p00000001', `me=AAAAbbbbCCCCdddd.p00000001.${k}x`, `ok=AAAAbbbbCCCCdddd.p00000001.${k}`, null]) assert.strictEqual(C.parseMine(bad), null);
  for (const bad of ['', `ok=short.${k}`, `ok=AAAAbbbbCCCCdddd.${k}.x`, `me=AAAAbbbbCCCCdddd.${k}`]) assert.strictEqual(C.parseOk(bad), null);
});

test('a row: a kind of data, how long, from when, how often it is cleared - refused with a reason, never quietly changed; "not decided yet" is allowed and said', () => {
  const r = C.cleanRow({ label: 'Rejected CVs', n: '6', unit: 'm', from: 'end', every: '3', where: 'Hiring inbox', basis: 'need' });
  assert.deepStrictEqual(r, { label: 'Rejected CVs', cat: 'hr', where: 'Hiring inbox', basis: 'need', n: 6, unit: 'm', from: 'end', every: 3 });
  assert.deepStrictEqual(C.cleanRow({ label: 'Odd thing' }), { label: 'Odd thing', cat: 'other', where: '', basis: '', n: 0, unit: '', from: 'made', every: 3 });
  throwsWith(() => C.cleanRow({}), 400, /what kind of data/);
  throwsWith(() => C.cleanRow({ label: 'x', n: 6 }), 400, /days, weeks, months or years/);
  throwsWith(() => C.cleanRow({ label: 'x', n: 'six', unit: 'm' }), 400, /whole number/);
  throwsWith(() => C.cleanRow({ label: 'x', n: 101, unit: 'y' }), 400, /100 years at most/);
  throwsWith(() => C.cleanRow({ label: 'x', n: 4000, unit: 'd' }), 400, /3650 days at most/);
  throwsWith(() => C.cleanRow({ label: 'x', cat: 'nope' }), 400); throwsWith(() => C.cleanRow({ label: 'x', basis: 'because' }), 400);
  throwsWith(() => C.cleanRow({ label: 'x', from: 'birth' }), 400); throwsWith(() => C.cleanRow({ label: 'x', every: 2 }), 400);
  assert.strictEqual(C.cleanRow({ label: 'x', cat: 'tech' }).cat, 'tech');
  assert.deepStrictEqual([C.periodSays(r), C.keepSays(r), C.keepSays({ n: 0 })], ['6 months', '6 months after the person left or the account closed', '']);
  assert.strictEqual(C.keepSays({ n: 1, unit: 'y', from: 'fy' }), '1 year after the end of its financial year');
});

test('what a name sounds like: a category and a starting period many small firms use - and nothing at all for health or criminal-record data', () => {
  const s = (label) => { const x = C.suggest(label); return [x.cat, x.n, x.unit, x.from, x.every]; };
  assert.deepStrictEqual(s('Rejected applicants’ CVs'), ['hr', 6, 'm', 'end', 3]);
  assert.deepStrictEqual(s('Payroll records'), ['finance', 7, 'y', 'fy', 12]);
  assert.deepStrictEqual(s('CCTV footage'), ['security', 30, 'd', 'made', 1]);
  assert.deepStrictEqual(s('Newsletter subscribers'), ['marketing', 2, 'y', 'last', 6]);
  assert.deepStrictEqual(s('Customer orders'), ['customers', 6, 'y', 'end', 12]);
  assert.deepStrictEqual(s('Server logs'), ['tech', 1, 'y', 'made', 3]);
  assert.deepStrictEqual(s('Staff health notes'), ['hr', 0, '', 'end', 3]);
  assert.deepStrictEqual(s('Criminal record checks'), ['hr', 0, '', 'end', 3]);
  assert.deepStrictEqual(s('Lunch orders spreadsheet').slice(0, 2), ['customers', 6]);
  assert.deepStrictEqual(s('Whiteboard photos'), ['other', 0, '', 'made', 3]);
  assert.deepStrictEqual([C.parsePeriod('6 months'), C.parsePeriod('7yrs'), C.parsePeriod('30d'), C.parsePeriod('2 weeks'), C.parsePeriod('1 mo')], [{ n: 6, unit: 'm' }, { n: 7, unit: 'y' }, { n: 30, unit: 'd' }, { n: 2, unit: 'w' }, { n: 1, unit: 'm' }]);
  for (const bad of ['six months', '6', 'months', 'Maya', '6 moons', '']) assert.strictEqual(C.parsePeriod(bad), null, bad);
  assert.deepStrictEqual(['monthly', 'Quarterly', 'twice a year', 'annually', 'weekly'].map(C.parseEvery), [1, 3, 6, 12, 0]);
});

test('the cut-off: "today minus the period", by the calendar, and one sentence that says what to delete - to the date', () => {
  assert.strictEqual(C.cutoff({ n: 6, unit: 'm' }, TODAY), '2026-06-03');
  assert.strictEqual(C.cutoff({ n: 7, unit: 'y' }, TODAY), '2019-12-03');
  assert.strictEqual(C.cutoff({ n: 30, unit: 'd' }, TODAY), '2026-11-03');
  assert.strictEqual(C.cutoff({ n: 2, unit: 'w' }, TODAY), '2026-11-19');
  assert.strictEqual(C.cutoff({ n: 1, unit: 'm' }, '2026-03-31'), '2026-02-28');
  assert.strictEqual(C.cutoff({ n: 0, unit: '' }, TODAY), ''); assert.strictEqual(C.cutoff({ n: 6, unit: 'm' }, 'soon'), '');
  assert.strictEqual(C.cutSays('made', '2026-06-03'), 'Delete what was collected before Jun 3, 2026.');
  assert.strictEqual(C.cutSays('end', '2026-06-03'), 'Delete what belongs to anyone who left, or any account closed, before Jun 3, 2026.');
  assert.strictEqual(C.cutSays('fy', '2019-12-03'), 'Delete what belongs to a financial year that ended before Dec 3, 2019.');
  assert.strictEqual(C.cutSays('last', '2024-12-03'), 'Delete where the last contact was before Dec 3, 2024.');
  assert.strictEqual(C.cutSays('made', ''), '');
});

test('adding rows: owners are made from the names (once each), one bad row refuses the lot, a suggested period says so until the row is edited, and the caps hold', () => {
  const doc = sched();
  assert.strictEqual(C.rowIds(doc).length, 4);
  assert.deepStrictEqual(C.personIds(doc).map((id) => doc.people[id].name), ['Jo', 'Leo', 'Maya']);
  const cv = doc.rows[ridOf(doc, 'Rejected CVs')];
  assert.deepStrictEqual(Object.keys(cv).sort(), ['basis', 'cat', 'every', 'from', 'label', 'n', 'pid', 'since', 'ts', 'unit', 'where']);
  assert.deepStrictEqual([cv.pid, cv.since], [pidOf(doc, 'Maya'), '2026-09-01']);
  assert.strictEqual(doc.rows[ridOf(doc, 'Staff health notes')].pid, pidOf(doc, 'Maya'), 'the same name is the same person');
  assert.deepStrictEqual(doc.log.map((e) => [e.t, e.x, e.by]), [['add', '4', 'Sam']]);
  throwsWith(() => C.act(doc, { t: 'addrows', rows: [{ label: 'ok' }, { label: '' }] }, ctx()), 400, /what kind of data/);
  throwsWith(() => C.act(doc, { t: 'addrows', rows: [] }, ctx()), 400);
  throwsWith(() => C.act(doc, { t: 'addrows', rows: Array.from({ length: 41 }, () => ({ label: 'x' })) }, ctx()), 400, /at a time/);
  throwsWith(() => C.act(doc, { t: 'addrows', rows: [{ label: 'x', pid: 'p99999999' }] }, ctx()), 404);
  let big = blank();
  big = act(big, { t: 'addrows', rows: Array.from({ length: 40 }, (_x, i) => ({ label: `Row ${i}` })) });
  big = act(big, { t: 'addrows', rows: Array.from({ length: 40 }, (_x, i) => ({ label: `More ${i}` })) });
  throwsWith(() => C.act(big, { t: 'addrows', rows: [{ label: 'one too many' }] }, ctx()), 409, /80 kinds/);
  // A suggestion is marked, and only when there is a period to mark.
  let g = act(blank(), { t: 'addrows', rows: [{ label: 'CCTV', n: 30, unit: 'd', g: 1 }, { label: 'Odd', g: 1 }] });
  assert.deepStrictEqual([g.rows[ridOf(g, 'CCTV')].g, g.rows[ridOf(g, 'Odd')].g], [1, undefined]);
  assert.strictEqual(C.state(g, TODAY).tot.guessed, 1);
  g = act(g, { t: 'editrow', rid: ridOf(g, 'CCTV'), label: 'CCTV', n: 30, unit: 'd' });
  assert.strictEqual(g.rows[ridOf(g, 'CCTV')].g, undefined, 'someone looked at it');
  // A person called "constructor" is just a person.
  const odd = act(blank(), { t: 'addrows', rows: [{ label: 'a', who: 'constructor' }, { label: 'b', who: 'hasOwnProperty' }] });
  assert.deepStrictEqual(C.personIds(odd).map((id) => odd.people[id].name), ['constructor', 'hasOwnProperty']);
});

test('people: added by name, told apart, renamed, removed only once they look after nothing; a replaced link is a new key - and so is the approver’s', () => {
  let doc = sched();
  throwsWith(() => C.act(doc, { t: 'addpeople', names: ['maya'] }, ctx()), 409, /already in the schedule/);
  throwsWith(() => C.act(doc, { t: 'addpeople', names: ['Ana', 'ana'] }, ctx()), 409);
  throwsWith(() => C.act(doc, { t: 'addpeople', names: [] }, ctx()), 400);
  throwsWith(() => C.act(doc, { t: 'addpeople', names: ['123'] }, ctx()), 400, /at least one letter/);
  doc = act(doc, { t: 'addpeople', names: ['Ana', 'Bea'] });
  assert.strictEqual(C.personIds(doc).length, 5);
  const ana = pidOf(doc, 'Ana'), maya = pidOf(doc, 'Maya');
  throwsWith(() => C.act(doc, { t: 'renameperson', pid: ana, name: 'Bea' }, ctx()), 409);
  doc = act(doc, { t: 'renameperson', pid: ana, name: 'Ana P.' });
  assert.strictEqual(doc.people[ana].name, 'Ana P.');
  throwsWith(() => C.act(doc, { t: 'delperson', pid: maya }, ctx()), 409, /still looks after 2 kinds/);
  doc = act(doc, { t: 'delperson', pid: ana });
  assert.ok(!doc.people[ana]);
  const k0 = doc.people[maya].k, s0 = doc.sign.k;
  doc = act(doc, { t: 'relink', pid: maya }); doc = act(doc, { t: 'relinkok' });
  assert.ok(C.isKey(doc.people[maya].k) && doc.people[maya].k !== k0);
  assert.ok(C.isKey(doc.sign.k) && doc.sign.k !== s0);
  throwsWith(() => C.act(doc, { t: 'relink', pid: 'p99999999' }, ctx()), 404);
  doc = act(doc, { t: 'details', title: 'Harbour & Finch' });
  assert.strictEqual(doc.title, 'Harbour & Finch');
  throwsWith(() => C.act(doc, { t: 'details', title: '' }, ctx()), 400, /Give the schedule a name/);
  throwsWith(() => C.act(doc, { t: 'nope' }, ctx()), 400, /not something a schedule does/);
});

test('when a clear-out is due: the first one on the day the row was added, then one cadence after the last; soon inside 14 days; a row with no period is a gap, never due', () => {
  let doc = sched();
  // On the day it was added, every row with a period is due for the first time.
  let st = C.state(doc, '2026-09-01');
  assert.deepStrictEqual(st.rows.map((r) => [r.label, r.status]), [['CCTV footage', 'due'], ['Payroll records', 'due'], ['Rejected CVs', 'due'], ['Staff health notes', 'gap']]);
  assert.deepStrictEqual([st.tot.due, st.tot.late, st.tot.gaps], [3, 0, 1]);
  assert.strictEqual(C.rowChip(st.rows[0]).label, 'First clear-out due');
  doc = mine(doc, pidOf(doc, 'Leo'), { t: 'run', rid: ridOf(doc, 'CCTV footage'), kind: 'done' }, '2026-11-03');
  doc = mine(doc, pidOf(doc, 'Maya'), { t: 'run', rid: ridOf(doc, 'Rejected CVs'), kind: 'done', c: 52 }, '2026-08-20');
  doc = mine(doc, pidOf(doc, 'Jo'), { t: 'run', rid: ridOf(doc, 'Payroll records'), kind: 'none' }, '2026-12-01');
  const at = (label, day) => { const r = row(doc, label, day); return [r.status, r.due, r.days, C.rowChip(r).label]; };
  assert.deepStrictEqual(at('CCTV footage', TODAY), ['due', '2026-12-03', 0, 'Due today']);
  assert.deepStrictEqual(at('CCTV footage', '2026-12-02'), ['soon', '2026-12-03', -1, 'Due tomorrow']);
  assert.deepStrictEqual(at('CCTV footage', '2026-11-19'), ['soon', '2026-12-03', -14, 'Due in 14 days']);
  assert.deepStrictEqual(at('CCTV footage', '2026-11-18'), ['ok', '2026-12-03', -15, 'Next Dec 3']);
  assert.deepStrictEqual(at('Rejected CVs', TODAY), ['late', '2026-11-20', 13, '13 days late']);
  assert.deepStrictEqual(at('Rejected CVs', '2026-11-21'), ['late', '2026-11-20', 1, '1 day late']);
  assert.deepStrictEqual(at('Payroll records', TODAY), ['ok', '2027-12-01', -363, 'Next Dec 1']);
  assert.deepStrictEqual(at('Staff health notes', TODAY), ['gap', '', 0, 'No period yet']);
  st = C.state(doc, TODAY);
  assert.deepStrictEqual(st.todo.map((r) => r.label), ['Rejected CVs', 'CCTV footage'], 'the latest first');
  assert.deepStrictEqual([st.tot.due, st.tot.late, st.tot.soon, st.tot.gaps, st.tot.ev], [2, 1, 0, 1, 3]);
  assert.deepStrictEqual([st.byPid[pidOf(doc, 'Maya')].due, st.byPid[pidOf(doc, 'Maya')].late, st.byPid[pidOf(doc, 'Leo')].due, st.byPid[pidOf(doc, 'Jo')].due], [1, 1, 1, 0]);
  assert.strictEqual(row(doc, 'Rejected CVs').cut, '2026-06-03');
  // No owner is counted, and a row whose owner was removed has none.
  doc = act(doc, { t: 'assign', rid: ridOf(doc, 'Payroll records'), pid: '' });
  assert.deepStrictEqual([C.state(doc, TODAY).tot.noowner, row(doc, 'Payroll records').pid], [1, '']);
  assert.strictEqual(C.state(blank(), TODAY).tot.rows, 0);
});

test('recording a clear-out: who, the day, the cut-off it was done to and how long that was - once a day per row; "checked, nothing to delete" counts; a number is a count, never a list', () => {
  let doc = sched();
  const cv = ridOf(doc, 'Rejected CVs'), maya = pidOf(doc, 'Maya');
  doc = act(doc, { t: 'run', rid: cv, kind: 'done', c: '214', n: 'Paper copies shredded too' });
  assert.deepStrictEqual(doc.ev, [{ t: 'done', rid: cv, label: 'Rejected CVs', d: TODAY, at: NOW, by: 'Sam', cut: '2026-06-03', from: 'end', keep: '6 months', c: 214, n: 'Paper copies shredded too' }]);
  assert.deepStrictEqual(doc.log.slice(-1).map((e) => [e.t, e.i, e.x]), [['run', 'Rejected CVs', 'done']]);
  throwsWith(() => C.act(doc, { t: 'run', rid: cv, kind: 'done' }, ctx()), 409, /already cleared out today/);
  throwsWith(() => C.mine(doc, maya, { t: 'run', rid: cv, kind: 'none' }, ctx()), 409, /already/);
  assert.strictEqual(row(doc, 'Rejected CVs').status, 'ok');
  assert.strictEqual(row(doc, 'Rejected CVs').due, '2027-03-03');
  doc = mine(doc, maya, { t: 'run', rid: cv, kind: 'none', c: 99 }, '2027-03-03');
  assert.deepStrictEqual([doc.ev[1].t, doc.ev[1].by, doc.ev[1].c, doc.ev[1].cut], ['none', 'Maya', undefined, '2026-09-03'], 'nothing deleted has no count');
  throwsWith(() => C.act(doc, { t: 'run', rid: cv, kind: 'maybe' }, ctx('2027-04-01')), 400, /Say what happened/);
  throwsWith(() => C.act(doc, { t: 'run', rid: cv, kind: 'done', c: 'Ana, Bea' }, ctx('2027-04-01')), 400, /whole number/);
  throwsWith(() => C.act(doc, { t: 'run', rid: cv, kind: 'done', n: `told ana${AT}example.com` }, ctx('2027-04-01')), 400, /No email/);
  throwsWith(() => C.act(doc, { t: 'run', rid: ridOf(doc, 'Staff health notes'), kind: 'done' }, ctx()), 409, /how long that is kept/);
  throwsWith(() => C.act(doc, { t: 'run', rid: 'r99999999', kind: 'done' }, ctx()), 404);
  throwsWith(() => C.act(doc, { t: 'run', rid: cv, kind: 'done' }, { now: 1, by: 'Sam' }), 500);
  // Taking the last one back: the keeper only, and the row is due again.
  doc = act(doc, { t: 'undorun', rid: cv }, '2027-03-04');
  assert.deepStrictEqual([doc.ev.length, row(doc, 'Rejected CVs', '2027-03-04').status], [1, 'late']);
  throwsWith(() => C.act(doc, { t: 'undorun', rid: ridOf(doc, 'CCTV footage') }, ctx()), 409, /Nothing has been cleared out/);
  throwsWith(() => C.mine(doc, maya, { t: 'undorun', rid: cv }, ctx()), 400);
  // The evidence keeps its label when the row is renamed or taken off.
  doc = act(doc, { t: 'delrow', rid: cv });
  assert.deepStrictEqual([doc.ev.length, doc.ev[0].label, C.rowIds(doc).length], [1, 'Rejected CVs', 3]);
  // Only the latest 500 are kept.
  let many = sched();
  many.ev = Array.from({ length: 500 }, (_x, i) => ({ t: 'done', rid: 'r00000000', label: 'Old', d: '2020-01-01', at: i, by: 'Sam', cut: '2019-01-01' }));
  many = act(many, { t: 'run', rid: ridOf(many, 'CCTV footage'), kind: 'done' });
  assert.deepStrictEqual([many.ev.length, many.ev[499].label, many.ev[0].at], [500, 'CCTV footage', 1]);
});

test('a hold: a reason is needed; while it stands nothing is due and no clear-out can be recorded, by anyone; lifting it makes the row due again; a held row cannot be taken off', () => {
  let doc = sched();
  const cv = ridOf(doc, 'Rejected CVs'), maya = pidOf(doc, 'Maya');
  throwsWith(() => C.act(doc, { t: 'hold', rid: cv, why: '' }, ctx()), 400, /Say why/);
  throwsWith(() => C.act(doc, { t: 'unhold', rid: cv }, ctx()), 409);
  doc = act(doc, { t: 'hold', rid: cv, why: 'Open dispute - keep everything' });
  assert.deepStrictEqual(doc.rows[cv].hold, { why: 'Open dispute - keep everything', at: NOW, by: 'Sam', d: TODAY });
  const r = row(doc, 'Rejected CVs');
  assert.deepStrictEqual([r.status, r.due, C.rowChip(r).label], ['hold', '', 'On hold']);
  assert.deepStrictEqual([C.state(doc, TODAY).tot.hold, C.state(doc, TODAY).todo.map((x) => x.label).includes('Rejected CVs')], [1, false]);
  throwsWith(() => C.act(doc, { t: 'run', rid: cv, kind: 'done' }, ctx()), 409, /on hold/);
  throwsWith(() => C.mine(doc, maya, { t: 'run', rid: cv, kind: 'done' }, ctx()), 409, /on hold/);
  throwsWith(() => C.act(doc, { t: 'hold', rid: cv, why: 'again' }, ctx()), 409);
  throwsWith(() => C.act(doc, { t: 'delrow', rid: cv }, ctx()), 409, /lift the hold first/);
  doc = act(doc, { t: 'unhold', rid: cv });
  assert.deepStrictEqual([doc.rows[cv].hold, row(doc, 'Rejected CVs').status], [undefined, 'late']);
  assert.deepStrictEqual(doc.log.slice(-2).map((e) => e.t), ['hold', 'unhold']);
});

test('an owner’s own door: record a clear-out, or say what is in the way (a note is required) - on the rows they look after, or it is a 404; what was in the way goes when the row is cleared or changes hands', () => {
  let doc = sched();
  const maya = pidOf(doc, 'Maya'), leo = pidOf(doc, 'Leo'), cv = ridOf(doc, 'Rejected CVs'), tv = ridOf(doc, 'CCTV footage');
  throwsWith(() => C.mine(doc, maya, { t: 'run', rid: tv, kind: 'done' }, ctx()), 404, /not on your list/);
  throwsWith(() => C.mine(doc, maya, { t: 'cant', rid: tv, n: 'x' }, ctx()), 404);
  throwsWith(() => C.mine(doc, 'p99999999', { t: 'run', rid: cv, kind: 'done' }, ctx()), 404);
  throwsWith(() => C.mine(doc, '__proto__', { t: 'run', rid: cv, kind: 'done' }, ctx()), 404);
  throwsWith(() => C.mine(doc, maya, { t: 'cant', rid: cv, n: '' }, ctx()), 400, /what is in the way/);
  for (const t of ['hold', 'editrow', 'delrow', 'assign', 'addrows', 'relink', 'approve']) throwsWith(() => C.mine(doc, maya, { t, rid: cv, why: 'x', label: 'x' }, ctx()), 400, /not something your list does/);
  doc = mine(doc, maya, { t: 'cant', rid: cv, n: 'No access to the old inbox' });
  assert.deepStrictEqual(doc.rows[cv].cant, { n: 'No access to the old inbox', at: NOW, by: 'Maya' });
  assert.deepStrictEqual([C.state(doc, TODAY).tot.cant, row(doc, 'Rejected CVs').status], [1, 'late'], 'it stays due');
  assert.deepStrictEqual(doc.log.slice(-1).map((e) => [e.t, e.by]), [['cant', 'Maya']]);
  const cleared = mine(doc, maya, { t: 'run', rid: cv, kind: 'done' });
  assert.strictEqual(cleared.rows[cv].cant, undefined);
  assert.strictEqual(mine(doc, maya, { t: 'uncant', rid: cv }).rows[cv].cant, undefined);
  assert.strictEqual(act(doc, { t: 'clearcant', rid: cv }).rows[cv].cant, undefined);
  const moved = act(doc, { t: 'assign', rid: cv, pid: leo });
  assert.deepStrictEqual([moved.rows[cv].pid, moved.rows[cv].cant], [leo, undefined]);
  throwsWith(() => C.mine(moved, maya, { t: 'run', rid: cv, kind: 'done' }, ctx()), 404, /not on your list/);
  assert.strictEqual(C.mine(moved, leo, { t: 'run', rid: cv, kind: 'done' }, ctx()).set.ev.length, 1);
  throwsWith(() => C.act(doc, { t: 'assign', rid: cv, pid: 'p99999999' }, ctx()), 404);
  assert.deepStrictEqual(C.act(doc, { t: 'assign', rid: cv, pid: maya }, ctx()), { set: {}, del: [] }, 'the same owner changes nothing');
});

test('the approver’s door: a name, then approve the schedule as it stands - not while a row has no period, not an empty one - or ask for changes with a note; nothing else', () => {
  let doc = sched();
  throwsWith(() => C.sign(doc, { t: 'approve', name: '' }, ctx()), 400, /Type your name/);
  throwsWith(() => C.sign(doc, { t: 'approve', name: 'Dana' }, ctx()), 409, /1 kind of data has no period yet/);
  throwsWith(() => C.sign(blank(), { t: 'approve', name: 'Dana' }, ctx()), 409, /nothing in the schedule/);
  throwsWith(() => C.sign(doc, { t: 'ask', name: 'Dana', n: '' }, ctx()), 400, /what should change/);
  throwsWith(() => C.sign(doc, { t: 'approve', name: `dana${AT}example.com` }, ctx()), 400, /No email/);
  for (const t of ['run', 'editrow', 'hold', 'delrow', 'addrows', 'relinkok']) throwsWith(() => C.sign(doc, { t, name: 'Dana', rid: ridOf(doc, 'CCTV footage'), label: 'x' }, ctx()), 400, /not something an approval does/);
  assert.strictEqual(C.approvalOf(doc).status, 'none');
  doc = sign(doc, { t: 'ask', name: 'Dana', n: 'Health notes need a period' });
  assert.deepStrictEqual(doc.review, { at: NOW, by: 'Dana', n: 'Health notes need a period' });
  doc = act(doc, { t: 'editrow', rid: ridOf(doc, 'Staff health notes'), label: 'Staff health notes', n: 3, unit: 'y', from: 'end' });
  doc = sign(doc, { t: 'approve', name: 'Dana' });
  assert.deepStrictEqual([doc.review, doc.approval.by, doc.approval.d, Object.keys(doc.approval.fp).length], [undefined, 'Dana', TODAY, 4]);
  const ap = C.approvalOf(doc);
  assert.deepStrictEqual([ap.status, ap.changed, ap.by, ap.d], ['ok', [], 'Dana', TODAY]);
  assert.match(ap.ref, /^AP-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  assert.deepStrictEqual(doc.log.slice(-1).map((e) => [e.t, e.by, e.x]), [['approve', 'Dana', '4']]);
});

test('what an approval covers: what is kept, why, how long, from when and how often - change any of those, add a row or take one off and the schedule is no longer approved as it stands; where it lives, who owns it, a hold and a clear-out change nothing', () => {
  let doc = act(blank(), { t: 'addrows', rows: ROWS.slice(0, 3) }, '2026-09-01');
  doc = sign(doc, { t: 'approve', name: 'Dana' }, '2026-09-02');
  const cv = ridOf(doc, 'Rejected CVs'), base = { rid: cv, label: 'Rejected CVs', n: 6, unit: 'm', from: 'end', every: 3, where: 'Hiring inbox', basis: 'need' };
  const ref = C.approvalOf(doc).ref;
  // Things that do not touch it.
  let same = act(doc, { t: 'editrow', ...base, where: 'New ATS' });
  same = act(same, { t: 'assign', rid: cv, pid: pidOf(doc, 'Leo') });
  same = act(same, { t: 'hold', rid: cv, why: 'Dispute' });
  same = act(same, { t: 'run', rid: ridOf(doc, 'CCTV footage'), kind: 'done' });
  same = act(same, { t: 'addpeople', names: ['Ana'] });
  assert.deepStrictEqual([C.approvalOf(same).status, C.approvalOf(same).ref], ['ok', ref]);
  assert.ok(!same.log.some((e) => e.t === 'edit'), 'moving where it lives is not a change to the schedule');
  // Things that do.
  for (const over of [{ n: 12 }, { unit: 'y' }, { from: 'made' }, { every: 6 }, { basis: 'law' }, { label: 'Rejected applicants' }, { cat: 'other' }]) {
    const ch2 = act(doc, { t: 'editrow', ...base, ...over });
    const a = C.approvalOf(ch2);
    assert.deepStrictEqual([a.status, a.changed], ['changed', [cv]], JSON.stringify(over));
    assert.ok(C.state(ch2, TODAY).rows.find((r) => r.rid === cv).changed);
    assert.strictEqual(ch2.log.slice(-1)[0].t, 'edit');
  }
  const added = act(doc, { t: 'addrows', rows: [{ label: 'Newsletter list' }] });
  assert.deepStrictEqual([C.approvalOf(added).status, C.approvalOf(added).changed], ['changed', [ridOf(added, 'Newsletter list')]]);
  const removed = act(doc, { t: 'delrow', rid: cv });
  assert.deepStrictEqual([C.approvalOf(removed).status, C.approvalOf(removed).changed, C.approvalOf(removed).gone], ['changed', [], 1]);
  // Changing it back is the approved schedule again; approving again is a new reference.
  const back = act(act(doc, { t: 'editrow', ...base, n: 12 }), { t: 'editrow', ...base });
  assert.strictEqual(C.approvalOf(back).status, 'ok');
  const again = sign(act(doc, { t: 'editrow', ...base, n: 12 }), { t: 'approve', name: 'Dana' }, '2026-12-03');
  assert.deepStrictEqual([C.approvalOf(again).status, C.approvalOf(again).ref === ref], ['ok', false]);
  assert.strictEqual(C.print(doc.rows[cv]), 'Rejected CVs|hr|need|6|m|end|3');
});

test('what each side is shown: an owner gets the rows they look after and their evidence - no other owner, row, log or link key; the approver gets the schedule to read - no evidence, no log, no key; the keeper never gets a key hash or an account tag', () => {
  let doc = sched();
  doc.host.owner = 'TAG';
  const maya = pidOf(doc, 'Maya'), leo = pidOf(doc, 'Leo');
  doc = mine(doc, maya, { t: 'run', rid: ridOf(doc, 'Rejected CVs'), kind: 'done', c: 5 });
  doc = mine(doc, leo, { t: 'run', rid: ridOf(doc, 'CCTV footage'), kind: 'done' });
  doc = act(doc, { t: 'hold', rid: ridOf(doc, 'Payroll records'), why: 'Audit' });
  doc = sign(doc, { t: 'ask', name: 'Dana', n: 'Fix the gap' });
  const h = C.view(doc, { role: 'host' });
  assert.deepStrictEqual(Object.keys(h).sort(), ['ev', 'host', 'id', 'log', 'people', 'review', 'role', 'rows', 'sign', 't', 'title', 'you']);
  assert.deepStrictEqual([h.host, h.sign, h.ev.length, Object.keys(h.people).length], [{ name: 'Sam' }, { k: 'S'.repeat(22) }, 2, 3]);
  assert.ok(!JSON.stringify(h).includes('keyHash') && !JSON.stringify(h).includes('TAG'));
  const o = C.view(doc, { role: 'owner', pid: maya });
  assert.deepStrictEqual(Object.keys(o).sort(), ['ev', 'host', 'id', 'people', 'role', 'rows', 't', 'title', 'you']);
  assert.deepStrictEqual([o.role, o.people, o.you, Object.values(o.rows).map((r) => r.label).sort(), o.ev.map((e) => e.label)], ['owner', { [maya]: { name: 'Maya' } }, { pid: maya, name: 'Maya' }, ['Rejected CVs', 'Staff health notes'], ['Rejected CVs']]);
  const os = JSON.stringify(o);
  for (const secret of ['Leo', 'Jo"', 'CCTV', 'Payroll', 'Audit', 'Dana', 'Fix the gap', doc.people[maya].k, doc.people[leo].k, 'S'.repeat(22), 'keyHash']) assert.ok(!os.includes(secret), `an owner is sent ${secret}`);
  const a = C.view(doc, { role: 'approver' });
  assert.deepStrictEqual(Object.keys(a).sort(), ['ev', 'host', 'id', 'people', 'review', 'role', 'rows', 't', 'title', 'you']);
  assert.deepStrictEqual([a.role, a.ev, a.you, Object.keys(a.rows).length, Object.values(a.people).map((p) => Object.keys(p))], ['approver', [], { approver: true }, 4, [['name'], ['name'], ['name']]]);
  const as = JSON.stringify(a);
  for (const secret of [doc.people[maya].k, 'S'.repeat(22), 'keyHash', '"log"', '"cant"', '"c":5']) assert.ok(!as.includes(secret), `the approver is sent ${secret}`);
  assert.ok(as.includes('Audit'), 'the approver sees that a row is on hold, and why');
  // The page runs the same state on each.
  assert.deepStrictEqual([C.state(o, TODAY).tot.rows, C.state(a, TODAY).tot.rows, C.state(h, TODAY).tot.rows], [2, 4, 4]);
});

test('references and the evidence in words: one for each clear-out and one for an approval, worked out from the record - the same on every copy, different when anything in it differs', () => {
  let doc = sched();
  const maya = pidOf(doc, 'Maya');
  doc = mine(doc, maya, { t: 'run', rid: ridOf(doc, 'Rejected CVs'), kind: 'done', c: 214, n: 'Paper too' });
  const e = doc.ev[0], ref = C.evRef(doc.id, e);
  assert.match(ref, /^SH-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  assert.strictEqual(C.evRef(doc.id, C.view(doc, { role: 'owner', pid: maya }).ev[0]), ref, 'the owner’s copy carries the same reference');
  assert.strictEqual(C.evRef(doc.id, C.view(doc, { role: 'host' }).ev[0]), ref);
  for (const over of [{ c: 215 }, { d: '2026-12-04' }, { by: 'Leo' }, { cut: '2026-06-04' }, { t: 'none' }]) assert.notStrictEqual(C.evRef(doc.id, { ...e, ...over }), ref, JSON.stringify(over));
  assert.notStrictEqual(C.evRef('ZZZZbbbbCCCCdddd', e), ref);
  assert.strictEqual(C.evSays(e), 'Rejected CVs - deleted 214 records (everything from before Jun 3, 2026, kept 6 months) - Maya, Dec 3, 2026 - “Paper too”');
  assert.strictEqual(C.evSays({ ...e, t: 'none', c: 0, n: '' }), 'Rejected CVs - checked, nothing to delete (everything from before Jun 3, 2026, kept 6 months) - Maya, Dec 3, 2026');
  assert.strictEqual(C.evSays({ ...e, c: 1, n: '' }).includes('deleted 1 record '), true);
});

test('the reminder: a hello to go with the link, a plain one when something is due, a firmer one past a month - with the link, the keeper’s name and never a threat', () => {
  let doc = sched();
  const maya = pidOf(doc, 'Maya'), jo = pidOf(doc, 'Jo');
  const due = C.nudge(doc, maya, '2026-09-10', 'LINK');
  assert.strictEqual(due.stage, 'due');
  assert.strictEqual(due.text, 'Hi Maya - one clear-out is due: Rejected CVs. Your list says exactly what to delete, and takes a minute to tick off: LINK\nThanks - Sam');
  const firm = C.nudge(doc, maya, TODAY, 'LINK');
  assert.strictEqual(firm.stage, 'firm'); assert.match(firm.text, /more than a month overdue: Rejected CVs\..*say on your list what is in the way.*LINK\nThanks - Sam$/s);
  doc = mine(doc, jo, { t: 'run', rid: ridOf(doc, 'Payroll records'), kind: 'done' }, '2026-09-02');
  const hello = C.nudge(doc, jo, TODAY, 'LINK');
  assert.deepStrictEqual([hello.stage, hello.text], ['hello', 'Hi Jo - you look after 1 kind of data on our retention schedule: Payroll records. Your own list, with what is due and when, is here: LINK\nThanks - Sam']);
  assert.deepStrictEqual(C.nudge(doc, 'p99999999', TODAY, 'LINK'), { stage: '', text: '' });
  for (const n of [due, firm, hello]) assert.ok(!/fine|penalt|regulator|disciplin|legal action|must|breach|report you/i.test(n.text), n.text);
});

test('a pasted list: what it is, then how long, where and who, by commas or tabs; a period anywhere on the line is read; no period gets the starting point, marked suggested; a header row is skipped; a line that cannot be read is reported', () => {
  const p = C.parseRows(['Kind of data, Retention period, Where, Owner', 'Rejected CVs, 6 months, Hiring inbox, Maya', 'CCTV footage', 'Payroll\t7 years\tPayroll system\tJo', 'Visitor book, Front desk, Leo, 90 days', 'Whiteboard photos, , , Leo', '', 'Support tickets, 2 yrs, quarterly', `Leads, 1 year, CRM, ana${AT}example.com`, 'A, 1 year, b, c, d'].join('\n'));
  assert.deepStrictEqual(p.rows.map((r) => [r.label, r.n, r.unit, r.where, r.who, r.g || 0, r.every]), [
    ['Rejected CVs', 6, 'm', 'Hiring inbox', 'Maya', 0, 3], ['CCTV footage', 30, 'd', '', '', 1, 1], ['Payroll', 7, 'y', 'Payroll system', 'Jo', 0, 12],
    ['Visitor book', 90, 'd', 'Front desk', 'Leo', 0, 3], ['Whiteboard photos', 0, '', '', 'Leo', 0, 3], ['Support tickets', 2, 'y', '', '', 0, 3]]);
  assert.deepStrictEqual(p.errors.map((e) => e.line), [9, 10]);
  assert.match(p.errors[0].why, /No email/); assert.match(p.errors[1].why, /Too many columns/);
  assert.deepStrictEqual(C.parseRows(''), { rows: [], errors: [] });
  // What it reads goes straight in.
  const doc = act(blank(), { t: 'addrows', rows: p.rows });
  assert.deepStrictEqual([C.rowIds(doc).length, C.personIds(doc).length, C.state(doc, TODAY).tot.guessed, C.state(doc, TODAY).tot.gaps], [6, 3, 1, 1]);
});

test('the two CSVs: the schedule as it stands and every clear-out with its reference - and a cell a spreadsheet would run is defused', () => {
  let doc = act(blank(), { t: 'addrows', rows: ROWS.concat([{ label: '=SUM(A1)', n: 1, unit: 'y', where: '+danger', who: 'Jo' }]) }, '2026-09-01');
  doc = mine(doc, pidOf(doc, 'Maya'), { t: 'run', rid: ridOf(doc, 'Rejected CVs'), kind: 'done', c: 52, n: 'Said "done", twice' }, '2026-11-20');
  doc = act(doc, { t: 'hold', rid: ridOf(doc, 'Payroll records'), why: 'Audit, open' });
  const plan = C.csvPlan(doc, TODAY).split('\r\n');
  assert.strictEqual(plan[0], 'Kind of data,Category,Where it lives,Why it is kept,Kept for,Counted from,Cleared out,Owner,Status,Next clear-out,Last clear-out,Approved,Hold');
  assert.strictEqual(plan.length, 7);
  assert.ok(plan.includes('Rejected CVs,People & hiring,Hiring inbox,A business need,6 months,After the person left or the account closed,Every quarter,Maya,Next Feb 20,2027-02-20,2026-11-20,no,'));
  assert.ok(plan.includes('Payroll records,Money & tax,Payroll system,A law says to keep it,7 years,After the end of its financial year,Once a year,Jo,On hold,,,no,"Audit, open"'));
  assert.ok(plan.some((l) => l.startsWith('\'=SUM(A1),Other,\'+danger,')));
  assert.ok(plan.includes('Staff health notes,People & hiring,,,,,Every quarter,Maya,No period yet,,,no,'));
  const ev = C.csvEv(doc).split('\r\n');
  assert.strictEqual(ev[0], 'Reference,Date,Kind of data,What happened,Records,Everything from before,Kept for,Done by,Note');
  assert.strictEqual(ev[1], `${C.evRef(doc.id, doc.ev[0])},2026-11-20,Rejected CVs,Deleted,52,2026-05-20,6 months,Maya,"Said ""done"", twice"`);
  assert.strictEqual(ev.length, 3);
});

test('the log: one line for everything that happened, the latest 200 kept, and every kind of event has words', () => {
  let doc = sched();
  const cv = ridOf(doc, 'Rejected CVs'), maya = pidOf(doc, 'Maya');
  doc = act(doc, { t: 'editrow', rid: cv, label: 'Rejected CVs', n: 12, unit: 'm', from: 'end' });
  doc = act(doc, { t: 'assign', rid: cv, pid: '' }); doc = act(doc, { t: 'assign', rid: cv, pid: maya });
  doc = act(doc, { t: 'hold', rid: cv, why: 'Dispute' }); doc = act(doc, { t: 'unhold', rid: cv });
  doc = mine(doc, maya, { t: 'cant', rid: cv, n: 'No access' });
  doc = mine(doc, maya, { t: 'run', rid: cv, kind: 'none' }); doc = act(doc, { t: 'undorun', rid: cv });
  doc = act(doc, { t: 'run', rid: cv, kind: 'done' });
  doc = sign(doc, { t: 'ask', name: 'Dana', n: 'x' });
  doc = act(doc, { t: 'delrow', rid: ridOf(doc, 'Staff health notes') });
  doc = sign(doc, { t: 'approve', name: 'Dana' });
  assert.deepStrictEqual(doc.log.map(C.logLine), [
    'Sam added 4 kinds of data', 'Sam changed Rejected CVs', 'Rejected CVs has no owner now', 'Rejected CVs is now looked after by Maya',
    'Sam put Rejected CVs on hold - “Dispute”', 'Sam lifted the hold on Rejected CVs', 'Maya could not clear out Rejected CVs', 'Maya checked Rejected CVs - nothing to delete',
    'Sam took back the last clear-out of Rejected CVs', 'Sam cleared out Rejected CVs', 'Dana asked for changes before approving', 'Sam took Staff health notes off the schedule', 'Dana approved the schedule (3 kinds of data)']);
  assert.strictEqual(C.logLine({ t: 'nope' }), '');
  let long = sched();
  for (let i = 0; i < 205; i++) long = act(long, { t: i % 2 ? 'unhold' : 'hold', rid: ridOf(long, 'CCTV footage'), why: 'x' });
  assert.strictEqual(long.log.length, 200);
});

test('no clock and no dice in the rules: "now", "today", every id and every link key are handed in', () => {
  const src = read('public/shred-core.js').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  assert.ok(!/Date\.now|new Date\(\s*\)|Math\.random|crypto|performance\.now|localStorage|fetch\(|document\.|window\./.test(src));
  const a = C.act(blank(), { t: 'addpeople', names: ['Ana'] }, { now: 5, ids: ['xaaaaaaaa'], keys: ['K'.repeat(22)] });
  assert.deepStrictEqual(a, { set: { 'people.paaaaaaaa': { name: 'Ana', ts: 5, k: 'K'.repeat(22) } }, del: [] });
  throwsWith(() => C.act(blank(), { t: 'addpeople', names: ['Ana'] }, { now: 5, ids: [], keys: [] }), 500);
  throwsWith(() => C.act(blank(), { t: 'addpeople', names: ['Ana'] }, { now: 5, ids: ['xaaaaaaaa'], keys: ['short'] }), 500);
  throwsWith(() => C.act(blank(), { t: 'addrows', rows: [{ label: 'x' }] }, { now: 5, ids: ['xaaaaaaaa'], keys: [] }), 500);
  throwsWith(() => C.sign(act(blank(), { t: 'addrows', rows: [ROWS[0]] }), { t: 'approve', name: 'Dana' }, { now: 5 }), 500);
  seq = 5000; const one = JSON.stringify(sched()); seq = 5000; const two = JSON.stringify(sched());
  assert.strictEqual(one, two);
  assert.deepStrictEqual(C.patch({ a: { b: 1, c: 2 } }, { set: { 'a.d.e': 3 }, del: ['a.b', 'x.y'] }), { a: { c: 2, d: { e: 3 } } });
  assert.ok(C.expired({ updatedAt: new Date(NOW - 401 * DAY).toISOString() }, NOW) && !C.expired({ updatedAt: new Date(NOW - 399 * DAY).toISOString() }, NOW) && C.expired({}, NOW));
});

test('the made-up schedule: built by the same rules, every text clean; approved in September and two rows added since; the CVs 13 days late with a reason, the CCTV due today, the contracts on hold, the health notes with no period; three seats', () => {
  const doc = D.build(), st = C.state(doc, D.TODAY);
  assert.deepStrictEqual([D.TODAY, doc.title, doc.host.name], ['2026-12-03', 'Harbour & Finch', 'Sam']);
  assert.deepStrictEqual(st.tot, { people: 3, rows: 10, due: 3, late: 2, soon: 1, hold: 1, gaps: 1, noowner: 1, cant: 1, guessed: 1, ev: 12 });
  assert.deepStrictEqual(st.todo.map((r) => [r.label, C.rowChip(r).label]), [['Rejected applicants’ CVs', '13 days late'], ['Newsletter subscribers', '5 days late'], ['CCTV footage', 'Due today']]);
  assert.deepStrictEqual(st.soon.map((r) => [r.label, C.rowChip(r).label]), [['Visitor sign-in book', 'Due in 7 days']]);
  assert.deepStrictEqual([st.approval.status, st.approval.by, st.approval.d, st.approval.changed.map((id) => doc.rows[id].label)], ['changed', 'Dana', '2026-09-01', ['Newsletter subscribers', 'Staff health notes']]);
  const cv = st.rows.find((r) => r.label.startsWith('Rejected'));
  assert.deepStrictEqual([cv.cant.n, cv.cant.by, cv.cut], ['Waiting for access to the old hiring inbox', 'Maya', '2026-06-03']);
  for (const s of [doc.title].concat(Object.values(doc.people).map((p) => p.name), Object.values(doc.rows).flatMap((r) => [r.label, r.where, r.hold ? r.hold.why : '']), doc.ev.map((e) => e.n || ''))) assert.strictEqual(C.refuse(s), '', s);
  assert.strictEqual(JSON.stringify(D.build()), JSON.stringify(doc), 'the same every time');
  const o = C.view(doc, D.who(doc, 'owner')), a = C.view(doc, D.who(doc, 'approver'));
  assert.deepStrictEqual([o.you.name, Object.keys(o.rows).length, C.state(o, D.TODAY).todo.length, a.role, Object.keys(a.rows).length, C.view(doc, D.who(doc)).role], ['Maya', 3, 1, 'approver', 10, 'host']);
  // Clearing the three that are due is "all clear".
  let d2 = doc;
  for (const r of st.todo) d2 = C.patch(d2, C.act(d2, { t: 'run', rid: r.rid, kind: 'done' }, ctx(D.TODAY)));
  assert.strictEqual(C.state(d2, D.TODAY).tot.due, 0);
});

test('what the phone keeps: its schedules, the lists opened from an owner’s link, the approver’s links, the last name used and the last copy - cleaned on the way in and out; storage that throws falls back to memory', () => {
  const mem = {}; const ls = { getItem: (k) => (k in mem ? mem[k] : null), setItem: (k, v) => { mem[k] = String(v); }, removeItem: (k) => { delete mem[k]; } };
  const st = S.create(ls);
  assert.ok(st.persistent());
  st.putList([{ id: 'AAAAbbbbCCCCdddd', title: '<b>Harbour</b>', extra: 1 }, { id: 'AAAAbbbbCCCCdddd', title: 'again' }, { id: 'bad' }, null]);
  assert.deepStrictEqual(st.getList(), [{ id: 'AAAAbbbbCCCCdddd', title: 'Harbour' }]);
  const k = 'A'.repeat(22);
  st.putMine([{ id: 'AAAAbbbbCCCCdddd', pid: 'p00000001', k, title: 'Harbour', name: 'Maya', x: 1 }, { id: 'AAAAbbbbCCCCdddd', pid: 'p00000001', k }, { id: 'AAAAbbbbCCCCdddd', pid: 'nope', k }, { id: 'AAAAbbbbCCCCdddd', pid: 'p00000002', k: 'short' }]);
  assert.deepStrictEqual(st.getMine(), [{ id: 'AAAAbbbbCCCCdddd', pid: 'p00000001', k, title: 'Harbour', name: 'Maya' }]);
  st.putOks([{ id: 'AAAAbbbbCCCCdddd', k, title: 'Harbour', x: 1 }, { id: 'AAAAbbbbCCCCdddd', k }, { id: 'nope', k }, { id: 'BBBBbbbbCCCCdddd', k: 'short' }]);
  assert.deepStrictEqual(st.getOks(), [{ id: 'AAAAbbbbCCCCdddd', k, title: 'Harbour' }]);
  st.putPrefs({ name: 'Sam <3', cur: 'nope', tab: 'plan', junk: 1 });
  assert.deepStrictEqual(st.getPrefs(), { name: 'Sam', cur: '', tab: 'plan' });
  assert.deepStrictEqual(S.TABS, ['now', 'plan', 'people', 'more']);
  const v = C.view(sched(), { role: 'host' });
  st.putLast(v, 7);
  assert.deepStrictEqual([st.getLast().g.id, st.getLast().at], [v.id, 7]);
  st.putLast({ id: 'nope' }, 8); st.putLast({ ...v, role: 'admin' }, 9);
  assert.strictEqual(st.getLast().at, 7, 'a copy that is not a schedule is not kept');
  st.clearLast(); assert.strictEqual(st.getLast(), null);
  mem[S.KEYS.list] = '{not json'; assert.deepStrictEqual(st.getList(), []);
  assert.deepStrictEqual(Object.values(S.KEYS).every((key) => key.startsWith('shred-')), true);
  const broken = S.create({ getItem() { throw new Error('no'); }, setItem() { throw new Error('no'); }, removeItem() { throw new Error('no'); } });
  assert.ok(!broken.persistent());
  broken.putList([{ id: 'AAAAbbbbCCCCdddd', title: 'x' }]);
  assert.strictEqual(broken.getList().length, 1);
});

/* ---------------- the look, the page's promises, the copy ---------------- */

test('every text colour holds 4.5:1 on its surface in both themes; the lab card’s two colours hold white text, are the farthest free colours from every other card (16.4+ in CIE Lab, 20+ from the cards that demand it) and its emoji is on no other card - drop #80, dated 2026-12-03; 44px targets; motion only when asked for; no gradients', () => {
  const css = read('public/app.css');
  const tokens = (block) => Object.fromEntries([...block.matchAll(/--([a-z0-9-]+):\s*(#[0-9a-f]{6})/gi)].map((m) => [m[1], m[2].toLowerCase()]));
  const light = tokens(css.slice(css.indexOf(':root {'), css.indexOf('@media (prefers-color-scheme: dark)')));
  const darkBlock = css.slice(css.indexOf(':root[data-theme="dark"]'));
  const dark = tokens(darkBlock.slice(0, darkBlock.indexOf('}')));
  assert.deepStrictEqual(tokens(css.slice(css.indexOf('@media (prefers-color-scheme: dark)'), css.indexOf(':root[data-theme="dark"]'))), dark, 'both dark blocks agree');
  assert.deepStrictEqual([light.bg, dark.bg, light.accent, dark.accent], ['#ffffff', '#000000', '#004400', '#a4e5a4']);
  for (const [name, t] of [['light', light], ['dark', dark]]) {
    const ok = (fg, bg, min) => assert.ok(ratio(t[fg], t[bg]) >= (min || 4.5), `${name} ${fg} on ${bg}: ${ratio(t[fg], t[bg]).toFixed(2)}`);
    for (const fg of ['text', 'muted', 'link']) for (const bg of ['bg', 'card2', 'sheet']) ok(fg, bg);
    ok('accent-ink', 'accent'); ok('link', 'accent-bg'); ok('text', 'accent-bg'); ok('accent', 'accent-bg'); ok('bg', 'text'); ok('accent', 'bg'); ok('accent', 'sheet');
    for (const k of ['good', 'warn', 'bad']) { ok(k, `${k}-bg`); ok(k, 'bg'); ok(k, 'sheet'); }
  }
  const LAB = require('../../../lab');
  const lab = LAB.get('shred');
  assert.ok(lab, 'Shred is in lab.js');
  assert.deepStrictEqual([lab.dropped, lab.status, LAB.APPS.indexOf(lab) + 1], ['2026-12-03', 'testing', 80]);
  assert.deepStrictEqual([lab.color, lab.color2, light.brand, light.accent], ['#004400', '#000068', '#004400', '#004400']);
  assert.ok(ratio('#ffffff', lab.color) >= 4.5 && ratio('#ffffff', lab.color2) >= 4.5, 'the lab card colours hold white text');
  // Stroll's rule: the farthest free colours from every card that existed
  // when Shred dropped (16.4, rounded, is what was left), and 20+ from each card
  // whose own test demands 20 of every other card.
  const STRICT = ['snug', 'ladle', 'spotted', 'reset', 'trek', 'stars', 'punch', 'arrivals', 'baste', 'doorbuster'];
  const mineAt = LAB.APPS.indexOf(lab);
  LAB.APPS.forEach((a, i) => {
    if (a.slug === 'shred') return;
    assert.notStrictEqual(a.emoji.replace(/️/g, ''), lab.emoji.replace(/️/g, ''), `${a.slug} has the same emoji`);
    if (i > mineAt) return; // a later card answers for its own distance
    const min = STRICT.includes(a.slug) ? 20 : 16.3;
    for (const c of [a.color, a.color2]) for (const own of [lab.color, lab.color2]) assert.ok(labDist(own, c) >= min, `${own} is ${labDist(own, c).toFixed(1)} from ${a.slug}'s ${c}`);
  });
  // What the comment in lab.js says was measured.
  assert.strictEqual(Math.min(labDist(lab.color, LAB.get('feedfix').color), labDist(lab.color, LAB.get('feedfix').color2)).toFixed(1), '16.4');
  assert.strictEqual(Math.min(labDist(lab.color2, LAB.get('haul').color), labDist(lab.color2, LAB.get('haul').color2)).toFixed(1), '16.9');
  assert.deepStrictEqual([ratio('#ffffff', lab.color).toFixed(2), ratio('#ffffff', lab.color2).toFixed(2)], ['11.50', '17.50']);
  assert.ok(labDist(lab.color, lab.color2) >= 20);
  assert.strictEqual(lab.features.length, 4);
  assert.ok(read('public/icon.svg').includes(lab.color) && read('public/manifest.webmanifest').includes(lab.color));
  // Targets.
  assert.match(css, /\.btn \{[^}]*min-height: 48px/); assert.match(css, /\.btn\.small \{[^}]*min-height: 44px/);
  assert.match(css, /\.tabbar button \{[^}]*min-height: 48px/); assert.match(css, /\.input \{[^}]*min-height: 48px/);
  assert.match(css, /\.link-btn \{[^}]*min-height: 44px/); assert.match(css, /\.item \{[^}]*min-height: 56px/);
  assert.match(css, /\.seg button \{[^}]*min-height: 44px/); assert.match(css, /\.opts button \{[^}]*min-height: 48px/);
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
  for (const f of ['public/app.css', 'public/app.js', 'public/index.html', 'public/shred-core.js', 'public/shred-store.js', 'public/demo.js', 'public/sw.js', 'public/manifest.webmanifest', 'server.js', 'lib/books.js', 'lib/store.js', 'package.json']) assert.ok(!/handback|\bkit\b|laptop|check(ed)? in\b|cupboard|kit register/i.test(read(f)), `${f} still talks about a kit register`);
});

test('the page’s promises: no inline script, handler or style attribute anywhere; every script and style is this app’s own; the verify banner is wired; the worker keeps every file the page loads and never the API; a link’s key rides in a header, never a URL', () => {
  const html = read('public/index.html');
  assert.ok(!/<script(?![^>]*\bsrc=)/i.test(html), 'an inline script');
  assert.ok(!/\son[a-z]+\s*=/i.test(html) && !/\sstyle\s*=/i.test(html) && !/<style/i.test(html));
  const srcs = [...html.matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]);
  assert.deepStrictEqual(srcs, ['shred-core.js', 'demo.js', 'shred-store.js', 'qr.js', 'passkey-client.js', 'verify-banner.js', 'app.js']);
  assert.ok(html.includes('<script src="verify-banner.js" data-mount="api/auth" defer></script>'));
  for (const m of html.matchAll(/(?:href|src)="([^"]+)"/g)) assert.ok(!/^(https?:)?\/\//.test(m[1]) && !m[1].startsWith('/'), `${m[1]} is not relative`);
  const js = read('public/app.js');
  assert.ok(!/style\s*=|\.style\.|setAttribute\('style|\son[a-z]+=|innerHTML\s*=\s*[^;]*<script/i.test(js), 'the page writes a style or a handler');
  assert.ok(!/geolocation|getUserMedia|Notification|navigator\.contacts|eval\(|new Function/.test(js));
  assert.match(js, /navigator\.serviceWorker\.register\('sw\.js', \{ scope: '\.\/' \}\)/);
  assert.match(js, /var BASE = new URL\('\.', document\.baseURI\)\.pathname;/);
  assert.ok(!/fetch\(['"]\//.test(js), 'a URL that is not relative to BASE');
  assert.ok(js.includes("{ 'X-Shred-Link': link.k }") && js.includes("history.replaceState(null, '', BASE + '#' + (link.pid ? 'mine' : 'ok'));"));
  assert.ok(!/api\/[ha]\/[^'"]*\+[^;]*\.k\b/.test(js), 'the key is never put in a URL');
  const sw = read('public/sw.js');
  const shell = JSON.parse(/var SHELL = (\[[^\]]+\]);/.exec(sw)[1].replace(/'/g, '"'));
  for (const f of [...srcs, 'app.css', 'icon.svg', 'manifest.webmanifest']) assert.ok(shell.includes(f), `${f} is not kept for offline`);
  for (const f of shell.slice(1)) assert.ok(fs.existsSync(path.join(ROOT, 'public', f)), `${f} does not exist`);
  assert.ok(sw.includes("rel.indexOf('api/') === 0") && sw.includes("k.indexOf('shred-') === 0"));
  const man = JSON.parse(read('public/manifest.webmanifest'));
  assert.deepStrictEqual([man.start_url, man.scope, man.name], ['./', './', 'Shred']);
  const tabs = [...html.matchAll(/data-act="tab" data-tab="([a-z]+)"/g)].map((m) => m[1]);
  assert.deepStrictEqual(tabs, [...S.TABS, ...S.TABS]);
  // Every data-act the page writes has a branch in the one click listener.
  const acts = new Set([...(html + js).matchAll(/data-act="([a-z]+)"/g)].map((m) => m[1]));
  assert.ok(acts.size >= 45, String(acts.size));
  for (const a of acts) assert.ok(js.includes(`a === '${a}'`), `nothing handles data-act="${a}"`);
  // Every action the page sends is one a door knows.
  const core = read('public/shred-core.js');
  const sent = new Set([...js.matchAll(/\{ t: '([a-z]+)'/g)].map((m) => m[1]).concat([...js.matchAll(/body\.t = '([a-z]+)'/g)].map((m) => m[1])));
  assert.ok(sent.size >= 18, String(sent.size));
  for (const t of sent) assert.ok(core.includes(`case '${t}':`), `no rule for ${t}`);
  // Every class the page writes for this app exists in the stylesheet.
  const css = read('public/app.css');
  for (const c of ['hb', 'hb-head', 'cut', 'cant', 'wrapline', 'opts', 'tall', 'fin', 'bow', 'you', 'quietline', 'okline', 'figs', 'av', 'qrbox', 'addbar', 'empty', 'big', 'chips', 'noprint', 'two']) assert.ok(new RegExp(`\\.${c}[ .{:,]`).test(css), `.${c} has no style`);
  assert.strictEqual(typeof QR.svg, 'function');
});

test('the copy and the switches: no model is called and none is claimed; the page says what is kept, that it deletes nothing itself, that a suggested period is not legal advice, and that a reference is not a signature; SHRED_MEMORY is refused on Cloud Run', () => {
  const server = read('server.js');
  assert.ok(!/anthropic|messages\.create|LAB_AI_GUARD|requireBudget/i.test(server.replace(/\/\/.*$/gm, '')), 'Shred calls no model');
  const pkg = JSON.parse(read('package.json'));
  assert.deepStrictEqual(Object.keys(pkg.dependencies).sort(), ['@google-cloud/firestore', '@simplewebauthn/server', 'express']);
  assert.match(pkg.scripts.test, /REQUIRE_VERIFIED_FOR_FREE_AI=0/);
  const js = read('public/app.js');
  assert.ok(!/\bAI\b|Claude|smart|magic/i.test(js.replace(/\/\*[\s\S]*?\*\//, '')), 'the page claims no AI');
  assert.ok(!/\bcompliant\b|\bcompliance\b|GDPR-ready|guarantee|legally/i.test(js), 'the page promises no compliance');
  for (const line of ['never a record, an email address or a phone number', 'Shred deletes nothing in your systems.', 'starting points many small firms use, not legal advice', 'Shred sends nothing itself', 'It is a record, not a signature.', 'It is a record with a reference, not a signature.', 'Recording a clear-out needs a signal - changes are not saved up for later.', 'A schedule nobody touches for 400 days deletes itself.', 'a number, never a list', 'no names of the people involved', 'This page shows the rows you look after and nothing about anyone else\u2019s.', 'Download the CSVs first if you need them.']) assert.ok(js.includes(line), `the page does not say: ${line}`);
  assert.ok(!/name="(address|email|phone)"/.test(js.replace(/name="email" type="email"/, '')), 'only the account sheet has an email field');
  assert.strictEqual(C.LIMITS.keepDays, 400);
  const r = spawnSync(process.execPath, ['-e', "require('./lib/store')"], { cwd: ROOT, env: { ...process.env, SHRED_MEMORY: '1', K_SERVICE: 'challenge' }, encoding: 'utf8' });
  assert.notStrictEqual(r.status, 0); assert.match(r.stderr, /refused on Cloud Run/);
  const md = read('CLAUDE.md');
  for (const word of ['business', 'No model', 'shred_k', 'books/<id>', 'X-Shred-Link', 'Not built', 'Friction', 'not legal advice', 'deletes nothing', '2026-12-03']) assert.ok(md.includes(word), `CLAUDE.md does not mention ${word}`);
  assert.ok(!md.includes(AT), 'no address in the notes');
});

/* ---------------- over HTTP ---------------- */

let base = '';
let ipSeq = 0;
function client(ip) {
  ip = ip || `203.0.113.${(++ipSeq % 250) + 1}`;
  const cookies = {};
  const call = async (method, p, body, headers = {}) => {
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
const UTC = () => new Date().toISOString().slice(0, 10);
const NEW = (over) => ({ name: 'Sam', title: 'Harbour', rows: ROWS, ...(over || {}) });
async function start(over, host) {
  host = host || client();
  const r = await host('POST', '/api/books', NEW(over));
  assert.strictEqual(r.status, 200, r.text);
  return { host, id: r.data.id, g: r.data.g };
}
const actOn = (bk, action, day) => bk.host('POST', `/api/b/${bk.id}/act`, { action, day });
const viewOf = async (bk) => (await bk.host('GET', `/api/b/${bk.id}`)).data.g;
const GONE = 'This schedule isn’t here any more. It may have been deleted, or the link was replaced.';
/** A phone that opened one owner's own link. */
function owner(bk, g, name) {
  const pid = pidOf(g, name), k = g.people[pid].k, c = client();
  const h = { 'X-Shred-Link': k };
  return { pid, k, c, get: () => c('GET', `/api/h/${bk.id}/${pid}`, undefined, h), act: (action) => c('POST', `/api/h/${bk.id}/${pid}/act`, { action }, h) };
}
/** A phone that opened the approver's link. */
function approver(bk, g) {
  const k = g.sign.k, c = client(), h = { 'X-Shred-Link': k };
  return { k, c, get: () => c('GET', `/api/a/${bk.id}`, undefined, h), act: (action) => c('POST', `/api/a/${bk.id}/act`, { action }, h) };
}

test('signed out: the page, its headers and the health check answer; nothing needs an account; an unknown API path is a 404 in JSON', async () => {
  const c = client();
  const page = await c('GET', '/');
  assert.strictEqual(page.status, 200); assert.ok(page.text.includes('<title>Shred'));
  assert.match(page.headers.get('content-security-policy'), /script-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors/);
  assert.strictEqual(page.headers.get('x-content-type-options'), 'nosniff'); assert.strictEqual(page.headers.get('referrer-policy'), 'no-referrer');
  assert.deepStrictEqual((await c('GET', '/api/health')).data, { ok: true, store: 'memory' });
  assert.deepStrictEqual((await c('GET', '/api/me')).data, { signedIn: false });
  for (const f of ['app.js', 'app.css', 'shred-core.js', 'shred-store.js', 'demo.js', 'qr.js', 'verify-banner.js', 'passkey-client.js', 'icon.svg', 'manifest.webmanifest']) assert.strictEqual((await c('GET', `/${f}`)).status, 200, f);
  const sw = await c('GET', '/sw.js'); assert.strictEqual(sw.headers.get('cache-control'), 'no-cache');
  assert.strictEqual((await c('GET', '/some/deep/link')).status, 200, 'any other path is the page');
  const nope = await c('GET', '/api/nope'); assert.deepStrictEqual([nope.status, nope.data], [404, { error: 'Not found.' }]);
  assert.strictEqual((await c('GET', '/api/mine')).status, 401);
  assert.deepStrictEqual(Object.keys(c.cookies), [], 'looking around sets no cookie');
});

test('writes come from this page: another site’s request is a 403, a form post a 415 - before anything is read - on the keeper’s, an owner’s and the approver’s door', async () => {
  const c = client();
  for (const h of [{ 'Sec-Fetch-Site': 'cross-site' }, { 'Sec-Fetch-Site': 'same-site' }, { Origin: 'https://evil.example' }, { Origin: 'null' }]) {
    const r = await c('POST', '/api/books', NEW(), h);
    assert.deepStrictEqual([r.status, r.data.error], [403, 'That came from another site.'], JSON.stringify(h));
  }
  const form = await c('POST', '/api/books', 'name=Sam&title=x', { 'Content-Type': 'application/x-www-form-urlencoded' });
  assert.strictEqual(form.status, 415);
  const bk = await start();
  const maya = owner(bk, bk.g, 'Maya'), dana = approver(bk, bk.g);
  const x1 = await maya.c('POST', `/api/h/${bk.id}/${maya.pid}/act`, { action: { t: 'run', rid: ridOf(bk.g, 'Rejected CVs'), kind: 'done' } }, { 'X-Shred-Link': maya.k, 'Sec-Fetch-Site': 'cross-site' });
  const x2 = await dana.c('POST', `/api/a/${bk.id}/act`, { action: { t: 'ask', name: 'Dana', n: 'x' } }, { 'X-Shred-Link': dana.k, Origin: 'https://evil.example' });
  assert.deepStrictEqual([x1.status, x2.status], [403, 403]);
  assert.deepStrictEqual(Object.keys(c.cookies), []);
  const ok = await c('POST', '/api/books', NEW(), { 'Sec-Fetch-Site': 'same-origin', Origin: base.replace(/\/shred$/, '') });
  assert.strictEqual(ok.status, 200);
});

test('starting a schedule: no account, a first name and a name for it; the pasted list goes in whole or not at all; the key is an HttpOnly cookie on this app’s path, given only once everything was accepted; the page cannot send a host, a key, evidence or an approval', async () => {
  const c = client();
  for (const [body, re] of [[{ title: 'x' }, /first name/], [{ name: 'Sam' }, /Give the schedule a name/], [NEW({ rows: [{ label: 'ok' }, { label: '' }] }), /what kind of data/], [NEW({ title: `x${AT}y.co` }), /No email/], [NEW({ rows: Array.from({ length: 41 }, () => ({ label: 'x' })) }), /at a time/]]) {
    const r = await c('POST', '/api/books', body);
    assert.strictEqual(r.status, 400, r.text); assert.match(r.data.error, re);
    assert.deepStrictEqual(r.set, [], 'a refusal sets no cookie');
  }
  const bk = await start(null, c);
  assert.match(bk.host.cookies.shred_k, /^[A-Za-z0-9_-]{22}$/);
  assert.deepStrictEqual([bk.g.role, bk.g.t, Object.keys(bk.g.rows).length, Object.keys(bk.g.people).length, C.isKey(bk.g.sign.k)], ['host', '1', 4, 3, true]);
  assert.strictEqual(Object.values(bk.g.rows)[0].since, UTC());
  const r2 = await client()('POST', '/api/books', NEW({ rows: undefined, ev: [{ t: 'done', label: 'Forged', by: 'Eve' }], approval: { by: 'Eve', fp: {} }, sign: { k: 'E'.repeat(22) }, people: { p00000001: { name: 'Eve', k: 'A'.repeat(22) } }, host: { name: 'Eve', keyHash: 'x' }, v: 99, log: [{ t: 'approve', by: 'Eve' }] }));
  assert.match(r2.set[0], /^shred_k=[A-Za-z0-9_-]{22}; Path=\/shred\/; Max-Age=34560000; SameSite=Lax; HttpOnly$/);
  const g = r2.data.g;
  assert.deepStrictEqual([g.ev, g.log, g.people, g.host, g.t, g.approval, g.sign.k === 'E'.repeat(22)], [[], [], {}, { name: 'Sam' }, '1', undefined, false]);
  await bk.host('DELETE', `/api/b/${bk.id}`);
});

test('a whole quarter over HTTP: the keeper pastes the list, the approver asks for a change and then approves, each owner opens their own link and records a clear-out, the keeper sees the evidence with the same references - and a changed period un-approves it', async () => {
  const bk = await start();
  let g = bk.g;
  const dana = approver(bk, g), maya = owner(bk, g, 'Maya'), leo = owner(bk, g, 'Leo');
  let a = (await dana.get()).data.g;
  assert.deepStrictEqual([a.role, Object.keys(a.rows).length, a.ev, a.log, a.sign], ['approver', 4, [], undefined, undefined]);
  let r = await dana.act({ t: 'approve', name: 'Dana' });
  assert.deepStrictEqual([r.status, r.data.error], [409, '1 kind of data has no period yet - that has to be decided before the schedule can be approved.']);
  assert.strictEqual((await dana.act({ t: 'ask', name: 'Dana', n: 'Health notes need a period' })).status, 200);
  g = await viewOf(bk);
  assert.deepStrictEqual([g.review.by, g.review.n], ['Dana', 'Health notes need a period']);
  assert.strictEqual((await actOn(bk, { t: 'editrow', rid: ridOf(g, 'Staff health notes'), label: 'Staff health notes', n: 3, unit: 'y', from: 'end' })).status, 200);
  r = await dana.act({ t: 'approve', name: 'Dana' });
  assert.strictEqual(r.status, 200, r.text);
  assert.deepStrictEqual([C.approvalOf(r.data.g).status, r.data.g.approval.d, r.data.g.review], ['ok', UTC(), undefined]);
  // Maya sees her two rows; the first clear-out of each is due today.
  let m = (await maya.get()).data.g;
  assert.deepStrictEqual([m.role, Object.values(m.rows).map((x) => x.label).sort(), C.state(m, UTC()).todo.length], ['owner', ['Rejected CVs', 'Staff health notes'], 2]);
  r = await maya.act({ t: 'run', rid: ridOf(m, 'Rejected CVs'), kind: 'done', c: 52, n: 'Paper too' });
  assert.strictEqual(r.status, 200, r.text);
  m = r.data.g;
  assert.deepStrictEqual([m.ev.length, m.ev[0].by, m.ev[0].c, m.ev[0].d, m.ev[0].cut, C.state(m, UTC()).todo.length], [1, 'Maya', 52, UTC(), C.addMonths(UTC(), -6), 1]);
  assert.strictEqual((await maya.act({ t: 'run', rid: ridOf(m, 'Rejected CVs'), kind: 'done' })).status, 409, 'once a day');
  assert.strictEqual((await maya.act({ t: 'cant', rid: ridOf(m, 'Staff health notes'), n: 'Locked folder, no key' })).status, 200);
  assert.strictEqual((await leo.act({ t: 'run', rid: ridOf(g, 'CCTV footage'), kind: 'none' })).status, 200);
  assert.strictEqual((await leo.act({ t: 'run', rid: ridOf(g, 'Rejected CVs'), kind: 'done' })).status, 404, 'not Leo’s row');
  g = await viewOf(bk);
  assert.deepStrictEqual(g.ev.map((e) => [e.label, e.t, e.by]), [['Rejected CVs', 'done', 'Maya'], ['CCTV footage', 'none', 'Leo']]);
  assert.strictEqual(C.evRef(g.id, g.ev[0]), C.evRef(m.id, m.ev[0]), 'both copies carry the same reference');
  let st = C.state(g, UTC());
  assert.deepStrictEqual([st.tot.due, st.tot.cant, st.approval.status], [2, 1, 'ok']);
  assert.match(C.csvEv(g), /Rejected CVs,Deleted,52,/);
  // The keeper clears the rest, changes a period - and it needs approving again.
  for (const label of ['Payroll records', 'Staff health notes']) assert.strictEqual((await actOn(bk, { t: 'run', rid: ridOf(g, label), kind: 'done' })).status, 200);
  r = await actOn(bk, { t: 'editrow', rid: ridOf(g, 'CCTV footage'), label: 'CCTV footage', n: 14, unit: 'd' });
  st = C.state(r.data.g, UTC());
  assert.deepStrictEqual([st.tot.due, st.tot.cant, st.approval.status, st.approval.changed.length], [0, 0, 'changed', 1]);
  a = (await dana.get()).data.g;
  assert.strictEqual(C.approvalOf(a).status, 'changed');
  // ?since= answers "same" until something moves.
  const same = await bk.host('GET', `/api/b/${bk.id}?since=${r.data.g.t}`);
  assert.deepStrictEqual(same.data, { same: true, t: r.data.g.t });
  assert.deepStrictEqual((await maya.c('GET', `/api/h/${bk.id}/${maya.pid}?since=${r.data.g.t}`, undefined, { 'X-Shred-Link': maya.k })).data, { same: true, t: r.data.g.t });
});

test('the day it is where the person is: the page’s own calendar day is believed within a day of the server’s, and never further - nobody dates a clear-out last month', async () => {
  const bk = await start();
  const cv = ridOf(bk.g, 'Rejected CVs'), tv = ridOf(bk.g, 'CCTV footage'), pay = ridOf(bk.g, 'Payroll records');
  const yesterday = C.addDays(UTC(), -1);
  let r = await actOn(bk, { t: 'run', rid: cv, kind: 'done' }, yesterday);
  assert.deepStrictEqual([r.status, r.data.g.ev[0].d], [200, yesterday]);
  r = await actOn(bk, { t: 'run', rid: tv, kind: 'done' }, C.addDays(UTC(), -40));
  assert.deepStrictEqual([r.status, r.data.g.ev[1].d], [200, UTC()]);
  r = await actOn(bk, { t: 'run', rid: pay, kind: 'done' }, '2026-02-30');
  assert.deepStrictEqual([r.status, r.data.g.ev[2].d], [200, UTC()]);
});

test('an owner’s link opens their own rows and nothing else: a wrong key, someone else’s key, the approver’s key, no key and the keeper’s cookie all get the same 404; the approver’s link opens no owner’s list and changes no row', async () => {
  const bk = await start();
  const g = bk.g, maya = owner(bk, g, 'Maya'), leo = owner(bk, g, 'Leo'), dana = approver(bk, g);
  const got = (await maya.get()).data.g;
  const s = JSON.stringify(got);
  for (const secret of ['Leo', 'CCTV', 'Payroll', maya.k, leo.k, dana.k, 'keyHash', '"log"', '"sign"']) assert.ok(!s.includes(secret), `Maya is sent ${secret}`);
  for (const h of [{ 'X-Shred-Link': 'B'.repeat(22) }, { 'X-Shred-Link': leo.k }, { 'X-Shred-Link': dana.k }, {}, { 'X-Shred-Link': 'short' }]) {
    const r = await client()('GET', `/api/h/${bk.id}/${maya.pid}`, undefined, h);
    assert.deepStrictEqual([r.status, r.data], [404, { error: GONE, code: 'gone' }], JSON.stringify(h));
  }
  assert.strictEqual((await bk.host('GET', `/api/h/${bk.id}/${maya.pid}`)).status, 404, 'the keeper’s cookie is not a link');
  assert.strictEqual((await maya.c('GET', `/api/h/${bk.id}/${leo.pid}`, undefined, { 'X-Shred-Link': maya.k })).status, 404);
  assert.strictEqual((await maya.c('GET', `/api/b/${bk.id}`, undefined, { 'X-Shred-Link': maya.k })).status, 404, 'an owner’s key does not open the schedule');
  assert.strictEqual((await maya.c('GET', `/api/a/${bk.id}`, undefined, { 'X-Shred-Link': maya.k })).status, 404, 'nor the approver’s page');
  assert.strictEqual((await dana.c('GET', `/api/h/${bk.id}/${maya.pid}`, undefined, { 'X-Shred-Link': dana.k })).status, 404);
  assert.strictEqual((await dana.c('POST', `/api/b/${bk.id}/act`, { action: { t: 'delrow', rid: ridOf(g, 'CCTV footage') } }, { 'X-Shred-Link': dana.k })).status, 404);
  for (const action of [{ t: 'run', rid: ridOf(g, 'CCTV footage'), kind: 'done', name: 'Dana' }, { t: 'editrow', rid: ridOf(g, 'CCTV footage'), label: 'x', name: 'Dana' }, { t: 'hold', rid: ridOf(g, 'CCTV footage'), why: 'x', name: 'Dana' }]) assert.strictEqual((await dana.act(action)).status, 400, action.t);
  for (const action of [{ t: 'approve', name: 'Maya' }, { t: 'editrow', rid: ridOf(g, 'Rejected CVs'), label: 'x' }, { t: 'hold', rid: ridOf(g, 'Rejected CVs'), why: 'x' }, { t: 'assign', rid: ridOf(g, 'Rejected CVs'), pid: leo.pid }]) assert.ok([400, 404].includes((await maya.act(action)).status), action.t);
  const doc = await store.get('books', bk.id);
  assert.deepStrictEqual([doc.ev.length, doc.approval, Object.keys(doc.rows).length], [0, undefined, 4], 'none of that changed anything');
});

test('a replaced link stops working at once, and the new one opens the same page - an owner’s and the approver’s; removing an owner closes theirs', async () => {
  const bk = await start();
  const maya = owner(bk, bk.g, 'Maya'), dana = approver(bk, bk.g);
  assert.strictEqual((await maya.get()).status, 200); assert.strictEqual((await dana.get()).status, 200);
  let g = (await actOn(bk, { t: 'relink', pid: maya.pid })).data.g;
  g = (await actOn(bk, { t: 'relinkok' })).data.g;
  assert.deepStrictEqual([(await maya.get()).status, (await dana.get()).status], [404, 404]);
  const maya2 = owner(bk, g, 'Maya'), dana2 = approver(bk, g);
  assert.notStrictEqual(maya2.k, maya.k); assert.notStrictEqual(dana2.k, dana.k);
  assert.deepStrictEqual([(await maya2.get()).status, (await dana2.get()).status], [200, 200]);
  const leo = owner(bk, g, 'Leo');
  await actOn(bk, { t: 'assign', rid: ridOf(g, 'CCTV footage'), pid: '' });
  assert.strictEqual((await actOn(bk, { t: 'delperson', pid: leo.pid })).status, 200);
  assert.strictEqual((await leo.get()).status, 404);
});

test('many taps at once: twenty phones recording one clear-out in the same instant leave one line of evidence; three owners recording their own at once all land', async () => {
  const bk = await start();
  const cv = ridOf(bk.g, 'Rejected CVs'), maya = owner(bk, bk.g, 'Maya');
  const rs = await Promise.all(Array.from({ length: 20 }, (_x, i) => (i % 2 ? maya.act({ t: 'run', rid: cv, kind: 'done', c: i }) : actOn(bk, { t: 'run', rid: cv, kind: 'done', c: i }))));
  assert.deepStrictEqual([rs.filter((r) => r.status === 200).length, rs.filter((r) => r.status === 409).length], [1, 19]);
  let now = await viewOf(bk);
  assert.deepStrictEqual([now.ev.length, now.log.filter((e) => e.t === 'run').length], [1, 1]);
  const jo = owner(bk, bk.g, 'Jo'), leo = owner(bk, bk.g, 'Leo');
  const three = await Promise.all([jo.act({ t: 'run', rid: ridOf(bk.g, 'Payroll records'), kind: 'done' }), leo.act({ t: 'run', rid: ridOf(bk.g, 'CCTV footage'), kind: 'none' }), maya.act({ t: 'cant', rid: ridOf(bk.g, 'Staff health notes'), n: 'No key' })]);
  assert.ok(three.every((r) => r.status === 200));
  now = await viewOf(bk);
  assert.deepStrictEqual([now.ev.length, now.log.filter((e) => e.t === 'run').length, C.state(now, UTC()).tot.cant], [3, 3, 1], 'no record was lost to another');
  // Without the queue the same race loses writes - the transaction is what holds it.
  const racer = await start();
  await Promise.all(Array.from({ length: 5 }, (_x, i) => store._unsafeUpdate('books', racer.id, (cur) => ({ ...cur, n: (cur.n || 0) + 1, [`f${i}`]: 1 }))));
  assert.strictEqual((await store.get('books', racer.id)).n, 1);
});

test('only the keeper runs it: a stranger - with no cookie, another schedule’s cookie or a made-up one - gets the same 404 for reading, changing and deleting; an action carries its own fields and nothing else', async () => {
  const bk = await start(), other = await start({ title: 'Elsewhere' });
  const cv = ridOf(bk.g, 'Rejected CVs');
  for (const c of [client(), other.host, (() => { const x = client(); x.cookies.shred_k = 'B'.repeat(22); return x; })()]) {
    for (const [m, p, b] of [['GET', `/api/b/${bk.id}`], ['POST', `/api/b/${bk.id}/act`, { action: { t: 'delrow', rid: cv } }], ['DELETE', `/api/b/${bk.id}`], ['POST', `/api/b/${bk.id}/keep`, {}]]) {
      const r = await c(m, p, b);
      assert.ok(r.status === 404 || (p.endsWith('/keep') && r.status === 401), `${m} ${p} ${r.status}`);
      if (r.status === 404) assert.deepStrictEqual(r.data, { error: GONE, code: 'gone' });
    }
  }
  const r = await actOn(bk, { t: 'editrow', rid: cv, label: 'CVs', n: 6, unit: 'm', pid: '', hold: { why: 'x' }, cant: { n: 'x' }, ev: [], k: 'x', approval: { by: 'Eve' }, host: { name: 'Eve' } });
  assert.strictEqual(r.status, 200);
  const doc = await store.get('books', bk.id);
  assert.deepStrictEqual(Object.keys(doc.rows[cv]).sort(), ['basis', 'cat', 'every', 'from', 'label', 'n', 'pid', 'since', 'ts', 'unit', 'where']);
  assert.deepStrictEqual([doc.rows[cv].pid, doc.host.name, doc.approval, doc.ev], [pidOf(bk.g, 'Maya'), 'Sam', undefined, []]);
});

test('the same 404, word for word, for an id that never was, a malformed one, one that is not yours and one that expired - and the read that finds an expired one deletes it; the keeper deletes one at once and every link dies with it', async () => {
  const bk = await start(), c = client();
  for (const id of ['AAAAbbbbCCCCdddd', 'short', '__proto__', 'a'.repeat(200), bk.id]) {
    for (const p of ['b', 'a']) {
      const r = await c('GET', `/api/${p}/${encodeURIComponent(id)}`);
      assert.deepStrictEqual([r.status, r.data], [404, { error: GONE, code: 'gone' }], id);
    }
  }
  const old = await start();
  const maya = owner(old, old.g, 'Maya');
  const doc = await store.get('books', old.id);
  const { id: _id, ...body } = doc;
  await store.set('books', old.id, { ...body, updatedAt: new Date(Date.now() - 401 * DAY).toISOString() });
  const gone = await maya.get();
  assert.deepStrictEqual([gone.status, gone.data.error], [404, GONE]);
  assert.strictEqual(await store.get('books', old.id), null, 'the read that found it deleted it');
  assert.strictEqual((await old.host('GET', `/api/b/${old.id}`)).status, 404);
  const fresh = await start();
  const d2 = await store.get('books', fresh.id);
  const { id: _i2, ...b2 } = d2;
  await store.set('books', fresh.id, { ...b2, updatedAt: new Date(Date.now() - 399 * DAY).toISOString() });
  assert.strictEqual((await fresh.host('GET', `/api/b/${fresh.id}`)).status, 200);
  const leo = owner(bk, bk.g, 'Leo'), dana = approver(bk, bk.g);
  assert.deepStrictEqual((await bk.host('DELETE', `/api/b/${bk.id}`)).data, { ok: true });
  assert.deepStrictEqual([(await bk.host('GET', `/api/b/${bk.id}`)).status, (await leo.get()).status, (await dana.get()).status], [404, 404, 404]);
});

test('the limiters: thirty distinct wrong ids or links and an address waits, even with the right one (the same dead id over and over is not guessing); ten new schedules an address an hour', async () => {
  const bk = await start();
  const maya = owner(bk, bk.g, 'Maya');
  const ip = '198.51.100.7', c = client(ip);
  for (let i = 0; i < 40; i++) assert.strictEqual((await c('GET', '/api/b/AAAAbbbbCCCCdddd')).status, 404, 'the same dead id is not guessing');
  for (let i = 0; i < LIMITS.missesPerIp - 1; i++) {
    const p = i % 2 ? `/api/h/${bk.id}/${maya.pid}` : `/api/a/${bk.id}`;
    const r = await c('GET', p, undefined, { 'X-Shred-Link': `${String(i).padStart(4, '0')}${'A'.repeat(18)}` });
    assert.strictEqual(r.status, 404, String(i));
  }
  const blocked = await c('GET', `/api/h/${bk.id}/${maya.pid}`, undefined, { 'X-Shred-Link': maya.k });
  assert.deepStrictEqual([blocked.status, blocked.data.error], [429, 'Too many wrong links from here. Try again in a few minutes.']);
  assert.strictEqual((await maya.get()).status, 200, 'another address is not held up');
  const maker = client('198.51.100.8');
  for (let i = 0; i < LIMITS.booksPerIp; i++) assert.strictEqual((await maker('POST', '/api/books', NEW({ rows: undefined }))).status, 200);
  const eleventh = await maker('POST', '/api/books', NEW({ rows: undefined }));
  assert.deepStrictEqual([eleventh.status, eleventh.data.error], [429, 'That’s 10 schedules from here this hour. Try again later.']);
});

test('hostile input: a huge body is a 413, broken JSON a 400, markup never comes back, and names that look like object keys are just names', async () => {
  const bk = await start();
  const big = await bk.host('POST', `/api/b/${bk.id}/act`, { action: { t: 'addpeople', names: ['x'.repeat(40000)] } });
  assert.deepStrictEqual([big.status, big.data.error], [413, 'That is too much to send at once.']);
  const broken = await bk.host('POST', `/api/b/${bk.id}/act`, '{"action": ');
  assert.deepStrictEqual([broken.status, broken.data.error], [400, 'That request could not be read.']);
  for (const action of [null, 'run', 7, [], { t: '__proto__' }, { t: 'constructor' }, { t: 'run', rid: '__proto__', kind: 'done' }, { t: 'assign', rid: ridOf(bk.g, 'CCTV footage'), pid: 'constructor' }, { t: 'addrows', rows: 'lots' }, { t: 'addpeople', names: { length: 3 } }]) {
    const r = await actOn(bk, action);
    assert.ok(r.status === 400 || r.status === 404, `${JSON.stringify(action)} -> ${r.status}`);
  }
  let r = await actOn(bk, { t: 'addpeople', names: ['<img src=x onerror=alert(1)>Eve', 'constructor'] });
  assert.strictEqual(r.status, 400, 'markup is refused, and the whole batch with it');
  r = await actOn(bk, { t: 'addpeople', names: ['constructor', 'hasOwnProperty', `Zo${RLO}e${ZW}`] });
  assert.strictEqual(r.status, 200, r.text);
  assert.deepStrictEqual(Object.values(r.data.g.people).map((p) => p.name).sort(), ['Jo', 'Leo', 'Maya', 'Zoe', 'constructor', 'hasOwnProperty']);
  r = await actOn(bk, { t: 'addrows', rows: [{ label: 'Logs <script>alert(1)</script>' }] });
  assert.strictEqual(r.status, 400);
  const dana = approver(bk, bk.g);
  assert.strictEqual((await dana.act({ t: 'ask', name: '<b>Dana</b>', n: 'x' })).status, 400);
  assert.ok(!JSON.stringify(await viewOf(bk)).includes('<'));
  assert.deepStrictEqual({}.polluted, undefined);
});

test('signed in (free): the keeper keeps a schedule on their account and opens it as the keeper on another phone; nothing is filed under the account id or the email', async () => {
  const bk = await start();
  await register('sam', bk.host);
  assert.deepStrictEqual((await bk.host('GET', '/api/me')).data, { signedIn: true, email: mail('sam'), keep: true });
  assert.deepStrictEqual((await bk.host('POST', `/api/b/${bk.id}/keep`, {})).data, { ok: true });
  const phone2 = client();
  assert.strictEqual((await phone2('POST', '/api/auth/login', { email: mail('sam'), password: 'a long enough password' })).status, 200);
  assert.deepStrictEqual((await phone2('GET', '/api/mine')).data.list.map((x) => [x.id, x.title]), [[bk.id, 'Harbour']]);
  const g = (await phone2('GET', `/api/b/${bk.id}`)).data.g;
  assert.strictEqual(g.role, 'host');
  assert.strictEqual((await phone2('POST', `/api/b/${bk.id}/act`, { action: { t: 'run', rid: ridOf(g, 'CCTV footage'), kind: 'done' } })).status, 200);
  const eve = await register('eve');
  assert.strictEqual((await eve('GET', `/api/b/${bk.id}`)).status, 404);
  assert.strictEqual((await eve('POST', `/api/b/${bk.id}/keep`, {})).status, 404);
  assert.deepStrictEqual((await eve('GET', '/api/mine')).data.list, []);
  const dump = store._dump();
  assert.ok(!dump.includes(mail('sam')) && !dump.includes('sam%40') && !dump.includes(Buffer.from(mail('sam')).toString('base64url')), 'the email (or the id made from it) is in the app’s own store');
  assert.deepStrictEqual((await phone2('DELETE', `/api/mine/${bk.id}`)).data, { ok: true });
  assert.deepStrictEqual((await phone2('GET', '/api/mine')).data.list, []);
  assert.strictEqual((await phone2('DELETE', '/api/mine/nope')).status, 400);
});

test('what the store holds: schedules and the accounts’ lists - and in them no browser key, no account id, no email address; the accounts live in the shared identity store', async () => {
  const bk = await start();
  await register('keeper2', bk.host);
  await bk.host('POST', `/api/b/${bk.id}/keep`, {});
  const g = await viewOf(bk), maya = owner(bk, g, 'Maya');
  await maya.act({ t: 'run', rid: ridOf(g, 'Rejected CVs'), kind: 'done', c: 3 });
  const all = JSON.parse(store._dump());
  assert.deepStrictEqual(all.map((c) => c[0]).sort(), ['books', 'mine']);
  const dump = store._dump();
  assert.ok(!dump.includes(bk.host.cookies.shred_k), 'a browser key is stored');
  assert.ok(!dump.includes(AT) && !dump.includes('example.com'));
  const doc = await store.get('books', bk.id);
  assert.deepStrictEqual(Object.keys(doc).sort(), ['createdAt', 'ev', 'host', 'id', 'log', 'people', 'rows', 'sign', 'title', 'updatedAt', 'v']);
  assert.deepStrictEqual(Object.keys(doc.host).sort(), ['keyHash', 'name', 'owner']);
  assert.deepStrictEqual(Object.keys(doc.sign), ['k']);
  assert.strictEqual(doc.host.keyHash, G.tagOf(bk.host.cookies.shred_k, bk.id));
  assert.notStrictEqual(G.tagOf(bk.host.cookies.shred_k, 'AAAAbbbbCCCCdddd'), doc.host.keyHash, 'a different hash in every schedule');
  assert.deepStrictEqual(Object.values(doc.people).map((p) => Object.keys(p).sort()), [['k', 'name', 'ts'], ['k', 'name', 'ts'], ['k', 'name', 'ts']]);
  assert.deepStrictEqual(Object.keys(doc.ev[0]).sort(), ['at', 'by', 'c', 'cut', 'd', 'from', 'keep', 'label', 'rid', 't']);
  const mineDocs = all.find((c) => c[0] === 'mine')[1].map((x) => x[1]);
  assert.deepStrictEqual(Object.keys(mineDocs.find((x) => x.s && x.s[bk.id])).sort(), ['owner', 's', 'updatedAt']);
  assert.ok(identityStore);
});

/* ---------------- run ---------------- */

(async () => {
  const hostApp = express();
  hostApp.set('trust proxy', 1);
  hostApp.use('/shred', app);
  const server = http.createServer(hostApp).listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/shred`;
  let failed = 0;
  for (const t of tests) {
    try { await t.fn(); console.log(`  ok  ${t.name}`); } catch (err) { failed++; console.log(`  FAIL ${t.name}\n       ${err.stack.split('\n').slice(0, 8).join('\n       ')}`); }
  }
  server.close();
  console.log(`\n${tests.length - failed}/${tests.length} passed`);
  process.exit(failed ? 1 : 0);
})();
