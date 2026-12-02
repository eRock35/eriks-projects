// The rules first (text, days, ids, what a register may hold, the keeper's
// door, a handback from the last day to the receipt, a person's own door,
// what each side is shown, the reminder, the pasted list and the CSV, the
// example, the storage module), then the look, the page's promises and the
// copy, then end to end against the memory store:
//   HANDBACK_MEMORY=1 node test/run.js   (or `npm test`)
//
// The HTTP half drives the real Express app mounted under /handback, the
// way the lab mounts it, so the key cookie's path, the parser and the
// limiters run as deployed. Every name here is made up; phone numbers are
// built from pieces so no file carries one.

const assert = require('assert');
const fs = require('fs');
const http = require('http');
const path = require('path');
const { spawnSync } = require('child_process');
const express = require('express');

if (process.env.HANDBACK_MEMORY !== '1') {
  console.error('run with HANDBACK_MEMORY=1');
  process.exit(1);
}

const { app, store, identityStore, LIMITS } = require('../server');
const C = require('../public/handback-core');
const D = require('../public/demo');
const S = require('../public/handback-store');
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

/* A register built by hand for the rules. Ids count up, so they are easy
 * to read: people p00000001.., items i000000NN. */
const NOW = Date.parse('2026-12-02T15:00:00Z');
const TODAY = '2026-12-02';
const DAY = 86400000;
let seq = 0;
function ctx(at, over) {
  const ids = [], keys = [];
  for (let i = 0; i < 130; i++) { seq++; ids.push(`x${String(seq).padStart(8, '0')}`); keys.push(`k${String(seq).padStart(21, '0')}`); }
  return { now: at === undefined ? NOW : at, today: TODAY, by: 'Sam', ids, keys, ...(over || {}) };
}
const blank = (over) => ({ id: 'AAAAbbbbCCCCdddd', title: 'Northside', note: 'Front desk', cur: '$', v: 1, host: { name: 'Sam', keyHash: 'h' }, people: {}, items: {}, log: [], updatedAt: new Date(NOW).toISOString(), ...(over || {}) });
const act = (doc, a, at, over) => C.patch(doc, C.act(doc, a, ctx(at, over)));
const mine = (doc, pid, a, at) => C.patch(doc, C.mine(doc, pid, a, { now: at === undefined ? NOW : at }));
const pidOf = (doc, name) => C.personIds(doc).find((id) => doc.people[id].name === name);
const iidOf = (doc, tag) => C.itemIds(doc).find((id) => doc.items[id].tag === tag);
const KIT = [
  { label: 'MacBook Pro 14', tag: 'LT-1', value: 1800, who: 'Dana R.' },
  { label: 'iPhone 15', tag: 'PH-1', value: 700, who: 'Dana R.' },
  { label: 'Office badge', tag: 'B-1', who: 'Dana R.' },
  { label: 'ThinkPad X1', tag: 'LT-2', value: 1500, who: 'Leo K.' },
  { label: 'Jabra headset', tag: 'HS-1', value: 90 },
];
const reg = () => act(blank(), { t: 'additems', items: KIT }, NOW - 100 * DAY);
const leaving = (last) => { const d = reg(); return act(d, { t: 'leave', pid: pidOf(d, 'Dana R.'), last: last || '2026-12-04' }, NOW - 5 * DAY); };

test('text: cleaned to one line and a length; an email address, a link, a phone number and markup are refused with a reason - a long number is allowed only in a tag or a tracking reference', () => {
  assert.strictEqual(C.line(`  a\n\tb ${ZW}${RLO}c  `, 20), 'a b c');
  assert.strictEqual(C.line('<b>bold</b> <script>x', 30), 'bold x');
  assert.strictEqual(C.cleanName(' sam-99 '), 'sam');
  assert.strictEqual(C.cleanName('1234'), '');
  assert.strictEqual(C.cleanPerson('  Dana  R. '), 'Dana R.');
  assert.strictEqual(C.cleanPerson('Dana (IT) #2'), 'Dana IT 2');
  assert.strictEqual(Array.from(C.cleanPerson('x'.repeat(80))).length, C.LIMITS.person);
  for (const bad of [`dana${AT}example.com`, `dana${FW_AT}example.com`, 'see https://evil.example', 'www.evil.example', `call ${PHONE}`, 'a <b> c']) {
    assert.ok(C.refuse(bad), bad);
    throwsWith(() => C.field(bad, 50, 'X'), 400, /^X: No /);
    throwsWith(() => C.cleanPerson(bad), 400);
    throwsWith(() => C.cleanItem({ label: bad }), 400);
    throwsWith(() => C.cleanSay(bad), 400);
  }
  assert.strictEqual(C.refuse('MacBook Pro 14 (2023)'), '');
  // A serial number is a long number, and belongs in the tag.
  assert.strictEqual(C.cleanTag(' C02XK0AAJGH5-20240117 '), 'C02XK0AAJGH5-20240117');
  assert.strictEqual(C.cleanTag('LT 0142 !!'), 'LT 0142');
  assert.strictEqual(C.cleanTag('x'.repeat(60)).length, C.LIMITS.tag);
  assert.strictEqual(C.cleanRef('1Z 999 AA1 01 2345 6784'), '1Z 999 AA1 01 2345 6784');
  for (const f of [C.cleanTag, C.cleanRef]) { throwsWith(() => f(`a${AT}b.co`), 400); throwsWith(() => f('http://x.example'), 400); throwsWith(() => f('<i>'), 400); }
  assert.deepStrictEqual(['', undefined, null, 0, '1800', '$1,800.00', '£90', 1799.6, '99999'].map(C.cleanValue), [0, 0, 0, 0, 1800, 1800, 90, 1800, 99999]);
  for (const bad of ['lots', '-5', '1e9', '100000', '12.345', {}]) throwsWith(() => C.cleanValue(bad), 400, /What it cost/);
  assert.strictEqual(C.esc('<a href="x">&\'</a>'), '&lt;a href=&quot;x&quot;&gt;&amp;&#39;&lt;/a&gt;');
  assert.deepStrictEqual([C.money(1800, '$'), C.money(90, '£'), C.money(0, 'x')], ['$1,800', '£90', '$0']);
  assert.deepStrictEqual([C.listOf(['a']), C.listOf(['a', 'b']), C.listOf(['a', 'b', 'c']), C.listOf(['a', 'b', 'c', 'd'], 3)], ['a', 'a and b', 'a, b and c', 'a, b and 2 more']);
  assert.deepStrictEqual([C.initials('Dana R.'), C.initials('Leo'), C.first('Dana R.')], ['DR', 'LE', 'Dana']);
});

test('what kind of thing a name sounds like: laptops, phones, keys and badges sorted - and a keyboard is not a key', () => {
  const want = { 'MacBook Pro 14': 'laptop', 'ThinkPad X1': 'laptop', 'iPhone 15': 'phone', 'Pixel 9': 'phone', iPad: 'tablet', 'Dell 27 monitor': 'monitor', 'Jabra headset': 'headset', 'Front door key': 'key', 'Van keys': 'key', 'Key fob': 'key', 'Office badge': 'badge', 'Building access card': 'badge', 'Company card': 'card', 'Fuel card': 'card', 'Delivery van': 'vehicle', 'Cordless drill': 'tool', Keyboard: 'other', 'Standing desk': 'other' };
  for (const [label, kind] of Object.entries(want)) assert.strictEqual(C.guessKind(label), kind, label);
  assert.strictEqual(C.cleanItem({ label: 'Keyboard', kind: 'tool' }).kind, 'tool', 'a kind that was picked is kept');
  throwsWith(() => C.cleanItem({ label: 'Thing', kind: 'weapon' }), 400);
  throwsWith(() => C.cleanItem({ label: '   ' }), 400, /Say what it is/);
  for (const k of C.KINDS) assert.ok(C.inTable(C.KINDS, k[0]));
  assert.ok(!C.inTable(C.KINDS, 'constructor') && !C.inTable(C.KINDS, undefined));
});

test('days: a day is YYYY-MM-DD and must exist; differences, the day of an instant on the phone’s own clock, and how a day is said', () => {
  for (const ok of ['2026-12-02', '2028-02-29', '2000-01-01']) assert.ok(C.isDay(ok), ok);
  for (const bad of ['2026-02-30', '2027-02-29', '2026-13-01', '26-12-02', '2026-12-2', '1999-12-31', '2101-01-01', 20261202, null, '2026-12-02T00:00']) assert.ok(!C.isDay(bad), String(bad));
  assert.deepStrictEqual([C.dayDiff('2026-12-04', '2026-12-02'), C.dayDiff('2026-11-26', '2026-12-02'), C.dayDiff('2027-01-01', '2026-12-31')], [2, -6, 1]);
  assert.strictEqual(C.addDays('2026-12-28', 7), '2027-01-04');
  const t = Date.parse('2026-12-03T02:30:00Z');
  assert.deepStrictEqual([C.dayOf(t, 0), C.dayOf(t, 300), C.dayOf(t, -600)], ['2026-12-03', '2026-12-02', '2026-12-03']);
  assert.deepStrictEqual([C.sayDay('2026-12-02'), C.sayDay('2026-12-04', true), C.sayDay('2028-02-29'), C.shortDay('2026-11-26'), C.sayDay('nope')], ['Wed, Dec 2', 'Fri, Dec 4, 2026', 'Tue, Feb 29', 'Nov 26', '']);
});

test('ids and a person’s own link: the key rides after the #, and only a whole, well-formed link is read', () => {
  const k = 'A'.repeat(22), link = C.mineLink('https://x.example/handback/', 'AAAAbbbbCCCCdddd', 'p00000001', k);
  assert.strictEqual(link, `https://x.example/handback/#me=AAAAbbbbCCCCdddd.p00000001.${k}`);
  assert.deepStrictEqual(C.parseMine(new URL(link).hash), { id: 'AAAAbbbbCCCCdddd', pid: 'p00000001', k });
  for (const bad of ['', '#me=', '#me=short.p00000001.' + k, `#me=AAAAbbbbCCCCdddd.x00000001.${k}`, `#me=AAAAbbbbCCCCdddd.p00000001.${k}x`, `#me=AAAAbbbbCCCCdddd.p00000001.${k}&x=1`, '#try']) assert.strictEqual(C.parseMine(bad), null, bad);
  assert.ok(C.isGid('AAAAbbbbCCCC_d-d') && !C.isGid('AAAAbbbbCCCCddd') && !C.isGid('__proto__'));
  assert.ok(C.isPid('p00000001') && !C.isPid('i00000001') && !C.isPid('constructor'));
  assert.ok(C.isIid('i00000001') && !C.isIid('p00000001'));
  const id = C.newId((n) => n - 1, 8, 'x');
  assert.strictEqual(id, 'x99999999');
  for (let i = 0; i < 50; i++) assert.ok(C.isKey(G.newKey()) && C.isGid(G.newGid()));
});

test('a register’s details: a name is needed; $, £ or €; refused with a reason, never quietly changed', () => {
  assert.deepStrictEqual(C.cleanBook({ title: ' Northside  Studio ', note: 'Front desk' }), { title: 'Northside Studio', note: 'Front desk', cur: '$' });
  assert.strictEqual(C.cleanBook({ title: 'x', cur: '£' }).cur, '£');
  throwsWith(() => C.cleanBook({}), 400, /Give the register a name/);
  throwsWith(() => C.cleanBook({ title: 'x', cur: 'BTC' }), 400);
  throwsWith(() => C.cleanBook({ title: 'x', note: `post to dana${AT}example.com` }), 400, /How to hand things back: No email/);
  let d = act(blank(), { t: 'details', title: 'New name', note: '', cur: '€' });
  assert.deepStrictEqual([d.title, d.note, d.cur], ['New name', '', '€']);
  throwsWith(() => C.act(d, { t: 'nonsense' }, ctx()), 400);
  throwsWith(() => C.act(d, null, ctx()), 400);
});

