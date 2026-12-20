// The example: a made-up household's hidden presents a few days before
// Christmas - three people, five hiding places, some wrapped, one with no
// place written down and one pile shorter than the others. Built by a
// fixed list (no dice). Every name is made up. The same rules and the same
// page draw it; it lives in memory only and nothing is sent anywhere.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.StashedDemo = factory();
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  // [what, who, where, wrapped, labelled]
  const GIFTS = [
    ['Scooter', 'Mia', 'The garage', false, false],
    ['Art set', 'Mia', 'Top of the wardrobe', true, true],
    ['Dinosaur book', 'Mia', 'Top of the wardrobe', true, false],
    ['Roller skates', 'Mia', 'Boot of the car', false, false],
    ['Pyjamas', 'Mia', 'Under our bed', true, true],
    ['Train set', 'Leo', 'The loft', false, false],
    ['Football', 'Leo', 'The garage', true, true],
    ['Torch', 'Leo', '', true, false],
    ['Slippers', 'Grandma Jo', 'Under our bed', true, true],
    ['Photo album', 'Grandma Jo', 'Top of the wardrobe', false, false],
    ['Scarf', 'Grandma Jo', 'Under our bed', true, true],
  ];
  function make() {
    const gifts = {};
    GIFTS.forEach(([name, who, spot, w, t], i) => {
      gifts[`s0000d${String(i + 1).padStart(3, '0')}`] = { name, who, spot, w, t, o: false, at: i + 1 };
    });
    return { id: '', title: 'Christmas presents', v: 1, gifts };
  }
  return { make };
}));
