// The rules first (text, ids, what a swap and a baker may hold, the number
// to bake, the lock, the door, one of each, the votes, what each side is
// shown, the words, the example, the storage module), then the look, the
// page's promises and the copy, then end to end against the memory store:
//   DOZEN_MEMORY=1 node test/run.js   (or `npm test`)
//
// The HTTP half drives the real Express app mounted under /dozen, the way
// the lab mounts it, so the key cookie's path, the parser and the limiters
// run as deployed. Every name here is made up; phone numbers are built
// from pieces so no file carries one.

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

const { app, store, identityStore, LIMITS } = require('../server');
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

/* A swap built by hand for the rules. Ids count up, so they are easy to
 * read; every baker "joins" from a browser of their own. */
const NOW = Date.parse('2026-12-07T15:00:00Z');
let seq = 0;
function ctx(over) {
  seq++;
  return { now: NOW + seq, role: 'guest', me: '', kh: `kh-${seq}`, ids: [`x${String(seq).padStart(8, '0')}`], keys: [`k${String(seq).padStart(21, '0')}`], ...(over || {}) };
}
const HOST = { role: 'host' };
const blank = (over) => ({ id: 'AAAAbbbbCCCCdddd', title: 'Cookie swap', day: '2026-12-13', note: '', each: 6, extra: 6, dupes: 0, phase: 'plan', v: 1, share: 'S'.repeat(22), host: { name: 'Priya', keyHash: 'h' }, bakers: {}, updatedAt: new Date(NOW).toISOString(), ...(over || {}) });
const act = (doc, a, over) => C.patch(doc, C.act(doc, a, ctx(over)));
const bidOf = (doc, name) => C.bakerIds(doc).find((id) => doc.bakers[id].name === name);
const as = (doc, name) => ({ role: doc.bakers[bidOf(doc, name)].h ? 'host' : 'guest', me: bidOf(doc, name) });
const join = (doc, name, cookie, more) => act(doc, { t: 'join', name, cookie, ...(more || {}) }, name === 'Priya' ? HOST : undefined);
/** Priya (host), Sam, Lena, Marcus - each with a cookie. */
const four = (over) => [['Priya', 'Cardamom snowballs'], ['Sam', 'Snickerdoodles'], ['Lena', 'Gingerbread stars'], ['Marcus', 'Peanut butter blossoms']].reduce((d, [n, c]) => join(d, n, c), blank(over));

test('text: cleaned to one line and a length; an email address, a link, a phone number and markup are refused with a reason, never quietly changed; a recipe keeps its lines and its numbers', () => {
  assert.strictEqual(C.line(`  Brown   butter${ZW}\n snicker${RLO}doodles `, 40), 'Brown butter snickerdoodles');
  assert.strictEqual(C.line('<b>Bold</b> cookie', 40), 'Bold cookie');
  assert.strictEqual(Array.from(C.line('x'.repeat(500), 40)).length, 40);
  assert.match(C.refuse(`sam${AT}example.com`), /No email/);
  assert.match(C.refuse(`sam${FW_AT}example.com`), /No email/);
  assert.match(C.refuse('see https://example.com/recipe'), /No links/);
  assert.match(C.refuse('www.example.com'), /No links/);
  assert.match(C.refuse(`call ${PHONE}`), /No phone/);
  assert.match(C.refuse('<script>'), /No markup/);
  assert.strictEqual(C.refuse('Chewy in the middle, 3 kinds of sugar'), '');
  throwsWith(() => C.field(`x${AT}y.co`, 40, 'The cookie'), 400, /^The cookie: No email/);
  // A recipe is full of numbers, and none of them is a phone number.
  const recipe = 'Makes 24.\r\n\r\n\r\n2 1/4 cups flour\n350 for 10-12 minutes.  \n\n';
  assert.strictEqual(C.block(recipe, 2000, 60, 'The recipe'), 'Makes 24.\n\n2 1/4 cups flour\n350 for 10-12 minutes.');
  assert.strictEqual(C.block('Makes 24. 350. 10-12 minutes, 2 trays', 2000, 60), 'Makes 24. 350. 10-12 minutes, 2 trays');
  throwsWith(() => C.block(`ring me on ${PHONE.replace(/ /g, '-')}`, 2000, 60, 'The recipe'), 400, /^The recipe: No phone/);
  throwsWith(() => C.block('123456789 times', 2000, 60), 400, /No phone/);
  throwsWith(() => C.block(`ask sam${AT}example.com`, 2000, 60), 400, /No email/);
  throwsWith(() => C.block('http://example.com/cookies', 2000, 60, 'The recipe'), 400, /No links, please - type the recipe out/);
  throwsWith(() => C.block('<img src=x>', 2000, 60), 400, /No markup/);
  throwsWith(() => C.block(Array.from({ length: 61 }, (_, i) => `step ${i}`).join('\n'), 2000, 60, 'The recipe'), 400, /60 lines at most/);
  throwsWith(() => C.block('x'.repeat(190) + '\n' + 'y'.repeat(190) + '\n' + 'z'.repeat(190), 500, 60, 'The recipe'), 400, /500 characters at most/);
  assert.strictEqual(C.block(undefined, 2000, 60), '');
  assert.strictEqual(C.cleanName('  priya9 '), 'priya'); assert.strictEqual(C.cleanName('Grandpa Theo'), 'Grandpa Theo');
  assert.strictEqual(C.cleanName(`x${AT}y.co`), ''); assert.strictEqual(C.cleanName('12345'), ''); assert.strictEqual(C.cleanName('<b>'), '');
  assert.strictEqual(Array.from(C.cleanName('a'.repeat(99))).length, C.LIMITS.name);
  assert.strictEqual(C.count('6', 1, 12, 'x', 6), 6); assert.strictEqual(C.count(undefined, 1, 12, 'x', 6), 6); assert.strictEqual(C.count('', 0, 24, 'x', 3), 3);
  for (const bad of [0, 13, 1.5, '1e1', 'six', {}, [], -1, NaN]) throwsWith(() => C.count(bad, 1, 12, 'How many', 6), 400, /^How many: a whole number from 1 to 12/);
  assert.deepStrictEqual([C.dozens(42), C.dozens(48), C.dozens(50), C.dozens(9), C.dozens(12), C.dozens(18), C.dozens(0)], ['3½ dozen', '4 dozen', '4 dozen and 2', '9', '1 dozen', '1½ dozen', '0']);
  assert.strictEqual(C.esc('<a href="x">\'&'), '&lt;a href=&quot;x&quot;&gt;&#39;&amp;');
  assert.deepStrictEqual([C.plural(1, 'baker'), C.plural(2, 'baker'), C.listOf(['a', 'b', 'c']), C.listOf(['a']), C.listOf([])], ['1 baker', '2 bakers', 'a, b and c', 'a', '']);
});

test('ids, days and the bakers’ link: the key rides after the #, only a whole, well-formed link is read; a day is a real calendar day, said with its weekday', () => {
  assert.ok(C.isSwapId('A'.repeat(16)) && !C.isSwapId('A'.repeat(15)) && !C.isSwapId('__proto__') && !C.isSwapId(5));
  assert.ok(C.isBid('b0000000a') && !C.isBid('p0000000a') && !C.isBid('constructor') && !C.isBid('b0000000A'));
  assert.ok(C.isKey('k'.repeat(22)) && !C.isKey('k'.repeat(21)));
  const link = C.joinLink('https://x.test/dozen/', 'A'.repeat(16), 'k'.repeat(22));
  assert.strictEqual(link, `https://x.test/dozen/#join=${'A'.repeat(16)}.${'k'.repeat(22)}`);
  assert.deepStrictEqual(C.parseJoin(link.slice(link.indexOf('#'))), { id: 'A'.repeat(16), k: 'k'.repeat(22) });
  for (const bad of ['#join=short.k', `#join=${'A'.repeat(16)}`, `#join=${'A'.repeat(16)}.${'k'.repeat(22)}x`, '#swap', '', null]) assert.strictEqual(C.parseJoin(bad), null);
  assert.strictEqual(C.cleanDay('2026-12-13'), '2026-12-13');
  for (const bad of ['2026-02-30', '2026-13-01', '13/12/2026', '', null, '1999-12-13']) assert.strictEqual(C.cleanDay(bad), '');
  assert.strictEqual(C.dayWords('2026-12-13'), 'Sunday, December 13');
  assert.deepStrictEqual([C.daysTo('2026-12-13', NOW), C.daysTo('2026-12-07', NOW), C.daysTo('2026-12-01', NOW)], [6, 0, -6]);
  assert.deepStrictEqual([C.daysText('2026-12-13', NOW), C.daysText('2026-12-08', NOW), C.daysText('2026-12-07', NOW), C.daysText('2026-12-01', NOW), C.daysText('', NOW)], ['Sunday, December 13 - 6 days to go', 'Tuesday, December 8 - tomorrow', 'Today', 'Tuesday, December 1', '']);
  let n = 0; const id = C.newId(() => (n++) % 32, 8, 'x');
  assert.match(id, /^x[a-z2-9]{8}$/);
});

test('what a swap and a baker may hold: a name for the swap (or the host’s), a real day, a note, how many of each from 1 to 12, a plate from 0 to 24; a baker is a first name, maybe a cookie, what is in it, a note and a recipe', () => {
  assert.deepStrictEqual(C.cleanSwap({}, 'Priya'), { title: 'Priya’s cookie swap', day: '', note: '', each: 6, extra: 6, dupes: 0 });
  assert.deepStrictEqual(C.cleanSwap({ title: ' Maple  Street swap ', day: '2026-12-13', note: 'At Priya’s, 2 o’clock. Bring a tin.', each: 4, extra: 0, dupes: 'yes' }, 'Priya'), { title: 'Maple Street swap', day: '2026-12-13', note: 'At Priya’s, 2 o’clock. Bring a tin.', each: 4, extra: 0, dupes: 1 });
  assert.strictEqual(C.cleanSwap({}, '').title, 'Cookie swap');
  throwsWith(() => C.cleanSwap({ day: '2026-02-31' }, 'P'), 400, /real date/);
  throwsWith(() => C.cleanSwap({ each: 13 }, 'P'), 400, /takes home: a whole number from 1 to 12/);
  throwsWith(() => C.cleanSwap({ each: 0 }, 'P'), 400, /from 1 to 12/);
  throwsWith(() => C.cleanSwap({ extra: 25 }, 'P'), 400, /The tasting plate: a whole number from 0 to 24/);
  throwsWith(() => C.cleanSwap({ note: `text me ${PHONE}` }, 'P'), 400, /^The note: No phone/);
  throwsWith(() => C.cleanSwap({ title: `x${AT}y.co` }, 'P'), 400, /^The name: No email/);
  assert.deepStrictEqual(C.cleanBake({ name: 'Sam', cookie: 'Snickerdoodles', al: ['egg', 'gluten', 'egg', 'plutonium', 7], note: 'Chewy', recipe: 'Mix.\nBake.' }), { name: 'Sam', cookie: 'Snickerdoodles', al: ['gluten', 'egg'], note: 'Chewy', recipe: 'Mix.\nBake.' });
  assert.deepStrictEqual(C.cleanBake({ name: 'Dolores' }), { name: 'Dolores', cookie: '', al: [], note: '', recipe: '' });
  throwsWith(() => C.cleanBake({ cookie: 'x' }), 400, /Type a first name/);
  throwsWith(() => C.cleanBake({ name: `s${AT}x.co` }), 400, /^The name: No email/);
  throwsWith(() => C.cleanBake({ name: 'Sam', al: ['nuts'] }), 400, /Name the cookie first/);
  throwsWith(() => C.cleanBake({ name: 'Sam', recipe: 'Mix.' }), 400, /Name the cookie first/);
  throwsWith(() => C.cleanBake({ name: 'Sam', cookie: 'see www.example.com' }), 400, /^The cookie: No links/);
  assert.deepStrictEqual(C.ALLERGENS.map((a) => a[0]), ['nuts', 'peanuts', 'gluten', 'dairy', 'egg', 'soy', 'sesame']);
  assert.deepStrictEqual(C.CATS.map((c) => c[1]), ['Tastiest', 'Best looking', 'Most creative']);
});