test('adding kit: kinds are worked out, people are made from the names (once each), one bad row refuses the lot, and the caps hold', () => {
  const d = reg();
  assert.deepStrictEqual(C.personIds(d).map((id) => d.people[id].name), ['Dana R.', 'Leo K.']);
  assert.deepStrictEqual(C.itemIds(d).map((id) => [d.items[id].label, d.items[id].kind, d.items[id].pid ? d.people[d.items[id].pid].name : '']), [['iPhone 15', 'phone', 'Dana R.'], ['Jabra headset', 'headset', ''], ['MacBook Pro 14', 'laptop', 'Dana R.'], ['Office badge', 'badge', 'Dana R.'], ['ThinkPad X1', 'laptop', 'Leo K.']]);
  for (const id of C.personIds(d)) { assert.ok(C.isPid(id) && C.isKey(d.people[id].k)); assert.deepStrictEqual(Object.keys(d.people[id]).sort(), ['k', 'name', 'ts']); }
  for (const id of C.itemIds(d)) { assert.ok(C.isIid(id)); assert.deepStrictEqual(Object.keys(d.items[id]).sort(), ['kind', 'label', 'pid', 'since', 'tag', 'ts', 'value']); }
  assert.strictEqual(new Set(C.personIds(d).map((id) => d.people[id].k)).size, 2, 'every link has its own key');
  // A name already there (any case, any spacing) is that person, not a second one.
  const d2 = act(d, { t: 'additems', items: [{ label: 'Monitor', who: ' dana  r. ' }, { label: 'Mouse', pid: pidOf(d, 'Leo K.') }, { label: 'Dock', who: 'Ana' }, { label: 'Stand', who: 'ana' }] });
  assert.deepStrictEqual(C.personIds(d2).map((id) => [d2.people[id].name, C.heldBy(d2, id).length]), [['Ana', 2], ['Dana R.', 4], ['Leo K.', 2]]);
  // One bad row and nothing is added.
  throwsWith(() => C.act(d, { t: 'additems', items: [{ label: 'Fine' }, { label: `x${AT}y.co` }] }, ctx()), 400);
  throwsWith(() => C.act(d, { t: 'additems', items: [{ label: 'Fine', pid: 'p99999999' }] }, ctx()), 404);
  throwsWith(() => C.act(d, { t: 'additems', items: [] }, ctx()), 400);
  throwsWith(() => C.act(d, { t: 'additems', items: Array.from({ length: C.LIMITS.batch + 1 }, () => ({ label: 'x' })) }, ctx()), 400, /at a time/);
  throwsWith(() => C.act(d, { t: 'additems', items: Array.from({ length: C.LIMITS.perPerson }, () => ({ label: 'Pen', who: 'Dana R.' })) }, ctx()), 409, /40 things at most/);
  let full = blank();
  for (let i = 0; i < C.LIMITS.items / 50; i++) full = act(full, { t: 'additems', items: Array.from({ length: 50 }, (_x, j) => ({ label: `Thing ${i}-${j}` })) });
  assert.strictEqual(C.itemIds(full).length, C.LIMITS.items);
  throwsWith(() => C.act(full, { t: 'additems', items: [{ label: 'One more' }] }, ctx()), 409, /400 things at most/);
  // Nobody new is handed kit while they are handing things back.
  const lv = leaving();
  throwsWith(() => C.act(lv, { t: 'additems', items: [{ label: 'Mouse', who: 'Dana R.' }] }, ctx()), 409, /handing things back/);
});

test('people: added by name, told apart, renamed, removed only once they hold nothing; a replaced link is a new key', () => {
  let d = act(blank(), { t: 'addpeople', names: ['Dana R.', 'Leo K.'] });
  assert.strictEqual(C.personIds(d).length, 2);
  throwsWith(() => C.act(d, { t: 'addpeople', names: ['dana r'] }, ctx()), 409, /already in the register/);
  throwsWith(() => C.act(d, { t: 'addpeople', names: ['Ana', 'ANA'] }, ctx()), 409);
  throwsWith(() => C.act(d, { t: 'addpeople', names: ['Ana', '!!!'] }, ctx()), 400);
  throwsWith(() => C.act(d, { t: 'addpeople', names: [] }, ctx()), 400);
  throwsWith(() => C.act(d, { t: 'addpeople', names: Array.from({ length: 61 }, (_x, i) => `P${i}`) }, ctx()), 400);
  // Names that look like object keys are just names.
  d = act(d, { t: 'addpeople', names: ['constructor', 'toString'] });
  assert.strictEqual(C.personIds(d).length, 4);
  const dana = pidOf(d, 'Dana R.'), leo = pidOf(d, 'Leo K.');
  d = act(d, { t: 'renameperson', pid: dana, name: 'Dana Reyes' });
  assert.strictEqual(d.people[dana].name, 'Dana Reyes');
  throwsWith(() => C.act(d, { t: 'renameperson', pid: dana, name: 'leo k.' }, ctx()), 409);
  throwsWith(() => C.act(d, { t: 'renameperson', pid: 'p12345678', name: 'X' }, ctx()), 404);
  const k0 = d.people[dana].k;
  d = act(d, { t: 'relink', pid: dana });
  assert.ok(C.isKey(d.people[dana].k) && d.people[dana].k !== k0);
  d = act(d, { t: 'additems', items: [{ label: 'Laptop', pid: leo }] });
  throwsWith(() => C.act(d, { t: 'delperson', pid: leo }, ctx()), 409, /still has 1 thing signed out/);
  d = act(d, { t: 'delperson', pid: dana });
  assert.ok(!C.own(d.people, dana));
  let many = blank();
  for (let i = 0; i < 3; i++) many = act(many, { t: 'addpeople', names: Array.from({ length: 50 }, (_x, j) => `Person ${String.fromCharCode(65 + i)}${String.fromCharCode(65 + (j % 26))}${String.fromCharCode(65 + Math.floor(j / 26))}`) });
  assert.strictEqual(C.personIds(many).length, C.LIMITS.people);
  throwsWith(() => C.act(many, { t: 'addpeople', names: ['One More'] }, ctx()), 409, /150 people at most/);
  throwsWith(() => C.act(many, { t: 'additems', items: [{ label: 'x', who: 'Somebody New' }] }, ctx()), 409);
});

test('an item’s life: given out, handed on, checked in with its condition, written off and put back, deleted only from the cupboard - and what someone said about it goes when it changes hands', () => {
  let d = reg();
  const dana = pidOf(d, 'Dana R.'), leo = pidOf(d, 'Leo K.'), lt = iidOf(d, 'LT-1'), hs = iidOf(d, 'HS-1');
  d = mine(d, dana, { t: 'ack', iid: lt });
  assert.strictEqual(d.items[lt].ack, NOW);
  throwsWith(() => C.act(d, { t: 'give', iid: lt, pid: dana }, ctx()), 409, /already has it/);
  d = act(d, { t: 'give', iid: lt, pid: leo }, NOW + 5);
  assert.deepStrictEqual([d.items[lt].pid, d.items[lt].since, d.items[lt].ack], [leo, NOW + 5, undefined]);
  assert.strictEqual(C.logLine(d.log[d.log.length - 1]), 'Sam gave MacBook Pro 14 to Leo K. (from Dana R.)');
  throwsWith(() => C.act(d, { t: 'checkin', iid: hs, cond: 'good' }, ctx()), 409, /already in the cupboard/);
  throwsWith(() => C.act(d, { t: 'checkin', iid: lt }, ctx()), 400, /what condition/);
  throwsWith(() => C.act(d, { t: 'checkin', iid: lt, cond: 'mint' }, ctx()), 400);
  throwsWith(() => C.act(d, { t: 'checkin', iid: 'i99999999', cond: 'good' }, ctx()), 404);
  throwsWith(() => C.act(d, { t: 'delitem', iid: lt }, ctx()), 409, /Leo K\. has it - check it in first/);
  d = act(d, { t: 'checkin', iid: lt, cond: 'worn', n: 'No charger' }, NOW + 9);
  assert.deepStrictEqual([d.items[lt].pid, d.items[lt].cond, d.items[lt].since], ['', 'worn', NOW + 9]);
  assert.ok(!C.leaving(d, leo), 'a plain check-in starts no handback');
  // Written off: it leaves the register's count but stays on record.
  throwsWith(() => C.act(d, { t: 'writeoff', iid: lt }, ctx()), 400);
  d = act(d, { t: 'writeoff', iid: lt, why: 'scrap', n: 'Screen gone' });
  assert.deepStrictEqual(d.items[lt].off, { why: 'scrap', at: NOW, n: 'Screen gone' });
  for (const a of [{ t: 'writeoff', iid: lt, why: 'lost' }, { t: 'give', iid: lt, pid: leo }, { t: 'checkin', iid: lt, cond: 'good' }]) throwsWith(() => C.act(d, a, ctx()), 409);
  assert.deepStrictEqual([C.state(d, TODAY).tot.items, C.state(d, TODAY).tot.off], [4, 1]);
  d = act(d, { t: 'restore', iid: lt });
  assert.ok(!d.items[lt].off);
  throwsWith(() => C.act(d, { t: 'restore', iid: lt }, ctx()), 409);
  d = act(d, { t: 'edititem', iid: lt, label: 'MacBook Pro 16', tag: 'LT-9', value: '2,400' });
  assert.deepStrictEqual([d.items[lt].label, d.items[lt].tag, d.items[lt].value, d.items[lt].kind, d.items[lt].cond], ['MacBook Pro 16', 'LT-9', 2400, 'laptop', 'worn']);
  d = act(d, { t: 'delitem', iid: lt });
  assert.ok(!C.own(d.items, lt));
  throwsWith(() => C.act(d, { t: 'give', iid: hs, pid: 'p99999999' }, ctx()), 404);
});

