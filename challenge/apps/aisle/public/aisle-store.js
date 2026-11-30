/* Aisle - what this phone keeps, in one module. The page never touches
 * storage itself.
 *
 *   aisle-list-v1   the counts this phone has opened: [{id, title, role}] -
 *                   the ids alone open nothing (the browser's key is an
 *                   HttpOnly cookie the page cannot read)
 *   aisle-prefs-v1  {name (the first name last used), cur (the count on
 *                   screen), tab}
 *   aisle-last-v1   the last copy of the count on screen, as the server
 *                   sent it to THIS phone - so the list still opens in a
 *                   stock room with no signal. One count, replaced by the
 *                   next.
 *   aisle-queue-v1  numbers counted that have not reached the server yet:
 *                   {id (the count), q: {<item id>: {q, n, again?}}} - the
 *                   latest tap per item. Sent when the signal is back, then
 *                   dropped. One count's worth.
 *
 * localStorage, every access wrapped: in a private window or with storage
 * blocked it works in memory.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./aisle-core'));
  else root.AisleStore = factory(root.AisleCore);
}(typeof self !== 'undefined' ? self : this, function (C) {
  'use strict';

  var KEYS = { list: 'aisle-list-v1', prefs: 'aisle-prefs-v1', last: 'aisle-last-v1', queue: 'aisle-queue-v1' };
  var MAX = 30;
  var TABS = ['count', 'secs', 'check', 'more'];

  function cleanList(v) {
    var seen = {};
    return (Array.isArray(v) ? v : []).filter(function (g) { if (!g || !C.isGid(g.id) || seen[g.id]) return false; seen[g.id] = 1; return true; }).slice(0, MAX).map(function (g) {
      return { id: g.id, title: C.line(g.title, C.LIMITS.title), role: g.role === 'host' ? 'host' : 'member' };
    });
  }
  function cleanPrefs(v) {
    var o = v && typeof v === 'object' ? v : {};
    return { name: C.cleanName(o.name), cur: C.isGid(o.cur) ? o.cur : '', tab: TABS.indexOf(o.tab) >= 0 ? o.tab : '' };
  }
  /** The last copy: kept only if it still has the shape of a count. */
  function cleanLast(v) {
    var o = v && typeof v === 'object' ? v : {}, g = o.g;
    if (!g || typeof g !== 'object' || !C.isGid(g.id) || !C.isCode(g.code) || !C.isObj(g.secs) || !C.isObj(g.items) || !C.isObj(g.cn) || !C.isObj(g.you) || (g.role !== 'host' && g.role !== 'member')) return null;
    return { g: g, at: typeof o.at === 'number' && o.at > 0 ? o.at : 0 };
  }
  /** The numbers waiting for a signal: whole numbers under item ids. */
  function cleanQueue(v) {
    var o = v && typeof v === 'object' ? v : {}, out = { id: C.isGid(o.id) ? o.id : '', q: {} };
    if (!out.id || !C.isObj(o.q)) return { id: '', q: {} };
    Object.keys(o.q).slice(0, C.LIMITS.items).forEach(function (k) {
      var e = o.q[k];
      if (!C.isId(k) || !C.isObj(e)) return;
      var q = C.intIn(e.q, 0, C.LIMITS.qty, null), n = C.intIn(e.n, 1, 9999999999999, 0);
      if (q === null || !n) return;
      out.q[k] = e.again ? { q: q, n: n, again: true } : { q: q, n: n };
    });
    return out;
  }

  /** A backend: `ls` is window.localStorage (or a stand-in); anything that
   *  throws falls back to memory. */
  function create(ls) {
    var mem = {}, ok = true;
    try { var k = '__aisle_probe'; ls.setItem(k, '1'); ls.removeItem(k); } catch (e) { ok = false; }
    function get(key) { if (ok) { try { return ls.getItem(key); } catch (e) { ok = false; } } return Object.prototype.hasOwnProperty.call(mem, key) ? mem[key] : null; }
    function set(key, val) { mem[key] = val; if (ok) { try { ls.setItem(key, val); } catch (e) { ok = false; } } }
    function del(key) { delete mem[key]; if (ok) { try { ls.removeItem(key); } catch (e) { ok = false; } } }
    function json(key) { try { var s = get(key); return s ? JSON.parse(s) : null; } catch (e) { return null; } }
    return {
      persistent: function () { return ok; },
      getList: function () { return cleanList(json(KEYS.list)); },
      putList: function (l) { set(KEYS.list, JSON.stringify(cleanList(l))); },
      getPrefs: function () { return cleanPrefs(json(KEYS.prefs)); },
      putPrefs: function (p) { set(KEYS.prefs, JSON.stringify(cleanPrefs(p))); },
      getLast: function () { return cleanLast(json(KEYS.last)); },
      putLast: function (g, at) { var c = cleanLast({ g: g, at: at }); if (c) set(KEYS.last, JSON.stringify(c)); },
      clearLast: function () { del(KEYS.last); },
      getQueue: function (id) { var q = cleanQueue(json(KEYS.queue)); return q.id === id ? q.q : {}; },
      putQueue: function (id, q) { var c = cleanQueue({ id: id, q: q }); if (Object.keys(c.q).length) set(KEYS.queue, JSON.stringify(c)); else del(KEYS.queue); },
      clearAll: function () { Object.keys(KEYS).forEach(function (k) { del(KEYS[k]); }); },
    };
  }
  function local() { try { return create(window.localStorage); } catch (e) { return create(null); } }

  return { KEYS: KEYS, MAX: MAX, TABS: TABS, create: create, local: local, cleanList: cleanList, cleanPrefs: cleanPrefs, cleanLast: cleanLast, cleanQueue: cleanQueue };
}));
