// The rules first (text and money, ids, the customs, what a list may hold,
// the door, what it comes to, "Trim to fit", the bank run, the card, next
// year, what each side is shown, the example, the storage module), then the
// look, the page's promises and the copy, then end to end against the
// memory store:
//   ENVELOPE_MEMORY=1 node test/run.js   (or `npm test`)
//
// The HTTP half drives the real Express app mounted under /envelope, the
// way the lab mounts it, so the key cookie's path, the parser and the
// limiters run as deployed. Every name here is made up; phone numbers are
// built from pieces so no file carries one.

const assert = require('assert');
const fs = require('fs');
const http = require('http');
const path = require('path');
const { spawnSync } = require('child_process');
const express = require('express');

if (process.env.ENVELOPE_MEMORY !== '1') {
  console.error('run with ENVELOPE_MEMORY=1');
  process.exit(1);
}

const { app, store, identityStore, LIMITS } = require('../server');
const C = require('../public/envelope-core');
const D = require('../public/demo');
const S = require('../public/envelope-store');
const G = require('../lib/lists');
const QR = require('../public/qr');

const ROOT = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const tests = [];
const test = (name, fn) => tests.push({ name, fn });
const AT = String.fromCharCode(64);
const ch = (n) => String.fromCharCode(n);
const RLO = ch(0x202E), ZW = ch(0x200B), FW_AT = ch(0xFF20);
const PHONE = ['555', '201', '3344'].join(' ');
const DAY = 86400000;
const throwsWith = (fn, status, re) => assert.throws(fn, (e) => { assert.strictEqual(e.status, status, e.message); assert.ok(e.expose); if (re) assert.match(e.message, re); return true; });

function lum(hex) {
  const v = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2];
}
function ratio(a, b) { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); }
function cieLab(h) {
  const lin = (c) => { c /= 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  const [r, g, b] = [1, 3, 5].map((i) => lin(parseInt(h.slice(i, i + 2), 16)));
  const f = (t) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  const x = f((r * 0.4124 + g * 0.3576 + b * 0.1805) / 0.95047), y = f(r * 0.2126 + g * 0.7152 + b * 0.0722), z = f((r * 0.0193 + g * 0.1192 + b * 0.9505) / 1.08883);
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
}
const labDist = (a, b) => { const x = cieLab(a), y = cieLab(b); return Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]); };

/* A list built by hand for the rules. Ids count up, so they are easy to
 * read. */
const NOW = Date.parse('2026-12-05T15:00:00Z');
let seq = 0;
function ctx(over) {
  const ids = [];
  for (let i = 0; i < 24; i++) { seq++; ids.push(`x${String(seq).padStart(8, '0')}`); }
  return { now: NOW + seq, role: 'host', who: 'Ada', ids, keys: [`k${String(seq).padStart(21, '0')}`], ...(over || {}) };
}
const blank = (over) => ({ id: 'AAAAbbbbCCCCdddd', title: 'Holiday tips 2026', year: 2026, budget: 0, sign: '', by: '2026-12-24', notes: 'small', v: 1, share: 'S'.repeat(22), host: { name: 'Ada', keyHash: 'h' }, people: {}, updatedAt: new Date(NOW).toISOString(), ...(over || {}) });
const act = (doc, a, over) => C.patch(doc, C.act(doc, a, ctx(over)));
const pidOf = (doc, label) => C.personIds(doc).find((id) => C.labelOf(doc.people[id]) === label);
// $120, $75, $50 in cash; a $20 and a $25 gift: $290.
const PEOPLE = [{ role: 'cleaner', name: 'Maria', base: 120 }, { role: 'sitter', name: 'Jo', base: 75 }, { role: 'super' }, { role: 'mail' }, { role: 'teacher', name: 'Ms Park' }];
const list = (over) => act(blank(over), { t: 'add', people: PEOPLE });
const amounts = (doc) => Object.fromEntries(C.state(doc).people.map((p) => [p.label, p.amt]));

test('text and money: cleaned to one line and a length; an email address, a link, a phone number and markup are refused with a reason, never quietly changed; an amount is a whole number of dollars or it is refused', () => {
  assert.strictEqual(C.line(`  a\n\tb ${ZW}${RLO}c  `, 20), 'a b c');
  assert.strictEqual(C.line('<b>bold</b> <script>x', 30), 'bold x');
  assert.strictEqual(C.cleanName(' ada-99 '), 'ada');
  assert.strictEqual(C.cleanName('1234'), '');
  assert.strictEqual(C.cleanPerson('  Mr   Alvarez '), 'Mr Alvarez');
  assert.strictEqual(C.cleanPerson('Jo & Sam (crew!)'), 'Jo & Sam crew');
  assert.strictEqual(C.cleanPerson('O’Neil Jr.'), 'O’Neil Jr.');
  assert.strictEqual(Array.from(C.cleanPerson('x'.repeat(80))).length, C.LIMITS.person);
  assert.strictEqual(C.cleanPerson('!!!'), '');
  for (const bad of [`maria${AT}example.com`, `maria${FW_AT}example.com`, 'see https://evil.example', 'www.evil.example', `call ${PHONE}`, 'a <b> c']) {
    assert.ok(C.refuse(bad), bad);
    throwsWith(() => C.field(bad, 50, 'X'), 400, /^X: No /);
    throwsWith(() => C.cleanPerson(bad), 400);
    throwsWith(() => C.cleanList({ title: bad }, 2026), 400);
    throwsWith(() => C.cleanList({ sign: bad }, 2026), 400);
    throwsWith(() => C.cleanRow({ role: 'cleaner', name: bad }), 400);
    throwsWith(() => C.cleanRow({ role: 'cleaner', amt: 5, kind: 'cash', note: bad }, true), 400);
    assert.strictEqual(C.cleanName(bad), '');
  }
  assert.deepStrictEqual([C.money(undefined, 10, 'X'), C.money('', 10, 'X'), C.money(0, 10, 'X'), C.money(7, 10, 'X'), C.money(' $7 ', 10, 'X'), C.money('7.00', 10, 'X')], [0, 0, 0, 7, 7, 7]);
  for (const bad of [-1, 1.5, '1.5', 'ten', NaN, Infinity, '1e3', [], {}, true, '0x10']) throwsWith(() => C.money(bad, 100, 'The amount'), 400, /^The amount: a whole number of dollars/);
  throwsWith(() => C.money(101, 100, 'The amount'), 400, /\$100 at most/);
  assert.deepStrictEqual([C.usd(0), C.usd(40), C.usd(1250)], ['$0', '$40', '$1,250']);
  assert.strictEqual(C.esc('<a href="x">&\'</a>'), '&lt;a href=&quot;x&quot;&gt;&amp;&#39;&lt;/a&gt;');
  assert.deepStrictEqual([C.listOf([]), C.listOf(['a']), C.listOf(['a', 'b']), C.listOf(['a', 'b', 'c']), C.listOf(['a', 'b', 'c', 'd'], 3)], ['', 'a', 'a and b', 'a, b and c', 'a, b and 2 more']);
  assert.deepStrictEqual([C.plural(1, 'person', 'people'), C.plural(2, 'person', 'people'), C.plural(0, 'envelope')], ['1 person', '2 people', '0 envelopes']);
});

test('ids, days and the household’s link: the key rides after the #, only a whole, well-formed link is read; a day is a real calendar day', () => {
  const rand = (n) => n - 1;
  assert.strictEqual(C.newId(rand, 8, 'p'), 'p99999999');
  assert.ok(C.isPid('p0000000a') && C.isListId('A'.repeat(16)) && C.isKey('k'.repeat(22)));
  for (const bad of ['', 'p123', 'x0000000a', 'p0000000A', '__proto__', null, 7, {}]) assert.ok(!C.isPid(bad), String(bad));
  const link = C.joinLink('https://x.example/envelope/', 'A'.repeat(16), 'k'.repeat(22));
  assert.strictEqual(link, `https://x.example/envelope/#join=${'A'.repeat(16)}.${'k'.repeat(22)}`);
  assert.deepStrictEqual(C.parseJoin(new URL(link).hash), { id: 'A'.repeat(16), k: 'k'.repeat(22) });
  for (const bad of ['', '#join=', `#join=${'A'.repeat(16)}`, `#join=${'A'.repeat(16)}.${'k'.repeat(21)}`, `#join=${'A'.repeat(16)}.${'k'.repeat(22)}&x=1`, `#see=${'A'.repeat(16)}.${'k'.repeat(22)}`]) assert.strictEqual(C.parseJoin(bad), null, bad);
  assert.deepStrictEqual([C.cleanDay('2026-12-24'), C.cleanDay('2026-02-30'), C.cleanDay('2026-13-01'), C.cleanDay('24/12/2026'), C.cleanDay('1999-12-24'), C.cleanDay(null)], ['2026-12-24', '', '', '', '', '']);
  assert.deepStrictEqual([C.dayWords('2026-12-24'), C.dayWords('2027-01-06'), C.dayWords('x')], ['December 24', 'January 6', '']);
  assert.deepStrictEqual([C.daysTo('2026-12-24', NOW), C.daysTo('2026-12-05', NOW), C.daysTo('2026-12-04', NOW), C.daysTo('2026-12-06', Date.parse('2026-12-05T23:59:00Z'))], [19, 0, -1, 1]);
  assert.strictEqual(C.yearOf(NOW), 2026);
});

