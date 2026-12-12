/* Carol - the rules, in one file, run three times: in the page
 * (window.CarolCore), on the server and in the tests (require).
 *
 * A SING is one evening of carols: a set list, somebody leading, and
 * everyone else with the words on their own phone. Carol is the song sheet
 * nobody has to photocopy: the leader taps to the next verse and every
 * phone is on it; anyone can hear the note the song starts on; a singer
 * can ask for a carol.
 *
 * What is decided here: what a sing may hold; the songs' parts and how
 * long they run (`partsOf`, `secsOf`); the starting note (`noteOf`); every
 * change (one door, `act`); what each side is shown (`view`); where
 * things stand (`state`); the words.
 *
 * NO CLOCK AND NO DICE: "now", today's date, every id and every key are
 * handed in (tested), so the same input gives the same answer in the page
 * and on the server.
 *
 * NOTHING ABOUT ANYONE BUT A FIRST NAME: every text field passes `refuse`
 * (no email address, no link, no phone number, no markup).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./songs'));
  else root.CarolCore = factory(root.CarolSongs);
})(typeof self !== 'undefined' ? self : this, function (Songs) {
  'use strict';

  var LIMITS = {
    name: 20,        // a first name
    title: 60,       // "Birch Lane carol walk"
    singers: 60,     // the most singers one sing may hold
    set: 40,         // the most songs on one set list
    shift: 5,        // the starting note moves this many semitones either way
    keepDays: 30,    // kept this long after its last change, then it deletes itself
  };
  var PHASES = ['plan', 'live', 'done'];
  var HOST_ONLY = ['song', 'drop', 'move', 'verses', 'pitch', 'go', 'phase', 'details', 'relink'];
  var KINDS = [['all', 'All'], ['festive', 'Festive'], ['sacred', 'Sacred']];
  var PACKS = [['known', 'The eight everyone knows'], ['festive', 'Festive only'], ['none', 'An empty list']];
  var SONGS = Songs.SONGS;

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
  /** Why a piece of free text is not kept - or ''. */
  function refuse(v) {
    var s = str(v);
    if (/[@＠﹫]/.test(s)) return 'No email addresses, please - Carol keeps first names and a set list, nothing else.';
    if (/[a-z][a-z0-9+.-]*:\/\/|\bwww\./i.test(s)) return 'No links, please.';
    if (/\p{Nd}(?:[\s.\-()]*\p{Nd}){6}/u.test(s)) return 'No phone numbers or long numbers, please.';
    if (/[<>]/.test(s)) return 'No markup, please.';
    return '';
  }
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
  function cleanName(v) { return refuse(v) ? '' : nameLike(str(v).replace(/\p{Nd}/gu, ' '), LIMITS.name); }
  function plural(n, one, many) { return n + ' ' + (n === 1 ? one : (many || one + 's')); }
  function listOf(a, max) {
    a = a.slice(); max = max || 6;
    if (a.length > max) { var more = a.length - (max - 1); a = a.slice(0, max - 1); a.push(more + ' more'); }
    return a.length <= 1 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1];
  }

  /* ------------------------------------------------------------------ *
   * Ids, keys, the link, days
   * ------------------------------------------------------------------ */

  function isSingId(v) { return typeof v === 'string' && /^[A-Za-z0-9_-]{16}$/.test(v); }
  function isKey(v) { return typeof v === 'string' && /^[A-Za-z0-9_-]{22}$/.test(v); }
  /** A singer's id: a letter and sixteen hex digits - safe as a key inside
   *  a document, and never "__proto__". */
  function isSid(v) { return typeof v === 'string' && /^s[0-9a-f]{16}$/.test(v); }
  /** A place on the set list: a letter and eight hex digits. */
  function isItemId(v) { return typeof v === 'string' && /^i[0-9a-f]{8}$/.test(v); }
  var KEY_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-';
  var HEX = '0123456789abcdef';
  function newKey(rand) { var s = ''; for (var i = 0; i < 22; i++) s += KEY_CHARS[rand(KEY_CHARS.length)]; return s; }
  function newSid(rand) { var s = 's'; for (var i = 0; i < 16; i++) s += HEX[rand(16)]; return s; }
  function newItemId(rand) { var s = 'i'; for (var i = 0; i < 8; i++) s += HEX[rand(16)]; return s; }
  /** The link for the singers. Everything after the # stays in the
   *  browser. */
  function joinLink(here, id, k) { return here + '#join=' + id + '.' + k; }
  function parseJoin(hash) {
    var m = /^#?join=([A-Za-z0-9_-]{16})\.([A-Za-z0-9_-]{22})$/.exec(str(hash));
    return m ? { id: m[1], k: m[2] } : null;
  }
  /** What a singer's phone sends to say which singer it is: "<sid>.<key>". */
  function parseMe(v) {
    var m = /^(s[0-9a-f]{16})\.([A-Za-z0-9_-]{22})$/.exec(str(v));
    return m ? { sid: m[1], k: m[2] } : null;
  }

  function ymd(day) { var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(str(day)); return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null; }
  function utc(day) { var p = ymd(day); return p ? Date.UTC(p[0], p[1] - 1, p[2]) : NaN; }
  function two(n) { return (n < 10 ? '0' : '') + n; }
  function dayFrom(ms) { var d = new Date(ms); return d.getUTCFullYear() + '-' + two(d.getUTCMonth() + 1) + '-' + two(d.getUTCDate()); }
  /** A real calendar day, 'YYYY-MM-DD' - or ''. */
  function cleanDay(v) {
    var p = ymd(v);
    return p && p[0] >= 2020 && p[0] <= 2100 && dayFrom(utc(v)) === v ? v : '';
  }
  function daysBetween(a, b) { return Math.round((utc(b) - utc(a)) / 86400000); }
  var DOWS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  var DOWS_LONG = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  /** "Sat, Dec 19" */
  function dayWords(day, long) { var p = ymd(day); return p ? (long ? DOWS_LONG : DOWS)[new Date(utc(day)).getUTCDay()] + ', ' + MONTHS[p[1] - 1] + ' ' + p[2] : ''; }
  /** "in 9 days", "tomorrow", "today", "3 days ago" - or '' with no date. */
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
   * The songs
   * ------------------------------------------------------------------ */

  function songOf(id) { for (var i = 0; i < SONGS.length; i++) if (SONGS[i].id === id) return SONGS[i]; return null; }
  function verseCount(song) { return song.parts.filter(function (p) { return p[0] === 'v'; }).length; }
  /** The parts to sing, each with its label: every part up to the n-th
   *  verse and the chorus that follows it (0 = the whole song). */
  function partsOf(song, n) {
    var total = verseCount(song), stop = n > 0 && n < total ? n : total, seen = 0, out = [];
    for (var i = 0; i < song.parts.length; i++) {
      var p = song.parts[i];
      if (p[0] === 'v') { if (seen === stop) break; seen++; out.push({ k: 'v', label: 'Verse ' + seen, lines: p[1] }); }
      else out.push({ k: 'c', label: 'Chorus', lines: p[1] });
    }
    return out;
  }
  /** Roughly how long it runs, in seconds - for "about 20 minutes" only. */
  function secsOf(song, n) {
    var lines = 0;
    partsOf(song, n).forEach(function (p) { lines += p.lines.length; });
    return Math.round(lines * song.pace) + 10;
  }
  function minsWords(secs) { var m = Math.max(1, Math.round(secs / 60)); return 'about ' + plural(m, 'minute'); }
  /** Does a song match what was typed? Title or any line, without case or
   *  punctuation. */
  function fold(v) { return str(v).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim(); }
  function findSongs(q, kind) {
    var f = fold(q);
    return SONGS.filter(function (s) {
      if (kind && kind !== 'all' && s.kind !== kind) return false;
      if (!f) return true;
      if (fold(s.title).indexOf(f) >= 0) return true;
      return s.parts.some(function (p) { return p[1].some(function (l) { return fold(l).indexOf(f) >= 0; }); });
    });
  }

  /* The starting note. MIDI numbers: 60 is middle C, 69 is the A at 440. */
  var NOTES = ['C', 'C sharp', 'D', 'E flat', 'E', 'F', 'F sharp', 'G', 'A flat', 'A', 'B flat', 'B'];
  function shiftOf(v) { var n = Math.round(Number(v)); return isFinite(n) && n >= -LIMITS.shift && n <= LIMITS.shift ? n : 0; }
  function freqOf(midi) { return Math.round(440 * Math.pow(2, (midi - 69) / 12) * 100) / 100; }
  /** {midi, name ("D"), key ("G" or "D minor"), hz, words} for a song moved
   *  `tr` semitones. */
  function noteOf(song, tr) {
    tr = shiftOf(tr);
    var midi = song.start + tr, root = (NOTES.indexOf(song.key) + tr + 120) % 12;
    var key = NOTES[root] + (song.minor ? ' minor' : '');
    var name = NOTES[(midi % 12 + 12) % 12];
    return { midi: midi, name: name, key: key, hz: freqOf(midi), shift: tr, words: 'Starts on ' + name + ' - in ' + key + (tr ? ' (' + (tr > 0 ? 'up ' : 'down ') + Math.abs(tr) + ')' : '') };
  }

  /* ------------------------------------------------------------------ *
   * What a sing may hold
   * ------------------------------------------------------------------ */

  var DEFAULT_TITLE = 'Carol singing';
  function int(v, lo, hi, dflt) { var n = Math.floor(Number(v)); return isFinite(n) && n >= lo && n <= hi ? n : dflt; }
  /** The details: a name and a day (or none yet). Refused with a reason,
   *  never quietly changed. */
  function cleanSing(b) {
    b = isObj(b) ? b : {};
    var when = str(b.when);
    if (when && !cleanDay(when)) throw fail(400, 'That date is not a day on the calendar.');
    return { title: field(b.title, LIMITS.title, 'The name') || DEFAULT_TITLE, when: when };
  }
  /** A set list to start from: the pack's songs, each given one of `ids`. */
  function starterSet(pack, ids) {
    var list = own(Songs.PACKS, pack) ? Songs.PACKS[pack] : [];
    return list.map(function (s, i) {
      if (!isItemId(ids[i])) throw fail(500, 'Try again.');
      return { id: ids[i], s: s, n: 0, tr: 0 };
    });
  }
  /** The set list as stored, cleaned: known songs, good ids, nothing twice. */
  function setOf(doc) {
    var seen = {}, songs = {};
    return (Array.isArray(doc.set) ? doc.set : []).filter(function (it) {
      if (!isObj(it) || !isItemId(it.id) || seen[it.id] || !songOf(it.s) || songs[it.s]) return false;
      seen[it.id] = 1; songs[it.s] = 1; return true;
    }).slice(0, LIMITS.set).map(function (it) {
      var song = songOf(it.s);
      return { id: it.id, s: it.s, n: int(it.n, 1, verseCount(song) - 1, 0), tr: shiftOf(it.tr) };
    });
  }
  function itemAt(set, id) { for (var i = 0; i < set.length; i++) if (set[i].id === id) return i; return -1; }
  /** Where the leader is: {i: item id, p: part} - or null. */
  function posOf(doc, set) {
    var p = isObj(doc.pos) ? doc.pos : null;
    if (!p) return null;
    var at = itemAt(set, p.i);
    if (at < 0) return null;
    var parts = partsOf(songOf(set[at].s), set[at].n);
    return { i: p.i, p: int(p.p, 0, parts.length - 1, 0) };
  }
  function singerOf(doc, sid) { return isSid(sid) && isObj(doc.singers) && own(doc.singers, sid) && isObj(doc.singers[sid]) ? doc.singers[sid] : null; }
  function sids(doc) {
    return Object.keys(isObj(doc.singers) ? doc.singers : {}).filter(function (b) { return singerOf(doc, b); })
      .sort(function (a, b) { return (Number(doc.singers[a].at) || 0) - (Number(doc.singers[b].at) || 0) || (a < b ? -1 : 1); });
  }

  /* ------------------------------------------------------------------ *
   * What each side is shown
   *
   * view(doc, role, me): whoever started the sing ('host') and whoever
   * holds its link ('guest') both get the same thing - the set list, where
   * the leader is, first names and what each has asked for. Nobody is ever
   * sent a key hash or an account tag; only the host is sent the link key
   * (to show the link again).
   * ------------------------------------------------------------------ */

  function view(doc, role, me) {
    var host = role === 'host';
    var phase = PHASES.indexOf(doc.phase) >= 0 ? doc.phase : 'plan';
    var set = setOf(doc);
    var v = {
      id: doc.id, role: host ? 'host' : 'guest', me: singerOf(doc, me) ? me : '', t: String(doc.v || 0),
      title: str(doc.title), when: cleanDay(doc.when), phase: phase,
      host: { name: str(doc.host && doc.host.name), sid: str(doc.host && doc.host.sid) },
      singers: {}, set: set, pos: phase === 'plan' ? null : posOf(doc, set), sung: {},
    };
    sids(doc).forEach(function (sid) {
      var b = doc.singers[sid];
      v.singers[sid] = { name: str(b.name), ask: songOf(b.ask) ? b.ask : '', at: Number(b.at) || 0 };
    });
    if (phase !== 'plan' && isObj(doc.sung)) set.forEach(function (it) { if (own(doc.sung, it.id)) v.sung[it.id] = 1; });
    if (host) v.share = isKey(doc.share) ? doc.share : '';
    return v;
  }

  /* ------------------------------------------------------------------ *
   * Where things stand - worked out from a VIEW on every read, never
   * stored.
   * ------------------------------------------------------------------ */

  function state(g, today) {
    var total = 0, sungSecs = 0;
    var items = g.set.map(function (it, i) {
      var song = songOf(it.s), parts = partsOf(song, it.n), secs = secsOf(song, it.n);
      total += secs;
      var sung = own(g.sung, it.id);
      if (sung) sungSecs += secs;
      return { id: it.id, at: i, song: song, n: it.n, tr: it.tr, parts: parts, verses: verseCount(song), secs: secs, note: noteOf(song, it.tr), sung: sung, on: Boolean(g.pos && g.pos.i === it.id) };
    });
    var inSet = {};
    items.forEach(function (it) { inSet[it.song.id] = 1; });
    var singers = Object.keys(g.singers).map(function (sid) { var b = g.singers[sid]; return { sid: sid, name: b.name, ask: b.ask, mine: sid === g.me, host: sid === g.host.sid }; });
    // Asked for, and not on the list yet: one row a song, with who asked.
    var asks = [], bySong = {};
    singers.forEach(function (b) {
      if (!b.ask || inSet[b.ask]) return;
      if (!bySong[b.ask]) { bySong[b.ask] = { song: songOf(b.ask), names: [], mine: false }; asks.push(bySong[b.ask]); }
      bySong[b.ask].names.push(b.name);
      if (b.mine) bySong[b.ask].mine = true;
    });
    var s = {
      items: items, n: singers.length, singers: singers, asks: asks, inSet: inSet,
      me: singers.filter(function (b) { return b.mine; })[0] || null,
      phase: g.phase, secs: total, sungSecs: sungSecs, sungCount: items.filter(function (it) { return it.sung; }).length,
      until: untilWords(today, g.when), cur: null, next: null, prev: null,
    };
    if (g.pos) {
      var at = itemAt(g.set, g.pos.i), it = items[at], p = g.pos.p;
      s.cur = { item: it, p: p, part: it.parts[p], last: p === it.parts.length - 1 && at === items.length - 1 };
      if (p < it.parts.length - 1) s.next = { i: it.id, p: p + 1, words: it.parts[p + 1].label, song: false };
      else if (at < items.length - 1) s.next = { i: items[at + 1].id, p: 0, words: items[at + 1].song.title, song: true };
      if (p > 0) s.prev = { i: it.id, p: p - 1 };
      else if (at > 0) s.prev = { i: items[at - 1].id, p: items[at - 1].parts.length - 1 };
    }
    return s;
  }
  /** One line under the sing's name. */
  function headWords(g, s) {
    var bits = [];
    if (g.when) bits.push(dayWords(g.when) + (s.until ? ' - ' + s.until : ''));
    bits.push(plural(s.items.length, 'song') + (s.items.length ? ', ' + minsWords(s.secs) : ''));
    bits.push(plural(s.n, 'singer') + ' signed in');
    return bits.join(' · ');
  }

  /* ------------------------------------------------------------------ *
   * The words: the invitation and the set list as text
   * ------------------------------------------------------------------ */

  function inviteText(g, link) {
    return g.title + (g.when ? ' - ' + dayWords(g.when, true) : '') + '\n' +
      'No song sheets: open this on your phone and it shows the words, on the verse we are on. You can ask for a carol there too.\n' + link;
  }
  function setText(g) {
    var s = state(g, '');
    return [g.title + (g.when ? ' - ' + dayWords(g.when, true) : ''), plural(s.items.length, 'song') + ', ' + minsWords(s.secs), ''].concat(s.items.map(function (it, i) {
      return (i + 1) + '. ' + it.song.title + (it.n ? ' (' + plural(it.n, 'verse') + ')' : '') + ' - ' + it.note.words.charAt(0).toLowerCase() + it.note.words.slice(1);
    })).join('\n');
  }
  function sungText(g) {
    var s = state(g, ''), done = s.items.filter(function (it) { return it.sung; });
    return [g.title + ' - what we sang'].concat(done.map(function (it, i) { return (i + 1) + '. ' + it.song.title; })).join('\n');
  }

  /* ------------------------------------------------------------------ *
   * Every change: one door.
   *
   * act(doc, action, ctx) -> {set: {<key path>: value}, del: [<key path>]}
   * - or it throws the reason (`fail`). An empty answer means "nothing to
   * do". ctx: {now, role: 'host' | 'guest', me: <the asker's singer id, or
   * ''>, ids: [a fresh singer id, a fresh item id], keys: [a fresh link
   * key], th: <the hash the server keeps for a joining phone>}.
   *
   * The set list is ONE key (`set`, an array): a change to it writes the
   * whole list, decided on the current one inside the server's
   * transaction. Where the leader is (`pos`) is one key too.
   * ------------------------------------------------------------------ */

  function needSinger(doc, sid) {
    var b = singerOf(doc, sid);
    if (!b) throw fail(404, 'That singer isn’t signed in any more.');
    return b;
  }
  function mayEdit(ctx, sid) { if (ctx.role !== 'host' && ctx.me !== sid) throw fail(403, 'Only that singer - or whoever is leading - can change that.'); }
  function needItem(set, id) {
    var at = itemAt(set, id);
    if (at < 0) throw fail(404, 'That song isn’t on the set list any more.', { code: 'moved' });
    return at;
  }
  function same(a, b) { return JSON.stringify(a) === JSON.stringify(b); }

  function act(doc, a, ctx) {
    if (!isObj(a) || typeof a.t !== 'string') throw fail(400, 'That is not something Carol can do.');
    var host = ctx.role === 'host', set = {}, del = [];
    if (HOST_ONLY.indexOf(a.t) >= 0 && !host) throw fail(403, 'Only whoever is leading can do that.');
    var phase = PHASES.indexOf(doc.phase) >= 0 ? doc.phase : 'plan';
    var list = setOf(doc), pos = posOf(doc, list), at, next;
    function putSet(l) { if (!same(l, Array.isArray(doc.set) ? doc.set : [])) set.set = l; }
    switch (a.t) {
      case 'join': {
        if (ctx.me && singerOf(doc, ctx.me)) throw fail(409, 'You are already signed in.');
        var name = cleanName(a.name);
        if (!name) throw fail(400, 'Type a first name.');
        if (sids(doc).length >= LIMITS.singers) throw fail(409, 'This sing is full: ' + LIMITS.singers + ' singers. You can still follow the words.');
        var id = ctx.ids && ctx.ids[0];
        if (!isSid(id) || singerOf(doc, id)) throw fail(500, 'Try again.');
        var b = { name: name, at: ctx.now };
        if (ctx.th) b.th = str(ctx.th);
        set['singers.' + id] = b;
        return { set: set, del: [], made: id };
      }
      case 'name': {
        var nb = needSinger(doc, a.sid); mayEdit(ctx, a.sid);
        var nm = cleanName(a.name);
        if (!nm) throw fail(400, 'Type a first name.');
        if (nm !== nb.name) {
          set['singers.' + a.sid + '.name'] = nm;
          if (doc.host && doc.host.sid === a.sid) set['host.name'] = nm;
        }
        break;
      }
      case 'remove': {
        needSinger(doc, a.sid); mayEdit(ctx, a.sid);
        if (doc.host && doc.host.sid === a.sid) throw fail(400, 'Whoever is leading stays. Delete the sing instead.');
        del = ['singers.' + a.sid];
        break;
      }
      case 'ask': {
        if (!ctx.me || !singerOf(doc, ctx.me)) throw fail(403, 'Add your first name first, so the leader knows who asked.');
        var mine = singerOf(doc, ctx.me), want = str(a.song);
        if (want && !songOf(want)) throw fail(400, 'That song isn’t in the book.');
        if (want && list.some(function (it) { return it.s === want; })) throw fail(409, songOf(want).title + ' is already on the set list.', { code: 'listed' });
        if (want !== str(mine.ask)) set['singers.' + ctx.me + '.ask'] = want;
        break;
      }
      case 'song': {
        var song = songOf(str(a.song));
        if (!song) throw fail(400, 'That song isn’t in the book.');
        if (list.some(function (it) { return it.s === song.id; })) throw fail(409, song.title + ' is already on the set list.', { code: 'listed' });
        if (list.length >= LIMITS.set) throw fail(409, 'That is a full set: ' + LIMITS.set + ' songs.');
        var iid = ctx.ids && ctx.ids[1];
        if (!isItemId(iid) || itemAt(list, iid) >= 0) throw fail(500, 'Try again.');
        putSet(list.concat([{ id: iid, s: song.id, n: 0, tr: 0 }]));
        // Whoever asked for it has their answer.
        sids(doc).forEach(function (sid) { if (doc.singers[sid].ask === song.id) set['singers.' + sid + '.ask'] = ''; });
        break;
      }
      case 'drop': {
        at = needItem(list, a.item);
        next = list.slice(0, at).concat(list.slice(at + 1));
        putSet(next);
        if (isObj(doc.sung) && own(doc.sung, a.item)) del.push('sung.' + a.item);
        // The song being sung is taken off: the leader lands on the one
        // after it (or before it; or nowhere, with nothing left).
        if (pos && pos.i === a.item) {
          var to = next[at] || next[at - 1];
          if (to) set.pos = { i: to.id, p: 0 }; else del.push('pos');
        }
        break;
      }
      case 'move': {
        at = needItem(list, a.item);
        var by = a.by === -1 || a.by === 1 ? a.by : 0, j = at + by;
        if (!by) throw fail(400, 'Up or down?');
        if (j < 0 || j >= list.length) break;
        next = list.slice(); next[at] = list[j]; next[j] = list[at];
        putSet(next);
        break;
      }
      case 'verses': {
        at = needItem(list, a.item);
        var count = verseCount(songOf(list[at].s)), n = int(a.n, 0, count, -1);
        if (n < 0) throw fail(400, 'That song has ' + plural(count, 'verse') + '.');
        if (n === count) n = 0;
        if (n !== list[at].n) {
          next = clone(list); next[at].n = n; putSet(next);
          // Fewer verses than where the leader stands: stand on the last one.
          if (pos && pos.i === a.item) {
            var len = partsOf(songOf(list[at].s), n).length;
            if (pos.p > len - 1) set.pos = { i: pos.i, p: len - 1 };
          }
        }
        break;
      }
      case 'pitch': {
        at = needItem(list, a.item);
        var tr = Math.round(Number(a.tr));
        if (!isFinite(tr) || tr < -LIMITS.shift || tr > LIMITS.shift) throw fail(400, 'The note moves ' + LIMITS.shift + ' steps either way, no further.');
        if (tr !== list[at].tr) { next = clone(list); next[at].tr = tr; putSet(next); }
        break;
      }
      case 'go': {
        if (phase !== 'live') throw fail(409, phase === 'done' ? 'The singing has finished.' : 'Start the singing first.', { code: 'phase' });
        at = needItem(list, a.item);
        var parts = partsOf(songOf(list[at].s), list[at].n), p = int(a.p, 0, parts.length - 1, -1);
        if (p < 0) throw fail(409, 'That verse isn’t being sung any more.', { code: 'moved' });
        if (!pos || pos.i !== a.item || pos.p !== p) set.pos = { i: a.item, p: p };
        if (!isObj(doc.sung) || !own(doc.sung, a.item)) set['sung.' + a.item] = 1;
        break;
      }
      case 'phase': {
        if (PHASES.indexOf(a.to) < 0) throw fail(400, 'That is not a step of the evening.');
        if (a.to === phase) break;
        if (a.to === 'live' && !list.length) throw fail(400, 'Put a song on the set list first.');
        if (a.to === 'done' && phase !== 'live') throw fail(409, 'Start the singing first.');
        set.phase = a.to;
        if (a.to === 'live' && phase === 'plan') {
          set.pos = { i: list[0].id, p: 0 };
          set['sung.' + list[0].id] = 1;
        }
        // Back to planning is a fresh start: nothing has been sung.
        if (a.to === 'plan') {
          if (isObj(doc.pos)) del.push('pos');
          if (isObj(doc.sung)) Object.keys(doc.sung).filter(isItemId).forEach(function (k) { del.push('sung.' + k); });
        }
        break;
      }
      case 'details': {
        var d = cleanSing(a);
        Object.keys(d).forEach(function (k) { if (d[k] !== doc[k]) set[k] = d[k]; });
        break;
      }
      case 'relink': {
        var k = ctx.keys && ctx.keys[0];
        if (!isKey(k)) throw fail(500, 'Try again.');
        set.share = k;
        break;
      }
      default: throw fail(400, 'That is not something Carol can do.');
    }
    return { set: set, del: del };
  }

  /** What `act` answered, applied to a copy (the page's example and the
   *  server's answer both use it; the store applies the same keys). */
  function patch(doc, change) {
    var next = clone(doc);
    Object.keys(change.set || {}).forEach(function (k) { var p = k.split('.'), at = next; for (var i = 0; i < p.length - 1; i++) { if (!isObj(at[p[i]])) at[p[i]] = {}; at = at[p[i]]; } at[p[p.length - 1]] = clone(change.set[k]); });
    (change.del || []).forEach(function (k) { var p = k.split('.'), at = next; for (var i = 0; i < p.length - 1; i++) { if (!isObj(at[p[i]])) return; at = at[p[i]]; } delete at[p[p.length - 1]]; });
    return next;
  }

  return {
    LIMITS: LIMITS, PHASES: PHASES, HOST_ONLY: HOST_ONLY, KINDS: KINDS, PACKS: PACKS, SONGS: SONGS, NOTES: NOTES, DEFAULT_TITLE: DEFAULT_TITLE,
    fail: fail, own: own, isObj: isObj, clone: clone, optOf: optOf,
    str: str, line: line, esc: esc, refuse: refuse, field: field, cleanName: cleanName, plural: plural, listOf: listOf,
    isSingId: isSingId, isKey: isKey, isSid: isSid, isItemId: isItemId, newKey: newKey, newSid: newSid, newItemId: newItemId, joinLink: joinLink, parseJoin: parseJoin, parseMe: parseMe,
    cleanDay: cleanDay, dayFrom: dayFrom, daysBetween: daysBetween, dayWords: dayWords, untilWords: untilWords, expired: expired,
    songOf: songOf, verseCount: verseCount, partsOf: partsOf, secsOf: secsOf, minsWords: minsWords, findSongs: findSongs,
    shiftOf: shiftOf, freqOf: freqOf, noteOf: noteOf,
    cleanSing: cleanSing, starterSet: starterSet, setOf: setOf, posOf: posOf, singerOf: singerOf, sids: sids,
    view: view, state: state, headWords: headWords,
    inviteText: inviteText, setText: setText, sungText: sungText,
    act: act, patch: patch,
  };
});
