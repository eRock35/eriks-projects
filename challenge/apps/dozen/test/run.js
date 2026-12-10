// The rules first (text, ids and the link, the sums, when two cookies are
// the same cookie, the door, what each side is shown, where things stand,
// the words, the example, the storage module), then the look, the page's
// promises and the copy, then end to end against the memory store:
//   DOZEN_MEMORY=1 node test/run.js   (or `npm test`)
//
// The HTTP half drives the real Express app mounted under /dozen, the way
// the lab mounts it, so the key cookie's path, the parser and the limiters
// run as deployed. The server's clock is stood on one evening
// (`clock.now`). Every name here is made up; phone numbers are built from
// pieces so no file carries one.

const assert = require('assert');
const fs = require('fs');
const http = require('http');
const path = require('path');
const { spawnSync } = require('child_process');
const express = require('express');

if (process.env.DOZEN_MEMORY !== '1') {
  console.error('run with DOZEN_MEMORY=1');
  process.exit(1);
}

const { app, store, identityStore, clock, LIMITS } = require('../server');
const C = require('../public/dozen-core');
const D = require('../public/demo');
const S = require('../public/dozen-store');
const G = require('../lib/swaps');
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

/* A swap built by hand for the rules: Ada's, for Saturday December 19. */
const NOW = Date.parse('2026-12-10T19:00:00Z');
const TODAY = '2026-12-10';
const B = (n) => `b${String(n).padStart(16, '0')}`;
const ADA = B(1), CHIDI = B(2), MAYA = B(3), WES = B(4);
let seq = 0;
function ctx(over) { seq++; return { now: NOW + seq, role: 'host', me: ADA, ids: [B(100 + seq)], keys: [`k${String(seq).padStart(21, '0')}`], th: `th${seq}`, ...(over || {}) }; }
const blank = (over) => ({ id: 'AAAAbbbbCCCCdddd', title: 'Maple Street cookie swap', when: '2026-12-19', take: 6, plate: 6, expect: 4, phase: 'plan', v: 1, share: 'S'.repeat(22), host: { name: 'Ada', bid: ADA, keyHash: 'h' }, bakers: { [ADA]: { name: 'Ada', at: NOW } }, votes: {}, updatedAt: new Date(NOW).toISOString(), ...(over || {}) });
const act = (doc, a, over) => C.patch(doc, C.act(doc, a, ctx(over)));
const as = (bid) => ({ role: 'guest', me: bid });
/** Ada, Chidi, Maya and Wes; the first three have picked. */
function four() {
  let d = blank();
  d = act(d, { t: 'join', name: 'Chidi' }, { role: 'guest', me: '', ids: [CHIDI] });
  d = act(d, { t: 'join', name: 'Maya' }, { role: 'guest', me: '', ids: [MAYA] });
  d = act(d, { t: 'add', name: 'Wes' }, { ids: [WES] });
  d = act(d, { t: 'cookie', bid: ADA, cookie: 'Chocolate chip', al: ['wheat', 'milk', 'egg'], yield: 24, note: 'Salted' });
  d = act(d, { t: 'cookie', bid: CHIDI, cookie: 'Snickerdoodles', al: [], said: false }, as(CHIDI));
  d = act(d, { t: 'cookie', bid: MAYA, cookie: 'Coconut macaroons', al: ['egg'] }, as(MAYA));
  return d;
}
const voting = () => act(act(four(), { t: 'cookie', bid: WES, cookie: 'Shortbread', al: [], said: true }), { t: 'phase', to: 'vote' });

test('text: cleaned to one line and a length; an email address, a link, a phone number and markup are refused with a reason, never quietly changed; a name is letters; a recipe keeps its lines and its numbers', () => {
  assert.strictEqual(C.line(`  a\n\tb ${ZW}${RLO}c  `, 20), 'a b c');
  assert.strictEqual(C.line('<b>bold</b> <script>x', 30), 'bold x');
  assert.strictEqual(C.cleanName(' ada-99 '), 'ada');
  assert.strictEqual(C.cleanName('1234'), '');
  assert.strictEqual(Array.from(C.cleanName('x'.repeat(80))).length, C.LIMITS.name);
  for (const bad of [`pip${AT}example.com`, `pip${FW_AT}example.com`, 'see https://evil.example', 'www.evil.example', `call ${PHONE}`, 'a <b> c']) {
    assert.ok(C.refuse(bad), bad);
    throwsWith(() => C.field(bad, 50, 'X'), 400, /^X: No /);
    throwsWith(() => C.cleanSwap({ title: bad }), 400, /^The swap’s name: No /);
    throwsWith(() => C.act(four(), { t: 'cookie', bid: ADA, cookie: bad }, ctx()), 400, /^Your cookie: No /);
    throwsWith(() => C.act(four(), { t: 'cookie', bid: ADA, cookie: 'Shortbread', note: bad }, ctx()), 400, /^Your note: No /);
    assert.strictEqual(C.cleanName(bad), '');
  }
  assert.strictEqual(C.esc('<a href="x">&\'</a>'), '&lt;a href=&quot;x&quot;&gt;&amp;&#39;&lt;/a&gt;');
  assert.deepStrictEqual([C.listOf([]), C.listOf(['a']), C.listOf(['a', 'b']), C.listOf(['a', 'b', 'c']), C.listOf(['a', 'b', 'c', 'd'], 3)], ['', 'a', 'a and b', 'a, b and c', 'a, b and 2 more']);
  assert.deepStrictEqual([C.plural(1, 'batch', 'batches'), C.plural(2, 'batch', 'batches'), C.plural(2, 'cookie')], ['1 batch', '2 batches', '2 cookies']);
  // A recipe: lines kept, blank runs folded, its temperatures and times let through.
  const recipe = '  2 1/2 cups flour \r\n1 tsp salt\n\n\n\nBake at 350 for 10-12 minutes. Makes 24.  \n\n';
  assert.strictEqual(C.block(recipe), '2 1/2 cups flour\n1 tsp salt\n\nBake at 350 for 10-12 minutes. Makes 24.');
  assert.strictEqual(C.refuse('350. 10-12 24'), 'No phone numbers or long numbers, please.');
  assert.strictEqual(C.refuse('350. 10-12 24', true), '');
  for (const bad of [`ask pip${AT}example.com`, 'from https://recipes.example/x', '<b>butter</b>', `ring ${PHONE} 22`]) throwsWith(() => C.block(bad, 'The recipe'), 400, /^The recipe: No /);
  assert.match(C.refuse('www.x.example', true), /paste the recipe itself/);
  assert.strictEqual(Array.from(C.block('x'.repeat(9000))).length, C.LIMITS.recipe);
  assert.strictEqual(C.block(Array.from({ length: 200 }, (_, i) => `line ${i}`).join('\n')).split('\n').length, C.LIMITS.recipeLines);
  assert.strictEqual(C.block(`a${ZW}${RLO}b`), 'ab');
});

test('ids, keys and the link: a baker’s id is safe as a key inside a document; the link’s key rides after the #, and only a whole, well-formed link is read; days are real calendar days', () => {
  assert.ok(C.isSwapId('A'.repeat(16)) && C.isKey('k'.repeat(22)) && !C.isSwapId('A'.repeat(15)) && !C.isKey('k'.repeat(23)));
  assert.ok(C.isBid(ADA) && C.isBid(G.newBid()) && /^[a-z][a-z0-9]*$/.test(G.newBid()));
  for (const bad of ['b123', `B${'0'.repeat(16)}`, `b${'g'.repeat(16)}`, '__proto__', 'constructor', '', null, 7, `b${'0'.repeat(17)}`]) assert.ok(!C.isBid(bad), String(bad));
  assert.match(C.newKey((n) => n - 1), /^-{22}$/);
  assert.strictEqual(C.newBid(() => 15), `b${'f'.repeat(16)}`);
  const link = C.joinLink('https://x.example/dozen/', 'A'.repeat(16), 'k'.repeat(22));
  assert.strictEqual(link, `https://x.example/dozen/#join=${'A'.repeat(16)}.${'k'.repeat(22)}`);
  assert.deepStrictEqual(C.parseJoin(new URL(link).hash), { id: 'A'.repeat(16), k: 'k'.repeat(22) });
  for (const bad of ['', '#join=', `#join=${'A'.repeat(16)}`, `#join=${'A'.repeat(16)}.${'k'.repeat(21)}`, `#join=${'A'.repeat(16)}.${'k'.repeat(22)}&x=1`, '#try']) assert.strictEqual(C.parseJoin(bad), null, bad);
  assert.deepStrictEqual(C.parseMe(`${ADA}.${'k'.repeat(22)}`), { bid: ADA, k: 'k'.repeat(22) });
  for (const bad of ['', ADA, `${ADA}.short`, `x.${'k'.repeat(22)}`, null, {}, `${ADA}.${'k'.repeat(22)}.x`]) assert.strictEqual(C.parseMe(bad), null);
  assert.deepStrictEqual(['2026-12-19', '2026-02-29', '2026-13-01', '2026-12-9', '', null, '1999-12-08'].map(C.cleanDay), ['2026-12-19', '', '', '', '', '', '']);
  assert.deepStrictEqual([C.dayWords('2026-12-19'), C.dayWords('2026-12-19', true), C.dayWords('nope')], ['Sat, Dec 19', 'Saturday, Dec 19', '']);
  assert.deepStrictEqual(['2026-12-19', '2026-12-11', '2026-12-10', '2026-12-09', '2026-12-01', '', 'x'].map((d) => C.untilWords(TODAY, d)), ['in 9 days', 'tomorrow', 'today', 'yesterday', '9 days ago', '', '']);
  assert.strictEqual(C.untilWords('', '2026-12-19'), '');
});

test('the sums: with N bakers each taking some of every OTHER kind home, a baker bakes take x (N - 1) plus the tasting extras; said in dozens when it comes out even; batches round up', () => {
  assert.deepStrictEqual(C.sums(8, 6, 6), { n: 8, take: 6, plate: 6, swap: 42, bake: 48, home: 42, kinds: 7 });
  assert.deepStrictEqual(C.sums(12, 12, 0), { n: 12, take: 12, plate: 0, swap: 132, bake: 132, home: 132, kinds: 11 });
  assert.strictEqual(C.sums(1, 6, 6).n, 2, 'never fewer than two bakers');
  assert.strictEqual(C.sums('x', 6, 0).bake, 6);
  for (let n = 2; n <= 40; n++) for (const [take] of C.TAKES) for (const [plate] of C.PLATES) {
    const m = C.sums(n, take, plate);
    // Everything baked for the swap is taken home by somebody: n bakers x what each gives = n x what each takes.
    assert.strictEqual(n * m.swap, n * m.home); assert.strictEqual(m.bake - m.plate, take * (n - 1)); assert.strictEqual(m.home, take * m.kinds);
  }
  assert.deepStrictEqual([12, 48, 42, 18, 30, 21, 1, 6, 0].map(C.dozens), ['1 dozen', '4 dozen', '3 and a half dozen', '1 and a half dozen', '2 and a half dozen', '21 cookies', '1 cookie', '6 cookies', '0 cookies']);
  assert.deepStrictEqual([C.batches(48, 24), C.batches(48, 36), C.batches(48, 20), C.batches(48, 0), C.batches(48, 'x'), C.batches(48, 200)], [2, 2, 3, 0, 0, 1]);
  assert.strictEqual(C.bakeWords(C.sums(8, 6, 6)), 'Bake 48 (4 dozen): 6 for each of the other 7 bakers, plus 6 to taste on the day.');
  assert.strictEqual(C.bakeWords(C.sums(2, 3, 0)), 'Bake 3: 3 for each of the other 1 baker.');
  assert.strictEqual(C.bakeWords(C.sums(5, 4, 0)), 'Bake 16: 4 for each of the other 4 bakers.');
  assert.deepStrictEqual(C.TAKES.map((t) => t[0]), [3, 4, 6, 12]); assert.deepStrictEqual(C.PLATES.map((t) => t[0]), [0, 6, 12]);
});

