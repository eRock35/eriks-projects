// The rules first (text, ids and the links, filling the hat, the settings,
// a game, again and empty, where the game stands, what each link is sent,
// the example), then the look, the page's promises and the copy, then end
// to end against the memory store:
//   HATFUL_MEMORY=1 node test/run.js   (or `npm test`)
//
// The HTTP half drives the real Express app mounted under /hatful, the
// way the lab mounts it, so the parser, the headers and the limiters run
// as deployed. The server's clock is stood on one day (`clock.now`). Every
// name here is made up; phone numbers are built from pieces so no file
// carries one.

const assert = require('assert');
const fs = require('fs');
const http = require('http');
const path = require('path');
const express = require('express');

if (process.env.HATFUL_MEMORY !== '1') {
  console.error('run with HATFUL_MEMORY=1');
  process.exit(1);
}

const { app, store, identityStore, clock, LIMITS } = require('../server');
const C = require('../public/hatful-core');
const D = require('../public/demo');
const G = require('../lib/lists');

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

/* A game built by hand for the rules. */
const NOW = Date.parse('2026-12-25T16:00:00Z');
const HID = (n) => `h${String(n).padStart(8, '0')}`;
let seq = 0;
const ctx = () => ({ now: NOW + (++seq) * 1000 });
const blank = () => ({ title: 'The hat', per: 4, secs: 45, teams: ['Team A', 'Team B'], round: 0, turn: 0, v: 0, slips: {} });
const apply = (doc, action) => { const c = C.act(doc, action, ctx()); return C.changed(c) ? C.patch(doc, c) : doc; };
const WORDS = ['Father Christmas', 'A snowman', 'Rudolph', 'Cinderella', 'Dracula', 'Robin Hood'];
/** Six slips: three from Ana, three from Tom. Not started. */
function hat6() {
  let d = blank();
  WORDS.forEach((text, i) => { d = apply(d, { t: 'slip', id: HID(i + 1), slip: { text, by: i < 3 ? 'Ana' : 'Tom' } }); });
  return d;
}
const started = () => apply(hat6(), { t: 'start' });
const got = (d, n) => apply(d, { t: 'got', id: HID(n), round: d.round });
const next = (d) => apply(d, { t: 'next', turn: d.turn });

test('text: a slip, a first name, a team’s name and the game’s name - cleaned to one line and a length; an email address, a link, a phone number and markup are refused with a reason, never quietly changed', () => {
  assert.deepStrictEqual(C.cleanSlip({ text: '  The   Tooth \n Fairy ', by: ` Mia${RLO}${ZW} ` }), { text: 'The Tooth Fairy', by: 'Mia' });
  for (const f of [(v) => C.cleanSlip({ text: v, by: 'Mia' }), (v) => C.cleanSlip({ text: 'Rudolph', by: v }), C.cleanTitle, (v) => C.cleanTeams(['Sofa', v])]) {
    throwsWith(() => f(`a${AT}b.example`), 400, /email/);
    throwsWith(() => f(`a${FW_AT}b`), 400);
    throwsWith(() => f('www.x.example'), 400, /link/i);
    throwsWith(() => f(PHONE), 400);
    throwsWith(() => f('<b>x</b>'), 400, /No < or >/);
  }
  throwsWith(() => C.cleanTitle('x'.repeat(61)), 400);
  throwsWith(() => C.cleanSlip({ text: 'x'.repeat(31), by: 'Mia' }), 400);
  throwsWith(() => C.cleanSlip({ text: 'Rudolph', by: 'x'.repeat(25) }), 400);
  throwsWith(() => C.cleanSlip({ by: 'Mia' }), 400, /Write something/);
  throwsWith(() => C.cleanSlip({ text: 'Rudolph' }), 400, /Whose slip/);
  throwsWith(() => C.cleanSlip(null), 400);
  assert.deepStrictEqual([C.cleanTitle(undefined), C.fold('  FATHER  christmas ')], ['', 'father christmas']);
});

test('ids and the links: a slip’s id is safe as a key inside a document; a link is an id and a key and nothing else; a game’s two keys open different things', () => {
  assert.ok(C.isSlipId('h0123abcd'));
  for (const bad of ['h0123abc', 'h0123abcde', 'H0123ABCD', 'm0123abcd', 'h0123abc.', '__proto__', '', null, 5]) assert.ok(!C.isSlipId(bad), String(bad));
  const id = G.newListId(), key = G.newKey(), look = G.newKey();
  assert.ok(C.isListId(id) && C.isKey(key) && !C.isKey(id) && !C.isListId(key));
  assert.deepStrictEqual(C.parseLink(`${id}.${key}`), { id, key });
  for (const bad of [`${id}.${key}x`, `${id}${key}`, `${id}.`, `.${key}`, '', null]) assert.strictEqual(C.parseLink(bad), null);
  const doc = { share: key, look };
  assert.deepStrictEqual([G.canOpen(doc, key), G.canOpen(doc, look), G.canOpen(doc, G.newKey()), G.canOpen(doc, ''), G.canOpen(null, key), G.canOpen({ share: key }, look)], ['edit', 'view', '', '', '', '']);
});

test('filling the hat: a slip goes in once (the same tap twice writes nothing); so many from one name and no more, however the name is capitalised; never the same thing twice; one person’s slips can all come out unread; a hundred and twenty to a hat; and once the game starts the hat is closed', () => {
  let d = apply(blank(), { t: 'slip', id: HID(1), slip: { text: 'Rudolph', by: 'Ana', at: 5, got: 1, team: 0 } });
  assert.deepStrictEqual(Object.keys(d.slips[HID(1)]).sort(), ['at', 'by', 'text']);
  assert.ok(d.slips[HID(1)].at > NOW);
  assert.ok(!C.changed(C.act(d, { t: 'slip', id: HID(1), slip: { text: 'Something else', by: 'Tom' } }, ctx())), 'the same id twice');
  throwsWith(() => C.act(d, { t: 'slip', id: HID(2), slip: { text: ' RUDOLPH ', by: 'Tom' } }, ctx()), 400, /already put that in/);
  for (const id of ['x', '__proto__', 'slips', 'got', null, 5, `${HID(1)}.text`]) throwsWith(() => C.act(d, { t: 'slip', id, slip: { text: 'A kite', by: 'Tom' } }, ctx()), 400);
  for (let i = 2; i <= 4; i++) d = apply(d, { t: 'slip', id: HID(i), slip: { text: `Thing ${i}`, by: i % 2 ? 'ANA' : 'ana' } });
  throwsWith(() => C.act(d, { t: 'slip', id: HID(5), slip: { text: 'A fifth', by: ' Ana ' } }, ctx()), 400, /That is your 4/);
  assert.ok(C.changed(C.act(d, { t: 'slip', id: HID(5), slip: { text: 'A fifth', by: 'Tom' } }, ctx())), 'someone else still can');
  assert.ok(C.changed(C.act({ ...d, per: 5 }, { t: 'slip', id: HID(5), slip: { text: 'A fifth', by: 'Ana' } }, ctx())));
  // Start over for one person: all four come out; nobody else's do.
  d = apply(d, { t: 'slip', id: HID(9), slip: { text: 'Dracula', by: 'Tom' } });
  assert.deepStrictEqual(C.act(d, { t: 'unslips', by: ' ANA ' }, ctx()).del, [1, 2, 3, 4].map((i) => `slips.${HID(i)}`));
  assert.ok(!C.changed(C.act(d, { t: 'unslips', by: 'Nobody' }, ctx())) && !C.changed(C.act(d, { t: 'unslips', by: {} }, ctx())));
  throwsWith(() => C.act(d, { t: 'unslips', by: '<b>' }, ctx()), 400);
  const full = { ...blank(), slips: Object.fromEntries(Array.from({ length: 120 }, (_, i) => [HID(i), { text: `Thing ${i}`, by: `P${i}`, at: i + 1 }])) };
  throwsWith(() => C.act(full, { t: 'slip', id: HID(5000), slip: { text: 'One more', by: 'Zed' } }, ctx()), 400, /hat is full/);
  // Closed once the game is on.
  const g = started();
  throwsWith(() => C.act(g, { t: 'slip', id: HID(50), slip: { text: 'Late', by: 'Zed' } }, ctx()), 400, /hat is closed/);
  throwsWith(() => C.act(g, { t: 'unslips', by: 'Ana' }, ctx()), 400, /hat is closed/);
  assert.ok(!C.changed(C.act(g, { t: 'slip', id: HID(1), slip: { text: 'x', by: 'y' } }, ctx())), 'a slip already in is still just "already in"');
  // A damaged document still reads.
  assert.deepStrictEqual(C.slipsOf({ slips: { nope: { text: 'x', by: 'y' }, [HID(1)]: null, [HID(2)]: { text: '', by: 'y' }, [HID(3)]: { text: 'x' }, [HID(4)]: { text: 'Kite', by: 'Mia', at: 'x' } } }), [{ id: HID(4), text: 'Kite', by: 'Mia', at: 0 }]);
});

