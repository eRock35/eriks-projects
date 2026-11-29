// The rules first (text, codes, what a cup may hold, the bracket, the round
// robin and its table, the tables, a result, the organizer's door, what
// anyone does for themselves, what each phone is shown, the words, the
// example, the storage module), then the look, the page's promises and the
// copy, then end to end against the memory store:
//   CHAMP_MEMORY=1 node test/run.js   (or `npm test`)
//
// The HTTP half drives the real Express app mounted under /champ, the way
// the lab mounts it, so the key cookie's path, the parser and the limiters
// run as deployed. Every name here is made up; phone numbers are built from
// pieces so no file carries one.

const assert = require('assert');
const fs = require('fs');
const http = require('http');
const path = require('path');
const { spawnSync } = require('child_process');
const express = require('express');

if (process.env.CHAMP_MEMORY !== '1') {
  console.error('run with CHAMP_MEMORY=1');
  process.exit(1);
}

const { app, store, identityStore, LIMITS } = require('../server');
const C = require('../public/champ-core');
const D = require('../public/demo');
const S = require('../public/champ-store');
const G = require('../lib/cups');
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

/* A cup built by hand for the rules. Players are P1..Pn in listed order,
 * with ids p00001.. so a seed is easy to read. */
const NOW = Date.parse('2026-11-29T15:00:00Z');
const pid = (i) => `p${String(i).padStart(5, '0')}`;
const HOST = { role: 'host', tag: 'seat', name: 'Ana', pid: '' };
const TAG = (n) => `tag${String(n).padStart(3, '0')}${'x'.repeat(26)}`;
const MEM = (n, name) => ({ role: 'member', tag: TAG(n), name: name || 'Priya', pid: '' });
function cup(n, over) {
  let doc = { id: 'AAAAbbbbCCCCdddd', code: 'MAPLE2', title: 'Garage Cup', game: 'Ping-pong', format: 'ko', tables: 1, open: true, signup: true, v: 1, host: { name: 'Ana', keyHash: 'h' }, players: {}, members: {}, started: 0, order: [], res: {}, on: {}, updatedAt: new Date(NOW).toISOString(), ...(over || {}) };
  if (n) doc = C.patch(doc, C.act(doc, { t: 'addplayers', names: Array.from({ length: n }, (_x, i) => `P${i + 1}`) }, { now: NOW, ids: Array.from({ length: n }, (_x, i) => pid(i + 1)) }));
  return doc;
}
const begin = (doc, seed, rand) => C.patch(doc, C.act(doc, { t: 'start', seed: seed || 'listed' }, { now: NOW + 1, rand: rand || (() => 0) }));
const started = (n, over) => begin(cup(n, over));
const rep = (doc, mid, body, who) => C.patch(doc, C.report(doc, mid, body, who || HOST, { now: NOW + 100 + Object.keys(doc.res).length }));
const names = (doc, m) => `${m.a ? C.nameOf(doc, m.a) : '-'} v ${m.b ? C.nameOf(doc, m.b) : '-'}`;

/* ================================================================== *
 * The rules
 * ================================================================== */

test('text: cleaned to one line and a length; a first name is letters only, a player may be a team; an email address, a link, a phone number and markup are refused with a reason', () => {
  assert.strictEqual(C.line('  a \n b\t c  ', 20), 'a b c');
  assert.strictEqual(C.line(`a${ZW}b${RLO}c`, 20), 'abc');
  assert.strictEqual(C.line('<b>hi</b> there', 20), 'hi there');
  assert.strictEqual(Array.from(C.line('x'.repeat(500), 60)).length, 60);
  assert.strictEqual(C.cleanName('  maya  '), 'maya');
  assert.strictEqual(C.cleanName('Maya 2 <script>'), 'Maya');
  assert.strictEqual(C.cleanName('12345'), '');
  assert.strictEqual(C.cleanName('x'.repeat(50)).length, C.LIMITS.name);
  assert.strictEqual(C.cleanPlayer('Dad & Leo'), 'Dad & Leo');
  assert.strictEqual(C.cleanPlayer('Team 2'), 'Team 2');
  assert.strictEqual(C.cleanPlayer(' -- '), '');
  assert.strictEqual(C.cleanPlayer('O’Neil-Smith Jr.'), 'O’Neil-Smith Jr.');
  assert.strictEqual(Array.from(C.cleanPlayer('y'.repeat(90))).length, C.LIMITS.player);
  for (const bad of [`sam${AT}example.com`, `sam${FW_AT}example.com`, 'see https://example.com', 'www.example.com', PHONE, `call ${PHONE.replace(/ /g, '-')}`]) {
    assert.ok(C.refuse(bad), bad);
    throwsWith(() => C.cleanPlayer(bad), 400);
    throwsWith(() => C.field(bad, 60, 'The name'), 400, /^The name: /);
  }
  throwsWith(() => C.cleanPlayer('<img src=x>'), 400, /markup/);
  assert.strictEqual(C.refuse('Table 12, first to 21'), '');
  assert.strictEqual(C.esc(`<a href="x">'&`), '&lt;a href=&quot;x&quot;&gt;&#39;&amp;');
  assert.strictEqual(C.plural(1, 'match', 'matches'), '1 match'); assert.strictEqual(C.plural(3, 'match', 'matches'), '3 matches');
  assert.strictEqual(C.initials('Grandpa Joe'), 'GJ'); assert.strictEqual(C.initials('Maya'), 'MA');
  assert.strictEqual(C.list(['A']), 'A'); assert.strictEqual(C.list(['A', 'B', 'C']), 'A, B and C');
});

test('codes and ids: six characters open a tournament; no 0, O, 1 or I; typed any way they read the same; a match id is r<round>m<index>', () => {
  assert.ok(!/[01OI]/.test(C.CODE_ALPHABET)); assert.strictEqual(C.CODE_ALPHABET.length, 32);
  assert.strictEqual(C.normalizeCode(' png-246 '), 'PNG246');
  assert.ok(C.isCode('PNG246')); assert.ok(!C.isCode('PNG24')); assert.ok(!C.isCode('PNG240')); assert.ok(!C.isCode(null));
  assert.strictEqual(C.formatCode('png246'), 'PNG-246');
  for (let i = 0; i < 50; i++) { assert.ok(C.isCode(G.newCode())); assert.ok(C.isGid(G.newGid())); assert.ok(C.isId(C.newId(G.rand, 8, 'p'))); }
  assert.ok(C.isTag(G.tagOf(G.newKey(), G.newGid())));
  assert.notStrictEqual(G.tagOf('k'.repeat(22), 'a'.repeat(16)), G.tagOf('k'.repeat(22), 'b'.repeat(16)), 'a different tag in every cup');
  for (const ok of ['r1m0', 'r5m15', 'r11m2']) assert.ok(C.isMid(ok), ok);
  for (const bad of ['r0m0', 'm1r1', 'r1m', 'r1m100', '__proto__', 'constructor', '', null, 7]) assert.ok(!C.isMid(bad), String(bad));
  assert.strictEqual(C.intIn('7', 1, 8, null), 7); assert.strictEqual(C.intIn('07x', 1, 8, null), null); assert.strictEqual(C.intIn(9, 1, 8, 1), 1); assert.strictEqual(C.intIn(1.5, 1, 8, 1), 1);
});

test('a cup’s details: a name is needed; a knockout or a round robin; 1 to 8 tables; refused with a reason, never quietly changed', () => {
  assert.deepStrictEqual(C.cleanCup({ title: ' Garage  Cup ' }), { title: 'Garage Cup', game: '', format: 'ko', tables: 1, open: true, signup: true });
  assert.deepStrictEqual(C.cleanCup({ title: 'x', game: 'Pool', format: 'rr', tables: '3', open: false, signup: false }), { title: 'x', game: 'Pool', format: 'rr', tables: 3, open: false, signup: false });
  throwsWith(() => C.cleanCup({}), 400, /name/);
  throwsWith(() => C.cleanCup({ title: 'x', format: 'swiss' }), 400, /knockout or a round robin/);
  for (const t of [0, 9, -1, 1.5, 'two', null]) throwsWith(() => C.cleanCup({ title: 'x', tables: t }), 400, /Tables/);
  throwsWith(() => C.cleanCup({ title: `mail me ${AT} home` }), 400);
  throwsWith(() => C.cleanCup({ title: 'x', game: 'http://x.example' }), 400, /The game: No links/);
  assert.strictEqual(C.maxPlayers('ko'), 32); assert.strictEqual(C.maxPlayers('rr'), 12);
  const old = cup(2, { updatedAt: new Date(NOW - 31 * 86400000).toISOString() });
  assert.ok(C.expired(old, NOW)); assert.ok(!C.expired(cup(2), NOW + 29 * 86400000)); assert.ok(C.expired({}, NOW), 'no date fails closed');
});

test('the bracket: seeds sit so 1 and 2 can only meet in the final; any number from 2 to 32 works, with byes for the top seeds and never two byes meeting; n players is always n-1 matches', () => {
  assert.deepStrictEqual(C.seedSlots(2), [1, 2]);
  assert.deepStrictEqual(C.seedSlots(4), [1, 4, 2, 3]);
  assert.deepStrictEqual(C.seedSlots(8), [1, 8, 4, 5, 2, 7, 3, 6]);
  assert.deepStrictEqual(C.seedSlots(16).slice(0, 4), [1, 16, 8, 9]);
  for (let n = 2; n <= 32; n++) {
    const doc = started(n);
    const s = C.schedule(doc);
    let size = 2; while (size < n) size *= 2;
    assert.strictEqual(s.size, size); assert.strictEqual(s.rounds.length, Math.log2(size));
    assert.strictEqual(s.total, n - 1, `${n} players`); assert.strictEqual(s.played, 0);
    const r1 = s.rounds[0].matches;
    assert.strictEqual(r1.filter((m) => m.bye).length, size - n);
    for (const m of r1) { assert.ok(m.a || m.b, 'two byes met'); if (m.bye) assert.ok(doc.order.indexOf(m.w) < size - n, 'a bye went to a low seed'); }
    const seen = r1.flatMap((m) => [m.a, m.b]).filter(Boolean);
    assert.deepStrictEqual(seen.slice().sort(), doc.order.slice().sort(), 'everyone is in round one exactly once');
    assert.strictEqual(s.rounds[s.rounds.length - 1].name, 'Final');
    // Play it out: the higher seed always wins, so seed 1 is champion and meets seed 2 in the final.
    let d = doc, guard = 0;
    for (;;) {
      const open = C.schedule(d).list.filter((m) => m.ready && !m.done);
      if (!open.length) break;
      const m = open[0];
      d = rep(d, m.id, { w: d.order.indexOf(m.a) < d.order.indexOf(m.b) ? 'a' : 'b' });
      assert.ok(++guard < 40);
    }
    const st = C.statusOf(d);
    assert.deepStrictEqual([st.phase, st.played, st.total, st.champs], ['done', n - 1, n - 1, [pid(1)]]);
    assert.deepStrictEqual([st.final.a, st.final.b].sort(), [pid(1), pid(2)], `${n}: seeds 1 and 2 meet in the final`);
    assert.deepStrictEqual(d.on, {}, 'no table is held once it is over');
  }
  const s8 = C.schedule(started(8));
  assert.deepStrictEqual(s8.rounds.map((r) => r.name), ['Quarter-finals', 'Semi-finals', 'Final']);
  assert.deepStrictEqual(s8.rounds[0].matches.map((m) => names(started(8), m)), ['P1 v P8', 'P4 v P5', 'P2 v P7', 'P3 v P6']);
  assert.strictEqual(C.schedule(started(32)).rounds[0].name, 'Round of 32');
  assert.strictEqual(C.matchName('ko', s8.rounds[1].matches[1], 3), 'Semi-final 2'); assert.strictEqual(C.matchName('ko', s8.rounds[2].matches[0], 3), 'Final');
  assert.deepStrictEqual(s8.byId.r1m3.next, 'r2m1'); assert.strictEqual(s8.byId.r3m0.next, null);
  // Not started, or one player: nothing to draw.
  assert.deepStrictEqual(C.schedule(cup(5)).rounds, []); assert.strictEqual(C.statusOf(cup(5)).phase, 'setup');
});

