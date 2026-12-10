/* Dozen - the made-up swap behind "See one". Built by the same rules as a
 * real one (DozenCore.act), held in memory only, and never sent anywhere.
 * Every name is invented.
 *
 * The Maple Street cookie swap: Ada started it for Saturday, December 19,
 * expecting eight bakers. Six are on the sheet; five have picked, one of
 * them has not said what is in theirs, and Wes is still thinking. It is
 * Thursday, December 10.
 *
 * `party()` is the same swap on the day: all eight there, the vote open
 * and six votes in - the page's own taps cast the seventh and announce it.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./dozen-core'));
  else root.DozenDemo = factory(root.DozenCore);
}(typeof self !== 'undefined' ? self : this, function (C) {
  'use strict';

  var NOW = Date.parse('2026-12-10T19:00:00Z');
  var TODAY = '2026-12-10';
  var HOST = 'b00000000000000a1', GUEST = 'b00000000000000a2';
  var RECIPE = '1 cup butter, browned and cooled\n1 cup brown sugar, 1/2 cup white sugar\n2 eggs, 2 tsp vanilla\n2 1/2 cups flour, 1 tsp baking soda, 1 tsp salt\n2 cups chocolate chunks\n\nBeat the butter and sugars, then the eggs and vanilla. Fold in the dry things, then the chocolate. Rest the dough an hour. Scoop, and bake at 350 for 11 minutes. Salt the tops.';
  // name, cookie, what is in it (null = not said), a batch makes, a note
  var BAKERS = [
    ['Ada', 'Brown-butter chocolate chip', ['milk', 'egg', 'wheat', 'soy'], 24, 'Flaky salt on top', RECIPE],
    ['Chidi', 'Snickerdoodles', ['milk', 'egg', 'wheat'], 36, '', ''],
    ['Maya', 'Coconut macaroons', ['egg'], 20, 'No flour at all', ''],
    ['Tomas', 'Peanut butter blossoms', ['milk', 'egg', 'wheat', 'peanut', 'soy'], 48, '', ''],
    ['June', 'Gingerbread people', null, 0, '', ''],
    ['Wes', '', null, 0, '', ''],
  ];
  var LATE = [['Priya', 'Linzer cookies', ['milk', 'egg', 'wheat', 'treenut'], 30, '', ''], ['Sol', 'Vegan ginger molasses', ['wheat'], 24, 'No butter, no egg', '']];
  // On the day: who each of the others voted for (by place on the sheet).
  var VOTES = [[1, 0], [2, 0], [3, 2], [4, 6], [6, 2], [7, 2]];

  function bid(i) { return 'b00000000000000a' + (i + 1); }
  function build(party) {
    var n = 0, doc = { id: 'DEMOdemoDEMOdemo', title: 'Maple Street cookie swap', when: '2026-12-19', take: 6, plate: 6, expect: 8, phase: 'plan', v: 1, share: 'demokeydemokeydemokey1', host: { name: 'Ada', bid: HOST }, bakers: {}, votes: {}, updatedAt: new Date(NOW).toISOString() };
    doc.bakers[HOST] = { name: 'Ada', at: NOW - 86400000 };
    function act(a, me) { n++; doc = C.patch(doc, C.act(doc, a, { now: NOW - 86400000 + n * 60000, role: me ? 'guest' : 'host', me: me || HOST, ids: [bid(Object.keys(doc.bakers).length)], keys: ['demokeydemokeydemokey2'], th: '' })); }
    function seat(row, i) {
      if (i) act({ t: 'add', name: row[0] });
      if (row[1]) act({ t: 'cookie', bid: bid(i), cookie: row[1], al: row[2] || [], said: Boolean(row[2]), yield: row[3], note: row[4] });
      if (row[5]) act({ t: 'recipe', bid: bid(i), text: row[5] });
    }
    BAKERS.forEach(seat);
    if (party) {
      LATE.forEach(function (row, i) { seat(row, BAKERS.length + i); });
      act({ t: 'cookie', bid: bid(4), cookie: 'Gingerbread people', al: ['milk', 'egg', 'wheat'], said: true, yield: 30, note: '' });
      act({ t: 'cookie', bid: bid(5), cookie: 'Shortbread', al: ['milk', 'wheat'], said: true, yield: 40, note: '' });
      act({ t: 'phase', to: 'vote' });
      VOTES.forEach(function (v) { act({ t: 'vote', for: bid(v[1]) }, bid(v[0])); });
    }
    doc.v = 40;
    return doc;
  }

  return { NOW: NOW, TODAY: TODAY, HOST: HOST, GUEST: GUEST, BAKERS: BAKERS, LATE: LATE, VOTES: VOTES, build: build };
}));
