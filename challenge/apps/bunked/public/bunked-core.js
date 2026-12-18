// Bunked's rules, in one file that runs three times: in the page, in the
// server and in the tests. See ../CLAUDE.md.
//
// NO CLOCK AND NO DICE HERE: `now`, today and every id are handed in, so
// the same beds and the same guests always give the same plan (tested by
// reading this source).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.BunkedCore = factory();
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const DAY = 86400000;
  const LIMITS = { beds: 30, guests: 60, title: 60, name: 24, bed: 30, room: 24, sleeps: 4, stay: 30, back: 30, ahead: 400, nights: 45, keepDays: 60 };

  /** An error the app means: its words may be shown. */
  function fail(status, message, extra) {
    return Object.assign(new Error(message), { status, expose: true }, extra || {});
  }
  const own = (o, k) => Object.prototype.hasOwnProperty.call(o || {}, k);

  /* ---------------------------------------------------------------- *
   * Text: the plan's name, a first name, a bed's name and its room.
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
  const cleanTitle = (v) => refuse(v, LIMITS.title, 'the plan’s name');
  function cleanName(v) {
    const s = refuse(v, LIMITS.name, 'a first name');
    if (!s) throw fail(400, 'Type a name.');
    return s;
  }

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

  /* ---------------------------------------------------------------- *
   * Ids and the link
   * ---------------------------------------------------------------- */
  const isListId = (s) => typeof s === 'string' && /^[A-Za-z0-9_-]{16}$/.test(s);
  const isKey = (s) => typeof s === 'string' && /^[A-Za-z0-9_-]{22}$/.test(s);
  /** A bed's id is `b` and eight hex digits; a guest's is `g` and eight. */
  const isBedId = (s) => typeof s === 'string' && /^b[0-9a-f]{8}$/.test(s);
  const isGuestId = (s) => typeof s === 'string' && /^g[0-9a-f]{8}$/.test(s);
  /** "<list id>.<key>", as the link's #fragment carries it. */
  function parseLink(s) {
    const m = /^([A-Za-z0-9_-]{16})\.([A-Za-z0-9_-]{22})$/.exec(typeof s === 'string' ? s : '');
    return m ? { id: m[1], key: m[2] } : null;
  }

  /* ---------------------------------------------------------------- *
   * A bed: {name, room, sleeps, at}. "Sleeps" is how many it holds - a
   * double is 2, a sofa 1, the bunk room's two bunks are two beds.
   * ---------------------------------------------------------------- */
  /** Usual things to sleep on, to tap rather than type. */
  const KINDS = [
    { name: 'Double bed', sleeps: 2 }, { name: 'Single bed', sleeps: 1 }, { name: 'Sofa bed', sleeps: 2 },
    { name: 'Sofa', sleeps: 1 }, { name: 'Air mattress', sleeps: 1 }, { name: 'Top bunk', sleeps: 1 },
    { name: 'Bottom bunk', sleeps: 1 }, { name: 'Travel cot', sleeps: 1 },
  ];
  function cleanBed(b, at) {
    const src = b && typeof b === 'object' ? b : {};
    const name = refuse(src.name, LIMITS.bed, 'the bed’s name');
    if (!name) throw fail(400, 'What is it? A double bed, the sofa, an air mattress...');
    const room = refuse(src.room === undefined || src.room === null ? '' : src.room, LIMITS.room, 'the room');
    const sleeps = src.sleeps;
    if (typeof sleeps !== 'number' || !Number.isInteger(sleeps) || sleeps < 1 || sleeps > LIMITS.sleeps) throw fail(400, `How many does it sleep? 1 to ${LIMITS.sleeps}.`);
    return { name, room, sleeps, at: Number(at) || 0 };
  }
  /** "Double bed · Spare room" */
  const bedLabel = (b) => (b ? (b.room ? `${b.name} · ${b.room}` : b.name) : '');
  function bedsOf(doc) {
    const src = doc && doc.beds && typeof doc.beds === 'object' && !Array.isArray(doc.beds) ? doc.beds : {};
    const out = [];
    for (const id of Object.keys(src)) {
      if (!isBedId(id)) continue;
      const b = src[id];
      if (!b || typeof b !== 'object') continue;
      const name = tidy(b.name).slice(0, LIMITS.bed);
      if (!name) continue;
      const sleeps = Number.isInteger(b.sleeps) && b.sleeps >= 1 && b.sleeps <= LIMITS.sleeps ? b.sleeps : 1;
      out.push({ id, name, room: tidy(b.room).slice(0, LIMITS.room), sleeps, at: Number(b.at) || 0 });
    }
    // Rooms keep together, in the order their first bed was added.
    const first = {};
    for (const b of out) first[b.room] = Math.min(own(first, b.room) ? first[b.room] : Infinity, b.at);
    out.sort((a, b) => (first[a.room] - first[b.room]) || (a.room < b.room ? -1 : a.room > b.room ? 1 : 0) || (a.at - b.at) || (a.id < b.id ? -1 : 1));
    return out.slice(0, LIMITS.beds);
  }

  /* ---------------------------------------------------------------- *
   * A guest: {name, from, to, bed, at}. They sleep here on the night of
   * `from` and every night up to, not including, `to` - the day they go.
   * `bed` is a bed's id, or '' while nobody has decided.
   * ---------------------------------------------------------------- */
  function cleanStay(src, today) {
    if (!isDay(src.from)) throw fail(400, 'Which day do they arrive?');
    if (!isDay(src.to)) throw fail(400, 'Which day do they leave?');
    const nights = daysTo(src.to, src.from);
    if (nights < 1) throw fail(400, 'They leave after they arrive - at least one night.');
    if (nights > LIMITS.stay) throw fail(400, `Keep a stay to ${LIMITS.stay} nights.`);
    const n = daysTo(src.from, today);
    if (n < -LIMITS.back || n > LIMITS.ahead) throw fail(400, 'Pick a day within the next year or so.');
    return { from: src.from, to: src.to };
  }
  function cleanGuest(g, at, today) {
    const src = g && typeof g === 'object' ? g : {};
    const name = cleanName(src.name);
    const stay = cleanStay(src, today);
    const bed = src.bed === undefined || src.bed === null || src.bed === '' ? '' : src.bed;
    if (bed !== '' && !isBedId(bed)) throw fail(400, 'That bed is not in the house.');
    return { name, from: stay.from, to: stay.to, bed, at: Number(at) || 0 };
  }
  function guestsOf(doc) {
    const src = doc && doc.guests && typeof doc.guests === 'object' && !Array.isArray(doc.guests) ? doc.guests : {};
    const beds = doc && doc.beds && typeof doc.beds === 'object' ? doc.beds : {};
    const out = [];
    for (const id of Object.keys(src)) {
      if (!isGuestId(id)) continue;
      const g = src[id];
      if (!g || typeof g !== 'object') continue;
      const name = tidy(g.name).slice(0, LIMITS.name);
      if (!name || !isDay(g.from) || !isDay(g.to) || daysTo(g.to, g.from) < 1) continue;
      // A bed that has gone from the house is no bed.
      const bed = isBedId(g.bed) && own(beds, g.bed) ? g.bed : '';
      out.push({ id, name, from: g.from, to: g.to, bed, at: Number(g.at) || 0 });
    }
    out.sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : 0) || (a.at - b.at) || (a.id < b.id ? -1 : 1));
    return out.slice(0, LIMITS.guests);
  }
  /** Is this guest asleep here on the night of `night`? */
  const here = (g, night) => g.from <= night && night < g.to;
  const nightsOf = (g) => daysTo(g.to, g.from);
  /** "Tue 23 - Sat 27 · 4 nights" */
  function stayWords(g) {
    const n = nightsOf(g);
    return `${shortDay(g.from)} - ${shortDay(g.to)} · ${n} ${n === 1 ? 'night' : 'nights'}`;
  }
  /** "Ana", "Ana and Tom", "Ana, Tom and Bea" */
  function names(list) {
    const n = list.map((g) => (typeof g === 'string' ? g : g.name));
    if (n.length <= 1) return n.join('');
    return `${n.slice(0, -1).join(', ')} and ${n[n.length - 1]}`;
  }

  /* ---------------------------------------------------------------- *
   * A plan
   * ---------------------------------------------------------------- */
  /** What a new plan on a link may take from the page: its name, the beds
   *  and the guests. Nothing else posted is read. */
  function cleanList(b, today, now) {
    const src = b && typeof b === 'object' ? b : {};
    const title = cleanTitle(src.title) || 'Our house';
    const gb = src.beds && typeof src.beds === 'object' && !Array.isArray(src.beds) ? src.beds : {};
    const gg = src.guests && typeof src.guests === 'object' && !Array.isArray(src.guests) ? src.guests : {};
    if (Object.keys(gb).length > LIMITS.beds) throw fail(400, `A plan holds ${LIMITS.beds} beds.`);
    if (Object.keys(gg).length > LIMITS.guests) throw fail(400, `A plan holds ${LIMITS.guests} people.`);
    const beds = {}, guests = {};
    Object.keys(gb).forEach((id, i) => {
      if (!isBedId(id)) throw fail(400, 'That plan could not be read.');
      beds[id] = cleanBed(gb[id], Number(gb[id] && gb[id].at) || now + i);
    });
    Object.keys(gg).forEach((id, i) => {
      if (!isGuestId(id)) throw fail(400, 'That plan could not be read.');
      const g = gg[id] && typeof gg[id] === 'object' ? gg[id] : {};
      // A stay already under way keeps its days: only their shape is checked.
      if (!isDay(g.from) || !isDay(g.to) || daysTo(g.to, g.from) < 1 || daysTo(g.to, g.from) > LIMITS.stay) throw fail(400, 'That plan could not be read.');
      const c = cleanGuest({ ...g, from: today, to: addDays(today, 1) }, Number(g.at) || now + i, today);
      guests[id] = { ...c, from: g.from, to: g.to, bed: c.bed && own(beds, c.bed) ? c.bed : '' };
    });
    return { title, beds, guests };
  }

  /** One door for every change. Answers {set, del}: dotted keys to write
   *  and to remove. The same thing twice writes nothing. */
  function act(doc, action, ctx) {
    const a = action && typeof action === 'object' ? action : {};
    const now = Number(ctx && ctx.now) || 0;
    const today = ctx && ctx.today;
    const none = { set: {}, del: [] };
    const beds = bedsOf(doc), guests = guestsOf(doc);
    const same = (x, y, keys) => keys.every((k) => x[k] === y[k]);
    if (a.t === 'bed') {
      // Add a bed, or change one: the page chooses the id, so the same tap
      // sent twice adds once.
      if (!isBedId(a.id)) throw fail(400, 'That bed could not be saved.');
      const cur = beds.find((b) => b.id === a.id);
      const b = cleanBed(a.bed, cur ? cur.at : now);
      if (cur) return same(cur, b, ['name', 'room', 'sleeps']) ? none : { set: { [`beds.${a.id}`]: b }, del: [] };
      if (beds.length >= LIMITS.beds) throw fail(400, `A plan holds ${LIMITS.beds} beds.`);
      return { set: { [`beds.${a.id}`]: b }, del: [] };
    }
    if (a.t === 'unbed') {
      // The bed goes; whoever was in it has no bed yet.
      if (!isBedId(a.id) || !beds.some((b) => b.id === a.id)) return none;
      const set = {};
      for (const g of guests) if (g.bed === a.id) set[`guests.${g.id}.bed`] = '';
      return { set, del: [`beds.${a.id}`] };
    }
    if (a.t === 'guest') {
      if (!isGuestId(a.id)) throw fail(400, 'That person could not be saved.');
      const cur = guests.find((g) => g.id === a.id);
      const src = a.guest && typeof a.guest === 'object' ? a.guest : {};
      // Someone already here keeps days that are now in the past.
      const keeps = cur && src.from === cur.from && src.to === cur.to;
      const g = keeps ? { ...cleanGuest({ ...src, from: today, to: addDays(today, 1) }, cur.at, today), from: cur.from, to: cur.to } : cleanGuest(src, cur ? cur.at : now, today);
      if (g.bed && !beds.some((b) => b.id === g.bed)) throw fail(400, 'That bed is not in the house.');
      if (cur) return same(cur, g, ['name', 'from', 'to', 'bed']) ? none : { set: { [`guests.${a.id}`]: g }, del: [] };
      if (guests.length >= LIMITS.guests) throw fail(400, `A plan holds ${LIMITS.guests} people.`);
      return { set: { [`guests.${a.id}`]: g }, del: [] };
    }
    if (a.t === 'place') {
      // Put someone in a bed, or ('') take them out of one.
      const cur = isGuestId(a.id) ? guests.find((g) => g.id === a.id) : null;
      if (!cur) throw fail(404, 'That person is not on the plan any more.');
      const bed = a.bed === undefined || a.bed === null ? '' : a.bed;
      if (bed !== '' && !(isBedId(bed) && beds.some((b) => b.id === bed))) throw fail(400, 'That bed is not in the house.');
      return cur.bed === bed ? none : { set: { [`guests.${a.id}.bed`]: bed }, del: [] };
    }
    if (a.t === 'unguest') {
      if (!isGuestId(a.id) || !guests.some((g) => g.id === a.id)) return none;
      return { set: {}, del: [`guests.${a.id}`] };
    }
    if (a.t === 'details') {
      const t = cleanTitle(a.title) || 'Our house';
      return t === doc.title ? none : { set: { title: t }, del: [] };
    }
    throw fail(400, 'That is not something this plan can do.');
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

  /** What the page is sent: the plan, never its link key or anything else
   *  the document holds. `t` is the version, for `?since=`. */
  function view(doc) {
    const beds = {}, guests = {};
    for (const b of bedsOf(doc)) { const { id, ...rest } = b; beds[id] = rest; }
    for (const g of guestsOf(doc)) { const { id, ...rest } = g; guests[id] = rest; }
    return {
      id: isListId(doc.id) ? doc.id : '',
      title: tidy(doc.title).slice(0, LIMITS.title) || 'Our house',
      t: String(Number(doc.v) || 0),
      beds, guests,
    };
  }
  /** Past its keep-by day: 60 days after the last change. */
  function expired(doc, now) {
    const t = Date.parse(doc && doc.updatedAt);
    return !Number.isFinite(t) || now - t > LIMITS.keepDays * DAY;
  }

  /* ---------------------------------------------------------------- *
   * Where things stand. Nothing here is stored: it is worked out from the
   * beds and the guests on every read.
   * ---------------------------------------------------------------- */
  /** Which beds could take this stay: how many are already in each on its
   *  fullest night of the stay, not counting the guest themself. */
  function roomFor(doc, stay, selfId) {
    const guests = guestsOf(doc).filter((g) => g.id !== selfId);
    return bedsOf(doc).map((b) => {
      let most = 0;
      const others = new Set();
      for (let d = stay.from; d < stay.to; d = addDays(d, 1)) {
        const inIt = guests.filter((g) => g.bed === b.id && here(g, d));
        most = Math.max(most, inIt.length);
        for (const g of inIt) others.add(g.name);
      }
      return { ...b, taken: most, free: b.sleeps - most, withThem: [...others] };
    });
  }
  function plan(v, today, night) {
    const beds = bedsOf(v), guests = guestsOf(v);
    // Every night someone sleeps here, first to last.
    let nights = [];
    if (guests.length) {
      const first = guests.reduce((m, g) => (g.from < m ? g.from : m), guests[0].from);
      const last = guests.reduce((m, g) => (g.to > m ? g.to : m), guests[0].to);
      for (let d = first; d < last && nights.length < LIMITS.nights; d = addDays(d, 1)) nights.push(d);
    }
    const count = (d) => guests.filter((g) => here(g, d)).length;
    nights = nights.map((d) => ({ d, short: shortDay(d), words: dayWords(d), count: count(d) }));
    // The night shown: the one asked for, else tonight, else the first.
    const has = (d) => nights.some((n) => n.d === d);
    const shown = has(night) ? night : has(today) ? today : (nights.find((n) => n.d > today) || nights[0] || { d: '' }).d;
    const tonight = guests.filter((g) => shown && here(g, shown));
    const rooms = [];
    for (const b of beds) {
      const inIt = tonight.filter((g) => g.bed === b.id);
      let r = rooms[rooms.length - 1];
      if (!r || r.name !== b.room) { r = { name: b.room, beds: [] }; rooms.push(r); }
      r.beds.push({ ...b, guests: inIt, over: inIt.length > b.sleeps, free: Math.max(0, b.sleeps - inIt.length) });
    }
    // Every clash, on any night: a bed with more in it than it sleeps.
    const clashes = [];
    for (const b of beds) {
      const mine = guests.filter((g) => g.bed === b.id);
      if (mine.length <= b.sleeps) continue;
      const bad = nights.filter((n) => mine.filter((g) => here(g, n.d)).length > b.sleeps);
      if (bad.length) clashes.push({ bed: b, first: bad[0].d, nights: bad.length, guests: mine.filter((g) => here(g, bad[0].d)) });
    }
    const unplaced = guests.filter((g) => !g.bed);
    const busiest = nights.reduce((m, n) => (n.count > (m ? m.count : 0) ? n : m), null);
    // The sheets: make a bed up before its first guest, and change it when
    // someone new arrives after someone else has gone.
    const jobs = [];
    for (const b of beds) {
      const mine = guests.filter((g) => g.bed === b.id);
      const arrivals = [...new Set(mine.map((g) => g.from))].sort();
      arrivals.forEach((d, i) => {
        const coming = mine.filter((g) => g.from === d);
        if (i === 0) { jobs.push({ d, kind: 'make', bed: b, for: coming }); return; }
        const gone = mine.filter((g) => g.to <= d);
        const staying = mine.filter((g) => g.from < d && g.to > d);
        // Someone joining a person who is still in it changes nothing.
        if (gone.length && !staying.length) jobs.push({ d, kind: 'change', bed: b, for: coming, after: gone.filter((g) => g.to === gone.reduce((m, o) => (o.to > m ? o.to : m), '')) });
      });
    }
    jobs.sort((a, b) => (a.d < b.d ? -1 : a.d > b.d ? 1 : 0) || (a.bed.at - b.bed.at));
    const places = beds.reduce((s, b) => s + b.sleeps, 0);
    return {
      beds, guests, nights, night: shown, nightWords: shown ? (shown === today ? 'Tonight' : dayWords(shown)) : '',
      rooms, tonight, tonightUnplaced: tonight.filter((g) => !g.bed), clashes, unplaced, busiest, jobs, places,
      short: busiest ? Math.max(0, busiest.count - places) : 0,
      sorted: guests.length > 0 && !unplaced.length && !clashes.length,
    };
  }

  /** The plan in words, for the family chat: every bed and who is in it. */
  function sayText(v, today) {
    const p = plan(v, today);
    const lines = [`${v.title || 'Our house'}: who sleeps where`];
    for (const b of p.beds) {
      const mine = p.guests.filter((g) => g.bed === b.id);
      if (!mine.length) continue;
      lines.push(`${bedLabel(b)}: ${mine.map((g) => `${g.name} (${shortDay(g.from)} - ${shortDay(g.to)})`).join(', ')}`);
    }
    if (p.unplaced.length) lines.push(`No bed yet: ${names(p.unplaced)}`);
    if (lines.length === 1) lines.push('Nobody is on the plan yet.');
    return lines.join('\n');
  }

  return {
    LIMITS, KINDS, DAY,
    fail, own, tidy, refuse, cleanTitle, cleanName,
    isDay, daysTo, addDays, dayWords, shortDay,
    isListId, isKey, isBedId, isGuestId, parseLink,
    cleanBed, bedLabel, bedsOf, cleanGuest, guestsOf, here, nightsOf, stayWords, names,
    cleanList, act, changed, patch, view, expired, roomFor, plan, sayText,
  };
}));