test('the same cookie by another name: plurals, capitals, hyphens, accents and the word "cookies" make no difference - a different cookie does', () => {
  const same = ['Snickerdoodles', 'snickerdoodle', 'SNICKER-DOODLES', ' Snickerdoodle cookies ', 'snicker doodle cookie'];
  assert.strictEqual(new Set(same.map(C.cookieKey)).size, 1);
  assert.strictEqual(C.cookieKey(`Cr${ch(0xE8)}me br${ch(0xFB)}l${ch(0xE9)}e`), 'cremebrulee');
  assert.strictEqual(C.cookieKey('Salt & pepper'), 'saltandpepper');
  for (const [a, b] of [['Chocolate chip', 'Brown-butter chocolate chip'], ['Coconut macaroons', 'French macarons'], ['Gingersnaps', 'Gingerbread people'], ['Peanut butter blossoms', 'Peanut butter criss-cross']]) assert.notStrictEqual(C.cookieKey(a), C.cookieKey(b), a);
  assert.deepStrictEqual(['', '!!!', '   ', null, {}, ['x']].map(C.cookieKey), ['', '', '', '', '', '']);
  assert.strictEqual(C.cookieKey('Oreos'), 'oreo'); assert.strictEqual(C.cookieKey('Yes'), 'yes', 'a very short name is left alone');
});

test('the ideas: forty cookies people really bring, no two the same cookie, each with what the usual recipe holds from the seven asked about - a start for the baker, never a claim', () => {
  assert.strictEqual(C.IDEAS.length, 40);
  assert.strictEqual(new Set(C.IDEAS.map((i) => C.cookieKey(i[0]))).size, 40);
  for (const [name, al] of C.IDEAS) {
    assert.ok(name && !C.refuse(name) && C.line(name, C.LIMITS.cookie) === name, name);
    assert.deepStrictEqual(C.cleanAl(al), al, `${name}: known, in order, none twice`);
  }
  assert.deepStrictEqual(C.ALLERGENS.map((a) => a[0]), ['milk', 'egg', 'wheat', 'peanut', 'treenut', 'soy', 'sesame']);
  const of = (n) => C.IDEAS.find((i) => i[0] === n)[1];
  assert.ok(of('Peanut butter blossoms').includes('peanut') && of('Snowballs').includes('treenut') && of('Tahini cookies').includes('sesame') && !of('Coconut macaroons').includes('wheat') && !of('Shortbread').includes('egg'));
  // Whatever is on the table is no longer offered.
  const free = C.freeIdeas(C.view(four(), 'host', ADA));
  assert.strictEqual(free.length, 37);
  assert.ok(!free.some((i) => ['Chocolate chip', 'Snickerdoodles', 'Coconut macaroons'].includes(i[0])));
  assert.deepStrictEqual(C.cleanAl(['soy', 'milk', 'milk', 'gluten', '__proto__', 7, null]), ['milk', 'soy']);
  assert.deepStrictEqual(C.cleanAl({ length: 2 }), []);
});

test('what a swap may hold: a name (or "Cookie swap"), a real day or none, 3, 4, 6 or 12 to take home, 0, 6 or 12 extra, 2 to 40 bakers - anything else is the default, a bad date is refused', () => {
  assert.deepStrictEqual(C.cleanSwap({}), { title: 'Cookie swap', when: '', take: 6, plate: 6, expect: 6 });
  assert.deepStrictEqual(C.cleanSwap(null), { title: 'Cookie swap', when: '', take: 6, plate: 6, expect: 6 });
  assert.deepStrictEqual(C.cleanSwap({ title: `  Maple ${RLO} Street `, when: '2026-12-19', take: 12, plate: 0, expect: 40 }), { title: 'Maple Street', when: '2026-12-19', take: 12, plate: 0, expect: 40 });
  assert.deepStrictEqual(C.cleanSwap({ take: 5, plate: 7, expect: 41 }), { title: 'Cookie swap', when: '', take: 6, plate: 6, expect: 6 });
  assert.deepStrictEqual(C.cleanSwap({ take: '12', plate: '0', expect: '9.7' }), { title: 'Cookie swap', when: '', take: 12, plate: 0, expect: 9 });
  assert.strictEqual(C.cleanSwap({ expect: 1 }).expect, 6);
  for (const bad of ['2026-02-30', 'tomorrow', '12/19/2026', '2026-12-19T10:00']) throwsWith(() => C.cleanSwap({ when: bad }), 400, /not a day on the calendar/);
  assert.strictEqual(Array.from(C.cleanSwap({ title: 'x'.repeat(200) }).title).length, C.LIMITS.title);
});

test('joining and adding: a phone with the link joins under a first name, once, and is handed a place of its own; the starter adds someone by hand, with no key; forty bakers and the sheet is full', () => {
  let d = blank();
  const c = C.act(d, { t: 'join', name: ' chidi 2 ' }, ctx({ role: 'guest', me: '', ids: [CHIDI], th: 'HASH' }));
  assert.deepStrictEqual([c.made, Object.keys(c.set), c.set[`bakers.${CHIDI}`].name, c.set[`bakers.${CHIDI}`].th], [CHIDI, [`bakers.${CHIDI}`], 'chidi', 'HASH']);
  d = C.patch(d, c);
  throwsWith(() => C.act(d, { t: 'join', name: 'Chidi' }, ctx(as(CHIDI))), 409, /already on the sheet/);
  throwsWith(() => C.act(d, { t: 'join', name: '' }, ctx({ role: 'guest', me: '' })), 400, /first name/);
  throwsWith(() => C.act(d, { t: 'join', name: `x${AT}y.co` }, ctx({ role: 'guest', me: '' })), 400, /first name/);
  throwsWith(() => C.act(d, { t: 'join', name: 'Eve' }, ctx({ role: 'guest', me: '', ids: ['__proto__'] })), 500);
  throwsWith(() => C.act(d, { t: 'join', name: 'Eve' }, ctx({ role: 'guest', me: '', ids: [CHIDI] })), 500, /Try again/);
  // Two bakers may share a first name: they are different rows.
  d = act(d, { t: 'join', name: 'Chidi' }, { role: 'guest', me: '', ids: [MAYA] });
  assert.deepStrictEqual(C.bids(d).map((b) => d.bakers[b].name), ['Ada', 'chidi', 'Chidi']);
  throwsWith(() => C.act(d, { t: 'add', name: 'Wes' }, ctx(as(CHIDI))), 403, /Only whoever started/);
  d = act(d, { t: 'add', name: 'Wes' }, { ids: [WES], th: 'IGNORED' });
  assert.deepStrictEqual(Object.keys(d.bakers[WES]).sort(), ['at', 'name'], 'a baker added by hand holds no key');
  for (let i = 0; d && C.bids(d).length < C.LIMITS.bakers; i++) d = act(d, { t: 'add', name: 'Extra' }, { ids: [B(500 + i)] });
  throwsWith(() => C.act(d, { t: 'add', name: 'One more' }, ctx()), 409, /full: 40 bakers/);
  throwsWith(() => C.act(d, { t: 'join', name: 'One more' }, ctx({ role: 'guest', me: '' })), 409, /full/);
});

test('picking a cookie: yours alone - the second to pick it is told who has it; what is in it is the seven or "none of these", and unsaid is not "none"; a batch size and a note; only that baker or the starter', () => {
  let d = four();
  assert.deepStrictEqual([d.bakers[ADA].cookie, d.bakers[ADA].al, d.bakers[ADA].said, d.bakers[ADA].yield, d.bakers[ADA].note], ['Chocolate chip', ['milk', 'egg', 'wheat'], true, 24, 'Salted']);
  const shown = C.view(d, 'host', ADA).bakers;
  assert.deepStrictEqual([shown[CHIDI].said, shown[CHIDI].al, shown[MAYA].said], [false, [], true]);
  for (const dup of ['snickerdoodle', 'SNICKERDOODLE COOKIES', 'Snicker-doodles']) throwsWith(() => C.act(d, { t: 'cookie', bid: MAYA, cookie: dup }, ctx(as(MAYA))), 409, /^Chidi is already bringing Snickerdoodles\. Pick another/);
  assert.strictEqual((() => { try { C.act(d, { t: 'cookie', bid: MAYA, cookie: 'Snickerdoodles' }, ctx(as(MAYA))); } catch (e) { return e.code; } return ''; })(), 'taken');
  // Your own cookie renamed to itself is not a clash; a different one is fine.
  d = act(d, { t: 'cookie', bid: CHIDI, cookie: 'snickerdoodles', al: [], said: true }, as(CHIDI));
  assert.deepStrictEqual([d.bakers[CHIDI].cookie, d.bakers[CHIDI].said, d.bakers[CHIDI].al || []], ['snickerdoodles', true, []]);
  d = act(d, { t: 'cookie', bid: MAYA, cookie: 'Brown-butter snickerdoodles', al: ['egg', 'nope', 'milk'], yield: 30.9, note: 'x' }, as(MAYA));
  assert.deepStrictEqual([d.bakers[MAYA].al, d.bakers[MAYA].yield, d.bakers[MAYA].said], [['milk', 'egg'], 30, true]);
  // Not yours to change; the starter may (for someone with no phone).
  throwsWith(() => C.act(d, { t: 'cookie', bid: ADA, cookie: 'Mine now' }, ctx(as(CHIDI))), 403, /Only that baker/);
  throwsWith(() => C.act(d, { t: 'cookie', bid: WES, cookie: 'Shortbread' }, ctx({ role: 'guest', me: '' })), 403);
  d = act(d, { t: 'cookie', bid: WES, cookie: 'Shortbread', al: ['milk', 'wheat'], yield: 9999 });
  assert.deepStrictEqual([d.bakers[WES].cookie, d.bakers[WES].yield || 0], ['Shortbread', 0]);
  throwsWith(() => C.act(d, { t: 'cookie', bid: B(999), cookie: 'x' }, ctx()), 404, /isn’t on the sheet/);
  throwsWith(() => C.act(d, { t: 'cookie', bid: '__proto__', cookie: 'x' }, ctx()), 404);
  throwsWith(() => C.act(d, { t: 'cookie', bid: ADA, cookie: '!!!' }, ctx()), 400, /letters in it/);
  // The same again writes nothing.
  assert.deepStrictEqual(C.act(d, { t: 'cookie', bid: WES, cookie: 'Shortbread', al: ['wheat', 'milk'], yield: 0, note: '' }, ctx()), { set: {}, del: [] });
  // Only what changed is written - a patch of keys, never the row.
  assert.deepStrictEqual(C.act(d, { t: 'cookie', bid: WES, cookie: 'Shortbread', al: ['wheat', 'milk'], note: 'Scottish' }, ctx()), { set: { [`bakers.${WES}.note`]: 'Scottish' }, del: [] });
});

test('giving a cookie up frees it for someone else and takes its recipe and the votes for it with it', () => {
  let d = voting();
  d = act(d, { t: 'recipe', bid: MAYA, text: 'Egg whites\nCoconut' }, as(MAYA));
  d = act(d, { t: 'vote', for: MAYA }, as(CHIDI));
  d = act(d, { t: 'vote', for: MAYA });
  d = act(d, { t: 'vote', for: ADA }, as(MAYA));
  const c = C.act(d, { t: 'cookie', bid: MAYA, cookie: '' }, ctx(as(MAYA)));
  assert.deepStrictEqual(c.del.sort(), [`votes.${ADA}`, `votes.${CHIDI}`]);
  d = C.patch(d, c);
  assert.deepStrictEqual([d.bakers[MAYA].cookie, d.bakers[MAYA].al, d.bakers[MAYA].said, d.bakers[MAYA].recipe, d.votes], ['', [], false, '', { [MAYA]: ADA }]);
  d = act(d, { t: 'cookie', bid: CHIDI, cookie: 'Coconut macaroons', al: ['egg'] }, as(CHIDI));
  assert.strictEqual(d.bakers[CHIDI].cookie, 'Coconut macaroons');
});

