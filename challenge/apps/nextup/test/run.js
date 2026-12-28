// The rules first (text, ids and the links, a ticket, the door, the board,
// the pace and the wait, a customer's place, the example), then the look,
// the page's promises and the copy, then end to end against the memory
// store:
//   NEXTUP_MEMORY=1 node test/run.js   (or `npm test`)
//
// The HTTP half drives the real Express app mounted under /nextup, the way
// the lab mounts it, so the parser, the headers and the limiters run as
// deployed. The server's clock is stood on one day (`clock.now`). Every
// name here is made up; phone numbers are built from pieces so no file
// carries one.

const assert = require('assert');
const fs = require('fs');
const http = require('http');
const path = require('path');
const express = require('express');

if (process.env.NEXTUP_MEMORY !== '1') {
  console.error('run with NEXTUP_MEMORY=1');
  process.exit(1);
}

const { app, store, identityStore, clock, LIMITS } = require('../server');
const C = require('../public/nextup-core');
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

/* A queue built by hand for the rules. */
const NOW = Date.parse('2026-12-21T15:00:00Z');
const MINUTE = 60000;
const KID = (n) => `k${String(n).padStart(8, '0')}`;
const blank = () => ({ title: 'Our counter', mins: 0, seq: 0, v: 0, tix: {} });
/** Apply one action at a given minute after NOW. */
const at = (doc, action, minute) => { const c = C.act(doc, action, { now: NOW + (minute || 0) * MINUTE }); return C.changed(c) ? C.patch(doc, c) : doc; };
/** Six tickets, a minute apart (Ana is 1; ticket 2 is a party of three).
 *  1, 2 and 3 called and served, taking 6, 8 and 10 minutes; 4 called. */
function queue() {
  let d = blank();
  for (let i = 1; i <= 6; i++) d = at(d, { t: 'add', id: KID(i), name: i === 1 ? 'Ana' : '', size: i === 2 ? 3 : 1 }, i);
  d = at(d, { t: 'call', id: KID(1) }, 10); d = at(d, { t: 'done', id: KID(1) }, 16);
  d = at(d, { t: 'call', id: KID(2) }, 16); d = at(d, { t: 'done', id: KID(2) }, 24);
  d = at(d, { t: 'call', id: KID(3) }, 24); d = at(d, { t: 'done', id: KID(3) }, 34);
  d = at(d, { t: 'call', id: KID(4) }, 34);
  return d;
}
const LATER = NOW + 40 * MINUTE;

test('text: the counter’s name and an optional first name on a ticket - cleaned to one line and a length; an email address, a link, a phone number and markup are refused with a reason, never quietly changed', () => {
  assert.strictEqual(C.cleanTitle('  Marlow   Street \n Barbers '), 'Marlow Street Barbers');
  assert.strictEqual(C.cleanName(`Ana${RLO}${ZW}`), 'Ana');
  assert.deepStrictEqual([C.cleanName(undefined), C.cleanName(null), C.cleanName(''), C.cleanTitle(undefined)], ['', '', '', '']);
  for (const f of [C.cleanTitle, C.cleanName]) {
    throwsWith(() => f(`a${AT}b.example`), 400, /email/);
    throwsWith(() => f(`a${FW_AT}b`), 400);
    throwsWith(() => f('www.x.example'), 400, /link/i);
    throwsWith(() => f(PHONE), 400, /phone/);
    throwsWith(() => f('<b>x</b>'), 400, /No < or >/);
  }
  throwsWith(() => C.cleanTitle('x'.repeat(61)), 400);
  throwsWith(() => C.cleanName('x'.repeat(25)), 400);
});

test('ids and the links: a ticket’s id is safe as a key inside a document; a link is an id and a key and nothing else; a queue’s two keys open different things', () => {
  assert.ok(C.isTicketId('k0123abcd'));
  for (const bad of ['k0123abc', 'k0123abcde', 'K0123ABCD', 'n14', 'k0123abc.', '__proto__', '', null, 5]) assert.ok(!C.isTicketId(bad), String(bad));
  const id = G.newListId(), key = G.newKey(), look = G.newKey();
  assert.ok(C.isListId(id) && C.isKey(key) && !C.isKey(id) && !C.isListId(key));
  assert.deepStrictEqual(C.parseLink(`${id}.${key}`), { id, key });
  for (const bad of [`${id}.${key}x`, `${id}${key}`, `${id}.`, `.${key}`, '', null]) assert.strictEqual(C.parseLink(bad), null);
  const doc = { share: key, look };
  assert.deepStrictEqual([G.canOpen(doc, key), G.canOpen(doc, look), G.canOpen(doc, G.newKey()), G.canOpen(doc, ''), G.canOpen(null, key), G.canOpen({ share: key }, look)], ['edit', 'view', '', '', '', '']);
});

test('giving out numbers: each new ticket takes the next number, in order; the same tap sent twice adds once and gives one number; a first name and a party size are optional; three hundred to a day', () => {
  let d = at(blank(), { t: 'add', id: KID(1) }, 1);
  assert.deepStrictEqual(d.tix[KID(1)], { n: 1, name: '', size: 1, s: 'w', at: NOW + MINUTE, calledAt: 0, endAt: 0 });
  assert.strictEqual(d.seq, 1);
  assert.ok(!C.changed(C.act(d, { t: 'add', id: KID(1), name: 'Someone else', size: 4 }, { now: NOW })), 'the same id twice');
  d = at(d, { t: 'add', id: KID(2), name: ' Ana ', size: 3 }, 2);
  assert.deepStrictEqual([d.tix[KID(2)].n, d.tix[KID(2)].name, d.tix[KID(2)].size, d.seq], [2, 'Ana', 3, 2]);
  for (const size of [0, 13, 1.5, '2', [2], NaN, {}]) throwsWith(() => C.act(d, { t: 'add', id: KID(9), size }, { now: NOW }), 400, /How many/);
  throwsWith(() => C.act(d, { t: 'add', id: KID(9), name: '<i>' }, { now: NOW }), 400);
  for (const id of ['x', '__proto__', 'tix', 'seq', null, 5, `${KID(1)}.n`]) throwsWith(() => C.act(d, { t: 'add', id }, { now: NOW }), 400);
  // A number is never reused in a day, even after tickets finish - and a
  // counter that fell behind the tickets catches up.
  d = at(at(d, { t: 'call', id: KID(1) }, 3), { t: 'done', id: KID(1) }, 4);
  assert.strictEqual(at(d, { t: 'add', id: KID(3) }, 5).tix[KID(3)].n, 3);
  assert.strictEqual(C.seqOf({ seq: 1, tix: { [KID(7)]: { n: 7, s: 'w' } } }), 7);
  const full = { ...blank(), seq: 300, tix: Object.fromEntries(Array.from({ length: 300 }, (_, i) => [KID(i), { n: i + 1, s: 'd', size: 1 }])) };
  throwsWith(() => C.act(full, { t: 'add', id: KID(5000) }, { now: NOW }), 400, /300 tickets/);
});

