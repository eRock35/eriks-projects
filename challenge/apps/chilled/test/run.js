// The rules first (text, ids and the links, temperatures, a unit, a
// reading, the details, where the log stands, the spreadsheet, what is
// kept, the example), then the look, the page's promises and the copy,
// then end to end against the memory store:
//   CHILLED_MEMORY=1 node test/run.js   (or `npm test`)
//
// The HTTP half drives the real Express app mounted under /chilled, the
// way the lab mounts it, so the parser, the headers and the limiters run
// as deployed. The server's clock is stood on one day (`clock.now`). Every
// name here is made up; phone numbers are built from pieces so no file
// carries one.

const assert = require('assert');
const fs = require('fs');
const http = require('http');
const path = require('path');
const express = require('express');

if (process.env.CHILLED_MEMORY !== '1') {
  console.error('run with CHILLED_MEMORY=1');
  process.exit(1);
}

const { app, store, identityStore, clock, LIMITS } = require('../server');
const C = require('../public/chilled-core');
const D = require('../public/demo');
const G = require('../lib/lists');

const ROOT = path.join(__dirname, '..');
const text = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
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

/* A log built by hand for the rules. */
const NOW = Date.parse('2026-12-26T10:00:00Z');
const HOUR = 3600000;
const MIN = 60000;
const UID = (n) => `u${String(n).padStart(8, '0')}`;
const RID = (n) => `r${String(n).padStart(8, '0')}`;
const blank = () => ({ title: 'Our kitchen', deg: 'C', every: 12, v: 0, units: {}, reads: {} });
/** Apply one action at a given number of hours from NOW (negative: ago). */
const at = (doc, action, hours) => { const c = C.act(doc, action, { now: NOW + (hours || 0) * HOUR }); return C.changed(c) ? C.patch(doc, c) : doc; };
const FRIDGE = { name: 'Walk-in fridge', kind: 'cold', limit: 50 };
const FREEZER = { name: 'Chest freezer', kind: 'cold', limit: -180 };
const KETTLE = { name: 'Soup kettle', kind: 'hot', limit: 630 };
const read = (doc, n, u, temp, by, note, hours) => at(doc, { t: 'read', id: RID(n), read: { u: UID(u), temp, by, note } }, hours);
/** A fridge (5.0 or below), a freezer (-18.0 or below) and a soup kettle
 *  (63.0 or above). The fridge read 3.4 yesterday, 7.2 fourteen hours ago
 *  and 4.1 two hours ago; the freezer -19.5 fifteen hours ago; the kettle
 *  58.0 an hour ago. A check is wanted every 12 hours. */
function kitchen() {
  let d = at(blank(), { t: 'unit', id: UID(1), unit: FRIDGE }, -200);
  d = at(d, { t: 'unit', id: UID(2), unit: FREEZER }, -199);
  d = at(d, { t: 'unit', id: UID(3), unit: KETTLE }, -198);
  d = read(d, 1, 1, 34, 'PK', '', -26);
  d = read(d, 2, 1, 72, 'PK', 'Door left open. Shut it.', -14);
  d = read(d, 3, 1, 41, 'Sam', '', -2);
  d = read(d, 4, 2, -195, 'PK', '', -15);
  d = read(d, 5, 3, 580, 'Sam', 'Reheated to 75.', -1);
  return d;
}

test('text: the kitchen’s name, a unit’s name, who checked and a note - cleaned to one line and a length; an email address, a link, a phone number and markup are refused with a reason, never quietly changed', () => {
  assert.strictEqual(C.cleanTitle('  The   Corner \n Café '), 'The Corner Café');
  assert.deepStrictEqual(C.cleanRead({ u: UID(1), temp: 34, by: ` PK${RLO}${ZW} `, note: '  Door  open ' }), { u: UID(1), temp: 34, by: 'PK', note: 'Door open' });
  for (const f of [C.cleanTitle, (v) => C.cleanUnit({ ...FRIDGE, name: v }), (v) => C.cleanRead({ u: UID(1), temp: 34, by: v }), (v) => C.cleanRead({ u: UID(1), temp: 34, by: 'PK', note: v })]) {
    throwsWith(() => f(`a${AT}b.example`), 400, /email/);
    throwsWith(() => f(`a${FW_AT}b`), 400);
    throwsWith(() => f('www.x.example'), 400, /link/i);
    throwsWith(() => f(PHONE), 400);
    throwsWith(() => f('<b>x</b>'), 400, /No < or >/);
  }
  throwsWith(() => C.cleanTitle('x'.repeat(61)), 400);
  throwsWith(() => C.cleanUnit({ ...FRIDGE, name: 'x'.repeat(31) }), 400);
  throwsWith(() => C.cleanRead({ u: UID(1), temp: 34, by: 'x'.repeat(25) }), 400);
  throwsWith(() => C.cleanRead({ u: UID(1), temp: 34, by: 'PK', note: 'x'.repeat(81) }), 400);
  assert.deepStrictEqual([C.cleanTitle(undefined), C.cleanRead({ u: UID(1), temp: 34, by: 'PK' }).note, C.cleanRead({ u: UID(1), temp: 34, by: 'PK', note: null }).note], ['', '', '']);
});

test('ids and the links: a unit’s and a reading’s id are safe as keys inside a document; a link is an id and a key and nothing else; a log’s two keys open different things', () => {
  assert.ok(C.isUnitId('u0123abcd') && C.isReadId('r0123abcd') && !C.isUnitId('r0123abcd') && !C.isReadId('u0123abcd'));
  for (const bad of ['u0123abc', 'u0123abcde', 'U0123ABCD', 'u0123abc.', '__proto__', '', null, 5]) assert.ok(!C.isUnitId(bad) && !C.isReadId(bad), String(bad));
  const id = G.newListId(), key = G.newKey(), look = G.newKey();
  assert.ok(C.isListId(id) && C.isKey(key) && !C.isKey(id) && !C.isListId(key));
  assert.deepStrictEqual(C.parseLink(`${id}.${key}`), { id, key });
  for (const bad of [`${id}.${key}x`, `${id}${key}`, `${id}.`, `.${key}`, '', null]) assert.strictEqual(C.parseLink(bad), null);
  const doc = { share: key, look };
  assert.deepStrictEqual([G.canOpen(doc, key), G.canOpen(doc, look), G.canOpen(doc, G.newKey()), G.canOpen(doc, ''), G.canOpen(null, key), G.canOpen({ share: key }, look)], ['edit', 'view', '', '', '', '']);
});

test('temperatures are whole tenths of a degree: what is typed is read by its shape - one decimal place, a point or a comma, a minus of either kind - and shown back the same; nothing here meets a floating-point fraction', () => {
  assert.deepStrictEqual(['4', '4.5', '4,5', '-18', '−18.0', ' 3.5 ', '0', '-0.5', '100'].map(C.parseTemp), [40, 45, 45, -180, -180, 35, 0, -5, 1000]);
  for (const bad of ['', 'four', '4.55', '4.', '.5', '1e2', '4 5', '--4', '+4', '4°', '1000', '-95', null, undefined, 4, [4]]) assert.strictEqual(C.parseTemp(bad), null, String(bad));
  assert.deepStrictEqual([45, -180, 0, -5, 5, 1000, -195].map(C.showTemp), ['4.5', '-18.0', '0.0', '-0.5', '0.5', '100.0', '-19.5']);
  for (const n of [-900, -5, 0, 7, 630, 3000]) assert.strictEqual(C.parseTemp(C.showTemp(n)), n);
  assert.ok(C.isTemp(-900) && C.isTemp(3000) && !C.isTemp(-901) && !C.isTemp(3001) && !C.isTemp(4.5) && !C.isTemp('40') && !C.isTemp(NaN) && !C.isTemp(null));
  // Ten thousand readings of a tenth add up to exactly a thousand degrees.
  assert.strictEqual(Array.from({ length: 10000 }, () => C.parseTemp('0.1')).reduce((s, n) => s + n, 0), 10000);
});

