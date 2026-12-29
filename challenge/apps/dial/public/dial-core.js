// Dial's rules, in one file that runs three times: in the page, in
// the server and in the tests. See ../CLAUDE.md.
//
// NO CLOCK AND NO DICE HERE: `now` and every id are handed in, so the same
// readings always gives the same answer (tested by reading this source).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.DialCore = factory();
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const DAY = 86400000;
  const LIMITS = { meters: 8, reads: 1200, title: 60, name: 30, max: 1000000, maxVal: 99999999999, maxPrice: 1000000, lateDays: 35, keepDays: 800 };
  const CURS = ['$', '£', '€', ''];
  const UNITS = ['kWh', 'm³', 'ft³', 'gal', 'L', 'units'];

  /** An error the app means: its words may be shown. */
  function fail(status, message, extra) {
    return Object.assign(new Error(message), { status, expose: true }, extra || {});
  }
  const own = (o, k) => Object.prototype.hasOwnProperty.call(o || {}, k);

  /* ---------------------------------------------------------------- *
   * Text: the home's name and each meter's name.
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
  const cleanTitle = (v) => refuse(v, LIMITS.title, 'the home’s name');
  const fold = (s) => tidy(s).toLowerCase();

  /* ---------------------------------------------------------------- *
   * Ids and the link
   * ---------------------------------------------------------------- */
  const isListId = (s) => typeof s === 'string' && /^[A-Za-z0-9_-]{16}$/.test(s);
  const isKey = (s) => typeof s === 'string' && /^[A-Za-z0-9_-]{22}$/.test(s);
  /** A meter's id is `m` and eight hex digits, a reading's `r` and eight:
   *  safe as keys inside a document. */
  const isMeterId = (s) => typeof s === 'string' && /^m[0-9a-f]{8}$/.test(s);
  const isReadId = (s) => typeof s === 'string' && /^r[0-9a-f]{8}$/.test(s);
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

  /* ---------------------------------------------------------------- *
   * What a meter says: whole thousandths, so 12345.6 is 12345600 and
   * nothing ever meets a fraction. Read by its shape.
   * ---------------------------------------------------------------- */
  const isVal = (n) => typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= LIMITS.maxVal;
  /** "12345", "12,345.6", "12345,6", "012345.678" -> thousandths, or null. */
  function parseVal(v) {
    let s = tidy(typeof v === 'number' ? String(v) : v);
    // "12,345" and "12,345.6" are thousands; "12345,6" is a decimal comma.
    if (/^\d{1,3}(,\d{3})+(\.\d{1,3})?$/.test(s)) s = s.replace(/,/g, '');
    const m = /^(\d{1,8})(?:[.,](\d{1,3}))?$/.exec(s);
    if (!m) return null;
    const n = Number(m[1]) * 1000 + (m[2] ? Number(m[2].padEnd(3, '0')) : 0);
    return isVal(n) ? n : null;
  }
  /** Thousandths as a person reads them: "12,345.6", "312", "0.25". */
  function showVal(n) {
    const v = Math.max(0, Math.round(Number(n) || 0));
    const whole = String(Math.floor(v / 1000)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    const frac = String(v % 1000).padStart(3, '0').replace(/0+$/, '');
    return frac ? `${whole}.${frac}` : whole;
  }
  /** A price for one unit: whole ten-thousandths of the money, so
   *  0.2874 is 2874. 0 is "no price". */
  const isPrice = (n) => typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= LIMITS.maxPrice;
  function parsePrice(v) {
    const s = tidy(typeof v === 'number' ? String(v) : v).replace(/^[$£€]\s?/, '');
    if (s === '') return 0;
    const m = /^(\d{1,3})(?:[.,](\d{1,4}))?$/.exec(s);
    if (!m) return null;
    const n = Number(m[1]) * 10000 + (m[2] ? Number(m[2].padEnd(4, '0')) : 0);
    return isPrice(n) ? n : null;
  }
  function showPrice(n) {
    const v = Math.max(0, Math.round(Number(n) || 0));
    const frac = String(v % 10000).padStart(4, '0').replace(/0{1,2}$/, '');
    return `${Math.floor(v / 10000)}.${frac}`;
  }
  /** About what that much cost, in hundredths: thousandths of a unit
   *  times ten-thousandths of the money, rounded to the cent. */
  const costOf = (used, price) => (price ? Math.round((used * price) / 100000) : 0);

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
   * A meter: {name, unit, price, at}. A reading: {m, val, day, at}.
   * ---------------------------------------------------------------- */
  function cleanMeter(d, at) {
    const src = d && typeof d === 'object' ? d : {};
    const name = refuse(src.name, LIMITS.name, 'the meter’s name');
    if (!name) throw fail(400, 'What is it a meter for?');
    if (!UNITS.includes(src.unit)) throw fail(400, 'Pick what it counts in.');
    const price = src.price === undefined || src.price === null ? 0 : src.price;
    if (!isPrice(price)) throw fail(400, 'A price is an amount for one unit, up to 100 - or leave it empty.');
    return { name, unit: src.unit, price, at: Number(at) || 0 };
  }
  function cleanRead(d, at) {
    const src = d && typeof d === 'object' ? d : {};
    if (!isMeterId(src.m)) throw fail(400, 'Which meter is it?');
    if (!isVal(src.val)) throw fail(400, 'What does the meter say? Digits only, like 12345 or 12345.6.');
    if (!isDay(src.day)) throw fail(400, 'Which day was it read?');
    return { m: src.m, val: src.val, day: src.day, at: Number(at) || 0 };
  }
  function metersOf(doc) {
    const src = doc && doc.meters && typeof doc.meters === 'object' && !Array.isArray(doc.meters) ? doc.meters : {};
    const out = [];
    for (const id of Object.keys(src)) {
      if (!isMeterId(id)) continue;
      const d = src[id];
      if (!d || typeof d !== 'object') continue;
      const name = tidy(d.name).slice(0, LIMITS.name);
      if (!name || !UNITS.includes(d.unit)) continue;
      out.push({ id, name, unit: d.unit, price: isPrice(d.price) ? d.price : 0, at: Number(d.at) || 0 });
    }
    out.sort((a, b) => (a.at - b.at) || (a.id < b.id ? -1 : 1));
    return out.slice(0, LIMITS.meters);
  }
  /** Readings by day, oldest first, only those on a meter that is there. */
  function readsOf(doc, meters) {
    const src = doc && doc.reads && typeof doc.reads === 'object' && !Array.isArray(doc.reads) ? doc.reads : {};
    const has = new Set((meters || metersOf(doc)).map((m) => m.id));
    const out = [];
    for (const id of Object.keys(src)) {
      if (!isReadId(id)) continue;
      const d = src[id];
      if (!d || typeof d !== 'object' || !has.has(d.m) || !isVal(d.val) || !isDay(d.day)) continue;
      out.push({ id, m: d.m, val: d.val, day: d.day, at: Number(d.at) || 0 });
    }
    out.sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0) || (a.at - b.at) || (a.id < b.id ? -1 : 1));
    return out.slice(0, LIMITS.reads);
  }
  /** A meter only goes up: a reading may not be under the one before it,
   *  nor over the one after. Throws the reason in words. */
  function fits(mine, r) {
    const before = mine.filter((x) => x.day < r.day).pop();
    const after = mine.find((x) => x.day > r.day);
    if (before && r.val < before.val) throw fail(400, `That is lower than the reading on ${sayDay(before.day)} (${showVal(before.val)}). A meter only goes up - check the digits. If the meter was replaced, add the new one as its own meter.`);
    if (after && r.val > after.val) throw fail(400, `That is higher than the reading on ${sayDay(after.day)} (${showVal(after.val)}), which came after it. Check the digits or the day.`);
  }

  /** What a new list on a link may take from the page: its name, its
   *  sign, the meters and the readings. Nothing else posted is read, and
   *  every meter's readings must still only go up. */
  function cleanList(b, now) {
    const src = b && typeof b === 'object' ? b : {};
    const title = cleanTitle(src.title) || 'Home';
    if (src.cur !== undefined && !CURS.includes(src.cur)) throw fail(400, 'That list could not be read.');
    const gm = src.meters && typeof src.meters === 'object' && !Array.isArray(src.meters) ? src.meters : {};
    const mids = Object.keys(gm);
    if (mids.length > LIMITS.meters) throw fail(400, `A home holds ${LIMITS.meters} meters.`);
    const meters = {};
    mids.forEach((id, i) => {
      if (!isMeterId(id)) throw fail(400, 'That list could not be read.');
      meters[id] = cleanMeter(gm[id], Number(gm[id] && gm[id].at) || now + i);
    });
    const gr = src.reads && typeof src.reads === 'object' && !Array.isArray(src.reads) ? src.reads : {};
    const rids = Object.keys(gr);
    if (rids.length > LIMITS.reads) throw fail(400, `A home holds ${LIMITS.reads} readings.`);
    const reads = {};
    const seen = new Set();
    rids.forEach((id, i) => {
      if (!isReadId(id)) throw fail(400, 'That list could not be read.');
      const r = cleanRead(gr[id], Number(gr[id] && gr[id].at) || now + i);
      if (!own(meters, r.m) || seen.has(`${r.m} ${r.day}`)) throw fail(400, 'That list could not be read.');
      seen.add(`${r.m} ${r.day}`);
      reads[id] = r;
    });
    const all = readsOf({ meters, reads });
    for (const id of mids) {
      const mine = all.filter((r) => r.m === id);
      for (let i = 1; i < mine.length; i++) if (mine[i].val < mine[i - 1].val) throw fail(400, 'That list could not be read.');
    }
    return { title, cur: curOf(src), meters, reads };
  }

  /** One door for every change. Answers {set, del}: dotted keys to write
   *  and to remove. The same thing twice writes nothing. `ctx.today` is
   *  the day it is, for refusing a reading from the future. */
  function act(doc, action, ctx) {
    const a = action && typeof action === 'object' ? action : {};
    const now = Number(ctx && ctx.now) || 0;
    const none = { set: {}, del: [] };
    const meters = metersOf(doc);
    const reads = readsOf(doc, meters);
    if (a.t === 'meter') {
      // Add a meter or change one: the page chooses the id.
      if (!isMeterId(a.id)) throw fail(400, 'That meter could not be saved.');
      const was = meters.find((m) => m.id === a.id);
      const d = cleanMeter(a.meter, was ? was.at : now);
      if (meters.some((m) => m.id !== a.id && fold(m.name) === fold(d.name))) throw fail(400, 'There is already a meter with that name.');
      if (was) return ['name', 'unit', 'price'].every((k) => d[k] === was[k]) ? none : { set: { [`meters.${a.id}`]: d }, del: [] };
      if (meters.length >= LIMITS.meters) throw fail(400, `A home holds ${LIMITS.meters} meters.`);
      return { set: { [`meters.${a.id}`]: d }, del: [] };
    }
    if (a.t === 'unmeter') {
      // The meter goes, and its readings with it.
      if (!isMeterId(a.id) || !meters.some((m) => m.id === a.id)) return none;
      return { set: {}, del: [`meters.${a.id}`].concat(reads.filter((r) => r.m === a.id).map((r) => `reads.${r.id}`)) };
    }
    if (a.t === 'read') {
      if (!isReadId(a.id)) throw fail(400, 'That reading could not be saved.');
      if (reads.some((r) => r.id === a.id)) return none;
      const r = cleanRead(a.read, now);
      if (!meters.some((m) => m.id === r.m)) throw fail(400, 'That meter is not on the list any more.');
      const t = dayNo(ctx && ctx.today);
      // A phone a few hours ahead of the server may already be in tomorrow.
      if (t !== null && dayNo(r.day) > t + 1) throw fail(400, 'That day has not happened yet.');
      const mine = reads.filter((x) => x.m === r.m);
      const same = mine.find((x) => x.day === r.day);
      // One reading a meter a day: a second one that day replaces the first.
      if (same && same.val === r.val) return none;
      fits(mine.filter((x) => x !== same), r);
      if (!same && reads.length >= LIMITS.reads) throw fail(400, `A home holds ${LIMITS.reads} readings. Remove some old ones to make room.`);
      return { set: { [`reads.${a.id}`]: r }, del: same ? [`reads.${same.id}`] : [] };
    }
    if (a.t === 'unread') {
      if (!isReadId(a.id) || !reads.some((r) => r.id === a.id)) return none;
      return { set: {}, del: [`reads.${a.id}`] };
    }
    if (a.t === 'details') {
      const t = cleanTitle(a.title) || 'Home';
      const set = {};
      if (t !== doc.title) set.title = t;
      if (a.cur !== undefined) {
        if (!CURS.includes(a.cur)) throw fail(400, 'Pick one of the signs.');
        if (a.cur !== doc.cur) set.cur = a.cur;
      }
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

  /** What the page is sent: the list, never its link key or anything
   *  else the document holds. `t` is the version, for `?since=`. */
  function view(doc) {
    const list = metersOf(doc);
    const meters = {}, reads = {};
    for (const d of list) { const { id, ...rest } = d; meters[id] = rest; }
    for (const d of readsOf(doc, list)) { const { id, ...rest } = d; reads[id] = rest; }
    return {
      id: isListId(doc.id) ? doc.id : '',
      title: tidy(doc.title).slice(0, LIMITS.title) || 'Home',
      cur: curOf(doc),
      t: String(Number(doc.v) || 0),
      meters, reads,
    };
  }
  /** Past its keep-by day: 800 days after the last change. */
  function expired(doc, now) {
    const t = Date.parse(doc && doc.updatedAt);
    return !Number.isFinite(t) || now - t > LIMITS.keepDays * DAY;
  }

  /* ---------------------------------------------------------------- *
   * Where each meter stands, on a given day. Nothing here is stored.
   * `today` is "2026-12-29", handed in by the page.
   * ---------------------------------------------------------------- */
  /** Thousandths a day, as a whole number of thousandths. */
  const rate = (used, days) => (days > 0 ? Math.round(used / days) : 0);
  function plan(v, today) {
    const t = dayNo(today);
    const meters = metersOf(v);
    const reads = readsOf(v, meters);
    const rows = [];
    const cards = meters.map((m) => {
      const mine = reads.filter((r) => r.m === m.id);
      // Each reading with what was used since the one before it.
      const steps = mine.map((r, i) => {
        const prev = i ? mine[i - 1] : null;
        const days = prev ? dayNo(r.day) - dayNo(prev.day) : 0;
        const used = prev ? r.val - prev.val : 0;
        return { ...r, name: m.name, unit: m.unit, first: !prev, used, days, perDay: rate(used, days), cost: costOf(used, m.price) };
      });
      rows.push(...steps);
      const last = steps[steps.length - 1] || null;
      const prev = steps.length > 2 ? steps[steps.length - 2] : null;
      const since = last && t !== null ? t - dayNo(last.day) : null;
      // More or less a day than the stretch before, as a whole percent.
      const change = last && !last.first && prev && prev.perDay > 0 ? Math.round(((last.perDay - prev.perDay) * 100) / prev.perDay) : null;
      const first = steps[0] || null;
      const span = last && first && last !== first ? { used: last.val - first.val, days: dayNo(last.day) - dayNo(first.day), from: first.day } : null;
      return {
        ...m, count: steps.length, last, since, change,
        late: since !== null && since > LIMITS.lateDays,
        span: span ? { ...span, perDay: rate(span.used, span.days), cost: costOf(span.used, m.price) } : null,
      };
    });
    // Newest first; on one day, in the meters' own order.
    const order = new Map(meters.map((m, i) => [m.id, i]));
    rows.sort((a, b) => (a.day < b.day ? 1 : a.day > b.day ? -1 : 0) || (order.get(a.m) - order.get(b.m)));
    return {
      meters: cards, rows,
      count: meters.length, reads: reads.length,
      late: cards.filter((c) => c.late).length,
      full: meters.length >= LIMITS.meters,
      cur: curOf(v),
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
  const bare = (s) => s.replace(/,/g, '');
  /** Every reading, oldest first. */
  function csv(v, today) {
    const p = plan(v, today);
    const lines = [['Date', 'Meter', 'Reading', 'Unit', 'Used since the last reading', 'Days', 'Used a day', 'About what it cost'].join(',')];
    for (const r of p.rows.slice().reverse()) {
      lines.push([r.day, cell(r.name), bare(showVal(r.val)), cell(r.unit), r.first ? '' : bare(showVal(r.used)), r.first ? '' : r.days, r.first ? '' : bare(showVal(r.perDay)), r.first || !r.cost ? '' : bare(showMoney(r.cost))].join(','));
    }
    return `${lines.join('\r\n')}\r\n`;
  }

  return {
    LIMITS, CURS, UNITS, DAY,
    fail, own, tidy, refuse, cleanTitle, fold,
    isListId, isKey, isMeterId, isReadId, parseLink,
    isMoney, parseMoney, showMoney, curOf,
    isVal, parseVal, showVal, isPrice, parsePrice, showPrice, costOf,
    dayNo, isDay, dayOf, sayDay,
    cleanMeter, cleanRead, metersOf, readsOf, cleanList, act, changed, patch, view, expired, plan, cell, csv,
  };
}));
