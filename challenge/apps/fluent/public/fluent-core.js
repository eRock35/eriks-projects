// Fluent's rules: one UMD file, run three times (the page, the server, the
// tests). No clock and no dice: today's date, "now" and every seed are handed
// in. See CLAUDE.md.
//
//   - the content's shapes and `validate` (what test/run.js holds every
//     lesson, question, card, term, article, exercise, guide and feed entry
//     to);
//   - the small markup lessons and articles are written in, drawn to HTML;
//   - questions: grading, and a seeded shuffle for quizzes and order-the-steps;
//   - progress: what is done, the streak, what "Continue" opens, a path's ring;
//   - the flashcard scheduler (again / good / easy);
//   - cleaning and merging progress, for storage and for the optional account.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.FluentCore = factory();
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var PATHS = ['beginner', 'intermediate', 'advanced'];
  var SECTIONS = ['basics', 'practice', 'mcp'];
  var QTYPES = ['choice', 'tf', 'order', 'spot'];
  var FEED_KINDS = ['model', 'api', 'protocol', 'tool', 'practice'];
  var WPM = 200;
  var LIMITS = { keys: 800, days: 800, interval: 365, newPerDay: 10, quizSize: 10 };
  var ID = /^[a-z0-9][a-z0-9-]{0,39}$/;
  var KEY = /^[a-z0-9][a-z0-9:-]{0,47}$/;
  var DAY = /^\d{4}-\d{2}-\d{2}$/;

  function own(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }
  function isObj(v) { return Boolean(v) && typeof v === 'object' && !Array.isArray(v); }
  function text(v) { return typeof v === 'string' && v.trim().length > 0; }

  /* ---------------- days ---------------- */

  function isDay(s) {
    if (typeof s !== 'string' || !DAY.test(s)) return false;
    var d = new Date(s + 'T00:00:00Z');
    return !isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
  }
  function addDays(day, n) {
    var d = new Date(day + 'T00:00:00Z');
    d.setUTCDate(d.getUTCDate() + n);
    return d.toISOString().slice(0, 10);
  }
  function dayDiff(a, b) { return Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000); }
  /** The learner's own calendar day, from their clock. */
  function localDay(date) {
    var p = function (n) { return (n < 10 ? '0' : '') + n; };
    return date.getFullYear() + '-' + p(date.getMonth() + 1) + '-' + p(date.getDate());
  }

  /* ---------------- markup ---------------- */

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; });
  }
  /** Every [[term]] / [[term|shown]] in a piece of markup: the term ids. */
  function linksIn(body) {
    var out = [], m, re = /\[\[([^\]|]+)(?:\|[^\]]+)?\]\]/g;
    while ((m = re.exec(String(body || '')))) out.push(m[1].trim());
    return out;
  }
  function plain(body) {
    return String(body || '')
      .replace(/^~~~.*$/gm, ' ')
      .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, '$2').replace(/\[\[([^\]]+)\]\]/g, '$1')
      .replace(/\[([^\]]+)\]\((https:[^)\s]+)\)/g, '$1')
      .replace(/\{\{|\}\}|\*\*/g, '').replace(/^(#{2,3}|>|-|\d+\.)\s+/gm, '');
  }
  function words(body) { var w = plain(body).trim().split(/\s+/); return w[0] === '' ? 0 : w.length; }
  function minutes(body) { return Math.max(1, Math.round(words(body) / WPM)); }

  /** One line of prose: escaped, then **bold**, {{code}}, [[term]] and
   *  [text](https://...). `terms` maps a term id to its name; an unknown
   *  term is drawn as plain text (and `validate` reports it). */
  function inline(s, terms) {
    var out = esc(s);
    out = out.replace(/\{\{([\s\S]+?)\}\}(?!\})/g, function (_m, c) { return '<code>' + c + '</code>'; });
    out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    out = out.replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, function (_m, id, shown) {
      id = id.trim();
      var name = terms && own(terms, id) ? terms[id] : null;
      // In a sentence a term is written as a word ("a transformer"), unless
      // its name has capitals of its own ("JSON-RPC", "Streamable HTTP").
      // and without the bracket that tells two glossary entries apart
      // ("Server (MCP)" reads "server").
      var bare = name ? name.replace(/\s*\([^)]*\)$/, '') : null;
      var label = shown || (bare && /^[A-Z][^A-Z]*$/.test(bare) ? bare.charAt(0).toLowerCase() + bare.slice(1) : bare) || id;
      if (!name) return label;
      return '<button type="button" class="term" data-act="term" data-id="' + id + '">' + label + '</button>';
    });
    out = out.replace(/\[([^\]]+)\]\((https:\/\/[^)\s]+)\)/g, '<a href="$2" rel="noopener noreferrer" target="_blank">$1</a>');
    return out;
  }
  /** Lessons and articles are written in a small markup: blank-line blocks;
   *  `## ` and `### ` headings; `- ` and `1. ` lists; `> ` a note; a block
   *  fenced with ~~~ is code, drawn as written. */
  function render(body, terms) {
    var blocks = String(body || '').replace(/\r/g, '').trim().split(/\n{2,}/);
    var html = [], i, b, lines, fence = null;
    for (i = 0; i < blocks.length; i += 1) {
      b = blocks[i];
      if (fence !== null) {
        if (/~~~\s*$/.test(b)) { fence.push(b.replace(/\n?~~~\s*$/, '')); html.push('<pre class="code"><code>' + esc(fence.join('\n\n')) + '</code></pre>'); fence = null; } else fence.push(b);
        continue;
      }
      if (/^~~~/.test(b)) {
        var rest = b.replace(/^~~~[^\n]*\n?/, '');
        if (/~~~\s*$/.test(rest)) html.push('<pre class="code"><code>' + esc(rest.replace(/\n?~~~\s*$/, '')) + '</code></pre>');
        else fence = [rest];
        continue;
      }
      lines = b.split('\n').map(function (l) { return l.trim(); }).filter(Boolean);
      if (!lines.length) continue;
      if (/^### /.test(lines[0])) html.push('<h3>' + inline(lines.join(' ').slice(4), terms) + '</h3>');
      else if (/^## /.test(lines[0])) html.push('<h2>' + inline(lines.join(' ').slice(3), terms) + '</h2>');
      else if (lines.every(function (l) { return /^- /.test(l); })) html.push('<ul>' + lines.map(function (l) { return '<li>' + inline(l.slice(2), terms) + '</li>'; }).join('') + '</ul>');
      else if (lines.every(function (l) { return /^\d+\. /.test(l); })) html.push('<ol>' + lines.map(function (l) { return '<li>' + inline(l.replace(/^\d+\. /, ''), terms) + '</li>'; }).join('') + '</ol>');
      else if (lines.every(function (l) { return /^> /.test(l); })) html.push('<p class="note">' + inline(lines.map(function (l) { return l.slice(2); }).join(' '), terms) + '</p>');
      else html.push('<p>' + inline(lines.join(' '), terms) + '</p>');
    }
    if (fence !== null) html.push('<pre class="code"><code>' + esc(fence.join('\n\n')) + '</code></pre>');
    return html.join('\n');
  }

  /* ---------------- a seeded shuffle ---------------- */

  function hash(str) {
    var h = 2166136261, i;
    for (i = 0; i < str.length; i += 1) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
    return h >>> 0;
  }
  function rng(seed) {
    var a = hash(String(seed));
    return function () {
      a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  /** 0..n-1 in an order fixed by the seed. */
  function shuffled(n, seed) {
    var r = rng(seed), a = [], i, j, t;
    for (i = 0; i < n; i += 1) a.push(i);
    for (i = n - 1; i > 0; i -= 1) { j = Math.floor(r() * (i + 1)); t = a[i]; a[i] = a[j]; a[j] = t; }
    return a;
  }
  /** The order an order-the-steps question is shown in: never the answer. */
  function scramble(n, seed) {
    var a = shuffled(n, seed), k = 0;
    var sorted = function (x) { return x.every(function (v, i) { return v === i; }); };
    while (n > 1 && sorted(a) && k < 8) { k += 1; a = shuffled(n, seed + '/' + k); }
    if (n > 1 && sorted(a)) { a = a.slice(1).concat(a[0]); }
    return a;
  }

  /* ---------------- questions ---------------- */

  /** Is this answer right? choice / spot: the option's index. tf: a boolean.
   *  order: the steps' own indexes in the order the learner put them. */
  function grade(q, answer) {
    if (!q) return false;
    if (q.type === 'choice' || q.type === 'spot') return answer === q.answer;
    if (q.type === 'tf') return answer === q.answer;
    if (q.type === 'order') return Array.isArray(answer) && answer.length === q.steps.length && answer.every(function (v, i) { return v === i; });
    return false;
  }
  /** What the right answer is, in words, for the explanation. */
  function answerText(q) {
    if (q.type === 'choice' || q.type === 'spot') return q.options[q.answer];
    if (q.type === 'tf') return q.answer ? 'True' : 'False';
    if (q.type === 'order') return q.steps.map(function (s, i) { return (i + 1) + '. ' + s; }).join('  ');
    return '';
  }

  var QUIZZES = [
    { id: 'path-beginner', title: 'Beginner quiz', path: 'beginner' },
    { id: 'path-intermediate', title: 'Intermediate quiz', path: 'intermediate' },
    { id: 'path-advanced', title: 'Advanced quiz', path: 'advanced' },
    { id: 'sec-basics', title: 'AI basics quiz', section: 'basics' },
    { id: 'sec-practice', title: 'Best practices quiz', section: 'practice' },
    { id: 'sec-mcp', title: 'MCP quiz', section: 'mcp' },
  ];
  function quizOf(id) { for (var i = 0; i < QUIZZES.length; i += 1) if (QUIZZES[i].id === id) return QUIZZES[i]; return null; }
  /** Every question a quiz may draw: the quiz bank's own, then the lessons'
   *  checks. Each comes with a stable key and where it is from. */
  function bank(content, quizId) {
    var z = quizOf(quizId), out = [];
    if (!z) return out;
    var fits = function (x) { return (!z.path || x.path === z.path) && (!z.section || x.section === z.section); };
    (content.quiz || []).forEach(function (q) { if (fits(q)) out.push({ key: 'q:' + q.id, q: q, from: null }); });
    (content.lessons || []).forEach(function (l) {
      if (!fits(l)) return;
      (l.check || []).forEach(function (q, i) { out.push({ key: 'l:' + l.id + ':' + i, q: q, from: l.id }); });
    });
    return out;
  }
  /** Up to LIMITS.quizSize questions for one sitting; the seed decides which. */
  function pickQuiz(content, quizId, seed) {
    var all = bank(content, quizId);
    return shuffled(all.length, quizId + '|' + seed).slice(0, LIMITS.quizSize).map(function (i) { return all[i]; });
  }

  /* ---------------- progress ---------------- */

  function blank() { return { v: 1, done: {}, checks: {}, read: {}, quiz: {}, cards: {}, ex: {}, days: [], last: null, seen: '', t: 0 }; }

  function cleanMap(raw, fn, keyRe) {
    var out = {}, n = 0;
    if (!isObj(raw)) return out;
    // In key order, so two copies holding the same things read the same.
    Object.keys(raw).sort().forEach(function (k) {
      if (n >= LIMITS.keys || !(keyRe || ID).test(k)) return;
      var v = fn(raw[k]);
      if (v !== null && v !== undefined) { out[k] = v; n += 1; }
    });
    return out;
  }
  function whole(v, max) { v = Number(v); return Number.isFinite(v) && v >= 0 ? Math.min(Math.floor(v), max) : 0; }
  function cleanCard(c) {
    if (!isObj(c) || !isDay(c.due)) return null;
    var e = Number(c.e);
    return { due: c.due, i: whole(c.i, LIMITS.interval), e: Number.isFinite(e) ? Math.min(3, Math.max(1.3, Math.round(e * 100) / 100)) : 2.5, n: whole(c.n, 100000), l: whole(c.l, 100000), f: isDay(c.f) ? c.f : c.due };
  }
  /** Anything read from storage, the network or a request, made safe: known
   *  keys only, days that are days, counts that are counts, bounded. */
  function clean(raw) {
    var p = blank();
    if (!isObj(raw)) return p;
    var day = function (v) { return isDay(v) ? v : null; };
    p.done = cleanMap(raw.done, day);
    p.read = cleanMap(raw.read, day);
    p.checks = cleanMap(raw.checks, function (c) {
      if (!isObj(c)) return null;
      var total = whole(c.total, 20);
      return total ? { right: Math.min(whole(c.right, 20), total), total: total } : null;
    });
    p.quiz = cleanMap(raw.quiz, function (z) {
      if (!isObj(z) || !isDay(z.at)) return null;
      var of = whole(z.of, 50);
      return of ? { best: Math.min(whole(z.best, 50), of), last: Math.min(whole(z.last, 50), of), of: of, n: Math.max(1, whole(z.n, 100000)), at: z.at } : null;
    });
    p.cards = cleanMap(raw.cards, cleanCard, KEY);
    p.ex = cleanMap(raw.ex, function (x) {
      if (!isObj(x) || !isDay(x.at)) return null;
      var of = whole(x.of, 50);
      return { at: x.at, met: Math.min(whole(x.met, 50), of), of: of };
    });
    var seen = {};
    p.days = (Array.isArray(raw.days) ? raw.days : []).filter(function (d) { if (!isDay(d) || seen[d]) return false; seen[d] = 1; return true; }).sort().slice(-LIMITS.days);
    if (isObj(raw.last) && (raw.last.kind === 'lesson' || raw.last.kind === 'article') && ID.test(String(raw.last.id))) p.last = { kind: raw.last.kind, id: raw.last.id };
    p.seen = isDay(raw.seen) ? raw.seen : '';
    p.t = whole(raw.t, 8640000000000000);
    return p;
  }
  function copy(p) { return clean(JSON.parse(JSON.stringify(p))); }
  function touch(p, today, now) {
    if (p.days.indexOf(today) < 0) { p.days.push(today); p.days.sort(); p.days = p.days.slice(-LIMITS.days); }
    p.t = now;
    return p;
  }

  /** Every change returns a NEW progress; the one handed in is left alone. */
  function openItem(p, kind, id, now) { var n = copy(p); n.last = { kind: kind, id: id }; n.t = now; return n; }
  /** A lesson is done when its check has been answered (right or wrong: the
   *  explanation is the point). The first day it was done is kept. */
  function finishLesson(p, id, right, total, today, now) {
    var n = copy(p);
    if (!n.done[id]) n.done[id] = today;
    var was = n.checks[id];
    if (total > 0 && (!was || right >= was.right)) n.checks[id] = { right: right, total: total };
    return touch(n, today, now);
  }
  function markRead(p, id, on, today, now) {
    var n = copy(p);
    if (on) { if (!n.read[id]) n.read[id] = today; return touch(n, today, now); }
    delete n.read[id]; n.t = now;
    return n;
  }
  function finishQuiz(p, quizId, right, of, today, now) {
    var n = copy(p), was = n.quiz[quizId];
    n.quiz[quizId] = { best: was && was.of === of ? Math.max(was.best, right) : (was && was.best / was.of > right / of ? was.best : right), last: right, of: was && was.best / was.of > right / of && was.of !== of ? was.of : of, n: (was ? was.n : 0) + 1, at: today };
    if (was && was.of !== of && was.best / was.of > right / of) n.quiz[quizId].last = Math.min(right, n.quiz[quizId].of);
    return touch(n, today, now);
  }
  function finishExercise(p, id, met, of, today, now) {
    var n = copy(p);
    n.ex[id] = { at: today, met: met, of: of };
    return touch(n, today, now);
  }
  function seeFeed(p, newest, now) { var n = copy(p); if (isDay(newest) && newest > n.seen) { n.seen = newest; n.t = now; } return n; }

  /** Days in a row with something done, ending today - or yesterday, so a
   *  streak is not shown as lost before the day is over. */
  function streak(p, today) {
    var has = {}, n = 0, d = today;
    (p.days || []).forEach(function (x) { has[x] = 1; });
    if (!has[d]) d = addDays(today, -1);
    while (has[d]) { n += 1; d = addDays(d, -1); }
    return n;
  }
  function doneToday(p, today) { return (p.days || []).indexOf(today) >= 0; }

  function lessonsOf(content, path) { return (content.lessons || []).filter(function (l) { return l.path === path; }); }
  /** A path's ring: how many of its lessons are done. */
  function pathProgress(content, p, path) {
    var ls = lessonsOf(content, path), done = ls.filter(function (l) { return own(p.done, l.id); }).length;
    return { done: done, total: ls.length, pct: ls.length ? Math.round(done * 100 / ls.length) : 0 };
  }
  function find(list, id) { for (var i = 0; i < (list || []).length; i += 1) if (list[i].id === id) return list[i]; return null; }

  /** What "Continue" opens, in one tap: the lesson left open; else the next
   *  lesson not done (in the path being worked on, then the paths in order);
   *  else flashcards that are due; else an article not read; else nothing. */
  function resume(content, p, today) {
    var lessons = content.lessons || [], l, i, path;
    if (p.last && p.last.kind === 'lesson') {
      l = find(lessons, p.last.id);
      if (l && !own(p.done, l.id)) return { kind: 'lesson', id: l.id, title: l.title, fresh: false };
      if (l) path = l.path;
    }
    var order = path ? [path].concat(PATHS.filter(function (x) { return x !== path; })) : PATHS;
    for (i = 0; i < order.length; i += 1) {
      l = lessonsOf(content, order[i]).filter(function (x) { return !own(p.done, x.id); })[0];
      if (l) return { kind: 'lesson', id: l.id, title: l.title, fresh: !Object.keys(p.done).length };
    }
    var due = session(content, p, 'all', today);
    if (due.length) return { kind: 'cards', id: 'all', title: due.length + (due.length === 1 ? ' flashcard' : ' flashcards') + ' due', fresh: false };
    var a = (content.articles || []).filter(function (x) { return !own(p.read, x.id); })[0];
    if (a) return { kind: 'article', id: a.id, title: a.title, fresh: false };
    return null;
  }
  /** The lesson after this one in its path, if any. */
  function nextLesson(content, id) {
    var l = find(content.lessons, id);
    if (!l) return null;
    var ls = lessonsOf(content, l.path), at = ls.indexOf(l);
    if (ls[at + 1]) return ls[at + 1];
    var np = PATHS[PATHS.indexOf(l.path) + 1];
    return np ? lessonsOf(content, np)[0] || null : null;
  }

  /* ---------------- flashcards ---------------- */

  /** Every card: the written ones, then one per glossary term (`g:<id>`). */
  function allCards(content) {
    var out = (content.flashcards || []).map(function (c) { return { id: c.id, deck: c.deck, front: c.front, back: c.back }; });
    (content.glossary || []).forEach(function (t) { out.push({ id: 'g:' + t.id, deck: 'glossary', front: t.term, back: t.def }); });
    return out;
  }
  var DECKS = [
    { id: 'all', title: 'Everything' },
    { id: 'basics', title: 'AI basics' },
    { id: 'practice', title: 'Best practices' },
    { id: 'mcp', title: 'MCP' },
    { id: 'glossary', title: 'Glossary terms' },
  ];
  function deckCards(content, deck) { return allCards(content).filter(function (c) { return deck === 'all' || c.deck === deck; }); }

  /** One answer, one new schedule. `again` keeps the card due today (it
   *  comes round again in this sitting); `good` grows the gap 1, 3, then by
   *  the card's ease; `easy` starts at 4 days and grows faster. */
  function schedule(card, answer, today) {
    var c = card ? cleanCard(card) : null;
    if (!c) c = { due: today, i: 0, e: 2.5, n: 0, l: 0, f: today };
    var i = c.i, e = c.e;
    if (answer === 'again') { i = 0; e = Math.max(1.3, e - 0.2); c.l += 1; } else if (answer === 'easy') { i = i === 0 ? 4 : Math.round(i * e * 1.3); e = Math.min(3, e + 0.15); } else if (answer === 'good') { i = i === 0 ? 1 : (i === 1 ? 3 : Math.round(i * e)); } else throw new Error('again, good or easy');
    if (i > 0 && i <= c.i) i = c.i + 1; // a gap never shrinks on a right answer
    c.i = Math.min(LIMITS.interval, i);
    c.e = Math.round(e * 100) / 100;
    c.n += 1;
    c.due = addDays(today, c.i);
    return c;
  }
  function answerCard(p, cardId, answer, today, now) {
    var n = copy(p);
    n.cards[cardId] = schedule(n.cards[cardId], answer, today);
    return touch(n, today, now);
  }
  /** Today's sitting for a deck: every card that is due (longest overdue
   *  first), then new ones - at most LIMITS.newPerDay new cards a day across
   *  all decks, counting those already started today. */
  function session(content, p, deck, today) {
    var cards = deckCards(content, deck), due = [], fresh = [];
    var startedToday = Object.keys(p.cards).filter(function (k) { return p.cards[k].f === today; }).length;
    cards.forEach(function (c) {
      var s = p.cards[c.id];
      if (!s) fresh.push(c);
      else if (s.due <= today) due.push(c);
    });
    due.sort(function (a, b) { return p.cards[a.id].due < p.cards[b.id].due ? -1 : (p.cards[a.id].due > p.cards[b.id].due ? 1 : 0); });
    return due.concat(fresh.slice(0, Math.max(0, LIMITS.newPerDay - startedToday)));
  }
  function deckStats(content, p, deck, today) {
    var cards = deckCards(content, deck), s = { total: cards.length, started: 0, due: 0, learned: 0, next: '' };
    cards.forEach(function (c) {
      var st = p.cards[c.id];
      if (!st) return;
      s.started += 1;
      if (st.due <= today) s.due += 1;
      else if (!s.next || st.due < s.next) s.next = st.due;
      if (st.i >= 21) s.learned += 1;
    });
    s.sitting = session(content, p, deck, today).length;
    return s;
  }

  /* ---------------- two copies of one learner's progress ---------------- */

  /** This device's progress and the account's, made one. Nothing done is
   *  ever lost: a lesson done on either is done (the earlier day kept); the
   *  better check and quiz scores; every active day; for a flashcard, the
   *  copy reviewed more often (then the later due day). */
  function merge(a, b) {
    a = clean(a); b = clean(b);
    var out = blank(), k;
    var earlier = function (x, y) { return !x ? y : (!y ? x : (x < y ? x : y)); };
    ['done', 'read'].forEach(function (f) {
      for (k in a[f]) if (own(a[f], k)) out[f][k] = a[f][k];
      for (k in b[f]) if (own(b[f], k)) out[f][k] = earlier(out[f][k], b[f][k]);
    });
    var better = function (f, pick) {
      for (k in a[f]) if (own(a[f], k)) out[f][k] = a[f][k];
      for (k in b[f]) if (own(b[f], k)) out[f][k] = own(out[f], k) ? pick(out[f][k], b[f][k]) : b[f][k];
    };
    better('checks', function (x, y) { return y.right / y.total > x.right / x.total ? y : x; });
    better('quiz', function (x, y) {
      var top = y.best / y.of > x.best / x.of ? y : x, late = y.at > x.at ? y : x;
      return { best: top.best, of: top.of, last: Math.min(late.last, top.of), n: Math.max(x.n, y.n), at: late.at };
    });
    better('cards', function (x, y) { return y.n > x.n || (y.n === x.n && y.due > x.due) ? y : x; });
    better('ex', function (x, y) { return y.at > x.at ? y : x; });
    var seen = {};
    out.days = a.days.concat(b.days).filter(function (d) { if (seen[d]) return false; seen[d] = 1; return true; }).sort().slice(-LIMITS.days);
    var newer = b.t > a.t ? b : a;
    out.last = newer.last || a.last || b.last;
    out.seen = a.seen > b.seen ? a.seen : b.seen;
    out.t = Math.max(a.t, b.t);
    return clean(out);
  }
  function same(a, b) { return JSON.stringify(clean(a)) === JSON.stringify(clean(b)); }

  /* ---------------- the content's shapes ---------------- */

  function checkQuestion(q, where, bad) {
    if (!isObj(q)) { bad(where + ': not a question'); return; }
    if (QTYPES.indexOf(q.type) < 0) bad(where + ': unknown type ' + q.type);
    if (!text(q.q)) bad(where + ': no question text');
    if (!text(q.why)) bad(where + ': no explanation');
    if (q.type === 'choice' || q.type === 'spot') {
      if (!Array.isArray(q.options) || q.options.length < 2 || q.options.length > 5 || !q.options.every(text)) bad(where + ': 2 to 5 options, each with text');
      else {
        if (!Number.isInteger(q.answer) || q.answer < 0 || q.answer >= q.options.length) bad(where + ': exactly one correct answer (an option index)');
        if (q.options.filter(function (o, i) { return q.options.indexOf(o) !== i; }).length) bad(where + ': two options are the same');
      }
      if (q.type === 'spot' && !text(q.prompt)) bad(where + ': a spot question shows a prompt');
    }
    if (q.type === 'tf' && typeof q.answer !== 'boolean') bad(where + ': true/false needs a boolean answer');
    if (q.type === 'order') {
      if (!Array.isArray(q.steps) || q.steps.length < 3 || q.steps.length > 6 || !q.steps.every(text)) bad(where + ': 3 to 6 steps, each with text');
      else if (q.steps.filter(function (o, i) { return q.steps.indexOf(o) !== i; }).length) bad(where + ': two steps are the same');
    }
  }
  function checkBody(body, where, termIds, bad) {
    if (!text(body)) { bad(where + ': empty body'); return; }
    linksIn(body).forEach(function (id) { if (!own(termIds, id)) bad(where + ': glossary link [[' + id + ']] resolves to nothing'); });
    if (/`/.test(body)) bad(where + ': a backtick (inline code is {{...}}, blocks are ~~~)');
    if ((body.match(/^~~~/gm) || []).length % 2) bad(where + ': an unclosed ~~~ block');
    if (/\[\[[^\]]*$/m.test(body) || /\{\{[^}]*$/m.test(body.replace(/~~~[\s\S]*?~~~/g, ''))) bad(where + ': an unclosed [[ or {{');
  }
  function uniq(list, what, bad, re) {
    var seen = {};
    (list || []).forEach(function (x, i) {
      var id = x && x.id;
      if (typeof id !== 'string' || !(re || ID).test(id)) bad(what + ' #' + i + ': bad id ' + id);
      else if (seen[id]) bad(what + ': id ' + id + ' twice');
      seen[id] = 1;
    });
    return seen;
  }

  /** Everything wrong with the content, as a list of sentences (empty when
   *  it is sound). The page never calls this; the test does. */
  function validate(content) {
    var out = [], bad = function (s) { out.push(s); };
    var c = content || {};
    ['lessons', 'quiz', 'flashcards', 'glossary', 'articles', 'exercises', 'guides'].forEach(function (k) { if (!Array.isArray(c[k])) bad(k + ': missing'); });
    if (out.length) return out;

    var termIds = uniq(c.glossary, 'glossary', bad), names = {};
    c.glossary.forEach(function (t) {
      var w = 'glossary ' + t.id;
      if (!text(t.term)) bad(w + ': no term');
      if (!text(t.def)) bad(w + ': no definition');
      else if (t.def.split(/[.!?](?:\s|$)/).filter(text).length > 3) bad(w + ': a definition is one or two sentences');
      var low = String(t.term).toLowerCase();
      if (names[low]) bad(w + ': the term "' + t.term + '" is there twice');
      names[low] = 1;
      (t.see || []).forEach(function (id) { if (!own(termIds, id)) bad(w + ': see ' + id + ' resolves to nothing'); if (id === t.id) bad(w + ': sees itself'); });
      if (t.also && (!Array.isArray(t.also) || !t.also.every(text))) bad(w + ': also is a list of words');
      if (/\[\[|\{\{/.test(String(t.def))) bad(w + ': definitions are plain text');
    });

    uniq(c.lessons, 'lessons', bad);
    c.lessons.forEach(function (l) {
      var w = 'lesson ' + l.id;
      if (PATHS.indexOf(l.path) < 0) bad(w + ': unknown path');
      if (SECTIONS.indexOf(l.section) < 0) bad(w + ': unknown section');
      if (!text(l.title)) bad(w + ': no title');
      if (!text(l.summary)) bad(w + ': no summary');
      checkBody(l.body, w, termIds, bad);
      if (!Array.isArray(l.check) || l.check.length < 1 || l.check.length > 3) bad(w + ': a check is 1 to 3 questions');
      else l.check.forEach(function (q, i) { checkQuestion(q, w + ' check ' + (i + 1), bad); });
    });
    PATHS.forEach(function (p) {
      SECTIONS.forEach(function (s) { if (!c.lessons.some(function (l) { return l.path === p && l.section === s; })) bad('path ' + p + ' has no ' + s + ' lesson'); });
    });

    uniq(c.quiz, 'quiz', bad);
    c.quiz.forEach(function (q) {
      var w = 'quiz ' + q.id;
      if (PATHS.indexOf(q.path) < 0) bad(w + ': unknown path');
      if (SECTIONS.indexOf(q.section) < 0) bad(w + ': unknown section');
      checkQuestion(q, w, bad);
    });
    QUIZZES.forEach(function (z) { if (bank(c, z.id).length < 6) bad('quiz ' + z.id + ' has fewer than 6 questions to draw'); });

    uniq(c.flashcards, 'flashcards', bad);
    c.flashcards.forEach(function (f) {
      var w = 'flashcard ' + f.id;
      if (SECTIONS.indexOf(f.deck) < 0) bad(w + ': unknown deck');
      if (!text(f.front) || !text(f.back)) bad(w + ': a card has a front and a back');
    });

    uniq(c.articles, 'articles', bad);
    c.articles.forEach(function (a) {
      var w = 'article ' + a.id;
      if (!text(a.title) || !text(a.dek)) bad(w + ': a title and a one-line summary');
      checkBody(a.body, w, termIds, bad);
    });

    var snippets = {};
    uniq(c.guides, 'guides', bad);
    c.guides.forEach(function (g) {
      var w = 'guide ' + g.id;
      if (!text(g.title) || !text(g.intro)) bad(w + ': a title and an intro');
      if (!isDay(g.checked)) bad(w + ': the day it was checked against the docs');
      if (!text(g.source)) bad(w + ': where it was checked');
      if (!Array.isArray(g.steps) || !g.steps.length) bad(w + ': no steps');
      else g.steps.forEach(function (s, i) {
        if (!text(s.text)) bad(w + ' step ' + (i + 1) + ': no text');
        if (s.file !== undefined) {
          if (!/^[a-z0-9][a-z0-9.-]*\.txt$/.test(String(s.file))) bad(w + ' step ' + (i + 1) + ': bad snippet name');
          if (!text(s.label)) bad(w + ' step ' + (i + 1) + ': a snippet has a label');
          snippets[s.file] = 1;
        }
      });
      if (g.notes && (!Array.isArray(g.notes) || !g.notes.every(text))) bad(w + ': notes is a list of sentences');
    });

    uniq(c.exercises, 'exercises', bad);
    c.exercises.forEach(function (x) {
      var w = 'exercise ' + x.id;
      if (!text(x.title)) bad(w + ': no title');
      if (x.kind === 'prompt') {
        ['task', 'weak', 'model', 'notes'].forEach(function (k) { if (!text(x[k])) bad(w + ': no ' + k); });
        if (!Array.isArray(x.rubric) || x.rubric.length < 3 || x.rubric.length > 7 || !x.rubric.every(text)) bad(w + ': a rubric is 3 to 7 lines');
      } else if (x.kind === 'mcp') {
        if (!text(x.scenario)) bad(w + ': no scenario');
        if (x.shown !== undefined && !text(x.shown)) bad(w + ': empty artifact');
        var hasQ = Array.isArray(x.questions) && x.questions.length > 0, hasR = Array.isArray(x.rubric) && x.rubric.length > 0;
        if (hasQ === hasR) bad(w + ': either questions, or a rubric with a model answer');
        if (hasQ) x.questions.forEach(function (q, i) { checkQuestion(q, w + ' question ' + (i + 1), bad); });
        if (hasR) { if (!x.rubric.every(text) || x.rubric.length < 3) bad(w + ': a rubric is 3 or more lines'); if (!text(x.model)) bad(w + ': no model answer'); }
      } else bad(w + ': unknown kind');
    });

    validateFeed(c.feed, bad);
    return out;
  }
  /** The What's new file: {updated, entries: [{id, added, kind, title,
   *  summary, why, source?}]}. `added` is the day the entry was written into
   *  the feed - never presented as a release date. */
  function validateFeed(feed, bad) {
    var out = [];
    bad = bad || function (s) { out.push(s); };
    if (!isObj(feed) || !Array.isArray(feed.entries)) { bad('feed: missing'); return out; }
    if (!isDay(feed.updated)) bad('feed: updated is a day');
    uniq(feed.entries, 'feed', bad);
    feed.entries.forEach(function (e) {
      var w = 'feed ' + e.id;
      if (!isDay(e.added)) bad(w + ': added is a day');
      else if (isDay(feed.updated) && e.added > feed.updated) bad(w + ': added after the feed was updated');
      if (FEED_KINDS.indexOf(e.kind) < 0) bad(w + ': unknown kind');
      ['title', 'summary', 'why'].forEach(function (k) { if (!text(e[k])) bad(w + ': no ' + k); });
      if (text(e.title) && e.title.length > 90) bad(w + ': a title is 90 characters or fewer');
      if (text(e.summary) && e.summary.length > 600) bad(w + ': a summary is 600 characters or fewer');
      if (text(e.why) && e.why.length > 400) bad(w + ': why it matters is 400 characters or fewer');
      if (e.source !== undefined && (!isObj(e.source) || !text(e.source.label) || (e.source.url !== undefined && !/^https:\/\/[^\s<>"']+$/.test(String(e.source.url))))) bad(w + ': a source is {label, url?} with an https url');
      Object.keys(e).forEach(function (k) { if (['id', 'added', 'kind', 'title', 'summary', 'why', 'source'].indexOf(k) < 0) bad(w + ': unknown field ' + k); });
    });
    return out;
  }
  /** Newest first; entries added on the same day keep the file's order. */
  function feedSorted(feed) {
    return (feed && feed.entries ? feed.entries.slice() : []).map(function (e, i) { return [e, i]; }).sort(function (a, b) { return a[0].added < b[0].added ? 1 : (a[0].added > b[0].added ? -1 : a[1] - b[1]); }).map(function (x) { return x[0]; });
  }
  function feedUnseen(feed, p) { return feedSorted(feed).filter(function (e) { return !p.seen || e.added > p.seen; }).length; }

  /** Glossary search as you type: the term's start, then any word's start,
   *  then the term anywhere, then other names, then the definition. */
  function searchTerms(glossary, query) {
    var q = String(query || '').trim().toLowerCase();
    var sorted = (glossary || []).slice().sort(function (a, b) { return a.term.toLowerCase() < b.term.toLowerCase() ? -1 : 1; });
    if (!q) return sorted;
    var rank = function (t) {
      var name = t.term.toLowerCase();
      if (name.indexOf(q) === 0 || (t.also || []).some(function (a) { return a.toLowerCase() === q; })) return 0;
      if (name.split(/[\s(/-]+/).some(function (w) { return w.indexOf(q) === 0; })) return 1;
      if (name.indexOf(q) >= 0) return 2;
      if ((t.also || []).some(function (a) { return a.toLowerCase().indexOf(q) >= 0; })) return 3;
      if (t.def.toLowerCase().indexOf(q) >= 0) return 4;
      return -1;
    };
    return sorted.map(function (t) { return [rank(t), t]; }).filter(function (x) { return x[0] >= 0; }).sort(function (a, b) { return a[0] - b[0]; }).map(function (x) { return x[1]; });
  }
  function termMap(glossary) { var m = {}; (glossary || []).forEach(function (t) { m[t.id] = t.term; }); return m; }

  return {
    PATHS: PATHS, SECTIONS: SECTIONS, QTYPES: QTYPES, FEED_KINDS: FEED_KINDS, QUIZZES: QUIZZES, DECKS: DECKS, LIMITS: LIMITS, WPM: WPM,
    own: own, esc: esc, isDay: isDay, addDays: addDays, dayDiff: dayDiff, localDay: localDay,
    linksIn: linksIn, words: words, minutes: minutes, inline: inline, render: render,
    shuffled: shuffled, scramble: scramble, grade: grade, answerText: answerText, quizOf: quizOf, bank: bank, pickQuiz: pickQuiz,
    blank: blank, clean: clean, openItem: openItem, finishLesson: finishLesson, markRead: markRead, finishQuiz: finishQuiz, finishExercise: finishExercise, seeFeed: seeFeed,
    streak: streak, doneToday: doneToday, lessonsOf: lessonsOf, pathProgress: pathProgress, find: find, resume: resume, nextLesson: nextLesson,
    allCards: allCards, deckCards: deckCards, schedule: schedule, answerCard: answerCard, session: session, deckStats: deckStats,
    merge: merge, same: same, validate: validate, validateFeed: validateFeed, feedSorted: feedSorted, feedUnseen: feedUnseen, searchTerms: searchTerms, termMap: termMap,
  };
}));