test('how many to bake: each × (bakers − 1) + the plate - nothing until a second baker joins, moving as bakers join and drop out, and said in dozens', () => {
  let d = join(blank(), 'Priya', 'Cardamom snowballs');
  let p = C.plan(d);
  assert.deepStrictEqual([p.n, p.ready, p.bake, p.take, p.home], [1, false, 0, 0, 0]);
  assert.strictEqual(C.bakeText(p), 'The number to bake appears once a second baker joins.');
  assert.strictEqual(C.homeText(p), '');
  d = join(d, 'Sam', 'Snickerdoodles');
  p = C.plan(d);
  assert.deepStrictEqual([p.n, p.ready, p.bake, p.take, p.plate, p.home, p.table], [2, true, 12, 6, 6, 6, 24]);
  assert.strictEqual(C.bakeText(p), 'Bake 12 - 1 dozen: 6 for each of the other 1 baker, and 6 for the tasting plate.');
  d = four();
  p = C.plan(d);
  assert.deepStrictEqual([p.n, p.bake, p.take, p.plate, p.home], [4, 24, 6, 6, 18]);
  assert.strictEqual(C.homeText(p), 'Everyone goes home with 18 cookies - 6 each of 3 kinds. Bring a tin that holds them.');
  // Every size of swap, every setting: the batch is exactly what leaves the table plus the plate.
  for (let n = 2; n <= 30; n++) for (const each of [1, 3, 6, 12]) for (const extra of [0, 6, 24]) {
    let s = blank({ each, extra });
    for (let i = 0; i < n; i++) s = act(s, { t: 'join', name: `Baker ${String.fromCharCode(65 + (i % 26))}${i >= 26 ? 'x' : ''}`, cookie: `Cookie number ${'abcdefghijklmnopqrstuvwxyzABCD'[i]}` }, i ? undefined : HOST);
    const q = C.plan(s);
    assert.deepStrictEqual([q.n, q.bake, q.take, q.plate], [n, each * (n - 1) + extra, each, extra], `${n} ${each} ${extra}`);
    assert.strictEqual(q.take * (q.n - 1) + q.plate, q.bake);
  }
  // Someone drops out: they stop counting, and come back the same way.
  const lena = bidOf(d, 'Lena');
  d = act(d, { t: 'out', bid: lena, on: 1 }, as(d, 'Lena'));
  p = C.plan(d);
  assert.deepStrictEqual([p.n, p.out, p.bake, p.kinds.length], [3, 1, 18, 3]);
  assert.strictEqual(C.bakeText(p), 'Bake 18 - 1½ dozen: 6 for each of the other 2 bakers, and 6 for the tasting plate.');
  d = act(d, { t: 'out', bid: lena }, as(d, 'Lena'));
  assert.strictEqual(C.plan(d).bake, 24);
  // No plate: the sentence does not mention one.
  assert.strictEqual(C.bakeText(C.plan(four({ extra: 0, each: 3 }))), 'Bake 9 - 3 for each of the other 3 bakers.');
  // Who has named a cookie, who has baked, whose recipe is in.
  d = join(d, 'Dolores');
  d = act(d, { t: 'baked', bid: bidOf(d, 'Sam'), on: 1 }, as(d, 'Sam'));
  d = act(d, { t: 'edit', bid: bidOf(d, 'Sam'), name: 'Sam', cookie: 'Snickerdoodles', al: ['gluten', 'egg'], recipe: 'Mix.\nBake.' }, as(d, 'Sam'));
  p = C.plan(d);
  assert.deepStrictEqual([p.n, p.kinds.length, p.missing.map((r) => r.name), p.nBaked, p.nRecipes, p.free.gluten, p.free.nuts], [5, 4, ['Dolores'], 1, 1, 3, 4]);
});

test('the lock: the host fixes the number so nobody bakes again - after it a late drop-out or a late baker shares out the same batch, and what is left goes to the plate', () => {
  let d = four();
  for (const n of ['Yuki', 'Dolores', 'Theo']) d = join(d, n, `${n}’s shortbread bars`);
  assert.strictEqual(C.plan(d).bake, 42);
  throwsWith(() => C.act(d, { t: 'lock', on: 1 }, ctx(as(d, 'Sam'))), 403, /Only the host/);
  throwsWith(() => C.act(join(blank(), 'Priya'), { t: 'lock', on: 1 }, ctx(HOST)), 400, /two bakers/);
  d = act(d, { t: 'lock', on: 1 }, HOST);
  assert.deepStrictEqual([C.lockN(d), d.lock.n], [7, 7]);
  const again = C.act(d, { t: 'lock', on: 1 }, ctx(HOST));
  assert.deepStrictEqual([again.set, again.del], [{}, []], 'locking twice changes nothing');
  let p = C.plan(d);
  assert.deepStrictEqual([p.locked, p.bake, p.take, p.plate], [7, 42, 6, 6]);
  // Nobody new from the link; the host can still add someone.
  throwsWith(() => C.act(d, { t: 'join', name: 'Bea', cookie: 'Lemon thumbprints' }, ctx()), 409, /locked - ask Priya to add you/);
  // One drops out after the lock: still 42 each, 6 kinds to take 7 of... no - shared again, the rest to the plate.
  let e = act(d, { t: 'out', bid: bidOf(d, 'Theo'), on: 1 }, as(d, 'Theo'));
  p = C.plan(e);
  assert.deepStrictEqual([p.n, p.bake, p.take, p.plate, p.home], [6, 42, 7, 7, 35]);
  assert.strictEqual(p.take * (p.n - 1) + p.plate, p.bake);
  // The host adds one after the lock: nobody bakes more, everyone takes a little less.
  e = act(d, { t: 'add', name: 'Bea', cookie: 'Lemon thumbprints' }, { ...as(d, 'Priya') });
  p = C.plan(e);
  assert.deepStrictEqual([p.n, p.bake, p.take, p.plate], [8, 42, 5, 7]);
  assert.strictEqual(p.take * (p.n - 1) + p.plate, p.bake);
  // The settings cannot move under a lock; the rest of the details can.
  throwsWith(() => C.act(d, { t: 'details', title: 'x', each: 4, extra: 6 }, ctx(HOST)), 409, /numbers are locked/);
  assert.strictEqual(act(d, { t: 'details', title: 'New name', each: 6, extra: 6 }, HOST).title, 'New name');
  // Unlocked, it follows the bakers again.
  e = act(act(d, { t: 'out', bid: bidOf(d, 'Theo'), on: 1 }, as(d, 'Theo')), { t: 'lock' }, HOST);
  assert.deepStrictEqual([C.lockN(e), e.lock, C.plan(e).bake, C.plan(e).take], [0, undefined, 36, 6]);
  // A lock that is not a whole number of two or more is no lock.
  for (const bad of [{ n: 1 }, { n: 2.5 }, { n: '7' }, 7, null]) assert.strictEqual(C.lockN({ lock: bad }), 0);
});

test('the door, for bakers: join once from a browser of your own; change your own row and nobody else’s; drop out and come back; mark it baked once it has a name', () => {
  let d = join(blank(), 'Priya', 'Cardamom snowballs');
  const priya = bidOf(d, 'Priya');
  assert.deepStrictEqual(d.bakers[priya], { o: 1, kh: d.bakers[priya].kh, h: 1, name: 'Priya', cookie: 'Cardamom snowballs' });
  d = join(d, 'Sam', 'Snickerdoodles', { al: ['egg', 'gluten'], note: 'Chewy', recipe: 'Mix.\nBake.' });
  const sam = bidOf(d, 'Sam');
  assert.deepStrictEqual(d.bakers[sam], { o: 2, kh: d.bakers[sam].kh, name: 'Sam', cookie: 'Snickerdoodles', note: 'Chewy', recipe: 'Mix.\nBake.', al: ['gluten', 'egg'] });
  assert.ok(d.bakers[sam].kh && d.bakers[sam].kh !== d.bakers[priya].kh);
  // Once: a browser already in cannot join again; nor without a browser key.
  throwsWith(() => C.act(d, { t: 'join', name: 'Sam again' }, ctx({ me: sam })), 409, /in this swap already/);
  throwsWith(() => C.act(d, { t: 'join', name: 'Ghost' }, ctx({ kh: '' })), 500);
  throwsWith(() => C.act(d, { t: 'join', name: '' }, ctx()), 400, /first name/);
  // Their own row, and only theirs.
  d = act(d, { t: 'edit', bid: sam, name: 'Sammy', cookie: 'Brown butter snickerdoodles', al: [], note: '', recipe: '' }, { role: 'guest', me: sam });
  assert.deepStrictEqual(d.bakers[sam], { o: 2, kh: d.bakers[sam].kh, name: 'Sammy', cookie: 'Brown butter snickerdoodles' }, 'what was cleared is removed, not left empty');
  throwsWith(() => C.act(d, { t: 'edit', bid: priya, name: 'Priya', cookie: 'Burnt' }, ctx({ me: sam })), 403, /someone else/);
  throwsWith(() => C.act(d, { t: 'out', bid: priya, on: 1 }, ctx({ me: sam })), 403);
  throwsWith(() => C.act(d, { t: 'baked', bid: priya, on: 1 }, ctx({ me: sam })), 403);
  throwsWith(() => C.act(d, { t: 'edit', bid: sam, name: 'x', cookie: 'y' }, ctx({ me: '' })), 403);
  throwsWith(() => C.act(d, { t: 'edit', bid: 'b0000zzzz', name: 'x' }, ctx(HOST)), 404, /not in the swap/);
  // The host may change anyone's.
  assert.strictEqual(act(d, { t: 'edit', bid: sam, name: 'Sam', cookie: 'Snickerdoodles' }, HOST).bakers[sam].name, 'Sam');
  // Out and back; baked needs a cookie and records the first time only.
  d = act(d, { t: 'out', bid: sam, on: 1 }, { role: 'guest', me: sam });
  assert.strictEqual(d.bakers[sam].out, 1);
  assert.deepStrictEqual(C.act(d, { t: 'out', bid: sam, on: 1 }, ctx({ me: sam })).set, {});
  d = act(d, { t: 'out', bid: sam, on: 0 }, { role: 'guest', me: sam });
  assert.strictEqual(d.bakers[sam].out, undefined);
  d = act(d, { t: 'baked', bid: sam, on: 1 }, { role: 'guest', me: sam, now: 111 });
  assert.strictEqual(d.bakers[sam].baked, 111);
  assert.deepStrictEqual(C.act(d, { t: 'baked', bid: sam, on: 1 }, ctx({ me: sam })).set, {}, 'a second tap changes nothing');
  d = act(d, { t: 'baked', bid: sam }, { role: 'guest', me: sam });
  assert.strictEqual(d.bakers[sam].baked, undefined);
  const dol = join(d, 'Dolores');
  throwsWith(() => C.act(dol, { t: 'baked', bid: bidOf(dol, 'Dolores'), on: 1 }, ctx(as(dol, 'Dolores'))), 400, /Name the cookie first/);
  throwsWith(() => C.act(d, { t: 'nonsense' }, ctx(HOST)), 400, /does not know how/);
  for (const bad of [null, 'join', 7, []]) throwsWith(() => C.act(d, bad, ctx(HOST)), 400);
});