test('the recipe: pasted as text by its baker (or the starter), only once there is a cookie; everyone with the link reads it', () => {
  let d = four();
  throwsWith(() => C.act(d, { t: 'recipe', bid: WES, text: 'Butter' }, ctx()), 400, /Pick the cookie first/);
  throwsWith(() => C.act(d, { t: 'recipe', bid: ADA, text: 'Butter' }, ctx(as(CHIDI))), 403);
  d = act(d, { t: 'recipe', bid: CHIDI, text: ' 1 cup sugar \n\n\n 2 tsp cinnamon ' }, as(CHIDI));
  assert.strictEqual(d.bakers[CHIDI].recipe, '1 cup sugar\n\n2 tsp cinnamon');
  assert.deepStrictEqual(C.act(d, { t: 'recipe', bid: CHIDI, text: '1 cup sugar\n\n2 tsp cinnamon' }, ctx(as(CHIDI))), { set: {}, del: [] });
  assert.strictEqual(C.view(d, 'guest', '').bakers[CHIDI].recipe, '1 cup sugar\n\n2 tsp cinnamon');
  d = act(d, { t: 'recipe', bid: CHIDI, text: '' });
  assert.strictEqual(d.bakers[CHIDI].recipe, '');
  throwsWith(() => C.act(d, { t: 'recipe', bid: CHIDI, text: 'see www.x.example' }, ctx()), 400, /^The recipe: No links/);
});

test('names and leaving: a baker renames or removes their own row, the starter anyone’s - but whoever started the swap stays on the sheet; a baker who leaves takes their vote and the votes for them', () => {
  let d = voting();
  d = act(d, { t: 'name', bid: CHIDI, name: 'Chid' }, as(CHIDI));
  d = act(d, { t: 'name', bid: ADA, name: 'Adaeze' });
  assert.deepStrictEqual([d.bakers[CHIDI].name, d.bakers[ADA].name, d.host.name], ['Chid', 'Adaeze', 'Adaeze']);
  throwsWith(() => C.act(d, { t: 'name', bid: MAYA, name: 'Eve' }, ctx(as(CHIDI))), 403);
  throwsWith(() => C.act(d, { t: 'name', bid: CHIDI, name: '99' }, ctx(as(CHIDI))), 400, /first name/);
  assert.deepStrictEqual(C.act(d, { t: 'name', bid: CHIDI, name: 'Chid' }, ctx(as(CHIDI))), { set: {}, del: [] });
  throwsWith(() => C.act(d, { t: 'remove', bid: ADA }, ctx()), 400, /stays on the sheet/);
  throwsWith(() => C.act(d, { t: 'remove', bid: MAYA }, ctx(as(CHIDI))), 403);
  d = act(d, { t: 'vote', for: MAYA }, as(CHIDI));
  d = act(d, { t: 'vote', for: CHIDI }, as(MAYA));
  d = act(d, { t: 'vote', for: CHIDI });
  d = act(d, { t: 'remove', bid: CHIDI }, as(CHIDI));
  assert.ok(!d.bakers[CHIDI]);
  assert.deepStrictEqual(d.votes, {}, 'their vote, and the votes for them, went with them');
  d = act(d, { t: 'remove', bid: WES });
  assert.deepStrictEqual(C.bids(d), [ADA, MAYA]);
  throwsWith(() => C.act(d, { t: 'remove', bid: WES }, ctx()), 404);
});

test('whoever started it keeps the details, the steps and the link: a baker with the link gets a 403 for those; the number expected never drops below the number on the sheet', () => {
  let d = four();
  for (const a of [{ t: 'details', title: 'Mine' }, { t: 'phase', to: 'vote' }, { t: 'relink' }, { t: 'add', name: 'Eve' }]) {
    throwsWith(() => C.act(d, a, ctx(as(CHIDI))), 403, /Only whoever started the swap/);
    throwsWith(() => C.act(d, a, ctx({ role: 'guest', me: '' })), 403);
  }
  assert.deepStrictEqual(C.HOST_ONLY, ['add', 'details', 'phase', 'relink']);
  d = act(d, { t: 'details', title: 'Elm Row swap', when: '', take: 12, plate: 0, expect: 2 });
  assert.deepStrictEqual([d.title, d.when, d.take, d.plate, d.expect], ['Elm Row swap', '', 12, 0, 4]);
  assert.deepStrictEqual(C.act(d, { t: 'details', title: 'Elm Row swap', when: '', take: 12, plate: 0, expect: 4 }, ctx()), { set: {}, del: [] });
  throwsWith(() => C.act(d, { t: 'details', when: '2026-02-30' }, ctx()), 400);
  d = act(d, { t: 'relink' }, { keys: ['N'.repeat(22)] });
  assert.strictEqual(d.share, 'N'.repeat(22));
  throwsWith(() => C.act(d, { t: 'relink' }, ctx({ keys: ['short'] })), 500);
  for (const a of [null, 7, 'join', [], {}, { t: 7 }, { t: 'nope' }, { t: '__proto__' }, { t: 'constructor' }]) throwsWith(() => C.act(d, a, ctx()), 400, /not something Dozen can do/);
});

test('the vote: opened by the starter once two cookies are on the table; one vote a baker, never for your own, changeable until it is announced; calling it off throws the votes away', () => {
  let d = blank();
  throwsWith(() => C.act(d, { t: 'phase', to: 'vote' }, ctx()), 400, /at least two cookies/);
  d = four();
  throwsWith(() => C.act(d, { t: 'vote', for: ADA }, ctx(as(CHIDI))), 409, /isn’t open yet/);
  throwsWith(() => C.act(d, { t: 'phase', to: 'done' }, ctx()), 409, /Open the vote first/);
  throwsWith(() => C.act(d, { t: 'phase', to: 'party' }, ctx()), 400, /not a step/);
  assert.deepStrictEqual(C.act(d, { t: 'phase', to: 'plan' }, ctx()), { set: {}, del: [] });
  d = act(d, { t: 'phase', to: 'vote' });
  throwsWith(() => C.act(d, { t: 'vote', for: ADA }, ctx({ role: 'guest', me: '' })), 403, /Bakers vote/);
  throwsWith(() => C.act(d, { t: 'vote', for: ADA }, ctx({ role: 'guest', me: B(999) })), 403);
  throwsWith(() => C.act(d, { t: 'vote', for: CHIDI }, ctx(as(CHIDI))), 400, /Not your own/);
  throwsWith(() => C.act(d, { t: 'vote', for: WES }, ctx(as(CHIDI))), 400, /no cookie on the table/);
  throwsWith(() => C.act(d, { t: 'vote', for: B(999) }, ctx(as(CHIDI))), 404);
  throwsWith(() => C.act(d, { t: 'vote', for: '__proto__' }, ctx(as(CHIDI))), 404);
  d = act(d, { t: 'vote', for: ADA }, as(CHIDI));
  assert.deepStrictEqual(C.act(d, { t: 'vote', for: ADA }, ctx(as(CHIDI))), { set: {}, del: [] }, 'the same vote twice writes nothing');
  d = act(d, { t: 'vote', for: MAYA }, as(CHIDI));
  assert.deepStrictEqual(d.votes, { [CHIDI]: MAYA }, 'changed, not added');
  d = act(d, { t: 'vote', for: '' }, as(CHIDI));
  assert.deepStrictEqual(d.votes, {});
  assert.deepStrictEqual(C.act(d, { t: 'vote', for: '' }, ctx(as(CHIDI))), { set: {}, del: [] });
  // A baker the starter added by hand has no phone: the starter's own vote is the starter's.
  d = act(d, { t: 'vote', for: MAYA });
  assert.deepStrictEqual(d.votes, { [ADA]: MAYA });
  d = act(d, { t: 'vote', for: ADA }, as(CHIDI));
  let done = act(d, { t: 'phase', to: 'done' });
  throwsWith(() => C.act(done, { t: 'vote', for: MAYA }, ctx(as(CHIDI))), 409, /has closed/);
  done = act(done, { t: 'phase', to: 'vote' });
  assert.deepStrictEqual(done.votes, d.votes, 'reopened, the votes stand');
  const off = C.act(d, { t: 'phase', to: 'plan' }, ctx());
  assert.deepStrictEqual([off.set, off.del.sort()], [{ phase: 'plan' }, [`votes.${ADA}`, `votes.${CHIDI}`]]);
});

test('what each side is shown: everyone gets the sheet; nobody is sent a key hash, an account tag or a baker’s key hash, and only the starter the link key; while the vote is open a phone is sent its own vote and how many have voted - never who chose what, and no count per cookie until it is announced', () => {
  let d = voting();
  d.host.owner = 'OWNER'; d.bakers[CHIDI].th = 'SECRET-HASH';
  d = act(d, { t: 'vote', for: MAYA }, as(CHIDI));
  d = act(d, { t: 'vote', for: MAYA });
  d = act(d, { t: 'vote', for: ADA }, as(MAYA));
  const host = C.view(d, 'host', ADA), chidi = C.view(d, 'guest', CHIDI), reader = C.view(d, 'guest', '');
  for (const v of [host, chidi, reader]) {
    const j = JSON.stringify(v);
    assert.ok(!j.includes('SECRET-HASH') && !j.includes('OWNER') && !j.includes('keyHash') && !j.includes('"th"') && !j.includes('"votes"') && !j.includes('tally'));
    assert.deepStrictEqual(Object.keys(v.bakers), [ADA, CHIDI, MAYA, WES]);
    assert.deepStrictEqual(Object.keys(v.bakers[ADA]).sort(), ['al', 'at', 'cookie', 'name', 'note', 'recipe', 'said', 'yield']);
    assert.strictEqual(v.voted, 3);
  }
  assert.deepStrictEqual([host.role, host.me, host.myVote, host.share], ['host', ADA, MAYA, 'S'.repeat(22)]);
  assert.deepStrictEqual([chidi.role, chidi.me, chidi.myVote, 'share' in chidi], ['guest', CHIDI, MAYA, false]);
  assert.deepStrictEqual([reader.me, reader.myVote, 'share' in reader], ['', '', false]);
  // The only way a view differs between two bakers is who they are and their own vote.
  const maya = C.view(d, 'guest', MAYA);
  assert.deepStrictEqual({ ...maya, me: '', myVote: '' }, { ...chidi, me: '', myVote: '' });
  // A baker id that is not on the sheet is nobody.
  assert.strictEqual(C.view(d, 'guest', B(999)).me, '');
  // Announced: now the count, to everyone - still never who.
  const done = act(d, { t: 'phase', to: 'done' });
  assert.deepStrictEqual(C.view(done, 'guest', '').tally, { [MAYA]: 2, [ADA]: 1 });
  assert.ok(!JSON.stringify(C.view(done, 'guest', '')).includes('"votes"'));
  // Votes that mean nothing are not counted: for yourself, for nobody, by nobody, for a baker with no cookie.
  const odd = { ...d, votes: { [CHIDI]: CHIDI, [MAYA]: B(999), [B(998)]: ADA, [ADA]: WES, [WES]: B(4) } };
  odd.bakers = { ...d.bakers, [WES]: { name: 'Wes', at: 9e15 } };
  assert.strictEqual(C.view(odd, 'host', ADA).voted, 0);
  // Planning: no vote is shown at all.
  const plan = { ...d, phase: 'plan' };
  assert.deepStrictEqual([C.view(plan, 'host', ADA).voted, C.view(plan, 'host', ADA).myVote], [0, '']);
  assert.strictEqual(C.view({ ...d, phase: 'nope' }, 'host', ADA).phase, 'plan');
});

