// The rules first (text, codes, what a swap may hold, the game - turns,
// steals, locks, the last trade - who may tap for whom, the organizer's
// door, what anyone does for themselves, playing apart, what each phone is
// shown, the words, the examples, the storage module), then the look, the
// page's promises and the copy, then end to end against the memory store:
//   YOINK_MEMORY=1 node test/run.js   (or `npm test`)
//
// The HTTP half drives the real Express app mounted under /yoink, the way
// the lab mounts it, so the key cookie's path, the parser and the limiters
// run as deployed. Every name here is made up; phone numbers are built from
// pieces so no file carries one.

const assert = require('assert');
const fs = require('fs');
const http = require('http');
const path = require('path');
const { spawnSync } = require('child_process');
const express = require('express');

if (process.env.YOINK_MEMORY !== '1') {
  console.error('run with YOINK_MEMORY=1');
  process.exit(1);
}

const { app, store, identityStore, LIMITS } = require('../server');
const C = require('../public/yoink-core');
const D = require('../public/demo');
const S = require('../public/yoink-store');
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

/* A swap built by hand for the rules. Players are P1..Pn in listed order,
 * with ids p00001.. so a turn is easy to read. */
const NOW = Date.parse('2026-12-01T15:00:00Z');
const pid = (i) => `p${String(i).padStart(5, '0')}`;
const HOST = { role: 'host', tag: 'seat', name: 'Ana', pid: '' };
const TAG = (n) => `tag${String(n).padStart(3, '0')}${'x'.repeat(26)}`;
const MEM = (n, name, p) => ({ role: 'member', tag: TAG(n), name: name || 'Priya', pid: p || '' });
function swap(n, over) {
  let doc = { id: 'AAAAbbbbCCCCdddd', code: 'MAPLE2', title: 'Office Swap', note: '$20', where: 'room', steals: 3, finale: true, open: false, signup: true, v: 1, host: { name: 'Ana', keyHash: 'h' }, players: {}, members: {}, gifts: {}, started: 0, order: [], wrap: [], log: [], updatedAt: new Date(NOW).toISOString(), ...(over || {}) };
  if (n) doc = C.patch(doc, C.act(doc, { t: 'addplayers', names: Array.from({ length: n }, (_x, i) => `P${i + 1}`) }, { now: NOW, ids: Array.from({ length: n }, (_x, i) => pid(i + 1)) }));
  return doc;
}
const begin = (doc, seed, rand) => C.patch(doc, C.act(doc, { t: 'start', seed: seed || 'listed' }, { now: NOW + 1, rand: rand || ((n) => n - 1) }));
const started = (n, over) => begin(swap(n, over));
const go = (doc, b, who) => C.patch(doc, C.play(doc, b, who || HOST, { now: NOW + 100 + doc.log.length }));
const open = (doc, what) => go(doc, { t: 'open', what: what || `Gift ${C.state(doc).gifts.length + 1}` });
const steal = (doc, g) => go(doc, { t: 'steal', g });
const actor = (doc) => C.nameOf(doc, C.state(doc).actor);
const holds = (doc) => { const s = C.state(doc); return Object.fromEntries(s.order.filter((id) => s.held[id]).map((id) => [C.nameOf(doc, id), s.held[id]])); };
/* Apart: everyone wraps "Thing <n>", and the numbers are a fixed rotation
 * (gift n was brought by player n+1, the last by player 1). */
function apart(n, over) {
  let doc = swap(n, { where: 'remote', ...(over || {}) });
  for (let i = 1; i <= n; i++) doc = C.patch(doc, C.act(doc, { t: 'wrapfor', id: pid(i), what: `Thing ${i}` }, { now: NOW }));
  doc = C.patch(doc, C.act(doc, { t: 'start', seed: 'listed' }, { now: NOW + 1, rand: () => 0 }));
  return doc;
}

/* ================================================================== *
 * The rules
 * ================================================================== */

test('text: cleaned to one line and a length; a first name is letters only; what a gift is may be anything short; an email address, a link, a phone number and markup are refused with a reason', () => {
  assert.strictEqual(C.line('  a \n b\t c  ', 20), 'a b c');
  assert.strictEqual(C.line(`a${ZW}b${RLO}c`, 20), 'abc');
  assert.strictEqual(C.line('<b>hi</b> there', 20), 'hi there');
  assert.strictEqual(Array.from(C.line('x'.repeat(500), 60)).length, 60);
  assert.strictEqual(C.cleanName('  maya  '), 'maya');
  assert.strictEqual(C.cleanName('Maya 2 <script>'), 'Maya');
  assert.strictEqual(C.cleanName('12345'), '');
  assert.strictEqual(C.cleanName('x'.repeat(50)).length, C.LIMITS.name);
  assert.strictEqual(C.cleanPlayer('Grandpa Joe'), 'Grandpa Joe');
  assert.strictEqual(C.cleanPlayer(' -- '), '');
  assert.strictEqual(Array.from(C.cleanPlayer('y'.repeat(90))).length, C.LIMITS.player);
  assert.strictEqual(C.cleanWhat('  A waffle   iron (2-slice) '), 'A waffle iron (2-slice)');
  assert.strictEqual(C.cleanWhat('Hot sauce, 3 kinds - $20!'), 'Hot sauce, 3 kinds - $20!');
  assert.strictEqual(Array.from(C.cleanWhat('z'.repeat(90))).length, C.LIMITS.what);
  throwsWith(() => C.cleanWhat('   '), 400, /Say what it is/);
  for (const bad of [`sam${AT}example.com`, `sam${FW_AT}example.com`, 'see https://example.com', 'www.example.com', PHONE, `call ${PHONE.replace(/ /g, '-')}`]) {
    assert.ok(C.refuse(bad), bad);
    throwsWith(() => C.cleanPlayer(bad), 400);
    throwsWith(() => C.cleanWhat(bad), 400, /^The gift: /);
    throwsWith(() => C.field(bad, 60, 'The name'), 400, /^The name: /);
  }
  throwsWith(() => C.cleanWhat('<img src=x>'), 400, /markup/);
  assert.strictEqual(C.refuse('A 1,000-piece jigsaw, $20'), '');
  assert.strictEqual(C.esc(`<a href="x">'&`), '&lt;a href=&quot;x&quot;&gt;&#39;&amp;');
  assert.strictEqual(C.plural(1, 'gift'), '1 gift'); assert.strictEqual(C.plural(3, 'gift'), '3 gifts');
  assert.strictEqual(C.initials('Grandpa Joe'), 'GJ'); assert.strictEqual(C.initials('Maya'), 'MA');
  assert.strictEqual(C.list(['A']), 'A'); assert.strictEqual(C.list(['A', 'B', 'C']), 'A, B and C');
  assert.deepStrictEqual([C.inline('A waffle iron'), C.inline('The Big Mug'), C.inline('Apples'), C.bare('A waffle iron'), C.bare('an umbrella'), C.bare('Anchovies')], ['a waffle iron', 'the Big Mug', 'Apples', 'waffle iron', 'umbrella', 'Anchovies']);
  assert.deepStrictEqual([C.times(1), C.times(2), C.times(3)], ['once', 'twice', '3 times']);
});

test('codes and ids: six characters open a swap; no 0, O, 1 or I; typed any way they read the same; a gift id is g<number>', () => {
  assert.ok(!/[01OI]/.test(C.CODE_ALPHABET)); assert.strictEqual(C.CODE_ALPHABET.length, 32);
  assert.strictEqual(C.normalizeCode(' elf-246 '), 'ELF246');
  assert.ok(C.isCode('ELF246')); assert.ok(!C.isCode('ELF24')); assert.ok(!C.isCode('ELF240')); assert.ok(!C.isCode(null));
  assert.strictEqual(C.formatCode('elf246'), 'ELF-246');
  for (let i = 0; i < 50; i++) { assert.ok(C.isCode(G.newCode())); assert.ok(C.isGid(G.newGid())); assert.ok(C.isId(C.newId(G.rand, 8, 'p'))); }
  assert.ok(C.isTag(G.tagOf(G.newKey(), G.newGid())));
  assert.notStrictEqual(G.tagOf('k'.repeat(22), 'a'.repeat(16)), G.tagOf('k'.repeat(22), 'b'.repeat(16)), 'a different tag in every swap');
  for (const ok of ['g1', 'g9', 'g40']) assert.ok(C.isGift(ok), ok);
  for (const bad of ['g0', 'g', 'g100', 'G1', 'g1.what', '__proto__', 'constructor', '', null, 7]) assert.ok(!C.isGift(bad), String(bad));
  assert.strictEqual(C.intIn('7', 1, 8, null), 7); assert.strictEqual(C.intIn('07x', 1, 8, null), null); assert.strictEqual(C.intIn(9, 1, 8, 1), 1); assert.strictEqual(C.intIn(1.5, 1, 8, 1), 1);
});

test('a swap’s details: a name is needed; in one room or apart; 1 to 5 steals before a gift locks (3 unless said); refused with a reason, never quietly changed', () => {
  assert.deepStrictEqual(C.cleanSwap({ title: ' Office  Swap ' }), { title: 'Office Swap', note: '', where: 'room', steals: 3, finale: true, open: false, signup: true });
  assert.deepStrictEqual(C.cleanSwap({ title: 'x', note: '$20 limit', where: 'remote', steals: '2', finale: false, open: true, signup: false }), { title: 'x', note: '$20 limit', where: 'remote', steals: 2, finale: false, open: true, signup: false });
  throwsWith(() => C.cleanSwap({}), 400, /name/);
  throwsWith(() => C.cleanSwap({ title: 'x', where: 'zoom' }), 400, /in one room/);
  for (const t of [0, 6, -1, 1.5, 'two', null]) throwsWith(() => C.cleanSwap({ title: 'x', steals: t }), 400, /Steals/);
  throwsWith(() => C.cleanSwap({ title: `mail me ${AT} home` }), 400);
  throwsWith(() => C.cleanSwap({ title: 'x', note: 'http://x.example' }), 400, /The line about the gifts: No links/);
  assert.strictEqual(C.cleanSwap({ title: 'x', open: 'yes' }).open, false, 'tapping for others is off unless it is exactly true');
  const old = swap(3, { updatedAt: new Date(NOW - 31 * 86400000).toISOString() });
  assert.ok(C.expired(old, NOW)); assert.ok(!C.expired(swap(3), NOW + 29 * 86400000)); assert.ok(C.expired({}, NOW), 'no date fails closed');
});

test('a turn: the first player can only open; after that whoever is up opens or steals; a turn ends when a gift is opened; every size from 3 to 40 ends with one gift each', () => {
  let d = started(4);
  let s = C.state(d);
  assert.deepStrictEqual([s.phase, s.n, s.left, s.turn, actor(d), C.stealable(s, s.actor).length], ['live', 4, 4, 0, 'P1', 0]);
  throwsWith(() => steal(d, 'g1'), 404, /isn’t in this swap/);
  d = open(d, 'Socks');
  assert.deepStrictEqual([actor(d), holds(d), C.state(d).left, C.state(d).turn], ['P2', { P1: 'g1' }, 3, 1]);
  d = open(d, 'Mug'); d = open(d, 'Candle');
  assert.deepStrictEqual([actor(d), holds(d)], ['P4', { P1: 'g1', P2: 'g2', P3: 'g3' }]);
  throwsWith(() => go(d, { t: 'open', what: '' }), 400, /Say what it is/);
  throwsWith(() => go(d, { t: 'dance' }), 400);
  throwsWith(() => go(d, { t: 'swap', g: 'g1' }), 409, /Open a gift, or steal one/);
  throwsWith(() => go(d, { t: 'keep' }), 409);
  for (let n = 3; n <= 40; n++) {
    let x = started(n);
    for (let i = 0; i < n; i++) { assert.strictEqual(actor(x), `P${i + 1}`); x = open(x); }
    const st = C.state(x);
    assert.deepStrictEqual([st.phase, st.left, st.gifts.length, Object.keys(st.held).length, st.steals], ['finale', 0, n, n, 0], `${n} players`);
    assert.strictEqual(new Set(Object.values(st.held)).size, n, 'one gift each');
    x = go(x, { t: 'keep' });
    assert.strictEqual(C.state(x).phase, 'done');
    throwsWith(() => open(x), 409, /over/);
  }
});

