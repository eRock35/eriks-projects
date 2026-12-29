// The rules first (text, codes and money, a pasted list, when an item is
// done, who may count, the sections, the organizer's door, what each phone
// is shown, the report, the CSV, the example, the storage module), then the
// look, the page's promises and the copy, then end to end against the
// memory store:
//   AISLE_MEMORY=1 node test/run.js   (or `npm test`)
//
// The HTTP half drives the real Express app mounted under /aisle, the way
// the lab mounts it, so the key cookie's path, the parser and the limiters
// run as deployed. Every name here is made up; phone numbers are built from
// pieces so no file carries one.

const assert = require('assert');
const fs = require('fs');
const http = require('http');
const path = require('path');
const { spawnSync } = require('child_process');
const express = require('express');

if (process.env.AISLE_MEMORY !== '1') {
  console.error('run with AISLE_MEMORY=1');
  process.exit(1);
}

const { app, store, identityStore, LIMITS } = require('../server');
const C = require('../public/aisle-core');
const D = require('../public/demo');
const S = require('../public/aisle-store');
const G = require('../lib/counts');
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

/* A count built by hand for the rules. */
const NOW = Date.parse('2026-11-30T15:00:00Z');
const HOST = { role: 'host', tag: 'hosthash', name: 'Ana' };
const TAG = (n) => `tag${String(n).padStart(3, '0')}${'x'.repeat(26)}`;
const MEM = (n, name) => ({ role: 'member', tag: TAG(n), name: name || 'Priya' });
const SAM = MEM(1, 'Sam'), PRI = MEM(2, 'Priya'), LEO = MEM(3, 'Leo');
const seq = (seed) => { let x = seed || 12345; return (n) => { x = (x * 1103515245 + 12345) % 2147483648; return Math.floor(x / 65536) % n; }; };
const LIST = '# Front\nA-1, Candle, 24, 6.50\nMug, 30, 5.25\nCards, 220\n# Back\nWrap roll, 45, 1.10\nRibbon';
function shop(over, text, rand) {
  let doc = { id: 'AAAAbbbbCCCCdddd', code: 'MAPLE2', title: 'Year-end', blind: true, v: 1, closed: 0, host: { name: 'Ana', keyHash: 'hosthash' }, members: {}, secs: {}, items: {}, cn: {}, updatedAt: new Date(NOW).toISOString(), ...(over || {}) };
  doc = C.patch(doc, C.act(doc, { t: 'additems', text: text === undefined ? LIST : text }, { now: NOW, rand: rand || seq() }));
  doc.members[SAM.tag] = { name: 'Sam', ts: NOW }; doc.members[PRI.tag] = { name: 'Priya', ts: NOW + 1 }; doc.members[LEO.tag] = { name: 'Leo', ts: NOW + 2 };
  return doc;
}
const idOf = (doc, name) => C.itemIds(doc).find((id) => doc.items[id].n === name);
const sidOf = (doc, name) => C.secIds(doc).find((id) => doc.secs[id].name === name);
let clock = 0;
const put = (doc, name, q, who, extra) => C.patch(doc, C.count(doc, { i: idOf(doc, name), q, ...(extra || {}) }, who || SAM, { now: NOW + 1000 + (clock++) }));
const st = (doc, name) => { const id = idOf(doc, name); return C.state(doc.items[id], doc.cn[id]); };

/* ================================================================== *
 * The rules
 * ================================================================== */

test('text: cleaned to one line and a length; a first name is letters only; an email address, a link and markup are refused with a reason; a long number is refused except in an item’s own name and code', () => {
  assert.strictEqual(C.line('  a \n b\t c  ', 20), 'a b c');
  assert.strictEqual(C.line(`a${ZW}b${RLO}c`, 20), 'abc');
  assert.strictEqual(C.line('<b>hi</b> there', 20), 'hi there');
  assert.strictEqual(Array.from(C.line('x'.repeat(500), 60)).length, 60);
  assert.strictEqual(C.cleanName('  maya  '), 'maya');
  assert.strictEqual(C.cleanName('Maya 2 <script>'), 'Maya');
  assert.strictEqual(C.cleanName('12345'), '');
  assert.strictEqual(C.cleanName('x'.repeat(50)).length, C.LIMITS.name);
  for (const bad of [`sam${AT}example.com`, `sam${FW_AT}example.com`, 'see https://example.com', 'www.example.com', '<b>x</b>']) {
    assert.ok(C.refuse(bad), bad); assert.ok(C.refuse(bad, true), bad);
    throwsWith(() => C.field(bad, 60, 'The name'), 400, /^The name: /);
  }
  assert.ok(C.refuse(PHONE)); assert.ok(C.refuse(`call ${PHONE.replace(/ /g, '-')}`));
  assert.strictEqual(C.refuse('AA batteries 0123456789012', true), '', 'a barcode in an item name is stock, not a phone number');
  assert.strictEqual(C.cleanSku(' 0123456789012 '), '0123456789012');
  assert.strictEqual(C.cleanSku('A-10/2.b_#'), 'A-10/2.b_#');
  throwsWith(() => C.cleanSku('a b$'), 400);
  assert.strictEqual(C.cleanSku('x'.repeat(60)).length, C.LIMITS.sku);
  assert.strictEqual(C.esc('<a href="x">&\'</a>'), '&lt;a href=&quot;x&quot;&gt;&amp;&#39;&lt;/a&gt;');
  assert.strictEqual(C.plural(1, 'item'), '1 item'); assert.strictEqual(C.plural(2, 'item'), '2 items');
});

test('codes, ids and money: six characters open a count, no 0, O, 1 or I; "$1,234.50" is 123450 cents and back; nonsense is not money', () => {
  assert.ok(!/[01OI]/.test(C.CODE_ALPHABET)); assert.strictEqual(C.CODE_ALPHABET.length, 32);
  assert.strictEqual(C.normalizeCode(' map-le2 '), 'MAPLE2'); assert.ok(C.isCode('MAPLE2')); assert.ok(!C.isCode('MAPLE0')); assert.ok(!C.isCode('MAPLE'));
  assert.strictEqual(C.formatCode('maple2'), 'MAP-LE2');
  assert.ok(C.isGid('AAAAbbbbCCCCdddd')); assert.ok(!C.isGid('short')); assert.ok(!C.isGid('AAAAbbbbCCCC/ddd'));
  assert.ok(C.isId('iabc2345')); assert.ok(!C.isId('__proto__')); assert.ok(!C.isId('constructor.x')); assert.ok(!C.isId('Iabc2345'));
  const id = C.newId(seq(), 8, 'i'); assert.ok(C.isId(id) && id.length === 9);
  assert.deepStrictEqual(['$4.50', '4.5', '1,200', '$1,234.50', '0', '12.345', 7].map(C.toCents), [450, 450, 120000, 123450, 0, 1235, 700]);
  assert.deepStrictEqual(['', 'abc', '-3', '1e5', '4.5.6', '$', '99999999', NaN].map(C.toCents), [null, null, null, null, null, null, null, null]);
  assert.deepStrictEqual([0, 5, 450, 123450, -1300, 100000000].map(C.money), ['$0.00', '$0.05', '$4.50', '$1,234.50', '-$13.00', '$1,000,000.00']);
  assert.deepStrictEqual([C.signed(3), C.signed(-2), C.signed(0)], ['+3', '-2', '0']);
  assert.deepStrictEqual([C.intIn('12', 0, 99, null), C.intIn(' 7 ', 0, 99, null), C.intIn('1.5', 0, 99, null), C.intIn(100, 0, 99, null), C.intIn(-1, 0, 99, null), C.intIn('1e2', 0, 999, null)], [12, 7, null, null, null, null]);
});

test('a pasted stock list: tabs, semicolons or commas; both numbers optional; a code may come first; a header row is skipped; # and "Name:" start a section; a line it cannot read is left out with its line number and a reason', () => {
  const p = C.parseList('Item\tOn hand\tCost\n# Front shelves\nA-1\tSoy candle, cedar\t24\t$6.50\nMug;30;5.25\nCards, 220\nTea towel, $4.00\n"Wrap, wide", 45, 1.10\n\nBack room:\nPlain item\nSafe, 1, $1,200.00\nHalf, 2.5, 3\n, 5\n[Window]\n0123456789012, Batteries AA, 10, 2');
  assert.deepStrictEqual(p.rows.map((r) => [r.sec, r.k, r.n, r.b, r.c]), [
    ['Front shelves', 'A-1', 'Soy candle, cedar', 24, 650],
    ['Front shelves', '', 'Mug', 30, 525],
    ['Front shelves', '', 'Cards', 220, undefined],
    ['Front shelves', '', 'Tea towel', undefined, 400],
    ['Front shelves', '', 'Wrap, wide', 45, 110],
    ['Back room', '', 'Plain item', undefined, undefined],
    ['Back room', '', 'Safe', 1, 120000],
    ['Window', '0123456789012', 'Batteries AA', 10, 200],
  ]);
  assert.deepStrictEqual(p.skipped.map((x) => [x.line, x.why]), [[12, 'the number on the books must be a whole number up to 99,999'], [13, 'no item name']]);
  assert.deepStrictEqual(C.parseList('').rows, []); assert.deepStrictEqual(C.parseList(null).rows, []);
  // A first line that is an item is not mistaken for a header.
  assert.strictEqual(C.parseList('Stock pot, 3, 20').rows.length, 1);
  assert.strictEqual(C.parseList('name, qty\nx, 1').rows.length, 1);
  // Only so much is read.
  assert.ok(C.parseList('x\n'.repeat(60000)).rows.length <= C.LIMITS.paste / 2);
  // Rows go into a count: sections are made in order, a list with no section gets "Shop floor".
  const doc = shop();
  assert.deepStrictEqual(C.secIds(doc).map((s) => doc.secs[s].name), ['Front', 'Back']);
  assert.deepStrictEqual(C.itemIds(doc).map((i) => [doc.items[i].n, doc.secs[doc.items[i].s].name, doc.items[i].k, doc.items[i].b, doc.items[i].c]), [['Candle', 'Front', 'A-1', 24, 650], ['Mug', 'Front', undefined, 30, 525], ['Cards', 'Front', undefined, 220, undefined], ['Wrap roll', 'Back', undefined, 45, 110], ['Ribbon', 'Back', undefined, undefined, undefined]]);
  const flat = shop(null, 'One, 1\nTwo, 2');
  assert.deepStrictEqual(C.secIds(flat).map((s) => flat.secs[s].name), ['Shop floor']);
});

