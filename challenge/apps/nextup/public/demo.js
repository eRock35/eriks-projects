// The example: a made-up barbershop mid-morning - two chairs busy, five
// waiting, six already finished (so the wait can be worked out) and one
// who left. Built from a fixed list (no dice) and the time it is opened
// at. Every name is made up. The same rules and the same page draw it; it
// lives in memory only and nothing is sent anywhere.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.NextupDemo = factory();
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const MIN = 60000;
  // [name, party, state, arrived (min ago), called (min ago), ended (min ago)]
  const TIX = [
    ['Omar', 1, 'd', 95, 90, 78], ['', 1, 'd', 92, 88, 74], ['Priya', 2, 'd', 80, 76, 60],
    ['', 1, 'x', 77, 0, 58], ['Dev', 1, 'd', 70, 60, 47], ['', 1, 'd', 66, 58, 44],
    ['Mel', 1, 'd', 55, 46, 33], ['Sam', 1, 'c', 40, 14, 0], ['', 2, 'c', 36, 9, 0],
    ['Leo', 1, 'w', 30, 0, 0], ['', 1, 'w', 24, 0, 0], ['Nell', 3, 'w', 17, 0, 0], ['', 1, 'w', 9, 0, 0], ['Theo', 1, 'w', 3, 0, 0],
  ];
  function make(now) {
    const tix = {};
    TIX.forEach(([name, size, s, at, called, ended], i) => {
      tix[`k0000d${String(i + 1).padStart(3, '0')}`] = { n: i + 1, name, size, s, at: now - at * MIN, calledAt: called ? now - called * MIN : 0, endAt: ended ? now - ended * MIN : 0 };
    });
    return { id: '', title: 'Marlow Street Barbers', mins: 0, seq: TIX.length, v: 1, tix };
  }
  return { make };
}));