test('where things stand, worked out on every read and never stored: the sum for the bakers expected or on the sheet (whichever is more), who has not picked, what is unsaid, batches from a baker’s own yield, the favourite - or a tie, or nobody', () => {
  let d = four();
  let g = C.view(d, 'host', ADA), s = C.state(g, TODAY);
  assert.deepStrictEqual([s.n, s.sums.n, s.sums.bake, s.claimed.length, s.undecided.map((b) => b.name), s.unsaid.map((b) => b.name), s.until, s.phase], [4, 4, 24, 3, ['Wes'], ['Chidi'], 'in 9 days', 'plan']);
  assert.deepStrictEqual([s.me.name, s.me.mine, s.me.host, s.me.batches, s.bakers[1].batches, s.bakers[1].mine], ['Ada', true, true, 1, 0, false]);
  assert.strictEqual(C.headWords(g, s), 'Sat, Dec 19 - in 9 days · 4 bakers · 3 cookies picked');
  // Eight expected: the sum is for eight, before they have joined.
  g = C.view({ ...d, expect: 8 }, 'guest', CHIDI); s = C.state(g, '');
  assert.deepStrictEqual([s.sums.n, s.sums.bake, s.bakers[0].batches, s.me.name], [8, 48, 2, 'Chidi']);
  assert.strictEqual(C.headWords(g, s), 'Sat, Dec 19 · 4 bakers of 8 · 3 cookies picked');
  assert.strictEqual(C.headWords(C.view({ ...d, when: '' }, 'host', ADA), C.state(C.view({ ...d, when: '' }, 'host', ADA), TODAY)), '4 bakers · 3 cookies picked');
  // More joined than expected: the sum grows with them.
  let big = { ...d, expect: 2 };
  assert.strictEqual(C.state(C.view(big, 'host', ADA), '').sums.n, 4);
  assert.strictEqual(C.state(C.view(d, 'guest', ''), '').me, null);
  // The favourite.
  d = voting();
  d = act(d, { t: 'vote', for: MAYA }, as(CHIDI)); d = act(d, { t: 'vote', for: MAYA }); d = act(d, { t: 'vote', for: ADA }, as(MAYA));
  s = C.state(C.view(d, 'guest', CHIDI), '');
  assert.deepStrictEqual([s.phase, s.voted, s.voters, s.myVote, s.results, s.winners], ['vote', 3, 4, MAYA, [], []], 'nothing to announce yet');
  let done = act(d, { t: 'phase', to: 'done' });
  s = C.state(C.view(done, 'guest', ''), '');
  assert.deepStrictEqual(s.results.map((r) => [r.cookie, r.name, r.votes]), [['Coconut macaroons', 'Maya', 2], ['Chocolate chip', 'Ada', 1], ['Shortbread', 'Wes', 0], ['Snickerdoodles', 'Chidi', 0]]);
  assert.deepStrictEqual(s.winners.map((r) => r.name), ['Maya']);
  done = act(act(act(voting(), { t: 'vote', for: MAYA }, as(CHIDI)), { t: 'vote', for: ADA }, as(MAYA)), { t: 'phase', to: 'done' });
  assert.deepStrictEqual(C.state(C.view(done, 'host', ADA), '').winners.map((r) => r.name).sort(), ['Ada', 'Maya'], 'a tie is a tie');
  const none = act(voting(), { t: 'phase', to: 'done' });
  assert.deepStrictEqual(C.state(C.view(none, 'host', ADA), '').winners, []);
});