test('a handback: a last day (someone with nothing to return has none); each thing that comes in or is written off goes on it; the last one finishes it; nothing is handed to someone on their way out', () => {
  let d = reg();
  const dana = pidOf(d, 'Dana R.'), leo = pidOf(d, 'Leo K.');
  const ana = (() => { d = act(d, { t: 'addpeople', names: ['Ana'] }); return pidOf(d, 'Ana'); })();
  throwsWith(() => C.act(d, { t: 'leave', pid: ana, last: '2026-12-04' }, ctx()), 409, /nothing signed out/);
  for (const bad of ['', 'Friday', '2026-02-30', '2028-06-01', '2025-01-01']) throwsWith(() => C.act(d, { t: 'leave', pid: dana, last: bad }, ctx()), 400);
  d = act(d, { t: 'leave', pid: dana, last: '2026-12-04' }, NOW - 5 * DAY);
  assert.deepStrictEqual(d.people[dana].leave, { last: '2026-12-04', at: NOW - 5 * DAY, lines: [] });
  let s = C.state(d, TODAY);
  assert.deepStrictEqual([s.tot.out, s.tot.due, s.tot.dueValue, s.tot.late, s.tot.open], [4, 3, 2500, 0, 1]);
  assert.deepStrictEqual([s.byPid[dana].leave.status, s.byPid[dana].leave.days, s.byPid[dana].leave.back, s.byPid[dana].leave.total], ['due', -2, 0, 3]);
  // Nothing goes to, or straight on from, someone handing things back.
  throwsWith(() => C.act(d, { t: 'give', iid: iidOf(d, 'HS-1'), pid: dana }, ctx()), 409, /handing things back/);
  throwsWith(() => C.act(d, { t: 'give', iid: iidOf(d, 'LT-1'), pid: leo }, ctx()), 409, /check it in from them first/);
  // The date can move; what is back stays.
  d = act(d, { t: 'checkin', iid: iidOf(d, 'PH-1'), cond: 'worn', n: 'Cracked corner' }, NOW - 2 * DAY);
  d = act(d, { t: 'leave', pid: dana, last: '2026-11-26' });
  assert.deepStrictEqual([d.people[dana].leave.last, d.people[dana].leave.at, d.people[dana].leave.lines.length], ['2026-11-26', NOW - 5 * DAY, 1]);
  s = C.state(d, TODAY);
  assert.deepStrictEqual([s.byPid[dana].leave.status, s.byPid[dana].leave.days, s.byPid[dana].leave.back, s.byPid[dana].leave.total, s.tot.late], ['late', 6, 1, 3, 2]);
  assert.deepStrictEqual(C.leaveChip(s.byPid[dana].leave), { k: 's-due', label: '6 days late' });
  d = act(d, { t: 'writeoff', iid: iidOf(d, 'B-1'), why: 'lost' }, NOW - DAY);
  assert.ok(!d.people[dana].leave.done);
  d = act(d, { t: 'checkin', iid: iidOf(d, 'LT-1'), cond: 'good' }, NOW);
  const lv = d.people[dana].leave;
  assert.strictEqual(lv.done, NOW);
  assert.deepStrictEqual(lv.lines.map((l) => [l.label, l.tag, l.t, l.c || l.why, l.n || '', l.by]), [['iPhone 15', 'PH-1', 'in', 'worn', 'Cracked corner', 'Sam'], ['Office badge', 'B-1', 'off', 'lost', '', 'Sam'], ['MacBook Pro 14', 'LT-1', 'in', 'good', '', 'Sam']]);
  assert.deepStrictEqual(d.log.slice(-2).map(C.logLine), ['MacBook Pro 14 came back from Dana R. - good', 'Dana R. has handed everything back']);
  s = C.state(d, TODAY);
  assert.deepStrictEqual([s.tot.due, s.tot.open, s.tot.closed, s.byPid[dana].leave.status, s.byPid[dana].items.length], [0, 0, 1, 'done', 0]);
  assert.deepStrictEqual(C.leaveChip(s.byPid[dana].leave), { k: 's-ok', label: 'All home' });
  // Done is done: no new date, nothing new signed out to them.
  throwsWith(() => C.act(d, { t: 'leave', pid: dana, last: '2026-12-10' }, ctx()), 409, /already handed everything back/);
  throwsWith(() => C.act(d, { t: 'give', iid: iidOf(d, 'HS-1'), pid: dana }, ctx()), 409);
  // The chips before the day.
  const chip = (last) => { const x = leaving(last); return C.leaveChip(C.state(x, TODAY).byPid[pidOf(x, 'Dana R.')].leave).label; };
  assert.deepStrictEqual([chip('2026-12-09'), chip('2026-12-03'), chip('2026-12-02'), chip('2026-12-01')], ['Due in 7 days', 'Last day tomorrow', 'Last day today', '1 day late']);
});

test('the receipt: one reference worked out from what came back, the same from the keeper’s copy and from the person’s own; and a slip can be taken back', () => {
  let d = leaving('2026-11-26');
  const dana = pidOf(d, 'Dana R.');
  for (const tag of ['PH-1', 'B-1']) d = act(d, { t: 'checkin', iid: iidOf(d, tag), cond: 'good' }, NOW - DAY);
  assert.strictEqual(C.receiptText(d, dana, 0), '', 'no receipt until the last thing is in');
  d = act(d, { t: 'writeoff', iid: iidOf(d, 'LT-1'), why: 'sold' }, NOW);
  const ref = C.state(d, TODAY).byPid[dana].leave.ref;
  assert.match(ref, /^HB-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);
  const hv = C.view(d, { role: 'holder', pid: dana }), kv = C.view(d, { role: 'host' });
  assert.strictEqual(C.state(hv, TODAY).people[0].leave.ref, ref);
  assert.strictEqual(C.state(kv, TODAY).byPid[dana].leave.ref, ref);
  assert.strictEqual(C.receiptText(hv, dana, 0), C.receiptText(kv, dana, 0));
  assert.strictEqual(C.receiptText(kv, dana, 0), [`Handback receipt ${ref}`, 'Northside - Dana R.', 'Everything signed out to Dana is accounted for as of Wed, Dec 2, 2026.', '- iPhone 15 (PH-1) - back Dec 1, good condition, checked in by Sam', '- Office badge (B-1) - back Dec 1, good condition, checked in by Sam', '- MacBook Pro 14 (LT-1) - written off (sold to them) Dec 2'].join('\n'));
  // A different handback is a different reference.
  let e = leaving('2026-11-26');
  for (const tag of ['PH-1', 'B-1', 'LT-1']) e = act(e, { t: 'checkin', iid: iidOf(e, tag), cond: 'good' }, NOW);
  assert.notStrictEqual(C.state(e, TODAY).byPid[pidOf(e, 'Dana R.')].leave.ref, ref);
  // Taking the last one back reopens it and puts the thing back on their list.
  d = act(d, { t: 'undoline', pid: dana });
  assert.deepStrictEqual([d.people[dana].leave.done, d.people[dana].leave.lines.length, d.items[iidOf(d, 'LT-1')].pid, d.items[iidOf(d, 'LT-1')].off], [undefined, 2, dana, undefined]);
  d = act(d, { t: 'undoline', pid: dana });
  d = act(d, { t: 'undoline', pid: dana });
  throwsWith(() => C.act(d, { t: 'undoline', pid: dana }, ctx()), 409, /Nothing has come back/);
  assert.strictEqual(C.heldBy(d, dana).length, 3);
  // Not once the thing has moved on.
  let f = act(d, { t: 'checkin', iid: iidOf(d, 'PH-1'), cond: 'good' });
  f = act(f, { t: 'give', iid: iidOf(f, 'PH-1'), pid: pidOf(f, 'Leo K.') });
  throwsWith(() => C.act(f, { t: 'undoline', pid: dana }, ctx()), 409, /moved on/);
  // "They're staying after all" clears it; what came back stays in.
  f = act(f, { t: 'unleave', pid: dana });
  assert.ok(!C.leaving(f, dana) && C.heldBy(f, dana).length === 2);
  throwsWith(() => C.act(f, { t: 'unleave', pid: dana }, ctx()), 409);
});

test('a person’s own door: I have it, it isn’t mine (with what happened), how it is coming back - about their own things only, and "how" only once they are leaving', () => {
  let d = reg();
  const dana = pidOf(d, 'Dana R.'), leo = pidOf(d, 'Leo K.'), lt = iidOf(d, 'LT-1'), leoLt = iidOf(d, 'LT-2'), hs = iidOf(d, 'HS-1');
  // Never someone else's thing, something in the cupboard, or a made-up id.
  for (const iid of [leoLt, hs, 'i99999999', '__proto__', undefined]) for (const t of ['ack', 'flag', 'unflag', 'way']) throwsWith(() => C.mine(d, dana, { t, iid, n: 'x', w: 'bring' }, { now: NOW }), 404, /not on your list/);
  throwsWith(() => C.mine(d, 'p99999999', { t: 'ack', iid: lt }, { now: NOW }), 404);
  throwsWith(() => C.mine(d, dana, { t: 'checkin', iid: lt, cond: 'good' }, { now: NOW }), 400, /not something your list does/);
  throwsWith(() => C.mine(d, dana, { t: 'flag', iid: lt }, { now: NOW }), 400, /Say what happened/);
  throwsWith(() => C.mine(d, dana, { t: 'flag', iid: lt, n: `ask dana${AT}example.com` }, { now: NOW }), 400);
  throwsWith(() => C.mine(d, dana, { t: 'way', iid: lt, w: 'bring' }, { now: NOW }), 409, /Nothing is due back yet/);
  d = mine(d, dana, { t: 'ack', iid: lt }, NOW + 1);
  d = mine(d, dana, { t: 'flag', iid: lt, n: 'Gave it to Leo in March' }, NOW + 2);
  assert.deepStrictEqual([d.items[lt].ack, d.items[lt].flag], [undefined, { n: 'Gave it to Leo in March', at: NOW + 2 }]);
  assert.deepStrictEqual(d.log.slice(-2).map((e) => [C.logLine(e), e.by]), [['Dana R. confirmed MacBook Pro 14', 'Dana R.'], ['Dana R. flagged MacBook Pro 14', 'Dana R.']]);
  let s = C.state(d, TODAY);
  assert.deepStrictEqual([s.tot.flags, s.tot.unconfirmed, s.byPid[dana].flags], [1, 3, 1]);
  d = mine(d, dana, { t: 'unflag', iid: lt });
  d = mine(d, dana, { t: 'ack', iid: lt });
  assert.deepStrictEqual([d.items[lt].flag, d.items[lt].ack], [undefined, NOW]);
  // Leaving: how each thing is coming back.
  d = act(d, { t: 'leave', pid: dana, last: '2026-12-04' });
  throwsWith(() => C.mine(d, dana, { t: 'way', iid: lt, w: 'teleport' }, { now: NOW }), 400);
  throwsWith(() => C.mine(d, dana, { t: 'way', iid: lt, w: 'post', n: `my number is ${PHONE}` }, { now: NOW }), 400);
  d = mine(d, dana, { t: 'way', iid: lt, w: 'post', ref: '1Z 999 AA1 01 2345 6784', n: 'Sent Tuesday' }, NOW + 3);
  assert.deepStrictEqual(d.items[lt].way, { w: 'post', at: NOW + 3, ref: '1Z 999 AA1 01 2345 6784', n: 'Sent Tuesday' });
  assert.strictEqual(C.wayLine(d.items[lt].way), 'Posting it · 1Z 999 AA1 01 2345 6784 - “Sent Tuesday”');
  d = mine(d, dana, { t: 'way', iid: lt, w: 'bring', ref: 'ignored unless posted' });
  assert.deepStrictEqual(Object.keys(d.items[lt].way).sort(), ['at', 'w']);
  d = mine(d, dana, { t: 'way', iid: lt, w: '' });
  assert.strictEqual(d.items[lt].way, undefined);
  // The keeper may fill it in for them; and Leo, who is staying, has no "how".
  d = act(d, { t: 'way', iid: lt, w: 'lost' });
  assert.strictEqual(d.items[lt].way.w, 'lost');
  throwsWith(() => C.act(d, { t: 'way', iid: leoLt, w: 'bring' }, ctx()), 409);
  throwsWith(() => C.mine(d, leo, { t: 'way', iid: leoLt, w: 'bring' }, { now: NOW }), 409);
  // A person's door writes one item (and the log) and nothing else.
  const c = C.mine(d, dana, { t: 'ack', iid: lt }, { now: NOW });
  assert.deepStrictEqual([Object.keys(c.set).sort(), c.del], [[`items.${lt}`, 'log'], []]);
});

