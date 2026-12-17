// The rules first (text, days, money, ids and the link, the policy, the
// decision, the log, the door, where things stand, the policy in words,
// the example), then the look, the page's promises and the copy, then end
// to end against the memory store:
//   RETURNABLE_MEMORY=1 node test/run.js   (or `npm test`)
//
// The HTTP half drives the real Express app mounted under /returnable, the
// way the lab mounts it, so the parser, the headers and the limiters run
// as deployed. The server's clock is stood on one day (`clock.now`). Every
// name here is made up; phone numbers are built from pieces so no file
// carries one.

const assert = require('assert');
const fs = require('fs');
const http = require('http');
const path = require('path');
const express = require('express');

if (process.env.RETURNABLE_MEMORY !== '1') {
  console.error('run with RETURNABLE_MEMORY=1');
  process.exit(1);
}

const { app, store, identityStore, clock, LIMITS } = require('../server');
const C = require('../public/returnable-core');
const D = require('../public/demo');
const G = require('../lib/lists');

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

/* A shop built by hand for the rules. */
const NOW = Date.parse('2026-12-17T19:00:00Z');
const TODAY = '2026-12-17';
const EID = (n) => `e${String(n).padStart(8, '0')}`;
let seq = 0;
const ctx = () => ({ now: NOW + (++seq) * 1000, today: TODAY });
const POLICY = { days: 30, noReceipt: 'credit', gift: 'credit', opened: 'credit', sale: 'credit', holFrom: '', holUntil: '' };
const HOLIDAY = { ...POLICY, holFrom: '2026-11-01', holUntil: '2027-01-15' };
const blank = () => ({ title: 'Our shop', ready: false, ...C.DEFAULTS, v: 0, log: {} });
const apply = (doc, action) => { const c = C.act(doc, action, ctx()); return C.changed(c) ? C.patch(doc, c) : doc; };
const ENTRY = { d: TODAY, out: 'credit', why: ['gift'], cents: 2499 };
const facts = (over) => ({ bought: '2026-12-10', receipt: 'yes', opened: false, sale: false, faulty: false, ...(over || {}) });
function shop() {
  let d = apply(blank(), { t: 'policy', policy: HOLIDAY, title: 'Fern & Fable' });
  d = apply(d, { t: 'log', id: EID(1), entry: ENTRY });
  d = apply(d, { t: 'log', id: EID(2), entry: { d: TODAY, out: 'full', why: ['norule'], cents: 1000 } });
  d = apply(d, { t: 'log', id: EID(3), entry: { d: '2026-12-12', out: 'no', why: ['late'], cents: 0 } });
  return d;
}

test('text: the shop’s name is the only free text - cleaned to one line and a length; an email address, a link, a phone number and markup are refused with a reason, never quietly changed; hidden characters are removed', () => {
  assert.strictEqual(C.cleanTitle('  Fern   &\n Fable  '), 'Fern & Fable');
  assert.strictEqual(C.cleanTitle(`Fern${ZW} ${RLO}Fable`), 'Fern Fable');
  assert.strictEqual(C.cleanTitle(undefined), '');
  throwsWith(() => C.cleanTitle(`ask ${['x', 'example.com'].join(AT)}`), 400, /email/);
  throwsWith(() => C.cleanTitle(`ask x${FW_AT}example.com`), 400);
  throwsWith(() => C.cleanTitle('see http://x.example'), 400, /link/i);
  throwsWith(() => C.cleanTitle(`call ${PHONE}`), 400);
  throwsWith(() => C.cleanTitle('<b>Shop</b>'), 400, /No < or >/);
  throwsWith(() => C.cleanTitle('x'.repeat(61)), 400);
  assert.strictEqual(C.cleanTitle({ a: 1 }), '', 'only a string is text');
});

test('days: a real day only; adding days crosses months and years; the words for a day name its weekday', () => {
  assert.ok(C.isDay('2026-12-17') && C.isDay('2028-02-29'));
  for (const bad of ['2026-02-30', '2026-13-01', '26-12-17', '2026-12-17T00:00', '', null, 20261217]) assert.ok(!C.isDay(bad), String(bad));
  assert.strictEqual(C.addDays('2026-12-17', 30), '2027-01-16');
  assert.strictEqual(C.addDays('2027-03-01', -1), '2027-02-28');
  assert.deepStrictEqual([C.daysTo('2027-01-15', '2026-12-17'), C.daysTo('2026-12-10', '2026-12-17')], [29, -7], 'days from today to a day');
  assert.strictEqual(C.dayWords('2027-01-15'), 'Friday, January 15');
  assert.strictEqual(C.shortDay('2026-11-01'), 'Nov 1');
  assert.strictEqual(C.dayWords('nope'), '');
});

test('money is whole cents: what is typed is parsed by pattern, never guessed; empty is nothing', () => {
  assert.deepStrictEqual(['24.99', '24,5', '12', '$5', ' 7.5 ', ''].map(C.parseMoney), [2499, 2450, 1200, 500, 750, 0]);
  for (const bad of ['abc', '1.999', '-5', '1e3', '12.', '123456', '1 2']) assert.strictEqual(C.parseMoney(bad), null, bad);
  assert.deepStrictEqual([C.money(0), C.money(5), C.money(2499), C.money(123456789)], ['$0.00', '$0.05', '$24.99', '$1,234,567.89']);
});

test('ids and the link: a logged answer’s id is safe as a key inside a document; the link is an id and a key and nothing else', () => {
  assert.ok(C.isEntryId('e0123abcd'));
  for (const bad of ['e0123abc', 'e0123abcde', 't0123abcd', 'E0123ABCD', 'e0123abc.', '__proto__', '', null, 5]) assert.ok(!C.isEntryId(bad), String(bad));
  const id = G.newListId(), key = G.newKey();
  assert.ok(C.isListId(id) && C.isKey(key) && !C.isKey(id) && !C.isListId(key));
  assert.deepStrictEqual(C.parseLink(`${id}.${key}`), { id, key });
  for (const bad of [`${id}.${key}x`, `${id}${key}`, `${id}.`, `.${key}`, '', null, `${id}.${key}.${key}`]) assert.strictEqual(C.parseLink(bad), null);
  assert.notStrictEqual(G.newKey(), G.newKey());
});

test('the policy: a number of days and four choices, each from its own short list - no receipt never gets money back; a holiday window needs both days in order and a sensible length; a damaged document falls back to the defaults', () => {
  assert.deepStrictEqual(C.cleanPolicy(HOLIDAY, TODAY), HOLIDAY);
  assert.deepStrictEqual(C.cleanPolicy({ ...POLICY, holFrom: null, holUntil: undefined, extra: 1 }, TODAY), POLICY);
  assert.strictEqual(C.cleanPolicy({ ...POLICY, days: 0 }, TODAY).days, 0);
  for (const days of [-1, 366, 1.5, '30', null, [30], NaN]) throwsWith(() => C.cleanPolicy({ ...POLICY, days }, TODAY), 400, /How many days/);
  throwsWith(() => C.cleanPolicy({ ...POLICY, noReceipt: 'full' }, TODAY), 400, /Pick one/);
  throwsWith(() => C.cleanPolicy({ ...POLICY, gift: 'no' }, TODAY), 400);
  throwsWith(() => C.cleanPolicy({ ...POLICY, opened: 'maybe' }, TODAY), 400);
  throwsWith(() => C.cleanPolicy({ ...POLICY, sale: undefined }, TODAY), 400);
  throwsWith(() => C.cleanPolicy({ ...POLICY, holFrom: '2026-11-01' }, TODAY), 400, /both days/);
  throwsWith(() => C.cleanPolicy({ ...POLICY, holFrom: '2027-01-15', holUntil: '2026-11-01' }, TODAY), 400, /must come after/);
  throwsWith(() => C.cleanPolicy({ ...POLICY, holFrom: '2026-06-01', holUntil: '2027-01-15' }, TODAY), 400, /120 days/);
  throwsWith(() => C.cleanPolicy({ ...POLICY, holFrom: '2030-11-01', holUntil: '2031-01-15' }, TODAY), 400, /next year or so/);
  assert.deepStrictEqual(C.policyOf({ days: 'x', gift: 'no', opened: 'no', holFrom: '2026-11-01' }), { ...C.DEFAULTS, opened: 'no' });
  assert.deepStrictEqual(C.policyOf(null), C.DEFAULTS);
  assert.deepStrictEqual(C.CHOICES.noReceipt, ['credit', 'no']);
});