test('adding to the list: a section is matched by name whatever its case; an item already there, a bad line, an email address, too many items or sections refuse the lot, naming the line; nothing is half-added', () => {
  const doc = shop();
  const add = (text) => C.act(doc, { t: 'additems', text }, { now: NOW + 5, rand: seq() });
  const more = C.patch(doc, add('# FRONT\nNew thing, 2\n# Loft\nBox'));
  assert.deepStrictEqual(C.secIds(more).map((s) => more.secs[s].name), ['Front', 'Back', 'Loft']);
  assert.strictEqual(more.secs[more.items[idOf(more, 'New thing')].s].name, 'Front');
  throwsWith(() => add('# Front\nOk item\nmug, 3'), 409, /^Line 3: “mug” is already in Front\.$/);
  throwsWith(() => add(`Fine\nwrite to sam${AT}example.com, 2`), 400, /^Line 2: No email addresses/);
  throwsWith(() => add(`# ring ${PHONE}\nx`), 400, /^Line 2: No phone numbers/);
  throwsWith(() => add(''), 400, /nothing to add/);
  throwsWith(() => add(Array.from({ length: C.LIMITS.items }, (_x, i) => `Item ${i}`).join('\n')), 409, /a count holds 300/);
  throwsWith(() => add(Array.from({ length: C.LIMITS.sections }, (_x, i) => `# S${i}\nItem ${i}`).join('\n')), 409, /holds 24 sections/);
  // The same name with a different code is a different item.
  assert.ok(add('# Front\nB-2, Candle, 3'));
  // Rows may be handed in already read - and are checked the same.
  throwsWith(() => C.act(doc, { t: 'additems', rows: [{ n: 'X', b: 1.5 }] }, { now: NOW, rand: seq() }), 400, /whole number/);
  throwsWith(() => C.act(doc, { t: 'additems', rows: [{ n: '<b>' }] }, { now: NOW, rand: seq() }), 400);
  assert.strictEqual(Object.keys(doc.items).length, 5, 'the document handed in is never touched');
});

test('a count’s details: a name is needed; blind unless said otherwise; refused with a reason', () => {
  assert.deepStrictEqual(C.cleanCount({ title: ' Year-end  count ' }), { title: 'Year-end count', blind: true });
  assert.deepStrictEqual(C.cleanCount({ title: 'x', blind: false }), { title: 'x', blind: false });
  throwsWith(() => C.cleanCount({ title: ' ' }), 400, /Give the count a name/);
  throwsWith(() => C.cleanCount({ title: `a${AT}b.co` }), 400, /^The name: /);
  throwsWith(() => C.cleanCount(null), 400);
});

test('when an item is done: it matches the books, or two counts agree; one count that differs needs a second; two that disagree are split; with no number on the books one count is enough; the organizer’s word settles it', () => {
  const it = { n: 'x', b: 10 }, nb = { n: 'x' }, a = (q) => ({ q, by: 'S', tg: 't1' });
  const cases = [
    [it, {}, 'todo', false, null], [it, { a: a(10) }, 'match', true, 10], [it, { a: a(8) }, 'recount', false, 8],
    [it, { a: a(8), b: a(8) }, 'diff', true, 8], [it, { a: a(8), b: a(10) }, 'match', true, 10], [it, { a: a(8), b: a(9) }, 'split', false, 9],
    [it, { a: a(8), b: a(9), ok: { q: 9 } }, 'set', true, 9], [it, { ok: { q: 0 } }, 'set', true, 0],
    [nb, { a: a(4) }, 'counted', true, 4], [nb, { a: a(4), b: a(4) }, 'counted', true, 4], [nb, { a: a(4), b: a(5) }, 'split', false, 5],
    [{ n: 'x', f: 'Sam' }, { a: a(2) }, 'found', true, 2], [{ n: 'x', f: 'Sam', b: 0 }, { a: a(2) }, 'recount', false, 2],
    [{ n: 'x', b: 0 }, { a: a(0) }, 'match', true, 0],
    // Junk in a stored count is as good as no count.
    [it, { a: { q: -1 } }, 'todo', false, null], [it, { a: { q: 1.5 } }, 'todo', false, null], [it, { a: 'x' }, 'todo', false, null], [it, null, 'todo', false, null],
  ];
  for (const [item, c, want, final, q] of cases) assert.deepStrictEqual(C.state(item, c), { st: want, final, q }, JSON.stringify(c));
  assert.deepStrictEqual(['todo', 'match', 'recount', 'diff', 'split', 'counted', 'found', 'set'].map(C.coarse), ['todo', 'done', 'again', 'done', 'again', 'done', 'done', 'done']);
  for (const k of ['todo', 'match', 'recount', 'diff', 'split', 'counted', 'found', 'set']) assert.ok(C.STATUS[k]);
});

test('counting: the first count; your own slip replaced; a second count by someone else - or by you, said so; done is done for everyone but the organizer; a split is settled by a count that agrees with either', () => {
  let d = shop();
  d = put(d, 'Candle', 24, SAM); assert.strictEqual(st(d, 'Candle').st, 'match');
  // Sam's thumb slipped: his own first count is his to fix, even though it matched.
  d = put(d, 'Candle', 22, SAM); assert.deepStrictEqual([st(d, 'Candle').st, d.cn[idOf(d, 'Candle')].a.q, d.cn[idOf(d, 'Candle')].b], ['recount', 22, undefined]);
  d = put(d, 'Candle', 24, SAM); assert.strictEqual(st(d, 'Candle').st, 'match');
  // Nobody else second-guesses a count that matches the books.
  throwsWith(() => put(d, 'Candle', 20, PRI), 409, /settled/);
  throwsWith(() => put(d, 'Candle', 20, HOST), 409, /settled/);
  throwsWith(() => put(d, 'Candle', 24, SAM, { again: true }), 409, /settled/);
  // A count that differs: somebody else's is the second count.
  d = put(d, 'Mug', 28, SAM); assert.strictEqual(st(d, 'Mug').st, 'recount');
  d = put(d, 'Mug', 28, PRI); assert.deepStrictEqual(st(d, 'Mug'), { st: 'diff', final: true, q: 28 });
  assert.deepStrictEqual([d.cn[idOf(d, 'Mug')].a.by, d.cn[idOf(d, 'Mug')].b.by], ['Sam', 'Priya']);
  throwsWith(() => put(d, 'Mug', 30, LEO), 409); throwsWith(() => put(d, 'Mug', 30, SAM), 409);
  // The same phone counts again only by saying so.
  d = put(d, 'Wrap roll', 40, SAM); d = put(d, 'Wrap roll', 41, SAM);
  assert.deepStrictEqual([d.cn[idOf(d, 'Wrap roll')].a.q, d.cn[idOf(d, 'Wrap roll')].b], [41, undefined], 'without `again` it replaces');
  d = put(d, 'Wrap roll', 45, SAM, { again: true }); assert.deepStrictEqual(st(d, 'Wrap roll'), { st: 'match', final: true, q: 45 });
  // Two counts disagree: a third that agrees with the first...
  let s = put(put(shop(), 'Mug', 28, SAM), 'Mug', 27, PRI); assert.strictEqual(st(s, 'Mug').st, 'split');
  assert.deepStrictEqual(st(put(s, 'Mug', 28, LEO), 'Mug'), { st: 'diff', final: true, q: 28 });
  // ...or with the second...
  const two = put(s, 'Mug', 27, LEO); assert.deepStrictEqual(st(two, 'Mug'), { st: 'diff', final: true, q: 27 });
  assert.deepStrictEqual([two.cn[idOf(two, 'Mug')].a.by, two.cn[idOf(two, 'Mug')].b.by], ['Priya', 'Leo']);
  // ...or with the books; anything else is still a split, holding the newest.
  assert.strictEqual(st(put(s, 'Mug', 30, LEO), 'Mug').st, 'match');
  s = put(s, 'Mug', 26, LEO); assert.deepStrictEqual(st(s, 'Mug'), { st: 'split', final: false, q: 26 });
  // No number on the books: one count is enough, a second that differs splits it.
  let r = put(shop(), 'Ribbon', 9, SAM); assert.strictEqual(st(r, 'Ribbon').st, 'counted');
  r = put(r, 'Ribbon', 8, PRI); assert.strictEqual(st(r, 'Ribbon').st, 'split');
  r = put(r, 'Ribbon', 8, SAM); assert.deepStrictEqual(st(r, 'Ribbon'), { st: 'counted', final: true, q: 8 });
  // What is refused: not a whole number, too many, an item that is not there, a closed count.
  for (const q of [-1, 1.5, '3.0', 'x', null, undefined, C.LIMITS.qty + 1, '', [], {}]) throwsWith(() => put(shop(), 'Mug', q), 400, /whole number/);
  assert.strictEqual(st(put(shop(), 'Mug', '30'), 'Mug').st, 'match', 'a typed number is a number');
  for (const i of ['nope1234', '__proto__', 'constructor', '', null, 42, 'items']) throwsWith(() => C.count(shop(), { i, q: 1 }, SAM, { now: NOW }), 404);
  throwsWith(() => put(shop({ closed: NOW }), 'Mug', 30), 409, /closed/);
  throwsWith(() => C.count(shop(), null, SAM, { now: NOW }), 404);
});

test('the same count sent twice changes nothing the second time: a phone back from no signal cannot confirm its own number by retrying', () => {
  let d = shop();
  const send = (doc, c, who) => { const chg = C.count(doc, c, who, { now: NOW + 9 }); return chg ? C.patch(doc, chg) : null; };
  const mug = idOf(d, 'Mug');
  d = send(d, { i: mug, q: 28, n: 1001 }, SAM);
  assert.strictEqual(send(d, { i: mug, q: 28, n: 1001 }, SAM), null, 'the first count again');
  d = send(d, { i: mug, q: 27, n: 2002 }, PRI); assert.strictEqual(st(d, 'Mug').st, 'split');
  assert.strictEqual(send(d, { i: mug, q: 27, n: 2002 }, PRI), null, 'a retry of the second count is not a third count');
  // A NEW tap of the same number by the same phone is a new count.
  assert.strictEqual(st(send(d, { i: mug, q: 27, n: 3003 }, PRI), 'Mug').st, 'diff');
  // The stamp is the phone's own: another phone's same stamp is not the same count.
  assert.strictEqual(st(send(d, { i: mug, q: 27, n: 2002 }, LEO), 'Mug').st, 'diff');
  // A stamp that is not a whole number is dropped, never stored.
  const j = send(shop(), { i: mug, q: 1, n: 'x<script>' }, SAM); assert.strictEqual(j.cn[mug].a.n, undefined);
  // A stored count carries its number, a first name, a tag and a time - nothing else.
  assert.deepStrictEqual(Object.keys(d.cn[mug].a).sort(), ['at', 'by', 'n', 'q', 'tg']);
});

