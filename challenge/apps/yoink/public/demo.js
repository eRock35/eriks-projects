/* Yoink - the made-up swaps behind "See one mid-swap". Built by the same
 * rules as a real one (YoinkCore.act, .me and .play), held in memory only,
 * and never sent anywhere. Every name and every gift is invented.
 *
 *   build('room')    The Office White Elephant: eight players in one room,
 *                    four gifts open, three steals - and Grandpa Joe has
 *                    just taken the visitor's waffle iron, so the visitor
 *                    (Maya) is up.
 *   build('remote')  The Cousins' Swap: six cousins in six cities, every
 *                    gift wrapped here ahead of time, two open.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./yoink-core'));
  else root.YoinkDemo = factory(root.YoinkCore);
}(typeof self !== 'undefined' ? self : this, function (C) {
  'use strict';

  var NOW = Date.parse('2026-12-01T19:00:00Z');
  var TAG = 'demodemodemodemodemodemodemodemo';
  var NAMES = ['Sam', 'Maya', 'Priya', 'Leo', 'Grandpa Joe', 'Bea', 'Tomas', 'Aunt Di'];
  var GIFTS = ['A cast-iron pan', 'Fuzzy socks', 'A jigsaw of a pizza', 'A desk cactus', 'Hot sauce, three kinds', 'A bird feeder'];
  var HOST = { role: 'host', tag: 'seat', name: 'Sam' };

  function pid(i) { return 'pdemo' + String(i + 1).padStart(2, '0'); }
  // The example's "shuffle" is fixed, so it is the same swap every time.
  function fixed(n) { return 2 % n; }
  function build(where) {
    var remote = where === 'remote', names = remote ? NAMES.slice(0, 6) : NAMES;
    var doc = {
      id: 'DEMOdemoDEMOdemo', code: remote ? 'CZN246' : 'ELF246', title: remote ? 'The Cousins’ Swap' : 'The Office White Elephant', note: remote ? 'Under $25, posted by the 15th' : '$20 limit, wrapped',
      where: remote ? 'remote' : 'room', steals: 3, finale: true, open: false, signup: true, v: 1,
      host: { name: 'Sam', keyHash: 'demo', pid: pid(0) }, players: {}, members: {}, gifts: {}, started: 0, order: [], wrap: [], log: [],
      createdAt: new Date(NOW).toISOString(), updatedAt: new Date(NOW).toISOString(),
    };
    doc = C.patch(doc, C.act(doc, { t: 'addplayers', names: names }, { now: NOW, ids: names.map(function (_n, i) { return pid(i); }) }));
    doc.members[TAG] = { name: 'Maya', ts: NOW, pid: pid(1) };
    if (remote) names.forEach(function (_n, i) { doc = C.patch(doc, C.act(doc, { t: 'wrapfor', id: pid(i), what: GIFTS[i] }, { now: NOW + i })); });
    doc = C.patch(doc, C.act(doc, { t: 'start', seed: 'listed' }, { now: NOW + 1000, rand: fixed }));
    // In the room: Sam opens; Maya opens; Priya steals from Maya, who opens
    // another; Leo steals the socks on from Priya, who opens; Grandpa Joe
    // takes Maya's waffle iron - so Maya is up again.
    var moves = remote
      ? [{ t: 'open', n: 3 }, { t: 'open', n: 5 }, { t: 'steal', g: 'g5' }]
      : [{ t: 'open', what: 'A scented candle' }, { t: 'open', what: 'Fuzzy socks' }, { t: 'steal', g: 'g2' }, { t: 'open', what: 'A waffle iron' }, { t: 'steal', g: 'g2' }, { t: 'open', what: 'A mystery novel' }, { t: 'steal', g: 'g3' }];
    moves.forEach(function (m, i) { doc = C.patch(doc, C.play(doc, m, HOST, { now: NOW + 60000 * (i + 2) })); });
    return doc;
  }
  /** Who the visitor is, in either seat. */
  function who(doc, role) {
    return role === 'host' ? { role: 'host', tag: 'seat', name: doc.host.name, pid: doc.host.pid } : { role: 'member', tag: TAG, name: 'Maya', pid: doc.members[TAG] ? doc.members[TAG].pid || '' : '' };
  }
  return { NOW: NOW, TAG: TAG, NAMES: NAMES, GIFTS: GIFTS, build: build, who: who };
}));
