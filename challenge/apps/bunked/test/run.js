// The rules first (text, days, ids and the link, a bed, a guest, the door,
// which beds are free, where things stand, the sheets, the plan in words,
// the example), then the look, the page's promises and the copy, then end
// to end against the memory store:
//   BUNKED_MEMORY=1 node test/run.js   (or `npm test`)
//
// The HTTP half drives the real Express app mounted under /bunked, the way
// the lab mounts it, so the parser, the headers and the limiters run as
// deployed. The server's clock is stood on one day (`clock.now`). Every
// name here is made up; phone numbers are built from pieces so no file
// carries one.

const assert = require('assert');
const fs = require('fs');
const http = require('http');
const path = require('path');
const express = require('express');

if (process.env.BUNKED_MEMORY !== '1') {
  console.error('run with BUNKED_MEMORY=1');
  process.exit(1);
}

const { app, store, identityStore, clock, LIMITS } = require('../server');
const C = require('../public/bunked-core');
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

/* A house built by hand for the rules. */
const NOW = Date.parse('2026-12-18T19:00:00Z');
const TODAY = '2026-12-18';
const BID = (n) => `b${String(n).padStart(8, '0')}`;
const GID = (n) => `g${String(n).padStart(8, '0')}`;
let seq = 0;
const ctx = () => ({ now: NOW + (++seq) * 1000, today: TODAY });
const blank = () => ({ title: 'Our house', v: 0, beds: {}, guests: {} });
const apply = (doc, action) => { const c = C.act(doc, action, ctx()); return C.changed(c) ? C.patch(doc, c) : doc; };
const DOUBLE = { name: 'Double bed', room: 'Spare room', sleeps: 2 };
const SOFA = { name: 'Sofa', room: 'Living room', sleeps: 1 };
const ANA = { name: 'Ana', from: '2026-12-23', to: '2026-12-27', bed: BID(1) };
const TOM = { name: 'Tom', from: '2026-12-23', to: '2026-12-27', bed: BID(1) };
/** A double and a sofa; Ana and Tom in the double for four nights, Bea
 *  joining them for two (a clash), Gus after them, Ivy with nowhere. */
function house() {
  let d = apply(blank(), { t: 'bed', id: BID(1), bed: DOUBLE });
  d = apply(d, { t: 'bed', id: BID(2), bed: SOFA });
  d = apply(d, { t: 'guest', id: GID(1), guest: ANA });
  d = apply(d, { t: 'guest', id: GID(2), guest: TOM });
  d = apply(d, { t: 'guest', id: GID(3), guest: { name: 'Bea', from: '2026-12-24', to: '2026-12-26', bed: BID(1) } });
  d = apply(d, { t: 'guest', id: GID(4), guest: { name: 'Gus', from: '2026-12-27', to: '2026-12-29', bed: BID(1) } });
  d = apply(d, { t: 'guest', id: GID(5), guest: { name: 'Ivy', from: '2026-12-24', to: '2026-12-25' } });
  return d;
}

test('text: a first name, a bed’s name, its room and the plan’s name - cleaned to one line and a length; an email address, a link, a phone number and markup are refused with a reason, never quietly changed; hidden characters are removed', () => {
  assert.strictEqual(C.cleanName('  Grandma   Jo \n'), 'Grandma Jo');
  assert.strictEqual(C.cleanName(`Ana${RLO}${ZW}`), 'Ana');
  throwsWith(() => C.cleanName(''), 400, /Type a name/);
  throwsWith(() => C.cleanName({ a: 1 }), 400, /Type a name/);
  throwsWith(() => C.cleanName('x'.repeat(25)), 400);
  for (const f of [C.cleanName, C.cleanTitle, (v) => C.cleanBed({ ...DOUBLE, name: v }, 1), (v) => C.cleanBed({ ...DOUBLE, room: v }, 1)]) {
    throwsWith(() => f(`a${AT}b.example`), 400, /email/);
    throwsWith(() => f(`a${FW_AT}b`), 400);
    throwsWith(() => f('www.x.example'), 400, /link/i);
    throwsWith(() => f(PHONE), 400);
    throwsWith(() => f('<b>x</b>'), 400, /No < or >/);
  }
  assert.strictEqual(C.cleanTitle(undefined), '');
  throwsWith(() => C.cleanTitle('x'.repeat(61)), 400);
});

test('days: a real day only; adding days crosses months and years; a stay is counted in nights', () => {
  assert.ok(C.isDay('2026-12-18') && C.isDay('2028-02-29'));
  for (const bad of ['2026-02-30', '2026-13-01', '26-12-18', '2026-12-18T00:00', '', null, 20261218]) assert.ok(!C.isDay(bad), String(bad));
  assert.strictEqual(C.addDays('2026-12-30', 3), '2027-01-02');
  assert.deepStrictEqual([C.daysTo('2026-12-27', '2026-12-23'), C.daysTo('2026-12-17', '2026-12-18')], [4, -1]);
  assert.deepStrictEqual([C.shortDay('2026-12-23'), C.dayWords('2026-12-25')], ['Dec 23', 'Friday, December 25']);
  assert.deepStrictEqual([C.nightsOf(ANA), C.stayWords(ANA), C.stayWords({ from: '2026-12-31', to: '2027-01-01' })], [4, 'Dec 23 - Dec 27 · 4 nights', 'Dec 31 - Jan 1 · 1 night']);
  // The night of the day they arrive, and not the night of the day they go.
  assert.deepStrictEqual(['2026-12-22', '2026-12-23', '2026-12-26', '2026-12-27'].map((d) => C.here(ANA, d)), [false, true, true, false]);
  assert.deepStrictEqual([C.names([]), C.names(['Ana']), C.names([{ name: 'Ana' }, { name: 'Tom' }]), C.names(['Ana', 'Tom', 'Bea'])], ['', 'Ana', 'Ana and Tom', 'Ana, Tom and Bea']);
});

test('ids and the link: a bed’s id and a guest’s id are safe as keys inside a document and cannot be mistaken for each other; the link is an id and a key and nothing else', () => {
  assert.ok(C.isBedId('b0123abcd') && C.isGuestId('g0123abcd') && !C.isBedId('g0123abcd') && !C.isGuestId('b0123abcd'));
  for (const bad of ['b0123abc', 'b0123abcde', 'B0123ABCD', 'b0123abc.', '__proto__', '', null, 5]) assert.ok(!C.isBedId(bad) && !C.isGuestId(bad), String(bad));
  const id = G.newListId(), key = G.newKey();
  assert.ok(C.isListId(id) && C.isKey(key) && !C.isKey(id) && !C.isListId(key));
  assert.deepStrictEqual(C.parseLink(`${id}.${key}`), { id, key });
  for (const bad of [`${id}.${key}x`, `${id}${key}`, `${id}.`, `.${key}`, '', null]) assert.strictEqual(C.parseLink(bad), null);
  assert.notStrictEqual(G.newKey(), G.newKey());
});

