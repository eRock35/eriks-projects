// Shutters' rules, in one file that runs three times: in the page, in the
// server and in the tests. See ../CLAUDE.md.
//
// NO CLOCK AND NO DICE HERE: `now`, today, the minute of the day and
// every id are handed in, so the same hours always give the same answer
// (tested by reading this source).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.ShuttersCore = factory();
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const DAY = 86400000;
  const LIMITS = { days: 40, title: 60, label: 30, back: 7, ahead: 400, look: 14, keepDays: 400 };

  /** An error the app means: its words may be shown. */
  function fail(status, message, extra) {
    return Object.assign(new Error(message), { status, expose: true }, extra || {});
  }
  const own = (o, k) => Object.prototype.hasOwnProperty.call(o || {}, k);

  /* ---------------------------------------------------------------- *
   * Text: the shop's name, and a few words beside a special day.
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
  const cleanTitle = (v) => refuse(v, LIMITS.title, 'the shop’s name');
  const cleanLabel = (v) => refuse(v === undefined || v === null ? '' : v, LIMITS.label, 'the note beside a day');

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
  const dayNumber = (s) => Math.round(Date.parse(`${s}T00:00:00Z`) / DAY);
  const addDays = (s, n) => new Date((dayNumber(s) + n) * DAY).toISOString().slice(0, 10);
  const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  function dayWords(s) {
    if (!isDay(s)) return '';
    const d = new Date(`${s}T00:00:00Z`);
    return `${WEEKDAYS[d.getUTCDay()]}, ${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}`;
  }
  const shortDay = (s) => (isDay(s) ? `${MONTHS[Number(s.slice(5, 7)) - 1].slice(0, 3)} ${Number(s.slice(8, 10))}` : '');

  const WEEK = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
  const WEEK_NAMES = { mon: 'Monday', tue: 'Tuesday', wed: 'Wednesday', thu: 'Thursday', fri: 'Friday', sat: 'Saturday', sun: 'Sunday' };
  /** Which of the seven a day is: 'mon' ... 'sun'. */
  const weekdayOf = (day) => WEEK[(new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7];
  /** "Thu, Dec 24" */
  const dayShort = (day) => `${WEEK_NAMES[weekdayOf(day)].slice(0, 3)}, ${shortDay(day)}`;

  /* ---------------------------------------------------------------- *
   * Ids and the link
   * ---------------------------------------------------------------- */
  const isListId = (s) => typeof s === 'string' && /^[A-Za-z0-9_-]{16}$/.test(s);
  const isKey = (s) => typeof s === 'string' && /^[A-Za-z0-9_-]{22}$/.test(s);
  /** A special day's id is `d` and the day's eight digits: d20261224. It
   *  is safe as a key inside a document, which a day with dashes is not. */
  const isDayId = (s) => typeof s === 'string' && /^d\d{8}$/.test(s) && isDay(dayOfId(s));
  function dayOfId(id) { return typeof id === 'string' ? `${id.slice(1, 5)}-${id.slice(5, 7)}-${id.slice(7, 9)}` : ''; }
  const idOfDay = (day) => `d${day.replace(/-/g, '')}`;
  /** "<list id>.<key>", as the link's #fragment carries it. */
  function parseLink(s) {
    const m = /^([A-Za-z0-9_-]{16})\.([A-Za-z0-9_-]{22})$/.exec(typeof s === 'string' ? s : '');
    return m ? { id: m[1], key: m[2] } : null;
  }

  /* ---------------------------------------------------------------- *
   * Hours: {o, c} - opens and closes, 'HH:MM' on a 24-hour clock - or
   * {x: true}, closed all day. Closing is after opening, on the same day.
   * ---------------------------------------------------------------- */
  const isTime = (s) => typeof s === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(s);
  const minutes = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
  function cleanHours(h) {
    const src = h && typeof h === 'object' ? h : {};
    if (src.x === true) return { x: true };
    if (!isTime(src.o) || !isTime(src.c)) throw fail(400, 'Type both times, like 09:00 and 17:30 - or mark the day closed.');
    if (minutes(src.c) <= minutes(src.o)) throw fail(400, 'Closing has to be after opening, on the same day.');
    return { o: src.o, c: src.c };
  }
  const sameHours = (a, b) => Boolean(a && b) && (a.x === true ? b.x === true : b.x !== true && a.o === b.o && a.c === b.c);
  /** "9am", "5:30pm" - or "09:00", "17:30" on a 24-hour clock. */
  function timeWords(t, h24) {
    if (h24) return t;
    const h = Number(t.slice(0, 2)), m = t.slice(3, 5);
    return `${h % 12 === 0 ? 12 : h % 12}${m === '00' ? '' : `:${m}`}${h < 12 ? 'am' : 'pm'}`;
  }
  const hoursWords = (h, h24) => (!h || h.x ? 'Closed' : `${timeWords(h.o, h24)} - ${timeWords(h.c, h24)}`);

  /** A new shop's week: nine to half past five, Sunday closed. Only a
   *  starting point - the first screen asks. */
  const USUAL = { mon: { o: '09:00', c: '17:30' }, tue: { o: '09:00', c: '17:30' }, wed: { o: '09:00', c: '17:30' }, thu: { o: '09:00', c: '17:30' }, fri: { o: '09:00', c: '17:30' }, sat: { o: '09:00', c: '17:30' }, sun: { x: true } };
  function weekOf(doc) {
    const src = doc && doc.week && typeof doc.week === 'object' ? doc.week : {};
    const out = {};
    for (const k of WEEK) {
      const h = src[k];
      out[k] = h && h.x === true ? { x: true } : h && isTime(h.o) && isTime(h.c) && minutes(h.c) > minutes(h.o) ? { o: h.o, c: h.c } : { ...USUAL[k] };
    }
    return out;
  }
  /** Every special day, soonest first: {id, day, label, x | o, c}. */
  function daysOf(doc) {
    const src = doc && doc.days && typeof doc.days === 'object' && !Array.isArray(doc.days) ? doc.days : {};
    const out = [];
    for (const id of Object.keys(src)) {
      if (!isDayId(id)) continue;
      const h = src[id];
      if (!h || typeof h !== 'object') continue;
      const label = tidy(h.label).slice(0, LIMITS.label);
      if (h.x === true) out.push({ id, day: dayOfId(id), label, x: true });
      else if (isTime(h.o) && isTime(h.c) && minutes(h.c) > minutes(h.o)) out.push({ id, day: dayOfId(id), label, o: h.o, c: h.c });
    }
    out.sort((a, b) => (a.day < b.day ? -1 : 1));
    return out.slice(0, LIMITS.days);
  }
  function cleanSpecial(b, today) {
    const src = b && typeof b === 'object' ? b : {};
    const h = cleanHours(src);
    const label = cleanLabel(src.label);
    return { ...h, label };
  }
  /** A special day must be one that could still matter. */
  function checkDay(id, today) {
    if (!isDayId(id)) throw fail(400, 'Which day?');
    const n = daysTo(dayOfId(id), today);
    if (n < -LIMITS.back) throw fail(400, 'That day has gone.');
    if (n > LIMITS.ahead) throw fail(400, 'Pick a day within the next year or so.');
  }

  /* ---------------------------------------------------------------- *
   * The days people ask about, by fixed date: no law and no calendar of
   * moving feasts, just the next one of each.
   * ---------------------------------------------------------------- */
  const KNOWN = [['12-24', 'Christmas Eve'], ['12-25', 'Christmas Day'], ['12-26', 'Boxing Day'], ['12-31', 'New Year’s Eve'], ['01-01', 'New Year’s Day']];
  /** The known days coming up in the next `within` days that have no
   *  special hours yet: [{id, day, label}], soonest first. */
  function suggest(doc, today, within) {
    const have = new Set(daysOf(doc).map((d) => d.id));
    const year = Number(today.slice(0, 4));
    const out = [];
    for (const [md, label] of KNOWN) {
      for (const y of [year, year + 1]) {
        const day = `${y}-${md}`;
        const n = daysTo(day, today);
        if (n >= 0 && n <= (within || 45) && !have.has(idOfDay(day))) out.push({ id: idOfDay(day), day, label });
      }
    }
    out.sort((a, b) => (a.day < b.day ? -1 : 1));
    return out;
  }

  /* ---------------------------------------------------------------- *
   * A shop
   * ---------------------------------------------------------------- */
  /** What a new shop on a link may take from the page: its name, the
   *  clock it reads, the week and the special days. Nothing else posted
   *  is read. */
  function cleanList(b, today) {
    const src = b && typeof b === 'object' ? b : {};
    const title = cleanTitle(src.title) || 'Our shop';
    const gw = src.week && typeof src.week === 'object' && !Array.isArray(src.week) ? src.week : {};
    const week = {};
    for (const k of WEEK) week[k] = gw[k] === undefined ? { ...USUAL[k] } : cleanHours(gw[k]);
    const gd = src.days && typeof src.days === 'object' && !Array.isArray(src.days) ? src.days : {};
    if (Object.keys(gd).length > LIMITS.days) throw fail(400, `A shop holds ${LIMITS.days} special days.`);
    const days = {};
    for (const id of Object.keys(gd)) {
      if (!isDayId(id)) throw fail(400, 'Those hours could not be read.');
      days[id] = cleanSpecial(gd[id], today);
    }
    return { title, h24: src.h24 === true, week, days };
  }

  /** One door for every change. Answers {set, del}: dotted keys to write
   *  and to remove. The same thing twice writes nothing. */
  function act(doc, action, ctx) {
    const a = action && typeof action === 'object' ? action : {};
    const today = ctx && ctx.today;
    const none = { set: {}, del: [] };
    if (a.t === 'week') {
      // One day of the usual week.
      if (!WEEK.includes(a.day)) throw fail(400, 'Which day of the week?');
      const h = cleanHours(a.hours);
      const has = doc.week && own(doc.week, a.day);
      return has && sameHours(weekOf(doc)[a.day], h) ? none : { set: { [`week.${a.day}`]: h }, del: [] };
    }
    if (a.t === 'day') {
      // A special day: closed, or different hours, with a few words.
      checkDay(a.id, today);
      const h = cleanSpecial(a.hours, today);
      const cur = daysOf(doc).find((d) => d.id === a.id);
      if (cur) return sameHours(cur, h) && cur.label === h.label ? none : { set: { [`days.${a.id}`]: h }, del: [] };
      if (daysOf(doc).length >= LIMITS.days) throw fail(400, `A shop holds ${LIMITS.days} special days. Take an old one out first.`);
      return { set: { [`days.${a.id}`]: h }, del: [] };
    }
    if (a.t === 'unday') {
      if (!isDayId(a.id) || !daysOf(doc).some((d) => d.id === a.id)) return none;
      return { set: {}, del: [`days.${a.id}`] };
    }
    if (a.t === 'tidy') {
      // Special days that have passed go.
      return { set: {}, del: daysOf(doc).filter((d) => d.day < today).map((d) => `days.${d.id}`) };
    }
    if (a.t === 'details') {
      const set = {};
      if (a.title !== undefined) { const t = cleanTitle(a.title) || 'Our shop'; if (t !== doc.title) set.title = t; }
      if (a.h24 !== undefined) {
        if (typeof a.h24 !== 'boolean') throw fail(400, 'Pick a clock.');
        if (a.h24 !== (doc.h24 === true)) set.h24 = a.h24;
      }
      return { set, del: [] };
    }
    throw fail(400, 'That is not something these hours can do.');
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

  /** What the page is sent: the shop, never a link key or anything else
   *  the document holds. `t` is the version, for `?since=`. */
  function view(doc) {
    const days = {};
    for (const d of daysOf(doc)) { const { id, day, ...rest } = d; days[id] = rest; }
    return {
      id: isListId(doc.id) ? doc.id : '',
      title: tidy(doc.title).slice(0, LIMITS.title) || 'Our shop',
      h24: doc.h24 === true,
      t: String(Number(doc.v) || 0),
      week: weekOf(doc),
      days,
    };
  }
  /** Past its keep-by day: 400 days after the last change. */
  function expired(doc, now) {
    const t = Date.parse(doc && doc.updatedAt);
    return !Number.isFinite(t) || now - t > LIMITS.keepDays * DAY;
  }

  /* ---------------------------------------------------------------- *
   * What the hours say. Nothing here is stored.
   * ---------------------------------------------------------------- */
  /** The hours on one day: the special day's if there is one, else the
   *  week's. */
  function hoursOn(doc, day) {
    const sp = daysOf(doc).find((d) => d.day === day);
    if (sp) return sp.x ? { x: true, label: sp.label, special: true } : { o: sp.o, c: sp.c, label: sp.label, special: true };
    return { ...weekOf(doc)[weekdayOf(day)], label: '', special: false };
  }
  /** Open right now? `minute` is the minute of the day, 0 to 1439, by the
   *  clock of whoever is looking. */
  function status(doc, today, minute) {
    const h = hoursOn(doc, today);
    const h24 = doc.h24 === true;
    if (!h.x && minute >= minutes(h.o) && minute < minutes(h.c)) {
      const left = minutes(h.c) - minute;
      return { open: true, until: h.c, soon: left <= 30, words: `Open until ${timeWords(h.c, h24)}`, label: h.label };
    }
    if (!h.x && minute < minutes(h.o)) return { open: false, next: { day: today, o: h.o }, words: `Closed - opens today at ${timeWords(h.o, h24)}`, label: h.label };
    for (let i = 1; i <= LIMITS.look; i++) {
      const day = addDays(today, i);
      const n = hoursOn(doc, day);
      if (n.x) continue;
      return { open: false, next: { day, o: n.o }, words: `Closed - opens ${i === 1 ? 'tomorrow' : dayShort(day)} at ${timeWords(n.o, h24)}`, label: h.label };
    }
    return { open: false, next: null, words: 'Closed', label: h.label };
  }
  /** The usual week in a few lines: days that share hours are joined.
   *  [{days: 'Mon - Fri', hours: '9am - 5:30pm'}] */
  function weekLines(doc) {
    const w = weekOf(doc), h24 = doc.h24 === true;
    const out = [];
    let start = 0;
    for (let i = 1; i <= 7; i++) {
      if (i < 7 && sameHours(w[WEEK[i]], w[WEEK[start]])) continue;
      const a = WEEK_NAMES[WEEK[start]].slice(0, 3), b = WEEK_NAMES[WEEK[i - 1]].slice(0, 3);
      out.push({ days: i - 1 === start ? a : `${a} - ${b}`, hours: hoursWords(w[WEEK[start]], h24) });
      start = i;
    }
    return out;
  }
  function plan(v, today, minute) {
    const h24 = v.h24 === true;
    const all = daysOf(v);
    const coming = all.filter((d) => d.day >= today).map((d) => ({ ...d, name: dayShort(d.day), hours: hoursWords(d, h24), usual: hoursWords(weekOf(v)[weekdayOf(d.day)], h24) }));
    const next = [];
    for (let i = 0; i < LIMITS.look; i++) {
      const day = addDays(today, i);
      const h = hoursOn(v, day);
      next.push({ day, name: i === 0 ? 'Today' : dayShort(day), hours: hoursWords(h, h24), label: h.label, special: h.special, closed: Boolean(h.x) });
    }
    return {
      status: status(v, today, minute), week: weekOf(v), weekLines: weekLines(v),
      coming, past: all.filter((d) => d.day < today).length, next, suggest: suggest(v, today), full: all.length >= LIMITS.days,
    };
  }

  /** The words to paste: on the website, in a post, in the email footer. */
  function signText(v, today) {
    const p = plan(v, today, 0);
    const lines = [`${v.title || 'Our shop'} - ${p.coming.length ? 'holiday hours' : 'opening hours'}`];
    for (const d of p.coming) lines.push(`${d.name}${d.label ? ` (${d.label})` : ''}: ${d.hours}`);
    if (p.coming.length) lines.push('', 'All other days, our usual hours:');
    for (const w of p.weekLines) lines.push(`${w.days}: ${w.hours}`);
    return lines.join('\n');
  }

  return {
    LIMITS, WEEK, WEEK_NAMES, USUAL, KNOWN, DAY,
    fail, own, tidy, refuse, cleanTitle, cleanLabel,
    isDay, daysTo, addDays, dayWords, shortDay, weekdayOf, dayShort,
    isListId, isKey, isDayId, dayOfId, idOfDay, parseLink,
    isTime, minutes, cleanHours, sameHours, timeWords, hoursWords, weekOf, daysOf, cleanSpecial, suggest,
    cleanList, act, changed, patch, view, expired, hoursOn, status, weekLines, plan, signText,
  };
}));
