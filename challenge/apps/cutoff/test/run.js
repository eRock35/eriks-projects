// The rules first (text, ids and links, the calendar and the carriers'
// holidays, time zones, what a plan may hold, when an order arrives, the
// last moment to order, the door, what each side is shown, where things
// stand, the words, the example, the storage module), then the look, the
// page's promises and the copy, then end to end against the memory store:
//   CUTOFF_MEMORY=1 node test/run.js   (or `npm test`)
//
// The HTTP half drives the real Express app mounted under /cutoff, the way
// the lab mounts it, so the key's path, the parser and the limiters run as
// deployed. The server's clock is stood on one morning (`clock.now`).
// Every name here is made up; phone numbers are built from pieces so no
// file carries one.

const assert = require('assert');
const fs = require('fs');
const http = require('http');
const path = require('path');
const { spawnSync } = require('child_process');
const express = require('express');

if (process.env.CUTOFF_MEMORY !== '1') {
  console.error('run with CUTOFF_MEMORY=1');
  process.exit(1);
}

const { app, store, identityStore, clock, LIMITS } = require('../server');
const C = require('../public/cutoff-core');
const D = require('../public/demo');
const S = require('../public/cutoff-store');
const G = require('../lib/plans');

const ROOT = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const tests = [];
const test = (name, fn) => tests.push({ name, fn });
const AT = String.fromCharCode(64);
const ch = (n) => String.fromCharCode(n);
const RLO = ch(0x202E), ZW = ch(0x200B), FW_AT = ch(0xFF20);
const PHONE = ['555', '201', '3344'].join(' ');
const DAY = 86400000, HOUR = 3600000, MIN = 60000;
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

/* A plan built by hand for the rules: Noor's candle shop, in Central time,
 * on the morning of Sunday, December 13, 2026 (10:00 there). */
const NOW = Date.parse('2026-12-13T16:00:00Z');
const TZ = 'America/Chicago';
const M = (n) => `m${String(n).padStart(16, '0')}`;
const STD = M(1), EXP = M(2), OVN = M(3), VAN = M(4), PICK = M(5);
let seq = 0;
function ctx(over) { seq++; return { now: NOW + seq, role: 'host', ids: [M(100 + seq)], ...(over || {}) }; }
const blank = (over) => ({ id: 'AAAAbbbbCCCCdddd', title: 'Fern & Finch Candles', occasion: 'Christmas', target: '2026-12-24', tz: TZ, cut: 840, ships: [1, 2, 3, 4, 5], closed: [], pad: 1, note: '', after: '', live: false, v: 1, host: { name: 'Noor', keyHash: 'h' }, methods: {}, updatedAt: new Date(NOW).toISOString(), ...(over || {}) });
const act = (doc, a, over) => C.patch(doc, C.act(doc, a, ctx(over)));
const add = (doc, mid, name, kind, handle, days, more) => act(doc, { t: 'add', name, kind, handle, days, ...(more || {}) }, { ids: [mid] });
/** Standard (1 day to pack, 5 with the carrier), Express (1, 2), Overnight (0, 1), the shop's own van (1) and pickup (0). */
function five() {
  let d = blank();
  d = add(d, STD, 'Standard shipping', 'ship', 1, 5);
  d = add(d, EXP, 'Express (2-day)', 'ship', 1, 2);
  d = add(d, OVN, 'Overnight', 'ship', 0, 1);
  d = add(d, VAN, 'Local delivery', 'local', 1, 0);
  d = add(d, PICK, 'Pickup in store', 'pickup', 0, 0);
  return d;
}
const P = (over) => C.normal({ target: '2026-12-24', tz: TZ, cut: 840, ships: [1, 2, 3, 4, 5], closed: [], pad: 1, ...(over || {}) });
const ship = (handle, days, sat) => ({ kind: 'ship', handle, days, sat: Boolean(sat) });
const at = (day, hhmm, tz) => C.instantOf(day, C.cleanCut(hhmm), tz || TZ);
const byId = (s, mid) => s.rows.find((r) => r.mid === mid);

test('text: cleaned to one line and a length; an email address, a link, a phone number and markup are refused with a reason, never quietly changed; invisible marks are dropped; your own name is letters', () => {
  assert.strictEqual(C.line('  Fern   &\n Finch  ', 60), 'Fern & Finch');
  assert.strictEqual(C.line(`Fern${ZW}${RLO} Finch`, 60), 'Fern Finch');
  assert.strictEqual(C.line('<b>Fern</b>', 60), 'Fern');
  assert.strictEqual(C.line('abcdefgh', 4), 'abcd');
  assert.match(C.refuse(`write to noor${AT}example.com`), /email/);
  assert.match(C.refuse(`noor${FW_AT}example.com`), /email/);
  assert.match(C.refuse('see www.example.com'), /links/);
  assert.match(C.refuse('see https://example.com'), /links/);
  assert.match(C.refuse(`call ${PHONE}`), /phone/);
  assert.match(C.refuse('a <b> b'), /markup/);
  assert.strictEqual(C.refuse('Free gift wrap on every order over $40.'), '');
  throwsWith(() => C.field(`call ${PHONE}`, 60, 'The note'), 400, /^The note: No phone/);
  assert.strictEqual(C.cleanName('  noor  '), 'noor');
  assert.strictEqual(C.cleanName('Noor 2'), 'Noor');
  assert.strictEqual(C.cleanName('1234'), '');
  assert.strictEqual(C.cleanName(`n${AT}x.com`), '');
  assert.strictEqual(C.cleanName('<script>'), '');
  assert.strictEqual(C.esc('<a href="x">&\'</a>'), '&lt;a href=&quot;x&quot;&gt;&amp;&#39;&lt;/a&gt;');
  assert.strictEqual(C.nameKey('Standard  Shipping!'), C.nameKey('standard shipping'));
  assert.deepStrictEqual([C.plural(1, 'day'), C.plural(2, 'day'), C.plural(0, 'day')], ['1 day', '2 days', '0 days']);
});

test('ids and links: an option’s id is safe as a key inside a document; the customers’ link carries the plan’s id and nothing else, and only a whole, well-formed link is read', () => {
  assert.ok(C.isMid(M(1)) && !C.isMid('__proto__') && !C.isMid('m123') && !C.isMid(`${M(1)}.x`) && !C.isMid(7));
  assert.ok(C.isPlanId('AAAAbbbbCCCCdddd') && !C.isPlanId('AAAAbbbbCCCCddd') && !C.isPlanId('AAAAbbbbCCCC/ddd') && !C.isPlanId(null));
  let n = 0;
  const id = C.newMid(() => (n++) % 16);
  assert.ok(C.isMid(id));
  const link = C.shopLink('https://x.test/cutoff/', 'AAAAbbbbCCCCdddd');
  assert.strictEqual(link, 'https://x.test/cutoff/#c=AAAAbbbbCCCCdddd');
  assert.deepStrictEqual(C.parseLink('#c=AAAAbbbbCCCCdddd'), { id: 'AAAAbbbbCCCCdddd' });
  assert.deepStrictEqual(C.parseLink('c=AAAAbbbbCCCCdddd'), { id: 'AAAAbbbbCCCCdddd' });
  for (const bad of ['', '#c=short', '#c=AAAAbbbbCCCCdddd.extra', '#x=AAAAbbbbCCCCdddd', '#c=AAAAbbbbCCCCddd!', null, 5]) assert.strictEqual(C.parseLink(bad), null);
});

test('the calendar: days are squares on the shop’s calendar; the six days no major U.S. carrier moves parcels are found for any year - checked against 2026, 2027 and 2028', () => {
  assert.strictEqual(C.cleanDay('2026-12-24'), '2026-12-24');
  for (const bad of ['2026-02-30', '2026-13-01', '24/12/2026', '', null, '1999-01-01', '2026-1-1']) assert.strictEqual(C.cleanDay(bad), '');
  assert.strictEqual(C.addDays('2026-12-31', 1), '2027-01-01');
  assert.strictEqual(C.addDays('2028-03-01', -1), '2028-02-29');
  assert.strictEqual(C.daysBetween('2026-12-13', '2026-12-24'), 11);
  // Against the real calendar: December 24, 2026 is a Thursday.
  assert.strictEqual(new Date(2026, 11, 24).getDay(), 4);
  assert.deepStrictEqual([C.dowOf('2026-12-24'), C.dayWords('2026-12-24'), C.dayWords('2026-12-24', true)], [4, 'Thu, Dec 24', 'Thursday, December 24']);
  assert.deepStrictEqual(C.holidays(2026), ['2026-01-01', '2026-05-25', '2026-07-04', '2026-09-07', '2026-11-26', '2026-12-25']);
  assert.deepStrictEqual(C.holidays(2027), ['2027-01-01', '2027-05-31', '2027-07-04', '2027-09-06', '2027-11-25', '2027-12-25']);
  assert.deepStrictEqual(C.holidays(2028), ['2028-01-01', '2028-05-29', '2028-07-04', '2028-09-04', '2028-11-23', '2028-12-25']);
  for (const y of [2026, 2027, 2028, 2031]) {
    const h = C.holidays(y);
    assert.deepStrictEqual([C.dowOf(h[1]), C.dowOf(h[3]), C.dowOf(h[4])], [1, 1, 4], 'Memorial Day and Labor Day are Mondays, Thanksgiving a Thursday');
    assert.ok(C.addDays(h[1], 7).slice(5, 7) === '06' && C.addDays(h[3], -7).slice(5, 7) === '08', 'the LAST Monday of May, the FIRST of September');
    assert.ok(Number(h[4].slice(8)) >= 22 && Number(h[4].slice(8)) <= 28, 'the fourth Thursday');
  }
  assert.deepStrictEqual([C.holidayName('2026-12-25'), C.holidayName('2026-11-26'), C.holidayName('2026-12-24')], ['Christmas Day', 'Thanksgiving', '']);
  assert.strictEqual(C.HOLIDAY_NAMES.length, 6);
});

test('time zones: an hour on the shop’s own clock is one instant everywhere, in winter and in summer, either side of the clocks changing; the cut-off is a time of day from 00:01 to 23:59', () => {
  // 2 PM in Chicago in December is 20:00 UTC; in July it is 19:00 UTC.
  assert.strictEqual(at('2026-12-15', '14:00'), Date.parse('2026-12-15T20:00:00Z'));
  assert.strictEqual(at('2026-07-01', '14:00'), Date.parse('2026-07-01T19:00:00Z'));
  assert.strictEqual(at('2026-12-15', '14:00', 'Europe/London'), Date.parse('2026-12-15T14:00:00Z'));
  assert.strictEqual(at('2026-12-15', '14:00', 'Australia/Sydney'), Date.parse('2026-12-15T03:00:00Z'));
  assert.strictEqual(at('2026-12-15', '14:00', 'UTC'), Date.parse('2026-12-15T14:00:00Z'));
  // The day the clocks go forward (March 8, 2026) and back (November 1).
  assert.strictEqual(at('2026-03-08', '14:00'), Date.parse('2026-03-08T19:00:00Z'));
  assert.strictEqual(at('2026-11-01', '14:00'), Date.parse('2026-11-01T20:00:00Z'));
  for (const tz of C.ZONES.map((z) => z[0])) {
    assert.ok(C.isZone(tz), tz);
    for (const day of ['2026-12-15', '2026-06-15', '2026-03-08', '2026-11-01']) for (const min of [1, 600, 840, 1439]) {
      const l = C.localOf(C.instantOf(day, min, tz), tz);
      assert.deepStrictEqual([l.day, l.min], [day, min], `${tz} ${day} ${min}`);
    }
  }
  assert.deepStrictEqual(C.localOf(NOW, TZ), { day: '2026-12-13', min: 600, sec: 0 });
  assert.strictEqual(C.offsetAt(TZ, NOW), -6 * HOUR);
  assert.strictEqual(C.offsetAt('Asia/Kolkata', NOW), 5.5 * HOUR);
  for (const bad of ['Mars/Olympus', '', null, 'America/Chicago; DROP', '../etc', 'x'.repeat(50), 7]) assert.ok(!C.isZone(bad), String(bad));
  assert.deepStrictEqual([C.zoneName(TZ, NOW), C.zoneName(TZ, at('2026-07-01', '14:00'))], ['CST', 'CDT']);
  assert.deepStrictEqual(['14:00', '09:30', '23:59', '00:01', '0:05'].map(C.cleanCut), [840, 570, 1439, 1, 5]);
  assert.deepStrictEqual(['00:00', '24:00', '12:60', 'noon', '', null, 0, 1440, 3.5].map(C.cleanCut), [0, 0, 0, 0, 0, 0, 0, 0, 0]);
  assert.strictEqual(C.cleanCut(840), 840);
  assert.deepStrictEqual([840, 870, 0, 720, 1439, 5].map(C.timeWords), ['2 PM', '2:30 PM', '12 AM', '12 PM', '11:59 PM', '12:05 AM']);
  assert.deepStrictEqual([840, 5].map(C.timeField), ['14:00', '00:05']);
  assert.strictEqual(C.whenWords(at('2026-12-15', '14:00'), TZ), 'Tue, Dec 15 at 2 PM CST');
  assert.strictEqual(C.whenWords(at('2026-12-15', '14:00'), TZ, true), 'Tuesday, December 15 at 2 PM CST');
  assert.deepStrictEqual([30000, 9 * MIN, HOUR, 3 * HOUR + 12 * MIN, DAY, DAY + 6 * HOUR + 5 * MIN, 2 * DAY + 4 * HOUR, 5 * DAY].map(C.leftWords),
    ['less than a minute', '9 minutes', '1 hour', '3 hours 12 minutes', '1 day', '1 day 6 hours', '2 days 4 hours', '5 days']);
});