test('the customs: every kind of helper has a label, a custom and what the card thanks them for; "one visit" follows what you pay, a range starts inside itself; nothing is offered with no custom to go on - and the wording is "custom", never "should"', () => {
  assert.strictEqual(C.ROLES.length, 22);
  assert.strictEqual(new Set(C.ROLES.map((r) => r.k)).size, 22);
  for (const r of C.ROLES) {
    assert.match(r.k, /^[a-z]+$/); assert.ok(r.label && r.thanks, r.k);
    assert.ok(['cash', 'gift'].includes(r.kind), r.k);
    assert.ok(!C.refuse(r.label) && !C.refuse(r.thanks) && !C.refuse(r.also || '') && !C.refuse(r.check || ''), r.k);
    const s = C.suggest(r.k, 0);
    if (r.how === 'base') {
      assert.ok(r.unit && r.ask.endsWith('?'), r.k);
      assert.deepStrictEqual([s.amt, s.why, s.ask], [0, `The custom: ${r.unit}.`, r.ask]);
      assert.deepStrictEqual([C.suggest(r.k, 80).amt, C.suggest(r.k, 80).why], [80, `The custom: ${r.unit} - $80.`]);
      assert.strictEqual(C.suggest(r.k, 9999).amt, C.LIMITS.amt, 'never above the most an amount may be');
    } else if (r.how === 'flat') {
      assert.ok(r.sug >= r.lo && r.sug <= r.hi && r.sug % 5 === 0 && r.hi <= 100, r.k);
      assert.strictEqual(s.amt, r.sug); assert.ok(s.why.startsWith('The custom: '));
      assert.strictEqual(C.suggest(r.k, 500).amt, r.sug, 'a range does not follow what you pay');
    } else assert.deepStrictEqual([r.k, s.amt, s.why], ['other', 0, 'No custom to go on - whatever feels right to you.']);
    assert.ok(!/should|must|have to|expected/i.test([s.why, s.also, r.also || ''].join(' ')), `${r.k} tells people what they should give`);
  }
  assert.deepStrictEqual([C.suggest('super').range, C.suggest('mail').range, C.suggest('mail').why], ['$20 to $80', 'up to $20', 'The custom: up to $20, as a gift.']);
  assert.strictEqual(C.suggest('nope', 50).amt, 0, 'an unknown kind is "someone else"');
  // The one rule that is not a custom: the mail carrier's.
  const mail = C.roleOf('mail');
  assert.deepStrictEqual([mail.kind, mail.noCash, mail.max], ['gift', true, 20]);
  assert.match(mail.check, /A postal rule, not a custom: carriers may not take cash/);
  assert.deepStrictEqual(C.flagsFor({ role: 'mail', kind: 'gift', amt: 20 }), []);
  assert.deepStrictEqual(C.flagsFor({ role: 'mail', kind: 'cash', amt: 25 }), ['Mail carriers may not take cash - make it a gift.', 'A gift for a mail carrier may be worth $20 at most.']);
  assert.deepStrictEqual(C.flagsFor({ role: 'cleaner', kind: 'cash', amt: 500 }), []);
  for (const k of ['teacher', 'daycare', 'trash', 'delivery', 'carer']) assert.ok(/check|ask|rules/i.test(C.roleOf(k).check), `${k} says whose rules to check`);
  assert.match(C.CUSTOMS, /^Customs, not rules/); assert.match(C.CUSTOMS, /Give what you can afford/);
});

test('what a list and a person may hold: a name for the list (or the year’s), a budget, how the cards are signed, a real day; a person is a kind of helper and maybe a name - "someone else" needs one', () => {
  assert.deepStrictEqual(C.cleanList({}, 2026), { title: 'Holiday tips 2026', budget: 0, sign: '', by: '', notes: 'small' });
  assert.deepStrictEqual(C.cleanList({ title: '  Our tips ', budget: '400', sign: ' The Okafors ', by: '2026-12-20', notes: 'any' }, 2026), { title: 'Our tips', budget: 400, sign: 'The Okafors', by: '2026-12-20', notes: 'any' });
  assert.strictEqual(C.cleanList({ notes: 'coins' }, 2026).notes, 'small');
  throwsWith(() => C.cleanList({ by: '2026-02-31' }, 2026), 400, /pick a real date/);
  throwsWith(() => C.cleanList({ budget: 20001 }, 2026), 400, /The budget: \$20,000 at most/);
  throwsWith(() => C.cleanList({ budget: -5 }, 2026), 400, /The budget: a whole number/);
  assert.deepStrictEqual(C.cleanRow({ role: 'cleaner', name: ' Maria ', base: 120, amt: 999, kind: 'x' }), { name: 'Maria', role: 'cleaner', base: 120 });
  assert.deepStrictEqual(C.cleanRow({ role: 'mail' }), { name: '', role: 'mail', base: 0 });
  assert.deepStrictEqual(C.cleanRow({ role: 'other', name: 'Coach Bea', amt: 30, kind: 'sent', note: ' a card too ' }, true), { name: 'Coach Bea', role: 'other', base: 0, amt: 30, kind: 'sent', note: 'a card too' });
  throwsWith(() => C.cleanRow({ role: 'butler' }), 400, /Pick what they do/);
  throwsWith(() => C.cleanRow({ role: '__proto__' }), 400, /Pick what they do/);
  throwsWith(() => C.cleanRow({ role: 'other' }), 400, /Give them a name/);
  throwsWith(() => C.cleanRow({ role: 'cleaner', amt: 2001, kind: 'cash' }, true), 400, /The amount: \$2,000 at most/);
  throwsWith(() => C.cleanRow({ role: 'cleaner', amt: 20, kind: 'gold' }, true), 400, /Cash, a gift or sent/);
  throwsWith(() => C.cleanRow({ role: 'cleaner', base: 5001 }), 400, /What you usually pay/);
});

test('adding people: in one go or not at all, each starting at the custom and the usual kind, in the order tapped; twenty at a time, forty on a list', () => {
  const d = list();
  assert.deepStrictEqual(C.personIds(d).map((id) => C.labelOf(d.people[id])), ['Maria', 'Jo', 'Building super', 'Mail carrier', 'Ms Park']);
  assert.deepStrictEqual(d.people[pidOf(d, 'Maria')], { role: 'cleaner', amt: 120, kind: 'cash', o: 1, name: 'Maria', base: 120 });
  assert.deepStrictEqual(d.people[pidOf(d, 'Mail carrier')], { role: 'mail', amt: 20, kind: 'gift', o: 4 });
  assert.deepStrictEqual(d.people[pidOf(d, 'Ms Park')], { role: 'teacher', amt: 25, kind: 'gift', o: 5, name: 'Ms Park' });
  const more = act(d, { t: 'add', people: [{ role: 'dogwalker' }, { role: 'mail' }] });
  assert.deepStrictEqual(C.state(more).people.slice(5).map((p) => [p.label, p.amt, p.sug.ask]), [['Dog walker', 0, 'What is one week’s pay?'], ['Mail carrier', 20, '']]);
  assert.deepStrictEqual(Object.values(more.people).map((p) => p.o).sort((a, b) => a - b), [1, 2, 3, 4, 5, 6, 7]);
  throwsWith(() => C.act(d, { t: 'add', people: [{ role: 'hair' }, { role: 'other' }] }, ctx()), 400, /Give them a name/);
  throwsWith(() => C.act(d, { t: 'add', people: [] }, ctx()), 400, /at least one/);
  throwsWith(() => C.act(d, { t: 'add', people: 'lots' }, ctx()), 400, /at least one/);
  throwsWith(() => C.act(d, { t: 'add', people: Array.from({ length: 21 }, () => ({ role: 'hair' })) }, ctx()), 400, /20 people at a time/);
  let full = blank();
  full = act(full, { t: 'add', people: Array.from({ length: 20 }, () => ({ role: 'hair' })) });
  full = act(full, { t: 'add', people: Array.from({ length: 20 }, () => ({ role: 'garage' })) });
  assert.strictEqual(C.personIds(full).length, 40);
  throwsWith(() => C.act(full, { t: 'add', people: [{ role: 'hair' }] }, ctx()), 400, /40 people at most/);
  // An id the page did not make cannot be planted.
  throwsWith(() => C.act(d, { t: 'add', people: [{ role: 'hair' }] }, ctx({ ids: ['__proto__'] })), 500);
});

test('one person: renamed, moved to another kind, the amount and how it goes changed, a note kept; locked and unlocked; taken off the list; an id that is not on it is a 404', () => {
  let d = list();
  const jo = pidOf(d, 'Jo');
  d = act(d, { t: 'edit', pid: jo, name: 'Joanna', role: 'nanny', base: 600, amt: 500, kind: 'sent', note: 'a card from the kids too' });
  assert.deepStrictEqual(d.people[jo], { role: 'nanny', amt: 500, kind: 'sent', o: 2, name: 'Joanna', base: 600, note: 'a card from the kids too' });
  d = act(d, { t: 'edit', pid: jo, name: '', role: 'sitter', base: 0, amt: 0, kind: 'cash', note: '' });
  assert.deepStrictEqual(d.people[jo], { role: 'sitter', amt: 0, kind: 'cash', o: 2 }, 'what was emptied is gone, not kept as ""');
  throwsWith(() => C.act(d, { t: 'edit', pid: jo, role: 'other', amt: 5, kind: 'cash' }, ctx()), 400, /Give them a name/);
  d = act(d, { t: 'lock', pid: jo, on: 1 });
  assert.strictEqual(d.people[jo].lock, 1);
  d = act(d, { t: 'lock', pid: jo, on: 0 });
  assert.ok(!('lock' in d.people[jo]));
  d = act(d, { t: 'del', pid: jo });
  assert.deepStrictEqual(C.personIds(d).length, 4);
  for (const t of ['edit', 'lock', 'give', 'del']) for (const pid of [jo, 'p00000000', '__proto__', 'constructor', undefined, 7]) throwsWith(() => C.act(d, { t, pid, role: 'hair', amt: 1, kind: 'cash', on: 1 }, ctx()), 404, /not on the list any more/);
  for (const a of [null, 'trim', 7, [], {}, { t: 'nope' }, { t: '__proto__' }, { t: 'constructor' }]) throwsWith(() => C.act(d, a, ctx()), 400, /does not know how/);
});

test('given: a tick records when and by whom; a second tick from another phone changes nothing; it needs an amount; a given amount cannot be changed until it is marked not given', () => {
  let d = list();
  const maria = pidOf(d, 'Maria');
  const c = C.act(d, { t: 'give', pid: maria, on: 1 }, ctx({ now: NOW + 5, who: 'Chidi', role: 'partner' }));
  assert.deepStrictEqual(c, { set: { [`people.${maria}.given`]: NOW + 5, [`people.${maria}.by`]: 'Chidi' }, del: [] });
  d = C.patch(d, c);
  assert.deepStrictEqual(C.act(d, { t: 'give', pid: maria, on: 1 }, ctx({ who: 'Ada' })), { set: {}, del: [] }, 'the first tick stands');
  assert.deepStrictEqual(C.act(d, { t: 'give', pid: maria, on: 1 }, ctx({ who: `x${AT}y.co` })).set, {});
  throwsWith(() => C.act(d, { t: 'edit', pid: maria, name: 'Maria', role: 'cleaner', base: 120, amt: 100, kind: 'cash' }, ctx()), 409, /given already/);
  d = act(d, { t: 'edit', pid: maria, name: 'Maria T', role: 'cleaner', base: 120, amt: 120, kind: 'cash', note: 'thank her for the oven' });
  assert.deepStrictEqual([d.people[maria].name, d.people[maria].given > 0], ['Maria T', true], 'everything but the amount can still change');
  d = act(d, { t: 'give', pid: maria, on: 0 });
  assert.ok(!('given' in d.people[maria]) && !('by' in d.people[maria]));
  assert.deepStrictEqual(C.act(d, { t: 'give', pid: maria, on: 0 }, ctx()), { set: {}, del: [] });
  const dog = act(d, { t: 'add', people: [{ role: 'dogwalker' }] });
  throwsWith(() => C.act(dog, { t: 'give', pid: pidOf(dog, 'Dog walker'), on: 1 }, ctx()), 400, /Set an amount first/);
  // A name that is not a name is never stored as who gave it.
  const l2 = list();
  const odd = C.act(l2, { t: 'give', pid: pidOf(l2, 'Maria'), on: 1 }, ctx({ who: '<b>' }));
  assert.strictEqual(Object.values(odd.set)[1], 'Someone');
});

