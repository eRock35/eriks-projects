/* Shred - the page. A small company's retention schedule: every kind of
 * personal data it holds, how long each is kept, who looks after it, the
 * clear-outs that are due and a line of evidence each time one is done.
 *
 * Every rule is ShredCore's (shred-core.js): the page draws what the
 * server sent this phone and asks the server to change it. The example
 * ("See one in use") runs the SAME rules on a made-up schedule held in
 * memory - nothing in it is sent anywhere.
 *
 * Views: home, new, and - for whoever keeps a schedule - four tabs:
 *   now     the clear-outs that are due and exactly what each should
 *           delete, what is on hold, what is missing, whether the schedule
 *           is approved as it stands, the latest evidence
 *   plan    every kind of data: how long, from when, where, who
 *   people  the owners, each with a link of their own - and the approver's
 *   more    the details, the two CSVs, printing, the activity, deleting it
 * for an owner who opened their own link, one view:
 *   mine    the rows they look after - record a clear-out, or say what is
 *           in the way
 * and for the approver, one view:
 *   ok      the schedule to read - approve it, or ask for changes
 *
 * Every URL is relative to BASE (the lab mounts the app under /shred/).
 * No inline script, no handler attribute, no style attribute: one click
 * listener reads data-act. A change needs a signal - changes are not saved
 * up for later, and the page says so.
 */
