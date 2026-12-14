// The example: the Lindqvists, driving to Grandma's for four nights, with
// the bags half packed. Every name is made up. The same rules and the same
// page draw it; it lives in memory only and nothing is sent anywhere.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./packed-core'));
  else root.PackedDemo = factory(root.PackedCore);
}(typeof self !== 'undefined' ? self : this, function (Core) {
  'use strict';
  const PEOPLE = [['p0000d001', 'Maja', 'adult'], ['p0000d002', 'Jonas', 'adult'], ['p0000d003', 'Elsa', 'kid'], ['p0000d004', 'Nils', 'baby']];
  const NIGHTS = 4, WEATHER = 'cold';
  /** The example list, leaving three days after the day it is opened. */
  function make(today) {
    const when = new Date(Date.parse(`${today}T00:00:00Z`) + 3 * Core.DAY).toISOString().slice(0, 10);
    const people = {}, items = {};
    let n = 0;
    const put = (who, t, done) => {
      n++;
      const id = `i0000d${String(n).padStart(3, '0')}`;
      items[id] = Core.cleanItem({ ...t, who }, n, PEOPLE.map((p) => p[0]));
      if (done) items[id].done = true;
    };
    PEOPLE.forEach(([id, name, kind], i) => {
      people[id] = Core.cleanPerson({ name, kind }, i + 1);
      // Maja is packed bar the morning things; Jonas has not started.
      Core.starter(kind, NIGHTS, WEATHER).forEach((t, j) => put(id, t, i === 0 ? !t.late : i === 2 ? j < 4 : i === 3 ? j < 2 : false));
    });
    Core.starterShared(true).forEach((t, j) => put('all', t, j === 2));
    put('all', { name: 'Grandma’s casserole dish', n: 1 }, true);
    Core.starterDoor().forEach((t) => put('door', t, false));
    return { id: '', title: 'Christmas at Grandma’s', when, nights: NIGHTS, weather: WEATHER, v: 1, people, items };
  }
  return { make, PEOPLE };
}));