test('the door, for the host only: the details, the link, the lock, the voting, adding a baker with no phone and taking one out - thirty bakers at most, and the host stays', () => {
  let d = four();
  const sam = as(d, 'Sam');
  for (const a of [{ t: 'details', title: 'Mine now' }, { t: 'relink' }, { t: 'lock', on: 1 }, { t: 'phase', to: 'vote' }, { t: 'add', name: 'Friend', cookie: 'Shortbread' }, { t: 'del', bid: bidOf(d, 'Lena') }]) throwsWith(() => C.act(d, a, ctx(sam)), 403, /Only the host/);
  assert.deepStrictEqual(C.HOST_ONLY, ['details', 'relink', 'lock', 'phase', 'add', 'del']);
  d = act(d, { t: 'details', title: 'Maple Street swap', day: '2026-12-20', note: 'Bring a tin', each: 4, extra: 0, dupes: 1 }, HOST);
  assert.deepStrictEqual([d.title, d.day, d.note, d.each, d.extra, d.dupes], ['Maple Street swap', '2026-12-20', 'Bring a tin', 4, 0, 1]);
  const k = ctx(HOST);
  assert.deepStrictEqual(C.act(d, { t: 'relink' }, k).set, { share: k.keys[0] });
  throwsWith(() => C.act(d, { t: 'relink' }, ctx({ role: 'host', keys: ['short'] })), 500);
  // A baker the host keeps: no browser of their own.
  d = act(d, { t: 'add', name: 'Grandpa Theo', cookie: 'Chocolate crinkles', al: ['egg'] }, HOST);
  const theo = bidOf(d, 'Grandpa Theo');
  assert.deepStrictEqual(d.bakers[theo], { o: 5, m: 1, name: 'Grandpa Theo', cookie: 'Chocolate crinkles', al: ['egg'] });
  assert.ok(C.plan(d).rows.find((r) => r.bid === theo).managed);
  // Out for good - and their votes with them.
  d = act(d, { t: 'phase', to: 'vote' }, HOST);
  d = act(d, { t: 'vote', cat: 'taste', bid: bidOf(d, 'Lena') }, as(d, 'Sam'));
  d = act(d, { t: 'del', bid: bidOf(d, 'Sam') }, HOST);
  assert.deepStrictEqual([bidOf(d, 'Sam'), d.votes], [undefined, {}]);
  throwsWith(() => C.act(d, { t: 'del', bid: bidOf(d, 'Priya') }, ctx(HOST)), 400, /The host stays/);
  throwsWith(() => C.act(d, { t: 'del', bid: '__proto__' }, ctx(HOST)), 404);
  // Thirty.
  let full = blank({ dupes: 1 });
  for (let i = 0; i < 30; i++) full = act(full, { t: 'add', name: 'Baker', cookie: 'Shortbread' }, HOST);
  assert.strictEqual(C.bakerIds(full).length, 30);
  throwsWith(() => C.act(full, { t: 'add', name: 'One more' }, ctx(HOST)), 400, /30 bakers at most/);
  throwsWith(() => C.act(full, { t: 'join', name: 'One more' }, ctx()), 400, /30 bakers at most/);
  // An id that is taken is never written over.
  throwsWith(() => C.act(d, { t: 'add', name: 'Clash' }, ctx({ role: 'host', ids: [`x${bidOf(d, 'Priya').slice(1)}`] })), 500);
});

test('one of each: a cookie someone still in has claimed is refused with their name, however it is spelt; dropping out frees it; the host may allow doubles, and then they are pointed out', () => {
  assert.strictEqual(C.cookieKey('Snickerdoodles'), C.cookieKey('the snicker-doodle!'));
  assert.strictEqual(C.cookieKey('Gingerbread Stars'), C.cookieKey('gingerbread star cookies'));
  assert.strictEqual(C.cookieKey('Crème brûlée bites'), C.cookieKey('creme brulee bite'));
  assert.notStrictEqual(C.cookieKey('Chocolate chip'), C.cookieKey('Chocolate crinkles'));
  assert.notStrictEqual(C.cookieKey('Swiss kisses'), C.cookieKey('Swiss kiss biscuits'));
  assert.strictEqual(C.cookieKey('cookies'), '');
  let d = four();
  throwsWith(() => C.act(d, { t: 'join', name: 'Yuki', cookie: 'The Snickerdoodle' }, ctx()), 409, /^Sam is already baking the snickerdoodle - a swap wants one of each\. Pick another\?$/);
  assert.strictEqual((() => { try { C.act(d, { t: 'join', name: 'Yuki', cookie: 'snickerdoodles' }, ctx()); } catch (e) { return e.code; } return ''; })(), 'dupe');
  throwsWith(() => C.act(d, { t: 'edit', bid: bidOf(d, 'Lena'), name: 'Lena', cookie: 'SNICKERDOODLES' }, ctx(as(d, 'Lena'))), 409, /Sam is already baking/);
  throwsWith(() => C.act(d, { t: 'add', name: 'Theo', cookie: 'Snickerdoodle' }, ctx(HOST)), 409);
  // Your own cookie is not a clash with itself.
  assert.strictEqual(act(d, { t: 'edit', bid: bidOf(d, 'Sam'), name: 'Sam', cookie: 'snickerdoodles', note: 'now chewy' }, as(d, 'Sam')).bakers[bidOf(d, 'Sam')].note, 'now chewy');
  assert.deepStrictEqual([C.clash(d, bidOf(d, 'Sam'), 'Snickerdoodles'), C.clash(d, '', 'Snickerdoodles'), C.clash(d, '', 'Madeleines'), C.clash(d, '', '')], ['', 'Sam', '', '']);
  // Sam drops out: the snickerdoodles are free, and Sam cannot come back with them once taken.
  d = act(d, { t: 'out', bid: bidOf(d, 'Sam'), on: 1 }, as(d, 'Sam'));
  d = join(d, 'Yuki', 'Snickerdoodles');
  throwsWith(() => C.act(d, { t: 'out', bid: bidOf(d, 'Sam') }, ctx(as(d, 'Sam'))), 409, /Yuki is baking snickerdoodles now - pick another cookie first/);
  assert.strictEqual(C.plan(d).dupes, 0);
  // Doubles allowed: nothing is refused, both rows say who else.
  d = act(d, { t: 'details', title: d.title, dupes: 1 }, HOST);
  d = act(d, { t: 'out', bid: bidOf(d, 'Sam') }, as(d, 'Sam'));
  const p = C.plan(d);
  assert.strictEqual(p.dupes, 2);
  assert.deepStrictEqual(p.rows.filter((r) => r.dup.length).map((r) => [r.name, r.dup]), [['Sam', ['Yuki']], ['Yuki', ['Sam']]]);
});

