/* Seated - the made-up dinner behind "See one half-sorted". Built by the
 * same rules as a real one (SeatedCore.act), held in memory only, and
 * never sent anywhere. Every name is invented.
 *
 * Christmas dinner at Ada's: thirteen people, a long table for ten with a
 * seat at each end and a round kids' table. Grandma Rose is locked at the
 * head and the three kids at their own table. Five wishes: three couples
 * together, Great-aunt Bea beside Rose - and Rob kept away from Uncle Jim.
 * Everyone was sat down in the order they were typed, so three wishes are
 * broken - until "Seat everyone" is tapped.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./seated-core'));
  else root.SeatedDemo = factory(root.SeatedCore);
}(typeof self !== 'undefined' ? self : this, function (C) {
  'use strict';

  var NOW = Date.parse('2026-12-04T15:00:00Z');
  var SEED = 20261225;
  var LIST = 'The Okafors: Ada & Chidi, Zora, Kai\nGrandma Rose\nUncle Jim & Aunt Mel\nRob + Priya\nGreat-aunt Bea\nTess\nGrandpa Joe\nMilo';
  // Who sits where to begin with: the big table in the order typed.
  var BIG = ['Grandma Rose', 'Ada', 'Uncle Jim', 'Rob', 'Tess', 'Great-aunt Bea', 'Chidi', 'Priya', 'Aunt Mel', 'Grandpa Joe'];
  var KIDS = ['Zora', 'Kai', 'Milo'];

  function build() {
    var n = 0;
    function ctx() {
      var ids = [];
      for (var i = 0; i < 60; i++) { n++; ids.push('x' + String(n).padStart(8, '0')); }
      return { now: NOW + n, seed: SEED, ids: ids, keys: ['demokeydemokeydemokey0'] };
    }
    var doc = { id: 'DEMOdemoDEMOdemo', title: 'Christmas dinner', when: 'Friday the 25th, four o’clock', v: 1, share: 'demokeydemokeydemokey1', host: { name: 'Ada' }, tables: {}, guests: {}, rules: {}, updatedAt: new Date(NOW).toISOString() };
    function act(a) { doc = C.patch(doc, C.act(doc, a, ctx())); }
    function gid(name) { return C.guestIds(doc).filter(function (id) { return doc.guests[id].name === name; })[0]; }
    act({ t: 'addtable', name: 'The big table', shape: 'heads', seats: 10 });
    act({ t: 'addtable', name: 'Kids’ table', shape: 'round', seats: 4 });
    var p = C.parseGuests(LIST);
    act({ t: 'addguests', guests: p.guests, pairs: p.pairs });
    act({ t: 'addrule', w: 'with', a: gid('Great-aunt Bea'), b: gid('Grandma Rose') });
    act({ t: 'addrule', w: 'apart', a: gid('Rob'), b: gid('Uncle Jim') });
    var t = C.tableIds(doc);
    BIG.forEach(function (name, i) { act({ t: 'seat', gid: gid(name), tid: t[0], seat: i }); });
    KIDS.forEach(function (name, i) { act({ t: 'seat', gid: gid(name), tid: t[1], seat: i }); });
    act({ t: 'lock', gid: gid('Grandma Rose'), on: 1 });
    KIDS.forEach(function (name) { act({ t: 'lock', gid: gid(name), on: 1 }); });
    doc.v = 30;
    return doc;
  }

  return { NOW: NOW, SEED: SEED, LIST: LIST, build: build };
}));
