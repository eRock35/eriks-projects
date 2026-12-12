// The rules first (text, ids and the link, the songbook, the parts and the
// starting note, the door, what each side is shown, where things stand,
// the words, the example, the storage module), then the look, the page's
// promises and the copy, then end to end against the memory store:
//   CAROL_MEMORY=1 node test/run.js   (or `npm test`)
//
// The HTTP half drives the real Express app mounted under /carol, the way
// the lab mounts it, so the key cookie's path, the parser and the limiters
// run as deployed. The server's clock is stood on one evening
// (`clock.now`). Every name here is made up; phone numbers are built from
// pieces so no file carries one.

const assert = require('assert');
const fs = require('fs');
const http = require('http');
const path = require('path');
const { spawnSync } = require('child_process');
const express = require('express');

if (process.env.CAROL_MEMORY !== '1') {
  console.error('run with CAROL_MEMORY=1');
  process.exit(1);
}

const { app, store, identityStore, clock, LIMITS } = require('../server');
const C = require('../public/carol-core');
const D = require('../public/demo');
const S = require('../public/carol-store');
const G = require('../lib/sings');
const QR = require('../public/qr');

const ROOT = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const tests = [];
const test = (name, fn) => tests.push({ name, fn });
const AT = String.fromCharCode(64);
const ch = (n) => String.fromCharCode(n);
const RLO = ch(0x202E), ZW = ch(0x200B), FW_AT = ch(0xFF20);
const PHONE = ['555', '201', '3344'].join(' ');
const SONGS = require('../public/songs');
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

/* A sing built by hand for the rules: Nora's, for Saturday December 19. */
const NOW = Date.parse('2026-12-12T19:00:00Z');
const TODAY = '2026-12-12';
const SID = (n) => `s${String(n).padStart(16, '0')}`;
const IID = (n) => `i${String(n).padStart(8, '0')}`;
const NORA = SID(1), TOMAS = SID(2), MEI = SID(3);
let seq = 0;
function ctx(over) { seq++; return { now: NOW + seq, role: 'host', me: NORA, ids: [SID(100 + seq), IID(100 + seq)], keys: [`k${String(seq).padStart(21, '0')}`], th: `th${seq}`, ...(over || {}) }; }
const blank = (over) => ({ id: 'AAAAbbbbCCCCdddd', title: 'Birch Lane carol walk', when: '2026-12-19', phase: 'plan', v: 1, share: 'S'.repeat(22), host: { name: 'Nora', sid: NORA, keyHash: 'H', owner: 'O' }, singers: { [NORA]: { name: 'Nora', at: NOW } }, set: C.starterSet('known', [1, 2, 3, 4, 5, 6, 7, 8].map(IID)), sung: {}, updatedAt: new Date(NOW).toISOString(), ...(over || {}) });
const act = (doc, a, over) => C.patch(doc, C.act(doc, a, ctx(over)));
const as = (sid) => ({ role: 'guest', me: sid });
const itemOf = (doc, song) => C.setOf(doc).find((it) => it.s === song).id;
const order = (doc) => C.setOf(doc).map((it) => it.s);

/** Nora's sing with Tomas and Mei signed in from the link. */
function three() {
  let d = blank();
  d = act(d, { t: 'join', name: 'Tomas' }, { role: 'guest', me: '', ids: [TOMAS, IID(90)] });
  d = act(d, { t: 'join', name: 'Mei' }, { role: 'guest', me: '', ids: [MEI, IID(91)] });
  return d;
}
const singing = () => act(three(), { t: 'phase', to: 'live' });

test('text: cleaned to one line and a length; an email address, a link, a phone number and markup are refused with a reason, never quietly changed; a name is letters', () => {
  assert.strictEqual(C.line('  Birch   Lane \n walk ', 60), 'Birch Lane walk');
  assert.strictEqual(C.line(`a${ZW}b${RLO}c`, 60), 'abc');
  assert.strictEqual(C.line('x'.repeat(100), 10).length, 10);
  assert.strictEqual(C.line('<b>bold</b> <script>x', 60), 'bold x');
  assert.strictEqual(C.line(7, 5), '7'); assert.strictEqual(C.line({}, 5), ''); assert.strictEqual(C.line(['a'], 5), '');
  assert.match(C.refuse(`write to pip${AT}example.com`), /No email addresses/);
  assert.match(C.refuse(`pip${FW_AT}example.com`), /No email addresses/);
  assert.match(C.refuse('see https://x.example/y'), /No links/); assert.match(C.refuse('www.x.example'), /No links/);
  assert.match(C.refuse(`call ${PHONE}`), /No phone numbers/);
  assert.match(C.refuse('a <b> c'), /No markup/);
  assert.strictEqual(C.refuse('Carols at number 9, 6 pm on the 19th'), '');
  throwsWith(() => C.field(`x${AT}y.co`, 60, 'The name'), 400, /^The name: No email/);
  assert.strictEqual(C.field('  Carols  on the green ', 60), 'Carols on the green');
  assert.deepStrictEqual(['  nora ', 'Mary-Jo', 'O’Neil', 'Zoë', 'x9', '1234', '', `a${AT}b.co`, '<b>', 'A'.repeat(40)].map(C.cleanName), ['nora', 'Mary-Jo', 'O’Neil', 'Zoë', 'x', '', '', '', '', 'A'.repeat(20)]);
  assert.strictEqual(C.esc('<a href="x">&\'</a>'), '&lt;a href=&quot;x&quot;&gt;&amp;&#39;&lt;/a&gt;');
  assert.deepStrictEqual([C.plural(1, 'song'), C.plural(2, 'song'), C.plural(0, 'verse')], ['1 song', '2 songs', '0 verses']);
  assert.deepStrictEqual([C.listOf([]), C.listOf(['a']), C.listOf(['a', 'b']), C.listOf(['a', 'b', 'c']), C.listOf(['a', 'b', 'c', 'd', 'e'], 4)], ['', 'a', 'a and b', 'a, b and c', 'a, b, c and 2 more']);
});

test('ids, keys and the link: a singer’s id and a place on the set list are safe as keys inside a document; the link’s key rides after the #, and only a whole, well-formed link is read; days are real calendar days', () => {
  assert.ok(C.isSingId('AAAAbbbbCCCC_d-1') && !C.isSingId('short') && !C.isSingId('A'.repeat(17)) && !C.isSingId(null));
  assert.ok(C.isKey('k'.repeat(22)) && !C.isKey('k'.repeat(21)) && !C.isKey(22));
  assert.ok(C.isSid(NORA) && !C.isSid('__proto__') && !C.isSid('constructor') && !C.isSid('s123') && !C.isSid(`b${'0'.repeat(16)}`) && !C.isSid({ length: 17 }));
  assert.ok(C.isItemId(IID(1)) && !C.isItemId('__proto__') && !C.isItemId('i123') && !C.isItemId(NORA) && !C.isItemId(['i00000001']));
  let n = 0; const rand = (m) => (n++ * 7) % m;
  assert.ok(C.isKey(C.newKey(rand)) && C.isSid(C.newSid(rand)) && C.isItemId(C.newItemId(rand)));
  const link = C.joinLink('https://x.example/carol/', 'AAAAbbbbCCCCdddd', 'k'.repeat(22));
  assert.strictEqual(link, `https://x.example/carol/#join=AAAAbbbbCCCCdddd.${'k'.repeat(22)}`);
  assert.deepStrictEqual(C.parseJoin(link.slice(link.indexOf('#'))), { id: 'AAAAbbbbCCCCdddd', k: 'k'.repeat(22) });
  for (const bad of ['', '#join=', '#join=AAAAbbbbCCCCdddd', `#join=AAAAbbbbCCCCdddd.${'k'.repeat(21)}`, `#join=AAAAbbbbCCCCdddd.${'k'.repeat(22)}&x=1`, '#sing', null, 7]) assert.strictEqual(C.parseJoin(bad), null, String(bad));
  assert.deepStrictEqual(C.parseMe(`${TOMAS}.${'k'.repeat(22)}`), { sid: TOMAS, k: 'k'.repeat(22) });
  for (const bad of ['', TOMAS, `${TOMAS}.short`, `x.${'k'.repeat(22)}`, `__proto__.${'k'.repeat(22)}`, null]) assert.strictEqual(C.parseMe(bad), null);
  assert.deepStrictEqual(['2026-12-19', '2026-02-30', '2026-13-01', '19/12/2026', '', '1999-01-01', null].map(C.cleanDay), ['2026-12-19', '', '', '', '', '', '']);
  assert.deepStrictEqual([C.dayWords('2026-12-19'), C.dayWords('2026-12-19', true), C.dayWords('nope')], ['Sat, Dec 19', 'Saturday, Dec 19', '']);
  assert.deepStrictEqual(['2026-12-19', '2026-12-13', '2026-12-12', '2026-12-11', '2026-12-01', ''].map((d) => C.untilWords(TODAY, d)), ['in 7 days', 'tomorrow', 'today', 'yesterday', '11 days ago', '']);
});

