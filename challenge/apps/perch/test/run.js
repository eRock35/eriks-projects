// The rules first (text, days and the link, the ideas, dealing them to
// nights, the door, where things stand, what each side is shown, the
// example, the storage module), then the look, the page's promises and the
// copy, then end to end against the memory store:
//   PERCH_MEMORY=1 node test/run.js   (or `npm test`)
//
// The HTTP half drives the real Express app mounted under /perch, the way
// the lab mounts it, so the key cookie's path, the parser and the limiters
// run as deployed. The server's clock is stood in December (`clock.now`),
// so the suite passes in any month. Every name here is made up; phone
// numbers are built from pieces so no file carries one.

const assert = require('assert');
const fs = require('fs');
const http = require('http');
const path = require('path');
const { spawnSync } = require('child_process');
const express = require('express');

if (process.env.PERCH_MEMORY !== '1') {
  console.error('run with PERCH_MEMORY=1');
  process.exit(1);
}

const { app, store, identityStore, clock, LIMITS } = require('../server');
const C = require('../public/perch-core');
const D = require('../public/demo');
const S = require('../public/perch-store');
const G = require('../lib/houses');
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

/* A house built by hand for the rules: Tuesday December 8 to Christmas Eve
 * 2026, seventeen nights. */
const NOW = Date.parse('2026-12-08T21:00:00Z');
const T0 = '2026-12-08', END = '2026-12-24';
let seq = 0;
function ctx(over) { seq++; return { now: NOW + seq, role: 'host', who: 'Ada', seed: 1000 + seq, keys: [`k${String(seq).padStart(21, '0')}`], ...(over || {}) }; }
const ALL = C.PROPS.map((p) => p[0]);
const blank = (over) => ({ id: 'AAAAbbbbCCCCdddd', title: 'Pip’s December', elf: 'Pip', pace: 'mix', year: 2026, start: T0, end: END, have: C.COMMON.slice(), v: 1, share: 'S'.repeat(22), host: { name: 'Ada', keyHash: 'h' }, nights: {}, updatedAt: new Date(NOW).toISOString(), ...(over || {}) });
const act = (doc, a, over) => C.patch(doc, C.act(doc, a, ctx(over)));
const planned = (over, c) => act(blank(over), { t: 'plan', from: (over && over.start) || T0 }, c);
const ideas = (doc) => C.state(doc, '').nights.map((n) => n.idea);
const night = (doc, day) => C.state(doc, T0).nights.find((n) => n.day === day);

test('text: cleaned to one line and a length; an email address, a link, a phone number and markup are refused with a reason, never quietly changed; a name is letters', () => {
  assert.strictEqual(C.line(`  a\n\tb ${ZW}${RLO}c  `, 20), 'a b c');
  assert.strictEqual(C.line('<b>bold</b> <script>x', 30), 'bold x');
  assert.strictEqual(C.cleanName(' ada-99 '), 'ada');
  assert.strictEqual(C.cleanName('1234'), '');
  assert.strictEqual(C.cleanElf('  Pip   the Second '), 'Pip the Second');
  assert.strictEqual(C.cleanElf(''), '');
  assert.strictEqual(Array.from(C.cleanElf('x'.repeat(80))).length, C.LIMITS.elf);
  for (const bad of [`pip${AT}example.com`, `pip${FW_AT}example.com`, 'see https://evil.example', 'www.evil.example', `call ${PHONE}`, 'a <b> c']) {
    assert.ok(C.refuse(bad), bad);
    throwsWith(() => C.field(bad, 50, 'X'), 400, /^X: No /);
    throwsWith(() => C.cleanElf(bad), 400, /^The elf’s name: No /);
    throwsWith(() => C.cleanHouse({ title: bad }), 400);
    throwsWith(() => C.act(planned(), { t: 'own', day: T0, text: bad }, ctx()), 400, /^Your idea: No /);
    assert.strictEqual(C.cleanName(bad), '');
  }
  assert.strictEqual(C.esc('<a href="x">&\'</a>'), '&lt;a href=&quot;x&quot;&gt;&amp;&#39;&lt;/a&gt;');
  assert.deepStrictEqual([C.listOf([]), C.listOf(['a']), C.listOf(['a', 'b']), C.listOf(['a', 'b', 'c']), C.listOf(['a', 'b', 'c', 'd'], 3)], ['', 'a', 'a and b', 'a, b and c', 'a, b and 2 more']);
  assert.deepStrictEqual([C.plural(1, 'night'), C.plural(2, 'night')], ['1 night', '2 nights']);
  // The elf's name goes into an idea's words; a nameless elf is "the elf".
  assert.strictEqual(C.fill('Sit {elf} down. {elf} naps.', 'Pip'), 'Sit Pip down. Pip naps.');
  assert.strictEqual(C.fill('Sit {elf} down. {elf} naps.', ''), 'Sit the elf down. The elf naps.');
  assert.strictEqual(C.fill('{elf} did move.', ''), 'The elf did move.');
});

test('days and the household’s link: a day is a real calendar day; a night has a key that is safe inside a document; the link’s key rides after the #, and only a whole, well-formed link is read', () => {
  assert.deepStrictEqual(['2026-12-08', '2026-02-29', '2026-13-01', '2026-12-8', '', null, '1999-12-08'].map(C.cleanDay), ['2026-12-08', '', '', '', '', '', '']);
  assert.deepStrictEqual([C.addDays('2026-12-31', 1), C.addDays('2026-12-01', -1), C.daysBetween('2026-12-08', '2026-12-24')], ['2027-01-01', '2026-11-30', 16]);
  assert.deepStrictEqual([C.dayWords('2026-12-08'), C.dayWords('2026-12-24', true), C.dayWords('nope')], ['Tue, Dec 8', 'Thursday, Dec 24', '']);
  // Friday and Saturday nights: nobody is at school the next morning.
  assert.deepStrictEqual(['2026-12-10', '2026-12-11', '2026-12-12', '2026-12-13'].map(C.isWeekend), [false, true, true, false]);
  assert.strictEqual(C.nightKey('2026-12-08'), 'd20261208');
  assert.ok(C.isNightKey('d20261208') && C.dayOfKey('d20261208') === '2026-12-08');
  for (const bad of ['d2026128', 'd20261340', 'x20261208', '__proto__', 'constructor', '', null, 7]) assert.ok(!C.isNightKey(bad), String(bad));
  assert.ok(C.isHouseId('A'.repeat(16)) && C.isKey('k'.repeat(22)) && !C.isHouseId('A'.repeat(15)) && !C.isKey('k'.repeat(23)));
  assert.match(C.newKey((n) => n - 1), /^-{22}$/);
  const link = C.joinLink('https://x.example/perch/', 'A'.repeat(16), 'k'.repeat(22));
  assert.strictEqual(link, `https://x.example/perch/#join=${'A'.repeat(16)}.${'k'.repeat(22)}`);
  assert.deepStrictEqual(C.parseJoin(new URL(link).hash), { id: 'A'.repeat(16), k: 'k'.repeat(22) });
  for (const bad of ['', '#join=', `#join=${'A'.repeat(16)}`, `#join=${'A'.repeat(16)}.${'k'.repeat(21)}`, `#join=${'A'.repeat(16)}.${'k'.repeat(22)}&x=1`, '#try']) assert.strictEqual(C.parseJoin(bad), null, bad);
});

test('the season and the clock: mid-November to Christmas Eve; before 5am it is still last night, until noon it is the morning after, then tonight', () => {
  assert.deepStrictEqual(['2026-11-14', '2026-11-15', '2026-12-01', '2026-12-24', '2026-12-25', '2026-07-04', 'nope'].map((d) => C.seasonOf(d).ok), [false, true, true, true, false, false, false]);
  assert.deepStrictEqual(C.seasonOf('2026-11-20'), { ok: true, year: 2026, end: '2026-12-24' });
  assert.deepStrictEqual(C.whenOf('2026-12-09', 1), { night: '2026-12-08', morning: false });
  assert.deepStrictEqual(C.whenOf('2026-12-09', 4), { night: '2026-12-08', morning: false });
  assert.deepStrictEqual(C.whenOf('2026-12-09', 5), { night: '2026-12-09', morning: true });
  assert.deepStrictEqual(C.whenOf('2026-12-09', 11), { night: '2026-12-09', morning: true });
  assert.deepStrictEqual(C.whenOf('2026-12-09', 12), { night: '2026-12-09', morning: false });
  assert.deepStrictEqual(C.whenOf('2026-12-09', 23), { night: '2026-12-09', morning: false });
  assert.deepStrictEqual(C.whenOf('2026-12-01', 2), { night: '2026-11-30', morning: false });
  assert.deepStrictEqual(C.whenOf('rubbish', 9), { night: '', morning: false });
});

test('the ideas: every one written by hand - a key, a name, how to set it up, an effort and a room; what it needs is something a house can tick; enough need nothing that a bare house still fills three weeks; the goodbyes are for the last night', () => {
  const keys = new Set(), titles = new Set();
  for (const i of C.IDEAS) {
    assert.match(i.k, /^[a-z]{2,12}$/); assert.ok(!keys.has(i.k), i.k); keys.add(i.k);
    assert.ok(!titles.has(i.t), i.t); titles.add(i.t);
    assert.ok(i.t.length >= 6 && i.t.length <= 32, i.t);
    assert.ok(i.how.length >= 40 && i.how.length <= 170, `${i.k}: ${i.how.length}`);
    assert.ok(i.how.includes('{elf}'), `${i.k} does not say where the elf goes`);
    assert.ok([1, 2, 3].includes(i.e) && 'klbhda'.includes(i.r) && i.r.length === 1, i.k);
    assert.ok(Array.isArray(i.n) && i.n.every((k) => C.propOf(k)) && new Set(i.n).size === i.n.length, i.k);
    for (const text of [i.t, i.how, i.note || '']) { assert.strictEqual(C.refuse(text), '', i.k); assert.strictEqual(C.line(C.fill(text, 'Pip'), 400), C.fill(text, 'Pip'), i.k); }
    // Nothing unkind, nothing unsafe, and no brand's name.
    assert.ok(!/naughty|bad (boy|girl)|won’t come|no presents|oven on|candle|flame|knife|scissors|shelf™|elf on the shelf/i.test(`${i.t} ${i.how} ${i.note || ''}`), i.k);
    assert.strictEqual(C.ideaOf(i.k), i);
  }
  assert.strictEqual(C.IDEAS.length, 63);
  const moves = C.IDEAS.filter((i) => !i.bye), byes = C.IDEAS.filter((i) => i.bye);
  assert.deepStrictEqual([moves.length, byes.length], [60, 3]);
  assert.ok(moves.filter((i) => !i.n.length).length >= 24, 'a house with nothing ticked still has 24 different nights');
  assert.ok(byes.filter((i) => !i.n.length).length >= 2 && byes.every((i) => /next year|next December/.test(i.note)));
  assert.deepStrictEqual([1, 2, 3].map((e) => moves.filter((i) => i.e === e).length), [37, 16, 7]);
  // Every prop is needed by something, and every common one is a prop.
  for (const p of C.PROPS) assert.ok(C.IDEAS.some((i) => i.n.includes(p[0])), `${p[1]} unlocks nothing`);
  assert.ok(C.COMMON.every((k) => C.propOf(k)) && C.PROPS.length === 23);
  for (const k of ['__proto__', 'constructor', 'toString', '', null, 7]) assert.strictEqual(C.ideaOf(k), null);
  assert.deepStrictEqual(C.EFFORTS.map((e) => C.effortLabel(e[0])), ['30 seconds', '5 minutes', 'Go big']);
  assert.ok(C.EXCUSES.length === 12 && C.EXCUSES.every((x) => !C.refuse(x) && !/naughty|your fault|because you/i.test(x)), 'an excuse never blames a child');
  assert.strictEqual(C.excuse({ elf: 'Pip' }, 0), 'Pip must love that spot - it has the best view of the whole room.');
  assert.strictEqual(C.excuse({ elf: '' }, 12), 'The elf must love that spot - it has the best view of the whole room.');
  assert.strictEqual(C.excuse({ elf: '' }, -1), C.excuse({ elf: '' }, 11));
});