test('one ticket’s journey: waiting, called, done - or left; calling someone already called writes nothing, so two people tapping "Call next" call one customer; a mistake can be put back in its old place; a finished ticket cannot be called', () => {
  let d = queue();
  assert.deepStrictEqual(C.ticketsOf(d).map((t) => t.s).join(''), 'dddcww');
  assert.ok(!C.changed(C.act(d, { t: 'call', id: KID(4) }, { now: NOW })), 'already called');
  assert.deepStrictEqual(C.act(d, { t: 'call', id: KID(5) }, { now: 7 }).set, { [`tix.${KID(5)}.s`]: 'c', [`tix.${KID(5)}.calledAt`]: 7 });
  throwsWith(() => C.act(d, { t: 'call', id: KID(1) }, { now: NOW }), 400, /finished/);
  throwsWith(() => C.act(d, { t: 'done', id: KID(5) }, { now: NOW }), 400, /Call them first/);
  assert.ok(!C.changed(C.act(d, { t: 'done', id: KID(1) }, { now: NOW })));
  // Left: from waiting or from called, never from done.
  d = at(d, { t: 'gone', id: KID(4) }, 36);
  assert.deepStrictEqual([d.tix[KID(4)].s, d.tix[KID(4)].endAt], ['x', NOW + 36 * MINUTE]);
  assert.ok(!C.changed(C.act(d, { t: 'gone', id: KID(4) }, { now: NOW })));
  assert.strictEqual(at(d, { t: 'gone', id: KID(6) }, 37).tix[KID(6)].s, 'x');
  throwsWith(() => C.act(d, { t: 'gone', id: KID(1) }, { now: NOW }), 400, /finished/);
  throwsWith(() => C.act(d, { t: 'call', id: KID(4) }, { now: NOW }), 400, /finished/);
  // Put back: waiting again, ahead of everyone with a higher number.
  d = at(d, { t: 'back', id: KID(4) }, 38);
  assert.deepStrictEqual([d.tix[KID(4)].s, d.tix[KID(4)].calledAt, d.tix[KID(4)].endAt, C.plan(d, LATER).next.n], ['w', 0, 0, 4]);
  assert.ok(!C.changed(C.act(d, { t: 'back', id: KID(4) }, { now: NOW })));
  assert.strictEqual(at(d, { t: 'back', id: KID(1) }, 39).tix[KID(1)].s, 'w', 'even a served ticket, if it was a mistake');
  for (const t of ['call', 'done', 'gone', 'back']) for (const id of [KID(99), '__proto__', null, 5, `${KID(1)}.s`]) throwsWith(() => C.act(d, { t, id }, { now: NOW }), 404);
  throwsWith(() => C.act(d, { t: 'nope' }, { now: NOW }), 400);
  throwsWith(() => C.act(d, null, { now: NOW }), 400);
});

test('a new day and the counter’s details: a new day removes every ticket and the next is number 1; the name and the minutes a customer change only when they differ; minutes are a whole number from 0 to 120', () => {
  const d = queue();
  const c = C.act(d, { t: 'newday' }, { now: NOW });
  assert.deepStrictEqual([c.set, c.del.length], [{ seq: 0 }, 6]);
  const fresh = C.patch(d, c);
  assert.deepStrictEqual([C.ticketsOf(fresh).length, at(fresh, { t: 'add', id: KID(50) }, 1).tix[KID(50)].n, fresh.title], [0, 1, 'Our counter']);
  assert.ok(!C.changed(C.act(blank(), { t: 'newday' }, { now: NOW })));
  assert.deepStrictEqual(C.act(d, { t: 'details', title: ' Deli  counter ', mins: 4 }, { now: NOW }).set, { title: 'Deli counter', mins: 4 });
  assert.deepStrictEqual(C.act(d, { t: 'details', title: 'Our counter', mins: 0 }, { now: NOW }).set, {});
  assert.deepStrictEqual(C.act(d, { t: 'details', title: '' }, { now: NOW }).set, {});
  for (const mins of [-1, 121, 2.5, '5', null, [5]]) throwsWith(() => C.act(d, { t: 'details', mins }, { now: NOW }), 400, /Minutes a customer/);
  throwsWith(() => C.act(d, { t: 'details', title: '<b>' }, { now: NOW }), 400);
});

test('the pace: what the shop typed, else the middle of the last ten served (called to done) once three have been - never an average a single long job can drag, and nothing at all before there is enough to say', () => {
  assert.deepStrictEqual(C.pace(queue()), { mins: 8, from: 'measured' }, '6, 8 and 10 minutes: the middle is 8');
  assert.strictEqual(C.pace(blank()), null);
  // Two served is not enough.
  let d = blank();
  for (let i = 1; i <= 3; i++) d = at(d, { t: 'add', id: KID(i) }, i);
  d = at(at(d, { t: 'call', id: KID(1) }, 5), { t: 'done', id: KID(1) }, 9);
  d = at(at(d, { t: 'call', id: KID(2) }, 9), { t: 'done', id: KID(2) }, 14);
  assert.strictEqual(C.pace(d), null);
  // One job of two hours does not move the middle; an even count takes the two in the middle.
  let q = queue();
  q = at(at(q, { t: 'done', id: KID(4) }, 154), { t: 'call', id: KID(5) }, 154);
  assert.deepStrictEqual(C.pace(q), { mins: 9, from: 'measured' }, '6, 8, 10, 120: between 8 and 10');
  // Typed minutes win, and 0 hands it back to the measuring.
  assert.deepStrictEqual(C.pace({ ...queue(), mins: 15 }), { mins: 15, from: 'typed' });
  assert.deepStrictEqual(C.pace({ ...queue(), mins: 0 }).from, 'measured');
  // Someone who left is not a served customer and does not count.
  const left = at(queue(), { t: 'gone', id: KID(4) }, 60);
  assert.strictEqual(C.pace(left).mins, 8);
  // Under a minute rounds up to one, not to nothing.
  let fast = blank();
  for (let i = 1; i <= 3; i++) { fast = at(fast, { t: 'add', id: KID(i) }, 0); fast = C.patch(fast, C.act(fast, { t: 'call', id: KID(i) }, { now: NOW + i * 1000 })); fast = C.patch(fast, C.act(fast, { t: 'done', id: KID(i) }, { now: NOW + i * 1000 + 5000 })); }
  assert.strictEqual(C.pace(fast).mins, 1);
});

test('where the queue stands, worked out on every read and never stored: who is being served, the line in number order with how many are ahead and about how long, how many people that is, and what has finished', () => {
  const p = C.plan(queue(), LATER);
  assert.deepStrictEqual([p.serving.map((t) => t.n), p.waiting.map((t) => [t.n, t.ahead, t.eta, t.waited]), p.next.n], [[4], [[5, 0, 8, 35], [6, 1, 16, 34]], 5]);
  assert.deepStrictEqual([p.count, p.done, p.gone, p.people, p.seq, p.full, p.finished.map((t) => t.n)], [6, 3, 0, 2, 6, false, [3, 2, 1]]);
  // Two being served at once halves the wait.
  const two = at(queue(), { t: 'call', id: KID(5) }, 35);
  assert.deepStrictEqual(C.plan(two, LATER).waiting.map((t) => [t.n, t.eta]), [[6, 4]]);
  // Nobody being served: still one desk, not none.
  const none = at(queue(), { t: 'done', id: KID(4) }, 36);
  assert.deepStrictEqual([C.pace(none).mins, C.plan(none, LATER).waiting.map((t) => t.eta)], [7, [7, 14]], 'the fourth took 2 minutes: the middle of 2, 6, 8, 10 is 7');
  // Not enough served yet: how many ahead, and no minutes.
  const early = at(at(blank(), { t: 'add', id: KID(1) }, 1), { t: 'add', id: KID(2), size: 4 }, 2);
  assert.deepStrictEqual([C.plan(early, LATER).waiting.map((t) => t.eta), C.plan(early, LATER).people, C.plan(early, LATER).pace], [[null, null], 5, null]);
  const empty = C.plan(blank(), NOW);
  assert.deepStrictEqual([empty.waiting, empty.serving, empty.next, empty.count], [[], [], null, 0]);
  for (const k of ['waiting', 'serving', 'pace', 'people', 'next']) assert.ok(!(k in queue()), `${k} is stored`);
});

