// The example: a made-up studio's petty cash tin - a float, a fortnight
// of small spends, a count that came up 2.50 short, and a balance that
// has dropped under the low mark. Built from a fixed list (no dice); the
// times are counted back from the moment it is opened. Every name is
// made up. The same rules and the same page draw it; it lives in memory
// only and nothing is sent anywhere.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.KittyDemo = factory();
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const HOUR = 3600000;
  // [kind, amount, what, who, hours ago]
  const ENTS = [
    ['in', 10000, 'Float from the bank', 'Dana', 14 * 24],
    ['out', 640, 'Milk and coffee', 'Sam', 13 * 24],
    ['out', 1250, 'Stamps', 'Priya', 11 * 24],
    ['out', 2399, 'Printer paper', 'Sam', 9 * 24],
    ['count', 5461, 'Counted twice', 'Dana', 7 * 24],
    ['out', 1800, 'Window cleaner', 'Priya', 5 * 24],
    ['out', 950, 'Birthday card and cake', 'Sam', 2 * 24],
    ['out', 1100, 'Taxi to the supplier', 'Dana', 3],
  ];
  function make(now) {
    const t = Number(now) || 0;
    const ents = {};
    ENTS.forEach(([k, amt, what, by, ago], i) => {
      ents[`e0000d${String(i + 1).padStart(3, '0')}`] = { k, amt, what, by, at: t - ago * HOUR };
    });
    return { id: '', title: 'Tidewater Studio', cur: '$', low: 2000, v: 1, ents };
  }
  return { make };
}));