test('the songbook: twenty-four carols typed out by hand, every one in print before 1910; every part has its lines, every line is plain text; festive and sacred both; the two starting sets are songs in the book', () => {
  const all = C.SONGS;
  assert.strictEqual(all.length, 24);
  assert.strictEqual(new Set(all.map((s) => s.id)).size, 24); assert.strictEqual(new Set(all.map((s) => s.title)).size, 24);
  let lines = 0;
  for (const s of all) {
    assert.match(s.id, /^[a-z]{3,12}$/, s.id);
    assert.ok(s.title && s.by && ['festive', 'sacred'].includes(s.kind), s.id);
    for (const y of s.by.match(/\b\d{4}\b/g) || []) assert.ok(Number(y) < 1910, `${s.id}: ${y}`);
    assert.ok(C.NOTES.includes(s.key), `${s.id} is in ${s.key}`);
    assert.ok(Number.isInteger(s.start) && s.start >= 57 && s.start <= 74, `${s.id} starts on ${s.start}`);
    assert.ok(s.pace >= 2 && s.pace <= 8);
    assert.ok(C.verseCount(s) >= 2, s.id);
    assert.strictEqual(s.parts[s.parts.length - 1][0] === 'c' || s.parts[s.parts.length - 1][0] === 'v', true);
    for (const [k, ls] of s.parts) {
      assert.ok(k === 'v' || k === 'c'); assert.ok(Array.isArray(ls) && ls.length >= 2 && ls.length <= 14, s.id);
      for (const l of ls) { lines++; assert.ok(typeof l === 'string' && l === C.line(l, 70) && !C.refuse(l) && /[a-z]/.test(l), `${s.id}: ${l}`); assert.ok(!/["']/.test(l), `${s.id}: a straight quote in “${l}”`); }
    }
  }
  assert.ok(lines > 600, String(lines));
  assert.deepStrictEqual([all.filter((s) => s.kind === 'festive').length, all.filter((s) => s.kind === 'sacred').length], [10, 14]);
  // Words everyone would notice if they were wrong.
  const first = (id) => C.songOf(id).parts.find((p) => p[0] === 'v')[1][0];
  assert.deepStrictEqual(['jingle', 'silent', 'joy', 'deck', 'noel', 'auld', 'kings'].map(first), ['Dashing through the snow', 'Silent night, holy night,', 'Joy to the world, the Lord is come!', 'Deck the halls with boughs of holly,', 'The first Noel the angel did say', 'Should auld acquaintance be forgot,', 'We three kings of Orient are;']);
  const twelve = C.songOf('twelve').parts;
  assert.strictEqual(twelve.length, 12);
  assert.deepStrictEqual(twelve[0][1], ['On the first day of Christmas', 'My true love sent to me', 'A partridge in a pear tree.']);
  assert.deepStrictEqual([twelve[11][1].length, twelve[11][1][2], twelve[11][1][9], twelve[11][1][13]], [14, 'Twelve drummers drumming,', 'Five golden rings,', 'And a partridge in a pear tree.']);
  assert.strictEqual(C.songOf('ships').parts.length, 5);
  assert.deepStrictEqual(C.songOf('gotell').parts.map((p) => p[0]).join(''), 'cvcvcvc');
  // Nothing newer: those words belong to somebody.
  assert.ok(!/rudolph|frosty|white christmas|winter wonderland|let it snow|santa claus is comin|silver bells|feliz/i.test(JSON.stringify(all)));
  assert.deepStrictEqual(Object.keys(SONGS.PACKS), ['known', 'festive']);
  for (const k of Object.keys(SONGS.PACKS)) { assert.strictEqual(SONGS.PACKS[k].length, 8); assert.strictEqual(new Set(SONGS.PACKS[k]).size, 8); for (const id of SONGS.PACKS[k]) assert.ok(C.songOf(id), id); }
  assert.ok(SONGS.PACKS.festive.every((id) => C.songOf(id).kind === 'festive'));
  assert.deepStrictEqual(C.PACKS.map((p) => p[0]), ['known', 'festive', 'none']);
  assert.strictEqual(C.songOf('nope'), null); assert.strictEqual(C.songOf('__proto__'), null);
  assert.ok(C.SONGS.length <= C.LIMITS.set, 'the whole book fits on one set list');
  const src = read('public/songs.js').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.ok(!/Date\.now|Math\.random|fetch\(|document\.|window\./.test(src));
});

test('the parts of a song: verses numbered as they come, the chorus after each; "two verses" stops after the second verse and its chorus; how long it runs is a rough sum; finding a carol by its title or a line you remember', () => {
  const lab = (id, n) => C.partsOf(C.songOf(id), n).map((p) => p.label);
  assert.deepStrictEqual(lab('jingle', 0), ['Verse 1', 'Chorus', 'Verse 2', 'Chorus', 'Verse 3', 'Chorus']);
  assert.deepStrictEqual(lab('jingle', 1), ['Verse 1', 'Chorus']);
  assert.deepStrictEqual(lab('silent', 2), ['Verse 1', 'Verse 2']);
  assert.deepStrictEqual(lab('gotell', 1), ['Chorus', 'Verse 1', 'Chorus']);
  assert.deepStrictEqual(lab('silent', 3), lab('silent', 0)); assert.deepStrictEqual(lab('silent', 99), lab('silent', 0)); assert.deepStrictEqual(lab('silent', -1), lab('silent', 0));
  assert.strictEqual(lab('twelve', 0).length, 12);
  assert.deepStrictEqual(C.partsOf(C.songOf('silent'), 1)[0].lines[5], 'Sleep in heavenly peace.');
  assert.deepStrictEqual([C.verseCount(C.songOf('jingle')), C.verseCount(C.songOf('tree')), C.verseCount(C.songOf('twelve'))], [3, 2, 12]);
  const silent = C.songOf('silent');
  assert.strictEqual(C.secsOf(silent, 0), Math.round(18 * 7) + 10);
  assert.ok(C.secsOf(silent, 1) < C.secsOf(silent, 2) && C.secsOf(silent, 2) < C.secsOf(silent, 0));
  for (const s of C.SONGS) assert.ok(C.secsOf(s, 0) >= 60 && C.secsOf(s, 0) <= 300, `${s.id}: ${C.secsOf(s, 0)}s`);
  assert.deepStrictEqual([C.minsWords(20), C.minsWords(60), C.minsWords(89), C.minsWords(91), C.minsWords(780)], ['about 1 minute', 'about 1 minute', 'about 1 minute', 'about 2 minutes', 'about 13 minutes']);
  const ids = (q, k) => C.findSongs(q, k).map((s) => s.id);
  assert.strictEqual(ids('', 'all').length, 24); assert.strictEqual(ids('', 'festive').length, 10); assert.strictEqual(ids(undefined, undefined).length, 24);
  assert.deepStrictEqual(ids('jingle'), ['jingle']);
  assert.deepStrictEqual(ids('One-Horse open SLEIGH!'), ['jingle']);
  assert.deepStrictEqual(ids('figgy pudding'), ['wewish']);
  assert.deepStrictEqual(ids('bethlehem', 'festive'), []);
  assert.ok(ids('bethlehem').includes('town') && ids('bethlehem').includes('faithful'));
  assert.deepStrictEqual(ids('reindeer games'), []);
  assert.deepStrictEqual(ids('<script>'), []);
});

test('the starting note: the first note of the tune in a key a mixed group can manage - the tonic, the third or the fifth of that key; it moves five steps either way and no further; the pitch is the real one', () => {
  assert.deepStrictEqual([C.freqOf(69), C.freqOf(60), C.freqOf(62), C.freqOf(72)], [440, 261.63, 293.66, 523.25]);
  const n = C.noteOf(C.songOf('jingle'), 0);
  assert.deepStrictEqual(n, { midi: 62, name: 'D', key: 'G', hz: 293.66, shift: 0, words: 'Starts on D - in G' });
  assert.deepStrictEqual(C.noteOf(C.songOf('joy'), -2).words, 'Starts on B flat - in B flat (down 2)');
  assert.deepStrictEqual(C.noteOf(C.songOf('kings'), 1).words, 'Starts on B flat - in E flat minor (up 1)');
  assert.deepStrictEqual(C.noteOf(C.songOf('godrest'), 0).words, 'Starts on D - in D minor');
  assert.deepStrictEqual(C.noteOf(C.songOf('midnight'), 0).words, 'Starts on F - in B flat');
  assert.deepStrictEqual([0, 5, -5, 6, -6, 2.4, '3', 'x', null, {}, 1e9].map(C.shiftOf), [0, 5, -5, 0, 0, 2, 3, 0, 0, 0, 0]);
  assert.strictEqual(C.LIMITS.shift, 5);
  for (const s of C.SONGS) {
    const deg = ((s.start - C.NOTES.indexOf(s.key)) % 12 + 12) % 12;
    assert.ok((s.minor ? [0, 7] : [0, 4, 7]).includes(deg), `${s.id} starts on step ${deg} of ${s.key}`);
    for (let tr = -5; tr <= 5; tr++) { const x = C.noteOf(s, tr); assert.ok(C.NOTES.includes(x.name) && x.hz > 150 && x.hz < 750 && x.midi === s.start + tr, `${s.id} ${tr}`); }
  }
  // The ones that begin on the keynote, the third and the fifth - by ear.
  const degOf = (id) => { const s = C.songOf(id); return ((s.start - C.NOTES.indexOf(s.key)) % 12 + 12) % 12; };
  assert.deepStrictEqual(['joy', 'faithful', 'wenceslas', 'godrest', 'child', 'emmanuel'].map(degOf), [0, 0, 0, 0, 0, 0]);
  assert.deepStrictEqual(['noel', 'angels', 'town', 'jolly', 'gotell'].map(degOf), [4, 4, 4, 4, 4]);
  assert.deepStrictEqual(['jingle', 'silent', 'deck', 'wewish', 'hark', 'manger', 'tree', 'twelve', 'midnight', 'housetop', 'auld', 'kings', 'ships'].map(degOf), Array(13).fill(7));
});

test('what a sing may hold: a name (or "Carol singing"), a real day or none; a set list of songs from the book, nothing twice - anything else is dropped, a bad date is refused', () => {
  assert.deepStrictEqual(C.cleanSing({}), { title: 'Carol singing', when: '' });
  assert.deepStrictEqual(C.cleanSing(null), { title: 'Carol singing', when: '' });
  assert.deepStrictEqual(C.cleanSing({ title: '  Carols   on the green ', when: '2026-12-24', extra: 1 }), { title: 'Carols on the green', when: '2026-12-24' });
  throwsWith(() => C.cleanSing({ when: '2026-02-30' }), 400, /not a day on the calendar/);
  throwsWith(() => C.cleanSing({ title: 'see www.x.example' }), 400, /No links/);
  const ids = [1, 2, 3, 4, 5, 6, 7, 8].map(IID);
  assert.deepStrictEqual(C.starterSet('known', ids).map((it) => it.s), SONGS.PACKS.known);
  assert.deepStrictEqual(C.starterSet('festive', ids)[0], { id: IID(1), s: 'jingle', n: 0, tr: 0 });
  assert.deepStrictEqual([C.starterSet('none', ids), C.starterSet('__proto__', ids), C.starterSet(undefined, ids)], [[], [], []]);
  throwsWith(() => C.starterSet('known', ['x']), 500);
  const messy = { set: [{ id: IID(1), s: 'jingle', n: 2, tr: -3 }, { id: IID(1), s: 'deck' }, { id: IID(2), s: 'jingle' }, { id: IID(3), s: 'nope' }, { id: '__proto__', s: 'deck' }, null, 'x', { id: IID(4), s: 'silent', n: 9, tr: 77 }, { id: IID(5), s: 'tree', n: 2 }] };
  assert.deepStrictEqual(C.setOf(messy), [{ id: IID(1), s: 'jingle', n: 2, tr: -3 }, { id: IID(4), s: 'silent', n: 0, tr: 0 }, { id: IID(5), s: 'tree', n: 0, tr: 0 }]);
  assert.deepStrictEqual([C.setOf({}), C.setOf({ set: 'x' }), C.setOf({ set: { 0: 1 } })], [[], [], []]);
  const set = C.setOf(blank());
  assert.deepStrictEqual(C.posOf({ pos: { i: IID(1), p: 3 } }, set), { i: IID(1), p: 3 });
  assert.deepStrictEqual(C.posOf({ pos: { i: IID(1), p: 99 } }, set), { i: IID(1), p: 0 });
  assert.deepStrictEqual([C.posOf({ pos: { i: IID(77), p: 0 } }, set), C.posOf({}, set), C.posOf({ pos: 'x' }, set)], [null, null, null]);
});

test('adding a name: a phone with the link adds a first name, once, and is handed a place of its own; names change and leave - but whoever is leading stays; sixty names and it is full', () => {
  let d = blank();
  const c = C.act(d, { t: 'join', name: ' tomas ' }, ctx({ role: 'guest', me: '', ids: [TOMAS, IID(9)], th: 'HASH' }));
  assert.deepStrictEqual(c, { set: { [`singers.${TOMAS}`]: { name: 'tomas', at: c.set[`singers.${TOMAS}`].at, th: 'HASH' } }, del: [], made: TOMAS });
  d = C.patch(d, c);
  throwsWith(() => C.act(d, { t: 'join', name: 'Again' }, ctx(as(TOMAS))), 409, /already signed in/);
  throwsWith(() => C.act(d, { t: 'join', name: '' }, ctx({ role: 'guest', me: '' })), 400, /first name/);
  throwsWith(() => C.act(d, { t: 'join', name: `x${AT}y.co` }, ctx({ role: 'guest', me: '' })), 400, /first name/);
  throwsWith(() => C.act(d, { t: 'join', name: 'Mei' }, ctx({ role: 'guest', me: '', ids: [TOMAS, IID(9)] })), 500);
  throwsWith(() => C.act(d, { t: 'join', name: 'Mei' }, ctx({ role: 'guest', me: '', ids: ['__proto__', IID(9)] })), 500);
  d = act(d, { t: 'name', sid: TOMAS, name: 'Tomas' }, as(TOMAS));
  assert.strictEqual(d.singers[TOMAS].name, 'Tomas');
  assert.deepStrictEqual(C.act(d, { t: 'name', sid: TOMAS, name: 'Tomas' }, ctx(as(TOMAS))), { set: {}, del: [] }, 'the same name writes nothing');
  d = act(d, { t: 'name', sid: NORA, name: 'Norah' });
  assert.deepStrictEqual([d.singers[NORA].name, d.host.name], ['Norah', 'Norah']);
  const t = three();
  throwsWith(() => C.act(t, { t: 'name', sid: MEI, name: 'X' }, ctx(as(TOMAS))), 403, /Only that singer/);
  throwsWith(() => C.act(t, { t: 'remove', sid: MEI }, ctx(as(TOMAS))), 403);
  throwsWith(() => C.act(t, { t: 'remove', sid: NORA }, ctx()), 400, /stays/);
  throwsWith(() => C.act(t, { t: 'remove', sid: SID(55) }, ctx()), 404);
  throwsWith(() => C.act(t, { t: 'name', sid: '__proto__', name: 'X' }, ctx()), 404);
  assert.deepStrictEqual(Object.keys(act(t, { t: 'remove', sid: MEI }, as(MEI)).singers), [NORA, TOMAS]);
  assert.deepStrictEqual(Object.keys(act(t, { t: 'remove', sid: TOMAS }).singers), [NORA, MEI], 'the leader removes anyone');
  let full = blank();
  for (let i = 0; i < C.LIMITS.singers - 1; i++) full = act(full, { t: 'join', name: 'Singer' }, { role: 'guest', me: '', ids: [SID(200 + i), IID(9)] });
  assert.strictEqual(C.sids(full).length, 60);
  throwsWith(() => C.act(full, { t: 'join', name: 'Late' }, ctx({ role: 'guest', me: '' })), 409, /full: 60 singers. You can still follow the words/);
});

test('asking for a carol: it takes a name; one request each, replaced by the next and taken back with a tap; a song already on the list is refused, and adding it to the list answers everyone who asked', () => {
  let d = three();
  throwsWith(() => C.act(d, { t: 'ask', song: 'tree' }, ctx({ role: 'guest', me: '' })), 403, /first name first/);
  throwsWith(() => C.act(d, { t: 'ask', song: 'tree' }, ctx({ role: 'guest', me: SID(77) })), 403);
  throwsWith(() => C.act(d, { t: 'ask', song: 'rudolph' }, ctx(as(TOMAS))), 400, /isn’t in the book/);
  throwsWith(() => C.act(d, { t: 'ask', song: '__proto__' }, ctx(as(TOMAS))), 400);
  throwsWith(() => C.act(d, { t: 'ask', song: 'jingle' }, ctx(as(TOMAS))), 409, /Jingle Bells is already on the set list/);
  d = act(d, { t: 'ask', song: 'tree' }, as(TOMAS));
  d = act(d, { t: 'ask', song: 'tree' }, as(MEI));
  assert.deepStrictEqual([d.singers[TOMAS].ask, d.singers[MEI].ask], ['tree', 'tree']);
  assert.deepStrictEqual(C.act(d, { t: 'ask', song: 'tree' }, ctx(as(MEI))), { set: {}, del: [] }, 'asking again writes nothing');
  let s = C.state(C.view(d, 'guest', MEI), TODAY);
  assert.deepStrictEqual(s.asks.map((a) => [a.song.id, a.names, a.mine]), [['tree', ['Tomas', 'Mei'], true]]);
  d = act(d, { t: 'ask', song: 'kings' }, as(MEI));
  s = C.state(C.view(d, 'guest', TOMAS), TODAY);
  assert.deepStrictEqual(s.asks.map((a) => [a.song.id, a.names, a.mine]), [['tree', ['Tomas'], true], ['kings', ['Mei'], false]]);
  d = act(d, { t: 'ask', song: '' }, as(MEI));
  assert.strictEqual(d.singers[MEI].ask, '');
  d = act(d, { t: 'ask', song: 'tree' }, as(MEI));
  const c = C.act(d, { t: 'song', song: 'tree' }, ctx({ ids: [SID(9), IID(50)] }));
  assert.deepStrictEqual([c.set[`singers.${TOMAS}.ask`], c.set[`singers.${MEI}.ask`], c.set.set.length, c.set.set[8]], ['', '', 9, { id: IID(50), s: 'tree', n: 0, tr: 0 }]);
  d = C.patch(d, c);
  assert.deepStrictEqual(C.state(C.view(d, 'host', NORA), TODAY).asks, []);
  // A request left on a row for a song that then lands on the list is not shown as waiting.
  const stale = C.patch(d, { set: { [`singers.${MEI}.ask`]: 'jingle' }, del: [] });
  assert.deepStrictEqual(C.state(C.view(stale, 'host', NORA), TODAY).asks, []);
  assert.strictEqual(C.view(C.patch(d, { set: { [`singers.${MEI}.ask`]: 'nope' }, del: [] }), 'host', NORA).singers[MEI].ask, '');
});

test('the set list is the leader’s: a song goes on once, comes off, moves up and down, is cut to fewer verses and has its note moved - a singer with the link gets a 403 for every one of those', () => {
  let d = three();
  d = act(d, { t: 'song', song: 'housetop' }, { ids: [SID(9), IID(20)] });
  assert.deepStrictEqual(order(d), [...SONGS.PACKS.known, 'housetop']);
  throwsWith(() => C.act(d, { t: 'song', song: 'housetop' }, ctx()), 409, /Up on the Housetop is already on the set list/);
  throwsWith(() => C.act(d, { t: 'song', song: 'nope' }, ctx()), 400);
  throwsWith(() => C.act(d, { t: 'song', song: 'tree' }, ctx({ ids: [SID(9), IID(20)] })), 500, /Try again/);
  throwsWith(() => C.act(d, { t: 'song', song: 'tree' }, ctx({ ids: [SID(9), 'x'] })), 500);
  d = act(d, { t: 'move', item: IID(20), by: -1 });
  assert.deepStrictEqual(order(d).slice(-2), ['housetop', 'wewish']);
  assert.deepStrictEqual(C.act(d, { t: 'move', item: IID(1), by: -1 }, ctx()), { set: {}, del: [] }, 'the first cannot go up');
  assert.deepStrictEqual(C.act(d, { t: 'move', item: itemOf(d, 'wewish'), by: 1 }, ctx()), { set: {}, del: [] }, 'the last cannot go down');
  throwsWith(() => C.act(d, { t: 'move', item: IID(1), by: 5 }, ctx()), 400, /Up or down/);
  throwsWith(() => C.act(d, { t: 'move', item: IID(99), by: 1 }, ctx()), 404, /isn’t on the set list any more/);
  d = act(d, { t: 'drop', item: itemOf(d, 'manger') });
  assert.ok(!order(d).includes('manger') && order(d).length === 8);
  throwsWith(() => C.act(d, { t: 'drop', item: IID(5) }, ctx()), 404);
  const silent = itemOf(d, 'silent');
  d = act(d, { t: 'verses', item: silent, n: 2 });
  assert.strictEqual(C.setOf(d).find((it) => it.id === silent).n, 2);
  assert.deepStrictEqual(C.act(d, { t: 'verses', item: silent, n: 2 }, ctx()), { set: {}, del: [] });
  d = act(d, { t: 'verses', item: silent, n: 3 });
  assert.strictEqual(C.setOf(d).find((it) => it.id === silent).n, 0, 'every verse is stored as "all"');
  for (const n of [4, -1, 'x', {}]) throwsWith(() => C.act(d, { t: 'verses', item: silent, n }, ctx()), 400, /has 3 verses/);
  const joy = itemOf(d, 'joy');
  d = act(d, { t: 'pitch', item: joy, tr: -2 });
  assert.strictEqual(C.setOf(d).find((it) => it.id === joy).tr, -2);
  assert.deepStrictEqual(C.act(d, { t: 'pitch', item: joy, tr: -2 }, ctx()), { set: {}, del: [] });
  for (const tr of [6, -6, 'x', NaN]) throwsWith(() => C.act(d, { t: 'pitch', item: joy, tr }, ctx()), 400, /5 steps either way/);
  assert.deepStrictEqual(C.HOST_ONLY, ['song', 'drop', 'move', 'verses', 'pitch', 'go', 'phase', 'details', 'relink']);
  for (const a of [{ t: 'song', song: 'tree' }, { t: 'drop', item: joy }, { t: 'move', item: joy, by: 1 }, { t: 'verses', item: joy, n: 1 }, { t: 'pitch', item: joy, tr: 1 }, { t: 'go', item: joy, p: 0 }, { t: 'phase', to: 'live' }, { t: 'details', title: 'Mine now' }, { t: 'relink' }]) {
    throwsWith(() => C.act(d, a, ctx(as(TOMAS))), 403, /Only whoever is leading/);
  }
  d = act(d, { t: 'details', title: 'Carols on the green', when: '' });
  assert.deepStrictEqual([d.title, d.when], ['Carols on the green', '']);
  assert.deepStrictEqual(C.act(d, { t: 'details', title: 'Carols on the green', when: '' }, ctx()), { set: {}, del: [] });
  const k = 'n'.repeat(22);
  assert.strictEqual(act(d, { t: 'relink' }, { keys: [k] }).share, k);
  throwsWith(() => C.act(d, { t: 'relink' }, ctx({ keys: ['short'] })), 500);
  for (const a of [null, 'x', {}, { t: 7 }, { t: 'nope' }, { t: '__proto__' }]) throwsWith(() => C.act(d, a, ctx()), 400, /not something Carol can do/);
});

test('leading: starting needs a song and lands on the first verse of the first one; Next is a place the leader names, so two taps are one step; a song counts as sung once it has been stood on; finishing, going back and starting over', () => {
  throwsWith(() => C.act(blank({ set: [] }), { t: 'phase', to: 'live' }, ctx()), 400, /Put a song on the set list first/);
  throwsWith(() => C.act(three(), { t: 'phase', to: 'done' }, ctx()), 409, /Start the singing first/);
  throwsWith(() => C.act(three(), { t: 'phase', to: 'encore' }, ctx()), 400);
  throwsWith(() => C.act(three(), { t: 'go', item: IID(1), p: 0 }, ctx()), 409, /Start the singing first/);
  let d = singing();
  assert.deepStrictEqual([d.phase, d.pos, d.sung], ['live', { i: IID(1), p: 0 }, { [IID(1)]: 1 }]);
  assert.deepStrictEqual(C.act(d, { t: 'phase', to: 'live' }, ctx()), { set: {}, del: [] });
  const c = C.act(d, { t: 'go', item: IID(1), p: 1 }, ctx());
  assert.deepStrictEqual(c, { set: { pos: { i: IID(1), p: 1 } }, del: [] });
  d = C.patch(d, c);
  assert.deepStrictEqual(C.act(d, { t: 'go', item: IID(1), p: 1 }, ctx()), { set: {}, del: [] }, 'the same place twice writes nothing');
  d = act(d, { t: 'go', item: IID(3), p: 2 });
  assert.deepStrictEqual([d.pos, Object.keys(d.sung).sort()], [{ i: IID(3), p: 2 }, [IID(1), IID(3)]]);
  for (const p of [3, -1, 'x', 1.5 + 99]) throwsWith(() => C.act(d, { t: 'go', item: IID(3), p }, ctx()), 409, /isn’t being sung any more/);
  throwsWith(() => C.act(d, { t: 'go', item: IID(99), p: 0 }, ctx()), 404);
  throwsWith(() => C.act(d, { t: 'go', item: '__proto__', p: 0 }, ctx()), 404);
  // Cut to fewer verses than where the leader stands: stand on the last one sung.
  let cut = act(d, { t: 'verses', item: IID(3), n: 1 });
  assert.deepStrictEqual(cut.pos, { i: IID(3), p: 0 });
  // The song being sung is taken off: on to the next - or back, or nowhere.
  let off = act(d, { t: 'drop', item: IID(3) });
  assert.deepStrictEqual([off.pos, Object.keys(off.sung)], [{ i: IID(4), p: 0 }, [IID(1)]]);
  let end = act(act(d, { t: 'go', item: IID(8), p: 0 }), { t: 'drop', item: IID(8) });
  assert.deepStrictEqual(end.pos, { i: IID(7), p: 0 });
  let only = act(blank({ set: [{ id: IID(1), s: 'jingle', n: 0, tr: 0 }] }), { t: 'phase', to: 'live' });
  only = act(only, { t: 'drop', item: IID(1) });
  assert.deepStrictEqual(['pos' in only, only.set, only.sung], [false, [], {}]);
  assert.strictEqual(C.view(only, 'guest', '').pos, null);
  // A song dropped elsewhere leaves the leader where they are.
  assert.deepStrictEqual(act(d, { t: 'drop', item: IID(5) }).pos, d.pos);
  d = act(d, { t: 'phase', to: 'done' });
  assert.strictEqual(d.phase, 'done');
  throwsWith(() => C.act(d, { t: 'go', item: IID(4), p: 0 }, ctx()), 409, /has finished/);
  d = act(d, { t: 'phase', to: 'live' });
  assert.deepStrictEqual([d.phase, d.pos, Object.keys(d.sung).length], ['live', { i: IID(3), p: 2 }, 2], 'back to singing keeps the place');
  d = act(d, { t: 'phase', to: 'plan' });
  assert.deepStrictEqual([d.phase, 'pos' in d, d.sung], ['plan', false, {}]);
});

test('what each side is shown: the same set list, the leader’s place and first names; nobody is sent a key hash, an account tag or a singer’s key hash, and only the leader the link key; before the singing starts nobody is sent a place', () => {
  const d = act(singing(), { t: 'ask', song: 'tree' }, as(MEI));
  const h = C.view(d, 'host', NORA), g = C.view(d, 'guest', TOMAS), r = C.view(d, 'guest', '');
  assert.deepStrictEqual(Object.keys(h).sort(), ['host', 'id', 'me', 'phase', 'pos', 'role', 'set', 'share', 'singers', 'sung', 't', 'title', 'when']);
  assert.deepStrictEqual(Object.keys(g).sort(), ['host', 'id', 'me', 'phase', 'pos', 'role', 'set', 'singers', 'sung', 't', 'title', 'when']);
  assert.deepStrictEqual([h.role, h.me, h.share, g.role, g.me, r.me], ['host', NORA, 'S'.repeat(22), 'guest', TOMAS, '']);
  assert.deepStrictEqual(g.host, { name: 'Nora', sid: NORA });
  assert.deepStrictEqual(g.singers[MEI], { name: 'Mei', ask: 'tree', at: g.singers[MEI].at });
  assert.deepStrictEqual([g.pos, g.sung, g.set.length, g.set[0]], [{ i: IID(1), p: 0 }, { [IID(1)]: 1 }, 8, { id: IID(1), s: 'jingle', n: 0, tr: 0 }]);
  for (const v of [h, g, r]) { const j = JSON.stringify(v); assert.ok(!j.includes('keyHash') && !j.includes('"owner"') && !j.includes('"th"') && !/th\d/.test(j), j); }
  assert.ok(!JSON.stringify(g).includes('S'.repeat(22)));
  assert.strictEqual(C.view(d, 'guest', SID(99)).me, '', 'an id that is not on the sheet is nobody');
  assert.strictEqual(C.view(d, 'nonsense', NORA).role, 'guest');
  const p = C.view(C.patch(three(), { set: { pos: { i: IID(2), p: 0 }, sung: { [IID(2)]: 1 } }, del: [] }), 'guest', '');
  assert.deepStrictEqual([p.phase, p.pos, p.sung], ['plan', null, {}]);
  assert.strictEqual(C.view({ ...d, phase: 'nonsense' }, 'guest', '').phase, 'plan');
  assert.deepStrictEqual(C.view(C.patch(d, { set: { [`sung.${IID(77)}`]: 1, 'sung.__proto__x': 1 }, del: [] }), 'guest', '').sung, { [IID(1)]: 1 }, 'only songs on the list count as sung');
  assert.strictEqual(h.t, String(d.v));
});

test('where things stand, worked out on every read and never stored: the songs with their parts and notes, how long the set runs, what comes next - the next verse, or the first of the next song - and what has been sung', () => {
  let d = three();
  let s = C.state(C.view(d, 'host', NORA), TODAY);
  assert.deepStrictEqual([s.items.length, s.n, s.phase, s.cur, s.next, s.prev, s.sungCount, s.until, s.me.name, s.me.host], [8, 3, 'plan', null, null, null, 0, 'in 7 days', 'Nora', true]);
  assert.strictEqual(s.secs, SONGS.PACKS.known.reduce((n, id) => n + C.secsOf(C.songOf(id), 0), 0));
  assert.strictEqual(C.headWords(C.view(d, 'host', NORA), s), `Sat, Dec 19 - in 7 days · 8 songs, ${C.minsWords(s.secs)} · 3 singers signed in`);
  assert.strictEqual(C.headWords(C.view(blank({ set: [], when: '' }), 'host', NORA), C.state(C.view(blank({ set: [], when: '' }), 'host', NORA), TODAY)), '0 songs · 1 singer signed in');
  assert.deepStrictEqual(Object.keys(s.inSet).sort(), [...SONGS.PACKS.known].sort());
  assert.strictEqual(C.state(C.view(d, 'guest', ''), TODAY).me, null);
  d = singing();
  s = C.state(C.view(d, 'guest', TOMAS), TODAY);
  assert.deepStrictEqual([s.cur.item.song.id, s.cur.p, s.cur.part.label, s.cur.last, s.next, s.prev], ['jingle', 0, 'Verse 1', false, { i: IID(1), p: 1, words: 'Chorus', song: false }, null]);
  assert.ok(s.items[0].on && s.items[0].sung && !s.items[1].on && !s.items[1].sung);
  d = act(d, { t: 'go', item: IID(1), p: 5 });
  s = C.state(C.view(d, 'guest', TOMAS), TODAY);
  assert.deepStrictEqual([s.next, s.prev], [{ i: IID(2), p: 0, words: 'Deck the Halls', song: true }, { i: IID(1), p: 4 }]);
  d = act(d, { t: 'go', item: IID(2), p: 0 });
  s = C.state(C.view(d, 'guest', TOMAS), TODAY);
  assert.deepStrictEqual([s.prev, s.sungCount, s.sungSecs], [{ i: IID(1), p: 5 }, 2, C.secsOf(C.songOf('jingle'), 0) + C.secsOf(C.songOf('deck'), 0)]);
  const last = C.setOf(d)[7], parts = C.partsOf(C.songOf(last.s), 0).length;
  d = act(d, { t: 'go', item: last.id, p: parts - 1 });
  s = C.state(C.view(d, 'host', NORA), TODAY);
  assert.deepStrictEqual([s.cur.last, s.next], [true, null]);
  // Fewer verses: fewer parts, less time, and the note moves with the pitch.
  d = act(act(three(), { t: 'verses', item: IID(3), n: 1 }), { t: 'pitch', item: IID(4), tr: -2 });
  s = C.state(C.view(d, 'host', NORA), TODAY);
  assert.deepStrictEqual([s.items[2].parts.length, s.items[2].n, s.items[2].verses, s.items[2].secs, s.items[3].note.words], [1, 1, 3, C.secsOf(C.songOf('silent'), 1), 'Starts on B flat - in B flat (down 2)']);
  const src = read('public/carol-core.js');
  assert.ok(!/set\.(secs|cur|next|asks|sungCount)\b/.test(src), 'nothing derived is written');
});

test('the words: the invitation says there is nothing to print and carries the link; the set list and what was sung paste as plain text', () => {
  const g = C.view(act(act(three(), { t: 'verses', item: IID(3), n: 2 }), { t: 'pitch', item: IID(4), tr: -2 }), 'host', NORA);
  const link = C.joinLink('https://x.example/carol/', g.id, g.share);
  const inv = C.inviteText(g, link);
  assert.ok(inv.startsWith('Birch Lane carol walk - Saturday, Dec 19\n') && inv.endsWith(link) && inv.includes('No song sheets'));
  assert.ok(C.inviteText({ ...g, when: '' }, link).startsWith('Birch Lane carol walk\n'));
  const text = C.setText(g).split('\n');
  assert.deepStrictEqual([text[0], text[2], text[3], text[5], text[6], text.length], ['Birch Lane carol walk - Saturday, Dec 19', '', '1. Jingle Bells - starts on D - in G', '3. Silent Night (2 verses) - starts on E - in A', '4. Joy to the World - starts on B flat - in B flat (down 2)', 11]);
  assert.match(text[1], /^8 songs, about \d+ minutes$/);
  const sung = C.sungText(C.view(act(singing(), { t: 'go', item: IID(3), p: 0 }), 'guest', ''));
  assert.strictEqual(sung, 'Birch Lane carol walk - what we sang\n1. Jingle Bells\n2. Silent Night');
});

test('a sing is kept 30 days after its last change; a change is a patch of keys - a row, the set list, the leader’s place - never the whole sing', () => {
  const d = blank();
  assert.ok(!C.expired(d, NOW + 29 * DAY) && C.expired(d, NOW + 31 * DAY) && C.expired({}, NOW) && C.expired({ updatedAt: 'x' }, NOW) && C.expired(null, NOW));
  assert.strictEqual(C.LIMITS.keepDays, 30);
  const p = C.patch({ a: { b: 1, c: 2 }, x: 1, l: [1, 2] }, { set: { 'a.b': 5, 'q.r.s': [1], l: [3] }, del: ['a.c', 'nope.deep', 'x'] });
  assert.deepStrictEqual(p, { a: { b: 5 }, q: { r: { s: [1] } }, l: [3] });
  const before = singing(), copy = JSON.stringify(before);
  C.act(before, { t: 'go', item: IID(2), p: 0 }, ctx());
  C.patch(before, { set: { 'singers.x': 1 }, del: [`singers.${NORA}`] });
  assert.strictEqual(JSON.stringify(before), copy, 'neither the door nor the patch touches what it was given');
  for (const [a, over] of [[{ t: 'join', name: 'Eve' }, { role: 'guest', me: '' }], [{ t: 'ask', song: 'tree' }, as(MEI)], [{ t: 'remove', sid: MEI }], [{ t: 'song', song: 'tree' }], [{ t: 'drop', item: IID(1) }], [{ t: 'move', item: IID(1), by: 1 }], [{ t: 'verses', item: IID(1), n: 1 }], [{ t: 'pitch', item: IID(1), tr: 1 }], [{ t: 'go', item: IID(2), p: 1 }], [{ t: 'phase', to: 'plan' }], [{ t: 'details', title: 'New' }], [{ t: 'relink' }], [{ t: 'name', sid: NORA, name: 'N' }]]) {
    const c = C.act(before, a, ctx(over));
    assert.ok(Object.keys(c.set).length + c.del.length > 0, a.t);
    for (const k of [...Object.keys(c.set), ...c.del]) assert.match(k, /^(singers\.s[0-9a-f]{16}(\.(name|ask))?|sung\.i[0-9a-f]{8}|set|pos|title|when|phase|share|host\.name)$/, k);
  }
});

test('no clock and no dice in the rules: "now", today, every id and every key are handed in', () => {
  const src = read('public/carol-core.js').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  assert.ok(!/Date\.now|new Date\(\)|Math\.random|crypto|performance\.now|setTimeout|setInterval/.test(src));
  assert.ok(!/localStorage|document\.|window\.|fetch\(|navigator\.|AudioContext/.test(src), 'the rules touch nothing but what they are given');
  const a = C.act(blank(), { t: 'join', name: 'Tomas' }, { now: 5, role: 'guest', me: '', ids: [TOMAS, IID(9)], keys: [], th: 'T' });
  const b = C.act(blank(), { t: 'join', name: 'Tomas' }, { now: 5, role: 'guest', me: '', ids: [TOMAS, IID(9)], keys: [], th: 'T' });
  assert.deepStrictEqual(a, b);
  assert.deepStrictEqual(a.set[`singers.${TOMAS}`], { name: 'Tomas', at: 5, th: 'T' });
});

test('the made-up sing: built by the same rules, every text clean; a week out there are eight songs, six names in and two carols asked for; on the night two songs are sung and the second verse of Silent Night is on every phone', () => {
  const d = D.build(), g = C.view(d, 'host', D.HOST), s = C.state(g, D.TODAY);
  assert.deepStrictEqual([g.title, g.when, g.phase, s.n, s.until, s.me.name, s.items.map((it) => it.song.id)], ['Birch Lane carol walk', '2026-12-19', 'plan', 6, 'in 7 days', 'Nora', ['jingle', 'deck', 'silent', 'joy', 'noel', 'faithful', 'housetop', 'wewish']]);
  assert.deepStrictEqual(s.asks.map((a) => [a.song.id, a.names]), [['tree', ['Mei', 'Idris']], ['kings', ['Ruth']]]);
  assert.deepStrictEqual([s.items[2].n, s.items[3].tr, s.items[3].note.words], [2, -2, 'Starts on B flat - in B flat (down 2)']);
  const t = C.state(C.view(d, 'guest', D.GUEST), D.TODAY);
  assert.deepStrictEqual([t.me.name, t.me.ask, t.me.host], ['Tomas', '', false]);
  for (const b of s.singers) assert.ok(!C.refuse(b.name) && C.cleanName(b.name) === b.name, b.name);
  assert.ok(!JSON.stringify(d).includes(AT));
  const p = D.build(true), pg = C.view(p, 'guest', D.GUEST), ps = C.state(pg, '2026-12-19');
  assert.deepStrictEqual([ps.phase, ps.cur.item.song.id, ps.cur.part.label, ps.sungCount, ps.until, ps.next.words, ps.next.song], ['live', 'silent', 'Verse 2', 3, 'today', 'Joy to the World', true]);
  // The page's own tap, as Nora: on to Joy to the World.
  const on = C.patch(p, C.act(p, { t: 'go', item: ps.next.i, p: ps.next.p }, { now: 1, role: 'host', me: D.HOST }));
  assert.strictEqual(C.state(C.view(on, 'guest', D.GUEST), '2026-12-19').cur.item.song.id, 'joy');
  assert.deepStrictEqual(D.build(), D.build(), 'the same every time');
  assert.deepStrictEqual(D.build(true), D.build(true));
});

test('what the phone keeps: its sings, the sings opened from a link (with the key that makes it that singer), the last name used, how big the words are, and the last copy - cleaned on the way in and out, and working with storage blocked', () => {
  const mem = {}; const ls = { getItem: (k) => (k in mem ? mem[k] : null), setItem: (k, v) => { mem[k] = String(v); }, removeItem: (k) => { delete mem[k]; } };
  const st = S.create(ls);
  assert.deepStrictEqual([st.getList(), st.getJoin(), st.getPrefs(), st.getLast(), st.persistent()], [[], [], { name: '', cur: '', tab: '', size: 1, kind: 'all' }, null, true]);
  const id = 'A'.repeat(16), k = 'k'.repeat(22), me = `${NORA}.${k}`;
  st.putList([{ id, title: '<b>Sing</b>' }, { id, title: 'twice' }, { id: 'bad' }, null]);
  assert.deepStrictEqual(st.getList(), [{ id, title: 'Sing' }]);
  st.putJoin([{ id, k, title: 'T', me }, { id: 'B'.repeat(16), k, title: 'U', me: 'nonsense' }, { id: 'C'.repeat(16), k: 'short' }]);
  assert.deepStrictEqual(st.getJoin(), [{ id, k, title: 'T', me }, { id: 'B'.repeat(16), k, title: 'U', me: '' }]);
  st.putPrefs({ name: ' nora9 ', cur: id, tab: 'songs', size: 2, kind: 'festive', extra: 1 });
  assert.deepStrictEqual(st.getPrefs(), { name: 'nora', cur: id, tab: 'songs', size: 2, kind: 'festive' });
  st.putPrefs({ tab: 'vote', cur: 'x', size: 7, kind: '__proto__' });
  assert.deepStrictEqual(st.getPrefs(), { name: '', cur: '', tab: '', size: 1, kind: 'all' });
  st.putPrefs({ size: 0 }); assert.strictEqual(st.getPrefs().size, 0);
  const g = C.view(three(), 'guest', TOMAS);
  st.putLast(g, 5); assert.deepStrictEqual(st.getLast(), { g, at: 5 });
  st.putLast({ id: 'nope' }, 5); assert.deepStrictEqual(st.getLast().g.id, g.id, 'a copy that is not a sing is not kept');
  st.putLast({ ...g, set: 'x' }, 5); assert.ok(Array.isArray(st.getLast().g.set));
  mem[S.KEYS.last] = '{broken'; assert.strictEqual(st.getLast(), null);
  st.clearLast(); assert.ok(!(S.KEYS.last in mem));
  assert.deepStrictEqual(Object.values(S.KEYS), ['carol-list-v1', 'carol-join-v1', 'carol-prefs-v1', 'carol-last-v1']);
  assert.deepStrictEqual(S.TABS, ['sing', 'set', 'songs', 'more']);
  assert.strictEqual(S.cleanList(Array.from({ length: 50 }, (_, i) => ({ id: String(i).padStart(16, 'A'), title: 't' }))).length, S.MAX);
  // Storage that throws: everything still works, in memory.
  const dead = S.create({ setItem() { throw new Error('blocked'); }, getItem() { throw new Error('blocked'); }, removeItem() {} });
  dead.putPrefs({ name: 'Nora' });
  assert.deepStrictEqual([dead.getPrefs().name, dead.persistent()], ['Nora', false]);
  const src = read('public/app.js');
  assert.ok(!/localStorage|sessionStorage|indexedDB|document\.cookie/.test(src), 'the page touches storage only through carol-store.js');
});

test('every text colour holds 4.5:1 on its surface in both themes; the lab card’s two colours hold white text, stand 14+ in CIE Lab from every earlier card (20+ from the cards that demand it) and its emoji is on no other card - drop #87 on 2026-12-12; 44px targets; motion only when asked for; no gradients', () => {
  const css = read('public/app.css');
  const tokens = (block) => Object.fromEntries([...block.matchAll(/--([a-z0-9-]+):\s*(#[0-9a-f]{6})/gi)].map((m) => [m[1], m[2].toLowerCase()]));
  const light = tokens(css.slice(css.indexOf(':root {'), css.indexOf('@media (prefers-color-scheme: dark)')));
  const darkBlock = css.slice(css.indexOf(':root[data-theme="dark"]'));
  const dark = tokens(darkBlock.slice(0, darkBlock.indexOf('}')));
  assert.deepStrictEqual(tokens(css.slice(css.indexOf('@media (prefers-color-scheme: dark)'), css.indexOf(':root[data-theme="dark"]'))), dark, 'both dark blocks agree');
  assert.deepStrictEqual([light.bg, dark.bg, light.accent, dark.accent], ['#ffffff', '#000000', '#00184c', '#a9c4ff']);
  for (const [name, t] of [['light', light], ['dark', dark]]) {
    const ok = (fg, bg, min) => assert.ok(ratio(t[fg], t[bg]) >= (min || 4.5), `${name} ${fg} on ${bg}: ${ratio(t[fg], t[bg]).toFixed(2)}`);
    for (const fg of ['text', 'muted', 'link']) for (const bg of ['bg', 'card2', 'sheet']) ok(fg, bg);
    ok('accent-ink', 'accent'); ok('link', 'accent-bg'); ok('text', 'accent-bg'); ok('accent', 'accent-bg'); ok('bg', 'text'); ok('accent', 'bg'); ok('accent', 'sheet');
    for (const k of ['good', 'warn', 'bad']) { ok(k, `${k}-bg`); ok(k, 'bg'); ok(k, 'sheet'); }
    // The rule beside a verse, the brand dot and the meter are shapes, not text: 3:1 (a hairline less).
    ok('muted', 'bg', 3); ok('line2', 'bg', 1.3); ok('brand', 'bg', 3); ok('good', 'card2', 3); ok('accent', 'bg', 3);
  }
  const LAB = require('../../../lab');
  const lab = LAB.get('carol');
  assert.ok(lab, 'Carol is in lab.js');
  assert.deepStrictEqual([lab.dropped, lab.status, LAB.APPS.indexOf(lab) + 1], ['2026-12-12', 'testing', 87]);
  assert.deepStrictEqual([lab.color, lab.color2, light.brand], ['#00184c', '#8800b8', '#00184c']);
  assert.ok(ratio('#ffffff', lab.color) >= 4.5 && ratio('#ffffff', lab.color2) >= 4.5, 'the lab card colours hold white text');
  // 14+ from every card that existed when Carol dropped, and 20+ from each
  // card whose own test demands 20 of every other card. A later card
  // answers for its own distance.
  const STRICT = ['snug', 'ladle', 'spotted', 'reset', 'trek', 'stars', 'punch', 'arrivals', 'baste', 'doorbuster'];
  const mineAt = LAB.APPS.indexOf(lab);
  const VS = String.fromCharCode(0xFE0F);
  LAB.APPS.forEach((a, i) => {
    if (a.slug === 'carol') return;
    assert.notStrictEqual(a.emoji.split(VS).join(''), lab.emoji.split(VS).join(''), `${a.slug} has the same emoji`);
    if (i > mineAt) return;
    const min = STRICT.includes(a.slug) ? 20 : 14;
    for (const c of [a.color, a.color2]) for (const mine of [lab.color, lab.color2]) assert.ok(labDist(mine, c) >= min, `${mine} is ${labDist(mine, c).toFixed(1)} from ${a.slug}'s ${c}`);
  });
  // What the comment in lab.js says was measured.
  assert.ok([LAB.get('tells').color, LAB.get('tells').color2].some((c) => labDist(lab.color, c).toFixed(1) === '14.2'));
  assert.ok([LAB.get('yoink').color, LAB.get('yoink').color2].some((c) => labDist(lab.color2, c).toFixed(1) === '14.9'));
  assert.deepStrictEqual([ratio('#ffffff', lab.color).toFixed(2), ratio('#ffffff', lab.color2).toFixed(2)], ['17.00', '7.67']);
  assert.strictEqual(lab.features.length, 4);
  assert.ok(lab.blurb.includes(`${C.SONGS.length} carols`) || lab.blurb.includes('Twenty-four carols') || lab.blurb.includes('twenty-four carols'), 'the card counts the carols the book holds');
  assert.ok(read('public/icon.svg').includes(lab.color) && read('public/manifest.webmanifest').includes(lab.color));
  // Targets.
  assert.match(css, /\.btn \{[^}]*min-height: 48px/); assert.match(css, /\.btn\.small \{[^}]*min-height: 44px/);
  assert.match(css, /\.tabbar button \{[^}]*min-height: 48px/); assert.match(css, /\.input \{[^}]*min-height: 48px/);
  assert.match(css, /\.link-btn \{[^}]*min-height: 44px/); assert.match(css, /\.item \{[^}]*min-height: 56px/);
  assert.match(css, /\.seg button \{[^}]*min-height: 44px/); assert.match(css, /\.gbtn \{[^}]*min-height: 44px/);
  assert.match(css, /\.ibtn \{[^}]*width: 44px; height: 44px/); assert.match(css, /\.leadbar \.btn \{ min-height: 56px; \}/);
  assert.match(css, /button\.part \{[^}]*min-height: 44px/);
  assert.match(css, /body \{[^}]*overflow-x: hidden/);
  // The words come in three sizes, and the smallest is still bigger than body text.
  assert.match(css, /\.z0 \.ln \{ font-size: 1\.0625rem; \}/); assert.match(css, /\.z2 \.ln \{ font-size: 1\.5rem; \}/);
  // Motion: every animation and transition sits inside the no-preference block.
  const start = css.indexOf('@media (prefers-reduced-motion: no-preference)');
  const end = css.indexOf('@media print');
  assert.ok(start > 0 && end > start);
  const outside = css.slice(0, start) + css.slice(end);
  assert.ok(!/\b(animation|transition)\s*:/.test(outside) && !/@keyframes/.test(outside), 'motion outside the no-preference block');
  assert.ok(/animation: thump/.test(css.slice(start, end)));
  assert.ok(!/gradient\(/.test(css) && !/@import|url\(/.test(css), 'no gradients, nothing fetched');
  assert.ok(!/font-family:/.test(css), 'system fonts only');
  // The page scrolls to the verse smoothly only when motion is welcome.
  assert.ok(read('public/app.js').includes("behavior: first || calm() ? 'auto' : 'smooth'"));
  // Nothing left over from the scaffold this was built on, or the drop before.
  for (const f of ['public/app.css', 'public/app.js', 'public/index.html', 'public/carol-core.js', 'public/carol-store.js', 'public/songs.js', 'public/demo.js', 'public/sw.js', 'public/manifest.webmanifest', 'server.js', 'lib/sings.js', 'lib/store.js', 'package.json', 'CLAUDE.md']) assert.ok(!/\bbak(e|er|ers|ing)\b|snickerdoodle|allergen|\brecipes?\b|\bvotes?\b|\bswaps?\b|dozen|1099|W-9|payee|contractor/i.test(f === 'CLAUDE.md' ? read(f).replace(/It is \*\*not a repeat\*\*[\s\S]*?\n\n/, '') : read(f)), `${f} still talks about the last drop`);
});

test('the page’s promises: no inline script, handler or style attribute anywhere; every script and style is this app’s own; the verify banner is wired; the worker keeps every file the page loads - the songbook among them - and never the API; both keys travel in headers, never in a URL', () => {
  const html = read('public/index.html');
  assert.ok(!/<script(?![^>]*\bsrc=)/i.test(html), 'an inline script');
  assert.ok(!/\son[a-z]+\s*=/i.test(html) && !/\sstyle\s*=/i.test(html) && !/<style/i.test(html));
  const srcs = [...html.matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]);
  assert.deepStrictEqual(srcs, ['songs.js', 'carol-core.js', 'demo.js', 'carol-store.js', 'qr.js', 'passkey-client.js', 'verify-banner.js', 'app.js']);
  assert.ok(html.includes('<script src="verify-banner.js" data-mount="api/auth" defer></script>'));
  for (const m of html.replace(/<!-- lab:og[\s\S]*?\/lab:og -->/, '').matchAll(/(?:href|src)="([^"]+)"/g)) assert.ok(!/^(https?:)?\/\//.test(m[1]) && !m[1].startsWith('/'), `${m[1]} is not relative`);
  const js = read('public/app.js');
  assert.ok(!/style\s*=|\.style\.|setAttribute\('style|\son[a-z]+=|innerHTML\s*=\s*[^;]*<script/i.test(js), 'the page writes a style or a handler');
  assert.ok(!/geolocation|getUserMedia|Notification|navigator\.contacts|eval\(|new Function|MediaRecorder/.test(js), 'the note is played, nothing is ever listened to');
  assert.match(js, /navigator\.serviceWorker\.register\('sw\.js', \{ scope: '\.\/' \}\)/);
  assert.match(js, /var BASE = new URL\('\.', document\.baseURI\)\.pathname;/);
  assert.ok(!/fetch\(['"]\//.test(js), 'a URL that is not relative to BASE');
  // The link's key and the singer's own key go in headers; the link comes out of the address bar.
  assert.ok(js.includes("var h = { 'X-Carol-Link': link.k }; if (link.me) h['X-Carol-Me'] = link.me; return h;") && js.includes("history.replaceState(null, '', BASE + '#sing');"));
  assert.ok(!/api\/s\/[^'"]*\+[^;]*\.(k|me)\b/.test(js), 'a key is never put in a URL');
  // A link opened in a tab that already has the page open fires popstate and then hashchange; the second must not drop the link's key while the sing is loading (found in the browser, 2026-12-10, in the app this one was built on).
  assert.ok(js.includes("state.opening = link.id;") && js.includes("if (state.opening) return;") && js.includes("state.opening = ''; state.link = link;"));
  assert.ok(js.indexOf('if (state.opening) return;') > js.indexOf('if (link) { enterJoin(link); return; }') && js.indexOf('if (state.opening) return;') < js.indexOf('state.g = null; state.demo = null; state.link = null;'));
  const sw = read('public/sw.js');
  const shell = JSON.parse(/var SHELL = (\[[^\]]+\]);/.exec(sw)[1].replace(/'/g, '"'));
  for (const f of [...srcs, 'app.css', 'icon.svg', 'manifest.webmanifest']) assert.ok(shell.includes(f), `${f} is not kept for offline`);
  for (const f of shell.slice(1)) assert.ok(fs.existsSync(path.join(ROOT, 'public', f)), `${f} does not exist`);
  assert.ok(sw.includes("rel.indexOf('api/') === 0") && sw.includes("k.indexOf('carol-') === 0"));
  const man = JSON.parse(read('public/manifest.webmanifest'));
  assert.deepStrictEqual([man.start_url, man.scope, man.name], ['./', './', 'Carol']);
  // Every tab in the markup is one the store knows: four in the header, four in the pill.
  const tabs = [...html.matchAll(/data-act="tab" data-tab="([a-z]+)"/g)].map((m) => m[1]);
  assert.deepStrictEqual(tabs, [...S.TABS, ...S.TABS]);
  // Every data-act the page writes has a branch in the one click listener.
  const acts = new Set([...(html + js).matchAll(/data-act="([a-z]+)"/g)].map((m) => m[1]));
  assert.ok(acts.size >= 35, String(acts.size));
  for (const a of acts) assert.ok(js.includes(`a === '${a}'`), `nothing handles data-act="${a}"`);
  // Every action the page sends is one the door knows - and the page sends them all.
  const core = read('public/carol-core.js');
  const sent = new Set([...js.matchAll(/\{ t: '([a-z]+)'/g)].map((m) => m[1]));
  if (/d\.t = 'details'/.test(js)) sent.add('details');
  assert.deepStrictEqual([...sent].sort(), ['ask', 'details', 'drop', 'go', 'join', 'move', 'name', 'phase', 'pitch', 'relink', 'remove', 'song', 'verses']);
  for (const t of sent) assert.ok(core.includes(`case '${t}':`), `no rule for ${t}`);
  assert.strictEqual((core.match(/case '[a-z]+': \{/g) || []).length, sent.size, 'a rule the page never uses');
  // Every class the page writes for this app exists in the stylesheet.
  const css = read('public/app.css');
  for (const c of ['now', 'what', 'how', 'meter', 'track', 'fill', 'row', 'picks', 'gbtn', 'chip', 'fin', 'bow', 'who', 'qrbox', 'addbar', 'ribbon', 'steps', 'first', 'seg', 'empty', 'quietline', 'lyr', 'part', 'lb', 'ln', 'on', 'all', 'z0', 'z1', 'z2', 'leadbar', 'next', 'noterow', 'nt', 'ord', 'ibtn', 'cur', 'search', 'sizer', 'credit']) assert.ok(new RegExp(`\\.${c}[ .{:,\\[]`).test(css), `.${c} has no style`);
  // Next is a real button that says where it goes, and the verse being sung is marked for a screen reader too.
  assert.ok(js.includes('data-act="step" data-to="next">\' + (s.next.song ? \'Next song: \' : \'Next: \')') && js.includes('aria-current="true"'));
  // The screen is kept awake only while the singing is on and the page is showing.
  assert.ok(js.includes("navigator.wakeLock.request('screen')") && js.includes("state.g.phase === 'live' && state.view === 'sing' && document.visibilityState === 'visible'"));
  // A phone follows faster while the singing is on.
  assert.ok(js.includes('var POLL_MS = 8000, POLL_WAIT_MS = 4000, POLL_LIVE_MS = 2500;') && js.includes("state.g.phase === 'live' ? POLL_LIVE_MS : (state.g.phase === 'plan' && state.view === 'sing' ? POLL_WAIT_MS : POLL_MS)"));
  assert.strictEqual(typeof QR.svg, 'function');
});

test('the copy and the switches: no model is called and none is claimed; the page says what is kept, that a change needs a signal, that the note is only a place to start and that nothing newer than 1910 is in the book; CAROL_MEMORY is refused on Cloud Run', () => {
  const server = read('server.js');
  assert.ok(!/anthropic|messages\.create|LAB_AI_GUARD|requireBudget/i.test(server.replace(/\/\/.*$/gm, '')), 'Carol calls no model');
  const pkg = JSON.parse(read('package.json'));
  assert.deepStrictEqual(Object.keys(pkg.dependencies).sort(), ['@google-cloud/firestore', '@simplewebauthn/server', 'express']);
  assert.match(pkg.scripts.test, /REQUIRE_VERIFIED_FOR_FREE_AI=0/);
  assert.strictEqual(pkg.name, 'carol');
  const js = read('public/app.js');
  assert.ok(!/\bAI\b|Claude|\bsmart\b|optimal|generated/i.test(js.replace(/\/\*[\s\S]*?\*\//, '')), 'the page claims no AI');
  for (const line of ['It never asks for an email, a phone number or an address.', 'A change needs a signal - changes are not saved up for later.', 'Nothing is sent to anyone - you send the link yourself.', 'An example with made-up neighbours', 'The note is a place to start, in a key most groups can manage - whoever leads can move it.', 'Every carol here was in print before 1910; nothing newer is in the book, on purpose.', 'Following along needs no name', 'nobody but you can move it or change the set list', 'Every carol is still in the Songbook.']) assert.ok(js.includes(line), `the page does not say: ${line}`);
  assert.ok(js.includes(' days deletes itself') && C.LIMITS.keepDays === 30);
  assert.ok(!/name="(address|email|phone)"/.test(js.replace(/name="email" type="email"/, '')), 'only the account sheet has an email field');
  const r = spawnSync(process.execPath, ['-e', "require('./lib/store')"], { cwd: ROOT, env: { ...process.env, CAROL_MEMORY: '1', K_SERVICE: 'challenge' }, encoding: 'utf8' });
  assert.notStrictEqual(r.status, 0); assert.match(r.stderr, /refused on Cloud Run/);
  const md = read('CLAUDE.md');
  for (const word of ['everyday', 'No model', 'carol_k', 'sings/<id>', 'X-Carol-Link', 'X-Carol-Me', 'Not built', 'public domain', 'Ajar', 'songs.js', 'wake lock']) assert.ok(md.includes(word), `CLAUDE.md does not mention ${word}`);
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
// The server stands on the evening of Saturday, December 12, 2026.
let tick = 0;
clock.now = () => NOW + (++tick);
const NEW = (over) => ({ name: 'Nora', title: 'Birch Lane carol walk', when: '2026-12-19', pack: 'known', ...(over || {}) });
async function start(over, host) {
  host = host || client();
  const r = await host('POST', '/api/sings', NEW(over));
  assert.strictEqual(r.status, 200, r.text);
  return { host, id: r.data.id, g: r.data.g, me: r.data.g.me };
}
const actOn = (sw, action) => sw.host('POST', `/api/h/${sw.id}/act`, { action });
const viewOf = async (sw) => (await sw.host('GET', `/api/h/${sw.id}`)).data.g;
const GONE = 'This sing isn’t here any more. It may have been deleted, or the link was replaced.';
/** A phone that opened the sing's link; once it adds a name it keeps its own key. */
function guest(sw, share) {
  const c = client();
  const p = { c, me: '', sid: '' };
  const h = () => ({ 'X-Carol-Link': share || sw.g.share, ...(p.me ? { 'X-Carol-Me': p.me } : {}) });
  p.get = (q) => c('GET', `/api/s/${sw.id}${q || ''}`, undefined, h());
  p.act = (action) => c('POST', `/api/s/${sw.id}/act`, { action }, h());
  p.join = async (name) => {
    const r = await p.act({ t: 'join', name });
    assert.strictEqual(r.status, 200, r.text);
    p.me = r.data.me; p.sid = r.data.g.me;
    return r;
  };
  return p;
}

test('signed out: the page, its headers and the health check answer; nothing needs an account; an unknown API path is a 404 in JSON', async () => {
  const c = client();
  const page = await c('GET', '/');
  assert.strictEqual(page.status, 200); assert.ok(page.text.includes('<title>Carol - carolling without the song sheets</title>'));
  assert.match(page.headers.get('content-security-policy'), /script-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors/);
  assert.strictEqual(page.headers.get('x-content-type-options'), 'nosniff'); assert.strictEqual(page.headers.get('referrer-policy'), 'no-referrer');
  assert.deepStrictEqual((await c('GET', '/api/health')).data, { ok: true, store: 'memory' });
  assert.deepStrictEqual((await c('GET', '/api/me')).data, { signedIn: false });
  for (const f of ['app.js', 'app.css', 'songs.js', 'carol-core.js', 'carol-store.js', 'demo.js', 'qr.js', 'verify-banner.js', 'passkey-client.js', 'icon.svg', 'manifest.webmanifest']) assert.strictEqual((await c('GET', `/${f}`)).status, 200, f);
  const sw = await c('GET', '/sw.js'); assert.strictEqual(sw.headers.get('cache-control'), 'no-cache');
  assert.strictEqual((await c('GET', '/some/deep/link')).status, 200, 'any other path is the page');
  const nope = await c('GET', '/api/nope'); assert.deepStrictEqual([nope.status, nope.data], [404, { error: 'Not found.' }]);
  assert.strictEqual((await c('GET', '/api/mine')).status, 401);
  assert.deepStrictEqual(Object.keys(c.cookies), [], 'looking around sets no cookie');
});

test('writes come from this page: another site’s request is a 403, a form post a 415 - before anything is read', async () => {
  const c = client();
  for (const h of [{ 'Sec-Fetch-Site': 'cross-site' }, { 'Sec-Fetch-Site': 'same-site' }, { Origin: 'https://evil.example' }, { Origin: 'null' }]) {
    const r = await c('POST', '/api/sings', NEW(), h);
    assert.deepStrictEqual([r.status, r.data.error], [403, 'That came from another site.'], JSON.stringify(h));
  }
  const form = await c('POST', '/api/sings', 'name=Nora', { 'Content-Type': 'application/x-www-form-urlencoded' });
  assert.strictEqual(form.status, 415);
  const sw = await start();
  const cross = await sw.host('POST', `/api/h/${sw.id}/act`, { action: { t: 'phase', to: 'live' } }, { 'Sec-Fetch-Site': 'cross-site' });
  assert.strictEqual(cross.status, 403);
  const p = guest(sw);
  assert.strictEqual((await p.c('POST', `/api/s/${sw.id}/act`, { action: { t: 'join', name: 'Eve' } }, { 'X-Carol-Link': sw.g.share, Origin: 'https://evil.example' })).status, 403);
  assert.strictEqual((await sw.host('DELETE', `/api/h/${sw.id}`, undefined, { Origin: 'https://evil.example' })).status, 403);
  assert.deepStrictEqual(Object.keys(c.cookies), []);
  assert.strictEqual((await viewOf(sw)).t, '1');
  const ok = await c('POST', '/api/sings', NEW(), { 'Sec-Fetch-Site': 'same-origin', Origin: base.replace(/\/carol$/, '') });
  assert.strictEqual(ok.status, 200);
});

test('starting a sing: no account, a first name, a name for it and a set to start from; whoever starts it leads it; the key is an HttpOnly cookie on this app’s path, given only once everything was accepted; a posted host, link, version, phase, singers, set list or place is ignored', async () => {
  const c = client();
  for (const [body, re] of [[NEW({ name: '' }), /first name/], [NEW({ name: `x${AT}y.co` }), /first name/], [NEW({ title: 'see www.x.example' }), /No links/], [NEW({ when: '2026-02-30' }), /not a day on the calendar/]]) {
    const r = await c('POST', '/api/sings', body);
    assert.strictEqual(r.status, 400, r.text); assert.match(r.data.error, re);
    assert.deepStrictEqual(r.set, [], 'a refusal sets no cookie');
  }
  const sw = await start({ host: { name: 'Eve', keyHash: 'x', owner: 'y', sid: SID(7) }, share: 'k'.repeat(22), v: 99, phase: 'live', id: 'A'.repeat(16), singers: { [SID(7)]: { name: 'Eve' } }, set: [{ id: IID(1), s: 'twelve', n: 0, tr: 0 }], pos: { i: IID(1), p: 3 }, sung: { [IID(1)]: 1 }, createdAt: 'x' }, c);
  assert.match(sw.host.cookies.carol_k, /^[A-Za-z0-9_-]{22}$/);
  const r2 = await client()('POST', '/api/sings', NEW());
  assert.match(r2.set[0], /^carol_k=[A-Za-z0-9_-]{22}; Path=\/carol\/; Max-Age=34560000; SameSite=Lax; HttpOnly$/);
  const g = sw.g;
  assert.deepStrictEqual([g.role, g.title, g.when, g.phase, g.host.name, g.t, Object.keys(g.singers), g.pos, g.sung, g.set.map((it) => it.s)], ['host', 'Birch Lane carol walk', '2026-12-19', 'plan', 'Nora', '1', [g.me], null, {}, SONGS.PACKS.known]);
  assert.ok(C.isSingId(sw.id) && sw.id !== 'A'.repeat(16) && C.isKey(g.share) && g.share !== 'k'.repeat(22) && C.isSid(g.me) && g.me !== SID(7) && g.host.sid === g.me);
  assert.ok(g.set.every((it) => C.isItemId(it.id) && it.n === 0 && it.tr === 0) && new Set(g.set.map((it) => it.id)).size === 8);
  assert.deepStrictEqual(g.singers[g.me], { name: 'Nora', ask: '', at: g.singers[g.me].at });
  assert.deepStrictEqual(await viewOf(sw), g);
  const same = await sw.host('GET', `/api/h/${sw.id}?since=${g.t}`);
  assert.deepStrictEqual(same.data, { same: true, t: g.t });
  assert.strictEqual(same.headers.get('cache-control'), 'no-store'); assert.strictEqual(same.headers.get('x-robots-tag'), 'noindex, nofollow');
  // Nothing but a name: the defaults. The other sets; a made-up one is the usual one.
  const bare = await client()('POST', '/api/sings', { name: 'Nora' });
  assert.deepStrictEqual([bare.data.g.title, bare.data.g.when, bare.data.g.set.length], ['Carol singing', '', 8]);
  assert.deepStrictEqual((await start({ pack: 'festive' })).g.set.map((it) => it.s), SONGS.PACKS.festive);
  assert.deepStrictEqual((await start({ pack: 'none' })).g.set, []);
  assert.deepStrictEqual((await start({ pack: '__proto__' })).g.set.map((it) => it.s), SONGS.PACKS.known);
});

test('an evening over HTTP: two phones open the link and follow with no name; one adds a name and asks for a carol, the leader adds it; the leader starts, taps on, and each phone is sent the new place - or "nothing moved"; the last song, and it is done', async () => {
  const sw = await start();
  const tomas = guest(sw), mei = guest(sw);
  let r = await tomas.get();
  assert.deepStrictEqual([r.status, r.data.g.role, r.data.g.me, r.data.g.phase, r.data.g.set.length, 'share' in r.data.g], [200, 'guest', '', 'plan', 8, false]);
  assert.strictEqual(r.headers.get('cache-control'), 'no-store'); assert.strictEqual(r.headers.get('x-robots-tag'), 'noindex, nofollow');
  // Asking takes a name.
  r = await tomas.act({ t: 'ask', song: 'tree' });
  assert.deepStrictEqual([r.status, r.data.error], [403, 'Add your first name first, so the leader knows who asked.']);
  const j = await tomas.join('Tomas');
  assert.match(j.data.me, /^s[0-9a-f]{16}\.[A-Za-z0-9_-]{22}$/);
  assert.strictEqual(j.data.g.me, tomas.sid);
  r = await tomas.act({ t: 'ask', song: 'tree' });
  assert.deepStrictEqual([r.status, r.data.g.singers[tomas.sid].ask, 'me' in r.data], [200, 'tree', false]);
  r = await tomas.act({ t: 'ask', song: 'jingle' });
  assert.deepStrictEqual([r.status, r.data.code], [409, 'listed']);
  // The leader sees who asked, and adds it.
  let g = await viewOf(sw);
  assert.deepStrictEqual(C.state(g, TODAY).asks.map((a) => [a.song.id, a.names]), [['tree', ['Tomas']]]);
  r = await actOn(sw, { t: 'song', song: 'tree' });
  assert.deepStrictEqual([r.status, r.data.g.set.length, r.data.g.set[8].s, r.data.g.singers[tomas.sid].ask], [200, 9, 'tree', '']);
  assert.strictEqual((await actOn(sw, { t: 'song', song: 'tree' })).status, 409);
  const first = r.data.g.set[0], second = r.data.g.set[1];
  // Before the start nobody is sent a place.
  assert.strictEqual((await mei.get()).data.g.pos, null);
  r = await actOn(sw, { t: 'phase', to: 'live' });
  assert.deepStrictEqual([r.status, r.data.g.phase, r.data.g.pos], [200, 'live', { i: first.id, p: 0 }]);
  r = await mei.get();
  assert.deepStrictEqual([r.data.g.phase, r.data.g.pos, r.data.g.sung], ['live', { i: first.id, p: 0 }, { [first.id]: 1 }]);
  const t0 = r.data.g.t;
  assert.deepStrictEqual((await mei.get(`?since=${t0}`)).data, { same: true, t: t0 });
  r = await actOn(sw, { t: 'go', item: first.id, p: 1 });
  assert.deepStrictEqual([r.status, r.data.g.pos], [200, { i: first.id, p: 1 }]);
  const again = await actOn(sw, { t: 'go', item: first.id, p: 1 });
  assert.strictEqual(again.data.g.t, r.data.g.t, 'the same place twice moves nothing');
  r = await mei.get(`?since=${t0}`);
  assert.deepStrictEqual([r.data.g.pos, C.state(r.data.g, TODAY).cur.part.label], [{ i: first.id, p: 1 }, 'Chorus']);
  await actOn(sw, { t: 'go', item: second.id, p: 0 });
  r = await tomas.get();
  assert.deepStrictEqual([C.state(r.data.g, TODAY).cur.item.song.id, Object.keys(r.data.g.sung).length], ['deck', 2]);
  // A verse that is not there, and a song that is not on the list.
  assert.deepStrictEqual([(await actOn(sw, { t: 'go', item: second.id, p: 9 })).status, (await actOn(sw, { t: 'go', item: IID(1), p: 0 })).status], [409, 404]);
  r = await actOn(sw, { t: 'phase', to: 'done' });
  assert.strictEqual(r.data.g.phase, 'done');
  r = await mei.get();
  assert.deepStrictEqual([r.data.g.phase, C.sungText(r.data.g)], ['done', 'Birch Lane carol walk - what we sang\n1. Jingle Bells\n2. Deck the Halls']);
  assert.strictEqual((await actOn(sw, { t: 'go', item: first.id, p: 0 })).status, 409);
});

test('the link lets a phone follow and add a name - never the set list, the leader’s place, the details, the link, deleting it, or anyone else’s row; a singer’s id without their key is just a reader; no key, a wrong key and a replaced key are the same 404', async () => {
  const sw = await start();
  const tomas = guest(sw), mei = guest(sw);
  await tomas.join('Tomas'); await mei.join('Mei');
  const item = sw.g.set[0].id;
  for (const a of [{ t: 'song', song: 'tree' }, { t: 'drop', item }, { t: 'move', item, by: 1 }, { t: 'verses', item, n: 1 }, { t: 'pitch', item, tr: 2 }, { t: 'phase', to: 'live' }, { t: 'go', item, p: 1 }, { t: 'details', title: 'Mine now' }, { t: 'relink' }]) {
    const r = await tomas.act(a);
    assert.deepStrictEqual([r.status, r.data.error], [403, 'Only whoever is leading can do that.'], a.t);
  }
  assert.strictEqual((await tomas.act({ t: 'name', sid: mei.sid, name: 'Nope' })).status, 403);
  assert.strictEqual((await tomas.act({ t: 'remove', sid: mei.sid })).status, 403);
  assert.strictEqual((await tomas.act({ t: 'remove', sid: sw.me })).status, 403);
  assert.strictEqual((await tomas.c('DELETE', `/api/s/${sw.id}`, undefined, { 'X-Carol-Link': sw.g.share })).status, 404, 'there is no such route');
  // Mei's id with no key, with Tomas's key, with a made-up key: a reader, who cannot ask.
  for (const me of [mei.sid, `${mei.sid}.${tomas.me.split('.')[1]}`, `${mei.sid}.${'x'.repeat(22)}`]) {
    const r = await client()('POST', `/api/s/${sw.id}/act`, { action: { t: 'ask', song: 'tree' } }, { 'X-Carol-Link': sw.g.share, 'X-Carol-Me': me });
    assert.strictEqual(r.status, 403, me);
    const v = await client()('GET', `/api/s/${sw.id}`, undefined, { 'X-Carol-Link': sw.g.share, 'X-Carol-Me': me });
    assert.deepStrictEqual([v.status, v.data.g.me], [200, '']);
  }
  assert.strictEqual((await viewOf(sw)).singers[mei.sid].ask, '');
  // Their own row is theirs.
  assert.strictEqual((await mei.act({ t: 'name', sid: mei.sid, name: 'Mei-Lin' })).data.g.singers[mei.sid].name, 'Mei-Lin');
  // No key, a wrong key, a key in the address.
  for (const h of [{}, { 'X-Carol-Link': 'x'.repeat(22) }, { 'X-Carol-Link': 'short' }]) {
    const r = await client()('GET', `/api/s/${sw.id}`, undefined, h);
    assert.deepStrictEqual([r.status, r.data], [404, { error: GONE, code: 'gone' }]);
  }
  assert.strictEqual((await client()('GET', `/api/s/${sw.id}?k=${sw.g.share}`)).status, 404, 'the key is read from the header only');
  // The leader replaces the link: the old one is dead, a singer's own key still works with the new one.
  const fresh = (await actOn(sw, { t: 'relink' })).data.g.share;
  assert.ok(C.isKey(fresh) && fresh !== sw.g.share);
  assert.strictEqual((await tomas.get()).status, 404);
  const back = guest(sw, fresh); back.me = tomas.me;
  const v = await back.get();
  assert.deepStrictEqual([v.status, v.data.g.me], [200, tomas.sid]);
  // Leaving: the name goes, and the key with it.
  const left = await back.act({ t: 'remove', sid: tomas.sid });
  assert.deepStrictEqual([left.status, left.data.g.me, tomas.sid in left.data.g.singers], [200, '', false]);
  assert.strictEqual((await back.act({ t: 'ask', song: 'tree' })).status, 403);
});

test('many taps at once: twenty phones add a name at once and all twenty are in, each with a key of its own; the same carol added twenty times is on the list once; twenty taps on Next are one step', async () => {
  const sw = await start();
  const phones = Array.from({ length: 20 }, () => guest(sw));
  const joined = await Promise.all(phones.map((p, i) => p.act({ t: 'join', name: `Singer ${String.fromCharCode(65 + i)}` })));
  assert.ok(joined.every((r) => r.status === 200));
  assert.strictEqual(new Set(joined.map((r) => r.data.me)).size, 20);
  let g = await viewOf(sw);
  assert.strictEqual(Object.keys(g.singers).length, 21);
  const adds = await Promise.all(Array.from({ length: 20 }, () => actOn(sw, { t: 'song', song: 'tree' })));
  assert.deepStrictEqual([adds.filter((r) => r.status === 200).length, adds.filter((r) => r.status === 409).length], [1, 19]);
  g = await viewOf(sw);
  assert.strictEqual(g.set.filter((it) => it.s === 'tree').length, 1);
  await actOn(sw, { t: 'phase', to: 'live' });
  const before = Number((await viewOf(sw)).t);
  const taps = await Promise.all(Array.from({ length: 20 }, () => actOn(sw, { t: 'go', item: g.set[0].id, p: 1 })));
  assert.ok(taps.every((r) => r.status === 200));
  g = await viewOf(sw);
  assert.deepStrictEqual([g.pos, Number(g.t)], [{ i: g.set[0].id, p: 1 }, before + 1]);
});

test('only whoever started it leads it: a stranger - with no cookie, another sing’s cookie or a made-up one - gets the same 404 for reading, changing and deleting', async () => {
  const sw = await start(), other = await start();
  const fake = client(); fake.cookies.carol_k = 'x'.repeat(22);
  for (const c of [client(), other.host, fake]) {
    for (const [m, p, b] of [['GET', `/api/h/${sw.id}`], ['POST', `/api/h/${sw.id}/act`, { action: { t: 'relink' } }], ['DELETE', `/api/h/${sw.id}`], ['POST', `/api/h/${sw.id}/keep`, {}]]) {
      const r = await c(m, p, b);
      assert.ok(r.status === 404 || (p.endsWith('/keep') && r.status === 401), `${m} ${p} -> ${r.status}`);
      if (r.status === 404) assert.deepStrictEqual(r.data, { error: GONE, code: 'gone' });
    }
  }
  assert.strictEqual((await viewOf(sw)).t, '1');
});

test('the same 404, word for word, for an id that never was, a malformed one, one that is not yours and one that expired - and the read that finds an expired one deletes it; the leader deletes one at once and the link dies with it', async () => {
  const sw = await start(), c = client();
  for (const id of ['AAAAbbbbCCCCdddd', 'short', '__proto__', 'a'.repeat(200), sw.id]) {
    const r = await c('GET', `/api/h/${encodeURIComponent(id)}`);
    assert.deepStrictEqual([r.status, r.data], [404, { error: GONE, code: 'gone' }], id);
  }
  const old = await start();
  const p = guest(old);
  const doc = await store.get('sings', old.id);
  const { id: _id, ...body } = doc;
  await store.set('sings', old.id, { ...body, updatedAt: new Date(NOW - 31 * DAY).toISOString() });
  const gone = await p.get();
  assert.deepStrictEqual([gone.status, gone.data.error], [404, GONE]);
  assert.strictEqual(await store.get('sings', old.id), null, 'the read that found it deleted it');
  assert.strictEqual((await old.host('GET', `/api/h/${old.id}`)).status, 404);
  const fresh = await start();
  const d2 = await store.get('sings', fresh.id);
  const { id: _i2, ...b2 } = d2;
  await store.set('sings', fresh.id, { ...b2, updatedAt: new Date(NOW - 29 * DAY).toISOString() });
  assert.strictEqual((await fresh.host('GET', `/api/h/${fresh.id}`)).status, 200);
  const p2 = guest(sw);
  assert.deepStrictEqual((await sw.host('DELETE', `/api/h/${sw.id}`)).data, { ok: true });
  assert.deepStrictEqual([(await sw.host('GET', `/api/h/${sw.id}`)).status, (await p2.get()).status], [404, 404]);
});

test('the limiters: thirty distinct wrong ids or links and an address waits, even with the right one (the same dead id over and over is not guessing); ten new sings an address an hour', async () => {
  const sw = await start();
  const ip = '198.51.100.7', c = client(ip);
  for (let i = 0; i < 40; i++) assert.strictEqual((await c('GET', '/api/h/AAAAbbbbCCCCdddd')).status, 404, 'the same dead id is not guessing');
  for (let i = 0; i < LIMITS.missesPerIp - 1; i++) {
    const r = await c('GET', `/api/s/${sw.id}`, undefined, { 'X-Carol-Link': `${String(i).padStart(4, '0')}${'A'.repeat(18)}` });
    assert.strictEqual(r.status, 404, String(i));
  }
  const blocked = await c('GET', `/api/s/${sw.id}`, undefined, { 'X-Carol-Link': sw.g.share });
  assert.deepStrictEqual([blocked.status, blocked.data.error], [429, 'Too many wrong links from here. Try again in a few minutes.']);
  assert.strictEqual((await guest(sw).get()).status, 200, 'another address is not held up');
  const maker = client('198.51.100.8');
  for (let i = 0; i < LIMITS.singsPerIp; i++) assert.strictEqual((await maker('POST', '/api/sings', NEW())).status, 200);
  const eleventh = await maker('POST', '/api/sings', NEW());
  assert.deepStrictEqual([eleventh.status, eleventh.data.error], [429, 'That’s 10 sings from here this hour. Try again later.']);
  assert.deepStrictEqual([LIMITS.writesPerSing, LIMITS.writesPerIp, LIMITS.kept], [400, 900, 30]);
});

test('hostile input: a huge body is a 413, broken JSON a 400, markup never comes back, and ids that look like object keys are just refused', async () => {
  const sw = await start();
  const big = await actOn(sw, { t: 'details', title: 'x'.repeat(40000) });
  assert.deepStrictEqual([big.status, big.data.error], [413, 'That is too much to send at once.']);
  const broken = await sw.host('POST', `/api/h/${sw.id}/act`, '{"action": ');
  assert.deepStrictEqual([broken.status, broken.data.error], [400, 'That request could not be read.']);
  const item = sw.g.set[0].id;
  for (const action of [null, 'join', 7, [], { t: '__proto__' }, { t: 'constructor' }, { t: 'song', song: '__proto__' }, { t: 'song', song: { length: 6 } }, { t: 'song', song: ['jingle'] }, { t: 'drop', item: '__proto__' }, { t: 'drop', item: { length: 9 } }, { t: 'move', item: 'constructor', by: 1 }, { t: 'move', item, by: '__proto__' }, { t: 'verses', item, n: {} }, { t: 'pitch', item, tr: [9] }, { t: 'go', item: 'toString', p: 0 }, { t: 'remove', sid: 'toString' }, { t: 'phase', to: '__proto__' }, { t: 'details', title: '<script>alert(1)</script>' }, { t: 'details', title: `write to pip${AT}example.com` }, { t: 'name', sid: sw.me, name: { toString: 1 } }, { t: 'ask', song: 'hasOwnProperty' }]) {
    const r = await actOn(sw, action);
    assert.ok([400, 404, 409].includes(r.status), `${JSON.stringify(action)} -> ${r.status}`);
  }
  let r = await actOn(sw, { t: 'details', title: `Birch${RLO} Lane${ZW}`, when: '', extra: { a: 1 }, phase: 'done', share: 'x' });
  assert.deepStrictEqual([r.status, r.data.g.title, r.data.g.when, r.data.g.phase], [200, 'Birch Lane', '', 'plan']);
  r = await actOn(sw, { t: 'name', sid: sw.me, name: '<b>Nora</b>' });
  assert.strictEqual(r.status, 400);
  assert.ok(!JSON.stringify(await viewOf(sw)).includes('<'));
  assert.strictEqual((await viewOf(sw)).t, '2', 'nothing refused was half-written');
  assert.deepStrictEqual({}.polluted, undefined);
});

test('signed in (free): the leader keeps a sing on their account and leads it from another phone; nothing is filed under the account id or the email', async () => {
  const sw = await start();
  await register('nora', sw.host);
  assert.deepStrictEqual((await sw.host('GET', '/api/me')).data, { signedIn: true, email: mail('nora'), keep: true });
  assert.deepStrictEqual((await sw.host('POST', `/api/h/${sw.id}/keep`, {})).data, { ok: true });
  const phone2 = client();
  assert.strictEqual((await phone2('POST', '/api/auth/login', { email: mail('nora'), password: 'a long enough password' })).status, 200);
  assert.deepStrictEqual((await phone2('GET', '/api/mine')).data.list.map((x) => [x.id, x.title]), [[sw.id, 'Birch Lane carol walk']]);
  const g = (await phone2('GET', `/api/h/${sw.id}`)).data.g;
  assert.deepStrictEqual([g.role, g.me], ['host', sw.me]);
  assert.strictEqual(g.t, sw.g.t, 'keeping it changed nothing anyone is shown');
  assert.strictEqual((await phone2('POST', `/api/h/${sw.id}/act`, { action: { t: 'phase', to: 'live' } })).status, 200);
  const eve = await register('eve');
  assert.strictEqual((await eve('GET', `/api/h/${sw.id}`)).status, 404);
  assert.strictEqual((await eve('POST', `/api/h/${sw.id}/keep`, {})).status, 404);
  assert.deepStrictEqual((await eve('GET', '/api/mine')).data.list, []);
  const dump = store._dump();
  assert.ok(!dump.includes(mail('nora')) && !dump.includes('nora%40') && !dump.includes(Buffer.from(mail('nora')).toString('base64url')), 'the email (or the id made from it) is in the app’s own store');
  assert.deepStrictEqual((await phone2('DELETE', `/api/mine/${sw.id}`)).data, { ok: true });
  assert.deepStrictEqual((await phone2('GET', '/api/mine')).data.list, []);
  assert.strictEqual((await phone2('DELETE', '/api/mine/nope')).status, 400);
  await sw.host('POST', `/api/h/${sw.id}/keep`, {});
  await sw.host('DELETE', `/api/h/${sw.id}`);
  assert.deepStrictEqual((await sw.host('GET', '/api/mine')).data.list, []);
});

test('what the store holds: sings and the accounts’ lists of them - and in them no browser key, no singer’s key, no account id, no email address and not one word of a carol', async () => {
  const sw = await start();
  const tomas = guest(sw), mei = guest(sw);
  await tomas.join('Tomas'); await mei.join('Mei');
  await mei.act({ t: 'ask', song: 'kings' });
  await register('host2', sw.host);
  await sw.host('POST', `/api/h/${sw.id}/keep`, {});
  await actOn(sw, { t: 'phase', to: 'live' });
  const all = JSON.parse(store._dump());
  assert.deepStrictEqual(all.map((c) => c[0]).sort(), ['mine', 'sings']);
  const dump = store._dump();
  assert.ok(!dump.includes(sw.host.cookies.carol_k), 'a browser key is stored');
  assert.ok(!dump.includes(tomas.me.split('.')[1]) && !dump.includes(mei.me.split('.')[1]), 'a singer’s key is stored');
  assert.ok(!dump.includes(AT) && !dump.includes('example.com'));
  assert.ok(!/Dashing through|Silent night|sleigh/i.test(dump), 'the words live in the page, not the store');
  const doc = await store.get('sings', sw.id);
  assert.deepStrictEqual(Object.keys(doc).sort(), ['createdAt', 'host', 'id', 'phase', 'pos', 'set', 'share', 'singers', 'sung', 'title', 'updatedAt', 'v', 'when']);
  assert.deepStrictEqual(Object.keys(doc.host).sort(), ['keyHash', 'name', 'owner', 'sid']);
  assert.strictEqual(doc.host.keyHash, G.tagOf(sw.host.cookies.carol_k, sw.id));
  assert.notStrictEqual(G.tagOf(sw.host.cookies.carol_k, 'AAAAbbbbCCCCdddd'), doc.host.keyHash, 'a different hash in every sing');
  assert.ok(Object.keys(doc.singers).every(C.isSid));
  const [sid, k] = tomas.me.split('.');
  assert.strictEqual(doc.singers[sid].th, G.singerTag(k, sw.id, sid));
  assert.notStrictEqual(G.singerTag(k, sw.id, mei.sid), doc.singers[sid].th, 'a key is one singer’s, in one sing');
  assert.ok(!('th' in doc.singers[sw.me]), 'the leader is known by the cookie, not a singer key');
  for (const b of Object.values(doc.singers)) assert.ok(Object.keys(b).every((x) => ['name', 'ask', 'th', 'at'].includes(x)), Object.keys(b).join(' '));
  assert.deepStrictEqual([doc.singers[mei.sid].ask, doc.pos, doc.sung], ['kings', { i: doc.set[0].id, p: 0 }, { [doc.set[0].id]: 1 }]);
  for (const it of doc.set) assert.deepStrictEqual(Object.keys(it).sort(), ['id', 'n', 's', 'tr']);
  const mineDocs = all.find((c) => c[0] === 'mine')[1].map((x) => x[1]);
  assert.deepStrictEqual(Object.keys(mineDocs.find((x) => x.s && x.s[sw.id])).sort(), ['owner', 's', 'updatedAt']);
  assert.ok(identityStore);
});

/* ---------------- run ---------------- */

(async () => {
  const hostApp = express();
  hostApp.set('trust proxy', 1);
  hostApp.use('/carol', app);
  const server = http.createServer(hostApp).listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/carol`;
  let failed = 0;
  for (const t of tests) {
    try { await t.fn(); console.log(`  ok  ${t.name}`); } catch (err) { failed++; console.log(`  FAIL ${t.name}\n       ${err.stack.split('\n').slice(0, 8).join('\n       ')}`); }
  }
  server.close();
  console.log(`\n${tests.length - failed}/${tests.length} passed`);
  process.exit(failed ? 1 : 0);
})();
