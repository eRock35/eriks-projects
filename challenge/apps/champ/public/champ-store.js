/* Champ - what this phone keeps, in one module. The page never touches
 * storage itself.
 *
 *   champ-list-v1   the tournaments this phone has opened: [{id, title,
 *                   game, format, role}] - the ids alone open nothing (the
 *                   browser's key is an HttpOnly cookie the page cannot
 *                   read)
 *   champ-prefs-v1  {name (the first name last used), cur (the tournament
 *                   on screen), tab}
 *   champ-last-v1   the last copy of the tournament on screen, as the
 *                   server sent it to THIS phone - so the bracket still
 *                   opens in a garage with no signal. One tournament,
 *                   replaced by the next.
 *
 * A result is NOT kept here for later: recording one needs the network,
 * and the page says so.
 *
 * localStorage, every access wrapped: in a private window or with storage
 * blocked it works in memory.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./champ-core'));
  else root.ChampStore = factory(root.ChampCore);
}(typeof self !== 'undefined' ? self : this, function (C) {
  'use strict';

  var KEYS = { list: 'champ-list-v1', prefs: 'champ-prefs-v1', last: 'champ-last-v1' };
  var MAX = 30;
  var TABS = ['now', 'draw', 'players', 'more'];

  function cleanList(v) {
    var seen = {};
    return (Array.isArray(v) ? v : []).filter(function (g) { if (!g || !C.isGid(g.id) || seen[g.id]) return false; seen[g.id] = 1; return true; }).slice(0, MAX).map(function (g) {
      return { id: g.id, title: C.line(g.title, C.LIMITS.title), game: C.line(g.game, C.LIMITS.game), format: g.format === 'rr' ? 'rr' : 'ko', role: g.role === 'host' ? 'host' : 'member' };
    });
  }
  function cleanPrefs(v) {
    var o = v && typeof v === 'object' ? v : {};
    return { name: C.cleanName(o.name), cur: C.isGid(o.cur) ? o.cur : '', tab: TABS.indexOf(o.tab) >= 0 ? o.tab : '' };
  }
  /** The last copy: kept only if it still has the shape of a tournament. */
  function cleanLast(v) {
    var o = v && typeof v === 'object' ? v : {}, g = o.g;
    if (!g || typeof g !== 'object' || !C.isGid(g.id) || !C.isCode(g.code) || !C.isObj(g.players) || !Array.isArray(g.order) || !C.isObj(g.res) || !C.isObj(g.on) || !C.isObj(g.you) || (g.role !== 'host' && g.role !== 'member')) return null;
    return { g: g, at: typeof o.at === 'number' && o.at > 0 ? o.at : 0 };
  }

  /** A backend: `ls` is window.localStorage (or a stand-in); anything that
   *  throws falls back to memory. */
  function create(ls) {
    var mem = {}, ok = true;
    try { var k = '__champ_probe'; ls.setItem(k, '1'); ls.removeItem(k); } catch (e) { ok = false; }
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
      clearAll: function () { Object.keys(KEYS).forEach(function (k) { del(KEYS[k]); }); },
    };
  }
  function local() { try { return create(window.localStorage); } catch (e) { return create(null); } }

  return { KEYS: KEYS, MAX: MAX, TABS: TABS, create: create, local: local, cleanList: cleanList, cleanPrefs: cleanPrefs, cleanLast: cleanLast };
}));
