/* Payee - what this phone keeps, in one module. The page never touches
 * storage itself.
 *
 *   payee-list-v1   the books this phone started: [{id, title}] - the ids
 *                   alone open nothing (the key is an HttpOnly cookie the
 *                   page cannot read)
 *   payee-join-v1   the links opened here: [{id, kind, pid, k, title}] -
 *                   kind 'w' is one payee's own link (with their id),
 *                   kind 'r' the read-only link for an accountant
 *   payee-prefs-v1  {name (the first name last used), cur (the book on
 *                   screen), tab}
 *   payee-last-v1   the last copy of what was on screen, as the server
 *                   sent it to THIS phone - so it still opens with no
 *                   signal. One book, replaced by the next.
 *
 * A change is NOT kept here for later: it needs the network, and the page
 * says so.
 *
 * localStorage, every access guarded: in a private window or with storage
 * blocked it works in memory.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./payee-core'));
  else root.PayeeStore = factory(root.PayeeCore);
}(typeof self !== 'undefined' ? self : this, function (C) {
  'use strict';

  var KEYS = { list: 'payee-list-v1', join: 'payee-join-v1', prefs: 'payee-prefs-v1', last: 'payee-last-v1' };
  var MAX = 30, MAX_JOIN = 20;
  var TABS = ['today', 'payees', 'forms', 'more'];

  function cleanList(v) {
    var seen = {};
    return (Array.isArray(v) ? v : []).filter(function (g) { if (!g || !C.isBookId(g.id) || seen[g.id]) return false; seen[g.id] = 1; return true; }).slice(0, MAX).map(function (g) {
      return { id: g.id, title: C.line(g.title, C.LIMITS.title) };
    });
  }
  function cleanJoin(v) {
    var seen = {};
    return (Array.isArray(v) ? v : []).filter(function (m) {
      if (!m || !C.isBookId(m.id) || !C.isKey(m.k) || (m.kind !== 'w' && m.kind !== 'r')) return false;
      if (m.kind === 'w' && !C.isPid(m.pid)) return false;
      var key = m.id + ':' + m.kind + ':' + (m.kind === 'w' ? m.pid : '');
      if (seen[key]) return false;
      seen[key] = 1; return true;
    }).slice(0, MAX_JOIN).map(function (m) { return { id: m.id, kind: m.kind, pid: m.kind === 'w' ? m.pid : '', k: m.k, title: C.line(m.title, C.LIMITS.title) }; });
  }
  function cleanPrefs(v) {
    var o = v && typeof v === 'object' ? v : {};
    return { name: C.cleanName(o.name), cur: C.isBookId(o.cur) ? o.cur : '', tab: TABS.indexOf(o.tab) >= 0 ? o.tab : '' };
  }
  /** The last copy: kept only if it still has the shape of a book (or of
   *  one payee's row). */
  function cleanLast(v) {
    var o = v && typeof v === 'object' ? v : {}, g = o.g;
    if (!g || typeof g !== 'object' || !C.isBookId(g.id) || !C.isObj(g.host)) return null;
    if (g.role === 'payee') { if (!C.isObj(g.p) || !C.isPid(g.me)) return null; }
    else if ((g.role !== 'host' && g.role !== 'reader') || !C.isObj(g.payees)) return null;
    return { g: g, at: typeof o.at === 'number' && o.at > 0 ? o.at : 0 };
  }

  /** A backend: `ls` is window.localStorage (or a stand-in); anything that
   *  throws falls back to memory. */
  function create(ls) {
    var mem = {}, ok = true;
    try { var k = '__payee_probe'; ls.setItem(k, '1'); ls.removeItem(k); } catch (e) { ok = false; }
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
