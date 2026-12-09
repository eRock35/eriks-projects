/* Preflight - the example files. Three made-up payment files, written by
 * the little NACHA writer below (the tests use it too) and checked by the
 * same rules as a real one. Every company, person, routing number, account
 * number and IBAN here is invented: the routing numbers are made-up digits
 * with a check digit worked out, and the IBANs are the published examples.
 *
 * The examples are checked as of Wednesday December 9, 2026, so what they
 * say about dates never changes.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.PreflightDemo = factory();
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var TODAY = '2026-12-09';

  function R(s, n) { s = String(s === undefined ? '' : s); return (s + new Array(n + 1).join(' ')).slice(0, n); }
  function Z(v, n) { return (new Array(n + 1).join('0') + String(v)).slice(-n); }
  /** Eight digits and their check digit: a routing number that holds. */
  function routing(eight) {
    var w = [3, 7, 1], sum = 0;
    for (var i = 0; i < 8; i++) sum += Number(eight[i]) * w[i % 3];
    return eight + String((10 - (sum % 10)) % 10);
  }

  /** A whole NACHA file from a plain description; every total worked out.
   *  spec: {dest, origin, destName, originName, date, time, pad (default
   *  true), batches: [{svc, company, id, sec, desc, eff, odfi, n, entries:
   *  [{tc, rt, acct, cents, id, name, addenda}]}]} */
  function nacha(spec) {
    var out = [], fc = { n: 0, hash: 0, debit: 0, credit: 0 };
    out.push('101 ' + spec.dest + R(spec.origin, 10) + spec.date + (spec.time || '0930') + 'A094101' + R(spec.destName, 23) + R(spec.originName, 23) + R('', 8));
    spec.batches.forEach(function (b, bi) {
      var num = b.n === undefined ? bi + 1 : b.n, bc = { n: 0, hash: 0, debit: 0, credit: 0 };
      out.push('5' + b.svc + R(b.company, 16) + R('', 20) + R(b.id, 10) + b.sec + R(b.desc, 10) + R('', 6) + b.eff + '   1' + b.odfi + Z(num, 7));
      b.entries.forEach(function (e, ei) {
        var seq = Z(ei + 1, 7), debit = Number(e.tc[1]) >= 5;
        out.push('6' + e.tc + e.rt + R(e.acct, 17) + Z(e.cents, 10) + R(e.id || '', 15) + R(e.name, 22) + '  ' + (e.addenda ? '1' : '0') + b.odfi + seq);
        bc.n++; bc.hash += Number(e.rt.slice(0, 8));
        if (debit) bc.debit += e.cents; else bc.credit += e.cents;
        if (e.addenda) { out.push('705' + R(e.addenda, 80) + '0001' + seq); bc.n++; }
      });
      out.push('8' + b.svc + Z(bc.n, 6) + Z(bc.hash % 10000000000, 10) + Z(bc.debit, 12) + Z(bc.credit, 12) + R(b.id, 10) + R('', 25) + b.odfi + Z(num, 7));
      fc.n += bc.n; fc.hash += bc.hash; fc.debit += bc.debit; fc.credit += bc.credit;
    });
    var records = out.length + 1, blocks = Math.ceil(records / 10);
    out.push('9' + Z(spec.batches.length, 6) + Z(blocks, 6) + Z(fc.n, 8) + Z(fc.hash % 10000000000, 10) + Z(fc.debit, 12) + Z(fc.credit, 12) + R('', 39));
    if (spec.pad !== false) while (out.length % 10) out.push(new Array(95).join('9'));
    return out.join('\n') + '\n';
  }

  var BANK = routing('12345678');            // the made-up bank the files go to
  var ODFI = BANK.slice(0, 8);
  var RT = [routing('23456789'), routing('34567890'), routing('45678901'), routing('56789012')];

  function payrollSpec() {
    var people = [
      ['NORA OKORO', 0, '000111222301', 184250], ['ELI BRANDT', 1, '000111222302', 162000], ['PRIYA RAMAN', 2, '000111222303', 171575],
      ['SAM DELGADO', 0, '000111222304', 98040], ['JUNE PARK', 3, '000111222305', 143300], ['TOMAS REYES', 1, '000111222306', 120000],
      ['ADA WINTER', 2, '000111222307', 156825], ['LEO MARCH', 0, '000111222308', 88000], ['MINA SATO', 3, '000111222309', 132460],
      ['OWEN HALE', 1, '000111222310', 120000], ['RUTH ABARA', 2, '000111222311', 147700], ['TOMAS REYES', 1, '000111222306', 120000],
    ];
    return {
      dest: BANK, origin: '1234567890', destName: 'HARBOR STATE BANK', originName: 'TIDEWATER BOOKS', date: '261209',
      batches: [{
        svc: '220', company: 'TIDEWATER BOOKS', id: '1234567890', sec: 'PPD', desc: 'PAYROLL', eff: '261212', odfi: ODFI,
        entries: people.map(function (p) { return { tc: '22', rt: RT[p[1]], acct: p[2], cents: p[3], id: '', name: p[0] }; }),
      }],
    };
  }
  /** The payroll file with what goes wrong in real life: a total nobody
   *  redid after an amount was changed, a mistyped routing number, a line
   *  an editor trimmed, a person paid twice and a Saturday. */
  function payrollBroken() {
    var spec = payrollSpec();
    // One digit of June's routing number typed wrong - before the totals
    // were made, so the hash agrees and only the check digit gives it away.
    var bad = spec.batches[0].entries[4];
    bad.rt = bad.rt.slice(0, 3) + String((Number(bad.rt[3]) + 1) % 10) + bad.rt.slice(4);
    var lines = nacha(spec).split('\n');
    // Ada's pay raised by $100 in a text editor, after the totals were made.
    lines[8] = lines[8].slice(0, 29) + Z(156825 + 10000, 10) + lines[8].slice(39);
    // And the editor trimmed the spaces off the end of the file header.
    lines[0] = lines[0].replace(/ +$/, '');
    return lines.join('\n');
  }
  function vendorsClean() {
    return nacha({
      dest: BANK, origin: '1234567890', destName: 'HARBOR STATE BANK', originName: 'TIDEWATER BOOKS', date: '261209',
      batches: [
        { svc: '220', company: 'TIDEWATER BOOKS', id: '1234567890', sec: 'CCD', desc: 'VENDOR PAY', eff: '261211', odfi: ODFI, entries: [
          { tc: '22', rt: RT[0], acct: '7700123401', cents: 248000, id: 'INV-4471', name: 'NORTHLIGHT PAPER CO', addenda: 'INVOICE 4471 NOVEMBER STOCK' },
          { tc: '22', rt: RT[1], acct: '7700123402', cents: 61250, id: 'INV-0932', name: 'BAYSIDE COURIERS', addenda: 'INVOICE 0932' },
          { tc: '32', rt: RT[2], acct: '7700123403', cents: 115000, id: 'RENT-DEC', name: 'QUAY STREET HOLDINGS' },
        ] },
        { svc: '225', company: 'TIDEWATER BOOKS', id: '1234567890', sec: 'CCD', desc: 'MEMBERSHIP', eff: '261214', odfi: ODFI, entries: [
          { tc: '27', rt: RT[3], acct: '7700123404', cents: 45000, id: 'CLUB-118', name: 'HOLLIS READING GROUP' },
          { tc: '27', rt: RT[0], acct: '7700123405', cents: 45000, id: 'CLUB-121', name: 'MARLOW SCHOOL LIBRARY' },
        ] },
      ],
    });
  }
  function painBroken() {
    function tx(id, amt, name, iban, note) {
      return '      <CdtTrfTxInf>\n        <PmtId><EndToEndId>' + id + '</EndToEndId></PmtId>\n        <Amt><InstdAmt Ccy="EUR">' + amt + '</InstdAmt></Amt>\n        <Cdtr><Nm>' + name + '</Nm></Cdtr>\n        <CdtrAcct><Id><IBAN>' + iban + '</IBAN></Id></CdtrAcct>\n        <RmtInf><Ustrd>' + note + '</Ustrd></RmtInf>\n      </CdtTrfTxInf>\n';
    }
    return '<?xml version="1.0" encoding="UTF-8"?>\n<Document xmlns="urn:iso:std:iso:20022:tech:xsd:pain.001.001.03">\n  <CstmrCdtTrfInitn>\n    <GrpHdr>\n      <MsgId>TIDEWATER-2026-12-09-01</MsgId>\n      <CreDtTm>2026-12-09T10:30:00</CreDtTm>\n      <NbOfTxs>5</NbOfTxs>\n      <CtrlSum>7420.50</CtrlSum>\n      <InitgPty><Nm>Tidewater Books</Nm></InitgPty>\n    </GrpHdr>\n    <PmtInf>\n      <PmtInfId>SUPPLIERS-DEC</PmtInfId>\n      <PmtMtd>TRF</PmtMtd>\n      <ReqdExctnDt>2026-12-11</ReqdExctnDt>\n      <Dbtr><Nm>Tidewater Books</Nm></Dbtr>\n      <DbtrAcct><Id><IBAN>DE89370400440532013000</IBAN></Id></DbtrAcct>\n      <DbtrAgt><FinInstnId><BIC>COBADEFFXXX</BIC></FinInstnId></DbtrAgt>\n' +
      tx('INV-2201', '2480.00', 'Northlight Paper', 'NL91ABNA0417164300', 'Invoice 2201') +
      tx('INV-2202', '612.50', 'Bayside Couriers', 'FR1420041010050500013M02606', 'Invoice 2202') +
      tx('INV-2203', '1150.00', 'Quay Street Holdings', 'GB82WEST12345698765433', 'Rent December') +
      tx('INV-2204', '3278.00', 'Atelier Müller', 'BE68539007547034', 'Invoice 2204') +
      '    </PmtInf>\n  </CstmrCdtTrfInitn>\n</Document>\n';
  }

  function samples() {
    return [
      { id: 'payroll', title: 'payroll-dec-11.ach', name: 'A payroll file with five things wrong', blurb: 'Twelve people, one batch. Someone raised a pay amount in a text editor after the totals were made.', text: payrollBroken() },
      { id: 'vendors', title: 'vendors-dec.ach', name: 'A clean file: suppliers and membership debits', blurb: 'Two batches, payment details attached. Nothing wrong with it.', text: vendorsClean() },
      { id: 'sepa', title: 'suppliers-dec.xml', name: 'A pain.001 XML file with four things wrong', blurb: 'Four euro payments whose count, sum and one IBAN do not hold.', text: painBroken() },
    ];
  }

  return { TODAY: TODAY, R: R, Z: Z, routing: routing, nacha: nacha, BANK: BANK, ODFI: ODFI, RT: RT, payrollSpec: payrollSpec, payrollBroken: payrollBroken, vendorsClean: vendorsClean, painBroken: painBroken, samples: samples };
}));
