// The rules first (a place, times, a pass in words, the calendar entry, a
// launch, where a star is, the compass, what a phone can be asked), then the
// data files, the sky engine against a published orbit and a second
// astronomy library's own answers, the feeds against a stand-in network, the
// alerts, the look and the page's promises, then end to end over HTTP:
//   OVERHEAD_MEMORY=1 OVERHEAD_SAMPLE_FEEDS=1 node test/run.js   (or `npm test`)
//
// The HTTP half drives the real Express app mounted under /overhead, the way
// the lab mounts it. The server's clock is stood at 6:10 PM on December 23,
// 2026 in Marietta, Georgia - thirteen minutes before the sample space
// station flies over - and moved by hand from there. Nothing here touches
// the network: the feeds answer from data/sample.js, or from a stand-in
// `fetch` where the fetching itself is what is tested, and alerts go to a
// stand-in push service.

const assert = require('assert');
const fs = require('fs');
const http = require('http');
const path = require('path');
const express = require('express');
const Astronomy = require('astronomy-engine');

if (process.env.OVERHEAD_MEMORY !== '1' || process.env.OVERHEAD_SAMPLE_FEEDS !== '1') {
  console.error('run with OVERHEAD_MEMORY=1 OVERHEAD_SAMPLE_FEEDS=1');
  process.exit(1);
}

const { app, store, clock, LIMITS } = require('../server');
const C = require('../public/overhead-core');
const sky = require('../lib/sky');
const plan = require('../lib/plan');
const feeds = require('../lib/feeds');
const push = require('../lib/push');
const alerts = require('../lib/alerts');
const sample = require('../data/sample');
const Stars = require('../public/stars');
const Land = require('../public/land');
const Cities = require('../public/cities');

const ROOT = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const tests = [];
const test = (name, fn) => tests.push({ name, fn });
const AT = String.fromCharCode(64);
const MIN = 60000;
const HOUR = 3600000;
const DAY = 86400000;
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg || ''} ${a} is not within ${tol} of ${b}`);
const angle = (a, b) => Math.abs(C.mod(a - b + 180, 360) - 180);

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

/* The evening everything stands on. */
const TZ = 'America/New_York';
const HOME = { lat: 33.95, lon: -84.55 }; // Marietta, Georgia
const T0 = Date.parse('2026-12-23T23:10:00Z'); // 6:10 PM there
let nowMs = T0;
clock.now = () => nowMs;
const at = (iso) => Date.parse(iso);

/** Errors the code logs on purpose (a feed that failed, a push that was
 *  refused) are collected here while `fn` runs, and kept off the test output. */
async function quiet(fn) {
  const lines = [];
  const real = console.error;
  console.error = (...a) => { lines.push(a.join(' ')); };
  try { await fn(lines); } finally { console.error = real; }
  return lines;
}

/* A pass built by hand, for the words. */
const PASS = {
  sat: 25544, short: 'ISS', full: 'International Space Station', name: 'ISS (ZARYA)',
  start: '2026-12-23T23:23:18.000Z', peak: '2026-12-23T23:26:20.000Z', end: '2026-12-23T23:29:26.000Z', durationS: 368,
  startAz: 315.2, startEl: 10, startDir: 'NW', peakAz: 40, maxEl: 46.6, peakDir: 'NE', endAz: 118.4, endEl: 10.1, endDir: 'ESE',
  fades: false, rangeKm: 559, mag: -2.8, quality: 'brilliant', path: [[315.2, 10], [40, 46.6], [118.4, 10.1]],
};
const pass = (over) => ({ ...PASS, ...over });

/* ================================================================== *
 * The rules
 * ================================================================== */

test('a place: rounded to a hundredth of a degree (about a kilometre) before it is kept or sent - the same rule on the phone and on the server; nonsense and the poles are refused', () => {
  assert.deepStrictEqual(C.roundPlace(33.952602, -84.549933), { lat: 33.95, lon: -84.55 });
  assert.deepStrictEqual(C.roundPlace('33.9549', '-84.5551'), { lat: 33.95, lon: -84.56 });
  for (const [la, lo] of [[33.952602, -84.549933], [-33.8688, 151.2093], [0, 0], [84.999, 179.999], [-85, -180], [51.5074, -0.1278]]) {
    assert.deepStrictEqual(C.roundPlace(la, lo), plan.place(la, lo), `${la},${lo}`);
    const p = C.roundPlace(la, lo);
    assert.ok(String(p.lat).replace(/^-?\d+\.?/, '').length <= 2 && String(p.lon).replace(/^-?\d+\.?/, '').length <= 2);
  }
  for (const bad of [[null, 1], [1, null], ['', ''], [' ', 1], ['abc', 1], [85.01, 0], [-85.01, 0], [0, 180.01], [0, -181], [NaN, 0], [Infinity, 0], [undefined, undefined], [[34], [-84]], [['34'], '-84'], [{}, 1], [true, 1]]) {
    assert.strictEqual(C.roundPlace(bad[0], bad[1]), null, JSON.stringify(bad));
    assert.strictEqual(plan.place(bad[0], bad[1]), null, JSON.stringify(bad));
  }
  assert.strictEqual(C.coordText(33.95, -84.55), '33.95° N, 84.55° W');
  assert.strictEqual(C.coordText(-33.87, 151.21), '33.87° S, 151.21° E');
});

test('finding a city: by the start of its name, with or without the state, accents or not; the nearest listed city to a shared position; 1,700+ cities, every row well formed and nothing in them that could be markup', () => {
  assert.ok(Array.isArray(Cities) && Cities.length >= 1700, String(Cities.length));
  for (const row of Cities) {
    const c = C.parseCity(row);
    assert.ok(c, `a row that does not parse: ${row}`);
    assert.ok(!/[<>&"'`\\]/.test(row.replace(/’|'/g, '')) && row.length < 80, row);
  }
  const first = (q) => { const r = C.searchCities(Cities, q); return r[0] ? `${r[0].name}|${r[0].state}|${r[0].country}` : null; };
  assert.strictEqual(first('mariet'), 'Marietta|GA|US');
  assert.strictEqual(first('atlanta ga'), 'Atlanta|GA|US');
  assert.strictEqual(first('Portland, OR'), 'Portland|OR|US');
  assert.strictEqual(first('sao paulo'), 'São Paulo||BR');
  assert.strictEqual(first('SÃO PAULO'), 'São Paulo||BR');
  assert.deepStrictEqual([C.searchCities(Cities, 'm'), C.searchCities(Cities, ''), C.searchCities(Cities, 'zzzzqq'), C.searchCities(null, 'atlanta')], [[], [], [], []]);
  assert.ok(C.searchCities(Cities, 'san').length === 8 && C.searchCities(Cities, 'san', 3).length === 3);
  // A name that starts with what was typed comes before one that only holds it.
  const spring = C.searchCities(Cities, 'spring', 8).map((c) => c.name);
  assert.ok(spring.length > 1 && spring[0].toLowerCase().startsWith('spring'));
  const marietta = C.parseCity(Cities.find((r) => r.startsWith('Marietta|GA|')));
  assert.ok(C.distanceKm(marietta, HOME) < 3);
  assert.strictEqual(C.nearestCity(Cities, { lat: 33.96, lon: -84.54 }).name, 'Marietta');
  assert.strictEqual(C.nearestCity(Cities, { lat: 25.0, lon: -40.0 }), null); // mid-Atlantic
  assert.strictEqual(C.cityLabel(marietta), 'Marietta, GA');
  assert.strictEqual(C.cityLabel({ name: 'Lyon', state: '', country: 'FR' }, () => 'France'), 'Lyon, France');
  assert.strictEqual(C.cityLabel({ name: 'Lyon', state: '', country: 'FR' }), 'Lyon');
  assert.deepStrictEqual([C.parseCity('x|y'), C.parseCity('A||us|1|2'), C.parseCity('A||US|91|2'), C.parseCity(null)], [null, null, null, null]);
  assert.strictEqual(C.fold('  Saint-Étienne’s  '), 'saint-etiennes');
});

test('times are said in the phone’s own time zone: "Tonight 6:23 PM", "Tomorrow 5:41 AM", a weekday after that - across a clock change too; how long until, how long ago, how long a pass lasts', () => {
  assert.strictEqual(C.timeText('2026-12-23T23:23:18Z', TZ), '6:23 PM');
  assert.strictEqual(C.timeText('2026-12-23T23:23:18Z', 'America/Los_Angeles'), '3:23 PM');
  assert.strictEqual(C.dayKey('2026-12-24T03:30:00Z', TZ), '2026-12-23');
  assert.strictEqual(C.dayKey('2026-12-24T05:30:00Z', TZ), '2026-12-24');
  assert.deepStrictEqual([C.hourOf('2026-12-24T05:00:00Z', TZ), C.hourOf('2026-12-23T23:10:00Z', TZ)], [0, 18]);
  assert.strictEqual(C.whenText('2026-12-23T23:23:18Z', TZ, T0), 'Tonight 6:23 PM');
  assert.strictEqual(C.whenText('2026-12-23T21:00:00Z', TZ, at('2026-12-23T15:00:00Z')), 'Today 4:00 PM');
  assert.strictEqual(C.whenText('2026-12-24T10:41:00Z', TZ, T0), 'Tomorrow 5:41 AM');
  assert.strictEqual(C.whenText('2026-12-26T23:02:00Z', TZ, T0), 'Sat, Dec 26 · 6:02 PM');
  assert.deepStrictEqual([C.dateText('2026-12-26T23:02:00Z', TZ), C.longDate('2026-12-26T23:02:00Z', TZ), C.shortDate('2026-12-26T23:02:00Z', TZ)], ['Sat, Dec 26', 'Saturday, December 26', 'Dec 26']);
  // The night the clocks go back (a 25-hour day): the next morning is still "Tomorrow".
  assert.strictEqual(C.dayLabel('2026-11-01T11:00:00Z', TZ, at('2026-10-31T04:30:00Z')), 'Tomorrow');
  assert.strictEqual(C.dayLabel('2027-03-14T10:00:00Z', TZ, at('2027-03-13T05:30:00Z')), 'Tomorrow');
  assert.deepStrictEqual([0, -5, 30000, 59 * 1000, 14 * MIN, 125 * MIN, 2 * HOUR, 30 * HOUR, 3 * DAY].map(C.countdown), ['now', 'now', 'in under a minute', 'in under a minute', 'in 14 min', 'in 2 h 5 min', 'in 2 h', 'in 30 h', 'in 3 days']);
  assert.deepStrictEqual([10000, 12 * MIN, 3 * HOUR, 2 * DAY, NaN].map(C.ago), ['just now', '12 min ago', '3 h ago', '2 days ago', 'just now']);
  assert.deepStrictEqual([45, 70, 368, 0].map(C.lengthText), ['45 sec', 'about a minute', '6 min', '0 sec']);
  for (const tz of ['America/New_York', 'UTC', 'Asia/Kolkata', 'America/Argentina/Buenos_Aires', 'Etc/GMT+5']) assert.ok(C.tzOk(tz) && plan.tzOk(tz), tz);
  for (const tz of ['Mars/Phobos', '', null, 5, 'x'.repeat(70), '../../etc/passwd', 'America/New_York; DROP', '<b>']) assert.ok(!C.tzOk(tz) && !plan.tzOk(tz), String(tz));
});

test('directions and heights the way you would say them outside - and the page and the server use the same sixteen words', () => {
  assert.deepStrictEqual(C.COMPASS_WORDS, sky.COMPASS_WORDS);
  for (let az = -720; az <= 720; az += 7.3) assert.strictEqual(C.compass(az), sky.compass(az), String(az));
  assert.deepStrictEqual([0, 22.5, 45, 90, 180, 270, 315, 359.9, 360].map(C.compass), ['N', 'NNE', 'NE', 'E', 'S', 'W', 'NW', 'N', 'N']);
  assert.deepStrictEqual([C.dirWords('NW'), C.dirWords('ESE'), C.dirWords(118.4), C.dirWords('nope')], ['northwest', 'east-southeast', 'east-southeast', 'north']);
  assert.deepStrictEqual([-3, 0, 12, 25, 47, 60, 82].map(C.heightWords), ['below the horizon', 'low', 'low', 'a third of the way up', 'about halfway up', 'high', 'almost straight overhead']);
});

test('a pass in words: how bright, whether it is worth going out for (never Hubble, never a faint one that stays low), which one leads the page, and one sentence that says where it rises, how high it climbs and whether it fades into Earth’s shadow', () => {
  assert.deepStrictEqual(['brilliant', 'good', 'faint', undefined].map(C.qualityLabel), ['Very bright', 'Bright', 'Faint', 'Faint']);
  assert.deepStrictEqual([-4, -2.8, 0, 2, 4, null, undefined, 'x'].map(C.magWords), ['as bright as Venus', 'brighter than any star', 'as bright as the brightest stars', 'like one of the brighter stars', 'faint - easy to miss', '', '', '']);
  assert.ok(C.worthALook(PASS));
  assert.ok(!C.worthALook(pass({ sat: C.HUBBLE, quality: 'good' })) && C.HUBBLE === 20580);
  assert.ok(!C.worthALook(pass({ quality: 'faint', maxEl: 29.9 })) && C.worthALook(pass({ quality: 'faint', maxEl: 30 })) && C.worthALook(pass({ quality: 'good', maxEl: 15 })) && !C.worthALook(null));
  // The rule is the server's own (lib/alerts.js), word for word in effect.
  assert.ok(read('lib/alerts.js').includes("if (pr.bright && x.maxEl < 30 && x.quality === 'faint') continue;"));
  const low = pass({ start: '2026-12-23T23:15:00Z', end: '2026-12-23T23:18:00Z', quality: 'faint', maxEl: 14 });
  assert.deepStrictEqual(C.nextUp([PASS, low], T0), { pass: PASS, best: true });
  assert.deepStrictEqual(C.nextUp([low], T0), { pass: low, best: false });
  assert.deepStrictEqual(C.nextUp([PASS], at(PASS.start) + MIN), { pass: PASS, best: true }, 'one under way still leads');
  assert.strictEqual(C.nextUp([PASS], at(PASS.end) + 1), null);
  assert.strictEqual(C.nextUp([], T0), null);
  assert.deepStrictEqual([T0, at(PASS.start), at(PASS.end), at(PASS.end) + 1].map((t) => C.passPhase(PASS, t)), ['before', 'during', 'during', 'after']);
  assert.strictEqual(C.passSentence(PASS), 'Rises in the northwest, climbs to 47° and sets in the east-southeast.');
  assert.strictEqual(C.passSentence(pass({ startEl: 31.2, startDir: 'WSW' })), 'Appears 31° up in the west-southwest, climbs to 47° and sets in the east-southeast.');
  assert.strictEqual(C.passSentence(pass({ fades: true, endEl: 38.4, endDir: 'E' })), 'Rises in the northwest, climbs to 47° and fades out 38° up in the east as it enters Earth’s shadow.');
  assert.deepStrictEqual([0, 20, 21, 50, 51, 80, 81, 100].map((c) => C.cloudWords(c).label), ['Clear sky', 'Clear sky', 'Some cloud', 'Some cloud', 'Mostly cloudy', 'Mostly cloudy', 'Overcast', 'Overcast']);
  assert.deepStrictEqual([C.cloudWords(null), C.cloudWords(undefined), C.cloudWords('x')], [null, null, null]);
  const days = C.groupByDay([PASS, pass({ start: '2026-12-24T10:41:00Z' }), pass({ start: '2026-12-24T23:00:00Z' }), pass({ start: '2026-12-26T23:02:00Z' })], TZ, T0);
  assert.deepStrictEqual(days.map((d) => [d.key, d.label, d.passes.length]), [['2026-12-23', 'Today', 1], ['2026-12-24', 'Tomorrow', 2], ['2026-12-26', 'Saturday, December 26', 1]]);
});

test('a pass as a calendar entry: the visible minutes in UTC, a reminder ten minutes ahead, CRLF line ends, no line over 75 bytes and never a character cut in half', () => {
  const ics = C.passIcs(PASS, TZ, T0);
  assert.ok(ics.startsWith('BEGIN:VCALENDAR\r\nVERSION:2.0\r\n') && ics.endsWith('END:VEVENT\r\nEND:VCALENDAR\r\n'));
  assert.ok(!/[^\r]\n/.test(ics), 'a bare line feed');
  for (const line of ics.split('\r\n')) assert.ok(Buffer.byteLength(line) <= 75, `${Buffer.byteLength(line)} bytes: ${line}`);
  const flat = ics.replace(/\r\n /g, '');
  assert.ok(flat.includes('DTSTART:20261223T232318Z\r\n') && flat.includes('DTEND:20261223T232926Z\r\n') && flat.includes('DTSTAMP:20261223T231000Z\r\n'));
  assert.ok(flat.includes(`UID:overhead-25544-20261223T232318Z${AT}challenge.strongtechnicalconsulting.com\r\n`));
  assert.ok(flat.includes('SUMMARY:ISS flies over\r\n'));
  assert.ok(flat.includes('DESCRIPTION:Very bright. Rises in the northwest\\, climbs to 47° and sets in the east-southeast. Visible for 6 min from 6:23 PM. Clouds can hide it - look up Overhead before you go out.\r\n'));
  assert.ok(flat.includes('BEGIN:VALARM\r\nACTION:DISPLAY\r\nDESCRIPTION:ISS flies over in 10 minutes. Look northwest.\r\nTRIGGER:-PT10M\r\nEND:VALARM\r\n'));
  assert.strictEqual((flat.match(/BEGIN:VEVENT/g) || []).length, 1);
  // Folding: 30 degree signs are 60 bytes; a fold never lands inside one.
  const folded = C.icsFold(`DESCRIPTION:${'°'.repeat(80)}`);
  for (const line of folded.split('\r\n')) { assert.ok(Buffer.byteLength(line) <= 75); assert.ok(!line.includes('\uFFFD')); }
  assert.strictEqual(folded.replace(/\r\n /g, ''), `DESCRIPTION:${'°'.repeat(80)}`);
  assert.strictEqual(C.icsText('a,b;c\\d\ne'), 'a\\,b\\;c\\\\d\\ne');
  assert.strictEqual(C.icsStamp('2026-12-23T23:23:18.500Z'), '20261223T232318Z');
  // A faint pass does not claim to be bright, and a name is never trusted to be clean.
  assert.ok(!C.passIcs(pass({ quality: 'faint' }), TZ, T0).includes('Faint.'));
  assert.ok(C.passIcs(pass({ short: 'A;B,C\nEND:VCALENDAR' }), TZ, T0).replace(/\r\n /g, '').includes('SUMMARY:A\\;B\\,C\\nEND:VCALENDAR flies over\r\n'));
});

