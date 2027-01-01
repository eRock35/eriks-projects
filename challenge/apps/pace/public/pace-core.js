// Pace's rules, in one file that runs three times: in the page, in
// the server and in the tests. See ../CLAUDE.md.
//
// NO CLOCK AND NO DICE HERE: `now` and `today` are handed in, so the same
// year always gives the same answer (tested by reading this source).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.PaceCore = factory();
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const DAY = 86400000;
  const LIMITS = { title: 60, what: 24, max: 99999999, keepDays: 500, minYear: 2000, maxYear: 2100 };
  const CURS = ['$', '£', '€', ''];
  const MONTHS = ['m01', 'm02', 'm03', 'm04', 'm05', 'm06', 'm07', 'm08', 'm09', 'm10', 'm11', 'm12'];
  const NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

  /** An error the app means: its words may be shown. */
  function fail(status, message, extra) {
    return Object.assign(new Error(message), { status, expose: true }, extra || {});
  }
  const own = (o, k) => Object.prototype.hasOwnProperty.call(o || {}, k);

  /* ---------------------------------------------------------------- *
   * Text: the business's name and what is being counted.
   * ---------------------------------------------------------------- */
  function tidy(v) {
    let s = typeof v === 'string' ? v : '';
    try { s = s.normalize('NFKC'); } catch (e) { /* keep as typed */ }
    // Control characters, zero-width characters and direction overrides.
    s = s.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, ' ');
    return s.replace(/\s+/g, ' ').trim();
  }
  function refuse(v, max, what) {
    const s = tidy(v);
    if (s.length > max) throw fail(400, `Keep ${what} to ${max} characters.`);
    if (/[<>]/.test(s)) throw fail(400, `No < or > in ${what}.`);
    if (/@/.test(s)) throw fail(400, `No email addresses - ${what} is all this needs.`);
    if (/(https?:|www\.|:\/\/)/i.test(s) || /\b[a-z0-9-]+\.(com|net|org|io|co|uk|app|me)\b/i.test(s)) throw fail(400, `No links in ${what}.`);
    if (/\d(?:[\s().-]*\d){6,}/.test(s)) throw fail(400, `No phone or card numbers - ${what} is all this needs.`);
    return s;
  }
  const cleanTitle = (v) => refuse(v, LIMITS.title, 'the name');
  const cleanWhat = (v) => refuse(v, LIMITS.what, 'what you are counting');

  /* ---------------------------------------------------------------- *
   * Ids and the link
   * ---------------------------------------------------------------- */
  const isListId = (s) => typeof s === 'string' && /^[A-Za-z0-9_-]{16}$/.test(s);
  const isKey = (s) => typeof s === 'string' && /^[A-Za-z0-9_-]{22}$/.test(s);
  /** A month is one of twelve fixed keys: safe inside a document. */
  const isMonth = (s) => typeof s === 'string' && MONTHS.includes(s);
  /** "<list id>.<key>", as the link's #fragment carries it. */
  function parseLink(s) {
    const m = /^([A-Za-z0-9_-]{16})\.([A-Za-z0-9_-]{22})$/.exec(typeof s === 'string' ? s : '');
    return m ? { id: m[1], key: m[2] } : null;
  }

  /* ---------------------------------------------------------------- *
   * Amounts: whole units, so nothing ever meets a fraction. A month
   * can be 0 (a closed month is a month). What is typed is read by its
   * shape; cents are rounded away.
   * ---------------------------------------------------------------- */
  const isAmt = (n) => typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= LIMITS.max;
  /** "12400", "12,400", "$12,400.50", "12 400" -> whole units, or null. */
  function parseAmt(v) {
    const s = tidy(typeof v === 'number' ? String(v) : v).replace(/^[$£€]\s?/, '');
    const m = /^(\d{1,3}(?:[, ]\d{3})+|\d{1,8})(?:\.(\d{1,2}))?$/.exec(s);
    if (!m) return null;
    const cents = m[2] ? Number(m[2].length === 1 ? `${m[2]}0` : m[2]) : 0;
    const n = Number(m[1].replace(/[, ]/g, '')) + (cents >= 50 ? 1 : 0);
    return isAmt(n) ? n : null;
  }
  const curOf = (doc) => (doc && CURS.includes(doc.cur) ? doc.cur : '$');
  function show(n, cur) {
    const v = Math.round(Number(n) || 0);
    const digits = String(Math.abs(v)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    return `${v < 0 ? '-' : ''}${cur === undefined ? '' : cur}${digits}`;
  }
  /** A goal is for the whole year: up to twelve full months. 0 is "none". */
  const isGoal = (n) => typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= LIMITS.max * 12;
  const goalOf = (doc) => (doc && isGoal(doc.goal) ? doc.goal : 0);
  const isYear = (n) => typeof n === 'number' && Number.isInteger(n) && n >= LIMITS.minYear && n <= LIMITS.maxYear;
  const yearOf = (doc) => (doc && isYear(doc.year) ? doc.year : 0);
  const whatOf = (doc) => tidy(doc && doc.what).slice(0, LIMITS.what) || 'Sales';
  /** Twelve numbers from one of the two years, null where nothing is in. */
  function monthsOf(doc, field) {
    const src = doc && doc[field] && typeof doc[field] === 'object' && !Array.isArray(doc[field]) ? doc[field] : {};
    return MONTHS.map((m) => (own(src, m) && isAmt(src[m]) ? src[m] : null));
  }

  /** `total` shared out by `weights` in whole units that add up to
   *  exactly `total`: each share rounded down, then the units left over
   *  go to the largest remainders (earliest first on a tie). Done in
   *  whole-number arithmetic, so a large year loses nothing. */
  function split(total, weights) {
    const w = weights.map((x) => (isAmt(x) ? x : 0));
    const sum = w.reduce((s, x) => s + x, 0);
    if (!(total > 0) || !sum) return w.map(() => 0);
    const T = BigInt(total), S = BigInt(sum);
    const parts = w.map((x, i) => { const p = T * BigInt(x); return { i, q: p / S, r: p % S }; });
    let left = Number(T - parts.reduce((s, p) => s + p.q, 0n));
    const order = parts.slice().sort((a, b) => (a.r === b.r ? a.i - b.i : a.r > b.r ? -1 : 1));
    const out = parts.map((p) => Number(p.q));
    for (const p of order) { if (left <= 0) break; if (p.r > 0n) { out[p.i] += 1; left -= 1; } }
    return out;
  }

  /** What a new year on a link may take from the page: its name, sign,
   *  what is counted, the year, the goal and the two sets of months.
   *  Nothing else posted is read. */
  function cleanList(b) {
    const src = b && typeof b === 'object' ? b : {};
    const bad = () => fail(400, 'That could not be read.');
    const title = cleanTitle(src.title) || 'My business';
    const what = cleanWhat(src.what) || 'Sales';
    if (src.cur !== undefined && !CURS.includes(src.cur)) throw bad();
    if (!isYear(src.year)) throw bad();
    if (src.goal !== undefined && !isGoal(src.goal)) throw bad();
    const out = { title, what, cur: curOf(src), year: src.year, goal: goalOf(src), last: {}, act: {} };
    for (const field of ['last', 'act']) {
      const given = src[field] === undefined ? {} : src[field];
      if (!given || typeof given !== 'object' || Array.isArray(given)) throw bad();
      for (const m of Object.keys(given)) {
        if (!isMonth(m) || !isAmt(given[m])) throw bad();
        out[field][m] = given[m];
      }
    }
    return out;
  }

  /** One door for every change. Answers {set, del}: dotted keys to write
   *  and to remove. The same thing twice writes nothing. */
  function act(doc, action) {
    const a = action && typeof action === 'object' ? action : {};
    const none = { set: {}, del: [] };
    const d = doc || {};
    if (a.t === 'month') {
      // One month of one of the two years: an amount, or null to take it out.
      const field = a.of === 'last' ? 'last' : a.of === 'act' ? 'act' : null;
      if (!field || !isMonth(a.m)) throw fail(400, 'That could not be saved.');
      const had = monthsOf(d, field)[MONTHS.indexOf(a.m)];
      if (a.amt === null) return had === null ? none : { set: {}, del: [`${field}.${a.m}`] };
      if (!isAmt(a.amt)) throw fail(400, 'An amount is a whole number, up to 99,999,999.');
      return had === a.amt ? none : { set: { [`${field}.${a.m}`]: a.amt }, del: [] };
    }
    if (a.t === 'lastall') {
      // All twelve months of last year at once (pasted from a spreadsheet).
      if (!Array.isArray(a.amts) || a.amts.length !== 12 || !a.amts.every(isAmt)) throw fail(400, 'Twelve amounts, January to December.');
      const had = monthsOf(d, 'last');
      const set = {};
      a.amts.forEach((n, i) => { if (had[i] !== n) set[`last.${MONTHS[i]}`] = n; });
      return { set, del: [] };
    }
    if (a.t === 'goal') {
      if (!isGoal(a.amt)) throw fail(400, 'A goal is a whole number for the year, or 0 for none.');
      return a.amt === goalOf(d) ? none : { set: { goal: a.amt }, del: [] };
    }
    if (a.t === 'details') {
      const set = {};
      const t = cleanTitle(a.title) || 'My business';
      if (t !== d.title) set.title = t;
      const w = cleanWhat(a.what) || 'Sales';
      if (w !== d.what) set.what = w;
      if (a.cur !== undefined) {
        if (!CURS.includes(a.cur)) throw fail(400, 'Pick one of the signs.');
        if (a.cur !== d.cur) set.cur = a.cur;
      }
      if (a.year !== undefined) {
        if (!isYear(a.year)) throw fail(400, `A year from ${LIMITS.minYear} to ${LIMITS.maxYear}.`);
        if (a.year !== d.year) set.year = a.year;
      }
      return { set, del: [] };
    }
    if (a.t === 'roll') {
      // The year turns: what came in this year becomes "last year", the
      // months and the goal are cleared, and the year moves on by one.
      // `from` is the year being closed, so the same tap twice rolls once.
      const y = yearOf(d);
      if (!isYear(a.from)) throw fail(400, 'That could not be saved.');
      if (a.from !== y) return none;
      if (y + 1 > LIMITS.maxYear) throw fail(400, 'That is as far as this goes.');
      const now = monthsOf(d, 'act');
      if (now.every((n) => n === null)) throw fail(400, 'Nothing is in for this year yet, so there is nothing to carry over.');
      const set = { year: y + 1 };
      const del = [];
      if (goalOf(d)) set.goal = 0;
      const had = monthsOf(d, 'last');
      now.forEach((n, i) => {
        if (n === null) { if (had[i] !== null) del.push(`last.${MONTHS[i]}`); } else {
          if (had[i] !== n) set[`last.${MONTHS[i]}`] = n;
          del.push(`act.${MONTHS[i]}`);
        }
      });
      return { set, del };
    }
    throw fail(400, 'That is not something this can do.');
  }

  const changed = (c) => Boolean(c && (Object.keys(c.set || {}).length || (c.del || []).length));
  /** The document with a change written into it (a copy). */
  function patch(doc, c) {
    const next = JSON.parse(JSON.stringify(doc));
    for (const [key, v] of Object.entries((c && c.set) || {})) {
      const parts = key.split('.');
      let at = next;
      for (const p of parts.slice(0, -1)) { if (!at[p] || typeof at[p] !== 'object') at[p] = {}; at = at[p]; }
      at[parts[parts.length - 1]] = JSON.parse(JSON.stringify(v));
    }
    for (const key of (c && c.del) || []) {
      const parts = key.split('.');
      let at = next;
      let ok = true;
      for (const p of parts.slice(0, -1)) { if (!at[p] || typeof at[p] !== 'object') { ok = false; break; } at = at[p]; }
      if (ok) delete at[parts[parts.length - 1]];
    }
    return next;
  }

  /** What the page is sent: the year, never its link key or anything
   *  else the document holds. `t` is the version, for `?since=`. */
  function view(doc) {
    const pick = (field) => { const o = {}; monthsOf(doc, field).forEach((n, i) => { if (n !== null) o[MONTHS[i]] = n; }); return o; };
    return {
      id: isListId(doc.id) ? doc.id : '',
      title: tidy(doc.title).slice(0, LIMITS.title) || 'My business',
      what: whatOf(doc),
      cur: curOf(doc),
      year: yearOf(doc),
      goal: goalOf(doc),
      t: String(Number(doc.v) || 0),
      last: pick('last'),
      act: pick('act'),
    };
  }
  /** Past its keep-by day: 500 days after the last change. */
  function expired(doc, now) {
    const t = Date.parse(doc && doc.updatedAt);
    return !Number.isFinite(t) || now - t > LIMITS.keepDays * DAY;
  }

  /* ---------------------------------------------------------------- *
   * Where the year stands. Nothing here is stored.
   *
   * THE SHAPE is last year's twelve months, when all twelve are in and
   * they add up to something; otherwise every month weighs the same.
   * The goal is shared out by the shape. "Against plan" compares only
   * the months that are in with their own shares.
   * ---------------------------------------------------------------- */
  const sumOf = (list) => list.reduce((s, n) => s + (n || 0), 0);
  function plan(v, today) {
    const year = yearOf(v);
    const last = monthsOf(v, 'last');
    const got = monthsOf(v, 'act');
    const goal = goalOf(v);
    const lastN = last.filter((n) => n !== null).length;
    const lastTotal = sumOf(last);
    const shaped = lastN === 12 && lastTotal > 0;
    const weights = shaped ? last : MONTHS.map(() => 1);
    const sumW = sumOf(weights);
    const shares = goal ? split(goal, weights) : MONTHS.map(() => 0);
    const inIdx = []; const outIdx = [];
    got.forEach((n, i) => (n === null ? outIdx : inIdx).push(i));
    const ytd = sumOf(got);
    const planYtd = inIdx.reduce((s, i) => s + shares[i], 0);
    const wIn = inIdx.reduce((s, i) => s + weights[i], 0);
    // What the months still to come must bring, shared by their own shape.
    const left = Math.max(0, goal - ytd);
    const needW = MONTHS.map((m, i) => (got[i] === null ? weights[i] : 0));
    const need = goal && outIdx.length ? (sumOf(needW) ? split(left, needW) : split(left, MONTHS.map((m, i) => (got[i] === null ? 1 : 0)))) : MONTHS.map(() => 0);
    // Last year's same months, when every one of them is in.
    const sameOk = inIdx.length > 0 && inIdx.every((i) => last[i] !== null);
    const lastSame = sameOk ? inIdx.reduce((s, i) => s + last[i], 0) : null;
    // Months of this year that are over and not in yet.
    const t = /^(\d{4})-(\d{2})-\d{2}$/.exec(typeof today === 'string' ? today : '');
    const ty = t ? Number(t[1]) : 0; const tm = t ? Number(t[2]) : 0;
    const due = !year || !ty ? [] : outIdx.filter((i) => year < ty || (year === ty && i + 1 < tm));
    const diff = ytd - planYtd;
    const reached = goal > 0 && ytd >= goal;
    const n = inIdx.length;
    const state = !goal ? 'none' : reached ? 'reached' : !n ? 'start' : n === 12 ? 'missed' : diff > 0 ? 'ahead' : diff < 0 ? 'behind' : 'on';
    // "At this pace": the months in, scaled up by how much of the year's
    // shape they cover. Only a sum, and only as good as the shape.
    const pace = n > 0 && n < 12 && wIn > 0 ? Math.round((ytd / wIn) * sumW) : null;
    let best = -1; let worst = -1;
    if (lastN) last.forEach((x, i) => { if (x === null) return; if (best < 0 || x > last[best]) best = i; if (worst < 0 || x < last[worst]) worst = i; });
    const top3 = shaped ? sumOf(last.slice().sort((a, b) => b - a).slice(0, 3)) : 0;
    const rows = MONTHS.map((m, i) => ({
      m, i, name: NAMES[i], last: last[i], act: got[i], plan: shares[i],
      diff: got[i] === null || !goal ? null : got[i] - shares[i],
      need: got[i] === null && goal ? need[i] : null,
      // Tenths of a percent of last year, for the bars.
      share: shaped ? Math.round((last[i] * 1000) / lastTotal) : 0,
      bar: lastN && last[i] !== null && last[best] > 0 ? Math.round((last[i] * 100) / last[best]) : 0,
      due: due.includes(i),
    }));
    return {
      year, lastYear: year ? year - 1 : 0, cur: curOf(v), what: whatOf(v), goal, rows,
      lastN, lastTotal, shaped, best, worst,
      top3, top3Pct: shaped ? Math.round((top3 * 100) / lastTotal) : 0,
      h1: sumOf(last.slice(0, 6)), h2: sumOf(last.slice(6)),
      n, ytd, planYtd, diff, left, reached, state, pace,
      lastSame, vsLast: lastSame ? Math.round(((ytd - lastSame) * 1000) / lastSame) / 10 : null,
      growth: goal && shaped ? Math.round(((goal - lastTotal) * 1000) / lastTotal) / 10 : null,
      due: due.map((i) => NAMES[i]),
      next: outIdx.length ? outIdx[0] : -1,
      toGo: outIdx.length,
    };
  }
  /** "+4.2%", "-3%", "0%". */
  const pct = (n) => `${n > 0 ? '+' : ''}${n}%`;
  /** Last year's total with a percentage on top, as a whole goal. */
  function goalFrom(total, percent) {
    const p = Math.round(Number(percent) * 10);
    if (!isAmt(total) || !Number.isFinite(p) || p < -900 || p > 9000) return null;
    const g = Number((BigInt(total) * BigInt(1000 + p) + 500n) / 1000n);
    return isGoal(g) && g > 0 ? g : null;
  }

  /* ---------------------------------------------------------------- *
   * The spreadsheet
   * ---------------------------------------------------------------- */
  /** One cell: quoted when it must be, and a cell that would start a
   *  formula in a spreadsheet gets a leading apostrophe. */
  function cell(v) {
    let s = String(v == null ? '' : v);
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  }
  /** The year as a spreadsheet: a row a month and a total. Numbers are
   *  plain digits (a minus sign where one belongs), never quoted text. */
  function csv(v, today) {
    const p = plan(v, today);
    const num = (n) => (n === null ? '' : String(n));
    const lines = [[cell(`${p.what}: month`), p.lastYear || 'Last year', 'Share of last year %', `Plan ${p.year || ''}`.trim(), `Actual ${p.year || ''}`.trim(), 'Against plan', 'Still needed'].join(',')];
    for (const r of p.rows) {
      lines.push([r.name, num(r.last), p.shaped ? (r.share / 10).toFixed(1) : '', p.goal ? r.plan : '', num(r.act), num(r.diff), num(r.need)].join(','));
    }
    lines.push(['Total', p.lastN ? p.lastTotal : '', p.shaped ? '100.0' : '', p.goal || '', p.n ? p.ytd : '', p.goal && p.n ? p.diff : '', p.goal ? p.left : ''].join(','));
    return `${lines.join('\r\n')}\r\n`;
  }

  return {
    LIMITS, CURS, MONTHS, NAMES, DAY,
    fail, own, tidy, refuse, cleanTitle, cleanWhat,
    isListId, isKey, isMonth, parseLink,
    isAmt, isGoal, isYear, parseAmt, show, curOf, goalOf, yearOf, whatOf, monthsOf, split,
    cleanList, act, changed, patch, view, expired, plan, pct, goalFrom, cell, csv,
  };
}));