test('a unit: a name, whether it keeps things cold or hot, and its limit - the kitchen’s own number, and none is built in; two units in use cannot share a name; a unit taken out of use is kept, with its readings', () => {
  assert.deepStrictEqual(C.cleanUnit({ name: ' Walk-in  fridge ', kind: 'cold', limit: 50, gone: true, at: 9, zone: 'x' }), FRIDGE);
  throwsWith(() => C.cleanUnit({ kind: 'cold', limit: 50 }), 400, /What do you call it/);
  for (const kind of ['fridge', 'COLD', '__proto__', '', null, 1]) throwsWith(() => C.cleanUnit({ ...FRIDGE, kind }), 400, /cold, or hot/);
  for (const limit of ['5', 4.5, null, undefined, NaN, 99999, [50]]) throwsWith(() => C.cleanUnit({ ...FRIDGE, limit }), 400, /What is its limit/);
  // No limit is built in: the rules hold no default number for any unit.
  const src = text('public/chilled-core.js').replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.ok(!/limit:\s*-?\d/.test(src) && !/\b(41|135|145|63|-18|-180)\b/.test(src.replace(/T_MIN = -900, T_MAX = 3000/, '')), 'a limit is written into the rules');
  let d = kitchen();
  assert.deepStrictEqual(d.units[UID(1)], { ...FRIDGE, gone: false, at: NOW - 200 * HOUR });
  assert.ok(!C.changed(C.act(d, { t: 'unit', id: UID(1), unit: FRIDGE }, { now: NOW })));
  assert.deepStrictEqual(C.act(d, { t: 'unit', id: UID(1), unit: { ...FRIDGE, limit: 80 } }, { now: NOW }).set, { [`units.${UID(1)}.limit`]: 80 });
  throwsWith(() => C.act(d, { t: 'unit', id: UID(9), unit: { ...KETTLE, name: ' walk-in FRIDGE ' } }, { now: NOW }), 400, /Another unit has that name/);
  throwsWith(() => C.act(d, { t: 'unit', id: UID(2), unit: { ...FREEZER, name: 'Walk-in fridge' } }, { now: NOW }), 400, /Another unit has that name/);
  for (const id of ['x', '__proto__', 'units', 'reads', null, 5, `${UID(1)}.limit`]) throwsWith(() => C.act(d, { t: 'unit', id, unit: KETTLE }, { now: NOW }), 400);
  // Out of use: kept, and its name is free for a new one. Back in use only while the name is still free.
  assert.deepStrictEqual(C.act(d, { t: 'retire', id: UID(1), on: true }, { now: NOW }).set, { [`units.${UID(1)}.gone`]: true });
  d = at(d, { t: 'retire', id: UID(1), on: true });
  assert.ok(!C.changed(C.act(d, { t: 'retire', id: UID(1), on: true }, { now: NOW })) && Object.keys(d.reads).length === 5);
  d = at(d, { t: 'unit', id: UID(4), unit: { ...FRIDGE, limit: 40 } });
  throwsWith(() => C.act(d, { t: 'retire', id: UID(1), on: false }, { now: NOW }), 400, /has that name now/);
  for (const on of ['true', 1, null, undefined]) throwsWith(() => C.act(d, { t: 'retire', id: UID(2), on }, { now: NOW }), 400);
  for (const id of [UID(99), '__proto__', null, 5]) throwsWith(() => C.act(d, { t: 'retire', id, on: true }, { now: NOW }), 404);
  const full = { ...blank(), units: Object.fromEntries(Array.from({ length: 20 }, (_, i) => [UID(i), { ...FRIDGE, name: `Fridge ${i}`, at: i + 1 }])) };
  throwsWith(() => C.act(full, { t: 'unit', id: UID(5000), unit: KETTLE }, { now: NOW }), 400, /20 units/);
});

test('a reading: which unit, the temperature, who checked and a note; the time is the rules’ and never the page’s; the same tap twice logs once; a unit out of use takes none; it can be undone for fifteen minutes and then it is part of the record', () => {
  let d = at(blank(), { t: 'unit', id: UID(1), unit: FRIDGE }, -1);
  d = C.patch(d, C.act(d, { t: 'read', id: RID(1), read: { u: UID(1), temp: 34, by: 'PK', note: '', at: 5, out: false, limit: 999 }, at: 5 }, { now: NOW }));
  assert.deepStrictEqual(d.reads[RID(1)], { u: UID(1), temp: 34, by: 'PK', note: '', at: NOW });
  assert.ok(!C.changed(C.act(d, { t: 'read', id: RID(1), read: { u: UID(1), temp: 99, by: 'Sam' } }, { now: NOW + 5 })), 'the same id twice');
  throwsWith(() => C.cleanRead({ temp: 34, by: 'PK' }), 400, /Which fridge/);
  throwsWith(() => C.cleanRead({ u: UID(1), by: 'PK' }), 400, /What does it read/);
  for (const temp of ['3.5', 3.55, null, NaN, 1e9, [34]]) throwsWith(() => C.cleanRead({ u: UID(1), temp, by: 'PK' }), 400, /What does it read/);
  throwsWith(() => C.cleanRead({ u: UID(1), temp: 34 }), 400, /Who checked it/);
  throwsWith(() => C.act(d, { t: 'read', id: RID(2), read: { u: UID(77), temp: 34, by: 'PK' } }, { now: NOW }), 400, /not in use/);
  for (const u of ['__proto__', 'units', null, 5, `${UID(1)}.x`]) throwsWith(() => C.act(d, { t: 'read', id: RID(2), read: { u, temp: 34, by: 'PK' } }, { now: NOW }), 400);
  for (const id of ['x', '__proto__', 'reads', null, 5, `${RID(1)}.temp`]) throwsWith(() => C.act(d, { t: 'read', id, read: { u: UID(1), temp: 34, by: 'PK' } }, { now: NOW }), 400);
  throwsWith(() => C.act(at(d, { t: 'retire', id: UID(1), on: true }), { t: 'read', id: RID(2), read: { u: UID(1), temp: 34, by: 'PK' } }, { now: NOW }), 400, /not in use/);
  // Undo: fifteen minutes, to the millisecond.
  assert.deepStrictEqual(C.act(d, { t: 'unread', id: RID(1) }, { now: NOW + 15 * MIN }), { set: {}, del: [`reads.${RID(1)}`] });
  throwsWith(() => C.act(d, { t: 'unread', id: RID(1) }, { now: NOW + 15 * MIN + 1 }), 400, /part of the record now/);
  assert.ok(!C.changed(C.act(d, { t: 'unread', id: RID(9) }, { now: NOW })) && !C.changed(C.act(d, { t: 'unread', id: '__proto__' }, { now: NOW })));
  const full = { ...d, reads: Object.fromEntries(Array.from({ length: 2000 }, (_, i) => [RID(i), { u: UID(1), temp: 34, by: 'PK', note: '', at: NOW - i }])) };
  throwsWith(() => C.act(full, { t: 'read', id: RID(5000), read: { u: UID(1), temp: 34, by: 'PK' } }, { now: NOW }), 400, /log is full/);
  throwsWith(() => C.act(d, { t: 'nope' }, { now: NOW }), 400);
  throwsWith(() => C.act(d, null, { now: NOW }), 400);
});

test('the kitchen’s details and old readings: the name and how often a check is wanted change only when they differ; the scale is fixed once there is a unit or a reading; readings past 120 days can be cleared, and only those', () => {
  const d = kitchen();
  assert.deepStrictEqual(C.act(d, { t: 'details', title: ' The  Corner Café ', every: 8 }, { now: NOW }).set, { title: 'The Corner Café', every: 8 });
  assert.deepStrictEqual(C.act(d, { t: 'details', title: 'Our kitchen', every: 12, deg: 'C' }, { now: NOW }).set, {});
  assert.deepStrictEqual(C.act(d, { t: 'details', title: '' }, { now: NOW }).set, {});
  for (const every of [0, 5, 13, '12', null, 48]) throwsWith(() => C.act(d, { t: 'details', every }, { now: NOW }), 400, /4, 6, 8, 12 or 24/);
  for (const deg of ['K', 'c', '', null, 1]) throwsWith(() => C.act(blank(), { t: 'details', deg }, { now: NOW }), 400, /C or F/);
  assert.deepStrictEqual(C.act(blank(), { t: 'details', deg: 'F' }, { now: NOW }).set, { deg: 'F' });
  throwsWith(() => C.act(d, { t: 'details', deg: 'F' }, { now: NOW }), 400, /scale is fixed/);
  throwsWith(() => C.act(d, { t: 'details', title: '<b>' }, { now: NOW }), 400);
  assert.deepStrictEqual([C.degOf({}), C.degOf({ deg: 'F' }), C.degOf({ deg: 'K' }), C.everyOf({}), C.everyOf({ every: 5 }), C.everyOf({ every: 24 })], ['C', 'F', 'C', 12, 12, 24]);
  // Old readings.
  const old = read(read(d, 6, 1, 30, 'PK', '', -120 * 24 - 1), 7, 1, 31, 'PK', '', -120 * 24);
  assert.deepStrictEqual([C.plan(old, NOW).old, C.act(old, { t: 'trim' }, { now: NOW }).del], [1, [`reads.${RID(6)}`]]);
  assert.ok(!C.changed(C.act(d, { t: 'trim' }, { now: NOW })));
});

