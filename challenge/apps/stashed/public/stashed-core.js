// Stashed's rules, in one file that runs three times: in the page, in
// the server and in the tests. See ../CLAUDE.md.
//
// NO CLOCK AND NO DICE HERE: `now` and every id are handed in, so the same
// list always gives the same answer (tested by reading this source).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.StashedCore = factory();
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const DAY = 86400000;
  const LIMITS = { gifts: 120, title: 60, name: 40, who: 24, spot: 30, keepDays: 60 };

  /** An error the app means: its words may be shown. */
  function fail(status, message, extra) {
    return Object.assign(new Error(message), { status, expose: true }, extra || {});
  }
  const own = (o, k) => Object.prototype.hasOwnProperty.call(o || {}, k);

  /* ---------------------------------------------------------------- *
   * Text: the list's name, what a present is, who it is for, where it is.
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
  const cleanTitle = (v) => refuse(v, LIMITS.title, 'the list’s name');
  /** Two names or two places are the same whatever their capitals. */
  const fold = (s) => tidy(s).toLowerCase();

  /* ---------------------------------------------------------------- *
   * Ids and the link
   * ---------------------------------------------------------------- */
  const isListId = (s) => typeof s === 'string' && /^[A-Za-z0-9_-]{16}$/.test(s);
  const isKey = (s) => typeof s === 'string' && /^[A-Za-z0-9_-]{22}$/.test(s);
  /** A present's id is `s` and eight hex digits: safe as a key inside a
   *  document. */
  const isGiftId = (s) => typeof s === 'string' && /^s[0-9a-f]{8}$/.test(s);
  /** "<list id>.<key>", as the link's #fragment carries it. */
  function parseLink(s) {
    const m = /^([A-Za-z0-9_-]{16})\.([A-Za-z0-9_-]{22})$/.exec(typeof s === 'string' ? s : '');
    return m ? { id: m[1], key: m[2] } : null;
  }

  /* ---------------------------------------------------------------- *
   * A present: {name, who, spot, w, t, o, at}
   *
   * What it is, who it is for (a first name), where it is hidden, and
   * three ticks that hold only what is true: `w` wrapped, `t` labelled
   * with their name, `o` out - fetched from its hiding place.
   * ---------------------------------------------------------------- */
  const TICKS = ['w', 't', 'o'];
  /** Usual hiding places, to tap rather than type. */
  const SPOTS = ['Top of the wardrobe', 'Under our bed', 'The loft', 'The garage', 'Boot of the car', 'At a neighbour’s', 'At work', 'Not here yet'];
  function cleanGift(g, at) {
    const src = g && typeof g === 'object' ? g : {};
    const name = refuse(src.name, LIMITS.name, 'what the present is');
    if (!name) throw fail(400, 'What is it?');
    const who = refuse(src.who, LIMITS.who, 'a first name');
    if (!who) throw fail(400, 'Who is it for?');
    const spot = refuse(src.spot === undefined || src.spot === null ? '' : src.spot, LIMITS.spot, 'the hiding place');
    return { name, who, spot, w: src.w === true, t: src.t === true, o: src.o === true, at: Number(at) || 0 };
  }
  function giftsOf(doc) {
    const src = doc && doc.gifts && typeof doc.gifts === 'object' && !Array.isArray(doc.gifts) ? doc.gifts : {};
    const out = [];
    for (const id of Object.keys(src)) {
      if (!isGiftId(id)) continue;
      const g = src[id];
      if (!g || typeof g !== 'object') continue;
      const name = tidy(g.name).slice(0, LIMITS.name), who = tidy(g.who).slice(0, LIMITS.who);
      if (!name || !who) continue;
      out.push({ id, name, who, spot: tidy(g.spot).slice(0, LIMITS.spot), w: g.w === true, t: g.t === true, o: g.o === true, at: Number(g.at) || 0 });
    }
    out.sort((a, b) => (a.at - b.at) || (a.id < b.id ? -1 : 1));
    return out.slice(0, LIMITS.gifts);
  }

  /** What a new list on a link may take from the page: its name and the
   *  presents. Nothing else posted is read. */
  function cleanList(b, now) {
    const src = b && typeof b === 'object' ? b : {};
    const title = cleanTitle(src.title) || 'Presents';
    const given = src.gifts && typeof src.gifts === 'object' && !Array.isArray(src.gifts) ? src.gifts : {};
    const ids = Object.keys(given);
    if (ids.length > LIMITS.gifts) throw fail(400, `A list holds ${LIMITS.gifts} presents.`);
    const gifts = {};
    ids.forEach((id, i) => {
      if (!isGiftId(id)) throw fail(400, 'That list could not be read.');
      gifts[id] = cleanGift(given[id], Number(given[id] && given[id].at) || now + i);
    });
    return { title, gifts };
  }

  /** One door for every change. Answers {set, del}: dotted keys to write
   *  and to remove. The same thing twice writes nothing. */
  function act(doc, action, ctx) {
    const a = action && typeof action === 'object' ? action : {};
    const now = Number(ctx && ctx.now) || 0;
    const none = { set: {}, del: [] };
    const gifts = giftsOf(doc);
    if (a.t === 'gift') {
      // Add a present, or change what it is, who it is for or where it is.
      // Its ticks are kept: they change only through `tick`.
      if (!isGiftId(a.id)) throw fail(400, 'That present could not be saved.');
      const cur = gifts.find((g) => g.id === a.id);
      const src = a.gift && typeof a.gift === 'object' ? a.gift : {};
      if (cur) {
        const g = cleanGift({ ...src, w: cur.w, t: cur.t, o: cur.o }, cur.at);
        // Moved to a new hiding place: it is not "out" any more.
        if (g.spot !== cur.spot) g.o = false;
        return ['name', 'who', 'spot', 'o'].every((k) => g[k] === cur[k]) ? none : { set: { [`gifts.${a.id}`]: g }, del: [] };
      }
      if (gifts.length >= LIMITS.gifts) throw fail(400, `A list holds ${LIMITS.gifts} presents.`);
      return { set: { [`gifts.${a.id}`]: cleanGift({ ...src, w: src.w === true, t: false, o: false }, now) }, del: [] };
    }
    if (a.t === 'tick') {
      const cur = isGiftId(a.id) ? gifts.find((g) => g.id === a.id) : null;
      if (!cur) throw fail(404, 'That present is not on the list any more.');
      if (!TICKS.includes(a.k)) throw fail(400, 'That is not something to tick.');
      if (typeof a.on !== 'boolean') throw fail(400, 'Tick it or untick it.');
      return cur[a.k] === a.on ? none : { set: { [`gifts.${a.id}.${a.k}`]: a.on }, del: [] };
    }
    if (a.t === 'ungift') {
      if (!isGiftId(a.id) || !gifts.some((g) => g.id === a.id)) return none;
      return { set: {}, del: [`gifts.${a.id}`] };
    }
    if (a.t === 'details') {
      const t = cleanTitle(a.title) || 'Presents';
      return t === doc.title ? none : { set: { title: t }, del: [] };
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
    const gifts = {};
    for (const g of giftsOf(doc)) { const { id, ...rest } = g; gifts[id] = rest; }
    return {
      id: isListId(doc.id) ? doc.id : '',
      title: tidy(doc.title).slice(0, LIMITS.title) || 'Presents',
      t: String(Number(doc.v) || 0),
      gifts,
    };
  }
  /** Past its keep-by day: 60 days after the last change. */
  function expired(doc, now) {
    const t = Date.parse(doc && doc.updatedAt);
    return !Number.isFinite(t) || now - t > LIMITS.keepDays * DAY;
  }

  /* ---------------------------------------------------------------- *
   * Where things stand. Nothing here is stored.
   * ---------------------------------------------------------------- */
  /** Group by a text field, however it was capitalised: the first
   *  spelling typed is the one shown. */
  function groupBy(gifts, key, blank) {
    const map = new Map();
    for (const g of gifts) {
      const k = fold(g[key]);
      if (!map.has(k)) map.set(k, { name: g[key] || blank, gifts: [] });
      map.get(k).gifts.push(g);
    }
    return [...map.values()];
  }
  function plan(v) {
    const gifts = giftsOf(v);
    const people = groupBy(gifts, 'who', '').map((p) => ({ name: p.name, gifts: p.gifts, count: p.gifts.length, wrapped: p.gifts.filter((g) => g.w).length }));
    // The piles: who has most, who has fewest, and by how many.
    let even = null;
    if (people.length > 1) {
      const most = people.reduce((m, p) => (p.count > m.count ? p : m), people[0]);
      const least = people.reduce((m, p) => (p.count < m.count ? p : m), people[0]);
      even = { most: most.name, least: least.name, gap: most.count - least.count };
    }
    // A present with no place typed is "somewhere", and listed last.
    const spots = groupBy(gifts, 'spot', 'No place written down').map((s) => ({ name: s.name, known: Boolean(s.gifts[0].spot), gifts: s.gifts, left: s.gifts.filter((g) => !g.o) }));
    spots.sort((a, b) => Number(b.known) - Number(a.known));
    const toWrap = gifts.filter((g) => !g.w);
    const toTag = gifts.filter((g) => g.w && !g.t);
    const left = gifts.filter((g) => !g.o);
    return {
      gifts, people, even, spots, toWrap, toTag, left,
      count: gifts.length, wrapped: gifts.length - toWrap.length, out: gifts.length - left.length,
      nowhere: gifts.filter((g) => !g.spot && !g.o).length,
      allOut: gifts.length > 0 && left.length === 0,
      ready: gifts.length > 0 && !toWrap.length && !toTag.length,
      names: people.map((p) => p.name), places: spots.filter((s) => s.known).map((s) => s.name),
    };
  }

  return {
    LIMITS, TICKS, SPOTS, DAY,
    fail, own, tidy, refuse, cleanTitle, fold,
    isListId, isKey, isGiftId, parseLink,
    cleanGift, giftsOf, cleanList, act, changed, patch, view, expired, plan,
  };
}));