test('what anyone does for themselves: take a free section (not somebody else’s), give your own back; add something that was not on the list - once per name, into a real section, not when closed', () => {
  let d = shop();
  const me = (doc, action, who) => C.me(doc, action, who, { now: NOW + 50, rand: seq() });
  const front = sidOf(d, 'Front'), back = sidOf(d, 'Back');
  d = C.patch(d, me(d, { t: 'take', sid: front }, SAM));
  assert.deepStrictEqual([d.secs[front].who, d.secs[front].whoName], [SAM.tag, 'Sam']);
  assert.strictEqual(me(d, { t: 'take', sid: front }, SAM), null);
  throwsWith(() => me(d, { t: 'take', sid: front }, PRI), 409, /^Sam has that section/);
  throwsWith(() => me(d, { t: 'drop', sid: front }, PRI), 403);
  assert.strictEqual(me(d, { t: 'drop', sid: back }, PRI), null, 'nobody had it');
  const freed = C.patch(d, me(d, { t: 'drop', sid: front }, SAM)); assert.strictEqual(freed.secs[front].who, undefined);
  assert.strictEqual(C.patch(d, me(d, { t: 'drop', sid: front }, HOST)).secs[front].who, undefined, 'the organizer can free any');
  for (const sid of ['nope12', '__proto__', '', null]) throwsWith(() => me(d, { t: 'take', sid }, SAM), 404);
  // Found on the shelf.
  const f = C.patch(d, me(d, { t: 'found', sid: back, name: ' Gift box 0123456789012 ', q: 4 }, PRI));
  const fid = idOf(f, 'Gift box 0123456789012');
  assert.deepStrictEqual([f.items[fid].f, f.items[fid].s, f.items[fid].b, f.cn[fid].a.q, f.cn[fid].a.by], ['Priya', back, undefined, 4, 'Priya']);
  assert.strictEqual(st(f, 'Gift box 0123456789012').st, 'found');
  throwsWith(() => me(f, { t: 'found', sid: back, name: 'gift BOX 0123456789012', q: 1 }, SAM), 409, /already on the list in Back/);
  throwsWith(() => me(d, { t: 'found', sid: back, name: 'ribbon', q: 1 }, SAM), 409, /count it there/);
  throwsWith(() => me(d, { t: 'found', sid: back, name: ' ', q: 1 }, SAM), 400, /Say what it is/);
  throwsWith(() => me(d, { t: 'found', sid: back, name: `x${AT}y.co`, q: 1 }, SAM), 400);
  throwsWith(() => me(d, { t: 'found', sid: back, name: 'Thing', q: 'lots' }, SAM), 400, /whole number/);
  throwsWith(() => me(d, { t: 'found', sid: 'nope12', name: 'Thing', q: 1 }, SAM), 404);
  throwsWith(() => me({ ...d, closed: NOW }, { t: 'found', sid: back, name: 'Thing', q: 1 }, SAM), 409, /closed/);
  let many = d; const dice = seq();
  for (let i = 0; i < C.LIMITS.found; i++) many = C.patch(many, C.me(many, { t: 'found', sid: back, name: `Thing ${i}`, q: 1 }, SAM, { now: NOW, rand: dice }));
  throwsWith(() => C.me(many, { t: 'found', sid: back, name: 'One more', q: 1 }, SAM, { now: NOW, rand: dice }), 409, /40 things found/);
  throwsWith(() => me(d, { t: 'nope' }, SAM), 400); throwsWith(() => me(d, null, SAM), 400);
});

test('the organizer’s one door: details; an item edited (and its book number or cost taken away), moved, deleted; sections added, renamed, deleted when empty, freed; an item settled or reopened; the count closed and opened; a phone removed and its section freed', () => {
  let d = shop();
  const act = (doc, action) => C.act(doc, action, { now: NOW + 70, rand: seq() });
  const go = (action) => { d = C.patch(d, act(d, action)); };
  go({ t: 'details', title: 'Stocktake', blind: false }); assert.deepStrictEqual([d.title, d.blind], ['Stocktake', false]);
  throwsWith(() => act(d, { t: 'details', title: '' }), 400);
  const mug = idOf(d, 'Mug'), back = sidOf(d, 'Back'), front = sidOf(d, 'Front');
  go({ t: 'item', id: mug, n: 'Mug, large', k: 'M-2', s: back, b: '31', c: '5.5' });
  assert.deepStrictEqual(d.items[mug], { n: 'Mug, large', s: back, ts: NOW, o: 2, b: 31, c: 550, k: 'M-2' });
  go({ t: 'item', id: mug, n: 'Mug, large', k: '', b: '', c: '' });
  assert.deepStrictEqual(d.items[mug], { n: 'Mug, large', s: back, ts: NOW, o: 2 }, 'emptied fields are taken away; the section stays');
  throwsWith(() => act(d, { t: 'item', id: mug, n: 'Ribbon' }), 409, /already in Back/);
  throwsWith(() => act(d, { t: 'item', id: mug, n: '' }), 400); throwsWith(() => act(d, { t: 'item', id: mug, n: 'x', b: '1.5' }), 400, /On the books/);
  throwsWith(() => act(d, { t: 'item', id: mug, n: 'x', c: 'cheap' }), 400, /cost of one/); throwsWith(() => act(d, { t: 'item', id: mug, n: 'x', s: 'nope12' }), 404);
  throwsWith(() => act(d, { t: 'item', id: 'nope1234', n: 'x' }), 404);
  // Sections.
  go({ t: 'addsec', name: ' Loft ' }); const loft = sidOf(d, 'Loft'); assert.ok(loft);
  throwsWith(() => act(d, { t: 'addsec', name: 'LOFT' }), 409); throwsWith(() => act(d, { t: 'addsec', name: '' }), 400); throwsWith(() => act(d, { t: 'addsec', name: PHONE }), 400);
  go({ t: 'rensec', sid: loft, name: 'Attic' }); assert.strictEqual(d.secs[loft].name, 'Attic');
  throwsWith(() => act(d, { t: 'rensec', sid: loft, name: 'front' }), 409); assert.ok(act(d, { t: 'rensec', sid: loft, name: 'ATTIC' }));
  throwsWith(() => act(d, { t: 'delsec', sid: front }), 409, /Move or delete the items in Front first/);
  go({ t: 'delsec', sid: loft }); assert.strictEqual(d.secs[loft], undefined);
  d = C.patch(d, C.me(d, { t: 'take', sid: front }, SAM, { now: NOW }));
  go({ t: 'free', sid: front }); assert.strictEqual(d.secs[front].who, undefined);
  // Settle and reopen.
  d = put(put(d, 'Candle', 20, SAM), 'Candle', 21, PRI);
  const candle = idOf(d, 'Candle');
  go({ t: 'settle', id: candle, q: 21 }); assert.deepStrictEqual(st(d, 'Candle'), { st: 'set', final: true, q: 21 });
  throwsWith(() => put(d, 'Candle', 24, LEO), 409); throwsWith(() => act(d, { t: 'settle', id: candle, q: -1 }), 400);
  go({ t: 'reopen', id: candle }); assert.strictEqual(d.cn[candle], undefined); assert.strictEqual(st(d, 'Candle').st, 'todo');
  go({ t: 'settle', id: candle, q: 0 }); assert.deepStrictEqual(st(d, 'Candle'), { st: 'set', final: true, q: 0 }, 'settled with no count at all');
  go({ t: 'delitem', id: candle }); assert.deepStrictEqual([d.items[candle], d.cn[candle]], [undefined, undefined]);
  // Close and open.
  go({ t: 'close' }); assert.strictEqual(d.closed, NOW + 70); assert.strictEqual(act(d, { t: 'close' }), null);
  go({ t: 'open' }); assert.strictEqual(d.closed, 0); assert.strictEqual(act(d, { t: 'open' }), null);
  // A phone removed: gone from the members, its section free, its counts kept.
  d = C.patch(d, C.me(d, { t: 'take', sid: back }, PRI, { now: NOW })); d = put(d, 'Ribbon', 3, PRI);
  go({ t: 'kick', tag: PRI.tag });
  assert.deepStrictEqual([d.members[PRI.tag], d.secs[back].who, d.secs[back].whoName, d.cn[idOf(d, 'Ribbon')].a.by], [undefined, undefined, undefined, 'Priya']);
  for (const tag of [PRI.tag, 'short', '__proto__', null]) throwsWith(() => act(d, { t: 'kick', tag }), 404);
  throwsWith(() => act(d, { t: 'nope' }), 400); throwsWith(() => act(d, null), 400);
});

test('what each phone is shown: a counter never a cost; in a blind count never what the books say nor anybody else’s number, only their own; nobody a key hash or a tag - only the organizer gets the phones’ tags', () => {
  let d = shop();
  d = put(d, 'Candle', 24, SAM); d = put(d, 'Mug', 28, PRI); d = put(d, 'Wrap roll', 44, SAM); d = put(d, 'Wrap roll', 43, PRI);
  d = C.patch(d, C.me(d, { t: 'take', sid: sidOf(d, 'Front') }, SAM, { now: NOW }));
  d.host.owner = 'OWNERTAGOWNERTAGOWNERTAGOWN';
  const sam = C.view(d, SAM), pri = C.view(d, PRI), host = C.view(d, HOST);
  const candle = idOf(d, 'Candle'), mug = idOf(d, 'Mug'), wrap = idOf(d, 'Wrap roll');
  for (const v of [sam, pri]) {
    const text = JSON.stringify(v);
    for (const secret of ['hosthash', 'OWNERTAG', SAM.tag, PRI.tag, LEO.tag, '"c":', '"b":', '"tg"', '"members"', '"full"', '"a":', '"ok"']) assert.ok(!text.includes(secret), `a counter was sent ${secret}`);
    assert.deepStrictEqual(Object.keys(v.items[candle]).sort(), ['k', 'n', 'o', 's']);
  }
  assert.deepStrictEqual(sam.cn[candle], { st: 'done', by: 'Sam', mine: true, first: true, q: 24 });
  assert.deepStrictEqual(pri.cn[candle], { st: 'done', by: 'Sam' }, 'not their number: no number');
  assert.deepStrictEqual(sam.cn[mug], { st: 'again', by: 'Priya' });
  assert.deepStrictEqual(pri.cn[mug], { st: 'again', by: 'Priya', mine: true, first: true, q: 28 });
  assert.deepStrictEqual(sam.cn[wrap], { st: 'again', by: 'Sam', mine: true, q: 44 }, 'your own number, not the newer one');
  assert.deepStrictEqual(pri.cn[wrap], { st: 'again', by: 'Sam', mine: true, q: 43 });
  assert.deepStrictEqual([sam.secs[sidOf(d, 'Front')].who, pri.secs[sidOf(d, 'Front')].who, pri.secs[sidOf(d, 'Front')].whoName, sam.secs[sidOf(d, 'Back')].who], ['me', 'other', 'Sam', undefined]);
  assert.deepStrictEqual([sam.role, sam.hostName, sam.you, sam.phones, sam.blind, sam.t], ['member', 'Ana', { name: 'Sam' }, 3, true, 'v1']);
  // The organizer: everything but the tags' owners' keys.
  const ht = JSON.stringify(host);
  assert.ok(!ht.includes('hosthash') && !ht.includes('OWNERTAG') && !ht.includes('"tg"'));
  assert.deepStrictEqual(host.items[candle], { n: 'Candle', s: sidOf(d, 'Front'), o: 1, k: 'A-1', b: 24, c: 650 });
  assert.deepStrictEqual(host.cn[wrap], { st: 'again', by: 'Sam', q: 43, full: 'split', final: false, a: { q: 44, by: 'Sam', at: d.cn[wrap].a.at }, b: { q: 43, by: 'Priya', at: d.cn[wrap].b.at } });
  assert.deepStrictEqual(host.members, [{ tag: SAM.tag, name: 'Sam' }, { tag: PRI.tag, name: 'Priya' }, { tag: LEO.tag, name: 'Leo' }]);
  // An open count: counters see the books and the current number - still no cost, no tags.
  const open = C.view({ ...d, blind: false }, PRI), ot = JSON.stringify(open);
  assert.deepStrictEqual([open.items[candle].b, open.cn[candle].q, open.cn[wrap].q, open.items[candle].c], [24, 24, 43, undefined]);
  assert.ok(!ot.includes('"c":') && !ot.includes(SAM.tag) && !ot.includes('"a":'));
  // The board is first names and how many.
  assert.deepStrictEqual(sam.tally, [{ name: 'Priya', n: 2 }, { name: 'Sam', n: 2 }]);
  // An item whose section is gone is not drawn; junk maps do not throw.
  const odd = C.view({ ...d, secs: { [sidOf(d, 'Front')]: d.secs[sidOf(d, 'Front')] }, cn: null, members: null }, SAM);
  assert.strictEqual(Object.keys(odd.items).length, 3); assert.deepStrictEqual(odd.cn, {});
});

