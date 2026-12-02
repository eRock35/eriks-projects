/* Handback - the page. A small company's kit register: who holds which
 * laptop, phone, key and badge, and - when someone is leaving - what is
 * due back, how it is coming and what has arrived.
 *
 * Every rule is HandbackCore's (handback-core.js): the page draws what the
 * server sent this phone and asks the server to change it. The example
 * ("See one mid-handback") runs the SAME rules on a made-up register held
 * in memory - nothing in it is sent anywhere.
 *
 * Views: home, new, and - for whoever keeps a register - four tabs:
 *   now     who is handing things back, what is still out and what it is
 *           worth, what someone says is not theirs, the latest events
 *   kit     every item: who has it, what is in the cupboard, what is gone
 *   people  everyone, what each holds, and each person's own link
 *   more    the register's details, the CSV, the activity, deleting it
 * and, for a person who opened their own link, one view:
 *   mine    their own things - confirm them, or say how each is coming back
 *
 * Every URL is relative to BASE (the lab mounts the app under /handback/).
 * No inline script, no handler attribute, no style attribute: one click
 * listener reads data-act. A change needs a signal - changes are not saved
 * up for later, and the page says so.
 */
(function () {
  'use strict';

  var C = window.HandbackCore;
  var D = window.HandbackDemo;
  var S = window.HandbackStore;
  var QR = window.HandbackQR;
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  var BASE = new URL('.', document.baseURI).pathname;
  var HERE = location.origin + BASE;
  var esc = C.esc, plural = C.plural;
  var POLL_MS = 8000;
  var TABS = S.TABS;
  var OFFLINE = 'Checking something in needs a signal - changes are not saved up for later.';
  var DEMO_OFF = 'In the example that is switched off.';
  var PRIVACY = 'Handback keeps names and kit - it never asks for an email, a phone number or a home address.';
  var TICK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4.500 12.500l5 5 10-11"/></svg>';

  var real = S.local();
  var state = {
    me: null, view: 'home', g: null, demo: null, link: null,
    list: real.getList(), mine: real.getMine(), prefs: real.getPrefs(),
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
  function isHost() { return Boolean(state.g && state.g.role === 'host'); }
  function dice(n) { return Math.floor(Math.random() * n); }
  // The example lives on its own made-up day, so it never goes stale.
  function nowMs() { return state.demo ? D.NOW + (++state.tick) * 1000 : Date.now(); }
  function offMin() { return state.demo ? 0 : new Date().getTimezoneOffset(); }
  function today() { return state.demo ? D.TODAY : C.dayOf(Date.now(), offMin()); }
  function st() { return C.state(state.g, today()); }
  function cur() { return state.g.cur || '$'; }
  function remember(g) {
    if (g.role === 'host') {
      state.list = [{ id: g.id, title: g.title }].concat(state.list.filter(function (x) { return x.id !== g.id; }));
      real.putList(state.list); state.list = real.getList();
      state.prefs.cur = g.id; savePrefs();
    } else if (state.link) {
      var l = state.link, row = { id: l.id, pid: l.pid, k: l.k, title: g.title, name: g.you.name };
      state.mine = [row].concat(state.mine.filter(function (x) { return !(x.id === l.id && x.pid === l.pid); }));
      real.putMine(state.mine); state.mine = real.getMine();
    }
    real.putLast(g, Date.now());
  }
  function forgetLocal(id, pid) {
    if (pid) { state.mine = state.mine.filter(function (x) { return !(x.id === id && x.pid === pid); }); real.putMine(state.mine); }
    else {
      state.list = state.list.filter(function (x) { return x.id !== id; }); real.putList(state.list);
      if (state.prefs.cur === id) { state.prefs.cur = ''; savePrefs(); }
    }
    var last = real.getLast(); if (last && last.g.id === id) real.clearLast();
  }

  /* ---------------- the register on screen ---------------- */

  var pollTimer = null;
  function inside() { return Boolean(state.g && (state.g.role === 'host' ? TABS.indexOf(state.view) >= 0 : state.view === 'mine')); }
  function wantPoll() { return Boolean(inside() && !state.demo && document.visibilityState === 'visible'); }
  function schedulePoll(ms) { clearTimeout(pollTimer); if (wantPoll()) pollTimer = setTimeout(poll, ms === undefined ? POLL_MS : ms); }
  function path() { var g = state.g; return g.role === 'host' ? 'api/b/' + encodeURIComponent(g.id) : 'api/h/' + encodeURIComponent(g.id) + '/' + encodeURIComponent(state.link.pid); }
  function keyHeader() { return state.g.role === 'holder' && state.link ? { 'X-Handback-Link': state.link.k } : null; }
  /** The page's one moment: everything from someone has just come home. */
  function mark(before, g) {
    var a = C.state(before, today()).tot.closed, b = C.state(g, today()).tot.closed;
    if (b > a) state.just = 'home';
  }
  function reread() {
    if (!state.g || state.demo) return Promise.resolve();
    var id = state.g.id;
    return api('GET', path() + '?since=' + encodeURIComponent(state.g.t), null, keyHeader()).then(function (r) {
      if (!state.g || state.g.id !== id) return;
      var was = state.offline; state.offline = false;
      if (r.same) { if (was) redraw(); return; }
      var before = state.g;
      adopt(r.g); mark(before, r.g);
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
      forgetLocal(id, state.g.role === 'holder' && state.link ? state.link.pid : '');
      state.g = null; state.link = null; closeSheet(true); go('home'); toast('That register isn’t here any more.', 4500);
    }
  }
  function show(g, tab) {
    adopt(g);
    state.view = g.role === 'host' ? (TABS.indexOf(tab) >= 0 ? tab : 'now') : 'mine';
    if (g.role === 'host') { state.prefs.tab = state.view; savePrefs(); }
    history.replaceState(null, '', BASE + '#' + state.view);
    draw(); scrollTo(0, 0); schedulePoll();
  }
  function enter(id, tab) {
    state.demo = null; state.link = null;
    return api('GET', 'api/b/' + encodeURIComponent(id)).then(function (r) { state.offline = false; show(r.g, tab); }).catch(function (err) {
      if (err && err.status === 404) { forgetLocal(id); state.view = 'home'; draw(); toast('That register isn’t here any more.', 4500); return; }
      var last = real.getLast();
      if (err instanceof TypeError && last && last.g.id === id && last.g.role === 'host') { state.offline = true; show(last.g, tab); return; }
      state.view = 'home'; draw(); showError(err);
    });
  }
  /** A person's own link: the key goes in a header, and comes out of the
   *  address bar as soon as it has been read. */
  function enterMine(link) {
    state.demo = null; state.link = link; state.g = null;
    history.replaceState(null, '', BASE + '#mine');
    return api('GET', 'api/h/' + encodeURIComponent(link.id) + '/' + encodeURIComponent(link.pid), null, { 'X-Handback-Link': link.k }).then(function (r) { state.offline = false; show(r.g); }).catch(function (err) {
      if (err && err.status === 404) { forgetLocal(link.id, link.pid); state.link = null; state.view = 'home'; history.replaceState(null, '', BASE + '#home'); draw(); toast('That link doesn’t open a list any more - ask for a new one.', 6000); return; }
      var last = real.getLast();
      if (err instanceof TypeError && last && last.g.id === link.id && last.g.role === 'holder' && last.g.you.pid === link.pid) { state.offline = true; show(last.g); return; }
      state.link = null; state.view = 'home'; draw(); showError(err);
    });
  }
  function demoView() { state.g = C.view(state.demo.doc, D.who(state.demo.doc, state.demo.role)); }

  /** One change, through the same two doors the server has (the keeper's,
   *  and a person's own) - or, in the example, run on the made-up
   *  register. Resolves once state.g is the new copy. */
  function ctx() {
    return {
      now: nowMs(), today: today(), by: state.g.host.name,
      ids: Array.from({ length: C.LIMITS.batch * 2 }, function () { return C.newId(dice, 8, 'x'); }),
      keys: Array.from({ length: C.LIMITS.batch }, function () { return C.newId(dice, 22, ''); }),
    };
  }
  function send(action) {
    var before = state.g, host = before.role === 'host';
    if (state.demo) {
      return new Promise(function (resolve) {
        var d = state.demo, c = host ? C.act(d.doc, action, ctx()) : C.mine(d.doc, before.you.pid, action, { now: nowMs() });
        d.doc = C.patch(d.doc, c); d.doc.v = (d.doc.v || 0) + 1;
        demoView(); mark(before, state.g); resolve(state.g);
      });
    }
    // What the server would refuse for a plain reason is refused here first,
    // by the same rule, so a slip costs no round trip. The server decides.
    if (host) C.act(before, action, ctx()); else C.mine(before, before.you.pid, action, { now: 0 });
    return api('POST', path() + '/act', { action: action }, keyHeader()).then(function (r) { state.offline = false; adopt(r.g); mark(before, r.g); return r.g; });
  }

  /* ---------------- routing ---------------- */

  function go(view) { history.pushState(null, '', BASE + '#' + view); route(); scrollTo(0, 0); }
  function route() {
    var h = location.hash.replace(/^#/, '');
    var link = C.parseMine(h);
    if (link) { enterMine(link); return; }
    if (h === 'try') { if (!state.demo) startDemo(); else { state.view = state.g.role === 'host' ? 'now' : 'mine'; draw(); } return; }
    if (state.g && state.g.role === 'host' && TABS.indexOf(h) >= 0) { state.view = h; if (!state.demo) { state.prefs.tab = h; savePrefs(); } draw(); schedulePoll(); return; }
    if (state.g && state.g.role === 'holder' && h === 'mine') { state.view = 'mine'; draw(); schedulePoll(); return; }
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
    main.className = 'wrap' + (state.view === 'new' || state.view === 'mine' ? ' narrow' : '');
    var html;
    if (state.view === 'new') html = newHtml();
    else if (inside() && g.role === 'holder') html = mineHtml();
    else if (inside()) {
      var s = st();
      var due = $('#tabbar [data-tab="now"]'), old = due && due.querySelector('.badge');
      if (old) old.remove();
      if (due && s.tot.late) due.insertAdjacentHTML('beforeend', '<span class="badge">' + s.tot.late + '<span class="vh"> late</span></span>');
      html = headHtml(s) + (state.view === 'now' ? nowHtml(s) : state.view === 'kit' ? kitHtml(s) : state.view === 'people' ? peopleHtml(s) : moreHtml(s));
    } else html = homeHtml();
    main.innerHTML = html;
    state.just = '';
    if (state.view === 'new') wireNew();
    if (state.view === 'kit' && inside()) wireKit();
    document.title = (g && inside() ? g.title + ' - ' : '') + 'Handback';
  }
  function ribbon() {
    if (state.demo) {
      var host = state.demo.role === 'host';
      return '<div class="ribbon"><b>An example with made-up people</b> - tap anything, nothing is sent. It is Wednesday, December 2, and you are ' + (host ? 'Sam, who keeps the kit' : 'Priya, whose last day is Friday') + '. <span class="btn-row mt8"><button class="link-btn" type="button" data-act="demoswap">See it as ' + (host ? 'Priya, who is leaving' : 'Sam, who keeps the kit') + '</button> <button class="link-btn" type="button" data-act="new">Start your own</button></span></div>';
    }
    if (state.offline) return '<div class="ribbon" role="status">You look offline - this is the last copy this phone saw. ' + esc(OFFLINE) + '</div>';
    return '';
  }
  function chip(kind, label) { return '<span class="chip ' + kind + '">' + esc(label) + '</span>'; }
  function twentieths(n, of) { return of > 0 ? Math.max(n > 0 ? 1 : 0, Math.min(20, Math.round(n * 20 / of))) : 0; }
  function headHtml(s) {
    var g = state.g;
    return ribbon() + '<div class="g-head"><h1>' + esc(g.title) + '</h1><p class="sub">Kept by ' + esc(g.host.name) + ' · ' + plural(s.tot.items, 'thing') + ' · ' + plural(s.tot.people, 'person', 'people') + '</p></div>';
  }
  function tagOf(it) { return it.tag ? '<span class="tagno">' + esc(it.tag) + '</span>' : ''; }
  function kindWord(it) { return C.labelOf(C.KINDS, it.kind); }
  function when(ms) { return C.shortDay(C.dayOf(ms, offMin())); }

  /* ---------------- home and new ---------------- */

  function homeHtml() {
    var list = state.list.length ? '<section class="section"><h2>Registers on this phone</h2><ul class="list mt8">' + state.list.map(function (g) {
      return '<li><button class="item" type="button" data-act="open" data-id="' + esc(g.id) + '"><span class="grow"><span class="t">' + esc(g.title) + '</span><br><span class="s">You keep it</span></span><span class="tag" aria-hidden="true">Open</span></button></li>';
    }).join('') + '</ul></section>' : '';
    var mine = state.mine.length ? '<section class="section"><h2>Your kit lists</h2><ul class="list mt8">' + state.mine.map(function (m, i) {
      return '<li><button class="item" type="button" data-act="openmine" data-n="' + i + '"><span class="grow"><span class="t">' + esc(m.title) + '</span><br><span class="s">What is signed out to ' + esc(m.name || 'you') + '</span></span><span class="tag" aria-hidden="true">Open</span></button></li>';
    }).join('') + '</ul></section>' : '';
    return '<section class="hero"><h1>Every laptop, key and badge back when someone leaves.</h1>' +
      '<p class="lede">A kit register for a small company: who has which laptop, phone, key and badge. When someone gives notice, they get one link that shows what is due back and lets them say how each thing is coming. You check it in as it arrives - and both of you end up with a receipt.</p>' +
      '<div class="btn-row"><button class="btn" type="button" data-act="new">Start a register</button><button class="btn ghost" type="button" data-act="demo">See one mid-handback</button></div></section>' + list + mine +
      '<section class="section"><h2>How it works</h2><ol class="steps">' +
      '<li><span class="n">1</span><div><h3>Paste your kit list</h3><p class="muted mb0">One thing to a line - what it is, its tag, what it cost, who has it. Handback sorts laptops from keys and makes the people for you.</p></div></li>' +
      '<li><span class="n">2</span><div><h3>Someone is leaving</h3><p class="muted mb0">Pick their last day. Their own link shows only their own things: bringing it in, posting it, can’t find it. A reminder is written for you - firmer as the days pass, never a threat.</p></div></li>' +
      '<li><span class="n">3</span><div><h3>Check it in</h3><p class="muted mb0">Tap each thing as it arrives and say what state it is in. When the last one is home, both of you have the same receipt, with a reference to quote.</p></div></li>' +
      '</ol></section>' +
      '<section class="section"><p class="small muted">Free, with no sign-in and no app to install. ' + esc(PRIVACY) + ' A register nobody touches for 400 days deletes itself.</p></section>';
  }
  function curSeg(c) {
    return '<div class="field"><span id="curLbl">Money is in</span><div class="seg" role="group" aria-labelledby="curLbl">' + C.CURS.map(function (x) {
      return '<button type="button" data-act="cur" data-c="' + x + '" aria-pressed="' + (x === c) + '">' + x + '</button>';
    }).join('') + '</div><input type="hidden" name="cur" value="' + esc(c) + '"></div>';
  }
  function bookFields(g) {
    return '<label class="field"><span>The register’s name</span><input class="input" name="title" maxlength="' + C.LIMITS.title + '" value="' + esc(g.title || '') + '" placeholder="Northside Studio" autocomplete="off" required></label>' +
      '<label class="field"><span>How to hand things back (shown to anyone leaving)</span><input class="input" name="note" maxlength="' + C.LIMITS.note + '" value="' + esc(g.note || '') + '" placeholder="Front desk, or ask me for a prepaid label" autocomplete="off"></label>' + curSeg(g.cur || '$');
  }
  var PASTE_HINT = 'One thing to a line: what it is, then its tag, what it cost and who has it - commas or tabs, straight from a spreadsheet. Leave out what you don’t know.';
  function pasteField() {
    return '<label class="field"><span>Your kit list</span><textarea class="input" name="paste" placeholder="MacBook Pro 14, LT-0142, 1800, Dana R.&#10;Front door key, K-12, , Priya N.&#10;Jabra headset, HS-0020, 90" autocomplete="off" spellcheck="false"></textarea></label><p class="small muted hint">' + esc(PASTE_HINT) + '</p><div id="pasteSay" class="small" aria-live="polite"></div>';
  }
  function newHtml() {
    return '<h1>Start a register</h1><p class="lede mt8">No sign-in. This phone keeps it; the people in it only ever see their own things.</p>' +
      '<form id="newForm" class="mt24" novalidate><label class="field"><span>Your first name</span><input class="input" name="name" maxlength="' + C.LIMITS.name + '" value="' + esc(state.prefs.name) + '" autocomplete="given-name" required></label>' +
      bookFields({}) + pasteField() + '<div id="formErr"></div><button class="btn block" type="submit">Start the register</button></form>' +
      '<p class="small muted mt16">' + esc(PRIVACY) + '</p>';
  }
  /** What a pasted list would add, said as it is typed. */
  function pasteSays(form) {
    var box = $('#pasteSay', form), v = form.paste.value;
    if (!v.trim()) { box.innerHTML = ''; return null; }
    var p = C.parseItems(v), who = {};
    p.items.forEach(function (it) { if (it.who) who[C.norm(it.who)] = 1; });
    box.innerHTML = (p.items.length ? '<p class="mb0">' + esc(plural(p.items.length, 'thing') + (Object.keys(who).length ? ', held by ' + plural(Object.keys(who).length, 'person', 'people') : '')) + ' - ' + esc(C.listOf(p.items.map(function (it) { return it.label + ' (' + kindWord(it).toLowerCase() + ')'; }), 4)) + '.</p>' : '') +
      p.errors.map(function (e) { return '<p class="err">Line ' + e.line + ': ' + esc(e.why) + '</p>'; }).join('');
    return p;
  }
  function wireNew() {
    var f = $('#newForm');
    f.paste.addEventListener('input', function () { pasteSays(f); });
    f.addEventListener('submit', function (e) {
      e.preventDefault();
      var p = pasteSays(f) || { items: [], errors: [] };
      if (p.errors.length) { showError(new Error('Fix the lines marked above, or take them out.'), $('#formErr')); return; }
      if (p.items.length > C.LIMITS.batch) { showError(new Error(C.LIMITS.batch + ' things at a time - paste the rest once the register is open.'), $('#formErr')); return; }
      var body = { name: f.name.value, title: f.title.value, note: f.note.value, cur: f.cur.value, items: p.items };
      try { if (!C.cleanName(body.name)) throw C.fail(400, 'Type your first name, so people know who to hand things to.'); C.cleanBook(body); } catch (err) { showError(err, $('#formErr')); return; }
      var btn = $('button[type=submit]', f); btn.disabled = true;
      api('POST', 'api/books', body).then(function (r) {
        state.prefs.name = C.cleanName(body.name); savePrefs();
        state.link = null; show(r.g, p.items.length ? 'kit' : 'now'); syncMine();
        toast('Your register is open.');
      }).catch(function (err) { btn.disabled = false; showError(err, $('#formErr')); });
    });
  }

  /* ---------------- Now ---------------- */

  function dueRow(it, canCheck) {
    return '<li><div class="item"><button class="grow link-row" type="button" data-act="item" data-id="' + it.iid + '"><span class="t">' + esc(it.label) + '</span> ' + tagOf(it) + '<br><span class="s">' + esc(it.way ? C.wayLine(it.way) : 'Hasn’t said how it’s coming back') + '</span></button>' +
      (canCheck ? '<button class="btn small quiet" type="button" data-act="checkin" data-id="' + it.iid + '">Check in</button>' : '') + '</div></li>';
  }
  function handbackCard(p) {
    var lv = p.leave, c = C.leaveChip(lv), out = p.items.reduce(function (a, it) { return a + it.value; }, 0);
    return '<article class="card hb"><div class="hb-head"><span class="av" aria-hidden="true">' + esc(C.initials(p.name)) + '</span><div class="grow"><h3>' + esc(p.name) + '</h3><p class="s">Last day ' + esc(C.sayDay(lv.last)) + '</p></div>' + chip(c.k, c.label) + '</div>' +
      '<div class="bar" role="img" aria-label="' + lv.back + ' of ' + lv.total + ' back"><i class="p' + twentieths(lv.back, lv.total) + '"></i></div>' +
      '<p class="small muted mb0">' + lv.back + ' of ' + lv.total + ' back' + (out ? ' · ' + esc(C.money(out, cur())) + ' still out' : '') + '</p>' +
      '<ul class="list mt8">' + p.items.map(function (it) { return dueRow(it, true); }).join('') + '</ul>' +
      '<div class="btn-row mt8"><button class="btn small" type="button" data-act="nudge" data-id="' + p.pid + '">Write the reminder</button><button class="btn small ghost" type="button" data-act="person" data-id="' + p.pid + '">Open ' + esc(C.first(p.name)) + '</button></div></article>';
  }
  function latestHtml(max) {
    var log = (state.g.log || []).slice(-max).reverse();
    if (!log.length) return '';
    return '<section class="section"><div class="section-title"><h2>Latest</h2>' + ((state.g.log || []).length > max ? '<button class="link-btn" type="button" data-act="activity">All activity</button>' : '') + '</div><ul class="list">' + log.map(function (e) {
      return '<li><div class="item"><span class="grow"><span class="s">' + esc(when(e.at)) + '</span><br>' + esc(C.logLine(e)) + '</span></div></li>';
    }).join('') + '</ul></section>';
  }
  function nowHtml(s) {
    var t = s.tot, g = state.g;
    if (!t.items && !t.off) {
      return '<div class="empty"><p class="big">Nothing in the register yet.</p><p>Paste the list you already have - a spreadsheet, a note, the back of an envelope - or add things one at a time.</p><div class="btn-row"><button class="btn" type="button" data-act="paste">Paste a list</button><button class="btn ghost" type="button" data-act="additem">Add one thing</button></div></div>';
    }
    var html = '<dl class="figs"><div><dt>Signed out</dt><dd>' + t.out + '</dd></div><div><dt>Due back</dt><dd>' + t.due + '</dd></div><div><dt>Value due</dt><dd>' + esc(C.money(t.dueValue, cur())) + '</dd></div></dl>';
    if (state.just === 'home') html += '<div class="fin just"><div class="bow">' + TICK + '</div><p class="k">All home</p><p class="how">Everything from ' + esc(s.closed.length ? s.closed[0].name : 'them') + ' is accounted for. The receipt is below.</p></div>';
    if (s.open.length) html += '<section class="section"><h2>Handing back</h2><div class="mt8">' + s.open.map(handbackCard).join('') + '</div></section>';
    else html += '<p class="quietline muted">Nobody is handing anything back. When someone gives notice, open them under People and tap “They’re leaving”.</p>';
    var flags = s.items.filter(function (it) { return it.flag && it.pid; });
    if (flags.length) {
      html += '<section class="section"><h2>Needs a look</h2><ul class="list mt8">' + flags.map(function (it) {
        return '<li><button class="item" type="button" data-act="item" data-id="' + it.iid + '"><span class="grow"><span class="t">' + esc(C.nameOf(g, it.pid)) + ' says the ' + esc(it.label) + ' isn’t theirs</span><br><span class="s">“' + esc(it.flag.n) + '”</span></span>' + chip('s-late', 'Flagged') + '</button></li>';
      }).join('') + '</ul></section>';
    }
    if (t.unconfirmed) html += '<p class="quietline muted">' + plural(t.unconfirmed, 'thing') + ' nobody has confirmed they hold. Send people their own list from <button class="link-btn" type="button" data-act="tab" data-tab="people">People</button>.</p>';
    if (s.closed.length) {
      html += '<section class="section"><h2>All home</h2><ul class="list mt8">' + s.closed.map(function (p) {
        return '<li><button class="item" type="button" data-act="receipt" data-id="' + p.pid + '"><span class="grow"><span class="t">' + esc(p.name) + '</span><br><span class="s">' + plural(p.leave.lines.length, 'thing') + ' accounted for · ' + esc(when(p.leave.done)) + ' · <span class="num">' + esc(p.leave.ref) + '</span></span></span><span class="tag" aria-hidden="true">Receipt</span></button></li>';
      }).join('') + '</ul></section>';
    }
    return html + latestHtml(6);
  }

  /* ---------------- Kit ---------------- */

  function statusChip(it) {
    if (it.status === 'off') return chip('s-done', 'Gone');
    if (it.status === 'in') return chip('s-done', 'In the cupboard');
    if (it.flag) return chip('s-late', 'Flagged');
    if (it.status === 'due') return chip('s-due', 'Due back');
    return chip('s-way', C.first(C.nameOf(state.g, it.pid)));
  }
  function kitRow(it) {
    var who = it.pid ? C.nameOf(state.g, it.pid) : '';
    var sub = [kindWord(it)].concat(it.status === 'off' ? ['Written off - ' + C.labelOf(C.WHYS, it.off.why).toLowerCase()] : who ? [who + ' since ' + when(it.since) + (it.ack ? ', confirmed' : '')] : []).join(' · ');
    return '<li data-f="' + it.status + '" data-s="' + esc(C.norm(it.label + ' ' + it.tag + ' ' + who + ' ' + kindWord(it))) + '"><button class="item" type="button" data-act="item" data-id="' + it.iid + '"><span class="grow"><span class="t">' + esc(it.label) + '</span> ' + tagOf(it) + '<br><span class="s">' + esc(sub) + '</span></span>' + statusChip(it) + '</button></li>';
  }
  var FILTERS = [['all', 'All'], ['out', 'Out'], ['in', 'In'], ['off', 'Gone']];
  function kitHtml(s) {
    var t = s.tot, n = { all: s.items.length, out: t.out, in: t.cupboard, off: t.off };
    return '<label class="field mt16"><span class="vh">Find something</span><input class="input" id="q" type="search" placeholder="Find a thing, a tag or a person" value="' + esc(state.q) + '" autocomplete="off"></label>' +
      '<div class="seg" role="group" aria-label="Show">' + FILTERS.map(function (f) { return '<button type="button" data-act="filter" data-f="' + f[0] + '" aria-pressed="' + (state.filter === f[0]) + '">' + f[1] + ' <span class="num">' + n[f[0]] + '</span></button>'; }).join('') + '</div>' +
      (s.items.length ? '<ul class="list mt8" id="kitList">' + s.items.map(kitRow).join('') + '</ul><p class="empty" id="kitNone" hidden>Nothing matches.</p>' : '<p class="empty">Nothing in the register yet.</p>') +
      '<div class="addbar"><button class="btn" type="button" data-act="additem">Add one thing</button><button class="btn ghost" type="button" data-act="paste">Paste a list</button></div>';
  }
  function applyKitFilter() {
    var q = C.norm(state.q), shown = 0;
    $$('#kitList > li').forEach(function (li) {
      var f = li.dataset.f, ok = (state.filter === 'all' || (state.filter === 'out' ? f === 'out' || f === 'due' : f === state.filter)) && (!q || li.dataset.s.indexOf(q) >= 0);
      li.hidden = !ok; if (ok) shown++;
    });
    var none = $('#kitNone'); if (none) none.hidden = shown > 0;
  }
  function wireKit() {
    var q = $('#q');
    if (q) q.addEventListener('input', function () { state.q = q.value; applyKitFilter(); });
    applyKitFilter();
  }

  /* ---------------- People ---------------- */

  function peopleHtml(s) {
    if (!s.people.length) return '<div class="empty"><p class="big">Nobody yet.</p><p>Add the people who hold your kit - a name is all Handback keeps about them.</p><button class="btn" type="button" data-act="addpeople">Add people</button></div>';
    return '<ul class="list mt16">' + s.people.map(function (p) {
      var c = C.leaveChip(p.leave), n = p.items.length;
      var sub = (n ? plural(n, 'thing') + (p.value ? ' · ' + C.money(p.value, cur()) : '') : 'Nothing signed out') + (p.unconfirmed && !p.leave ? ' · ' + p.unconfirmed + ' not confirmed' : '');
      return '<li><button class="item" type="button" data-act="person" data-id="' + p.pid + '"><span class="av" aria-hidden="true">' + esc(C.initials(p.name)) + '</span><span class="grow"><span class="t">' + esc(p.name) + '</span><br><span class="s">' + esc(sub) + '</span></span>' + (p.leave ? chip(c.k, c.label) : p.flags ? chip('s-late', 'Flagged') : '') + '</button></li>';
    }).join('') + '</ul><div class="addbar"><button class="btn" type="button" data-act="addpeople">Add people</button></div>';
  }

  /* ---------------- More ---------------- */

  function moreHtml(s) {
    var g = state.g;
    return '<section class="section"><div class="section-title"><h2>This register</h2><button class="link-btn" type="button" data-act="details">Change</button></div><ul class="list">' +
      '<li><div class="item"><span class="grow"><span class="s">Name</span><br>' + esc(g.title) + '</span></div></li>' +
      '<li><div class="item"><span class="grow"><span class="s">How to hand things back</span><br>' + (g.note ? esc(g.note) : '<span class="muted">Not said yet</span>') + '</span></div></li>' +
      '<li><div class="item"><span class="grow"><span class="s">Kept by</span><br>' + esc(g.host.name) + ' - on this phone' + (signedIn() ? ' and your account' : '') + '</span></div></li></ul></section>' +
      '<section class="section"><h2>Take it with you</h2><p class="muted">Every item, who has it and what is due back, as a file a spreadsheet opens.</p><div class="btn-row"><button class="btn ghost" type="button" data-act="csv">Download the CSV</button><button class="btn ghost" type="button" data-act="activity">All activity</button></div></section>' +
      '<section class="section"><h2>What is kept</h2><p class="muted">Names, kit and what happened to it - ' + plural(s.tot.people, 'person', 'people') + ', ' + plural(s.items.length, 'thing') + ' and the latest ' + C.LIMITS.log + ' events. ' + esc(PRIVACY) + ' Each person’s link opens their own things and nothing about anyone else; you can replace a link from their page. A register nobody touches for ' + C.LIMITS.keepDays + ' days deletes itself.</p>' +
      (signedIn() ? '' : '<p class="muted">Only this phone can open it. <button class="link-btn" type="button" data-act="account">Sign in (free)</button> to open it on your other phone too.</p>') + '</section>' +
      '<section class="section"><button class="btn danger" type="button" data-act="delete">Delete this register</button></section>';
  }

  /* ---------------- a person's own list ---------------- */

  function mineRow(it, leaving) {
    var right;
    if (leaving) right = '<button class="btn small ' + (it.way ? 'ghost' : '') + '" type="button" data-act="way" data-id="' + it.iid + '">' + (it.way ? 'Change' : 'Say how') + '</button>';
    else if (it.flag) right = '<button class="btn small ghost" type="button" data-act="unflag" data-id="' + it.iid + '">Undo</button>';
    else if (it.ack) right = chip('s-ok', 'Confirmed');
    else right = '<span class="btn-row"><button class="btn small" type="button" data-act="ack" data-id="' + it.iid + '">I have it</button><button class="btn small ghost" type="button" data-act="flag" data-id="' + it.iid + '">Not mine</button></span>';
    var sub = leaving ? (it.way ? C.wayLine(it.way) : 'How is it coming back?') : it.flag ? 'You said: “' + it.flag.n + '”' : it.ack ? 'Confirmed ' + when(it.ack) : 'Yours since ' + when(it.since);
    return '<li><div class="item wrapline"><span class="grow"><span class="t">' + esc(it.label) + '</span> ' + tagOf(it) + '<br><span class="s">' + esc(sub) + '</span></span>' + right + '</div></li>';
  }
  function backLines(lines) {
    return '<ul class="list">' + lines.map(function (l) { return '<li><div class="item"><span class="grow">' + esc(C.lineSays(l, offMin())) + '</span></div></li>'; }).join('') + '</ul>';
  }
  function mineHtml() {
    var g = state.g, s = st(), me = s.people[0], lv = me.leave, n = me.items.length;
    var html = ribbon() + '<div class="g-head"><h1>' + esc(C.first(me.name)) + '’s kit</h1><p class="sub">' + esc(g.title) + ' · kept by ' + esc(g.host.name) + '</p></div>';
    if (lv && lv.done) {
      html += '<div class="fin' + (state.just === 'home' ? ' just' : '') + '"><div class="bow">' + TICK + '</div><p class="k">All handed back</p><p class="who num">' + esc(lv.ref) + '</p><p class="how">Everything signed out to you is accounted for. ' + esc(g.host.name) + ' has the same receipt, with the same reference.</p><div class="btn-row"><button class="btn" type="button" data-act="copyreceipt" data-id="' + me.pid + '">Copy the receipt</button></div></div>' + backLines(lv.lines);
    } else if (lv) {
      var c = C.leaveChip(lv);
      html += '<div class="you"><p class="k">' + esc(c.label) + '</p><p class="v">' + (lv.days > 0 ? plural(n, 'thing') + (n === 1 ? ' was' : ' were') + ' due back on ' + esc(C.sayDay(lv.last)) : 'Hand back ' + plural(n, 'thing') + ' by ' + esc(C.sayDay(lv.last))) + '</p>' + (g.note ? '<p class="s">' + esc(g.note) + '</p>' : '') + '</div>' +
        '<section class="section"><h2>Still with you</h2><ul class="list mt8">' + me.items.map(function (it) { return mineRow(it, true); }).join('') + '</ul></section>' +
        (lv.lines.length ? '<section class="section"><h2>Already back</h2>' + backLines(lv.lines) + '</section>' : '') +
        '<p class="quietline muted">' + esc(g.host.name) + ' checks each thing in as it arrives. When the last one is in, a receipt appears here.</p>';
    } else if (n) {
      html += '<p class="lede mt16">These are signed out to you. Confirm each one - or say if it isn’t yours, so the register can be put right.</p><ul class="list mt8">' + me.items.map(function (it) { return mineRow(it, false); }).join('') + '</ul>';
    } else html += '<div class="empty"><p class="big">Nothing is signed out to you.</p><p>If that’s wrong, tell ' + esc(g.host.name) + '.</p></div>';
    return html + '<section class="section"><p class="small muted">This page shows your own things and nothing about anyone else. ' + esc(PRIVACY) + ' Keep the link: it is the only key to this page.</p></section>';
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
    p.then(function (g) { closeSheet(); redraw(); if (then) then(g); if (okMsg) { toast(okMsg); say(okMsg); } })
      .catch(function (err) { showError(err, $('#formErr')); if (err && err.status === 409) reread(); });
  }
  function quick(action, okMsg) {
    var p;
    try { p = send(action); } catch (err) { showError(err); return; }
    p.then(function () { redraw(); if (okMsg) { toast(okMsg); say(okMsg); } }).catch(function (err) { showError(err); });
  }
  function onSubmit(root, id, fn) { var f = $('#' + id, root); f.addEventListener('submit', function (e) { e.preventDefault(); fn(f); }); return f; }
  function options(table, cur0) { return table.map(function (r) { return '<option value="' + esc(r[0]) + '"' + (r[0] === cur0 ? ' selected' : '') + '>' + esc(r[1]) + '</option>'; }).join(''); }
  function row(s, iid) { return s.items.filter(function (x) { return x.iid === iid; })[0] || null; }
  function free(s) { return s.people.filter(function (p) { return !p.leave; }); }

  function itemSheet(iid) {
    var s = st(), it = row(s, iid); if (!it) return;
    var who = it.pid ? s.byPid[it.pid] : null, lv = who && who.leave && !who.leave.done;
    var facts = [kindWord(it)].concat(it.tag ? ['tag ' + it.tag] : [], it.value ? [C.money(it.value, cur())] : []).join(' · ');
    var where = it.status === 'off' ? 'Written off ' + when(it.off.at) + ' - ' + C.labelOf(C.WHYS, it.off.why).toLowerCase() + (it.off.from ? ', was with ' + it.off.from : '') + (it.off.n ? ' - “' + it.off.n + '”' : '')
      : who ? 'With ' + who.name + ' since ' + when(it.since) + (it.ack ? ' - confirmed ' + when(it.ack) : ' - not confirmed yet')
        : 'In the cupboard since ' + when(it.since) + (it.cond ? ' - ' + C.labelOf(C.CONDS, it.cond).toLowerCase() + ' condition' : '');
    var b = '';
    if (it.status === 'off') b = '<button class="btn block" type="button" data-act="restore" data-id="' + iid + '">Put it back on the register</button><button class="btn danger block" type="button" data-act="delitem" data-id="' + iid + '">Delete it</button>';
    else if (who) b = '<button class="btn block" type="button" data-act="checkin" data-id="' + iid + '">Check it in</button>' +
      (lv ? '<button class="btn ghost block" type="button" data-act="way" data-id="' + iid + '">Say how it’s coming back</button>' : '<button class="btn ghost block" type="button" data-act="give" data-id="' + iid + '">Give it to someone else</button>') +
      '<button class="btn ghost block" type="button" data-act="edititem" data-id="' + iid + '">Change its details</button><button class="btn danger block" type="button" data-act="writeoff" data-id="' + iid + '">Write it off</button>';
    else b = '<button class="btn block" type="button" data-act="give" data-id="' + iid + '">Give it to someone</button><button class="btn ghost block" type="button" data-act="edititem" data-id="' + iid + '">Change its details</button><button class="btn danger block" type="button" data-act="writeoff" data-id="' + iid + '">Write it off</button><button class="btn danger block" type="button" data-act="delitem" data-id="' + iid + '">Delete it</button>';
    sheet('<h2>' + esc(it.label) + '</h2><p class="muted">' + esc(facts) + '</p><p>' + esc(where) + '</p>' +
      (it.flag && who ? '<div class="card warn"><b>' + esc(C.first(who.name)) + ' says it isn’t theirs:</b> “' + esc(it.flag.n) + '”</div>' : '') +
      (it.way && lv ? '<p>' + chip('s-way', C.wayLine(it.way)) + '</p>' : '') + '<div id="formErr"></div>' + b);
  }
  function checkinSheet(iid) {
    var s = st(), it = row(s, iid); if (!it || !it.pid) return;
    sheet('<h2>Check in the ' + esc(it.label) + '</h2><p class="muted">From ' + esc(C.nameOf(state.g, it.pid)) + (it.tag ? ' · tag ' + esc(it.tag) : '') + '. Have it in your hands first.</p>' +
      '<form id="inForm" novalidate><div class="field"><span id="condLbl">What state is it in?</span><div class="seg" role="group" aria-labelledby="condLbl">' + C.CONDS.map(function (c, i) { return '<button type="button" data-act="cond" data-c="' + c[0] + '" aria-pressed="' + (i === 0) + '">' + c[1] + '</button>'; }).join('') + '</div><input type="hidden" name="cond" value="good"></div>' +
      '<label class="field"><span>A note (optional)</span><input class="input" name="n" maxlength="' + C.LIMITS.say + '" placeholder="No charger" autocomplete="off"></label><div id="formErr"></div><button class="btn block" type="submit">It’s back</button></form>', function (root) {
      onSubmit(root, 'inForm', function (f) {
        var before = st().tot.closed;
        run({ t: 'checkin', iid: iid, cond: f.cond.value, n: f.n.value }, '', function () {
          var after = st();
          if (after.tot.closed > before) { state.just = 'home'; if (state.view !== 'now') { state.view = 'now'; if (!state.demo) history.replaceState(null, '', BASE + '#now'); } draw(); scrollTo(0, 0); say('All home.'); }
          else toast('Checked in.');
        });
      });
    });
  }
  function giveSheet(iid) {
    var s = st(), it = row(s, iid); if (!it) return;
    var who = free(s).filter(function (p) { return p.pid !== it.pid; });
    if (!who.length) { sheet('<h2>Give the ' + esc(it.label) + ' to…</h2><p class="muted">There is nobody to give it to yet.</p><button class="btn block" type="button" data-act="addpeople">Add people</button>'); return; }
    sheet('<h2>Give the ' + esc(it.label) + ' to…</h2><form id="giveForm" novalidate><label class="field"><span>Who</span><select class="input" name="pid">' + options(who.map(function (p) { return [p.pid, p.name]; })) + '</select></label><div id="formErr"></div><button class="btn block" type="submit">Sign it out</button></form>', function (root) {
      onSubmit(root, 'giveForm', function (f) { run({ t: 'give', iid: iid, pid: f.pid.value }, 'Signed out to ' + C.nameOf(state.g, f.pid.value) + '.'); });
    });
  }
  function writeoffSheet(iid) {
    var s = st(), it = row(s, iid); if (!it) return;
    sheet('<h2>Write off the ' + esc(it.label) + '</h2><p class="muted">It leaves the register but stays on record. You can put it back.</p><form id="offForm" novalidate><label class="field"><span>Why</span><select class="input" name="why">' + options(C.WHYS, it.way && it.way.w === 'lost' ? 'lost' : it.way && it.way.w === 'ask' ? 'sold' : 'lost') + '</select></label>' +
      '<label class="field"><span>A note (optional)</span><input class="input" name="n" maxlength="' + C.LIMITS.say + '" autocomplete="off"></label><div id="formErr"></div><button class="btn block" type="submit">Write it off</button></form>', function (root) {
      onSubmit(root, 'offForm', function (f) {
        var before = st().tot.closed;
        run({ t: 'writeoff', iid: iid, why: f.why.value, n: f.n.value }, '', function () { if (st().tot.closed > before) { state.just = 'home'; state.view = 'now'; if (!state.demo) history.replaceState(null, '', BASE + '#now'); draw(); scrollTo(0, 0); } else toast('Written off.'); });
      });
    });
  }
  function itemFormSheet(iid) {
    var s = st(), it = iid ? row(s, iid) : null;
    if (iid && !it) return;
    var who = free(s);
    sheet('<h2>' + (it ? 'Change its details' : 'Add one thing') + '</h2><form id="itemForm" novalidate>' +
      '<label class="field"><span>What it is</span><input class="input" name="label" maxlength="' + C.LIMITS.label + '" value="' + esc(it ? it.label : '') + '" placeholder="MacBook Pro 14" autocomplete="off" required></label>' +
      '<label class="field"><span>Kind</span><select class="input" name="kind">' + (it ? '' : '<option value="">Work it out from the name</option>') + options(C.KINDS, it ? it.kind : '') + '</select></label>' +
      '<div class="two"><label class="field"><span>Tag or serial (optional)</span><input class="input" name="tag" maxlength="' + C.LIMITS.tag + '" value="' + esc(it ? it.tag : '') + '" placeholder="LT-0142" autocomplete="off" autocapitalize="characters"></label>' +
      '<label class="field"><span>What it cost (optional)</span><input class="input" name="value" inputmode="decimal" maxlength="9" value="' + (it && it.value ? it.value : '') + '" placeholder="1800" autocomplete="off"></label></div>' +
      (it ? '' : '<label class="field"><span>Who has it</span><select class="input" name="pid"><option value="">Nobody - it’s in the cupboard</option>' + options(who.map(function (p) { return [p.pid, p.name]; })) + '</select></label>') +
      '<div id="formErr"></div><button class="btn block" type="submit">' + (it ? 'Save' : 'Add it') + '</button></form>', function (root) {
      onSubmit(root, 'itemForm', function (f) {
        var body = { label: f.label.value, kind: f.kind.value, tag: f.tag.value, value: f.value.value };
        if (it) { body.t = 'edititem'; body.iid = iid; run(body, 'Saved.'); }
        else { body.pid = f.pid.value; run({ t: 'additems', items: [body] }, 'Added.'); }
      });
      if (!it) setTimeout(function () { try { $('#itemForm', root).label.focus(); } catch (e) { /* ignore */ } }, 60);
    });
  }
  function pasteSheet() {
    sheet('<h2>Paste a list</h2><form id="pasteForm" novalidate>' + pasteField() + '<div id="formErr"></div><button class="btn block" type="submit">Add them</button></form>', function (root) {
      var f = onSubmit(root, 'pasteForm', function (form) {
        var p = pasteSays(form);
        if (!p || !p.items.length) { showError(new Error('Paste at least one line.'), $('#formErr')); return; }
        if (p.errors.length) { showError(new Error('Fix the lines marked above, or take them out.'), $('#formErr')); return; }
        run({ t: 'additems', items: p.items }, plural(p.items.length, 'thing') + ' added.');
      });
      f.paste.addEventListener('input', function () { pasteSays(f); });
    });
  }
  function addPeopleSheet() {
    sheet('<h2>Add people</h2><p class="muted">One to a line. A name is all Handback keeps about anyone - “Dana R.” is plenty.</p><form id="pplForm" novalidate><label class="field"><span>Names</span><textarea class="input" name="names" autocomplete="off" placeholder="Dana R.&#10;Priya N."></textarea></label><div id="formErr"></div><button class="btn block" type="submit">Add them</button></form>', function (root) {
      onSubmit(root, 'pplForm', function (f) {
        var names = f.names.value.split(/[\n,]+/).map(function (x) { return x.trim(); }).filter(Boolean);
        run({ t: 'addpeople', names: names }, plural(names.length, 'person', 'people') + ' added.');
      });
    });
  }
  function personSheet(pid) {
    var s = st(), p = s.byPid[pid]; if (!p) return;
    var lv = p.leave, c = C.leaveChip(lv), name1 = C.first(p.name);
    var items = p.items.length ? '<ul class="list">' + p.items.map(function (it) { return lv && !lv.done ? dueRow(it, true) : '<li><button class="item" type="button" data-act="item" data-id="' + it.iid + '"><span class="grow"><span class="t">' + esc(it.label) + '</span> ' + tagOf(it) + '<br><span class="s">' + esc(it.flag ? 'Says it isn’t theirs' : it.ack ? 'Confirmed ' + when(it.ack) : 'Not confirmed yet') + '</span></span></button></li>'; }).join('') + '</ul>' : '<p class="muted">Nothing signed out.</p>';
    var b = '';
    if (lv && lv.done) b = '<button class="btn block" type="button" data-act="receipt" data-id="' + pid + '">The receipt</button><button class="btn ghost block" type="button" data-act="undoline" data-id="' + pid + '">Take back the last check-in</button><button class="btn ghost block" type="button" data-act="unleave" data-id="' + pid + '">Clear the handback</button>';
    else if (lv) b = '<button class="btn block" type="button" data-act="nudge" data-id="' + pid + '">Write the reminder</button><button class="btn ghost block" type="button" data-act="leave" data-id="' + pid + '">Change the last day</button>' + (lv.lines.length ? '<button class="btn ghost block" type="button" data-act="undoline" data-id="' + pid + '">Take back the last check-in</button>' : '') + '<button class="btn ghost block" type="button" data-act="unleave" data-id="' + pid + '">They’re staying after all</button>';
    else if (p.items.length) b = '<button class="btn block" type="button" data-act="leave" data-id="' + pid + '">They’re leaving</button>';
    sheet('<h2>' + esc(p.name) + '</h2>' + (lv ? '<p>' + chip(c.k, c.label) + ' <span class="muted">Last day ' + esc(C.sayDay(lv.last, true)) + ' · ' + lv.back + ' of ' + lv.total + ' back</span></p>' : '') + items + '<div id="formErr"></div>' + b +
      '<h3>' + esc(name1) + '’s own link</h3><p class="small muted">It opens ' + esc(name1) + '’s own things and nothing about anyone else' + (lv && !lv.done ? ' - and lets them say how each is coming back.' : ', so they can confirm what they hold.') + '</p><div class="btn-row"><button class="btn small ghost" type="button" data-act="copylink" data-id="' + pid + '">Copy the link</button><button class="btn small ghost" type="button" data-act="sharelink" data-id="' + pid + '">Share</button><button class="btn small ghost" type="button" data-act="qr" data-id="' + pid + '">Show a QR</button></div>' +
      '<h3>Housekeeping</h3><div class="btn-row"><button class="btn small ghost" type="button" data-act="rename" data-id="' + pid + '">Rename</button><button class="btn small ghost" type="button" data-act="relink" data-id="' + pid + '">Replace the link</button><button class="btn small danger" type="button" data-act="delperson" data-id="' + pid + '">Remove</button></div>');
  }
  function leaveSheet(pid) {
    var s = st(), p = s.byPid[pid]; if (!p) return;
    var has = p.leave && !p.leave.done;
    sheet('<h2>' + (has ? 'Change ' + esc(C.first(p.name)) + '’s last day' : esc(p.name) + ' is leaving') + '</h2><p class="muted">' + (has ? 'What has already come back stays as it is.' : plural(p.items.length, 'thing') + ' to hand back. Nothing is sent to them - you send their link yourself.') + '</p>' +
      '<form id="leaveForm" novalidate><label class="field"><span>Their last day</span><input class="input" name="last" type="date" value="' + esc(has ? p.leave.last : today()) + '" required></label><div id="formErr"></div><button class="btn block" type="submit">' + (has ? 'Save' : 'Start the handback') + '</button></form>', function (root) {
      onSubmit(root, 'leaveForm', function (f) { run({ t: 'leave', pid: pid, last: f.last.value }, has ? 'Saved.' : 'The handback has started.', function () { if (!has) nudgeSheet(pid); }); });
    });
  }
  function linkFor(pid) {
    if (state.demo) return HERE + '#try';
    var p = state.g.people[pid];
    return p && p.k ? C.mineLink(HERE, state.g.id, pid, p.k) : '';
  }
  var STAGES = { early: 'A heads-up, before the last day', lastday: 'For the last day', after: 'A first reminder', firm: 'A firmer one', final: 'The last one' };
  function nudgeSheet(pid) {
    var p = st().byPid[pid]; if (!p) return;
    var n = C.nudge(state.g, pid, today(), linkFor(pid));
    if (!n.text) return;
    sheet('<h2>A note for ' + esc(C.first(p.name)) + '</h2><p class="muted">' + esc(STAGES[n.stage]) + '. Handback sends nothing itself - copy it into the message or email you would use anyway. Change any of it first.</p>' +
      '<label class="field"><span class="vh">The note</span><textarea class="input tall" id="nudgeText" spellcheck="true">' + esc(n.text) + '</textarea></label><div class="btn-row"><button class="btn" type="button" data-act="copynudge">Copy it</button><button class="btn ghost" type="button" data-act="sharenudge">Share</button></div>');
  }
  function receiptSheet(pid) {
    var p = st().byPid[pid]; if (!p || !p.leave || !p.leave.done) return;
    sheet('<h2>Receipt <span class="num">' + esc(p.leave.ref) + '</span></h2><p class="muted">' + esc(C.first(p.name)) + '’s own link shows the same receipt, with the same reference. It is a record both of you can quote - not a signature.</p>' +
      backLines(p.leave.lines) + '<div class="btn-row mt16"><button class="btn" type="button" data-act="copyreceipt" data-id="' + pid + '">Copy the receipt</button><button class="btn ghost" type="button" data-act="person" data-id="' + pid + '">Open ' + esc(C.first(p.name)) + '</button></div>');
  }
  function qrSheet(pid) {
    var p = st().byPid[pid]; if (!p) return;
    if (state.demo) { toast(DEMO_OFF); return; }
    sheet('<h2>' + esc(C.first(p.name)) + '’s own link</h2><p class="muted">Have ' + esc(C.first(p.name)) + ' point their camera at it. It opens their own things and nothing else.</p>' + (QR ? '<div class="qrbox">' + QR.svg(linkFor(pid), 'A link to ' + p.name + '’s kit list') + '</div>' : ''));
  }
  function renameSheet(pid) {
    var p = st().byPid[pid]; if (!p) return;
    sheet('<h2>Rename ' + esc(p.name) + '</h2><form id="rnForm" novalidate><label class="field"><span>Name</span><input class="input" name="name" maxlength="' + C.LIMITS.person + '" value="' + esc(p.name) + '" autocomplete="off" required></label><div id="formErr"></div><button class="btn block" type="submit">Save</button></form>', function (root) {
      onSubmit(root, 'rnForm', function (f) { run({ t: 'renameperson', pid: pid, name: f.name.value }, 'Saved.'); });
    });
  }
  function detailsSheet() {
    sheet('<h2>This register</h2><form id="detForm" novalidate>' + bookFields(state.g) + '<div id="formErr"></div><button class="btn block" type="submit">Save</button></form>', function (root) {
      onSubmit(root, 'detForm', function (f) { run({ t: 'details', title: f.title.value, note: f.note.value, cur: f.cur.value }, 'Saved.'); });
    });
  }
  function activitySheet() {
    var log = (state.g.log || []).slice().reverse();
    sheet('<h2>All activity</h2><p class="muted">The latest ' + C.LIMITS.log + ' things that happened, newest first.</p>' + (log.length ? '<ul class="list">' + log.map(function (e) { return '<li><div class="item"><span class="grow"><span class="s">' + esc(when(e.at)) + '</span><br>' + esc(C.logLine(e)) + '</span></div></li>'; }).join('') + '</ul>' : '<p class="muted">Nothing yet.</p>'));
  }
  /** How one thing is coming back - asked of whoever holds it, or filled
   *  in for them by the keeper. */
  function waySheet(iid) {
    var it = row(st(), iid); if (!it) return;
    var w0 = it.way ? it.way.w : '';
    sheet('<h2>The ' + esc(it.label) + '</h2><p class="muted">How is it coming back?</p><form id="wayForm" novalidate><div class="opts" role="group" aria-label="How it is coming back">' + C.WAYS.map(function (w) { return '<button type="button" data-act="wayopt" data-w="' + w[0] + '" aria-pressed="' + (w[0] === w0) + '">' + esc(w[1]) + '</button>'; }).join('') + '</div><input type="hidden" name="w" value="' + esc(w0) + '">' +
      '<label class="field" id="refField"' + (w0 === 'post' ? '' : ' hidden') + '><span>Tracking reference (optional)</span><input class="input" name="ref" maxlength="' + C.LIMITS.ref + '" value="' + esc(it.way && it.way.ref ? it.way.ref : '') + '" autocomplete="off" autocapitalize="characters"></label>' +
      '<label class="field"><span>Anything to add (optional)</span><input class="input" name="n" maxlength="' + C.LIMITS.say + '" value="' + esc(it.way && it.way.n ? it.way.n : '') + '" placeholder="Thursday morning" autocomplete="off"></label>' +
      '<p class="small muted">No addresses here, please - sort out where to post it with ' + esc(state.g.host.name) + ' directly.</p><div id="formErr"></div><button class="btn block" type="submit">Save</button></form>', function (root) {
      onSubmit(root, 'wayForm', function (f) {
        if (!f.w.value) { showError(new Error('Pick how it is coming back.'), $('#formErr')); return; }
        run({ t: 'way', iid: iid, w: f.w.value, ref: f.ref.value, n: f.n.value }, 'Noted.');
      });
    });
  }
  function flagSheet(iid) {
    var it = row(st(), iid); if (!it) return;
    sheet('<h2>Not yours?</h2><p class="muted">Say what happened to the ' + esc(it.label) + ', so ' + esc(state.g.host.name) + ' can put the register right.</p><form id="flagForm" novalidate><label class="field"><span>What happened</span><input class="input" name="n" maxlength="' + C.LIMITS.say + '" placeholder="Gave it to Sam in March" autocomplete="off" required></label><div id="formErr"></div><button class="btn block" type="submit">Send it</button></form>', function (root) {
      var f = onSubmit(root, 'flagForm', function (form) { run({ t: 'flag', iid: iid, n: form.n.value }, 'Sent.'); });
      setTimeout(function () { try { f.n.focus(); } catch (e) { /* ignore */ } }, 60);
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

  /* ---------------- the example ---------------- */

  function startDemo(role) {
    clearTimeout(pollTimer);
    state.demo = { doc: D.build(), role: role || 'host' }; state.link = null; state.tick = 0;
    state.offline = false; state.filter = 'all'; state.q = '';
    demoView();
    state.view = state.g.role === 'host' ? 'now' : 'mine';
    history.replaceState(null, '', BASE + '#try');
    draw(); scrollTo(0, 0);
  }
  /** The same example from the other seat - what was tapped so far stays. */
  function swapDemo() {
    state.demo.role = state.demo.role === 'host' ? 'holder' : 'host';
    closeSheet(true); demoView(); state.view = state.g.role === 'host' ? 'now' : 'mine'; draw(); scrollTo(0, 0);
  }

  /* ---------------- the account (only for the keeper's second phone) ---------------- */

  function loadMe() {
    return api('GET', 'api/me').then(function (me) { state.me = me; drawTop(); return me; })
      .catch(function () { state.me = { signedIn: false }; drawTop(); return state.me; });
  }
  function drawTop() { $('#acct').textContent = signedIn() ? 'Account' : 'Sign in'; }
  /** Signed in: keep the registers this phone keeps on the account, and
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
  var FREE_LINE = 'Handback is free with no account, and the people in a register never need one. A free account does one thing: the registers you keep open on your other phone. One account works across every app on this site.';
  function openAccount() {
    var mode = 'register';
    function draw2(root) {
      $('.body', root).innerHTML =
        '<h2>' + (mode === 'register' ? 'Create a free account' : 'Welcome back') + '</h2><p class="muted">' + esc(FREE_LINE) + '</p>' +
        '<form id="authForm"><label class="field"><span>Your email (for your account only - never shown to anyone in a register)</span><input class="input" name="email" type="email" autocomplete="email" required></label>' +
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
    sheet('<h2>Account</h2><p class="small muted">' + esc(state.me.email) + '</p><p class="small">The registers you keep are filed on this account, so they open on your other phone when you sign in there. Nobody in a register ever sees this address.</p>' +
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
    else if (a === 'demoswap') swapDemo();
    else if (a === 'open') enter(id);
    else if (a === 'openmine') { var m = state.mine[Number(el.dataset.n)]; if (m) enterMine({ id: m.id, pid: m.pid, k: m.k }); }
    else if (a === 'cur') { pressIn(el); el.closest('form').cur.value = el.dataset.c; }
    else if (a === 'cond') { pressIn(el); el.closest('form').cond.value = el.dataset.c; }
    else if (a === 'wayopt') { pressIn(el); var wf = el.closest('form'); wf.w.value = el.dataset.w; $('#refField', wf).hidden = el.dataset.w !== 'post'; }
    else if (a === 'filter') { state.filter = el.dataset.f; pressIn(el); applyKitFilter(); }
    else if (a === 'item') itemSheet(id);
    else if (a === 'checkin') checkinSheet(id);
    else if (a === 'give') giveSheet(id);
    else if (a === 'writeoff') writeoffSheet(id);
    else if (a === 'edititem') itemFormSheet(id);
    else if (a === 'additem') itemFormSheet('');
    else if (a === 'paste') pasteSheet();
    else if (a === 'restore') run({ t: 'restore', iid: id }, 'Back on the register.');
    else if (a === 'delitem') { if (confirm('Delete it from the register for good?')) run({ t: 'delitem', iid: id }, 'Deleted.'); }
    else if (a === 'addpeople') addPeopleSheet();
    else if (a === 'person') personSheet(id);
    else if (a === 'leave') leaveSheet(id);
    else if (a === 'unleave') { if (confirm('Cancel this handback? What already came back stays in the cupboard; the receipt goes.')) run({ t: 'unleave', pid: id }, 'Cancelled.'); }
    else if (a === 'undoline') { if (confirm('Take back the last check-in? It goes back on their list.')) run({ t: 'undoline', pid: id }, 'Taken back.'); }
    else if (a === 'nudge') nudgeSheet(id);
    else if (a === 'copynudge') copy($('#nudgeText').value, 'Copied - paste it into a message.');
    else if (a === 'sharenudge') shareOut($('#nudgeText').value);
    else if (a === 'receipt') receiptSheet(id);
    else if (a === 'copyreceipt') copy(C.receiptText(g, id, offMin()), 'Receipt copied.');
    else if (a === 'copylink') { if (state.demo) toast(DEMO_OFF); else copy(linkFor(id), 'Link copied - send it to ' + C.first(C.nameOf(g, id)) + '.'); }
    else if (a === 'sharelink') { if (state.demo) toast(DEMO_OFF); else shareOut(linkFor(id)); }
    else if (a === 'qr') qrSheet(id);
    else if (a === 'rename') renameSheet(id);
    else if (a === 'relink') { if (state.demo) toast(DEMO_OFF); else if (confirm('Replace this link? The old one stops working at once.')) run({ t: 'relink', pid: id }, 'New link made - send it again.'); }
    else if (a === 'delperson') { if (confirm('Remove them from the register?')) run({ t: 'delperson', pid: id }, 'Removed.'); }
    else if (a === 'details') detailsSheet();
    else if (a === 'activity') activitySheet();
    else if (a === 'csv') download(C.norm(g.title).replace(/ /g, '-') + '-kit-' + today() + '.csv', C.csv(g, today(), offMin()));
    else if (a === 'ack') quick({ t: 'ack', iid: id }, 'Confirmed.');
    else if (a === 'unflag') quick({ t: 'unflag', iid: id }, '');
    else if (a === 'flag') flagSheet(id);
    else if (a === 'way') waySheet(id);
    else if (a === 'delete') {
      if (state.demo) { toast(DEMO_OFF); return; }
      if (confirm('Delete this register for good? Every link to it stops working.')) api('DELETE', 'api/b/' + encodeURIComponent(g.id)).then(function () { forgetLocal(g.id); state.g = null; go('home'); toast('Deleted.'); }).catch(function (er) { showError(er); });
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
  if (C.parseMine(h0) || h0 === 'try' || h0 === 'new') route();
  else if (h0 === 'mine' && state.mine.length) enterMine({ id: state.mine[0].id, pid: state.mine[0].pid, k: state.mine[0].k });
  else if (state.prefs.cur && h0 !== 'home') enter(state.prefs.cur, TABS.indexOf(h0) >= 0 ? h0 : state.prefs.tab);
  else route();
})();
