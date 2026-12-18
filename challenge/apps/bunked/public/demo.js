// The example: a made-up house with family coming for Christmas - five
// places to sleep, nine people over a week, one bed double-booked and one
// person with nowhere yet, so there is something to fix. Built by a fixed
// pattern (no dice). Every name is made up. The same rules and the same
// page draw it; it lives in memory only and nothing is sent anywhere.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./bunked-core'));
  else root.BunkedDemo = factory(root.BunkedCore);
}(typeof self !== 'undefined' ? self : this, function (Core) {
  'use strict';
  const BEDS = [
    ['b0000d001', 'Double bed', 'Spare room', 2],
    ['b0000d002', 'Top bunk', 'Kids’ room', 1],
    ['b0000d003', 'Bottom bunk', 'Kids’ room', 1],
    ['b0000d004', 'Sofa bed', 'Living room', 2],
    ['b0000d005', 'Air mattress', 'Study', 1],
  ];
  // [name, arrives (days from the first night), nights, bed]
  const GUESTS = [
    ['Grandma Jo', 0, 5, 'b0000d001'],
    ['Grandpa Ray', 0, 5, 'b0000d001'],
    ['Auntie Mel', 1, 3, 'b0000d004'],
    ['Uncle Dev', 1, 3, 'b0000d004'],
    ['Priya', 1, 3, 'b0000d002'],
    ['Sam', 1, 3, 'b0000d003'],
    ['Cousin Leo', 2, 2, 'b0000d004'],
    ['Nell', 2, 1, ''],
    ['Theo', 5, 2, 'b0000d001'],
  ];
  /** The example house: the first guests arrive on the next December 23,
   *  or two days from now if that is more than a few weeks off. */
  function make(today) {
    const year = Number(today.slice(0, 4));
    let start = `${year}-12-23`;
    const away = Core.daysTo(start, today);
    if (away < -4 || away > 21) start = Core.addDays(today, 2);
    const beds = {}, guests = {};
    BEDS.forEach(([id, name, room, sleeps], i) => { beds[id] = { name, room, sleeps, at: i + 1 }; });
    GUESTS.forEach(([name, off, nights, bed], i) => {
      guests[`g0000d${String(i + 1).padStart(3, '0')}`] = { name, from: Core.addDays(start, off), to: Core.addDays(start, off + nights), bed, at: i + 1 };
    });
    return { id: '', title: 'Christmas at ours', v: 1, beds, guests };
  }
  return { make };
}));