(function () {
  'use strict';

  var C = window.ShredCore;
  var D = window.ShredDemo;
  var S = window.ShredStore;
  var QR = window.ShredQR;
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  var BASE = new URL('.', document.baseURI).pathname;
  var HERE = location.origin + BASE;
  var esc = C.esc, plural = C.plural;
  var POLL_MS = 8000;
  var TABS = S.TABS;
  var OFFLINE = 'Recording a clear-out needs a signal - changes are not saved up for later.';
  var DEMO_OFF = 'In the example that is switched off.';
  var PRIVACY = 'Shred keeps the kinds of data you hold and first names - never a record, an email address or a phone number.';
  var NOT_ADVICE = 'Suggested periods are starting points many small firms use, not legal advice - what you must keep, and for how long, depends on where you are and what you do.';
  var NO_DELETE = 'Shred deletes nothing in your systems. It says what is due, and keeps the record that someone did it.';
  var TICK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4.500 12.500l5 5 10-11"/></svg>';

  var real = S.local();
  var state = {
    me: null, view: 'home', g: null, demo: null, link: null,
    list: real.getList(), mine: real.getMine(), oks: real.getOks(), prefs: real.getPrefs(),
    offline: false, stale: false, just: '', filter: 'all', q: '', tick: 0,
  };

  /* ---------------- plumbing ---------------- */

  function api(method, path, body, headers) {
    if (!body && method === 'POST') body = {};
    var h = body ? { 'Content-Type': 'application/json' } : {};
    if (headers) for (var k in headers) if (Object.prototype.hasOwnProperty.call(headers, k)) h[k] = headers[k];
    return fetch(BASE + path, {
      method: method, credentials: 'same-origin', headers: h,
      body: body ? JSON.stringify(body) : undefined,
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (data) {
        if (!res.ok || data.error) { var e = new Error(data.error || 'Something went wrong.'); e.status = res.status; e.data = data; throw e; }
        return data;
      });
    });
  }
  var toastTimer = null;
  function toast(msg, ms) {
    $$('.toast').forEach(function (t) { t.remove(); });
    clearTimeout(toastTimer);
    var t = document.createElement('div');
    t.className = 'toast'; t.setAttribute('role', 'status'); t.textContent = msg;
    document.body.appendChild(t);
    toastTimer = setTimeout(function () { t.remove(); }, ms || 3200);
  }
  function say(msg) { var l = $('#live'); l.textContent = ''; setTimeout(function () { l.textContent = msg; }, 30); }
  function showError(err, where) {
    var msg = err && err.message ? err.message : 'Something went wrong.';
    if (err instanceof TypeError) msg = 'You look offline. ' + OFFLINE;
    if (where) { where.innerHTML = '<p class="err" role="alert">' + esc(msg) + '</p>'; } else toast(msg, 4500);
  }
  function signedIn() { return Boolean(state.me && state.me.signedIn); }
  function pkOk() { return Boolean(window.Passkey && Passkey.supported() && !/\.run\.app$/.test(location.hostname)); }
  function savePrefs() { real.putPrefs(state.prefs); }
  function role() { return state.g ? state.g.role : ''; }
  function dice(n) { return Math.floor(Math.random() * n); }
  // The example lives on its own made-up day, so it never goes stale.
  function nowMs() { return state.demo ? D.NOW + (++state.tick) * 1000 : Date.now(); }
  function offMin() { return state.demo ? 0 : new Date().getTimezoneOffset(); }
  function today() { return state.demo ? D.TODAY : C.dayOf(Date.now(), offMin()); }
  function st() { return C.state(state.g, today()); }
  function remember(g) {
    var l = state.link;
    if (g.role === 'host') {
      state.list = [{ id: g.id, title: g.title }].concat(state.list.filter(function (x) { return x.id !== g.id; }));
      real.putList(state.list); state.list = real.getList();
      state.prefs.cur = g.id; savePrefs();
    } else if (g.role === 'owner' && l) {
      state.mine = [{ id: l.id, pid: l.pid, k: l.k, title: g.title, name: g.you.name }].concat(state.mine.filter(function (x) { return !(x.id === l.id && x.pid === l.pid); }));
      real.putMine(state.mine); state.mine = real.getMine();
    } else if (g.role === 'approver' && l) {
      state.oks = [{ id: l.id, k: l.k, title: g.title }].concat(state.oks.filter(function (x) { return x.id !== l.id; }));
      real.putOks(state.oks); state.oks = real.getOks();
    }
    real.putLast(g, Date.now());
  }
  function forgetLocal(id, link) {
    if (link && link.pid) { state.mine = state.mine.filter(function (x) { return !(x.id === id && x.pid === link.pid); }); real.putMine(state.mine); }
    else if (link) { state.oks = state.oks.filter(function (x) { return x.id !== id; }); real.putOks(state.oks); }
    else {
      state.list = state.list.filter(function (x) { return x.id !== id; }); real.putList(state.list);
      if (state.prefs.cur === id) { state.prefs.cur = ''; savePrefs(); }
    }
    var last = real.getLast(); if (last && last.g.id === id) real.clearLast();
  }

  /* ---------------- the schedule on screen ---------------- */

  var pollTimer = null;
  function homeView(g) { return g.role === 'host' ? 'now' : g.role === 'owner' ? 'mine' : 'ok'; }
  function inside() { return Boolean(state.g && (state.g.role === 'host' ? TABS.indexOf(state.view) >= 0 : state.view === homeView(state.g))); }
  function wantPoll() { return Boolean(inside() && !state.demo && document.visibilityState === 'visible'); }
  function schedulePoll(ms) { clearTimeout(pollTimer); if (wantPoll()) pollTimer = setTimeout(poll, ms === undefined ? POLL_MS : ms); }
  function pathFor(r, id, link) { return r === 'host' ? 'api/b/' + encodeURIComponent(id) : r === 'owner' ? 'api/h/' + encodeURIComponent(id) + '/' + encodeURIComponent(link.pid) : 'api/a/' + encodeURIComponent(id); }
  function path() { return pathFor(state.g.role, state.g.id, state.link); }
  function keyHeader() { return state.g.role !== 'host' && state.link ? { 'X-Shred-Link': state.link.k } : null; }
  /** The page's one moment: the last clear-out that was due has just been
   *  recorded. */
  function mark(before, g) {
    var a = C.state(before, today()).tot.due, b = C.state(g, today()).tot.due;
    if (a > 0 && b === 0) state.just = 'clear';
  }
  function reread() {
    if (!state.g || state.demo) return Promise.resolve();
    var id = state.g.id;
    return api('GET', path() + '?since=' + encodeURIComponent(state.g.t), null, keyHeader()).then(function (r) {
      if (!state.g || state.g.id !== id) return;
      var was = state.offline; state.offline = false;
      if (r.same) { if (was) redraw(); return; }
      adopt(r.g);
      if (!$('#sheet').hidden) state.stale = true; else redraw();
    }).catch(function (err) {
      if (err && err.status === 404) return gone(id);
      if (err instanceof TypeError && !state.offline) { state.offline = true; redraw(); }
    });
  }
  function poll() { if (wantPoll()) reread().then(function () { schedulePoll(); }); }
  function adopt(g) { state.g = g; if (!state.demo) remember(g); }
  function gone(id) {
    if (state.g && state.g.id === id) {
      forgetLocal(id, state.g.role === 'host' ? null : state.link);
      state.g = null; state.link = null; closeSheet(true); go('home'); toast('That schedule isn’t here any more.', 4500);
    }
  }
  function show(g, tab) {
    adopt(g);
    state.view = g.role === 'host' ? (TABS.indexOf(tab) >= 0 ? tab : 'now') : homeView(g);
    if (g.role === 'host') { state.prefs.tab = state.view; savePrefs(); }
    history.replaceState(null, '', BASE + '#' + state.view);
    draw(); scrollTo(0, 0); schedulePoll();
  }
  function enter(id, tab) {
    state.demo = null; state.link = null;
    return api('GET', 'api/b/' + encodeURIComponent(id)).then(function (r) { state.offline = false; show(r.g, tab); }).catch(function (err) {
      if (err && err.status === 404) { forgetLocal(id); state.view = 'home'; draw(); toast('That schedule isn’t here any more.', 4500); return; }
      var last = real.getLast();
      if (err instanceof TypeError && last && last.g.id === id && last.g.role === 'host') { state.offline = true; show(last.g, tab); return; }
      state.view = 'home'; draw(); showError(err);
    });
  }
  /** An owner's or the approver's link: the key goes in a header, and
   *  comes out of the address bar as soon as it has been read. */
  function enterLink(link) {
    var r = link.pid ? 'owner' : 'approver';
    state.demo = null; state.link = link; state.g = null;
    history.replaceState(null, '', BASE + '#' + (link.pid ? 'mine' : 'ok'));
    return api('GET', pathFor(r, link.id, link), null, { 'X-Shred-Link': link.k }).then(function (res) { state.offline = false; show(res.g); }).catch(function (err) {
      if (err && err.status === 404) { forgetLocal(link.id, link); state.link = null; state.view = 'home'; history.replaceState(null, '', BASE + '#home'); draw(); toast('That link doesn’t open anything any more - ask for a new one.', 6000); return; }
      var last = real.getLast();
      if (err instanceof TypeError && last && last.g.id === link.id && last.g.role === r && (!link.pid || last.g.you.pid === link.pid)) { state.offline = true; show(last.g); return; }
      state.link = null; state.view = 'home'; draw(); showError(err);
    });
  }
  function demoView() { state.g = C.view(state.demo.doc, D.who(state.demo.doc, state.demo.role)); }

  /** One change, through the same three doors the server has (the
   *  keeper's, an owner's own, the approver's) - or, in the example, run
   *  on the made-up schedule. Resolves once state.g is the new copy. */
  function ctx() {
    return {
      now: nowMs(), today: today(), by: state.g.host.name,
      ids: Array.from({ length: C.LIMITS.batch * 2 }, function () { return C.newId(dice, 8, 'x'); }),
      keys: Array.from({ length: C.LIMITS.batch + 1 }, function () { return C.newId(dice, 22, ''); }),
    };
  }
  function decide(doc, g, action) {
    return g.role === 'host' ? C.act(doc, action, ctx()) : g.role === 'owner' ? C.mine(doc, g.you.pid, action, { now: nowMs(), today: today() }) : C.sign(doc, action, { now: nowMs(), today: today() });
  }
  function send(action) {
    var before = state.g;
    if (state.demo) {
      return new Promise(function (resolve) {
        var d = state.demo;
        d.doc = C.patch(d.doc, decide(d.doc, before, action)); d.doc.v = (d.doc.v || 0) + 1;
        demoView(); mark(before, state.g); resolve(state.g);
      });
    }
    // What the server would refuse for a plain reason is refused here first,
    // by the same rule, so a slip costs no round trip. The server decides.
    decide(before, before, action);
    return api('POST', path() + '/act', { action: action, day: today() }, keyHeader()).then(function (r) { state.offline = false; adopt(r.g); mark(before, r.g); return r.g; });
  }

  /* ---------------- routing ---------------- */

  function go(view) { history.pushState(null, '', BASE + '#' + view); route(); scrollTo(0, 0); }
  function route() {
    var h = location.hash.replace(/^#/, '');
    var link = C.parseMine(h) || C.parseOk(h);
    if (link) { enterLink(link); return; }
    if (h === 'try') { if (!state.demo) startDemo(); else { state.view = homeView(state.g); draw(); } return; }
    if (state.g && state.g.role === 'host' && TABS.indexOf(h) >= 0) { state.view = h; if (!state.demo) { state.prefs.tab = h; savePrefs(); } draw(); schedulePoll(); return; }
    if (state.g && state.g.role !== 'host' && h === homeView(state.g)) { state.view = h; draw(); schedulePoll(); return; }
    clearTimeout(pollTimer);
    if (state.g && !state.demo && state.g.role === 'host') { state.prefs.cur = ''; savePrefs(); }
    state.g = null; state.demo = null; state.link = null;
    state.view = h === 'new' ? 'new' : 'home';
    draw();
  }

  /* ---------------- drawing ---------------- */

  function keepPlace(fn) { var y = scrollY; fn(); scrollTo(0, y); }
  function redraw() { keepPlace(draw); }
  function draw() {
    var main = $('#main'), g = state.g, tabs = Boolean(inside() && g.role === 'host');
    $('#tabbar').hidden = !tabs; $('#topnav').hidden = !tabs;
    $$('[data-tab]').forEach(function (b) { if (b.dataset.tab === state.view && tabs) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); });
    main.className = 'wrap' + (state.view === 'new' || state.view === 'mine' || state.view === 'ok' ? ' narrow' : '');
    var html;
    if (state.view === 'new') html = newHtml();
    else if (inside() && g.role === 'owner') html = mineHtml();
    else if (inside() && g.role === 'approver') html = okHtml();
    else if (inside()) {
      var s = st();
      var due = $('#tabbar [data-tab="now"]'), old = due && due.querySelector('.badge');
      if (old) old.remove();
      if (due && s.tot.due) due.insertAdjacentHTML('beforeend', '<span class="badge">' + s.tot.due + '<span class="vh"> due</span></span>');
      html = headHtml(s) + (state.view === 'now' ? nowHtml(s) : state.view === 'plan' ? planHtml(s) : state.view === 'people' ? peopleHtml(s) : moreHtml(s));
    } else html = homeHtml();
    main.innerHTML = html;
    state.just = '';
    if (state.view === 'new') wireNew();
    if (state.view === 'plan' && inside()) wirePlan();
    document.title = (g && inside() ? g.title + ' - ' : '') + 'Shred';
  }
  var DEMO_WHO = { host: 'Sam, who keeps the schedule', owner: 'Maya, who looks after the hiring and HR data', approver: 'Dana, who approves the schedule' };
  function ribbon() {
    if (state.demo) {
      var r = state.demo.role;
      return '<div class="ribbon"><b>An example with made-up people</b> - tap anything, nothing is sent. It is Thursday, December 3, and you are ' + DEMO_WHO[r] + '. <span class="btn-row mt8">' + ['host', 'owner', 'approver'].filter(function (x) { return x !== r; }).map(function (x) {
        return '<button class="link-btn" type="button" data-act="demoswap" data-r="' + x + '">See it as ' + esc(DEMO_WHO[x].split(',')[0]) + '</button>';
      }).join(' ') + ' <button class="link-btn" type="button" data-act="new">Start your own</button></span></div>';
    }
    if (state.offline) return '<div class="ribbon" role="status">You look offline - this is the last copy this phone saw. ' + esc(OFFLINE) + '</div>';
    return '';
  }
  function chip(kind, label) { return '<span class="chip ' + kind + '">' + esc(label) + '</span>'; }
  function rchip(r) { var c = C.rowChip(r); return chip(c.k, c.label); }
  function headHtml(s) {
    var g = state.g;
    return ribbon() + '<div class="g-head"><h1>' + esc(g.title) + '</h1><p class="sub">Retention schedule · kept by ' + esc(g.host.name) + ' · ' + plural(s.tot.rows, 'kind') + ' of data</p></div>';
  }
  function when(ms) { return C.shortDay(C.dayOf(ms, offMin())); }
  function ownerName(s, r) { return r.pid && s.byPid[r.pid] ? s.byPid[r.pid].name : ''; }

  /* ---------------- home and new ---------------- */

  function homeList(title, rows) { return rows.length ? '<section class="section"><h2>' + title + '</h2><ul class="list mt8">' + rows.join('') + '</ul></section>' : ''; }
  function homeHtml() {
    var list = homeList('Schedules on this phone', state.list.map(function (g) {
      return '<li><button class="item" type="button" data-act="open" data-id="' + esc(g.id) + '"><span class="grow"><span class="t">' + esc(g.title) + '</span><br><span class="s">You keep it</span></span><span class="tag" aria-hidden="true">Open</span></button></li>';
    }));
    var mine = homeList('Your clear-outs', state.mine.map(function (m, i) {
      return '<li><button class="item" type="button" data-act="openmine" data-n="' + i + '"><span class="grow"><span class="t">' + esc(m.title) + '</span><br><span class="s">What ' + esc(m.name || 'you') + ' looks after</span></span><span class="tag" aria-hidden="true">Open</span></button></li>';
    }));
    var oks = homeList('Schedules you approve', state.oks.map(function (m, i) {
      return '<li><button class="item" type="button" data-act="openok" data-n="' + i + '"><span class="grow"><span class="t">' + esc(m.title) + '</span><br><span class="s">To read and approve</span></span><span class="tag" aria-hidden="true">Open</span></button></li>';
    }));
    return '<section class="hero"><h1>Know what you keep, how long - and prove you deleted it.</h1>' +
      '<p class="lede">A retention schedule for a small company that actually runs. List the kinds of personal data you hold - rejected CVs, payroll, CCTV - and how long each is kept. Shred tells each owner what to clear out and when, down to the date, and keeps a line of evidence every time it is done.</p>' +
      '<div class="btn-row"><button class="btn" type="button" data-act="new">Start a schedule</button><button class="btn ghost" type="button" data-act="demo">See one in use</button></div></section>' + list + mine + oks +
      '<section class="section"><h2>How it works</h2><ol class="steps">' +
      '<li><span class="n">1</span><div><h3>Paste what you hold</h3><p class="muted mb0">One kind of data to a line - what it is, how long you keep it, where it lives, who looks after it. Leave the period out and Shred offers a starting point, marked as a suggestion until someone checks it.</p></div></li>' +
      '<li><span class="n">2</span><div><h3>Get it approved</h3><p class="muted mb0">One link for whoever signs it off. They approve it as it stands, or ask for changes. Change a period afterwards and the page says that row is no longer approved.</p></div></li>' +
      '<li><span class="n">3</span><div><h3>Clear out on time</h3><p class="muted mb0">Each owner has a link of their own: “Delete what was collected before June 3”. One tap records it - who, when, how many - with a reference you can show an auditor.</p></div></li>' +
      '</ol></section>' +
      '<section class="section"><p class="small muted">Free, with no sign-in and no app to install. ' + esc(PRIVACY) + ' ' + esc(NO_DELETE) + ' ' + esc(NOT_ADVICE) + ' A schedule nobody touches for 400 days deletes itself.</p></section>';
  }
  var PASTE_HINT = 'One kind of data to a line: what it is, then how long you keep it (“6 months”), where it lives and who looks after it - commas or tabs, straight from a spreadsheet. Leave out what you don’t know.';
  function pasteField() {
    return '<label class="field"><span>What you hold</span><textarea class="input" name="paste" placeholder="Rejected applicants’ CVs, 6 months, Hiring inbox, Maya&#10;Payroll records, 7 years, Payroll system, Jo&#10;CCTV footage" autocomplete="off" spellcheck="false"></textarea></label><p class="small muted hint">' + esc(PASTE_HINT) + '</p><div id="pasteSay" class="small" aria-live="polite"></div>';
  }
  function newHtml() {
    return '<h1>Start a schedule</h1><p class="lede mt8">No sign-in. This phone keeps it; each owner only ever sees their own rows.</p>' +
      '<form id="newForm" class="mt24" novalidate><label class="field"><span>Your first name</span><input class="input" name="name" maxlength="' + C.LIMITS.name + '" value="' + esc(state.prefs.name) + '" autocomplete="given-name" required></label>' +
      '<label class="field"><span>The schedule’s name</span><input class="input" name="title" maxlength="' + C.LIMITS.title + '" placeholder="Harbour &amp; Finch" autocomplete="off" required></label>' +
      pasteField() + '<div id="formErr"></div><button class="btn block" type="submit">Start the schedule</button></form>' +
      '<p class="small muted mt16">' + esc(PRIVACY) + ' ' + esc(NOT_ADVICE) + '</p>';
  }
  /** What a pasted list would add, said as it is typed. */
  function pasteSays(form) {
    var box = $('#pasteSay', form), v = form.paste.value;
    if (!v.trim()) { box.innerHTML = ''; return null; }
    var p = C.parseRows(v), sug = p.rows.filter(function (r) { return r.g; }).length, none = p.rows.filter(function (r) { return !r.n; }).length;
    box.innerHTML = (p.rows.length ? '<p class="mb0">' + esc(plural(p.rows.length, 'kind') + ' of data - ' + C.listOf(p.rows.map(function (r) { return r.label + (r.n ? ' (' + C.periodSays(r) + (r.g ? ', suggested' : '') + ')' : ''); }), 4)) + '.' + (sug ? ' ' + esc(plural(sug, 'period') + (sug === 1 ? ' is a suggestion' : ' are suggestions') + ' to check.') : '') + (none ? ' ' + esc(plural(none, 'row') + ' will need a period.') : '') + '</p>' : '') +
      p.errors.map(function (e) { return '<p class="err">Line ' + e.line + ': ' + esc(e.why) + '</p>'; }).join('');
    return p;
  }
  function wireNew() {
    var f = $('#newForm');
    f.paste.addEventListener('input', function () { pasteSays(f); });
    f.addEventListener('submit', function (e) {
      e.preventDefault();
      var p = pasteSays(f) || { rows: [], errors: [] };
      if (p.errors.length) { showError(new Error('Fix the lines marked above, or take them out.'), $('#formErr')); return; }
      if (p.rows.length > C.LIMITS.batch) { showError(new Error(C.LIMITS.batch + ' at a time - paste the rest once the schedule is open.'), $('#formErr')); return; }
      var body = { name: f.name.value, title: f.title.value, rows: p.rows, day: today() };
      try { if (!C.cleanName(body.name)) throw C.fail(400, 'Type your first name, so owners know who is asking.'); C.cleanBook(body); } catch (err) { showError(err, $('#formErr')); return; }
      var btn = $('button[type=submit]', f); btn.disabled = true;
      api('POST', 'api/books', body).then(function (r) {
        state.prefs.name = C.cleanName(body.name); savePrefs();
        state.link = null; show(r.g, p.rows.length ? 'plan' : 'now'); syncMine();
        toast('Your schedule is open.');
      }).catch(function (err) { btn.disabled = false; showError(err, $('#formErr')); });
    });
  }

  /* ---------------- Now ---------------- */

  /** One clear-out that is due: what to delete, said to the date. */
  function dueCard(s, r, mineView) {
    var who = ownerName(s, r);
    return '<article class="card hb"><div class="hb-head"><div class="grow"><h3>' + esc(r.label) + '</h3><p class="s">' + esc([C.keepSays(r) ? 'Kept ' + C.keepSays(r) : '', r.where, mineView ? '' : who ? who + ' looks after it' : 'Nobody looks after it yet'].filter(Boolean).join(' · ')) + '</p></div>' + rchip(r) + '</div>' +
      '<p class="cut">' + esc(C.cutSays(r.from, r.cut)) + '</p>' +
      (r.cant ? '<p class="small cant"><b>' + esc(mineView ? 'You said' : C.first(r.cant.by) + ' says') + ':</b> “' + esc(r.cant.n) + '”</p>' : '') +
      '<div class="btn-row mt8"><button class="btn small" type="button" data-act="run" data-id="' + r.rid + '">Record the clear-out</button>' +
      (mineView ? (r.cant ? '<button class="btn small ghost" type="button" data-act="uncant" data-id="' + r.rid + '">It’s sorted</button>' : '<button class="btn small ghost" type="button" data-act="cant" data-id="' + r.rid + '">Can’t yet</button>') : '<button class="btn small ghost" type="button" data-act="row" data-id="' + r.rid + '">Open</button>') + '</div></article>';
  }
  function evRow(e) {
    return '<li><div class="item"><span class="grow"><span class="s num">' + esc(C.evRef(state.g.id, e)) + '</span><br>' + esc(C.evSays(e)) + '</span></div></li>';
  }
  function evidenceHtml(max) {
    var ev = (state.g.ev || []).slice(-max).reverse();
    if (!ev.length) return '';
    return '<section class="section"><div class="section-title"><h2>Evidence</h2>' + ((state.g.ev || []).length > max ? '<button class="link-btn" type="button" data-act="evidence">All ' + state.g.ev.length + '</button>' : '') + '</div><ul class="list">' + ev.map(evRow).join('') + '</ul></section>';
  }
  function approvalHtml(s) {
    var a = s.approval, g = state.g, rv = g.review;
    var ask = rv ? '<p class="small cant mt8"><b>' + esc(rv.by) + ' asked for changes:</b> “' + esc(rv.n) + '”</p>' : '';
    var btn = '<div class="btn-row mt8"><button class="btn small ghost" type="button" data-act="oklink">The approver’s link</button></div>';
    if (a.status === 'ok') return '<div class="okline mt16">' + chip('s-ok', 'Approved') + '<span class="small muted">by ' + esc(a.by) + ' on ' + esc(C.fullDay(a.d)) + ' · <span class="num">' + esc(a.ref) + '</span></span></div>' + ask;
    if (a.status === 'changed') return '<div class="card warn mt16"><b>' + (a.changed.length ? plural(a.changed.length, 'row') + (a.changed.length === 1 ? ' has' : ' have') + ' changed' : 'Something was removed') + ' since ' + esc(a.by) + ' approved the schedule on ' + esc(C.fullDay(a.d)) + '.</b> ' + (a.changed.length ? esc(C.listOf(a.changed.map(function (id) { return g.rows[id].label; }), 4)) + '. ' : '') + 'Send the link again to have it approved as it stands.' + ask + btn + '</div>';
    if (!s.tot.rows) return '';
    return '<div class="card mt16"><b>Not approved yet.</b> <span class="muted">When the rows are right, send the approver’s link to whoever signs it off.</span>' + ask + btn + '</div>';
  }
  function nowHtml(s) {
    var t = s.tot;
    if (!t.rows) {
      return '<div class="empty"><p class="big">Nothing in the schedule yet.</p><p>Paste the list you already have - a policy document, a spreadsheet, the back of an envelope - or add kinds of data one at a time.</p><div class="btn-row"><button class="btn" type="button" data-act="paste">Paste a list</button><button class="btn ghost" type="button" data-act="addrow">Add one</button></div></div>';
    }
    var html = '<dl class="figs"><div><dt>Due now</dt><dd>' + t.due + '</dd></div><div><dt>On hold</dt><dd>' + t.hold + '</dd></div><div><dt>Cleared out</dt><dd>' + t.ev + '</dd></div></dl>';
    html += approvalHtml(s);
    if (state.just === 'clear') html += '<div class="fin just"><div class="bow">' + TICK + '</div><p class="k">All clear</p><p class="how">Every clear-out that was due is recorded. The evidence is below.</p></div>';
    if (s.todo.length) html += '<section class="section"><h2>Due now</h2><div class="mt8">' + s.todo.map(function (r) { return dueCard(s, r, false); }).join('') + '</div></section>';
    else if (state.just !== 'clear') html += '<p class="quietline muted">Nothing is due today.' + (s.soon.length ? '' : ' Shred will say here when a clear-out comes round.') + '</p>';
    if (s.soon.length) html += '<section class="section"><h2>Coming up</h2><ul class="list mt8">' + s.soon.map(function (r) { return planRow(s, r); }).join('') + '</ul></section>';
    var gaps = [];
    if (t.gaps) gaps.push(plural(t.gaps, 'kind') + ' of data ' + (t.gaps === 1 ? 'has' : 'have') + ' no period yet');
    if (t.noowner) gaps.push(t.noowner + (t.noowner === 1 ? ' has' : ' have') + ' nobody looking after ' + (t.noowner === 1 ? 'it' : 'them'));
    if (t.guessed) gaps.push(plural(t.guessed, 'period') + (t.guessed === 1 ? ' is a suggestion' : ' are suggestions') + ' nobody has checked');
    if (gaps.length) html += '<section class="section"><h2>Needs a look</h2><p class="muted mt8">' + esc(gaps.join('; ')) + '. <button class="link-btn" type="button" data-act="gaps">Show them</button></p></section>';
    var held = s.rows.filter(function (r) { return r.hold; });
    if (held.length) html += '<section class="section"><h2>On hold</h2><p class="small muted">Nothing here is deleted until the hold is lifted.</p><ul class="list">' + held.map(function (r) {
      return '<li><button class="item" type="button" data-act="row" data-id="' + r.rid + '"><span class="grow"><span class="t">' + esc(r.label) + '</span><br><span class="s">“' + esc(r.hold.why) + '” · ' + esc(r.hold.by) + ', ' + esc(when(r.hold.at)) + '</span></span>' + chip('s-way', 'On hold') + '</button></li>';
    }).join('') + '</ul></section>';
    return html + evidenceHtml(5);
  }

  /* ---------------- Schedule ---------------- */

  function planRow(s, r) {
    var who = ownerName(s, r);
    var sub = [C.keepSays(r) ? 'Kept ' + C.keepSays(r) + (r.g ? ' (suggested)' : '') : 'No period yet', who || 'No owner'].join(' · ');
    var f = r.status === 'late' || r.status === 'due' ? 'due' : r.status === 'hold' ? 'hold' : '';
    var gap = r.status === 'gap' || !r.pid || r.g || r.changed;
    return '<li data-f="' + f + '" data-g="' + (gap ? 1 : 0) + '" data-s="' + esc(C.norm(r.label + ' ' + r.where + ' ' + who + ' ' + C.labelOf(C.CATS, r.cat))) + '"><button class="item" type="button" data-act="row" data-id="' + r.rid + '"><span class="grow"><span class="t">' + esc(r.label) + '</span><br><span class="s">' + esc(sub) + '</span></span>' + rchip(r) + '</button></li>';
  }
  var FILTERS = [['all', 'All'], ['due', 'Due'], ['hold', 'On hold'], ['gap', 'To fix']];
  function planHtml(s) {
    var t = s.tot, n = { all: t.rows, due: t.due, hold: t.hold, gap: s.rows.filter(function (r) { return r.status === 'gap' || !r.pid || r.g || r.changed; }).length };
    return '<label class="field mt16 noprint"><span class="vh">Find a kind of data</span><input class="input" id="q" type="search" placeholder="Find a kind of data, a place or a person" value="' + esc(state.q) + '" autocomplete="off"></label>' +
      '<div class="seg noprint" role="group" aria-label="Show">' + FILTERS.map(function (f) { return '<button type="button" data-act="filter" data-f="' + f[0] + '" aria-pressed="' + (state.filter === f[0]) + '">' + f[1] + ' <span class="num">' + n[f[0]] + '</span></button>'; }).join('') + '</div>' +
      (s.rows.length ? '<ul class="list mt8" id="planList">' + s.rows.map(function (r) { return planRow(s, r); }).join('') + '</ul><p class="empty" id="planNone" hidden>Nothing matches.</p>' : '<p class="empty">Nothing in the schedule yet.</p>') +
      '<div class="addbar noprint"><button class="btn" type="button" data-act="addrow">Add one</button><button class="btn ghost" type="button" data-act="paste">Paste a list</button></div>';
  }
  function applyFilter() {
    var q = C.norm(state.q), shown = 0;
    $$('#planList > li').forEach(function (li) {
      var ok = (state.filter === 'all' || (state.filter === 'gap' ? li.dataset.g === '1' : li.dataset.f === state.filter)) && (!q || li.dataset.s.indexOf(q) >= 0);
      li.hidden = !ok; if (ok) shown++;
    });
    var none = $('#planNone'); if (none) none.hidden = shown > 0;
  }
  function wirePlan() {
    var q = $('#q');
    if (q) q.addEventListener('input', function () { state.q = q.value; applyFilter(); });
    applyFilter();
  }

  /* ---------------- People ---------------- */

  function peopleHtml(s) {
    var a = s.approval;
    var approver = '<section class="section"><h2>The approver</h2><p class="muted mt8">' + (a.status === 'none' ? 'Nobody has approved the schedule yet.' : (a.status === 'ok' ? 'Approved' : 'Last approved') + ' by ' + esc(a.by) + ' on ' + esc(C.fullDay(a.d)) + '.') + ' Whoever signs it off needs one link: it opens the schedule to read, with two buttons - approve it, or ask for changes.</p><div class="btn-row"><button class="btn small ghost" type="button" data-act="oklink">The approver’s link</button></div></section>';
    if (!s.people.length) return '<div class="empty"><p class="big">No owners yet.</p><p>Add whoever looks after each kind of data - a first name is all Shred keeps about them.</p><button class="btn" type="button" data-act="addpeople">Add people</button></div>' + approver;
    return '<ul class="list mt16">' + s.people.map(function (p) {
      var n = p.rows.length;
      return '<li><button class="item" type="button" data-act="person" data-id="' + p.pid + '"><span class="av" aria-hidden="true">' + esc(C.initials(p.name)) + '</span><span class="grow"><span class="t">' + esc(p.name) + '</span><br><span class="s">' + esc(n ? 'Looks after ' + plural(n, 'kind') + ' of data' : 'Looks after nothing yet') + '</span></span>' + (p.late ? chip('s-due', p.late + ' late') : p.due ? chip('s-late', p.due + ' due') : '') + '</button></li>';
    }).join('') + '</ul><div class="addbar"><button class="btn" type="button" data-act="addpeople">Add people</button></div>' + approver;
  }

  /* ---------------- More ---------------- */

  function moreHtml(s) {
    var g = state.g;
    return '<section class="section"><div class="section-title"><h2>This schedule</h2><button class="link-btn" type="button" data-act="details">Change</button></div><ul class="list">' +
      '<li><div class="item"><span class="grow"><span class="s">Name</span><br>' + esc(g.title) + '</span></div></li>' +
      '<li><div class="item"><span class="grow"><span class="s">Kept by</span><br>' + esc(g.host.name) + ' - on this phone' + (signedIn() ? ' and your account' : '') + '</span></div></li></ul></section>' +
      '<section class="section"><h2>Take it with you</h2><p class="muted">The schedule and the evidence, as files a spreadsheet opens - what an auditor, an insurer or a customer’s questionnaire asks for.</p><div class="btn-row"><button class="btn ghost" type="button" data-act="csvplan">The schedule (CSV)</button><button class="btn ghost" type="button" data-act="csvev">The evidence (CSV)</button><button class="btn ghost" type="button" data-act="print">Print the schedule</button><button class="btn ghost" type="button" data-act="activity">All activity</button></div></section>' +
      '<section class="section"><h2>What is kept</h2><p class="muted">' + plural(s.tot.rows, 'kind') + ' of data, ' + plural(s.tot.people, 'first name') + ', the latest ' + C.LIMITS.ev + ' clear-outs and the latest ' + C.LIMITS.log + ' events. ' + esc(PRIVACY) + ' ' + esc(NO_DELETE) + ' Each owner’s link opens their own rows and nothing about anyone else’s; you can replace a link from their page. A schedule nobody touches for ' + C.LIMITS.keepDays + ' days deletes itself.</p><p class="muted">' + esc(NOT_ADVICE) + '</p>' +
      (signedIn() ? '' : '<p class="muted">Only this phone can open it. <button class="link-btn" type="button" data-act="account">Sign in (free)</button> to open it on your other phone too.</p>') + '</section>' +
      '<section class="section"><button class="btn danger" type="button" data-act="delete">Delete this schedule</button></section>';
  }

  /* ---------------- an owner's own list ---------------- */

  function mineHtml() {
    var g = state.g, s = st(), me = s.people[0];
    var due = s.todo, rest = s.rows.filter(function (r) { return due.indexOf(r) < 0; });
    var html = ribbon() + '<div class="g-head"><h1>' + esc(C.first(me.name)) + '’s clear-outs</h1><p class="sub">' + esc(g.title) + ' · kept by ' + esc(g.host.name) + '</p></div>';
    if (!s.rows.length) return html + '<div class="empty"><p class="big">You don’t look after anything yet.</p><p>If that’s wrong, tell ' + esc(g.host.name) + '.</p></div>';
    if (state.just === 'clear') html += '<div class="fin just"><div class="bow">' + TICK + '</div><p class="k">All clear</p><p class="how">Everything that was due is recorded. ' + esc(g.host.name) + ' can see it too.</p></div>';
    if (due.length) html += '<div class="you"><p class="k">' + plural(due.length, 'clear-out') + ' due</p><p class="v">Delete what is past its time, then record it here.</p><p class="s">Each one says exactly what to delete. Recording it takes a tap.</p></div><div class="mt16">' + due.map(function (r) { return dueCard(s, r, true); }).join('') + '</div>';
    else if (state.just !== 'clear') html += '<p class="lede mt16">Nothing is due today. This page will say when one of yours comes round.</p>';
    if (rest.length) html += '<section class="section"><h2>' + (due.length ? 'The rest of yours' : 'What you look after') + '</h2><ul class="list mt8">' + rest.map(function (r) {
      return '<li><div class="item"><span class="grow"><span class="t">' + esc(r.label) + '</span><br><span class="s">' + esc(r.hold ? 'On hold: “' + r.hold.why + '” - delete nothing' : C.keepSays(r) ? 'Kept ' + C.keepSays(r) + (r.last ? ' · last cleared ' + C.shortDay(r.last.d) : '') : g.host.name + ' hasn’t said how long this is kept yet') + '</span></span>' + rchip(r) + '</div></li>';
    }).join('') + '</ul></section>';
    return html + evidenceHtml(5) + '<section class="section"><p class="small muted">This page shows the rows you look after and nothing about anyone else’s. ' + esc(NO_DELETE) + ' Keep the link: it is the only key to this page.</p></section>';
  }

  /* ---------------- the approver's page ---------------- */

  function okHtml() {
    var g = state.g, s = st(), a = s.approval;
    var html = ribbon() + '<div class="g-head"><h1>' + esc(g.title) + '</h1><p class="sub">Retention schedule · kept by ' + esc(g.host.name) + ' · ' + plural(s.tot.rows, 'kind') + ' of data</p></div>';
    if (!s.tot.rows) return html + '<div class="empty"><p class="big">Nothing to approve yet.</p><p>' + esc(g.host.name) + ' hasn’t added anything.</p></div>';
    if (a.status === 'ok') html += '<div class="fin' + (state.just === 'ok' ? ' just' : '') + '"><div class="bow">' + TICK + '</div><p class="k">Approved as it stands</p><p class="who num">' + esc(a.ref) + '</p><p class="how">By ' + esc(a.by) + ' on ' + esc(C.fullDay(a.d)) + '. ' + esc(g.host.name) + ' sees the same reference. If a row changes, this page will ask again.</p></div>';
    else html += '<div class="you"><p class="k">' + (a.status === 'changed' ? 'Changed since ' + esc(a.by) + ' approved it on ' + esc(C.fullDay(a.d)) : 'Waiting for approval') + '</p><p class="v">' + (a.status === 'changed' ? plural(a.changed.length, 'row') + ' to look at again' : 'Read it through, then approve it or ask for changes') + '</p>' + (s.tot.gaps ? '<p class="s">' + plural(s.tot.gaps, 'row') + (s.tot.gaps === 1 ? ' has' : ' have') + ' no period yet, so it can’t be approved until ' + esc(g.host.name) + ' fills that in.</p>' : '') + '<div class="btn-row">' + (s.tot.gaps ? '' : '<button class="btn" type="button" data-act="approve">Approve it</button>') + '<button class="btn ghost" type="button" data-act="ask">Ask for changes</button></div></div>';
    if (g.review) html += '<p class="small cant mt16"><b>' + esc(g.review.by) + ' asked for changes:</b> “' + esc(g.review.n) + '”</p>';
    html += '<section class="section"><h2>The schedule</h2><ul class="list mt8">' + s.rows.map(function (r) {
      var chips = (a.status !== 'ok' && r.changed && a.status === 'changed' ? chip('s-late', 'New or changed') : '') + (r.g ? chip('s-late', 'Suggested') : '') + (r.hold ? chip('s-way', 'On hold') : '') + (r.n ? '' : chip('s-due', 'No period yet'));
      return '<li><div class="item wrapline"><span class="grow"><span class="t">' + esc(r.label) + '</span><br><span class="s">' + esc([C.keepSays(r) ? 'Kept ' + C.keepSays(r) : '', C.labelOf(C.BASES, r.basis), C.labelOf(C.EVERY, r.every).replace(/^./, function (c) { return 'Cleared out ' + c.toLowerCase(); }), r.where, ownerName(s, r) || 'No owner'].filter(Boolean).join(' · ')) + (r.hold ? ' · Hold: “' + esc(r.hold.why) + '”' : '') + '</span></span>' + (chips ? '<span class="chips">' + chips + '</span>' : '') + '</div></li>';
    }).join('') + '</ul></section>';
    return html + '<section class="section"><p class="small muted">An approval covers what is kept, why, for how long, from when and how often it is cleared - as the rows stand when you tap. It is a record with a reference, not a signature. ' + esc(NOT_ADVICE) + '</p></section>';
  }

  /* ---------------- sheets ---------------- */

  var lastFocus = null;
  function sheet(html, onOpen) {
    var s = $('#sheet'), back = $('#sheetBack');
    if (s.hidden) lastFocus = document.activeElement;
    clearTimeout(toastTimer);
    $$('.toast').forEach(function (t) { t.remove(); });
    s.innerHTML = '<button class="btn small ghost close" type="button" data-act="closesheet">Close</button><div class="body">' + html + '</div>';
    s.hidden = false; back.hidden = false; document.body.classList.add('sheet-open'); s.scrollTop = 0;
    if (onOpen) onOpen(s);
    var f = s.querySelector('h2'); if (f) f.setAttribute('tabindex', '-1');
    setTimeout(function () { try { if (f && !s.contains(document.activeElement)) f.focus({ preventScroll: true }); } catch (e) { /* ignore */ } }, 40);
  }
  function closeSheet(quiet) {
    var s = $('#sheet');
    if (s.hidden) return;
    s.hidden = true; $('#sheetBack').hidden = true; s.innerHTML = '';
    document.body.classList.remove('sheet-open');
    // Something moved while the sheet was open.
    if (state.stale) { state.stale = false; if (inside()) redraw(); }
    if (!quiet && lastFocus && lastFocus.focus && document.body.contains(lastFocus)) try { lastFocus.focus({ preventScroll: true }); } catch (e) { /* ignore */ }
  }
  $('#sheetBack').addEventListener('click', function () { closeSheet(); });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') closeSheet(); });
  /** Run a change from a sheet: close it and redraw when it lands, say why
   *  inside the sheet when it does not. */
  function run(action, okMsg, then) {
    var p;
    try { p = send(action); } catch (err) { showError(err, $('#formErr')); return; }
    p.then(function (g) {
      var just = state.just;
      closeSheet(); state.just = just; redraw();
      if (then) then(g);
      if (just === 'clear') { scrollTo(0, 0); say('All clear.'); } else if (okMsg) { toast(okMsg); say(okMsg); }
    }).catch(function (err) { showError(err, $('#formErr')); if (err && err.status === 409) reread(); });
  }
  function quick(action, okMsg) {
    var p;
    try { p = send(action); } catch (err) { showError(err); return; }
    p.then(function () { redraw(); if (okMsg) { toast(okMsg); say(okMsg); } }).catch(function (err) { showError(err); });
  }
  function onSubmit(root, id, fn) { var f = $('#' + id, root); f.addEventListener('submit', function (e) { e.preventDefault(); fn(f); }); return f; }
  function options(table, cur0) { return table.map(function (r) { return '<option value="' + esc(r[0]) + '"' + (String(r[0]) === String(cur0) ? ' selected' : '') + '>' + esc(r[1]) + '</option>'; }).join(''); }
  function row(s, rid) { return s.rows.filter(function (x) { return x.rid === rid; })[0] || null; }
  function evFor(rid) { return (state.g.ev || []).filter(function (e) { return e.rid === rid; }).reverse(); }

  function rowSheet(rid) {
    var s = st(), r = row(s, rid); if (!r) return;
    var who = ownerName(s, r), ev = evFor(rid);
    var facts = [C.labelOf(C.CATS, r.cat), r.where, C.labelOf(C.BASES, r.basis)].filter(Boolean).join(' · ');
    var keep = r.n ? 'Kept ' + C.keepSays(r) + '. ' + C.labelOf(C.EVERY, r.every).replace(/^./, function (c) { return 'Cleared out ' + c.toLowerCase(); }) + '.' : 'Nobody has said how long this is kept yet.';
    var b = '';
    if (r.hold) b += '<button class="btn block" type="button" data-act="unhold" data-id="' + rid + '">Lift the hold</button>';
    else if (r.n) b += '<button class="btn block" type="button" data-act="run" data-id="' + rid + '">Record a clear-out</button>';
    b += '<button class="btn ' + (r.n || r.hold ? 'ghost ' : '') + 'block" type="button" data-act="editrow" data-id="' + rid + '">' + (r.n ? 'Change its details' : 'Say how long it is kept') + '</button>' +
      '<button class="btn ghost block" type="button" data-act="assign" data-id="' + rid + '">' + (who ? 'Give it to someone else' : 'Say who looks after it') + '</button>' +
      (r.hold ? '' : '<button class="btn ghost block" type="button" data-act="hold" data-id="' + rid + '">Put it on hold</button>') +
      (ev.length ? '<button class="btn ghost block" type="button" data-act="undorun" data-id="' + rid + '">Take back the last clear-out</button>' : '') +
      '<button class="btn danger block" type="button" data-act="delrow" data-id="' + rid + '">Take it off the schedule</button>';
    sheet('<h2>' + esc(r.label) + '</h2><p class="muted">' + esc(facts || 'No details yet') + '</p><p>' + esc(keep) + ' ' + esc(who ? who + ' looks after it.' : 'Nobody looks after it yet.') + '</p><p>' + rchip(r) + (r.g ? ' ' + chip('s-late', 'Suggested period - check it') : '') + (r.changed && s.approval.status === 'changed' ? ' ' + chip('s-late', 'Changed since approval') : '') + '</p>' +
      (r.cut && !r.hold ? '<p class="cut">' + esc(C.cutSays(r.from, r.cut)) + '</p>' : '') +
      (r.hold ? '<div class="card warn"><b>On hold since ' + esc(when(r.hold.at)) + ' (' + esc(r.hold.by) + '):</b> “' + esc(r.hold.why) + '” Nothing is deleted until the hold is lifted.</div>' : '') +
      (r.cant ? '<div class="card warn"><b>' + esc(C.first(r.cant.by)) + ' can’t clear it out yet:</b> “' + esc(r.cant.n) + '” <button class="link-btn" type="button" data-act="clearcant" data-id="' + rid + '">Sorted</button></div>' : '') +
      '<div id="formErr"></div>' + b +
      (ev.length ? '<h3>Evidence for this row</h3><ul class="list">' + ev.slice(0, 6).map(evRow).join('') + '</ul>' : ''));
  }
  /** Recording a clear-out - the same sheet for the keeper and an owner. */
  function runSheet(rid) {
    var r = row(st(), rid); if (!r) return;
    sheet('<h2>' + esc(r.label) + '</h2><p class="cut">' + esc(C.cutSays(r.from, r.cut || C.cutoff(r, today()))) + '</p><p class="muted">Do that first, wherever it lives' + (r.where ? ' (' + esc(r.where) + ')' : '') + ' - backups and paper copies too. Then record it.</p>' +
      '<form id="runForm" novalidate><div class="opts" role="group" aria-label="What happened">' + C.RUNS.map(function (k, i) { return '<button type="button" data-act="runopt" data-k="' + k[0] + '" aria-pressed="' + (i === 0) + '">' + esc(i === 0 ? 'Deleted it' : k[1]) + '</button>'; }).join('') + '</div><input type="hidden" name="kind" value="done">' +
      '<label class="field" id="countField"><span>How many records (optional - a number, never a list)</span><input class="input" name="c" inputmode="numeric" maxlength="9" placeholder="214" autocomplete="off"></label>' +
      '<label class="field"><span>A note (optional)</span><input class="input" name="n" maxlength="' + C.LIMITS.say + '" placeholder="Paper copies shredded too" autocomplete="off"></label><div id="formErr"></div><button class="btn block" type="submit">Record it</button></form>' +
      '<p class="small muted mt16">It is recorded with your name and today’s date, and gets a reference. ' + esc(NO_DELETE) + '</p>', function (root) {
      onSubmit(root, 'runForm', function (f) { run({ t: 'run', rid: rid, kind: f.kind.value, c: f.kind.value === 'done' ? f.c.value : '', n: f.n.value }, 'Recorded.'); });
    });
  }
  function rowFormSheet(rid) {
    var s = st(), r = rid ? row(s, rid) : null;
    if (rid && !r) return;
    sheet('<h2>' + (r ? 'Change its details' : 'Add a kind of data') + '</h2><form id="rowForm" novalidate>' +
      '<label class="field"><span>What it is</span><input class="input" name="label" maxlength="' + C.LIMITS.label + '" value="' + esc(r ? r.label : '') + '" placeholder="Rejected applicants’ CVs" autocomplete="off" required></label>' +
      '<div class="two"><label class="field"><span>Kept for</span><input class="input" name="n" inputmode="numeric" maxlength="4" value="' + (r && r.n ? r.n : '') + '" placeholder="6" autocomplete="off"></label>' +
      '<label class="field"><span>&nbsp;</span><select class="input" name="unit" aria-label="Days, weeks, months or years">' + options(C.UNITS.map(function (u) { return [u[0], u[1] + 's']; }), r && r.unit ? r.unit : 'm') + '</select></label></div>' +
      '<label class="field"><span>Counted from when</span><select class="input" name="from">' + options(C.FROMS.map(function (f) { return [f[0], 'After ' + f[1]]; }), r ? r.from : 'made') + '</select></label>' +
      '<label class="field"><span>Cleared out</span><select class="input" name="every">' + options(C.EVERY, r ? r.every : 3) + '</select></label>' +
      '<label class="field"><span>Where it lives (optional)</span><input class="input" name="where" maxlength="' + C.LIMITS.where + '" value="' + esc(r ? r.where : '') + '" placeholder="Hiring inbox and shared drive" autocomplete="off"></label>' +
      '<label class="field"><span>Why it is kept (optional)</span><select class="input" name="basis"><option value="">Not said</option>' + options(C.BASES, r ? r.basis : '') + '</select></label>' +
      '<label class="field"><span>What kind of data</span><select class="input" name="cat">' + (r ? '' : '<option value="">Work it out from the name</option>') + options(C.CATS, r ? r.cat : '') + '</select></label>' +
      (r ? '' : '<label class="field"><span>Who looks after it</span><select class="input" name="pid"><option value="">Nobody yet</option>' + options(s.people.map(function (p) { return [p.pid, p.name]; })) + '</select></label>') +
      '<p class="small muted">Leave “Kept for” empty if it isn’t decided - the page will keep pointing at it. ' + (r && r.g ? 'Saving marks the suggested period as checked. ' : '') + (r && s.approval.status !== 'none' ? 'Changing what is kept, why or for how long means the schedule needs approving again.' : '') + '</p>' +
      '<div id="formErr"></div><button class="btn block" type="submit">' + (r ? 'Save' : 'Add it') + '</button></form>', function (root) {
      onSubmit(root, 'rowForm', function (f) {
        var body = { label: f.label.value, n: f.n.value.trim(), unit: f.n.value.trim() ? f.unit.value : '', from: f.from.value, every: f.every.value, where: f.where.value, basis: f.basis.value, cat: f.cat.value };
        if (r) { body.t = 'editrow'; body.rid = rid; run(body, 'Saved.'); }
        else { body.pid = f.pid.value; run({ t: 'addrows', rows: [body] }, 'Added.'); }
      });
      if (!r) setTimeout(function () { try { $('#rowForm', root).label.focus(); } catch (e) { /* ignore */ } }, 60);
    });
  }
  function pasteSheet() {
    sheet('<h2>Paste a list</h2><form id="pasteForm" novalidate>' + pasteField() + '<div id="formErr"></div><button class="btn block" type="submit">Add them</button></form><p class="small muted mt16">' + esc(NOT_ADVICE) + '</p>', function (root) {
      var f = onSubmit(root, 'pasteForm', function (form) {
        var p = pasteSays(form);
        if (!p || !p.rows.length) { showError(new Error('Paste at least one line.'), $('#formErr')); return; }
        if (p.errors.length) { showError(new Error('Fix the lines marked above, or take them out.'), $('#formErr')); return; }
        run({ t: 'addrows', rows: p.rows }, plural(p.rows.length, 'kind') + ' of data added.');
      });
      f.paste.addEventListener('input', function () { pasteSays(f); });
    });
  }
  function addPeopleSheet() {
    sheet('<h2>Add people</h2><p class="muted">One to a line. A first name is all Shred keeps about anyone.</p><form id="pplForm" novalidate><label class="field"><span>Names</span><textarea class="input" name="names" autocomplete="off" placeholder="Maya&#10;Jo"></textarea></label><div id="formErr"></div><button class="btn block" type="submit">Add them</button></form>', function (root) {
      onSubmit(root, 'pplForm', function (f) {
        var names = f.names.value.split(/[\n,]+/).map(function (x) { return x.trim(); }).filter(Boolean);
        run({ t: 'addpeople', names: names }, plural(names.length, 'person', 'people') + ' added.');
      });
    });
  }
  function assignSheet(rid) {
    var s = st(), r = row(s, rid); if (!r) return;
    if (!s.people.length) { sheet('<h2>Who looks after it?</h2><p class="muted">There is nobody in the schedule yet.</p><button class="btn block" type="button" data-act="addpeople">Add people</button>'); return; }
    sheet('<h2>Who looks after the ' + esc(r.label) + '?</h2><form id="asForm" novalidate><label class="field"><span>Owner</span><select class="input" name="pid"><option value="">Nobody</option>' + options(s.people.map(function (p) { return [p.pid, p.name]; }), r.pid) + '</select></label><div id="formErr"></div><button class="btn block" type="submit">Save</button></form>', function (root) {
      onSubmit(root, 'asForm', function (f) { run({ t: 'assign', rid: rid, pid: f.pid.value }, 'Saved.'); });
    });
  }
  function holdSheet(rid) {
    var r = row(st(), rid); if (!r) return;
    sheet('<h2>Put the ' + esc(r.label) + ' on hold</h2><p class="muted">For when something must not be deleted for now - a dispute, a complaint, an investigation. While it is on hold no clear-out is due and none can be recorded.</p><form id="holdForm" novalidate><label class="field"><span>Why (no names of the people involved)</span><input class="input" name="why" maxlength="' + C.LIMITS.say + '" placeholder="Open dispute - keep everything until it closes" autocomplete="off" required></label><div id="formErr"></div><button class="btn block" type="submit">Put it on hold</button></form>', function (root) {
      var f = onSubmit(root, 'holdForm', function (form) { run({ t: 'hold', rid: rid, why: form.why.value }, 'On hold.'); });
      setTimeout(function () { try { f.why.focus(); } catch (e) { /* ignore */ } }, 60);
    });
  }
  function cantSheet(rid) {
    var r = row(st(), rid); if (!r) return;
    sheet('<h2>Can’t clear it out yet?</h2><p class="muted">Say what is in the way of the ' + esc(r.label) + ', so ' + esc(state.g.host.name) + ' can help. It stays due.</p><form id="cantForm" novalidate><label class="field"><span>What is in the way</span><input class="input" name="n" maxlength="' + C.LIMITS.say + '" placeholder="No admin access to the old drive" autocomplete="off" required></label><div id="formErr"></div><button class="btn block" type="submit">Send it</button></form>', function (root) {
      var f = onSubmit(root, 'cantForm', function (form) { run({ t: 'cant', rid: rid, n: form.n.value }, 'Sent.'); });
      setTimeout(function () { try { f.n.focus(); } catch (e) { /* ignore */ } }, 60);
    });
  }
  function linkFor(pid) {
    if (state.demo) return HERE + '#try';
    var p = state.g.people[pid];
    return p && p.k ? C.mineLink(HERE, state.g.id, pid, p.k) : '';
  }
  function okLinkNow() { return state.demo ? HERE + '#try' : C.okLink(HERE, state.g.id, state.g.sign.k); }
  function personSheet(pid) {
    var s = st(), p = s.byPid[pid]; if (!p) return;
    var name1 = C.first(p.name);
    var rows = p.rows.length ? '<ul class="list">' + p.rows.map(function (r) { return planRow(s, r); }).join('') + '</ul>' : '<p class="muted">Looks after nothing yet - open a row and give it to them.</p>';
    sheet('<h2>' + esc(p.name) + '</h2>' + rows + '<div id="formErr"></div>' + (p.rows.length ? '<button class="btn block" type="button" data-act="nudge" data-id="' + pid + '">Write ' + esc(name1) + ' a note</button>' : '') +
      '<h3>' + esc(name1) + '’s own link</h3><p class="small muted">It opens the rows ' + esc(name1) + ' looks after and nothing about anyone else’s - what is due, exactly what to delete, and a button to record it.</p><div class="btn-row"><button class="btn small ghost" type="button" data-act="copylink" data-id="' + pid + '">Copy the link</button><button class="btn small ghost" type="button" data-act="sharelink" data-id="' + pid + '">Share</button><button class="btn small ghost" type="button" data-act="qr" data-id="' + pid + '">Show a QR</button></div>' +
      '<h3>Housekeeping</h3><div class="btn-row"><button class="btn small ghost" type="button" data-act="rename" data-id="' + pid + '">Rename</button><button class="btn small ghost" type="button" data-act="relink" data-id="' + pid + '">Replace the link</button><button class="btn small danger" type="button" data-act="delperson" data-id="' + pid + '">Remove</button></div>');
  }
  var STAGES = { hello: 'To go with their link', due: 'A reminder that something is due', firm: 'A firmer one - more than a month overdue' };
  function nudgeSheet(pid) {
    var p = st().byPid[pid]; if (!p) return;
    var n = C.nudge(state.g, pid, today(), linkFor(pid));
    if (!n.text) return;
    sheet('<h2>A note for ' + esc(C.first(p.name)) + '</h2><p class="muted">' + esc(STAGES[n.stage]) + '. Shred sends nothing itself - copy it into the message or email you would use anyway. Change any of it first.</p>' +
      '<label class="field"><span class="vh">The note</span><textarea class="input tall" id="nudgeText" spellcheck="true">' + esc(n.text) + '</textarea></label><div class="btn-row"><button class="btn" type="button" data-act="copynudge">Copy it</button><button class="btn ghost" type="button" data-act="sharenudge">Share</button></div>');
  }
  function okLinkSheet() {
    var a = st().approval;
    sheet('<h2>The approver’s link</h2><p class="muted">Send it to whoever signs the schedule off - a director, the owner, your data protection lead. It opens the schedule to read, and lets them approve it as it stands or ask for changes. They see no evidence, no activity and nobody’s link.</p>' +
      (a.status === 'none' ? '' : '<p class="small muted">Last approved by ' + esc(a.by) + ' on ' + esc(C.fullDay(a.d)) + ' · <span class="num">' + esc(a.ref) + '</span></p>') +
      '<div class="btn-row"><button class="btn" type="button" data-act="copyok">Copy the link</button><button class="btn ghost" type="button" data-act="shareok">Share</button><button class="btn ghost" type="button" data-act="relinkok">Replace it</button></div>' +
      (QR && !state.demo ? '<div class="qrbox">' + QR.svg(okLinkNow(), 'A link to approve the schedule') + '</div>' : ''));
  }
  function qrSheet(pid) {
    var p = st().byPid[pid]; if (!p) return;
    if (state.demo) { toast(DEMO_OFF); return; }
    sheet('<h2>' + esc(C.first(p.name)) + '’s own link</h2><p class="muted">Have ' + esc(C.first(p.name)) + ' point their camera at it. It opens their own rows and nothing else.</p>' + (QR ? '<div class="qrbox">' + QR.svg(linkFor(pid), 'A link to ' + p.name + '’s clear-outs') + '</div>' : ''));
  }
  function renameSheet(pid) {
    var p = st().byPid[pid]; if (!p) return;
    sheet('<h2>Rename ' + esc(p.name) + '</h2><form id="rnForm" novalidate><label class="field"><span>Name</span><input class="input" name="name" maxlength="' + C.LIMITS.person + '" value="' + esc(p.name) + '" autocomplete="off" required></label><div id="formErr"></div><button class="btn block" type="submit">Save</button></form>', function (root) {
      onSubmit(root, 'rnForm', function (f) { run({ t: 'renameperson', pid: pid, name: f.name.value }, 'Saved.'); });
    });
  }
  function detailsSheet() {
    sheet('<h2>This schedule</h2><form id="detForm" novalidate><label class="field"><span>The schedule’s name</span><input class="input" name="title" maxlength="' + C.LIMITS.title + '" value="' + esc(state.g.title) + '" autocomplete="off" required></label><div id="formErr"></div><button class="btn block" type="submit">Save</button></form>', function (root) {
      onSubmit(root, 'detForm', function (f) { run({ t: 'details', title: f.title.value }, 'Saved.'); });
    });
  }
  function activitySheet() {
    var log = (state.g.log || []).slice().reverse();
    sheet('<h2>All activity</h2><p class="muted">The latest ' + C.LIMITS.log + ' things that happened, newest first.</p>' + (log.length ? '<ul class="list">' + log.map(function (e) { return '<li><div class="item"><span class="grow"><span class="s">' + esc(when(e.at)) + '</span><br>' + esc(C.logLine(e)) + '</span></div></li>'; }).join('') + '</ul>' : '<p class="muted">Nothing yet.</p>'));
  }
  function evidenceSheet() {
    var ev = (state.g.ev || []).slice().reverse();
    sheet('<h2>Evidence</h2><p class="muted">Every clear-out recorded, newest first - what, up to which date, who and when. Each reference is worked out from the record itself. It is a record, not a signature.</p>' + (ev.length ? '<ul class="list">' + ev.map(evRow).join('') + '</ul>' : '<p class="muted">Nothing yet.</p>') + (role() === 'host' ? '<div class="btn-row mt16"><button class="btn ghost" type="button" data-act="csvev">Download it (CSV)</button></div>' : ''));
  }
  /** Approving, or asking for changes: a name is the only thing asked. */
  function signSheet(kind) {
    var s = st(), ask = kind === 'ask';
    sheet('<h2>' + (ask ? 'Ask for changes' : 'Approve the schedule') + '</h2><p class="muted">' + (ask ? esc(state.g.host.name) + ' will see your note at the top of the schedule.' : 'You are approving ' + plural(s.tot.rows, 'kind') + ' of data as the rows stand now. If one changes later, the page will say it is no longer approved.') + '</p>' +
      '<form id="signForm" novalidate><label class="field"><span>Your name</span><input class="input" name="name" maxlength="' + C.LIMITS.person + '" value="' + esc(s.approval.by || '') + '" autocomplete="off" required></label>' +
      (ask ? '<label class="field"><span>What should change</span><input class="input" name="n" maxlength="' + C.LIMITS.say + '" placeholder="CCTV should be 14 days, not 30" autocomplete="off" required></label>' : '') +
      '<div id="formErr"></div><button class="btn block" type="submit">' + (ask ? 'Send it' : 'Approve it') + '</button></form>', function (root) {
      onSubmit(root, 'signForm', function (f) {
        if (ask) run({ t: 'ask', name: f.name.value, n: f.n.value }, 'Sent.');
        else run({ t: 'approve', name: f.name.value }, 'Approved.', function () { state.just = 'ok'; draw(); scrollTo(0, 0); });
      });
    });
  }

  /* ---------------- sharing ---------------- */

  function copy(text, ok) {
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(function () { toast(ok); }, function () { toast('Could not copy - select it and copy by hand.', 5000); });
    else toast('Could not copy - select it and copy by hand.', 5000);
  }
  function shareOut(text) {
    if (navigator.share) navigator.share({ text: text }).catch(function () { /* closed */ });
    else copy(text, 'Copied.');
  }
  function download(name, text) {
    var a = document.createElement('a'), url = URL.createObjectURL(new Blob(['﻿' + text], { type: 'text/csv' }));
    a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  }
  function fileName(what) { return C.norm(state.g.title).replace(/ /g, '-') + '-' + what + '-' + today() + '.csv'; }

  /* ---------------- the example ---------------- */

  function startDemo(r) {
    clearTimeout(pollTimer);
    state.demo = { doc: D.build(), role: r || 'host' }; state.link = null; state.tick = 0;
    state.offline = false; state.filter = 'all'; state.q = '';
    demoView();
    state.view = homeView(state.g);
    history.replaceState(null, '', BASE + '#try');
    draw(); scrollTo(0, 0);
  }
  /** The same example from another seat - what was tapped so far stays. */
  function swapDemo(r) {
    state.demo.role = r;
    closeSheet(true); demoView(); state.view = homeView(state.g); draw(); scrollTo(0, 0);
  }

  /* ---------------- the account (only for the keeper's second phone) ---------------- */

  function loadMe() {
    return api('GET', 'api/me').then(function (me) { state.me = me; drawTop(); return me; })
      .catch(function () { state.me = { signedIn: false }; drawTop(); return state.me; });
  }
  function drawTop() { $('#acct').textContent = signedIn() ? 'Account' : 'Sign in'; }
  /** Signed in: keep the schedules this phone keeps on the account, and
   *  bring the account's to this phone. */
  function syncMine() {
    if (!signedIn() || !state.me.keep) return Promise.resolve();
    var chain = Promise.resolve();
    state.list.forEach(function (g) { chain = chain.then(function () { return api('POST', 'api/b/' + encodeURIComponent(g.id) + '/keep').catch(function () { /* gone, or not ours */ }); }); });
    return chain.then(function () { return api('GET', 'api/mine'); }).then(function (r) {
      var have = {}; state.list.forEach(function (g) { have[g.id] = 1; });
      (r.list || []).forEach(function (g) { if (!have[g.id]) state.list.push(g); });
      real.putList(state.list); state.list = real.getList();
      if (state.view === 'home') keepPlace(draw);
    }).catch(function () { /* the phone's own list stands */ });
  }
  var FREE_LINE = 'Shred is free with no account, and owners and approvers never need one. A free account does one thing: the schedules you keep open on your other phone. One account works across every app on this site.';
  function openAccount() {
    var mode = 'register';
    function draw2(root) {
      $('.body', root).innerHTML =
        '<h2>' + (mode === 'register' ? 'Create a free account' : 'Welcome back') + '</h2><p class="muted">' + esc(FREE_LINE) + '</p>' +
        '<form id="authForm"><label class="field"><span>Your email (for your account only - never shown to anyone in a schedule)</span><input class="input" name="email" type="email" autocomplete="email" required></label>' +
        '<label class="field"><span>Password' + (mode === 'register' ? ' (10+ characters)' : '') + '</span><input class="input" name="password" type="password" autocomplete="' + (mode === 'register' ? 'new-password' : 'current-password') + '" required minlength="' + (mode === 'register' ? 10 : 1) + '"></label>' +
        '<div id="authErr"></div><button class="btn block" type="submit">' + (mode === 'register' ? 'Create free account' : 'Sign in') + '</button></form>' +
        (pkOk() && mode === 'login' ? '<button class="btn ghost block" id="pkBtn" type="button">Sign in with Face ID / passkey</button>' : '') +
        '<p class="small muted center mt16">' + (mode === 'register' ? 'Already have an account? <button class="link-btn" id="flip" type="button">Sign in</button>' : 'New here? <button class="link-btn" id="flip" type="button">Create an account</button>') + '</p>';
      function done() { closeSheet(); return loadMe().then(function () { toast('You’re in.'); return syncMine(); }).then(function () { keepPlace(draw); }); }
      $('#flip', root).addEventListener('click', function () { mode = mode === 'register' ? 'login' : 'register'; draw2(root); });
      $('#authForm', root).addEventListener('submit', function (e) {
        e.preventDefault();
        var f = e.target, btn = $('button[type=submit]', f);
        btn.disabled = true;
        api('POST', 'api/auth/' + (mode === 'register' ? 'register' : 'login'), { email: f.email.value, password: f.password.value })
          .then(done).catch(function (err) { btn.disabled = false; showError(err, $('#authErr', root)); });
      });
      var pk = $('#pkBtn', root);
      if (pk) pk.addEventListener('click', function () {
        Passkey.signIn(BASE + 'api/auth/passkey').then(done).catch(function (err) { if (!Passkey.cancelled(err)) showError(err, $('#authErr', root)); });
      });
    }
    sheet('', draw2);
  }
  function openAccountSheet() {
    sheet('<h2>Account</h2><p class="small muted">' + esc(state.me.email) + '</p><p class="small">The schedules you keep are filed on this account, so they open on your other phone when you sign in there. Nobody in a schedule ever sees this address.</p>' +
      (pkOk() ? '<button class="btn ghost block" id="pkEnrol" type="button">Set up Face ID for this phone</button>' : '') +
      '<button class="btn ghost block" id="signOut" type="button">Sign out</button>', function (root) {
      $('#signOut', root).addEventListener('click', function () { api('POST', 'api/auth/logout').then(function () { closeSheet(); state.me = { signedIn: false }; drawTop(); keepPlace(draw); }); });
      var pk = $('#pkEnrol', root);
      if (pk) pk.addEventListener('click', function () {
        var pw = prompt('Your password, to confirm it is you:');
        if (!pw) return;
        Passkey.enrol({ password: pw }, BASE + 'api/auth/passkey').then(function () { toast('Face ID is set up.'); }).catch(function (e) { if (!Passkey.cancelled(e)) showError(e); });
      });
    });
  }

  /* ---------------- wiring: one listener per kind of event ---------------- */

  function pressIn(el) { $$('button', el.parentNode).forEach(function (b) { b.setAttribute('aria-pressed', String(b === el)); }); }
  document.addEventListener('click', function (e) {
    var el = e.target.closest('[data-act]'); if (!el) return;
    var a = el.dataset.act, id = el.dataset.id, g = state.g;
    if (a === 'home') { e.preventDefault(); closeSheet(true); go('home'); }
    else if (a === 'tab') { if (g) { closeSheet(true); if (state.demo) { state.view = el.dataset.tab; draw(); scrollTo(0, 0); } else go(el.dataset.tab); } }
    else if (a === 'closesheet') closeSheet();
    else if (a === 'account') { if (signedIn()) openAccountSheet(); else openAccount(); }
    else if (a === 'new') go('new');
    else if (a === 'demo') startDemo();
    else if (a === 'demoswap') swapDemo(el.dataset.r);
    else if (a === 'open') enter(id);
    else if (a === 'openmine') { var m = state.mine[Number(el.dataset.n)]; if (m) enterLink({ id: m.id, pid: m.pid, k: m.k }); }
    else if (a === 'openok') { var o = state.oks[Number(el.dataset.n)]; if (o) enterLink({ id: o.id, k: o.k }); }
    else if (a === 'runopt') { pressIn(el); var rf = el.closest('form'); rf.kind.value = el.dataset.k; $('#countField', rf).hidden = el.dataset.k !== 'done'; }
    else if (a === 'filter') { state.filter = el.dataset.f; pressIn(el); applyFilter(); }
    else if (a === 'gaps') { state.filter = 'gap'; state.q = ''; if (state.demo) { state.view = 'plan'; draw(); scrollTo(0, 0); } else go('plan'); }
    else if (a === 'row') rowSheet(id);
    else if (a === 'run') runSheet(id);
    else if (a === 'editrow') rowFormSheet(id);
    else if (a === 'addrow') rowFormSheet('');
    else if (a === 'paste') pasteSheet();
    else if (a === 'assign') assignSheet(id);
    else if (a === 'hold') holdSheet(id);
    else if (a === 'unhold') { if (confirm('Lift the hold? Clear-outs become due again.')) run({ t: 'unhold', rid: id }, 'The hold is lifted.'); }
    else if (a === 'undorun') { if (confirm('Take back the last clear-out recorded for this row? Its evidence line goes.')) run({ t: 'undorun', rid: id }, 'Taken back.'); }
    else if (a === 'delrow') { if (confirm('Take this off the schedule? The evidence already recorded for it stays.')) run({ t: 'delrow', rid: id }, 'Taken off.'); }
    else if (a === 'clearcant') run({ t: 'clearcant', rid: id }, 'Cleared.');
    else if (a === 'cant') cantSheet(id);
    else if (a === 'uncant') quick({ t: 'uncant', rid: id }, '');
    else if (a === 'addpeople') addPeopleSheet();
    else if (a === 'person') personSheet(id);
    else if (a === 'nudge') nudgeSheet(id);
    else if (a === 'copynudge') copy($('#nudgeText').value, 'Copied - paste it into a message.');
    else if (a === 'sharenudge') shareOut($('#nudgeText').value);
    else if (a === 'copylink') { if (state.demo) toast(DEMO_OFF); else copy(linkFor(id), 'Link copied - send it to ' + C.first(C.nameOf(g, id)) + '.'); }
    else if (a === 'sharelink') { if (state.demo) toast(DEMO_OFF); else shareOut(linkFor(id)); }
    else if (a === 'qr') qrSheet(id);
    else if (a === 'rename') renameSheet(id);
    else if (a === 'relink') { if (state.demo) toast(DEMO_OFF); else if (confirm('Replace this link? The old one stops working at once.')) run({ t: 'relink', pid: id }, 'New link made - send it again.'); }
    else if (a === 'delperson') { if (confirm('Remove them from the schedule?')) run({ t: 'delperson', pid: id }, 'Removed.'); }
    else if (a === 'oklink') okLinkSheet();
    else if (a === 'copyok') { if (state.demo) toast(DEMO_OFF); else copy(okLinkNow(), 'Link copied - send it to whoever approves.'); }
    else if (a === 'shareok') { if (state.demo) toast(DEMO_OFF); else shareOut(okLinkNow()); }
    else if (a === 'relinkok') { if (state.demo) toast(DEMO_OFF); else if (confirm('Replace the approver’s link? The old one stops working at once.')) run({ t: 'relinkok' }, 'New link made - send it again.'); }
    else if (a === 'approve') signSheet('approve');
    else if (a === 'ask') signSheet('ask');
    else if (a === 'details') detailsSheet();
    else if (a === 'activity') activitySheet();
    else if (a === 'evidence') evidenceSheet();
    else if (a === 'csvplan') download(fileName('schedule'), C.csvPlan(g, today()));
    else if (a === 'csvev') download(fileName('evidence'), C.csvEv(g));
    else if (a === 'print') { closeSheet(true); state.filter = 'all'; state.q = ''; state.view = 'plan'; draw(); setTimeout(function () { window.print(); }, 60); }
    else if (a === 'delete') {
      if (state.demo) { toast(DEMO_OFF); return; }
      if (confirm('Delete this schedule and its evidence for good? Download the CSVs first if you need them. Every link to it stops working.')) api('DELETE', 'api/b/' + encodeURIComponent(g.id)).then(function () { forgetLocal(g.id); state.g = null; go('home'); toast('Deleted.'); }).catch(function (er) { showError(er); });
    }
  });
  window.addEventListener('popstate', function () { closeSheet(true); route(); });
  window.addEventListener('hashchange', route);
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState !== 'visible') { clearTimeout(pollTimer); return; }
    if (wantPoll()) schedulePoll(0);
  });
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js', { scope: './' }).catch(function () { /* no offline copy; online it still works */ });

  /* ---------------- boot ---------------- */

  draw();
  loadMe().then(syncMine);
  var h0 = location.hash.replace(/^#/, '');
  if (C.parseMine(h0) || C.parseOk(h0) || h0 === 'try' || h0 === 'new') route();
  else if (h0 === 'mine' && state.mine.length) enterLink({ id: state.mine[0].id, pid: state.mine[0].pid, k: state.mine[0].k });
  else if (h0 === 'ok' && state.oks.length) enterLink({ id: state.oks[0].id, k: state.oks[0].k });
  else if (state.prefs.cur && h0 !== 'home') enter(state.prefs.cur, TABS.indexOf(h0) >= 0 ? h0 : state.prefs.tab);
  else route();
})();