test('what each side is shown: a person gets their own things and nothing about anybody else - no other name, item, value, log or link key; the keeper never gets a key hash or an account tag', () => {
  let d = leaving('2026-11-26');
  d.host.owner = 'OWNERTAGOWNERTAGOWNERTAGOWN';
  const dana = pidOf(d, 'Dana R.'), leo = pidOf(d, 'Leo K.');
  d = act(d, { t: 'checkin', iid: iidOf(d, 'PH-1'), cond: 'worn', n: 'Keeper-only note' });
  d = mine(d, dana, { t: 'way', iid: iidOf(d, 'LT-1'), w: 'bring' });
  const hv = C.view(d, { role: 'holder', pid: dana }), text = JSON.stringify(hv);
  assert.deepStrictEqual(Object.keys(hv).sort(), ['host', 'id', 'items', 'note', 'people', 'role', 't', 'title', 'you']);
  assert.deepStrictEqual([hv.role, hv.you, Object.keys(hv.people), hv.host], ['holder', { pid: dana, name: 'Dana R.' }, [dana], { name: 'Sam' }]);
  assert.deepStrictEqual(Object.values(hv.items).map((i) => i.label).sort(), ['MacBook Pro 14', 'Office badge']);
  for (const never of ['Leo', 'ThinkPad', 'Jabra', 'LT-2', '1800', '700', '"value"', '"k"', d.people[dana].k, d.people[leo].k, 'keyHash', 'OWNERTAG', '"log"', 'Keeper-only note', '"cur"']) assert.ok(!text.includes(never), `a person was sent ${never}`);
  assert.deepStrictEqual(Object.keys(hv.people[dana].leave.lines[0]).sort(), ['at', 'by', 'c', 'iid', 'kind', 'label', 't', 'tag']);
  // The same rules run on it.
  const hs = C.state(hv, TODAY);
  assert.deepStrictEqual([hs.people.length, hs.people[0].items.length, hs.people[0].leave.back, hs.people[0].leave.total, hs.tot.dueValue], [1, 2, 1, 3, 0]);
  // Leo, who is staying, is sent no handback at all.
  const lv = C.view(d, { role: 'holder', pid: leo });
  assert.deepStrictEqual([Object.keys(lv.people[leo]), Object.values(lv.items).map((i) => i.label)], [['name'], ['ThinkPad X1']]);
  assert.ok(!JSON.stringify(lv).includes('Dana'));
  // The keeper: everything but the two things that prove who they are.
  const kv = C.view(d, { role: 'host' }), kt = JSON.stringify(kv);
  assert.ok(!kt.includes('keyHash') && !kt.includes('OWNERTAG'));
  assert.deepStrictEqual([kv.role, kv.cur, Object.keys(kv.people).length, Object.keys(kv.items).length, kv.log.length, kv.t], ['host', '$', 2, 5, d.log.length, String(d.v)]);
  assert.strictEqual(kv.people[dana].k, d.people[dana].k, 'the keeper can show a link again');
  // Junk in the stored document never reaches a view or the sums.
  const junk = C.clone(d);
  junk.people.constructor = { name: 'x' }; junk.people.pzzzzzzzz = 'not a person'; junk.items.izzzzzzzz = null; junk.items['__proto__x'] = { label: 'x' }; junk.log.push('junk', null);
  const jv = C.view(junk, { role: 'host' });
  assert.deepStrictEqual([Object.keys(jv.people).length, Object.keys(jv.items).length, jv.log.length], [2, 5, d.log.length]);
  assert.strictEqual(C.state(junk, TODAY).tot.items, 5);
});

test('the reminder: written for the day it is - a heads-up, the last day, a first reminder, a firmer one, a last one - with the link at the end of its line, the keeper’s own instructions, and never a word about pay', () => {
  const link = 'https://x.example/handback/#me=AAAAbbbbCCCCdddd.p00000001.' + 'A'.repeat(22);
  const stage = (last) => { const d = leaving(last); return C.nudge(d, pidOf(d, 'Dana R.'), TODAY, link); };
  const all = { '2026-12-09': 'early', '2026-12-03': 'lastday', '2026-12-02': 'lastday', '2026-12-01': 'after', '2026-11-26': 'after', '2026-11-25': 'firm', '2026-11-12': 'firm', '2026-11-11': 'final', '2026-09-01': 'final' };
  for (const [last, want] of Object.entries(all)) {
    const n = stage(last);
    assert.strictEqual(n.stage, want, last);
    assert.ok(n.text.startsWith('Hi Dana - '), n.text);
    assert.ok(n.text.includes(`${link}\n`), 'the link ends its line, so nothing sticks to it');
    assert.ok(n.text.endsWith('Front desk. Thanks - Sam'));
    assert.ok(n.text.includes('iPhone 15, MacBook Pro 14 and Office badge'));
    assert.ok(!/pay|wage|salary|deduct|legal|lawyer|police|theft|steal|invoice|charge/i.test(n.text), `a threat in: ${n.text}`);
    assert.ok(!C.refuse(n.text.replace(link, '')), 'nothing the app would itself refuse');
  }
  assert.match(stage('2026-12-09').text, /before your last day on Wed, Dec 9/);
  assert.match(stage('2026-12-02').text, /your last day is today/);
  assert.match(stage('2026-12-03').text, /your last day is tomorrow/);
  assert.match(stage('2026-11-25').text, /it has been 7 days since your last day and these are still signed out to you/);
  assert.match(stage('2026-11-11').text, /21 days after your last day.*by Wed, Dec 9 - after that I will have to pass it on/);
  // One thing left reads as one thing; nothing left, or not leaving, is no note.
  let d = leaving('2026-12-01');
  const dana = pidOf(d, 'Dana R.');
  for (const tag of ['PH-1', 'B-1']) d = act(d, { t: 'checkin', iid: iidOf(d, tag), cond: 'good' });
  assert.match(C.nudge(d, dana, TODAY, link).text, /One thing is still signed out to you: MacBook Pro 14\. Could you say how it is coming back\?/);
  d = act(d, { t: 'checkin', iid: iidOf(d, 'LT-1'), cond: 'good' });
  assert.deepStrictEqual(C.nudge(d, dana, TODAY, link), { stage: '', text: '' });
  assert.deepStrictEqual(C.nudge(d, pidOf(d, 'Leo K.'), TODAY, link), { stage: '', text: '' });
  // No instructions typed: the note simply has none.
  const e = act(leaving('2026-12-09'), { t: 'details', title: 'Northside', note: '' });
  assert.ok(C.nudge(e, pidOf(e, 'Dana R.'), TODAY, link).text.endsWith(`${link}\nThanks - Sam`));
});

test('a pasted list: what it is, then tag, cost and holder in any order, by commas or tabs; a header row is skipped; a line that cannot be read is reported, never dropped quietly', () => {
  const p = C.parseItems('Item, Tag, Value, Who\nMacBook Pro 14, LT-0142, "$1,800", Dana R.\nFront door key\tK-12\t\tPriya N.\n\nJabra headset, 90\niPad, Bea L., TB-0009, 450.00\nDesk\n');
  assert.deepStrictEqual(p.errors, []);
  assert.deepStrictEqual(p.items, [
    { kind: 'laptop', label: 'MacBook Pro 14', tag: 'LT-0142', value: 1800, who: 'Dana R.' },
    { kind: 'key', label: 'Front door key', tag: 'K-12', value: 0, who: 'Priya N.' },
    { kind: 'headset', label: 'Jabra headset', tag: '', value: 90, who: '' },
    { kind: 'tablet', label: 'iPad', tag: 'TB-0009', value: 450, who: 'Bea L.' },
    { kind: 'other', label: 'Desk', tag: '', value: 0, who: '' },
  ]);
  // A long serial is a tag, not a price.
  assert.deepStrictEqual(C.parseItems('Laptop, 20240117001, 1200').items[0], { kind: 'laptop', label: 'Laptop', tag: '20240117001', value: 1200, who: '' });
  const bad = C.parseItems(`Laptop, LT-1\n, LT-2\nPhone, dana${AT}example.com\nMouse, a, b, c, d`);
  assert.deepStrictEqual([bad.items.length, bad.errors.map((e) => e.line)], [1, [2, 3, 4]]);
  assert.match(bad.errors[0].why, /Say what it is/); assert.match(bad.errors[1].why, /No email/); assert.match(bad.errors[2].why, /Too many columns/);
  assert.deepStrictEqual(C.parseItems(''), { items: [], errors: [] });
  assert.deepStrictEqual(C.parseItems(null), { items: [], errors: [] });
  // What it reads, the keeper's door takes whole.
  const d = act(blank(), { t: 'additems', items: p.items });
  assert.deepStrictEqual([C.itemIds(d).length, C.personIds(d).length], [5, 3]);
});

test('the CSV: every item with who has it, since when, whether they confirmed it and what is due - and a cell a spreadsheet would run is defused', () => {
  let d = leaving('2026-11-26');
  const dana = pidOf(d, 'Dana R.');
  d = mine(d, dana, { t: 'way', iid: iidOf(d, 'LT-1'), w: 'post', ref: 'ZZ12' });
  d = mine(d, pidOf(d, 'Leo K.'), { t: 'ack', iid: iidOf(d, 'LT-2') });
  d = act(d, { t: 'writeoff', iid: iidOf(d, 'B-1'), why: 'lost', n: 'Left on a train' });
  d = act(d, { t: 'additems', items: [{ label: '=HYPERLINK("x")', tag: '-1+1' }, { label: 'Cable, "USB-C"' }] });
  const rows = C.csv(d, TODAY, 0).split('\r\n');
  assert.strictEqual(rows[0], 'Item,Kind,Tag,Value,Status,Held by,Since,Confirmed,Last day,Days late,Note');
  assert.ok(rows.includes('MacBook Pro 14,Laptop,LT-1,1800,Due back,Dana R.,2026-08-24,no,2026-11-26,6,Posting it · ZZ12'));
  assert.ok(rows.includes('ThinkPad X1,Laptop,LT-2,1500,Signed out,Leo K.,2026-08-24,yes,,,'));
  assert.ok(rows.includes('Jabra headset,Headset,HS-1,90,In the cupboard,,2026-08-24,,,,'));
  assert.ok(rows.includes('Office badge,Badge,B-1,,Written off (lost),,2026-12-02,,,,Left on a train'));
  assert.ok(rows.includes('"\'=HYPERLINK(""x"")",Other,\'-11,,In the cupboard,,2026-12-02,,,,'));
  assert.ok(rows.includes('"Cable, ""USB-C""",Other,,,In the cupboard,,2026-12-02,,,,'));
  assert.strictEqual(rows.length, 9, 'a header, seven items and the last line’s end');
});

test('the log: one line for everything that happened, the latest 200 kept, and every kind of event has words', () => {
  let d = reg();
  assert.deepStrictEqual(d.log.map(C.logLine), ['Sam added 5 things']);
  const dana = pidOf(d, 'Dana R.');
  d = act(d, { t: 'leave', pid: dana, last: '2026-12-04' });
  d = mine(d, dana, { t: 'way', iid: iidOf(d, 'LT-1'), w: 'ask' });
  d = act(d, { t: 'writeoff', iid: iidOf(d, 'LT-1'), why: 'sold' });
  d = act(d, { t: 'undoline', pid: dana });
  d = act(d, { t: 'unleave', pid: dana });
  d = act(d, { t: 'checkin', iid: iidOf(d, 'B-1'), cond: 'good' });
  d = act(d, { t: 'writeoff', iid: iidOf(d, 'B-1'), why: 'scrap' });
  d = act(d, { t: 'restore', iid: iidOf(d, 'B-1') });
  assert.deepStrictEqual(d.log.slice(1).map(C.logLine), ['Dana R. is leaving - last day Dec 4', 'Dana R.: MacBook Pro 14 - would like to keep it', 'MacBook Pro 14 was written off (sold to them)', 'Dana R. has handed everything back'].slice(0, 3).concat(['Sam took back the check-in of MacBook Pro 14', 'Dana R.’s handback was cancelled', 'Office badge came back from Dana R. - good', 'Office badge was written off (scrapped)', 'Office badge was put back on the register']));
  for (const e of d.log) { assert.ok(C.logLine(e)); assert.deepStrictEqual(Object.keys(e).filter((k) => !['t', 'at', 'by', 'i', 'p', 'x'].includes(k)), []); }
  assert.strictEqual(C.logLine({ t: 'mystery' }), '');
  const hs = iidOf(d, 'HS-1'), leo = pidOf(d, 'Leo K.');
  for (let i = 0; i < 120; i++) { d = act(d, { t: 'give', iid: hs, pid: leo }, NOW + i * 2); d = act(d, { t: 'checkin', iid: hs, cond: 'good' }, NOW + i * 2 + 1); }
  assert.strictEqual(d.log.length, C.LIMITS.log);
  assert.strictEqual(d.log[d.log.length - 1].at, NOW + 239);
});