test('a bed: a name, a room and how many it sleeps (1 to 4, a real whole number) - and nothing else posted is kept; rooms stay together in the order they were added; the usual ones are there to tap', () => {
  assert.deepStrictEqual(C.cleanBed({ ...DOUBLE, colour: 'blue', at: 99 }, 7), { ...DOUBLE, at: 7 });
  assert.strictEqual(C.cleanBed({ name: 'Air mattress', sleeps: 1 }, 1).room, '');
  throwsWith(() => C.cleanBed({ room: 'Study', sleeps: 1 }, 1), 400, /What is it/);
  for (const sleeps of [0, 5, 1.5, '2', null, undefined, [2], NaN]) throwsWith(() => C.cleanBed({ ...DOUBLE, sleeps }, 1), 400, /How many does it sleep/);
  throwsWith(() => C.cleanBed({ ...DOUBLE, name: 'x'.repeat(31) }, 1), 400);
  assert.deepStrictEqual([C.bedLabel(DOUBLE), C.bedLabel({ name: 'Sofa', room: '' }), C.bedLabel(null)], ['Double bed · Spare room', 'Sofa', '']);
  let d = house();
  d = apply(d, { t: 'bed', id: BID(3), bed: { name: 'Air mattress', room: 'Spare room', sleeps: 1 } });
  assert.deepStrictEqual(C.bedsOf(d).map((b) => b.name), ['Double bed', 'Air mattress', 'Sofa'], 'the spare room’s two keep together');
  assert.ok(C.KINDS.length >= 6 && C.KINDS.every((k) => C.cleanBed({ ...k, room: '' }, 1)));
  // A damaged document still reads.
  assert.deepStrictEqual(C.bedsOf({ beds: { nope: DOUBLE, [BID(1)]: null, [BID(2)]: { name: '', sleeps: 2 }, [BID(3)]: { name: 'Cot', sleeps: 'many' } } }).map((b) => [b.id, b.sleeps]), [[BID(3), 1]]);
});

test('a guest: a first name, the day they arrive, the day they go and a bed or none; at least one night and at most thirty, within about a year; a bed that is not in the house is refused', () => {
  assert.deepStrictEqual(C.cleanGuest({ ...ANA, phone: 'x', notes: 'snores' }, 3, TODAY), { ...ANA, at: 3 });
  assert.strictEqual(C.cleanGuest({ ...ANA, bed: undefined }, 1, TODAY).bed, '');
  throwsWith(() => C.cleanGuest({ ...ANA, from: 'soon' }, 1, TODAY), 400, /arrive/);
  throwsWith(() => C.cleanGuest({ ...ANA, to: '' }, 1, TODAY), 400, /leave/);
  throwsWith(() => C.cleanGuest({ ...ANA, to: ANA.from }, 1, TODAY), 400, /at least one night/);
  throwsWith(() => C.cleanGuest({ ...ANA, to: '2026-12-20' }, 1, TODAY), 400, /at least one night/);
  throwsWith(() => C.cleanGuest({ ...ANA, to: '2027-01-23' }, 1, TODAY), 400, /30 nights/);
  assert.strictEqual(C.cleanGuest({ ...ANA, to: '2027-01-22' }, 1, TODAY).to, '2027-01-22');
  throwsWith(() => C.cleanGuest({ ...ANA, from: '2026-11-01', to: '2026-11-03' }, 1, TODAY), 400, /next year or so/);
  throwsWith(() => C.cleanGuest({ ...ANA, from: '2028-06-01', to: '2028-06-03' }, 1, TODAY), 400);
  for (const bed of ['b1', '__proto__', 5, { a: 1 }, GID(1)]) throwsWith(() => C.cleanGuest({ ...ANA, bed }, 1, TODAY), 400, /not in the house/);
  throwsWith(() => C.act(house(), { t: 'guest', id: GID(9), guest: { ...ANA, bed: BID(77) } }, ctx()), 400, /not in the house/);
  // Arrivals first, in the order they were added.
  assert.deepStrictEqual(C.guestsOf(house()).map((g) => g.name), ['Ana', 'Tom', 'Bea', 'Ivy', 'Gus']);
});

test('one door: a bed or a person goes in once (the same tap twice writes nothing) and is changed in place; a person is put in a bed or taken out; taking a bed out leaves its people with no bed; thirty beds and sixty people', () => {
  let d = house();
  assert.ok(!C.changed(C.act(d, { t: 'bed', id: BID(1), bed: DOUBLE }, ctx())) && !C.changed(C.act(d, { t: 'guest', id: GID(1), guest: ANA }, ctx())));
  const at = d.guests[GID(1)].at;
  d = apply(d, { t: 'guest', id: GID(1), guest: { ...ANA, name: 'Anna', to: '2026-12-28' } });
  assert.deepStrictEqual([d.guests[GID(1)].name, d.guests[GID(1)].to, d.guests[GID(1)].at], ['Anna', '2026-12-28', at]);
  d = apply(d, { t: 'bed', id: BID(2), bed: { ...SOFA, sleeps: 2 } });
  assert.strictEqual(d.beds[BID(2)].sleeps, 2);
  assert.deepStrictEqual(C.act(d, { t: 'place', id: GID(5), bed: BID(2) }, ctx()), { set: { [`guests.${GID(5)}.bed`]: BID(2) }, del: [] });
  d = apply(d, { t: 'place', id: GID(5), bed: BID(2) });
  assert.ok(!C.changed(C.act(d, { t: 'place', id: GID(5), bed: BID(2) }, ctx())));
  assert.strictEqual(apply(d, { t: 'place', id: GID(5), bed: '' }).guests[GID(5)].bed, '');
  throwsWith(() => C.act(d, { t: 'place', id: GID(5), bed: BID(9) }, ctx()), 400, /not in the house/);
  throwsWith(() => C.act(d, { t: 'place', id: GID(99), bed: BID(1) }, ctx()), 404);
  // The double goes: four people have no bed, and nothing else moved.
  const c = C.act(d, { t: 'unbed', id: BID(1) }, ctx());
  assert.deepStrictEqual([c.del, Object.keys(c.set).sort()], [[`beds.${BID(1)}`], [1, 2, 3, 4].map((n) => `guests.${GID(n)}.bed`)]);
  const gone = C.patch(d, c);
  assert.deepStrictEqual(C.guestsOf(gone).map((g) => g.bed), ['', '', '', BID(2), '']);
  assert.ok(!C.changed(C.act(gone, { t: 'unbed', id: BID(1) }, ctx())) && !C.changed(C.act(gone, { t: 'unbed', id: '__proto__' }, ctx())));
  d = apply(d, { t: 'unguest', id: GID(3) });
  assert.ok(d.guests[GID(3)] === undefined && !C.changed(C.act(d, { t: 'unguest', id: GID(3) }, ctx())));
  assert.deepStrictEqual(C.act(d, { t: 'details', title: ' Christmas  at ours ' }, ctx()).set, { title: 'Christmas at ours' });
  assert.deepStrictEqual(C.act(d, { t: 'details', title: '' }, ctx()).set, {}, 'an empty name is the usual one, which it already has');
  for (const id of ['x', '__proto__', 'beds', null, 5, `${BID(1)}.sleeps`, GID(1)]) throwsWith(() => C.act(d, { t: 'bed', id, bed: DOUBLE }, ctx()), 400);
  for (const id of ['x', '__proto__', 'guests', null, 5, `${GID(1)}.bed`, BID(1)]) throwsWith(() => C.act(d, { t: 'guest', id, guest: ANA }, ctx()), 400);
  const fullBeds = { ...blank(), beds: Object.fromEntries(Array.from({ length: 30 }, (_, i) => [BID(i), { ...DOUBLE, at: i }])) };
  throwsWith(() => C.act(fullBeds, { t: 'bed', id: BID(500), bed: DOUBLE }, ctx()), 400, /30 beds/);
  const fullGuests = { ...blank(), guests: Object.fromEntries(Array.from({ length: 60 }, (_, i) => [GID(i), { ...ANA, bed: '', at: i }])) };
  throwsWith(() => C.act(fullGuests, { t: 'guest', id: GID(500), guest: { ...ANA, bed: '' } }, ctx()), 400, /60 people/);
  throwsWith(() => C.act(d, { t: 'nope' }, ctx()), 400);
  throwsWith(() => C.act(d, null, ctx()), 400);
});

