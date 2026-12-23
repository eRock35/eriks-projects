// Eyeball's rules, in one file that the page and the server both run.
//
// A day's game is five charts, the same five for everyone, made from the
// day's number alone. Each asks for one number read off a chart by eye:
//
//   link   how strong is the link?        r of a scatter, -1 to 1
//   mean   where is the average?           the mean of a dot plot, 0 to 100
//   share  what share is coral?            a percentage: dots, a pie slice or two bars
//   trend  where is it heading?            the best-fit line at the right edge, 0 to 100
//   count  how many dots?                  after a four-second look
//
// EVERY NUMBER HERE IS MADE WITH + - * / AND SQUARE ROOT ONLY. Those five are
// exact in every JavaScript engine (IEEE 754), so a phone, another phone and
// the server all build the same chart and the same answer from the same day.
// Math.log, Math.sin, Math.exp and friends are not: two engines may differ in
// the last digit, and a chart's answer could round differently on two
// phones. Do not use them in anything a chart or a score is made from.
// (Drawing an arc on the page is another matter: that is only pixels.)
//
// No DOM, no network, no clock of its own. test/run.js holds it.

(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.EyeballCore = factory();
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const VERSION = 'v100'; // also the salt of every day's charts: changing it changes them all
  const LAUNCH = '2026-12-23'; // day 1
  const TYPES = ['link', 'mean', 'share', 'trend', 'count'];
  const ROUNDS = TYPES.length;
  const GLANCE_S = 4;

  const NAMES = { link: 'Link', mean: 'Average', share: 'Share', trend: 'Trend', count: 'Count' };

  /* ------------------------------------------------------------------ *
   * Days
   * ------------------------------------------------------------------ */

  const YMD = /^(\d{4})-(\d\d)-(\d\d)$/;
  function utcOf(ymd) {
    const m = YMD.exec(String(ymd));
    if (!m) return NaN;
    const t = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    const d = new Date(t);
    // 2026-02-31 is not a day.
    if (d.getUTCFullYear() !== Number(m[1]) || d.getUTCMonth() !== Number(m[2]) - 1 || d.getUTCDate() !== Number(m[3])) return NaN;
    return t;
  }
  const DAY_MS = 86400000;
  /** A calendar day ('2026-12-23') as the game's day number (1). NaN if it is not a day. */
  function dayNumber(ymd) {
    const t = utcOf(ymd);
    return Number.isFinite(t) ? Math.round((t - utcOf(LAUNCH)) / DAY_MS) + 1 : NaN;
  }
  function pad2(n) { return String(n).padStart(2, '0'); }
  /** The calendar day of a day number. */
  function dateOfDay(n) {
    const d = new Date(utcOf(LAUNCH) + (n - 1) * DAY_MS);
    return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
  }
  /** The calendar day it is on this device's own clock. */
  function localYmd(date) {
    return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
  }
  /** The calendar day and hour it is in a named time zone (the server's way). */
  function zoned(ms, tz) {
    const parts = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(ms));
    const get = (t) => (parts.find((p) => p.type === t) || {}).value;
    return { ymd: `${get('year')}-${get('month')}-${get('day')}`, hour: Number(get('hour')) % 24 };
  }
  function validDay(n) { return Number.isInteger(n) && n >= 1 && n <= 100000; }

  /* ------------------------------------------------------------------ *
   * Chance, the same everywhere
   * ------------------------------------------------------------------ */

  function hash32(str) {
    let h = 1779033703 ^ str.length;
    for (let i = 0; i < str.length; i++) {
      h = Math.imul(h ^ str.charCodeAt(i), 3432918353);
      h = (h << 13) | (h >>> 19);
    }
    h = Math.imul(h ^ (h >>> 16), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    return (h ^ (h >>> 16)) >>> 0;
  }
  /** A stream of numbers in [0, 1) from a word: mulberry32. */
  function rng(seed) {
    let a = hash32(String(seed));
    return function next() {
      a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  /** Bell-shaped, mean 0, spread 1: six uniforms added (no log, no cosine). */
  function bell(R) { return (R() + R() + R() + R() + R() + R() - 3) * Math.SQRT2; }
  function pick(R, list) { return list[Math.floor(R() * list.length)]; }
  function shuffle(R, list) {
    const a = list.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(R() * (i + 1));
      const t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  }
  const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
  const zero = (v) => (v === 0 ? 0 : v); // never -0
  const round1 = (v) => zero(Math.round(v * 10) / 10);
  const round2 = (v) => zero(Math.round(v * 100) / 100);

  /* ------------------------------------------------------------------ *
   * The sums a chart's answer is
   * ------------------------------------------------------------------ */

  function mean(vs) { let s = 0; for (const v of vs) s += v; return s / vs.length; }
  function median(vs) {
    const a = vs.slice().sort((x, y) => x - y);
    const h = a.length >> 1;
    return a.length % 2 ? a[h] : (a[h - 1] + a[h]) / 2;
  }
  /** Pearson's r of [[x, y], ...]. */
  function pearson(pts) {
    const n = pts.length;
    let sx = 0, sy = 0;
    for (const p of pts) { sx += p[0]; sy += p[1]; }
    const mx = sx / n, my = sy / n;
    let sxx = 0, syy = 0, sxy = 0;
    for (const p of pts) {
      const dx = p[0] - mx, dy = p[1] - my;
      sxx += dx * dx; syy += dy * dy; sxy += dx * dy;
    }
    if (sxx === 0 || syy === 0) return 0;
    return sxy / Math.sqrt(sxx * syy);
  }
  /** The least-squares line through [[x, y], ...]: y = a + b x. */
  function fitLine(pts) {
    const n = pts.length;
    let sx = 0, sy = 0;
    for (const p of pts) { sx += p[0]; sy += p[1]; }
    const mx = sx / n, my = sy / n;
    let sxx = 0, sxy = 0;
    for (const p of pts) { sxx += (p[0] - mx) * (p[0] - mx); sxy += (p[0] - mx) * (p[1] - my); }
    const b = sxx === 0 ? 0 : sxy / sxx;
    return { a: my - b * mx, b };
  }

  /* ------------------------------------------------------------------ *
   * The five charts. Everything is in chart units: 0 to 100 each way,
   * y upward.
   * ------------------------------------------------------------------ */

  function genLink(R) {
    const n = 50 + Math.floor(R() * 60);
    const rho = round2(R() * 1.9 - 0.95);
    const k = Math.sqrt(1 - rho * rho);
    const raw = [];
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (let i = 0; i < n; i++) {
      const a = bell(R), b = rho * a + k * bell(R);
      raw.push([a, b]);
      if (a < x0) x0 = a; if (a > x1) x1 = a;
      if (b < y0) y0 = b; if (b > y1) y1 = b;
    }
    const points = raw.map(([a, b]) => [round1(6 + 88 * (a - x0) / (x1 - x0)), round1(6 + 88 * (b - y0) / (y1 - y0))]);
    // The answer is r of the dots as drawn - what the player is looking at.
    return { points, truth: round2(pearson(points)), min: -1, max: 1, step: 0.01, start: 0 };
  }

  function genMean(R) {
    const n = 24 + Math.floor(R() * 24);
    const shape = pick(R, ['right', 'left', 'two', 'flat', 'tail']);
    // Where the pile sits and how far it reaches differ chart to chart, so
    // "skewed right" never means the same number twice.
    const lo = 5 + 25 * R(), span = Math.min(45 + 45 * R(), 93 - lo);
    const a = 18 + 14 * R(), b = 66 + 16 * R(), w = 0.3 + 0.4 * R();
    const c = 22 + 18 * R(), far = 3 + Math.floor(R() * 3);
    const flatLo = 5 + 35 * R(), flatHi = 60 + 36 * R();
    const flip = R() < 0.5;
    const values = [];
    for (let i = 0; i < n; i++) {
      let v;
      if (shape === 'right') v = lo + span * R() * R();
      else if (shape === 'left') v = 100 - (lo + span * R() * R());
      else if (shape === 'two') v = (R() < w ? b : a) + 6 * bell(R);
      else if (shape === 'flat') v = flatLo + (flatHi - flatLo) * R();
      else { v = i < n - far ? c + 6 * bell(R) : 72 + 26 * R(); if (flip) v = 100 - v; }
      values.push(clamp(Math.round(v), 2, 98));
    }
    values.sort((x, y) => x - y);
    return { variant: shape, values, truth: round1(mean(values)), median: round1(median(values)), min: 0, max: 100, step: 0.5, start: 50 };
  }

  /** N dots in the frame, kept `gap` apart where that is possible. */
  function scatter(R, n, gap, where) {
    const dots = [];
    const g2 = gap * gap;
    for (let i = 0; i < n; i++) {
      let x = 0, y = 0;
      for (let tries = 0; tries < 40; tries++) {
        const p = where ? where() : [4 + 92 * R(), 4 + 92 * R()];
        x = clamp(p[0], 4, 96); y = clamp(p[1], 4, 96);
        let clear = true;
        for (let j = 0; j < dots.length; j++) {
          const dx = dots[j][0] - x, dy = dots[j][1] - y;
          if (dx * dx + dy * dy < g2) { clear = false; break; }
        }
        if (clear) break;
      }
      dots.push([round1(x), round1(y)]);
    }
    return dots;
  }

  function genShare(R) {
    const variant = pick(R, ['dots', 'dots', 'pie', 'bars']);
    if (variant === 'pie') {
      const pct = 5 + Math.floor(R() * 181) / 2; // 5 to 95 by halves
      return { variant, start0: Math.floor(R() * 360), truth: pct, min: 0, max: 100, step: 1, start: 50 };
    }
    if (variant === 'bars') {
      const tall = 60 + Math.floor(R() * 36);
      const pct = 12 + Math.floor(R() * 80);
      const short = round1(tall * pct / 100);
      return { variant, tall, short, coralFirst: R() < 0.5, truth: round1(100 * short / tall), min: 0, max: 100, step: 1, start: 50 };
    }
    const n = 80 + Math.floor(R() * 140);
    const k = clamp(Math.round((0.08 + 0.84 * R()) * n), 1, n - 1);
    const dots = scatter(R, n, 3.2);
    const order = shuffle(R, dots.map((_, i) => i));
    const coral = new Array(n).fill(0);
    for (let i = 0; i < k; i++) coral[order[i]] = 1;
    return { variant, dots: dots.map((d, i) => [d[0], d[1], coral[i]]), n, k, truth: round1(100 * k / n), min: 0, max: 100, step: 1, start: 50 };
  }

  const EDGE = 96; // where a trend is read
  function genTrend(R) {
    let last = null;
    for (let attempt = 0; attempt < 30; attempt++) {
      const m = 16 + Math.floor(R() * 10);
      const y0 = 20 + 60 * R(), y1 = 12 + 76 * R();
      const noise = 4 + 7 * R();
      const points = [];
      for (let i = 0; i < m; i++) {
        const x = round1(4 + 64 * i / (m - 1));
        const y = y0 + (y1 - y0) * (x - 4) / (EDGE - 4) + noise * bell(R);
        points.push([x, round1(clamp(y, 2, 98))]);
      }
      const line = fitLine(points);
      const truth = round1(line.a + line.b * EDGE);
      last = { points, truth: clamp(truth, 0, 100), slope: round2(line.b), a: line.a, b: line.b, edge: EDGE, min: 0, max: 100, step: 0.5, start: 50 };
      if (truth >= 4 && truth <= 96) return last;
    }
    return last;
  }

  const COUNT_TIERS = [[12, 30], [31, 60], [61, 100], [101, 160]];
  function genCount(R) {
    const tier = COUNT_TIERS[Math.floor(R() * COUNT_TIERS.length)];
    const n = tier[0] + Math.floor(R() * (tier[1] - tier[0] + 1));
    const variant = pick(R, ['even', 'clumps', 'sizes']);
    let dots;
    if (variant === 'clumps') {
      const centres = [];
      const many = 3 + Math.floor(R() * 3);
      for (let i = 0; i < many; i++) centres.push([18 + 64 * R(), 18 + 64 * R()]);
      dots = scatter(R, n, 2.3, () => { const c = pick(R, centres); return [c[0] + 9 * bell(R), c[1] + 9 * bell(R)]; });
    } else {
      dots = scatter(R, n, n > 100 ? 2.8 : 3.6);
    }
    const sized = dots.map((d) => [d[0], d[1], variant === 'sizes' && R() < 0.45 ? 1 : 0]);
    return { variant, dots: sized, truth: n, min: 5, max: 200, step: 1, start: 50, glance: GLANCE_S };
  }

  const GEN = { link: genLink, mean: genMean, share: genShare, trend: genTrend, count: genCount };

  function prompt(p) {
    if (p.type === 'link') return 'How strong is the link?';
    if (p.type === 'mean') return 'Where is the average?';
    if (p.type === 'trend') return 'Where is it heading?';
    if (p.type === 'count') return 'How many dots?';
    if (p.variant === 'pie') return 'How big is the coral slice?';
    if (p.variant === 'bars') return 'How tall is coral, next to gray?';
    return 'What share of the dots are coral?';
  }
  function hint(p) {
    if (p.type === 'link') return 'Slide to the r you see: -1 is a perfect fall, 0 is no link, +1 a perfect rise.';
    if (p.type === 'mean') return 'Slide the line to the average of every dot - not the middle dot.';
    if (p.type === 'trend') return 'Follow the straight-line trend to the right edge and slide the marker there.';
    if (p.type === 'count') return `You get ${GLANCE_S} seconds. No counting - trust your eye.`;
    if (p.variant === 'pie') return 'As a percent of the whole circle.';
    if (p.variant === 'bars') return 'As a percent of the gray bar’s height.';
    return 'As a percent of all the dots.';
  }

  function make(type, seed, extra) {
    if (!GEN[type]) throw new Error('no such chart');
    const p = GEN[type](rng(seed));
    p.type = type;
    p.name = NAMES[type];
    p.prompt = prompt(p);
    p.hint = hint(p);
    return Object.assign(p, extra || {});
  }

  /** The five charts of a day, in that day's order. */
  function daily(day) {
    if (!validDay(day)) throw new Error('no such day');
    const order = shuffle(rng(`eyeball/${VERSION}/${day}/order`), TYPES);
    return order.map((type, index) => make(type, `eyeball/${VERSION}/${day}/${index}/${type}`, { day, index }));
  }
  /** One chart of a kind, from any seed (practice). */
  function practice(type, seed) { return make(type, `eyeball/${VERSION}/practice/${type}/${seed}`, { practice: true }); }

  /* ------------------------------------------------------------------ *
   * Answers and scores
   * ------------------------------------------------------------------ */

  /** A number a chart will take as an answer, or null. */
  function cleanAnswer(p, v) {
    if (typeof v !== 'number' || !Number.isFinite(v)) return null;
    if (v < p.min || v > p.max) return null;
    // Snapped to the slider's steps, as exact numbers (0.62, never 0.6200000000000001).
    const k = Math.round(v / p.step);
    return zero(p.step >= 1 ? k * p.step : p.step === 0.5 ? k / 2 : k / 100);
  }

  /** 0 to 100 for one answer. */
  function score(p, guess) {
    const g = cleanAnswer(p, guess);
    if (g === null) return 0;
    const t = p.truth;
    const e = Math.abs(g - t);
    let s;
    if (p.type === 'link') s = e <= 0.03 ? 100 : 100 * (1 - (e - 0.03) / 0.5);
    else if (p.type === 'mean') s = e <= 1 ? 100 : 100 * (1 - (e - 1) / 20);
    else if (p.type === 'share') s = e <= 1 ? 100 : 100 * (1 - (e - 1) / 24);
    else if (p.type === 'trend') s = e <= 1.5 ? 100 : 100 * (1 - (e - 1.5) / 25);
    else {
      // Within about 3% is a bullseye; past that the score falls with how
      // many times over or under the guess is, measured from the band's edge
      // (so one dot past the band costs one dot's worth, not a cliff).
      const tol = Math.max(1, Math.round(t * 0.03));
      if (e <= tol) s = 100;
      else {
        const edge = g > t ? g - tol : g + tol;
        s = 100 * (1 - ((edge > t ? edge / t : t / edge) - 1) / 0.8);
      }
    }
    return clamp(Math.round(s), 0, 100);
  }
  /** A day's answers, scored: { scores, total }, or null if they are not a day's five answers. */
  function scoreDay(day, answers) {
    if (!validDay(day) || !Array.isArray(answers) || answers.length !== ROUNDS) return null;
    const ps = daily(day);
    const scores = [];
    for (let i = 0; i < ROUNDS; i++) {
      if (cleanAnswer(ps[i], answers[i]) === null) return null;
      scores.push(score(ps[i], answers[i]));
    }
    return { scores, total: scores.reduce((a, b) => a + b, 0) };
  }

  function grade(s) { return s >= 97 ? 'Bullseye' : s >= 85 ? 'Sharp' : s >= 65 ? 'Near' : s >= 35 ? 'Wide' : 'Miss'; }
  function title(total) { return total >= 470 ? 'Eagle eye' : total >= 420 ? 'Sharp eye' : total >= 350 ? 'Good eye' : total >= 250 ? 'Fair eye' : 'Squinting'; }
  // A square says the same as the grade: green for Sharp or better, yellow
  // for Near, orange for Wide, white for a Miss.
  function square(s) { return s >= 85 ? '\u{1F7E9}' : s >= 65 ? '\u{1F7E8}' : s >= 35 ? '\u{1F7E7}' : '\u2B1C'; }

  const signed = (v, d) => `${v > 0 ? '+' : v < 0 ? '\u2212' : ''}${Math.abs(v).toFixed(d)}`;
  const tidy = (v) => (Number.isInteger(v) ? String(v) : v.toFixed(1));
  /** A value in the chart's own words: "r = +0.62" (short: "+0.62"), "41%", "137". */
  function say(p, v, short) {
    if (p.type === 'link') return short ? signed(v, 2) : `r = ${signed(v, 2)}`;
    if (p.type === 'share') return `${tidy(v)}%`;
    if (p.type === 'count') return String(Math.round(v));
    return tidy(v);
  }
  function linkWords(r) {
    const m = Math.abs(r);
    if (m < 0.1) return 'no real link';
    const how = m < 0.3 ? 'weak' : m < 0.6 ? 'moderate' : m < 0.85 ? 'strong' : 'very strong';
    return `${how}, ${r > 0 ? 'rising' : 'falling'}`;
  }

  /** One true line about the chart, shown with the answer. */
  function insight(p, guess) {
    const t = p.truth;
    if (p.type === 'link') {
      if (Math.abs(t) < 0.1) return `r = ${signed(t, 2)}: as good as no straight-line link at all.`;
      const share = Math.round(t * t * 100);
      return `r = ${signed(t, 2)} is a ${linkWords(t)} link. Squared, it says x accounts for about ${share}% of the spread in y.`;
    }
    if (p.type === 'mean') {
      const d = t - p.median;
      if (d >= 3) return `The tail on the right drags the average (${tidy(t)}) above the middle dot (${tidy(p.median)}).`;
      if (d <= -3) return `The tail on the left drags the average (${tidy(t)}) below the middle dot (${tidy(p.median)}).`;
      return `Evenly weighted: the average (${tidy(t)}) and the middle dot (${tidy(p.median)}) nearly agree.`;
    }
    if (p.type === 'share') {
      if (p.variant === 'pie') return `The slice was ${tidy(t)}% of the circle. For scale, a quarter of a circle is a square corner.`;
      if (p.variant === 'bars') return `Coral stood ${tidy(t)}% as tall as gray.`;
      return `${p.k} of ${p.n} dots were coral: ${tidy(t)}%.`;
    }
    if (p.type === 'trend') {
      const per = Math.abs(p.slope) < 0.05 ? 'is all but flat' : `${p.slope > 0 ? 'climbs' : 'falls'} about ${tidy(round1(Math.abs(p.slope) * 10))} for every ten across`;
      return `The best-fit line ${per}, and meets the edge at ${tidy(t)}.`;
    }
    const g = cleanAnswer(p, guess);
    if (g === null || g === t) return `There were ${t}.`;
    const off = Math.round(Math.abs(g - t) / t * 100);
    return off < 1 ? `There were ${t}.` : `There were ${t}. You were ${off}% ${g > t ? 'over' : 'under'}.`;
  }

  const SITE = 'https://challenge.strongtechnicalconsulting.com/eyeball/';
  function shareText(day, scores, total, streak) {
    const lines = [`Eyeball #${day} \u00B7 ${total}/500`, scores.map(square).join('')];
    if (streak >= 2) lines.push(`${streak}-day streak`);
    lines.push(SITE);
    return lines.join('\n');
  }

  /* ------------------------------------------------------------------ *
   * A player's own record (kept on their phone)
   *
   * A game: { day, total, at, onDay, rounds: [{ type, variant, a, t, s, x }] }
   * a = answer, t = truth, s = score; x = the middle dot (mean) or which
   * way the line runs (trend: 1 or -1).
   * ------------------------------------------------------------------ */

  /** The round as it is kept. */
  function keep(p, answer) {
    const r = { type: p.type, a: cleanAnswer(p, answer), t: p.truth, s: score(p, answer) };
    if (p.variant) r.variant = p.variant;
    if (p.type === 'mean') r.x = p.median;
    if (p.type === 'trend') r.x = p.slope >= 0 ? 1 : -1;
    return r;
  }

  /** Streaks from the day numbers played on their own day. `today` may not be played yet. */
  function streaks(days, today) {
    const set = new Set(days.filter(validDay));
    let best = 0, run = 0;
    const sorted = Array.from(set).sort((a, b) => a - b);
    for (let i = 0; i < sorted.length; i++) {
      run = i && sorted[i] === sorted[i - 1] + 1 ? run + 1 : 1;
      if (run > best) best = run;
    }
    let current = 0;
    let d = set.has(today) ? today : today - 1; // today's game still to come does not break it
    while (set.has(d)) { current++; d--; }
    return { current, best };
  }

  /** What the rounds say about a player's eye, kind by kind. */
  function profile(rounds) {
    const out = {};
    for (const type of TYPES) {
      const mine = rounds.filter((r) => r && r.type === type && typeof r.a === 'number' && typeof r.t === 'number' && typeof r.s === 'number');
      const n = mine.length;
      if (!n) { out[type] = { n: 0, avg: null, line: 'Not played yet.' }; continue; }
      const avg = Math.round(mean(mine.map((r) => r.s)));
      const miss = mean(mine.map((r) => Math.abs(r.a - r.t)));
      let line;
      if (type === 'link') {
        const d = mean(mine.map((r) => Math.abs(r.a) - Math.abs(r.t)));
        line = d > 0.05 ? `You read links ${d.toFixed(2)} stronger than they are.` : d < -0.05 ? `You read links ${Math.abs(d).toFixed(2)} weaker than they are.` : 'Your read on links runs level.';
      } else if (type === 'mean') {
        const skewed = mine.filter((r) => typeof r.x === 'number' && Math.abs(r.t - r.x) >= 3).map((r) => (r.t > r.x ? 1 : -1) * (r.a - r.t));
        const pulled = skewed.length ? mean(skewed) : 0;
        line = pulled < -2 ? 'You undersell the tail: your average sits too near the pile.' : pulled > 2 ? 'You oversell the tail: your average lands past the real one.' : `Off by ${miss.toFixed(1)} on a typical try.`;
      } else if (type === 'share') {
        const d = mean(mine.map((r) => r.a - r.t));
        line = d > 2 ? `You guess shares ${d.toFixed(0)} points high.` : d < -2 ? `You guess shares ${Math.abs(d).toFixed(0)} points low.` : 'Your shares run level.';
      } else if (type === 'trend') {
        const along = mine.filter((r) => r.x === 1 || r.x === -1).map((r) => r.x * (r.a - r.t));
        const d = along.length ? mean(along) : 0;
        line = d < -2 ? 'You stop short: trends carry further than you think.' : d > 2 ? 'You overshoot: trends carry less far than you think.' : `Off by ${miss.toFixed(1)} on a typical try.`;
      } else {
        const d = mean(mine.map((r) => r.a / r.t - 1));
        line = d > 0.05 ? `You count ${Math.round(d * 100)}% high.` : d < -0.05 ? `You count ${Math.round(-d * 100)}% low.` : 'Your counts run level.';
      }
      out[type] = { n, avg, line };
    }
    return out;
  }

  /* ------------------------------------------------------------------ *
   * Names and codes people type
   * ------------------------------------------------------------------ */

  const NAME_MAX = 16;      // a player
  const CREW_NAME_MAX = 24; // a crew
  /** A name for a board: letters (with their accents and marks), digits,
   *  spaces, ' and - only - so never a link or an address - 1 to 16 long
   *  (24 for a crew's name), with a letter in it and at most four digits
   *  (so never a phone number). */
  function cleanName(v, max) {
    if (typeof v !== 'string') return null;
    const most = max === CREW_NAME_MAX ? CREW_NAME_MAX : NAME_MAX;
    const s = v.normalize('NFC').replace(/\s+/g, ' ').trim();
    if (!s || Array.from(s).length > most || s.length > most * 3) return null;
    if (!/^[\p{L}\p{M}\p{N} '\u2019-]+$/u.test(s) || !/\p{L}/u.test(s)) return null;
    return (s.match(/\p{N}/gu) || []).length > 4 ? null : s;
  }
  const CODE = /^[a-hjkmnp-z2-9]{10}$/; // no 0 o 1 i l
  function cleanCode(v) {
    const s = typeof v === 'string' ? v.trim().toLowerCase().replace(/[\s-]+/g, '') : '';
    return CODE.test(s) ? s : null;
  }

  /* ------------------------------------------------------------------ *
   * What a phone can be asked
   * ------------------------------------------------------------------ */

  function device(env) {
    const ua = String((env && env.ua) || '');
    const touch = Number((env && env.maxTouchPoints) || 0);
    const ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && touch > 1);
    const kind = ios ? 'ios' : /Android/.test(ua) ? 'android' : 'desktop';
    // A link opened inside another app's own browser cannot add to the Home Screen.
    const inApp = /FBAN|FBAV|Instagram|LinkedInApp|Line\/|Twitter|GSA\//.test(ua);
    return { kind, standalone: Boolean(env && env.standalone), inApp };
  }
  /** Where alerts stand on this phone, as one word the page can act on:
   *    on            subscribed here
   *    off           could be turned on right now
   *    install       an iPhone that is not on the Home Screen yet (it only allows alerts from there)
   *    blocked       notifications were refused for this site
   *    unsupported   this browser cannot do web push at all */
  function alertState(env) {
    const d = device(env);
    if (env.subscribed && env.permission === 'granted') return 'on';
    if (d.kind === 'ios' && !d.standalone) return 'install';
    if (!env.hasServiceWorker || !env.hasPush || !env.hasNotification) return 'unsupported';
    if (env.permission === 'denied') return 'blocked';
    return 'off';
  }
  function keyBytes(b64url) {
    const s = String(b64url || '').replace(/-/g, '+').replace(/_/g, '/');
    const pad = s + '='.repeat((4 - (s.length % 4)) % 4);
    const bin = typeof atob === 'function' ? atob(pad) : Buffer.from(pad, 'base64').toString('binary');
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  /** "8 AM" for an hour of the day. */
  function hourText(h) { return `${h % 12 === 0 ? 12 : h % 12} ${h < 12 ? 'AM' : 'PM'}`; }

  return {
    device, alertState, keyBytes, hourText,
    VERSION, LAUNCH, TYPES, ROUNDS, NAMES, GLANCE_S, EDGE, SITE,
    dayNumber, dateOfDay, localYmd, zoned, validDay,
    hash32, rng, bell, shuffle, pick,
    mean, median, pearson, fitLine,
    make, daily, practice, prompt, hint,
    cleanAnswer, score, scoreDay, grade, title, square, say, linkWords, insight, shareText,
    keep, streaks, profile, cleanName, cleanCode, NAME_MAX, CREW_NAME_MAX,
  };
}));
