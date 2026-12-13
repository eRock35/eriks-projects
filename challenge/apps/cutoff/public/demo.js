/* Cutoff - the made-up shop behind "See one". Built by the same rules as
 * a real one (CutoffCore.act), held in memory only, and never sent
 * anywhere. Every name is invented.
 *
 * Fern & Finch Candles, in Central time. It is Sunday, December 13, 2026,
 * ten in the morning: Christmas Eve is eleven days off, economy shipping
 * closed on Friday, and standard shipping closes on Tuesday at 2 PM. The
 * page can be seen as Noor (who runs the shop) or as a customer who
 * tapped the link in the shop's profile.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./cutoff-core'));
  else root.CutoffDemo = factory(root.CutoffCore);
}(typeof self !== 'undefined' ? self : this, function (C) {
  'use strict';

  var NOW = Date.parse('2026-12-13T16:00:00Z');
  var M = function (n) { return 'm00000000000000' + (n < 16 ? '0' : '') + n.toString(16); };
  var KEYS = ['economy', 'standard', 'express', 'overnight', 'local', 'pickup'];

  function build() {
    var at = NOW - 12 * C.DAY;
    var doc = C.cleanPlan({ title: 'Fern & Finch Candles', occasion: 'Christmas', target: '2026-12-24', tz: 'America/Chicago', cut: '14:00', ships: [1, 2, 3, 4, 5], pad: 1, note: 'Free gift wrap on every order.', after: 'Gift cards by email, right up to the day.' }, '2026-12-01');
    doc.id = 'DEMOdemoDEMOdemo'; doc.v = 1; doc.closed = []; doc.live = false; doc.host = { name: 'Noor' };
    doc.methods = C.starter(KEYS, KEYS.map(function (_k, i) { return M(i + 1); }), at);
    doc.updatedAt = new Date(NOW).toISOString();
    doc = C.patch(doc, C.act(doc, { t: 'publish', on: true }, { now: at + 1000, role: 'host', ids: [M(20)] }));
    return doc;
  }

  return { NOW: NOW, M: M, build: build };
}));
