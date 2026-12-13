/* Dozen - the made-up swap behind "See one in full swing". Built by the
 * same rules as a real one (DozenCore.act), held in memory only, and never
 * sent anywhere. Every name and every recipe is invented.
 *
 * The Maple Street cookie swap: eight bakers, half a dozen of each to take
 * home and six of each on the tasting plate. Bea has dropped out, so seven
 * are baking - 42 each, three and a half dozen. Dolores is still deciding,
 * Grandpa Theo has no phone in this (Priya added him), three have baked
 * already and five recipes are in.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./dozen-core'));
  else root.DozenDemo = factory(root.DozenCore);
}(typeof self !== 'undefined' ? self : this, function (C) {
  'use strict';

  var NOW = Date.parse('2026-12-07T15:00:00Z');
  var BAKERS = [
    { name: 'Priya', cookie: 'Cardamom snowballs', al: ['nuts', 'gluten', 'dairy'], note: 'Rolled twice in icing sugar.', baked: 1,
      recipe: 'Makes about 48.\n\n1 cup butter, soft\n1/2 cup icing sugar, plus more to roll\n2 cups flour\n1 cup pecans, chopped fine\n1 tsp ground cardamom\npinch of salt\n\nCream the butter and sugar. Stir in everything else. Roll into small balls.\nBake at 350 for 12 minutes - pale on top, just golden underneath.\nRoll in icing sugar while warm, and again when cool.' },
    { name: 'Sam', cookie: 'Brown butter snickerdoodles', al: ['gluten', 'dairy', 'egg'], note: 'Chewy in the middle.',
      recipe: 'Makes about 36.\n\n1 cup butter, browned and cooled\n1 1/2 cups sugar\n2 eggs\n2 3/4 cups flour\n2 tsp cream of tartar\n1 tsp baking soda\n\nTo roll: 3 tbsp sugar, 1 tbsp cinnamon.\n\nMix, chill for an hour, roll in the cinnamon sugar.\nBake at 375 for 9 minutes. They finish on the tray.' },
    { name: 'Lena', cookie: 'Gingerbread stars', al: ['gluten', 'egg'], baked: 1,
      recipe: 'Makes about 60 small stars.\n\n3 cups flour\n3/4 cup brown sugar\n3/4 cup molasses\n1/2 cup oil\n1 egg\n1 tbsp ginger, 2 tsp cinnamon, 1/2 tsp cloves\n1 tsp baking soda\n\nChill the dough overnight. Roll thin, cut, bake at 350 for 8 minutes.' },
    { name: 'Marcus', cookie: 'Peanut butter blossoms', al: ['peanuts', 'gluten', 'dairy', 'egg'], note: 'A chocolate kiss in each.' },
    { name: 'Yuki', cookie: 'Matcha shortbread', al: ['gluten', 'dairy'], baked: 1,
      recipe: 'Makes about 40.\n\n1 cup butter\n1/2 cup icing sugar\n2 cups flour\n1 1/2 tbsp matcha\npinch of salt\n\nMix, roll into a log, chill, slice. Bake at 325 for 14 minutes - do not let them brown.' },
    { name: 'Dolores' },
    { name: 'Bea', cookie: 'Lemon thumbprints', al: ['gluten', 'dairy', 'egg'], out: 1 },
  ];
  var THEO = { name: 'Grandpa Theo', cookie: 'Flourless chocolate crinkles', al: ['egg'], note: 'No flour, no butter.',
    recipe: 'Makes about 30.\n\n3 cups icing sugar\n3/4 cup cocoa\n3 egg whites\n1 tsp vanilla\n1 cup chocolate chips\n\nStir until it comes together - it looks wrong, then it is right.\nBake at 350 for 12 minutes. Leave them on the tray to set.' };

  function build() {
    var n = 0;
    function ctx(role, me, kh) { n++; return { now: NOW + n, role: role, me: me || '', kh: kh || '', ids: ['x' + String(n).padStart(8, '0')], keys: ['demokeydemokeydemokey0'] }; }
    var doc = { id: 'DEMOdemoDEMOdemo', title: 'Maple Street cookie swap', day: '2026-12-13', note: 'At Priya’s, 2 o’clock. Bring a tin.', each: 6, extra: 6, dupes: 0, phase: 'plan', v: 1, share: 'demokeydemokeydemokey1', host: { name: 'Priya' }, bakers: {}, updatedAt: new Date(NOW).toISOString() };
    function act(a, c) { doc = C.patch(doc, C.act(doc, a, c)); }
    function bid(name) { return C.bakerIds(doc).filter(function (id) { return doc.bakers[id].name === name; })[0]; }
    BAKERS.forEach(function (b, i) {
      act({ t: 'join', name: b.name, cookie: b.cookie, al: b.al, note: b.note, recipe: b.recipe }, ctx(i ? 'guest' : 'host', '', 'demo-browser-' + i));
      var id = bid(b.name);
      if (b.baked) act({ t: 'baked', bid: id, on: 1 }, ctx('guest', id));
      if (b.out) act({ t: 'out', bid: id, on: 1 }, ctx('guest', id));
    });
    act({ t: 'add', name: THEO.name, cookie: THEO.cookie, al: THEO.al, note: THEO.note, recipe: THEO.recipe }, ctx('host', bid('Priya')));
    doc.v = 24;
    return doc;
  }
  /** Who "you" are in the example, from each side. */
  function me(doc, role) {
    var want = role === 'host' ? 'Priya' : 'Sam';
    return C.bakerIds(doc).filter(function (id) { return doc.bakers[id].name === want; })[0] || '';
  }
  /** A few votes from the others, cast when the example's voting opens,
   *  so the reveal has something to show. */
  function others(doc) {
    var by = {};
    C.bakerIds(doc).forEach(function (id) { by[doc.bakers[id].name] = id; });
    var picks = [['Lena', 'Sam', 'Yuki', 'Grandpa Theo'], ['Marcus', 'Sam', 'Lena', 'Yuki'], ['Yuki', 'Priya', 'Lena', 'Grandpa Theo'], ['Dolores', 'Sam', 'Lena', 'Grandpa Theo']];
    var n = 5000;
    picks.forEach(function (p) {
      C.CATS.forEach(function (c, i) {
        n++;
        try { doc = C.patch(doc, C.act(doc, { t: 'vote', cat: c[0], bid: by[p[i + 1]] }, { now: NOW + n, role: 'guest', me: by[p[0]] })); } catch (e) { /* that baker has gone */ }
      });
    });
    return doc;
  }

  return { NOW: NOW, BAKERS: BAKERS, THEO: THEO, build: build, me: me, others: others };
}));
