// The example: a made-up candle and gift shop in the week before
// Christmas, with a holiday return window and three weeks of decisions in
// its log, built by a fixed pattern (no dice). Every name is made up. The
// same rules and the same page draw it; it lives in memory only and
// nothing is sent anywhere.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./returnable-core'));
  else root.ReturnableDemo = factory(root.ReturnableCore);
}(typeof self !== 'undefined' ? self : this, function (Core) {
  'use strict';
  // What came back, as a repeating pattern: [answer, rules, cents].
  const PATTERN = [
    ['full', ['norule'], 2400],
    ['credit', ['gift'], 3200],
    ['full', ['holiday'], 1850],
    ['credit', ['opened'], 1400],
    ['no', ['late'], 4500],
    ['credit', ['noreceipt'], 0],
    ['full', ['faulty'], 2800],
    ['credit', ['holiday', 'sale'], 950],
    ['full', ['norule'], 6000],
    ['credit', ['gift', 'opened'], 2200],
  ];
  /** The example shop, as of the day it is opened on. */
  function make(today) {
    const year = Number(today.slice(0, 4));
    // The holiday window that is open, or the next one.
    const season = today.slice(5) <= '01-15' ? year - 1 : year;
    const log = {};
    let n = 0;
    for (let back = 20; back >= 0; back--) {
      const d = Core.addDays(today, -back);
      const count = back === 0 ? 2 : (back % 3 === 0 ? 2 : back % 4 === 0 ? 0 : 1);
      for (let i = 0; i < count; i++) {
        const [out, why, cents] = PATTERN[n % PATTERN.length];
        n++;
        log[`e0000d${String(n).padStart(3, '0')}`] = { d, out, why, cents, at: n };
      }
    }
    return {
      id: '', title: 'Wick & Wax', ready: true, v: 1,
      days: 30, noReceipt: 'credit', gift: 'credit', opened: 'credit', sale: 'credit',
      holFrom: `${season}-11-01`, holUntil: `${season + 1}-01-15`,
      log,
    };
  }
  return { make };
}));
