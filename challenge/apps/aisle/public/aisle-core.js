/* Aisle - the rules, in one file, run three times: in the page
 * (window.AisleCore), on the server and in the tests (require).
 *
 * A COUNT is a stock count: a name, the sections of the shop, the items in
 * each (a name, maybe a code, maybe how many the books say and what one
 * costs), the phones that joined, and every number anyone counted.
 *
 * What is decided here: what a count, a section and an item may hold; how a
 * pasted stock list is read; when an item is done (it matches the books, or
 * two counts agree) and when it needs counting again; who may count,
 * settle or reopen; what each phone is shown (a counter is NEVER sent a
 * cost, and in a blind count never what the books say nor anyone else's
 * number); the report (differences, stock at cost, shrink); the CSV; and
 * the words.
 *
 * NO CLOCK AND NO DICE: "now" and the dice for every new id are handed in
 * (tested), so the same input gives the same answer on every phone and on
 * the server.
 *
 * NOTHING ABOUT A PERSON BUT A FIRST NAME: every text field passes `refuse`
 * (no email address, no link, no markup; no long numbers outside an item's
 * own name and code).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.AisleCore = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var LIMITS = {
    name: 20,        // a first name (the organizer, a phone that joined)
    title: 60,       // "Year-end count 2026"
    section: 30,     // "Back room"
    item: 60,        // "Soy candle, cedar, 8 oz"
    sku: 24,         // a code or a barcode
    items: 300,      // items in one count (refused, never cut)
    sections: 24,    // sections in one count
    found: 40,       // items counters may add that were not on the list
    members: 40,     // phones that may join one count
    qty: 99999,      // the most of one thing
    cost: 9999999,   // the most one unit can cost, in cents ($99,999.99)
    paste: 40000,    // characters in one pasted list
    batch: 60,       // counts sent in one go (a phone back from no signal)
    keepDays: 30,    // kept this long after its last change
  };
  var HOST_ONLY = 'Only the organizer of this count can do that.';
  var CLOSED = 'This count is closed. The organizer can open it again.';
  var DONE = 'That one is settled. Only the organizer can reopen it.';
  var QTY = 'A count is a whole number from 0 to 99,999.';
  var DEFAULT_SECTION = 'Shop floor';

  function fail(status, message, extra) {
    var e = new Error(message);
    e.status = status; e.expose = true;
    if (extra) for (var k in extra) if (Object.prototype.hasOwnProperty.call(extra, k)) e[k] = extra[k];
    return e;
  }
  function own(o, k) { return Boolean(o) && typeof o === 'object' && Object.prototype.hasOwnProperty.call(o, k); }
  function isObj(v) { return Boolean(v) && typeof v === 'object' && !Array.isArray(v); }
  function clone(v) { return v === undefined ? v : JSON.parse(JSON.stringify(v)); }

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
  function norm(v) { return line(v, 120).toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^\p{L}\p{Nd}]+/gu, ' ').trim(); }
  /** A person's first name: letters only. */
  function cleanName(v) {
    var s = line(v, LIMITS.name * 2).replace(/[^\p{L}\p{M}' ’.-]/gu, ' ').replace(/\s+/g, ' ').replace(/^[ '.’-]+|[ '.’-]+$/g, '').trim();
    s = Array.from(s).slice(0, LIMITS.name).join('').trim();
    return /\p{L}/u.test(s) ? s : '';
  }
  /** Why a piece of free text is not kept - or ''. Aisle collects no email
   *  address, no phone number and nothing else about a person, and this is
   *  where that is held. `stock` is an item's own name or code, where a long
   *  number is a barcode or a pack size, not a phone number. */
  function refuse(v, stock) {
    var s = str(v);
    if (/[@＠﹫]/.test(s)) return 'No email addresses, please - Aisle keeps stock and first names only.';
    if (/[a-z][a-z0-9+.-]*:\/\/|\bwww\./i.test(s)) return 'No links, please.';
    if (!stock && /\p{Nd}(?:[\s.\-()]*\p{Nd}){6}/u.test(s)) return 'No phone numbers or long numbers, please.';
    if (/[<>]/.test(s)) return 'No markup, please.';
    return '';
  }
  /** A text field: refused with a reason, or cleaned to `max`. */
  function field(v, max, label, stock) {
    var why = refuse(v, stock);
    if (why) throw fail(400, (label ? label + ': ' : '') + why);
    return line(v, max);
  }
  /** An item's code: letters, digits and . _ / - only. */
  function cleanSku(v) {
    var s = line(v, LIMITS.sku * 2).replace(/\s+/g, '');
    if (s && !/^[\p{L}\p{Nd}._\/#-]+$/u.test(s)) throw fail(400, 'A code is letters, numbers, dots and dashes only.');
    return Array.from(s).slice(0, LIMITS.sku).join('');
  }
  function plural(n, one, many) { return n + ' ' + (n === 1 ? one : (many || one + 's')); }
  function list(a) { return a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1]; }

  /* ------------------------------------------------------------------ *
   * Ids, codes, numbers, money
   * ------------------------------------------------------------------ */

  var ID_CHARS = 'abcdefghijkmnpqrstuvwxyz23456789';
  function newId(rand, n, prefix) { var s = prefix || ''; for (var i = 0; i < (n || 8); i++) s += ID_CHARS[rand(ID_CHARS.length)]; return s; }
  /** A new id that is not already a key of `map`. */
  function freshId(rand, n, prefix, map) { var id = newId(rand, n, prefix); for (var i = 0; i < 50 && own(map, id); i++) id = newId(rand, n, prefix); if (own(map, id)) throw fail(503, 'Could not make an id. Try again.'); return id; }
  function isId(v) { return typeof v === 'string' && /^[a-z][a-z0-9]{5,24}$/.test(v); }
  // No 0/O, 1/I: a code is read out across a shop and typed with thumbs.
  var CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  var CODE_LEN = 6;
  function normalizeCode(v) { return str(v).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12); }
  function isCode(v) { return typeof v === 'string' && v.length === CODE_LEN && v.split('').every(function (c) { return CODE_ALPHABET.indexOf(c) >= 0; }); }
  function formatCode(v) { var c = normalizeCode(v); return c.slice(0, 3) + '-' + c.slice(3); }
  function isGid(v) { return typeof v === 'string' && /^[A-Za-z0-9_-]{16}$/.test(v); }
  function isTag(v) { return typeof v === 'string' && /^[A-Za-z0-9_-]{32}$/.test(v); }
  function intIn(v, lo, hi, dflt) {
    var n = typeof v === 'string' && /^\d{1,7}$/.test(v.trim()) ? Number(v.trim()) : v;
    return typeof n === 'number' && Number.isInteger(n) && n >= lo && n <= hi ? n : dflt;
  }
  /** "$4.50", "4.5", "1,200" -> cents; null when it is not money. */
  function toCents(v) {
    if (typeof v === 'number') v = isFinite(v) ? String(v) : '';
    var s = str(v).trim().replace(/^\$\s*/, '').replace(/,(?=\d{3}(\D|$))/g, '');
    if (!/^\d{1,7}(\.\d{1,4})?$/.test(s)) return null;
    var c = Math.round(Number(s) * 100);
    return c >= 0 && c <= LIMITS.cost ? c : null;
  }
  /** Cents -> "$1,234.50" (and "-$12.00"). */
  function money(cents) {
    var n = Math.round(Number(cents) || 0), neg = n < 0;
    n = Math.abs(n);
    var whole = String(Math.floor(n / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    var c = String(n % 100);
    return (neg ? '-' : '') + '$' + whole + '.' + (c.length < 2 ? '0' + c : c);
  }
  function signed(n) { return (n > 0 ? '+' : '') + n; }
  function expired(doc, nowMs) {
    var at = Date.parse(doc && doc.updatedAt);
    return !isFinite(at) || nowMs - at > LIMITS.keepDays * 86400000;
  }

  /* ------------------------------------------------------------------ *
   * A pasted stock list
   *
   * One item to a line: the name, how many the books say, what one costs -
   * split by tabs (a spreadsheet), semicolons or commas. Both numbers are
   * optional. A code may come first. A line that starts with # or ends with
   * a colon names the section for the lines under it.
   *
   *   parseList(text) -> {rows: [{n, k, b, c, sec, line}], skipped: [{line,
   *   text, why}]}   (b and c are undefined when not given)
   * ------------------------------------------------------------------ */

  var NUM = /^\$?\s*\d[\d,]*(\.\d+)?$/;
  var HEADER_WORDS = ['item', 'items', 'name', 'product', 'description', 'sku', 'code', 'barcode', 'qty', 'quantity', 'on hand', 'stock', 'count', 'cost', 'unit cost', 'price', 'expected', 'books'];
  /** Split on one delimiter, minding "quoted, fields" (and "" inside them). */
  function splitOn(s, d) {
    var out = [], cur = '', q = false;
    for (var i = 0; i < s.length; i++) {
      var ch = s[i];
      if (q) { if (ch === '"') { if (s[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += ch; }
      else if (ch === '"' && cur.trim() === '') { q = true; cur = ''; }
      else if (ch === d) { out.push(cur); cur = ''; }
      else cur += ch;
    }
    out.push(cur);
    return out;
  }
  function splitLine(s) {
    var parts;
    if (s.indexOf('\t') >= 0) parts = splitOn(s, '\t');
    else if (s.indexOf(';') >= 0) parts = splitOn(s, ';');
    else parts = splitOn(s.replace(/\$\s*(\d{1,3}),(\d{3})(?!\d)/g, '$$$1$2'), ',');
    return parts.map(function (p) { return p.trim(); });
  }
  function parseList(text) {
    var rows = [], skipped = [], sec = '', first = true;
    str(text).slice(0, LIMITS.paste).split(/\r?\n/).forEach(function (raw, idx) {
      var s = raw.replace(INVISIBLE, '').trim();
      if (!s) return;
      var no = idx + 1;
      var head = /^#+\s*(.+)$/.exec(s) || /^\[(.+)\]$/.exec(s) || (/^[^,;\t]+:$/.test(s) ? [s, s.slice(0, -1)] : null);
      if (head) { sec = line(head[1].replace(/:$/, ''), LIMITS.section); first = false; return; }
      var f = splitLine(s);
      while (f.length > 1 && f[f.length - 1] === '') f.pop();
      if (first) {
        first = false;
        if (f.length > 1 && f.every(function (x) { return !NUM.test(x); }) && f.some(function (x) { return HEADER_WORDS.indexOf(norm(x)) >= 0; })) return;
      }
      var nums = [];
      while (f.length > 1 && nums.length < 2 && NUM.test(f[f.length - 1])) nums.unshift(f.pop());
      var b, c;
      if (nums.length === 2) { b = nums[0]; c = nums[1]; }
      else if (nums.length === 1) { if (/[$.]/.test(nums[0])) c = nums[0]; else b = nums[0]; }
      var row = { sec: sec, line: no };
      if (b !== undefined) {
        var bn = intIn(b.replace(/,/g, ''), 0, LIMITS.qty, null);
        if (bn === null) { skipped.push({ line: no, text: line(s, 80), why: 'the number on the books must be a whole number up to 99,999' }); return; }
        row.b = bn;
      }
      if (c !== undefined) {
        var cn = toCents(c);
        if (cn === null) { skipped.push({ line: no, text: line(s, 80), why: 'the cost is not an amount of money' }); return; }
        row.c = cn;
      }
      f = f.filter(function (x) { return x !== ''; });
      var k = '';
      if (f.length > 1 && /^[\p{L}\p{Nd}._\/#-]{2,24}$/u.test(f[0]) && /\p{Nd}/u.test(f[0])) k = f.shift();
      var n = line(f.join(', '), LIMITS.item);
      if (!n || !/[\p{L}\p{Nd}]/u.test(n)) { skipped.push({ line: no, text: line(s, 80), why: 'no item name' }); return; }
      row.n = n; row.k = k;
      rows.push(row);
    });
    return { rows: rows, skipped: skipped };
  }

  /* ------------------------------------------------------------------ *
   * What a count may hold
   * ------------------------------------------------------------------ */

  function cleanCount(b) {
    b = isObj(b) ? b : {};
    var title = field(b.title, LIMITS.title, 'The name');
    if (!title) throw fail(400, 'Give the count a name - “Year-end count”.');
    return { title: title, blind: b.blind !== false };
  }
  function byOrder(map) {
    var m = isObj(map) ? map : {};
    return Object.keys(m).filter(function (id) { return isObj(m[id]); }).sort(function (x, y) { return (m[x].o || 0) - (m[y].o || 0) || (m[x].ts || 0) - (m[y].ts || 0) || (x < y ? -1 : x > y ? 1 : 0); });
  }
  function secIds(doc) { return byOrder(doc && doc.secs); }
  function itemIds(doc) { return byOrder(doc && doc.items); }
  function secName(doc, sid) { return sid && own(doc.secs, sid) && isObj(doc.secs[sid]) ? str(doc.secs[sid].name) || 'A section' : 'A section'; }
  function findSec(doc, name) { var n = norm(name); return secIds(doc).filter(function (id) { return norm(doc.secs[id].name) === n; })[0] || ''; }
  function nextOrder(map) { var m = 0; Object.keys(isObj(map) ? map : {}).forEach(function (k) { if (isObj(map[k]) && map[k].o > m) m = map[k].o; }); return m + 1; }
  function sameItem(it, n, k, sid) { return it.s === sid && norm(it.n) === norm(n) && str(it.k) === str(k); }

  /** One number somebody counted, or null. */
  function cnt(v) { return isObj(v) && Number.isInteger(v.q) && v.q >= 0 && v.q <= LIMITS.qty ? v : null; }

  /** Where an item stands.
   *   todo     nobody has counted it
   *   match    the count is what the books say                    (done)
   *   recount  one count, and it is not what the books say
   *   diff     two counts agree, and they are not what the books say (done)
   *   split    two counts disagree, and neither is what the books say
   *   counted  no number on the books: one count, or two that agree (done)
   *   found    not on the list - a counter added it               (done)
   *   set      the organizer settled it                           (done)
   *  -> {st, final, q}: `q` is the best number so far (null when none). */
  function state(it, c) {
    c = isObj(c) ? c : {};
    var hasB = Number.isInteger(it.b), a = cnt(c.a), b = cnt(c.b), ok = cnt(c.ok);
    var plain = it.f && !hasB ? 'found' : 'counted';
    if (ok) return { st: 'set', final: true, q: ok.q };
    if (!a) return { st: 'todo', final: false, q: null };
    if (!b) {
      if (!hasB) return { st: plain, final: true, q: a.q };
      return a.q === it.b ? { st: 'match', final: true, q: a.q } : { st: 'recount', final: false, q: a.q };
    }
    if (b.q === a.q) return { st: hasB ? (a.q === it.b ? 'match' : 'diff') : plain, final: true, q: a.q };
    if (hasB && b.q === it.b) return { st: 'match', final: true, q: b.q };
    return { st: 'split', final: false, q: b.q };
  }
  /** What a counter is told: to do, count again, or done. */
  function coarse(st) { return st === 'todo' ? 'todo' : (st === 'recount' || st === 'split') ? 'again' : 'done'; }

  /* ------------------------------------------------------------------ *
   * Changes. Each returns {set: {<dotted key>: value}, del: [<dotted key>]}
   * (or null for "nothing to do") - the server applies it inside a
   * transaction on the current document.
   * ------------------------------------------------------------------ */

  function patch(doc, change) {
    var next = clone(doc);
    if (!change) return next;
    Object.keys(change.set || {}).forEach(function (k) { var p = k.split('.'), at = next; for (var i = 0; i < p.length - 1; i++) { if (!isObj(at[p[i]])) at[p[i]] = {}; at = at[p[i]]; } at[p[p.length - 1]] = clone(change.set[k]); });
    (change.del || []).forEach(function (k) { var p = k.split('.'), at = next; for (var i = 0; i < p.length - 1; i++) { if (!isObj(at[p[i]])) return; at = at[p[i]]; } delete at[p[p.length - 1]]; });
    return next;
  }
  function item(doc, id) {
    if (!isId(id) || !own(doc.items, id) || !isObj(doc.items[id])) throw fail(404, 'That item is not in this count any more.');
    return doc.items[id];
  }
  function section(doc, id) {
    if (!isId(id) || !own(doc.secs, id) || !isObj(doc.secs[id])) throw fail(404, 'That section is not in this count any more.');
    return doc.secs[id];
  }
  function qty(v) {
    var q = intIn(v, 0, LIMITS.qty, null);
    if (q === null) throw fail(400, QTY);
    return q;
  }

  /** One count of one item: {i, q, again?, n?}. `n` is the phone's own
   *  stamp for this tap, so the same count sent twice (a phone coming back
   *  from no signal) changes nothing the second time.
   *
   *  - nobody has counted it: this is the first count;
   *  - only you have: this replaces yours (a slip of the thumb) - unless
   *    `again`, which makes it the second count;
   *  - somebody else has, and it is not done: this is the second count;
   *  - two counts disagree: this replaces the second - and if it agrees
   *    with either, they are the pair.
   *  Done is done: only the organizer reopens or settles. */
  function count(doc, c, who, ctx) {
    c = isObj(c) ? c : {};
    if (doc.closed) throw fail(409, CLOSED, { code: 'closed' });
    var it = item(doc, c.i), q = qty(c.q);
    var cur = own(doc.cn, c.i) && isObj(doc.cn[c.i]) ? doc.cn[c.i] : {};
    var a = cnt(cur.a), b = cnt(cur.b), s = state(it, cur);
    var n = intIn(c.n, 1, 9999999999999, 0);
    var e = { q: q, by: who.name, tg: who.tag, at: ctx.now };
    if (n) e.n = n;
    var same = function (x) { return x && n && x.n === n && x.tg === who.tag && x.q === q; };
    if (same(a) || same(b)) return null;
    var key = 'cn.' + c.i, set = {};
    if (s.st === 'set') throw fail(409, DONE, { code: 'done' });
    if (!a) { set[key] = { a: e }; return { set: set, del: [] }; }
    if (!b) {
      if (a.tg === who.tag && !c.again) { set[key] = { a: e }; return { set: set, del: [] }; }
      if (s.final && Number.isInteger(it.b)) throw fail(409, DONE, { code: 'done' });
      set[key + '.b'] = e; return { set: set, del: [] };
    }
    if (s.final) throw fail(409, DONE, { code: 'done' });
    if (q === b.q) set[key] = { a: b, b: e }; else set[key + '.b'] = e;
    return { set: set, del: [] };
  }

  /** What anyone in the count does for themselves: take a section, give it
   *  back, add something that was not on the list. */
  function me(doc, action, who, ctx) {
    action = isObj(action) ? action : {};
    var set = {}, sec;
    if (action.t === 'take') {
      sec = section(doc, action.sid);
      if (sec.who && sec.who !== who.tag) throw fail(409, str(sec.whoName || 'Someone') + ' has that section. They can give it back, or the organizer can free it.');
      if (sec.who === who.tag) return null;
      set['secs.' + action.sid + '.who'] = who.tag; set['secs.' + action.sid + '.whoName'] = who.name;
      return { set: set, del: [] };
    }
    if (action.t === 'drop') {
      sec = section(doc, action.sid);
      if (!sec.who) return null;
      if (sec.who !== who.tag && who.role !== 'host') throw fail(403, 'That section is not yours to give back.');
      return { set: {}, del: ['secs.' + action.sid + '.who', 'secs.' + action.sid + '.whoName'] };
    }
    if (action.t === 'found') {
      if (doc.closed) throw fail(409, CLOSED, { code: 'closed' });
      section(doc, action.sid);
      var n = field(action.name, LIMITS.item, 'The item', true);
      if (!n || !/[\p{L}\p{Nd}]/u.test(n)) throw fail(400, 'Say what it is - the name on the box will do.');
      var q = qty(action.q);
      var ids = itemIds(doc);
      if (ids.length >= LIMITS.items) throw fail(409, 'This count has ' + LIMITS.items + ' items - that’s the most one can have.');
      if (ids.filter(function (id) { return doc.items[id].f; }).length >= LIMITS.found) throw fail(409, 'That’s ' + LIMITS.found + ' things found that were not on the list - ask the organizer to add the rest.');
      if (ids.some(function (id) { return doc.items[id].s === action.sid && norm(doc.items[id].n) === norm(n); })) throw fail(409, '“' + n + '” is already on the list in ' + secName(doc, action.sid) + ' - count it there.');
      var id = freshId(ctx.rand, 8, 'i', doc.items);
      set['items.' + id] = { n: n, s: action.sid, f: who.name, ts: ctx.now, o: nextOrder(doc.items) };
      set['cn.' + id] = { a: { q: q, by: who.name, tg: who.tag, at: ctx.now } };
      return { set: set, del: [] };
    }
    throw fail(400, 'That is not something Aisle can do.');
  }

  /** Rows (from parseList, or typed) added to the document: sections are
   *  matched by name or made; a row already on the list refuses the lot. */
  function addRows(doc, rows, ctx) {
    var set = {}, work = clone(doc);
    if (!isObj(work.secs)) work.secs = {};
    if (!isObj(work.items)) work.items = {};
    if (!rows.length) throw fail(400, 'There is nothing to add - one item to a line: the name, how many the books say, what one costs.');
    if (itemIds(work).length + rows.length > LIMITS.items) throw fail(409, 'That would be ' + (itemIds(work).length + rows.length) + ' items - a count holds ' + LIMITS.items + '. Split the shop into two counts.');
    var o = nextOrder(work.items);
    rows.forEach(function (r) {
      var at = r.line ? 'Line ' + r.line + ': ' : '';
      var why = refuse(r.n, true) || refuse(r.sec);
      if (why) throw fail(400, at + why);
      var n = line(r.n, LIMITS.item);
      if (!n || !/[\p{L}\p{Nd}]/u.test(n)) throw fail(400, at + 'an item needs a name.');
      var k;
      try { k = cleanSku(r.k); } catch (e) { throw fail(400, at + e.message); }
      var secNm = line(r.sec, LIMITS.section) || '';
      var sid = secNm ? findSec(work, secNm) : (secIds(work)[0] || '');
      if (!sid) {
        if (secIds(work).length >= LIMITS.sections) throw fail(409, at + 'a count holds ' + LIMITS.sections + ' sections.');
        sid = freshId(ctx.rand, 6, 's', work.secs);
        work.secs[sid] = { name: secNm || DEFAULT_SECTION, ts: ctx.now, o: nextOrder(work.secs) };
        set['secs.' + sid] = work.secs[sid];
      }
      if (itemIds(work).some(function (id) { return sameItem(work.items[id], n, k, sid); })) throw fail(409, at + '“' + n + '” is already in ' + secName(work, sid) + '.');
      var it = { n: n, s: sid, ts: ctx.now, o: o++ };
      if (k) it.k = k;
      if (r.b !== undefined && r.b !== null && r.b !== '') { it.b = intIn(r.b, 0, LIMITS.qty, null); if (it.b === null) throw fail(400, at + 'the number on the books is a whole number up to 99,999.'); }
      if (r.c !== undefined && r.c !== null && r.c !== '') { it.c = intIn(r.c, 0, LIMITS.cost, null); if (it.c === null) throw fail(400, at + 'the cost is not an amount of money.'); }
      var id = freshId(ctx.rand, 8, 'i', work.items);
      work.items[id] = it; set['items.' + id] = it;
    });
    return { set: set, del: [] };
  }

  /** Every change the organizer makes. One door. */
  function act(doc, action, ctx) {
    action = isObj(action) ? action : {};
    var t = action.t, set = {}, del = [], it, id = action.id;
    if (t === 'details') { var d = cleanCount(action); return { set: { title: d.title, blind: d.blind }, del: [] }; }
    if (t === 'additems') {
      var rows = Array.isArray(action.rows) ? action.rows.slice(0, LIMITS.items + 1) : parseList(action.text).rows;
      return addRows(doc, rows, ctx);
    }
    if (t === 'item') {
      it = item(doc, id);
      var n = field(action.n, LIMITS.item, 'The item', true);
      if (!n || !/[\p{L}\p{Nd}]/u.test(n)) throw fail(400, 'An item needs a name.');
      var k = cleanSku(action.k), sid = action.s === undefined ? it.s : action.s;
      section(doc, sid);
      if (itemIds(doc).some(function (x) { return x !== id && sameItem(doc.items[x], n, k, sid); })) throw fail(409, '“' + n + '” is already in ' + secName(doc, sid) + '.');
      set['items.' + id + '.n'] = n; set['items.' + id + '.s'] = sid;
      if (k) set['items.' + id + '.k'] = k; else del.push('items.' + id + '.k');
      if (action.b === '' || action.b === null || action.b === undefined) del.push('items.' + id + '.b');
      else { var b = intIn(action.b, 0, LIMITS.qty, null); if (b === null) throw fail(400, 'On the books: a whole number up to 99,999 - or leave it empty.'); set['items.' + id + '.b'] = b; }
      if (action.c === '' || action.c === null || action.c === undefined) del.push('items.' + id + '.c');
      else { var c = toCents(action.c); if (c === null) throw fail(400, 'The cost of one: an amount like 4.50 - or leave it empty.'); set['items.' + id + '.c'] = c; }
      return { set: set, del: del };
    }
    if (t === 'delitem') { item(doc, id); return { set: {}, del: ['items.' + id, 'cn.' + id] }; }
    if (t === 'addsec') {
      var name = field(action.name, LIMITS.section, 'The section');
      if (!name) throw fail(400, 'Name the section - “Back room”.');
      if (findSec(doc, name)) throw fail(409, 'There is already a section called ' + name + '.');
      if (secIds(doc).length >= LIMITS.sections) throw fail(409, 'A count holds ' + LIMITS.sections + ' sections.');
      set['secs.' + freshId(ctx.rand, 6, 's', doc.secs)] = { name: name, ts: ctx.now, o: nextOrder(doc.secs) };
      return { set: set, del: [] };
    }
    if (t === 'rensec') {
      section(doc, action.sid);
      var nm = field(action.name, LIMITS.section, 'The section');
      if (!nm) throw fail(400, 'Name the section - “Back room”.');
      var clash = findSec(doc, nm);
      if (clash && clash !== action.sid) throw fail(409, 'There is already a section called ' + nm + '.');
      set['secs.' + action.sid + '.name'] = nm;
      return { set: set, del: [] };
    }
    if (t === 'delsec') {
      section(doc, action.sid);
      if (itemIds(doc).some(function (x) { return doc.items[x].s === action.sid; })) throw fail(409, 'Move or delete the items in ' + secName(doc, action.sid) + ' first.');
      return { set: {}, del: ['secs.' + action.sid] };
    }
    if (t === 'free') { section(doc, action.sid); return { set: {}, del: ['secs.' + action.sid + '.who', 'secs.' + action.sid + '.whoName'] }; }
    if (t === 'settle') { item(doc, id); set['cn.' + id + '.ok'] = { q: qty(action.q), at: ctx.now }; return { set: set, del: [] }; }
    if (t === 'reopen') { item(doc, id); return { set: {}, del: ['cn.' + id] }; }
    if (t === 'close') { return doc.closed ? null : { set: { closed: ctx.now }, del: [] }; }
    if (t === 'open') { return doc.closed ? { set: { closed: 0 }, del: [] } : null; }
    if (t === 'kick') {
      if (!isTag(action.tag) || !own(doc.members, action.tag)) throw fail(404, 'That phone is not in this count any more.');
      del.push('members.' + action.tag);
      secIds(doc).forEach(function (sid) { if (doc.secs[sid].who === action.tag) del.push('secs.' + sid + '.who', 'secs.' + sid + '.whoName'); });
      return { set: {}, del: del };
    }
    throw fail(400, 'That is not something Aisle can do.');
  }

  /* ------------------------------------------------------------------ *
   * What each phone is shown
   *
   * view(doc, who): who = {role: 'host'|'member', tag, name}. NEVER a key
   * hash, an account tag or a phone's tag (the organizer alone gets the
   * phones' tags, to remove one). A counter is never sent a cost; in a
   * blind count a counter is never sent what the books say, nor a number
   * anyone else counted - only their own.
   *
   *   items[id] = {n, s, o, k?, f?}  (+ b, c for the organizer; + b for a
   *               counter when the count is not blind)
   *   cn[id]    = {st: 'todo'|'again'|'done', by?, mine?, q?}
   *               (+ full, final, a, b, ok for the organizer)
   * ------------------------------------------------------------------ */

  function view(doc, who) {
    var host = who.role === 'host', blind = doc.blind !== false, open = host || !blind;
    var secs = {}, items = {}, cn = {};
    secIds(doc).forEach(function (sid) {
      var s = doc.secs[sid];
      secs[sid] = { name: str(s.name), o: s.o || 0 };
      if (s.who) { secs[sid].who = s.who === who.tag ? 'me' : 'other'; secs[sid].whoName = str(s.whoName); }
    });
    itemIds(doc).forEach(function (id) {
      var it = doc.items[id];
      if (!own(secs, it.s)) return;
      var v = { n: str(it.n), s: it.s, o: it.o || 0 };
      if (it.k) v.k = str(it.k);
      if (it.f) v.f = str(it.f);
      if (open && Number.isInteger(it.b)) v.b = it.b;
      if (host && Number.isInteger(it.c)) v.c = it.c;
      items[id] = v;
      var c = own(doc.cn, id) && isObj(doc.cn[id]) ? doc.cn[id] : {}, s = state(it, c), a = cnt(c.a), b = cnt(c.b), ok = cnt(c.ok);
      if (!a && !ok) return;
      var e = { st: coarse(s.st) };
      if (a) e.by = str(a.by);
      var mineB = b && b.tg === who.tag, mineA = a && a.tg === who.tag;
      if (mineA || mineB) e.mine = true;
      if (a && !b && mineA) e.first = true; // only this phone has counted it
      if (open) e.q = s.q;
      else if (mineB) e.q = b.q;
      else if (mineA) e.q = a.q;
      if (host) {
        e.full = s.st; e.final = s.final;
        if (a) e.a = { q: a.q, by: str(a.by), at: a.at || 0 };
        if (b) e.b = { q: b.q, by: str(b.by), at: b.at || 0 };
        if (ok) e.ok = { q: ok.q, at: ok.at || 0 };
      }
      cn[id] = e;
    });
    var mem = isObj(doc.members) ? doc.members : {};
    var tags = Object.keys(mem).filter(function (t) { return isObj(mem[t]); });
    var v = {
      id: doc.id, code: doc.code, title: str(doc.title), blind: blind, closed: Number(doc.closed) || 0, v: doc.v || 0, t: 'v' + (doc.v || 0),
      role: host ? 'host' : 'member', hostName: str(doc.host && doc.host.name), you: { name: str(who.name) },
      phones: tags.length, secs: secs, items: items, cn: cn, tally: tally(doc),
    };
    if (host) v.members = tags.sort(function (x, y) { return (mem[x].ts || 0) - (mem[y].ts || 0); }).map(function (t) { return { tag: t, name: str(mem[t].name) }; });
    return v;
  }

  /** Who has counted how many (first and second counts both): first names
   *  and a number - what the counters' board shows. */
  function tally(doc) {
    var by = {};
    itemIds(doc).forEach(function (id) {
      var c = own(doc.cn, id) && isObj(doc.cn[id]) ? doc.cn[id] : {};
      [cnt(c.a), cnt(c.b)].forEach(function (x) { if (x && x.by) by[x.by] = (by[x.by] || 0) + 1; });
    });
    return Object.keys(by).map(function (n) { return { name: n, n: by[n] }; }).sort(function (x, y) { return y.n - x.n || (x.name < y.name ? -1 : 1); }).slice(0, 12);
  }

  /** How far along it is - works on a document or on any phone's view. */
  function progress(g) {
    var out = { items: 0, todo: 0, again: 0, done: 0, secs: {} };
    var ids = secIds(g);
    ids.forEach(function (sid) { out.secs[sid] = { items: 0, todo: 0, again: 0, done: 0 }; });
    itemIds(g).forEach(function (id) {
      var it = g.items[id]; if (!own(out.secs, it.s)) return;
      var c = own(g.cn, id) && isObj(g.cn[id]) ? g.cn[id] : null;
      var st = !c ? 'todo' : (c.st === 'todo' || c.st === 'again' || c.st === 'done') ? c.st : coarse(state(it, c).st);
      out.items++; out[st]++; out.secs[it.s].items++; out.secs[it.s][st]++;
    });
    out.counted = out.items - out.todo;
    return out;
  }

  /* ------------------------------------------------------------------ *
   * The organizer's report - from the document, or from the organizer's
   * own view (which carries the same numbers).
   *
   *   rows   every item: {id, n, k, sec, secName, b, c, q, st, final, d,
   *          cents, a, b2, found}
   *            d      counted minus the books (null with no book number)
   *            cents  d at cost (null when either is missing)
   *   diffs  the rows whose count is not what the books say, biggest money
   *          first; found things are in `found`
   *   stock  what is on the shelves at cost: every counted item that has a
   *          cost (`stockItems` of them; `noCost` counted without one)
   *   book   what the books said the SAME items were worth (those with
   *          both a book number and a cost, and counted)
   *   short / over  the money in the differences, each as a positive
   *   shrinkPct     (book - counted) / book over those items, one decimal;
   *                 null when the books are worth nothing
   * ------------------------------------------------------------------ */

  function fullOf(it, c) {
    if (c && typeof c.full === 'string') {
      var a = c.a ? c.a.q : null, b2 = c.b ? c.b.q : null;
      return { st: c.full, final: Boolean(c.final), q: Number.isInteger(c.q) ? c.q : null, a: a, b2: b2, aBy: c.a ? c.a.by : '', bBy: c.b ? c.b.by : '' };
    }
    var s = state(it, c || {}), x = cnt(c && c.a), y = cnt(c && c.b);
    return { st: s.st, final: s.final, q: s.q, a: x ? x.q : null, b2: y ? y.q : null, aBy: x ? str(x.by) : '', bBy: y ? str(y.by) : '' };
  }
  function report(g) {
    var rows = [], r = { rows: rows, diffs: [], found: [], again: [], items: 0, counted: 0, done: 0, stock: 0, stockItems: 0, noCost: 0, book: 0, counted$: 0, short: 0, over: 0, unitsShort: 0, unitsOver: 0, shrinkPct: null };
    itemIds(g).forEach(function (id) {
      var it = g.items[id]; if (!own(g.secs, it.s)) return;
      var c = own(g.cn, id) && isObj(g.cn[id]) ? g.cn[id] : null, f = fullOf(it, c);
      var hasB = Number.isInteger(it.b), hasC = Number.isInteger(it.c);
      var row = { id: id, n: str(it.n), k: str(it.k), sec: it.s, secName: secName(g, it.s), b: hasB ? it.b : null, c: hasC ? it.c : null, q: f.q, st: f.st, final: f.final, a: f.a, b2: f.b2, aBy: f.aBy, bBy: f.bBy, found: Boolean(it.f), d: null, cents: null };
      r.items++;
      if (f.q !== null) {
        r.counted++;
        if (f.final) r.done++; else r.again.push(row);
        if (hasC) { r.stock += f.q * it.c; r.stockItems++; } else r.noCost++;
        if (hasB) {
          row.d = f.q - it.b;
          if (hasC) { row.cents = row.d * it.c; r.book += it.b * it.c; r.counted$ += f.q * it.c; }
          if (row.d < 0) { r.unitsShort -= row.d; if (hasC) r.short -= row.cents; }
          if (row.d > 0) { r.unitsOver += row.d; if (hasC) r.over += row.cents; }
          if (row.d !== 0) r.diffs.push(row);
        } else if (it.f) r.found.push(row);
      }
      rows.push(row);
    });
    r.diffs.sort(function (x, y) { return Math.abs(y.cents || 0) - Math.abs(x.cents || 0) || Math.abs(y.d) - Math.abs(x.d) || (x.n < y.n ? -1 : 1); });
    if (r.book > 0) r.shrinkPct = Math.round((r.book - r.counted$) * 1000 / r.book) / 10;
    return r;
  }
  var STATUS = { todo: 'Not counted', match: 'Matches the books', recount: 'Needs a second count', diff: 'Different - two counts agree', split: 'Two counts disagree', counted: 'Counted', found: 'Not on the list', set: 'Settled by the organizer' };

  /** The whole count as a CSV, for a spreadsheet or the accountant. A cell
   *  that a spreadsheet would run as a formula is made plain text. */
  function csvCell(v) {
    var s = v === null || v === undefined ? '' : String(v);
    if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = '\'' + s;
    return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }
  function dollars(cents) { return cents === null ? '' : (cents / 100).toFixed(2); }
  function csv(g) {
    var r = report(g);
    var lines = [['Section', 'Code', 'Item', 'On the books', 'Counted', 'Difference', 'Unit cost', 'Value at cost', 'Difference at cost', 'Status', 'First count', 'By', 'Second count', 'By']];
    r.rows.forEach(function (x) {
      lines.push([x.secName, x.k, x.n, x.b, x.q, x.d, dollars(x.c), x.q !== null && x.c !== null ? dollars(x.q * x.c) : '', dollars(x.cents), STATUS[x.st] || '', x.a, x.aBy, x.b2, x.bBy]);
    });
    return lines.map(function (l) { return l.map(csvCell).join(','); }).join('\r\n') + '\r\n';
  }

  /* ------------------------------------------------------------------ *
   * Words
   * ------------------------------------------------------------------ */

  function joinLink(base, code) { return base + '#join=' + code; }
  function invite(doc, base) { return doc.title + ' - grab a section and count it on your phone: ' + joinLink(base, doc.code); }
  /** "42 of 120 counted · 3 to count again" */
  function progressLine(p) {
    if (!p.items) return 'No items yet';
    return p.counted + ' of ' + plural(p.items, 'item') + ' counted' + (p.again ? ' · ' + p.again + ' to count again' : '');
  }
  /** The line under the organizer's figures. */
  function verdict(r) {
    if (!r.counted) return 'Nothing has been counted yet.';
    var parts = [];
    if (r.diffs.length) parts.push(plural(r.diffs.length, 'item') + (r.diffs.length === 1 ? ' differs' : ' differ') + ' from the books');
    else parts.push('everything counted so far matches the books');
    if (r.short || r.over) parts.push(money(r.short) + ' short and ' + money(r.over) + ' over at cost');
    if (r.shrinkPct !== null && r.shrinkPct > 0) parts.push('shrink of ' + r.shrinkPct.toFixed(1) + '%');
    var s = parts.join(' · ');
    return s.charAt(0).toUpperCase() + s.slice(1) + '.';
  }

  return {
    LIMITS: LIMITS, HOST_ONLY: HOST_ONLY, CLOSED: CLOSED, DONE: DONE, QTY: QTY, DEFAULT_SECTION: DEFAULT_SECTION, CODE_ALPHABET: CODE_ALPHABET, CODE_LEN: CODE_LEN, STATUS: STATUS,
    fail: fail, own: own, isObj: isObj, clone: clone, str: str, line: line, esc: esc, norm: norm, cleanName: cleanName, cleanSku: cleanSku, refuse: refuse, field: field, plural: plural, list: list,
    newId: newId, isId: isId, normalizeCode: normalizeCode, isCode: isCode, formatCode: formatCode, isGid: isGid, isTag: isTag, intIn: intIn, toCents: toCents, money: money, signed: signed, expired: expired,
    parseList: parseList, cleanCount: cleanCount, secIds: secIds, itemIds: itemIds, secName: secName, findSec: findSec,
    state: state, coarse: coarse, count: count, me: me, act: act, addRows: addRows, patch: patch, view: view, tally: tally, progress: progress, report: report, csv: csv, csvCell: csvCell,
    joinLink: joinLink, invite: invite, progressLine: progressLine, verdict: verdict,
  };
});
