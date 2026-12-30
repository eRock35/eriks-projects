// Dayoff's rules, in one file that runs three times: in the page, in
// the server and in the tests. See ../CLAUDE.md.
//
// NO CLOCK AND NO DICE HERE: `now` and every id are handed in, so the same
// chart always gives the same answer (tested by reading this source).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.DayoffCore = factory();
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const DAY = 86400000;
  const LIMITS = { people: 30, offs: 600, title: 60, name: 24, note: 40, span: 60, maxAllow: 60, keepDays: 800 };

  /** An error the app means: its words may be shown. */
  function fail(status, message, extra) {
    return Object.assign(new Error(message), { status, expose: true }, extra || {});
  }
  const own = (o, k) => Object.prototype.hasOwnProperty.call(o || {}, k);

  /* ---------------------------------------------------------------- *
   * Text: the team's name, a first name, and a note.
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
  const cleanTitle = (v) => refuse(v, LIMITS.title, 'the team’s name');
  const fold = (s) => tidy(s).toLowerCase();

  /* ---------------------------------------------------------------- *
   * Ids and the link
   * ---------------------------------------------------------------- */
  const isListId = (s) => typeof s === 'string' && /^[A-Za-z0-9_-]{16}$/.test(s);
  const isKey = (s) => typeof s === 'string' && /^[A-Za-z0-9_-]{22}$/.test(s);
  /** A person's id is `p` and eight hex digits, a stretch of time off `o`
   *  and eight: safe as keys inside a document. */
  const isPersonId = (s) => typeof s === 'string' && /^p[0-9a-f]{8}$/.test(s);
  const isOffId = (s) => typeof s === 'string' && /^o[0-9a-f]{8}$/.test(s);
  /** "<list id>.<key>", as the link's #fragment carries it. */
  function parseLink(s) {
    const m = /^([A-Za-z0-9_-]{16})\.([A-Za-z0-9_-]{22})$/.exec(typeof s === 'string' ? s : '');
    return m ? { id: m[1], key: m[2] } : null;
  }

  /* ---------------------------------------------------------------- *
   * Dates: "2027-03-31", checked against the calendar and counted in
   * days without a clock (days since 1970-01-01, by arithmetic).
   * ---------------------------------------------------------------- */
  function dayNo(s) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(typeof s === 'string' ? s : '');
    if (!m) return null;
    const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
    if (y < 2000 || y > 2099 || mo < 1 || mo > 12 || d < 1) return null;
    const leap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
    const len = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][mo - 1];
    if (d > len) return null;
    // Howard Hinnant's days-from-civil.
    const yy = mo <= 2 ? y - 1 : y;
    const era = Math.floor(yy / 400);
    const yoe = yy - era * 400;
    const doy = Math.floor((153 * (mo + (mo > 2 ? -3 : 9)) + 2) / 5) + d - 1;
    const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
    return era * 146097 + doe - 719468;
  }
  const isDay = (s) => dayNo(s) !== null;

  /** A day count back to "2027-03-31" (the inverse of dayNo). */
  function dayOf(n) {
    const z = n + 719468;
    const era = Math.floor(z / 146097);
    const doe = z - era * 146097;
    const yoe = Math.floor((doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365);
    const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
    const mp = Math.floor((5 * doy + 2) / 153);
    const d = doy - Math.floor((153 * mp + 2) / 5) + 1;
    const mo = mp < 10 ? mp + 3 : mp - 9;
    const y = yoe + era * 400 + (mo <= 2 ? 1 : 0);
    return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  }
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  /** "2027-03-31" -> "31 Mar 2027". */
  function sayDay(s) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(typeof s === 'string' ? s : '');
    return m ? `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]} ${m[1]}` : '';
  }

  /** 0 is Sunday ... 6 is Saturday, from the day count alone. */
  const dowOf = (n) => (((n + 4) % 7) + 7) % 7;
  /** How many of the days from..to (day counts, inclusive) are Monday to
   *  Friday. Dayoff knows no public holidays. */
  function workdays(a, b) {
    if (b < a) return 0;
    const span = b - a + 1;
    let n = Math.floor(span / 7) * 5;
    for (let i = 0; i < span % 7; i++) { const d = dowOf(a + i); if (d !== 0 && d !== 6) n += 1; }
    return n;
  }
  /** "3 Mar", "3-7 Mar 2027", "28 Feb - 4 Mar 2027": a stretch in words.
   *  The year is left off when it is `year`. */
  function sayRange(from, to, year) {
    const a = /^(\d{4})-(\d{2})-(\d{2})$/.exec(from), b = /^(\d{4})-(\d{2})-(\d{2})$/.exec(to);
    if (!a || !b) return '';
    const y = (m) => (Number(m[1]) === year ? '' : ` ${m[1]}`);
    const one = (m) => `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]}`;
    if (from === to) return `${one(a)}${y(a)}`;
    if (a[1] === b[1] && a[2] === b[2]) return `${Number(a[3])}-${one(b)}${y(b)}`;
    if (a[1] === b[1]) return `${one(a)} - ${one(b)}${y(b)}`;
    return `${one(a)} ${a[1]} - ${one(b)} ${b[1]}`;
  }

  /* ---------------------------------------------------------------- *
   * Settings, a person, a stretch of time off
   *
   * `allow` is how many working days off each person has in a calendar
   * year (0: nobody is counting); a person may have their own. `max` is
   * how many may be off on one day before the chart says so (0: no
   * limit). A stretch is {p, from, to, note, at}: whole days.
   * ---------------------------------------------------------------- */
  const isAllow = (n) => typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= LIMITS.maxAllow;
  const isMax = (n) => typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= LIMITS.people;
  const allowOf = (doc) => (doc && isAllow(doc.allow) ? doc.allow : 0);
  const maxOf = (doc) => (doc && isMax(doc.max) ? doc.max : 0);
  function cleanPerson(d, at) {
    const src = d && typeof d === 'object' ? d : {};
    const name = refuse(src.name, LIMITS.name, 'a first name');
    if (!name) throw fail(400, 'Who is it? A first name.');
    // null: the team's allowance. A number: their own.
    const allow = src.allow === undefined || src.allow === null ? null : src.allow;
    if (allow !== null && !isAllow(allow)) throw fail(400, `An allowance is a whole number of days, 0 to ${LIMITS.maxAllow}.`);
    return { name, allow, at: Number(at) || 0 };
  }
  function cleanOff(d, at) {
    const src = d && typeof d === 'object' ? d : {};
    if (!isPersonId(src.p)) throw fail(400, 'Who is it for?');
    if (!isDay(src.from)) throw fail(400, 'Which day does it start?');
    const to = src.to === undefined || src.to === null || src.to === '' ? src.from : src.to;
    if (!isDay(to)) throw fail(400, 'Which day does it end?');
    if (to < src.from) throw fail(400, 'It ends before it starts.');
    if (dayNo(to) - dayNo(src.from) >= LIMITS.span) throw fail(400, `One stretch is ${LIMITS.span} days at most. Add a second for more.`);
    if (!workdays(dayNo(src.from), dayNo(to))) throw fail(400, 'Those days are all at the weekend. Dayoff counts Monday to Friday.');
    return { p: src.p, from: src.from, to, note: refuse(src.note, LIMITS.note, 'the note'), at: Number(at) || 0 };
  }
  function peopleOf(doc) {
    const src = doc && doc.people && typeof doc.people === 'object' && !Array.isArray(doc.people) ? doc.people : {};
    const out = [];
    for (const id of Object.keys(src)) {
      if (!isPersonId(id)) continue;
      const d = src[id];
      if (!d || typeof d !== 'object') continue;
      const name = tidy(d.name).slice(0, LIMITS.name);
      if (!name) continue;
      out.push({ id, name, allow: isAllow(d.allow) ? d.allow : null, at: Number(d.at) || 0 });
    }
    out.sort((a, b) => (a.at - b.at) || (a.id < b.id ? -1 : 1));
    return out.slice(0, LIMITS.people);
  }
  /** Time off by its first day, only for people who are there. */
  function offsOf(doc, people) {
    const src = doc && doc.offs && typeof doc.offs === 'object' && !Array.isArray(doc.offs) ? doc.offs : {};
    const has = new Set((people || peopleOf(doc)).map((p) => p.id));
    const out = [];
    for (const id of Object.keys(src)) {
      if (!isOffId(id)) continue;
      const d = src[id];
      if (!d || typeof d !== 'object' || !has.has(d.p) || !isDay(d.from) || !isDay(d.to) || d.to < d.from) continue;
      out.push({ id, p: d.p, from: d.from, to: d.to, note: tidy(d.note).slice(0, LIMITS.note), at: Number(d.at) || 0 });
    }
    out.sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : 0) || (a.at - b.at) || (a.id < b.id ? -1 : 1));
    return out.slice(0, LIMITS.offs);
  }
  const overlap = (a, b) => a.from <= b.to && b.from <= a.to;

  /** What a new chart on a link may take from the page: its name, its
   *  two settings, the people and their time off. Nothing else posted is
   *  read, and nobody may be off twice on one day. */
  function cleanList(b, now) {
    const src = b && typeof b === 'object' ? b : {};
    const title = cleanTitle(src.title) || 'The team';
    if (src.allow !== undefined && !isAllow(src.allow)) throw fail(400, 'That chart could not be read.');
    if (src.max !== undefined && !isMax(src.max)) throw fail(400, 'That chart could not be read.');
    const gp = src.people && typeof src.people === 'object' && !Array.isArray(src.people) ? src.people : {};
    const pids = Object.keys(gp);
    if (pids.length > LIMITS.people) throw fail(400, `A chart holds ${LIMITS.people} people.`);
    const people = {};
    const names = new Set();
    pids.forEach((id, i) => {
      if (!isPersonId(id)) throw fail(400, 'That chart could not be read.');
      const p = cleanPerson(gp[id], Number(gp[id] && gp[id].at) || now + i);
      if (names.has(fold(p.name))) throw fail(400, 'That chart could not be read.');
      names.add(fold(p.name));
      people[id] = p;
    });
    const go = src.offs && typeof src.offs === 'object' && !Array.isArray(src.offs) ? src.offs : {};
    const oids = Object.keys(go);
    if (oids.length > LIMITS.offs) throw fail(400, `A chart holds ${LIMITS.offs} stretches of time off.`);
    const offs = {};
    const mine = {};
    oids.forEach((id, i) => {
      if (!isOffId(id)) throw fail(400, 'That chart could not be read.');
      const o = cleanOff(go[id], Number(go[id] && go[id].at) || now + i);
      if (!own(people, o.p)) throw fail(400, 'That chart could not be read.');
      if ((mine[o.p] || []).some((x) => overlap(x, o))) throw fail(400, 'That chart could not be read.');
      (mine[o.p] = mine[o.p] || []).push(o);
      offs[id] = o;
    });
    return { title, allow: allowOf(src), max: maxOf(src), people, offs };
  }

  /** One door for every change. Answers {set, del}: dotted keys to write
   *  and to remove. The same thing twice writes nothing. */
  function act(doc, action, ctx) {
    const a = action && typeof action === 'object' ? action : {};
    const now = Number(ctx && ctx.now) || 0;
    const none = { set: {}, del: [] };
    const people = peopleOf(doc);
    const offs = offsOf(doc, people);
    if (a.t === 'person') {
      // Add someone or change them: the page chooses the id.
      if (!isPersonId(a.id)) throw fail(400, 'That person could not be saved.');
      const was = people.find((p) => p.id === a.id);
      const d = cleanPerson(a.person, was ? was.at : now);
      if (people.some((p) => p.id !== a.id && fold(p.name) === fold(d.name))) throw fail(400, `There is already a ${d.name} on the chart. Add an initial to tell them apart.`);
      if (was) return d.name === was.name && d.allow === was.allow ? none : { set: { [`people.${a.id}`]: d }, del: [] };
      if (people.length >= LIMITS.people) throw fail(400, `A chart holds ${LIMITS.people} people.`);
      return { set: { [`people.${a.id}`]: d }, del: [] };
    }
    if (a.t === 'unperson') {
      // They go, and their time off with them.
      if (!isPersonId(a.id) || !people.some((p) => p.id === a.id)) return none;
      return { set: {}, del: [`people.${a.id}`].concat(offs.filter((o) => o.p === a.id).map((o) => `offs.${o.id}`)) };
    }
    if (a.t === 'off') {
      // Book time off or change a stretch. Nobody is off twice on a day.
      if (!isOffId(a.id)) throw fail(400, 'That could not be saved.');
      const was = offs.find((o) => o.id === a.id);
      const d = cleanOff(a.off, was ? was.at : now);
      const who = people.find((p) => p.id === d.p);
      if (!who) throw fail(400, 'That person is not on the chart any more.');
      const clash = offs.find((o) => o.id !== a.id && o.p === d.p && overlap(o, d));
      if (clash) throw fail(400, `${who.name} is already off ${sayRange(clash.from, clash.to, 0)}. Change that one instead.`);
      if (was) return ['p', 'from', 'to', 'note'].every((k) => d[k] === was[k]) ? none : { set: { [`offs.${a.id}`]: d }, del: [] };
      if (offs.length >= LIMITS.offs) throw fail(400, `A chart holds ${LIMITS.offs} stretches of time off. Remove some from past years to make room.`);
      return { set: { [`offs.${a.id}`]: d }, del: [] };
    }
    if (a.t === 'unoff') {
      if (!isOffId(a.id) || !offs.some((o) => o.id === a.id)) return none;
      return { set: {}, del: [`offs.${a.id}`] };
    }
    if (a.t === 'details') {
      const t = cleanTitle(a.title) || 'The team';
      const set = {};
      if (t !== doc.title) set.title = t;
      if (a.allow !== undefined) {
        if (!isAllow(a.allow)) throw fail(400, `An allowance is a whole number of days, 0 to ${LIMITS.maxAllow}.`);
        if (a.allow !== doc.allow) set.allow = a.allow;
      }
      if (a.max !== undefined) {
        if (!isMax(a.max)) throw fail(400, `How many can be off at once? 0 to ${LIMITS.people}.`);
        if (a.max !== doc.max) set.max = a.max;
      }
      return { set, del: [] };
    }
    throw fail(400, 'That is not something this chart can do.');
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

  /** What the page is sent: the chart, never its link key or anything
   *  else the document holds. `t` is the version, for `?since=`. */
  function view(doc) {
    const list = peopleOf(doc);
    const people = {}, offs = {};
    for (const d of list) { const { id, ...rest } = d; people[id] = rest; }
    for (const d of offsOf(doc, list)) { const { id, ...rest } = d; offs[id] = rest; }
    return {
      id: isListId(doc.id) ? doc.id : '',
      title: tidy(doc.title).slice(0, LIMITS.title) || 'The team',
      allow: allowOf(doc),
      max: maxOf(doc),
      t: String(Number(doc.v) || 0),
      people, offs,
    };
  }
  /** Past its keep-by day: 800 days after the last change. */
  function expired(doc, now) {
    const t = Date.parse(doc && doc.updatedAt);
    return !Number.isFinite(t) || now - t > LIMITS.keepDays * DAY;
  }

  /* ---------------------------------------------------------------- *
   * Where the chart stands for one calendar year, on a given day.
   * Nothing here is stored. `today` is "2026-12-30"; `year` is 2027.
   * ---------------------------------------------------------------- */
  function plan(v, today, year) {
    const t = dayNo(today);
    const y = Number.isInteger(year) && year >= 2000 && year <= 2099 ? year : (t === null ? 2000 : Number(dayOf(t).slice(0, 4)));
    const y0 = dayNo(`${y}-01-01`), y1 = dayNo(`${y}-12-31`);
    const people = peopleOf(v);
    const offs = offsOf(v, people);
    const teamAllow = allowOf(v), max = maxOf(v);
    const nameOf = new Map(people.map((p) => [p.id, p.name]));
    // Each stretch with its working days, and how many fall in this year.
    const rows = offs.map((o) => {
      const a = dayNo(o.from), b = dayNo(o.to);
      const inYear = workdays(Math.max(a, y0), Math.min(b, y1));
      return { ...o, name: nameOf.get(o.p), days: workdays(a, b), inYear, a, b, past: t !== null && b < t, now: t !== null && a <= t && t <= b };
    });
    const cards = people.map((p) => {
      const mine = rows.filter((r) => r.p === p.id && r.inYear > 0);
      const used = mine.reduce((s, r) => s + r.inYear, 0);
      // Of those, the days already gone by (today counts as gone).
      const taken = t === null ? 0 : mine.reduce((s, r) => s + workdays(Math.max(r.a, y0), Math.min(r.b, y1, t)), 0);
      const allow = p.allow === null ? teamAllow : p.allow;
      return { ...p, own: p.allow !== null, allow, used, taken, booked: used - taken, left: allow ? Math.max(0, allow - used) : null, over: allow ? Math.max(0, used - allow) : 0, offs: mine };
    });
    // Days in this year when more are off than `max`, joined into runs.
    const clashes = [];
    if (max > 0) {
      const edges = new Set();
      for (const r of rows) { if (r.b >= y0 && r.a <= y1) { edges.add(Math.max(r.a, y0)); edges.add(Math.min(r.b, y1) + 1); } }
      const cuts = [...edges].sort((p, q) => p - q);
      for (let i = 0; i + 1 < cuts.length; i++) {
        const a = cuts[i], b = cuts[i + 1] - 1;
        if (!workdays(a, b)) continue;
        const who = rows.filter((r) => r.a <= a && r.b >= b).map((r) => r.name);
        if (who.length <= max) continue;
        const last = clashes[clashes.length - 1];
        // The same people on the next stretch of days (or over a weekend) is one run.
        if (last && last.who.join('|') === who.join('|') && !workdays(last.b + 1, a - 1)) last.b = b;
        else clashes.push({ a, b, who });
      }
    }
    const inYear = rows.filter((r) => r.inYear > 0);
    return {
      year: y, today: t === null ? '' : dayOf(t),
      people: cards, rows: inYear,
      off: rows.filter((r) => r.now).map((r) => ({ name: r.name, to: r.to, id: r.id })),
      next: rows.filter((r) => t !== null && r.a > t).slice(0, 5),
      clashes: clashes.map((c) => ({ from: dayOf(c.a), to: dayOf(c.b), who: c.who, n: c.who.length, past: t !== null && c.b < t })),
      count: people.length, booked: inYear.length,
      allow: teamAllow, max,
      over: cards.filter((c) => c.over > 0).length,
      full: people.length >= LIMITS.people,
    };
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
  /** One year's time off, by first day. */
  function csv(v, today, year) {
    const p = plan(v, today, year);
    const lines = [['Person', 'From', 'To', `Working days in ${p.year}`, 'Note'].join(',')];
    for (const r of p.rows) lines.push([cell(r.name), r.from, r.to, r.inYear, cell(r.note)].join(','));
    lines.push('');
    lines.push(['Person', 'Allowance', 'Booked', 'Left'].join(','));
    for (const c of p.people) lines.push([cell(c.name), c.allow || '', c.used, c.left === null ? '' : c.left].join(','));
    return `${lines.join('\r\n')}\r\n`;
  }

  return {
    LIMITS, DAY, MONTHS,
    fail, own, tidy, refuse, cleanTitle, fold,
    isListId, isKey, isPersonId, isOffId, parseLink,
    dayNo, isDay, dayOf, sayDay, dowOf, workdays, sayRange,
    isAllow, isMax, allowOf, maxOf,
    cleanPerson, cleanOff, peopleOf, offsOf, cleanList, act, changed, patch, view, expired, plan, cell, csv,
  };
}));