test('what is in it, in words - and "can I eat it?": a cookie whose baker said nothing is "ask", never "fine"; the baker’s word is said to be the baker’s', () => {
  const g = C.view(four(), 'host', ADA), s = C.state(g, '');
  assert.deepStrictEqual(s.bakers.map((b) => b.words), ['Contains milk, egg and wheat (gluten)', 'Ask the baker what is in it', 'Contains egg', '']);
  assert.strictEqual(C.alWords({ cookie: 'x', said: true, al: [] }), 'None of the seven, says the baker');
  const [ada, chidi, maya] = s.bakers;
  assert.deepStrictEqual(C.safeFor(ada, ['wheat', 'peanut', 'milk']), { is: 'no', hit: ['milk', 'wheat'] });
  assert.deepStrictEqual(C.safeFor(maya, ['wheat', 'peanut']), { is: 'ok', hit: [] });
  assert.deepStrictEqual(C.safeFor(chidi, ['wheat']), { is: 'ask', hit: [] });
  assert.deepStrictEqual(C.safeFor(chidi, []), { is: 'ask', hit: [] });
  assert.deepStrictEqual(C.safeFor(maya, ['nope', '__proto__']), { is: 'ok', hit: [] });
  const js = read('public/app.js');
  assert.ok(js.includes('This is what each baker said - not a promise. Home kitchens share their crumbs, so if it matters, ask the baker.'));
  assert.ok(!/allergen[- ]free|safe to eat|guarantee/i.test(js + read('public/dozen-core.js').replace(/\/\*[\s\S]*?\*\//g, '')), 'no promise the app cannot keep');
});

test('the words: the invitation says the sum and carries the link; the sheet and the recipe book paste as plain text', () => {
  let d = act({ ...four(), expect: 8 }, { t: 'recipe', bid: ADA, text: 'Butter\nSugar' });
  const g = C.view(d, 'host', ADA);
  assert.strictEqual(C.inviteText(g, 'LINK'), 'Maple Street cookie swap - Saturday, Dec 19\nEveryone bakes one kind and goes home with 6 of every other. Bake 48 (4 dozen): 6 for each of the other 7 bakers, plus 6 to taste on the day. Bring a tin to carry yours home.\nPick your cookie here, so nobody doubles up:\nLINK');
  assert.strictEqual(C.sheetText(g), 'Maple Street cookie swap - Saturday, Dec 19\nBake 48 (4 dozen): 6 for each of the other 7 bakers, plus 6 to taste on the day.\n\nAda: Chocolate chip (contains milk, egg and wheat (gluten))\nChidi: Snickerdoodles (ask the baker what is in it)\nMaya: Coconut macaroons (contains egg)\nWes: not picked yet');
  assert.strictEqual(C.bookText(g), 'Maple Street cookie swap - the recipes\n\nChocolate chip - Ada\nContains milk, egg and wheat (gluten).\nButter\nSugar');
  assert.strictEqual(C.inviteText(C.view({ ...d, when: '' }, 'host', ADA), 'L').split('\n')[0], 'Maple Street cookie swap');
});

test('a swap is kept 60 days after its last change; a change is a patch of keys, never the whole swap', () => {
  const d = blank();
  assert.ok(!C.expired(d, NOW + 59 * DAY) && C.expired(d, NOW + 61 * DAY) && C.expired({}, NOW) && C.expired({ updatedAt: 'x' }, NOW) && C.expired(null, NOW));
  assert.strictEqual(C.LIMITS.keepDays, 60);
  const p = C.patch({ a: { b: 1, c: 2 }, x: 1 }, { set: { 'a.b': 5, 'q.r.s': [1] }, del: ['a.c', 'nope.deep', 'x'] });
  assert.deepStrictEqual(p, { a: { b: 5 }, q: { r: { s: [1] } } });
  const before = four(), copy = JSON.stringify(before);
  C.act(before, { t: 'cookie', bid: WES, cookie: 'Shortbread' }, ctx());
  C.patch(before, { set: { 'bakers.x': 1 }, del: [`bakers.${ADA}`] });
  assert.strictEqual(JSON.stringify(before), copy, 'neither the door nor the patch touches what it was given');
  for (const [a, over] of [[{ t: 'join', name: 'Eve' }, { role: 'guest', me: '' }], [{ t: 'cookie', bid: WES, cookie: 'Shortbread', al: ['milk'] }], [{ t: 'remove', bid: WES }], [{ t: 'details', title: 'New' }]]) {
    const c = C.act(before, a, ctx(over));
    for (const k of [...Object.keys(c.set), ...c.del]) assert.match(k, /^(bakers\.b[0-9a-f]{16}(\.[a-z]+)?|votes\.b[0-9a-f]{16}|title|when|take|plate|expect|phase|share|host\.name)$/, k);
  }
});

test('no clock and no dice in the rules: "now", today, every id and every key are handed in', () => {
  const src = read('public/dozen-core.js').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  assert.ok(!/Date\.now|new Date\(\)|Math\.random|crypto|performance\.now|setTimeout|setInterval/.test(src));
  assert.ok(!/localStorage|document\.|window\.|fetch\(|navigator\./.test(src), 'the rules touch nothing but what they are given');
  const a = C.act(blank(), { t: 'join', name: 'Chidi' }, { now: 5, role: 'guest', me: '', ids: [CHIDI], keys: [], th: 'T' });
  const b = C.act(blank(), { t: 'join', name: 'Chidi' }, { now: 5, role: 'guest', me: '', ids: [CHIDI], keys: [], th: 'T' });
  assert.deepStrictEqual(a, b);
  assert.deepStrictEqual(a.set[`bakers.${CHIDI}`], { name: 'Chidi', at: 5, th: 'T' });
});

test('the made-up swap: built by the same rules, every text clean; nine days out six of eight are on the sheet, one has not said what is in theirs and one has not picked; on the day all eight are there, six have voted and the count is still hidden', () => {
  const d = D.build(), g = C.view(d, 'host', D.HOST), s = C.state(g, D.TODAY);
  assert.deepStrictEqual([g.title, g.when, g.expect, s.n, s.claimed.length, s.undecided.map((b) => b.name), s.unsaid.map((b) => b.name), s.sums.bake, s.until, s.me.name, s.me.batches], ['Maple Street cookie swap', '2026-12-19', 8, 6, 5, ['Wes'], ['June'], 48, 'in 9 days', 'Ada', 2]);
  assert.strictEqual(C.state(C.view(d, 'guest', D.GUEST), D.TODAY).me.name, 'Chidi');
  assert.ok(s.recipes.length === 1 && s.recipes[0].recipe.includes('350 for 11 minutes'));
  for (const b of s.bakers) for (const v of [b.name, b.cookie, b.note]) assert.ok(!C.refuse(v) && C.line(v, 200) === v, v);
  assert.strictEqual(new Set(s.claimed.map((b) => C.cookieKey(b.cookie))).size, 5);
  assert.ok(!JSON.stringify(d).includes(AT));
  const p = D.build(true), pg = C.view(p, 'host', D.HOST), ps = C.state(pg, D.TODAY);
  assert.deepStrictEqual([ps.n, ps.claimed.length, ps.unsaid.length, ps.phase, ps.voted, ps.myVote, 'tally' in pg], [8, 8, 0, 'vote', 6, '', false]);
  assert.strictEqual(C.view(p, 'guest', D.GUEST).myVote, D.HOST);
  // The page's own two taps: Ada votes, then announces.
  let fin = C.patch(p, C.act(p, { t: 'vote', for: 'b00000000000000a3' }, { now: 1, role: 'host', me: D.HOST }));
  fin = C.patch(fin, C.act(fin, { t: 'phase', to: 'done' }, { now: 2, role: 'host', me: D.HOST }));
  const fs2 = C.state(C.view(fin, 'guest', D.GUEST), D.TODAY);
  assert.deepStrictEqual([fs2.winners.map((w) => [w.name, w.cookie, w.votes]), fs2.results.reduce((n, r) => n + r.votes, 0)], [[['Maya', 'Coconut macaroons', 4]], 7]);
  assert.deepStrictEqual(D.build(), D.build(), 'the same every time');
});

test('what the phone keeps: its swaps, the swaps opened from a link (with the key that makes it that baker), the last name used, what to avoid, and the last copy - cleaned on the way in and out, and working with storage blocked', () => {
  const mem = {}; const ls = { getItem: (k) => (k in mem ? mem[k] : null), setItem: (k, v) => { mem[k] = String(v); }, removeItem: (k) => { delete mem[k]; } };
  const st = S.create(ls);
  assert.deepStrictEqual([st.getList(), st.getJoin(), st.getPrefs(), st.getLast(), st.persistent()], [[], [], { name: '', cur: '', tab: '', avoid: [] }, null, true]);
  const id = 'A'.repeat(16), k = 'k'.repeat(22), me = `${ADA}.${k}`;
  st.putList([{ id, title: '<b>Swap</b>' }, { id, title: 'twice' }, { id: 'bad' }, null]);
  assert.deepStrictEqual(st.getList(), [{ id, title: 'Swap' }]);
  st.putJoin([{ id, k, title: 'T', me }, { id: 'B'.repeat(16), k, title: 'U', me: 'nonsense' }, { id: 'C'.repeat(16), k: 'short' }]);
  assert.deepStrictEqual(st.getJoin(), [{ id, k, title: 'T', me }, { id: 'B'.repeat(16), k, title: 'U', me: '' }]);
  st.putPrefs({ name: ' ada9 ', cur: id, tab: 'vote', avoid: ['peanut', 'x', 'milk'], extra: 1 });
  assert.deepStrictEqual(st.getPrefs(), { name: 'ada', cur: id, tab: 'vote', avoid: ['milk', 'peanut'] });
  st.putPrefs({ tab: 'tonight', cur: 'x' });
  assert.deepStrictEqual(st.getPrefs(), { name: '', cur: '', tab: '', avoid: [] });
  const g = C.view(four(), 'guest', CHIDI);
  st.putLast(g, 5); assert.deepStrictEqual(st.getLast(), { g, at: 5 });
  st.putLast({ id: 'nope' }, 5); assert.deepStrictEqual(st.getLast().g.id, g.id, 'a copy that is not a swap is not kept');
  mem[S.KEYS.last] = '{broken'; assert.strictEqual(st.getLast(), null);
  st.clearLast(); assert.ok(!(S.KEYS.last in mem));
  assert.deepStrictEqual(Object.values(S.KEYS), ['dozen-list-v1', 'dozen-join-v1', 'dozen-prefs-v1', 'dozen-last-v1']);
  assert.deepStrictEqual(S.TABS, ['swap', 'table', 'vote', 'more']);
  assert.strictEqual(S.cleanList(Array.from({ length: 50 }, (_, i) => ({ id: String(i).padStart(16, 'A'), title: 't' }))).length, S.MAX);
  // Storage that throws: everything still works, in memory.
  const dead = S.create({ setItem() { throw new Error('blocked'); }, getItem() { throw new Error('blocked'); }, removeItem() {} });
  dead.putPrefs({ name: 'Ada' });
  assert.deepStrictEqual([dead.getPrefs().name, dead.persistent()], ['Ada', false]);
  const src = read('public/app.js');
  assert.ok(!/localStorage|sessionStorage|indexedDB|document\.cookie/.test(src), 'the page touches storage only through dozen-store.js');
});

test('every text colour holds 4.5:1 on its surface in both themes; the lab card’s two colours hold white text, stand 14+ in CIE Lab from every earlier card (20+ from the cards that demand it) and its emoji is on no other card - drop #85 on 2026-12-10; 44px targets; motion only when asked for; no gradients', () => {
  const css = read('public/app.css');
  const tokens = (block) => Object.fromEntries([...block.matchAll(/--([a-z0-9-]+):\s*(#[0-9a-f]{6})/gi)].map((m) => [m[1], m[2].toLowerCase()]));
  const light = tokens(css.slice(css.indexOf(':root {'), css.indexOf('@media (prefers-color-scheme: dark)')));
  const darkBlock = css.slice(css.indexOf(':root[data-theme="dark"]'));
  const dark = tokens(darkBlock.slice(0, darkBlock.indexOf('}')));
  assert.deepStrictEqual(tokens(css.slice(css.indexOf('@media (prefers-color-scheme: dark)'), css.indexOf(':root[data-theme="dark"]'))), dark, 'both dark blocks agree');
  assert.deepStrictEqual([light.bg, dark.bg, light.accent, dark.accent], ['#ffffff', '#000000', '#4c1820', '#f0b9a8']);
  for (const [name, t] of [['light', light], ['dark', dark]]) {
    const ok = (fg, bg, min) => assert.ok(ratio(t[fg], t[bg]) >= (min || 4.5), `${name} ${fg} on ${bg}: ${ratio(t[fg], t[bg]).toFixed(2)}`);
    for (const fg of ['text', 'muted', 'link']) for (const bg of ['bg', 'card2', 'sheet']) ok(fg, bg);
    ok('accent-ink', 'accent'); ok('link', 'accent-bg'); ok('text', 'accent-bg'); ok('accent', 'accent-bg'); ok('bg', 'text'); ok('accent', 'bg'); ok('accent', 'sheet');
    for (const k of ['good', 'warn', 'bad']) { ok(k, `${k}-bg`); ok(k, 'bg'); ok(k, 'sheet'); }
    // The tick's ring, the brand dot and the meter are shapes, not text: 3:1 (a hairline less).
    ok('muted', 'bg', 3); ok('line2', 'bg', 1.3); ok('brand', 'bg', 3); ok('good', 'card2', 3); ok('bg', 'good', 3);
  }
  const LAB = require('../../../lab');
  const lab = LAB.get('dozen');
  assert.ok(lab, 'Dozen is in lab.js');
  assert.deepStrictEqual([lab.dropped, lab.status, LAB.APPS.indexOf(lab) + 1], ['2026-12-10', 'testing', 85]);
  assert.deepStrictEqual([lab.color, lab.color2, light.brand], ['#4c1820', '#0058fc', '#4c1820']);
  assert.ok(ratio('#ffffff', lab.color) >= 4.5 && ratio('#ffffff', lab.color2) >= 4.5, 'the lab card colours hold white text');
  // 14+ from every card that existed when Dozen dropped, and 20+ from each
  // card whose own test demands 20 of every other card. A later card
  // answers for its own distance.
  const STRICT = ['snug', 'ladle', 'spotted', 'reset', 'trek', 'stars', 'punch', 'arrivals', 'baste', 'doorbuster'];
  const mineAt = LAB.APPS.indexOf(lab);
  LAB.APPS.forEach((a, i) => {
    if (a.slug === 'dozen') return;
    assert.notStrictEqual(a.emoji.replace(/️/g, ''), lab.emoji.replace(/️/g, ''), `${a.slug} has the same emoji`);
    if (i > mineAt) return;
    const min = STRICT.includes(a.slug) ? 20 : 14;
    for (const c of [a.color, a.color2]) for (const mine of [lab.color, lab.color2]) assert.ok(labDist(mine, c) >= min, `${mine} is ${labDist(mine, c).toFixed(1)} from ${a.slug}'s ${c}`);
  });
  // What the comment in lab.js says was measured.
  assert.ok([LAB.get('tipout').color, LAB.get('tipout').color2].some((c) => labDist(lab.color, c).toFixed(1) === '15.1'));
  assert.ok([LAB.get('rep').color, LAB.get('rep').color2].some((c) => labDist(lab.color2, c).toFixed(1) === '14.3'));
  assert.deepStrictEqual([ratio('#ffffff', lab.color).toFixed(2), ratio('#ffffff', lab.color2).toFixed(2)], ['14.40', '5.52']);
  assert.strictEqual(lab.features.length, 4);
  assert.ok(lab.blurb.includes(`${C.IDEAS.length} ideas`), 'the card counts the ideas the table holds');
  assert.ok(lab.blurb.includes('bake 48') && C.sums(8, 6, 6).bake === 48, 'the card’s sum is the app’s sum');
  assert.ok(read('public/icon.svg').includes(lab.color) && read('public/manifest.webmanifest').includes(lab.color));
  // Targets.
  assert.match(css, /\.btn \{[^}]*min-height: 48px/); assert.match(css, /\.btn\.small \{[^}]*min-height: 44px/);
  assert.match(css, /\.tabbar button \{[^}]*min-height: 48px/); assert.match(css, /\.input \{[^}]*min-height: 48px/);
  assert.match(css, /\.link-btn \{[^}]*min-height: 44px/); assert.match(css, /\.item \{[^}]*min-height: 56px/);
  assert.match(css, /\.seg button \{[^}]*min-height: 44px/); assert.match(css, /\.gbtn \{[^}]*min-height: 44px/);
  assert.match(css, /\.tick \{[^}]*width: 44px; height: 44px/);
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
  // Printed, the table is a sheet of cards and nothing else.
  assert.match(css.slice(end), /\.cards\.printonly \{ display: grid; \}/); assert.match(css, /\.printonly \{ display: none; \}/);
  // Nothing left over from the scaffold this was built on.
  for (const f of ['public/app.css', 'public/app.js', 'public/index.html', 'public/dozen-core.js', 'public/dozen-store.js', 'public/demo.js', 'public/sw.js', 'public/manifest.webmanifest', 'server.js', 'lib/swaps.js', 'lib/store.js', 'package.json', 'CLAUDE.md']) assert.ok(!/\belf\b|\bnights?\b|tonight|household|grown-up|perch|shopping list/i.test(f === 'CLAUDE.md' ? read(f).replace(/It is \*\*not a repeat\*\*[\s\S]*?\n\n/, '') : read(f)), `${f} still talks about the elf`);
});

test('the page’s promises: no inline script, handler or style attribute anywhere; every script and style is this app’s own; the verify banner is wired; the worker keeps every file the page loads and never the API; both keys travel in headers, never in a URL', () => {
  const html = read('public/index.html');
  assert.ok(!/<script(?![^>]*\bsrc=)/i.test(html), 'an inline script');
  assert.ok(!/\son[a-z]+\s*=/i.test(html) && !/\sstyle\s*=/i.test(html) && !/<style/i.test(html));
  const srcs = [...html.matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]);
  assert.deepStrictEqual(srcs, ['dozen-core.js', 'demo.js', 'dozen-store.js', 'qr.js', 'passkey-client.js', 'verify-banner.js', 'app.js']);
  assert.ok(html.includes('<script src="verify-banner.js" data-mount="api/auth" defer></script>'));
  for (const m of html.replace(/<!-- lab:og[\s\S]*?\/lab:og -->/, '').matchAll(/(?:href|src)="([^"]+)"/g)) assert.ok(!/^(https?:)?\/\//.test(m[1]) && !m[1].startsWith('/'), `${m[1]} is not relative`);
  const js = read('public/app.js');
  assert.ok(!/style\s*=|\.style\.|setAttribute\('style|\son[a-z]+=|innerHTML\s*=\s*[^;]*<script/i.test(js), 'the page writes a style or a handler');
  assert.ok(!/geolocation|getUserMedia|Notification|navigator\.contacts|eval\(|new Function/.test(js));
  assert.match(js, /navigator\.serviceWorker\.register\('sw\.js', \{ scope: '\.\/' \}\)/);
  assert.match(js, /var BASE = new URL\('\.', document\.baseURI\)\.pathname;/);
  assert.ok(!/fetch\(['"]\//.test(js), 'a URL that is not relative to BASE');
  // The link's key and the baker's own key go in headers; the link comes out of the address bar.
  assert.ok(js.includes("var h = { 'X-Dozen-Link': link.k }; if (link.me) h['X-Dozen-Me'] = link.me; return h;") && js.includes("history.replaceState(null, '', BASE + '#swap');"));
  assert.ok(!/api\/s\/[^'"]*\+[^;]*\.(k|me)\b/.test(js), 'a key is never put in a URL');
  // A link opened in a tab that already has the page open fires popstate and then hashchange; the second must not drop the link's key while the swap is loading (found in the browser, 2026-12-10).
  assert.ok(js.includes("state.opening = link.id;") && js.includes("if (state.opening) return;") && js.includes("state.opening = ''; state.link = link;"));
  assert.ok(js.indexOf('if (state.opening) return;') > js.indexOf('if (link) { enterJoin(link); return; }') && js.indexOf('if (state.opening) return;') < js.indexOf('state.g = null; state.demo = null; state.link = null;'));
  const sw = read('public/sw.js');
  const shell = JSON.parse(/var SHELL = (\[[^\]]+\]);/.exec(sw)[1].replace(/'/g, '"'));
  for (const f of [...srcs, 'app.css', 'icon.svg', 'manifest.webmanifest']) assert.ok(shell.includes(f), `${f} is not kept for offline`);
  for (const f of shell.slice(1)) assert.ok(fs.existsSync(path.join(ROOT, 'public', f)), `${f} does not exist`);
  assert.ok(sw.includes("rel.indexOf('api/') === 0") && sw.includes("k.indexOf('dozen-') === 0"));
  const man = JSON.parse(read('public/manifest.webmanifest'));
  assert.deepStrictEqual([man.start_url, man.scope, man.name], ['./', './', 'Dozen']);
  // Every tab in the markup is one the store knows: four in the header, four in the pill.
  const tabs = [...html.matchAll(/data-act="tab" data-tab="([a-z]+)"/g)].map((m) => m[1]);
  assert.deepStrictEqual(tabs, [...S.TABS, ...S.TABS]);
  // Every data-act the page writes has a branch in the one click listener.
  const acts = new Set([...(html + js).matchAll(/data-act="([a-z]+)"/g)].map((m) => m[1]));
  assert.ok(acts.size >= 35, String(acts.size));
  for (const a of acts) assert.ok(js.includes(`a === '${a}'`), `nothing handles data-act="${a}"`);
  // Every action the page sends is one the door knows - and the page sends them all.
  const core = read('public/dozen-core.js');
  const sent = new Set([...js.matchAll(/\{ t: '([a-z]+)'/g)].map((m) => m[1]));
  if (/d\.t = 'details'/.test(js)) sent.add('details');
  assert.deepStrictEqual([...sent].sort(), ['add', 'cookie', 'details', 'join', 'name', 'phase', 'recipe', 'relink', 'remove', 'vote']);
  for (const t of sent) assert.ok(core.includes(`case '${t}':`), `no rule for ${t}`);
  assert.strictEqual((core.match(/case '[a-z]+': \{/g) || []).length, sent.size, 'a rule the page never uses');
  // Every class the page writes for this app exists in the stylesheet.
  const css = read('public/app.css');
  for (const c of ['now', 'inner', 'what', 'how', 'caution', 'meter', 'track', 'fill', 'tick', 'mk', 'row', 'picks', 'gbtn', 'idea', 'chips', 'chip', 'fin', 'bow', 'who', 'qrbox', 'addbar', 'big', 'ribbon', 'steps', 'first', 'seg', 'sumline', 'recipe', 'cards', 'tcard', 'tname', 'tby', 'tal', 'printonly', 'noprint', 'none', 'two', 'empty', 'quietline', 'tall']) assert.ok(new RegExp(`\\.${c}[ .{:,\\[]`).test(css), `.${c} has no style`);
  // The vote is a real button that says what it will do.
  assert.ok(js.includes('class="tick" type="button" data-act="vote"') && js.includes("'your vote - tap to take it back' : 'vote for it'"));
  assert.strictEqual(typeof QR.svg, 'function');
});

test('the copy and the switches: no model is called and none is claimed; the page says what is kept, that a change needs a signal, that nobody sees the count until it is announced; DOZEN_MEMORY is refused on Cloud Run', () => {
  const server = read('server.js');
  assert.ok(!/anthropic|messages\.create|LAB_AI_GUARD|requireBudget/i.test(server.replace(/\/\/.*$/gm, '')), 'Dozen calls no model');
  const pkg = JSON.parse(read('package.json'));
  assert.deepStrictEqual(Object.keys(pkg.dependencies).sort(), ['@google-cloud/firestore', '@simplewebauthn/server', 'express']);
  assert.match(pkg.scripts.test, /REQUIRE_VERIFIED_FOR_FREE_AI=0/);
  assert.strictEqual(pkg.name, 'dozen');
  const js = read('public/app.js');
  assert.ok(!/\bAI\b|Claude|\bsmart\b|optimal|generated/i.test(js.replace(/\/\*[\s\S]*?\*\//, '')), 'the page claims no AI');
  for (const line of ['It never asks for an email, a phone number or an address.', 'A change needs a signal - changes are not saved up for later.', 'Nothing is sent to anyone - you send the link yourself.', 'Nobody sees a count until ', 'An example with made-up neighbours', 'Check your own recipe and packets', 'Bring a tin.', 'only their phone - or you - can change their row']) assert.ok(js.includes(line), `the page does not say: ${line}`);
  assert.ok(js.includes(' days deletes itself') && C.LIMITS.keepDays === 60);
  assert.ok(!/name="(address|email|phone)"/.test(js.replace(/name="email" type="email"/, '')), 'only the account sheet has an email field');
  const r = spawnSync(process.execPath, ['-e', "require('./lib/store')"], { cwd: ROOT, env: { ...process.env, DOZEN_MEMORY: '1', K_SERVICE: 'challenge' }, encoding: 'utf8' });
  assert.notStrictEqual(r.status, 0); assert.match(r.stderr, /refused on Cloud Run/);
  const md = read('CLAUDE.md');
  for (const word of ['everyday', 'No model', 'dozen_k', 'swaps/<id>', 'X-Dozen-Link', 'X-Dozen-Me', 'Not built', 'cookieKey', 'Baste', 'never who voted for what']) assert.ok(md.includes(word), `CLAUDE.md does not mention ${word}`);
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
// The server stands on the evening of Thursday, December 10, 2026.
let tick = 0;
clock.now = () => NOW + (++tick);
const NEW = (over) => ({ name: 'Ada', title: 'Maple Street cookie swap', when: '2026-12-19', take: 6, plate: 6, expect: 4, ...(over || {}) });
async function start(over, host) {
  host = host || client();
  const r = await host('POST', '/api/swaps', NEW(over));
  assert.strictEqual(r.status, 200, r.text);
  return { host, id: r.data.id, g: r.data.g, me: r.data.g.me };
}
const actOn = (sw, action) => sw.host('POST', `/api/h/${sw.id}/act`, { action });
const viewOf = async (sw) => (await sw.host('GET', `/api/h/${sw.id}`)).data.g;
const GONE = 'This swap isn’t here any more. It may have been deleted, or the link was replaced.';
/** A phone that opened the swap's link; once it joins it keeps its own key. */
function guest(sw, share) {
  const c = client();
  const p = { c, me: '', bid: '' };
  const h = () => ({ 'X-Dozen-Link': share || sw.g.share, ...(p.me ? { 'X-Dozen-Me': p.me } : {}) });
  p.get = (q) => c('GET', `/api/s/${sw.id}${q || ''}`, undefined, h());
  p.act = (action) => c('POST', `/api/s/${sw.id}/act`, { action }, h());
  p.join = async (name) => {
    const r = await p.act({ t: 'join', name });
    assert.strictEqual(r.status, 200, r.text);
    p.me = r.data.me; p.bid = r.data.g.me;
    return r;
  };
  return p;
}
/** Ada's swap with Chidi and Maya joined and every cookie picked. */
async function table() {
  const sw = await start();
  const chidi = guest(sw), maya = guest(sw);
  await chidi.join('Chidi'); await maya.join('Maya');
  assert.strictEqual((await actOn(sw, { t: 'cookie', bid: sw.me, cookie: 'Chocolate chip', al: ['milk', 'egg', 'wheat'] })).status, 200);
  assert.strictEqual((await chidi.act({ t: 'cookie', bid: chidi.bid, cookie: 'Snickerdoodles', al: ['milk', 'egg', 'wheat'] })).status, 200);
  assert.strictEqual((await maya.act({ t: 'cookie', bid: maya.bid, cookie: 'Coconut macaroons', al: ['egg'] })).status, 200);
  return { sw, chidi, maya };
}

test('signed out: the page, its headers and the health check answer; nothing needs an account; an unknown API path is a 404 in JSON', async () => {
  const c = client();
  const page = await c('GET', '/');
  assert.strictEqual(page.status, 200); assert.ok(page.text.includes('<title>Dozen - the cookie swap, sorted</title>'));
  assert.match(page.headers.get('content-security-policy'), /script-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors/);
  assert.strictEqual(page.headers.get('x-content-type-options'), 'nosniff'); assert.strictEqual(page.headers.get('referrer-policy'), 'no-referrer');
  assert.deepStrictEqual((await c('GET', '/api/health')).data, { ok: true, store: 'memory' });
  assert.deepStrictEqual((await c('GET', '/api/me')).data, { signedIn: false });
  for (const f of ['app.js', 'app.css', 'dozen-core.js', 'dozen-store.js', 'demo.js', 'qr.js', 'verify-banner.js', 'passkey-client.js', 'icon.svg', 'manifest.webmanifest']) assert.strictEqual((await c('GET', `/${f}`)).status, 200, f);
  const sw = await c('GET', '/sw.js'); assert.strictEqual(sw.headers.get('cache-control'), 'no-cache');
  assert.strictEqual((await c('GET', '/some/deep/link')).status, 200, 'any other path is the page');
  const nope = await c('GET', '/api/nope'); assert.deepStrictEqual([nope.status, nope.data], [404, { error: 'Not found.' }]);
  assert.strictEqual((await c('GET', '/api/mine')).status, 401);
  assert.deepStrictEqual(Object.keys(c.cookies), [], 'looking around sets no cookie');
});

test('writes come from this page: another site’s request is a 403, a form post a 415 - before anything is read', async () => {
  const c = client();
  for (const h of [{ 'Sec-Fetch-Site': 'cross-site' }, { 'Sec-Fetch-Site': 'same-site' }, { Origin: 'https://evil.example' }, { Origin: 'null' }]) {
    const r = await c('POST', '/api/swaps', NEW(), h);
    assert.deepStrictEqual([r.status, r.data.error], [403, 'That came from another site.'], JSON.stringify(h));
  }
  const form = await c('POST', '/api/swaps', 'name=Ada', { 'Content-Type': 'application/x-www-form-urlencoded' });
  assert.strictEqual(form.status, 415);
  const sw = await start();
  const cross = await sw.host('POST', `/api/h/${sw.id}/act`, { action: { t: 'cookie', bid: sw.me, cookie: 'Shortbread' } }, { 'Sec-Fetch-Site': 'cross-site' });
  assert.strictEqual(cross.status, 403);
  const p = guest(sw);
  assert.strictEqual((await p.c('POST', `/api/s/${sw.id}/act`, { action: { t: 'join', name: 'Eve' } }, { 'X-Dozen-Link': sw.g.share, Origin: 'https://evil.example' })).status, 403);
  assert.strictEqual((await sw.host('DELETE', `/api/h/${sw.id}`, undefined, { Origin: 'https://evil.example' })).status, 403);
  assert.deepStrictEqual(Object.keys(c.cookies), []);
  assert.strictEqual((await viewOf(sw)).t, '1');
  const ok = await c('POST', '/api/swaps', NEW(), { 'Sec-Fetch-Site': 'same-origin', Origin: base.replace(/\/dozen$/, '') });
  assert.strictEqual(ok.status, 200);
});

test('starting a swap: no account, a first name and the details; whoever starts it is the first baker; the key is an HttpOnly cookie on this app’s path, given only once everything was accepted; a posted host, link, version, phase, bakers or votes is ignored', async () => {
  const c = client();
  for (const [body, re] of [[NEW({ name: '' }), /first name/], [NEW({ name: `x${AT}y.co` }), /first name/], [NEW({ title: 'see www.x.example' }), /No links/], [NEW({ when: '2026-02-30' }), /not a day on the calendar/]]) {
    const r = await c('POST', '/api/swaps', body);
    assert.strictEqual(r.status, 400, r.text); assert.match(r.data.error, re);
    assert.deepStrictEqual(r.set, [], 'a refusal sets no cookie');
  }
  const sw = await start({ host: { name: 'Eve', keyHash: 'x', owner: 'y', bid: B(7) }, share: 'k'.repeat(22), v: 99, phase: 'done', id: 'A'.repeat(16), bakers: { [B(7)]: { name: 'Eve', cookie: 'Planted' } }, votes: { [B(7)]: B(7) }, createdAt: 'x' }, c);
  assert.match(sw.host.cookies.dozen_k, /^[A-Za-z0-9_-]{22}$/);
  const r2 = await client()('POST', '/api/swaps', NEW());
  assert.match(r2.set[0], /^dozen_k=[A-Za-z0-9_-]{22}; Path=\/dozen\/; Max-Age=34560000; SameSite=Lax; HttpOnly$/);
  const g = sw.g;
  assert.deepStrictEqual([g.role, g.title, g.when, g.take, g.plate, g.expect, g.phase, g.host.name, g.t, Object.keys(g.bakers), g.voted], ['host', 'Maple Street cookie swap', '2026-12-19', 6, 6, 4, 'plan', 'Ada', '1', [g.me], 0]);
  assert.ok(C.isSwapId(sw.id) && sw.id !== 'A'.repeat(16) && C.isKey(g.share) && g.share !== 'k'.repeat(22) && C.isBid(g.me) && g.me !== B(7) && g.host.bid === g.me);
  assert.deepStrictEqual(g.bakers[g.me], { name: 'Ada', cookie: '', al: [], said: false, yield: 0, note: '', recipe: '', at: g.bakers[g.me].at });
  assert.deepStrictEqual(await viewOf(sw), g);
  const same = await sw.host('GET', `/api/h/${sw.id}?since=${g.t}`);
  assert.deepStrictEqual(same.data, { same: true, t: g.t });
  assert.strictEqual(same.headers.get('cache-control'), 'no-store'); assert.strictEqual(same.headers.get('x-robots-tag'), 'noindex, nofollow');
  // Nothing but a name: the defaults.
  const bare = await client()('POST', '/api/swaps', { name: 'Ada' });
  assert.deepStrictEqual([bare.data.g.title, bare.data.g.when, bare.data.g.take, bare.data.g.plate, bare.data.g.expect], ['Cookie swap', '', 6, 6, 6]);
});

test('a swap over HTTP: two bakers open the link and join, each handed a key once; the second to pick a cookie is told who has it; what is in it and a recipe are saved; the starter opens the vote, each votes once, nobody is sent a count - then it is announced to all', async () => {
  const sw = await start();
  const chidi = guest(sw), maya = guest(sw);
  const before = await chidi.get();
  assert.deepStrictEqual([before.status, before.data.g.role, before.data.g.me, 'share' in before.data.g, Object.keys(before.data.g.bakers).length], [200, 'guest', '', false, 1]);
  const j = await chidi.join('Chidi');
  assert.match(j.data.me, /^b[0-9a-f]{16}\.[A-Za-z0-9_-]{22}$/);
  assert.deepStrictEqual([j.data.g.me, j.data.g.bakers[j.data.g.me].name, Object.keys(j.data.g.bakers).length], [chidi.bid, 'Chidi', 2]);
  assert.deepStrictEqual(Object.keys(chidi.c.cookies), [], 'a baker is given no cookie - the key is theirs to hold');
  await maya.join('Maya');
  // Nothing after the join hands a key out again.
  const again = await chidi.get();
  assert.ok(!('me' in again.data) && again.data.g.me === chidi.bid);
  assert.deepStrictEqual([(await chidi.act({ t: 'join', name: 'Chidi' })).status, (await chidi.act({ t: 'join', name: 'Chidi' })).data.error], [409, 'You are already on the sheet.']);
  let r = await chidi.act({ t: 'cookie', bid: chidi.bid, cookie: 'Snickerdoodles', al: ['milk', 'egg', 'wheat'], yield: 36, note: 'Extra cinnamon' });
  assert.deepStrictEqual([r.status, r.data.g.bakers[chidi.bid].cookie, r.data.g.bakers[chidi.bid].said], [200, 'Snickerdoodles', true]);
  r = await maya.act({ t: 'cookie', bid: maya.bid, cookie: 'snickerdoodle cookies' });
  assert.deepStrictEqual([r.status, r.data.code, r.data.error], [409, 'taken', 'Chidi is already bringing Snickerdoodles. Pick another - or make yours different and say how.']);
  r = await maya.act({ t: 'cookie', bid: maya.bid, cookie: 'Coconut macaroons', al: ['egg'] });
  assert.strictEqual(r.status, 200);
  r = await maya.act({ t: 'recipe', bid: maya.bid, text: '4 egg whites\n3 cups coconut\n\nBake at 325 for 20 minutes.' });
  assert.strictEqual(r.data.g.bakers[maya.bid].recipe, '4 egg whites\n3 cups coconut\n\nBake at 325 for 20 minutes.');
  await actOn(sw, { t: 'cookie', bid: sw.me, cookie: 'Chocolate chip', al: ['milk', 'egg', 'wheat', 'soy'], yield: 24 });
  let g = await viewOf(sw);
  assert.deepStrictEqual(C.state(g, TODAY).bakers.map((b) => [b.name, b.cookie, b.batches]), [['Ada', 'Chocolate chip', 1], ['Chidi', 'Snickerdoodles', 1], ['Maya', 'Coconut macaroons', 0]]);
  assert.strictEqual((await chidi.get()).data.g.bakers[maya.bid].recipe.split('\n').length, 4, 'everyone with the link reads the recipe');
  // The day.
  assert.strictEqual((await chidi.act({ t: 'vote', for: maya.bid })).status, 409);
  assert.strictEqual((await actOn(sw, { t: 'phase', to: 'vote' })).data.g.phase, 'vote');
  r = await chidi.act({ t: 'vote', for: maya.bid });
  assert.deepStrictEqual([r.status, r.data.g.myVote, r.data.g.voted], [200, maya.bid, 1]);
  r = await actOn(sw, { t: 'vote', for: maya.bid });
  assert.deepStrictEqual([r.data.g.myVote, r.data.g.voted], [maya.bid, 2]);
  r = await maya.act({ t: 'vote', for: chidi.bid });
  assert.deepStrictEqual([r.data.g.myVote, r.data.g.voted], [chidi.bid, 3]);
  for (const res of [await maya.get(), await chidi.get(), await sw.host('GET', `/api/h/${sw.id}`), await guest(sw).get()]) {
    assert.ok(!res.text.includes('tally') && !res.text.includes('"votes"'), 'a count left the server before it was announced');
    assert.strictEqual(res.data.g.voted, 3);
  }
  // What Maya is sent says nothing of Chidi's vote: only her own.
  assert.strictEqual((await maya.get()).data.g.myVote, chidi.bid);
  assert.strictEqual((await guest(sw).get()).data.g.myVote, '');
  assert.strictEqual((await chidi.act({ t: 'phase', to: 'done' })).status, 403);
  r = await actOn(sw, { t: 'phase', to: 'done' });
  assert.deepStrictEqual(r.data.g.tally, { [maya.bid]: 2, [chidi.bid]: 1 });
  const fin = C.state((await guest(sw).get()).data.g, TODAY);
  assert.deepStrictEqual([fin.winners.map((w) => [w.name, w.cookie, w.votes]), fin.results.length], [[['Maya', 'Coconut macaroons', 2]], 3]);
  assert.strictEqual((await chidi.act({ t: 'vote', for: sw.me })).status, 409);
});

test('the link opens the sheet and lets a phone join - never the details, the link, deleting it, or anyone else’s row; a baker’s id without their key is just a reader; no key, a wrong key and the starter’s cookie alone open nothing', async () => {
  const { sw, chidi, maya } = await table();
  for (const a of [{ t: 'details', title: 'Mine' }, { t: 'relink' }, { t: 'phase', to: 'vote' }, { t: 'add', name: 'Eve' }, { t: 'cookie', bid: maya.bid, cookie: 'Stolen' }, { t: 'recipe', bid: sw.me, text: 'x' }, { t: 'name', bid: sw.me, name: 'Eve' }, { t: 'remove', bid: maya.bid }]) {
    const r = await chidi.act(a);
    assert.strictEqual(r.status, 403, JSON.stringify(a));
  }
  assert.strictEqual((await chidi.c('DELETE', `/api/s/${sw.id}`, undefined, { 'X-Dozen-Link': sw.g.share })).status, 404, 'there is no such route');
  assert.strictEqual((await chidi.c('DELETE', `/api/h/${sw.id}`)).status, 404);
  // Knowing a baker's id (everyone is sent them) is not being that baker.
  const eve = guest(sw);
  for (const me of [maya.bid, `${maya.bid}.${'x'.repeat(22)}`, `${maya.bid}.${chidi.me.split('.')[1]}`, `${sw.me}.${sw.host.cookies.dozen_k}`, 'nonsense', '__proto__.x']) {
    eve.me = me;
    const got = await eve.get();
    assert.deepStrictEqual([got.status, got.data.g.me], [200, ''], me);
    assert.strictEqual((await eve.act({ t: 'cookie', bid: maya.bid, cookie: 'Stolen' })).status, 403, me);
    assert.strictEqual((await eve.act({ t: 'remove', bid: maya.bid })).status, 403, me);
  }
  // No link key, a wrong one, the starter's cookie on the link route: the same 404.
  const c = client();
  for (const h of [{}, { 'X-Dozen-Link': 'x'.repeat(22) }, { 'X-Dozen-Link': '' }, { 'X-Dozen-Me': chidi.me }]) {
    const r = await c('GET', `/api/s/${sw.id}`, undefined, h);
    assert.deepStrictEqual([r.status, r.data], [404, { error: GONE, code: 'gone' }]);
  }
  assert.strictEqual((await sw.host('GET', `/api/s/${sw.id}`)).status, 404);
  assert.strictEqual((await chidi.c('GET', `/api/h/${sw.id}`, undefined, { 'X-Dozen-Link': sw.g.share, 'X-Dozen-Me': chidi.me })).status, 404, 'the link is not the starter');
  // The starter fills in a row for someone with no phone, and takes a baker off.
  let r = await actOn(sw, { t: 'add', name: 'Wes' });
  const wes = Object.keys(r.data.g.bakers).find((b) => r.data.g.bakers[b].name === 'Wes');
  assert.ok(!('me' in r.data), 'adding by hand hands out no key');
  r = await actOn(sw, { t: 'cookie', bid: wes, cookie: 'Shortbread', al: [], said: true });
  assert.strictEqual(r.data.g.bakers[wes].cookie, 'Shortbread');
  r = await actOn(sw, { t: 'remove', bid: maya.bid });
  assert.ok(!r.data.g.bakers[maya.bid]);
  // Maya's phone still holds her old key: it is nobody now, and can join again.
  assert.strictEqual((await maya.get()).data.g.me, '');
  assert.strictEqual((await maya.act({ t: 'cookie', bid: chidi.bid, cookie: 'x' })).status, 403);
  // A new link: the old one stops at once, and a baker's own key still works with the new one.
  r = await actOn(sw, { t: 'relink' });
  const fresh = r.data.g.share;
  assert.ok(C.isKey(fresh) && fresh !== sw.g.share);
  assert.deepStrictEqual([(await chidi.get()).status, (await chidi.act({ t: 'name', bid: chidi.bid, name: 'Chid' })).status], [404, 404]);
  const chidi2 = guest(sw, fresh); chidi2.me = chidi.me;
  assert.strictEqual((await chidi2.get()).data.g.me, chidi.bid);
  assert.strictEqual((await chidi2.act({ t: 'name', bid: chidi.bid, name: 'Chid' })).data.g.bakers[chidi.bid].name, 'Chid');
});

test('many taps at once: twenty phones claim the same cookie and one has it; twenty join at once and all twenty are on the sheet, each with a key of its own; a vote sent twenty times counts once', async () => {
  const sw = await start({ expect: 30 });
  const phones = Array.from({ length: 20 }, () => guest(sw));
  const joins = await Promise.all(phones.map((p, i) => p.join(`Baker${'abcdefghijklmnopqrst'[i]}`)));
  assert.strictEqual(new Set(joins.map((r) => r.data.me)).size, 20);
  let g = await viewOf(sw);
  assert.strictEqual(Object.keys(g.bakers).length, 21);
  assert.strictEqual(g.t, '21', 'twenty joins, twenty versions - none lost');
  const claims = await Promise.all(phones.map((p) => p.act({ t: 'cookie', bid: p.bid, cookie: 'Snickerdoodles', al: ['milk'] })));
  assert.deepStrictEqual([claims.filter((r) => r.status === 200).length, claims.filter((r) => r.status === 409 && r.data.code === 'taken').length], [1, 19]);
  g = await viewOf(sw);
  assert.strictEqual(Object.values(g.bakers).filter((b) => b.cookie).length, 1);
  await actOn(sw, { t: 'cookie', bid: sw.me, cookie: 'Shortbread', al: ['milk', 'wheat'] });
  await actOn(sw, { t: 'phase', to: 'vote' });
  const v0 = (await viewOf(sw)).t;
  const votes = await Promise.all(Array.from({ length: 20 }, () => phones[0].bid === Object.keys(g.bakers).find((b) => g.bakers[b].cookie) ? phones[0].act({ t: 'vote', for: sw.me }) : phones[0].act({ t: 'vote', for: sw.me })));
  assert.ok(votes.every((r) => r.status === 200));
  g = await viewOf(sw);
  assert.deepStrictEqual([g.voted, Number(g.t) - Number(v0)], [1, 1], 'one vote, one write');
  const all = await Promise.all(phones.map((p) => p.act({ t: 'vote', for: sw.me })));
  assert.ok(all.every((r) => r.status === 200));
  const done = (await actOn(sw, { t: 'phase', to: 'done' })).data.g;
  assert.deepStrictEqual(done.tally, { [sw.me]: 20 });
});

test('only whoever started it runs it: a stranger - with no cookie, another swap’s cookie or a made-up one - gets the same 404 for reading, changing and deleting', async () => {
  const sw = await start(), other = await start();
  const fake = client(); fake.cookies.dozen_k = 'x'.repeat(22);
  for (const c of [client(), other.host, fake]) {
    for (const [m, p, b] of [['GET', `/api/h/${sw.id}`], ['POST', `/api/h/${sw.id}/act`, { action: { t: 'relink' } }], ['DELETE', `/api/h/${sw.id}`], ['POST', `/api/h/${sw.id}/keep`, {}]]) {
      const r = await c(m, p, b);
      assert.ok(r.status === 404 || (p.endsWith('/keep') && r.status === 401), `${m} ${p} -> ${r.status}`);
      if (r.status === 404) assert.deepStrictEqual(r.data, { error: GONE, code: 'gone' });
    }
  }
  assert.strictEqual((await viewOf(sw)).t, '1');
});

test('the same 404, word for word, for an id that never was, a malformed one, one that is not yours and one that expired - and the read that finds an expired one deletes it; the starter deletes one at once and the link dies with it', async () => {
  const sw = await start(), c = client();
  for (const id of ['AAAAbbbbCCCCdddd', 'short', '__proto__', 'a'.repeat(200), sw.id]) {
    const r = await c('GET', `/api/h/${encodeURIComponent(id)}`);
    assert.deepStrictEqual([r.status, r.data], [404, { error: GONE, code: 'gone' }], id);
  }
  const old = await start();
  const p = guest(old);
  const doc = await store.get('swaps', old.id);
  const { id: _id, ...body } = doc;
  await store.set('swaps', old.id, { ...body, updatedAt: new Date(NOW - 61 * DAY).toISOString() });
  const gone = await p.get();
  assert.deepStrictEqual([gone.status, gone.data.error], [404, GONE]);
  assert.strictEqual(await store.get('swaps', old.id), null, 'the read that found it deleted it');
  assert.strictEqual((await old.host('GET', `/api/h/${old.id}`)).status, 404);
  const fresh = await start();
  const d2 = await store.get('swaps', fresh.id);
  const { id: _i2, ...b2 } = d2;
  await store.set('swaps', fresh.id, { ...b2, updatedAt: new Date(NOW - 59 * DAY).toISOString() });
  assert.strictEqual((await fresh.host('GET', `/api/h/${fresh.id}`)).status, 200);
  const p2 = guest(sw);
  assert.deepStrictEqual((await sw.host('DELETE', `/api/h/${sw.id}`)).data, { ok: true });
  assert.deepStrictEqual([(await sw.host('GET', `/api/h/${sw.id}`)).status, (await p2.get()).status], [404, 404]);
});

test('the limiters: thirty distinct wrong ids or links and an address waits, even with the right one (the same dead id over and over is not guessing); ten new swaps an address an hour', async () => {
  const sw = await start();
  const ip = '198.51.100.7', c = client(ip);
  for (let i = 0; i < 40; i++) assert.strictEqual((await c('GET', '/api/h/AAAAbbbbCCCCdddd')).status, 404, 'the same dead id is not guessing');
  for (let i = 0; i < LIMITS.missesPerIp - 1; i++) {
    const r = await c('GET', `/api/s/${sw.id}`, undefined, { 'X-Dozen-Link': `${String(i).padStart(4, '0')}${'A'.repeat(18)}` });
    assert.strictEqual(r.status, 404, String(i));
  }
  const blocked = await c('GET', `/api/s/${sw.id}`, undefined, { 'X-Dozen-Link': sw.g.share });
  assert.deepStrictEqual([blocked.status, blocked.data.error], [429, 'Too many wrong links from here. Try again in a few minutes.']);
  assert.strictEqual((await guest(sw).get()).status, 200, 'another address is not held up');
  const maker = client('198.51.100.8');
  for (let i = 0; i < LIMITS.swapsPerIp; i++) assert.strictEqual((await maker('POST', '/api/swaps', NEW())).status, 200);
  const eleventh = await maker('POST', '/api/swaps', NEW());
  assert.deepStrictEqual([eleventh.status, eleventh.data.error], [429, 'That’s 10 swaps from here this hour. Try again later.']);
  assert.deepStrictEqual([LIMITS.writesPerSwap, LIMITS.writesPerIp, LIMITS.kept], [400, 900, 30]);
});

test('hostile input: a huge body is a 413, broken JSON a 400, markup never comes back, and ids that look like object keys are just refused', async () => {
  const sw = await start();
  const big = await actOn(sw, { t: 'recipe', bid: sw.me, text: 'x'.repeat(40000) });
  assert.deepStrictEqual([big.status, big.data.error], [413, 'That is too much to send at once.']);
  const broken = await sw.host('POST', `/api/h/${sw.id}/act`, '{"action": ');
  assert.deepStrictEqual([broken.status, broken.data.error], [400, 'That request could not be read.']);
  for (const action of [null, 'join', 7, [], { t: '__proto__' }, { t: 'constructor' }, { t: 'cookie', bid: '__proto__', cookie: 'x' }, { t: 'cookie', bid: 'constructor', cookie: 'x' }, { t: 'cookie', bid: { length: 17 }, cookie: 'x' }, { t: 'cookie', bid: sw.me, cookie: '<img src=x onerror=alert(1)>' }, { t: 'cookie', bid: sw.me, cookie: `write to pip${AT}example.com` }, { t: 'remove', bid: 'toString' }, { t: 'vote', for: 'hasOwnProperty' }, { t: 'phase', to: '__proto__' }, { t: 'details', title: '<script>alert(1)</script>' }, { t: 'name', bid: sw.me, name: { toString: 1 } }, { t: 'recipe', bid: sw.me, text: ['x'] }]) {
    const r = await actOn(sw, action);
    assert.ok([400, 404, 409].includes(r.status), `${JSON.stringify(action)} -> ${r.status}`);
  }
  let r = await actOn(sw, { t: 'cookie', bid: sw.me, cookie: `Short${RLO}bread${ZW}`, al: ['__proto__', 'constructor', 'milk', 'milk'], yield: '1e9', note: { a: 1 } });
  assert.deepStrictEqual([r.status, r.data.g.bakers[sw.me].cookie, r.data.g.bakers[sw.me].al, r.data.g.bakers[sw.me].yield, r.data.g.bakers[sw.me].note], [200, 'Shortbread', ['milk'], 0, '']);
  r = await actOn(sw, { t: 'details', title: '', take: 'toString', plate: {}, expect: [] });
  assert.deepStrictEqual([r.status, r.data.g.title, r.data.g.take, r.data.g.plate, r.data.g.expect], [200, 'Cookie swap', 6, 6, 6]);
  assert.ok(!JSON.stringify(await viewOf(sw)).includes('<'));
  assert.strictEqual((await viewOf(sw)).t, '3', 'nothing refused was half-written');
  assert.deepStrictEqual({}.polluted, undefined);
});

test('signed in (free): the starter keeps a swap on their account and opens it as the starter on another phone; nothing is filed under the account id or the email', async () => {
  const sw = await start();
  await register('ada', sw.host);
  assert.deepStrictEqual((await sw.host('GET', '/api/me')).data, { signedIn: true, email: mail('ada'), keep: true });
  assert.deepStrictEqual((await sw.host('POST', `/api/h/${sw.id}/keep`, {})).data, { ok: true });
  const phone2 = client();
  assert.strictEqual((await phone2('POST', '/api/auth/login', { email: mail('ada'), password: 'a long enough password' })).status, 200);
  assert.deepStrictEqual((await phone2('GET', '/api/mine')).data.list.map((x) => [x.id, x.title]), [[sw.id, 'Maple Street cookie swap']]);
  const g = (await phone2('GET', `/api/h/${sw.id}`)).data.g;
  assert.deepStrictEqual([g.role, g.me], ['host', sw.me]);
  assert.strictEqual(g.t, sw.g.t, 'keeping it changed nothing anyone is shown');
  assert.strictEqual((await phone2('POST', `/api/h/${sw.id}/act`, { action: { t: 'cookie', bid: sw.me, cookie: 'Shortbread' } })).status, 200);
  const eve = await register('eve');
  assert.strictEqual((await eve('GET', `/api/h/${sw.id}`)).status, 404);
  assert.strictEqual((await eve('POST', `/api/h/${sw.id}/keep`, {})).status, 404);
  assert.deepStrictEqual((await eve('GET', '/api/mine')).data.list, []);
  const dump = store._dump();
  assert.ok(!dump.includes(mail('ada')) && !dump.includes('ada%40') && !dump.includes(Buffer.from(mail('ada')).toString('base64url')), 'the email (or the id made from it) is in the app’s own store');
  assert.deepStrictEqual((await phone2('DELETE', `/api/mine/${sw.id}`)).data, { ok: true });
  assert.deepStrictEqual((await phone2('GET', '/api/mine')).data.list, []);
  assert.strictEqual((await phone2('DELETE', '/api/mine/nope')).status, 400);
  await sw.host('POST', `/api/h/${sw.id}/keep`, {});
  await sw.host('DELETE', `/api/h/${sw.id}`);
  assert.deepStrictEqual((await sw.host('GET', '/api/mine')).data.list, []);
});

test('what the store holds: swaps and the accounts’ lists of them - and in them no browser key, no baker’s key, no account id and no email address; who voted for what never leaves it', async () => {
  const { sw, chidi, maya } = await table();
  await register('host2', sw.host);
  await sw.host('POST', `/api/h/${sw.id}/keep`, {});
  await actOn(sw, { t: 'phase', to: 'vote' });
  await chidi.act({ t: 'vote', for: maya.bid });
  const all = JSON.parse(store._dump());
  assert.deepStrictEqual(all.map((c) => c[0]).sort(), ['mine', 'swaps']);
  const dump = store._dump();
  assert.ok(!dump.includes(sw.host.cookies.dozen_k), 'a browser key is stored');
  assert.ok(!dump.includes(chidi.me.split('.')[1]) && !dump.includes(maya.me.split('.')[1]), 'a baker’s key is stored');
  assert.ok(!dump.includes(AT) && !dump.includes('example.com'));
  const doc = await store.get('swaps', sw.id);
  assert.deepStrictEqual(Object.keys(doc).sort(), ['bakers', 'createdAt', 'expect', 'host', 'id', 'phase', 'plate', 'share', 'take', 'title', 'updatedAt', 'v', 'votes', 'when']);
  assert.deepStrictEqual(Object.keys(doc.host).sort(), ['bid', 'keyHash', 'name', 'owner']);
  assert.strictEqual(doc.host.keyHash, G.tagOf(sw.host.cookies.dozen_k, sw.id));
  assert.notStrictEqual(G.tagOf(sw.host.cookies.dozen_k, 'AAAAbbbbCCCCdddd'), doc.host.keyHash, 'a different hash in every swap');
  assert.ok(Object.keys(doc.bakers).every(C.isBid));
  const [bid, k] = chidi.me.split('.');
  assert.strictEqual(doc.bakers[bid].th, G.bakerTag(k, sw.id, bid));
  assert.notStrictEqual(G.bakerTag(k, sw.id, maya.bid), doc.bakers[bid].th, 'a key is one baker’s, in one swap');
  assert.ok(!('th' in doc.bakers[sw.me]), 'the starter is known by the cookie, not a baker key');
  for (const b of Object.values(doc.bakers)) assert.ok(Object.keys(b).every((x) => ['name', 'cookie', 'al', 'said', 'yield', 'note', 'recipe', 'th', 'at'].includes(x)), Object.keys(b).join(' '));
  assert.deepStrictEqual(doc.votes, { [chidi.bid]: maya.bid });
  const mineDocs = all.find((c) => c[0] === 'mine')[1].map((x) => x[1]);
  assert.deepStrictEqual(Object.keys(mineDocs.find((x) => x.s && x.s[sw.id])).sort(), ['owner', 's', 'updatedAt']);
  assert.ok(identityStore);
});

/* ---------------- run ---------------- */

(async () => {
  const hostApp = express();
  hostApp.set('trust proxy', 1);
  hostApp.use('/dozen', app);
  const server = http.createServer(hostApp).listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/dozen`;
  let failed = 0;
  for (const t of tests) {
    try { await t.fn(); console.log(`  ok  ${t.name}`); } catch (err) { failed++; console.log(`  FAIL ${t.name}\n       ${err.stack.split('\n').slice(0, 8).join('\n       ')}`); }
  }
  server.close();
  console.log(`\n${tests.length - failed}/${tests.length} passed`);
  process.exit(failed ? 1 : 0);
})();
