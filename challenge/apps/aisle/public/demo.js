/* Aisle - the made-up count behind "See one half-counted". Built by the
 * same rules as a real one (AisleCore.act, .count and .me), held in memory
 * only, and never sent anywhere. Every name is invented.
 *
 *   build()  Juniper Gift Shop's year-end count: 18 items in three
 *            sections, blind, three people counting. Ana runs it; the
 *            visitor is Sam, who has the Back room.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./aisle-core'));
  else root.AisleDemo = factory(root.AisleCore);
}(typeof self !== 'undefined' ? self : this, function (C) {
  'use strict';

  var NOW = Date.parse('2026-11-30T15:00:00Z');
  var TAG = 'demodemodemodemodemodemodemodemo';
  var PRIYA = 'demopriyademopriyademopriyademop';
  var HOST = { role: 'host', tag: 'demohost', name: 'Ana' };
  var LIST = [
    '# Front shelves',
    'C-101, Soy candle - cedar, 24, 6.50',
    'C-102, Soy candle - fig, 18, 6.50',
    'M-210, Stoneware mug, 30, 5.25',
    'K-330, Linen tea towel, 40, 4.00',
    'P-400, Greeting cards (single), 220, 0.90',
    'J-512, Enamel pin, 65, 1.75',
    'B-620, Beeswax wraps (3 pack), 16, 7.20',
    '# Counter',
    'G-700, Gift wrap roll, 45, 1.10',
    'S-715, Stickers sheet, 120, 0.45',
    'L-733, Lip balm, 36, 2.10',
    'T-750, Tote bag, 22, 3.80',
    '# Back room',
    'C-101B, Soy candle - cedar (case of 12), 6, 78.00',
    'M-210B, Stoneware mug (case of 6), 8, 31.50',
    'X-900, Holiday ornament, 150, 2.40',
    'X-905, Advent calendar, 12, 9.75',
    'R-880, Ribbon spool, 28, 1.60',
    'N-860, Notebook - dotted, 34, 3.10',
    'W-840, Wrapping tissue (ream), 9, 11.00',
  ].join('\n');

  function dice() { var i = 0; return function (n) { i = (i * 7 + 3) % 1009; return i % n; }; }
  function build() {
    var doc = {
      id: 'DEMOdemoDEMOdemo', code: 'JNPR26', title: 'Juniper Gift Shop - year-end count', blind: true, v: 1, closed: 0,
      host: { name: 'Ana', keyHash: 'demohost' }, members: {}, secs: {}, items: {}, cn: {},
      createdAt: new Date(NOW).toISOString(), updatedAt: new Date(NOW).toISOString(),
    };
    doc = C.patch(doc, C.act(doc, { t: 'additems', text: LIST }, { now: NOW, rand: dice() }));
    doc.members[TAG] = { name: 'Sam', ts: NOW + 1 };
    doc.members[PRIYA] = { name: 'Priya', ts: NOW + 2 };
    var sam = { role: 'member', tag: TAG, name: 'Sam' }, priya = { role: 'member', tag: PRIYA, name: 'Priya' };
    var secs = C.secIds(doc), ids = C.itemIds(doc), t = NOW + 1000;
    doc = C.patch(doc, C.me(doc, { t: 'take', sid: secs[0] }, priya, { now: t }));
    doc = C.patch(doc, C.me(doc, { t: 'take', sid: secs[1] }, HOST, { now: t }));
    doc = C.patch(doc, C.me(doc, { t: 'take', sid: secs[2] }, sam, { now: t }));
    var put = function (i, q, who, again) { t += 40000; doc = C.patch(doc, C.count(doc, { i: ids[i], q: q, again: again }, who, { now: t })); };
    // Front shelves (Priya): mostly right, two short.
    put(0, 24, priya); put(1, 16, priya); put(2, 30, priya); put(3, 40, priya); put(4, 212, priya); put(5, 65, priya);
    // The fig candles really are two short: Ana counted them again.
    put(1, 16, HOST);
    // Counter (Ana): one over, one to go.
    put(7, 45, HOST); put(8, 126, HOST); put(9, 36, HOST);
    // Back room (Sam, the visitor): three in, one of them off.
    put(11, 6, sam); put(12, 7, sam); put(13, 150, sam);
    // Found on a shelf, not on the list.
    doc = C.patch(doc, C.me(doc, { t: 'found', sid: secs[0], name: 'Soy candle - pine (last year)', q: 5 }, priya, { now: t + 1000, rand: dice() }));
    return doc;
  }
  /** Who the visitor is, in either seat. */
  function who(doc, role) {
    return role === 'host' ? HOST : { role: 'member', tag: TAG, name: 'Sam' };
  }
  return { NOW: NOW, TAG: TAG, LIST: LIST, build: build, who: who };
}));