test('where the log stands, worked out on every read and never stored: each unit in use with its last reading; out of range first, then a check that is due, then fine; a reading exactly on the limit is in range; changing a limit re-marks every reading of that unit', () => {
  const p = C.plan(kitchen(), NOW);
  assert.deepStrictEqual(p.units.map((u) => [u.name, u.state, u.due, u.hours, u.last.temp]), [['Walk-in fridge', 'ok', false, 2, 41], ['Chest freezer', 'due', true, 15, -195], ['Soup kettle', 'out', false, 1, 580]]);
  assert.deepStrictEqual([p.out.map((u) => u.name), p.due.map((u) => u.name), p.allOk, p.count, p.week, p.old, p.every, p.deg, p.retired], [['Soup kettle'], ['Chest freezer'], false, 5, { checks: 5, out: 2 }, 0, 12, 'C', []]);
  assert.deepStrictEqual(p.rows.map((r) => [r.id, r.name, r.out, r.undo]), [[RID(5), 'Soup kettle', true, false], [RID(3), 'Walk-in fridge', false, false], [RID(2), 'Walk-in fridge', true, false], [RID(4), 'Chest freezer', false, false], [RID(1), 'Walk-in fridge', false, false]]);
  // On the limit is in range - for a cold unit and for a hot one.
  assert.deepStrictEqual([C.isOut(FRIDGE, 50), C.isOut(FRIDGE, 51), C.isOut(FREEZER, -180), C.isOut(FREEZER, -179), C.isOut(KETTLE, 630), C.isOut(KETTLE, 629)], [false, true, false, true, false, true]);
  // Twelve hours to the millisecond is due; a millisecond less is not.
  const one = read(at(blank(), { t: 'unit', id: UID(1), unit: FRIDGE }, -30), 1, 1, 34, 'PK', '', -12);
  assert.deepStrictEqual([C.plan(one, NOW).units[0].due, C.plan(one, NOW - 1).units[0].due, C.plan({ ...one, every: 24 }, NOW).units[0].due], [true, false, false]);
  // Everything checked and in range.
  let d = read(read(kitchen(), 6, 2, -190, 'PK', '', 0), 7, 3, 700, 'PK', '', 0);
  assert.deepStrictEqual([C.plan(d, NOW).allOk, C.plan(d, NOW).rows[0].undo], [true, true]);
  // The fridge's limit raised to 8.0: the 7.2 is no longer out of range.
  d = at(kitchen(), { t: 'unit', id: UID(1), unit: { ...FRIDGE, limit: 80 } });
  assert.deepStrictEqual([C.plan(d, NOW).week.out, C.plan(d, NOW).rows.find((r) => r.id === RID(2)).out], [1, false]);
  // Out of use: off the first screen, still in the record.
  d = at(kitchen(), { t: 'retire', id: UID(3), on: true });
  assert.deepStrictEqual([C.plan(d, NOW).units.length, C.plan(d, NOW).retired.map((u) => u.name), C.plan(d, NOW).rows.length, C.plan(d, NOW).out], [2, ['Soup kettle'], 5, []]);
  const empty = C.plan(blank(), NOW);
  assert.deepStrictEqual([empty.units, empty.rows, empty.allOk, empty.count, empty.week], [[], [], false, 0, { checks: 0, out: 0 }]);
  const none = C.plan(at(blank(), { t: 'unit', id: UID(1), unit: FRIDGE }), NOW);
  assert.deepStrictEqual([none.units[0].state, none.units[0].last, none.units[0].hours, none.allOk], ['due', null, null, false]);
  for (const k of ['rows', 'out', 'due', 'week', 'allOk']) assert.ok(!(k in kitchen()), `${k} is stored`);
});

test('the spreadsheet: every reading oldest first, the limit beside it and whether it was in range; a cell with a comma or a quote is quoted, and a note that starts like a formula cannot run as one; a temperature is a number, minus sign and all', () => {
  const stamp = (t) => [`day${Math.round((t - NOW) / HOUR)}`, 'time'];
  const out = C.csv(kitchen(), NOW, stamp);
  assert.strictEqual(out, ['Date,Time,Unit,Temperature (C),Limit (C),In range,Checked by,Note',
    'day-26,time,Walk-in fridge,3.4,<= 5.0,yes,PK,',
    'day-15,time,Chest freezer,-19.5,<= -18.0,yes,PK,',
    'day-14,time,Walk-in fridge,7.2,<= 5.0,NO,PK,Door left open. Shut it.',
    'day-2,time,Walk-in fridge,4.1,<= 5.0,yes,Sam,',
    'day-1,time,Soup kettle,58.0,>= 63.0,NO,Sam,Reheated to 75.', ''].join('\r\n'));
  assert.deepStrictEqual(['=SUM(A1)', '+1', '-5 was the dial', `${AT}x`, 'a,b', 'say "hi"', 'plain', '', null, -18, 4.5].map(C.cell), ["'=SUM(A1)", "'+1", "'-5 was the dial", `'${AT}x`, '"a,b"', '"say ""hi"""', 'plain', '', '', '-18', '4.5']);
  const nasty = read(at(blank(), { t: 'unit', id: UID(1), unit: { ...FRIDGE, name: '=cmd, fridge' } }, -2), 1, 1, 34, '+PK', '=HYPERLINK("x")', -1);
  assert.ok(C.csv({ ...nasty, deg: 'F' }, NOW, stamp).includes('day-1,time,"\'=cmd, fridge",3.4,<= 5.0,yes,\'+PK,"\'=HYPERLINK(""x"")"\r\n'));
  assert.ok(C.csv({ ...nasty, deg: 'F' }, NOW, stamp).startsWith('Date,Time,Unit,Temperature (F),Limit (F),'));
  assert.strictEqual(C.csv(blank(), NOW, stamp), 'Date,Time,Unit,Temperature (C),Limit (C),In range,Checked by,Note\r\n');
});

test('what a page is sent, and for how long a log is kept: the log and never a key; a log on a link is deleted 400 days after its last change; a document someone damaged is still readable', () => {
  const v = C.view({ ...kitchen(), id: G.newListId(), share: G.newKey(), look: G.newKey(), v: 12, createdAt: 'x' });
  assert.deepStrictEqual(Object.keys(v).sort(), ['deg', 'every', 'id', 'reads', 't', 'title', 'units']);
  assert.deepStrictEqual([v.t, Object.keys(v.units[UID(1)]).sort(), Object.keys(v.reads[RID(1)]).sort()], ['12', ['at', 'gone', 'kind', 'limit', 'name'], ['at', 'by', 'note', 'temp', 'u']]);
  assert.ok(!/share|look/.test(JSON.stringify(v)));
  assert.ok(!C.expired({ updatedAt: new Date(NOW - 400 * DAY).toISOString() }, NOW));
  assert.ok(C.expired({ updatedAt: new Date(NOW - 400 * DAY - 1).toISOString() }, NOW));
  assert.ok(C.expired({}, NOW) && C.expired({ updatedAt: 'never' }, NOW));
  const broken = C.view({ title: 5, deg: 'K', every: 5, v: 'x', units: { nope: FRIDGE, [UID(1)]: null, [UID(2)]: { ...FRIDGE, kind: 'zz' }, [UID(3)]: { ...FRIDGE, limit: '5' }, [UID(4)]: { name: 'Bar fridge', kind: 'cold', limit: 50, gone: 'yes', at: 'x' } }, reads: { nope: {}, [RID(1)]: null, [RID(2)]: { u: UID(4), temp: '3' }, [RID(3)]: { u: 'x', temp: 30, at: 5 }, [RID(4)]: { u: UID(4), temp: 30 }, [RID(5)]: { u: UID(4), temp: 30, by: 7, note: 9, at: 5 } } });
  assert.deepStrictEqual([broken.title, broken.deg, broken.every, broken.t, broken.units, broken.reads], ['Our kitchen', 'C', 12, '0', { [UID(4)]: { name: 'Bar fridge', kind: 'cold', limit: 50, gone: false, at: 0 } }, { [RID(5)]: { u: UID(4), temp: 30, by: '', note: '', at: 5 } }]);
  // A reading of a unit that is no longer there is not in the record.
  assert.deepStrictEqual(C.plan({ units: {}, reads: { [RID(1)]: { u: UID(1), temp: 30, by: 'PK', at: NOW } } }, NOW).rows, []);
});