test('the settings: slips each (1 to 8), seconds a turn (30, 45, 60 or 90) and two to four teams with different names - changed only when they differ, and only before the game starts; the name can change any time', () => {
  const d = hat6();
  assert.deepStrictEqual(C.act(d, { t: 'setup', title: ' Boxing  Day ', per: 3, secs: 60, teams: [' Sofa ', 'Armchairs', 'Floor'] }, ctx()).set, { title: 'Boxing Day', per: 3, secs: 60, teams: ['Sofa', 'Armchairs', 'Floor'] });
  assert.deepStrictEqual(C.act(d, { t: 'setup', title: 'The hat', per: 4, secs: 45, teams: ['Team A', 'Team B'] }, ctx()).set, {});
  assert.deepStrictEqual(C.act(d, { t: 'setup', title: '' }, ctx()).set, {});
  for (const per of [0, 9, 2.5, '3', null, [3]]) throwsWith(() => C.act(d, { t: 'setup', per }, ctx()), 400, /Slips each: 1 to 8/);
  for (const secs of [0, 20, 44, '45', null, 120]) throwsWith(() => C.act(d, { t: 'setup', secs }, ctx()), 400, /30, 45, 60 or 90/);
  for (const teams of [['Only one'], ['a', 'b', 'c', 'd', 'e'], [], 'Sofa', null, ['', '  ']]) throwsWith(() => C.act(d, { t: 'setup', teams }, ctx()), 400);
  throwsWith(() => C.act(d, { t: 'setup', teams: ['Sofa', ' SOFA '] }, ctx()), 400, /same name/);
  throwsWith(() => C.act(d, { t: 'setup', title: '<b>' }, ctx()), 400);
  const g = started();
  for (const a of [{ per: 2 }, { secs: 30 }, { teams: ['X', 'Y'] }]) throwsWith(() => C.act(g, { t: 'setup', ...a }, ctx()), 400, /The game has started/);
  assert.deepStrictEqual(C.act(g, { t: 'setup', title: 'Still naming it' }, ctx()).set, { title: 'Still naming it' });
  assert.deepStrictEqual([C.perOf({}), C.perOf({ per: 12 }), C.secsOf({}), C.secsOf({ secs: 50 }), C.teamsOf({}), C.teamsOf({ teams: ['One'] }), C.teamsOf({ teams: ['a', 'b', 'c', 'd', 'e'] }).length], [4, 4, 45, 45, ['Team A', 'Team B'], ['Team A', 'Team B'], 4]);
});

test('a game: it starts with six slips or more; a slip guessed scores for the team whose turn it is - the game says whose, never the page; the same tap twice scores once; time up passes the turn, once; the last slip of a round ends the round and the turn, and every slip is back in for the next', () => {
  throwsWith(() => C.act(apply(hat6(), { t: 'unslips', by: 'Tom' }), { t: 'start' }, ctx()), 400, /at least 6 slips/);
  let d = started();
  assert.deepStrictEqual([d.round, d.turn, d.got], [1, 0, { r1: {}, r2: {}, r3: {} }]);
  assert.ok(!C.changed(C.act(d, { t: 'start' }, ctx())));
  // Team A's turn: two slips.
  assert.deepStrictEqual(C.act(d, { t: 'got', id: HID(1), round: 1, team: 1, turn: 7 }, ctx()), { set: { [`got.r1.${HID(1)}`]: 0 }, del: [] });
  d = got(got(d, 1), 2);
  assert.ok(!C.changed(C.act(d, { t: 'got', id: HID(1), round: 1 }, ctx())), 'already guessed this round');
  assert.ok(!C.changed(C.act(d, { t: 'got', id: HID(3), round: 2 }, ctx())), 'a tap for another round');
  throwsWith(() => C.act(d, { t: 'got', id: HID(99), round: 1 }, ctx()), 404);
  for (const id of ['__proto__', null, 5, `${HID(1)}.x`]) throwsWith(() => C.act(d, { t: 'got', id, round: 1 }, ctx()), 404);
  // Time up: Team B. The same "time up" again does not skip Team B.
  const ended = d.turn;
  d = next(d);
  assert.deepStrictEqual([d.turn, C.plan(d).up], [1, { i: 1, name: 'Team B' }]);
  assert.ok(!C.changed(C.act(d, { t: 'next', turn: ended }, ctx())));
  for (const turn of ['1', null, undefined, 1.5]) assert.ok(!C.changed(C.act(d, { t: 'next', turn }, ctx())));
  d = got(got(got(d, 3), 4), 5);
  assert.deepStrictEqual(C.plan(d).left.map((s) => s.text), ['Robin Hood']);
  // The last slip: round two, the next team, and a full hat.
  const last = C.act(d, { t: 'got', id: HID(6), round: 1 }, ctx());
  assert.deepStrictEqual(last.set, { [`got.r1.${HID(6)}`]: 1, round: 2, turn: 2 });
  d = C.patch(d, last);
  const p = C.plan(d);
  assert.deepStrictEqual([p.round, p.rule.name, p.up.name, p.left.length, p.scores], [2, 'One word', 'Team A', 6, [{ name: 'Team A', score: 2, rounds: [2, 0, 0] }, { name: 'Team B', score: 4, rounds: [4, 0, 0] }]]);
  assert.ok(!C.changed(C.act(d, { t: 'got', id: HID(1), round: 1 }, ctx())), 'round one is over');
  // Rounds two and three in one turn each: the game ends, and stays ended.
  for (let n = 1; n <= 6; n++) d = got(d, n);
  assert.deepStrictEqual([d.round, d.turn], [3, 3]);
  for (let n = 1; n <= 6; n++) d = got(d, n);
  const end = C.plan(d);
  assert.deepStrictEqual([d.round, end.done, end.up, end.rule, end.left, end.scores.map((s) => [s.name, s.score, s.rounds]), end.winners], [4, true, null, null, [], [['Team A', 8, [2, 6, 0]], ['Team B', 10, [4, 0, 6]]], ['Team B']]);
  assert.ok(!C.changed(C.act(d, { t: 'got', id: HID(1), round: 4 }, ctx())) && !C.changed(C.act(d, { t: 'next', turn: d.turn }, ctx())));
  // Three teams take turns in order, round after round.
  let three = apply(apply(hat6(), { t: 'setup', teams: ['A', 'B', 'C'] }), { t: 'start' });
  const order = [];
  for (let i = 0; i < 5; i++) { order.push(C.plan(three).up.name); three = next(three); }
  assert.deepStrictEqual(order, ['A', 'B', 'C', 'A', 'B']);
  // A draw names both; nobody scoring names nobody.
  const draw = { ...started(), round: 4, got: { r1: { [HID(1)]: 0, [HID(2)]: 1 }, r2: {}, r3: {} } };
  assert.deepStrictEqual([C.plan(draw).winners, C.plan({ ...started(), round: 4 }).winners], [['Team A', 'Team B'], []]);
  throwsWith(() => C.act(d, { t: 'nope' }, ctx()), 400);
  throwsWith(() => C.act(d, null, ctx()), 400);
});

test('again and empty: the same hat starts a new game with the scores gone and every slip still in; tipping the hat out removes every slip and the game and keeps the settings', () => {
  let d = got(got(started(), 1), 2);
  const again = apply(next(d), { t: 'again' });
  assert.deepStrictEqual([again.round, again.turn, again.got, Object.keys(again.slips).length, C.plan(again).scores.map((s) => s.score)], [1, 0, { r1: {}, r2: {}, r3: {} }, 6, [0, 0]]);
  assert.ok(!C.changed(C.act(hat6(), { t: 'again' }, ctx())), 'nothing to play again before a game');
  d = apply({ ...d, per: 3, teams: ['Sofa', 'Armchairs'] }, { t: 'empty' });
  assert.deepStrictEqual([d.round, d.turn, Object.keys(d.slips).length, d.per, d.teams, C.plan(d).canStart], [0, 0, 0, 3, ['Sofa', 'Armchairs'], false]);
  assert.ok(!C.changed(C.act(blank(), { t: 'empty' }, ctx())));
  // The hat is open again.
  assert.ok(C.changed(C.act(d, { t: 'slip', id: HID(70), slip: { text: 'Rudolph', by: 'Ana' } }, ctx())));
});

