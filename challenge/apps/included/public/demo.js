// The example: the Okafor house, a few days before the big morning. Eight
// presents, some of the batteries bought, the bike not built yet. Every
// name is made up. The same rules and the same page draw it; it lives in
// memory only and nothing is sent anywhere.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./included-core'));
  else root.IncludedDemo = factory(root.IncludedCore);
}(typeof self !== 'undefined' ? self : this, function (Core) {
  'use strict';
  const ROWS = [
    ['g0000d001', { name: 'Remote-control car', who: 'Kofi', cell: 'aa', n: 6, tool: true }, { b: true }],
    ['g0000d002', { name: 'Talking dinosaur', who: 'Ada', cell: 'aaa', n: 3, tool: true }, {}],
    ['g0000d003', { name: 'Games console', who: 'Kofi', cell: '', charge: true, update: true }, { c: true }],
    ['g0000d004', { name: 'Bike', who: 'Ada', cell: '', build: 60, tool: true }, {}],
    ['g0000d005', { name: 'Walkie-talkies', who: 'Both', cell: 'aaa', n: 6 }, {}],
    ['g0000d006', { name: 'Headphones', who: 'Grandad', cell: '', charge: true }, { c: true }],
    ['g0000d007', { name: 'Fairy lights', who: '', cell: 'aa', n: 3, inc: true }, {}],
    ['g0000d008', { name: 'Kitchen scales', who: 'Auntie Bea', cell: 'cr2032', n: 1 }, { b: true }],
  ];
  /** The example list, for the day it is opened on. */
  function make(today) {
    const items = {};
    ROWS.forEach(([id, it, done], i) => {
      const clean = Core.cleanItem(it, i + 1);
      for (const k of Core.needsOf(clean)) if (done[k]) clean.done[k] = true;
      items[id] = clean;
    });
    return { id: '', title: 'Christmas morning', when: Core.nextBigDay(today), spare: true, v: 1, items };
  }
  return { make, ROWS };
}));