test('what a plan may hold: a shop’s name (or "My shop"), an occasion, a day still to come and within a year, a zone the platform knows, a cut-off hour, at least one packing day, 0 to 3 days to spare, two lines for customers - anything left out is the default, anything typed wrong is refused with the reason', () => {
  const d = C.cleanPlan({}, '2026-12-13');
  assert.deepStrictEqual(d, { title: 'My shop', occasion: 'Christmas', target: '2026-12-24', tz: 'America/New_York', cut: 840, ships: [1, 2, 3, 4, 5], pad: 1, note: '', after: '' });
  assert.strictEqual(C.defaultTarget('2026-12-24'), '2026-12-24');
  assert.strictEqual(C.defaultTarget('2026-12-25'), '2027-12-24');
  assert.strictEqual(C.defaultTarget('2027-03-01'), '2027-12-24');
  const full = C.cleanPlan({ title: ' Fern & Finch ', occasion: 'New Year', target: '2026-12-31', tz: TZ, cut: '16:30', ships: [6, 1, 1, 3, 9, 'x'], pad: 0, note: 'Free gift wrap.', after: 'Gift cards any time.' }, '2026-12-13');
  assert.deepStrictEqual(full, { title: 'Fern & Finch', occasion: 'New Year', target: '2026-12-31', tz: TZ, cut: 990, ships: [1, 3, 6], pad: 0, note: 'Free gift wrap.', after: 'Gift cards any time.' });
  assert.strictEqual(C.cleanPlan({ tz: 'Mars/Olympus' }, '2026-12-13').tz, 'America/New_York');
  assert.strictEqual(C.cleanPlan({ target: '2026-12-12' }, '2026-12-13').target, '2026-12-12', 'yesterday is allowed: the phone may be a zone ahead of the server');
  throwsWith(() => C.cleanPlan({ target: '2026-12-01' }, '2026-12-13'), 400, /already gone/);
  throwsWith(() => C.cleanPlan({ target: '2028-01-01' }, '2026-12-13'), 400, /more than a year/);
  throwsWith(() => C.cleanPlan({ target: 'Christmas' }, '2026-12-13'), 400, /Pick the day/);
  throwsWith(() => C.cleanPlan({ cut: '25:00' }, '2026-12-13'), 400, /cut-off time/);
  throwsWith(() => C.cleanPlan({ ships: [] }, '2026-12-13'), 400, /at least one day/);
  throwsWith(() => C.cleanPlan({ ships: 'weekdays' }, '2026-12-13'), 400, /at least one day/);
  throwsWith(() => C.cleanPlan({ pad: 4 }, '2026-12-13'), 400, /Days to spare/);
  throwsWith(() => C.cleanPlan({ pad: '1' }, '2026-12-13'), 400, /Days to spare/);
  throwsWith(() => C.cleanPlan({ title: `call ${PHONE}` }, '2026-12-13'), 400, /shop’s name: No phone/);
  throwsWith(() => C.cleanPlan({ note: `noor${AT}example.com` }, '2026-12-13'), 400, /The note: No email/);
  throwsWith(() => C.cleanPlan({ after: 'www.example.com' }, '2026-12-13'), 400, /links/);
  assert.deepStrictEqual(C.cleanClosed(['2026-12-21', '2026-12-21', 'x', '2026-02-30', '2026-12-18']), ['2026-12-18', '2026-12-21']);
});

test('an option: a name customers know, how it gets there, 0-10 packing days, 1-30 carrier days for a carrier (none for the shop’s own delivery or pickup), Saturdays only for a carrier; the seven starting points are just that', () => {
  assert.deepStrictEqual(C.cleanMethod({ name: ' Standard  shipping ', kind: 'ship', handle: 1, days: 5 }), { name: 'Standard shipping', kind: 'ship', handle: 1, days: 5, sat: false });
  assert.deepStrictEqual(C.cleanMethod({ name: 'Van', kind: 'local', handle: 2, days: 9, sat: true }), { name: 'Van', kind: 'local', handle: 2, days: 0, sat: false });
  assert.deepStrictEqual(C.cleanMethod({ name: 'Counter', kind: 'pickup', handle: 0 }), { name: 'Counter', kind: 'pickup', handle: 0, days: 0, sat: false });
  assert.strictEqual(C.cleanMethod({ name: 'Post', kind: 'teleport', days: 3 }).kind, 'ship');
  assert.strictEqual(C.cleanMethod({ name: 'Post', days: 3, sat: true }).sat, true);
  assert.strictEqual(C.cleanMethod({ name: 'Post', days: 3, sat: 'yes' }).sat, false);
  throwsWith(() => C.cleanMethod({ name: '', days: 3 }), 400, /Give it a name/);
  throwsWith(() => C.cleanMethod({ name: '!!!', days: 3 }), 400, /Give it a name/);
  throwsWith(() => C.cleanMethod({ name: 'Post', days: 0 }), 400, /Days with the carrier/);
  throwsWith(() => C.cleanMethod({ name: 'Post', days: 31 }), 400, /Days with the carrier/);
  throwsWith(() => C.cleanMethod({ name: 'Post', days: 2.5 }), 400, /Days with the carrier/);
  throwsWith(() => C.cleanMethod({ name: 'Post' }), 400, /Days with the carrier/);
  throwsWith(() => C.cleanMethod({ name: 'Post', days: 3, handle: 11 }), 400, /Days to pack/);
  throwsWith(() => C.cleanMethod({ name: 'Post', days: 3, handle: -1 }), 400, /Days to pack/);
  throwsWith(() => C.cleanMethod({ name: `ring ${PHONE}`, days: 3 }), 400, /phone/);
  assert.deepStrictEqual(C.PRESETS.map((p) => p[0]), ['economy', 'standard', 'priority', 'express', 'overnight', 'local', 'pickup']);
  for (const p of C.PRESETS) assert.doesNotThrow(() => C.cleanMethod({ name: p[1], kind: p[2], handle: p[3], days: p[4] }), p[0]);
  const s = C.starter(['pickup', 'standard', 'nonsense'], C.PRESETS.map((_p, i) => M(i + 1)), 1000);
  assert.deepStrictEqual(Object.values(s).map((m) => [m.name, m.kind, m.handle, m.days, m.on]), [['Standard shipping', 'ship', 1, 5, true], ['Pickup in store', 'pickup', 0, 0, true]]);
  assert.deepStrictEqual(C.starter(undefined, [], 0), {});
  assert.deepStrictEqual(C.starter('standard', [M(1)], 0), {}, 'a list, not a word');
  throwsWith(() => C.starter(['standard'], ['nope'], 0), 500);
});

test('when an order arrives, worked forward: before the cut-off hour on a packing day it counts that day, after it (or on a day the shop is shut) the next; then the packing days; then carrier days - Monday to Friday, never a carrier holiday, Saturday only if the option says so', () => {
  const p = P();
  // Monday 10 AM, a day to pack, five carrier days: Mon -> packed Tue -> Tue + 5 = the next Tuesday.
  assert.deepStrictEqual(C.arrival(p, ship(1, 5), at('2026-12-14', '10:00')), { counted: '2026-12-14', ship: '2026-12-15', arrive: '2026-12-22' });
  // The same order a minute before the cut-off, at it and after it.
  assert.strictEqual(C.arrival(p, ship(1, 5), at('2026-12-14', '13:59')).counted, '2026-12-14');
  assert.strictEqual(C.arrival(p, ship(1, 5), at('2026-12-14', '14:00')).counted, '2026-12-15');
  assert.strictEqual(C.arrival(p, ship(1, 5), at('2026-12-14', '22:00')).counted, '2026-12-15');
  // Sunday morning counts on Monday; Friday evening too.
  assert.strictEqual(C.arrival(p, ship(0, 1), NOW).counted, '2026-12-14');
  assert.deepStrictEqual(C.arrival(p, ship(0, 1), at('2026-12-18', '15:00')), { counted: '2026-12-21', ship: '2026-12-21', arrive: '2026-12-22' });
  // Packed the same day, overnight: Tuesday -> Wednesday.
  assert.deepStrictEqual(C.arrival(p, ship(0, 1), at('2026-12-22', '09:00')), { counted: '2026-12-22', ship: '2026-12-22', arrive: '2026-12-23' });
  // Christmas Day is a Friday: an overnight parcel sent on the 24th is there on Monday the 28th.
  assert.strictEqual(C.arrival(p, ship(0, 1), at('2026-12-24', '09:00')).arrive, '2026-12-28');
  // ...or on Saturday the 26th, with a carrier that works Saturdays.
  assert.strictEqual(C.arrival(p, ship(0, 1, true), at('2026-12-24', '09:00')).arrive, '2026-12-26');
  // A day the shop is shut is not a packing day: Monday's order counts on Tuesday.
  const shut = P({ closed: ['2026-12-14'] });
  assert.deepStrictEqual(C.arrival(shut, ship(1, 2), at('2026-12-14', '09:00')), { counted: '2026-12-15', ship: '2026-12-16', arrive: '2026-12-18' });
  // A shop that packs on Saturday still waits for a carrier day to hand it over.
  const sat = P({ ships: [1, 2, 3, 4, 5, 6] });
  assert.deepStrictEqual(C.arrival(sat, ship(0, 2), at('2026-12-19', '09:00')), { counted: '2026-12-19', ship: '2026-12-21', arrive: '2026-12-23' });
  assert.deepStrictEqual(C.arrival(sat, ship(0, 2, true), at('2026-12-19', '09:00')), { counted: '2026-12-19', ship: '2026-12-19', arrive: '2026-12-22' });
  // The shop's own delivery and pickup are there the day they are packed - Saturdays included, if the shop packs then.
  assert.deepStrictEqual(C.arrival(sat, { kind: 'local', handle: 1, days: 0 }, at('2026-12-18', '09:00')), { counted: '2026-12-18', ship: '2026-12-19', arrive: '2026-12-19' });
  assert.deepStrictEqual(C.arrival(p, { kind: 'pickup', handle: 0, days: 0 }, at('2026-12-24', '13:59')), { counted: '2026-12-24', ship: '2026-12-24', arrive: '2026-12-24' });
  // The shop's clock, not the server's: 2 PM in Sydney is 03:00 UTC.
  const syd = P({ tz: 'Australia/Sydney' });
  assert.strictEqual(C.arrival(syd, ship(0, 1), Date.parse('2026-12-15T02:59:00Z')).counted, '2026-12-15');
  assert.strictEqual(C.arrival(syd, ship(0, 1), Date.parse('2026-12-15T03:00:00Z')).counted, '2026-12-16');
  // A shop that never packs has no answer.
  assert.strictEqual(C.arrival(P({ ships: [] }), ship(0, 1), NOW), null);
  assert.ok(C.carrierDay('2026-12-23', ship(0, 1)) && !C.carrierDay('2026-12-25', ship(0, 1)) && !C.carrierDay('2026-12-26', ship(0, 1)) && C.carrierDay('2026-12-26', ship(0, 1, true)) && !C.carrierDay('2026-12-27', ship(0, 1, true)));
});

