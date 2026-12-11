/* Payee - the page. Who gets a 1099 this January, and whose W-9 you are
 * still missing.
 *
 * Every rule is PayeeCore's (payee-core.js): the page draws what the
 * server sent this phone and asks the server to change it. The example
 * ("See one") runs the SAME rules on a made-up book held in memory -
 * nothing in it is sent anywhere.
 *
 * Views: home, new, and inside a book four tabs:
 *   today   the deadline, what to do next, whose W-9 is missing
 *   payees  everyone you paid, and whether each needs a form - and why
 *   forms   the forms to file, by form, with a tick for each one filed
 *   more    the accountant's link, the details, how it decides, deleting
 * A payee who opens their own link gets one page (`mine`) and no tabs.
 *
 * Every URL is relative to BASE (the lab mounts the app under /payee/).
 * No inline script, no handler attribute, no style attribute: one click
 * listener reads data-act. A change needs a signal - changes are not saved
 * up for later, and the page says so.
 */
(function () {
  'use strict';

  var C = window.PayeeCore;
  var D = window.PayeeDemo;
  var S = window.PayeeStore;
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  var BASE = new URL('.', document.baseURI).pathname;
  var HERE = location.origin + BASE;
  var esc = C.esc, plural = C.plural, money = C.money;
  var POLL_MS = 8000;
  var TABS = S.TABS;
  var OFFLINE = 'A change needs a signal - changes are not saved up for later.';
  var DEMO_OFF = 'In the example that is switched off.';
  var PRIVACY = 'Payee keeps the names you type, what you paid and where each W-9 stands. It never asks for a tax number, an address, an email or a bank detail - and refuses one typed by mistake.';
  var NOT_ADVICE = 'Worked out from the IRS’s general rules for Forms 1099-NEC and 1099-MISC. It is not tax advice, and it does not know your state’s rules - check anything odd with your accountant.';
  var NO_TIN_HERE = 'Don’t type your tax number here. The W-9 itself goes straight to whoever asked for it.';
  var TICK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4.500 12.500l5 5 10-11"/></svg>';
  var ROUND = '<svg viewBox="0 0 28 28" aria-hidden="true"><circle cx="14" cy="14" r="11"/><path class="mk" d="M8.500 14.500l3.700 3.700 7.300-8.200"/></svg>';

  var real = S.local();
  var state = {
    me: null, view: 'home', g: null, demo: null, link: null,
    list: real.getList(), join: real.getJoin(), prefs: real.getPrefs(),
    offline: false, stale: false, just: false, tick: 0, opening: '', saved: false,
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
  function isHost() { return role() === 'host'; }
  function dice(n) { return Math.floor(Math.random() * n); }
  function nowMs() { return state.demo ? D.NOW + (++state.tick) * 1000 : Date.now(); }
  /** Today on this phone's own calendar; the example stands on its own day. */
  function today() {
    if (state.demo) return D.TODAY;
    var d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
  function st() { return C.state(state.g, today()); }
  function remember(g) {
    if (g.role === 'host') {
      state.list = [{ id: g.id, title: g.title }].concat(state.list.filter(function (x) { return x.id !== g.id; }));
      real.putList(state.list); state.list = real.getList();
      state.prefs.cur = g.id; savePrefs();
    } else if (state.link) {
      var l = state.link;
      state.join = [{ id: l.id, kind: l.kind, pid: l.pid, k: l.k, title: g.title }].concat(state.join.filter(function (x) { return !sameLink(x, l); }));
      real.putJoin(state.join); state.join = real.getJoin();
    }
    real.putLast(g, Date.now());
  }
  function sameLink(a, b) { return a.id === b.id && a.kind === b.kind && (a.pid || '') === (b.pid || ''); }
  function forgetLocal(id, link) {
    if (link) { state.join = state.join.filter(function (x) { return !sameLink(x, link); }); real.putJoin(state.join); }
    else {
      state.list = state.list.filter(function (x) { return x.id !== id; }); real.putList(state.list);
      if (state.prefs.cur === id) { state.prefs.cur = ''; savePrefs(); }
    }
    var last = real.getLast(); if (last && last.g.id === id) real.clearLast();
  }

  /* ---------------- the book on screen ---------------- */

  var pollTimer = null;
  function inside() { return Boolean(state.g && state.g.role !== 'payee' && TABS.indexOf(state.view) >= 0); }
  function onMine() { return Boolean(state.g && state.g.role === 'payee' && state.view === 'mine'); }
  function wantPoll() { return Boolean((inside() || onMine()) && !state.demo && document.visibilityState === 'visible'); }
  function schedulePoll(ms) { clearTimeout(pollTimer); if (wantPoll()) pollTimer = setTimeout(poll, ms === undefined ? POLL_MS : ms); }
  function path() {
    var g = state.g, id = encodeURIComponent(g.id);
    return g.role === 'host' ? 'api/h/' + id : g.role === 'reader' ? 'api/r/' + id : 'api/w/' + id + '/' + encodeURIComponent(g.me);
  }
  /** A link's key goes in a header, never in a URL. */
  function keysOf(link) { var h = {}; h[link.kind === 'r' ? 'X-Payee-Read' : 'X-Payee-Link'] = link.k; return h; }
  function keyHeader() { return state.g.role !== 'host' && state.link ? keysOf(state.link) : null; }
  /** The page's one moment: the last form has just been ticked off. */
  function mark(before, g) {
    if (g.role === 'payee' || before.role === 'payee') return;
    if (!C.state(before, today()).done && C.state(g, today()).done) state.just = true;
  }
  function reread() {
    if (!state.g || state.demo) return Promise.resolve();
    var id = state.g.id, before = state.g;
    return api('GET', path() + '?since=' + encodeURIComponent(state.g.t), null, keyHeader()).then(function (r) {
      if (!state.g || state.g.id !== id) return;
      var was = state.offline; state.offline = false;
      if (r.same) { if (was) redraw(); return; }
      adopt(r.g); mark(before, r.g);
      // A payee part-way through their answers is not redrawn under their thumb.
      if (!$('#sheet').hidden || (onMine() && document.activeElement && $('#mineForm') && $('#mineForm').contains(document.activeElement))) state.stale = true; else redraw();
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
      state.g = null; state.link = null; closeSheet(true); go('home'); toast('That book isn’t here any more.', 4500);
    }
  }
  function show(g, tab) {
    adopt(g);
    if (g.role === 'payee') state.view = 'mine';
    else { state.view = TABS.indexOf(tab) >= 0 ? tab : 'today'; state.prefs.tab = state.view; savePrefs(); }
    history.replaceState(null, '', BASE + '#' + state.view);
    draw(); scrollTo(0, 0); schedulePoll();
  }
  function enter(id, tab) {
    state.demo = null; state.link = null;
    return api('GET', 'api/h/' + encodeURIComponent(id)).then(function (r) { state.offline = false; show(r.g, tab); }).catch(function (err) {
      if (err && err.status === 404) { forgetLocal(id); state.view = 'home'; draw(); toast('That book isn’t here any more.', 4500); return; }
      var last = real.getLast();
      if (err instanceof TypeError && last && last.g.id === id && last.g.role === 'host') { state.offline = true; show(last.g, tab); return; }
      state.view = 'home'; draw(); showError(err);
    });
  }
  /** A link: the key goes in a header, and comes out of the address bar
   *  as soon as it has been read. */
  function enterLink(link, tab) {
    link = { id: link.id, kind: link.kind, pid: link.pid || '', k: link.k };
    state.demo = null; state.link = link; state.g = null; state.saved = false;
    // A link opened in a tab that already has Payee open fires two events
    // (popstate, then hashchange). The second finds a plain hash and no
    // book yet: `opening` tells route() to leave the link alone until it
    // has loaded.
    state.opening = link.id;
    history.replaceState(null, '', BASE + '#' + (link.kind === 'w' ? 'mine' : 'today'));
    var url = link.kind === 'r' ? 'api/r/' + encodeURIComponent(link.id) : 'api/w/' + encodeURIComponent(link.id) + '/' + encodeURIComponent(link.pid);
    return api('GET', url, null, keysOf(link)).then(function (r) { state.opening = ''; state.link = link; state.offline = false; show(r.g, tab); }).catch(function (err) {
      state.opening = '';
      if (err && err.status === 404) { forgetLocal(link.id, link); state.link = null; state.view = 'home'; history.replaceState(null, '', BASE + '#home'); draw(); toast('That link doesn’t open anything any more - ask for a new one.', 6000); return; }
      var last = real.getLast();
      if (err instanceof TypeError && last && last.g.id === link.id && last.g.role === (link.kind === 'r' ? 'reader' : 'payee')) { state.offline = true; show(last.g, tab); return; }
      state.link = null; state.view = 'home'; draw(); showError(err);
    });
  }
  function demoView() { var d = state.demo; state.g = C.view(d.doc, d.role, d.role === 'payee' ? D.SAM : ''); }

  /** One change, through the same door the server has - or, in the
   *  example, run on the made-up book. Resolves once state.g is the new
   *  copy; `state.last` holds what the door said about it. */
  function ctx() {
    var ids = [], keys = [];
    for (var i = 0; i < C.LIMITS.payees; i++) { ids.push(C.newPid(dice)); keys.push(C.newKey(dice)); }
    return { now: nowMs(), role: state.g.role, me: state.g.role === 'payee' ? state.g.me : '', ids: ids, keys: keys };
  }
  function send(action) {
    var before = state.g;
    if (state.demo) {
      return new Promise(function (resolve) {
        var d = state.demo, c = C.act(d.doc, action, ctx());
        d.doc = C.patch(d.doc, c); d.doc.v = (d.doc.v || 0) + 1;
        demoView(); mark(before, state.g); resolve({ g: state.g, added: c.added, changed: c.changed, made: c.made });
      });
    }
    // What the server would refuse for a plain reason is refused here first,
    // by the same rule, so a slip costs no round trip. The server decides.
    if (before.role !== 'payee') C.act(before, action, ctx());
    return api('POST', path() + '/act', { action: action }, keyHeader()).then(function (r) {
      state.offline = false;
      adopt(r.g); mark(before, r.g); return r;
    });
  }

  /* ---------------- routing ---------------- */

  function go(view) { history.pushState(null, '', BASE + '#' + view); route(); scrollTo(0, 0); }
  function route() {
    var h = location.hash.replace(/^#/, '');
    var link = C.parseLink(h);
    if (link) { enterLink(link); return; }
    if (state.opening) return;
    if (h === 'try') { if (!state.demo) startDemo(); else { state.view = state.g.role === 'payee' ? 'mine' : 'today'; draw(); } return; }
    if (state.g && state.g.role === 'payee' && h === 'mine') { state.view = 'mine'; draw(); schedulePoll(); return; }
    if (state.g && state.g.role !== 'payee' && TABS.indexOf(h) >= 0) { state.view = h; if (!state.demo) { state.prefs.tab = h; savePrefs(); } draw(); schedulePoll(); return; }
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
    var main = $('#main'), tabs = inside();
    $('#tabbar').hidden = !tabs; $('#topnav').hidden = !tabs;
    $$('[data-tab]').forEach(function (b) { if (b.dataset.tab === state.view && tabs) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); });
    main.className = 'wrap' + (state.view === 'new' || onMine() ? ' narrow' : '');
    var html;
    if (state.view === 'new') html = newHtml();
    else if (onMine()) html = mineHtml();
    else if (tabs) {
      var s = st();
      html = headHtml(s) + (state.view === 'today' ? todayHtml(s) : state.view === 'payees' ? payeesHtml(s) : state.view === 'forms' ? formsHtml(s) : moreHtml(s));
    } else html = homeHtml();
    main.innerHTML = html;
    state.just = false;
    if (state.view === 'new') wireNew();
    if (onMine()) wireMine();
    document.title = state.g && (tabs || onMine()) ? state.g.title + ' - Payee' : 'Payee - 1099s, sorted before January';
  }
  function ribbon() {
    if (state.demo) {
      var r = state.demo.role;
      var who = r === 'host' ? 'Ada, who keeps the bakery’s books' : r === 'payee' ? 'Sam, a decorator who was sent his own link' : 'the bakery’s accountant, who was sent the read-only link';
      var others = [['host', 'Ada'], ['payee', 'Sam'], ['reader', 'the accountant']].filter(function (o) { return o[0] !== r; });
      return '<div class="ribbon"><b>An example with a made-up bakery</b> - tap anything, nothing is sent. It is Friday, December 11, and you are ' + who + '. <span class="btn-row mt8">' + others.map(function (o) {
        return '<button class="link-btn" type="button" data-act="demoas" data-role="' + o[0] + '">See it as ' + o[1] + '</button>';
      }).join(' ') + ' <button class="link-btn" type="button" data-act="new">Start your own</button></span></div>';
    }
    if (state.offline) return '<div class="ribbon" role="status">You look offline - this is the last copy this phone saw. ' + esc(OFFLINE) + '</div>';
    if (role() === 'reader') return '<div class="ribbon" role="status">You are reading this book from a link ' + esc(state.g.host.name) + ' sent you. You can tick a form off as filed; everything else is theirs to change.</div>';
    return '';
  }
  function chip(kind, label) { return '<span class="chip ' + kind + '">' + esc(label) + '</span>'; }
  function headHtml(s) {
    var g = state.g;
    return ribbon() + '<div class="g-head"><h1>' + esc(g.title) + '</h1><p class="sub">' + esc(C.headWords(g, s)) + '</p></div>';
  }
  /** A share of the whole: an SVG, its width an attribute. */
  function meter(part, whole) {
    var w = whole > 0 ? Math.max(0, Math.min(100, Math.round(part / whole * 100))) : 0;
    return '<svg class="meter" viewBox="0 0 100 4" preserveAspectRatio="none" aria-hidden="true"><rect class="track" width="100" height="4" rx="2"/><rect class="fill" width="' + w + '" height="4" rx="2"/></svg>';
  }
  function segHtml(name, opts, cur, lbl) {
    return '<div class="field"><span id="' + name + 'Lbl">' + esc(lbl) + '</span><div class="seg" role="group" aria-labelledby="' + name + 'Lbl">' + opts.map(function (o) {
      return '<button type="button" data-act="seg" data-v="' + esc(o[0]) + '" aria-pressed="' + (String(o[0]) === String(cur)) + '">' + esc(o[1]) + '</button>';
    }).join('') + '</div><input type="hidden" name="' + name + '" value="' + esc(cur) + '"></div>';
  }
  function verdictChip(r) {
    var v = r.v;
    if (v.is === 'form') return chip('s-acc', '1099-' + v.form);
    if (v.is === 'pending') return chip('s-wait', 'Likely 1099-' + v.form);
    if (v.is === 'under') return chip('s-quiet', 'Under ' + money(C.YEARS[state.g.year]));
    if (v.is === 'ask') return chip('s-wait', 'Ask your accountant');
    return chip('s-quiet', 'No form');
  }
  function stepChip(r) {
    var k = r.step === 'ready' || r.step === 'filed' ? 's-met' : r.step === 'none' ? 's-quiet' : 's-wait';
    return chip(k, r.step === 'ready' ? 'W-9 on file' : r.step === 'filed' ? 'Filed' : r.step === 'ask' ? 'W-9 not asked for' : r.step === 'asked' ? 'W-9 asked for' : r.step === 'sent' ? 'Says it’s sent' : 'No form');
  }
  function waitWords(r) {
    if (r.step === 'ask') return 'Nobody has asked for their W-9 yet';
    if (r.step === 'sent') return 'They say it’s sent - tick it off once you have it';
    var n = r.asks > 1 ? 'Asked ' + r.asks + ' times' : 'Asked';
    return n + (r.askedOn ? (r.waited === 0 ? ' today' : r.waited === 1 ? ' yesterday' : ' ' + r.waited + ' days ago') : '') + ' - nothing back yet';
  }

  /* ---------------- home and new ---------------- */

  function homeHtml() {
    var list = state.list.length ? '<section class="section"><h2>Your books</h2><ul class="list mt8">' + state.list.map(function (g) {
      return '<li><button class="item" type="button" data-act="open" data-id="' + esc(g.id) + '"><span class="grow"><span class="t">' + esc(g.title) + '</span><br><span class="s">You started it</span></span><span class="tag" aria-hidden="true">Open</span></button></li>';
    }).join('') + '</ul></section>' : '';
    var join = state.join.length ? '<section class="section"><h2>Links opened here</h2><ul class="list mt8">' + state.join.map(function (m, i) {
      return '<li><button class="item" type="button" data-act="openlink" data-n="' + i + '"><span class="grow"><span class="t">' + esc(m.title) + '</span><br><span class="s">' + (m.kind === 'w' ? 'They asked for your W-9' : 'A book shared with you to read') + '</span></span><span class="tag" aria-hidden="true">Open</span></button></li>';
    }).join('') + '</ul></section>' : '';
    var ys = Object.keys(C.YEARS).map(Number).sort(), last = ys[ys.length - 1], dl = C.deadlines(last);
    return '<section class="hero"><h1>1099s, sorted before January.</h1>' +
      '<p class="lede">Every January a small business has to send a 1099 to the contractors, the landlord and the lawyer it paid - and finds out it never got a W-9 from half of them. Payee says who needs a form and who doesn’t, chases the W-9s, and counts down to the day they are due.</p>' +
      '<div class="btn-row"><button class="btn" type="button" data-act="new">Start a book</button><button class="btn ghost" type="button" data-act="demo">See one</button></div></section>' + list + join +
      '<section class="section"><h2>How it works</h2><ol class="steps">' +
      '<li><span class="n">1</span><div><h3>Paste who you paid</h3><p class="muted mb0">A list from your accounting, your bank or a spreadsheet - one line a payment is fine, Payee adds them up. For each payee it says <b>1099-NEC</b>, <b>1099-MISC</b> or <b>no form</b>, and why: under ' + money(C.YEARS[last]) + ' for ' + last + ', a corporation, paid by card.</p></div></li>' +
      '<li><span class="n">2</span><div><h3>Chase the W-9s</h3><p class="muted mb0">Each payee gets a link of their own, with a message written for you to send. They say what kind of business they are, that the form is on its way, and whether the amount matches their records. Nobody types a tax number into Payee - there is nowhere to.</p></div></li>' +
      '<li><span class="n">3</span><div><h3>File on time</h3><p class="muted mb0">For ' + last + ' the 1099-NEC is due ' + esc(C.dayWords(dl.nec, true)) + '. Send your accountant one read-only link or a spreadsheet: every form, its box and its amount.</p></div></li>' +
      '</ol></section>' +
      '<section class="section"><p class="small muted">Free, with no sign-in and no app to install. ' + esc(PRIVACY) + ' ' + esc(NOT_ADVICE) + ' A book nobody touches for ' + C.LIMITS.keepDays + ' days deletes itself.</p></section>';
  }
  function yearOpts() { return Object.keys(C.YEARS).map(Number).sort().map(function (y) { return [y, String(y)]; }); }
  function yearLine(y) { var dl = C.deadlines(y); return 'For payments made in ' + y + ' a form is due from ' + money(C.YEARS[y]) + ' paid, and the 1099-NEC goes out by ' + C.dayWords(dl.nec, true) + '.'; }
  function wireYear(f) {
    function upd() { $('#yearLine', f).textContent = yearLine(Number(f.year.value)); }
    f.addEventListener('click', function () { setTimeout(upd, 0); }); upd();
  }
  function newHtml() {
    return '<h1>Start a book</h1><p class="lede mt8">A minute, no sign-in; this phone keeps it. One book for one business and one tax year.</p>' +
      '<form id="newForm" class="mt24" novalidate><label class="field"><span>Your first name</span><input class="input" name="name" maxlength="' + C.LIMITS.name + '" value="' + esc(state.prefs.name) + '" autocomplete="given-name" required></label>' +
      '<label class="field"><span>The business’s name</span><input class="input" name="title" maxlength="' + C.LIMITS.title + '" placeholder="Maple Street Bakery" autocomplete="off"></label>' +
      segHtml('year', yearOpts(), C.defaultYear(today()), 'Payments made in') +
      '<p class="small muted hint" id="yearLine" role="status"></p>' +
      '<div id="formErr"></div><button class="btn block" type="submit">Start the book</button></form>' +
      '<p class="small muted mt16">' + esc(PRIVACY) + '</p>';
  }
  function wireNew() {
    var f = $('#newForm'); if (!f) return;
    wireYear(f);
    f.addEventListener('submit', function (e) {
      e.preventDefault();
      var err = $('#formErr'), body = { name: f.name.value, title: f.title.value, year: Number(f.year.value) };
      try {
        if (!C.cleanName(body.name)) throw C.fail(400, 'Type your first name.');
        C.cleanBook(body, today());
      } catch (er) { showError(er, err); return; }
      var btn = $('button[type=submit]', f); btn.disabled = true;
      api('POST', 'api/books', body).then(function (r) {
        state.prefs.name = C.cleanName(body.name); savePrefs();
        state.link = null; show(r.g, 'today'); syncMine();
        toast('It’s started. Now add who you paid.', 4500);
      }).catch(function (er) { btn.disabled = false; showError(er, err); });
    });
  }

  /* ---------------- today ---------------- */

  function chaseRow(r) {
    var host = isHost(), btn = '';
    if (host) {
      btn = r.step === 'sent' ? '<button class="btn small" type="button" data-act="gotit" data-pid="' + r.pid + '">Got it</button>'
        : '<button class="btn small' + (r.step === 'asked' ? ' ghost' : '') + '" type="button" data-act="copyask" data-pid="' + r.pid + '">' + (r.step === 'asked' ? 'Ask again' : 'Copy the ask') + '</button>';
    }
    return '<li><div class="item stack"><button class="rowbtn" type="button" data-act="payee" data-pid="' + r.pid + '"><span class="grow"><span class="t">' + esc(r.name) + '</span><br><span class="s">' + esc(waitWords(r)) + ' · ' + esc(C.formWords(r.v)) + ', ' + money(r.v.amount) + '</span></span></button>' + btn + '</div></li>';
  }
  function todayHtml(s) {
    var g = state.g, host = isHost(), html = '';
    if (!s.n) {
      return '<section class="card now" aria-label="Start"><p class="k">First</p><h2 class="what">Add who you paid in ' + g.year + '</h2><p class="how">Everyone who is not on the payroll: contractors, freelancers, the cleaner, the landlord, the lawyer. Paste a list and Payee adds it up - or add them one at a time.</p>' +
        (host ? '<div class="btn-row mt16"><button class="btn" type="button" data-act="paste">Paste a list</button><button class="btn ghost" type="button" data-act="add">Add one</button></div>' : '') + '</section>';
    }
    if (s.done) {
      html += '<div class="fin' + (state.just ? ' just' : '') + '"><div class="bow">' + TICK + '</div><p class="k">Tax year ' + g.year + '</p><p class="who">All ' + plural(s.forms.length, 'form') + ' filed</p><p class="how">' + money(s.report) + ' reported. Keep the W-9s with your records for four years.</p></div>';
    } else if (!s.forms.length) {
      html += '<section class="card now" aria-label="Where things stand"><p class="k">Where things stand</p><h2 class="what">No forms to file</h2><p class="how">Nobody on the list needs a 1099 for ' + g.year + ' from what you have typed. The Payees tab says why for each.</p></section>';
    } else {
      var due = s.nec.length ? '1099-NEC due' : '1099-MISC due to payees';
      html += '<section class="card now" aria-label="The deadline"><p class="k">' + due + ' ' + esc(C.dayWords(s.first, true)) + '</p>' +
        (s.late ? '<p class="count">' + (-s.left) + ' <small>' + (s.left === -1 ? 'day' : 'days') + ' late</small></p>' : '<p class="count">' + s.left + ' <small>' + (s.left === 1 ? 'day' : 'days') + ' to go</small></p>') +
        '<p class="how"><b>' + plural(s.forms.length, 'form') + '</b> to file, ' + money(s.report) + ' to report. ' +
        (s.chase.length ? '<b>' + plural(s.chase.length, 'W-9') + '</b> still to come.' : 'Every W-9 is on file.') + (s.filed.length ? ' ' + s.filed.length + ' filed.' : '') + '</p>' +
        meter(s.ready.length + s.filed.length, s.forms.length) +
        '<p class="small muted mt8 mb0">' + (s.ready.length + s.filed.length) + ' of ' + s.forms.length + ' ready to file or filed.' + (s.misc.length && s.nec.length ? ' The 1099-MISC goes to the IRS later: ' + esc(C.dayWords(s.dl.miscPaper)) + ' on paper, ' + esc(C.dayWords(s.dl.miscEfile)) + ' e-filed.' : '') + '</p></section>';
    }
    if (s.flags.length) {
      html += '<section class="section"><h2>Check these amounts</h2><ul class="list mt8">' + s.flags.map(function (r) {
        return '<li><button class="item" type="button" data-act="payee" data-pid="' + r.pid + '"><span class="grow"><span class="t">' + esc(r.name) + ' says ' + money(r.direct) + ' doesn’t match</span><br><span class="s">' + esc(r.said.note || 'No note left - ask them what they have.') + '</span></span>' + chip('s-broken', 'Check') + '</button></li>';
      }).join('') + '</ul></section>';
    }
    if (s.chase.length) {
      html += '<section class="section"><div class="section-title"><h2>W-9s still to come</h2></div>' +
        '<p class="small muted">' + (host ? 'Each payee has a link of their own. “Copy the ask” copies a message with it - paste it into a text or an email - and notes that you asked.' : 'Waiting on these before their forms can be filed.') + '</p>' +
        '<ul class="list mt8">' + s.chase.map(chaseRow).join('') + '</ul>' +
        '<p class="caution mt16">No W-9 by the next time you pay them? The rule is to hold back ' + C.BACKUP_RATE + '% of the payment (backup withholding) until you have one.</p></section>';
    }
    if (s.ready.length && !s.done) {
      html += '<section class="section"><h2>Ready to file</h2><p class="muted">' + esc(C.listOf(s.ready.map(function (r) { return r.name; }), 5)) + ' - W-9 on file. <button class="link-btn" type="button" data-act="tab" data-tab="forms">See the forms</button></p></section>';
    }
    if (s.under.length) {
      html += '<section class="section"><h2>Close to the line</h2><ul class="list mt8">' + s.under.map(function (r) {
        return '<li><button class="item" type="button" data-act="payee" data-pid="' + r.pid + '"><span class="grow"><span class="t">' + esc(r.name) + '</span><br><span class="s">' + money(r.direct) + ' so far - another ' + money(r.v.short) + ' this year and a form is due</span></span></button></li>';
      }).join('') + '</ul><p class="small muted mt8">Worth asking for their W-9 now, before the cheque that tips them over.</p></section>';
    }
    return html + '<section class="section"><p class="small muted">' + esc(NOT_ADVICE) + '</p></section>';
  }

  /* ---------------- payees ---------------- */

  function paidWords(r) {
    var bits = [];
    if (r.direct) bits.push(money(r.direct) + ' direct');
    if (r.card) bits.push(money(r.card) + ' by card');
    return bits.length ? bits.join(' + ') : 'Nothing paid yet';
  }
  function payeeRow(r) {
    return '<li><button class="item" type="button" data-act="payee" data-pid="' + r.pid + '"><span class="grow"><span class="t">' + esc(r.name) + '</span><br><span class="s">' + esc(C.kindOf(r.kind)[1]) + ' · ' + esc(paidWords(r)) + (r.ent !== 'unknown' ? ' · ' + esc(C.entOf(r.ent)[2]) : '') + '</span></span>' + verdictChip(r) + '</button></li>';
  }
  function payeesHtml(s) {
    var host = isHost();
    var bar = host ? '<div class="addbar"><button class="btn" type="button" data-act="paste">Paste a list</button><button class="btn ghost" type="button" data-act="add">Add one</button></div>' : '';
    if (!s.n) return '<p class="empty">Nobody on the list yet.' + (host ? ' Paste a list of who you paid, or add them one at a time.' : '') + '</p>' + bar;
    return '<section class="section first"><div class="section-title"><h2>Everyone you paid</h2></div>' +
      '<p class="small muted">' + plural(s.n, 'payee') + ' · ' + money(s.paid) + ' paid · ' + plural(s.forms.length, 'form') + ' · ' + s.none.length + ' with no form. Tap anyone for the reason.</p>' +
      '<ul class="list mt8">' + s.rows.map(payeeRow).join('') + '</ul>' + bar +
      (host ? '<p class="small muted mt16">Paste the year again in January: amounts are replaced, never added twice, and anyone new is added.</p>' : '') + '</section>';
  }
  function saidHtml(r) {
    var d = r.said; if (!d) return '';
    var bits = [];
    if (d.ent) bits.push('<p><b>Business type:</b> ' + esc(C.entOf(d.ent)[1]) + '</p>');
    bits.push('<p><b>W-9:</b> ' + (d.sent ? 'sent' + (d.how ? ' - ' + esc(C.optOf(C.HOWS, d.how)[1].toLowerCase()) : '') : 'not sent yet') + '</p>');
    if (d.match) bits.push('<p><b>The amount:</b> ' + (d.match === 'yes' ? 'matches their records' : 'does NOT match their records') + '</p>');
    if (d.note) bits.push('<p>“' + esc(d.note) + '”</p>');
    return '<h3>What they said, from their link</h3><div class="said">' + bits.join('') + '</div><p class="small muted mt8">Their word, not a W-9. Check the business type against the form when it arrives.</p>';
  }
  function payeeSheet(pid) {
    var s = st(), r = s.rows.filter(function (x) { return x.pid === pid; })[0]; if (!r) return;
    var host = isHost(), v = r.v;
    var what = v.is === 'form' ? '1099-' + v.form + ' · ' + money(v.amount) : v.is === 'pending' ? 'Likely a 1099-' + v.form + ' · ' + money(v.amount) : v.is === 'under' ? 'No form yet' : v.is === 'ask' ? 'Ask your accountant' : 'No form';
    var html = '<h2>' + esc(r.name) + '</h2><div class="card now inner"><p class="what">' + esc(what) + '</p><p class="how">' + esc(v.why) + '</p>' +
      (v.form ? '<p class="small muted mt8 mb0">Box ' + v.box + ', ' + esc(v.boxName.toLowerCase()) + '. Due to them ' + esc(C.dayWords(r.due, true)) + '.</p>' : '') + '</div>' +
      '<p class="small muted mt8">' + esc(C.kindOf(r.kind)[1]) + ' · ' + esc(paidWords(r)) + ' · ' + esc(C.entOf(r.ent)[1]) + (r.entFrom === 'them' ? ' (their word)' : '') + (r.note ? ' · ' + esc(r.note) : '') + '</p>';
    if (v.w9) {
      html += '<h3>Their W-9</h3><div class="chips">' + stepChip(r) + '</div>' + (r.step === 'asked' || r.step === 'ask' || r.step === 'sent' ? '<p class="small muted mt8">' + esc(waitWords(r)) + '.</p>' : '');
      if (host) {
        html += '<div class="btn-row mt8">' +
          (r.w9 !== 'have' ? '<button class="btn small" type="button" data-act="gotit" data-pid="' + pid + '">I have their W-9</button><button class="btn small ghost" type="button" data-act="copyask" data-pid="' + pid + '">Copy the ask</button><button class="btn small ghost" type="button" data-act="copypay" data-pid="' + pid + '">Just their link</button>'
            : '<button class="btn small ghost" type="button" data-act="unw9" data-pid="' + pid + '">I don’t have it after all</button>') + '</div>';
      }
      if (role() !== 'payee') html += '<div class="btn-row mt8"><button class="btn small ghost" type="button" data-act="filed" data-pid="' + pid + '" data-on="' + (r.filed ? '0' : '1') + '">' + (r.filed ? 'Not filed after all' : 'Mark the form filed') + '</button></div>';
    } else if (host && (v.is === 'under' || v.is === 'ask')) {
      html += '<div class="btn-row mt16"><button class="btn small ghost" type="button" data-act="copyask" data-pid="' + pid + '">Copy the ask for a W-9</button></div>';
    }
    html += saidHtml(r);
    if (host) html += '<h3>Change</h3><div class="btn-row"><button class="btn small ghost" type="button" data-act="edit" data-pid="' + pid + '">Edit</button><button class="btn small ghost" type="button" data-act="rekey" data-pid="' + pid + '">Replace their link</button><button class="btn small danger" type="button" data-act="remove" data-pid="' + pid + '">Take off the list</button></div>';
    sheet(html + '<div id="formErr"></div>');
  }
  function moneyField(name, label, c) {
    return '<label class="field moneyin"><span>' + esc(label) + '</span><input class="input num" name="' + name + '" inputmode="decimal" autocomplete="off" value="' + (c ? esc(money(c, c % 100 !== 0).replace('$', '')) : '') + '" placeholder="0"></label>';
  }
  function selectHtml(name, label, opts, cur, hint) {
    return '<label class="field"><span>' + esc(label) + '</span><select class="input" name="' + name + '">' + opts.map(function (o) { return '<option value="' + esc(o[0]) + '"' + (o[0] === cur ? ' selected' : '') + '>' + esc(o[1]) + '</option>'; }).join('') + '</select></label>' + (hint ? '<p class="small muted hint">' + esc(hint) + '</p>' : '');
  }
  function readMoney(input, label) {
    var raw = input.value.trim();
    if (!raw) return 0;
    var c = C.parseMoney(raw);
    if (c === null || c < 0 || !C.isCents(c)) throw C.fail(400, label + ': type an amount, like 4200 or 4,200.50.');
    return c;
  }
  function editSheet(pid) {
    var p = pid ? state.g.payees[pid] : { name: '', kind: 'services', ent: 'unknown', direct: 0, card: 0, note: '' };
    if (!p) return;
    sheet('<h2>' + (pid ? 'Edit' : 'Add a payee') + '</h2><form id="pForm" novalidate>' +
      '<label class="field"><span>Their name, as you know them</span><input class="input" name="name" maxlength="' + C.LIMITS.payee + '" value="' + esc(p.name) + '" placeholder="Dana Ortiz Plumbing" autocomplete="off" required></label>' +
      selectHtml('kind', 'What you paid them for', C.KINDS, p.kind) +
      '<div class="two">' + moneyField('direct', 'By cash, cheque or transfer', p.direct) + moneyField('card', 'By card or payment app', p.card) + '</div>' +
      '<p class="small muted hint">For the whole of ' + state.g.year + '. Zelle and bank transfers count as direct; a credit or debit card, PayPal or Venmo for business do not - the processor reports those.</p>' +
      selectHtml('ent', 'What kind of business they are', C.ENTS, p.ent, 'It is line 3 of their W-9. Leave it at “Don’t know yet” until you have the form.') +
      '<label class="field"><span>A note (optional)</span><input class="input" name="note" maxlength="' + C.LIMITS.note + '" value="' + esc(p.note) + '" autocomplete="off"></label>' +
      '<p class="caution">Never a tax number, an address or a bank detail - Payee has no place for one.</p>' +
      '<div id="formErr"></div><button class="btn block" type="submit">' + (pid ? 'Save' : 'Add') + '</button></form>', function (root) {
      onSubmit(root, 'pForm', function (f) {
        var a;
        try { a = { t: pid ? 'edit' : 'add', name: f.name.value, kind: f.kind.value, ent: f.ent.value, direct: readMoney(f.direct, 'Paid directly'), card: readMoney(f.card, 'Paid by card'), note: f.note.value }; } catch (er) { showError(er, $('#formErr')); return; }
        if (pid) a.pid = pid;
        run(a, pid ? 'Saved.' : 'Added.');
      });
    });
  }
  var pasted = null;
  function pasteSheet() {
    pasted = null;
    sheet('<h2>Paste a list</h2><p class="muted">One line a payment or one line a payee: a name and an amount, in any order. Dates, cheque numbers and a column saying how it was paid are fine - “Visa”, “card” or “PayPal” on a line counts it as paid by card.</p>' +
      '<form id="pasteForm" novalidate><label class="field"><span>Your list</span><textarea class="input" name="text" maxlength="' + C.LIMITS.paste + '" placeholder="Dana Ortiz Plumbing, 4,200.00, check&#10;Bright Window Cleaning, 450.00, Visa"></textarea></label>' +
      '<p class="caution">Take out any column of tax numbers or bank accounts first. A list with one in it is refused whole.</p>' +
      '<div id="formErr"></div><div id="pasteOut"></div><button class="btn block" type="submit">Read it</button></form>', function (root) {
      onSubmit(root, 'pasteForm', function (f) {
        if (pasted) { run({ t: 'import', rows: pasted.rows.map(function (r) { return { name: r.name, direct: r.direct, card: r.card, kind: r.kind }; }) }, '', function (r) { var m = plural(r.added || 0, 'payee') + ' added' + (r.changed ? ', ' + plural(r.changed, 'amount') + ' updated' : '') + '.'; toast(m, 4500); say(m); if (state.view !== 'payees' && !state.demo) go('payees'); else if (state.demo) { state.view = 'payees'; draw(); } }); return; }
        var out;
        try { out = C.parseLines(f.text.value); } catch (er) { showError(er, $('#formErr')); return; }
        $('#formErr').innerHTML = '';
        if (!out.rows.length) { showError(new Error('No line there has both a name and an amount.'), $('#formErr')); return; }
        if (out.rows.length > C.LIMITS.payees) { showError(new Error('That is ' + out.rows.length + ' payees - a book holds ' + C.LIMITS.payees + '.'), $('#formErr')); return; }
        pasted = out;
        // Someone already on the list has their amounts replaced: say so, with what was there.
        var have = {}, repl = 0;
        Object.keys(state.g.payees).forEach(function (id) { have[C.payeeKey(state.g.payees[id].name)] = state.g.payees[id]; });
        out.rows.forEach(function (r) { var old = have[C.payeeKey(r.name)]; r.was = old && (old.direct !== r.direct || old.card !== r.card) ? old : null; if (r.was) repl++; });
        $('#pasteOut').innerHTML = (repl ? '<p class="caution">' + plural(repl, 'payee') + ' already on your list: ' + (repl === 1 ? 'their amount is' : 'their amounts are') + ' replaced by these totals, not added to. Paste the whole year, not one month.</p>' : '') + '<h3>' + plural(out.rows.length, 'payee') + ' read' + (out.skipped ? ' · ' + plural(out.skipped, 'line') + ' skipped (no name or no amount)' : '') + (out.zero ? ' · ' + out.zero + ' that came to nothing left out' : '') + '</h3><ul class="list preview">' + out.rows.map(function (r) {
          return '<li><div class="item"><span class="grow"><span class="t">' + esc(r.name) + '</span><br><span class="s">' + plural(r.lines, 'line') + (r.kind !== 'services' ? ' · ' + esc(C.kindOf(r.kind)[1].toLowerCase()) : '') + (r.card ? ' · ' + money(r.card) + ' by card' : '') + (r.was ? ' · replaces ' + money(r.was.direct) + (r.was.card ? ' + ' + money(r.was.card) + ' by card' : '') : '') + '</span></span><span class="amt">' + money(r.direct) + '</span></div></li>';
        }).join('') + '</ul>';
        f.text.readOnly = true;
        $('button[type=submit]', f).textContent = 'Add ' + (out.rows.length === 1 ? 'this one' : 'these ' + out.rows.length);
        say(plural(out.rows.length, 'payee') + ' read. Check them, then add.');
      });
    });
  }

  /* ---------------- forms ---------------- */

  function formRow(r) {
    var can = role() !== 'payee';
    return '<li class="row"><div class="item"><button class="tick" type="button" data-act="filed" data-pid="' + r.pid + '" data-on="' + (r.filed ? '0' : '1') + '" aria-pressed="' + Boolean(r.filed) + '" aria-label="' + esc(r.name) + ': ' + (r.filed ? 'filed - tap to undo' : 'mark as filed') + '"' + (can ? '' : ' disabled') + '>' + ROUND + '</button>' +
      '<button class="rowbtn" type="button" data-act="payee" data-pid="' + r.pid + '"><span class="grow"><span class="t">' + esc(r.name) + '</span><br><span class="s">Box ' + r.v.box + ' · ' + esc(r.v.boxName) + (r.v.is === 'pending' ? ' · business type not confirmed' : '') + '</span><span class="chips noprint">' + stepChip(r) + '</span></span><span class="amt">' + money(r.v.amount, true) + '</span></button></div></li>';
  }
  function formsHtml(s) {
    if (!s.n) return '<p class="empty">Nothing here yet - add who you paid on the Payees tab.</p>';
    var html = '';
    if (!s.forms.length) html += '<section class="section first"><h2>No forms to file</h2><p class="muted">Nobody on the list needs a 1099 for ' + s.year + ' from what you have typed.</p></section>';
    [['NEC', s.nec, 'To each payee and to the IRS by ' + C.dayWords(s.dl.nec, true) + '.'], ['MISC', s.misc, 'To each payee by ' + C.dayWords(s.dl.miscPayee, true) + '. To the IRS by ' + C.dayWords(s.dl.miscPaper, true) + ' on paper, or ' + C.dayWords(s.dl.miscEfile, true) + ' e-filed.']].forEach(function (f, i) {
      if (!f[1].length) return;
      var total = f[1].reduce(function (t, r) { return t + r.v.amount; }, 0);
      html += '<section class="section' + (html ? '' : ' first') + '"><div class="section-title"><h2>1099-' + f[0] + '</h2><span class="tag num">' + f[1].length + ' · ' + money(total, true) + '</span></div><p class="small muted">' + esc(f[2]) + '</p><ul class="list mt8">' + f[1].map(formRow).join('') + '</ul></section>';
    });
    if (s.efile) html += '<p class="caution mt16">' + s.forms.length + ' forms: a business filing ' + C.EFILE_AT + ' or more information returns in a year (W-2s count too) has to e-file them.</p>';
    var rest = s.rows.filter(function (r) { return !r.v.w9; });
    if (rest.length) {
      html += '<section class="section"><h2>No form</h2><ul class="list mt8">' + rest.map(function (r) {
        return '<li><button class="item" type="button" data-act="payee" data-pid="' + r.pid + '"><span class="grow"><span class="t">' + esc(r.name) + '</span><br><span class="s">' + esc(r.v.why) + '</span></span></button></li>';
      }).join('') + '</ul></section>';
    }
    html += '<div class="addbar"><button class="btn" type="button" data-act="csv">Download the spreadsheet</button><button class="btn ghost" type="button" data-act="copysummary">Copy a summary</button><button class="btn ghost" type="button" data-act="print">Print</button></div>' +
      '<p class="small muted mt16">Payee does not file anything: these are the forms, boxes and amounts to give your accountant or type into the IRS’s own filing site. The payee’s tax number comes from their W-9 - it is never in Payee. ' + esc(NOT_ADVICE) + '</p>';
    return html;
  }

  /* ---------------- more ---------------- */

  function shareLink() { return state.demo ? HERE + '#try' : C.readLink(HERE, state.g.id, state.g.share); }
  function payLinkOf(pid) { return state.demo ? HERE + '#try' : C.payLink(HERE, state.g.id, pid, state.g.payees[pid].k); }
  function rulesHtml(y) {
    var th = money(C.YEARS[y]);
    return '<ul class="rules">' +
      '<li><b>' + th + ' or more in ' + y + ', for services</b>To an individual, a sole proprietor, a partnership or an LLC taxed as one: a 1099-NEC, box 1.</li>' +
      '<li><b>Rent, prizes, medical payments</b>The same ' + th + ' line, on a 1099-MISC: box 1 for rent, box 3 for prizes and awards, box 6 for medical and health care.</li>' +
      '<li><b>Corporations get none</b>C or S, or an LLC taxed as one - except a lawyer (always) and medical payments (always).</li>' +
      '<li><b>Paid by card: not yours to report</b>Credit and debit cards, PayPal and the like are reported by the processor on a 1099-K. Cash, cheques, Zelle and bank transfers are yours.</li>' +
      '<li><b>Goods and wages: never</b>Stock and materials are not reported; an employee gets a W-2.</li>' +
      '<li><b>No W-9, no tax number</b>Then the rule is to hold back ' + C.BACKUP_RATE + '% of what you pay them until you have one.</li></ul>';
  }
  function moreHtml(s) {
    var g = state.g, host = isHost();
    return (host ? '<section class="section first"><div class="section-title"><h2>Your accountant’s link</h2></div>' +
      '<p class="muted">One read-only link to the whole book: every payee, form, box and amount. They can tick a form off as filed and change nothing else. No payee’s own link is in it.</p>' +
      '<div class="btn-row"><button class="btn" type="button" data-act="copyread">Copy the link</button><button class="btn ghost" type="button" data-act="shareread">Share</button><button class="btn ghost" type="button" data-act="csv">Download the spreadsheet</button></div>' +
      '<p class="quietline small muted">Nothing is sent to anyone - you send every link yourself. <button class="link-btn" type="button" data-act="relink">Replace the link</button></p></section>'
      : '<section class="section first"><h2>A shared book</h2><p class="muted">' + esc(g.host.name) + ' keeps this book and sent you its read-only link. Tick a form off on the Forms tab once it is filed.</p><div class="btn-row"><button class="btn ghost" type="button" data-act="csv">Download the spreadsheet</button></div></section>') +
      '<section class="section"><div class="section-title"><h2>Details</h2>' + (host ? '<button class="btn small ghost" type="button" data-act="details">Edit</button>' : '') + '</div><ul class="list">' +
      '<li><div class="item"><span class="grow"><span class="s">Payments made in</span><br>' + g.year + ' - a form is due from ' + money(s.threshold) + '</span></div></li>' +
      '<li><div class="item"><span class="grow"><span class="s">1099-NEC due</span><br>' + esc(C.dayWords(s.dl.nec, true)) + '</span></div></li>' +
      '<li><div class="item"><span class="grow"><span class="s">Kept by</span><br>' + esc(g.host.name) + (host ? ' - on this phone' + (signedIn() ? ' and your account' : '') : '') + '</span></div></li></ul>' +
      (!host || signedIn() || state.demo ? '' : '<p class="muted">Only this phone can change it. <button class="link-btn" type="button" data-act="account">Sign in (free)</button> to open it on your other phone too.</p>') + '</section>' +
      '<section class="section"><h2>How Payee decides</h2>' + rulesHtml(g.year) + '</section>' +
      (host ? '<section class="section"><h2>Finished with it?</h2><div class="btn-row mt8"><button class="btn danger" type="button" data-act="delete">Delete this book</button></div></section>' : '') +
      '<section class="section"><p class="small muted">' + esc(PRIVACY) + ' ' + esc(NOT_ADVICE) + ' A book nobody touches for ' + C.LIMITS.keepDays + ' days deletes itself.</p></section>';
  }
  function detailsSheet() {
    var g = state.g;
    sheet('<h2>Details</h2><form id="dForm" novalidate><label class="field"><span>Your first name</span><input class="input" name="name" maxlength="' + C.LIMITS.name + '" value="' + esc(g.host.name) + '" autocomplete="given-name" required></label>' +
      '<label class="field"><span>The business’s name</span><input class="input" name="title" maxlength="' + C.LIMITS.title + '" value="' + esc(g.title) + '" autocomplete="off"></label>' +
      segHtml('year', yearOpts(), g.year, 'Payments made in') + '<p class="small muted hint" id="yearLine" role="status"></p>' +
      '<div id="formErr"></div><button class="btn block" type="submit">Save</button></form>', function (root) {
      var f = onSubmit(root, 'dForm', function (form) { run({ t: 'details', name: form.name.value, title: form.title.value, year: Number(form.year.value) }, 'Saved.'); });
      wireYear(f);
    });
  }

  /* ---------------- a payee's own page ---------------- */

  function mineHtml() {
    var g = state.g, p = g.p, d = p.said || { ent: '', sent: false, how: '', match: '', note: '' };
    var dl = C.deadlines(g.year), have = p.w9 === 'have';
    var html = ribbon() + '<div class="g-head"><h1>' + esc(g.title) + (have ? ' has your W-9' : ' needs your W-9') + '</h1><p class="sub">' + esc(g.host.name) + ' sent you this link, ' + esc(p.name) + '. It is for you alone.</p></div>';
    html += '<section class="card now" aria-label="What their books say"><p class="k">Their books say they paid you</p><p class="count">' + money(p.direct) + '</p>' +
      '<p class="how">in ' + g.year + ', by cash, cheque or bank transfer' + (p.kind === 'services' ? ', for your work' : p.kind === 'rent' ? ', in rent' : p.kind === 'legal' ? ', in legal fees' : '') + '. ' +
      (p.expect ? 'Expect a <b>1099-' + p.expect + '</b> from them by ' + esc(C.dayWords(p.expect === 'NEC' ? dl.nec : dl.miscPayee, true)) + '.' : 'From what they have, no 1099 is coming - but they would still like your W-9 on file.') + '</p>' +
      '<p class="small muted mt8 mb0">Anything they paid you by card is not in this figure: the card company reports that.</p></section>';
    if (have) html += '<p class="card warn mt16">' + esc(g.host.name) + ' has ticked your W-9 as received. Nothing more is needed - you can still tell them if the amount looks wrong.</p>';
    html += '<form id="mineForm" class="mt24" novalidate>' +
      segHtml('match', [['yes', 'Matches my records'], ['no', 'Doesn’t match']], d.match, 'Does ' + money(p.direct) + ' match what you have?') +
      selectHtml('ent', 'What kind of business are you? (line 3 of the W-9)', [['', 'Pick one']].concat(C.ENTS.slice(1)), d.ent) +
      (have ? '' : '<label class="check"><input type="checkbox" name="sent"' + (d.sent ? ' checked' : '') + '><span>I have sent ' + esc(g.host.name) + ' my W-9</span></label>' +
        segHtml('how', C.HOWS, d.how || 'email', 'How you sent it')) +
      '<label class="field mt16"><span>A note for ' + esc(g.host.name) + ' (optional)</span><input class="input" name="note" maxlength="' + C.LIMITS.note + '" value="' + esc(d.note) + '" autocomplete="off" placeholder="I have $3,400 - check the March invoice"></label>' +
      '<p class="caution">' + esc(NO_TIN_HERE) + '</p>' +
      '<div id="formErr"></div><button class="btn block" type="submit">' + (p.said ? 'Save my answers' : 'Send my answers') + '</button></form>' +
      (state.saved ? '<p class="big mt24" role="status">Thanks - ' + esc(g.host.name) + ' can see that now.</p>' : '') +
      '<section class="section"><h2>The W-9 itself</h2><p class="muted">A one-page IRS form with your name, business type and tax number. Get the blank form at <a href="https://www.irs.gov/FormW9" target="_blank" rel="noopener noreferrer">irs.gov/FormW9</a>, fill it in, and send it to ' + esc(g.host.name) + ' the way they asked - not through this page.</p></section>' +
      '<section class="section"><p class="small muted">This page shows you one row of ' + esc(g.title) + '’s book - yours - and nothing about anyone else. It keeps your answers above and never asks for a tax number, an address or a bank detail. ' + esc(NOT_ADVICE) + '</p></section>';
    return html;
  }
  function wireMine() {
    var f = $('#mineForm'); if (!f) return;
    f.addEventListener('submit', function (e) {
      e.preventDefault();
      var err = $('#formErr', f), why = C.refuse(f.note.value);
      if (why) { showError(new Error(why), err); return; }
      var sent = f.sent ? f.sent.checked : Boolean(state.g.p.said && state.g.p.said.sent);
      var a = { t: 'answer', ent: f.ent.value, sent: sent, how: f.how ? f.how.value : (state.g.p.said ? state.g.p.said.how : ''), match: f.match.value, note: f.note.value };
      var p;
      try { p = send(a); } catch (er) { showError(er, err); return; }
      p.then(function () { state.saved = true; state.stale = false; redraw(); toast('Saved - ' + state.g.host.name + ' can see that now.', 4500); say('Saved. ' + state.g.host.name + ' can see that now.'); }).catch(function (er) { showError(er, err); });
    });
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
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !$('#sheet').hidden) closeSheet(); });
  /** Run a change from a sheet: close it and redraw when it lands, say why
   *  inside the sheet when it does not. */
  function run(action, okMsg, then) {
    var p;
    try { p = send(action); } catch (err) { showError(err, $('#formErr')); return; }
    p.then(function (r) { closeSheet(); redraw(); if (then) then(r); if (okMsg) { toast(okMsg); say(okMsg); } })
      .catch(function (err) { showError(err, $('#formErr')); if (err && err.status === 409) reread(); });
  }
  function quick(action, okMsg, then) {
    var p;
    try { p = send(action); } catch (err) { redraw(); showError(err); return; }
    p.then(function (r) { closeSheet(true); redraw(); if (then) then(r); if (okMsg) { toast(okMsg); say(okMsg); } }).catch(function (err) { redraw(); showError(err); if (err && err.status === 409) reread(); });
  }
  function onSubmit(root, id, fn) { var f = $('#' + id, root); f.addEventListener('submit', function (e) { e.preventDefault(); fn(f); }); return f; }

  /* ---------------- sharing ---------------- */

  function copy(text, ok) {
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(function () { toast(ok, 4500); }, function () { toast('Could not copy - select it and copy by hand.', 5000); });
    else toast('Could not copy - select it and copy by hand.', 5000);
  }
  function shareOut(text) {
    if (navigator.share) navigator.share({ text: text }).catch(function () { /* closed */ });
    else copy(text, 'Copied.');
  }
  /** The spreadsheet, made on this phone and handed to it as a file. */
  function download(name, text) {
    var a = document.createElement('a'), url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
    a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
  }

  /* ---------------- the example ---------------- */

  function startDemo(as) {
    clearTimeout(pollTimer);
    state.demo = { doc: D.build(), role: as || 'host' }; state.link = null; state.tick = 0; state.offline = false; state.saved = false;
    demoView();
    state.view = state.g.role === 'payee' ? 'mine' : 'today';
    history.replaceState(null, '', BASE + '#try');
    draw(); scrollTo(0, 0);
  }
  /** The same example from another side - what was tapped so far stays. */
  function demoAs(as) {
    state.demo.role = as; state.saved = false;
    closeSheet(true); demoView();
    state.view = as === 'payee' ? 'mine' : (TABS.indexOf(state.view) >= 0 ? state.view : 'today');
    draw(); scrollTo(0, 0);
  }

  /* ---------------- the account (only for your own second phone) ---------------- */

  function loadMe() {
    return api('GET', 'api/me').then(function (me) { state.me = me; drawTop(); return me; })
      .catch(function () { state.me = { signedIn: false }; drawTop(); return state.me; });
  }
  function drawTop() { $('#acct').textContent = signedIn() ? 'Account' : 'Sign in'; }
  /** Signed in: keep the books this phone started on the account, and
   *  bring the account's to this phone. */
  function syncMine() {
    if (!signedIn() || !state.me.keep) return Promise.resolve();
    var chain = Promise.resolve();
    state.list.forEach(function (g) { chain = chain.then(function () { return api('POST', 'api/h/' + encodeURIComponent(g.id) + '/keep').catch(function () { /* gone, or not ours */ }); }); });
    return chain.then(function () { return api('GET', 'api/mine'); }).then(function (r) {
      var have = {}; state.list.forEach(function (g) { have[g.id] = 1; });
      (r.list || []).forEach(function (g) { if (!have[g.id]) state.list.push(g); });
      real.putList(state.list); state.list = real.getList();
      if (state.view === 'home') keepPlace(draw);
    }).catch(function () { /* the phone's own list of books stands */ });
  }
  var FREE_LINE = 'Payee is free with no account, and the people you pay never need one. A free account does one thing: the books you start open on your other phone. One account works across every app on this site.';
  function openAccount() {
    var mode = 'register';
    function draw2(root) {
      $('.body', root).innerHTML =
        '<h2>' + (mode === 'register' ? 'Create a free account' : 'Welcome back') + '</h2><p class="muted">' + esc(FREE_LINE) + '</p>' +
        '<form id="authForm"><label class="field"><span>Your email (for your account only - never shown to anyone)</span><input class="input" name="email" type="email" autocomplete="email" required></label>' +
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
    sheet('<h2>Account</h2><p class="small muted">' + esc(state.me.email) + '</p><p class="small">The books you start are filed on this account, so they open on your other phone when you sign in there. Nobody else ever sees this address.</p>' +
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
  /** Copy the message for one payee, and note that they were asked. */
  function askTap(pid) {
    var g = state.g, p = g.payees[pid]; if (!p) return;
    copy(C.askText(g, p, payLinkOf(pid)), 'Copied - paste it into a text or an email to ' + p.name.split(' ')[0] + '.');
    if (p.w9 !== 'have') quick({ t: 'ask', pid: pid }, '');
  }
  function filedTap(el) {
    var pid = el.dataset.pid, on = el.dataset.on === '1';
    quick({ t: 'filed', pid: pid, on: on }, '', function () {
      var msg = on ? 'Ticked off as filed.' : 'Not filed after all.';
      say(msg);
      // The last one: the Today tab says so, and the tick lands.
      if (on && st().done) { state.view = 'today'; if (!state.demo) history.replaceState(null, '', BASE + '#today'); state.just = true; draw(); scrollTo(0, 0); return; }
      toast(msg);
      var again = $('.tick[data-pid="' + pid + '"]'); if (again) try { again.focus({ preventScroll: true }); } catch (e) { /* ignore */ }
    });
  }
  document.addEventListener('click', function (e) {
    var el = e.target.closest('[data-act]'); if (!el) return;
    var a = el.dataset.act, id = el.dataset.id, g = state.g, pid = el.dataset.pid;
    if (a === 'home') { e.preventDefault(); closeSheet(true); go('home'); }
    else if (a === 'tab') {
      if (g) {
        closeSheet(true);
        if (state.demo) { state.view = el.dataset.tab; draw(); scrollTo(0, 0); } else go(el.dataset.tab);
      }
    }
    else if (a === 'closesheet') closeSheet();
    else if (a === 'account') { if (signedIn()) openAccountSheet(); else openAccount(); }
    else if (a === 'new') go('new');
    else if (a === 'demo') startDemo();
    else if (a === 'demoas') demoAs(el.dataset.role);
    else if (a === 'open') enter(id);
    else if (a === 'openlink') { var m = state.join[Number(el.dataset.n)]; if (m) enterLink(m); }
    else if (a === 'seg') { pressIn(el); $('input[type=hidden]', el.closest('.field')).value = el.dataset.v; }
    else if (a === 'payee') payeeSheet(pid);
    else if (a === 'add') editSheet('');
    else if (a === 'edit') editSheet(pid);
    else if (a === 'paste') pasteSheet();
    else if (a === 'copyask') askTap(pid);
    else if (a === 'copypay') copy(payLinkOf(pid), 'Their link is copied.');
    else if (a === 'gotit') quick({ t: 'w9', pid: pid, to: 'have' }, 'W-9 on file - their form is ready to file.');
    else if (a === 'unw9') quick({ t: 'w9', pid: pid, to: '' }, 'Back to not asked.');
    else if (a === 'filed') filedTap(el);
    else if (a === 'rekey') { if (state.demo) toast(DEMO_OFF); else if (confirm('Replace their link? The one you sent them stops working at once.')) quick({ t: 'rekey', pid: pid }, 'New link made - send it to them again.'); }
    else if (a === 'remove') { if (confirm('Take ' + g.payees[pid].name + ' off the list? Their link stops working.')) run({ t: 'remove', pid: pid }, 'Taken off.'); }
    else if (a === 'details') detailsSheet();
    else if (a === 'copyread') { if (state.demo) toast(DEMO_OFF); else copy(shareLink(), 'Link copied - send it to your accountant.'); }
    else if (a === 'shareread') { if (state.demo) toast(DEMO_OFF); else shareOut(g.title + ' - 1099s for ' + g.year + ' (read-only):\n' + shareLink()); }
    else if (a === 'relink') { if (state.demo) toast(DEMO_OFF); else if (confirm('Replace the link? The old one stops working at once.')) quick({ t: 'relink' }, 'New link made - send it again.'); }
    else if (a === 'csv') download('1099s-' + g.year + '.csv', C.csv(g, today()));
    else if (a === 'copysummary') copy(C.summaryText(g, today()), 'Summary copied.');
    else if (a === 'print') { closeSheet(true); window.print(); }
    else if (a === 'delete') {
      if (state.demo) { toast(DEMO_OFF); return; }
      if (confirm('Delete this book for good? Every link stops working.')) api('DELETE', 'api/h/' + encodeURIComponent(g.id)).then(function () { forgetLocal(g.id); state.g = null; go('home'); toast('Deleted.'); }).catch(function (er) { showError(er); });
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
  if (C.parseLink(h0) || h0 === 'try' || h0 === 'new') route();
  else if (state.prefs.cur && h0 !== 'home') enter(state.prefs.cur, TABS.indexOf(h0) >= 0 ? h0 : state.prefs.tab);
  else if (!state.list.length && state.join.length && h0 !== 'home') enterLink(state.join[0], TABS.indexOf(h0) >= 0 ? h0 : '');
  else route();
})();