test('what a house may hold: the elf’s name (or none), a name for the plan (or the elf’s), a pace; what is in the house is known things only, each once', () => {
  assert.deepStrictEqual(C.cleanHouse({ elf: ' Pip ', pace: 'big' }), { title: 'Pip’s December', elf: 'Pip', pace: 'big' });
  assert.deepStrictEqual(C.cleanHouse({}), { title: 'The elf’s December', elf: '', pace: 'mix' });
  assert.deepStrictEqual(C.cleanHouse({ title: ' Our plan ', pace: '__proto__' }), { title: 'Our plan', elf: '', pace: 'mix' });
  assert.deepStrictEqual(C.cleanHouse(null), C.cleanHouse({}));
  assert.deepStrictEqual(C.cleanHave(['tree', 'tp', 'tp', 'gold', '__proto__', 7, null]), ['tp', 'tree']);
  assert.deepStrictEqual(C.cleanHave('tp'), []);
  assert.deepStrictEqual([C.daysOf(T0, END).length, C.daysOf(END, T0).length, C.daysOf('x', END).length, C.daysOf('2026-01-01', '2026-12-24').length], [17, 0, 0, C.LIMITS.nights]);
});

test('dealing: every night to Christmas Eve gets an idea the house can do - nothing twice, the last night a goodbye; the same seed deals the same plan, another seed another', () => {
  for (let seed = 1; seed <= 60; seed++) {
    for (const pace of ['easy', 'mix', 'big']) {
      const doc = planned({ pace, have: seed % 3 === 0 ? [] : seed % 3 === 1 ? C.COMMON.slice() : ALL }, { seed });
      const got = ideas(doc);
      assert.strictEqual(got.length, 17); assert.ok(got.every(Boolean));
      assert.strictEqual(new Set(got).size, 17, `seed ${seed} ${pace}: an idea twice`);
      got.forEach((k, i) => {
        const idea = C.ideaOf(k);
        assert.ok(C.usable(idea, C.cleanHave(doc.have)), `${k} needs something the house does not have`);
        assert.strictEqual(Boolean(idea.bye), i === 16, `${k} on night ${i}`);
      });
    }
  }
  const a = ideas(planned(null, { seed: 5 })), b = ideas(planned(null, { seed: 5 })), c = ideas(planned(null, { seed: 6 }));
  assert.deepStrictEqual(a, b); assert.notDeepStrictEqual(a, c);
  // A bare house, the longest plan: ideas come round again only once every one has been used.
  const long = planned({ start: '2026-11-15', have: [] }, { seed: 9 });
  const got = ideas(long), bare = C.IDEAS.filter((i) => !i.n.length && !i.bye).length;
  assert.strictEqual(got.length, 40); assert.ok(got.every(Boolean));
  assert.strictEqual(new Set(got.slice(0, bare)).size, bare, 'no repeat while anything unused is left');
  assert.strictEqual(new Set(got.slice(0, 39)).size, bare);
});

test('the pace: on an easy plan a school night is 30 seconds with nothing to clear up, a weekend at most five minutes; "go big" keeps 30-second moves off the weekend while bigger ones are left; a mix never goes big on a school night', () => {
  let bigWeekend = 0, weekends = 0;
  for (let seed = 1; seed <= 80; seed++) {
    const easy = C.state(planned({ pace: 'easy', have: ALL }, { seed }), '').nights.slice(0, 16);
    for (const n of easy) {
      if (n.weekend) assert.ok(n.effort <= 2, `easy, ${n.day}: ${n.title}`);
      else { assert.strictEqual(n.effort, 1, `easy, ${n.day}: ${n.title}`); assert.ok(!n.mess, `easy, ${n.day}: ${n.title} leaves a mess`); }
    }
    const mix = C.state(planned({ pace: 'mix', have: ALL }, { seed }), '').nights.slice(0, 16);
    for (const n of mix) if (!n.weekend) assert.ok(n.effort <= 2, `mix, ${n.day}: ${n.title}`);
    const big = C.state(planned({ pace: 'big', have: ALL }, { seed }), '').nights.slice(0, 16);
    for (const n of big) { if (n.weekend) { weekends++; assert.ok(n.effort >= 2, `big, ${n.day}: ${n.title}`); if (n.effort === 3) bigWeekend++; } else assert.ok(n.effort <= 2); }
  }
  assert.ok(bigWeekend / weekends > 0.6, `go big goes big on ${Math.round(bigWeekend / weekends * 100)}% of weekend nights`);
  assert.deepStrictEqual(Object.keys(C.PACE_W).sort(), C.PACES.map((p) => p[0]).sort());
  for (const p of C.PACES) assert.ok(C.PACE_HINT[p[0]].length > 30);
});

test('dealing again: nights already moved and nights locked keep their idea, earlier nights are history, and nothing they hold is dealt to another night', () => {
  let doc = planned(null, { seed: 3 });
  const before = ideas(doc);
  doc = act(doc, { t: 'done', day: T0, on: 1 });
  doc = act(doc, { t: 'lock', day: '2026-12-12', on: 1 });
  doc = act(doc, { t: 'own', day: '2026-12-15', text: 'Riding the dog' });
  doc = act(doc, { t: 'lock', day: '2026-12-15', on: 1 });
  doc = act(doc, { t: 'own', day: '2026-12-16', text: 'In the bread bin' });
  const again = act(doc, { t: 'plan', from: '2026-12-10' }, { seed: 77 });
  const after = ideas(again);
  assert.deepStrictEqual([after[0], after[1], after[4]], [before[0], before[1], before[4]], 'ticked, earlier and locked nights are kept');
  assert.strictEqual(night(again, '2026-12-15').own, 'Riding the dog');
  assert.strictEqual(night(again, '2026-12-16').own, '', 'an unlocked night of your own is dealt over');
  assert.ok(night(again, '2026-12-16').idea);
  assert.notDeepStrictEqual(after.slice(2), before.slice(2));
  assert.strictEqual(new Set(after.filter(Boolean)).size, 16, 'still nothing twice');
  assert.ok(C.ideaOf(after[16]).bye);
  // Nothing left to deal.
  let all = planned();
  for (const d of C.daysOf(T0, END)) all = act(all, { t: 'lock', day: d, on: 1 });
  throwsWith(() => C.act(all, { t: 'plan', from: T0 }, ctx()), 400, /locked or already moved/);
  throwsWith(() => C.act(planned(), { t: 'plan', from: '2026-12-25' }, ctx()), 404);
  throwsWith(() => C.act(planned(), { t: 'plan', from: '2026-12-07' }, ctx()), 404);
});

test('another idea for one night: never the one it has, never one used elsewhere; "something quicker" is 30 seconds or it says there is none; the last night swaps one goodbye for another', () => {
  let doc = planned({ have: ALL }, { seed: 4 });
  for (let i = 0; i < 30; i++) {
    const was = night(doc, '2026-12-12').idea, others = new Set(ideas(doc)); others.delete(was);
    doc = act(doc, { t: 'swap', day: '2026-12-12' });
    const now = night(doc, '2026-12-12').idea;
    assert.ok(now && now !== was && !others.has(now), `swap ${i}: ${was} -> ${now}`);
    assert.ok(!C.ideaOf(now).bye);
  }
  for (const effort of [1, 2, 3]) {
    doc = act(doc, { t: 'swap', day: '2026-12-09', effort });
    assert.strictEqual(night(doc, '2026-12-09').effort, effort);
  }
  for (const bad of [4, -1, 1.5, 'quick', {}]) throwsWith(() => C.act(doc, { t: 'swap', day: T0, effort: bad }, ctx()), 400, /30 seconds, 5 minutes or go big/);
  // A bare house has no "go big" that needs nothing once the two are used.
  let bare = planned({ have: [] }, { seed: 2 });
  let ran = false;
  for (let i = 0; i < 5 && !ran; i++) { try { bare = act(bare, { t: 'swap', day: T0, effort: 3 }); } catch (e) { ran = true; assert.strictEqual(e.status, 400); assert.match(e.message, /No unused go big idea fits what is in the house/); } }
  assert.ok(ran, 'it says so when there is nothing left of that size');
  const bye = night(doc, END).idea;
  doc = act(doc, { t: 'swap', day: END });
  assert.ok(C.ideaOf(night(doc, END).idea).bye && night(doc, END).idea !== bye);
  // A swap clears an idea of your own; a ticked night is closed.
  doc = act(doc, { t: 'own', day: T0, text: 'On the cat' });
  doc = act(doc, { t: 'swap', day: T0 });
  assert.deepStrictEqual([night(doc, T0).own, Boolean(night(doc, T0).idea)], ['', true]);
  doc = act(doc, { t: 'done', day: T0, on: 1 });
  for (const a of [{ t: 'swap', day: T0 }, { t: 'set', day: T0, idea: 'fridge' }, { t: 'own', day: T0, text: 'x y z' }]) throwsWith(() => C.act(doc, a, ctx()), 409, /untick it to change the idea/);
});

