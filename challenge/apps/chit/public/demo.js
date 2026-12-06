/* Chit - the made-up shop behind "See a shop mid-December". Built by the
 * same rules as a real one (ChitCore.sell and ChitCore.actCard), held in
 * memory only, and never sent anywhere. Every name is invented.
 *
 * Tidewater Books at 2:30 on the afternoon of Sunday December 6: ten cards
 * sold since June for $405, $66.24 of it spent, one card cancelled (rung
 * up twice), $288.76 still owed across eight cards - and today's till
 * should show two cards sold for $75 ($50 cash, $25 card) and $9.99 paid
 * with a gift card.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./chit-core'));
  else root.ChitDemo = factory(root.ChitCore);
}(typeof self !== 'undefined' ? self : this, function (C) {
  'use strict';

  var NOW = Date.parse('2026-12-06T19:30:00Z');
  var TZ = 'America/New_York';
  var at = function (iso) { return Date.parse(iso); };
  // [code, when sold, who sold it, the sale, then every movement]
  var CARDS = [
    ['Q4WN7RKD', '2026-06-14T15:20:00Z', 'Nora', { amt: '20', pay: 'cash' }, []],
    ['K7QFM2XD', '2026-11-28T16:05:00Z', 'Nora', { amt: '50', pay: 'card', to: 'Priya', from: 'Sam', msg: 'Happy birthday - go wild in the poetry section.' },
      [['2026-12-02T18:40:00Z', 'Eli', { t: 'use', c: '18.75' }], ['2026-12-05T17:15:00Z', 'Nora', { t: 'use', c: '12.50' }]]],
    ['T3HBX9LC', '2026-11-28T20:30:00Z', 'Eli', { amt: '25', pay: 'cash' }, [['2026-12-01T19:02:00Z', 'Eli', { t: 'use', c: '25' }]]],
    ['M8VDJ4PY', '2026-12-01T15:45:00Z', 'Nora', { amt: '100', pay: 'card', to: 'Mum', from: 'Leo', msg: 'Buy the whole series.' }, []],
    ['R6ZKC2GW', '2026-12-03T21:10:00Z', 'Eli', { amt: '25', pay: 'cash' }, [['2026-12-06T18:05:00Z', 'Eli', { t: 'use', c: '9.99' }]]],
    ['H9SXE5NB', '2026-12-04T17:25:00Z', 'Eli', { amt: '50', pay: 'card' }, [['2026-12-04T17:31:00Z', 'Nora', { t: 'void', why: 'Rung up twice by mistake' }]]],
    ['B5TLQ8FA', '2026-12-04T17:26:00Z', 'Eli', { amt: '50', pay: 'card', to: 'Wren' }, []],
    ['W2GYA7MJ', '2026-12-05T16:50:00Z', 'Nora', { amt: '10', pay: 'cash', to: 'Ms Okoro', from: 'Class 4B', msg: 'Thank you for a great term.' }, []],
    ['D4PUN6HV', '2026-12-06T15:12:00Z', 'Nora', { amt: '25', pay: 'card', to: 'Jules' }, []],
    ['F8CRW3ZE', '2026-12-06T16:40:00Z', 'Eli', { amt: '50', pay: 'cash', to: 'Dad', from: 'Ana', msg: 'For the long winter evenings.' }, []],
  ];

  function build() {
    var book = { id: 'DEMOdemoDEMOdemo', shop: 'Tidewater Books', terms: C.TERMS, tz: TZ, v: 30, n: CARDS.length, share: 'demokeydemokeydemokey1', host: { name: 'Nora' }, updatedAt: new Date(NOW).toISOString() };
    var cards = CARDS.map(function (row) {
      var role = row[2] === 'Nora' ? 'owner' : 'till';
      var card = C.sell(book, row[3], { now: at(row[1]), role: role, who: row[2], code: row[0] });
      row[4].forEach(function (m) { card = C.actCard(card, m[2], { now: at(m[0]), role: m[1] === 'Nora' ? 'owner' : 'till', who: m[1] }); });
      return card;
    });
    return { book: book, cards: cards };
  }

  return { NOW: NOW, TZ: TZ, CARDS: CARDS, build: build };
}));