test('a steal: whoever is stolen from goes at once; a gift cannot change hands twice in one turn (so never straight back); nobody ever holds two; the turn still ends on an open and the order carries on', () => {
  let d = started(5);
  d = open(d, 'Socks'); d = open(d, 'Mug');        // P1: g1, P2: g2; P3 up
  d = steal(d, 'g1');                               // P3 takes Socks from P1
  let s = C.state(d);
  assert.deepStrictEqual([actor(d), C.nameOf(d, s.robbedBy), s.robbedOf, holds(d), s.turn], ['P1', 'P3', 'g1', { P2: 'g2', P3: 'g1' }, 2]);
  throwsWith(() => steal(d, 'g1'), 409, /already changed hands this turn/);
  assert.deepStrictEqual(C.stealable(s, s.actor).map((g) => g.id), ['g2']);
  d = steal(d, 'g2');                               // P1 takes Mug from P2
  assert.deepStrictEqual([actor(d), holds(d)], ['P2', { P1: 'g2', P3: 'g1' }]);
  throwsWith(() => steal(d, 'g2'), 409, /already changed hands/);
  throwsWith(() => steal(d, 'g1'), 409, /already changed hands/);
  assert.deepStrictEqual(C.stealable(C.state(d), C.state(d).actor), [], 'nothing left to steal: P2 must open');
  d = open(d, 'Candle');                            // the turn ends; P4 is next, not P3
  s = C.state(d);
  assert.deepStrictEqual([actor(d), s.turn, s.robbedBy, s.moved, holds(d)], ['P4', 3, null, {}, { P1: 'g2', P2: 'g3', P3: 'g1' }]);
  d = steal(d, 'g1');                               // a new turn: Socks can move again
  assert.deepStrictEqual([actor(d), C.state(d).byId.g1.steals], ['P3', 2]);
  throwsWith(() => steal(d, 'g9'), 404);
  throwsWith(() => go(d, { t: 'steal', g: 'constructor' }), 404);
  // Nobody can be made to hold two, and a gift is never lost: checked over
  // 300 random games of every size.
  let seed = 7; const rnd = (n) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
  for (let game = 0; game < 300; game++) {
    const n = 3 + rnd(10);
    let x = started(n, { steals: 1 + rnd(5), finale: rnd(2) === 1 });
    for (let guard = 0; guard < 400; guard++) {
      const st = C.state(x);
      if (st.phase === 'done') break;
      const opts = C.stealable(st, st.actor);
      if (st.phase === 'finale') x = rnd(2) && opts.length ? go(x, { t: 'swap', g: opts[rnd(opts.length)].id }) : go(x, { t: 'keep' });
      else x = opts.length && rnd(3) ? steal(x, opts[rnd(opts.length)].id) : open(x);
      const after = C.state(x);
      assert.strictEqual(new Set(Object.values(after.held)).size, Object.keys(after.held).length, 'two players hold one gift');
      assert.strictEqual(Object.keys(after.held).length, after.gifts.length, 'every opened gift is with exactly one player');
      for (const g of after.gifts) { assert.strictEqual(after.held[g.holder], g.id); assert.ok(g.steals <= after.max); assert.strictEqual(g.locked, g.steals >= after.max); }
    }
    const end = C.state(x);
    assert.deepStrictEqual([end.phase, Object.keys(end.held).length, end.gifts.length], ['done', n, n], `game ${game}`);
  }
});

test('a lock: a gift stolen as many times as the swap allows stays where it is - for a steal and for the last trade; one steal is enough when the swap says so', () => {
  let d = started(5, { steals: 2 });
  d = open(d, 'Socks');                 // P1 g1
  d = steal(d, 'g1'); d = open(d, 'Mug');       // P2 takes g1 (1); P1 opens g2
  d = steal(d, 'g1'); d = open(d, 'Candle');    // P3 takes g1 (2: locked); P2 opens g3
  let s = C.state(d);
  assert.deepStrictEqual([s.byId.g1.steals, s.byId.g1.locked, C.nameOf(d, s.byId.g1.holder), actor(d)], [2, true, 'P3', 'P4']);
  throwsWith(() => steal(d, 'g1'), 409, /Socks is locked - it stays with P3\./);
  assert.ok(!C.stealable(s, s.actor).some((g) => g.id === 'g1'));
  assert.strictEqual(C.giftLine(s.byId.g1, 2), 'Locked - stolen twice');
  assert.strictEqual(C.giftLine(s.byId.g2, 2), 'Not stolen yet');
  d = steal(d, 'g2');                   // P4 takes Mug from P1 (1)
  assert.strictEqual(C.giftLine(C.state(d).byId.g2, 2), 'Stolen once - once more and it locks');
  assert.strictEqual(C.giftLine({ steals: 1, locked: false }, 3), 'Stolen once - 2 more and it locks');
  d = open(d, 'Book'); d = open(d, 'Pan');      // P1 g4; P5 g5 -> the last trade
  s = C.state(d);
  assert.deepStrictEqual([s.phase, actor(d)], ['finale', 'P1']);
  throwsWith(() => go(d, { t: 'swap', g: 'g1' }), 409, /locked/);
  const one = started(3, { steals: 1 });
  const x = steal(open(one, 'Socks'), 'g1');
  assert.strictEqual(C.state(x).byId.g1.locked, true);
});

test('the last trade: once every gift is open the first player may trade for any gift that is not locked, or keep theirs - and that ends it; no trade when it is switched off, when theirs is locked or when nothing is free', () => {
  let d = started(3);
  d = open(d, 'Socks'); d = open(d, 'Mug'); d = open(d, 'Candle');
  let s = C.state(d);
  assert.deepStrictEqual([s.phase, actor(d), C.stealable(s, s.actor).map((g) => g.id)], ['finale', 'P1', ['g2', 'g3']]);
  throwsWith(() => open(d), 409, /Every gift is open/);
  throwsWith(() => steal(d, 'g2'), 409, /Every gift is open/);
  throwsWith(() => go(d, { t: 'swap', g: 'g1' }), 409, /already theirs/);
  const traded = go(d, { t: 'swap', g: 'g3' });
  s = C.state(traded);
  assert.deepStrictEqual([s.phase, s.actor, holds(traded), s.steals], ['done', null, { P1: 'g3', P2: 'g2', P3: 'g1' }, 1]);
  assert.strictEqual(C.moveLine(traded, s, s.moves[s.moves.length - 1]), 'P1 traded Socks for P3’s Candle');
  const kept = go(d, { t: 'keep' });
  assert.deepStrictEqual([C.state(kept).phase, holds(kept)], ['done', { P1: 'g1', P2: 'g2', P3: 'g3' }]);
  assert.strictEqual(C.moveLine(kept, C.state(kept), C.state(kept).moves[3]), 'P1 kept Socks');
  // Switched off: the last open ends it.
  let off = started(3, { finale: false });
  off = open(open(open(off)));
  assert.strictEqual(C.state(off).phase, 'done');
  // The first player's own gift is locked: nothing to trade with.
  let lk = started(3, { steals: 1 });
  lk = open(lk, 'Socks'); lk = open(lk, 'Mug');   // P1 g1, P2 g2; P3 up
  lk = steal(lk, 'g2'); lk = steal(lk, 'g1');     // P3 takes g2 (locked); P2 takes g1 (locked); P1 up
  lk = open(lk, 'Candle');
  assert.deepStrictEqual([C.state(lk).phase, C.state(lk).gifts.filter((g) => g.locked).length], ['done', 2]);
});

test('who may tap: the organizer for anyone; a player only on their own go; anyone at all only when the swap says so; a tap made on a stale screen is refused, not played for the next person', () => {
  let d = started(3);
  d.members = { [TAG(1)]: { name: 'Priya', ts: 1, pid: pid(1) }, [TAG(2)]: { name: 'Omar', ts: 2, pid: pid(2) }, [TAG(3)]: { name: 'Watcher', ts: 3 } };
  const p1 = MEM(1, 'Priya', pid(1)), p2 = MEM(2, 'Omar', pid(2)), watcher = MEM(3, 'Watcher');
  const st0 = C.state(d);
  assert.deepStrictEqual([C.mayPlay(d, st0, HOST), C.mayPlay(d, st0, p1), C.mayPlay(d, st0, p2), C.mayPlay(d, st0, watcher), C.mayPlay(d, st0, null)], [true, true, false, false, false]);
  throwsWith(() => go(d, { t: 'open', what: 'Socks' }, p2), 403, /It’s P1’s turn - only their phone or the organizer can tap for them\./);
  throwsWith(() => go(d, { t: 'open', what: 'Socks' }, watcher), 403);
  d = go(d, { t: 'open', what: 'Socks' }, p1);
  assert.deepStrictEqual([d.log[0].p, d.log[0].by, d.log[0].at > 0], [pid(1), 'Priya', true]);
  throwsWith(() => go(d, { t: 'open', what: 'Again' }, p1), 403, /P2’s turn/);
  // The move is always made FOR whoever is up - a phone cannot name anyone else.
  d = go(d, { t: 'steal', g: 'g1', p: pid(3), by: 'Mallory', at: 1 }, p2);
  assert.deepStrictEqual([d.log[1].p, d.log[1].by, Object.keys(d.log[1]).sort()], [pid(2), 'Omar', ['at', 'by', 'g', 'p', 't']]);
  // The organizer taps for P1, who has no gift now.
  d = go(d, { t: 'open', what: 'Mug' }, HOST);
  assert.deepStrictEqual([d.log[2].p, d.log[2].by], [pid(1), 'Ana']);
  // Open to everyone.
  const openDoc = { ...d, open: true };
  assert.ok(C.mayPlay(openDoc, C.state(openDoc), watcher));
  assert.strictEqual(go(openDoc, { t: 'open', what: 'Candle' }, watcher).log[3].by, 'Watcher');
  // `k`: how many moves the phone had seen.
  throwsWith(() => go(d, { t: 'open', what: 'Candle', k: 2 }), 409, /Something just changed - look again\./);
  throwsWith(() => go(d, { t: 'open', what: 'Candle', k: 'x' }), 409);
  assert.strictEqual(go(d, { t: 'open', what: 'Candle', k: 3 }).log.length, 4);
  throwsWith(() => C.play(swap(3), { t: 'open', what: 'x' }, HOST, { now: 1 }), 409, /hasn’t started/);
});

test('nothing derived is stored, and a stored move the rules would refuse is skipped, never obeyed: junk in the log changes nothing', () => {
  let d = started(3);
  d = open(d, 'Socks'); d = open(d, 'Mug');
  assert.deepStrictEqual(Object.keys(d).sort(), ['code', 'finale', 'gifts', 'host', 'id', 'log', 'members', 'note', 'open', 'order', 'players', 'signup', 'started', 'steals', 'title', 'updatedAt', 'v', 'where', 'wrap']);
  const clean = JSON.stringify(holds(d));
  const junk = { ...d, log: [null, 7, { t: 'open' }, { t: 'steal', p: pid(3), g: 'g9' }, d.log[0], { t: 'steal', p: pid(3), g: 'g1' }, { t: 'open', p: 'nobody1', what: 'x' }, d.log[1], { t: 'open', p: pid(1), what: 'Twice' }, { t: 'keep', p: pid(3) }, { t: 'open', p: pid(2), what: '<b>x</b>' }] };
  // What survives: P1 opens, (P3 steals g1 is out of turn: skipped), P2 opens.
  assert.strictEqual(JSON.stringify(holds(junk)), clean);
  assert.strictEqual(C.state(junk).moves.length, 2);
  assert.strictEqual(C.logOf(junk).length, 8, 'shapeless entries are dropped on read');
  assert.ok(!JSON.stringify(C.view(junk, HOST)).includes('<'));
  assert.deepStrictEqual(C.cleanMove({ t: 'steal', p: pid(1), g: 'g2', at: 5, by: 'A', extra: 1 }), { t: 'steal', p: pid(1), g: 'g2', at: 5, by: 'A' });
  assert.strictEqual(C.cleanMove({ t: 'steal', p: pid(1), g: '__proto__' }), null);
  // A log that is not a list, an order naming nobody.
  assert.strictEqual(C.state({ ...d, log: 'x' }).moves.length, 0);
  assert.strictEqual(C.state({ ...d, order: ['zzz', 5] }).phase, 'setup');
  assert.strictEqual(C.maxSteals({ steals: 99 }), 3);
});

