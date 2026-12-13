/* Cutoff - what this phone keeps, in one module. The page never touches
 * storage itself.
 *
 *   cutoff-list-v1   the plans this phone started: [{id, title}] - the ids
 *                    alone change nothing (the key is an HttpOnly cookie
 *                    the page cannot read)
 *   cutoff-join-v1   the shops' pages opened here: [{id, title}]
 *   cutoff-prefs-v1  {name (the first name last used), cur (the plan on
 *                    screen), tab}
 *   cutoff-last-v1   the last copy of what was on screen, as the server
 *                    sent it to THIS phone - so it still opens with no
 *                    signal. One plan, replaced by the next.
 *
 * A change is NOT kept here for later: it needs the network, and the page
 * says so.
 *
 * localStorage, every access guarded: in a private window or with storage
 * blocked it works in memory.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./cutoff-core'));
  else root.CutoffStore = factory(root.CutoffCore);
}(typeof self !== 'undefined' ? self : this, function (C) {
  'use strict';

  var KEYS = { list: 'cutoff-list-v1', join: 'cutoff-join-v1', prefs: 'cutoff-prefs-v1', last: 'cutoff-last-v1' };
  var MAX = 30, MAX_JOIN = 20;
  var TABS = ['dates', 'options', 'share', 'more'];

  function cleanList(v, max) {
    var seen = {};
    return (Array.isArray(v) ? v : []).filter(function (g) { if (!g || !C.isPlanId(g.id) || seen[g.id]) return false; seen[g.id] = 1; return true; }).slice(0, max || MAX).map(function (g) {
      return { id: g.id, title: C.line(g.title, C.LIMITS.title) };
    });
  }
  function cleanJoin(v) { return cleanList(v, MAX_JOIN); }
  function cleanPrefs(v) {
    var o = v && typeof v === 'object' ? v : {};
    return { name: C.cleanName(o.name), cur: C.isPlanId(o.cur) ? o.cur : '', tab: TABS.indexOf(o.tab) >= 0 ? o.tab : '' };
  }
  /** The last copy: kept only if it still has the shape of a plan. */
  function cleanLast(v) {
    var o = v && typeof v === 'object' ? v : {}, g = o.g;
    if (!g || typeof g !== 'object' || !C.isPlanId(g.id) || !C.isObj(g.methods) || (g.role !== 'host' && g.role !== 'guest')) return null;
    if (g.role === 'host' && !C.isObj(g.host)) return null;
    return { g: g, at: typeof o.at === 'number' && o.at > 0 ? o.at : 0 };
  }

  /** A backend: `ls` is window.localStorage (or a stand-in); anything that
   *  throws falls back to memory. */
  function create(ls) {
    var mem = {}, ok = true;
    try { var k = '__cutoff_probe'; ls.setItem(k, '1'); ls.removeItem(k); } catch (e) { ok = false; }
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
      persistent: function () { return ok; },
    };
  }
  function local() { var ls = null; try { ls = window.localStorage; } catch (e) { ls = null; } return create(ls || { setItem: function () { throw new Error('none'); } }); }

  return { KEYS: KEYS, TABS: TABS, MAX: MAX, MAX_JOIN: MAX_JOIN, create: create, local: local, cleanList: cleanList, cleanJoin: cleanJoin, cleanPrefs: cleanPrefs, cleanLast: cleanLast };
}));
