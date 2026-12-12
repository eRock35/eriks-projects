/* Carol - the made-up sing behind "See one". Built by the same rules as a
 * real one (CarolCore.act), held in memory only, and never sent anywhere.
 * Every name is invented.
 *
 * The Birch Lane carol walk: Nora is leading it on Saturday, December 19.
 * She started from the eight everyone knows, took one off, added Up on the
 * Housetop for the children at number 9, cut Silent Night to two verses
 * and brought Joy to the World down a little. Five neighbours have added
 * their names; two of them asked for O Christmas Tree and one for We
 * Three Kings. It is Saturday, December 12.
 *
 * `build(true)` is the same sing on the night: under way, two songs sung
 * and the second verse of Silent Night on every phone.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./carol-core'));
  else root.CarolDemo = factory(root.CarolCore);
}(typeof self !== 'undefined' ? self : this, function (C) {
  'use strict';

  var NOW = Date.parse('2026-12-12T19:00:00Z');
  var TODAY = '2026-12-12';
  var HOST = 's00000000000000a1', GUEST = 's00000000000000a2';
  // name, the carol they asked for
  var SINGERS = [['Nora', ''], ['Tomas', ''], ['Mei', 'tree'], ['Idris', 'tree'], ['Ruth', 'kings'], ['Pablo', '']];

  function sid(i) { return 's00000000000000a' + (i + 1); }
  function iid(n) { return 'i' + ('0000000' + n.toString(16)).slice(-8); }
  function build(live) {
    var n = 0, made = 40;
    var doc = { id: 'DEMOdemoDEMOdemo', title: 'Birch Lane carol walk', when: '2026-12-19', phase: 'plan', v: 1, share: 'demokeydemokeydemokey1', host: { name: 'Nora', sid: HOST }, singers: {}, set: C.starterSet('known', [1, 2, 3, 4, 5, 6, 7, 8].map(iid)), sung: {}, updatedAt: new Date(NOW).toISOString() };
    doc.singers[HOST] = { name: 'Nora', at: NOW - 86400000 };
    function act(a, me) { n++; made++; doc = C.patch(doc, C.act(doc, a, { now: NOW - 86400000 + n * 60000, role: me ? 'guest' : 'host', me: me || HOST, ids: [sid(Object.keys(doc.singers).length), iid(made)], keys: ['demokeydemokeydemokey2'], th: '' })); }
    function item(song) { return C.setOf(doc).filter(function (it) { return it.s === song; })[0].id; }
    SINGERS.forEach(function (row, i) {
      if (i) act({ t: 'join', name: row[0] }, 'none');
      if (row[1]) act({ t: 'ask', song: row[1] }, sid(i));
    });
    act({ t: 'drop', item: item('manger') });
    act({ t: 'song', song: 'housetop' });
    act({ t: 'move', item: item('housetop'), by: -1 });
    act({ t: 'verses', item: item('silent'), n: 2 });
    act({ t: 'pitch', item: item('joy'), tr: -2 });
    if (live) {
      act({ t: 'phase', to: 'live' });
      act({ t: 'go', item: item('deck'), p: 0 });
      act({ t: 'go', item: item('silent'), p: 1 });
    }
    doc.v = 40;
    return doc;
  }

  return { NOW: NOW, TODAY: TODAY, HOST: HOST, GUEST: GUEST, SINGERS: SINGERS, build: build };
}));
