/* Preflight - the rules. One file, run three times: by the page (which
 * checks a payment file ON THE DEVICE - the file is never sent anywhere),
 * by the server (which only ever holds a hand-off slip: counts, totals,
 * which checks failed and the file's fingerprint) and by the tests.
 *
 * Two kinds of file:
 *   NACHA      the fixed-width ACH file a US bank takes: 94 characters a
 *              record, batches of entries, a control record that must add
 *              up for every batch and for the file
 *   pain.001   the ISO 20022 credit transfer XML (versions 03 and 09)
 *
 * No clock and no dice: "today" and a file's fingerprint are handed in.
 *
 * A FINDING is {code, line, p}: which rule, where, and a few short
 * parameters. Its sentence is written here, by `say`, on whichever device
 * shows it - so a hand-off slip can never carry a sentence somebody typed.
 *
 * Preflight never changes a file. A control total is a control: a tool
 * that quietly made the totals agree would defeat it.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.PreflightCore = factory();
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var RULESET = 1;
  var LIMITS = {
    bytes: 6 * 1024 * 1024,   // the biggest file the page will read
    lines: 60000,             // and the most records
    findings: 200,            // listed; the counts always cover every one
    batches: 120,             // batches a slip lists
    title: 60, note: 240, name: 24, who: 40,
    decisions: 12,            // answers one slip keeps
    keepDays: 30,             // a slip is deleted this long after its last change
  };

  /* ---------------- text ---------------- */

  function fail(status, message, extra) {
    var e = new Error(message); e.status = status; e.expose = true;
    if (extra) for (var k in extra) if (Object.prototype.hasOwnProperty.call(extra, k)) e[k] = extra[k];
    return e;
  }
  function str(v) { return typeof v === 'string' ? v : (typeof v === 'number' && isFinite(v) ? String(v) : ''); }
  /** One line: no markup, no control, zero-width or direction characters. */
  function line(v, max) {
    var s = str(v).replace(/<[^>]*>?/g, ' ').replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202f\u2060-\u206f\ufeff]/g, ' ').replace(/\s+/g, ' ').trim();
    return Array.from(s).slice(0, max || 80).join('').trim();
  }
  /** Why a typed note may not be kept, or ''. */
  function refuse(v) {
    var s = str(v).normalize ? str(v).normalize('NFKC') : str(v);
    if (/[<>]/.test(s)) return 'No markup.';
    if (/[^\s@]+@[^\s@]+\.[^\s@]+/.test(s)) return 'No email addresses.';
    if (/(https?:\/\/|www\.)/i.test(s)) return 'No links.';
    if (/\d(?:[\s().-]*\d){6,}/.test(s)) return 'No long numbers - never an account, routing or phone number.';
    return '';
  }
  function field(v, max, label) {
    var why = refuse(v);
    if (why) throw fail(400, label + ': ' + why);
    return line(v, max);
  }
  /** A first name: letters only. */
  function cleanName(v) {
    if (refuse(v)) return '';
    var m = /[A-Za-z\u00c0-\u024f][A-Za-z\u00c0-\u024f'’-]*/.exec(line(v, 60));
    return m ? Array.from(m[0]).slice(0, LIMITS.name).join('').replace(/['’-]+$/, '') : '';
  }
  /** A label for a file: a file name's own characters, and nothing else. */
  function cleanTitle(v) {
    return line(str(v).replace(/[^A-Za-z0-9 ._()-]/g, ' '), LIMITS.title).replace(/^[ .]+/, '');
  }
  function esc(v) {
    return str(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function plural(n, one, many) { return n + ' ' + (n === 1 ? one : (many || one + 's')); }
  function own(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }

  /* ---------------- money: canonical strings like "1250.00" ---------------- */

  /** Whole cents to "1250.00". */
  function fromCents(c) { c = Math.round(Number(c) || 0); var neg = c < 0; c = Math.abs(c); var s = Math.floor(c / 100) + '.' + ('0' + (c % 100)).slice(-2); return (neg ? '-' : '') + s; }
  var MONEY = /^\d{1,15}\.\d{2,5}$/;
  function isMoney(s) { return typeof s === 'string' && MONEY.test(s); }
  /** "1250.00" with a currency to "$1,250.00" or "EUR 1,250.00". */
  function money(s, ccy) {
    if (!isMoney(s)) return '';
    var parts = s.split('.'), whole = parts[0].replace(/^0+(?=\d)/, '').replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    var out = whole + '.' + parts[1];
    return !ccy || ccy === 'USD' ? '$' + out : ccy + ' ' + out;
  }
  /** A decimal as an XML file writes it, to 1/100000ths - or null. */
  function dec5(s) {
    var m = /^(\d{1,13})(?:\.(\d{1,5}))?$/.exec(str(s).trim());
    if (!m) return null;
    return Number(m[1]) * 100000 + Number(((m[2] || '') + '00000').slice(0, 5));
  }
  function fromDec5(v) {
    var whole = Math.floor(v / 100000), frac = ('0000' + (v % 100000)).slice(-5).replace(/0{1,3}$/, '');
    return whole + '.' + frac;
  }

  /* ---------------- days ---------------- */

  var DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  var MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  function isDay(s) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(str(s));
    if (!m) return false;
    var d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
    return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3] && +m[1] >= 1970 && +m[1] <= 2099;
  }
  function dayOf(s) { var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s); return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])); }
  function dow(s) { return dayOf(s).getUTCDay(); }
  function dayText(s) { if (!isDay(s)) return ''; var d = dayOf(s); return DOW[d.getUTCDay()] + ', ' + MON[d.getUTCMonth()] + ' ' + d.getUTCDate() + ', ' + d.getUTCFullYear(); }
  function shift(s, by) { var d = dayOf(s); d.setUTCDate(d.getUTCDate() + by); return d.toISOString().slice(0, 10); }
  /** A NACHA date, YYMMDD, as 20YY-MM-DD - or '' when it is not a day. */
  function yymmdd(s) { if (!/^\d{6}$/.test(s)) return ''; var d = '20' + s.slice(0, 2) + '-' + s.slice(2, 4) + '-' + s.slice(4, 6); return isDay(d) ? d : ''; }
  function nth(y, m, weekday, n) { var first = new Date(Date.UTC(y, m, 1)).getUTCDay(); return 1 + ((weekday - first + 7) % 7) + (n - 1) * 7; }
  function lastMon(y, m) { var d = new Date(Date.UTC(y, m + 1, 0)); return d.getUTCDate() - ((d.getUTCDay() + 6) % 7); }
  /** The Federal Reserve's holiday on this day, or ''. A holiday on a
   *  Sunday is kept on the Monday; one on a Saturday is not moved. */
  function fedHoliday(s) {
    if (!isDay(s)) return '';
    function on(iso) {
      var d = dayOf(iso), y = d.getUTCFullYear(), m = d.getUTCMonth(), dd = d.getUTCDate();
      var fixed = { '0-1': 'New Year’s Day', '5-19': 'Juneteenth', '6-4': 'Independence Day', '10-11': 'Veterans Day', '11-25': 'Christmas Day' };
      if (own(fixed, m + '-' + dd)) return fixed[m + '-' + dd];
      if (m === 0 && dd === nth(y, 0, 1, 3)) return 'Martin Luther King Jr. Day';
      if (m === 1 && dd === nth(y, 1, 1, 3)) return 'Presidents’ Day';
      if (m === 4 && dd === lastMon(y, 4)) return 'Memorial Day';
      if (m === 8 && dd === nth(y, 8, 1, 1)) return 'Labor Day';
      if (m === 9 && dd === nth(y, 9, 1, 2)) return 'Columbus Day';
      if (m === 10 && dd === nth(y, 10, 4, 4)) return 'Thanksgiving Day';
      return '';
    }
    var w = dow(s);
    if (w === 0 || w === 6) return '';
    var h = on(s);
    if (h) return h;
    if (w === 1) { var y = on(shift(s, -1)); if (y && /New Year|Juneteenth|Independence|Veterans|Christmas/.test(y)) return y + ' (observed)'; }
    return '';
  }

  /* ---------------- numbers banks check ---------------- */

  /** A nine-digit routing number whose check digit holds. */
  function routingOk(s) {
    if (!/^\d{9}$/.test(s)) return false;
    var w = [3, 7, 1], sum = 0;
    for (var i = 0; i < 9; i++) sum += Number(s[i]) * w[i % 3];
    return sum % 10 === 0;
  }
  var IBAN_LEN = { AT: 20, BE: 16, CH: 21, DE: 22, DK: 18, ES: 24, FI: 18, FR: 27, GB: 22, IE: 22, IT: 27, LU: 20, NL: 18, NO: 15, PL: 28, PT: 25, SE: 24 };
  /** '' when the IBAN holds; otherwise 'shape', 'length' or 'check'. */
  function ibanProblem(s) {
    if (!/^[A-Z]{2}\d{2}[A-Za-z0-9]{1,30}$/.test(s)) return 'shape';
    var cc = s.slice(0, 2);
    if (own(IBAN_LEN, cc) && s.length !== IBAN_LEN[cc]) return 'length';
    var t = (s.slice(4) + s.slice(0, 4)).toUpperCase(), rem = 0;
    for (var i = 0; i < t.length; i++) {
      var c = t.charCodeAt(i), v = c >= 65 ? String(c - 55) : t[i];
      for (var j = 0; j < v.length; j++) rem = (rem * 10 + Number(v[j])) % 97;
    }
    return rem === 1 ? '' : 'check';
  }
  function bicOk(s) { return /^[A-Z0-9]{4}[A-Z]{2}[A-Z0-9]{2}([A-Z0-9]{3})?$/.test(s); }

  /* ---------------- the rules: every check Preflight makes ----------------
   * sev: 'error' (a bank will refuse the file, or money goes wrong) or
   * 'warn' (look at it before you send). `say(p)` writes the sentence from
   * the finding's parameters; `t` is the rule in a line, for the Rules tab.
   */
  function L(n) { return 'Line ' + n; }
  var RULES = {
    /* the file as a whole */
    'empty': { k: 'both', sev: 'error', t: 'The file has something in it', say: function () { return 'The file is empty.'; } },
    'bom': { k: 'nacha', sev: 'error', t: 'No invisible byte-order mark at the start', say: function () { return 'The file starts with an invisible byte-order mark, which Excel and Notepad add when they save as “Unicode”. A bank reads it as a wrong first character. Save the file as plain text (ANSI or ASCII).'; } },
    'blank-line': { k: 'nacha', sev: 'error', t: 'No blank lines between records', say: function (p) { return L(p[0]) + ' is blank. Every line of an ACH file is a record.'; } },
    'length': { k: 'nacha', sev: 'error', t: 'Every record is exactly 94 characters', say: function (p) { return L(p[0]) + ' is ' + p[1] + ' characters long; every record is exactly 94.' + (p[1] < 94 ? ' An editor may have trimmed the spaces off its end.' : ''); } },
    'charset': { k: 'nacha', sev: 'error', t: 'Only plain letters, numbers, spaces and keyboard punctuation', say: function (p) { return L(p[0]) + ' has a character banks do not accept at position ' + p[1] + ' (' + p[2] + '). Accents, curly quotes and tabs all count - use plain letters, numbers and spaces.'; } },
    'lowercase': { k: 'nacha', sev: 'warn', t: 'Upper-case letters (some banks refuse lower case)', say: function (p) { return plural(p[1], 'record has', 'records have') + ' lower-case letters, the first on line ' + p[0] + '. Some banks refuse them; upper case is always safe.'; } },
    'unknown-record': { k: 'nacha', sev: 'error', t: 'Every record is one of the six kinds (1, 5, 6, 7, 8, 9)', say: function (p) { return L(p[0]) + ' begins with “' + p[1] + '”. A record begins with 1, 5, 6, 7, 8 or 9.'; } },
    'first-record': { k: 'nacha', sev: 'error', t: 'The file starts with one file header', say: function (p) { return 'The file must start with a file header (a record beginning with 1). Line 1 begins with “' + p[1] + '”.'; } },
    'second-header': { k: 'nacha', sev: 'error', t: 'Only one file header', say: function (p) { return L(p[0]) + ' is a second file header. Two files may have been joined together; a bank takes one file at a time.'; } },
    'header-const': { k: 'nacha', sev: 'error', t: 'The header’s fixed values: priority 01, record size 094, blocking factor 10, format 1', say: function (p) { return 'The file header’s ' + p[1] + ' must be “' + p[2] + '”; it is “' + p[3] + '”.'; } },
    'dest-routing': { k: 'nacha', sev: 'warn', t: 'The destination is a real routing number', say: function () { return 'The file header’s destination (positions 4-13) is not a space and a nine-digit routing number whose check digit holds. Check it against what your bank gave you.'; } },
    'file-date': { k: 'nacha', sev: 'error', t: 'The creation date is a real date', say: function (p) { return 'The file’s creation date (“' + p[1] + '”) is not a real date written YYMMDD.'; } },
    'file-id': { k: 'nacha', sev: 'error', t: 'The file ID modifier is a letter or a digit', say: function () { return 'The file ID modifier (position 34) must be an upper-case letter or a digit.'; } },
    'no-batches': { k: 'nacha', sev: 'error', t: 'At least one batch', say: function () { return 'There is no batch in this file, so it pays nobody.'; } },
    /* a batch */
    'batch-open': { k: 'nacha', sev: 'error', t: 'Every batch is closed by its control record', say: function (p) { return 'Batch ' + p[1] + ' is never closed: ' + (p[0] ? 'line ' + p[0] + ' starts something else' : 'the file ends') + ' before its control record (a record beginning with 8).'; } },
    'outside-batch': { k: 'nacha', sev: 'error', t: 'Every payment sits inside a batch', say: function (p) { return L(p[0]) + ' is ' + p[1] + ' outside any batch. It needs a batch header (a record beginning with 5) above it.'; } },
    'service-class': { k: 'nacha', sev: 'error', t: 'The service class is 200, 220 or 225', say: function (p) { return L(p[0]) + ': the service class is “' + p[1] + '”. It must be 200 (credits and debits), 220 (credits only) or 225 (debits only).'; } },
    'sec-code': { k: 'nacha', sev: 'warn', t: 'A known entry class (PPD, CCD, CTX, WEB, TEL …)', say: function (p) { return L(p[0]) + ': “' + p[1] + '” is not an entry class Preflight knows. Check it against your bank’s list.'; } },
    'batch-blank': { k: 'nacha', sev: 'error', t: 'A batch names its company, its ID and what the payment is', say: function (p) { return L(p[0]) + ': the batch header’s ' + p[1] + ' is blank.'; } },
    'effective-date': { k: 'nacha', sev: 'error', t: 'The effective date is a real date', say: function (p) { return L(p[0]) + ': the effective date (“' + p[1] + '”) is not a real date written YYMMDD.'; } },
    'effective-past': { k: 'nacha', sev: 'warn', t: 'The effective date has not already passed', say: function (p) { return L(p[0]) + ': batch ' + p[1] + ' is dated ' + dayText(p[2]) + ', which has already passed. A bank will settle it on its next banking day, or refuse it.'; } },
    'effective-weekend': { k: 'nacha', sev: 'warn', t: 'The effective date is a banking day, not a weekend', say: function (p) { return L(p[0]) + ': batch ' + p[1] + ' is dated ' + dayText(p[2]) + ', a weekend. It will settle on the next banking day.'; } },
    'effective-holiday': { k: 'nacha', sev: 'warn', t: 'The effective date is not a Federal Reserve holiday', say: function (p) { return L(p[0]) + ': batch ' + p[1] + ' is dated ' + dayText(p[2]) + ', which is ' + p[3] + ' - the Federal Reserve is closed. It will settle on the next banking day.'; } },
    'odfi': { k: 'nacha', sev: 'error', t: 'The originating bank’s ID is eight digits', say: function (p) { return L(p[0]) + ': the originating bank’s ID (positions 80-87) must be eight digits.'; } },
    'batch-order': { k: 'nacha', sev: 'warn', t: 'Batch numbers go up', say: function (p) { return L(p[0]) + ': batch number ' + p[1] + ' does not follow ' + p[2] + '. Batch numbers should go up through the file.'; } },
    'batch-empty': { k: 'nacha', sev: 'error', t: 'A batch has at least one payment', say: function (p) { return 'Batch ' + p[1] + ' (line ' + p[0] + ') has no payments in it.'; } },
    /* a payment */
    'tran-code': { k: 'nacha', sev: 'error', t: 'A known transaction code (22 checking credit, 27 checking debit, 32, 37 …)', say: function (p) { return L(p[0]) + ': “' + p[1] + '” is not a transaction code.'; } },
    'routing': { k: 'nacha', sev: 'error', t: 'Every receiving routing number passes its check digit', say: function (p) { return L(p[0]) + ': the receiving bank’s routing number fails its check digit, so one of its nine digits is wrong. This payment would come back.'; } },
    'not-numeric': { k: 'nacha', sev: 'error', t: 'Number fields hold digits only, zero-filled', say: function (p) { return L(p[0]) + ': the ' + p[1] + ' (positions ' + p[2] + '-' + p[3] + ') must be all digits, filled with zeros from the left.'; } },
    'account-blank': { k: 'nacha', sev: 'error', t: 'Every payment has an account number', say: function (p) { return L(p[0]) + ': the account number is blank.'; } },
    'name-blank': { k: 'nacha', sev: 'error', t: 'Every payment names who it is for', say: function (p) { return L(p[0]) + ': the receiver’s name is blank.'; } },
    'zero-amount': { k: 'nacha', sev: 'warn', t: 'A payment is for more than $0.00', say: function (p) { return L(p[0]) + ' is a payment of $0.00. If it is meant as a test (a prenote), its transaction code should say so.'; } },
    'prenote-amount': { k: 'nacha', sev: 'error', t: 'A prenote or zero-dollar entry carries no money', say: function (p) { return L(p[0]) + ': transaction code ' + p[1] + ' is a no-money entry, but the amount is ' + money(p[2]) + '.'; } },
    'class-mismatch': { k: 'nacha', sev: 'error', t: 'A credits-only batch holds no debits (and the reverse)', say: function (p) { return L(p[0]) + ' is a ' + p[1] + ', but its batch is marked ' + p[2] + ' only (service class ' + p[3] + ').'; } },
    'trace-odfi': { k: 'nacha', sev: 'warn', t: 'A trace number starts with the originating bank’s ID', say: function (p) { return L(p[0]) + ': the trace number does not start with the batch’s originating bank ID.'; } },
    'trace-order': { k: 'nacha', sev: 'warn', t: 'Trace numbers go up within a batch', say: function (p) { return L(p[0]) + ': the trace number does not go up from the payment before it. A repeated trace number can make a bank treat a payment as a duplicate.'; } },
    'addenda-flag': { k: 'nacha', sev: 'error', t: 'The addenda marker is 0 or 1', say: function (p) { return L(p[0]) + ': the addenda marker (position 79) must be 0 or 1.'; } },
    'addenda-missing': { k: 'nacha', sev: 'error', t: 'A payment that says it has an addenda record has one', say: function (p) { return L(p[0]) + ' says an addenda record follows (position 79 is 1), but none does.'; } },
    'addenda-orphan': { k: 'nacha', sev: 'error', t: 'An addenda record follows a payment that announces it', say: function (p) { return L(p[0]) + ' is an addenda record, but the payment above it does not announce one (its position 79 is 0).'; } },
    'addenda-type': { k: 'nacha', sev: 'error', t: 'A known addenda type (05 for payment details)', say: function (p) { return L(p[0]) + ': “' + p[1] + '” is not an addenda type.'; } },
    'addenda-seq': { k: 'nacha', sev: 'error', t: 'Addenda records are numbered 1, 2, 3 …', say: function (p) { return L(p[0]) + ': this addenda record should be number ' + p[1] + ' for its payment (positions 84-87).'; } },
    'addenda-entry': { k: 'nacha', sev: 'error', t: 'An addenda record points at its own payment', say: function (p) { return L(p[0]) + ': positions 88-94 must repeat the last seven digits of its payment’s trace number.'; } },
    'addenda-many': { k: 'nacha', sev: 'error', t: 'PPD, CCD and WEB payments carry at most one addenda record', say: function (p) { return L(p[0]) + ': a ' + p[1] + ' payment may carry one addenda record; this is a second.'; } },
    'duplicate': { k: 'both', sev: 'warn', t: 'No two payments of the same amount to the same account', say: function (p) { return 'Lines ' + p[1] + ' and ' + p[0] + ' pay the same account the same amount (' + money(p[2], p[3]) + '). If that is two real payments, fine; if not, somebody is paid twice.'; } },
    /* the controls */
    'batch-count': { k: 'nacha', sev: 'error', t: 'A batch’s control counts its entries and addenda', say: function (p) { return L(p[0]) + ': batch ' + p[1] + '’s control record counts ' + plural(p[2], 'entry and addenda record', 'entries and addenda records') + '; the batch holds ' + p[3] + '.'; } },
    'batch-hash': { k: 'nacha', sev: 'error', t: 'A batch’s entry hash is the sum of its routing numbers', say: function (p) { return L(p[0]) + ': batch ' + p[1] + '’s entry hash is ' + p[2] + '; its routing numbers add to ' + p[3] + '. A payment was added, removed or re-routed after the totals were made.'; } },
    'batch-debit': { k: 'nacha', sev: 'error', t: 'A batch’s debit total is the sum of its debits', say: function (p) { return L(p[0]) + ': batch ' + p[1] + '’s control record says ' + money(p[2]) + ' in debits; its entries add to ' + money(p[3]) + '.'; } },
    'batch-credit': { k: 'nacha', sev: 'error', t: 'A batch’s credit total is the sum of its credits', say: function (p) { return L(p[0]) + ': batch ' + p[1] + '’s control record says ' + money(p[2]) + ' in credits; its entries add to ' + money(p[3]) + '.'; } },
    'batch-match': { k: 'nacha', sev: 'error', t: 'A batch’s control repeats its header’s class, company, bank and number', say: function (p) { return L(p[0]) + ': batch ' + p[1] + '’s control record has a different ' + p[2] + ' from its header.'; } },
    'file-control-missing': { k: 'nacha', sev: 'error', t: 'The file ends with its control record', say: function () { return 'The file has no file control record (a record beginning with 9 that carries the totals). It may have been cut short.'; } },
    'after-control': { k: 'nacha', sev: 'error', t: 'Nothing but padding after the file control', say: function (p) { return L(p[0]) + ' comes after the file control record. Only padding (lines of 9s) may follow it.'; } },
    'file-batches': { k: 'nacha', sev: 'error', t: 'The file control counts the batches', say: function (p) { return 'The file control record counts ' + plural(p[2], 'batch', 'batches') + '; the file holds ' + p[3] + '.'; } },
    'file-blocks': { k: 'nacha', sev: 'error', t: 'The block count is the number of ten-record blocks', say: function (p) { return 'The file control record’s block count is ' + p[2] + '; with ' + plural(p[1], 'record') + ' it should be ' + p[3] + '.'; } },
    'file-count': { k: 'nacha', sev: 'error', t: 'The file control counts every entry and addenda', say: function (p) { return 'The file control record counts ' + plural(p[2], 'entry and addenda record', 'entries and addenda records') + '; the file holds ' + p[3] + '.'; } },
    'file-hash': { k: 'nacha', sev: 'error', t: 'The file’s entry hash is the sum of every routing number', say: function (p) { return 'The file control record’s entry hash is ' + p[2] + '; the routing numbers in the file add to ' + p[3] + '.'; } },
    'file-debit': { k: 'nacha', sev: 'error', t: 'The file’s debit total is the sum of every debit', say: function (p) { return 'The file control record says ' + money(p[2]) + ' in debits; the entries add to ' + money(p[3]) + '.'; } },
    'file-credit': { k: 'nacha', sev: 'error', t: 'The file’s credit total is the sum of every credit', say: function (p) { return 'The file control record says ' + money(p[2]) + ' in credits; the entries add to ' + money(p[3]) + '.'; } },
    'padding': { k: 'nacha', sev: 'warn', t: 'The file is padded with lines of 9s to a multiple of ten records', say: function (p) { return 'The file has ' + plural(p[1], 'record') + ', which is not a multiple of ten. Most banks want it padded to ' + p[2] + ' with lines of 9s.'; } },
    /* pain.001 */
    'x-malformed': { k: 'pain', sev: 'error', t: 'The XML is well formed: every tag opened is closed', say: function (p) { return 'The XML breaks at line ' + p[0] + ': ' + (p[1] === 'close' ? 'a closing tag does not match the tag it should close' : p[1] === 'open' ? 'a tag is opened and never closed' : p[1] === 'doctype' ? 'it has a DOCTYPE, which a payment file may not carry' : 'it cannot be read from there') + '. Nothing after it was checked.'; } },
    'x-root': { k: 'pain', sev: 'error', t: 'It is a customer credit transfer (pain.001)', say: function () { return 'This is not a pain.001 credit transfer: it has no Document > CstmrCdtTrfInitn.'; } },
    'x-version': { k: 'pain', sev: 'warn', t: 'A version Preflight knows (pain.001.001.03 or .09)', say: function (p) { return 'This file says it is version ' + p[1] + '. Preflight knows 03 and 09; it checked what the versions share.'; } },
    'x-missing': { k: 'pain', sev: 'error', t: 'The parts every bank needs are there (IDs, dates, the payer, an account)', say: function (p) { return L(p[0]) + ': ' + p[1] + ' has no ' + p[2] + '.'; } },
    'x-too-long': { k: 'pain', sev: 'error', t: 'IDs are 35 characters at most, names and remittance text 140', say: function (p) { return L(p[0]) + ': ' + p[1] + ' is ' + p[2] + ' characters long; it may be ' + p[3] + ' at most.'; } },
    'x-datetime': { k: 'pain', sev: 'error', t: 'The creation time is a real date and time', say: function (p) { return L(p[0]) + ': the creation time is not a date and time like 2026-12-09T10:30:00.'; } },
    'x-count': { k: 'pain', sev: 'error', t: 'NbOfTxs counts the payments (for the file and for each block)', say: function (p) { return L(p[0]) + ': ' + p[1] + ' says ' + plural(p[2], 'payment') + '; there ' + (p[3] === 1 ? 'is' : 'are') + ' ' + p[3] + '.'; } },
    'x-sum': { k: 'pain', sev: 'error', t: 'CtrlSum is the sum of the payments (for the file and for each block)', say: function (p) { return L(p[0]) + ': ' + p[1] + ' says the payments add to ' + p[2] + '; they add to ' + p[3] + '.'; } },
    'x-method': { k: 'pain', sev: 'error', t: 'The payment method is TRF, CHK or TRA', say: function (p) { return L(p[0]) + ': the payment method is “' + p[1] + '”. It must be TRF, CHK or TRA.'; } },
    'x-date': { k: 'pain', sev: 'error', t: 'The requested execution date is a real date', say: function (p) { return L(p[0]) + ': the requested execution date is not a real date like 2026-12-10.'; } },
    'x-date-past': { k: 'pain', sev: 'warn', t: 'The requested execution date has not already passed', say: function (p) { return L(p[0]) + ': block ' + p[1] + ' asks to be paid on ' + dayText(p[2]) + ', which has already passed.'; } },
    'x-date-weekend': { k: 'pain', sev: 'warn', t: 'The requested execution date is not a weekend', say: function (p) { return L(p[0]) + ': block ' + p[1] + ' asks to be paid on ' + dayText(p[2]) + ', a weekend. A bank will move it to a banking day.'; } },
    'x-iban': { k: 'pain', sev: 'error', t: 'Every IBAN has the right length for its country and passes its check digits', say: function (p) { return L(p[0]) + ': the ' + p[1] + ' IBAN ' + (p[2] === 'length' ? 'is the wrong length for its country' : p[2] === 'check' ? 'fails its check digits, so a character is wrong' : 'is not shaped like an IBAN (no spaces, country letters first)') + '.'; } },
    'x-bic': { k: 'pain', sev: 'error', t: 'Every BIC is 8 or 11 characters, shaped like one', say: function (p) { return L(p[0]) + ': the ' + p[1] + ' BIC is not shaped like one (8 or 11 letters and digits).'; } },
    'x-amount': { k: 'pain', sev: 'error', t: 'Every amount is a plain number above zero, with a three-letter currency', say: function (p) { return L(p[0]) + ': ' + (p[1] === 'ccy' ? 'the amount’s currency must be three capital letters, like EUR' : p[1] === 'zero' ? 'the amount is zero' : 'the amount is not a plain number like 1250.00 (no commas, no signs, five decimals at most)') + '.'; } },
    'x-decimals': { k: 'pain', sev: 'warn', t: 'Amounts carry no more decimals than the currency has', say: function (p) { return L(p[0]) + ': the amount has ' + p[1] + ' decimals, more than ' + p[2] + ' uses. A bank may refuse it or round it.'; } },
    'x-dup-id': { k: 'pain', sev: 'warn', t: 'No two payments share an end-to-end ID', say: function (p) { return 'Lines ' + p[1] + ' and ' + p[0] + ' carry the same end-to-end ID. A bank may treat the second as a duplicate.'; } },
    'x-chars': { k: 'pain', sev: 'warn', t: 'Names and remittance text keep to letters banks pass on unchanged', say: function (p) { return plural(p[1], 'name or remittance line has', 'names or remittance lines have') + ' characters outside the basic Latin set (the first on line ' + p[0] + '). Many banks replace or refuse them.'; } },
    'x-empty': { k: 'pain', sev: 'error', t: 'At least one payment', say: function () { return 'There is no payment in this file.'; } },
  };
  function ruleOf(code) { return own(RULES, code) ? RULES[code] : null; }
  function sevOf(code) { var r = ruleOf(code); return r ? r.sev : 'warn'; }
  /** The sentence for a finding - from its code and parameters alone. */
  function say(f) {
    var r = f && ruleOf(f.code);
    if (!r) return 'Something Preflight on this device does not know how to describe. Reload the page.';
    try { return r.say([f.line].concat(f.p || [])); } catch (e) { return r.t + '.'; }
  }
  /** Every rule, in the order above, for the Rules tab. */
  function ruleList() {
    return Object.keys(RULES).map(function (code) { var r = RULES[code]; return { code: code, k: r.k, sev: r.sev, t: r.t }; });
  }

  /* ---------------- NACHA ---------------- */

  var SEC = ['ACK', 'ADV', 'ARC', 'ATX', 'BOC', 'CCD', 'CIE', 'COR', 'CTX', 'DNE', 'ENR', 'IAT', 'MTE', 'POP', 'POS', 'PPD', 'RCK', 'SHR', 'TEL', 'TRC', 'TRX', 'WEB', 'XCK'];
  var TRAN = {};
  ['21', '22', '23', '24', '26', '27', '28', '29', '31', '32', '33', '34', '36', '37', '38', '39', '41', '42', '43', '44', '46', '47', '48', '49', '51', '52', '53', '54', '55', '56'].forEach(function (c) { TRAN[c] = 1; });
  var ADDENDA = { '02': 1, '05': 1, '10': 1, '11': 1, '12': 1, '13': 1, '14': 1, '15': 1, '16': 1, '17': 1, '18': 1, '98': 1, '99': 1 };
  function isDebit(code) { return Number(code[1]) >= 5; }
  function isNoMoney(code) { return /[3489]$/.test(code) && code !== '55'; }
  function isPrenote(code) { return /[38]$/.test(code); }

  /** The file as records: a file with no line breaks is cut every 94. */
  function splitRecords(text) {
    var t = str(text);
    if (t.charCodeAt(0) === 0xFEFF) t = t.slice(1);
    if (!/[\r\n]/.test(t) && t.length > 94 && t.length % 94 === 0) { var out = []; for (var i = 0; i < t.length; i += 94) out.push(t.slice(i, i + 94)); return out; }
    var lines = t.split(/\r\n|\n|\r/);
    while (lines.length && lines[lines.length - 1] === '') lines.pop();
    return lines;
  }

  function checkNacha(text, opt) {
    var today = opt && isDay(opt.today) ? opt.today : '';
    var all = [], total = { error: 0, warn: 0 };
    function add(code, ln, p, a, b) {
      total[sevOf(code)]++;
      if (all.length < LIMITS.findings) { var f = { code: code, line: ln || 0, p: p || [] }; if (a) { f.a = a; f.b = b || a; } all.push(f); }
    }
    var raw = str(text);
    if (raw.charCodeAt(0) === 0xFEFF) add('bom', 1);
    var lines = splitRecords(raw);
    if (lines.length > LIMITS.lines) throw fail(413, 'That file has more than ' + LIMITS.lines.toLocaleString('en-US') + ' records, which is more than Preflight reads.');
    var file = { batches: 0, entries: 0, addenda: 0, debit: 0, credit: 0, hash: 0 };
    var batches = [], dates = {};
    if (!lines.length || !raw.trim()) { add('empty', 0); return finish(); }

    var seenHeader = false, seenControl = false, cur = null, last = null, lower = 0, lowerAt = 0, lastBatchNo = -1, controlLine = 0;
    var dupSeen = {}, dups = 0;

    function numField(rec, a, b, ln, label) {
      var s = rec.slice(a - 1, b);
      if (!/^\d+$/.test(s)) { add('not-numeric', ln, [label, a, b], a, b); return null; }
      return Number(s);
    }
    function closeEntry() {
      if (last && last.flag === '1' && last.got === 0) add('addenda-missing', last.line, [], 79);
      last = null;
    }
    function closeBatchUnfinished(ln) { closeEntry(); add('batch-open', ln, [cur.n]); pushBatch(); cur = null; }
    function pushBatch() {
      if (batches.length < LIMITS.batches) batches.push({ n: cur.n, name: line(cur.name, 40), sec: line(cur.sec, 3), desc: line(cur.desc, 20), date: cur.date, entries: cur.entries, out: fromCents(cur.credit), 'in': fromCents(cur.debit), ccy: 'USD' });
      file.batches++;
    }

    for (var i = 0; i < lines.length; i++) {
      var ln = i + 1, rec = lines[i];
      if (rec === '' || /^\s+$/.test(rec)) { add('blank-line', ln); continue; }
      if (rec.length !== 94) add('length', ln, [rec.length]);
      var bad = /[^\x20-\x7e]/.exec(rec);
      if (bad) add('charset', ln, [bad.index + 1, 'U+' + ('000' + rec.charCodeAt(bad.index).toString(16).toUpperCase()).slice(-4)], bad.index + 1);
      if (/[a-z]/.test(rec)) { lower++; if (!lowerAt) lowerAt = ln; }
      if (rec.length < 94) rec += new Array(95 - rec.length).join(' ');
      var type = rec[0];

      if (seenControl) {
        if (!/^9+$/.test(rec.slice(0, 94))) add('after-control', ln);
        continue;
      }
      if (i === 0 && type !== '1') add('first-record', 1, [type]);

      if (type === '1') {
        if (seenHeader) { add('second-header', ln); continue; }
        seenHeader = true;
        [['priority code (positions 2-3)', 2, 3, '01'], ['record size (positions 35-37)', 35, 37, '094'], ['blocking factor (positions 38-39)', 38, 39, '10'], ['format code (position 40)', 40, 40, '1']].forEach(function (c) {
          var v = rec.slice(c[1] - 1, c[2]);
          if (v !== c[3]) add('header-const', ln, [c[0], c[3], line(v, 3)], c[1], c[2]);
        });
        if (!(rec[3] === ' ' && routingOk(rec.slice(4, 13)))) add('dest-routing', ln, [], 4, 13);
        if (!yymmdd(rec.slice(23, 29))) add('file-date', ln, [line(rec.slice(23, 29), 6)], 24, 29);
        if (!/^[A-Z0-9]$/.test(rec[33])) add('file-id', ln, [], 34);
        file.created = yymmdd(rec.slice(23, 29));
        file.origin = line(rec.slice(63, 86), 23);
        file.dest = line(rec.slice(40, 63), 23);
      } else if (type === '5') {
        if (cur) closeBatchUnfinished(ln);
        var svc = rec.slice(1, 4), eff = yymmdd(rec.slice(69, 75));
        var bn = /^\d{7}$/.test(rec.slice(87, 94)) ? Number(rec.slice(87, 94)) : null;
        cur = { line: ln, n: bn === null ? file.batches + 1 : bn, svc: svc, name: rec.slice(4, 20), id: rec.slice(40, 50), sec: rec.slice(50, 53), desc: rec.slice(53, 63), date: eff, odfi: rec.slice(79, 87), num: rec.slice(87, 94), entries: 0, addenda: 0, debit: 0, credit: 0, hash: 0, trace: -1 };
        if (svc !== '200' && svc !== '220' && svc !== '225') add('service-class', ln, [line(svc, 3)], 2, 4);
        if (SEC.indexOf(cur.sec) < 0) add('sec-code', ln, [line(cur.sec, 3)], 51, 53);
        if (!cur.name.trim()) add('batch-blank', ln, ['company name (positions 5-20)'], 5, 20);
        if (!cur.id.trim()) add('batch-blank', ln, ['company ID (positions 41-50)'], 41, 50);
        if (!cur.desc.trim()) add('batch-blank', ln, ['entry description (positions 54-63)'], 54, 63);
        if (!eff) add('effective-date', ln, [line(rec.slice(69, 75), 6)], 70, 75);
        else {
          dates[eff] = 1;
          if (today && eff < today) add('effective-past', ln, [cur.n, eff], 70, 75);
          else if (dow(eff) === 0 || dow(eff) === 6) add('effective-weekend', ln, [cur.n, eff], 70, 75);
          else if (fedHoliday(eff)) add('effective-holiday', ln, [cur.n, eff, fedHoliday(eff)], 70, 75);
        }
        if (!/^\d{8}$/.test(cur.odfi)) add('odfi', ln, [], 80, 87);
        if (bn === null) add('not-numeric', ln, ['batch number', 88, 94], 88, 94);
        else { if (bn <= lastBatchNo) add('batch-order', ln, [bn, lastBatchNo], 88, 94); lastBatchNo = bn; }
      } else if (type === '6') {
        closeEntry();
        if (!cur) { add('outside-batch', ln, ['a payment']); continue; }
        var tc = rec.slice(1, 3), known = own(TRAN, tc);
        if (!known) add('tran-code', ln, [line(tc, 2)], 2, 3);
        var rt = rec.slice(3, 12), rdfi = null;
        if (!/^\d{9}$/.test(rt)) add('not-numeric', ln, ['receiving routing number', 4, 12], 4, 12);
        else { rdfi = Number(rt.slice(0, 8)); if (!routingOk(rt)) add('routing', ln, [], 4, 12); }
        var amt = numField(rec, 30, 39, ln, 'amount');
        var acct = rec.slice(12, 29).trim();
        if (!acct) add('account-blank', ln, [], 13, 29);
        if (cur.sec !== 'IAT' && !rec.slice(54, 76).trim()) add('name-blank', ln, [], 55, 76);
        var debit = known ? isDebit(tc) : false;
        if (known && amt !== null) {
          if (isNoMoney(tc)) { if (amt !== 0) add('prenote-amount', ln, [tc, fromCents(amt)], 30, 39); }
          else if (amt === 0) add('zero-amount', ln, [], 30, 39);
        }
        if (known && !isPrenote(tc) && ((cur.svc === '220' && debit) || (cur.svc === '225' && !debit))) add('class-mismatch', ln, [debit ? 'debit' : 'credit', cur.svc === '220' ? 'credits' : 'debits', cur.svc], 2, 3);
        var flag = rec[78];
        if (flag !== '0' && flag !== '1') add('addenda-flag', ln, [], 79);
        var trace = rec.slice(79, 94);
        if (!/^\d{15}$/.test(trace)) add('not-numeric', ln, ['trace number', 80, 94], 80, 94);
        else {
          if (/^\d{8}$/.test(cur.odfi) && trace.slice(0, 8) !== cur.odfi) add('trace-odfi', ln, [], 80, 87);
          var seq = Number(trace.slice(8));
          if (seq <= cur.trace && trace.slice(0, 8) === cur.odfi) add('trace-order', ln, [], 88, 94);
          cur.trace = seq;
        }
        cur.entries++; file.entries++;
        if (rdfi !== null) { cur.hash += rdfi; file.hash += rdfi; }
        if (amt !== null) { if (debit) { cur.debit += amt; file.debit += amt; } else { cur.credit += amt; file.credit += amt; } }
        if (amt && acct && rdfi !== null && dups < 20) {
          var key = cur.line + '|' + tc + '|' + rt + '|' + acct + '|' + amt;
          if (own(dupSeen, key)) { add('duplicate', ln, [dupSeen[key], fromCents(amt), 'USD']); dups++; } else dupSeen[key] = ln;
        }
        last = { line: ln, flag: flag, got: 0, seq: trace.slice(8), sec: cur.sec };
      } else if (type === '7') {
        if (!cur) { add('outside-batch', ln, ['an addenda record']); continue; }
        cur.addenda++; file.addenda++;
        var at = rec.slice(1, 3);
        if (!own(ADDENDA, at)) add('addenda-type', ln, [line(at, 2)], 2, 3);
        if (!last || last.flag !== '1') { add('addenda-orphan', ln); continue; }
        last.got++;
        if (last.got > 1 && (last.sec === 'PPD' || last.sec === 'CCD' || last.sec === 'WEB')) add('addenda-many', ln, [last.sec]);
        if (last.sec !== 'IAT') {
          if (Number(rec.slice(83, 87)) !== last.got || !/^\d{4}$/.test(rec.slice(83, 87))) add('addenda-seq', ln, [last.got], 84, 87);
          if (rec.slice(87, 94) !== last.seq) add('addenda-entry', ln, [], 88, 94);
        }
      } else if (type === '8') {
        closeEntry();
        if (!cur) { add('outside-batch', ln, ['a batch control record']); continue; }
        if (!cur.entries) add('batch-empty', cur.line, [cur.n]);
        var cnt = numField(rec, 5, 10, ln, 'entry and addenda count');
        var hash = numField(rec, 11, 20, ln, 'entry hash');
        var bd = numField(rec, 21, 32, ln, 'debit total');
        var bc = numField(rec, 33, 44, ln, 'credit total');
        var have = cur.entries + cur.addenda, wantHash = cur.hash % 10000000000;
        if (cnt !== null && cnt !== have) add('batch-count', ln, [cur.n, cnt, have], 5, 10);
        if (hash !== null && hash !== wantHash) add('batch-hash', ln, [cur.n, ('000000000' + hash).slice(-10), ('000000000' + wantHash).slice(-10)], 11, 20);
        if (bd !== null && bd !== cur.debit) add('batch-debit', ln, [cur.n, fromCents(bd), fromCents(cur.debit)], 21, 32);
        if (bc !== null && bc !== cur.credit) add('batch-credit', ln, [cur.n, fromCents(bc), fromCents(cur.credit)], 33, 44);
        if (rec.slice(1, 4) !== cur.svc) add('batch-match', ln, [cur.n, 'service class'], 2, 4);
        if (rec.slice(44, 54) !== cur.id) add('batch-match', ln, [cur.n, 'company ID'], 45, 54);
        if (rec.slice(79, 87) !== cur.odfi) add('batch-match', ln, [cur.n, 'originating bank ID'], 80, 87);
        if (rec.slice(87, 94) !== cur.num) add('batch-match', ln, [cur.n, 'batch number'], 88, 94);
        pushBatch(); cur = null;
      } else if (type === '9') {
        if (/^9+$/.test(rec.slice(0, 94))) {
          // Padding before any file control: the control is missing; said below.
          continue;
        }
        if (cur) closeBatchUnfinished(ln);
        seenControl = true; controlLine = ln;
        var fb = numField(rec, 2, 7, ln, 'batch count');
        var blocks = numField(rec, 8, 13, ln, 'block count');
        var fc = numField(rec, 14, 21, ln, 'entry and addenda count');
        var fh = numField(rec, 22, 31, ln, 'entry hash');
        var fd = numField(rec, 32, 43, ln, 'debit total');
        var fcr = numField(rec, 44, 55, ln, 'credit total');
        var fhave = file.entries + file.addenda, fwant = file.hash % 10000000000, wantBlocks = Math.ceil(lines.length / 10);
        if (fb !== null && fb !== file.batches) add('file-batches', ln, [0, fb, file.batches], 2, 7);
        if (blocks !== null && blocks !== wantBlocks) add('file-blocks', ln, [lines.length, blocks, wantBlocks], 8, 13);
        if (fc !== null && fc !== fhave) add('file-count', ln, [0, fc, fhave], 14, 21);
        if (fh !== null && fh !== fwant) add('file-hash', ln, [0, ('000000000' + fh).slice(-10), ('000000000' + fwant).slice(-10)], 22, 31);
        if (fd !== null && fd !== file.debit) add('file-debit', ln, [0, fromCents(fd), fromCents(file.debit)], 32, 43);
        if (fcr !== null && fcr !== file.credit) add('file-credit', ln, [0, fromCents(fcr), fromCents(file.credit)], 44, 55);
      } else {
        closeEntry();
        add('unknown-record', ln, [line(type, 1) || '?'], 1);
      }
    }
    if (cur) closeBatchUnfinished(0);
    if (!seenControl) add('file-control-missing', 0);
    if (seenHeader && !file.batches) add('no-batches', 0);
    if (lower) add('lowercase', lowerAt, [lower]);
    if (lines.length % 10 !== 0) add('padding', 0, [lines.length, Math.ceil(lines.length / 10) * 10]);
    return finish();

    function finish() {
      return {
        kind: 'nacha', label: 'NACHA ACH file', v: RULESET, today: today,
        errors: total.error, warnings: total.warn, lines: lines.length,
        payments: file.entries, addenda: file.addenda, batchCount: file.batches,
        sums: [{ ccy: 'USD', out: fromCents(file.credit), 'in': fromCents(file.debit) }],
        from: line(file.origin, 23), to: line(file.dest, 23),
        dates: Object.keys(dates).sort().slice(0, 12), batches: batches, findings: all,
      };
    }
  }

  /* ---------------- pain.001: a small XML reader ---------------- */

  function decode(s) {
    return s.replace(/&(#x[0-9a-fA-F]{1,6}|#\d{1,7}|amp|lt|gt|quot|apos);/g, function (_m, e) {
      if (e === 'amp') return '&'; if (e === 'lt') return '<'; if (e === 'gt') return '>'; if (e === 'quot') return '"'; if (e === 'apos') return '\'';
      var n = e[1] === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      try { return String.fromCodePoint(n); } catch (er) { return ''; }
    });
  }
  /** {root} or {error: {line, why}}. Elements are {tag, attrs, kids, text, line};
   *  a namespace prefix is dropped from the tag. */
  function parseXml(text) {
    var t = str(text), n = t.length, i = 0, ln = 1, stack = [], root = null, nodes = 0;
    function count(a, b) { for (var k = a; k < b; k++) if (t.charCodeAt(k) === 10) ln++; }
    function err(why) { return { error: { line: ln, why: why } }; }
    if (t.charCodeAt(0) === 0xFEFF) i = 1;
    while (i < n) {
      var lt = t.indexOf('<', i);
      if (lt < 0) { if (stack.length) return err('open'); if (t.slice(i).trim()) return err('text'); break; }
      if (lt > i) {
        var chunk = t.slice(i, lt);
        if (stack.length) stack[stack.length - 1].text += decode(chunk); else if (chunk.trim()) return err('text');
        count(i, lt);
      }
      i = lt;
      if (t.startsWith('<?', i)) { var e1 = t.indexOf('?>', i); if (e1 < 0) return err('text'); count(i, e1); i = e1 + 2; continue; }
      if (t.startsWith('<!--', i)) { var e2 = t.indexOf('-->', i); if (e2 < 0) return err('text'); count(i, e2); i = e2 + 3; continue; }
      if (t.startsWith('<![CDATA[', i)) { var e3 = t.indexOf(']]>', i); if (e3 < 0 || !stack.length) return err('text'); stack[stack.length - 1].text += t.slice(i + 9, e3); count(i, e3); i = e3 + 3; continue; }
      if (t.startsWith('<!', i)) return err('doctype');
      // The end of the tag, minding quotes.
      var j = i + 1, q = '';
      while (j < n) { var c = t[j]; if (q) { if (c === q) q = ''; } else if (c === '"' || c === '\'') q = c; else if (c === '>') break; j++; }
      if (j >= n) return err('open');
      var body = t.slice(i + 1, j), at = ln;
      count(i, j); i = j + 1;
      if (body[0] === '/') {
        var name = body.slice(1).trim().replace(/^[^:]*:/, ''), top = stack.pop();
        if (!top || top.tag !== name) { ln = at; return err('close'); }
        continue;
      }
      var self = body[body.length - 1] === '/';
      if (self) body = body.slice(0, -1);
      var m = /^([^\s]+)/.exec(body);
      if (!m || !/^[A-Za-z_][\w.:-]*$/.test(m[1])) { ln = at; return err('text'); }
      var node = { tag: m[1].replace(/^[^:]*:/, ''), attrs: {}, kids: [], text: '', line: at };
      var re = /([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g, am;
      while ((am = re.exec(body.slice(m[1].length)))) node.attrs[am[1]] = decode(am[2] !== undefined ? am[2] : am[3]);
      if (++nodes > 400000 || stack.length > 60) return err('text');
      if (stack.length) stack[stack.length - 1].kids.push(node);
      else if (root) { ln = at; return err('text'); } else root = node;
      if (!self) stack.push(node);
    }
    if (stack.length) return err('open');
    if (!root) return err('text');
    return { root: root };
  }
  function kid(node, tag) { if (!node) return null; for (var i = 0; i < node.kids.length; i++) if (node.kids[i].tag === tag) return node.kids[i]; return null; }
  function kidsOf(node, tag) { return node ? node.kids.filter(function (k) { return k.tag === tag; }) : []; }
  function at(node, path) { var parts = path.split('/'); for (var i = 0; i < parts.length && node; i++) node = kid(node, parts[i]); return node; }
  function txt(node) { return node ? node.text.replace(/\s+/g, ' ').trim() : ''; }

  var THREE_DEC = { BHD: 1, IQD: 1, JOD: 1, KWD: 1, LYD: 1, OMR: 1, TND: 1 };
  var NO_DEC = { JPY: 1, KRW: 1, VND: 1, CLP: 1, ISK: 1, HUF: 0 };
  var LATIN = /^[A-Za-z0-9\/\-?:().,'+ ]*$/;

  function checkPain(text, opt) {
    var today = opt && isDay(opt.today) ? opt.today : '';
    var all = [], total = { error: 0, warn: 0 };
    function add(code, ln, p) { total[sevOf(code)]++; if (all.length < LIMITS.findings) all.push({ code: code, line: ln || 0, p: p || [] }); }
    var raw = str(text), lineCount = raw ? raw.split(/\r\n|\n|\r/).length : 0;
    var sums = {}, batches = [], dates = {}, payments = 0, version = '', from = '';
    function finish() {
      var s = Object.keys(sums).sort().slice(0, 8).map(function (c) { return { ccy: c, out: fromDec5(sums[c]), 'in': '0.00' }; });
      return {
        kind: 'pain', label: 'ISO 20022 pain.001' + (version ? ' (version ' + version + ')' : ''), v: RULESET, today: today,
        errors: total.error, warnings: total.warn, lines: lineCount, payments: payments, addenda: 0, batchCount: batches.length,
        sums: s.length ? s : [{ ccy: 'EUR', out: '0.00', 'in': '0.00' }], from: line(from, 40), to: '',
        dates: Object.keys(dates).sort().slice(0, 12), batches: batches.slice(0, LIMITS.batches), findings: all,
      };
    }
    if (!raw.trim()) { add('empty', 0); return finish(); }
    if (raw.length > LIMITS.bytes) throw fail(413, 'That file is bigger than Preflight reads.');
    var doc = parseXml(raw);
    if (doc.error) { add('x-malformed', doc.error.line, [doc.error.why]); return finish(); }
    var init = doc.root.tag === 'Document' ? kid(doc.root, 'CstmrCdtTrfInitn') : null;
    if (!init) { add('x-root', doc.root.line); return finish(); }
    var ns = ''; Object.keys(doc.root.attrs).forEach(function (k) { if (/^xmlns/.test(k) && /pain\.001\./.test(doc.root.attrs[k])) ns = doc.root.attrs[k]; });
    var vm = /pain\.001\.001\.(\d{2})/.exec(ns);
    version = vm ? vm[1] : '';
    if (version !== '03' && version !== '09') add('x-version', doc.root.line, [version || 'unknown']);

    function need(node, path, where, what, max) {
      var el = at(node, path), v = txt(el);
      if (!v) { add('x-missing', (el || node).line, [where, what]); return ''; }
      if (max && Array.from(v).length > max) add('x-too-long', el.line, [what, Array.from(v).length, max]);
      return v;
    }
    var oddChars = 0, oddAt = 0;
    function latin(el) { if (el && !LATIN.test(txt(el))) { oddChars++; if (!oddAt) oddAt = el.line; } }
    function account(acct, where, ln, whose) {
      var iban = at(acct, 'Id/IBAN'), other = at(acct, 'Id/Othr/Id');
      if (iban) { var why = ibanProblem(txt(iban)); if (why) add('x-iban', iban.line, [whose, why]); return 'I' + txt(iban); }
      if (!txt(other)) { add('x-missing', (acct || { line: ln }).line, [where, whose === 'payer’s' ? 'account for the payer (DbtrAcct)' : 'account to pay (CdtrAcct)']); return ''; }
      return 'O' + txt(other);
    }
    function agent(node, whose) {
      var bic = at(node, 'FinInstnId/BIC') || at(node, 'FinInstnId/BICFI');
      if (bic && !bicOk(txt(bic))) add('x-bic', bic.line, [whose]);
    }

    var hdr = kid(init, 'GrpHdr');
    if (!hdr) add('x-missing', init.line, ['The file', 'group header (GrpHdr)']);
    else {
      need(hdr, 'MsgId', 'The group header', 'message ID (MsgId)', 35);
      var cre = need(hdr, 'CreDtTm', 'The group header', 'creation time (CreDtTm)');
      if (cre && !(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})?$/.test(cre) && isDay(cre.slice(0, 10)))) add('x-datetime', at(hdr, 'CreDtTm').line);
      from = txt(at(hdr, 'InitgPty/Nm'));
      if (!kid(hdr, 'InitgPty')) add('x-missing', hdr.line, ['The group header', 'initiating party (InitgPty)']);
    }
    var blocks = kidsOf(init, 'PmtInf'), fileSum = 0, e2e = {}, dupSeen = {}, dups = 0;
    blocks.forEach(function (pi, bi) {
      var n = bi + 1, where = 'Payment block ' + n;
      need(pi, 'PmtInfId', where, 'ID (PmtInfId)', 35);
      var mtd = need(pi, 'PmtMtd', where, 'payment method (PmtMtd)');
      if (mtd && mtd !== 'TRF' && mtd !== 'CHK' && mtd !== 'TRA') add('x-method', at(pi, 'PmtMtd').line, [line(mtd, 6)]);
      var dEl = kid(pi, 'ReqdExctnDt'), d = '';
      if (!dEl) add('x-missing', pi.line, [where, 'requested execution date (ReqdExctnDt)']);
      else {
        d = txt(kid(dEl, 'Dt')) || txt(kid(dEl, 'DtTm')).slice(0, 10) || txt(dEl);
        if (!isDay(d)) { add('x-date', dEl.line); d = ''; }
        else {
          dates[d] = 1;
          if (today && d < today) add('x-date-past', dEl.line, [n, d]);
          else if (dow(d) === 0 || dow(d) === 6) add('x-date-weekend', dEl.line, [n, d]);
        }
      }
      var name = need(pi, 'Dbtr/Nm', where, 'payer name (Dbtr > Nm)', 140);
      latin(at(pi, 'Dbtr/Nm'));
      account(kid(pi, 'DbtrAcct'), where, pi.line, 'payer’s');
      if (!kid(pi, 'DbtrAgt')) add('x-missing', pi.line, [where, 'payer’s bank (DbtrAgt)']); else agent(kid(pi, 'DbtrAgt'), 'payer’s bank');
      var txs = kidsOf(pi, 'CdtTrfTxInf'), sum = 0, ccys = {};
      txs.forEach(function (tx) {
        payments++;
        var what = 'The payment';
        var id = need(tx, 'PmtId/EndToEndId', what, 'end-to-end ID (EndToEndId)', 35);
        if (id && id !== 'NOTPROVIDED') { if (own(e2e, id)) { if (dups < 20) add('x-dup-id', tx.line, [e2e[id]]); dups++; } else e2e[id] = tx.line; }
        var amtEl = at(tx, 'Amt/InstdAmt'), v = null, ccy = '';
        if (!amtEl) add('x-missing', tx.line, [what, 'amount (Amt > InstdAmt)']);
        else {
          ccy = str(amtEl.attrs.Ccy);
          if (!/^[A-Z]{3}$/.test(ccy)) { add('x-amount', amtEl.line, ['ccy']); ccy = ''; }
          v = dec5(txt(amtEl));
          if (v === null) add('x-amount', amtEl.line, ['shape']);
          else if (v === 0) add('x-amount', amtEl.line, ['zero']);
          else {
            var decs = (txt(amtEl).split('.')[1] || '').replace(/0+$/, '').length, allow = own(THREE_DEC, ccy) ? 3 : (NO_DEC[ccy] ? 0 : 2);
            if (ccy && decs > allow) add('x-decimals', amtEl.line, [decs, ccy]);
            sum += v; fileSum += v;
            if (ccy) { sums[ccy] = (sums[ccy] || 0) + v; ccys[ccy] = (ccys[ccy] || 0) + v; }
          }
        }
        var cn = at(tx, 'Cdtr/Nm');
        need(tx, 'Cdtr/Nm', what, 'name to pay (Cdtr > Nm)', 140); latin(cn);
        var acct = account(kid(tx, 'CdtrAcct'), what, tx.line, 'receiving');
        agent(kid(tx, 'CdtrAgt'), 'receiving bank');
        kidsOf(kid(tx, 'RmtInf'), 'Ustrd').forEach(function (u) { if (Array.from(txt(u)).length > 140) add('x-too-long', u.line, ['remittance text (Ustrd)', Array.from(txt(u)).length, 140]); latin(u); });
        if (acct && v && dups < 20) {
          var key = n + '|' + acct + '|' + v + '|' + ccy;
          if (own(dupSeen, key)) { add('duplicate', tx.line, [dupSeen[key], fromDec5(v), ccy || 'EUR']); dups++; } else dupSeen[key] = tx.line;
        }
      });
      if (!txs.length) add('x-missing', pi.line, [where, 'payment (CdtTrfTxInf)']);
      var nb = kid(pi, 'NbOfTxs'), cs = kid(pi, 'CtrlSum');
      if (nb && txt(nb) !== String(txs.length)) add('x-count', nb.line, [where, /^\d{1,9}$/.test(txt(nb)) ? Number(txt(nb)) : 0, txs.length]);
      if (cs) { var csv = dec5(txt(cs)); if (csv !== sum) add('x-sum', cs.line, [where, line(txt(cs), 20), fromDec5(sum)]); }
      var cc = Object.keys(ccys).sort();
      batches.push({ n: n, name: line(name, 40), sec: line(mtd, 3), desc: '', date: d, entries: txs.length, out: fromDec5(cc.length === 1 ? ccys[cc[0]] : sum), 'in': '0.00', ccy: cc.length === 1 ? cc[0] : (cc.length ? 'MIX' : 'EUR') });
    });
    if (hdr) {
      var gnb = kid(hdr, 'NbOfTxs'), gcs = kid(hdr, 'CtrlSum');
      if (!gnb) add('x-missing', hdr.line, ['The group header', 'payment count (NbOfTxs)']);
      else if (txt(gnb) !== String(payments)) add('x-count', gnb.line, ['The group header', /^\d{1,9}$/.test(txt(gnb)) ? Number(txt(gnb)) : 0, payments]);
      if (gcs) { var g = dec5(txt(gcs)); if (g !== fileSum) add('x-sum', gcs.line, ['The group header', line(txt(gcs), 20), fromDec5(fileSum)]); }
    }
    if (!payments) add('x-empty', init.line);
    if (oddChars) add('x-chars', oddAt, [oddChars]);
    return finish();
  }

  /* ---------------- which kind, and the one door ---------------- */

  function detect(text) {
    var t = str(text).replace(/^\ufeff/, '').replace(/^\s+/, '');
    if (!t) return 'empty';
    if (t[0] === '<') return 'pain';
    if (/^[1-9]/.test(t)) return 'nacha';
    return 'unknown';
  }
  /** Check a file. `opt.today` is the checker's own day, YYYY-MM-DD. */
  function check(text, opt) {
    if (str(text).length > LIMITS.bytes) throw fail(413, 'That file is bigger than Preflight reads (6 MB).');
    var kind = detect(text);
    if (kind === 'pain') return checkPain(text, opt);
    if (kind === 'unknown') throw fail(400, 'That does not look like a payment file. Preflight reads NACHA ACH files (they start with a 1) and ISO 20022 pain.001 XML.');
    return checkNacha(text, opt);
  }
  function verdict(r) {
    if (r.errors) return { tone: 'bad', head: 'Not ready', sub: plural(r.errors, 'problem') + ' a bank would refuse' + (r.warnings ? ', and ' + plural(r.warnings, 'thing') + ' to look at' : '') + '.' };
    if (r.warnings) return { tone: 'warn', head: 'Ready, with ' + plural(r.warnings, 'thing') + ' to look at', sub: 'Nothing a bank would refuse on its face. Read the ' + (r.warnings === 1 ? 'note' : 'notes') + ' below before it goes.' };
    return { tone: 'good', head: 'Ready', sub: 'Every record is the right shape and every total adds up.' };
  }
  /** "14 payments in 2 batches: $18,240.50 out." */
  function totalsText(r) {
    var s = r.sums.map(function (x) { var parts = []; if (Number(x.out) > 0 || !(Number(x['in']) > 0)) parts.push(money(x.out, x.ccy) + ' out'); if (Number(x['in']) > 0) parts.push(money(x['in'], x.ccy) + ' in'); return parts.join(', '); }).join('; ');
    return plural(r.payments, 'payment') + ' in ' + plural(r.batchCount, r.kind === 'pain' ? 'block' : 'batch', r.kind === 'pain' ? 'blocks' : 'batches') + ': ' + s + '.';
  }

  /* ---------------- the hand-off slip ----------------
   * What leaves the device when a file is handed to someone to approve:
   * the kind, the counts, the totals, the batches (a company's name, its
   * class, its date), which checks failed and where - and the file's
   * SHA-256 fingerprint. Never a record, an account number, a routing
   * number or a receiver's name. Everything is rebuilt field by field, so
   * nothing else can ride along.
   */
  var HASH = /^[0-9a-f]{64}$/;
  function isHash(s) { return typeof s === 'string' && HASH.test(s); }
  function int(v, max) { v = Number(v); return isFinite(v) && v >= 0 ? Math.min(Math.floor(v), max) : 0; }
  var PARAM = /^[A-Za-z0-9 .,+\-\/:()>’]{0,48}$/;
  function cleanParam(v) {
    if (typeof v === 'number') return isFinite(v) ? Math.max(-1, Math.min(Math.floor(v), 999999999)) : 0;
    var s = line(v, 48);
    return PARAM.test(s) ? s : '';
  }
  function cleanFinding(f) {
    if (!f || !ruleOf(f.code)) return null;
    return { code: f.code, line: int(f.line, 9999999), p: (Array.isArray(f.p) ? f.p : []).slice(0, 4).map(cleanParam) };
  }
  function cleanMoney(v) { return isMoney(v) ? v : '0.00'; }
  function cleanCcy(v) { return /^[A-Z]{3}$/.test(str(v)) ? v : 'USD'; }
  /** A report (or a posted slip), reduced to what a slip may hold. */
  function slipOf(r, hash, size) {
    if (!r || typeof r !== 'object') throw fail(400, 'That is not a check result.');
    if (r.kind !== 'nacha' && r.kind !== 'pain') throw fail(400, 'That is not a check result.');
    var h = hash === undefined ? r.hash : hash;
    if (!isHash(h)) throw fail(400, 'The file’s fingerprint is missing. Check the file again.');
    var findings = (Array.isArray(r.findings) ? r.findings : []).slice(0, LIMITS.findings).map(cleanFinding).filter(Boolean);
    var listedErr = findings.filter(function (f) { return sevOf(f.code) === 'error'; }).length;
    return {
      kind: r.kind, label: line(r.label, 40), v: int(r.v, 999), today: isDay(r.today) ? r.today : '',
      hash: h, size: int(size === undefined ? r.size : size, LIMITS.bytes * 4),
      // The counts can say there are more than the list holds - never fewer.
      errors: Math.max(int(r.errors, 9999999), listedErr), warnings: Math.max(int(r.warnings, 9999999), findings.length - listedErr),
      lines: int(r.lines, 9999999), payments: int(r.payments, 9999999), addenda: int(r.addenda, 9999999), batchCount: int(r.batchCount, 999999),
      sums: (Array.isArray(r.sums) ? r.sums : []).slice(0, 8).map(function (s) { return { ccy: cleanCcy(s && s.ccy), out: cleanMoney(s && s.out), 'in': cleanMoney(s && s['in']) }; }),
      from: line(r.from, 40), to: line(r.to, 40),
      dates: (Array.isArray(r.dates) ? r.dates : []).filter(isDay).slice(0, 12),
      batches: (Array.isArray(r.batches) ? r.batches : []).slice(0, LIMITS.batches).map(function (b) {
        b = b || {};
        return { n: int(b.n, 9999999), name: line(b.name, 40), sec: line(b.sec, 3), desc: line(b.desc, 20), date: isDay(b.date) ? b.date : '', entries: int(b.entries, 9999999), out: cleanMoney(b.out), 'in': cleanMoney(b['in']), ccy: b.ccy === 'MIX' ? 'MIX' : cleanCcy(b.ccy) };
      }),
      findings: findings,
    };
  }
  /** How a reviewer's own copy compares with the slip. */
  function compare(slip, mine) {
    if (!slip || !mine) return null;
    if (slip.hash === mine.hash) return { same: true, text: 'Same file, byte for byte. Checked again on this device: ' + (mine.errors ? plural(mine.errors, 'problem') : 'no problems') + (mine.warnings ? ', ' + plural(mine.warnings, 'thing') + ' to look at' : '') + '.' };
    return { same: false, text: 'Not the same file. Yours: ' + totalsText(mine) + ' The one that was checked: ' + totalsText(slip) };
  }

  /* ---------------- a slip on the server ---------------- */

  var ID = /^[A-Za-z0-9_-]{16}$/, KEY = /^[A-Za-z0-9_-]{22}$/;
  function isId(s) { return typeof s === 'string' && ID.test(s); }
  function isKey(s) { return typeof s === 'string' && KEY.test(s); }
  function slipLink(here, id, key) { return here + '#s=' + id + '.' + key; }
  function parseLink(hash) {
    var m = /^#?s=([A-Za-z0-9_-]{16})\.([A-Za-z0-9_-]{22})$/.exec(str(hash));
    return m ? { id: m[1], k: m[2] } : null;
  }
  /** What a new hand-off may hold, from what was posted. */
  function cleanSend(b) {
    b = b && typeof b === 'object' ? b : {};
    var name = cleanName(b.name);
    if (!name) throw fail(400, 'Type your first name, so they know who is asking.');
    var title = cleanTitle(b.title);
    if (!title) throw fail(400, 'Give the file a name they will recognise, like payroll-dec-10.');
    return { from: name, title: title, note: field(b.note, LIMITS.note, 'Your note'), slip: slipOf(b.slip) };
  }
  /** An answer: approved, or sent back. `ctx` = {now, owner (the asker is
   *  whoever sent it), hash (the fingerprint of the copy they checked)}. */
  function decide(doc, b, ctx) {
    b = b && typeof b === 'object' ? b : {};
    if (ctx.owner) throw fail(403, 'You sent this one. Someone else has to answer it - that is the point of a second pair of eyes.', { code: 'self' });
    var by = cleanName(b.by);
    if (!by) throw fail(400, 'Type your first name, so they know who answered.');
    var v = b.verdict === 'ok' ? 'ok' : b.verdict === 'back' ? 'back' : '';
    if (!v) throw fail(400, 'Approve it or send it back.');
    var note = field(b.note, LIMITS.note, 'Your note');
    if (v === 'back' && !note) throw fail(400, 'Say what needs fixing, in a line.');
    var same = null;
    if (b.hash !== undefined && b.hash !== null && b.hash !== '') {
      if (!isHash(b.hash)) throw fail(400, 'That fingerprint is not one.');
      same = b.hash === doc.slip.hash;
    }
    if (v === 'ok' && same === false) throw fail(409, 'Your copy is not the file that was checked, so it cannot be approved against it. Send it back, or ask for the right file.', { code: 'different' });
    if (v === 'ok' && doc.slip.errors > 0 && !note) throw fail(400, 'This file has problems a bank would refuse. To approve it anyway, say why in a line.', { code: 'why' });
    var dec = (Array.isArray(doc.dec) ? doc.dec : []).slice(-(LIMITS.decisions - 1));
    dec.push({ by: by, v: v, note: note, at: ctx.now, same: same });
    return dec;
  }
  function status(doc) {
    var d = Array.isArray(doc.dec) && doc.dec.length ? doc.dec[doc.dec.length - 1] : null;
    return d ? (d.v === 'ok' ? 'ok' : 'back') : 'waiting';
  }
  function statusText(view) {
    var d = view.dec.length ? view.dec[view.dec.length - 1] : null;
    if (!d) return 'Waiting for an answer';
    return (d.v === 'ok' ? 'Approved by ' : 'Sent back by ') + d.by;
  }
  function sameText(d) { return d.same === true ? 'after checking the same file on their own device' : d.same === false ? 'their copy was a different file' : 'without checking a copy of the file'; }
  function expired(doc, now) {
    var t = Date.parse(doc && doc.updatedAt);
    return !isFinite(t) || now - t > LIMITS.keepDays * 86400000;
  }
  /** What is sent to a page: the owner also gets the link's key. Nobody is
   *  sent a key hash or an account tag. */
  function slipView(doc, role) {
    var out = {
      id: doc.id, role: role === 'owner' ? 'owner' : 'reviewer', title: cleanTitle(doc.title), from: cleanName(doc.from), note: line(doc.note, LIMITS.note),
      slip: slipOf(doc.slip), t: String(Number(doc.v) || 1), at: Date.parse(doc.createdAt) || 0,
      dec: (Array.isArray(doc.dec) ? doc.dec : []).slice(-LIMITS.decisions).map(function (d) { return { by: cleanName(d.by), v: d.v === 'ok' ? 'ok' : 'back', note: line(d.note, LIMITS.note), at: Number(d.at) || 0, same: d.same === true ? true : d.same === false ? false : null }; }),
    };
    out.status = status(out);
    if (out.role === 'owner') out.key = doc.key;
    return out;
  }
  /** The words to send with a hand-off link. */
  function sendText(view, link) {
    var v = verdict(view.slip);
    return view.from + ' is asking you to approve a payment file: ' + view.title + '. ' + totalsText(view.slip) + ' Preflight says: ' + v.head.toLowerCase() + '. See what was checked, and check your own copy against it: ' + link;
  }

  return {
    RULESET: RULESET, LIMITS: LIMITS, RULES: RULES, SEC: SEC,
    fail: fail, str: str, line: line, refuse: refuse, field: field, cleanName: cleanName, cleanTitle: cleanTitle, esc: esc, plural: plural, own: own,
    fromCents: fromCents, isMoney: isMoney, money: money, dec5: dec5, fromDec5: fromDec5,
    isDay: isDay, dow: dow, dayText: dayText, shift: shift, yymmdd: yymmdd, fedHoliday: fedHoliday,
    routingOk: routingOk, ibanProblem: ibanProblem, bicOk: bicOk,
    ruleOf: ruleOf, sevOf: sevOf, say: say, ruleList: ruleList,
    splitRecords: splitRecords, checkNacha: checkNacha, parseXml: parseXml, checkPain: checkPain, detect: detect, check: check, verdict: verdict, totalsText: totalsText,
    isHash: isHash, slipOf: slipOf, cleanFinding: cleanFinding, compare: compare,
    isId: isId, isKey: isKey, slipLink: slipLink, parseLink: parseLink, cleanSend: cleanSend, decide: decide, status: status, statusText: statusText, sameText: sameText, expired: expired, slipView: slipView, sendText: sendText,
  };
}));
