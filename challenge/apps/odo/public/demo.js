// The example: a florist's van, eleven and a half months into the year.
// Four usual trips and a spread of trips across every month, built by a
// fixed pattern (no dice). Every name is made up. The same rules and the
// same page draw it; it lives in memory only and nothing is sent anywhere.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./odo-core'));
  else root.OdoDemo = factory(root.OdoCore);
}(typeof self !== 'undefined' ? self : this, function (Core) {
  'use strict';
  const ROUTES = [
    ['r0000d001', { from: 'Shop', to: 'Flower market', why: 'supplies', tenths: 186, rt: true }],
    ['r0000d002', { from: 'Shop', to: 'Bank', why: 'bank', tenths: 21, rt: true }],
    ['r0000d003', { from: 'Shop', to: 'Harbour Hotel', why: 'delivery', tenths: 64, rt: true }],
    ['r0000d004', { from: 'Shop', to: 'Wholesaler', why: 'supplies', tenths: 312, rt: true }],
  ];
  const ONE_OFFS = [
    { from: 'Shop', to: 'Wedding at Mill Barn', why: 'delivery', tenths: 227, rt: true, note: 'Arch and table flowers' },
    { from: 'Shop', to: 'Okoro & Daughters', why: 'client', tenths: 93, rt: false, note: 'Quote for weekly lobby flowers' },
    { from: 'Shop', to: 'Trade fair', why: 'other', tenths: 548, rt: true, note: '' },
  ];
  const pad = (n) => String(n).padStart(2, '0');
  /** The example log, for the year of the day it is opened on. */
  function make(today) {
    const year = today.slice(0, 4), thisMonth = Number(today.slice(5, 7)), thisDay = Number(today.slice(8, 10));
    const routes = {}, trips = {};
    ROUTES.forEach(([id, r], i) => { routes[id] = Core.cleanRoute(r, i + 1); });
    let n = 0;
    const put = (m, d, t) => {
      if (m > thisMonth || (m === thisMonth && d > thisDay)) return;
      n++;
      const day = `${year}-${pad(m)}-${pad(d)}`;
      trips[`t0000d${String(n).padStart(3, '0')}`] = { d: day, from: t.from, to: t.to, why: t.why, note: t.note || '', tenths: t.tenths, rt: t.rt === true, at: n };
    };
    for (let m = 1; m <= 12; m++) {
      // The market twice a week or so, the bank weekly, the hotel most weeks.
      for (const d of [2, 5, 9, 12, 16, 19, 23, 26]) put(m, d, ROUTES[0][1]);
      for (const d of [3, 10, 17, 24]) put(m, d, ROUTES[1][1]);
      for (const d of [6, 13, 27]) put(m, d, ROUTES[2][1]);
      if (m % 2 === 0) put(m, 20, ROUTES[3][1]);
      put(m, 8 + (m % 3) * 6, ONE_OFFS[m % 3]);
      // The busy months: Valentine's, Mother's Day, December.
      if (m === 2 || m === 5 || m === 12) for (const d of [7, 11, 13, 14]) put(m, d, ROUTES[2][1]);
    }
    return { id: '', title: 'Petal & Stem van', unit: 'mi', rate: 0, v: 1, routes, trips };
  }
  return { make, ROUTES };
}));