test('what it comes to: cash, gifts and what is sent; given and still to go; over or under a budget; done when every envelope is handed over; the days left said kindly - and none of it is stored', () => {
  let d = list({ budget: 250 });
  let s = C.state(d, NOW);
  assert.deepStrictEqual(s.tot, { n: 5, all: 290, cash: 245, gift: 45, sent: 0, given: 0, nGiven: 0, left: 290, held: 0, free: 290, zero: 0, flags: 0 });
  assert.deepStrictEqual([s.budget, s.over, s.under, s.done, s.days, s.by, s.year], [250, 40, 0, false, 19, '2026-12-24', 2026]);
  assert.strictEqual(C.daysText(s), '19 days until December 24');
  d = act(d, { t: 'lock', pid: pidOf(d, 'Jo'), on: 1 });
  d = act(d, { t: 'give', pid: pidOf(d, 'Maria'), on: 1 });
  d = act(d, { t: 'edit', pid: pidOf(d, 'Building super'), role: 'super', amt: 0, kind: 'sent' });
  d = act(d, { t: 'edit', pid: pidOf(d, 'Mail carrier'), role: 'mail', amt: 30, kind: 'cash' });
  s = C.state(d, NOW);
  assert.deepStrictEqual(s.tot, { n: 5, all: 250, cash: 225, gift: 25, sent: 0, given: 120, nGiven: 1, left: 130, held: 195, free: 55, zero: 1, flags: 2 });
  assert.deepStrictEqual([s.over, s.under], [0, 0]);
  assert.deepStrictEqual([C.state({ ...d, budget: 300 }).under, C.state({ ...d, budget: 0 }).over, C.state({ ...d, budget: 0 }).under], [50, 0, 0]);
  assert.deepStrictEqual(s.people.map((p) => [p.label, p.given > 0, p.lock, p.flags.length]), [['Maria', true, false, 0], ['Jo', false, true, 0], ['Building super', false, false, 0], ['Mail carrier', false, false, 2], ['Ms Park', false, false, 0]]);
  assert.strictEqual(s.people[0].by, 'Ada');
  for (const [now, words] of [[Date.parse('2026-12-23T08:00:00Z'), 'Tomorrow is December 24'], [Date.parse('2026-12-24T23:00:00Z'), 'Today is the day'], [Date.parse('2026-12-27T00:00:00Z'), 'December 24 has passed - a late thank-you still lands']]) assert.strictEqual(C.daysText(C.state(d, now)), words);
  assert.strictEqual(C.daysText(C.state({ ...d, by: '' }, NOW)), '');
  let all = list();
  for (const id of C.personIds(all)) all = act(all, { t: 'give', pid: id, on: 1 });
  s = C.state(all, NOW);
  assert.deepStrictEqual([s.done, s.tot.left, s.tot.given, C.daysText(s)], [true, 0, 290, '']);
  assert.strictEqual(C.state(blank(), NOW).done, false, 'an empty list is not done');
  for (const k of ['tot', 'over', 'done', 'flags', 'sug']) assert.ok(!JSON.stringify(all).includes(`"${k}"`), `${k} is stored`);
  // A list that came back odd from the store still adds up.
  const odd = C.state({ people: { p0000000a: { role: 'nope', amt: 'x', kind: 'gold' }, bad: { amt: 5 }, p0000000b: null } });
  assert.deepStrictEqual([odd.tot.n, odd.tot.all, odd.people[0].roleLabel, odd.people[0].kind], [1, 0, 'Someone else', 'cash']);
});

test('"Trim to fit": everyone not locked or given comes down by the same share, to $5, never under $5 and never up; what rounding frees goes back largest first; it lands on the budget; and it says plainly when it cannot', () => {
  let d = list({ budget: 200 });
  assert.deepStrictEqual(C.trim(d), { [pidOf(d, 'Maria')]: 85, [pidOf(d, 'Jo')]: 55, [pidOf(d, 'Building super')]: 35, [pidOf(d, 'Mail carrier')]: 10, [pidOf(d, 'Ms Park')]: 15 });
  let t = act(d, { t: 'trim' });
  assert.deepStrictEqual([C.state(t).tot.all, C.state(t).over], [200, 0]);
  throwsWith(() => C.act(t, { t: 'trim' }, ctx()), 400, /within your budget already/);
  // Maria is locked at her whole visit, and Jo has been given.
  d = act(d, { t: 'lock', pid: pidOf(d, 'Maria'), on: 1 });
  t = act(d, { t: 'trim' });
  assert.deepStrictEqual(amounts(t), { Maria: 120, Jo: 40, 'Building super': 25, 'Mail carrier': 5, 'Ms Park': 10 });
  d = act(d, { t: 'give', pid: pidOf(d, 'Jo'), on: 1 });
  throwsWith(() => C.act(d, { t: 'trim' }, ctx()), 400, /less than \$5 each for 3 people/);
  assert.deepStrictEqual(amounts(act({ ...d, budget: 240 }, { t: 'trim' })), { Maria: 120, Jo: 75, 'Building super': 25, 'Mail carrier': 5, 'Ms Park': 15 });
  throwsWith(() => C.act({ ...d, budget: 150 }, { t: 'trim' }, ctx()), 400, /locked or already given comes to \$195 - more than the budget/);
  throwsWith(() => C.act(list(), { t: 'trim' }, ctx()), 400, /Set a budget first/);
  throwsWith(() => C.act(list({ budget: 20 }), { t: 'trim' }, ctx()), 400, /less than \$5 each for 5 people/);
  // Someone with no amount yet is left alone; an odd amount under $5 holds.
  let odd = act(blank({ budget: 60 }), { t: 'add', people: [{ role: 'dogwalker' }, { role: 'cleaner', base: 100 }, { role: 'other', name: 'Bea' }] });
  odd = act(odd, { t: 'edit', pid: pidOf(odd, 'Bea'), name: 'Bea', role: 'other', amt: 3, kind: 'cash' });
  assert.deepStrictEqual(amounts(act(odd, { t: 'trim' })), { 'Dog walker': 0, 'House cleaner': 55, Bea: 3 });
  // Many made-up lists (a fixed sequence, no dice): the same promises hold.
  let x = 12345;
  const next = (n) => { x = (x * 1103515245 + 12345) % 2147483648; return x % n; };
  for (let run = 0; run < 300; run++) {
    const n = 2 + next(12);
    let doc = act(blank(), { t: 'add', people: Array.from({ length: n }, () => ({ role: 'cleaner', base: 5 * (1 + next(60)) })) });
    const ids = C.personIds(doc);
    ids.forEach((id) => { if (next(5) === 0) doc = act(doc, { t: 'lock', pid: id, on: 1 }); else if (next(6) === 0) doc = act(doc, { t: 'give', pid: id, on: 1 }); });
    const before = C.state(doc);
    doc.budget = Math.max(5, Math.floor(before.tot.all * (20 + next(79)) / 100));
    let out;
    try { out = act(doc, { t: 'trim' }); } catch (e) { assert.ok(e.expose && e.status === 400, e.stack); continue; }
    const after = C.state(out);
    assert.ok(after.tot.all <= doc.budget, `run ${run}: ${after.tot.all} > ${doc.budget}`);
    assert.ok(doc.budget - after.tot.all < 5, `run ${run}: ${doc.budget - after.tot.all} left unspent`);
    before.people.forEach((p, i) => {
      const q = after.people[i];
      if (p.given || p.lock) assert.strictEqual(q.amt, p.amt, `run ${run}: a held amount moved`);
      else { assert.ok(q.amt <= p.amt && q.amt >= 5 && q.amt % 5 === 0, `run ${run}: ${p.amt} -> ${q.amt}`); }
      before.people.forEach((p2, j) => { if (!p.given && !p.lock && !p2.given && !p2.lock && p.amt > p2.amt) assert.ok(q.amt >= after.people[j].amt, `run ${run}: ${p.amt} > ${p2.amt} but ${q.amt} < ${after.people[j].amt}`); });
    });
  }
});

test('"Back to the customs": everyone not locked or given returns to the custom; whoever has no custom to go on is left alone', () => {
  let d = list({ budget: 200 });
  d = act(d, { t: 'trim' });
  d = act(d, { t: 'lock', pid: pidOf(d, 'Jo'), on: 1 });
  d = act(d, { t: 'give', pid: pidOf(d, 'Ms Park'), on: 1 });
  d = act(d, { t: 'add', people: [{ role: 'other', name: 'Bea' }, { role: 'dogwalker' }] });
  d = act(d, { t: 'edit', pid: pidOf(d, 'Bea'), name: 'Bea', role: 'other', amt: 15, kind: 'cash' });
  const back = act(d, { t: 'customs' });
  assert.deepStrictEqual(amounts(back), { Maria: 120, Jo: 55, 'Building super': 50, 'Mail carrier': 20, 'Ms Park': 15, Bea: 15, 'Dog walker': 0 });
  assert.deepStrictEqual(C.act(back, { t: 'customs' }, ctx()), { set: {}, del: [] });
});

test('the bank run: every cash amount not given yet broken into notes, envelope by envelope - twenties and smaller, or any notes; gifts and what is sent are listed apart; what is given or has no amount is left out', () => {
  let d = list();
  let b = C.bank(d);
  assert.deepStrictEqual(b.envelopes.map((e) => [e.label, e.amt, C.notesText(e.notes)]), [['Maria', 120, '6 × $20'], ['Jo', 75, '3 × $20, 1 × $10, 1 × $5'], ['Building super', 50, '2 × $20, 1 × $10']]);
  assert.deepStrictEqual([b.notes, b.total, b.which], [[[20, 11], [10, 2], [5, 1]], 245, 'small']);
  assert.deepStrictEqual(b.gifts.map((g) => [g.label, g.amt]), [['Mail carrier', 20], ['Ms Park', 25]]);
  assert.strictEqual(C.bankText(b), 'Ask for 11 × $20, 2 × $10, 1 × $5 - $245 in all, for 3 envelopes.');
  b = C.bank({ ...d, notes: 'any' });
  assert.deepStrictEqual([b.notes, b.total], [[[100, 1], [50, 2], [20, 2], [5, 1]], 245]);
  assert.deepStrictEqual(b.envelopes.map((e) => C.notesText(e.notes)), ['1 × $100, 1 × $20', '1 × $50, 1 × $20, 1 × $5', '1 × $50']);
  assert.deepStrictEqual([C.breakdown(0, 'small'), C.breakdown(1, 'small'), C.breakdown(99, 'small'), C.breakdown(99, 'any'), C.breakdown(40, 'nope')], [[], [[1, 1]], [[20, 4], [10, 1], [5, 1], [1, 4]], [[50, 1], [20, 2], [5, 1], [1, 4]], [[20, 2]]]);
  for (let amt = 0; amt <= 400; amt++) for (const w of ['small', 'any']) assert.strictEqual(C.breakdown(amt, w).reduce((n, x) => n + x[0] * x[1], 0), amt);
  d = act(d, { t: 'give', pid: pidOf(d, 'Maria'), on: 1 });
  d = act(d, { t: 'edit', pid: pidOf(d, 'Jo'), name: 'Jo', role: 'sitter', base: 75, amt: 75, kind: 'sent' });
  d = act(d, { t: 'edit', pid: pidOf(d, 'Building super'), role: 'super', amt: 0, kind: 'cash' });
  b = C.bank(d);
  assert.deepStrictEqual([b.envelopes, b.notes, b.total, b.sent.map((x) => x.label), C.bankText(b)], [[], [], 0, ['Jo'], 'No cash to fetch.']);
  const one = C.bank(act(blank(), { t: 'add', people: [{ role: 'paper' }] }));
  assert.strictEqual(C.bankText(one), 'Ask for 1 × $20 - $20 in all, for 1 envelope.');
});

