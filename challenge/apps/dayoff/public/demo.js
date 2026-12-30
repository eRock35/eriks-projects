// The example: a made-up team of five and a year of time off - a week in
// August when three are off and only two may be, one person with their
// own smaller allowance, and one who has booked more days than they have.
// Built from a fixed list (no dice) for the year ahead: this year until
// the end of September, next year after that, so there is always
// something still to come. Every name is made up. The same rules and the
// same page draw it; it lives in memory only and nothing is sent anywhere.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.DayoffDemo = factory();
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  // [name, own allowance or null, [[the Monday on or after MM-DD, working weeks, note], ...]]
  const TEAM = [
    ['Ana', null, [['02-15', 1, ''], ['08-02', 2, 'Away']]],
    ['Ben', null, [['04-05', 1, ''], ['08-09', 2, '']]],
    ['Cy', null, [['08-09', 1, 'Wedding']]],
    ['Priya', 12, [['03-22', 1, ''], ['07-05', 1, '']]],
    ['Sam', null, [['01-04', 1, ''], ['05-24', 2, 'Moving house'], ['10-18', 2, '']]],
  ];
  const DAY = 86400000;
  const iso = (ms) => new Date(ms).toISOString().slice(0, 10);
  /** The first Monday on or after a date, and the Friday that ends `weeks`
   *  working weeks from it - so the example reads the same in any year. */
  function stretch(y, md, weeks) {
    let t = Date.UTC(y, Number(md.slice(0, 2)) - 1, Number(md.slice(3, 5)));
    while (new Date(t).getUTCDay() !== 1) t += DAY;
    return [iso(t), iso(t + (weeks * 7 - 3) * DAY)];
  }
  /** The year the example is about, from "2026-12-30". */
  function year(today) {
    const m = /^(\d{4})-(\d{2})-\d{2}$/.exec(typeof today === 'string' ? today : '');
    if (!m) return 2027;
    return Number(m[1]) + (Number(m[2]) >= 10 ? 1 : 0);
  }
  function make(today) {
    const y = year(today);
    const people = {}, offs = {};
    let n = 0;
    TEAM.forEach(([name, allow, list], i) => {
      const pid = `p0000d${String(i + 1).padStart(3, '0')}`;
      people[pid] = { name, allow, at: i + 1 };
      for (const [md, weeks, note] of list) { n += 1; const [from, to] = stretch(y, md, weeks); offs[`o0000d${String(n).padStart(3, '0')}`] = { p: pid, from, to, note, at: 100 + n }; }
    });
    return { id: '', title: 'The studio', allow: 20, max: 2, v: 1, people, offs };
  }
  return { make, year };
}));
