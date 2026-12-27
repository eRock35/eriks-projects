// Unspent's rules, in one file that runs three times: in the page, in
// the server and in the tests. See ../CLAUDE.md.
//
// NO CLOCK AND NO DICE HERE: `now` and every id are handed in, so the same
// cards always gives the same answer (tested by reading this source).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.UnspentCore = factory();
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const DAY = 86400000;
  const LIMITS = { cards: 60, spends: 400, title: 60, shop: 30, from: 24, note: 40, max: 1000000, soonDays: 30, keepDays: 400 };
  const CURS = ['$', '£', '€', ''];

  /** An error the app means: its words may be shown. */
  function fail(status, message, extra) {
    return Object.assign(new Error(message), { status, expose: true }, extra || {});
  }
  const own = (o, k) => Object.prototype.hasOwnProperty.call(o || {}, k);

  /* ---------------------------------------------------------------- *
   * Text: the list's name, the shop, who gave it, and a note.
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
  /** Two shops are the same whatever their capitals. */
  const fold = (s) => tidy(s).toLowerCase();

  /* ---------------------------------------------------------------- *
   * Ids and the link
   * ---------------------------------------------------------------- */
  const isListId = (s) => typeof s === 'string' && /^[A-Za-z0-9_-]{16}$/.test(s);
  const isKey = (s) => typeof s === 'string' && /^[A-Za-z0-9_-]{22}$/.test(s);
  /** A card's id is `c` and eight hex digits, a spend's `s` and eight:
   *  safe as keys inside a document. */
  const isCardId = (s) => typeof s === 'string' && /^c[0-9a-f]{8}$/.test(s);
  const isSpendId = (s) => typeof s === 'string' && /^s[0-9a-f]{8}$/.test(s);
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

  /* ---------------------------------------------------------------- *
   * A card: {shop, amount, from, exp, at}
   *
   * Where it can be spent, what was on it to begin with, who gave it
   * (optional) and the day it runs out (optional). Never its number.
   * A spend: {c, amt, note, at} - what came off which card.
   * ---------------------------------------------------------------- */
  function cleanCard(d, at) {
    const src = d && typeof d === 'object' ? d : {};
    const shop = refuse(src.shop, LIMITS.shop, 'the shop’s name');
    if (!shop) throw fail(400, 'Where can it be spent?');
    if (!isMoney(src.amount)) throw fail(400, 'How much is on it? Up to 10,000.00.');
    const from = refuse(src.from, LIMITS.from, 'a first name');
    const exp = src.exp === undefined || src.exp === null || src.exp === '' ? '' : src.exp;
    if (exp && !isDay(exp)) throw fail(400, 'That is not a date this can read.');
    return { shop, amount: src.amount, from, exp, at: Number(at) || 0 };
  }
  function cleanSpend(d, at) {
    const src = d && typeof d === 'object' ? d : {};
    if (!isCardId(src.c)) throw fail(400, 'Which card was it?');
    if (!isMoney(src.amt)) throw fail(400, 'How much did you spend?');
    return { c: src.c, amt: src.amt, note: refuse(src.note, LIMITS.note, 'the note'), at: Number(at) || 0 };
  }
  function cardsOf(doc) {
    const src = doc && doc.cards && typeof doc.cards === 'object' && !Array.isArray(doc.cards) ? doc.cards : {};
    const out = [];
    for (const id of Object.keys(src)) {
      if (!isCardId(id)) continue;
      const d = src[id];
      if (!d || typeof d !== 'object') continue;
      const shop = tidy(d.shop).slice(0, LIMITS.shop);
      if (!shop || !isMoney(d.amount)) continue;
      out.push({ id, shop, amount: d.amount, from: tidy(d.from).slice(0, LIMITS.from), exp: isDay(d.exp) ? d.exp : '', at: Number(d.at) || 0 });
    }
    out.sort((a, b) => (a.at - b.at) || (a.id < b.id ? -1 : 1));
    return out.slice(0, LIMITS.cards);
  }
  /** Spends, oldest first, only those on a card that is there. */
  function spendsOf(doc, cards) {
    const src = doc && doc.spends && typeof doc.spends === 'object' && !Array.isArray(doc.spends) ? doc.spends : {};
    const has = new Set((cards || cardsOf(doc)).map((c) => c.id));
    const out = [];
    for (const id of Object.keys(src)) {
      if (!isSpendId(id)) continue;
      const d = src[id];
      if (!d || typeof d !== 'object' || !has.has(d.c) || !isMoney(d.amt)) continue;
      out.push({ id, c: d.c, amt: d.amt, note: tidy(d.note).slice(0, LIMITS.note), at: Number(d.at) || 0 });
    }
    out.sort((a, b) => (a.at - b.at) || (a.id < b.id ? -1 : 1));
    return out.slice(0, LIMITS.spends);
  }
  const spentOn = (spends, id) => spends.reduce((s, x) => s + (x.c === id ? x.amt : 0), 0);

  /** What a new list on a link may take from the page: its name, its
   *  currency sign, the cards and what was spent. Nothing else posted
   *  is read. A card can never have had more spent than was on it. */
  function cleanList(b, now) {
    const src = b && typeof b === 'object' ? b : {};
    const title = cleanTitle(src.title) || 'Gift cards';
    if (src.cur !== undefined && !CURS.includes(src.cur)) throw fail(400, 'That list could not be read.');
    const given = src.cards && typeof src.cards === 'object' && !Array.isArray(src.cards) ? src.cards : {};
    const ids = Object.keys(given);
    if (ids.length > LIMITS.cards) throw fail(400, `A list holds ${LIMITS.cards} cards.`);
    const cards = {};
    ids.forEach((id, i) => {
      if (!isCardId(id)) throw fail(400, 'That list could not be read.');
      cards[id] = cleanCard(given[id], Number(given[id] && given[id].at) || now + i);
    });
    const gs = src.spends && typeof src.spends === 'object' && !Array.isArray(src.spends) ? src.spends : {};
    const sids = Object.keys(gs);
    if (sids.length > LIMITS.spends) throw fail(400, `A list holds ${LIMITS.spends} spends.`);
    const spends = {}, total = {};
    sids.forEach((id, i) => {
      if (!isSpendId(id)) throw fail(400, 'That list could not be read.');
      const s = cleanSpend(gs[id], Number(gs[id] && gs[id].at) || now + i);
      if (!own(cards, s.c)) throw fail(400, 'That list could not be read.');
      total[s.c] = (total[s.c] || 0) + s.amt;
      if (total[s.c] > cards[s.c].amount) throw fail(400, 'That list could not be read.');
      spends[id] = s;
    });
    return { title, cur: curOf(src), cards, spends };
  }

  /** One door for every change. Answers {set, del}: dotted keys to write
   *  and to remove. The same thing twice writes nothing. */
  function act(doc, action, ctx) {
    const a = action && typeof action === 'object' ? action : {};
    const now = Number(ctx && ctx.now) || 0;
    const none = { set: {}, del: [] };
    const cards = cardsOf(doc);
    const spends = spendsOf(doc, cards);
    const cur = curOf(doc);
    if (a.t === 'card') {
      // Add a card or change one: the page chooses the id, so the same
      // tap sent twice adds once.
      if (!isCardId(a.id)) throw fail(400, 'That card could not be saved.');
      const was = cards.find((c) => c.id === a.id);
      const d = cleanCard(a.card, was ? was.at : now);
      if (was) {
        const gone = spentOn(spends, a.id);
        if (d.amount < gone) throw fail(400, `${showMoney(gone, cur)} has already been spent from it - it cannot have started with less.`);
        return ['shop', 'amount', 'from', 'exp'].every((k) => d[k] === was[k]) ? none : { set: { [`cards.${a.id}`]: d }, del: [] };
      }
      if (cards.length >= LIMITS.cards) throw fail(400, `A list holds ${LIMITS.cards} cards.`);
      return { set: { [`cards.${a.id}`]: d }, del: [] };
    }
    if (a.t === 'uncard') {
      // The card goes, and what was spent from it with it.
      if (!isCardId(a.id) || !cards.some((c) => c.id === a.id)) return none;
      return { set: {}, del: [`cards.${a.id}`].concat(spends.filter((s) => s.c === a.id).map((s) => `spends.${s.id}`)) };
    }
    if (a.t === 'spend') {
      if (!isSpendId(a.id)) throw fail(400, 'That could not be saved.');
      if (spends.some((s) => s.id === a.id)) return none;
      const s = cleanSpend(a.spend, now);
      const card = cards.find((c) => c.id === s.c);
      if (!card) throw fail(400, 'That card is not on the list any more.');
      const left = card.amount - spentOn(spends, card.id);
      if (s.amt > left) throw fail(400, left ? `Only ${showMoney(left, cur)} is left on that card.` : 'Nothing is left on that card.');
      if (spends.length >= LIMITS.spends) throw fail(400, `A list holds ${LIMITS.spends} spends. Remove a used-up card to make room.`);
      return { set: { [`spends.${a.id}`]: s }, del: [] };
    }
    if (a.t === 'unspend') {
      if (!isSpendId(a.id) || !spends.some((s) => s.id === a.id)) return none;
      return { set: {}, del: [`spends.${a.id}`] };
    }
    if (a.t === 'details') {
      const t = cleanTitle(a.title) || 'Gift cards';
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
    const list = cardsOf(doc);
    const cards = {}, spends = {};
    for (const d of list) { const { id, ...rest } = d; cards[id] = rest; }
    for (const d of spendsOf(doc, list)) { const { id, ...rest } = d; spends[id] = rest; }
    return {
      id: isListId(doc.id) ? doc.id : '',
      title: tidy(doc.title).slice(0, LIMITS.title) || 'Gift cards',
      cur: curOf(doc),
      t: String(Number(doc.v) || 0),
      cards, spends,
    };
  }
  /** Past its keep-by day: 400 days after the last change. */
  function expired(doc, now) {
    const t = Date.parse(doc && doc.updatedAt);
    return !Number.isFinite(t) || now - t > LIMITS.keepDays * DAY;
  }

  /* ---------------------------------------------------------------- *
   * Where the cards stand, on a given day. Nothing here is stored.
   * `today` is "2026-12-27", handed in by the page.
   * ---------------------------------------------------------------- */
  function plan(v, today) {
    const t = dayNo(today);
    const cards = cardsOf(v);
    const spends = spendsOf(v, cards);
    const rows = cards.map((c) => {
      const mine = spends.filter((s) => s.c === c.id);
      const spent = mine.reduce((s, x) => s + x.amt, 0);
      const left = Math.max(0, c.amount - spent);
      const e = c.exp ? dayNo(c.exp) : null;
      // The day printed on a card is its last good day.
      const days = e === null || t === null ? null : e - t;
      const state = left === 0 ? 'used' : days !== null && days < 0 ? 'lapsed' : days !== null && days <= LIMITS.soonDays ? 'soon' : 'ok';
      return { ...c, spent, left, days, state, spends: mine.slice().reverse() };
    });
    const rank = { soon: 0, ok: 1, lapsed: 2, used: 3 };
    // Soonest to run out first; cards with no date after those with one.
    const order = rows.slice().sort((a, b) => (rank[a.state] - rank[b.state])
      || ((a.days === null ? 1e9 : a.days) - (b.days === null ? 1e9 : b.days)) || (a.at - b.at) || (a.id < b.id ? -1 : 1));
    const live = order.filter((r) => r.state === 'soon' || r.state === 'ok');
    const soon = order.filter((r) => r.state === 'soon');
    const lapsed = order.filter((r) => r.state === 'lapsed');
    const used = order.filter((r) => r.state === 'used');
    const sum = (list, k) => list.reduce((s, r) => s + r[k], 0);
    // The same shop on more than one live card: spend the one that runs
    // out first.
    const by = new Map();
    for (const r of live) { const k = fold(r.shop); if (!by.has(k)) by.set(k, []); by.get(k).push(r); }
    return {
      cards: order, live, soon, lapsed, used,
      count: cards.length,
      left: sum(live, 'left'), spent: sum(rows, 'spent'), lost: sum(lapsed, 'left'), soonLeft: sum(soon, 'left'),
      shops: [...by.values()].filter((g) => g.length > 1).map((g) => ({ shop: g[0].shop, n: g.length, left: sum(g, 'left') })),
      undated: live.filter((r) => !r.exp).length,
      full: cards.length >= LIMITS.cards,
      names: [...new Map(cards.filter((c) => c.from).map((c) => [fold(c.from), c.from])).values()],
    };
  }
  /** "today", "tomorrow", "in 12 days", "3 days ago". */
  function sayDays(n) {
    if (n === 0) return 'today';
    if (n === 1) return 'tomorrow';
    if (n === -1) return 'yesterday';
    return n > 0 ? `in ${n} days` : `${-n} days ago`;
  }

  return {
    LIMITS, CURS, DAY,
    fail, own, tidy, refuse, cleanTitle, fold,
    isListId, isKey, isCardId, isSpendId, parseLink,
    isMoney, parseMoney, showMoney, curOf, dayNo, isDay,
    cleanCard, cleanSpend, cardsOf, spendsOf, spentOn, cleanList, act, changed, patch, view, expired, plan, sayDays,
  };
}));