test('the board: the same queue with every name and party size taken out, keyed by number and not by id - and it reads the same as the queue', () => {
  const d = { ...queue(), id: G.newListId(), share: G.newKey(), look: G.newKey(), v: 12 };
  const b = C.board(d);
  assert.deepStrictEqual(Object.keys(b).sort(), ['board', 'id', 'mins', 'seq', 't', 'title', 'tix']);
  assert.deepStrictEqual([b.board, b.t, Object.keys(b.tix)], [true, '12', ['n1', 'n2', 'n3', 'n4', 'n5', 'n6']]);
  assert.deepStrictEqual(Object.keys(b.tix.n1).sort(), ['at', 'calledAt', 'endAt', 'n', 's']);
  const text = JSON.stringify(b);
  assert.ok(!text.includes('Ana') && !/"name"|"size"|share|look|k0000/.test(text), 'no name, no party size, no key, no ticket id');
  // The same answers from the board as from the queue.
  const a = C.plan(d, LATER), c = C.plan(b, LATER);
  assert.deepStrictEqual([c.serving.map((t) => t.n), c.waiting.map((t) => [t.n, t.ahead, t.eta]), c.pace, c.seq], [a.serving.map((t) => t.n), a.waiting.map((t) => [t.n, t.ahead, t.eta]), a.pace, a.seq]);
  assert.ok(c.waiting.every((t) => t.name === '' && t.id === ''));
  // The staff's view keeps the names and still no key.
  const v = C.view(d);
  assert.deepStrictEqual([Object.keys(v).sort(), v.tix[KID(1)].name], [['id', 'mins', 'seq', 't', 'title', 'tix'], 'Ana']);
  assert.ok(!/share|look/.test(JSON.stringify(v)));
  // A damaged board still reads.
  assert.deepStrictEqual(C.rowsOf({ board: true, tix: { n1: null, n2: { n: 2, s: 'zz' }, n3: { n: 3, s: 'w' }, x: 'y' } }).map((t) => t.n), [3]);
});

test('one customer’s place, from the number they type: how many are ahead and about how long; "it’s you" once called; served; missed; and a number that is not in today’s queue', () => {
  const b = C.board(queue());
  assert.deepStrictEqual(C.place(b, 6, LATER), { state: 'waiting', ahead: 1, eta: 16 });
  assert.deepStrictEqual(C.place(b, 5, LATER), { state: 'waiting', ahead: 0, eta: 8 });
  assert.deepStrictEqual([C.place(b, 4, LATER), C.place(b, 2, LATER), C.place(b, 7, LATER), C.place(b, 9999, LATER)], [{ state: 'called' }, { state: 'done' }, { state: 'none' }, { state: 'none' }]);
  assert.deepStrictEqual(C.place(C.board(at(queue(), { t: 'gone', id: KID(4) }, 36)), 4, LATER), { state: 'gone' });
  // After a new day, yesterday's number is simply not there.
  assert.deepStrictEqual(C.place(C.board(C.patch(queue(), C.act(queue(), { t: 'newday' }, { now: NOW }))), 5, LATER), { state: 'none' });
});

test('what is kept and for how long: a queue on a link is deleted 60 days after its last change; a document someone damaged is still readable', () => {
  assert.ok(!C.expired({ updatedAt: new Date(NOW - 60 * DAY).toISOString() }, NOW));
  assert.ok(C.expired({ updatedAt: new Date(NOW - 60 * DAY - 1).toISOString() }, NOW));
  assert.ok(C.expired({}, NOW) && C.expired({ updatedAt: 'never' }, NOW));
  const broken = C.view({ title: 5, mins: 'x', seq: -4, tix: { nope: { n: 1, s: 'w' }, [KID(1)]: null, [KID(2)]: { n: 0, s: 'w' }, [KID(3)]: { n: 3, s: 'q' }, [KID(4)]: { n: 4, s: 'w', size: 99, name: 7, at: 'x' } }, v: 'x' });
  assert.deepStrictEqual([broken.title, broken.mins, broken.seq, Object.keys(broken.tix), broken.tix[KID(4)].size, broken.tix[KID(4)].name, broken.tix[KID(4)].at, broken.t], ['Our counter', 0, 4, [KID(4)], 1, '', 0, '0']);
});

test('putting a queue a phone already holds on a link: its name, minutes and tickets are cleaned on the way in, numbers stay as they were, and nothing else posted is read', () => {
  const held = C.view(queue());
  const d = C.cleanList({ ...held, share: 'x', look: 'y', v: 9, id: 'mine', owner: 'me', seq: 900 }, NOW);
  assert.deepStrictEqual(Object.keys(d).sort(), ['mins', 'seq', 'title', 'tix']);
  assert.deepStrictEqual([d.seq, Object.keys(d.tix).length, d.tix[KID(1)].name, d.tix[KID(2)].size, d.tix[KID(4)].s], [6, 6, 'Ana', 3, 'c'], 'the counter is the highest ticket, whatever was posted');
  assert.deepStrictEqual(C.cleanList({}, NOW), { title: 'Our counter', mins: 0, seq: 0, tix: {} });
  throwsWith(() => C.cleanList({ tix: { nope: { n: 1, s: 'w' } } }, NOW), 400);
  throwsWith(() => C.cleanList({ tix: { [KID(1)]: { n: 1, s: 'w' }, [KID(2)]: { n: 1, s: 'w' } } }, NOW), 400);
  throwsWith(() => C.cleanList({ tix: { [KID(1)]: { n: 0, s: 'w' } } }, NOW), 400);
  throwsWith(() => C.cleanList({ tix: { [KID(1)]: { n: 1, s: 'zz' } } }, NOW), 400);
  throwsWith(() => C.cleanList({ tix: { [KID(1)]: { n: 1, s: 'w', name: `x${AT}y.example` } } }, NOW), 400);
  throwsWith(() => C.cleanList({ tix: { [KID(1)]: { n: 1, s: 'w', size: 40 } } }, NOW), 400);
  throwsWith(() => C.cleanList({ mins: 500 }, NOW), 400);
  throwsWith(() => C.cleanList({ title: '<b>' }, NOW), 400);
  throwsWith(() => C.cleanList({ tix: Object.fromEntries(Array.from({ length: 301 }, (_, i) => [KID(i), { n: i + 1, s: 'w' }])) }, NOW), 400, /300 tickets/);
});