test('a round robin: everyone plays everyone exactly once, nobody twice in a round, an odd number sits one out each round', () => {
  for (let n = 2; n <= 12; n++) {
    const doc = started(n, { format: 'rr' });
    const s = C.schedule(doc);
    assert.strictEqual(s.total, n * (n - 1) / 2, `${n} players`);
    assert.strictEqual(s.rounds.length, n % 2 ? n : n - 1);
    const pairs = new Set();
    for (const rd of s.rounds) {
      const inRound = new Set();
      for (const m of rd.matches) {
        assert.ok(m.a && m.b && m.a !== m.b && m.ready && !m.bye);
        for (const p of [m.a, m.b]) { assert.ok(!inRound.has(p), 'twice in one round'); inRound.add(p); }
        const k = [m.a, m.b].sort().join('|'); assert.ok(!pairs.has(k), 'met twice'); pairs.add(k);
      }
      if (n % 2) { assert.ok(rd.rest && !inRound.has(rd.rest)); assert.strictEqual(inRound.size, n - 1); } else { assert.strictEqual(rd.rest, null); assert.strictEqual(inRound.size, n); }
    }
    assert.strictEqual(pairs.size, n * (n - 1) / 2);
    if (n % 2) assert.strictEqual(new Set(s.rounds.map((r) => r.rest)).size, n, 'everyone sits out once');
  }
});

test('the round robin’s table: two points a win, one a draw; level on points goes to the match between them, then the score difference, then the score; level on all of it shares the place - and the champion', () => {
  let d = started(4, { format: 'rr' });
  const id = (a, b) => C.schedule(d).list.find((m) => (m.a === pid(a) && m.b === pid(b)) || (m.a === pid(b) && m.b === pid(a)));
  const play = (a, b, sa, sb) => { const m = id(a, b); d = rep(d, m.id, m.a === pid(a) ? { sa, sb } : { sa: sb, sb: sa }); };
  play(1, 2, 21, 10); play(3, 4, 21, 19);
  let t = C.standings(d);
  assert.deepStrictEqual(t.map((r) => [r.name, r.p, r.w, r.l, r.diff, r.pts, r.rank]), [['P1', 1, 1, 0, 11, 2, 1], ['P3', 1, 1, 0, 2, 2, 2], ['P4', 1, 0, 1, -2, 0, 3], ['P2', 1, 0, 1, -11, 0, 4]]);
  assert.strictEqual(C.statusOf(d).phase, 'live');
  // P3 beats P1: both on 2 points after two - head to head puts P3 above despite the worse difference.
  play(1, 3, 20, 21); play(2, 4, 21, 0);
  t = C.standings(d);
  assert.deepStrictEqual(t.map((r) => r.name), ['P3', 'P1', 'P2', 'P4']);
  assert.ok(t[1].diff > t[0].diff - 100 && t[0].pts === 4 && t[1].pts === 2);
  play(1, 4, 21, 5); play(2, 3, 15, 15);
  t = C.standings(d);
  assert.deepStrictEqual(t.map((r) => [r.name, r.w, r.d, r.l, r.pts, r.rank]), [['P3', 2, 1, 0, 5, 1], ['P1', 2, 0, 1, 4, 2], ['P2', 1, 1, 1, 3, 3], ['P4', 0, 0, 3, 0, 4]]);
  const st = C.statusOf(d);
  assert.deepStrictEqual([st.phase, st.played, st.total, st.champs], ['done', 6, 6, [pid(3)]]);
  assert.match(C.summary(d, 'https://x/champ/'), /P3 won Garage Cup - 4 players, 6 matches\.$/);
  // A three-way circle with no scores: all level, all share first.
  let c = started(3, { format: 'rr' });
  for (const m of C.schedule(c).list) c = rep(c, m.id, { w: 'a' });
  const circ = C.standings(c);
  if (new Set(circ.map((r) => r.pts)).size === 1) { assert.deepStrictEqual(circ.map((r) => r.rank), [1, 1, 1]); assert.strictEqual(C.statusOf(c).champs.length, 3); assert.match(C.summary(c, 'b/'), /share Garage Cup/); }
  else assert.strictEqual(circ[0].rank, 1);
  // Winner-only results count wins and never invent a score.
  let w = started(2, { format: 'rr' }); w = rep(w, 'r1m0', { w: 'd' });
  assert.deepStrictEqual(C.standings(w).map((r) => [r.d, r.pts, r.pf, r.rank]), [[1, 1, 0, 1], [1, 1, 0, 1]]);
});

test('the tables: a match keeps its table until it has a result; a free table takes the next match whose players are not already playing; fewer tables hands the extra matches back', () => {
  let d = started(8, { tables: 2 });
  assert.deepStrictEqual(d.on, { r1m0: 1, r1m1: 2 });
  d = rep(d, 'r1m1', { w: 'a' });
  assert.deepStrictEqual(d.on, { r1m0: 1, r1m2: 2 }, 'table 2 came free and took the next match; table 1 kept its own');
  d = rep(d, 'r1m0', { w: 'a' });
  assert.deepStrictEqual(d.on, { r1m2: 2, r1m3: 1 });
  d = rep(d, 'r1m2', { w: 'a' });
  assert.deepStrictEqual(d.on, { r1m3: 1, r2m0: 2 }, 'the first semi-final is ready and takes the free table');
  d = rep(d, 'r2m0', { w: 'a' });
  assert.deepStrictEqual(d.on, { r1m3: 1 }, 'the other semi-final waits for its last player: table 2 stays free');
  d = rep(d, 'r1m3', { w: 'b' });
  assert.deepStrictEqual(d.on, { r2m1: 1 });
  // A round robin of 4 on 2 tables: nobody is on two tables at once.
  let r = started(4, { format: 'rr', tables: 2 });
  for (let i = 0; i < 6; i++) {
    const s = C.schedule(r), on = s.list.filter((m) => m.table);
    const busy = on.flatMap((m) => [m.a, m.b]); assert.strictEqual(new Set(busy).size, busy.length, 'a player on two tables');
    assert.strictEqual(new Set(on.map((m) => m.table)).size, on.length);
    assert.ok(on.length >= 1);
    r = rep(r, on[0].id, { w: 'a' });
  }
  assert.strictEqual(C.statusOf(r).phase, 'done');
  // More tables than matches: only what is ready is placed. Then fewer.
  let t = started(8, { tables: 8 });
  assert.deepStrictEqual(Object.keys(t.on).sort(), ['r1m0', 'r1m1', 'r1m2', 'r1m3']);
  t = C.patch(t, C.act(t, { t: 'details', title: 'Garage Cup', tables: 1 }, { now: NOW }));
  assert.deepStrictEqual(t.on, { r1m0: 1 }); assert.strictEqual(t.tables, 1);
  t = C.patch(t, C.act(t, { t: 'details', title: 'Garage Cup', tables: 3 }, { now: NOW }));
  assert.deepStrictEqual(t.on, { r1m0: 1, r1m1: 2, r1m2: 3 });
  // Rubbish in `on` is dropped, never trusted.
  const junk = { ...started(4), on: { r1m0: 1, r9m9: 1, r1m1: 'x', constructor: 2 } };
  const c = C.tablesChange(junk);
  assert.deepStrictEqual(c.del.sort(), ['on.constructor', 'on.r1m1', 'on.r9m9']); assert.deepStrictEqual(c.set, {});
  assert.deepStrictEqual(C.schedule(junk).list.filter((m) => m.table).map((m) => m.id), ['r1m0']);
});