test('the organizer’s one door: details (the rules are fixed once it starts), players added (a clash, a full swap and a bad name refuse the lot), renamed, removed; the start needs three and takes the dice it is handed; the last move taken back; starting over; a phone removed', () => {
  let d = swap(0);
  throwsWith(() => C.act(d, { t: 'start' }, { now: NOW, rand: () => 0 }), 400, /at least three/);
  d = C.patch(d, C.act(d, { t: 'addplayers', names: ['Maya', ' ', 'Sam'] }, { now: NOW, ids: [pid(1), pid(2), pid(3)] }));
  assert.deepStrictEqual(C.playerIds(d).map((id) => d.players[id].name), ['Maya', 'Sam']);
  throwsWith(() => C.act(d, { t: 'addplayers', names: ['maya'] }, { now: NOW, ids: [pid(9)] }), 400, /already a maya/);
  throwsWith(() => C.act(d, { t: 'addplayers', names: ['Leo', `x${AT}y.example`] }, { now: NOW, ids: [pid(8), pid(9)] }), 400, /email/);
  throwsWith(() => C.act(d, { t: 'addplayers', names: [] }, { now: NOW, ids: [] }), 400, /Type a name/);
  throwsWith(() => C.act(d, { t: 'addplayers', names: Array.from({ length: 41 }, (_x, i) => `N${i}`) }, { now: NOW, ids: [] }), 400, /more than 40/);
  throwsWith(() => C.act(swap(39), { t: 'addplayers', names: ['Zed', 'Zod'] }, { now: NOW, ids: [pid(98), pid(99)] }), 400, /40 players is the most/);
  throwsWith(() => C.act(d, { t: 'start' }, { now: NOW, rand: () => 0 }), 400, /at least three/);
  d = C.patch(d, C.act(d, { t: 'addplayers', names: ['Leo'] }, { now: NOW + 5, ids: [pid(3)] }));
  d = C.patch(d, C.act(d, { t: 'rename', id: pid(3), name: 'Leo B' }, { now: NOW }));
  throwsWith(() => C.act(d, { t: 'rename', id: pid(3), name: 'SAM' }, { now: NOW }), 400, /already a SAM/);
  throwsWith(() => C.act(d, { t: 'rename', id: 'constructor', name: 'x' }, { now: NOW }), 404);
  d = C.patch(d, C.act(d, { t: 'details', title: 'New name', note: '', steals: 2 }, { now: NOW }));
  assert.deepStrictEqual([d.title, d.note, d.steals, d.where, d.finale], ['New name', '', 2, 'room', true]);
  throwsWith(() => C.act(d, { t: 'start', seed: 'mine' }, { now: NOW, rand: () => 0 }), 400);
  throwsWith(() => C.act(d, { t: 'wrapfor', id: pid(1), what: 'x' }, { now: NOW }), 409, /In one room/);
  // The start: shuffled with the dice handed in; nothing else it carries is read.
  const calls = [];
  const s1 = C.act(d, { t: 'start', seed: 'random', order: ['x'], log: [{ t: 'open' }], started: 5 }, { now: NOW + 9, rand: (n) => { calls.push(n); return 0; } });
  assert.deepStrictEqual([s1.set.started, s1.set.log, s1.set.wrap, calls, s1.set.order], [NOW + 9, [], [], [3, 2], [pid(2), pid(3), pid(1)]]);
  throwsWith(() => C.act(d, { t: 'start' }, { now: NOW, rand: () => 9 }), 500);
  d = begin(d);
  assert.deepStrictEqual(d.order, [pid(1), pid(2), pid(3)]);
  for (const a of [{ t: 'start' }, { t: 'addplayers', names: ['Z'] }, { t: 'delplayer', id: pid(1) }, { t: 'details', title: 'x', steals: 5 }, { t: 'details', title: 'x', where: 'remote' }, { t: 'details', title: 'x', finale: false }]) throwsWith(() => C.act(d, a, { now: NOW, ids: [pid(9)], rand: () => 0 }), 409);
  d = C.patch(d, C.act(d, { t: 'details', title: 'Renamed mid-swap', open: true }, { now: NOW }));
  assert.deepStrictEqual([d.title, d.open, d.steals], ['Renamed mid-swap', true, 2]);
  // Undo.
  throwsWith(() => C.act(d, { t: 'undo' }, { now: NOW }), 409, /nothing to take back/);
  d = open(d, 'Socks'); d = steal(d, 'g1');
  assert.strictEqual(actor(d), 'Maya');
  d = C.patch(d, C.act(d, { t: 'undo' }, { now: NOW }));
  assert.deepStrictEqual([d.log.length, actor(d), holds(d)], [1, 'Sam', { Maya: 'g1' }]);
  // Kick, restart, junk.
  d.members = { [TAG(1)]: { name: 'Priya', ts: 1 } };
  assert.deepStrictEqual(C.act(d, { t: 'kick', tag: TAG(1) }, { now: NOW }).del, [`members.${TAG(1)}`]);
  throwsWith(() => C.act(d, { t: 'kick', tag: TAG(2) }, { now: NOW }), 404);
  d = C.patch(d, C.act(d, { t: 'restart' }, { now: NOW }));
  assert.deepStrictEqual([d.started, d.order, d.log, d.wrap, C.playerIds(d).length], [0, [], [], [], 3]);
  throwsWith(() => C.act(d, { t: 'restart' }, { now: NOW }), 409);
  d = C.patch(d, C.act(d, { t: 'delplayer', id: pid(2) }, { now: NOW }));
  assert.strictEqual(C.playerIds(d).length, 2);
  for (const a of [null, 'start', {}, { t: 7 }, { t: '__proto__' }, { t: 'play' }]) throwsWith(() => C.act(d, a, { now: NOW }), 400);
});

test('what anyone does for themselves: "this is me" takes a seat (one phone to a name) and touches only their own; adding themselves before the start (once, and only if the organizer allows it); taking themselves back out - never someone else', () => {
  let d = swap(3);
  const a = MEM(1, 'Priya'), b = MEM(2, 'Omar');
  d.members = { [a.tag]: { name: 'Priya', ts: 1 }, [b.tag]: { name: 'Omar', ts: 2 } };
  let c = C.me(d, { t: 'claim', pid: pid(1) }, a, { now: NOW });
  assert.deepStrictEqual(c, { set: { [`members.${a.tag}.pid`]: pid(1) }, del: [] });
  d = C.patch(d, c);
  throwsWith(() => C.me(d, { t: 'claim', pid: pid(1) }, b, { now: NOW }), 409, /Another phone is already playing as P1/);
  throwsWith(() => C.me(d, { t: 'claim', pid: pid(1) }, HOST, { now: NOW }), 409);
  assert.deepStrictEqual(C.me(d, { t: 'claim', pid: pid(1) }, { ...a, pid: pid(1) }, { now: NOW }).set, { [`members.${a.tag}.pid`]: pid(1) }, 'claiming your own seat again is fine');
  assert.deepStrictEqual(C.me(d, { t: 'claim', pid: pid(2) }, HOST, { now: NOW }).set, { 'host.pid': pid(2) });
  d = C.patch(d, C.me(d, { t: 'claim', pid: pid(2) }, HOST, { now: NOW }));
  throwsWith(() => C.me(d, { t: 'claim', pid: pid(2) }, b, { now: NOW }), 409, /Another phone/);
  assert.deepStrictEqual(C.me(d, { t: 'claim', pid: '' }, a, { now: NOW }), { set: {}, del: [`members.${a.tag}.pid`] });
  throwsWith(() => C.me(d, { t: 'claim', pid: '__proto__' }, a, { now: NOW }), 404);
  // Sign up: the phone's own name unless another is typed; it becomes theirs.
  c = C.me(d, { t: 'signup' }, b, { now: NOW + 9, ids: [pid(7)] });
  assert.deepStrictEqual(c.set, { [`players.${pid(7)}`]: { name: 'Omar', ts: NOW + 9, by: b.tag }, [`members.${b.tag}.pid`]: pid(7) });
  d = C.patch(d, c);
  throwsWith(() => C.me(d, { t: 'signup', name: 'Again' }, { ...b, pid: pid(7) }, { now: NOW, ids: [pid(8)] }), 409, /already in as Omar/);
  throwsWith(() => C.me(d, { t: 'signup', name: 'p1' }, MEM(3, 'Zed'), { now: NOW, ids: [pid(8)] }), 400, /already a/);
  throwsWith(() => C.me({ ...d, signup: false }, { t: 'signup' }, MEM(3, 'Zed'), { now: NOW, ids: [pid(8)] }), 403, /organizer is adding/);
  // Withdraw: only a player this phone added.
  throwsWith(() => C.me(d, { t: 'withdraw' }, { ...a, pid: pid(1) }, { now: NOW }), 403, /added yourself/);
  assert.deepStrictEqual(C.me(d, { t: 'withdraw' }, { ...b, pid: pid(7) }, { now: NOW }).del, [`players.${pid(7)}`, `gifts.${pid(7)}`, `members.${b.tag}.pid`]);
  throwsWith(() => C.me(d, { t: 'wrap', what: 'Socks' }, { ...a, pid: pid(1) }, { now: NOW }), 409, /In one room/);
  const live = begin(d);
  for (const t of ['signup', 'withdraw']) throwsWith(() => C.me(live, { t }, { ...b, pid: pid(7) }, { now: NOW, ids: [pid(8)] }), 409, /already started/);
  for (const bad of [null, {}, { t: 'start' }, { t: 7 }]) throwsWith(() => C.me(d, bad, a, { now: NOW }), 400);
});

test('apart: everyone wraps a gift first (the start waits for all of them); the server numbers them; a number opens to what is inside; nobody opens their own unless it is the last one left; the end says who brought what', () => {
  let d = swap(3, { where: 'remote' });
  const a = MEM(1, 'Priya', pid(1));
  d.members = { [a.tag]: { name: 'Priya', ts: 1, pid: pid(1) } };
  throwsWith(() => C.me(d, { t: 'wrap', what: 'Socks' }, MEM(2, 'Omar'), { now: NOW }), 409, /Add yourself/);
  throwsWith(() => C.me(d, { t: 'wrap', what: '' }, a, { now: NOW }), 400, /Say what it is/);
  throwsWith(() => C.me(d, { t: 'wrap', what: `x${AT}y.example` }, a, { now: NOW }), 400, /email/);
  d = C.patch(d, C.me(d, { t: 'wrap', what: ' Fuzzy  socks ' }, a, { now: NOW }));
  assert.deepStrictEqual(d.gifts, { [pid(1)]: { what: 'Fuzzy socks', ts: NOW } });
  assert.ok(C.hasGift(d, pid(1)) && !C.hasGift(d, pid(2)));
  throwsWith(() => C.act(d, { t: 'start' }, { now: NOW, rand: () => 0 }), 400, /^P2 and P3 haven’t wrapped a gift yet\.$/);
  d = C.patch(d, C.act(d, { t: 'wrapfor', id: pid(2), what: 'A mug' }, { now: NOW }));
  throwsWith(() => C.act(d, { t: 'start' }, { now: NOW, rand: () => 0 }), 400, /^P3 hasn’t wrapped a gift yet\.$/);
  throwsWith(() => C.act(d, { t: 'wrapfor', id: 'nobody12', what: 'x' }, { now: NOW }), 404);
  d = C.patch(d, C.act(d, { t: 'wrapfor', id: pid(3), what: 'A candle' }, { now: NOW }));
  // Taking a player out takes their gift out too.
  assert.deepStrictEqual(C.act(d, { t: 'delplayer', id: pid(3) }, { now: NOW }).del, [`players.${pid(3)}`, `gifts.${pid(3)}`]);
  // The numbers are the server's shuffle even when the order is "as listed".
  const calls = [];
  const s = C.act(d, { t: 'start', seed: 'listed', wrap: ['x'] }, { now: NOW + 1, rand: (n) => { calls.push(n); return 0; } });
  assert.deepStrictEqual([s.set.order, s.set.wrap, calls], [[pid(1), pid(2), pid(3)], [pid(2), pid(3), pid(1)], [3, 2]]);
  d = C.patch(d, s);
  for (const t of ['wrap']) throwsWith(() => C.me(d, { t, what: 'x' }, a, { now: NOW }), 409, /fixed once it has started/);
  throwsWith(() => C.act(d, { t: 'wrapfor', id: pid(1), what: 'x' }, { now: NOW }), 409);
  // Gift 1 is P2's, gift 2 is P3's, gift 3 is P1's own.
  let st = C.state(d);
  assert.deepStrictEqual([st.pile, st.left, actor(d)], [[1, 2, 3], 3, 'P1']);
  throwsWith(() => go(d, { t: 'open', n: 3 }), 409, /That one is the gift P1 brought - pick another\./);
  for (const n of [0, 4, 'x', null, 1.5]) throwsWith(() => go(d, { t: 'open', n }), 400, /Pick one of the wrapped gifts/);
  d = go(d, { t: 'open', n: 2, what: 'A lie' });
  assert.deepStrictEqual(Object.keys(d.log[0]).sort(), ['at', 'by', 'n', 'p', 't'], 'what is inside is never taken from the phone');
  st = C.state(d);
  assert.deepStrictEqual([st.gifts[0].id, st.gifts[0].what, st.gifts[0].from, st.pile], ['g2', 'A candle', pid(3), [1, 3]]);
  throwsWith(() => go(d, { t: 'open', n: 2 }), 409, /already been opened/);
  d = go(d, { t: 'steal', g: 'g2' });            // P2 steals the candle; P1 is up again
  throwsWith(() => go(d, { t: 'open', n: 3 }), 409, /brought/);
  d = go(d, { t: 'open', n: 1 });                // P1 opens P2's mug; P3 is up, one gift left: P1's
  assert.strictEqual(actor(d), 'P3');
  d = go(d, { t: 'open', n: 3 });
  // ... and when the last one left IS yours, you may open it.
  let own = apart(3);                            // wrap: gift 1 = P2's, 2 = P3's, 3 = P1's
  own = go(own, { t: 'open', n: 2 });            // P1 opens P3's
  own = go(own, { t: 'open', n: 3 });            // P2 opens P1's
  throwsWith(() => go(own, { t: 'open', n: 2 }), 409);
  own = go(own, { t: 'open', n: 1 });            // P3: only gift 1 is left (P2's) - fine
  let last = apart(3);
  last = go(last, { t: 'open', n: 1 }); last = go(last, { t: 'open', n: 3 });   // P1 opens P2's; P2 opens P1's
  assert.strictEqual(C.state(go(last, { t: 'open', n: 2 })).byId.g2.holder, pid(3), 'P3 opens their own: it was the last one');
  // The end: who brought what.
  d = go(d, { t: 'keep' });
  st = C.state(d);
  assert.deepStrictEqual(st.gifts.map((g) => [g.id, g.what, C.nameOf(d, g.from), C.nameOf(d, g.holder)]), [['g2', 'A candle', 'P3', 'P2'], ['g1', 'A mug', 'P2', 'P1'], ['g3', 'Fuzzy socks', 'P1', 'P3']]);
});

