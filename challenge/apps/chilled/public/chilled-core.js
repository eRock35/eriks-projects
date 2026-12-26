// Chilled's rules, in one file that runs three times: in the page, in
// the server and in the tests. See ../CLAUDE.md.
//
// NO CLOCK AND NO DICE HERE: `now` and every id are handed in, so the same
// log always gives the same answer (tested by reading this source).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.ChilledCore = factory();
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const DAY = 86400000;
  const HOUR = 3600000;
  const MIN = 60000;
  const LIMITS = { units: 20, reads: 2000, title: 60, name: 30, who: 24, note: 80, undoMins: 15, keepReadDays: 120, keepDays: 400 };
  const EVERY = [4, 6, 8, 12, 24];

  /** An error the app means: its words may be shown. */
  function fail(status, message, extra) {
    return Object.assign(new Error(message), { status, expose: true }, extra || {});
  }
  const own = (o, k) => Object.prototype.hasOwnProperty.call(o || {}, k);

  /* ---------------------------------------------------------------- *
   * Text: the kitchen's name, a unit's name, who checked, and a note.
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
  const cleanTitle = (v) => refuse(v, LIMITS.title, 'the kitchen’s name');
  const fold = (s) => tidy(s).toLowerCase();

  /* ---------------------------------------------------------------- *
   * Ids and the links
   * ---------------------------------------------------------------- */
  const isListId = (s) => typeof s === 'string' && /^[A-Za-z0-9_-]{16}$/.test(s);
  const isKey = (s) => typeof s === 'string' && /^[A-Za-z0-9_-]{22}$/.test(s);
  /** A unit's id is `u` and eight hex digits; a reading's is `r` and
   *  eight: safe as keys inside a document. */
  const isUnitId = (s) => typeof s === 'string' && /^u[0-9a-f]{8}$/.test(s);
  const isReadId = (s) => typeof s === 'string' && /^r[0-9a-f]{8}$/.test(s);
  /** "<list id>.<key>", as the link's #fragment carries it. */
  function parseLink(s) {
    const m = /^([A-Za-z0-9_-]{16})\.([A-Za-z0-9_-]{22})$/.exec(typeof s === 'string' ? s : '');
    return m ? { id: m[1], key: m[2] } : null;
  }

  /* ---------------------------------------------------------------- *
   * Temperatures are whole tenths of a degree: 4.5 is 45, -18 is -180.
   * No sum here ever meets a floating-point fraction.
   * ---------------------------------------------------------------- */
  const T_MIN = -900, T_MAX = 3000;
  const isTemp = (n) => typeof n === 'number' && Number.isInteger(n) && n >= T_MIN && n <= T_MAX;
  /** What someone typed, as tenths: "4", "4.5", "4,5", "-18", "−18.0".
   *  Null when it is not a temperature with at most one decimal place. */
  function parseTemp(s) {
    const m = /^([-−]?)(\d{1,3})(?:[.,](\d))?$/.exec(typeof s === 'string' ? s.trim() : '');
    if (!m) return null;
    const n = (Number(m[2]) * 10 + Number(m[3] || 0)) * (m[1] ? -1 : 1);
    return isTemp(n) ? n : null;
  }
  /** Tenths, as words: 45 is "4.5", -180 is "-18.0". */
  function showTemp(n) {
    const a = Math.abs(n);
    return `${n < 0 ? '-' : ''}${Math.floor(a / 10)}.${a % 10}`;
  }
  const degOf = (doc) => (doc && doc.deg === 'F' ? 'F' : 'C');
  const everyOf = (doc) => (EVERY.includes(doc && doc.every) ? doc.every : 12);

  /* ---------------------------------------------------------------- *
   * A unit: {name, kind, limit, gone, at}
   *
   * `kind` is 'cold' (a fridge or a freezer: a reading ABOVE the limit
   * is out of range) or 'hot' (a hot-hold: a reading BELOW it is). The
   * limit is the kitchen's own number - none is built in.
   * ---------------------------------------------------------------- */
  const KINDS = [
    { id: 'cold', label: 'Fridge or freezer', rule: 'at or below' },
    { id: 'hot', label: 'Hot hold', rule: 'at or above' },
  ];
  const kindOf = (id) => KINDS.find((k) => k.id === id) || null;
  function cleanUnit(d) {
    const src = d && typeof d === 'object' ? d : {};
    const name = refuse(src.name, LIMITS.name, 'the unit’s name');
    if (!name) throw fail(400, 'What do you call it? “Walk-in fridge”, “Freezer 2”.');
    if (!kindOf(src.kind)) throw fail(400, 'Is it keeping things cold, or hot?');
    if (!isTemp(src.limit)) throw fail(400, 'What is its limit? A temperature, like 5 or -18.');
    return { name, kind: src.kind, limit: src.limit };
  }
  function unitsOf(doc) {
    const src = doc && doc.units && typeof doc.units === 'object' && !Array.isArray(doc.units) ? doc.units : {};
    const out = [];
    for (const id of Object.keys(src)) {
      if (!isUnitId(id)) continue;
      const d = src[id];
      if (!d || typeof d !== 'object' || !kindOf(d.kind) || !isTemp(d.limit)) continue;
      const name = tidy(d.name).slice(0, LIMITS.name);
      if (!name) continue;
      out.push({ id, name, kind: d.kind, limit: d.limit, gone: d.gone === true, at: Number(d.at) || 0 });
    }
    out.sort((a, b) => (a.at - b.at) || (a.id < b.id ? -1 : 1));
    return out.slice(0, LIMITS.units);
  }
  /** Out of range: too warm for a cold unit, too cool for a hot one. */
  const isOut = (unit, temp) => (unit.kind === 'hot' ? temp < unit.limit : temp > unit.limit);

  /* ---------------------------------------------------------------- *
   * A reading: {u, temp, by, note, at}
   *
   * Which unit, the temperature, who checked (a first name or initials),
   * what was done about it if anything, and when - the time is the
   * rules', never the page's.
   * ---------------------------------------------------------------- */
  function cleanRead(d) {
    const src = d && typeof d === 'object' ? d : {};
    if (!isUnitId(src.u)) throw fail(400, 'Which fridge?');
    if (!isTemp(src.temp)) throw fail(400, 'What does it read? A temperature, like 3.5 or -19.');
    const by = refuse(src.by, LIMITS.who, 'your name or initials');
    if (!by) throw fail(400, 'Who checked it? A first name or initials.');
    const note = refuse(src.note === undefined || src.note === null ? '' : src.note, LIMITS.note, 'the note');
    return { u: src.u, temp: src.temp, by, note };
  }
  function readsOf(doc) {
    const src = doc && doc.reads && typeof doc.reads === 'object' && !Array.isArray(doc.reads) ? doc.reads : {};
    const out = [];
    for (const id of Object.keys(src)) {
      if (!isReadId(id)) continue;
      const d = src[id];
      if (!d || typeof d !== 'object' || !isUnitId(d.u) || !isTemp(d.temp)) continue;
      const at = Number(d.at) || 0;
      if (at <= 0) continue;
      out.push({ id, u: d.u, temp: d.temp, by: tidy(d.by).slice(0, LIMITS.who), note: tidy(d.note).slice(0, LIMITS.note), at });
    }
    out.sort((a, b) => (a.at - b.at) || (a.id < b.id ? -1 : 1));
    return out.slice(-LIMITS.reads);
  }

  /** What a new log on a link may take from the page: its name, its
   *  settings, the units and the readings it already holds. Nothing else
   *  posted is read. A reading must belong to a unit that is there. */
  function cleanList(b, now) {
    const src = b && typeof b === 'object' ? b : {};
    const title = cleanTitle(src.title) || 'Our kitchen';
    const deg = src.deg === undefined ? 'C' : src.deg;
    if (deg !== 'C' && deg !== 'F') throw fail(400, 'Degrees: C or F.');
    const every = src.every === undefined ? 12 : src.every;
    if (!EVERY.includes(every)) throw fail(400, 'Check every 4, 6, 8, 12 or 24 hours.');
    const gu = src.units && typeof src.units === 'object' && !Array.isArray(src.units) ? src.units : {};
    const uids = Object.keys(gu);
    if (uids.length > LIMITS.units) throw fail(400, `A log holds ${LIMITS.units} units.`);
    const units = {};
    uids.forEach((id, i) => {
      if (!isUnitId(id)) throw fail(400, 'That log could not be read.');
      const d = gu[id] && typeof gu[id] === 'object' ? gu[id] : {};
      units[id] = { ...cleanUnit(d), gone: d.gone === true, at: Number(d.at) || now + i };
    });
    const gr = src.reads && typeof src.reads === 'object' && !Array.isArray(src.reads) ? src.reads : {};
    const rids = Object.keys(gr);
    if (rids.length > LIMITS.reads) throw fail(400, `A log holds ${LIMITS.reads} readings.`);
    const reads = {};
    for (const id of rids) {
      const d = gr[id] && typeof gr[id] === 'object' ? gr[id] : {};
      const at = Number(d.at);
      if (!isReadId(id) || !Number.isFinite(at) || at <= 0 || at > now + DAY) throw fail(400, 'That log could not be read.');
      const r = cleanRead(d);
      if (!own(units, r.u)) throw fail(400, 'That log could not be read.');
      reads[id] = { ...r, at: Math.floor(at) };
    }
    return { title, deg, every, units, reads };
  }

  /** One door for every change. Answers {set, del}: dotted keys to write
   *  and to remove. The same thing twice writes nothing. */
  function act(doc, action, ctx) {
    const a = action && typeof action === 'object' ? action : {};
    const now = Number(ctx && ctx.now) || 0;
    const none = { set: {}, del: [] };
    const units = unitsOf(doc), reads = readsOf(doc);
    if (a.t === 'unit') {
      // Add a unit, or correct one: the page chooses the id, so the same
      // tap sent twice adds once.
      if (!isUnitId(a.id)) throw fail(400, 'That unit could not be saved.');
      const cur = units.find((u) => u.id === a.id);
      const d = cleanUnit(a.unit);
      if (units.some((u) => u.id !== a.id && !u.gone && fold(u.name) === fold(d.name))) throw fail(400, 'Another unit has that name.');
      if (cur) {
        const set = {};
        for (const k of ['name', 'kind', 'limit']) if (d[k] !== cur[k]) set[`units.${a.id}.${k}`] = d[k];
        return { set, del: [] };
      }
      if (units.length >= LIMITS.units) throw fail(400, `A log holds ${LIMITS.units} units.`);
      return { set: { [`units.${a.id}`]: { ...d, gone: false, at: now } }, del: [] };
    }
    if (a.t === 'retire') {
      // A unit taken out of use is not deleted: its readings are the
      // record, and they keep its name.
      const u = isUnitId(a.id) ? units.find((x) => x.id === a.id) : null;
      if (!u) throw fail(404, 'That unit is not in the log.');
      if (typeof a.on !== 'boolean') throw fail(400, 'In use, or not?');
      if (!a.on && units.some((x) => x.id !== u.id && !x.gone && fold(x.name) === fold(u.name))) throw fail(400, 'Another unit has that name now.');
      return u.gone === a.on ? none : { set: { [`units.${a.id}.gone`]: a.on }, del: [] };
    }
    if (a.t === 'read') {
      // A reading. When it was taken is now - whatever the page says.
      if (!isReadId(a.id)) throw fail(400, 'That reading could not be saved.');
      if (reads.some((r) => r.id === a.id)) return none;
      const r = cleanRead(a.read);
      const u = units.find((x) => x.id === r.u);
      if (!u || u.gone) throw fail(400, 'That unit is not in use.');
      if (reads.length >= LIMITS.reads) throw fail(400, `The log is full: ${LIMITS.reads} readings. Clear the old ones under More.`);
      return { set: { [`reads.${a.id}`]: { ...r, at: now } }, del: [] };
    }
    if (a.t === 'unread') {
      // A slip of the thumb can be taken back for a quarter of an hour.
      // After that it is part of the record: log a new reading instead.
      const r = isReadId(a.id) ? reads.find((x) => x.id === a.id) : null;
      if (!r) return none;
      if (now - r.at > LIMITS.undoMins * MIN) throw fail(400, 'That reading is part of the record now. Log a new one instead.');
      return { set: {}, del: [`reads.${a.id}`] };
    }
    if (a.t === 'trim') {
      // Readings older than the keep-by days leave the log.
      return { set: {}, del: reads.filter((r) => now - r.at > LIMITS.keepReadDays * DAY).map((r) => `reads.${r.id}`) };
    }
    if (a.t === 'details') {
      const set = {};
      if (a.title !== undefined) { const t = cleanTitle(a.title) || 'Our kitchen'; if (t !== doc.title) set.title = t; }
      if (a.every !== undefined) {
        if (!EVERY.includes(a.every)) throw fail(400, 'Check every 4, 6, 8, 12 or 24 hours.');
        if (a.every !== everyOf(doc) || !own(doc, 'every')) set.every = a.every;
      }
      if (a.deg !== undefined) {
        if (a.deg !== 'C' && a.deg !== 'F') throw fail(400, 'Degrees: C or F.');
        if (a.deg !== degOf(doc)) {
          // Changing the scale would relabel every number already logged.
          if (units.length || reads.length) throw fail(400, 'The scale is fixed once there is a unit or a reading: every number in the log is in it.');
          set.deg = a.deg;
        }
      }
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

  /** What a page is sent - a staff phone's and the read-only link's alike:
   *  the log, never a link key or anything else the document holds. `t`
   *  is the version, for `?since=`. */
  function view(doc) {
    const units = {}, reads = {};
    for (const u of unitsOf(doc)) { const { id, ...rest } = u; units[id] = rest; }
    for (const r of readsOf(doc)) { const { id, ...rest } = r; reads[id] = rest; }
    return {
      id: isListId(doc.id) ? doc.id : '',
      title: tidy(doc.title).slice(0, LIMITS.title) || 'Our kitchen',
      deg: degOf(doc), every: everyOf(doc),
      t: String(Number(doc.v) || 0),
      units, reads,
    };
  }
  /** Past its keep-by day: 400 days after the last change. */
  function expired(doc, now) {
    const t = Date.parse(doc && doc.updatedAt);
    return !Number.isFinite(t) || now - t > LIMITS.keepDays * DAY;
  }

  /* ---------------------------------------------------------------- *
   * Where the log stands. Nothing here is stored.
   * ---------------------------------------------------------------- */
  function plan(v, now) {
    const units = unitsOf(v), reads = readsOf(v), every = everyOf(v);
    const byUnit = new Map(units.map((u) => [u.id, u]));
    // Every reading with its unit's name and whether it was in range, by
    // the unit's limit as it is now. Newest first.
    const rows = reads.filter((r) => byUnit.has(r.u)).map((r) => {
      const u = byUnit.get(r.u);
      return { ...r, name: u.name, kind: u.kind, limit: u.limit, out: isOut(u, r.temp), undo: now - r.at <= LIMITS.undoMins * MIN };
    }).reverse();
    const inUse = units.filter((u) => !u.gone).map((u) => {
      const last = rows.find((r) => r.u === u.id) || null;
      const hours = last ? Math.floor((now - last.at) / HOUR) : null;
      const due = !last || now - last.at >= every * HOUR;
      // Out of range comes first; then a check that is due; then fine.
      const state = last && last.out ? 'out' : due ? 'due' : 'ok';
      return { ...u, last, hours, due, state };
    });
    const week = rows.filter((r) => now - r.at <= 7 * DAY);
    return {
      units: inUse, retired: units.filter((u) => u.gone), rows, every, deg: degOf(v),
      out: inUse.filter((u) => u.state === 'out'), due: inUse.filter((u) => u.due),
      allOk: inUse.length > 0 && inUse.every((u) => u.state === 'ok'),
      count: reads.length, week: { checks: week.length, out: week.filter((r) => r.out).length },
      old: reads.filter((r) => now - r.at > LIMITS.keepReadDays * DAY).length,
      full: reads.length >= LIMITS.reads, unitsFull: units.length >= LIMITS.units,
    };
  }
  /** One cell of the spreadsheet: quoted when it holds a comma, a quote or
   *  a line break - and a cell that starts with =, +, - or an at-sign gets
   *  a leading apostrophe, so a note cannot run as a formula. A number
   *  (a temperature, which may be negative) is passed as a number and is
   *  left alone. */
  function cell(v) {
    if (typeof v === 'number') return String(v);
    let s = String(v == null ? '' : v);
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  }
  /** The log as a spreadsheet, oldest first. `stamp(at)` is the page's:
   *  it turns a time into the kitchen's own date and time, as two cells. */
  function csv(v, now, stamp) {
    const p = plan(v, now);
    const lines = [['Date', 'Time', 'Unit', `Temperature (${p.deg})`, `Limit (${p.deg})`, 'In range', 'Checked by', 'Note'].join(',')];
    for (const r of p.rows.slice().reverse()) {
      const [d, t] = stamp(r.at);
      lines.push([cell(d), cell(t), cell(r.name), showTemp(r.temp), `${r.kind === 'hot' ? '>=' : '<='} ${showTemp(r.limit)}`, r.out ? 'NO' : 'yes', cell(r.by), cell(r.note)].join(','));
    }
    return `${lines.join('\r\n')}\r\n`;
  }

  return {
    LIMITS, EVERY, KINDS, DAY, HOUR, MIN,
    fail, own, tidy, refuse, cleanTitle, fold,
    isListId, isKey, isUnitId, isReadId, parseLink,
    isTemp, parseTemp, showTemp, degOf, everyOf, kindOf, isOut,
    cleanUnit, unitsOf, cleanRead, readsOf, cleanList, act, changed, patch, view, expired, plan, cell, csv,
  };
}));
