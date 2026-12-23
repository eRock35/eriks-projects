// The example: a made-up pub two days before Christmas, with a week of
// party season behind the bar. Built from a fixed list (no dice); the
// only thing handed in is "now". Every description is made up. The same
// rules and the same page draw it; it lives in memory only and nothing is
// sent anywhere.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.MislaidDemo = factory();
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const HOUR = 3600000;
  // [kind, description, where kept, on the board, found (hours ago), out, how, out (hours ago)]
  const ITEMS = [
    ['phone', 'Black, cracked top corner, green case', 'Safe', true, 14, '', '', 0],
    ['coat', 'Navy wool, long, tartan lining', 'Coat rail, office', true, 15, '', '', 0],
    ['card', 'Blue debit card, found by the till', 'Safe', false, 16, '', '', 0],
    ['wear', 'Red knitted scarf with tassels', 'Lost property box', true, 38, '', '', 0],
    ['umbrella', 'Black, wooden handle, one bent spoke', 'Lost property box', true, 40, '', '', 0],
    ['keys', 'Three keys and a bottle-opener fob', 'Behind the bar', true, 62, '', '', 0],
    ['glasses', 'Tortoiseshell reading glasses, brown case', 'Behind the bar', true, 110, '', '', 0],
    ['bag', 'Grey tote with a gym kit in it', 'Office', true, 26 * 24, '', '', 0],
    ['wear', 'One black leather glove, left hand', 'Lost property box', true, 31 * 24, '', '', 0],
    ['phone', 'White, pink case, sticker of a cat', 'Safe', true, 64, 'back', 'unlocked', 40],
    ['wallet', 'Brown leather, coins and a train ticket', 'Safe', false, 90, 'back', 'described', 66],
    ['coat', 'Green parka, fur hood', 'Coat rail, office', true, 34 * 24, 'gone', 'charity', 70],
  ];
  function make(now) {
    const items = {};
    ITEMS.forEach(([kind, desc, spot, pub, found, out, how, outAgo], i) => {
      items[`m0000d${String(i + 1).padStart(3, '0')}`] = { kind, desc, spot, pub, at: now - found * HOUR, out, how, outAt: out ? now - outAgo * HOUR : 0 };
    });
    return { id: '', title: 'The Anchor', keep: 28, claim: 'Ask at the bar and describe it.', v: 1, items };
  }
  return { make };
}));
