/* Seated - what this phone keeps, in one module. The page never touches
 * storage itself.
 *
 *   seated-list-v1   the plans this phone hosts: [{id, title}] - the ids
 *                    alone open nothing (the host's key is an HttpOnly
 *                    cookie the page cannot read)
 *   seated-see-v1    the charts opened here from a guests' link:
 *                    [{id, k, title}] - so the chart opens again without
 *                    hunting for the message
 *   seated-prefs-v1  {name (the first name last used), cur (the plan on
 *                    screen), tab}
 *   seated-last-v1   the last copy of the plan on screen, as the server
 *                    sent it to THIS phone - so who sits where still opens
 *                    with no signal. One plan, replaced by the next.
 *
 * A change is NOT kept here for later: moving someone needs the network,
 * and the page says so.
 *
 * localStorage, every access guarded: in a private window or with storage
 * blocked it works in memory.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./seated-core'));
  else root.SeatedStore = factory(root.SeatedCore);
}(typeof self !== 'undefined' ? self : this, function (C) {
  'use strict';

  var KEYS = { list: 'seated-list-v1', see: 'seated-see-v1', prefs: 'seated-prefs-v1', last: 'seated-last-v1' };
  var MAX = 30, MAX_SEE = 10;
  var TABS = ['chart', 'guests', 'wishes', 'more'];

  function cleanList(v) {
    var seen = {};
    return (Array.isArray(v) ? v : []).filter(function (g) { if (!g || !C.isPlanId(g.id) || seen[g.id]) return false; seen[g.id] = 1; return true; }).slice(0, MAX).map(function (g) {
      return { id: g.id, title: C.line(g.title, C.LIMITS.title) };
    });
  }
  function cleanSee(v) {
    var seen = {};
    return (Array.isArray(v) ? v : []).filter(function (m) {
      if (!m || !C.isPlanId(m.id) || !C.isKey(m.k) || seen[m.id]) return false;
      seen[m.id] = 1; return true;
    }).slice(0, MAX_SEE).map(function (m) { return { id: m.id, k: m.k, title: C.line(m.title, C.LIMITS.title) }; });
  }
  function cleanPrefs(v) {
    var o = v && typeof v === 'object' ? v : {};
    return { name: C.cleanName(o.name), cur: C.isPlanId(o.cur) ? o.cur : '', tab: TABS.indexOf(o.tab) >= 0 ? o.tab : '' };
  }
  /** The last copy: kept only if it still has the shape of a plan. */
  function cleanLast(v) {
    var o = v && typeof v === 'object' ? v : {}, g = o.g;
    if (!g || typeof g !== 'object' || !C.isPlanId(g.id) || !C.isObj(g.tables) || !C.isObj(g.guests) || !C.isObj(g.host) || (g.role !== 'host' && g.role !== 'guest')) return null;
    return { g: g, at: typeof o.at === 'number' && o.at > 0 ? o.at : 0 };
  }

  /** A backend: `ls` is window.localStorage (or a stand-in); anything that
   *  throws falls back to memory. */
  function create(ls) {
    var mem = {}, ok = true;
    try { var k = '__seated_probe'; ls.setItem(k, '1'); ls.removeItem(k); } catch (e) { ok = false; }
    function get(key) { if (ok) { try { return ls.getItem(key); } catch (e) { ok = false; } } return Object.prototype.hasOwnProperty.call(mem, key) ? mem[key] : null; }
    function set(key, val) { mem[key] = val; if (ok) { try { ls.setItem(key, val); } catch (e) { ok = false; } } }
    function del(key) { delete mem[key]; if (ok) { try { ls.removeItem(key); } catch (e) { ok = false; } } }
    function read(key) { try { return JSON.parse(get(key)); } catch (e) { return null; } }
    return {
      getList: function () { return cleanList(read(KEYS.list)); },
      putList: function (v) { set(KEYS.list, JSON.stringify(cleanList(v))); },
      getSee: function () { return cleanSee(read(KEYS.see)); },
      putSee: function (v) { set(KEYS.see, JSON.stringify(cleanSee(v))); },
      getPrefs: function () { return cleanPrefs(read(KEYS.prefs)); },
      putPrefs: function (v) { set(KEYS.prefs, JSON.stringify(cleanPrefs(v))); },
      getLast: function () { return cleanLast(read(KEYS.last)); },
      putLast: function (g, at) { var c = cleanLast({ g: g, at: at }); if (c) set(KEYS.last, JSON.stringify(c)); },
      clearLast: function () { del(KEYS.last); },
      persistent: function () { return ok; },
    };
  }
  function local() { var ls = null; try { ls = window.localStorage; } catch (e) { ls = null; } return create(ls || { setItem: function () { throw new Error('none'); } }); }

  return { KEYS: KEYS, TABS: TABS, MAX: MAX, MAX_SEE: MAX_SEE, create: create, local: local, cleanList: cleanList, cleanSee: cleanSee, cleanPrefs: cleanPrefs, cleanLast: cleanLast };
}));