test('the card and the list in words: a line for each card that names them, thanks them for what they do and is signed - three shapes so a stack does not read alike; never an amount in a card', () => {
  const d = list({ sign: 'The Okafors' });
  const lines = C.personIds(d).map((id) => C.cardLine(d, id));
  assert.deepStrictEqual(lines, [
    'Maria - thank you for keeping our home so lovely. Wishing you a very happy holiday. - The Okafors',
    'Jo - with thanks for looking after the kids so well. Happy holidays! - The Okafors',
    'Thank you, truly, for keeping the building running. Have a wonderful holiday and a happy new year. - The Okafors',
    'Thank you for bringing the post every day. Wishing you a very happy holiday. - The Okafors',
    'Ms Park - with thanks for a wonderful year in your class. Happy holidays! - The Okafors',
  ]);
  for (const l of lines) assert.ok(!/\$|\d/.test(l), 'a card never carries an amount');
  assert.ok(C.cardLine({ ...d, sign: '' }, pidOf(d, 'Maria')).endsWith(' - Ada'), 'unsigned, it is the starter’s first name');
  assert.strictEqual(C.cardLine(d, 'p00000000'), ''); assert.strictEqual(C.cardLine(d, '__proto__'), '');
  const given = act(d, { t: 'give', pid: pidOf(d, 'Jo'), on: 1 });
  assert.strictEqual(C.listText({ ...given, budget: 300 }, NOW), ['Holiday tips 2026', '[ ] Maria (house cleaner) - $120', '[x] Jo (regular babysitter) - $75', '[ ] Building super - $50', '[ ] Mail carrier - $20, a gift', '[ ] Ms Park (teacher) - $25, a gift', 'Total $290 of a $300 budget - 1 of 5 given'].join('\n'));
});

test('next year: everyone stays, every amount becomes "last year", nothing is given or locked, the name and the day move on a year - once, and only for whoever started the list', () => {
  let d = list({ budget: 300 });
  d = act(d, { t: 'give', pid: pidOf(d, 'Maria'), on: 1 });
  d = act(d, { t: 'lock', pid: pidOf(d, 'Jo'), on: 1 });
  const n = act(d, { t: 'rollover' });
  assert.deepStrictEqual([n.year, n.title, n.by, n.budget], [2027, 'Holiday tips 2027', '2027-12-24', 300]);
  assert.deepStrictEqual(C.state(n).people.map((p) => [p.label, p.amt, p.last, p.given, p.lock]), [['Maria', 120, 120, 0, false], ['Jo', 75, 75, 0, false], ['Building super', 50, 50, 0, false], ['Mail carrier', 20, 20, 0, false], ['Ms Park', 25, 25, 0, false]]);
  throwsWith(() => C.act(n, { t: 'rollover' }, ctx()), 400, /already next year/);
  assert.strictEqual(act(n, { t: 'rollover' }, { now: NOW + 366 * DAY }).year, 2028, 'a year on, it can be done again');
  assert.strictEqual(act({ ...d, title: 'Our tips', by: '' }, { t: 'rollover' }).title, 'Our tips', 'a name you chose is kept');
  assert.strictEqual(act({ ...d, year: 2028, by: '2028-02-29' }, { t: 'rollover' }, { now: NOW + 732 * DAY }).by, '2029-12-24', 'a day that does not exist next year falls back');
  for (const t of ['details', 'rollover', 'relink']) throwsWith(() => C.act(d, { t, title: 'x' }, ctx({ role: 'partner' })), 403, /Only whoever started the list/);
  assert.deepStrictEqual(C.HOST_ONLY, ['details', 'rollover', 'relink']);
  const k = C.act(d, { t: 'relink' }, ctx());
  assert.match(k.set.share, /^k\d{21}$/);
  throwsWith(() => C.act(d, { t: 'relink' }, ctx({ keys: ['short'] })), 500);
  const det = act(d, { t: 'details', title: 'Our tips', budget: 500, sign: 'A & C', by: '2026-12-20', notes: 'any' });
  assert.deepStrictEqual([det.title, det.budget, det.sign, det.by, det.notes], ['Our tips', 500, 'A & C', '2026-12-20', 'any']);
});

test('what each side is shown: whoever started it and whoever holds the household’s link both get the whole list; neither is sent a key hash or an account tag, and only the starter is sent the link key', () => {
  let d = list({ budget: 300, sign: 'The Okafors' });
  d.host.owner = 'ownertagownertagownertag123';
  d = act(d, { t: 'give', pid: pidOf(d, 'Maria'), on: 1 });
  const h = C.view(d, 'host'), p = C.view(d, 'partner');
  assert.deepStrictEqual(Object.keys(h).sort(), ['budget', 'by', 'host', 'id', 'notes', 'people', 'role', 'share', 'sign', 't', 'title', 'year']);
  assert.deepStrictEqual(Object.keys(p).sort(), ['budget', 'by', 'host', 'id', 'notes', 'people', 'role', 'sign', 't', 'title', 'year']);
  assert.deepStrictEqual([h.role, p.role, h.share, h.host, p.host], ['host', 'partner', 'S'.repeat(22), { name: 'Ada' }, { name: 'Ada' }]);
  assert.deepStrictEqual(p.people, h.people);
  for (const v of [h, p]) assert.ok(!JSON.stringify(v).includes('keyHash') && !JSON.stringify(v).includes('ownertag'));
  assert.ok(!JSON.stringify(p).includes('S'.repeat(22)));
  assert.deepStrictEqual(C.view(d, 'anything else').role, 'partner', 'an unknown role is never the starter');
  assert.deepStrictEqual(C.state(h, NOW).tot, C.state(d, NOW).tot, 'the page runs the same sums on what it was sent');
  assert.strictEqual(C.bankText(C.bank(p)), C.bankText(C.bank(d)));
  assert.strictEqual(C.cardLine(p, pidOf(d, 'Jo')), C.cardLine(d, pidOf(d, 'Jo')));
});

test('a list is kept 400 days after its last change - so it is there next December; a change is a patch of keys, never the whole list', () => {
  const d = blank();
  assert.strictEqual(C.expired(d, NOW + 399 * DAY), false);
  assert.strictEqual(C.expired(d, NOW + 401 * DAY), true);
  assert.strictEqual(C.expired({}, NOW), true);
  const p = list();
  const c = C.act(p, { t: 'lock', pid: pidOf(p, 'Jo'), on: 1 }, ctx());
  assert.deepStrictEqual(c, { set: { [`people.${pidOf(p, 'Jo')}.lock`]: 1 }, del: [] });
  const before = JSON.stringify(p);
  C.patch(p, c);
  assert.strictEqual(JSON.stringify(p), before, 'patch copies, it does not change what it was given');
});