test('the votes: open only when the host opens them; one pick a prize from a phone of your own, never your own cookie, never one that is not on the table; changed or taken back; counted without saying who chose what', () => {
  let d = four();
  const [priya, sam, lena, marcus] = ['Priya', 'Sam', 'Lena', 'Marcus'].map((n) => bidOf(d, n));
  throwsWith(() => C.act(d, { t: 'vote', cat: 'taste', bid: lena }, ctx({ me: sam })), 409, /has not opened yet/);
  throwsWith(() => C.act(d, { t: 'phase', to: 'done' }, ctx(HOST)), 400, /Open the voting first/);
  throwsWith(() => C.act(d, { t: 'phase', to: 'later' }, ctx(HOST)), 400);
  throwsWith(() => C.act(join(blank(), 'Priya', 'Snowballs'), { t: 'phase', to: 'vote' }, ctx(HOST)), 400, /at least two cookies/);
  d = act(d, { t: 'phase', to: 'vote' }, HOST);
  assert.strictEqual(C.phaseOf(d), 'vote');
  assert.deepStrictEqual(C.act(d, { t: 'phase', to: 'vote' }, ctx(HOST)).set, {});
  throwsWith(() => C.act(d, { t: 'vote', cat: 'taste', bid: sam }, ctx({ me: sam })), 400, /Not your own/);
  throwsWith(() => C.act(d, { t: 'vote', cat: 'taste', bid: lena }, ctx({ me: '' })), 403, /Join the swap to vote/);
  throwsWith(() => C.act(d, { t: 'vote', cat: 'taste', bid: lena }, ctx({ me: 'b0000zzzz' })), 403);
  throwsWith(() => C.act(d, { t: 'vote', cat: 'smell', bid: lena }, ctx({ me: sam })), 400, /does not know that prize/);
  throwsWith(() => C.act(d, { t: 'vote', cat: 'taste', bid: 'constructor' }, ctx({ me: sam })), 404);
  const v = (doc, who, cat, to) => act(doc, { t: 'vote', cat, bid: to }, { me: who });
  d = v(d, sam, 'taste', lena); d = v(d, marcus, 'taste', lena); d = v(d, priya, 'taste', sam); d = v(d, lena, 'taste', sam);
  d = v(d, sam, 'looks', priya); d = v(d, lena, 'looks', priya); d = v(d, marcus, 'looks', priya);
  assert.deepStrictEqual(d.votes[sam], { taste: lena, looks: priya });
  let t = C.tally(d);
  assert.deepStrictEqual([t.voters, t.counts.taste, t.counts.looks, t.counts.bold], [4, { [lena]: 2, [sam]: 2 }, { [priya]: 3 }, {}]);
  assert.deepStrictEqual(t.winners.taste.map((w) => [w.name, w.n]), [['Sam', 2], ['Lena', 2]], 'a tie is a tie, in the order they joined');
  assert.deepStrictEqual(t.winners.looks, [{ bid: priya, name: 'Priya', cookie: 'Cardamom snowballs', n: 3 }]);
  assert.deepStrictEqual(t.winners.bold, []);
  assert.strictEqual(C.winnerText('taste', t.winners.taste), 'Tastiest: Sam’s Snickerdoodles and Lena’s Gingerbread stars - a tie (2 votes).');
  assert.strictEqual(C.winnerText('looks', t.winners.looks), 'Best looking: Priya’s Cardamom snowballs (3 votes).');
  assert.strictEqual(C.winnerText('bold', []), 'Most creative: no votes.');
  // Changed: the old pick is gone. The same pick again writes nothing. Taken back.
  d = v(d, marcus, 'taste', sam);
  assert.deepStrictEqual(C.tally(d).winners.taste.map((w) => [w.name, w.n]), [['Sam', 3]]);
  assert.deepStrictEqual(C.act(d, { t: 'vote', cat: 'taste', bid: sam }, ctx({ me: marcus })).set, {});
  d = act(d, { t: 'vote', cat: 'taste', bid: '' }, { me: marcus });
  assert.deepStrictEqual([d.votes[marcus], C.tally(d).counts.taste[sam]], [{ looks: priya }, 2]);
  // Someone who drops out, or whose cookie loses its name, is not on the table: no new votes, and theirs stop counting.
  let e = act(d, { t: 'out', bid: priya, on: 1 }, HOST);
  throwsWith(() => C.act(e, { t: 'vote', cat: 'bold', bid: priya }, ctx({ me: sam })), 400, /not on the table/);
  assert.deepStrictEqual(C.tally(e).winners.looks, []);
  // A stored vote for yourself, for a stranger or from a stranger counts for nothing.
  e = C.patch(d, { set: { [`votes.${sam}.bold`]: sam, 'votes.b0000zzzz': { bold: lena }, [`votes.${lena}.bold`]: 'b0000yyyy', 'votes.__proto__': { bold: lena } } });
  assert.deepStrictEqual(C.tally(e).counts.bold, {});
  // Closed: revealed, no more votes; the host may reopen, and the picks are still there.
  d = act(d, { t: 'phase', to: 'done' }, HOST);
  throwsWith(() => C.act(d, { t: 'vote', cat: 'bold', bid: lena }, ctx({ me: sam })), 409, /has closed/);
  d = act(d, { t: 'phase', to: 'vote' }, HOST);
  assert.strictEqual(d.votes[sam].taste, lena);
});

test('what each side is shown: everyone sees who is baking what and every recipe; nobody is sent a browser hash or an account tag; only the host is sent the link; a phone is sent its own picks and no one else’s, and the winners only once they are revealed', () => {
  let d = four({ host: { name: 'Priya', keyHash: 'HOSTHASH', owner: 'OWNERTAG' } });
  d = act(d, { t: 'add', name: 'Theo', cookie: 'Crinkles', recipe: 'Stir.\nBake.' }, HOST);
  d = act(d, { t: 'lock', on: 1 }, HOST);
  d = act(d, { t: 'phase', to: 'vote' }, HOST);
  const [priya, sam, lena] = ['Priya', 'Sam', 'Lena'].map((n) => bidOf(d, n));
  d = act(d, { t: 'vote', cat: 'taste', bid: lena }, { me: sam });
  d = act(d, { t: 'vote', cat: 'taste', bid: sam }, { me: priya });
  const host = C.view(d, 'host', priya), guest = C.view(d, 'guest', sam), looker = C.view(d, 'guest', '');
  assert.deepStrictEqual(Object.keys(host).sort(), ['bakers', 'day', 'dupes', 'each', 'extra', 'host', 'id', 'lock', 'me', 'note', 'phase', 'role', 'share', 't', 'title', 'voters', 'votes']);
  assert.deepStrictEqual(Object.keys(guest).sort(), Object.keys(host).filter((k) => k !== 'share').sort());
  assert.deepStrictEqual([host.role, host.me, host.share, guest.role, guest.me, guest.share, looker.me], ['host', priya, 'S'.repeat(22), 'guest', sam, undefined, '']);
  for (const v of [host, guest, looker]) {
    const s = JSON.stringify(v);
    assert.ok(!/HOSTHASH|OWNERTAG|kh-\d|"kh"|keyHash|owner/.test(s), 'a hash or a tag is sent');
    assert.deepStrictEqual(v.host, { name: 'Priya' });
    assert.deepStrictEqual(v.lock, { n: 5 });
    assert.strictEqual(v.voters, 2);
    assert.strictEqual(v.winners, undefined, 'no count before the reveal');
    assert.strictEqual(v.bakers[bidOf(d, 'Theo')].recipe, 'Stir.\nBake.');
    assert.deepStrictEqual(C.plan(v).bake, C.plan(d).bake, 'the page works the same number out from what it is sent');
  }
  assert.deepStrictEqual([host.votes, guest.votes, looker.votes], [{ [priya]: { taste: sam } }, { [sam]: { taste: lena } }, {}]);
  assert.deepStrictEqual(guest.bakers[sam], { name: 'Sam', o: 2, cookie: 'Snickerdoodles' });
  assert.deepStrictEqual([host.bakers[priya].h, host.bakers[bidOf(d, 'Theo')].m], [1, 1]);
  // A made-up "me" is nobody.
  assert.deepStrictEqual([C.view(d, 'guest', 'b0000zzzz').me, C.view(d, 'guest', '__proto__').me, C.view(d, 'guest', sam.toUpperCase()).votes], ['', '', {}]);
  // Revealed: the winners, with how many - and still never who chose them.
  const done = act(d, { t: 'phase', to: 'done' }, HOST);
  const after = C.view(done, 'guest', lena);
  assert.deepStrictEqual(after.winners.taste.map((w) => [w.name, w.cookie, w.n]), [['Sam', 'Snickerdoodles', 1], ['Lena', 'Gingerbread stars', 1]]);
  assert.deepStrictEqual(after.votes, {});
  assert.ok(!JSON.stringify(after).includes('counts'));
});

test('in words: the swap to paste anywhere, every recipe in one text, and what a cookie contains', () => {
  let d = four({ title: 'Maple Street swap', note: 'Bring a tin.' });
  d = act(d, { t: 'edit', bid: bidOf(d, 'Sam'), name: 'Sam', cookie: 'Snickerdoodles', al: ['gluten', 'dairy', 'egg'], recipe: 'Mix.\nBake at 375.' }, as(d, 'Sam'));
  d = join(d, 'Dolores');
  assert.strictEqual(C.allergenText(['gluten', 'dairy', 'egg']), 'Contains gluten, dairy and egg');
  assert.strictEqual(C.allergenText(['nuts']), 'Contains tree nuts'); assert.strictEqual(C.allergenText([]), '');
  assert.strictEqual(C.swapText(d, NOW), ['Maple Street swap', 'Sunday, December 13', 'Bring a tin.', '', 'Priya - Cardamom snowballs', 'Sam - Snickerdoodles (contains gluten, dairy and egg)', 'Lena - Gingerbread stars', 'Marcus - Peanut butter blossoms', 'Dolores - still deciding', '', 'Bake 30 - 2½ dozen: 6 for each of the other 4 bakers, and 6 for the tasting plate.', 'Everyone goes home with 24 cookies - 6 each of 4 kinds. Bring a tin that holds them.'].join('\n'));
  const r = C.recipesText(d);
  assert.ok(r.startsWith('Maple Street swap - the recipes\n\nCardamom snowballs - Priya\n(no recipe added yet)\n\nSnickerdoodles - Sam\nContains gluten, dairy and egg.\nMix.\nBake at 375.\n\n'));
  assert.ok(!r.includes('Dolores'), 'no cookie, no page in the book');
});

test('a swap is kept 400 days after its last change - so the recipes are there next December; a change is a patch of keys, never the whole swap', () => {
  const d = four();
  assert.ok(!C.expired(d, NOW + 399 * DAY) && C.expired(d, NOW + 401 * DAY) && C.expired({}, NOW) && C.expired({ updatedAt: 'soon' }, NOW));
  const c = C.act(d, { t: 'baked', bid: bidOf(d, 'Sam'), on: 1 }, ctx({ me: bidOf(d, 'Sam'), now: 5 }));
  assert.deepStrictEqual(c, { set: { [`bakers.${bidOf(d, 'Sam')}.baked`]: 5 }, del: [] });
  const before = JSON.stringify(d);
  C.patch(d, c);
  assert.strictEqual(JSON.stringify(d), before, 'a patch copies');
});