test('putting a log a phone already holds on a link: its name, settings, units and readings are cleaned on the way in; a reading keeps its time, must have one, and must belong to a unit that is there; nothing else posted is read', () => {
  const mine = at(kitchen(), { t: 'retire', id: UID(3), on: true });
  const d = C.cleanList({ ...C.view(mine), share: 'x', look: 'y', v: 9, id: 'mine', owner: 'me' }, NOW);
  assert.deepStrictEqual(Object.keys(d).sort(), ['deg', 'every', 'reads', 'title', 'units']);
  assert.deepStrictEqual([d.units, d.reads], [mine.units, mine.reads]);
  assert.deepStrictEqual(C.cleanList({}, NOW), { title: 'Our kitchen', deg: 'C', every: 12, units: {}, reads: {} });
  const U = { [UID(1)]: FRIDGE };
  throwsWith(() => C.cleanList({ units: { nope: FRIDGE } }, NOW), 400);
  throwsWith(() => C.cleanList({ units: { [UID(1)]: { ...FRIDGE, limit: '5' } } }, NOW), 400);
  throwsWith(() => C.cleanList({ units: U, reads: { nope: { u: UID(1), temp: 30, by: 'PK', at: NOW } } }, NOW), 400);
  throwsWith(() => C.cleanList({ units: U, reads: { [RID(1)]: { u: UID(2), temp: 30, by: 'PK', at: NOW } } }, NOW), 400);
  throwsWith(() => C.cleanList({ units: U, reads: { [RID(1)]: { u: UID(1), temp: 30, by: 'PK' } } }, NOW), 400);
  throwsWith(() => C.cleanList({ units: U, reads: { [RID(1)]: { u: UID(1), temp: 30, by: 'PK', at: NOW + 2 * DAY } } }, NOW), 400);
  throwsWith(() => C.cleanList({ units: U, reads: { [RID(1)]: { u: UID(1), temp: 30, by: '<b>', at: NOW } } }, NOW), 400);
  throwsWith(() => C.cleanList({ deg: 'K' }, NOW), 400);
  throwsWith(() => C.cleanList({ every: 5 }, NOW), 400);
  throwsWith(() => C.cleanList({ title: `x${AT}y.example` }, NOW), 400);
  throwsWith(() => C.cleanList({ units: Object.fromEntries(Array.from({ length: 21 }, (_, i) => [UID(i), { ...FRIDGE, name: `F${i}` }])) }, NOW), 400, /20 units/);
  throwsWith(() => C.cleanList({ units: U, reads: Object.fromEntries(Array.from({ length: 2001 }, (_, i) => [RID(i), { u: UID(1), temp: 30, by: 'PK', at: NOW }])) }, NOW), 400, /2000 readings/);
});

