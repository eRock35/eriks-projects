// The example: the Marchetti-Lowe household's list, a few days before the
// last posting day, part-way through. Every name is made up. The same rules
// and the same page draw it; it lives in memory only and nothing is sent
// anywhere.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./stamped-core'));
  else root.StampedDemo = factory(root.StampedCore);
}(typeof self !== 'undefined' ? self : this, function (Core) {
  'use strict';
  // [name, group, flags (w, p, g), extras]
  const ROWS = [
    ['Nonna Rosa', 'family', 'wpg', { abroad: true }],
    ['Uncle Pio and Aunt Carla', 'family', 'wp', { abroad: true }],
    ['Mum and Dad Lowe', 'family', 'wpg', {}],
    ['Cousin Bex', 'family', 'w', {}],
    ['Grandad Lowe', 'family', '', { note: 'Large print card' }],
    ['The Hendersons', 'friends', 'g', {}],
    ['Priya and Tom', 'friends', 'wp', {}],
    ['Soren', 'friends', 'w', { abroad: true }],
    ['The Abara family', 'friends', 'g', {}],
    ['Jules', 'friends', '', {}],
    ['Mr and Mrs Otieno', 'neighbours', 'wpg', { hand: true }],
    ['Number 14', 'neighbours', '', { hand: true }],
    ['Dot next door', 'neighbours', 'g', { hand: true, note: 'She likes robins' }],
    ['The reception team', 'work', 'w', { hand: true }],
    ['Farid', 'work', '', {}],
    ['Miss Adeyemi', 'other', 'w', { note: 'Class teacher' }],
    ['The postie', 'other', '', { hand: true }],
    ['Dr Lindqvist’s surgery', 'other', '', {}],
  ];
  /** The example list, with its last posting day three days after the day
   *  it is opened on. */
  function make(today) {
    const when = new Date(Date.parse(`${today}T00:00:00Z`) + 3 * Core.DAY).toISOString().slice(0, 10);
    const cards = {};
    ROWS.forEach(([name, group, flags, extra], i) => {
      const c = Core.cleanCard({ name, group, ...extra }, i + 1);
      cards[`c0000d${String(i + 1).padStart(3, '0')}`] = { ...c, ...Core.flagsOf({ w: flags.includes('w'), p: flags.includes('p'), g: flags.includes('g') }) };
    });
    return { id: '', title: 'Christmas cards', when, v: 1, cards };
  }
  return { make, ROWS };
}));