test('what is next for a player: up (and by whom they were robbed), holding a gift, how many turns off, the last trade, done', () => {
  let d = started(5);
  assert.deepStrictEqual(C.nextFor(d, pid(1)).kind, 'up');
  assert.deepStrictEqual([C.nextFor(d, pid(2)), C.nextFor(d, pid(3)), C.nextFor(d, pid(5))], [{ kind: 'wait', ahead: 1 }, { kind: 'wait', ahead: 2 }, { kind: 'wait', ahead: 4 }]);
  assert.strictEqual(C.nextFor(d, 'nobody12'), null); assert.strictEqual(C.nextFor(d, ''), null); assert.strictEqual(C.nextFor(swap(3), pid(1)), null);
  d = open(d, 'Socks'); d = steal(d, 'g1');
  let n = C.nextFor(d, pid(1));
  assert.deepStrictEqual([n.kind, n.robbedBy, n.robbedOf.what, n.finale, n.gift, n.steal], ['up', pid(2), 'Socks', false, null, []]);
  assert.deepStrictEqual([C.nextFor(d, pid(2)).kind, C.nextFor(d, pid(2)).gift.id, C.nextFor(d, pid(3))], ['has', 'g1', { kind: 'wait', ahead: 1 }]);
  d = open(d, 'Mug'); d = open(d); d = open(d); d = open(d);
  n = C.nextFor(d, pid(1));
  assert.deepStrictEqual([n.kind, n.finale, n.gift.what, n.steal.length], ['up', true, 'Mug', 4]);
  d = go(d, { t: 'keep' });
  assert.deepStrictEqual([C.nextFor(d, pid(1)).kind, C.nextFor(d, pid(1)).gift.what], ['done', 'Mug']);
});

test('what each phone is shown: shaped like the swap so the same rules run on it - and never a key hash, an account tag or another phone’s tag; apart, never what is inside an unopened gift nor whose number is whose until it is over', () => {
  let d = apart(4);
  const m = MEM(1, 'Priya', pid(1)), other = MEM(2, 'Omar', pid(2));
  d.members = { [m.tag]: { name: 'Priya', ts: 1, pid: pid(1) }, [other.tag]: { name: 'Omar', ts: 2, pid: pid(2) } };
  d.host = { name: 'Ana', keyHash: 'HASHHASH', owner: 'OWNEROWNER', pid: pid(3) };
  d = go(d, { t: 'open', n: 1 });               // P1 opens gift 1 (P2's "Thing 2")
  const v = C.view(d, m), h = C.view(d, { ...HOST, pid: pid(3) });
  assert.deepStrictEqual(Object.keys(v).sort(), ['code', 'finale', 'hostName', 'id', 'log', 'note', 'open', 'order', 'phones', 'players', 'role', 'signup', 'started', 'steals', 't', 'title', 'v', 'where', 'wrapped', 'you']);
  assert.deepStrictEqual(v.you, { name: 'Priya', pid: pid(1), what: 'Thing 1', n: 4 });
  assert.deepStrictEqual(h.you, { name: 'Ana', pid: pid(3), what: 'Thing 3', n: 2 });
  assert.deepStrictEqual(v.log.map((x) => [x.t, x.n, x.what]), [['open', 1, 'Thing 2']]);
  assert.deepStrictEqual(v.wrapped, { [pid(1)]: 1, [pid(2)]: 1, [pid(3)]: 1, [pid(4)]: 1 });
  for (const [name, x] of [['member', v], ['organizer', h]]) {
    const text = JSON.stringify(x);
    assert.ok(!/HASHHASH|OWNEROWNER|keyHash|owner|"gifts"|"wrap"/.test(text), `${name}: a secret was sent`);
    for (const hidden of ['Thing 4']) assert.ok(!text.includes(hidden), `${name} was sent what is inside an unopened gift`);
  }
  assert.ok(!JSON.stringify(v).includes('Thing 3') && !JSON.stringify(h).includes('Thing 1'), 'each phone has only its own');
  assert.ok(!JSON.stringify(v).includes(other.tag) && !JSON.stringify(v).includes(m.tag));
  assert.deepStrictEqual(h.members.map((x) => [x.tag, x.name, x.pid]), [[m.tag, 'Priya', pid(1)], [other.tag, 'Omar', pid(2)]]);
  assert.strictEqual(v.members, undefined);
  // The page's copy plays by the same rules as the server's.
  const sv = C.state(v), sd = C.state(d);
  assert.deepStrictEqual([sv.phase, sv.actor, sv.pile, sv.held, sv.gifts.map((g) => g.what)], [sd.phase, sd.actor, sd.pile, sd.held, sd.gifts.map((g) => g.what)]);
  assert.strictEqual(sv.gifts[0].from, null, 'who brought it is not known on a phone yet');
  // On P1's own phone, their own number is refused before it is sent.
  let d2 = go(d, { t: 'open', n: 3 });           // P2 opens gift 3
  d2 = go(d2, { t: 'steal', g: 'g1' });          // P3 steals from P1 -> P1 is up, with gifts 2 and 4 left
  throwsWith(() => C.play(C.view(d2, m), { t: 'open', n: 4 }, m, { now: 0 }), 409, /brought/);
  assert.ok(C.play(C.view(d2, m), { t: 'open', n: 2 }, m, { now: 0 }).set.log.length === 4);
  // Over: who brought what is sent to everyone.
  let end = d;
  for (const n of [2, 3, 4]) end = go(end, { t: 'open', n });
  end = go(end, { t: 'keep' });
  const ve = C.view(end, m);
  assert.deepStrictEqual(ve.wrap, end.wrap);
  assert.deepStrictEqual(C.state(ve).gifts.map((g) => g.from), C.state(end).gifts.map((g) => g.from));
  // In one room there is nothing secret, and no gift fields at all.
  const room = C.view(open(started(3), 'Socks'), m);
  assert.deepStrictEqual([room.wrapped, room.wrap, room.you.what, room.you.n, room.log[0].n], [undefined, undefined, undefined, undefined, undefined]);
  assert.strictEqual(C.view(swap(3), { ...m, pid: 'ghost123' }).you.pid, '', 'a seat for a player who is gone is not a seat');
});

test('the words: a move, the size of the job, the rules of this swap, the invitation, the lines to share at the end', () => {
  let d = started(3);
  d = open(d, 'A waffle iron'); d = steal(d, 'g1'); d = open(d, 'Fuzzy socks');
  const s = C.state(d);
  assert.deepStrictEqual(s.moves.map((m) => C.moveLine(d, s, m)), ['P1 opened a waffle iron', 'P2 stole a waffle iron from P1', 'P1 opened Fuzzy socks']);
  assert.strictEqual(C.sizeLine(0, 'room'), 'No players yet.'); assert.strictEqual(C.sizeLine(2, 'room'), '2 players so far - it takes three.');
  assert.strictEqual(C.sizeLine(8, 'room'), '8 players, 8 gifts - one from each, in the pile.');
  assert.strictEqual(C.sizeLine(6, 'remote'), '6 players, 6 gifts - everyone wraps one here first.');
  assert.strictEqual(C.rules(d).length, 5); assert.match(C.rules(d)[3], /stolen 3 times is locked/); assert.match(C.rules({ steals: 1, finale: false })[3], /stolen once is locked/);
  assert.match(C.rules({ finale: false })[4], /ends when the last gift is opened/); assert.match(C.rules(d)[4], /first player/);
  assert.strictEqual(C.invite(swap(3), 'https://x/yoink/'), 'Office Swap ($20) - you’re in: https://x/yoink/#join=MAPLE2');
  assert.match(C.invite(swap(3, { where: 'remote', note: '' }), 'https://x/'), /^Office Swap - add yourself and wrap your gift: /);
  assert.match(C.invite(d, 'https://x/'), /follow the swap live/);
  assert.strictEqual(C.summary(d, 'https://x/'), 'Office Swap - follow it live: https://x/#join=MAPLE2');
  d = steal(d, 'g1'); d = open(d, 'A candle'); d = go(d, { t: 'keep' });
  assert.strictEqual(C.summary(d, 'https://x/'), '🐘 Office Swap is a wrap - 3 gifts, 2 steals. Most fought over: a waffle iron (stolen twice).\nP1: Fuzzy socks\nP2: A candle\nP3: A waffle iron');
  assert.strictEqual(C.hottest(C.state(open(started(3)))), null);
  assert.deepStrictEqual([C.whereName('room'), C.whereName('remote'), C.joinLink('b/', 'X')], ['In one room', 'Apart', 'b/#join=X']);
});

test('no clock and no dice in the rules: "now", every id and both shuffles are handed in', () => {
  const core = read('public/yoink-core.js').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  assert.ok(!/Date\.now|new Date\(\)|Math\.random|crypto/.test(core));
  const demo = read('public/demo.js').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  assert.ok(!/Date\.now|Math\.random/.test(demo));
  const a = C.shuffle([1, 2, 3, 4, 5], () => 0), b = C.shuffle([1, 2, 3, 4, 5], (n) => n - 1);
  assert.deepStrictEqual([a, b], [[2, 3, 4, 5, 1], [1, 2, 3, 4, 5]]);
  const seen = new Set();
  for (let i = 0; i < 200; i++) seen.add(C.shuffle([1, 2, 3], G.rand).join(''));
  assert.strictEqual(seen.size, 6, 'the server’s dice reach every order');
});

test('the made-up swaps: built by the same rules, every text clean; in the room the visitor has just been robbed and is up; apart nobody is sent what is still wrapped; either seat can finish it', () => {
  const room = D.build('room'), rem = D.build('remote');
  for (const doc of [room, rem]) {
    for (const id of C.playerIds(doc)) { assert.strictEqual(C.cleanPlayer(doc.players[id].name), doc.players[id].name); assert.strictEqual(C.refuse(doc.players[id].name), ''); }
    assert.deepStrictEqual(C.cleanSwap(doc), { title: doc.title, note: doc.note, where: doc.where, steals: 3, finale: true, open: false, signup: true });
    assert.ok(C.isCode(doc.code) && C.isGid(doc.id) && C.isTag(D.TAG));
    const m = C.view(doc, D.who(doc, 'member')), h = C.view(doc, D.who(doc, 'host'));
    assert.deepStrictEqual([m.role, m.you.name, h.role, h.you.name], ['member', 'Maya', 'host', 'Sam']);
    assert.ok(S.cleanLast({ g: m, at: 1 }), 'the example has the shape a real view has');
    assert.deepStrictEqual(D.build(doc.where), doc, 'built the same every time');
    assert.strictEqual(C.state(doc).moves.length, doc.log.length, 'every stored move is a legal one');
    const me = C.nextFor(doc, D.who(doc, 'member').pid);
    assert.deepStrictEqual([me.kind, Boolean(me.robbedBy)], ['up', true]);
  }
  const s = C.state(room);
  assert.deepStrictEqual([s.phase, s.n, s.left, s.steals, C.nameOf(room, s.robbedBy), s.byId[s.robbedOf].what, s.byId.g2.steals], ['live', 8, 4, 3, 'Grandpa Joe', 'A waffle iron', 2]);
  for (const g of D.GIFTS) assert.strictEqual(C.cleanWhat(g), g);
  const mv = JSON.stringify(C.view(rem, D.who(rem, 'member')));
  const opened = C.state(rem).gifts.map((g) => g.what);
  for (const g of D.GIFTS) if (!opened.includes(g) && g !== 'Fuzzy socks') assert.ok(!mv.includes(g), `${g} is still wrapped`);
  assert.strictEqual(C.view(rem, D.who(rem, 'member')).you.what, 'Fuzzy socks');
  // The visitor (and then the organizer for everyone) can finish it by the same door.
  for (const doc of [room, rem]) {
    let d = doc;
    for (let i = 0; i < 60 && C.state(d).phase !== 'done'; i++) {
      const st = C.state(d), mine = st.actor === D.who(d, 'member').pid, who = D.who(d, mine ? 'member' : 'host');
      let b;
      if (st.phase === 'finale') b = { t: 'keep' };
      else if (st.remote) { const mineN = d.wrap.indexOf(st.actor) + 1; b = { t: 'open', n: st.pile.find((n) => n !== mineN || st.left === 1) }; }
      else b = { t: 'open', what: `Thing ${i}` };
      d = C.patch(d, C.play(d, b, who, { now: D.NOW + i }));
    }
    assert.strictEqual(C.state(d).phase, 'done');
  }
});

