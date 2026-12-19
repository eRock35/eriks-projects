// The example: a made-up bookshop with its Christmas and New Year hours
// set - a late night, two short days and three days closed. Built by a
// fixed pattern (no dice). Every name is made up. The same rules and the
// same page draw it; it lives in memory only and nothing is sent anywhere.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./shutters-core'));
  else root.ShuttersDemo = factory(root.ShuttersCore);
}(typeof self !== 'undefined' ? self : this, function (Core) {
  'use strict';
  // [month-day, year offset from the season's December, hours, label]
  const SPECIAL = [
    ['12-23', 0, { o: '09:00', c: '20:00' }, 'Late-night shopping'],
    ['12-24', 0, { o: '09:00', c: '14:00' }, 'Christmas Eve'],
    ['12-25', 0, { x: true }, 'Christmas Day'],
    ['12-26', 0, { x: true }, 'Boxing Day'],
    ['12-31', 0, { o: '10:00', c: '15:00' }, 'New Year’s Eve'],
    ['01-01', 1, { x: true }, 'New Year’s Day'],
  ];
  /** The example shop: this season's days, or next December's once the
   *  new year has begun. */
  function make(today) {
    const year = Number(today.slice(0, 4));
    const season = today.slice(5) <= '01-01' ? year - 1 : year;
    const days = {};
    for (const [md, plus, hours, label] of SPECIAL) {
      const day = `${season + plus}-${md}`;
      if (day >= today) days[Core.idOfDay(day)] = { ...hours, label };
    }
    return {
      id: '', title: 'Marlow Street Books', h24: false, v: 1,
      week: { ...Core.USUAL, sat: { o: '10:00', c: '17:00' }, sun: { o: '11:00', c: '16:00' }, mon: { x: true } },
      days,
    };
  }
  return { make };
}));