test('a particular idea, or your own: picked from the library onto any open night (a goodbye only on the last, and only a goodbye there); your own words are kept as typed and cleaned; a night can be locked once it holds something', () => {
  let doc = planned();
  doc = act(doc, { t: 'set', day: '2026-12-10', idea: 'fort' });
  assert.deepStrictEqual([night(doc, '2026-12-10').title, night(doc, '2026-12-10').effort], ['Cushion fort', 3]);
  throwsWith(() => C.act(doc, { t: 'set', day: '2026-12-10', idea: 'byedoor' }, ctx()), 400, /goodbye is for the last night/);
  throwsWith(() => C.act(doc, { t: 'set', day: END, idea: 'fort' }, ctx()), 400, /last night is for a goodbye/);
  for (const bad of ['nope', '__proto__', '', null, 7, {}]) throwsWith(() => C.act(doc, { t: 'set', day: T0, idea: bad }, ctx()), 400, /does not know that idea/);
  // An idea already on a night still to come trades places; one already moved is left as history.
  let two = planned(null, { seed: 8 });
  const [first, second] = [night(two, T0).idea, night(two, '2026-12-14').idea];
  two = act(two, { t: 'set', day: T0, idea: second });
  assert.deepStrictEqual([night(two, T0).idea, night(two, '2026-12-14').idea, new Set(ideas(two)).size], [second, first, 17]);
  two = act(two, { t: 'own', day: '2026-12-09', text: 'On the cat' });
  two = act(two, { t: 'lock', day: '2026-12-14', on: 1 });
  two = act(two, { t: 'set', day: '2026-12-09', idea: first });
  assert.deepStrictEqual([night(two, '2026-12-09').idea, night(two, '2026-12-14').set, night(two, '2026-12-14').lock], [first, false, false], 'with nothing to trade, the other night is left open');
  two = act(two, { t: 'done', day: T0, on: 1 });
  two = act(two, { t: 'set', day: '2026-12-20', idea: second });
  assert.deepStrictEqual([night(two, T0).idea, night(two, '2026-12-20').idea], [second, second]);
  doc = act(doc, { t: 'set', day: END, idea: 'byeplate' });
  assert.strictEqual(night(doc, END).title, 'One last breakfast');
  doc = act(doc, { t: 'own', day: '2026-12-10', text: `  Riding   the dog${ZW} ` });
  const n = night(doc, '2026-12-10');
  assert.deepStrictEqual([n.own, n.idea, n.title, n.how, n.effort, n.set], ['Riding the dog', '', 'Your own idea', 'Riding the dog', 0, true]);
  assert.strictEqual(doc.nights.d20261210.idea, undefined, 'the dealt idea is gone, not hidden');
  throwsWith(() => C.act(doc, { t: 'own', day: T0, text: '   ' }, ctx()), 400, /Type your idea/);
  assert.strictEqual(Array.from(night(act(doc, { t: 'own', day: T0, text: 'x'.repeat(500) }), T0).own).length, C.LIMITS.own);
  doc = act(doc, { t: 'lock', day: '2026-12-10', on: 1 });
  assert.strictEqual(night(doc, '2026-12-10').lock, true);
  doc = act(doc, { t: 'lock', day: '2026-12-10', on: 0 });
  assert.strictEqual(doc.nights.d20261210.lock, undefined);
  throwsWith(() => C.act(blank(), { t: 'lock', day: T0, on: 1 }, ctx()), 400, /idea first/);
  for (const day of ['2026-12-07', '2026-12-25', '2026-02-30', '', null, '__proto__']) for (const t of ['swap', 'set', 'own', 'lock', 'done']) throwsWith(() => C.act(doc, { t, day, idea: 'fridge', text: 'abc', on: 1 }, ctx()), 404, /not in this plan/);
});

test('moved: a tick records when and by whom; a second tick from the other phone changes nothing; unticking clears both; what is in the house is replaced whole', () => {
  let doc = planned();
  doc = act(doc, { t: 'done', day: T0, on: 1 }, { who: 'Chidi', now: 111 });
  assert.deepStrictEqual([doc.nights.d20261208.done, doc.nights.d20261208.by], [111, 'Chidi']);
  const second = C.act(doc, { t: 'done', day: T0, on: 1 }, ctx({ who: 'Ada', now: 222 }));
  assert.deepStrictEqual(second, { set: {}, del: [] }, 'the first tick stands');
  assert.strictEqual(act(planned(), { t: 'done', day: T0, on: 1 }, { who: `<b>${AT}` }).nights.d20261208.by, 'Someone');
  doc = act(doc, { t: 'done', day: T0, on: 0 });
  assert.deepStrictEqual([doc.nights.d20261208.done, doc.nights.d20261208.by, Boolean(doc.nights.d20261208.idea)], [undefined, undefined, true]);
  assert.deepStrictEqual(C.act(doc, { t: 'done', day: T0, on: 0 }, ctx()), { set: {}, del: [] });
  doc = act(doc, { t: 'have', have: ['tree', 'flour', 'gold'] });
  assert.deepStrictEqual(doc.have, ['tree', 'flour'].sort((a, b) => ALL.indexOf(a) - ALL.indexOf(b)));
  throwsWith(() => C.act(doc, { t: 'have', have: 'tree' }, ctx()), 400);
  throwsWith(() => C.act(doc, { t: 'nope' }, ctx()), 400, /does not know how/);
  for (const a of [null, 7, 'plan', [], { t: '__proto__' }, { t: 'constructor' }]) throwsWith(() => C.act(doc, a, ctx()), 400);
});

test('where things stand: tonight, last night and tomorrow; what was missed; how many are left; before the first night and after the last - and none of it is stored', () => {
  let doc = planned({ start: '2026-12-06' });
  doc = act(doc, { t: 'done', day: '2026-12-06', on: 1 });
  let s = C.state(doc, T0);
  assert.deepStrictEqual([s.n, s.done, s.left, s.before, s.over, s.finished, s.unset], [19, 1, 17, false, false, false, 0]);
  assert.deepStrictEqual([s.now.day, s.now.tonight, s.last.day, s.last.missed, s.next.day, s.nights[0].missed, s.nights[0].past], [T0, true, '2026-12-07', true, '2026-12-09', false, true]);
  assert.strictEqual(C.leftText(s), '17 nights to go');
  s = C.state(doc, END);
  assert.deepStrictEqual([s.left, s.next, s.now.last, s.now.bye, C.leftText(s)], [1, null, true, true, 'The last night']);
  s = C.state(doc, '2026-12-05');
  assert.deepStrictEqual([s.before, s.now, s.left, C.leftText(s)], [true, null, 0, 'Starts Sun, Dec 6']);
  s = C.state(doc, '2026-12-26');
  assert.deepStrictEqual([s.over, s.now, C.leftText(s)], [true, null, 'Christmas Eve has passed']);
  s = C.state(act(doc, { t: 'done', day: END, on: 1 }), END);
  assert.deepStrictEqual([s.finished, C.leftText(s)], [true, 'All done for this year']);
  // No clock: nothing is past, nothing is tonight.
  s = C.state(doc, '');
  assert.ok(s.nights.every((n) => !n.past && !n.tonight && !n.missed) && s.now === null);
  const row = C.state(act(doc, { t: 'set', day: T0, idea: 'tptree' }), T0).now;
  assert.deepStrictEqual([row.title, row.needs, row.effort, row.mess, row.note, row.how.includes('Pip'), row.how.includes('{')], ['Decorated the tree', ['Toilet roll', 'A Christmas tree'], 3, true, 'I helped decorate.', true, false]);
  for (const k of Object.keys(doc.nights)) assert.ok(Object.keys(doc.nights[k]).every((f) => ['idea', 'own', 'lock', 'done', 'by'].includes(f)), `${k}: ${Object.keys(doc.nights[k])}`);
  assert.ok(Object.keys(doc).every((k) => ['id', 'title', 'elf', 'pace', 'year', 'start', 'end', 'have', 'v', 'share', 'host', 'nights', 'updatedAt'].includes(k)));
});

test('the library and the plan in words: every idea as this house sees it - whether it fits, what is missing, the night it is on; the plan pastes as plain lines', () => {
  let doc = planned({ have: ['tp'] });
  doc = act(doc, { t: 'set', day: T0, idea: 'tpslide' });
  const lib = C.library(doc);
  assert.strictEqual(lib.length, C.IDEAS.length);
  const slide = lib.find((i) => i.k === 'tpslide'), tree = lib.find((i) => i.k === 'tptree'), fridge = lib.find((i) => i.k === 'fridge');
  assert.deepStrictEqual([slide.ok, slide.used, slide.missing], [true, T0, []]);
  assert.deepStrictEqual([tree.ok, tree.missing, tree.needs], [false, ['A Christmas tree'], ['Toilet roll', 'A Christmas tree']]);
  assert.ok(fridge.ok && fridge.how.startsWith('Sit Pip on a fridge shelf'));
  assert.strictEqual(lib.filter((i) => i.ok).length, C.IDEAS.filter((i) => i.n.every((k) => k === 'tp')).length);
  doc = act(doc, { t: 'done', day: T0, on: 1 });
  doc = act(doc, { t: 'own', day: '2026-12-09', text: 'On the cat' });
  const text = C.planText(doc).split('\n');
  assert.deepStrictEqual(text.slice(0, 3), ['Pip’s December', '[x] Tue, Dec 8 - Toilet-roll slide', '[ ] Wed, Dec 9 - On the cat']);
  assert.strictEqual(text.length, 18);
  assert.strictEqual(C.planText(blank()).split('\n')[1], '[ ] Tue, Dec 8 - nothing yet');
});