test('no clock and no dice in the rules: "now", every id and every link key are handed in', () => {
  const core = read('public/envelope-core.js');
  assert.ok(!/Date\.now|new Date\(\)|Math\.random|crypto/.test(core.replace(/\/\*[\s\S]*?\*\//g, '')), 'the rules read a clock or roll dice');
  const demo = read('public/demo.js');
  assert.ok(!/Date\.now|new Date\(\)|Math\.random/.test(demo));
});

test('the made-up household: built by the same rules, every text clean; nine people, $515 against a $400 budget, Maria locked, two given, the mail carrier a gift - and one tap of "Trim to fit" lands on $400', () => {
  const d = D.build();
  let s = C.state(d, D.NOW);
  assert.deepStrictEqual([s.tot.n, s.tot.all, s.budget, s.over, s.tot.nGiven, s.tot.given, s.tot.flags, s.done], [9, 515, 400, 115, 2, 140, 0, false]);
  assert.deepStrictEqual(D.build(), d, 'the same every time');
  for (const id of C.personIds(d)) assert.strictEqual(C.cleanPerson(d.people[id].name || ''), d.people[id].name || '');
  assert.deepStrictEqual(s.people.filter((p) => p.given).map((p) => [p.label, p.by]), [['Sam', 'Chidi'], ['Tunde', 'Ada']]);
  assert.deepStrictEqual(s.people.filter((p) => p.lock).map((p) => p.label), ['Maria']);
  assert.deepStrictEqual(s.people.filter((p) => p.kind === 'gift').map((p) => p.label), ['Ms Park', 'Mail carrier']);
  const e = C.patch(d, C.act(d, { t: 'trim' }, { now: 1, role: 'partner', who: 'Chidi' }));
  s = C.state(e, D.NOW);
  assert.deepStrictEqual([s.tot.all, s.over, s.under], [400, 0, 0]);
  assert.deepStrictEqual(Object.fromEntries(s.people.map((p) => [p.label, p.amt])), { Maria: 120, Jo: 45, Sam: 100, Dee: 40, 'Mr Alvarez': 25, Tunde: 40, 'Ms Park': 10, 'Mail carrier': 10, 'Trash and recycling crew': 10 });
  assert.strictEqual(C.bankText(C.bank(e)), 'Ask for 11 × $20, 1 × $10, 2 × $5 - $240 in all, for 5 envelopes.');
  assert.strictEqual(C.daysText(s), '19 days until December 24');
});

test('what the phone keeps: its lists, the lists opened from a link, the last name used and the last copy - cleaned on the way in and out; storage that throws falls back to memory', () => {
  const mem = {};
  const ls = { getItem: (k) => (k in mem ? mem[k] : null), setItem: (k, v) => { mem[k] = String(v); }, removeItem: (k) => { delete mem[k]; } };
  const st = S.create(ls);
  assert.ok(st.persistent());
  st.putList([{ id: 'A'.repeat(16), title: '<b>Tips</b>' }, { id: 'A'.repeat(16), title: 'twice' }, { id: 'bad', title: 'x' }, null]);
  assert.deepStrictEqual(st.getList(), [{ id: 'A'.repeat(16), title: 'Tips' }]);
  st.putJoin([{ id: 'B'.repeat(16), k: 'k'.repeat(22), title: 'Ours', extra: 1 }, { id: 'C'.repeat(16), k: 'short', title: 'x' }]);
  assert.deepStrictEqual(st.getJoin(), [{ id: 'B'.repeat(16), k: 'k'.repeat(22), title: 'Ours' }]);
  st.putPrefs({ name: ' ada9 ', cur: 'nope', tab: 'bank' });
  assert.deepStrictEqual(st.getPrefs(), { name: 'ada', cur: '', tab: 'bank' });
  st.putPrefs({ tab: 'wishes' });
  assert.strictEqual(st.getPrefs().tab, '');
  const g = C.view(list(), 'partner');
  st.putLast(g, 5);
  assert.deepStrictEqual(st.getLast(), { g, at: 5 });
  st.putLast({ id: 'nope' }, 5);
  assert.deepStrictEqual(st.getLast().g.id, g.id, 'a bad copy does not replace a good one');
  st.clearLast(); assert.strictEqual(st.getLast(), null);
  mem[S.KEYS.list] = '{not json';
  assert.deepStrictEqual(st.getList(), []);
  const broken = S.create({ getItem() { throw new Error('no'); }, setItem() { throw new Error('no'); }, removeItem() { throw new Error('no'); } });
  assert.ok(!broken.persistent());
  broken.putPrefs({ name: 'Ada' });
  assert.strictEqual(broken.getPrefs().name, 'Ada');
  assert.deepStrictEqual(Object.values(S.KEYS).every((k) => /^envelope-[a-z]+-v1$/.test(k)), true);
  assert.deepStrictEqual(S.TABS, ['list', 'bank', 'cards', 'more']);
});

test('every text colour holds 4.5:1 on its surface in both themes; the lab card’s two colours hold white text, stand 14+ in CIE Lab from every earlier card (20+ from the cards that demand it) and its emoji is on no other card - drop #81 on 2026-12-05; 44px targets; motion only when asked for; no gradients', () => {
  const css = read('public/app.css');
  const tokens = (block) => Object.fromEntries([...block.matchAll(/--([a-z0-9-]+):\s*(#[0-9a-f]{6})/gi)].map((m) => [m[1], m[2].toLowerCase()]));
  const light = tokens(css.slice(css.indexOf(':root {'), css.indexOf('@media (prefers-color-scheme: dark)')));
  const darkBlock = css.slice(css.indexOf(':root[data-theme="dark"]'));
  const dark = tokens(darkBlock.slice(0, darkBlock.indexOf('}')));
  assert.deepStrictEqual(tokens(css.slice(css.indexOf('@media (prefers-color-scheme: dark)'), css.indexOf(':root[data-theme="dark"]'))), dark, 'both dark blocks agree');
  assert.deepStrictEqual([light.bg, dark.bg, light.accent, dark.accent], ['#ffffff', '#000000', '#7c0064', '#f2a8e2']);
  for (const [name, t] of [['light', light], ['dark', dark]]) {
    const ok = (fg, bg, min) => assert.ok(ratio(t[fg], t[bg]) >= (min || 4.5), `${name} ${fg} on ${bg}: ${ratio(t[fg], t[bg]).toFixed(2)}`);
    for (const fg of ['text', 'muted', 'link']) for (const bg of ['bg', 'card2', 'sheet']) ok(fg, bg);
    ok('accent-ink', 'accent'); ok('link', 'accent-bg'); ok('text', 'accent-bg'); ok('accent', 'accent-bg'); ok('bg', 'text'); ok('accent', 'bg'); ok('accent', 'sheet');
    for (const k of ['good', 'warn', 'bad']) { ok(k, `${k}-bg`); ok(k, 'bg'); ok(k, 'sheet'); }
    // The tick's ring, a note's outline and the meter are shapes, not text: 3:1 (a hairline less).
    ok('muted', 'bg', 3); ok('line2', 'bg', 1.3); ok('bad', 'card2', 3); ok('accent', 'card2', 3); ok('good', 'card2', 3); ok('bg', 'good', 3);
  }
  const LAB = require('../../../lab');
  const lab = LAB.get('envelope');
  assert.ok(lab, 'Envelope is in lab.js');
  assert.deepStrictEqual([lab.dropped, lab.status, LAB.APPS.indexOf(lab) + 1], ['2026-12-05', 'testing', 81]);
  assert.deepStrictEqual([lab.color, lab.color2, light.brand, light.accent], ['#d04058', '#7c0064', '#7c0064', '#7c0064']);
  assert.ok(ratio('#ffffff', lab.color) >= 4.5 && ratio('#ffffff', lab.color2) >= 4.5, 'the lab card colours hold white text');
  // 14+ from every card that existed when Envelope dropped, and 20+ from
  // each card whose own test demands 20 of every other card. A later card
  // answers for its own distance.
  const STRICT = ['snug', 'ladle', 'spotted', 'reset', 'trek', 'stars', 'punch', 'arrivals', 'baste', 'doorbuster'];
  const mineAt = LAB.APPS.indexOf(lab);
  LAB.APPS.forEach((a, i) => {
    if (a.slug === 'envelope') return;
    assert.notStrictEqual(a.emoji.replace(/️/g, ''), lab.emoji.replace(/️/g, ''), `${a.slug} has the same emoji`);
    if (i > mineAt) return;
    const min = STRICT.includes(a.slug) ? 20 : 14;
    for (const c of [a.color, a.color2]) for (const own of [lab.color, lab.color2]) assert.ok(labDist(own, c) >= min, `${own} is ${labDist(own, c).toFixed(1)} from ${a.slug}'s ${c}`);
  });
  // What the comment in lab.js says was measured.
  assert.strictEqual(labDist(lab.color, LAB.get('pencil').color).toFixed(1) === '15.8' || labDist(lab.color, LAB.get('pencil').color2).toFixed(1) === '15.8', true);
  assert.strictEqual(labDist(lab.color2, LAB.get('glowup').color).toFixed(1) === '14.9' || labDist(lab.color2, LAB.get('glowup').color2).toFixed(1) === '14.9', true);
  assert.deepStrictEqual([ratio('#ffffff', lab.color).toFixed(2), ratio('#ffffff', lab.color2).toFixed(2)], ['4.61', '10.29']);
  assert.strictEqual(lab.features.length, 4);
  assert.ok(lab.features[0].includes(`${C.ROLES.length - 1} kinds of helper`), 'the card counts the customs the table holds');
  assert.ok(lab.blurb.includes(C.bankText(C.bank(C.patch(D.build(), C.act(D.build(), { t: 'trim' }, { role: 'host' })))).split(' - ')[0]), 'the card quotes the example’s own bank run');
  assert.ok(read('public/icon.svg').includes(lab.color2) && read('public/manifest.webmanifest').includes(lab.color2));
  // Targets.
  assert.match(css, /\.btn \{[^}]*min-height: 48px/); assert.match(css, /\.btn\.small \{[^}]*min-height: 44px/);
  assert.match(css, /\.tabbar button \{[^}]*min-height: 48px/); assert.match(css, /\.input \{[^}]*min-height: 48px/);
  assert.match(css, /\.link-btn \{[^}]*min-height: 44px/); assert.match(css, /\.item \{[^}]*min-height: 56px/);
  assert.match(css, /\.seg button \{[^}]*min-height: 44px/); assert.match(css, /\.gbtn \{[^}]*min-height: 44px/);
  assert.match(css, /\.tick \{[^}]*width: 44px; height: 44px/); assert.match(css, /\.who \{[^}]*min-height: 56px/);
  assert.match(css, /body \{[^}]*overflow-x: hidden/);
  // Motion: every animation and transition sits inside the no-preference block.
  const start = css.indexOf('@media (prefers-reduced-motion: no-preference)');
  const end = css.indexOf('@media print');
  assert.ok(start > 0 && end > start);
  const outside = css.slice(0, start) + css.slice(end);
  assert.ok(!/\b(animation|transition)\s*:/.test(outside) && !/@keyframes/.test(outside), 'motion outside the no-preference block');
  assert.ok(/animation: thump/.test(css.slice(start, end)));
  assert.ok(!/gradient\(/.test(css) && !/@import|url\(/.test(css), 'no gradients, nothing fetched');
  assert.ok(!/font-family:/.test(css), 'system fonts only');
  // Nothing left over from the scaffold this was built on.
  for (const f of ['public/app.css', 'public/app.js', 'public/index.html', 'public/envelope-core.js', 'public/envelope-store.js', 'public/demo.js', 'public/sw.js', 'public/manifest.webmanifest', 'server.js', 'lib/lists.js', 'lib/store.js', 'package.json']) assert.ok(!/seated|\bseats?\b|guest|wish(es)?\b|\btables?\b|dinner|household's chart|arrange/i.test(read(f)), `${f} still talks about a seating plan`);
});

test('the page’s promises: no inline script, handler or style attribute anywhere; every script and style is this app’s own; the verify banner is wired; the worker keeps every file the page loads and never the API; nothing asks for location, camera or notifications', () => {
  const html = read('public/index.html');
  assert.ok(!/<script(?![^>]*\bsrc=)/i.test(html), 'an inline script');
  assert.ok(!/\son[a-z]+\s*=/i.test(html) && !/\sstyle\s*=/i.test(html) && !/<style/i.test(html));
  const srcs = [...html.matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]);
  assert.deepStrictEqual(srcs, ['envelope-core.js', 'demo.js', 'envelope-store.js', 'qr.js', 'passkey-client.js', 'verify-banner.js', 'app.js']);
  assert.ok(html.includes('<script src="verify-banner.js" data-mount="api/auth" defer></script>'));
  for (const m of html.matchAll(/(?:href|src)="([^"]+)"/g)) assert.ok(!/^(https?:)?\/\//.test(m[1]) && !m[1].startsWith('/'), `${m[1]} is not relative`);
  const js = read('public/app.js');
  assert.ok(!/style\s*=|\.style\.|setAttribute\('style|\son[a-z]+=|innerHTML\s*=\s*[^;]*<script/i.test(js), 'the page writes a style or a handler');
  assert.ok(!/geolocation|getUserMedia|Notification|navigator\.contacts|eval\(|new Function/.test(js));
  assert.match(js, /navigator\.serviceWorker\.register\('sw\.js', \{ scope: '\.\/' \}\)/);
  assert.match(js, /var BASE = new URL\('\.', document\.baseURI\)\.pathname;/);
  assert.ok(!/fetch\(['"]\//.test(js), 'a URL that is not relative to BASE');
  // The household's key goes in a header and comes out of the address bar.
  assert.ok(js.includes("{ 'X-Envelope-Link': link.k }") && js.includes("history.replaceState(null, '', BASE + '#list');"));
  assert.ok(!/api\/s\/[^'"]*\+[^;]*\.k\b/.test(js), 'the key is never put in a URL');
  const sw = read('public/sw.js');
  const shell = JSON.parse(/var SHELL = (\[[^\]]+\]);/.exec(sw)[1].replace(/'/g, '"'));
  for (const f of [...srcs, 'app.css', 'icon.svg', 'manifest.webmanifest']) assert.ok(shell.includes(f), `${f} is not kept for offline`);
  for (const f of shell.slice(1)) assert.ok(fs.existsSync(path.join(ROOT, 'public', f)), `${f} does not exist`);
  assert.ok(sw.includes("rel.indexOf('api/') === 0") && sw.includes("k.indexOf('envelope-') === 0"));
  const man = JSON.parse(read('public/manifest.webmanifest'));
  assert.deepStrictEqual([man.start_url, man.scope, man.name], ['./', './', 'Envelope']);
  // Every tab in the markup is one the store knows: four in the header, four in the pill.
  const tabs = [...html.matchAll(/data-act="tab" data-tab="([a-z]+)"/g)].map((m) => m[1]);
  assert.deepStrictEqual(tabs, [...S.TABS, ...S.TABS]);
  // Every data-act the page writes has a branch in the one click listener.
  const acts = new Set([...(html + js).matchAll(/data-act="([a-z]+)"/g)].map((m) => m[1]));
  assert.ok(acts.size >= 30, String(acts.size));
  for (const a of acts) assert.ok(js.includes(`a === '${a}'`), `nothing handles data-act="${a}"`);
  // Every action the page sends is one the door knows.
  const core = read('public/envelope-core.js');
  const sent = new Set([...js.matchAll(/\{ t: '([a-z]+)'/g)].map((m) => m[1]));
  assert.deepStrictEqual([...sent].sort(), ['add', 'customs', 'del', 'details', 'edit', 'give', 'lock', 'relink', 'rollover', 'trim']);
  for (const t of sent) assert.ok(core.includes(`case '${t}':`), `no rule for ${t}`);
  // Every class the page writes for this app exists in the stylesheet.
  const css = read('public/app.css');
  for (const c of ['sum', 'meter', 'track', 'fill', 'over', 'done', 'tick', 'mk', 'who', 'amt', 'none', 'row', 'given', 'flag', 'picks', 'gbtn', 'custom', 'also', 'caution', 'ask', 'say', 'bills', 'bill', 'cardline', 'fin', 'bow', 'qrbox', 'addbar', 'empty', 'big', 'ribbon', 'steps']) assert.ok(new RegExp(`\\.${c}[ .{:,\\[]`).test(css), `.${c} has no style`);
  // "Trim to fit" is offered only while something could still come down.
  assert.ok(js.includes('if (s.over && t.free) html +='));
  // The tick is a real button that says what it will do.
  assert.ok(js.includes('class="tick" type="button" data-act="give"') && js.includes("'given - tap to undo' : 'mark as given'"));
  assert.strictEqual(typeof QR.svg, 'function');
});

test('the copy and the switches: no model is called and none is claimed; the page says these are customs and not rules, what is kept, that nobody on the list is told anything, and never asks for an address; ENVELOPE_MEMORY is refused on Cloud Run', () => {
  const server = read('server.js');
  assert.ok(!/anthropic|messages\.create|LAB_AI_GUARD|requireBudget/i.test(server.replace(/\/\/.*$/gm, '')), 'Envelope calls no model');
  const pkg = JSON.parse(read('package.json'));
  assert.deepStrictEqual(Object.keys(pkg.dependencies).sort(), ['@google-cloud/firestore', '@simplewebauthn/server', 'express']);
  assert.match(pkg.scripts.test, /REQUIRE_VERIFIED_FOR_FREE_AI=0/);
  assert.strictEqual(pkg.name, 'envelope');
  const js = read('public/app.js');
  assert.ok(!/\bAI\b|Claude|smart|magic|optimal|perfect|you should|etiquette requires|the right amount/i.test(js.replace(/\/\*[\s\S]*?\*\//, '')), 'the page claims no AI and lays down no law');
  for (const line of ['it never asks for an email, a phone number or an address', 'Nobody on your list is told anything', 'Ticking someone off needs a signal - changes are not saved up for later.', 'Nothing is sent to anyone - you send the link yourself.', 'Only send it to someone you would show the amounts to.', 'Whoever is locked or already given keeps their amount.', 'A few warm words matter more than the amount.', 'esc(C.CUSTOMS)']) assert.ok(js.includes(line), `the page does not say: ${line}`);
  assert.ok((js.match(/esc\(C\.CUSTOMS\)/g) || []).length >= 2, 'customs-not-rules is said on the home page and under the list');
  assert.ok(js.includes(' days deletes itself') && C.LIMITS.keepDays === 400);
  assert.ok(!/name="(address|email|phone)"/.test(js.replace(/name="email" type="email"/, '')), 'only the account sheet has an email field');
  const r = spawnSync(process.execPath, ['-e', "require('./lib/store')"], { cwd: ROOT, env: { ...process.env, ENVELOPE_MEMORY: '1', K_SERVICE: 'challenge' }, encoding: 'utf8' });
  assert.notStrictEqual(r.status, 0); assert.match(r.stderr, /refused on Cloud Run/);
  const md = read('CLAUDE.md');
  for (const word of ['everyday', 'No model', 'envelope_k', 'lists/<id>', 'X-Envelope-Link', 'Not built', 'Trim to fit', 'customs, not rules', 'Kindly', 'Tipout']) assert.ok(md.includes(word), `CLAUDE.md does not mention ${word}`);
  assert.ok(!/claude\.ai\/code\/session|Claude-Session/.test(md));
  assert.ok(!md.includes(AT), 'no address in the notes');
});

/* ================================================================== *
 * Over HTTP
 * ================================================================== */

let base;
let ip6 = 1;
function client(addr) {
  const cookies = {};
  const ip = addr || `2001:db8:${(ip6++).toString(16)}::1`;
  const call = async function (method, p, body, headers = {}) {
    const cookie = Object.entries(cookies).map(([k, v]) => `${k}=${v}`).join('; ');
    const res = await fetch(base + p, {
      method,
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': ip, ...(cookie ? { Cookie: cookie } : {}), ...headers },
      body: body === undefined ? undefined : (typeof body === 'string' ? body : JSON.stringify(body)),
    });
    const set = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
    for (const c of set) { const [kv] = c.split(';'); const i = kv.indexOf('='); cookies[kv.slice(0, i)] = kv.slice(i + 1); }
    const t = await res.text();
    let data = {}; try { data = JSON.parse(t); } catch (e) { data = { text: t }; }
    return { status: res.status, data, text: t, headers: res.headers, set };
  };
  call.cookies = cookies;
  call.ip = ip;
  return call;
}
const mail = (who) => `${who}${AT}example.com`;
async function register(who, c) {
  c = c || client();
  const r = await c('POST', '/api/auth/register', { email: mail(who), password: 'a long enough password' });
  assert.strictEqual(r.status, 200, JSON.stringify(r.data));
  return c;
}
const NEW = (over) => ({ name: 'Ada', budget: 250, people: PEOPLE, ...(over || {}) });
async function start(over, host) {
  host = host || client();
  const r = await host('POST', '/api/lists', NEW(over));
  assert.strictEqual(r.status, 200, r.text);
  return { host, id: r.data.id, g: r.data.g };
}
const actOn = (pl, action) => pl.host('POST', `/api/l/${pl.id}/act`, { action });
const viewOf = async (pl) => (await pl.host('GET', `/api/l/${pl.id}`)).data.g;
const GONE = 'This list isn’t here any more. It may have been deleted, or the link was replaced.';
/** A phone that opened the household's link. */
function partner(pl, g, name) {
  const c = client(), h = { 'X-Envelope-Link': (g || pl.g).share };
  return { c, get: (q) => c('GET', `/api/s/${pl.id}${q || ''}`, undefined, h), act: (action, by) => c('POST', `/api/s/${pl.id}/act`, { action, by: by === undefined ? (name || 'Chidi') : by }, h) };
}
const THIS_YEAR = (() => { const d = new Date(); return d.getUTCMonth() === 0 ? d.getUTCFullYear() - 1 : d.getUTCFullYear(); })();

test('signed out: the page, its headers and the health check answer; nothing needs an account; an unknown API path is a 404 in JSON', async () => {
  const c = client();
  const page = await c('GET', '/');
  assert.strictEqual(page.status, 200); assert.ok(page.text.includes('<title>Envelope'));
  assert.match(page.headers.get('content-security-policy'), /script-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors/);
  assert.strictEqual(page.headers.get('x-content-type-options'), 'nosniff'); assert.strictEqual(page.headers.get('referrer-policy'), 'no-referrer');
  assert.deepStrictEqual((await c('GET', '/api/health')).data, { ok: true, store: 'memory' });
  assert.deepStrictEqual((await c('GET', '/api/me')).data, { signedIn: false });
  for (const f of ['app.js', 'app.css', 'envelope-core.js', 'envelope-store.js', 'demo.js', 'qr.js', 'verify-banner.js', 'passkey-client.js', 'icon.svg', 'manifest.webmanifest']) assert.strictEqual((await c('GET', `/${f}`)).status, 200, f);
  const sw = await c('GET', '/sw.js'); assert.strictEqual(sw.headers.get('cache-control'), 'no-cache');
  assert.strictEqual((await c('GET', '/some/deep/link')).status, 200, 'any other path is the page');
  const nope = await c('GET', '/api/nope'); assert.deepStrictEqual([nope.status, nope.data], [404, { error: 'Not found.' }]);
  assert.strictEqual((await c('GET', '/api/mine')).status, 401);
  assert.deepStrictEqual(Object.keys(c.cookies), [], 'looking around sets no cookie');
});

test('writes come from this page: another site’s request is a 403, a form post a 415 - before anything is read', async () => {
  const c = client();
  for (const h of [{ 'Sec-Fetch-Site': 'cross-site' }, { 'Sec-Fetch-Site': 'same-site' }, { Origin: 'https://evil.example' }, { Origin: 'null' }]) {
    const r = await c('POST', '/api/lists', NEW(), h);
    assert.deepStrictEqual([r.status, r.data.error], [403, 'That came from another site.'], JSON.stringify(h));
  }
  const form = await c('POST', '/api/lists', 'name=Ada&budget=5', { 'Content-Type': 'application/x-www-form-urlencoded' });
  assert.strictEqual(form.status, 415);
  const pl = await start();
  const cross = await pl.host('POST', `/api/l/${pl.id}/act`, { action: { t: 'customs' } }, { 'Sec-Fetch-Site': 'cross-site' });
  assert.strictEqual(cross.status, 403);
  const p = partner(pl);
  assert.strictEqual((await p.c('POST', `/api/s/${pl.id}/act`, { action: { t: 'customs' } }, { 'X-Envelope-Link': pl.g.share, Origin: 'https://evil.example' })).status, 403);
  assert.strictEqual((await pl.host('DELETE', `/api/l/${pl.id}`, undefined, { Origin: 'https://evil.example' })).status, 403);
  assert.deepStrictEqual(Object.keys(c.cookies), []);
  const ok = await c('POST', '/api/lists', NEW(), { 'Sec-Fetch-Site': 'same-origin', Origin: base.replace(/\/envelope$/, '') });
  assert.strictEqual(ok.status, 200);
});

test('starting a list: no account, a first name; the people tapped go in whole or not at all, each at the custom; the key is an HttpOnly cookie on this app’s path, given only once everything was accepted; a posted host, link or version is ignored', async () => {
  const c = client();
  for (const [body, re] of [[{ budget: 5 }, /first name/], [NEW({ people: [{ role: 'hair' }, { role: 'butler' }] }), /Pick what they do/], [NEW({ title: `x${AT}y.co` }), /No email/], [NEW({ budget: 'lots' }), /The budget: a whole number/], [NEW({ by: '2026-02-31' }), /real date/], [NEW({ people: Array.from({ length: 21 }, () => ({ role: 'hair' })) }), /at a time/]]) {
    const r = await c('POST', '/api/lists', body);
    assert.strictEqual(r.status, 400, r.text); assert.match(r.data.error, re);
    assert.deepStrictEqual(r.set, [], 'a refusal sets no cookie');
  }
  const pl = await start({ host: { name: 'Eve', keyHash: 'x', owner: 'y' }, share: 'k'.repeat(22), v: 99, year: 1999, id: 'A'.repeat(16), createdAt: 'x' }, c);
  assert.match(pl.host.cookies.envelope_k, /^[A-Za-z0-9_-]{22}$/);
  const r2 = await client()('POST', '/api/lists', NEW());
  assert.match(r2.set[0], /^envelope_k=[A-Za-z0-9_-]{22}; Path=\/envelope\/; Max-Age=34560000; SameSite=Lax; HttpOnly$/);
  const g = pl.g;
  assert.deepStrictEqual([g.role, g.title, g.year, g.budget, g.sign, g.by, g.notes, g.host, g.t, Object.keys(g.people).length], ['host', `Holiday tips ${THIS_YEAR}`, THIS_YEAR, 250, '', `${THIS_YEAR}-12-24`, 'small', { name: 'Ada' }, '1', 5]);
  assert.ok(C.isListId(pl.id) && pl.id !== 'A'.repeat(16) && C.isKey(g.share) && g.share !== 'k'.repeat(22));
  assert.deepStrictEqual(C.state(g).people.map((p) => [p.label, p.amt, p.kind]), [['Maria', 120, 'cash'], ['Jo', 75, 'cash'], ['Building super', 50, 'cash'], ['Mail carrier', 20, 'gift'], ['Ms Park', 25, 'gift']]);
  assert.deepStrictEqual(await viewOf(pl), g);
  const same = await pl.host('GET', `/api/l/${pl.id}?since=${g.t}`);
  assert.deepStrictEqual(same.data, { same: true, t: g.t });
  assert.strictEqual(same.headers.get('cache-control'), 'no-store'); assert.strictEqual(same.headers.get('x-robots-tag'), 'noindex, nofollow');
  const empty = await start({ people: undefined, budget: undefined });
  assert.deepStrictEqual([Object.keys(empty.g.people).length, empty.g.budget], [0, 0]);
});

test('a whole December over HTTP: over budget, "Trim to fit" lands on it; the other half opens the household’s link, adds the dog walker and ticks an envelope off under their own name; the bank run follows; the last tick finishes it', async () => {
  const pl = await start();
  let g = pl.g;
  assert.strictEqual(C.state(g).over, 40);
  let r = await actOn(pl, { t: 'lock', pid: pidOf(g, 'Maria'), on: 1 });
  r = await actOn(pl, { t: 'trim' });
  assert.strictEqual(r.status, 200, r.text);
  g = r.data.g;
  assert.deepStrictEqual(amounts(g), { Maria: 120, Jo: 60, 'Building super': 40, 'Mail carrier': 15, 'Ms Park': 15 });
  assert.strictEqual(C.state(g).tot.all, 250);
  const p = partner(pl);
  let seen = (await p.get()).data.g;
  assert.deepStrictEqual([seen.role, seen.share, seen.people], ['partner', undefined, g.people]);
  r = await p.act({ t: 'add', people: [{ role: 'dogwalker', name: 'Sam', base: 100 }] });
  assert.strictEqual(r.status, 200, r.text);
  r = await p.act({ t: 'give', pid: pidOf(g, 'Jo'), on: 1 });
  assert.deepStrictEqual([r.status, r.data.g.role, r.data.g.people[pidOf(g, 'Jo')].by], [200, 'partner', 'Chidi']);
  g = await viewOf(pl);
  assert.deepStrictEqual([C.state(g).tot.n, C.state(g).tot.nGiven, C.state(g).over, g.people[pidOf(g, 'Jo')].by], [6, 1, 100, 'Chidi']);
  r = await actOn(pl, { t: 'give', pid: pidOf(g, 'Maria'), on: 1 });
  assert.strictEqual(r.data.g.people[pidOf(g, 'Maria')].by, 'Ada', 'the starter’s ticks carry the starter’s name, whatever is posted');
  r = await pl.host('POST', `/api/l/${pl.id}/act`, { action: { t: 'give', pid: pidOf(g, 'Sam'), on: 1 }, by: 'Mallory' });
  assert.strictEqual(r.data.g.people[pidOf(g, 'Sam')].by, 'Ada');
  assert.strictEqual(C.bankText(C.bank(r.data.g)), 'Ask for 2 × $20 - $40 in all, for 1 envelope.');
  assert.deepStrictEqual(C.bank(r.data.g).gifts.map((x) => x.label), ['Mail carrier', 'Ms Park']);
  for (const who of ['Building super', 'Mail carrier', 'Ms Park']) r = await p.act({ t: 'give', pid: pidOf(g, who), on: 1 }, who === 'Ms Park' ? `<b>${AT}` : 'Chidi');
  g = r.data.g;
  assert.strictEqual(C.state(g).done, true);
  assert.strictEqual(g.people[pidOf(g, 'Ms Park')].by, 'Your other half', 'a name that is not a name is never stored');
  const since = await p.get(`?since=${g.t}`);
  assert.deepStrictEqual(since.data, { same: true, t: g.t });
  r = await actOn(pl, { t: 'rollover' });
  assert.deepStrictEqual([r.data.g.year, r.data.g.title, C.state(r.data.g).tot.nGiven, r.data.g.people[pidOf(g, 'Sam')].last], [THIS_YEAR + 1, `Holiday tips ${THIS_YEAR + 1}`, 0, 100]);
});

test('the household’s link opens the list and its people - never its details, its link, next year’s list or deleting it; no key, a wrong key and the starter’s cookie alone all get the same 404; a replaced link stops at once', async () => {
  const pl = await start();
  const p = partner(pl);
  assert.strictEqual((await p.get()).status, 200);
  for (const action of [{ t: 'details', title: 'Mine now', budget: 1 }, { t: 'rollover' }, { t: 'relink' }]) {
    const r = await p.act(action);
    assert.deepStrictEqual([r.status, r.data.error], [403, 'Only whoever started the list can do that.'], action.t);
  }
  assert.deepStrictEqual((await viewOf(pl)).t, pl.g.t, 'nothing moved');
  // The link is not the starter: the starter's routes do not know it.
  for (const [m, u] of [['GET', `/api/l/${pl.id}`], ['DELETE', `/api/l/${pl.id}`], ['POST', `/api/l/${pl.id}/act`]]) {
    const r = await p.c(m, u, m === 'POST' ? { action: { t: 'customs' } } : undefined, { 'X-Envelope-Link': pl.g.share });
    assert.deepStrictEqual([r.status, r.data.error], [404, GONE], `${m} ${u}`);
  }
  assert.strictEqual((await p.c('DELETE', `/api/s/${pl.id}`, undefined, { 'X-Envelope-Link': pl.g.share })).status, 404, 'there is no route to delete it through the link');
  const none = client();
  for (const h of [{}, { 'X-Envelope-Link': 'k'.repeat(22) }, { 'X-Envelope-Link': 'short' }, { 'X-Envelope-Link': `${pl.g.share}x` }]) {
    for (const [m, body] of [['GET', undefined], ['POST', { action: { t: 'customs' } }]]) {
      const r = await none(m, `/api/s/${pl.id}${m === 'POST' ? '/act' : ''}`, body, h);
      assert.deepStrictEqual([r.status, r.data], [404, { error: GONE, code: 'gone' }], JSON.stringify(h));
    }
  }
  assert.strictEqual((await pl.host('GET', `/api/s/${pl.id}`)).status, 404, 'the starter’s cookie is not a link key');
  assert.strictEqual((await none('GET', `/api/s/${pl.id}?k=${pl.g.share}`)).status, 404, 'the key is never read from the address');
  const r = await actOn(pl, { t: 'relink' });
  assert.ok(C.isKey(r.data.g.share) && r.data.g.share !== pl.g.share);
  assert.strictEqual((await p.get()).status, 404);
  assert.strictEqual((await p.act({ t: 'customs' })).status, 404);
  assert.strictEqual((await partner(pl, r.data.g).get()).status, 200);
});

test('many taps at once: twenty phones ticking one envelope record it once; twenty phones adding someone at once leave twenty people, each in their own place', async () => {
  const pl = await start();
  const jo = pidOf(pl.g, 'Jo');
  const ps = Array.from({ length: 20 }, (_, i) => partner(pl, pl.g, `Tapper${'abcdefghijklmnopqrst'[i]}`));
  const rs = await Promise.all(ps.map((p) => p.act({ t: 'give', pid: jo, on: 1 })));
  assert.ok(rs.every((r) => r.status === 200));
  let g = await viewOf(pl);
  assert.strictEqual(g.t, '2', 'one write, nineteen that changed nothing');
  assert.ok(/^Tapper[a-t]$/.test(g.people[jo].by));
  assert.ok(rs.every((r) => r.data.g.people[jo].by === g.people[jo].by), 'every phone is told who got there first');
  const adds = await Promise.all(ps.map((p) => p.act({ t: 'add', people: [{ role: 'hair' }] })));
  assert.ok(adds.every((r) => r.status === 200));
  g = await viewOf(pl);
  assert.deepStrictEqual([Object.keys(g.people).length, new Set(Object.values(g.people).map((x) => x.o)).size, g.t], [25, 25, '22']);
});

test('only whoever started it runs it: a stranger - with no cookie, another list’s cookie or a made-up one - gets the same 404 for reading, changing and deleting', async () => {
  const pl = await start(), other = await start();
  const made = client(); made.cookies.envelope_k = 'k'.repeat(22);
  for (const c of [client(), other.host, made]) {
    for (const [m, u, body] of [['GET', `/api/l/${pl.id}`], ['POST', `/api/l/${pl.id}/act`, { action: { t: 'customs' } }], ['DELETE', `/api/l/${pl.id}`]]) {
      const r = await c(m, u, body);
      assert.deepStrictEqual([r.status, r.data], [404, { error: GONE, code: 'gone' }], `${m} ${u}`);
    }
  }
  assert.strictEqual((await viewOf(pl)).t, '1');
});

test('the same 404, word for word, for an id that never was, a malformed one, one that is not yours and one that expired - and the read that finds an expired one deletes it; the starter deletes one at once and the link dies with it', async () => {
  const pl = await start(), c = client();
  for (const id of ['AAAAbbbbCCCCdddd', 'short', '__proto__', 'a'.repeat(200), pl.id]) {
    const r = await c('GET', `/api/l/${encodeURIComponent(id)}`);
    assert.deepStrictEqual([r.status, r.data], [404, { error: GONE, code: 'gone' }], id);
  }
  const old = await start();
  const p = partner(old);
  const doc = await store.get('lists', old.id);
  const { id: _id, ...body } = doc;
  await store.set('lists', old.id, { ...body, updatedAt: new Date(Date.now() - 401 * DAY).toISOString() });
  const gone = await p.get();
  assert.deepStrictEqual([gone.status, gone.data.error], [404, GONE]);
  assert.strictEqual(await store.get('lists', old.id), null, 'the read that found it deleted it');
  assert.strictEqual((await old.host('GET', `/api/l/${old.id}`)).status, 404);
  const fresh = await start();
  const d2 = await store.get('lists', fresh.id);
  const { id: _i2, ...b2 } = d2;
  await store.set('lists', fresh.id, { ...b2, updatedAt: new Date(Date.now() - 399 * DAY).toISOString() });
  assert.strictEqual((await fresh.host('GET', `/api/l/${fresh.id}`)).status, 200, 'a year on it is still there');
  const p2 = partner(pl);
  assert.deepStrictEqual((await pl.host('DELETE', `/api/l/${pl.id}`)).data, { ok: true });
  assert.deepStrictEqual([(await pl.host('GET', `/api/l/${pl.id}`)).status, (await p2.get()).status], [404, 404]);
});

test('the limiters: thirty distinct wrong ids or links and an address waits, even with the right one (the same dead id over and over is not guessing); ten new lists an address an hour', async () => {
  const pl = await start();
  const ip = '198.51.100.7', c = client(ip);
  for (let i = 0; i < 40; i++) assert.strictEqual((await c('GET', '/api/l/AAAAbbbbCCCCdddd')).status, 404, 'the same dead id is not guessing');
  for (let i = 0; i < LIMITS.missesPerIp - 1; i++) {
    const r = await c('GET', `/api/s/${pl.id}`, undefined, { 'X-Envelope-Link': `${String(i).padStart(4, '0')}${'A'.repeat(18)}` });
    assert.strictEqual(r.status, 404, String(i));
  }
  const blocked = await c('GET', `/api/s/${pl.id}`, undefined, { 'X-Envelope-Link': pl.g.share });
  assert.deepStrictEqual([blocked.status, blocked.data.error], [429, 'Too many wrong links from here. Try again in a few minutes.']);
  assert.strictEqual((await partner(pl).get()).status, 200, 'another address is not held up');
  const maker = client('198.51.100.8');
  for (let i = 0; i < LIMITS.listsPerIp; i++) assert.strictEqual((await maker('POST', '/api/lists', NEW({ people: undefined }))).status, 200);
  const eleventh = await maker('POST', '/api/lists', NEW({ people: undefined }));
  assert.deepStrictEqual([eleventh.status, eleventh.data.error], [429, 'That’s 10 lists from here this hour. Try again later.']);
  assert.deepStrictEqual([LIMITS.writesPerList, LIMITS.writesPerIp, LIMITS.kept], [400, 900, 30]);
});

test('hostile input: a huge body is a 413, broken JSON a 400, markup never comes back, and names that look like object keys are just names', async () => {
  const pl = await start();
  const big = await actOn(pl, { t: 'add', people: [{ role: 'other', name: 'x'.repeat(40000) }] });
  assert.deepStrictEqual([big.status, big.data.error], [413, 'That is too much to send at once.']);
  const broken = await pl.host('POST', `/api/l/${pl.id}/act`, '{"action": ');
  assert.deepStrictEqual([broken.status, broken.data.error], [400, 'That request could not be read.']);
  const g = pl.g;
  for (const action of [null, 'trim', 7, [], { t: '__proto__' }, { t: 'constructor' }, { t: 'give', pid: '__proto__', on: 1 }, { t: 'edit', pid: 'constructor', role: 'hair', amt: 1, kind: 'cash' }, { t: 'add', people: 'lots' }, { t: 'add', people: { length: 3 } }, { t: 'add', people: [{ role: 'constructor' }] }, { t: 'del', pid: 'hasOwnProperty' }, { t: 'edit', pid: pidOf(g, 'Jo'), role: 'sitter', amt: '1e9', kind: 'cash' }, { t: 'edit', pid: pidOf(g, 'Jo'), role: 'sitter', amt: 5, kind: '__proto__' }, { t: 'details', title: 'x', budget: {} }]) {
    const r = await actOn(pl, action);
    assert.ok(r.status === 400 || r.status === 404, `${JSON.stringify(action)} -> ${r.status}`);
  }
  let r = await actOn(pl, { t: 'add', people: [{ role: 'other', name: '<img src=x onerror=alert(1)>Eve' }, { role: 'other', name: 'constructor' }] });
  assert.strictEqual(r.status, 400, 'markup is refused, and the whole batch with it');
  r = await actOn(pl, { t: 'add', people: [{ role: 'other', name: 'constructor' }, { role: 'other', name: 'hasOwnProperty' }, { role: 'other', name: `Zo${RLO}e${ZW}` }] });
  assert.strictEqual(r.status, 200, r.text);
  assert.ok(['constructor', 'hasOwnProperty', 'Zoe'].every((n) => pidOf(r.data.g, n)));
  r = await actOn(pl, { t: 'details', title: 'Tips <script>alert(1)</script>', budget: 5 });
  assert.strictEqual(r.status, 400);
  assert.ok(!JSON.stringify(await viewOf(pl)).includes('<'));
  assert.strictEqual((await viewOf(pl)).t, '2', 'nothing refused was half-written');
  assert.deepStrictEqual({}.polluted, undefined);
});

test('signed in (free): the starter keeps a list on their account and opens it as the starter on another phone; nothing is filed under the account id or the email', async () => {
  const pl = await start();
  await register('ada', pl.host);
  assert.deepStrictEqual((await pl.host('GET', '/api/me')).data, { signedIn: true, email: mail('ada'), keep: true });
  assert.deepStrictEqual((await pl.host('POST', `/api/l/${pl.id}/keep`, {})).data, { ok: true });
  const phone2 = client();
  assert.strictEqual((await phone2('POST', '/api/auth/login', { email: mail('ada'), password: 'a long enough password' })).status, 200);
  assert.deepStrictEqual((await phone2('GET', '/api/mine')).data.list.map((x) => [x.id, x.title]), [[pl.id, `Holiday tips ${THIS_YEAR}`]]);
  const g = (await phone2('GET', `/api/l/${pl.id}`)).data.g;
  assert.strictEqual(g.role, 'host');
  assert.strictEqual(g.t, pl.g.t, 'keeping it changed nothing anyone is shown');
  assert.strictEqual((await phone2('POST', `/api/l/${pl.id}/act`, { action: { t: 'trim' } })).status, 200);
  const eve = await register('eve');
  assert.strictEqual((await eve('GET', `/api/l/${pl.id}`)).status, 404);
  assert.strictEqual((await eve('POST', `/api/l/${pl.id}/keep`, {})).status, 404);
  assert.deepStrictEqual((await eve('GET', '/api/mine')).data.list, []);
  const dump = store._dump();
  assert.ok(!dump.includes(mail('ada')) && !dump.includes('ada%40') && !dump.includes(Buffer.from(mail('ada')).toString('base64url')), 'the email (or the id made from it) is in the app’s own store');
  assert.deepStrictEqual((await phone2('DELETE', `/api/mine/${pl.id}`)).data, { ok: true });
  assert.deepStrictEqual((await phone2('GET', '/api/mine')).data.list, []);
  assert.strictEqual((await phone2('DELETE', '/api/mine/nope')).status, 400);
  await pl.host('POST', `/api/l/${pl.id}/keep`, {});
  await pl.host('DELETE', `/api/l/${pl.id}`);
  assert.deepStrictEqual((await pl.host('GET', '/api/mine')).data.list, []);
});

test('what the store holds: lists and the accounts’ lists of them - and in them no browser key, no account id, no email address; the accounts live in the shared identity store', async () => {
  const pl = await start();
  await register('host2', pl.host);
  await pl.host('POST', `/api/l/${pl.id}/keep`, {});
  await actOn(pl, { t: 'give', pid: pidOf(pl.g, 'Jo'), on: 1 });
  await actOn(pl, { t: 'lock', pid: pidOf(pl.g, 'Maria'), on: 1 });
  const all = JSON.parse(store._dump());
  assert.deepStrictEqual(all.map((c) => c[0]).sort(), ['lists', 'mine']);
  const dump = store._dump();
  assert.ok(!dump.includes(pl.host.cookies.envelope_k), 'a browser key is stored');
  assert.ok(!dump.includes(AT) && !dump.includes('example.com'));
  const doc = await store.get('lists', pl.id);
  assert.deepStrictEqual(Object.keys(doc).sort(), ['budget', 'by', 'createdAt', 'host', 'id', 'notes', 'people', 'share', 'sign', 'title', 'updatedAt', 'v', 'year']);
  assert.deepStrictEqual(Object.keys(doc.host).sort(), ['keyHash', 'name', 'owner']);
  assert.strictEqual(doc.host.keyHash, G.tagOf(pl.host.cookies.envelope_k, pl.id));
  assert.notStrictEqual(G.tagOf(pl.host.cookies.envelope_k, 'AAAAbbbbCCCCdddd'), doc.host.keyHash, 'a different hash in every list');
  for (const p of Object.values(doc.people)) assert.ok(Object.keys(p).every((k) => ['role', 'amt', 'kind', 'o', 'name', 'base', 'note', 'lock', 'given', 'by', 'last'].includes(k)), Object.keys(p).join(' '));
  const mineDocs = all.find((c) => c[0] === 'mine')[1].map((x) => x[1]);
  assert.deepStrictEqual(Object.keys(mineDocs.find((x) => x.s && x.s[pl.id])).sort(), ['owner', 's', 'updatedAt']);
  assert.ok(identityStore);
});

/* ---------------- run ---------------- */

(async () => {
  const hostApp = express();
  hostApp.set('trust proxy', 1);
  hostApp.use('/envelope', app);
  const server = http.createServer(hostApp).listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/envelope`;
  let failed = 0;
  for (const t of tests) {
    try { await t.fn(); console.log(`  ok  ${t.name}`); } catch (err) { failed++; console.log(`  FAIL ${t.name}\n       ${err.stack.split('\n').slice(0, 8).join('\n       ')}`); }
  }
  server.close();
  console.log(`\n${tests.length - failed}/${tests.length} passed`);
  process.exit(failed ? 1 : 0);
})();