test('no clock and no dice in the rules: "now", every id and every link key are handed in', () => {
  const core = read('public/dozen-core.js');
  assert.ok(!/Date\.now|new Date\(\)|Math\.random|crypto/.test(core.replace(/\/\*[\s\S]*?\*\//g, '')), 'the rules read a clock or roll dice');
  const demo = read('public/demo.js');
  assert.ok(!/Date\.now|new Date\(\)|Math\.random/.test(demo));
});

test('the made-up swap: built by the same rules, every text clean; eight bakers, Bea out, so seven bake 42 - three and a half dozen; Dolores still deciding, three baked, five recipes in - and when its voting opens the others’ picks give it three winners', () => {
  const d = D.build();
  assert.deepStrictEqual(D.build(), d, 'the same every time');
  const p = C.plan(d);
  assert.deepStrictEqual([p.rows.length, p.n, p.out, p.bake, p.take, p.plate, p.home, p.kinds.length, p.missing.map((r) => r.name), p.nBaked, p.nRecipes, p.dupes, p.locked], [8, 7, 1, 42, 6, 6, 36, 6, ['Dolores'], 3, 5, 0, 0]);
  assert.strictEqual(C.bakeText(p), 'Bake 42 - 3½ dozen: 6 for each of the other 6 bakers, and 6 for the tasting plate.');
  assert.strictEqual(C.daysText(d.day, D.NOW), 'Sunday, December 13 - 6 days to go');
  for (const id of C.bakerIds(d)) {
    const b = d.bakers[id];
    assert.deepStrictEqual(C.cleanBake({ name: b.name, cookie: b.cookie, al: b.al, note: b.note, recipe: b.recipe }), { name: b.name, cookie: b.cookie || '', al: b.al || [], note: b.note || '', recipe: b.recipe || '' });
  }
  assert.deepStrictEqual([d.bakers[D.me(d, 'host')].name, d.bakers[D.me(d, 'guest')].name, d.bakers[D.me(d, 'host')].h], ['Priya', 'Sam', 1]);
  assert.deepStrictEqual(p.rows.filter((r) => r.managed).map((r) => r.name), ['Grandpa Theo']);
  assert.deepStrictEqual(p.free, { nuts: 5, peanuts: 5, gluten: 1, dairy: 2, egg: 2, soy: 6, sesame: 6 });
  // The page's own numbers, in its own words.
  const js = read('public/app.js');
  assert.ok(js.includes('“Bake 42 - 3½ dozen: 6 for each of the other 6 bakers, and 6 for the tasting plate.”'), 'the home page quotes the example');
  let v = C.patch(d, C.act(d, { t: 'phase', to: 'vote' }, { role: 'host' }));
  v = D.others(v);
  const t = C.tally(v);
  assert.deepStrictEqual([t.voters, t.winners.taste.map((w) => w.name), t.winners.looks.map((w) => w.name), t.winners.bold.map((w) => w.name)], [4, ['Sam'], ['Lena'], ['Grandpa Theo']]);
  assert.strictEqual(C.view(v, 'guest', D.me(v, 'guest')).winners, undefined);
  assert.deepStrictEqual(D.others(v), v, 'the same picks twice change nothing');
});

test('what the phone keeps: its swaps, the swaps opened from a link, the last name used, the last copy and the tin checklist - cleaned on the way in and out; storage that throws falls back to memory', () => {
  const mem = {};
  const ls = { getItem: (k) => (k in mem ? mem[k] : null), setItem: (k, v) => { mem[k] = String(v); }, removeItem: (k) => { delete mem[k]; } };
  const st = S.create(ls);
  assert.ok(st.persistent());
  st.putList([{ id: 'A'.repeat(16), title: '<b>Swap</b>' }, { id: 'A'.repeat(16), title: 'twice' }, { id: 'bad', title: 'x' }, null]);
  assert.deepStrictEqual(st.getList(), [{ id: 'A'.repeat(16), title: 'Swap' }]);
  st.putJoin([{ id: 'B'.repeat(16), k: 'k'.repeat(22), title: 'Ours', extra: 1 }, { id: 'C'.repeat(16), k: 'short', title: 'x' }]);
  assert.deepStrictEqual(st.getJoin(), [{ id: 'B'.repeat(16), k: 'k'.repeat(22), title: 'Ours' }]);
  st.putPrefs({ name: ' sam9 ', cur: 'nope', tab: 'table' });
  assert.deepStrictEqual(st.getPrefs(), { name: 'sam', cur: '', tab: 'table' });
  st.putPrefs({ tab: 'bank' });
  assert.strictEqual(st.getPrefs().tab, '');
  const g = C.view(four(), 'guest', '');
  st.putLast(g, 5);
  assert.deepStrictEqual(st.getLast(), { g, at: 5 });
  st.putLast({ id: 'nope' }, 5);
  assert.deepStrictEqual(st.getLast().g.id, g.id, 'a bad copy does not replace a good one');
  st.clearLast(); assert.strictEqual(st.getLast(), null);
  st.putTook({ ['A'.repeat(16)]: ['b0000000a', 'b0000000a', 'nope', 7], bad: ['b0000000a'], ['B'.repeat(16)]: 'x' });
  assert.deepStrictEqual(st.getTook(), { ['A'.repeat(16)]: ['b0000000a'], ['B'.repeat(16)]: [] });
  mem[S.KEYS.list] = '{not json';
  assert.deepStrictEqual(st.getList(), []);
  const broken = S.create({ getItem() { throw new Error('no'); }, setItem() { throw new Error('no'); }, removeItem() { throw new Error('no'); } });
  assert.ok(!broken.persistent());
  broken.putPrefs({ name: 'Sam' });
  assert.strictEqual(broken.getPrefs().name, 'Sam');
  assert.deepStrictEqual(Object.values(S.KEYS).every((k) => /^dozen-[a-z]+-v1$/.test(k)), true);
  assert.deepStrictEqual(S.TABS, ['swap', 'table', 'recipes', 'more']);
});

test('every text colour holds 4.5:1 on its surface in both themes; the lab card’s two colours hold white text, stand 14+ in CIE Lab from every earlier card (20+ from the cards that demand it) and its emoji is on no other card - drop #83 on 2026-12-07; 44px targets; motion only when asked for; no gradients', () => {
  const css = read('public/app.css');
  const tokens = (block) => Object.fromEntries([...block.matchAll(/--([a-z0-9-]+):\s*(#[0-9a-f]{6})/gi)].map((m) => [m[1], m[2].toLowerCase()]));
  const light = tokens(css.slice(css.indexOf(':root {'), css.indexOf('@media (prefers-color-scheme: dark)')));
  const darkBlock = css.slice(css.indexOf(':root[data-theme="dark"]'));
  const dark = tokens(darkBlock.slice(0, darkBlock.indexOf('}')));
  assert.deepStrictEqual(tokens(css.slice(css.indexOf('@media (prefers-color-scheme: dark)'), css.indexOf(':root[data-theme="dark"]'))), dark, 'both dark blocks agree');
  assert.deepStrictEqual([light.bg, dark.bg, light.accent, dark.accent], ['#ffffff', '#000000', '#4c1820', '#f2b8a8']);
  for (const [name, t] of [['light', light], ['dark', dark]]) {
    const ok = (fg, bg, min) => assert.ok(ratio(t[fg], t[bg]) >= (min || 4.5), `${name} ${fg} on ${bg}: ${ratio(t[fg], t[bg]).toFixed(2)}`);
    for (const fg of ['text', 'muted', 'link']) for (const bg of ['bg', 'card2', 'sheet']) ok(fg, bg);
    ok('accent-ink', 'accent'); ok('link', 'accent-bg'); ok('text', 'accent-bg'); ok('accent', 'accent-bg'); ok('bg', 'text'); ok('accent', 'bg'); ok('accent', 'sheet');
    for (const k of ['good', 'warn', 'bad']) { ok(k, `${k}-bg`); ok(k, 'bg'); ok(k, 'sheet'); }
    // The tick's ring and a hairline are shapes, not text: 3:1 (a hairline less).
    ok('muted', 'bg', 3); ok('line2', 'bg', 1.3); ok('bad', 'card2', 3); ok('accent', 'card2', 3); ok('good', 'card2', 3); ok('bg', 'good', 3);
  }
  const LAB = require('../../../lab');
  const lab = LAB.get('dozen');
  assert.ok(lab, 'Dozen is in lab.js');
  assert.deepStrictEqual([lab.dropped, lab.status, LAB.APPS.indexOf(lab) + 1], ['2026-12-07', 'testing', 83]);
  assert.deepStrictEqual([lab.color, lab.color2, light.brand, light.accent], ['#e0002c', '#4c1820', '#4c1820', '#4c1820']);
  assert.ok(ratio('#ffffff', lab.color) >= 4.5 && ratio('#ffffff', lab.color2) >= 4.5, 'the lab card colours hold white text');
  // 14+ from every card that existed when Dozen dropped, and 20+ from each
  // card whose own test demands 20 of every other card. A later card
  // answers for its own distance.
  const STRICT = ['snug', 'ladle', 'spotted', 'reset', 'trek', 'stars', 'punch', 'arrivals', 'baste', 'doorbuster', 'stroll'];
  const mineAt = LAB.APPS.indexOf(lab);
  LAB.APPS.forEach((a, i) => {
    if (a.slug === 'dozen') return;
    assert.notStrictEqual(a.emoji.replace(/️/g, ''), lab.emoji.replace(/️/g, ''), `${a.slug} has the same emoji`);
    if (i > mineAt) return;
    const min = STRICT.includes(a.slug) ? 20 : 14;
    for (const c of [a.color, a.color2]) for (const own of [lab.color, lab.color2]) assert.ok(labDist(own, c) >= min, `${own} is ${labDist(own, c).toFixed(1)} from ${a.slug}'s ${c}`);
  });
  // What the comment in lab.js says was measured.
  const near = (own, slug) => Math.min(labDist(own, LAB.get(slug).color), labDist(own, LAB.get(slug).color2)).toFixed(1);
  assert.deepStrictEqual([near(lab.color, 'rave'), near(lab.color2, 'tipout')], ['14.7', '15.1']);
  assert.deepStrictEqual([ratio('#ffffff', lab.color).toFixed(2), ratio('#ffffff', lab.color2).toFixed(2)], ['4.99', '14.40']);
  assert.strictEqual(lab.features.length, 4);
  assert.ok(lab.blurb.includes(C.bakeText(C.plan(D.build())).replace(/\.$/, '')), 'the card quotes the example’s own number');
  for (const a of C.ALLERGENS) assert.ok(lab.blurb.includes(a[0] === 'nuts' ? 'nuts' : a[1].toLowerCase()), `the card names ${a[1]}`);
  assert.ok(read('public/icon.svg').includes(lab.color2) && read('public/manifest.webmanifest').includes(lab.color2));
  // Targets.
  assert.match(css, /\.btn \{[^}]*min-height: 48px/); assert.match(css, /\.btn\.small \{[^}]*min-height: 44px/);
  assert.match(css, /\.tabbar button \{[^}]*min-height: 48px/); assert.match(css, /\.input \{[^}]*min-height: 48px/);
  assert.match(css, /\.link-btn \{[^}]*min-height: 44px/); assert.match(css, /\.item \{[^}]*min-height: 56px/);
  assert.match(css, /\.seg button \{[^}]*min-height: 44px/); assert.match(css, /\.gbtn \{[^}]*min-height: 44px/);
  assert.match(css, /\.tick \{[^}]*width: 44px; height: 44px/); assert.match(css, /\.who \{[^}]*min-height: 56px/);
  assert.match(css, /\.opts button \{[^}]*min-height: 48px/);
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
  for (const f of ['public/app.css', 'public/app.js', 'public/index.html', 'public/dozen-core.js', 'public/dozen-store.js', 'public/demo.js', 'public/sw.js', 'public/manifest.webmanifest', 'server.js', 'lib/swaps.js', 'lib/store.js', 'package.json', 'CLAUDE.md']) assert.ok(!/envelope|household|\bbudget|trim to fit|\bteller\b|\bcustoms\b|okafor|partner/i.test(f === 'CLAUDE.md' ? read(f).replace(/Envelope/g, '') : read(f)), `${f} still talks about holiday tips`);
});

test('the page’s promises: no inline script, handler or style attribute anywhere; every script and style is this app’s own; the verify banner is wired; the worker keeps every file the page loads and never the API; nothing asks for location, camera or notifications', () => {
  const html = read('public/index.html');
  assert.ok(!/<script(?![^>]*\bsrc=)/i.test(html), 'an inline script');
  assert.ok(!/\son[a-z]+\s*=/i.test(html) && !/\sstyle\s*=/i.test(html) && !/<style/i.test(html));
  const srcs = [...html.matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]);
  assert.deepStrictEqual(srcs, ['dozen-core.js', 'demo.js', 'dozen-store.js', 'qr.js', 'passkey-client.js', 'verify-banner.js', 'app.js']);
  assert.ok(html.includes('<script src="verify-banner.js" data-mount="api/auth" defer></script>'));
  for (const m of html.matchAll(/(?:href|src)="([^"]+)"/g)) assert.ok(!/^(https?:)?\/\//.test(m[1]) && !m[1].startsWith('/'), `${m[1]} is not relative`);
  const js = read('public/app.js');
  assert.ok(!/style\s*=|\.style\.|setAttribute\('style|\son[a-z]+=|innerHTML\s*=\s*[^;]*<script/i.test(js), 'the page writes a style or a handler');
  assert.ok(!/geolocation|getUserMedia|Notification|navigator\.contacts|eval\(|new Function/.test(js));
  assert.match(js, /navigator\.serviceWorker\.register\('sw\.js', \{ scope: '\.\/' \}\)/);
  assert.match(js, /var BASE = new URL\('\.', document\.baseURI\)\.pathname;/);
  assert.ok(!/fetch\(['"]\//.test(js), 'a URL that is not relative to BASE');
  // The bakers' key goes in a header and comes out of the address bar.
  assert.ok(js.includes("{ 'X-Dozen-Link': link.k }") && js.includes("history.replaceState(null, '', BASE + '#swap');"));
  assert.ok(!/api\/s\/[^'"]*\+[^;]*\.k\b/.test(js), 'the key is never put in a URL');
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
  // Every action the page sends is one the door knows - and it sends them all.
  const core = read('public/dozen-core.js');
  const sent = new Set([...js.matchAll(/\{ t: '([a-z]+)'/g), ...js.matchAll(/b\.t = '([a-z]+)'/g)].map((m) => m[1]));
  const known = [...core.matchAll(/case '([a-z]+)': /g)].map((m) => m[1]).sort();
  assert.deepStrictEqual([...sent].sort(), known);
  assert.deepStrictEqual(known, ['add', 'baked', 'del', 'details', 'edit', 'join', 'lock', 'out', 'phase', 'relink', 'vote']);
  // Every class the page writes for this app exists in the stylesheet.
  const css = read('public/app.css');
  for (const c of ['sum', 'lockline', 'joinbox', 'nudge', 'undecided', 'als', 'recipe', 'avoid', 'ghosted', 'by', 'cat', 'winners', 'tcards', 'tcard', 'printonly', 'note', 'tick', 'mk', 'who', 'amt', 'none', 'row', 'given', 'flag', 'picks', 'gbtn', 'opts', 'ask', 'say', 'cardline', 'fin', 'bow', 'qrbox', 'addbar', 'empty', 'big', 'ribbon', 'steps', 'check']) assert.ok(new RegExp(`\\.${c}[ .{:,\\[]`).test(css), `.${c} has no style`);
  // The tin tick is a real button that says what it will do; your own cookie has none.
  assert.ok(js.includes('class="tick" type="button" data-act="took"') && js.includes("'in your tin - tap to undo' : 'tick when it is in your tin'"));
  // The table cards print alone.
  assert.ok(css.includes('body.p-cards .wrap > .tcards { display: grid !important;') && js.includes("document.body.classList.add('p-cards')") && js.includes("window.addEventListener('afterprint'"));
  assert.strictEqual(typeof QR.svg, 'function');
});

test('the copy and the switches: no model is called and none is claimed; the page says what is in a cookie is the baker’s word, what is kept, that nothing is sent to anyone, and never asks for an address; DOZEN_MEMORY is refused on Cloud Run', () => {
  const server = read('server.js');
  assert.ok(!/anthropic|messages\.create|LAB_AI_GUARD|requireBudget/i.test(server.replace(/\/\/.*$/gm, '')), 'Dozen calls no model');
  const pkg = JSON.parse(read('package.json'));
  assert.deepStrictEqual(Object.keys(pkg.dependencies).sort(), ['@google-cloud/firestore', '@simplewebauthn/server', 'express']);
  assert.match(pkg.scripts.test, /REQUIRE_VERIFIED_FOR_FREE_AI=0/);
  assert.strictEqual(pkg.name, 'dozen');
  const js = read('public/app.js');
  assert.ok(!/\bAI\b|Claude|smart|magic|optimal|perfect|allergen-free|safe for|guaranteed/i.test(js.replace(/\/\*[\s\S]*?\*\//, '')), 'the page claims no AI and promises nothing about allergies');
  for (const line of ['it never asks for an email, a phone number or an address', 'Changing anything needs a signal - changes are not saved up for later.', 'Nothing is sent to anyone - you send the link yourself.', 'and can change only their own row', 'nobody sees the count until it is revealed', 'Nobody sees who you chose.', 'that is not the same as free from', 'Ask the baker what is in it', 'esc(C.CAUTION)']) assert.ok(js.includes(line), `the page does not say: ${line}`);
  assert.ok((js.match(/esc\(C\.CAUTION\)/g) || []).length >= 4, 'the baker’s-word line is on the home page, under the swap, on the table and under More');
  assert.match(C.CAUTION, /the baker’s own word.*not a guarantee/);
  assert.ok(js.includes(' days deletes itself') && C.LIMITS.keepDays === 400);
  assert.ok(!/name="(address|email|phone)"/.test(js.replace(/name="email" type="email"/, '')), 'only the account sheet has an email field');
  const r = spawnSync(process.execPath, ['-e', "require('./lib/store')"], { cwd: ROOT, env: { ...process.env, DOZEN_MEMORY: '1', K_SERVICE: 'challenge' }, encoding: 'utf8' });
  assert.notStrictEqual(r.status, 0); assert.match(r.stderr, /refused on Cloud Run/);
  const md = read('CLAUDE.md');
  for (const word of ['everyday', 'No model', 'dozen_k', 'swaps/<id>', 'X-Dozen-Link', 'Not built', 'each × (bakers − 1) + the plate', 'not a guarantee', 'Baste', 'Yoink', 'drop #83']) assert.ok(md.includes(word), `CLAUDE.md does not mention ${word}`);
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
const NEW = (over) => ({ name: 'Priya', title: 'Maple Street swap', day: '2026-12-13', each: 6, bake: { cookie: 'Cardamom snowballs' }, ...(over || {}) });
async function start(over, host) {
  host = host || client();
  const r = await host('POST', '/api/swaps', NEW(over));
  assert.strictEqual(r.status, 200, r.text);
  return { host, id: r.data.id, g: r.data.g };
}
const actOn = (sw, action) => sw.host('POST', `/api/l/${sw.id}/act`, { action });
const viewOf = async (sw) => (await sw.host('GET', `/api/l/${sw.id}`)).data.g;
const GONE = 'This swap isn’t here any more. It may have been deleted, or the link was replaced.';
/** A phone that opened the bakers' link. */
function guest(sw, g) {
  const c = client(), h = { 'X-Dozen-Link': (g || sw.g).share };
  return { c, get: (q) => c('GET', `/api/s/${sw.id}${q || ''}`, undefined, h), act: (action) => c('POST', `/api/s/${sw.id}/act`, { action }, h) };
}
async function joined(sw, name, cookie, g) {
  const p = guest(sw, g);
  const r = await p.act({ t: 'join', name, cookie });
  assert.strictEqual(r.status, 200, r.text);
  p.me = r.data.g.me;
  return p;
}

test('signed out: the page, its headers and the health check answer; nothing needs an account; an unknown API path is a 404 in JSON', async () => {
  const c = client();
  const page = await c('GET', '/');
  assert.strictEqual(page.status, 200); assert.ok(page.text.includes('<title>Dozen'));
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
  const form = await c('POST', '/api/swaps', 'name=Priya&each=6', { 'Content-Type': 'application/x-www-form-urlencoded' });
  assert.strictEqual(form.status, 415);
  const sw = await start();
  assert.strictEqual((await sw.host('POST', `/api/l/${sw.id}/act`, { action: { t: 'relink' } }, { 'Sec-Fetch-Site': 'cross-site' })).status, 403);
  const p = guest(sw);
  assert.strictEqual((await p.c('POST', `/api/s/${sw.id}/act`, { action: { t: 'join', name: 'Eve' } }, { 'X-Dozen-Link': sw.g.share, Origin: 'https://evil.example' })).status, 403);
  assert.strictEqual((await sw.host('DELETE', `/api/l/${sw.id}`, undefined, { Origin: 'https://evil.example' })).status, 403);
  assert.deepStrictEqual(Object.keys(c.cookies), []);
  assert.deepStrictEqual(Object.keys((await viewOf(sw)).bakers).length, 1);
  const ok = await c('POST', '/api/swaps', NEW(), { 'Sec-Fetch-Site': 'same-origin', Origin: base.replace(/\/dozen$/, '') });
  assert.strictEqual(ok.status, 200);
});

test('starting a swap: no account, a first name; the host is its first baker; the key is an HttpOnly cookie on this app’s path, given only once everything was accepted; a posted host, link, lock, vote or version is ignored', async () => {
  const c = client();
  for (const [body, re] of [[{ each: 6 }, /first name/], [NEW({ each: 40 }), /from 1 to 12/], [NEW({ title: `x${AT}y.co` }), /No email/], [NEW({ day: '2026-02-31' }), /real date/], [NEW({ bake: { cookie: 'see www.example.com' } }), /No links/], [NEW({ bake: { al: ['nuts'] } }), /Name the cookie first/]]) {
    const r = await c('POST', '/api/swaps', body);
    assert.strictEqual(r.status, 400, r.text); assert.match(r.data.error, re);
    assert.deepStrictEqual(r.set, [], 'a refusal sets no cookie');
  }
  const sw = await start({ host: { name: 'Eve', keyHash: 'x', owner: 'y' }, share: 'k'.repeat(22), v: 99, id: 'A'.repeat(16), createdAt: 'x', lock: { n: 9 }, phase: 'done', votes: { b0000000a: { taste: 'b0000000b' } }, bakers: { b0000000a: { name: 'Planted', h: 1 } } }, c);
  assert.match(sw.host.cookies.dozen_k, /^[A-Za-z0-9_-]{22}$/);
  const r2 = await client()('POST', '/api/swaps', NEW());
  assert.match(r2.set[0], /^dozen_k=[A-Za-z0-9_-]{22}; Path=\/dozen\/; Max-Age=34560000; SameSite=Lax; HttpOnly$/);
  const g = sw.g;
  assert.deepStrictEqual([g.role, g.title, g.day, g.note, g.each, g.extra, g.dupes, g.phase, g.lock, g.host, g.t, g.votes, g.voters], ['host', 'Maple Street swap', '2026-12-13', '', 6, 6, 0, 'plan', undefined, { name: 'Priya' }, '1', {}, 0]);
  assert.ok(C.isSwapId(sw.id) && sw.id !== 'A'.repeat(16) && C.isKey(g.share) && g.share !== 'k'.repeat(22));
  assert.deepStrictEqual(Object.values(g.bakers), [{ name: 'Priya', o: 1, cookie: 'Cardamom snowballs', h: 1 }]);
  assert.strictEqual(g.me, Object.keys(g.bakers)[0]);
  assert.deepStrictEqual(await viewOf(sw), g);
  const same = await sw.host('GET', `/api/l/${sw.id}?since=${g.t}`);
  assert.deepStrictEqual(same.data, { same: true, t: g.t });
  assert.strictEqual(same.headers.get('cache-control'), 'no-store'); assert.strictEqual(same.headers.get('x-robots-tag'), 'noindex, nofollow');
  // A second swap from the same browser reuses its key - and no cookie is set again.
  const again = await sw.host('POST', '/api/swaps', NEW({ title: undefined, bake: undefined }));
  assert.deepStrictEqual([again.status, again.set, again.data.g.title, Object.values(again.data.g.bakers)], [200, [], 'Priya’s cookie swap', [{ name: 'Priya', o: 1, h: 1 }]]);
});

test('a whole swap over HTTP: three bakers join from the link and claim cookies, a double is refused by name, the number moves and is locked, a latecomer is turned away, everyone votes, and the winners appear only when the host reveals them', async () => {
  const sw = await start();
  const looker = guest(sw);
  let r = await looker.get();
  assert.deepStrictEqual([r.status, r.data.g.role, r.data.g.me, r.data.g.share, Object.keys(looker.c.cookies)], [200, 'guest', '', undefined, []], 'reading sets no cookie');
  const sam = await joined(sw, 'Sam', 'Snickerdoodles');
  assert.match(sam.c.cookies.dozen_k, /^[A-Za-z0-9_-]{22}$/);
  const lena = await joined(sw, 'Lena', 'Gingerbread stars');
  // Marcus wants the snickerdoodles too.
  const marcus = guest(sw);
  r = await marcus.act({ t: 'join', name: 'Marcus', cookie: 'snickerdoodle' });
  assert.deepStrictEqual([r.status, r.data.error, r.data.code, r.set], [409, 'Sam is already baking snickerdoodle - a swap wants one of each. Pick another?', 'dupe', []]);
  r = await marcus.act({ t: 'join', name: 'Marcus' });
  assert.strictEqual(r.status, 200); marcus.me = r.data.g.me;
  r = await marcus.act({ t: 'edit', bid: marcus.me, name: 'Marcus', cookie: 'Peanut butter blossoms', al: ['peanuts', 'gluten'], recipe: 'Makes 36.\nBake at 375 for 10 minutes.' });
  assert.strictEqual(r.status, 200, r.text);
  let p = C.plan(r.data.g);
  assert.deepStrictEqual([p.n, p.bake, p.kinds.length, p.nRecipes], [4, 24, 4, 1]);
  // Joining twice from one phone is refused; the row is still theirs after a re-read.
  assert.strictEqual((await sam.act({ t: 'join', name: 'Sam two' })).status, 409);
  assert.strictEqual((await sam.get()).data.g.me, sam.me);
  // The host sees the same, adds Grandpa Theo, and locks at five.
  r = await actOn(sw, { t: 'add', name: 'Grandpa Theo', cookie: 'Chocolate crinkles', al: ['egg'] });
  assert.strictEqual(C.plan(r.data.g).bake, 30);
  r = await actOn(sw, { t: 'lock', on: 1 });
  assert.deepStrictEqual(r.data.g.lock, { n: 5 });
  const late = guest(sw);
  r = await late.act({ t: 'join', name: 'Bea', cookie: 'Lemon thumbprints' });
  assert.deepStrictEqual([r.status, r.data.code, r.set], [409, 'locked', []]);
  // Lena drops out after the lock: the batch stands, the shares are worked out again.
  r = await lena.act({ t: 'out', bid: lena.me, on: 1 });
  p = C.plan(r.data.g);
  assert.deepStrictEqual([p.n, p.bake, p.take, p.plate], [4, 30, 8, 6]);
  r = await lena.act({ t: 'out', bid: lena.me });
  assert.deepStrictEqual([C.plan(r.data.g).take, C.plan(r.data.g).plate], [6, 6]);
  // The vote.
  assert.strictEqual((await sam.act({ t: 'vote', cat: 'taste', bid: lena.me })).status, 409);
  assert.strictEqual((await actOn(sw, { t: 'phase', to: 'vote' })).status, 200);
  const host = (await viewOf(sw)).me;
  for (const [who, cat, to] of [[sam, 'taste', lena.me], [marcus, 'taste', lena.me], [lena, 'taste', sam.me], [sam, 'looks', host], [lena, 'bold', marcus.me]]) assert.strictEqual((await who.act({ t: 'vote', cat, bid: to })).status, 200);
  assert.strictEqual((await actOn(sw, { t: 'vote', cat: 'taste', bid: lena.me })).status, 200, 'the host votes from their own row');
  assert.strictEqual((await looker.act({ t: 'vote', cat: 'taste', bid: lena.me })).status, 403, 'someone who never joined has no vote');
  assert.strictEqual((await sam.act({ t: 'vote', cat: 'taste', bid: sam.me })).status, 400);
  r = await sam.get();
  assert.deepStrictEqual([r.data.g.votes, r.data.g.voters, r.data.g.winners], [{ [sam.me]: { taste: lena.me, looks: host } }, 4, undefined]);
  assert.ok(!r.text.includes(marcus.me + '":{"taste'), 'nobody else’s pick is in what Sam is sent');
  assert.strictEqual((await sam.act({ t: 'phase', to: 'done' })).status, 403);
  r = await actOn(sw, { t: 'phase', to: 'done' });
  assert.deepStrictEqual(r.data.g.winners.taste.map((w) => [w.name, w.cookie, w.n]), [['Lena', 'Gingerbread stars', 3]]);
  r = await looker.get();
  assert.deepStrictEqual([r.data.g.winners.looks.map((w) => w.name), r.data.g.winners.bold.map((w) => w.name), r.data.g.votes], [['Priya'], ['Marcus'], {}]);
  // Everyone reads every recipe, afterwards.
  assert.ok(C.recipesText((await lena.get()).data.g).includes('Peanut butter blossoms - Marcus\nContains peanuts and gluten.\nMakes 36.\nBake at 375 for 10 minutes.'));
  const since = await sam.get(`?since=${(await sam.get()).data.g.t}`);
  assert.deepStrictEqual(Object.keys(since.data), ['same', 't']);
});

test('the bakers’ link opens the swap and one row - never someone else’s row, the details, the lock, the voting, the link or deleting it; no key, a wrong key and the host’s cookie alone get the same 404; a replaced link stops at once', async () => {
  const sw = await start();
  const sam = await joined(sw, 'Sam', 'Snickerdoodles'), lena = await joined(sw, 'Lena', 'Gingerbread stars');
  const hostBid = sw.g.me;
  for (const a of [{ t: 'edit', bid: lena.me, name: 'Lena', cookie: 'Burnt toast' }, { t: 'edit', bid: hostBid, name: 'Sam was here' }, { t: 'out', bid: lena.me, on: 1 }, { t: 'baked', bid: lena.me, on: 1 }, { t: 'details', title: 'Sam’s swap now' }, { t: 'relink' }, { t: 'lock', on: 1 }, { t: 'phase', to: 'vote' }, { t: 'add', name: 'Friend' }, { t: 'del', bid: lena.me }]) {
    const r = await sam.act(a);
    assert.strictEqual(r.status, 403, `${a.t} -> ${r.status} ${r.text}`);
  }
  assert.strictEqual((await viewOf(sw)).t, '3', 'nothing refused was written');
  assert.strictEqual((await sam.c('DELETE', `/api/s/${sw.id}`, undefined, { 'X-Dozen-Link': sw.g.share })).status, 404, 'there is no such route');
  assert.strictEqual((await sam.c('GET', `/api/l/${sw.id}`)).status, 404, 'a baker’s cookie does not make them the host');
  for (const h of [{}, { 'X-Dozen-Link': 'k'.repeat(22) }, { 'X-Dozen-Link': 'short' }, { 'X-Dozen-Link': sw.g.share.toUpperCase() === sw.g.share ? sw.g.share.toLowerCase() : sw.g.share.toUpperCase() }]) {
    for (const c of [client(), sw.host, sam.c]) {
      const r = await c('GET', `/api/s/${sw.id}`, undefined, h);
      assert.deepStrictEqual([r.status, r.data], [404, { error: GONE, code: 'gone' }]);
      const w = await c('POST', `/api/s/${sw.id}/act`, { action: { t: 'join', name: 'Eve' } }, h);
      assert.deepStrictEqual([w.status, w.data], [404, { error: GONE, code: 'gone' }]);
    }
  }
  // The key in the address is not read.
  assert.strictEqual((await client()('GET', `/api/s/${sw.id}?k=${sw.g.share}`)).status, 404);
  // Replaced: the old link is dead for everyone, the new one finds Sam's row again.
  const r = await actOn(sw, { t: 'relink' });
  assert.ok(C.isKey(r.data.g.share) && r.data.g.share !== sw.g.share);
  assert.strictEqual((await sam.get()).status, 404);
  const back = await sam.c('GET', `/api/s/${sw.id}`, undefined, { 'X-Dozen-Link': r.data.g.share });
  assert.deepStrictEqual([back.status, back.data.g.me], [200, sam.me]);
});

test('many taps at once: ten bakers claiming the same cookie at the same moment - one has it; twenty joining at once are twenty bakers, each in their own place; twenty votes at once are one vote each', async () => {
  const sw = await start();
  const ten = await Promise.all(Array.from({ length: 10 }, (_, i) => guest(sw).act({ t: 'join', name: `Baker ${'abcdefghij'[i]}`, cookie: 'Linzer hearts' })));
  assert.deepStrictEqual([ten.filter((r) => r.status === 200).length, ten.filter((r) => r.status === 409 && r.data.code === 'dupe').length], [1, 9]);
  const two = await start({ each: 3 });
  const phones = Array.from({ length: 20 }, () => guest(two));
  const all = await Promise.all(phones.map((p, i) => p.act({ t: 'join', name: `Baker ${'abcdefghijklmnopqrst'[i]}`, cookie: `Cookie ${'abcdefghijklmnopqrst'[i]}${'abcdefghijklmnopqrst'[i]}` })));
  assert.ok(all.every((r) => r.status === 200), all.map((r) => r.status).join(' '));
  const g = await viewOf(two);
  assert.deepStrictEqual([Object.keys(g.bakers).length, new Set(Object.values(g.bakers).map((b) => b.o)).size, C.plan(g).bake], [21, 21, 3 * 20 + 6]);
  assert.strictEqual(new Set(all.map((r) => r.data.g.me)).size, 20, 'each phone is its own baker');
  await actOn(two, { t: 'phase', to: 'vote' });
  const votes = await Promise.all(phones.map((p) => p.act({ t: 'vote', cat: 'taste', bid: g.me })));
  assert.ok(votes.every((r) => r.status === 200));
  const done = await actOn(two, { t: 'phase', to: 'done' });
  assert.deepStrictEqual(done.data.g.winners.taste.map((w) => [w.name, w.n]), [['Priya', 20]]);
});

test('only the host runs it: a stranger - with no cookie, another swap’s cookie or a made-up one - gets the same 404 for reading, changing and deleting', async () => {
  const sw = await start(), other = await start();
  const made = client(); made.cookies.dozen_k = 'k'.repeat(22);
  for (const c of [client(), other.host, made]) {
    for (const [m, u, body] of [['GET', `/api/l/${sw.id}`], ['POST', `/api/l/${sw.id}/act`, { action: { t: 'relink' } }], ['DELETE', `/api/l/${sw.id}`]]) {
      const r = await c(m, u, body);
      assert.deepStrictEqual([r.status, r.data], [404, { error: GONE, code: 'gone' }], `${m} ${u}`);
    }
  }
  assert.strictEqual((await viewOf(sw)).t, '1');
});

test('the same 404, word for word, for an id that never was, a malformed one, one that is not yours and one that expired - and the read that finds an expired one deletes it; the host deletes one at once and the link dies with it', async () => {
  const sw = await start(), c = client();
  for (const id of ['AAAAbbbbCCCCdddd', 'short', '__proto__', 'a'.repeat(200), sw.id]) {
    const r = await c('GET', `/api/l/${encodeURIComponent(id)}`);
    assert.deepStrictEqual([r.status, r.data], [404, { error: GONE, code: 'gone' }], id);
  }
  const old = await start();
  const p = guest(old);
  const doc = await store.get('swaps', old.id);
  const { id: _id, ...body } = doc;
  await store.set('swaps', old.id, { ...body, updatedAt: new Date(Date.now() - 401 * DAY).toISOString() });
  const gone = await p.get();
  assert.deepStrictEqual([gone.status, gone.data.error], [404, GONE]);
  assert.strictEqual(await store.get('swaps', old.id), null, 'the read that found it deleted it');
  assert.strictEqual((await old.host('GET', `/api/l/${old.id}`)).status, 404);
  const fresh = await start();
  const d2 = await store.get('swaps', fresh.id);
  const { id: _i2, ...b2 } = d2;
  await store.set('swaps', fresh.id, { ...b2, updatedAt: new Date(Date.now() - 399 * DAY).toISOString() });
  assert.strictEqual((await fresh.host('GET', `/api/l/${fresh.id}`)).status, 200, 'a year on the recipes are still there');
  const p2 = guest(sw);
  assert.deepStrictEqual((await sw.host('DELETE', `/api/l/${sw.id}`)).data, { ok: true });
  assert.deepStrictEqual([(await sw.host('GET', `/api/l/${sw.id}`)).status, (await p2.get()).status], [404, 404]);
});

test('the limiters: thirty distinct wrong ids or links and an address waits, even with the right one (the same dead id over and over is not guessing); ten new swaps an address an hour', async () => {
  const sw = await start();
  const ip = '198.51.100.7', c = client(ip);
  for (let i = 0; i < 40; i++) assert.strictEqual((await c('GET', '/api/l/AAAAbbbbCCCCdddd')).status, 404, 'the same dead id is not guessing');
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
  assert.deepStrictEqual([LIMITS.writesPerSwap, LIMITS.writesPerIp, LIMITS.kept], [600, 900, 30]);
});

test('hostile input: a huge body is a 413, broken JSON a 400, markup never comes back, and names that look like object keys are just names', async () => {
  const sw = await start();
  const me = sw.g.me;
  const big = await actOn(sw, { t: 'edit', bid: me, name: 'Priya', cookie: 'x', recipe: 'x'.repeat(40000) });
  assert.deepStrictEqual([big.status, big.data.error], [413, 'That is too much to send at once.']);
  const broken = await sw.host('POST', `/api/l/${sw.id}/act`, '{"action": ');
  assert.deepStrictEqual([broken.status, broken.data.error], [400, 'That request could not be read.']);
  for (const action of [null, 'lock', 7, [], { t: '__proto__' }, { t: 'constructor' }, { t: 'out', bid: '__proto__', on: 1 }, { t: 'edit', bid: 'constructor', name: 'x' }, { t: 'del', bid: 'hasOwnProperty' }, { t: 'vote', cat: '__proto__', bid: me }, { t: 'edit', bid: me, name: 'Priya', cookie: 'Snowballs', recipe: { length: 5 } , al: 'nuts' , note: [] }, { t: 'edit', bid: me, name: { toString: 1 } }, { t: 'details', title: 'x', each: {} }, { t: 'details', title: 'x', each: '1e1' }, { t: 'phase', to: '__proto__' }, { t: 'add', name: '<img src=x onerror=alert(1)>' }, { t: 'edit', bid: me, name: 'Priya', cookie: '<script>alert(1)</script>' }, { t: 'edit', bid: me, name: 'Priya', cookie: 'Snowballs', recipe: 'Stir <b>well</b>' }]) {
    const r = await actOn(sw, action);
    assert.ok([400, 404, 409].includes(r.status), `${JSON.stringify(action)} -> ${r.status}`);
  }
  // The one above with a recipe that is not text is simply a cookie with no recipe - nothing else was written.
  let g = await viewOf(sw);
  assert.ok(!JSON.stringify(g).includes('<'));
  let r = await actOn(sw, { t: 'add', name: 'constructor', cookie: 'hasOwnProperty' });
  assert.strictEqual(r.status, 200, r.text);
  r = await actOn(sw, { t: 'add', name: `Zo${RLO}e${ZW}`, cookie: '__proto__' });
  assert.strictEqual(r.status, 200, r.text);
  assert.deepStrictEqual(Object.values(r.data.g.bakers).map((b) => [b.name, b.cookie]).slice(1), [['constructor', 'hasOwnProperty'], ['Zoe', '__proto__']]);
  assert.deepStrictEqual({}.polluted, undefined);
  assert.strictEqual(C.plan(r.data.g).n, 3);
});

test('signed in (free): the host keeps a swap on their account and opens it as the host - and as their own baker row - on another phone; nothing is filed under the account id or the email', async () => {
  const sw = await start();
  await register('priya', sw.host);
  assert.deepStrictEqual((await sw.host('GET', '/api/me')).data, { signedIn: true, email: mail('priya'), keep: true });
  assert.deepStrictEqual((await sw.host('POST', `/api/l/${sw.id}/keep`, {})).data, { ok: true });
  const phone2 = client();
  assert.strictEqual((await phone2('POST', '/api/auth/login', { email: mail('priya'), password: 'a long enough password' })).status, 200);
  assert.deepStrictEqual((await phone2('GET', '/api/mine')).data.list.map((x) => [x.id, x.title]), [[sw.id, 'Maple Street swap']]);
  const g = (await phone2('GET', `/api/l/${sw.id}`)).data.g;
  assert.deepStrictEqual([g.role, g.me, g.t], ['host', sw.g.me, sw.g.t], 'keeping it changed nothing anyone is shown');
  const r = await phone2('POST', `/api/l/${sw.id}/act`, { action: { t: 'baked', bid: g.me, on: 1 } });
  assert.deepStrictEqual([r.status, r.data.g.bakers[g.me].baked], [200, 1]);
  const eve = await register('eve');
  assert.strictEqual((await eve('GET', `/api/l/${sw.id}`)).status, 404);
  assert.strictEqual((await eve('POST', `/api/l/${sw.id}/keep`, {})).status, 404);
  assert.deepStrictEqual((await eve('GET', '/api/mine')).data.list, []);
  const dump = store._dump();
  assert.ok(!dump.includes(mail('priya')) && !dump.includes('priya%40') && !dump.includes(Buffer.from(mail('priya')).toString('base64url')), 'the email (or the id made from it) is in the app’s own store');
  assert.deepStrictEqual((await phone2('DELETE', `/api/mine/${sw.id}`)).data, { ok: true });
  assert.deepStrictEqual((await phone2('GET', '/api/mine')).data.list, []);
  assert.strictEqual((await phone2('DELETE', '/api/mine/nope')).status, 400);
  await sw.host('POST', `/api/l/${sw.id}/keep`, {});
  await sw.host('DELETE', `/api/l/${sw.id}`);
  assert.deepStrictEqual((await sw.host('GET', '/api/mine')).data.list, []);
});

test('what the store holds: swaps and the accounts’ lists of them - and in them no browser key, no account id, no email address; the accounts live in the shared identity store', async () => {
  const sw = await start();
  await register('host2', sw.host);
  await sw.host('POST', `/api/l/${sw.id}/keep`, {});
  const sam = await joined(sw, 'Sam', 'Snickerdoodles');
  await sam.act({ t: 'edit', bid: sam.me, name: 'Sam', cookie: 'Snickerdoodles', al: ['gluten'], note: 'Chewy', recipe: 'Mix.' });
  await sam.act({ t: 'baked', bid: sam.me, on: 1 });
  await actOn(sw, { t: 'add', name: 'Theo', cookie: 'Crinkles' });
  await actOn(sw, { t: 'lock', on: 1 });
  await actOn(sw, { t: 'phase', to: 'vote' });
  await sam.act({ t: 'vote', cat: 'taste', bid: sw.g.me });
  const all = JSON.parse(store._dump());
  assert.deepStrictEqual(all.map((c) => c[0]).sort(), ['mine', 'swaps']);
  const dump = store._dump();
  assert.ok(!dump.includes(sw.host.cookies.dozen_k) && !dump.includes(sam.c.cookies.dozen_k), 'a browser key is stored');
  assert.ok(!dump.includes(AT) && !dump.includes('example.com'));
  const doc = await store.get('swaps', sw.id);
  assert.deepStrictEqual(Object.keys(doc).sort(), ['bakers', 'createdAt', 'day', 'dupes', 'each', 'extra', 'host', 'id', 'lock', 'note', 'phase', 'share', 'title', 'updatedAt', 'v', 'votes']);
  assert.deepStrictEqual(Object.keys(doc.host).sort(), ['keyHash', 'name', 'owner']);
  assert.strictEqual(doc.host.keyHash, G.tagOf(sw.host.cookies.dozen_k, sw.id));
  assert.strictEqual(doc.bakers[sam.me].kh, G.tagOf(sam.c.cookies.dozen_k, sw.id));
  assert.notStrictEqual(G.tagOf(sw.host.cookies.dozen_k, 'AAAAbbbbCCCCdddd'), doc.host.keyHash, 'a different hash in every swap');
  for (const b of Object.values(doc.bakers)) assert.ok(Object.keys(b).every((k) => ['name', 'o', 'kh', 'h', 'm', 'cookie', 'al', 'note', 'recipe', 'out', 'baked'].includes(k)), Object.keys(b).join(' '));
  assert.deepStrictEqual([Object.keys(doc.lock).sort(), doc.votes], [['at', 'n'], { [sam.me]: { taste: sw.g.me } }]);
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
