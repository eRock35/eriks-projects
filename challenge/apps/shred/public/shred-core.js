/* Shred - the rules, in one file, run three times: in the page
 * (window.ShredCore), on the server and in the tests (require).
 *
 * A SCHEDULE is a small company's retention schedule: every kind of
 * personal data it holds (rejected applicants' CVs, payroll, CCTV...), how
 * long each is kept and counted from when, who looks after it, and - the
 * part a policy document never has - the clear-outs that are due, and a
 * line of evidence each time one is done.
 *
 * What is decided here: what a schedule, a person and a row may hold; every
 * change the keeper can make (one door, `act`); what an owner can say about
 * their own rows through their own link (`mine`); what the approver can do
 * through theirs (`sign`); when a clear-out is due and what it should
 * delete; whether the schedule is approved as it stands; what each side is
 * shown (`view`); the evidence and its references; the CSVs; and the words.
 *
 * NO CLOCK AND NO DICE: "now", "today", every new id and every link key
 * are handed in (tested), so the same input gives the same answer in the
 * page and on the server.
 *
 * NO PERSONAL DATA OF ITS OWN: a schedule names KINDS of data, never a
 * record. Every text field passes `refuse` (no email address, no link, no
 * phone number, no markup); a person here is a first name.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.ShredCore = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var LIMITS = {
    name: 20,        // the keeper's first name
    person: 30,      // an owner or the approver: "Maya R."
    title: 60,       // "Harbour & Finch"
    label: 60,       // a kind of data: "Rejected applicants' CVs"
    where: 60,       // where it lives: "Shared drive, Hiring folder"
    say: 120,        // a note on a clear-out, a hold, a "couldn't"
    people: 40,      // owners in one schedule (refused, never cut)
    rows: 80,        // kinds of data in one schedule
    batch: 40,       // rows or people added in one go
    log: 200,        // the latest events kept
    ev: 500,         // the latest clear-outs kept as evidence
    count: 9999999,  // the most one clear-out may say it deleted
    soon: 14,        // "due soon" this many days ahead
    keepDays: 400,   // kept this long after its last change
  };
  var HOST_ONLY = 'Only whoever keeps this schedule can do that.';
  var CATS = [['hr', 'People & hiring'], ['customers', 'Customers'], ['finance', 'Money & tax'], ['marketing', 'Marketing'], ['security', 'Building & security'], ['tech', 'Systems & logs'], ['other', 'Other']];
  var BASES = [['law', 'A law says to keep it'], ['contract', 'Needed for a contract'], ['need', 'A business need'], ['consent', 'They agreed to it']];
  var UNITS = [['d', 'day'], ['w', 'week'], ['m', 'month'], ['y', 'year']];
  var UNIT_MAX = { d: 3650, w: 520, m: 600, y: 100 };
  var FROMS = [['made', 'it was collected'], ['end', 'the person left or the account closed'], ['fy', 'the end of its financial year'], ['last', 'the last contact']];
  var EVERY = [[1, 'Every month'], [3, 'Every quarter'], [6, 'Twice a year'], [12, 'Once a year']];
  var RUNS = [['done', 'Deleted'], ['none', 'Checked - nothing to delete']];

  function fail(status, message, extra) {
    var e = new Error(message);
    e.status = status; e.expose = true;
    if (extra) for (var k in extra) if (Object.prototype.hasOwnProperty.call(extra, k)) e[k] = extra[k];
    return e;
  }
  function own(o, k) { return Boolean(o) && typeof o === 'object' && Object.prototype.hasOwnProperty.call(o, k); }
  function isObj(v) { return Boolean(v) && typeof v === 'object' && !Array.isArray(v); }
  function clone(v) { return v === undefined ? v : JSON.parse(JSON.stringify(v)); }
  function labelOf(table, k) { for (var i = 0; i < table.length; i++) if (table[i][0] === k) return table[i][1]; return ''; }
  function inTable(table, k) { return (typeof k === 'string' || typeof k === 'number') && Boolean(labelOf(table, k)); }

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
  function norm(v) { return line(v, 80).toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^\p{L}\p{Nd}]+/gu, ' ').trim(); }
  /** The keeper's first name: letters only. */
  function cleanName(v) {
    var s = line(v, LIMITS.name * 2).replace(/[^\p{L}\p{M}' ’.-]/gu, ' ').replace(/\s+/g, ' ').replace(/^[ '.’-]+|[ '.’-]+$/g, '').trim();
    s = Array.from(s).slice(0, LIMITS.name).join('').trim();
    return /\p{L}/u.test(s) ? s : '';
  }
  /** Why a piece of free text is not kept - or ''. A schedule names kinds
   *  of data, never a record or a person's contact details, and this is
   *  where that is held: every text field passes here. */
  function refuse(v) {
    var s = str(v);
    if (/[@＠﹫]/.test(s)) return 'No email addresses, please - a schedule names kinds of data, never a record.';
    if (/[a-z][a-z0-9+.-]*:\/\/|\bwww\./i.test(s)) return 'No links, please.';
    if (/\p{Nd}(?:[\s.\-()]*\p{Nd}){6}/u.test(s)) return 'No phone numbers or long numbers here, please.';
    if (/[<>]/.test(s)) return 'No markup, please.';
    return '';
  }
  /** A text field: refused with a reason, or cleaned to `max`. */
  function field(v, max, label) {
    var why = refuse(v);
    if (why) throw fail(400, (label ? label + ': ' : '') + why);
    return line(v, max);
  }
  /** A person in the schedule: "Maya R." Refused with a reason, or
   *  cleaned; '' when nothing is left. */
  function cleanPerson(v) {
    var why = refuse(v);
    if (why) throw fail(400, 'A person’s name: ' + why);
    var s = line(v, LIMITS.person * 2).replace(/[^\p{L}\p{M}\p{Nd}' ’.&-]/gu, ' ').replace(/\s+/g, ' ').replace(/^[ '’&-]+|[ '’&-]+$/g, '').trim();
    s = Array.from(s).slice(0, LIMITS.person).join('').trim();
    return /\p{L}/u.test(s) ? s : '';
  }
  function cleanSay(v) { return field(v, LIMITS.say, 'The note'); }
  /** How many records a clear-out deleted: nothing said (0), or a whole
   *  number. A count, never a list. */
  function cleanCount(v) {
    if (v === undefined || v === null || v === '') return 0;
    var s = typeof v === 'number' ? String(v) : str(v).replace(/[,\s]/g, '');
    if (!/^\d{1,7}$/.test(s)) throw fail(400, 'How many: a plain whole number, like 214.');
    return Number(s);
  }
  function plural(n, one, many) { return n + ' ' + (n === 1 ? one : (many || one + 's')); }
  function initials(name) { var w = String(name || '?').split(/[\s+&.-]+/).filter(Boolean); return (w.length > 1 ? Array.from(w[0])[0] + Array.from(w[w.length - 1])[0] : Array.from(w[0] || '?').slice(0, 2).join('')).toUpperCase(); }
  function first(name) { return String(name || '').split(' ')[0] || 'there'; }
  function listOf(a, max) {
    a = a.slice(); max = max || 6;
    if (a.length > max) { var more = a.length - (max - 1); a = a.slice(0, max - 1); a.push(more + ' more'); }
    return a.length <= 1 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1];
  }

  /* ------------------------------------------------------------------ *
   * Days. A day is 'YYYY-MM-DD'; "today" is always handed in.
   * ------------------------------------------------------------------ */

  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  var WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  function dayNum(s) { return Date.UTC(Number(s.slice(0, 4)), Number(s.slice(5, 7)) - 1, Number(s.slice(8, 10))) / 86400000; }
  function isDay(s) {
    if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
    var y = Number(s.slice(0, 4));
    return y >= 1900 && y <= 2200 && new Date(dayNum(s) * 86400000).toISOString().slice(0, 10) === s;
  }
  function dayDiff(a, b) { return dayNum(a) - dayNum(b); }
  function addDays(s, n) { return new Date((dayNum(s) + n) * 86400000).toISOString().slice(0, 10); }
  /** `n` calendar months on (or back): Jan 31 + 1 month is the last day of
   *  February, never March. */
  function addMonths(s, n) {
    var y = Number(s.slice(0, 4)), m = Number(s.slice(5, 7)) - 1 + n, d = Number(s.slice(8, 10));
    y += Math.floor(m / 12); m = ((m % 12) + 12) % 12;
    var last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
    return new Date(Date.UTC(y, m, Math.min(d, last))).toISOString().slice(0, 10);
  }
  /** The calendar day of an instant, for a clock `offMin` minutes behind
   *  UTC (what getTimezoneOffset() answers). */
  function dayOf(ms, offMin) { return new Date(Number(ms) - (Number(offMin) || 0) * 60000).toISOString().slice(0, 10); }
  function sayDay(s, year) {
    if (!isDay(s)) return '';
    return WEEKDAYS[((dayNum(s) % 7) + 11) % 7] + ', ' + MONTHS[Number(s.slice(5, 7)) - 1] + ' ' + Number(s.slice(8, 10)) + (year ? ', ' + s.slice(0, 4) : '');
  }
  function shortDay(s) { return isDay(s) ? MONTHS[Number(s.slice(5, 7)) - 1] + ' ' + Number(s.slice(8, 10)) : ''; }
  function fullDay(s) { return isDay(s) ? MONTHS[Number(s.slice(5, 7)) - 1] + ' ' + Number(s.slice(8, 10)) + ', ' + s.slice(0, 4) : ''; }

  /* ------------------------------------------------------------------ *
   * Ids and the two kinds of link
   * ------------------------------------------------------------------ */

  var ID_CHARS = 'abcdefghijkmnpqrstuvwxyz23456789';
  function newId(rand, n, prefix) { var s = prefix || ''; for (var i = 0; i < (n || 8); i++) s += ID_CHARS[rand(ID_CHARS.length)]; return s; }
  function isGid(v) { return typeof v === 'string' && /^[A-Za-z0-9_-]{16}$/.test(v); }
  function isPid(v) { return typeof v === 'string' && /^p[a-z0-9]{8}$/.test(v); }
  function isRid(v) { return typeof v === 'string' && /^r[a-z0-9]{8}$/.test(v); }
  function isKey(v) { return typeof v === 'string' && /^[A-Za-z0-9_-]{22}$/.test(v); }
  /** An owner's own link. Everything after the # stays in the browser. */
  function mineLink(here, id, pid, k) { return here + '#me=' + id + '.' + pid + '.' + k; }
  function parseMine(hash) {
    var m = /^#?me=([A-Za-z0-9_-]{16})\.(p[a-z0-9]{8})\.([A-Za-z0-9_-]{22})$/.exec(str(hash));
    return m ? { id: m[1], pid: m[2], k: m[3] } : null;
  }
  /** The approver's link. */
  function okLink(here, id, k) { return here + '#ok=' + id + '.' + k; }
  function parseOk(hash) {
    var m = /^#?ok=([A-Za-z0-9_-]{16})\.([A-Za-z0-9_-]{22})$/.exec(str(hash));
    return m ? { id: m[1], k: m[2] } : null;
  }

  /* ------------------------------------------------------------------ *
   * A row: one kind of data, how long it is kept, and from when
   * ------------------------------------------------------------------ */

  /** What a label sounds like, and a period many small firms start from.
   *  A STARTING POINT, NOT ADVICE: a row filled in from here is marked
   *  "suggested" until someone looks at it. Nothing is suggested for
   *  health or criminal-record data - that needs someone's own advice. */
  var GUESS = [
    [/health|medical|sick|criminal|background check|\bdbs\b/i, 'hr', 0, '', 'end', 3],
    [/\bcvs?\b|r[eé]sum[eé]|applicant|candidate|interview/i, 'hr', 6, 'm', 'end', 3],
    [/payroll|payslip|salar|pension|\btax\b|invoice|receipt|expense|ledger|accounts?\b|bank/i, 'finance', 7, 'y', 'fy', 12],
    [/employee|staff|personnel|\bhr\b|leaver|timesheet/i, 'hr', 6, 'y', 'end', 12],
    [/cctv|camera|footage/i, 'security', 30, 'd', 'made', 1],
    [/visitor|sign-?in|door|access (log|card)|badge/i, 'security', 90, 'd', 'made', 3],
    [/newsletter|marketing|mailing|\bleads?\b|prospect|subscriber/i, 'marketing', 2, 'y', 'last', 6],
    [/support|ticket|chat|call recording|complaint/i, 'customers', 2, 'y', 'end', 6],
    [/customer|client|order|\bcrm\b|contract|booking|member/i, 'customers', 6, 'y', 'end', 12],
    [/\blogs?\b|backup|analytics|cookie|audit trail/i, 'tech', 1, 'y', 'made', 3],
  ];
  function suggest(label) {
    var s = str(label);
    for (var i = 0; i < GUESS.length; i++) if (GUESS[i][0].test(s)) return { cat: GUESS[i][1], n: GUESS[i][2], unit: GUESS[i][3], from: GUESS[i][4], every: GUESS[i][5] };
    return { cat: 'other', n: 0, unit: '', from: 'made', every: 3 };
  }
  /** "6 months", "7 yrs", "30d", "2 weeks" -> {n, unit}; anything else null. */
  function parsePeriod(v) {
    var m = /^(\d{1,4})\s*(d|days?|w|wks?|weeks?|m|mo|mos|mths?|months?|y|yrs?|years?)$/i.exec(str(v).trim());
    if (!m) return null;
    var u = m[2].toLowerCase().charAt(0);
    return { n: Number(m[1]), unit: u };
  }
  function parseEvery(v) {
    var s = str(v).trim().toLowerCase();
    if (/^(monthly|every month)$/.test(s)) return 1;
    if (/^(quarterly|every quarter)$/.test(s)) return 3;
    if (/^(twice a year|half-?yearly|every six months|every 6 months)$/.test(s)) return 6;
    if (/^(yearly|annually|once a year|every year)$/.test(s)) return 12;
    return 0;
  }
  /** A row's own details. Refused with a reason, never quietly changed.
   *  `n: 0` is "not decided yet" - a gap the page keeps pointing at. */
  function cleanRow(b) {
    b = isObj(b) ? b : {};
    var label = field(b.label, LIMITS.label, 'What it is');
    if (!label) throw fail(400, 'Say what kind of data it is - “Rejected applicants’ CVs”.');
    var sug = suggest(label);
    if (b.cat !== undefined && b.cat !== '' && !inTable(CATS, b.cat)) throw fail(400, 'Pick what kind of data it is.');
    if (b.basis !== undefined && b.basis !== '' && !inTable(BASES, b.basis)) throw fail(400, 'Pick why it is kept.');
    var n = 0, unit = '';
    if (b.n !== undefined && b.n !== '' && b.n !== 0 && b.n !== '0') {
      var ns = typeof b.n === 'number' ? String(b.n) : str(b.n).trim();
      if (!/^\d{1,4}$/.test(ns)) throw fail(400, 'How long: a whole number, like 6.');
      n = Number(ns);
      if (!inTable(UNITS, b.unit)) throw fail(400, 'How long: days, weeks, months or years.');
      unit = b.unit;
      if (n > UNIT_MAX[unit]) throw fail(400, 'How long: ' + plural(UNIT_MAX[unit], labelOf(UNITS, unit)) + ' at most.');
    }
    var from = b.from === undefined || b.from === '' ? 'made' : b.from;
    if (!inTable(FROMS, from)) throw fail(400, 'Pick what the time is counted from.');
    var every = b.every === undefined || b.every === '' ? 3 : Number(b.every);
    if (!inTable(EVERY, every)) throw fail(400, 'Pick how often it is cleared out.');
    return { label: label, cat: b.cat ? b.cat : sug.cat, where: field(b.where, LIMITS.where, 'Where it lives'), basis: b.basis ? b.basis : '', n: n, unit: unit, from: from, every: every };
  }
  function periodSays(r) { return r && r.n > 0 ? plural(r.n, labelOf(UNITS, r.unit)) : ''; }
  /** "6 months after the relationship ended" - or '' when not decided. */
  function keepSays(r) { return r && r.n > 0 ? periodSays(r) + ' after ' + (labelOf(FROMS, r.from) || labelOf(FROMS, 'made')) : ''; }
  /** The day before which things are past their time, as of `today`. */
  function cutoff(r, today) {
    if (!r || !(r.n > 0) || !isDay(today)) return '';
    if (r.unit === 'd') return addDays(today, -r.n);
    if (r.unit === 'w') return addDays(today, -7 * r.n);
    return addMonths(today, r.unit === 'y' ? -12 * r.n : -r.n);
  }
  /** What a clear-out should delete, in one sentence. */
  function cutSays(from, cut) {
    var day = fullDay(cut);
    if (!day) return '';
    if (from === 'end') return 'Delete what belongs to anyone who left, or any account closed, before ' + day + '.';
    if (from === 'fy') return 'Delete what belongs to a financial year that ended before ' + day + '.';
    if (from === 'last') return 'Delete where the last contact was before ' + day + '.';
    return 'Delete what was collected before ' + day + '.';
  }
  /** What an approval covers of a row: what is kept, why, how long, from
   *  when and how often it is cleared - not where it lives or who owns it. */
  function print(r) { return [str(r.label), str(r.cat), str(r.basis), Number(r.n) || 0, str(r.unit), str(r.from), Number(r.every) || 0].join('|'); }

  function byName(table, key) {
    return function (a, b) { var x = norm(table[a][key]), y = norm(table[b][key]); return x < y ? -1 : x > y ? 1 : a < b ? -1 : a > b ? 1 : 0; };
  }
  function personIds(doc) {
    var p = isObj(doc && doc.people) ? doc.people : {};
    return Object.keys(p).filter(function (id) { return isPid(id) && isObj(p[id]); }).sort(byName(p, 'name'));
  }
  function rowIds(doc) {
    var t = isObj(doc && doc.rows) ? doc.rows : {};
    return Object.keys(t).filter(function (id) { return isRid(id) && isObj(t[id]); }).sort(byName(t, 'label'));
  }
  function nameOf(doc, pid) { return pid && own(doc.people, pid) && isObj(doc.people[pid]) ? str(doc.people[pid].name) || 'Someone' : 'Someone'; }
  function ownedBy(doc, pid) { return rowIds(doc).filter(function (id) { return doc.rows[id].pid === pid; }); }
  function evOf(doc) { return (Array.isArray(doc && doc.ev) ? doc.ev : []).filter(isObj); }
  function lastRun(doc, rid) { var ev = evOf(doc); for (var i = ev.length - 1; i >= 0; i--) if (ev[i].rid === rid) return ev[i]; return null; }
  function clash(doc, name, exceptId) {
    var n = norm(name);
    return personIds(doc).some(function (id) { return id !== exceptId && norm(doc.people[id].name) === n; });
  }
  function expired(doc, nowMs) {
    var at = Date.parse(doc && doc.updatedAt);
    return !isFinite(at) || nowMs - at > LIMITS.keepDays * 86400000;
  }
  function cleanBook(b) {
    b = isObj(b) ? b : {};
    var title = field(b.title, LIMITS.title, 'The name');
    if (!title) throw fail(400, 'Give the schedule a name - your company’s will do.');
    return { title: title };
  }

  /* ------------------------------------------------------------------ *
   * A clear-out, written the same way whoever does it
   * ------------------------------------------------------------------ */

  function runChange(doc, rid, a, ctx, by) {
    var r = doc.rows[rid], now = Number(ctx.now) || 0;
    if (!isDay(ctx.today)) throw fail(500, 'No day.');
    if (isObj(r.hold)) throw fail(409, 'That is on hold - nothing is deleted until the hold is lifted.', { code: 'hold' });
    if (!(r.n > 0)) throw fail(409, 'Nobody has said how long that is kept yet.');
    if (!inTable(RUNS, a.kind)) throw fail(400, 'Say what happened: deleted, or checked and nothing to delete.');
    var last = lastRun(doc, rid);
    if (last && last.d === ctx.today) throw fail(409, 'That was already cleared out today.', { code: 'already' });
    var c = a.kind === 'done' ? cleanCount(a.c) : 0, n = cleanSay(a.n);
    if (c > LIMITS.count) throw fail(400, 'How many: ' + LIMITS.count + ' at most.');
    var e = { t: a.kind, rid: rid, label: r.label, d: ctx.today, at: now, by: by, cut: cutoff(r, ctx.today), from: r.from, keep: periodSays(r) };
    if (c) e.c = c;
    if (n) e.n = n;
    var set = { ev: evOf(doc).concat([e]).slice(-LIMITS.ev) }, del = [];
    if (isObj(r.cant)) del.push('rows.' + rid + '.cant');
    return { set: set, del: del, e: e };
  }

  /* ------------------------------------------------------------------ *
   * The keeper's one door
   *
   * act(doc, action, ctx) -> {set: {'a.b': value}, del: ['a.c']}
   * ctx = {now, today, by (the keeper's first name), ids: [...], keys: [...]}
   * ------------------------------------------------------------------ */

  function act(doc, a, ctx) {
    a = isObj(a) ? a : {}; ctx = ctx || {};
    var now = Number(ctx.now) || 0, by = cleanName(ctx.by) || 'The keeper';
    var ids = (ctx.ids || []).slice(), keys = (ctx.keys || []).slice();
    var set = {}, del = [], ev = [];
    function E(t, o) { var e = { t: t, at: now, by: by }; for (var k in o) if (own(o, k) && o[k]) e[k] = o[k]; ev.push(e); }
    function out() { if (ev.length) set.log = (Array.isArray(doc.log) ? doc.log : []).concat(ev).slice(-LIMITS.log); return { set: set, del: del }; }
    function P(pid) { if (!isPid(pid) || !own(doc.people, pid) || !isObj(doc.people[pid])) throw fail(404, 'That person is not in this schedule.'); return doc.people[pid]; }
    function R(rid) { if (!isRid(rid) || !own(doc.rows, rid) || !isObj(doc.rows[rid])) throw fail(404, 'That is not in this schedule.'); return doc.rows[rid]; }
    function nextId(prefix) { var id = ids.shift(); if (typeof id !== 'string') throw fail(500, 'Out of ids.'); return prefix + id.replace(/^[a-z]/, ''); }
    function nextKey() { var k = keys.shift(); if (!isKey(k)) throw fail(500, 'Out of keys.'); return k; }

    switch (a.t) {
      case 'details': {
        set.title = cleanBook(a).title;
        return out();
      }
      case 'addpeople': {
        var names = Array.isArray(a.names) ? a.names : [];
        if (!names.length) throw fail(400, 'Type at least one name.');
        if (names.length > LIMITS.batch) throw fail(400, LIMITS.batch + ' people at a time, at most.');
        if (personIds(doc).length + names.length > LIMITS.people) throw fail(409, 'A schedule holds ' + LIMITS.people + ' people at most.');
        var seen = Object.create(null);
        names.forEach(function (raw) {
          var name = cleanPerson(raw);
          if (!name) throw fail(400, 'A name needs at least one letter.');
          if (clash(doc, name) || seen[norm(name)]) throw fail(409, name + ' is already in the schedule - add an initial to tell them apart.');
          seen[norm(name)] = 1;
          set['people.' + nextId('p')] = { name: name, ts: now, k: nextKey() };
        });
        return out();
      }
      case 'renameperson': {
        P(a.pid);
        var nm = cleanPerson(a.name);
        if (!nm) throw fail(400, 'A name needs at least one letter.');
        if (clash(doc, nm, a.pid)) throw fail(409, nm + ' is already in the schedule - add an initial to tell them apart.');
        set['people.' + a.pid + '.name'] = nm;
        return out();
      }
      case 'delperson': {
        var dp = P(a.pid), n = ownedBy(doc, a.pid).length;
        if (n) throw fail(409, dp.name + ' still looks after ' + plural(n, 'kind') + ' of data - give them to someone else first.');
        del.push('people.' + a.pid);
        return out();
      }
      case 'relink': {
        P(a.pid);
        set['people.' + a.pid + '.k'] = nextKey();
        return out();
      }
      case 'relinkok': {
        set['sign.k'] = nextKey();
        return out();
      }
      case 'addrows': {
        var rows = Array.isArray(a.rows) ? a.rows : [];
        if (!rows.length) throw fail(400, 'Add at least one kind of data.');
        if (rows.length > LIMITS.batch) throw fail(400, LIMITS.batch + ' at a time, at most.');
        if (rowIds(doc).length + rows.length > LIMITS.rows) throw fail(409, 'A schedule holds ' + LIMITS.rows + ' kinds of data at most.');
        if (!isDay(ctx.today)) throw fail(500, 'No day.');
        var made = Object.create(null);
        rows.forEach(function (raw) {
          raw = isObj(raw) ? raw : {};
          var r = cleanRow(raw), pid = '';
          if (raw.pid !== undefined && raw.pid !== '') { P(raw.pid); pid = raw.pid; }
          else if (raw.who !== undefined && raw.who !== '') {
            var who = cleanPerson(raw.who);
            if (!who) throw fail(400, 'A name needs at least one letter.');
            var key = norm(who);
            pid = made[key] || personIds(doc).filter(function (id) { return norm(doc.people[id].name) === key; })[0] || '';
            if (!pid) {
              if (personIds(doc).length + Object.keys(made).length >= LIMITS.people) throw fail(409, 'A schedule holds ' + LIMITS.people + ' people at most.');
              pid = nextId('p'); made[key] = pid;
              set['people.' + pid] = { name: who, ts: now, k: nextKey() };
            }
          }
          // A period that came from the table of starting points, not from
          // a person, says so until someone edits the row.
          if (raw.g && r.n > 0) r.g = 1;
          r.pid = pid; r.ts = now; r.since = ctx.today;
          set['rows.' + nextId('r')] = r;
        });
        E('add', { x: String(rows.length) });
        return out();
      }
      case 'editrow': {
        var cur = R(a.rid), e2 = cleanRow(a), nx = clone(cur);
        nx.label = e2.label; nx.cat = e2.cat; nx.where = e2.where; nx.basis = e2.basis; nx.n = e2.n; nx.unit = e2.unit; nx.from = e2.from; nx.every = e2.every;
        delete nx.g;
        set['rows.' + a.rid] = nx;
        if (print(cur) !== print(nx)) E('edit', { i: nx.label });
        return out();
      }
      case 'delrow': {
        var dr = R(a.rid);
        if (isObj(dr.hold)) throw fail(409, 'That is on hold - lift the hold first.');
        del.push('rows.' + a.rid);
        E('del', { i: dr.label });
        return out();
      }
      case 'assign': {
        var ar = R(a.rid), to = '';
        if (a.pid !== undefined && a.pid !== '') { to = a.pid; P(to); }
        if ((ar.pid || '') === to) return out();
        set['rows.' + a.rid + '.pid'] = to;
        if (isObj(ar.cant)) del.push('rows.' + a.rid + '.cant');
        E('assign', { i: ar.label, p: to ? nameOf(doc, to) : '' });
        return out();
      }
      case 'hold': {
        var hr = R(a.rid), why = cleanSay(a.why);
        if (isObj(hr.hold)) throw fail(409, 'That is already on hold.', { code: 'already' });
        if (!why) throw fail(400, 'Say why it is on hold - “Open dispute, per the lawyers”.');
        set['rows.' + a.rid + '.hold'] = { why: why, at: now, by: by, d: isDay(ctx.today) ? ctx.today : '' };
        E('hold', { i: hr.label, x: why });
        return out();
      }
      case 'unhold': {
        var ur = R(a.rid);
        if (!isObj(ur.hold)) throw fail(409, 'That is not on hold.');
        del.push('rows.' + a.rid + '.hold');
        E('unhold', { i: ur.label });
        return out();
      }
      case 'run': {
        R(a.rid);
        var rc = runChange(doc, a.rid, a, ctx, by);
        set.ev = rc.set.ev; del = del.concat(rc.del);
        E('run', { i: rc.e.label, x: a.kind });
        return out();
      }
      case 'undorun': {
        var or = R(a.rid), all = evOf(doc), at = -1;
        for (var i = all.length - 1; i >= 0; i--) if (all[i].rid === a.rid) { at = i; break; }
        if (at < 0) throw fail(409, 'Nothing has been cleared out there yet.');
        set.ev = all.slice(0, at).concat(all.slice(at + 1));
        E('undo', { i: or.label });
        return out();
      }
      case 'clearcant': {
        var cr = R(a.rid);
        if (isObj(cr.cant)) del.push('rows.' + a.rid + '.cant');
        return out();
      }
      default:
        throw fail(400, 'That is not something a schedule does.');
    }
  }

  /* ------------------------------------------------------------------ *
   * What an owner does through their own link - about the rows they look
   * after and nothing else.
   * ------------------------------------------------------------------ */

  function mine(doc, pid, a, ctx) {
    a = isObj(a) ? a : {}; ctx = ctx || {};
    var now = Number(ctx.now) || 0;
    if (!isPid(pid) || !own(doc.people, pid) || !isObj(doc.people[pid])) throw fail(404, 'That is not on your list.');
    var r = isRid(a.rid) && own(doc.rows, a.rid) && isObj(doc.rows[a.rid]) ? doc.rows[a.rid] : null;
    if (!r || r.pid !== pid) throw fail(404, 'That is not on your list.');
    var who = nameOf(doc, pid), set = {}, del = [], e = null;
    switch (a.t) {
      case 'run': {
        var rc = runChange(doc, a.rid, a, ctx, who);
        set = rc.set; del = rc.del;
        e = { t: 'run', i: r.label, x: a.kind };
        break;
      }
      case 'cant': {
        var n = cleanSay(a.n);
        if (!n) throw fail(400, 'Say what is in the way - “No admin access to the old drive”.');
        set['rows.' + a.rid + '.cant'] = { n: n, at: now, by: who };
        e = { t: 'cant', i: r.label };
        break;
      }
      case 'uncant':
        if (isObj(r.cant)) del.push('rows.' + a.rid + '.cant');
        break;
      default:
        throw fail(400, 'That is not something your list does.');
    }
    if (e) { e.at = now; e.by = who; set.log = (Array.isArray(doc.log) ? doc.log : []).concat([e]).slice(-LIMITS.log); }
    return { set: set, del: del };
  }

  /* ------------------------------------------------------------------ *
   * What the approver does through their link: approve the schedule as it
   * stands, or ask for changes. Nothing else.
   * ------------------------------------------------------------------ */

  function sign(doc, a, ctx) {
    a = isObj(a) ? a : {}; ctx = ctx || {};
    var now = Number(ctx.now) || 0, name = cleanPerson(a.name);
    if (!name) throw fail(400, 'Type your name, so the approval says whose it is.');
    var set = {}, del = [], ids = rowIds(doc), e;
    switch (a.t) {
      case 'approve': {
        if (!ids.length) throw fail(409, 'There is nothing in the schedule to approve yet.');
        var gaps = ids.filter(function (id) { return !(doc.rows[id].n > 0); }).length;
        if (gaps) throw fail(409, plural(gaps, 'kind') + ' of data ' + (gaps === 1 ? 'has' : 'have') + ' no period yet - that has to be decided before the schedule can be approved.');
        if (!isDay(ctx.today)) throw fail(500, 'No day.');
        var fp = {};
        ids.forEach(function (id) { fp[id] = print(doc.rows[id]); });
        set.approval = { at: now, d: ctx.today, by: name, fp: fp };
        del.push('review');
        e = { t: 'approve', x: String(ids.length) };
        break;
      }
      case 'ask': {
        var n = cleanSay(a.n);
        if (!n) throw fail(400, 'Say what should change.');
        set.review = { at: now, by: name, n: n };
        e = { t: 'ask' };
        break;
      }
      default:
        throw fail(400, 'That is not something an approval does.');
    }
    e.at = now; e.by = name;
    set.log = (Array.isArray(doc.log) ? doc.log : []).concat([e]).slice(-LIMITS.log);
    return { set: set, del: del };
  }

  /** Apply {set, del} to a copy of a document - what the store does. */
  function patch(doc, change) {
    var next = clone(doc);
    Object.keys(change.set || {}).forEach(function (k) { var p = k.split('.'), at = next; for (var i = 0; i < p.length - 1; i++) { if (!isObj(at[p[i]])) at[p[i]] = {}; at = at[p[i]]; } at[p[p.length - 1]] = clone(change.set[k]); });
    (change.del || []).forEach(function (k) { var p = k.split('.'), at = next; for (var i = 0; i < p.length - 1; i++) { if (!isObj(at[p[i]])) return; at = at[p[i]]; } delete at[p[p.length - 1]]; });
    return next;
  }

  /* ------------------------------------------------------------------ *
   * What each side is shown
   *
   * view(doc, who): who = {role: 'host'} | {role: 'owner', pid} |
   * {role: 'approver'}. Shaped like the document, so the page runs the
   * same `state` on it. The keeper gets the schedule (never a key hash or
   * an account tag). AN OWNER GETS THEIR OWN ROWS and the evidence for
   * them: no other owner, no other row, no log, no link key. THE APPROVER
   * GETS THE SCHEDULE TO READ - rows, owners' names, the approval - and
   * no evidence, no log, no link key.
   * ------------------------------------------------------------------ */

  function view(doc, who) {
    var role = who.role === 'host' ? 'host' : who.role === 'approver' ? 'approver' : 'owner';
    var v = { id: doc.id, role: role, t: String(doc.v || 0), title: str(doc.title), host: { name: str(doc.host && doc.host.name) }, people: {}, rows: {}, ev: [] };
    var ap = isObj(doc.approval) ? doc.approval : null;
    if (role === 'host') {
      personIds(doc).forEach(function (pid) { v.people[pid] = clone(doc.people[pid]); });
      rowIds(doc).forEach(function (rid) { v.rows[rid] = clone(doc.rows[rid]); });
      v.ev = evOf(doc).map(clone);
      v.log = (Array.isArray(doc.log) ? doc.log : []).filter(isObj).map(clone);
      v.sign = { k: str(doc.sign && doc.sign.k) };
      if (ap) v.approval = clone(ap);
      if (isObj(doc.review)) v.review = clone(doc.review);
      v.you = { name: v.host.name };
      return v;
    }
    if (role === 'approver') {
      rowIds(doc).forEach(function (rid) {
        var r = doc.rows[rid], o = { label: str(r.label), cat: r.cat, where: str(r.where), basis: str(r.basis), n: Number(r.n) || 0, unit: str(r.unit), from: r.from, every: r.every, pid: str(r.pid), since: str(r.since) };
        if (r.g) o.g = 1;
        if (isObj(r.hold)) o.hold = { why: str(r.hold.why), at: r.hold.at, by: str(r.hold.by), d: str(r.hold.d) };
        v.rows[rid] = o;
        if (o.pid && own(doc.people, o.pid)) v.people[o.pid] = { name: nameOf(doc, o.pid) };
      });
      if (ap) v.approval = clone(ap);
      if (isObj(doc.review)) v.review = clone(doc.review);
      v.you = { approver: true };
      return v;
    }
    var pid = who.pid, p = doc.people[pid];
    v.people[pid] = { name: str(p.name) };
    ownedBy(doc, pid).forEach(function (rid) { v.rows[rid] = clone(doc.rows[rid]); });
    v.ev = evOf(doc).filter(function (e) { return own(v.rows, e.rid); }).map(clone);
    v.you = { pid: pid, name: str(p.name) };
    return v;
  }

  /* ------------------------------------------------------------------ *
   * Everything worked out from a schedule (nothing here is stored)
   * ------------------------------------------------------------------ */

  /** Is the schedule approved as it stands? */
  function approvalOf(doc) {
    var ap = isObj(doc.approval) && isObj(doc.approval.fp) ? doc.approval : null, ids = rowIds(doc);
    if (!ap) return { status: 'none', changed: ids, at: 0, d: '', by: '', ref: '' };
    var changed = ids.filter(function (id) { return !own(ap.fp, id) || ap.fp[id] !== print(doc.rows[id]); });
    var gone = Object.keys(ap.fp).filter(function (id) { return !own(doc.rows, id); }).length;
    return { status: changed.length || gone ? 'changed' : 'ok', changed: changed, gone: gone, at: Number(ap.at) || 0, d: str(ap.d), by: str(ap.by), ref: approvalRef(doc.id, ap) };
  }

  function state(doc, today) {
    var people = [], byPid = {}, rows = [], tot = { people: 0, rows: 0, due: 0, late: 0, soon: 0, hold: 0, gaps: 0, noowner: 0, cant: 0, guessed: 0, ev: evOf(doc).length };
    var ap = approvalOf(doc), changed = {};
    ap.changed.forEach(function (id) { changed[id] = 1; });
    personIds(doc).forEach(function (pid) {
      var row = { pid: pid, name: nameOf(doc, pid), rows: [], due: 0, late: 0 };
      people.push(row); byPid[pid] = row; tot.people++;
    });
    var lastBy = {};
    evOf(doc).forEach(function (e) { lastBy[e.rid] = e; });
    rowIds(doc).forEach(function (rid) {
      var r = doc.rows[rid], holder = r.pid && byPid[r.pid] ? byPid[r.pid] : null, last = lastBy[rid] || null;
      var every = inTable(EVERY, r.every) ? r.every : 3;
      var row = {
        rid: rid, label: str(r.label), cat: inTable(CATS, r.cat) ? r.cat : 'other', where: str(r.where), basis: str(r.basis), n: Number(r.n) || 0, unit: str(r.unit), from: inTable(FROMS, r.from) ? r.from : 'made', every: every,
        pid: holder ? r.pid : '', g: Boolean(r.g), hold: isObj(r.hold) ? r.hold : null, cant: isObj(r.cant) ? r.cant : null, last: last, changed: Boolean(changed[rid]), due: '', days: 0, status: 'ok', cut: '',
      };
      var start = isDay(r.since) ? r.since : today;
      if (row.hold) { row.status = 'hold'; tot.hold++; }
      else if (!(row.n > 0)) { row.status = 'gap'; tot.gaps++; }
      else if (isDay(today)) {
        row.due = last && isDay(last.d) ? addMonths(last.d, every) : start;
        row.days = dayDiff(today, row.due);
        row.cut = cutoff(row, today);
        if (row.days > 0) { row.status = 'late'; tot.late++; tot.due++; }
        else if (row.days === 0) { row.status = 'due'; tot.due++; }
        else if (row.days >= -LIMITS.soon) { row.status = 'soon'; tot.soon++; }
      }
      if (!row.pid) tot.noowner++;
      if (row.cant) tot.cant++;
      if (row.g) tot.guessed++;
      tot.rows++;
      rows.push(row);
      if (holder) { holder.rows.push(row); if (row.status === 'late' || row.status === 'due') holder.due++; if (row.status === 'late') holder.late++; }
    });
    var todo = rows.filter(function (r) { return r.status === 'late' || r.status === 'due'; }).sort(function (a, b) { return b.days - a.days || (a.label < b.label ? -1 : 1); });
    var soon = rows.filter(function (r) { return r.status === 'soon'; }).sort(function (a, b) { return b.days - a.days; });
    return { people: people, byPid: byPid, rows: rows, tot: tot, todo: todo, soon: soon, approval: ap };
  }

  /** "12 days late" / "Due today" / "Due in 5 days" / "On hold" / ... */
  function rowChip(r) {
    if (r.status === 'hold') return { k: 's-way', label: 'On hold' };
    if (r.status === 'gap') return { k: 's-late', label: 'No period yet' };
    if (r.status === 'late') return { k: 's-due', label: plural(r.days, 'day') + ' late' };
    if (r.status === 'due') return { k: 's-late', label: r.last ? 'Due today' : 'First clear-out due' };
    if (r.status === 'soon') return { k: 's-late', label: r.days === -1 ? 'Due tomorrow' : 'Due in ' + (-r.days) + ' days' };
    return { k: 's-ok', label: r.due ? 'Next ' + shortDay(r.due) : 'Up to date' };
  }

  /* ------------------------------------------------------------------ *
   * References: one for each clear-out, one for an approval. Worked out
   * from what was recorded, so both copies of a record carry the same
   * one. A reference, not a signature.
   * ------------------------------------------------------------------ */

  var REF_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  function fnv(s, seed) { var h = seed >>> 0; for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; } return h; }
  function ref(prefix, s) {
    var a = fnv(s, 2166136261), b = fnv(s, 84696351), out = '';
    for (var i = 0; i < 4; i++) { out += REF_CHARS[a & 31]; a >>>= 5; }
    out += '-';
    for (var j = 0; j < 4; j++) { out += REF_CHARS[b & 31]; b >>>= 5; }
    return prefix + '-' + out;
  }
  function evRef(id, e) { return ref('SH', [id, e.rid, e.t, e.d, e.at, e.by, e.cut, e.c || 0].join('|')); }
  function approvalRef(id, ap) { return ref('AP', id + '|' + ap.at + '|' + ap.by + '|' + Object.keys(ap.fp).sort().map(function (k) { return k + '=' + ap.fp[k]; }).join(';')); }
  /** One clear-out, in words. */
  function evSays(e) {
    var what = str(e.label), day = fullDay(str(e.d)), cut = fullDay(str(e.cut));
    var head = e.t === 'none' ? 'Checked, nothing to delete' : 'Deleted' + (e.c ? ' ' + plural(e.c, 'record') : '');
    return what + ' - ' + head.charAt(0).toLowerCase() + head.slice(1) + (cut ? ' (everything from before ' + cut + ', kept ' + str(e.keep) + ')' : '') + ' - ' + (str(e.by) || 'Someone') + ', ' + day + (e.n ? ' - “' + e.n + '”' : '');
  }

  /* ------------------------------------------------------------------ *
   * The reminder for an owner. Shred sends nothing: the keeper copies it.
   * ------------------------------------------------------------------ */

  function nudge(v, pid, today, link) {
    var st = state(v, today), p = st.byPid[pid];
    if (!p) return { stage: '', text: '' };
    var due = p.rows.filter(function (r) { return r.status === 'late' || r.status === 'due'; });
    var keeper = str(v.host && v.host.name) || 'the office', name = first(p.name);
    if (!due.length) {
      return { stage: 'hello', text: 'Hi ' + name + ' - you look after ' + plural(p.rows.length, 'kind') + ' of data on our retention schedule' + (p.rows.length ? ': ' + listOf(p.rows.map(function (r) { return r.label; })) : '') + '. Your own list, with what is due and when, is here: ' + link + '\nThanks - ' + keeper };
    }
    var worst = due.reduce(function (m, r) { return Math.max(m, r.days); }, 0), what = listOf(due.map(function (r) { return r.label; }));
    if (worst > 30) return { stage: 'firm', text: 'Hi ' + name + ' - ' + (due.length === 1 ? 'one clear-out is' : due.length + ' clear-outs are') + ' now more than a month overdue: ' + what + '. Could you do ' + (due.length === 1 ? 'it' : 'them') + ' this week - or say on your list what is in the way, so I can help? ' + link + '\nThanks - ' + keeper };
    return { stage: 'due', text: 'Hi ' + name + ' - ' + (due.length === 1 ? 'one clear-out is' : due.length + ' clear-outs are') + ' due: ' + what + '. Your list says exactly what to delete, and takes a minute to tick off: ' + link + '\nThanks - ' + keeper };
  }

  /* ------------------------------------------------------------------ *
   * In and out: a pasted list, and the two CSVs
   * ------------------------------------------------------------------ */

  /** A pasted list, one kind of data to a line: what it is, then - split
   *  by commas or tabs - how long it is kept ("6 months"), where it lives
   *  and who looks after it. A line with no period gets the starting
   *  point for what it sounds like, marked as suggested. A line that
   *  cannot be read is reported, not dropped quietly. */
  function parseRows(text) {
    var out = { rows: [], errors: [] };
    str(text).split(/\r?\n/).forEach(function (raw, i) {
      if (!raw.trim()) return;
      var cells = raw.split(/\t|,/).map(function (c) { return c.trim().replace(/^"(.*)"$/, '$1').trim(); });
      if (i === 0 && !/\d/.test(raw) && /\b(data|record|retention|period|owner|category)\b/i.test(raw) && cells.length > 1) return; // a header row
      try {
        var row = { label: cells[0], where: '', who: '' }, period = null, every = 0, rest = [];
        cells.slice(1).forEach(function (c) {
          if (!c) { rest.push(''); return; }
          var p = parsePeriod(c), ev = parseEvery(c);
          if (p && !period) period = p;
          else if (ev && !every) every = ev;
          else rest.push(c);
        });
        while (rest.length > 2 && rest[0] === '') rest.shift();
        if (rest.length > 2) throw fail(400, 'Too many columns - what it is, how long, where it lives, who looks after it.');
        row.where = rest[0] || ''; row.who = rest[1] || '';
        var sug = suggest(row.label);
        if (period) { row.n = period.n; row.unit = period.unit; row.from = sug.from; }
        else if (sug.n) { row.n = sug.n; row.unit = sug.unit; row.from = sug.from; row.g = 1; }
        row.every = every || sug.every;
        var r = cleanRow(row);
        if (row.g) r.g = 1;
        r.who = row.who ? cleanPerson(row.who) : '';
        if (row.who && !r.who) throw fail(400, 'A name needs at least one letter.');
        out.rows.push(r);
      } catch (e) { out.errors.push({ line: i + 1, why: e.expose ? e.message : 'Could not read that line.' }); }
    });
    return out;
  }
  // A cell a spreadsheet would run as a formula is opened with an apostrophe.
  function cell(v) { var s = str(v); if (/^[=+\-@\t\r]/.test(s)) s = '\'' + s; return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; }
  function toCsv(rows) { return rows.map(function (r) { return r.map(cell).join(','); }).join('\r\n') + '\r\n'; }
  function csvPlan(doc, today) {
    var st = state(doc, today), rows = [['Kind of data', 'Category', 'Where it lives', 'Why it is kept', 'Kept for', 'Counted from', 'Cleared out', 'Owner', 'Status', 'Next clear-out', 'Last clear-out', 'Approved', 'Hold']];
    st.rows.forEach(function (r) {
      rows.push([r.label, labelOf(CATS, r.cat), r.where, labelOf(BASES, r.basis), periodSays(r) + (r.g ? ' (suggested)' : ''), r.n ? 'After ' + labelOf(FROMS, r.from) : '', labelOf(EVERY, r.every), r.pid ? st.byPid[r.pid].name : '', rowChip(r).label, r.due, r.last ? str(r.last.d) : '', st.approval.status === 'none' ? 'no' : r.changed ? 'changed since' : 'yes', r.hold ? r.hold.why : '']);
    });
    return toCsv(rows);
  }
  function csvEv(doc) {
    var rows = [['Reference', 'Date', 'Kind of data', 'What happened', 'Records', 'Everything from before', 'Kept for', 'Done by', 'Note']];
    evOf(doc).forEach(function (e) {
      rows.push([evRef(doc.id, e), str(e.d), str(e.label), labelOf(RUNS, e.t), e.c ? String(e.c) : '', str(e.cut), str(e.keep), str(e.by), str(e.n)]);
    });
    return toCsv(rows);
  }

  /** One event, in words. */
  function logLine(e) {
    var i = str(e.i), p = str(e.p), by = str(e.by) || 'Someone';
    switch (e.t) {
      case 'add': return by + ' added ' + plural(Number(e.x) || 1, 'kind') + ' of data';
      case 'edit': return by + ' changed ' + i;
      case 'del': return by + ' took ' + i + ' off the schedule';
      case 'assign': return p ? i + ' is now looked after by ' + p : i + ' has no owner now';
      case 'hold': return by + ' put ' + i + ' on hold' + (e.x ? ' - “' + str(e.x) + '”' : '');
      case 'unhold': return by + ' lifted the hold on ' + i;
      case 'run': return by + (e.x === 'none' ? ' checked ' + i + ' - nothing to delete' : ' cleared out ' + i);
      case 'undo': return by + ' took back the last clear-out of ' + i;
      case 'cant': return by + ' could not clear out ' + i;
      case 'approve': return by + ' approved the schedule (' + plural(Number(e.x) || 0, 'kind') + ' of data)';
      case 'ask': return by + ' asked for changes before approving';
      default: return '';
    }
  }

  return {
    LIMITS: LIMITS, HOST_ONLY: HOST_ONLY, CATS: CATS, BASES: BASES, UNITS: UNITS, UNIT_MAX: UNIT_MAX, FROMS: FROMS, EVERY: EVERY, RUNS: RUNS,
    fail: fail, own: own, isObj: isObj, clone: clone, labelOf: labelOf, inTable: inTable,
    str: str, line: line, esc: esc, norm: norm, cleanName: cleanName, refuse: refuse, field: field, cleanPerson: cleanPerson, cleanSay: cleanSay, cleanCount: cleanCount,
    plural: plural, initials: initials, first: first, listOf: listOf,
    isDay: isDay, dayDiff: dayDiff, addDays: addDays, addMonths: addMonths, dayOf: dayOf, sayDay: sayDay, shortDay: shortDay, fullDay: fullDay,
    newId: newId, isGid: isGid, isPid: isPid, isRid: isRid, isKey: isKey, mineLink: mineLink, parseMine: parseMine, okLink: okLink, parseOk: parseOk,
    suggest: suggest, parsePeriod: parsePeriod, parseEvery: parseEvery, cleanRow: cleanRow, cleanBook: cleanBook, periodSays: periodSays, keepSays: keepSays, cutoff: cutoff, cutSays: cutSays, print: print,
    personIds: personIds, rowIds: rowIds, nameOf: nameOf, ownedBy: ownedBy, evOf: evOf, lastRun: lastRun, clash: clash, expired: expired,
    act: act, mine: mine, sign: sign, patch: patch, view: view, approvalOf: approvalOf, state: state, rowChip: rowChip,
    evRef: evRef, approvalRef: approvalRef, evSays: evSays, nudge: nudge, parseRows: parseRows, csvPlan: csvPlan, csvEv: csvEv, logLine: logLine,
  };
});