test('a launch is dated only as exactly as its publisher knows it - to the minute, the hour, the day, the month or the year - and "you could see it" is only said of one that is close, set to a time and after dark', () => {
  const l = (precision, net) => ({ net: net || '2026-12-25T01:12:00Z', precision });
  assert.deepStrictEqual(C.launchWhen(l('Minute'), TZ, T0), { text: 'Tomorrow 8:12 PM', exact: true, level: 'minute', top: '8:12 PM', sub: 'Tomorrow' });
  assert.deepStrictEqual(C.launchWhen(l('Second', '2026-12-24T03:12:00Z'), TZ, T0), { text: 'Tonight 10:12 PM', exact: true, level: 'minute', top: '10:12 PM', sub: 'Tonight' });
  assert.deepStrictEqual(C.launchWhen(l('Minute', '2026-12-27T03:12:00Z'), TZ, T0), { text: 'Sat, Dec 26 · 10:12 PM', exact: true, level: 'minute', top: '10:12 PM', sub: 'Dec 26' });
  assert.deepStrictEqual(C.launchWhen(l('Hour'), TZ, T0), { text: 'Tomorrow, around 8 PM', exact: false, level: 'hour', top: '~8 PM', sub: 'Tomorrow' });
  assert.deepStrictEqual(C.launchWhen(l('Day'), TZ, T0), { text: 'Tomorrow, time not set', exact: false, level: 'day', top: 'Dec 24', sub: 'time not set' });
  assert.deepStrictEqual(C.launchWhen(l(null), TZ, T0), { text: 'Tomorrow, time not set', exact: false, level: 'day', top: 'Dec 24', sub: 'time not set' });
  assert.deepStrictEqual(C.launchWhen(l('Day', '2026-12-24T02:00:00Z'), TZ, T0).text, 'Today, time not set');
  assert.deepStrictEqual(C.launchWhen(l('Month', '2027-02-28T00:00:00Z'), 'UTC', T0), { text: 'February 2027, no day set', exact: false, level: 'month', top: 'Feb', sub: 'no day yet' });
  for (const p of ['Quarter 1', 'Half 2', 'Year', 'Fiscal Year', 'Decade']) assert.deepStrictEqual(C.launchWhen(l(p, '2027-03-31T00:00:00Z'), 'UTC', T0), { text: '2027, no date set', exact: false, level: 'year', top: '2027', sub: 'no date yet' }, p);
  for (const none of [{ net: null }, { net: 'soon' }, null, {}]) assert.deepStrictEqual(C.launchWhen(none, TZ, T0), { text: 'No date yet', exact: false, level: 'none', top: 'TBD', sub: '' });

  const view = (over) => ({ distanceKm: 706, dirWords: 'southeast', visible: true, twilight: false, ...over });
  const exact = { exact: true, level: 'minute' };
  assert.deepStrictEqual(C.launchViewText({ view: view() }, exact), { see: true, text: 'You could see this one. Look low in the southeast a few minutes after liftoff.' });
  assert.ok(C.launchViewText({ view: view({ twilight: true }) }, exact).text.includes('in twilight the plume can glow'));
  assert.deepStrictEqual(C.launchViewText({ view: view({ visible: false }) }, exact), { see: false, text: 'Close enough, but the sky will be light here. At night you would look southeast.' });
  assert.deepStrictEqual(C.launchViewText({ view: view({ visible: false, distanceKm: 3381 }) }, exact), { see: false, text: 'Too far to see from here (3,381 km).' });
  // A launch with no time yet is never promised, however close and however dark the guess.
  assert.deepStrictEqual(C.launchViewText({ view: view() }, { exact: false, level: 'day' }), { see: false, maybe: true, text: 'Close enough to see if it goes at night - 706 km to your southeast.' });
  assert.strictEqual(C.launchViewText({ view: view({ distanceKm: 3381 }) }, { exact: false, level: 'month' }).see, false);
  assert.strictEqual(C.launchViewText({ view: view() }, { exact: false, level: 'hour' }).see, true);
  assert.deepStrictEqual([C.launchViewText({}, exact), C.launchViewText(null, exact)], [{ see: false, text: '' }, { see: false, text: '' }]);
  assert.deepStrictEqual(['Go', 'TBC', 'TBD', 'Hold', 'Success', 'Failure'].map((s) => C.launchStatus({ status: s }).label), ['Go', 'To be confirmed', 'To be determined', 'On hold', 'Launched', 'Failed']);
  assert.deepStrictEqual([C.launchStatus({ status: 'Odd', statusName: 'Something new' }), C.launchStatus(null)], [{ label: 'Something new', tone: 'quiet' }, { label: 'Planned', tone: 'quiet' }]);
  const q = { night: '2027-01-03', moonlight: 'dark', moonIllum: 12 };
  assert.deepStrictEqual([C.showerWhen(q, TZ, T0), C.showerWhen({ night: '2026-12-23' }, TZ, T0), C.showerWhen({ night: '2026-12-24' }, TZ, T0)], ['The night of Sun, Jan 3', 'Tonight', 'Tomorrow night']);
  assert.deepStrictEqual([C.moonlightWords(q), C.moonlightWords({ moonlight: 'dark', moonIllum: 2 }), C.moonlightWords({ moonlight: 'some', moonIllum: 44 }), C.moonlightWords({ moonlight: 'bright', moonIllum: 97 })],
    ['Dark skies - the Moon is only 12% lit.', 'Dark skies - no Moon to speak of.', 'Some moonlight (44% lit).', 'A bright Moon (97% lit) will hide the faint ones.']);
  assert.deepStrictEqual([-4.2, -2, 0.5, 1.4].map(C.planetBrightness), ['unmistakably bright', 'very bright', 'bright', 'modest']);
  assert.strictEqual(C.planetLine({ tonight: { at: '2026-12-24T00:01:00Z', el: 56.6, dir: 'S' } }, TZ), 'Best around 7:01 PM: high in the south (57°).');
  assert.deepStrictEqual([C.planetLine({ tonight: null }, TZ), C.planetLine(null, TZ)], [null, null]);
});

test('where a star is: sidereal time, precession and altitude/azimuth agree with a second astronomy library to a quarter of a degree; Polaris sits as high as your latitude; the chart has north at the top and east on the right', () => {
  near(C.gmstDeg(Date.UTC(2000, 0, 1, 12)), 280.46061837, 1e-6);
  near(C.gmstDeg(T0), Astronomy.SiderealTime(new Date(T0)) * 15, 0.02, 'sidereal time');
  const obs = new Astronomy.Observer(HOME.lat, HOME.lon, 300);
  const named = Object.fromEntries(Stars.names.map((n) => [n[2], n]));
  for (const t of [T0, T0 + 5 * HOUR, at('2027-06-21T03:00:00Z'), at('2035-03-01T09:00:00Z')]) {
    for (const name of ['Sirius', 'Vega', 'Arcturus', 'Capella', 'Polaris', 'Betelgeuse', 'Fomalhaut']) {
      const [ra, dec] = named[name];
      Astronomy.DefineStar(Astronomy.Body.Star1, ra / 15, dec, 1000);
      const eq = Astronomy.Equator(Astronomy.Body.Star1, new Date(t), obs, true, false);
      const hor = Astronomy.Horizon(new Date(t), obs, eq.ra, eq.dec);
      const [r2, d2] = C.precess(ra, dec, t);
      const mine = C.altAz(r2, d2, HOME.lat, HOME.lon, t);
      near(mine.el, hor.altitude, 0.25, `${name} altitude at ${new Date(t).toISOString()}`);
      // An azimuth means less the nearer a star is to straight up.
      assert.ok(angle(mine.az, hor.azimuth) * Math.cos(mine.el * C.RAD) <= 0.25, `${name} azimuth ${mine.az} vs ${hor.azimuth}`);
    }
  }
  const [pr, pd] = C.precess(named.Polaris[0], named.Polaris[1], T0);
  const polaris = C.altAz(pr, pd, HOME.lat, HOME.lon, T0);
  near(polaris.el, HOME.lat, 1, 'Polaris altitude');
  assert.ok(angle(polaris.az, 0) < 1.5, 'Polaris is due north');
  // The map: straight up in the middle, the horizon the rim, north up, east RIGHT.
  const pt = (az, el, rot) => { const q = C.project(az, el, rot); return [Math.round(q.x * 1000) / 1000 + 0, Math.round(q.y * 1000) / 1000 + 0]; };
  assert.deepStrictEqual([pt(0, 90), pt(0, 0), pt(90, 0), pt(180, 0), pt(270, 0), pt(90, 45)], [[0, 0], [0, -1], [1, 0], [0, 1], [-1, 0], [0.5, 0]]);
  assert.ok(C.project(10, -5).r > 1, 'below the horizon is outside the rim');
  // Turned by the compass: facing east, east is at the top.
  assert.deepStrictEqual(pt(90, 0, 90), [0, -1]);
  assert.ok(read('public/app.js').includes('North is at the top, east on the right.'));
});

test('a satellite’s dot moves along the points the server sent - the short way round north, never past either end; the station’s ground track crosses the date line; the dot map knows land from sea', () => {
  const tr = [[350, 10], [10, 20], [30, 30]];
  const t0 = '2026-12-23T23:10:00.000Z';
  assert.deepStrictEqual(C.trackAt(tr, t0, 5, at(t0)), { az: 350, el: 10 });
  assert.deepStrictEqual(C.trackAt(tr, t0, 5, at(t0) + 2500), { az: 0, el: 15 });
  assert.deepStrictEqual(C.trackAt(tr, t0, 5, at(t0) + 10000), { az: 30, el: 30 });
  assert.deepStrictEqual([C.trackAt(tr, t0, 5, at(t0) - 1), C.trackAt(tr, t0, 5, at(t0) + 10001), C.trackAt([[1, 2]], t0, 5, at(t0)), C.trackAt(null, t0, 5, at(t0))], [null, null, null, null]);
  const g = C.groundAt([[10, 179, 420], [12, -179, 422]], t0, 10, at(t0) + 5000);
  assert.deepStrictEqual([g.lat, Math.abs(g.lon), g.altKm], [11, 180, 421]);
  assert.strictEqual(C.groundAt([[1, 2, 3]], t0, 10, at(t0)), null);
  // land.js: 144 x 72 cells of 2.5 degrees, one bit each.
  assert.deepStrictEqual([Land.cols, Land.rows, Land.cell], [144, 72, 2.5]);
  const bytes = Buffer.from(Land.bits, 'base64');
  assert.strictEqual(bytes.length, 144 * 72 / 8);
  const land = (lat, lon) => C.landBit(bytes, Land.cols, Land.rows, Math.floor((lon + 180) / 2.5), Math.floor((90 - lat) / 2.5));
  for (const [name, la, lo] of [['Georgia', 33.9, -84.5], ['the Sahara', 23, 10], ['Sydney’s hinterland', -32, 149], ['Antarctica', -80, 0], ['Moscow', 55.7, 37.6], ['Alaska', 64, -150], ['Greenland', 72, -40], ['Siberia', 65, 110], ['Chukotka', 66, 175], ['Brazil', -10, -52], ['India', 22, 78]]) assert.ok(land(la, lo), `${name} should be land`);
  for (const [name, la, lo] of [['the mid-Atlantic', 30, -40], ['the Pacific', 0, -140], ['the Indian Ocean', -30, 80], ['the Southern Ocean', -58, 100], ['the Arctic Ocean', 86, 0], ['the Gulf of Mexico', 25, -90]]) assert.ok(!land(la, lo), `${name} should be sea`);
  assert.deepStrictEqual([C.landBit(bytes, 144, 72, -1, 0), C.landBit(bytes, 144, 72, 144, 0), C.landBit(bytes, 144, 72, 0, 72)], [false, false, false]);
  let n = 0;
  for (let i = 0; i < 144 * 72; i++) if ((bytes[i >> 3] >> (i & 7)) & 1) n++;
  assert.ok(n > 2800 && n < 3400, `${n} land cells - about 30% of the globe`);
});

