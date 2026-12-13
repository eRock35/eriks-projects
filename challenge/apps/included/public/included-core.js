// Included's rules, in one file that runs three times: in the page, in the
// server and in the tests. See ../CLAUDE.md.
//
// NO CLOCK AND NO DICE HERE: `now`, today and every id are handed in, so
// the same list and the same tap always give the same answer (tested by
// reading this source).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.IncludedCore = factory();
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const DAY = 86400000;
  const LIMITS = { items: 60, name: 60, who: 24, title: 60, count: 12, keepDays: 60 };

  /** An error the app means: its words may be shown. */
  function fail(status, message, extra) {
    return Object.assign(new Error(message), { status, expose: true }, extra || {});
  }
  const own = (o, k) => Object.prototype.hasOwnProperty.call(o || {}, k);

  /* ---------------------------------------------------------------- *
   * The batteries a present can take. `pack` is how they are usually
   * sold, which is all "3 packs of 4" comes from.
   * ---------------------------------------------------------------- */
  const CELLS = [
    { id: 'aa', label: 'AA', pack: 4 },
    { id: 'aaa', label: 'AAA', pack: 4 },
    { id: 'c', label: 'C', pack: 2 },
    { id: 'd', label: 'D', pack: 2 },
    { id: 'v9', label: '9V', pack: 1 },
    { id: 'cr2032', label: 'CR2032 coin cell', pack: 1 },
    { id: 'lr44', label: 'LR44 button cell', pack: 1 },
  ];
  const cellOf = (id) => CELLS.find((c) => c.id === id) || null;
  /** Minutes of building a present may be given. */
  const BUILD = [0, 10, 20, 30, 45, 60, 90, 120];

  /** Usual guesses, to save typing. The page says to check the box. */
  const PRESETS = [
    { id: 'rc', label: 'Remote-control car', cell: 'aa', n: 6, tool: true },
    { id: 'plush', label: 'Talking toy', cell: 'aaa', n: 3, tool: true },
    { id: 'console', label: 'Games console', cell: '', n: 0, charge: true, update: true },
    { id: 'tablet', label: 'Tablet', cell: '', n: 0, charge: true, update: true },
    { id: 'bike', label: 'Bike', cell: '', n: 0, build: 60, tool: true },
    { id: 'dollhouse', label: 'Doll’s house', cell: '', n: 0, build: 45, tool: true },
    { id: 'train', label: 'Train set', cell: 'aa', n: 4, build: 20, tool: true },
    { id: 'walkie', label: 'Walkie-talkies', cell: 'aaa', n: 6 },
    { id: 'headphones', label: 'Headphones', cell: '', n: 0, charge: true },
    { id: 'watch', label: 'Smart watch', cell: '', n: 0, charge: true, update: true },
    { id: 'lights', label: 'Fairy lights', cell: 'aa', n: 3 },
    { id: 'torch', label: 'Torch', cell: 'aaa', n: 3 },
    { id: 'game', label: 'Board game with a timer', cell: 'aaa', n: 2 },
    { id: 'drone', label: 'Drone', cell: 'aa', n: 2, charge: true },
    { id: 'keyboard', label: 'Toy keyboard', cell: 'aa', n: 4, tool: true },
    { id: 'scale', label: 'Kitchen scales', cell: 'cr2032', n: 1 },
  ];

  /* ---------------------------------------------------------------- *
   * Text. Three free-text fields exist: what a present is called, a first
   * name, and the list's name. Anything that looks like a way to reach a
   * person, or like markup, is refused with a reason - never quietly
   * changed.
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
  const cleanName = (v) => refuse(v, LIMITS.name, 'the present’s name');
  const cleanWho = (v) => refuse(v, LIMITS.who, 'a first name');
  const cleanTitle = (v) => refuse(v, LIMITS.title, 'the list’s name');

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
  /** The next December 25 on or after today. */
  function nextBigDay(today) {
    const y = Number(String(today).slice(0, 4));
    const d = `${y}-12-25`;
    return dayNum(today) <= dayNum(d) ? d : `${y + 1}-12-25`;
  }
  /** The day a list is for: any real day from a month ago to 400 days on. */
  function cleanWhen(v, today) {
    if (!isDay(v)) throw fail(400, 'Pick the day it has to be ready for.');
    const n = daysTo(v, today);
    if (n < -31 || n > 400) throw fail(400, 'Pick a day within the next year or so.');
    return v;
  }
  const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  function dayWords(s) {
    if (!isDay(s)) return '';
    const d = new Date(`${s}T00:00:00Z`);
    return `${WEEKDAYS[d.getUTCDay()]}, ${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}`;
  }
  function countdown(when, today) {
    const n = daysTo(when, today);
    if (n === null) return '';
    if (n > 1) return `${n} days to go`;
    if (n === 1) return 'It’s tomorrow';
    if (n === 0) return 'It’s today';
    return 'The day has passed';
  }

  /* ---------------------------------------------------------------- *
   * Ids and the link
   * ---------------------------------------------------------------- */
  const isListId = (s) => typeof s === 'string' && /^[A-Za-z0-9_-]{16}$/.test(s);
  const isKey = (s) => typeof s === 'string' && /^[A-Za-z0-9_-]{22}$/.test(s);
  /** A present's id: `g` and eight hex digits - safe as a key in a document. */
  const isItemId = (s) => typeof s === 'string' && /^g[0-9a-f]{8}$/.test(s);
  /** "<list id>.<key>", as the link's #fragment carries it. */
  function parseLink(s) {
    const m = /^([A-Za-z0-9_-]{16})\.([A-Za-z0-9_-]{22})$/.exec(typeof s === 'string' ? s : '');
    return m ? { id: m[1], key: m[2] } : null;
  }

  /* ---------------------------------------------------------------- *
   * A present
   *
   *   {name, who, cell, n, inc, charge, build, tool, update,
   *    done: {b, c, a, u}, at}
   *
   * `cell` is a battery id or '' (takes none); `n` how many; `inc` they
   * are in the box. `done` holds only what is true: b = batteries bought,
   * c = charged, a = built, u = updated and set up.
   * ---------------------------------------------------------------- */
  const NEEDS = ['b', 'c', 'a', 'u'];
  function cleanItem(b, at) {
    const src = b && typeof b === 'object' ? b : {};
    const name = cleanName(src.name);
    if (!name) throw fail(400, 'Type what the present is.');
    const cell = typeof src.cell === 'string' && cellOf(src.cell) ? src.cell : '';
    if (typeof src.cell === 'string' && src.cell && !cell) throw fail(400, 'Pick a battery from the list.');
    let n = 0;
    if (cell) {
      n = Number(src.n);
      if (!Number.isInteger(n) || n < 1 || n > LIMITS.count) throw fail(400, `How many batteries? 1 to ${LIMITS.count}.`);
    }
    const build = Number(src.build) || 0;
    if (!BUILD.includes(build)) throw fail(400, 'Pick how long it takes to build from the list.');
    return {
      name, who: cleanWho(src.who), cell, n,
      inc: Boolean(cell && src.inc === true),
      charge: src.charge === true, build, tool: src.tool === true, update: src.update === true,
      done: {}, at: Number(at) || 0,
    };
  }
  /** What a present still asks of you, in the order the page lists it. */
  function needsOf(it) {
    const out = [];
    if (it.cell && !it.inc) out.push('b');
    if (it.charge) out.push('c');
    if (it.build) out.push('a');
    if (it.update) out.push('u');
    return out;
  }
  const doneOf = (it) => (it && it.done && typeof it.done === 'object' ? it.done : {});
  const isReady = (it) => needsOf(it).every((k) => doneOf(it)[k] === true);
  function needLabel(it, k) {
    if (k === 'b') return `${it.n} ${cellOf(it.cell).label}`;
    if (k === 'c') return 'Charge';
    if (k === 'a') return `Build · ${minutes(it.build)}`;
    return 'Update';
  }
  function minutes(m) {
    if (m < 60) return `${m} min`;
    const h = Math.floor(m / 60), r = m % 60;
    return r ? `${h} h ${r} min` : `${h} h`;
  }
  /** Every present on a list, cleaned on every read, oldest first. */
  function itemsOf(doc) {
    const src = doc && doc.items && typeof doc.items === 'object' ? doc.items : {};
    const out = [];
    for (const id of Object.keys(src)) {
      if (!isItemId(id)) continue;
      const raw = src[id];
      let it;
      try { it = cleanItem(raw, raw && raw.at); } catch (e) { continue; }
      const d = raw && raw.done && typeof raw.done === 'object' ? raw.done : {};
      for (const k of needsOf(it)) if (d[k] === true) it.done[k] = true;
      out.push({ id, ...it });
    }
    out.sort((a, b) => (a.at - b.at) || (a.id < b.id ? -1 : 1));
    return out.slice(0, LIMITS.items);
  }

  /* ---------------------------------------------------------------- *
   * A list
   * ---------------------------------------------------------------- */
  /** What a new list may take from the page: its name, its day, spares
   *  and presents. Nothing else posted is read. */
  function cleanList(b, today, now) {
    const src = b && typeof b === 'object' ? b : {};
    const title = cleanTitle(src.title) || 'Our list';
    const when = src.when === undefined || src.when === '' ? nextBigDay(today) : cleanWhen(src.when, today);
    const items = {};
    const given = src.items && typeof src.items === 'object' && !Array.isArray(src.items) ? src.items : {};
    const ids = Object.keys(given);
    if (ids.length > LIMITS.items) throw fail(400, `A list holds ${LIMITS.items} presents.`);
    let i = 0;
    for (const id of ids) {
      if (!isItemId(id)) throw fail(400, 'That list could not be read.');
      const raw = given[id];
      const it = cleanItem(raw, Number(raw && raw.at) || now + i);
      const d = raw && raw.done && typeof raw.done === 'object' ? raw.done : {};
      for (const k of needsOf(it)) if (d[k] === true) it.done[k] = true;
      items[id] = it;
      i++;
    }
    return { title, when, spare: src.spare === true, items };
  }

  /** One door for every change. Answers {set, del}: dotted keys to write
   *  and to remove. The same thing twice writes nothing. */
  function act(doc, action, ctx) {
    const a = action && typeof action === 'object' ? action : {};
    const now = Number(ctx && ctx.now) || 0;
    const today = ctx && ctx.today;
    const items = itemsOf(doc);
    const find = (id) => (isItemId(id) ? items.find((it) => it.id === id) : null);
    const none = { set: {}, del: [] };
    if (a.t === 'add') {
      if (!isItemId(a.id)) throw fail(400, 'That could not be added.');
      if (find(a.id)) return none; // the same tap, sent twice
      const it = cleanItem(a.item, now);
      if (items.length >= LIMITS.items) throw fail(400, `A list holds ${LIMITS.items} presents. Take one off first.`);
      return { set: { [`items.${a.id}`]: it }, del: [] };
    }
    if (a.t === 'edit') {
      const cur = find(a.id);
      if (!cur) throw fail(404, 'That present is not on the list any more.');
      const it = cleanItem(a.item, cur.at);
      for (const k of needsOf(it)) if (cur.done[k] === true) it.done[k] = true;
      const { id: _id, ...was } = cur;
      if (JSON.stringify(was) === JSON.stringify(it)) return none;
      return { set: { [`items.${a.id}`]: it }, del: [] };
    }
    if (a.t === 'tick') {
      const cur = find(a.id);
      if (!cur) throw fail(404, 'That present is not on the list any more.');
      if (!NEEDS.includes(a.k) || !needsOf(cur).includes(a.k)) throw fail(400, 'That present does not need that.');
      const on = a.on === true;
      if ((cur.done[a.k] === true) === on) return none;
      return on ? { set: { [`items.${a.id}.done.${a.k}`]: true }, del: [] } : { set: {}, del: [`items.${a.id}.done.${a.k}`] };
    }
    if (a.t === 'got') {
      // Every present that takes this battery, bought (or not) in one tap.
      if (!cellOf(a.cell)) throw fail(400, 'Pick a battery from the list.');
      const on = a.on === true;
      const out = { set: {}, del: [] };
      for (const it of items) {
        if (it.cell !== a.cell || it.inc || (it.done.b === true) === on) continue;
        if (on) out.set[`items.${it.id}.done.b`] = true; else out.del.push(`items.${it.id}.done.b`);
      }
      return out;
    }
    if (a.t === 'del') {
      if (!find(a.id)) return none;
      return { set: {}, del: [`items.${a.id}`] };
    }
    if (a.t === 'details') {
      const set = {};
      if (a.title !== undefined) { const t = cleanTitle(a.title) || 'Our list'; if (t !== doc.title) set.title = t; }
      if (a.when !== undefined) { const w = cleanWhen(a.when, today); if (w !== doc.when) set.when = w; }
      if (a.spare !== undefined) { const s = a.spare === true; if (s !== (doc.spare === true)) set.spare = s; }
      return { set, del: [] };
    }
    throw fail(400, 'That is not something this list can do.');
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

  /** What the page is sent: the list, never its link key or anything else
   *  the document holds. `t` is the version, for `?since=`. */
  function view(doc) {
    const items = {};
    for (const it of itemsOf(doc)) { const { id, ...rest } = it; items[id] = rest; }
    return {
      id: isListId(doc.id) ? doc.id : '',
      title: tidy(doc.title).slice(0, LIMITS.title) || 'Our list',
      when: isDay(doc.when) ? doc.when : '',
      spare: doc.spare === true,
      t: String(Number(doc.v) || 0),
      items,
    };
  }
  /** Past its keep-by day: 60 days after the last change. */
  function expired(doc, now) {
    const t = Date.parse(doc && doc.updatedAt);
    return !Number.isFinite(t) || now - t > LIMITS.keepDays * DAY;
  }

  /* ---------------------------------------------------------------- *
   * Where things stand. Nothing here is stored: it is worked out from the
   * list on every read.
   * ---------------------------------------------------------------- */
  function plan(v, today) {
    const items = itemsOf(v);
    const label = (it) => (it.who ? `${it.name} (${it.who})` : it.name);
    // What to buy: only batteries that are not in the box.
    const shop = [];
    for (const c of CELLS) {
      const rows = items.filter((it) => it.cell === c.id && !it.inc);
      if (!rows.length) continue;
      const left = rows.filter((it) => it.done.b !== true);
      const need = left.reduce((s, it) => s + it.n, 0);
      // Spares: one more pack of the two sizes everything runs on.
      const spare = v.spare === true && need > 0 && (c.id === 'aa' || c.id === 'aaa') ? c.pack : 0;
      const total = need + spare;
      shop.push({
        cell: c.id, label: c.label, pack: c.pack, need, spare, total,
        packs: Math.ceil(total / c.pack),
        got: left.length === 0,
        bought: rows.reduce((s, it) => s + (it.done.b === true ? it.n : 0), 0),
        for: rows.map((it) => ({ id: it.id, label: label(it), n: it.n, done: it.done.b === true })),
      });
    }
    const pick = (k, test) => items.filter(test).map((it) => ({ id: it.id, label: label(it), done: it.done[k] === true, build: it.build }));
    const charge = pick('c', (it) => it.charge);
    const build = pick('a', (it) => it.build > 0);
    const update = pick('u', (it) => it.update);
    const buildLeft = build.filter((r) => !r.done).reduce((s, r) => s + r.build, 0);
    // A screwdriver, for as long as something that needs one is not ready.
    const tools = items.filter((it) => it.tool && !isReady(it)).map(label);
    const boxed = items.filter((it) => it.cell && it.inc).map(label);
    const ready = items.filter(isReady).length;
    const toBuy = shop.reduce((s, r) => s + r.total, 0);
    const left = charge.concat(build, update).filter((r) => !r.done).length;
    return {
      items, shop, charge, build, update, tools, boxed,
      buildLeft, buildWords: buildLeft ? minutes(buildLeft) : '',
      count: items.length, ready, toBuy, left,
      allReady: items.length > 0 && ready === items.length,
      days: daysTo(v.when, today), countdown: countdown(v.when, today), dayWords: dayWords(v.when),
    };
  }

  /** The shopping list, as words to paste into a message or a note. */
  function shopText(v, today) {
    const p = plan(v, today);
    const lines = [`Batteries for ${v.title || 'our list'}`];
    const rows = p.shop.filter((r) => r.total > 0);
    if (!rows.length) lines.push(p.shop.length ? 'All bought.' : 'Nothing to buy.');
    for (const r of rows) {
      const packs = r.pack > 1 ? ` - ${r.packs} ${r.packs === 1 ? 'pack' : 'packs'} of ${r.pack}` : '';
      lines.push(`${r.total} x ${r.label}${packs}${r.spare ? ` (${r.spare} spare)` : ''}`);
    }
    if (p.tools.length) lines.push('And a small cross-head screwdriver.');
    return lines.join('\n');
  }

  return {
    LIMITS, CELLS, BUILD, PRESETS, NEEDS, DAY,
    fail, own, tidy, refuse, cleanName, cleanWho, cleanTitle,
    isDay, daysTo, nextBigDay, cleanWhen, dayWords, countdown,
    isListId, isKey, isItemId, parseLink,
    cellOf, cleanItem, needsOf, isReady, needLabel, minutes, itemsOf,
    cleanList, act, changed, patch, view, expired, plan, shopText,
  };
}));
