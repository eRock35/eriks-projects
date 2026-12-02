/* Handback - the made-up register behind "See one mid-handback". Built by
 * the same rules as a real one (HandbackCore.act and .mine), held in memory
 * only, and never sent anywhere. Every name and every tag is invented.
 *
 * Northside Studio, on Wednesday December 2: eight people, sixteen things.
 * Dana left six days ago with a laptop in the post and a badge she cannot
 * find; Priya's last day is Friday; Marcus has handed everything back and
 * has his receipt; Leo says one of his monitors is not his.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./handback-core'));
  else root.HandbackDemo = factory(root.HandbackCore);
}(typeof self !== 'undefined' ? self : this, function (C) {
  'use strict';

  var TODAY = '2026-12-02';
  var NOW = Date.parse('2026-12-02T15:00:00Z');
  var DAY = 86400000;
  var KIT = [
    ['MacBook Pro 14', 'LT-0142', 1800, 'Dana R.'], ['iPhone 15', 'PH-0031', 700, 'Dana R.'], ['Office badge', 'B-118', 0, 'Dana R.'],
    ['MacBook Air 13', 'LT-0150', 1200, 'Priya N.'], ['Dell 27 monitor', 'MN-0044', 320, 'Priya N.'], ['Front door key', 'K-12', 0, 'Priya N.'],
    ['ThinkPad X1', 'LT-0139', 1500, 'Marcus T.'], ['Office badge', 'B-104', 0, 'Marcus T.'],
    ['MacBook Pro 16', 'LT-0155', 2400, 'Leo K.'], ['Dell 27 monitor', 'MN-0041', 320, 'Leo K.'],
    ['Company card', 'CC-07', 0, 'Ana M.'], ['MacBook Air 13', 'LT-0147', 1200, 'Ana M.'],
    ['iPad', 'TB-0009', 450, 'Bea L.'], ['Van key', 'K-31', 0, 'Tomas V.'],
    ['Jabra headset', 'HS-0020', 90, ''], ['MacBook Air 13', 'LT-0122', 1200, ''],
  ];

  function build() {
    var n = 0;
    function ctx(at) {
      var ids = [], keys = [];
      for (var i = 0; i < 40; i++) { n++; ids.push('x' + String(n).padStart(8, '0')); keys.push(('demokey' + String(n).padStart(4, '0') + 'xxxxxxxxxxxxxxxx').slice(0, 22)); }
      return { now: at, today: TODAY, by: 'Sam', ids: ids, keys: keys };
    }
    var doc = { id: 'DEMOdemoDEMOdemo', title: 'Northside Studio', note: 'Drop it at the front desk, or ask me for a prepaid label', cur: '$', v: 1, host: { name: 'Sam' }, people: {}, items: {}, log: [], updatedAt: new Date(NOW).toISOString() };
    function act(a, at) { doc = C.patch(doc, C.act(doc, a, ctx(at))); }
    function pid(name) { return C.personIds(doc).filter(function (id) { return doc.people[id].name === name; })[0]; }
    function iid(tag) { return C.itemIds(doc).filter(function (id) { return doc.items[id].tag === tag; })[0]; }
    function mine(name, a, at) { doc = C.patch(doc, C.mine(doc, pid(name), a, { now: at })); }

    act({ t: 'additems', items: KIT.map(function (k) { return { label: k[0], tag: k[1], value: k[2], who: k[3] }; }) }, NOW - 200 * DAY);
    ['LT-0142', 'PH-0031', 'B-118'].forEach(function (t) { mine('Dana R.', { t: 'ack', iid: iid(t) }, NOW - 190 * DAY); });
    mine('Priya N.', { t: 'ack', iid: iid('LT-0150') }, NOW - 188 * DAY);
    ['CC-07', 'LT-0147'].forEach(function (t) { mine('Ana M.', { t: 'ack', iid: iid(t) }, NOW - 185 * DAY); });
    mine('Leo K.', { t: 'ack', iid: iid('LT-0155') }, NOW - 30 * DAY);
    mine('Leo K.', { t: 'flag', iid: iid('MN-0041'), n: 'Gave it to Bea when she moved desks' }, NOW - 30 * DAY);

    act({ t: 'leave', pid: pid('Marcus T.'), last: '2026-11-20' }, NOW - 16 * DAY);
    act({ t: 'checkin', iid: iid('LT-0139'), cond: 'good' }, NOW - 13 * DAY);
    act({ t: 'checkin', iid: iid('B-104'), cond: 'good' }, NOW - 13 * DAY + 60000);

    act({ t: 'leave', pid: pid('Dana R.'), last: '2026-11-26' }, NOW - 10 * DAY);
    act({ t: 'checkin', iid: iid('PH-0031'), cond: 'worn', n: 'Cracked corner' }, NOW - 7 * DAY);
    act({ t: 'leave', pid: pid('Priya N.'), last: '2026-12-04' }, NOW - 3 * DAY);
    mine('Dana R.', { t: 'way', iid: iid('LT-0142'), w: 'post', ref: '1Z 88A 4F2 0147' }, NOW - 2 * DAY);
    mine('Dana R.', { t: 'way', iid: iid('B-118'), w: 'lost' }, NOW - 2 * DAY + 60000);
    mine('Priya N.', { t: 'way', iid: iid('LT-0150'), w: 'bring' }, NOW - DAY);
    doc.v = 40;
    return doc;
  }
  /** Who the visitor is in the example: the keeper, or Priya with her own
   *  link open. */
  function who(doc, role) {
    if (role !== 'holder') return { role: 'host' };
    return { role: 'holder', pid: C.personIds(doc).filter(function (id) { return doc.people[id].name === 'Priya N.'; })[0] };
  }

  return { TODAY: TODAY, NOW: NOW, build: build, who: who };
}));
