// Sealed's rules, in one file that runs three times: in the page, in
// the server and in the tests. See ../CLAUDE.md.
//
// NO CLOCK AND NO DICE HERE: `now` and every id are handed in, so the same
// capsule always gives the same answer (tested by reading this source).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SealedCore = factory();
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const DAY = 86400000;
  const LIMITS = { notes: 200, title: 60, who: 24, text: 140, maxDays: 731, keepDays: 1100 };

  /** An error the app means: its words may be shown. */
  function fail(status, message, extra) {
    return Object.assign(new Error(message), { status, expose: true }, extra || {});
  }
  const own = (o, k) => Object.prototype.hasOwnProperty.call(o || {}, k);

  /* ---------------------------------------------------------------- *
   * Text: the capsule's name, a first name, and a prediction.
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
  const cleanTitle = (v) => refuse(v, LIMITS.title, 'the capsule’s name');
  const fold = (s) => tidy(s).toLowerCase();

  /* ---------------------------------------------------------------- *
   * Ids and the link
   * ---------------------------------------------------------------- */
  const isListId = (s) => typeof s === 'string' && /^[A-Za-z0-9_-]{16}$/.test(s);
  const isKey = (s) => typeof s === 'string' && /^[A-Za-z0-9_-]{22}$/.test(s);
  /** A prediction's id is `n` and eight hex digits: safe as a key inside
   *  a document. */
  const isNoteId = (s) => typeof s === 'string' && /^n[0-9a-f]{8}$/.test(s);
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

  /* ---------------------------------------------------------------- *
   * The day it opens, and a prediction: {who, text, hit, at}
   *
   * `open` is the first day the words can be read. `hit` is null until
   * the capsule is open and someone says whether it came true.
   * ---------------------------------------------------------------- */
  const openOf = (doc) => (doc && isDay(doc.open) ? doc.open : '');
  /** Is it still shut on this day? No readable day, or no day to open
   *  on: shut. A capsule fails closed. */
  function isSealed(doc, today) {
    const o = dayNo(openOf(doc)), t = dayNo(today);
    return o === null || t === null || t < o;
  }
  /** A day to open on: after today, and no more than two years off. */
  function cleanOpen(v, today) {
    if (!isDay(v)) throw fail(400, 'Which day does it open?');
    const t = dayNo(today);
    if (t !== null && dayNo(v) <= t) throw fail(400, 'It has to open after today.');
    if (t !== null && dayNo(v) - t > LIMITS.maxDays) throw fail(400, 'Two years is the longest it can stay sealed.');
    return v;
  }
  function cleanNote(d, at) {
    const src = d && typeof d === 'object' ? d : {};
    const who = refuse(src.who, LIMITS.who, 'a first name');
    if (!who) throw fail(400, 'Whose prediction is it? A first name.');
    const text = refuse(src.text, LIMITS.text, 'a prediction');
    if (!text) throw fail(400, 'What do you predict?');
    return { who, text, hit: null, at: Number(at) || 0 };
  }
  /** Predictions in the order they went in. A sealed copy has no words. */
  function notesOf(doc) {
    const src = doc && doc.notes && typeof doc.notes === 'object' && !Array.isArray(doc.notes) ? doc.notes : {};
    const out = [];
    for (const id of Object.keys(src)) {
      if (!isNoteId(id)) continue;
      const d = src[id];
      if (!d || typeof d !== 'object') continue;
      const who = tidy(d.who).slice(0, LIMITS.who);
      if (!who) continue;
      out.push({ id, who, text: tidy(d.text).slice(0, LIMITS.text), hit: d.hit === true ? true : d.hit === false ? false : null, at: Number(d.at) || 0 });
    }
    out.sort((a, b) => (a.at - b.at) || (a.id < b.id ? -1 : 1));
    return out.slice(0, LIMITS.notes);
  }

  /** What a new capsule on a link may take from the page: its name, the
   *  day it opens and the predictions, words and all. Nothing else posted
   *  is read - and a copy whose words are already sealed away cannot be
   *  put on a link again. */
  function cleanList(b, now, today) {
    const src = b && typeof b === 'object' ? b : {};
    const title = cleanTitle(src.title) || 'Time capsule';
    const open = cleanOpen(src.open, today);
    const given = src.notes && typeof src.notes === 'object' && !Array.isArray(src.notes) ? src.notes : {};
    const ids = Object.keys(given);
    if (ids.length > LIMITS.notes) throw fail(400, `A capsule holds ${LIMITS.notes} predictions.`);
    const notes = {};
    ids.forEach((id, i) => {
      if (!isNoteId(id)) throw fail(400, 'That capsule could not be read.');
      notes[id] = cleanNote(given[id], Number(given[id] && given[id].at) || now + i);
    });
    return { title, open, notes };
  }

  /** One door for every change. Answers {set, del}: dotted keys to write
   *  and to remove. The same thing twice writes nothing. `ctx.today` is
   *  the day it is: predictions go in only while it is shut, and are
   *  marked only once it is open. */
  function act(doc, action, ctx) {
    const a = action && typeof action === 'object' ? action : {};
    const now = Number(ctx && ctx.now) || 0;
    const today = ctx && ctx.today;
    const none = { set: {}, del: [] };
    const notes = notesOf(doc);
    const sealed = isSealed(doc, today);
    if (a.t === 'note') {
      // The page chooses the id, so the same tap sent twice adds once.
      if (!isNoteId(a.id)) throw fail(400, 'That could not be saved.');
      if (notes.some((n) => n.id === a.id)) return none;
      if (!openOf(doc)) throw fail(400, 'Say when it opens first.');
      if (!sealed) throw fail(400, 'It is open now. Nothing more can go in - start a new capsule for next year.');
      const d = cleanNote(a.note, now);
      if (notes.length >= LIMITS.notes) throw fail(400, `A capsule holds ${LIMITS.notes} predictions.`);
      return { set: { [`notes.${a.id}`]: d }, del: [] };
    }
    if (a.t === 'unnote') {
      // Only while it is shut: once open, what was said stays said.
      if (!isNoteId(a.id) || !notes.some((n) => n.id === a.id)) return none;
      if (!sealed) throw fail(400, 'It is open now. What was said stays in.');
      return { set: {}, del: [`notes.${a.id}`] };
    }
    if (a.t === 'mark') {
      // Came true (true), did not (false), or not said yet (null).
      if (!isNoteId(a.id)) throw fail(400, 'That could not be saved.');
      const n = notes.find((x) => x.id === a.id);
      if (!n) return none;
      if (sealed) throw fail(400, 'It is still sealed.');
      if (a.hit !== true && a.hit !== false && a.hit !== null) throw fail(400, 'Came true, or did not?');
      return n.hit === a.hit ? none : { set: { [`notes.${a.id}.hit`]: a.hit }, del: [] };
    }
    if (a.t === 'details') {
      const t = cleanTitle(a.title) || 'Time capsule';
      const set = {};
      if (t !== doc.title) set.title = t;
      if (a.open !== undefined && a.open !== doc.open) {
        // The day can move only while the capsule is empty: otherwise
        // anyone could bring it forward to today and read it.
        if (notes.length) throw fail(400, 'The day it opens is fixed once something is in it.');
        set.open = cleanOpen(a.open, today);
      }
      return { set, del: [] };
    }
    throw fail(400, 'That is not something this capsule can do.');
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

  /** The capsule as it is kept: never its link key or anything else the
   *  document holds. `t` is the version, for `?since=`. */
  function view(doc) {
    const notes = {};
    for (const d of notesOf(doc)) { const { id, ...rest } = d; notes[id] = rest; }
    return {
      id: isListId(doc.id) ? doc.id : '',
      title: tidy(doc.title).slice(0, LIMITS.title) || 'Time capsule',
      open: openOf(doc),
      t: String(Number(doc.v) || 0),
      notes,
    };
  }
  /** What leaves the server: the same, with every prediction's words
   *  taken out until the day it opens. Who put one in, and when, stays. */
  function seal(v, today) {
    if (!isSealed(v, today)) return { ...v, sealed: false };
    const notes = {};
    for (const id of Object.keys(v.notes || {})) notes[id] = { ...v.notes[id], text: '', hit: null };
    return { ...v, notes, sealed: true };
  }
  /** Past its keep-by day: 1,100 days after the last change. */
  function expired(doc, now) {
    const t = Date.parse(doc && doc.updatedAt);
    return !Number.isFinite(t) || now - t > LIMITS.keepDays * DAY;
  }

  /* ---------------------------------------------------------------- *
   * Where the capsule stands on a given day. Nothing here is stored.
   * ---------------------------------------------------------------- */
  function plan(v, today) {
    const notes = notesOf(v);
    const sealed = isSealed(v, today);
    const o = dayNo(openOf(v)), t = dayNo(today);
    // People in the order they first put something in.
    const by = new Map();
    for (const n of notes) {
      const k = fold(n.who);
      if (!by.has(k)) by.set(k, { who: n.who, n: 0, hits: 0, misses: 0, notes: [] });
      const p = by.get(k);
      p.n += 1;
      if (!sealed) { if (n.hit === true) p.hits += 1; if (n.hit === false) p.misses += 1; p.notes.push(n); }
    }
    const people = [...by.values()].map((p) => ({ ...p, open: p.n - p.hits - p.misses }));
    const marked = people.reduce((s, p) => s + p.hits + p.misses, 0);
    const best = Math.max(0, ...people.map((p) => p.hits));
    return {
      sealed, open: openOf(v), set: o !== null,
      daysTo: o === null || t === null ? null : o - t,
      count: notes.length, people,
      // Open, but the words have not arrived: this copy came sealed.
      hollow: !sealed && notes.some((n) => !n.text),
      marked, hits: people.reduce((s, p) => s + p.hits, 0),
      // Whoever called the most right, once every prediction is marked.
      winners: !sealed && notes.length && marked === notes.length && best > 0 ? people.filter((p) => p.hits === best).map((p) => p.who) : [],
      full: notes.length >= LIMITS.notes,
      names: people.map((p) => p.who),
    };
  }

  return {
    LIMITS, DAY, MONTHS,
    fail, own, tidy, refuse, cleanTitle, fold,
    isListId, isKey, isNoteId, parseLink,
    dayNo, isDay, dayOf, sayDay,
    openOf, isSealed, cleanOpen, cleanNote, notesOf, cleanList, act, changed, patch, view, seal, expired, plan,
  };
}));
