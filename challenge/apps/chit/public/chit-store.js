/* Chit - what this phone keeps, in one module. The page never touches
 * storage itself.
 *
 *   chit-list-v1    the books this phone started: [{id, title}] - the ids
 *                   alone open nothing (the key is an HttpOnly cookie the
 *                   page cannot read)
 *   chit-join-v1    the tills opened here from a shop's link:
 *                   [{id, k, title}] - so the till opens again tomorrow
 *                   without hunting for the message
 *   chit-cards-v1   the gift cards opened here from their own links:
 *                   [{id, code, title}] - so whoever was given one finds
 *                   it again
 *   chit-prefs-v1   {name (the first name last used), cur (the book on
 *                   screen), tab}
 *
 * No card's balance and no book's numbers are kept here: what is left on a
 * card is always asked of the server, because a copy could be out of date
 * and a till must never take money on an old balance.
 *
 * localStorage, every access guarded: in a private window or with storage
 * blocked it works in memory.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./chit-core'));
  else root.ChitStore = factory(root.ChitCore);
}(typeof self !== 'undefined' ? self : this, function (C) {
  'use strict';

  var KEYS = { list: 'chit-list-v1', join: 'chit-join-v1', cards: 'chit-cards-v1', prefs: 'chit-prefs-v1' };
  var MAX = 30, MAX_JOIN = 10, MAX_CARDS = 20;
  var TABS = ['till', 'cards', 'owed', 'more'];

  function cleanList(v) {
    var seen = {};
    return (Array.isArray(v) ? v : []).filter(function (g) { if (!g || !C.isBookId(g.id) || seen[g.id]) return false; seen[g.id] = 1; return true; }).slice(0, MAX).map(function (g) {
      return { id: g.id, title: C.line(g.title, C.LIMITS.shop) };
    });
  }
  function cleanJoin(v) {
    var seen = {};
    return (Array.isArray(v) ? v : []).filter(function (m) {
      if (!m || !C.isBookId(m.id) || !C.isKey(m.k) || seen[m.id]) return false;
      seen[m.id] = 1; return true;
    }).slice(0, MAX_JOIN).map(function (m) { return { id: m.id, k: m.k, title: C.line(m.title, C.LIMITS.shop) }; });
  }
  function cleanCards(v) {
    var seen = {};
    return (Array.isArray(v) ? v : []).filter(function (m) {
      if (!m || !C.isBookId(m.id) || !C.isCode(m.code) || seen[m.id + m.code]) return false;
      seen[m.id + m.code] = 1; return true;
    }).slice(0, MAX_CARDS).map(function (m) { return { id: m.id, code: m.code, title: C.line(m.title, C.LIMITS.shop) }; });
  }
  function cleanPrefs(v) {
    var o = v && typeof v === 'object' ? v : {};
    return { name: C.cleanName(o.name), cur: C.isBookId(o.cur) ? o.cur : '', tab: TABS.indexOf(o.tab) >= 0 ? o.tab : '' };
  }

  /** A backend: `ls` is window.localStorage (or a stand-in); anything that
   *  throws falls back to memory. */
  function create(ls) {
    var mem = {}, ok = true;
    try { var k = '__chit_probe'; ls.setItem(k, '1'); ls.removeItem(k); } catch (e) { ok = false; }
    function get(key) { if (ok) { try { return ls.getItem(key); } catch (e) { ok = false; } } return Object.prototype.hasOwnProperty.call(mem, key) ? mem[key] : null; }
    function set(key, val) { mem[key] = val; if (ok) { try { ls.setItem(key, val); } catch (e) { ok = false; } } }
    function read(key) { try { return JSON.parse(get(key)); } catch (e) { return null; } }
    return {
      getList: function () { return cleanList(read(KEYS.list)); },
      putList: function (v) { set(KEYS.list, JSON.stringify(cleanList(v))); },
      getJoin: function () { return cleanJoin(read(KEYS.join)); },
      putJoin: function (v) { set(KEYS.join, JSON.stringify(cleanJoin(v))); },
      getCards: function () { return cleanCards(read(KEYS.cards)); },
      putCards: function (v) { set(KEYS.cards, JSON.stringify(cleanCards(v))); },
      getPrefs: function () { return cleanPrefs(read(KEYS.prefs)); },
      putPrefs: function (v) { set(KEYS.prefs, JSON.stringify(cleanPrefs(v))); },
      persistent: function () { return ok; },
    };
  }
  function local() { var ls = null; try { ls = window.localStorage; } catch (e) { ls = null; } return create(ls || { setItem: function () { throw new Error('none'); } }); }

  return { KEYS: KEYS, TABS: TABS, MAX: MAX, MAX_JOIN: MAX_JOIN, MAX_CARDS: MAX_CARDS, create: create, local: local, cleanList: cleanList, cleanJoin: cleanJoin, cleanCards: cleanCards, cleanPrefs: cleanPrefs };
}));
