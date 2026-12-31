// The example: a made-up capsule sealed a year ago by four friends and
// opened today - nine predictions, six already marked, so the page shows
// what the wait is for. Built from a fixed list (no dice, no clock: the
// day is handed in). Every name is made up. The same rules and the same
// page draw it; it lives in memory only and nothing is sent anywhere.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SealedDemo = factory();
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  // [who, what they predicted, how it went (true, false, or null: not said yet)]
  const NOTES = [
    ['Ana', 'Ben finally passes his driving test', true],
    ['Ana', 'We all go camping and it rains the whole time', true],
    ['Ben', 'Ana moves out of the flat with the mould', false],
    ['Ben', 'Somebody here gets a dog', true],
    ['Cy', 'The cafe on the corner closes', false],
    ['Cy', 'Priya runs the half marathon she keeps talking about', true],
    ['Cy', 'I learn to make bread that is not a brick', null],
    ['Priya', 'Cy changes jobs again', null],
    ['Priya', 'We are all back here this time next year', null],
  ];
  function make(today) {
    const open = /^\d{4}-\d{2}-\d{2}$/.test(today) ? today : '2026-12-31';
    const notes = {};
    NOTES.forEach(([who, text, hit], i) => { notes[`n0000d${String(i + 1).padStart(3, '0')}`] = { who, text, hit, at: i + 1 }; });
    return { id: '', title: 'New Year at Ana’s', open, v: 1, notes };
  }
  return { make };
}));
