/* Shred - what this phone keeps, in one module. The page never touches
 * storage itself.
 *
 *   shred-list-v1   the schedules this phone keeps: [{id, title}] - the
 *                   ids alone open nothing (the keeper's key is an
 *                   HttpOnly cookie the page cannot read)
 *   shred-mine-v1   the lists opened here from an owner's own link:
 *                   [{id, pid, k, title, name}] - so the list opens again
 *                   without hunting for the message
 *   shred-oks-v1    the schedules opened here from the approver's link:
 *                   [{id, k, title}]
 *   shred-prefs-v1  {name (the first name last used), cur (the schedule
 *                   on screen), tab}
 *   shred-last-v1   the last copy of the schedule on screen, as the server
 *                   sent it to THIS phone - so what is due still opens
 *                   with no signal. One schedule, replaced by the next.
 *
 * A change is NOT kept here for later: recording a clear-out needs the
 * network, and the page says so.
 *
 * localStorage, every access guarded: in a private window or with storage
 * blocked it works in memory.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./shred-core'));
  else root.ShredStore = factory(root.ShredCore);
}(typeof self !== 'undefined' ? self : this, function (C) {
  'use strict';

  var KEYS = { list: 'shred-list-v1', mine: 'shred-mine-v1', oks: 'shred-oks-v1', prefs: 'shred-prefs-v1', last: 'shred-last-v1' };
  var MAX = 30, MAX_MINE = 10;
  var TABS = ['now', 'plan', 'people', 'more'];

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
  function cleanOks(v) {
    var seen = {};
    return (Array.isArray(v) ? v : []).filter(function (m) { if (!m || !C.isGid(m.id) || !C.isKey(m.k) || seen[m.id]) return false; seen[m.id] = 1; return true; })
      .slice(0, MAX_MINE).map(function (m) { return { id: m.id, k: m.k, title: C.line(m.title, C.LIMITS.title) }; });
  }
  function cleanPrefs(v) {
    var o = v && typeof v === 'object' ? v : {};
    return { name: C.cleanName(o.name), cur: C.isGid(o.cur) ? o.cur : '', tab: TABS.indexOf(o.tab) >= 0 ? o.tab : '' };
  }
  /** The last copy: kept only if it still has the shape of a schedule. */
  function cleanLast(v) {
    var o = v && typeof v === 'object' ? v : {}, g = o.g;
    if (!g || typeof g !== 'object' || !C.isGid(g.id) || !C.isObj(g.people) || !C.isObj(g.rows) || !Array.isArray(g.ev) || !C.isObj(g.you) || !C.isObj(g.host) || ['host', 'owner', 'approver'].indexOf(g.role) < 0) return null;
    return { g: g, at: typeof o.at === 'number' && o.at > 0 ? o.at : 0 };
  }

  /** A backend: `ls` is window.localStorage (or a stand-in); anything that
   *  throws falls back to memory. */
  function create(ls) {
    var mem = {}, ok = true;
    try { var k = '__shred_probe'; ls.setItem(k, '1'); ls.removeItem(k); } catch (e) { ok = false; }
    function get(key) { if (ok) { try { return ls.getItem(key); } catch (e) { ok = false; } } return Object.prototype.hasOwnProperty.call(mem, key) ? mem[key] : null; }
    function set(key, val) { mem[key] = val; if (ok) { try { ls.setItem(key, val); } catch (e) { ok = false; } } }
    function del(key) { delete mem[key]; if (ok) { try { ls.removeItem(key); } catch (e) { ok = false; } } }
    function read(key) { try { return JSON.parse(get(key)); } catch (e) { return null; } }
    return {
      getList: function () { return cleanList(read(KEYS.list)); },
      putList: function (v) { set(KEYS.list, JSON.stringify(cleanList(v))); },
      getMine: function () { return cleanMine(read(KEYS.mine)); },
      putMine: function (v) { set(KEYS.mine, JSON.stringify(cleanMine(v))); },
      getOks: function () { return cleanOks(read(KEYS.oks)); },
      putOks: function (v) { set(KEYS.oks, JSON.stringify(cleanOks(v))); },
      getPrefs: function () { return cleanPrefs(read(KEYS.prefs)); },
      putPrefs: function (v) { set(KEYS.prefs, JSON.stringify(cleanPrefs(v))); },
      getLast: function () { return cleanLast(read(KEYS.last)); },
      putLast: function (g, at) { var c = cleanLast({ g: g, at: at }); if (c) set(KEYS.last, JSON.stringify(c)); },
      clearLast: function () { del(KEYS.last); },
      persistent: function () { return ok; },
    };
  }
  function local() { var ls = null; try { ls = window.localStorage; } catch (e) { ls = null; } return create(ls || { setItem: function () { throw new Error('none'); } }); }

  return { KEYS: KEYS, TABS: TABS, MAX: MAX, MAX_MINE: MAX_MINE, create: create, local: local, cleanList: cleanList, cleanMine: cleanMine, cleanOks: cleanOks, cleanPrefs: cleanPrefs, cleanLast: cleanLast };
}));
