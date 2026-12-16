// Stamped's rules, in one file that runs three times: in the page, in the
// server and in the tests. See ../CLAUDE.md.
//
// NO CLOCK AND NO DICE HERE: `now`, today and every id are handed in, so
// the same list and the same tap always give the same answer (tested by
// reading this source).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.StampedCore = factory();
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const DAY = 86400000;
  const LIMITS = { cards: 300, name: 40, note: 60, title: 60, bulk: 60, keepDays: 400 };

  /** An error the app means: its words may be shown. */
  function fail(status, message, extra) {
    return Object.assign(new Error(message), { status, expose: true }, extra || {});
  }
  const own = (o, k) => Object.prototype.hasOwnProperty.call(o || {}, k);

  /* ---------------------------------------------------------------- *
   * Text. Free text is a name as it goes on the envelope's front ("The
   * Hendersons", "Auntie Bea"), a short note and the list's name. Anything
   * that looks like a way to reach a person - an address among them - or
   * like markup, is refused with a reason, never quietly changed.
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
  /** A street address or a postcode: this list holds names, never where
   *  anyone lives. */
  function looksLikeAddress(s) {
    return /\b\d{1,5}[a-z]?\s+\S+(\s+\S+)?\s+(street|st|road|rd|avenue|ave|lane|ln|drive|dr|close|court|ct|way|place|pl|crescent|terrace|boulevard|blvd)\b\.?/i.test(s)
      || /\b[A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2}\b/.test(s)   // a UK postcode
      || /\b\d{5}(-\d{4})?\b/.test(s);                     // a US ZIP code
  }
  function noAddress(v, max, what) {
    const s = refuse(v, max, what);
    if (looksLikeAddress(s)) throw fail(400, `No addresses - ${what} is all this needs. Your address book keeps where they live.`);
    return s;
  }
  const cleanName = (v) => noAddress(v, LIMITS.name, 'a name');
  const cleanNote = (v) => noAddress(v, LIMITS.note, 'the note');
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
  /** The last posting day, if one is set: any real day from a month ago to
   *  400 days on. '' is "not set". */
  function cleanWhen(v, today) {
    if (v === '' || v === null) return '';
    if (!isDay(v)) throw fail(400, 'Pick the last day to post, or leave it empty.');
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
    if (n > 1) return `${n} days left to post`;
    if (n === 1) return 'Post by tomorrow';
    if (n === 0) return 'Post today';
    return 'The last posting day has passed';
  }

  /* ---------------------------------------------------------------- *
   * Ids and the link
   * ---------------------------------------------------------------- */
  const isListId = (s) => typeof s === 'string' && /^[A-Za-z0-9_-]{16}$/.test(s);
  const isKey = (s) => typeof s === 'string' && /^[A-Za-z0-9_-]{22}$/.test(s);
  /** A card's id: `c` and eight hex digits - safe as a key in a document. */
  const isCardId = (s) => typeof s === 'string' && /^c[0-9a-f]{8}$/.test(s);
  /** "<list id>.<key>", as the link's #fragment carries it. */
  function parseLink(s) {
    const m = /^([A-Za-z0-9_-]{16})\.([A-Za-z0-9_-]{22})$/.exec(typeof s === 'string' ? s : '');
    return m ? { id: m[1], key: m[2] } : null;
  }

  /* ---------------------------------------------------------------- *
   * A card: one name on the list.
   *
   *   {name, group, abroad, hand, note, w, p, g, at}
   *
   * `abroad` = it goes overseas (post it earlier; a different stamp).
   * `hand` = handed over, not posted: it needs no stamp. `w` = written,
   * `p` = posted (or handed over), `g` = theirs has arrived. w, p and g
   * are stored only when true, and a posted card is a written one.
   * ---------------------------------------------------------------- */
  const GROUPS = [
    { id: 'family', label: 'Family' },
    { id: 'friends', label: 'Friends' },
    { id: 'neighbours', label: 'Neighbours' },
    { id: 'work', label: 'Work' },
    { id: 'other', label: 'Everyone else' },
  ];
  const groupOf = (id) => GROUPS.find((g) => g.id === id) || null;
  const FLAGS = ['w', 'p', 'g'];
  function cleanCard(b, at) {
    const src = b && typeof b === 'object' ? b : {};
    const name = cleanName(src.name);
    if (!name) throw fail(400, 'Type a name.');
    const group = src.group === undefined ? 'other' : src.group;
    if (!groupOf(group)) throw fail(400, 'Pick a group from the list.');
    return { name, group, abroad: src.abroad === true, hand: src.hand === true, note: cleanNote(src.note), at: Number(at) || 0 };
  }
  /** The ticks a stored card carries: only real `true`s, and posted
   *  means written. */
  function flagsOf(raw) {
    const out = {};
    if (raw && raw.p === true) { out.w = true; out.p = true; } else if (raw && raw.w === true) out.w = true;
    if (raw && raw.g === true) out.g = true;
    return out;
  }
  /** Every name on a list, cleaned on every read, by name within the
   *  order they were added (the page groups and sorts). */
  function cardsOf(doc) {
    const src = doc && doc.cards && typeof doc.cards === 'object' && !Array.isArray(doc.cards) ? doc.cards : {};
    const out = [];
    for (const id of Object.keys(src)) {
      if (!isCardId(id)) continue;
      const raw = src[id];
      let c;
      try { c = cleanCard(raw, raw && raw.at); } catch (e) { continue; }
      out.push({ id, ...c, ...flagsOf(raw) });
    }
    out.sort((a, b) => (a.at - b.at) || (a.id < b.id ? -1 : 1));
    return out.slice(0, LIMITS.cards);
  }
  /** Lines pasted from somewhere ("one name a line") as names: blank
   *  lines dropped, a leading bullet or number taken off, the same name
   *  twice kept once. */
  function splitNames(text) {
    const seen = new Set(), out = [];
    for (const line of String(text == null ? '' : text).split(/\r?\n/)) {
      const s = tidy(line.replace(/^\s*(?:[-*•]|\d{1,3}[.)])\s+/, ''));
      const k = s.toLowerCase();
      if (!s || seen.has(k)) continue;
      seen.add(k); out.push(s);
    }
    return out;
  }

  /* ---------------------------------------------------------------- *
   * A list
   * ---------------------------------------------------------------- */
  /** What a new list may take from the page: its name, the last posting
   *  day and the names. Nothing else posted is read. */
  function cleanList(b, today, now) {
    const src = b && typeof b === 'object' ? b : {};
    const title = cleanTitle(src.title) || 'Christmas cards';
    const when = src.when === undefined ? '' : cleanWhen(src.when, today);
    const given = src.cards && typeof src.cards === 'object' && !Array.isArray(src.cards) ? src.cards : {};
    const ids = Object.keys(given);
    if (ids.length > LIMITS.cards) throw fail(400, `A list holds ${LIMITS.cards} names.`);
    const cards = {};
    ids.forEach((id, i) => {
      if (!isCardId(id)) throw fail(400, 'That list could not be read.');
      const raw = given[id];
      cards[id] = { ...cleanCard(raw, Number(raw && raw.at) || now + i), ...flagsOf(raw) };
    });
    return { title, when, cards };
  }

  /** One door for every change. Answers {set, del}: dotted keys to write
   *  and to remove. The same thing twice writes nothing. */
  function act(doc, action, ctx) {
    const a = action && typeof action === 'object' ? action : {};
    const now = Number(ctx && ctx.now) || 0;
    const today = ctx && ctx.today;
    const cards = cardsOf(doc);
    const find = (id) => (isCardId(id) ? cards.find((c) => c.id === id) : null);
    const none = { set: {}, del: [] };
    const full = (extra) => { if (cards.length + extra > LIMITS.cards) throw fail(400, `A list holds ${LIMITS.cards} names. Take some off first.`); };
    if (a.t === 'add') {
      if (!isCardId(a.id)) throw fail(400, 'That could not be added.');
      if (find(a.id)) return none; // the same tap, sent twice
      const c = cleanCard(a.card, now);
      full(1);
      return { set: { [`cards.${a.id}`]: c }, del: [] };
    }
    if (a.t === 'bulk') {
      // Several names at once (a pasted list): all of them or none.
      const src = a.cards && typeof a.cards === 'object' && !Array.isArray(a.cards) ? a.cards : null;
      const ids = src ? Object.keys(src) : [];
      if (!ids.length || ids.length > LIMITS.bulk) throw fail(400, `Add up to ${LIMITS.bulk} names at a time.`);
      const set = {};
      let i = 0;
      for (const id of ids) {
        if (!isCardId(id)) throw fail(400, 'That could not be added.');
        const c = cleanCard(src[id], now + i++);
        if (!find(id)) set[`cards.${id}`] = c;
      }
      full(Object.keys(set).length);
      return { set, del: [] };
    }
    if (a.t === 'edit') {
      const cur = find(a.id);
      if (!cur) throw fail(404, 'That name is not on the list any more.');
      const c = { ...cleanCard(a.card, cur.at), ...flagsOf(cur) };
      const { id: _id, ...was } = cur;
      if (JSON.stringify(was) === JSON.stringify(c)) return none;
      return { set: { [`cards.${a.id}`]: c }, del: [] };
    }
    if (a.t === 'mark') {
      // w (written), p (posted) or g (theirs arrived), on or off. Posting
      // a card writes it; un-writing a card un-posts it.
      const cur = find(a.id);
      if (!cur) throw fail(404, 'That name is not on the list any more.');
      if (!FLAGS.includes(a.k)) throw fail(400, 'That is not something a card can be.');
      const on = a.on === true;
      const want = { w: cur.w === true, p: cur.p === true, g: cur.g === true };
      want[a.k] = on;
      if (a.k === 'p' && on) want.w = true;
      if (a.k === 'w' && !on) want.p = false;
      const out = { set: {}, del: [] };
      for (const k of FLAGS) {
        if (want[k] === (cur[k] === true)) continue;
        if (want[k]) out.set[`cards.${a.id}.${k}`] = true; else out.del.push(`cards.${a.id}.${k}`);
      }
      return out;
    }
    if (a.t === 'del') {
      if (!find(a.id)) return none;
      return { set: {}, del: [`cards.${a.id}`] };
    }
    if (a.t === 'reset') {
      // Next year: every tick comes off, every name stays.
      const del = [];
      for (const c of cards) for (const k of FLAGS) if (c[k] === true) del.push(`cards.${c.id}.${k}`);
      return { set: {}, del };
    }
    if (a.t === 'details') {
      const set = {};
      if (a.title !== undefined) { const t = cleanTitle(a.title) || 'Christmas cards'; if (t !== doc.title) set.title = t; }
      if (a.when !== undefined) { const w = cleanWhen(a.when, today); if (w !== (doc.when || '')) set.when = w; }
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
    const cards = {};
    for (const c of cardsOf(doc)) { const { id, ...rest } = c; cards[id] = rest; }
    return {
      id: isListId(doc.id) ? doc.id : '',
      title: tidy(doc.title).slice(0, LIMITS.title) || 'Christmas cards',
      when: isDay(doc.when) ? doc.when : '',
      t: String(Number(doc.v) || 0),
      cards,
    };
  }
  /** Past its keep-by day: 400 days after the last change, so the list is
   *  still there next December. */
  function expired(doc, now) {
    const t = Date.parse(doc && doc.updatedAt);
    return !Number.isFinite(t) || now - t > LIMITS.keepDays * DAY;
  }

  /* ---------------------------------------------------------------- *
   * Where things stand. Nothing here is stored: it is worked out from the
   * list on every read.
   * ---------------------------------------------------------------- */
  const byName = (a, b) => (a.name.toLowerCase() < b.name.toLowerCase() ? -1 : a.name.toLowerCase() > b.name.toLowerCase() ? 1 : (a.id < b.id ? -1 : 1));
  function plan(v, today) {
    const cards = cardsOf(v).sort(byName);
    const groups = GROUPS.map((g) => {
      const rows = cards.filter((c) => c.group === g.id);
      return { id: g.id, label: g.label, cards: rows, total: rows.length, posted: rows.filter((c) => c.p === true).length };
    }).filter((g) => g.total > 0);
    const toWrite = cards.filter((c) => c.w !== true);
    const toPost = cards.filter((c) => c.w === true && c.p !== true);
    const unsent = cards.filter((c) => c.p !== true);
    // They sent one and yours has not gone: the list nobody wants to be on.
    const owe = cards.filter((c) => c.g === true && c.p !== true);
    // Stamps still to buy: every card not yet gone that is not handed over.
    const needStamp = unsent.filter((c) => !c.hand);
    const stampsAbroad = needStamp.filter((c) => c.abroad).length;
    // Abroad first: those have to go soonest.
    const first = (rows) => rows.slice().sort((a, b) => (Number(b.abroad) - Number(a.abroad)) || byName(a, b));
    const posted = cards.length - unsent.length;
    return {
      cards, groups,
      total: cards.length, written: cards.length - toWrite.length, posted, left: unsent.length,
      toWrite: first(toWrite), toPost: first(toPost), owe: first(owe),
      got: cards.filter((c) => c.g === true).length,
      stamps: needStamp.length, stampsAbroad, stampsHome: needStamp.length - stampsAbroad,
      byHand: unsent.filter((c) => c.hand).length,
      abroadLeft: unsent.filter((c) => c.abroad).length,
      allPosted: cards.length > 0 && unsent.length === 0,
      days: daysTo(v.when, today), countdown: countdown(v.when, today), dayWords: dayWords(v.when),
    };
  }

  /** What is still to do, as words to paste into a message. */
  function leftText(v, today) {
    const p = plan(v, today);
    const lines = [`${v.title || 'Christmas cards'}: ${p.posted} of ${p.total} sent`];
    if (!p.total) return 'No names on the list yet.';
    const names = (rows) => rows.map((c) => c.name + (c.abroad ? ' (abroad)' : '')).join(', ');
    if (p.owe.length) lines.push(`They sent one, we haven’t: ${names(p.owe)}`);
    if (p.toWrite.length) lines.push(`To write: ${names(p.toWrite)}`);
    if (p.toPost.length) lines.push(`Written, to post: ${names(p.toPost)}`);
    if (p.stamps) lines.push(`Stamps to buy: ${p.stamps}${p.stampsAbroad ? ` (${p.stampsAbroad} for abroad)` : ''}`);
    if (p.allPosted) lines.push('All sent.');
    return lines.join('\n');
  }

  return {
    LIMITS, GROUPS, FLAGS, DAY,
    fail, own, tidy, refuse, looksLikeAddress, cleanName, cleanNote, cleanTitle,
    isDay, daysTo, cleanWhen, dayWords, countdown,
    isListId, isKey, isCardId, parseLink,
    groupOf, cleanCard, flagsOf, cardsOf, splitNames,
    cleanList, act, changed, patch, view, expired, plan, leftText,
  };
}));