test('how far along: per section and overall - the same from the document, a counter’s view and the organizer’s', () => {
  let d = shop();
  d = put(d, 'Candle', 24, SAM); d = put(d, 'Mug', 28, PRI); d = put(d, 'Ribbon', 3, SAM);
  const want = { items: 5, todo: 2, again: 1, done: 2, counted: 3, secs: { [sidOf(d, 'Front')]: { items: 3, todo: 1, again: 1, done: 1 }, [sidOf(d, 'Back')]: { items: 2, todo: 1, again: 0, done: 1 } } };
  for (const g of [d, C.view(d, SAM), C.view(d, HOST)]) assert.deepStrictEqual(C.progress(g), want);
  assert.strictEqual(C.progressLine(want), '3 of 5 items counted · 1 to count again');
  assert.strictEqual(C.progressLine(C.progress(shop(null, 'One'))), '0 of 1 item counted');
  assert.strictEqual(C.progressLine({ items: 0 }), 'No items yet');
});

test('the report: every difference in units and money, biggest money first; stock on the shelves at cost; short, over and shrink over the items that have both a book number and a cost - the same from the document and from the organizer’s view', () => {
  let d = shop();
  d = put(d, 'Candle', 22, SAM); d = put(d, 'Candle', 22, PRI);     // 2 short at $6.50 = -$13.00, final
  d = put(d, 'Mug', 33, SAM);                                       // 3 over at $5.25 = +$15.75, one count
  d = put(d, 'Cards', 210, SAM); d = put(d, 'Cards', 210, PRI);     // 10 short, no cost
  d = put(d, 'Wrap roll', 45, SAM);                                 // matches: $49.50
  d = put(d, 'Ribbon', 7, PRI);                                     // no book, no cost
  d = C.patch(d, C.me(d, { t: 'found', sid: sidOf(d, 'Back'), name: 'Old stock', q: 4 }, PRI, { now: NOW, rand: seq() }));
  for (const g of [d, C.view(d, HOST)]) {
    const r = C.report(g);
    assert.deepStrictEqual([r.items, r.counted, r.done, r.again.length], [6, 6, 5, 1]);
    assert.deepStrictEqual(r.diffs.map((x) => [x.n, x.b, x.q, x.d, x.cents, x.final]), [['Mug', 30, 33, 3, 1575, false], ['Candle', 24, 22, -2, -1300, true], ['Cards', 220, 210, -10, null, true]]);
    assert.deepStrictEqual(r.found.map((x) => [x.n, x.q]), [['Old stock', 4]]);
    assert.strictEqual(r.stock, 22 * 650 + 33 * 525 + 45 * 110); assert.deepStrictEqual([r.stockItems, r.noCost], [3, 3]);
    assert.deepStrictEqual([r.book, r.counted$], [24 * 650 + 30 * 525 + 45 * 110, 22 * 650 + 33 * 525 + 45 * 110]);
    assert.deepStrictEqual([r.short, r.over, r.unitsShort, r.unitsOver], [1300, 1575, 12, 3]);
    assert.strictEqual(r.shrinkPct, -0.8, 'more over than short: the shrink is negative');
    assert.strictEqual(C.verdict(r), '3 items differ from the books · $13.00 short and $15.75 over at cost.');
  }
  // Shrink: $13 lost of $156 on the books is 8.3%.
  let s = put(put(shop(null, 'A-1, Candle, 24, 6.50'), 'Candle', 22, SAM), 'Candle', 22, PRI);
  assert.strictEqual(C.report(s).shrinkPct, 8.3);
  assert.strictEqual(C.verdict(C.report(s)), '1 item differs from the books · $13.00 short and $0.00 over at cost · shrink of 8.3%.');
  assert.strictEqual(C.verdict(C.report(shop())), 'Nothing has been counted yet.');
  assert.strictEqual(C.verdict(C.report(put(shop(), 'Wrap roll', 45))), 'Everything counted so far matches the books.');
  assert.strictEqual(C.report(put(shop(), 'Ribbon', 3)).shrinkPct, null);
  // A counter's view carries no cost and (blind) no book number: nothing to report from it.
  const mine = C.report(C.view(d, SAM)); assert.deepStrictEqual([mine.stock, mine.diffs.length, mine.book], [0, 0, 0]);
});

test('the CSV: one row an item, money as plain numbers, quotes doubled - and a cell a spreadsheet would run as a formula is made plain text', () => {
  let d = shop(null, '# Front\nA-1, Candle, 24, 6.50\n"Mug, ""large""", 30\n=SUM(A1:A9), 1\n+cmd, 2\n-5 off sticker, 3');
  d = put(d, 'Candle', 22, SAM); d = put(d, 'Candle', 22, PRI); d = put(d, '=SUM(A1:A9)', 1, SAM);
  const rows = C.csv(d).split('\r\n');
  assert.strictEqual(rows[0], 'Section,Code,Item,On the books,Counted,Difference,Unit cost,Value at cost,Difference at cost,Status,First count,By,Second count,By');
  assert.strictEqual(rows[1], 'Front,A-1,Candle,24,22,-2,6.50,143.00,-13.00,Different - two counts agree,22,Sam,22,Priya');
  assert.strictEqual(rows[2], 'Front,,"Mug, ""large""",30,,,,,,Not counted,,,,');
  assert.ok(rows[3].startsWith('Front,,\'=SUM(A1:A9),1,1,0,'), rows[3]);
  assert.ok(rows[4].startsWith('Front,,\'+cmd,'), rows[4]); assert.ok(rows[5].startsWith('Front,,\'-5 off sticker,'), rows[5]);
  assert.strictEqual(rows.length, 7); assert.strictEqual(rows[6], '');
  assert.deepStrictEqual(['-2', '@x', 'a\nb', null, 0, '\tx'].map(C.csvCell), ['-2', '\'@x', '"a\nb"', '', '0', '\'\tx']);
  assert.strictEqual(C.invite(d, 'https://x.example/aisle/'), 'Year-end - grab a section and count it on your phone: https://x.example/aisle/#join=MAPLE2');
});

test('the made-up shop: built by the same rules, every text clean; 13 of 19 counted with three to count again; the visitor has the Back room; the organizer’s figures add up', () => {
  const d = D.build();
  assert.deepStrictEqual(D.build(), d, 'the same every time');
  for (const id of C.itemIds(d)) { assert.strictEqual(C.refuse(d.items[id].n, true), ''); assert.strictEqual(C.line(d.items[id].n, C.LIMITS.item), d.items[id].n); }
  const p = C.progress(d); assert.deepStrictEqual([p.items, p.counted, p.again, p.done], [19, 13, 3, 10]);
  const sam = C.view(d, D.who(d, 'member')), host = C.view(d, D.who(d, 'host'));
  assert.deepStrictEqual([sam.you.name, sam.role, host.you.name, host.role], ['Sam', 'member', 'Ana', 'host']);
  assert.deepStrictEqual(C.secIds(sam).map((s) => [sam.secs[s].name, sam.secs[s].who]), [['Front shelves', 'other'], ['Counter', 'other'], ['Back room', 'me']]);
  assert.ok(!JSON.stringify(sam).includes('"c":') && !JSON.stringify(sam).includes('"b":'));
  const r = C.report(host);
  assert.deepStrictEqual([r.diffs.length, r.found.length, C.money(r.stock), C.money(r.short), C.money(r.over), r.shrinkPct], [4, 1, '$2,112.35', '$51.70', '$2.70', 2.3]);
  assert.strictEqual(r.stock, r.rows.filter((x) => x.q !== null && x.c !== null).reduce((n, x) => n + x.q * x.c, 0));
  // The visitor can count, count again and add a found thing in it.
  const todo = C.itemIds(d).find((id) => !d.cn[id] && d.items[id].s === sidOf(d, 'Back room'));
  assert.ok(C.count(d, { i: todo, q: 1 }, D.who(d, 'member'), { now: D.NOW }));
});

test('what the phone keeps: a list, the last name used, the last copy and the numbers waiting for a signal - cleaned on the way in and out; storage that throws falls back to memory', () => {
  const mem = {}; const ls = { getItem: (k) => (k in mem ? mem[k] : null), setItem: (k, v) => { mem[k] = String(v); }, removeItem: (k) => { delete mem[k]; } };
  const s = S.create(ls);
  assert.ok(s.persistent());
  s.putList([{ id: 'AAAAbbbbCCCCdddd', title: '<b>Year</b> end', role: 'host', extra: 1 }, { id: 'bad' }, { id: 'AAAAbbbbCCCCdddd', title: 'dup' }]);
  assert.deepStrictEqual(s.getList(), [{ id: 'AAAAbbbbCCCCdddd', title: 'Year end', role: 'host' }]);
  s.putPrefs({ name: 'Sam 2', cur: 'AAAAbbbbCCCCdddd', tab: 'check', x: 1 }); assert.deepStrictEqual(s.getPrefs(), { name: 'Sam', cur: 'AAAAbbbbCCCCdddd', tab: 'check' });
  s.putPrefs({ tab: 'nope', cur: 'x' }); assert.deepStrictEqual(s.getPrefs(), { name: '', cur: '', tab: '' });
  assert.deepStrictEqual(S.TABS, ['count', 'secs', 'check', 'more']);
  const g = C.view(shop(), SAM);
  s.putLast(g, 5); assert.deepStrictEqual(s.getLast(), { g, at: 5 });
  s.putLast({ id: 'x' }, 5); assert.deepStrictEqual(s.getLast().g.id, g.id, 'junk does not replace it');
  mem[S.KEYS.last] = '{not json'; assert.strictEqual(s.getLast(), null);
  // The queue: whole numbers under item ids, for one count.
  s.putQueue(g.id, { iabc2345: { q: 4, n: 1001 }, iabc2346: { q: 0, n: 1002, again: true, junk: 1 }, __proto__x: { q: 1, n: 1 }, iabc2347: { q: -1, n: 5 }, iabc2348: { q: 2 }, iabc2349: 'x' });
  assert.deepStrictEqual(s.getQueue(g.id), { iabc2345: { q: 4, n: 1001 }, iabc2346: { q: 0, n: 1002, again: true } });
  assert.deepStrictEqual(s.getQueue('ZZZZbbbbCCCCdddd'), {}, 'another count’s queue is not this one’s');
  s.putQueue(g.id, {}); assert.strictEqual(mem[S.KEYS.queue], undefined);
  assert.deepStrictEqual(S.cleanQueue({ id: 'bad', q: { iabc2345: { q: 1, n: 1 } } }), { id: '', q: {} });
  s.clearAll(); assert.deepStrictEqual(Object.keys(mem), []);
  const broken = S.create({ getItem() { throw new Error('no'); }, setItem() { throw new Error('no'); }, removeItem() { throw new Error('no'); } });
  assert.ok(!broken.persistent()); broken.putPrefs({ name: 'Ana' }); assert.strictEqual(broken.getPrefs().name, 'Ana');
  broken.putQueue(g.id, { iabc2345: { q: 4, n: 1001 } }); assert.deepStrictEqual(broken.getQueue(g.id), { iabc2345: { q: 4, n: 1001 } });
  assert.ok(!S.create(null).persistent());
});