test('a result: both scores or just who won; a knockout needs a winner; anyone in the cup records one that is not in, only the organizer changes or clears one; a result is fixed once the match it feeds has been played', () => {
  assert.deepStrictEqual(C.cleanResult({ sa: 11, sb: 8 }, 'ko'), { w: 'a', sa: 11, sb: 8 });
  assert.deepStrictEqual(C.cleanResult({ sa: '3', sb: '21' }, 'ko'), { w: 'b', sa: 3, sb: 21 });
  assert.deepStrictEqual(C.cleanResult({ sa: 2, sb: 2 }, 'rr'), { w: 'd', sa: 2, sb: 2 });
  assert.deepStrictEqual(C.cleanResult({ w: 'b', sa: '', sb: null }, 'ko'), { w: 'b' });
  throwsWith(() => C.cleanResult({ sa: 2, sb: 2 }, 'ko'), 400, /needs a winner/);
  throwsWith(() => C.cleanResult({ w: 'd' }, 'ko'), 400, /needs a winner/);
  for (const bad of [{ sa: 5 }, { sa: 5, sb: -1 }, { sa: 5, sb: 1000 }, { sa: 1.5, sb: 2 }, { sa: 'x', sb: 2 }]) throwsWith(() => C.cleanResult(bad, 'rr'), 400, /both scores/);
  for (const bad of [{}, { w: 'c' }, { w: pid(1) }, null, 'a']) throwsWith(() => C.cleanResult(bad, 'rr'), 400, /who won/);

  const d0 = started(4);
  throwsWith(() => C.report(cup(4), 'r1m0', { w: 'a' }, HOST, { now: NOW }), 409, /hasn’t started/);
  for (const mid of ['r9m9', 'x', '__proto__', null, 'r1m2']) throwsWith(() => C.report(d0, mid, { w: 'a' }, HOST, { now: NOW }), 404);
  throwsWith(() => C.report(d0, 'r2m0', { w: 'a' }, HOST, { now: NOW }), 409, /waiting for its players/);
  throwsWith(() => C.report(started(3), 'r1m0', { w: 'a' }, HOST, { now: NOW }), 404, undefined); // a bye is not a match
  // A member records; the result carries who and when, and nothing else that was sent.
  let d = C.patch(d0, C.report(d0, 'r1m0', { sa: 11, sb: 9, w: 'b', at: 1, by: 'Mallory', extra: '<b>' }, MEM(1), { now: NOW + 5 }));
  assert.deepStrictEqual(d.res.r1m0, { w: 'a', sa: 11, sb: 9, at: NOW + 5, by: 'Priya' });
  assert.strictEqual(C.schedule(d).byId.r2m0.a, pid(1));
  // A member cannot change or clear it; the organizer can.
  throwsWith(() => C.report(d, 'r1m0', { w: 'b' }, MEM(2), { now: NOW }), 403, /Only the organizer can change it/);
  throwsWith(() => C.report(d, 'r1m0', { clear: true }, MEM(1), { now: NOW }), 403);
  d = rep(d, 'r1m0', { w: 'b' });
  assert.strictEqual(C.schedule(d).byId.r2m0.a, pid(4), 'the other player goes through instead');
  assert.ok(!('sa' in d.res.r1m0), 'the old score went with the old result');
  // Closed to members.
  throwsWith(() => C.report({ ...d, open: false }, 'r1m1', { w: 'a' }, MEM(1), { now: NOW }), 403, /Only the organizer records/);
  // Once the final is played, the semi-finals are fixed - until the final is cleared.
  d = rep(d, 'r1m1', { w: 'a' }); d = rep(d, 'r2m0', { sa: 11, sb: 2 });
  assert.deepStrictEqual(C.statusOf(d).champs, [pid(4)]);
  throwsWith(() => C.report(d, 'r1m0', { w: 'a' }, HOST, { now: NOW }), 409, /next match has already been played/);
  throwsWith(() => C.report(d, 'r1m1', { clear: true }, HOST, { now: NOW }), 409);
  d = rep(d, 'r2m0', { clear: true });
  assert.strictEqual(C.statusOf(d).phase, 'live'); assert.deepStrictEqual(d.on, { r2m0: 1 }, 'the final is back on the table');
  d = rep(d, 'r1m0', { clear: true });
  assert.deepStrictEqual(d.on, { r1m0: 1 }, 'the final lost a player and gave its table back');
  assert.deepStrictEqual(C.report(d, 'r1m0', { clear: true }, HOST, { now: NOW }), { set: {}, del: [] }, 'clearing nothing changes nothing');
  // A stale result under a match whose players changed is never read.
  const stale = { ...d, res: { ...d.res, r2m0: { w: 'a', at: 1, by: 'x' } } };
  assert.strictEqual(C.schedule(stale).byId.r2m0.done, false);
  // In a round robin any result can be changed by the organizer at any time.
  let r = started(3, { format: 'rr' });
  for (const m of C.schedule(r).list) r = rep(r, m.id, { w: 'a' });
  const first = C.schedule(r).list[0].id;
  r = rep(r, first, { sa: 1, sb: 1 }); assert.strictEqual(r.res[first].w, 'd');
});

test('the organizer’s one door: details, players added (a clash, a full draw and a bad name refuse the lot), renamed, removed; the start (the dice are handed in); starting over; a phone removed; nothing else is read', () => {
  let d = cup(0);
  throwsWith(() => C.act(d, { t: 'start' }, { now: NOW, rand: () => 0 }), 400, /at least two/);
  d = C.patch(d, C.act(d, { t: 'addplayers', names: ['Maya', '  ', 'Sam', 'Dad & Leo'] }, { now: NOW, ids: [pid(1), pid(2), pid(3), pid(4)] }));
  assert.deepStrictEqual(C.playerIds(d).map((id) => d.players[id].name), ['Maya', 'Sam', 'Dad & Leo']);
  throwsWith(() => C.act(d, { t: 'addplayers', names: ['Bea', 'maya'] }, { now: NOW, ids: [pid(5), pid(6)] }), 400, /already a maya/);
  throwsWith(() => C.act(d, { t: 'addplayers', names: ['Bea', 'Béa'] }, { now: NOW, ids: [pid(5), pid(6)] }), 400, /already a/);
  throwsWith(() => C.act(d, { t: 'addplayers', names: ['Bea', `x${AT}y.example`] }, { now: NOW, ids: [pid(5), pid(6)] }), 400, /email/);
  throwsWith(() => C.act(d, { t: 'addplayers', names: ['', ' '] }, { now: NOW, ids: [pid(5), pid(6)] }), 400, /Type a name/);
  throwsWith(() => C.act(d, { t: 'addplayers', names: 'Bea' }, { now: NOW, ids: [pid(5)] }), 400);
  throwsWith(() => C.act(d, { t: 'addplayers', names: Array.from({ length: 33 }, (_x, i) => `N${i}`) }, { now: NOW, ids: [] }), 400, /more than 32/);
  throwsWith(() => C.act(cup(30), { t: 'addplayers', names: ['A', 'B', 'C'] }, { now: NOW, ids: [pid(41), pid(42), pid(43)] }), 400, /32 players is the most/);
  throwsWith(() => C.act(cup(12, { format: 'rr' }), { t: 'addplayers', names: ['A'] }, { now: NOW, ids: [pid(41)] }), 400, /round robin takes up to 12/);
  throwsWith(() => C.act(cup(13), { t: 'details', title: 'x', format: 'rr' }, { now: NOW }), 400, /up to 12/);
  throwsWith(() => C.act(d, { t: 'addplayers', names: ['Bea'] }, { now: NOW, ids: [pid(1)] }), 500, undefined); // an id already used is never overwritten
  // Names that look like object keys are just names.
  const odd = C.patch(d, C.act(d, { t: 'addplayers', names: ['constructor', 'toString'] }, { now: NOW, ids: [pid(7), pid(8)] }));
  assert.strictEqual(C.playerIds(odd).length, 5);
  // Rename, remove.
  d = C.patch(d, C.act(d, { t: 'rename', id: pid(3), name: 'Sammy' }, { now: NOW }));
  assert.strictEqual(d.players[pid(3)].name, 'Sammy');
  throwsWith(() => C.act(d, { t: 'rename', id: pid(3), name: 'MAYA' }, { now: NOW }), 400, /already a/);
  assert.ok(C.act(d, { t: 'rename', id: pid(3), name: 'sammy' }, { now: NOW }), 'its own name in another case is no clash');
  throwsWith(() => C.act(d, { t: 'rename', id: 'constructor', name: 'x' }, { now: NOW }), 404);
  throwsWith(() => C.act(d, { t: 'delplayer', id: pid(9) }, { now: NOW }), 404);
  d = C.patch(d, C.act(d, { t: 'delplayer', id: pid(3) }, { now: NOW }));
  assert.strictEqual(C.playerIds(d).length, 2);
  // The start: listed keeps the order; random uses exactly the dice handed in (a Fisher-Yates walk), and bad dice are refused.
  const five = cup(5);
  assert.deepStrictEqual(begin(five, 'listed').order, [1, 2, 3, 4, 5].map(pid));
  const asked = [];
  const sh = begin(five, 'random', (n) => { asked.push(n); return 0; });
  assert.deepStrictEqual(asked, [5, 4, 3, 2]); assert.deepStrictEqual(sh.order, [2, 3, 4, 5, 1].map(pid));
  assert.deepStrictEqual(begin(five, 'random', (n) => n - 1).order, [1, 2, 3, 4, 5].map(pid));
  throwsWith(() => begin(five, 'random', () => 99), 500); throwsWith(() => begin(five, 'random', () => 0.5), 500);
  throwsWith(() => C.act(five, { t: 'start', seed: 'mine' }, { now: NOW, rand: () => 0 }), 400);
  assert.deepStrictEqual([sh.started, sh.res, Object.keys(sh.on)], [NOW + 1, {}, ['r1m1']]);
  const src = read('public/champ-core.js').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  assert.ok(!/Math\.random|Date\.now|new Date\(\)|crypto/.test(src), 'the rules hold no clock and no dice');
  // Once started: players fixed, format fixed, the rest still changes.
  throwsWith(() => C.act(sh, { t: 'start' }, { now: NOW, rand: () => 0 }), 409);
  throwsWith(() => C.act(sh, { t: 'addplayers', names: ['Z'] }, { now: NOW, ids: [pid(9)] }), 409, /fixed once it has started/);
  throwsWith(() => C.act(sh, { t: 'delplayer', id: pid(1) }, { now: NOW }), 409);
  throwsWith(() => C.act(sh, { t: 'details', title: 'x', format: 'rr' }, { now: NOW }), 409, /format is fixed/);
  const det = C.act(sh, { t: 'details', title: 'New name', open: false, v: 99, host: { name: 'Mallory' }, players: {}, code: 'HACKED' }, { now: NOW });
  assert.deepStrictEqual(Object.keys(det.set).sort(), ['format', 'game', 'open', 'signup', 'tables', 'title']);
  assert.deepStrictEqual([det.set.title, det.set.open, det.set.format, det.set.game], ['New name', false, 'ko', '']);
  assert.ok(C.act(sh, { t: 'rename', id: pid(1), name: 'Renamed' }, { now: NOW }), 'a rename is fine mid-tournament');
  // Starting over keeps the players and clears the rest.
  throwsWith(() => C.act(five, { t: 'restart' }, { now: NOW }), 409);
  const again = C.patch(rep(sh, 'r1m1', { w: 'a' }), C.act(sh, { t: 'restart' }, { now: NOW }));
  assert.deepStrictEqual([again.started, again.order, again.res, again.on, C.playerIds(again).length], [0, [], {}, {}, 5]);
  // A phone removed.
  const withM = { ...five, members: { [TAG(1)]: { name: 'Priya', ts: 1 } } };
  assert.deepStrictEqual(C.act(withM, { t: 'kick', tag: TAG(1) }, { now: NOW }), { set: {}, del: [`members.${TAG(1)}`] });
  throwsWith(() => C.act(withM, { t: 'kick', tag: TAG(2) }, { now: NOW }), 404);
  for (const bad of [null, {}, { t: 'draw' }, { t: 7 }, 'start']) throwsWith(() => C.act(five, bad, { now: NOW }), 400);
});

