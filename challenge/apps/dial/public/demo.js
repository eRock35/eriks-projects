// The example: a made-up flat's three meters - electricity read monthly
// and creeping up, gas climbing into winter, and a water meter nobody
// has looked at for six weeks. Built from a fixed list (no dice); the
// days are counted back from the day it is opened. The same rules and
// the same page draw it; it lives in memory only and nothing is sent
// anywhere.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.DialDemo = factory();
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const DAY = 86400000;
  // [name, unit, price in ten-thousandths, [[days ago, reading in thousandths], ...]]
  const METERS = [
    ['Electricity', 'kWh', 2874, [[121, 40300000], [91, 40570000], [61, 40849000], [31, 41120000], [1, 41432000]]],
    ['Gas', 'm³', 11200, [[91, 8120400], [61, 8168900], [31, 8251300], [1, 8362000]]],
    ['Water', 'm³', 0, [[133, 612000], [41, 623000]]],
  ];
  const two = (n) => String(n).padStart(2, '0');
  /** The calendar day `ago` days before the moment `t`, where the page is. */
  function day(t, ago) {
    const d = new Date(t);
    d.setDate(d.getDate() - ago);
    return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
  }
  function make(now) {
    const t = Number(now) || 0;
    const meters = {}, reads = {};
    let n = 0;
    METERS.forEach(([name, unit, price, list], i) => {
      const mid = `m0000d${String(i + 1).padStart(3, '0')}`;
      meters[mid] = { name, unit, price, at: t - 200 * DAY + i };
      for (const [ago, val] of list) { n += 1; reads[`r0000d${String(n).padStart(3, '0')}`] = { m: mid, val, day: day(t, ago), at: t - ago * DAY + n }; }
    });
    return { id: '', title: 'The flat', cur: '$', v: 1, meters, reads };
  }
  return { make };
}));
