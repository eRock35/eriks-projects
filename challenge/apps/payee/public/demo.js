/* Payee - the made-up book behind "See one". Built by the same rules as a
 * real one (PayeeCore.act), held in memory only, and never sent anywhere.
 * Every name is invented.
 *
 * Maple Street Bakery, tax year 2026. Ada keeps the books. It is Friday,
 * December 11: nine payees, five forms on the way, three W-9s still to
 * come - and Sam, a decorator, says the amount does not match his own
 * records. The page can be seen as Ada, as Sam (who was sent his own
 * link) or as the accountant (who was sent the read-only one).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./payee-core'));
  else root.PayeeDemo = factory(root.PayeeCore);
}(typeof self !== 'undefined' ? self : this, function (C) {
  'use strict';

  var NOW = Date.parse('2026-12-11T15:00:00Z');
  var TODAY = '2026-12-11';
  var DAY = 86400000;
  var P = function (n) { return 'p00000000000000' + (n < 16 ? '0' : '') + n.toString(16); };
  var K = function (n) { return ('demo-key-for-payee-' + n + '-xxxxxxxx').slice(0, 22); };
  var SAM = P(8);
  // name, what for, business type, paid directly, by card (dollars)
  var ROWS = [
    ['Dana Ortiz', 'services', 'individual', 4200, 0],
    ['Bright Window Cleaning', 'services', 'unknown', 2600, 450],
    ['Hale & Finch Law Office', 'legal', 'ccorp', 2500, 0],
    ['Corner Unit Partners', 'rent', 'partnership', 18000, 0],
    ['Pixel & Ink Design Inc', 'services', 'scorp', 6400, 0],
    ['Juno Reyes', 'services', 'individual', 1650, 0],
    ['Rosa’s Flour Supply', 'goods', 'unknown', 9100, 0],
    ['Sam Okafor', 'services', 'unknown', 3100, 0],
    ['Tally Signs', 'services', 'individual', 0, 2300],
  ];

  function build() {
    var doc = { id: 'DEMOdemoDEMOdemo', title: 'Maple Street Bakery', year: 2026, v: 1, share: K(0), host: { name: 'Ada' }, payees: {}, updatedAt: new Date(NOW).toISOString() };
    var seq = 0;
    function go(a, role, me, at) {
      seq++;
      var ctx = { now: at || NOW - 20 * DAY + seq * 1000, role: role || 'host', me: me || '', ids: [P(seq)], keys: [K(seq)] };
      doc = C.patch(doc, C.act(doc, a, ctx));
    }
    ROWS.forEach(function (r) { go({ t: 'add', name: r[0], kind: r[1], ent: r[2], direct: r[3] * 100, card: r[4] * 100, note: '' }); });
    go({ t: 'w9', pid: P(1), to: 'have' });
    go({ t: 'w9', pid: P(4), to: 'have' });
    go({ t: 'ask', pid: P(2) }, 'host', '', NOW - 9 * DAY);
    go({ t: 'ask', pid: P(8) }, 'host', '', NOW - 3 * DAY);
    go({ t: 'answer', ent: 'individual', sent: true, how: 'email', match: 'no', note: 'I have $3,400 - check the March invoice' }, 'payee', SAM, NOW - 2 * DAY);
    return doc;
  }

  return { NOW: NOW, TODAY: TODAY, SAM: SAM, P: P, build: build };
}));
