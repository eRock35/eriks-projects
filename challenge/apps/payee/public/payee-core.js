/* Payee - the rules, in one file, run three times: in the page
 * (window.PayeeCore), on the server and in the tests (require).
 *
 * A BOOK is one business's year-end list for one tax year: everyone it
 * paid who is not on the payroll, what for, how, and where their W-9
 * stands. Payee says who gets a 1099 in January and who does not (and
 * why), which W-9s are still missing, and when everything is due.
 *
 * What is decided here: what a book may hold; who gets a form
 * (`verdict`); the dates (`deadlines`); reading a pasted list of payments
 * (`parseLines`); every change (one door, `act`); what each side is shown
 * (`view`); where things stand (`state`); the words and the CSV.
 *
 * NO CLOCK AND NO DICE: "now", today's date, every id and every key are
 * handed in (tested), so the same input gives the same answer in the page
 * and on the server.
 *
 * NEVER A TAX NUMBER: every text field passes `refuse` (no SSN or EIN, no
 * email address, no link, no phone number, no markup), and a pasted list
 * with a nine-digit number in it is refused whole.
 *
 * NOT TAX ADVICE: these are the IRS's general rules for Forms 1099-NEC
 * and 1099-MISC. Odd cases go to an accountant, and the page says so.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.PayeeCore = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var LIMITS = {
    name: 20,          // your own first name
    title: 60,         // "Maple Street Bakery"
    payee: 48,         // "Dana Ortiz Plumbing"
    note: 140,
    payees: 60,        // the most payees one book may hold
    maxCents: 1000000000, // $10,000,000 to one payee in a year
    paste: 20000,      // characters in one pasted list
    pasteLines: 400,
    keepDays: 200,     // kept this long after its last change, then it deletes itself
  };

  /* The reporting threshold, in cents, by the year the payments were MADE.
   * $600 through 2025; $2,000 for payments made in 2026 (Public Law
   * 119-21, section 70433). From 2027 it is indexed for inflation, so no
   * later year is offered until its figure is published. */
  var YEARS = { 2025: 60000, 2026: 200000 };
  var BACKUP_RATE = 24;   // percent held back from a payee who gives no tax number
  var EFILE_AT = 10;      // this many information returns in a year must be e-filed

  // key, label, what it means
  var KINDS = [
    ['services', 'Services', 'Work done for the business: a contractor, a freelancer, a cleaner, a designer, a bookkeeper'],
    ['rent', 'Rent', 'Rent for a shop, an office, land or equipment, paid to its owner'],
    ['legal', 'A lawyer', 'Fees to an attorney or a law firm'],
    ['medical', 'Medical or health care', 'Paid to a doctor, a clinic or another health provider in the course of the business'],
    ['other', 'A prize or award', 'A prize, an award or other income that is not for services'],
    ['goods', 'Goods only', 'Stock, materials, parts, freight or storage - things, not work'],
    ['wages', 'An employee’s wages', 'Someone on the payroll'],
  ];
  // key, label (the W-9's line 3, in plain words), short
  var ENTS = [
    ['unknown', 'Don’t know yet', 'Not known'],
    ['individual', 'Individual, sole proprietor or single-member LLC', 'Individual'],
    ['partnership', 'Partnership, or an LLC taxed as one', 'Partnership'],
    ['ccorp', 'C corporation, or an LLC taxed as one', 'C corporation'],
    ['scorp', 'S corporation, or an LLC taxed as one', 'S corporation'],
    ['trust', 'Trust or estate', 'Trust or estate'],
    ['exempt', 'Tax-exempt organisation or government body', 'Tax-exempt'],
    ['foreign', 'Not a U.S. person or business', 'Not U.S.'],
  ];
  var W9S = ['', 'asked', 'sent', 'have'];
  var HOWS = [['email', 'Emailed it'], ['hand', 'Handed it over'], ['post', 'Posted it'], ['other', 'Another way']];
  var MATCHES = ['', 'yes', 'no'];
  var HOST_ONLY = ['add', 'import', 'edit', 'w9', 'ask', 'remove', 'details', 'relink', 'rekey'];
  var FORMS = {
    services: ['NEC', '1', 'Nonemployee compensation'],
    legal: ['NEC', '1', 'Nonemployee compensation'],
    rent: ['MISC', '1', 'Rents'],
    medical: ['MISC', '6', 'Medical and health care payments'],
    other: ['MISC', '3', 'Other income'],
  };

  function fail(status, message, extra) {
    var e = new Error(message);
    e.status = status; e.expose = true;
    if (extra) for (var k in extra) if (Object.prototype.hasOwnProperty.call(extra, k)) e[k] = extra[k];
    return e;
  }
  function own(o, k) { return Boolean(o) && typeof o === 'object' && Object.prototype.hasOwnProperty.call(o, k); }
  function isObj(v) { return Boolean(v) && typeof v === 'object' && !Array.isArray(v); }
  function clone(v) { return v === undefined ? v : JSON.parse(JSON.stringify(v)); }
  function optOf(list, k) { for (var i = 0; i < list.length; i++) if (list[i][0] === k) return list[i]; return null; }
  function kindOf(k) { return optOf(KINDS, k); }
  function entOf(k) { return optOf(ENTS, k); }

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
  var NO_TIN = 'That looks like a tax number. Payee never holds one - the W-9 itself goes straight to whoever asked for it.';
  /** Does this text carry something shaped like an SSN, an EIN or any
   *  nine-digit number? */
  function tinLike(v) {
    var s = str(v);
    return /(^|[^\p{Nd}])\p{Nd}{3}[- .]\p{Nd}{2}[- .]\p{Nd}{4}(?!\p{Nd})/u.test(s) || /(^|[^\p{Nd}])\p{Nd}{2}-\p{Nd}{7}(?!\p{Nd})/u.test(s) || /(^|[^\p{Nd}.,$])\p{Nd}{9}(?![\p{Nd}])/u.test(s);
  }
  /** Why a piece of free text is not kept - or ''. */
  function refuse(v) {
    var s = str(v);
    if (tinLike(s)) return NO_TIN;
    if (/[@＠﹫]/.test(s)) return 'No email addresses, please - Payee keeps names and amounts, nothing else.';
    if (/[a-z][a-z0-9+.-]*:\/\/|\bwww\./i.test(s)) return 'No links, please.';
    if (/\p{Nd}(?:[\s.\-()]*\p{Nd}){6}/u.test(s)) return 'No phone numbers, account numbers or other long numbers, please.';
    if (/[<>]/.test(s)) return 'No markup, please.';
    return '';
  }
  function field(v, max, label) {
    var why = refuse(v);
    if (why) throw fail(400, (label ? label + ': ' : '') + why);
    return line(v, max);
  }
  function nameLike(v, max) {
    var s = line(v, max * 2).replace(/[^\p{L}\p{M}\p{Nd}' ’.,&+-]/gu, ' ').replace(/\s+/g, ' ').replace(/^[ '.,’&+-]+|[ ',’&+-]+$/g, '').trim();
    s = Array.from(s).slice(0, max).join('').trim();
    return /\p{L}/u.test(s) ? s : '';
  }
  /** Your own first name: letters only. */
  function cleanName(v) { return refuse(v) ? '' : nameLike(str(v).replace(/\p{Nd}/gu, ' ').replace(/[,+]/g, ' '), LIMITS.name); }
  /** A payee as you know them: "Dana Ortiz", "Ortiz & Sons Plumbing". */
  function payeeName(v, label) {
    var why = refuse(v);
    if (why) throw fail(400, (label || 'The name') + ': ' + why);
    return nameLike(v, LIMITS.payee);
  }
  /** Two spellings of one payee: case, punctuation and accents make no
   *  difference. */
  function payeeKey(v) { return str(v).normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ''); }
  function plural(n, one, many) { return n + ' ' + (n === 1 ? one : (many || one + 's')); }
  function listOf(a, max) {
    a = a.slice(); max = max || 6;
    if (a.length > max) { var more = a.length - (max - 1); a = a.slice(0, max - 1); a.push(more + ' more'); }
    return a.length <= 1 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1];
  }

  /* ------------------------------------------------------------------ *
   * Money: whole cents, always
   * ------------------------------------------------------------------ */

  function isCents(v) { return typeof v === 'number' && isFinite(v) && Math.floor(v) === v && v >= 0 && v <= LIMITS.maxCents; }
  function cents(v) { return isCents(v) ? v : 0; }
  /** "$4,200.50", "4200", "(150.00)" (a refund) -> cents, or null. */
  function parseMoney(v) {
    var s = str(v).replace(/\s+/g, '');
    var m = /^(\()?(-)?\$?(-)?(\p{Nd}{1,3}(?:,\p{Nd}{3})+|\p{Nd}+)(?:\.(\p{Nd}{1,2}))?\)?$/u.exec(s);
    if (!m) return null;
    var whole = Number(m[4].replace(/,/g, '')), frac = m[5] ? Number((m[5] + '0').slice(0, 2)) : 0;
    if (!isFinite(whole) || whole > LIMITS.maxCents / 100) return null;
    var c = whole * 100 + frac;
    return (m[1] || m[2] || m[3]) ? -c : c;
  }
  /** 420050 -> "$4,200.50"; whole dollars drop the cents. */
  function money(c, always) {
    c = Math.round(Number(c) || 0);
    var neg = c < 0; if (neg) c = -c;
    var d = Math.floor(c / 100), f = c % 100;
    var s = String(d).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    return (neg ? '-' : '') + '$' + s + (f || always ? '.' + (f < 10 ? '0' : '') + f : '');
  }

  /* ------------------------------------------------------------------ *
   * Ids, keys, links, days
   * ------------------------------------------------------------------ */

  function isBookId(v) { return typeof v === 'string' && /^[A-Za-z0-9_-]{16}$/.test(v); }
  function isKey(v) { return typeof v === 'string' && /^[A-Za-z0-9_-]{22}$/.test(v); }
  /** A payee's id: a letter and sixteen hex digits - safe as a key inside
   *  a document, and never "__proto__". */
  function isPid(v) { return typeof v === 'string' && /^p[0-9a-f]{16}$/.test(v); }
  var KEY_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-';
  function newKey(rand) { var s = ''; for (var i = 0; i < 22; i++) s += KEY_CHARS[rand(KEY_CHARS.length)]; return s; }
  function newPid(rand) { var s = 'p'; for (var i = 0; i < 16; i++) s += '0123456789abcdef'[rand(16)]; return s; }
  /** One payee's own link, and the read-only link for an accountant.
   *  Everything after the # stays in the browser. */
  function payLink(here, id, pid, k) { return here + '#w=' + id + '.' + pid + '.' + k; }
  function readLink(here, id, k) { return here + '#r=' + id + '.' + k; }
  function parseLink(hash) {
    var s = str(hash);
    var m = /^#?w=([A-Za-z0-9_-]{16})\.(p[0-9a-f]{16})\.([A-Za-z0-9_-]{22})$/.exec(s);
    if (m) return { kind: 'w', id: m[1], pid: m[2], k: m[3] };
    m = /^#?r=([A-Za-z0-9_-]{16})\.([A-Za-z0-9_-]{22})$/.exec(s);
    return m ? { kind: 'r', id: m[1], pid: '', k: m[2] } : null;
  }

  function ymd(day) { var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(str(day)); return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null; }
  function utc(day) { var p = ymd(day); return p ? Date.UTC(p[0], p[1] - 1, p[2]) : NaN; }
  function two(n) { return (n < 10 ? '0' : '') + n; }
  function dayFrom(ms) { var d = new Date(ms); return d.getUTCFullYear() + '-' + two(d.getUTCMonth() + 1) + '-' + two(d.getUTCDate()); }
  function cleanDay(v) {
    var p = ymd(v);
    return p && p[0] >= 2020 && p[0] <= 2100 && dayFrom(utc(v)) === v ? v : '';
  }
  function daysBetween(a, b) { return Math.round((utc(b) - utc(a)) / 86400000); }
  var DOWS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  var DOWS_LONG = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  var MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  /** "Mon, Feb 1" - or "Monday, February 1, 2027". */
  function dayWords(day, long) {
    var p = ymd(day); if (!p) return '';
    var dow = new Date(utc(day)).getUTCDay();
    return long ? DOWS_LONG[dow] + ', ' + MONTHS_LONG[p[1] - 1] + ' ' + p[2] + ', ' + p[0] : DOWS[dow] + ', ' + MONTHS[p[1] - 1] + ' ' + p[2];
  }
  function untilWords(today, when) {
    if (!cleanDay(today) || !cleanDay(when)) return '';
    var d = daysBetween(today, when);
    return d === 0 ? 'today' : d === 1 ? 'tomorrow' : d === -1 ? 'yesterday' : d > 0 ? 'in ' + d + ' days' : -d + ' days ago';
  }
  function expired(doc, nowMs) {
    var at = Date.parse(doc && doc.updatedAt);
    return !isFinite(at) || nowMs - at > LIMITS.keepDays * 86400000;
  }

  /* ------------------------------------------------------------------ *
   * The dates. A due date that falls on a Saturday or a Sunday moves to
   * the Monday after. (None of these dates is ever a federal holiday.)
   * ------------------------------------------------------------------ */

  function roll(day) {
    var dow = new Date(utc(day)).getUTCDay();
    return dow === 6 ? dayFrom(utc(day) + 2 * 86400000) : dow === 0 ? dayFrom(utc(day) + 86400000) : day;
  }
  function leap(y) { return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0; }
  /** For payments made in `year`: the 1099-NEC goes to the payee AND the
   *  IRS by January 31; the 1099-MISC goes to the payee by January 31 and
   *  to the IRS by the end of February on paper or March 31 e-filed. */
  function deadlines(year) {
    var y = year + 1;
    return { nec: roll(y + '-01-31'), miscPayee: roll(y + '-01-31'), miscPaper: roll(y + '-02-' + (leap(y) ? '29' : '28')), miscEfile: roll(y + '-03-31') };
  }
  function isYear(v) { return typeof v === 'number' && own(YEARS, String(v)); }
  /** The year a book started today is most likely for: last year until the
   *  end of March, this year after - kept to the years offered. */
  function defaultYear(today) {
    var p = ymd(today), ys = Object.keys(YEARS).map(Number).sort();
    if (!p) return ys[ys.length - 1];
    var y = p[1] <= 3 ? p[0] - 1 : p[0];
    return Math.max(ys[0], Math.min(ys[ys.length - 1], y));
  }

  /* ------------------------------------------------------------------ *
   * Who gets a form.
   *
   * verdict({kind, ent, direct, card}, year) ->
   *   {is, form, box, boxName, amount, short, w9, why}
   *
   *   is: 'form'    a 1099 is due
   *       'pending' over the line, but what kind of business they are is
   *                 not known: treated as due until the W-9 says otherwise
   *       'under'   would be reportable, but under the year's threshold
   *       'ask'     not a U.S. person: different forms, ask an accountant
   *       'none'    nothing to file, and `why`
   *
   * Only what was paid DIRECTLY counts (cash, cheque, bank transfer):
   * what went by card or a payment app is reported by the processor on a
   * 1099-K, never by the payer.
   * ------------------------------------------------------------------ */

  function verdict(p, year) {
    var th = YEARS[year], kind = kindOf(p.kind) ? p.kind : 'services', ent = entOf(p.ent) ? p.ent : 'unknown';
    var direct = cents(p.direct), card = cents(p.card);
    var out = { is: 'none', form: '', box: '', boxName: '', amount: 0, short: 0, w9: false, why: '' };
    var cardNote = card && direct ? ' The ' + money(card) + ' paid by card is left out - the card company reports that.' : '';
    if (kind === 'wages') { out.why = 'Wages go on a W-2 through payroll, not on a 1099.'; return out; }
    if (kind === 'goods') { out.why = 'Goods only - stock, materials, parts. Nothing to report.'; return out; }
    if (!direct && card) { out.why = 'All of it was paid by card or a payment app, so the card company reports it (on a 1099-K) - not you.'; return out; }
    if (!direct) { out.why = 'Nothing paid yet.'; return out; }
    if (ent === 'exempt') { out.why = 'A tax-exempt organisation or a government body - no form.'; return out; }
    if (ent === 'foreign') { out.is = 'ask'; out.why = 'Not a U.S. person: they give a W-8, not a W-9, and other forms apply. Ask your accountant.'; return out; }
    var corp = ent === 'ccorp' || ent === 'scorp';
    if (corp && kind !== 'legal' && kind !== 'medical') { out.why = 'A corporation - payments to corporations for ' + (kind === 'rent' ? 'rent' : kind === 'other' ? 'prizes' : 'services') + ' are not reported.'; return out; }
    var f = FORMS[kind];
    if (direct < th) {
      out.is = 'under'; out.short = th - direct;
      out.why = money(direct) + ' so far - under the ' + money(th) + ' line for ' + year + '. Another ' + money(out.short) + ' by cash, cheque or transfer and a 1099-' + f[0] + ' is due.' + cardNote;
      return out;
    }
    out.form = f[0]; out.box = f[1]; out.boxName = f[2]; out.amount = direct; out.w9 = true;
    var what = kind === 'services' ? 'for services' : kind === 'legal' ? 'in legal fees' : kind === 'rent' ? 'in rent' : kind === 'medical' ? 'for medical or health care' : 'in prizes or awards';
    if (ent === 'unknown') {
      out.is = 'pending';
      out.why = money(direct) + ' ' + what + ', and you don’t know yet what kind of business they are. Count on a 1099-' + f[0] + ' until their W-9 says otherwise.' + cardNote;
      return out;
    }
    out.is = 'form';
    out.why = money(direct) + ' ' + what + ', not by card, to ' + (corp ? 'a corporation' : ent === 'individual' ? 'an individual or sole proprietor' : ent === 'partnership' ? 'a partnership' : 'a trust or estate') + '.' +
      (corp ? (kind === 'legal' ? ' Lawyers get one even when they are a corporation.' : ' Medical payments are reported even to a corporation.') : '') + cardNote;
    return out;
  }
  /** "1099-NEC, box 1" */
  function formWords(v) { return v.form ? '1099-' + v.form + ', box ' + v.box : ''; }

  /* ------------------------------------------------------------------ *
   * A pasted list of payments.
   *
   * One line a payment, or one line a payee: a name and an amount, in any
   * order, split by tabs, commas, semicolons or bars - with or without a
   * date, a cheque number, a column saying how it was paid. Lines for the
   * same payee are added up. A line with no amount (a header) is skipped
   * and counted.
   *
   * parseLines(text) -> {rows: [{name, direct, card, kind, lines}],
   *                      skipped: <how many lines had no name or amount>}
   * It THROWS if any line carries a nine-digit number: a tax number or a
   * bank account has no business here, and the whole paste is refused.
   * ------------------------------------------------------------------ */

  // A whole column that says how it was paid - never a word inside a name
  // ("Times Square Deli" is a payee, not a card payment).
  var CARD_WORDS = /^(?:paid )?(?:by |via )?(?:credit ?card|debit ?card|card|visa|mastercard|amex|american express|discover|credit|debit|paypal|venmo|stripe|square|cash ?app)(?: ?(?:card|payment))?[ #*x\p{Nd}]*$/iu;
  var DIRECT_WORDS = /^(check|cheque|chk|cash|ach|eft|transfer|bank transfer|wire|zelle|bank|direct deposit|bill ?pay)\b[ #.\p{Nd}]*$/iu;
  var KIND_WORDS = [[/\b(rent|lease)\b/i, 'rent'], [/\b(attorney|lawyer|legal|law (firm|office|offices))\b/i, 'legal']];
  var DATE_FIELD = /^\p{Nd}{1,4}[\/-]\p{Nd}{1,2}(?:[\/-]\p{Nd}{1,4})?$|^\p{Nd}{1,2}\.\p{Nd}{1,2}\.\p{Nd}{2,4}$/u;
  var HEADER_FIELD = /^(name|payee|vendor|supplier|amount|total|paid|date|memo|method|type|description|payment|account|num|number|check|no\.?)$/i;

  function parseLines(text) {
    var raw = str(text).slice(0, LIMITS.paste).replace(INVISIBLE, '');
    var lines = raw.split(/\r\n|\r|\n/).slice(0, LIMITS.pasteLines);
    var by = {}, order = [], skipped = 0;
    lines.forEach(function (l, i) {
      if (!l.trim()) return;
      if (tinLike(l)) throw fail(400, 'Line ' + (i + 1) + ' has a nine-digit number in it - a tax number or an account number. Take that column out and paste again: Payee never holds one.', { code: 'tin' });
      // A comma between digits and exactly three more digits is a thousands
      // separator, not a column.
      var fields = l.split(/\t|;|\||,(?!\p{Nd}{3}(?:[^\p{Nd}]|$))/u).map(function (f) { return f.replace(/^["'\s]+|["'\s]+$/g, ''); }).filter(Boolean);
      if (fields.length === 1) {
        var one = /^(.*?\p{L}.*?)[\s:=–-]+(\(?-?\$?-?[\p{Nd},]+(?:\.\p{Nd}{1,2})?\)?)$/u.exec(fields[0]);
        if (one) fields = [one[1], one[2]];
      }
      var amount = null, strong = false, words = [], card = false;
      fields.forEach(function (f) {
        if (DATE_FIELD.test(f)) return;
        var c = parseMoney(f);
        if (c !== null) {
          var s = /[$.]/.test(f) || /,/.test(f);
          if (amount === null || s || !strong) { amount = c; strong = strong || s; }
          return;
        }
        words.push(f);
      });
      var name = '', kind = '';
      words.forEach(function (w) {
        if (CARD_WORDS.test(w)) { card = true; return; }
        if (DIRECT_WORDS.test(w)) return;
        if (HEADER_FIELD.test(w)) return;
        KIND_WORDS.forEach(function (k) { if (!kind && k[0].test(w)) kind = k[1]; });
        if (!name) { try { name = payeeName(w); } catch (e) { name = ''; } }
      });
      if (!name || amount === null) { skipped++; return; }
      var key = payeeKey(name);
      if (!key) { skipped++; return; }
      if (!by[key]) { by[key] = { name: name, direct: 0, card: 0, kind: '', lines: 0 }; order.push(key); }
      var r = by[key];
      if (card) r.card += amount; else r.direct += amount;
      if (kind && !r.kind) r.kind = kind;
      r.lines++;
    });
    var rows = order.map(function (k) {
      var r = by[k];
      return { name: r.name, direct: Math.max(0, Math.min(LIMITS.maxCents, r.direct)), card: Math.max(0, Math.min(LIMITS.maxCents, r.card)), kind: r.kind || 'services', lines: r.lines };
    });
    // A payee whose payments and refunds come to nothing is left out.
    var kept = rows.filter(function (r) { return r.direct || r.card; });
    return { rows: kept, skipped: skipped, zero: rows.length - kept.length };
  }

  /* ------------------------------------------------------------------ *
   * What a book may hold
   * ------------------------------------------------------------------ */

  var DEFAULT_TITLE = 'My business';
  function cleanBook(b, today) {
    b = isObj(b) ? b : {};
    var year = Number(b.year);
    return { title: field(b.title, LIMITS.title, 'The business’s name') || DEFAULT_TITLE, year: isYear(year) ? year : defaultYear(today) };
  }
  function payeeOf(doc, pid) { return isPid(pid) && isObj(doc.payees) && own(doc.payees, pid) && isObj(doc.payees[pid]) ? doc.payees[pid] : null; }
  function pids(doc) {
    return Object.keys(isObj(doc.payees) ? doc.payees : {}).filter(function (p) { return payeeOf(doc, p); })
      .sort(function (a, b) { var x = payeeKey(doc.payees[a].name), y = payeeKey(doc.payees[b].name); return x < y ? -1 : x > y ? 1 : (a < b ? -1 : 1); });
  }
  function cleanSaid(s) {
    s = isObj(s) ? s : {};
    return {
      ent: entOf(s.ent) && s.ent !== 'unknown' ? s.ent : '', sent: Boolean(s.sent), how: optOf(HOWS, s.how) ? s.how : '',
      match: MATCHES.indexOf(s.match) >= 0 ? s.match : '', note: str(s.note), at: Number(s.at) || 0,
    };
  }
  /** What kind of business they are: your word if you gave one, else
   *  theirs. `from` says whose. */
  function effEnt(p) {
    var mine = entOf(p.ent) ? p.ent : 'unknown';
    if (mine !== 'unknown') return { ent: mine, from: 'you' };
    var said = cleanSaid(p.said);
    return said.ent ? { ent: said.ent, from: 'them' } : { ent: 'unknown', from: '' };
  }

  /* ------------------------------------------------------------------ *
   * What each side is shown
   *
   * view(doc, role, pid):
   *   'host'   the whole book, every payee's link key and the read-only
   *            link key (to show the links again);
   *   'reader' the whole book, no key of any kind;
   *   'payee'  ONE row - their own name, what the books say they were paid
   *            directly, where their W-9 stands and their own answers.
   *            Never another payee, a total, a note, or what you paid them
   *            by card.
   * Nobody is ever sent a key hash or an account tag.
   * ------------------------------------------------------------------ */

  function rowOf(p) {
    return {
      name: str(p.name), kind: kindOf(p.kind) ? p.kind : 'services', ent: entOf(p.ent) ? p.ent : 'unknown',
      direct: cents(p.direct), card: cents(p.card), w9: W9S.indexOf(p.w9) >= 0 ? p.w9 : '',
      asks: Math.max(0, Math.floor(Number(p.asks)) || 0), askedOn: cleanDay(p.askedOn), filed: Boolean(p.filed),
      note: str(p.note), said: p.said ? cleanSaid(p.said) : null, at: Number(p.at) || 0,
    };
  }
  function view(doc, role, pid) {
    var year = isYear(doc.year) ? doc.year : defaultYear('');
    var base = { id: doc.id, t: String(doc.v || 0), title: str(doc.title), year: year, host: { name: str(doc.host && doc.host.name) } };
    if (role === 'payee') {
      var p = payeeOf(doc, pid);
      if (!p) return null;
      var r = rowOf(p), e = effEnt(p), v = verdict({ kind: r.kind, ent: e.ent, direct: r.direct, card: r.card }, year);
      base.role = 'payee'; base.me = pid;
      base.p = { name: r.name, kind: r.kind, direct: r.direct, w9: r.w9, said: r.said, expect: v.is === 'form' || v.is === 'pending' ? v.form : '' };
      return base;
    }
    var host = role === 'host';
    base.role = host ? 'host' : 'reader'; base.me = ''; base.payees = {};
    pids(doc).forEach(function (id) {
      var row = rowOf(doc.payees[id]);
      if (host) row.k = isKey(doc.payees[id].k) ? doc.payees[id].k : '';
      base.payees[id] = row;
    });
    if (host) base.share = isKey(doc.share) ? doc.share : '';
    return base;
  }

  /* ------------------------------------------------------------------ *
   * Where things stand - worked out from a VIEW on every read, never
   * stored.
   *
   * A payee's `step`: 'none' (no form), 'ask' (nobody has asked for the
   * W-9), 'asked' (waiting), 'sent' (they say it is on its way - confirm
   * you have it), 'ready' (W-9 in hand: the form can be filed), 'filed'.
   * ------------------------------------------------------------------ */

  function stepOf(r, v) {
    if (!v.w9) return 'none';
    if (r.filed) return 'filed';
    return r.w9 === 'have' ? 'ready' : r.w9 === 'sent' ? 'sent' : r.w9 === 'asked' ? 'asked' : 'ask';
  }
  var STEP_WORDS = { none: 'No form', ask: 'Ask for the W-9', asked: 'W-9 asked for', sent: 'They say it’s sent', ready: 'Ready to file', filed: 'Filed' };
  function state(g, today) {
    var year = g.year, th = YEARS[year], dl = deadlines(year);
    var rows = Object.keys(g.payees || {}).map(function (pid) {
      var p = g.payees[pid], e = effEnt(p), v = verdict({ kind: p.kind, ent: e.ent, direct: p.direct, card: p.card }, year);
      var r = { pid: pid, name: p.name, kind: p.kind, ent: e.ent, entFrom: e.from, direct: p.direct, card: p.card, w9: p.w9, asks: p.asks, askedOn: p.askedOn, filed: p.filed, note: p.note, said: p.said, k: p.k || '', v: v };
      r.step = stepOf(p, v);
      r.waited = r.askedOn && cleanDay(today) ? Math.max(0, daysBetween(r.askedOn, today)) : 0;
      r.flag = Boolean(p.said && p.said.match === 'no');
      r.due = v.form === 'NEC' ? dl.nec : v.form === 'MISC' ? dl.miscPayee : '';
      return r;
    });
    var forms = rows.filter(function (r) { return r.v.w9; });
    var chase = forms.filter(function (r) { return r.step === 'ask' || r.step === 'asked' || r.step === 'sent'; });
    var order = { ask: 0, sent: 1, asked: 2 };
    chase.sort(function (a, b) { return order[a.step] - order[b.step] || b.waited - a.waited || b.v.amount - a.v.amount; });
    var first = forms.length ? (forms.some(function (r) { return r.v.form === 'NEC'; }) ? dl.nec : dl.miscPayee) : dl.nec;
    var left = cleanDay(today) ? daysBetween(today, first) : null;
    return {
      year: year, threshold: th, dl: dl, rows: rows, n: rows.length,
      forms: forms, nec: forms.filter(function (r) { return r.v.form === 'NEC'; }), misc: forms.filter(function (r) { return r.v.form === 'MISC'; }),
      chase: chase, ready: forms.filter(function (r) { return r.step === 'ready'; }), filed: forms.filter(function (r) { return r.step === 'filed'; }),
      pending: forms.filter(function (r) { return r.v.is === 'pending'; }),
      under: rows.filter(function (r) { return r.v.is === 'under'; }), askAcct: rows.filter(function (r) { return r.v.is === 'ask'; }),
      none: rows.filter(function (r) { return r.v.is === 'none'; }), flags: rows.filter(function (r) { return r.flag; }),
      report: forms.reduce(function (t, r) { return t + r.v.amount; }, 0),
      paid: rows.reduce(function (t, r) { return t + r.direct + r.card; }, 0),
      first: first, left: left, late: left !== null && left < 0, until: untilWords(today, first),
      efile: forms.length >= EFILE_AT, done: forms.length > 0 && forms.every(function (r) { return r.step === 'filed'; }),
    };
  }
  /** One line under the book's name. */
  function headWords(g, s) {
    var bits = ['Tax year ' + g.year, plural(s.n, 'payee')];
    if (s.n) bits.push(s.forms.length ? plural(s.forms.length, 'form') + ' to file' : 'no forms to file');
    if (s.forms.length && !s.done) bits.push('due ' + dayWords(s.first) + (s.until ? ' (' + s.until + ')' : ''));
    return bits.join(' · ');
  }

  /* ------------------------------------------------------------------ *
   * The words: the ask, the summary for an accountant, the CSV
   * ------------------------------------------------------------------ */

  function askText(g, p, link) {
    var first = p.name.split(' ')[0];
    return 'Hi ' + first + ' - it’s ' + g.host.name + ' at ' + g.title + '. I’m doing my ' + g.year + ' year-end tax forms and I need a W-9 from you (the one-page IRS form: irs.gov/FormW9).\n' +
      'Please send me the form itself, then tap this link to say it’s on its way. It also shows what my books say I paid you, so you can check it against yours:\n' + link + '\n' +
      'The link never asks for your tax number - please don’t put it in a message either.';
  }
  function w9Words(r) {
    return r.w9 === 'have' ? 'On file' : r.w9 === 'sent' ? 'They say sent' : r.w9 === 'asked' ? 'Asked' + (r.asks > 1 ? ' ' + r.asks + ' times' : '') : 'Not asked';
  }
  function summaryText(g, today) {
    var s = state(g, today), out = [g.title + ' - 1099s for ' + g.year, ''];
    if (!s.forms.length) out.push('No forms to file from what is listed.');
    [['NEC', s.nec, 'to the payee and the IRS by ' + dayWords(s.dl.nec, true)], ['MISC', s.misc, 'to the payee by ' + dayWords(s.dl.miscPayee, true) + '; to the IRS by ' + dayWords(s.dl.miscPaper, true) + ' on paper or ' + dayWords(s.dl.miscEfile, true) + ' e-filed']].forEach(function (f) {
      if (!f[1].length) return;
      out.push('1099-' + f[0] + ' (' + f[1].length + ') - ' + f[2]);
      f[1].forEach(function (r) { out.push('  ' + r.name + ': box ' + r.v.box + ', ' + money(r.v.amount, true) + ' - W-9: ' + w9Words(r).toLowerCase() + (r.v.is === 'pending' ? ' (business type not confirmed)' : '') + (r.filed ? ' - filed' : '')); });
      out.push('');
    });
    if (s.under.length) out.push('Under the ' + money(s.threshold) + ' line: ' + listOf(s.under.map(function (r) { return r.name + ' (' + money(r.direct) + ')'; }), 12) + '.');
    if (s.askAcct.length) out.push('Not U.S. - needs a look: ' + listOf(s.askAcct.map(function (r) { return r.name; }), 12) + '.');
    if (s.flags.length) out.push('Says the amount does not match their records: ' + listOf(s.flags.map(function (r) { return r.name; }), 12) + '.');
    out.push('Worked out from the IRS’s general rules - not tax advice.');
    return out.join('\n');
  }
  /** One cell: quoted, and never something a spreadsheet would run. */
  function cell(v) {
    var s = str(v);
    if (/^[=+\-@\t\r]/.test(s)) s = '\'' + s;
    return '"' + s.replace(/"/g, '""') + '"';
  }
  function csv(g, today) {
    var s = state(g, today);
    var rows = [['Payee', 'Paid for', 'Business type', 'Paid directly', 'Paid by card', 'Form', 'Box', 'Amount to report', 'W-9', 'Filed', 'Why', 'Note']];
    s.rows.forEach(function (r) {
      rows.push([r.name, kindOf(r.kind)[1], entOf(r.ent)[2] + (r.entFrom === 'them' ? ' (their word)' : ''), (r.direct / 100).toFixed(2), (r.card / 100).toFixed(2),
        r.v.form ? '1099-' + r.v.form : '', r.v.box, r.v.form ? (r.v.amount / 100).toFixed(2) : '', r.v.w9 ? w9Words(r) : '', r.filed && r.v.w9 ? 'Yes' : '', r.v.why, r.note]);
    });
    return rows.map(function (r) { return r.map(cell).join(','); }).join('\r\n') + '\r\n';
  }

  /* ------------------------------------------------------------------ *
   * Every change: one door.
   *
   * act(doc, action, ctx) -> {set: {<key path>: value}, del: [<key path>]}
   * - or it throws the reason (`fail`). An empty answer means "nothing to
   * do". ctx: {now, role: 'host' | 'reader' | 'payee', me: <the asking
   * payee's id, or ''>, ids: [fresh payee ids], keys: [fresh link keys]}.
   * ------------------------------------------------------------------ */

  function needPayee(doc, pid) {
    var p = payeeOf(doc, pid);
    if (!p) throw fail(404, 'That payee isn’t on the list any more.');
    return p;
  }
  function amountOf(v, label) {
    if (v === undefined || v === null || v === '') return 0;
    if (!isCents(v)) throw fail(400, label + ': type an amount from $0 to ' + money(LIMITS.maxCents) + '.');
    return v;
  }
  /** The fields of a payee the starter types. */
  function cleanPayee(a) {
    var name = payeeName(a.name);
    if (!name) throw fail(400, 'Type the payee’s name.');
    return {
      name: name, kind: kindOf(a.kind) ? a.kind : 'services', ent: entOf(a.ent) ? a.ent : 'unknown',
      direct: amountOf(a.direct, 'Paid directly'), card: amountOf(a.card, 'Paid by card'), note: field(a.note, LIMITS.note, 'The note'),
    };
  }
  function clashOf(doc, name, but) {
    var key = payeeKey(name);
    return pids(doc).filter(function (o) { return o !== but && payeeKey(doc.payees[o].name) === key; })[0] || '';
  }
  function fresh(ctx, doc, n, used) {
    var id = ctx.ids && ctx.ids[n], k = ctx.keys && ctx.keys[n];
    if (!isPid(id) || payeeOf(doc, id) || used[id] || !isKey(k)) throw fail(500, 'Try again.');
    used[id] = 1;
    return { id: id, k: k };
  }

  function act(doc, a, ctx) {
    if (!isObj(a) || typeof a.t !== 'string') throw fail(400, 'That is not something Payee can do.');
    var host = ctx.role === 'host', set = {}, del = [];
    if (HOST_ONLY.indexOf(a.t) >= 0 && !host) throw fail(403, 'Only whoever started the book can do that.');
    switch (a.t) {
      case 'add': {
        var np = cleanPayee(a);
        if (pids(doc).length >= LIMITS.payees) throw fail(409, 'This book is full: ' + LIMITS.payees + ' payees.');
        var clash = clashOf(doc, np.name, '');
        if (clash) throw fail(409, str(doc.payees[clash].name) + ' is already on the list. Open that row to change it.', { code: 'taken' });
        var f = fresh(ctx, doc, 0, {});
        np.w9 = ''; np.k = f.k; np.at = ctx.now;
        set['payees.' + f.id] = np;
        return { set: set, del: [], made: f.id };
      }
      case 'import': {
        // Rows as parseLines makes them. A payee already on the list has
        // their amounts REPLACED (paste the year again in January and
        // nothing doubles); a new one is added.
        var rows = Array.isArray(a.rows) ? a.rows : null;
        if (!rows || !rows.length) throw fail(400, 'Nothing to add - paste a list with a name and an amount on each line.');
        if (rows.length > LIMITS.payees) throw fail(400, 'That is more than ' + LIMITS.payees + ' payees at once.');
        var n = 0, used = {}, seen = {}, count = pids(doc).length, added = 0, changed = 0;
        rows.forEach(function (r) {
          r = isObj(r) ? r : {};
          var c = cleanPayee({ name: r.name, kind: r.kind, direct: r.direct, card: r.card });
          var key = payeeKey(c.name);
          if (seen[key]) throw fail(400, c.name + ' is in that list twice.');
          seen[key] = 1;
          var had = clashOf(doc, c.name, '');
          if (had) {
            var old = doc.payees[had];
            if (cents(old.direct) !== c.direct) { set['payees.' + had + '.direct'] = c.direct; changed++; }
            if (cents(old.card) !== c.card) set['payees.' + had + '.card'] = c.card;
            return;
          }
          if (++count > LIMITS.payees) throw fail(409, 'That would make more than ' + LIMITS.payees + ' payees in one book.');
          var nf = fresh(ctx, doc, n++, used);
          set['payees.' + nf.id] = { name: c.name, kind: c.kind, ent: 'unknown', direct: c.direct, card: c.card, note: '', w9: '', k: nf.k, at: ctx.now + n };
          added++;
        });
        return { set: set, del: [], added: added, changed: changed };
      }
      case 'edit': {
        var p = needPayee(doc, a.pid), e = cleanPayee(a);
        var other = clashOf(doc, e.name, a.pid);
        if (other) throw fail(409, str(doc.payees[other].name) + ' is already on the list.', { code: 'taken' });
        Object.keys(e).forEach(function (k) {
          var cur = k === 'direct' || k === 'card' ? cents(p[k]) : k === 'kind' ? (kindOf(p.kind) ? p.kind : 'services') : k === 'ent' ? (entOf(p.ent) ? p.ent : 'unknown') : str(p[k]);
          if (e[k] !== cur) set['payees.' + a.pid + '.' + k] = e[k];
        });
        break;
      }
      case 'w9': {
        var wp = needPayee(doc, a.pid);
        if (W9S.indexOf(a.to) < 0) throw fail(400, 'That is not a place a W-9 can be.');
        if ((wp.w9 || '') !== a.to) set['payees.' + a.pid + '.w9'] = a.to;
        if (a.to === '' && (wp.asks || wp.askedOn)) { del.push('payees.' + a.pid + '.asks'); del.push('payees.' + a.pid + '.askedOn'); }
        break;
      }
      case 'ask': {
        // "I have asked them" - counted, with the day, so the list can say
        // how long you have been waiting.
        var ap = needPayee(doc, a.pid), day = dayFrom(ctx.now);
        if (ap.w9 === 'have') throw fail(409, 'You already have their W-9.');
        if (cleanDay(ap.askedOn) === day && ap.asks) break;
        set['payees.' + a.pid + '.asks'] = (Math.max(0, Math.floor(Number(ap.asks)) || 0)) + 1;
        set['payees.' + a.pid + '.askedOn'] = day;
        if (!ap.w9) set['payees.' + a.pid + '.w9'] = 'asked';
        break;
      }
      case 'filed': {
        // The starter - or the accountant reading the book - ticks a form off.
        if (ctx.role !== 'host' && ctx.role !== 'reader') throw fail(403, 'Only the business or its accountant can do that.');
        var fp = needPayee(doc, a.pid), on = Boolean(a.on);
        if (on) {
          var fv = verdict({ kind: fp.kind, ent: effEnt(fp).ent, direct: fp.direct, card: fp.card }, isYear(doc.year) ? doc.year : defaultYear(''));
          if (!fv.w9) throw fail(400, 'There is no form to file for them.');
        }
        if (Boolean(fp.filed) !== on) { if (on) set['payees.' + a.pid + '.filed'] = true; else del.push('payees.' + a.pid + '.filed'); }
        break;
      }
      case 'answer': {
        // The payee, from their own link: what kind of business they are,
        // whether the W-9 is on its way, and whether the amount matches
        // their own records. Never a tax number.
        if (ctx.role !== 'payee' || !ctx.me) throw fail(403, 'Only the payee, from their own link, can do that.');
        var sp = needPayee(doc, ctx.me);
        var ent = a.ent === '' || a.ent === undefined ? '' : a.ent;
        if (ent && (!entOf(ent) || ent === 'unknown')) throw fail(400, 'Pick the kind of business from the list.');
        var next = {
          ent: ent, sent: Boolean(a.sent), how: Boolean(a.sent) && optOf(HOWS, a.how) ? a.how : '',
          match: MATCHES.indexOf(a.match) >= 0 ? a.match : '', note: field(a.note, LIMITS.note, 'Your note'),
        };
        var was = sp.said ? cleanSaid(sp.said) : null;
        if (was && was.ent === next.ent && was.sent === next.sent && was.how === next.how && was.match === next.match && was.note === next.note) break;
        next.at = ctx.now;
        set['payees.' + ctx.me + '.said'] = next;
        if (next.sent && (!sp.w9 || sp.w9 === 'asked')) set['payees.' + ctx.me + '.w9'] = 'sent';
        if (!next.sent && sp.w9 === 'sent') set['payees.' + ctx.me + '.w9'] = 'asked';
        break;
      }
      case 'remove': {
        needPayee(doc, a.pid);
        del = ['payees.' + a.pid];
        break;
      }
      case 'details': {
        var d = cleanBook(a, dayFrom(ctx.now));
        if (d.title !== doc.title) set.title = d.title;
        if (d.year !== doc.year) set.year = d.year;
        if (a.name !== undefined) {
          var nm = cleanName(a.name);
          if (!nm) throw fail(400, 'Type your first name.');
          if (!doc.host || nm !== doc.host.name) set['host.name'] = nm;
        }
        break;
      }
      case 'relink': {
        var k = ctx.keys && ctx.keys[0];
        if (!isKey(k)) throw fail(500, 'Try again.');
        set.share = k;
        break;
      }
      case 'rekey': {
        needPayee(doc, a.pid);
        var rk = ctx.keys && ctx.keys[0];
        if (!isKey(rk)) throw fail(500, 'Try again.');
        set['payees.' + a.pid + '.k'] = rk;
        break;
      }
      default: throw fail(400, 'That is not something Payee can do.');
    }
    return { set: set, del: del };
  }

  /** What `act` answered, applied to a copy. */
  function patch(doc, change) {
    var next = clone(doc);
    Object.keys(change.set || {}).forEach(function (k) { var p = k.split('.'), at = next; for (var i = 0; i < p.length - 1; i++) { if (!isObj(at[p[i]])) at[p[i]] = {}; at = at[p[i]]; } at[p[p.length - 1]] = clone(change.set[k]); });
    (change.del || []).forEach(function (k) { var p = k.split('.'), at = next; for (var i = 0; i < p.length - 1; i++) { if (!isObj(at[p[i]])) return; at = at[p[i]]; } delete at[p[p.length - 1]]; });
    return next;
  }

  return {
    LIMITS: LIMITS, YEARS: YEARS, BACKUP_RATE: BACKUP_RATE, EFILE_AT: EFILE_AT, KINDS: KINDS, ENTS: ENTS, W9S: W9S, HOWS: HOWS, MATCHES: MATCHES, HOST_ONLY: HOST_ONLY, FORMS: FORMS,
    DEFAULT_TITLE: DEFAULT_TITLE, STEP_WORDS: STEP_WORDS, NO_TIN: NO_TIN,
    fail: fail, own: own, isObj: isObj, clone: clone, optOf: optOf, kindOf: kindOf, entOf: entOf,
    str: str, line: line, esc: esc, tinLike: tinLike, refuse: refuse, field: field, cleanName: cleanName, payeeName: payeeName, payeeKey: payeeKey, plural: plural, listOf: listOf,
    isCents: isCents, parseMoney: parseMoney, money: money,
    isBookId: isBookId, isKey: isKey, isPid: isPid, newKey: newKey, newPid: newPid, payLink: payLink, readLink: readLink, parseLink: parseLink,
    cleanDay: cleanDay, dayFrom: dayFrom, daysBetween: daysBetween, dayWords: dayWords, untilWords: untilWords, expired: expired,
    roll: roll, deadlines: deadlines, isYear: isYear, defaultYear: defaultYear,
    verdict: verdict, formWords: formWords, parseLines: parseLines,
    cleanBook: cleanBook, payeeOf: payeeOf, pids: pids, cleanSaid: cleanSaid, effEnt: effEnt,
    view: view, state: state, stepOf: stepOf, headWords: headWords,
    askText: askText, w9Words: w9Words, summaryText: summaryText, cell: cell, csv: csv,
    act: act, patch: patch,
  };
});
