// Nextup's rules, in one file that runs three times: in the page, in the
// server and in the tests. See ../CLAUDE.md.
//
// NO CLOCK AND NO DICE HERE: `now` and every id are handed in, so the same
// queue always gives the same answer (tested by reading this source).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.NextupCore = factory();
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const DAY = 86400000;
  const MIN = 60000;
  const LIMITS = { tix: 300, title: 60, name: 24, size: 12, mins: 120, sample: 10, enough: 3, keepDays: 60 };

  /** An error the app means: its words may be shown. */
  function fail(status, message, extra) {
    return Object.assign(new Error(message), { status, expose: true }, extra || {});
  }
  const own = (o, k) => Object.prototype.hasOwnProperty.call(o || {}, k);

  /* ---------------------------------------------------------------- *
   * Text: the counter's name, and an optional first name on a ticket.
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
  const cleanTitle = (v) => refuse(v, LIMITS.title, 'the counter’s name');
  const cleanName = (v) => refuse(v === undefined || v === null ? '' : v, LIMITS.name, 'a first name');

  /* ---------------------------------------------------------------- *
   * Ids and the links
   * ---------------------------------------------------------------- */
  const isListId = (s) => typeof s === 'string' && /^[A-Za-z0-9_-]{16}$/.test(s);
  const isKey = (s) => typeof s === 'string' && /^[A-Za-z0-9_-]{22}$/.test(s);
  /** A ticket's id is `k` and eight hex digits, chosen by the page so the
   *  same tap sent twice adds once. Its NUMBER is given by the rules. */
  const isTicketId = (s) => typeof s === 'string' && /^k[0-9a-f]{8}$/.test(s);
  /** "<list id>.<key>", as the link's #fragment carries it. */
  function parseLink(s) {
    const m = /^([A-Za-z0-9_-]{16})\.([A-Za-z0-9_-]{22})$/.exec(typeof s === 'string' ? s : '');
    return m ? { id: m[1], key: m[2] } : null;
  }

  /* ---------------------------------------------------------------- *
   * A ticket: {n, name, size, s, at, calledAt, endAt}
   *
   * `n` is its number, given in order. `s` is where it stands:
   *   'w' waiting -> 'c' called -> 'd' done
   *                      \-> 'x' left (did not answer, or walked out)
   * ---------------------------------------------------------------- */
  const STATES = ['w', 'c', 'd', 'x'];
  function cleanSize(v) {
    const n = v === undefined || v === null ? 1 : v;
    if (typeof n !== 'number' || !Number.isInteger(n) || n < 1 || n > LIMITS.size) throw fail(400, `How many? 1 to ${LIMITS.size}.`);
    return n;
  }
  const time = (v) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);
  function ticketsOf(doc) {
    const src = doc && doc.tix && typeof doc.tix === 'object' && !Array.isArray(doc.tix) ? doc.tix : {};
    const out = [];
    for (const id of Object.keys(src)) {
      if (!isTicketId(id)) continue;
      const t = src[id];
      if (!t || typeof t !== 'object' || !Number.isInteger(t.n) || t.n < 1 || !STATES.includes(t.s)) continue;
      out.push({ id, n: t.n, name: tidy(t.name).slice(0, LIMITS.name), size: Number.isInteger(t.size) && t.size >= 1 && t.size <= LIMITS.size ? t.size : 1, s: t.s, at: time(t.at), calledAt: time(t.calledAt), endAt: time(t.endAt) });
    }
    out.sort((a, b) => (a.n - b.n) || (a.id < b.id ? -1 : 1));
    return out.slice(0, LIMITS.tix);
  }
  /** The last number given out: never less than any ticket that exists. */
  function seqOf(doc) {
    const s = Number.isInteger(doc && doc.seq) && doc.seq > 0 ? doc.seq : 0;
    return ticketsOf(doc).reduce((m, t) => Math.max(m, t.n), s);
  }
  /** Minutes a customer, typed by the shop: 0 means "work it out". */
  const minsOf = (doc) => (Number.isInteger(doc && doc.mins) && doc.mins >= 0 && doc.mins <= LIMITS.mins ? doc.mins : 0);

  /** What a new queue on a link may take from the page: its name, the
   *  minutes a customer, and the tickets. Nothing else posted is read. */
  function cleanList(b, now) {
    const src = b && typeof b === 'object' ? b : {};
    const title = cleanTitle(src.title) || 'Our counter';
    const mins = src.mins === undefined ? 0 : src.mins;
    if (typeof mins !== 'number' || !Number.isInteger(mins) || mins < 0 || mins > LIMITS.mins) throw fail(400, `Minutes a customer: 0 to ${LIMITS.mins}.`);
    const given = src.tix && typeof src.tix === 'object' && !Array.isArray(src.tix) ? src.tix : {};
    const ids = Object.keys(given);
    if (ids.length > LIMITS.tix) throw fail(400, `A day holds ${LIMITS.tix} tickets. Start a new day.`);
    const tix = {};
    const seen = new Set();
    for (const id of ids) {
      const t = given[id] && typeof given[id] === 'object' ? given[id] : {};
      if (!isTicketId(id) || !Number.isInteger(t.n) || t.n < 1 || t.n > 9999 || seen.has(t.n) || !STATES.includes(t.s)) throw fail(400, 'That queue could not be read.');
      seen.add(t.n);
      tix[id] = { n: t.n, name: cleanName(t.name), size: cleanSize(t.size), s: t.s, at: time(t.at) || now, calledAt: time(t.calledAt), endAt: time(t.endAt) };
    }
    return { title, mins, seq: Object.values(tix).reduce((m, t) => Math.max(m, t.n), 0), tix };
  }

  /** One door for every change. Answers {set, del}: dotted keys to write
   *  and to remove. The same thing twice writes nothing. */
  function act(doc, action, ctx) {
    const a = action && typeof action === 'object' ? action : {};
    const now = Number(ctx && ctx.now) || 0;
    const none = { set: {}, del: [] };
    const tix = ticketsOf(doc);
    const find = () => {
      const t = isTicketId(a.id) ? tix.find((x) => x.id === a.id) : null;
      if (!t) throw fail(404, 'That ticket is not in the queue any more.');
      return t;
    };
    if (a.t === 'add') {
      // A new ticket takes the next number. The page chooses the id, so
      // the same tap sent twice adds once - and gives one number.
      if (!isTicketId(a.id)) throw fail(400, 'That ticket could not be added.');
      if (tix.some((x) => x.id === a.id)) return none;
      const name = cleanName(a.name), size = cleanSize(a.size);
      if (tix.length >= LIMITS.tix) throw fail(400, `A day holds ${LIMITS.tix} tickets. Start a new day.`);
      const n = seqOf(doc) + 1;
      return { set: { seq: n, [`tix.${a.id}`]: { n, name, size, s: 'w', at: now, calledAt: 0, endAt: 0 } }, del: [] };
    }
    if (a.t === 'call') {
      // Waiting -> called. Calling someone already called writes nothing,
      // so two people tapping "Call next" at once call one customer.
      const t = find();
      if (t.s === 'c') return none;
      if (t.s !== 'w') throw fail(400, 'That ticket is finished.');
      return { set: { [`tix.${a.id}.s`]: 'c', [`tix.${a.id}.calledAt`]: now }, del: [] };
    }
    if (a.t === 'done') {
      const t = find();
      if (t.s === 'd') return none;
      if (t.s !== 'c') throw fail(400, 'Call them first.');
      return { set: { [`tix.${a.id}.s`]: 'd', [`tix.${a.id}.endAt`]: now }, del: [] };
    }
    if (a.t === 'gone') {
      // Did not answer, or walked out: from waiting or from called.
      const t = find();
      if (t.s === 'x') return none;
      if (t.s === 'd') throw fail(400, 'That ticket is finished.');
      return { set: { [`tix.${a.id}.s`]: 'x', [`tix.${a.id}.endAt`]: now }, del: [] };
    }
    if (a.t === 'back') {
      // A mistake undone: back to waiting, in its old place in the line.
      const t = find();
      if (t.s === 'w') return none;
      return { set: { [`tix.${a.id}.s`]: 'w', [`tix.${a.id}.calledAt`]: 0, [`tix.${a.id}.endAt`]: 0 }, del: [] };
    }
    if (a.t === 'newday') {
      // Every ticket goes and the numbers start again at 1.
      if (!tix.length && seqOf(doc) === 0) return none;
      return { set: { seq: 0 }, del: tix.map((t) => `tix.${t.id}`) };
    }
    if (a.t === 'details') {
      const set = {};
      if (a.title !== undefined) { const t = cleanTitle(a.title) || 'Our counter'; if (t !== doc.title) set.title = t; }
      if (a.mins !== undefined) {
        if (typeof a.mins !== 'number' || !Number.isInteger(a.mins) || a.mins < 0 || a.mins > LIMITS.mins) throw fail(400, `Minutes a customer: 0 to ${LIMITS.mins}.`);
        if (a.mins !== minsOf(doc)) set.mins = a.mins;
      }
      return { set, del: [] };
    }
    throw fail(400, 'That is not something this queue can do.');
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

  /** What the staff page is sent: the queue, never a link key or anything
   *  else the document holds. `t` is the version, for `?since=`. */
  function view(doc) {
    const tix = {};
    for (const t of ticketsOf(doc)) { const { id, ...rest } = t; tix[id] = rest; }
    return {
      id: isListId(doc.id) ? doc.id : '',
      title: tidy(doc.title).slice(0, LIMITS.title) || 'Our counter',
      mins: minsOf(doc), seq: seqOf(doc),
      t: String(Number(doc.v) || 0),
      tix,
    };
  }
  /** What the BOARD is sent: the same queue with every name and party
   *  size taken out, keyed by number, not by id. A customer learns the
   *  numbers and nothing about who holds them. */
  function board(doc) {
    const tix = {};
    for (const t of ticketsOf(doc)) tix[`n${t.n}`] = { n: t.n, s: t.s, at: t.at, calledAt: t.calledAt, endAt: t.endAt };
    return {
      id: isListId(doc.id) ? doc.id : '',
      title: tidy(doc.title).slice(0, LIMITS.title) || 'Our counter',
      mins: minsOf(doc), seq: seqOf(doc),
      t: String(Number(doc.v) || 0),
      board: true,
      tix,
    };
  }
  /** A board's tickets are keyed `n<number>`; read them the same way. */
  function rowsOf(v) {
    if (!v || v.board !== true) return ticketsOf(v);
    const src = v.tix && typeof v.tix === 'object' ? v.tix : {};
    const out = [];
    for (const k of Object.keys(src)) {
      const t = src[k];
      if (!t || !Number.isInteger(t.n) || t.n < 1 || !STATES.includes(t.s)) continue;
      out.push({ id: '', n: t.n, name: '', size: 1, s: t.s, at: time(t.at), calledAt: time(t.calledAt), endAt: time(t.endAt) });
    }
    out.sort((a, b) => a.n - b.n);
    return out;
  }
  /** Past its keep-by day: 60 days after the last change. */
  function expired(doc, now) {
    const t = Date.parse(doc && doc.updatedAt);
    return !Number.isFinite(t) || now - t > LIMITS.keepDays * DAY;
  }

  /* ---------------------------------------------------------------- *
   * Where the queue stands. Nothing here is stored.
   * ---------------------------------------------------------------- */
  /** Minutes a customer takes: what the shop typed, else the middle of
   *  the last ten finished (called to done), once three have finished.
   *  Null when there is not enough to say. */
  function pace(v) {
    const typed = minsOf(v);
    if (typed > 0) return { mins: typed, from: 'typed' };
    const done = rowsOf(v).filter((t) => t.s === 'd' && t.calledAt > 0 && t.endAt > t.calledAt).sort((a, b) => b.endAt - a.endAt).slice(0, LIMITS.sample);
    if (done.length < LIMITS.enough) return null;
    const spans = done.map((t) => t.endAt - t.calledAt).sort((a, b) => a - b);
    const mid = spans.length % 2 ? spans[(spans.length - 1) / 2] : Math.round((spans[spans.length / 2 - 1] + spans[spans.length / 2]) / 2);
    return { mins: Math.min(LIMITS.mins, Math.max(1, Math.round(mid / MIN))), from: 'measured' };
  }
  function plan(v, now) {
    const rows = rowsOf(v);
    const waiting = rows.filter((t) => t.s === 'w');
    const serving = rows.filter((t) => t.s === 'c').sort((a, b) => a.calledAt - b.calledAt);
    const p = pace(v);
    // People being served at once: how many are called now, at least one.
    const desks = Math.max(1, serving.length);
    const eta = (i) => (p ? Math.max(1, Math.round(((i + 1) * p.mins) / desks)) : null);
    return {
      waiting: waiting.map((t, i) => ({ ...t, ahead: i, eta: eta(i), waited: now > t.at && t.at > 0 ? Math.floor((now - t.at) / MIN) : 0 })),
      serving,
      done: rows.filter((t) => t.s === 'd').length, gone: rows.filter((t) => t.s === 'x').length,
      finished: rows.filter((t) => t.s === 'd' || t.s === 'x').sort((a, b) => b.endAt - a.endAt),
      count: rows.length, people: waiting.reduce((s, t) => s + t.size, 0),
      next: waiting[0] || null, pace: p, seq: seqOf(v), full: rows.length >= LIMITS.tix,
    };
  }
  /** One number's place, for the customer who types it into the board. */
  function place(v, n, now) {
    const p = plan(v, now);
    const t = rowsOf(v).find((x) => x.n === n);
    if (!t) return { state: n > p.seq ? 'none' : 'old' };
    if (t.s === 'c') return { state: 'called' };
    if (t.s === 'd') return { state: 'done' };
    if (t.s === 'x') return { state: 'gone' };
    const w = p.waiting.find((x) => x.n === n);
    return { state: 'waiting', ahead: w.ahead, eta: w.eta };
  }

  return {
    LIMITS, STATES, DAY, MIN,
    fail, own, tidy, refuse, cleanTitle, cleanName, cleanSize,
    isListId, isKey, isTicketId, parseLink,
    ticketsOf, seqOf, minsOf, cleanList, act, changed, patch, view, board, rowsOf, expired, pace, plan, place,
  };
}));
