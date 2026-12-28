// Kitty's rules, in one file that runs three times: in the page, in
// the server and in the tests. See ../CLAUDE.md.
//
// NO CLOCK AND NO DICE HERE: `now` and every id are handed in, so the same
// book always gives the same answer (tested by reading this source).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.KittyCore = factory();
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const DAY = 86400000;
  const MIN = 60000;
  const LIMITS = { ents: 1500, title: 60, what: 40, by: 24, max: 1000000, undoMins: 15, keepDays: 400 };
  const CURS = ['$', '£', '€', ''];
  const KINDS = ['in', 'out', 'count'];

  /** An error the app means: its words may be shown. */
  function fail(status, message, extra) {
    return Object.assign(new Error(message), { status, expose: true }, extra || {});
  }
  const own = (o, k) => Object.prototype.hasOwnProperty.call(o || {}, k);

  /* ---------------------------------------------------------------- *
   * Text: the book's name, what the money was for, and who.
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
  const cleanTitle = (v) => refuse(v, LIMITS.title, 'the book’s name');

  /* ---------------------------------------------------------------- *
   * Ids and the link
   * ---------------------------------------------------------------- */
  const isListId = (s) => typeof s === 'string' && /^[A-Za-z0-9_-]{16}$/.test(s);
  const isKey = (s) => typeof s === 'string' && /^[A-Za-z0-9_-]{22}$/.test(s);
  /** An entry's id is `e` and eight hex digits: safe as a key inside a
   *  document. */
  const isEntId = (s) => typeof s === 'string' && /^e[0-9a-f]{8}$/.test(s);
  /** "<list id>.<key>", as the link's #fragment carries it. */
  function parseLink(s) {
    const m = /^([A-Za-z0-9_-]{16})\.([A-Za-z0-9_-]{22})$/.exec(typeof s === 'string' ? s : '');
    return m ? { id: m[1], key: m[2] } : null;
  }

  /* ---------------------------------------------------------------- *
   * Money: whole hundredths, so nothing ever meets a fraction.
   * 12.50 is 1250. What is typed is read by its shape.
   * ---------------------------------------------------------------- */
  const isMoney = (n) => typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= LIMITS.max;
  /** "12", "12.5", "12,50", "£12.50" -> hundredths, or null. */
  function parseMoney(v) {
    const s = tidy(typeof v === 'number' ? String(v) : v).replace(/^[$£€]\s?/, '');
    const m = /^(\d{1,5})(?:[.,](\d{1,2}))?$/.exec(s);
    if (!m) return null;
    const n = Number(m[1]) * 100 + (m[2] ? Number(m[2].length === 1 ? `${m[2]}0` : m[2]) : 0);
    return isMoney(n) ? n : null;
  }
  const curOf = (doc) => (doc && CURS.includes(doc.cur) ? doc.cur : '$');
  function showMoney(n, cur) {
    const v = Math.max(0, Math.round(Number(n) || 0));
    const whole = String(Math.floor(v / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    const c = v % 100;
    return `${cur === undefined ? '' : cur}${whole}.${c < 10 ? '0' : ''}${c}`;
  }

  /** A count may find the tin empty: 0 is an amount there, and only there. */
  const isCount = (n) => n === 0 || isMoney(n);
  function parseCount(v) {
    const s = tidy(typeof v === 'number' ? String(v) : v).replace(/^[$£€]\s?/, '');
    return /^0(?:[.,]0{1,2})?$/.test(s) ? 0 : parseMoney(v);
  }
  /** The mark under which the tin wants topping up; 0 is "no mark". */
  const lowOf = (doc) => (doc && isCount(doc.low) ? doc.low : 0);

  /* ---------------------------------------------------------------- *
   * An entry: {k, amt, what, by, at}
   *
   * `k` is `in` (money put in the tin), `out` (money taken out to pay
   * for something) or `count` (what was found in the tin when it was
   * counted). Who is a first name or initials. What it was for is
   * needed when money goes out.
   * ---------------------------------------------------------------- */
  function cleanEnt(d, at) {
    const src = d && typeof d === 'object' ? d : {};
    if (!KINDS.includes(src.k)) throw fail(400, 'In, out or a count?');
    if (src.k === 'count' ? !isCount(src.amt) : !isMoney(src.amt)) throw fail(400, src.k === 'count' ? 'How much is in the tin? Up to 10,000.00.' : 'How much? Up to 10,000.00.');
    const what = refuse(src.what, LIMITS.what, 'what it was for');
    if (src.k === 'out' && !what) throw fail(400, 'What was it for?');
    const by = refuse(src.by, LIMITS.by, 'a name or initials');
    if (!by) throw fail(400, 'Who? A first name or initials.');
    return { k: src.k, amt: src.amt, what, by, at: Number(at) || 0 };
  }
  /** Entries, oldest first. */
  function entsOf(doc) {
    const src = doc && doc.ents && typeof doc.ents === 'object' && !Array.isArray(doc.ents) ? doc.ents : {};
    const out = [];
    for (const id of Object.keys(src)) {
      if (!isEntId(id)) continue;
      const d = src[id];
      if (!d || typeof d !== 'object' || !KINDS.includes(d.k)) continue;
      if (d.k === 'count' ? !isCount(d.amt) : !isMoney(d.amt)) continue;
      const by = tidy(d.by).slice(0, LIMITS.by);
      if (!by) continue;
      out.push({ id, k: d.k, amt: d.amt, what: tidy(d.what).slice(0, LIMITS.what), by, at: Number(d.at) || 0 });
    }
    out.sort((a, b) => (a.at - b.at) || (a.id < b.id ? -1 : 1));
    return out.slice(0, LIMITS.ents);
  }
  /** The book walked from the start: after each entry, what should be in
   *  the tin. A count says what IS in it - the difference is recorded
   *  against that count, and the sums carry on from what was counted.
   *  Money never goes below nothing: an "out" bigger than the tin is read
   *  as taking all of it (the door refuses one, so this is only for a
   *  book that reached here some other way). */
  function walk(ents) {
    let bal = 0;
    return ents.map((e) => {
      const before = bal;
      if (e.k === 'in') bal += e.amt;
      else if (e.k === 'out') bal = Math.max(0, bal - e.amt);
      else bal = e.amt;
      return { ...e, before, bal, diff: e.k === 'count' ? e.amt - before : 0 };
    });
  }
  const balOf = (ents) => { const w = walk(ents); return w.length ? w[w.length - 1].bal : 0; };

  /** What a new book on a link may take from the page: its name, its
   *  sign, its low mark and the entries, each with its own time. Nothing
   *  else posted is read. */
  function cleanList(b, now) {
    const src = b && typeof b === 'object' ? b : {};
    const title = cleanTitle(src.title) || 'Petty cash';
    if (src.cur !== undefined && !CURS.includes(src.cur)) throw fail(400, 'That book could not be read.');
    if (src.low !== undefined && !isCount(src.low)) throw fail(400, 'That book could not be read.');
    const given = src.ents && typeof src.ents === 'object' && !Array.isArray(src.ents) ? src.ents : {};
    const ids = Object.keys(given);
    if (ids.length > LIMITS.ents) throw fail(400, `A book holds ${LIMITS.ents} entries.`);
    const ents = {};
    ids.forEach((id) => {
      if (!isEntId(id)) throw fail(400, 'That book could not be read.');
      const at = Number(given[id] && given[id].at);
      // An entry keeps the time it was made, and cannot be from tomorrow.
      if (!Number.isFinite(at) || at <= 0 || at > now + DAY) throw fail(400, 'That book could not be read.');
      ents[id] = cleanEnt(given[id], at);
    });
    // A book that pays out more than it holds was not made by this page.
    let bal = 0;
    for (const e of entsOf({ ents })) {
      if (e.k === 'out' && e.amt > bal) throw fail(400, 'That book could not be read.');
      bal = e.k === 'in' ? bal + e.amt : e.k === 'out' ? bal - e.amt : e.amt;
    }
    return { title, cur: curOf(src), low: lowOf(src), ents };
  }

  /** One door for every change. Answers {set, del}: dotted keys to write
   *  and to remove. The same thing twice writes nothing. */
  function act(doc, action, ctx) {
    const a = action && typeof action === 'object' ? action : {};
    const now = Number(ctx && ctx.now) || 0;
    const none = { set: {}, del: [] };
    const ents = entsOf(doc);
    const cur = curOf(doc);
    if (a.t === 'ent') {
      // The page chooses the id, so the same tap sent twice writes once.
      // The time is the rules' own, never the page's, and always after
      // the entry before it.
      if (!isEntId(a.id)) throw fail(400, 'That could not be saved.');
      if (ents.some((e) => e.id === a.id)) return none;
      const last = ents.length ? ents[ents.length - 1].at : 0;
      const e = cleanEnt(a.ent, Math.max(now, last + 1));
      if (ents.length >= LIMITS.ents) throw fail(400, `This book is full (${LIMITS.ents} entries). Download it, then start a new one under More.`);
      if (e.k === 'out') {
        const bal = balOf(ents);
        if (e.amt > bal) throw fail(400, bal ? `Only ${showMoney(bal, cur)} should be in the tin. If there is more, count it first.` : 'The book says the tin is empty. Put money in, or count it, first.');
      }
      return { set: { [`ents.${a.id}`]: e }, del: [] };
    }
    if (a.t === 'unent') {
      // Only the newest entry, and only for 15 minutes: after that it is
      // part of the book, and a mistake is put right by a new entry.
      if (!isEntId(a.id)) return none;
      const i = ents.findIndex((e) => e.id === a.id);
      if (i < 0) return none;
      if (i !== ents.length - 1) throw fail(400, 'Only the newest entry can be undone. Put it right with a new entry instead.');
      if (now - ents[i].at > LIMITS.undoMins * MIN) throw fail(400, 'That entry is part of the book now. Put it right with a new entry instead.');
      return { set: {}, del: [`ents.${a.id}`] };
    }
    if (a.t === 'carry') {
      // A new book: every entry goes, and what should be in the tin is
      // brought forward as the first line of the next.
      if (!isEntId(a.id)) throw fail(400, 'That could not be saved.');
      if (!ents.length || ents.some((e) => e.id === a.id)) return none;
      const by = refuse(a.by, LIMITS.by, 'a name or initials');
      if (!by) throw fail(400, 'Who? A first name or initials.');
      const bal = balOf(ents);
      const set = {};
      if (bal > 0) set[`ents.${a.id}`] = { k: 'in', amt: bal, what: 'Brought forward', by, at: now };
      return { set, del: ents.map((e) => `ents.${e.id}`) };
    }
    if (a.t === 'details') {
      const t = cleanTitle(a.title) || 'Petty cash';
      const set = {};
      if (t !== doc.title) set.title = t;
      if (a.cur !== undefined) {
        if (!CURS.includes(a.cur)) throw fail(400, 'Pick one of the signs.');
        if (a.cur !== doc.cur) set.cur = a.cur;
      }
      if (a.low !== undefined) {
        if (!isCount(a.low)) throw fail(400, 'A low mark is an amount, or 0 for none.');
        if (a.low !== doc.low) set.low = a.low;
      }
      return { set, del: [] };
    }
    throw fail(400, 'That is not something this book can do.');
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

  /** What the page is sent: the book, never its link key or anything
   *  else the document holds. `t` is the version, for `?since=`. */
  function view(doc) {
    const ents = {};
    for (const d of entsOf(doc)) { const { id, ...rest } = d; ents[id] = rest; }
    return {
      id: isListId(doc.id) ? doc.id : '',
      title: tidy(doc.title).slice(0, LIMITS.title) || 'Petty cash',
      cur: curOf(doc),
      low: lowOf(doc),
      t: String(Number(doc.v) || 0),
      ents,
    };
  }
  /** Past its keep-by day: 400 days after the last change. */
  function expired(doc, now) {
    const t = Date.parse(doc && doc.updatedAt);
    return !Number.isFinite(t) || now - t > LIMITS.keepDays * DAY;
  }

  /* ---------------------------------------------------------------- *
   * Where the tin stands. Nothing here is stored.
   * ---------------------------------------------------------------- */
  function plan(v, now) {
    const rows = walk(entsOf(v));
    const n = rows.length;
    const bal = n ? rows[n - 1].bal : 0;
    const low = lowOf(v);
    let lastAt = -1;
    rows.forEach((r, i) => { if (r.k === 'count') lastAt = i; });
    const since = rows.slice(lastAt + 1);
    const sum = (list, k) => list.reduce((s, r) => s + (r.k === k ? r.amt : 0), 0);
    const counts = rows.filter((r) => r.k === 'count');
    return {
      // Newest first; only the newest can be undone, for 15 minutes.
      rows: rows.map((r, i) => ({ ...r, undo: i === n - 1 && now - r.at <= LIMITS.undoMins * MIN })).reverse(),
      count: n, bal, low,
      isLow: low > 0 && n > 0 && bal < low,
      last: lastAt < 0 ? null : { at: rows[lastAt].at, amt: rows[lastAt].amt, diff: rows[lastAt].diff, by: rows[lastAt].by },
      since: { n: since.length, ins: since.filter((r) => r.k === 'in').length, outs: since.filter((r) => r.k === 'out').length, inAmt: sum(since, 'in'), outAmt: sum(since, 'out') },
      // Every count that did not match, added up over the life of the book.
      short: counts.reduce((s, r) => s + (r.diff < 0 ? -r.diff : 0), 0),
      over: counts.reduce((s, r) => s + (r.diff > 0 ? r.diff : 0), 0),
      totalIn: sum(rows, 'in'), totalOut: sum(rows, 'out'),
      full: n >= LIMITS.ents,
      cur: curOf(v),
    };
  }
  /** "to the cent", "$2.50 short", "$1.00 over". */
  function sayDiff(diff, cur) {
    if (!diff) return 'to the cent';
    return `${showMoney(Math.abs(diff), cur)} ${diff < 0 ? 'short' : 'over'}`;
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
  /** Money for a spreadsheet: digits and a point, no sign, no commas. */
  const plain = (n) => showMoney(n).replace(/,/g, '');
  /** The book as a spreadsheet, oldest first. `stamp(at)` is the page's:
   *  it turns a time into the office's own date and time, as two cells. */
  function csv(v, now, stamp) {
    const p = plan(v, now);
    const lines = [['Date', 'Time', 'Type', 'In', 'Out', 'Counted', 'Difference', 'Balance', 'What for', 'Who'].join(',')];
    for (const r of p.rows.slice().reverse()) {
      const [d, t] = stamp(r.at);
      lines.push([cell(d), cell(t), r.k === 'in' ? 'In' : r.k === 'out' ? 'Out' : 'Count',
        r.k === 'in' ? plain(r.amt) : '', r.k === 'out' ? plain(r.amt) : '', r.k === 'count' ? plain(r.amt) : '',
        r.k === 'count' ? `${r.diff < 0 ? '-' : ''}${plain(Math.abs(r.diff))}` : '', plain(r.bal), cell(r.what), cell(r.by)].join(','));
    }
    return `${lines.join('\r\n')}\r\n`;
  }

  return {
    LIMITS, CURS, KINDS, DAY, MIN,
    fail, own, tidy, refuse, cleanTitle,
    isListId, isKey, isEntId, parseLink,
    isMoney, isCount, parseMoney, parseCount, showMoney, curOf, lowOf,
    cleanEnt, entsOf, walk, balOf, cleanList, act, changed, patch, view, expired, plan, sayDiff, cell, csv,
  };
}));
