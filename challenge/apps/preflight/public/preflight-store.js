/* Preflight - what this device keeps, in one module. The page never
 * touches storage itself.
 *
 *   preflight-sent-v1    the hand-offs sent from here: [{id, title}] - the
 *                        ids alone open nothing (the key is an HttpOnly
 *                        cookie the page cannot read)
 *   preflight-got-v1     the hand-offs opened here from a link:
 *                        [{id, k, title}] - so it opens again tomorrow
 *                        without hunting for the message
 *   preflight-prefs-v1   {name} - the first name last used
 *
 * NEVER A PAYMENT FILE, a record, a check result or a fingerprint: a file
 * is read, checked and forgotten when the page closes.
 *
 * localStorage, every access guarded: in a private window or with storage
 * blocked it works in memory.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./preflight-core'));
  else root.PreflightStore = factory(root.PreflightCore);
}(typeof self !== 'undefined' ? self : this, function (C) {
  'use strict';

  var KEYS = { sent: 'preflight-sent-v1', got: 'preflight-got-v1', prefs: 'preflight-prefs-v1' };
  var MAX = 40, MAX_GOT = 20;
  var TABS = ['check', 'handoffs', 'rules'];

  function cleanSent(v) {
    var seen = {};
    return (Array.isArray(v) ? v : []).filter(function (g) { if (!g || !C.isId(g.id) || seen[g.id]) return false; seen[g.id] = 1; return true; }).slice(0, MAX).map(function (g) {
      return { id: g.id, title: C.cleanTitle(g.title) };
    });
  }
  function cleanGot(v) {
    var seen = {};
    return (Array.isArray(v) ? v : []).filter(function (m) {
      if (!m || !C.isId(m.id) || !C.isKey(m.k) || seen[m.id]) return false;
      seen[m.id] = 1; return true;
    }).slice(0, MAX_GOT).map(function (m) { return { id: m.id, k: m.k, title: C.cleanTitle(m.title) }; });
  }
  function cleanPrefs(v) {
    var o = v && typeof v === 'object' ? v : {};
    return { name: C.cleanName(o.name) };
  }

  /** A backend: `ls` is window.localStorage (or a stand-in); anything that
   *  throws falls back to memory. */
  function create(ls) {
    var mem = {}, ok = true;
    try { var k = '__preflight_probe'; ls.setItem(k, '1'); ls.removeItem(k); } catch (e) { ok = false; }
    function get(key) { if (ok) { try { return ls.getItem(key); } catch (e) { ok = false; } } return Object.prototype.hasOwnProperty.call(mem, key) ? mem[key] : null; }
    function set(key, val) { mem[key] = val; if (ok) { try { ls.setItem(key, val); } catch (e) { ok = false; } } }
    function read(key) { try { return JSON.parse(get(key)); } catch (e) { return null; } }
    return {
      getSent: function () { return cleanSent(read(KEYS.sent)); },
      putSent: function (v) { set(KEYS.sent, JSON.stringify(cleanSent(v))); },
      getGot: function () { return cleanGot(read(KEYS.got)); },
      putGot: function (v) { set(KEYS.got, JSON.stringify(cleanGot(v))); },
      getPrefs: function () { return cleanPrefs(read(KEYS.prefs)); },
      putPrefs: function (v) { set(KEYS.prefs, JSON.stringify(cleanPrefs(v))); },
      persistent: function () { return ok; },
    };
  }
  function local() { var ls = null; try { ls = window.localStorage; } catch (e) { ls = null; } return create(ls || { setItem: function () { throw new Error('none'); } }); }

  return { KEYS: KEYS, TABS: TABS, MAX: MAX, MAX_GOT: MAX_GOT, create: create, local: local, cleanSent: cleanSent, cleanGot: cleanGot, cleanPrefs: cleanPrefs };
}));
