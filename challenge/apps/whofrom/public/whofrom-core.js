// Whofrom's rules, in one file that runs three times: in the page, in
// the server and in the tests. See ../CLAUDE.md.
//
// NO CLOCK AND NO DICE HERE: `now` and every id are handed in, so the same
// list always gives the same answer (tested by reading this source).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.WhofromCore = factory();
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const DAY = 86400000;
  const LIMITS = { gifts: 200, title: 60, what: 40, who: 24, keepDays: 90 };

  /** An error the app means: its words may be shown. */
  function fail(status, message, extra) {
    return Object.assign(new Error(message), { status, expose: true }, extra || {});
  }
  const own = (o, k) => Object.prototype.hasOwnProperty.call(o || {}, k);

  /* ---------------------------------------------------------------- *
   * Text: the list's name, what a present is, who it was for and who
   * it was from.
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
  /** Two names are the same whatever their capitals. */
  const fold = (s) => tidy(s).toLowerCase();

  /* ---------------------------------------------------------------- *
   * Ids and the link
   * ---------------------------------------------------------------- */
  const isListId = (s) => typeof s === 'string' && /^[A-Za-z0-9_-]{16}$/.test(s);
  const isKey = (s) => typeof s === 'string' && /^[A-Za-z0-9_-]{22}$/.test(s);
  /** A present's id is `w` and eight hex digits: safe as a key inside a
   *  document. */
  const isGiftId = (s) => typeof s === 'string' && /^w[0-9a-f]{8}$/.test(s);
  /** "<list id>.<key>", as the link's #fragment carries it. */
  function parseLink(s) {
    const m = /^([A-Za-z0-9_-]{16})\.([A-Za-z0-9_-]{22})$/.exec(typeof s === 'string' ? s : '');
    return m ? { id: m[1], key: m[2] } : null;
  }

  /* ---------------------------------------------------------------- *
   * A present: {what, to, from, th, at}
   *
   * What it was, who opened it, who gave it (a first name, or "Grandma
   * and Grandad"), and whether they have been thanked for it.
   * ---------------------------------------------------------------- */
  function cleanGift(d) {
    const src = d && typeof d === 'object' ? d : {};
    const what = refuse(src.what, LIMITS.what, 'what it was');
    if (!what) throw fail(400, 'What was it?');
    const to = refuse(src.to, LIMITS.who, 'who it was for');
    if (!to) throw fail(400, 'Who opened it?');
    const from = refuse(src.from, LIMITS.who, 'who it was from');
    if (!from) throw fail(400, 'Who was it from?');
    return { what, to, from };
  }
  function giftsOf(doc) {
    const src = doc && doc.gifts && typeof doc.gifts === 'object' && !Array.isArray(doc.gifts) ? doc.gifts : {};
    const out = [];
    for (const id of Object.keys(src)) {
      if (!isGiftId(id)) continue;
      const d = src[id];
      if (!d || typeof d !== 'object') continue;
      const what = tidy(d.what).slice(0, LIMITS.what), to = tidy(d.to).slice(0, LIMITS.who), from = tidy(d.from).slice(0, LIMITS.who);
      if (!what || !to || !from) continue;
      out.push({ id, what, to, from, th: d.th === true, at: Number(d.at) || 0 });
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
      const d = given[id] && typeof given[id] === 'object' ? given[id] : {};
      gifts[id] = { ...cleanGift(d), th: d.th === true, at: Number(d.at) || now + i };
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
      // Note a present, or correct one: the page chooses the id, so the
      // same tap sent twice notes it once. A correction never touches
      // whether it has been thanked for.
      if (!isGiftId(a.id)) throw fail(400, 'That could not be saved.');
      const cur = gifts.find((g) => g.id === a.id);
      const d = cleanGift(a.gift);
      if (cur) {
        const set = {};
        for (const k of ['what', 'to', 'from']) if (d[k] !== cur[k]) set[`gifts.${a.id}.${k}`] = d[k];
        return { set, del: [] };
      }
      if (gifts.length >= LIMITS.gifts) throw fail(400, `A list holds ${LIMITS.gifts} presents.`);
      return { set: { [`gifts.${a.id}`]: { ...d, th: false, at: now } }, del: [] };
    }
    if (a.t === 'ungift') {
      if (!isGiftId(a.id) || !gifts.some((g) => g.id === a.id)) return none;
      return { set: {}, del: [`gifts.${a.id}`] };
    }
    if (a.t === 'thank') {
      // One present thanked for, or un-thanked.
      const g = isGiftId(a.id) ? gifts.find((x) => x.id === a.id) : null;
      if (!g) throw fail(404, 'That present is not on the list any more.');
      if (typeof a.on !== 'boolean') throw fail(400, 'Tick it or untick it.');
      return g.th === a.on ? none : { set: { [`gifts.${a.id}.th`]: a.on }, del: [] };
    }
    if (a.t === 'thanks') {
      // One note written: everything one person was given by one giver,
      // ticked together. Names match whatever their capitals.
      if (typeof a.on !== 'boolean') throw fail(400, 'Tick it or untick it.');
      const to = fold(refuse(a.to, LIMITS.who, 'who it was for')), from = fold(refuse(a.from, LIMITS.who, 'who it was from'));
      const set = {};
      for (const g of gifts) if (fold(g.to) === to && fold(g.from) === from && g.th !== a.on) set[`gifts.${g.id}.th`] = a.on;
      return { set, del: [] };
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

  /** What the page is sent: the list, never its link key or anything
   *  else the document holds. `t` is the version, for `?since=`. */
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
  /** Past its keep-by day: 90 days after the last change. */
  function expired(doc, now) {
    const t = Date.parse(doc && doc.updatedAt);
    return !Number.isFinite(t) || now - t > LIMITS.keepDays * DAY;
  }

  /* ---------------------------------------------------------------- *
   * Where the thank-yous stand. Nothing here is stored.
   * ---------------------------------------------------------------- */
  function plan(v) {
    const gifts = giftsOf(v);
    // Who opened what: each person, in the order they first appear, with
    // their presents newest first. The first spelling typed is shown.
    const byTo = new Map();
    for (const g of gifts) { const k = fold(g.to); if (!byTo.has(k)) byTo.set(k, { name: g.to, gifts: [] }); byTo.get(k).gifts.push(g); }
    const people = [...byTo.values()].map((p) => ({ ...p, gifts: p.gifts.slice().reverse() }));
    // The notes to write: one for each (giver, person who opened), with
    // everything that giver gave that person. A note is done when every
    // present in it is ticked.
    const byPair = new Map();
    for (const g of gifts) {
      const k = `${fold(g.from)}\n${fold(g.to)}`;
      if (!byPair.has(k)) byPair.set(k, { from: g.from, to: g.to, gifts: [] });
      byPair.get(k).gifts.push(g);
    }
    const notes = [...byPair.values()].map((n) => ({ ...n, done: n.gifts.every((g) => g.th), some: n.gifts.some((g) => g.th) }));
    // Givers, each with their notes: whoever still has one to write first.
    const byFrom = new Map();
    for (const n of notes) { const k = fold(n.from); if (!byFrom.has(k)) byFrom.set(k, { name: n.from, notes: [] }); byFrom.get(k).notes.push(n); }
    const givers = [...byFrom.values()].map((gv) => ({ ...gv, left: gv.notes.filter((n) => !n.done).length }));
    givers.sort((a, b) => (a.left === 0 ? 1 : 0) - (b.left === 0 ? 1 : 0));
    const written = notes.filter((n) => n.done).length;
    return {
      gifts, people, notes, givers,
      count: gifts.length, thanked: gifts.filter((g) => g.th).length,
      written, left: notes.length - written,
      allDone: notes.length > 0 && written === notes.length,
      names: people.map((p) => p.name), from: [...byFrom.values()].map((g) => g.name),
      last: gifts.length ? gifts[gifts.length - 1] : null,
      full: gifts.length >= LIMITS.gifts,
    };
  }
  /** "a, b and c". */
  function listed(words) {
    if (words.length <= 1) return words.join('');
    return `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`;
  }
  /** A present as it reads in the middle of a sentence: "Scooter" becomes
   *  "scooter"; "iPad", "LEGO" and "2 books" are left as typed. */
  const inline = (what) => (/^[A-Z][a-z]/.test(what) ? what.charAt(0).toLowerCase() + what.slice(1) : what);
  /** A start for one thank-you note: plain words to copy and make your
   *  own. No model wrote it. */
  function noteText(n) {
    const things = listed(n.gifts.map((g) => `the ${inline(g.what)}`));
    return `Dear ${n.from},\n\nThank you so much for ${things}.\n\nLove from ${n.to}`;
  }
  /** Everything, in words: who gave whom what. */
  function sayText(v) {
    const p = plan(v);
    const lines = [`${v.title || 'Presents'} - who gave what`];
    for (const per of p.people) {
      lines.push('', `${per.name}:`);
      for (const g of per.gifts.slice().reverse()) lines.push(`- ${g.what} (from ${g.from})`);
    }
    if (lines.length === 1) lines.push('Nothing yet.');
    return lines.join('\n');
  }

  return {
    LIMITS, DAY,
    fail, own, tidy, refuse, cleanTitle, fold,
    isListId, isKey, isGiftId, parseLink,
    cleanGift, giftsOf, cleanList, act, changed, patch, view, expired, plan, listed, inline, noteText, sayText,
  };
}));