test('no clock and no dice in the rules: "now" and every id are handed in', () => {
  const src = text('public/chilled-core.js').replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.ok(!/Date\.now|Math\.random|new Date\(|crypto|performance\.now|parseFloat|toFixed/.test(src));
  const k = kitchen();
  assert.deepStrictEqual(C.plan(k, NOW), C.plan(k, NOW));
});

test('the example: built from a fixed list and the time it is opened at; four units, a week of checks, one fridge running warm with a note, a freezer overdue a check and two readings out of range', () => {
  const d = D.make(NOW);
  assert.deepStrictEqual(D.make(NOW), d);
  const clean = C.cleanList(C.view(d), NOW);
  assert.deepStrictEqual([clean.units, clean.reads], [d.units, d.reads]);
  const p = C.plan(d, NOW);
  assert.deepStrictEqual([p.units.map((u) => [u.name, u.state]), p.count, p.week, p.out[0].last.note], [[['Walk-in fridge', 'ok'], ['Display fridge', 'out'], ['Chest freezer', 'due'], ['Soup kettle', 'ok']], 23, { checks: 23, out: 2 }, 'Door left open after delivery. Shut; recheck in an hour.']);
  assert.ok(!/Math\.random|Date\.now|new Date\(/.test(text('public/demo.js')));
});

test('every text colour holds 4.5:1 on its surface in both themes; the lab card’s two colours hold white text, stand 20+ in CIE Lab from the cards that demand it and are the farthest left from every other card (12.0+) and its emoji is on no other card - drop #104 on 2026-12-26; 44px targets; motion only when asked for; no gradients', () => {
  const css = text('public/app.css');
  const tokens = (block) => Object.fromEntries([...block.matchAll(/--([a-z0-9-]+):\s*(#[0-9a-f]{6})/gi)].map((m) => [m[1], m[2].toLowerCase()]));
  const light = tokens(css.slice(css.indexOf(':root {'), css.indexOf('@media (prefers-color-scheme: dark)')));
  const darkBlock = css.slice(css.indexOf(':root[data-theme="dark"]'));
  const dark = tokens(darkBlock.slice(0, darkBlock.indexOf('}')));
  assert.deepStrictEqual(tokens(css.slice(css.indexOf('@media (prefers-color-scheme: dark)'), css.indexOf(':root[data-theme="dark"]'))), dark, 'both dark blocks agree');
  assert.deepStrictEqual([light.bg, dark.bg, light.accent, dark.accent], ['#ffffff', '#000000', '#145a00', '#a9e39a']);
  for (const [name, t] of [['light', light], ['dark', dark]]) {
    const ok = (fg, bg, min) => assert.ok(ratio(t[fg], t[bg]) >= (min || 4.5), `${name} ${fg} on ${bg}: ${ratio(t[fg], t[bg]).toFixed(2)}`);
    for (const fg of ['text', 'muted', 'link']) for (const bg of ['bg', 'card2', 'sheet']) ok(fg, bg);
    ok('accent-ink', 'accent'); ok('link', 'accent-bg'); ok('text', 'accent-bg'); ok('bg', 'text'); ok('accent', 'bg'); ok('accent', 'sheet');
    for (const k of ['good', 'warn', 'bad']) { ok(k, `${k}-bg`); ok(k, 'bg'); ok(k, 'sheet'); }
    ok('brand', 'bg', 3); ok('line2', 'bg', 1.3);
  }
  const LAB = require('../../../lab');
  const lab = LAB.get('chilled');
  assert.ok(lab, 'Chilled is in lab.js');
  assert.deepStrictEqual([lab.dropped, lab.status, lab.onAsk, LAB.APPS.indexOf(lab) + 1], ['2026-12-26', 'testing', undefined, 104]);
  assert.deepStrictEqual([lab.color, lab.color2, light.brand], ['#145a00', '#488260', '#145a00']);
  assert.ok(ratio('#ffffff', lab.color) >= 4.5 && ratio('#ffffff', lab.color2) >= 4.5, 'the lab card colours hold white text');
  // 20+ from each card whose own test demands 20 of every other card, and
  // 12.0+ from every other card that existed when Chilled dropped: these
  // are the farthest there were. A later card answers for its own distance.
  const STRICT = ['snug', 'ladle', 'spotted', 'reset', 'trek', 'stars', 'punch', 'arrivals', 'baste', 'doorbuster'];
  const mineAt = LAB.APPS.indexOf(lab);
  const VS = String.fromCharCode(0xFE0F);
  LAB.APPS.forEach((a, i) => {
    if (a.slug === 'chilled') return;
    assert.notStrictEqual(a.emoji.split(VS).join(''), lab.emoji.split(VS).join(''), `${a.slug} has the same emoji`);
    if (i > mineAt) return;
    const min = STRICT.includes(a.slug) ? 20 : 12.0;
    for (const c of [a.color, a.color2]) for (const mine of [lab.color, lab.color2]) assert.ok(labDist(mine, c) >= min, `${mine} is ${labDist(mine, c).toFixed(1)} from ${a.slug}'s ${c}`);
  });
  // What the comment in lab.js says was measured.
  assert.ok([LAB.get('feedfix').color, LAB.get('feedfix').color2].some((c) => labDist(lab.color, c).toFixed(2) === '12.08'));
  assert.ok([LAB.get('sprout').color, LAB.get('sprout').color2].some((c) => labDist(lab.color2, c).toFixed(2) === '12.08'));
  assert.deepStrictEqual([ratio('#ffffff', lab.color).toFixed(2), ratio('#ffffff', lab.color2).toFixed(2)], ['8.43', '4.53']);
  assert.strictEqual(lab.features.length, 4);
  assert.ok(text('public/icon.svg').includes(lab.color));
  // Targets.
  assert.match(css, /\.btn \{[^}]*min-height: 48px/); assert.match(css, /\.btn\.small \{[^}]*min-height: 44px/);
  assert.match(css, /\.tabbar button \{[^}]*min-height: 48px/); assert.match(css, /\.input \{[^}]*min-height: 48px/);
  assert.match(css, /\.link-btn \{[^}]*min-height: 44px/); assert.match(css, /\.tk \{[^}]*min-height: 64px/); assert.match(css, /\.rd \{[^}]*min-height: 56px/);
  assert.match(css, /body \{[^}]*overflow-x: hidden/);
  // Motion: every animation and transition sits inside the no-preference block.
  const start = css.indexOf('@media (prefers-reduced-motion: no-preference)');
  const end = css.indexOf('@media print');
  assert.ok(start > 0 && end > start);
  const outside = css.slice(0, start) + css.slice(end);
  assert.ok(!/\b(animation|transition)\s*:/.test(outside) && !/@keyframes/.test(outside), 'motion outside the no-preference block');
  assert.ok(!/gradient\(/.test(css) && !/@import|url\(/.test(css), 'no gradients, nothing fetched');
  assert.ok(!/font-family:/.test(css), 'system fonts only');
  // Nothing left over from the app this one's scaffold came from (the
  // store's own comments talk about its queue of transactions).
  for (const f of ['public/app.css', 'public/app.js', 'public/index.html', 'public/chilled-core.js', 'public/demo.js', 'public/manifest.webmanifest', 'public/icon.svg', 'server.js', 'lib/lists.js', 'lib/store.js', 'package.json']) {
    const body = f === 'lib/store.js' ? text(f).replace(/queue/gi, '') : text(f);
    assert.ok(!/mislaid|nextup|lost property|\bboard\b|58003e|\.bgroup|\bclaim\b|\bqueued?\b|\btickets?\b|handed back/i.test(body), `${f} still talks about the app it was built from`);
  }
});

test('the page’s promises: no inline script, handler or style attribute anywhere; every script and style is this app’s own and relative; the verify banner is wired; the staff key travels in a header and leaves the address bar while the read-only key stays so the page can be reloaded; the read-only page stores nothing and has nothing to press but download; every word typed is escaped; every button the page draws has a handler, every form a reader, and every action it sends has a rule', () => {
  const html = text('public/index.html');
  assert.ok(!/<script(?![^>]*\bsrc=)/i.test(html), 'an inline script');
  assert.ok(!/\son[a-z]+\s*=/i.test(html) && !/\sstyle\s*=/i.test(html) && !/<style/i.test(html));
  const srcs = [...html.matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]);
  assert.deepStrictEqual(srcs, ['chilled-core.js', 'demo.js', 'verify-banner.js', 'app.js']);
  assert.ok(html.includes('<script src="verify-banner.js" data-mount="api/auth" defer></script>'));
  for (const m of html.replace(/<!-- lab:og[\s\S]*?\/lab:og -->/, '').matchAll(/(?:href|src)="([^"]+)"/g)) assert.ok(!/^(https?:)?\/\//.test(m[1]) && !m[1].startsWith('/'), `${m[1]} is not relative`);
  for (const f of [...srcs, 'app.css', 'icon.svg', 'manifest.webmanifest']) assert.ok(fs.existsSync(path.join(ROOT, 'public', f)), `${f} does not exist`);
  const js = text('public/app.js');
  assert.ok(!/style\s*=|\.style\.|setAttribute\('style|\son[a-z]+=|<script/i.test(js), 'the page writes a style or a handler');
  assert.ok(!/geolocation|getUserMedia|Notification|navigator\.contacts|eval\(|new Function|MediaRecorder|document\.cookie|bluetooth|navigator\.usb|navigator\.serial/i.test(js), 'it reads no sensor and no device');
  assert.ok(js.includes("const BASE = location.pathname.replace(/[^/]*$/, '');") && js.includes('fetch(BASE + url'));
  assert.ok(!/fetch\(['"]\//.test(js), 'a URL that is not relative to BASE');
  assert.ok(js.includes("if (key) headers['X-Chilled-Link'] = key;") && js.includes("else if (state.share) headers['X-Chilled-Link'] = state.share.key;"));
  assert.ok(!/api\/l\/[^`'"]*\.key/.test(js), 'a key is never put in a URL the server sees');
  const open = js.slice(js.indexOf('async function openLink(link)'), js.indexOf('async function takeLink(link)'));
  assert.ok(open.indexOf("history.replaceState(null, '', location.pathname + location.search);") < open.indexOf('await'));
  assert.ok(js.includes("if (out.can !== 'edit') throw"), 'a read-only key pasted as a staff link opens nothing to log with');
  // The read-only link: read with its own key, nothing kept on the phone.
  const view = js.slice(js.indexOf('async function openView(link)'), js.indexOf('/* ---------------------------------------------------------------- *\n   * The example'));
  assert.ok(view.length > 200 && !/replaceState|ls\.set|setDoc|save\(\)|localStorage/.test(view), 'the read-only page stores or strips something');
  assert.ok(view.includes("await api('GET', `api/l/${link.id}`, undefined, link.key)"));
  const viewer = js.slice(js.indexOf('function viewerPage()'), js.indexOf('function render()'));
  assert.deepStrictEqual([...new Set([...viewer.matchAll(/data-act="([a-z-]+)"/g)].map((m) => m[1]))], ['csv']);
  assert.ok(viewer.includes('unitRow(u, p, false)') && viewer.includes('historyHtml(p, false)'), 'the read-only page draws a Log or an Undo button');
  assert.ok(js.includes("log(e, el) { if (!state.viewer) readSheet(unitAt(el)); }") && js.includes("async unread(e, el) { if (state.viewer) return;"));
  // The spreadsheet is made on the phone and never sent anywhere.
  const dl = js.slice(js.indexOf('function download()'), js.indexOf('/* ---------------------------------------------------------------- *\n   * The links'));
  assert.ok(dl.includes('Core.csv(g, Date.now(), stamp)') && dl.includes("new Blob([text], { type: 'text/csv' })") && !/fetch|api\(/.test(dl));
  // Everything typed is escaped where it is drawn.
  for (const raw of ['>${state.doc.title}<', '>${g.title}<', '>${u.name}<', '${u.name} is', '>${r.name}', '${r.by}', '${r.note}', '${u.last.by}', '"${state.doc.title}"', '"${u.name}"']) assert.ok(!js.includes(raw), `${raw} is drawn unescaped`);
  assert.ok(js.includes('<div class="s">${esc(r.by)}${r.note ? ` · ${esc(r.note)}` : \'\'}</div>') && js.includes('value="${u ? esc(u.name) : \'\'}"'));
  // An answer that arrives after the page moved on (the example opened) is dropped.
  assert.strictEqual((js.match(/if \(state\.share !== sh\) return/g) || []).length, 4);
  // What is typed as a temperature is read by the rules, never by parseFloat.
  assert.ok(!/parseFloat|Number\(form\.elements\.(temp|limit)/.test(js) && js.includes('Core.parseTemp(form.elements.temp.value)') && js.includes('Core.parseTemp(form.elements.limit.value)'));
  // Every data-act the page writes has a handler, and every handler is used.
  const acts = new Set([...(html + js).matchAll(/data-act="([a-z-]+)"/g)].map((m) => m[1]));
  const block = js.slice(js.indexOf('const acts = {'), js.indexOf("document.addEventListener('click'"));
  const handled = new Set([...block.matchAll(/^ {4}(?:async )?'?([a-z-]+)'?\(/gm)].map((m) => m[1]));
  assert.ok(acts.size >= 22, String(acts.size));
  for (const a of acts) assert.ok(handled.has(a), `nothing handles data-act="${a}"`);
  for (const a of handled) assert.ok(acts.has(a), `a handler nothing calls: ${a}`);
  const forms = new Set([...js.matchAll(/data-form="([a-z]+)"/g)].map((m) => m[1]));
  assert.deepStrictEqual([...forms].sort(), ['details', 'read', 'unit']);
  assert.ok(js.includes('const forms = { read: submitRead, unit: submitUnit, details: submitDetails };'));
  // Every action the page sends is one the door knows - and it sends them all.
  const core = text('public/chilled-core.js');
  const sent = new Set([...js.matchAll(/\{ t: '([a-z]+)'/g)].map((m) => m[1]));
  assert.deepStrictEqual([...sent].sort(), ['details', 'read', 'retire', 'trim', 'unit', 'unread']);
  assert.deepStrictEqual([...new Set([...core.matchAll(/a\.t === '([a-z]+)'/g)].map((m) => m[1]))].sort(), [...sent].sort(), 'a rule the page never uses, or the other way round');
  const tabs = [...html.matchAll(/data-act="tab" data-tab="([a-z]+)"/g)].map((m) => m[1]);
  assert.deepStrictEqual(tabs, ['now', 'log', 'more', 'now', 'log', 'more']);
  assert.ok(js.includes("main.innerHTML = state.tab === 'log' ? logPage(p) : state.tab === 'more' ? morePage(p) : nowPage(p);"));
  // Every class the page writes exists in the stylesheet.
  const css = text('public/app.css');
  const classes = new Set([...js.matchAll(/class="([a-z0-9 -]+)"/g)].flatMap((m) => m[1].split(' ')).filter(Boolean));
  assert.ok(classes.size >= 45, String(classes.size));
  for (const c of [...classes, 'ok', 'sheet', 'toast', 'tabbar', 'topnav']) assert.ok(new RegExp(`\\.${c}[ .{:,\\[>+]`).test(css), `.${c} has no style`);
  // A button says which unit it is to someone who cannot see the row.
  assert.ok(js.includes('<span class="vh">${esc(u.name)}: </span>Log</button>'));
  const man = JSON.parse(text('public/manifest.webmanifest'));
  assert.deepStrictEqual([man.start_url, man.name], ['./', 'Chilled']);
});

test('the copy and the switches: no model is called and none is claimed; the page says what is kept, that the limits are the kitchen’s own, that it reads no thermometer and does not know the food-safety rules; the memory switch is refused on Cloud Run; the notes carry no address or session link', () => {
  const pkg = JSON.parse(text('package.json'));
  assert.deepStrictEqual(Object.keys(pkg.dependencies).sort(), ['@google-cloud/firestore', '@simplewebauthn/server', 'express']);
  assert.ok(pkg.scripts.test.includes('REQUIRE_VERIFIED_FOR_FREE_AI=0') && pkg.scripts.test.includes('CHILLED_MEMORY=1'));
  const server = text('server.js');
  assert.ok(!/anthropic|claude|openai|messages\.create|FAKE_AI|twilio|sendgrid/i.test(server.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '')), 'the server has no model client and sends no messages');
  assert.ok(!/requireBudget|recordUsage/.test(server));
  const page = text('public/app.js') + text('public/index.html');
  assert.ok(page.includes('Free, no sign-in, no AI.') && page.includes('No email, no phone number, no account, no AI, and nothing about who looked.'));
  assert.ok(!/\bAI-powered|smart suggestions|we use AI|powered by|guaranteed|compliant|compliance|HACCP|certified|approved by|legal requirement|audit-proof|we(’|')ll (alert|text|email)|alarm/i.test(page), 'it does not promise what it cannot do');
  assert.ok(page.includes('Chilled records what you type. It does not read a thermometer, it does not set your limits, and it does not know the food-safety rules where you are'));
  assert.ok(page.includes('Chilled has none built in.') && page.includes('the limits are yours'));
  assert.ok(page.includes('The time on a reading is when it was logged.'));
  assert.ok(page.includes('A reading can be undone for 15 minutes. After that it is part of the record.'));
  assert.ok(page.includes('Anyone with it can - so keep it to staff.') && page.includes('It can only read.'));
  assert.ok(page.includes('deleted 400 days after it was last changed') && page.includes('Until you put it on a link, all of it stays on this phone.'));
  assert.deepStrictEqual([C.LIMITS.keepDays, C.LIMITS.undoMins, C.LIMITS.keepReadDays], [400, 15, 120]);
  const store = text('lib/store.js');
  assert.ok(store.includes("if (MEMORY && process.env.K_SERVICE)") && store.includes("process.env.CHILLED_COLLECTION_PREFIX"));
  const md = text('CLAUDE.md');
  for (const need of ['No model', '400 days', 'X-Chilled-Link', 'Not built, on purpose', 'business', 'No limit is built in', '15 minutes', 'The same 404', '`cell`', 'tenths']) assert.ok(md.includes(need), `CLAUDE.md does not mention ${need}`);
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
// The server stands on the morning of Saturday, December 26, 2026.
let tick = 0;
clock.now = () => NOW + (++tick);
const GONE = 'This log isn’t here any more. It may have been deleted, or the link was switched off.';
const H = 'X-Chilled-Link';
const LIST = (over) => ({ title: 'The Corner Café', every: 8, units: { [UID(1)]: FRIDGE, [UID(2)]: FREEZER }, reads: { [RID(1)]: { u: UID(1), temp: 34, by: 'PK', note: 'Morning check.', at: NOW - HOUR } }, ...(over || {}) });
const READ = (u, temp, by, note) => ({ u: UID(u), temp, by: by || 'PK', note: note || '' });
/** A phone puts its log on a link. `open` is a phone with the staff
 *  link; `look` is a reader with the read-only link. */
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
const DOC_KEYS = ['createdAt', 'deg', 'every', 'id', 'look', 'reads', 'share', 'title', 'units', 'updatedAt', 'v'];
const VIEW_KEYS = ['deg', 'every', 'id', 'reads', 't', 'title', 'units'];
const READ_KEYS = ['at', 'by', 'note', 'temp', 'u'];

test('signed out: the page, its headers and the health check answer; nothing needs an account; an unknown API path is a JSON 404', async () => {
  const c = client();
  const page = await c('GET', '/');
  assert.strictEqual(page.status, 200);
  assert.ok(page.text.includes('<title>Chilled - the fridge temperature log</title>'));
  assert.strictEqual(page.headers.get('content-security-policy'), "script-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'self' https://strongtechnicalconsulting.com https://www.strongtechnicalconsulting.com");
  assert.strictEqual(page.headers.get('x-content-type-options'), 'nosniff');
  assert.strictEqual(page.headers.get('referrer-policy'), 'no-referrer');
  assert.strictEqual(page.headers.get('x-powered-by'), null);
  for (const f of ['app.js', 'app.css', 'chilled-core.js', 'demo.js', 'verify-banner.js', 'icon.svg', 'manifest.webmanifest']) assert.strictEqual((await c('GET', `/${f}`)).status, 200, f);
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
  assert.strictEqual((await c('POST', '/api/lists', LIST(), { 'Sec-Fetch-Site': 'same-origin', Origin: base.replace(/\/chilled$/, '') })).status, 200);
  const sw = await share();
  assert.strictEqual((await client()('DELETE', `/api/l/${sw.id}`, undefined, { [H]: sw.key, 'Sec-Fetch-Site': 'cross-site' })).status, 403);
  assert.strictEqual((await sw.open().get()).status, 200);
});

test('putting a log on a link: no account; the phone sends what it holds and is answered once with the id and two different keys; what is stored is the cleaned log and nothing else that was posted; a full log of two thousand readings fits in one request', async () => {
  const c = client();
  const r = await c('POST', '/api/lists', { ...LIST(), share: 'A'.repeat(22), look: 'B'.repeat(22), v: 50, id: 'mine', createdAt: 'x', units: { [UID(1)]: { ...FRIDGE, zone: 'x', sensor: 'y' } }, reads: { [RID(1)]: { u: UID(1), temp: 34, by: 'PK', note: '', at: NOW - HOUR, out: true, device: 'z' } } });
  assert.strictEqual(r.status, 200, r.text);
  assert.ok(C.isListId(r.data.id) && C.isKey(r.data.key) && C.isKey(r.data.look));
  assert.ok(r.data.key !== r.data.look && r.data.key !== 'A'.repeat(22) && r.data.look !== 'B'.repeat(22));
  assert.strictEqual(r.headers.get('cache-control'), 'no-store');
  assert.strictEqual(r.headers.get('x-robots-tag'), 'noindex, nofollow');
  assert.deepStrictEqual(Object.keys(r.data.g).sort(), VIEW_KEYS);
  const doc = await store.get('lists', r.data.id);
  assert.deepStrictEqual(Object.keys(doc).sort(), DOC_KEYS);
  assert.deepStrictEqual([Object.keys(doc.units[UID(1)]).sort(), Object.keys(doc.reads[RID(1)]).sort(), doc.reads[RID(1)].at, doc.every, doc.deg], [['at', 'gone', 'kind', 'limit', 'name'], READ_KEYS, NOW - HOUR, 8, 'C']);
  assert.strictEqual(r.set.length, 0, 'no cookie is set: the links are the only keys');
  const e = await client()('POST', '/api/lists', {});
  assert.deepStrictEqual([e.status, e.data.g.title, e.data.g.every, Object.keys(e.data.g.units).length], [200, 'Our kitchen', 12, 0]);
  const demo = await client()('POST', '/api/lists', C.view(D.make(NOW)));
  assert.deepStrictEqual([demo.status, Object.keys(demo.data.g.reads).length, C.plan(demo.data.g, NOW).week.out], [200, 23, 2]);
  const reads = {}; for (let i = 0; i < 2000; i++) reads[RID(i)] = { u: UID(1), temp: -195, by: 'A twenty-four char name', note: 'A note that runs to the full eighty characters it is allowed, and then it stops.', at: NOW - i * 60000 };
  assert.strictEqual(reads[RID(0)].note.length, 80);
  const max = await client()('POST', '/api/lists', { title: 'x'.repeat(60), units: { [UID(1)]: FRIDGE }, reads });
  assert.deepStrictEqual([max.status, Object.keys(max.data.g.reads).length], [200, 2000]);
  const bad = await client()('POST', '/api/lists', LIST({ title: `mail me ${['x', 'example.com'].join(AT)}` }));
  assert.deepStrictEqual([bad.status, /email/.test(bad.data.error)], [400, true]);
  assert.strictEqual((await client()('POST', '/api/lists', LIST({ reads: { [RID(1)]: { u: UID(9), temp: 34, by: 'PK', at: NOW } } }))).status, 400, 'a reading of a unit that is not there');
  assert.strictEqual((await client()('POST', '/api/lists', LIST({ units: { [UID(1)]: { ...FRIDGE, limit: '5' } }, reads: {} }))).status, 400);
});

test('the read-only link reads and nothing else: it is sent the same log as the staff and never a key; asked to log, undo, change or delete anything it is the same 404 as a wrong link, and nothing moves; the staff link is told the read-only key', async () => {
  const sw = await share();
  const staff = sw.open(), reader = sw.look();
  const seen = await reader.get();
  assert.deepStrictEqual([seen.status, Object.keys(seen.data).sort(), seen.data.can, Object.keys(seen.data.g).sort(), seen.data.g.reads[RID(1)].note], [200, ['can', 'g'], 'view', VIEW_KEYS, 'Morning check.']);
  assert.ok(!seen.text.includes(sw.key) && !seen.text.includes(sw.lookKey), 'a key reached the reader');
  assert.deepStrictEqual((await reader.get('?since=1')).data, { same: true, t: '1' });
  const mine = await staff.get();
  assert.deepStrictEqual([Object.keys(mine.data).sort(), mine.data.can, mine.data.look, mine.data.g], [['can', 'g', 'look'], 'edit', sw.lookKey, seen.data.g]);
  assert.ok(!mine.text.includes(sw.key), 'the staff key itself is never sent back');
  for (const action of [{ t: 'read', id: RID(9), read: READ(1, 30) }, { t: 'unread', id: RID(1) }, { t: 'unit', id: UID(9), unit: KETTLE }, { t: 'unit', id: UID(1), unit: { ...FRIDGE, limit: 990 } }, { t: 'retire', id: UID(1), on: true }, { t: 'trim' }, { t: 'details', title: 'Mine now' }, { t: 'nope' }, undefined]) {
    const r = await reader.act(action);
    assert.deepStrictEqual([r.status, r.data], [404, { error: GONE, code: 'gone' }], JSON.stringify(action));
  }
  assert.deepStrictEqual((await reader.del()).data, { error: GONE, code: 'gone' });
  const after = (await staff.get()).data.g;
  assert.deepStrictEqual([after.t, Object.keys(after.reads).length, after.units[UID(1)].limit, after.title], ['1', 1, 50, 'The Corner Café'], 'nothing moved');
  // Staff log an out-of-range reading; the reader's next read has it.
  assert.strictEqual((await staff.act({ t: 'read', id: RID(2), read: READ(1, 72, 'Sam', 'Door left open.') })).status, 200);
  const next = await reader.get('?since=1');
  assert.deepStrictEqual([next.data.g.t, C.plan(next.data.g, NOW + 1000).out.map((u) => u.name), next.data.g.reads[RID(2)].by], ['2', ['Walk-in fridge'], 'Sam']);
  const other = await share();
  assert.strictEqual((await client()('GET', `/api/l/${other.id}`, undefined, { [H]: sw.lookKey })).status, 404);
  assert.deepStrictEqual((await staff.del()).data, { ok: true });
  assert.deepStrictEqual((await reader.get()).data, { error: GONE, code: 'gone' });
});

test('two staff phones, one log: each logs and sees the other’s reading on its next read; the time on a reading is the server’s, whatever the phone says; a reading can be undone for fifteen minutes by the server’s clock and not after', async () => {
  const sw = await share();
  const a = sw.open(), b = sw.open();
  const first = await b.get();
  assert.deepStrictEqual([first.status, Object.keys(first.data.g.reads).length, first.data.g.every, first.data.g.t], [200, 1, 8, '1']);
  assert.deepStrictEqual((await b.get('?since=1')).data, { same: true, t: '1' });
  const add = await b.act({ t: 'read', id: RID(2), read: { ...READ(2, -195, 'Sam'), at: 5 }, at: 5 });
  assert.deepStrictEqual([add.status, add.data.g.reads[RID(2)].at > NOW, add.data.g.reads[RID(2)].temp, add.data.g.t], [200, true, -195, '2'], 'a time five milliseconds into 1970 was not believed');
  assert.strictEqual((await a.act({ t: 'read', id: RID(3), read: READ(1, 41) })).data.g.t, '3');
  const seen = await b.get('?since=2');
  assert.deepStrictEqual([Object.keys(seen.data.g.reads).length, seen.data.g.t], [3, '3']);
  assert.strictEqual((await a.act({ t: 'read', id: RID(3), read: READ(1, 99) })).data.g.reads[RID(3)].temp, 41, 'the same reading sent again changes nothing');
  // Undo now; not sixteen minutes later.
  assert.strictEqual((await a.act({ t: 'unread', id: RID(3) })).data.g.reads[RID(3)], undefined);
  const real = clock.now;
  try {
    clock.now = () => NOW + 16 * MIN;
    const late = await b.act({ t: 'unread', id: RID(2) });
    assert.deepStrictEqual([late.status, /part of the record now/.test(late.data.error)], [400, true]);
  } finally { clock.now = real; }
  // Units: a new one, a limit changed, one taken out of use - and then it takes no reading.
  assert.strictEqual((await a.act({ t: 'unit', id: UID(3), unit: KETTLE })).data.g.units[UID(3)].kind, 'hot');
  assert.strictEqual((await b.act({ t: 'unit', id: UID(4), unit: { ...KETTLE, name: 'SOUP kettle' } })).status, 400);
  assert.strictEqual((await b.act({ t: 'unit', id: UID(1), unit: { ...FRIDGE, limit: 80 } })).data.g.units[UID(1)].limit, 80);
  assert.strictEqual((await a.act({ t: 'retire', id: UID(3), on: true })).data.g.units[UID(3)].gone, true);
  assert.strictEqual((await b.act({ t: 'read', id: RID(4), read: READ(3, 700) })).status, 400);
  assert.strictEqual((await b.act({ t: 'read', id: RID(4), read: READ(77, 30) })).status, 400);
  const det = await a.act({ t: 'details', title: 'The Corner Café, kitchen', every: 6 });
  assert.deepStrictEqual([det.data.g.title, det.data.g.every], ['The Corner Café, kitchen', 6]);
  assert.strictEqual((await a.act({ t: 'details', deg: 'F' })).status, 400, 'the scale is fixed once there are readings');
  assert.strictEqual((await a.act({ t: 'nope' })).status, 400);
  assert.strictEqual((await a.act(undefined)).status, 400);
});

test('many taps at once: twenty phones each log a reading at the same moment and all twenty are in the record; the same reading sent twenty times is logged once', async () => {
  const sw = await share();
  const adds = await Promise.all(Array.from({ length: 20 }, (_, i) => sw.open().act({ t: 'read', id: RID(100 + i), read: READ(1 + (i % 2), i % 2 ? -190 - i : 30 + i, `S${i}`) })));
  assert.ok(adds.every((r) => r.status === 200), adds.map((r) => r.status).join());
  const g = (await sw.open().get()).data.g;
  assert.deepStrictEqual([Object.keys(g.reads).length, g.t], [21, '21']);
  const same = await Promise.all(Array.from({ length: 20 }, () => sw.open().act({ t: 'read', id: RID(500), read: READ(1, 44) })));
  assert.ok(same.every((r) => r.status === 200));
  const g2 = (await sw.open().get()).data.g;
  assert.deepStrictEqual([Object.keys(g2.reads).length, g2.t], [22, '22'], 'one write, not twenty');
  // Without the queue the same adds lose rows - the queue is what keeps them.
  const lid = G.newListId();
  await store.set('lists', lid, { reads: {}, v: 1 });
  await Promise.all([1, 2, 3].map((i) => store._unsafeUpdate('lists', lid, (cur) => ({ ...cur, reads: { ...cur.reads, [RID(i)]: 1 } }))));
  assert.ok(Object.keys((await store.get('lists', lid)).reads).length < 3);
});

test('the same 404, word for word, for an id that never was, a malformed one, a wrong key, no key, another log’s key of either kind and a log that was deleted - on every route', async () => {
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
    const r = await c(m, p, m === 'POST' ? { action: { t: 'read', id: RID(9), read: READ(1, 30) } } : undefined, h);
    assert.deepStrictEqual([r.status, r.data], [404, { error: GONE, code: 'gone' }], `${m} ${p}`);
  }
  assert.strictEqual(Object.keys((await sw.open().get()).data.g.reads).length, 1, 'nothing was changed by any of it');
  const a = sw.open(), b = sw.open();
  assert.deepStrictEqual((await a.del()).data, { ok: true });
  assert.deepStrictEqual((await b.get()).data, { error: GONE, code: 'gone' });
  assert.deepStrictEqual((await b.act({ t: 'trim' })).data, { error: GONE, code: 'gone' });
  assert.strictEqual(await store.get('lists', sw.id), null);
  assert.strictEqual((await other.open().get()).status, 200);
});

test('a log on a link is deleted by the read that finds it 400 days after its last change - a reader’s read included - and a change starts the 400 days again', async () => {
  const sw = await share();
  const p = sw.open(), reader = sw.look();
  const real = clock.now;
  try {
    clock.now = () => NOW + 399 * DAY;
    assert.strictEqual((await reader.get()).status, 200);
    assert.strictEqual((await p.act({ t: 'details', title: 'Still here' })).status, 200);
    clock.now = () => NOW + 798 * DAY;
    assert.strictEqual((await reader.get()).status, 200, 'kept: it changed on day 399; reading does not reset it');
    clock.now = () => NOW + 800 * DAY;
    assert.deepStrictEqual((await reader.get()).data, { error: GONE, code: 'gone' });
    assert.strictEqual(await store.get('lists', sw.id), null, 'and it is really gone');
  } finally { clock.now = real; }
});

test('the limiters: ten logs on a link an hour from one address; thirty distinct wrong ids or keys and an address waits, even with the right one - while a read-only page left open on a log that was switched off is not guessing', async () => {
  const c = client('203.0.113.9');
  for (let i = 0; i < LIMITS.listsPerIp; i++) assert.strictEqual((await c('POST', '/api/lists', {})).status, 200);
  const over = await c('POST', '/api/lists', {});
  assert.deepStrictEqual([over.status, /10 logs put on a link/.test(over.data.error)], [429, true]);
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

test('hostile input: a huge body is a 413, broken JSON a 400, markup and addresses never get in, a temperature is a whole number of tenths or it is refused, ids that look like object keys do nothing, and nothing the server did not mean to say is said', async () => {
  const sw = await share();
  const p = sw.open();
  const big = await p.c('POST', `/api/l/${sw.id}/act`, JSON.stringify({ action: { t: 'details', title: 'x'.repeat(600000) } }), { [H]: sw.key });
  assert.deepStrictEqual([big.status, big.data.error], [413, 'That is too much to send at once.']);
  const broken = await p.c('POST', `/api/l/${sw.id}/act`, '{"action": ', { [H]: sw.key });
  assert.deepStrictEqual([broken.status, broken.data.error], [400, 'That request could not be read.']);
  for (const text of ['<script>alert(1)</script>', `me${AT}example.com`, 'http://x.example/y', PHONE, `${RLO}<b>`]) {
    for (const action of [{ t: 'read', id: RID(9), read: READ(1, 30, text) }, { t: 'read', id: RID(9), read: READ(1, 30, 'PK', text) }, { t: 'unit', id: UID(9), unit: { ...KETTLE, name: text } }, { t: 'unit', id: UID(1), unit: { ...FRIDGE, name: text } }, { t: 'unit', id: UID(9), unit: { ...KETTLE, kind: text } }, { t: 'details', title: text }]) {
      const r = await p.act(action);
      assert.strictEqual(r.status, 400, `${action.t}: ${text}`);
      assert.ok(!r.text.includes('<script>'));
    }
  }
  for (const body of ['"3.5"', '3.55', 'null', '1e9', '-901', '[30]', '{"a":1}', 'true']) {
    assert.strictEqual((await p.c('POST', `/api/l/${sw.id}/act`, `{"action":{"t":"read","id":"${RID(9)}","read":{"u":"${UID(1)}","temp":${body},"by":"PK"}}}`, { [H]: sw.key })).status, 400, `temp ${body}`);
    assert.strictEqual((await p.c('POST', `/api/l/${sw.id}/act`, `{"action":{"t":"unit","id":"${UID(9)}","unit":{"name":"Bar fridge","kind":"cold","limit":${body}}}}`, { [H]: sw.key })).status, 400, `limit ${body}`);
  }
  for (const id of ['__proto__', 'constructor', 'units', 'reads', `${UID(1)}.limit`, '', null, 5, { a: 1 }]) {
    assert.strictEqual((await p.act({ t: 'read', id, read: READ(1, 30) })).status, 400);
    assert.strictEqual((await p.act({ t: 'read', id: RID(9), read: { ...READ(1, 30), u: id } })).status, 400);
    assert.strictEqual((await p.act({ t: 'unit', id, unit: KETTLE })).status, 400);
    assert.strictEqual((await p.act({ t: 'retire', id, on: true })).status, 404);
    assert.strictEqual((await p.act({ t: 'unread', id })).status, 200);
  }
  const g = (await p.get()).data.g;
  assert.deepStrictEqual([Object.keys(g.units).sort(), Object.keys(g.reads), g.units[UID(1)].limit, g.title, g.every, g.t], [[UID(1), UID(2)], [RID(1)], 50, 'The Corner Café', 8, '1']);
  assert.strictEqual(({}).polluted, undefined);
  const real = store.transactKeys;
  store.transactKeys = async () => { throw new Error('secret detail at /srv/app'); };
  const quiet = console.error; console.error = () => {};
  try {
    const r = await p.act({ t: 'read', id: RID(9), read: READ(1, 30) });
    assert.deepStrictEqual([r.status, r.data], [500, { error: 'Could not save that.' }]);
  } finally { store.transactKeys = real; console.error = quiet; }
});

test('the shared account is mounted like every lab app’s - and nothing in Chilled asks for it or spends from it', async () => {
  const c = client();
  const r = await c('POST', '/api/auth/register', { email: ['wren', 'example.com'].join(AT), password: 'a long enough password' });
  assert.strictEqual(r.status, 200, r.text);
  assert.strictEqual((await c('GET', '/api/auth/me')).data.signedIn, true);
  const sw = await share(undefined, c);
  assert.strictEqual((await c('GET', `/api/l/${sw.id}`)).status, 404, 'being signed in opens nothing');
  assert.strictEqual((await sw.open().get()).status, 200);
  assert.ok(identityStore);
});

test('what the store holds: logs on a link and nothing else - a name, the settings, the units, the readings with a name or initials each and the two keys; no address of any kind, no account id, no cookie, and nothing about who read it', async () => {
  const c = client();
  await c('POST', '/api/auth/register', { email: ['ivo', 'example.com'].join(AT), password: 'a long enough password' });
  const sw = await share(undefined, c);
  await sw.open(c).act({ t: 'read', id: RID(2), read: { ...READ(2, -195, 'Sam'), device: 'x', logged_by: 'Ivo', place: 'y' } });
  for (let i = 0; i < 5; i++) await sw.look().get();
  const all = JSON.parse(store._dump());
  assert.deepStrictEqual(all.map((x) => x[0]), ['lists']);
  const dump = store._dump();
  assert.ok(!dump.includes('example.com') && !dump.includes(c.ip), 'no address of either kind');
  assert.ok(!/"(device|logged_by|place|views|seen|ip|ua)":|"Ivo"/.test(dump));
  const doc = await store.get('lists', sw.id);
  assert.deepStrictEqual(Object.keys(doc).sort(), DOC_KEYS);
  assert.deepStrictEqual([doc.share, doc.look, doc.v, Object.keys(doc.reads[RID(2)]).sort()], [sw.key, sw.lookKey, 2, READ_KEYS], 'five readers looked and nothing was written');
});

/* ---------------- run ---------------- */

(async () => {
  const hostApp = express();
  hostApp.set('trust proxy', 1);
  hostApp.disable('x-powered-by');
  hostApp.use('/chilled', app);
  const server = http.createServer(hostApp).listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/chilled`;
  let failed = 0;
  for (const t of tests) {
    try { await t.fn(); console.log(`  ok  ${t.name}`); } catch (err) { failed++; console.log(`  FAIL ${t.name}\n       ${err.stack.split('\n').slice(0, 8).join('\n       ')}`); }
  }
  server.close();
  console.log(`\n${tests.length - failed}/${tests.length} passed`);
  process.exit(failed ? 1 : 0);
})();
