// Fluent's page: draws the content (public/content/*) with the rules in
// fluent-core.js. Progress lives on the device (fluent-store.js); signed in,
// it is also merged with the account's copy. No model is called anywhere.
//
// Every URL is relative to BASE (the lab mounts the app under /fluent/).
// The page writes no inline script and no style attribute.
(function () {
  'use strict';
  var Core = window.FluentCore, C = window.FluentContent, Store = window.FluentStore;
  var esc = Core.esc, own = Core.own;
  var BASE = location.pathname.replace(/[^/]*$/, '');
  function $(sel, root) { return (root || document).querySelector(sel); }

  function safeStorage() { try { return window.localStorage; } catch (e) { return null; } }
  var st = Store.create(safeStorage() || { getItem: function () { throw new Error('none'); }, setItem: function () { throw new Error('none'); }, removeItem: function () {} });

  C.feed = { updated: '', entries: [] };
  var TERMS = Core.termMap(C.glossary);
  var state = {
    p: st.getProgress(), me: { signedIn: false }, feedState: 'loading',
    qs: {},          // answers on screen, by question key
    quiz: null,      // the quiz being sat
    cards: null,     // the flashcard sitting
    shown: {},       // exercises whose model answer is open
    rub: {},         // rubric ticks, by exercise
    snip: {},        // code snippets fetched so far, by file name
    lib: 'articles', // which side of Read is showing
    gq: '',          // the glossary search
    last: '',        // the last route drawn
  };

  var PATH_INFO = {
    beginner: { title: 'Beginner', blurb: 'What a model is, how to ask well, and what to check. No background needed.' },
    intermediate: { title: 'Intermediate', blurb: 'How the pieces work: sampling, embeddings, retrieval, tools, structured output, cost.' },
    advanced: { title: 'Advanced', blurb: 'Building things that hold up: agents, evals, caching, reliability and MCP servers.' },
  };
  var SECTION_INFO = { basics: 'AI basics', practice: 'Best practices', mcp: 'MCP' };
  var KIND_INFO = { model: 'Model', api: 'API', protocol: 'Protocol', tool: 'Tool', practice: 'Practice' };
  var QKIND = { choice: 'Multiple choice', tf: 'True or false', order: 'Put in order', spot: 'Spot the problem' };

  var I = {
    check: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12.500 4.500 4.500L19 7.500"/></svg>',
    chev: '<svg class="chev" viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg>',
    back: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 6-6 6 6 6"/></svg>',
    close: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>',
  };

  function today() { return Core.localDay(new Date()); }
  function signedIn() { return Boolean(state.me && state.me.signedIn); }
  function niceDay(day) {
    if (!Core.isDay(day)) return '';
    var d = new Date(day + 'T12:00:00');
    try { return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }); } catch (e) { return day; }
  }
  function plural(n, one, many) { return n + ' ' + (n === 1 ? one : (many || one + 's')); }

  /* ---------------- saving, and the optional account ---------------- */

  var syncTimer = null;
  function save(p) {
    state.p = p;
    st.putProgress(p);
    if (signedIn() && state.me.sync) { clearTimeout(syncTimer); syncTimer = setTimeout(pushProgress, 1500); }
  }
  function api(method, url, body) {
    return fetch(BASE + url, { method: method, credentials: 'same-origin', headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined })
      .then(function (res) {
        return res.json().catch(function () { return {}; }).then(function (data) {
          if (!res.ok) { var e = new Error(data.error || 'Something went wrong.'); e.status = res.status; throw e; }
          return data;
        });
      });
  }
  function pushProgress() {
    if (!signedIn() || !state.me.sync) return Promise.resolve();
    return api('PUT', 'api/progress', { progress: state.p }).then(function (r) {
      if (r && r.progress && !Core.same(r.progress, state.p)) { state.p = Core.merge(state.p, r.progress); st.putProgress(state.p); draw(false); }
    }).catch(function () { /* the device's own copy stands */ });
  }
  function loadMe() {
    return api('GET', 'api/me').then(function (me) { state.me = me; }).catch(function () { state.me = { signedIn: false }; }).then(function () {
      $('#acct').textContent = signedIn() ? 'Account' : 'Sign in';
      return state.me;
    });
  }
  /** Signed in: the account's progress and this device's become one. */
  function pullProgress() {
    if (!signedIn() || !state.me.sync) return Promise.resolve();
    return api('GET', 'api/progress').then(function (r) {
      var merged = Core.merge(state.p, r.progress);
      var changedHere = !Core.same(merged, state.p), changedThere = !Core.same(merged, r.progress);
      state.p = merged; st.putProgress(merged);
      if (changedHere) draw(false);
      if (changedThere) return pushProgress();
      return null;
    }).catch(function () { /* offline, or the account's copy is unavailable */ });
  }

  /* ---------------- small pieces ---------------- */

  function toast(msg, ms) {
    var old = $('.toast'); if (old) old.remove();
    var t = document.createElement('div');
    t.className = 'toast'; t.setAttribute('role', 'status'); t.textContent = msg;
    document.body.appendChild(t);
    setTimeout(function () { t.remove(); }, ms || 2600);
  }
  function say(msg) { var l = $('#live'); l.textContent = ''; setTimeout(function () { l.textContent = msg; }, 30); }
  function ring(pct, big) {
    var v = Math.max(0, Math.min(100, pct));
    return '<svg class="ring' + (big ? ' big' : '') + '" viewBox="0 0 40 40" role="img" aria-label="' + v + '% done"><circle class="track" cx="20" cy="20" r="16"/>' +
      (v > 0 ? '<circle class="fill" cx="20" cy="20" r="16" pathLength="100" stroke-dasharray="' + v + ' 100" transform="rotate(-90 20 20)"/>' : '') +
      '<text x="20" y="23.500" text-anchor="middle">' + v + '%</text></svg>';
  }
  function meter(done, of) {
    var w = of ? Math.round(done * 100 / of) : 0;
    return '<svg class="meter" viewBox="0 0 100 6" preserveAspectRatio="none" aria-hidden="true"><rect class="track" width="100" height="6" rx="3"/><rect class="fill" width="' + w + '" height="6" rx="3"/></svg>';
  }
  function crumb(to, label) { return '<a class="crumb" href="#' + to + '">' + I.back + esc(label) + '</a>'; }
  function tick(done, n) { return '<span class="tick' + (done ? ' done' : '') + '">' + (done ? I.check : (n || '')) + '</span>'; }
  function row(href, lead, title, sub, tail) {
    return '<li><a class="item" href="#' + href + '">' + lead + '<span class="grow"><span class="t">' + esc(title) + '</span>' + (sub ? '<br><span class="s">' + esc(sub) + '</span>' : '') + '</span>' + (tail || '') + I.chev + '</a></li>';
  }
  function prose(body) { return '<div class="prose">' + Core.render(body, TERMS) + '</div>'; }

  /* ---------------- questions ---------------- */

  /** The question a key names: l:<lesson>:<n>, z:<n> (the quiz being sat),
   *  x:<exercise>:<n>. */
  function findQ(key) {
    var parts = key.split(':');
    if (parts[0] === 'l') { var l = Core.find(C.lessons, parts[1]); return l ? l.check[Number(parts[2])] : null; }
    if (parts[0] === 'z') return state.quiz && state.quiz.items[Number(parts[1])] ? state.quiz.items[Number(parts[1])].q : null;
    if (parts[0] === 'x') { var x = Core.find(C.exercises, parts[1]); return x && x.questions ? x.questions[Number(parts[2])] : null; }
    return null;
  }
  function optBtn(act, key, i, mark, label, cls, done) {
    return '<button type="button" class="opt' + (cls ? ' ' + cls : '') + '" data-act="' + act + '" data-key="' + key + '" data-i="' + i + '"' + (done ? ' disabled' : '') + '><span class="mk" aria-hidden="true">' + mark + '</span><span>' + esc(label) + '</span></button>';
  }
  function questionHtml(q, key, n, total) {
    var s = state.qs[key] || {}, h = '<div class="card q" data-q="' + key + '">';
    h += '<p class="qn">' + (total > 1 ? 'Question ' + n + ' of ' + total + ' · ' : '') + QKIND[q.type] + '</p><p class="qt">' + esc(q.q) + '</p>';
    if (q.type === 'spot') h += '<pre class="code wrap"><code>' + esc(q.prompt) + '</code></pre>';
    if (q.type === 'choice' || q.type === 'spot') {
      h += '<div class="opts">' + q.options.map(function (o, i) {
        var cls = s.done ? (i === q.answer ? 'right' : (i === s.picked ? 'wrong' : '')) : '';
        return optBtn('pick', key, i, 'ABCDE'.charAt(i), o, cls, s.done);
      }).join('') + '</div>';
    } else if (q.type === 'tf') {
      h += '<div class="opts two">' + [true, false].map(function (v) {
        var cls = s.done ? (v === q.answer ? 'right' : (v === s.picked ? 'wrong' : '')) : '';
        return optBtn('tf', key, v ? 1 : 0, v ? 'T' : 'F', v ? 'True' : 'False', cls, s.done);
      }).join('') + '</div>';
    } else if (q.type === 'order') {
      var order = s.order || [], shownAs = Core.scramble(q.steps.length, key);
      h += '<p class="small muted">Tap the steps in the order they should happen.</p><div class="opts">' + shownAs.map(function (stepIndex) {
        var at = order.indexOf(stepIndex), cls = at >= 0 ? 'on' : '';
        if (s.done) cls = at === stepIndex ? 'right' : 'wrong';
        return optBtn('ord', key, stepIndex, at >= 0 ? String(at + 1) : '', q.steps[stepIndex], cls, s.done);
      }).join('') + '</div>';
      if (!s.done) h += '<div class="btn-row mt16"><button type="button" class="btn small" data-act="ordcheck" data-key="' + key + '"' + (order.length === q.steps.length ? '' : ' disabled') + '>Check the order</button><button type="button" class="btn small ghost" data-act="ordreset" data-key="' + key + '"' + (order.length ? '' : ' disabled') + '>Start again</button></div>';
    }
    if (s.done) {
      h += '<div class="why" tabindex="-1"><span class="verdict ' + (s.ok ? 'ok' : 'no') + '">' + (s.ok ? 'Correct' : 'Not quite') + '</span>';
      if (q.type === 'order' && !s.ok) h += '<span>The order: ' + q.steps.map(function (x, i) { return (i + 1) + '. ' + esc(x); }).join(' ') + '</span><br>';
      h += esc(q.why) + '</div>';
    }
    return h + '</div>';
  }
  function answer(key, value) {
    var q = findQ(key), s = state.qs[key] || {};
    if (!q || s.done) return;
    s.done = true; s.picked = value; s.ok = Core.grade(q, q.type === 'order' ? s.order : value);
    state.qs[key] = s;
    afterAnswer(key, s.ok);
    draw(false);
    say(s.ok ? 'Correct. ' + q.why : 'Not quite. ' + q.why);
    var box = $('[data-q="' + key + '"] .why');
    if (box) { try { box.focus({ preventScroll: true }); } catch (e) { /* older browsers */ } }
  }
  function tally(prefix, count) {
    var right = 0, done = 0, i, s;
    for (i = 0; i < count; i += 1) { s = state.qs[prefix + i]; if (s && s.done) { done += 1; if (s.ok) right += 1; } }
    return { right: right, done: done, all: done === count };
  }
  function afterAnswer(key, ok) {
    var parts = key.split(':'), t;
    if (parts[0] === 'l') {
      var l = Core.find(C.lessons, parts[1]);
      t = tally('l:' + l.id + ':', l.check.length);
      if (t.all) save(Core.finishLesson(state.p, l.id, t.right, l.check.length, today(), Date.now()));
    } else if (parts[0] === 'x') {
      var x = Core.find(C.exercises, parts[1]);
      t = tally('x:' + x.id + ':', x.questions.length);
      if (t.all) save(Core.finishExercise(state.p, x.id, t.right, x.questions.length, today(), Date.now()));
    } else if (parts[0] === 'z' && state.quiz) {
      if (ok) state.quiz.right += 1;
    }
  }
  function clearQs(prefix) { Object.keys(state.qs).forEach(function (k) { if (k.indexOf(prefix) === 0) delete state.qs[k]; }); }

  /* ---------------- views ---------------- */

  function viewHome() {
    var p = state.p, t = today(), r = Core.resume(C, p, t), h = '';
    var done = Object.keys(p.done).filter(function (id) { return Core.find(C.lessons, id); }).length;
    var due = Core.session(C, p, 'all', t).length, streak = Core.streak(p, t);
    var fresh = !done && !p.days.length;
    h += '<section class="hero"><h1>' + (fresh ? 'Understand AI. Then use it well.' : 'Welcome back.') + '</h1>' +
      (fresh ? '<p class="lede">Short lessons from zero to advanced, each with a quick check. Quizzes, flashcards, a glossary and hands-on practice. Free, and no sign-in.</p>' : '') + '</section>';
    if (r) {
      var sub = '';
      if (r.kind === 'lesson') { var l = Core.find(C.lessons, r.id); sub = PATH_INFO[l.path].title + ' · ' + SECTION_INFO[l.section] + ' · ' + Core.minutes(l.body) + ' min read'; }
      if (r.kind === 'cards') sub = 'Every lesson is done. A few minutes of review keeps it.';
      if (r.kind === 'article') { var a = Core.find(C.articles, r.id); sub = 'Every lesson is done. A longer read · ' + Core.minutes(a.body) + ' min'; }
      var to = r.kind === 'lesson' ? 'lesson/' + r.id : (r.kind === 'cards' ? 'cards/all' : 'article/' + r.id);
      h += '<section class="card now"><p class="kicker">' + (r.fresh ? 'Start here' : 'Continue') + '</p><p class="what">' + esc(r.title) + '</p><p class="how">' + esc(sub) + '</p>' +
        '<a class="btn" id="continue" href="#' + to + '">' + (r.fresh ? 'Start the first lesson' : 'Continue') + '</a></section>';
    } else {
      h += '<section class="card now"><p class="kicker">All caught up</p><p class="what">Every lesson done, nothing due.</p><p class="how">Come back tomorrow for flashcards, or take a quiz again.</p><a class="btn" href="#practice">Practice</a></section>';
    }
    h += '<div class="stats"><div><span class="n num">' + streak + '</span><span class="l">day streak' + (streak && !Core.doneToday(p, t) ? ' - keep it today' : '') + '</span></div>' +
      '<div><span class="n num">' + done + ' / ' + C.lessons.length + '</span><span class="l">lessons done</span></div>' +
      '<div><span class="n num">' + due + '</span><span class="l">' + (due === 1 ? 'card' : 'cards') + ' to review</span></div></div>';

    h += '<section class="section"><div class="section-title"><h2>Your paths</h2></div><ul class="list">' + Core.PATHS.map(function (id) {
      var pr = Core.pathProgress(C, p, id);
      return row('path/' + id, ring(pr.pct), PATH_INFO[id].title, pr.done + ' of ' + pr.total + ' lessons', '');
    }).join('') + '</ul></section>';

    h += '<section class="section"><div class="section-title"><h2>Practice</h2></div><ul class="list">' +
      row('cards', tick(false, ''), 'Flashcards', due ? plural(due, 'card') + ' ready now' : 'Nothing due right now', due ? '<span class="chip s-acc num">' + due + '</span>' : '') +
      row('practice', tick(false, ''), 'Quizzes, exercises and code', 'Prompt rewrites, MCP exercises, copy-ready guides', '') + '</ul></section>';

    var feed = Core.feedSorted(C.feed), unseen = Core.feedUnseen(C.feed, p);
    h += '<section class="section"><div class="section-title"><h2>What’s new</h2>' + (unseen ? '<span class="chip s-acc">' + unseen + ' new</span>' : '') + '</div>';
    if (feed.length) {
      h += '<ul class="list">' + feed.slice(0, 2).map(function (e) { return row('new', '', e.title, KIND_INFO[e.kind] + ' · added ' + niceDay(e.added), ''); }).join('') + '</ul>' +
        '<p class="quietline"><a class="link-btn" href="#new">See all ' + feed.length + '</a></p>';
    } else h += '<p class="muted">' + (state.feedState === 'failed' ? 'The feed could not be loaded. Everything else works.' : 'Loading…') + '</p>';
    h += '</section>';

    var unread = C.articles.filter(function (a) { return !own(p.read, a.id); })[0];
    if (unread) h += '<section class="section"><div class="section-title"><h2>A longer read</h2></div><ul class="list">' + row('article/' + unread.id, '', unread.title, unread.dek + ' · ' + Core.minutes(unread.body) + ' min', '') + '</ul></section>';

    h += '<p class="small muted mt24">' + (st.persistent() ? 'Your progress is saved on this device.' : 'This browser is not letting Fluent save, so progress will last only until this tab closes.') +
      (signedIn() ? ' You are signed in, so it follows you to your other devices.' : ' <button type="button" class="link-btn" data-act="account">Sign in (free)</button> to keep it across devices - optional.') + '</p>';
    if (!fresh && !signedIn()) h += '<p class="small muted"><button type="button" class="link-btn" data-act="reset">Start over on this device</button></p>';
    return h;
  }

  function viewLearn() {
    var p = state.p;
    return '<h1>Learn</h1><p class="lede mt8">Three paths, each a sequence of short lessons. Start anywhere; every lesson ends with a quick check.</p>' +
      Core.PATHS.map(function (id) {
        var pr = Core.pathProgress(C, p, id), ls = Core.lessonsOf(C, id);
        var mins = ls.reduce(function (n, l) { return n + Core.minutes(l.body); }, 0);
        return '<a class="card pathcard mt16 item" href="#path/' + id + '">' + ring(pr.pct, true) + '<span class="grow"><span class="t big">' + PATH_INFO[id].title + '</span><br><span class="s">' + esc(PATH_INFO[id].blurb) + '</span><br><span class="s num">' + pr.done + ' of ' + pr.total + ' lessons · about ' + mins + ' min in all</span></span>' + I.chev + '</a>';
      }).join('');
  }

  function quizLine(z) {
    var best = state.p.quiz[z.id];
    return row('quiz/' + z.id, tick(Boolean(best), '?'), z.title, best ? 'Best: ' + best.best + ' of ' + best.of + ' · taken ' + plural(best.n, 'time') : 'Up to ' + Math.min(Core.LIMITS.quizSize, Core.bank(C, z.id).length) + ' questions, a different set each time', '');
  }
  function viewPath(id) {
    if (Core.PATHS.indexOf(id) < 0) return viewMissing();
    var p = state.p, pr = Core.pathProgress(C, p, id), n = 0;
    var h = crumb('learn', 'Learn') + '<div class="pathhead">' + ring(pr.pct, true) + '<div class="grow"><h1>' + PATH_INFO[id].title + '</h1><p class="meta num">' + pr.done + ' of ' + pr.total + ' lessons done</p></div></div><p class="lede mt16">' + esc(PATH_INFO[id].blurb) + '</p>';
    Core.SECTIONS.forEach(function (sec) {
      var ls = Core.lessonsOf(C, id).filter(function (l) { return l.section === sec; });
      h += '<section class="section"><div class="section-title"><h2>' + SECTION_INFO[sec] + '</h2></div><ul class="list">' + ls.map(function (l) {
        n += 1;
        return row('lesson/' + l.id, tick(own(p.done, l.id), n), l.title, l.summary + ' · ' + Core.minutes(l.body) + ' min', '');
      }).join('') + '</ul></section>';
    });
    h += '<section class="section"><div class="section-title"><h2>Test yourself</h2></div><ul class="list">' + quizLine(Core.quizOf('path-' + id)) + '</ul></section>';
    return h;
  }

  function viewLesson(id) {
    var l = Core.find(C.lessons, id);
    if (!l) return viewMissing();
    var p = state.p, prefix = 'l:' + l.id + ':', t = tally(prefix, l.check.length), next = Core.nextLesson(C, l.id);
    var h = crumb('path/' + l.path, PATH_INFO[l.path].title) + '<p class="kicker">' + SECTION_INFO[l.section] + '</p><h1>' + esc(l.title) + '</h1>' +
      '<p class="meta">' + Core.minutes(l.body) + ' min read' + (own(p.done, l.id) ? ' · done ' + niceDay(p.done[l.id]) : '') + '</p>' + prose(l.body);
    h += '<section class="section" id="check"><div class="section-title"><h2>Quick check</h2></div><p class="muted small">' + plural(l.check.length, 'question') + '. Right or wrong, you get the explanation.</p>' +
      l.check.map(function (q, i) { return questionHtml(q, prefix + i, i + 1, l.check.length); }).join('') + '</section>';
    if (t.all) {
      h += '<div class="card done-card"><h2>Lesson complete</h2><p>' + t.right + ' of ' + l.check.length + ' right.' + (t.right < l.check.length ? ' The explanations above are the part worth keeping.' : '') + '</p><div class="btn-row">' +
        (next ? '<a class="btn" id="nextLesson" href="#lesson/' + next.id + '">Next: ' + esc(next.title) + '</a>' : '<a class="btn" href="#practice">Practice</a>') +
        '<button type="button" class="btn ghost" data-act="redo" data-id="' + l.id + '">Try the check again</button></div></div>';
    } else if (next && own(p.done, l.id)) {
      h += '<p class="quietline"><a class="link-btn" href="#lesson/' + next.id + '">Next: ' + esc(next.title) + '</a></p>';
    }
    return h;
  }

  function viewPractice() {
    var p = state.p, t = today(), due = Core.session(C, p, 'all', t).length;
    var prompts = C.exercises.filter(function (x) { return x.kind === 'prompt'; }), mcps = C.exercises.filter(function (x) { return x.kind === 'mcp'; });
    var doneOf = function (list) { return list.filter(function (x) { return own(p.ex, x.id); }).length; };
    return '<h1>Practice</h1><p class="lede mt8">Remember it, test it, then do it.</p>' +
      '<section class="section first"><ul class="list">' +
      row('cards', tick(false, ''), 'Flashcards', due ? plural(due, 'card') + ' ready now' : 'Nothing due right now', due ? '<span class="chip s-acc num">' + due + '</span>' : '') +
      row('exercises', tick(false, ''), 'Prompt exercises', 'Rewrite a weak prompt, then check it against a rubric · ' + doneOf(prompts) + ' of ' + prompts.length + ' done', '') +
      row('exercises', tick(false, ''), 'MCP exercises', 'Read a config, design tools, spot the security problem · ' + doneOf(mcps) + ' of ' + mcps.length + ' done', '') +
      row('guides', tick(false, ''), 'Code guides', plural(C.guides.length, 'copy-ready setup guide') + ': the Claude API and MCP', '') +
      '</ul></section>' +
      '<section class="section"><div class="section-title"><h2>Quizzes</h2></div><ul class="list">' + Core.QUIZZES.map(quizLine).join('') + '</ul></section>';
  }

  function startQuiz(id) {
    var z = Core.quizOf(id), was = state.p.quiz[id];
    clearQs('z:');
    state.quiz = { id: id, title: z.title, items: Core.pickQuiz(C, id, String(was ? was.n : 0)), at: 0, right: 0, finished: false };
  }
  function viewQuiz(id) {
    if (!Core.quizOf(id)) return viewMissing();
    if (!state.quiz || state.quiz.id !== id) startQuiz(id);
    var z = state.quiz, h = crumb('practice', 'Practice') + '<h1>' + esc(z.title) + '</h1>';
    if (z.finished) {
      var best = state.p.quiz[id], missed = z.items.map(function (it, i) { return { it: it, s: state.qs['z:' + i] }; }).filter(function (x) { return x.s && !x.s.ok; });
      h += '<div class="card now"><p class="kicker">Your score</p><p class="scorebig">' + z.right + ' / ' + z.items.length + '</p><p class="how">' + (best ? 'Best so far: ' + best.best + ' of ' + best.of + '.' : '') + ' Each sitting draws a different set.</p>' +
        '<div class="btn-row"><button type="button" class="btn" data-act="quizagain" data-id="' + id + '">Take it again</button><a class="btn ghost" href="#practice">Done</a></div></div>';
      if (missed.length) {
        h += '<section class="section"><div class="section-title"><h2>Worth another look</h2></div>' + missed.map(function (x) {
          var lesson = x.it.from ? Core.find(C.lessons, x.it.from) : null;
          return '<div class="card q"><p class="qt">' + esc(x.it.q.q) + '</p><div class="why"><span class="verdict ok">' + esc(Core.answerText(x.it.q)) + '</span>' + esc(x.it.q.why) + '</div>' +
            (lesson ? '<p class="quietline"><a class="link-btn" href="#lesson/' + lesson.id + '">Read: ' + esc(lesson.title) + '</a></p>' : '') + '</div>';
        }).join('') + '</section>';
      } else h += '<p class="mt16">Nothing missed.</p>';
      return h;
    }
    var key = 'z:' + z.at, s = state.qs[key] || {};
    h += '<p class="meta num">Question ' + (z.at + 1) + ' of ' + z.items.length + '</p>' + meter(z.at + (s.done ? 1 : 0), z.items.length) + questionHtml(z.items[z.at].q, key, z.at + 1, 1);
    if (s.done) h += '<button type="button" class="btn block" id="quizNext" data-act="quiznext">' + (z.at + 1 === z.items.length ? 'See your score' : 'Next question') + '</button>';
    return h;
  }

  function viewDecks() {
    var p = state.p, t = today();
    return crumb('practice', 'Practice') + '<h1>Flashcards</h1><p class="lede mt8">A card you find easy comes back later; one you miss comes back today. Up to ' + Core.LIMITS.newPerDay + ' new cards a day.</p>' +
      '<section class="section first"><ul class="list">' + Core.DECKS.map(function (d) {
        var s = Core.deckStats(C, p, d.id, t);
        var sub = s.sitting ? plural(s.sitting, 'card') + ' ready · ' + s.started + ' of ' + s.total + ' started' : (s.started ? 'Nothing due' + (s.next ? ' until ' + niceDay(s.next) : '') + ' · ' + s.started + ' of ' + s.total + ' started' : s.total + ' cards');
        return row('cards/' + d.id, tick(s.total > 0 && s.learned === s.total, ''), d.title, sub, s.sitting ? '<span class="chip s-acc num">' + s.sitting + '</span>' : '');
      }).join('') + '</ul></section>';
  }
  function gap(card, answer) {
    var i = Core.schedule(card, answer, today()).i;
    return i === 0 ? 'today' : (i === 1 ? '1 day' : i + ' days');
  }
  function viewCards(deck) {
    var d = Core.DECKS.filter(function (x) { return x.id === deck; })[0];
    if (!d) return viewMissing();
    if (!state.cards || state.cards.deck !== deck) {
      state.cards = { deck: deck, queue: Core.session(C, state.p, deck, today()).map(function (c) { return c.id; }), shown: false, seen: 0 };
      state.cards.total = state.cards.queue.length;
    }
    var k = state.cards, h = crumb('cards', 'Flashcards') + '<h1>' + esc(d.title) + '</h1>';
    if (!k.queue.length) {
      var s = Core.deckStats(C, state.p, deck, today());
      return h + '<div class="card done-card"><h2>' + (k.seen ? 'Done for now' : 'Nothing due') + '</h2><p>' + (k.seen ? plural(k.seen, 'answer') + ' today. ' : '') + (s.next ? 'The next card is due ' + niceDay(s.next) + '.' : (s.started < s.total ? 'More new cards tomorrow.' : '')) + '</p><div class="btn-row"><a class="btn" href="#cards">All decks</a><a class="btn ghost" href="#home">Home</a></div></div>';
    }
    var card = Core.find(Core.allCards(C), k.queue[0]), sched = state.p.cards[card.id];
    h += '<p class="meta num">' + plural(k.queue.length, 'card') + ' left' + (sched ? '' : ' · new') + '</p>' + meter(k.total - k.queue.length, k.total) +
      '<div class="card face"><p class="front">' + esc(card.front) + '</p>' + (k.shown ? '<p class="back" id="back" tabindex="-1">' + esc(card.back) + '</p>' : '') + '</div>';
    if (!k.shown) h += '<button type="button" class="btn block" id="showBack" data-act="flip">Show the answer</button>';
    else {
      h += '<div class="grade"><button type="button" class="btn ghost" data-act="grade" data-a="again">Again<small>' + gap(sched, 'again') + '</small></button>' +
        '<button type="button" class="btn" data-act="grade" data-a="good">Good<small>' + gap(sched, 'good') + '</small></button>' +
        '<button type="button" class="btn ghost" data-act="grade" data-a="easy">Easy<small>' + gap(sched, 'easy') + '</small></button></div>';
    }
    return h;
  }

  function viewExercises() {
    var p = state.p;
    var list = function (kind) {
      return '<ul class="list">' + C.exercises.filter(function (x) { return x.kind === kind; }).map(function (x) {
        var d = p.ex[x.id];
        return row('ex/' + x.id, tick(Boolean(d), ''), x.title, (x.level ? PATH_INFO[x.level].title : '') + (d ? ' · ' + d.met + ' of ' + d.of + ' on ' + niceDay(d.at) : ''), '');
      }).join('') + '</ul>';
    };
    return crumb('practice', 'Practice') + '<h1>Hands-on</h1><p class="lede mt8">No model is called. You write, then check your own work against a rubric and a model answer.</p>' +
      '<section class="section first"><div class="section-title"><h2>Prompt exercises</h2></div>' + list('prompt') + '</section>' +
      '<section class="section"><div class="section-title"><h2>MCP exercises</h2></div>' + list('mcp') + '</section>';
  }
  function codeBox(label, text, copyAttr) {
    return '<div class="codebox"><div class="bar"><span>' + esc(label) + '</span><button type="button" class="btn small" data-act="copy" ' + copyAttr + '>Copy</button></div><pre class="code wrap"><code>' + esc(text) + '</code></pre></div>';
  }
  function viewExercise(id) {
    var x = Core.find(C.exercises, id);
    if (!x) return viewMissing();
    var d = state.p.ex[x.id], h = crumb('exercises', 'Hands-on') + '<p class="kicker">' + (x.kind === 'prompt' ? 'Prompt exercise' : 'MCP exercise') + (x.level ? ' · ' + PATH_INFO[x.level].title : '') + '</p><h1>' + esc(x.title) + '</h1>';
    h += '<p class="lede mt16">' + esc(x.kind === 'prompt' ? x.task : x.scenario) + '</p>';
    if (x.kind === 'prompt') h += '<h2 class="mt24">The weak prompt</h2><pre class="code wrap mt8"><code>' + esc(x.weak) + '</code></pre>';
    if (x.shown) h += '<pre class="code mt16"><code>' + esc(x.shown) + '</code></pre>';
    if (x.questions) {
      var t = tally('x:' + x.id + ':', x.questions.length);
      h += x.questions.map(function (q, i) { return questionHtml(q, 'x:' + x.id + ':' + i, i + 1, x.questions.length); }).join('');
      if (t.all) h += '<div class="card done-card"><h2>Exercise done</h2><p>' + t.right + ' of ' + x.questions.length + ' right.</p><div class="btn-row"><a class="btn" href="#exercises">More exercises</a><button type="button" class="btn ghost" data-act="redoex" data-id="' + x.id + '">Try again</button></div></div>';
      return h;
    }
    var draft = st.getDrafts()[x.id] || '', open = Boolean(state.shown[x.id]), ticks = state.rub[x.id] || {};
    h += '<label class="field mt24"><span>' + (x.kind === 'prompt' ? 'Your rewrite' : 'Your design') + ' (kept on this device)</span><textarea class="input tall" id="draft" data-id="' + x.id + '" rows="8" maxlength="' + Store.MAX_DRAFT + '" placeholder="' + (x.kind === 'prompt' ? 'Rewrite the prompt so a capable stranger could do the task well.' : 'List each tool: its name, what it takes, what it returns.') + '">' + esc(draft) + '</textarea></label>';
    if (!open) {
      h += '<button type="button" class="btn block" id="reveal" data-act="reveal" data-id="' + x.id + '">Check my ' + (x.kind === 'prompt' ? 'rewrite' : 'design') + '</button>' +
        '<p class="quietline center"><button type="button" class="link-btn" data-act="reveal" data-id="' + x.id + '" data-force="1">Show the model answer without writing one</button></p>';
      return h;
    }
    var met = x.rubric.filter(function (_r, i) { return ticks[i]; }).length;
    h += '<section class="section"><div class="section-title"><h2>Check it yourself</h2><span class="chip s-acc num" id="met">' + met + ' of ' + x.rubric.length + '</span></div><p class="muted small">Tick each thing your version does. Be strict: this is for you.</p><div class="rubric">' +
      x.rubric.map(function (r, i) { return '<label class="check"><input type="checkbox" data-act="rub" data-id="' + x.id + '" data-i="' + i + '"' + (ticks[i] ? ' checked' : '') + '><span>' + esc(r) + '</span></label>'; }).join('') + '</div></section>' +
      '<section class="section"><div class="section-title"><h2>A model answer</h2></div>' + codeBox('One good version', x.model, 'data-ex="' + x.id + '"') +
      (x.notes ? '<p class="mt16">' + esc(x.notes) + '</p>' : '') + '</section>' +
      (d ? '<p class="small muted">Saved: ' + d.met + ' of ' + d.of + ' on ' + niceDay(d.at) + '.</p>' : '') +
      '<p class="quietline"><a class="link-btn" href="#exercises">More exercises</a></p>';
    return h;
  }

  function viewGuides() {
    return crumb('practice', 'Practice') + '<h1>Code guides</h1><p class="lede mt8">Copy-ready setup for the Claude API and MCP. Each one says which documentation it was checked against, and when.</p>' +
      '<section class="section first"><ul class="list">' + C.guides.map(function (g) { return row('guide/' + g.id, '', g.title, plural(g.steps.length, 'step') + ' · checked ' + niceDay(g.checked), ''); }).join('') + '</ul></section>';
  }
  function loadSnippets(g) {
    g.steps.forEach(function (s) {
      if (!s.file || own(state.snip, s.file)) return;
      state.snip[s.file] = null;
      fetch(BASE + 'content/snippets/' + s.file).then(function (r) { if (!r.ok) throw new Error('missing'); return r.text(); })
        .then(function (text) { state.snip[s.file] = text.replace(/\s+$/, ''); }, function () { state.snip[s.file] = false; })
        .then(function () { if (state.last === 'guide/' + g.id) draw(false); });
    });
  }
  function viewGuide(id) {
    var g = Core.find(C.guides, id);
    if (!g) return viewMissing();
    loadSnippets(g);
    var h = crumb('guides', 'Code guides') + '<h1>' + esc(g.title) + '</h1><p class="lede mt16">' + esc(g.intro) + '</p>' +
      '<p class="ribbon mt16">Checked on ' + niceDay(g.checked) + ' against: ' + esc(g.source) + '. APIs change - if something here fails, check the current documentation.</p>';
    g.steps.forEach(function (s, i) {
      h += '<div class="stepn"><span class="n num">' + (i + 1) + '</span><p>' + esc(s.text) + '</p></div>';
      if (s.file) {
        var text = state.snip[s.file];
        h += '<div class="codebox"><div class="bar"><span>' + esc(s.label) + '</span><button type="button" class="btn small" data-act="copy" data-file="' + esc(s.file) + '"' + (text ? '' : ' disabled') + '>Copy</button></div><pre class="code"><code>' + (text ? esc(text) : (text === false ? 'This snippet could not be loaded. Reload to try again.' : 'Loading…')) + '</code></pre></div>';
      }
    });
    if (g.notes) h += '<section class="section"><div class="section-title"><h2>Worth knowing</h2></div><ul class="notes">' + g.notes.map(function (n) { return '<li>' + esc(n) + '</li>'; }).join('') + '</ul></section>';
    return h;
  }

  function libSwitch() {
    var unseen = Core.feedUnseen(C.feed, state.p);
    return '<div class="seg" role="group" aria-label="Read"><button type="button" data-act="nav" data-to="library" aria-pressed="' + (state.lib === 'articles') + '">Articles</button><button type="button" data-act="nav" data-to="new" aria-pressed="' + (state.lib === 'new') + '">What’s new' + (unseen && state.lib !== 'new' ? ' (' + unseen + ')' : '') + '</button></div>';
  }
  function viewLibrary() {
    state.lib = 'articles';
    var p = state.p, read = C.articles.filter(function (a) { return own(p.read, a.id); }).length;
    return '<h1>Read</h1>' + libSwitch() + '<p class="muted small">Theory and longer pieces · ' + read + ' of ' + C.articles.length + ' read</p><ul class="list">' +
      C.articles.map(function (a) { return row('article/' + a.id, tick(own(p.read, a.id), ''), a.title, a.dek + ' · ' + Core.minutes(a.body) + ' min', ''); }).join('') + '</ul>';
  }
  function viewArticle(id) {
    var a = Core.find(C.articles, id);
    if (!a) return viewMissing();
    var isRead = own(state.p.read, a.id);
    return crumb('library', 'Read') + '<h1>' + esc(a.title) + '</h1><p class="lede mt8">' + esc(a.dek) + '</p><p class="meta">' + Core.minutes(a.body) + ' min read · about ' + (Math.round(Core.words(a.body) / 50) * 50) + ' words' + (isRead ? ' · read ' + niceDay(state.p.read[a.id]) : '') + '</p>' +
      prose(a.body) + '<div class="btn-row mt24"><button type="button" class="btn' + (isRead ? ' ghost' : '') + '" id="markRead" data-act="read" data-id="' + a.id + '" aria-pressed="' + isRead + '">' + (isRead ? 'Read - mark as unread' : 'Mark as read') + '</button><a class="btn ghost" href="#library">All articles</a></div>';
  }
  function viewNew() {
    state.lib = 'new';
    var feed = Core.feedSorted(C.feed), seen = state.p.seen;
    var h = '<h1>Read</h1>' + libSwitch() + '<p class="muted small">New tools and changes worth knowing about. The date on each entry is when it was added here, not a release date. In the app only: nothing is emailed or pushed.</p>';
    if (!feed.length) return h + '<p class="empty">' + (state.feedState === 'failed' ? 'The feed could not be loaded. Reload to try again.' : 'Loading…') + '</p>';
    return h + '<ul class="feed">' + feed.map(function (e) {
      var src = e.source ? (e.source.url ? '<a href="' + esc(e.source.url) + '" target="_blank" rel="noopener noreferrer">' + esc(e.source.label) + '</a>' : esc(e.source.label)) : '';
      return '<li id="feed-' + e.id + '"><div class="chips"><span class="chip">' + KIND_INFO[e.kind] + '</span>' + (!seen || e.added > seen ? '<span class="chip s-acc">New</span>' : '') + '</div><h3>' + esc(e.title) + '</h3><p>' + esc(e.summary) + '</p>' +
        '<p class="whyline"><strong>Why it matters.</strong> ' + esc(e.why) + '</p><p class="src">Added ' + niceDay(e.added) + (src ? ' · Source: ' + src : '') + '</p></li>';
    }).join('') + '</ul>';
  }

  function glossaryList() {
    var hits = Core.searchTerms(C.glossary, state.gq);
    if (!hits.length) return '<p class="empty">No term matches “' + esc(state.gq) + '”. Try a shorter word.</p>';
    return '<p class="muted small num" id="gcount">' + (state.gq ? plural(hits.length, 'term') + ' found' : plural(hits.length, 'term')) + '</p><ul class="gl">' + hits.map(function (t) {
      return '<li><button type="button" data-act="term" data-id="' + t.id + '"><span class="t">' + esc(t.term) + '</span><span class="d">' + esc(t.def) + '</span></button></li>';
    }).join('') + '</ul>';
  }
  function viewGlossary() {
    return '<h1>Glossary</h1><label class="field search"><span>Search ' + C.glossary.length + ' terms</span><input class="input" id="gq" type="search" autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="token, RAG, MCP…" value="' + esc(state.gq) + '"></label><div id="glist">' + glossaryList() + '</div>';
  }
  function viewMissing() { return '<h1>Not found</h1><p class="lede mt8">That page is not here.</p><a class="btn mt16" href="#home">Home</a>'; }

  /* ---------------- sheets ---------------- */

  var opener = null;
  function sheet(html, label) {
    var s = $('#sheet');
    opener = document.activeElement;
    s.innerHTML = '<button type="button" class="ibtn close" data-act="closesheet" aria-label="Close">' + I.close + '</button><div class="body">' + html + '</div>';
    s.setAttribute('aria-label', label || 'Dialog');
    s.hidden = false; $('#sheetBack').hidden = false; document.body.classList.add('sheet-open');
    var h = $('h2', s); if (h) { h.tabIndex = -1; h.focus(); }
    return s;
  }
  function closeSheet() {
    var s = $('#sheet');
    if (s.hidden) return;
    s.hidden = true; s.innerHTML = ''; $('#sheetBack').hidden = true; document.body.classList.remove('sheet-open');
    if (opener && document.contains(opener)) { try { opener.focus(); } catch (e) { /* gone */ } }
    opener = null;
  }
  function openTerm(id) {
    var t = Core.find(C.glossary, id);
    if (!t) return;
    var h = '<h2>' + esc(t.term) + '</h2><p class="defn">' + esc(t.def) + '</p>';
    if (t.also && t.also.length) h += '<p class="small muted">Also called: ' + esc(t.also.join(', ')) + '</p>';
    if (t.see && t.see.length) h += '<h3>See also</h3><div class="btn-row">' + t.see.map(function (sid) { return '<button type="button" class="btn small quiet" data-act="term" data-id="' + sid + '">' + esc(TERMS[sid]) + '</button>'; }).join('') + '</div>';
    if (state.last !== 'glossary') h += '<p class="quietline mt16"><a class="link-btn" href="#glossary" data-act="closesheet">Open the glossary</a></p>';
    sheet(h, t.term);
  }

  var FREE_LINE = 'Fluent is free and needs no account. A free account does one thing: your progress follows you to your other devices. One account works across every app on this site.';
  function pkOk() { return Boolean(window.Passkey && window.Passkey.supported() && !/\.run\.app$/.test(location.hostname)); }
  function showError(err, where) {
    var msg = err instanceof TypeError ? 'You look offline. Try again when you are back.' : (err && err.message) || 'Something went wrong.';
    if (where) where.innerHTML = '<p class="err" role="alert">' + esc(msg) + '</p>'; else toast(msg, 4500);
  }
  function openAccount() {
    if (signedIn()) return openAccountSheet();
    var mode = 'register';
    var root = sheet('', 'Account');
    function draw2() {
      $('.body', root).innerHTML =
        '<h2 tabindex="-1">' + (mode === 'register' ? 'Create a free account' : 'Welcome back') + '</h2><p class="muted">' + esc(FREE_LINE) + '</p>' +
        '<form id="authForm"><label class="field"><span>Your email (for your account only - never shown to anyone)</span><input class="input" name="email" type="email" autocomplete="email" required></label>' +
        '<label class="field"><span>Password' + (mode === 'register' ? ' (10+ characters)' : '') + '</span><input class="input" name="password" type="password" autocomplete="' + (mode === 'register' ? 'new-password' : 'current-password') + '" required minlength="' + (mode === 'register' ? 10 : 1) + '"></label>' +
        '<div id="authErr"></div><button class="btn block" type="submit">' + (mode === 'register' ? 'Create free account' : 'Sign in') + '</button></form>' +
        (pkOk() && mode === 'login' ? '<button class="btn ghost block" id="pkBtn" type="button">Sign in with Face ID / passkey</button>' : '') +
        '<p class="small muted center mt16">' + (mode === 'register' ? 'Already have an account? <button class="link-btn" id="flip" type="button">Sign in</button>' : 'New here? <button class="link-btn" id="flip" type="button">Create an account</button>') + '</p>';
      function done() { closeSheet(); return loadMe().then(pullProgress).then(function () { toast('You’re in. Your progress is on your account.'); draw(false); }); }
      $('#flip', root).addEventListener('click', function () { mode = mode === 'register' ? 'login' : 'register'; draw2(); });
      $('#authForm', root).addEventListener('submit', function (e) {
        e.preventDefault();
        var f = e.target, btn = $('button[type=submit]', f);
        btn.disabled = true;
        api('POST', 'api/auth/' + (mode === 'register' ? 'register' : 'login'), { email: f.email.value, password: f.password.value })
          .then(done).catch(function (err) { btn.disabled = false; showError(err, $('#authErr', root)); });
      });
      var pk = $('#pkBtn', root);
      if (pk) pk.addEventListener('click', function () {
        window.Passkey.signIn(BASE + 'api/auth/passkey').then(done).catch(function (err) { if (!window.Passkey.cancelled(err)) showError(err, $('#authErr', root)); });
      });
    }
    draw2();
    $('h2', root).focus();
    return null;
  }
  function openAccountSheet() {
    var root = sheet('<h2>Account</h2><p class="small muted">' + esc(state.me.email) + '</p><p class="small">Your progress is kept on this account as well as on this device, so it is there when you sign in somewhere else. Nobody else ever sees this address.</p>' +
      '<button class="btn ghost block" id="signOut" type="button">Sign out</button>' +
      '<h3>This device</h3><button class="btn danger block" id="resetAll" type="button">Start over: clear my progress</button>', 'Account');
    $('#signOut', root).addEventListener('click', function () {
      api('POST', 'api/auth/logout').then(function () { closeSheet(); state.me = { signedIn: false }; $('#acct').textContent = 'Sign in'; draw(false); }).catch(showError);
    });
    $('#resetAll', root).addEventListener('click', function () {
      if (!window.confirm('Clear every lesson, quiz, flashcard and draft - on this device and on your account?')) return;
      api('DELETE', 'api/progress').catch(function () { /* the device is still cleared */ }).then(function () { resetLocal(); closeSheet(); });
    });
  }
  function resetLocal() {
    st.reset(); state.p = Core.blank(); state.qs = {}; state.quiz = null; state.cards = null; state.shown = {}; state.rub = {};
    toast('Cleared. A fresh start.'); location.hash = '#home'; draw(true);
  }

  /* ---------------- copy ---------------- */

  function copyText(text, btn) {
    function ok() { var was = btn.textContent; btn.textContent = 'Copied'; say('Copied.'); setTimeout(function () { if (document.contains(btn)) btn.textContent = was === 'Copied' ? 'Copy' : was; }, 1800); }
    function old() {
      var ta = document.createElement('textarea');
      ta.value = text; ta.setAttribute('readonly', ''); ta.className = 'vh';
      document.body.appendChild(ta); ta.select();
      var done = false;
      try { done = document.execCommand('copy'); } catch (e) { done = false; }
      ta.remove();
      if (done) ok(); else toast('Could not copy. Select the text and copy it by hand.', 4000);
    }
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(ok, old); else old();
  }

  /* ---------------- routing and drawing ---------------- */

  var TAB_OF = { home: 'home', learn: 'learn', path: 'learn', lesson: 'learn', practice: 'practice', cards: 'practice', quiz: 'practice', exercises: 'practice', ex: 'practice', guides: 'practice', guide: 'practice', library: 'library', article: 'library', 'new': 'library', glossary: 'glossary' };
  function parse() {
    var raw = decodeURIComponent(location.hash.replace(/^#\/?/, '')).split('/');
    var name = raw[0] || 'home';
    return { name: own(TAB_OF, name) ? name : 'missing', id: /^[a-z0-9-]{1,40}$/.test(raw[1] || '') ? raw[1] : '' };
  }
  function titleOf(r) {
    var x;
    if (r.name === 'lesson' && (x = Core.find(C.lessons, r.id))) return x.title;
    if (r.name === 'article' && (x = Core.find(C.articles, r.id))) return x.title;
    if (r.name === 'guide' && (x = Core.find(C.guides, r.id))) return x.title;
    if (r.name === 'ex' && (x = Core.find(C.exercises, r.id))) return x.title;
    if (r.name === 'path' && PATH_INFO[r.id]) return PATH_INFO[r.id].title + ' path';
    return { home: '', learn: 'Learn', practice: 'Practice', cards: 'Flashcards', quiz: 'Quiz', exercises: 'Hands-on', guides: 'Code guides', library: 'Read', 'new': 'What’s new', glossary: 'Glossary' }[r.name] || '';
  }
  function render(r) {
    switch (r.name) {
      case 'home': return viewHome();
      case 'learn': return viewLearn();
      case 'path': return viewPath(r.id);
      case 'lesson': return viewLesson(r.id);
      case 'practice': return viewPractice();
      case 'quiz': return viewQuiz(r.id);
      case 'cards': return r.id ? viewCards(r.id) : viewDecks();
      case 'exercises': return viewExercises();
      case 'ex': return viewExercise(r.id);
      case 'guides': return viewGuides();
      case 'guide': return viewGuide(r.id);
      case 'library': return viewLibrary();
      case 'article': return viewArticle(r.id);
      case 'new': return viewNew();
      case 'glossary': return viewGlossary();
      default: return viewMissing();
    }
  }
  /** Draw the route. `moved` is true when the route changed: the page then
   *  starts at the top with focus on the main region. */
  function draw(moved) {
    var r = parse(), key = r.name + (r.id ? '/' + r.id : '');
    if (moved) {
      closeSheet();
      if (r.name !== 'cards' || !r.id) state.cards = null;
      if (r.name !== 'quiz') state.quiz = null;
      if (r.name === 'lesson') {
        var l = Core.find(C.lessons, r.id);
        if (l && !(state.p.last && state.p.last.kind === 'lesson' && state.p.last.id === l.id)) save(Core.openItem(state.p, 'lesson', l.id, Date.now()));
      }
      if (r.name === 'new') {
        var newest = Core.feedSorted(C.feed)[0];
        // Drawn first with the "New" marks, then remembered as seen.
        if (newest) setTimeout(function () { save(Core.seeFeed(state.p, newest.added, Date.now())); }, 0);
      }
    }
    var main = $('#main'), at = document.activeElement;
    // Someone is typing (a draft, the glossary search): a redraw that was
    // not asked for by a tap waits until they leave the box.
    if (!moved && state.last === key && at && main.contains(at) && (at.tagName === 'TEXTAREA' || (at.tagName === 'INPUT' && at.type !== 'checkbox')) && !state.force) { state.stale = true; return; }
    state.stale = false;
    state.last = key;
    main.innerHTML = render(r);
    var tab = TAB_OF[r.name] || '';
    Array.prototype.forEach.call(document.querySelectorAll('[data-tab]'), function (b) {
      if (b.getAttribute('data-tab') === tab) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
    });
    var t = titleOf(r);
    document.title = (t ? t + ' - ' : '') + 'Fluent';
    if (moved) { window.scrollTo(0, 0); try { main.focus({ preventScroll: true }); } catch (e) { main.focus(); } }
  }

  function onClick(e) {
    var el = e.target.closest ? e.target.closest('[data-act]') : null;
    if (!el) return;
    var act = el.getAttribute('data-act'), key = el.getAttribute('data-key'), id = el.getAttribute('data-id'), s, q;
    if (act === 'nav') { e.preventDefault(); var to = '#' + el.getAttribute('data-to'); if (location.hash === to || (to === '#home' && !location.hash)) draw(true); else location.hash = to; return; }
    if (act === 'closesheet') { closeSheet(); return; }
    if (act === 'account') { openAccount(); return; }
    if (act === 'reset') { if (window.confirm('Clear every lesson, quiz, flashcard and draft on this device?')) resetLocal(); return; }
    if (act === 'term') { openTerm(id); return; }
    if (act === 'pick') { answer(key, Number(el.getAttribute('data-i'))); return; }
    if (act === 'tf') { answer(key, el.getAttribute('data-i') === '1'); return; }
    if (act === 'ord') {
      q = findQ(key); s = state.qs[key] || { order: [] };
      if (!q || s.done) return;
      s.order = s.order || [];
      var step = Number(el.getAttribute('data-i')), at = s.order.indexOf(step);
      if (at >= 0) s.order.splice(at, 1); else s.order.push(step);
      state.qs[key] = s; draw(false);
      var again = $('[data-q="' + key + '"] [data-i="' + step + '"]'); if (again) again.focus();
      return;
    }
    if (act === 'ordreset') { state.qs[key] = { order: [] }; draw(false); return; }
    if (act === 'ordcheck') { answer(key, null); return; }
    if (act === 'redo') { clearQs('l:' + id + ':'); draw(false); var c = $('#check'); if (c) c.scrollIntoView(); return; }
    if (act === 'redoex') { clearQs('x:' + id + ':'); draw(false); window.scrollTo(0, 0); return; }
    if (act === 'quiznext') {
      var z = state.quiz;
      if (!z) return;
      if (z.at + 1 >= z.items.length) { z.finished = true; save(Core.finishQuiz(state.p, z.id, z.right, z.items.length, today(), Date.now())); } else z.at += 1;
      draw(false); window.scrollTo(0, 0); $('#main').focus();
      return;
    }
    if (act === 'quizagain') { startQuiz(id); draw(false); window.scrollTo(0, 0); return; }
    if (act === 'flip') { state.cards.shown = true; draw(false); var b = $('#back'); if (b) b.focus({ preventScroll: true }); return; }
    if (act === 'grade') {
      var k = state.cards, a = el.getAttribute('data-a'), cid = k.queue.shift();
      save(Core.answerCard(state.p, cid, a, today(), Date.now()));
      if (a === 'again') k.queue.push(cid);
      k.shown = false; k.seen += 1;
      draw(false);
      var show = $('#showBack'); if (show) show.focus();
      return;
    }
    if (act === 'reveal') {
      var ta = $('#draft');
      if (!el.getAttribute('data-force') && ta && !ta.value.trim()) { toast('Write your version first - even a rough one.', 3200); ta.focus(); return; }
      state.shown[id] = true; draw(false);
      return;
    }
    if (act === 'rub') {
      var x = Core.find(C.exercises, id), ticks = state.rub[id] || {};
      ticks[Number(el.getAttribute('data-i'))] = el.checked;
      state.rub[id] = ticks;
      var met = x.rubric.filter(function (_r, i) { return ticks[i]; }).length;
      save(Core.finishExercise(state.p, id, met, x.rubric.length, today(), Date.now()));
      var chip = $('#met'); if (chip) chip.textContent = met + ' of ' + x.rubric.length;
      return;
    }
    if (act === 'copy') {
      var file = el.getAttribute('data-file'), ex = el.getAttribute('data-ex');
      var text = file ? state.snip[file] : (Core.find(C.exercises, ex) || {}).model;
      if (text) copyText(text, el);
      return;
    }
    if (act === 'read') {
      var isRead = own(state.p.read, id);
      save(Core.markRead(state.p, id, !isRead, today(), Date.now()));
      draw(false);
      var mr = $('#markRead'); if (mr) mr.focus();
      say(isRead ? 'Marked as unread.' : 'Marked as read.');
    }
  }
  function onFocusOut() { if (state.stale) setTimeout(function () { if (state.stale) draw(false); }, 0); }
  function onInput(e) {
    var el = e.target;
    if (el.id === 'gq') { state.gq = el.value; $('#glist').innerHTML = glossaryList(); return; }
    if (el.id === 'draft') st.putDraft(el.getAttribute('data-id'), el.value);
  }

  // A tap is always drawn at once, wherever the focus happens to be.
  document.addEventListener('click', function (e) { state.force = true; try { onClick(e); } finally { state.force = false; } });
  document.addEventListener('input', onInput);
  document.addEventListener('focusout', onFocusOut);
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') closeSheet(); });
  $('#sheetBack').addEventListener('click', closeSheet);
  $('#skip').addEventListener('click', function (e) { e.preventDefault(); $('#main').focus(); });
  window.addEventListener('hashchange', function () { draw(true); });
  // Another tab on this device changed the progress: take it up.
  window.addEventListener('storage', function (e) { if (e.key === Store.KEYS.progress) { state.p = st.getProgress(); draw(false); } });

  draw(true);
  fetch(BASE + 'content/feed.json').then(function (r) { if (!r.ok) throw new Error('feed'); return r.json(); })
    .then(function (feed) { if (Core.validateFeed(feed).length) throw new Error('feed'); C.feed = feed; state.feedState = 'ok'; }, function () { state.feedState = 'failed'; })
    .then(function () { if (state.last === 'home' || state.last === 'new' || state.last === 'library') draw(state.last === 'new'); });
  loadMe().then(pullProgress);
}());