test('no clock and no dice in the rules: "now" and every id are handed in', () => {
  const src = read('public/nextup-core.js').replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.ok(!/Date\.now|Math\.random|new Date\(|crypto|performance\.now/.test(src));
  const q = queue();
  assert.deepStrictEqual(C.plan(q, LATER), C.plan(q, LATER));
});

test('the example: built from a fixed list and the time it is opened at; two being served, five waiting, six served - enough to work the wait out - and one who left', () => {
  const d = D.make(NOW);
  assert.deepStrictEqual(D.make(NOW), d);
  assert.deepStrictEqual(C.cleanList(C.view(d), NOW).tix, d.tix);
  const p = C.plan(d, NOW);
  assert.deepStrictEqual([p.serving.map((t) => t.n), p.waiting.map((t) => t.n), p.done, p.gone, p.people, p.seq], [[8, 9], [10, 11, 12, 13, 14], 6, 1, 7, 14]);
  assert.deepStrictEqual([p.pace, p.waiting[0].eta, p.waiting[4].eta], [{ mins: 14, from: 'measured' }, 7, 35]);
  assert.ok(!JSON.stringify(C.board(d)).includes('Omar'));
  assert.ok(!/Math\.random|Date\.now|new Date\(/.test(read('public/demo.js')));
});

test('every text colour holds 4.5:1 on its surface in both themes; the lab card’s two colours hold white text, stand 20+ in CIE Lab from the cards that demand it and are the farthest left from every other card (12.5+) and its emoji is on no other card - drop #98 on 2026-12-21; 44px targets; motion only when asked for; no gradients', () => {
  const css = read('public/app.css');
  const tokens = (block) => Object.fromEntries([...block.matchAll(/--([a-z0-9-]+):\s*(#[0-9a-f]{6})/gi)].map((m) => [m[1], m[2].toLowerCase()]));
  const light = tokens(css.slice(css.indexOf(':root {'), css.indexOf('@media (prefers-color-scheme: dark)')));
  const darkBlock = css.slice(css.indexOf(':root[data-theme="dark"]'));
  const dark = tokens(darkBlock.slice(0, darkBlock.indexOf('}')));
  assert.deepStrictEqual(tokens(css.slice(css.indexOf('@media (prefers-color-scheme: dark)'), css.indexOf(':root[data-theme="dark"]'))), dark, 'both dark blocks agree');
  assert.deepStrictEqual([light.bg, dark.bg, light.accent, dark.accent], ['#ffffff', '#000000', '#3c444e', '#c9d3df']);
  for (const [name, t] of [['light', light], ['dark', dark]]) {
    const ok = (fg, bg, min) => assert.ok(ratio(t[fg], t[bg]) >= (min || 4.5), `${name} ${fg} on ${bg}: ${ratio(t[fg], t[bg]).toFixed(2)}`);
    for (const fg of ['text', 'muted', 'link']) for (const bg of ['bg', 'card2', 'sheet']) ok(fg, bg);
    ok('accent-ink', 'accent'); ok('link', 'accent-bg'); ok('text', 'accent-bg'); ok('bg', 'text'); ok('accent', 'bg'); ok('accent', 'sheet');
    for (const k of ['good', 'warn', 'bad']) { ok(k, `${k}-bg`); ok(k, 'bg'); ok(k, 'sheet'); }
    ok('brand', 'bg', 3); ok('line2', 'bg', 1.3);
  }
  const LAB = require('../../../lab');
  const lab = LAB.get('nextup');
  assert.ok(lab, 'Nextup is in lab.js');
  assert.deepStrictEqual([lab.dropped, lab.status, lab.onAsk, LAB.APPS.indexOf(lab) + 1], ['2026-12-21', 'testing', undefined, 98]);
  assert.deepStrictEqual([lab.color, lab.color2, light.brand], ['#3c444e', '#321a1a', '#3c444e']);
  assert.ok(ratio('#ffffff', lab.color) >= 4.5 && ratio('#ffffff', lab.color2) >= 4.5, 'the lab card colours hold white text');
  // 20+ from each card whose own test demands 20 of every other card, and
  // 12.5+ from every other card that existed when Nextup dropped: these
  // are the farthest there were. A later card answers for its own distance.
  const STRICT = ['snug', 'ladle', 'spotted', 'reset', 'trek', 'stars', 'punch', 'arrivals', 'baste', 'doorbuster'];
  const mineAt = LAB.APPS.indexOf(lab);
  const VS = String.fromCharCode(0xFE0F);
  LAB.APPS.forEach((a, i) => {
    if (a.slug === 'nextup') return;
    assert.notStrictEqual(a.emoji.split(VS).join(''), lab.emoji.split(VS).join(''), `${a.slug} has the same emoji`);
    if (i > mineAt) return;
    const min = STRICT.includes(a.slug) ? 20 : 12.5;
    for (const c of [a.color, a.color2]) for (const mine of [lab.color, lab.color2]) assert.ok(labDist(mine, c) >= min, `${mine} is ${labDist(mine, c).toFixed(1)} from ${a.slug}'s ${c}`);
  });
  // What the comment in lab.js says was measured.
  assert.ok([LAB.get('leash').color, LAB.get('leash').color2].some((c) => labDist(lab.color, c).toFixed(2) === '12.60'));
  assert.ok([LAB.get('asfiled').color, LAB.get('asfiled').color2].some((c) => labDist(lab.color2, c).toFixed(2) === '12.84'));
  assert.deepStrictEqual([ratio('#ffffff', lab.color).toFixed(2), ratio('#ffffff', lab.color2).toFixed(2)], ['9.86', '16.18']);
  assert.strictEqual(lab.features.length, 4);
  assert.ok(read('public/icon.svg').includes(lab.color));
  // Targets.
  assert.match(css, /\.btn \{[^}]*min-height: 48px/); assert.match(css, /\.btn\.small \{[^}]*min-height: 44px/);
  assert.match(css, /\.tabbar button \{[^}]*min-height: 48px/); assert.match(css, /\.input \{[^}]*min-height: 48px/);
  assert.match(css, /\.link-btn \{[^}]*min-height: 44px/); assert.match(css, /\.tk \{[^}]*min-height: 64px/);
  assert.match(css, /body \{[^}]*overflow-x: hidden/);
  // Motion: every animation and transition sits inside the no-preference block.
  const start = css.indexOf('@media (prefers-reduced-motion: no-preference)');
  const end = css.indexOf('@media print');
  assert.ok(start > 0 && end > start);
  const outside = css.slice(0, start) + css.slice(end);
  assert.ok(!/\b(animation|transition)\s*:/.test(outside) && !/@keyframes/.test(outside), 'motion outside the no-preference block');
  assert.ok(!/gradient\(/.test(css) && !/@import|url\(/.test(css), 'no gradients, nothing fetched');
  assert.ok(!/font-family:/.test(css), 'system fonts only');
  // Nothing left over from the app this one's scaffold came from.
  for (const f of ['public/app.css', 'public/app.js', 'public/index.html', 'public/nextup-core.js', 'public/demo.js', 'public/manifest.webmanifest', 'public/icon.svg', 'server.js', 'lib/lists.js', 'lib/store.js', 'package.json']) assert.ok(!/shutters|opening hours|holiday|\bweek\b|883a84|\.hrow|\.sign\b|400 days|special day/i.test(read(f)), `${f} still talks about the app it was built from`);
});

test('the page’s promises: no inline script, handler or style attribute anywhere; every script and style is this app’s own and relative; the verify banner is wired; the staff key travels in a header and leaves the address bar while the board’s key stays so the page can be reloaded; a customer’s page stores nothing and has nothing to run the queue with; every name is escaped; every button the page draws has a handler, every form a reader, and every action it sends has a rule', () => {
  const html = read('public/index.html');
  assert.ok(!/<script(?![^>]*\bsrc=)/i.test(html), 'an inline script');
  assert.ok(!/\son[a-z]+\s*=/i.test(html) && !/\sstyle\s*=/i.test(html) && !/<style/i.test(html));
  const srcs = [...html.matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]);
  assert.deepStrictEqual(srcs, ['nextup-core.js', 'demo.js', 'verify-banner.js', 'app.js']);
  assert.ok(html.includes('<script src="verify-banner.js" data-mount="api/auth" defer></script>'));
  for (const m of html.replace(/<!-- lab:og[\s\S]*?\/lab:og -->/, '').matchAll(/(?:href|src)="([^"]+)"/g)) assert.ok(!/^(https?:)?\/\//.test(m[1]) && !m[1].startsWith('/'), `${m[1]} is not relative`);
  for (const f of [...srcs, 'app.css', 'icon.svg', 'manifest.webmanifest']) assert.ok(fs.existsSync(path.join(ROOT, 'public', f)), `${f} does not exist`);
  const js = read('public/app.js');
  assert.ok(!/style\s*=|\.style\.|setAttribute\('style|\son[a-z]+=|<script/i.test(js), 'the page writes a style or a handler');
  assert.ok(!/geolocation|getUserMedia|Notification|navigator\.contacts|eval\(|new Function|MediaRecorder|document\.cookie|speechSynthesis|new Audio/.test(js));
  assert.ok(js.includes("const BASE = location.pathname.replace(/[^/]*$/, '');") && js.includes('fetch(BASE + url'));
  assert.ok(!/fetch\(['"]\//.test(js), 'a URL that is not relative to BASE');
  assert.ok(js.includes("if (key) headers['X-Nextup-Link'] = key;") && js.includes("else if (state.share) headers['X-Nextup-Link'] = state.share.key;"));
  assert.ok(!/api\/l\/[^`'"]*\.key/.test(js), 'a key is never put in a URL the server sees');
  const open = js.slice(js.indexOf('async function openLink(link)'), js.indexOf('async function takeLink(link)'));
  assert.ok(open.indexOf("history.replaceState(null, '', location.pathname + location.search);") < open.indexOf('await'));
  assert.ok(js.includes("if (out.can !== 'edit') throw"), 'a board key pasted as a staff link opens nothing to run');
  // The board link: read with its own key, nothing kept on the phone.
  const view = js.slice(js.indexOf('async function openView(link)'), js.indexOf('/* ---------------------------------------------------------------- *\n   * The example'));
  assert.ok(!/replaceState|ls\.set|setDoc|save\(\)|localStorage/.test(view), 'the customer’s page stores or strips something');
  assert.ok(view.includes("await api('GET', `api/l/${link.id}`, undefined, link.key)"));
  const viewer = js.slice(js.indexOf('function viewerPage()'), js.indexOf('function render()'));
  assert.ok(!/data-act=/.test(viewer));
  // The board draws numbers and never a name: nothing in it reads `name` or `who(`.
  const board = js.slice(js.indexOf('function boardHtml(g)'), js.indexOf('function boardPage()'));
  assert.ok(!/\.name|who\(|\.size/.test(board), 'the board reads a name or a party size');
  assert.ok(!/data-act=/.test(board) && board.includes('data-form="mine"'));
  // Everything drawn from the queue is escaped.
  assert.ok(js.includes("const who = (t) => `${t.name ? esc(t.name) : 'No name'}"));
  for (const raw of ['>${state.doc.title}<', '>${g.title}<', '${t.name}<', '${next.name}<', '"${state.doc.title}"']) assert.ok(!js.includes(raw), `${raw} is drawn unescaped`);
  // An answer that arrives after the page moved on (the example opened) is dropped.
  assert.strictEqual((js.match(/if \(state\.share !== sh\) return/g) || []).length, 4);
  // Every data-act the page writes has a handler, and every handler is used.
  const acts = new Set([...(html + js).matchAll(/data-act="([a-z-]+)"/g)].map((m) => m[1]));
  const block = js.slice(js.indexOf('const acts = {'), js.indexOf("document.addEventListener('click'"));
  const handled = new Set([...block.matchAll(/^ {4}(?:async )?'?([a-z-]+)'?\(/gm)].map((m) => m[1]));
  assert.ok(acts.size >= 22, String(acts.size));
  for (const a of acts) assert.ok(handled.has(a), `nothing handles data-act="${a}"`);
  for (const a of handled) assert.ok(acts.has(a), `a handler nothing calls: ${a}`);
  const forms = new Set([...js.matchAll(/data-form="([a-z]+)"/g)].map((m) => m[1]));
  assert.deepStrictEqual([...forms].sort(), ['add', 'details', 'mine']);
  assert.ok(js.includes('const forms = { add: submitAdd, details: submitDetails, mine: submitMine };'));
  // Every action the page sends is one the door knows - and it sends them all
  // (call, done, gone and back go through `step`, by name).
  const core = read('public/nextup-core.js');
  const sent = new Set([...js.matchAll(/\{ t: '([a-z]+)'/g)].map((m) => m[1]).concat([...js.matchAll(/step\('([a-z]+)'/g)].map((m) => m[1])));
  assert.deepStrictEqual([...sent].sort(), ['add', 'back', 'call', 'details', 'done', 'gone', 'newday']);
  for (const t of sent) assert.ok(core.includes(`a.t === '${t}'`), `no rule for ${t}`);
  assert.strictEqual((core.match(/a\.t === '[a-z]+'/g) || []).length, sent.size, 'a rule the page never uses');
  const tabs = [...html.matchAll(/data-act="tab" data-tab="([a-z]+)"/g)].map((m) => m[1]);
  assert.deepStrictEqual(tabs, ['queue', 'board', 'more', 'queue', 'board', 'more']);
  // Every class the page writes for this app exists in the stylesheet.
  const css = read('public/app.css');
  for (const c of ['tk', 'now', 'big-n', 'tk-acts', 'addform', 'board', 'bns', 'big', 'bn', 'on', 'yours', 'linkbox', 'pre', 'ribbon', 'steps', 'hero', 'lede', 'field', 'input', 'sheet', 'toast', 'tabbar', 'topnav', 'section-title', 'g-head', 'btn-row', 'danger', 'ghost', 'block', 'close', 'err', 'tag', 'num', 'mt16', 'mt24', 'mb0', 'first', 'grow', 'list', 'small', 'muted', 'hint', 'link-btn']) assert.ok(new RegExp(`\\.${c}[ .{:,\\[>+]`).test(css), `.${c} has no style`);
  assert.ok(js.includes('aria-label="More for ticket ${t.n}"') && js.includes('<div aria-live="polite">${said}</div>'));
  const man = JSON.parse(read('public/manifest.webmanifest'));
  assert.deepStrictEqual([man.start_url, man.name], ['./', 'Nextup']);
});

test('the copy and the switches: no model is called and none is claimed; the page says what is kept, that the board shows numbers and never a name, that it messages nobody, and that the wait is an estimate; the memory switch is refused on Cloud Run; the notes carry no address or session link', () => {
  const pkg = JSON.parse(read('package.json'));
  assert.deepStrictEqual(Object.keys(pkg.dependencies).sort(), ['@google-cloud/firestore', '@simplewebauthn/server', 'express']);
  assert.ok(pkg.scripts.test.includes('REQUIRE_VERIFIED_FOR_FREE_AI=0') && pkg.scripts.test.includes('NEXTUP_MEMORY=1'));
  const server = read('server.js');
  assert.ok(!/anthropic|claude|openai|messages\.create|FAKE_AI|twilio|sendgrid|sms/i.test(server.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '')), 'the server has no model client and sends no messages');
  assert.ok(!/requireBudget|recordUsage/.test(server));
  const page = read('public/app.js') + read('public/index.html');
  assert.ok(page.includes('Free, no sign-in, no AI.') && page.includes('No email, no phone number, no account, no AI, and nothing about who looked.'));
  assert.ok(!/\bAI-powered|smart suggestions|we use AI|powered by|guaranteed|we(’|')ll text|text you|notif(y|ies) you|SMS/i.test(page), 'it does not promise a message it cannot send');
  assert.ok(page.includes('The board shows numbers only - never a name - and it sends nobody a message: customers look when they like.'));
  assert.ok(page.includes('The board link is never sent a name.') && page.includes('Numbers only - never a name.'));
  assert.ok(page.includes('Nextup sends nobody a message. The wait is an estimate from how long people have been taking; it is not a promise.'));
  assert.ok(page.includes('Anyone with it can - so keep it to people behind the counter.') && page.includes('It can only read.'));
  assert.ok(page.includes('deleted 60 days after it was last changed') && page.includes('Until you put it on a link, all of it stays on this phone.'));
  assert.strictEqual(C.LIMITS.keepDays, 60);
  const store = read('lib/store.js');
  assert.ok(store.includes("if (MEMORY && process.env.K_SERVICE)") && store.includes("process.env.NEXTUP_COLLECTION_PREFIX"));
  const md = read('CLAUDE.md');
  for (const need of ['No model', '60 days', 'X-Nextup-Link', 'Not built, on purpose', 'business', '`board(doc)`', 'never a name', 'the same 404', 'median']) assert.ok(md.includes(need), `CLAUDE.md does not mention ${need}`);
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
// The server stands on the afternoon of Monday, December 21, 2026.
let tick = 0;
clock.now = () => NOW + (++tick);
const GONE = 'This queue isn’t here any more. It may have been deleted, or the link was switched off.';
const H = 'X-Nextup-Link';
const LIST = (over) => ({ title: 'Marlow Street Barbers', tix: { [KID(1)]: { n: 1, name: 'Ana', size: 1, s: 'c', at: NOW - 9 * MINUTE, calledAt: NOW - MINUTE }, [KID(2)]: { n: 2, name: 'Tom', size: 2, s: 'w', at: NOW - 5 * MINUTE } }, ...(over || {}) });
/** A phone puts its queue on a link. `open` is a phone with the staff
 *  link; `look` is a customer with the board link. */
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
const DOC_KEYS = ['createdAt', 'id', 'look', 'mins', 'seq', 'share', 'title', 'tix', 'updatedAt', 'v'];

test('signed out: the page, its headers and the health check answer; nothing needs an account; an unknown API path is a JSON 404', async () => {
  const c = client();
  const page = await c('GET', '/');
  assert.strictEqual(page.status, 200);
  assert.ok(page.text.includes('<title>Nextup'));
  assert.strictEqual(page.headers.get('content-security-policy'), "script-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'self' https://strongtechnicalconsulting.com https://www.strongtechnicalconsulting.com");
  assert.strictEqual(page.headers.get('x-content-type-options'), 'nosniff');
  assert.strictEqual(page.headers.get('referrer-policy'), 'no-referrer');
  assert.strictEqual(page.headers.get('x-powered-by'), null);
  for (const f of ['app.js', 'app.css', 'nextup-core.js', 'demo.js', 'verify-banner.js', 'icon.svg', 'manifest.webmanifest']) assert.strictEqual((await c('GET', `/${f}`)).status, 200, f);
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
  assert.strictEqual((await c('POST', '/api/lists', LIST(), { 'Sec-Fetch-Site': 'same-origin', Origin: base.replace(/\/nextup$/, '') })).status, 200);
  const sw = await share();
  assert.strictEqual((await client()('DELETE', `/api/l/${sw.id}`, undefined, { [H]: sw.key, 'Sec-Fetch-Site': 'cross-site' })).status, 403);
  assert.strictEqual((await sw.open().get()).status, 200);
});

test('putting a queue on a link: no account; the phone sends what it holds and is answered once with the id and two different keys; what is stored is the cleaned queue and nothing else that was posted; a full day fits in one request', async () => {
  const c = client();
  const r = await c('POST', '/api/lists', { ...LIST(), share: 'A'.repeat(22), look: 'B'.repeat(22), v: 50, id: 'mine', createdAt: 'x', seq: 4000, tix: { [KID(1)]: { n: 1, name: 'Ana', s: 'w', phone: 'x', notes: 'y' } } });
  assert.strictEqual(r.status, 200, r.text);
  assert.ok(C.isListId(r.data.id) && C.isKey(r.data.key) && C.isKey(r.data.look));
  assert.ok(r.data.key !== r.data.look && r.data.key !== 'A'.repeat(22) && r.data.look !== 'B'.repeat(22));
  assert.strictEqual(r.headers.get('cache-control'), 'no-store');
  assert.strictEqual(r.headers.get('x-robots-tag'), 'noindex, nofollow');
  assert.deepStrictEqual(Object.keys(r.data.g).sort(), ['id', 'mins', 'seq', 't', 'title', 'tix']);
  const doc = await store.get('lists', r.data.id);
  assert.deepStrictEqual(Object.keys(doc).sort(), DOC_KEYS);
  assert.deepStrictEqual([Object.keys(doc.tix[KID(1)]).sort(), doc.seq], [['at', 'calledAt', 'endAt', 'n', 'name', 's', 'size'], 1]);
  assert.strictEqual(r.set.length, 0, 'no cookie is set: the links are the only keys');
  const e = await client()('POST', '/api/lists', {});
  assert.deepStrictEqual([e.status, e.data.g.title, e.data.g.seq, Object.keys(e.data.g.tix).length], [200, 'Our counter', 0, 0]);
  const demo = await client()('POST', '/api/lists', C.view(D.make(NOW)));
  assert.deepStrictEqual([demo.status, Object.keys(demo.data.g.tix).length, demo.data.g.seq], [200, 14, 14]);
  const tix = {}; for (let i = 0; i < 300; i++) tix[KID(i)] = { n: i + 1, name: 'A twenty-four char name', size: 12, s: 'd', at: NOW, calledAt: NOW, endAt: NOW };
  const max = await client()('POST', '/api/lists', { title: 'x'.repeat(60), tix });
  assert.deepStrictEqual([max.status, Object.keys(max.data.g.tix).length], [200, 300]);
  const bad = await client()('POST', '/api/lists', LIST({ title: `mail me ${['x', 'example.com'].join(AT)}` }));
  assert.deepStrictEqual([bad.status, /email/.test(bad.data.error)], [400, true]);
  assert.strictEqual((await client()('POST', '/api/lists', LIST({ tix: { [KID(1)]: { n: 1, s: 'w' }, [KID(2)]: { n: 1, s: 'w' } } }))).status, 400, 'two tickets with one number');
});

test('the board link reads and nothing else: it is sent the numbers and never a name, a party size, a ticket id or a key; asked to change or delete anything it is the same 404 as a wrong link, and nothing moves; the staff link is told the board’s key', async () => {
  const sw = await share();
  const staff = sw.open(), customer = sw.look();
  const seen = await customer.get();
  assert.deepStrictEqual([seen.status, Object.keys(seen.data).sort(), seen.data.can, seen.data.g.board, Object.keys(seen.data.g.tix)], [200, ['can', 'g'], 'view', true, ['n1', 'n2']]);
  assert.ok(!/Ana|Tom|"name"|"size"|k0000/.test(seen.text) && !seen.text.includes(sw.key) && !seen.text.includes(sw.lookKey), 'a name, a size, an id or a key reached the board');
  assert.deepStrictEqual(C.place(seen.data.g, 2, NOW), { state: 'waiting', ahead: 0, eta: null });
  assert.deepStrictEqual((await customer.get('?since=1')).data, { same: true, t: '1' });
  const mine = await staff.get();
  assert.deepStrictEqual([Object.keys(mine.data).sort(), mine.data.can, mine.data.look, mine.data.g.tix[KID(1)].name], [['can', 'g', 'look'], 'edit', sw.lookKey, 'Ana']);
  assert.ok(!mine.text.includes(sw.key), 'the staff key itself is never sent back');
  for (const action of [{ t: 'add', id: KID(9) }, { t: 'call', id: KID(2) }, { t: 'done', id: KID(1) }, { t: 'gone', id: KID(2) }, { t: 'back', id: KID(1) }, { t: 'newday' }, { t: 'details', title: 'Mine now' }, { t: 'nope' }, undefined]) {
    const r = await customer.act(action);
    assert.deepStrictEqual([r.status, r.data], [404, { error: GONE, code: 'gone' }], JSON.stringify(action));
  }
  assert.deepStrictEqual((await customer.del()).data, { error: GONE, code: 'gone' });
  const after = (await staff.get()).data.g;
  assert.deepStrictEqual([after.t, Object.keys(after.tix).length, after.tix[KID(1)].s], ['1', 2, 'c'], 'nothing moved');
  // Staff call the next; the customer's next read has it.
  assert.strictEqual((await staff.act({ t: 'call', id: KID(2) })).status, 200);
  const next = await customer.get('?since=1');
  assert.deepStrictEqual([next.data.g.t, C.place(next.data.g, 2, NOW)], ['2', { state: 'called' }]);
  const other = await share();
  assert.strictEqual((await client()('GET', `/api/l/${other.id}`, undefined, { [H]: sw.lookKey })).status, 404);
  assert.deepStrictEqual((await staff.del()).data, { ok: true });
  assert.deepStrictEqual((await customer.get()).data, { error: GONE, code: 'gone' });
});

test('two staff phones, one queue: each adds and the numbers never collide; both tap "Call next" for the same customer and one call is made; each sees the other’s work on its next read; the times are the server’s', async () => {
  const sw = await share();
  const a = sw.open(), b = sw.open();
  const first = await b.get();
  assert.deepStrictEqual([first.status, Object.keys(first.data.g.tix).length, first.data.g.seq, first.data.g.t], [200, 2, 2, '1']);
  assert.deepStrictEqual((await b.get('?since=1')).data, { same: true, t: '1' });
  const add = await b.act({ t: 'add', id: KID(3), name: 'Bea', size: 2, n: 99, s: 'd', at: 5 });
  assert.deepStrictEqual([add.status, add.data.g.tix[KID(3)].n, add.data.g.tix[KID(3)].s, add.data.g.tix[KID(3)].at > NOW, add.data.g.t], [200, 3, 'w', true, '2'], 'the number, the state and the time are the server’s');
  assert.strictEqual((await a.act({ t: 'add', id: KID(4) })).data.g.tix[KID(4)].n, 4);
  // Both phones call ticket 2.
  const [x, y] = await Promise.all([a.act({ t: 'call', id: KID(2) }), b.act({ t: 'call', id: KID(2) })]);
  assert.deepStrictEqual([x.status, y.status, x.data.g.t === '4' || y.data.g.t === '4'], [200, 200, true]);
  const seen = await b.get('?since=2');
  assert.deepStrictEqual([seen.data.g.t, seen.data.g.tix[KID(2)].s, C.plan(seen.data.g, NOW).serving.map((t) => t.n)], ['4', 'c', [1, 2]], 'one write for the two taps');
  assert.strictEqual((await a.act({ t: 'done', id: KID(1) })).data.g.tix[KID(1)].s, 'd');
  assert.strictEqual((await b.act({ t: 'gone', id: KID(2) })).data.g.tix[KID(2)].s, 'x');
  assert.strictEqual((await a.act({ t: 'back', id: KID(2) })).data.g.tix[KID(2)].s, 'w');
  assert.strictEqual((await b.act({ t: 'done', id: KID(3) })).status, 400, 'not called yet');
  assert.strictEqual((await b.act({ t: 'call', id: KID(77) })).status, 404);
  const det = await a.act({ t: 'details', title: 'Chair two', mins: 12 });
  assert.deepStrictEqual([det.data.g.title, det.data.g.mins, C.plan(det.data.g, NOW).waiting.map((t) => [t.n, t.eta])], ['Chair two', 12, [[2, 12], [3, 24], [4, 36]]]);
  const day = await b.act({ t: 'newday' });
  assert.deepStrictEqual([Object.keys(day.data.g.tix).length, day.data.g.seq], [0, 0]);
  assert.strictEqual((await a.act({ t: 'add', id: KID(8) })).data.g.tix[KID(8)].n, 1);
  assert.strictEqual((await a.act({ t: 'nope' })).status, 400);
  assert.strictEqual((await a.act(undefined)).status, 400);
});

test('many taps at once: twenty phones each add a ticket at the same moment and get twenty different numbers in a row; the same ticket sent twenty times is one ticket and one number', async () => {
  const sw = await share();
  const adds = await Promise.all(Array.from({ length: 20 }, (_, i) => sw.open().act({ t: 'add', id: KID(100 + i) })));
  assert.ok(adds.every((r) => r.status === 200), adds.map((r) => r.status).join());
  const g = (await sw.open().get()).data.g;
  const nums = Object.values(g.tix).map((t) => t.n).sort((p, q) => p - q);
  assert.deepStrictEqual([nums, g.seq, g.t], [Array.from({ length: 22 }, (_, i) => i + 1), 22, '21'], 'no number twice, none skipped');
  const same = await Promise.all(Array.from({ length: 20 }, () => sw.open().act({ t: 'add', id: KID(500) })));
  assert.ok(same.every((r) => r.status === 200));
  const g2 = (await sw.open().get()).data.g;
  assert.deepStrictEqual([Object.keys(g2.tix).length, g2.tix[KID(500)].n, g2.seq, g2.t], [23, 23, 23, '22'], 'one write, not twenty');
  // Without the queue the same adds lose rows - the queue is what keeps them.
  const lid = G.newListId();
  await store.set('lists', lid, { tix: {}, v: 1 });
  await Promise.all([1, 2, 3].map((i) => store._unsafeUpdate('lists', lid, (cur) => ({ ...cur, tix: { ...cur.tix, [KID(i)]: 1 } }))));
  assert.ok(Object.keys((await store.get('lists', lid)).tix).length < 3);
});

test('the same 404, word for word, for an id that never was, a malformed one, a wrong key, no key and a queue that was deleted - on every route', async () => {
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
    ['POST', `/api/l/${sw.id}/act`, { [H]: sw.lookKey }],
    ['DELETE', `/api/l/${sw.id}`, { [H]: other.key }],
    ['DELETE', `/api/l/${sw.id}`, { [H]: sw.lookKey }],
    ['DELETE', `/api/l/${G.newListId()}`, { [H]: sw.key }],
  ];
  for (const [m, p, h] of tries) {
    const r = await c(m, p, m === 'POST' ? { action: { t: 'newday' } } : undefined, h);
    assert.deepStrictEqual([r.status, r.data], [404, { error: GONE, code: 'gone' }], `${m} ${p}`);
  }
  assert.strictEqual(Object.keys((await sw.open().get()).data.g.tix).length, 2, 'nothing was changed by any of it');
  const a = sw.open(), b = sw.open();
  assert.deepStrictEqual((await a.del()).data, { ok: true });
  assert.deepStrictEqual((await b.get()).data, { error: GONE, code: 'gone' });
  assert.deepStrictEqual((await b.act({ t: 'newday' })).data, { error: GONE, code: 'gone' });
  assert.strictEqual(await store.get('lists', sw.id), null);
  assert.strictEqual((await other.open().get()).status, 200);
});

test('a queue on a link is deleted by the read that finds it 60 days after its last change - a board’s read included - and a change starts the 60 days again', async () => {
  const sw = await share();
  const p = sw.open(), customer = sw.look();
  const real = clock.now;
  try {
    clock.now = () => NOW + 59 * DAY;
    assert.strictEqual((await customer.get()).status, 200);
    assert.strictEqual((await p.act({ t: 'details', title: 'Still here' })).status, 200);
    clock.now = () => NOW + 118 * DAY;
    assert.strictEqual((await customer.get()).status, 200, 'kept: it changed on day 59; reading does not reset it');
    clock.now = () => NOW + 120 * DAY;
    assert.deepStrictEqual((await customer.get()).data, { error: GONE, code: 'gone' });
    assert.strictEqual(await store.get('lists', sw.id), null, 'and it is really gone');
  } finally { clock.now = real; }
});

test('the limiters: ten queues on a link an hour from one address; thirty distinct wrong ids or keys and an address waits, even with the right one - while a board left open on a queue that was switched off is not guessing', async () => {
  const c = client('203.0.113.9');
  for (let i = 0; i < LIMITS.listsPerIp; i++) assert.strictEqual((await c('POST', '/api/lists', {})).status, 200);
  const over = await c('POST', '/api/lists', {});
  assert.deepStrictEqual([over.status, /10 shared lists/.test(over.data.error)], [429, true]);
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

test('hostile input: a huge body is a 413, broken JSON a 400, markup and addresses never get in, ids that look like object keys do nothing, and nothing the server did not mean to say is said', async () => {
  const sw = await share();
  const p = sw.open();
  const big = await p.c('POST', `/api/l/${sw.id}/act`, JSON.stringify({ action: { t: 'details', title: 'x'.repeat(70000) } }), { [H]: sw.key });
  assert.deepStrictEqual([big.status, big.data.error], [413, 'That is too much to send at once.']);
  const broken = await p.c('POST', `/api/l/${sw.id}/act`, '{"action": ', { [H]: sw.key });
  assert.deepStrictEqual([broken.status, broken.data.error], [400, 'That request could not be read.']);
  for (const text of ['<script>alert(1)</script>', `me${AT}example.com`, 'http://x.example/y', PHONE, `${RLO}<b>`]) {
    for (const action of [{ t: 'add', id: KID(9), name: text }, { t: 'details', title: text }]) {
      const r = await p.act(action);
      assert.strictEqual(r.status, 400, `${action.t}: ${text}`);
      assert.ok(!r.text.includes('<script>'));
    }
  }
  for (const id of ['__proto__', 'constructor', 'tix', 'seq', `${KID(1)}.s`, '', null, 5, { a: 1 }]) {
    assert.strictEqual((await p.act({ t: 'add', id })).status, 400);
    for (const t of ['call', 'done', 'gone', 'back']) assert.strictEqual((await p.act({ t, id })).status, 404, `${t} ${JSON.stringify(id)}`);
  }
  const g = (await p.get()).data.g;
  assert.deepStrictEqual([Object.keys(g.tix).sort(), g.seq, g.tix[KID(1)].s, g.title, g.t], [[KID(1), KID(2)], 2, 'c', 'Marlow Street Barbers', '1']);
  assert.strictEqual(({}).polluted, undefined);
  const real = store.transactKeys;
  store.transactKeys = async () => { throw new Error('secret detail at /srv/app'); };
  const quiet = console.error; console.error = () => {};
  try {
    const r = await p.act({ t: 'call', id: KID(2) });
    assert.deepStrictEqual([r.status, r.data], [500, { error: 'Could not save that.' }]);
  } finally { store.transactKeys = real; console.error = quiet; }
});

test('the shared account is mounted like every lab app’s - and nothing in Nextup asks for it or spends from it', async () => {
  const c = client();
  const r = await c('POST', '/api/auth/register', { email: ['wren', 'example.com'].join(AT), password: 'a long enough password' });
  assert.strictEqual(r.status, 200, r.text);
  assert.strictEqual((await c('GET', '/api/auth/me')).data.signedIn, true);
  const sw = await share(undefined, c);
  assert.strictEqual((await c('GET', `/api/l/${sw.id}`)).status, 404, 'being signed in opens nothing');
  assert.strictEqual((await sw.open().get()).status, 200);
  assert.ok(identityStore);
});

test('what the store holds: queues on a link and nothing else - a name, tickets and the two keys; no phone number, no address of any kind, no account id, no cookie, and nothing about who watched the board', async () => {
  const c = client();
  await c('POST', '/api/auth/register', { email: ['ivo', 'example.com'].join(AT), password: 'a long enough password' });
  const sw = await share(undefined, c);
  await sw.open(c).act({ t: 'add', id: KID(3), name: 'Bea', phone: 'x', served_by: 'Ivo' });
  for (let i = 0; i < 5; i++) await sw.look().get();
  const all = JSON.parse(store._dump());
  assert.deepStrictEqual(all.map((x) => x[0]), ['lists']);
  const dump = store._dump();
  assert.ok(!dump.includes('example.com') && !dump.includes(c.ip), 'no address of either kind');
  assert.ok(!/"phone"|"served_by"|"views"|"seen"|"ip"|"ua"|"Ivo"/.test(dump));
  const doc = await store.get('lists', sw.id);
  assert.deepStrictEqual(Object.keys(doc).sort(), DOC_KEYS);
  assert.deepStrictEqual([doc.share, doc.look, doc.v, doc.seq], [sw.key, sw.lookKey, 2, 3], 'five customers watched and nothing was written');
});

/* ---------------- run ---------------- */

(async () => {
  const hostApp = express();
  hostApp.set('trust proxy', 1);
  hostApp.disable('x-powered-by');
  hostApp.use('/nextup', app);
  const server = http.createServer(hostApp).listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/nextup`;
  let failed = 0;
  for (const t of tests) {
    try { await t.fn(); console.log(`  ok  ${t.name}`); } catch (err) { failed++; console.log(`  FAIL ${t.name}\n       ${err.stack.split('\n').slice(0, 8).join('\n       ')}`); }
  }
  server.close();
  console.log(`\n${tests.length - failed}/${tests.length} passed`);
  process.exit(failed ? 1 : 0);
})();
