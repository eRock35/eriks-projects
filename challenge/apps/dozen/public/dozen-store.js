/* Dozen - what this phone keeps, in one module. The page never touches
 * storage itself.
 *
 *   dozen-list-v1   the swaps this phone started: [{id, title}] - the ids
 *                   alone open nothing (the key is an HttpOnly cookie the
 *                   page cannot read)
 *   dozen-join-v1   the swaps opened here from a bakers' link:
 *                   [{id, k, title}] - so the swap opens again without
 *                   hunting for the message
 *   dozen-prefs-v1  {name (the first name last used), cur (the swap on
 *                   screen), tab}
 *   dozen-last-v1   the last copy of the swap on screen, as the server
 *                   sent it to THIS phone - so who is baking what and the
 *                   recipes still open with no signal. One swap, replaced
 *                   by the next.
 *   dozen-took-v1   on the day: which kinds this phone has ticked off as
 *                   collected, {<swap id>: [<baker id>]}. Only ever here -
 *                   it is one person's own checklist.
 *
 * A change is NOT kept here for later: it needs the network, and the page
 * says so.
 *
 * localStorage, every access guarded: in a private window or with storage
 * blocked it works in memory.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./dozen-core'));
  else root.DozenStore = factory(root.DozenCore);
}(typeof self !== 'undefined' ? self : this, function (C) {
  'use strict';

  var KEYS = { list: 'dozen-list-v1', join: 'dozen-join-v1', prefs: 'dozen-prefs-v1', last: 'dozen-last-v1', took: 'dozen-took-v1' };
  var MAX = 30, MAX_JOIN = 10;
  var TABS = ['swap', 'table', 'recipes', 'more'];

  function cleanList(v) {
    var seen = {};
    return (Array.isArray(v) ? v : []).filter(function (g) { if (!g || !C.isSwapId(g.id) || seen[g.id]) return false; seen[g.id] = 1; return true; }).slice(0, MAX).map(function (g) {
      return { id: g.id, title: C.line(g.title, C.LIMITS.title) };
    });
  }
  function cleanJoin(v) {
    var seen = {};
    return (Array.isArray(v) ? v : []).filter(function (m) {
      if (!m || !C.isSwapId(m.id) || !C.isKey(m.k) || seen[m.id]) return false;
      seen[m.id] = 1; return true;
    }).slice(0, MAX_JOIN).map(function (m) { return { id: m.id, k: m.k, title: C.line(m.title, C.LIMITS.title) }; });
  }
  function cleanPrefs(v) {
    var o = v && typeof v === 'object' ? v : {};
    return { name: C.cleanName(o.name), cur: C.isSwapId(o.cur) ? o.cur : '', tab: TABS.indexOf(o.tab) >= 0 ? o.tab : '' };
  }
  /** The last copy: kept only if it still has the shape of a swap. */
  function cleanLast(v) {
    var o = v && typeof v === 'object' ? v : {}, g = o.g;
    if (!g || typeof g !== 'object' || !C.isSwapId(g.id) || !C.isObj(g.bakers) || !C.isObj(g.host) || (g.role !== 'host' && g.role !== 'guest')) return null;
    return { g: g, at: typeof o.at === 'number' && o.at > 0 ? o.at : 0 };
  }

  /** The take-home checklist: at most 12 swaps, each a list of baker ids. */
  function cleanTook(v) {
    var o = v && typeof v === 'object' && !Array.isArray(v) ? v : {}, out = {};
    Object.keys(o).filter(C.isSwapId).slice(-12).forEach(function (id) {
      var seen = {};
      out[id] = (Array.isArray(o[id]) ? o[id] : []).filter(function (b) { if (!C.isBid(b) || seen[b]) return false; seen[b] = 1; return true; }).slice(0, C.LIMITS.bakers);
    });
    return out;
  }

  /** A backend: `ls` is window.localStorage (or a stand-in); anything that
   *  throws falls back to memory. */
  function create(ls) {
    var mem = {}, ok = true;
    try { var k = '__dozen_probe'; ls.setItem(k, '1'); ls.removeItem(k); } catch (e) { ok = false; }
    function get(key) { if (ok) { try { return ls.getItem(key); } catch (e) { ok = false; } } return Object.prototype.hasOwnProperty.call(mem, key) ? mem[key] : null; }
    function set(key, val) { mem[key] = val; if (ok) { try { ls.setItem(key, val); } catch (e) { ok = false; } } }
    function del(key) { delete mem[key]; if (ok) { try { ls.removeItem(key); } catch (e) { ok = false; } } }
    function read(key) { try { return JSON.parse(get(key)); } catch (e) { return null; } }
    return {
      getList: function () { return cleanList(read(KEYS.list)); },
      putList: function (v) { set(KEYS.list, JSON.stringify(cleanList(v))); },
      getJoin: function () { return cleanJoin(read(KEYS.join)); },
      putJoin: function (v) { set(KEYS.join, JSON.stringify(cleanJoin(v))); },
      getPrefs: function () { return cleanPrefs(read(KEYS.prefs)); },
      putPrefs: function (v) { set(KEYS.prefs, JSON.stringify(cleanPrefs(v))); },
      getLast: function () { return cleanLast(read(KEYS.last)); },
      putLast: function (g, at) { var c = cleanLast({ g: g, at: at }); if (c) set(KEYS.last, JSON.stringify(c)); },
      clearLast: function () { del(KEYS.last); },
      getTook: function () { return cleanTook(read(KEYS.took)); },
      putTook: function (v) { set(KEYS.took, JSON.stringify(cleanTook(v))); },
      persistent: function () { return ok; },
    };
  }
  function local() { var ls = null; try { ls = window.localStorage; } catch (e) { ls = null; } return create(ls || { setItem: function () { throw new Error('none'); } }); }

  return { KEYS: KEYS, TABS: TABS, MAX: MAX, MAX_JOIN: MAX_JOIN, create: create, local: local, cleanList: cleanList, cleanJoin: cleanJoin, cleanPrefs: cleanPrefs, cleanLast: cleanLast, cleanTook: cleanTook };
}));