test('someone already here keeps their days: once a stay has begun, changing their bed or their name does not trip over a date that is now in the past - but new days are checked', () => {
  const old = { ...blank(), beds: { [BID(1)]: { ...DOUBLE, at: 1 }, [BID(2)]: { ...SOFA, at: 2 } }, guests: { [GID(1)]: { name: 'Ana', from: '2026-10-01', to: '2026-10-20', bed: BID(1), at: 1 } } };
  const moved = C.act(old, { t: 'guest', id: GID(1), guest: { name: 'Ana', from: '2026-10-01', to: '2026-10-20', bed: BID(2) } }, ctx());
  assert.strictEqual(moved.set[`guests.${GID(1)}`].bed, BID(2));
  assert.strictEqual(C.act(old, { t: 'place', id: GID(1), bed: BID(2) }, ctx()).set[`guests.${GID(1)}.bed`], BID(2));
  throwsWith(() => C.act(old, { t: 'guest', id: GID(1), guest: { name: 'Ana', from: '2026-10-02', to: '2026-10-20', bed: BID(2) } }, ctx()), 400, /next year or so/);
  throwsWith(() => C.act(old, { t: 'guest', id: GID(1), guest: { name: '<i>', from: '2026-10-01', to: '2026-10-20' } }, ctx()), 400);
});

test('which beds are free for a stay: each bed’s fullest night of that stay, who they would be sharing with, and never counting the person themself', () => {
  const d = house();
  const at = (stay, self) => Object.fromEntries(C.roomFor(d, stay, self).map((b) => [b.name, [b.free, b.withThem]]));
  assert.deepStrictEqual(at({ from: '2026-12-24', to: '2026-12-25' }, ''), { 'Double bed': [-1, ['Ana', 'Tom', 'Bea']], Sofa: [1, []] });
  assert.deepStrictEqual(at({ from: '2026-12-26', to: '2026-12-27' }, ''), { 'Double bed': [0, ['Ana', 'Tom']], Sofa: [1, []] });
  assert.deepStrictEqual(at({ from: '2026-12-29', to: '2026-12-31' }, ''), { 'Double bed': [2, []], Sofa: [1, []] });
  // Ana, asking about her own stay, is not in her own way.
  assert.deepStrictEqual(at(ANA, GID(1))['Double bed'], [0, ['Tom', 'Bea']]);
  // A stay that touches two groups meets both.
  assert.deepStrictEqual(at({ from: '2026-12-26', to: '2026-12-28' }, '')['Double bed'], [0, ['Ana', 'Tom', 'Gus']]);
});

test('where things stand, worked out on every read and never stored: every night from the first arrival to the last morning with how many sleep here; the night shown; each room’s beds and who is in them; every clash; who has no bed; the fullest night and how many places short', () => {
  const p = C.plan(house(), TODAY);
  assert.deepStrictEqual(p.nights.map((n) => [n.short, n.count]), [['Dec 23', 2], ['Dec 24', 4], ['Dec 25', 3], ['Dec 26', 2], ['Dec 27', 1], ['Dec 28', 1]]);
  assert.deepStrictEqual([p.night, p.nightWords, p.places, p.busiest.d, p.busiest.count, p.short, p.sorted], ['2026-12-23', 'Wednesday, December 23', 3, '2026-12-24', 4, 1, false]);
  assert.deepStrictEqual(p.clashes.map((c) => [c.bed.name, c.first, c.nights, C.names(c.guests)]), [['Double bed', '2026-12-24', 2, 'Ana, Tom and Bea']]);
  assert.deepStrictEqual(p.unplaced.map((g) => g.name), ['Ivy']);
  // The 24th: three in the double, the sofa empty, Ivy loose.
  const x = C.plan(house(), TODAY, '2026-12-24');
  assert.deepStrictEqual(x.rooms.map((r) => [r.name, r.beds.map((b) => [b.name, b.guests.map((g) => g.name), b.over, b.free])]), [['Spare room', [['Double bed', ['Ana', 'Tom', 'Bea'], true, 0]]], ['Living room', [['Sofa', [], false, 1]]]]);
  assert.deepStrictEqual([x.tonight.length, x.tonightUnplaced.map((g) => g.name)], [4, ['Ivy']]);
  // The night shown: the one asked for; else tonight when someone is here; else the next; else the first.
  assert.strictEqual(C.plan(house(), '2026-12-25').nightWords, 'Tonight');
  assert.strictEqual(C.plan(house(), '2026-12-25', '2026-12-28').night, '2026-12-28');
  assert.strictEqual(C.plan(house(), '2026-12-25', '2027-06-01').night, '2026-12-25', 'a night nobody is here is not shown');
  assert.strictEqual(C.plan(house(), '2027-02-01').night, '2026-12-23');
  // Fixed: Bea to the sofa, Ivy not coming.
  let d = apply(house(), { t: 'place', id: GID(3), bed: BID(2) });
  d = apply(d, { t: 'unguest', id: GID(5) });
  const ok = C.plan(d, TODAY);
  assert.deepStrictEqual([ok.sorted, ok.clashes.length, ok.unplaced.length, ok.short], [true, 0, 0, 0]);
  const empty = C.plan(blank(), TODAY);
  assert.deepStrictEqual([empty.nights, empty.night, empty.sorted, empty.busiest, empty.short], [[], '', false, null, 0]);
  for (const k of ['nights', 'rooms', 'clashes', 'jobs', 'places']) assert.ok(!(k in house()), `${k} is stored`);
  // Never more than 45 nights drawn, however far apart two stays are.
  const far = apply(house(), { t: 'guest', id: GID(8), guest: { name: 'Far', from: '2027-06-01', to: '2027-06-03' } });
  assert.strictEqual(C.plan(far, TODAY).nights.length, 45);
});

test('the sheets: make a bed up before its first guest; change it when someone new arrives after someone else has gone - and not when they join someone still in it', () => {
  const jobs = (d) => C.plan(d, TODAY).jobs.map((j) => [j.d, j.kind, j.bed.name, C.names(j.for), j.after ? C.names(j.after) : null]);
  assert.deepStrictEqual(jobs(house()), [['2026-12-23', 'make', 'Double bed', 'Ana and Tom', null], ['2026-12-27', 'change', 'Double bed', 'Gus', 'Ana and Tom']]);
  // Bea joined a bed that was already made: no job for her.
  let d = apply(house(), { t: 'place', id: GID(3), bed: BID(2) });
  d = apply(d, { t: 'place', id: GID(5), bed: BID(2) });
  // The sofa: Bea and Ivy arrive together on the 24th; nobody follows.
  assert.deepStrictEqual(jobs(d).filter((j) => j[2] === 'Sofa'), [['2026-12-24', 'make', 'Sofa', 'Bea and Ivy', null]]);
  // A gap of days between guests is still a change, after the last to leave.
  d = apply(d, { t: 'guest', id: GID(6), guest: { name: 'Kit', from: '2026-12-30', to: '2026-12-31', bed: BID(2) } });
  assert.deepStrictEqual(jobs(d).filter((j) => j[2] === 'Sofa')[1], ['2026-12-30', 'change', 'Sofa', 'Kit', 'Bea']);
  assert.deepStrictEqual(jobs(blank()), []);
});

test('the plan in words, for the family chat: every bed with someone in it, their days, and who has no bed yet', () => {
  assert.deepStrictEqual(C.sayText(house(), TODAY).split('\n'), [
    'Our house: who sleeps where',
    'Double bed · Spare room: Ana (Dec 23 - Dec 27), Tom (Dec 23 - Dec 27), Bea (Dec 24 - Dec 26), Gus (Dec 27 - Dec 29)',
    'No bed yet: Ivy',
  ]);
  assert.strictEqual(C.sayText(blank(), TODAY), 'Our house: who sleeps where\nNobody is on the plan yet.');
});

