/* Champ - the made-up tournaments behind "See one in full swing". Built by
 * the same rules as a real one (ChampCore.act and .report), held in memory
 * only, and never sent anywhere. Every name is invented.
 *
 *   build('ko')  The Garage Ping-Pong Cup: eight players, two tables, three
 *                first-round matches played. The visitor is Maya, on now.
 *   build('rr')  The Back-Yard Cornhole League: five players, one board,
 *                four of ten matches played.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./champ-core'));
  else root.ChampDemo = factory(root.ChampCore);
}(typeof self !== 'undefined' ? self : this, function (C) {
  'use strict';

  var NOW = Date.parse('2026-11-29T19:00:00Z');
  var TAG = 'demodemodemodemodemodemodemodemo';
  var NAMES = ['Maya', 'Sam', 'Grandpa Joe', 'Priya', 'Leo', 'Aunt Di', 'Tomas', 'Bea'];
  var HOST = { role: 'host', tag: 'seat', name: 'Sam' };

  function pid(i) { return 'pdemo' + String(i + 1).padStart(2, '0'); }
  function build(format) {
    var rr = format === 'rr', names = rr ? NAMES.slice(0, 5) : NAMES;
    var doc = {
      id: 'DEMOdemoDEMOdemo', code: rr ? 'YARD42' : 'PNG246', title: rr ? 'The Back-Yard Cornhole League' : 'The Garage Ping-Pong Cup', game: rr ? 'Cornhole, first to 21' : 'Ping-pong, first to 11',
      format: rr ? 'rr' : 'ko', tables: rr ? 1 : 2, open: true, signup: true, v: 1,
      host: { name: 'Sam', keyHash: 'demo', pid: pid(1) }, players: {}, members: {}, started: 0, order: [], res: {}, on: {},
      createdAt: new Date(NOW).toISOString(), updatedAt: new Date(NOW).toISOString(),
    };
    doc = C.patch(doc, C.act(doc, { t: 'addplayers', names: names }, { now: NOW, ids: names.map(function (_n, i) { return pid(i); }) }));
    doc.members[TAG] = { name: 'Maya', ts: NOW, pid: pid(0) };
    doc = C.patch(doc, C.act(doc, { t: 'start', seed: 'listed' }, { now: NOW + 1000 }));
    var played = rr
      ? [['r1m1', 21, 15], ['r1m2', 12, 21], ['r2m0', 21, 18], ['r2m2', 21, 9]]
      : [['r1m0', 11, 7], ['r1m1', 9, 11], ['r1m2', 11, 4]];
    played.forEach(function (p, i) { doc = C.patch(doc, C.report(doc, p[0], { sa: p[1], sb: p[2] }, HOST, { now: NOW + 60000 * (i + 2) })); });
    return doc;
  }
  /** Who the visitor is, in either seat. */
  function who(doc, role) {
    return role === 'host' ? { role: 'host', tag: 'seat', name: doc.host.name, pid: doc.host.pid } : { role: 'member', tag: TAG, name: 'Maya', pid: doc.members[TAG] ? doc.members[TAG].pid || '' : '' };
  }
  return { NOW: NOW, TAG: TAG, NAMES: NAMES, build: build, who: who };
}));
