/* Perch - the made-up household behind "See one mid-December". Built by
 * the same rules as a real one (PerchCore.act), held in memory only, and
 * never sent anywhere. Every name is invented.
 *
 * The Okafors' elf, Pip: started on December 1, a week of nights moved (by
 * Ada or by Chidi), last night missed - and it is now the evening of
 * Tuesday, December 8, with sixteen more nights to go and a goodbye on
 * Christmas Eve.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./perch-core'));
  else root.PerchDemo = factory(root.PerchCore);
}(typeof self !== 'undefined' ? self : this, function (C) {
  'use strict';

  var NOW = Date.parse('2026-12-08T21:00:00Z');
  var TONIGHT = '2026-12-08';
  var HAVE = ['tp', 'tape', 'paper', 'books', 'toys', 'cars', 'socks', 'tooth', 'tree', 'stocking', 'candy', 'marsh', 'marker'];
  // Who moved it on each of the first six nights; the seventh was missed.
  var MOVED = ['Ada', 'Chidi', 'Ada', 'Ada', 'Chidi', 'Ada'];

  function build() {
    var n = 0;
    function ctx(who) { n++; return { now: NOW - (8 - n) * 86400000, role: 'host', who: who || 'Ada', seed: 20261201 + n, keys: ['demokeydemokeydemokey0'] }; }
    var doc = { id: 'DEMOdemoDEMOdemo', title: 'Pip\u2019s December', elf: 'Pip', pace: 'mix', year: 2026, start: '2026-12-01', end: '2026-12-24', have: HAVE, v: 1, share: 'demokeydemokeydemokey1', host: { name: 'Ada' }, nights: {}, updatedAt: new Date(NOW).toISOString() };
    function act(a, who) { doc = C.patch(doc, C.act(doc, a, ctx(who))); }
    act({ t: 'plan', from: doc.start });
    MOVED.forEach(function (who, i) { act({ t: 'done', day: C.addDays(doc.start, i), on: 1 }, who); });
    act({ t: 'lock', day: '2026-12-12', on: 1 });
    doc.v = 12;
    return doc;
  }

  return { NOW: NOW, TONIGHT: TONIGHT, HAVE: HAVE, MOVED: MOVED, build: build };
}));
