/* Dozen - the rules, in one file, run three times: in the page
 * (window.DozenCore), on the server and in the tests (require).
 *
 * A SWAP is one cookie swap: everyone bakes one kind, brings enough for
 * every other baker to take some home, and leaves with a tin of everything.
 * Dozen is the sheet on the fridge for it: who is baking what (nothing
 * twice), how many each person has to bake, what is in each one, the
 * recipes afterwards - and a vote for the favourite on the day.
 *
 * What is decided here: what a swap may hold; the sums (`sums`); when two
 * cookies are the same cookie (`cookieKey`); every change (one door,
 * `act`); what each side is shown (`view`); where things stand (`state`);
 * the words.
 *
 * NO CLOCK AND NO DICE: "now", today's date, every id and every key are
 * handed in (tested), so the same input gives the same answer in the page
 * and on the server.
 *
 * NOTHING ABOUT ANYONE BUT A FIRST NAME: every text field passes `refuse`
 * (no email address, no link, no phone number, no markup).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.DozenCore = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var LIMITS = {
    name: 20,        // a first name
    title: 60,       // "Maple Street cookie swap"
    cookie: 48,      // "Brown-butter chocolate chip"
    note: 140,       // "Made in a kitchen with a dog"
    recipe: 3000,    // the recipe, pasted
    recipeLines: 80,
    bakers: 40,      // the most bakers one swap may hold
    yield: 240,      // the most one batch may make
    keepDays: 60,    // kept this long after its last change, then it deletes itself
  };

  /* The seven a baker is asked about. Never "allergen-free": the page says
   * what the baker said, and that a home kitchen shares its crumbs. */
  var ALLERGENS = [
    ['milk', 'Milk'], ['egg', 'Egg'], ['wheat', 'Wheat (gluten)'], ['peanut', 'Peanuts'],
    ['treenut', 'Tree nuts'], ['soy', 'Soy'], ['sesame', 'Sesame'],
  ];
  var TAKES = [[3, '3 each'], [4, '4 each'], [6, 'Half a dozen'], [12, 'A dozen']];
  var PLATES = [[0, 'None'], [6, '6 extra'], [12, '12 extra']];
  var PHASES = ['plan', 'vote', 'done'];
  var HOST_ONLY = ['add', 'details', 'phase', 'relink'];

  /* Cookies people actually bring, with what the usual recipe holds - a
   * start for the baker to correct, never a claim about their batch. */
  var M = 'milk', E = 'egg', W = 'wheat', P = 'peanut', T = 'treenut', S = 'soy', Z = 'sesame';
  var IDEAS = [
    ['Chocolate chip', [M, E, W, S]],
    ['Snickerdoodles', [M, E, W]],
    ['Gingerbread people', [M, E, W]],
    ['Sugar cookie cut-outs', [M, E, W]],
    ['Peanut butter blossoms', [M, E, W, P, S]],
    ['Shortbread', [M, W]],
    ['Oatmeal raisin', [M, E, W]],
    ['Molasses crinkles', [M, E, W]],
    ['Chocolate crinkles', [E, W, S]],
    ['Thumbprints with jam', [M, E, W]],
    ['Snowballs', [M, W, T]],
    ['Linzer cookies', [M, E, W, T]],
    ['Spritz', [M, E, W]],
    ['Biscotti', [E, W, T]],
    ['Rugelach', [M, E, W, T]],
    ['Coconut macaroons', [E]],
    ['French macarons', [M, E, T]],
    ['Pizzelle', [M, E, W]],
    ['Gingersnaps', [M, E, W]],
    ['Peppermint bark cookies', [M, E, W, S]],
    ['Buckeyes', [M, P, S]],
    ['No-bake oat and cocoa cookies', [M, P]],
    ['Lemon crinkles', [M, E, W]],
    ['White chocolate cranberry', [M, E, W, S]],
    ['Double chocolate', [M, E, W, S]],
    ['Brown-butter pecan sandies', [M, W, T]],
    ['Stained-glass cookies', [M, E, W]],
    ['Pfeffernusse', [M, E, W]],
    ['Florentines', [M, W, T]],
    ['Amaretti', [E, T]],
    ['Tahini cookies', [M, E, W, Z]],
    ['Alfajores', [M, E, W]],
    ['Kolaczki', [M, W]],
    ['Italian rainbow cookies', [M, E, W, T]],
    ['Hot cocoa cookies', [M, E, W, S]],
    ['Peanut butter criss-cross', [M, E, W, P]],
    ['Flourless peanut butter', [E, P]],
    ['Seven-layer bars', [M, W, T, S]],
    ['Brownie cookies', [M, E, W, S]],
    ['Vegan ginger molasses', [W]],
  ];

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
  function allergenOf(k) { return optOf(ALLERGENS, k); }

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
  /** Why a piece of free text is not kept - or ''. A recipe is full of
   *  numbers ("350 for 10-12 minutes"), so there only a run of ten digits
   *  counts as a phone number. */
  function refuse(v, recipe) {
    var s = str(v);
    if (/[@＠﹫]/.test(s)) return 'No email addresses, please - Dozen keeps first names and cookies, nothing else.';
    if (/[a-z][a-z0-9+.-]*:\/\/|\bwww\./i.test(s)) return recipe ? 'No links, please - paste the recipe itself.' : 'No links, please.';
    if ((recipe ? /\p{Nd}(?:[ .\-()]*\p{Nd}){9}/u : /\p{Nd}(?:[\s.\-()]*\p{Nd}){6}/u).test(s)) return 'No phone numbers or long numbers, please.';
    if (/[<>]/.test(s)) return 'No markup, please.';
    return '';
  }
  function field(v, max, label) {
    var why = refuse(v);
    if (why) throw fail(400, (label ? label + ': ' : '') + why);
    return line(v, max);
  }
  /** A recipe keeps its lines. */
  function block(v, label) {
    var why = refuse(v, true);
    if (why) throw fail(400, (label ? label + ': ' : '') + why);
    var lines = str(v).slice(0, LIMITS.recipe * 4).replace(INVISIBLE, '').split(/\r\n|\r|\n/).map(function (l) { return l.replace(/\s+/g, ' ').trim(); });
    var out = [];
    lines.forEach(function (l) { if (l || (out.length && out[out.length - 1])) out.push(l); });
    while (out.length && !out[out.length - 1]) out.pop();
    var s = out.slice(0, LIMITS.recipeLines).join('\n');
    var cps = Array.from(s);
    return cps.length > LIMITS.recipe ? cps.slice(0, LIMITS.recipe).join('').trim() : s;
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

  function isSwapId(v) { return typeof v === 'string' && /^[A-Za-z0-9_-]{16}$/.test(v); }
  function isKey(v) { return typeof v === 'string' && /^[A-Za-z0-9_-]{22}$/.test(v); }
  /** A baker's id: a letter and sixteen hex digits - safe as a key inside
   *  a document, and never "__proto__". */
  function isBid(v) { return typeof v === 'string' && /^b[0-9a-f]{16}$/.test(v); }
  var KEY_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-';
  function newKey(rand) { var s = ''; for (var i = 0; i < 22; i++) s += KEY_CHARS[rand(KEY_CHARS.length)]; return s; }
  function newBid(rand) { var s = 'b'; for (var i = 0; i < 16; i++) s += '0123456789abcdef'[rand(16)]; return s; }
  /** The link for the other bakers. Everything after the # stays in the
   *  browser. */
  function joinLink(here, id, k) { return here + '#join=' + id + '.' + k; }
  function parseJoin(hash) {
    var m = /^#?join=([A-Za-z0-9_-]{16})\.([A-Za-z0-9_-]{22})$/.exec(str(hash));
    return m ? { id: m[1], k: m[2] } : null;
  }
  /** What a baker's phone sends to say which baker it is: "<bid>.<key>". */
  function parseMe(v) {
    var m = /^(b[0-9a-f]{16})\.([A-Za-z0-9_-]{22})$/.exec(str(v));
    return m ? { bid: m[1], k: m[2] } : null;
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
   * What a swap may hold
   * ------------------------------------------------------------------ */

  var DEFAULT_TITLE = 'Cookie swap';
  function int(v, lo, hi, dflt) { var n = Math.floor(Number(v)); return isFinite(n) && n >= lo && n <= hi ? n : dflt; }
  /** The details: a name, a day (or none yet), how many of each cookie
   *  everyone takes home, extras for tasting, and how many bakers are
   *  expected. Refused with a reason, never quietly changed. */
  function cleanSwap(b) {
    b = isObj(b) ? b : {};
    var when = str(b.when);
    if (when && !cleanDay(when)) throw fail(400, 'That date is not a day on the calendar.');
    return {
      title: field(b.title, LIMITS.title, 'The swap’s name') || DEFAULT_TITLE,
      when: when,
      take: optOf(TAKES, Number(b.take)) ? Number(b.take) : 6,
      plate: optOf(PLATES, Number(b.plate)) ? Number(b.plate) : 6,
      expect: int(b.expect, 2, LIMITS.bakers, 6),
    };
  }
  function cleanAl(v) {
    var seen = {};
    return (Array.isArray(v) ? v : []).filter(function (k) { if (typeof k !== 'string' || !allergenOf(k) || seen[k]) return false; seen[k] = 1; return true; })
      .sort(function (a, b) { return ALLERGENS.indexOf(allergenOf(a)) - ALLERGENS.indexOf(allergenOf(b)); });
  }
  /** Two names for one cookie: "Snickerdoodles", "snickerdoodle cookies"
   *  and "Snicker-doodle" all come to the same key. */
  function cookieKey(v) {
    var s = str(v).normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/&/g, ' and ').replace(/\bcookies?\b/g, ' ').replace(/[^a-z0-9]+/g, '');
    return s.length > 3 ? s.replace(/s$/, '') : s;
  }
  function bakerOf(doc, bid) { return isBid(bid) && isObj(doc.bakers) && own(doc.bakers, bid) && isObj(doc.bakers[bid]) ? doc.bakers[bid] : null; }
  function bids(doc) {
    return Object.keys(isObj(doc.bakers) ? doc.bakers : {}).filter(function (b) { return bakerOf(doc, b); })
      .sort(function (a, b) { return (Number(doc.bakers[a].at) || 0) - (Number(doc.bakers[b].at) || 0) || (a < b ? -1 : 1); });
  }

  /* ------------------------------------------------------------------ *
   * The sums
   *
   * With N bakers each taking `take` of every OTHER kind home, a baker
   * bakes take x (N - 1), plus `plate` for tasting on the day. N is the
   * larger of how many are expected and how many have joined, so the
   * number only ever grows as people join - and is right before they do.
   * ------------------------------------------------------------------ */

  function sums(bakers, take, plate) {
    var n = Math.max(2, Math.floor(Number(bakers)) || 0);
    var out = take * (n - 1);
    return { n: n, take: take, plate: plate, swap: out, bake: out + plate, home: out, kinds: n - 1 };
  }
  /** "4 dozen", "3 and a half dozen", "42 cookies". */
  function dozens(n) {
    if (n > 0 && n % 12 === 0) return n / 12 + ' dozen';
    if (n > 12 && n % 6 === 0) return Math.floor(n / 12) + ' and a half dozen';
    return plural(n, 'cookie');
  }
  function batches(need, yieldOf) { var y = Math.floor(Number(yieldOf)) || 0; return y > 0 ? Math.ceil(need / y) : 0; }
  function bakeWords(m) {
    return 'Bake ' + m.bake + (m.bake % 6 === 0 && m.bake >= 12 ? ' (' + dozens(m.bake) + ')' : '') + ': ' + m.take + ' for each of the other ' + plural(m.n - 1, 'baker') +
      (m.plate ? ', plus ' + m.plate + ' to taste on the day' : '') + '.';
  }

  /* ------------------------------------------------------------------ *
   * What each side is shown
   *
   * view(doc, role, me): whoever started the swap ('host') and whoever
   * holds its link ('guest') both get the whole sheet - names, cookies,
   * what is in them, recipes. Nobody is ever sent a key hash or an account
   * tag; only the host is sent the link key (to show the link again).
   * VOTES: while voting is open each phone is sent its own vote and how
   * many have voted - never who voted for what, and no running count. The
   * count per cookie is sent only once the host has announced it.
   * ------------------------------------------------------------------ */

  function view(doc, role, me) {
    var host = role === 'host';
    var phase = PHASES.indexOf(doc.phase) >= 0 ? doc.phase : 'plan';
    var v = {
      id: doc.id, role: host ? 'host' : 'guest', me: bakerOf(doc, me) ? me : '', t: String(doc.v || 0),
      title: str(doc.title), when: cleanDay(doc.when), take: optOf(TAKES, doc.take) ? doc.take : 6, plate: optOf(PLATES, doc.plate) ? doc.plate : 6,
      expect: int(doc.expect, 2, LIMITS.bakers, 6), phase: phase,
      host: { name: str(doc.host && doc.host.name), bid: str(doc.host && doc.host.bid) }, bakers: {}, voted: 0, myVote: '',
    };
    bids(doc).forEach(function (bid) {
      var b = doc.bakers[bid];
      v.bakers[bid] = { name: str(b.name), cookie: str(b.cookie), al: cleanAl(b.al), said: Boolean(b.said), yield: int(b.yield, 1, LIMITS.yield, 0), note: str(b.note), recipe: str(b.recipe), at: Number(b.at) || 0 };
    });
    var votes = isObj(doc.votes) ? doc.votes : {}, tally = {};
    Object.keys(votes).forEach(function (who) {
      var f = votes[who];
      if (!own(v.bakers, who) || !own(v.bakers, f) || who === f || !v.bakers[f].cookie) return;
      v.voted++; tally[f] = (tally[f] || 0) + 1;
      if (who === v.me) v.myVote = f;
    });
    if (phase === 'done') v.tally = tally;
    if (phase === 'plan') { v.voted = 0; v.myVote = ''; }
    if (host) v.share = isKey(doc.share) ? doc.share : '';
    return v;
  }

  /* ------------------------------------------------------------------ *
   * Where things stand - worked out from a VIEW on every read, never
   * stored.
   * ------------------------------------------------------------------ */

  function alWords(b) {
    if (!b.cookie) return '';
    if (!b.said) return 'Ask the baker what is in it';
    return b.al.length ? 'Contains ' + listOf(b.al.map(function (k) { return allergenOf(k)[1].toLowerCase(); }), 8) : 'None of the seven, says the baker';
  }
  /** Can someone avoiding these eat it? 'ok', 'no' (and which), or 'ask'. */
  function safeFor(b, avoid) {
    avoid = cleanAl(avoid);
    if (!b.said) return { is: 'ask', hit: [] };
    var hit = avoid.filter(function (k) { return b.al.indexOf(k) >= 0; });
    return { is: hit.length ? 'no' : 'ok', hit: hit };
  }
  function state(g, today) {
    var list = Object.keys(g.bakers).map(function (bid) { var b = g.bakers[bid]; return { bid: bid, name: b.name, cookie: b.cookie, al: b.al, said: b.said, yield: b.yield, note: b.note, recipe: b.recipe, mine: bid === g.me, host: bid === g.host.bid }; });
    var m = sums(Math.max(g.expect, list.length), g.take, g.plate);
    var claimed = list.filter(function (b) { return b.cookie; });
    list.forEach(function (b) { b.batches = batches(m.bake, b.yield); b.words = alWords(b); });
    var s = {
      bakers: list, n: list.length, sums: m, claimed: claimed, undecided: list.filter(function (b) { return !b.cookie; }),
      unsaid: claimed.filter(function (b) { return !b.said; }), recipes: claimed.filter(function (b) { return b.recipe; }),
      me: list.filter(function (b) { return b.mine; })[0] || null,
      phase: g.phase, voted: g.voted, voters: list.length, myVote: g.myVote, until: untilWords(today, g.when),
      results: [], winners: [],
    };
    if (g.phase === 'done') {
      var t = isObj(g.tally) ? g.tally : {};
      s.results = claimed.map(function (b) { return { bid: b.bid, name: b.name, cookie: b.cookie, votes: Number(t[b.bid]) || 0 }; })
        .sort(function (a, b) { return b.votes - a.votes || (a.cookie < b.cookie ? -1 : 1); });
      var top = s.results.length ? s.results[0].votes : 0;
      s.winners = top > 0 ? s.results.filter(function (r) { return r.votes === top; }) : [];
    }
    return s;
  }
  /** One line under the swap's name. */
  function headWords(g, s) {
    var bits = [];
    if (g.when) bits.push(dayWords(g.when) + (s.until ? ' - ' + s.until : ''));
    bits.push(plural(s.n, 'baker') + (g.expect > s.n ? ' of ' + g.expect : ''));
    bits.push(plural(s.claimed.length, 'cookie') + ' picked');
    return bits.join(' · ');
  }
  /** The ideas nobody has taken yet. */
  function freeIdeas(g) {
    var taken = {};
    Object.keys(g.bakers).forEach(function (bid) { if (g.bakers[bid].cookie) taken[cookieKey(g.bakers[bid].cookie)] = 1; });
    return IDEAS.filter(function (i) { return !taken[cookieKey(i[0])]; });
  }

  /* ------------------------------------------------------------------ *
   * The words: the invitation, the sheet and the recipe book as text
   * ------------------------------------------------------------------ */

  function inviteText(g, link) {
    var s = state(g, '');
    return g.title + (g.when ? ' - ' + dayWords(g.when, true) : '') + '\n' +
      'Everyone bakes one kind and goes home with ' + g.take + ' of every other. ' + bakeWords(s.sums) + ' Bring a tin to carry yours home.\n' +
      'Pick your cookie here, so nobody doubles up:\n' + link;
  }
  function sheetText(g) {
    var s = state(g, '');
    return [g.title + (g.when ? ' - ' + dayWords(g.when, true) : ''), bakeWords(s.sums), ''].concat(s.bakers.map(function (b) {
      return b.name + ': ' + (b.cookie ? b.cookie + ' (' + b.words.charAt(0).toLowerCase() + b.words.slice(1) + ')' : 'not picked yet');
    })).join('\n');
  }
  function bookText(g) {
    var s = state(g, '');
    return [g.title + ' - the recipes'].concat(s.recipes.map(function (b) { return '\n' + b.cookie + ' - ' + b.name + '\n' + b.words + '.\n' + b.recipe; })).join('\n');
  }

  /* ------------------------------------------------------------------ *
   * Every change: one door.
   *
   * act(doc, action, ctx) -> {set: {<key path>: value}, del: [<key path>]}
   * - or it throws the reason (`fail`). An empty answer means "nothing to
   * do". ctx: {now, role: 'host' | 'guest', me: <the asker's baker id, or
   * ''>, ids: [a fresh baker id], keys: [a fresh link key], th: <the hash
   * the server keeps for a joining phone>}.
   * ------------------------------------------------------------------ */

  function needBaker(doc, bid) {
    var b = bakerOf(doc, bid);
    if (!b) throw fail(404, 'That baker isn’t on the sheet any more.');
    return b;
  }
  function mayEdit(ctx, bid) { if (ctx.role !== 'host' && ctx.me !== bid) throw fail(403, 'Only that baker - or whoever started the swap - can change that.'); }
  function newBaker(doc, a, ctx, th) {
    var name = cleanName(a.name);
    if (!name) throw fail(400, 'Type a first name.');
    if (bids(doc).length >= LIMITS.bakers) throw fail(409, 'This swap is full: ' + LIMITS.bakers + ' bakers.');
    var id = ctx.ids && ctx.ids[0];
    if (!isBid(id) || bakerOf(doc, id)) throw fail(500, 'Try again.');
    var b = { name: name, at: ctx.now };
    if (th) b.th = th;
    var set = {}; set['bakers.' + id] = b;
    return { set: set, del: [], made: id };
  }
  /** Votes that no longer mean anything once a cookie leaves the table. */
  function votesFor(doc, bid) {
    var votes = isObj(doc.votes) ? doc.votes : {};
    return Object.keys(votes).filter(function (who) { return votes[who] === bid && isBid(who); }).map(function (who) { return 'votes.' + who; });
  }

  function act(doc, a, ctx) {
    if (!isObj(a) || typeof a.t !== 'string') throw fail(400, 'That is not something Dozen can do.');
    var host = ctx.role === 'host', set = {}, del = [];
    if (HOST_ONLY.indexOf(a.t) >= 0 && !host) throw fail(403, 'Only whoever started the swap can do that.');
    var phase = PHASES.indexOf(doc.phase) >= 0 ? doc.phase : 'plan';
    switch (a.t) {
      case 'join': {
        if (ctx.me && bakerOf(doc, ctx.me)) throw fail(409, 'You are already on the sheet.');
        return newBaker(doc, a, ctx, str(ctx.th));
      }
      case 'add': {
        return newBaker(doc, a, ctx, '');
      }
      case 'cookie': {
        var b = needBaker(doc, a.bid); mayEdit(ctx, a.bid);
        var cookie = field(a.cookie, LIMITS.cookie, 'Your cookie');
        var note = field(a.note, LIMITS.note, 'Your note');
        var key = cookieKey(cookie);
        if (cookie && !key) throw fail(400, 'Give the cookie a name with letters in it.');
        if (cookie) {
          var clash = bids(doc).filter(function (o) { return o !== a.bid && doc.bakers[o].cookie && cookieKey(doc.bakers[o].cookie) === key; })[0];
          if (clash) throw fail(409, str(doc.bakers[clash].name) + ' is already bringing ' + str(doc.bakers[clash].cookie) + '. Pick another - or make yours different and say how.', { code: 'taken' });
        }
        var al = cookie ? cleanAl(a.al) : [];
        var next = { cookie: cookie, al: al, said: Boolean(cookie) && (Boolean(a.said) || al.length > 0), yield: cookie ? int(a.yield, 1, LIMITS.yield, 0) : 0, note: cookie ? note : '' };
        Object.keys(next).forEach(function (k) { if (JSON.stringify(next[k]) !== JSON.stringify(k === 'al' ? cleanAl(b.al) : (k === 'said' ? Boolean(b.said) : (k === 'yield' ? Number(b.yield) || 0 : str(b[k]))))) set['bakers.' + a.bid + '.' + k] = next[k]; });
        if (!cookie && b.cookie) {
          del = votesFor(doc, a.bid);
          if (b.recipe) set['bakers.' + a.bid + '.recipe'] = '';
        }
        break;
      }
      case 'recipe': {
        var rb = needBaker(doc, a.bid); mayEdit(ctx, a.bid);
        if (!rb.cookie) throw fail(400, 'Pick the cookie first, then add its recipe.');
        var text = block(a.text, 'The recipe');
        if (text !== str(rb.recipe)) set['bakers.' + a.bid + '.recipe'] = text;
        break;
      }
      case 'name': {
        var nb = needBaker(doc, a.bid); mayEdit(ctx, a.bid);
        var name = cleanName(a.name);
        if (!name) throw fail(400, 'Type a first name.');
        if (name !== nb.name) {
          set['bakers.' + a.bid + '.name'] = name;
          if (doc.host && doc.host.bid === a.bid) set['host.name'] = name;
        }
        break;
      }
      case 'remove': {
        needBaker(doc, a.bid); mayEdit(ctx, a.bid);
        if (doc.host && doc.host.bid === a.bid) throw fail(400, 'Whoever started the swap stays on the sheet. Delete the swap instead.');
        del = ['bakers.' + a.bid].concat(votesFor(doc, a.bid));
        if (isObj(doc.votes) && own(doc.votes, a.bid)) del.push('votes.' + a.bid);
        break;
      }
      case 'details': {
        var d = cleanSwap(a);
        if (d.expect < bids(doc).length) d.expect = bids(doc).length;
        Object.keys(d).forEach(function (k) { if (d[k] !== doc[k]) set[k] = d[k]; });
        break;
      }
      case 'phase': {
        if (PHASES.indexOf(a.to) < 0) throw fail(400, 'That is not a step of the swap.');
        if (a.to === phase) break;
        var onTable = bids(doc).filter(function (o) { return doc.bakers[o].cookie; }).length;
        if (a.to === 'vote' && onTable < 2) throw fail(400, 'A vote needs at least two cookies on the table.');
        if (a.to === 'done' && phase !== 'vote') throw fail(409, 'Open the vote first.');
        set.phase = a.to;
        // Back to planning is a fresh start: the old votes go.
        if (a.to === 'plan' && isObj(doc.votes)) del = Object.keys(doc.votes).filter(isBid).map(function (w) { return 'votes.' + w; });
        break;
      }
      case 'vote': {
        if (!ctx.me || !bakerOf(doc, ctx.me)) throw fail(403, 'Bakers vote. Join the swap first.');
        if (phase !== 'vote') throw fail(409, phase === 'done' ? 'The vote has closed.' : 'The vote isn’t open yet.', { code: 'phase' });
        var cur = isObj(doc.votes) && own(doc.votes, ctx.me) ? doc.votes[ctx.me] : '';
        if (!a.for) { if (cur) del = ['votes.' + ctx.me]; break; }
        var t = needBaker(doc, a.for);
        if (a.for === ctx.me) throw fail(400, 'Not your own - pick somebody else’s.');
        if (!t.cookie) throw fail(400, 'That baker has no cookie on the table.');
        if (cur !== a.for) set['votes.' + ctx.me] = a.for;
        break;
      }
      case 'relink': {
        var k = ctx.keys && ctx.keys[0];
        if (!isKey(k)) throw fail(500, 'Try again.');
        set.share = k;
        break;
      }
      default: throw fail(400, 'That is not something Dozen can do.');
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
    LIMITS: LIMITS, ALLERGENS: ALLERGENS, TAKES: TAKES, PLATES: PLATES, PHASES: PHASES, HOST_ONLY: HOST_ONLY, IDEAS: IDEAS, DEFAULT_TITLE: DEFAULT_TITLE,
    fail: fail, own: own, isObj: isObj, clone: clone, optOf: optOf, allergenOf: allergenOf,
    str: str, line: line, esc: esc, refuse: refuse, field: field, block: block, cleanName: cleanName, plural: plural, listOf: listOf,
    isSwapId: isSwapId, isKey: isKey, isBid: isBid, newKey: newKey, newBid: newBid, joinLink: joinLink, parseJoin: parseJoin, parseMe: parseMe,
    cleanDay: cleanDay, dayFrom: dayFrom, daysBetween: daysBetween, dayWords: dayWords, untilWords: untilWords, expired: expired,
    cleanSwap: cleanSwap, cleanAl: cleanAl, cookieKey: cookieKey, bakerOf: bakerOf, bids: bids,
    sums: sums, dozens: dozens, batches: batches, bakeWords: bakeWords,
    view: view, state: state, alWords: alWords, safeFor: safeFor, headWords: headWords, freeIdeas: freeIdeas,
    inviteText: inviteText, sheetText: sheetText, bookText: bookText,
    act: act, patch: patch,
  };
});
