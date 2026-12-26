// The example: a made-up café's cold units, a week into the log. Built
// from a fixed list (no dice); the only thing handed in is "now". Every
// name is made up. The same rules and the same page draw it; it lives in
// memory only and nothing is sent anywhere.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.ChilledDemo = factory();
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const HOUR = 3600000;
  // [name, kind, limit (tenths)]
  const UNITS = [['Walk-in fridge', 'cold', 50], ['Display fridge', 'cold', 50], ['Chest freezer', 'cold', -180], ['Soup kettle', 'hot', 630]];
  // Readings for each unit, newest first: [hours ago, tenths, who, note]
  const READS = [
    [[2, 34, 'Priya', ''], [14, 38, 'Sam', ''], [26, 31, 'Priya', ''], [38, 36, 'Sam', ''], [50, 33, 'Priya', ''], [62, 41, 'Dev', ''], [74, 35, 'Priya', '']],
    [[2, 72, 'Priya', 'Door left open after delivery. Shut; recheck in an hour.'], [14, 44, 'Sam', ''], [26, 46, 'Priya', ''], [38, 43, 'Sam', ''], [50, 61, 'Priya', 'Restocked warm. Moved dairy to the walk-in.'], [62, 45, 'Dev', ''], [74, 42, 'Priya', '']],
    [[15, -192, 'Sam', ''], [26, -201, 'Priya', ''], [38, -195, 'Sam', ''], [50, -188, 'Priya', ''], [62, -197, 'Dev', ''], [74, -203, 'Priya', '']],
    [[2, 715, 'Priya', ''], [26, 702, 'Priya', ''], [50, 688, 'Priya', '']],
  ];
  function make(now) {
    const units = {}, reads = {};
    let n = 0;
    UNITS.forEach(([name, kind, limit], i) => {
      const uid = `u0000d${String(i + 1).padStart(3, '0')}`;
      units[uid] = { name, kind, limit, gone: false, at: now - 200 * HOUR + i };
      for (const [ago, temp, by, note] of READS[i]) { n += 1; reads[`r0000d${String(n).padStart(3, '0')}`] = { u: uid, temp, by, note, at: now - ago * HOUR - i * 60000 }; }
    });
    return { id: '', title: 'The Corner Café', deg: 'C', every: 12, v: 1, units, reads };
  }
  return { make };
}));
