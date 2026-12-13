// What Fluent keeps on the device, and nothing else touches storage:
//
//   fluent-progress-v1  the learner's progress (FluentCore.clean's shape)
//   fluent-drafts-v1    rewrites typed into prompt exercises, so a draft
//                       survives a reload: {<exercise id>: text}
//
// Storage can be missing or refuse (private windows, blocked site data), so
// every read and write is wrapped, and the page works from memory without it.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./fluent-core'));
  else root.FluentStore = factory(root.FluentCore);
}(typeof self !== 'undefined' ? self : this, function (Core) {
  'use strict';
  var KEYS = { progress: 'fluent-progress-v1', drafts: 'fluent-drafts-v1' };
  var MAX_DRAFT = 6000, MAX_DRAFTS = 40;

  function cleanDrafts(raw) {
    var out = {}, n = 0;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
    Object.keys(raw).forEach(function (k) {
      if (n >= MAX_DRAFTS || !/^[a-z0-9][a-z0-9-]{0,39}$/.test(k) || typeof raw[k] !== 'string' || !raw[k]) return;
      out[k] = raw[k].slice(0, MAX_DRAFT); n += 1;
    });
    return out;
  }

  function create(storage) {
    var mem = {}, live = true;
    function read(key) {
      var v;
      // Storage that refuses: what this visit has written so far.
      try { v = storage.getItem(key); } catch (e) { return own(mem, key) ? mem[key] : null; }
      // A damaged record is a fresh start, not a crash.
      try { return v == null ? null : JSON.parse(v); } catch (e2) { return null; }
    }
    function own(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }
    function write(key, value) {
      mem[key] = value;
      try { storage.setItem(key, JSON.stringify(value)); live = true; } catch (e) { live = false; }
    }
    function drop(key) { delete mem[key]; try { storage.removeItem(key); } catch (e) { live = false; } }
    return {
      getProgress: function () { return Core.clean(read(KEYS.progress)); },
      putProgress: function (p) { write(KEYS.progress, Core.clean(p)); },
      getDrafts: function () { return cleanDrafts(read(KEYS.drafts)); },
      putDraft: function (id, text) {
        var d = cleanDrafts(read(KEYS.drafts));
        if (text) d[id] = String(text).slice(0, MAX_DRAFT); else delete d[id];
        write(KEYS.drafts, cleanDrafts(d));
      },
      reset: function () { drop(KEYS.progress); drop(KEYS.drafts); },
      /** False once a write has been refused: the page then says progress
       *  will last only until the tab closes. */
      persistent: function () { return live; },
    };
  }
  return { KEYS: KEYS, MAX_DRAFT: MAX_DRAFT, MAX_DRAFTS: MAX_DRAFTS, create: create, cleanDrafts: cleanDrafts };
}));