test('the decision: inside the window with a receipt, unopened and full price is a refund; each rule that applies is named and the most restrictive wins; the last day counts and the day after does not', () => {
  const d = (f, p) => C.decide(p || POLICY, facts(f), TODAY);
  assert.deepStrictEqual(d(), { out: 'full', why: ['norule'], last: '2027-01-09', left: 23, say: 'That’s fine - I’ll refund it to how you paid.' });
  assert.deepStrictEqual([d({ receipt: 'gift' }).out, d({ receipt: 'gift' }).why], ['credit', ['gift']]);
  assert.deepStrictEqual([d({ receipt: 'none' }).out, d({ receipt: 'none' }).why], ['credit', ['noreceipt']]);
  // The most restrictive of several rules, all of them named in order.
  const strict = { ...POLICY, opened: 'no', sale: 'full', gift: 'full' };
  assert.deepStrictEqual([d({ opened: true, sale: true }, strict).out, d({ opened: true, sale: true }, strict).why], ['no', ['opened', 'sale']]);
  assert.deepStrictEqual([d({ sale: true }, strict).out, d({ sale: true, receipt: 'gift' }, strict).out], ['full', 'full']);
  assert.strictEqual(d({ sale: true, receipt: 'gift' }).out, 'credit');
  // The last day is inside; the next is not.
  assert.deepStrictEqual([d({ bought: '2026-11-17' }).out, d({ bought: '2026-11-17' }).left], ['full', 0]);
  const late = d({ bought: '2026-11-16' });
  assert.deepStrictEqual([late.out, late.why, late.left, late.say], ['no', ['late'], -1, 'I’m sorry - returns closed on Wednesday, December 16.']);
  assert.deepStrictEqual(d({ bought: '2026-11-16', opened: true, receipt: 'gift' }).why, ['late'], 'late is the whole answer');
  // No returns at all: only something bought today is inside a 0-day window.
  assert.deepStrictEqual([d({ bought: TODAY }, { ...POLICY, days: 0 }).out, d({ bought: '2026-12-16' }, { ...POLICY, days: 0 }).out], ['full', 'no']);
  // No receipt and nobody knows the day: the window cannot be checked, the rule still answers.
  const unknown = d({ receipt: 'none', bought: '' });
  assert.deepStrictEqual([unknown.out, unknown.last, unknown.left], ['credit', '', null]);
  assert.strictEqual(d({ receipt: 'none', bought: '' }, { ...POLICY, noReceipt: 'no' }).say, 'I’m sorry - we can’t take that back.');
  throwsWith(() => d({ bought: '' }), 400, /day on the receipt/);
  throwsWith(() => d({ bought: '2026-12-19' }), 400, /hasn’t happened/);
  assert.strictEqual(d({ bought: '2026-12-18' }).out, 'full', 'tomorrow is allowed: a till may be a time zone ahead');
  throwsWith(() => d({ bought: '2020-01-01' }), 400, /too long ago/);
  throwsWith(() => d({ receipt: 'maybe' }), 400);
  // Only a real true switches a rule on.
  assert.deepStrictEqual(d({ opened: 'yes', sale: 1, faulty: 'true' }).why, ['norule']);
});

test('the holiday window and faulty goods: anything bought inside the window may come back until its last day, and never sooner than the usual window allows; a faulty thing is put right whatever the other rules say', () => {
  const d = (f, p) => C.decide(p || HOLIDAY, facts(f), TODAY);
  const nov = d({ bought: '2026-11-05' });
  assert.deepStrictEqual([nov.out, nov.why, nov.last, nov.left], ['full', ['holiday'], '2027-01-15', 29]);
  assert.strictEqual(d({ bought: '2026-10-31' }).out, 'no', 'the day before the window opened gets the usual 30 days');
  assert.deepStrictEqual(d({ bought: '2026-11-05', receipt: 'gift', opened: true }).why, ['holiday', 'gift', 'opened']);
  // Bought late in the window: the usual window is the longer one, and it is used.
  const long = { ...HOLIDAY, days: 60 };
  assert.deepStrictEqual([C.deadline(long, '2026-12-10'), C.deadline(long, '2026-11-01')], [{ last: '2027-02-08', holiday: false }, { last: '2027-01-15', holiday: true }]);
  assert.deepStrictEqual(C.deadline(HOLIDAY, '2027-01-15'), { last: '2027-02-14', holiday: false });
  // Faulty: nothing else is asked.
  const f = d({ bought: '2026-01-05', faulty: true, opened: true, receipt: 'gift' });
  assert.deepStrictEqual([f.out, f.why, f.left], ['full', ['faulty'], null]);
  assert.match(f.say, /put it right/);
  assert.strictEqual(C.decide({ ...POLICY, days: 0 }, facts({ faulty: true }), TODAY).out, 'full');
});

test('the log: an answer goes in once (the same tap twice writes nothing) with the day, the answer, the rules and the value - and nothing else; newest first; taken out once; cleared in one go while the policy stays', () => {
  let d = shop();
  assert.deepStrictEqual(C.entriesOf(d).map((e) => e.id), [EID(2), EID(1), EID(3)]);
  assert.deepStrictEqual(Object.keys(d.log[EID(1)]).sort(), ['at', 'cents', 'd', 'out', 'why']);
  assert.ok(!C.changed(C.act(d, { t: 'log', id: EID(1), entry: { ...ENTRY, cents: 5 } }, ctx())), 'the same id twice');
  const extra = apply(d, { t: 'log', id: EID(4), entry: { ...ENTRY, name: 'A. Customer', item: 'Candle', note: 'x' } });
  assert.deepStrictEqual(Object.keys(extra.log[EID(4)]).sort(), ['at', 'cents', 'd', 'out', 'why'], 'a name or an item posted is not kept');
  for (const bad of [{ d: '2026-12-19' }, { d: '2026-10-01' }, { d: 'x' }, { out: 'refund' }, { why: [] }, { why: ['nope'] }, { why: ['gift', 'made-up'] }, { why: 'gift' }, { cents: -1 }, { cents: 24.99 }, { cents: '2499' }, { cents: 1e9 }, { cents: [5] }]) {
    throwsWith(() => C.act(d, { t: 'log', id: EID(9), entry: { ...ENTRY, ...bad } }, ctx()), 400);
  }
  assert.strictEqual(apply(d, { t: 'log', id: EID(9), entry: { d: TODAY, out: 'full', why: ['norule'] } }).log[EID(9)].cents, 0, 'the value is optional');
  for (const id of ['e1', '__proto__', 'log', null, 5, `${EID(1)}.cents`]) throwsWith(() => C.act(d, { t: 'log', id, entry: ENTRY }, ctx()), 400);
  d = apply(d, { t: 'unlog', id: EID(1) });
  assert.strictEqual(d.log[EID(1)], undefined);
  assert.ok(!C.changed(C.act(d, { t: 'unlog', id: EID(1) }, ctx())) && !C.changed(C.act(d, { t: 'unlog', id: '__proto__' }, ctx())));
  const cleared = apply(d, { t: 'clear' });
  assert.deepStrictEqual([C.entriesOf(cleared).length, cleared.title, cleared.holUntil, cleared.ready], [0, 'Fern & Fable', '2027-01-15', true]);
  assert.ok(!C.changed(C.act(cleared, { t: 'clear' }, ctx())));
  // Fifteen hundred to a log.
  const full = { ...blank(), log: Object.fromEntries(Array.from({ length: 1500 }, (_, i) => [EID(i), { ...ENTRY, at: i }])) };
  throwsWith(() => C.act(full, { t: 'log', id: EID(5000), entry: ENTRY }, ctx()), 400, /1500/);
  throwsWith(() => C.act(d, { t: 'nope' }, ctx()), 400);
  throwsWith(() => C.act(d, null, ctx()), 400);
});

