/* Champ - the rules, in one file, run three times: in the page
 * (window.ChampCore), on the server and in the tests (require).
 *
 * A CUP is a tournament: a name, a game, a format (a knockout bracket or a
 * round robin), a number of tables (or courts, or boards, or controllers),
 * the players (first names or team names) and, once it has started, the
 * seeded order, every result and which match is on which table.
 *
 * What is decided here: what a cup, a player and a result may hold; the
 * bracket (seeds, byes, who meets whom, who goes through); the round
 * robin's rounds and its standings (with the tie-breaks); which match goes
 * on which table next; who may record or change a result; what each phone
 * is shown; and the words.
 *
 * NO CLOCK AND NO DICE: "now", every new id and the shuffle are handed in
 * (tested), so the same input gives the same answer on every phone and on
 * the server.
 *
 * NOTHING ABOUT A PERSON BUT A FIRST NAME: every text field passes
 * `refuse` (no email address, no link, no phone number, no markup).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.ChampCore = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var LIMITS = {
    name: 20,       // a first name (the organizer, a phone that joined)
    player: 24,     // a player or a team: "Dad & Leo"
    title: 60,      // "The Garage Ping-Pong Cup"
    game: 40,       // "Ping-pong, first to 11"
    players: 32,    // players in a knockout (refused, never cut)
    rrPlayers: 12,  // players in a round robin: 66 matches
    batch: 32,      // players added in one go
    members: 120,   // phones that may join one cup
    tables: 8,      // matches on at once
    score: 999,     // the most one side can score
    keepDays: 30,   // kept this long after its last change
  };
  var HOST_ONLY = 'Only the organizer of this tournament can do that.';
  var FORMATS = ['ko', 'rr'];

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
  function norm(v) { return line(v, 80).toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^\p{L}\p{Nd}]+/gu, ' ').trim(); }
  /** A person's first name: letters only. */
  function cleanName(v) {
    var s = line(v, LIMITS.name * 2).replace(/[^\p{L}\p{M}' ’.-]/gu, ' ').replace(/\s+/g, ' ').replace(/^[ '.’-]+|[ '.’-]+$/g, '').trim();
    s = Array.from(s).slice(0, LIMITS.name).join('').trim();
    return /\p{L}/u.test(s) ? s : '';
  }
  /** Why a piece of free text is not kept - or ''. Champ collects no email
   *  address, no phone number and nothing else about a person, and this is
   *  where that is held: every text field passes here. */
  function refuse(v) {
    var s = str(v);
    if (/[@＠﹫]/.test(s)) return 'No email addresses, please - Champ keeps first names and team names only.';
    if (/[a-z][a-z0-9+.-]*:\/\/|\bwww\./i.test(s)) return 'No links, please.';
    if (/\p{Nd}(?:[\s.\-()]*\p{Nd}){6}/u.test(s)) return 'No phone numbers or long numbers, please - Champ keeps first names and team names only.';
    if (/[<>]/.test(s)) return 'No markup, please.';
    return '';
  }
  /** A text field: refused with a reason, or cleaned to `max`. */
  function field(v, max, label) {
    var why = refuse(v);
    if (why) throw fail(400, (label ? label + ': ' : '') + why);
    return line(v, max);
  }
  /** A player in the draw: a first name or a team ("Dad & Leo", "Team 2").
   *  Refused with a reason, or cleaned; '' when nothing is left. */
  function cleanPlayer(v) {
    var why = refuse(v);
    if (why) throw fail(400, 'A player’s name: ' + why);
    var s = line(v, LIMITS.player * 2).replace(/[^\p{L}\p{M}\p{Nd}' ’.&+-]/gu, ' ').replace(/\s+/g, ' ').replace(/^[ '.’&+-]+|[ '’&+-]+$/g, '').trim();
    s = Array.from(s).slice(0, LIMITS.player).join('').trim();
    return /[\p{L}\p{Nd}]/u.test(s) ? s : '';
  }
  function plural(n, one, many) { return n + ' ' + (n === 1 ? one : (many || one + 's')); }
  function initials(name) { var w = String(name || '?').split(/[\s+&-]+/).filter(Boolean); return (w.length > 1 ? Array.from(w[0])[0] + Array.from(w[w.length - 1])[0] : Array.from(w[0] || '?').slice(0, 2).join('')).toUpperCase(); }

  /* ------------------------------------------------------------------ *
   * Ids and codes
   * ------------------------------------------------------------------ */

  var ID_CHARS = 'abcdefghijkmnpqrstuvwxyz23456789';
  function newId(rand, n, prefix) { var s = prefix || ''; for (var i = 0; i < (n || 8); i++) s += ID_CHARS[rand(ID_CHARS.length)]; return s; }
  function isId(v) { return typeof v === 'string' && /^[a-z][a-z0-9]{5,24}$/.test(v); }
  // No 0/O, 1/I: a code is read out across a room and typed with thumbs.
  var CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  var CODE_LEN = 6;
  function normalizeCode(v) { return str(v).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12); }
  function isCode(v) { return typeof v === 'string' && v.length === CODE_LEN && v.split('').every(function (c) { return CODE_ALPHABET.indexOf(c) >= 0; }); }
  function formatCode(v) { var c = normalizeCode(v); return c.slice(0, 3) + '-' + c.slice(3); }
  function isGid(v) { return typeof v === 'string' && /^[A-Za-z0-9_-]{16}$/.test(v); }
  function isTag(v) { return typeof v === 'string' && /^[A-Za-z0-9_-]{32}$/.test(v); }
  function isMid(v) { return typeof v === 'string' && /^r[1-9]\d?m\d{1,2}$/.test(v); }
  function intIn(v, lo, hi, dflt) {
    var n = typeof v === 'string' && /^\d{1,6}$/.test(v) ? Number(v) : v;
    return typeof n === 'number' && Number.isInteger(n) && n >= lo && n <= hi ? n : dflt;
  }

  /* ------------------------------------------------------------------ *
   * What a cup may hold
   * ------------------------------------------------------------------ */

  /** The cup's details. Refused with a reason, never quietly changed. */
  function cleanCup(b) {
    b = isObj(b) ? b : {};
    var title = field(b.title, LIMITS.title, 'The name');
    if (!title) throw fail(400, 'Give the tournament a name - “Garage Ping-Pong Cup”.');
    var format = b.format === undefined || b.format === '' ? 'ko' : b.format;
    if (FORMATS.indexOf(format) < 0) throw fail(400, 'Pick a knockout or a round robin.');
    var tables = b.tables === undefined || b.tables === '' ? 1 : intIn(b.tables, 1, LIMITS.tables, null);
    if (tables === null) throw fail(400, 'Tables: a number from 1 to ' + LIMITS.tables + '.');
    return { title: title, game: field(b.game, LIMITS.game, 'The game'), format: format, tables: tables, open: b.open !== false, signup: b.signup !== false };
  }
  function playerIds(doc) {
    var p = isObj(doc && doc.players) ? doc.players : {};
    return Object.keys(p).filter(function (id) { return isObj(p[id]); }).sort(function (a, b) { return (p[a].ts || 0) - (p[b].ts || 0) || (a < b ? -1 : a > b ? 1 : 0); });
  }
  function nameOf(doc, pid) { return pid && own(doc.players, pid) && isObj(doc.players[pid]) ? str(doc.players[pid].name) || 'A player' : 'A player'; }
  function maxPlayers(format) { return format === 'rr' ? LIMITS.rrPlayers : LIMITS.players; }
  /** Would this name clash with one already in the draw? Two "Sam"s cannot
   *  be told apart on a bracket. */
  function clash(doc, name, exceptId) {
    var n = norm(name);
    return playerIds(doc).some(function (id) { return id !== exceptId && norm(doc.players[id].name) === n; });
  }
  function expired(doc, nowMs) {
    var at = Date.parse(doc && doc.updatedAt);
    return !isFinite(at) || nowMs - at > LIMITS.keepDays * 86400000;
  }

  /* ------------------------------------------------------------------ *
   * The draw: a knockout bracket or a round robin
   *
   * schedule(doc) -> {format, size, rounds: [{n, name, rest, matches}],
   * list, byId, total, played}. A match: {id, round, idx, a, b, bye, res,
   * w, ready, done, table, next}. `a` and `b` are player ids or null (not
   * known yet); `w` the winner's id; `table` 0 when it is not on one.
   * ------------------------------------------------------------------ */

  /** Where each seed sits in a bracket of `size`: 1 meets the lowest, and
   *  1 and 2 can only meet in the final. [1,8,4,5,2,7,3,6] for eight. */
  function seedSlots(size) {
    var s = [1];
    while (s.length < size) { var n = s.length * 2 + 1, t = []; for (var i = 0; i < s.length; i++) { t.push(s[i]); t.push(n - s[i]); } s = t; }
    return s;
  }
  function cleanRes(r) {
    if (!isObj(r) || ['a', 'b', 'd'].indexOf(r.w) < 0) return null;
    var out = { w: r.w, at: typeof r.at === 'number' && isFinite(r.at) ? r.at : 0, by: line(r.by, LIMITS.name) };
    var sa = intIn(r.sa, 0, LIMITS.score, null), sb = intIn(r.sb, 0, LIMITS.score, null);
    if (sa !== null && sb !== null) { out.sa = sa; out.sb = sb; }
    return out;
  }
  function roundName(format, r, rounds) {
    if (format === 'rr') return 'Round ' + r;
    var left = rounds - r;
    return left === 0 ? 'Final' : left === 1 ? 'Semi-finals' : left === 2 ? 'Quarter-finals' : 'Round of ' + Math.pow(2, left + 1);
  }
  function matchName(format, m, rounds) {
    if (format === 'rr') return 'Round ' + m.round;
    var left = rounds - m.round;
    return left === 0 ? 'Final' : left === 1 ? 'Semi-final ' + (m.idx + 1) : left === 2 ? 'Quarter-final ' + (m.idx + 1) : 'Round of ' + Math.pow(2, left + 1) + ', match ' + (m.idx + 1);
  }
  function schedule(doc) {
    var format = doc && doc.format === 'rr' ? 'rr' : 'ko';
    var out = { format: format, size: 0, rounds: [], list: [], byId: {}, total: 0, played: 0 };
    var order = Array.isArray(doc && doc.order) ? doc.order.filter(function (id) { return typeof id === 'string'; }) : [];
    if (!doc || !doc.started || order.length < 2) return out;
    var res = isObj(doc.res) ? doc.res : {}, on = isObj(doc.on) ? doc.on : {}, T = intIn(doc.tables, 1, LIMITS.tables, 1);
    function mk(r, i, a, b, bye) {
      var id = 'r' + r + 'm' + i;
      var m = { id: id, round: r, idx: i, a: a || null, b: b || null, bye: Boolean(bye), res: null, w: null, ready: false, done: false, table: 0, next: null };
      if (m.bye) { m.w = m.a || m.b; m.done = true; return m; }
      m.ready = Boolean(m.a && m.b);
      var rr = m.ready && own(res, id) ? cleanRes(res[id]) : null;
      if (rr && (format === 'rr' || rr.w !== 'd')) { m.res = rr; m.done = true; m.w = rr.w === 'a' ? m.a : rr.w === 'b' ? m.b : null; }
      if (m.ready && !m.done && own(on, id)) m.table = intIn(on[id], 1, T, 0);
      return m;
    }
    var r, i, ms;
    if (format === 'ko') {
      var n = order.length, size = 2, R = 1;
      while (size < n) { size *= 2; R++; }
      out.size = size;
      var slots = seedSlots(size), prev = null;
      for (r = 1; r <= R; r++) {
        ms = [];
        for (i = 0; i < size >> r; i++) {
          var m;
          if (r === 1) { var a = slots[2 * i] <= n ? order[slots[2 * i] - 1] : null, b = slots[2 * i + 1] <= n ? order[slots[2 * i + 1] - 1] : null; m = mk(r, i, a, b, !a || !b); }
          else m = mk(r, i, prev[2 * i].w, prev[2 * i + 1].w, false);
          if (r < R) m.next = 'r' + (r + 1) + 'm' + (i >> 1);
          ms.push(m);
        }
        out.rounds.push({ n: r, name: roundName('ko', r, R), rest: null, matches: ms });
        prev = ms;
      }
    } else {
      // The circle method: the first player stays put, the rest rotate.
      var arr = order.slice();
      if (arr.length % 2) arr.push(null);
      var k = arr.length;
      out.size = order.length;
      for (r = 1; r < k; r++) {
        ms = []; var rest = null;
        for (i = 0; i < k / 2; i++) {
          var x = arr[i], y = arr[k - 1 - i];
          if (!x || !y) { rest = x || y; continue; }
          ms.push(mk(r, i, x, y, false));
        }
        out.rounds.push({ n: r, name: 'Round ' + r, rest: rest, matches: ms });
        arr = [arr[0], arr[k - 1]].concat(arr.slice(1, k - 1));
      }
    }
    out.rounds.forEach(function (rd) { rd.matches.forEach(function (m) { out.list.push(m); out.byId[m.id] = m; if (!m.bye) { out.total++; if (m.done) out.played++; } }); });
    return out;
  }

  /** Which match goes on which table. A match keeps its table until it has
   *  a result; a free table takes the next match in order whose players
   *  are not already playing. Returns the keys to set and delete. */
  function tablesChange(doc) {
    var s = schedule(doc), T = intIn(doc.tables, 1, LIMITS.tables, 1);
    var on = isObj(doc.on) ? doc.on : {}, set = {}, del = [], used = {}, busy = {}, kept = {};
    Object.keys(on).forEach(function (mid) {
      var m = own(s.byId, mid) ? s.byId[mid] : null, t = intIn(on[mid], 1, T, 0);
      if (!m || !m.ready || m.done || !t || used[t]) { del.push('on.' + mid); return; }
      used[t] = mid; kept[mid] = 1; busy[m.a] = 1; busy[m.b] = 1;
    });
    var queue = s.list.filter(function (m) { return m.ready && !m.done && !kept[m.id]; });
    for (var t = 1; t <= T; t++) {
      if (used[t]) continue;
      for (var i = 0; i < queue.length; i++) {
        var m = queue[i];
        if (!m || busy[m.a] || busy[m.b]) continue;
        set['on.' + m.id] = t; busy[m.a] = 1; busy[m.b] = 1; queue[i] = null;
        var at = del.indexOf('on.' + m.id); if (at >= 0) del.splice(at, 1);
        break;
      }
    }
    return { set: set, del: del };
  }
  /** The whole `on` map, for a write that replaces it (the start). */
  function tablesFresh(doc) {
    var next = clone(doc); next.on = {};
    var c = tablesChange(next), map = {};
    Object.keys(c.set).forEach(function (k) { map[k.slice(3)] = c.set[k]; });
    return map;
  }

  /* ------------------------------------------------------------------ *
   * A round robin's table
   *
   * Two points a win, one a draw. Level on points: the results between
   * the level players, then the score difference, then the score for -
   * and if all of that is level, the same rank.
   * ------------------------------------------------------------------ */

  function standings(doc, s) {
    s = s || schedule(doc);
    var rows = {}, ids = (Array.isArray(doc.order) ? doc.order : []).slice();
    ids.forEach(function (id) { rows[id] = { id: id, name: nameOf(doc, id), p: 0, w: 0, d: 0, l: 0, pf: 0, pa: 0, diff: 0, pts: 0, rank: 0 }; });
    var played = s.list.filter(function (m) { return m.done && !m.bye && own(rows, m.a) && own(rows, m.b); });
    played.forEach(function (m) {
      var A = rows[m.a], B = rows[m.b], r = m.res;
      A.p++; B.p++;
      if (r.w === 'd') { A.d++; B.d++; A.pts++; B.pts++; } else { var W = r.w === 'a' ? A : B, L = r.w === 'a' ? B : A; W.w++; L.l++; W.pts += 2; }
      if (own(r, 'sa')) { A.pf += r.sa; A.pa += r.sb; B.pf += r.sb; B.pa += r.sa; }
    });
    var list = ids.map(function (id) { rows[id].diff = rows[id].pf - rows[id].pa; rows[id].h2h = 0; return rows[id]; });
    var byPts = {};
    list.forEach(function (x) { (byPts[x.pts] = byPts[x.pts] || []).push(x); });
    Object.keys(byPts).forEach(function (k) {
      var g = byPts[k]; if (g.length < 2) return;
      var inG = {}; g.forEach(function (x) { inG[x.id] = x; });
      played.forEach(function (m) {
        if (!own(inG, m.a) || !own(inG, m.b)) return;
        if (m.res.w === 'd') { inG[m.a].h2h++; inG[m.b].h2h++; } else inG[m.res.w === 'a' ? m.a : m.b].h2h += 2;
      });
    });
    var cmp = function (x, y) { return y.pts - x.pts || y.h2h - x.h2h || y.diff - x.diff || y.pf - x.pf; };
    list.sort(function (x, y) { return cmp(x, y) || ids.indexOf(x.id) - ids.indexOf(y.id); });
    list.forEach(function (x, i) { x.rank = i > 0 && cmp(list[i - 1], x) === 0 ? list[i - 1].rank : i + 1; });
    return list;
  }

  /** Where the cup has got to: {phase: 'setup'|'live'|'done', total,
   *  played, champs: [player ids], final}. A round robin can end level. */
  function statusOf(doc, s) {
    s = s || schedule(doc);
    var out = { phase: 'setup', total: s.total, played: s.played, champs: [], final: null };
    if (!doc.started || !s.rounds.length) return out;
    out.phase = 'live';
    if (s.format === 'ko') {
      var f = s.rounds[s.rounds.length - 1].matches[0];
      out.final = f;
      if (f.w) { out.phase = 'done'; out.champs = [f.w]; }
    } else if (s.total > 0 && s.played === s.total) {
      out.phase = 'done';
      out.champs = standings(doc, s).filter(function (x) { return x.rank === 1; }).map(function (x) { return x.id; });
    }
    return out;
  }

  /** What is next for one player:
   *   {kind: 'play', match, opp, table, ahead}   their match is known
   *   {kind: 'wait', match, feeder}              waiting for an opponent
   *   {kind: 'out', match} | {kind: 'champ'} | {kind: 'finished'} | null */
  function nextFor(doc, pid, s) {
    s = s || schedule(doc);
    if (!pid || !s.rounds.length) return null;
    var mine = s.list.filter(function (m) { return !m.bye && (m.a === pid || m.b === pid); });
    var byes = s.list.filter(function (m) { return m.bye && m.w === pid; });
    if (!mine.length && !byes.length) return null;
    var open = mine.filter(function (m) { return !m.done; });
    if (open.length) {
      var m = open[0];
      if (m.ready) {
        var ahead = 0;
        if (!m.table) for (var i = 0; i < s.list.length && s.list[i] !== m; i++) if (s.list[i].ready && !s.list[i].done && !s.list[i].table) ahead++;
        return { kind: 'play', match: m, opp: m.a === pid ? m.b : m.a, table: m.table, ahead: ahead };
      }
      return { kind: 'wait', match: m, feeder: s.byId['r' + (m.round - 1) + 'm' + (2 * m.idx + (m.a === pid ? 1 : 0))] || null };
    }
    if (s.format === 'rr') return { kind: 'finished' };
    var lost = mine.filter(function (m) { return m.done && m.w !== pid; });
    if (lost.length) return { kind: 'out', match: lost[0] };
    var st = statusOf(doc, s);
    if (st.champs[0] === pid) return { kind: 'champ' };
    // Through on a bye, the next match not drawn yet: wait for it.
    var b = byes[byes.length - 1], nx = b && b.next ? s.byId[b.next] : null;
    return nx ? { kind: 'wait', match: nx, feeder: s.byId['r' + (nx.round - 1) + 'm' + (2 * nx.idx + (nx.a === pid ? 1 : 0))] || null } : null;
  }

  /* ------------------------------------------------------------------ *
   * A result
   * ------------------------------------------------------------------ */

  /** What was sent: both scores, or just who won. */
  function cleanResult(b, format) {
    b = isObj(b) ? b : {};
    var has = function (k) { return own(b, k) && b[k] !== '' && b[k] !== null; };
    if (has('sa') || has('sb')) {
      var sa = intIn(b.sa, 0, LIMITS.score, null), sb = intIn(b.sb, 0, LIMITS.score, null);
      if (sa === null || sb === null) throw fail(400, 'Type both scores as whole numbers up to ' + LIMITS.score + ' - or just tap who won.');
      if (sa === sb && format !== 'rr') throw fail(400, 'A knockout match needs a winner - play a decider.');
      return { w: sa > sb ? 'a' : sb > sa ? 'b' : 'd', sa: sa, sb: sb };
    }
    if (b.w === 'd' && format !== 'rr') throw fail(400, 'A knockout match needs a winner - play a decider.');
    if (['a', 'b', 'd'].indexOf(b.w) < 0) throw fail(400, 'Say who won.');
    return { w: b.w };
  }
  function merge(a, b) {
    var set = {}, del = (a.del || []).slice(), k;
    for (k in a.set) if (own(a.set, k)) set[k] = a.set[k];
    for (k in b.set) if (own(b.set, k)) { set[k] = b.set[k]; if (del.indexOf(k) >= 0) del.splice(del.indexOf(k), 1); }
    (b.del || []).forEach(function (d) { if (del.indexOf(d) < 0 && !own(set, d)) del.push(d); });
    return { set: set, del: del };
  }
  /** Record, change or clear (`{clear: true}`) a match's result.
   *  who = {role, name}. ctx = {now}. Anyone in the cup may record a
   *  result that is not in yet (unless the organizer closed that); only
   *  the organizer changes one. In a knockout a result is fixed once the
   *  match it feeds has been played. Returns the keys to set and delete -
   *  the result AND the tables, moved along. */
  function report(doc, mid, b, who, ctx) {
    if (!doc.started) throw fail(409, 'The tournament hasn’t started yet.');
    var s = schedule(doc), m = isMid(mid) && own(s.byId, mid) ? s.byId[mid] : null;
    if (!m || m.bye) throw fail(404, 'That match isn’t in this tournament.');
    if (!m.ready) throw fail(409, 'That match is still waiting for its players.');
    var host = who && who.role === 'host';
    if (!host && doc.open === false) throw fail(403, 'Only the organizer records results in this tournament.', { code: 'closed' });
    if (m.done && !host) throw fail(403, 'That result is already in. Only the organizer can change it.', { code: 'locked' });
    if (m.done && m.next && s.byId[m.next].done) throw fail(409, 'The next match has already been played. Clear that one first.', { code: 'played-on' });
    var change;
    if (isObj(b) && b.clear === true) {
      if (!m.done) return { set: {}, del: [] };
      change = { set: {}, del: ['res.' + mid] };
    } else {
      var r = cleanResult(b, s.format);
      r.at = ctx.now; r.by = line(who && who.name, LIMITS.name);
      change = { set: {}, del: [] };
      change.set['res.' + mid] = r;
    }
    return merge(change, tablesChange(patch(doc, change)));
  }

  /* ------------------------------------------------------------------ *
   * The organizer's one door
   *
   * act(doc, action, ctx) -> {set, del}. ctx = {now, ids: [new player
   * ids], rand}. Nothing an action carries beyond its own fields is read.
   * ------------------------------------------------------------------ */

  function addPlayers(doc, names, ctx, by) {
    if (doc.started) throw fail(409, 'The players are fixed once it has started. Start over to change them.');
    if (!Array.isArray(names)) throw fail(400, 'Send the players’ names.');
    if (names.length > LIMITS.batch) throw fail(400, 'That is more than ' + LIMITS.batch + ' at once.');
    var set = {}, seen = Object.create(null), have = playerIds(doc), n = 0; // typed text as keys: no prototype
    have.forEach(function (id) { seen[norm(doc.players[id].name)] = 1; });
    names.forEach(function (raw) {
      var name = cleanPlayer(raw);
      if (!name) return;
      var key = norm(name);
      if (seen[key]) throw fail(400, 'There’s already a ' + name + ' in the draw - add an initial so the bracket can tell them apart.');
      seen[key] = 1;
      var id = ctx.ids[n];
      if (!isId(id) || own(doc.players || {}, id)) throw fail(500, 'Try again.');
      var p = { name: name, ts: ctx.now + n };
      if (by) p.by = by;
      set['players.' + id] = p; n++;
    });
    if (!n) throw fail(400, 'Type a name.');
    var cap = maxPlayers(doc.format);
    if (have.length + n > cap) throw fail(400, doc.format === 'rr' ? 'A round robin takes up to ' + cap + ' players (that is already 66 matches). Make it a knockout for more.' : cap + ' players is the most one tournament takes.');
    return { set: set, del: [], ids: Object.keys(set).map(function (k) { return k.slice(8); }) };
  }
  function shuffle(list, rand) {
    var a = list.slice();
    for (var i = a.length - 1; i > 0; i--) { var j = rand(i + 1); if (!Number.isInteger(j) || j < 0 || j > i) throw fail(500, 'Try again.'); var t = a[i]; a[i] = a[j]; a[j] = t; }
    return a;
  }
  function act(doc, a, ctx) {
    if (!isObj(a) || typeof a.t !== 'string') throw fail(400, 'That is not something the organizer can do.');
    var set = {}, del = [], ids = playerIds(doc), c, next;
    if (a.t === 'details') {
      c = cleanCup({ title: a.title, game: a.game, format: a.format === undefined ? doc.format : a.format, tables: a.tables === undefined ? doc.tables : a.tables, open: a.open === undefined ? doc.open : a.open, signup: a.signup === undefined ? doc.signup : a.signup });
      if (doc.started && c.format !== doc.format) throw fail(409, 'The format is fixed once it has started. Start over to change it.');
      if (!doc.started && ids.length > maxPlayers(c.format)) throw fail(400, 'A round robin takes up to ' + LIMITS.rrPlayers + ' players - there are ' + ids.length + ' in the draw.');
      set = { title: c.title, game: c.game, format: c.format, tables: c.tables, open: c.open, signup: c.signup };
      if (doc.started && c.tables !== doc.tables) { next = patch(doc, { set: set }); return merge({ set: set, del: [] }, tablesChange(next)); }
      return { set: set, del: del };
    }
    if (a.t === 'addplayers') { c = addPlayers(doc, a.names, ctx); return { set: c.set, del: [] }; }
    if (a.t === 'rename') {
      if (!isId(a.id) || !own(doc.players, a.id)) throw fail(404, 'That player isn’t in the draw any more.');
      var name = cleanPlayer(a.name);
      if (!name) throw fail(400, 'Type a name.');
      if (clash(doc, name, a.id)) throw fail(400, 'There’s already a ' + name + ' in the draw - add an initial so the bracket can tell them apart.');
      set['players.' + a.id + '.name'] = name;
      return { set: set, del: del };
    }
    if (a.t === 'delplayer') {
      if (doc.started) throw fail(409, 'The players are fixed once it has started. Start over to change them.');
      if (!isId(a.id) || !own(doc.players, a.id)) throw fail(404, 'That player isn’t in the draw any more.');
      return { set: set, del: ['players.' + a.id] };
    }
    if (a.t === 'start') {
      if (doc.started) throw fail(409, 'It has already started.');
      if (ids.length < 2) throw fail(400, 'A tournament needs at least two players.');
      if (ids.length > maxPlayers(doc.format)) throw fail(400, 'A round robin takes up to ' + LIMITS.rrPlayers + ' players - there are ' + ids.length + '. Make it a knockout, or take some out.');
      if (a.seed !== undefined && a.seed !== 'random' && a.seed !== 'listed') throw fail(400, 'Shuffle the draw, or keep the order listed.');
      set = { started: ctx.now, order: a.seed === 'listed' ? ids : shuffle(ids, ctx.rand), res: {} };
      next = patch(doc, { set: set });
      set.on = tablesFresh(next);
      return { set: set, del: del };
    }
    if (a.t === 'restart') {
      if (!doc.started) throw fail(409, 'It hasn’t started yet.');
      return { set: { started: 0, order: [], res: {}, on: {} }, del: del };
    }
    if (a.t === 'kick') {
      if (!isTag(a.tag) || !own(doc.members, a.tag)) throw fail(404, 'That phone isn’t in this tournament any more.');
      return { set: set, del: ['members.' + a.tag] };
    }
    throw fail(400, 'That is not something the organizer can do.');
  }

  /* ------------------------------------------------------------------ *
   * What anyone in the cup may do for themselves
   *
   * me(doc, action, who, ctx): who = {role, tag, name, pid}.
   *   claim {pid}   "this is me" (or '' to undo) - only so their own
   *                 phone can say "you're up next"
   *   signup {name} add yourself to the draw before it starts
   *   withdraw      take yourself back out, before it starts
   * ------------------------------------------------------------------ */

  function claimKey(who) { return who.role === 'host' ? 'host.pid' : 'members.' + who.tag + '.pid'; }
  function me(doc, a, who, ctx) {
    if (!isObj(a) || typeof a.t !== 'string' || !who) throw fail(400, 'That is not something you can do here.');
    var set = {}, del = [];
    if (a.t === 'claim') {
      if (a.pid === '' || a.pid === null || a.pid === undefined) return { set: set, del: [claimKey(who)] };
      if (!isId(a.pid) || !own(doc.players, a.pid)) throw fail(404, 'That player isn’t in the draw any more.');
      set[claimKey(who)] = a.pid;
      return { set: set, del: del };
    }
    if (a.t === 'signup') {
      if (doc.started) throw fail(409, 'It has already started - ask the organizer.');
      if (who.role !== 'host' && doc.signup === false) throw fail(403, 'The organizer is adding the players for this one.', { code: 'no-signup' });
      if (who.pid && own(doc.players, who.pid)) throw fail(409, 'You’re already in as ' + nameOf(doc, who.pid) + '.');
      var c = addPlayers(doc, [a.name === undefined || a.name === '' ? who.name : a.name], ctx, who.tag);
      c.set[claimKey(who)] = c.ids[0];
      return { set: c.set, del: del };
    }
    if (a.t === 'withdraw') {
      if (doc.started) throw fail(409, 'It has already started - ask the organizer.');
      var p = who.pid && own(doc.players, who.pid) ? doc.players[who.pid] : null;
      if (!p || p.by !== who.tag) throw fail(403, 'You can only take out a player you added yourself.');
      return { set: set, del: ['players.' + who.pid, claimKey(who)] };
    }
    throw fail(400, 'That is not something you can do here.');
  }

  /** Apply a change to a copy (the example on the page, and the tests). */
  function patch(doc, change) {
    var next = clone(doc);
    Object.keys(change.set || {}).forEach(function (k) { var p = k.split('.'), at = next; for (var i = 0; i < p.length - 1; i++) { if (!isObj(at[p[i]])) at[p[i]] = {}; at = at[p[i]]; } at[p[p.length - 1]] = clone(change.set[k]); });
    (change.del || []).forEach(function (k) { var p = k.split('.'), at = next; for (var i = 0; i < p.length - 1; i++) { if (!isObj(at[p[i]])) return; at = at[p[i]]; } delete at[p[p.length - 1]]; });
    return next;
  }

  /* ------------------------------------------------------------------ *
   * What each phone is shown
   *
   * view(doc, who): who = {role: 'host'|'member', tag, name, pid}. The
   * view is shaped like the document, so the page runs the same rules on
   * it - but it NEVER carries a key hash, an account tag, or another
   * phone's tag (the organizer alone gets the phones' tags, to remove
   * one).
   * ------------------------------------------------------------------ */

  function view(doc, who) {
    var host = who.role === 'host';
    var players = {};
    playerIds(doc).forEach(function (id) { var p = doc.players[id]; players[id] = { name: str(p.name), ts: p.ts || 0 }; if (p.by && p.by === who.tag) players[id].mine = true; });
    var mem = isObj(doc.members) ? doc.members : {};
    var tags = Object.keys(mem).filter(function (t) { return isObj(mem[t]); });
    var pid = host ? (doc.host && doc.host.pid) : who.pid;
    var res = {};
    if (isObj(doc.res)) Object.keys(doc.res).forEach(function (k) { var r = isMid(k) ? cleanRes(doc.res[k]) : null; if (r) res[k] = r; });
    var on = {};
    if (isObj(doc.on)) Object.keys(doc.on).forEach(function (k) { var t = isMid(k) ? intIn(doc.on[k], 1, LIMITS.tables, 0) : 0; if (t) on[k] = t; });
    var v = {
      id: doc.id, code: doc.code, title: str(doc.title), game: str(doc.game), format: doc.format === 'rr' ? 'rr' : 'ko', tables: intIn(doc.tables, 1, LIMITS.tables, 1),
      open: doc.open !== false, signup: doc.signup !== false, started: Number(doc.started) || 0, v: doc.v || 0, t: 'v' + (doc.v || 0),
      role: host ? 'host' : 'member', hostName: str(doc.host && doc.host.name),
      you: { name: host ? str(doc.host && doc.host.name) : str(who.name), pid: pid && own(players, pid) ? pid : '' },
      players: players, order: (Array.isArray(doc.order) ? doc.order : []).filter(function (id) { return own(players, id); }), res: res, on: on, phones: tags.length,
    };
    if (host) v.members = tags.sort(function (a, b) { return (mem[a].ts || 0) - (mem[b].ts || 0) || (a < b ? -1 : 1); }).map(function (t) { return { tag: t, name: str(mem[t].name), pid: own(players, mem[t].pid) ? mem[t].pid : '' }; });
    return v;
  }

  /* ------------------------------------------------------------------ *
   * The words
   * ------------------------------------------------------------------ */

  function joinLink(base, code) { return base + '#join=' + code; }
  function formatName(f) { return f === 'rr' ? 'Round robin' : 'Knockout'; }
  /** "11-8", or '' when only the winner was recorded. */
  function scoreOf(m) { return m && m.res && own(m.res, 'sa') ? m.res.sa + '-' + m.res.sb : ''; }
  /** "Maya beat Sam 11-8" / "Maya and Sam drew 2-2" */
  function resultLine(doc, m) {
    if (!m || !m.res) return '';
    var A = nameOf(doc, m.a), B = nameOf(doc, m.b), r = m.res, sc = own(r, 'sa');
    if (r.w === 'd') return A + ' and ' + B + ' drew' + (sc ? ' ' + r.sa + '-' + r.sb : '');
    return (r.w === 'a' ? A : B) + ' beat ' + (r.w === 'a' ? B : A) + (sc ? ' ' + Math.max(r.sa, r.sb) + '-' + Math.min(r.sa, r.sb) : '');
  }
  /** How big the job is, before it starts: "8 players: 7 matches over 3
   *  rounds" / "5 players: 10 matches - everyone plays everyone". */
  function sizeLine(n, format) {
    if (n < 2) return n === 1 ? '1 player so far - it takes two.' : 'No players yet.';
    if (format === 'rr') return plural(n, 'player') + ': ' + plural(n * (n - 1) / 2, 'match', 'matches') + ' - everyone plays everyone once.';
    var size = 2, R = 1; while (size < n) { size *= 2; R++; }
    var byes = size - n;
    return plural(n, 'player') + ': ' + plural(n - 1, 'match', 'matches') + ' over ' + plural(R, 'round') + (byes ? ' - ' + plural(byes, 'bye') + ' in the first round.' : '.');
  }
  function list(names) { return names.length < 2 ? names.join('') : names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1]; }
  /** The line to send when it is over. */
  function summary(doc, base) {
    var s = schedule(doc), st = statusOf(doc, s), n = (doc.order || []).length;
    if (st.phase !== 'done') return doc.title + ' - follow it live: ' + joinLink(base, doc.code);
    var names = st.champs.map(function (id) { return nameOf(doc, id); });
    var head = names.length > 1 ? list(names) + ' share ' + doc.title : names[0] + ' won ' + doc.title;
    var tail = s.format === 'ko' ? ' Final: ' + resultLine(doc, st.final) + '.' : '';
    return '🏆 ' + head + ' - ' + plural(n, 'player') + ', ' + plural(s.total, 'match', 'matches') + '.' + tail;
  }
  function invite(doc, base) {
    return doc.title + (doc.game ? ' (' + doc.game + ')' : '') + ' - ' + (doc.started ? 'follow the ' + (doc.format === 'rr' ? 'table' : 'bracket') + ' live' : 'you’re in the draw') + ': ' + joinLink(base, doc.code);
  }

  return {
    LIMITS: LIMITS, HOST_ONLY: HOST_ONLY, FORMATS: FORMATS, CODE_ALPHABET: CODE_ALPHABET, CODE_LEN: CODE_LEN,
    fail: fail, own: own, isObj: isObj, clone: clone, str: str, line: line, esc: esc, norm: norm, cleanName: cleanName, cleanPlayer: cleanPlayer, refuse: refuse, field: field, plural: plural, initials: initials,
    newId: newId, isId: isId, normalizeCode: normalizeCode, isCode: isCode, formatCode: formatCode, isGid: isGid, isTag: isTag, isMid: isMid, intIn: intIn,
    cleanCup: cleanCup, playerIds: playerIds, nameOf: nameOf, maxPlayers: maxPlayers, clash: clash, expired: expired,
    seedSlots: seedSlots, roundName: roundName, matchName: matchName, schedule: schedule, tablesChange: tablesChange, tablesFresh: tablesFresh, standings: standings, statusOf: statusOf, nextFor: nextFor,
    cleanResult: cleanResult, report: report, act: act, me: me, patch: patch, view: view,
    joinLink: joinLink, formatName: formatName, scoreOf: scoreOf, resultLine: resultLine, sizeLine: sizeLine, list: list, summary: summary, invite: invite,
  };
});