test('the stars: 519 down to magnitude 4 with Sirius the brightest, 33 names, the constellation lines and 22 constellation names - every number finite and on the sphere, and the licence notice kept', () => {
  assert.deepStrictEqual([Stars.stars.length / 3, Stars.names.length, Stars.constellations.length], [519, 33, 22]);
  let brightest = [0, 0, 99];
  for (let i = 0; i < Stars.stars.length; i += 3) {
    const [ra, dec, mag] = [Stars.stars[i], Stars.stars[i + 1], Stars.stars[i + 2]];
    assert.ok(ra >= 0 && ra < 360 && dec >= -90 && dec <= 90 && mag <= 4.0 && mag > -2, `star ${i / 3}`);
    if (mag < brightest[2]) brightest = [ra, dec, mag];
  }
  assert.deepStrictEqual(brightest, [101.29, -16.72, -1.4]); // Sirius, its brightness kept to a tenth
  assert.deepStrictEqual(Stars.names[0], [101.29, -16.72, 'Sirius']);
  const names = Stars.names.map((n) => n[2]);
  for (const need of ['Sirius', 'Vega', 'Polaris', 'Betelgeuse', 'Rigel', 'Arcturus', 'Capella', 'Aldebaran', 'Antares', 'Altair', 'Deneb']) assert.ok(names.includes(need), need);
  for (const n of [...Stars.names, ...Stars.constellations]) assert.ok(n.length === 3 && Number.isFinite(n[0]) && Number.isFinite(n[1]) && /^[\p{L} .’'-]{3,24}$/u.test(n[2]), JSON.stringify(n));
  for (const need of ['Orion', 'Ursa Major', 'Cassiopeia', 'Scorpius', 'Leo', 'Cygnus']) assert.ok(Stars.constellations.some((c) => c[2] === need), need);
  assert.ok(Stars.lines.length >= 100);
  for (const run of Stars.lines) { assert.ok(run.length >= 2); for (const p of run) assert.ok(p.length === 2 && p[0] >= 0 && p[0] < 360 && p[1] >= -90 && p[1] <= 90); }
  const src = read('public/stars.js');
  // BSD-3-Clause: the copyright line, the three conditions and the disclaimer travel with the data.
  assert.ok(/Copyright \(c\) \d{4},? Olaf Frohn/.test(src) && src.includes('Redistributions of source code must retain the above copyright') && src.includes('Neither the name of the copyright holder') && src.includes('THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS'), 'the notice travels with the data');
  for (const f of ['public/stars.js', 'public/land.js', 'public/cities.js']) assert.ok(read(f).startsWith('// GENERATED by tools/build-data.js'), f);
  assert.ok(read('public/cities.js').includes('GeoNames') && read('public/cities.js').includes('CC BY 4.0') && read('public/land.js').includes('Natural Earth'));
});

test('the Moon’s shape, drawn from its phase angle: lit on the right while it waxes north of the equator, on the left south of it; the compass heading from what a phone reports, turned the short way round', () => {
  assert.strictEqual(C.moonPath(90, 10, 0, 0), 'M0 -10A10 10 0 0 1 0 10A0 10 0 0 0 0 -10Z'); // first quarter: the right half
  assert.strictEqual(C.moonPath(270, 10, 0, 0), 'M0 -10A10 10 0 0 0 0 10A0 10 0 0 1 0 -10Z'); // last quarter: the left half
  assert.strictEqual(C.moonPath(180, 10, 0, 0), 'M0 -10A10 10 0 0 0 0 10A10 10 0 0 0 0 -10Z'); // full: both arcs go round the outside
  assert.strictEqual(C.moonPath(135, 10, 0, 0), 'M0 -10A10 10 0 0 1 0 10A7.07 10 0 0 1 0 -10Z'); // waxing gibbous
  assert.strictEqual(C.moonPath(45, 10, 0, 0), 'M0 -10A10 10 0 0 1 0 10A7.07 10 0 0 0 0 -10Z'); // waxing crescent
  assert.strictEqual(C.moonPath(90, 10, 0, 0, true), C.moonPath(270, 10, 0, 0));
  for (let p = -30; p <= 400; p += 13) assert.ok(/^M[\d. -]+A[\d. ]+ 0 0 [01] [\d. -]+A[\d. ]+ 0 0 [01] [\d. -]+Z$/.test(C.moonPath(p, 8, 20, 20)) && !/NaN/.test(C.moonPath(p, 8, 20, 20)), String(p));
  assert.strictEqual(C.headingFrom({ webkitCompassHeading: 123.5 }, 0), 123.5); // an iPhone says it outright
  assert.strictEqual(C.headingFrom({ absolute: true, alpha: 90 }, 0), 270); // Android: alpha runs the other way
  assert.strictEqual(C.headingFrom({ absolute: true, alpha: 90 }, 90), 0); // held sideways
  assert.deepStrictEqual([C.headingFrom({ absolute: false, alpha: 90 }, 0), C.headingFrom({ alpha: 90 }, 0), C.headingFrom(null, 0), C.headingFrom({ webkitCompassHeading: -1 }, 0), C.headingFrom({ webkitCompassHeading: NaN }, 0)], [null, null, null, null, null]);
  assert.strictEqual(C.easeAngle(350, 10, 0.5), 0);
  assert.strictEqual(C.easeAngle(10, 350, 0.5), 0);
  assert.deepStrictEqual([C.easeAngle(null, 370, 0.2), C.easeAngle(100, 200, 1), C.easeAngle(100, 200, 0)], [10, 200, 100]);
});

test('what a phone can be asked: an iPhone must be on the Home Screen before alerts can be offered, a refusal is "blocked" and never asked again, and the alert choices are cleaned by one rule on both sides', () => {
  const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1';
  const IPAD = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Safari/605.1.15';
  const PIXEL = 'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';
  assert.deepStrictEqual(C.device({ ua: IPHONE, maxTouchPoints: 5 }), { kind: 'ios', standalone: false, inApp: false });
  assert.deepStrictEqual(C.device({ ua: IPAD, maxTouchPoints: 5, standalone: true }), { kind: 'ios', standalone: true, inApp: false });
  assert.strictEqual(C.device({ ua: IPAD, maxTouchPoints: 0 }).kind, 'desktop'); // a real Mac
  assert.strictEqual(C.device({ ua: PIXEL }).kind, 'android');
  assert.strictEqual(C.device({ ua: `${IPHONE} Instagram 300.0` }).inApp, true);
  assert.deepStrictEqual(C.device(null), { kind: 'desktop', standalone: false, inApp: false });
  const all = { hasServiceWorker: true, hasPush: true, hasNotification: true, permission: 'default', subscribed: false };
  assert.strictEqual(C.alertState({ ua: IPHONE, maxTouchPoints: 5 }), 'install');
  assert.strictEqual(C.alertState({ ua: IPHONE, maxTouchPoints: 5, standalone: true }), 'unsupported'); // an iPhone too old for web push
  assert.strictEqual(C.alertState({ ua: IPHONE, standalone: true, ...all }), 'off');
  assert.strictEqual(C.alertState({ ua: PIXEL, ...all }), 'off');
  assert.strictEqual(C.alertState({ ua: PIXEL, ...all, permission: 'denied', subscribed: true }), 'blocked');
  assert.strictEqual(C.alertState({ ua: PIXEL, ...all, permission: 'granted', subscribed: true }), 'on');
  assert.strictEqual(C.alertState({ ua: PIXEL, ...all, permission: 'granted', subscribed: false }), 'off');
  assert.strictEqual(C.alertState({ ua: PIXEL, ...all, permission: 'default', subscribed: true }), 'off');
  assert.strictEqual(C.alertState({ ua: 'Mozilla/5.0 (X11; Linux x86_64)', ...all, hasPush: false }), 'unsupported');
  assert.deepStrictEqual(C.DEFAULT_PREFS, push.DEFAULT_PREFS);
  assert.deepStrictEqual(C.DEFAULT_PREFS, { passes: true, bright: true, clear: true, early: false, lead: 15, launches: true, showers: true });
  for (const p of [undefined, null, 'x', [], {}, { lead: 5 }, { lead: '30' }, { lead: 7 }, { lead: -5 }, { passes: false, early: true }, { passes: 'yes', bright: 0, clear: null }, { lead: 10, extra: 'kept?', __proto__: { early: true } }, JSON.parse('{"__proto__":{"early":true},"constructor":1,"showers":false}')]) {
    assert.deepStrictEqual(C.cleanPrefs(p), push.cleanPrefs(p), JSON.stringify(p));
    assert.deepStrictEqual(Object.keys(C.cleanPrefs(p)).sort(), ['bright', 'clear', 'early', 'launches', 'lead', 'passes', 'showers']);
  }
  assert.deepStrictEqual([C.cleanPrefs({ lead: 7 }).lead, C.cleanPrefs({ lead: '30' }).lead, C.LEADS], [15, 30, [5, 10, 15, 30]]);
});

test('distances in the reader’s units; where the station is in your sky between two reads agrees with the server to half a degree; a night of cloud in one line', async () => {
  assert.deepStrictEqual(['en-US', 'en-GB', 'en_US', 'fr-FR', 'de', 'en-CA', '', undefined].map(C.defaultUnits), ['mi', 'mi', 'mi', 'km', 'km', 'km', 'km', 'km']);
  assert.deepStrictEqual([C.distText(420, 'mi'), C.distText(420, 'km'), C.distText(5073.4, 'mi'), C.distText('x', 'mi')], ['261 mi', '420 km', '3,152 mi', '']);
  assert.deepStrictEqual([C.speedText(27603, 'mi'), C.speedText(27603, 'km'), C.speedText(null, 'km')], ['17,150 mph', '27,600 km/h', '0 km/h']);
  const { sats } = await feeds.satellites();
  const iss = sats.find((s) => s.id === 25544);
  let up = 0;
  for (let m = 0; m < 600; m += 7) {
    const d = new Date(T0 + m * MIN);
    const l = sky.look(iss, d, HOME);
    const mine = C.lookFromGround(HOME, { lat: l.lat, lon: l.lon, altKm: l.altKm });
    if (l.el > 0) {
      up++;
      near(mine.el, l.el, 0.6, `elevation at +${m} min`);
      assert.ok(angle(mine.az, l.az) * Math.cos(l.el * C.RAD) <= 0.8, `azimuth at +${m} min: ${mine.az} vs ${l.az}`);
      assert.ok(Math.abs(mine.rangeKm - l.range) / l.range < 0.01, `range at +${m} min`);
    } else assert.ok(mine.el < 1, `below the horizon at +${m} min`);
  }
  assert.ok(up >= 2, 'the station was up for some of those');
  assert.deepStrictEqual([0, 20, 21, 50, 51, 80, 81].map(C.cloudBand), [0, 0, 1, 1, 2, 2, 3]);
  const hrs = (list) => list.map((cc, i) => [T0 + i * HOUR, cc]);
  assert.strictEqual(C.cloudHours(hrs([1, 2, 3, 4]), T0 + 30 * MIN, T0 + 2 * HOUR + MIN).length, 3);
  assert.deepStrictEqual(C.cloudHours([[T0, null], [T0, 'x'], [T0, ''], null, [T0, 10], [T0 + 2 * HOUR, 5]], T0, T0 + 1), [[T0, 10]], 'an hour with no figure is not a clear one');
  assert.deepStrictEqual([[], [5, 10, 0], [90, 95, 100, 85, 10], [10, 30, 45, 20, 70], [90, 60, 70, 85, 10, 55], [10, 20, 30, 70, 90, 95], [90, 85, 70, 20, 10, 30], [10, 90, 10, 90]].map((l) => C.cloudSummary(hrs(l))),
    ['', 'Clear all night.', 'Overcast most of the night.', 'Mostly clear.', 'Mostly cloudy.', 'Clear early, clouding over later.', 'Cloudy early, clearing later.', 'Cloud comes and goes.']);
});

/* ================================================================== *
 * The sky engine
 * ================================================================== */

// The two-line element set printed in every description of the format: the
// ISS in September 2008. Here as the OMM record CelesTrak would publish.
const ISS_2008 = {
  OBJECT_NAME: 'ISS (ZARYA)', OBJECT_ID: '1998-067A', EPOCH: '2008-09-20T12:25:40.104192', MEAN_MOTION: '15.72125391', ECCENTRICITY: '.0006703',
  INCLINATION: '51.6416', RA_OF_ASC_NODE: '247.4627', ARG_OF_PERICENTER: '130.5360', MEAN_ANOMALY: '325.0288', EPHEMERIS_TYPE: '0', CLASSIFICATION_TYPE: 'U',
  NORAD_CAT_ID: '25544', ELEMENT_SET_NO: '292', REV_AT_EPOCH: '56353', BSTAR: '-.11606E-4', MEAN_MOTION_DOT: '-.00002182', MEAN_MOTION_DDOT: '0',
};
const csvOf = (rows) => {
  const head = Object.keys(rows[0]);
  const cell = (v) => (/[",]/.test(v) ? `"${String(v).replace(/"/g, '""')}"` : v);
  return `${head.join(',')}\r\n${rows.map((r) => head.map((h) => cell(r[h])).join(',')).join('\r\n')}\r\n`;
};

test('orbits: a published element set comes out as the two lines everyone prints, checksums and all; the CSV is read by column name; the station it describes is where the ISS flies', () => {
  assert.deepStrictEqual(sky.ommToTle(ISS_2008), [
    '1 25544U 98067A   08264.51782528 -.00002182  00000-0 -11606-4 0  2927',
    '2 25544  51.6416 247.4627 0006703 130.5360 325.0288 15.72125391563537',
  ]);
  assert.deepStrictEqual([sky.checksum('1 25544U 98067A   08264.51782528 -.00002182  00000-0 -11606-4 0  292'), sky.expField(0), sky.expField(0.00021), sky.expField('-.11606E-4'), sky.ndotField(0.00011), sky.ndotField(-0.00002182)], ['7', ' 00000-0', ' 21000-3', '-11606-4', ' .00011000', '-.00002182']);
  // Columns in another order, a quoted name with a comma in it, a blank line and a row with no epoch.
  const shuffled = Object.fromEntries(Object.entries({ ...ISS_2008, OBJECT_NAME: 'ISS, the "big" one' }).reverse());
  const rows = sky.parseOmmCsv(`${csvOf([shuffled])}\r\n${Object.keys(shuffled).map((k) => (k === 'EPOCH' ? '' : 'x')).join(',')}\r\n`);
  assert.strictEqual(rows.length, 1);
  assert.deepStrictEqual([rows[0].OBJECT_NAME, rows[0].NORAD_CAT_ID, rows[0].EPOCH], ['ISS, the "big" one', '25544', ISS_2008.EPOCH]);
  assert.deepStrictEqual([sky.parseOmmCsv(''), sky.parseOmmCsv('only a header'), sky.parseOmmCsv(null), sky.parseOmmCsv('<html>Too many requests</html>')], [[], [], [], []]);
  const s = sky.satFromOmm(ISS_2008);
  assert.deepStrictEqual([s.id, s.name, s.epoch], [25544, 'ISS (ZARYA)', ISS_2008.EPOCH]);
  const l = sky.look(s, new Date('2008-09-20T12:25:40Z'), HOME);
  assert.ok(l.altKm > 330 && l.altKm < 370, `altitude ${l.altKm}`); // the ISS flew at about 350 km in 2008
  assert.ok(Math.abs(l.lat) <= 51.7 && l.speedKms > 7.6 && l.speedKms < 7.8);
  assert.throws(() => sky.ommToTle({ ...ISS_2008, NORAD_CAT_ID: '123456' }), /catalog number/);
  assert.throws(() => sky.ommToTle({ ...ISS_2008, EPOCH: 'yesterday' }), /epoch/);
  for (const bad of [{ MEAN_MOTION: 'x' }, { MEAN_MOTION: '' }, { MEAN_MOTION: '0' }, { ECCENTRICITY: '1.2' }, { INCLINATION: null }, { MEAN_ANOMALY: undefined }]) assert.throws(() => sky.satFromOmm({ ...ISS_2008, ...bad }), /bad elements/, JSON.stringify(bad));
});

test('a pass is only listed when you could see it: above 10 degrees, the Sun 6 degrees or more below your horizon, and the station itself still in sunlight - checked again here for every pass in ten days', async () => {
  const list = await plan.passesFor(HOME);
  assert.ok(list.length >= 10, `${list.length} passes in ten days`);
  const { sats } = await feeds.satellites();
  const byId = Object.fromEntries(sats.map((s) => [s.id, s]));
  let prev = '';
  for (const p of list) {
    assert.ok([25544, 48274, 20580].includes(p.sat), `only the three followed: ${p.sat}`);
    assert.ok(p.start >= prev && p.start <= p.peak && p.peak <= p.end, 'in order');
    prev = p.start;
    assert.strictEqual(p.durationS, Math.round((at(p.end) - at(p.start)) / 1000));
    assert.ok(p.durationS >= 45 && p.durationS < 900);
    assert.ok(p.maxEl >= 10 && p.maxEl <= 90 && p.startEl >= 9.5 && p.endEl >= 9.5, JSON.stringify([p.startEl, p.maxEl, p.endEl]));
    for (const t of [p.start, p.peak, p.end]) {
      assert.ok(sky.sunAlt(new Date(t), HOME) <= -5.9, `dark at ${t}`);
      const l = sky.look(byId[p.sat], new Date(t), HOME);
      assert.ok(sky.sunlit(l.eci, sky.sunVectorKm(new Date(t))), `sunlit at ${t}`);
      assert.ok(l.el >= 9.5, `up at ${t}: ${l.el}`);
    }
    assert.strictEqual(p.quality, sky.quality(p.maxEl, p.mag));
    assert.deepStrictEqual([p.startDir, p.peakDir, p.endDir], [sky.compass(p.startAz), sky.compass(p.peakAz), sky.compass(p.endAz)]);
    assert.ok(p.path.length >= 2 && p.path.every((q) => q.length === 2 && q[1] >= 9.5));
    const h = C.hourOf(p.start, TZ);
    assert.ok(h >= 17 || h <= 7, `a pass at ${h}:00 local - they come after dusk and before dawn`);
    assert.ok(['ISS', 'Tiangong', 'Hubble'].includes(p.short) && p.full);
  }
  const first = list.find((p) => p.sat === 25544);
  assert.ok(first.start >= '2026-12-23T23:22' && first.start < '2026-12-23T23:25', first.start);
  near(first.maxEl, 46.6, 1.5, 'the sample pass');
  assert.deepStrictEqual([first.quality, first.startDir, first.endDir, first.fades], ['brilliant', 'NW', 'ESE', false]);
  assert.ok(first.mag <= -2.5);
  // Only the stations, when that is all that is asked for (alerts never ask for Hubble).
  const stations = await plan.passesFor(HOME, [25544, 48274]);
  assert.ok(stations.length && stations.every((p) => p.sat !== 20580) && stations.length < list.length);
  // One that has gone by is not listed.
  nowMs = at(first.end) + 1000;
  assert.ok(!(await plan.passesFor(HOME)).some((p) => p.start === first.start));
  nowMs = T0;
  // Earth's shadow, and brightness.
  const sun = { x: 1.5e8, y: 0, z: 0 };
  assert.deepStrictEqual([sky.sunlit({ x: 6800, y: 0, z: 0 }, sun), sky.sunlit({ x: -6800, y: 0, z: 0 }, sun), sky.sunlit({ x: -6800, y: 6500, z: 0 }, sun), sky.sunlit({ x: 0, y: 6800, z: 0 }, sun)], [true, false, true, true]);
  assert.deepStrictEqual([sky.quality(45, -3), sky.quality(45, -2), sky.quality(20, -1.5), sky.quality(36, 1), sky.quality(20, 1), sky.quality(20, null)], ['brilliant', 'good', 'good', 'good', 'faint', 'faint']);
  assert.deepStrictEqual([sky.MIN_EL, sky.DARK_SUN], [10, -6]);
});

test('tonight: sunset and dawn for the place, the Moon’s phase, where each planet is, whether a launch could be seen from here and which meteor shower is next - against what an almanac says for Marietta that evening', () => {
  const n = sky.night(HOME, new Date(T0));
  assert.ok(n.isDark && n.sunEl < -6);
  // Atlanta, December 23: sunset about 5:34 PM, sunrise about 7:40 AM.
  assert.ok(n.sunset > '2026-12-23T22:28' && n.sunset < '2026-12-23T22:40', n.sunset);
  assert.ok(n.sunrise > '2026-12-24T12:34' && n.sunrise < '2026-12-24T12:46', n.sunrise);
  assert.ok(n.dark > n.sunset && n.dark < '2026-12-23T23:10' && n.dawn < n.sunrise && n.dawn > '2026-12-24T12:00');
  const noon = sky.night(HOME, new Date('2026-12-23T17:00:00Z'));
  assert.ok(!noon.isDark && Math.abs(at(noon.sunset) - at(n.sunset)) < 2000 && Math.abs(at(noon.dark) - at(n.dark)) < 2000, 'asked at noon, the same night is described');
  const m = sky.moon(HOME, new Date(T0));
  assert.deepStrictEqual([m.phase, m.waxing], ['Full Moon', true]); // full at 01:28 UTC on December 24
  assert.ok(m.illum >= 99 && m.nextFull > '2026-12-24T01:00' && m.nextFull < '2026-12-24T02:00' && m.nextNew > '2027-01-07' && m.nextNew < '2027-01-09', JSON.stringify(m));
  const pl = sky.planets(HOME, new Date(T0), n);
  assert.deepStrictEqual(pl.map((p) => p.name), ['Mercury', 'Venus', 'Mars', 'Jupiter', 'Saturn']);
  for (const p of pl) assert.ok(p.el >= -90 && p.el <= 90 && p.az >= 0 && p.az < 360 && Number.isFinite(p.mag) && p.dir === sky.compass(p.az), p.name);
  const by = Object.fromEntries(pl.map((p) => [p.name, p]));
  assert.ok(by.Saturn.tonight && by.Saturn.tonight.el > 40 && by.Saturn.el > 40, 'Saturn is well up in the evening');
  assert.ok(by.Jupiter.tonight && by.Jupiter.mag < -2 && by.Venus.mag < -3.5);
  assert.strictEqual(by.Mercury.tonight, null, 'Mercury is lost in the Sun’s glare that week');
  const bodies = sky.bodiesNow(HOME, new Date(T0));
  assert.deepStrictEqual(bodies.map((b) => b.id), ['sun', 'moon', 'mercury', 'venus', 'mars', 'jupiter', 'saturn']);
  assert.ok(bodies[0].el < -6 && bodies[1].el > 0 && Number.isFinite(bodies[1].phaseAngle));
  // A launch from Cape Canaveral, seen from Marietta.
  const cape = { lat: 28.5618, lon: -80.5772 };
  const night = sky.launchView(HOME, cape, '2026-12-25T01:12:00Z');
  assert.ok(night.distanceKm > 680 && night.distanceKm < 730 && night.dir === 'SSE' && night.dirWords === 'south-southeast', JSON.stringify(night));
  assert.deepStrictEqual([night.visible, night.twilight], [true, false]);
  const dusk = sky.launchView(HOME, cape, '2026-12-23T23:05:00Z');
  assert.deepStrictEqual([dusk.visible, dusk.twilight], [true, true]);
  assert.strictEqual(sky.launchView(HOME, cape, '2026-12-24T17:00:00Z').visible, false, 'not in daylight');
  const far = sky.launchView(HOME, { lat: 34.632, lon: -120.611 }, '2026-12-25T04:00:00Z');
  assert.ok(far.distanceKm > 3000 && !far.visible && !far.twilight, 'Vandenberg is over the horizon');
  assert.deepStrictEqual([sky.launchView(HOME, { lat: null, lon: null }, '2026-12-25T04:00:00Z'), sky.launchView(HOME, cape, null), sky.launchView(HOME, null, 'x')], [null, null, null]);
  const local = (d) => plan.localDate(d, TZ);
  const next = sky.nextShowers(new Date(T0), 3, local);
  assert.deepStrictEqual(next.map((s) => [s.id, s.night]), [['quadrantids', '2027-01-03'], ['lyrids', '2027-04-22'], ['eta-aquariids', '2027-05-05']]);
  for (const s of next) assert.ok(['bright', 'some', 'dark'].includes(s.moonlight) && s.moonIllum >= 0 && s.moonIllum <= 100 && s.zhr > 0 && s.radiant);
  assert.strictEqual(sky.nextShowers(new Date('2026-12-14T00:30:00Z'), 1, local)[0].id, 'geminids'); // still the 13th in Georgia
  assert.strictEqual(sky.SHOWERS.length, 8);
});

/* ================================================================== *
 * The feeds, against a stand-in network
 * ================================================================== */

/** lib/feeds.js loaded again with the sample switch off, so its own fetching
 *  runs - against `net`, never the network. Its clock is its own. */
function liveFeeds() {
  const key = require.resolve('../lib/feeds');
  const kept = require.cache[key];
  delete require.cache[key];
  delete process.env.OVERHEAD_SAMPLE_FEEDS;
  let f;
  try { f = require('../lib/feeds'); } finally { process.env.OVERHEAD_SAMPLE_FEEDS = '1'; require.cache[key] = kept; }
  const net = { calls: [], answer: () => ({ status: 404, body: '' }) };
  f._setFetch(async (url, opts) => {
    net.calls.push({ url: String(url), headers: (opts && opts.headers) || {}, signal: Boolean(opts && opts.signal) });
    const r = await net.answer(String(url));
    if (r instanceof Error) throw r;
    return { status: r.status, text: async () => r.body };
  });
  let t = T0 + 40 * DAY; // far from anything another test left in the store
  f.clock.now = () => t;
  return { f, net, tick: (ms) => { t += ms; }, now: () => t };
}

test('CelesTrak is asked the way it asks to be: two small groups, compressed, with a name to write to, once every two hours - and on any answer but 200 it is left alone for an hour while the last good orbits carry on', async () => {
  for (const k of ['tle-stations', 'tle-visual']) await store.remove('cache', k);
  const { f, net, tick } = liveFeeds();
  try {
  assert.strictEqual(f.SAMPLE, false);
  net.answer = (url) => ({ status: 200, body: csvOf(/GROUP=STATIONS/.test(url) ? sample.omm.STATIONS : sample.omm.VISUAL) });
  const first = await f.satellites();
  assert.deepStrictEqual(net.calls.map((c) => c.url), ['https://celestrak.org/NORAD/elements/gp.php?GROUP=STATIONS&FORMAT=CSV', 'https://celestrak.org/NORAD/elements/gp.php?GROUP=VISUAL&FORMAT=CSV']);
  for (const c of net.calls) {
    assert.deepStrictEqual(c.headers, { 'User-Agent': f.UA, 'Accept-Encoding': 'gzip, br' });
    assert.ok(c.signal, 'every request can be given up on');
  }
  assert.strictEqual(f.UA, 'Overhead/1.0 (+https://challenge.strongtechnicalconsulting.com/overhead/)');
  assert.ok(!f.UA.includes(AT), 'the name is a page, not an address');
  // The stations themselves and every bright satellite - not the cargo ship docked to one.
  assert.strictEqual(first.sats.length, sample.omm.VISUAL.length + 2);
  assert.deepStrictEqual(first.sats.filter((s) => s.followed).map((s) => [s.id, s.short]).sort(), [[20580, 'Hubble'], [25544, 'ISS'], [48274, 'Tiangong']]);
  assert.ok(!first.sats.some((s) => s.id === 64000) && first.sample === false);
  // Inside two hours: nothing is asked.
  tick(119 * MIN);
  assert.strictEqual((await f.satellites()).sats.length, first.sats.length);
  assert.strictEqual(net.calls.length, 2);
  // After two hours it asks again - and is refused.
  tick(2 * MIN);
  net.answer = () => ({ status: 403, body: 'Forbidden' });
  const logged = await quiet(async () => {
    const stale = await f.satellites();
    assert.strictEqual(stale.sats.length, first.sats.length, 'the last good orbits carry on');
    assert.strictEqual(net.calls.length, 4);
    // Left alone for an hour, however often the page is opened.
    for (const m of [1, 20, 38]) { tick(m * MIN); await f.satellites(); }
    assert.strictEqual(net.calls.length, 4);
  });
  assert.deepStrictEqual(logged, ['[overhead] feed tle-stations failed: HTTP 403', '[overhead] feed tle-visual failed: HTTP 403']);
  tick(2 * MIN);
  net.answer = (url) => ({ status: 200, body: csvOf(/GROUP=STATIONS/.test(url) ? sample.omm.STATIONS : sample.omm.VISUAL) });
  await f.satellites();
  assert.strictEqual(net.calls.length, 6);
  // A page of HTML with a 200 on it is a failure too, not an empty sky.
  tick(121 * MIN);
  net.answer = () => ({ status: 200, body: '<html>Service temporarily unavailable</html>' });
  await quiet(async () => { assert.strictEqual((await f.satellites()).sats.length, first.sats.length); });
  // A second instance starts from the stored copy and asks nobody.
  const again = liveFeeds();
  again.f.clock.now = () => T0 + 40 * DAY + 5 * HOUR;
  again.net.answer = () => ({ status: 500, body: '' });
  assert.strictEqual((await again.f.satellites()).sats.length, first.sats.length);
  assert.strictEqual(again.net.calls.length, 0);
  for (const k of ['tle-stations', 'tle-visual']) await store.remove('cache', k);
  // With nothing stored and nothing answering, the page gets an empty sky, not an error.
  const cold = liveFeeds();
  cold.net.answer = () => new Error('getaddrinfo ENOTFOUND');
  await quiet(async () => { assert.deepStrictEqual((await cold.f.satellites()).sats, []); });
  } finally { await new Promise((r) => setTimeout(r, 20)); for (const k of ['tle-stations', 'tle-visual']) await store.remove('cache', k); }
});

test('when CelesTrak does not answer, the stations’ orbits come from a second source - each satellite’s own lines, whole and checked - and CelesTrak takes over again when it is back; with no source at all the page says it cannot reach the orbits, never that no pass is coming', async () => {
  const KEYS = ['tle-stations', 'tle-visual', 'tle-backup'];
  // What the rest of the run left in the store is put back at the end.
  const before = {};
  for (const k of KEYS) { before[k] = await store.get('cache', k); await store.remove('cache', k); }
  const putBack = async () => {
    await new Promise((r) => setTimeout(r, 20));
    for (const k of KEYS) { await store.remove('cache', k); if (before[k]) { const { id: _id, ...doc } = before[k]; await store.set('cache', k, doc); } }
  };
  const lines = (id) => sky.ommToTle(sample.omm.STATIONS.concat(sample.omm.VISUAL).find((r) => Number(r.NORAD_CAT_ID) === id));
  const iss = lines(25544), css = lines(48274), hst = lines(20580);
  // The lines as a second source hands them over, read back the same.
  const back = sky.satFromTle(25544, 'International Space Station', iss[0], iss[1]);
  assert.deepStrictEqual([back.id, back.tle, back.epoch.slice(0, 13)], [25544, iss, '2026-12-22T12']);
  near(sky.look(back, new Date(T0), HOME).altKm, sky.look(sky.satFromOmm(sample.omm.STATIONS[0]), new Date(T0), HOME).altKm, 0.001, 'the same orbit either way');
  // Lines for another satellite, a line cut short, a changed digit, something that is not a line at all.
  const flip = (l) => `${l.slice(0, 30)}${l[30] === '5' ? '6' : '5'}${l.slice(31)}`;
  for (const [a, b] of [[css[0], css[1]], [iss[0], css[1]], [iss[0].slice(0, 60), iss[1]], [flip(iss[0]), iss[1]], [iss[0], flip(iss[1])], [null, iss[1]], [iss[0], 42], ['<html>', '<html>'], [iss[1], iss[0]]]) {
    assert.throws(() => sky.satFromTle(25544, 'ISS', a, b), /elements|checksum|epoch|SGP4/);
  }

  const { f, net, tick } = liveFeeds();
  f.clock.now = () => base0;
  let base0 = T0 + 2 * HOUR;
  const move = (ms) => { base0 += ms; };
  try {
  assert.deepStrictEqual(f.BACKUPS.map((b) => [b.name, b.ids, b.url(25544)]), [
    ['tle-api', [25544, 48274, 20580], 'https://tle.ivanstanojevic.me/api/tle/25544'],
    ['wheretheiss', [25544], 'https://api.wheretheiss.at/v1/satellites/25544/tles'],
  ]);
  // CelesTrak hangs. The first source has Tiangong, hands over someone else's lines for the ISS and nothing for Hubble; the second has the ISS.
  net.answer = (url) => {
    if (url.includes('celestrak.org')) return Object.assign(new Error('This operation was aborted'), { name: 'AbortError' });
    if (url === 'https://tle.ivanstanojevic.me/api/tle/48274') return { status: 200, body: JSON.stringify({ satelliteId: 48274, name: 'CSS (TIANHE)', line1: css[0], line2: css[1] }) };
    if (url === 'https://tle.ivanstanojevic.me/api/tle/25544') return { status: 200, body: JSON.stringify({ satelliteId: 25544, name: 'ISS (ZARYA)', line1: css[0], line2: css[1] }) };
    if (url === 'https://api.wheretheiss.at/v1/satellites/25544/tles') return { status: 200, body: JSON.stringify({ id: '25544', name: 'iss', line1: iss[0], line2: `${iss[1]}\r` }) };
    return { status: 404, body: '{"response":{"message":"Unable to find record"}}' };
  };
  let got;
  const logged = await quiet(async () => { got = await f.satellites(); });
  assert.deepStrictEqual(logged, ['[overhead] feed tle-stations failed: This operation was aborted', '[overhead] feed tle-visual failed: This operation was aborted']);
  assert.deepStrictEqual(got.sats.map((s) => [s.id, s.short, s.followed]).sort(), [[25544, 'ISS', true], [48274, 'Tiangong', true]]);
  assert.deepStrictEqual([got.from, got.at, got.sample], ['backup', base0, false]);
  assert.deepStrictEqual(got.sats.find((s) => s.id === 25544).tle, iss, 'the ISS flies on its own lines, not the ones handed over for it');
  assert.deepStrictEqual(net.calls.map((c) => c.url).sort(), [
    'https://api.wheretheiss.at/v1/satellites/25544/tles',
    'https://celestrak.org/NORAD/elements/gp.php?GROUP=STATIONS&FORMAT=CSV',
    'https://celestrak.org/NORAD/elements/gp.php?GROUP=VISUAL&FORMAT=CSV',
    'https://tle.ivanstanojevic.me/api/tle/20580',
    'https://tle.ivanstanojevic.me/api/tle/25544',
    'https://tle.ivanstanojevic.me/api/tle/48274',
  ]);
  for (const c of net.calls) assert.ok(c.signal && c.headers['User-Agent'] === f.UA);
  // Passes can be worked out from them.
  assert.ok(sky.passes(got.sats.find((s) => s.id === 25544), HOME, new Date(T0), 48, { stdMag: -1.8 }).length >= 1);
  // Nobody is asked again inside the hour (CelesTrak) or six hours (the second source).
  move(50 * MIN);
  await f.satellites();
  assert.strictEqual(net.calls.length, 6);
  // CelesTrak is back: its copy is the one used, and the second source is left alone.
  move(15 * MIN);
  net.answer = (url) => (url.includes('celestrak.org') ? { status: 200, body: csvOf(/GROUP=STATIONS/.test(url) ? sample.omm.STATIONS : sample.omm.VISUAL) } : { status: 500, body: '' });
  const live = await f.satellites();
  assert.deepStrictEqual([live.from, live.at, live.sats.length], ['celestrak', base0, sample.omm.VISUAL.length + 2]);
  assert.strictEqual(net.calls.length, 8);
  assert.ok(net.calls.slice(6).every((c) => c.url.includes('celestrak.org')));
  // A day on with CelesTrak silent again, its copy has gone old: the second source is asked for the stations once more.
  move(25 * HOUR);
  net.answer = (url) => (url.includes('celestrak.org') ? { status: 403, body: '' } : url.endsWith('/api/tle/25544') ? { status: 200, body: JSON.stringify({ line1: iss[0], line2: iss[1] }) } : { status: 404, body: '' });
  let old;
  await quiet(async () => { old = await f.satellites(); });
  assert.deepStrictEqual([old.from, old.at], ['backup', base0]);
  assert.strictEqual(old.sats.filter((s) => s.id === 25544).length, 1, 'one ISS, not two');
  assert.strictEqual(old.sats.length, sample.omm.VISUAL.length + 2, 'the rest of the sky carries on from the last copy');
  } finally { await new Promise((r) => setTimeout(r, 20)); for (const k of KEYS) await store.remove('cache', k); }

  // Elements more than two weeks old are not flown on: the lines are from December 22.
  const late = liveFeeds();
  late.f.clock.now = () => T0 + 20 * DAY;
  late.net.answer = (url) => (url.includes('celestrak.org') ? { status: 403, body: '' } : { status: 200, body: JSON.stringify({ line1: iss[0], line2: iss[1] }) });
  let none;
  const said = await quiet(async () => { none = await late.f.satellites(); });
  assert.deepStrictEqual([none.sats, none.at], [[], 0]);
  assert.deepStrictEqual(said, ['[overhead] feed tle-stations failed: HTTP 403', '[overhead] feed tle-visual failed: HTTP 403', '[overhead] feed tle-backup failed: no second source answered']);
  await putBack();

  // What a phone is told. With orbits: where they came from. Without: that they could not be reached.
  const c = client();
  const sky1 = (await c('GET', '/api/tonight?lat=33.95&lon=-84.55&tz=America%2FNew_York')).data;
  assert.deepStrictEqual([typeof sky1.feeds.elementsAt, sky1.feeds.elementsFrom], ['string', 'celestrak']);
  const page = read('public/app.js');
  const card = page.slice(page.indexOf('function nextCard('), page.indexOf('function nextCard(') + 900);
  assert.ok(card.indexOf('if (!orbitsRead(s))') > 0 && card.indexOf('if (!orbitsRead(s))') < card.indexOf('if (!up)'), 'no orbits is said before "none coming" can be');
  assert.ok(card.includes('Can’t reach the orbit data right now') && !/None in the next 10 days[\s\S]*orbitsRead/.test(card));
  assert.ok(/orbitsRead\(s\) \? none : NO_ORBITS/.test(page), 'the passes screen says the same');
  assert.ok(/function orbitsRead\(s\) \{ return Boolean\(s && s\.feeds && s\.feeds\.elementsAt\); \}/.test(page));
});

test('launches: read once an hour, and every ten minutes while one that could go is within two hours; only what the page shows is kept, and a "watch" link only from a short list of sites', async () => {
  await store.remove('cache', 'launches');
  const { f, net, tick, now } = liveFeeds();
  try {
  const N = now() + 5 * HOUR; // liftoff
  const raw = (over) => ({
    id: 'e3df2ecd-c239-472f-95e4-2b89b4f75800', name: 'Falcon 9 Block 5 | Starlink Group 6-99', net: new Date(N).toISOString(), net_precision: { name: 'Minute' }, window_end: new Date(N + HOUR).toISOString(),
    status: { abbrev: 'Go', name: 'Go for Launch' }, launch_service_provider: { name: 'SpaceX' }, rocket: { configuration: { full_name: 'Falcon 9 Block 5', name: 'Falcon 9' } },
    mission: { name: 'Starlink Group 6-99', description: 'x'.repeat(900), orbit: { name: 'Low Earth Orbit' }, vid_urls: [{ url: 'https://evil.example/watch' }, { url: 'javascript:alert(1)' }, { url: 'http://www.youtube.com/watch?v=insecure' }, { url: 'https://www.youtube.com/watch?v=abc123' }] },
    pad: { name: 'Space Launch Complex 40', latitude: '28.56194122', longitude: '-80.57735736', location: { name: 'Cape Canaveral SFS, FL, USA' } },
    image: { image_url: 'https://example.com/big.jpg' }, program: [{ agencies: [] }], updates: [{ comment: 'ignored' }],
    ...over,
  });
  net.answer = () => ({ status: 200, body: JSON.stringify({ count: 3, results: [raw(), raw({ id: 'two', name: 'N'.repeat(300), mission: null, pad: null, status: null, rocket: null, launch_service_provider: null, net_precision: null, vid_urls: [{ url: 'https://youtube.com.evil.example/x' }] }), raw({ id: 'three', mission: { name: 'M', vid_urls: [{ url: 'https://plus.nasa.gov/scheduled-video/x/' }] }, pad: { name: 'P', latitude: 'abc', longitude: null, location: {} } })] }) });
  const got = await f.launches();
  assert.strictEqual(net.calls[0].url, 'https://ll.thespacedevs.com/2.3.0/launches/upcoming/?limit=15&hide_recent_previous=true');
  assert.deepStrictEqual(got.list[0], {
    id: 'e3df2ecd-c239-472f-95e4-2b89b4f75800', name: 'Falcon 9 Block 5 | Starlink Group 6-99', net: new Date(N).toISOString(), precision: 'Minute', windowEnd: new Date(N + HOUR).toISOString(),
    status: 'Go', statusName: 'Go for Launch', provider: 'SpaceX', rocket: 'Falcon 9 Block 5', mission: 'Starlink Group 6-99', missionText: 'x'.repeat(600), orbit: 'Low Earth Orbit',
    pad: 'Space Launch Complex 40', place: 'Cape Canaveral SFS, FL, USA', lat: 28.56194122, lon: -80.57735736, watch: 'https://www.youtube.com/watch?v=abc123',
  });
  assert.deepStrictEqual([got.list[1].name.length, got.list[1].watch, got.list[1].lat, got.list[1].lon, got.list[1].status, got.list[1].rocket, got.list[1].mission, got.list[1].precision], [140, null, null, null, null, null, null, null]);
  assert.deepStrictEqual([got.list[2].watch, got.list[2].lat, got.list[2].lon], ['https://plus.nasa.gov/scheduled-video/x/', null, null]);
  assert.strictEqual(got.sample, false);
  // Five hours out: once an hour.
  for (const [step, calls] of [[30 * MIN, 1], [31 * MIN, 2], [61 * MIN, 3], [61 * MIN, 4]]) { tick(step); await f.launches(); assert.strictEqual(net.calls.length, calls, `after ${step / MIN} more minutes`); }
  // Now under two hours to go: every ten minutes - six an hour, inside the feed's fifteen.
  assert.ok(N - now() < 2 * HOUR);
  for (const [step, calls] of [[6 * MIN, 4], [5 * MIN, 5], [9 * MIN, 5], [2 * MIN, 6]]) { tick(step); await f.launches(); assert.strictEqual(net.calls.length, calls, `after ${step / MIN} more minutes`); }
  assert.deepStrictEqual([f.launchTtl([]), f.launchTtl(null), f.launchTtl([{ net: new Date(now() + 90 * MIN).toISOString(), status: 'Go' }]), f.launchTtl([{ net: new Date(now() + 90 * MIN).toISOString(), status: 'TBD' }]), f.launchTtl([{ net: new Date(now() - 20 * MIN).toISOString(), status: 'TBC' }]), f.launchTtl([{ net: new Date(now() - 40 * MIN).toISOString(), status: 'Go' }]), f.launchTtl([{ net: new Date(now() + 3 * HOUR).toISOString(), status: 'Go' }])],
    [HOUR, HOUR, 10 * MIN, HOUR, 10 * MIN, HOUR, HOUR]);
  // Rate limited: an hour's silence, and the list it had.
  tick(11 * MIN);
  net.answer = () => ({ status: 429, body: '{"detail":"Request was throttled."}' });
  await quiet(async () => {
    assert.strictEqual((await f.launches()).list.length, 3);
    tick(30 * MIN); await f.launches(); tick(29 * MIN); await f.launches();
  });
  assert.strictEqual(net.calls.length, 7);
  assert.deepStrictEqual(feeds.slimLaunch({}), { id: '', name: '', net: null, precision: null, windowEnd: null, status: null, statusName: null, provider: null, rocket: null, mission: null, missionText: null, orbit: null, pad: null, place: null, lat: null, lon: null, watch: null });
  // A pad placed off the globe has no place.
  assert.deepStrictEqual([feeds.slimLaunch({ pad: { latitude: '95', longitude: '10' } }).lat, feeds.slimLaunch({ pad: { latitude: '', longitude: '10' } }).lon, feeds.slimLaunch({ pad: { location: { latitude: 28.5, longitude: -80.5 } } }).lat], [null, null, 28.5]);
  } finally { await new Promise((r) => setTimeout(r, 20)); await store.remove('cache', 'launches'); }
});

test('the cloud forecast is asked about a square ten kilometres across, never the spot; it is held in memory for an hour and never written to the store; an hour with no figure is unknown, not clear', async () => {
  const { f, net, tick, now } = liveFeeds();
  const h0 = Math.floor(now() / HOUR) * HOUR;
  net.answer = () => ({ status: 200, body: JSON.stringify({ hourly: { time: [h0 / 1000, h0 / 1000 + 3600, h0 / 1000 + 7200, h0 / 1000 + 10800, 'x'], cloud_cover: [12, 87.6, null, 140, 5] } }) });
  const before = store._dump();
  const got = await f.clouds(33.9526, -84.5499);
  assert.strictEqual(net.calls[0].url, 'https://api.open-meteo.com/v1/forecast?latitude=34&longitude=-84.5&hourly=cloud_cover&forecast_days=3&timezone=GMT&timeformat=unixtime');
  assert.ok(!/33\.9|84\.54|84\.55/.test(net.calls[0].url));
  assert.deepStrictEqual(got.hours, [[h0, 12], [h0 + HOUR, 88]]);
  assert.deepStrictEqual([f.cloudAt(got.hours, h0), f.cloudAt(got.hours, h0 + HOUR - 1), f.cloudAt(got.hours, h0 + HOUR), f.cloudAt(got.hours, h0 + 2 * HOUR), f.cloudAt(got.hours, h0 - 1), f.cloudAt([], h0)], [12, 12, 88, null, null, null]);
  // Anywhere in the same square within the hour: nothing is asked.
  await f.clouds(33.96, -84.52); tick(59 * MIN); await f.clouds(34.04, -84.46);
  assert.strictEqual(net.calls.length, 1);
  tick(2 * MIN); await f.clouds(33.95, -84.55);
  assert.strictEqual(net.calls.length, 2);
  assert.strictEqual(store._dump(), before, 'nothing about a place reaches the store');
  // A failure is logged without the place, and the page carries on with no forecast.
  net.answer = () => ({ status: 500, body: '' });
  const logged = await quiet(async () => { assert.deepStrictEqual((await f.clouds(10.12, 20.34)).hours, []); });
  assert.deepStrictEqual(logged, ['[overhead] feed clouds failed: HTTP 500']);
  // However many places are asked about, only the newest few hundred are held.
  net.answer = () => ({ status: 200, body: JSON.stringify({ hourly: { time: [h0 / 1000], cloud_cover: [1] } }) });
  for (let i = 0; i < f.MEM_MAX + 40; i++) await f.clouds(-60 + (i % 100) * 0.5, -170 + Math.floor(i / 100) * 0.5);
  assert.strictEqual(f._held(), f.MEM_MAX);
  assert.strictEqual(store._dump(), before);
  assert.ok(read('lib/feeds.js').includes("if (SAMPLE && process.env.K_SERVICE) {\n  throw new Error('OVERHEAD_SAMPLE_FEEDS=1 is for local use only and is refused on Cloud Run.');"));
});

/* ================================================================== *
 * Alerts
 * ================================================================== */

const b64u = (n, ch) => (ch || 'A').repeat(n);
let phoneNo = 0;
/** A phone's push subscription, as a browser hands it over. Made up. */
function phone(host) {
  phoneNo++;
  return { endpoint: `https://${host || 'fcm.googleapis.com'}/fcm/send/test-phone-${String(phoneNo).padStart(4, '0')}`, expirationTime: null, keys: { p256dh: `B${b64u(86, 'p')}`, auth: b64u(22, 'a') } };
}
const pushed = [];
let pushAnswer = () => null; // return a status code to refuse
push._setSender(async (sub, payload, opts) => {
  const code = pushAnswer(sub);
  pushed.push({ endpoint: sub.endpoint, keys: sub.keys, msg: JSON.parse(payload), opts, refused: code || null });
  if (code) throw Object.assign(new Error(`push service said ${code}`), { statusCode: code });
});
const subDoc = (over) => ({ lat: HOME.lat, lon: HOME.lon, tz: TZ, prefs: { ...push.DEFAULT_PREFS }, sent: {}, ...over });
/** Stand-ins for what alerts read, put back afterwards. */
async function withSky({ passes, clouds, launches }, fn) {
  const real = [plan.passesFor, feeds.clouds, feeds.launches];
  if (passes) plan.passesFor = async (_p, only) => passes.filter((x) => !only || only.includes(x.sat));
  if (clouds) feeds.clouds = async () => ({ at: nowMs, hours: clouds });
  if (launches) feeds.launches = async () => ({ at: nowMs, list: launches });
  try { return await fn(); } finally { [plan.passesFor, feeds.clouds, feeds.launches] = real; }
}

test('the push service is one of the browsers’ own, never an address a caller chose; a subscription is its endpoint and two keys and nothing else; the signing keys are made once', async () => {
  for (const ok of ['https://web.push.apple.com/QGX-abc_123', 'https://fcm.googleapis.com/fcm/send/abc:def', 'https://updates.push.services.mozilla.com/wpush/v2/gAAA', 'https://db5p.notify.windows.com/w/?token=abc', 'https://android.googleapis.com/gcm/send/x']) assert.ok(push.endpointOk(ok), ok);
  for (const bad of ['http://fcm.googleapis.com/fcm/send/x', 'https://fcm.googleapis.com:8443/x', `https://user:pw${AT}fcm.googleapis.com/x`, 'https://fcm.googleapis.com.evil.example/x', 'https://evil.example/fcm.googleapis.com', 'https://evilfcm.googleapis.com/x', 'https://notify.windows.com.evil.example/x', 'https://169.254.169.254/latest/meta-data', 'https://localhost/x', 'file:///etc/passwd', 'javascript:alert(1)', '', null, undefined, {}, ['https://fcm.googleapis.com/x', 'y'], `https://fcm.googleapis.com/${'x'.repeat(1000)}`]) assert.ok(!push.endpointOk(bad), String(bad));
  const p = phone();
  assert.deepStrictEqual(push.cleanSubscription({ ...p, extra: 'x', userAgent: 'y' }), { endpoint: p.endpoint, keys: p.keys });
  assert.deepStrictEqual(push.cleanSubscription({ ...p, keys: { ...p.keys, more: 1 } }), { endpoint: p.endpoint, keys: p.keys });
  for (const bad of [null, 'x', {}, { endpoint: p.endpoint }, { ...p, keys: { p256dh: p.keys.p256dh } }, { ...p, keys: { ...p.keys, auth: 5 } }, { ...p, keys: { ...p.keys, p256dh: 'has spaces' } }, { ...p, keys: { ...p.keys, p256dh: 'x'.repeat(121) } }, { ...p, keys: { ...p.keys, auth: 'x'.repeat(41) } }, { ...p, endpoint: 'https://evil.example/x' }]) assert.strictEqual(push.cleanSubscription(bad), null, JSON.stringify(bad));
  assert.ok(/^[0-9a-f]{40}$/.test(push.subId(p.endpoint)) && push.subId(p.endpoint) === push.subId(p.endpoint) && push.subId(p.endpoint) !== push.subId(phone().endpoint));
  const k = await push.keys();
  assert.ok(/^[A-Za-z0-9_-]{87}$/.test(k.publicKey) && /^[A-Za-z0-9_-]{43}$/.test(k.privateKey));
  const bytes = C.keyBytes(k.publicKey);
  assert.deepStrictEqual([bytes.length, bytes[0]], [65, 4]); // an uncompressed P-256 point, as pushManager.subscribe wants
  const kept = await store.get('config', 'vapid');
  assert.deepStrictEqual([kept.publicKey, kept.privateKey], [k.publicKey, k.privateKey]);
  assert.deepStrictEqual(await push.keys(), k);
  // One alert: what the phone is sent, and how.
  pushed.length = 0;
  const doc = { id: push.subId(p.endpoint), ...p };
  await store.set('subs', doc.id, subDoc(p));
  assert.strictEqual(await push.send(doc, { title: 'T', body: 'B', tag: 'pass-25544-2026-12-23T23:23', url: './#passes' }), 'sent');
  assert.deepStrictEqual(pushed[0].msg, { title: 'T', body: 'B', tag: 'pass-25544-2026-12-23T23:23', url: './#passes' });
  assert.deepStrictEqual([pushed[0].endpoint, pushed[0].keys], [p.endpoint, p.keys]);
  const o = pushed[0].opts;
  assert.deepStrictEqual([o.TTL, o.urgency, o.topic, o.timeout], [1800, 'high', 'pass-25544-2026-12-23T2323', 8000]);
  assert.ok(/^[A-Za-z0-9_-]{1,32}$/.test(o.topic));
  assert.deepStrictEqual(o.vapidDetails, { subject: 'https://challenge.strongtechnicalconsulting.com/overhead/', publicKey: k.publicKey, privateKey: k.privateKey });
  // An alert is of no use after the pass: the push service drops it after half an hour.
  // The push service says the phone is gone: its record goes too. Any other refusal leaves it.
  await quiet(async () => {
    pushAnswer = () => 500;
    assert.strictEqual(await push.send(doc, { title: 'T', body: 'B' }), 'failed');
    assert.ok(await store.get('subs', doc.id));
    pushAnswer = () => 410;
    assert.strictEqual(await push.send(doc, { title: 'T', body: 'B' }), 'gone');
    assert.strictEqual(await store.get('subs', doc.id), null);
  });
  pushAnswer = () => null;
});

test('a pass alert: due from "lead" plus ten minutes before it rises until two minutes before; only the stations; with the phone’s choices, only a bright one, only under a clear enough forecast, and not before 7 AM', async () => {
  const S = at(PASS.start);
  const due = async (t, prefs, sky0) => withSky({ passes: [PASS], clouds: [], launches: [], ...sky0 }, async () => (await alerts.dueFor(subDoc({ prefs: { ...push.DEFAULT_PREFS, launches: false, showers: false, ...prefs } }), t)).map((d) => d.key));
  const KEY = ['pass:25544:2026-12-23T23:23'];
  assert.strictEqual(alerts.SLACK, 10 * MIN);
  // Fifteen minutes' notice, checked every ten: due from 25 minutes out.
  assert.deepStrictEqual([await due(S - 25 * MIN - 1), await due(S - 25 * MIN), await due(S - 15 * MIN), await due(S - 2 * MIN), await due(S - 2 * MIN + 1), await due(S + MIN)], [[], KEY, KEY, KEY, [], []]);
  for (const lead of [5, 10, 30]) assert.deepStrictEqual([await due(S - (lead + 10) * MIN - 1, { lead }), await due(S - (lead + 10) * MIN, { lead })], [[], KEY], `lead ${lead}`);
  // So with a check on every tenth minute, whenever the pass is, one check lands at least `lead` minutes ahead.
  for (let offset = 0; offset < 10; offset++) {
    const ticks = [];
    for (let t = S - 60 * MIN + offset * MIN; t < S; t += 10 * MIN) if ((await due(t)).length) ticks.push((S - t) / MIN);
    assert.ok(ticks[0] >= 15 && ticks[0] < 25.01, `first check ${ticks[0]} minutes ahead`);
  }
  assert.deepStrictEqual(await due(S - 15 * MIN, { passes: false }), []);
  // What it says.
  const [d] = await withSky({ passes: [PASS], clouds: [], launches: [] }, () => alerts.dueFor(subDoc(), S - 15 * MIN));
  assert.deepStrictEqual(d.msg, { title: 'ISS overhead at 6:23 PM', body: 'Very bright. Look northwest: it rises there and climbs to 47° for about 6 min. It sets in the east-southeast.', tag: 'pass-25544-2026-12-23T23:23', url: './#passes' });
  assert.strictEqual(alerts.passMessage(pass({ fades: true, endDir: 'E', quality: 'good' }), 'America/Chicago').body, 'Bright. Look northwest: it rises there and climbs to 47° for about 6 min. It fades out in the east as it enters Earth\'s shadow.');
  assert.strictEqual(alerts.passMessage(pass({ quality: 'faint' }), 'America/Chicago').title, 'ISS overhead at 5:23 PM');
  // Hubble is never alerted, whatever it does.
  assert.deepStrictEqual(await due(S - 15 * MIN, {}, { passes: [pass({ sat: 20580, short: 'Hubble' })] }), []);
  assert.deepStrictEqual(await due(S - 15 * MIN, {}, { passes: [pass({ sat: 48274, short: 'Tiangong' })] }), ['pass:48274:2026-12-23T23:23']);
  // Only the bright ones.
  const low = pass({ quality: 'faint', maxEl: 22 });
  assert.deepStrictEqual([await due(S - 15 * MIN, {}, { passes: [low] }), await due(S - 15 * MIN, { bright: false }, { passes: [low] }), await due(S - 15 * MIN, {}, { passes: [pass({ quality: 'faint', maxEl: 30 })] }), await due(S - 15 * MIN, {}, { passes: [pass({ quality: 'good', maxEl: 22 })] })], [[], KEY, KEY, KEY]);
  // Only under a clear enough sky: 60% is the line, and no forecast counts as clear.
  const hour = Math.floor(S / HOUR) * HOUR;
  const cloudy = (cc) => ({ clouds: [[hour - HOUR, 0], [hour, cc], [hour + HOUR, 0]] });
  assert.deepStrictEqual([await due(S - 15 * MIN, {}, cloudy(60)), await due(S - 15 * MIN, {}, cloudy(61)), await due(S - 15 * MIN, {}, cloudy(100)), await due(S - 15 * MIN, { clear: false }, cloudy(100)), await due(S - 15 * MIN, {}, { clouds: [[hour - HOUR, 100]] })], [KEY, [], [], KEY, KEY]);
  // Not before 7 AM, unless asked.
  const early = (iso) => pass({ start: iso, end: new Date(at(iso) + 5 * MIN).toISOString() });
  const e1 = early('2026-12-24T10:41:00.000Z'); // 5:41 AM
  const e2 = early('2026-12-24T11:59:00.000Z'); // 6:59 AM
  const e3 = early('2026-12-24T12:00:00.000Z'); // 7:00 AM
  const e4 = early('2026-12-24T05:10:00.000Z'); // 12:10 AM
  for (const [p, plain, withEarly] of [[e1, 0, 1], [e2, 0, 1], [e3, 1, 1], [e4, 0, 1]]) {
    assert.deepStrictEqual([(await due(at(p.start) - 15 * MIN, {}, { passes: [p] })).length, (await due(at(p.start) - 15 * MIN, { early: true }, { passes: [p] })).length], [plain, withEarly], p.start);
  }
  // The hour is the phone's own: the moment that is 5:41 AM in Georgia is 7:41 PM in Tokyo.
  assert.strictEqual((await withSky({ passes: [e1], clouds: [], launches: [] }, () => alerts.dueFor(subDoc({ tz: 'Asia/Tokyo', lat: 35.68, lon: 139.69 }), at(e1.start) - 15 * MIN))).length, 1);
});

test('a launch alert: a launch that is Go or to be confirmed, within 35 minutes, close enough and after dark where the phone is; a meteor shower alert: the evening of its peak night, once', async () => {
  const N = at('2026-12-25T01:12:00Z'); // 8:12 PM in Georgia
  const cape = { id: 'e3df2ecd-c239', name: 'Falcon 9 Block 5 | Starlink', net: new Date(N).toISOString(), status: 'Go', rocket: 'Falcon 9 Block 5', mission: 'Starlink Group 6-99', pad: 'SLC-40', place: 'Cape Canaveral SFS, FL, USA', lat: 28.5618, lon: -80.5772 };
  const due = async (t, launch, sub) => withSky({ passes: [], clouds: [], launches: [launch || cape] }, async () => alerts.dueFor(subDoc({ prefs: { ...push.DEFAULT_PREFS, passes: false, showers: false }, ...sub }), t));
  const keys = async (...a) => (await due(...a)).map((d) => d.key);
  const KEY = ['launch:e3df2ecd-c239:2026-12-25T01:12'];
  assert.deepStrictEqual([await keys(N - 35 * MIN - 1), await keys(N - 35 * MIN), await keys(N - MIN), await keys(N), await keys(N + 1)], [[], KEY, KEY, KEY, []]);
  const [d] = await due(N - 30 * MIN);
  assert.deepStrictEqual(d.msg, { title: 'Falcon 9 Block 5 launches at 8:12 PM', body: 'Starlink Group 6-99 from Cape Canaveral SFS, FL, USA. If skies are clear, look low in the south-southeast a few minutes after liftoff.', tag: 'launch-e3df2ecd-c239', url: './#launches' });
  for (const status of ['TBC']) assert.deepStrictEqual(await keys(N - 30 * MIN, { ...cape, status }), KEY);
  for (const status of ['TBD', 'Hold', 'Success', 'Failure', null]) assert.deepStrictEqual(await keys(N - 30 * MIN, { ...cape, status }), [], String(status));
  assert.deepStrictEqual(await keys(N - 30 * MIN, { ...cape, net: null }), []);
  assert.deepStrictEqual(await keys(N - 30 * MIN, { ...cape, lat: null, lon: null }), [], 'a pad nobody placed');
  assert.deepStrictEqual(await keys(N - 30 * MIN, cape, { lat: 47.61, lon: -122.33, tz: 'America/Los_Angeles' }), [], 'Seattle is too far');
  const noon = at('2026-12-24T17:00:00Z');
  assert.deepStrictEqual(await keys(noon - 30 * MIN, { ...cape, net: new Date(noon).toISOString() }), [], 'not in daylight');
  assert.deepStrictEqual(await keys(N - 30 * MIN, cape, { prefs: { ...push.DEFAULT_PREFS, passes: false, showers: false, launches: false } }), []);
  // In twilight the alert says what to look for; a tag never carries anything but letters, digits and dashes.
  const duskNet = at('2026-12-23T23:05:00Z');
  const [tw] = await due(duskNet - 20 * MIN, { ...cape, id: '<b>x</b> "y" ../z', net: new Date(duskNet).toISOString(), rocket: null, mission: null, place: null });
  assert.deepStrictEqual([tw.msg.title, tw.msg.tag], ['A rocket launches at 6:05 PM', 'launch-bxbyz']);
  assert.ok(tw.msg.body.startsWith('Falcon 9 Block 5 | Starlink from SLC-40.') && tw.msg.body.endsWith('- in twilight the plume can glow high in sunlight.'));
  assert.strictEqual(alerts.safeKey(tw.key), 'launch__b_x__b___y_____z_2026-12-23T23_05');
  // Meteor showers: the Geminids peak on the night of December 13.
  const shower = async (iso, sub) => withSky({ passes: [], clouds: [], launches: [] }, async () => (await alerts.dueFor(subDoc({ prefs: { ...push.DEFAULT_PREFS, passes: false, launches: false }, ...sub }), at(iso))).map((x) => x.key));
  const G = ['shower:geminids:2026-12-13'];
  assert.deepStrictEqual([await shower('2026-12-13T23:59:00Z'), await shower('2026-12-14T00:00:00Z'), await shower('2026-12-14T03:59:00Z'), await shower('2026-12-14T04:00:00Z'), await shower('2026-12-15T01:00:00Z'), await shower('2026-12-13T01:00:00Z')], [[], G, G, [], [], []]);
  assert.deepStrictEqual(await shower('2026-12-14T00:30:00Z', { prefs: { ...push.DEFAULT_PREFS, passes: false, launches: false, showers: false } }), []);
  // 7 PM on the 13th in Los Angeles is three hours later.
  assert.deepStrictEqual([await shower('2026-12-14T01:00:00Z', { tz: 'America/Los_Angeles' }), await shower('2026-12-14T03:30:00Z', { tz: 'America/Los_Angeles' })], [[], G]);
  const [msg] = await withSky({ passes: [], clouds: [], launches: [] }, () => alerts.dueFor(subDoc({ prefs: { ...push.DEFAULT_PREFS, passes: false, launches: false } }), at('2026-12-14T00:30:00Z')));
  assert.strictEqual(msg.msg.title, 'Geminids peak tonight');
  assert.ok(/^Up to about 150 an hour under perfect skies\. Best looking east, all night\. (The Moon is bright, so expect only the brighter ones\.|Some moonlight tonight\.|Dark skies, no bright Moon\.)$/.test(msg.msg.body), msg.msg.body);
  assert.deepStrictEqual([msg.msg.tag, msg.msg.url], ['shower-geminids', './']);
});

test('one check over every phone: each alert goes out once however often the check runs, at most one check a minute, a phone the push service says is gone is forgotten, sent marks are dropped after four days, and a check that runs long stops and the next one carries on from there', async () => {
  for (const d of await store.list('subs', { limit: 500 })) await store.remove('subs', d.id);
  alerts._reset(); plan._reset();
  pushed.length = 0;
  const S = at(PASS.start);
  nowMs = S - 20 * MIN;
  const phones = [phone(), phone('web.push.apple.com'), phone(), phone()];
  const ids = phones.map((p) => push.subId(p.endpoint));
  await store.set('subs', ids[0], subDoc(phones[0]));
  await store.set('subs', ids[1], subDoc({ ...phones[1], sent: { 'pass_25544_2026-12-19T23_10': nowMs - 5 * DAY, 'pass_25544_2026-12-22T23_40': nowMs - DAY } }));
  await store.set('subs', ids[2], subDoc({ ...phones[2], prefs: { ...push.DEFAULT_PREFS, passes: false } }));
  await store.set('subs', ids[3], subDoc({ ...phones[3], lat: 47.61, lon: -122.33, tz: 'America/Los_Angeles' })); // Seattle: no pass just now
  // The real sample sky this time: what is due is whatever the rules say.
  const expected = {};
  for (let i = 0; i < 4; i++) expected[ids[i]] = (await alerts.dueFor({ id: ids[i], ...(await store.get('subs', ids[i])) }, nowMs)).map((d) => d.key);
  assert.deepStrictEqual([expected[ids[0]], expected[ids[1]], expected[ids[2]], expected[ids[3]]], [['pass:25544:2026-12-23T23:23'], ['pass:25544:2026-12-23T23:23'], [], []]);
  assert.deepStrictEqual(await alerts.tick(), { ok: true, phones: 4, checked: 4, sent: 2, gone: 0 });
  assert.deepStrictEqual(pushed.map((p) => p.endpoint).sort(), [phones[0].endpoint, phones[1].endpoint].sort());
  assert.ok(pushed.every((p) => p.msg.title === 'ISS overhead at 6:23 PM' && p.msg.url === './#passes' && p.opts.urgency === 'high'));
  // Again at once: nothing runs. A minute later: it runs and sends nothing twice.
  assert.deepStrictEqual(await alerts.tick(), { skipped: true });
  nowMs += 54 * 1000; assert.deepStrictEqual(await alerts.tick(), { skipped: true });
  nowMs += 2 * 1000; assert.deepStrictEqual(await alerts.tick(), { ok: true, phones: 4, checked: 4, sent: 0, gone: 0 });
  nowMs += 10 * MIN; assert.deepStrictEqual(await alerts.tick(), { ok: true, phones: 4, checked: 4, sent: 0, gone: 0 });
  assert.strictEqual(pushed.length, 2);
  // What is kept of it: a mark per alert, under a name the store will take, and nothing older than four days.
  const one = await store.get('subs', ids[1]);
  assert.deepStrictEqual(Object.keys(one.sent).sort(), ['pass_25544_2026-12-22T23_40', 'pass_25544_2026-12-23T23_23']);
  assert.deepStrictEqual(Object.keys((await store.get('subs', ids[0])).sent), ['pass_25544_2026-12-23T23_23']);
  assert.deepStrictEqual((await store.get('subs', ids[2])).sent, {});
  // A push that fails is not marked, so the next check tries again; a phone that is gone is forgotten.
  alerts._reset();
  for (const i of [0, 1]) await store.set('subs', ids[i], subDoc(phones[i]));
  nowMs = S - 20 * MIN;
  pushed.length = 0;
  await quiet(async () => {
    pushAnswer = (sub) => (sub.endpoint === phones[0].endpoint ? 503 : sub.endpoint === phones[1].endpoint ? 410 : null);
    assert.deepStrictEqual(await alerts.tick(), { ok: true, phones: 4, checked: 4, sent: 0, gone: 1 });
  });
  assert.strictEqual(await store.get('subs', ids[1]), null);
  assert.deepStrictEqual((await store.get('subs', ids[0])).sent, {});
  pushAnswer = () => null;
  nowMs += MIN;
  assert.deepStrictEqual(await alerts.tick(), { ok: true, phones: 3, checked: 3, sent: 1, gone: 0 });
  assert.strictEqual(pushed[pushed.length - 1].endpoint, phones[0].endpoint);
  // One phone's sums failing does not stop the others.
  alerts._reset();
  await store.set('subs', ids[0], subDoc(phones[0]));
  nowMs = S - 20 * MIN;
  const realClouds = feeds.clouds;
  feeds.clouds = async (lat) => { if (lat > 40) throw new Error('no forecast'); return realClouds(lat, HOME.lon); };
  const logged = await quiet(async () => { assert.deepStrictEqual(await alerts.tick(), { ok: true, phones: 3, checked: 3, sent: 1, gone: 0 }); });
  feeds.clouds = realClouds;
  assert.deepStrictEqual(logged, ['[overhead] tick: could not work out alerts']);
  // A check that runs long: it stops at forty seconds and the next one starts where it left off.
  for (const d of await store.list('subs', { limit: 500 })) await store.remove('subs', d.id);
  alerts._reset();
  const five = [1, 2, 3, 4, 5].map((n) => ({ p: phone(), lat: 10 + n }));
  for (const x of five) await store.set('subs', push.subId(x.p.endpoint), subDoc({ ...x.p, lat: x.lat, lon: 0, tz: 'UTC' }));
  const order = five.slice().sort((a, b) => push.subId(a.p.endpoint).localeCompare(push.subId(b.p.endpoint))).map((x) => x.lat);
  const seen = [];
  const realTimer = alerts.timer.now;
  let fake = 0;
  alerts.timer.now = () => { fake += 15000; return fake; }; // each look at the clock is fifteen seconds on
  const realPasses = plan.passesFor;
  plan.passesFor = async (p) => { seen.push(p.lat); return []; };
  try {
    assert.strictEqual(alerts.BUDGET_MS, 40000);
    assert.deepStrictEqual(await alerts.tick(), { ok: true, phones: 5, checked: 2, sent: 0, gone: 0 });
    nowMs += MIN; assert.deepStrictEqual(await alerts.tick(), { ok: true, phones: 5, checked: 2, sent: 0, gone: 0 });
    nowMs += MIN; assert.deepStrictEqual(await alerts.tick(), { ok: true, phones: 5, checked: 2, sent: 0, gone: 0 });
    assert.deepStrictEqual(seen, [order[0], order[1], order[2], order[3], order[4], order[0]]);
    alerts.timer.now = realTimer;
    nowMs += MIN; assert.deepStrictEqual(await alerts.tick(), { ok: true, phones: 5, checked: 5, sent: 0, gone: 0 });
  } finally { alerts.timer.now = realTimer; plan.passesFor = realPasses; }
  for (const d of await store.list('subs', { limit: 500 })) await store.remove('subs', d.id);
  alerts._reset(); plan._reset();
  nowMs = T0;
});

/* ================================================================== *
 * The look, the page's promises and the copy
 * ================================================================== */

test('every text colour holds 4.5:1 on its surface in both themes, and on the night-sky panels; the lab card’s two colours hold white text, stand 20+ in CIE Lab from the cards that demand it and are the farthest left from every other card (12.7+), and its emoji is on no other card; 44px targets; motion only when asked for; no gradients', () => {
  const css = read('public/app.css');
  const tokens = (block) => Object.fromEntries([...block.matchAll(/--([a-z0-9-]+):\s*(#[0-9a-f]{6})/gi)].map((m) => [m[1], m[2].toLowerCase()]));
  const light = tokens(css.slice(css.indexOf(':root {'), css.indexOf('@media (prefers-color-scheme: dark)')));
  const darkBlock = css.slice(css.indexOf(':root[data-theme="dark"]'));
  const darkOnly = tokens(darkBlock.slice(0, darkBlock.indexOf('}')));
  assert.deepStrictEqual(tokens(css.slice(css.indexOf('@media (prefers-color-scheme: dark)'), css.indexOf(':root[data-theme="dark"]'))), darkOnly, 'both dark blocks agree');
  const dark = { ...light, ...darkOnly };
  assert.deepStrictEqual([light.bg, dark.bg, light.accent, dark.accent], ['#ffffff', '#000000', '#9747ff', '#c9a6ff']);
  for (const [name, t] of [['light', light], ['dark', dark]]) {
    const ok = (fg, bg, min) => assert.ok(ratio(t[fg], t[bg]) >= (min || 4.5), `${name} ${fg} on ${bg}: ${ratio(t[fg], t[bg]).toFixed(2)}`);
    for (const fg of ['text', 'muted', 'link']) for (const bg of ['bg', 'card2', 'sheet']) ok(fg, bg);
    ok('accent-ink', 'accent'); ok('link', 'accent-bg'); ok('text', 'accent-bg'); ok('bg', 'text');
    for (const k of ['good', 'warn', 'bad']) { ok(k, `${k}-bg`); ok(k, 'bg'); ok(k, 'sheet'); }
    ok('brand', 'bg', 3); ok('line2', 'bg', 1.3);
    // The sky panels are the same night in both themes.
    for (const fg of ['sky-text', 'sky-dim', 'sky-sat', 'sky-planet', 'sky-moon', 'sky-star']) ok(fg, 'sky');
    assert.strictEqual(t.sky, '#0b1020');
  }
  // White on the accent is a button's label: 4.5:1, with nothing to spare - so it is pinned.
  assert.strictEqual(ratio('#ffffff', light.accent).toFixed(2), '4.51');
  const LAB = require('../../../lab');
  const lab = LAB.get('overhead');
  assert.ok(lab, 'Overhead is in lab.js');
  // Built on Erik's ask, outside the daily alternation, so it never counts as its date's daily drop.
  assert.deepStrictEqual([lab.dropped, lab.status, lab.onAsk], ['2026-12-23', 'testing', true]);
  assert.ok(LAB.APPS.indexOf(lab) + 1 >= 100);
  assert.deepStrictEqual([lab.color, lab.color2, light.brand, light.accent], ['#9747ff', '#2c0023', '#9747ff', '#9747ff']);
  assert.ok(ratio('#ffffff', lab.color) >= 4.5 && ratio('#ffffff', lab.color2) >= 4.5, 'the lab card colours hold white text');
  // 20+ from each card whose own test demands 20 of every other card, and
  // 12.7+ from every other card that existed when Overhead was built: these
  // are the farthest there were. A later card answers for its own distance.
  const STRICT = ['snug', 'ladle', 'spotted', 'reset', 'trek', 'stars', 'punch', 'arrivals', 'baste', 'doorbuster'];
  const mineAt = LAB.APPS.indexOf(lab);
  const VS = String.fromCharCode(0xFE0F);
  LAB.APPS.forEach((a, i) => {
    if (a.slug === 'overhead') return;
    assert.notStrictEqual(a.emoji.split(VS).join(''), lab.emoji.split(VS).join(''), `${a.slug} has the same emoji`);
    if (i > mineAt) return;
    const min = STRICT.includes(a.slug) ? 20 : 12.7;
    for (const c of [a.color, a.color2]) for (const mine of [lab.color, lab.color2]) assert.ok(labDist(mine, c) >= min, `${mine} is ${labDist(mine, c).toFixed(1)} from ${a.slug}'s ${c}`);
  });
  // What the comment in lab.js says was measured.
  assert.ok([LAB.get('settle').color, LAB.get('settle').color2].some((c) => labDist(lab.color, c).toFixed(2) === '12.76'));
  assert.ok([LAB.get('champ').color, LAB.get('champ').color2].some((c) => labDist(lab.color2, c).toFixed(2) === '12.80'));
  assert.deepStrictEqual([ratio('#ffffff', lab.color).toFixed(2), ratio('#ffffff', lab.color2).toFixed(2)], ['4.51', '18.56']);
  assert.strictEqual(lab.features.length, 4);
  assert.ok(read('public/icon.svg').includes(lab.color));
  // Targets.
  assert.match(css, /\.btn \{[^}]*min-height: 48px/); assert.match(css, /\.btn\.small \{[^}]*min-height: 44px/);
  assert.match(css, /\.tabbar button \{[^}]*min-height: 48px/); assert.match(css, /\.input \{[^}]*min-height: 48px/);
  assert.match(css, /\.link-btn \{[^}]*min-height: 44px/); assert.match(css, /\.gbtn \{[^}]*min-height: 44px/);
  assert.match(css, /\.placebtn \{[^}]*min-height: 44px/); assert.match(css, /\.seg button \{[^}]*min-height: 44px/);
  assert.match(css, /\.ibtn \{[^}]*(min-height|height): 44px/); assert.match(css, /\.item \{[^}]*min-height: 60px/);
  assert.match(css, /\.switch-row label \{[^}]*min-height: 44px/);
  assert.match(css, /body \{[^}]*overflow-x: hidden/);
  // Motion: every animation and transition sits inside the no-preference block.
  const start = css.indexOf('@media (prefers-reduced-motion: no-preference)');
  const end = css.indexOf('@media print');
  assert.ok(start > 0 && end > start);
  const outside = css.slice(0, start) + css.slice(end);
  assert.ok(!/\b(animation|transition)\s*:/.test(outside) && !/@keyframes/.test(outside), 'motion outside the no-preference block');
  assert.ok(!/gradient\(/.test(css) && !/@import|url\(/.test(css), 'no gradients, nothing fetched');
  assert.ok(!/font-family:/.test(css), 'system fonts only');
  // The sky chart keeps turning only when motion is welcome; otherwise it is redrawn once a second.
  const js = read('public/app.js');
  assert.ok(js.includes("const stillPlease = () => media('(prefers-reduced-motion: reduce)');") && js.includes('if (stillPlease()) {\n      drawSky();\n      sky.timer = setInterval(drawSky, 1000);'));
});

test('the page’s promises: no inline script, handler or style attribute anywhere; every script and style is this app’s own and relative; the verify banner is wired; a position is rounded before it is kept or sent and only asked for on a tap; notifications are only asked for on a tap; every button the page draws has a handler; everything from a feed is escaped', () => {
  const html = read('public/index.html');
  assert.ok(!/<script(?![^>]*\bsrc=)/i.test(html), 'an inline script');
  assert.ok(!/\son[a-z]+\s*=/i.test(html) && !/\sstyle\s*=/i.test(html) && !/<style/i.test(html));
  const srcs = [...html.matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]);
  assert.deepStrictEqual(srcs, ['overhead-core.js', 'land.js', 'verify-banner.js', 'app.js']);
  assert.ok(html.includes('<script src="verify-banner.js" data-mount="api/auth" defer></script>'));
  for (const m of html.replace(/<!-- lab:og[\s\S]*?\/lab:og -->/, '').matchAll(/(?:href|src)="([^"]+)"/g)) assert.ok(!/^(https?:)?\/\//.test(m[1]) && !m[1].startsWith('/'), `${m[1]} is not relative`);
  for (const f of [...srcs, 'app.css', 'icon.svg', 'icon-180.png', 'manifest.webmanifest', 'stars.js', 'cities.js', 'sw.js']) assert.ok(fs.existsSync(path.join(ROOT, 'public', f)), `${f} does not exist`);
  assert.ok(html.includes('<title>Overhead - the sky over you, live</title>'));
  assert.ok(html.includes('<link rel="apple-touch-icon" href="icon-180.png">') && html.includes('<link rel="manifest" href="manifest.webmanifest">') && html.includes('<meta name="apple-mobile-web-app-capable" content="yes">'));
  assert.ok(html.includes('viewport-fit=cover') && !/user-scalable\s*=\s*no|maximum-scale/.test(html), 'pinch to zoom is left alone');
  const js = read('public/app.js');
  assert.ok(!/\bstyle\s*=|\.style\b|setAttribute\('style|\son[a-z]+=|<script|insertAdjacentHTML|document\.write|cssText/.test(js), 'the page writes a style or a handler');
  assert.ok(!/getUserMedia|navigator\.contacts|eval\(|new Function|MediaRecorder|document\.cookie|sendBeacon|XMLHttpRequest|WebSocket/.test(js));
  assert.ok(js.includes("const BASE = location.pathname.replace(/[^/]*$/, '');") && js.includes('fetch(BASE + url') && js.includes('s.src = BASE + name;'));
  assert.ok(!/fetch\(['"`]\//.test(js) && (js.match(/fetch\(/g) || []).length === 1, 'one door to the server, relative to BASE');
  assert.ok(!/https?:\/\//.test(js.replace(/\^https:\\\/\\\//g, '')), 'the page names no other site to fetch from');
  // Where you are: asked for once, inside the tap's own handler, and rounded before anything else touches it.
  assert.strictEqual((js.match(/navigator\.geolocation\.getCurrentPosition/g) || []).length, 1);
  assert.ok(!/watchPosition/.test(js));
  const locate = js.slice(js.indexOf('  function locate() {'), js.indexOf('   * Alerts\n'));
  assert.ok(locate.includes('navigator.geolocation.getCurrentPosition(async (pos) => {\n      // Rounded here, before it is kept or sent anywhere.\n      const at = C.roundPlace(pos.coords.latitude, pos.coords.longitude);'));
  assert.strictEqual((js.match(/pos\.coords/g) || []).length, 2, 'the exact position is read once and nowhere else');
  assert.ok(locate.includes('enableHighAccuracy: false'));
  assert.ok(js.includes('locate() { locate(); },') && (js.match(/[^.\w]locate\(\);/g) || []).length === 1, 'only the tap asks');
  // Everything sent to the server about a place goes through the rounded copy.
  assert.ok(js.includes('const placeQuery = () => `lat=${state.place.lat}&lon=${state.place.lon}&tz=${encodeURIComponent(TZ)}`;'));
  assert.ok(js.includes("const at = C.roundPlace(lat, lon);\n    if (!at) return false;\n    state.place = { lat: at.lat, lon: at.lon,") && js.includes('const at = p && C.roundPlace(p.lat, p.lon);'));
  // Notifications: asked for once, as the first thing the tap does.
  assert.strictEqual((js.match(/Notification\.requestPermission/g) || []).length, 1);
  const turnOn = js.slice(js.indexOf('  function turnOn() {'), js.indexOf('  async function turnOff() {'));
  assert.ok(turnOn.indexOf('Notification.requestPermission()') > 0 && turnOn.indexOf('Notification.requestPermission()') < turnOn.indexOf('await '), 'asked before anything is waited for');
  assert.ok(js.includes("'alerts-on'() { turnOn(); },") && (js.match(/[^.\w]turnOn\(\);/g) || []).length === 1);
  assert.ok(turnOn.includes('userVisibleOnly: true'));
  // The compass: asked for on its own tap, where a phone wants asking.
  assert.ok((js.match(/DOE\.requestPermission\(\)/g) || []).length === 1 && js.includes('compass() { if (state.compass.on) compassOff(); else compassOn(); },') && (js.match(/[^.\w]compassOn\(\);/g) || []).length === 1);
  // Every data-act the page writes has a handler, and every handler is used.
  const acts = new Set([...(html + js).matchAll(/data-act="([a-z-]+)"/g)].map((m) => m[1]));
  const block = js.slice(js.indexOf('const acts = {'), js.indexOf("document.addEventListener('click'"));
  const handled = new Set([...block.matchAll(/^ {4}(?:async )?'?([a-z-]+)'?\(/gm)].map((m) => m[1]));
  assert.ok(acts.size >= 22, String(acts.size));
  for (const a of acts) assert.ok(handled.has(a), `nothing handles data-act="${a}"`);
  for (const a of handled) assert.ok(acts.has(a), `a handler nothing calls: ${a}`);
  const tabs = [...html.matchAll(/data-act="tab" data-tab="([a-z]+)"/g)].map((m) => m[1]);
  assert.deepStrictEqual(tabs, ['tonight', 'sky', 'passes', 'launches', 'tonight', 'sky', 'passes', 'launches']);
  assert.ok(js.includes("const TABS = ['tonight', 'sky', 'passes', 'launches'];"));
  // What comes from a feed or from storage is escaped where it is drawn.
  for (const raw of ['${l.name}<', '>${l.name}', '${l.mission}', '${l.rocket}', '${l.place}', '${l.pad}', '${l.provider}', '${l.missionText}', '${l.orbit}', '${l.statusName}', '${st.label}<', '${p.short}<', '>${p.short}', '${p.full}', '${sh.name}<', '>${sh.name}', '${sh.radiant}', '${state.place.name}<', '>${state.place.name}', '${c.name}<', '${b.name}<', '${s.name}<', '${e.message}', '${a.err}<', '${state.skyErr}<', '${state.liveErr}<', '${w.text}<', '${v.text}<', '${l.id}"', '${l.watch}"']) assert.ok(!js.includes(raw), `${raw} is drawn unescaped`);
  // A "watch" link is only ever an https address, opened without handing the page over.
  assert.ok(js.includes("const watch = typeof l.watch === 'string' && /^https:\\/\\//.test(l.watch) ? l.watch : '';"));
  for (const m of js.matchAll(/<a [^>]*target="_blank"[^>]*>/g)) assert.ok(/rel="noopener noreferrer"/.test(m[0]), m[0]);
  // Every class the page writes exists in the stylesheet.
  const css = read('public/app.css');
  const classes = new Set([...js.matchAll(/class="([a-z0-9 -]+)"/g)].flatMap((m) => m[1].split(' ')).filter(Boolean));
  assert.ok(classes.size >= 60, String(classes.size));
  for (const c of [...classes, 'sheet', 'toast', 'tabbar', 'topnav', 'vh', 'skip', 'mark']) assert.ok(new RegExp(`\\.${c}[ .{:,\\[>+)]`).test(css), `.${c} has no style`);
});

test('the Home Screen: a manifest that opens the app on its own, PNG icons at the sizes a phone asks for; the service worker shows every push, opens only this app’s own tabs, and never answers the sky from a copy', () => {
  const man = JSON.parse(read('public/manifest.webmanifest'));
  assert.deepStrictEqual([man.name, man.short_name, man.id, man.start_url, man.scope, man.display, man.background_color], ['Overhead', 'Overhead', './', './', './', 'standalone', '#ffffff']);
  const png = (f) => { const b = fs.readFileSync(path.join(ROOT, 'public', f)); assert.strictEqual(b.subarray(0, 8).toString('hex'), '89504e470d0a1a0a', `${f} is a PNG`); return { w: b.readUInt32BE(16), h: b.readUInt32BE(20), alpha: b[25] === 6 || b[25] === 4, bytes: b.length }; };
  for (const ic of man.icons) {
    assert.ok(!/^(https?:)?\/\//.test(ic.src) && !ic.src.startsWith('/'));
    if (ic.type !== 'image/png') continue;
    const p = png(ic.src);
    assert.strictEqual(`${p.w}x${p.h}`, ic.sizes, ic.src);
    assert.ok(p.bytes < 60000, `${ic.src} is ${p.bytes} bytes`);
  }
  assert.deepStrictEqual(man.icons.map((i) => `${i.sizes} ${i.purpose}`), ['192x192 any', '512x512 any', '512x512 maskable', 'any any']);
  assert.deepStrictEqual([png('icon-180.png').w, png('icon-180.png').h, png('badge-96.png').w], [180, 180, 96]);
  const sw = read('public/sw.js');
  assert.ok(!/importScripts|https?:\/\//.test(sw), 'the worker loads and names nothing from elsewhere');
  const files = JSON.parse(sw.match(/const FILES = (\[[^\]]+\]);/)[1].replace(/'/g, '"'));
  for (const f of files) assert.ok(f === './' || fs.existsSync(path.join(ROOT, 'public', f)), `${f} is in the offline copy but not in the app`);
  for (const need of ['./', 'app.js', 'app.css', 'overhead-core.js', 'land.js', 'stars.js', 'cities.js']) assert.ok(files.includes(need), need);
  // Every push shows a notification (an iPhone withdraws permission from one that does not).
  const pushPart = sw.slice(sw.indexOf("self.addEventListener('push'"), sw.indexOf("self.addEventListener('notificationclick'"));
  assert.ok(pushPart.includes("e.waitUntil(self.registration.showNotification(text(d.title, 120) || 'Overhead', {") && !/\breturn;/.test(pushPart));
  // Where a tap goes: one of the app's own four tabs, taken from the message as a name and never as an address.
  assert.ok(sw.includes("const m = /^\\.\\/#([a-z]+)$/.exec(text(d.url, 40));") && sw.includes("const tab = m && TABS.includes(m[1]) ? m[1] : '';") && sw.includes('data: { tab },'));
  assert.ok(sw.includes("await self.clients.openWindow(new URL(tab ? `./#${tab}` : './', scope).href);") && (sw.match(/openWindow/g) || []).length === 1);
  assert.ok(sw.includes("const TABS = ['tonight', 'sky', 'passes', 'launches'];"));
  // Only this app's own GETs are touched, and the sky is never served from a copy.
  assert.ok(sw.includes("if (req.method !== 'GET') return;") && sw.includes('if (url.origin !== scope.origin || !url.pathname.startsWith(scope.pathname)) return;') && sw.includes("if (rel.startsWith('api/')) return;"));
  assert.ok(sw.indexOf('const res = await fetch(req);') < sw.indexOf('.match(key)'), 'network first');
  // The alerts the server sends only ever name those tabs.
  for (const m of read('lib/alerts.js').matchAll(/url: '([^']+)'/g)) assert.ok(['./', './#passes', './#launches'].includes(m[1]), m[1]);
  const js = read('public/app.js');
  assert.ok(js.includes('navigator.serviceWorker.register(`${BASE}sw.js`)') && js.includes("e.data.type === 'overhead-open'"));
  const server = read('server.js');
  assert.ok(server.includes("app.get('/sw.js'") && server.includes("res.set('Cache-Control', 'no-cache');"));
});

test('the copy and the switches: no model is called and none is claimed; the page says what it reads, what is kept and that an alert can come early or late; nothing is promised that is not built; the notes carry no address or session link', () => {
  const pkg = JSON.parse(read('package.json'));
  assert.deepStrictEqual(Object.keys(pkg.dependencies).sort(), ['@google-cloud/firestore', '@simplewebauthn/server', 'astronomy-engine', 'express', 'satellite.js', 'web-push']);
  for (const dep of ['astronomy-engine', 'satellite.js', 'web-push']) assert.ok(/^\d+\.\d+\.\d+$/.test(pkg.dependencies[dep]), `${dep} is pinned to one version`);
  assert.ok(pkg.scripts.test.includes('REQUIRE_VERIFIED_FOR_FREE_AI=0') && pkg.scripts.test.includes('OVERHEAD_MEMORY=1') && pkg.scripts.test.includes('OVERHEAD_SAMPLE_FEEDS=1'));
  const strip = (s) => s.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
  for (const f of ['server.js', 'lib/alerts.js', 'lib/feeds.js', 'lib/plan.js', 'lib/push.js', 'lib/sky.js']) {
    assert.ok(!/anthropic|claude|openai|messages\.create|FAKE_AI|requireBudget|recordUsage/i.test(strip(read(f))), `${f} has no model client and spends nothing`);
  }
  const page = read('public/app.js') + read('public/index.html');
  assert.ok(page.includes('Nothing here is guessed, and no AI is involved.') && page.includes('Free, no sign-in, no AI.') && page.includes('No account, no email.'));
  assert.ok(!/\bAI-powered|we use AI|powered by AI|guaranteed|never miss|real-time tracking|exact(ly)? where/i.test(page));
  // What it reads, by name, with the licences that ask to be named.
  for (const need of ['CelesTrak (celestrak.org)', 'Launch Library 2 (thespacedevs.com)', 'Open-Meteo (open-meteo.com), CC BY 4.0', 'astronomy-engine', 'd3-celestial (Olaf Frohn, BSD-3-Clause)', 'Natural Earth', 'GeoNames (geonames.org), CC BY 4.0']) assert.ok(page.includes(need), need);
  // What is kept, and what is not.
  assert.ok(page.includes('Your place, your choices and the last sky this phone saw stay on this phone.'));
  assert.ok(page.includes('it sends your place rounded to about a kilometre; the server works the sky out and does not store the place.'));
  assert.ok(page.includes('For the cloud forecast the server asks Open-Meteo about an area roughly 10 km across, not your spot.'));
  assert.ok(page.includes('the server keeps this phone’s push address, that rounded place, your time zone and your alert choices until you turn them off.'));
  assert.ok(page.includes('turning alerts off deletes them.'));
  // An alert's timing is said as it is: a check every ten minutes.
  assert.ok(page.includes('I’ll send a notification about ${a.prefs.lead} minutes before'));
  assert.ok(page.includes('Alerts are sent by a check that runs every ten minutes, so one can come up to ten minutes sooner than you asked - or later, if a check runs late. Each one says the clock time.'));
  assert.ok(page.includes('Sample data.') && page.includes('nothing here is a real forecast'));
  assert.ok(page.includes('An iPhone only allows alerts from there.'));
  // A brightness is an estimate and a cloud forecast is a forecast, and the page says so.
  assert.ok(/estimate/i.test(page) && /forecast/i.test(page));
  const st = read('lib/store.js');
  assert.ok(st.includes('if (MEMORY && process.env.K_SERVICE)') && st.includes('process.env.OVERHEAD_COLLECTION_PREFIX'));
  const md = read('CLAUDE.md');
  for (const need of ['No model', 'onAsk', 'CelesTrak', 'Launch Library 2', 'Open-Meteo', 'east on the right', 'ten minutes', '100 phones', 'Not built, on purpose', 'For Erik', 'not been tried on a real phone', 'OVERHEAD_SAMPLE_FEEDS', 'overhead-tick.yml']) assert.ok(md.includes(need), `CLAUDE.md does not mention ${need}`);
  for (const f of ['CLAUDE.md', 'server.js', 'public/app.js', 'public/overhead-core.js', 'public/sw.js', 'lib/push.js', 'lib/feeds.js', 'lib/alerts.js', 'test/run.js', 'tools/build-data.js', 'tools/build-icons.js']) {
    const text = read(f);
    assert.ok(!/claude\.ai\/code\/session|Claude-Session/.test(f === 'test/run.js' ? text.replace(/assert\.ok\(!\/claude.*$/m, '') : text), `${f} carries a session link`);
    assert.ok(!new RegExp(`[A-Za-z0-9._%+-]+${AT}[A-Za-z0-9.-]+\\.[a-z]{2,}`).test(text.replace(new RegExp(`noreply${AT}anthropic\\.com`, 'g'), '')), `${f} carries an address`);
  }
  assert.ok(!fs.existsSync(path.join(ROOT, 'WIP.md')), 'the handover note is gone');
});

/* ================================================================== *
 * Over HTTP
 * ================================================================== */

let base;
let ip6 = 1;
function client(addr) {
  const ip = addr || `2001:db8:${(ip6++).toString(16)}::1`;
  const call = async function (method, p, body, headers = {}) {
    const res = await fetch(base + p, {
      method,
      headers: { ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), 'X-Forwarded-For': ip, ...headers },
      body: body === undefined ? undefined : (typeof body === 'string' ? body : JSON.stringify(body)),
    });
    const buf = Buffer.from(await res.arrayBuffer());
    const t = buf.toString('utf8');
    let data = {}; try { data = JSON.parse(t); } catch (e) { data = { text: t }; }
    return { status: res.status, data, text: t, buf, headers: res.headers };
  };
  call.ip = ip;
  return call;
}
const Q = 'lat=33.95&lon=-84.55&tz=America%2FNew_York';
const SUBSCRIBE = (p, over) => ({ subscription: p, lat: 33.952602, lon: -84.549933, tz: TZ, prefs: { lead: 10, early: true }, ...(over || {}) });

test('signed out: the page, its headers, its files and the health check answer; the service worker is never served stale; nothing needs an account; an unknown API path is a JSON 404', async () => {
  const c = client();
  const page = await c('GET', '/');
  assert.strictEqual(page.status, 200);
  assert.ok(page.text.includes('<title>Overhead - the sky over you, live</title>'));
  assert.strictEqual(page.headers.get('content-security-policy'), "script-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'self' https://strongtechnicalconsulting.com https://www.strongtechnicalconsulting.com");
  assert.strictEqual(page.headers.get('x-content-type-options'), 'nosniff');
  assert.strictEqual(page.headers.get('referrer-policy'), 'no-referrer');
  assert.strictEqual(page.headers.get('permissions-policy'), 'accelerometer=(self), gyroscope=(self), magnetometer=(self), geolocation=(self), camera=(), microphone=()');
  assert.strictEqual(page.headers.get('x-powered-by'), null);
  for (const f of ['app.js', 'app.css', 'overhead-core.js', 'land.js', 'stars.js', 'cities.js', 'verify-banner.js', 'icon.svg', 'icon-180.png', 'icon-192.png', 'icon-512.png', 'icon-maskable-512.png', 'badge-96.png', 'manifest.webmanifest', 'sw.js']) assert.strictEqual((await c('GET', `/${f}`)).status, 200, f);
  const sw = await c('GET', '/sw.js');
  assert.deepStrictEqual([sw.headers.get('cache-control'), sw.headers.get('content-type')], ['no-cache', 'text/javascript; charset=utf-8']);
  assert.ok((await c('GET', '/manifest.webmanifest')).headers.get('content-type').startsWith('application/manifest+json'));
  const icon = await c('GET', '/icon-192.png');
  assert.ok(icon.headers.get('content-type') === 'image/png' && icon.buf.subarray(1, 4).toString() === 'PNG');
  assert.deepStrictEqual((await c('GET', '/api/health')).data, { ok: true, store: 'memory' });
  assert.strictEqual((await c('GET', '/api/auth/me')).data.signedIn, false);
  const nf = await c('GET', '/api/nope');
  assert.deepStrictEqual([nf.status, nf.data.error], [404, 'Not found.']);
  assert.strictEqual((await c('GET', '/anything')).status, 200);
});

test('GET api/tonight: the next ten days of passes with the cloud forecast for each, the station right now, the night, the Moon, the planets, launches with whether they could be seen from here and the next showers - for a place rounded on the way in, and nothing else', async () => {
  const c = client();
  const r = await c('GET', '/api/tonight?lat=33.952602&lon=-84.549933&tz=America%2FNew_York');
  assert.strictEqual(r.status, 200, r.text);
  assert.strictEqual(r.headers.get('cache-control'), 'private, max-age=60');
  const d = r.data;
  assert.deepStrictEqual(Object.keys(d).sort(), ['clouds', 'feeds', 'iss', 'launches', 'moon', 'night', 'now', 'passes', 'place', 'planets', 'sample', 'showers', 'tz']);
  assert.deepStrictEqual([d.sample, d.place, d.tz, d.now], [true, HOME, TZ, new Date(T0).toISOString()]);
  assert.ok(d.passes.length >= 10 && d.passes.every((p, i) => i === 0 || p.start >= d.passes[i - 1].start));
  for (const p of d.passes) assert.deepStrictEqual(Object.keys(p).sort(), ['cloud', 'durationS', 'end', 'endAz', 'endDir', 'endEl', 'fades', 'full', 'mag', 'maxEl', 'name', 'path', 'peak', 'peakAz', 'peakDir', 'quality', 'rangeKm', 'sat', 'short', 'start', 'startAz', 'startDir', 'startEl']);
  const next = C.nextUp(d.passes, d.now);
  assert.deepStrictEqual([next.best, next.pass.short, next.pass.cloud, C.whenText(next.pass.start, TZ, d.now), C.countdown(at(next.pass.start) - T0)], [true, 'ISS', 20, 'Tonight 6:23 PM', 'in 13 min']);
  // The forecast reaches three days; a pass past it has none, and says so with a null.
  assert.ok(d.passes.some((p) => p.cloud === null) && d.passes.filter((p) => p.cloud !== null).every((p) => p.cloud >= 0 && p.cloud <= 100 && at(p.start) < T0 + 3 * DAY));
  assert.deepStrictEqual(Object.keys(d.iss).sort(), ['altKm', 'az', 'distanceKm', 'el', 'ground', 'lat', 'lon', 'speedKmh', 't0']);
  assert.ok(d.iss.altKm > 380 && d.iss.altKm < 440 && d.iss.speedKmh > 27000 && d.iss.speedKmh < 28000 && d.iss.ground.length === 61 && d.iss.t0 === d.now);
  near(C.groundAt(d.iss.ground, d.iss.t0, 10, T0).lat, d.iss.lat, 0.02);
  assert.ok(d.night.isDark && d.moon.phase === 'Full Moon' && d.planets.length === 5 && d.showers.length === 3 && d.showers[0].id === 'quadrantids');
  assert.ok(d.clouds.length >= 36 && d.clouds.length <= 38 && d.clouds.every((h) => h.length === 2));
  assert.strictEqual(C.cloudSummary(C.cloudHours(d.clouds, d.night.dark, d.night.dawn)), 'Mostly clear.');
  assert.strictEqual(d.launches.length, 5);
  const seen = d.launches.map((l) => C.launchViewText(l, C.launchWhen(l, TZ, d.now)).see);
  assert.deepStrictEqual(seen, [true, false, false, false, false]); // the night launch from the Cape; New Zealand, California, a daytime one and one with no time
  assert.deepStrictEqual([d.launches[0].view.dir, C.launchWhen(d.launches[0], TZ, d.now).text, C.launchWhen(d.launches[4], TZ, d.now).level], ['SSE', 'Tomorrow 8:12 PM', 'day']);
  assert.ok(d.feeds.elementsAt && d.feeds.launchesAt && d.feeds.cloudsAt);
  // The same answer for anywhere within the same rounded place.
  assert.deepStrictEqual((await c('GET', '/api/tonight?lat=33.9549&lon=-84.5451&tz=America%2FNew_York')).data.passes, d.passes);
  // No zone given: Georgia's, since that is where it was built for; times are the phone's to word either way.
  assert.strictEqual((await c('GET', '/api/tonight?lat=33.95&lon=-84.55')).data.tz, 'America/New_York');
  for (const bad of ['', 'lat=abc&lon=1', 'lat=91&lon=0', 'lat=10', 'lat=10&lon=181', 'lat=1&lon=2&tz=Mars%2FPhobos', `lat=1&lon=2&tz=${'x'.repeat(70)}`, 'lat=1&lon=2&tz=..%2F..%2Fetc', 'lat[]=1&lon=2', 'lat=1&lon=2&tz[]=UTC']) {
    const e = await c('GET', `/api/tonight?${bad}`);
    assert.strictEqual(e.status, 400, bad);
    assert.ok(['That place could not be read. Pick it again.', 'That time zone could not be read.'].includes(e.data.error), e.text);
  }
  // Somewhere else entirely works too: the far north in midwinter, the far south in midsummer, the date line.
  for (const q of ['lat=69.65&lon=18.96&tz=Europe%2FOslo', 'lat=-54.8&lon=-68.3&tz=America%2FArgentina%2FUshuaia', 'lat=-17.7&lon=179.99&tz=Pacific%2FFiji', 'lat=0&lon=0&tz=UTC']) {
    const e = await c('GET', `/api/tonight?${q}`);
    assert.strictEqual(e.status, 200, `${q}: ${e.text.slice(0, 200)}`);
    assert.ok(Array.isArray(e.data.passes) && e.data.planets.length === 5);
  }
});

test('GET api/live: every satellite that is up or about to be, as ten minutes of points the page moves a dot along - named only if it is one Overhead follows - and the Sun, Moon and planets', async () => {
  const c = client();
  const r = await c('GET', `/api/live?${Q}`);
  assert.strictEqual(r.status, 200, r.text);
  assert.strictEqual(r.headers.get('cache-control'), 'private, max-age=30');
  assert.deepStrictEqual(Object.keys(r.data).sort(), ['bodies', 'sample', 'sats', 'step', 't0']);
  assert.deepStrictEqual([r.data.sample, r.data.t0, r.data.step], [true, new Date(T0).toISOString(), 5]);
  assert.ok(r.data.sats.length >= 1);
  for (const s of r.data.sats) {
    assert.deepStrictEqual(Object.keys(s).sort(), ['followed', 'id', 'name', 'track']);
    assert.strictEqual(s.track.length, 121);
    assert.ok(s.track.some((p) => p[1] > -2) && s.track.every((p) => p.length === 2 && p[0] >= 0 && p[0] <= 360 && p[1] >= -90 && p[1] <= 90));
    assert.strictEqual(s.name, s.followed ? { 25544: 'ISS', 48274: 'Tiangong', 20580: 'Hubble' }[s.id] : null);
  }
  assert.deepStrictEqual(r.data.bodies.map((b) => b.kind), ['sun', 'moon', 'planet', 'planet', 'planet', 'planet', 'planet']);
  assert.strictEqual((await c('GET', '/api/live?lat=x&lon=y')).status, 400);
  // Two minutes before the pass the station is in the list and climbing: under 10 degrees now, well up five minutes on.
  nowMs = at(PASS.start) - 2 * MIN;
  const soon = (await c('GET', `/api/live?${Q}`)).data;
  nowMs = T0;
  const iss = soon.sats.find((s) => s.id === 25544);
  assert.ok(iss && iss.followed && iss.name === 'ISS');
  const [e0, e5] = [C.trackAt(iss.track, soon.t0, 5, at(soon.t0)), C.trackAt(iss.track, soon.t0, 5, at(soon.t0) + 5 * MIN)];
  assert.ok(e0.el > 0 && e0.el < 10 && e5.el > 30 && C.compass(e0.az) === 'NW', JSON.stringify([e0, e5]));
  assert.strictEqual(C.trackAt(iss.track, soon.t0, 5, at(soon.t0) + 10 * MIN + 1), null, 'the track runs ten minutes and no further');
});

test('GET api/pass.ics: one pass as a calendar file - found again on the server by satellite and start time, so the numbers in it are the server’s and never the caller’s', async () => {
  const c = client();
  const d = (await c('GET', `/api/tonight?${Q}`)).data;
  const p = d.passes.find((x) => x.sat === 25544);
  const r = await c('GET', `/api/pass.ics?${Q}&sat=25544&start=${encodeURIComponent(p.start)}`);
  assert.strictEqual(r.status, 200, r.text);
  assert.deepStrictEqual([r.headers.get('content-type'), r.headers.get('content-disposition'), r.headers.get('cache-control')], ['text/calendar; charset=utf-8', 'inline; filename="iss-pass.ics"', 'private, max-age=300']);
  const { cloud, ...bare } = p;
  assert.strictEqual(r.text, C.passIcs(bare, TZ, T0));
  assert.ok(r.text.includes(`DTSTART:${C.icsStamp(p.start)}\r\n`) && r.text.includes('SUMMARY:ISS flies over\r\n'));
  // New orbits move a start by a second or two: the nearest pass within 90 seconds is the one meant.
  const shifted = (ms) => encodeURIComponent(new Date(at(p.start) + ms).toISOString());
  assert.strictEqual((await c('GET', `/api/pass.ics?${Q}&sat=25544&start=${shifted(80000)}`)).text, r.text);
  assert.strictEqual((await c('GET', `/api/pass.ics?${Q}&sat=25544&start=${shifted(-80000)}`)).text, r.text);
  for (const q of [`sat=25544&start=${shifted(95000)}`, `sat=48274&start=${encodeURIComponent(p.start)}`, `sat=99999&start=${encodeURIComponent(p.start)}`, 'sat=25544&start=2020-01-01T00:00:00Z']) {
    const e = await c('GET', `/api/pass.ics?${Q}&${q}`);
    assert.deepStrictEqual([e.status, e.data.error], [404, 'That pass has gone by, or its time has moved. Open Overhead for the latest.'], q);
  }
  for (const q of ['sat=25544', 'sat=x&start=2026-12-23T23:23:18Z', 'sat=25544&start=tomorrow', 'sat=25544&start=2026-12-23', 'sat=25544.5&start=2026-12-23T23:23:18Z', `sat=25544&start=${encodeURIComponent('2026-12-23T23:23:18Z\r\nX-Injected: 1')}`]) {
    const e = await c('GET', `/api/pass.ics?${Q}&${q}`);
    assert.deepStrictEqual([e.status, e.data.error], [400, 'That pass could not be read.'], q);
  }
  assert.strictEqual((await c('GET', `/api/pass.ics?sat=25544&start=${encodeURIComponent(p.start)}`)).status, 400);
  // The page links straight to it, so a phone's own calendar opens it.
  assert.ok(read('public/app.js').includes('const ics = `${BASE}api/pass.ics?${placeQuery()}&sat=${encodeURIComponent(p.sat)}&start=${encodeURIComponent(p.start)}`;'));
});

test('writes come from this page: another site’s request is a 403 and a form post a 415 - before anything is read or stored', async () => {
  const c = client();
  const before = store._dump();
  const body = SUBSCRIBE(phone());
  for (const path0 of ['/api/push/subscribe', '/api/push/unsubscribe', '/api/push/status', '/api/push/test', '/api/tick']) {
    for (const h of [{ 'Sec-Fetch-Site': 'cross-site' }, { 'Sec-Fetch-Site': 'same-site' }, { Origin: 'https://evil.example' }, { Origin: 'https://beacon.strongtechnicalconsulting.com' }, { Origin: 'null' }]) {
      const r = await c('POST', path0, body, h);
      assert.deepStrictEqual([r.status, r.data.error], [403, 'That came from another site.'], `${path0} ${JSON.stringify(h)}`);
    }
    for (const type of ['application/x-www-form-urlencoded', 'text/plain', 'multipart/form-data; boundary=x']) {
      const r = await c('POST', path0, JSON.stringify(body), { 'Content-Type': type });
      assert.deepStrictEqual([r.status, r.data.error], [415, 'Send JSON.'], `${path0} ${type}`);
    }
  }
  assert.strictEqual(store._dump(), before);
  // The page's own request carries its own origin, and a scheduler none at all.
  const host = new URL(base).host;
  assert.strictEqual((await c('POST', '/api/push/status', body, { Origin: `http://${host}`, 'Sec-Fetch-Site': 'same-origin' })).status, 200);
  assert.strictEqual((await c('POST', '/api/push/status', body, { 'Sec-Fetch-Site': 'none' })).status, 200);
});

test('alerts on and off: a phone hands over its push address, a place and its choices; the place is rounded and the choices cleaned on the way in; it can ask whether the server still has it, change its mind, and be forgotten', async () => {
  const c = client();
  const key = await c('GET', '/api/push/key');
  assert.deepStrictEqual([key.status, key.headers.get('cache-control'), key.data.key], [200, 'public, max-age=3600', (await push.keys()).publicKey]);
  assert.deepStrictEqual(Object.keys(key.data), ['key'], 'the private half never leaves');
  const p = phone('web.push.apple.com');
  const id = push.subId(p.endpoint);
  assert.deepStrictEqual((await c('POST', '/api/push/status', { subscription: p })).data, { on: false, prefs: null });
  const on = await c('POST', '/api/push/subscribe', { ...SUBSCRIBE(p), name: 'Erik', email: 'x', userAgent: 'y', sent: { 'pass_x': 1 }, createdAt: '1999', id: 'chosen' });
  assert.deepStrictEqual([on.status, on.data], [200, { ok: true, prefs: { ...push.DEFAULT_PREFS, lead: 10, early: true }, created: true }]);
  const doc = await store.get('subs', id);
  assert.deepStrictEqual(doc, { id, endpoint: p.endpoint, keys: p.keys, lat: 33.95, lon: -84.55, tz: TZ, prefs: { ...push.DEFAULT_PREFS, lead: 10, early: true }, sent: {}, createdAt: new Date(T0).toISOString(), updatedAt: new Date(T0).toISOString() });
  assert.deepStrictEqual((await c('POST', '/api/push/status', { subscription: p })).data, { on: true, prefs: doc.prefs });
  // Changing a choice, or moving: the same record, its sent marks and its first day kept.
  await store.merge('subs', id, { sent: { 'pass_25544_2026-12-23T23_23': T0 } });
  nowMs = T0 + 5 * MIN;
  const again = await c('POST', '/api/push/subscribe', SUBSCRIBE(p, { lat: 40.7128, lon: -74.006, prefs: { passes: false, lead: 99 } }));
  assert.deepStrictEqual(again.data, { ok: true, prefs: { ...push.DEFAULT_PREFS, passes: false }, created: false });
  const moved = await store.get('subs', id);
  assert.deepStrictEqual([moved.lat, moved.lon, moved.createdAt, moved.updatedAt, moved.sent], [40.71, -74.01, new Date(T0).toISOString(), new Date(T0 + 5 * MIN).toISOString(), { 'pass_25544_2026-12-23T23_23': T0 }]);
  nowMs = T0;
  assert.strictEqual((await store.list('subs', { limit: 500 })).length, 1);
  // A test alert goes to that phone and nobody else, three an hour.
  pushed.length = 0;
  const t = await c('POST', '/api/push/test', { subscription: p });
  assert.deepStrictEqual([t.status, t.data], [200, { ok: true }]);
  assert.deepStrictEqual([pushed.length, pushed[0].endpoint, pushed[0].msg, pushed[0].opts.TTL, pushed[0].opts.urgency], [1, p.endpoint, { title: 'Overhead is watching the sky', body: 'Alerts are on. You’ll hear from me before the space station flies over a sky you can see it in.', tag: 'test', url: './' }, 600, 'normal']);
  await c('POST', '/api/push/test', { subscription: p }); await c('POST', '/api/push/test', { subscription: p });
  const fourth = await client()('POST', '/api/push/test', { subscription: p });
  assert.deepStrictEqual([fourth.status, fourth.data.error, pushed.length], [429, 'That’s three test alerts this hour. Try again later.', 3]);
  // Off: the record is deleted, and asking again is harmless.
  assert.deepStrictEqual((await c('POST', '/api/push/unsubscribe', { subscription: p })).data, { ok: true });
  assert.strictEqual(await store.get('subs', id), null);
  assert.deepStrictEqual((await c('POST', '/api/push/status', { subscription: p })).data, { on: false, prefs: null });
  assert.deepStrictEqual((await c('POST', '/api/push/unsubscribe', { subscription: p })).data, { ok: true });
  const off = await c('POST', '/api/push/test', { subscription: p });
  assert.deepStrictEqual([off.status, off.data.error], [404, 'Alerts are off on this phone. Turn them on first.']);
  // A test alert the push service refuses says what to do about it.
  const q = phone();
  await c('POST', '/api/push/subscribe', SUBSCRIBE(q));
  await quiet(async () => {
    pushAnswer = () => 500;
    const failed = await c('POST', '/api/push/test', { subscription: q });
    assert.deepStrictEqual([failed.status, failed.data.error], [502, 'The test alert could not be sent. Try again in a minute.']);
    pushAnswer = () => 410;
    const gone = await c('POST', '/api/push/test', { subscription: q });
    assert.deepStrictEqual([gone.status, gone.data.error], [502, 'This phone’s alert subscription has expired. Turn alerts off and on again.']);
  });
  pushAnswer = () => null;
  assert.strictEqual(await store.get('subs', push.subId(q.endpoint)), null);
});

test('what is refused: a push address that is not a browser’s push service, keys that are not keys, a place or a time zone that cannot be read - each with a plain reason and nothing stored', async () => {
  const c = client();
  const before = (await store.list('subs', { limit: 500 })).length;
  const p = phone();
  const SUB_ERR = 'This browser’s alert subscription could not be read. Turn alerts off and on again.';
  for (const sub of [null, 'x', {}, [], { endpoint: 'https://evil.example/hook', keys: p.keys }, { endpoint: 'http://fcm.googleapis.com/x', keys: p.keys }, { endpoint: 'https://169.254.169.254/x', keys: p.keys }, { endpoint: p.endpoint }, { endpoint: p.endpoint, keys: { p256dh: '<script>', auth: p.keys.auth } }, { endpoint: [p.endpoint], keys: p.keys }, { endpoint: { toString: 'x' }, keys: p.keys }]) {
    for (const path0 of ['/api/push/subscribe', '/api/push/unsubscribe', '/api/push/status', '/api/push/test']) {
      const r = await client()('POST', path0, SUBSCRIBE(sub));
      assert.deepStrictEqual([r.status, r.data.error], [400, SUB_ERR], `${path0} ${JSON.stringify(sub)}`);
    }
  }
  for (const [over, msg] of [[{ lat: 'x' }, 'That place could not be read. Pick it again.'], [{ lat: 91 }, 'That place could not be read. Pick it again.'], [{ lat: null, lon: null }, 'That place could not be read. Pick it again.'], [{ lon: [1] }, 'That place could not be read. Pick it again.'], [{ lat: { $gt: 0 } }, 'That place could not be read. Pick it again.'], [{ tz: 'Mars/Phobos' }, 'That time zone could not be read.'], [{ tz: 5 }, 'That time zone could not be read.'], [{ tz: ['UTC'] }, 'That time zone could not be read.']]) {
    const r = await client()('POST', '/api/push/subscribe', SUBSCRIBE(p, over));
    assert.deepStrictEqual([r.status, r.data.error], [400, msg], JSON.stringify(over));
  }
  assert.strictEqual((await store.list('subs', { limit: 500 })).length, before);
  // Choices that are not choices fall back to the defaults; nothing odd is kept.
  const r = await c('POST', '/api/push/subscribe', `{"subscription":${JSON.stringify(p)},"lat":33.95,"lon":-84.55,"tz":"UTC","prefs":{"__proto__":{"early":true},"constructor":{"x":1},"lead":"<b>","passes":"no","showers":false,"extra":"x"}}`);
  assert.deepStrictEqual([r.status, r.data.prefs], [200, { ...push.DEFAULT_PREFS, showers: false }]);
  assert.deepStrictEqual(Object.keys((await store.get('subs', push.subId(p.endpoint))).prefs).sort(), ['bright', 'clear', 'early', 'launches', 'lead', 'passes', 'showers']);
  assert.strictEqual({}.early, undefined);
  await store.remove('subs', push.subId(p.endpoint));
  // Too much, and not JSON at all.
  const big = await c('POST', '/api/push/subscribe', JSON.stringify({ ...SUBSCRIBE(p), pad: 'x'.repeat(9000) }));
  assert.deepStrictEqual([big.status, big.data.error], [413, 'That is too much to send at once.']);
  const broken = await quiet(async () => {
    const b = await c('POST', '/api/push/subscribe', '{"subscription": <script>alert(1)</script>');
    assert.deepStrictEqual([b.status, b.data.error], [400, 'That request could not be read.']);
    assert.ok(!b.text.includes('script'));
  });
  assert.deepStrictEqual(broken, [], 'a body that would not parse is not logged');
});

test('the limits: a hundred phones in all, ten new phones a day from one address, thirty writes and a hundred and twenty reads in ten minutes - each with words for a person', async () => {
  assert.deepStrictEqual(LIMITS, { readsPerIp: 120, readWindowMs: 600000, writesPerIp: 30, writeWindowMs: 600000, testsPerPhone: 3, testWindowMs: 3600000, phonesPerIp: 10, phoneWindowMs: 86400000, maxPhones: 100 });
  for (const d of await store.list('subs', { limit: 500 })) await store.remove('subs', d.id);
  // Ten new phones from one address in a day.
  const c = client();
  const mine = [];
  for (let i = 0; i < 10; i++) { const p = phone(); mine.push(p); assert.strictEqual((await c('POST', '/api/push/subscribe', SUBSCRIBE(p))).status, 200, `phone ${i + 1}`); }
  const eleventh = await c('POST', '/api/push/subscribe', SUBSCRIBE(phone()));
  assert.deepStrictEqual([eleventh.status, eleventh.data.error], [429, 'Too many phones from here today.']);
  assert.strictEqual((await store.list('subs', { limit: 500 })).length, 10);
  // One it already knows can still change its choices.
  assert.strictEqual((await c('POST', '/api/push/subscribe', SUBSCRIBE(mine[0], { prefs: { lead: 30 } }))).data.created, false);
  // A hundred phones in all.
  for (let i = 10; i < LIMITS.maxPhones; i++) { const p = phone(); await store.set('subs', push.subId(p.endpoint), subDoc(p)); }
  const full = await client()('POST', '/api/push/subscribe', SUBSCRIBE(phone()));
  assert.deepStrictEqual([full.status, full.data.error], [503, 'Alerts are full for now - Overhead is a trial with room for a limited number of phones. Everything else still works.']);
  assert.strictEqual((await store.list('subs', { limit: 500 })).length, LIMITS.maxPhones);
  assert.strictEqual((await client()('POST', '/api/push/subscribe', SUBSCRIBE(mine[1], { prefs: { lead: 5 } }))).status, 200, 'a phone already in can still change');
  assert.strictEqual((await client()('GET', `/api/live?${Q}`)).status, 200, 'everything else still works');
  // One leaves, one can come in.
  await client()('POST', '/api/push/unsubscribe', { subscription: mine[2] });
  assert.strictEqual((await client()('POST', '/api/push/subscribe', SUBSCRIBE(phone()))).status, 200);
  for (const d of await store.list('subs', { limit: 500 })) await store.remove('subs', d.id);
  // Thirty writes in ten minutes from one address.
  const w = client();
  const one = phone();
  for (let i = 0; i < 30; i++) assert.strictEqual((await w('POST', '/api/push/unsubscribe', { subscription: one })).status, 200, `write ${i + 1}`);
  const tooMany = await w('POST', '/api/push/unsubscribe', { subscription: one });
  assert.deepStrictEqual([tooMany.status, tooMany.data.error], [429, 'That’s a lot from here. Wait a minute and try again.']);
  // A hundred and twenty reads.
  const rd = client();
  for (let i = 0; i < 120; i++) assert.strictEqual((await rd('GET', '/api/pass.ics?lat=1')).status, 400, `read ${i + 1}`);
  const slow = await rd('GET', `/api/tonight?${Q}`);
  assert.deepStrictEqual([slow.status, slow.data.error], [429, 'That’s a lot from here. Wait a minute and try again.']);
  assert.strictEqual((await client()('GET', `/api/tonight?${Q}`)).status, 200, 'another address is not held up');
  // An IPv6 address is counted by its /64, so one phone cannot walk through its own block.
  const block = `2001:db8:ffff:1:`;
  for (let i = 0; i < 120; i++) await client(`${block}${(i + 1).toString(16)}::1`.replace('::1', ':0:0:1'))('GET', '/api/pass.ics?lat=1');
  assert.strictEqual((await client(`${block}aaaa:0:0:1`)('GET', '/api/pass.ics?lat=1')).status, 429);
});

test('the check that sends alerts, over HTTP: anyone may call it, it answers with counts and nothing about any phone, and it sends each alert once', async () => {
  for (const d of await store.list('subs', { limit: 500 })) await store.remove('subs', d.id);
  alerts._reset();
  pushed.length = 0;
  const c = client();
  const p = phone('web.push.apple.com');
  assert.strictEqual((await c('POST', '/api/push/subscribe', SUBSCRIBE(p, { prefs: {} }))).status, 200);
  nowMs = T0; // thirteen minutes before the pass: inside fifteen minutes' notice
  const r = await client()('POST', '/api/tick', {});
  assert.deepStrictEqual([r.status, r.data, r.headers.get('cache-control')], [200, { ok: true, phones: 1, checked: 1, sent: 1, gone: 0 }, 'no-store']);
  assert.ok(!r.text.includes('apple') && !r.text.includes('33.95'));
  assert.deepStrictEqual([pushed.length, pushed[0].endpoint, pushed[0].msg.title, pushed[0].msg.tag], [1, p.endpoint, 'ISS overhead at 6:23 PM', 'pass-25544-2026-12-23T23:23']);
  assert.deepStrictEqual((await client()('POST', '/api/tick', {})).data, { skipped: true });
  nowMs += 10 * MIN;
  assert.deepStrictEqual((await client()('POST', '/api/tick', {})).data, { ok: true, phones: 1, checked: 1, sent: 0, gone: 0 });
  assert.strictEqual(pushed.length, 1);
  // A scheduler's request is the same request: no cookie, no key. The workflow sends exactly this.
  const wf = fs.readFileSync(path.join(ROOT, '..', '..', '..', '.github', 'workflows', 'overhead-tick.yml'), 'utf8');
  assert.ok(wf.includes("cron: '*/10 * * * *'") && wf.includes('https://challenge.strongtechnicalconsulting.com/overhead/api/tick') && wf.includes("-H 'Content-Type: application/json'") && wf.includes("-d '{}'"));
  assert.ok(!/secrets\.|GOOGLE|gcloud|token/i.test(wf), 'it holds no credential and needs none');
  assert.ok(/permissions:\s*\{\}|permissions: \{\}/.test(wf), 'and asks GitHub for nothing');
  nowMs = T0;
  for (const d of await store.list('subs', { limit: 500 })) await store.remove('subs', d.id);
  alerts._reset();
});

test('the shared account is mounted like every lab app’s - and nothing in Overhead asks for it or spends from it; what the store holds is phones with alerts on, the feeds’ last answers and the signing keys, and nothing about anyone who only looked', async () => {
  const c = client();
  assert.strictEqual((await c('GET', '/api/auth/me')).data.signedIn, false);
  const server = read('server.js');
  assert.ok(server.includes("mountPath: '/api/auth'") && !/requireUser|requireAuth|req\.user\b/.test(server));
  for (const d of await store.list('subs', { limit: 500 })) await store.remove('subs', d.id);
  // A busy evening of looking: three places, every read the page makes -
  // from a cold start, so the feeds are read and their copies kept.
  feeds._reset();
  plan._reset();
  for (const q of [Q, 'lat=40.7128&lon=-74.006&tz=America%2FNew_York', 'lat=51.5074&lon=-0.1278&tz=Europe%2FLondon']) {
    const v = client();
    for (const p of ['/api/tonight', '/api/live']) assert.strictEqual((await v('GET', `${p}?${q}`, undefined, { 'User-Agent': 'TestPhone/1.0', Cookie: 'who=me' })).status, 200);
  }
  const p = phone();
  await c('POST', '/api/push/subscribe', SUBSCRIBE(p), { 'User-Agent': 'TestPhone/1.0', Cookie: 'who=me' });
  const dump = JSON.parse(store._dump());
  const cols = Object.fromEntries(dump.map(([name, docs]) => [name, docs]));
  assert.deepStrictEqual(Object.keys(cols).filter((k) => cols[k].length).sort(), ['cache', 'config', 'subs']);
  // The feeds' last answers: two groups of orbits and the launch list. Never a place.
  assert.ok(cols.cache.length >= 1 && cols.cache.every(([id]) => ['launches', 'tle-stations', 'tle-visual'].includes(id)), JSON.stringify(cols.cache.map(([id]) => id)));
  assert.deepStrictEqual(cols.config.map(([id]) => id), ['vapid']);
  assert.strictEqual(cols.subs.length, 1);
  assert.deepStrictEqual(Object.keys(cols.subs[0][1]).sort(), ['createdAt', 'endpoint', 'keys', 'lat', 'lon', 'prefs', 'sent', 'tz', 'updatedAt']);
  const all = store._dump();
  for (const never of ['TestPhone', 'who=me', c.ip, '40.71', '-74.01', '51.51', '-0.13', '33.952602', '84.549933']) assert.ok(!all.includes(never), `${never} was kept`);
  await store.remove('subs', push.subId(p.endpoint));
});

/* ---------------- run ---------------- */

(async () => {
  const hostApp = express();
  hostApp.set('trust proxy', 1);
  hostApp.disable('x-powered-by');
  hostApp.use('/overhead', app);
  const server = http.createServer(hostApp).listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/overhead`;
  let failed = 0;
  for (const t of tests) {
    try { await t.fn(); console.log(`  ok  ${t.name}`); } catch (err) { failed++; console.log(`  FAIL ${t.name}\n       ${err.stack.split('\n').slice(0, 8).join('\n       ')}`); }
  }
  server.close();
  console.log(`\n${tests.length - failed}/${tests.length} passed`);
  process.exit(failed ? 1 : 0);
})();
