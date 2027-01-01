// The example: a made-up bookshop, eight months into its year. Nothing
// here is anyone's real figures. The year is chosen so that eight months
// of it are over, and the example keeps a "today" of its own (the 10th of
// September of that year), so it reads the same whenever it is opened.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.PaceDemo = factory();
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const LAST = [18200, 16900, 19400, 20100, 21800, 24300, 26100, 25200, 22400, 23900, 31200, 48500];
  const ACT = [19100, 17200, 21300, 20800, 24100, 25000, 27900, 26400];
  const key = (i) => `m${String(i + 1).padStart(2, '0')}`;
  /** `today` is "YYYY-MM-DD", the phone's own. */
  function make(today) {
    const m = /^(\d{4})-(\d{2})/.exec(String(today || ''));
    const y = m ? Number(m[1]) : 2027;
    const year = m && Number(m[2]) >= 9 ? y : y - 1;
    const last = {}; const act = {};
    LAST.forEach((n, i) => { last[key(i)] = n; });
    ACT.forEach((n, i) => { act[key(i)] = n; });
    return { title: 'Harbour Books', what: 'Sales', cur: '$', year, goal: 320000, v: 1, last, act };
  }
  const today = (doc) => `${doc && doc.year ? doc.year : 2026}-09-10`;
  return { make, today, LAST, ACT };
}));
