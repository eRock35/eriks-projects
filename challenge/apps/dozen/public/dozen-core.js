/* Dozen - the rules, in one file, run three times: in the page
 * (window.DozenCore), on the server and in the tests (require).
 *
 * A SWAP is one cookie swap: the bakers, what each is baking, what is in
 * it, the recipe, and - on the day - who baked the best one.
 *
 * What is decided here: what a swap and a baker may hold; every change
 * (one door, `act`); HOW MANY TO BAKE (`plan`); who is baking the same
 * thing; the votes and who won; what each side is shown (`view`); and the
 * words.
 *
 * NO CLOCK AND NO DICE: "now", every new id and every link key are handed
 * in (tested), so the same input gives the same answer in the page and on
 * the server.
 *
 * NOTHING ABOUT A PERSON BUT A FIRST NAME AND A COOKIE: every text field
 * passes `refuse` (no email address, no link, no phone number, no markup).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.DozenCore = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var LIMITS = {
    name: 20,        // a baker's first name
    title: 60,       // "Maple Street cookie swap"
    note: 120,       // the swap's note: "At Priya's, 2 o'clock. Bring a tin."
    cookie: 40,      // "Brown butter snickerdoodles"
    bnote: 80,       // a baker's note on theirs: "Chewy. Made with almond flour."
    recipe: 2000,    // the recipe, as typed
    recipeLines: 60,
    bakers: 30,      // bakers in one swap (refused, never cut)
    each: 12,        // the most of each kind a baker may take home
    extra: 24,       // the most on the tasting plate, per kind
    keepDays: 400,   // kept this long after its last change - the recipes are still here next December
  };

  // What a cookie CONTAINS. The baker's word, never a guarantee - the page
  // says so wherever these are shown.
  var ALLERGENS = [['nuts', 'Tree nuts'], ['peanuts', 'Peanuts'], ['gluten', 'Gluten'], ['dairy', 'Dairy'], ['egg', 'Egg'], ['soy', 'Soy'], ['sesame', 'Sesame']];
  var CATS = [['taste', 'Tastiest'], ['looks', 'Best looking'], ['bold', 'Most creative']];
  var PHASES = ['plan', 'vote', 'done'];
  var HOST_ONLY = ['details', 'relink', 'lock', 'phase', 'add', 'del'];
  var CAUTION = 'What is in each cookie is the baker’s own word, from a home kitchen - not a guarantee. If an allergy is serious, ask the baker.';

  function fail(status, message, extra) {
    var e = new Error(message);
    e.status = status; e.expose = true;
    if (extra) for (var k in extra) if (Object.prototype.hasOwnProperty.call(extra, k)) e[k] = extra[k];
    return e;
  }
  function own(o, k) { return Boolean(o) && typeof o === 'object' && Object.prototype.hasOwnProperty.call(o, k); }
  function isObj(v) { return Boolean(v) && typeof v === 'object' && !Array.isArray(v); }
  function clone(v) { return v === undefined ? v : JSON.parse(JSON.stringify(v)); }
  function pairOf(list, k) { for (var i = 0; i < list.length; i++) if (list[i][0] === k) return list[i]; return null; }

  /* ------------------------------------------------------------------ *
   * Text and numbers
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
  /** Two cookie names that are the same cookie: "Snickerdoodles", "the
   *  snickerdoodle", "snicker-doodles!" */
  function cookieKey(v) {
    return norm(v).split(' ').filter(function (w) { return w && w !== 'the' && w !== 'a' && w !== 'my' && w !== 'cookies' && w !== 'cookie'; })
      .map(function (w) { return w.length > 3 && /s$/.test(w) && !/ss$/.test(w) ? w.slice(0, -1) : w; }).join('');
  }
  /** Why a piece of free text is not kept - or ''. Dozen keeps a first
   *  name and a cookie, and this is where that is held. */
  function refuse(v, recipe) {
    var s = str(v);
    if (/[@＠﹫]/.test(s)) return 'No email addresses, please - Dozen keeps first names and cookies, nothing else.';
    if (/[a-z][a-z0-9+.-]*:\/\/|\bwww\./i.test(s)) return 'No links, please' + (recipe ? ' - type the recipe out.' : '.');
    // A recipe is full of numbers ("makes 24. 350. 10-12 minutes"), so
    // there only the shape of a phone number is refused.
    if (recipe ? /\p{Nd}{9,}|\(?\p{Nd}{3}\)?[\s.-]\p{Nd}{3}[\s.-]\p{Nd}{4}\b/u.test(s) : /\p{Nd}(?:[\s.\-()]*\p{Nd}){6}/u.test(s)) return 'No phone numbers or long numbers, please.';
    if (/[<>]/.test(s)) return 'No markup, please.';
    return '';
  }
  /** A text field: refused with a reason, or cleaned to `max`. */
  function field(v, max, label) {
    var why = refuse(v);
    if (why) throw fail(400, (label ? label + ': ' : '') + why);
    return line(v, max);
  }
  /** Several lines (a recipe): each cleaned like a line, blank runs
   *  squeezed to one, refused with a reason or cut to `max`. */
  function block(v, max, maxLines, label) {
    var raw = str(v).slice(0, max * 8), why = refuse(raw, true);
    if (why) throw fail(400, (label ? label + ': ' : '') + why);
    var out = [], blank = true;
    raw.split(/\r\n|\r|\n/).forEach(function (l) {
      var c = line(l, 200);
      if (!c) { if (!blank) out.push(''); blank = true; return; }
      out.push(c); blank = false;
    });
    while (out.length && !out[out.length - 1]) out.pop();
    if (out.length > maxLines) throw fail(400, (label ? label + ': ' : '') + maxLines + ' lines at most.');
    var s = out.join('\n');
    if (Array.from(s).length > max) throw fail(400, (label ? label + ': ' : '') + max.toLocaleString('en-US') + ' characters at most.');
    return s;
  }
  function nameLike(v, max) {
    var s = line(v, max * 2).replace(/[^\p{L}\p{M}\p{Nd}' ’.&-]/gu, ' ').replace(/\s+/g, ' ').replace(/^[ '.’&-]+|[ '’&-]+$/g, '').trim();
    s = Array.from(s).slice(0, max).join('').trim();
    return /\p{L}/u.test(s) ? s : '';
  }
  /** A first name. */
  function cleanName(v) { return refuse(v) ? '' : nameLike(str(v).replace(/\p{Nd}/gu, ' '), LIMITS.name); }
  /** A whole number from `min` to `max` - or a refusal. */
  function count(v, min, max, label, dflt) {
    if (v === undefined || v === null || v === '') return dflt;
    var n = typeof v === 'number' ? v : (typeof v === 'string' && /^\s*\d{1,3}\s*$/.test(v) ? Number(v) : NaN);
    if (!Number.isInteger(n) || n < min || n > max) throw fail(400, label + ': a whole number from ' + min + ' to ' + max + ', please.');
    return n;
  }
  function plural(n, one, many) { return n + ' ' + (n === 1 ? one : (many || one + 's')); }
  function listOf(a, max) {
    a = a.slice(); max = max || 6;
    if (a.length > max) { var more = a.length - (max - 1); a = a.slice(0, max - 1); a.push(more + ' more'); }
    return a.length <= 1 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1];
  }
  /** 54 -> "4½ dozen", 48 -> "4 dozen", 50 -> "4 dozen and 2", 9 -> "9". */
  function dozens(n) {
    n = Number(n) || 0;
    var d = Math.floor(n / 12), r = n % 12;
    if (!d) return String(n);
    if (!r) return d + ' dozen';
    if (r === 6) return d + '½ dozen';
    return d + ' dozen and ' + r;
  }

  /* ------------------------------------------------------------------ *
   * Ids, dates and the link
   * ------------------------------------------------------------------ */

  var ID_CHARS = 'abcdefghijkmnpqrstuvwxyz23456789';
  function newId(rand, n, prefix) { var s = prefix || ''; for (var i = 0; i < (n || 8); i++) s += ID_CHARS[rand(ID_CHARS.length)]; return s; }
  function isSwapId(v) { return typeof v === 'string' && /^[A-Za-z0-9_-]{16}$/.test(v); }
  function isBid(v) { return typeof v === 'string' && /^b[a-z0-9]{8}$/.test(v); }
  function isKey(v) { return typeof v === 'string' && /^[A-Za-z0-9_-]{22}$/.test(v); }
  /** The bakers' link. Everything after the # stays in the browser. */
  function joinLink(here, id, k) { return here + '#join=' + id + '.' + k; }
  function parseJoin(hash) {
    var m = /^#?join=([A-Za-z0-9_-]{16})\.([A-Za-z0-9_-]{22})$/.exec(str(hash));
    return m ? { id: m[1], k: m[2] } : null;
  }
  /** A real calendar day, 'YYYY-MM-DD' - or ''. */
  function cleanDay(v) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(str(v));
    if (!m) return '';
    var t = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    var d = new Date(t);
    return d.getUTCFullYear() === Number(m[1]) && d.getUTCMonth() === Number(m[2]) - 1 && d.getUTCDate() === Number(m[3]) && Number(m[1]) >= 2020 && Number(m[1]) <= 2100 ? m[0] : '';
  }
  var MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  var WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  function dayWords(day) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(str(day)); if (!m) return '';
    return WEEKDAYS[new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))).getUTCDay()] + ', ' + MONTHS[Number(m[2]) - 1] + ' ' + Number(m[3]);
  }
  /** Whole days from the day `nowMs` falls on (UTC) to `day`. */
  function daysTo(day, nowMs) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(str(day)); if (!m) return null;
    var n = new Date(nowMs);
    return Math.round((Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) - Date.UTC(n.getUTCFullYear(), n.getUTCMonth(), n.getUTCDate())) / 86400000);
  }
  function daysText(day, nowMs) {
    var d = cleanDay(day) ? daysTo(day, nowMs) : null;
    if (d === null) return '';
    if (d > 1) return dayWords(day) + ' - ' + d + ' days to go';
    if (d === 1) return dayWords(day) + ' - tomorrow';
    if (d === 0) return 'Today';
    return dayWords(day);
  }
  function expired(doc, nowMs) {
    var at = Date.parse(doc && doc.updatedAt);
    return !isFinite(at) || nowMs - at > LIMITS.keepDays * 86400000;
  }

  /* ------------------------------------------------------------------ *
   * What a swap and a baker may hold
   * ------------------------------------------------------------------ */

  function defaultTitle(name) { return name ? name + '’s cookie swap' : 'Cookie swap'; }
  /** The details: {title, day, note, each, extra, dupes}. */
  function cleanSwap(b, hostName) {
    b = isObj(b) ? b : {};
    var title = field(b.title, LIMITS.title, 'The name') || defaultTitle(hostName);
    var day = b.day === undefined || b.day === '' || b.day === null ? '' : cleanDay(b.day);
    if (b.day && !day) throw fail(400, 'The day: pick a real date.');
    return {
      title: title, day: day, note: field(b.note, LIMITS.note, 'The note'),
      each: count(b.each, 1, LIMITS.each, 'How many of each kind everyone takes home', 6),
      extra: count(b.extra, 0, LIMITS.extra, 'The tasting plate', 6),
      dupes: b.dupes ? 1 : 0,
    };
  }
  /** What one baker says about theirs: {name, cookie, al, note, recipe}. */
  function cleanBake(b) {
    b = isObj(b) ? b : {};
    var name = cleanName(b.name);
    if (!name) throw fail(400, refuse(b.name) ? 'The name: ' + refuse(b.name) : 'Type a first name.');
    var al = [], seen = {};
    (Array.isArray(b.al) ? b.al : []).forEach(function (k) { k = str(k); if (pairOf(ALLERGENS, k) && !seen[k]) { seen[k] = 1; al.push(k); } });
    al.sort(function (x, y) { return ALLERGENS.indexOf(pairOf(ALLERGENS, x)) - ALLERGENS.indexOf(pairOf(ALLERGENS, y)); });
    var cookie = field(b.cookie, LIMITS.cookie, 'The cookie');
    var recipe = block(b.recipe, LIMITS.recipe, LIMITS.recipeLines, 'The recipe');
    var note = field(b.note, LIMITS.bnote, 'The note');
    if (!cookie && (al.length || recipe || note)) throw fail(400, 'Name the cookie first.');
    return { name: name, cookie: cookie, al: al, note: note, recipe: recipe };
  }
  function bakerIds(doc) {
    var b = isObj(doc.bakers) ? doc.bakers : {};
    return Object.keys(b).filter(function (id) { return isBid(id) && isObj(b[id]); }).sort(function (x, y) { return (Number(b[x].o) || 0) - (Number(b[y].o) || 0) || (x < y ? -1 : 1); });
  }
  function phaseOf(doc) { return PHASES.indexOf(doc && doc.phase) >= 0 ? doc.phase : 'plan'; }
  function lockN(doc) { var n = isObj(doc && doc.lock) ? Number(doc.lock.n) : 0; return Number.isInteger(n) && n >= 2 ? n : 0; }

  /* ------------------------------------------------------------------ *
   * How many to bake
   *
   * Everyone takes home `each` of every kind but their own, and every
   * kind leaves `extra` on the plate for tasting:
   *
   *     bake = each × (bakers − 1) + extra
   *
   * The number moves as bakers join and drop out - until the host LOCKS
   * it (so nobody has to bake again). After that the batch is sized for
   * the bakers there were at the lock; if someone drops out or is added,
   * what everyone takes is shared out again from the same batch and what
   * is left over goes to the plate.
   *
   * Nothing derived is stored: this is worked out on every read.
   * ------------------------------------------------------------------ */

  function plan(doc) {
    var ids = bakerIds(doc), rows = [], each = Number(doc.each) || 6, extra = Number(doc.extra) || 0, groups = {};
    ids.forEach(function (bid) {
      var b = doc.bakers[bid];
      var row = {
        bid: bid, name: str(b.name) || 'Someone', cookie: str(b.cookie), al: (Array.isArray(b.al) ? b.al : []).filter(function (k) { return pairOf(ALLERGENS, k); }),
        note: str(b.note), recipe: str(b.recipe), out: Boolean(b.out), baked: Boolean(b.baked), host: Boolean(b.h), managed: Boolean(b.m), dup: [],
      };
      rows.push(row);
      if (!row.out && row.cookie) { var k = cookieKey(row.cookie); if (k) (groups[k] = groups[k] || []).push(row); }
    });
    Object.keys(groups).forEach(function (k) { if (groups[k].length > 1) groups[k].forEach(function (r) { r.dup = groups[k].filter(function (x) { return x !== r; }).map(function (x) { return x.name; }); }); });
    var active = rows.filter(function (r) { return !r.out; }), n = active.length, locked = lockN(doc), sized = locked || n;
    var bake = sized >= 2 ? each * (sized - 1) + extra : 0;
    var take = n >= 2 ? (locked ? Math.min(LIMITS.each * 2, Math.floor((bake - Math.min(extra, bake)) / (n - 1))) : each) : 0;
    var plate = n >= 2 ? bake - take * (n - 1) : 0;
    var kinds = active.filter(function (r) { return r.cookie; });
    var free = {};
    ALLERGENS.forEach(function (a) { free[a[0]] = kinds.filter(function (r) { return r.al.indexOf(a[0]) < 0; }).length; });
    return {
      rows: rows, active: active, n: n, out: rows.length - n, each: each, extra: extra, locked: locked,
      ready: n >= 2, bake: bake, take: take, plate: plate, home: take * Math.max(0, n - 1), table: bake * n,
      kinds: kinds, missing: active.filter(function (r) { return !r.cookie; }), nBaked: active.filter(function (r) { return r.baked; }).length,
      nRecipes: kinds.filter(function (r) { return r.recipe; }).length, dupes: active.filter(function (r) { return r.dup.length; }).length, free: free,
    };
  }
  /** What to say to one baker. */
  function bakeText(p) {
    if (!p.ready) return 'The number to bake appears once a second baker joins.';
    return 'Bake ' + p.bake + ' - ' + (p.bake >= 12 ? dozens(p.bake) + ': ' : '') + p.take + ' for each of the other ' + plural(p.n - 1, 'baker') + (p.plate > 0 ? ', and ' + p.plate + ' for the tasting plate' : '') + '.';
  }
  function homeText(p) {
    if (!p.ready) return '';
    return 'Everyone goes home with ' + p.home + ' cookies - ' + p.take + ' each of ' + plural(p.n - 1, 'kind') + '. Bring a tin that holds them.';
  }

  /* ------------------------------------------------------------------ *
   * The votes
   *
   * votes: {<voter bid>: {<category>: <baker bid>}}. One pick a category
   * for each baker with a phone of their own, never for their own cookie.
   * Counted here; who voted for whom is never sent to anyone.
   * ------------------------------------------------------------------ */

  function tally(doc) {
    var p = plan(doc), can = {}, out = {}, voters = 0, v = isObj(doc.votes) ? doc.votes : {};
    p.kinds.forEach(function (r) { can[r.bid] = r; });
    CATS.forEach(function (c) { out[c[0]] = {}; });
    Object.keys(v).forEach(function (voter) {
      if (!isBid(voter) || !own(doc.bakers, voter) || !isObj(v[voter])) return;
      var any = false;
      CATS.forEach(function (c) {
        var to = v[voter][c[0]];
        if (!isBid(to) || !own(can, to) || to === voter) return;
        out[c[0]][to] = (out[c[0]][to] || 0) + 1; any = true;
      });
      if (any) voters++;
    });
    var winners = {};
    CATS.forEach(function (c) {
      var t = out[c[0]], best = 0;
      Object.keys(t).forEach(function (bid) { if (t[bid] > best) best = t[bid]; });
      winners[c[0]] = best ? p.kinds.filter(function (r) { return t[r.bid] === best; }).map(function (r) { return { bid: r.bid, name: r.name, cookie: r.cookie, n: best }; }) : [];
    });
    return { counts: out, voters: voters, winners: winners };
  }
  function winnerText(cat, w) {
    var label = pairOf(CATS, cat)[1];
    if (!w.length) return label + ': no votes.';
    return label + ': ' + listOf(w.map(function (x) { return x.name + '’s ' + x.cookie; })) + (w.length > 1 ? ' - a tie' : '') + ' (' + plural(w[0].n, 'vote') + ').';
  }

  /* ------------------------------------------------------------------ *
   * In words: the swap, the recipes
   * ------------------------------------------------------------------ */

  function allergenText(al) { return al && al.length ? 'Contains ' + listOf(al.map(function (k) { return pairOf(ALLERGENS, k)[1].toLowerCase(); }), 8) : ''; }
  function swapText(doc, nowMs) {
    var p = plan(doc), out = [str(doc.title)], when = cleanDay(doc.day) ? dayWords(doc.day) : '';
    if (when) out.push(when);
    if (doc.note) out.push(str(doc.note));
    out.push('');
    p.active.forEach(function (r) { out.push(r.name + ' - ' + (r.cookie || 'still deciding') + (r.al.length ? ' (' + allergenText(r.al).toLowerCase() + ')' : '')); });
    out.push('');
    out.push(bakeText(p));
    if (p.ready) out.push(homeText(p));
    return out.join('\n');
  }
  function recipesText(doc) {
    var p = plan(doc), out = [str(doc.title) + ' - the recipes', ''];
    p.kinds.forEach(function (r) {
      out.push(r.cookie + ' - ' + r.name);
      if (r.al.length) out.push(allergenText(r.al) + '.');
      out.push(r.recipe || '(no recipe added yet)');
      out.push('');
    });
    return out.join('\n').trim();
  }

  /* ------------------------------------------------------------------ *
   * One door: every change to a swap
   *
   * act(doc, action, ctx) -> {set: {<dotted key>: value}, del: [<dotted key>]}
   * ctx: {now, ids: [...], keys: [...], role, me, kh}. Nothing here reads
   * a clock or rolls a die. `role` is 'host' or 'guest'; `me` is the
   * asker's own baker id ('' before they join); `kh` is what the server
   * knows the asker's browser by (stored on the row they join as).
   * ------------------------------------------------------------------ */

  function need(doc, bid) {
    if (!isBid(bid) || !own(doc.bakers, bid) || !isObj(doc.bakers[bid])) throw fail(404, 'They are not in the swap any more.');
    return doc.bakers[bid];
  }
  function mayEdit(ctx, bid) {
    if (ctx.role !== 'host' && ctx.me !== bid) throw fail(403, 'That is someone else’s cookie - only they or the host can change it.');
  }
  function nextOrder(doc) { return bakerIds(doc).reduce(function (m, id) { return Math.max(m, Number(doc.bakers[id].o) || 0); }, 0) + 1; }
  function freshBid(doc, ctx) {
    var bid = 'b' + str(ctx.ids && ctx.ids[0]).slice(1);
    if (!isBid(bid) || own(doc.bakers, bid)) throw fail(500, 'Try again.');
    if (bakerIds(doc).length >= LIMITS.bakers) throw fail(400, 'A swap holds ' + LIMITS.bakers + ' bakers at most.');
    return bid;
  }
  /** Is someone else (still in) already baking this? -> their name, or ''. */
  function clash(doc, bid, cookie) {
    var k = cookieKey(cookie), hit = '';
    if (!k) return '';
    bakerIds(doc).forEach(function (id) { var b = doc.bakers[id]; if (id !== bid && !b.out && b.cookie && cookieKey(b.cookie) === k) hit = hit || str(b.name); });
    return hit;
  }
  function putBake(doc, set, del, bid, e, was) {
    var key = 'bakers.' + bid + '.';
    if (e.cookie && !doc.dupes) {
      var who = clash(doc, bid, e.cookie);
      if (who) throw fail(409, who + ' is already baking ' + e.cookie.toLowerCase() + ' - a swap wants one of each. Pick another?', { code: 'dupe' });
    }
    set[key + 'name'] = e.name;
    ['cookie', 'note', 'recipe'].forEach(function (f) { if (e[f]) set[key + f] = e[f]; else if (was && was[f] !== undefined) del.push(key + f); });
    if (e.al.length) set[key + 'al'] = e.al; else if (was && was.al !== undefined) del.push(key + 'al');
  }
  function act(doc, a, ctx) {
    a = isObj(a) ? a : {};
    ctx = ctx || {};
    var t = str(a.t), set = {}, del = [], b, bid;
    if (HOST_ONLY.indexOf(t) >= 0 && ctx.role !== 'host') throw fail(403, 'Only the host can do that.');
    switch (t) {
      case 'details': {
        var d = cleanSwap(a, str(doc.host && doc.host.name));
        set.title = d.title; set.day = d.day; set.note = d.note; set.dupes = d.dupes;
        if (lockN(doc) && (d.each !== Number(doc.each) || d.extra !== Number(doc.extra))) throw fail(409, 'The numbers are locked - unlock them to change how many everyone takes.');
        set.each = d.each; set.extra = d.extra;
        break;
      }
      case 'relink': {
        if (!isKey(ctx.keys && ctx.keys[0])) throw fail(500, 'Try again.');
        set.share = ctx.keys[0];
        break;
      }
      case 'lock': {
        if (a.on) {
          var n = plan(doc).n;
          if (n < 2) throw fail(400, 'A swap needs two bakers before there is a number to lock.');
          if (!lockN(doc)) set.lock = { n: n, at: ctx.now };
        } else if (doc.lock !== undefined) del.push('lock');
        break;
      }
      case 'phase': {
        var to = str(a.to);
        if (PHASES.indexOf(to) < 0) throw fail(400, 'Dozen does not know that step.');
        if (to !== 'plan' && plan(doc).kinds.length < 2) throw fail(400, 'Voting needs at least two cookies on the table.');
        if (to === 'done' && phaseOf(doc) === 'plan') throw fail(400, 'Open the voting first.');
        if (to !== phaseOf(doc)) set.phase = to;
        break;
      }
      case 'join': {
        // Whoever opened the link, once: this browser becomes a baker.
        if (ctx.me) throw fail(409, 'You are in this swap already.');
        if (ctx.role !== 'host' && lockN(doc)) throw fail(409, 'The baking numbers are locked - ask ' + (str(doc.host && doc.host.name) || 'the host') + ' to add you.', { code: 'locked' });
        if (!ctx.kh) throw fail(500, 'Try again.');
        bid = freshBid(doc, ctx);
        var j = cleanBake(a), row = { o: nextOrder(doc), kh: str(ctx.kh) };
        if (ctx.role === 'host') row.h = 1;
        set['bakers.' + bid] = row;
        putBake(doc, set, del, bid, j, null);
        // A whole row is one key: fold the fields into it.
        Object.keys(set).forEach(function (k) { if (k.indexOf('bakers.' + bid + '.') === 0) { row[k.split('.')[2]] = set[k]; delete set[k]; } });
        break;
      }
      case 'add': {
        // The host adds someone who has no phone of their own in this.
        bid = freshBid(doc, ctx);
        var e = cleanBake(a), r2 = { o: nextOrder(doc), m: 1 };
        set['bakers.' + bid] = r2;
        putBake(doc, set, del, bid, e, null);
        Object.keys(set).forEach(function (k) { if (k.indexOf('bakers.' + bid + '.') === 0) { r2[k.split('.')[2]] = set[k]; delete set[k]; } });
        break;
      }
      case 'edit': {
        b = need(doc, a.bid); mayEdit(ctx, a.bid);
        putBake(doc, set, del, a.bid, cleanBake(a), b);
        break;
      }
      case 'out': {
        b = need(doc, a.bid); mayEdit(ctx, a.bid);
        if (a.on) { if (!b.out) set['bakers.' + a.bid + '.out'] = 1; }
        else if (b.out !== undefined) {
          if (b.cookie && !doc.dupes) { var w = clash(doc, a.bid, b.cookie); if (w) throw fail(409, w + ' is baking ' + str(b.cookie).toLowerCase() + ' now - pick another cookie first.', { code: 'dupe' }); }
          del.push('bakers.' + a.bid + '.out');
        }
        break;
      }
      case 'baked': {
        b = need(doc, a.bid); mayEdit(ctx, a.bid);
        if (a.on) {
          if (!b.cookie) throw fail(400, 'Name the cookie first.');
          if (!b.baked) set['bakers.' + a.bid + '.baked'] = ctx.now;
        } else if (b.baked !== undefined) del.push('bakers.' + a.bid + '.baked');
        break;
      }
      case 'del': {
        b = need(doc, a.bid);
        if (b.h) throw fail(400, 'The host stays - delete the swap instead, under More.');
        del.push('bakers.' + a.bid);
        if (isObj(doc.votes) && own(doc.votes, a.bid)) del.push('votes.' + a.bid);
        break;
      }
      case 'vote': {
        if (phaseOf(doc) !== 'vote') throw fail(409, phaseOf(doc) === 'done' ? 'The voting has closed.' : 'The voting has not opened yet.');
        if (!ctx.me || !own(doc.bakers, ctx.me)) throw fail(403, 'Join the swap to vote.');
        var cat = str(a.cat);
        if (!pairOf(CATS, cat)) throw fail(400, 'Dozen does not know that prize.');
        var mine = isObj(doc.votes) && isObj(doc.votes[ctx.me]) ? doc.votes[ctx.me] : {};
        if (a.bid === '' || a.bid === null || a.bid === undefined) { if (mine[cat] !== undefined) del.push('votes.' + ctx.me + '.' + cat); break; }
        b = need(doc, a.bid);
        if (a.bid === ctx.me) throw fail(400, 'Not your own - pick someone else’s.');
        if (b.out || !b.cookie) throw fail(400, 'That one is not on the table.');
        if (mine[cat] !== a.bid) set['votes.' + ctx.me + '.' + cat] = a.bid;
        break;
      }
      default:
        throw fail(400, 'Dozen does not know how to do that.');
    }
    return { set: set, del: del };
  }
  /** A change, applied: a copy of the swap with it made. */
  function patch(doc, change) {
    var next = clone(doc);
    Object.keys(change.set || {}).forEach(function (k) { var p = k.split('.'), at = next; for (var i = 0; i < p.length - 1; i++) { if (!isObj(at[p[i]])) at[p[i]] = {}; at = at[p[i]]; } at[p[p.length - 1]] = clone(change.set[k]); });
    (change.del || []).forEach(function (k) { var p = k.split('.'), at = next; for (var i = 0; i < p.length - 1; i++) { if (!isObj(at[p[i]])) return; at = at[p[i]]; } delete at[p[p.length - 1]]; });
    return next;
  }

  /* ------------------------------------------------------------------ *
   * What each side is shown
   *
   * view(doc, role, me): the host and every baker see the whole swap -
   * who is baking what, what is in it, the recipes. Nobody is ever sent a
   * key hash or an account tag; only the host is sent the link key (to
   * show the link again); a browser is sent ITS OWN votes and nobody
   * else's, and the counts only once the host has revealed the winners.
   * ------------------------------------------------------------------ */

  function view(doc, role, me) {
    var host = role === 'host';
    me = isBid(me) && own(doc.bakers, me) ? me : '';
    var v = {
      id: doc.id, role: host ? 'host' : 'guest', t: String(doc.v || 0), title: str(doc.title), day: cleanDay(doc.day), note: str(doc.note),
      each: Number(doc.each) || 6, extra: Number(doc.extra) || 0, dupes: doc.dupes ? 1 : 0, phase: phaseOf(doc),
      host: { name: str(doc.host && doc.host.name) }, me: me, bakers: {}, votes: {},
    };
    if (lockN(doc)) v.lock = { n: lockN(doc) };
    bakerIds(doc).forEach(function (bid) {
      var b = doc.bakers[bid], o = { name: str(b.name), o: Number(b.o) || 0 };
      if (b.cookie) o.cookie = str(b.cookie);
      if (Array.isArray(b.al) && b.al.length) o.al = b.al.filter(function (k) { return pairOf(ALLERGENS, k); });
      if (b.note) o.note = str(b.note);
      if (b.recipe) o.recipe = str(b.recipe);
      if (b.out) o.out = 1;
      if (b.baked) o.baked = 1;
      if (b.h) o.h = 1;
      if (b.m) o.m = 1;
      v.bakers[bid] = o;
    });
    var tl = tally(doc);
    v.voters = tl.voters;
    if (me && isObj(doc.votes) && isObj(doc.votes[me])) {
      var mine = {};
      CATS.forEach(function (c) { var to = doc.votes[me][c[0]]; if (isBid(to) && own(v.bakers, to)) mine[c[0]] = to; });
      if (Object.keys(mine).length) v.votes[me] = mine;
    }
    if (v.phase === 'done') v.winners = tl.winners;
    if (host) v.share = isKey(doc.share) ? doc.share : '';
    return v;
  }

  return {
    LIMITS: LIMITS, ALLERGENS: ALLERGENS, CATS: CATS, PHASES: PHASES, HOST_ONLY: HOST_ONLY, CAUTION: CAUTION,
    fail: fail, own: own, isObj: isObj, clone: clone, pairOf: pairOf,
    str: str, line: line, esc: esc, norm: norm, cookieKey: cookieKey, refuse: refuse, field: field, block: block, cleanName: cleanName, count: count, plural: plural, listOf: listOf, dozens: dozens,
    newId: newId, isSwapId: isSwapId, isBid: isBid, isKey: isKey, joinLink: joinLink, parseJoin: parseJoin,
    cleanDay: cleanDay, dayWords: dayWords, daysTo: daysTo, daysText: daysText, expired: expired,
    defaultTitle: defaultTitle, cleanSwap: cleanSwap, cleanBake: cleanBake, bakerIds: bakerIds, phaseOf: phaseOf, lockN: lockN,
    plan: plan, bakeText: bakeText, homeText: homeText, tally: tally, winnerText: winnerText, allergenText: allergenText, swapText: swapText, recipesText: recipesText,
    clash: clash, act: act, patch: patch, view: view,
  };
});