test('the last moment to order: for Christmas Eve 2026 with a day to spare - standard by Tuesday the 15th, express by Friday the 18th, overnight by Tuesday the 22nd, the shop’s own van by Wednesday the 23rd, pickup on the day itself - each at 2 PM on the shop’s clock', () => {
  const g = C.view(five(), 'host'), s = C.state(g, NOW);
  const got = Object.fromEntries(s.rows.map((r) => [r.name, [C.whenWords(r.c.at, TZ), r.c.ship, r.c.arrive]]));
  assert.deepStrictEqual(got, {
    'Standard shipping': ['Tue, Dec 15 at 2 PM CST', '2026-12-16', '2026-12-23'],
    'Express (2-day)': ['Fri, Dec 18 at 2 PM CST', '2026-12-21', '2026-12-23'],
    Overnight: ['Tue, Dec 22 at 2 PM CST', '2026-12-22', '2026-12-23'],
    'Local delivery': ['Wed, Dec 23 at 2 PM CST', '2026-12-24', '2026-12-24'],
    'Pickup in store': ['Thu, Dec 24 at 2 PM CST', '2026-12-24', '2026-12-24'],
  });
  assert.deepStrictEqual(s.rows.map((r) => r.mid), [STD, EXP, OVN, VAN, PICK], 'soonest first');
  // No day to spare: a carrier's parcel may land on the 24th itself, so each closes a day later.
  const tight = C.state({ ...g, pad: 0 }, NOW);
  assert.deepStrictEqual([STD, EXP, OVN].map((m) => C.localOf(byId(tight, m).c.at, TZ).day), ['2026-12-16', '2026-12-21', '2026-12-23']);
  assert.strictEqual(C.localOf(byId(tight, PICK).c.at, TZ).day, '2026-12-24', 'pickup never had a day to spare');
  // Shut on Tuesday the 15th: standard closes on Monday instead.
  const shut = C.state({ ...g, closed: ['2026-12-15'] }, NOW);
  assert.strictEqual(C.whenWords(byId(shut, STD).c.at, TZ), 'Mon, Dec 14 at 2 PM CST');
  // A later cut-off hour moves the hour, not the day.
  assert.strictEqual(C.whenWords(byId(C.state({ ...g, cut: 1020 }, NOW), STD).c.at, TZ), 'Tue, Dec 15 at 5 PM CST');
  // A carrier that works Saturdays buys express a day: Sat 19 and Mon 21 are its two days after Friday.
  const satG = C.clone(g); satG.methods[EXP].sat = true;
  assert.deepStrictEqual([C.localOf(byId(C.state(satG, NOW), EXP).c.at, TZ).day, byId(C.state(satG, NOW), EXP).c.ship], ['2026-12-18', '2026-12-21']);
  // 2027: Christmas Eve is a Friday. 2028: a Sunday - a carrier's parcel has to land by Friday the 22nd.
  assert.strictEqual(C.dowOf('2027-12-24'), 5);
  const y27 = C.state({ ...g, target: '2027-12-24' }, Date.parse('2027-12-01T16:00:00Z'));
  assert.deepStrictEqual([STD, OVN, PICK].map((m) => C.dayWords(byId(y27, m).c.day)), ['Wed, Dec 15', 'Wed, Dec 22', 'Fri, Dec 24']);
  const y28 = C.state({ ...g, target: '2028-12-24' }, Date.parse('2028-12-01T16:00:00Z'));
  assert.deepStrictEqual([STD, OVN, VAN, PICK].map((m) => [C.dayWords(byId(y28, m).c.day), byId(y28, m).c.arrive]), [['Thu, Dec 14', '2028-12-22'], ['Thu, Dec 21', '2028-12-22'], ['Thu, Dec 21', '2028-12-22'], ['Fri, Dec 22', '2028-12-22']]);
  // Thanksgiving week: the Thursday is not a carrier day.
  const tg = C.cutoffOf(P({ target: '2026-11-27', pad: 0 }), ship(0, 2));
  assert.deepStrictEqual([tg.day, tg.ship, tg.arrive], ['2026-11-24', '2026-11-24', '2026-11-27']);
  // No day works for a shop that never packs, or with no day set.
  assert.strictEqual(C.cutoffOf(P({ ships: [] }), ship(0, 1)), null);
  assert.strictEqual(C.cutoffOf(P({ target: '' }), ship(0, 1)), null);
});

test('the cut-off and the arrival can never disagree: across 400 made-up shops, an order a minute before the last moment arrives in time, and one placed at it does not', () => {
  let seed = 20261213;
  const rnd = (n) => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed % n; };
  const zones = C.ZONES.map((z) => z[0]);
  let checked = 0, none = 0;
  for (let i = 0; i < 400; i++) {
    const ships = [0, 1, 2, 3, 4, 5, 6].filter(() => rnd(3) > 0);
    if (!ships.length) ships.push(rnd(7));
    const target = C.addDays('2026-01-10', rnd(1000));
    const closed = Array.from({ length: rnd(5) }, () => C.addDays(target, -rnd(20)));
    const p = P({ target, tz: zones[rnd(zones.length)], cut: 1 + rnd(1439), ships, closed, pad: rnd(4) });
    const kind = ['ship', 'ship', 'local', 'pickup'][rnd(4)];
    const m = { kind, handle: rnd(6), days: kind === 'ship' ? 1 + rnd(10) : 0, sat: kind === 'ship' && rnd(2) === 1 };
    const c = C.cutoffOf(p, m);
    if (!c) {
      // The one way no day works: a shop that packs only on days its carrier does not collect.
      assert.ok(kind === 'ship' && ships.every((d) => d === 0 || (d === 6 && !m.sat)), `shop ${i} has a last moment`);
      none++;
      continue;
    }
    const limit = C.limitDay(p, m);
    const before = C.arrival(p, m, c.at - MIN), on = C.arrival(p, m, c.at), early = C.arrival(p, m, c.at - 9 * DAY);
    assert.ok(before.arrive <= limit, `shop ${i}: a minute before arrives ${before.arrive}, limit ${limit}`);
    assert.ok(on.arrive > limit, `shop ${i}: at the cut-off arrives ${on.arrive}, limit ${limit}`);
    assert.ok(early.arrive <= before.arrive, `shop ${i}: earlier is never later`);
    assert.deepStrictEqual([c.ship, c.arrive], [before.ship, before.arrive]);
    assert.deepStrictEqual([C.localOf(c.at, p.tz).day, C.localOf(c.at, p.tz).min], [c.day, p.cut]);
    assert.ok(C.shopDay(p, c.day) && C.shopDay(p, c.ship), 'counted and packed on packing days');
    if (kind === 'ship') assert.ok(C.carrierDay(c.ship, m) && C.carrierDay(c.arrive, m), 'handed over and delivered on carrier days');
    checked++;
  }
  assert.ok(checked + none === 400 && none < 10, `${none} shops with no day`);
});

test('adding, changing, switching off and removing an option: only whoever started the plan; the same name twice is refused, by any spelling; eight and the plan is full; the same thing twice writes nothing', () => {
  let d = blank();
  const c = C.act(d, { t: 'add', name: 'Standard shipping', kind: 'ship', handle: 1, days: 5 }, ctx({ ids: [STD], now: 77 }));
  assert.deepStrictEqual(c, { set: { [`methods.${STD}`]: { name: 'Standard shipping', kind: 'ship', handle: 1, days: 5, sat: false, on: true, at: 77 } }, del: [], made: STD });
  d = C.patch(d, c);
  throwsWith(() => C.act(d, { t: 'add', name: 'standard  SHIPPING', days: 3 }, ctx()), 409, /already an option/);
  throwsWith(() => C.act(d, { t: 'add', name: 'Post', days: 3 }, ctx({ ids: [STD] })), 500);
  throwsWith(() => C.act(d, { t: 'add', name: 'Post', days: 3 }, ctx({ ids: ['__proto__'] })), 500);
  d = add(d, EXP, 'Express', 'ship', 1, 2);
  // Edit: only what changed is written.
  assert.deepStrictEqual(C.act(d, { t: 'edit', mid: EXP, name: 'Express', kind: 'ship', handle: 1, days: 2 }, ctx()), { set: {}, del: [] });
  assert.deepStrictEqual(C.act(d, { t: 'edit', mid: EXP, name: 'Express post', kind: 'ship', handle: 0, days: 2, sat: true }, ctx()).set, { [`methods.${EXP}.name`]: 'Express post', [`methods.${EXP}.handle`]: 0, [`methods.${EXP}.sat`]: true });
  assert.deepStrictEqual(C.act(d, { t: 'edit', mid: EXP, name: 'Express', kind: 'pickup', handle: 1 }, ctx()).set, { [`methods.${EXP}.kind`]: 'pickup', [`methods.${EXP}.days`]: 0 });
  throwsWith(() => C.act(d, { t: 'edit', mid: EXP, name: 'Standard Shipping', days: 2 }, ctx()), 409, /already an option/);
  throwsWith(() => C.act(d, { t: 'edit', mid: M(99), name: 'X', days: 2 }, ctx()), 404);
  throwsWith(() => C.act(d, { t: 'edit', mid: '__proto__', name: 'X', days: 2 }, ctx()), 404);
  // Toggle.
  assert.deepStrictEqual(C.act(d, { t: 'toggle', mid: EXP, on: true }, ctx()), { set: {}, del: [] });
  assert.deepStrictEqual(C.act(d, { t: 'toggle', mid: EXP, on: false }, ctx()).set, { [`methods.${EXP}.on`]: false });
  throwsWith(() => C.act(d, { t: 'toggle', mid: EXP, on: 'no' }, ctx()), 400);
  // Remove.
  const gone = act(d, { t: 'remove', mid: EXP });
  assert.deepStrictEqual(Object.keys(gone.methods), [STD]);
  throwsWith(() => C.act(gone, { t: 'remove', mid: EXP }, ctx()), 404);
  // Full at eight.
  let full = blank();
  for (let i = 0; i < C.LIMITS.methods; i++) full = add(full, M(i + 1), `Option ${i + 1}`, 'ship', 1, 3);
  throwsWith(() => C.act(full, { t: 'add', name: 'One more', days: 3 }, ctx()), 409, /full: 8 options/);
  // A customer, or nobody, changes nothing.
  for (const a of [{ t: 'add', name: 'Post', days: 3 }, { t: 'edit', mid: STD, name: 'X', days: 2 }, { t: 'toggle', mid: STD, on: false }, { t: 'remove', mid: STD }, { t: 'details', title: 'X' }, { t: 'closed', days: [] }, { t: 'publish', on: true }]) {
    throwsWith(() => C.act(d, a, ctx({ role: 'guest' })), 403, /Only whoever started/);
    throwsWith(() => C.act(d, a, undefined), 403);
  }
  for (const bad of [null, 'add', {}, { t: 7 }, { t: 'explode' }, { t: 'constructor' }]) throwsWith(() => C.act(d, bad, ctx()), 400, /not something Cutoff can do/);
});

