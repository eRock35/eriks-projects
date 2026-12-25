// The example: a made-up family's hat, part-way through round two.
// Built from a fixed list (no dice). Every name is made up. The same rules
// and the same page draw it; it lives in memory only and nothing is sent
// anywhere.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.HatfulDemo = factory();
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  // [what is on the slip, who put it in, who got it in round 1, in round 2] (team 0 or 1; -1: still in the hat)
  const SLIPS = [
    ['Father Christmas', 'Mia', 0, 0], ['A snowman', 'Mia', 1, 1], ['Rudolph', 'Mia', 0, -1],
    ['The Queen of Hearts', 'Leo', 1, 0], ['A penguin', 'Leo', 0, -1], ['Sherlock Holmes', 'Leo', 0, 1],
    ['Grandma’s trifle', 'Dad', 1, -1], ['The Loch Ness Monster', 'Dad', 1, 0], ['A lighthouse keeper', 'Dad', 0, -1],
    ['Cinderella', 'Grandma Jo', 0, 1], ['The Tooth Fairy', 'Grandma Jo', 1, -1], ['A brass band', 'Grandma Jo', 0, -1],
    ['Robin Hood', 'Uncle Dev', 1, 0], ['An astronaut', 'Uncle Dev', 0, -1], ['The Mona Lisa', 'Uncle Dev', 1, -1],
    ['A sleepy dragon', 'Priya', 0, 1], ['Dracula', 'Priya', 1, -1], ['The Gingerbread Man', 'Priya', 0, -1],
  ];
  function make() {
    const slips = {}, r1 = {}, r2 = {};
    SLIPS.forEach(([text, by, a, b], i) => {
      const id = `h0000d${String(i + 1).padStart(3, '0')}`;
      slips[id] = { text, by, at: i + 1 };
      r1[id] = a;
      if (b >= 0) r2[id] = b;
    });
    return { id: '', title: 'Christmas afternoon', per: 3, secs: 45, teams: ['Sofa', 'Armchairs'], round: 2, turn: 9, v: 1, slips, got: { r1, r2, r3: {} } };
  }
  return { make };
}));
