// Returnable's rules, in one file that runs three times: in the page, in
// the server and in the tests. See ../CLAUDE.md.
//
// NO CLOCK AND NO DICE HERE: `now`, today and every id are handed in, so
// the same policy and the same facts always give the same answer (tested
// by reading this source). Money is whole cents.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.ReturnableCore = factory();
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const DAY = 86400000;
  const LIMITS = { log: 1500, title: 60, days: 365, holSpan: 120, cents: 9999999, backDays: 60, keepDays: 400 };

  /** An error the app means: its words may be shown. */
  function fail(status, message, extra) {
    return Object.assign(new Error(message), { status, expose: true }, extra || {});
  }
  const own = (o, k) => Object.prototype.hasOwnProperty.call(o || {}, k);

  /* ---------------------------------------------------------------- *
   * Text. The only free text anywhere is the shop's name. There is no
   * field for a customer, an item or a note - on purpose.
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
  const cleanTitle = (v) => refuse(v, LIMITS.title, 'the shop’s name');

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
   * Money: whole cents
   * ---------------------------------------------------------------- */
  /** "12.50", "12,5", "12" as cents; '' is 0; anything else null. */
  function parseMoney(s) {
    const t = typeof s === 'string' ? s.trim().replace(/^\$/, '') : (typeof s === 'number' ? String(s) : '');
    if (t === '') return 0;
    const m = /^(\d{1,5})(?:[.,](\d{1,2}))?$/.exec(t);
    if (!m) return null;
    return Number(m[1]) * 100 + Number((m[2] || '').padEnd(2, '0'));
  }
  function money(cents) {
    const d = Math.floor(cents / 100), c = cents % 100;
    return `$${String(d).replace(/\B(?=(\d{3})+(?!\d))/g, ',')}.${String(c).padStart(2, '0')}`;
  }

  /* ---------------------------------------------------------------- *
   * Ids and the link
   * ---------------------------------------------------------------- */
  const isListId = (s) => typeof s === 'string' && /^[A-Za-z0-9_-]{16}$/.test(s);
  const isKey = (s) => typeof s === 'string' && /^[A-Za-z0-9_-]{22}$/.test(s);
  /** A logged decision's id: `e` and eight hex digits. */
  const isEntryId = (s) => typeof s === 'string' && /^e[0-9a-f]{8}$/.test(s);
  /** "<list id>.<key>", as the link's #fragment carries it. */
  function parseLink(s) {
    const m = /^([A-Za-z0-9_-]{16})\.([A-Za-z0-9_-]{22})$/.exec(typeof s === 'string' ? s : '');
    return m ? { id: m[1], key: m[2] } : null;
  }

  /* ---------------------------------------------------------------- *
   * The policy
   *
   *   {days, noReceipt, gift, opened, sale, holFrom, holUntil}
   *
   * `days`: how long after buying a thing may come back (0 = no returns
   * unless faulty). The four choices say what a customer gets in each
   * case. `holFrom`/`holUntil`: anything bought from the first day may
   * come back until the second, however short the usual window ('' and
   * '' = no holiday extension).
   * ---------------------------------------------------------------- */
  /** What a customer walks away with, best first. */
  const OUT = [
    { id: 'full', label: 'Refund', long: 'Refund to how they paid' },
    { id: 'credit', label: 'Exchange or credit', long: 'Exchange or store credit' },
    { id: 'no', label: 'No return', long: 'No return' },
  ];
  const outOf = (id) => OUT.find((o) => o.id === id) || null;
  const rank = (id) => OUT.findIndex((o) => o.id === id);
  const CHOICES = {
    noReceipt: ['credit', 'no'],          // no proof of purchase: never cash back
    gift: ['credit', 'full'],             // a gift receipt: the giver paid
    opened: ['full', 'credit', 'no'],
    sale: ['full', 'credit', 'no'],
  };
  const DEFAULTS = { days: 30, noReceipt: 'credit', gift: 'credit', opened: 'credit', sale: 'credit', holFrom: '', holUntil: '' };
  function cleanPolicy(b, today) {
    const src = b && typeof b === 'object' ? b : {};
    const days = src.days;
    if (typeof days !== 'number' || !Number.isInteger(days) || days < 0 || days > LIMITS.days) throw fail(400, `How many days? 0 to ${LIMITS.days}.`);
    const p = { days };
    for (const k of Object.keys(CHOICES)) {
      if (!CHOICES[k].includes(src[k])) throw fail(400, 'Pick one of the choices for each rule.');
      p[k] = src[k];
    }
    const from = src.holFrom === undefined || src.holFrom === null ? '' : src.holFrom;
    const until = src.holUntil === undefined || src.holUntil === null ? '' : src.holUntil;
    if (from === '' && until === '') { p.holFrom = ''; p.holUntil = ''; return p; }
    if (!isDay(from) || !isDay(until)) throw fail(400, 'A holiday extension needs both days - or leave both empty.');
    if (dayNumber(until) < dayNumber(from)) throw fail(400, 'The last day for holiday returns must come after the first day of holiday shopping.');
    if (dayNumber(until) - dayNumber(from) > LIMITS.holSpan) throw fail(400, `Keep the holiday extension to ${LIMITS.holSpan} days.`);
    if (Math.abs(daysTo(until, today)) > 400) throw fail(400, 'Pick days within the next year or so.');
    p.holFrom = from; p.holUntil = until;
    return p;
  }
  /** The policy a document holds - or the defaults for any part that is
   *  missing or damaged. */
  function policyOf(doc) {
    const d = doc || {};
    const p = { days: Number.isInteger(d.days) && d.days >= 0 && d.days <= LIMITS.days ? d.days : DEFAULTS.days };
    for (const k of Object.keys(CHOICES)) p[k] = CHOICES[k].includes(d[k]) ? d[k] : DEFAULTS[k];
    const ok = isDay(d.holFrom) && isDay(d.holUntil) && dayNumber(d.holUntil) >= dayNumber(d.holFrom);
    p.holFrom = ok ? d.holFrom : ''; p.holUntil = ok ? d.holUntil : '';
    return p;
  }

  /* ---------------------------------------------------------------- *
   * The decision. Facts about what is on the counter:
   *
   *   {bought, receipt, opened, sale, faulty}
   *
   * `bought`: the day it was bought, or '' when nobody knows (allowed only
   * with no receipt). `receipt`: 'yes', 'gift' or 'none'.
   *
   * The answer is the most restrictive thing any rule says, and every
   * rule that applied is named, so the person at the till can say why.
   * ---------------------------------------------------------------- */
  const RULES = {
    faulty: 'Faulty: the return window and the other rules don’t apply.',
    late: 'Outside the return window.',
    holiday: 'Inside the holiday return window.',
    noreceipt: 'No receipt.',
    gift: 'Gift receipt.',
    opened: 'Opened or used.',
    sale: 'Bought on sale.',
    norule: 'Inside the window, with a receipt, unopened, full price.',
  };
  /** A rule in two or three words, for a row in the log. */
  const ruleShort = (id) => (own(RULES, id) ? RULES[id].replace(/[.:].*$/, '') : '');
  const RECEIPTS = ['yes', 'gift', 'none'];
  function cleanFacts(b, today) {
    const src = b && typeof b === 'object' ? b : {};
    if (!RECEIPTS.includes(src.receipt)) throw fail(400, 'Do they have a receipt, a gift receipt, or neither?');
    let bought = src.bought === undefined || src.bought === null ? '' : src.bought;
    if (bought === '') {
      if (src.receipt !== 'none') throw fail(400, 'Type the day on the receipt.');
    } else {
      if (!isDay(bought)) throw fail(400, 'Type the day it was bought.');
      const n = daysTo(bought, today);
      if (n > 1) throw fail(400, 'That day hasn’t happened yet.');
      if (n < -1500) throw fail(400, 'That is too long ago.');
    }
    return { bought, receipt: src.receipt, opened: src.opened === true, sale: src.sale === true, faulty: src.faulty === true };
  }
  /** The last day something bought on `bought` may come back. */
  function deadline(policy, bought) {
    let last = addDays(bought, policy.days);
    let holiday = false;
    if (policy.holFrom && dayNumber(bought) >= dayNumber(policy.holFrom) && dayNumber(bought) <= dayNumber(policy.holUntil) && dayNumber(policy.holUntil) > dayNumber(last)) {
      last = policy.holUntil; holiday = true;
    }
    return { last, holiday };
  }
  function decide(policy, facts, today) {
    const p = policyOf(policy);
    const f = cleanFacts(facts, today);
    if (f.faulty) {
      return { out: 'full', why: ['faulty'], last: '', left: null, say: 'It’s faulty, so we’ll put it right: a refund, a repair or a replacement.' };
    }
    let out = 'full';
    const why = [];
    const worse = (o, rule) => { why.push(rule); if (rank(o) > rank(out)) out = o; };
    let last = '', left = null;
    if (f.bought) {
      const d = deadline(p, f.bought);
      last = d.last;
      left = -daysTo(today, d.last);       // days still to go; negative once it has closed
      if (left < 0) {
        return { out: 'no', why: ['late'], last, left, say: `I’m sorry - returns closed on ${dayWords(last)}.` };
      }
      if (d.holiday) why.push('holiday');
    }
    if (f.receipt === 'none') worse(p.noReceipt, 'noreceipt');
    if (f.receipt === 'gift') worse(p.gift, 'gift');
    if (f.opened) worse(p.opened, 'opened');
    if (f.sale) worse(p.sale, 'sale');
    if (!why.length) why.push('norule');
    const say = out === 'full' ? 'That’s fine - I’ll refund it to how you paid.'
      : out === 'credit' ? 'I can exchange it or give you store credit, but not a refund.'
        : 'I’m sorry - we can’t take that back.';
    return { out, why, last, left, say };
  }

  /* ---------------------------------------------------------------- *
   * The log: one row a decision. {d, out, why, cents, at} - the day, the
   * answer, which rules applied and the value if it was typed. Never who
   * the customer was or what they brought back.
   * ---------------------------------------------------------------- */
  function cleanEntry(b, at, today) {
    const src = b && typeof b === 'object' ? b : {};
    if (!isDay(src.d)) throw fail(400, 'That could not be logged.');
    const n = daysTo(src.d, today);
    if (n > 1 || n < -LIMITS.backDays) throw fail(400, 'A decision is logged on the day it is made.');
    if (!outOf(src.out)) throw fail(400, 'That could not be logged.');
    const why = Array.isArray(src.why) ? [...new Set(src.why.filter((w) => typeof w === 'string' && own(RULES, w)))] : [];
    if (!why.length || !Array.isArray(src.why) || why.length !== src.why.length) throw fail(400, 'That could not be logged.');
    const cents = src.cents === undefined ? 0 : src.cents;
    if (typeof cents !== 'number' || !Number.isInteger(cents) || cents < 0 || cents > LIMITS.cents) throw fail(400, 'Type the value as an amount, like 24.99 - or leave it empty.');
    return { d: src.d, out: src.out, why, cents, at: Number(at) || 0 };
  }
  /** Every logged decision, newest first. A stored one keeps its day
   *  however old it gets. */
  function entriesOf(doc) {
    const src = doc && doc.log && typeof doc.log === 'object' && !Array.isArray(doc.log) ? doc.log : {};
    const out = [];
    for (const id of Object.keys(src)) {
      if (!isEntryId(id)) continue;
      const e = src[id];
      if (!e || !isDay(e.d) || !outOf(e.out) || !Array.isArray(e.why)) continue;
      const why = [...new Set(e.why.filter((w) => typeof w === 'string' && own(RULES, w)))];
      const cents = Number.isInteger(e.cents) && e.cents >= 0 && e.cents <= LIMITS.cents ? e.cents : 0;
      if (why.length) out.push({ id, d: e.d, out: e.out, why, cents, at: Number(e.at) || 0 });
    }
    out.sort((a, b) => (a.d < b.d ? 1 : a.d > b.d ? -1 : (b.at - a.at) || (a.id < b.id ? 1 : -1)));
    return out.slice(0, LIMITS.log);
  }

  /* ---------------------------------------------------------------- *
   * A shop
   * ---------------------------------------------------------------- */
  /** What a new shop on a link may take from the page: its name, its
   *  policy and its log. Nothing else posted is read. */
  function cleanList(b, today, now) {
    const src = b && typeof b === 'object' ? b : {};
    const title = cleanTitle(src.title) || 'Our shop';
    const policy = src.ready === true ? cleanPolicy(src, today) : { ...DEFAULTS };
    const given = src.log && typeof src.log === 'object' && !Array.isArray(src.log) ? src.log : {};
    const ids = Object.keys(given);
    if (ids.length > LIMITS.log) throw fail(400, `A log holds ${LIMITS.log} decisions.`);
    const log = {};
    ids.forEach((id, i) => {
      if (!isEntryId(id)) throw fail(400, 'That shop could not be read.');
      const e = given[id];
      // An old row keeps its day: only its shape is checked.
      if (!e || !isDay(e.d)) throw fail(400, 'That shop could not be read.');
      log[id] = { ...cleanEntry({ ...e, d: today }, Number(e.at) || now + i, today), d: e.d };
    });
    return { title, ready: src.ready === true, ...policy, log };
  }

  /** One door for every change. Answers {set, del}: dotted keys to write
   *  and to remove. The same thing twice writes nothing. */
  function act(doc, action, ctx) {
    const a = action && typeof action === 'object' ? action : {};
    const now = Number(ctx && ctx.now) || 0;
    const today = ctx && ctx.today;
    const none = { set: {}, del: [] };
    if (a.t === 'policy') {
      const p = cleanPolicy(a.policy, today);
      const set = {};
      const cur = policyOf(doc);
      for (const k of Object.keys(p)) if (p[k] !== cur[k] || doc[k] === undefined) set[k] = p[k];
      if (doc.ready !== true) set.ready = true;
      if (a.title !== undefined) { const t = cleanTitle(a.title) || 'Our shop'; if (t !== doc.title) set.title = t; }
      return { set, del: [] };
    }
    if (a.t === 'log') {
      if (!isEntryId(a.id)) throw fail(400, 'That could not be logged.');
      const entries = entriesOf(doc);
      if (entries.some((e) => e.id === a.id)) return none; // the same tap, sent twice
      const e = cleanEntry(a.entry, now, today);
      if (entries.length >= LIMITS.log) throw fail(400, `The log holds ${LIMITS.log} decisions. Clear it first.`);
      return { set: { [`log.${a.id}`]: e }, del: [] };
    }
    if (a.t === 'unlog') {
      if (!isEntryId(a.id) || !entriesOf(doc).some((e) => e.id === a.id)) return none;
      return { set: {}, del: [`log.${a.id}`] };
    }
    if (a.t === 'clear') {
      // A new season: every logged decision goes, the policy stays.
      return { set: {}, del: entriesOf(doc).map((e) => `log.${e.id}`) };
    }
    throw fail(400, 'That is not something this shop can do.');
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

  /** What the page is sent: the shop, never its link key or anything else
   *  the document holds. `t` is the version, for `?since=`. */
  function view(doc) {
    const log = {};
    for (const e of entriesOf(doc)) { const { id, ...rest } = e; log[id] = rest; }
    return {
      id: isListId(doc.id) ? doc.id : '',
      title: tidy(doc.title).slice(0, LIMITS.title) || 'Our shop',
      ready: doc.ready === true,
      ...policyOf(doc),
      t: String(Number(doc.v) || 0),
      log,
    };
  }
  /** Past its keep-by day: 400 days after the last change. */
  function expired(doc, now) {
    const t = Date.parse(doc && doc.updatedAt);
    return !Number.isFinite(t) || now - t > LIMITS.keepDays * DAY;
  }

  /* ---------------------------------------------------------------- *
   * Where things stand. Nothing here is stored: it is worked out from the
   * log on every read.
   * ---------------------------------------------------------------- */
  function plan(v, today) {
    const entries = entriesOf(v);
    const tally = (rows) => OUT.map((o) => {
      const mine = rows.filter((e) => e.out === o.id);
      return { id: o.id, label: o.label, count: mine.length, cents: mine.reduce((s, e) => s + e.cents, 0) };
    });
    const week = entries.filter((e) => { const n = daysTo(e.d, today); return n <= 0 && n > -7; });
    const why = Object.keys(RULES).map((id) => ({ id, label: RULES[id], count: entries.filter((e) => e.why.includes(id)).length })).filter((w) => w.count > 0).sort((a, b) => b.count - a.count);
    const groups = [];
    for (const e of entries) {
      let g = groups[groups.length - 1];
      if (!g || g.d !== e.d) { g = { d: e.d, name: e.d === today ? 'Today' : dayWords(e.d), entries: [] }; groups.push(g); }
      g.entries.push(e);
    }
    const p = policyOf(v);
    return {
      policy: p, entries, groups, why,
      count: entries.length, today: entries.filter((e) => e.d === today).length,
      all: tally(entries), week: tally(week), weekCount: week.length,
      // Is the holiday window open, coming, or over?
      holiday: !p.holFrom ? 'none' : dayNumber(today) > dayNumber(p.holUntil) ? 'over' : 'on',
    };
  }

  /** The policy in plain words: for a sign, a receipt footer or the site. */
  function policyText(v) {
    const p = policyOf(v);
    const got = { full: 'a refund', credit: 'an exchange or store credit', no: 'no return' };
    const lines = [`${v.title || 'Our shop'}: returns`];
    if (p.days === 0) lines.push('We don’t take returns unless something is faulty.');
    else lines.push(`Bring it back within ${p.days} ${p.days === 1 ? 'day' : 'days'} with your receipt, unopened, for a refund to how you paid.`);
    if (p.holFrom) lines.push(`Holiday returns: anything bought from ${dayWords(p.holFrom)} can come back until ${dayWords(p.holUntil)}.`);
    if (p.days > 0 || p.holFrom) {
      lines.push(`Gift receipt: ${got[p.gift]}.`);
      lines.push(`No receipt: ${got[p.noReceipt]}.`);
      lines.push(`Opened or used: ${got[p.opened]}.`);
      lines.push(`Sale items: ${got[p.sale]}.`);
    }
    lines.push('Faulty? We’ll always put it right.');
    return lines.join('\n');
  }

  return {
    LIMITS, OUT, CHOICES, DEFAULTS, RULES, RECEIPTS, DAY, ruleShort,
    fail, own, tidy, refuse, cleanTitle,
    isDay, daysTo, addDays, dayWords, shortDay, parseMoney, money,
    isListId, isKey, isEntryId, parseLink,
    outOf, cleanPolicy, policyOf, cleanFacts, deadline, decide,
    cleanEntry, entriesOf, cleanList, act, changed, patch, view, expired, plan, policyText,
  };
}));
