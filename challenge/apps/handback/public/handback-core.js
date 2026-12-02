/* Handback - the rules, in one file, run three times: in the page
 * (window.HandbackCore), on the server and in the tests (require).
 *
 * A REGISTER is a small company's list of the kit it has handed out: the
 * laptops, phones, keys, badges and cards, who holds each one, and - when
 * someone is leaving - what is due back, how it is coming and what has
 * arrived.
 *
 * What is decided here: what a register, a person and an item may hold;
 * every change the keeper can make (one door, `act`); the few things a
 * person can say about their own kit through their own link (`mine`); when
 * a handback is finished; what each side is shown (`view`: a person is
 * sent their own things and nothing about anybody else); the receipt; the
 * reminder; the CSV; and the words.
 *
 * NO CLOCK AND NO DICE: "now", "today", every new id and every link key
 * are handed in (tested), so the same input gives the same answer in the
 * page and on the server.
 *
 * NOTHING ABOUT A PERSON BUT A NAME: every text field passes `refuse` (no
 * email address, no link, no phone number, no markup). A tag or a tracking
 * reference is the one place a long number is allowed.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.HandbackCore = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var LIMITS = {
    name: 20,        // the keeper's first name
    person: 30,      // a person: "Dana R."
    title: 60,       // "Northside Studio"
    note: 140,       // how to hand things back
    label: 50,       // what an item is: "MacBook Pro 14"
    tag: 24,         // an asset tag or the end of a serial number
    ref: 34,         // a tracking reference
    say: 100,        // a note on a check-in, a flag, a way back
    people: 150,     // people in one register (refused, never cut)
    items: 400,      // items in one register
    perPerson: 40,   // things one person may hold
    batch: 60,       // people or items added in one go
    log: 200,        // the latest events kept
    value: 99999,    // the most one item may be said to be worth
    span: 400,       // a last day this many days either side of today
    keepDays: 400,   // kept this long after its last change
  };
  var HOST_ONLY = 'Only whoever keeps this register can do that.';
  var KINDS = [['laptop', 'Laptop'], ['phone', 'Phone'], ['tablet', 'Tablet'], ['monitor', 'Monitor'], ['headset', 'Headset'], ['key', 'Key'], ['badge', 'Badge'], ['card', 'Company card'], ['vehicle', 'Vehicle'], ['tool', 'Tool'], ['other', 'Other']];
  var CONDS = [['good', 'Good'], ['worn', 'Worn'], ['damaged', 'Damaged']];
  var WHYS = [['lost', 'Lost'], ['sold', 'Sold to them'], ['kept', 'Kept as a gift'], ['scrap', 'Scrapped']];
  var WAYS = [['bring', 'Bringing it in'], ['post', 'Posting it'], ['lost', 'Can’t find it'], ['ask', 'Would like to keep it']];
  var CURS = ['$', '£', '€'];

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
  function inTable(table, k) { return typeof k === 'string' && Boolean(labelOf(table, k)); }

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
  /** Why a piece of free text is not kept - or ''. Handback collects no
   *  email address, no phone number and no home address, and this is where
   *  that is held: every text field passes here. */
  function refuse(v, longNumbers) {
    var s = str(v);
    if (/[@＠﹫]/.test(s)) return 'No email addresses, please - Handback keeps names and kit, nothing else.';
    if (/[a-z][a-z0-9+.-]*:\/\/|\bwww\./i.test(s)) return 'No links, please.';
    if (!longNumbers && /\p{Nd}(?:[\s.\-()]*\p{Nd}){6}/u.test(s)) return 'No phone numbers or long numbers here, please - a serial number goes in the tag.';
    if (/[<>]/.test(s)) return 'No markup, please.';
    return '';
  }
  /** A text field: refused with a reason, or cleaned to `max`. */
  function field(v, max, label) {
    var why = refuse(v);
    if (why) throw fail(400, (label ? label + ': ' : '') + why);
    return line(v, max);
  }
  /** A person in the register: "Dana R." Refused with a reason, or
   *  cleaned; '' when nothing is left. */
  function cleanPerson(v) {
    var why = refuse(v);
    if (why) throw fail(400, 'A person’s name: ' + why);
    var s = line(v, LIMITS.person * 2).replace(/[^\p{L}\p{M}\p{Nd}' ’.&-]/gu, ' ').replace(/\s+/g, ' ').replace(/^[ '’&-]+|[ '’&-]+$/g, '').trim();
    s = Array.from(s).slice(0, LIMITS.person).join('').trim();
    return /\p{L}/u.test(s) ? s : '';
  }
  /** An asset tag or the end of a serial number: letters, digits and a few
   *  marks. The one field a long number may sit in. */
  function cleanTag(v) {
    var why = refuse(v, true);
    if (why) throw fail(400, 'The tag: ' + why);
    return Array.from(line(v, LIMITS.tag * 2).replace(/[^A-Za-z0-9 ._#/-]/g, '').replace(/\s+/g, ' ').trim()).slice(0, LIMITS.tag).join('').trim();
  }
  /** A tracking reference: letters, digits, spaces and dashes. */
  function cleanRef(v) {
    var why = refuse(v, true);
    if (why) throw fail(400, 'The tracking reference: ' + why);
    return line(v, LIMITS.ref * 2).replace(/[^A-Za-z0-9 -]/g, '').replace(/\s+/g, ' ').trim().slice(0, LIMITS.ref).trim();
  }
  /** What it cost, in whole units: 0 (not said) to 99,999. */
  function cleanValue(v) {
    if (v === undefined || v === null || v === '') return 0;
    var s = typeof v === 'number' ? String(v) : str(v).replace(/[$£€,\s]/g, '');
    if (!/^\d{1,7}(\.\d{1,2})?$/.test(s)) throw fail(400, 'What it cost: a plain amount, like 1800.');
    var n = Math.round(Number(s));
    if (n > LIMITS.value) throw fail(400, 'What it cost: ' + LIMITS.value.toLocaleString('en-US') + ' at most.');
    return n;
  }
  function cleanSay(v) { return field(v, LIMITS.say, 'The note'); }
  function plural(n, one, many) { return n + ' ' + (n === 1 ? one : (many || one + 's')); }
  function initials(name) { var w = String(name || '?').split(/[\s+&.-]+/).filter(Boolean); return (w.length > 1 ? Array.from(w[0])[0] + Array.from(w[w.length - 1])[0] : Array.from(w[0] || '?').slice(0, 2).join('')).toUpperCase(); }
  function first(name) { return String(name || '').split(' ')[0] || 'there'; }
  function money(n, cur) { return (CURS.indexOf(cur) >= 0 ? cur : '$') + Math.round(Number(n) || 0).toLocaleString('en-US'); }
  function listOf(a, max) {
    a = a.slice(); max = max || 6;
    if (a.length > max) { var more = a.length - (max - 1); a = a.slice(0, max - 1); a.push(more + ' more'); }
    return a.length <= 1 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1];
  }

  /** What kind of thing a label sounds like. */
  var GUESS = [
    ['laptop', /laptop|macbook|thinkpad|notebook|chromebook|\bxps\b|surface|latitude|elitebook/i],
    ['tablet', /ipad|tablet/i],
    ['phone', /phone|pixel|galaxy/i],
    ['monitor', /monitor|display|screen/i],
    ['headset', /headset|headphone|airpods|earbuds/i],
    ['badge', /badge|lanyard|\bid card\b|access card|\bpass\b/i],
    ['key', /\bkeys?\b|\bfob\b/i],
    ['card', /\bcard\b|amex|visa/i],
    ['vehicle', /\bvan\b|\bcar\b|truck|vehicle/i],
    ['tool', /drill|\btools?\b|ladder|meter|scanner|radio|toolkit/i],
  ];
  function guessKind(label) { var s = str(label); for (var i = 0; i < GUESS.length; i++) if (GUESS[i][1].test(s)) return GUESS[i][0]; return 'other'; }

  /* ------------------------------------------------------------------ *
   * Days. A day is 'YYYY-MM-DD'; "today" is always handed in.
   * ------------------------------------------------------------------ */

  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  var WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  function dayNum(s) { return Date.UTC(Number(s.slice(0, 4)), Number(s.slice(5, 7)) - 1, Number(s.slice(8, 10))) / 86400000; }
  function isDay(s) {
    if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
    var y = Number(s.slice(0, 4));
    return y >= 2000 && y <= 2100 && new Date(dayNum(s) * 86400000).toISOString().slice(0, 10) === s;
  }
  function dayDiff(a, b) { return dayNum(a) - dayNum(b); }
  function addDays(s, n) { return new Date((dayNum(s) + n) * 86400000).toISOString().slice(0, 10); }
  /** The calendar day of an instant, for a clock `offMin` minutes behind
   *  UTC (what getTimezoneOffset() answers). */
  function dayOf(ms, offMin) { return new Date(Number(ms) - (Number(offMin) || 0) * 60000).toISOString().slice(0, 10); }
  function sayDay(s, year) {
    if (!isDay(s)) return '';
    return WEEKDAYS[((dayNum(s) % 7) + 11) % 7] + ', ' + MONTHS[Number(s.slice(5, 7)) - 1] + ' ' + Number(s.slice(8, 10)) + (year ? ', ' + s.slice(0, 4) : '');
  }
  function shortDay(s) { return isDay(s) ? MONTHS[Number(s.slice(5, 7)) - 1] + ' ' + Number(s.slice(8, 10)) : ''; }

  /* ------------------------------------------------------------------ *
   * Ids
   * ------------------------------------------------------------------ */

  var ID_CHARS = 'abcdefghijkmnpqrstuvwxyz23456789';
  function newId(rand, n, prefix) { var s = prefix || ''; for (var i = 0; i < (n || 8); i++) s += ID_CHARS[rand(ID_CHARS.length)]; return s; }
  function isGid(v) { return typeof v === 'string' && /^[A-Za-z0-9_-]{16}$/.test(v); }
  function isPid(v) { return typeof v === 'string' && /^p[a-z0-9]{8}$/.test(v); }
  function isIid(v) { return typeof v === 'string' && /^i[a-z0-9]{8}$/.test(v); }
  function isKey(v) { return typeof v === 'string' && /^[A-Za-z0-9_-]{22}$/.test(v); }
  /** A person's own link. Everything after the # stays in the browser. */
  function mineLink(here, id, pid, k) { return here + '#me=' + id + '.' + pid + '.' + k; }
  function parseMine(hash) {
    var m = /^#?me=([A-Za-z0-9_-]{16})\.(p[a-z0-9]{8})\.([A-Za-z0-9_-]{22})$/.exec(str(hash));
    return m ? { id: m[1], pid: m[2], k: m[3] } : null;
  }

  /* ------------------------------------------------------------------ *
   * What a register may hold
   * ------------------------------------------------------------------ */

  function cleanBook(b) {
    b = isObj(b) ? b : {};
    var title = field(b.title, LIMITS.title, 'The name');
    if (!title) throw fail(400, 'Give the register a name - your company’s will do.');
    var cur = b.cur === undefined || b.cur === '' ? '$' : b.cur;
    if (CURS.indexOf(cur) < 0) throw fail(400, 'Pick $, £ or €.');
    return { title: title, note: field(b.note, LIMITS.note, 'How to hand things back'), cur: cur };
  }
  /** An item's own details. Refused with a reason, never quietly changed. */
  function cleanItem(b) {
    b = isObj(b) ? b : {};
    var label = field(b.label, LIMITS.label, 'What it is');
    if (!label) throw fail(400, 'Say what it is - “MacBook Pro 14”.');
    if (b.kind !== undefined && b.kind !== '' && !inTable(KINDS, b.kind)) throw fail(400, 'Pick what kind of thing it is.');
    return { kind: b.kind ? b.kind : guessKind(label), label: label, tag: cleanTag(b.tag), value: cleanValue(b.value) };
  }
  function byName(doc, table, key) {
    return function (a, b) { var x = norm(table[a][key]), y = norm(table[b][key]); return x < y ? -1 : x > y ? 1 : a < b ? -1 : a > b ? 1 : 0; };
  }
  function personIds(doc) {
    var p = isObj(doc && doc.people) ? doc.people : {};
    return Object.keys(p).filter(function (id) { return isPid(id) && isObj(p[id]); }).sort(byName(doc, p, 'name'));
  }
  function itemIds(doc) {
    var t = isObj(doc && doc.items) ? doc.items : {};
    return Object.keys(t).filter(function (id) { return isIid(id) && isObj(t[id]); }).sort(byName(doc, t, 'label'));
  }
  function nameOf(doc, pid) { return pid && own(doc.people, pid) && isObj(doc.people[pid]) ? str(doc.people[pid].name) || 'Someone' : 'Someone'; }
  function heldBy(doc, pid) { return itemIds(doc).filter(function (id) { var it = doc.items[id]; return it.pid === pid && !isObj(it.off); }); }
  /** The handback a person is in - or null. */
  function leaving(doc, pid) {
    var p = own(doc.people, pid) ? doc.people[pid] : null, lv = p && isObj(p.leave) ? p.leave : null;
    return lv && isDay(lv.last) ? { last: lv.last, at: Number(lv.at) || 0, lines: Array.isArray(lv.lines) ? lv.lines.filter(isObj) : [], done: Number(lv.done) || 0 } : null;
  }
  function clash(doc, name, exceptId) {
    var n = norm(name);
    return personIds(doc).some(function (id) { return id !== exceptId && norm(doc.people[id].name) === n; });
  }
  function expired(doc, nowMs) {
    var at = Date.parse(doc && doc.updatedAt);
    return !isFinite(at) || nowMs - at > LIMITS.keepDays * 86400000;
  }
  /** An item as it sits once it has changed hands: what anyone said about
   *  it while the last person held it goes. */
  function bare(it) { var o = clone(it); delete o.ack; delete o.flag; delete o.way; return o; }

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
    function P(pid) { if (!isPid(pid) || !own(doc.people, pid) || !isObj(doc.people[pid])) throw fail(404, 'That person is not in this register.'); return doc.people[pid]; }
    function I(iid) { if (!isIid(iid) || !own(doc.items, iid) || !isObj(doc.items[iid])) throw fail(404, 'That is not in this register.'); return doc.items[iid]; }
    function nextId(prefix) { var id = ids.shift(); if (typeof id !== 'string') throw fail(500, 'Out of ids.'); return prefix + id.replace(/^[a-z]/, ''); }
    function nextKey() { var k = keys.shift(); if (!isKey(k)) throw fail(500, 'Out of keys.'); return k; }
    /** An item has come in (or been written off) from someone who is
     *  handing things back: it goes on their handback, and when it was the
     *  last thing they held the handback is finished. */
    function settle(pid, iid, it, ln) {
      var lv = leaving(doc, pid);
      if (!lv || lv.done) return;
      ln.iid = iid; ln.label = it.label; ln.kind = it.kind; ln.at = now; ln.by = by;
      if (it.tag) ln.tag = it.tag;
      var next = { last: lv.last, at: lv.at, lines: lv.lines.concat([ln]) };
      if (!heldBy(doc, pid).filter(function (x) { return x !== iid; }).length) { next.done = now; E('done', { p: nameOf(doc, pid) }); }
      set['people.' + pid + '.leave'] = next;
    }

    switch (a.t) {
      case 'details': {
        var d = cleanBook(a);
        set.title = d.title; set.note = d.note; set.cur = d.cur;
        return out();
      }
      case 'addpeople': {
        var names = Array.isArray(a.names) ? a.names : [];
        if (!names.length) throw fail(400, 'Type at least one name.');
        if (names.length > LIMITS.batch) throw fail(400, LIMITS.batch + ' people at a time, at most.');
        if (personIds(doc).length + names.length > LIMITS.people) throw fail(409, 'A register holds ' + LIMITS.people + ' people at most.');
        var seen = Object.create(null);
        names.forEach(function (raw) {
          var name = cleanPerson(raw);
          if (!name) throw fail(400, 'A name needs at least one letter.');
          if (clash(doc, name) || seen[norm(name)]) throw fail(409, name + ' is already in the register - add an initial to tell them apart.');
          seen[norm(name)] = 1;
          set['people.' + nextId('p')] = { name: name, ts: now, k: nextKey() };
        });
        return out();
      }
      case 'renameperson': {
        P(a.pid);
        var nm = cleanPerson(a.name);
        if (!nm) throw fail(400, 'A name needs at least one letter.');
        if (clash(doc, nm, a.pid)) throw fail(409, nm + ' is already in the register - add an initial to tell them apart.');
        set['people.' + a.pid + '.name'] = nm;
        return out();
      }
      case 'delperson': {
        var dp = P(a.pid), n = heldBy(doc, a.pid).length;
        if (n) throw fail(409, dp.name + ' still has ' + plural(n, 'thing') + ' signed out - check them in first.');
        del.push('people.' + a.pid);
        return out();
      }
      case 'relink': {
        P(a.pid);
        set['people.' + a.pid + '.k'] = nextKey();
        return out();
      }
      case 'additems': {
        var rows = Array.isArray(a.items) ? a.items : [];
        if (!rows.length) throw fail(400, 'Add at least one thing.');
        if (rows.length > LIMITS.batch) throw fail(400, LIMITS.batch + ' things at a time, at most.');
        if (itemIds(doc).length + rows.length > LIMITS.items) throw fail(409, 'A register holds ' + LIMITS.items + ' things at most.');
        var made = Object.create(null), count = Object.create(null);
        rows.forEach(function (raw) {
          raw = isObj(raw) ? raw : {};
          var it = cleanItem(raw), pid = '';
          if (raw.pid !== undefined && raw.pid !== '') { P(raw.pid); pid = raw.pid; }
          else if (raw.who !== undefined && raw.who !== '') {
            var who = cleanPerson(raw.who);
            if (!who) throw fail(400, 'A name needs at least one letter.');
            var key = norm(who);
            pid = made[key] || personIds(doc).filter(function (id) { return norm(doc.people[id].name) === key; })[0] || '';
            if (!pid) {
              if (personIds(doc).length + Object.keys(made).length >= LIMITS.people) throw fail(409, 'A register holds ' + LIMITS.people + ' people at most.');
              pid = nextId('p'); made[key] = pid;
              set['people.' + pid] = { name: who, ts: now, k: nextKey() };
            }
          }
          if (pid) {
            if (leaving(doc, pid)) throw fail(409, nameOf(doc, pid) + ' is handing things back - give it to someone else.');
            count[pid] = (count[pid] === undefined ? heldBy(doc, pid).length : count[pid]) + 1;
            if (count[pid] > LIMITS.perPerson) throw fail(409, 'One person holds ' + LIMITS.perPerson + ' things at most.');
          }
          it.pid = pid; it.ts = now; it.since = now;
          set['items.' + nextId('i')] = it;
        });
        E('add', { x: String(rows.length) });
        return out();
      }
      case 'edititem': {
        var cur = I(a.iid), e2 = cleanItem(a), nx = clone(cur);
        nx.kind = e2.kind; nx.label = e2.label; nx.tag = e2.tag; nx.value = e2.value;
        set['items.' + a.iid] = nx;
        return out();
      }
      case 'delitem': {
        var di = I(a.iid);
        if (di.pid && !isObj(di.off)) throw fail(409, nameOf(doc, di.pid) + ' has it - check it in first.');
        del.push('items.' + a.iid);
        return out();
      }
      case 'give': {
        var gi = I(a.iid), to = P(a.pid);
        if (isObj(gi.off)) throw fail(409, 'That was written off - restore it first.');
        if (gi.pid === a.pid) throw fail(409, to.name + ' already has it.');
        if (leaving(doc, a.pid)) throw fail(409, to.name + ' is handing things back - give it to someone else.');
        var fromLv = gi.pid ? leaving(doc, gi.pid) : null;
        if (fromLv && !fromLv.done) throw fail(409, nameOf(doc, gi.pid) + ' is handing things back - check it in from them first.');
        if (heldBy(doc, a.pid).length >= LIMITS.perPerson) throw fail(409, 'One person holds ' + LIMITS.perPerson + ' things at most.');
        var g2 = bare(gi); g2.pid = a.pid; g2.since = now;
        set['items.' + a.iid] = g2;
        E('give', { i: gi.label, p: to.name, x: gi.pid ? nameOf(doc, gi.pid) : '' });
        return out();
      }
      case 'checkin': {
        var ci = I(a.iid);
        if (isObj(ci.off)) throw fail(409, 'That was written off - restore it first.');
        if (!ci.pid) throw fail(409, 'That is already in the cupboard.', { code: 'already' });
        if (!inTable(CONDS, a.cond)) throw fail(400, 'Say what condition it came back in.');
        var cn = cleanSay(a.n), c2 = bare(ci), from = ci.pid;
        c2.pid = ''; c2.since = now; c2.cond = a.cond;
        set['items.' + a.iid] = c2;
        E('in', { i: ci.label, p: nameOf(doc, from), x: a.cond });
        var ln = { t: 'in', c: a.cond }; if (cn) ln.n = cn;
        settle(from, a.iid, ci, ln);
        return out();
      }
      case 'writeoff': {
        var wi = I(a.iid);
        if (isObj(wi.off)) throw fail(409, 'That is already written off.', { code: 'already' });
        if (!inTable(WHYS, a.why)) throw fail(400, 'Say why it is being written off.');
        var wn = cleanSay(a.n), w2 = bare(wi), wf = wi.pid;
        w2.pid = ''; w2.since = now; w2.off = { why: a.why, at: now };
        if (wn) w2.off.n = wn;
        if (wf) w2.off.from = nameOf(doc, wf);
        set['items.' + a.iid] = w2;
        E('off', { i: wi.label, p: wf ? nameOf(doc, wf) : '', x: a.why });
        if (wf) { var wl = { t: 'off', why: a.why }; if (wn) wl.n = wn; settle(wf, a.iid, wi, wl); }
        return out();
      }
      case 'restore': {
        var ri = I(a.iid);
        if (!isObj(ri.off)) throw fail(409, 'That is not written off.');
        var r2 = clone(ri); delete r2.off; r2.since = now;
        set['items.' + a.iid] = r2;
        E('restore', { i: ri.label });
        return out();
      }
      case 'leave': {
        var lp = P(a.pid), lv = leaving(doc, a.pid);
        if (!isDay(a.last)) throw fail(400, 'Pick their last day.');
        if (isDay(ctx.today) && Math.abs(dayDiff(a.last, ctx.today)) > LIMITS.span) throw fail(400, 'Their last day: within about a year of today.');
        if (lv && lv.done) throw fail(409, lp.name + ' has already handed everything back.');
        if (lv) { set['people.' + a.pid + '.leave'] = { last: a.last, at: lv.at, lines: lv.lines }; }
        else {
          if (!heldBy(doc, a.pid).length) throw fail(409, lp.name + ' has nothing signed out - there is nothing to hand back.');
          set['people.' + a.pid + '.leave'] = { last: a.last, at: now, lines: [] };
        }
        E('leave', { p: lp.name, x: a.last });
        return out();
      }
      case 'unleave': {
        var up = P(a.pid);
        if (!leaving(doc, a.pid)) throw fail(409, up.name + ' is not handing anything back.');
        del.push('people.' + a.pid + '.leave');
        E('unleave', { p: up.name });
        return out();
      }
      case 'undoline': {
        var op = P(a.pid), ol = leaving(doc, a.pid);
        if (!ol || !ol.lines.length) throw fail(409, 'Nothing has come back from ' + op.name + ' yet.');
        var last = ol.lines[ol.lines.length - 1], oi = own(doc.items, last.iid) && isObj(doc.items[last.iid]) ? doc.items[last.iid] : null;
        if (!oi || oi.pid || Boolean(oi.off) !== (last.t === 'off')) throw fail(409, 'That has moved on since - sort it out by hand.');
        var o2 = clone(oi); delete o2.off; delete o2.cond; o2.pid = a.pid; o2.since = now;
        set['items.' + last.iid] = o2;
        set['people.' + a.pid + '.leave'] = { last: ol.last, at: ol.at, lines: ol.lines.slice(0, -1) };
        E('undo', { i: oi.label, p: op.name });
        return out();
      }
      case 'way': {
        var yi = I(a.iid);
        if (!yi.pid || isObj(yi.off)) throw fail(409, 'Nobody has that.');
        set['items.' + a.iid] = withWay(doc, yi, a, now);
        return out();
      }
      default:
        throw fail(400, 'That is not something a register does.');
    }
  }

  /** How an item is coming back, as said by its holder (or the keeper for
   *  them). An empty `w` clears it. */
  function withWay(doc, it, a, now) {
    var lv = leaving(doc, it.pid);
    if (!lv || lv.done) throw fail(409, 'Nothing is due back yet.');
    var next = clone(it);
    if (a.w === undefined || a.w === '') { delete next.way; return next; }
    if (!inTable(WAYS, a.w)) throw fail(400, 'Pick how it is coming back.');
    var way = { w: a.w, at: now }, ref = a.w === 'post' ? cleanRef(a.ref) : '', n = cleanSay(a.n);
    if (ref) way.ref = ref;
    if (n) way.n = n;
    next.way = way;
    return next;
  }

  /* ------------------------------------------------------------------ *
   * What a person does through their own link - about their own things
   * and nothing else.
   * ------------------------------------------------------------------ */

  function mine(doc, pid, a, ctx) {
    a = isObj(a) ? a : {}; ctx = ctx || {};
    var now = Number(ctx.now) || 0;
    if (!isPid(pid) || !own(doc.people, pid) || !isObj(doc.people[pid])) throw fail(404, 'That is not on your list.');
    var it = isIid(a.iid) && own(doc.items, a.iid) && isObj(doc.items[a.iid]) ? doc.items[a.iid] : null;
    if (!it || it.pid !== pid || isObj(it.off)) throw fail(404, 'That is not on your list.');
    var who = nameOf(doc, pid), next, ev = null;
    switch (a.t) {
      case 'ack':
        next = clone(it); delete next.flag; next.ack = now;
        ev = { t: 'ack', i: it.label, p: who };
        break;
      case 'flag': {
        var n = cleanSay(a.n);
        if (!n) throw fail(400, 'Say what happened to it - “Gave it to Sam in March”.');
        next = clone(it); delete next.ack; next.flag = { n: n, at: now };
        ev = { t: 'flag', i: it.label, p: who };
        break;
      }
      case 'unflag':
        next = clone(it); delete next.flag;
        break;
      case 'way':
        next = withWay(doc, it, a, now);
        if (next.way) ev = { t: 'way', i: it.label, p: who, x: next.way.w };
        break;
      default:
        throw fail(400, 'That is not something your list does.');
    }
    var set = {};
    set['items.' + a.iid] = next;
    if (ev) { ev.at = now; ev.by = who; set.log = (Array.isArray(doc.log) ? doc.log : []).concat([ev]).slice(-LIMITS.log); }
    return { set: set, del: [] };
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
   * view(doc, who): who = {role: 'host'} | {role: 'holder', pid}. Shaped
   * like the document, so the page runs the same `state` on it. The keeper
   * gets the register (never a key hash or an account tag). A PERSON GETS
   * THEIR OWN THINGS AND NOTHING ABOUT ANYBODY ELSE: no other name, no
   * other item, no value, no log, no link key - not even their own.
   * ------------------------------------------------------------------ */

  function view(doc, who) {
    var host = who.role === 'host';
    var v = { id: doc.id, role: host ? 'host' : 'holder', t: String(doc.v || 0), title: str(doc.title), note: str(doc.note), host: { name: str(doc.host && doc.host.name) }, people: {}, items: {} };
    if (host) {
      v.cur = CURS.indexOf(doc.cur) >= 0 ? doc.cur : '$';
      personIds(doc).forEach(function (pid) { v.people[pid] = clone(doc.people[pid]); });
      itemIds(doc).forEach(function (iid) { v.items[iid] = clone(doc.items[iid]); });
      v.log = (Array.isArray(doc.log) ? doc.log : []).filter(isObj).map(clone);
      v.you = { name: v.host.name };
      return v;
    }
    var pid = who.pid, p = doc.people[pid], lv = leaving(doc, pid);
    v.people[pid] = { name: str(p.name) };
    if (lv) {
      v.people[pid].leave = { last: lv.last, at: lv.at, lines: lv.lines.map(function (l) { var o = { iid: l.iid, label: l.label, kind: l.kind, t: l.t, at: l.at, by: l.by }; if (l.tag) o.tag = l.tag; if (l.c) o.c = l.c; if (l.why) o.why = l.why; return o; }) };
      if (lv.done) v.people[pid].leave.done = lv.done;
    }
    heldBy(doc, pid).forEach(function (iid) {
      var it = doc.items[iid], o = { kind: it.kind, label: it.label, tag: str(it.tag), pid: pid, since: Number(it.since) || 0 };
      if (it.ack) o.ack = it.ack;
      if (isObj(it.flag)) o.flag = clone(it.flag);
      if (isObj(it.way)) o.way = clone(it.way);
      v.items[iid] = o;
    });
    v.you = { pid: pid, name: str(p.name) };
    return v;
  }

  /* ------------------------------------------------------------------ *
   * Everything worked out from a register (nothing here is stored)
   * ------------------------------------------------------------------ */

  function state(doc, today) {
    var people = [], byPid = {}, items = [], tot = { people: 0, items: 0, out: 0, outValue: 0, due: 0, dueValue: 0, late: 0, open: 0, closed: 0, flags: 0, unconfirmed: 0, cupboard: 0, off: 0 };
    personIds(doc).forEach(function (pid) {
      var lv = leaving(doc, pid);
      var row = { pid: pid, name: nameOf(doc, pid), items: [], value: 0, flags: 0, unconfirmed: 0, leave: null };
      if (lv) {
        var days = isDay(today) ? dayDiff(today, lv.last) : 0;
        row.leave = { last: lv.last, at: lv.at, lines: lv.lines, done: lv.done, days: days, status: lv.done ? 'done' : days > 0 ? 'late' : 'due', back: lv.lines.length, total: lv.lines.length, ref: lv.done ? receiptRef(doc.id, pid, lv) : '' };
      }
      people.push(row); byPid[pid] = row;
    });
    itemIds(doc).forEach(function (iid) {
      var it = doc.items[iid], off = isObj(it.off), holder = !off && it.pid && byPid[it.pid] ? byPid[it.pid] : null;
      var row = { iid: iid, kind: inTable(KINDS, it.kind) ? it.kind : 'other', label: str(it.label), tag: str(it.tag), value: Number(it.value) || 0, pid: holder ? it.pid : '', since: Number(it.since) || 0, ack: Number(it.ack) || 0, flag: isObj(it.flag) ? it.flag : null, way: isObj(it.way) ? it.way : null, off: off ? it.off : null, cond: str(it.cond), status: off ? 'off' : holder ? 'out' : 'in' };
      items.push(row);
      if (off) { tot.off++; return; }
      tot.items++;
      if (!holder) { tot.cupboard++; return; }
      holder.items.push(row); holder.value += row.value;
      tot.out++; tot.outValue += row.value;
      if (row.flag) { holder.flags++; tot.flags++; } else if (!row.ack) { holder.unconfirmed++; tot.unconfirmed++; }
      if (holder.leave && !holder.leave.done) { row.status = 'due'; tot.due++; tot.dueValue += row.value; if (holder.leave.status === 'late') tot.late++; }
    });
    people.forEach(function (p) {
      tot.people++;
      if (!p.leave) return;
      p.leave.total = p.leave.back + (p.leave.done ? 0 : p.items.length);
      if (p.leave.done) tot.closed++; else tot.open++;
    });
    var open = people.filter(function (p) { return p.leave && !p.leave.done; }).sort(function (a, b) { return b.leave.days - a.leave.days || (a.name < b.name ? -1 : 1); });
    var closed = people.filter(function (p) { return p.leave && p.leave.done; }).sort(function (a, b) { return b.leave.done - a.leave.done; });
    return { people: people, byPid: byPid, items: items, tot: tot, open: open, closed: closed };
  }

  /** "Due in 3 days" / "Last day today" / "6 days late" / "All home". */
  function leaveChip(lv) {
    if (!lv) return { k: '', label: '' };
    if (lv.done) return { k: 's-ok', label: 'All home' };
    if (lv.days > 0) return { k: 's-due', label: plural(lv.days, 'day') + ' late' };
    if (lv.days === 0) return { k: 's-late', label: 'Last day today' };
    if (lv.days === -1) return { k: 's-late', label: 'Last day tomorrow' };
    return { k: 's-way', label: 'Due in ' + (-lv.days) + ' days' };
  }
  function wayLine(way) {
    if (!isObj(way)) return '';
    return labelOf(WAYS, way.w) + (way.ref ? ' · ' + way.ref : '') + (way.n ? ' - “' + way.n + '”' : '');
  }

  /* ------------------------------------------------------------------ *
   * The receipt: a reference both sides can quote, and the same words on
   * both phones. It is a reference, not a signature.
   * ------------------------------------------------------------------ */

  var REF_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  function fnv(s, seed) { var h = seed >>> 0; for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; } return h; }
  function receiptRef(id, pid, lv) {
    var s = id + '|' + pid + '|' + lv.done + '|' + lv.lines.map(function (l) { return l.iid + ':' + l.t + ':' + l.at; }).join(',');
    var a = fnv(s, 2166136261), b = fnv(s, 84696351), out = '';
    for (var i = 0; i < 4; i++) { out += REF_CHARS[a & 31]; a >>>= 5; }
    out += '-';
    for (var j = 0; j < 4; j++) { out += REF_CHARS[b & 31]; b >>>= 5; }
    return 'HB-' + out;
  }
  function lineSays(l, offMin) {
    var what = str(l.label) + (l.tag ? ' (' + l.tag + ')' : ''), day = shortDay(dayOf(l.at, offMin));
    if (l.t === 'off') return what + ' - written off (' + labelOf(WHYS, l.why).toLowerCase() + ') ' + day;
    return what + ' - back ' + day + ', ' + (labelOf(CONDS, l.c) || 'Good').toLowerCase() + ' condition, checked in by ' + (str(l.by) || 'the keeper');
  }
  function receiptText(v, pid, offMin) {
    var lv = leaving(v, pid);
    if (!lv || !lv.done) return '';
    return ['Handback receipt ' + receiptRef(v.id, pid, lv), v.title + ' - ' + nameOf(v, pid),
      'Everything signed out to ' + first(nameOf(v, pid)) + ' is accounted for as of ' + sayDay(dayOf(lv.done, offMin), true) + '.']
      .concat(lv.lines.map(function (l) { return '- ' + lineSays(l, offMin); })).join('\n');
  }

  /* ------------------------------------------------------------------ *
   * The reminder: firmer as the days pass, never a threat. Nothing here
   * mentions pay - what an employer may hold back is a question for a
   * lawyer, not for a template.
   * ------------------------------------------------------------------ */

  function nudge(v, pid, today, link) {
    var lv = leaving(v, pid), name = first(nameOf(v, pid)), keeper = str(v.host && v.host.name) || 'the office';
    if (!lv || lv.done || !isDay(today)) return { stage: '', text: '' };
    var held = heldBy(v, pid).map(function (id) { return v.items[id].label; });
    var what = listOf(held), d = dayDiff(today, lv.last), n = held.length, these = n === 1 ? 'this is' : 'these are';
    var tail = '\n' + (v.note ? v.note.replace(/[.\s]+$/, '') + '. ' : '') + 'Thanks - ' + keeper;
    var stage, text;
    if (d < -1) { stage = 'early'; text = 'Hi ' + name + ' - before your last day on ' + sayDay(lv.last) + ', could you hand back: ' + what + '? Your list is here, and you can say how each one is coming back: ' + link + tail; }
    else if (d <= 0) { stage = 'lastday'; text = 'Hi ' + name + ' - your last day is ' + (d === 0 ? 'today' : 'tomorrow') + '. Still to hand back: ' + what + '. Your list, where you can say how each one is coming back: ' + link + tail; }
    else if (d <= 6) { stage = 'after'; text = 'Hi ' + name + ' - hope all is well. ' + (n === 1 ? 'One thing is' : n + ' things are') + ' still signed out to you: ' + what + '. Could you say how ' + (n === 1 ? 'it is' : 'they are') + ' coming back? ' + link + tail; }
    else if (d <= 20) { stage = 'firm'; text = 'Hi ' + name + ' - it has been ' + d + ' days since your last day and ' + these + ' still signed out to you: ' + what + '. I need to close this out this week. If something is lost, or you would like to keep it, say so on your list and we will sort it out: ' + link + tail; }
    else { stage = 'final'; text = 'Hi ' + name + ' - a last note from me on this. ' + d + ' days after your last day, ' + these + ' still signed out to you: ' + what + '. Please reply, or use your list, by ' + sayDay(addDays(today, 7)) + ' - after that I will have to pass it on. ' + link + tail; }
    return { stage: stage, text: text };
  }

  /* ------------------------------------------------------------------ *
   * In and out: a pasted list, and the CSV
   * ------------------------------------------------------------------ */

  /** A pasted list, one thing to a line: what it is, then - in any order -
   *  its tag, what it cost and who has it, split by commas or tabs.
   *  Nothing is guessed beyond that; a line that cannot be read is
   *  reported, not dropped quietly. */
  function parseItems(text) {
    var out = { items: [], errors: [] };
    str(text).split(/\r?\n/).forEach(function (raw, i) {
      if (!raw.trim()) return;
      var cells = raw.split(/\t|,(?!\d{3}(?:\D|$))/).map(function (c) { return c.trim().replace(/^"(.*)"$/, '$1').trim(); });
      if (i === 0 && !/\d/.test(raw) && /\b(tag|serial|asset|item|value|cost)\b/i.test(raw)) return; // a header row
      try {
        var row = { label: cells[0], tag: '', value: '', who: '' };
        cells.slice(1).forEach(function (c) {
          if (!c) return;
          if (row.value === '' && /^[$£€]?\s*\d[\d,]*(\.\d{1,2})?$/.test(c) && !/^\d{7,}$/.test(c)) row.value = c;
          else if (!row.tag && /\d/.test(c) && c.length <= LIMITS.tag) row.tag = c;
          else if (!row.who) row.who = c;
          else throw fail(400, 'Too many columns - what it is, its tag, what it cost, who has it.');
        });
        var it = cleanItem(row);
        it.who = row.who ? cleanPerson(row.who) : '';
        if (row.who && !it.who) throw fail(400, 'A name needs at least one letter.');
        out.items.push(it);
      } catch (e) { out.errors.push({ line: i + 1, why: e.expose ? e.message : 'Could not read that line.' }); }
    });
    return out;
  }
  // A cell a spreadsheet would run as a formula is opened with an apostrophe.
  function cell(v) { var s = str(v); if (/^[=+\-@\t\r]/.test(s)) s = '\'' + s; return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; }
  function csv(doc, today, offMin) {
    var st = state(doc, today), rows = [['Item', 'Kind', 'Tag', 'Value', 'Status', 'Held by', 'Since', 'Confirmed', 'Last day', 'Days late', 'Note']];
    st.items.forEach(function (it) {
      var p = it.pid ? st.byPid[it.pid] : null, lv = p && p.leave && !p.leave.done ? p.leave : null;
      var status = it.status === 'off' ? 'Written off (' + labelOf(WHYS, it.off.why).toLowerCase() + ')' : it.status === 'in' ? 'In the cupboard' : it.status === 'due' ? 'Due back' : 'Signed out';
      var note = it.flag ? 'Flagged: ' + it.flag.n : it.way ? wayLine(it.way) : it.off && it.off.n ? it.off.n : '';
      rows.push([it.label, labelOf(KINDS, it.kind), it.tag, it.value ? String(it.value) : '', status, p ? p.name : '', it.since ? dayOf(it.since, offMin) : '', it.pid ? (it.ack ? 'yes' : 'no') : '', lv ? lv.last : '', lv && lv.days > 0 ? String(lv.days) : '', note]);
    });
    return rows.map(function (r) { return r.map(cell).join(','); }).join('\r\n') + '\r\n';
  }

  /** One event, in words. */
  function logLine(e) {
    var i = str(e.i), p = str(e.p), by = str(e.by) || 'Someone';
    switch (e.t) {
      case 'add': return by + ' added ' + plural(Number(e.x) || 1, 'thing');
      case 'give': return by + ' gave ' + i + ' to ' + p + (e.x ? ' (from ' + e.x + ')' : '');
      case 'in': return i + ' came back from ' + p + ' - ' + (labelOf(CONDS, e.x) || 'Good').toLowerCase();
      case 'off': return i + ' was written off (' + (labelOf(WHYS, e.x) || 'Lost').toLowerCase() + ')';
      case 'restore': return i + ' was put back on the register';
      case 'leave': return p + ' is leaving - last day ' + shortDay(str(e.x));
      case 'unleave': return p + '’s handback was cancelled';
      case 'done': return p + ' has handed everything back';
      case 'undo': return by + ' took back the check-in of ' + i;
      case 'ack': return p + ' confirmed ' + i;
      case 'flag': return p + ' flagged ' + i;
      case 'way': return p + ': ' + i + ' - ' + (labelOf(WAYS, e.x) || '').toLowerCase();
      default: return '';
    }
  }

  return {
    LIMITS: LIMITS, HOST_ONLY: HOST_ONLY, KINDS: KINDS, CONDS: CONDS, WHYS: WHYS, WAYS: WAYS, CURS: CURS,
    fail: fail, own: own, isObj: isObj, clone: clone, labelOf: labelOf, inTable: inTable,
    str: str, line: line, esc: esc, norm: norm, cleanName: cleanName, refuse: refuse, field: field, cleanPerson: cleanPerson, cleanTag: cleanTag, cleanRef: cleanRef, cleanValue: cleanValue, cleanSay: cleanSay,
    plural: plural, initials: initials, first: first, money: money, listOf: listOf, guessKind: guessKind,
    isDay: isDay, dayDiff: dayDiff, addDays: addDays, dayOf: dayOf, sayDay: sayDay, shortDay: shortDay,
    newId: newId, isGid: isGid, isPid: isPid, isIid: isIid, isKey: isKey, mineLink: mineLink, parseMine: parseMine,
    cleanBook: cleanBook, cleanItem: cleanItem, personIds: personIds, itemIds: itemIds, nameOf: nameOf, heldBy: heldBy, leaving: leaving, clash: clash, expired: expired,
    act: act, mine: mine, patch: patch, view: view, state: state, leaveChip: leaveChip, wayLine: wayLine,
    receiptRef: receiptRef, receiptText: receiptText, lineSays: lineSays, nudge: nudge, parseItems: parseItems, csv: csv, logLine: logLine,
  };
});