test('where the game stands, worked out on every read and never stored: who has put in how many and who is done, whether it can start, the round’s rule, who is up, what is left in the hat and the score round by round', () => {
  const p = C.plan(hat6());
  assert.deepStrictEqual([p.count, p.people, p.canStart, p.need, p.round, p.rule, p.up, p.left, p.done, p.full], [6, [{ name: 'Ana', n: 3, full: false }, { name: 'Tom', n: 3, full: false }], true, 0, 0, null, null, [], false, false]);
  assert.deepStrictEqual([C.plan({ ...hat6(), per: 3 }).people.map((x) => x.full), C.plan(blank()).need, C.plan(blank()).canStart], [[true, true], 6, false]);
  assert.deepStrictEqual(C.ROUNDS.map((r) => [r.n, r.name]), [[1, 'Say anything'], [2, 'One word'], [3, 'Act it out']]);
  // Scores count only real slips and real teams.
  const odd = { ...started(), got: { r1: { [HID(1)]: 0, [HID(2)]: 7, [HID(99)]: 1, nope: 0, [HID(3)]: '1' }, r2: 'x' } };
  assert.deepStrictEqual([C.plan(odd).scores.map((s) => s.score), C.plan(odd).left.length], [[1, 0], 5]);
  for (const k of ['people', 'scores', 'left', 'up', 'winners']) assert.ok(!(k in started()), `${k} is stored`);
});

test('what each link is sent: the host’s the whole game and never a key; a guest’s how full the hat is, who has put in how many, the round and the score - never what is on a slip, and no slip ids', () => {
  const d = { ...got(started(), 1), id: G.newListId(), share: G.newKey(), look: G.newKey(), v: 12 };
  const v = C.view(d);
  assert.deepStrictEqual(Object.keys(v).sort(), ['got', 'id', 'per', 'round', 'secs', 'slips', 't', 'teams', 'title', 'turn']);
  assert.deepStrictEqual([v.t, v.slips[HID(1)].text, Object.keys(v.slips[HID(1)]).sort()], ['12', 'Father Christmas', ['at', 'by', 'text']]);
  assert.ok(!/share|look/.test(JSON.stringify(v)));
  const h = C.hat(d);
  assert.deepStrictEqual(Object.keys(h).sort(), ['by', 'count', 'hat', 'id', 'left', 'per', 'round', 'scores', 'secs', 't', 'teams', 'title', 'turn']);
  assert.deepStrictEqual([h.hat, h.count, h.by, h.round, h.left, h.scores.map((s) => s.score)], [true, 6, [{ name: 'Ana', n: 3 }, { name: 'Tom', n: 3 }], 1, 5, [1, 0]]);
  const text = JSON.stringify(h);
  assert.ok(!WORDS.some((w) => text.includes(w)) && !/"slips"|"text"|"got"|share|look|h0000/.test(text), text);
  assert.deepStrictEqual([C.view({ title: 5, slips: 'x', v: 'x', round: 9, turn: -1, teams: 'x' }).title, C.view({}).t, C.view({ round: 9 }).round, C.view({ turn: -1 }).turn], ['The hat', '0', 0, 0]);
});

test('what is kept and for how long: a game on a link is deleted 14 days after its last change', () => {
  assert.ok(!C.expired({ updatedAt: new Date(NOW - 14 * DAY).toISOString() }, NOW));
  assert.ok(C.expired({ updatedAt: new Date(NOW - 14 * DAY - 1).toISOString() }, NOW));
  assert.ok(C.expired({}, NOW) && C.expired({ updatedAt: 'never' }, NOW));
  assert.strictEqual(C.LIMITS.keepDays, 14);
});

test('putting a hat a phone already holds on a link: its name, settings and slips are cleaned on the way in; no round, turn or score is read, so a game always starts on the server; nothing else posted is read', () => {
  const mine = got(started(), 1);
  const d = C.cleanList({ ...C.view(mine), share: 'x', look: 'y', v: 9, id: 'mine', owner: 'me' }, NOW);
  assert.deepStrictEqual(Object.keys(d).sort(), ['per', 'round', 'secs', 'slips', 'teams', 'title', 'turn']);
  assert.deepStrictEqual([d.round, d.turn, d.slips], [0, 0, mine.slips]);
  assert.deepStrictEqual(C.cleanList({}, NOW), { title: 'The hat', per: 4, secs: 45, teams: ['Team A', 'Team B'], round: 0, turn: 0, slips: {} });
  throwsWith(() => C.cleanList({ slips: { nope: { text: 'x', by: 'y' } } }, NOW), 400);
  throwsWith(() => C.cleanList({ slips: { [HID(1)]: { text: 'Rudolph', by: 'Ana' }, [HID(2)]: { text: 'rudolph', by: 'Tom' } } }, NOW), 400);
  throwsWith(() => C.cleanList({ slips: { [HID(1)]: { text: '<b>', by: 'Ana' } } }, NOW), 400);
  throwsWith(() => C.cleanList({ slips: { [HID(1)]: { text: 'Rudolph' } } }, NOW), 400);
  throwsWith(() => C.cleanList({ per: 20 }, NOW), 400);
  throwsWith(() => C.cleanList({ secs: 5 }, NOW), 400);
  throwsWith(() => C.cleanList({ teams: ['One'] }, NOW), 400);
  throwsWith(() => C.cleanList({ title: `x${AT}y.example` }, NOW), 400);
  throwsWith(() => C.cleanList({ slips: Object.fromEntries(Array.from({ length: 121 }, (_, i) => [HID(i), { text: `T${i}`, by: 'x' }])) }, NOW), 400, /120 slips/);
});

