// Odo's rules, in one file that runs three times: in the page, in the
// server and in the tests. See ../CLAUDE.md.
//
// NO CLOCK AND NO DICE HERE: `now`, today and every id are handed in, so
// the same log and the same tap always give the same answer (tested by
// reading this source).
//
// EVERY DISTANCE IS A WHOLE NUMBER OF TENTHS (12.4 miles is 124) and the
// rate is a whole number of tenths of a cent, so no sum here ever meets a
// floating-point fraction.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.OdoCore = factory();
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const DAY = 86400000;
  const LIMITS = { trips: 1500, routes: 30, place: 40, note: 60, title: 60, tenths: 99999, rate: 5000, backDays: 800, keepDays: 400 };

  /** An error the app means: its words may be shown. */
  function fail(status, message, extra) {
    return Object.assign(new Error(message), { status, expose: true }, extra || {});
  }
  const own = (o, k) => Object.prototype.hasOwnProperty.call(o || {}, k);

  /* ---------------------------------------------------------------- *
   * Text. Free text is a place ("Shop", "Wholesaler", a client's name),
   * a short note and the log's name. Anything that looks like a way to
   * reach a person, or like markup, is refused with a reason - never
   * quietly changed.
   * ---------------------------------------------------------------- */
  function tidy(v) {
    let s = typeof v === 'string' ? v : '';
    try { s = s.normalize('NFKC'); } catch (e) { /* keep as typed */ }
    // Control characters, zero-width characters and direction overrides.
    s = s.replace(/[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁠-⁩﻿]/g, ' ');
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
  const cleanPlace = (v) => refuse(v, LIMITS.place, 'a place');
  const cleanNote = (v) => refuse(v, LIMITS.note, 'the note');
  const cleanTitle = (v) => refuse(v, LIMITS.title, 'the log’s name');

  /* ---------------------------------------------------------------- *
   * Days. A day is 'YYYY-MM-DD'; nothing here knows what today is.
   * ---------------------------------------------------------------- */
  function isDay(s) {
    if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
    const t = Date.parse(`${s}T00:00:00Z`);
    return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === s;
  }
  const dayNum = (s) => Math.round(Date.parse(`${s}T00:00:00Z`) / DAY);
  /** Whole days from today to the day (negative once it has passed). */
  const daysTo = (when, today) => (isDay(when) && isDay(today) ? dayNum(when) - dayNum(today) : null);
  /** The day of a trip: any real day from about two years back to tomorrow
   *  (tomorrow, because "today" is the server's and yours may be ahead). */
  function cleanDay(v, today) {
    if (!isDay(v)) throw fail(400, 'Pick the day of the trip.');
    const n = daysTo(v, today);
    if (n > 1) throw fail(400, 'That day hasn’t happened yet.');
    if (n < -LIMITS.backDays) throw fail(400, 'That is too long ago for this log.');
    return v;
  }
  const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const MON = MONTHS.map((m) => m.slice(0, 3));
  const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  function dayWords(s) {
    if (!isDay(s)) return '';
    const d = new Date(`${s}T00:00:00Z`);
    return `${WEEKDAYS[d.getUTCDay()]} ${MON[d.getUTCMonth()]} ${d.getUTCDate()}`;
  }

  /* ---------------------------------------------------------------- *
   * Distance, units, money
   * ---------------------------------------------------------------- */
  const UNITS = [{ id: 'mi', label: 'Miles', one: 'mile', many: 'miles' }, { id: 'km', label: 'Kilometres', one: 'km', many: 'km' }];
  const unitOf = (id) => UNITS.find((u) => u.id === id) || UNITS[0];
  /** Why a business trip was made. */
  const WHY = [
    { id: 'client', label: 'Client visit' },
    { id: 'site', label: 'Job site' },
    { id: 'supplies', label: 'Supplies' },
    { id: 'delivery', label: 'Delivery' },
    { id: 'bank', label: 'Bank or post' },
    { id: 'other', label: 'Other business' },
  ];
  const whyOf = (id) => WHY.find((w) => w.id === id) || null;
  function cleanTenths(v) {
    // A number and nothing else: '12' or [12] is not a distance.
    if (typeof v !== 'number' || !Number.isInteger(v) || v < 1 || v > LIMITS.tenths) throw fail(400, 'How far? From 0.1 to 9,999.9.');
    return v;
  }
  /** What someone typed ("12.4", "12,4", "12") as tenths - or null. */
  function parseDistance(s) {
    const m = /^\s*(\d{1,4})(?:[.,](\d))?\s*$/.exec(typeof s === 'string' ? s : (typeof s === 'number' ? String(s) : ''));
    if (!m) return null;
    const n = Number(m[1]) * 10 + Number(m[2] || 0);
    return n >= 1 && n <= LIMITS.tenths ? n : null;
  }
  /** Two odometer readings as tenths travelled - or null. */
  function fromOdometer(start, end) {
    const a = /^\s*(\d{1,7})(?:[.,](\d))?\s*$/.exec(String(start == null ? '' : start));
    const b = /^\s*(\d{1,7})(?:[.,](\d))?\s*$/.exec(String(end == null ? '' : end));
    if (!a || !b) return null;
    const n = (Number(b[1]) * 10 + Number(b[2] || 0)) - (Number(a[1]) * 10 + Number(a[2] || 0));
    return n >= 1 && n <= LIMITS.tenths ? n : null;
  }
  /** 124 -> "12.4"; 1240 -> "124"; 123456 -> "12,345.6". */
  function distance(tenths) {
    const whole = Math.floor(tenths / 10), frac = tenths % 10;
    const w = String(whole).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    return frac ? `${w}.${frac}` : w;
  }
  const withUnit = (tenths, unit) => `${distance(tenths)} ${tenths === 10 ? unitOf(unit).one : unitOf(unit).many}`;
  /** The rate: tenths of a cent a mile (72.5 cents is 725). 0 = none typed. */
  function cleanRate(v) {
    if (typeof v !== 'number' || !Number.isInteger(v) || v < 0 || v > LIMITS.rate) throw fail(400, 'Type the rate in cents, like 70 or 72.5 - or leave it empty.');
    return v;
  }
  /** "72.5" or "70" (cents) as tenths of a cent; '' is 0; anything else null. */
  function parseRate(s) {
    const t = typeof s === 'string' ? s.trim() : (typeof s === 'number' ? String(s) : '');
    if (t === '') return 0;
    const m = /^(\d{1,3})(?:[.,](\d))?$/.exec(t);
    if (!m) return null;
    const n = Number(m[1]) * 10 + Number(m[2] || 0);
    return n <= LIMITS.rate ? n : null;
  }
  const rateWords = (rate) => (rate % 10 ? `${Math.floor(rate / 10)}.${rate % 10}` : String(rate / 10));
  /** Tenths of a mile at tenths of a cent a mile, in whole cents (halves up). */
  const centsFor = (tenths, rate) => Math.floor((tenths * rate + 50) / 100);
  function money(cents) {
    const d = Math.floor(cents / 100), c = cents % 100;
    return `$${String(d).replace(/\B(?=(\d{3})+(?!\d))/g, ',')}.${String(c).padStart(2, '0')}`;
  }

  /* ---------------------------------------------------------------- *
   * Ids and the link
   * ---------------------------------------------------------------- */
  const isListId = (s) => typeof s === 'string' && /^[A-Za-z0-9_-]{16}$/.test(s);
  const isKey = (s) => typeof s === 'string' && /^[A-Za-z0-9_-]{22}$/.test(s);
  /** A trip's id: `t` and eight hex digits; a usual trip's: `r` and eight. */
  const isTripId = (s) => typeof s === 'string' && /^t[0-9a-f]{8}$/.test(s);
  const isRouteId = (s) => typeof s === 'string' && /^r[0-9a-f]{8}$/.test(s);
  /** "<list id>.<key>", as the link's #fragment carries it. */
  function parseLink(s) {
    const m = /^([A-Za-z0-9_-]{16})\.([A-Za-z0-9_-]{22})$/.exec(typeof s === 'string' ? s : '');
    return m ? { id: m[1], key: m[2] } : null;
  }

  /* ---------------------------------------------------------------- *
   * A usual trip: {from, to, why, tenths, rt, at}
   * A trip:       {d, from, to, why, note, tenths, rt, at}
   *
   * `tenths` is one way; `rt` = there and back, which counts double.
   * ---------------------------------------------------------------- */
  function cleanRoute(b, at) {
    const src = b && typeof b === 'object' ? b : {};
    const from = cleanPlace(src.from), to = cleanPlace(src.to);
    if (!from || !to) throw fail(400, 'Say where from and where to.');
    if (!whyOf(src.why)) throw fail(400, 'Pick what the trip was for.');
    return { from, to, why: src.why, tenths: cleanTenths(src.tenths), rt: src.rt === true, at: Number(at) || 0 };
  }
  function cleanTrip(b, at, today) {
    const src = b && typeof b === 'object' ? b : {};
    const r = cleanRoute(src, at);
    return { d: cleanDay(src.d, today), from: r.from, to: r.to, why: r.why, note: cleanNote(src.note), tenths: r.tenths, rt: r.rt, at: r.at };
  }
  /** How far a trip counts for: double when it is there and back. */
  const total = (t) => (t.rt ? t.tenths * 2 : t.tenths);
  function rowsOf(src, isId, clean, max) {
    const o = src && typeof src === 'object' && !Array.isArray(src) ? src : {};
    const out = [];
    for (const id of Object.keys(o)) {
      if (!isId(id)) continue;
      try { out.push({ id, ...clean(o[id]) }); } catch (e) { /* not a row: skipped */ }
    }
    return out.slice(0, max);
  }
  /** Usual trips, in the order they were saved. */
  function routesOf(doc) {
    return rowsOf(doc && doc.routes, isRouteId, (r) => cleanRoute(r, r && r.at), LIMITS.routes).sort((a, b) => (a.at - b.at) || (a.id < b.id ? -1 : 1));
  }
  /** Every trip, newest day first (then the one logged last). A stored
   *  trip's day is trusted to be a real day, whenever it was. */
  function tripsOf(doc) {
    const clean = (t) => {
      if (!t || !isDay(t.d)) throw fail(400, 'no day');
      const r = cleanRoute(t, t.at);
      return { d: t.d, from: r.from, to: r.to, why: r.why, note: cleanNote(t.note), tenths: r.tenths, rt: r.rt, at: r.at };
    };
    return rowsOf(doc && doc.trips, isTripId, clean, LIMITS.trips).sort((a, b) => (a.d < b.d ? 1 : a.d > b.d ? -1 : (b.at - a.at) || (a.id < b.id ? 1 : -1)));
  }
  const tripLabel = (t) => `${t.from} → ${t.to}`;

  /* ---------------------------------------------------------------- *
   * A log
   * ---------------------------------------------------------------- */
  const isUnit = (v) => v === 'mi' || v === 'km';
  /** What a new log may take from the page: its name, its unit and rate,
   *  usual trips and trips. Nothing else posted is read. */
  function cleanList(b, today, now) {
    const src = b && typeof b === 'object' ? b : {};
    const title = cleanTitle(src.title) || 'Mileage log';
    const unit = src.unit === undefined ? 'mi' : src.unit;
    if (!isUnit(unit)) throw fail(400, 'Miles or kilometres?');
    const rate = src.rate === undefined ? 0 : cleanRate(src.rate);
    const obj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
    const routes = {}, trips = {};
    const rids = Object.keys(obj(src.routes)), tids = Object.keys(obj(src.trips));
    if (rids.length > LIMITS.routes) throw fail(400, `A log holds ${LIMITS.routes} usual trips.`);
    if (tids.length > LIMITS.trips) throw fail(400, `A log holds ${LIMITS.trips} trips.`);
    rids.forEach((id, i) => {
      if (!isRouteId(id)) throw fail(400, 'That log could not be read.');
      routes[id] = cleanRoute(src.routes[id], Number(src.routes[id] && src.routes[id].at) || now + i);
    });
    tids.forEach((id, i) => {
      if (!isTripId(id)) throw fail(400, 'That log could not be read.');
      trips[id] = cleanTrip(src.trips[id], Number(src.trips[id] && src.trips[id].at) || now + i, today);
    });
    return { title, unit, rate, routes, trips };
  }

  /** One door for every change. Answers {set, del}: dotted keys to write
   *  and to remove. The same thing twice writes nothing. */
  function act(doc, action, ctx) {
    const a = action && typeof action === 'object' ? action : {};
    const now = Number(ctx && ctx.now) || 0;
    const today = ctx && ctx.today;
    const none = { set: {}, del: [] };
    const same = (x, y) => JSON.stringify(x) === JSON.stringify(y);
    if (a.t === 'add') {
      if (!isTripId(a.id)) throw fail(400, 'That could not be logged.');
      const trips = tripsOf(doc);
      if (trips.some((t) => t.id === a.id)) return none; // the same tap, sent twice
      const t = cleanTrip(a.trip, now, today);
      if (trips.length >= LIMITS.trips) throw fail(400, `A log holds ${LIMITS.trips} trips. Download the spreadsheet, then start a new one.`);
      return { set: { [`trips.${a.id}`]: t }, del: [] };
    }
    if (a.t === 'edit') {
      const cur = isTripId(a.id) ? tripsOf(doc).find((t) => t.id === a.id) : null;
      if (!cur) throw fail(404, 'That trip is not in the log any more.');
      const t = cleanTrip(a.trip, cur.at, today);
      const { id: _id, ...was } = cur;
      return same(was, t) ? none : { set: { [`trips.${a.id}`]: t }, del: [] };
    }
    if (a.t === 'del') {
      if (!isTripId(a.id) || !tripsOf(doc).some((t) => t.id === a.id)) return none;
      return { set: {}, del: [`trips.${a.id}`] };
    }
    if (a.t === 'route') {
      if (!isRouteId(a.id)) throw fail(400, 'That could not be saved.');
      const routes = routesOf(doc);
      const cur = routes.find((r) => r.id === a.id);
      const r = cleanRoute(a.route, cur ? cur.at : now);
      if (cur) { const { id: _id, ...was } = cur; return same(was, r) ? none : { set: { [`routes.${a.id}`]: r }, del: [] }; }
      if (routes.length >= LIMITS.routes) throw fail(400, `A log holds ${LIMITS.routes} usual trips. Take one off first.`);
      return { set: { [`routes.${a.id}`]: r }, del: [] };
    }
    if (a.t === 'unroute') {
      if (!isRouteId(a.id) || !routesOf(doc).some((r) => r.id === a.id)) return none;
      return { set: {}, del: [`routes.${a.id}`] };
    }
    if (a.t === 'details') {
      const set = {};
      if (a.title !== undefined) { const t = cleanTitle(a.title) || 'Mileage log'; if (t !== doc.title) set.title = t; }
      if (a.unit !== undefined) { if (!isUnit(a.unit)) throw fail(400, 'Miles or kilometres?'); if (a.unit !== doc.unit) set.unit = a.unit; }
      if (a.rate !== undefined) { const r = cleanRate(a.rate); if (r !== (Number(doc.rate) || 0)) set.rate = r; }
      return { set, del: [] };
    }
    throw fail(400, 'That is not something this log can do.');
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

  /** What the page is sent: the log, never its link key or anything else
   *  the document holds. `t` is the version, for `?since=`. */
  function view(doc) {
    const routes = {}, trips = {};
    for (const r of routesOf(doc)) { const { id, ...rest } = r; routes[id] = rest; }
    for (const t of tripsOf(doc)) { const { id, ...rest } = t; trips[id] = rest; }
    const rate = Number(doc.rate);
    return {
      id: isListId(doc.id) ? doc.id : '',
      title: tidy(doc.title).slice(0, LIMITS.title) || 'Mileage log',
      unit: isUnit(doc.unit) ? doc.unit : 'mi',
      rate: Number.isInteger(rate) && rate >= 0 && rate <= LIMITS.rate ? rate : 0,
      t: String(Number(doc.v) || 0),
      routes, trips,
    };
  }
  /** Past its keep-by day: 400 days after the last change - a year's log
   *  must outlive the year. */
  function expired(doc, now) {
    const t = Date.parse(doc && doc.updatedAt);
    return !Number.isFinite(t) || now - t > LIMITS.keepDays * DAY;
  }

  /* ---------------------------------------------------------------- *
   * Where things stand. Nothing here is stored: it is worked out from the
   * log on every read.
   * ---------------------------------------------------------------- */
  /** The years the log has trips in, newest first - always with today's. */
  function yearsOf(v, today) {
    const ys = new Set([String(today).slice(0, 4)]);
    for (const t of tripsOf(v)) ys.add(t.d.slice(0, 4));
    return [...ys].sort().reverse();
  }
  function plan(v, today, year) {
    const y = /^\d{4}$/.test(String(year)) ? String(year) : String(today).slice(0, 4);
    const all = tripsOf(v);
    const trips = all.filter((t) => t.d.slice(0, 4) === y);
    const months = MONTHS.map((name, i) => ({ i, name, short: MON[i], count: 0, tenths: 0 }));
    const why = WHY.map((w) => ({ id: w.id, label: w.label, count: 0, tenths: 0 }));
    let sum = 0;
    for (const t of trips) {
      const n = total(t);
      sum += n;
      const m = months[Number(t.d.slice(5, 7)) - 1];
      m.count++; m.tenths += n;
      const w = why.find((x) => x.id === t.why);
      w.count++; w.tenths += n;
    }
    // The log, a month at a time, newest first.
    const groups = [];
    for (const t of trips) {
      const key = t.d.slice(0, 7);
      let g = groups[groups.length - 1];
      if (!g || g.key !== key) { g = { key, name: `${MONTHS[Number(key.slice(5)) - 1]} ${key.slice(0, 4)}`, trips: [], tenths: 0 }; groups.push(g); }
      g.trips.push(t); g.tenths += total(t);
    }
    const rate = v.rate || 0;
    const last = all.length ? all[0].d : '';
    const thisYear = y === String(today).slice(0, 4);
    // Days since anything was logged: the nudge that keeps a log honest.
    const quiet = last && thisYear ? Math.max(0, -daysTo(last, today)) : null;
    return {
      year: y, years: yearsOf(v, today), thisYear,
      trips, groups, months, why: why.filter((w) => w.count > 0),
      count: trips.length, tenths: sum, peak: months.reduce((m, x) => Math.max(m, x.tenths), 0),
      rate, cents: rate ? centsFor(sum, rate) : null,
      routes: routesOf(v), last, quiet,
      unit: unitOf(v.unit),
    };
  }

  /* ---------------------------------------------------------------- *
   * The words and the spreadsheet
   * ---------------------------------------------------------------- */
  function summaryText(v, today, year) {
    const p = plan(v, today, year);
    const lines = [`${v.title || 'Mileage log'}: ${p.year}`];
    if (!p.count) { lines.push('No trips logged.'); return lines.join('\n'); }
    lines.push(`${p.count} ${p.count === 1 ? 'trip' : 'trips'}, ${withUnit(p.tenths, v.unit)}`);
    if (p.cents !== null) lines.push(`At ${rateWords(p.rate)} cents a ${p.unit.one}: ${money(p.cents)}`);
    for (const w of p.why) lines.push(`${w.label}: ${withUnit(w.tenths, v.unit)} (${w.count})`);
    return lines.join('\n');
  }
  /** One cell: quoted when it must be, and never able to start a formula
   *  in a spreadsheet (a leading = + - @ gets an apostrophe). */
  function cell(s) {
    let t = String(s == null ? '' : s);
    if (/^[=+\-@\t\r]/.test(t)) t = `'${t}`;
    return /[",\n\r]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
  }
  /** The year's trips, oldest first, for an accountant. */
  function csv(v, today, year) {
    const p = plan(v, today, year);
    const u = v.unit === 'km' ? 'km' : 'miles';
    const rows = [['Date', 'From', 'To', 'Purpose', 'Note', `One way (${u})`, 'There and back', `Total (${u})`]];
    for (const t of p.trips.slice().reverse()) rows.push([t.d, t.from, t.to, whyOf(t.why).label, t.note, distance(t.tenths).replace(/,/g, ''), t.rt ? 'yes' : 'no', distance(total(t)).replace(/,/g, '')]);
    rows.push(['Total', '', '', '', '', '', '', distance(p.tenths).replace(/,/g, '')]);
    return `${rows.map((r) => r.map(cell).join(',')).join('\r\n')}\r\n`;
  }

  return {
    LIMITS, UNITS, WHY, MONTHS, DAY,
    fail, own, tidy, refuse, cleanPlace, cleanNote, cleanTitle,
    isDay, daysTo, cleanDay, dayWords,
    unitOf, whyOf, cleanTenths, parseDistance, fromOdometer, distance, withUnit,
    cleanRate, parseRate, rateWords, centsFor, money,
    isListId, isKey, isTripId, isRouteId, parseLink, isUnit,
    cleanRoute, cleanTrip, total, routesOf, tripsOf, tripLabel,
    cleanList, act, changed, patch, view, expired, yearsOf, plan, summaryText, csv, cell,
  };
}));