test('setting the policy: the first save makes the shop ready; saving the same again writes nothing; a refused policy changes nothing; the name is cleaned with it', () => {
  const c = C.act(blank(), { t: 'policy', policy: HOLIDAY, title: ' Fern  & Fable ' }, ctx());
  assert.deepStrictEqual(c.set, { ready: true, title: 'Fern & Fable', holFrom: '2026-11-01', holUntil: '2027-01-15' }, 'only what differs from the defaults is written');
  const d = C.patch(blank(), c);
  assert.ok(!C.changed(C.act(d, { t: 'policy', policy: HOLIDAY, title: 'Fern & Fable' }, ctx())));
  assert.deepStrictEqual(C.act(d, { t: 'policy', policy: { ...HOLIDAY, days: 14 } }, ctx()).set, { days: 14 });
  assert.deepStrictEqual(C.act(d, { t: 'policy', policy: HOLIDAY, title: '' }, ctx()).set, { title: 'Our shop' });
  throwsWith(() => C.act(d, { t: 'policy', policy: HOLIDAY, title: '<i>x</i>' }, ctx()), 400);
  throwsWith(() => C.act(d, { t: 'policy', policy: { ...HOLIDAY, days: 999 } }, ctx()), 400);
  throwsWith(() => C.act(d, { t: 'policy' }, ctx()), 400);
});

test('where things stand, worked out on every read and never stored: the answers by outcome with what they were worth, the last seven days apart, the rules counted, the days grouped - and each adds up', () => {
  const p = C.plan(shop(), TODAY);
  assert.deepStrictEqual([p.count, p.today, p.weekCount, p.holiday], [3, 2, 3, 'on']);
  assert.deepStrictEqual(p.all, [{ id: 'full', label: 'Refund', count: 1, cents: 1000 }, { id: 'credit', label: 'Exchange or credit', count: 1, cents: 2499 }, { id: 'no', label: 'No return', count: 1, cents: 0 }]);
  assert.deepStrictEqual(p.groups.map((g) => [g.name, g.entries.length]), [['Today', 2], ['Saturday, December 12', 1]]);
  assert.deepStrictEqual(p.why.map((w) => [w.id, w.count]).sort(), [['gift', 1], ['late', 1], ['norule', 1]]);
  // Eight days on, the week is empty and the total is not.
  const later = C.plan(shop(), '2026-12-25');
  assert.deepStrictEqual([later.count, later.weekCount, later.today], [3, 0, 0]);
  assert.strictEqual(C.plan(shop(), '2027-01-16').holiday, 'over');
  assert.strictEqual(C.plan(blank(), TODAY).holiday, 'none');
  const demo = C.plan(D.make(TODAY), TODAY);
  assert.strictEqual(demo.all.reduce((s, t) => s + t.count, 0), demo.count);
  assert.strictEqual(demo.groups.reduce((s, g) => s + g.entries.length, 0), demo.count);
  assert.ok(demo.week.reduce((s, t) => s + t.count, 0) === demo.weekCount && demo.weekCount < demo.count);
  for (const k of ['count', 'all', 'week', 'why', 'groups']) assert.ok(!(k in shop()), `${k} is stored`);
});

test('the policy in plain words: the days, the holiday window, each rule and the faulty line; a shop with no returns says so and lists no rules', () => {
  const text = C.policyText({ title: 'Fern & Fable', ...HOLIDAY, opened: 'no' });
  assert.deepStrictEqual(text.split('\n'), [
    'Fern & Fable: returns',
    'Bring it back within 30 days with your receipt, unopened, for a refund to how you paid.',
    'Holiday returns: anything bought from Sunday, November 1 can come back until Friday, January 15.',
    'Gift receipt: an exchange or store credit.', 'No receipt: an exchange or store credit.', 'Opened or used: no return.', 'Sale items: an exchange or store credit.',
    'Faulty? We’ll always put it right.',
  ]);
  assert.deepStrictEqual(C.policyText({ title: 'Stall 9', ...POLICY, days: 0 }).split('\n'), ['Stall 9: returns', 'We don’t take returns unless something is faulty.', 'Faulty? We’ll always put it right.']);
  assert.match(C.policyText({ ...POLICY, days: 1 }), /^Our shop: returns\nBring it back within 1 day with/);
});

test('what the page is sent: the shop and its version - never the link key; a shop on a link is kept 400 days after its last change; a document someone damaged is still readable', () => {
  const v = C.view({ ...shop(), id: G.newListId(), share: G.newKey(), v: 7, createdAt: 'x', updatedAt: 'y' });
  assert.deepStrictEqual(Object.keys(v).sort(), ['days', 'gift', 'holFrom', 'holUntil', 'id', 'log', 'noReceipt', 'opened', 'ready', 'sale', 't', 'title']);
  assert.strictEqual(v.t, '7');
  assert.ok(!JSON.stringify(v).includes('share'));
  const broken = C.view({ title: '<b>x</b>'.repeat(30), days: 'many', log: { nope: 1, [EID(1)]: { d: 'x' }, [EID(2)]: { ...ENTRY, why: ['gift', 'zzz'], cents: -4 }, [EID(3)]: null }, v: 'x' });
  assert.deepStrictEqual([Object.keys(broken.log), broken.log[EID(2)].why, broken.log[EID(2)].cents, broken.days, broken.t, broken.ready], [[EID(2)], ['gift'], 0, 30, '0', false]);
  assert.ok(!C.expired({ updatedAt: new Date(NOW - 400 * DAY).toISOString() }, NOW));
  assert.ok(C.expired({ updatedAt: new Date(NOW - 400 * DAY - 1).toISOString() }, NOW));
  assert.ok(C.expired({}, NOW) && C.expired({ updatedAt: 'never' }, NOW));
});

test('putting a shop a phone already holds on a link: its name, policy and log are cleaned on the way in, and nothing else posted is read; a shop that never set a policy gets the defaults', () => {
  const held = C.view(shop());
  const d = C.cleanList({ ...held, share: 'x', v: 9, id: 'mine', owner: 'me' }, TODAY, NOW);
  assert.deepStrictEqual(Object.keys(d).sort(), ['days', 'gift', 'holFrom', 'holUntil', 'log', 'noReceipt', 'opened', 'ready', 'sale', 'title']);
  assert.deepStrictEqual([d.title, d.ready, d.holUntil, Object.keys(d.log).length, d.log[EID(3)].d], ['Fern & Fable', true, '2027-01-15', 3, '2026-12-12']);
  // An old row keeps its day; a row that is not a row is refused.
  const old = C.cleanList({ ...held, log: { [EID(1)]: { ...ENTRY, d: '2026-01-05' } } }, TODAY, NOW);
  assert.strictEqual(old.log[EID(1)].d, '2026-01-05');
  assert.deepStrictEqual(C.cleanList({}, TODAY, NOW), { title: 'Our shop', ready: false, ...C.DEFAULTS, log: {} });
  assert.deepStrictEqual(C.cleanList({ days: 3, opened: 'no' }, TODAY, NOW).days, 30, 'a policy is read only from a shop that set one');
  throwsWith(() => C.cleanList({ log: { nope: ENTRY } }, TODAY, NOW), 400);
  throwsWith(() => C.cleanList({ log: { [EID(1)]: { ...ENTRY, d: 'x' } } }, TODAY, NOW), 400);
  throwsWith(() => C.cleanList({ log: { [EID(1)]: { ...ENTRY, out: 'x' } } }, TODAY, NOW), 400);
  throwsWith(() => C.cleanList({ ready: true, ...POLICY, days: 999 }, TODAY, NOW), 400);
  throwsWith(() => C.cleanList({ title: '<b>' }, TODAY, NOW), 400);
  throwsWith(() => C.cleanList({ log: Object.fromEntries(Array.from({ length: 1501 }, (_, i) => [EID(i), ENTRY])) }, TODAY, NOW), 400, /1500/);
});

