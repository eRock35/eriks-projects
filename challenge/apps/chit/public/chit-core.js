/* Chit - the rules, in one file, run three times: in the page
 * (window.ChitCore), on the server and in the tests (require).
 *
 * A BOOK is one shop's gift cards. A CARD is sold for an amount, carries a
 * code, and is spent a bit at a time until nothing is left.
 *
 * What is decided here: what a book and a card may hold; the code on a
 * card; selling one; every movement on one (one door, `actCard`: use, undo,
 * void, restore, edit); what the shop owes (`summary`) and what a day's
 * till should show; what each side is shown (`bookView`, `cardView`); the
 * CSV; and the words.
 *
 * MONEY IS WHOLE CENTS. Nothing here multiplies or divides an amount, so
 * nothing is ever rounded: a card's balance is what it was sold for less
 * what was taken, to the cent, and
 *     sold = redeemed + cancelled + still owed
 * holds for every book (tested on made-up histories).
 *
 * NO CLOCK AND NO DICE: "now", every code and every link key are handed in
 * (tested), so the same input gives the same answer in the page and on the
 * server.
 *
 * NOTHING ABOUT A CUSTOMER BUT A FIRST NAME AND A SHORT MESSAGE, both
 * optional: every text field passes `refuse` (no email address, no link,
 * no phone number, no long number, no markup).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.ChitCore = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var LIMITS = {
    name: 20,          // your first name (the owner, or whoever is at the till)
    shop: 50,          // "Tidewater Books"
    terms: 140,        // the line printed on every card
    who: 30,           // "To" and "From" on a card: first names
    msg: 100,          // a message on a card
    why: 80,           // why a card was cancelled
    min: 100,          // the least a card is sold for: $1
    max: 50000,        // the most: $500
    cards: 1000,       // cards in one book (refused, never dropped)
    moves: 60,         // movements on one card
    undoMs: 15 * 60 * 1000, // the till may take back its last redemption for this long
    keepDays: 1100,    // a book is kept three years after its last change
  };
  var PAYS = [['cash', 'Cash'], ['card', 'Card'], ['other', 'Other']];
  var PRESETS = [1000, 2500, 5000, 10000];
  var OWNER_ONLY = ['void', 'restore', 'edit'];
  var TERMS = 'Spend it all at once or a bit at a time. Not redeemable for cash except where the law requires.';
  var NO_EXPIRY = 'Cards in Chit never expire. United States federal law gives a gift card at least five years, and some states allow no expiry at all - so there is no expiry here to get wrong.';
  var NOT_ADVICE = 'Chit is a ledger, not legal or accounting advice: what a shop must do with gift card money differs from state to state.';

  function fail(status, message, extra) {
    var e = new Error(message);
    e.status = status; e.expose = true;
    if (extra) for (var k in extra) if (Object.prototype.hasOwnProperty.call(extra, k)) e[k] = extra[k];
    return e;
  }
  function own(o, k) { return Boolean(o) && typeof o === 'object' && Object.prototype.hasOwnProperty.call(o, k); }
  function isObj(v) { return Boolean(v) && typeof v === 'object' && !Array.isArray(v); }
  function clone(v) { return v === undefined ? v : JSON.parse(JSON.stringify(v)); }
  function payOf(k) { for (var i = 0; i < PAYS.length; i++) if (PAYS[i][0] === k) return PAYS[i]; return null; }

  /* ------------------------------------------------------------------ *
   * Text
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
  /** Why a piece of free text is not kept - or ''. A card carries first
   *  names and a short message, and this is where that is held. */
  function refuse(v) {
    var s = str(v);
    if (/[@＠﹫]/.test(s)) return 'No email addresses, please - Chit keeps first names and amounts, nothing else.';
    if (/[a-z][a-z0-9+.-]*:\/\/|\bwww\./i.test(s)) return 'No links, please.';
    if (/\p{Nd}(?:[\s.\-()]*\p{Nd}){6}/u.test(s)) return 'No phone numbers, card numbers or other long numbers, please.';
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
  /** Your own first name (the owner's, or whoever is at the till). */
  function cleanName(v) { return refuse(v) ? '' : nameLike(str(v).replace(/\p{Nd}/gu, ' '), LIMITS.name); }
  /** "To" or "From" on a card - or ''. Refused with a reason, or cleaned. */
  function cleanWho(v, label) {
    var why = refuse(v);
    if (why) throw fail(400, label + ': ' + why);
    return nameLike(v, LIMITS.who);
  }
  function plural(n, one, many) { return n + ' ' + (n === 1 ? one : (many || one + 's')); }

  /* ------------------------------------------------------------------ *
   * Money: whole cents in, whole cents out
   * ------------------------------------------------------------------ */

  /** Cents from what was typed ("12.50", "$12.5", 12.5, "12") - or a
   *  refusal. '' and nothing at all are 0. Never a third decimal, never a
   *  guess. */
  function cents(v, label) {
    if (v === undefined || v === null || v === '') return 0;
    var s = typeof v === 'number' && isFinite(v) ? String(v) : (typeof v === 'string' ? v.replace(/[$\s,]/g, '') : '');
    var m = /^(\d{1,6})(?:\.(\d{1,2}))?$/.exec(s);
    if (!m) throw fail(400, label + ': dollars and cents, like 12.50.');
    return Number(m[1]) * 100 + (m[2] ? Number(m[2].length === 1 ? m[2] + '0' : m[2]) : 0);
  }
  /** "$25" or "$12.50" - never "$12.5", never a float. */
  function usd(c) {
    c = Math.round(Number(c) || 0);
    var neg = c < 0; if (neg) c = -c;
    var d = Math.floor(c / 100), r = c % 100;
    return (neg ? '-' : '') + '$' + d.toLocaleString('en-US') + (r ? '.' + (r < 10 ? '0' : '') + r : '');
  }
  /** What goes in an amount box: "12.50", "25". */
  function plain(c) { var d = Math.floor(c / 100), r = c % 100; return String(d) + (r ? '.' + (r < 10 ? '0' : '') + r : ''); }

  /* ------------------------------------------------------------------ *
   * Codes, ids, links
   *
   * A card's code is eight characters from an alphabet with no 0, 1, I or
   * O, so it can be read off a paper card and typed at a till: 32^8, about
   * a million million. Shown as K7QF-M2XD.
   * ------------------------------------------------------------------ */

  var CODE_CHARS = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
  function newCode(rand) { var s = ''; for (var i = 0; i < 8; i++) s += CODE_CHARS[rand(CODE_CHARS.length)]; return s; }
  function isCode(v) { return typeof v === 'string' && /^[2-9A-HJ-NP-Z]{8}$/.test(v); }
  /** What was typed or scanned, as a code - or ''. Spaces, dashes and
   *  lower case are forgiven; a 0, 1, I or O is not guessed at. */
  function normCode(v) { var s = str(v).toUpperCase().replace(/[\s\-‐-―_.]/g, ''); return isCode(s) ? s : ''; }
  function showCode(c) { return isCode(c) ? c.slice(0, 4) + '-' + c.slice(4) : ''; }
  function isBookId(v) { return typeof v === 'string' && /^[A-Za-z0-9_-]{16}$/.test(v); }
  function isKey(v) { return typeof v === 'string' && /^[A-Za-z0-9_-]{22}$/.test(v); }
  var ID_CHARS = 'abcdefghijkmnpqrstuvwxyz23456789';
  function newId(rand, n, prefix) { var s = prefix || ''; for (var i = 0; i < (n || 8); i++) s += ID_CHARS[rand(ID_CHARS.length)]; return s; }
  /** The till's link. Everything after the # stays in the browser. */
  function tillLink(here, id, k) { return here + '#till=' + id + '.' + k; }
  function parseTill(hash) {
    var m = /^#?till=([A-Za-z0-9_-]{16})\.([A-Za-z0-9_-]{22})$/.exec(str(hash));
    return m ? { id: m[1], k: m[2] } : null;
  }
  /** A card's own link: what its QR code says. */
  function cardLink(here, id, code) { return here + '#c=' + id + '.' + code; }
  function parseCard(hash) {
    var m = /^#?c=([A-Za-z0-9_-]{16})\.([2-9A-HJ-NP-Z]{8})$/.exec(str(hash));
    return m ? { id: m[1], code: m[2] } : null;
  }
  function cardDocId(bookId, code) { return bookId + '_' + code; }

  /* ------------------------------------------------------------------ *
   * Days, in the shop's own time zone
   * ------------------------------------------------------------------ */

  function cleanTz(v) {
    var s = str(v);
    if (!/^[A-Za-z_]+(?:\/[A-Za-z0-9_+-]+){0,2}$/.test(s) || s.length > 40) return 'UTC';
    try { new Intl.DateTimeFormat('en-US', { timeZone: s }).format(0); return s; } catch (e) { return 'UTC'; }
  }
  function parts(ms, tz, opts) {
    var o = { timeZone: cleanTz(tz) }; for (var k in opts) o[k] = opts[k];
    var out = {};
    new Intl.DateTimeFormat('en-US', o).formatToParts(new Date(ms)).forEach(function (p) { out[p.type] = p.value; });
    return out;
  }
  /** 'YYYY-MM-DD' for the day `ms` falls on in the shop's zone. */
  function dayKey(ms, tz) { var p = parts(ms, tz, { year: 'numeric', month: '2-digit', day: '2-digit' }); return p.year + '-' + p.month + '-' + p.day; }
  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  var DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  function isDay(v) { return typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && isFinite(Date.parse(v + 'T00:00:00Z')); }
  /** "Sun Dec 6" for a day key. */
  function dayWords(key) {
    if (!isDay(key)) return '';
    var d = new Date(key + 'T00:00:00Z');
    return DAYS[d.getUTCDay()] + ' ' + MONTHS[d.getUTCMonth()] + ' ' + d.getUTCDate();
  }
  /** The day before or after a day key. */
  function dayShift(key, by) { var d = new Date(Date.parse(key + 'T00:00:00Z') + by * 86400000); return d.toISOString().slice(0, 10); }
  /** "Dec 6, 2:14 PM" in the shop's zone. */
  function timeWords(ms, tz) {
    var p = parts(ms, tz, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
    return p.month + ' ' + p.day + ', ' + p.hour + ':' + p.minute + ' ' + (p.dayPeriod || '');
  }
  /** "Dec 6, 2026" in the shop's zone. */
  function dateWords(ms, tz) { var p = parts(ms, tz, { year: 'numeric', month: 'short', day: 'numeric' }); return p.month + ' ' + p.day + ', ' + p.year; }
  function expired(book, nowMs) {
    var at = Date.parse(book && book.updatedAt);
    return !isFinite(at) || nowMs - at > LIMITS.keepDays * 86400000;
  }

  /* ------------------------------------------------------------------ *
   * What a book and a sale may hold
   * ------------------------------------------------------------------ */

  /** The details: {shop, terms, tz}. */
  function cleanBook(b) {
    b = isObj(b) ? b : {};
    var shop = field(b.shop, LIMITS.shop, 'The shop’s name');
    if (!shop) throw fail(400, 'Type the shop’s name - it goes on every card.');
    var terms = b.terms === undefined || b.terms === null ? TERMS : field(b.terms, LIMITS.terms, 'The line on the card');
    return { shop: shop, terms: terms, tz: cleanTz(b.tz) };
  }
  /** One sale as typed: {amt, pay, to, from, msg}. */
  function cleanSale(b) {
    b = isObj(b) ? b : {};
    var amt = cents(b.amt, 'The amount');
    if (amt < LIMITS.min) throw fail(400, 'The amount: ' + usd(LIMITS.min) + ' at least.');
    if (amt > LIMITS.max) throw fail(400, 'The amount: ' + usd(LIMITS.max) + ' at most on one card.');
    if (!payOf(str(b.pay))) throw fail(400, 'Cash, card or other - how did they pay?');
    return { amt: amt, pay: str(b.pay), to: cleanWho(b.to, 'To'), from: cleanWho(b.from, 'From'), msg: field(b.msg, LIMITS.msg, 'The message') };
  }
  function needStaff(ctx) {
    if (!ctx || (ctx.role !== 'owner' && ctx.role !== 'till')) throw fail(403, 'Only the shop can do that.');
    if (!cleanName(ctx.who)) throw fail(400, 'Type your first name, so the book can say who did this.');
  }

  /** Sell a card: the whole new card. `ctx.code` is its code. */
  function sell(book, input, ctx) {
    needStaff(ctx);
    if (!isCode(ctx.code)) throw fail(500, 'No code for the card.');
    var s = cleanSale(input), who = cleanName(ctx.who);
    var card = { book: book.id, code: ctx.code, amt: s.amt, bal: s.amt, pay: s.pay, at: ctx.now, by: who, moves: [{ t: 'sell', c: s.amt, at: ctx.now, by: who }] };
    if (s.to) card.to = s.to;
    if (s.from) card.from = s.from;
    if (s.msg) card.msg = s.msg;
    return card;
  }

  /* ------------------------------------------------------------------ *
   * One door for every movement on a card. Returns the whole new card,
   * or the same object when nothing changes (a tap sent twice).
   * ------------------------------------------------------------------ */

  function lastMove(card) { var m = Array.isArray(card.moves) ? card.moves : []; return m.length ? m[m.length - 1] : null; }
  /** May this side take back the last redemption right now? */
  function canUndo(card, role, nowMs) {
    var m = lastMove(card);
    if (!m || m.t !== 'use' || card.void) return false;
    return role === 'owner' || (role === 'till' && nowMs - m.at <= LIMITS.undoMs);
  }
  function actCard(card, action, ctx) {
    needStaff(ctx);
    if (!isObj(card) || !isCode(card.code)) throw fail(404, 'No such card.');
    var a = isObj(action) ? action : {}, t = str(a.t), who = cleanName(ctx.who), now = ctx.now;
    if (OWNER_ONLY.indexOf(t) >= 0 && ctx.role !== 'owner') throw fail(403, 'Only the owner can do that - ask them.');
    var next = clone(card), moves = next.moves = Array.isArray(next.moves) ? next.moves : [];
    function push(m) {
      if (moves.length >= LIMITS.moves) throw fail(409, 'This card has been used ' + LIMITS.moves + ' times, which is as many as one card holds. Sell a new card for what is left and cancel this one.', { code: 'full' });
      m.at = now; m.by = who; moves.push(m);
    }
    switch (t) {
      case 'use': {
        var n = a.n === undefined || a.n === null ? '' : a.n;
        if (n !== '' && (typeof n !== 'string' || !/^[a-z0-9]{6,16}$/.test(n))) throw fail(400, 'That tap could not be read. Try again.');
        // The same tap sent twice (a slow connection, a double press) takes once.
        if (n && moves.some(function (m) { return m.t === 'use' && m.n === n; })) return card;
        if (next.void) throw fail(409, 'This card was cancelled - there is nothing on it.', { code: 'void' });
        var c = cents(a.c, 'The amount to take');
        if (c <= 0) throw fail(400, 'How much are they spending?');
        if (c > next.bal) throw fail(409, next.bal ? 'Only ' + usd(next.bal) + ' is left on this card - take ' + usd(next.bal) + ' here and the other ' + usd(c - next.bal) + ' another way.' : 'Nothing is left on this card.', { code: 'short', bal: next.bal });
        var mv = { t: 'use', c: c }; if (n) mv.n = n;
        push(mv); next.bal -= c;
        return next;
      }
      case 'undo': {
        var m = lastMove(card);
        if (!m || m.t !== 'use' || next.void) throw fail(409, 'There is no redemption to take back on this card.');
        if (!canUndo(card, ctx.role, now)) throw fail(403, 'That was more than ' + Math.round(LIMITS.undoMs / 60000) + ' minutes ago - ask the owner to take it back.');
        push({ t: 'undo', c: m.c }); next.bal += m.c;
        return next;
      }
      case 'void': {
        if (next.void) throw fail(409, 'This card is already cancelled.');
        var why = field(a.why, LIMITS.why, 'Why');
        if (!why) throw fail(400, 'Say why - refunded, lost, sold by mistake - so the book makes sense later.');
        push({ t: 'void', c: next.bal });
        next.void = { at: now, by: who, why: why, c: next.bal }; next.bal = 0;
        return next;
      }
      case 'restore': {
        if (!next.void) throw fail(409, 'This card is not cancelled.');
        var back = Math.max(0, Math.round(Number(next.void.c) || 0));
        push({ t: 'restore', c: back });
        next.bal = back; delete next.void;
        return next;
      }
      case 'edit': {
        var to = cleanWho(a.to, 'To'), from = cleanWho(a.from, 'From'), msg = field(a.msg, LIMITS.msg, 'The message');
        if (to) next.to = to; else delete next.to;
        if (from) next.from = from; else delete next.from;
        if (msg) next.msg = msg; else delete next.msg;
        if ((card.to || '') === to && (card.from || '') === from && (card.msg || '') === msg) return card;
        return next;
      }
      default: throw fail(400, 'That is not something a card can do.');
    }
  }

  /* ------------------------------------------------------------------ *
   * The book's own changes (the owner's): a patch of keys
   * ------------------------------------------------------------------ */

  function actBook(book, action, ctx) {
    if (!ctx || ctx.role !== 'owner') throw fail(403, 'Only the owner can do that.');
    var a = isObj(action) ? action : {};
    switch (str(a.t)) {
      case 'details': {
        var d = cleanBook({ shop: a.shop, terms: a.terms === undefined ? book.terms : a.terms, tz: a.tz === undefined ? book.tz : a.tz });
        var set = {};
        ['shop', 'terms', 'tz'].forEach(function (k) { if (d[k] !== book[k]) set[k] = d[k]; });
        return { set: set, del: [] };
      }
      case 'relink': {
        var k = ctx.keys && ctx.keys[0];
        if (!isKey(k)) throw fail(500, 'No key for the new link.');
        return { set: { share: k }, del: [] };
      }
      default: throw fail(400, 'That is not something a book can do.');
    }
  }
  /** Apply {set: {'a.b': v}, del: ['a.c']} to a copy. */
  function patch(doc, write) {
    var out = clone(doc);
    if (!write) return out;
    Object.keys(write.set || {}).forEach(function (key) {
      var p = key.split('.'), at = out;
      for (var i = 0; i < p.length - 1; i++) { if (!isObj(at[p[i]])) at[p[i]] = {}; at = at[p[i]]; }
      at[p[p.length - 1]] = clone(write.set[key]);
    });
    (write.del || []).forEach(function (key) {
      var p = key.split('.'), at = out;
      for (var i = 0; i < p.length - 1; i++) { if (!isObj(at[p[i]])) return; at = at[p[i]]; }
      delete at[p[p.length - 1]];
    });
    return out;
  }

  /* ------------------------------------------------------------------ *
   * What it comes to. Nothing derived is stored: a card's status, what
   * the shop owes and what a day's till should show are worked out here
   * on every read.
   * ------------------------------------------------------------------ */

  /** 'void' (cancelled), 'spent' (nothing left), 'part' or 'full'. */
  function statusOf(card) { return card.void ? 'void' : card.bal <= 0 ? 'spent' : card.bal < card.amt ? 'part' : 'full'; }
  var STATUS = { void: 'Cancelled', spent: 'Spent', part: 'Part spent', full: 'Unspent' };
  /** What has been taken from a card, net of what was taken back. */
  function usedOf(card) {
    return (card.moves || []).reduce(function (n, m) { return n + (m.t === 'use' ? m.c : m.t === 'undo' ? -m.c : 0); }, 0);
  }
  function blankDay() { return { n: 0, sold: 0, cash: 0, card: 0, other: 0, used: 0, uses: 0, voided: 0 }; }
  /** The whole book in numbers:
   *    n, live (cards with money on), spent, void
   *    sold = redeemed + voided + owed     (cents; always)
   *    days: {<day key>: {n, sold, cash, card, other, used, uses, voided}}
   *    oldest: the five live cards sold longest ago */
  function summary(cards, tz) {
    var s = { n: 0, live: 0, spent: 0, void: 0, sold: 0, redeemed: 0, voided: 0, owed: 0, days: {}, oldest: [] };
    var day = function (ms) { var k = dayKey(ms, tz); return s.days[k] || (s.days[k] = blankDay()); };
    (cards || []).forEach(function (c) {
      s.n++; s.sold += c.amt; s.owed += c.bal; s.redeemed += usedOf(c);
      if (c.void) { s.void++; s.voided += Number(c.void.c) || 0; } else if (c.bal > 0) s.live++; else s.spent++;
      var pay = payOf(c.pay) ? c.pay : 'other';
      (c.moves || []).forEach(function (m) {
        var d = day(m.at);
        if (m.t === 'sell') { d.n++; d.sold += m.c; d[pay] += m.c; }
        else if (m.t === 'use') { d.used += m.c; d.uses++; }
        else if (m.t === 'undo') { d.used -= m.c; d.uses--; }
        else if (m.t === 'void') d.voided += m.c;
        else if (m.t === 'restore') d.voided -= m.c;
      });
    });
    s.oldest = (cards || []).filter(function (c) { return !c.void && c.bal > 0; }).sort(function (a, b) { return a.at - b.at || (a.code < b.code ? -1 : 1); }).slice(0, 5).map(light);
    return s;
  }
  /** What the till should show for one day, in a sentence or two. */
  function dayText(d) {
    d = d || blankDay();
    if (!d.n && !d.used && !d.voided) return 'No gift cards sold or spent.';
    var out = [];
    if (d.n) {
      var by = PAYS.filter(function (p) { return d[p[0]] > 0; }).map(function (p) { return usd(d[p[0]]) + ' ' + p[1].toLowerCase(); });
      out.push(plural(d.n, 'card') + ' sold for ' + usd(d.sold) + (by.length > 1 ? ' (' + by.join(', ') + ')' : by.length ? ' (' + by[0].split(' ')[1] + ')' : '') + '.');
    }
    if (d.used) out.push(usd(d.used) + ' paid with gift cards' + (d.uses > 1 ? ', in ' + d.uses + ' goes' : '') + '.');
    if (d.voided > 0) out.push(usd(d.voided) + ' cancelled.');
    return out.join(' ');
  }
  /** The newest `k` movements across every card. */
  function recent(cards, k) {
    var all = [];
    (cards || []).forEach(function (c) { (c.moves || []).forEach(function (m, i) { all.push({ code: c.code, t: m.t, c: m.c, at: m.at, by: str(m.by), to: str(c.to), i: i }); }); });
    all.sort(function (a, b) { return b.at - a.at || b.i - a.i || (a.code < b.code ? -1 : 1); });
    return all.slice(0, k || 20).map(function (m) { delete m.i; return m; });
  }
  var MOVE = { sell: 'Sold', use: 'Spent', undo: 'Taken back', void: 'Cancelled', restore: 'Restored' };
  /** "-$12.50" for a movement, by what it does to the balance. */
  function moveAmt(m) { return (m.t === 'use' || m.t === 'void' ? '-' : '+') + usd(m.c); }

  /* ------------------------------------------------------------------ *
   * What each side is shown
   * ------------------------------------------------------------------ */

  /** A card in a list: no movements. */
  function light(c) {
    var m = lastMove(c);
    return { code: c.code, amt: c.amt, bal: c.bal, to: str(c.to), from: str(c.from), at: c.at, status: statusOf(c), last: m ? m.at : c.at };
  }
  /** One card, whole. The shop (owner or till) sees who did what; whoever
   *  holds the card sees amounts and days - never a name from the till,
   *  how it was paid for, or why it was cancelled. */
  function cardView(c, role) {
    var v = { code: c.code, amt: c.amt, bal: c.bal, to: str(c.to), from: str(c.from), msg: str(c.msg), at: c.at, status: statusOf(c) };
    if (role === 'owner' || role === 'till') {
      v.pay = payOf(c.pay) ? c.pay : 'other'; v.by = str(c.by);
      v.moves = (c.moves || []).map(function (m) { return { t: m.t, c: m.c, at: m.at, by: str(m.by) }; });
      if (c.void) v.void = { at: c.void.at, by: str(c.void.by), why: str(c.void.why), c: Number(c.void.c) || 0 };
    } else {
      v.moves = (c.moves || []).map(function (m) { return { t: m.t, c: m.c, at: m.at }; });
    }
    return v;
  }
  /** The book: the owner gets the till link's key; nobody is sent a key
   *  hash or an account tag. */
  function bookView(b, role) {
    var v = { id: b.id, shop: str(b.shop), terms: str(b.terms), tz: cleanTz(b.tz), role: role === 'owner' ? 'owner' : 'till', host: { name: str(b.host && b.host.name) }, n: Number(b.n) || 0, t: String(Number(b.v) || 0) };
    if (role === 'owner') v.share = str(b.share);
    return v;
  }

  /* ------------------------------------------------------------------ *
   * Words to send, and the CSV
   * ------------------------------------------------------------------ */

  /** What the buyer forwards: the card's link, said plainly. */
  function cardText(book, card, link) {
    return (card.to ? card.to + ', here' : 'Here') + ' is a ' + usd(card.amt) + ' gift card for ' + book.shop + (card.from ? ', from ' + card.from : '') + '. ' +
      (card.msg ? '“' + card.msg + '” ' : '') + 'Open it to see what is left and show the code at the till: ' + link + ' - keep this link to yourself, it is the card.';
  }
  /** One CSV cell: quoted when it must be, and a leading = + - @ made
   *  harmless so a spreadsheet never runs it as a formula. */
  function csvCell(v) {
    var s = str(v);
    if (/^[=+\-@\t\r]/.test(s)) s = '\'' + s;
    return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }
  function csv(rows) { return rows.map(function (r) { return r.map(csvCell).join(','); }).join('\r\n') + '\r\n'; }
  function byAt(a, b) { return a.at - b.at || (a.code < b.code ? -1 : 1); }
  function cardsCsv(cards, tz) {
    var rows = [['Code', 'Sold on', 'Sold for', 'Left', 'Status', 'To', 'From', 'Paid by', 'Sold by', 'Cancelled because']];
    cards.slice().sort(byAt).forEach(function (c) {
      rows.push([showCode(c.code), dayKey(c.at, tz), plain(c.amt), plain(c.bal), STATUS[statusOf(c)], str(c.to), str(c.from), (payOf(c.pay) || PAYS[2])[1], str(c.by), c.void ? str(c.void.why) : '']);
    });
    return csv(rows);
  }
  function movesCsv(cards, tz) {
    var rows = [['Day', 'Time', 'Code', 'What', 'Amount', 'Left after', 'By']], all = [];
    cards.forEach(function (c) {
      var bal = 0;
      (c.moves || []).forEach(function (m, i) {
        bal += m.t === 'sell' || m.t === 'undo' || m.t === 'restore' ? m.c : -m.c;
        all.push({ at: m.at, i: i, code: c.code, row: [dayKey(m.at, tz), timeWords(m.at, tz).replace(/^.*?, /, ''), showCode(c.code), MOVE[m.t] || m.t, (m.t === 'use' || m.t === 'void' ? '-' : '') + plain(m.c), plain(bal), str(m.by)] });
      });
    });
    all.sort(function (a, b) { return a.at - b.at || (a.code === b.code ? a.i - b.i : (a.code < b.code ? -1 : 1)); });
    all.forEach(function (m) { rows.push(m.row); });
    return csv(rows);
  }

  return {
    LIMITS: LIMITS, PAYS: PAYS, PRESETS: PRESETS, OWNER_ONLY: OWNER_ONLY, TERMS: TERMS, NO_EXPIRY: NO_EXPIRY, NOT_ADVICE: NOT_ADVICE, STATUS: STATUS, MOVE: MOVE, CODE_CHARS: CODE_CHARS,
    fail: fail, own: own, isObj: isObj, clone: clone, payOf: payOf,
    str: str, line: line, esc: esc, refuse: refuse, field: field, cleanName: cleanName, cleanWho: cleanWho, plural: plural,
    cents: cents, usd: usd, plain: plain,
    newCode: newCode, isCode: isCode, normCode: normCode, showCode: showCode, isBookId: isBookId, isKey: isKey, newId: newId,
    tillLink: tillLink, parseTill: parseTill, cardLink: cardLink, parseCard: parseCard, cardDocId: cardDocId,
    cleanTz: cleanTz, dayKey: dayKey, isDay: isDay, dayWords: dayWords, dayShift: dayShift, timeWords: timeWords, dateWords: dateWords, expired: expired,
    cleanBook: cleanBook, cleanSale: cleanSale, sell: sell, actCard: actCard, canUndo: canUndo, lastMove: lastMove, actBook: actBook, patch: patch,
    statusOf: statusOf, usedOf: usedOf, summary: summary, blankDay: blankDay, dayText: dayText, recent: recent, moveAmt: moveAmt,
    light: light, cardView: cardView, bookView: bookView,
    cardText: cardText, csvCell: csvCell, csv: csv, cardsCsv: cardsCsv, movesCsv: movesCsv,
  };
});
