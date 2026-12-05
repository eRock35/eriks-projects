/* Envelope - the rules, in one file, run three times: in the page
 * (window.EnvelopeCore), on the server and in the tests (require).
 *
 * A LIST is one household's year-end thank-yous: the people who help all
 * year (the cleaner, the sitter, the dog walker, the building staff, the
 * mail carrier), what each is getting, whether it is cash, a gift or sent
 * another way, and whether it has been given yet.
 *
 * What is decided here: what a list and a person on it may hold; the
 * CUSTOM for each kind of helper (ROLES - a starting point, never a rule);
 * every change (one door, `act`); what it all comes to against a budget;
 * "Trim to fit"; what to ask the bank for; the line to write in the card;
 * what each side is shown (`view`); and the words.
 *
 * NO CLOCK AND NO DICE: "now", every new id and every link key are handed
 * in (tested), so the same input gives the same answer in the page and on
 * the server.
 *
 * NOTHING ABOUT A PERSON BUT A FIRST NAME, WHAT THEY DO AND AN AMOUNT:
 * every text field passes `refuse` (no email address, no link, no phone
 * number, no markup).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.EnvelopeCore = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var LIMITS = {
    name: 20,        // your first name
    person: 30,      // someone on the list: "Maria"
    title: 60,       // "Holiday tips 2026"
    sign: 40,        // how the card is signed: "The Okafors"
    note: 80,        // a private note on someone: "card from the kids too"
    people: 40,      // people on one list (refused, never cut)
    batch: 20,       // people added in one go
    amt: 2000,       // the most one person's amount may be
    base: 5000,      // the most "what you usually pay" may be
    budget: 20000,   // the most a budget may be
    keepDays: 400,   // kept this long after its last change - so it is still here next December
  };

  /* ------------------------------------------------------------------ *
   * The customs
   *
   * One row a kind of helper. These are the customs United States
   * etiquette guides commonly print - A STARTING POINT, NEVER A RULE, and
   * the page says so wherever one is shown.
   *
   *   how: 'base'   one of what you usually pay them (`unit` says what)
   *        'flat'   a usual range, lo to hi; `sug` is the starting point
   *   kind: what it usually is - 'cash' or 'gift'
   *   noCash / max: a rule that is NOT a custom (the mail carrier's)
   *   check: someone else's rules may apply - said beside the row
   *   thanks: what the card thanks them for
   * ------------------------------------------------------------------ */

  var ROLES = [
    { k: 'cleaner', label: 'House cleaner', how: 'base', unit: 'one visit', ask: 'What does one visit cost?', kind: 'cash', thanks: 'keeping our home so lovely' },
    { k: 'nanny', label: 'Nanny', how: 'base', unit: 'one week’s pay', ask: 'What is one week’s pay?', kind: 'cash', also: 'A drawing or a small gift from the children goes with it.', thanks: 'everything you do for our family' },
    { k: 'sitter', label: 'Regular babysitter', how: 'base', unit: 'one evening’s pay', ask: 'What do you pay for one evening?', kind: 'cash', thanks: 'looking after the kids so well' },
    { k: 'daycare', label: 'Daycare teacher', how: 'flat', lo: 25, hi: 70, sug: 40, kind: 'cash', also: 'Each, with something small from your child.', check: 'Some centres pool gifts or set a limit - ask at the desk.', thanks: 'taking such good care of our little one' },
    { k: 'teacher', label: 'Teacher', how: 'flat', lo: 10, hi: 50, sug: 25, kind: 'gift', also: 'A small gift or a share of a class gift, not cash.', check: 'Many schools cap or forbid gifts - check the school’s policy first.', thanks: 'a wonderful year in your class' },
    { k: 'tutor', label: 'Tutor, coach or music teacher', how: 'base', unit: 'one lesson', ask: 'What does one lesson cost?', kind: 'cash', also: 'A small gift is just as usual.', thanks: 'your patience and all we have learned' },
    { k: 'dogwalker', label: 'Dog walker', how: 'base', unit: 'one week’s pay', ask: 'What is one week’s pay?', kind: 'cash', thanks: 'all the walks, rain or shine' },
    { k: 'groomer', label: 'Pet groomer', how: 'base', unit: 'one visit', ask: 'What does one visit cost?', kind: 'cash', thanks: 'taking such good care of our pet' },
    { k: 'hair', label: 'Hairdresser or barber', how: 'base', unit: 'one visit', ask: 'What does one visit cost?', kind: 'cash', thanks: 'a year of great haircuts' },
    { k: 'trainer', label: 'Personal trainer', how: 'base', unit: 'one session', ask: 'What does one session cost?', kind: 'cash', thanks: 'a year of hard work and encouragement' },
    { k: 'super', label: 'Building super', how: 'flat', lo: 20, hi: 80, sug: 50, kind: 'cash', thanks: 'keeping the building running' },
    { k: 'doorman', label: 'Door staff', how: 'flat', lo: 15, hi: 80, sug: 40, kind: 'cash', also: 'Each.', thanks: 'the welcome at the door every day' },
    { k: 'handyman', label: 'Handyman', how: 'flat', lo: 15, hi: 40, sug: 25, kind: 'cash', thanks: 'fixing everything we threw at you' },
    { k: 'garage', label: 'Parking attendant', how: 'flat', lo: 10, hi: 30, sug: 20, kind: 'cash', also: 'Each.', thanks: 'looking after the car all year' },
    { k: 'gardener', label: 'Gardener or landscaper', how: 'flat', lo: 20, hi: 50, sug: 30, kind: 'cash', also: 'Each.', thanks: 'keeping the garden looking its best' },
    { k: 'pool', label: 'Pool cleaner', how: 'base', unit: 'one cleaning', ask: 'What does one cleaning cost?', kind: 'cash', thanks: 'keeping the pool sparkling' },
    { k: 'trash', label: 'Trash and recycling crew', how: 'flat', lo: 10, hi: 30, sug: 20, kind: 'cash', also: 'Each.', check: 'If they work for the town, it may have rules about tips - check.', thanks: 'turning up every week, whatever the weather' },
    { k: 'paper', label: 'Newspaper carrier', how: 'flat', lo: 10, hi: 30, sug: 20, kind: 'cash', thanks: 'the paper on the step every morning' },
    { k: 'mail', label: 'Mail carrier', how: 'flat', lo: 0, hi: 20, sug: 20, kind: 'gift', noCash: true, max: 20, check: 'A postal rule, not a custom: carriers may not take cash or gift cards that work like cash - a gift worth $20 or less is allowed.', thanks: 'bringing the post every day' },
    { k: 'delivery', label: 'Package delivery driver', how: 'flat', lo: 10, hi: 25, sug: 20, kind: 'gift', also: 'A small gift or a snack for the van.', check: 'Carriers’ rules differ and some forbid cash - a small gift is the safe choice.', thanks: 'every parcel, especially this month' },
    { k: 'carer', label: 'Carer or home health aide', how: 'flat', lo: 20, hi: 50, sug: 25, kind: 'gift', check: 'Agencies and care homes often forbid cash and limit gifts - ask them first.', thanks: 'your kindness and care' },
    { k: 'other', label: 'Someone else', how: 'none', kind: 'cash', thanks: 'all your help this year' },
  ];
  var KINDS = [['cash', 'Cash'], ['gift', 'A gift'], ['sent', 'Sent']];
  var NOTES = [['small', 'Twenties and smaller'], ['any', 'Any notes']];
  var HOST_ONLY = ['details', 'rollover', 'relink'];
  var CUSTOMS = 'Customs, not rules: these are the starting points United States etiquette guides commonly print. Give what you can afford - a few warm words in a card count for a lot.';

  function fail(status, message, extra) {
    var e = new Error(message);
    e.status = status; e.expose = true;
    if (extra) for (var k in extra) if (Object.prototype.hasOwnProperty.call(extra, k)) e[k] = extra[k];
    return e;
  }
  function own(o, k) { return Boolean(o) && typeof o === 'object' && Object.prototype.hasOwnProperty.call(o, k); }
  function isObj(v) { return Boolean(v) && typeof v === 'object' && !Array.isArray(v); }
  function clone(v) { return v === undefined ? v : JSON.parse(JSON.stringify(v)); }
  function roleOf(k) { for (var i = 0; i < ROLES.length; i++) if (ROLES[i].k === k) return ROLES[i]; return null; }
  function kindOf(k) { for (var i = 0; i < KINDS.length; i++) if (KINDS[i][0] === k) return KINDS[i]; return null; }

  /* ------------------------------------------------------------------ *
   * Text and numbers
   * ------------------------------------------------------------------ */

  // Control characters, zero-width and bidirectional marks.
  var INVISIBLE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F­؜ᅟᅠ឴឵᠎​-‏‪-‮⁠-⁯ㅤ︀-️﻿ﾠ]/g;
  function str(v) { return typeof v === 'string' ? v : (typeof v === 'number' && isFinite(v) ? String(v) : ''); }
  function line(v, max) {
    var s = str(v).slice(0, (max || 200) * 8).replace(/<[^>]*>?/g, ' ').replace(/[<>]/g, ' ').replace(INVISIBLE, '').replace(/\s+/g, ' ').trim();
    var cps = Array.from(s);
    return cps.length > max ? cps.slice(0, max).join('').trim() : s;
  }
  function esc(v) { return str(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;'); }
  function norm(v) { return line(v, 80).toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^\p{L}\p{Nd}]+/gu, ' ').trim(); }
  /** Why a piece of free text is not kept - or ''. Envelope keeps a first
   *  name, what someone does and an amount, and this is where that is held. */
  function refuse(v) {
    var s = str(v);
    if (/[@＠﹫]/.test(s)) return 'No email addresses, please - Envelope keeps first names and amounts, nothing else.';
    if (/[a-z][a-z0-9+.-]*:\/\/|\bwww\./i.test(s)) return 'No links, please.';
    if (/\p{Nd}(?:[\s.\-()]*\p{Nd}){6}/u.test(s)) return 'No phone numbers or long numbers, please.';
    if (/[<>]/.test(s)) return 'No markup, please.';
    return '';
  }
  /** A text field: refused with a reason, or cleaned to `max`. */
  function field(v, max, label) {
    var why = refuse(v);
    if (why) throw fail(400, (label ? label + ': ' : '') + why);
    return line(v, max);
  }
  function nameLike(v, max) {
    var s = line(v, max * 2).replace(/[^\p{L}\p{M}\p{Nd}' ’.&-]/gu, ' ').replace(/\s+/g, ' ').replace(/^[ '.’&-]+|[ '’&-]+$/g, '').trim();
    s = Array.from(s).slice(0, max).join('').trim();
    return /\p{L}/u.test(s) ? s : '';
  }
  /** Your own first name. */
  function cleanName(v) { return refuse(v) ? '' : nameLike(str(v).replace(/\p{Nd}/gu, ' '), LIMITS.name); }
  /** Someone on the list: "Maria" - or '' (they are then shown by what
   *  they do). Refused with a reason, or cleaned. */
  function cleanPerson(v) {
    var why = refuse(v);
    if (why) throw fail(400, 'Their name: ' + why);
    return nameLike(v, LIMITS.person);
  }
  /** A whole number of dollars from 0 to `max` - or a refusal. '' and
   *  nothing at all are 0. */
  function money(v, max, label) {
    if (v === undefined || v === null || v === '') return 0;
    var n = typeof v === 'number' ? v : (typeof v === 'string' && /^\s*\$?\s*\d{1,6}(\.0+)?\s*$/.test(v) ? Number(v.replace(/[$\s]/g, '')) : NaN);
    if (!Number.isInteger(n) || n < 0) throw fail(400, label + ': a whole number of dollars, please.');
    if (n > max) throw fail(400, label + ': $' + max.toLocaleString('en-US') + ' at most.');
    return n;
  }
  function usd(n) { return '$' + (Number(n) || 0).toLocaleString('en-US'); }
  function plural(n, one, many) { return n + ' ' + (n === 1 ? one : (many || one + 's')); }
  function listOf(a, max) {
    a = a.slice(); max = max || 6;
    if (a.length > max) { var more = a.length - (max - 1); a = a.slice(0, max - 1); a.push(more + ' more'); }
    return a.length <= 1 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1];
  }
  function initials(name) { var w = String(name || '?').split(/[\s.&-]+/).filter(Boolean); return (w.length > 1 ? Array.from(w[0])[0] + Array.from(w[w.length - 1])[0] : Array.from(w[0] || '?').slice(0, 2).join('')).toUpperCase(); }

  /* ------------------------------------------------------------------ *
   * Ids, dates and the link
   * ------------------------------------------------------------------ */

  var ID_CHARS = 'abcdefghijkmnpqrstuvwxyz23456789';
  function newId(rand, n, prefix) { var s = prefix || ''; for (var i = 0; i < (n || 8); i++) s += ID_CHARS[rand(ID_CHARS.length)]; return s; }
  function isListId(v) { return typeof v === 'string' && /^[A-Za-z0-9_-]{16}$/.test(v); }
  function isPid(v) { return typeof v === 'string' && /^p[a-z0-9]{8}$/.test(v); }
  function isKey(v) { return typeof v === 'string' && /^[A-Za-z0-9_-]{22}$/.test(v); }
  /** The link for the other half of the household. Everything after the #
   *  stays in the browser. */
  function joinLink(here, id, k) { return here + '#join=' + id + '.' + k; }
  function parseJoin(hash) {
    var m = /^#?join=([A-Za-z0-9_-]{16})\.([A-Za-z0-9_-]{22})$/.exec(str(hash));
    return m ? { id: m[1], k: m[2] } : null;
  }
  /** A real calendar day, 'YYYY-MM-DD' - or ''. */
  function cleanDay(v) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(str(v));
    if (!m) return '';
    var t = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    var d = new Date(t);
    return d.getUTCFullYear() === Number(m[1]) && d.getUTCMonth() === Number(m[2]) - 1 && d.getUTCDate() === Number(m[3]) && Number(m[1]) >= 2020 && Number(m[1]) <= 2100 ? m[0] : '';
  }
  function yearOf(nowMs) { return new Date(nowMs).getUTCFullYear(); }
  var MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  function dayWords(day) { var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(str(day)); return m ? MONTHS[Number(m[2]) - 1] + ' ' + Number(m[3]) : ''; }
  /** Whole days from the day `nowMs` falls on (UTC) to `day`. */
  function daysTo(day, nowMs) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(str(day)); if (!m) return null;
    var n = new Date(nowMs);
    return Math.round((Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) - Date.UTC(n.getUTCFullYear(), n.getUTCMonth(), n.getUTCDate())) / 86400000);
  }
  function expired(doc, nowMs) {
    var at = Date.parse(doc && doc.updatedAt);
    return !isFinite(at) || nowMs - at > LIMITS.keepDays * 86400000;
  }

  /* ------------------------------------------------------------------ *
   * The custom for one person
   * ------------------------------------------------------------------ */

  /** What the custom would be for this kind of helper, given what you
   *  usually pay them: {amt, range, why, ask, also, check}. `amt` is 0
   *  when there is nothing to go on (a 'base' custom with no base yet). */
  function suggest(roleKey, base) {
    var r = roleOf(roleKey) || roleOf('other'), b = Number(base) || 0;
    var out = { amt: 0, range: '', why: '', ask: '', also: r.also || '', check: r.check || '' };
    if (r.how === 'base') {
      out.ask = r.ask;
      out.why = 'The custom: ' + r.unit + '.';
      if (b > 0) { out.amt = Math.min(LIMITS.amt, b); out.why = 'The custom: ' + r.unit + ' - ' + usd(out.amt) + '.'; }
    } else if (r.how === 'flat') {
      out.amt = r.sug;
      out.range = r.lo ? usd(r.lo) + ' to ' + usd(r.hi) : 'up to ' + usd(r.hi);
      out.why = 'The custom: ' + out.range + (r.kind === 'gift' ? ', as a gift.' : '.');
    } else {
      out.why = 'No custom to go on - whatever feels right to you.';
    }
    return out;
  }
  /** What is against a rule (not a custom) about this person's row. */
  function flagsFor(p) {
    var r = roleOf(p.role) || roleOf('other'), out = [];
    if (r.noCash && p.kind === 'cash') out.push(r.label + 's may not take cash - make it a gift.');
    if (r.max && p.amt > r.max) out.push('A gift for a ' + r.label.toLowerCase() + ' may be worth ' + usd(r.max) + ' at most.');
    return out;
  }
  function labelOf(p) { return str(p && p.name) || (roleOf(p && p.role) || roleOf('other')).label; }

  /* ------------------------------------------------------------------ *
   * What a list may hold
   * ------------------------------------------------------------------ */

  function defaultTitle(year) { return 'Holiday tips ' + year; }
  function defaultBy(year) { return year + '-12-24'; }
  /** The details: {title, budget, sign, by, notes}. */
  function cleanList(b, year) {
    b = isObj(b) ? b : {};
    var title = field(b.title, LIMITS.title, 'The name') || defaultTitle(year);
    var by = b.by === undefined || b.by === '' || b.by === null ? '' : cleanDay(b.by);
    if (b.by && !by) throw fail(400, 'The day to have them given by: pick a real date.');
    var sign = field(b.sign, LIMITS.sign, 'How you sign the card');
    return { title: title, budget: money(b.budget, LIMITS.budget, 'The budget'), sign: nameLike(sign, LIMITS.sign), by: by, notes: b.notes === 'any' ? 'any' : 'small' };
  }
  /** One person as typed: {name, role, base} (+ amt, kind, note on an edit). */
  function cleanRow(b, full) {
    b = isObj(b) ? b : {};
    var r = roleOf(str(b.role));
    if (!r) throw fail(400, 'Pick what they do for you.');
    var row = { name: cleanPerson(b.name), role: r.k, base: money(b.base, LIMITS.base, 'What you usually pay') };
    if (r.k === 'other' && !row.name) throw fail(400, 'Give them a name, so you know who this is.');
    if (full) {
      row.amt = money(b.amt, LIMITS.amt, 'The amount');
      if (!kindOf(str(b.kind))) throw fail(400, 'Cash, a gift or sent - pick one.');
      row.kind = str(b.kind);
      row.note = field(b.note, LIMITS.note, 'The note');
    }
    return row;
  }
  function personIds(doc) {
    var p = isObj(doc.people) ? doc.people : {};
    return Object.keys(p).filter(function (id) { return isPid(id) && isObj(p[id]); }).sort(function (a, b) { return (Number(p[a].o) || 0) - (Number(p[b].o) || 0) || (a < b ? -1 : 1); });
  }

  /* ------------------------------------------------------------------ *
   * What it comes to
   *
   * Nothing derived is stored: the totals, what is over, the flags and
   * `done` are worked out here on every read.
   * ------------------------------------------------------------------ */

  function state(doc, nowMs) {
    var ids = personIds(doc), people = [], tot = { n: ids.length, all: 0, cash: 0, gift: 0, sent: 0, given: 0, nGiven: 0, left: 0, held: 0, free: 0, zero: 0, flags: 0 };
    ids.forEach(function (pid) {
      var p = doc.people[pid], amt = Number(p.amt) || 0, kind = kindOf(p.kind) ? p.kind : 'cash';
      var row = {
        pid: pid, label: labelOf(p), name: str(p.name), role: roleOf(p.role) ? p.role : 'other', roleLabel: (roleOf(p.role) || roleOf('other')).label,
        base: Number(p.base) || 0, amt: amt, kind: kind, note: str(p.note), lock: Boolean(p.lock), given: Number(p.given) || 0, by: str(p.by), last: Number(p.last) || 0,
      };
      row.sug = suggest(row.role, row.base);
      row.flags = flagsFor(row);
      people.push(row);
      tot.all += amt; tot[kind] += amt;
      if (row.given) { tot.given += amt; tot.nGiven++; } else tot.left += amt;
      if (row.given || row.lock) tot.held += amt; else tot.free += amt;
      if (!amt) tot.zero++;
      tot.flags += row.flags.length;
    });
    var budget = Number(doc.budget) || 0, over = budget && tot.all > budget ? tot.all - budget : 0;
    var by = cleanDay(doc.by), days = by && nowMs !== undefined ? daysTo(by, nowMs) : null;
    return {
      people: people, tot: tot, budget: budget, over: over, under: budget && !over ? budget - tot.all : 0,
      by: by, days: days, year: Number(doc.year) || 0,
      done: tot.n > 0 && tot.nGiven === tot.n,
    };
  }
  /** "19 days to go" - said plainly, and kindly once the day has passed. */
  function daysText(s) {
    if (s.days === null || s.done) return '';
    if (s.days > 1) return s.days + ' days until ' + dayWords(s.by);
    if (s.days === 1) return 'Tomorrow is ' + dayWords(s.by);
    if (s.days === 0) return 'Today is the day';
    return dayWords(s.by) + ' has passed - a late thank-you still lands';
  }

  /* ------------------------------------------------------------------ *
   * Trim to fit
   *
   * Whoever is locked or already given keeps their amount. Everyone else
   * is scaled by the same share, rounded DOWN to $5, never below $5 (or
   * their own amount, if that is smaller) and never above what they had;
   * the few dollars rounding frees go back $5 at a time, largest amount
   * first. Someone who was getting more never ends up with less than
   * someone who was getting less.
   * -> {<pid>: new amount} for every amount that changes.
   * ------------------------------------------------------------------ */

  function trim(doc) {
    var s = state(doc), budget = s.budget;
    if (!budget) throw fail(400, 'Set a budget first - under More.');
    if (!s.over) throw fail(400, 'You are within your budget already.');
    var free = s.people.filter(function (p) { return !p.given && !p.lock && p.amt > 0; });
    var room = budget - s.tot.held;
    if (room < 0 || !free.length) throw fail(400, 'What is locked or already given comes to ' + usd(s.tot.held) + ' - more than the budget. Raise the budget, or unlock someone.');
    var floor = function (p) { return Math.min(p.amt, 5); };
    var least = free.reduce(function (n, p) { return n + floor(p); }, 0);
    if (least > room) throw fail(400, 'That would leave less than $5 each for ' + plural(free.length, 'person', 'people') + '. Raise the budget, or take someone off the list.');
    var share = room / s.tot.free, next = {}, sum = 0;
    free.forEach(function (p) { var n = Math.max(floor(p), Math.floor(p.amt * share / 5) * 5); next[p.pid] = n; sum += n; });
    // Largest first (the order typed breaks a tie).
    var big = free.slice().sort(function (a, b) { return b.amt - a.amt; });
    var i;
    // The floors may have pushed it over: take $5 back, smallest of the large first.
    for (var guard = 0; sum > room && guard < 10000; guard++) {
      var took = false;
      for (i = big.length - 1; i >= 0 && sum > room; i--) { var q = big[i]; if (next[q.pid] - 5 >= floor(q)) { next[q.pid] -= 5; sum -= 5; took = true; } }
      if (!took) break;
    }
    // What rounding freed goes back, largest first.
    for (i = 0; i < big.length && room - sum >= 5; i++) { var p = big[i]; if (next[p.pid] + 5 <= p.amt) { next[p.pid] += 5; sum += 5; } }
    var out = {};
    free.forEach(function (p) { if (next[p.pid] !== p.amt) out[p.pid] = next[p.pid]; });
    return out;
  }

  /* ------------------------------------------------------------------ *
   * The bank run
   *
   * Every cash amount not given yet, broken into notes - each envelope on
   * its own, so the notes can be dealt straight into them.
   * -> {notes: [[denomination, count]], total, envelopes: [{pid, label,
   *     amt, notes: [[d, n]]}], gifts: [...], sent: [...]}
   * ------------------------------------------------------------------ */

  var DENOMS = { small: [20, 10, 5, 1], any: [100, 50, 20, 10, 5, 1] };
  function breakdown(amt, which) {
    var out = [], left = amt;
    (DENOMS[which] || DENOMS.small).forEach(function (d) { var n = Math.floor(left / d); if (n) { out.push([d, n]); left -= n * d; } });
    return out;
  }
  function notesText(notes) { return notes.map(function (x) { return x[1] + ' × ' + usd(x[0]); }).join(', '); }
  function bank(doc) {
    var s = state(doc), which = doc.notes === 'any' ? 'any' : 'small', count = {}, out = { notes: [], total: 0, envelopes: [], gifts: [], sent: [], which: which };
    s.people.forEach(function (p) {
      if (p.given || !p.amt) return;
      if (p.kind === 'gift') { out.gifts.push({ pid: p.pid, label: p.label, amt: p.amt }); return; }
      if (p.kind === 'sent') { out.sent.push({ pid: p.pid, label: p.label, amt: p.amt }); return; }
      var b = breakdown(p.amt, which);
      b.forEach(function (x) { count[x[0]] = (count[x[0]] || 0) + x[1]; });
      out.envelopes.push({ pid: p.pid, label: p.label, amt: p.amt, notes: b });
      out.total += p.amt;
    });
    DENOMS[which].forEach(function (d) { if (count[d]) out.notes.push([d, count[d]]); });
    return out;
  }
  /** What to say at the counter. */
  function bankText(b) {
    if (!b.envelopes.length) return 'No cash to fetch.';
    return 'Ask for ' + notesText(b.notes) + ' - ' + usd(b.total) + ' in all, for ' + plural(b.envelopes.length, 'envelope') + '.';
  }

  /* ------------------------------------------------------------------ *
   * The card
   *
   * A line to write by hand - three shapes, picked by where the person
   * sits in the list, so a stack of cards does not read alike.
   * ------------------------------------------------------------------ */

  function cardLine(doc, pid) {
    var p = own(doc.people, pid) ? doc.people[pid] : null; if (!isObj(p)) return '';
    var r = roleOf(p.role) || roleOf('other'), name = str(p.name), ids = personIds(doc), n = Math.max(0, ids.indexOf(pid)) % 3;
    var sign = str(doc.sign) || str(doc.host && doc.host.name);
    var hello = name ? name + ' - ' : '';
    var body = n === 0 ? 'thank you for ' + r.thanks + '. Wishing you a very happy holiday.'
      : n === 1 ? 'with thanks for ' + r.thanks + '. Happy holidays!'
        : 'thank you, truly, for ' + r.thanks + '. Have a wonderful holiday and a happy new year.';
    body = hello ? hello + body : body.charAt(0).toUpperCase() + body.slice(1);
    return body + (sign ? ' - ' + sign : '');
  }

  /** The whole list in words, to paste anywhere. */
  function listText(doc, nowMs) {
    var s = state(doc, nowMs), out = [str(doc.title)];
    s.people.forEach(function (p) {
      out.push((p.given ? '[x] ' : '[ ] ') + p.label + (p.name ? ' (' + p.roleLabel.toLowerCase() + ')' : '') + ' - ' + usd(p.amt) + (p.kind === 'gift' ? ', a gift' : p.kind === 'sent' ? ', sent' : ''));
    });
    out.push('Total ' + usd(s.tot.all) + (s.budget ? ' of a ' + usd(s.budget) + ' budget' : '') + ' - ' + s.tot.nGiven + ' of ' + s.tot.n + ' given');
    return out.join('\n');
  }

  /* ------------------------------------------------------------------ *
   * One door: every change to a list
   *
   * act(doc, action, ctx) -> {set: {<dotted key>: value}, del: [<dotted key>]}
   * ctx: {now, ids: [...], keys: [...], who, role}. Nothing here reads a
   * clock or rolls a die. `who` is the first name of whoever is tapping
   * (the server decides it), `role` is 'host' or 'partner'.
   * ------------------------------------------------------------------ */

  function need(doc, pid) {
    if (!isPid(pid) || !own(doc.people, pid) || !isObj(doc.people[pid])) throw fail(404, 'They are not on the list any more.');
    return doc.people[pid];
  }
  function act(doc, a, ctx) {
    a = isObj(a) ? a : {};
    var t = str(a.t), set = {}, del = [], ids = personIds(doc), p, s;
    if (HOST_ONLY.indexOf(t) >= 0 && ctx.role !== 'host') throw fail(403, 'Only whoever started the list can do that.');
    switch (t) {
      case 'details': {
        var d = cleanList(a, Number(doc.year) || yearOf(ctx.now));
        set.title = d.title; set.budget = d.budget; set.sign = d.sign; set.by = d.by; set.notes = d.notes;
        break;
      }
      case 'add': {
        var rows = Array.isArray(a.people) ? a.people : [];
        if (!rows.length) throw fail(400, 'Pick at least one person.');
        if (rows.length > LIMITS.batch) throw fail(400, LIMITS.batch + ' people at a time, please.');
        if (ids.length + rows.length > LIMITS.people) throw fail(400, 'A list holds ' + LIMITS.people + ' people at most.');
        var o = ids.reduce(function (m, id) { return Math.max(m, Number(doc.people[id].o) || 0); }, 0);
        rows.forEach(function (raw, i) {
          var row = cleanRow(raw, false), r = roleOf(row.role), sug = suggest(row.role, row.base);
          var pid = 'p' + str(ctx.ids[i]).slice(1);
          if (!isPid(pid) || own(doc.people, pid) || own(set, 'people.' + pid)) throw fail(500, 'Try again.');
          var np = { role: row.role, amt: sug.amt, kind: r.kind, o: o + i + 1 };
          if (row.name) np.name = row.name;
          if (row.base) np.base = row.base;
          set['people.' + pid] = np;
        });
        break;
      }
      case 'edit': {
        p = need(doc, a.pid);
        var e = cleanRow(a, true), key = 'people.' + a.pid + '.';
        if (p.given && e.amt !== (Number(p.amt) || 0)) throw fail(409, 'That one has been given already - mark it not given to change the amount.');
        if (e.name) set[key + 'name'] = e.name; else if (p.name !== undefined) del.push(key + 'name');
        set[key + 'role'] = e.role; set[key + 'amt'] = e.amt; set[key + 'kind'] = e.kind;
        if (e.base) set[key + 'base'] = e.base; else if (p.base !== undefined) del.push(key + 'base');
        if (e.note) set[key + 'note'] = e.note; else if (p.note !== undefined) del.push(key + 'note');
        break;
      }
      case 'lock': {
        p = need(doc, a.pid);
        if (a.on) set['people.' + a.pid + '.lock'] = 1; else if (p.lock !== undefined) del.push('people.' + a.pid + '.lock');
        break;
      }
      case 'give': {
        p = need(doc, a.pid);
        if (a.on) {
          if (p.given) break;   // two phones tapped at once: the first stands
          if (!(Number(p.amt) > 0)) throw fail(400, 'Set an amount first.');
          set['people.' + a.pid + '.given'] = ctx.now;
          set['people.' + a.pid + '.by'] = cleanName(ctx.who) || 'Someone';
        } else if (p.given !== undefined || p.by !== undefined) { del.push('people.' + a.pid + '.given'); del.push('people.' + a.pid + '.by'); }
        break;
      }
      case 'del': {
        need(doc, a.pid);
        del.push('people.' + a.pid);
        break;
      }
      case 'trim': {
        var next = trim(doc);
        Object.keys(next).forEach(function (pid) { set['people.' + pid + '.amt'] = next[pid]; });
        break;
      }
      case 'customs': {
        // Back to the custom for everyone not locked and not given.
        s = state(doc);
        s.people.forEach(function (row) { if (!row.given && !row.lock && row.sug.amt && row.sug.amt !== row.amt) set['people.' + row.pid + '.amt'] = row.sug.amt; });
        break;
      }
      case 'rollover': {
        // Next year's list from this one: every amount becomes "last
        // year", nothing is given yet, nothing is locked.
        var year = (Number(doc.year) || yearOf(ctx.now)) + 1;
        if (year > yearOf(ctx.now) + 1) throw fail(400, 'This list is already next year’s.');
        set.year = year;
        if (str(doc.title) === defaultTitle(year - 1)) set.title = defaultTitle(year);
        if (cleanDay(doc.by)) set.by = year + str(doc.by).slice(4);
        if (set.by && !cleanDay(set.by)) set.by = defaultBy(year);
        ids.forEach(function (pid) {
          var q = doc.people[pid], k = 'people.' + pid + '.';
          set[k + 'last'] = Number(q.amt) || 0;
          ['given', 'by', 'lock'].forEach(function (f) { if (q[f] !== undefined) del.push(k + f); });
        });
        break;
      }
      case 'relink': {
        if (!isKey(ctx.keys && ctx.keys[0])) throw fail(500, 'Try again.');
        set.share = ctx.keys[0];
        break;
      }
      default:
        throw fail(400, 'Envelope does not know how to do that.');
    }
    return { set: set, del: del };
  }
  /** A change, applied: a copy of the list with it made. */
  function patch(doc, change) {
    var next = clone(doc);
    Object.keys(change.set || {}).forEach(function (k) { var p = k.split('.'), at = next; for (var i = 0; i < p.length - 1; i++) { if (!isObj(at[p[i]])) at[p[i]] = {}; at = at[p[i]]; } at[p[p.length - 1]] = clone(change.set[k]); });
    (change.del || []).forEach(function (k) { var p = k.split('.'), at = next; for (var i = 0; i < p.length - 1; i++) { if (!isObj(at[p[i]])) return; at = at[p[i]]; } delete at[p[p.length - 1]]; });
    return next;
  }

  /* ------------------------------------------------------------------ *
   * What each side is shown
   *
   * view(doc, role): whoever started the list ('host') and whoever holds
   * the household's link ('partner') both get the whole list - it is one
   * household's. Neither is ever sent a key hash or an account tag, and
   * only the host is sent the link key (to show the link again).
   * ------------------------------------------------------------------ */

  function view(doc, role) {
    var host = role === 'host';
    var v = {
      id: doc.id, role: host ? 'host' : 'partner', t: String(doc.v || 0), title: str(doc.title), year: Number(doc.year) || 0,
      budget: Number(doc.budget) || 0, sign: str(doc.sign), by: cleanDay(doc.by), notes: doc.notes === 'any' ? 'any' : 'small',
      host: { name: str(doc.host && doc.host.name) }, people: {},
    };
    personIds(doc).forEach(function (pid) {
      var p = doc.people[pid], o = { role: roleOf(p.role) ? p.role : 'other', amt: Number(p.amt) || 0, kind: kindOf(p.kind) ? p.kind : 'cash', o: Number(p.o) || 0 };
      if (p.name) o.name = str(p.name);
      if (p.base) o.base = Number(p.base) || 0;
      if (p.note) o.note = str(p.note);
      if (p.lock) o.lock = 1;
      if (p.given) { o.given = Number(p.given) || 0; o.by = str(p.by); }
      if (p.last) o.last = Number(p.last) || 0;
      v.people[pid] = o;
    });
    if (host) v.share = isKey(doc.share) ? doc.share : '';
    return v;
  }

  return {
    LIMITS: LIMITS, ROLES: ROLES, KINDS: KINDS, NOTES: NOTES, HOST_ONLY: HOST_ONLY, CUSTOMS: CUSTOMS, DENOMS: DENOMS,
    fail: fail, own: own, isObj: isObj, clone: clone, roleOf: roleOf, kindOf: kindOf,
    str: str, line: line, esc: esc, norm: norm, refuse: refuse, field: field, cleanName: cleanName, cleanPerson: cleanPerson, money: money, usd: usd, plural: plural, listOf: listOf, initials: initials,
    newId: newId, isListId: isListId, isPid: isPid, isKey: isKey, joinLink: joinLink, parseJoin: parseJoin,
    cleanDay: cleanDay, yearOf: yearOf, dayWords: dayWords, daysTo: daysTo, expired: expired,
    suggest: suggest, flagsFor: flagsFor, labelOf: labelOf, defaultTitle: defaultTitle, defaultBy: defaultBy, cleanList: cleanList, cleanRow: cleanRow, personIds: personIds,
    state: state, daysText: daysText, trim: trim, breakdown: breakdown, notesText: notesText, bank: bank, bankText: bankText, cardLine: cardLine, listText: listText,
    act: act, patch: patch, view: view,
  };
});