test('what anyone does for themselves: "this is me" touches only their own seat; adding themselves before the start (once, and only if the organizer allows it); taking themselves back out - never someone else', () => {
  let d = { ...cup(3), members: { [TAG(1)]: { name: 'Priya', ts: 1 }, [TAG(2)]: { name: 'Omar', ts: 2 } } };
  assert.deepStrictEqual(C.me(d, { t: 'claim', pid: pid(2) }, MEM(1), { now: NOW }), { set: { [`members.${TAG(1)}.pid`]: pid(2) }, del: [] });
  assert.deepStrictEqual(C.me(d, { t: 'claim', pid: pid(2) }, HOST, { now: NOW }), { set: { 'host.pid': pid(2) }, del: [] });
  assert.deepStrictEqual(C.me(d, { t: 'claim', pid: '' }, MEM(1), { now: NOW }), { set: {}, del: [`members.${TAG(1)}.pid`] });
  throwsWith(() => C.me(d, { t: 'claim', pid: pid(9) }, MEM(1), { now: NOW }), 404);
  throwsWith(() => C.me(d, { t: 'claim', pid: 'constructor' }, MEM(1), { now: NOW }), 404);
  // Sign up: the joined first name by default, or a team name.
  const su = C.me(d, { t: 'signup' }, MEM(1), { now: NOW, ids: [pid(7)] });
  assert.deepStrictEqual(su.set[`players.${pid(7)}`], { name: 'Priya', ts: NOW, by: TAG(1) }); assert.strictEqual(su.set[`members.${TAG(1)}.pid`], pid(7));
  d = C.patch(d, su);
  throwsWith(() => C.me(d, { t: 'signup', name: 'Again' }, { ...MEM(1), pid: pid(7) }, { now: NOW, ids: [pid(8)] }), 409, /already in as Priya/);
  throwsWith(() => C.me(d, { t: 'signup', name: 'priya' }, MEM(2), { now: NOW, ids: [pid(8)] }), 400, /already a/);
  throwsWith(() => C.me({ ...d, signup: false }, { t: 'signup' }, MEM(2), { now: NOW, ids: [pid(8)] }), 403, /organizer is adding/);
  assert.ok(C.me({ ...d, signup: false }, { t: 'signup' }, HOST, { now: NOW, ids: [pid(8)] }), 'the organizer may always add themselves');
  throwsWith(() => C.me(begin(d), { t: 'signup' }, MEM(2), { now: NOW, ids: [pid(8)] }), 409, /already started/);
  // Withdraw: only the player this phone added.
  throwsWith(() => C.me(d, { t: 'withdraw' }, { ...MEM(2), pid: pid(7) }, { now: NOW }), 403, /added yourself/);
  throwsWith(() => C.me(d, { t: 'withdraw' }, { ...MEM(1), pid: pid(1) }, { now: NOW }), 403);
  throwsWith(() => C.me(begin(d), { t: 'withdraw' }, { ...MEM(1), pid: pid(7) }, { now: NOW }), 409);
  assert.deepStrictEqual(C.me(d, { t: 'withdraw' }, { ...MEM(1), pid: pid(7) }, { now: NOW }), { set: {}, del: [`players.${pid(7)}`, `members.${TAG(1)}.pid`] });
  for (const bad of [null, {}, { t: 'start' }, { t: 'kick', tag: TAG(2) }]) throwsWith(() => C.me(d, bad, MEM(1), { now: NOW }), 400);
});

test('what is next for a player: on now at a table, up soon with how many are ahead, waiting for the winner of a match, out, champion - and through on a bye', () => {
  let d = started(5, { tables: 1 }); // byes for P1, P2, P3; P4 v P5 is the only first-round match
  let n = C.nextFor(d, pid(4));
  assert.deepStrictEqual([n.kind, n.opp, n.table, n.ahead], ['play', pid(5), 1, 0]);
  n = C.nextFor(d, pid(1));
  assert.deepStrictEqual([n.kind, n.match.id, n.feeder.id], ['wait', 'r2m0', 'r1m1'], 'seed 1 waits for the winner of 4 v 5');
  n = C.nextFor(d, pid(2));
  assert.deepStrictEqual([n.kind, n.opp, n.table, n.ahead], ['play', pid(3), 0, 0], '2 v 3 is ready and next for the table');
  d = rep(d, 'r1m1', { w: 'b' });
  assert.deepStrictEqual([C.nextFor(d, pid(4)).kind, C.nextFor(d, pid(4)).match.id], ['out', 'r1m1']);
  n = C.nextFor(d, pid(2));
  assert.deepStrictEqual([n.kind, n.table, n.ahead], ['play', 0, 0], 'P1 v P5 took the table first; 2 v 3 is next');
  assert.deepStrictEqual([C.nextFor(d, pid(1)).kind, C.nextFor(d, pid(1)).table], ['play', 1]);
  d = rep(d, 'r2m0', { w: 'a' }); d = rep(d, 'r2m1', { w: 'a' }); d = rep(d, 'r3m0', { sa: 11, sb: 9 });
  assert.strictEqual(C.nextFor(d, pid(1)).kind, 'champ'); assert.strictEqual(C.nextFor(d, pid(2)).kind, 'out');
  assert.strictEqual(C.nextFor(d, 'nobody'), null); assert.strictEqual(C.nextFor(d, ''), null); assert.strictEqual(C.nextFor(cup(4), pid(1)), null);
  // A round robin: how many are ahead, then "finished".
  let r = started(4, { format: 'rr' });
  const second = C.schedule(r).list[1];
  assert.deepStrictEqual([C.nextFor(r, second.a).kind, C.nextFor(r, second.a).table, C.nextFor(r, second.a).ahead], ['play', 0, 0]);
  for (const m of C.schedule(r).list) r = rep(r, m.id, { w: 'a' });
  assert.strictEqual(C.nextFor(r, pid(1)).kind, 'finished');
});

test('what each phone is shown: shaped like the document so the same rules run on it - and never a key hash, an account tag or another phone’s tag; only the organizer gets the phones’ tags', () => {
  let d = { ...cup(4), members: { [TAG(1)]: { name: 'Priya', ts: 1, pid: pid(2) }, [TAG(2)]: { name: 'Omar', ts: 2 } }, host: { name: 'Ana', keyHash: 'HASHHASH', owner: 'OWNEROWNER', pid: pid(1) } };
  d.players[pid(3)].by = TAG(1); d.players[pid(4)].by = TAG(2);
  d = rep(begin(d), 'r1m0', { sa: 11, sb: 3 });
  const m = C.view(d, { ...MEM(1), pid: pid(2) });
  const h = C.view(d, { role: 'host', tag: 'seat' });
  for (const v of [m, h]) {
    const text = JSON.stringify(v);
    assert.ok(!/HASHHASH|OWNEROWNER|keyHash|owner/.test(text));
    assert.deepStrictEqual(C.schedule(v).list.map((x) => [x.id, x.a, x.b, x.w, x.table]), C.schedule(d).list.map((x) => [x.id, x.a, x.b, x.w, x.table]), 'the page draws the same bracket');
    assert.deepStrictEqual(C.statusOf(v), C.statusOf(d));
    assert.strictEqual(v.phones, 2); assert.strictEqual(v.t, `v${d.v}`); assert.strictEqual(v.hostName, 'Ana');
  }
  assert.ok(!JSON.stringify(m).includes('tag0'), 'a member is sent no tag at all, not even their own');
  assert.strictEqual(m.members, undefined);
  assert.deepStrictEqual([m.role, m.you, m.players[pid(3)].mine, m.players[pid(4)].mine], ['member', { name: 'Priya', pid: pid(2) }, true, undefined]);
  assert.deepStrictEqual([h.role, h.you], ['host', { name: 'Ana', pid: pid(1) }]);
  assert.deepStrictEqual(h.members, [{ tag: TAG(1), name: 'Priya', pid: pid(2) }, { tag: TAG(2), name: 'Omar', pid: '' }]);
  // A claim on a player who has gone reads as no claim; junk results and tables are dropped.
  const odd = { ...d, res: { ...d.res, evil: { w: 'a' }, r1m1: { w: 'z' } }, on: { nope: 1, r1m1: 99 } };
  const v = C.view(odd, { ...MEM(2), pid: 'pgone01' });
  assert.deepStrictEqual([v.you.pid, Object.keys(v.res), v.on], ['', ['r1m0'], {}]);
});