test('no clock and no dice in the rules: "now" and the dice are handed in; the vendored QR encoder draws a square for a join link', () => {
  const core = read('public/aisle-core.js').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  assert.ok(!/Date\.now|new Date\(\)|Math\.random|crypto/.test(core), 'the rules read a clock or roll dice');
  const a = shop(), b = shop(); assert.deepStrictEqual(a, b);
  // An id is never handed out twice, even by dice that repeat.
  let stuck = shop(null, 'One'); const same = () => 0;
  stuck = C.patch(stuck, C.act(stuck, { t: 'additems', text: 'Two' }, { now: NOW, rand: seq(7) }));
  assert.throws(() => C.act(shop(null, 'One', same), { t: 'additems', text: 'Two' }, { now: NOW, rand: same }), (e) => e.status === 503 && e.expose);
  assert.strictEqual(C.itemIds(stuck).length, 2);
  const svg = QR.svg(C.joinLink('https://challenge.strongtechnicalconsulting.com/aisle/', 'MAPLE2'), 'Scan to join <b>');
  assert.ok(svg.startsWith('<svg') && !svg.includes('<b>') && svg.includes('Scan to join'));
  assert.ok(C.expired({ updatedAt: new Date(NOW - 31 * 86400000).toISOString() }, NOW)); assert.ok(!C.expired({ updatedAt: new Date(NOW - 29 * 86400000).toISOString() }, NOW));
  assert.ok(C.expired({}, NOW) && C.expired({ updatedAt: 'x' }, NOW));
});