test('no clock and no dice in the rules: "now" and every id are handed in, and which slip comes out is the page’s pick', () => {
  const src = read('public/hatful-core.js').replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.ok(!/Date\.now|Math\.random|new Date\(|crypto|performance\.now/.test(src));
  const g = started();
  assert.deepStrictEqual(C.plan(g), C.plan(g));
  const js = read('public/app.js');
  assert.ok(js.includes('crypto.getRandomValues(b);') && js.includes('return pool[b[0] % pool.length];') && !/Math\.random/.test(js));
});

test('the example: built by the same rules with no dice, every slip clean; eighteen slips from six people, round two under way, ten left in the hat and the second team up', () => {
  const d = D.make();
  assert.deepStrictEqual(D.make(), d);
  assert.deepStrictEqual(C.cleanList(C.view(d), NOW).slips, d.slips);
  const p = C.plan(d);
  assert.deepStrictEqual([p.count, p.round, p.up, p.left.length, p.scores.map((s) => [s.name, s.score, s.rounds]), p.people.map((x) => [x.n, x.full])], [18, 2, { i: 1, name: 'Armchairs' }, 10, [['Sofa', 14, [10, 4, 0]], ['Armchairs', 12, [8, 4, 0]]], Array(6).fill([3, true])]);
  assert.ok(!/Math\.random|Date\.now|new Date\(/.test(read('public/demo.js')));
});

test('every text colour holds 4.5:1 on its surface in both themes; the lab card’s two colours hold white text, stand 20+ in CIE Lab from the cards that demand it and are the farthest left from every other card (12.1+) and its emoji is on no other card - drop #103 on 2026-12-25; 44px targets; motion only when asked for; no gradients', () => {
  const css = read('public/app.css');
  const tokens = (block) => Object.fromEntries([...block.matchAll(/--([a-z0-9-]+):\s*(#[0-9a-f]{6})/gi)].map((m) => [m[1], m[2].toLowerCase()]));
  const light = tokens(css.slice(css.indexOf(':root {'), css.indexOf('@media (prefers-color-scheme: dark)')));
  const darkBlock = css.slice(css.indexOf(':root[data-theme="dark"]'));
  const dark = tokens(darkBlock.slice(0, darkBlock.indexOf('}')));
  assert.deepStrictEqual(tokens(css.slice(css.indexOf('@media (prefers-color-scheme: dark)'), css.indexOf(':root[data-theme="dark"]'))), dark, 'both dark blocks agree');
  assert.deepStrictEqual([light.bg, dark.bg, light.accent, dark.accent], ['#ffffff', '#000000', '#540078', '#e2b8ff']);
  for (const [name, t] of [['light', light], ['dark', dark]]) {
    const ok = (fg, bg, min) => assert.ok(ratio(t[fg], t[bg]) >= (min || 4.5), `${name} ${fg} on ${bg}: ${ratio(t[fg], t[bg]).toFixed(2)}`);
    for (const fg of ['text', 'muted', 'link']) for (const bg of ['bg', 'card2', 'sheet']) ok(fg, bg);
    ok('accent-ink', 'accent'); ok('link', 'accent-bg'); ok('text', 'accent-bg'); ok('bg', 'text'); ok('accent', 'bg'); ok('accent', 'sheet');
    for (const k of ['good', 'warn', 'bad']) { ok(k, `${k}-bg`); ok(k, 'bg'); ok(k, 'sheet'); }
    ok('brand', 'bg', 3); ok('line2', 'bg', 1.3);
  }
  const LAB = require('../../../lab');
  const lab = LAB.get('hatful');
  assert.ok(lab, 'Hatful is in lab.js');
  assert.deepStrictEqual([lab.dropped, lab.status, lab.onAsk, LAB.APPS.indexOf(lab) + 1], ['2026-12-25', 'testing', undefined, 103]);
  assert.deepStrictEqual([lab.color, lab.color2, light.brand], ['#540078', '#7e42d8', '#540078']);
  assert.ok(ratio('#ffffff', lab.color) >= 4.5 && ratio('#ffffff', lab.color2) >= 4.5, 'the lab card colours hold white text');
  // 20+ from each card whose own test demands 20 of every other card, and
  // 12.1+ from every other card that existed when Hatful dropped: these
  // are the farthest there were. A later card answers for its own distance.
  const STRICT = ['snug', 'ladle', 'spotted', 'reset', 'trek', 'stars', 'punch', 'arrivals', 'baste', 'doorbuster'];
  const mineAt = LAB.APPS.indexOf(lab);
  const VS = String.fromCharCode(0xFE0F);
  LAB.APPS.forEach((a, i) => {
    if (a.slug === 'hatful') return;
    assert.notStrictEqual(a.emoji.split(VS).join(''), lab.emoji.split(VS).join(''), `${a.slug} has the same emoji`);
    if (i > mineAt) return;
    const min = STRICT.includes(a.slug) ? 20 : 12.1;
    for (const c of [a.color, a.color2]) for (const mine of [lab.color, lab.color2]) assert.ok(labDist(mine, c) >= min, `${mine} is ${labDist(mine, c).toFixed(1)} from ${a.slug}'s ${c}`);
  });
  // What the comment in lab.js says was measured.
  assert.ok([LAB.get('tada').color, LAB.get('tada').color2].some((c) => labDist(lab.color, c).toFixed(2) === '12.12'));
  assert.ok([LAB.get('sieve').color, LAB.get('sieve').color2].some((c) => labDist(lab.color2, c).toFixed(2) === '12.12'));
  assert.deepStrictEqual([ratio('#ffffff', lab.color).toFixed(2), ratio('#ffffff', lab.color2).toFixed(2)], ['12.74', '5.74']);
  assert.strictEqual(lab.features.length, 4);
  assert.ok(read('public/icon.svg').includes(lab.color));
  // Targets.
  assert.match(css, /\.btn \{[^}]*min-height: 48px/); assert.match(css, /\.btn\.small \{[^}]*min-height: 44px/);
  assert.match(css, /\.tabbar button \{[^}]*min-height: 48px/); assert.match(css, /\.input \{[^}]*min-height: 48px/);
  assert.match(css, /\.link-btn \{[^}]*min-height: 44px/); assert.match(css, /\.gbtn \{[^}]*min-height: 44px/);
  assert.match(css, /\.big-btn \{[^}]*min-height: 64px/);
  assert.match(css, /body \{[^}]*overflow-x: hidden/);
  // Motion: every animation and transition sits inside the no-preference
  // block - the clock changes its number and its colour, and nothing moves.
  const start = css.indexOf('@media (prefers-reduced-motion: no-preference)');
  const end = css.indexOf('@media print');
  assert.ok(start > 0 && end > start);
  const outside = css.slice(0, start) + css.slice(end);
  assert.ok(!/\b(animation|transition)\s*:/.test(outside) && !/@keyframes/.test(outside), 'motion outside the no-preference block');
  assert.ok(!/gradient\(/.test(css) && !/@import|url\(/.test(css), 'no gradients, nothing fetched');
  assert.ok(!/font-family:/.test(css), 'system fonts only');
  // Nothing left over from the app this one's scaffold came from (the
  // store's own comments talk about its queue of transactions).
  for (const f of ['public/app.css', 'public/app.js', 'public/index.html', 'public/hatful-core.js', 'public/demo.js', 'public/manifest.webmanifest', 'public/icon.svg', 'server.js', 'lib/lists.js', 'lib/store.js', 'package.json']) {
    const text = f === 'lib/store.js' ? read(f).replace(/queue/gi, '') : read(f);
    assert.ok(!/mislaid|nextup|lost property|\bstaff\b|\bboard\b|58003e|\.tk\b|\bqueued?\b|\btickets?\b/i.test(text), `${f} still talks about the app it was built from`);
  }
});

test('the page’s promises: no inline script, handler or style attribute anywhere; every script and style is this app’s own and relative; the verify banner is wired; the host’s key travels in a header and leaves the address bar while the guests’ key stays so the page can be reloaded; a guest’s page stores nothing and can only add a slip; the host’s page never draws a slip before it is pulled out; every word typed is escaped; every button the page draws has a handler, every form a reader, and every action it sends has a rule', () => {
  const html = read('public/index.html');
  assert.ok(!/<script(?![^>]*\bsrc=)/i.test(html), 'an inline script');
  assert.ok(!/\son[a-z]+\s*=/i.test(html) && !/\sstyle\s*=/i.test(html) && !/<style/i.test(html));
  const srcs = [...html.matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]);
  assert.deepStrictEqual(srcs, ['hatful-core.js', 'demo.js', 'verify-banner.js', 'app.js']);
  assert.ok(html.includes('<script src="verify-banner.js" data-mount="api/auth" defer></script>'));
  for (const m of html.replace(/<!-- lab:og[\s\S]*?\/lab:og -->/, '').matchAll(/(?:href|src)="([^"]+)"/g)) assert.ok(!/^(https?:)?\/\//.test(m[1]) && !m[1].startsWith('/'), `${m[1]} is not relative`);
  for (const f of [...srcs, 'app.css', 'icon.svg', 'manifest.webmanifest']) assert.ok(fs.existsSync(path.join(ROOT, 'public', f)), `${f} does not exist`);
  const js = read('public/app.js');
  assert.ok(!/style\s*=|\.style\.|setAttribute\('style|\son[a-z]+=|<script/i.test(js), 'the page writes a style or a handler');
  assert.ok(!/geolocation|getUserMedia|Notification|navigator\.contacts|eval\(|new Function|MediaRecorder|document\.cookie|new Audio|speechSynthesis/.test(js));
  assert.ok(js.includes("const BASE = location.pathname.replace(/[^/]*$/, '');") && js.includes('fetch(BASE + url'));
  assert.ok(!/fetch\(['"]\//.test(js), 'a URL that is not relative to BASE');
  assert.ok(js.includes("if (key) headers['X-Hatful-Link'] = key;") && js.includes("else if (state.share) headers['X-Hatful-Link'] = state.share.key;"));
  assert.ok(!/api\/l\/[^`'"]*\.key/.test(js), 'a key is never put in a URL the server sees');
  const open = js.slice(js.indexOf('async function openLink(link)'), js.indexOf('async function takeLink(link)'));
  assert.ok(open.indexOf("history.replaceState(null, '', location.pathname + location.search);") < open.indexOf('await'));
  assert.ok(js.includes("if (out.can !== 'edit') throw"), 'a guests’ key pasted as a host link opens no game');
  // The guests' link: read with its own key, nothing kept on the phone.
  const view = js.slice(js.indexOf('async function openView(link)'), js.indexOf('/* ---------------------------------------------------------------- *\n   * The example'));
  assert.ok(view.length > 200 && !/replaceState|ls\.set|setDoc|save\(\)|localStorage/.test(view), 'a guest’s page stores or strips something');
  assert.ok(view.includes("await api('GET', `api/l/${link.id}`, undefined, link.key)"));
  const guest = js.slice(js.indexOf('async function submitGuest(form)'), js.indexOf('async function submitSetup(form)'));
  assert.ok(guest.includes("{ action: { t: 'slip', id: newId('h'), slip: { text, by } } }, v.key)") && !/ls\.set|localStorage|setDoc/.test(guest));
  const viewer = js.slice(js.indexOf('function viewerPage()'), js.indexOf('function render()'));
  assert.ok(viewer.length > 100 && !/data-act=|\.slips|s\.text/.test(viewer), 'a guest’s page has a button, or reads a slip');
  // Before a slip is pulled out, the host's page draws counts and names only.
  const fill = js.slice(js.indexOf('function fillPage(p)'), js.indexOf('function betweenPage(p)'));
  const between = js.slice(js.indexOf('function betweenPage(p)'), js.indexOf('function turnPage(p)'));
  for (const [name, part] of [['fillPage', fill], ['betweenPage', between], ['scoresPage', js.slice(js.indexOf('function scoresPage(p)'), js.indexOf('function morePage(p)'))], ['morePage', js.slice(js.indexOf('function morePage(p)'), js.indexOf('/** A guest\'s page'))]]) assert.ok(part.length > 100 && !/s\.text|p\.slips|slipsOf/.test(part), `${name} draws what is on a slip`);
  assert.strictEqual((js.match(/esc\(s\.text\)/g) || []).length, 1, 'a slip is drawn in one place: the turn');
  // Everything typed is escaped where it is drawn.
  for (const raw of ['>${state.doc.title}<', '>${g.title}<', '>${s.name}<', '${x.name}<', '${s.text}', '>${p.up.name}<', '"${state.doc.title}"', '"${state.me}"', '${p.teams[i]', '${p.winners']) assert.ok(!js.includes(raw) || raw === '${p.teams[i]' && js.includes('esc(p.teams[i] || \'\')') || raw === '${p.winners' && !/[^(]\$\{p\.winners/.test(js.replace(/esc\(\$\{/g, '')), `${raw} is drawn unescaped`);
  assert.ok(js.includes('<p class="slip">${s ? esc(s.text) : \'\'}</p>') && js.includes('value="${esc(state.me)}"'));
  // An answer that arrives after the page moved on (the example opened) is dropped.
  assert.strictEqual((js.match(/if \(state\.share !== sh\) return/g) || []).length, 4);
  // The clock runs from when the turn ends, and a turn cannot outlive its game.
  assert.ok(js.includes('Math.max(0, Math.ceil((state.turnOn.ends - Date.now()) / 1000))') && js.includes('if (state.turnOn && !Core.plan(state.doc).up) state.turnOn = null;'));
  // Every data-act the page writes has a handler, and every handler is used.
  const acts = new Set([...(html + js).matchAll(/data-act="([a-z-]+)"/g)].map((m) => m[1]));
  const block = js.slice(js.indexOf('const acts = {'), js.indexOf("document.addEventListener('click'"));
  const handled = new Set([...block.matchAll(/^ {4}(?:async )?'?([a-z-]+)'?\(/gm)].map((m) => m[1]));
  assert.ok(acts.size >= 24, String(acts.size));
  for (const a of acts) assert.ok(handled.has(a), `nothing handles data-act="${a}"`);
  for (const a of handled) assert.ok(acts.has(a), `a handler nothing calls: ${a}`);
  const forms = new Set([...js.matchAll(/data-form="([a-z]+)"/g)].map((m) => m[1]));
  assert.deepStrictEqual([...forms].sort(), ['guest', 'setup', 'slip']);
  assert.ok(js.includes('const forms = { slip: submitSlip, guest: submitGuest, setup: submitSetup };'));
  // Every action the page sends is one the door knows - and it sends them all.
  const core = read('public/hatful-core.js');
  const sent = new Set([...js.matchAll(/\{ t: '([a-z]+)'/g)].map((m) => m[1]));
  assert.deepStrictEqual([...sent].sort(), ['again', 'empty', 'got', 'next', 'setup', 'slip', 'start', 'unslips']);
  assert.deepStrictEqual([...new Set([...core.matchAll(/a\.t === '([a-z]+)'/g)].map((m) => m[1]))].sort(), [...sent].sort(), 'a rule the page never uses, or the other way round');
  const tabs = [...html.matchAll(/data-act="tab" data-tab="([a-z]+)"/g)].map((m) => m[1]);
  assert.deepStrictEqual(tabs, ['hat', 'scores', 'more', 'hat', 'scores', 'more']);
  // Every class the page writes exists in the stylesheet.
  const css = read('public/app.css');
  const classes = new Set([...js.matchAll(/class="([a-z0-9 -]+)"/g)].flatMap((m) => m[1].split(' ')).filter(Boolean));
  assert.ok(classes.size >= 45, String(classes.size));
  for (const c of [...classes, 'up', 'low', 'sheet', 'toast', 'tabbar', 'topnav']) assert.ok(new RegExp(`\\.${c}[ .{:,\\[>+]`).test(css), `.${c} has no style`);
  const man = JSON.parse(read('public/manifest.webmanifest'));
  assert.deepStrictEqual([man.start_url, man.name], ['./', 'Hatful']);
});

test('the copy and the switches: no model is called and none is claimed; the page says what is kept, that the guests’ link is never sent a slip, and what it cannot stop; the memory switch is refused on Cloud Run; the notes carry no address or session link', () => {
  const pkg = JSON.parse(read('package.json'));
  assert.deepStrictEqual(Object.keys(pkg.dependencies).sort(), ['@google-cloud/firestore', '@simplewebauthn/server', 'express']);
  assert.ok(pkg.scripts.test.includes('REQUIRE_VERIFIED_FOR_FREE_AI=0') && pkg.scripts.test.includes('HATFUL_MEMORY=1'));
  const server = read('server.js');
  assert.ok(!/anthropic|claude|openai|messages\.create|FAKE_AI/i.test(server.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '')), 'the server has no model client');
  assert.ok(!/requireBudget|recordUsage/.test(server));
  const page = read('public/app.js') + read('public/index.html');
  assert.ok(page.includes('Free, no sign-in, no AI.') && page.includes('No email, no account, no AI, and nothing about who opened it.'));
  assert.ok(!/\bAI-powered|smart suggestions|we use AI|powered by|guaranteed|cheat-proof|impossible to|\bsecure\b|encrypted/i.test(page), 'it does not promise a secrecy it does not have');
  assert.ok(page.includes('The guests’ link is never sent what is on a slip.'));
  assert.ok(page.includes('It can put slips in the hat and nothing else - nobody can read the hat with it.'));
  assert.ok(page.includes('whoever holds the host’s phone could read the hat if they went looking. It is built so that nobody sees it by accident.'));
  assert.ok(page.includes('The host link runs the game and can read the hat'));
  assert.ok(page.includes('deleted 14 days after it was last changed') && page.includes('Until you put it on a link, all of it stays on this phone.'));
  const store = read('lib/store.js');
  assert.ok(store.includes("if (MEMORY && process.env.K_SERVICE)") && store.includes("process.env.HATFUL_COLLECTION_PREFIX"));
  const md = read('CLAUDE.md');
  for (const need of ['No model', '14 days', 'X-Hatful-Link', 'Not built, on purpose', 'everyday', 'Christmas', '`hat(doc)`', 'never what is on a slip', 'The same 404', 'traditional', 'guestMay']) assert.ok(md.includes(need), `CLAUDE.md does not mention ${need}`);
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
  call.ip = ip;
  return call;
}
// The server stands on the afternoon of Friday, December 25, 2026.
let tick = 0;
clock.now = () => NOW + (++tick);
const GONE = 'This game isn’t here any more. It may have been deleted, or the link was switched off.';
const H = 'X-Hatful-Link';
const SLIP = (n, by) => ({ text: WORDS[n - 1], by: by || 'Ana' });
const LIST = (over) => ({ title: 'Christmas afternoon', per: 3, secs: 30, teams: ['Sofa', 'Armchairs'], slips: { [HID(1)]: SLIP(1), [HID(2)]: SLIP(2) }, ...(over || {}) });
const SIX = () => ({ slips: Object.fromEntries(WORDS.map((text, i) => [HID(i + 1), { text, by: i < 3 ? 'Ana' : 'Tom' }])) });
/** A phone puts its hat on a link. `open` is a phone with the host's
 *  link; `look` is a guest with the guests' link. */
async function share(over, c) {
  c = c || client();
  const r = await c('POST', '/api/lists', LIST(over));
  assert.strictEqual(r.status, 200, r.text);
  const sw = { id: r.data.id, key: r.data.key, lookKey: r.data.look, g: r.data.g };
  const holder = (key) => (phone) => {
    const p = phone || client();
    const h = { [H]: key };
    return { c: p, get: (q) => p('GET', `/api/l/${sw.id}${q || ''}`, undefined, h), act: (action) => p('POST', `/api/l/${sw.id}/act`, { action }, h), del: () => p('DELETE', `/api/l/${sw.id}`, undefined, h) };
  };
  sw.open = holder(sw.key);
  sw.look = holder(sw.lookKey);
  return sw;
}
const DOC_KEYS = ['createdAt', 'id', 'look', 'per', 'round', 'secs', 'share', 'slips', 'teams', 'title', 'turn', 'updatedAt', 'v'];
const VIEW_KEYS = ['got', 'id', 'per', 'round', 'secs', 'slips', 't', 'teams', 'title', 'turn'];
const HAT_KEYS = ['by', 'count', 'hat', 'id', 'left', 'per', 'round', 'scores', 'secs', 't', 'teams', 'title', 'turn'];

test('signed out: the page, its headers and the health check answer; nothing needs an account; an unknown API path is a JSON 404', async () => {
  const c = client();
  const page = await c('GET', '/');
  assert.strictEqual(page.status, 200);
  assert.ok(page.text.includes('<title>Hatful - names in a hat</title>'));
  assert.strictEqual(page.headers.get('content-security-policy'), "script-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'self' https://strongtechnicalconsulting.com https://www.strongtechnicalconsulting.com");
  assert.strictEqual(page.headers.get('x-content-type-options'), 'nosniff');
  assert.strictEqual(page.headers.get('referrer-policy'), 'no-referrer');
  assert.strictEqual(page.headers.get('x-powered-by'), null);
  for (const f of ['app.js', 'app.css', 'hatful-core.js', 'demo.js', 'verify-banner.js', 'icon.svg', 'manifest.webmanifest']) assert.strictEqual((await c('GET', `/${f}`)).status, 200, f);
  assert.deepStrictEqual((await c('GET', '/api/health')).data, { ok: true, store: 'memory' });
  assert.strictEqual((await c('GET', '/api/auth/me')).data.signedIn, false);
  const nf = await c('GET', '/api/nope');
  assert.deepStrictEqual([nf.status, nf.data.error], [404, 'Not found.']);
  assert.strictEqual((await c('GET', '/anything')).status, 200);
});

test('writes come from this page: another site’s request is a 403, a form post a 415 - before anything is read or stored', async () => {
  const c = client();
  const before = store._dump();
  const cross = await c('POST', '/api/lists', LIST(), { 'Sec-Fetch-Site': 'cross-site' });
  assert.deepStrictEqual([cross.status, cross.data.error], [403, 'That came from another site.']);
  assert.strictEqual((await c('POST', '/api/lists', LIST(), { 'Sec-Fetch-Site': 'same-site' })).status, 403);
  assert.strictEqual((await c('POST', '/api/lists', LIST(), { Origin: 'https://evil.example' })).status, 403);
  assert.strictEqual((await c('POST', '/api/lists', 'title=x', { 'Content-Type': 'application/x-www-form-urlencoded' })).status, 415);
  assert.strictEqual((await c('POST', '/api/lists', '{}', { 'Content-Type': 'text/plain' })).status, 415);
  assert.strictEqual(store._dump(), before, 'nothing was stored');
  assert.strictEqual((await c('POST', '/api/lists', LIST(), { 'Sec-Fetch-Site': 'same-origin', Origin: base.replace(/\/hatful$/, '') })).status, 200);
  const sw = await share();
  assert.strictEqual((await client()('DELETE', `/api/l/${sw.id}`, undefined, { [H]: sw.key, 'Sec-Fetch-Site': 'cross-site' })).status, 403);
  assert.strictEqual((await client()('POST', `/api/l/${sw.id}/act`, { action: { t: 'slip', id: HID(9), slip: SLIP(3, 'Zed') } }, { [H]: sw.lookKey, 'Sec-Fetch-Site': 'cross-site' })).status, 403, 'a guest’s slip from another site too');
  assert.strictEqual((await sw.open().get()).status, 200);
});

test('putting a hat on a link: no account; the phone sends what it holds and is answered once with the id and two different keys; what is stored is the cleaned hat and nothing else that was posted - a posted round, turn or score is not read; a full hat fits in one request', async () => {
  const c = client();
  const r = await c('POST', '/api/lists', { ...LIST(), share: 'A'.repeat(22), look: 'B'.repeat(22), v: 50, id: 'mine', createdAt: 'x', round: 3, turn: 40, got: { r1: { [HID(1)]: 0 } }, slips: { [HID(1)]: { ...SLIP(1), hint: 'x', team: 1 } } });
  assert.strictEqual(r.status, 200, r.text);
  assert.ok(C.isListId(r.data.id) && C.isKey(r.data.key) && C.isKey(r.data.look));
  assert.ok(r.data.key !== r.data.look && r.data.key !== 'A'.repeat(22) && r.data.look !== 'B'.repeat(22));
  assert.strictEqual(r.headers.get('cache-control'), 'no-store');
  assert.strictEqual(r.headers.get('x-robots-tag'), 'noindex, nofollow');
  assert.deepStrictEqual(Object.keys(r.data.g).sort(), VIEW_KEYS);
  const doc = await store.get('lists', r.data.id);
  assert.deepStrictEqual(Object.keys(doc).sort(), DOC_KEYS);
  assert.deepStrictEqual([Object.keys(doc.slips[HID(1)]).sort(), doc.round, doc.turn, doc.per, doc.secs, doc.teams], [['at', 'by', 'text'], 0, 0, 3, 30, ['Sofa', 'Armchairs']]);
  assert.strictEqual(r.set.length, 0, 'no cookie is set: the links are the only keys');
  const e = await client()('POST', '/api/lists', {});
  assert.deepStrictEqual([e.status, e.data.g.title, e.data.g.per, Object.keys(e.data.g.slips).length], [200, 'The hat', 4, 0]);
  const demo = await client()('POST', '/api/lists', C.view(D.make()));
  assert.deepStrictEqual([demo.status, Object.keys(demo.data.g.slips).length, demo.data.g.round], [200, 18, 0], 'the example’s game is not carried over: it starts again');
  const slips = {}; for (let i = 0; i < 120; i++) slips[HID(i)] = { text: `Slip number ${i}`, by: 'A twenty-four char name' };
  const max = await client()('POST', '/api/lists', { title: 'x'.repeat(60), per: 8, secs: 90, teams: ['a'.repeat(24), 'b'.repeat(24), 'c'.repeat(24), 'd'.repeat(24)], slips });
  assert.deepStrictEqual([max.status, Object.keys(max.data.g.slips).length], [200, 120]);
  const bad = await client()('POST', '/api/lists', LIST({ title: `mail me ${['x', 'example.com'].join(AT)}` }));
  assert.deepStrictEqual([bad.status, /email/.test(bad.data.error)], [400, true]);
  assert.strictEqual((await client()('POST', '/api/lists', LIST({ slips: { [HID(1)]: { text: 'Rudolph' } } }))).status, 400);
  assert.strictEqual((await client()('POST', '/api/lists', LIST({ teams: ['Only'] }))).status, 400);
});

test('a guest’s link puts a slip in and nothing else: it is sent how full the hat is and who has added how many, never what is on a slip or its id - not even its own back; asked to start, score, change or delete anything it is the same 404 as a wrong link, and nothing moves; once the game is on, the hat is closed to it', async () => {
  const sw = await share();
  const host = sw.open(), guest = sw.look();
  const seen = await guest.get();
  assert.deepStrictEqual([seen.status, Object.keys(seen.data).sort(), seen.data.can, Object.keys(seen.data.g).sort(), seen.data.g.count, seen.data.g.by], [200, ['can', 'g'], 'view', HAT_KEYS, 2, [{ name: 'Ana', n: 2 }]]);
  const clean = (text) => !WORDS.some((w) => text.includes(w)) && !/"slips"|"text"|"got"|h0000/.test(text) && !text.includes(sw.key) && !text.includes(sw.lookKey);
  assert.ok(clean(seen.text), 'a slip, an id or a key reached a guest');
  assert.deepStrictEqual((await guest.get('?since=1')).data, { same: true, t: '1' });
  // The guest adds one: answered with the count.
  const add = await guest.act({ t: 'slip', id: HID(7), slip: { text: 'The Tooth Fairy', by: 'Tom', at: 5 } });
  assert.deepStrictEqual([add.status, Object.keys(add.data).sort(), Object.keys(add.data.g).sort(), add.data.g.count, add.data.g.by, add.data.g.t], [200, ['g'], HAT_KEYS, 3, [{ name: 'Ana', n: 2 }, { name: 'Tom', n: 1 }], '2']);
  assert.ok(clean(add.text) && !add.text.includes('Tooth Fairy'), 'not even their own slip comes back');
  const dup = await guest.act({ t: 'slip', id: HID(8), slip: { text: 'father christmas', by: 'Tom' } });
  assert.deepStrictEqual([dup.status, /already put that in/.test(dup.data.error)], [400, true]);
  // The host is told the guests' key, and sees the guest's slip.
  const mine = await host.get();
  assert.deepStrictEqual([Object.keys(mine.data).sort(), mine.data.can, mine.data.look, mine.data.g.slips[HID(7)].text, mine.data.g.slips[HID(7)].at > NOW], [['can', 'g', 'look'], 'edit', sw.lookKey, 'The Tooth Fairy', true]);
  assert.ok(!mine.text.includes(sw.key), 'the host key itself is never sent back');
  // Everything else, with the guests' key, is the same 404.
  for (const action of [{ t: 'start' }, { t: 'got', id: HID(1), round: 1 }, { t: 'next', turn: 0 }, { t: 'setup', title: 'Mine now' }, { t: 'setup', per: 8 }, { t: 'unslips', by: 'Ana' }, { t: 'again' }, { t: 'empty' }, { t: 'nope' }, { slip: SLIP(3) }, 'slip', null, undefined]) {
    const r = await guest.act(action);
    assert.deepStrictEqual([r.status, r.data], [404, { error: GONE, code: 'gone' }], JSON.stringify(action));
  }
  assert.deepStrictEqual((await guest.del()).data, { error: GONE, code: 'gone' });
  const after = (await host.get()).data.g;
  assert.deepStrictEqual([after.t, Object.keys(after.slips).length, after.round, after.title], ['2', 3, 0, 'Christmas afternoon'], 'nothing moved');
  // The game starts: the hat is closed to guests, who see the round and the score.
  for (let i = 3; i <= 5; i++) await host.act({ t: 'slip', id: HID(i), slip: SLIP(i, 'Bea') });
  assert.strictEqual((await host.act({ t: 'start' })).data.g.round, 1);
  assert.strictEqual((await host.act({ t: 'got', id: HID(1), round: 1 })).status, 200);
  const late = await guest.act({ t: 'slip', id: HID(9), slip: { text: 'Too late', by: 'Tom' } });
  assert.deepStrictEqual([late.status, /hat is closed/.test(late.data.error)], [400, true]);
  const during = await guest.get();
  assert.deepStrictEqual([during.data.g.round, during.data.g.left, during.data.g.scores.map((s) => [s.name, s.score])], [1, 5, [['Sofa', 1], ['Armchairs', 0]]]);
  assert.ok(clean(during.text));
  const other = await share();
  assert.strictEqual((await client()('GET', `/api/l/${other.id}`, undefined, { [H]: sw.lookKey })).status, 404);
  assert.strictEqual((await client()('POST', `/api/l/${other.id}/act`, { action: { t: 'slip', id: HID(9), slip: SLIP(3, 'Zed') } }, { [H]: sw.lookKey })).status, 404, 'another game’s guest key adds nothing here');
  assert.deepStrictEqual((await host.del()).data, { ok: true });
  assert.deepStrictEqual((await guest.get()).data, { error: GONE, code: 'gone' });
  assert.deepStrictEqual((await guest.act({ t: 'slip', id: HID(9), slip: SLIP(6, 'Zed') })).data, { error: GONE, code: 'gone' });
});

test('two host phones, one game: both tap "Got it" for the same slip and it scores once; both say time is up and the turn passes once; whose turn it is and which round are the server’s; a whole game played through', async () => {
  const sw = await share(SIX());
  const a = sw.open(), b = sw.open();
  assert.strictEqual((await b.act({ t: 'got', id: HID(1), round: 1 })).data.g.t, '1', 'nothing to guess before the game starts');
  const [s1, s2] = await Promise.all([a.act({ t: 'start' }), b.act({ t: 'start' })]);
  assert.deepStrictEqual([s1.status, s2.status, (await a.get()).data.g.t], [200, 200, '2']);
  const [x, y] = await Promise.all([a.act({ t: 'got', id: HID(1), round: 1, team: 1 }), b.act({ t: 'got', id: HID(1), round: 1, team: 1 })]);
  assert.deepStrictEqual([x.status, y.status], [200, 200]);
  let g = (await b.get('?since=2')).data.g;
  assert.deepStrictEqual([g.t, g.got.r1, C.plan(g).scores.map((s) => s.score)], ['3', { [HID(1)]: 0 }, [1, 0]], 'one write, and the point is Sofa’s whatever the page said');
  const [n1, n2] = await Promise.all([a.act({ t: 'next', turn: 0 }), b.act({ t: 'next', turn: 0 })]);
  assert.deepStrictEqual([n1.status, n2.status, (await a.get()).data.g.turn], [200, 200, 1]);
  assert.strictEqual((await a.act({ t: 'got', id: HID(77), round: 1 })).status, 404);
  assert.strictEqual((await a.act({ t: 'setup', secs: 90 })).status, 400, 'the clock cannot change under a game');
  // Armchairs take the other five: round two, Sofa up.
  for (let n = 2; n <= 6; n++) g = (await b.act({ t: 'got', id: HID(n), round: 1 })).data.g;
  assert.deepStrictEqual([g.round, g.turn, C.plan(g).up.name, C.plan(g).left.length], [2, 2, 'Sofa', 6]);
  assert.strictEqual((await a.act({ t: 'got', id: HID(2), round: 1 })).data.g.t, g.t, 'a late tap for round one writes nothing');
  for (let n = 1; n <= 6; n++) g = (await a.act({ t: 'got', id: HID(n), round: 2 })).data.g;
  for (let n = 1; n <= 6; n++) g = (await b.act({ t: 'got', id: HID(n), round: 3 })).data.g;
  const p = C.plan(g);
  assert.deepStrictEqual([g.round, p.done, p.scores.map((s) => [s.name, s.score]), p.winners], [4, true, [['Sofa', 7], ['Armchairs', 11]], ['Armchairs']]);
  assert.deepStrictEqual((await sw.look().get()).data.g.scores.map((s) => s.score), [7, 11]);
  const again = await a.act({ t: 'again' });
  assert.deepStrictEqual([again.data.g.round, again.data.g.turn, again.data.g.got, Object.keys(again.data.g.slips).length], [1, 0, { r1: {}, r2: {}, r3: {} }, 6]);
  const empty = await b.act({ t: 'empty' });
  assert.deepStrictEqual([empty.data.g.round, Object.keys(empty.data.g.slips).length, empty.data.g.teams], [0, 0, ['Sofa', 'Armchairs']]);
  assert.strictEqual((await sw.look().act({ t: 'slip', id: HID(30), slip: SLIP(1, 'Tom') })).status, 200, 'and the hat is open to guests again');
  assert.strictEqual((await a.act({ t: 'nope' })).status, 400);
  assert.strictEqual((await a.act(undefined)).status, 400);
});

test('many guests at once: twenty phones each put a slip in at the same moment and all twenty are in the hat; the same slip sent twenty times is in once; twenty slips sent at once under one name stop at that name’s limit; twenty people writing the same thing get one slip between them', async () => {
  const sw = await share();
  const adds = await Promise.all(Array.from({ length: 20 }, (_, i) => sw.look().act({ t: 'slip', id: HID(100 + i), slip: { text: `Thing ${i}`, by: `Guest ${i}` } })));
  assert.ok(adds.every((r) => r.status === 200), adds.map((r) => r.status).join());
  let g = (await sw.open().get()).data.g;
  assert.deepStrictEqual([Object.keys(g.slips).length, g.t], [22, '21']);
  const same = await Promise.all(Array.from({ length: 20 }, () => sw.look().act({ t: 'slip', id: HID(500), slip: { text: 'Dracula', by: 'Zed' } })));
  assert.ok(same.every((r) => r.status === 200));
  const flood = await Promise.all(Array.from({ length: 20 }, (_, i) => sw.look().act({ t: 'slip', id: HID(600 + i), slip: { text: `Flood ${i}`, by: 'Flo' } })));
  assert.deepStrictEqual([flood.filter((r) => r.status === 200).length, flood.filter((r) => r.status === 400).length], [3, 17], 'three each means three');
  const echo = await Promise.all(Array.from({ length: 20 }, (_, i) => sw.look().act({ t: 'slip', id: HID(700 + i), slip: { text: 'ROBIN hood', by: `Echo ${i}` } })));
  assert.strictEqual(echo.filter((r) => r.status === 200).length, 1);
  g = (await sw.open().get()).data.g;
  assert.deepStrictEqual([Object.keys(g.slips).length, g.t], [27, '26']);
  // Without the queue the same adds lose rows - the queue is what keeps them.
  const lid = G.newListId();
  await store.set('lists', lid, { slips: {}, v: 1 });
  await Promise.all([1, 2, 3].map((i) => store._unsafeUpdate('lists', lid, (cur) => ({ ...cur, slips: { ...cur.slips, [HID(i)]: 1 } }))));
  assert.ok(Object.keys((await store.get('lists', lid)).slips).length < 3);
});

test('the same 404, word for word, for an id that never was, a malformed one, a wrong key, no key, another game’s key of either kind and a game that was deleted - on every route', async () => {
  const sw = await share();
  const other = await share();
  const c = client();
  const tries = [
    ['GET', `/api/l/${G.newListId()}`, { [H]: sw.key }],
    ['GET', '/api/l/short', { [H]: sw.key }],
    ['GET', `/api/l/${sw.id}`, { [H]: other.key }],
    ['GET', `/api/l/${sw.id}`, { [H]: other.lookKey }],
    ['GET', `/api/l/${sw.id}`, {}],
    ['GET', `/api/l/${sw.id}`, { [H]: 'x' }],
    ['GET', `/api/l/${sw.id}?key=${sw.key}`, {}], // the key in the address opens nothing
    ['POST', `/api/l/${sw.id}/act`, { [H]: other.key }],
    ['POST', `/api/l/${sw.id}/act`, { [H]: other.lookKey }],
    ['POST', `/api/l/${sw.id}/act`, {}],
    ['DELETE', `/api/l/${sw.id}`, { [H]: other.key }],
    ['DELETE', `/api/l/${sw.id}`, { [H]: sw.lookKey }],
    ['DELETE', `/api/l/${G.newListId()}`, { [H]: sw.key }],
  ];
  for (const [m, p, h] of tries) {
    const r = await c(m, p, m === 'POST' ? { action: { t: 'slip', id: HID(9), slip: SLIP(3, 'Zed') } } : undefined, h);
    assert.deepStrictEqual([r.status, r.data], [404, { error: GONE, code: 'gone' }], `${m} ${p}`);
  }
  assert.strictEqual(Object.keys((await sw.open().get()).data.g.slips).length, 2, 'nothing was changed by any of it');
  const a = sw.open(), b = sw.open();
  assert.deepStrictEqual((await a.del()).data, { ok: true });
  assert.deepStrictEqual((await b.get()).data, { error: GONE, code: 'gone' });
  assert.deepStrictEqual((await b.act({ t: 'empty' })).data, { error: GONE, code: 'gone' });
  assert.strictEqual(await store.get('lists', sw.id), null);
  assert.strictEqual((await other.open().get()).status, 200);
});

test('a game on a link is deleted by the read that finds it 14 days after its last change - a guest’s read included - and a change starts the 14 days again', async () => {
  const sw = await share();
  const p = sw.open(), guest = sw.look();
  const real = clock.now;
  try {
    clock.now = () => NOW + 13 * DAY;
    assert.strictEqual((await guest.get()).status, 200);
    assert.strictEqual((await p.act({ t: 'setup', title: 'Still here' })).status, 200);
    clock.now = () => NOW + 26 * DAY;
    assert.strictEqual((await guest.get()).status, 200, 'kept: it changed on day 13; reading does not reset it');
    clock.now = () => NOW + 28 * DAY;
    assert.deepStrictEqual((await guest.get()).data, { error: GONE, code: 'gone' });
    assert.strictEqual(await store.get('lists', sw.id), null, 'and it is really gone');
  } finally { clock.now = real; }
});

test('the limiters: ten games on a link an hour from one address; thirty distinct wrong ids or keys and an address waits, even with the right one - while a guest’s page left open on a game that was switched off is not guessing', async () => {
  const c = client('203.0.113.9');
  for (let i = 0; i < LIMITS.listsPerIp; i++) assert.strictEqual((await c('POST', '/api/lists', {})).status, 200);
  const over = await c('POST', '/api/lists', {});
  assert.deepStrictEqual([over.status, /10 games put on a link/.test(over.data.error)], [429, true]);
  assert.strictEqual((await client('203.0.113.10')('POST', '/api/lists', {})).status, 200, 'another address is not held up');
  const sw = await share();
  const dead = G.newListId();
  const patient = client('203.0.113.20');
  for (let i = 0; i < 40; i++) assert.strictEqual((await patient('GET', `/api/l/${dead}`, undefined, { [H]: sw.lookKey })).status, 404);
  assert.strictEqual((await patient('GET', `/api/l/${sw.id}`, undefined, { [H]: sw.lookKey })).status, 200);
  const guesser = client('203.0.113.30');
  for (let i = 0; i < LIMITS.missesPerIp; i++) assert.strictEqual((await guesser('GET', `/api/l/${G.newListId()}`, undefined, { [H]: sw.key })).status, 404);
  const held = await guesser('GET', `/api/l/${sw.id}`, undefined, { [H]: sw.key });
  assert.deepStrictEqual([held.status, /Too many wrong links/.test(held.data.error)], [429, true]);
  const keys = client('203.0.113.40');
  for (let i = 0; i < LIMITS.missesPerIp; i++) assert.strictEqual((await keys('GET', `/api/l/${sw.id}`, undefined, { [H]: G.newKey() })).status, 404);
  assert.strictEqual((await keys('GET', `/api/l/${sw.id}`, undefined, { [H]: sw.key })).status, 429);
  assert.deepStrictEqual([LIMITS.writesPerIp, LIMITS.writesPerList], [600, 400]);
});

test('hostile input: a huge body is a 413, broken JSON a 400, markup and addresses never get in - from a guest or the host; ids that look like object keys do nothing, and nothing the server did not mean to say is said', async () => {
  const sw = await share();
  const p = sw.open(), guest = sw.look();
  const big = await p.c('POST', `/api/l/${sw.id}/act`, JSON.stringify({ action: { t: 'setup', title: 'x'.repeat(70000) } }), { [H]: sw.key });
  assert.deepStrictEqual([big.status, big.data.error], [413, 'That is too much to send at once.']);
  const broken = await p.c('POST', `/api/l/${sw.id}/act`, '{"action": ', { [H]: sw.key });
  assert.deepStrictEqual([broken.status, broken.data.error], [400, 'That request could not be read.']);
  for (const text of ['<script>alert(1)</script>', `me${AT}example.com`, 'http://x.example/y', PHONE, `${RLO}<b>`]) {
    for (const who of [p, guest]) {
      for (const slip of [{ text, by: 'Zed' }, { text: 'A kite', by: text }]) {
        const r = await who.act({ t: 'slip', id: HID(9), slip });
        assert.strictEqual(r.status, 400, `slip: ${text}`);
        assert.ok(!r.text.includes('<script>'));
      }
    }
    for (const action of [{ t: 'setup', title: text }, { t: 'setup', teams: ['Sofa', text] }, { t: 'unslips', by: text }]) assert.strictEqual((await p.act(action)).status, 400, `${action.t}: ${text}`);
  }
  for (const id of ['__proto__', 'constructor', 'slips', 'got', `${HID(1)}.text`, '', null, 5, { a: 1 }]) {
    assert.strictEqual((await p.act({ t: 'slip', id, slip: SLIP(3, 'Zed') })).status, 400);
    assert.strictEqual((await guest.act({ t: 'slip', id, slip: SLIP(3, 'Zed') })).status, 400);
    assert.strictEqual((await p.act({ t: 'got', id, round: 1 })).status, 200, 'nothing to guess before the game starts');
    assert.strictEqual((await p.act({ t: 'setup', per: id === 5 ? 99 : id })).status, 400);
    assert.strictEqual((await p.act({ t: 'setup', secs: id })).status, 400);
    assert.strictEqual((await p.act({ t: 'setup', teams: id })).status, 400);
  }
  const g = (await p.get()).data.g;
  assert.deepStrictEqual([Object.keys(g.slips).sort(), g.slips[HID(1)].text, g.title, g.per, g.teams, g.round, g.t], [[HID(1), HID(2)], 'Father Christmas', 'Christmas afternoon', 3, ['Sofa', 'Armchairs'], 0, '1']);
  assert.strictEqual(({}).polluted, undefined);
  const real = store.transactKeys;
  store.transactKeys = async () => { throw new Error('secret detail at /srv/app'); };
  const quiet = console.error; console.error = () => {};
  try {
    for (const who of [p, guest]) {
      const r = await who.act({ t: 'slip', id: HID(9), slip: SLIP(3, 'Zed') });
      assert.deepStrictEqual([r.status, r.data], [500, { error: 'Could not save that.' }]);
    }
  } finally { store.transactKeys = real; console.error = quiet; }
});

test('the shared account is mounted like every lab app’s - and nothing in Hatful asks for it or spends from it', async () => {
  const c = client();
  const r = await c('POST', '/api/auth/register', { email: ['wren', 'example.com'].join(AT), password: 'a long enough password' });
  assert.strictEqual(r.status, 200, r.text);
  assert.strictEqual((await c('GET', '/api/auth/me')).data.signedIn, true);
  const sw = await share(undefined, c);
  assert.strictEqual((await c('GET', `/api/l/${sw.id}`)).status, 404, 'being signed in opens nothing');
  assert.strictEqual((await sw.open().get()).status, 200);
  assert.ok(identityStore);
});

test('what the store holds: games on a link and nothing else - a name, the settings, the slips with a first name each, the score and the two keys; no address of any kind, no account id, no cookie, and nothing about who looked', async () => {
  const c = client();
  await c('POST', '/api/auth/register', { email: ['ivo', 'example.com'].join(AT), password: 'a long enough password' });
  const sw = await share(undefined, c);
  await sw.look(c).act({ t: 'slip', id: HID(3), slip: { ...SLIP(3, 'Tom'), device: 'x', added_by: 'Ivo' } });
  for (let i = 0; i < 5; i++) await sw.look().get();
  const all = JSON.parse(store._dump());
  assert.deepStrictEqual(all.map((x) => x[0]), ['lists']);
  const dump = store._dump();
  assert.ok(!dump.includes('example.com') && !dump.includes(c.ip), 'no address of either kind');
  assert.ok(!/"(device|added_by|views|seen|ip|ua)":|"Ivo"/.test(dump));
  const doc = await store.get('lists', sw.id);
  assert.deepStrictEqual(Object.keys(doc).sort(), DOC_KEYS);
  assert.deepStrictEqual([doc.share, doc.look, doc.v, Object.keys(doc.slips[HID(3)]).sort()], [sw.key, sw.lookKey, 2, ['at', 'by', 'text']], 'five guests looked and nothing was written');
});

/* ---------------- run ---------------- */

(async () => {
  const hostApp = express();
  hostApp.set('trust proxy', 1);
  hostApp.disable('x-powered-by');
  hostApp.use('/hatful', app);
  const server = http.createServer(hostApp).listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/hatful`;
  let failed = 0;
  for (const t of tests) {
    try { await t.fn(); console.log(`  ok  ${t.name}`); } catch (err) { failed++; console.log(`  FAIL ${t.name}\n       ${err.stack.split('\n').slice(0, 8).join('\n       ')}`); }
  }
  server.close();
  console.log(`\n${tests.length - failed}/${tests.length} passed`);
  process.exit(failed ? 1 : 0);
})();