test('whoever started it keeps the details and the link: the elf’s name, the plan’s name and the pace change; a partner gets a 403 for those and may do everything else', () => {
  let doc = planned();
  doc = act(doc, { t: 'details', elf: 'Snowy', title: '', pace: 'easy' });
  assert.deepStrictEqual([doc.elf, doc.title, doc.pace], ['Snowy', 'Snowy’s December', 'easy']);
  assert.ok(night(doc, T0).how.includes('Snowy'));
  doc = act(doc, { t: 'details', elf: '', title: 'Our plan', pace: 'big' });
  assert.deepStrictEqual([doc.elf, doc.title, night(doc, T0).how.includes('the elf') || night(doc, T0).how.includes('The elf')], ['', 'Our plan', true]);
  const key = 'n'.repeat(22);
  assert.strictEqual(act(doc, { t: 'relink' }, { keys: [key] }).share, key);
  throwsWith(() => C.act(doc, { t: 'relink' }, ctx({ keys: ['short'] })), 500);
  assert.deepStrictEqual(C.HOST_ONLY, ['details', 'relink']);
  for (const t of C.HOST_ONLY) throwsWith(() => C.act(doc, { t, elf: 'X' }, ctx({ role: 'partner' })), 403, /Only whoever started the plan/);
  for (const a of [{ t: 'plan', from: T0 }, { t: 'swap', day: T0 }, { t: 'set', day: T0, idea: 'fridge' }, { t: 'own', day: T0, text: 'abc' }, { t: 'lock', day: T0, on: 1 }, { t: 'done', day: T0, on: 1 }, { t: 'have', have: [] }]) assert.ok(C.act(doc, a, ctx({ role: 'partner', who: 'Chidi' })));
});

test('what each side is shown: both get the whole plan; neither is sent a key hash or an account tag, and only the starter is sent the link key; junk in a document never comes out', () => {
  let doc = planned({ host: { name: 'Ada', keyHash: 'HASH', owner: 'OWNER' } });
  doc = act(doc, { t: 'done', day: T0, on: 1 });
  doc = act(doc, { t: 'own', day: '2026-12-09', text: 'On the cat' });
  doc = act(doc, { t: 'lock', day: '2026-12-09', on: 1 });
  doc.nights.d20261210.junk = 'x'; doc.nights.d20270101 = { idea: 'fridge' }; doc.nights.rubbish = { idea: 'fridge' }; doc.secret = 'x';
  const h = C.view(doc, 'host'), p = C.view(doc, 'partner');
  assert.deepStrictEqual(Object.keys(h).sort(), ['elf', 'end', 'have', 'host', 'id', 'nights', 'pace', 'role', 'share', 'start', 't', 'title', 'year']);
  assert.deepStrictEqual(Object.keys(p).sort(), Object.keys(h).filter((k) => k !== 'share').sort());
  assert.deepStrictEqual([h.role, p.role, h.share, h.host, p.host], ['host', 'partner', 'S'.repeat(22), { name: 'Ada' }, { name: 'Ada' }]);
  assert.deepStrictEqual(h.nights, p.nights);
  assert.strictEqual(Object.keys(h.nights).length, 17);
  assert.deepStrictEqual(Object.keys(h.nights.d20261208).sort(), ['by', 'done', 'idea']);
  assert.deepStrictEqual(h.nights.d20261209, { own: 'On the cat', lock: 1 });
  assert.deepStrictEqual(Object.keys(h.nights.d20261210), ['idea']);
  for (const v of [h, p]) assert.ok(!/HASH|OWNER|junk|secret|rubbish|d20270101/.test(JSON.stringify(v)));
  // What comes back draws the same as the document it came from.
  assert.deepStrictEqual(C.state(h, T0).nights.map((n) => [n.title, n.done, n.lock]), C.state(doc, T0).nights.map((n) => [n.title, n.done, n.lock]));
});

test('a plan is kept 60 days after its last change; a change is a patch of keys, never the whole plan', () => {
  const doc = blank();
  assert.strictEqual(C.expired(doc, NOW + 60 * DAY), false);
  assert.strictEqual(C.expired(doc, NOW + 60 * DAY + 1), true);
  assert.ok(C.expired({}, NOW) && C.expired({ updatedAt: 'nonsense' }, NOW));
  const c = C.act(planned(), { t: 'done', day: T0, on: 1 }, ctx({ now: 5 }));
  assert.deepStrictEqual(c, { set: { 'nights.d20261208.done': 5, 'nights.d20261208.by': 'Ada' }, del: [] });
  const sw = C.act(act(planned(), { t: 'own', day: T0, text: 'abc' }), { t: 'swap', day: T0 }, ctx());
  assert.deepStrictEqual([Object.keys(sw.set), sw.del], [['nights.d20261208.idea'], ['nights.d20261208.own']]);
  const p = C.act(planned(), { t: 'plan', from: '2026-12-20' }, ctx());
  assert.deepStrictEqual(Object.keys(p.set), ['20', '21', '22', '23', '24'].map((d) => `nights.d202612${d}.idea`));
  const src = blank(); const copy = C.patch(src, { set: { 'nights.d20261208.idea': 'fridge' }, del: [] });
  assert.ok(!src.nights.d20261208 && copy.nights.d20261208.idea === 'fridge', 'a patch never changes what it was given');
});

