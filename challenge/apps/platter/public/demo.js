// The example: a made-up Christmas dinner for twelve, part-way through
// being organised - two people on roast potatoes, no vegetarian main yet,
// and still short of a dessert and the drinks. Built from a fixed list (no
// dice). Every name is made up. The same rules and the same page draw it;
// it lives in memory only and nothing is sent anywhere.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.PlatterDemo = factory();
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  // [what, who, course, veg, vegan, gluten-free, nuts]
  const DISHES = [
    ['Smoked salmon blinis', 'Auntie Mel', 'nibbles', false, false, false, false],
    ['Cheese straws', 'Priya', 'nibbles', true, false, false, false],
    ['Turkey', 'Grandma Jo', 'main', false, false, true, false],
    ['Glazed ham', 'Uncle Dev', 'main', false, false, true, false],
    ['Roast potatoes', 'Sam', 'side', true, true, true, false],
    ['Roast potatoes', 'Leo', 'side', true, true, true, false],
    ['Sprouts with chestnuts', 'Priya', 'side', true, true, true, true],
    ['Red cabbage', 'Nell', 'side', true, true, true, false],
    ['Pigs in blankets', 'Uncle Dev', 'side', false, false, false, false],
    ['Christmas pudding', 'Grandma Jo', 'dessert', true, false, false, true],
    ['Cranberry sauce', 'Theo', 'other', true, true, true, false],
  ];
  function make() {
    const dishes = {};
    DISHES.forEach(([name, who, course, veg, vgn, gf, nuts], i) => {
      dishes[`p0000d${String(i + 1).padStart(3, '0')}`] = { name, who, course, veg, vgn, gf, nuts, at: i + 1 };
    });
    return { id: '', title: 'Christmas dinner', v: 1, want: { nibbles: 2, main: 3, side: 5, dessert: 3, drink: 2, other: 0 }, dishes };
  }
  return { make };
}));