test('what the page is sent: the plan and its version - never the link key; a plan on a link is kept 60 days after its last change; a document someone damaged is still readable, and a person in a bed that has gone has no bed', () => {
  const v = C.view({ ...house(), id: G.newListId(), share: G.newKey(), v: 7, createdAt: 'x', updatedAt: 'y' });
  assert.deepStrictEqual(Object.keys(v).sort(), ['beds', 'guests', 'id', 't', 'title']);
  assert.strictEqual(v.t, '7');
  assert.ok(!JSON.stringify(v).includes('share'));
  assert.deepStrictEqual(Object.keys(v.guests[GID(1)]).sort(), ['at', 'bed', 'from', 'name', 'to']);
  const broken = C.view({ title: 5, beds: { [BID(1)]: { name: 'Bed', sleeps: 2 } }, guests: { nope: ANA, [GID(1)]: { ...ANA, to: ANA.from }, [GID(2)]: { ...ANA, bed: BID(9) }, [GID(3)]: null, [GID(4)]: { ...ANA, name: '' } }, v: 'x' });
  assert.deepStrictEqual([broken.title, Object.keys(broken.guests), broken.guests[GID(2)].bed, broken.t], ['Our house', [GID(2)], '', '0']);
  assert.ok(!C.expired({ updatedAt: new Date(NOW - 60 * DAY).toISOString() }, NOW));
  assert.ok(C.expired({ updatedAt: new Date(NOW - 60 * DAY - 1).toISOString() }, NOW));
  assert.ok(C.expired({}, NOW) && C.expired({ updatedAt: 'never' }, NOW));
});

test('putting a plan a phone already holds on a link: its name, beds and people are cleaned on the way in, and nothing else posted is read; a stay already under way keeps its days', () => {
  const held = C.view(house());
  const d = C.cleanList({ ...held, share: 'x', v: 9, id: 'mine', owner: 'me' }, TODAY, NOW);
  assert.deepStrictEqual(Object.keys(d).sort(), ['beds', 'guests', 'title']);
  assert.deepStrictEqual([Object.keys(d.beds).length, Object.keys(d.guests).length, d.guests[GID(1)].bed, d.guests[GID(5)].bed], [2, 5, BID(1), '']);
  const old = C.cleanList({ guests: { [GID(1)]: { name: 'Ana', from: '2026-09-01', to: '2026-09-04', bed: BID(4) } } }, TODAY, NOW);
  assert.deepStrictEqual([old.guests[GID(1)].from, old.guests[GID(1)].bed], ['2026-09-01', ''], 'kept its days; a bed that is not in the plan is no bed');
  assert.deepStrictEqual(C.cleanList({}, TODAY, NOW), { title: 'Our house', beds: {}, guests: {} });
  throwsWith(() => C.cleanList({ beds: { nope: DOUBLE } }, TODAY, NOW), 400);
  throwsWith(() => C.cleanList({ guests: { [BID(1)]: ANA } }, TODAY, NOW), 400);
  throwsWith(() => C.cleanList({ guests: { [GID(1)]: { ...ANA, to: 'x' } } }, TODAY, NOW), 400);
  throwsWith(() => C.cleanList({ guests: { [GID(1)]: { ...ANA, to: '2027-06-01' } } }, TODAY, NOW), 400);
  throwsWith(() => C.cleanList({ guests: { [GID(1)]: { ...ANA, name: '<b>' } } }, TODAY, NOW), 400);
  throwsWith(() => C.cleanList({ beds: { [BID(1)]: { ...DOUBLE, sleeps: 9 } } }, TODAY, NOW), 400);
  throwsWith(() => C.cleanList({ title: `x${AT}y.example` }, TODAY, NOW), 400);
  throwsWith(() => C.cleanList({ beds: Object.fromEntries(Array.from({ length: 31 }, (_, i) => [BID(i), DOUBLE])) }, TODAY, NOW), 400, /30 beds/);
  throwsWith(() => C.cleanList({ guests: Object.fromEntries(Array.from({ length: 61 }, (_, i) => [GID(i), ANA])) }, TODAY, NOW), 400, /60 people/);
});

test('no clock and no dice in the rules: "now", today and every id are handed in', () => {
  const src = read('public/bunked-core.js').replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.ok(!/Date\.now|Math\.random|new Date\(\)|crypto|performance\.now/.test(src));
  const a = C.act(blank(), { t: 'bed', id: BID(1), bed: DOUBLE }, { now: 5, today: TODAY });
  assert.strictEqual(a.set[`beds.${BID(1)}`].at, 5);
  const h = house();
  assert.deepStrictEqual(C.plan(h, TODAY), C.plan(h, TODAY));
});

test('the example: built by the same rules with no dice, every name clean; nine people and five places to sleep, with one bed double-booked, one person with nowhere and one place short - so there is something to fix', () => {
  const d = D.make(TODAY);
  assert.deepStrictEqual(D.make(TODAY), d, 'the same day draws the same example');
  assert.strictEqual(C.cleanList(C.view(d), TODAY, NOW).title, 'Christmas at ours');
  for (const b of Object.values(d.beds)) assert.deepStrictEqual(C.cleanBed(b, b.at), b);
  for (const g of Object.values(d.guests)) assert.deepStrictEqual(C.cleanGuest(g, g.at, TODAY), g);
  const p = C.plan(d, TODAY);
  assert.deepStrictEqual([p.beds.length, p.guests.length, p.places, p.nights.length, p.nights[0].d], [5, 9, 7, 7, '2026-12-23']);
  assert.deepStrictEqual([p.clashes.map((c) => c.bed.name), p.unplaced.map((g) => g.name), p.busiest.count, p.short, p.sorted], [['Sofa bed'], ['Nell'], 8, 1, false]);
  assert.ok(p.jobs.some((j) => j.kind === 'change' && j.bed.name === 'Double bed' && C.names(j.after) === 'Grandma Jo and Grandpa Ray'));
  // Out of season it starts two days from the day it is opened.
  assert.strictEqual(C.plan(D.make('2027-07-01'), '2027-07-01').nights[0].d, '2027-07-03');
  assert.strictEqual(C.plan(D.make('2026-12-26'), '2026-12-26').nights[0].d, '2026-12-23', 'still showing over Christmas itself');
  assert.ok(C.cleanList(C.view(D.make('2027-07-01')), '2027-07-01', NOW));
  assert.ok(!/Math\.random|Date\.now|new Date\(\)/.test(read('public/demo.js')));
});