test('no clock and no dice in the rules: "now", tonight, every link key and the seed of every shuffle are handed in', () => {
  const src = read('public/perch-core.js').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  assert.ok(!/Date\.now|new Date\(\)|Math\.random|crypto|performance\.now|getTimezoneOffset|toLocale/.test(src));
  assert.ok(!/localStorage|document\.|window\.|fetch\(/.test(src));
  const r1 = C.rng(42), r2 = C.rng(42), r3 = C.rng(43);
  const a = [r1(), r1(), r1()], b = [r2(), r2(), r2()], c = [r3(), r3(), r3()];
  assert.deepStrictEqual(a, b); assert.notDeepStrictEqual(a, c);
  assert.ok(a.every((x) => x >= 0 && x < 1));
});

test('the made-up household: built by the same rules, every text clean; Pip, 24 nights from December 1, six moved by Ada or Chidi, last night missed, Saturday locked - and it is the evening of Tuesday the 8th', () => {
  const doc = D.build();
  assert.deepStrictEqual(D.build(), doc, 'the same every time');
  const s = C.state(doc, D.TONIGHT);
  assert.deepStrictEqual([doc.elf, doc.title, s.n, s.done, s.left, s.last.missed, s.now.day, s.unset], ['Pip', 'Pip’s December', 24, 6, 17, true, '2026-12-08', 0]);
  assert.deepStrictEqual(s.nights.slice(0, 6).map((n) => n.by), D.MOVED);
  assert.ok(s.nights.find((n) => n.day === '2026-12-12').lock);
  assert.strictEqual(new Set(s.nights.map((n) => n.idea)).size, 24);
  assert.ok(s.nights.every((n) => C.usable(C.ideaOf(n.idea), doc.have)) && s.nights[23].bye);
  assert.strictEqual(C.dayWords(D.TONIGHT, true), 'Tuesday, Dec 8');
  assert.strictEqual(C.dayFrom(D.NOW), D.TONIGHT);
  assert.strictEqual(C.refuse(s.nights.map((n) => n.title + n.how + n.note + n.by).join(' ') + doc.title + doc.elf + doc.host.name), '');
  assert.deepStrictEqual(C.cleanHave(D.HAVE), [...D.HAVE].sort((a, b) => ALL.indexOf(a) - ALL.indexOf(b)));
  // Both sides of it draw, and the partner's has no link key.
  assert.ok(C.view(doc, 'host').share && C.view(doc, 'partner').share === undefined);
});

test('what the phone keeps: its plans, the plans opened from a link, the last name used, whether the screen is hidden, and the last copy - cleaned on the way in and out; storage that throws falls back to memory', () => {
  const mem = {};
  const ls = { getItem: (k) => (k in mem ? mem[k] : null), setItem: (k, v) => { mem[k] = String(v); }, removeItem: (k) => { delete mem[k]; } };
  const s = S.create(ls);
  assert.deepStrictEqual([s.getList(), s.getJoin(), s.getPrefs(), s.getLast(), s.persistent()], [[], [], { name: '', cur: '', tab: '', hide: false }, null, true]);
  s.putList([{ id: 'A'.repeat(16), title: 'One <b>' }, { id: 'A'.repeat(16), title: 'dup' }, { id: 'bad' }, null]);
  assert.deepStrictEqual(s.getList(), [{ id: 'A'.repeat(16), title: 'One' }]);
  s.putJoin([{ id: 'B'.repeat(16), k: 'k'.repeat(22), title: 'Two' }, { id: 'C'.repeat(16), k: 'short' }]);
  assert.deepStrictEqual(s.getJoin(), [{ id: 'B'.repeat(16), k: 'k'.repeat(22), title: 'Two' }]);
  s.putPrefs({ name: ' ada9 ', cur: 'A'.repeat(16), tab: 'ideas', hide: true, extra: 1 });
  assert.deepStrictEqual(s.getPrefs(), { name: 'ada', cur: 'A'.repeat(16), tab: 'ideas', hide: true });
  s.putPrefs({ tab: 'bank', hide: 'yes', cur: 'x' });
  assert.deepStrictEqual(s.getPrefs(), { name: '', cur: '', tab: '', hide: false });
  const g = C.view(D.build(), 'partner');
  s.putLast(g, 5); assert.deepStrictEqual(s.getLast(), { g, at: 5 });
  s.putLast({ id: 'x' }, 6); assert.deepStrictEqual(s.getLast().at, 5, 'a copy that is not a plan is not kept');
  mem[S.KEYS.last] = '{broken'; assert.strictEqual(s.getLast(), null);
  s.clearLast(); assert.ok(!(S.KEYS.last in mem));
  assert.deepStrictEqual(S.TABS, ['tonight', 'plan', 'ideas', 'more']);
  assert.deepStrictEqual(Object.values(S.KEYS), ['perch-list-v1', 'perch-join-v1', 'perch-prefs-v1', 'perch-last-v1']);
  const broken = S.create({ getItem() { throw new Error('no'); }, setItem() { throw new Error('no'); }, removeItem() { throw new Error('no'); } });
  broken.putPrefs({ name: 'Ada', hide: true });
  assert.deepStrictEqual([broken.getPrefs().name, broken.getPrefs().hide, broken.persistent()], ['Ada', true, false]);
});

test('every text colour holds 4.5:1 on its surface in both themes; the lab card’s two colours hold white text, stand 14+ in CIE Lab from every earlier card (20+ from the cards that demand it) and its emoji is on no other card - drop #83 on 2026-12-08; 44px targets; motion only when asked for; no gradients', () => {
  const css = read('public/app.css');
  const tokens = (block) => Object.fromEntries([...block.matchAll(/--([a-z0-9-]+):\s*(#[0-9a-f]{6})/gi)].map((m) => [m[1], m[2].toLowerCase()]));
  const light = tokens(css.slice(css.indexOf(':root {'), css.indexOf('@media (prefers-color-scheme: dark)')));
  const darkBlock = css.slice(css.indexOf(':root[data-theme="dark"]'));
  const dark = tokens(darkBlock.slice(0, darkBlock.indexOf('}')));
  assert.deepStrictEqual(tokens(css.slice(css.indexOf('@media (prefers-color-scheme: dark)'), css.indexOf(':root[data-theme="dark"]'))), dark, 'both dark blocks agree');
  assert.deepStrictEqual([light.bg, dark.bg, light.accent, dark.accent], ['#ffffff', '#000000', '#b00020', '#ff9aa6']);
  for (const [name, t] of [['light', light], ['dark', dark]]) {
    const ok = (fg, bg, min) => assert.ok(ratio(t[fg], t[bg]) >= (min || 4.5), `${name} ${fg} on ${bg}: ${ratio(t[fg], t[bg]).toFixed(2)}`);
    for (const fg of ['text', 'muted', 'link']) for (const bg of ['bg', 'card2', 'sheet']) ok(fg, bg);
    ok('accent-ink', 'accent'); ok('link', 'accent-bg'); ok('text', 'accent-bg'); ok('accent', 'accent-bg'); ok('bg', 'text'); ok('accent', 'bg'); ok('accent', 'sheet');
    for (const k of ['good', 'warn', 'bad']) { ok(k, `${k}-bg`); ok(k, 'bg'); ok(k, 'sheet'); }
    // The tick's ring, the brand dot and the meter are shapes, not text: 3:1 (a hairline less).
    ok('muted', 'bg', 3); ok('line2', 'bg', 1.3); ok('brand', 'bg', 3); ok('good', 'card2', 3); ok('bg', 'good', 3);
  }
  const LAB = require('../../../lab');
  const lab = LAB.get('perch');
  assert.ok(lab, 'Perch is in lab.js');
  assert.deepStrictEqual([lab.dropped, lab.status, LAB.APPS.indexOf(lab) + 1], ['2026-12-08', 'testing', 83]);
  assert.deepStrictEqual([lab.color, lab.color2, light.brand], ['#e0002c', '#608040', '#e0002c']);
  assert.ok(ratio('#ffffff', lab.color) >= 4.5 && ratio('#ffffff', lab.color2) >= 4.5, 'the lab card colours hold white text');
  // 14+ from every card that existed when Perch dropped, and 20+ from each
  // card whose own test demands 20 of every other card. A later card
  // answers for its own distance.
  const STRICT = ['snug', 'ladle', 'spotted', 'reset', 'trek', 'stars', 'punch', 'arrivals', 'baste', 'doorbuster'];
  const mineAt = LAB.APPS.indexOf(lab);
  LAB.APPS.forEach((a, i) => {
    if (a.slug === 'perch') return;
    assert.notStrictEqual(a.emoji.replace(/️/g, ''), lab.emoji.replace(/️/g, ''), `${a.slug} has the same emoji`);
    if (i > mineAt) return;
    const min = STRICT.includes(a.slug) ? 20 : 14;
    for (const c of [a.color, a.color2]) for (const mine of [lab.color, lab.color2]) assert.ok(labDist(mine, c) >= min, `${mine} is ${labDist(mine, c).toFixed(1)} from ${a.slug}'s ${c}`);
  });
  // What the comment in lab.js says was measured.
  assert.ok([LAB.get('rave').color, LAB.get('rave').color2].some((c) => labDist(lab.color, c).toFixed(1) === '14.7'));
  assert.ok([LAB.get('dibs').color, LAB.get('dibs').color2].some((c) => labDist(lab.color2, c).toFixed(1) === '14.7'));
  assert.deepStrictEqual([ratio('#ffffff', lab.color).toFixed(2), ratio('#ffffff', lab.color2).toFixed(2)], ['4.99', '4.51']);
  assert.strictEqual(lab.features.length, 4);
  assert.ok(lab.features[0].startsWith(`${C.IDEAS.length} hand-written ideas`), 'the card counts the ideas the table holds');
  assert.ok(lab.blurb.includes('it was too foggy to fly') && C.EXCUSES.some((x) => x.includes('too foggy to fly')), 'the card quotes a line the app really has');
  assert.ok(read('public/icon.svg').includes(lab.color) && read('public/manifest.webmanifest').includes(lab.color));
  // Targets.
  assert.match(css, /\.btn \{[^}]*min-height: 48px/); assert.match(css, /\.btn\.small \{[^}]*min-height: 44px/);
  assert.match(css, /\.tabbar button \{[^}]*min-height: 48px/); assert.match(css, /\.input \{[^}]*min-height: 48px/);
  assert.match(css, /\.link-btn \{[^}]*min-height: 44px/); assert.match(css, /\.item \{[^}]*min-height: 56px/);
  assert.match(css, /\.seg button \{[^}]*min-height: 44px/); assert.match(css, /\.gbtn \{[^}]*min-height: 44px/);
  assert.match(css, /\.tick \{[^}]*width: 44px; height: 44px/); assert.match(css, /\.who \{[^}]*min-height: 56px/);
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
  for (const f of ['public/app.css', 'public/app.js', 'public/index.html', 'public/perch-core.js', 'public/perch-store.js', 'public/demo.js', 'public/sw.js', 'public/manifest.webmanifest', 'server.js', 'lib/houses.js', 'lib/store.js', 'package.json', 'CLAUDE.md']) assert.ok(!/envelope|\btips?\b|budget|cleaner|the bank|thank-you|\bamounts?\b|customs/i.test(f === 'CLAUDE.md' ? read(f).replace(/It is \*\*not a repeat\*\*[\s\S]*?\n\n/, '') : read(f)), `${f} still talks about holiday tips`);
});

test('the page’s promises: no inline script, handler or style attribute anywhere; every script and style is this app’s own; the verify banner is wired; the worker keeps every file the page loads and never the API; nothing asks for location, camera or notifications', () => {
  const html = read('public/index.html');
  assert.ok(!/<script(?![^>]*\bsrc=)/i.test(html), 'an inline script');
  assert.ok(!/\son[a-z]+\s*=/i.test(html) && !/\sstyle\s*=/i.test(html) && !/<style/i.test(html));
  const srcs = [...html.matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]);
  assert.deepStrictEqual(srcs, ['perch-core.js', 'demo.js', 'perch-store.js', 'qr.js', 'passkey-client.js', 'verify-banner.js', 'app.js']);
  assert.ok(html.includes('<script src="verify-banner.js" data-mount="api/auth" defer></script>'));
  for (const m of html.replace(/<!-- lab:og[\s\S]*?\/lab:og -->/, '').matchAll(/(?:href|src)="([^"]+)"/g)) assert.ok(!/^(https?:)?\/\//.test(m[1]) && !m[1].startsWith('/'), `${m[1]} is not relative`);
  const js = read('public/app.js');
  assert.ok(!/style\s*=|\.style\.|setAttribute\('style|\son[a-z]+=|innerHTML\s*=\s*[^;]*<script/i.test(js), 'the page writes a style or a handler');
  assert.ok(!/geolocation|getUserMedia|Notification|navigator\.contacts|eval\(|new Function/.test(js));
  assert.match(js, /navigator\.serviceWorker\.register\('sw\.js', \{ scope: '\.\/' \}\)/);
  assert.match(js, /var BASE = new URL\('\.', document\.baseURI\)\.pathname;/);
  assert.ok(!/fetch\(['"]\//.test(js), 'a URL that is not relative to BASE');
  // The household's key goes in a header and comes out of the address bar.
  assert.ok(js.includes("{ 'X-Perch-Link': link.k }") && js.includes("history.replaceState(null, '', BASE + '#tonight');"));
  assert.ok(!/api\/s\/[^'"]*\+[^;]*\.k\b/.test(js), 'the key is never put in a URL');
  const sw = read('public/sw.js');
  const shell = JSON.parse(/var SHELL = (\[[^\]]+\]);/.exec(sw)[1].replace(/'/g, '"'));
  for (const f of [...srcs, 'app.css', 'icon.svg', 'manifest.webmanifest']) assert.ok(shell.includes(f), `${f} is not kept for offline`);
  for (const f of shell.slice(1)) assert.ok(fs.existsSync(path.join(ROOT, 'public', f)), `${f} does not exist`);
  assert.ok(sw.includes("rel.indexOf('api/') === 0") && sw.includes("k.indexOf('perch-') === 0"));
  const man = JSON.parse(read('public/manifest.webmanifest'));
  assert.deepStrictEqual([man.start_url, man.scope, man.name], ['./', './', 'Perch']);
  // Every tab in the markup is one the store knows: four in the header, four in the pill.
  const tabs = [...html.matchAll(/data-act="tab" data-tab="([a-z]+)"/g)].map((m) => m[1]);
  assert.deepStrictEqual(tabs, [...S.TABS, ...S.TABS]);
  // Every data-act the page writes has a branch in the one click listener.
  const acts = new Set([...(html + js).matchAll(/data-act="([a-z]+)"/g)].map((m) => m[1]));
  assert.ok(acts.size >= 30, String(acts.size));
  for (const a of acts) assert.ok(js.includes(`a === '${a}'`), `nothing handles data-act="${a}"`);
  // Every action the page sends is one the door knows - and the page sends them all.
  const core = read('public/perch-core.js');
  const sent = new Set([...js.matchAll(/\{ t: '([a-z]+)'/g)].map((m) => m[1]));
  assert.deepStrictEqual([...sent].sort(), ['details', 'done', 'have', 'lock', 'own', 'plan', 'relink', 'set', 'swap']);
  for (const t of sent) assert.ok(core.includes(`case '${t}':`), `no rule for ${t}`);
  assert.strictEqual((core.match(/case '[a-z]+': \{/g) || []).length, sent.size, 'a rule the page never uses');
  // Every class the page writes for this app exists in the stylesheet.
  const css = read('public/app.css');
  for (const c of ['now', 'inner', 'what', 'how', 'moved', 'rescue', 'noteline', 'caution', 'meter', 'track', 'fill', 'tick', 'mk', 'who', 'row', 'given', 'cur', 'picks', 'gbtn', 'chips', 'chip', 'fin', 'bow', 'qrbox', 'addbar', 'big', 'ribbon', 'steps', 'first', 'seg']) assert.ok(new RegExp(`\\.${c}[ .{:,\\[]`).test(css), `.${c} has no style`);
  // The tick is a real button that says what it will do.
  assert.ok(js.includes('class="tick" type="button" data-act="done"') && js.includes("'moved - tap to undo' : 'mark as moved'"));
  assert.strictEqual(typeof QR.svg, 'function');
});

test('nothing a child could read over a shoulder: the tab is only ever called Perch (or, hidden, "Shopping list"), the decoy says nothing about what this is and survives a reload, and the home-screen name and the manifest never say the word', () => {
  const html = read('public/index.html'), js = read('public/app.js');
  assert.ok(html.includes('<title>Perch</title>'));
  assert.ok(js.includes("document.title = hidden ? 'Shopping list' : 'Perch';"));
  assert.strictEqual((js.match(/document\.title\s*=/g) || []).length, 1, 'the title is set in one place');
  const man = read('public/manifest.webmanifest');
  assert.ok(!/elf|santa|christmas/i.test(man) && !/elf|santa/i.test(html.replace(/<meta[^>]*>/g, '')), 'the visible shell never says it');
  assert.match(html, /<meta name="apple-mobile-web-app-title" content="Perch">/);
  // The decoy: twelve dull things, none of them a giveaway, drawn before anything else.
  assert.ok(C.DECOY.length === 12 && C.DECOY.every((x) => !/elf|santa|present|gift|candy|stocking|toy/i.test(x) && !C.refuse(x)));
  const decoy = /function decoyHtml\(\) \{[\s\S]*?\n {2}\}/.exec(js)[0];
  assert.ok(!/elf|Elf|g\.title|ribbon\(/.test(decoy), 'the decoy draws nothing of the plan');
  assert.ok(js.indexOf('if (hidden) html = decoyHtml();') > 0 && js.indexOf('if (hidden) html = decoyHtml();') < js.indexOf("else if (state.view === 'new') html = newHtml();"));
  assert.ok(js.includes("state.prefs.hide = true; savePrefs();") && js.includes("state.prefs.hide = false; savePrefs();"), 'hidden is remembered, so a reload stays hidden');
  assert.ok(js.includes("$('#tabbar').hidden = !tabs || hidden;") && js.includes("$('#hideBtn').hidden = !tabs || hidden;"));
  assert.ok(html.includes('id="hideBtn" type="button" data-act="hide" hidden>Hide</button>'));
  // The plan pasted as text starts with the house's own title, not a label.
  assert.ok(!/elf/i.test(C.planText(blank({ title: 'December' })).split('\n').slice(1).join('')));
});

test('the copy and the switches: no model is called and none is claimed; the page says what is kept, that it never asks about children, that a tick needs a signal; PERCH_MEMORY is refused on Cloud Run', () => {
  const server = read('server.js');
  assert.ok(!/anthropic|messages\.create|LAB_AI_GUARD|requireBudget/i.test(server.replace(/\/\/.*$/gm, '')), 'Perch calls no model');
  const pkg = JSON.parse(read('package.json'));
  assert.deepStrictEqual(Object.keys(pkg.dependencies).sort(), ['@google-cloud/firestore', '@simplewebauthn/server', 'express']);
  assert.match(pkg.scripts.test, /REQUIRE_VERIFIED_FOR_FREE_AI=0/);
  assert.strictEqual(pkg.name, 'perch');
  const js = read('public/app.js');
  assert.ok(!/\bAI\b|Claude|\bsmart\b|optimal|generated/i.test(js.replace(/\/\*[\s\S]*?\*\//, '')), 'the page claims no AI');
  assert.ok(!/naughty|Elf on the Shelf/i.test(js + read('public/perch-core.js') + read('public/index.html')), 'no threats and no brand');
  for (const line of ['It never asks about your children, and never for an email, a phone number or an address.', 'A tick needs a signal - changes are not saved up for later.', 'Nothing is sent to anyone - you send the link yourself, and not to a phone a child reads.', 'Locked, a night keeps its idea when you deal the rest again.', 'hand-written ideas', 'Perch plans the nights from mid-November to Christmas Eve.', 'An example with a made-up family']) assert.ok(js.includes(line), `the page does not say: ${line}`);
  assert.ok(js.includes(' days deletes itself') && C.LIMITS.keepDays === 60);
  assert.ok(!/name="(address|email|phone|child|kids?)"/.test(js.replace(/name="email" type="email"/, '')), 'only the account sheet has an email field');
  const r = spawnSync(process.execPath, ['-e', "require('./lib/store')"], { cwd: ROOT, env: { ...process.env, PERCH_MEMORY: '1', K_SERVICE: 'challenge' }, encoding: 'utf8' });
  assert.notStrictEqual(r.status, 0); assert.match(r.stderr, /refused on Cloud Run/);
  const md = read('CLAUDE.md');
  for (const word of ['everyday', 'No model', 'perch_k', 'houses/<id>', 'X-Perch-Link', 'Not built', 'whenOf', 'Hide', 'Ajar', 'trademark']) assert.ok(md.includes(word), `CLAUDE.md does not mention ${word}`);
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
// The server stands on the evening of Tuesday, December 8, 2026.
let tick = 0;
clock.now = () => NOW + (++tick);
const NEW = (over) => ({ name: 'Ada', elf: 'Pip', pace: 'mix', have: ['tp', 'tape', 'tree'], from: T0, ...(over || {}) });
async function start(over, host) {
  host = host || client();
  const r = await host('POST', '/api/houses', NEW(over));
  assert.strictEqual(r.status, 200, r.text);
  return { host, id: r.data.id, g: r.data.g };
}
const actOn = (pl, action) => pl.host('POST', `/api/h/${pl.id}/act`, { action });
const viewOf = async (pl) => (await pl.host('GET', `/api/h/${pl.id}`)).data.g;
const GONE = 'This plan isn’t here any more. It may have been deleted, or the link was replaced.';
/** A phone that opened the household's link. */
function partner(pl, g, name) {
  const c = client(), h = { 'X-Perch-Link': (g || pl.g).share };
  return { c, get: (q) => c('GET', `/api/s/${pl.id}${q || ''}`, undefined, h), act: (action, by) => c('POST', `/api/s/${pl.id}/act`, { action, by: by === undefined ? (name || 'Chidi') : by }, h) };
}

test('signed out: the page, its headers and the health check answer; nothing needs an account; an unknown API path is a 404 in JSON', async () => {
  const c = client();
  const page = await c('GET', '/');
  assert.strictEqual(page.status, 200); assert.ok(page.text.includes('<title>Perch</title>'));
  assert.match(page.headers.get('content-security-policy'), /script-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors/);
  assert.strictEqual(page.headers.get('x-content-type-options'), 'nosniff'); assert.strictEqual(page.headers.get('referrer-policy'), 'no-referrer');
  assert.deepStrictEqual((await c('GET', '/api/health')).data, { ok: true, store: 'memory' });
  assert.deepStrictEqual((await c('GET', '/api/me')).data, { signedIn: false });
  for (const f of ['app.js', 'app.css', 'perch-core.js', 'perch-store.js', 'demo.js', 'qr.js', 'verify-banner.js', 'passkey-client.js', 'icon.svg', 'manifest.webmanifest']) assert.strictEqual((await c('GET', `/${f}`)).status, 200, f);
  const sw = await c('GET', '/sw.js'); assert.strictEqual(sw.headers.get('cache-control'), 'no-cache');
  assert.strictEqual((await c('GET', '/some/deep/link')).status, 200, 'any other path is the page');
  const nope = await c('GET', '/api/nope'); assert.deepStrictEqual([nope.status, nope.data], [404, { error: 'Not found.' }]);
  assert.strictEqual((await c('GET', '/api/mine')).status, 401);
  assert.deepStrictEqual(Object.keys(c.cookies), [], 'looking around sets no cookie');
});

test('writes come from this page: another site’s request is a 403, a form post a 415 - before anything is read', async () => {
  const c = client();
  for (const h of [{ 'Sec-Fetch-Site': 'cross-site' }, { 'Sec-Fetch-Site': 'same-site' }, { Origin: 'https://evil.example' }, { Origin: 'null' }]) {
    const r = await c('POST', '/api/houses', NEW(), h);
    assert.deepStrictEqual([r.status, r.data.error], [403, 'That came from another site.'], JSON.stringify(h));
  }
  const form = await c('POST', '/api/houses', 'name=Ada&from=2026-12-08', { 'Content-Type': 'application/x-www-form-urlencoded' });
  assert.strictEqual(form.status, 415);
  const pl = await start();
  const cross = await pl.host('POST', `/api/h/${pl.id}/act`, { action: { t: 'swap', day: T0 } }, { 'Sec-Fetch-Site': 'cross-site' });
  assert.strictEqual(cross.status, 403);
  const p = partner(pl);
  assert.strictEqual((await p.c('POST', `/api/s/${pl.id}/act`, { action: { t: 'done', day: T0, on: 1 } }, { 'X-Perch-Link': pl.g.share, Origin: 'https://evil.example' })).status, 403);
  assert.strictEqual((await pl.host('DELETE', `/api/h/${pl.id}`, undefined, { Origin: 'https://evil.example' })).status, 403);
  assert.deepStrictEqual(Object.keys(c.cookies), []);
  assert.strictEqual((await viewOf(pl)).t, '1');
  const ok = await c('POST', '/api/houses', NEW(), { 'Sec-Fetch-Site': 'same-origin', Origin: base.replace(/\/perch$/, '') });
  assert.strictEqual(ok.status, 200);
});

test('starting a plan: no account, a first name and tonight’s date; every night to Christmas Eve is dealt at once; the key is an HttpOnly cookie on this app’s path, given only once everything was accepted; a posted host, link, version, year or end is ignored', async () => {
  const c = client();
  for (const [body, re] of [[NEW({ name: '' }), /first name/], [NEW({ elf: `x${AT}y.co` }), /The elf’s name: No email/], [NEW({ title: 'see www.x.example' }), /No links/], [NEW({ from: undefined }), /does not look like tonight/], [NEW({ from: '2026-12-11' }), /does not look like tonight/], [NEW({ from: '2026-12-05' }), /does not look like tonight/], [NEW({ from: '2026-02-31' }), /does not look like tonight/]]) {
    const r = await c('POST', '/api/houses', body);
    assert.strictEqual(r.status, 400, r.text); assert.match(r.data.error, re);
    assert.deepStrictEqual(r.set, [], 'a refusal sets no cookie');
  }
  const pl = await start({ host: { name: 'Eve', keyHash: 'x', owner: 'y' }, share: 'k'.repeat(22), v: 99, year: 1999, end: '2027-01-31', start: '2026-11-01', id: 'A'.repeat(16), nights: { d20261208: { idea: 'fort', done: 5 } }, createdAt: 'x' }, c);
  assert.match(pl.host.cookies.perch_k, /^[A-Za-z0-9_-]{22}$/);
  const r2 = await client()('POST', '/api/houses', NEW());
  assert.match(r2.set[0], /^perch_k=[A-Za-z0-9_-]{22}; Path=\/perch\/; Max-Age=34560000; SameSite=Lax; HttpOnly$/);
  const g = pl.g;
  assert.deepStrictEqual([g.role, g.title, g.elf, g.pace, g.year, g.start, g.end, g.have, g.host, g.t, Object.keys(g.nights).length], ['host', 'Pip’s December', 'Pip', 'mix', 2026, T0, END, ['tp', 'tape', 'tree'], { name: 'Ada' }, '1', 17]);
  assert.ok(C.isHouseId(pl.id) && pl.id !== 'A'.repeat(16) && C.isKey(g.share) && g.share !== 'k'.repeat(22));
  const s = C.state(g, T0);
  assert.ok(s.nights.every((n) => n.idea && !n.done && C.usable(C.ideaOf(n.idea), g.have)) && s.nights[16].bye && new Set(s.nights.map((n) => n.idea)).size === 17);
  assert.deepStrictEqual(await viewOf(pl), g);
  const same = await pl.host('GET', `/api/h/${pl.id}?since=${g.t}`);
  assert.deepStrictEqual(same.data, { same: true, t: g.t });
  assert.strictEqual(same.headers.get('cache-control'), 'no-store'); assert.strictEqual(same.headers.get('x-robots-tag'), 'noindex, nofollow');
  // A phone a day ahead of the server (it is already tomorrow somewhere) is fine; nothing ticked means the common things.
  const ahead = await start({ from: '2026-12-09', have: undefined, elf: '' });
  assert.deepStrictEqual([ahead.g.start, Object.keys(ahead.g.nights).length, ahead.g.have, ahead.g.title], ['2026-12-09', 16, C.cleanHave(C.COMMON), 'The elf’s December']);
  // Two plans started with the same answers are not the same plan.
  const again = await start();
  assert.notDeepStrictEqual(C.state(again.g, '').nights.map((n) => n.idea), s.nights.map((n) => n.idea));
});

test('out of season the server says so, whatever the phone claims: in July, on Christmas Day and in early November no plan starts; on Christmas Eve a plan is one night, a goodbye', async () => {
  const was = clock.now;
  try {
    for (const [now, from] of [['2026-07-04T12:00:00Z', '2026-07-04'], ['2026-12-25T09:00:00Z', '2026-12-25'], ['2026-11-10T09:00:00Z', '2026-11-10'], ['2026-07-04T12:00:00Z', T0]]) {
      clock.now = () => Date.parse(now);
      const r = await client()('POST', '/api/houses', NEW({ from }));
      assert.strictEqual(r.status, 400, `${now} ${from}`);
      assert.match(r.data.error, from === T0 ? /does not look like tonight/ : /mid-November to Christmas Eve/);
    }
    clock.now = () => Date.parse('2026-12-24T20:00:00Z');
    const eve = await start({ from: END });
    const s = C.state(eve.g, END);
    assert.deepStrictEqual([s.n, s.now.bye, s.left], [1, true, 1]);
    clock.now = () => Date.parse('2026-11-15T20:00:00Z');
    const early = await start({ from: '2026-11-15' });
    assert.strictEqual(Object.keys(early.g.nights).length, 40);
  } finally { clock.now = was; }
});

test('a week over HTTP: tonight’s idea is swapped for something quicker and ticked; the other grown-up opens the household’s link, sees it is done, picks an idea for tomorrow, writes one of their own and ticks it under their own name; the tree comes down from the list and the rest is dealt again', async () => {
  const pl = await start();
  let r = await actOn(pl, { t: 'swap', day: T0, effort: 1 });
  assert.strictEqual(r.status, 200, r.text);
  assert.strictEqual(C.state(r.data.g, T0).now.effort, 1);
  r = await actOn(pl, { t: 'done', day: T0, on: 1 });
  let s = C.state(r.data.g, T0);
  assert.deepStrictEqual([s.now.by, s.done, r.data.g.t], ['Ada', 1, '3']);
  assert.ok(Math.abs(s.now.done - NOW) < 100000, 'the server’s clock, not the page’s');
  const p = partner(pl);
  const pv = await p.get();
  assert.deepStrictEqual([pv.status, pv.data.g.role, pv.data.g.share, C.state(pv.data.g, T0).now.by], [200, 'partner', undefined, 'Ada']);
  assert.deepStrictEqual((await p.get(`?since=${pv.data.g.t}`)).data, { same: true, t: '3' });
  r = await p.act({ t: 'set', day: '2026-12-09', idea: 'tpslide' });
  assert.strictEqual(r.status, 200, r.text);
  r = await p.act({ t: 'own', day: '2026-12-10', text: 'Riding the dog' });
  r = await p.act({ t: 'lock', day: '2026-12-10', on: 1 });
  r = await p.act({ t: 'done', day: '2026-12-09', on: 1 });
  s = C.state(r.data.g, '2026-12-09');
  assert.deepStrictEqual([s.now.title, s.now.by, s.last.by, s.next.own, s.next.lock], ['Toilet-roll slide', 'Chidi', 'Ada', 'Riding the dog', true]);
  // A second tick, from the starter, changes nothing - not even the version.
  const t = r.data.g.t;
  r = await actOn(pl, { t: 'done', day: '2026-12-09', on: 1 });
  assert.deepStrictEqual([r.data.g.t, C.state(r.data.g, '2026-12-09').now.by], [t, 'Chidi']);
  // No tree after all: tick it off, deal the rest again from the 11th.
  r = await actOn(pl, { t: 'have', have: ['tp', 'tape'] });
  r = await p.act({ t: 'plan', from: '2026-12-11' });
  assert.strictEqual(r.status, 200, r.text);
  s = C.state(r.data.g, '2026-12-09');
  assert.ok(s.nights.slice(3).every((n) => n.idea && !C.ideaOf(n.idea).n.includes('tree')), 'nothing left needs the tree');
  assert.deepStrictEqual([s.nights[0].done > 0, s.nights[1].title, s.nights[2].own], [true, 'Toilet-roll slide', 'Riding the dog']);
  assert.strictEqual(new Set(s.nights.filter((n) => n.idea).map((n) => n.idea)).size, 16);
  // The starter sees all of it.
  assert.deepStrictEqual((await viewOf(pl)).nights, r.data.g.nights);
  // A partner with no name is "Someone"; a name that is not one is too.
  r = await p.act({ t: 'done', day: '2026-12-10', on: 1 }, `<b>${AT}`);
  assert.strictEqual(C.state(r.data.g, '').nights[2].by, 'Someone');
});

test('the household’s link opens the plan and its nights - never its details, its link or deleting it; no key, a wrong key and the starter’s cookie alone all get the same 404; a replaced link stops at once', async () => {
  const pl = await start();
  const p = partner(pl);
  for (const action of [{ t: 'details', elf: 'Hacked', title: 'x', pace: 'big' }, { t: 'relink' }]) {
    const r = await p.act(action);
    assert.deepStrictEqual([r.status, r.data.error], [403, 'Only whoever started the plan can do that.']);
  }
  assert.strictEqual((await p.c('DELETE', `/api/s/${pl.id}`, undefined, { 'X-Perch-Link': pl.g.share })).status, 404, 'there is no such route');
  assert.strictEqual((await p.c('GET', `/api/h/${pl.id}`)).status, 404, 'the link key is not the starter’s key');
  for (const h of [{}, { 'X-Perch-Link': 'w'.repeat(22) }, { 'X-Perch-Link': 'short' }, { 'X-Perch-Link': `${pl.g.share}x` }]) {
    const r = await client()('GET', `/api/s/${pl.id}`, undefined, h);
    assert.deepStrictEqual([r.status, r.data], [404, { error: GONE, code: 'gone' }], JSON.stringify(h));
  }
  assert.strictEqual((await pl.host('GET', `/api/s/${pl.id}`)).status, 404, 'the starter’s cookie does not open the link route');
  assert.strictEqual((await client()('GET', `/api/s/${pl.id}?k=${pl.g.share}`)).status, 404, 'the key is never read from the address');
  const r = await actOn(pl, { t: 'relink' });
  assert.ok(C.isKey(r.data.g.share) && r.data.g.share !== pl.g.share);
  assert.strictEqual((await p.get()).status, 404, 'the old link stopped');
  assert.strictEqual((await partner(pl, r.data.g).get()).status, 200);
  assert.strictEqual((await viewOf(pl)).elf, 'Pip');
});

test('many taps at once: twenty phones ticking tonight record it once, under one name; twenty swaps at once leave one idea on the night and nothing twice in the plan', async () => {
  const pl = await start({ have: ALL });
  const phones = Array.from({ length: 20 }, (_, i) => partner(pl, null, `P${'abcdefghijklmnopqrst'[i]}`));
  const rs = await Promise.all(phones.map((p, i) => p.act({ t: 'done', day: T0, on: 1 }, `Parent${'abcdefghijklmnopqrst'[i]}`)));
  assert.ok(rs.every((r) => r.status === 200));
  let g = await viewOf(pl);
  assert.strictEqual(g.t, '2', 'one write');
  const by = g.nights.d20261208.by;
  assert.ok(rs.every((r) => r.data.g.nights.d20261208.by === by), 'everyone is told the same name');
  const sw = await Promise.all(phones.map((p) => p.act({ t: 'swap', day: '2026-12-12' })));
  assert.ok(sw.every((r) => r.status === 200));
  g = await viewOf(pl);
  assert.strictEqual(g.t, '22', 'every swap was decided on the plan as it then stood');
  const got = C.state(g, '').nights.map((n) => n.idea);
  assert.strictEqual(new Set(got).size, 17);
});

test('only whoever started it runs it: a stranger - with no cookie, another plan’s cookie or a made-up one - gets the same 404 for reading, changing and deleting', async () => {
  const pl = await start(), other = await start();
  const made = client(); made.cookies.perch_k = 'k'.repeat(22);
  for (const c of [client(), other.host, made]) {
    for (const [m, u, body] of [['GET', `/api/h/${pl.id}`], ['POST', `/api/h/${pl.id}/act`, { action: { t: 'swap', day: T0 } }], ['DELETE', `/api/h/${pl.id}`]]) {
      const r = await c(m, u, body);
      assert.deepStrictEqual([r.status, r.data], [404, { error: GONE, code: 'gone' }], `${m} ${u}`);
    }
  }
  assert.strictEqual((await viewOf(pl)).t, '1');
});

test('the same 404, word for word, for an id that never was, a malformed one, one that is not yours and one that expired - and the read that finds an expired one deletes it; the starter deletes one at once and the link dies with it', async () => {
  const pl = await start(), c = client();
  for (const id of ['AAAAbbbbCCCCdddd', 'short', '__proto__', 'a'.repeat(200), pl.id]) {
    const r = await c('GET', `/api/h/${encodeURIComponent(id)}`);
    assert.deepStrictEqual([r.status, r.data], [404, { error: GONE, code: 'gone' }], id);
  }
  const old = await start();
  const p = partner(old);
  const doc = await store.get('houses', old.id);
  const { id: _id, ...body } = doc;
  await store.set('houses', old.id, { ...body, updatedAt: new Date(NOW - 61 * DAY).toISOString() });
  const gone = await p.get();
  assert.deepStrictEqual([gone.status, gone.data.error], [404, GONE]);
  assert.strictEqual(await store.get('houses', old.id), null, 'the read that found it deleted it');
  assert.strictEqual((await old.host('GET', `/api/h/${old.id}`)).status, 404);
  const fresh = await start();
  const d2 = await store.get('houses', fresh.id);
  const { id: _i2, ...b2 } = d2;
  await store.set('houses', fresh.id, { ...b2, updatedAt: new Date(NOW - 59 * DAY).toISOString() });
  assert.strictEqual((await fresh.host('GET', `/api/h/${fresh.id}`)).status, 200);
  const p2 = partner(pl);
  assert.deepStrictEqual((await pl.host('DELETE', `/api/h/${pl.id}`)).data, { ok: true });
  assert.deepStrictEqual([(await pl.host('GET', `/api/h/${pl.id}`)).status, (await p2.get()).status], [404, 404]);
});

test('the limiters: thirty distinct wrong ids or links and an address waits, even with the right one (the same dead id over and over is not guessing); ten new plans an address an hour', async () => {
  const pl = await start();
  const ip = '198.51.100.7', c = client(ip);
  for (let i = 0; i < 40; i++) assert.strictEqual((await c('GET', '/api/h/AAAAbbbbCCCCdddd')).status, 404, 'the same dead id is not guessing');
  for (let i = 0; i < LIMITS.missesPerIp - 1; i++) {
    const r = await c('GET', `/api/s/${pl.id}`, undefined, { 'X-Perch-Link': `${String(i).padStart(4, '0')}${'A'.repeat(18)}` });
    assert.strictEqual(r.status, 404, String(i));
  }
  const blocked = await c('GET', `/api/s/${pl.id}`, undefined, { 'X-Perch-Link': pl.g.share });
  assert.deepStrictEqual([blocked.status, blocked.data.error], [429, 'Too many wrong links from here. Try again in a few minutes.']);
  assert.strictEqual((await partner(pl).get()).status, 200, 'another address is not held up');
  const maker = client('198.51.100.8');
  for (let i = 0; i < LIMITS.housesPerIp; i++) assert.strictEqual((await maker('POST', '/api/houses', NEW())).status, 200);
  const eleventh = await maker('POST', '/api/houses', NEW());
  assert.deepStrictEqual([eleventh.status, eleventh.data.error], [429, 'That’s 10 plans from here this hour. Try again later.']);
  assert.deepStrictEqual([LIMITS.writesPerHouse, LIMITS.writesPerIp, LIMITS.kept], [400, 900, 30]);
});

test('hostile input: a huge body is a 413, broken JSON a 400, markup never comes back, and days or ideas that look like object keys are just refused', async () => {
  const pl = await start();
  const big = await actOn(pl, { t: 'own', day: T0, text: 'x'.repeat(40000) });
  assert.deepStrictEqual([big.status, big.data.error], [413, 'That is too much to send at once.']);
  const broken = await pl.host('POST', `/api/h/${pl.id}/act`, '{"action": ');
  assert.deepStrictEqual([broken.status, broken.data.error], [400, 'That request could not be read.']);
  for (const action of [null, 'plan', 7, [], { t: '__proto__' }, { t: 'constructor' }, { t: 'done', day: '__proto__', on: 1 }, { t: 'set', day: T0, idea: 'constructor' }, { t: 'set', day: 'constructor', idea: 'fridge' }, { t: 'swap', day: T0, effort: '1' }, { t: 'swap', day: { length: 10 } }, { t: 'have', have: { length: 3 } }, { t: 'plan', from: ['2026-12-08'] }, { t: 'own', day: T0, text: { toString: 1 } }, { t: 'own', day: T0, text: '<img src=x onerror=alert(1)>' }, { t: 'details', elf: '<script>alert(1)</script>' }, { t: 'details', title: `write to pip${AT}example.com` }]) {
    const r = await actOn(pl, action);
    assert.ok(r.status === 400 || r.status === 404, `${JSON.stringify(action)} -> ${r.status}`);
  }
  let r = await actOn(pl, { t: 'have', have: ['__proto__', 'constructor', 'tree', 'tree'] });
  assert.deepStrictEqual([r.status, r.data.g.have], [200, ['tree']]);
  r = await actOn(pl, { t: 'details', elf: `Zo${RLO}e${ZW}`, title: '', pace: 'toString' });
  assert.deepStrictEqual([r.status, r.data.g.elf, r.data.g.title, r.data.g.pace], [200, 'Zoe', 'Zoe’s December', 'mix']);
  assert.ok(!JSON.stringify(await viewOf(pl)).includes('<'));
  assert.strictEqual((await viewOf(pl)).t, '3', 'nothing refused was half-written');
  assert.deepStrictEqual({}.polluted, undefined);
});

test('signed in (free): the starter keeps a plan on their account and opens it as the starter on another phone; nothing is filed under the account id or the email', async () => {
  const pl = await start();
  await register('ada', pl.host);
  assert.deepStrictEqual((await pl.host('GET', '/api/me')).data, { signedIn: true, email: mail('ada'), keep: true });
  assert.deepStrictEqual((await pl.host('POST', `/api/h/${pl.id}/keep`, {})).data, { ok: true });
  const phone2 = client();
  assert.strictEqual((await phone2('POST', '/api/auth/login', { email: mail('ada'), password: 'a long enough password' })).status, 200);
  assert.deepStrictEqual((await phone2('GET', '/api/mine')).data.list.map((x) => [x.id, x.title]), [[pl.id, 'Pip’s December']]);
  const g = (await phone2('GET', `/api/h/${pl.id}`)).data.g;
  assert.strictEqual(g.role, 'host');
  assert.strictEqual(g.t, pl.g.t, 'keeping it changed nothing anyone is shown');
  assert.strictEqual((await phone2('POST', `/api/h/${pl.id}/act`, { action: { t: 'details', elf: 'Snowy', title: '', pace: 'easy' } })).status, 200);
  const eve = await register('eve');
  assert.strictEqual((await eve('GET', `/api/h/${pl.id}`)).status, 404);
  assert.strictEqual((await eve('POST', `/api/h/${pl.id}/keep`, {})).status, 404);
  assert.deepStrictEqual((await eve('GET', '/api/mine')).data.list, []);
  const dump = store._dump();
  assert.ok(!dump.includes(mail('ada')) && !dump.includes('ada%40') && !dump.includes(Buffer.from(mail('ada')).toString('base64url')), 'the email (or the id made from it) is in the app’s own store');
  assert.deepStrictEqual((await phone2('DELETE', `/api/mine/${pl.id}`)).data, { ok: true });
  assert.deepStrictEqual((await phone2('GET', '/api/mine')).data.list, []);
  assert.strictEqual((await phone2('DELETE', '/api/mine/nope')).status, 400);
  await pl.host('POST', `/api/h/${pl.id}/keep`, {});
  await pl.host('DELETE', `/api/h/${pl.id}`);
  assert.deepStrictEqual((await pl.host('GET', '/api/mine')).data.list, []);
});

test('what the store holds: houses and the accounts’ lists of them - and in them no browser key, no account id, no email address and nothing about a child; the accounts live in the shared identity store', async () => {
  const pl = await start();
  await register('host2', pl.host);
  await pl.host('POST', `/api/h/${pl.id}/keep`, {});
  await actOn(pl, { t: 'done', day: T0, on: 1 });
  await actOn(pl, { t: 'lock', day: '2026-12-09', on: 1 });
  await actOn(pl, { t: 'own', day: '2026-12-10', text: 'On the cat' });
  const all = JSON.parse(store._dump());
  assert.deepStrictEqual(all.map((c) => c[0]).sort(), ['houses', 'mine']);
  const dump = store._dump();
  assert.ok(!dump.includes(pl.host.cookies.perch_k), 'a browser key is stored');
  assert.ok(!dump.includes(AT) && !dump.includes('example.com'));
  const doc = await store.get('houses', pl.id);
  assert.deepStrictEqual(Object.keys(doc).sort(), ['createdAt', 'elf', 'end', 'have', 'host', 'id', 'nights', 'pace', 'share', 'start', 'title', 'updatedAt', 'v', 'year']);
  assert.deepStrictEqual(Object.keys(doc.host).sort(), ['keyHash', 'name', 'owner']);
  assert.strictEqual(doc.host.keyHash, G.tagOf(pl.host.cookies.perch_k, pl.id));
  assert.notStrictEqual(G.tagOf(pl.host.cookies.perch_k, 'AAAAbbbbCCCCdddd'), doc.host.keyHash, 'a different hash in every house');
  assert.ok(Object.keys(doc.nights).every(C.isNightKey));
  for (const n of Object.values(doc.nights)) assert.ok(Object.keys(n).every((k) => ['idea', 'own', 'lock', 'done', 'by'].includes(k)), Object.keys(n).join(' '));
  const mineDocs = all.find((c) => c[0] === 'mine')[1].map((x) => x[1]);
  assert.deepStrictEqual(Object.keys(mineDocs.find((x) => x.s && x.s[pl.id])).sort(), ['owner', 's', 'updatedAt']);
  assert.ok(identityStore);
});

/* ---------------- run ---------------- */

(async () => {
  const hostApp = express();
  hostApp.set('trust proxy', 1);
  hostApp.use('/perch', app);
  const server = http.createServer(hostApp).listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/perch`;
  let failed = 0;
  for (const t of tests) {
    try { await t.fn(); console.log(`  ok  ${t.name}`); } catch (err) { failed++; console.log(`  FAIL ${t.name}\n       ${err.stack.split('\n').slice(0, 8).join('\n       ')}`); }
  }
  server.close();
  console.log(`\n${tests.length - failed}/${tests.length} passed`);
  process.exit(failed ? 1 : 0);
})();
