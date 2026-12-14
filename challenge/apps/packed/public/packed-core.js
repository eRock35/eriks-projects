// Packed's rules, in one file that runs three times: in the page, in the
// server and in the tests. See ../CLAUDE.md.
//
// NO CLOCK AND NO DICE HERE: `now`, today and every id are handed in, so
// the same list and the same tap always give the same answer (tested by
// reading this source).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.PackedCore = factory();
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const DAY = 86400000;
  const LIMITS = { items: 200, people: 8, name: 40, who: 24, title: 60, qty: 99, nights: 30, bulk: 80, keepDays: 60 };

  /** An error the app means: its words may be shown. */
  function fail(status, message, extra) {
    return Object.assign(new Error(message), { status, expose: true }, extra || {});
  }
  const own = (o, k) => Object.prototype.hasOwnProperty.call(o || {}, k);

  /* ---------------------------------------------------------------- *
   * Text. Three free-text fields exist: what a thing is called, a first
   * name, and the trip's name. Anything that looks like a way to reach a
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
  const cleanName = (v) => refuse(v, LIMITS.name, 'the thing’s name');
  const cleanWho = (v) => refuse(v, LIMITS.who, 'a first name');
  const cleanTitle = (v) => refuse(v, LIMITS.title, 'the trip’s name');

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
  /** The day you leave: any real day from a month ago to 400 days on. */
  function cleanWhen(v, today) {
    if (!isDay(v)) throw fail(400, 'Pick the day you leave.');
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
    if (n > 1) return `Leaving in ${n} days`;
    if (n === 1) return 'Leaving tomorrow';
    if (n === 0) return 'Leaving today';
    return 'You’ve left';
  }
  function cleanNights(v) {
    const n = Number(v);
    if (!Number.isInteger(n) || n < 1 || n > LIMITS.nights) throw fail(400, `How many nights? 1 to ${LIMITS.nights}.`);
    return n;
  }
  const WEATHER = [{ id: 'cold', label: 'Cold' }, { id: 'mild', label: 'Mild' }, { id: 'hot', label: 'Hot' }];
  const KINDS = [{ id: 'adult', label: 'Adult' }, { id: 'kid', label: 'Child' }, { id: 'baby', label: 'Baby' }];
  const isWeather = (v) => WEATHER.some((w) => w.id === v);
  const isKind = (v) => KINDS.some((k) => k.id === v);

  /* ---------------------------------------------------------------- *
   * Ids and the link
   * ---------------------------------------------------------------- */
  const isListId = (s) => typeof s === 'string' && /^[A-Za-z0-9_-]{16}$/.test(s);
  const isKey = (s) => typeof s === 'string' && /^[A-Za-z0-9_-]{22}$/.test(s);
  /** A thing's id: `i` and eight hex digits; a person's: `p` and eight. Safe as keys in a document. */
  const isItemId = (s) => typeof s === 'string' && /^i[0-9a-f]{8}$/.test(s);
  const isPersonId = (s) => typeof s === 'string' && /^p[0-9a-f]{8}$/.test(s);
  /** "<list id>.<key>", as the link's #fragment carries it. */
  function parseLink(s) {
    const m = /^([A-Za-z0-9_-]{16})\.([A-Za-z0-9_-]{22})$/.exec(typeof s === 'string' ? s : '');
    return m ? { id: m[1], key: m[2] } : null;
  }

  /* ---------------------------------------------------------------- *
   * People: {name, kind, at}. Up to eight, by first name.
   * ---------------------------------------------------------------- */
  function cleanPerson(b, at) {
    const src = b && typeof b === 'object' ? b : {};
    const name = cleanWho(src.name);
    if (!name) throw fail(400, 'Type a first name.');
    if (!isKind(src.kind)) throw fail(400, 'Adult, child or baby?');
    return { name, kind: src.kind, at: Number(at) || 0 };
  }
  function peopleOf(doc) {
    const src = doc && doc.people && typeof doc.people === 'object' ? doc.people : {};
    const out = [];
    for (const id of Object.keys(src)) {
      if (!isPersonId(id)) continue;
      try { out.push({ id, ...cleanPerson(src[id], src[id] && src[id].at) }); } catch (e) { /* not a person: skipped */ }
    }
    out.sort((a, b) => (a.at - b.at) || (a.id < b.id ? -1 : 1));
    return out.slice(0, LIMITS.people);
  }

  /* ---------------------------------------------------------------- *
   * A thing to pack
   *
   *   {name, who, n, late, done, at}
   *
   * `who` is a person's id, 'all' (everyone's) or 'door' (a job on the
   * way out, not a thing). `n` is how many (1 to 99). `late` = it cannot
   * go in the bag until the morning. `done` is stored only when true.
   * ---------------------------------------------------------------- */
  function cleanItem(b, at, pids) {
    const src = b && typeof b === 'object' ? b : {};
    const name = cleanName(src.name);
    if (!name) throw fail(400, 'Type what it is.');
    const who = src.who;
    if (who !== 'all' && who !== 'door' && !(isPersonId(who) && pids.includes(who))) throw fail(400, 'Pick whose it is.');
    let n = src.n === undefined || src.n === null || src.n === '' ? 1 : Number(src.n);
    if (!Number.isInteger(n) || n < 1 || n > LIMITS.qty) throw fail(400, `How many? 1 to ${LIMITS.qty}.`);
    if (who === 'door') n = 1;
    const it = { name, who, n, late: who !== 'door' && src.late === true, at: Number(at) || 0 };
    return it;
  }
  /** Every thing on a list, cleaned on every read, oldest first. A thing
   *  whose person is gone is skipped. */
  function itemsOf(doc) {
    const src = doc && doc.items && typeof doc.items === 'object' ? doc.items : {};
    const pids = peopleOf(doc).map((p) => p.id);
    const out = [];
    for (const id of Object.keys(src)) {
      if (!isItemId(id)) continue;
      const raw = src[id];
      let it;
      try { it = cleanItem(raw, raw && raw.at, pids); } catch (e) { continue; }
      if (raw.done === true) it.done = true;
      out.push({ id, ...it });
    }
    out.sort((a, b) => (a.at - b.at) || (a.id < b.id ? -1 : 1));
    return out.slice(0, LIMITS.items);
  }
  const label = (it) => (it.n > 1 ? `${it.n} × ${it.name}` : it.name);

  /* ---------------------------------------------------------------- *
   * A list to start from. Guesses, and the page says so: how many of
   * each for these nights, what the weather adds, and what a baby adds.
   * Answers [{name, n, late}] - no ids, no owner.
   * ---------------------------------------------------------------- */
  function starter(kind, nights, weather) {
    const N = cleanNights(nights);
    const cap = (x, max) => Math.max(1, Math.min(x, max));
    const T = (name, n, late) => ({ name, n: n || 1, late: late === true });
    let out;
    if (kind === 'adult') {
      out = [T('Tops', cap(N, 7)), T('Underwear', cap(N + 1, 8)), T('Socks', cap(N + 1, 8)), T('Trousers', cap(Math.ceil(N / 3), 3)), T('Pyjamas'), T('Wash bag'), T('Toothbrush', 1, true), T('Phone charger', 1, true)];
    } else if (kind === 'kid') {
      out = [T('Tops', cap(N + 1, 8)), T('Underwear', cap(N + 2, 10)), T('Socks', cap(N + 2, 10)), T('Trousers', cap(Math.ceil(N / 2), 4)), T('Pyjamas', 2), T('Toothbrush', 1, true), T('The toy they sleep with', 1, true)];
    } else if (kind === 'baby') {
      out = [T('Nappies', cap(N * 6, 60)), T('Wipes'), T('Sleepsuits', cap(N + 2, 10)), T('Vests', cap(N + 2, 10)), T('Feeding things'), T('Change mat'), T('Travel cot'), T('Comforter', 1, true)];
    } else throw fail(400, 'Adult, child or baby?');
    if (weather === 'cold') out.push(...(kind === 'baby' ? [T('Pramsuit'), T('Warm hat')] : [T('Coat'), T('Hat and gloves'), T('Jumpers', 2)]));
    else if (weather === 'hot') out.push(...(kind === 'baby' ? [T('Sun hat'), T('Sunscreen')] : [T('Swimsuit'), T('Sun hat'), T('Shorts', 2)]));
    else if (weather !== 'mild') throw fail(400, 'Cold, mild or hot?');
    return out;
  }
  /** Everyone's things, and the jobs on the way out. */
  function starterShared(presents) {
    const T = (name, late) => ({ name, n: 1, late: late === true });
    const out = [T('Tickets and ID', true), T('Wallet and keys', true), T('Medicines'), T('Snacks for the journey'), T('Spare charger')];
    if (presents === true) out.push(T('The presents'), T('Wrapping paper and tape'));
    return out;
  }
  const DOOR = ['Heating turned down', 'Windows shut', 'Bins out', 'Fridge checked', 'Plants watered', 'Lights off', 'Door locked'];
  const starterDoor = () => DOOR.map((name) => ({ name, n: 1, late: false }));

  /* ---------------------------------------------------------------- *
   * A list
   * ---------------------------------------------------------------- */
  /** What a new list may take from the page: the trip, its people and
   *  its things. Nothing else posted is read. */
  function cleanList(b, today, now) {
    const src = b && typeof b === 'object' ? b : {};
    const title = cleanTitle(src.title) || 'Our trip';
    const when = src.when === undefined || src.when === '' ? today : cleanWhen(src.when, today);
    const nights = src.nights === undefined ? 3 : cleanNights(src.nights);
    const weather = src.weather === undefined ? 'mild' : src.weather;
    if (!isWeather(weather)) throw fail(400, 'Cold, mild or hot?');
    const obj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
    const people = {};
    const pids = Object.keys(obj(src.people));
    if (pids.length > LIMITS.people) throw fail(400, `A trip holds ${LIMITS.people} people.`);
    pids.forEach((id, i) => {
      if (!isPersonId(id)) throw fail(400, 'That list could not be read.');
      people[id] = cleanPerson(src.people[id], Number(src.people[id] && src.people[id].at) || now + i);
    });
    const items = {};
    const ids = Object.keys(obj(src.items));
    if (ids.length > LIMITS.items) throw fail(400, `A list holds ${LIMITS.items} things.`);
    ids.forEach((id, i) => {
      if (!isItemId(id)) throw fail(400, 'That list could not be read.');
      const raw = src.items[id];
      const it = cleanItem(raw, Number(raw && raw.at) || now + i, pids);
      if (raw && raw.done === true) it.done = true;
      items[id] = it;
    });
    return { title, when, nights, weather, people, items };
  }

  /** One door for every change. Answers {set, del}: dotted keys to write
   *  and to remove. The same thing twice writes nothing. */
  function act(doc, action, ctx) {
    const a = action && typeof action === 'object' ? action : {};
    const now = Number(ctx && ctx.now) || 0;
    const today = ctx && ctx.today;
    const people = peopleOf(doc);
    const pids = people.map((p) => p.id);
    const items = itemsOf(doc);
    const find = (id) => (isItemId(id) ? items.find((it) => it.id === id) : null);
    const none = { set: {}, del: [] };
    const full = (extra) => { if (items.length + extra > LIMITS.items) throw fail(400, `A list holds ${LIMITS.items} things. Take some off first.`); };
    if (a.t === 'add') {
      if (!isItemId(a.id)) throw fail(400, 'That could not be added.');
      if (find(a.id)) return none; // the same tap, sent twice
      const it = cleanItem(a.item, now, pids);
      full(1);
      return { set: { [`items.${a.id}`]: it }, del: [] };
    }
    if (a.t === 'bulk') {
      // A starter list: several things at once, all of them or none.
      const src = a.items && typeof a.items === 'object' && !Array.isArray(a.items) ? a.items : null;
      const ids = src ? Object.keys(src) : [];
      if (!ids.length || ids.length > LIMITS.bulk) throw fail(400, 'That could not be added.');
      const set = {};
      let i = 0;
      for (const id of ids) {
        if (!isItemId(id)) throw fail(400, 'That could not be added.');
        const it = cleanItem(src[id], now + i++, pids);
        if (!find(id)) set[`items.${id}`] = it;
      }
      full(Object.keys(set).length);
      return { set, del: [] };
    }
    if (a.t === 'edit') {
      const cur = find(a.id);
      if (!cur) throw fail(404, 'That is not on the list any more.');
      const it = cleanItem(a.item, cur.at, pids);
      if (cur.done === true) it.done = true;
      const { id: _id, ...was } = cur;
      if (JSON.stringify(was) === JSON.stringify(it)) return none;
      return { set: { [`items.${a.id}`]: it }, del: [] };
    }
    if (a.t === 'tick') {
      const cur = find(a.id);
      if (!cur) throw fail(404, 'That is not on the list any more.');
      const on = a.on === true;
      if ((cur.done === true) === on) return none;
      return on ? { set: { [`items.${a.id}.done`]: true }, del: [] } : { set: {}, del: [`items.${a.id}.done`] };
    }
    if (a.t === 'del') {
      if (!find(a.id)) return none;
      return { set: {}, del: [`items.${a.id}`] };
    }
    if (a.t === 'person') {
      if (!isPersonId(a.id)) throw fail(400, 'That could not be added.');
      const cur = people.find((p) => p.id === a.id);
      const p = cleanPerson(a, cur ? cur.at : now);
      if (cur) return cur.name === p.name && cur.kind === p.kind ? none : { set: { [`people.${a.id}`]: p }, del: [] };
      if (people.length >= LIMITS.people) throw fail(400, `A trip holds ${LIMITS.people} people.`);
      return { set: { [`people.${a.id}`]: p }, del: [] };
    }
    if (a.t === 'unperson') {
      // Someone is not coming: they and their things come off.
      if (!pids.includes(a.id)) return none;
      return { set: {}, del: [`people.${a.id}`].concat(items.filter((it) => it.who === a.id).map((it) => `items.${it.id}`)) };
    }
    if (a.t === 'reset') {
      // Pack again for the way home: every tick comes off.
      return { set: {}, del: items.filter((it) => it.done === true).map((it) => `items.${it.id}.done`) };
    }
    if (a.t === 'details') {
      const set = {};
      if (a.title !== undefined) { const t = cleanTitle(a.title) || 'Our trip'; if (t !== doc.title) set.title = t; }
      if (a.when !== undefined) { const w = cleanWhen(a.when, today); if (w !== doc.when) set.when = w; }
      if (a.nights !== undefined) { const n = cleanNights(a.nights); if (n !== doc.nights) set.nights = n; }
      if (a.weather !== undefined) { if (!isWeather(a.weather)) throw fail(400, 'Cold, mild or hot?'); if (a.weather !== doc.weather) set.weather = a.weather; }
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
    const people = {};
    for (const p of peopleOf(doc)) { const { id, ...rest } = p; people[id] = rest; }
    const items = {};
    for (const it of itemsOf(doc)) { const { id, ...rest } = it; items[id] = rest; }
    return {
      id: isListId(doc.id) ? doc.id : '',
      title: tidy(doc.title).slice(0, LIMITS.title) || 'Our trip',
      when: isDay(doc.when) ? doc.when : '',
      nights: Number.isInteger(doc.nights) && doc.nights >= 1 && doc.nights <= LIMITS.nights ? doc.nights : 3,
      weather: isWeather(doc.weather) ? doc.weather : 'mild',
      t: String(Number(doc.v) || 0),
      people, items,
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
    const people = peopleOf(v);
    const items = itemsOf(v);
    const things = items.filter((it) => it.who !== 'door');
    const group = (id, name, kind) => {
      const rows = things.filter((it) => it.who === id);
      return { id, name, kind, items: rows, total: rows.length, packed: rows.filter((it) => it.done === true).length };
    };
    const groups = people.map((p) => group(p.id, p.name, p.kind)).concat([group('all', 'Everyone', '')]);
    const door = items.filter((it) => it.who === 'door');
    const nameOf = (who) => (who === 'all' ? 'Everyone' : (people.find((p) => p.id === who) || { name: '' }).name);
    // What can only go in on the morning, and is not in yet.
    const late = things.filter((it) => it.late).map((it) => ({ ...it, whose: nameOf(it.who) }));
    const total = things.length, packed = things.filter((it) => it.done === true).length;
    const doorDone = door.filter((it) => it.done === true).length;
    return {
      people, groups, door, late,
      total, packed, left: total - packed,
      lateLeft: late.filter((it) => it.done !== true).length,
      doorTotal: door.length, doorDone,
      allPacked: total > 0 && packed === total,
      ready: total > 0 && packed === total && doorDone === door.length,
      days: daysTo(v.when, today), countdown: countdown(v.when, today), dayWords: dayWords(v.when),
      nightsWords: `${v.nights} ${v.nights === 1 ? 'night' : 'nights'}`,
    };
  }

  /** What is still to pack, as words to paste into a message. */
  function leftText(v, today) {
    const p = plan(v, today);
    const lines = [`Still to pack for ${v.title || 'our trip'}`];
    for (const g of p.groups) {
      const rows = g.items.filter((it) => it.done !== true);
      if (rows.length) lines.push(`${g.name}: ${rows.map(label).join(', ')}`);
    }
    if (lines.length === 1) lines.push(p.total ? 'Nothing - it is all in.' : 'Nothing on the list yet.');
    return lines.join('\n');
  }

  return {
    LIMITS, WEATHER, KINDS, DOOR, DAY,
    fail, own, tidy, refuse, cleanName, cleanWho, cleanTitle,
    isDay, daysTo, cleanWhen, cleanNights, dayWords, countdown, isWeather, isKind,
    isListId, isKey, isItemId, isPersonId, parseLink,
    cleanPerson, peopleOf, cleanItem, itemsOf, label,
    starter, starterShared, starterDoor,
    cleanList, act, changed, patch, view, expired, plan, leftText,
  };
}));
