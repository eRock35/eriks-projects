/* Yoink - the rules, in one file, run three times: in the page
 * (window.YoinkCore), on the server and in the tests (require).
 *
 * A SWAP is one white elephant gift exchange (a Yankee swap, a dirty
 * Santa): a name, a line about the gifts, whether everyone is in one room
 * or apart, how many times a gift may be stolen before it is locked, the
 * players (first names) and, once it has started, the order of turns and
 * every move.
 *
 * What is decided here: what a swap, a player and a gift may hold; whose
 * turn it is; what they may do (open a wrapped gift, or steal one that is
 * not locked and has not already changed hands this turn); when a gift
 * locks; the first player's last swap; who may tap for whom; what each
 * phone is shown (never what is inside a gift nobody has opened); and the
 * words.
 *
 * NOTHING DERIVED IS STORED: the swap keeps `order` and `log`, and whose
 * turn it is, who holds what and what is locked are worked out from them
 * on every read (`state`).
 *
 * NO CLOCK AND NO DICE: "now", every new id and the shuffles are handed in
 * (tested), so the same input gives the same answer on every phone and on
 * the server.
 *
 * NOTHING ABOUT A PERSON BUT A FIRST NAME: every text field passes
 * `refuse` (no email address, no link, no phone number, no markup).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.YoinkCore = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var LIMITS = {
    name: 20,       // a first name (the organizer, a phone that joined)
    player: 24,     // a player: "Grandpa Joe"
    title: 60,      // "The Office White Elephant"
    note: 60,       // "$20 limit, wrapped"
    what: 40,       // what a gift is: "A waffle iron"
    players: 40,    // players in one swap (refused, never cut)
    minPlayers: 3,  // fewer than three is not a swap
    batch: 40,      // players added in one go
    members: 120,   // phones that may join one swap
    steals: 5,      // the most times a gift may be stolen before it locks
    log: 400,       // moves one swap may hold (40 gifts stolen 5 times is 241)
    keepDays: 30,   // kept this long after its last change
  };
  var HOST_ONLY = 'Only the organizer of this swap can do that.';
  var WHERES = ['room', 'remote'];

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
  /** Why a piece of free text is not kept - or ''. Yoink collects no email
   *  address, no phone number and nothing else about a person, and this is
   *  where that is held: every text field passes here. */
  function refuse(v) {
    var s = str(v);
    if (/[@＠﹫]/.test(s)) return 'No email addresses, please - Yoink keeps first names and what the gifts are, nothing else.';
    if (/[a-z][a-z0-9+.-]*:\/\/|\bwww\./i.test(s)) return 'No links, please.';
    if (/\p{Nd}(?:[\s.\-()]*\p{Nd}){6}/u.test(s)) return 'No phone numbers or long numbers, please - Yoink keeps first names and what the gifts are, nothing else.';
    if (/[<>]/.test(s)) return 'No markup, please.';
    return '';
  }
  /** A text field: refused with a reason, or cleaned to `max`. */
  function field(v, max, label) {
    var why = refuse(v);
    if (why) throw fail(400, (label ? label + ': ' : '') + why);
    return line(v, max);
  }
  /** A player in the swap: a first name, or two ("Dad & Leo").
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
  function isGift(v) { return typeof v === 'string' && /^g[1-9]\d?$/.test(v); }
  function intIn(v, lo, hi, dflt) {
    var n = typeof v === 'string' && /^\d{1,6}$/.test(v) ? Number(v) : v;
    return typeof n === 'number' && Number.isInteger(n) && n >= lo && n <= hi ? n : dflt;
  }

  /* ------------------------------------------------------------------ *
   * What a swap may hold
   * ------------------------------------------------------------------ */

  /** The swap's details. Refused with a reason, never quietly changed. */
  function cleanSwap(b) {
    b = isObj(b) ? b : {};
    var title = field(b.title, LIMITS.title, 'The name');
    if (!title) throw fail(400, 'Give the swap a name - “The Office White Elephant”.');
    var where = b.where === undefined || b.where === '' ? 'room' : b.where;
    if (WHERES.indexOf(where) < 0) throw fail(400, 'Pick “in one room” or “apart”.');
    var steals = b.steals === undefined || b.steals === '' ? 3 : intIn(b.steals, 1, LIMITS.steals, null);
    if (steals === null) throw fail(400, 'Steals before a gift locks: a number from 1 to ' + LIMITS.steals + '.');
    return { title: title, note: field(b.note, LIMITS.note, 'The line about the gifts'), where: where, steals: steals, finale: b.finale !== false, open: b.open === true, signup: b.signup !== false };
  }
  function playerIds(doc) {
    var p = isObj(doc && doc.players) ? doc.players : {};
    return Object.keys(p).filter(function (id) { return isObj(p[id]); }).sort(function (a, b) { return (p[a].ts || 0) - (p[b].ts || 0) || (a < b ? -1 : a > b ? 1 : 0); });
  }
  function nameOf(doc, pid) { return pid && own(doc.players, pid) && isObj(doc.players[pid]) ? str(doc.players[pid].name) || 'A player' : 'A player'; }
  /** Would this name clash with one already in the swap? Two "Sam"s cannot
   *  be told apart when one of them is robbed. */
  function clash(doc, name, exceptId) {
    var n = norm(name);
    return playerIds(doc).some(function (id) { return id !== exceptId && norm(doc.players[id].name) === n; });
  }
  function expired(doc, nowMs) {
    var at = Date.parse(doc && doc.updatedAt);
    return !isFinite(at) || nowMs - at > LIMITS.keepDays * 86400000;
  }
  /** What a gift is: refused with a reason, or cleaned; never empty. */
  function cleanWhat(v) {
    var s = field(v, LIMITS.what, 'The gift');
    if (!s) throw fail(400, 'Say what it is - “Fuzzy socks”.');
    return s;
  }
  /** Apart: has this player wrapped a gift yet? (On a phone's copy the
   *  gifts themselves are not sent - only who has one.) */
  function hasGift(doc, pid) {
    if (isObj(doc.wrapped)) return own(doc.wrapped, pid);
    return isObj(doc.gifts) && own(doc.gifts, pid) && isObj(doc.gifts[pid]) && Boolean(str(doc.gifts[pid].what));
  }

  /* ------------------------------------------------------------------ *
   * The game
   *
   * A move: {t: 'open', p, what}      in one room: p unwrapped it, and it is `what`
   *         {t: 'open', p, n}         apart: p opened the gift numbered n
   *         {t: 'steal', p, g}        p took gift g from whoever held it
   *         {t: 'swap', p, g}         the last swap: the first player trades for g
   *         {t: 'keep', p}            the last swap, declined
   *   plus `at` (when) and `by` (the first name on the phone that tapped).
   *
   * state(doc) -> {phase: 'setup'|'live'|'finale'|'done', n, turn, actor,
   *   robbedBy, robbedOf, gifts: [gift], byId, held: {pid: gift id},
   *   left, pile: [numbers still wrapped] (apart), moved: {gift id: 1},
   *   moves: [the log, with what each one meant], steals}.
   * A gift: {id, n, what, holder, opener, from, steals, locked}.
   *
   * The rules:
   *  - turns go in `order`; on yours you open a wrapped gift or steal one;
   *  - whoever is stolen from goes at once: they open or steal - but not a
   *    gift that has already changed hands this turn (so no stealing
   *    straight back, and a turn always ends);
   *  - a gift stolen `steals` times is locked and stays where it is;
   *  - a turn ends when a gift is opened;
   *  - when every gift is open, the first player - who never had anything
   *    to steal - may trade theirs for any gift that is not locked. That
   *    ends it.
   * ------------------------------------------------------------------ */

  function cleanMove(m) {
    if (!isObj(m) || ['open', 'steal', 'swap', 'keep'].indexOf(m.t) < 0 || !isId(m.p)) return null;
    var out = { t: m.t, p: m.p, at: typeof m.at === 'number' && isFinite(m.at) ? m.at : 0, by: line(m.by, LIMITS.name) };
    if (m.t === 'open') {
      var n = intIn(m.n, 1, LIMITS.players, null);
      if (n !== null) out.n = n;
      var w = line(m.what, LIMITS.what);
      if (w) out.what = w;
      if (n === null && !w) return null;
    } else if (m.t !== 'keep') {
      if (!isGift(m.g)) return null;
      out.g = m.g;
    }
    return out;
  }
  function logOf(doc) { return (Array.isArray(doc && doc.log) ? doc.log : []).map(cleanMove).filter(Boolean); }
  function maxSteals(doc) { return intIn(doc && doc.steals, 1, LIMITS.steals, 3); }

  /** Gifts `pid` could take right now: held by someone else, not locked,
   *  and not already moved this turn. */
  function stealable(st, pid) {
    return st.gifts.filter(function (g) { return g.holder !== pid && !g.locked && !own(st.moved, g.id); });
  }
  function endOfOpening(doc, st) {
    var first = st.order[0], mine = st.byId[st.held[first]];
    var can = doc.finale !== false && mine && !mine.locked && st.gifts.some(function (g) { return g.holder !== first && !g.locked; });
    st.moved = {}; st.robbedBy = null; st.robbedOf = null;
    if (can) { st.phase = 'finale'; st.actor = first; } else { st.phase = 'done'; st.actor = null; }
  }
  /** One move on the state. Throws (with a reason a person can read) when
   *  the move is not allowed; changes `st` when it is. */
  function step(doc, st, m) {
    if (st.phase === 'setup') throw fail(409, 'The swap hasn’t started yet.');
    if (st.phase === 'done') throw fail(409, 'The swap is over - every gift has a home.', { code: 'over' });
    if (m.p !== st.actor) throw fail(409, 'It’s ' + nameOf(doc, st.actor) + '’s turn.', { code: 'turn' });
    var g, prev, rec = { t: m.t, p: m.p, at: m.at || 0, by: m.by || '' };
    if (st.phase === 'finale') {
      if (m.t === 'keep') { st.phase = 'done'; st.actor = null; rec.g = st.held[m.p]; st.moves.push(rec); return; }
      if (m.t !== 'swap') throw fail(409, 'Every gift is open - ' + nameOf(doc, st.actor) + ' can trade for one, or keep theirs.', { code: 'finale' });
      g = isGift(m.g) && own(st.byId, m.g) ? st.byId[m.g] : null;
      if (!g) throw fail(404, 'That gift isn’t in this swap.');
      if (g.holder === m.p) throw fail(409, 'That one is already theirs.');
      if (g.locked) throw fail(409, g.what + ' is locked - it stays with ' + nameOf(doc, g.holder) + '.', { code: 'locked' });
      var mine = st.byId[st.held[m.p]];
      prev = g.holder;
      g.holder = m.p; mine.holder = prev; st.held[m.p] = g.id; st.held[prev] = mine.id;
      g.steals++; st.steals++; g.locked = g.steals >= st.max;
      st.phase = 'done'; st.actor = null;
      rec.g = g.id; rec.from = prev; rec.gave = mine.id; st.moves.push(rec);
      return;
    }
    if (m.t === 'open') {
      var n, what, from = null;
      if (st.remote) {
        n = intIn(m.n, 1, st.n, null);
        if (n === null || st.pile.indexOf(n) < 0) throw fail(409, 'That gift has already been opened - pick another.', { code: 'opened' });
        var giver = st.wrap ? st.wrap[n - 1] : (isObj(doc.you) && doc.you.n === n ? doc.you.pid : null);
        if (giver && giver === m.p && st.left > 1) throw fail(409, 'That one is the gift ' + nameOf(doc, m.p) + ' brought - pick another.', { code: 'own' });
        from = st.wrap ? st.wrap[n - 1] : null;
        what = line(m.what, LIMITS.what) || (from && isObj(doc.gifts) && isObj(doc.gifts[from]) ? line(doc.gifts[from].what, LIMITS.what) : '') || 'A gift';
        st.pile.splice(st.pile.indexOf(n), 1);
      } else {
        n = st.gifts.length + 1;
        what = line(m.what, LIMITS.what) || 'A gift';
      }
      g = { id: 'g' + n, n: n, what: what, holder: m.p, opener: m.p, from: from, steals: 0, locked: false };
      st.gifts.push(g); st.byId[g.id] = g; st.held[m.p] = g.id;
      st.left--; st.turn++;
      rec.g = g.id; rec.what = what; rec.n = n; st.moves.push(rec);
      if (st.turn >= st.n) endOfOpening(doc, st);
      else { st.actor = st.order[st.turn]; st.moved = {}; st.robbedBy = null; st.robbedOf = null; }
      return;
    }
    if (m.t !== 'steal') throw fail(409, 'Open a gift, or steal one.');
    g = isGift(m.g) && own(st.byId, m.g) ? st.byId[m.g] : null;
    if (!g) throw fail(404, 'That gift isn’t in this swap.');
    if (g.holder === m.p) throw fail(409, 'That one is already theirs.');
    if (g.locked) throw fail(409, g.what + ' is locked - it stays with ' + nameOf(doc, g.holder) + '.', { code: 'locked' });
    if (own(st.moved, g.id)) throw fail(409, g.what + ' has already changed hands this turn - open a gift, or steal a different one.', { code: 'moved' });
    prev = g.holder;
    g.holder = m.p; st.held[m.p] = g.id; delete st.held[prev];
    g.steals++; st.steals++; g.locked = g.steals >= st.max;
    st.moved[g.id] = 1; st.robbedBy = m.p; st.robbedOf = g.id; st.actor = prev;
    rec.g = g.id; rec.from = prev; st.moves.push(rec);
  }
  function state(doc) {
    var order = (Array.isArray(doc && doc.order) ? doc.order : []).filter(function (id) { return typeof id === 'string' && own(doc.players, id); });
    var remote = Boolean(doc) && doc.where === 'remote';
    var wrap = remote && Array.isArray(doc.wrap) && doc.wrap.length === order.length ? doc.wrap : null;
    var st = { phase: 'setup', remote: remote, n: order.length, order: order, wrap: wrap, max: maxSteals(doc), turn: 0, actor: null, robbedBy: null, robbedOf: null, gifts: [], byId: {}, held: {}, left: order.length, pile: [], moved: {}, moves: [], steals: 0 };
    if (!doc || !doc.started || order.length < 2) return st;
    st.phase = 'live'; st.actor = order[0];
    if (remote) for (var i = 1; i <= order.length; i++) st.pile.push(i);
    // A stored move that the rules would refuse is skipped, never obeyed.
    logOf(doc).forEach(function (m) { try { step(doc, st, m); } catch (e) { /* skipped */ } });
    return st;
  }

  /** What is next for one player:
   *   {kind: 'up', robbedBy, robbedOf, finale, steal: [gifts]}   it is their go
   *   {kind: 'has', gift}                  holding a gift, someone else's go
   *   {kind: 'wait', ahead}                their turn is `ahead` turns off (1 = next)
   *   {kind: 'done', gift} | null */
  function nextFor(doc, pid, st) {
    st = st || state(doc);
    if (!pid || st.phase === 'setup' || st.order.indexOf(pid) < 0) return null;
    var gift = own(st.held, pid) ? st.byId[st.held[pid]] : null;
    if (st.phase === 'done') return { kind: 'done', gift: gift };
    if (st.actor === pid) return { kind: 'up', robbedBy: st.robbedBy, robbedOf: st.robbedOf ? st.byId[st.robbedOf] : null, finale: st.phase === 'finale', gift: gift, steal: stealable(st, pid) };
    if (gift) return { kind: 'has', gift: gift };
    return { kind: 'wait', ahead: Math.max(1, st.order.indexOf(pid) - st.turn) };
  }

  /** May this phone tap for whoever is up? The organizer always; the
   *  player themselves; anyone, when the organizer said so. */
  function mayPlay(doc, st, who) {
    if (!who || !st.actor) return false;
    return who.role === 'host' || who.pid === st.actor || doc.open === true;
  }

  /** A move, asked for by a phone. b = {t, what | n | g, k}; `k`, when
   *  sent, is how many moves that phone had seen - a tap made on a stale
   *  screen is refused rather than played for the next person. Returns the
   *  keys to set. */
  function play(doc, b, who, ctx) {
    b = isObj(b) ? b : {};
    if (!doc.started) throw fail(409, 'The swap hasn’t started yet.');
    var st = state(doc), log = logOf(doc);
    if (st.phase === 'done') throw fail(409, 'The swap is over - every gift has a home.', { code: 'over' });
    if (b.k !== undefined && b.k !== null && intIn(b.k, 0, LIMITS.log, -1) !== st.moves.length) throw fail(409, 'Something just changed - look again.', { code: 'stale' });
    if (!mayPlay(doc, st, who)) throw fail(403, 'It’s ' + nameOf(doc, st.actor) + '’s turn - only their phone or the organizer can tap for them.', { code: 'not-you' });
    if (['open', 'steal', 'swap', 'keep'].indexOf(b.t) < 0) throw fail(400, 'Open a gift, or steal one.');
    var m = { t: b.t, p: st.actor, at: ctx.now, by: line(who && who.name, LIMITS.name) };
    if (b.t === 'open') {
      if (st.remote) { m.n = intIn(b.n, 1, st.n, null); if (m.n === null) throw fail(400, 'Pick one of the wrapped gifts.'); }
      else m.what = cleanWhat(b.what);
    } else if (b.t !== 'keep') {
      if (!isGift(b.g)) throw fail(404, 'That gift isn’t in this swap.');
      m.g = b.g;
    }
    if (log.length >= LIMITS.log) throw fail(409, 'This swap has had all the moves it can hold.');
    step(doc, st, m);
    return { set: { log: log.concat([m]) }, del: [] };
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
      if (seen[key]) throw fail(400, 'There’s already a ' + name + ' in the swap - add an initial so everyone can tell them apart.');
      seen[key] = 1;
      var id = ctx.ids[n];
      if (!isId(id) || own(doc.players || {}, id)) throw fail(500, 'Try again.');
      var p = { name: name, ts: ctx.now + n };
      if (by) p.by = by;
      set['players.' + id] = p; n++;
    });
    if (!n) throw fail(400, 'Type a name.');
    if (have.length + n > LIMITS.players) throw fail(400, LIMITS.players + ' players is the most one swap takes.');
    return { set: set, del: [], ids: Object.keys(set).map(function (k) { return k.slice(8); }) };
  }
  function shuffle(list, rand) {
    var a = list.slice();
    for (var i = a.length - 1; i > 0; i--) { var j = rand(i + 1); if (!Number.isInteger(j) || j < 0 || j > i) throw fail(500, 'Try again.'); var t = a[i]; a[i] = a[j]; a[j] = t; }
    return a;
  }
  function act(doc, a, ctx) {
    if (!isObj(a) || typeof a.t !== 'string') throw fail(400, 'That is not something the organizer can do.');
    var set = {}, del = [], ids = playerIds(doc), c;
    if (a.t === 'details') {
      c = cleanSwap({ title: a.title, note: a.note, where: a.where === undefined ? doc.where : a.where, steals: a.steals === undefined ? doc.steals : a.steals, finale: a.finale === undefined ? doc.finale : a.finale, open: a.open === undefined ? doc.open : a.open, signup: a.signup === undefined ? doc.signup : a.signup });
      if (doc.started && (c.where !== doc.where || c.steals !== maxSteals(doc) || c.finale !== (doc.finale !== false))) throw fail(409, 'The rules are fixed once it has started. Start over to change them.');
      return { set: { title: c.title, note: c.note, where: c.where, steals: c.steals, finale: c.finale, open: c.open, signup: c.signup }, del: del };
    }
    if (a.t === 'addplayers') { c = addPlayers(doc, a.names, ctx); return { set: c.set, del: [] }; }
    if (a.t === 'rename') {
      if (!isId(a.id) || !own(doc.players, a.id)) throw fail(404, 'That player isn’t in the swap any more.');
      var name = cleanPlayer(a.name);
      if (!name) throw fail(400, 'Type a name.');
      if (clash(doc, name, a.id)) throw fail(400, 'There’s already a ' + name + ' in the swap - add an initial so everyone can tell them apart.');
      set['players.' + a.id + '.name'] = name;
      return { set: set, del: del };
    }
    if (a.t === 'delplayer') {
      if (doc.started) throw fail(409, 'The players are fixed once it has started. Start over to change them.');
      if (!isId(a.id) || !own(doc.players, a.id)) throw fail(404, 'That player isn’t in the swap any more.');
      return { set: set, del: ['players.' + a.id, 'gifts.' + a.id] };
    }
    if (a.t === 'wrapfor') {
      // Apart, for someone with no phone: the organizer says what they are
      // giving. (The organizer then knows that one - the page says so.)
      if (doc.where !== 'remote') throw fail(409, 'In one room the gifts are the ones on the table - nobody types them in ahead.');
      if (doc.started) throw fail(409, 'The gifts are fixed once it has started.');
      if (!isId(a.id) || !own(doc.players, a.id)) throw fail(404, 'That player isn’t in the swap any more.');
      set['gifts.' + a.id] = { what: cleanWhat(a.what), ts: ctx.now };
      return { set: set, del: del };
    }
    if (a.t === 'start') {
      if (doc.started) throw fail(409, 'It has already started.');
      if (ids.length < LIMITS.minPlayers) throw fail(400, 'A swap needs at least three players.');
      if (ids.length > LIMITS.players) throw fail(400, LIMITS.players + ' players is the most one swap takes.');
      if (a.seed !== undefined && a.seed !== 'random' && a.seed !== 'listed') throw fail(400, 'Shuffle the order, or keep the order listed.');
      set = { started: ctx.now, order: a.seed === 'listed' ? ids : shuffle(ids, ctx.rand), log: [], wrap: [] };
      if (doc.where === 'remote') {
        var missing = ids.filter(function (id) { return !hasGift(doc, id); });
        if (missing.length) throw fail(400, list(missing.map(function (id) { return nameOf(doc, id); })) + (missing.length === 1 ? ' hasn’t' : ' haven’t') + ' wrapped a gift yet.', { code: 'unwrapped' });
        // The numbers on the gifts are always the server's shuffle: nobody,
        // the organizer included, knows which number is whose.
        set.wrap = shuffle(ids, ctx.rand);
      }
      return { set: set, del: del };
    }
    if (a.t === 'restart') {
      if (!doc.started) throw fail(409, 'It hasn’t started yet.');
      return { set: { started: 0, order: [], wrap: [], log: [] }, del: del };
    }
    if (a.t === 'undo') {
      var log = logOf(doc);
      if (!doc.started || !log.length) throw fail(409, 'There is nothing to take back.');
      return { set: { log: log.slice(0, -1) }, del: del };
    }
    if (a.t === 'kick') {
      if (!isTag(a.tag) || !own(doc.members, a.tag)) throw fail(404, 'That phone isn’t in this swap any more.');
      return { set: set, del: ['members.' + a.tag] };
    }
    throw fail(400, 'That is not something the organizer can do.');
  }

  /* ------------------------------------------------------------------ *
   * What anyone in the swap may do for themselves
   *
   * me(doc, action, who, ctx): who = {role, tag, name, pid}.
   *   claim {pid}   "this is me" (or '' to undo) - so their own phone can
   *                 take their turn and say "you're up"
   *   signup {name} add yourself before it starts
   *   withdraw      take yourself back out, before it starts
   *   wrap {what}   apart: say what you are giving (kept from everyone
   *                 until it is opened)
   * ------------------------------------------------------------------ */

  function claimKey(who) { return who.role === 'host' ? 'host.pid' : 'members.' + who.tag + '.pid'; }
  /** Is another phone already playing as this player? */
  function taken(doc, pid, who) {
    var mem = isObj(doc.members) ? doc.members : {};
    if (who.role !== 'host' && doc.host && doc.host.pid === pid) return true;
    return Object.keys(mem).some(function (t) { return t !== who.tag && isObj(mem[t]) && mem[t].pid === pid; });
  }
  function me(doc, a, who, ctx) {
    if (!isObj(a) || typeof a.t !== 'string' || !who) throw fail(400, 'That is not something you can do here.');
    var set = {}, del = [];
    if (a.t === 'claim') {
      if (a.pid === '' || a.pid === null || a.pid === undefined) return { set: set, del: [claimKey(who)] };
      if (!isId(a.pid) || !own(doc.players, a.pid)) throw fail(404, 'That player isn’t in the swap any more.');
      // A name is a seat here (it takes turns), so one phone to a name.
      if (taken(doc, a.pid, who)) throw fail(409, 'Another phone is already playing as ' + nameOf(doc, a.pid) + '. Ask the organizer if that is wrong.', { code: 'taken' });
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
      return { set: set, del: ['players.' + who.pid, 'gifts.' + who.pid, claimKey(who)] };
    }
    if (a.t === 'wrap') {
      if (doc.where !== 'remote') throw fail(409, 'In one room the gifts are the ones on the table - nobody types them in ahead.');
      if (doc.started) throw fail(409, 'The gifts are fixed once it has started.');
      if (!who.pid || !own(doc.players, who.pid)) throw fail(409, 'Add yourself to the swap first.');
      set['gifts.' + who.pid] = { what: cleanWhat(a.what), ts: ctx.now };
      return { set: set, del: del };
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
   * view is shaped like the document, so the page runs the same `state`
   * on it - but it NEVER carries a key hash, an account tag, or another
   * phone's tag (the organizer alone gets the phones' tags, to remove
   * one), and apart it NEVER carries what is inside a gift nobody has
   * opened, nor which number is whose: `gifts` and `wrap` stay on the
   * server. A phone gets `wrapped` (who has wrapped one), its own gift
   * and its own number, what each OPENED gift is (on the move that opened
   * it) - and, only once the swap is over, who brought what.
   * ------------------------------------------------------------------ */

  function view(doc, who) {
    var host = who.role === 'host';
    var players = {};
    playerIds(doc).forEach(function (id) { var p = doc.players[id]; players[id] = { name: str(p.name), ts: p.ts || 0 }; if (p.by && p.by === who.tag) players[id].mine = true; });
    var mem = isObj(doc.members) ? doc.members : {};
    var tags = Object.keys(mem).filter(function (t) { return isObj(mem[t]); });
    var pid = host ? (doc.host && doc.host.pid) : who.pid;
    pid = pid && own(players, pid) ? pid : '';
    var remote = doc.where === 'remote';
    var st = state(doc);
    var log = st.moves.map(function (m) {
      var o = { t: m.t, p: m.p, at: m.at, by: m.by };
      if (m.t === 'open') { o.what = m.what; if (remote) o.n = m.n; } else if (m.t !== 'keep') o.g = m.g;
      return o;
    });
    var v = {
      id: doc.id, code: doc.code, title: str(doc.title), note: str(doc.note), where: remote ? 'remote' : 'room', steals: maxSteals(doc), finale: doc.finale !== false,
      open: doc.open === true, signup: doc.signup !== false, started: Number(doc.started) || 0, v: doc.v || 0, t: 'v' + (doc.v || 0),
      role: host ? 'host' : 'member', hostName: str(doc.host && doc.host.name),
      you: { name: host ? str(doc.host && doc.host.name) : str(who.name), pid: pid },
      players: players, order: (Array.isArray(doc.order) ? doc.order : []).filter(function (id) { return own(players, id); }), log: log, phones: tags.length,
    };
    if (remote) {
      v.wrapped = {};
      Object.keys(players).forEach(function (id) { if (hasGift(doc, id)) v.wrapped[id] = 1; });
      if (pid && isObj(doc.gifts) && isObj(doc.gifts[pid])) v.you.what = line(doc.gifts[pid].what, LIMITS.what);
      if (pid && st.wrap && st.wrap.indexOf(pid) >= 0) v.you.n = st.wrap.indexOf(pid) + 1;
      if (st.phase === 'done' && st.wrap) v.wrap = st.wrap.slice();
    }
    if (host) v.members = tags.sort(function (a, b) { return (mem[a].ts || 0) - (mem[b].ts || 0) || (a < b ? -1 : 1); }).map(function (t) { return { tag: t, name: str(mem[t].name), pid: own(players, mem[t].pid) ? mem[t].pid : '' }; });
    return v;
  }

  /* ------------------------------------------------------------------ *
   * The words
   * ------------------------------------------------------------------ */

  function joinLink(base, code) { return base + '#join=' + code; }
  function whereName(w) { return w === 'remote' ? 'Apart' : 'In one room'; }
  function list(names) { return names.length < 2 ? names.join('') : names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1]; }
  function times(n) { return n === 1 ? 'once' : n === 2 ? 'twice' : n + ' times'; }
  /** "Stolen once - 2 more and it locks" / "Locked" / "Not stolen yet" */
  function giftLine(g, max) {
    if (g.locked) return 'Locked - stolen ' + times(g.steals);
    if (!g.steals) return 'Not stolen yet';
    var left = max - g.steals;
    return 'Stolen ' + times(g.steals) + ' - ' + (left === 1 ? 'once more and it locks' : left + ' more and it locks');
  }
  /** A gift's name inside a sentence: "A waffle iron" reads "a waffle
   *  iron" after a verb, and "waffle iron" after "your". */
  function inline(what) { return str(what).replace(/^(An?|The|Some) (?=\S)/, function (a) { return a.toLowerCase(); }); }
  function bare(what) { return str(what).replace(/^(an?|the|some) (?=\S)/i, ''); }
  /** "Maya opened fuzzy socks" / "Leo stole a waffle iron from Maya" */
  function moveLine(doc, st, m) {
    var g = m.g && own(st.byId, m.g) ? st.byId[m.g] : null, what = inline(g ? g.what : 'a gift'), P = nameOf(doc, m.p);
    if (m.t === 'open') return P + ' opened ' + inline(m.what || what);
    if (m.t === 'steal') return P + ' stole ' + what + ' from ' + nameOf(doc, m.from);
    if (m.t === 'swap') return P + ' traded ' + (own(st.byId, m.gave) ? inline(st.byId[m.gave].what) : 'theirs') + ' for ' + nameOf(doc, m.from) + '’s ' + bare(what);
    return P + ' kept ' + what;
  }
  /** How big the job is, before it starts. */
  function sizeLine(n, where) {
    if (n < LIMITS.minPlayers) return n === 0 ? 'No players yet.' : plural(n, 'player') + ' so far - it takes three.';
    return plural(n, 'player') + ', ' + plural(n, 'gift') + (where === 'remote' ? ' - everyone wraps one here first.' : ' - one from each, in the pile.');
  }
  /** The rules of THIS swap, one to a line. */
  function rules(doc) {
    var max = maxSteals(doc);
    return [
      'On your turn: open a wrapped gift, or steal one someone already opened.',
      'Stolen from? You go straight away - open one, or steal a different gift.',
      'A gift can’t be stolen back in the same turn.',
      'A gift stolen ' + times(max) + ' is locked: it stays where it is.',
      doc.finale !== false ? 'At the end the first player, who never had anything to steal, may trade for any gift that isn’t locked.' : 'It ends when the last gift is opened.',
    ];
  }
  /** The gift that changed hands most (2+ steals), or null. */
  function hottest(st) {
    var top = null;
    st.gifts.forEach(function (g) { if (g.steals >= 2 && (!top || g.steals > top.steals)) top = g; });
    return top;
  }
  /** The lines to send when it is over. */
  function summary(doc, base) {
    var st = state(doc);
    if (st.phase !== 'done') return doc.title + ' - follow it live: ' + joinLink(base, doc.code);
    var hot = hottest(st);
    var head = '🐘 ' + doc.title + ' is a wrap - ' + plural(st.n, 'gift') + ', ' + plural(st.steals, 'steal') + '.' + (hot ? ' Most fought over: ' + inline(hot.what) + ' (stolen ' + times(hot.steals) + ').' : '');
    return head + '\n' + st.order.map(function (id) { return nameOf(doc, id) + ': ' + (own(st.held, id) ? st.byId[st.held[id]].what : '-'); }).join('\n');
  }
  function invite(doc, base) {
    return doc.title + (doc.note ? ' (' + doc.note + ')' : '') + ' - ' + (doc.started ? 'follow the swap live' : doc.where === 'remote' ? 'add yourself and wrap your gift' : 'you’re in') + ': ' + joinLink(base, doc.code);
  }

  return {
    LIMITS: LIMITS, HOST_ONLY: HOST_ONLY, WHERES: WHERES, CODE_ALPHABET: CODE_ALPHABET, CODE_LEN: CODE_LEN,
    fail: fail, own: own, isObj: isObj, clone: clone, str: str, line: line, esc: esc, norm: norm, cleanName: cleanName, cleanPlayer: cleanPlayer, refuse: refuse, field: field, plural: plural, initials: initials,
    newId: newId, isId: isId, normalizeCode: normalizeCode, isCode: isCode, formatCode: formatCode, isGid: isGid, isTag: isTag, isGift: isGift, intIn: intIn,
    cleanSwap: cleanSwap, cleanWhat: cleanWhat, playerIds: playerIds, nameOf: nameOf, clash: clash, expired: expired, hasGift: hasGift,
    cleanMove: cleanMove, logOf: logOf, maxSteals: maxSteals, state: state, step: step, stealable: stealable, nextFor: nextFor, mayPlay: mayPlay, play: play,
    shuffle: shuffle, act: act, me: me, patch: patch, view: view,
    joinLink: joinLink, whereName: whereName, list: list, times: times, giftLine: giftLine, inline: inline, bare: bare, moveLine: moveLine, sizeLine: sizeLine, rules: rules, hottest: hottest, summary: summary, invite: invite,
  };
});
