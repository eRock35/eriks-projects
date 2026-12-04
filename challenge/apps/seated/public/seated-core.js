/* Seated - the rules, in one file, run three times: in the page
 * (window.SeatedCore), on the server and in the tests (require).
 *
 * A PLAN is one dinner's seating: its tables (round, long, or long with a
 * seat at each end), its guests (a name, and the household they came
 * with), who sits in which seat, and the host's WISHES - these two
 * together, those two apart.
 *
 * What is decided here: what a plan, a table and a guest may hold; every
 * change the host can make (one door, `act`); which seats are next to
 * which; whether each wish is met; the arrangement "Seat everyone" finds;
 * what each side is shown (`view`: a guest with the link sees who sits
 * where and NEVER a wish, a household or a lock); and the words.
 *
 * NO CLOCK AND NO DICE: "now", every new id, every link key and the seed
 * the arrangement starts from are handed in (tested), so the same input
 * gives the same answer in the page and on the server.
 *
 * NOTHING ABOUT A PERSON BUT A NAME: every text field passes `refuse` (no
 * email address, no link, no phone number, no markup).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SeatedCore = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var LIMITS = {
    name: 20,        // the host's first name
    guest: 30,       // a guest: "Grandma Rose"
    title: 60,       // "Christmas dinner"
    when: 60,        // "Friday the 25th, 4 o'clock"
    grp: 30,         // a household: "The Okafors"
    tname: 24,       // a table: "The big table"
    tables: 12,      // tables in one plan
    guests: 150,     // guests in one plan (refused, never cut)
    rules: 80,       // wishes in one plan
    batch: 80,       // guests added in one go
    keepDays: 120,   // kept this long after its last change
  };
  // A shape, what it is called, and how many seats it may have.
  var SHAPES = [['round', 'Round', 2, 12], ['long', 'Long', 2, 16], ['heads', 'Long, a seat at each end', 4, 16]];
  var WISHES = [['with', 'Together'], ['apart', 'Apart']];

  function fail(status, message, extra) {
    var e = new Error(message);
    e.status = status; e.expose = true;
    if (extra) for (var k in extra) if (Object.prototype.hasOwnProperty.call(extra, k)) e[k] = extra[k];
    return e;
  }
  function own(o, k) { return Boolean(o) && typeof o === 'object' && Object.prototype.hasOwnProperty.call(o, k); }
  function isObj(v) { return Boolean(v) && typeof v === 'object' && !Array.isArray(v); }
  function clone(v) { return v === undefined ? v : JSON.parse(JSON.stringify(v)); }
  function shapeOf(k) { for (var i = 0; i < SHAPES.length; i++) if (SHAPES[i][0] === k) return SHAPES[i]; return null; }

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
  /** Why a piece of free text is not kept - or ''. Seated keeps names and
   *  nothing else about anyone, and this is where that is held. */
  function refuse(v) {
    var s = str(v);
    if (/[@＠﹫]/.test(s)) return 'No email addresses, please - Seated keeps names and seats, nothing else.';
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
    var s = line(v, max * 2).replace(/[^\p{L}\p{M}\p{Nd}' ’.-]/gu, ' ').replace(/\s+/g, ' ').replace(/^[ '.’-]+|[ '’-]+$/g, '').trim();
    s = Array.from(s).slice(0, max).join('').trim();
    return /\p{L}/u.test(s) ? s : '';
  }
  /** The host's first name. */
  function cleanName(v) { return refuse(v) ? '' : nameLike(str(v).replace(/\p{Nd}/gu, ' '), LIMITS.name); }
  /** A guest: "Grandma Rose". Refused with a reason, or cleaned; '' when
   *  nothing is left. */
  function cleanGuest(v) {
    var why = refuse(v);
    if (why) throw fail(400, 'A guest’s name: ' + why);
    return nameLike(v, LIMITS.guest);
  }
  /** A household: "The Okafors" - or '' for none. */
  function cleanGrp(v) {
    var why = refuse(v);
    if (why) throw fail(400, 'The household: ' + why);
    return nameLike(v, LIMITS.grp);
  }
  function plural(n, one, many) { return n + ' ' + (n === 1 ? one : (many || one + 's')); }
  function initials(name) { var w = String(name || '?').split(/[\s.-]+/).filter(Boolean); return (w.length > 1 ? Array.from(w[0])[0] + Array.from(w[w.length - 1])[0] : Array.from(w[0] || '?').slice(0, 2).join('')).toUpperCase(); }
  /** A name cut to fit beside a seat: whole, or its start and an ellipsis. */
  function short(name, max) { var a = Array.from(str(name)); return a.length <= max ? a.join('') : a.slice(0, max - 1).join('').trim() + '…'; }
  function listOf(a, max) {
    a = a.slice(); max = max || 6;
    if (a.length > max) { var more = a.length - (max - 1); a = a.slice(0, max - 1); a.push(more + ' more'); }
    return a.length <= 1 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1];
  }

  /* ------------------------------------------------------------------ *
   * Ids and the link
   * ------------------------------------------------------------------ */

  var ID_CHARS = 'abcdefghijkmnpqrstuvwxyz23456789';
  function newId(rand, n, prefix) { var s = prefix || ''; for (var i = 0; i < (n || 8); i++) s += ID_CHARS[rand(ID_CHARS.length)]; return s; }
  function isPlanId(v) { return typeof v === 'string' && /^[A-Za-z0-9_-]{16}$/.test(v); }
  function isTid(v) { return typeof v === 'string' && /^t[a-z0-9]{8}$/.test(v); }
  function isGid(v) { return typeof v === 'string' && /^g[a-z0-9]{8}$/.test(v); }
  function isRid(v) { return typeof v === 'string' && /^r[a-z0-9]{8}$/.test(v); }
  function isKey(v) { return typeof v === 'string' && /^[A-Za-z0-9_-]{22}$/.test(v); }
  /** The guests' link. Everything after the # stays in the browser. */
  function seeLink(here, id, k) { return here + '#see=' + id + '.' + k; }
  function parseSee(hash) {
    var m = /^#?see=([A-Za-z0-9_-]{16})\.([A-Za-z0-9_-]{22})$/.exec(str(hash));
    return m ? { id: m[1], k: m[2] } : null;
  }

  /* ------------------------------------------------------------------ *
   * Tables: which seat is next to which, and where each one is drawn
   *
   * round  seats 0..n-1 clockwise from the top
   * long   the left side top to bottom, then the right side top to bottom
   * heads  seat 0 at the top end, the left side, the right side, and the
   *        last seat at the bottom end
   * ------------------------------------------------------------------ */

  function sides(shape, n) {
    if (shape === 'long') { var a = Math.ceil(n / 2); return { head: 0, a: a, b: n - a }; }
    var l = Math.ceil((n - 2) / 2);
    return { head: 1, a: l, b: n - 2 - l };
  }
  /** geom(shape, n) -> {next: [[seat...]], across: [[seat...]]} */
  function geom(shape, n) {
    var next = [], across = [], i;
    for (i = 0; i < n; i++) { next.push([]); across.push([]); }
    function link(list, x, y) { if (x !== y && list[x].indexOf(y) < 0) { list[x].push(y); list[y].push(x); } }
    function done() { var up = function (x, y) { return x - y; }; next.forEach(function (l) { l.sort(up); }); across.forEach(function (l) { l.sort(up); }); return { next: next, across: across }; }
    if (shape === 'round') { for (i = 0; i < n; i++) link(next, i, (i + 1) % n); return done(); }
    var s = sides(shape, n), l0 = s.head, r0 = s.head + s.a;
    for (i = 0; i + 1 < s.a; i++) link(next, l0 + i, l0 + i + 1);
    for (i = 0; i + 1 < s.b; i++) link(next, r0 + i, r0 + i + 1);
    for (i = 0; i < Math.min(s.a, s.b); i++) link(across, l0 + i, r0 + i);
    if (s.head) {
      link(next, 0, l0); if (s.b) link(next, 0, r0);
      link(next, n - 1, l0 + s.a - 1); if (s.b) link(next, n - 1, r0 + s.b - 1);
    }
    return done();
  }
  /** Where a table and its seats are drawn, in a box 340 wide (360 for a long table):
   *  {w, h, table: {kind: 'circle', cx, cy, r} | {kind: 'rect', x, y, w, h},
   *   seats: [{x, y, lx, ly, anchor, max}]} - (lx, ly) is where the name
   *  goes, `max` how many characters fit there. */
  function layout(shape, n) {
    var seats = [], i;
    if (shape === 'round') {
      for (i = 0; i < n; i++) {
        var ang = -Math.PI / 2 + i * 2 * Math.PI / n, x = 170 + 122 * Math.cos(ang), y = 162 + 122 * Math.sin(ang);
        seats.push({ x: Math.round(x), y: Math.round(y), lx: Math.round(x), ly: Math.round(y) + 37, anchor: 'middle', max: n > 8 ? 7 : 9 });
      }
      return { w: 340, h: 340, table: { kind: 'circle', cx: 170, cy: 162, r: 72 }, seats: seats };
    }
    var s = sides(shape, n), rows = Math.max(s.a, s.b, 1), top = s.head ? 86 : 34, row = 56;
    var h = top + rows * row + (s.head ? 62 : 6);
    if (s.head) seats.push({ x: 180, y: 30, lx: 214, ly: 35, anchor: 'start', max: 20 });
    for (i = 0; i < s.a; i++) seats.push({ x: 124, y: top + i * row + 22, lx: 94, ly: top + i * row + 27, anchor: 'end', max: 13 });
    for (i = 0; i < s.b; i++) seats.push({ x: 236, y: top + i * row + 22, lx: 266, ly: top + i * row + 27, anchor: 'start', max: 13 });
    if (s.head) seats.push({ x: 180, y: h - 30, lx: 214, ly: h - 25, anchor: 'start', max: 20 });
    return { w: 360, h: h, table: { kind: 'rect', x: 154, y: top - 6, w: 52, h: rows * row }, seats: seats };
  }

  /* ------------------------------------------------------------------ *
   * What a plan may hold
   * ------------------------------------------------------------------ */

  function cleanPlan(b) {
    b = isObj(b) ? b : {};
    var title = field(b.title, LIMITS.title, 'The name');
    if (!title) throw fail(400, 'Give the dinner a name - “Christmas dinner” will do.');
    return { title: title, when: field(b.when, LIMITS.when, 'When it is') };
  }
  function cleanTable(b) {
    b = isObj(b) ? b : {};
    var sh = shapeOf(b.shape);
    if (!sh) throw fail(400, 'Pick the table’s shape.');
    var n = b.seats;
    if (typeof n !== 'number' || !Number.isInteger(n) || n < sh[2] || n > sh[3]) throw fail(400, 'That shape seats ' + sh[2] + ' to ' + sh[3] + '.');
    return { name: field(b.name, LIMITS.tname, 'The table’s name'), shape: sh[0], seats: n };
  }
  function tableIds(doc) {
    var t = isObj(doc && doc.tables) ? doc.tables : {};
    return Object.keys(t).filter(function (id) { return isTid(id) && isObj(t[id]) && shapeOf(t[id].shape); }).sort(function (a, b) { return (Number(t[a].o) || 0) - (Number(t[b].o) || 0) || (a < b ? -1 : 1); });
  }
  function guestIds(doc) {
    var g = isObj(doc && doc.guests) ? doc.guests : {};
    return Object.keys(g).filter(function (id) { return isGid(id) && isObj(g[id]); }).sort(function (a, b) { var x = norm(g[a].name), y = norm(g[b].name); return x < y ? -1 : x > y ? 1 : a < b ? -1 : 1; });
  }
  function ruleIds(doc) {
    var r = isObj(doc && doc.rules) ? doc.rules : {};
    return Object.keys(r).filter(function (id) { return isRid(id) && isObj(r[id]) && (r[id].t === 'with' || r[id].t === 'apart') && own(doc.guests, r[id].a) && own(doc.guests, r[id].b); }).sort();
  }
  function nameOf(doc, gid) { return gid && own(doc.guests, gid) && isObj(doc.guests[gid]) ? str(doc.guests[gid].name) || 'Someone' : 'Someone'; }
  function tableName(doc, tid, i) { var t = doc.tables[tid]; return str(t && t.name) || 'Table ' + (i === undefined ? tableIds(doc).indexOf(tid) + 1 : i + 1); }
  function clash(doc, name, exceptId) {
    var n = norm(name);
    return guestIds(doc).some(function (id) { return id !== exceptId && norm(doc.guests[id].name) === n; });
  }
  function expired(doc, nowMs) {
    var at = Date.parse(doc && doc.updatedAt);
    return !isFinite(at) || nowMs - at > LIMITS.keepDays * 86400000;
  }
  /** Who is in which seat: {<tid>: [gid | null, ...]}. A guest whose seat
   *  does not exist (or is taken) simply has none. */
  function seating(doc) {
    var map = {}, tids = tableIds(doc);
    tids.forEach(function (tid) { var a = []; for (var i = 0; i < doc.tables[tid].seats; i++) a.push(null); map[tid] = a; });
    guestIds(doc).forEach(function (gid) {
      var g = doc.guests[gid];
      if (own(map, g.tid) && Number.isInteger(g.seat) && g.seat >= 0 && g.seat < map[g.tid].length && map[g.tid][g.seat] === null) map[g.tid][g.seat] = gid;
    });
    return map;
  }
  function seatOf(map, gid) {
    for (var tid in map) if (own(map, tid)) { var i = map[tid].indexOf(gid); if (i >= 0) return { tid: tid, seat: i }; }
    return null;
  }

  /* ------------------------------------------------------------------ *
   * Everything worked out from a plan (nothing here is stored)
   * ------------------------------------------------------------------ */

  function state(doc) {
    var tids = tableIds(doc), gids = guestIds(doc), map = seating(doc), where = {}, G = {};
    tids.forEach(function (tid) { G[tid] = geom(doc.tables[tid].shape, doc.tables[tid].seats); });
    gids.forEach(function (gid) { where[gid] = seatOf(map, gid); });
    function beside(a, b) { var x = where[a], y = where[b]; return Boolean(x && y && x.tid === y.tid && (G[x.tid].next[x.seat].indexOf(y.seat) >= 0 || G[x.tid].across[x.seat].indexOf(y.seat) >= 0)); }
    var bad = {}, issues = [], notes = [], met = 0, broken = 0, wait = 0;
    var rules = ruleIds(doc).map(function (rid) {
      var r = doc.rules[rid], a = nameOf(doc, r.a), b = nameOf(doc, r.b), s, why = '';
      if (!where[r.a] || !where[r.b]) { s = 'wait'; wait++; why = (where[r.a] ? b : where[r.b] ? a : a + ' and ' + b) + (where[r.a] || where[r.b] ? ' has' : ' have') + ' no seat yet'; }
      else if (r.t === 'with') {
        if (beside(r.a, r.b)) { s = 'met'; met++; }
        else { s = 'broken'; broken++; why = where[r.a].tid === where[r.b].tid ? 'at the same table, but not side by side' : 'at different tables'; }
      } else if (beside(r.a, r.b)) { s = 'broken'; broken++; why = 'right beside each other'; }
      else { s = 'met'; met++; }
      if (s === 'broken') { bad[r.a] = 1; bad[r.b] = 1; issues.push({ k: r.t, rid: rid, text: r.t === 'with' ? a + ' and ' + b + ' should be together - they are ' + why + '.' : a + ' and ' + b + ' should be apart - they are ' + why + '.' }); }
      return { rid: rid, t: r.t, a: r.a, b: r.b, s: s, why: why };
    });
    // A household: everyone who came together, kept at one table. Someone
    // locked in a seat was put there on purpose (the kids' table), so they
    // do not count as split from the rest. It is a note, not a broken wish.
    var byGrp = Object.create(null);
    gids.forEach(function (gid) { var k = norm(doc.guests[gid].grp); if (k) (byGrp[k] = byGrp[k] || { grp: doc.guests[gid].grp, gids: [] }).gids.push(gid); });
    var split = 0;
    var groups = Object.keys(byGrp).sort().map(function (k) {
      var g = byGrp[k], t = {};
      g.gids.forEach(function (gid) { if (where[gid] && !doc.guests[gid].lock) t[where[gid].tid] = 1; });
      g.tables = Object.keys(t).length; g.split = g.tables > 1;
      if (g.split) { split++; notes.push(g.grp + ' are split across ' + g.tables + ' tables.'); }
      return g;
    });
    var unseated = gids.filter(function (gid) { return !where[gid]; });
    var seats = 0;
    var tables = tids.map(function (tid, i) {
      var t = doc.tables[tid], n = map[tid].filter(Boolean).length;
      seats += t.seats;
      return { tid: tid, name: tableName(doc, tid, i), named: Boolean(str(t.name)), shape: t.shape, n: t.seats, seats: map[tid], taken: n, free: t.seats - n };
    });
    if (gids.length > seats) issues.unshift({ k: 'short', text: plural(gids.length, 'guest') + ' and ' + plural(seats, 'seat') + ' - add ' + plural(gids.length - seats, 'more seat') + '.' });
    var seated = gids.length - unseated.length;
    return {
      tables: tables, guests: gids, where: where, unseated: unseated, rules: rules, groups: groups, issues: issues, notes: notes, bad: bad,
      tot: { guests: gids.length, seated: seated, seats: seats, wishes: rules.length, met: met, broken: broken, wait: wait, split: split, locked: gids.filter(function (id) { return doc.guests[id].lock && where[id]; }).length },
      done: gids.length > 0 && !unseated.length && !broken,
    };
  }
  /** Who a guest sits beside and across from - for "find your seat". */
  function around(doc, gid) {
    var map = seating(doc), at = seatOf(map, gid);
    if (!at) return null;
    var t = doc.tables[at.tid], g = geom(t.shape, t.seats);
    function names(list) { return list.map(function (i) { return map[at.tid][i]; }).filter(Boolean).map(function (id) { return nameOf(doc, id); }); }
    return { tid: at.tid, table: tableName(doc, at.tid), seat: at.seat, beside: names(g.next[at.seat]), across: names(g.across[at.seat]), head: t.shape === 'heads' && (at.seat === 0 || at.seat === t.seats - 1) };
  }
  function aroundText(doc, gid) {
    var a = around(doc, gid);
    if (!a) return nameOf(doc, gid) + ' has no seat yet.';
    var s = a.table + (a.head ? ', at the head' : '');
    if (a.beside.length) s += ', next to ' + listOf(a.beside);
    if (a.across.length) s += (a.beside.length ? ', ' : ', ') + 'across from ' + listOf(a.across);
    return s + '.';
  }
  /** The whole chart in words, for a message. */
  function chartText(doc) {
    var s = state(doc), out = [str(doc.title) + (doc.when ? ' - ' + doc.when : ''), ''];
    s.tables.forEach(function (t) {
      var names = t.seats.filter(Boolean).map(function (id) { return nameOf(doc, id); });
      out.push(t.name + ' (' + plural(names.length, 'seat') + ' taken of ' + t.n + ')');
      out.push(names.length ? names.join(', ') : 'Nobody yet');
      out.push('');
    });
    if (s.unseated.length) out.push('No seat yet: ' + s.unseated.map(function (id) { return nameOf(doc, id); }).join(', '));
    return out.join('\n').trim();
  }

  /* ------------------------------------------------------------------ *
   * "Seat everyone": the arrangement
   *
   * Whoever is locked stays put; everyone else is dealt into the seats
   * that are left and then swapped about, from a seed that is handed in,
   * until as few wishes as possible are broken. What it weighs, heaviest
   * first: a wish (together, apart); a household at one table (whoever is
   * locked aside); nobody stranded with an empty chair on both sides;
   * tables about as full as each other; and, last, nobody moved to
   * another table for no reason.
   * ------------------------------------------------------------------ */

  function rng(seed) {
    var a = (Number(seed) >>> 0) || 1;
    return function () { a = (a + 0x6D2B79F5) >>> 0; var t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  }
  /** arrange(doc, seed) -> {<gid>: {tid, seat} | null} for every guest who
   *  is not locked in a seat. */
  function arrange(doc, seed) {
    var rand = rng(seed), tids = tableIds(doc), gids = guestIds(doc), map = seating(doc);
    // Every seat gets a number; a locked guest holds theirs.
    var seatTid = [], seatIdx = [], tOf = [], adj = [], nextOnly = [], base = {}, tSize = [];
    tids.forEach(function (tid, ti) {
      var t = doc.tables[tid], g = geom(t.shape, t.seats);
      base[tid] = seatTid.length; tSize.push(t.seats);
      for (var i = 0; i < t.seats; i++) {
        seatTid.push(tid); seatIdx.push(i); tOf.push(ti);
        adj.push(g.next[i].concat(g.across[i]).map(function (x) { return base[tid] + x; }));
        nextOnly.push(g.next[i].map(function (x) { return base[tid] + x; }));
      }
    });
    var home = gids.map(function (gid) { var at = seatOf(map, gid); return at ? tids.indexOf(at.tid) : -1; });
    var S = seatTid.length, occ = new Array(S).fill(-1), pos = new Array(gids.length).fill(-1), fixed = new Array(S).fill(false), idx = {};
    gids.forEach(function (gid, i) { idx[gid] = i; });
    var movable = [];
    gids.forEach(function (gid, i) {
      var at = seatOf(map, gid);
      if (at && doc.guests[gid].lock) { var s = base[at.tid] + at.seat; occ[s] = i; pos[i] = s; fixed[s] = true; } else movable.push(i);
    });
    var free = []; for (var s0 = 0; s0 < S; s0++) if (!fixed[s0]) free.push(s0);
    var rules = ruleIds(doc).map(function (rid) { var r = doc.rules[rid]; return [r.t === 'with' ? 1 : 0, idx[r.a], idx[r.b]]; });
    var grpOf = new Array(gids.length).fill(-1), grpKeys = Object.create(null), grpN = 0, grpSize = [];
    gids.forEach(function (gid, i) { var k = norm(doc.guests[gid].grp); if (!k || (pos[i] >= 0 && fixed[pos[i]])) return; if (!(k in grpKeys)) { grpKeys[k] = grpN++; grpSize.push(0); } grpOf[i] = grpKeys[k]; grpSize[grpOf[i]]++; });

    // Dealt in: households together, the biggest first, table by table -
    // each table filled to the same share.
    var order = movable.slice().sort(function (a, b) {
      var ga = grpOf[a], gb = grpOf[b], sa = ga < 0 ? 0 : grpSize[ga], sb = gb < 0 ? 0 : grpSize[gb];
      return sb - sa || ga - gb || a - b;
    });
    var total = gids.length, share = S ? Math.min(1, total / S) : 0, cursor = 0, taken = tids.map(function () { return 0; });
    for (var f0 = 0; f0 < S; f0++) if (fixed[f0]) taken[tOf[f0]]++;
    order.forEach(function (gi) {
      // The first free seat at a table still under its share; else any free seat.
      var pick = -1, k;
      for (k = 0; k < free.length; k++) { var c = free[(cursor + k) % free.length]; if (occ[c] < 0 && taken[tOf[c]] < Math.ceil(share * tSize[tOf[c]])) { pick = c; cursor = (cursor + k) % free.length; break; } }
      if (pick < 0) for (k = 0; k < free.length; k++) if (occ[free[k]] < 0) { pick = free[k]; break; }
      if (pick >= 0) { occ[pick] = gi; pos[gi] = pick; taken[tOf[pick]]++; }
    });

    function cost() {
      var c = 0, i, j, r, a, b;
      for (i = 0; i < rules.length; i++) {
        r = rules[i]; a = pos[r[1]]; b = pos[r[2]];
        if (a < 0 || b < 0) { c += r[0] ? 6 : 0; continue; }
        var near = adj[a].indexOf(b) >= 0;
        if (r[0]) { if (!near) c += tOf[a] === tOf[b] ? 10 : 12; }
        else if (near) c += 10; else if (tOf[a] === tOf[b] && tids.length > 1) c += 1;
      }
      var seen = {}, fill = tids.map(function () { return 0; });
      for (i = 0; i < pos.length; i++) {
        a = pos[i]; if (a < 0) continue;
        fill[tOf[a]]++;
        if (home[i] >= 0 && home[i] !== tOf[a]) c += 0.6;
        var g = grpOf[i], friend = false, anyone = false;
        for (j = 0; j < nextOnly[a].length; j++) if (occ[nextOnly[a][j]] >= 0) anyone = true;
        if (!anyone && nextOnly[a].length) c += 3;
        if (g < 0) continue;
        var key = g + ':' + tOf[a];
        if (!seen[key]) { seen[key] = 1; seen[g] = (seen[g] || 0) + 1; if (seen[g] > 1) c += 5; }
        if (grpSize[g] > 1) { for (j = 0; j < adj[a].length; j++) { b = occ[adj[a][j]]; if (b >= 0 && grpOf[b] === g) friend = true; } if (!friend) c += 1; }
      }
      for (i = 0; i < fill.length; i++) { var d = fill[i] / tSize[i] - share; c += 8 * d * d; }
      return c;
    }
    var cur = cost(), best = cur, bestOcc = occ.slice();
    var steps = free.length > 1 ? Math.min(20000, 3000 + 150 * movable.length) : 0, T = 6, cool = steps ? Math.pow(0.02 / 6, 1 / steps) : 1;
    for (var n = 0; n < steps && best > 0.0001; n++, T *= cool) {
      var x = free[Math.floor(rand() * free.length)], y = free[Math.floor(rand() * free.length)];
      if (x === y || (occ[x] < 0 && occ[y] < 0)) continue;
      var gx = occ[x], gy = occ[y];
      occ[x] = gy; occ[y] = gx; if (gx >= 0) pos[gx] = y; if (gy >= 0) pos[gy] = x;
      var nc = cost();
      if (nc <= cur || rand() < Math.exp((cur - nc) / T)) { cur = nc; if (nc < best) { best = nc; bestOcc = occ.slice(); } }
      else { occ[x] = gx; occ[y] = gy; if (gx >= 0) pos[gx] = x; if (gy >= 0) pos[gy] = y; }
    }
    var out = {};
    movable.forEach(function (gi) { out[gids[gi]] = null; });
    bestOcc.forEach(function (gi, s) { if (gi >= 0 && !fixed[s]) out[gids[gi]] = { tid: seatTid[s], seat: seatIdx[s] }; });
    return out;
  }

  /* ------------------------------------------------------------------ *
   * The host's one door
   *
   * act(doc, action, ctx) -> {set: {'a.b': value}, del: ['a.c']}
   * ctx = {now, seed, ids: [...], keys: [...]}
   * ------------------------------------------------------------------ */

  function act(doc, a, ctx) {
    a = isObj(a) ? a : {}; ctx = ctx || {};
    var now = Number(ctx.now) || 0, ids = (ctx.ids || []).slice(), keys = (ctx.keys || []).slice();
    var set = {}, del = [];
    function out() { return { set: set, del: del }; }
    function T(tid) { if (!isTid(tid) || !own(doc.tables, tid) || !isObj(doc.tables[tid])) throw fail(404, 'That table is not in this plan.'); return doc.tables[tid]; }
    function Gs(gid) { if (!isGid(gid) || !own(doc.guests, gid) || !isObj(doc.guests[gid])) throw fail(404, 'That guest is not in this plan.'); return doc.guests[gid]; }
    function nextId(prefix) { var id = ids.shift(); if (typeof id !== 'string') throw fail(500, 'Out of ids.'); return prefix + id.replace(/^[a-z]/, ''); }
    function unseat(gid) { del.push('guests.' + gid + '.tid', 'guests.' + gid + '.seat', 'guests.' + gid + '.lock'); }
    function place(gid, at) { set['guests.' + gid + '.tid'] = at.tid; set['guests.' + gid + '.seat'] = at.seat; }

    switch (a.t) {
      case 'details': {
        var d = cleanPlan(a);
        set.title = d.title; set.when = d.when;
        return out();
      }
      case 'addtable': {
        if (tableIds(doc).length >= LIMITS.tables) throw fail(409, 'A plan holds ' + LIMITS.tables + ' tables at most.');
        var nt = cleanTable(a);
        nt.o = now;
        set['tables.' + nextId('t')] = nt;
        return out();
      }
      case 'edittable': {
        T(a.tid);
        var et = cleanTable(a), map0 = seating(doc);
        et.o = Number(doc.tables[a.tid].o) || 0;
        set['tables.' + a.tid] = et;
        // Whoever sat in a seat that is gone has no seat now.
        map0[a.tid].forEach(function (gid, i) { if (gid && i >= et.seats) unseat(gid); });
        return out();
      }
      case 'deltable': {
        T(a.tid);
        seating(doc)[a.tid].forEach(function (gid) { if (gid) unseat(gid); });
        del.push('tables.' + a.tid);
        return out();
      }
      case 'addguests': {
        var rows = Array.isArray(a.guests) ? a.guests : [], pairs = Array.isArray(a.pairs) ? a.pairs : [];
        if (!rows.length) throw fail(400, 'Type at least one name.');
        if (rows.length > LIMITS.batch) throw fail(400, LIMITS.batch + ' guests at a time, at most.');
        if (guestIds(doc).length + rows.length > LIMITS.guests) throw fail(409, 'A plan holds ' + LIMITS.guests + ' guests at most.');
        var made = Object.create(null);
        rows.forEach(function (raw, i) {
          raw = isObj(raw) ? raw : { name: raw };
          var name = cleanGuest(raw.name);
          if (!name) throw fail(400, 'A name needs at least one letter.');
          if (clash(doc, name) || made[norm(name)]) throw fail(409, name + ' is already on the list - add an initial to tell them apart.');
          var g = { name: name, ts: now + i }, grp = cleanGrp(raw.grp);
          if (grp) g.grp = grp;
          made[norm(name)] = nextId('g');
          set['guests.' + made[norm(name)]] = g;
        });
        if (pairs.length > rows.length) throw fail(400, 'Too many pairs.');
        if (ruleIds(doc).length + pairs.length > LIMITS.rules) throw fail(409, 'A plan holds ' + LIMITS.rules + ' wishes at most.');
        pairs.forEach(function (p) {
          var x = Array.isArray(p) ? made[norm(p[0])] : '', y = Array.isArray(p) ? made[norm(p[1])] : '';
          if (!x || !y || x === y) throw fail(400, 'A pair is two of the people being added.');
          set['rules.' + nextId('r')] = { t: 'with', a: x, b: y };
        });
        return out();
      }
      case 'editguest': {
        Gs(a.gid);
        var nm = cleanGuest(a.name);
        if (!nm) throw fail(400, 'A name needs at least one letter.');
        if (clash(doc, nm, a.gid)) throw fail(409, nm + ' is already on the list - add an initial to tell them apart.');
        set['guests.' + a.gid + '.name'] = nm;
        var gp = cleanGrp(a.grp);
        if (gp) set['guests.' + a.gid + '.grp'] = gp; else del.push('guests.' + a.gid + '.grp');
        return out();
      }
      case 'delguest': {
        Gs(a.gid);
        del.push('guests.' + a.gid);
        // Their wishes go with them.
        Object.keys(isObj(doc.rules) ? doc.rules : {}).forEach(function (rid) { var r = doc.rules[rid]; if (isObj(r) && (r.a === a.gid || r.b === a.gid)) del.push('rules.' + rid); });
        return out();
      }
      case 'seat': {
        Gs(a.gid);
        var tt = T(a.tid), seat = a.seat;
        if (typeof seat !== 'number' || !Number.isInteger(seat) || seat < 0 || seat >= tt.seats) throw fail(400, 'That table has no such seat.');
        var map = seating(doc), from = seatOf(map, a.gid), there = map[a.tid][seat];
        if (there === a.gid) return out();
        if (there) {
          if (doc.guests[there].lock) throw fail(409, nameOf(doc, there) + ' is locked in that seat - unlock them first.');
          if (from) place(there, from); else unseat(there);
        }
        place(a.gid, { tid: a.tid, seat: seat });
        return out();
      }
      case 'unseat': {
        Gs(a.gid);
        unseat(a.gid);
        return out();
      }
      case 'lock': {
        Gs(a.gid);
        if (!a.on) { del.push('guests.' + a.gid + '.lock'); return out(); }
        if (!seatOf(seating(doc), a.gid)) throw fail(409, 'Give ' + nameOf(doc, a.gid) + ' a seat first - then it can be locked.');
        set['guests.' + a.gid + '.lock'] = 1;
        return out();
      }
      case 'addrule': {
        if (a.w !== 'with' && a.w !== 'apart') throw fail(400, 'Together, or apart?');
        Gs(a.a); Gs(a.b);
        if (a.a === a.b) throw fail(400, 'Pick two different people.');
        if (ruleIds(doc).length >= LIMITS.rules) throw fail(409, 'A plan holds ' + LIMITS.rules + ' wishes at most.');
        if (ruleIds(doc).some(function (rid) { var r = doc.rules[rid]; return (r.a === a.a && r.b === a.b) || (r.a === a.b && r.b === a.a); })) throw fail(409, 'There is already a wish for those two - remove it first.');
        set['rules.' + nextId('r')] = { t: a.w, a: a.a, b: a.b };
        return out();
      }
      case 'delrule': {
        if (!isRid(a.rid) || !own(doc.rules, a.rid)) throw fail(404, 'That wish is not in this plan.');
        del.push('rules.' + a.rid);
        return out();
      }
      case 'arrange': {
        if (!tableIds(doc).length) throw fail(409, 'Add a table first.');
        if (!guestIds(doc).length) throw fail(409, 'Add your guests first.');
        var plan = arrange(doc, ctx.seed);
        Object.keys(plan).forEach(function (gid) {
          var cur = doc.guests[gid], at = plan[gid];
          if (!at) { if (cur.tid !== undefined || cur.seat !== undefined) unseat(gid); return; }
          if (cur.tid !== at.tid || cur.seat !== at.seat) place(gid, at);
        });
        return out();
      }
      case 'clear': {
        guestIds(doc).forEach(function (gid) { var g = doc.guests[gid]; if (!g.lock && (g.tid !== undefined || g.seat !== undefined)) unseat(gid); });
        return out();
      }
      case 'relink': {
        var k = keys.shift();
        if (!isKey(k)) throw fail(500, 'Out of keys.');
        set.share = k;
        return out();
      }
      default:
        throw fail(400, 'Seated does not know how to do that.');
    }
  }
  /** A change, applied: a copy of the plan with it made. */
  function patch(doc, change) {
    var next = clone(doc);
    Object.keys(change.set || {}).forEach(function (k) { var p = k.split('.'), at = next; for (var i = 0; i < p.length - 1; i++) { if (!isObj(at[p[i]])) at[p[i]] = {}; at = at[p[i]]; } at[p[p.length - 1]] = clone(change.set[k]); });
    (change.del || []).forEach(function (k) { var p = k.split('.'), at = next; for (var i = 0; i < p.length - 1; i++) { if (!isObj(at[p[i]])) return; at = at[p[i]]; } delete at[p[p.length - 1]]; });
    return next;
  }

  /* ------------------------------------------------------------------ *
   * What each side is shown
   *
   * view(doc, role): the host gets the plan (never a key hash or an
   * account tag). A GUEST WITH THE LINK GETS WHO SITS WHERE AND NOTHING
   * ELSE: no wish (nobody should read that they were kept away from
   * someone), no household, no lock, not the link key.
   * ------------------------------------------------------------------ */

  function view(doc, role) {
    var host = role === 'host';
    var v = { id: doc.id, role: host ? 'host' : 'guest', t: String(doc.v || 0), title: str(doc.title), when: str(doc.when), host: { name: str(doc.host && doc.host.name) }, tables: {}, guests: {} };
    tableIds(doc).forEach(function (tid) { var t = doc.tables[tid]; v.tables[tid] = { name: str(t.name), shape: t.shape, seats: t.seats, o: Number(t.o) || 0 }; });
    var map = seating(doc);
    guestIds(doc).forEach(function (gid) {
      var g = doc.guests[gid], at = seatOf(map, gid), o = { name: str(g.name) };
      if (at) { o.tid = at.tid; o.seat = at.seat; }
      if (host) { o.ts = Number(g.ts) || 0; if (g.grp) o.grp = str(g.grp); if (g.lock && at) o.lock = 1; }
      v.guests[gid] = o;
    });
    if (host) {
      v.rules = {};
      ruleIds(doc).forEach(function (rid) { var r = doc.rules[rid]; v.rules[rid] = { t: r.t, a: r.a, b: r.b }; });
      v.share = isKey(doc.share) ? doc.share : '';
    }
    return v;
  }

  /* ------------------------------------------------------------------ *
   * A pasted guest list
   *
   * One line a household or a person:
   *   The Okafors: Ada & Chidi, Zora, Kai      a household of four; Ada
   *                                            and Chidi sit together
   *   Grandma Rose                             one guest
   *   Rob + Priya                              two guests, together
   * -> {guests: [{name, grp}], pairs: [[name, name]], errors: [{line, why}]}
   * ------------------------------------------------------------------ */

  function parseGuests(text) {
    var guests = [], pairs = [], errors = [], seen = Object.create(null);
    str(text).split(/\r?\n/).forEach(function (raw, li) {
      if (!raw.trim()) return;
      try {
        var grp = '', rest = raw, c = raw.indexOf(':');
        if (c >= 0) { grp = cleanGrp(raw.slice(0, c)); rest = raw.slice(c + 1); }
        var got = [], gotPairs = [];
        rest.split(/[,;\t]/).forEach(function (part) {
          if (!part.trim()) return;
          var two = part.split(/\s*(?:&|\+|\band\b)\s*/i).filter(function (x) { return x.trim(); });
          var names = two.map(function (x) { var n = cleanGuest(x); if (!n) throw fail(400, '“' + line(x, 30) + '” has no letters in it.'); return n; });
          names.forEach(function (n) { if (seen[norm(n)] || got.some(function (g) { return norm(g) === norm(n); })) throw fail(400, n + ' is on the list twice - add an initial to tell them apart.'); got.push(n); });
          for (var i = 0; i + 1 < names.length; i++) gotPairs.push([names[i], names[i + 1]]);
        });
        if (!got.length) throw fail(400, 'No names on this line.');
        got.forEach(function (n) { seen[norm(n)] = 1; guests.push(grp && got.length > 1 ? { name: n, grp: grp } : { name: n }); });
        gotPairs.forEach(function (p) { pairs.push(p); });
      } catch (e) { errors.push({ line: li + 1, why: e && e.expose ? e.message : 'Could not read this line.' }); }
    });
    return { guests: guests, pairs: pairs, errors: errors };
  }

  return {
    LIMITS: LIMITS, SHAPES: SHAPES, WISHES: WISHES,
    fail: fail, own: own, isObj: isObj, clone: clone, shapeOf: shapeOf,
    str: str, line: line, esc: esc, norm: norm, refuse: refuse, field: field,
    cleanName: cleanName, cleanGuest: cleanGuest, cleanGrp: cleanGrp, plural: plural, initials: initials, short: short, listOf: listOf,
    newId: newId, isPlanId: isPlanId, isTid: isTid, isGid: isGid, isRid: isRid, isKey: isKey, seeLink: seeLink, parseSee: parseSee,
    sides: sides, geom: geom, layout: layout,
    cleanPlan: cleanPlan, cleanTable: cleanTable, tableIds: tableIds, guestIds: guestIds, ruleIds: ruleIds, nameOf: nameOf, tableName: tableName, expired: expired,
    seating: seating, seatOf: seatOf, state: state, around: around, aroundText: aroundText, chartText: chartText,
    rng: rng, arrange: arrange, act: act, patch: patch, view: view, parseGuests: parseGuests,
  };
});
