/* Cutoff - the rules, in one file, run three times: in the page
 * (window.CutoffCore), on the server and in the tests (require).
 *
 * A PLAN is one shop's answer to "when is the last day I can order and
 * still have it by Christmas?": the day it has to be there, the hour the
 * shop stops taking the day's orders, the days it packs, and each way an
 * order gets to someone (a carrier, the shop's own van, the counter) with
 * how long that takes. Cutoff works out the last moment to order for each
 * one, and counts down to it.
 *
 * What is decided here: what a plan may hold; when an order placed at a
 * given moment arrives (`arrival`, worked FORWARD: counted on a day, packed,
 * handed over, carried); the last moment to order (`cutoffOf`, which only
 * ever asks `arrival` - so the two can never disagree); every change (one
 * door, `act`); what each side is shown (`view`); where things stand
 * (`state`); and the words.
 *
 * NO CLOCK AND NO DICE: "now", today's date and every id are handed in
 * (tested), so the same input gives the same answer in the page and on the
 * server. Time zones come from the platform's own table (Intl).
 *
 * AN ESTIMATE, NOT A PROMISE: the transit days are the shop's own numbers
 * for its own carrier, and the page says so wherever a date is shown.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.CutoffCore = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var LIMITS = {
    name: 20,          // your own first name
    title: 60,         // "Fern & Finch Candles"
    occasion: 24,      // "Christmas"
    method: 32,        // "Standard shipping"
    note: 140,
    methods: 8,        // the most ways to get an order one plan may hold
    closed: 20,        // days the shop is shut
    handle: 10,        // packing days
    days: 30,          // days with the carrier
    pad: 3,            // days to spare
    ahead: 370,        // how far off the day may be
    keepDays: 120,     // kept this long after its last change, then it deletes itself
  };

  // key, label, what it means
  var KINDS = [
    ['ship', 'A carrier', 'Posted or couriered: the carrier needs days of its own'],
    ['local', 'You deliver', 'Your own van, bike or feet: it arrives the day it leaves'],
    ['pickup', 'They collect', 'Ready at your counter the day it is packed'],
  ];
  // key, name, kind, packing days, carrier days. Starting points only: the
  // shop's own carrier and its own packing bench decide the real numbers.
  var PRESETS = [
    ['economy', 'Economy shipping', 'ship', 1, 7],
    ['standard', 'Standard shipping', 'ship', 1, 5],
    ['priority', 'Priority shipping', 'ship', 1, 3],
    ['express', 'Express (2-day)', 'ship', 1, 2],
    ['overnight', 'Overnight', 'ship', 0, 1],
    ['local', 'Local delivery', 'local', 1, 0],
    ['pickup', 'Pickup in store', 'pickup', 0, 0],
  ];
  var ZONES = [
    ['America/New_York', 'Eastern'], ['America/Chicago', 'Central'], ['America/Denver', 'Mountain'], ['America/Phoenix', 'Arizona'],
    ['America/Los_Angeles', 'Pacific'], ['America/Anchorage', 'Alaska'], ['Pacific/Honolulu', 'Hawaii'],
    ['America/Halifax', 'Atlantic'], ['America/Toronto', 'Toronto'], ['America/Vancouver', 'Vancouver'],
    ['Europe/London', 'London'], ['Europe/Dublin', 'Dublin'], ['Europe/Berlin', 'Central Europe'],
    ['Australia/Sydney', 'Sydney'], ['Pacific/Auckland', 'Auckland'], ['UTC', 'UTC'],
  ];
  var DEFAULT_ZONE = 'America/New_York';
  var DEFAULT_CUT = 14 * 60;
  var DEFAULT_SHIPS = [1, 2, 3, 4, 5];
  var DEFAULT_TITLE = 'My shop';
  var DEFAULT_OCCASION = 'Christmas';
  var MINUTE = 60000, HOUR = 3600000, DAY = 86400000;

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
  function kindOf(k) { return optOf(KINDS, k); }
  function isInt(v, lo, hi) { return typeof v === 'number' && isFinite(v) && Math.floor(v) === v && v >= lo && v <= hi; }

  /* ------------------------------------------------------------------ *
   * Text
   * ------------------------------------------------------------------ */

  // Control characters, zero-width and bidirectional marks - built from
  // their code points, so this file holds none of them.
  function hex4(n) { var s = n.toString(16); while (s.length < 4) s = '0' + s; return s; }
  var INVISIBLE = new RegExp('[' + [[0, 8], [11, 12], [14, 31], [127, 159], [0xAD, 0xAD], [0x61C, 0x61C], [0x115F, 0x1160], [0x17B4, 0x17B5], [0x180E, 0x180E], [0x200B, 0x200F], [0x202A, 0x202E], [0x2060, 0x206F], [0x3164, 0x3164], [0xFE00, 0xFE0F], [0xFEFF, 0xFEFF], [0xFFA0, 0xFFA0]]
    .map(function (r) { return '\\u' + hex4(r[0]) + '-\\u' + hex4(r[1]); }).join('') + ']', 'g');
  var AT_SIGNS = new RegExp('[' + String.fromCharCode(64, 0xFF20, 0xFE6B) + ']');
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
    if (AT_SIGNS.test(s)) return 'No email addresses, please - customers see what you type here.';
    if (/[a-z][a-z0-9+.-]*:\/\/|\bwww\./i.test(s)) return 'No links, please.';
    if (/\p{Nd}(?:[\s.\-()]*\p{Nd}){6}/u.test(s)) return 'No phone numbers or other long numbers, please.';
    if (/[<>]/.test(s)) return 'No markup, please.';
    return '';
  }
  function field(v, max, label) {
    var why = refuse(v);
    if (why) throw fail(400, (label ? label + ': ' : '') + why);
    return line(v, max);
  }
  /** Your own first name: letters only. */
  function cleanName(v) {
    if (refuse(v)) return '';
    var s = line(str(v).replace(/\p{Nd}/gu, ' '), LIMITS.name * 2).replace(/[^\p{L}\p{M}' ’.-]/gu, ' ').replace(/\s+/g, ' ').replace(/^[ '.’-]+|[ '’-]+$/g, '').trim();
    s = Array.from(s).slice(0, LIMITS.name).join('').trim();
    return /\p{L}/u.test(s) ? s : '';
  }
  /** Two names are the same option whatever their case, accents or dots. */
  function nameKey(v) { return str(v).normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ''); }
  function plural(n, one, many) { return n + ' ' + (n === 1 ? one : (many || one + 's')); }

  /* ------------------------------------------------------------------ *
   * Ids and links
   * ------------------------------------------------------------------ */

  function isPlanId(v) { return typeof v === 'string' && /^[A-Za-z0-9_-]{16}$/.test(v); }
  /** An option's id: a letter and sixteen hex digits - safe as a key
   *  inside a document, and never "__proto__". */
  function isMid(v) { return typeof v === 'string' && /^m[0-9a-f]{16}$/.test(v); }
  function newMid(rand) { var s = 'm'; for (var i = 0; i < 16; i++) s += '0123456789abcdef'[rand(16)]; return s; }
  /** The page customers see. Nothing in it is secret: the shop posts it. */
  function shopLink(here, id) { return here + '#c=' + id; }
  function parseLink(hash) {
    var m = /^#?c=([A-Za-z0-9_-]{16})$/.exec(str(hash));
    return m ? { id: m[1] } : null;
  }

  /* ------------------------------------------------------------------ *
   * Days. A day is "2026-12-24": a square on the shop's own calendar.
   * ------------------------------------------------------------------ */

  function ymd(day) { var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(str(day)); return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null; }
  function utc(day) { var p = ymd(day); return p ? Date.UTC(p[0], p[1] - 1, p[2]) : NaN; }
  function two(n) { return (n < 10 ? '0' : '') + n; }
  function dayFrom(ms) { var d = new Date(ms); return d.getUTCFullYear() + '-' + two(d.getUTCMonth() + 1) + '-' + two(d.getUTCDate()); }
  function cleanDay(v) {
    var p = ymd(v);
    return p && p[0] >= 2020 && p[0] <= 2100 && dayFrom(utc(v)) === v ? v : '';
  }
  function addDays(day, n) { return dayFrom(utc(day) + n * DAY); }
  function dowOf(day) { return new Date(utc(day)).getUTCDay(); }
  function daysBetween(a, b) { return Math.round((utc(b) - utc(a)) / DAY); }
  var DOWS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  var DOWS_LONG = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  var MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  /** "Wed, Dec 16" - or "Wednesday, December 16". */
  function dayWords(day, long) {
    var p = ymd(day); if (!p) return '';
    var dow = dowOf(day);
    return long ? DOWS_LONG[dow] + ', ' + MONTHS_LONG[p[1] - 1] + ' ' + p[2] : DOWS[dow] + ', ' + MONTHS[p[1] - 1] + ' ' + p[2];
  }
  function expired(doc, nowMs) {
    var at = Date.parse(doc && doc.updatedAt);
    return !isFinite(at) || nowMs - at > LIMITS.keepDays * DAY;
  }

  /* The six days no major U.S. carrier collects or delivers: New Year's
   * Day, Memorial Day (the last Monday of May), Independence Day, Labor
   * Day (the first Monday of September), Thanksgiving (the fourth Thursday
   * of November) and Christmas Day. */
  function nthDow(year, month, dow, n) {
    var first = year + '-' + two(month) + '-01';
    return addDays(first, ((dow - dowOf(first) + 7) % 7) + (n - 1) * 7);
  }
  function lastDow(year, month, dow) {
    var d = nthDow(year, month, dow, 5);
    return ymd(d)[1] === month ? d : addDays(d, -7);
  }
  function holidays(year) {
    return [year + '-01-01', lastDow(year, 5, 1), year + '-07-04', nthDow(year, 9, 1, 1), nthDow(year, 11, 4, 4), year + '-12-25'];
  }
  var HOLIDAY_NAMES = ['New Year’s Day', 'Memorial Day', 'Independence Day', 'Labor Day', 'Thanksgiving', 'Christmas Day'];
  function holidayName(day) {
    var p = ymd(day); if (!p) return '';
    var i = holidays(p[0]).indexOf(day);
    return i < 0 ? '' : HOLIDAY_NAMES[i];
  }

  /* ------------------------------------------------------------------ *
   * Time zones: the shop's cut-off is an hour on the shop's own clock.
   * ------------------------------------------------------------------ */

  var fmts = {};
  function fmtOf(tz) {
    if (!own(fmts, tz)) fmts[tz] = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
    return fmts[tz];
  }
  function isZone(v) {
    if (typeof v !== 'string' || v.length > 40 || !/^[A-Za-z_]+(\/[A-Za-z0-9_+-]+){0,2}$/.test(v)) return false;
    try { fmtOf(v); return true; } catch (e) { return false; }
  }
  /** The shop's calendar day and minute of the day at an instant. */
  function localOf(ms, tz) {
    var o = {};
    fmtOf(tz).formatToParts(new Date(ms)).forEach(function (p) { o[p.type] = p.value; });
    return { day: o.year + '-' + o.month + '-' + o.day, min: (Number(o.hour) % 24) * 60 + Number(o.minute), sec: Number(o.second) };
  }
  /** How far the zone's clock is ahead of UTC at an instant, in ms. */
  function offsetAt(tz, ms) {
    var l = localOf(ms, tz);
    return utc(l.day) + l.min * MINUTE + l.sec * 1000 - Math.floor(ms / 1000) * 1000;
  }
  /** The instant a day and a minute of the day name on the zone's clock. */
  function instantOf(day, min, tz) {
    var wall = utc(day) + min * MINUTE;
    var ms = wall - offsetAt(tz, wall);
    return wall - offsetAt(tz, ms);
  }
  var zoneFmts = {};
  /** "CST" - the zone's own short name at that instant. */
  function zoneName(tz, ms) {
    if (!own(zoneFmts, tz)) zoneFmts[tz] = new Intl.DateTimeFormat('en-US', { timeZone: tz, timeZoneName: 'short' });
    var parts = zoneFmts[tz].formatToParts(new Date(ms));
    for (var i = 0; i < parts.length; i++) if (parts[i].type === 'timeZoneName') return parts[i].value;
    return tz;
  }
  /** "2 PM", "2:30 PM", "11:59 PM". */
  function timeWords(min) {
    var h = Math.floor(min / 60), m = min % 60, h12 = h % 12 === 0 ? 12 : h % 12;
    return h12 + (m ? ':' + two(m) : '') + (h < 12 ? ' AM' : ' PM');
  }
  /** "14:00" for a time field. */
  function timeField(min) { return two(Math.floor(min / 60)) + ':' + two(min % 60); }
  /** Minutes of the day from "14:00" (or a number already): 00:01-23:59. */
  function cleanCut(v) {
    if (isInt(v, 1, 1439)) return v;
    var m = /^(\d{1,2}):(\d{2})$/.exec(str(v));
    if (!m) return 0;
    var n = Number(m[1]) * 60 + Number(m[2]);
    return Number(m[1]) < 24 && Number(m[2]) < 60 && n >= 1 ? n : 0;
  }
  /** "Tue, Dec 15 at 2 PM CST" on the zone's clock. */
  function whenWords(ms, tz, long) {
    var l = localOf(ms, tz);
    return dayWords(l.day, long) + ' at ' + timeWords(l.min) + ' ' + zoneName(tz, ms);
  }
  /** How long is left, in the two biggest pieces that matter. */
  function leftWords(ms) {
    if (ms < MINUTE) return 'less than a minute';
    var d = Math.floor(ms / DAY), h = Math.floor((ms % DAY) / HOUR), m = Math.floor((ms % HOUR) / MINUTE);
    if (d >= 2) return plural(d, 'day') + (h ? ' ' + plural(h, 'hour') : '');
    if (d === 1) return '1 day' + (h ? ' ' + plural(h, 'hour') : '');
    if (h >= 1) return plural(h, 'hour') + (m ? ' ' + plural(m, 'minute') : '');
    return plural(m, 'minute');
  }

  /* ------------------------------------------------------------------ *
   * What a plan may hold
   * ------------------------------------------------------------------ */

  function cleanShips(v) {
    var seen = {}, out = [];
    (Array.isArray(v) ? v : []).forEach(function (d) { if (isInt(d, 0, 6) && !seen[d]) { seen[d] = 1; out.push(d); } });
    return out.sort();
  }
  function cleanClosed(v) {
    var seen = {}, out = [];
    (Array.isArray(v) ? v : []).forEach(function (d) { var c = cleanDay(d); if (c && !seen[c]) { seen[c] = 1; out.push(c); } });
    return out.sort();
  }
  /** The day most plans started today are for: this year's Christmas Eve,
   *  or next year's once it has gone. */
  function defaultTarget(today) {
    var p = ymd(today); if (!p) return '';
    var eve = p[0] + '-12-24';
    return today <= eve ? eve : (p[0] + 1) + '-12-24';
  }
  /** The details of a plan as typed; anything left out is the default.
   *  Throws the reason for anything typed that cannot be kept. */
  function cleanPlan(b, today) {
    b = isObj(b) ? b : {};
    var target = b.target === undefined || b.target === '' ? defaultTarget(today) : cleanDay(b.target);
    if (!target) throw fail(400, 'Pick the day it has to arrive by.');
    if (cleanDay(today)) {
      var off = daysBetween(today, target);
      if (off < -1) throw fail(400, 'That day has already gone. Pick one that is still to come.');
      if (off > LIMITS.ahead) throw fail(400, 'That is more than a year away. Pick a nearer day.');
    }
    var cut = b.cut === undefined || b.cut === '' ? DEFAULT_CUT : cleanCut(b.cut);
    if (!cut) throw fail(400, 'The cut-off time: pick a time of day, like 2:00 PM.');
    var ships = b.ships === undefined ? DEFAULT_SHIPS.slice() : cleanShips(b.ships);
    if (!ships.length) throw fail(400, 'Pick at least one day of the week you pack orders.');
    var pad = b.pad === undefined ? 1 : b.pad;
    if (!isInt(pad, 0, LIMITS.pad)) throw fail(400, 'Days to spare: from 0 to ' + LIMITS.pad + '.');
    return {
      title: field(b.title, LIMITS.title, 'The shop’s name') || DEFAULT_TITLE,
      occasion: field(b.occasion, LIMITS.occasion, 'The occasion') || DEFAULT_OCCASION,
      target: target, tz: isZone(b.tz) ? b.tz : DEFAULT_ZONE, cut: cut, ships: ships, pad: pad,
      note: field(b.note, LIMITS.note, 'The note'), after: field(b.after, LIMITS.note, 'What to offer afterwards'),
    };
  }
  /** One way an order gets to someone, as typed. */
  function cleanMethod(a) {
    a = isObj(a) ? a : {};
    var name = field(a.name, LIMITS.method, 'The name');
    if (!name || !/[\p{L}\p{Nd}]/u.test(name)) throw fail(400, 'Give it a name customers will know, like “Standard shipping”.');
    var kind = kindOf(a.kind) ? a.kind : 'ship';
    var handle = a.handle === undefined ? 1 : a.handle;
    if (!isInt(handle, 0, LIMITS.handle)) throw fail(400, 'Days to pack: from 0 to ' + LIMITS.handle + '.');
    var days = kind === 'ship' ? a.days : 0;
    if (kind === 'ship' && !isInt(days, 1, LIMITS.days)) throw fail(400, 'Days with the carrier: from 1 to ' + LIMITS.days + '.');
    return { name: name, kind: kind, handle: handle, days: days, sat: kind === 'ship' && a.sat === true };
  }
  function methodOf(doc, mid) { return isMid(mid) && isObj(doc.methods) && own(doc.methods, mid) && isObj(doc.methods[mid]) ? doc.methods[mid] : null; }
  function mids(doc) {
    return Object.keys(isObj(doc.methods) ? doc.methods : {}).filter(function (m) { return methodOf(doc, m); })
      .sort(function (a, b) { var x = Number(doc.methods[a].at) || 0, y = Number(doc.methods[b].at) || 0; return x !== y ? x - y : (a < b ? -1 : 1); });
  }
  /** The options a new plan starts with, from the presets ticked. */
  function starter(keys, ids, now) {
    var out = {}, n = 0;
    PRESETS.forEach(function (p) {
      if (!Array.isArray(keys) || keys.indexOf(p[0]) < 0) return;
      var id = ids && ids[n];
      if (!isMid(id) || own(out, id)) throw fail(500, 'Try again.');
      out[id] = { name: p[1], kind: p[2], handle: p[3], days: p[4], sat: false, on: true, at: now + n };
      n++;
    });
    return out;
  }

  /* ------------------------------------------------------------------ *
   * When an order arrives - worked forward, the way it really goes:
   *
   *   1. it COUNTS on the day it is placed if the shop packs that day and
   *      it came in before the cut-off hour; otherwise on the shop's next
   *      packing day;
   *   2. it is PACKED: that many more packing days;
   *   3. a carrier takes it on the first day that is BOTH a packing day and
   *      a carrier day, and delivers it that many carrier days later
   *      (Monday to Friday, never one of the six carrier holidays; Saturday
   *      too when the option says so). The shop's own delivery and pickup
   *      are there the day they are packed.
   *
   * It is in time when that day is on or before the day it has to be
   * there - less the days to spare, for a carrier.
   * ------------------------------------------------------------------ */

  function normal(g) {
    return {
      target: cleanDay(g.target), tz: isZone(g.tz) ? g.tz : DEFAULT_ZONE, cut: cleanCut(g.cut) || DEFAULT_CUT,
      ships: cleanShips(g.ships), closed: cleanClosed(g.closed), pad: isInt(g.pad, 0, LIMITS.pad) ? g.pad : 0,
    };
  }
  function shopDay(p, day) { return p.ships.indexOf(dowOf(day)) >= 0 && p.closed.indexOf(day) < 0; }
  function carrierDay(day, m) {
    var dow = dowOf(day);
    if (dow === 0 || (dow === 6 && !m.sat)) return false;
    return !holidayName(day);
  }
  function nextShopDay(p, day) {
    for (var i = 1; i <= 60; i++) { var d = addDays(day, i); if (shopDay(p, d)) return d; }
    return '';
  }
  function limitDay(p, m) { return m.kind === 'ship' ? addDays(p.target, -p.pad) : p.target; }
  /** {counted, ship, arrive} for an order placed at `orderMs` - or null
   *  when the shop never packs. `p` is normal(plan). */
  function arrival(p, m, orderMs) {
    var loc = localOf(orderMs, p.tz);
    var s = shopDay(p, loc.day) && loc.min < p.cut ? loc.day : nextShopDay(p, loc.day);
    if (!s) return null;
    var counted = s, i;
    for (i = 0; i < m.handle; i++) { s = nextShopDay(p, s); if (!s) return null; }
    if (m.kind !== 'ship') return { counted: counted, ship: s, arrive: s };
    for (i = 0; !(shopDay(p, s) && carrierDay(s, m)); i++) { if (i > 60) return null; s = addDays(s, 1); }
    var d = s;
    for (i = 0; i < m.days; i++) { do { d = addDays(d, 1); } while (!carrierDay(d, m)); }
    return { counted: counted, ship: s, arrive: d };
  }
  /** The last moment to order: the cut-off hour on the latest packing day
   *  from which `arrival` still lands in time. {at, day, ship, arrive} - or
   *  null when no day works. */
  function cutoffOf(p, m) {
    if (!p.target || !p.ships.length) return null;
    var limit = limitDay(p, m);
    for (var i = 0; i <= 90; i++) {
      var day = addDays(p.target, -i);
      if (!shopDay(p, day)) continue;
      var at = instantOf(day, p.cut, p.tz);
      var a = arrival(p, m, at - MINUTE);
      if (a && a.arrive <= limit) return { at: at, day: day, ship: a.ship, arrive: a.arrive };
    }
    return null;
  }
  /** The working, a line a step, for one option: why that is the day. */
  function workingOf(g, m) {
    var p = normal(g), c = cutoffOf(p, m), out = [];
    if (!c) return ['No day works: check the days you pack and the day it has to arrive.'];
    var occ = str(g.occasion) || DEFAULT_OCCASION;
    if (m.kind === 'ship') {
      out.push('It has to be there by ' + dayWords(p.target) + ' (' + occ + ')' + (p.pad ? ' - with ' + plural(p.pad, 'day') + ' to spare, by ' + dayWords(limitDay(p, m)) : '') + '.');
      out.push(plural(m.days, 'carrier day') + ' before that (Monday to Friday' + (m.sat ? ' and Saturday' : '') + ', no carrier holidays): it leaves you on ' + dayWords(c.ship) + ' and arrives ' + dayWords(c.arrive) + '.');
    } else {
      out.push((m.kind === 'pickup' ? 'It has to be ready to collect by ' : 'It has to be delivered by ') + dayWords(p.target) + ' (' + occ + '): the last day you pack on or before it is ' + dayWords(c.ship) + '.');
    }
    out.push(m.handle ? plural(m.handle, 'packing day') + ' before that: the order has to count on ' + dayWords(c.day) + '.' : 'Packed the day it comes in: the order has to count on ' + dayWords(c.day) + '.');
    out.push('So: order by ' + timeWords(p.cut) + ' on ' + dayWords(c.day) + '. A minute later and it counts on the next packing day.');
    return out;
  }

  /* ------------------------------------------------------------------ *
   * What each side is shown. The owner gets everything; a customer the
   * published plan and the options that are switched on - never the
   * owner's name, an option that is off, or a plan that is not published.
   * ------------------------------------------------------------------ */

  function rowOf(m) {
    var kind = kindOf(m.kind) ? m.kind : 'ship';
    return {
      name: str(m.name), kind: kind, handle: isInt(m.handle, 0, LIMITS.handle) ? m.handle : 0,
      days: kind === 'ship' && isInt(m.days, 1, LIMITS.days) ? m.days : (kind === 'ship' ? 1 : 0),
      sat: kind === 'ship' && m.sat === true, on: m.on !== false, at: Number(m.at) || 0,
    };
  }
  function view(doc, role) {
    var host = role === 'host';
    if (!host && doc.live !== true) return null;
    var p = normal(doc);
    var g = {
      id: doc.id, t: String(doc.v || 0), role: host ? 'host' : 'guest', title: str(doc.title), occasion: str(doc.occasion) || DEFAULT_OCCASION,
      target: p.target, tz: p.tz, cut: p.cut, ships: p.ships, closed: p.closed, pad: p.pad, note: str(doc.note), after: str(doc.after), methods: {},
    };
    mids(doc).forEach(function (id) { var r = rowOf(doc.methods[id]); if (host || r.on) g.methods[id] = r; });
    if (host) { g.live = doc.live === true; g.host = { name: str(doc.host && doc.host.name) }; }
    return g;
  }
  /** What a customer would be sent, from the owner's own copy: the
   *  preview. Null while nothing is switched on. */
  function guestOf(g) {
    var out = clone(g);
    out.role = 'guest'; delete out.host; delete out.live;
    Object.keys(out.methods).forEach(function (id) { if (!out.methods[id].on) delete out.methods[id]; });
    return out;
  }

  /* ------------------------------------------------------------------ *
   * Where things stand - worked out from a VIEW and the time on every
   * read, never stored.
   * ------------------------------------------------------------------ */

  function state(g, nowMs) {
    var p = normal(g), rows = [];
    Object.keys(isObj(g.methods) ? g.methods : {}).forEach(function (id) {
      var m = g.methods[id], c = cutoffOf(p, m), a = arrival(p, m, nowMs);
      rows.push({
        mid: id, name: m.name, kind: m.kind, handle: m.handle, days: m.days, sat: m.sat, on: m.on, at: m.at, c: c,
        open: Boolean(c && nowMs < c.at), left: c ? c.at - nowMs : 0,
        now: a, inTime: Boolean(a && a.arrive <= limitDay(p, m)),
      });
    });
    rows.sort(function (x, y) {
      var a = x.c ? x.c.at : Infinity, b = y.c ? y.c.at : Infinity;
      return a !== b ? a - b : (x.at !== y.at ? x.at - y.at : (x.mid < y.mid ? -1 : 1));
    });
    var on = rows.filter(function (r) { return r.on; });
    var open = on.filter(function (r) { return r.open; });
    var today = localOf(nowMs, p.tz).day;
    return {
      rows: rows, on: on, open: open, next: open[0] || null, last: open[open.length - 1] || null,
      over: on.length > 0 && !open.length, n: rows.length, today: today, past: Boolean(p.target) && today > p.target,
      daysTo: p.target ? daysBetween(today, p.target) : 0, zone: zoneName(p.tz, nowMs), p: p,
    };
  }
  /** A string that changes when anything a countdown shows would. */
  function stamp(s) { return s.rows.map(function (r) { return r.mid + (r.open ? '1' : '0') + (r.inTime ? '1' : '0'); }).join(',') + '|' + s.today; }

  /* ------------------------------------------------------------------ *
   * The words
   * ------------------------------------------------------------------ */

  function forWords(g) { return 'in time for ' + (str(g.occasion) || DEFAULT_OCCASION); }
  function headWords(g, s) {
    if (!s.n) return 'Nothing to count down to yet';
    if (s.past) return dayWords(g.target, true) + ' has been and gone';
    if (!s.on.length) return 'Every option is switched off';
    if (s.over) return 'Every cut-off has passed';
    return plural(s.open.length, 'option') + ' still open · ' + (s.daysTo === 0 ? 'the day is today' : plural(s.daysTo, 'day') + ' to ' + dayWords(g.target));
  }
  /** One line for the top of a website. */
  function bannerText(g, s) {
    if (!s.on.length) return '';
    if (s.over) return 'Our last order day ' + forWords(g) + ' has passed.' + (g.after ? ' ' + g.after : '');
    var first = s.next, out = 'Order by ' + whenWords(first.c.at, g.tz) + ' ' + forWords(g) + ' (' + first.name + ').';
    if (s.last !== first) out += ' ' + s.last.name + ' until ' + whenWords(s.last.c.at, g.tz) + '.';
    return out;
  }
  /** Every open option, a line each, for a post or an email. */
  function captionText(g, s, link) {
    var out = [];
    if (s.over || !s.on.length) out.push(bannerText(g, s) || str(g.title));
    else {
      out.push('Last days to order ' + forWords(g) + ' from ' + g.title + ':');
      s.on.forEach(function (r) { out.push('- ' + r.name + ': ' + (r.open ? 'order by ' + whenWords(r.c.at, g.tz) : 'closed')); });
      if (g.after) out.push('After that: ' + g.after);
    }
    if (g.note) out.push(g.note);
    if (link) out.push(link);
    return out.join('\n');
  }
  /** An answer to "if I order now, will it get here?" */
  function replyText(g, s) {
    if (!s.on.length) return '';
    var out = ['Thanks for asking! If you order right now:'];
    s.on.forEach(function (r) {
      out.push('- ' + r.name + ': ' + (r.now ? (r.kind === 'pickup' ? 'ready to collect ' : r.kind === 'local' ? 'delivered ' : 'should arrive by ') + dayWords(r.now.arrive) + (r.inTime ? ' - ' + forWords(g) : ' - too late for ' + (g.occasion || DEFAULT_OCCASION)) : 'not available'));
    });
    out.push('These are our best estimates, not a guarantee from the carrier.');
    return out.join('\n');
  }

  /* ------------------------------------------------------------------ *
   * Every change: one door, and only the owner comes through it.
   *
   * act(doc, action, ctx) -> {set: {<key path>: value}, del: [<key path>]}
   * - or it throws the reason (`fail`). An empty answer means "nothing to
   * do". ctx: {now, role: 'host' | 'guest', ids: [fresh option ids]}.
   * ------------------------------------------------------------------ */

  function needMethod(doc, mid) {
    var m = methodOf(doc, mid);
    if (!m) throw fail(404, 'That option isn’t on the plan any more.');
    return m;
  }
  function clashOf(doc, name, but) {
    var key = nameKey(name);
    return mids(doc).filter(function (o) { return o !== but && nameKey(doc.methods[o].name) === key; })[0] || '';
  }
  function same(a, b) { return JSON.stringify(a) === JSON.stringify(b); }

  function act(doc, a, ctx) {
    if (!isObj(a) || typeof a.t !== 'string') throw fail(400, 'That is not something Cutoff can do.');
    if (!ctx || ctx.role !== 'host') throw fail(403, 'Only whoever started the plan can change it.');
    var set = {}, del = [];
    switch (a.t) {
      case 'add': {
        var nm = cleanMethod(a);
        if (mids(doc).length >= LIMITS.methods) throw fail(409, 'This plan is full: ' + LIMITS.methods + ' options.');
        if (clashOf(doc, nm.name, '')) throw fail(409, 'There is already an option called ' + nm.name + '.', { code: 'taken' });
        var id = ctx.ids && ctx.ids[0];
        if (!isMid(id) || methodOf(doc, id)) throw fail(500, 'Try again.');
        nm.on = true; nm.at = ctx.now;
        set['methods.' + id] = nm;
        return { set: set, del: [], made: id };
      }
      case 'edit': {
        var cur = rowOf(needMethod(doc, a.mid)), em = cleanMethod(a);
        if (clashOf(doc, em.name, a.mid)) throw fail(409, 'There is already an option called ' + em.name + '.', { code: 'taken' });
        ['name', 'kind', 'handle', 'days', 'sat'].forEach(function (k) { if (em[k] !== cur[k]) set['methods.' + a.mid + '.' + k] = em[k]; });
        break;
      }
      case 'toggle': {
        var tm = rowOf(needMethod(doc, a.mid));
        if (typeof a.on !== 'boolean') throw fail(400, 'On or off?');
        if (tm.on !== a.on) set['methods.' + a.mid + '.on'] = a.on;
        break;
      }
      case 'remove': {
        needMethod(doc, a.mid);
        del = ['methods.' + a.mid];
        break;
      }
      case 'details': {
        var d = cleanPlan(a, dayFrom(ctx.now));
        Object.keys(d).forEach(function (k) { if (!same(d[k], doc[k])) set[k] = d[k]; });
        if (a.name !== undefined) {
          var n = cleanName(a.name);
          if (!n) throw fail(400, 'Type your first name.');
          if (!doc.host || n !== doc.host.name) set['host.name'] = n;
        }
        break;
      }
      case 'closed': {
        if (!Array.isArray(a.days) || a.days.some(function (x) { return !cleanDay(x); })) throw fail(400, 'Pick a day from the calendar.');
        var days = cleanClosed(a.days);
        if (days.length > LIMITS.closed) throw fail(409, 'That is more than ' + LIMITS.closed + ' closed days.');
        if (!same(days, cleanClosed(doc.closed))) set.closed = days;
        break;
      }
      case 'publish': {
        if (typeof a.on !== 'boolean') throw fail(400, 'On or off?');
        if ((doc.live === true) !== a.on) set.live = a.on;
        break;
      }
      default: throw fail(400, 'That is not something Cutoff can do.');
    }
    return { set: set, del: del };
  }

  /** What `act` answered, applied to a copy. */
  function patch(doc, change) {
    var next = clone(doc);
    Object.keys(change.set || {}).forEach(function (k) { var p = k.split('.'), at = next; for (var i = 0; i < p.length - 1; i++) { if (!isObj(at[p[i]])) at[p[i]] = {}; at = at[p[i]]; } at[p[p.length - 1]] = clone(change.set[k]); });
    (change.del || []).forEach(function (k) { var p = k.split('.'), at = next; for (var i = 0; i < p.length - 1; i++) { if (!isObj(at[p[i]])) return; at = at[p[i]]; } delete at[p[p.length - 1]]; });
    return next;
  }

  return {
    LIMITS: LIMITS, KINDS: KINDS, PRESETS: PRESETS, ZONES: ZONES, DOWS: DOWS, DOWS_LONG: DOWS_LONG,
    DEFAULT_ZONE: DEFAULT_ZONE, DEFAULT_CUT: DEFAULT_CUT, DEFAULT_SHIPS: DEFAULT_SHIPS, DEFAULT_TITLE: DEFAULT_TITLE, DEFAULT_OCCASION: DEFAULT_OCCASION, HOLIDAY_NAMES: HOLIDAY_NAMES,
    MINUTE: MINUTE, HOUR: HOUR, DAY: DAY,
    fail: fail, own: own, isObj: isObj, clone: clone, optOf: optOf, kindOf: kindOf, isInt: isInt,
    str: str, line: line, esc: esc, refuse: refuse, field: field, cleanName: cleanName, nameKey: nameKey, plural: plural,
    isPlanId: isPlanId, isMid: isMid, newMid: newMid, shopLink: shopLink, parseLink: parseLink,
    cleanDay: cleanDay, dayFrom: dayFrom, addDays: addDays, dowOf: dowOf, daysBetween: daysBetween, dayWords: dayWords, expired: expired,
    holidays: holidays, holidayName: holidayName,
    isZone: isZone, localOf: localOf, offsetAt: offsetAt, instantOf: instantOf, zoneName: zoneName, timeWords: timeWords, timeField: timeField, cleanCut: cleanCut, whenWords: whenWords, leftWords: leftWords,
    cleanShips: cleanShips, cleanClosed: cleanClosed, defaultTarget: defaultTarget, cleanPlan: cleanPlan, cleanMethod: cleanMethod, methodOf: methodOf, mids: mids, starter: starter,
    normal: normal, shopDay: shopDay, carrierDay: carrierDay, nextShopDay: nextShopDay, limitDay: limitDay, arrival: arrival, cutoffOf: cutoffOf, workingOf: workingOf,
    rowOf: rowOf, view: view, guestOf: guestOf, state: state, stamp: stamp,
    forWords: forWords, headWords: headWords, bannerText: bannerText, captionText: captionText, replyText: replyText,
    act: act, patch: patch,
  };
});
