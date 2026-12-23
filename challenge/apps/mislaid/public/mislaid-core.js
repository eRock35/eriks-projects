// Mislaid's rules, in one file that runs three times: in the page, in
// the server and in the tests. See ../CLAUDE.md.
//
// NO CLOCK AND NO DICE HERE: `now` and every id are handed in, so the same
// book always gives the same answer (tested by reading this source).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.MislaidCore = factory();
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const DAY = 86400000;
  const HOUR = 3600000;
  const LIMITS = { items: 300, title: 60, desc: 80, spot: 30, claim: 80, keepMin: 7, keepMax: 180, keepDefault: 28, soon: 7, keepDays: 180 };

  /** An error the app means: its words may be shown. */
  function fail(status, message, extra) {
    return Object.assign(new Error(message), { status, expose: true }, extra || {});
  }
  const own = (o, k) => Object.prototype.hasOwnProperty.call(o || {}, k);

  /* ---------------------------------------------------------------- *
   * Text: the venue's name, how to claim, what an item is and where it
   * is kept.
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
  const cleanTitle = (v) => refuse(v, LIMITS.title, 'the venue’s name');
  const cleanClaim = (v) => refuse(v === undefined || v === null ? '' : v, LIMITS.claim, 'how to claim');
  /** Two places are the same whatever their capitals. */
  const fold = (s) => tidy(s).toLowerCase();

  /* ---------------------------------------------------------------- *
   * Ids and the links
   * ---------------------------------------------------------------- */
  const isListId = (s) => typeof s === 'string' && /^[A-Za-z0-9_-]{16}$/.test(s);
  const isKey = (s) => typeof s === 'string' && /^[A-Za-z0-9_-]{22}$/.test(s);
  /** An item's id is `m` and eight hex digits: safe as a key inside a
   *  document. */
  const isItemId = (s) => typeof s === 'string' && /^m[0-9a-f]{8}$/.test(s);
  /** "<list id>.<key>", as the link's #fragment carries it. */
  function parseLink(s) {
    const m = /^([A-Za-z0-9_-]{16})\.([A-Za-z0-9_-]{22})$/.exec(typeof s === 'string' ? s : '');
    return m ? { id: m[1], key: m[2] } : null;
  }

  /* ---------------------------------------------------------------- *
   * What things are, how one is proved, and where the unclaimed go.
   * ---------------------------------------------------------------- */
  const KINDS = [
    { id: 'phone', label: 'Phone', many: 'Phones' },
    { id: 'keys', label: 'Keys', many: 'Keys' },
    { id: 'wallet', label: 'Wallet or purse', many: 'Wallets and purses', quiet: true },
    { id: 'card', label: 'Bank or ID card', many: 'Bank and ID cards', quiet: true },
    { id: 'coat', label: 'Coat or jacket', many: 'Coats and jackets' },
    { id: 'bag', label: 'Bag', many: 'Bags' },
    { id: 'wear', label: 'Hat, scarf or gloves', many: 'Hats, scarves and gloves' },
    { id: 'umbrella', label: 'Umbrella', many: 'Umbrellas' },
    { id: 'glasses', label: 'Glasses', many: 'Glasses' },
    { id: 'jewel', label: 'Jewellery or a watch', many: 'Jewellery and watches', quiet: true },
    { id: 'other', label: 'Something else', many: 'Other things' },
  ];
  const kindOf = (id) => KINDS.find((k) => k.id === id) || null;
  /** How the person showed it was theirs. */
  const PROOFS = [
    { id: 'described', label: 'Described it' },
    { id: 'unlocked', label: 'Unlocked it' },
    { id: 'id', label: 'Showed ID that matched' },
    { id: 'known', label: 'Staff know them' },
  ];
  /** Where something nobody came for went. */
  const ENDS = [
    { id: 'charity', label: 'Given to charity' },
    { id: 'police', label: 'Handed to the police' },
    { id: 'binned', label: 'Thrown away' },
  ];
  const has = (list, id) => typeof id === 'string' && list.some((x) => x.id === id);
  const time = (v) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);
  /** Days an unclaimed thing is kept before it may be moved on. */
  const keepOf = (doc) => (Number.isInteger(doc && doc.keep) && doc.keep >= LIMITS.keepMin && doc.keep <= LIMITS.keepMax ? doc.keep : LIMITS.keepDefault);
  function cleanKeep(n) {
    if (typeof n !== 'number' || !Number.isInteger(n) || n < LIMITS.keepMin || n > LIMITS.keepMax) throw fail(400, `Days to keep things: ${LIMITS.keepMin} to ${LIMITS.keepMax}.`);
    return n;
  }

  /* ---------------------------------------------------------------- *
   * An item: {kind, desc, spot, pub, at, out, how, outAt}
   *
   * `desc` is for staff: what a claim is checked against. `spot` is where
   * it is kept. `pub` says whether the board may mention it at all.
   * `out` is '' while it is held, 'back' once its owner has it, 'gone'
   * once it was moved on; `how` says how (a proof, or an end).
   * ---------------------------------------------------------------- */
  function cleanItem(d) {
    const src = d && typeof d === 'object' ? d : {};
    if (!kindOf(src.kind)) throw fail(400, 'What kind of thing is it?');
    const desc = refuse(src.desc, LIMITS.desc, 'the description');
    if (!desc) throw fail(400, 'Describe it - enough to check a claim against.');
    const spot = refuse(src.spot === undefined || src.spot === null ? '' : src.spot, LIMITS.spot, 'where it is kept');
    return { kind: src.kind, desc, spot, pub: src.pub === true };
  }
  function itemsOf(doc) {
    const src = doc && doc.items && typeof doc.items === 'object' && !Array.isArray(doc.items) ? doc.items : {};
    const out = [];
    for (const id of Object.keys(src)) {
      if (!isItemId(id)) continue;
      const d = src[id];
      if (!d || typeof d !== 'object' || !kindOf(d.kind)) continue;
      const desc = tidy(d.desc).slice(0, LIMITS.desc);
      if (!desc) continue;
      const state = d.out === 'back' && has(PROOFS, d.how) ? 'back' : d.out === 'gone' && has(ENDS, d.how) ? 'gone' : '';
      out.push({ id, kind: d.kind, desc, spot: tidy(d.spot).slice(0, LIMITS.spot), pub: d.pub === true, at: time(d.at), out: state, how: state ? d.how : '', outAt: state ? time(d.outAt) : 0 });
    }
    out.sort((a, b) => (a.at - b.at) || (a.id < b.id ? -1 : 1));
    return out.slice(0, LIMITS.items);
  }

  /** What a new book on a link may take from the page: its name, the days
   *  things are kept, how to claim, and the items. Nothing else posted is
   *  read. */
  function cleanList(b, now) {
    const src = b && typeof b === 'object' ? b : {};
    const title = cleanTitle(src.title) || 'Lost property';
    const keep = src.keep === undefined ? LIMITS.keepDefault : cleanKeep(src.keep);
    const claim = cleanClaim(src.claim);
    const given = src.items && typeof src.items === 'object' && !Array.isArray(src.items) ? src.items : {};
    const ids = Object.keys(given);
    if (ids.length > LIMITS.items) throw fail(400, `A book holds ${LIMITS.items} things. Clear what has gone.`);
    const items = {};
    ids.forEach((id, i) => {
      const d = given[id] && typeof given[id] === 'object' ? given[id] : {};
      if (!isItemId(id)) throw fail(400, 'That book could not be read.');
      const it = cleanItem(d);
      const state = d.out === undefined || d.out === '' ? '' : d.out;
      if (state !== '' && !(state === 'back' && has(PROOFS, d.how)) && !(state === 'gone' && has(ENDS, d.how))) throw fail(400, 'That book could not be read.');
      items[id] = { ...it, at: time(d.at) || now + i, out: state, how: state ? d.how : '', outAt: state ? (time(d.outAt) || now) : 0 };
    });
    return { title, keep, claim, items };
  }

  /** One door for every change. Answers {set, del}: dotted keys to write
   *  and to remove. The same thing twice writes nothing. */
  function act(doc, action, ctx) {
    const a = action && typeof action === 'object' ? action : {};
    const now = Number(ctx && ctx.now) || 0;
    const none = { set: {}, del: [] };
    const items = itemsOf(doc);
    const find = () => {
      const it = isItemId(a.id) ? items.find((x) => x.id === a.id) : null;
      if (!it) throw fail(404, 'That is not in the book any more.');
      return it;
    };
    if (a.t === 'item') {
      // Log something, or correct it: the page chooses the id, so the same
      // tap sent twice logs once. When it was found, and whether it has
      // gone, are never the page's to say here.
      if (!isItemId(a.id)) throw fail(400, 'That could not be saved.');
      const cur = items.find((x) => x.id === a.id);
      const d = cleanItem(a.item);
      if (cur) {
        const set = {};
        for (const k of ['kind', 'desc', 'spot', 'pub']) if (d[k] !== cur[k]) set[`items.${a.id}.${k}`] = d[k];
        return { set, del: [] };
      }
      if (items.length >= LIMITS.items) throw fail(400, `A book holds ${LIMITS.items} things. Clear what has gone.`);
      return { set: { [`items.${a.id}`]: { ...d, at: now, out: '', how: '', outAt: 0 } }, del: [] };
    }
    if (a.t === 'back' || a.t === 'gone') {
      // Handed back to its owner (and how they showed it was theirs), or
      // moved on (and where to). One or the other: undo first to change.
      const it = find();
      const list = a.t === 'back' ? PROOFS : ENDS;
      if (!has(list, a.how)) throw fail(400, a.t === 'back' ? 'How did they show it was theirs?' : 'Where did it go?');
      if (it.out === a.t) return it.how === a.how ? none : { set: { [`items.${a.id}.how`]: a.how }, del: [] };
      if (it.out) throw fail(400, it.out === 'back' ? 'That has already been handed back.' : 'That has already been moved on.');
      return { set: { [`items.${a.id}.out`]: a.t, [`items.${a.id}.how`]: a.how, [`items.${a.id}.outAt`]: now }, del: [] };
    }
    if (a.t === 'undo') {
      const it = find();
      if (!it.out) return none;
      return { set: { [`items.${a.id}.out`]: '', [`items.${a.id}.how`]: '', [`items.${a.id}.outAt`]: 0 }, del: [] };
    }
    if (a.t === 'unitem') {
      if (!isItemId(a.id) || !items.some((x) => x.id === a.id)) return none;
      return { set: {}, del: [`items.${a.id}`] };
    }
    if (a.t === 'clear') {
      // Everything handed back or moved on leaves the book. What is still
      // held stays.
      return { set: {}, del: items.filter((x) => x.out).map((x) => `items.${x.id}`) };
    }
    if (a.t === 'details') {
      const set = {};
      if (a.title !== undefined) { const t = cleanTitle(a.title) || 'Lost property'; if (t !== doc.title) set.title = t; }
      if (a.keep !== undefined) { const k = cleanKeep(a.keep); if (k !== keepOf(doc) || !own(doc, 'keep')) set.keep = k; }
      if (a.claim !== undefined) { const c = cleanClaim(a.claim); if (c !== tidy(doc.claim)) set.claim = c; }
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

  const head = (doc) => ({
    id: isListId(doc.id) ? doc.id : '',
    title: tidy(doc.title).slice(0, LIMITS.title) || 'Lost property',
    keep: keepOf(doc),
    claim: tidy(doc.claim).slice(0, LIMITS.claim),
    t: String(Number(doc.v) || 0),
  });
  /** What the staff page is sent: the book, never a link key or anything
   *  else the document holds. `t` is the version, for `?since=`. */
  function view(doc) {
    const items = {};
    for (const it of itemsOf(doc)) { const { id, ...rest } = it; items[id] = rest; }
    return { ...head(doc), items };
  }
  /** What the BOARD is sent: for each thing still held that staff chose to
   *  show, its kind and the hour it was logged - and nothing else. No
   *  description, no place, no id; things kept off the board, handed back
   *  or moved on are not counted, so nobody learns they exist. Whoever
   *  asks has to describe what they lost. */
  function board(doc) {
    const items = {};
    itemsOf(doc).filter((it) => !it.out && it.pub).forEach((it, i) => { items[`b${i + 1}`] = { kind: it.kind, at: Math.floor(it.at / HOUR) * HOUR }; });
    return { ...head(doc), board: true, items };
  }
  /** The rows a board shows, newest first - read from a board, or worked
   *  out from the whole book for the staff's preview. */
  function shown(v) {
    const src = v && v.items && typeof v.items === 'object' ? v.items : {};
    const rows = v && v.board === true
      ? Object.keys(src).map((k) => src[k]).filter((r) => r && kindOf(r.kind)).map((r) => ({ kind: r.kind, at: time(r.at) }))
      : itemsOf(v).filter((it) => !it.out && it.pub).map((it) => ({ kind: it.kind, at: Math.floor(it.at / HOUR) * HOUR }));
    rows.sort((a, b) => b.at - a.at);
    const groups = KINDS.map((k) => ({ ...k, rows: rows.filter((r) => r.kind === k.id) })).filter((g) => g.rows.length);
    return { rows, groups, count: rows.length };
  }
  /** Past its keep-by day: 180 days after the last change. */
  function expired(doc, now) {
    const t = Date.parse(doc && doc.updatedAt);
    return !Number.isFinite(t) || now - t > LIMITS.keepDays * DAY;
  }

  /* ---------------------------------------------------------------- *
   * Where the book stands. Nothing here is stored.
   * ---------------------------------------------------------------- */
  function plan(v, now) {
    const items = itemsOf(v), keep = keepOf(v);
    const held = items.filter((it) => !it.out).map((it) => {
      const days = it.at > 0 && now > it.at ? Math.floor((now - it.at) / DAY) : 0;
      return { ...it, days, left: keep - days, over: days >= keep, soon: days < keep && keep - days <= LIMITS.soon };
    }).sort((a, b) => (b.at - a.at) || (a.id < b.id ? -1 : 1));
    // Where things are: each place and how many are in it; the first
    // spelling typed is the one shown.
    const by = new Map();
    for (const it of held) { const k = fold(it.spot); if (!by.has(k)) by.set(k, { name: it.spot, count: 0 }); by.get(k).count += 1; }
    const spots = [...by.values()].sort((a, b) => (a.name === '' ? 1 : 0) - (b.name === '' ? 1 : 0));
    const log = items.filter((it) => it.out).sort((a, b) => (b.outAt - a.outAt) || (a.id < b.id ? -1 : 1));
    const back = log.filter((it) => it.out === 'back').length;
    return {
      held, log, spots, keep,
      over: held.filter((it) => it.over), soon: held.filter((it) => it.soon),
      count: items.length, back, gone: log.length - back,
      onBoard: held.filter((it) => it.pub).length,
      places: spots.filter((s) => s.name).map((s) => s.name),
      full: items.length >= LIMITS.items,
    };
  }

  return {
    LIMITS, KINDS, PROOFS, ENDS, DAY, HOUR,
    fail, own, tidy, refuse, cleanTitle, cleanClaim, cleanKeep, fold,
    isListId, isKey, isItemId, parseLink,
    kindOf, keepOf, cleanItem, itemsOf, cleanList, act, changed, patch, view, board, shown, expired, plan,
  };
}));
