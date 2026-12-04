/* Shred - the made-up schedule behind "See one in use". Built by the same
 * rules as a real one (ShredCore.act, .mine and .sign), held in memory
 * only, and never sent anywhere. Every name is invented.
 *
 * Harbour & Finch, a firm of about thirty, on Thursday December 3: ten
 * kinds of data. Dana approved the schedule in September; two rows were
 * added since and are not approved. The rejected CVs are 13 days late and
 * Maya has said what is in the way; the CCTV is due today; the customer
 * contracts are on hold; the staff health notes have no period yet.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./shred-core'));
  else root.ShredDemo = factory(root.ShredCore);
}(typeof self !== 'undefined' ? self : this, function (C) {
  'use strict';

  var TODAY = '2026-12-03';
  var NOW = Date.parse('2026-12-03T15:00:00Z');
  var ROWS = [
    { label: 'Rejected applicants’ CVs', n: 6, unit: 'm', from: 'end', every: 3, where: 'Hiring inbox and shared drive', basis: 'need', who: 'Maya' },
    { label: 'Employee files (leavers)', n: 6, unit: 'y', from: 'end', every: 12, where: 'HR drive', basis: 'law', who: 'Maya' },
    { label: 'Payroll records', n: 7, unit: 'y', from: 'fy', every: 12, where: 'Payroll system', basis: 'law', who: 'Jo' },
    { label: 'Customer invoices', n: 7, unit: 'y', from: 'fy', every: 12, where: 'Accounting system', basis: 'law', who: 'Jo' },
    { label: 'Customer contracts', n: 6, unit: 'y', from: 'end', every: 12, where: 'Contracts folder', basis: 'contract', who: 'Jo' },
    { label: 'CCTV footage', n: 30, unit: 'd', from: 'made', every: 1, where: 'Camera recorder', basis: 'need', who: 'Leo' },
    { label: 'Visitor sign-in book', n: 90, unit: 'd', from: 'made', every: 3, where: 'Front desk tablet', basis: 'need', who: 'Leo' },
    { label: 'Support tickets', n: 2, unit: 'y', from: 'end', every: 6, where: 'Helpdesk', g: 1, who: 'Leo' },
  ];

  function build() {
    var n = 0;
    function ctx(day, by) {
      var ids = [], keys = [];
      for (var i = 0; i < 40; i++) { n++; ids.push('x' + String(n).padStart(8, '0')); keys.push(('demokey' + String(n).padStart(4, '0') + 'xxxxxxxxxxxxxxxx').slice(0, 22)); }
      return { now: Date.parse(day + 'T10:00:00Z') + n * 1000, today: day, by: by || 'Sam', ids: ids, keys: keys };
    }
    var doc = { id: 'DEMOdemoDEMOdemo', title: 'Harbour & Finch', v: 1, host: { name: 'Sam' }, sign: { k: 'demokeyAPPROVERxxxxxxx' }, people: {}, rows: {}, ev: [], log: [], updatedAt: new Date(NOW).toISOString() };
    function act(a, day) { doc = C.patch(doc, C.act(doc, a, ctx(day))); }
    function pid(name) { return C.personIds(doc).filter(function (id) { return doc.people[id].name === name; })[0]; }
    function rid(label) { return C.rowIds(doc).filter(function (id) { return doc.rows[id].label.indexOf(label) === 0; })[0]; }
    function mine(name, a, day) { doc = C.patch(doc, C.mine(doc, pid(name), a, ctx(day))); }

    act({ t: 'addrows', rows: ROWS }, '2025-11-10');
    mine('Maya', { t: 'run', rid: rid('Rejected'), kind: 'done', c: 61 }, '2025-11-18');
    mine('Maya', { t: 'run', rid: rid('Employee files'), kind: 'done', c: 4, n: 'Paper copies shredded too' }, '2026-01-15');
    mine('Maya', { t: 'run', rid: rid('Rejected'), kind: 'done', c: 38 }, '2026-02-19');
    mine('Jo', { t: 'run', rid: rid('Payroll'), kind: 'done', c: 212 }, '2026-04-10');
    mine('Jo', { t: 'run', rid: rid('Customer invoices'), kind: 'done', c: 1840 }, '2026-04-10');
    mine('Leo', { t: 'run', rid: rid('Support'), kind: 'done', c: 903 }, '2026-04-02');
    mine('Maya', { t: 'run', rid: rid('Rejected'), kind: 'done', c: 44 }, '2026-05-20');
    mine('Maya', { t: 'run', rid: rid('Rejected'), kind: 'done', c: 52 }, '2026-08-20');
    doc = C.patch(doc, C.sign(doc, { t: 'approve', name: 'Dana' }, ctx('2026-09-01')));
    mine('Leo', { t: 'run', rid: rid('Visitor'), kind: 'done', c: 310 }, '2026-09-10');
    mine('Leo', { t: 'run', rid: rid('Support'), kind: 'done', c: 688 }, '2026-10-01');
    act({ t: 'hold', rid: rid('Customer contracts'), why: 'Open dispute with a former client - keep everything until it closes' }, '2026-10-12');
    mine('Leo', { t: 'run', rid: rid('CCTV'), kind: 'done' }, '2026-10-03');
    mine('Leo', { t: 'run', rid: rid('CCTV'), kind: 'done' }, '2026-11-03');
    act({ t: 'addrows', rows: [{ label: 'Newsletter subscribers', n: 2, unit: 'y', from: 'last', every: 6, where: 'Mailing tool', basis: 'consent' }, { label: 'Staff health notes', where: 'HR drive, locked folder', who: 'Maya' }] }, '2026-11-28');
    mine('Maya', { t: 'cant', rid: rid('Rejected'), n: 'Waiting for access to the old hiring inbox' }, '2026-11-30');
    doc.v = 40;
    return doc;
  }
  /** Who the visitor is in the example: Sam who keeps the schedule, Maya
   *  who owns three rows, or Dana who approves it. */
  function who(doc, role) {
    if (role === 'approver') return { role: 'approver' };
    if (role !== 'owner') return { role: 'host' };
    return { role: 'owner', pid: C.personIds(doc).filter(function (id) { return doc.people[id].name === 'Maya'; })[0] };
  }

  return { TODAY: TODAY, NOW: NOW, build: build, who: who };
}));