test('the details, the days the shop is shut and publishing: only what changed is written; a day that has gone, an empty week and a made-up day are refused; twenty shut days at most', () => {
  const d = five();
  const same = { t: 'details', title: d.title, occasion: d.occasion, target: d.target, tz: d.tz, cut: d.cut, ships: d.ships, pad: d.pad, note: d.note, after: d.after, name: 'Noor' };
  assert.deepStrictEqual(C.act(d, same, ctx()), { set: {}, del: [] });
  assert.deepStrictEqual(C.act(d, { ...same, target: '2026-12-31', occasion: 'New Year', cut: '16:00', ships: [1, 2, 3, 4, 5, 6], pad: 0, note: 'Free gift wrap.', name: 'Nora' }, ctx()).set,
    { occasion: 'New Year', target: '2026-12-31', cut: 960, ships: [1, 2, 3, 4, 5, 6], pad: 0, note: 'Free gift wrap.', 'host.name': 'Nora' });
  throwsWith(() => C.act(d, { ...same, target: '2026-11-01' }, ctx()), 400, /already gone/);
  throwsWith(() => C.act(d, { ...same, ships: [] }, ctx()), 400, /at least one day/);
  throwsWith(() => C.act(d, { ...same, name: '123' }, ctx()), 400, /first name/);
  throwsWith(() => C.act(d, { ...same, note: `ring ${PHONE}` }, ctx()), 400, /phone/);
  // Closed days: the whole list, cleaned and in order.
  assert.deepStrictEqual(C.act(d, { t: 'closed', days: ['2026-12-21', '2026-12-18', '2026-12-21'] }, ctx()).set, { closed: ['2026-12-18', '2026-12-21'] });
  assert.deepStrictEqual(C.act(d, { t: 'closed', days: [] }, ctx()), { set: {}, del: [] });
  throwsWith(() => C.act(d, { t: 'closed', days: ['2026-02-30'] }, ctx()), 400, /from the calendar/);
  throwsWith(() => C.act(d, { t: 'closed', days: 'monday' }, ctx()), 400);
  throwsWith(() => C.act(d, { t: 'closed', days: Array.from({ length: 21 }, (_x, i) => C.addDays('2026-12-01', i)) }, ctx()), 409, /more than 20/);
  // Publish.
  assert.deepStrictEqual(C.act(d, { t: 'publish', on: true }, ctx()).set, { live: true });
  assert.deepStrictEqual(C.act(d, { t: 'publish', on: false }, ctx()), { set: {}, del: [] });
  assert.deepStrictEqual(C.act({ ...d, live: true }, { t: 'publish', on: false }, ctx()).set, { live: false });
  throwsWith(() => C.act(d, { t: 'publish', on: 1 }, ctx()), 400);
});

test('what each side is shown: the owner gets everything; a customer the published plan and only the options that are on - never the owner’s name, an option that is off, a key hash or an account tag; a plan that is not published shows a customer nothing', () => {
  let d = five();
  d.host.owner = 'tag';
  d = act(d, { t: 'toggle', mid: OVN, on: false });
  const h = C.view(d, 'host');
  assert.deepStrictEqual(Object.keys(h).sort(), ['after', 'closed', 'cut', 'host', 'id', 'live', 'methods', 'note', 'occasion', 'pad', 'role', 'ships', 't', 'target', 'title', 'tz']);
  assert.deepStrictEqual(h.host, { name: 'Noor' });
  assert.strictEqual(Object.keys(h.methods).length, 5);
  assert.strictEqual(C.view(d, 'guest'), null, 'not published');
  assert.strictEqual(C.view(d, 'anyone'), null);
  d = act(d, { t: 'publish', on: true });
  const g = C.view(d, 'guest');
  assert.deepStrictEqual(Object.keys(g).sort(), ['after', 'closed', 'cut', 'id', 'methods', 'note', 'occasion', 'pad', 'role', 'ships', 't', 'target', 'title', 'tz']);
  assert.deepStrictEqual(Object.keys(g.methods), [STD, EXP, VAN, PICK]);
  assert.ok(!/Noor|keyHash|owner|"h"|tag/.test(JSON.stringify(g)));
  assert.ok(!/keyHash|owner|tag/.test(JSON.stringify(C.view(d, 'host'))));
  // The owner's preview is exactly what a customer is sent.
  assert.deepStrictEqual(C.guestOf(C.view(d, 'host')), g);
  // A stored option with odd values is shown as something the rules can use.
  const odd = C.view({ ...d, methods: { [STD]: { name: 7, kind: 'x', handle: 99, days: 'a', sat: 'yes' }, junk: 5, __proto__: null } }, 'host');
  assert.deepStrictEqual(odd.methods[STD], { name: '7', kind: 'ship', handle: 0, days: 1, sat: false, on: true, at: 0 });
  assert.deepStrictEqual(Object.keys(odd.methods), [STD]);
});

test('where things stand, worked out on every read and never stored: what is open, what closes next, what an order placed right now would do - and each option closes at its own moment, to the minute', () => {
  const g = C.view(five(), 'host');
  let s = C.state(g, NOW);
  assert.deepStrictEqual([s.n, s.on.length, s.open.length, s.next.mid, s.last.mid, s.over, s.past, s.daysTo, s.today, s.zone], [5, 5, 5, STD, PICK, false, false, 11, '2026-12-13', 'CST']);
  assert.strictEqual(s.next.left, at('2026-12-15', '14:00') - NOW);
  assert.strictEqual(C.leftWords(s.next.left), '2 days 4 hours');
  assert.ok(s.rows.every((r) => r.open && r.inTime));
  assert.deepStrictEqual(byId(s, STD).now, { counted: '2026-12-14', ship: '2026-12-15', arrive: '2026-12-22' });
  // A minute before standard closes, and at the moment it does.
  s = C.state(g, at('2026-12-15', '13:59'));
  assert.deepStrictEqual([byId(s, STD).open, byId(s, STD).inTime, s.next.mid], [true, true, STD]);
  const stampBefore = C.stamp(s);
  s = C.state(g, at('2026-12-15', '14:00'));
  assert.deepStrictEqual([byId(s, STD).open, byId(s, STD).inTime, s.next.mid, s.open.length], [false, false, EXP, 4]);
  assert.notStrictEqual(C.stamp(s), stampBefore, 'the page redraws when something closes');
  assert.strictEqual(C.stamp(C.state(g, NOW)), C.stamp(C.state(g, NOW + HOUR)), 'and not while nothing does');
  // Open and in time are the same thing, whenever you ask.
  for (let t = NOW; t < NOW + 13 * DAY; t += 7 * HOUR + 13 * MIN) for (const r of C.state(g, t).rows) assert.strictEqual(r.open, r.inTime, `${r.name} at ${new Date(t).toISOString()}`);
  // The afternoon of the 24th: everything has passed. The 26th: the day has gone.
  s = C.state(g, at('2026-12-24', '14:00'));
  assert.deepStrictEqual([s.over, s.past, s.next, s.open.length], [true, false, null, 0]);
  s = C.state(g, at('2026-12-26', '09:00'));
  assert.deepStrictEqual([s.over, s.past, s.daysTo], [true, true, -2]);
  // An option that is off is listed for the owner and counted for nobody.
  const off = C.clone(g); off.methods[STD].on = false;
  s = C.state(off, NOW);
  assert.deepStrictEqual([s.n, s.on.length, s.next.mid], [5, 4, EXP]);
  s = C.state({ ...g, methods: {} }, NOW);
  assert.deepStrictEqual([s.n, s.over, s.next], [0, false, null]);
  // Nothing derived is in what is stored.
  assert.ok(!/"c"|"open"|"left"|"arrive"/.test(JSON.stringify(five())));
});

test('the words: the head line, the line for the top of a site, the post, the reply to "if I order now" and the working - each from the same dates, each saying it is an estimate where a promise might be read', () => {
  const g = { ...C.view(five(), 'host'), note: 'Free gift wrap.', after: 'Gift cards by email.' };
  let s = C.state(g, NOW);
  assert.strictEqual(C.headWords(g, s), '5 options still open · 11 days to Thu, Dec 24');
  assert.strictEqual(C.forWords(g), 'in time for Christmas');
  assert.strictEqual(C.bannerText(g, s), 'Order by Tue, Dec 15 at 2 PM CST in time for Christmas (Standard shipping). Pickup in store until Thu, Dec 24 at 2 PM CST.');
  assert.strictEqual(C.captionText(g, s, 'https://x.test/#c=1'), ['Last days to order in time for Christmas from Fern & Finch Candles:', '- Standard shipping: order by Tue, Dec 15 at 2 PM CST', '- Express (2-day): order by Fri, Dec 18 at 2 PM CST', '- Overnight: order by Tue, Dec 22 at 2 PM CST', '- Local delivery: order by Wed, Dec 23 at 2 PM CST', '- Pickup in store: order by Thu, Dec 24 at 2 PM CST', 'After that: Gift cards by email.', 'Free gift wrap.', 'https://x.test/#c=1'].join('\n'));
  const reply = C.replyText(g, s);
  assert.ok(reply.startsWith('Thanks for asking! If you order right now:\n- Standard shipping: should arrive by Tue, Dec 22 - in time for Christmas\n'));
  assert.ok(reply.includes('- Local delivery: delivered Tue, Dec 15 - in time for Christmas') && reply.includes('- Pickup in store: ready to collect Mon, Dec 14 - in time for Christmas'));
  assert.ok(reply.endsWith('These are our best estimates, not a guarantee from the carrier.'));
  // Wednesday the 16th: standard has closed.
  s = C.state(g, at('2026-12-16', '09:00'));
  assert.strictEqual(C.bannerText(g, s), 'Order by Fri, Dec 18 at 2 PM CST in time for Christmas (Express (2-day)). Pickup in store until Thu, Dec 24 at 2 PM CST.');
  assert.ok(C.captionText(g, s, '').includes('- Standard shipping: closed'));
  assert.ok(C.replyText(g, s).includes('- Standard shipping: should arrive by Thu, Dec 24 - too late for Christmas'));
  // One option left: no "until".
  s = C.state(g, at('2026-12-24', '09:00'));
  assert.strictEqual(C.bannerText(g, s), 'Order by Thu, Dec 24 at 2 PM CST in time for Christmas (Pickup in store).');
  // Over.
  s = C.state(g, at('2026-12-24', '15:00'));
  assert.strictEqual(C.bannerText(g, s), 'Our last order day in time for Christmas has passed. Gift cards by email.');
  assert.strictEqual(C.headWords(g, s), 'Every cut-off has passed');
  assert.strictEqual(C.headWords(g, C.state(g, at('2026-12-27', '09:00'))), 'Thursday, December 24 has been and gone');
  assert.strictEqual(C.headWords(g, C.state({ ...g, methods: {} }, NOW)), 'Nothing to count down to yet');
  assert.strictEqual(C.bannerText({ ...g, methods: {} }, C.state({ ...g, methods: {} }, NOW)), '');
  // The working.
  assert.deepStrictEqual(C.workingOf(g, g.methods[STD]), [
    'It has to be there by Thu, Dec 24 (Christmas) - with 1 day to spare, by Wed, Dec 23.',
    '5 carrier days before that (Monday to Friday, no carrier holidays): it leaves you on Wed, Dec 16 and arrives Wed, Dec 23.',
    '1 packing day before that: the order has to count on Tue, Dec 15.',
    'So: order by 2 PM on Tue, Dec 15. A minute later and it counts on the next packing day.',
  ]);
  assert.deepStrictEqual(C.workingOf(g, g.methods[PICK]).slice(0, 2), ['It has to be ready to collect by Thu, Dec 24 (Christmas): the last day you pack on or before it is Thu, Dec 24.', 'Packed the day it comes in: the order has to count on Thu, Dec 24.']);
  assert.match(C.workingOf({ ...g, ships: [] }, g.methods[STD])[0], /No day works/);
});

