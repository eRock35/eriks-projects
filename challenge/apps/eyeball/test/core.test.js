// The game's rules (public/eyeball-core.js): days, the five charts, what an
// answer scores, the words that go with it, a player's own record, the names
// and codes people type, and what a phone can be asked.

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { test } = require('./harness');
const C = require('../public/eyeball-core');

const SRC = fs.readFileSync(path.join(__dirname, '..', 'public', 'eyeball-core.js'), 'utf8');
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg || ''} ${a} is not within ${tol} of ${b}`);
const DAYS = 1500;
const all = [];
for (let d = 1; d <= DAYS; d++) all.push(C.daily(d));
const each = (type, fn) => { for (const day of all) for (const p of day) if (p.type === type) fn(p); };
/** The answer the slider can give that is nearest the truth. */
const best = (p) => C.cleanAnswer(p, Math.min(p.max, Math.max(p.min, p.truth)));

test('days: day 1 is launch day, a day number and its date go back and forth, and something that is not a day is not a number', () => {
  assert.strictEqual(C.LAUNCH, '2026-12-23');
  assert.deepStrictEqual([C.dayNumber('2026-12-23'), C.dayNumber('2026-12-24'), C.dayNumber('2027-01-01'), C.dayNumber('2027-12-23'), C.dayNumber('2026-12-22')], [1, 2, 10, 366, 0]);
  for (const n of [1, 2, 9, 10, 70, 366, 1500]) assert.strictEqual(C.dayNumber(C.dateOfDay(n)), n);
  assert.deepStrictEqual([C.dateOfDay(1), C.dateOfDay(10), C.dateOfDay(69)], ['2026-12-23', '2027-01-01', '2027-03-01']);
  for (const bad of ['2026-02-31', '2026-13-01', '2026-12-1', '12/23/2026', '', null, undefined, 20261223, '2026-12-23T00:00:00Z']) assert.ok(Number.isNaN(C.dayNumber(bad)), String(bad));
  assert.deepStrictEqual([1, 100000, 0, -1, 1.5, '1', NaN, 100001].map(C.validDay), [true, true, false, false, false, false, false, false]);
  // The phone's own calendar day, and a named zone's day and hour for the server.
  assert.strictEqual(C.localYmd(new Date(2026, 11, 23, 23, 59)), '2026-12-23');
  assert.strictEqual(C.localYmd(new Date(2027, 0, 5, 0, 0)), '2027-01-05');
  const t = Date.parse('2026-12-24T03:30:00Z');
  assert.deepStrictEqual(C.zoned(t, 'America/New_York'), { ymd: '2026-12-23', hour: 22 });
  assert.deepStrictEqual(C.zoned(t, 'Asia/Tokyo'), { ymd: '2026-12-24', hour: 12 });
  assert.deepStrictEqual(C.zoned(Date.parse('2026-12-24T05:00:00Z'), 'America/New_York'), { ymd: '2026-12-24', hour: 0 }, 'midnight is hour 0, never 24');
});

test('a day’s five charts are made from the day’s number alone: the same five every time and on every phone, one of each kind, and a different five the next day', () => {
  for (const d of [1, 2, 3, 77, 1500]) assert.deepStrictEqual(C.daily(d), C.daily(d));
  for (const day of all) assert.deepStrictEqual(day.map((p) => p.type).sort(), ['count', 'link', 'mean', 'share', 'trend']);
  assert.notDeepStrictEqual(C.daily(1), C.daily(2));
  const orders = new Set(all.map((day) => day.map((p) => p.type).join(',')));
  assert.ok(orders.size > 100, `the order changes day to day (${orders.size} orders seen)`);
  for (const day of all.slice(0, 50)) day.forEach((p, i) => assert.deepStrictEqual([p.index, p.name, typeof p.prompt, typeof p.hint], [i, C.NAMES[p.type], 'string', 'string']));
  // Launch day, pinned: a change to how charts are made changes every day already played.
  assert.strictEqual(C.daily(1).map((p) => `${p.type}${p.variant ? `/${p.variant}` : ''}:${p.truth}`).join(' '), 'mean/left:54.1 count/even:104 trend:88.7 link:-0.83 share/dots:58.2');
  let month = '';
  for (let d = 1; d <= 30; d++) month += JSON.stringify(C.daily(d));
  assert.deepStrictEqual([C.hash32(month), month.length], [585429459, 147278], 'the first thirty days, to the last digit');
  for (const bad of [0, -1, 1.5, '3', NaN, null, 100001]) assert.throws(() => C.daily(bad), /no such day/);
  // Practice charts are a kind and a seed.
  assert.deepStrictEqual(C.practice('trend', 'abc'), C.practice('trend', 'abc'));
  assert.notDeepStrictEqual(C.practice('trend', 'abc').points, C.practice('trend', 'abd').points);
  assert.throws(() => C.practice('pie', 'abc'), /no such chart/);
});

test('every number a chart is made from uses + - * / and square root only, so two engines cannot disagree in the last digit - and nothing is left to chance', () => {
  // The code itself, without its comments (which name the functions it must not use).
  const code = SRC.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\s\/\/ .*$/gm, '');
  const used = new Set((code.match(/Math\.[A-Za-z0-9_]+/g) || []));
  assert.deepStrictEqual(Array.from(used).sort(), ['Math.SQRT2', 'Math.abs', 'Math.floor', 'Math.imul', 'Math.max', 'Math.min', 'Math.round', 'Math.sqrt']);
  assert.ok(!/\*\*/.test(code), 'no power operator');
  assert.ok(!/Math\.random|Date\.now|new Date\(\)/.test(code), 'no chance and no clock of its own');
  // The stream of chance itself, pinned.
  const R = C.rng('eyeball');
  assert.deepStrictEqual([R(), R(), R()].map((v) => Math.round(v * 1e9)), [935098176, 642993661, 714204251]);
  const one = C.rng('a'), two = C.rng('b');
  assert.notStrictEqual(one(), two());
  let lo = 1, hi = 0, sum = 0;
  const S = C.rng('spread');
  for (let i = 0; i < 20000; i++) { const v = S(); if (v < lo) lo = v; if (v > hi) hi = v; sum += v; }
  assert.ok(lo >= 0 && hi < 1 && lo < 0.001 && hi > 0.999);
  near(sum / 20000, 0.5, 0.01, 'evenly spread');
  // The bell: mean 0, spread 1.
  const B = C.rng('bell');
  let m = 0, v2 = 0;
  for (let i = 0; i < 20000; i++) { const b = C.bell(B); m += b; v2 += b * b; }
  near(m / 20000, 0, 0.03, 'centred');
  near(v2 / 20000, 1, 0.04, 'unit spread');
});

test('link: a scatter whose answer is r of the dots as drawn, anywhere from a strong fall to a strong rise', () => {
  let neg = 0, pos = 0, weak = 0;
  each('link', (p) => {
    assert.ok(p.points.length >= 50 && p.points.length <= 109);
    for (const [x, y] of p.points) assert.ok(x >= 6 && x <= 94 && y >= 6 && y <= 94);
    assert.strictEqual(p.truth, Math.round(C.pearson(p.points) * 100) / 100 || 0);
    assert.ok(p.truth >= -1 && p.truth <= 1 && !Object.is(p.truth, -0));
    assert.deepStrictEqual([p.min, p.max, p.step, p.start], [-1, 1, 0.01, 0]);
    if (p.truth < -0.3) neg++; else if (p.truth > 0.3) pos++; else weak++;
    assert.strictEqual(C.score(p, p.truth), 100);
  });
  assert.ok(neg > 400 && pos > 400 && weak > 300, `${neg} falling, ${pos} rising, ${weak} weak`);
  near(C.pearson([[0, 0], [1, 1], [2, 2]]), 1, 1e-12);
  near(C.pearson([[0, 2], [1, 1], [2, 0]]), -1, 1e-12);
  assert.strictEqual(C.pearson([[0, 5], [1, 5], [2, 5]]), 0, 'a flat line has no r to speak of');
});

test('average: a dot plot from 0 to 100 whose answer is the mean of its dots - lopsided more often than not, and never the same pile twice', () => {
  const shapes = {};
  let skewed = 0;
  each('mean', (p) => {
    assert.ok(p.values.length >= 24 && p.values.length <= 47);
    assert.deepStrictEqual(p.values, p.values.slice().sort((a, b) => a - b));
    for (const v of p.values) assert.ok(Number.isInteger(v) && v >= 2 && v <= 98);
    assert.strictEqual(p.truth, Math.round(C.mean(p.values) * 10) / 10);
    assert.strictEqual(p.median, Math.round(C.median(p.values) * 10) / 10);
    (shapes[p.variant] = shapes[p.variant] || []).push(p.truth);
    if (Math.abs(p.truth - p.median) >= 3) skewed++;
    assert.strictEqual(C.score(p, best(p)), 100);
  });
  assert.deepStrictEqual(Object.keys(shapes).sort(), ['flat', 'left', 'right', 'tail', 'two']);
  assert.ok(skewed > DAYS * 0.45, `${skewed} of ${DAYS} have a mean well off the middle dot`);
  // No shape gives its answer away: each one's answers range over 20 points or more.
  for (const [k, v] of Object.entries(shapes)) assert.ok(Math.max(...v) - Math.min(...v) >= 20, `${k}: ${Math.min(...v)} to ${Math.max(...v)}`);
  assert.deepStrictEqual([C.median([3, 1, 2]), C.median([4, 1, 3, 2]), C.mean([1, 2, 6])], [2, 2.5, 3]);
});

test('share: dots of two colours, a pie slice or two bars - the answer is always the percentage the picture shows', () => {
  const seen = { dots: 0, pie: 0, bars: 0 };
  each('share', (p) => {
    seen[p.variant]++;
    if (p.variant === 'dots') {
      assert.ok(p.n >= 80 && p.n <= 219 && p.dots.length === p.n);
      assert.strictEqual(p.dots.filter((d) => d[2] === 1).length, p.k);
      assert.ok(p.k >= 1 && p.k < p.n);
      assert.strictEqual(p.truth, Math.round(1000 * p.k / p.n) / 10);
      for (const d of p.dots) assert.ok(d[0] >= 4 && d[0] <= 96 && d[1] >= 4 && d[1] <= 96);
    } else if (p.variant === 'pie') {
      assert.ok(p.truth >= 5 && p.truth <= 95 && Number.isInteger(p.truth * 2));
      assert.ok(Number.isInteger(p.start0) && p.start0 >= 0 && p.start0 < 360);
    } else {
      assert.ok(p.tall >= 60 && p.tall <= 95 && p.short > 0 && p.short < p.tall);
      assert.strictEqual(p.truth, Math.round(1000 * p.short / p.tall) / 10);
      assert.strictEqual(typeof p.coralFirst, 'boolean');
    }
    assert.deepStrictEqual([p.min, p.max, p.step], [0, 100, 1]);
    assert.strictEqual(C.score(p, best(p)), 100);
  });
  assert.ok(seen.dots > 500 && seen.pie > 250 && seen.bars > 250, JSON.stringify(seen));
  assert.deepStrictEqual([C.prompt({ type: 'share', variant: 'dots' }), C.prompt({ type: 'share', variant: 'pie' }), C.prompt({ type: 'share', variant: 'bars' })], ['What share of the dots are coral?', 'How big is the coral slice?', 'How tall is coral, next to gray?']);
});

test('trend: a noisy line across the left of the chart; the answer is where its best-fit line meets the right edge, always on the chart', () => {
  let up = 0, down = 0;
  each('trend', (p) => {
    assert.ok(p.points.length >= 16 && p.points.length <= 25);
    assert.strictEqual(p.edge, 96);
    for (const [x, y] of p.points) assert.ok(x >= 4 && x <= 68 && y >= 2 && y <= 98);
    const l = C.fitLine(p.points);
    assert.strictEqual(p.truth, Math.round((l.a + l.b * 96) * 10) / 10);
    assert.ok(p.truth >= 4 && p.truth <= 96);
    assert.deepStrictEqual([p.a, p.b], [l.a, l.b]);
    if (p.slope > 0) up++; else down++;
    assert.strictEqual(C.score(p, best(p)), 100);
  });
  assert.ok(up > 500 && down > 500, `${up} rising, ${down} falling`);
  const l = C.fitLine([[0, 1], [1, 3], [2, 5]]);
  near(l.a, 1, 1e-12); near(l.b, 2, 1e-12);
});

test('count: 12 to 160 dots, kept apart so each can be seen, shown for four seconds', () => {
  const kinds = {};
  let small = 0, big = 0;
  each('count', (p) => {
    assert.ok(p.truth >= 12 && p.truth <= 160 && p.dots.length === p.truth);
    assert.strictEqual(p.glance, 4);
    kinds[p.variant] = (kinds[p.variant] || 0) + 1;
    if (p.truth <= 30) small++; if (p.truth > 100) big++;
    let closest = Infinity;
    for (let i = 0; i < p.dots.length; i++) {
      assert.ok(p.dots[i][0] >= 4 && p.dots[i][0] <= 96 && p.dots[i][1] >= 4 && p.dots[i][1] <= 96);
      for (let j = 0; j < i; j++) closest = Math.min(closest, Math.hypot(p.dots[i][0] - p.dots[j][0], p.dots[i][1] - p.dots[j][1]));
    }
    assert.ok(closest >= 2.2, `two dots ${closest} apart`);
    if (p.variant !== 'sizes') assert.ok(p.dots.every((d) => d[2] === 0));
    assert.deepStrictEqual([p.min, p.max, p.step], [5, 200, 1]);
    assert.strictEqual(C.score(p, p.truth), 100);
  });
  assert.deepStrictEqual(Object.keys(kinds).sort(), ['clumps', 'even', 'sizes']);
  assert.ok(small > 250 && big > 250, `${small} small, ${big} big`);
  assert.strictEqual(C.GLANCE_S, 4);
});

test('a score is 100 inside a small band and falls steadily to 0 - never rising as an answer moves away, never a cliff at the band’s edge', () => {
  const steps = (p) => { const out = []; for (let k = 0; k <= Math.round((p.max - p.min) / p.step); k++) out.push(C.cleanAnswer(p, p.min + k * p.step)); return out; };
  for (const p of [C.daily(1)[3], C.daily(1)[0], C.daily(1)[4], C.daily(1)[2], C.daily(1)[1], C.daily(2)[4]]) {
    const answers = steps(p);
    const scores = answers.map((a) => C.score(p, a));
    const top = scores.indexOf(100);
    assert.ok(top >= 0, `${p.type} can be got right`);
    for (let i = 1; i < scores.length; i++) {
      if (answers[i] <= p.truth) assert.ok(scores[i] >= scores[i - 1], `${p.type} rises toward the truth`);
      else if (answers[i - 1] >= p.truth) assert.ok(scores[i] <= scores[i - 1], `${p.type} falls away from it`);
    }
    for (const s of scores) assert.ok(Number.isInteger(s) && s >= 0 && s <= 100);
  }
  const link = { type: 'link', truth: 0.5, min: -1, max: 1, step: 0.01 };
  assert.deepStrictEqual([0.5, 0.53, 0.47, 0.6, 0.7, 0.25, 0, -0.03, -1].map((g) => C.score(link, g)), [100, 100, 100, 86, 66, 56, 6, 0, 0]);
  const mean = { type: 'mean', truth: 40, min: 0, max: 100, step: 0.5 };
  assert.deepStrictEqual([40, 41, 39, 45, 50, 30.5, 61, 100].map((g) => C.score(mean, g)), [100, 100, 100, 80, 55, 57, 0, 0]);
  const share = { type: 'share', truth: 30, min: 0, max: 100, step: 1 };
  assert.deepStrictEqual([30, 31, 29, 37, 43, 55, 5].map((g) => C.score(share, g)), [100, 100, 100, 75, 50, 0, 0]);
  const trend = { type: 'trend', truth: 60, min: 0, max: 100, step: 0.5 };
  assert.deepStrictEqual([60, 61.5, 58.5, 66.5, 74, 86.5, 33.5].map((g) => C.score(trend, g)), [100, 100, 100, 80, 50, 0, 0]);
  // Count goes by how many times over or under, from the band's edge: one dot past the band costs one dot.
  const c100 = { type: 'count', truth: 100, min: 5, max: 200, step: 1 };
  assert.deepStrictEqual([100, 103, 97, 104, 96, 120, 150, 183, 200, 60, 50].map((g) => C.score(c100, g)), [100, 100, 100, 99, 99, 79, 41, 0, 0, 27, 0]);
  const c12 = { type: 'count', truth: 12, min: 5, max: 200, step: 1 };
  assert.deepStrictEqual([11, 12, 13, 14, 15, 24].map((g) => C.score(c12, g)), [100, 100, 100, 90, 79, 0]);
  for (let t = 12; t <= 160; t++) {
    const p = { type: 'count', truth: t, min: 5, max: 200, step: 1 };
    const tol = Math.max(1, Math.round(t * 0.03));
    assert.ok(C.score(p, t + tol + 1) >= 89 && C.score(p, t - tol - 1) >= 87, `no cliff past the band at ${t}`);
  }
  // Leaving the slider where it starts is rarely a bullseye.
  let lucky = 0;
  for (const day of all.slice(0, 1000)) for (const p of day) if (C.score(p, p.start) >= 97) lucky++;
  assert.ok(lucky < 300, `${lucky} of 5000 charts are a bullseye untouched`);
});

test('an answer is a number on the slider’s own steps, inside its range - anything else is no answer and scores nothing', () => {
  const p = C.daily(1)[3];
  assert.strictEqual(p.type, 'link');
  assert.strictEqual(C.cleanAnswer(p, 0.62), 0.62);
  assert.strictEqual(C.cleanAnswer(p, 0.6200000000000001), 0.62);
  assert.strictEqual(C.cleanAnswer(p, 0.1 + 0.2), 0.3, 'snapped to an exact number');
  assert.ok(Object.is(C.cleanAnswer(p, -0.001), 0), 'never minus zero');
  for (const bad of [1.01, -1.01, NaN, Infinity, '0.5', null, undefined, [0.5], {}, true]) {
    assert.strictEqual(C.cleanAnswer(p, bad), null, String(bad));
    assert.strictEqual(C.score(p, bad), 0);
  }
  const m = C.daily(1)[0];
  assert.deepStrictEqual([C.cleanAnswer(m, 49.74), C.cleanAnswer(m, 49.76), C.cleanAnswer(m, 100), C.cleanAnswer(m, 100.2)], [49.5, 50, 100, null]);
  const c = C.daily(1)[1];
  assert.deepStrictEqual([C.cleanAnswer(c, 104.4), C.cleanAnswer(c, 4), C.cleanAnswer(c, 201)], [104, null, null]);
});

test('a day’s answers are scored round by round, in the day’s order - five numbers in range or nothing', () => {
  const day = C.daily(7);
  const answers = day.map(best);
  assert.deepStrictEqual(C.scoreDay(7, answers), { scores: [100, 100, 100, 100, 100], total: 500 });
  const off = day.map((p) => C.cleanAnswer(p, Math.min(p.max, Math.max(p.min, p.truth + (p.max - p.min) * 0.1))));
  const r = C.scoreDay(7, off);
  assert.deepStrictEqual(r.scores, day.map((p, i) => C.score(p, off[i])));
  assert.strictEqual(r.total, r.scores.reduce((a, b) => a + b, 0));
  assert.ok(r.total > 0 && r.total < 500);
  // Yesterday's answers on today's charts are just five other numbers.
  assert.notDeepStrictEqual(C.scoreDay(8, C.daily(7).map(best)), { scores: [100, 100, 100, 100, 100], total: 500 });
  for (const bad of [answers.slice(0, 4), answers.concat([1]), [], null, 'aaaaa', answers.map(String), [NaN, 1, 1, 1, 1], answers.map((a, i) => (i === 2 ? 1e9 : a))]) assert.strictEqual(C.scoreDay(7, bad), null, JSON.stringify(bad));
  for (const bad of [0, -1, 1.5, '7', null, 100001]) assert.strictEqual(C.scoreDay(bad, answers), null, `day ${bad}`);
});

test('the words: a grade for a chart, a title for a day, a square for each score, a value said the chart’s way, and one true line about what the chart showed', () => {
  assert.deepStrictEqual([100, 97, 96, 85, 84, 65, 64, 35, 34, 0].map(C.grade), ['Bullseye', 'Bullseye', 'Sharp', 'Sharp', 'Near', 'Near', 'Wide', 'Wide', 'Miss', 'Miss']);
  assert.deepStrictEqual([500, 470, 469, 420, 419, 350, 349, 250, 249, 0].map(C.title), ['Eagle eye', 'Eagle eye', 'Sharp eye', 'Sharp eye', 'Good eye', 'Good eye', 'Fair eye', 'Fair eye', 'Squinting', 'Squinting']);
  assert.deepStrictEqual([100, 85, 84, 65, 64, 35, 34, 0].map(C.square).join(''), '\u{1F7E9}\u{1F7E9}\u{1F7E8}\u{1F7E8}\u{1F7E7}\u{1F7E7}\u2B1C\u2B1C');
  // A square is green exactly when the grade is Sharp or better, and so on down.
  for (let v = 0; v <= 100; v++) assert.strictEqual(C.square(v), { Bullseye: '\u{1F7E9}', Sharp: '\u{1F7E9}', Near: '\u{1F7E8}', Wide: '\u{1F7E7}', Miss: '\u2B1C' }[C.grade(v)], String(v));
  assert.deepStrictEqual([C.say({ type: 'link' }, 0.62), C.say({ type: 'link' }, -0.8), C.say({ type: 'link' }, 0), C.say({ type: 'link' }, -0.83, true), C.say({ type: 'share' }, 41), C.say({ type: 'share' }, 58.2), C.say({ type: 'count' }, 137), C.say({ type: 'mean' }, 36.5), C.say({ type: 'trend' }, 60)], ['r = +0.62', 'r = \u22120.80', 'r = 0.00', '\u22120.83', '41%', '58.2%', '137', '36.5', '60']);
  assert.deepStrictEqual([0.05, 0.2, -0.45, 0.7, -0.9].map(C.linkWords), ['no real link', 'weak, rising', 'moderate, falling', 'strong, rising', 'very strong, falling']);
  const [mean, count, trend, link, share] = C.daily(1);
  assert.strictEqual(C.insight(link), 'r = \u22120.83 is a strong, falling link. Squared, it says x accounts for about 69% of the spread in y.');
  assert.strictEqual(C.insight({ type: 'link', truth: 0.04 }), 'r = +0.04: as good as no straight-line link at all.');
  assert.strictEqual(C.insight(mean), 'The tail on the left drags the average (54.1) below the middle dot (61).');
  assert.strictEqual(C.insight({ type: 'mean', truth: 41.2, median: 36 }), 'The tail on the right drags the average (41.2) above the middle dot (36).');
  assert.strictEqual(C.insight({ type: 'mean', truth: 50.3, median: 50 }), 'Evenly weighted: the average (50.3) and the middle dot (50) nearly agree.');
  assert.strictEqual(C.insight(share), '99 of 170 dots were coral: 58.2%.');
  assert.strictEqual(C.insight({ type: 'share', variant: 'pie', truth: 37.5 }), 'The slice was 37.5% of the circle. For scale, a quarter of a circle is a square corner.');
  assert.strictEqual(C.insight({ type: 'share', variant: 'bars', truth: 64 }), 'Coral stood 64% as tall as gray.');
  assert.strictEqual(C.insight(trend), 'The best-fit line climbs about 6.8 for every ten across, and meets the edge at 88.7.');
  assert.strictEqual(C.insight({ type: 'trend', truth: 50, slope: 0.01 }), 'The best-fit line is all but flat, and meets the edge at 50.');
  assert.strictEqual(C.insight({ type: 'trend', truth: 20, slope: -1.24 }), 'The best-fit line falls about 12.4 for every ten across, and meets the edge at 20.');
  assert.deepStrictEqual([C.insight(count, 116), C.insight(count, 90), C.insight(count, 104), C.insight(count)], ['There were 104. You were 12% over.', 'There were 104. You were 13% under.', 'There were 104.', 'There were 104.']);
  // What gets shared: the day, the total, five squares, the streak once it is one, and where to play. No answer in it.
  assert.strictEqual(C.shareText(12, [100, 92, 71, 45, 10], 318, 6), 'Eyeball #12 \u00B7 318/500\n\u{1F7E9}\u{1F7E9}\u{1F7E8}\u{1F7E7}\u2B1C\n6-day streak\nhttps://challenge.strongtechnicalconsulting.com/eyeball/');
  assert.strictEqual(C.shareText(1, [100, 100, 100, 100, 100], 500, 1).split('\n').length, 3, 'a streak of one is not a streak');
});

test('a player’s record: what is kept of a round, streaks that forgive a day not yet played, and what the rounds say about their eye', () => {
  const [mean, count, trend, link] = C.daily(1);
  assert.deepStrictEqual(C.keep(link, -0.74), { type: 'link', a: -0.74, t: -0.83, s: 88 });
  assert.deepStrictEqual(C.keep(mean, 49.5), { type: 'mean', a: 49.5, t: 54.1, s: 82, variant: 'left', x: 61 });
  assert.deepStrictEqual(C.keep(trend, 83.5), { type: 'trend', a: 83.5, t: 88.7, s: 85, x: 1 });
  assert.deepStrictEqual(C.keep(count, 116), { type: 'count', a: 116, t: 104, s: 89, variant: 'even' });
  // Streaks count days played on their own day.
  assert.deepStrictEqual(C.streaks([1, 2, 3], 3), { current: 3, best: 3 });
  assert.deepStrictEqual(C.streaks([1, 2, 3], 4), { current: 3, best: 3 }, 'today not played yet: still alive');
  assert.deepStrictEqual(C.streaks([1, 2, 3], 5), { current: 0, best: 3 }, 'a day missed: gone');
  assert.deepStrictEqual(C.streaks([1, 2, 3, 5, 6], 6), { current: 2, best: 3 });
  assert.deepStrictEqual(C.streaks([], 9), { current: 0, best: 0 });
  assert.deepStrictEqual(C.streaks([4, 4, 4, 'x', 0, 5], 5), { current: 2, best: 2 });
  // Nothing played: nothing said.
  const none = C.profile([]);
  for (const k of C.TYPES) assert.deepStrictEqual(none[k], { n: 0, avg: null, line: 'Not played yet.' });
  const r = (type, a, t, s, x) => ({ type, a, t, s, x });
  assert.deepStrictEqual(C.profile([r('link', 0.8, 0.6, 60), r('link', -0.7, -0.5, 66)]).link, { n: 2, avg: 63, line: 'You read links 0.20 stronger than they are.' });
  assert.strictEqual(C.profile([r('link', 0.3, 0.6, 46)]).link.line, 'You read links 0.30 weaker than they are.');
  assert.strictEqual(C.profile([r('link', 0.62, 0.6, 100)]).link.line, 'Your read on links runs level.');
  // One lopsided pile, answered ten short of the tail's pull: said as it is, not watered down.
  assert.strictEqual(C.profile([r('mean', 30, 40, 55, 32)]).mean.line, 'You undersell the tail: your average sits too near the pile.');
  assert.strictEqual(C.profile([r('mean', 50, 40, 55, 32)]).mean.line, 'You oversell the tail: your average lands past the real one.');
  assert.strictEqual(C.profile([r('mean', 52.5, 50, 93, 50)]).mean.line, 'Off by 2.5 on a typical try.');
  assert.strictEqual(C.profile([r('share', 46, 40, 79), r('share', 64, 60, 88)]).share.line, 'You guess shares 5 points high.');
  assert.strictEqual(C.profile([r('share', 30, 40, 63)]).share.line, 'You guess shares 10 points low.');
  assert.strictEqual(C.profile([r('trend', 70, 80, 66, 1), r('trend', 30, 20, 66, -1)]).trend.line, 'You stop short: trends carry further than you think.');
  assert.strictEqual(C.profile([r('trend', 90, 80, 66, 1)]).trend.line, 'You overshoot: trends carry less far than you think.');
  assert.strictEqual(C.profile([r('count', 80, 100, 69), r('count', 45, 50, 90)]).count.line, 'You count 15% low.');
  assert.strictEqual(C.profile([r('count', 110, 100, 91)]).count.line, 'You count 10% high.');
  // Rounds that are not rounds are passed over.
  assert.strictEqual(C.profile([null, {}, { type: 'link' }, r('link', 0.62, 0.6, 100)]).link.n, 1);
});

test('names and codes people type: a name is letters, numbers and spaces (never a link, an address or a phone number); a code is ten characters with no look-alikes', () => {
  for (const [given, kept] of [['Dana', 'Dana'], ['  Sam   Q  ', 'Sam Q'], ['Zoë', 'Zoë'], ['Zoe\u0308', 'Zoë'], ['Sam’s eye', 'Sam’s eye'], ["O'Neil", "O'Neil"], ['Ana-Li 2', 'Ana-Li 2'], ['प्रिया', 'प्रिया'], ['図表クラブ', '図表クラブ'], ['x'.repeat(16), 'x'.repeat(16)]]) assert.strictEqual(C.cleanName(given), kept, given);
  const AT = String.fromCharCode(64);
  for (const bad of ['', '   ', 'x'.repeat(17), 'http://evil.example', 'evil.example', `dana${AT}example.com`, '<b>Dana</b>', 'Dana;--', 'a/b', 'a:b', 'Dana_1', '404 555 0100', '12345', '2026', 'Dana 12345', 'Dana\u202Eanad', null, undefined, 5, ['Dana'], {}]) assert.strictEqual(C.cleanName(bad), null, JSON.stringify(bad));
  // A crew's name has room for 24.
  assert.deepStrictEqual([C.NAME_MAX, C.CREW_NAME_MAX], [16, 24]);
  assert.strictEqual(C.cleanName('Sales Insights Team East', C.CREW_NAME_MAX), 'Sales Insights Team East');
  assert.strictEqual(C.cleanName('Sales Insights Team East'), null);
  assert.strictEqual(C.cleanName('x'.repeat(25), C.CREW_NAME_MAX), null);
  assert.strictEqual(C.cleanName('x'.repeat(40), 99), null, 'no other limit can be asked for');
  assert.deepStrictEqual(['abcdefghjk', 'ABCD-EFGH-JK', ' abcd efgh jk ', 'abcdefghj2'].map(C.cleanCode), ['abcdefghjk', 'abcdefghjk', 'abcdefghjk', 'abcdefghj2']);
  for (const bad of ['abcdefghj', 'abcdefghjkm', 'abcdefghj0', 'abcdefghj1', 'abcdefghji', 'abcdefghjl', 'abcdefghjo', 'abcdefgh!k', '', null, 5, ['abcdefghjk']]) assert.strictEqual(C.cleanCode(bad), null, JSON.stringify(bad));
});

test('what a phone can be asked: an iPhone must be on the Home Screen before alerts, a refusal is a refusal, and a browser with no push says so', () => {
  const iphone = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1';
  const android = 'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';
  const mac = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Safari/605.1.15';
  assert.deepStrictEqual(C.device({ ua: iphone }), { kind: 'ios', standalone: false, inApp: false });
  assert.deepStrictEqual(C.device({ ua: `${iphone} LinkedInApp/9.30`, standalone: false }), { kind: 'ios', standalone: false, inApp: true });
  assert.deepStrictEqual(C.device({ ua: mac, maxTouchPoints: 5, standalone: true }), { kind: 'ios', standalone: true, inApp: false }, 'an iPad says it is a Mac');
  assert.strictEqual(C.device({ ua: mac, maxTouchPoints: 0 }).kind, 'desktop');
  assert.strictEqual(C.device({ ua: android }).kind, 'android');
  assert.strictEqual(C.device().kind, 'desktop');
  const can = { hasServiceWorker: true, hasPush: true, hasNotification: true, permission: 'default', subscribed: false };
  assert.strictEqual(C.alertState({ ...can, ua: iphone, standalone: false }), 'install');
  assert.strictEqual(C.alertState({ ...can, ua: iphone, standalone: true }), 'off');
  assert.strictEqual(C.alertState({ ...can, ua: iphone, standalone: true, permission: 'granted', subscribed: true }), 'on');
  assert.strictEqual(C.alertState({ ...can, ua: android, permission: 'denied' }), 'blocked');
  assert.strictEqual(C.alertState({ ...can, ua: android, hasPush: false }), 'unsupported');
  assert.strictEqual(C.alertState({ ...can, ua: android, permission: 'denied', subscribed: true }), 'blocked', 'a subscription the phone has since refused is not on');
  assert.strictEqual(C.alertState({ ...can, ua: android }), 'off');
  assert.deepStrictEqual(Array.from(C.keyBytes('AQID-_8')), [1, 2, 3, 251, 255]);
  assert.deepStrictEqual([0, 5, 8, 11, 12, 13, 20, 23].map(C.hourText), ['12 AM', '5 AM', '8 AM', '11 AM', '12 PM', '1 PM', '8 PM', '11 PM']);
});