test('no clock and no dice in the rules: "now", today and every id are handed in, and the same policy and facts always give the same answer', () => {
  const src = read('public/returnable-core.js').replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.ok(!/Date\.now|Math\.random|new Date\(\)|crypto|performance\.now/.test(src));
  assert.ok(!/parseFloat|toFixed|\* ?0\.\d/.test(src), 'no sum in the rules uses a fraction');
  const a = C.act(blank(), { t: 'log', id: EID(1), entry: ENTRY }, { now: 5, today: TODAY });
  assert.strictEqual(a.set[`log.${EID(1)}`].at, 5);
  assert.deepStrictEqual(C.decide(HOLIDAY, facts({ sale: true }), TODAY), C.decide(HOLIDAY, facts({ sale: true }), TODAY));
  // The rules hold no law: no country, statute or number of days anyone is owed.
  assert.ok(!/statutory|by law|legally|consumer rights act|14-day cooling|FTC|EU directive/i.test(src));
});

test('the example: built by the same rules with no dice, every row a real one; a candle shop with a holiday window that is open in December and three weeks of answers', () => {
  const d = D.make(TODAY);
  assert.deepStrictEqual(D.make(TODAY), d, 'the same day draws the same example');
  assert.deepStrictEqual([d.title, d.ready, d.holFrom, d.holUntil], ['Wick & Wax', true, '2026-11-01', '2027-01-15']);
  assert.deepStrictEqual(C.cleanPolicy(d, TODAY), C.policyOf(d));
  const entries = C.entriesOf(d);
  assert.strictEqual(entries.length, Object.keys(d.log).length, 'every row survives the rules');
  assert.ok(entries.length >= 20 && entries.length <= 40, String(entries.length));
  for (const e of entries) { assert.ok(C.isEntryId(e.id)); assert.ok(C.daysTo(e.d, TODAY) <= 0 && C.daysTo(e.d, TODAY) >= -20); }
  assert.deepStrictEqual(new Set(entries.map((e) => e.out)), new Set(['full', 'credit', 'no']));
  assert.strictEqual(C.plan(d, TODAY).today, 2);
  // In early January the window that is still open is last year's; in summer it is the coming one.
  assert.deepStrictEqual([D.make('2027-01-05').holFrom, D.make('2027-07-01').holFrom], ['2026-11-01', '2027-11-01']);
  assert.ok(C.cleanPolicy(D.make('2027-07-01'), '2027-07-01'));
  assert.ok(!/Math\.random|Date\.now|new Date\(\)/.test(read('public/demo.js')));
  assert.strictEqual(C.cleanList(C.view(d), TODAY, NOW).title, 'Wick & Wax');
});