test('the words: a result line, the size of the job before it starts, the invitation, the line to share at the end', () => {
  let d = started(4);
  d = rep(d, 'r1m0', { sa: 9, sb: 11 }); d = rep(d, 'r1m1', { w: 'a' });
  const s = C.schedule(d);
  assert.strictEqual(C.resultLine(d, s.byId.r1m0), 'P4 beat P1 11-9'); assert.strictEqual(C.resultLine(d, s.byId.r1m1), 'P2 beat P3');
  assert.strictEqual(C.scoreOf(s.byId.r1m0), '9-11'); assert.strictEqual(C.scoreOf(s.byId.r1m1), ''); assert.strictEqual(C.resultLine(d, s.byId.r2m0), '');
  assert.strictEqual(C.sizeLine(0, 'ko'), 'No players yet.'); assert.strictEqual(C.sizeLine(1, 'ko'), '1 player so far - it takes two.');
  assert.strictEqual(C.sizeLine(8, 'ko'), '8 players: 7 matches over 3 rounds.');
  assert.strictEqual(C.sizeLine(5, 'ko'), '5 players: 4 matches over 3 rounds - 3 byes in the first round.');
  assert.strictEqual(C.sizeLine(2, 'ko'), '2 players: 1 match over 1 round.');
  assert.strictEqual(C.sizeLine(5, 'rr'), '5 players: 10 matches - everyone plays everyone once.');
  assert.strictEqual(C.joinLink('https://x.example/champ/', 'PNG246'), 'https://x.example/champ/#join=PNG246');
  assert.strictEqual(C.invite(cup(2), 'https://x/'), 'Garage Cup (Ping-pong) - you’re in the draw: https://x/#join=MAPLE2');
  assert.match(C.invite(d, 'https://x/'), /follow the bracket live/);
  assert.match(C.summary(d, 'https://x/'), /^Garage Cup - follow it live: https:\/\/x\/#join=MAPLE2$/);
  d = rep(d, 'r2m0', { sa: 11, sb: 6 });
  assert.strictEqual(C.summary(d, 'https://x/'), '\u{1F3C6} P4 won Garage Cup - 4 players, 3 matches. Final: P4 beat P2 11-6.');
  assert.strictEqual(C.formatName('rr'), 'Round robin'); assert.strictEqual(C.formatName('ko'), 'Knockout');
  let rr = started(2, { format: 'rr' }); rr = rep(rr, 'r1m0', { sa: 2, sb: 2 });
  assert.strictEqual(C.resultLine(rr, C.schedule(rr).byId.r1m0), 'P1 and P2 drew 2-2');
});

test('the made-up tournaments: built by the same rules, every text clean; the knockout has the visitor on now at a table with three of seven played; either seat sees the same bracket', () => {
  const ko = D.build('ko'), rr = D.build('rr');
  for (const doc of [ko, rr]) {
    for (const id of C.playerIds(doc)) { assert.strictEqual(C.cleanPlayer(doc.players[id].name), doc.players[id].name); assert.strictEqual(C.refuse(doc.players[id].name), ''); }
    assert.deepStrictEqual(C.cleanCup(doc), { title: doc.title, game: doc.game, format: doc.format, tables: doc.tables, open: true, signup: true });
    assert.ok(C.isCode(doc.code) && C.isGid(doc.id) && C.isTag(D.TAG));
    const m = C.view(doc, D.who(doc, 'member')), h = C.view(doc, D.who(doc, 'host'));
    assert.deepStrictEqual([m.role, m.you.name, h.role, h.you.name], ['member', 'Maya', 'host', 'Sam']);
    assert.ok(S.cleanLast({ g: m, at: 1 }), 'the example has the shape a real view has');
    assert.deepStrictEqual(D.build(doc.format), doc, 'built the same every time');
  }
  const s = C.schedule(ko), st = C.statusOf(ko);
  assert.deepStrictEqual([st.phase, st.played, st.total], ['live', 3, 7]);
  const me = C.nextFor(ko, D.who(ko, 'member').pid);
  assert.deepStrictEqual([me.kind, me.table, C.nameOf(ko, me.opp)], ['play', 1, 'Leo']);
  assert.strictEqual(s.list.filter((m) => m.table).length, 2);
  assert.deepStrictEqual([C.statusOf(rr).played, C.statusOf(rr).total, C.standings(rr).length], [4, 10, 5]);
  // The visitor can finish it by the same door a real phone uses.
  let d = ko;
  for (let i = 0; i < 10 && C.statusOf(d).phase !== 'done'; i++) { const m = C.schedule(d).list.find((x) => x.table); d = C.patch(d, C.report(d, m.id, { w: 'a' }, D.who(d, 'member'), { now: D.NOW + i })); }
  assert.strictEqual(C.statusOf(d).phase, 'done');
});

test('what the phone keeps: a list, the last name used and the last copy - cleaned on the way in and out; storage that throws falls back to memory', () => {
  const mem = {}; const ls = { getItem: (k) => (k in mem ? mem[k] : null), setItem: (k, v) => { mem[k] = String(v); }, removeItem: (k) => { delete mem[k]; } };
  const st = S.create(ls);
  assert.ok(st.persistent());
  st.putList([{ id: 'AAAAbbbbCCCCdddd', title: '<b>Cup</b>', game: 'x'.repeat(99), format: 'swiss', role: 'admin', keyHash: 'no' }, { id: 'nope' }, { id: 'AAAAbbbbCCCCdddd' }]);
  assert.deepStrictEqual(st.getList(), [{ id: 'AAAAbbbbCCCCdddd', title: 'Cup', game: 'x'.repeat(40), format: 'ko', role: 'member' }]);
  st.putPrefs({ name: 'Maya <i>', cur: 'bad', tab: 'admin', extra: 1 });
  assert.deepStrictEqual(st.getPrefs(), { name: 'Maya', cur: '', tab: '' });
  st.putPrefs({ name: 'Maya', cur: 'AAAAbbbbCCCCdddd', tab: 'draw' });
  assert.deepStrictEqual(st.getPrefs(), { name: 'Maya', cur: 'AAAAbbbbCCCCdddd', tab: 'draw' });
  const g = C.view(started(4), HOST);
  st.putLast(g, 5); assert.deepStrictEqual(st.getLast(), { g: JSON.parse(JSON.stringify(g)), at: 5 });
  st.putLast({ id: 'x' }, 5); assert.strictEqual(st.getLast().g.id, g.id, 'a copy without the shape of a tournament is not kept');
  mem[S.KEYS.last] = '{broken'; assert.strictEqual(st.getLast(), null);
  mem[S.KEYS.list] = '"text"'; assert.deepStrictEqual(st.getList(), []);
  st.clearAll(); assert.deepStrictEqual(Object.keys(mem), []);
  assert.deepStrictEqual(S.TABS, ['now', 'draw', 'players', 'more']);
  const bad = S.create({ getItem() { throw new Error('no'); }, setItem() { throw new Error('no'); }, removeItem() { throw new Error('no'); } });
  assert.ok(!bad.persistent()); bad.putPrefs({ name: 'Leo' }); assert.strictEqual(bad.getPrefs().name, 'Leo');
  assert.ok(!S.create(null).persistent());
  assert.match(QR.svg('https://x.example/champ/#join=PNG246', 'Scan to join'), /^<svg[^>]*role="img"/);
});

/* ================================================================== *
 * The look, the page's promises, the copy
 * ================================================================== */

test('every text colour holds 4.5:1 on its surface in both themes; the lab card’s two colours hold white text, are the farthest free colours from every other card (18+ in CIE Lab, 20+ from the cards that demand it) and its emoji is on no other card - drop #75 on 2026-11-29; 44px targets; motion only when asked for; no gradients', () => {
  const css = read('public/app.css');
  const tokens = (block) => Object.fromEntries([...block.matchAll(/--([a-z0-9-]+):\s*(#[0-9a-f]{6})/gi)].map((m) => [m[1], m[2].toLowerCase()]));
  const light = tokens(css.slice(css.indexOf(':root {'), css.indexOf('@media (prefers-color-scheme: dark)')));
  const darkBlock = css.slice(css.indexOf(':root[data-theme="dark"]'));
  const dark = tokens(darkBlock.slice(0, darkBlock.indexOf('}')));
  assert.deepStrictEqual(tokens(css.slice(css.indexOf('@media (prefers-color-scheme: dark)'), css.indexOf(':root[data-theme="dark"]'))), dark, 'both dark blocks agree');
  assert.deepStrictEqual([light.bg, dark.bg, light.accent, dark.accent], ['#ffffff', '#000000', '#1f3fd0', '#aebcff']);
  for (const [name, t] of [['light', light], ['dark', dark]]) {
    const ok = (fg, bg, min) => assert.ok(ratio(t[fg], t[bg]) >= (min || 4.5), `${name} ${fg} on ${bg}: ${ratio(t[fg], t[bg]).toFixed(2)}`);
    for (const fg of ['text', 'muted', 'link']) for (const bg of ['bg', 'card2', 'sheet']) ok(fg, bg);
    ok('accent-ink', 'accent'); ok('link', 'accent-bg'); ok('text', 'accent-bg'); ok('accent', 'accent-bg'); ok('bg', 'text'); ok('accent', 'bg'); ok('accent', 'sheet');
    ok('accent', 'card2', 3); // a bar on its track: a shape, not text
    for (const k of ['good', 'warn', 'bad']) { ok(k, `${k}-bg`); ok(k, 'bg'); ok(k, 'sheet'); }
  }
  for (let i = 0; i <= 20; i++) assert.ok(new RegExp(`\\.p${i} \\{ width: ${i === 0 ? '0' : i * 5 + '%'}; \\}`).test(css), `bar width .p${i}`);
  for (let i = 1; i <= 5; i++) assert.ok(css.includes(`.ko .rounds.cols${i} {`), `bracket columns .cols${i}`);
  const LAB = require('../../../lab');
  const lab = LAB.get('champ');
  assert.ok(lab, 'Champ is in lab.js');
  assert.deepStrictEqual([lab.dropped, lab.status, LAB.APPS.indexOf(lab) + 1], ['2026-11-29', 'testing', 75]);
  assert.deepStrictEqual([lab.color, lab.color2, light.brand], ['#0000ff', '#18002a', '#0000ff']);
  assert.ok(ratio('#ffffff', lab.color) >= 4.5 && ratio('#ffffff', lab.color2) >= 4.5, 'the lab card colours hold white text');
  // Stroll's rule: 18+ from every card that existed when Champ dropped, and
  // 20+ from each card whose own test demands 20 of every other card.
  const STRICT = ['snug', 'ladle', 'spotted', 'reset', 'trek', 'stars', 'punch', 'arrivals', 'baste', 'doorbuster'];
  const mineAt = LAB.APPS.indexOf(lab);
  LAB.APPS.forEach((a, i) => {
    if (a.slug === 'champ') return;
    assert.notStrictEqual(a.emoji.replace(/️/g, ''), lab.emoji.replace(/️/g, ''), `${a.slug} has the same emoji`);
    if (i > mineAt) return; // a later card answers for its own distance
    const min = STRICT.includes(a.slug) ? 20 : 18;
    for (const c of [a.color, a.color2]) for (const mine of [lab.color, lab.color2]) assert.ok(labDist(mine, c) >= min, `${mine} is ${labDist(mine, c).toFixed(1)} from ${a.slug}'s ${c}`);
  });
  // What the comment in lab.js says was measured.
  assert.strictEqual(labDist(lab.color, LAB.get('asfiled').color).toFixed(1), '18.1');
  assert.strictEqual(labDist(lab.color, LAB.get('punch').color2).toFixed(1), '23.3');
  assert.strictEqual(labDist(lab.color2, LAB.get('hike').color2).toFixed(1), '19.4');
  assert.strictEqual(labDist(lab.color2, LAB.get('tieout').color2).toFixed(1), '19.5');
  assert.strictEqual(labDist(lab.color, lab.color2).toFixed(1), '109.6');
  assert.deepStrictEqual([ratio('#ffffff', lab.color).toFixed(2), ratio('#ffffff', lab.color2).toFixed(2)], ['8.59', '19.58']);
  assert.strictEqual(lab.features.length, 4);
  assert.ok(read('public/icon.svg').includes(lab.color) && read('public/manifest.webmanifest').includes(lab.color));
  // Targets.
  assert.match(css, /\.btn \{[^}]*min-height: 48px/); assert.match(css, /\.btn\.small \{[^}]*min-height: 44px/);
  assert.match(css, /\.tabbar button \{[^}]*min-height: 48px/); assert.match(css, /\.input \{[^}]*min-height: 48px/);
  assert.match(css, /\.link-btn \{[^}]*min-height: 44px/); assert.match(css, /\.item \{[^}]*min-height: 56px/);
  assert.match(css, /\.seg button \{[^}]*min-height: 44px/); assert.match(css, /\.check \{[^}]*min-height: 48px/); assert.match(css, /\.mt \{[^}]*min-height: 44px/);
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
});

test('the page’s promises: no inline script, handler or style attribute anywhere; every script and style is this app’s own; the verify banner is wired; the worker keeps every file the page loads and never the API; nothing asks for location, camera or notifications', () => {
  const html = read('public/index.html');
  assert.ok(!/<script(?![^>]*\bsrc=)/i.test(html), 'an inline script');
  assert.ok(!/\son[a-z]+\s*=/i.test(html) && !/\sstyle\s*=/i.test(html) && !/<style/i.test(html));
  const srcs = [...html.matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]);
  assert.deepStrictEqual(srcs, ['champ-core.js', 'demo.js', 'champ-store.js', 'qr.js', 'passkey-client.js', 'verify-banner.js', 'app.js']);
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
  assert.ok(sw.includes("rel.indexOf('api/') === 0") && sw.includes("k.indexOf('champ-') === 0"));
  const man = JSON.parse(read('public/manifest.webmanifest'));
  assert.deepStrictEqual([man.start_url, man.scope, man.name], ['./', './', 'Champ']);
  // Every tab in the markup is one the store knows: four in the header, four in the pill.
  const tabs = [...html.matchAll(/data-act="tab" data-tab="([a-z]+)"/g)].map((m) => m[1]);
  assert.deepStrictEqual(tabs, [...S.TABS, ...S.TABS]);
  // Every data-act the page writes has a branch in the one click listener.
  const acts = new Set([...(html + js).matchAll(/data-act="([a-z]+)"/g)].map((m) => m[1]));
  for (const a of acts) assert.ok(js.includes(`a === '${a}'`), `nothing handles data-act="${a}"`);
});

test('the copy and the switches: no model is called and none is claimed; the page says what is kept; CHAMP_MEMORY is refused on Cloud Run', () => {
  const server = read('server.js');
  assert.ok(!/anthropic|messages\.create|LAB_AI_GUARD|requireBudget/i.test(server.replace(/\/\/.*$/gm, '')), 'Champ calls no model');
  const pkg = JSON.parse(read('package.json'));
  assert.deepStrictEqual(Object.keys(pkg.dependencies).sort(), ['@google-cloud/firestore', '@simplewebauthn/server', 'express']);
  assert.match(pkg.scripts.test, /REQUIRE_VERIFIED_FOR_FREE_AI=0/);
  const js = read('public/app.js');
  assert.ok(!/\bAI\b|Claude|smart|magic/i.test(js.replace(/\/\*[\s\S]*?\*\//, '')), 'the page claims no AI');
  assert.ok(js.includes('it never asks for an email or a phone number'));
  assert.ok(js.includes('Champ never asks for an email or a phone number'));
  assert.ok(js.includes('deletes itself 30 days after its last result'));
  assert.ok(js.includes('The server shuffles, so nobody can say you picked your own side of the bracket.'));
  assert.ok(js.includes('Recording a result needs a signal - results are not saved up for later.'));
  assert.strictEqual(C.LIMITS.keepDays, 30);
  const r = spawnSync(process.execPath, ['-e', "require('./lib/store')"], { cwd: ROOT, env: { ...process.env, CHAMP_MEMORY: '1', K_SERVICE: 'challenge' }, encoding: 'utf8' });
  assert.notStrictEqual(r.status, 0); assert.match(r.stderr, /refused on Cloud Run/);
  const md = read('CLAUDE.md');
  for (const word of ['everyday', 'No model', 'champ_k', 'cups/<id>', 'crypto.randomInt', 'Not built', 'tablesChange']) assert.ok(md.includes(word), `CLAUDE.md does not mention ${word}`);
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
const NEW = (over) => ({ name: 'Ana', title: 'Garage Cup', game: 'Ping-pong', format: 'ko', tables: 1, players: ['Maya', 'Sam', 'Leo', 'Bea'], ...(over || {}) });
async function start(over, host) {
  host = host || client();
  const r = await host('POST', '/api/cups', NEW(over));
  assert.strictEqual(r.status, 200, r.text);
  return { host, id: r.data.id, code: r.data.g.code, g: r.data.g };
}
async function joiner(st, name, c) {
  c = c || client();
  const r = await c('POST', `/api/join/${st.code}`, { name: name || 'Priya' });
  assert.strictEqual(r.status, 200, r.text);
  return c;
}
const actOn = (st, action) => st.host('POST', `/api/c/${st.id}/act`, { action });
const result = (c, st, m, body) => c('POST', `/api/c/${st.id}/result`, { m, ...body });
const viewOf = async (c, st) => (await c('GET', `/api/c/${st.id}`)).data.g;
const GONE = 'This tournament isn’t here any more. It may have been deleted, or it closed a month after its last result.';
const pidOf = (g, name) => Object.keys(g.players).find((id) => g.players[id].name === name);

test('signed out: the page, its headers and the health check answer; nothing needs an account; an unknown API path is a 404 in JSON', async () => {
  const c = client();
  const page = await c('GET', '/');
  assert.strictEqual(page.status, 200); assert.ok(page.text.includes('<title>Champ'));
  assert.match(page.headers.get('content-security-policy'), /script-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors/);
  assert.strictEqual(page.headers.get('x-content-type-options'), 'nosniff'); assert.strictEqual(page.headers.get('referrer-policy'), 'no-referrer');
  assert.deepStrictEqual((await c('GET', '/api/health')).data, { ok: true, store: 'memory' });
  assert.deepStrictEqual((await c('GET', '/api/me')).data, { signedIn: false });
  for (const f of ['app.js', 'app.css', 'champ-core.js', 'champ-store.js', 'demo.js', 'qr.js', 'verify-banner.js', 'passkey-client.js', 'icon.svg', 'manifest.webmanifest']) assert.strictEqual((await c('GET', `/${f}`)).status, 200, f);
  const sw = await c('GET', '/sw.js'); assert.strictEqual(sw.headers.get('cache-control'), 'no-cache');
  assert.strictEqual((await c('GET', '/some/deep/link')).status, 200, 'any other path is the page');
  const nope = await c('GET', '/api/nope'); assert.deepStrictEqual([nope.status, nope.data], [404, { error: 'Not found.' }]);
  assert.strictEqual((await c('GET', '/api/mine')).status, 401);
  assert.deepStrictEqual(Object.keys(c.cookies), [], 'looking around sets no cookie');
});

test('writes come from this page: another site’s request is a 403, a form post a 415 - before anything is read', async () => {
  const c = client();
  for (const h of [{ 'Sec-Fetch-Site': 'cross-site' }, { 'Sec-Fetch-Site': 'same-site' }, { Origin: 'https://evil.example' }, { Origin: 'null' }]) {
    const r = await c('POST', '/api/cups', NEW(), h);
    assert.deepStrictEqual([r.status, r.data.error], [403, 'That came from another site.'], JSON.stringify(h));
  }
  const form = await c('POST', '/api/cups', 'name=Ana&title=x', { 'Content-Type': 'application/x-www-form-urlencoded' });
  assert.strictEqual(form.status, 415);
  const text = await c('POST', '/api/cups', JSON.stringify(NEW()), { 'Content-Type': 'text/plain' });
  assert.strictEqual(text.status, 415);
  const ok = await c('POST', '/api/cups', NEW(), { 'Sec-Fetch-Site': 'same-origin', Origin: base.replace(/\/champ$/, '') });
  assert.strictEqual(ok.status, 200);
  assert.strictEqual((await store.list('cups')).length, 1, 'only the page’s own request made anything');
});

test('starting and joining: the organizer needs no account, a joiner needs only a first name; the key is an HttpOnly cookie on this app’s path, given only once something was accepted; a code opens a summary with no names', async () => {
  const bad = client();
  for (const [body, re] of [[NEW({ name: '' }), /first name/], [NEW({ title: '' }), /name/], [NEW({ format: 'x' }), /knockout/], [NEW({ players: ['Sam', 'sam'] }), /already a/], [NEW({ players: ['Sam', `a${AT}b.example`] }), /email/], [NEW({ tables: 99 }), /Tables/]]) {
    const r = await bad('POST', '/api/cups', body);
    assert.strictEqual(r.status, 400, r.text); assert.match(r.data.error, re);
  }
  assert.deepStrictEqual(Object.keys(bad.cookies), [], 'a refused start leaves no key behind');
  const st = await start();
  assert.ok(C.isGid(st.id) && C.isCode(st.code));
  const set = (await client()('POST', '/api/cups', NEW())).set.join(';');
  assert.match(set, /champ_k=[A-Za-z0-9_-]{22}; Path=\/champ\/; Max-Age=\d+; SameSite=Lax; HttpOnly/);
  assert.deepStrictEqual([st.g.role, st.g.you, st.g.started, st.g.phones, Object.keys(st.g.players).length, st.g.members], ['host', { name: 'Ana', pid: '' }, 0, 0, 4, []]);
  // The code, typed any way, opens a summary: no player's name in it.
  const stranger = client();
  const info = await stranger('GET', `/api/join/${st.code.toLowerCase().slice(0, 3)}-${st.code.slice(3)}`);
  assert.deepStrictEqual(info.data, { title: 'Garage Cup', game: 'Ping-pong', format: 'ko', players: 4, started: false, host: 'Ana', already: null });
  assert.deepStrictEqual(Object.keys(stranger.cookies), []);
  assert.strictEqual((await stranger('GET', `/api/c/${st.id}`)).status, 404, 'the id alone opens nothing');
  for (const name of ['', '   ', '12345', '<b>']) assert.strictEqual((await stranger('POST', `/api/join/${st.code}`, { name })).status, 400);
  assert.deepStrictEqual(Object.keys(stranger.cookies), []);
  const j = await stranger('POST', `/api/join/${st.code}`, { name: ' priya ' });
  assert.deepStrictEqual(j.data, { id: st.id, isNew: true });
  assert.deepStrictEqual((await stranger('POST', `/api/join/${st.code}`, { name: 'Other' })).data, { id: st.id, isNew: false }, 'joining twice is one seat');
  assert.strictEqual((await stranger('GET', `/api/join/${st.code}`)).data.already, st.id);
  const g = await viewOf(stranger, st);
  assert.deepStrictEqual([g.role, g.you, g.phones, g.members], ['member', { name: 'priya', pid: '' }, 1, undefined]);
  assert.deepStrictEqual((await viewOf(st.host, st)).members.map((m) => m.name), ['priya']);
  // ?since: nothing moved.
  assert.deepStrictEqual((await stranger('GET', `/api/c/${st.id}?since=${g.t}`)).data, { same: true, t: g.t });
  assert.ok((await stranger('GET', `/api/c/${st.id}?since=v0`)).data.g);
  assert.strictEqual((await client()('GET', '/api/join/ZZZZZZ')).data.error, 'No tournament has that code. Check it with whoever is running it.');
});

test('a whole knockout over HTTP: people add themselves, the organizer starts it (the server shuffles), members record results, the tables move, the champion is the same on every phone', async () => {
  const st = await start({ players: ['Maya', 'Sam'], tables: 2 });
  const leo = await joiner(st, 'Leo'), bea = await joiner(st, 'Bea'), watcher = await joiner(st, 'Gran');
  let r = await leo('POST', `/api/c/${st.id}/me`, { action: { t: 'signup' } });
  assert.strictEqual(r.status, 200, r.text); assert.strictEqual(r.data.g.players[r.data.g.you.pid].name, 'Leo'); assert.strictEqual(r.data.g.players[r.data.g.you.pid].mine, true);
  r = await bea('POST', `/api/c/${st.id}/me`, { action: { t: 'signup', name: 'Bea & Co' } });
  assert.strictEqual(r.data.g.players[r.data.g.you.pid].name, 'Bea & Co');
  assert.strictEqual((await bea('POST', `/api/c/${st.id}/me`, { action: { t: 'signup', name: 'Twice' } })).status, 409);
  // A watcher says which player they are; a member cannot start it.
  let g = await viewOf(watcher, st);
  r = await watcher('POST', `/api/c/${st.id}/me`, { action: { t: 'claim', pid: pidOf(g, 'Maya') } });
  assert.strictEqual(r.data.g.you.pid, pidOf(g, 'Maya'));
  assert.deepStrictEqual([(await leo('POST', `/api/c/${st.id}/act`, { action: { t: 'start' } })).status, (await result(leo, st, 'r1m0', { w: 'a' })).status], [403, 409]);
  r = await actOn(st, { t: 'start', seed: 'random' });
  assert.strictEqual(r.status, 200, r.text);
  g = r.data.g;
  assert.deepStrictEqual([g.order.slice().sort(), g.on, g.started > 0], [Object.keys(g.players).sort(), { r1m0: 1, r1m1: 2 }, true]);
  assert.strictEqual((await leo('POST', `/api/c/${st.id}/me`, { action: { t: 'withdraw' } })).status, 409);
  // Members record the semi-finals; the final goes on a table by itself.
  r = await result(leo, st, 'r1m0', { sa: 11, sb: 7 });
  assert.strictEqual(r.status, 200, r.text); assert.deepStrictEqual([r.data.g.res.r1m0.w, r.data.g.res.r1m0.by, r.data.g.on], ['a', 'Leo', { r1m1: 2 }]);
  assert.strictEqual((await result(bea, st, 'r1m0', { w: 'b' })).status, 403, 'a member cannot change a result that is in');
  assert.strictEqual((await result(bea, st, 'r2m0', { w: 'a' })).status, 409, 'the final has only one player yet');
  assert.strictEqual((await result(bea, st, 'r1m1', { sa: 5, sb: 5 })).status, 400);
  r = await result(bea, st, 'r1m1', { w: 'b' });
  assert.deepStrictEqual(r.data.g.on, { r2m0: 1 });
  r = await result(watcher, st, 'r2m0', { sa: 9, sb: 11 });
  const views = await Promise.all([st.host, leo, bea, watcher].map((c) => viewOf(c, st)));
  for (const v of views) { const s = C.statusOf(v); assert.deepStrictEqual([s.phase, s.champs, v.on], ['done', [g.order[2]], {}]); }
  assert.match(C.summary(views[0], 'https://x/'), /won Garage Cup - 4 players, 3 matches\. Final: .* beat .* 11-9\.$/);
  // The organizer corrects the final; then starts over: players stay, results go.
  assert.strictEqual((await result(st.host, st, 'r1m0', { w: 'b' })).status, 409);
  r = await result(st.host, st, 'r2m0', { sa: 11, sb: 4 });
  assert.deepStrictEqual(C.statusOf(r.data.g).champs, [g.order[0]]);
  r = await actOn(st, { t: 'restart' });
  assert.deepStrictEqual([r.data.g.started, r.data.g.res, r.data.g.on, Object.keys(r.data.g.players).length], [0, {}, {}, 4]);
});

test('the shuffle is the server’s: over many starts every player turns up as top seed, and the page cannot send an order', async () => {
  const tops = new Set();
  for (let i = 0; i < 24; i++) {
    const st = await start({ players: ['A', 'B', 'C'] });
    const r = await actOn(st, { t: 'start', seed: 'random', order: ['x'], started: 5, res: { r1m0: { w: 'a' } } });
    assert.strictEqual(r.status, 200, r.text);
    assert.deepStrictEqual(r.data.g.res, {});
    tops.add(r.data.g.players[r.data.g.order[0]].name);
    await st.host('DELETE', `/api/c/${st.id}`);
  }
  assert.deepStrictEqual([...tops].sort(), ['A', 'B', 'C']);
});

test('many phones at once: twenty phones recording the same match in the same instant leave exactly one result and nineteen refusals; eight different matches at once all land', async () => {
  const st = await start({ format: 'rr', players: ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'], tables: 4 });
  const phones = await Promise.all(Array.from({ length: 20 }, (_x, i) => joiner(st, `Fan${String.fromCharCode(65 + i)}`)));
  assert.strictEqual((await viewOf(st.host, st)).phones, 20);
  await actOn(st, { t: 'start', seed: 'listed' });
  const rs = await Promise.all(phones.map((c, i) => result(c, st, 'r1m0', { w: i % 2 ? 'a' : 'b' })));
  assert.deepStrictEqual([rs.filter((r) => r.status === 200).length, rs.filter((r) => r.status === 403).length], [1, 19]);
  const round2 = C.schedule(await viewOf(st.host, st)).rounds[1].matches.map((m) => m.id);
  const more = await Promise.all(['r1m1', 'r1m2', 'r1m3', ...round2].slice(0, 7).map((mid, i) => result(phones[i], st, mid, { sa: i + 1, sb: 0 })));
  assert.ok(more.every((r) => r.status === 200), more.map((r) => r.status).join());
  const g = await viewOf(st.host, st);
  assert.strictEqual(Object.keys(g.res).length, 8);
  const on = C.schedule(g).list.filter((m) => m.table);
  const busy = on.flatMap((m) => [m.a, m.b]);
  assert.strictEqual(new Set(busy).size, busy.length, 'after all that, nobody is on two tables');
  assert.strictEqual(new Set(on.map((m) => m.table)).size, on.length);
  assert.strictEqual(g.v, (await store.get('cups', st.id)).v);
});

test('only the organizer runs it: a member’s act, start, rename, kick and delete are refused; closing results to members holds; a removed phone is a stranger; the organizer cannot "leave"', async () => {
  const st = await start();
  const m = await joiner(st, 'Priya'), m2 = await joiner(st, 'Omar');
  const g0 = await viewOf(st.host, st);
  for (const action of [{ t: 'details', title: 'Mine now' }, { t: 'addplayers', names: ['Z'] }, { t: 'rename', id: pidOf(g0, 'Sam'), name: 'Z' }, { t: 'delplayer', id: pidOf(g0, 'Sam') }, { t: 'start' }, { t: 'kick', tag: g0.members[1].tag }, { t: 'restart' }]) {
    const r = await m('POST', `/api/c/${st.id}/act`, { action });
    assert.deepStrictEqual([r.status, r.data.code], [403, 'not-organizer'], JSON.stringify(action));
  }
  assert.strictEqual((await m('DELETE', `/api/c/${st.id}`)).status, 403);
  assert.strictEqual((await m('POST', `/api/c/${st.id}/keep`)).status, 401);
  assert.strictEqual((await st.host('DELETE', `/api/c/${st.id}/me`)).status, 409);
  assert.deepStrictEqual(JSON.stringify(await viewOf(st.host, st)), JSON.stringify(g0), 'nothing moved');
  // Closed to members: only the organizer records.
  let r = await actOn(st, { t: 'details', title: 'Garage Cup', game: 'Ping-pong', open: false, signup: false });
  assert.deepStrictEqual([r.data.g.open, r.data.g.signup], [false, false]);
  assert.strictEqual((await m('POST', `/api/c/${st.id}/me`, { action: { t: 'signup' } })).status, 403);
  await actOn(st, { t: 'start', seed: 'listed' });
  r = await result(m, st, 'r1m0', { w: 'a' });
  assert.deepStrictEqual([r.status, r.data.code], [403, 'closed']);
  assert.strictEqual((await result(st.host, st, 'r1m0', { w: 'a' })).status, 200);
  // A removed phone gets the same 404 as a stranger; the other stays.
  r = await actOn(st, { t: 'kick', tag: g0.members[0].tag });
  assert.deepStrictEqual(r.data.g.members.map((x) => x.name), ['Omar']);
  r = await m('GET', `/api/c/${st.id}`);
  assert.deepStrictEqual([r.status, r.data.error], [404, GONE]);
  assert.strictEqual((await result(m, st, 'r1m1', { w: 'a' })).status, 404);
  assert.strictEqual((await viewOf(m2, st)).role, 'member');
  // Leaving: a stranger again; the player they added stays in the draw.
  const st2 = await start({ players: ['Maya'] });
  const leo = await joiner(st2, 'Leo');
  await leo('POST', `/api/c/${st2.id}/me`, { action: { t: 'signup' } });
  assert.deepStrictEqual((await leo('DELETE', `/api/c/${st2.id}/me`)).data, { ok: true });
  assert.strictEqual((await leo('GET', `/api/c/${st2.id}`)).status, 404);
  const after = await viewOf(st2.host, st2);
  assert.deepStrictEqual([after.phones, Object.keys(after.players).length], [0, 2]);
});

test('a member is never sent a key hash, an account tag or any phone’s tag - on joining, reading, recording, a refusal or after the end', async () => {
  const st = await start({ tables: 2 });
  const m = client(); m.log = [];
  await joiner(st, 'Priya', m); await joiner(st, 'Omar');
  const doc = await store.get('cups', st.id);
  const secrets = [doc.host.keyHash, ...Object.keys(doc.members)];
  assert.strictEqual(secrets.length, 3);
  await m('GET', `/api/join/${st.code}`); await m('GET', `/api/c/${st.id}`);
  await m('POST', `/api/c/${st.id}/me`, { action: { t: 'claim', pid: Object.keys(doc.players)[0] } });
  await actOn(st, { t: 'start' });
  for (const mid of ['r1m0', 'r1m0', 'r1m1', 'r2m0', 'r9m9']) await result(m, st, mid, { w: 'a' });
  await m('POST', `/api/c/${st.id}/act`, { action: { t: 'kick', tag: secrets[2] } });
  await m('GET', `/api/c/${st.id}`);
  assert.ok(m.log.length >= 10);
  const all = m.log.join('\n');
  for (const s of secrets) assert.ok(!all.includes(s), 'a tag or key hash reached a member');
  assert.ok(!/keyHash|owner|"members"|"tag"/.test(all));
  assert.ok(!all.includes(m.cookies.champ_k), 'the key itself is never echoed');
  assert.ok(!JSON.stringify(doc).includes(m.cookies.champ_k) && !JSON.stringify(doc).includes(st.host.cookies.champ_k), 'no browser key is stored');
});

test('the same 404, word for word, for an id that never was, a malformed one, one that is not yours and one that expired - and the read that finds an expired one deletes it; the organizer deletes one at once', async () => {
  const st = await start();
  const stranger = client();
  for (const id of [st.id, 'AAAAAAAAAAAAAAAA', 'short', '..%2f..%2fetc', 'x'.repeat(200)]) {
    for (const [method, p, body] of [['GET', `/api/c/${id}`], ['POST', `/api/c/${id}/result`, { m: 'r1m0', w: 'a' }], ['POST', `/api/c/${id}/act`, { action: { t: 'start' } }], ['POST', `/api/c/${id}/me`, { action: { t: 'signup' } }], ['DELETE', `/api/c/${id}/me`], ['DELETE', `/api/c/${id}`]]) {
      const r = await stranger(method, p, body);
      assert.deepStrictEqual([r.status, r.data], [404, { error: GONE, code: 'gone' }], `${method} ${p}`);
    }
  }
  // Thirty days after its last change it is gone - found by id or by code.
  const m = await joiner(st);
  await store.merge('cups', st.id, { updatedAt: new Date(Date.now() - 31 * 86400000).toISOString() });
  assert.deepStrictEqual((await m('GET', `/api/c/${st.id}`)).data, { error: GONE, code: 'gone' });
  assert.strictEqual(await store.get('cups', st.id), null, 'the read deleted it');
  const st2 = await start();
  await store.merge('cups', st2.id, { updatedAt: new Date(Date.now() - 31 * 86400000).toISOString() });
  assert.strictEqual((await client()('GET', `/api/join/${st2.code}`)).status, 404);
  assert.strictEqual(await store.get('cups', st2.id), null);
  // A result keeps it alive: updatedAt moves with every change.
  const st3 = await start();
  await store.merge('cups', st3.id, { updatedAt: new Date(Date.now() - 29 * 86400000).toISOString() });
  await actOn(st3, { t: 'start' });
  assert.ok(Date.now() - Date.parse((await store.get('cups', st3.id)).updatedAt) < 5000);
  assert.deepStrictEqual((await st3.host('DELETE', `/api/c/${st3.id}`)).data, { ok: true });
  assert.strictEqual(await store.get('cups', st3.id), null);
  assert.strictEqual((await st3.host('GET', `/api/c/${st3.id}`)).status, 404);
});

test('the limiters: thirty distinct wrong codes and an address waits, even with the right one (the same dead id over and over is not guessing); ten new tournaments an address an hour; 120 phones a tournament', async () => {
  const st = await start();
  const dead = client('198.51.100.7');
  for (let i = 0; i < 40; i++) assert.strictEqual((await dead('GET', '/api/c/AAAAAAAAAAAAAAAA')).status, 404, 'a phone left open on a dead id is never blocked');
  const guess = client('198.51.100.8');
  const letters = C.CODE_ALPHABET;
  for (let i = 0; i < LIMITS.missesPerIp; i++) assert.strictEqual((await guess('GET', `/api/join/ZZZZ${letters[i % 32]}${letters[(i / 32) | 0]}`)).status, 404);
  const blocked = await guess('GET', `/api/join/${st.code}`);
  assert.deepStrictEqual([blocked.status, blocked.data.error], [429, 'Too many wrong codes from here. Try again in a few minutes.']);
  assert.strictEqual((await client('198.51.100.9')('GET', `/api/join/${st.code}`)).status, 200, 'another address is unaffected');
  const many = '198.51.100.10';
  for (let i = 0; i < LIMITS.cupsPerIp; i++) assert.strictEqual((await client(many)('POST', '/api/cups', NEW())).status, 200);
  const over = await client(many)('POST', '/api/cups', NEW());
  assert.deepStrictEqual([over.status, over.data.error], [429, 'That’s 10 tournaments from here this hour. Try again later.']);
  // A full room.
  const full = {}; for (let i = 0; i < C.LIMITS.members; i++) full[TAG(i)] = { name: 'Fan', ts: i };
  await store.merge('cups', st.id, { members: full });
  const late = await client()('POST', `/api/join/${st.code}`, { name: 'Late' });
  assert.deepStrictEqual([late.status, late.data.error], [409, 'This tournament has 120 phones in it - that’s the most one can have.']);
});

test('hostile input: a huge body is a 413, broken JSON a 400, markup never comes back, a result and an action carry nothing beyond their own fields, and names that look like object keys are just names', async () => {
  const c = client();
  assert.strictEqual((await c('POST', '/api/cups', JSON.stringify({ name: 'Ana', title: 'x'.repeat(20000) }))).status, 413);
  const broken = await c('POST', '/api/cups', '{"name": ');
  assert.deepStrictEqual([broken.status, broken.data.error], [400, 'That request could not be read.']);
  assert.strictEqual((await c('POST', '/api/cups', NEW({ title: '<img src=x onerror=alert(1)>' }))).status, 400);
  assert.strictEqual((await c('POST', '/api/cups', NEW({ players: ['<script>'] }))).status, 400);
  const st = await start({ name: 'Ana', title: `Cup${RLO}${ZW} of   cups`, players: ['constructor', '__proto__', 'toString', 'hasOwnProperty'] });
  assert.strictEqual(st.g.title, 'Cup of cups');
  assert.deepStrictEqual(Object.values(st.g.players).map((p) => p.name).sort(), ['constructor', 'hasOwnProperty', 'proto', 'toString']);
  const m = await joiner(st, 'Priya');
  await actOn(st, { t: 'start', seed: 'listed' });
  for (const mid of ['__proto__', 'constructor', 'r1m0.w', 'res', '']) assert.strictEqual((await result(m, st, mid, { w: 'a' })).status, 404, mid);
  let r = await result(m, st, 'r1m0', { w: 'a', by: '<b>Mallory</b>', at: 1, table: 9, next: 'r9m9', sa: null, sb: '' });
  assert.strictEqual(r.status, 200, r.text);
  assert.deepStrictEqual(Object.keys(r.data.g.res.r1m0).sort(), ['at', 'by', 'w']); assert.strictEqual(r.data.g.res.r1m0.by, 'Priya');
  for (const body of [{ action: null }, { action: 'start' }, { action: { t: '__proto__' } }, {}, []]) assert.strictEqual((await st.host('POST', `/api/c/${st.id}/act`, body)).status, 400);
  r = await m('POST', `/api/c/${st.id}/me`, { action: { t: 'claim', pid: '__proto__' } });
  assert.strictEqual(r.status, 404);
  const doc = await store.get('cups', st.id);
  assert.ok(!JSON.stringify(doc).includes('<') && !JSON.stringify(doc).includes('Mallory'));
  assert.deepStrictEqual(Object.keys(doc).sort(), ['code', 'createdAt', 'format', 'game', 'host', 'id', 'members', 'on', 'open', 'order', 'players', 'res', 'signup', 'started', 'tables', 'title', 'updatedAt', 'v']);
});

test('signed in (free): the organizer keeps a tournament on their account and opens it as the organizer on another phone; a member’s seat is never tied to an account; nothing is filed under the account id or the email', async () => {
  const host = client();
  const st = await start({}, host);
  assert.strictEqual((await host('POST', `/api/c/${st.id}/keep`)).status, 401, 'not signed in');
  await register('ana.champ', host);
  assert.deepStrictEqual((await host('GET', '/api/me')).data, { signedIn: true, email: mail('ana.champ'), keep: true });
  assert.deepStrictEqual((await host('POST', `/api/c/${st.id}/keep`)).data, { ok: true });
  const before = (await store.get('cups', st.id)).v;
  assert.deepStrictEqual((await host('POST', `/api/c/${st.id}/keep`)).data, { ok: true });
  assert.strictEqual((await store.get('cups', st.id)).v, before, 'keeping changes nothing anyone is shown');
  // Another phone, the same account: the organizer, with no key cookie.
  const other = client();
  const login = await other('POST', '/api/auth/login', { email: mail('ana.champ'), password: 'a long enough password' });
  assert.strictEqual(login.status, 200, login.text);
  const mine = await other('GET', '/api/mine');
  assert.deepStrictEqual(mine.data.list.map((x) => [x.id, x.title, x.game, x.format, x.role]), [[st.id, 'Garage Cup', 'Ping-pong', 'ko', 'host']]);
  assert.strictEqual(other.cookies.champ_k, undefined);
  assert.strictEqual((await viewOf(other, st)).role, 'host');
  assert.strictEqual((await other('POST', `/api/c/${st.id}/act`, { action: { t: 'start' } })).status, 200);
  assert.strictEqual((await result(other, st, 'r1m0', { w: 'a' })).data.g.res.r1m0.by, 'Ana');
  // A member who signs in is still only a member; a different account is a stranger.
  const m = await joiner(st, 'Priya'); await register('priya.champ', m);
  assert.strictEqual((await m('POST', `/api/c/${st.id}/keep`)).status, 403);
  assert.deepStrictEqual((await m('GET', '/api/mine')).data, { list: [] });
  const outsider = await register('omar.champ');
  assert.strictEqual((await outsider('GET', `/api/c/${st.id}`)).status, 404);
  // Removing it from the account's list; deleting the cup forgets it too.
  assert.deepStrictEqual((await other('DELETE', `/api/mine/${st.id}`)).data, { ok: true });
  assert.deepStrictEqual((await other('GET', '/api/mine')).data, { list: [] });
  assert.strictEqual((await other('DELETE', '/api/mine/not-an-id')).status, 400);
  await host('POST', `/api/c/${st.id}/keep`);
  await host('DELETE', `/api/c/${st.id}`);
  assert.deepStrictEqual((await host('GET', '/api/mine')).data, { list: [] });
});

test('what the store holds: cups and the accounts’ lists - and in them no browser key, no account id, no email address; the accounts live in the shared identity store', async () => {
  const host = await register('store.champ');
  const st = await start({}, host);
  await host('POST', `/api/c/${st.id}/keep`);
  const m = await joiner(st, 'Priya');
  await actOn(st, { t: 'start' }); await result(m, st, 'r1m0', { sa: 3, sb: 1 });
  const cups = await store.list('cups'), mine = await store.list('mine');
  assert.ok(cups.length > 0 && mine.length > 0);
  const users = identityStore.dump ? identityStore.dump() : null;
  const all = JSON.stringify([cups, mine]);
  assert.ok(!all.includes(AT) && !all.includes('example.com'), 'an email address is stored');
  for (const c of [host, m]) assert.ok(!all.includes(c.cookies.champ_k), 'a browser key is stored');
  const me = (await host('GET', '/api/auth/me')).data;
  const uid = me.user ? me.user.id : me.id;
  if (uid) assert.ok(!all.includes(uid), 'an account id is stored');
  const doc = await store.get('cups', st.id);
  assert.deepStrictEqual(Object.keys(doc.host).sort(), ['keyHash', 'name', 'owner']);
  assert.deepStrictEqual(Object.values(doc.members).map((x) => Object.keys(x).sort()), [['name', 'ts']]);
  assert.deepStrictEqual(Object.keys(mine.find((x) => x.s && x.s[st.id])).sort(), ['id', 'owner', 's', 'updatedAt']);
  assert.ok(users === null || typeof users === 'object');
});

/* ---------------- run ---------------- */

(async () => {
  const hostApp = express();
  hostApp.set('trust proxy', 1);
  hostApp.use('/champ', app);
  const server = http.createServer(hostApp).listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/champ`;
  let failed = 0;
  for (const t of tests) {
    try { await t.fn(); console.log(`  ok  ${t.name}`); } catch (err) { failed++; console.log(`  FAIL ${t.name}\n       ${err.stack.split('\n').slice(0, 8).join('\n       ')}`); }
  }
  server.close();
  console.log(`\n${tests.length - failed}/${tests.length} passed`);
  process.exit(failed ? 1 : 0);
})();
