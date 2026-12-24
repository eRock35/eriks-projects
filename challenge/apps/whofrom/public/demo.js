// The example: a made-up Christmas morning - three people opening, six
// givers, and the thank-yous part done. Built from a fixed list (no dice).
// Every name is made up. The same rules and the same page draw it; it
// lives in memory only and nothing is sent anywhere.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.WhofromDemo = factory();
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  // [what, who opened it, who it was from, thanked]
  const GIFTS = [
    ['Scooter', 'Mia', 'Grandma Jo', true],
    ['Dinosaur book', 'Mia', 'Grandma Jo', true],
    ['Lego fire station', 'Leo', 'Grandma Jo', false],
    ['Football boots', 'Leo', 'Uncle Dev', false],
    ['Art set', 'Mia', 'Uncle Dev', false],
    ['Book token', 'Mia', 'Auntie Mel', true],
    ['Book token', 'Leo', 'Auntie Mel', true],
    ['Slippers', 'Dad', 'Mia and Leo', false],
    ['Walkie-talkies', 'Leo', 'Nell next door', false],
    ['Puzzle', 'Mia', 'Nell next door', false],
    ['Scarf', 'Dad', 'Grandma Jo', false],
    ['Hot chocolate kit', 'Mia', 'Priya', false],
    ['Card game', 'Leo', 'Priya', false],
  ];
  function make() {
    const gifts = {};
    GIFTS.forEach(([what, to, from, th], i) => {
      gifts[`w0000d${String(i + 1).padStart(3, '0')}`] = { what, to, from, th, at: i + 1 };
    });
    return { id: '', title: 'Christmas morning', v: 1, gifts };
  }
  return { make };
}));
