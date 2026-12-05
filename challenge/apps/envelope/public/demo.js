/* Envelope - the made-up household behind "See one half-done". Built by
 * the same rules as a real one (EnvelopeCore.act), held in memory only,
 * and never sent anywhere. Every name is invented.
 *
 * The Okafors' holiday tips: nine people, a $400 budget and a list that
 * comes to $515 at the customs - until "Trim to fit" is tapped. Maria the
 * cleaner is locked at her full visit, the dog walker and the door staff
 * are already given, and the mail carrier is a gift, never cash.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./envelope-core'));
  else root.EnvelopeDemo = factory(root.EnvelopeCore);
}(typeof self !== 'undefined' ? self : this, function (C) {
  'use strict';

  var NOW = Date.parse('2026-12-05T15:00:00Z');
  var PEOPLE = [
    { role: 'cleaner', name: 'Maria', base: 120 },
    { role: 'sitter', name: 'Jo', base: 75 },
    { role: 'dogwalker', name: 'Sam', base: 100 },
    { role: 'hair', name: 'Dee', base: 65 },
    { role: 'super', name: 'Mr Alvarez' },
    { role: 'doorman', name: 'Tunde' },
    { role: 'teacher', name: 'Ms Park' },
    { role: 'mail' },
    { role: 'trash' },
  ];

  function build() {
    var n = 0;
    function ctx(who) {
      var ids = [];
      for (var i = 0; i < 24; i++) { n++; ids.push('x' + String(n).padStart(8, '0')); }
      return { now: NOW + n, role: 'host', who: who || 'Ada', ids: ids, keys: ['demokeydemokeydemokey0'] };
    }
    var doc = { id: 'DEMOdemoDEMOdemo', title: 'Holiday tips 2026', year: 2026, budget: 400, sign: 'The Okafors', by: '2026-12-24', notes: 'small', v: 1, share: 'demokeydemokeydemokey1', host: { name: 'Ada' }, people: {}, updatedAt: new Date(NOW).toISOString() };
    function act(a, who) { doc = C.patch(doc, C.act(doc, a, ctx(who))); }
    function pid(label) { return C.personIds(doc).filter(function (id) { return C.labelOf(doc.people[id]) === label; })[0]; }
    act({ t: 'add', people: PEOPLE });
    act({ t: 'lock', pid: pid('Maria'), on: 1 });
    act({ t: 'give', pid: pid('Sam'), on: 1 }, 'Chidi');
    act({ t: 'give', pid: pid('Tunde'), on: 1 });
    doc.v = 12;
    return doc;
  }

  return { NOW: NOW, PEOPLE: PEOPLE, build: build };
}));