test('what the phone keeps: a list, the last name used and the last copy - cleaned on the way in and out; storage that throws falls back to memory', () => {
  const mem = {}; const ls = { getItem: (k) => (k in mem ? mem[k] : null), setItem: (k, v) => { mem[k] = String(v); }, removeItem: (k) => { delete mem[k]; } };
  const st = S.create(ls);
  assert.ok(st.persistent());
  st.putList([{ id: 'AAAAbbbbCCCCdddd', title: '<b>Swap</b>', where: 'zoom', role: 'admin', keyHash: 'no' }, { id: 'nope' }, { id: 'AAAAbbbbCCCCdddd' }]);
  assert.deepStrictEqual(st.getList(), [{ id: 'AAAAbbbbCCCCdddd', title: 'Swap', where: 'room', role: 'member' }]);
  st.putPrefs({ name: 'Maya <i>', cur: 'bad', tab: 'admin', extra: 1 });
  assert.deepStrictEqual(st.getPrefs(), { name: 'Maya', cur: '', tab: '' });
  st.putPrefs({ name: 'Maya', cur: 'AAAAbbbbCCCCdddd', tab: 'order' });
  assert.deepStrictEqual(st.getPrefs(), { name: 'Maya', cur: 'AAAAbbbbCCCCdddd', tab: 'order' });
  const g = C.view(started(4), HOST);
  st.putLast(g, 5); assert.deepStrictEqual(st.getLast(), { g: JSON.parse(JSON.stringify(g)), at: 5 });
  st.putLast({ id: 'x' }, 5); assert.strictEqual(st.getLast().g.id, g.id, 'a copy without the shape of a swap is not kept');
  mem[S.KEYS.last] = '{broken'; assert.strictEqual(st.getLast(), null);
  mem[S.KEYS.list] = '"text"'; assert.deepStrictEqual(st.getList(), []);
  st.clearAll(); assert.deepStrictEqual(Object.keys(mem), []);
  assert.deepStrictEqual(S.TABS, ['now', 'order', 'log', 'more']);
  const bad = S.create({ getItem() { throw new Error('no'); }, setItem() { throw new Error('no'); }, removeItem() { throw new Error('no'); } });
  assert.ok(!bad.persistent()); bad.putPrefs({ name: 'Leo' }); assert.strictEqual(bad.getPrefs().name, 'Leo');
  assert.ok(!S.create(null).persistent());
  assert.match(QR.svg('https://x.example/yoink/#join=ELF246', 'Scan to join'), /^<svg[^>]*role="img"/);
});

/* ================================================================== *
 * The look, the page's promises, the copy
 * ================================================================== */