test('a plan is kept 120 days after its last change; a change is a patch of keys, never the whole plan', () => {
  const d = five();
  assert.ok(!C.expired(d, NOW + 120 * DAY) && C.expired(d, NOW + 120 * DAY + 1));
  assert.ok(C.expired({}, NOW) && C.expired({ updatedAt: 'x' }, NOW));
  const c = C.act(d, { t: 'toggle', mid: STD, on: false }, ctx());
  assert.deepStrictEqual(Object.keys(c.set), [`methods.${STD}.on`]);
  const next = C.patch(d, c);
  assert.strictEqual(next.methods[STD].on, false);
  assert.strictEqual(d.methods[STD].on, true, 'the original is untouched');
  assert.deepStrictEqual(C.patch(d, { set: {}, del: [`methods.${STD}`, 'nothing.here'] }).methods[STD], undefined);
});

test('no clock and no dice in the rules: "now", today and every id are handed in', () => {
  const src = read('public/cutoff-core.js').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  assert.ok(!/Date\.now|new Date\(\)|Math\.random|crypto|performance\.now|setTimeout|setInterval/.test(src));
  assert.ok(!/localStorage|document\.|window\.|fetch\(|navigator\./.test(src), 'the rules touch nothing but what they are given');
  const a = C.act(blank(), { t: 'add', name: 'Post', days: 3 }, { now: 5, role: 'host', ids: [STD] });
  const b = C.act(blank(), { t: 'add', name: 'Post', days: 3 }, { now: 5, role: 'host', ids: [STD] });
  assert.deepStrictEqual(a, b);
  assert.strictEqual(a.set[`methods.${STD}`].at, 5);
  // The file carries no invisible character of its own: they are built from code points.
  const src2 = read('public/cutoff-core.js');
  for (let i = 0; i < src2.length; i++) { const n = src2.charCodeAt(i); assert.ok(!(n < 9 || (n >= 0x200B && n <= 0x200F) || (n >= 0x202A && n <= 0x202E) || (n >= 0x2060 && n <= 0x206F) || n === 0xFEFF), `an invisible character at ${i}`); }
});

test('the made-up shop: built by the same rules, every text clean, published; on its Sunday morning economy has closed, standard is next and five are open; the same every time', () => {
  const d = D.build();
  assert.deepStrictEqual(d, D.build());
  assert.deepStrictEqual([d.title, d.host.name, d.live, d.tz, d.target, Object.keys(d.methods).length], ['Fern & Finch Candles', 'Noor', true, TZ, '2026-12-24', 6]);
  for (const t of [d.title, d.note, d.after, d.occasion, ...Object.values(d.methods).map((m) => m.name)]) assert.strictEqual(C.refuse(t), '', t);
  assert.strictEqual(C.localOf(D.NOW, d.tz).day, '2026-12-13');
  assert.strictEqual(C.dowOf('2026-12-13'), 0, 'a Sunday');
  const s = C.state(C.view(d, 'host'), D.NOW);
  assert.deepStrictEqual([s.rows[0].name, s.rows[0].open, s.next.name, s.open.length, C.leftWords(s.next.left)], ['Economy shipping', false, 'Standard shipping', 5, '2 days 4 hours']);
  assert.strictEqual(C.whenWords(s.rows[0].c.at, d.tz), 'Fri, Dec 11 at 2 PM CST');
  assert.ok(C.view(d, 'guest'));
  assert.ok(read('public/app.js').includes('It is Sunday, December 13, ten in the morning'));
});

test('what the phone keeps: its plans, the shops’ pages opened here, the last name used and the last copy - cleaned on the way in and out, and working with storage blocked', () => {
  const mem = {};
  const ls = { getItem: (k) => (k in mem ? mem[k] : null), setItem: (k, v) => { mem[k] = String(v); }, removeItem: (k) => { delete mem[k]; } };
  const st = S.create(ls);
  assert.ok(st.persistent());
  st.putList([{ id: 'AAAAbbbbCCCCdddd', title: '<b>Fern</b>' }, { id: 'AAAAbbbbCCCCdddd', title: 'twice' }, { id: 'bad', title: 'x' }, null]);
  assert.deepStrictEqual(st.getList(), [{ id: 'AAAAbbbbCCCCdddd', title: 'Fern' }]);
  st.putJoin(Array.from({ length: 30 }, (_x, i) => ({ id: `AAAAbbbbCCCC${String(i).padStart(4, '0')}`, title: 'Shop' })));
  assert.strictEqual(st.getJoin().length, S.MAX_JOIN);
  st.putPrefs({ name: 'Noor 7', cur: 'AAAAbbbbCCCCdddd', tab: 'share', extra: 1 });
  assert.deepStrictEqual(st.getPrefs(), { name: 'Noor', cur: 'AAAAbbbbCCCCdddd', tab: 'share' });
  assert.deepStrictEqual(S.cleanPrefs({ cur: 'x', tab: 'nope' }), { name: '', cur: '', tab: '' });
  const g = C.view({ ...five(), live: true }, 'guest');
  st.putLast(g, 5);
  assert.deepStrictEqual(st.getLast(), { g, at: 5 });
  st.putLast({ id: 'bad' }, 5);
  assert.deepStrictEqual(st.getLast().g, g, 'a copy without the shape of a plan is not kept');
  assert.strictEqual(S.cleanLast({ g: { ...g, role: 'host' } }), null, 'an owner’s copy has the owner in it');
  st.clearLast();
  assert.strictEqual(st.getLast(), null);
  mem[S.KEYS.list] = '{not json';
  assert.deepStrictEqual(st.getList(), []);
  assert.deepStrictEqual(Object.values(S.KEYS), ['cutoff-list-v1', 'cutoff-join-v1', 'cutoff-prefs-v1', 'cutoff-last-v1']);
  assert.deepStrictEqual(S.TABS, ['dates', 'options', 'share', 'more']);
  const blocked = S.create({ setItem() { throw new Error('no'); }, getItem() { throw new Error('no'); }, removeItem() { throw new Error('no'); } });
  assert.ok(!blocked.persistent());
  blocked.putPrefs({ name: 'Noor' });
  assert.strictEqual(blocked.getPrefs().name, 'Noor');
});

test('every text colour holds 4.5:1 on its surface in both themes; the lab card’s two colours hold white text, stand 14+ in CIE Lab from every earlier card (20+ from the cards that demand it) and its emoji is on no other card - drop #89 on 2026-12-13; 44px targets; motion only when asked for; no gradients', () => {
  const css = read('public/app.css');
  const tokens = (block) => Object.fromEntries([...block.matchAll(/--([a-z0-9-]+):\s*(#[0-9a-f]{6})/gi)].map((m) => [m[1], m[2].toLowerCase()]));
  const light = tokens(css.slice(css.indexOf(':root {'), css.indexOf('@media (prefers-color-scheme: dark)')));
  const darkBlock = css.slice(css.indexOf(':root[data-theme="dark"]'));
  const dark = tokens(darkBlock.slice(0, darkBlock.indexOf('}')));
  assert.deepStrictEqual(tokens(css.slice(css.indexOf('@media (prefers-color-scheme: dark)'), css.indexOf(':root[data-theme="dark"]'))), dark, 'both dark blocks agree');
  assert.deepStrictEqual([light.bg, dark.bg, light.accent, dark.accent], ['#ffffff', '#000000', '#3e2436', '#e6c9a0']);
  for (const [name, t] of [['light', light], ['dark', dark]]) {
    const ok = (fg, bg, min) => assert.ok(ratio(t[fg], t[bg]) >= (min || 4.5), `${name} ${fg} on ${bg}: ${ratio(t[fg], t[bg]).toFixed(2)}`);
    for (const fg of ['text', 'muted', 'link']) for (const bg of ['bg', 'card2', 'sheet']) ok(fg, bg);
    ok('accent-ink', 'accent'); ok('link', 'accent-bg'); ok('text', 'accent-bg'); ok('accent', 'accent-bg'); ok('bg', 'text'); ok('accent', 'bg'); ok('accent', 'sheet');
    for (const k of ['good', 'warn', 'bad']) { ok(k, `${k}-bg`); ok(k, 'bg'); ok(k, 'sheet'); }
    // The switch, the brand dot and the working's dots are shapes, not text: 3:1 (a hairline less).
    ok('muted', 'bg', 3); ok('line2', 'bg', 1.3); ok('brand', 'bg', 3); ok('bg', 'good', 3);
  }
  const LAB = require('../../../lab');
  const lab = LAB.get('cutoff');
  assert.ok(lab, 'Cutoff is in lab.js');
  assert.deepStrictEqual([lab.dropped, lab.status, LAB.APPS.indexOf(lab) + 1, lab.onAsk], ['2026-12-13', 'testing', 89, undefined]);
  assert.deepStrictEqual([lab.color, lab.color2, light.brand, light.accent], ['#986e36', '#3e2436', '#986e36', '#3e2436']);
  assert.ok(ratio('#ffffff', lab.color) >= 4.5 && ratio('#ffffff', lab.color2) >= 4.5, 'the lab card colours hold white text');
  // 14+ from every card that existed when Cutoff dropped, and 20+ from each
  // card whose own test demands 20 of every other card. A later card
  // answers for its own distance.
  const STRICT = ['snug', 'ladle', 'spotted', 'reset', 'trek', 'stars', 'punch', 'arrivals', 'baste', 'doorbuster'];
  const mineAt = LAB.APPS.indexOf(lab);
  const VS = ch(0xFE0F);
  LAB.APPS.forEach((a, i) => {
    if (a.slug === 'cutoff') return;
    assert.notStrictEqual(a.emoji.split(VS).join(''), lab.emoji.split(VS).join(''), `${a.slug} has the same emoji`);
    if (i > mineAt) return;
    const min = STRICT.includes(a.slug) ? 20 : 14;
    for (const c of [a.color, a.color2]) for (const mine of [lab.color, lab.color2]) assert.ok(labDist(mine, c) >= min, `${mine} is ${labDist(mine, c).toFixed(1)} from ${a.slug}'s ${c}`);
  });
  // What the comment in lab.js says was measured.
  assert.ok([LAB.get('chapter').color, LAB.get('chapter').color2].some((c) => labDist(lab.color, c).toFixed(1) === '14.8'));
  assert.ok([LAB.get('triage').color, LAB.get('triage').color2].some((c) => labDist(lab.color2, c).toFixed(1) === '15.2'));
  assert.deepStrictEqual([ratio('#ffffff', lab.color).toFixed(2), ratio('#ffffff', lab.color2).toFixed(2)], ['4.55', '13.90']);
  assert.strictEqual(lab.features.length, 4);
  // The card's facts are the app's facts.
  const s = C.state(C.view(five(), 'host'), NOW);
  assert.ok(lab.blurb.includes(`Standard shipping: order by ${C.whenWords(byId(s, STD).c.at, TZ).replace(' CST', '')}`), 'the card’s example is the app’s own answer');
  assert.ok(lab.blurb.includes('the six holidays carriers take off') && C.HOLIDAY_NAMES.length === 6);
  assert.ok(read('public/icon.svg').includes(lab.color) && read('public/icon.svg').includes(lab.color2) && read('public/manifest.webmanifest').includes(lab.color2));
  // Targets.
  assert.match(css, /\.btn \{[^}]*min-height: 48px/); assert.match(css, /\.btn\.small \{[^}]*min-height: 44px/);
  assert.match(css, /\.tabbar button \{[^}]*min-height: 48px/); assert.match(css, /\.input \{[^}]*min-height: 48px/);
  assert.match(css, /\.link-btn \{[^}]*min-height: 44px/); assert.match(css, /\.item \{[^}]*min-height: 56px/);
  assert.match(css, /\.seg button \{[^}]*min-height: 44px/); assert.match(css, /\.rowbtn \{[^}]*min-height: 44px/);
  assert.match(css, /\.sw \{[^}]*width: 52px; height: 44px/); assert.match(css, /\.check \{[^}]*min-height: 48px/);
  assert.match(css, /\.gbtn \{[^}]*min-height: 44px/);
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
  for (const f of ['public/app.css', 'public/app.js', 'public/index.html', 'public/cutoff-core.js', 'public/cutoff-store.js', 'public/demo.js', 'public/sw.js', 'public/manifest.webmanifest', 'server.js', 'lib/plans.js', 'lib/store.js', 'package.json', 'CLAUDE.md']) {
    const text = read(f).replace(/It is \*\*not a repeat\*\*[\s\S]*?\n\n/, '').replace(/Built 2026-12-13[\s\S]*?\n\n/, '');
    assert.ok(!/payee|1099|\bW-?9\b|tax (number|year|advice)|bakery|accountant|\bbooks?\b|contractor|\bfiled\b/i.test(text), `${f} still talks about year-end forms`);
  }
});

test('the page’s promises: no inline script, handler or style attribute anywhere; every script and style is this app’s own; the verify banner is wired; the worker keeps every file the page loads and never the API; every address is relative to BASE; a customer has no way to write', () => {
  const html = read('public/index.html');
  assert.ok(!/<script(?![^>]*\bsrc=)/i.test(html), 'an inline script');
  assert.ok(!/\son[a-z]+\s*=/i.test(html) && !/\sstyle\s*=/i.test(html) && !/<style/i.test(html));
  const srcs = [...html.matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]);
  assert.deepStrictEqual(srcs, ['cutoff-core.js', 'demo.js', 'cutoff-store.js', 'passkey-client.js', 'verify-banner.js', 'app.js']);
  assert.ok(html.includes('<script src="verify-banner.js" data-mount="api/auth" defer></script>'));
  for (const m of html.replace(/<!-- lab:og[\s\S]*?\/lab:og -->/, '').matchAll(/(?:href|src)="([^"]+)"/g)) assert.ok(!/^(https?:)?\/\//.test(m[1]) && !m[1].startsWith('/'), `${m[1]} is not relative`);
  const js = read('public/app.js');
  assert.ok(!/style\s*=|\.style\.|setAttribute\('style|\son[a-z]+=|innerHTML\s*=\s*[^;]*<script/i.test(js), 'the page writes a style or a handler');
  assert.ok(!/geolocation|getUserMedia|Notification|navigator\.contacts|eval\(|new Function/.test(js));
  assert.match(js, /navigator\.serviceWorker\.register\('sw\.js', \{ scope: '\.\/' \}\)/);
  assert.match(js, /var BASE = new URL\('\.', document\.baseURI\)\.pathname;/);
  assert.ok(!/fetch\(['"]\//.test(js), 'a URL that is not relative to BASE');
  // The page links nowhere but itself.
  assert.deepStrictEqual([...js.matchAll(/https?:\/\/[^\s"'<)]+/g)].map((m) => m[0]), []);
  // A link opened in a tab that already has the page open fires popstate and then hashchange: the same load is not started twice, and a plain hash does not drop it.
  assert.ok(js.includes('if (state.opening === link.id) return Promise.resolve();') && js.includes('if (state.opening) return;') && js.includes("state.opening = ''; state.link = link;"));
  assert.ok(js.indexOf('if (state.opening) return;') < js.indexOf('state.g = null; state.demo = null; state.link = null;'));
  // A customer's page asks one route, to read; the page has no write for it and the server no route.
  assert.ok(js.includes("(state.g.role === 'host' ? 'api/h/' : 'api/c/')") && js.includes("if (a === 'tab') { if (g && g.role === 'host')"));
  const server = read('server.js');
  assert.deepStrictEqual([...server.matchAll(/app\.(get|post|delete|put|patch)\('\/api\/c[^']*'/g)].map((m) => m[0]), ["app.get('/api/c/:id'"]);
  const sw = read('public/sw.js');
  const shell = JSON.parse(/var SHELL = (\[[^\]]+\]);/.exec(sw)[1].replace(/'/g, '"'));
  for (const f of [...srcs, 'app.css', 'icon.svg', 'manifest.webmanifest']) assert.ok(shell.includes(f), `${f} is not kept for offline`);
  for (const f of shell.slice(1)) assert.ok(fs.existsSync(path.join(ROOT, 'public', f)), `${f} does not exist`);
  assert.ok(sw.includes("rel.indexOf('api/') === 0") && sw.includes("k.indexOf('cutoff-') === 0"));
  const man = JSON.parse(read('public/manifest.webmanifest'));
  assert.deepStrictEqual([man.start_url, man.scope, man.name], ['./', './', 'Cutoff']);
  // Every tab in the markup is one the store knows: four in the header, four in the pill.
  const tabs = [...html.matchAll(/data-act="tab" data-tab="([a-z]+)"/g)].map((m) => m[1]);
  assert.deepStrictEqual(tabs, [...S.TABS, ...S.TABS]);
  // Every data-act the page writes has a branch in the one click listener.
  const acts = new Set([...(html + js).matchAll(/data-act="([a-z0-9]+)"/g)].map((m) => m[1]));
  assert.ok(acts.size >= 28, String(acts.size));
  for (const a of acts) assert.ok(js.includes(`a === '${a}'`), `nothing handles data-act="${a}"`);
  // Every action the page sends is one the door knows - and the page sends them all.
  const core = read('public/cutoff-core.js');
  const sent = new Set([...js.matchAll(/\{ t: '([a-z0-9]+)'/g)].map((m) => m[1]));
  assert.ok(/\{ t: mid \? 'edit' : 'add'/.test(js)); sent.add('add'); sent.add('edit');
  assert.deepStrictEqual([...sent].sort(), ['add', 'closed', 'details', 'edit', 'publish', 'remove', 'toggle']);
  for (const t of sent) assert.ok(core.includes(`case '${t}': {`), `no rule for ${t}`);
  assert.strictEqual((core.match(/case '[a-z0-9]+': \{/g) || []).length, sent.size, 'a rule the page never uses');
  // Every class the page writes for this app exists in the stylesheet.
  const css = read('public/app.css');
  for (const c of ['now', 'inner', 'what', 'how', 'caution', 'count', 'chip', 'addbar', 'big', 'ribbon', 'steps', 'first', 'seg', 'two', 'empty', 'quietline', 'rowbtn', 'rules', 'work', 'sw', 'days', 'copybox', 'sign', 'foot', 'livechip', 'gone', 'off', 'picks', 'gbtn', 'check', 'hint', 'noprint', 'hero', 'lede', 'section-title', 'tag', 'g-head', 'sub', 'k']) assert.ok(new RegExp(`\\.${c}[ .{:,\\[]`).test(css), `.${c} has no style`);
  // The switch is a real button that says what it will do; the countdown is words, with the moment beside it.
  assert.ok(js.includes('class="sw" type="button" data-act="toggle"') && js.includes("'on - tap to switch off' : 'off - tap to switch on'"));
  assert.ok(js.includes('data-cd="\' + r.c.at + \'"') && js.includes('setInterval(tick, TICK_MS)'));
  // No field anywhere for a customer, an order, an address or a phone.
  const names = new Set([...js.matchAll(/name="([a-z]+)"/g)].map((m) => m[1]));
  assert.deepStrictEqual([...names].sort(), ['after', 'cut', 'day', 'email', 'label', 'name', 'note', 'occasion', 'password', 'sat', 'target', 'title']);
  assert.deepStrictEqual([...new Set([...js.matchAll(/(?:selectHtml|segHtml)\('([a-z]+)'/g)].map((m) => m[1]))].sort(), ['days', 'handle', 'kind', 'pad', 'tz']);
  assert.ok(!/\b(customer|order|address|phone|card|postcode|zip)\b/i.test([...js.matchAll(/(?:name|id)="([^"]+)"/g)].map((m) => m[1]).join(' ')));
});

test('the copy and the switches: no model is called and none is claimed; the page says what is kept, that the dates are an estimate and whose numbers they are, that nothing is sent and that a change needs a signal; CUTOFF_MEMORY is refused on Cloud Run', () => {
  const server = read('server.js');
  assert.ok(!/anthropic|messages\.create|LAB_AI_GUARD|requireBudget/i.test(server.replace(/\/\/.*$/gm, '')), 'Cutoff calls no model');
  const pkg = JSON.parse(read('package.json'));
  assert.deepStrictEqual(Object.keys(pkg.dependencies).sort(), ['@google-cloud/firestore', '@simplewebauthn/server', 'express']);
  assert.match(pkg.scripts.test, /REQUIRE_VERIFIED_FOR_FREE_AI=0/);
  assert.strictEqual(pkg.name, 'cutoff');
  const js = read('public/app.js');
  assert.ok(!/\bAI\b|Claude|\bsmart\b|optimal|generated|guarantee[ds]? (delivery|arrival)/i.test(js.replace(/\/\*[\s\S]*?\*\//, '')), 'the page claims no AI and promises no delivery');
  for (const line of ['It never asks for a customer, an order, an email or a phone number.', 'They are not a guarantee from the carrier - in December, order early.', 'The carrier days are your numbers, not a carrier’s promise', 'A change needs a signal - changes are not saved up for later.', 'Nothing is sent to anyone - you post the link yourself.', 'An example with a made-up shop', 'Until you publish, the link opens nothing.', 'Customers can’t see this yet.', 'nobody but you can change it', 'Starting points - you set the real packing and carrier days', 'Our best estimates - carriers run late in December, so order early.', 'your time)']) assert.ok(js.includes(line), `the page does not say: ${line}`);
  assert.ok(js.includes(' days deletes itself') && C.LIMITS.keepDays === 120);
  assert.ok(C.replyText(C.view(five(), 'host'), C.state(C.view(five(), 'host'), NOW)).includes('not a guarantee'));
  const r = spawnSync(process.execPath, ['-e', "require('./lib/store')"], { cwd: ROOT, env: { ...process.env, CUTOFF_MEMORY: '1', K_SERVICE: 'challenge' }, encoding: 'utf8' });
  assert.notStrictEqual(r.status, 0); assert.match(r.stderr, /refused on Cloud Run/);
  const md = read('CLAUDE.md');
  for (const word of ['business', 'No model', 'cutoff_k', 'plans/<id>', 'Not built', 'arrival', 'cutoffOf', 'Rush', 'estimate', 'six', 'api/c/:id', 'drop #89']) assert.ok(md.includes(word), `CLAUDE.md does not mention ${word}`);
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
// The server stands on the morning of Sunday, December 13, 2026.
let tick = 0;
clock.now = () => NOW + (++tick);
const NEW = (over) => ({ name: 'Noor', title: 'Fern & Finch Candles', target: '2026-12-24', occasion: 'Christmas', cut: '14:00', tz: TZ, presets: ['standard', 'express', 'pickup'], ...(over || {}) });
async function start(over, host) {
  host = host || client();
  const r = await host('POST', '/api/plans', NEW(over));
  assert.strictEqual(r.status, 200, r.text);
  return { host, id: r.data.id, g: r.data.g };
}
const actOn = (pl, action) => pl.host('POST', `/api/h/${pl.id}/act`, { action });
const viewOf = async (pl) => (await pl.host('GET', `/api/h/${pl.id}`)).data.g;
const GONE = 'This plan isn’t here any more. It may have been deleted, or it isn’t published.';
const shopper = (pl) => client()('GET', `/api/c/${pl.id}`);
const midOf = (g, name) => Object.keys(g.methods).find((m) => g.methods[m].name === name);

test('signed out: the page, its headers and the health check answer; nothing needs an account; an unknown API path is a 404 in JSON', async () => {
  const c = client();
  const page = await c('GET', '/');
  assert.strictEqual(page.status, 200);
  assert.ok(page.text.includes('<title>Cutoff - the last day to order, worked out</title>'));
  assert.match(page.headers.get('content-security-policy'), /script-src 'self'; object-src 'none'; base-uri 'self'/);
  assert.strictEqual(page.headers.get('x-content-type-options'), 'nosniff');
  assert.strictEqual(page.headers.get('referrer-policy'), 'no-referrer');
  assert.deepStrictEqual((await c('GET', '/api/health')).data, { ok: true, store: 'memory' });
  assert.deepStrictEqual((await c('GET', '/api/me')).data, { signedIn: false });
  for (const f of ['app.js', 'app.css', 'cutoff-core.js', 'cutoff-store.js', 'demo.js', 'sw.js', 'icon.svg', 'manifest.webmanifest', 'verify-banner.js', 'passkey-client.js']) assert.strictEqual((await c('GET', `/${f}`)).status, 200, f);
  assert.strictEqual((await c('GET', '/sw.js')).headers.get('cache-control'), 'no-cache');
  assert.strictEqual((await c('GET', '/some/deep/link')).status, 200, 'any path is the page');
  const nope = await c('GET', '/api/nope');
  assert.deepStrictEqual([nope.status, nope.data], [404, { error: 'Not found.' }]);
  assert.strictEqual((await c('GET', '/api/mine')).status, 401);
});

test('writes come from this page: another site’s request is a 403, a form post a 415 - before anything is read', async () => {
  const c = client();
  const cross = await c('POST', '/api/plans', NEW(), { 'Sec-Fetch-Site': 'cross-site' });
  assert.deepStrictEqual([cross.status, cross.data.error], [403, 'That came from another site.']);
  assert.strictEqual((await c('POST', '/api/plans', NEW(), { 'Sec-Fetch-Site': 'same-site' })).status, 403, 'a sibling app is another site');
  assert.strictEqual((await c('POST', '/api/plans', NEW(), { Origin: 'https://evil.example' })).status, 403);
  const form = await c('POST', '/api/plans', 'name=Noor', { 'Content-Type': 'application/x-www-form-urlencoded' });
  assert.strictEqual(form.status, 415);
  const pl = await start();
  assert.strictEqual((await pl.host('DELETE', `/api/h/${pl.id}`, undefined, { 'Sec-Fetch-Site': 'cross-site' })).status, 403);
  assert.strictEqual((await pl.host('POST', `/api/h/${pl.id}/act`, { action: { t: 'publish', on: true } }, { Origin: 'https://evil.example' })).status, 403);
  assert.strictEqual((await viewOf(pl)).live, false);
  assert.strictEqual((await c('POST', '/api/plans', NEW(), { 'Sec-Fetch-Site': 'same-origin' })).status, 200);
});

test('starting a plan: no account, a first name, the shop, the day and the options to begin with; the key is an HttpOnly cookie on this app’s path, given only once everything was accepted; a posted host, version, methods or "live" is ignored', async () => {
  const c = client();
  for (const [body, re] of [[NEW({ name: '' }), /first name/], [NEW({ name: '42' }), /first name/], [NEW({ target: '2026-11-01' }), /already gone/], [NEW({ cut: 'teatime' }), /cut-off time/], [NEW({ title: `ring ${PHONE}` }), /phone/], [NEW({ ships: [] }), /at least one day/]]) {
    const bad = await c('POST', '/api/plans', body);
    assert.strictEqual(bad.status, 400, bad.text); assert.match(bad.data.error, re);
    assert.deepStrictEqual(bad.set, [], 'no key for a plan that was refused');
  }
  const r = await c('POST', '/api/plans', { ...NEW(), host: { name: 'Mallory', keyHash: 'x', owner: 'y' }, v: 99, live: true, closed: ['2026-12-15'], methods: { [M(1)]: { name: 'Planted', kind: 'ship', days: 1 } }, id: 'AAAAbbbbCCCCdddd' });
  assert.strictEqual(r.status, 200, r.text);
  assert.ok(C.isPlanId(r.data.id) && r.data.id !== 'AAAAbbbbCCCCdddd');
  const g = r.data.g;
  assert.deepStrictEqual([g.role, g.title, g.host.name, g.live, g.t, g.target, g.tz, g.cut, g.pad], ['host', 'Fern & Finch Candles', 'Noor', false, '1', '2026-12-24', TZ, 840, 1]);
  assert.deepStrictEqual(g.closed, []);
  assert.deepStrictEqual(Object.values(g.methods).map((m) => m.name), ['Standard shipping', 'Express (2-day)', 'Pickup in store']);
  assert.ok(Object.keys(g.methods).every(C.isMid));
  assert.strictEqual(r.set.length, 1);
  assert.match(r.set[0], /^cutoff_k=[A-Za-z0-9_-]{22}; Path=\/cutoff\/; Max-Age=34560000; SameSite=Lax; HttpOnly$/);
  assert.strictEqual(r.headers.get('cache-control'), 'no-store');
  assert.strictEqual(r.headers.get('x-robots-tag'), 'noindex, nofollow');
  // The same browser starts another: the key is reused, not minted again.
  const again = await c('POST', '/api/plans', NEW({ title: 'Second shop', presets: [] }));
  assert.deepStrictEqual([again.status, again.set.length, Object.keys(again.data.g.methods).length], [200, 0, 0]);
  // With nothing but a name, everything else is the default.
  const bare = await client()('POST', '/api/plans', { name: 'Noor' });
  assert.deepStrictEqual([bare.status, bare.data.g.title, bare.data.g.target, bare.data.g.tz, bare.data.g.ships], [200, 'My shop', '2026-12-24', 'America/New_York', [1, 2, 3, 4, 5]]);
});

test('a plan over HTTP: Noor checks her options, adds her own delivery round, shuts for a day and publishes; a customer opens the link and reads the same dates - without her name or the option she switched off; she takes it down and the link opens nothing', async () => {
  const pl = await start();
  let g = pl.g;
  assert.strictEqual((await shopper(pl)).status, 404, 'not published yet');
  let r = await actOn(pl, { t: 'add', name: 'Local delivery', kind: 'local', handle: 1 });
  assert.strictEqual(r.status, 200, r.text);
  assert.ok(C.isMid(r.data.made) && r.data.g.methods[r.data.made].name === 'Local delivery');
  r = await actOn(pl, { t: 'edit', mid: midOf(g, 'Express (2-day)'), name: 'Express (2-day)', kind: 'ship', handle: 1, days: 2, sat: true });
  assert.strictEqual(r.data.g.methods[midOf(g, 'Express (2-day)')].sat, true);
  r = await actOn(pl, { t: 'closed', days: ['2026-12-15'] });
  assert.deepStrictEqual(r.data.g.closed, ['2026-12-15']);
  r = await actOn(pl, { t: 'details', name: 'Noor', title: 'Fern & Finch Candles', target: '2026-12-24', occasion: 'Christmas', cut: '14:00', tz: TZ, ships: [1, 2, 3, 4, 5], pad: 1, note: 'Free gift wrap.', after: 'Gift cards by email.' });
  assert.strictEqual(r.status, 200, r.text);
  r = await actOn(pl, { t: 'toggle', mid: midOf(g, 'Pickup in store'), on: false });
  r = await actOn(pl, { t: 'publish', on: true });
  assert.deepStrictEqual([r.status, r.data.g.live], [200, true]);
  g = r.data.g;
  const s = C.state(g, NOW);
  assert.strictEqual(C.whenWords(byId(s, midOf(g, 'Standard shipping')).c.at, TZ), 'Mon, Dec 14 at 2 PM CST', 'shut on Tuesday: standard closes Monday');
  // The customer.
  const cust = client();
  const seen = await cust('GET', `/api/c/${pl.id}`);
  assert.strictEqual(seen.status, 200, seen.text);
  const cg = seen.data.g;
  assert.deepStrictEqual([cg.role, cg.title, cg.note, cg.after, cg.closed], ['guest', 'Fern & Finch Candles', 'Free gift wrap.', 'Gift cards by email.', ['2026-12-15']]);
  assert.deepStrictEqual(Object.values(cg.methods).map((m) => m.name), ['Standard shipping', 'Express (2-day)', 'Local delivery']);
  assert.ok(!/Noor|"host"|"live"|keyHash/.test(seen.text));
  assert.deepStrictEqual(cg, C.guestOf(g), 'what the owner previews is what the customer is sent');
  assert.deepStrictEqual(C.state(cg, NOW).rows.map((x) => C.whenWords(x.c.at, TZ)), ['Mon, Dec 14 at 2 PM CST', 'Fri, Dec 18 at 2 PM CST', 'Wed, Dec 23 at 2 PM CST']);
  assert.deepStrictEqual(seen.set, [], 'a customer is given no key');
  assert.strictEqual(seen.headers.get('cache-control'), 'no-store');
  // Nothing moved: the next read says so.
  assert.deepStrictEqual((await cust('GET', `/api/c/${pl.id}?since=${cg.t}`)).data, { same: true, t: cg.t });
  assert.deepStrictEqual((await pl.host('GET', `/api/h/${pl.id}?since=${g.t}`)).data, { same: true, t: g.t });
  // The same thing twice writes nothing and the version stays.
  r = await actOn(pl, { t: 'publish', on: true });
  assert.strictEqual(r.data.g.t, g.t);
  // Taken down.
  r = await actOn(pl, { t: 'publish', on: false });
  assert.strictEqual(r.data.g.live, false);
  const down = await cust('GET', `/api/c/${pl.id}`);
  assert.deepStrictEqual([down.status, down.data.error], [404, GONE]);
});

test('a customer has no way to write: every write to the customers’ route is a 404, the owner’s routes answer the same 404 to anyone without the key, and the published plan is unchanged', async () => {
  const pl = await start();
  await actOn(pl, { t: 'publish', on: true });
  const before = await viewOf(pl);
  const c = client();
  for (const [m, p] of [['POST', `/api/c/${pl.id}/act`], ['POST', `/api/c/${pl.id}`], ['DELETE', `/api/c/${pl.id}`], ['PUT', `/api/c/${pl.id}`]]) {
    const r = await c(m, p, m === 'DELETE' ? undefined : { action: { t: 'publish', on: false } });
    assert.deepStrictEqual([r.status, r.data.error], [404, 'Not found.'], `${m} ${p}`);
  }
  for (const [m, p, b] of [['GET', `/api/h/${pl.id}`], ['POST', `/api/h/${pl.id}/act`, { action: { t: 'publish', on: false } }], ['DELETE', `/api/h/${pl.id}`], ['POST', `/api/h/${pl.id}/keep`, {}]]) {
    const r = await c(m, p, b);
    assert.ok(r.status === 404 || r.status === 401, `${m} ${p}: ${r.status}`);
    if (r.status === 404) assert.strictEqual(r.data.error, GONE);
  }
  assert.deepStrictEqual(await viewOf(pl), before);
});

test('many taps at once: twenty phones add the same option and one is on the plan; twenty different ones at once stop at eight; a switch flipped twenty times is written once', async () => {
  const pl = await start({ presets: [] });
  let rs = await Promise.all(Array.from({ length: 20 }, () => actOn(pl, { t: 'add', name: 'Standard shipping', kind: 'ship', handle: 1, days: 5 })));
  assert.deepStrictEqual([rs.filter((r) => r.status === 200).length, rs.filter((r) => r.status === 409).length], [1, 19]);
  let g = await viewOf(pl);
  assert.strictEqual(Object.keys(g.methods).length, 1);
  rs = await Promise.all(Array.from({ length: 20 }, (_x, i) => actOn(pl, { t: 'add', name: `Option ${i}`, kind: 'ship', handle: 1, days: 3 })));
  assert.strictEqual(rs.filter((r) => r.status === 200).length, C.LIMITS.methods - 1);
  g = await viewOf(pl);
  assert.strictEqual(Object.keys(g.methods).length, C.LIMITS.methods);
  assert.strictEqual(new Set(Object.keys(g.methods)).size, C.LIMITS.methods);
  const t0 = Number(g.t), mid = Object.keys(g.methods)[0];
  rs = await Promise.all(Array.from({ length: 20 }, () => actOn(pl, { t: 'toggle', mid, on: false })));
  assert.ok(rs.every((r) => r.status === 200));
  g = await viewOf(pl);
  assert.deepStrictEqual([g.methods[mid].on, Number(g.t)], [false, t0 + 1]);
});

test('only whoever started it runs it: a stranger - with no key, another plan’s key or a made-up one - gets the same 404 for reading, changing and deleting', async () => {
  const pl = await start();
  const other = await start();
  const forged = client(); forged.cookies.cutoff_k = 'A'.repeat(22);
  for (const c of [client(), other.host, forged]) {
    for (const [m, p, b] of [['GET', `/api/h/${pl.id}`], ['POST', `/api/h/${pl.id}/act`, { action: { t: 'publish', on: true } }], ['DELETE', `/api/h/${pl.id}`]]) {
      const r = await c(m, p, b);
      assert.deepStrictEqual([r.status, r.data.error, r.data.code], [404, GONE, 'gone']);
    }
  }
  assert.strictEqual((await viewOf(pl)).live, false);
});

test('the same 404, word for word, for an id that never was, a malformed one, one that is not yours, one that is not published and one that expired - and the read that finds an expired one deletes it; the owner deletes one at once and the link dies with it', async () => {
  const pl = await start();
  const c = client();
  for (const p of ['/api/h/AAAAbbbbCCCCdddd', '/api/h/short', '/api/h/__proto__', `/api/h/${pl.id}`, '/api/c/AAAAbbbbCCCCdddd', '/api/c/nope', `/api/c/${pl.id}`]) {
    const r = await c('GET', p);
    assert.deepStrictEqual([r.status, r.data], [404, { error: GONE, code: 'gone' }], p);
  }
  await actOn(pl, { t: 'publish', on: true });
  assert.strictEqual((await shopper(pl)).status, 200);
  // 120 days on, untouched.
  const real = clock.now;
  clock.now = () => NOW + 121 * DAY;
  const late = await client()('GET', `/api/c/${pl.id}`);
  assert.deepStrictEqual([late.status, late.data.error], [404, GONE]);
  clock.now = real;
  assert.strictEqual(await store.get('plans', pl.id), null, 'the read that found it deleted it');
  assert.strictEqual((await pl.host('GET', `/api/h/${pl.id}`)).status, 404);
  // Deleting.
  const two = await start();
  await actOn(two, { t: 'publish', on: true });
  assert.deepStrictEqual((await two.host('DELETE', `/api/h/${two.id}`)).data, { ok: true });
  assert.strictEqual((await shopper(two)).status, 404);
  assert.strictEqual((await two.host('GET', `/api/h/${two.id}`)).status, 404);
  assert.strictEqual(await store.get('plans', two.id), null);
});

test('the limiters: thirty different wrong ids from one address and even a right one waits; the same dead link asked again and again is not guessing; ten new plans an hour from one address', async () => {
  const pl = await start();
  await actOn(pl, { t: 'publish', on: true });
  const c = client();
  for (let i = 0; i < 40; i++) assert.strictEqual((await c('GET', '/api/c/AAAAbbbbCCCCdddd')).status, 404, 'the same dead link is one miss');
  assert.strictEqual((await c('GET', `/api/c/${pl.id}`)).status, 200);
  for (let i = 0; i < LIMITS.missesPerIp - 1; i++) assert.strictEqual((await c('GET', `/api/c/AAAAbbbbCCCC${String(i).padStart(4, '0')}`)).status, 404);
  const stopped = await c('GET', `/api/c/${pl.id}`);
  assert.deepStrictEqual([stopped.status, /Too many wrong links/.test(stopped.data.error)], [429, true]);
  assert.strictEqual((await shopper(pl)).status, 200, 'another address is not held up');
  const starter = client();
  for (let i = 0; i < LIMITS.plansPerIp; i++) assert.strictEqual((await starter('POST', '/api/plans', NEW({ presets: [] }))).status, 200);
  const over = await starter('POST', '/api/plans', NEW());
  assert.deepStrictEqual([over.status, /10 plans from here this hour/.test(over.data.error)], [429, true]);
});

test('hostile input: a huge body is a 413, broken JSON a 400, markup never comes back, a phone number or a link is refused wherever it is typed, and ids that look like object keys are just refused', async () => {
  const pl = await start();
  const big = await pl.host('POST', `/api/h/${pl.id}/act`, { action: { t: 'details', note: 'x'.repeat(70000) } });
  assert.strictEqual(big.status, 413);
  const broken = await pl.host('POST', `/api/h/${pl.id}/act`, '{"action":');
  assert.deepStrictEqual([broken.status, broken.data.error], [400, 'That request could not be read.']);
  let r = await actOn(pl, { t: 'add', name: '<img src=x onerror=alert(1)>Post', kind: 'ship', handle: 0, days: 2 });
  assert.strictEqual(r.status, 400);
  r = await actOn(pl, { t: 'add', name: `Post ${RLO}${ZW}tsoP`, kind: 'ship', handle: 0, days: 2 });
  assert.strictEqual(r.status, 200);
  assert.strictEqual(r.data.g.methods[r.data.made].name, 'Post tsoP');
  for (const a of [{ t: 'add', name: `ring ${PHONE}`, days: 2 }, { t: 'add', name: 'see www.example.com', days: 2 }, { t: 'details', note: `noor${AT}example.com` }, { t: 'details', after: 'https://example.com' }, { t: 'details', title: '<script>alert(1)</script>' }]) {
    r = await actOn(pl, a);
    assert.strictEqual(r.status, 400, JSON.stringify(a));
  }
  for (const mid of ['__proto__', 'constructor', 'methods', `${M(1)}.name`, '', null, 7, { $ne: 1 }]) {
    for (const t of ['edit', 'toggle', 'remove']) {
      r = await actOn(pl, { t, mid, name: 'X', days: 2, on: false });
      assert.strictEqual(r.status, 404, `${t} ${JSON.stringify(mid)}`);
    }
  }
  for (const action of [null, 'publish', 7, [], { t: '__proto__' }, { t: 'toString' }]) assert.strictEqual((await actOn(pl, action)).status, 400);
  r = await pl.host('POST', '/api/plans', { name: 'Noor', presets: { length: 3, 0: 'standard' }, tz: { toString: 1 }, target: ['2026-12-24'] });
  assert.ok(r.status === 400 || r.status === 200);
  const g = await viewOf(pl);
  assert.ok(!/[<>]/.test(JSON.stringify(g)));
  // An error never carries a stack, a path or what was sent.
  assert.ok(!/at .*\.js|node_modules|x{50}/.test(big.text + broken.text));
});

test('signed in (free): the owner keeps a plan on their account and opens it as the owner on another phone; nothing is filed under the account id or the email', async () => {
  const phone = await register('noor');
  const pl = await start({}, phone);
  assert.deepStrictEqual((await phone('POST', `/api/h/${pl.id}/keep`, {})).data, { ok: true });
  const mine = await phone('GET', '/api/mine');
  assert.deepStrictEqual(mine.data.list.map((x) => [x.id, x.title]), [[pl.id, 'Fern & Finch Candles']]);
  // Another phone, signed in to the same account, with no key of its own.
  const tablet = client();
  assert.strictEqual((await tablet('POST', '/api/auth/login', { email: mail('noor'), password: 'a long enough password' })).status, 200);
  const there = await tablet('GET', `/api/h/${pl.id}`);
  assert.deepStrictEqual([there.status, there.data.g.role, there.data.g.host.name], [200, 'host', 'Noor']);
  assert.strictEqual((await tablet('POST', `/api/h/${pl.id}/act`, { action: { t: 'publish', on: true } })).data.g.live, true);
  // Somebody else's account is a stranger.
  const other = await register('mallory');
  assert.strictEqual((await other('GET', `/api/h/${pl.id}`)).status, 404);
  assert.strictEqual((await other('POST', `/api/h/${pl.id}/keep`, {})).status, 404);
  assert.deepStrictEqual((await other('GET', '/api/mine')).data.list, []);
  // Taken off the account's list; deleted for good.
  assert.strictEqual((await tablet('DELETE', '/api/mine/not-a-plan')).status, 400);
  assert.deepStrictEqual((await tablet('DELETE', `/api/mine/${pl.id}`)).data, { ok: true });
  assert.deepStrictEqual((await phone('GET', '/api/mine')).data.list, []);
  const kept = await start({}, phone);
  await phone('POST', `/api/h/${kept.id}/keep`, {});
  await phone('DELETE', `/api/h/${kept.id}`);
  assert.deepStrictEqual((await phone('GET', '/api/mine')).data.list, []);
  const all = JSON.stringify(await store.list('mine')) + JSON.stringify(await store.list('plans'));
  const uid = (await identityStore.getUserByEmail ? (await identityStore.getUserByEmail(mail('noor')) || {}).id : '') || 'no-such-id';
  assert.ok(!all.includes(mail('noor')) && !all.includes('noor@') && !all.includes(uid), 'neither the email nor the account id is in Cutoff’s own data');
});

test('what the store holds: plans and the accounts’ lists of them - and in them no browser key, no account id, no email address and no customer; a plan holds only the fields the rules know, and nothing worked out', async () => {
  const pl = await start();
  await actOn(pl, { t: 'publish', on: true });
  const doc = await store.get('plans', pl.id);
  assert.deepStrictEqual(Object.keys(doc).filter((k) => k !== 'id').sort(), ['after', 'closed', 'createdAt', 'cut', 'host', 'live', 'methods', 'note', 'occasion', 'pad', 'ships', 'target', 'title', 'tz', 'updatedAt', 'v']);
  assert.deepStrictEqual(Object.keys(doc.host).sort(), ['keyHash', 'name']);
  assert.ok(!JSON.stringify(doc).includes(pl.host.cookies.cutoff_k), 'the key itself is never stored');
  assert.strictEqual(doc.host.keyHash, G.tagOf(pl.host.cookies.cutoff_k, pl.id));
  assert.notStrictEqual(G.tagOf(pl.host.cookies.cutoff_k, pl.id), G.tagOf(pl.host.cookies.cutoff_k, 'AAAAbbbbCCCCdddd'), 'different in every plan');
  for (const m of Object.values(doc.methods)) assert.deepStrictEqual(Object.keys(m).sort(), ['at', 'days', 'handle', 'kind', 'name', 'on', 'sat']);
  assert.ok(G.isHost({ id: 'x', host: { keyHash: G.tagOf('k'.repeat(22), 'x') } }, 'k'.repeat(22), null) && !G.isHost({ id: 'x', host: { keyHash: G.tagOf('k'.repeat(22), 'x') } }, 'j'.repeat(22), null) && !G.isHost({ id: 'x' }, 'k'.repeat(22), null));
  assert.notStrictEqual(G.ownerTag('u1', 's'), G.ownerTag('u2', 's'));
  assert.notStrictEqual(G.hostTag('u1', 'a', 's'), G.hostTag('u1', 'b', 's'));
  const everything = JSON.stringify(await store.list('plans'));
  assert.ok(!everything.includes(AT) && !/"(email|uid|ip|customer|order)"/.test(everything));
  assert.strictEqual(require('../lib/store').PREFIX, '', 'the lab sets the prefix; alone there is none');
});

(async () => {
  const hostApp = express();
  hostApp.set('trust proxy', 1);
  hostApp.use('/cutoff', app);
  const server = http.createServer(hostApp).listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/cutoff`;
  let failed = 0;
  for (const t of tests) {
    try { await t.fn(); console.log(`  ok  ${t.name}`); } catch (err) { failed++; console.log(`  FAIL ${t.name}\n       ${err.stack.split('\n').slice(0, 8).join('\n       ')}`); }
  }
  server.close();
  console.log(`\n${tests.length - failed}/${tests.length} passed`);
  process.exit(failed ? 1 : 0);
})();
