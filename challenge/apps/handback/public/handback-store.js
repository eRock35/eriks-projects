/* Handback - what this phone keeps, in one module. The page never touches
 * storage itself.
 *
 *   handback-list-v1   the registers this phone keeps: [{id, title}] - the
 *                      ids alone open nothing (the keeper's key is an
 *                      HttpOnly cookie the page cannot read)
 *   handback-mine-v1   the kit lists opened here from a person's own link:
 *                      [{id, pid, k, title, name}] - so the list opens
 *                      again without hunting for the message
 *   handback-prefs-v1  {name (the first name last used), cur (the register
 *                      on screen), tab}
 *   handback-last-v1   the last copy of the register on screen, as the
 *                      server sent it to THIS phone - so who has what
 *                      still opens in a stockroom with no signal. One
 *                      register, replaced by the next.
 *
 * A change is NOT kept here for later: checking something in needs the
 * network, and the page says so.
 *
 * localStorage, every access guarded: in a private window or with storage
 * blocked it works in memory.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./handback-core'));
  else root.HandbackStore = factory(root.HandbackCore);
}(typeof self !== 'undefined' ? self : this, function (C) {
  'use strict';

  var KEYS = { list: 'handback-list-v1', mine: 'handback-mine-v1', prefs: 'handback-prefs-v1', last: 'handback-last-v1' };
  var MAX = 30, MAX_MINE = 10;
  var TABS = ['now', 'kit', 'people', 'more'];

  function cleanList(v) {
    var seen = {};
    return (Array.isArray(v) ? v : []).filter(function (g) { if (!g || !C.isGid(g.id) || seen[g.id]) return false; seen[g.id] = 1; return true; }).slice(0, MAX).map(function (g) {
      return { id: g.id, title: C.line(g.title, C.LIMITS.title) };
    });
  }
  function cleanMine(v) {
    var seen = {};
    return (Array.isArray(v) ? v : []).filter(function (m) {
      if (!m || !C.isGid(m.id) || !C.isPid(m.pid) || !C.isKey(m.k) || seen[m.id + m.pid]) return false;
      seen[m.id + m.pid] = 1; return true;
    }).slice(0, MAX_MINE).map(function (m) { return { id: m.id, pid: m.pid, k: m.k, title: C.line(m.title, C.LIMITS.title), name: C.line(m.name, C.LIMITS.person) }; });
  }
  function cleanPrefs(v) {
    var o = v && typeof v === 'object' ? v : {};
    return { name: C.cleanName(o.name), cur: C.isGid(o.cur) ? o.cur : '', tab: TABS.indexOf(o.tab) >= 0 ? o.tab : '' };
  }
  /** The last copy: kept only if it still has the shape of a register. */
  function cleanLast(v) {
    var o = v && typeof v === 'object' ? v : {}, g = o.g;
    if (!g || typeof g !== 'object' || !C.isGid(g.id) || !C.isObj(g.people) || !C.isObj(g.items) || !C.isObj(g.you) || !C.isObj(g.host) || (g.role !== 'host' && g.role !== 'holder')) return null;
    return { g: g, at: typeof o.at === 'number' && o.at > 0 ? o.at : 0 };
  }

  /** A backend: `ls` is window.localStorage (or a stand-in); anything that
   *  throws falls back to memory. */
  function create(ls) {
    var mem = {}, ok = true;
    try { var k = '__handback_probe'; ls.setItem(k, '1'); ls.removeItem(k); } catch (e) { ok = false; }
    function get(key) { if (ok) { try { return ls.getItem(key); } catch (e) { ok = false; } } return Object.prototype.hasOwnProperty.call(mem, key) ? mem[key] : null; }
    function set(key, val) { mem[key] = val; if (ok) { try { ls.setItem(key, val); } catch (e) { ok = false; } } }
    function del(key) { delete mem[key]; if (ok) { try { ls.removeItem(key); } catch (e) { ok = false; } } }
    function read(key) { try { return JSON.parse(get(key)); } catch (e) { return null; } }
    return {
      getList: function () { return cleanList(read(KEYS.list)); },
      putList: function (v) { set(KEYS.list, JSON.stringify(cleanList(v))); },
      getMine: function () { return cleanMine(read(KEYS.mine)); },
      putMine: function (v) { set(KEYS.mine, JSON.stringify(cleanMine(v))); },
      getPrefs: function () { return cleanPrefs(read(KEYS.prefs)); },
      putPrefs: function (v) { set(KEYS.prefs, JSON.stringify(cleanPrefs(v))); },
      getLast: function () { return cleanLast(read(KEYS.last)); },
      putLast: function (g, at) { var c = cleanLast({ g: g, at: at }); if (c) set(KEYS.last, JSON.stringify(c)); },
      clearLast: function () { del(KEYS.last); },
      persistent: function () { return ok; },
    };
  }
  function local() { var ls = null; try { ls = window.localStorage; } catch (e) { ls = null; } return create(ls || { setItem: function () { throw new Error('none'); } }); }

  return { KEYS: KEYS, TABS: TABS, MAX: MAX, MAX_MINE: MAX_MINE, create: create, local: local, cleanList: cleanList, cleanMine: cleanMine, cleanPrefs: cleanPrefs, cleanLast: cleanLast };
}));