test('every text colour holds 4.5:1 on its surface in both themes; the lab card’s two colours hold white text, stand 20+ in CIE Lab from the cards that demand it and are the farthest left from every other card (13.5+) and its emoji is on no other card - drop #94 on 2026-12-17; 44px targets; motion only when asked for; no gradients', () => {
  const css = read('public/app.css');
  const tokens = (block) => Object.fromEntries([...block.matchAll(/--([a-z0-9-]+):\s*(#[0-9a-f]{6})/gi)].map((m) => [m[1], m[2].toLowerCase()]));
  const light = tokens(css.slice(css.indexOf(':root {'), css.indexOf('@media (prefers-color-scheme: dark)')));
  const darkBlock = css.slice(css.indexOf(':root[data-theme="dark"]'));
  const dark = tokens(darkBlock.slice(0, darkBlock.indexOf('}')));
  assert.deepStrictEqual(tokens(css.slice(css.indexOf('@media (prefers-color-scheme: dark)'), css.indexOf(':root[data-theme="dark"]'))), dark, 'both dark blocks agree');
  assert.deepStrictEqual([light.bg, dark.bg, light.accent, dark.accent], ['#ffffff', '#000000', '#7a008c', '#e8a8f5']);
  for (const [name, t] of [['light', light], ['dark', dark]]) {
    const ok = (fg, bg, min) => assert.ok(ratio(t[fg], t[bg]) >= (min || 4.5), `${name} ${fg} on ${bg}: ${ratio(t[fg], t[bg]).toFixed(2)}`);
    for (const fg of ['text', 'muted', 'link']) for (const bg of ['bg', 'card2', 'sheet']) ok(fg, bg);
    ok('accent-ink', 'accent'); ok('link', 'accent-bg'); ok('text', 'accent-bg'); ok('bg', 'text'); ok('accent', 'bg'); ok('accent', 'sheet');
    // The answer's colour is text (the big word) on the page, and a chip in the log.
    for (const k of ['good', 'warn', 'bad']) { ok(k, `${k}-bg`); ok(k, 'bg'); ok(k, 'sheet'); }
    ok('brand', 'bg', 3); ok('line2', 'bg', 1.3);
  }
  const LAB = require('../../../lab');
  const lab = LAB.get('returnable');
  assert.ok(lab, 'Returnable is in lab.js');
  assert.deepStrictEqual([lab.dropped, lab.status, lab.onAsk, LAB.APPS.indexOf(lab) + 1], ['2026-12-17', 'testing', undefined, 94]);
  assert.deepStrictEqual([lab.color, lab.color2, light.brand], ['#7a008c', '#c04e68', '#7a008c']);
  assert.ok(ratio('#ffffff', lab.color) >= 4.5 && ratio('#ffffff', lab.color2) >= 4.5, 'the lab card colours hold white text');
  // 20+ from each card whose own test demands 20 of every other card, and
  // 13.5+ from every other card that existed when Returnable dropped: the
  // rule's 14 can no longer be met, so these are the farthest there were.
  // A later card answers for its own distance.
  const STRICT = ['snug', 'ladle', 'spotted', 'reset', 'trek', 'stars', 'punch', 'arrivals', 'baste', 'doorbuster'];
  const mineAt = LAB.APPS.indexOf(lab);
  const VS = String.fromCharCode(0xFE0F);
  LAB.APPS.forEach((a, i) => {
    if (a.slug === 'returnable') return;
    assert.notStrictEqual(a.emoji.split(VS).join(''), lab.emoji.split(VS).join(''), `${a.slug} has the same emoji`);
    if (i > mineAt) return;
    const min = STRICT.includes(a.slug) ? 20 : 13.5;
    for (const c of [a.color, a.color2]) for (const mine of [lab.color, lab.color2]) assert.ok(labDist(mine, c) >= min, `${mine} is ${labDist(mine, c).toFixed(1)} from ${a.slug}'s ${c}`);
  });
  // What the comment in lab.js says was measured.
  assert.ok([LAB.get('insidejoke').color, LAB.get('insidejoke').color2].some((c) => labDist(lab.color, c).toFixed(3) === '13.996'));
  assert.ok([LAB.get('kindly').color, LAB.get('kindly').color2].some((c) => labDist(lab.color2, c).toFixed(2) === '13.75'));
  assert.deepStrictEqual([ratio('#ffffff', lab.color).toFixed(2), ratio('#ffffff', lab.color2).toFixed(2)], ['9.52', '4.63']);
  assert.strictEqual(lab.features.length, 4);
  assert.ok(read('public/icon.svg').includes(lab.color));
  // Targets.
  assert.match(css, /\.btn \{[^}]*min-height: 48px/); assert.match(css, /\.btn\.small \{[^}]*min-height: 44px/);
  assert.match(css, /\.tabbar button \{[^}]*min-height: 48px/); assert.match(css, /\.input \{[^}]*min-height: 48px/);
  assert.match(css, /\.link-btn \{[^}]*min-height: 44px/); assert.match(css, /\.pick span \{[^}]*min-height: 48px/);
  assert.match(css, /\.check \{[^}]*min-height: 48px/);
  assert.match(css, /body \{[^}]*overflow-x: hidden/);
  // Motion: every animation and transition sits inside the no-preference block.
  const start = css.indexOf('@media (prefers-reduced-motion: no-preference)');
  const end = css.indexOf('@media print');
  assert.ok(start > 0 && end > start);
  const outside = css.slice(0, start) + css.slice(end);
  assert.ok(!/\b(animation|transition)\s*:/.test(outside) && !/@keyframes/.test(outside), 'motion outside the no-preference block');
  assert.ok(!/gradient\(/.test(css) && !/@import|url\(/.test(css), 'no gradients, nothing fetched');
  assert.ok(!/font-family:/.test(css), 'system fonts only');
  // Nothing left over from the app this one's scaffold came from.
  for (const f of ['public/app.css', 'public/app.js', 'public/index.html', 'public/returnable-core.js', 'public/demo.js', 'public/manifest.webmanifest', 'public/icon.svg', 'server.js', 'lib/lists.js', 'lib/store.js', 'package.json']) assert.ok(!/\bodo\b|mileage|odometer|tenths|florist|accountant|402c5c|X-Odo|\.mrow|\.months/i.test(read(f)), `${f} still talks about the app it was built from`);
});

test('the page’s promises: no inline script, handler or style attribute anywhere; every script and style is this app’s own and relative; the verify banner is wired; the link’s key travels in a header and leaves the address bar; there is nowhere to type a customer or an item; every button the page draws has a handler, every form a reader, and every action it sends has a rule', () => {
  const html = read('public/index.html');
  assert.ok(!/<script(?![^>]*\bsrc=)/i.test(html), 'an inline script');
  assert.ok(!/\son[a-z]+\s*=/i.test(html) && !/\sstyle\s*=/i.test(html) && !/<style/i.test(html));
  const srcs = [...html.matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]);
  assert.deepStrictEqual(srcs, ['returnable-core.js', 'demo.js', 'verify-banner.js', 'app.js']);
  assert.ok(html.includes('<script src="verify-banner.js" data-mount="api/auth" defer></script>'));
  for (const m of html.replace(/<!-- lab:og[\s\S]*?\/lab:og -->/, '').matchAll(/(?:href|src)="([^"]+)"/g)) assert.ok(!/^(https?:)?\/\//.test(m[1]) && !m[1].startsWith('/'), `${m[1]} is not relative`);
  for (const f of [...srcs, 'app.css', 'icon.svg', 'manifest.webmanifest']) assert.ok(fs.existsSync(path.join(ROOT, 'public', f)), `${f} does not exist`);
  const js = read('public/app.js');
  assert.ok(!/style\s*=|\.style\.|setAttribute\('style|\son[a-z]+=|<script/i.test(js), 'the page writes a style or a handler');
  assert.ok(!/geolocation|getUserMedia|Notification|navigator\.contacts|eval\(|new Function|MediaRecorder|document\.cookie/.test(js));
  assert.ok(js.includes("const BASE = location.pathname.replace(/[^/]*$/, '');") && js.includes('fetch(BASE + url'));
  assert.ok(!/fetch\(['"]\//.test(js), 'a URL that is not relative to BASE');
  assert.ok(js.includes("headers['X-Returnable-Link'] = state.share.key"));
  assert.ok(js.indexOf("history.replaceState(null, '', location.pathname + location.search);") < js.indexOf('await takeLink(link);'));
  assert.ok(!/api\/l\/[^`'"]*\.key/.test(js), 'the key is never put in a URL the server sees');
  // Everything drawn from the shop is escaped.
  for (const raw of ['>${state.doc.title}<', '${state.doc.title} ·', '${a.say}', '${o.long}', '${g.name}<', '${w.label}<', '${e.message}<', '${p.holFrom}"', '${Core.policyText(state.doc)}<']) assert.ok(!js.includes(raw), `${raw} is drawn unescaped`);
  // The only things to type: the shop's name, a number of days, three dates and an amount.
  const inputs = [...js.matchAll(/<(?:input|select|textarea)[^>]*name="([a-zA-Z]+)"/g)].map((m) => m[1]).concat([...js.matchAll(/sel\('([a-zA-Z]+)'/g)].map((m) => m[1]));
  assert.deepStrictEqual([...new Set(inputs)].sort(), ['bought', 'cents', 'days', 'gift', 'holFrom', 'holUntil', 'noReceipt', 'opened', 'receipt', 'sale', 'title']);
  assert.ok(js.includes("const ck = (name, label) => `<label class=\"check\"><input type=\"checkbox\" name=\"${name}\""));
  assert.ok(!/textarea/.test(js));
  // An answer that arrives after the page moved on (the example opened) is dropped.
  assert.strictEqual((js.match(/if \(state\.share !== sh\) return/g) || []).length, 4);
  // Every data-act the page writes has a handler, and every handler is used.
  const acts = new Set([...(html + js).matchAll(/data-act="([a-z-]+)"/g)].map((m) => m[1]));
  const block = js.slice(js.indexOf('const acts = {'), js.indexOf("document.addEventListener('click'"));
  const handled = new Set([...block.matchAll(/^ {4}(?:async )?'?([a-z-]+)'?\(/gm)].map((m) => m[1]));
  assert.ok(acts.size >= 20, String(acts.size));
  for (const a of acts) assert.ok(handled.has(a), `nothing handles data-act="${a}"`);
  for (const a of handled) assert.ok(acts.has(a), `a handler nothing calls: ${a}`);
  const forms = new Set([...js.matchAll(/data-form="([a-z]+)"/g)].map((m) => m[1]));
  assert.deepStrictEqual([...forms].sort(), ['check', 'log', 'policy']);
  assert.ok(js.includes('const forms = { policy: submitPolicy, log: submitLog, check() {} };'));
  // Every action the page sends is one the door knows - and it sends them all.
  const core = read('public/returnable-core.js');
  const sent = new Set([...js.matchAll(/\{ t: '([a-z]+)'/g)].map((m) => m[1]));
  assert.deepStrictEqual([...sent].sort(), ['clear', 'log', 'policy', 'unlog']);
  for (const t of sent) assert.ok(core.includes(`a.t === '${t}'`), `no rule for ${t}`);
  assert.strictEqual((core.match(/a\.t === '[a-z]+'/g) || []).length, sent.size, 'a rule the page never uses');
  const tabs = [...html.matchAll(/data-act="tab" data-tab="([a-z]+)"/g)].map((m) => m[1]);
  assert.deepStrictEqual(tabs, ['check', 'log', 'policy', 'check', 'log', 'policy']);
  assert.ok(js.includes("state.tab === 'log' ? logPage(p) : state.tab === 'policy' ? policyPage(p) : checkPage(p)"));
  // Every class the page writes for this app exists in the stylesheet.
  const css = read('public/app.css');
  for (const c of ['answer', 'o-full', 'o-credit', 'o-no', 'o-wait', 'what', 'how', 'why', 'sayit', 'logit', 'tally', 'fs', 'pick', 'picks', 'till', 'far', 'chip', 'linkbox', 'pre', 'ribbon', 'steps', 'hero', 'lede', 'empty', 'check', 'two', 'field', 'input', 'sheet', 'toast', 'tabbar', 'topnav', 'section-title', 'g-head', 'btn-row', 'danger', 'ghost', 'block', 'close', 'err', 'tag', 'num', 'mt8', 'mt16', 'mt24', 'mb0', 'mb16', 'first', 'item', 'grow', 'list', 'small', 'muted', 'card', 'quietline', 'link-btn', 'logrow']) assert.ok(new RegExp(`\\.${c}[ .{:,\\[>+]`).test(css), `.${c} has no style`);
  assert.ok(js.includes('<fieldset class="fs"><legend>What do they have?</legend>') && js.includes('aria-live="polite"'));
  assert.ok(js.includes("document.visibilityState === 'visible' && !sheetOpen()) refresh(true); }, 20000);"));
  const man = JSON.parse(read('public/manifest.webmanifest'));
  assert.deepStrictEqual([man.start_url, man.name], ['./', 'Returnable']);
});

test('the copy and the switches: no model is called and none is claimed; the page says what is kept, that it applies the shop’s own rules and is not legal advice, and that a link lets its holder change the policy; the memory switch is refused on Cloud Run; the notes carry no address or session link', () => {
  const pkg = JSON.parse(read('package.json'));
  assert.deepStrictEqual(Object.keys(pkg.dependencies).sort(), ['@google-cloud/firestore', '@simplewebauthn/server', 'express']);
  assert.ok(pkg.scripts.test.includes('REQUIRE_VERIFIED_FOR_FREE_AI=0') && pkg.scripts.test.includes('RETURNABLE_MEMORY=1'));
  const server = read('server.js');
  assert.ok(!/anthropic|claude|openai|messages\.create|FAKE_AI/i.test(server.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '')), 'the server has no model client');
  assert.ok(!/requireBudget|recordUsage/.test(server));
  const page = read('public/app.js') + read('public/index.html');
  assert.ok(page.includes('Free, no sign-in, no AI.') && page.includes('No email, no account, no AI.'));
  assert.ok(!/\bAI-powered|smart suggestions|we use AI|powered by|legally compliant|guaranteed|your rights are/i.test(page));
  assert.ok(page.includes('It applies the rules you set; it does not know the law where you trade, which may give customers more - above all for faulty goods.'));
  assert.ok(page.includes('It is not legal advice and it does not know consumer law where you trade.'));
  assert.ok(page.includes('Faulty goods are usually covered by law whatever a shop’s policy says.'));
  assert.ok(page.includes('Anyone with it can read the policy and the log - and change them'));
  assert.ok(page.includes('Nothing about the customer or the item - there is nowhere to type it.'));
  assert.ok(page.includes('deleted 400 days after it was last changed') && page.includes('Until you put it on a link, all of it stays on this phone.'));
  assert.strictEqual(C.LIMITS.keepDays, 400);
  const store = read('lib/store.js');
  assert.ok(store.includes("if (MEMORY && process.env.K_SERVICE)") && store.includes("process.env.RETURNABLE_COLLECTION_PREFIX"));
  const md = read('CLAUDE.md');
  for (const need of ['No model', '400 days', 'X-Returnable-Link', 'Not built, on purpose', 'not legal advice', 'business', 'most restrictive', 'Takeback']) assert.ok(md.includes(need), `CLAUDE.md does not mention ${need}`);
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
  call.ip = ip;
  return call;
}
// The server stands on the evening of Thursday, December 17, 2026.
let tick = 0;
clock.now = () => NOW + (++tick);
const GONE = 'This shop isn’t here any more. It may have been deleted, or the link was switched off.';
const H = 'X-Returnable-Link';
const LIST = (over) => ({ title: 'Fern & Fable', ready: true, ...HOLIDAY, log: { [EID(1)]: ENTRY, [EID(2)]: { d: '2026-12-12', out: 'no', why: ['late'], cents: 0 } }, ...(over || {}) });
/** A phone puts its shop on a link; `open` is any device that holds the link. */
async function share(over, c) {
  c = c || client();
  const r = await c('POST', '/api/lists', LIST(over));
  assert.strictEqual(r.status, 200, r.text);
  const sw = { id: r.data.id, key: r.data.key, g: r.data.g };
  sw.open = (phone) => {
    const p = phone || client();
    const h = { [H]: sw.key };
    return { c: p, get: (q) => p('GET', `/api/l/${sw.id}${q || ''}`, undefined, h), act: (action) => p('POST', `/api/l/${sw.id}/act`, { action }, h), del: () => p('DELETE', `/api/l/${sw.id}`, undefined, h) };
  };
  return sw;
}
const DOC_KEYS = ['createdAt', 'days', 'gift', 'holFrom', 'holUntil', 'id', 'log', 'noReceipt', 'opened', 'ready', 'sale', 'share', 'title', 'updatedAt', 'v'];

test('signed out: the page, its headers and the health check answer; nothing needs an account; an unknown API path is a JSON 404', async () => {
  const c = client();
  const page = await c('GET', '/');
  assert.strictEqual(page.status, 200);
  assert.ok(page.text.includes('<title>Returnable'));
  assert.strictEqual(page.headers.get('content-security-policy'), "script-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'self' https://strongtechnicalconsulting.com https://www.strongtechnicalconsulting.com");
  assert.strictEqual(page.headers.get('x-content-type-options'), 'nosniff');
  assert.strictEqual(page.headers.get('referrer-policy'), 'no-referrer');
  assert.strictEqual(page.headers.get('x-powered-by'), null);
  for (const f of ['app.js', 'app.css', 'returnable-core.js', 'demo.js', 'verify-banner.js', 'icon.svg', 'manifest.webmanifest']) assert.strictEqual((await c('GET', `/${f}`)).status, 200, f);
  assert.deepStrictEqual((await c('GET', '/api/health')).data, { ok: true, store: 'memory' });
  assert.strictEqual((await c('GET', '/api/auth/me')).data.signedIn, false);
  const nf = await c('GET', '/api/nope');
  assert.deepStrictEqual([nf.status, nf.data.error], [404, 'Not found.']);
  assert.strictEqual((await c('GET', '/anything')).status, 200);
});

test('writes come from this page: another site’s request is a 403, a form post a 415 - before anything is read or stored', async () => {
  const c = client();
  const before = store._dump();
  const cross = await c('POST', '/api/lists', LIST(), { 'Sec-Fetch-Site': 'cross-site' });
  assert.deepStrictEqual([cross.status, cross.data.error], [403, 'That came from another site.']);
  assert.strictEqual((await c('POST', '/api/lists', LIST(), { 'Sec-Fetch-Site': 'same-site' })).status, 403);
  assert.strictEqual((await c('POST', '/api/lists', LIST(), { Origin: 'https://evil.example' })).status, 403);
  assert.strictEqual((await c('POST', '/api/lists', 'title=x', { 'Content-Type': 'application/x-www-form-urlencoded' })).status, 415);
  assert.strictEqual((await c('POST', '/api/lists', '{}', { 'Content-Type': 'text/plain' })).status, 415);
  assert.strictEqual(store._dump(), before, 'nothing was stored');
  assert.strictEqual((await c('POST', '/api/lists', LIST(), { 'Sec-Fetch-Site': 'same-origin', Origin: base.replace(/\/returnable$/, '') })).status, 200);
  const sw = await share();
  assert.strictEqual((await client()('DELETE', `/api/l/${sw.id}`, undefined, { [H]: sw.key, 'Sec-Fetch-Site': 'cross-site' })).status, 403);
  assert.strictEqual((await sw.open().get()).status, 200);
});

test('putting a shop on a link: no account; the phone sends what it holds and is answered once with the id and key; what is stored is the cleaned shop and nothing else that was posted; a full log fits in one request', async () => {
  const c = client();
  const r = await c('POST', '/api/lists', { ...LIST(), share: 'A'.repeat(22), v: 50, id: 'mine', createdAt: 'x', host: { name: 'x' }, log: { [EID(1)]: { ...ENTRY, customer: 'A. Person', item: 'Candle' } } });
  assert.strictEqual(r.status, 200, r.text);
  assert.ok(C.isListId(r.data.id) && C.isKey(r.data.key) && r.data.key !== 'A'.repeat(22));
  assert.strictEqual(r.headers.get('cache-control'), 'no-store');
  assert.strictEqual(r.headers.get('x-robots-tag'), 'noindex, nofollow');
  assert.deepStrictEqual(Object.keys(r.data.g).sort(), ['days', 'gift', 'holFrom', 'holUntil', 'id', 'log', 'noReceipt', 'opened', 'ready', 'sale', 't', 'title']);
  const doc = await store.get('lists', r.data.id);
  assert.deepStrictEqual(Object.keys(doc).sort(), DOC_KEYS);
  assert.deepStrictEqual(Object.keys(doc.log[EID(1)]).sort(), ['at', 'cents', 'd', 'out', 'why']);
  assert.strictEqual(r.set.length, 0, 'no cookie is set: the link is the only key');
  const e = await client()('POST', '/api/lists', {});
  assert.deepStrictEqual([e.status, e.data.g.title, e.data.g.ready, e.data.g.days, Object.keys(e.data.g.log).length], [200, 'Our shop', false, 30, 0]);
  const demo = await client()('POST', '/api/lists', C.view(D.make(TODAY)));
  assert.deepStrictEqual([demo.status, Object.keys(demo.data.g.log).length], [200, Object.keys(D.make(TODAY).log).length]);
  const full = {}; for (let i = 0; i < 1500; i++) full[EID(i)] = { d: '2026-06-01', out: 'credit', why: ['holiday', 'gift', 'opened', 'sale'], cents: 123456 };
  const max = await client()('POST', '/api/lists', { log: full });
  assert.deepStrictEqual([max.status, Object.keys(max.data.g.log).length], [200, 1500]);
  const bad = await client()('POST', '/api/lists', LIST({ title: `mail me ${['x', 'example.com'].join(AT)}` }));
  assert.deepStrictEqual([bad.status, /email/.test(bad.data.error)], [400, true]);
  assert.strictEqual((await client()('POST', '/api/lists', LIST({ days: 30.5 }))).status, 400);
  assert.strictEqual((await client()('POST', '/api/lists', LIST({ noReceipt: 'full' }))).status, 400);
});

test('two tills, one shop: the second opens the link, both log answers, each sees the other’s on its next read; a policy changed on one is the policy on both; "since" answers "same" when nothing moved; "today" is the server’s day', async () => {
  const sw = await share();
  const a = sw.open(), b = sw.open();
  const first = await b.get();
  assert.deepStrictEqual([first.status, Object.keys(first.data.g.log).length, first.data.g.t], [200, 2, '1']);
  assert.deepStrictEqual((await b.get('?since=1')).data, { same: true, t: '1' });
  const add = await b.act({ t: 'log', id: EID(3), entry: { d: TODAY, out: 'full', why: ['holiday'], cents: 1850 } });
  assert.deepStrictEqual([add.status, add.data.g.log[EID(3)].cents, add.data.g.t], [200, 1850, '2']);
  const pol = await a.act({ t: 'policy', policy: { ...HOLIDAY, days: 14, opened: 'no' }, title: 'Fern & Fable' });
  assert.deepStrictEqual([pol.data.g.days, pol.data.g.opened, pol.data.g.t], [14, 'no', '3']);
  const seen = await b.get('?since=2');
  assert.deepStrictEqual([Object.keys(seen.data.g.log).length, seen.data.g.days, seen.data.g.t], [3, 14, '3']);
  // The second till now gives the first till's answer.
  assert.strictEqual(C.decide(seen.data.g, facts({ opened: true }), TODAY).out, 'no');
  // The same taps again change nothing and the version stays.
  assert.strictEqual((await b.act({ t: 'log', id: EID(3), entry: ENTRY })).data.g.t, '3');
  assert.strictEqual((await a.act({ t: 'policy', policy: { ...HOLIDAY, days: 14, opened: 'no' } })).data.g.t, '3');
  assert.strictEqual((await b.act({ t: 'unlog', id: EID(2) })).data.g.log[EID(2)], undefined);
  const p = C.plan((await a.get()).data.g, TODAY);
  assert.deepStrictEqual([p.count, p.all.map((t) => t.cents)], [2, [1850, 2499, 0]]);
  // An answer dated after the server's tomorrow is refused, whatever the till's clock says.
  const future = await a.act({ t: 'log', id: EID(9), entry: { ...ENTRY, d: '2026-12-19' } });
  assert.deepStrictEqual([future.status, future.data.error], [400, 'A decision is logged on the day it is made.']);
  assert.strictEqual((await a.act({ t: 'log', id: EID(9), entry: { ...ENTRY, d: '2026-12-18' } })).status, 200, 'tomorrow is allowed: a till may be a time zone ahead');
  assert.deepStrictEqual(Object.keys((await a.act({ t: 'clear' })).data.g.log), []);
  assert.strictEqual((await a.act({ t: 'nope' })).status, 400);
  assert.strictEqual((await a.act(undefined)).status, 400);
});

test('many taps at once: twenty tills each log an answer at the same moment and all twenty are in the log; the same answer sent twenty times is in once', async () => {
  const sw = await share();
  const adds = await Promise.all(Array.from({ length: 20 }, (_, i) => sw.open().act({ t: 'log', id: EID(100 + i), entry: ENTRY })));
  assert.ok(adds.every((r) => r.status === 200), adds.map((r) => r.status).join());
  const g = (await sw.open().get()).data.g;
  assert.deepStrictEqual([Object.keys(g.log).length, g.t], [22, '21']);
  const same = await Promise.all(Array.from({ length: 20 }, () => sw.open().act({ t: 'log', id: EID(500), entry: ENTRY })));
  assert.ok(same.every((r) => r.status === 200));
  const g2 = (await sw.open().get()).data.g;
  assert.deepStrictEqual([Object.keys(g2.log).length, g2.t], [23, '22'], 'one write, not twenty');
  // Without the queue the same adds lose rows - the queue is what keeps them.
  const lid = G.newListId();
  await store.set('lists', lid, { log: {}, v: 1 });
  await Promise.all([1, 2, 3].map((i) => store._unsafeUpdate('lists', lid, (cur) => ({ ...cur, log: { ...cur.log, [EID(i)]: 1 } }))));
  assert.ok(Object.keys((await store.get('lists', lid)).log).length < 3);
});

test('the same 404, word for word, for an id that never was, a malformed one, a wrong key, no key and a shop that was deleted - on every route', async () => {
  const sw = await share();
  const other = await share();
  const c = client();
  const tries = [
    ['GET', `/api/l/${G.newListId()}`, { [H]: sw.key }],
    ['GET', '/api/l/short', { [H]: sw.key }],
    ['GET', `/api/l/${sw.id}`, { [H]: other.key }],
    ['GET', `/api/l/${sw.id}`, {}],
    ['GET', `/api/l/${sw.id}`, { [H]: 'x' }],
    ['GET', `/api/l/${sw.id}?key=${sw.key}`, {}], // the key in the address opens nothing
    ['POST', `/api/l/${sw.id}/act`, { [H]: other.key }],
    ['DELETE', `/api/l/${sw.id}`, { [H]: other.key }],
    ['DELETE', `/api/l/${G.newListId()}`, { [H]: sw.key }],
  ];
  for (const [m, p, h] of tries) {
    const r = await c(m, p, m === 'POST' ? { action: { t: 'clear' } } : undefined, h);
    assert.deepStrictEqual([r.status, r.data], [404, { error: GONE, code: 'gone' }], `${m} ${p}`);
  }
  assert.strictEqual(Object.keys((await sw.open().get()).data.g.log).length, 2, 'nothing was changed by any of it');
  const a = sw.open(), b = sw.open();
  assert.deepStrictEqual((await a.del()).data, { ok: true });
  assert.deepStrictEqual((await b.get()).data, { error: GONE, code: 'gone' });
  assert.deepStrictEqual((await b.act({ t: 'clear' })).data, { error: GONE, code: 'gone' });
  assert.strictEqual(await store.get('lists', sw.id), null);
  assert.strictEqual((await other.open().get()).status, 200);
});

test('a shop on a link is deleted by the read that finds it 400 days after its last change, and a change starts the 400 days again', async () => {
  const sw = await share();
  const p = sw.open();
  const real = clock.now;
  try {
    clock.now = () => NOW + 399 * DAY;
    assert.strictEqual((await p.get()).status, 200);
    assert.strictEqual((await p.act({ t: 'clear' })).status, 200);
    clock.now = () => NOW + 798 * DAY;
    assert.strictEqual((await p.get()).status, 200, 'kept: it changed on day 399');
    clock.now = () => NOW + 800 * DAY;
    assert.deepStrictEqual((await p.get()).data, { error: GONE, code: 'gone' });
    assert.strictEqual(await store.get('lists', sw.id), null, 'and it is really gone');
  } finally { clock.now = real; }
});

test('the limiters: ten shared shops an hour from one address; thirty distinct wrong ids or keys and an address waits, even with the right one - while the same dead link asked for again and again is not guessing', async () => {
  const c = client('203.0.113.9');
  for (let i = 0; i < LIMITS.listsPerIp; i++) assert.strictEqual((await c('POST', '/api/lists', {})).status, 200);
  const over = await c('POST', '/api/lists', {});
  assert.deepStrictEqual([over.status, /10 shared lists/.test(over.data.error)], [429, true]);
  assert.strictEqual((await client('203.0.113.10')('POST', '/api/lists', {})).status, 200, 'another address is not held up');
  const sw = await share();
  const dead = G.newListId();
  const patient = client('203.0.113.20');
  for (let i = 0; i < 40; i++) assert.strictEqual((await patient('GET', `/api/l/${dead}`, undefined, { [H]: sw.key })).status, 404);
  assert.strictEqual((await patient('GET', `/api/l/${sw.id}`, undefined, { [H]: sw.key })).status, 200);
  const guesser = client('203.0.113.30');
  for (let i = 0; i < LIMITS.missesPerIp; i++) assert.strictEqual((await guesser('GET', `/api/l/${G.newListId()}`, undefined, { [H]: sw.key })).status, 404);
  const held = await guesser('GET', `/api/l/${sw.id}`, undefined, { [H]: sw.key });
  assert.deepStrictEqual([held.status, /Too many wrong links/.test(held.data.error)], [429, true]);
  const keys = client('203.0.113.40');
  for (let i = 0; i < LIMITS.missesPerIp; i++) assert.strictEqual((await keys('GET', `/api/l/${sw.id}`, undefined, { [H]: G.newKey() })).status, 404);
  assert.strictEqual((await keys('GET', `/api/l/${sw.id}`, undefined, { [H]: sw.key })).status, 429);
  assert.deepStrictEqual([LIMITS.writesPerIp, LIMITS.writesPerList], [600, 400]);
});

test('hostile input: a huge body is a 413, broken JSON a 400, markup and addresses never get in, ids that look like object keys do nothing, and nothing the server did not mean to say is said', async () => {
  const sw = await share();
  const p = sw.open();
  const big = await p.c('POST', `/api/l/${sw.id}/act`, JSON.stringify({ action: { t: 'policy', policy: HOLIDAY, title: 'x'.repeat(600000) } }), { [H]: sw.key });
  assert.deepStrictEqual([big.status, big.data.error], [413, 'That is too much to send at once.']);
  const broken = await p.c('POST', `/api/l/${sw.id}/act`, '{"action": ', { [H]: sw.key });
  assert.deepStrictEqual([broken.status, broken.data.error], [400, 'That request could not be read.']);
  for (const text of ['<script>alert(1)</script>', `me${AT}example.com`, 'http://x.example/y', PHONE, `${RLO}<b>`]) {
    const r = await p.act({ t: 'policy', policy: HOLIDAY, title: text });
    assert.strictEqual(r.status, 400, text);
    assert.ok(!r.text.includes('<script>'));
    // There is no text field in a logged answer for it to hide in.
    const e = await p.act({ t: 'log', id: EID(9), entry: { ...ENTRY, why: [text] } });
    assert.strictEqual(e.status, 400);
    const o = await p.act({ t: 'log', id: EID(9), entry: { ...ENTRY, out: text } });
    assert.strictEqual(o.status, 400);
  }
  for (const id of ['__proto__', 'constructor', 'log', 'title', `${EID(1)}.cents`, '', null, 5, { a: 1 }]) {
    assert.strictEqual((await p.act({ t: 'log', id, entry: ENTRY })).status, 400);
    assert.strictEqual((await p.act({ t: 'unlog', id })).status, 200);
  }
  for (const days of [-5, 1e9, 'many', null, 1.5, { a: 1 }, [10]]) assert.strictEqual((await p.act({ t: 'policy', policy: { ...HOLIDAY, days } })).status, 400, String(days));
  for (const cents of [-1, 1e9, '70', 72.5, null]) assert.strictEqual((await p.act({ t: 'log', id: EID(9), entry: { ...ENTRY, cents } })).status, 400, String(cents));
  const g = (await p.get()).data.g;
  assert.deepStrictEqual([Object.keys(g.log).sort(), g.days, g.title, g.t], [[EID(1), EID(2)], 30, 'Fern & Fable', '1']);
  assert.strictEqual(({}).polluted, undefined);
  const real = store.transactKeys;
  store.transactKeys = async () => { throw new Error('secret detail at /srv/app'); };
  const quiet = console.error; console.error = () => {};
  try {
    const r = await p.act({ t: 'clear' });
    assert.deepStrictEqual([r.status, r.data], [500, { error: 'Could not save that.' }]);
  } finally { store.transactKeys = real; console.error = quiet; }
});

test('the shared account is mounted like every lab app’s - and nothing in Returnable asks for it or spends from it', async () => {
  const c = client();
  const r = await c('POST', '/api/auth/register', { email: ['wren', 'example.com'].join(AT), password: 'a long enough password' });
  assert.strictEqual(r.status, 200, r.text);
  assert.strictEqual((await c('GET', '/api/auth/me')).data.signedIn, true);
  const sw = await share(undefined, c);
  assert.strictEqual((await c('GET', `/api/l/${sw.id}`)).status, 404, 'being signed in opens nothing');
  assert.strictEqual((await sw.open().get()).status, 200);
  assert.ok(identityStore);
});

test('what the store holds: shops on a link and nothing else - a name, the rules, the logged answers and the link key; no customer, no item, no address, no account id, no cookie', async () => {
  const c = client();
  await c('POST', '/api/auth/register', { email: ['ivo', 'example.com'].join(AT), password: 'a long enough password' });
  const sw = await share(undefined, c);
  await sw.open(c).act({ t: 'log', id: EID(3), entry: { ...ENTRY, customer: 'Ivo', item: 'Scarf' } });
  const all = JSON.parse(store._dump());
  assert.deepStrictEqual(all.map((x) => x[0]), ['lists']);
  const dump = store._dump();
  assert.ok(!dump.includes('example.com') && !dump.includes(c.ip), 'no address of either kind');
  assert.ok(!/"customer"|"item"|"name"|"note"|"ip"|"ua"|Scarf/.test(dump));
  const doc = await store.get('lists', sw.id);
  assert.deepStrictEqual(Object.keys(doc).sort(), DOC_KEYS);
  assert.deepStrictEqual([doc.share, doc.v], [sw.key, 2]);
});

/* ---------------- run ---------------- */

(async () => {
  const hostApp = express();
  hostApp.set('trust proxy', 1);
  hostApp.disable('x-powered-by');
  hostApp.use('/returnable', app);
  const server = http.createServer(hostApp).listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/returnable`;
  let failed = 0;
  for (const t of tests) {
    try { await t.fn(); console.log(`  ok  ${t.name}`); } catch (err) { failed++; console.log(`  FAIL ${t.name}\n       ${err.stack.split('\n').slice(0, 8).join('\n       ')}`); }
  }
  server.close();
  console.log(`\n${tests.length - failed}/${tests.length} passed`);
  process.exit(failed ? 1 : 0);
})();
