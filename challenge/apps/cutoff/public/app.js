/* Cutoff - the page. The last day to order and still have it in time,
 * for every way a shop gets an order to someone.
 *
 * Every rule is CutoffCore's (cutoff-core.js): the page draws what the
 * server sent this phone and asks the server to change it. The example
 * ("See one") runs the SAME rules on a made-up shop held in memory -
 * nothing in it is sent anywhere.
 *
 * Views: home, new, and inside a plan four tabs:
 *   dates    the countdown, every option's last moment, "if ordered now"
 *   options  the ways an order gets to someone: add, change, switch off
 *   share    publish, the customers' link, words to paste, a sign to print
 *   more     the details, closed days, how it is worked out, deleting
 * A customer who opens a shop's link gets one page (`shop`) and no tabs;
 * the owner can see the same page (`preview`).
 *
 * Every URL is relative to BASE (the lab mounts the app under /cutoff/).
 * No inline script, no handler attribute, no style attribute: one click
 * listener reads data-act. A change needs a signal - changes are not saved
 * up for later, and the page says so.
 */
(function () {
  'use strict';

  var C = window.CutoffCore;
  var D = window.CutoffDemo;
  var S = window.CutoffStore;
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  var BASE = new URL('.', document.baseURI).pathname;
  var HERE = location.origin + BASE;
  var esc = C.esc, plural = C.plural;
  var POLL_MS = 30000, TICK_MS = 15000;
  var TABS = S.TABS;
  var OFFLINE = 'A change needs a signal - changes are not saved up for later.';
  var DEMO_OFF = 'In the example that is switched off.';
  var PRIVACY = 'Cutoff keeps a shop’s name, its dates and its options, and your first name. It never asks for a customer, an order, an email or a phone number.';
  var ESTIMATE = 'These dates are the shop’s own estimate, worked out from how long its carrier usually takes. They are not a guarantee from the carrier - in December, order early.';
  var OWN_NUMBERS = 'The carrier days are your numbers, not a carrier’s promise: check your carrier’s own holiday page, and keep a day to spare.';

  var real = S.local();
  var state = {
    me: null, view: 'home', g: null, demo: null, link: null,
    list: real.getList(), join: real.getJoin(), prefs: real.getPrefs(),
    offline: false, stale: false, just: false, opening: '', stamp: '',
  };

  /* ---------------- plumbing ---------------- */

  function api(method, path, body) {
    if (!body && method === 'POST') body = {};
    return fetch(BASE + path, {
      method: method, credentials: 'same-origin', headers: body ? { 'Content-Type': 'application/json' } : {},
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
  /** The example stands on its own morning, and its clock still runs. */
  function nowMs() { return state.demo ? D.NOW + (Date.now() - state.demo.at) : Date.now(); }
  /** Today on this phone's own calendar. */
  function today() {
    var d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
  /** This phone's own time zone, if the rules know it. */
  function myZone() {
    var z = '';
    try { z = Intl.DateTimeFormat().resolvedOptions().timeZone; } catch (e) { z = ''; }
    return C.isZone(z) ? z : '';
  }
  function st() { return C.state(state.g, nowMs()); }
  function remember(g) {
    if (g.role === 'host') {
      state.list = [{ id: g.id, title: g.title }].concat(state.list.filter(function (x) { return x.id !== g.id; }));
      real.putList(state.list); state.list = real.getList();
      state.prefs.cur = g.id; savePrefs();
    } else {
      state.join = [{ id: g.id, title: g.title }].concat(state.join.filter(function (x) { return x.id !== g.id; }));
      real.putJoin(state.join); state.join = real.getJoin();
    }
    real.putLast(g, Date.now());
  }
  function forgetLocal(id, guest) {
    if (guest) { state.join = state.join.filter(function (x) { return x.id !== id; }); real.putJoin(state.join); }
    else {
      state.list = state.list.filter(function (x) { return x.id !== id; }); real.putList(state.list);
      if (state.prefs.cur === id) { state.prefs.cur = ''; savePrefs(); }
    }
    var last = real.getLast(); if (last && last.g.id === id) real.clearLast();
  }

  /* ---------------- the plan on screen ---------------- */

  var pollTimer = null;
  function inside() { return Boolean(state.g && state.g.role === 'host' && TABS.indexOf(state.view) >= 0); }
  function onShop() { return Boolean(state.g && ((state.g.role === 'guest' && state.view === 'shop') || (state.g.role === 'host' && state.view === 'preview'))); }
  function wantPoll() { return Boolean((inside() || onShop()) && !state.demo && document.visibilityState === 'visible'); }
  function schedulePoll(ms) { clearTimeout(pollTimer); if (wantPoll()) pollTimer = setTimeout(poll, ms === undefined ? POLL_MS : ms); }
  function path() { return (state.g.role === 'host' ? 'api/h/' : 'api/c/') + encodeURIComponent(state.g.id); }
  function reread() {
    if (!state.g || state.demo) return Promise.resolve();
    var id = state.g.id;
    return api('GET', path() + '?since=' + encodeURIComponent(state.g.t)).then(function (r) {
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
      var guest = state.g.role === 'guest';
      forgetLocal(id, guest);
      state.g = null; state.link = null; closeSheet(true); go('home'); toast(guest ? 'That page isn’t up any more.' : 'That plan isn’t here any more.', 4500);
    }
  }
  function show(g, tab) {
    adopt(g);
    if (g.role === 'guest') state.view = 'shop';
    else { state.view = TABS.indexOf(tab) >= 0 ? tab : 'dates'; state.prefs.tab = state.view; savePrefs(); }
    history.replaceState(null, '', BASE + '#' + (g.role === 'guest' ? 'c=' + g.id : state.view));
    draw(); scrollTo(0, 0); schedulePoll();
  }
  function enter(id, tab) {
    state.demo = null; state.link = null;
    return api('GET', 'api/h/' + encodeURIComponent(id)).then(function (r) { state.offline = false; show(r.g, tab); }).catch(function (err) {
      if (err && err.status === 404) { forgetLocal(id); state.view = 'home'; draw(); toast('That plan isn’t here any more.', 4500); return; }
      var last = real.getLast();
      if (err instanceof TypeError && last && last.g.id === id && last.g.role === 'host') { state.offline = true; show(last.g, tab); return; }
      state.view = 'home'; draw(); showError(err);
    });
  }
  /** A shop's page, from its link. The link stays in the address bar: it
   *  is the shop's public page, and a customer may want to send it on. */
  function enterLink(link) {
    link = { id: link.id };
    state.demo = null; state.link = link; state.g = null;
    // A link opened in a tab that already has Cutoff open fires two events
    // (popstate, then hashchange): `opening` tells route() not to start
    // the same load twice.
    if (state.opening === link.id) return Promise.resolve();
    state.opening = link.id;
    return api('GET', 'api/c/' + encodeURIComponent(link.id)).then(function (r) { state.opening = ''; state.link = link; state.offline = false; show(r.g); }).catch(function (err) {
      state.opening = '';
      if (err && err.status === 404) { forgetLocal(link.id, true); state.link = null; state.view = 'home'; history.replaceState(null, '', BASE + '#home'); draw(); toast('That shop’s page isn’t up - it may not be published yet.', 6000); return; }
      var last = real.getLast();
      if (err instanceof TypeError && last && last.g.id === link.id && last.g.role === 'guest') { state.offline = true; show(last.g); return; }
      state.link = null; state.view = 'home'; draw(); showError(err);
    });
  }
  function demoView() { var d = state.demo; state.g = C.view(d.doc, d.role); }

  /** One change, through the same door the server has - or, in the
   *  example, run on the made-up shop. Resolves once state.g is the new
   *  copy. */
  function ctx() { return { now: nowMs(), role: 'host', ids: [C.newMid(dice)] }; }
  function send(action) {
    if (state.demo) {
      return new Promise(function (resolve) {
        var d = state.demo, c = C.act(d.doc, action, ctx());
        d.doc = C.patch(d.doc, c); d.doc.v = (d.doc.v || 0) + 1;
        demoView(); resolve({ g: state.g, made: c.made });
      });
    }
    // What the server would refuse for a plain reason is refused here first,
    // by the same rule, so a slip costs no round trip. The server decides.
    C.act(state.g, action, ctx());
    return api('POST', path() + '/act', { action: action }).then(function (r) { state.offline = false; adopt(r.g); return r; });
  }

  /* ---------------- routing ---------------- */

  function go(view) { history.pushState(null, '', BASE + '#' + view); route(); scrollTo(0, 0); }
  function route() {
    var h = location.hash.replace(/^#/, '');
    var link = C.parseLink(h);
    if (link) {
      if (state.g && state.g.role === 'guest' && state.g.id === link.id && !state.demo) { state.view = 'shop'; draw(); schedulePoll(); return; }
      enterLink(link); return;
    }
    if (state.opening) return;
    if (h === 'try') { if (!state.demo) startDemo(); else { state.view = state.g.role === 'guest' ? 'shop' : 'dates'; draw(); } return; }
    if (state.g && state.g.role === 'host' && (TABS.indexOf(h) >= 0 || h === 'preview')) { state.view = h; if (!state.demo && h !== 'preview') { state.prefs.tab = h; savePrefs(); } draw(); schedulePoll(); return; }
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
    main.className = 'wrap' + (state.view === 'new' || onShop() ? ' narrow' : '');
    var html, s = null;
    if (state.view === 'new') html = newHtml();
    else if (onShop()) { s = C.state(state.g.role === 'host' ? C.guestOf(state.g) : state.g, nowMs()); html = shopHtml(s); }
    else if (tabs) {
      s = st();
      html = headHtml(s) + (state.view === 'dates' ? datesHtml(s) : state.view === 'options' ? optionsHtml(s) : state.view === 'share' ? shareHtml(s) : moreHtml(s));
    } else html = homeHtml();
    main.innerHTML = html;
    state.just = false;
    state.stamp = s ? C.stamp(s) : '';
    if (state.view === 'new') wireNew();
    document.title = state.g && (tabs || onShop()) ? state.g.title + ' - Cutoff' : 'Cutoff - the last day to order, worked out';
  }
  /** The countdown: the words move on their own; anything that changes
   *  what is open redraws the page. */
  function tick() {
    if (!(inside() || onShop()) || !$('#sheet').hidden) return;
    var s = C.state(state.view === 'preview' ? C.guestOf(state.g) : state.g, nowMs());
    if (C.stamp(s) !== state.stamp) { redraw(); return; }
    var now = nowMs();
    $$('[data-cd]').forEach(function (el) { el.textContent = C.leftWords(Number(el.dataset.cd) - now); });
  }
  setInterval(tick, TICK_MS);

  function ribbon() {
    if (state.demo) {
      var r = state.demo.role;
      return '<div class="ribbon"><b>An example with a made-up shop</b> - tap anything, nothing is sent. It is Sunday, December 13, ten in the morning, and you are ' + (r === 'host' ? 'Noor, who runs Fern &amp; Finch Candles' : 'a customer who tapped the link in the shop’s profile') + '. <span class="btn-row mt8">' +
        '<button class="link-btn" type="button" data-act="demoas" data-role="' + (r === 'host' ? 'guest' : 'host') + '">See it as ' + (r === 'host' ? 'a customer' : 'Noor') + '</button> <button class="link-btn" type="button" data-act="new">Start your own</button></span></div>';
    }
    if (state.offline) return '<div class="ribbon" role="status">You look offline - this is the last copy this phone saw, still counting down. ' + (isHost() ? esc(OFFLINE) : '') + '</div>';
    return '';
  }
  function chip(kind, label, more) { return '<span class="chip ' + kind + (more || '') + '">' + esc(label) + '</span>'; }
  function headHtml(s) {
    var g = state.g;
    return ribbon() + '<div class="g-head"><h1>' + esc(g.title) + '</h1><p class="sub">' + esc(C.headWords(g, s)) + '</p></div>';
  }
  function segHtml(name, opts, cur, lbl) {
    return '<div class="field"><span id="' + name + 'Lbl">' + esc(lbl) + '</span><div class="seg" role="group" aria-labelledby="' + name + 'Lbl">' + opts.map(function (o) {
      return '<button type="button" data-act="seg" data-v="' + esc(o[0]) + '" aria-pressed="' + (String(o[0]) === String(cur)) + '">' + esc(o[1]) + '</button>';
    }).join('') + '</div><input type="hidden" name="' + name + '" value="' + esc(cur) + '"></div>';
  }
  function selectHtml(name, label, opts, cur, hint) {
    return '<label class="field"><span>' + esc(label) + '</span><select class="input" name="' + name + '">' + opts.map(function (o) { return '<option value="' + esc(o[0]) + '"' + (String(o[0]) === String(cur) ? ' selected' : '') + '>' + esc(o[1]) + '</option>'; }).join('') + '</select></label>' + (hint ? '<p class="small muted hint">' + esc(hint) + '</p>' : '');
  }
  function rowChip(r) {
    if (!r.on) return chip('s-quiet', 'Off');
    if (!r.c) return chip('s-broken', 'No day works');
    if (!r.open) return chip('s-quiet', 'Closed');
    return r.left < C.DAY ? chip('s-wait', 'Closes soon') : chip('s-met', 'Open');
  }
  /** "3 PM your time" when this phone's clock is not the shop's. */
  function yourTime(at) {
    var z = myZone(), g = state.g;
    if (!z || C.offsetAt(z, at) === C.offsetAt(g.tz, at)) return '';
    return ' (' + C.timeWords(C.localOf(at, z).min) + ' your time)';
  }
  function packWords(r) { return r.handle ? 'Packed in ' + plural(r.handle, 'day') : 'Packed the same day'; }
  function carryWords(r) { return r.kind === 'ship' ? plural(r.days, 'carrier day') + (r.sat ? ', Saturdays too' : '') : r.kind === 'local' ? 'you deliver it' : 'they collect it'; }
  function arriveWords(r, a) { return (r.kind === 'pickup' ? 'ready ' : r.kind === 'local' ? 'delivered ' : 'arrives by ') + C.dayWords(a); }

  /* ---------------- home and new ---------------- */

  function homeHtml() {
    var list = state.list.length ? '<section class="section"><h2>Your plans</h2><ul class="list mt8">' + state.list.map(function (g) {
      return '<li><button class="item" type="button" data-act="open" data-id="' + esc(g.id) + '"><span class="grow"><span class="t">' + esc(g.title) + '</span><br><span class="s">You started it</span></span><span class="tag" aria-hidden="true">Open</span></button></li>';
    }).join('') + '</ul></section>' : '';
    var join = state.join.length ? '<section class="section"><h2>Shops you looked at</h2><ul class="list mt8">' + state.join.map(function (m) {
      return '<li><button class="item" type="button" data-act="openlink" data-id="' + esc(m.id) + '"><span class="grow"><span class="t">' + esc(m.title) + '</span><br><span class="s">Their last days to order</span></span><span class="tag" aria-hidden="true">Open</span></button></li>';
    }).join('') + '</ul></section>' : '';
    return '<section class="hero"><h1>The last day to order - worked out, and counting down.</h1>' +
      '<p class="lede">Every December a small shop answers the same message fifty times: “if I order today, will it get here in time?” Cutoff works out the last moment to order for every way you get an order to someone - and gives your customers one page that counts down to it.</p>' +
      '<div class="btn-row"><button class="btn" type="button" data-act="new">Start a plan</button><button class="btn ghost" type="button" data-act="demo">See one</button></div></section>' + list + join +
      '<section class="section"><h2>How it works</h2><ol class="steps">' +
      '<li><span class="n">1</span><div><h3>Say how orders leave you</h3><p class="muted mb0">The day it has to be there, the hour you stop taking the day’s orders, the days you pack - and each option: standard post, express, your own delivery round, pickup at the counter.</p></div></li>' +
      '<li><span class="n">2</span><div><h3>Get the last moment for each</h3><p class="muted mb0">Counted backwards through packing days, carrier days, weekends and the holidays carriers take off - with the working shown, and a day to spare. “Order by Tue, Dec 15 at 2 PM.”</p></div></li>' +
      '<li><span class="n">3</span><div><h3>Post one link</h3><p class="muted mb0">Customers see what is still open and how long is left, in your time and theirs. You get the line for the top of your site, a post, a sign for the counter - and an answer to paste when someone asks.</p></div></li>' +
      '</ol></section>' +
      '<section class="section"><p class="small muted">Free, with no sign-in and no app to install. ' + esc(PRIVACY) + ' ' + esc(ESTIMATE) + ' A plan nobody touches for ' + C.LIMITS.keepDays + ' days deletes itself.</p></section>';
  }
  function presetPicks(on) {
    return '<div class="picks" role="group" aria-label="Options to start with">' + C.PRESETS.map(function (p) {
      return '<button class="gbtn" type="button" data-act="pick" data-v="' + p[0] + '" aria-pressed="' + (on.indexOf(p[0]) >= 0) + '">' + esc(p[1]) + '</button>';
    }).join('') + '</div>';
  }
  function newHtml() {
    var z = myZone() || C.DEFAULT_ZONE;
    return '<h1>Start a plan</h1><p class="lede mt8">A minute, no sign-in; this phone keeps it. Everything can be changed afterwards.</p>' +
      '<form id="newForm" class="mt24" novalidate><label class="field"><span>Your first name</span><input class="input" name="name" maxlength="' + C.LIMITS.name + '" value="' + esc(state.prefs.name) + '" autocomplete="given-name" required></label>' +
      '<label class="field"><span>The shop’s name</span><input class="input" name="title" maxlength="' + C.LIMITS.title + '" placeholder="Fern &amp; Finch Candles" autocomplete="off"></label>' +
      '<div class="two"><label class="field"><span>It has to arrive by</span><input class="input" name="target" type="date" value="' + C.defaultTarget(today()) + '" required></label>' +
      '<label class="field"><span>In time for</span><input class="input" name="occasion" maxlength="' + C.LIMITS.occasion + '" value="' + C.DEFAULT_OCCASION + '" autocomplete="off"></label></div>' +
      '<label class="field"><span>Orders in by this time go out that day</span><input class="input" name="cut" type="time" value="' + C.timeField(C.DEFAULT_CUT) + '" required></label>' +
      '<p class="small muted hint">On your clock (' + esc(z.replace(/_/g, ' ')) + '), Monday to Friday. Both can be changed under More.</p>' +
      '<div class="field"><span>How orders get to people</span>' + presetPicks(['standard', 'express']) + '</div>' +
      '<p class="small muted hint">Starting points - you set the real packing and carrier days for each next.</p>' +
      '<div id="formErr"></div><button class="btn block" type="submit">Start the plan</button></form>' +
      '<p class="small muted mt16">' + esc(PRIVACY) + '</p>';
  }
  function picked(root) { return $$('.gbtn[aria-pressed="true"]', root).map(function (b) { return b.dataset.v; }); }
  function wireNew() {
    var f = $('#newForm'); if (!f) return;
    f.addEventListener('submit', function (e) {
      e.preventDefault();
      var err = $('#formErr'), body = { name: f.name.value, title: f.title.value, target: f.target.value, occasion: f.occasion.value, cut: f.cut.value, tz: myZone() || C.DEFAULT_ZONE, presets: picked(f) };
      try {
        if (!C.cleanName(body.name)) throw C.fail(400, 'Type your first name.');
        C.cleanPlan(body, today());
      } catch (er) { showError(er, err); return; }
      var btn = $('button[type=submit]', f); btn.disabled = true;
      api('POST', 'api/plans', body).then(function (r) {
        state.prefs.name = C.cleanName(body.name); savePrefs();
        state.link = null; show(r.g, body.presets.length ? 'options' : 'dates'); syncMine();
        toast(body.presets.length ? 'It’s started. Check each option’s days, then publish.' : 'It’s started. Now add how orders get to people.', 5000);
      }).catch(function (er) { btn.disabled = false; showError(er, err); });
    });
  }

  /* ---------------- dates ---------------- */

  function ladderRow(r, tappable) {
    var g = state.g;
    var sub = !r.c ? 'No packing day works - check the days you pack' : (r.open ? 'Order by ' : 'Closed ') + C.whenWords(r.c.at, g.tz) + (r.open ? yourTime(r.c.at) : '') + (tappable ? ' · ' + arriveWords(r, r.c.arrive) : '');
    var inner = '<span class="grow"><span class="t">' + esc(r.name) + '</span><br><span class="s">' + esc(sub) + '</span></span>' + rowChip(r);
    var cls = 'item' + (r.on && r.c && !r.open ? ' gone' : '') + (r.on ? '' : ' off');
    return '<li>' + (tappable ? '<button class="' + cls + '" type="button" data-act="opt" data-mid="' + r.mid + '">' + inner + '</button>' : '<div class="' + cls + '">' + inner + '</div>') + '</li>';
  }
  function countCard(s, guest) {
    var g = state.g, r = s.next;
    return '<section class="card now" aria-label="The next cut-off"><p class="k">' + (guest ? 'Order in the next' : 'Next cut-off · ' + esc(r.name)) + '</p>' +
      '<p class="count" data-cd="' + r.c.at + '">' + esc(C.leftWords(r.left)) + '</p>' +
      '<p class="how">' + (guest ? 'for <b>' + esc(r.name) + '</b> ' + esc(C.forWords(g)) + ': order' : 'Order') + ' by <b>' + esc(C.whenWords(r.c.at, g.tz)) + '</b>' + esc(yourTime(r.c.at)) + (guest ? '.' : ' ' + esc(C.forWords(g)) + '.') + '</p>' +
      (guest ? '' : '<p class="small muted mt8 mb0">It leaves you ' + esc(C.dayWords(r.c.ship)) + ' and ' + esc(arriveWords(r, r.c.arrive)) + '.</p>') + '</section>';
  }
  function overCard(s, guest) {
    var g = state.g;
    var what = s.past ? esc(C.dayWords(g.target, true)) + ' has been and gone' : 'Every cut-off has passed';
    return '<section class="card now" aria-label="Where things stand"><p class="k">' + esc(g.occasion) + '</p><h2 class="what">' + what + '</h2>' +
      '<p class="how">' + (g.after ? esc(g.after) : (guest ? 'It is too late to order ' + esc(C.forWords(g)) + '.' : 'Nothing ordered now arrives ' + esc(C.forWords(g)) + '.')) + '</p>' +
      (guest ? '' : '<p class="small muted mt8 mb0">Planning the next one? Change the day and the occasion under More.</p>') + '</section>';
  }
  function datesHtml(s) {
    var g = state.g, html = '';
    if (!s.n) {
      return '<section class="card now" aria-label="Start"><p class="k">First</p><h2 class="what">Add how orders get to people</h2><p class="how">Standard shipping, express, your own delivery round, pickup at the counter - each with the days it takes. Cutoff counts back from ' + esc(C.dayWords(g.target, true)) + '.</p>' +
        '<div class="btn-row mt16"><button class="btn" type="button" data-act="add">Add an option</button></div></section>';
    }
    if (!s.on.length) html += '<section class="card now" aria-label="Where things stand"><p class="k">Where things stand</p><h2 class="what">Every option is switched off</h2><p class="how">Switch one on under Options and its last moment to order shows here.</p></section>';
    else if (s.over || s.past) html += overCard(s, false);
    else html += countCard(s, false);
    if (!g.live && s.on.length) html += '<p class="caution mt16">Customers can’t see this yet. <button class="link-btn" type="button" data-act="tab" data-tab="share">Publish it on the Share tab</button></p>';
    html += '<section class="section"><div class="section-title"><h2>Every option</h2><span class="tag">' + esc(s.zone) + '</span></div><p class="small muted">The last moment to order for each. Tap one for the working.</p><ul class="list mt8">' + s.rows.map(function (r) { return ladderRow(r, true); }).join('') + '</ul></section>';
    if (s.on.length && !s.past) {
      html += '<section class="section"><h2>If someone orders right now</h2><ul class="list mt8">' + s.on.map(function (r) {
        return '<li><div class="item"><span class="grow"><span class="t">' + esc(r.name) + '</span><br><span class="s">' + (r.now ? esc((r.kind === 'ship' ? 'Leaves you ' + C.dayWords(r.now.ship) + ' · ' : '') + arriveWords(r, r.now.arrive)) : 'No packing day works') + '</span></span>' + (r.inTime ? chip('s-met', 'In time') : chip('s-broken', 'Too late')) + '</div></li>';
      }).join('') + '</ul><div class="btn-row mt16"><button class="btn ghost" type="button" data-act="copyreply">Copy as a reply</button></div>' +
        '<p class="small muted mt8">For the customer who asks “will it get here?” - paste it into your answer.</p></section>';
    }
    return html + '<section class="section"><p class="small muted">' + esc(OWN_NUMBERS) + '</p></section>';
  }
  function optSheet(mid) {
    var g = state.g, m = g.methods[mid]; if (!m) return;
    var s = st(), r = s.rows.filter(function (x) { return x.mid === mid; })[0];
    sheet('<h2>' + esc(m.name) + '</h2><div class="card now inner"><p class="what">' + (r.c ? (r.open ? 'Order by ' : 'Closed ') + esc(C.whenWords(r.c.at, g.tz)) : 'No day works') + '</p>' +
      '<p class="how">' + (r.c && r.open ? esc(C.leftWords(r.left)) + ' left.' : r.c ? 'Nothing ordered now arrives ' + esc(C.forWords(g)) + ' this way.' : 'Check the days you pack and the day it has to arrive.') + '</p></div>' +
      '<h3>The working</h3><ol class="work">' + C.workingOf(g, m).map(function (l) { return '<li>' + esc(l) + '</li>'; }).join('') + '</ol>' +
      '<p class="small muted mt8">' + esc(packWords(m)) + ' · ' + esc(carryWords(m)) + (m.on ? '' : ' · switched off') + '</p>' +
      '<div class="btn-row mt16"><button class="btn small ghost" type="button" data-act="edit" data-mid="' + mid + '">Change it</button></div><div id="formErr"></div>');
  }

  /* ---------------- options ---------------- */

  function optionsHtml(s) {
    var bar = '<div class="addbar"><button class="btn" type="button" data-act="add">Add an option</button></div>';
    if (!s.n) return '<p class="empty">No options yet. Add each way an order gets to someone - shipping, your own delivery, pickup.</p>' + bar;
    var rows = Object.keys(state.g.methods).map(function (mid) {
      var m = state.g.methods[mid];
      return '<li><div class="item' + (m.on ? '' : ' off') + '"><button class="rowbtn" type="button" data-act="edit" data-mid="' + mid + '"><span class="grow"><span class="t">' + esc(m.name) + '</span><br><span class="s">' + esc(packWords(m)) + ' · ' + esc(carryWords(m)) + '</span></span></button>' +
        '<button class="sw" type="button" data-act="toggle" data-mid="' + mid + '" data-on="' + (m.on ? '0' : '1') + '" aria-pressed="' + Boolean(m.on) + '" aria-label="' + esc(m.name) + ': ' + (m.on ? 'on - tap to switch off' : 'off - tap to switch on') + '"></button></div></li>';
    }).join('');
    return '<section class="section first"><div class="section-title"><h2>How orders get to people</h2></div>' +
      '<p class="small muted">' + plural(s.n, 'option') + ', ' + s.on.length + ' switched on. Tap one to change its days; switch one off and customers no longer see it.</p>' +
      '<ul class="list mt8">' + rows + '</ul>' + bar + '<p class="small muted mt16">' + esc(OWN_NUMBERS) + '</p></section>';
  }
  function dayOpts(from, to, zero) {
    var out = [];
    for (var i = from; i <= to; i++) out.push([i, i === 0 ? zero : plural(i, 'day')]);
    return out;
  }
  function syncKind(f) {
    var ship = f.kind.value === 'ship';
    $('#shipOnly', f).hidden = !ship;
    $('#kindHint', f).textContent = C.kindOf(f.kind.value)[2] + '.';
  }
  function editSheet(mid) {
    var m = mid ? state.g.methods[mid] : { name: '', kind: 'ship', handle: 1, days: 5, sat: false };
    if (!m) return;
    sheet('<h2>' + (mid ? 'Change an option' : 'Add an option') + '</h2><form id="mForm" novalidate>' +
      (mid ? '' : '<div class="field"><span>Start from</span><div class="picks">' + C.PRESETS.map(function (p) { return '<button class="gbtn" type="button" data-act="preset" data-v="' + p[0] + '">' + esc(p[1]) + '</button>'; }).join('') + '</div></div>') +
      '<label class="field"><span>What customers call it</span><input class="input" name="label" maxlength="' + C.LIMITS.method + '" value="' + esc(m.name) + '" placeholder="Standard shipping" autocomplete="off" required></label>' +
      segHtml('kind', C.KINDS.map(function (k) { return [k[0], k[1]]; }), m.kind, 'How it gets there') + '<p class="small muted hint" id="kindHint"></p>' +
      selectHtml('handle', 'Days you need to pack it', dayOpts(0, C.LIMITS.handle, 'None - it goes out the day it comes in'), m.handle) +
      '<div id="shipOnly">' + selectHtml('days', 'Days with the carrier', dayOpts(1, C.LIMITS.days), m.days || 5, 'The slow end of what your carrier quotes: for “3 to 5 days”, pick 5.') +
      '<label class="check"><input type="checkbox" name="sat"' + (m.sat ? ' checked' : '') + '><span>This carrier collects and delivers on Saturdays</span></label></div>' +
      '<div id="formErr"></div><button class="btn block" type="submit">' + (mid ? 'Save' : 'Add') + '</button>' +
      (mid ? '<button class="btn danger block" type="button" data-act="remove" data-mid="' + mid + '">Remove this option</button>' : '') + '</form>', function (root) {
      var f = onSubmit(root, 'mForm', function (form) {
        var a = { t: mid ? 'edit' : 'add', name: form.label.value, kind: form.kind.value, handle: Number(form.handle.value), days: Number(form.days.value), sat: form.sat.checked };
        if (mid) a.mid = mid;
        run(a, mid ? 'Saved.' : 'Added.');
      });
      syncKind(f);
    });
  }
  function usePreset(key) {
    var p = C.optOf(C.PRESETS, key), f = $('#mForm'); if (!p || !f) return;
    f.label.value = p[1]; f.kind.value = p[2]; f.handle.value = String(p[3]); if (p[4]) f.days.value = String(p[4]);
    $$('.seg button', f).forEach(function (b) { b.setAttribute('aria-pressed', String(b.dataset.v === p[2])); });
    syncKind(f);
  }

  /* ---------------- share ---------------- */

  function shopLink() { return state.demo ? HERE + '#try' : C.shopLink(HERE, state.g.id); }
  function signHtml(s) {
    var g = state.g;
    return '<div class="card sign"><p class="k">' + esc(g.title) + '</p><h3>Last days to order ' + esc(C.forWords(g)) + '</h3><ul>' + s.on.map(function (r) {
      return '<li><b>' + esc(r.name) + '</b>' + (r.c && r.open ? 'Order by ' + esc(C.whenWords(r.c.at, g.tz, true)) : 'Closed') + '</li>';
    }).join('') + '</ul>' + (g.after ? '<p class="foot">After that: ' + esc(g.after) + '</p>' : '') + (g.note ? '<p class="foot">' + esc(g.note) + '</p>' : '') + '<p class="foot">Our best estimates - carriers run late in December, so order early.</p></div>';
  }
  function shareHtml(s) {
    var g = state.g;
    if (!s.on.length) return '<p class="empty">Nothing to share yet - add an option, or switch one on, under Options.</p>';
    var html = '<section class="section first noprint"><div class="section-title"><h2>Your customers’ page</h2><span class="livechip' + (state.just ? ' just' : '') + '">' + (g.live ? chip('s-met', 'Live') : chip('s-quiet', 'Not published')) + '</span></div>' +
      '<p class="muted">One page with what is still open and how long is left, counting down in your time and theirs. Put the link in your profile, your site’s banner or an email.</p><div class="btn-row">' +
      (g.live ? '<button class="btn" type="button" data-act="copylink">Copy the link</button><button class="btn ghost" type="button" data-act="sharelink">Share</button>' : '<button class="btn" type="button" data-act="publish" data-on="1">Publish it</button>') +
      '<button class="btn ghost" type="button" data-act="preview">See it as a customer</button></div>' +
      '<p class="quietline small muted">' + (g.live ? 'Anyone with the link can read it; nobody but you can change it. <button class="link-btn" type="button" data-act="publish" data-on="0">Take it down</button>' : 'Until you publish, the link opens nothing.') + ' Nothing is sent to anyone - you post the link yourself.</p></section>';
    html += '<section class="section noprint"><h2>Words to paste</h2><h3 class="mt16">For the top of your site</h3><p class="copybox" id="bannerBox">' + esc(C.bannerText(g, s)) + '</p><div class="btn-row mt8"><button class="btn small ghost" type="button" data-act="copybanner">Copy</button></div>' +
      '<h3 class="mt24">For a post or an email</h3><p class="copybox">' + esc(C.captionText(g, s, g.live && !state.demo ? shopLink() : '')) + '</p><div class="btn-row mt8"><button class="btn small ghost" type="button" data-act="copycaption">Copy</button></div>' +
      '<p class="small muted mt8">Copy them again after a cut-off passes: the words move on to the next one.</p></section>';
    html += '<section class="section"><div class="section-title noprint"><h2>A sign for the counter</h2><button class="btn small ghost" type="button" data-act="print">Print</button></div>' + signHtml(s) + '</section>';
    return html;
  }

  /* ---------------- more ---------------- */

  function shipsWords(ships) {
    if (ships.join() === '1,2,3,4,5') return 'Monday to Friday';
    if (ships.length === 7) return 'Every day';
    return ships.map(function (d) { return C.DOWS[d]; }).join(', ');
  }
  function zoneLabel(tz) { var z = C.optOf(C.ZONES, tz); return z ? z[1] + ' (' + tz.replace(/_/g, ' ') + ')' : tz.replace(/_/g, ' '); }
  function rulesHtml() {
    return '<ul class="rules">' +
      '<li><b>An order counts on a packing day</b>Before your cut-off hour on a day you pack, it counts that day. After it, or on a day you are shut, it counts on your next packing day.</li>' +
      '<li><b>Then it is packed</b>However many packing days you said - none, if it goes out the day it comes in.</li>' +
      '<li><b>Then the carrier has it</b>Carrier days are Monday to Friday (Saturday too if you say so), never ' + esc(C.HOLIDAY_NAMES.slice(0, 5).join(', ')) + ' or ' + esc(C.HOLIDAY_NAMES[5]) + '. Your own delivery and pickup are there the day they are packed.</li>' +
      '<li><b>A day to spare</b>A carrier’s parcel is aimed at that many days before the day itself. Pickup and your own delivery are not.</li>' +
      '<li><b>The last moment</b>The cut-off hour on the last packing day from which all of that still lands in time - worked out fresh every time the page opens.</li></ul>';
  }
  function moreHtml(s) {
    var g = state.g;
    var closed = g.closed.length ? '<ul class="list">' + g.closed.map(function (d) {
      return '<li><div class="item"><span class="grow"><span class="t">' + esc(C.dayWords(d, true)) + '</span></span><button class="btn small ghost" type="button" data-act="unclosed" data-day="' + d + '">Remove</button></div></li>';
    }).join('') + '</ul>' : '<p class="muted">None. Add the days you are shut and will not pack - a stock-take, a market day, the day you fly home.</p>';
    return '<section class="section first"><div class="section-title"><h2>Details</h2><button class="btn small ghost" type="button" data-act="details">Edit</button></div><ul class="list">' +
      '<li><div class="item"><span class="grow"><span class="s">It has to arrive by</span><br>' + esc(C.dayWords(g.target, true)) + ' - ' + esc(C.forWords(g)) + '</span></div></li>' +
      '<li><div class="item"><span class="grow"><span class="s">Orders in by</span><br>' + esc(C.timeWords(g.cut)) + ' go out that day · ' + esc(zoneLabel(g.tz)) + '</span></div></li>' +
      '<li><div class="item"><span class="grow"><span class="s">You pack</span><br>' + esc(shipsWords(g.ships)) + '</span></div></li>' +
      '<li><div class="item"><span class="grow"><span class="s">Days to spare with a carrier</span><br>' + (g.pad ? plural(g.pad, 'day') : 'None') + '</span></div></li>' +
      '<li><div class="item"><span class="grow"><span class="s">A line for customers</span><br>' + (g.note ? esc(g.note) : '<span class="muted">None</span>') + '</span></div></li>' +
      '<li><div class="item"><span class="grow"><span class="s">After the last cut-off</span><br>' + (g.after ? esc(g.after) : '<span class="muted">Nothing offered</span>') + '</span></div></li>' +
      '<li><div class="item"><span class="grow"><span class="s">Kept by</span><br>' + esc(g.host.name) + ' - on this phone' + (signedIn() ? ' and your account' : '') + '</span></div></li></ul>' +
      (signedIn() || state.demo ? '' : '<p class="muted">Only this phone can change it. <button class="link-btn" type="button" data-act="account">Sign in (free)</button> to open it on your other phone too.</p>') + '</section>' +
      '<section class="section"><div class="section-title"><h2>Days you are shut</h2><button class="btn small ghost" type="button" data-act="addclosed">Add a day</button></div>' + closed + '</section>' +
      '<section class="section"><h2>How Cutoff works it out</h2>' + rulesHtml() + '</section>' +
      '<section class="section"><h2>Finished with it?</h2><div class="btn-row mt8"><button class="btn danger" type="button" data-act="delete">Delete this plan</button></div></section>' +
      '<section class="section"><p class="small muted">' + esc(PRIVACY) + ' ' + esc(OWN_NUMBERS) + ' A plan nobody touches for ' + C.LIMITS.keepDays + ' days deletes itself.</p></section>';
  }
  function detailsSheet() {
    var g = state.g, zones = C.ZONES.map(function (z) { return [z[0], z[1] + ' - ' + z[0].replace(/_/g, ' ')]; });
    if (!C.optOf(C.ZONES, g.tz)) zones.unshift([g.tz, g.tz.replace(/_/g, ' ')]);
    sheet('<h2>Details</h2><form id="dForm" novalidate><label class="field"><span>Your first name</span><input class="input" name="name" maxlength="' + C.LIMITS.name + '" value="' + esc(g.host.name) + '" autocomplete="given-name" required></label>' +
      '<label class="field"><span>The shop’s name</span><input class="input" name="title" maxlength="' + C.LIMITS.title + '" value="' + esc(g.title) + '" autocomplete="off"></label>' +
      '<div class="two"><label class="field"><span>It has to arrive by</span><input class="input" name="target" type="date" value="' + esc(g.target) + '" required></label>' +
      '<label class="field"><span>In time for</span><input class="input" name="occasion" maxlength="' + C.LIMITS.occasion + '" value="' + esc(g.occasion) + '" autocomplete="off"></label></div>' +
      '<label class="field"><span>Orders in by this time go out that day</span><input class="input" name="cut" type="time" value="' + C.timeField(g.cut) + '" required></label>' +
      selectHtml('tz', 'On which clock', zones, g.tz) +
      '<div class="field"><span>Days you pack orders</span><div class="days" role="group" aria-label="Days you pack orders">' + C.DOWS.map(function (d, i) {
        return '<button class="gbtn" type="button" data-act="pick" data-v="' + i + '" aria-pressed="' + (g.ships.indexOf(i) >= 0) + '" aria-label="' + C.DOWS_LONG[i] + '">' + d + '</button>';
      }).join('') + '</div></div>' +
      segHtml('pad', [[0, 'None'], [1, '1 day'], [2, '2 days'], [3, '3 days']], g.pad, 'Days to spare with a carrier') +
      '<label class="field"><span>A line for customers (optional)</span><input class="input" name="note" maxlength="' + C.LIMITS.note + '" value="' + esc(g.note) + '" placeholder="Free gift wrap on every order." autocomplete="off"></label>' +
      '<label class="field"><span>What you offer after the last cut-off (optional)</span><input class="input" name="after" maxlength="' + C.LIMITS.note + '" value="' + esc(g.after) + '" placeholder="Gift cards by email, right up to the day." autocomplete="off"></label>' +
      '<div id="formErr"></div><button class="btn block" type="submit">Save</button></form>', function (root) {
      onSubmit(root, 'dForm', function (f) {
        run({ t: 'details', name: f.name.value, title: f.title.value, target: f.target.value, occasion: f.occasion.value, cut: f.cut.value, tz: f.tz.value, ships: picked($('.days', f)).map(Number), pad: Number(f.pad.value), note: f.note.value, after: f.after.value }, 'Saved.');
      });
    });
  }
  function closedSheet() {
    var g = state.g;
    sheet('<h2>A day you are shut</h2><p class="muted">A day you will not pack orders, on top of the days of the week you never do. Every date moves to match.</p>' +
      '<form id="cForm" novalidate><label class="field"><span>The day</span><input class="input" name="day" type="date" required></label><div id="formErr"></div><button class="btn block" type="submit">Add it</button></form>', function (root) {
      onSubmit(root, 'cForm', function (f) {
        if (!C.cleanDay(f.day.value)) { showError(new Error('Pick a day from the calendar.'), $('#formErr')); return; }
        if (g.closed.indexOf(f.day.value) >= 0) { showError(new Error('That day is already on the list.'), $('#formErr')); return; }
        run({ t: 'closed', days: g.closed.concat([f.day.value]) }, 'Added - every date has been worked out again.');
      });
    });
  }

  /* ---------------- the customers' page ---------------- */

  function shopHtml(s) {
    var g = state.g, mine = g.role === 'host';
    var head = (mine ? '<div class="ribbon noprint">This is what a customer sees' + (g.live ? '' : ' once you publish') + '. <button class="link-btn" type="button" data-act="tab" data-tab="share">Back to your plan</button></div>' : ribbon()) +
      '<div class="g-head"><h1>' + esc(g.title) + '</h1><p class="sub">Last days to order ' + esc(C.forWords(g)) + '</p></div>';
    if (!s.on.length) return head + '<p class="empty">This shop hasn’t posted its order-by dates yet.</p>';
    var html = head + (s.over || s.past ? overCard(s, true) : countCard(s, true));
    html += '<section class="section"><div class="section-title"><h2>Order by</h2><span class="tag">' + esc(s.zone) + ', the shop’s time</span></div><ul class="list mt8">' + s.on.map(function (r) { return ladderRow(r, false); }).join('') + '</ul>' +
      (g.after && !(s.over || s.past) ? '<p class="muted mt16">After that: ' + esc(g.after) + '</p>' : '') + (g.note ? '<p class="big mt24">' + esc(g.note) + '</p>' : '') + '</section>';
    return html + '<section class="section"><p class="small muted">' + esc(ESTIMATE) + '</p>' +
      (mine || state.demo ? '' : '<p class="small muted">This page is made with Cutoff. <button class="link-btn" type="button" data-act="home">Run a shop? Make your own</button></p>') + '</section>';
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
    p.then(function (r) { closeSheet(true); if (then) then(r); redraw(); if (okMsg) { toast(okMsg); say(okMsg); } }).catch(function (err) { redraw(); showError(err); if (err && err.status === 409) reread(); });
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

  /* ---------------- the example ---------------- */

  function startDemo(as) {
    clearTimeout(pollTimer);
    state.demo = { doc: D.build(), role: as || 'host', at: Date.now() }; state.link = null; state.offline = false;
    demoView();
    state.view = state.g.role === 'guest' ? 'shop' : 'dates';
    history.replaceState(null, '', BASE + '#try');
    draw(); scrollTo(0, 0);
  }
  /** The same example from the other side - what was tapped so far stays. */
  function demoAs(as) {
    if (as === 'guest' && !C.view(state.demo.doc, 'guest')) { toast('Noor took the page down - publish it again on the Share tab first.', 5000); return; }
    state.demo.role = as;
    closeSheet(true); demoView();
    state.view = as === 'guest' ? 'shop' : 'dates';
    draw(); scrollTo(0, 0);
  }

  /* ---------------- the account (only for your own second phone) ---------------- */

  function loadMe() {
    return api('GET', 'api/me').then(function (me) { state.me = me; drawTop(); return me; })
      .catch(function () { state.me = { signedIn: false }; drawTop(); return state.me; });
  }
  function drawTop() { $('#acct').textContent = signedIn() ? 'Account' : 'Sign in'; }
  /** Signed in: keep the plans this phone started on the account, and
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
    }).catch(function () { /* the phone's own list of plans stands */ });
  }
  var FREE_LINE = 'Cutoff is free with no account, and your customers never need one. A free account does one thing: the plans you start open on your other phone. One account works across every app on this site.';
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
    sheet('<h2>Account</h2><p class="small muted">' + esc(state.me.email) + '</p><p class="small">The plans you start are kept on this account, so they open on your other phone when you sign in there. Nobody else ever sees this address.</p>' +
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
  function toTab(tab) {
    closeSheet(true);
    if (state.demo) { state.view = tab; draw(); scrollTo(0, 0); } else go(tab);
  }
  document.addEventListener('click', function (e) {
    var el = e.target.closest('[data-act]'); if (!el) return;
    var a = el.dataset.act, id = el.dataset.id, g = state.g, mid = el.dataset.mid, s;
    if (a === 'home') { e.preventDefault(); closeSheet(true); go('home'); }
    else if (a === 'tab') { if (g && g.role === 'host') toTab(el.dataset.tab); }
    else if (a === 'closesheet') closeSheet();
    else if (a === 'account') { if (signedIn()) openAccountSheet(); else openAccount(); }
    else if (a === 'new') go('new');
    else if (a === 'demo') startDemo();
    else if (a === 'demoas') demoAs(el.dataset.role);
    else if (a === 'open') enter(id);
    else if (a === 'openlink') { history.pushState(null, '', BASE + '#c=' + id); enterLink({ id: id }); }
    else if (a === 'seg') { pressIn(el); $('input[type=hidden]', el.closest('.field')).value = el.dataset.v; if (el.closest('#mForm')) syncKind($('#mForm')); }
    else if (a === 'pick') el.setAttribute('aria-pressed', String(el.getAttribute('aria-pressed') !== 'true'));
    else if (a === 'preset') usePreset(el.dataset.v);
    else if (a === 'opt') optSheet(mid);
    else if (a === 'add') editSheet('');
    else if (a === 'edit') editSheet(mid);
    else if (a === 'toggle') {
      var on = el.dataset.on === '1';
      quick({ t: 'toggle', mid: mid, on: on }, '', function () {
        say(g.methods[mid].name + (on ? ' is on.' : ' is off - customers no longer see it.'));
        setTimeout(function () { var again = $('.sw[data-mid="' + mid + '"]'); if (again) try { again.focus({ preventScroll: true }); } catch (er) { /* ignore */ } }, 0);
      });
    }
    else if (a === 'remove') { if (confirm('Remove ' + g.methods[mid].name + '?')) run({ t: 'remove', mid: mid }, 'Removed.'); }
    else if (a === 'publish') {
      var up = el.dataset.on === '1';
      if (!up && !confirm('Take the page down? The link you posted will open nothing until you publish again.')) return;
      quick({ t: 'publish', on: up }, up ? 'It’s live - copy the link and post it.' : 'Taken down.', function () { state.just = up; });
    }
    else if (a === 'copylink') { if (state.demo) toast(DEMO_OFF); else copy(shopLink(), 'Link copied - put it in your profile or your banner.'); }
    else if (a === 'sharelink') { if (state.demo) toast(DEMO_OFF); else shareOut(C.captionText(g, st(), shopLink())); }
    else if (a === 'preview') { closeSheet(true); if (state.demo) { state.view = 'preview'; draw(); scrollTo(0, 0); } else go('preview'); }
    else if (a === 'copybanner') { s = st(); copy(C.bannerText(g, s), 'Copied - paste it at the top of your site.'); }
    else if (a === 'copycaption') { s = st(); copy(C.captionText(g, s, g.live && !state.demo ? shopLink() : ''), 'Copied - paste it into a post or an email.'); }
    else if (a === 'copyreply') { s = st(); copy(C.replyText(g, s), 'Copied - paste it into your answer.'); }
    else if (a === 'print') { closeSheet(true); window.print(); }
    else if (a === 'details') detailsSheet();
    else if (a === 'addclosed') closedSheet();
    else if (a === 'unclosed') quick({ t: 'closed', days: g.closed.filter(function (d) { return d !== el.dataset.day; }) }, 'Removed - every date has been worked out again.');
    else if (a === 'delete') {
      if (state.demo) { toast(DEMO_OFF); return; }
      if (confirm('Delete this plan for good? The customers’ link stops working.')) api('DELETE', 'api/h/' + encodeURIComponent(g.id)).then(function () { forgetLocal(g.id); state.g = null; go('home'); toast('Deleted.'); }).catch(function (er) { showError(er); });
    }
  });
  window.addEventListener('popstate', function () { closeSheet(true); route(); });
  window.addEventListener('hashchange', route);
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState !== 'visible') { clearTimeout(pollTimer); return; }
    tick();
    if (wantPoll()) schedulePoll(0);
  });
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js', { scope: './' }).catch(function () { /* no offline copy; online it still works */ });

  /* ---------------- boot ---------------- */

  draw();
  loadMe().then(syncMine);
  var h0 = location.hash.replace(/^#/, '');
  if (C.parseLink(h0) || h0 === 'try' || h0 === 'new') route();
  else if (state.prefs.cur && h0 !== 'home') enter(state.prefs.cur, TABS.indexOf(h0) >= 0 ? h0 : state.prefs.tab);
  else route();
})();
