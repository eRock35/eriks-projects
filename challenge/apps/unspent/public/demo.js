// The example: a made-up household a few days after Christmas - six gift
// cards, one that runs out in twelve days, two for the same bookshop, one
// found in a drawer past its date and one used up. Built from a fixed
// list (no dice); the dates are counted from the day it is opened. Every
// name is made up. The same rules and the same page draw it; it lives in
// memory only and nothing is sent anywhere.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.UnspentDemo = factory();
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const DAY = 86400000;
  // [shop, amount, from, runs out in N days (null: no date), added N days ago]
  const CARDS = [
    ['Maple Books', 2500, 'Gran', 12, 2],
    ['Bean & Leaf Coffee', 2000, 'Sam', null, 2],
    ['Northside Cinema', 4000, 'Auntie Jo', 75, 2],
    ['Maple Books', 1500, '', 200, 2],
    ['Harbor Sports', 5000, 'Dad', -3, 360],
    ['Scoops Ice Cream', 1000, 'Nell', 150, 40],
  ];
  // [card (from 1), amount, note, N days ago]
  const SPENDS = [
    [6, 600, 'two cones', 30],
    [6, 400, '', 9],
    [2, 650, 'coffee and a bun', 1],
    [2, 475, '', 0],
  ];
  const iso = (ms) => new Date(ms).toISOString().slice(0, 10);
  function make(now) {
    const t = Number(now) || 0;
    const cards = {}, spends = {};
    CARDS.forEach(([shop, amount, from, days, ago], i) => {
      cards[`c0000d${String(i + 1).padStart(3, '0')}`] = { shop, amount, from, exp: days === null ? '' : iso(t + days * DAY), at: t - ago * DAY + i };
    });
    SPENDS.forEach(([card, amt, note, ago], i) => {
      spends[`s0000d${String(i + 1).padStart(3, '0')}`] = { c: `c0000d${String(card).padStart(3, '0')}`, amt, note, at: t - ago * DAY - 3600000 + i };
    });
    return { id: '', title: 'Our gift cards', cur: '$', v: 1, cards, spends };
  }
  return { make };
}));