test('no clock and no dice in the rules: "now", "today", every id and every link key are handed in', () => {
  const src = read('public/handback-core.js').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  assert.ok(!/Date\.now|new Date\(\s*\)|Math\.random|crypto|performance\.now|localStorage|fetch\(|document\.|window\./.test(src));
  const a = C.act(reg(), { t: 'addpeople', names: ['Ana'] }, { now: 5, ids: ['xaaaaaaaa'], keys: ['K'.repeat(22)] });
  assert.deepStrictEqual(a, { set: { 'people.paaaaaaaa': { name: 'Ana', ts: 5, k: 'K'.repeat(22) } }, del: [] });
  throwsWith(() => C.act(reg(), { t: 'addpeople', names: ['Ana'] }, { now: 5, ids: [], keys: [] }), 500);
  throwsWith(() => C.act(reg(), { t: 'addpeople', names: ['Ana'] }, { now: 5, ids: ['xaaaaaaaa'], keys: ['short'] }), 500);
  // The same input, the same answer.
  seq = 5000; const one = JSON.stringify(reg()); seq = 5000; const two = JSON.stringify(reg());
  assert.strictEqual(one, two);
});

test('the made-up register: built by the same rules, every text clean; Dana six days late with one thing back, Priya due Friday, Marcus all home with a receipt, Leo’s monitor flagged - and either seat can carry on', () => {
  const d = D.build(), s = C.state(d, D.TODAY);
  assert.deepStrictEqual(JSON.stringify(D.build()), JSON.stringify(d), 'the same example every time');
  assert.deepStrictEqual([s.tot.people, s.tot.items, s.tot.out, s.tot.due, s.tot.dueValue, s.tot.late, s.tot.open, s.tot.closed, s.tot.flags, s.tot.cupboard], [7, 16, 11, 5, 3320, 2, 2, 1, 1, 5]);
  assert.deepStrictEqual(s.open.map((p) => [p.name, p.leave.days, p.leave.back, p.leave.total]), [['Dana R.', 6, 1, 3], ['Priya N.', -2, 0, 3]]);
  assert.deepStrictEqual(s.closed.map((p) => [p.name, p.leave.lines.length]), [['Marcus T.', 2]]);
  assert.match(s.closed[0].leave.ref, /^HB-/);
  for (let i = 1; i < d.log.length; i++) assert.ok(d.log[i].at >= d.log[i - 1].at, 'the example’s events are in order');
  for (const id of C.personIds(d)) assert.strictEqual(C.cleanPerson(d.people[id].name), d.people[id].name);
  for (const id of C.itemIds(d)) { const it = d.items[id]; assert.deepStrictEqual(C.cleanItem(it), { kind: it.kind, label: it.label, tag: it.tag, value: it.value }); }
  assert.deepStrictEqual(C.cleanBook(d), { title: d.title, note: d.note, cur: d.cur });
  assert.deepStrictEqual(D.who(d, 'host'), { role: 'host' });
  const priya = D.who(d, 'holder');
  assert.strictEqual(d.people[priya.pid].name, 'Priya N.');
  const pv = C.view(d, priya);
  assert.ok(!/Dana|Marcus|Leo|Ana|Bea|Tomas/.test(JSON.stringify(pv)));
  // Priya says how the rest is coming; Sam checks all three in; Priya has her receipt.
  let e = d, at = D.NOW;
  for (const iid of Object.keys(pv.items)) e = C.patch(e, C.mine(e, priya.pid, { t: 'way', iid, w: 'bring' }, { now: ++at }));
  for (const iid of Object.keys(pv.items)) e = C.patch(e, C.act(e, { t: 'checkin', iid, cond: 'good' }, { now: ++at, today: D.TODAY, by: 'Sam' }));
  const done = C.state(C.view(e, priya), D.TODAY).people[0].leave;
  assert.deepStrictEqual([done.status, done.lines.length, C.state(e, D.TODAY).tot.closed], ['done', 3, 2]);
  assert.match(C.receiptText(C.view(e, priya), priya.pid, 0), /^Handback receipt HB-.*\nNorthside Studio - Priya N\.\nEverything signed out to Priya is accounted for as of Wed, Dec 2, 2026\./);
});

test('what the phone keeps: its registers, the kit lists opened from a link, the last name used and the last copy - cleaned on the way in and out; storage that throws falls back to memory', () => {
  const mem = {}; const ls = { getItem: (k) => (k in mem ? mem[k] : null), setItem: (k, v) => { mem[k] = String(v); }, removeItem: (k) => { delete mem[k]; } };
  const st = S.create(ls);
  assert.ok(st.persistent());
  st.putList([{ id: 'AAAAbbbbCCCCdddd', title: '<b>Northside</b>', extra: 1 }, { id: 'AAAAbbbbCCCCdddd', title: 'again' }, { id: 'bad' }, null]);
  assert.deepStrictEqual(st.getList(), [{ id: 'AAAAbbbbCCCCdddd', title: 'Northside' }]);
  const k = 'A'.repeat(22);
  st.putMine([{ id: 'AAAAbbbbCCCCdddd', pid: 'p00000001', k, title: 'Northside', name: 'Dana R.', x: 1 }, { id: 'AAAAbbbbCCCCdddd', pid: 'p00000001', k }, { id: 'AAAAbbbbCCCCdddd', pid: 'nope', k }, { id: 'AAAAbbbbCCCCdddd', pid: 'p00000002', k: 'short' }]);
  assert.deepStrictEqual(st.getMine(), [{ id: 'AAAAbbbbCCCCdddd', pid: 'p00000001', k, title: 'Northside', name: 'Dana R.' }]);
  st.putPrefs({ name: 'Sam <3', cur: 'nope', tab: 'kit', junk: 1 });
  assert.deepStrictEqual(st.getPrefs(), { name: 'Sam', cur: '', tab: 'kit' });
  assert.deepStrictEqual(S.TABS, ['now', 'kit', 'people', 'more']);
  const v = C.view(reg(), { role: 'host' });
  st.putLast(v, 7);
  assert.deepStrictEqual([st.getLast().g.id, st.getLast().at], [v.id, 7]);
  st.putLast({ id: 'nope' }, 8);
  assert.strictEqual(st.getLast().at, 7, 'a copy that is not a register is not kept');
  st.clearLast(); assert.strictEqual(st.getLast(), null);
  mem[S.KEYS.list] = '{not json'; assert.deepStrictEqual(st.getList(), []);
  assert.deepStrictEqual(Object.values(S.KEYS).every((key) => key.startsWith('handback-')), true);
  const broken = S.create({ getItem() { throw new Error('no'); }, setItem() { throw new Error('no'); }, removeItem() { throw new Error('no'); } });
  assert.ok(!broken.persistent());
  broken.putList([{ id: 'AAAAbbbbCCCCdddd', title: 'x' }]);
  assert.strictEqual(broken.getList().length, 1);
});

test('every text colour holds 4.5:1 on its surface in both themes; the lab card’s two colours hold white text, are the farthest free colours from every other card (16.9+ in CIE Lab, 20+ from the cards that demand it) and its emoji is on no other card - drop #78 on 2026-12-02; 44px targets; motion only when asked for; no gradients', () => {
  const css = read('public/app.css');
  const tokens = (block) => Object.fromEntries([...block.matchAll(/--([a-z0-9-]+):\s*(#[0-9a-f]{6})/gi)].map((m) => [m[1], m[2].toLowerCase()]));
  const light = tokens(css.slice(css.indexOf(':root {'), css.indexOf('@media (prefers-color-scheme: dark)')));
  const darkBlock = css.slice(css.indexOf(':root[data-theme="dark"]'));
  const dark = tokens(darkBlock.slice(0, darkBlock.indexOf('}')));
  assert.deepStrictEqual(tokens(css.slice(css.indexOf('@media (prefers-color-scheme: dark)'), css.indexOf(':root[data-theme="dark"]'))), dark, 'both dark blocks agree');
  assert.deepStrictEqual([light.bg, dark.bg, light.accent, dark.accent], ['#ffffff', '#000000', '#0000b0', '#b9c3ff']);
  for (const [name, t] of [['light', light], ['dark', dark]]) {
    const ok = (fg, bg, min) => assert.ok(ratio(t[fg], t[bg]) >= (min || 4.5), `${name} ${fg} on ${bg}: ${ratio(t[fg], t[bg]).toFixed(2)}`);
    for (const fg of ['text', 'muted', 'link']) for (const bg of ['bg', 'card2', 'sheet']) ok(fg, bg);
    ok('accent-ink', 'accent'); ok('link', 'accent-bg'); ok('text', 'accent-bg'); ok('accent', 'accent-bg'); ok('bg', 'text'); ok('accent', 'bg'); ok('accent', 'sheet');
    ok('accent', 'card2', 3); // a bar on its track: a shape, not text
    for (const k of ['good', 'warn', 'bad']) { ok(k, `${k}-bg`); ok(k, 'bg'); ok(k, 'sheet'); }
  }
  for (let i = 0; i <= 20; i++) assert.ok(new RegExp(`\\.p${i} \\{ width: ${i === 0 ? '0' : i * 5 + '%'}; \\}`).test(css), `bar width .p${i}`);
  const LAB = require('../../../lab');
  const lab = LAB.get('handback');
  assert.ok(lab, 'Handback is in lab.js');
  assert.deepStrictEqual([lab.dropped, lab.status, LAB.APPS.indexOf(lab) + 1], ['2026-12-02', 'testing', 78]);
  assert.deepStrictEqual([lab.color, lab.color2, light.brand, light.accent], ['#0000b0', '#e80064', '#0000b0', '#0000b0']);
  assert.ok(ratio('#ffffff', lab.color) >= 4.5 && ratio('#ffffff', lab.color2) >= 4.5, 'the lab card colours hold white text');
  // Stroll's rule: the farthest free colours from every card that existed
  // when Handback dropped (16.9+ is what was left), and 20+ from each card
  // whose own test demands 20 of every other card.
  const STRICT = ['snug', 'ladle', 'spotted', 'reset', 'trek', 'stars', 'punch', 'arrivals', 'baste', 'doorbuster'];
  const mineAt = LAB.APPS.indexOf(lab);
  LAB.APPS.forEach((a, i) => {
    if (a.slug === 'handback') return;
    assert.notStrictEqual(a.emoji.replace(/️/g, ''), lab.emoji.replace(/️/g, ''), `${a.slug} has the same emoji`);
    if (i > mineAt) return; // a later card answers for its own distance
    const min = STRICT.includes(a.slug) ? 20 : 16.9;
    for (const c of [a.color, a.color2]) for (const own of [lab.color, lab.color2]) assert.ok(labDist(own, c) >= min, `${own} is ${labDist(own, c).toFixed(1)} from ${a.slug}'s ${c}`);
  });
  // What the comment in lab.js says was measured.
  assert.strictEqual(labDist(lab.color, LAB.get('sieve').color).toFixed(1), '17.9');
  assert.strictEqual(labDist(lab.color2, LAB.get('rave').color2).toFixed(1), '17.0');
  assert.strictEqual(labDist(lab.color, lab.color2).toFixed(1), '100.5');
  assert.deepStrictEqual([ratio('#ffffff', lab.color).toFixed(2), ratio('#ffffff', lab.color2).toFixed(2)], ['12.91', '4.55']);
  assert.strictEqual(lab.features.length, 4);
  assert.ok(read('public/icon.svg').includes(lab.color) && read('public/manifest.webmanifest').includes(lab.color));
  // Targets.
  assert.match(css, /\.btn \{[^}]*min-height: 48px/); assert.match(css, /\.btn\.small \{[^}]*min-height: 44px/);
  assert.match(css, /\.tabbar button \{[^}]*min-height: 48px/); assert.match(css, /\.input \{[^}]*min-height: 48px/);
  assert.match(css, /\.link-btn \{[^}]*min-height: 44px/); assert.match(css, /\.item \{[^}]*min-height: 56px/);
  assert.match(css, /\.seg button \{[^}]*min-height: 44px/); assert.match(css, /\.opts button \{[^}]*min-height: 48px/); assert.match(css, /\.link-row \{[^}]*min-height: 44px/);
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
  for (const f of ['public/app.css', 'public/app.js', 'public/index.html', 'public/handback-core.js', 'public/handback-store.js', 'public/demo.js', 'public/sw.js', 'public/manifest.webmanifest', 'server.js', 'lib/books.js', 'lib/store.js', 'package.json']) assert.ok(!/yoink|white elephant|\bswaps?\b|\bgifts?\b|\bsteals?\b|wrapped|organizer/i.test(read(f).replace(/kept as a gift/gi, '')), `${f} still talks about a gift swap`);
});

test('the page’s promises: no inline script, handler or style attribute anywhere; every script and style is this app’s own; the verify banner is wired; the worker keeps every file the page loads and never the API; nothing asks for location, camera or notifications', () => {
  const html = read('public/index.html');
  assert.ok(!/<script(?![^>]*\bsrc=)/i.test(html), 'an inline script');
  assert.ok(!/\son[a-z]+\s*=/i.test(html) && !/\sstyle\s*=/i.test(html) && !/<style/i.test(html));
  const srcs = [...html.matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]);
  assert.deepStrictEqual(srcs, ['handback-core.js', 'demo.js', 'handback-store.js', 'qr.js', 'passkey-client.js', 'verify-banner.js', 'app.js']);
  assert.ok(html.includes('<script src="verify-banner.js" data-mount="api/auth" defer></script>'));
  for (const m of html.matchAll(/(?:href|src)="([^"]+)"/g)) assert.ok(!/^(https?:)?\/\//.test(m[1]) && !m[1].startsWith('/'), `${m[1]} is not relative`);
  const js = read('public/app.js');
  assert.ok(!/style\s*=|\.style\.|setAttribute\('style|\son[a-z]+=|innerHTML\s*=\s*[^;]*<script/i.test(js), 'the page writes a style or a handler');
  assert.ok(!/geolocation|getUserMedia|Notification|navigator\.contacts|eval\(|new Function/.test(js));
  assert.match(js, /navigator\.serviceWorker\.register\('sw\.js', \{ scope: '\.\/' \}\)/);
  assert.match(js, /var BASE = new URL\('\.', document\.baseURI\)\.pathname;/);
  assert.ok(!/fetch\(['"]\//.test(js), 'a URL that is not relative to BASE');
  // A person's key goes in a header and comes out of the address bar.
  assert.ok(js.includes("{ 'X-Handback-Link': link.k }") && js.includes("history.replaceState(null, '', BASE + '#mine');"));
  assert.ok(!/api\/h\/[^'"]*\+[^;]*\.k\b/.test(js), 'the key is never put in a URL');
  const sw = read('public/sw.js');
  const shell = JSON.parse(/var SHELL = (\[[^\]]+\]);/.exec(sw)[1].replace(/'/g, '"'));
  for (const f of [...srcs, 'app.css', 'icon.svg', 'manifest.webmanifest']) assert.ok(shell.includes(f), `${f} is not kept for offline`);
  for (const f of shell.slice(1)) assert.ok(fs.existsSync(path.join(ROOT, 'public', f)), `${f} does not exist`);
  assert.ok(sw.includes("rel.indexOf('api/') === 0") && sw.includes("k.indexOf('handback-') === 0"));
  const man = JSON.parse(read('public/manifest.webmanifest'));
  assert.deepStrictEqual([man.start_url, man.scope, man.name], ['./', './', 'Handback']);
  // Every tab in the markup is one the store knows: four in the header, four in the pill.
  const tabs = [...html.matchAll(/data-act="tab" data-tab="([a-z]+)"/g)].map((m) => m[1]);
  assert.deepStrictEqual(tabs, [...S.TABS, ...S.TABS]);
  // Every data-act the page writes has a branch in the one click listener.
  const acts = new Set([...(html + js).matchAll(/data-act="([a-z]+)"/g)].map((m) => m[1]));
  assert.ok(acts.size >= 40, String(acts.size));
  for (const a of acts) assert.ok(js.includes(`a === '${a}'`), `nothing handles data-act="${a}"`);
  // Every action the page sends is one a door knows.
  const core = read('public/handback-core.js');
  for (const m of js.matchAll(/\{ t: '([a-z]+)'/g)) assert.ok(core.includes(`case '${m[1]}':`), `no rule for ${m[1]}`);
  // Every class the page writes for this app exists in the stylesheet.
  const css = read('public/app.css');
  for (const c of ['hb', 'hb-head', 'tagno', 'link-row', 'wrapline', 'opts', 'tall', 'fin', 'bow', 'you', 'quietline', 'figs', 'av', 'qrbox', 'addbar', 'empty', 'big']) assert.ok(new RegExp(`\\.${c}[ .{:,]`).test(css), `.${c} has no style`);
  assert.strictEqual(typeof QR.svg, 'function');
});

test('the copy and the switches: no model is called and none is claimed; the page says what is kept, that nothing is sent for you, and never asks for an address; HANDBACK_MEMORY is refused on Cloud Run', () => {
  const server = read('server.js');
  assert.ok(!/anthropic|messages\.create|LAB_AI_GUARD|requireBudget/i.test(server.replace(/\/\/.*$/gm, '')), 'Handback calls no model');
  const pkg = JSON.parse(read('package.json'));
  assert.deepStrictEqual(Object.keys(pkg.dependencies).sort(), ['@google-cloud/firestore', '@simplewebauthn/server', 'express']);
  assert.match(pkg.scripts.test, /REQUIRE_VERIFIED_FOR_FREE_AI=0/);
  const js = read('public/app.js');
  assert.ok(!/\bAI\b|Claude|smart|magic/i.test(js.replace(/\/\*[\s\S]*?\*\//, '')), 'the page claims no AI');
  for (const line of ['it never asks for an email, a phone number or a home address', 'Handback sends nothing itself', 'firmer as the days pass, never a threat', 'This page shows your own things and nothing about anyone else.', 'It is a record both of you can quote - not a signature.', 'Checking something in needs a signal - changes are not saved up for later.', 'No addresses here, please', 'A register nobody touches for 400 days deletes itself.', 'Nothing is sent to them - you send their link yourself.']) assert.ok(js.includes(line), `the page does not say: ${line}`);
  assert.ok(!/name="(address|email|phone)"/.test(js.replace(/name="email" type="email"/, '')), 'only the account sheet has an email field');
  assert.strictEqual(C.LIMITS.keepDays, 400);
  const r = spawnSync(process.execPath, ['-e', "require('./lib/store')"], { cwd: ROOT, env: { ...process.env, HANDBACK_MEMORY: '1', K_SERVICE: 'challenge' }, encoding: 'utf8' });
  assert.notStrictEqual(r.status, 0); assert.match(r.stderr, /refused on Cloud Run/);
  const md = read('CLAUDE.md');
  for (const word of ['business', 'No model', 'handback_k', 'books/<id>', 'X-Handback-Link', 'Not built', 'Friction', 'receipt', 'never a threat']) assert.ok(md.includes(word), `CLAUDE.md does not mention ${word}`);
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
    if (call.log) call.log.push(t);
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
const NEW = (over) => ({ name: 'Sam', title: 'Northside', note: 'Front desk', items: KIT, ...(over || {}) });
async function start(over, host) {
  host = host || client();
  const r = await host('POST', '/api/books', NEW(over));
  assert.strictEqual(r.status, 200, r.text);
  return { host, id: r.data.id, g: r.data.g };
}
const actOn = (bk, action) => bk.host('POST', `/api/b/${bk.id}/act`, { action });
const viewOf = async (bk) => (await bk.host('GET', `/api/b/${bk.id}`)).data.g;
const GONE = 'This register isn’t here any more. It may have been deleted, or the link was replaced.';
/** A phone that opened one person's own link. */
function holder(bk, g, name) {
  const pid = pidOf(g, name), k = g.people[pid].k, c = client();
  const h = { 'X-Handback-Link': k };
  return { pid, k, c, get: () => c('GET', `/api/h/${bk.id}/${pid}`, undefined, h), act: (action) => c('POST', `/api/h/${bk.id}/${pid}/act`, { action }, h) };
}

test('signed out: the page, its headers and the health check answer; nothing needs an account; an unknown API path is a 404 in JSON', async () => {
  const c = client();
  const page = await c('GET', '/');
  assert.strictEqual(page.status, 200); assert.ok(page.text.includes('<title>Handback'));
  assert.match(page.headers.get('content-security-policy'), /script-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors/);
  assert.strictEqual(page.headers.get('x-content-type-options'), 'nosniff'); assert.strictEqual(page.headers.get('referrer-policy'), 'no-referrer');
  assert.deepStrictEqual((await c('GET', '/api/health')).data, { ok: true, store: 'memory' });
  assert.deepStrictEqual((await c('GET', '/api/me')).data, { signedIn: false });
  for (const f of ['app.js', 'app.css', 'handback-core.js', 'handback-store.js', 'demo.js', 'qr.js', 'verify-banner.js', 'passkey-client.js', 'icon.svg', 'manifest.webmanifest']) assert.strictEqual((await c('GET', `/${f}`)).status, 200, f);
  const sw = await c('GET', '/sw.js'); assert.strictEqual(sw.headers.get('cache-control'), 'no-cache');
  assert.strictEqual((await c('GET', '/some/deep/link')).status, 200, 'any other path is the page');
  const nope = await c('GET', '/api/nope'); assert.deepStrictEqual([nope.status, nope.data], [404, { error: 'Not found.' }]);
  assert.strictEqual((await c('GET', '/api/mine')).status, 401);
  assert.deepStrictEqual(Object.keys(c.cookies), [], 'looking around sets no cookie');
});

test('writes come from this page: another site’s request is a 403, a form post a 415 - before anything is read', async () => {
  const c = client();
  for (const h of [{ 'Sec-Fetch-Site': 'cross-site' }, { 'Sec-Fetch-Site': 'same-site' }, { Origin: 'https://evil.example' }, { Origin: 'null' }]) {
    const r = await c('POST', '/api/books', NEW(), h);
    assert.deepStrictEqual([r.status, r.data.error], [403, 'That came from another site.'], JSON.stringify(h));
  }
  const form = await c('POST', '/api/books', 'name=Sam&title=x', { 'Content-Type': 'application/x-www-form-urlencoded' });
  assert.strictEqual(form.status, 415);
  const bk = await start();
  const g = bk.g, dana = holder(bk, g, 'Dana R.');
  const cross = await dana.c('POST', `/api/h/${bk.id}/${dana.pid}/act`, { action: { t: 'ack', iid: iidOf(g, 'LT-1') } }, { 'X-Handback-Link': dana.k, 'Sec-Fetch-Site': 'cross-site' });
  assert.strictEqual(cross.status, 403);
  assert.deepStrictEqual(Object.keys(c.cookies), []);
  const ok = await c('POST', '/api/books', NEW(), { 'Sec-Fetch-Site': 'same-origin', Origin: base.replace(/\/handback$/, '') });
  assert.strictEqual(ok.status, 200);
});

test('starting a register: no account, a first name and a name for it; the pasted list goes in whole or not at all; the key is an HttpOnly cookie on this app’s path, given only once everything was accepted', async () => {
  const c = client();
  for (const [body, re] of [[{ title: 'x' }, /first name/], [{ name: 'Sam' }, /Give the register a name/], [NEW({ items: [{ label: 'ok' }, { label: '' }] }), /Say what it is/], [NEW({ title: `x${AT}y.co` }), /No email/], [NEW({ items: Array.from({ length: 61 }, () => ({ label: 'x' })) }), /at a time/]]) {
    const r = await c('POST', '/api/books', body);
    assert.strictEqual(r.status, 400, r.text); assert.match(r.data.error, re);
    assert.deepStrictEqual(r.set, [], 'a refusal sets no cookie');
  }
  const bk = await start(null, c);
  const cookie = bk.host.cookies.handback_k;
  assert.match(cookie, /^[A-Za-z0-9_-]{22}$/);
  const r2 = await client()('POST', '/api/books', NEW());
  assert.match(r2.set[0], /^handback_k=[A-Za-z0-9_-]{22}; Path=\/handback\/; Max-Age=34560000; SameSite=Lax; HttpOnly$/);
  assert.deepStrictEqual([bk.g.role, bk.g.title, bk.g.host, bk.g.cur, Object.keys(bk.g.items).length, Object.keys(bk.g.people).length], ['host', 'Northside', { name: 'Sam' }, '$', 5, 2]);
  assert.ok(C.isGid(bk.id));
  const g = await viewOf(bk);
  assert.deepStrictEqual(g, bk.g);
  const same = await bk.host('GET', `/api/b/${bk.id}?since=${g.t}`);
  assert.deepStrictEqual(same.data, { same: true, t: g.t });
  assert.strictEqual(same.headers.get('cache-control'), 'no-store'); assert.strictEqual(same.headers.get('x-robots-tag'), 'noindex, nofollow');
  const empty = await start({ items: undefined });
  assert.deepStrictEqual([Object.keys(empty.g.items).length, empty.g.log.length], [0, 0]);
});

test('a whole handback over HTTP: the keeper starts it, the person opens their own link and says how each thing is coming, the keeper checks each in - and both end with the same receipt', async () => {
  const bk = await start();
  let g = bk.g;
  const dana = holder(bk, g, 'Dana R.');
  let mineView = (await dana.get()).data.g;
  assert.deepStrictEqual([mineView.role, mineView.you.name, Object.values(mineView.items).map((i) => i.label).sort()], ['holder', 'Dana R.', ['MacBook Pro 14', 'Office badge', 'iPhone 15']]);
  assert.deepStrictEqual(Object.keys(dana.c.cookies), [], 'a person’s link sets no cookie');
  const lt = iidOf(g, 'LT-1'), ph = iidOf(g, 'PH-1'), badge = iidOf(g, 'B-1');
  assert.strictEqual((await dana.act({ t: 'ack', iid: lt })).status, 200);
  assert.strictEqual((await dana.act({ t: 'way', iid: lt, w: 'bring' })).status, 409, 'nothing is due back yet');
  // Notice is given.
  const today = new Date().toISOString().slice(0, 10);
  let r = await actOn(bk, { t: 'leave', pid: dana.pid, last: C.addDays(today, 3) });
  assert.strictEqual(r.status, 200, r.text);
  mineView = (await dana.get()).data.g;
  assert.strictEqual(mineView.people[dana.pid].leave.last, C.addDays(today, 3));
  assert.strictEqual((await dana.act({ t: 'way', iid: lt, w: 'post', ref: 'ZZ 123 456 789 0' })).status, 200);
  assert.strictEqual((await dana.act({ t: 'way', iid: badge, w: 'lost', n: 'Sorry!' })).status, 200);
  g = await viewOf(bk);
  assert.deepStrictEqual([g.items[lt].way.w, g.items[lt].way.ref, g.items[badge].way.n, g.items[lt].ack > 0], ['post', 'ZZ 123 456 789 0', 'Sorry!', true]);
  assert.match(C.nudge(g, dana.pid, today, 'LINK').text, /before your last day/);
  // The keeper's since= sees the person's change.
  assert.ok(!(await bk.host('GET', `/api/b/${bk.id}?since=${bk.g.t}`)).data.same);
  // Things arrive.
  r = await actOn(bk, { t: 'checkin', iid: ph, cond: 'worn', n: 'Scratched' });
  assert.strictEqual(r.status, 200);
  r = await actOn(bk, { t: 'checkin', iid: ph, cond: 'good' });
  assert.deepStrictEqual([r.status, r.data.code], [409, 'already']);
  r = await actOn(bk, { t: 'writeoff', iid: badge, why: 'lost' });
  r = await actOn(bk, { t: 'checkin', iid: lt, cond: 'good' });
  g = r.data.g;
  const ks = C.state(g, today).byPid[dana.pid].leave;
  assert.deepStrictEqual([ks.status, ks.lines.length], ['done', 3]);
  mineView = (await dana.get()).data.g;
  const hs = C.state(mineView, today).people[0].leave;
  assert.strictEqual(hs.ref, ks.ref);
  assert.strictEqual(C.receiptText(mineView, dana.pid, 0), C.receiptText(g, dana.pid, 0));
  assert.deepStrictEqual(Object.keys(mineView.items), [], 'nothing is left on their list');
  assert.ok(!JSON.stringify(mineView).includes('Scratched'), 'the keeper’s note on a check-in stays with the keeper');
  assert.deepStrictEqual(g.log.slice(-1).map(C.logLine), ['Dana R. has handed everything back']);
  // And the keeper can take the last one back.
  r = await actOn(bk, { t: 'undoline', pid: dana.pid });
  assert.strictEqual(Object.keys((await dana.get()).data.g.items).length, 1);
});

test('a person’s link opens their own list and nothing else: a wrong key, someone else’s key, no key and the keeper’s cookie all get the same 404; nothing about anyone else is ever sent - reading, acting, on a refusal or after the end', async () => {
  const bk = await start();
  const g = bk.g, dana = holder(bk, g, 'Dana R.'), leo = holder(bk, g, 'Leo K.');
  dana.c.log = [];
  const url = `/api/h/${bk.id}/${dana.pid}`;
  for (const h of [{}, { 'X-Handback-Link': 'A'.repeat(22) }, { 'X-Handback-Link': leo.k }, { 'X-Handback-Link': `${dana.k}x` }, { 'X-Handback-Link': '' }]) {
    const r = await client()('GET', url, undefined, h);
    assert.deepStrictEqual([r.status, r.data], [404, { error: GONE, code: 'gone' }], JSON.stringify(h));
    const w = await client()('POST', `${url}/act`, { action: { t: 'ack', iid: iidOf(g, 'LT-1') } }, h);
    assert.deepStrictEqual([w.status, w.data.error], [404, GONE]);
  }
  // The key in the address is not a key, and the keeper's cookie is not a link.
  assert.strictEqual((await client()('GET', `${url}?k=${dana.k}`)).status, 404);
  assert.strictEqual((await bk.host('GET', url)).status, 404);
  assert.strictEqual((await client()('GET', `/api/h/${bk.id}/p99999999`, undefined, { 'X-Handback-Link': dana.k })).status, 404);
  // A person's link opens no keeper route.
  for (const [m, p, b] of [['GET', `/api/b/${bk.id}`], ['POST', `/api/b/${bk.id}/act`, { action: { t: 'checkin', iid: iidOf(g, 'LT-1'), cond: 'good' } }], ['DELETE', `/api/b/${bk.id}`]]) {
    const r = await dana.c(m, p, b, { 'X-Handback-Link': dana.k });
    assert.deepStrictEqual([r.status, r.data.error], [404, GONE], p);
  }
  // Their own door, on someone else's thing.
  for (const iid of [iidOf(g, 'LT-2'), iidOf(g, 'HS-1'), 'i99999999']) {
    const r = await dana.act({ t: 'ack', iid });
    assert.deepStrictEqual([r.status, r.data.error], [404, 'That is not on your list.']);
  }
  assert.strictEqual((await dana.act({ t: 'checkin', iid: iidOf(g, 'LT-1'), cond: 'good' })).status, 400);
  assert.strictEqual((await dana.act({ t: 'flag', iid: iidOf(g, 'LT-1'), n: 'Gave it back in March' })).status, 200);
  await actOn(bk, { t: 'leave', pid: dana.pid, last: new Date().toISOString().slice(0, 10) });
  await dana.act({ t: 'way', iid: iidOf(g, 'LT-1'), w: 'bring' });
  for (const tag of ['LT-1', 'PH-1', 'B-1']) await actOn(bk, { t: 'checkin', iid: iidOf(g, tag), cond: 'good', n: 'Private note' });
  await dana.get();
  const all = dana.c.log.join('\n');
  assert.ok(dana.c.log.length >= 8);
  for (const never of ['Leo', 'ThinkPad', 'Jabra', 'LT-2', 'HS-1', '1800', '"value"', leo.k, dana.k, 'keyHash', '"log"', 'Private note', bk.host.cookies.handback_k]) assert.ok(!all.includes(never), `a person was sent ${never}`);
  // Leo's link still shows Leo's laptop, and only that.
  const lv = (await leo.get()).data.g;
  assert.deepStrictEqual(Object.values(lv.items).map((i) => i.label), ['ThinkPad X1']);
  assert.ok(!JSON.stringify(lv).includes('Dana'));
});

test('a replaced link stops working at once, and the new one opens the same list; removing a person closes theirs', async () => {
  const bk = await start();
  const dana = holder(bk, bk.g, 'Dana R.');
  assert.strictEqual((await dana.get()).status, 200);
  const g2 = (await actOn(bk, { t: 'relink', pid: dana.pid })).data.g;
  assert.notStrictEqual(g2.people[dana.pid].k, dana.k);
  assert.deepStrictEqual([(await dana.get()).status, (await dana.act({ t: 'ack', iid: iidOf(g2, 'LT-1') })).status], [404, 404]);
  const again = holder(bk, g2, 'Dana R.');
  assert.strictEqual(Object.keys((await again.get()).data.g.items).length, 3);
  // Ana is added, opens her (empty) list, is removed.
  const g3 = (await actOn(bk, { t: 'addpeople', names: ['Ana'] })).data.g;
  const ana = holder(bk, g3, 'Ana');
  assert.deepStrictEqual(Object.keys((await ana.get()).data.g.items), []);
  await actOn(bk, { t: 'delperson', pid: ana.pid });
  assert.strictEqual((await ana.get()).status, 404);
});

test('many taps at once: twenty check-ins of one laptop in the same instant leave one line on the handback and one event; twenty people confirming at once all land', async () => {
  const bk = await start({ items: KIT.concat(Array.from({ length: 20 }, (_x, i) => ({ label: `Badge ${i}`, tag: `BX-${i}`, who: `Person ${String.fromCharCode(65 + i)}` }))) });
  const g = bk.g, dana = pidOf(g, 'Dana R.'), lt = iidOf(g, 'LT-1');
  await actOn(bk, { t: 'leave', pid: dana, last: new Date().toISOString().slice(0, 10) });
  const rs = await Promise.all(Array.from({ length: 20 }, () => actOn(bk, { t: 'checkin', iid: lt, cond: 'good' })));
  assert.deepStrictEqual([rs.filter((r) => r.status === 200).length, rs.filter((r) => r.status === 409).length], [1, 19]);
  let now = await viewOf(bk);
  assert.strictEqual(now.people[dana].leave.lines.length, 1);
  assert.strictEqual(now.log.filter((e) => e.t === 'in').length, 1);
  // Twenty different people, each through their own link, in the same instant.
  const folk = Array.from({ length: 20 }, (_x, i) => holder(bk, g, `Person ${String.fromCharCode(65 + i)}`));
  const acks = await Promise.all(folk.map((h, i) => h.act({ t: 'ack', iid: iidOf(g, `BX-${i}`) })));
  assert.ok(acks.every((r) => r.status === 200));
  now = await viewOf(bk);
  assert.strictEqual(Object.values(now.items).filter((it) => it.ack).length, 20);
  assert.strictEqual(now.log.filter((e) => e.t === 'ack').length, 20, 'no event was lost to another');
  // Without the queue the same race loses writes - the transaction is what holds it.
  const racer = await start();
  await Promise.all(Array.from({ length: 5 }, (_x, i) => store._unsafeUpdate('books', racer.id, (cur) => ({ ...cur, n: (cur.n || 0) + 1, [`f${i}`]: 1 }))));
  assert.strictEqual((await store.get('books', racer.id)).n, 1);
});

test('only the keeper runs it: a stranger - with no cookie, another register’s cookie or a made-up one - gets the same 404 for reading, changing and deleting; and the page cannot send a log, a key or a holder', async () => {
  const bk = await start(), other = await start({ title: 'Elsewhere' });
  const lt = iidOf(bk.g, 'LT-1');
  for (const c of [client(), other.host, (() => { const x = client(); x.cookies.handback_k = 'B'.repeat(22); return x; })()]) {
    for (const [m, p, b] of [['GET', `/api/b/${bk.id}`], ['POST', `/api/b/${bk.id}/act`, { action: { t: 'delitem', iid: lt } }], ['DELETE', `/api/b/${bk.id}`], ['POST', `/api/b/${bk.id}/keep`, {}]]) {
      const r = await c(m, p, b);
      assert.ok(r.status === 404 || (p.endsWith('/keep') && r.status === 401), `${m} ${p} ${r.status}`);
      if (r.status === 404) assert.deepStrictEqual(r.data, { error: GONE, code: 'gone' });
    }
  }
  // An action carries its own fields and nothing else.
  const r = await actOn(bk, { t: 'edititem', iid: lt, label: 'MacBook', pid: '', ack: 1, off: { why: 'lost' }, k: 'x', log: [], host: { name: 'Eve' } });
  assert.strictEqual(r.status, 200);
  const doc = await store.get('books', bk.id);
  assert.deepStrictEqual(Object.keys(doc.items[lt]).sort(), ['kind', 'label', 'pid', 'since', 'tag', 'ts', 'value']);
  assert.deepStrictEqual([doc.items[lt].pid, doc.host.name, doc.log.length], [pidOf(bk.g, 'Dana R.'), 'Sam', 1]);
  const made = await client()('POST', '/api/books', NEW({ items: undefined, log: [{ t: 'done', p: 'Eve' }], people: { p00000001: { name: 'Eve', k: 'A'.repeat(22) } }, host: { name: 'Eve', keyHash: 'x' }, v: 99 }));
  assert.deepStrictEqual([made.data.g.log, made.data.g.people, made.data.g.host, made.data.g.t], [[], {}, { name: 'Sam' }, '1']);
});

test('the same 404, word for word, for an id that never was, a malformed one, one that is not yours and one that expired - and the read that finds an expired one deletes it; the keeper deletes one at once and every link dies with it', async () => {
  const bk = await start(), c = client();
  for (const id of ['AAAAbbbbCCCCdddd', 'short', '__proto__', 'a'.repeat(200), bk.id]) {
    const r = await c('GET', `/api/b/${encodeURIComponent(id)}`);
    assert.deepStrictEqual([r.status, r.data], [404, { error: GONE, code: 'gone' }], id);
  }
  const old = await start();
  const dana = holder(old, old.g, 'Dana R.');
  const doc = await store.get('books', old.id);
  const { id: _id, ...body } = doc;
  await store.set('books', old.id, { ...body, updatedAt: new Date(Date.now() - 401 * DAY).toISOString() });
  const gone = await dana.get();
  assert.deepStrictEqual([gone.status, gone.data.error], [404, GONE]);
  assert.strictEqual(await store.get('books', old.id), null, 'the read that found it deleted it');
  assert.strictEqual((await old.host('GET', `/api/b/${old.id}`)).status, 404);
  // 399 days is still there.
  const fresh = await start();
  const d2 = await store.get('books', fresh.id);
  const { id: _i2, ...b2 } = d2;
  await store.set('books', fresh.id, { ...b2, updatedAt: new Date(Date.now() - 399 * DAY).toISOString() });
  assert.strictEqual((await fresh.host('GET', `/api/b/${fresh.id}`)).status, 200);
  const leo = holder(bk, bk.g, 'Leo K.');
  assert.deepStrictEqual((await bk.host('DELETE', `/api/b/${bk.id}`)).data, { ok: true });
  assert.deepStrictEqual([(await bk.host('GET', `/api/b/${bk.id}`)).status, (await leo.get()).status], [404, 404]);
});

test('the limiters: thirty distinct wrong ids or links and an address waits, even with the right one (the same dead id over and over is not guessing); ten new registers an address an hour', async () => {
  const bk = await start();
  const dana = holder(bk, bk.g, 'Dana R.');
  const ip = '198.51.100.7', c = client(ip);
  for (let i = 0; i < 40; i++) assert.strictEqual((await c('GET', '/api/b/AAAAbbbbCCCCdddd')).status, 404, 'the same dead id is not guessing');
  for (let i = 0; i < LIMITS.missesPerIp - 1; i++) {
    const r = await c('GET', `/api/h/${bk.id}/${dana.pid}`, undefined, { 'X-Handback-Link': `${String(i).padStart(4, '0')}${'A'.repeat(18)}` });
    assert.strictEqual(r.status, 404, String(i));
  }
  const blocked = await c('GET', `/api/h/${bk.id}/${dana.pid}`, undefined, { 'X-Handback-Link': dana.k });
  assert.deepStrictEqual([blocked.status, blocked.data.error], [429, 'Too many wrong links from here. Try again in a few minutes.']);
  assert.strictEqual((await dana.get()).status, 200, 'another address is not held up');
  const maker = client('198.51.100.8');
  for (let i = 0; i < LIMITS.booksPerIp; i++) assert.strictEqual((await maker('POST', '/api/books', NEW({ items: undefined }))).status, 200);
  const eleventh = await maker('POST', '/api/books', NEW({ items: undefined }));
  assert.deepStrictEqual([eleventh.status, eleventh.data.error], [429, 'That’s 10 registers from here this hour. Try again later.']);
});

test('hostile input: a huge body is a 413, broken JSON a 400, markup never comes back, and names that look like object keys are just names', async () => {
  const bk = await start();
  const big = await bk.host('POST', `/api/b/${bk.id}/act`, { action: { t: 'addpeople', names: ['x'.repeat(40000)] } });
  assert.deepStrictEqual([big.status, big.data.error], [413, 'That is too much to send at once.']);
  const broken = await bk.host('POST', `/api/b/${bk.id}/act`, '{"action": ');
  assert.deepStrictEqual([broken.status, broken.data.error], [400, 'That request could not be read.']);
  for (const action of [null, 'checkin', 7, [], { t: '__proto__' }, { t: 'constructor' }, { t: 'checkin', iid: '__proto__', cond: 'good' }, { t: 'give', iid: iidOf(bk.g, 'HS-1'), pid: 'constructor' }, { t: 'additems', items: 'lots' }, { t: 'addpeople', names: { length: 3 } }]) {
    const r = await actOn(bk, action);
    assert.ok(r.status === 400 || r.status === 404, `${JSON.stringify(action)} -> ${r.status}`);
  }
  let r = await actOn(bk, { t: 'addpeople', names: ['<img src=x onerror=alert(1)>Eve', 'constructor', 'hasOwnProperty'] });
  assert.strictEqual(r.status, 400, 'markup is refused, and the whole batch with it');
  r = await actOn(bk, { t: 'addpeople', names: ['constructor', 'hasOwnProperty', `Zo${RLO}e${ZW}`] });
  assert.strictEqual(r.status, 200, r.text);
  assert.deepStrictEqual(Object.values(r.data.g.people).map((p) => p.name).sort(), ['Dana R.', 'Leo K.', 'Zoe', 'constructor', 'hasOwnProperty']);
  r = await actOn(bk, { t: 'additems', items: [{ label: 'Dock <script>alert(1)</script>' }] });
  assert.strictEqual(r.status, 400);
  assert.ok(!JSON.stringify(await viewOf(bk)).includes('<'));
  assert.deepStrictEqual({}.polluted, undefined);
});

test('signed in (free): the keeper keeps a register on their account and opens it as the keeper on another phone; nothing is filed under the account id or the email', async () => {
  const bk = await start();
  await register('sam', bk.host);
  assert.deepStrictEqual((await bk.host('GET', '/api/me')).data, { signedIn: true, email: mail('sam'), keep: true });
  assert.deepStrictEqual((await bk.host('POST', `/api/b/${bk.id}/keep`, {})).data, { ok: true });
  // Another phone: no cookie for the register, the same account.
  const phone2 = client();
  assert.strictEqual((await phone2('POST', '/api/auth/login', { email: mail('sam'), password: 'a long enough password' })).status, 200);
  assert.deepStrictEqual((await phone2('GET', '/api/mine')).data.list.map((x) => [x.id, x.title]), [[bk.id, 'Northside']]);
  const g = (await phone2('GET', `/api/b/${bk.id}`)).data.g;
  assert.strictEqual(g.role, 'host');
  assert.strictEqual((await phone2('POST', `/api/b/${bk.id}/act`, { action: { t: 'checkin', iid: iidOf(g, 'LT-1'), cond: 'good' } })).status, 200);
  // Someone else's account is a stranger.
  const eve = await register('eve');
  assert.strictEqual((await eve('GET', `/api/b/${bk.id}`)).status, 404);
  assert.strictEqual((await eve('POST', `/api/b/${bk.id}/keep`, {})).status, 404);
  assert.deepStrictEqual((await eve('GET', '/api/mine')).data.list, []);
  const dump = store._dump();
  assert.ok(!dump.includes(mail('sam')) && !dump.includes('sam%40') && !dump.includes(Buffer.from(mail('sam')).toString('base64url')), 'the email (or the id made from it) is in the app’s own store');
  // Taking it off the account, and deleting it.
  assert.deepStrictEqual((await phone2('DELETE', `/api/mine/${bk.id}`)).data, { ok: true });
  assert.deepStrictEqual((await phone2('GET', '/api/mine')).data.list, []);
  assert.strictEqual((await phone2('DELETE', '/api/mine/nope')).status, 400);
  await bk.host('POST', `/api/b/${bk.id}/keep`, {});
  await bk.host('DELETE', `/api/b/${bk.id}`);
  assert.deepStrictEqual((await bk.host('GET', '/api/mine')).data.list, []);
});

test('what the store holds: registers and the accounts’ lists - and in them no browser key, no account id, no email address; the accounts live in the shared identity store', async () => {
  const bk = await start();
  await register('keeper2', bk.host);
  await bk.host('POST', `/api/b/${bk.id}/keep`, {});
  const g = await viewOf(bk), dana = holder(bk, g, 'Dana R.');
  await dana.act({ t: 'flag', iid: iidOf(g, 'LT-1'), n: 'Never had it' });
  const all = JSON.parse(store._dump());
  assert.deepStrictEqual(all.map((c) => c[0]).sort(), ['books', 'mine']);
  const dump = store._dump();
  assert.ok(!dump.includes(bk.host.cookies.handback_k), 'a browser key is stored');
  assert.ok(!dump.includes(AT) && !dump.includes('example.com'));
  const doc = await store.get('books', bk.id);
  assert.deepStrictEqual(Object.keys(doc).sort(), ['createdAt', 'cur', 'host', 'id', 'items', 'log', 'note', 'people', 'title', 'updatedAt', 'v']);
  assert.deepStrictEqual(Object.keys(doc.host).sort(), ['keyHash', 'name', 'owner']);
  assert.strictEqual(doc.host.keyHash, G.tagOf(bk.host.cookies.handback_k, bk.id));
  assert.notStrictEqual(G.tagOf(bk.host.cookies.handback_k, 'AAAAbbbbCCCCdddd'), doc.host.keyHash, 'a different hash in every register');
  assert.deepStrictEqual(Object.values(doc.people).map((p) => Object.keys(p).sort()), [['k', 'name', 'ts'], ['k', 'name', 'ts']]);
  const mineDocs = all.find((c) => c[0] === 'mine')[1].map((x) => x[1]);
  assert.deepStrictEqual(Object.keys(mineDocs.find((x) => x.s && x.s[bk.id])).sort(), ['owner', 's', 'updatedAt']);
  assert.ok(identityStore);
});

/* ---------------- run ---------------- */

(async () => {
  const hostApp = express();
  hostApp.set('trust proxy', 1);
  hostApp.use('/handback', app);
  const server = http.createServer(hostApp).listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/handback`;
  let failed = 0;
  for (const t of tests) {
    try { await t.fn(); console.log(`  ok  ${t.name}`); } catch (err) { failed++; console.log(`  FAIL ${t.name}\n       ${err.stack.split('\n').slice(0, 8).join('\n       ')}`); }
  }
  server.close();
  console.log(`\n${tests.length - failed}/${tests.length} passed`);
  process.exit(failed ? 1 : 0);
})();