test('every text colour holds 4.5:1 on its surface in both themes; the lab card’s two colours hold white text, are 16+ in CIE Lab from every card that existed (20+ from the cards that demand it) and its emoji is on no other card - drop #76 on 2026-11-30; 44px targets; motion only when asked for; no gradients', () => {
  const css = read('public/app.css');
  const tokens = (block) => Object.fromEntries([...block.matchAll(/--([a-z0-9-]+):\s*(#[0-9a-f]{6})/gi)].map((m) => [m[1], m[2].toLowerCase()]));
  const light = tokens(css.slice(css.indexOf(':root {'), css.indexOf('@media (prefers-color-scheme: dark)')));
  const darkBlock = css.slice(css.indexOf(':root[data-theme="dark"]'));
  const dark = tokens(darkBlock.slice(0, darkBlock.indexOf('}')));
  assert.deepStrictEqual(tokens(css.slice(css.indexOf('@media (prefers-color-scheme: dark)'), css.indexOf(':root[data-theme="dark"]'))), dark, 'both dark blocks agree');
  assert.deepStrictEqual([light.bg, dark.bg, light.accent, dark.accent], ['#ffffff', '#000000', '#00704a', '#7fe0b8']);
  for (const [name, t] of [['light', light], ['dark', dark]]) {
    const ok = (fg, bg, min) => assert.ok(ratio(t[fg], t[bg]) >= (min || 4.5), `${name} ${fg} on ${bg}: ${ratio(t[fg], t[bg]).toFixed(2)}`);
    for (const fg of ['text', 'muted', 'link']) for (const bg of ['bg', 'card2', 'sheet']) ok(fg, bg);
    ok('accent-ink', 'accent'); ok('link', 'accent-bg'); ok('text', 'accent-bg'); ok('accent', 'accent-bg'); ok('bg', 'text'); ok('accent', 'bg'); ok('accent', 'sheet');
    ok('accent', 'card2', 3); // a bar on its track: a shape, not text
    ok('line2', 'bg', 1.2); // a stepper's ring
    for (const k of ['good', 'warn', 'bad']) { ok(k, `${k}-bg`); ok(k, 'bg'); ok(k, 'sheet'); }
  }
  for (let i = 0; i <= 20; i++) assert.ok(new RegExp(`\\.p${i} \\{ width: ${i === 0 ? '0' : i * 5 + '%'}; \\}`).test(css), `bar width .p${i}`);
  const LAB = require('../../../lab');
  const lab = LAB.get('aisle');
  assert.ok(lab, 'Aisle is in lab.js');
  assert.deepStrictEqual([lab.dropped, lab.status, LAB.APPS.indexOf(lab) + 1], ['2026-11-30', 'testing', 76]);
  assert.deepStrictEqual([lab.color, lab.color2, light.brand], ['#008858', '#4c0400', '#008858']);
  assert.ok(ratio('#ffffff', lab.color) >= 4.5 && ratio('#ffffff', lab.color2) >= 4.5, 'the lab card colours hold white text');
  // Stroll's rule: the farthest free colours - 16+ from every card that
  // existed when Aisle dropped, and 20+ from each card whose own test
  // demands 20 of every other card.
  const STRICT = ['snug', 'ladle', 'spotted', 'reset', 'trek', 'stars', 'punch', 'arrivals', 'baste', 'doorbuster'];
  const mineAt = LAB.APPS.indexOf(lab);
  LAB.APPS.forEach((a, i) => {
    if (a.slug === 'aisle') return;
    assert.notStrictEqual(a.emoji.replace(/️/g, ''), lab.emoji.replace(/️/g, ''), `${a.slug} has the same emoji`);
    if (i > mineAt) return; // a later card answers for its own distance
    const min = STRICT.includes(a.slug) ? 20 : 16;
    for (const c of [a.color, a.color2]) for (const mine of [lab.color, lab.color2]) assert.ok(labDist(mine, c) >= min, `${mine} is ${labDist(mine, c).toFixed(1)} from ${a.slug}'s ${c}`);
  });
  // What the comment in lab.js says was measured.
  assert.strictEqual(labDist(lab.color, LAB.get('shelflife').color).toFixed(1), '16.3');
  assert.strictEqual(labDist(lab.color, LAB.get('sprout').color).toFixed(1), '16.5');
  assert.strictEqual(labDist(lab.color2, LAB.get('tally').color2).toFixed(1), '18.9');
  assert.strictEqual(labDist(lab.color, lab.color2).toFixed(1), '83.8');
  assert.deepStrictEqual([ratio('#ffffff', lab.color).toFixed(2), ratio('#ffffff', lab.color2).toFixed(2)], ['4.50', '15.85']);
  assert.strictEqual(lab.features.length, 4);
  assert.ok(read('public/icon.svg').includes(lab.color) && read('public/manifest.webmanifest').includes(lab.color));
  // Targets.
  assert.match(css, /\.btn \{[^}]*min-height: 48px/); assert.match(css, /\.btn\.small \{[^}]*min-height: 44px/);
  assert.match(css, /\.tabbar button \{[^}]*min-height: 48px/); assert.match(css, /\.input \{[^}]*min-height: 48px/);
  assert.match(css, /\.link-btn \{[^}]*min-height: 44px/); assert.match(css, /\.item \{[^}]*min-height: 56px/);
  assert.match(css, /\.seg button \{[^}]*min-height: 44px/); assert.match(css, /\.check \{[^}]*min-height: 48px/);
  assert.match(css, /\.stepbtn \{[^}]*width: 48px; height: 48px/); assert.match(css, /\.qty \{[^}]*height: 48px/); assert.match(css, /\.rowname \{[^}]*min-height: 44px/);
  assert.match(css, /body \{[^}]*overflow-x: hidden/);
  // Motion: every animation and transition sits inside the no-preference block.
  const start = css.indexOf('@media (prefers-reduced-motion: no-preference)');
  const end = css.indexOf('@media print');
  assert.ok(start > 0 && end > start);
  const outside = css.slice(0, start) + css.slice(end);
  assert.ok(!/\b(animation|transition)\s*:/.test(outside) && !/@keyframes/.test(outside), 'motion outside the no-preference block');
  assert.ok(!/gradient\(/.test(css) && !/@import|url\(/.test(css), 'no gradients, nothing fetched');
  assert.ok(!/font-family:/.test(css), 'system fonts only');
});

test('the page’s promises: no inline script, handler or style attribute anywhere; every script and style is this app’s own; the verify banner is wired; the worker keeps every file the page loads and never the API; nothing asks for location, camera or notifications', () => {
  const html = read('public/index.html');
  assert.ok(!/<script(?![^>]*\bsrc=)/i.test(html), 'an inline script');
  assert.ok(!/\son[a-z]+\s*=/i.test(html) && !/\sstyle\s*=/i.test(html) && !/<style/i.test(html));
  const srcs = [...html.matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]);
  assert.deepStrictEqual(srcs, ['aisle-core.js', 'demo.js', 'aisle-store.js', 'qr.js', 'passkey-client.js', 'verify-banner.js', 'app.js']);
  assert.ok(html.includes('<script src="verify-banner.js" data-mount="api/auth" defer></script>'));
  for (const m of html.matchAll(/(?:href|src)="([^"]+)"/g)) assert.ok(!/^(https?:)?\/\//.test(m[1]) && !m[1].startsWith('/'), `${m[1]} is not relative`);
  const js = read('public/app.js');
  assert.ok(!/style\s*=|\.style\.|setAttribute\('style|\son[a-z]+=|innerHTML\s*=\s*[^;]*<script/i.test(js), 'the page writes a style or a handler');
  assert.ok(!/geolocation|getUserMedia|Notification|navigator\.contacts|eval\(|new Function/.test(js));
  assert.match(js, /navigator\.serviceWorker\.register\('sw\.js', \{ scope: '\.\/' \}\)/);
  assert.match(js, /var BASE = new URL\('\.', document\.baseURI\)\.pathname;/);
  assert.ok(!/fetch\(['"]\//.test(js), 'a URL that is not relative to BASE');
  const sw = read('public/sw.js');
  const shell = JSON.parse(/var SHELL = (\[[^\]]+\]);/.exec(sw)[1].replace(/'/g, '"'));
  for (const f of [...srcs, 'app.css', 'icon.svg', 'manifest.webmanifest']) assert.ok(shell.includes(f), `${f} is not kept for offline`);
  for (const f of shell.slice(1)) assert.ok(fs.existsSync(path.join(ROOT, 'public', f)), `${f} does not exist`);
  assert.ok(sw.includes("rel.indexOf('api/') === 0") && sw.includes("k.indexOf('aisle-') === 0"));
  const man = JSON.parse(read('public/manifest.webmanifest'));
  assert.deepStrictEqual([man.start_url, man.scope, man.name], ['./', './', 'Aisle']);
  // Every tab in the markup is one the store knows: four in the header, four in the pill.
  const tabs = [...html.matchAll(/data-act="tab" data-tab="([a-z]+)"/g)].map((m) => m[1]);
  assert.deepStrictEqual(tabs, [...S.TABS, ...S.TABS]);
  // Every data-act the page writes has a branch in the one click listener.
  const acts = new Set([...(html + js).matchAll(/data-act="([a-z]+)"/g)].map((m) => m[1]));
  assert.ok(acts.size > 30);
  for (const a of acts) assert.ok(js.includes(`a === '${a}'`), `nothing handles data-act="${a}"`);
  // Everything typed is escaped on the way to the page: no name or title is concatenated raw.
  assert.ok(!/\+ (it|s|g|x|m|info)\.(n|name|title|whoName|hostName|k|f) \+/.test(js.replace(/esc\([^;]*?\)/g, 'esc()')), 'something typed goes into the page unescaped');
});

test('the copy and the switches: no model is called and none is claimed; the page says what is kept and that the figures are the owner’s own; AISLE_MEMORY is refused on Cloud Run', () => {
  const server = read('server.js');
  assert.ok(!/anthropic|messages\.create|LAB_AI_GUARD|requireBudget/i.test(server.replace(/\/\/.*$/gm, '')), 'Aisle calls no model');
  const pkg = JSON.parse(read('package.json'));
  assert.deepStrictEqual(Object.keys(pkg.dependencies).sort(), ['@google-cloud/firestore', '@simplewebauthn/server', 'express']);
  assert.match(pkg.scripts.test, /REQUIRE_VERIFIED_FOR_FREE_AI=0/);
  const js = read('public/app.js');
  assert.ok(!/\bAI\b|Claude|smart|magic/i.test(js.replace(/\/\*[\s\S]*?\*\//, '')), 'the page claims no AI');
  assert.ok(js.includes('it never asks for an email or a phone number'));
  assert.ok(js.includes('Aisle never asks for an email or a phone number'));
  assert.ok(js.includes('deletes itself 30 days after its last change'));
  assert.ok(js.includes('check it before it goes on a tax form'));
  assert.ok(js.includes('your numbers are kept on this phone and sent when the signal is back'));
  assert.ok(js.includes('They never see a cost.'));
  assert.strictEqual(C.LIMITS.keepDays, 30);
  const r = spawnSync(process.execPath, ['-e', "require('./lib/store')"], { cwd: ROOT, env: { ...process.env, AISLE_MEMORY: '1', K_SERVICE: 'challenge' }, encoding: 'utf8' });
  assert.notStrictEqual(r.status, 0); assert.match(r.stderr, /refused on Cloud Run/);
  const md = read('CLAUDE.md');
  for (const word of ['business', 'No model', 'aisle_k', 'counts/<id>', 'blind', 'Not built', 'parseList', 'aisle-queue-v1']) assert.ok(md.includes(word), `CLAUDE.md does not mention ${word}`);
  assert.ok(!/claude\.ai\/code\/session|Claude-Session/.test(md));
  assert.ok(!/champ|tournament|bracket/i.test(js + server + read('public/index.html') + read('public/app.css') + read('lib/counts.js') + read('lib/store.js')), 'something of the app this was scaffolded from is left');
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
const NEW = (over) => ({ name: 'Ana', title: 'Year-end', text: LIST, ...(over || {}) });
async function start(over, host) {
  host = host || client();
  const r = await host('POST', '/api/counts', NEW(over));
  assert.strictEqual(r.status, 200, r.text);
  return { host, id: r.data.id, code: r.data.g.code, g: r.data.g };
}
async function joiner(s, name, c) {
  c = c || client();
  const r = await c('POST', `/api/join/${s.code}`, { name: name || 'Priya' });
  assert.strictEqual(r.status, 200, r.text);
  return c;
}
const actOn = (s, action) => s.host('POST', `/api/c/${s.id}/act`, { action });
const countAs = (c, s, counts) => c('POST', `/api/c/${s.id}/count`, { counts: Array.isArray(counts) ? counts : [counts] });
const viewOf = async (c, s) => (await c('GET', `/api/c/${s.id}`)).data.g;
const GONE = 'This count isn’t here any more. It may have been deleted, or it closed a month after its last change.';
const iid = (g, name) => Object.keys(g.items).find((id) => g.items[id].n === name);
const secId = (g, name) => Object.keys(g.secs).find((id) => g.secs[id].name === name);

test('signed out: the page, its headers and the health check answer; nothing needs an account; an unknown API path is a 404 in JSON', async () => {
  const c = client();
  const page = await c('GET', '/');
  assert.strictEqual(page.status, 200); assert.ok(page.text.includes('<title>Aisle'));
  assert.match(page.headers.get('content-security-policy'), /script-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors/);
  assert.strictEqual(page.headers.get('x-content-type-options'), 'nosniff'); assert.strictEqual(page.headers.get('referrer-policy'), 'no-referrer');
  assert.deepStrictEqual((await c('GET', '/api/health')).data, { ok: true, store: 'memory' });
  assert.deepStrictEqual((await c('GET', '/api/me')).data, { signedIn: false });
  for (const f of ['app.js', 'app.css', 'aisle-core.js', 'aisle-store.js', 'demo.js', 'qr.js', 'verify-banner.js', 'passkey-client.js', 'icon.svg', 'manifest.webmanifest']) assert.strictEqual((await c('GET', `/${f}`)).status, 200, f);
  const sw = await c('GET', '/sw.js'); assert.strictEqual(sw.headers.get('cache-control'), 'no-cache');
  assert.strictEqual((await c('GET', '/some/deep/link')).status, 200, 'any other path is the page');
  const nope = await c('GET', '/api/nope'); assert.deepStrictEqual([nope.status, nope.data], [404, { error: 'Not found.' }]);
  assert.strictEqual((await c('GET', '/api/mine')).status, 401);
  assert.deepStrictEqual(Object.keys(c.cookies), [], 'looking around sets no cookie');
});

test('writes come from this page: another site’s request is a 403, a form post a 415 - before anything is read', async () => {
  const c = client();
  for (const h of [{ 'Sec-Fetch-Site': 'cross-site' }, { 'Sec-Fetch-Site': 'same-site' }, { Origin: 'https://evil.example' }, { Origin: 'null' }]) {
    const r = await c('POST', '/api/counts', NEW(), h);
    assert.deepStrictEqual([r.status, r.data.error], [403, 'That came from another site.'], JSON.stringify(h));
  }
  const form = await c('POST', '/api/counts', 'name=Ana&title=x', { 'Content-Type': 'application/x-www-form-urlencoded' });
  assert.strictEqual(form.status, 415);
  const text = await c('POST', '/api/counts', JSON.stringify(NEW()), { 'Content-Type': 'text/plain' });
  assert.strictEqual(text.status, 415);
  const ok = await c('POST', '/api/counts', NEW(), { 'Sec-Fetch-Site': 'same-origin', Origin: base.replace(/\/aisle$/, '') });
  assert.strictEqual(ok.status, 200);
  assert.strictEqual((await store.list('counts')).length, 1, 'only the page’s own request made anything');
});

test('starting and joining: the organizer needs no account, a joiner needs only a first name; the key is an HttpOnly cookie on this app’s path, given only once something was accepted; a code shows no items before joining', async () => {
  const c = client();
  for (const [body, re] of [[{ title: 'x' }, /first name/], [{ name: 'Ana' }, /Give the count a name/], [{ name: 'Ana', title: 'x', text: `a${AT}b.co, 1` }, /Line 1: No email/], [{ name: '1234', title: 'x' }, /first name/]]) {
    const r = await c('POST', '/api/counts', body);
    assert.strictEqual(r.status, 400); assert.match(r.data.error, re);
  }
  assert.deepStrictEqual(Object.keys(c.cookies), [], 'a refused start leaves no cookie');
  const s = await start(null, c);
  const set = s.host.cookies.aisle_k; assert.match(set, /^[A-Za-z0-9_-]{22}$/);
  const empty = await start({ text: '' }); assert.deepStrictEqual([Object.keys(empty.g.items).length, Object.keys(empty.g.secs).length], [0, 0], 'a count can start with no list');
  assert.deepStrictEqual([s.g.role, s.g.hostName, s.g.blind, Object.keys(s.g.items).length, s.g.members], ['host', 'Ana', true, 5, []]);
  assert.ok(C.isGid(s.id) && C.isCode(s.code));
  // The cookie.
  const again = client(); const r2 = await again('POST', '/api/counts', NEW());
  const cookie = r2.set.find((x) => x.startsWith('aisle_k='));
  assert.match(cookie, /; Path=\/aisle\/; /); assert.match(cookie, /HttpOnly/); assert.match(cookie, /SameSite=Lax/);
  // What a code shows.
  const peek = client(); const info = await peek('GET', `/api/join/${s.code.toLowerCase()}`);
  assert.deepStrictEqual(info.data, { title: 'Year-end', items: 5, sections: 2, closed: false, host: 'Ana', already: null });
  assert.deepStrictEqual(Object.keys(peek.cookies), []);
  const bad = await peek('POST', `/api/join/${s.code}`, { name: '99' }); assert.strictEqual(bad.status, 400); assert.deepStrictEqual(Object.keys(peek.cookies), []);
  assert.strictEqual((await peek('GET', `/api/c/${s.id}`)).status, 404, 'knowing the id is not being in it');
  const j = await peek('POST', `/api/join/${s.code}`, { name: 'Priya' }); assert.deepStrictEqual(j.data, { id: s.id, isNew: true });
  assert.deepStrictEqual((await peek('POST', `/api/join/${s.code}`, { name: 'Other' })).data, { id: s.id, isNew: false });
  assert.strictEqual((await peek('GET', `/api/join/${s.code}`)).data.already, s.id);
  const g = await viewOf(peek, s); assert.deepStrictEqual([g.role, g.you.name, g.phones], ['member', 'Priya', 1]);
  assert.strictEqual((await viewOf(s.host, s)).members.length, 1);
  // ?since
  assert.deepStrictEqual((await peek('GET', `/api/c/${s.id}?since=${g.t}`)).data, { same: true, t: g.t });
  assert.ok((await peek('GET', `/api/c/${s.id}?since=v0`)).data.g);
});

test('a whole count over HTTP: sections taken, first counts, a mismatch counted again by someone else, a found item, the organizer settles one and closes; the report adds up', async () => {
  const s = await start();
  const sam = await joiner(s, 'Sam'), pri = await joiner(s, 'Priya');
  let g = await viewOf(sam, s);
  const I = (n) => iid(g, n);
  const take = await sam('POST', `/api/c/${s.id}/me`, { action: { t: 'take', sid: secId(g, 'Front') } }); assert.strictEqual(take.status, 200);
  const clash = await pri('POST', `/api/c/${s.id}/me`, { action: { t: 'take', sid: secId(g, 'Front') } }); assert.deepStrictEqual([clash.status, clash.data.error], [409, 'Sam has that section. They can give it back, or the organizer can free it.']);
  let r = await countAs(sam, s, [{ i: I('Candle'), q: 24, n: 1 }, { i: I('Mug'), q: 28, n: 2 }, { i: I('Cards'), q: 220, n: 3 }]);
  assert.deepStrictEqual([r.status, r.data.refused], [200, []]);
  assert.deepStrictEqual([r.data.g.cn[I('Candle')].st, r.data.g.cn[I('Mug')].st, r.data.g.cn[I('Mug')].q], ['done', 'again', 28]);
  g = await viewOf(pri, s); assert.deepStrictEqual(g.cn[I('Mug')], { st: 'again', by: 'Sam' });
  r = await countAs(pri, s, { i: I('Mug'), q: 28, n: 9 }); assert.strictEqual(r.data.g.cn[I('Mug')].st, 'done');
  r = await countAs(pri, s, [{ i: I('Wrap roll'), q: 40 }, { i: I('Ribbon'), q: 6 }]); assert.strictEqual(r.status, 200);
  const found = await pri('POST', `/api/c/${s.id}/me`, { action: { t: 'found', sid: secId(g, 'Back'), name: 'Old ornaments', q: 12 } }); assert.strictEqual(found.status, 200);
  let h = await viewOf(s.host, s);
  let rep = C.report(h);
  assert.deepStrictEqual([rep.counted, rep.items, rep.diffs.map((x) => `${x.n} ${x.d}`), rep.found.map((x) => x.n), rep.again.map((x) => x.n)], [6, 6, ['Mug -2', 'Wrap roll -5'], ['Old ornaments'], ['Wrap roll']]);
  // The organizer settles the wrap at the books' number, gives the found item a cost, closes.
  assert.strictEqual((await actOn(s, { t: 'settle', id: I('Wrap roll'), q: 45 })).status, 200);
  const fid = iid(h, 'Old ornaments');
  assert.strictEqual((await actOn(s, { t: 'item', id: fid, n: 'Old ornaments', b: '0', c: '1.00' })).status, 200);
  const closed = await actOn(s, { t: 'close' }); assert.ok(closed.data.g.closed > 0);
  const late = await countAs(sam, s, { i: I('Ribbon'), q: 7 }); assert.deepStrictEqual([late.status, late.data.error, late.data.code], [409, C.CLOSED, 'closed']);
  h = await viewOf(s.host, s); rep = C.report(h);
  assert.strictEqual(rep.stock, 24 * 650 + 28 * 525 + 45 * 110 + 12 * 100);
  assert.deepStrictEqual([rep.short, rep.over], [2 * 525, 12 * 100]);
  assert.strictEqual(h.cn[fid].full, 'recount', 'a found item given a book number of 0 is a difference to check');
  assert.ok(C.csv(h).includes('Back,,Wrap roll,45,45,0,1.10,49.50,0.00,Settled by the organizer,40,Priya,,'));
  assert.strictEqual((await actOn(s, { t: 'open' })).data.g.closed, 0);
  assert.strictEqual((await countAs(sam, s, { i: I('Ribbon'), q: 6, n: 77 })).status, 200);
});

test('a phone back from no signal: its saved-up counts land in one write; one that was settled meanwhile is refused with its reason and the rest still land; sending the lot again changes nothing', async () => {
  const s = await start();
  const sam = await joiner(s, 'Sam'), pri = await joiner(s, 'Priya');
  const g = await viewOf(sam, s), I = (n) => iid(g, n);
  await countAs(pri, s, { i: I('Candle'), q: 24 });           // done while Sam was in the back room
  await countAs(pri, s, { i: I('Mug'), q: 29, n: 5 });        // Priya's first count, off
  const before = (await store.get('counts', s.id)).v;
  const batch = [{ i: I('Candle'), q: 23, n: 11 }, { i: I('Mug'), q: 29, n: 12 }, { i: I('Cards'), q: 219, n: 13 }, { i: 'nope1234', q: 1, n: 14 }, { i: I('Ribbon'), q: 'x', n: 15 }, { i: I('Wrap roll'), q: 45, n: 16 }];
  const r = await countAs(sam, s, batch);
  assert.strictEqual(r.status, 200);
  assert.deepStrictEqual(r.data.refused, [{ i: I('Candle'), error: C.DONE, code: 'done' }, { i: 'nope1234', error: 'That item is not in this count any more.', code: '' }, { i: I('Ribbon'), error: C.QTY, code: '' }]);
  const doc = await store.get('counts', s.id);
  assert.strictEqual(doc.v, before + 1, 'one write');
  assert.deepStrictEqual([doc.cn[I('Candle')].a.q, doc.cn[I('Mug')].b.q, doc.cn[I('Mug')].b.by, doc.cn[I('Cards')].a.q, doc.cn[I('Wrap roll')].a.q, doc.cn[I('Ribbon')]], [24, 29, 'Sam', 219, 45, undefined]);
  const again = await countAs(sam, s, batch);
  assert.strictEqual(again.status, 200);
  const after = await store.get('counts', s.id);
  assert.deepStrictEqual(after.cn, doc.cn, 'the same batch again leaves every count as it was');
  // The same item twice in one batch: the later one stands, and the write is still one document update.
  const twice = await countAs(sam, s, [{ i: I('Ribbon'), q: 3, n: 21 }, { i: I('Ribbon'), q: 4, n: 22 }]);
  assert.strictEqual(twice.status, 200); assert.strictEqual((await store.get('counts', s.id)).cn[I('Ribbon')].a.q, 4);
  // A second count and then a third in one batch fold into one key.
  const s2 = await start(); const a = await joiner(s2, 'Sam'), b = await joiner(s2, 'Leo'); const g2 = await viewOf(a, s2), mug = iid(g2, 'Mug');
  await countAs(a, s2, { i: mug, q: 20, n: 1 });
  const fold = await countAs(b, s2, [{ i: mug, q: 21, n: 2 }, { i: mug, q: 22, n: 3 }, { i: mug, q: 22, n: 4 }]);
  assert.strictEqual(fold.status, 200);
  const d2 = await store.get('counts', s2.id);
  assert.deepStrictEqual([d2.cn[mug].a.q, d2.cn[mug].b.q, C.state(d2.items[mug], d2.cn[mug]).st], [22, 22, 'diff']);
  // Too many at once, nothing at all, not a list.
  assert.strictEqual((await countAs(sam, s, Array.from({ length: C.LIMITS.batch + 1 }, () => ({ i: I('Ribbon'), q: 1 })))).status, 400);
  assert.strictEqual((await sam('POST', `/api/c/${s.id}/count`, { counts: [] })).status, 400);
  assert.strictEqual((await sam('POST', `/api/c/${s.id}/count`, { counts: 'x' })).status, 400);
  assert.strictEqual((await sam('POST', `/api/c/${s.id}/count`, { counts: [null] })).status, 400);
});

test('many phones at once: twenty phones counting the same item in the same instant leave one first count and one second, never a lost write; six phones on different items all land', async () => {
  const s = await start();
  const phones = [];
  for (let i = 0; i < 20; i++) phones.push(await joiner(s, ['Sam', 'Priya', 'Leo', 'Bea'][i % 4]));
  const g = await viewOf(phones[0], s), mug = iid(g, 'Mug');
  const before = (await store.get('counts', s.id)).v;
  const res = await Promise.all(phones.map((c, i) => countAs(c, s, { i: mug, q: 28, n: 100 + i })));
  const ok = res.filter((r) => r.status === 200).length, refused = res.filter((r) => r.status === 409).length;
  assert.deepStrictEqual([ok, refused], [2, 18], 'a first count, a second that agrees, then it is done');
  const doc = await store.get('counts', s.id);
  assert.deepStrictEqual([doc.cn[mug].a.q, doc.cn[mug].b.q, doc.v], [28, 28, before + 2]);
  assert.notStrictEqual(doc.cn[mug].a.tg, doc.cn[mug].b.tg);
  const names = ['Candle', 'Cards', 'Wrap roll', 'Ribbon'];
  const all = await Promise.all(names.map((n, i) => countAs(phones[i], s, { i: iid(g, n), q: i + 1, n: 500 + i })));
  assert.ok(all.every((r) => r.status === 200));
  const end = await store.get('counts', s.id);
  assert.deepStrictEqual(names.map((n) => end.cn[iid(g, n)].a.q), [1, 2, 3, 4]);
  assert.strictEqual(Object.keys(end.members).length, 20);
});

test('only the organizer runs it: a counter’s act, settle, close, kick and delete are refused; a removed phone is a stranger; the organizer cannot leave', async () => {
  const s = await start();
  const sam = await joiner(s, 'Sam');
  const g = await viewOf(sam, s), mug = iid(g, 'Mug');
  for (const action of [{ t: 'details', title: 'Mine now' }, { t: 'settle', id: mug, q: 1 }, { t: 'close' }, { t: 'delitem', id: mug }, { t: 'additems', text: 'x' }, { t: 'reopen', id: mug }]) {
    const r = await sam('POST', `/api/c/${s.id}/act`, { action });
    assert.deepStrictEqual([r.status, r.data.error, r.data.code], [403, C.HOST_ONLY, 'not-organizer'], action.t);
  }
  assert.strictEqual((await sam('DELETE', `/api/c/${s.id}`)).status, 403);
  assert.strictEqual((await s.host('DELETE', `/api/c/${s.id}/me`)).status, 409);
  await countAs(sam, s, { i: mug, q: 30 });
  await sam('POST', `/api/c/${s.id}/me`, { action: { t: 'take', sid: secId(g, 'Back') } });
  const h = await viewOf(s.host, s);
  const kicked = await actOn(s, { t: 'kick', tag: h.members[0].tag });
  assert.deepStrictEqual([kicked.status, kicked.data.g.members, kicked.data.g.secs[secId(g, 'Back')].who, kicked.data.g.cn[mug].a.by], [200, [], undefined, 'Sam']);
  assert.deepStrictEqual([(await sam('GET', `/api/c/${s.id}`)).status, (await countAs(sam, s, { i: mug, q: 1 })).status], [404, 404]);
  // Leaving frees a section and keeps the counts.
  const pri = await joiner(s, 'Priya');
  await pri('POST', `/api/c/${s.id}/me`, { action: { t: 'take', sid: secId(g, 'Front') } });
  await countAs(pri, s, { i: iid(g, 'Ribbon'), q: 2 });
  assert.deepStrictEqual((await pri('DELETE', `/api/c/${s.id}/me`)).data, { ok: true });
  const doc = await store.get('counts', s.id);
  assert.deepStrictEqual([Object.keys(doc.members), doc.secs[secId(g, 'Front')].who, doc.cn[iid(g, 'Ribbon')].a.by], [[], undefined, 'Priya']);
  // The organizer deletes it.
  assert.deepStrictEqual((await s.host('DELETE', `/api/c/${s.id}`)).data, { ok: true });
  assert.strictEqual(await store.get('counts', s.id), null);
});

test('a counter is never sent a cost, a key hash or any phone’s tag - and in a blind count never what the books say - on joining, reading, counting, a refusal or after it is closed', async () => {
  const s = await start({ text: 'A-1, Candle, 24, 6.57\nMug, 31, 5.29' });
  const sam = client(); sam.log = [];
  await sam('GET', `/api/join/${s.code}`); await joiner(s, 'Sam', sam);
  const pri = await joiner(s, 'Priya');
  const g = await viewOf(sam, s), candle = iid(g, 'Candle'), mug = iid(g, 'Mug');
  await countAs(pri, s, { i: candle, q: 23 });
  await countAs(sam, s, { i: candle, q: 22 }); await countAs(sam, s, { i: mug, q: 31 }); await countAs(sam, s, { i: mug, q: 30, again: true });
  await sam('POST', `/api/c/${s.id}/me`, { action: { t: 'found', sid: Object.keys(g.secs)[0], name: 'Thing', q: 1 } });
  await sam('POST', `/api/c/${s.id}/act`, { action: { t: 'close' } });
  await actOn(s, { t: 'settle', id: candle, q: 24 }); await actOn(s, { t: 'close' });
  await viewOf(sam, s); await countAs(sam, s, { i: mug, q: 1 });
  const doc = await store.get('counts', s.id);
  const all = sam.log.join('\n');
  assert.ok(sam.log.length >= 9);
  for (const secret of [doc.host.keyHash, ...Object.keys(doc.members), '6.57', '5.29', '"c":', '"b":', '"tg"', '"full"', '"ok"', '"members"', '"keyHash"']) assert.ok(!all.includes(secret), `a counter was sent ${secret}`);
  // The two costs, as numbers of their own: the same digits inside a time or an id are not a cost.
  for (const cost of ['657', '529']) assert.ok(!new RegExp(`(?<![\\w.-])${cost}(?![\\w.-])`).test(all), `a counter was sent ${cost}`);
  assert.ok(!/"q":23\b/.test(all), 'a counter was sent somebody else’s number');
  assert.ok(!/"q":24\b/.test(all), 'a counter was sent the number the organizer settled on');
  // The organizer of an open count lets counters see the books - still never a cost.
  const o = await start({ blind: false, text: 'Candle, 24, 6.57' }); const leo = client(); leo.log = []; await joiner(o, 'Leo', leo);
  const og = await viewOf(leo, o); assert.strictEqual(og.items[iid(og, 'Candle')].b, 24);
  assert.ok(!leo.log.join('').includes('657') && !leo.log.join('').includes('"c":'));
});

test('the same 404, word for word, for an id that never was, a malformed one, one that is not yours and one that expired - and the read that finds an expired one deletes it', async () => {
  const s = await start();
  const stranger = client();
  for (const id of ['AAAAAAAAAAAAAAAA', 'short', '..%2F..%2Fx', s.id]) {
    for (const [m, p, body] of [['GET', `/api/c/${id}`], ['POST', `/api/c/${id}/count`, { counts: [{ i: 'iabc2345', q: 1 }] }], ['POST', `/api/c/${id}/me`, { action: { t: 'take' } }], ['POST', `/api/c/${id}/act`, { action: { t: 'close' } }], ['DELETE', `/api/c/${id}`], ['DELETE', `/api/c/${id}/me`]]) {
      const r = await stranger(m, p, body);
      assert.deepStrictEqual([r.status, r.data.error], [404, GONE], `${m} ${p}`);
    }
  }
  const old = new Date(Date.now() - 31 * 86400000).toISOString();
  await store.merge('counts', s.id, { updatedAt: old });
  const r = await s.host('GET', `/api/c/${s.id}`); assert.deepStrictEqual([r.status, r.data.error, r.data.code], [404, GONE, 'gone']);
  assert.strictEqual(await store.get('counts', s.id), null, 'the read deleted it');
  const s2 = await start(); await store.merge('counts', s2.id, { updatedAt: old });
  const j = await client()('GET', `/api/join/${s2.code}`); assert.deepStrictEqual([j.status, j.data.error], [404, 'No count has that code. Check it with whoever is running it.']);
  assert.strictEqual(await store.get('counts', s2.id), null);
  const fresh = await start(); await store.merge('counts', fresh.id, { updatedAt: new Date(Date.now() - 29 * 86400000).toISOString() });
  assert.strictEqual((await fresh.host('GET', `/api/c/${fresh.id}`)).status, 200);
});

test('the limiters: thirty distinct wrong codes and an address waits, even with the right one (the same dead id over and over is not guessing); ten new counts an hour from one address; forty phones fill a count', async () => {
  const s = await start();
  const guesser = client('203.0.113.50');
  for (let i = 0; i < 40; i++) assert.strictEqual((await guesser('GET', '/api/c/AAAAAAAAAAAAAAAA')).status, 404, 'the same dead id is not guessing');
  const A = C.CODE_ALPHABET;
  for (let i = 0; i < LIMITS.missesPerIp - 1; i++) assert.strictEqual((await guesser('GET', `/api/join/ZZZZ${A[i % 32]}${A[Math.floor(i / 32)]}`)).status, 404);
  const blocked = await guesser('GET', `/api/join/${s.code}`); assert.deepStrictEqual([blocked.status, blocked.data.error], [429, 'Too many wrong codes from here. Try again in a few minutes.']);
  assert.strictEqual((await client()('GET', `/api/join/${s.code}`)).status, 200, 'another address is not held up');
  const maker = '203.0.113.60';
  for (let i = 0; i < LIMITS.countsPerIp; i++) assert.strictEqual((await client(maker)('POST', '/api/counts', NEW())).status, 200);
  const eleventh = await client(maker)('POST', '/api/counts', NEW()); assert.strictEqual(eleventh.status, 429); assert.match(eleventh.data.error, /10 counts from here this hour/);
  const full = await start();
  for (let i = 0; i < C.LIMITS.members; i++) await joiner(full, 'Sam');
  const over = await client()('POST', `/api/join/${full.code}`, { name: 'Late' }); assert.deepStrictEqual([over.status, over.data.error], [409, 'This count has 40 phones in it - that’s the most one can have.']);
});

test('hostile input: a huge body is a 413, broken JSON a 400, markup never comes back, an action carries nothing beyond its own fields, and names that look like object internals are just names', async () => {
  const s = await start({ text: 'constructor, 1\n__proto__, 2\ntoString, 3\n<img src=x onerror=alert(1)>Vase, 4' });
  assert.deepStrictEqual(Object.values(s.g.items).map((x) => x.n).sort(), ['Vase', '__proto__', 'constructor', 'toString']);
  assert.ok(!JSON.stringify(s.g).includes('<img'));
  assert.strictEqual({}.polluted, undefined);
  const c = client();
  assert.strictEqual((await c('POST', '/api/counts', JSON.stringify({ name: 'Ana', title: 'x', text: 'y'.repeat(70000) }))).status, 413);
  const broken = await c('POST', '/api/counts', '{"name": '); assert.deepStrictEqual([broken.status, broken.data.error], [400, 'That request could not be read.']);
  for (const body of ['null', '[]', '"x"', '42']) assert.ok([400].includes((await c('POST', '/api/counts', body)).status), body);
  const sam = await joiner(s, 'Sam');
  const g = await viewOf(sam, s), vase = iid(g, 'Vase');
  // Extra fields on a count are dropped; keys that reach for the prototype find nothing.
  await countAs(sam, s, { i: vase, q: 4, by: 'Ana', tg: 'x', at: 1, ok: { q: 9 }, evil: '<script>' });
  const doc = await store.get('counts', s.id);
  assert.deepStrictEqual(Object.keys(doc.cn[vase]), ['a']); assert.deepStrictEqual([doc.cn[vase].a.by, Object.keys(doc.cn[vase].a).sort()], ['Sam', ['at', 'by', 'q', 'tg']]);
  for (const i of ['__proto__', 'constructor', 'a.b', 'cn', vase + '.a', '']) {
    const r = await countAs(sam, s, { i, q: 1 }); assert.strictEqual(r.status, 400, i); assert.match(r.data.error, /not in this count/);
  }
  for (const action of [{ t: 'item', id: '__proto__', n: 'x' }, { t: 'settle', id: 'a.b', q: 1 }, { t: 'delsec', sid: 'constructor' }, { t: 'kick', tag: '__proto__' }, { t: '__proto__' }, 'x', null, [1]]) {
    const r = await actOn(s, action); assert.ok([400, 404].includes(r.status), JSON.stringify(action));
  }
  for (const action of [{ t: 'found', sid: 'cn', name: 'x', q: 1 }, { t: 'take', sid: 'a.b' }, null, 'x']) assert.ok([400, 404].includes((await sam('POST', `/api/c/${s.id}/me`, { action })).status));
  const ren = await actOn(s, { t: 'item', id: vase, n: '<script>alert(1)</script>Urn', k: 'U-1', b: 4, extra: { x: 1 } });
  assert.strictEqual(ren.status, 400, 'markup in a name is refused with a reason, not quietly cut');
  const after = await store.get('counts', s.id);
  assert.deepStrictEqual(Object.keys(after).sort(), ['closed', 'cn', 'code', 'createdAt', 'host', 'id', 'items', 'members', 'secs', 'title', 'blind', 'updatedAt', 'v'].sort());
  assert.strictEqual({}.polluted, undefined);
});

test('signed in (free): the organizer keeps a count on their account and opens it as the organizer on another phone; a counter’s seat is never tied to an account; signing in is never needed', async () => {
  const s = await start();
  await register('ana.owner', s.host);
  assert.deepStrictEqual((await s.host('GET', '/api/me')).data, { signedIn: true, email: mail('ana.owner'), keep: true });
  assert.deepStrictEqual((await s.host('POST', `/api/c/${s.id}/keep`)).data, { ok: true });
  const mine = await s.host('GET', '/api/mine');
  assert.deepStrictEqual(mine.data.list.map((x) => [x.id, x.title, x.role]), [[s.id, 'Year-end', 'host']]);
  // Another phone, same account, no key cookie.
  const phone2 = client();
  assert.strictEqual((await phone2('POST', '/api/auth/login', { email: mail('ana.owner'), password: 'a long enough password' })).status, 200);
  const g = await viewOf(phone2, s); assert.deepStrictEqual([g.role, g.you.name], ['host', 'Ana']);
  assert.strictEqual((await phone2('POST', `/api/c/${s.id}/act`, { action: { t: 'details', title: 'From phone two' } })).status, 200);
  // The organizer counting on either phone is one counter.
  const mug = iid(g, 'Mug');
  await countAs(s.host, s, { i: mug, q: 28 }); const second = await countAs(phone2, s, { i: mug, q: 27 });
  assert.deepStrictEqual([second.data.g.cn[mug].a.q, second.data.g.cn[mug].b], [27, undefined], 'the same organizer fixing their own count');
  // A counter with an account cannot keep it; their seat is their browser's.
  const sam = await register('sam.counter'); await joiner(s, 'Sam', sam);
  assert.strictEqual((await sam('POST', `/api/c/${s.id}/keep`)).status, 403);
  assert.deepStrictEqual((await sam('GET', '/api/mine')).data, { list: [] });
  const samPhone2 = client(); await samPhone2('POST', '/api/auth/login', { email: mail('sam.counter'), password: 'a long enough password' });
  assert.strictEqual((await samPhone2('GET', `/api/c/${s.id}`)).status, 404);
  // Remove it from the account; delete forgets it too.
  assert.deepStrictEqual((await phone2('DELETE', `/api/mine/${s.id}`)).data, { ok: true });
  assert.deepStrictEqual((await phone2('GET', '/api/mine')).data, { list: [] });
  assert.strictEqual((await phone2('DELETE', '/api/mine/nope')).status, 400);
  assert.strictEqual((await client()('POST', `/api/c/${s.id}/keep`)).status, 401);
});

test('what the store holds: counts and the accounts’ lists - and in them no browser key, no account id, no email address; the accounts live in the shared identity store', async () => {
  const s = await start();
  await register('keeper', s.host); await s.host('POST', `/api/c/${s.id}/keep`);
  const sam = await joiner(s, 'Sam'); const g = await viewOf(sam, s);
  await countAs(sam, s, { i: iid(g, 'Mug'), q: 30, n: 5 });
  const counts = await store.list('counts'), mine = await store.list('mine');
  const dump = JSON.stringify([counts, mine]);
  for (const c of [s.host, sam]) assert.ok(!dump.includes(c.cookies.aisle_k), 'a browser key is stored');
  assert.ok(!dump.includes(AT) && !dump.includes('keeper'), 'an email address is stored');
  const users = await identityStore.list('users'); assert.ok(users.length >= 1);
  for (const u of users) assert.ok(!dump.includes(String(u.id || u.uid || '~none~')), 'an account id is stored');
  const doc = counts.find((x) => x.id === s.id);
  assert.deepStrictEqual(Object.keys(doc.host).sort(), ['keyHash', 'name', 'owner']);
  assert.deepStrictEqual(Object.values(doc.members), [{ name: 'Sam', ts: doc.members[Object.keys(doc.members)[0]].ts }]);
  assert.strictEqual(G.tagOf(sam.cookies.aisle_k, s.id), Object.keys(doc.members)[0]);
  assert.notStrictEqual(G.tagOf(sam.cookies.aisle_k, 'AAAAbbbbCCCCdddd'), Object.keys(doc.members)[0], 'a different tag in every count');
});

(async () => {
  const hostApp = express();
  hostApp.set('trust proxy', 1);
  hostApp.use('/aisle', app);
  const server = http.createServer(hostApp).listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/aisle`;
  let failed = 0;
  for (const t of tests) {
    try { await t.fn(); console.log(`  ok  ${t.name}`); } catch (err) { failed++; console.log(`  FAIL ${t.name}\n       ${err.stack.split('\n').slice(0, 30).join('\n       ')}`); }
  }
  server.close();
  console.log(`\n${tests.length - failed}/${tests.length} passed`);
  process.exit(failed ? 1 : 0);
})();