test('every text colour holds 4.5:1 on its surface in both themes; the lab card’s two colours hold white text, are the farthest free colours from every other card (17+ in CIE Lab, 20+ from the cards that demand it) and its emoji is on no other card - drop #77 on 2026-12-01; 44px targets; motion only when asked for; no gradients', () => {
  const css = read('public/app.css');
  const tokens = (block) => Object.fromEntries([...block.matchAll(/--([a-z0-9-]+):\s*(#[0-9a-f]{6})/gi)].map((m) => [m[1], m[2].toLowerCase()]));
  const light = tokens(css.slice(css.indexOf(':root {'), css.indexOf('@media (prefers-color-scheme: dark)')));
  const darkBlock = css.slice(css.indexOf(':root[data-theme="dark"]'));
  const dark = tokens(darkBlock.slice(0, darkBlock.indexOf('}')));
  assert.deepStrictEqual(tokens(css.slice(css.indexOf('@media (prefers-color-scheme: dark)'), css.indexOf(':root[data-theme="dark"]'))), dark, 'both dark blocks agree');
  assert.deepStrictEqual([light.bg, dark.bg, light.accent, dark.accent], ['#ffffff', '#000000', '#7a2bc0', '#dbb5ff']);
  for (const [name, t] of [['light', light], ['dark', dark]]) {
    const ok = (fg, bg, min) => assert.ok(ratio(t[fg], t[bg]) >= (min || 4.5), `${name} ${fg} on ${bg}: ${ratio(t[fg], t[bg]).toFixed(2)}`);
    for (const fg of ['text', 'muted', 'link']) for (const bg of ['bg', 'card2', 'sheet']) ok(fg, bg);
    ok('accent-ink', 'accent'); ok('link', 'accent-bg'); ok('text', 'accent-bg'); ok('accent', 'accent-bg'); ok('bg', 'text'); ok('accent', 'bg'); ok('accent', 'sheet');
    ok('accent', 'card2', 3); ok('accent', 'line2', 3); // a bar on its track, a lit pip beside an unlit one: shapes, not text
    for (const k of ['good', 'warn', 'bad']) { ok(k, `${k}-bg`); ok(k, 'bg'); ok(k, 'sheet'); }
  }
  for (let i = 0; i <= 20; i++) assert.ok(new RegExp(`\\.p${i} \\{ width: ${i === 0 ? '0' : i * 5 + '%'}; \\}`).test(css), `bar width .p${i}`);
  const LAB = require('../../../lab');
  const lab = LAB.get('yoink');
  assert.ok(lab, 'Yoink is in lab.js');
  assert.deepStrictEqual([lab.dropped, lab.status, LAB.APPS.indexOf(lab) + 1], ['2026-12-01', 'testing', 77]);
  assert.deepStrictEqual([lab.color, lab.color2, light.brand], ['#a844e4', '#584060', '#a844e4']);
  assert.ok(ratio('#ffffff', lab.color) >= 4.5 && ratio('#ffffff', lab.color2) >= 4.5, 'the lab card colours hold white text');
  // Stroll's rule: the farthest free colours from every card that existed
  // when Yoink dropped (17+ is what was left), and 20+ from each card whose
  // own test demands 20 of every other card.
  const STRICT = ['snug', 'ladle', 'spotted', 'reset', 'trek', 'stars', 'punch', 'arrivals', 'baste', 'doorbuster'];
  const mineAt = LAB.APPS.indexOf(lab);
  LAB.APPS.forEach((a, i) => {
    if (a.slug === 'yoink') return;
    assert.notStrictEqual(a.emoji.replace(/️/g, ''), lab.emoji.replace(/️/g, ''), `${a.slug} has the same emoji`);
    if (i > mineAt) return; // a later card answers for its own distance
    const min = STRICT.includes(a.slug) ? 20 : 17;
    for (const c of [a.color, a.color2]) for (const mine of [lab.color, lab.color2]) assert.ok(labDist(mine, c) >= min, `${mine} is ${labDist(mine, c).toFixed(1)} from ${a.slug}'s ${c}`);
  });
  // What the comment in lab.js says was measured.
  assert.strictEqual(labDist(lab.color, LAB.get('settle').color).toFixed(1), '18.4');
  assert.strictEqual(labDist(lab.color, LAB.get('insidejoke').color2).toFixed(1), '18.6');
  assert.strictEqual(labDist(lab.color2, LAB.get('rush').color2).toFixed(1), '17.6');
  assert.strictEqual(labDist(lab.color2, LAB.get('hike').color2).toFixed(1), '17.6');
  assert.strictEqual(labDist(lab.color, lab.color2).toFixed(1), '71.7');
  assert.deepStrictEqual([ratio('#ffffff', lab.color).toFixed(2), ratio('#ffffff', lab.color2).toFixed(2)], ['4.55', '9.06']);
  assert.strictEqual(lab.features.length, 4);
  assert.ok(read('public/icon.svg').includes(lab.color) && read('public/manifest.webmanifest').includes(lab.color));
  // Targets.
  assert.match(css, /\.btn \{[^}]*min-height: 48px/); assert.match(css, /\.btn\.small \{[^}]*min-height: 44px/);
  assert.match(css, /\.tabbar button \{[^}]*min-height: 48px/); assert.match(css, /\.input \{[^}]*min-height: 48px/);
  assert.match(css, /\.link-btn \{[^}]*min-height: 44px/); assert.match(css, /\.item \{[^}]*min-height: 56px/);
  assert.match(css, /\.seg button \{[^}]*min-height: 44px/); assert.match(css, /\.check \{[^}]*min-height: 48px/); assert.match(css, /\.wrapbtn \{[^}]*min-height: 64px/);
  assert.match(css, /body \{[^}]*overflow-x: hidden/);
  // Motion: every animation and transition sits inside the no-preference block.
  const start = css.indexOf('@media (prefers-reduced-motion: no-preference)');
  const end = css.indexOf('@media print');
  assert.ok(start > 0 && end > start);
  const outside = css.slice(0, start) + css.slice(end);
  assert.ok(!/\b(animation|transition)\s*:/.test(outside) && !/@keyframes/.test(outside), 'motion outside the no-preference block');
  assert.ok(/animation: thump/.test(css.slice(start, end)) && /animation: yoink/.test(css.slice(start, end)));
  assert.ok(!/gradient\(/.test(css) && !/@import|url\(/.test(css), 'no gradients, nothing fetched');
  assert.ok(!/font-family:/.test(css), 'system fonts only');
  // Nothing left over from the scaffold this was built on.
  for (const f of ['public/app.css', 'public/app.js', 'public/index.html', 'public/yoink-core.js', 'public/yoink-store.js', 'public/demo.js', 'public/sw.js', 'server.js', 'lib/swaps.js', 'lib/store.js', 'CLAUDE.md']) assert.ok(!/tournament|bracket|round robin|knockout/i.test(read(f)), `${f} still talks about a tournament`);
});

test('the page’s promises: no inline script, handler or style attribute anywhere; every script and style is this app’s own; the verify banner is wired; the worker keeps every file the page loads and never the API; nothing asks for location, camera or notifications', () => {
  const html = read('public/index.html');
  assert.ok(!/<script(?![^>]*\bsrc=)/i.test(html), 'an inline script');
  assert.ok(!/\son[a-z]+\s*=/i.test(html) && !/\sstyle\s*=/i.test(html) && !/<style/i.test(html));
  const srcs = [...html.matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]);
  assert.deepStrictEqual(srcs, ['yoink-core.js', 'demo.js', 'yoink-store.js', 'qr.js', 'passkey-client.js', 'verify-banner.js', 'app.js']);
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
  assert.ok(sw.includes("rel.indexOf('api/') === 0") && sw.includes("k.indexOf('yoink-') === 0"));
  const man = JSON.parse(read('public/manifest.webmanifest'));
  assert.deepStrictEqual([man.start_url, man.scope, man.name], ['./', './', 'Yoink']);
  // Every tab in the markup is one the store knows: four in the header, four in the pill.
  const tabs = [...html.matchAll(/data-act="tab" data-tab="([a-z]+)"/g)].map((m) => m[1]);
  assert.deepStrictEqual(tabs, [...S.TABS, ...S.TABS]);
  // Every data-act the page writes has a branch in the one click listener.
  const acts = new Set([...(html + js).matchAll(/data-act="([a-z]+)"/g)].map((m) => m[1]));
  assert.ok(acts.size >= 35);
  for (const a of acts) assert.ok(js.includes(`a === '${a}'`), `nothing handles data-act="${a}"`);
  // Every class the page writes for the game exists in the stylesheet.
  const css = read('public/app.css');
  for (const c of ['pips', 'pile', 'wrapbtn', 'fin', 'bow', 'you', 'quietline', 'chips', 'progress', 'codein', 'av']) assert.ok(new RegExp(`\\.${c}[ .{:,]`).test(css), `.${c} has no style`);
});

test('the copy and the switches: no model is called and none is claimed; the page says what is kept and never asks for an address; YOINK_MEMORY is refused on Cloud Run', () => {
  const server = read('server.js');
  assert.ok(!/anthropic|messages\.create|LAB_AI_GUARD|requireBudget/i.test(server.replace(/\/\/.*$/gm, '')), 'Yoink calls no model');
  const pkg = JSON.parse(read('package.json'));
  assert.deepStrictEqual(Object.keys(pkg.dependencies).sort(), ['@google-cloud/firestore', '@simplewebauthn/server', 'express']);
  assert.match(pkg.scripts.test, /REQUIRE_VERIFIED_FOR_FREE_AI=0/);
  const js = read('public/app.js');
  assert.ok(!/\bAI\b|Claude|smart|magic/i.test(js.replace(/\/\*[\s\S]*?\*\//, '')), 'the page claims no AI');
  assert.ok(js.includes('it never asks for an email, a phone number or an address'));
  assert.ok(js.includes('Yoink never asks for an email, a phone number or an address'));
  assert.ok(js.includes('deletes itself 30 days after its last move'));
  assert.ok(js.includes('The server shuffles, so nobody can say you picked who goes last.'));
  assert.ok(js.includes('Opening or stealing needs a signal - moves are not saved up for later.'));
  assert.ok(js.includes('Nobody sees it - not even the organizer - until it’s opened.'));
  assert.ok(js.includes('Yoink never asks for one.'), 'apart: addresses are sorted out elsewhere');
  assert.ok(!/name="(address|email|phone)"/.test(js.replace(/name="email" type="email"/, '')), 'only the account sheet has an email field');
  assert.strictEqual(C.LIMITS.keepDays, 30);
  const r = spawnSync(process.execPath, ['-e', "require('./lib/store')"], { cwd: ROOT, env: { ...process.env, YOINK_MEMORY: '1', K_SERVICE: 'challenge' }, encoding: 'utf8' });
  assert.notStrictEqual(r.status, 0); assert.match(r.stderr, /refused on Cloud Run/);
  const md = read('CLAUDE.md');
  for (const word of ['everyday', 'No model', 'yoink_k', 'swaps/<id>', 'crypto.randomInt', 'Not built', 'white elephant', 'wrap']) assert.ok(md.includes(word), `CLAUDE.md does not mention ${word}`);
  assert.ok(!/claude\.ai\/code\/session|Claude-Session/.test(md));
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
const NEW = (over) => ({ name: 'Ana', title: 'Office Swap', note: '$20 limit', players: ['Maya', 'Sam', 'Leo', 'Bea'], ...(over || {}) });
async function start(over, host) {
  host = host || client();
  const r = await host('POST', '/api/swaps', NEW(over));
  assert.strictEqual(r.status, 200, r.text);
  return { host, id: r.data.id, code: r.data.g.code, g: r.data.g };
}
async function joiner(st, name, c) {
  c = c || client();
  const r = await c('POST', `/api/join/${st.code}`, { name: name || 'Priya' });
  assert.strictEqual(r.status, 200, r.text);
  return c;
}
const actOn = (st, action) => st.host('POST', `/api/s/${st.id}/act`, { action });
const meOn = (c, st, action) => c('POST', `/api/s/${st.id}/me`, { action });
const play = (c, st, body) => c('POST', `/api/s/${st.id}/play`, body);
const viewOf = async (c, st) => (await c('GET', `/api/s/${st.id}`)).data.g;
const GONE = 'This swap isn’t here any more. It may have been deleted, or it closed a month after its last move.';
const pidOf = (g, name) => Object.keys(g.players).find((id) => g.players[id].name === name);
/** A phone that joined and says which player it is. */
async function seat(st, name) {
  const c = await joiner(st, name);
  const g = await viewOf(c, st);
  const r = await meOn(c, st, { t: 'claim', pid: pidOf(g, name) });
  assert.strictEqual(r.status, 200, r.text);
  return c;
}

test('signed out: the page, its headers and the health check answer; nothing needs an account; an unknown API path is a 404 in JSON', async () => {
  const c = client();
  const page = await c('GET', '/');
  assert.strictEqual(page.status, 200); assert.ok(page.text.includes('<title>Yoink'));
  assert.match(page.headers.get('content-security-policy'), /script-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors/);
  assert.strictEqual(page.headers.get('x-content-type-options'), 'nosniff'); assert.strictEqual(page.headers.get('referrer-policy'), 'no-referrer');
  assert.deepStrictEqual((await c('GET', '/api/health')).data, { ok: true, store: 'memory' });
  assert.deepStrictEqual((await c('GET', '/api/me')).data, { signedIn: false });
  for (const f of ['app.js', 'app.css', 'yoink-core.js', 'yoink-store.js', 'demo.js', 'qr.js', 'verify-banner.js', 'passkey-client.js', 'icon.svg', 'manifest.webmanifest']) assert.strictEqual((await c('GET', `/${f}`)).status, 200, f);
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
  const form = await c('POST', '/api/swaps', 'name=Ana&title=x', { 'Content-Type': 'application/x-www-form-urlencoded' });
  assert.strictEqual(form.status, 415);
  const text = await c('POST', '/api/swaps', JSON.stringify(NEW()), { 'Content-Type': 'text/plain' });
  assert.strictEqual(text.status, 415);
  const ok = await c('POST', '/api/swaps', NEW(), { 'Sec-Fetch-Site': 'same-origin', Origin: base.replace(/\/yoink$/, '') });
  assert.strictEqual(ok.status, 200);
  assert.strictEqual((await store.list('swaps')).length, 1, 'only the page’s own request made anything');
});

test('starting and joining: the organizer needs no account, a joiner needs only a first name; the key is an HttpOnly cookie on this app’s path, given only once something was accepted; a code opens a summary with no players’ names', async () => {
  const bad = client();
  for (const [body, re] of [[NEW({ name: '' }), /first name/], [NEW({ title: '' }), /name/], [NEW({ where: 'x' }), /in one room/], [NEW({ players: ['Sam', 'sam'] }), /already a/], [NEW({ players: ['Sam', `a${AT}b.example`] }), /email/], [NEW({ steals: 99 }), /Steals/]]) {
    const r = await bad('POST', '/api/swaps', body);
    assert.strictEqual(r.status, 400, r.text); assert.match(r.data.error, re);
  }
  assert.deepStrictEqual(Object.keys(bad.cookies), [], 'a refused start leaves no key behind');
  const st = await start();
  assert.ok(C.isGid(st.id) && C.isCode(st.code));
  const set = (await client()('POST', '/api/swaps', NEW())).set.join(';');
  assert.match(set, /yoink_k=[A-Za-z0-9_-]{22}; Path=\/yoink\/; Max-Age=\d+; SameSite=Lax; HttpOnly/);
  assert.deepStrictEqual([st.g.role, st.g.you, st.g.started, st.g.phones, Object.keys(st.g.players).length, st.g.members, st.g.where, st.g.steals, st.g.finale, st.g.open], ['host', { name: 'Ana', pid: '' }, 0, 0, 4, [], 'room', 3, true, false]);
  const stranger = client();
  const info = await stranger('GET', `/api/join/${st.code.toLowerCase().slice(0, 3)}-${st.code.slice(3)}`);
  assert.deepStrictEqual(info.data, { title: 'Office Swap', note: '$20 limit', where: 'room', players: 4, started: false, host: 'Ana', already: null });
  assert.deepStrictEqual(Object.keys(stranger.cookies), []);
  assert.strictEqual((await stranger('GET', `/api/s/${st.id}`)).status, 404, 'the id alone opens nothing');
  for (const name of ['', '   ', '12345', '<b>']) assert.strictEqual((await stranger('POST', `/api/join/${st.code}`, { name })).status, 400);
  assert.deepStrictEqual(Object.keys(stranger.cookies), []);
  const j = await stranger('POST', `/api/join/${st.code}`, { name: ' priya ' });
  assert.deepStrictEqual(j.data, { id: st.id, isNew: true });
  assert.deepStrictEqual((await stranger('POST', `/api/join/${st.code}`, { name: 'Other' })).data, { id: st.id, isNew: false }, 'joining twice is one seat');
  assert.strictEqual((await stranger('GET', `/api/join/${st.code}`)).data.already, st.id);
  const g = await viewOf(stranger, st);
  assert.deepStrictEqual([g.role, g.you, g.phones, g.members], ['member', { name: 'priya', pid: '' }, 1, undefined]);
  assert.deepStrictEqual((await viewOf(st.host, st)).members.map((m) => m.name), ['priya']);
  assert.deepStrictEqual((await stranger('GET', `/api/s/${st.id}?since=${g.t}`)).data, { same: true, t: g.t });
  assert.ok((await stranger('GET', `/api/s/${st.id}?since=v0`)).data.g);
  assert.strictEqual((await client()('GET', '/api/join/ZZZZZZ')).data.error, 'No swap has that code. Check it with whoever is running it.');
});

test('a whole swap over HTTP, in one room: people add themselves, the organizer starts it (the server shuffles), each phone takes only its own turn, a steal passes the turn, a lock holds, the first player trades at the end - and every phone ends with the same answer', async () => {
  const st = await start({ players: ['Maya'], steals: 2 });
  const leo = await joiner(st, 'Leo'), bea = await joiner(st, 'Bea'), gran = await joiner(st, 'Gran');
  let r = await meOn(leo, st, { t: 'signup' });
  assert.strictEqual(r.status, 200, r.text); assert.strictEqual(r.data.g.players[r.data.g.you.pid].name, 'Leo'); assert.strictEqual(r.data.g.players[r.data.g.you.pid].mine, true);
  r = await meOn(bea, st, { t: 'signup', name: 'Bea B' });
  assert.strictEqual(r.data.g.players[r.data.g.you.pid].name, 'Bea B');
  assert.strictEqual((await meOn(bea, st, { t: 'signup', name: 'Twice' })).status, 409);
  // Gran's phone says it is Maya (whom the organizer typed in); nobody else can then.
  let g = await viewOf(gran, st);
  r = await meOn(gran, st, { t: 'claim', pid: pidOf(g, 'Maya') });
  assert.strictEqual(r.data.g.you.pid, pidOf(g, 'Maya'));
  assert.deepStrictEqual([(await meOn(leo, st, { t: 'claim', pid: pidOf(g, 'Maya') })).status, (await leo('POST', `/api/s/${st.id}/act`, { action: { t: 'start' } })).status, (await play(leo, st, { t: 'open', what: 'x' })).status], [409, 403, 409]);
  r = await actOn(st, { t: 'start', seed: 'listed' });
  assert.strictEqual(r.status, 200, r.text);
  g = r.data.g;
  assert.deepStrictEqual([g.order.map((id) => g.players[id].name), g.log, g.started > 0], [['Maya', 'Leo', 'Bea B'], [], true]);
  assert.strictEqual((await meOn(leo, st, { t: 'withdraw' })).status, 409);
  // Maya (Gran's phone) is up. Leo's phone cannot go for her.
  r = await play(leo, st, { t: 'open', what: 'Socks', k: 0 });
  assert.deepStrictEqual([r.status, r.data.code], [403, 'not-you']);
  r = await play(gran, st, { t: 'open', what: ' A waffle   iron ', k: 0 });
  assert.strictEqual(r.status, 200, r.text);
  assert.deepStrictEqual(r.data.g.log.map((m) => [m.t, m.what, m.by]), [['open', 'A waffle iron', 'Gran']]);
  // A second tap from the same stale screen is refused, not played for Leo.
  r = await play(st.host, st, { t: 'open', what: 'Oops', k: 0 });
  assert.deepStrictEqual([r.status, r.data.code], [409, 'stale']);
  // Leo steals it; Maya is up again and cannot take it straight back.
  r = await play(leo, st, { t: 'steal', g: 'g1', k: 1 });
  assert.strictEqual(r.status, 200, r.text);
  assert.strictEqual(C.nameOf(r.data.g, C.state(r.data.g).actor), 'Maya');
  r = await play(gran, st, { t: 'steal', g: 'g1' });
  assert.deepStrictEqual([r.status, r.data.code], [409, 'moved']);
  await play(gran, st, { t: 'open', what: 'A mug' });
  // Bea takes the waffle iron: stolen twice, locked. The organizer taps for Leo.
  r = await play(bea, st, { t: 'steal', g: 'g1' });
  assert.strictEqual(C.state(r.data.g).byId.g1.locked, true);
  r = await play(st.host, st, { t: 'open', what: 'A candle' });
  assert.deepStrictEqual([r.status, r.data.g.log[4].by, C.state(r.data.g).phase], [200, 'Ana', 'finale']);
  // The last trade is Maya's: not for the locked one.
  assert.strictEqual((await play(leo, st, { t: 'keep' })).status, 403);
  r = await play(gran, st, { t: 'swap', g: 'g1' });
  assert.deepStrictEqual([r.status, r.data.code], [409, 'locked']);
  r = await play(gran, st, { t: 'swap', g: 'g3' });
  assert.strictEqual(r.status, 200, r.text);
  const views = await Promise.all([st.host, leo, bea, gran].map((c) => viewOf(c, st)));
  for (const v of views) { const s = C.state(v); assert.deepStrictEqual([s.phase, s.steals, Object.fromEntries(s.order.map((id) => [v.players[id].name, s.byId[s.held[id]].what]))], ['done', 3, { Maya: 'A candle', Leo: 'A mug', 'Bea B': 'A waffle iron' }]); }
  assert.match(C.summary(views[0], 'https://x/'), /^🐘 Office Swap is a wrap - 3 gifts, 3 steals\. Most fought over: a waffle iron \(stolen twice\)\.\nMaya: A candle\nLeo: A mug\nBea B: A waffle iron$/);
  r = await play(gran, st, { t: 'open', what: 'More' });
  assert.deepStrictEqual([r.status, r.data.code], [409, 'over']);
  // The organizer takes the trade back, then starts over: players stay, moves go.
  r = await actOn(st, { t: 'undo' });
  assert.deepStrictEqual([C.state(r.data.g).phase, r.data.g.log.length], ['finale', 5]);
  assert.strictEqual((await leo('POST', `/api/s/${st.id}/act`, { action: { t: 'undo' } })).status, 403);
  r = await actOn(st, { t: 'restart' });
  assert.deepStrictEqual([r.data.g.started, r.data.g.log, r.data.g.order, Object.keys(r.data.g.players).length], [0, [], [], 3]);
});

test('a whole swap over HTTP, apart: everyone wraps in secret, the start waits for all of them, a number opens to what is inside, and until then no phone - the organizer’s included - is ever sent it', async () => {
  const st = await start({ where: 'remote', players: [] });
  st.host.log = [];
  const maya = await joiner(st, 'Maya'), leo = await joiner(st, 'Leo');
  maya.log = []; leo.log = [];
  await meOn(maya, st, { t: 'signup' }); await meOn(leo, st, { t: 'signup' }); await meOn(st.host, st, { t: 'signup' });
  let r = await actOn(st, { t: 'addplayers', names: ['Nan'] });
  const nan = pidOf(r.data.g, 'Nan');
  assert.strictEqual((await meOn(maya, st, { t: 'wrap', what: '' })).status, 400);
  r = await meOn(maya, st, { t: 'wrap', what: 'SECRET-MAYA socks' });
  assert.deepStrictEqual([r.status, r.data.g.you.what, Object.keys(r.data.g.wrapped).length], [200, 'SECRET-MAYA socks', 1]);
  r = await actOn(st, { t: 'start' });
  assert.deepStrictEqual([r.status, r.data.code], [400, 'unwrapped']); assert.match(r.data.error, /Leo, Ana and Nan haven’t wrapped a gift yet\./);
  await meOn(leo, st, { t: 'wrap', what: 'SECRET-LEO mug' }); await meOn(st.host, st, { t: 'wrap', what: 'SECRET-ANA candle' });
  assert.strictEqual((await meOn(leo, st, { t: 'wrap', what: 'SECRET-LEO teapot' })).data.g.you.what, 'SECRET-LEO teapot', 'changed before the start');
  assert.strictEqual((await leo('POST', `/api/s/${st.id}/act`, { action: { t: 'wrapfor', id: nan, what: 'x' } })).status, 403);
  r = await actOn(st, { t: 'wrapfor', id: nan, what: 'SECRET-NAN jam' });
  assert.deepStrictEqual(Object.keys(r.data.g.wrapped).length, 4);
  r = await actOn(st, { t: 'start', seed: 'listed' });
  assert.strictEqual(r.status, 200, r.text);
  const doc = await store.get('swaps', st.id);
  assert.deepStrictEqual([doc.wrap.slice().sort(), doc.order.length, Object.keys(doc.gifts).length], [doc.order.slice().sort(), 4, 4]);
  // Before anything is opened: each phone has seen only its own gift.
  const seen = () => ({ maya: maya.log.join('\n'), leo: leo.log.join('\n'), host: st.host.log.join('\n') });
  await viewOf(maya, st); await viewOf(leo, st); await viewOf(st.host, st);
  let s = seen();
  assert.ok(s.maya.includes('SECRET-MAYA') && !/SECRET-(LEO|ANA|NAN)/.test(s.maya));
  assert.ok(s.leo.includes('SECRET-LEO') && !/SECRET-(MAYA|ANA|NAN)/.test(s.leo));
  assert.ok(!/SECRET-(MAYA|LEO)/.test(s.host), 'the organizer is not sent the others’ gifts (Nan’s they typed themselves)');
  assert.ok(!/"wrap"|"gifts"/.test(s.maya + s.leo + s.host));
  // Maya goes first (as listed). Her own number is refused; another opens.
  const mine = (await viewOf(maya, st)).you.n;
  assert.strictEqual(doc.wrap[mine - 1], doc.order[0]);
  r = await play(maya, st, { t: 'open', n: mine });
  assert.deepStrictEqual([r.status, r.data.code], [409, 'own']);
  const other = [1, 2, 3, 4].find((n) => n !== mine);
  r = await play(maya, st, { t: 'open', n: other, what: 'A LIE' });
  assert.strictEqual(r.status, 200, r.text);
  const inside = doc.gifts[doc.wrap[other - 1]].what;
  assert.deepStrictEqual(r.data.g.log.map((m) => [m.t, m.n, m.what]), [['open', other, inside]]);
  assert.ok(!JSON.stringify(await store.get('swaps', st.id)).includes('A LIE'));
  assert.ok((await viewOf(leo, st)).log[0].what === inside, 'once opened, everyone sees it');
  // Play it out (the organizer taps for everyone): open whatever is allowed.
  for (let i = 0; i < 12; i++) {
    const g = await viewOf(st.host, st), state = C.state(g);
    if (state.phase === 'done') break;
    if (state.phase === 'finale') { await play(st.host, st, { t: 'keep' }); continue; }
    let done = false;
    for (const n of state.pile) { const x = await play(st.host, st, { t: 'open', n }); if (x.status === 200) { done = true; break; } assert.strictEqual(x.data.code, 'own'); }
    assert.ok(done);
  }
  const end = await viewOf(leo, st);
  assert.strictEqual(C.state(end).phase, 'done');
  assert.deepStrictEqual(end.wrap, doc.wrap, 'over: who brought what is told to everyone');
  assert.deepStrictEqual(C.state(end).gifts.map((x) => x.what).sort(), ['SECRET-ANA candle', 'SECRET-LEO teapot', 'SECRET-MAYA socks', 'SECRET-NAN jam']);
});

test('the shuffle is the server’s: over many starts every player turns up first, and the page cannot send an order, a log or the gifts’ numbers', async () => {
  const firsts = new Set();
  for (let i = 0; i < 30; i++) {
    const st = await start({ players: ['A', 'B', 'C'] });
    const r = await actOn(st, { t: 'start', seed: 'random', order: ['x'], started: 5, log: [{ t: 'open', p: 'x', what: 'y' }], wrap: ['x'] });
    assert.strictEqual(r.status, 200, r.text);
    assert.deepStrictEqual([r.data.g.log, r.data.g.order.length], [[], 3]);
    firsts.add(r.data.g.players[r.data.g.order[0]].name);
    await st.host('DELETE', `/api/s/${st.id}`);
  }
  assert.deepStrictEqual([...firsts].sort(), ['A', 'B', 'C']);
});

test('many phones at once: twenty taps on one gift in the same instant leave exactly one steal; twenty opens from one screen leave exactly one gift', async () => {
  const st = await start({ players: ['A', 'B', 'C', 'D', 'E'], open: true });
  const phones = await Promise.all(Array.from({ length: 20 }, (_x, i) => joiner(st, `Fan${String.fromCharCode(65 + i)}`)));
  assert.strictEqual((await viewOf(st.host, st)).phones, 20);
  await actOn(st, { t: 'start', seed: 'listed' });
  let rs = await Promise.all(phones.map((c, i) => play(c, st, { t: 'open', what: `Gift ${i}`, k: 0 })));
  assert.deepStrictEqual([rs.filter((r) => r.status === 200).length, rs.filter((r) => r.status === 409 && r.data.code === 'stale').length], [1, 19]);
  rs = await Promise.all(phones.map((c) => play(c, st, { t: 'steal', g: 'g1', k: 1 })));
  assert.deepStrictEqual([rs.filter((r) => r.status === 200).length, rs.filter((r) => r.status === 409).length], [1, 19]);
  // Without `k` the rules alone still allow only what is legal: B has it,
  // A is up and it has moved this turn.
  rs = await Promise.all(phones.map((c) => play(c, st, { t: 'steal', g: 'g1' })));
  assert.ok(rs.every((r) => r.status === 409 && r.data.code === 'moved'));
  const g = await viewOf(st.host, st), s = C.state(g);
  assert.deepStrictEqual([g.log.length, s.byId.g1.steals, g.players[s.byId.g1.holder].name, g.players[s.actor].name], [2, 1, 'B', 'A']);
  assert.strictEqual(g.v, (await store.get('swaps', st.id)).v);
});

test('only the organizer runs it: a member’s act, start, rename, undo, kick and delete are refused; "anyone can tap" is off unless the organizer turns it on; a removed phone is a stranger; the organizer cannot "leave"', async () => {
  const st = await start();
  const m = await joiner(st, 'Priya'), m2 = await joiner(st, 'Omar');
  const g0 = await viewOf(st.host, st);
  for (const action of [{ t: 'details', title: 'Mine now' }, { t: 'addplayers', names: ['Z'] }, { t: 'rename', id: pidOf(g0, 'Sam'), name: 'Z' }, { t: 'delplayer', id: pidOf(g0, 'Sam') }, { t: 'start' }, { t: 'kick', tag: g0.members[1].tag }, { t: 'restart' }, { t: 'undo' }, { t: 'wrapfor', id: pidOf(g0, 'Sam'), what: 'x' }]) {
    const r = await m('POST', `/api/s/${st.id}/act`, { action });
    assert.deepStrictEqual([r.status, r.data.code], [403, 'not-organizer'], JSON.stringify(action));
  }
  assert.strictEqual((await m('DELETE', `/api/s/${st.id}`)).status, 403);
  assert.strictEqual((await m('POST', `/api/s/${st.id}/keep`)).status, 401);
  assert.strictEqual((await st.host('DELETE', `/api/s/${st.id}/me`)).status, 409);
  assert.deepStrictEqual(JSON.stringify(await viewOf(st.host, st)), JSON.stringify(g0), 'nothing moved');
  await actOn(st, { t: 'start', seed: 'listed' });
  let r = await play(m, st, { t: 'open', what: 'Socks' });
  assert.deepStrictEqual([r.status, r.data.code], [403, 'not-you'], 'a watcher cannot tap for whoever is up');
  r = await actOn(st, { t: 'details', title: 'Office Swap', note: '', open: true });
  assert.strictEqual(r.data.g.open, true);
  assert.strictEqual((await play(m, st, { t: 'open', what: 'Socks' })).status, 200, 'now anyone who joined can');
  // A removed phone gets the same 404 as a stranger; the other stays.
  r = await actOn(st, { t: 'kick', tag: g0.members[0].tag });
  assert.deepStrictEqual(r.data.g.members.map((x) => x.name), ['Omar']);
  r = await m('GET', `/api/s/${st.id}`);
  assert.deepStrictEqual([r.status, r.data.error], [404, GONE]);
  assert.strictEqual((await play(m, st, { t: 'open', what: 'Mug' })).status, 404);
  assert.strictEqual((await viewOf(m2, st)).role, 'member');
  // Leaving: a stranger again; the player they added stays in the swap.
  const st2 = await start({ players: ['Maya'] });
  const leo = await joiner(st2, 'Leo');
  await meOn(leo, st2, { t: 'signup' });
  assert.deepStrictEqual((await leo('DELETE', `/api/s/${st2.id}/me`)).data, { ok: true });
  assert.strictEqual((await leo('GET', `/api/s/${st2.id}`)).status, 404);
  const after = await viewOf(st2.host, st2);
  assert.deepStrictEqual([after.phones, Object.keys(after.players).length], [0, 2]);
});

test('a member is never sent a key hash, an account tag or any phone’s tag - on joining, reading, playing, a refusal or after the end', async () => {
  const st = await start({ players: ['Maya', 'Sam', 'Leo'] });
  const m = client(); m.log = [];
  await joiner(st, 'Priya', m); await joiner(st, 'Omar');
  const doc = await store.get('swaps', st.id);
  const secrets = [doc.host.keyHash, ...Object.keys(doc.members)];
  assert.strictEqual(secrets.length, 3);
  await m('GET', `/api/join/${st.code}`); await m('GET', `/api/s/${st.id}`);
  await meOn(m, st, { t: 'claim', pid: Object.keys(doc.players)[0] });
  await actOn(st, { t: 'start', seed: 'listed' });
  for (const b of [{ t: 'open', what: 'Socks' }, { t: 'open', what: 'Again' }, { t: 'steal', g: 'g1' }, { t: 'steal', g: 'g9' }, { t: 'keep' }]) await play(m, st, b);
  await m('POST', `/api/s/${st.id}/act`, { action: { t: 'kick', tag: secrets[2] } });
  await play(st.host, st, { t: 'open', what: 'Mug' }); await play(st.host, st, { t: 'open', what: 'Candle' });
  await play(m, st, { t: 'keep' });
  await m('GET', `/api/s/${st.id}`);
  assert.ok(m.log.length >= 10);
  const all = m.log.join('\n');
  for (const s of secrets) assert.ok(!all.includes(s), 'a tag or key hash reached a member');
  assert.ok(!/keyHash|owner|"members"|"tag"/.test(all));
  assert.ok(!all.includes(m.cookies.yoink_k), 'the key itself is never echoed');
  assert.ok(!JSON.stringify(doc).includes(m.cookies.yoink_k) && !JSON.stringify(doc).includes(st.host.cookies.yoink_k), 'no browser key is stored');
  assert.strictEqual(C.state(await viewOf(m, st)).phase, 'done');
});

test('the same 404, word for word, for an id that never was, a malformed one, one that is not yours and one that expired - and the read that finds an expired one deletes it; the organizer deletes one at once', async () => {
  const st = await start();
  const stranger = client();
  for (const id of [st.id, 'AAAAAAAAAAAAAAAA', 'short', '..%2f..%2fetc', 'x'.repeat(200)]) {
    for (const [method, p, body] of [['GET', `/api/s/${id}`], ['POST', `/api/s/${id}/play`, { t: 'open', what: 'x' }], ['POST', `/api/s/${id}/act`, { action: { t: 'start' } }], ['POST', `/api/s/${id}/me`, { action: { t: 'signup' } }], ['DELETE', `/api/s/${id}/me`], ['DELETE', `/api/s/${id}`]]) {
      const r = await stranger(method, p, body);
      assert.deepStrictEqual([r.status, r.data], [404, { error: GONE, code: 'gone' }], `${method} ${p}`);
    }
  }
  const m = await joiner(st);
  await store.merge('swaps', st.id, { updatedAt: new Date(Date.now() - 31 * 86400000).toISOString() });
  assert.deepStrictEqual((await m('GET', `/api/s/${st.id}`)).data, { error: GONE, code: 'gone' });
  assert.strictEqual(await store.get('swaps', st.id), null, 'the read deleted it');
  const st2 = await start();
  await store.merge('swaps', st2.id, { updatedAt: new Date(Date.now() - 31 * 86400000).toISOString() });
  assert.strictEqual((await client()('GET', `/api/join/${st2.code}`)).status, 404);
  assert.strictEqual(await store.get('swaps', st2.id), null);
  // A move keeps it alive: updatedAt moves with every change.
  const st3 = await start();
  await store.merge('swaps', st3.id, { updatedAt: new Date(Date.now() - 29 * 86400000).toISOString() });
  await actOn(st3, { t: 'start' });
  assert.ok(Date.now() - Date.parse((await store.get('swaps', st3.id)).updatedAt) < 5000);
  assert.deepStrictEqual((await st3.host('DELETE', `/api/s/${st3.id}`)).data, { ok: true });
  assert.strictEqual(await store.get('swaps', st3.id), null);
  assert.strictEqual((await st3.host('GET', `/api/s/${st3.id}`)).status, 404);
});

test('the limiters: thirty distinct wrong codes and an address waits, even with the right one (the same dead id over and over is not guessing); ten new swaps an address an hour; 120 phones a swap', async () => {
  const st = await start();
  const dead = client('198.51.100.7');
  for (let i = 0; i < 40; i++) assert.strictEqual((await dead('GET', '/api/s/AAAAAAAAAAAAAAAA')).status, 404, 'a phone left open on a dead id is never blocked');
  const guess = client('198.51.100.8');
  const letters = C.CODE_ALPHABET;
  for (let i = 0; i < LIMITS.missesPerIp; i++) assert.strictEqual((await guess('GET', `/api/join/ZZZZ${letters[i % 32]}${letters[(i / 32) | 0]}`)).status, 404);
  const blocked = await guess('GET', `/api/join/${st.code}`);
  assert.deepStrictEqual([blocked.status, blocked.data.error], [429, 'Too many wrong codes from here. Try again in a few minutes.']);
  assert.strictEqual((await client('198.51.100.9')('GET', `/api/join/${st.code}`)).status, 200, 'another address is unaffected');
  const many = '198.51.100.10';
  for (let i = 0; i < LIMITS.swapsPerIp; i++) assert.strictEqual((await client(many)('POST', '/api/swaps', NEW())).status, 200);
  const over = await client(many)('POST', '/api/swaps', NEW());
  assert.deepStrictEqual([over.status, over.data.error], [429, 'That’s 10 swaps from here this hour. Try again later.']);
  const full = {}; for (let i = 0; i < C.LIMITS.members; i++) full[TAG(i)] = { name: 'Fan', ts: i };
  await store.merge('swaps', st.id, { members: full });
  const late = await client()('POST', `/api/join/${st.code}`, { name: 'Late' });
  assert.deepStrictEqual([late.status, late.data.error], [409, 'This swap has 120 phones in it - that’s the most one can have.']);
});

test('hostile input: a huge body is a 413, broken JSON a 400, markup never comes back, a move and an action carry nothing beyond their own fields, and names that look like object keys are just names', async () => {
  const c = client();
  assert.strictEqual((await c('POST', '/api/swaps', JSON.stringify({ name: 'Ana', title: 'x'.repeat(20000) }))).status, 413);
  const broken = await c('POST', '/api/swaps', '{"name": ');
  assert.deepStrictEqual([broken.status, broken.data.error], [400, 'That request could not be read.']);
  assert.strictEqual((await c('POST', '/api/swaps', NEW({ title: '<img src=x onerror=alert(1)>' }))).status, 400);
  assert.strictEqual((await c('POST', '/api/swaps', NEW({ players: ['<script>'] }))).status, 400);
  const st = await start({ name: 'Ana', title: `Swap${RLO}${ZW} of   swaps`, players: ['constructor', '__proto__', 'toString', 'hasOwnProperty'] });
  assert.strictEqual(st.g.title, 'Swap of swaps');
  assert.deepStrictEqual(Object.values(st.g.players).map((p) => p.name).sort(), ['constructor', 'hasOwnProperty', 'proto', 'toString']);
  await actOn(st, { t: 'start', seed: 'listed' });
  assert.strictEqual((await play(st.host, st, { t: 'open', what: '<img src=x onerror=alert(1)>' })).status, 400);
  assert.strictEqual((await play(st.host, st, { t: 'open', what: `ring ${PHONE}` })).status, 400);
  let r = await play(st.host, st, { t: 'open', what: 'Socks', p: 'someone', by: '<b>Mallory</b>', at: 1, g: 'g7', n: 9, steals: 0, locked: true, holder: 'x' });
  assert.strictEqual(r.status, 200, r.text);
  assert.deepStrictEqual(Object.keys(r.data.g.log[0]).sort(), ['at', 'by', 'p', 't', 'what']); assert.strictEqual(r.data.g.log[0].by, 'Ana');
  for (const g of ['__proto__', 'constructor', 'g1.what', 'log', '', 'g0', 'g99']) assert.strictEqual((await play(st.host, st, { t: 'steal', g })).status, 404, g);
  for (const body of [{}, [], { t: null }, { t: '__proto__' }, { t: 'undo' }]) assert.strictEqual((await play(st.host, st, body)).status, 400, JSON.stringify(body));
  for (const body of [{ action: null }, { action: 'start' }, { action: { t: '__proto__' } }, {}, []]) assert.strictEqual((await st.host('POST', `/api/s/${st.id}/act`, body)).status, 400);
  const m = await joiner(st, 'Priya');
  r = await meOn(m, st, { t: 'claim', pid: '__proto__' });
  assert.strictEqual(r.status, 404);
  const doc = await store.get('swaps', st.id);
  assert.ok(!JSON.stringify(doc).includes('<') && !JSON.stringify(doc).includes('Mallory'));
  assert.deepStrictEqual(Object.keys(doc).sort(), ['code', 'createdAt', 'finale', 'gifts', 'host', 'id', 'log', 'members', 'note', 'open', 'order', 'players', 'signup', 'started', 'steals', 'title', 'updatedAt', 'v', 'where', 'wrap']);
});

test('signed in (free): the organizer keeps a swap on their account and opens it as the organizer on another phone; a member’s seat is never tied to an account; nothing is filed under the account id or the email', async () => {
  const host = client();
  const st = await start({}, host);
  assert.strictEqual((await host('POST', `/api/s/${st.id}/keep`)).status, 401, 'not signed in');
  await register('ana.yoink', host);
  assert.deepStrictEqual((await host('GET', '/api/me')).data, { signedIn: true, email: mail('ana.yoink'), keep: true });
  assert.deepStrictEqual((await host('POST', `/api/s/${st.id}/keep`)).data, { ok: true });
  const before = (await store.get('swaps', st.id)).v;
  assert.deepStrictEqual((await host('POST', `/api/s/${st.id}/keep`)).data, { ok: true });
  assert.strictEqual((await store.get('swaps', st.id)).v, before, 'keeping changes nothing anyone is shown');
  const other = client();
  const login = await other('POST', '/api/auth/login', { email: mail('ana.yoink'), password: 'a long enough password' });
  assert.strictEqual(login.status, 200, login.text);
  const mine = await other('GET', '/api/mine');
  assert.deepStrictEqual(mine.data.list.map((x) => [x.id, x.title, x.where, x.role]), [[st.id, 'Office Swap', 'room', 'host']]);
  assert.strictEqual(other.cookies.yoink_k, undefined);
  assert.strictEqual((await viewOf(other, st)).role, 'host');
  assert.strictEqual((await other('POST', `/api/s/${st.id}/act`, { action: { t: 'start' } })).status, 200);
  assert.strictEqual((await play(other, st, { t: 'open', what: 'Socks' })).data.g.log[0].by, 'Ana');
  const m = await joiner(st, 'Priya'); await register('priya.yoink', m);
  assert.strictEqual((await m('POST', `/api/s/${st.id}/keep`)).status, 403);
  assert.deepStrictEqual((await m('GET', '/api/mine')).data, { list: [] });
  const outsider = await register('omar.yoink');
  assert.strictEqual((await outsider('GET', `/api/s/${st.id}`)).status, 404);
  assert.deepStrictEqual((await other('DELETE', `/api/mine/${st.id}`)).data, { ok: true });
  assert.deepStrictEqual((await other('GET', '/api/mine')).data, { list: [] });
  assert.strictEqual((await other('DELETE', '/api/mine/not-an-id')).status, 400);
  await host('POST', `/api/s/${st.id}/keep`);
  await host('DELETE', `/api/s/${st.id}`);
  assert.deepStrictEqual((await host('GET', '/api/mine')).data, { list: [] });
});

test('what the store holds: swaps and the accounts’ lists - and in them no browser key, no account id, no email address; the accounts live in the shared identity store', async () => {
  const host = await register('store.yoink');
  const st = await start({}, host);
  await host('POST', `/api/s/${st.id}/keep`);
  const m = await seat(st, 'Maya');
  await actOn(st, { t: 'start', seed: 'listed' }); await play(m, st, { t: 'open', what: 'Socks' });
  const swaps = await store.list('swaps'), mine = await store.list('mine');
  assert.ok(swaps.length > 0 && mine.length > 0);
  const all = JSON.stringify([swaps, mine]);
  assert.ok(!all.includes(AT) && !all.includes('example.com'), 'an email address is stored');
  for (const c of [host, m]) assert.ok(!all.includes(c.cookies.yoink_k), 'a browser key is stored');
  const me = (await host('GET', '/api/auth/me')).data;
  const uid = me.user ? me.user.id : me.id;
  if (uid) assert.ok(!all.includes(uid), 'an account id is stored');
  const doc = await store.get('swaps', st.id);
  assert.deepStrictEqual(Object.keys(doc.host).sort(), ['keyHash', 'name', 'owner']);
  assert.deepStrictEqual(Object.values(doc.members).map((x) => Object.keys(x).sort()), [['name', 'pid', 'ts']]);
  assert.deepStrictEqual(Object.keys(doc.log[0]).sort(), ['at', 'by', 'p', 't', 'what']);
  assert.deepStrictEqual(Object.keys(mine.find((x) => x.s && x.s[st.id])).sort(), ['id', 'owner', 's', 'updatedAt']);
  assert.ok(identityStore);
});

/* ---------------- run ---------------- */

(async () => {
  const hostApp = express();
  hostApp.set('trust proxy', 1);
  hostApp.use('/yoink', app);
  const server = http.createServer(hostApp).listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/yoink`;
  let failed = 0;
  for (const t of tests) {
    try { await t.fn(); console.log(`  ok  ${t.name}`); } catch (err) { failed++; console.log(`  FAIL ${t.name}\n       ${err.stack.split('\n').slice(0, 8).join('\n       ')}`); }
  }
  server.close();
  console.log(`\n${tests.length - failed}/${tests.length} passed`);
  process.exit(failed ? 1 : 0);
})();