test('every text colour holds 4.5:1 on its surface in both themes; the lab card’s two colours hold white text, stand 20+ in CIE Lab from the cards that demand it and are the farthest left from every other card (13.5+: the last two that are) and its emoji is on no other card - drop #95 on 2026-12-18; 44px targets; motion only when asked for; no gradients', () => {
  const css = read('public/app.css');
  const tokens = (block) => Object.fromEntries([...block.matchAll(/--([a-z0-9-]+):\s*(#[0-9a-f]{6})/gi)].map((m) => [m[1], m[2].toLowerCase()]));
  const light = tokens(css.slice(css.indexOf(':root {'), css.indexOf('@media (prefers-color-scheme: dark)')));
  const darkBlock = css.slice(css.indexOf(':root[data-theme="dark"]'));
  const dark = tokens(darkBlock.slice(0, darkBlock.indexOf('}')));
  assert.deepStrictEqual(tokens(css.slice(css.indexOf('@media (prefers-color-scheme: dark)'), css.indexOf(':root[data-theme="dark"]'))), dark, 'both dark blocks agree');
  assert.deepStrictEqual([light.bg, dark.bg, light.accent, dark.accent, light.link], ['#ffffff', '#000000', '#9e6a4c', '#e6b99f', '#7d4c31']);
  for (const [name, t] of [['light', light], ['dark', dark]]) {
    const ok = (fg, bg, min) => assert.ok(ratio(t[fg], t[bg]) >= (min || 4.5), `${name} ${fg} on ${bg}: ${ratio(t[fg], t[bg]).toFixed(2)}`);
    for (const fg of ['text', 'muted', 'link']) for (const bg of ['bg', 'card2', 'sheet']) ok(fg, bg);
    ok('accent-ink', 'accent'); ok('link', 'accent-bg'); ok('text', 'accent-bg'); ok('bg', 'text');
    for (const k of ['good', 'warn', 'bad']) { ok(k, `${k}-bg`); ok(k, 'bg'); ok(k, 'sheet'); }
    // The brand dot, a border and the underline are shapes, not text: 3:1.
    ok('brand', 'bg', 3); ok('accent', 'bg', 3); ok('line2', 'bg', 1.3);
  }
  const LAB = require('../../../lab');
  const lab = LAB.get('bunked');
  assert.ok(lab, 'Bunked is in lab.js');
  assert.deepStrictEqual([lab.dropped, lab.status, lab.onAsk, LAB.APPS.indexOf(lab) + 1], ['2026-12-18', 'testing', undefined, 95]);
  assert.deepStrictEqual([lab.color, lab.color2, light.brand], ['#9e6a4c', '#567e74', '#9e6a4c']);
  assert.ok(ratio('#ffffff', lab.color) >= 4.5 && ratio('#ffffff', lab.color2) >= 4.5, 'the lab card colours hold white text');
  // 20+ from each card whose own test demands 20 of every other card, and
  // 13.5+ from every other card that existed when Bunked dropped: the
  // rule's 14 can no longer be met, so these are the farthest there were.
  // A later card answers for its own distance.
  const STRICT = ['snug', 'ladle', 'spotted', 'reset', 'trek', 'stars', 'punch', 'arrivals', 'baste', 'doorbuster'];
  const mineAt = LAB.APPS.indexOf(lab);
  const VS = String.fromCharCode(0xFE0F);
  LAB.APPS.forEach((a, i) => {
    if (a.slug === 'bunked') return;
    assert.notStrictEqual(a.emoji.split(VS).join(''), lab.emoji.split(VS).join(''), `${a.slug} has the same emoji`);
    if (i > mineAt) return;
    const min = STRICT.includes(a.slug) ? 20 : 13.5;
    for (const c of [a.color, a.color2]) for (const mine of [lab.color, lab.color2]) assert.ok(labDist(mine, c) >= min, `${mine} is ${labDist(mine, c).toFixed(1)} from ${a.slug}'s ${c}`);
  });
  // What the comment in lab.js says was measured.
  assert.ok([LAB.get('cutoff').color, LAB.get('cutoff').color2].some((c) => labDist(lab.color, c).toFixed(2) === '13.71'));
  assert.ok([LAB.get('boxed').color, LAB.get('boxed').color2].some((c) => labDist(lab.color2, c).toFixed(2) === '13.61'));
  assert.deepStrictEqual([ratio('#ffffff', lab.color).toFixed(2), ratio('#ffffff', lab.color2).toFixed(2)], ['4.55', '4.53']);
  assert.strictEqual(lab.features.length, 4);
  assert.ok(read('public/icon.svg').includes(lab.color));
  // Targets.
  assert.match(css, /\.btn \{[^}]*min-height: 48px/); assert.match(css, /\.btn\.small \{[^}]*min-height: 44px/);
  assert.match(css, /\.tabbar button \{[^}]*min-height: 48px/); assert.match(css, /\.input \{[^}]*min-height: 48px/);
  assert.match(css, /\.link-btn \{[^}]*min-height: 44px/); assert.match(css, /\.gbtn \{[^}]*min-height: 44px/);
  assert.match(css, /\.nbtn \{[^}]*min-height: 52px/); assert.match(css, /\.item \{[^}]*min-height: 56px/);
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
  for (const f of ['public/app.css', 'public/app.js', 'public/index.html', 'public/bunked-core.js', 'public/demo.js', 'public/manifest.webmanifest', 'public/icon.svg', 'server.js', 'lib/lists.js', 'lib/store.js', 'package.json']) assert.ok(!/returnable|\bshops?\b|\btills?\b|receipt|refund|\bpolicy\b|7a008c|\.tally|\.logit|\.pick\b|400 days/i.test(read(f).replace(/Referrer-Policy|Content-Security-Policy/g, '')), `${f} still talks about the app it was built from`);
});

test('the page’s promises: no inline script, handler or style attribute anywhere; every script and style is this app’s own and relative; the verify banner is wired; the link’s key travels in a header and leaves the address bar; every name is escaped; every button the page draws has a handler, every form a reader, and every action it sends has a rule', () => {
  const html = read('public/index.html');
  assert.ok(!/<script(?![^>]*\bsrc=)/i.test(html), 'an inline script');
  assert.ok(!/\son[a-z]+\s*=/i.test(html) && !/\sstyle\s*=/i.test(html) && !/<style/i.test(html));
  const srcs = [...html.matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]);
  assert.deepStrictEqual(srcs, ['bunked-core.js', 'demo.js', 'verify-banner.js', 'app.js']);
  assert.ok(html.includes('<script src="verify-banner.js" data-mount="api/auth" defer></script>'));
  for (const m of html.replace(/<!-- lab:og[\s\S]*?\/lab:og -->/, '').matchAll(/(?:href|src)="([^"]+)"/g)) assert.ok(!/^(https?:)?\/\//.test(m[1]) && !m[1].startsWith('/'), `${m[1]} is not relative`);
  for (const f of [...srcs, 'app.css', 'icon.svg', 'manifest.webmanifest']) assert.ok(fs.existsSync(path.join(ROOT, 'public', f)), `${f} does not exist`);
  const js = read('public/app.js');
  assert.ok(!/style\s*=|\.style\.|setAttribute\('style|\son[a-z]+=|<script/i.test(js), 'the page writes a style or a handler');
  assert.ok(!/geolocation|getUserMedia|Notification|navigator\.contacts|eval\(|new Function|MediaRecorder|document\.cookie/.test(js));
  assert.ok(js.includes("const BASE = location.pathname.replace(/[^/]*$/, '');") && js.includes('fetch(BASE + url'));
  assert.ok(!/fetch\(['"]\//.test(js), 'a URL that is not relative to BASE');
  assert.ok(js.includes("headers['X-Bunked-Link'] = state.share.key"));
  assert.ok(js.indexOf("history.replaceState(null, '', location.pathname + location.search);") < js.indexOf('await takeLink(link);'));
  assert.ok(!/api\/l\/[^`'"]*\.key/.test(js), 'the key is never put in a URL the server sees');
  // Everything drawn from the plan is escaped.
  for (const raw of ['${g.name}<', '>${g.name}', '${b.name}<', '>${b.name}', '${b.room}', '${r.name}<', '>${state.doc.title}<', '${state.doc.title} ·', '${Core.bedLabel(b)}', '${Core.bedLabel(j.bed)}', '${Core.bedLabel(c.bed)}', '${Core.names(', '${Core.stayWords(g)}', '${p.nightWords}', '${n.short}<', '${k.name}<']) assert.ok(!js.includes(raw), `${raw} is drawn unescaped`);
  // An answer that arrives after the page moved on (the example opened) is dropped.
  assert.strictEqual((js.match(/if \(state\.share !== sh\) return/g) || []).length, 4);
  // Every data-act the page writes has a handler, and every handler is used.
  const acts = new Set([...(html + js).matchAll(/data-act="([a-z-]+)"/g)].map((m) => m[1]));
  const block = js.slice(js.indexOf('const acts = {'), js.indexOf("document.addEventListener('click'"));
  const handled = new Set([...block.matchAll(/^ {4}(?:async )?'?([a-z-]+)'?\(/gm)].map((m) => m[1]));
  assert.ok(acts.size >= 20, String(acts.size));
  for (const a of acts) assert.ok(handled.has(a), `nothing handles data-act="${a}"`);
  for (const a of handled) assert.ok(acts.has(a), `a handler nothing calls: ${a}`);
  const forms = new Set([...js.matchAll(/data-form="([a-z]+)"/g)].map((m) => m[1]));
  assert.deepStrictEqual([...forms].sort(), ['bed', 'details', 'guest']);
  assert.ok(js.includes('const forms = { bed: submitBed, guest: submitGuest, details: submitDetails };'));
  // Every action the page sends is one the door knows. `place` is the door's
  // own (one field, for a client that only moves someone); the page sends
  // the whole person.
  const core = read('public/bunked-core.js');
  const sent = new Set([...js.matchAll(/\{ t: '([a-z]+)'/g)].map((m) => m[1]));
  assert.deepStrictEqual([...sent].sort(), ['bed', 'details', 'guest', 'unbed', 'unguest']);
  for (const t of sent) assert.ok(core.includes(`a.t === '${t}'`), `no rule for ${t}`);
  assert.deepStrictEqual((core.match(/a\.t === '[a-z]+'/g) || []).length, sent.size + 1);
  const tabs = [...html.matchAll(/data-act="tab" data-tab="([a-z]+)"/g)].map((m) => m[1]);
  assert.deepStrictEqual(tabs, ['nights', 'people', 'beds', 'more', 'nights', 'people', 'beds', 'more']);
  assert.ok(js.includes("state.tab === 'people' ? peoplePage(p) : state.tab === 'beds' ? bedsPage(p) : state.tab === 'more' ? morePage() : nightsPage(p)"));
  // Every class the page writes for this app exists in the stylesheet.
  const css = read('public/app.css');
  for (const c of ['stand', 'ok', 'warn', 'fixes', 'nights', 'nbtn', 'nd', 'nc', 'room', 'bedrow', 'over', 'bedname', 'who', 'loose', 'when', 'gbtn', 'picks', 'chip', 's-wait', 'linkbox', 'pre', 'ribbon', 'steps', 'hero', 'lede', 'empty', 'addbar', 'two', 'field', 'input', 'sheet', 'toast', 'tabbar', 'topnav', 'section-title', 'g-head', 'btn-row', 'danger', 'ghost', 'block', 'close', 'err', 'tag', 'num', 'mt16', 'mb0', 'first', 'item', 'grow', 'hint', 'list', 'small', 'muted', 'card', 'link-btn']) assert.ok(new RegExp(`\\.${c}[ .{:,\\[>+]`).test(css), `.${c} has no style`);
  assert.ok(js.includes('role="group" aria-label="Night"') && js.includes('aria-pressed="${n.d === p.night}"'));
  assert.ok(js.includes("document.visibilityState === 'visible' && !sheetOpen()) refresh(true); }, 10000);"));
  const man = JSON.parse(read('public/manifest.webmanifest'));
  assert.deepStrictEqual([man.start_url, man.name], ['./', 'Bunked']);
});

test('the copy and the switches: no model is called and none is claimed; the page says what is kept and that a link lets its holder change the plan; first names only; the memory switch is refused on Cloud Run; the notes carry no address or session link', () => {
  const pkg = JSON.parse(read('package.json'));
  assert.deepStrictEqual(Object.keys(pkg.dependencies).sort(), ['@google-cloud/firestore', '@simplewebauthn/server', 'express']);
  assert.ok(pkg.scripts.test.includes('REQUIRE_VERIFIED_FOR_FREE_AI=0') && pkg.scripts.test.includes('BUNKED_MEMORY=1'));
  const server = read('server.js');
  assert.ok(!/anthropic|claude|openai|messages\.create|FAKE_AI/i.test(server.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '')), 'the server has no model client');
  assert.ok(!/requireBudget|recordUsage/.test(server));
  const page = read('public/app.js') + read('public/index.html');
  assert.ok(page.includes('Free, no sign-in, no AI.') && page.includes('No email, no account, no AI, and nothing about who opened it.'));
  assert.ok(!/\bAI-powered|smart suggestions|we use AI|powered by|guaranteed/i.test(page));
  assert.ok(page.includes('First names only.') && page.includes('<span>First name</span>'));
  assert.ok(page.includes('Anyone with it can read the plan and change it.'));
  assert.ok(page.includes('deleted 60 days after it was last changed') && page.includes('Until you put it on a link, all of it stays on this phone.'));
  assert.strictEqual(C.LIMITS.keepDays, 60);
  const store = read('lib/store.js');
  assert.ok(store.includes("if (MEMORY && process.env.K_SERVICE)") && store.includes("process.env.BUNKED_COLLECTION_PREFIX"));
  const md = read('CLAUDE.md');
  for (const need of ['No model', '60 days', 'X-Bunked-Link', 'Not built, on purpose', 'everyday', 'First names', 'the day they go', 'Seated', 'Arrivals']) assert.ok(md.includes(need), `CLAUDE.md does not mention ${need}`);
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
// The server stands on the evening of Friday, December 18, 2026.
let tick = 0;
clock.now = () => NOW + (++tick);
const GONE = 'This plan isn’t here any more. It may have been deleted, or the link was switched off.';
const H = 'X-Bunked-Link';
const LIST = (over) => ({ title: 'Christmas at ours', beds: { [BID(1)]: DOUBLE, [BID(2)]: SOFA }, guests: { [GID(1)]: ANA, [GID(2)]: TOM }, ...(over || {}) });
/** A phone puts its plan on a link; `open` is any phone that holds the link. */
async function share(over, c) {
  c = c || client();
  const r = await c('POST', '/api/lists', LIST(over));
  assert.strictEqual(r.status, 200, r.text);
  const sw = { id: r.data.id, key: r.data.key, g: r.data.g };
  sw.open = (phone) => {
    const p = phone || client();
    const h = { [H]: sw.key };
    return { c: p, get: (q) => p('GET', `/api/l/${sw.id}${q || ''}`, undefined, h), act: (action) => p('POST', `/api/l/${sw.id}/act`, { action }, h), del: () => p('DELETE', `/api/l/${sw.id}`, undefined, h) };
  };
  return sw;
}
const DOC_KEYS = ['beds', 'createdAt', 'guests', 'id', 'share', 'title', 'updatedAt', 'v'];
const BEA = { name: 'Bea', from: '2026-12-24', to: '2026-12-26', bed: BID(2) };

test('signed out: the page, its headers and the health check answer; nothing needs an account; an unknown API path is a JSON 404', async () => {
  const c = client();
  const page = await c('GET', '/');
  assert.strictEqual(page.status, 200);
  assert.ok(page.text.includes('<title>Bunked'));
  assert.strictEqual(page.headers.get('content-security-policy'), "script-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'self' https://strongtechnicalconsulting.com https://www.strongtechnicalconsulting.com");
  assert.strictEqual(page.headers.get('x-content-type-options'), 'nosniff');
  assert.strictEqual(page.headers.get('referrer-policy'), 'no-referrer');
  assert.strictEqual(page.headers.get('x-powered-by'), null);
  for (const f of ['app.js', 'app.css', 'bunked-core.js', 'demo.js', 'verify-banner.js', 'icon.svg', 'manifest.webmanifest']) assert.strictEqual((await c('GET', `/${f}`)).status, 200, f);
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
  assert.strictEqual((await c('POST', '/api/lists', LIST(), { 'Sec-Fetch-Site': 'same-origin', Origin: base.replace(/\/bunked$/, '') })).status, 200);
  const sw = await share();
  assert.strictEqual((await client()('DELETE', `/api/l/${sw.id}`, undefined, { [H]: sw.key, 'Sec-Fetch-Site': 'cross-site' })).status, 403);
  assert.strictEqual((await sw.open().get()).status, 200);
});

test('putting a plan on a link: no account; the phone sends what it holds and is answered once with the id and key; what is stored is the cleaned plan and nothing else that was posted; a full house fits in one request', async () => {
  const c = client();
  const r = await c('POST', '/api/lists', { ...LIST(), share: 'A'.repeat(22), v: 50, id: 'mine', createdAt: 'x', host: { name: 'x' }, guests: { [GID(1)]: { ...ANA, phone: 'x', surname: 'Y' } } });
  assert.strictEqual(r.status, 200, r.text);
  assert.ok(C.isListId(r.data.id) && C.isKey(r.data.key) && r.data.key !== 'A'.repeat(22));
  assert.strictEqual(r.headers.get('cache-control'), 'no-store');
  assert.strictEqual(r.headers.get('x-robots-tag'), 'noindex, nofollow');
  assert.deepStrictEqual(Object.keys(r.data.g).sort(), ['beds', 'guests', 'id', 't', 'title']);
  const doc = await store.get('lists', r.data.id);
  assert.deepStrictEqual(Object.keys(doc).sort(), DOC_KEYS);
  assert.deepStrictEqual(Object.keys(doc.guests[GID(1)]).sort(), ['at', 'bed', 'from', 'name', 'to']);
  assert.strictEqual(r.set.length, 0, 'no cookie is set: the link is the only key');
  const e = await client()('POST', '/api/lists', {});
  assert.deepStrictEqual([e.status, e.data.g.title, Object.keys(e.data.g.beds).length, Object.keys(e.data.g.guests).length], [200, 'Our house', 0, 0]);
  const demo = await client()('POST', '/api/lists', C.view(D.make(TODAY)));
  assert.deepStrictEqual([demo.status, Object.keys(demo.data.g.beds).length, Object.keys(demo.data.g.guests).length], [200, 5, 9]);
  const beds = {}, guests = {};
  for (let i = 0; i < 30; i++) beds[BID(i)] = { name: 'A bed with a longish name here', room: 'A room with a long name', sleeps: 4 };
  for (let i = 0; i < 60; i++) guests[GID(i)] = { name: 'A twenty-four char name', from: '2026-12-23', to: '2027-01-20', bed: BID(i % 30) };
  const max = await client()('POST', '/api/lists', { title: 'x'.repeat(60), beds, guests });
  assert.deepStrictEqual([max.status, Object.keys(max.data.g.beds).length, Object.keys(max.data.g.guests).length], [200, 30, 60]);
  const bad = await client()('POST', '/api/lists', LIST({ title: `mail me ${['x', 'example.com'].join(AT)}` }));
  assert.deepStrictEqual([bad.status, /email/.test(bad.data.error)], [400, true]);
  assert.strictEqual((await client()('POST', '/api/lists', LIST({ beds: { [BID(1)]: { ...DOUBLE, sleeps: 2.5 } } }))).status, 400);
  assert.strictEqual((await client()('POST', '/api/lists', LIST({ guests: { [GID(1)]: { ...ANA, to: ANA.from } } }))).status, 400);
});

test('two phones, one plan: the second opens the link, both add and move people, each sees the other’s on its next read; "since" answers "same" when nothing moved; "today" is the server’s day', async () => {
  const sw = await share();
  const a = sw.open(), b = sw.open();
  const first = await b.get();
  assert.deepStrictEqual([first.status, Object.keys(first.data.g.guests).length, first.data.g.t], [200, 2, '1']);
  assert.deepStrictEqual((await b.get('?since=1')).data, { same: true, t: '1' });
  const add = await b.act({ t: 'guest', id: GID(3), guest: BEA });
  assert.deepStrictEqual([add.status, add.data.g.guests[GID(3)].bed, add.data.g.t], [200, BID(2), '2']);
  assert.strictEqual((await a.act({ t: 'bed', id: BID(3), bed: { name: 'Air mattress', room: 'Study', sleeps: 1 } })).data.g.beds[BID(3)].room, 'Study');
  const seen = await b.get('?since=2');
  assert.deepStrictEqual([Object.keys(seen.data.g.guests).length, Object.keys(seen.data.g.beds).length, seen.data.g.t], [3, 3, '3']);
  // The same taps again change nothing and the version stays.
  assert.strictEqual((await b.act({ t: 'guest', id: GID(3), guest: BEA })).data.g.t, '3');
  assert.strictEqual((await a.act({ t: 'place', id: GID(3), bed: BID(2) })).data.g.t, '3');
  assert.strictEqual((await a.act({ t: 'place', id: GID(3), bed: BID(3) })).data.g.guests[GID(3)].bed, BID(3));
  // The sofa goes while someone was being put in it elsewhere: nobody is left pointing at it.
  await b.act({ t: 'place', id: GID(3), bed: BID(2) });
  const out = await a.act({ t: 'unbed', id: BID(2) });
  assert.deepStrictEqual([out.data.g.beds[BID(2)], out.data.g.guests[GID(3)].bed], [undefined, '']);
  assert.strictEqual((await b.act({ t: 'place', id: GID(3), bed: BID(2) })).status, 400, 'a bed that has gone takes nobody');
  assert.strictEqual((await b.act({ t: 'details', title: 'New Year at ours' })).data.g.title, 'New Year at ours');
  const p = C.plan((await a.get()).data.g, TODAY);
  assert.deepStrictEqual([p.guests.length, p.unplaced.map((g) => g.name), p.places], [3, ['Bea'], 3]);
  // Days are checked against the server's day, whatever the phone's clock says.
  const past = await a.act({ t: 'guest', id: GID(9), guest: { name: 'Old', from: '2026-10-01', to: '2026-10-03' } });
  assert.deepStrictEqual([past.status, past.data.error], [400, 'Pick a day within the next year or so.']);
  assert.strictEqual((await a.act({ t: 'unguest', id: GID(1) })).data.g.guests[GID(1)], undefined);
  assert.strictEqual((await a.act({ t: 'place', id: GID(1), bed: BID(1) })).status, 404);
  assert.strictEqual((await a.act({ t: 'nope' })).status, 400);
  assert.strictEqual((await a.act(undefined)).status, 400);
});

test('many taps at once: twenty phones each add a person at the same moment and all twenty are on the plan; the same person sent twenty times is on once', async () => {
  const sw = await share();
  const adds = await Promise.all(Array.from({ length: 20 }, (_, i) => sw.open().act({ t: 'guest', id: GID(100 + i), guest: { ...BEA, name: `Guest ${i}` } })));
  assert.ok(adds.every((r) => r.status === 200), adds.map((r) => r.status).join());
  const g = (await sw.open().get()).data.g;
  assert.deepStrictEqual([Object.keys(g.guests).length, g.t], [22, '21']);
  const same = await Promise.all(Array.from({ length: 20 }, () => sw.open().act({ t: 'guest', id: GID(500), guest: BEA })));
  assert.ok(same.every((r) => r.status === 200));
  const g2 = (await sw.open().get()).data.g;
  assert.deepStrictEqual([Object.keys(g2.guests).length, g2.t], [23, '22'], 'one write, not twenty');
  // Without the queue the same adds lose rows - the queue is what keeps them.
  const lid = G.newListId();
  await store.set('lists', lid, { guests: {}, v: 1 });
  await Promise.all([1, 2, 3].map((i) => store._unsafeUpdate('lists', lid, (cur) => ({ ...cur, guests: { ...cur.guests, [GID(i)]: 1 } }))));
  assert.ok(Object.keys((await store.get('lists', lid)).guests).length < 3);
});

test('the same 404, word for word, for an id that never was, a malformed one, a wrong key, no key and a plan that was deleted - on every route', async () => {
  const sw = await share();
  const other = await share();
  const c = client();
  const tries = [
    ['GET', `/api/l/${G.newListId()}`, { [H]: sw.key }],
    ['GET', '/api/l/short', { [H]: sw.key }],
    ['GET', `/api/l/${sw.id}`, { [H]: other.key }],
    ['GET', `/api/l/${sw.id}`, {}],
    ['GET', `/api/l/${sw.id}`, { [H]: 'x' }],
    ['GET', `/api/l/${sw.id}?key=${sw.key}`, {}], // the key in the address opens nothing
    ['POST', `/api/l/${sw.id}/act`, { [H]: other.key }],
    ['DELETE', `/api/l/${sw.id}`, { [H]: other.key }],
    ['DELETE', `/api/l/${G.newListId()}`, { [H]: sw.key }],
  ];
  for (const [m, p, h] of tries) {
    const r = await c(m, p, m === 'POST' ? { action: { t: 'unguest', id: GID(1) } } : undefined, h);
    assert.deepStrictEqual([r.status, r.data], [404, { error: GONE, code: 'gone' }], `${m} ${p}`);
  }
  assert.strictEqual(Object.keys((await sw.open().get()).data.g.guests).length, 2, 'nothing was changed by any of it');
  const a = sw.open(), b = sw.open();
  assert.deepStrictEqual((await a.del()).data, { ok: true });
  assert.deepStrictEqual((await b.get()).data, { error: GONE, code: 'gone' });
  assert.deepStrictEqual((await b.act({ t: 'unguest', id: GID(1) })).data, { error: GONE, code: 'gone' });
  assert.strictEqual(await store.get('lists', sw.id), null);
  assert.strictEqual((await other.open().get()).status, 200);
});

test('a plan on a link is deleted by the read that finds it 60 days after its last change, and a change starts the 60 days again', async () => {
  const sw = await share();
  const p = sw.open();
  const real = clock.now;
  try {
    clock.now = () => NOW + 59 * DAY;
    assert.strictEqual((await p.get()).status, 200);
    assert.strictEqual((await p.act({ t: 'details', title: 'Still here' })).status, 200);
    clock.now = () => NOW + 118 * DAY;
    assert.strictEqual((await p.get()).status, 200, 'kept: it changed on day 59');
    clock.now = () => NOW + 120 * DAY;
    assert.deepStrictEqual((await p.get()).data, { error: GONE, code: 'gone' });
    assert.strictEqual(await store.get('lists', sw.id), null, 'and it is really gone');
  } finally { clock.now = real; }
});

test('the limiters: ten shared plans an hour from one address; thirty distinct wrong ids or keys and an address waits, even with the right one - while the same dead link asked for again and again is not guessing', async () => {
  const c = client('203.0.113.9');
  for (let i = 0; i < LIMITS.listsPerIp; i++) assert.strictEqual((await c('POST', '/api/lists', {})).status, 200);
  const over = await c('POST', '/api/lists', {});
  assert.deepStrictEqual([over.status, /10 shared lists/.test(over.data.error)], [429, true]);
  assert.strictEqual((await client('203.0.113.10')('POST', '/api/lists', {})).status, 200, 'another address is not held up');
  const sw = await share();
  const dead = G.newListId();
  const patient = client('203.0.113.20');
  for (let i = 0; i < 40; i++) assert.strictEqual((await patient('GET', `/api/l/${dead}`, undefined, { [H]: sw.key })).status, 404);
  assert.strictEqual((await patient('GET', `/api/l/${sw.id}`, undefined, { [H]: sw.key })).status, 200);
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
    const tries = [{ t: 'guest', id: GID(9), guest: { ...BEA, name: text } }, { t: 'bed', id: BID(9), bed: { ...DOUBLE, name: text } }, { t: 'bed', id: BID(9), bed: { ...DOUBLE, room: text } }, { t: 'details', title: text }];
    for (const action of tries) {
      const r = await p.act(action);
      assert.strictEqual(r.status, 400, `${action.t}: ${text}`);
      assert.ok(!r.text.includes('<script>'));
    }
  }
  for (const id of ['__proto__', 'constructor', 'beds', 'guests', `${GID(1)}.bed`, '', null, 5, { a: 1 }]) {
    assert.strictEqual((await p.act({ t: 'guest', id, guest: BEA })).status, 400);
    assert.strictEqual((await p.act({ t: 'bed', id, bed: DOUBLE })).status, 400);
    assert.strictEqual((await p.act({ t: 'unguest', id })).status, 200);
    assert.strictEqual((await p.act({ t: 'unbed', id })).status, 200);
    assert.strictEqual((await p.act({ t: 'place', id, bed: BID(1) })).status, 404);
    assert.strictEqual((await p.act({ t: 'place', id: GID(1), bed: id === '' || id === null ? 'zz' : id })).status, 400);
  }
  for (const sleeps of [-5, 0, 1e9, 'two', null, 1.5, { a: 1 }, [2]]) assert.strictEqual((await p.act({ t: 'bed', id: BID(9), bed: { ...DOUBLE, sleeps } })).status, 400, String(sleeps));
  const g = (await p.get()).data.g;
  assert.deepStrictEqual([Object.keys(g.guests).sort(), Object.keys(g.beds).sort(), g.guests[GID(1)].bed, g.title, g.t], [[GID(1), GID(2)], [BID(1), BID(2)], BID(1), 'Christmas at ours', '1']);
  assert.strictEqual(({}).polluted, undefined);
  const real = store.transactKeys;
  store.transactKeys = async () => { throw new Error('secret detail at /srv/app'); };
  const quiet = console.error; console.error = () => {};
  try {
    const r = await p.act({ t: 'unguest', id: GID(1) });
    assert.deepStrictEqual([r.status, r.data], [500, { error: 'Could not save that.' }]);
  } finally { store.transactKeys = real; console.error = quiet; }
});

test('the shared account is mounted like every lab app’s - and nothing in Bunked asks for it or spends from it', async () => {
  const c = client();
  const r = await c('POST', '/api/auth/register', { email: ['wren', 'example.com'].join(AT), password: 'a long enough password' });
  assert.strictEqual(r.status, 200, r.text);
  assert.strictEqual((await c('GET', '/api/auth/me')).data.signedIn, true);
  const sw = await share(undefined, c);
  assert.strictEqual((await c('GET', `/api/l/${sw.id}`)).status, 404, 'being signed in opens nothing');
  assert.strictEqual((await sw.open().get()).status, 200);
  assert.ok(identityStore);
});

test('what the store holds: plans on a link and nothing else - beds, first names, days and the link key; no surname, no address of any kind, no account id, no cookie', async () => {
  const c = client();
  await c('POST', '/api/auth/register', { email: ['ivo', 'example.com'].join(AT), password: 'a long enough password' });
  const sw = await share(undefined, c);
  await sw.open(c).act({ t: 'guest', id: GID(3), guest: { ...BEA, surname: 'Quill', diet: 'x' } });
  const all = JSON.parse(store._dump());
  assert.deepStrictEqual(all.map((x) => x[0]), ['lists']);
  const dump = store._dump();
  assert.ok(!dump.includes('example.com') && !dump.includes(c.ip), 'no address of either kind');
  assert.ok(!/"surname"|"diet"|"phone"|"ip"|"ua"|Quill/.test(dump));
  const doc = await store.get('lists', sw.id);
  assert.deepStrictEqual(Object.keys(doc).sort(), DOC_KEYS);
  assert.deepStrictEqual([doc.share, doc.v], [sw.key, 2]);
});

/* ---------------- run ---------------- */

(async () => {
  const hostApp = express();
  hostApp.set('trust proxy', 1);
  hostApp.disable('x-powered-by');
  hostApp.use('/bunked', app);
  const server = http.createServer(hostApp).listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/bunked`;
  let failed = 0;
  for (const t of tests) {
    try { await t.fn(); console.log(`  ok  ${t.name}`); } catch (err) { failed++; console.log(`  FAIL ${t.name}\n       ${err.stack.split('\n').slice(0, 8).join('\n       ')}`); }
  }
  server.close();
  console.log(`\n${tests.length - failed}/${tests.length} passed`);
  process.exit(failed ? 1 : 0);
})();
