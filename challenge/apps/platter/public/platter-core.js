// Platter's rules, in one file that runs three times: in the page, in
// the server and in the tests. See ../CLAUDE.md.
//
// NO CLOCK AND NO DICE HERE: `now` and every id are handed in, so the same
// dinner always gives the same answer (tested by reading this source).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.PlatterCore = factory();
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const DAY = 86400000;
  const LIMITS = { dishes: 80, title: 60, name: 40, who: 24, want: 12, keepDays: 60 };

  /** An error the app means: its words may be shown. */
  function fail(status, message, extra) {
    return Object.assign(new Error(message), { status, expose: true }, extra || {});
  }
  const own = (o, k) => Object.prototype.hasOwnProperty.call(o || {}, k);

  /* ---------------------------------------------------------------- *
   * Text: the dinner's name, what a dish is, and who is bringing it.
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
  const cleanTitle = (v) => refuse(v, LIMITS.title, 'the dinner’s name');
  /** Two names are the same whatever their capitals. */
  const fold = (s) => tidy(s).toLowerCase();

  /* ---------------------------------------------------------------- *
   * Ids and the link
   * ---------------------------------------------------------------- */
  const isListId = (s) => typeof s === 'string' && /^[A-Za-z0-9_-]{16}$/.test(s);
  const isKey = (s) => typeof s === 'string' && /^[A-Za-z0-9_-]{22}$/.test(s);
  /** A dish's id is `p` and eight hex digits: safe as a key inside a
   *  document. */
  const isDishId = (s) => typeof s === 'string' && /^p[0-9a-f]{8}$/.test(s);
  /** "<list id>.<key>", as the link's #fragment carries it. */
  function parseLink(s) {
    const m = /^([A-Za-z0-9_-]{16})\.([A-Za-z0-9_-]{22})$/.exec(typeof s === 'string' ? s : '');
    return m ? { id: m[1], key: m[2] } : null;
  }

  /* ---------------------------------------------------------------- *
   * The courses, and how many dishes of each the host wants.
   * ---------------------------------------------------------------- */
  const COURSES = [
    { id: 'nibbles', label: 'Nibbles and starters', one: 'starter' },
    { id: 'main', label: 'Mains', one: 'main' },
    { id: 'side', label: 'Sides', one: 'side' },
    { id: 'dessert', label: 'Desserts', one: 'dessert' },
    { id: 'drink', label: 'Drinks', one: 'drink' },
    { id: 'other', label: 'Everything else', one: 'other thing' },
  ];
  const courseOf = (id) => COURSES.find((c) => c.id === id) || null;
  /** A new dinner asks for nothing: the host says what they want. */
  function wantOf(doc) {
    const src = doc && doc.want && typeof doc.want === 'object' ? doc.want : {};
    const out = {};
    for (const c of COURSES) out[c.id] = Number.isInteger(src[c.id]) && src[c.id] >= 0 && src[c.id] <= LIMITS.want ? src[c.id] : 0;
    return out;
  }
  function cleanWant(n) {
    if (typeof n !== 'number' || !Number.isInteger(n) || n < 0 || n > LIMITS.want) throw fail(400, `How many? 0 to ${LIMITS.want}.`);
    return n;
  }

  /* ---------------------------------------------------------------- *
   * A dish: {name, who, course, veg, vgn, gf, nuts, at}
   *
   * What it is, who is bringing it (a first name), its course, and four
   * ticks that hold only what is true. Vegan is also vegetarian.
   * ---------------------------------------------------------------- */
  const TAGS = [
    { id: 'veg', label: 'Vegetarian', short: 'V' },
    { id: 'vgn', label: 'Vegan', short: 'VG' },
    { id: 'gf', label: 'Gluten-free', short: 'GF' },
    { id: 'nuts', label: 'Contains nuts', short: 'Nuts' },
  ];
  function cleanDish(d, at) {
    const src = d && typeof d === 'object' ? d : {};
    const name = refuse(src.name, LIMITS.name, 'what the dish is');
    if (!name) throw fail(400, 'What are you bringing?');
    const who = refuse(src.who, LIMITS.who, 'a first name');
    if (!who) throw fail(400, 'Who is bringing it?');
    if (!courseOf(src.course)) throw fail(400, 'Which course is it?');
    const vgn = src.vgn === true;
    return { name, who, course: src.course, veg: src.veg === true || vgn, vgn, gf: src.gf === true, nuts: src.nuts === true, at: Number(at) || 0 };
  }
  function dishesOf(doc) {
    const src = doc && doc.dishes && typeof doc.dishes === 'object' && !Array.isArray(doc.dishes) ? doc.dishes : {};
    const out = [];
    for (const id of Object.keys(src)) {
      if (!isDishId(id)) continue;
      const d = src[id];
      if (!d || typeof d !== 'object') continue;
      const name = tidy(d.name).slice(0, LIMITS.name), who = tidy(d.who).slice(0, LIMITS.who);
      if (!name || !who || !courseOf(d.course)) continue;
      const vgn = d.vgn === true;
      out.push({ id, name, who, course: d.course, veg: d.veg === true || vgn, vgn, gf: d.gf === true, nuts: d.nuts === true, at: Number(d.at) || 0 });
    }
    out.sort((a, b) => (a.at - b.at) || (a.id < b.id ? -1 : 1));
    return out.slice(0, LIMITS.dishes);
  }

  /** What a new dinner on a link may take from the page: its name, what
   *  is wanted and the dishes. Nothing else posted is read. */
  function cleanList(b, now) {
    const src = b && typeof b === 'object' ? b : {};
    const title = cleanTitle(src.title) || 'Dinner';
    const gw = src.want && typeof src.want === 'object' && !Array.isArray(src.want) ? src.want : {};
    const want = {};
    for (const c of COURSES) want[c.id] = gw[c.id] === undefined ? 0 : cleanWant(gw[c.id]);
    const given = src.dishes && typeof src.dishes === 'object' && !Array.isArray(src.dishes) ? src.dishes : {};
    const ids = Object.keys(given);
    if (ids.length > LIMITS.dishes) throw fail(400, `A dinner holds ${LIMITS.dishes} dishes.`);
    const dishes = {};
    ids.forEach((id, i) => {
      if (!isDishId(id)) throw fail(400, 'That dinner could not be read.');
      dishes[id] = cleanDish(given[id], Number(given[id] && given[id].at) || now + i);
    });
    return { title, want, dishes };
  }

  /** One door for every change. Answers {set, del}: dotted keys to write
   *  and to remove. The same thing twice writes nothing. */
  function act(doc, action, ctx) {
    const a = action && typeof action === 'object' ? action : {};
    const now = Number(ctx && ctx.now) || 0;
    const none = { set: {}, del: [] };
    const dishes = dishesOf(doc);
    if (a.t === 'dish') {
      // Add a dish or change one: the page chooses the id, so the same tap
      // sent twice adds once.
      if (!isDishId(a.id)) throw fail(400, 'That dish could not be saved.');
      const cur = dishes.find((d) => d.id === a.id);
      const d = cleanDish(a.dish, cur ? cur.at : now);
      if (cur) return ['name', 'who', 'course', 'veg', 'vgn', 'gf', 'nuts'].every((k) => d[k] === cur[k]) ? none : { set: { [`dishes.${a.id}`]: d }, del: [] };
      if (dishes.length >= LIMITS.dishes) throw fail(400, `A dinner holds ${LIMITS.dishes} dishes.`);
      return { set: { [`dishes.${a.id}`]: d }, del: [] };
    }
    if (a.t === 'undish') {
      if (!isDishId(a.id) || !dishes.some((d) => d.id === a.id)) return none;
      return { set: {}, del: [`dishes.${a.id}`] };
    }
    if (a.t === 'want') {
      // How many of each course the host is hoping for. Only the courses
      // named are touched.
      const src = a.want && typeof a.want === 'object' && !Array.isArray(a.want) ? a.want : null;
      if (!src) throw fail(400, 'Say how many of each.');
      const cur = wantOf(doc);
      const has = doc.want && typeof doc.want === 'object' ? doc.want : {};
      const set = {};
      for (const k of Object.keys(src)) {
        if (!courseOf(k)) throw fail(400, 'That is not a course.');
        const n = cleanWant(src[k]);
        if (n !== cur[k] || !own(has, k)) set[`want.${k}`] = n;
      }
      return { set, del: [] };
    }
    if (a.t === 'details') {
      const t = cleanTitle(a.title) || 'Dinner';
      return t === doc.title ? none : { set: { title: t }, del: [] };
    }
    throw fail(400, 'That is not something this dinner can do.');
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

  /** What the page is sent: the dinner, never its link key or anything
   *  else the document holds. `t` is the version, for `?since=`. */
  function view(doc) {
    const dishes = {};
    for (const d of dishesOf(doc)) { const { id, ...rest } = d; dishes[id] = rest; }
    return {
      id: isListId(doc.id) ? doc.id : '',
      title: tidy(doc.title).slice(0, LIMITS.title) || 'Dinner',
      t: String(Number(doc.v) || 0),
      want: wantOf(doc),
      dishes,
    };
  }
  /** Past its keep-by day: 60 days after the last change. */
  function expired(doc, now) {
    const t = Date.parse(doc && doc.updatedAt);
    return !Number.isFinite(t) || now - t > LIMITS.keepDays * DAY;
  }

  /* ---------------------------------------------------------------- *
   * Where the dinner stands. Nothing here is stored.
   * ---------------------------------------------------------------- */
  /** One word down to its stem, so a plural meets its singular: pies and
   *  pie, potatoes and potato, berries and berry, sandwiches and sandwich. */
  function stem(w) {
    if (w.length < 3) return w;
    let s = w;
    if (s.endsWith('s') && !s.endsWith('ss')) s = s.slice(0, -1);
    if (s.endsWith('e')) s = s.slice(0, -1);
    if (s.endsWith('y')) s = `${s.slice(0, -1)}i`;
    return s;
  }
  /** The words of a dish that say what it is: "Roast potatoes" and "roast
   *  potato!" are the same dish. */
  const gist = (name) => fold(name).replace(/[^a-z0-9 ]+/g, ' ').split(' ').filter(Boolean).map(stem).join(' ');
  function plan(v) {
    const dishes = dishesOf(v), want = wantOf(v);
    // The same dish brought twice, by its gist.
    const seen = new Map();
    for (const d of dishes) { const k = gist(d.name); if (!seen.has(k)) seen.set(k, []); seen.get(k).push(d); }
    const doubles = [...seen.values()].filter((g) => g.length > 1).map((g) => ({ name: g[0].name, who: g.map((d) => d.who), ids: g.map((d) => d.id) }));
    const doubled = new Set(doubles.flatMap((g) => g.ids));
    const courses = COURSES.map((c) => {
      const mine = dishes.filter((d) => d.course === c.id);
      return { ...c, want: want[c.id], have: mine.length, short: Math.max(0, want[c.id] - mine.length), dishes: mine.map((d) => ({ ...d, doubled: doubled.has(d.id) })) };
    });
    const gaps = courses.filter((c) => c.short > 0);
    // Each person and what they are bringing; the first spelling shown.
    const by = new Map();
    for (const d of dishes) { const k = fold(d.who); if (!by.has(k)) by.set(k, { name: d.who, dishes: [] }); by.get(k).dishes.push(d); }
    const food = dishes.filter((d) => d.course !== 'drink');
    const mains = dishes.filter((d) => d.course === 'main');
    const wanted = COURSES.reduce((s, c) => s + want[c.id], 0);
    return {
      dishes, want, courses, gaps, doubles, people: [...by.values()],
      count: dishes.length, wanted, short: gaps.reduce((s, c) => s + c.short, 0),
      // Who can eat: how many dishes (not drinks) suit each, and whether
      // anyone who does not eat meat has a main.
      eats: { veg: food.filter((d) => d.veg).length, vgn: food.filter((d) => d.vgn).length, gf: food.filter((d) => d.gf).length, nuts: food.filter((d) => d.nuts).map((d) => d.name), of: food.length },
      vegMain: mains.some((d) => d.veg), mains: mains.length,
      sorted: dishes.length > 0 && wanted > 0 && gaps.length === 0,
      names: [...by.values()].map((p) => p.name),
    };
  }
  /** The dinner in words, for the family chat: what is coming, by course,
   *  and what is still needed. */
  function sayText(v) {
    const p = plan(v);
    const lines = [`${v.title || 'Dinner'} - who’s bringing what`];
    for (const c of p.courses) {
      if (!c.dishes.length && !c.short) continue;
      lines.push('', `${c.label}:`);
      for (const d of c.dishes) lines.push(`- ${d.name} (${d.who})`);
      if (c.short) lines.push(`- still needed: ${c.short} more`);
    }
    if (lines.length === 1) lines.push('Nothing yet.');
    return lines.join('\n');
  }

  return {
    LIMITS, COURSES, TAGS, DAY,
    fail, own, tidy, refuse, cleanTitle, fold,
    isListId, isKey, isDishId, parseLink,
    courseOf, wantOf, cleanDish, dishesOf, cleanList, act, changed, patch, view, expired, gist, plan, sayText,
  };
}));
