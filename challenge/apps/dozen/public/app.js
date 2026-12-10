/* Dozen - the page. The cookie swap, sorted: who is baking what, how
 * many, what is in it, the recipes afterwards and a vote for the favourite.
 *
 * Every rule is DozenCore's (dozen-core.js): the page draws what the server
 * sent this phone and asks the server to change it. The example ("See
 * one") runs the SAME rules on a made-up swap held in memory - nothing in
 * it is sent anywhere.
 *
 * Views: home, new, and inside a swap four tabs:
 *   swap   how many to bake, your cookie, who is baking what
 *   table  every cookie and what is in it; "can I eat it?"; the cards
 *   vote   on the day: one vote each, announced by whoever started it
 *   more   the link, the details, leaving or deleting
 *
 * Every URL is relative to BASE (the lab mounts the app under /dozen/).
 * No inline script, no handler attribute, no style attribute: one click
 * listener reads data-act. A change needs a signal - changes are not saved
 * up for later, and the page says so.
 */
(function () {
  'use strict';

  var C = window.DozenCore;
  var D = window.DozenDemo;
  var S = window.DozenStore;
  var QR = window.DozenQR;
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  var BASE = new URL('.', document.baseURI).pathname;
  var HERE = location.origin + BASE;
  var esc = C.esc, plural = C.plural;
  var POLL_MS = 8000;
  var TABS = S.TABS;
  var OFFLINE = 'A change needs a signal - changes are not saved up for later.';
  var DEMO_OFF = 'In the example that is switched off.';
  var PRIVACY = 'Dozen keeps first names, cookies, what is in them and the recipes people paste. It never asks for an email, a phone number or an address.';
  var CRUMBS = 'This is what each baker said - not a promise. Home kitchens share their crumbs, so if it matters, ask the baker.';
  var TICK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4.500 12.500l5 5 10-11"/></svg>';
  var ROUND = '<svg viewBox="0 0 28 28" aria-hidden="true"><circle cx="14" cy="14" r="11"/><path class="mk" d="M8.500 14.500l3.700 3.700 7.300-8.200"/></svg>';

  var real = S.local();
  var state = {
    me: null, view: 'home', g: null, demo: null, link: null,
    list: real.getList(), join: real.getJoin(), prefs: real.getPrefs(),
    offline: false, stale: false, just: false, tick: 0, ideas: 0, opening: '',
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
  function nowMs() { return state.demo ? D.NOW + (++state.tick) * 1000 : Date.now(); }
  /** Today on this phone's own calendar; the example stands on its own day. */
  function today() {
    if (state.demo) return state.demo.party ? state.demo.doc.when : D.TODAY;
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
      state.join = [{ id: l.id, k: l.k, title: g.title, me: l.me || '' }].concat(state.join.filter(function (x) { return x.id !== l.id; }));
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

  /* ---------------- the swap on screen ---------------- */

  var pollTimer = null;
  function inside() { return Boolean(state.g && TABS.indexOf(state.view) >= 0); }
  function wantPoll() { return Boolean(inside() && !state.demo && document.visibilityState === 'visible'); }
  function schedulePoll(ms) { clearTimeout(pollTimer); if (wantPoll()) pollTimer = setTimeout(poll, ms === undefined ? POLL_MS : ms); }
  function path() { var g = state.g; return (g.role === 'host' ? 'api/h/' : 'api/s/') + encodeURIComponent(g.id); }
  /** The link's key and this phone's own baker key go in headers, never in
   *  a URL. */
  function keysOf(link) { var h = { 'X-Dozen-Link': link.k }; if (link.me) h['X-Dozen-Me'] = link.me; return h; }
  function keyHeader() { return state.g.role === 'guest' && state.link ? keysOf(state.link) : null; }
  /** The page's one moment: the favourite has just been announced. */
  function mark(before, g) { if (before.phase !== 'done' && g.phase === 'done') state.just = true; }
  function reread() {
    if (!state.g || state.demo) return Promise.resolve();
    var id = state.g.id, before = state.g;
    return api('GET', path() + '?since=' + encodeURIComponent(state.g.t), null, keyHeader()).then(function (r) {
      if (!state.g || state.g.id !== id) return;
      var was = state.offline; state.offline = false;
      if (r.same) { if (was) redraw(); return; }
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
      forgetLocal(id, state.g.role === 'guest');
      state.g = null; state.link = null; closeSheet(true); go('home'); toast('That swap isn’t here any more.', 4500);
    }
  }
  function show(g, tab) {
    adopt(g);
    state.view = TABS.indexOf(tab) >= 0 ? tab : 'swap';
    state.prefs.tab = state.view; savePrefs();
    history.replaceState(null, '', BASE + '#' + state.view);
    draw(); scrollTo(0, 0); schedulePoll();
  }
  function enter(id, tab) {
    state.demo = null; state.link = null;
    return api('GET', 'api/h/' + encodeURIComponent(id)).then(function (r) { state.offline = false; show(r.g, tab); }).catch(function (err) {
      if (err && err.status === 404) { forgetLocal(id); state.view = 'home'; draw(); toast('That swap isn’t here any more.', 4500); return; }
      var last = real.getLast();
      if (err instanceof TypeError && last && last.g.id === id && last.g.role === 'host') { state.offline = true; show(last.g, tab); return; }
      state.view = 'home'; draw(); showError(err);
    });
  }
  /** The swap's link: the key goes in a header, and comes out of the
   *  address bar as soon as it has been read. A phone that joined before
   *  is still that baker. */
  function enterJoin(link, tab) {
    var known = state.join.filter(function (x) { return x.id === link.id && x.k === link.k; })[0];
    link = { id: link.id, k: link.k, me: link.me || (known ? known.me : '') };
    state.demo = null; state.link = link; state.g = null;
    // A link opened in a tab that already has Dozen open fires two events
    // (popstate, then hashchange). The second finds '#swap' and no swap yet:
    // `opening` tells route() to leave the link alone until it has loaded.
    state.opening = link.id;
    history.replaceState(null, '', BASE + '#swap');
    return api('GET', 'api/s/' + encodeURIComponent(link.id), null, keysOf(link)).then(function (r) { state.opening = ''; state.link = link; state.offline = false; show(r.g, tab); }).catch(function (err) {
      state.opening = '';
      if (err && err.status === 404) { forgetLocal(link.id, true); state.link = null; state.view = 'home'; history.replaceState(null, '', BASE + '#home'); draw(); toast('That link doesn’t open a swap any more - ask for a new one.', 6000); return; }
      var last = real.getLast();
      if (err instanceof TypeError && last && last.g.id === link.id && last.g.role === 'guest') { state.offline = true; show(last.g, tab); return; }
      state.link = null; state.view = 'home'; draw(); showError(err);
    });
  }
  function demoView() { var d = state.demo; state.g = C.view(d.doc, d.role, d.role === 'host' ? D.HOST : D.GUEST); }

  /** One change, through the same door the server has - or, in the
   *  example, run on the made-up swap. Resolves once state.g is the new
   *  copy. */
  function ctx() {
    return { now: nowMs(), role: state.g.role, me: state.g.me, ids: [C.newBid(dice)], keys: [C.newKey(dice)], th: '' };
  }
  function send(action) {
    var before = state.g;
    if (state.demo) {
      return new Promise(function (resolve) {
        var d = state.demo;
        d.doc = C.patch(d.doc, C.act(d.doc, action, ctx())); d.doc.v = (d.doc.v || 0) + 1;
        demoView(); mark(before, state.g); resolve(state.g);
      });
    }
    // What the server would refuse for a plain reason is refused here first,
    // by the same rule, so a slip costs no round trip. The server decides.
    C.act(before, action, ctx());
    return api('POST', path() + '/act', { action: action }, keyHeader()).then(function (r) {
      state.offline = false;
      // Joined: this phone is now that baker, and keeps the key that says so.
      if (r.me && state.link && C.parseMe(r.me)) state.link.me = r.me;
      adopt(r.g); mark(before, r.g); return r.g;
    });
  }

  /* ---------------- routing ---------------- */

  function go(view) { history.pushState(null, '', BASE + '#' + view); route(); scrollTo(0, 0); }
  function route() {
    var h = location.hash.replace(/^#/, '');
    var link = C.parseJoin(h);
    if (link) { enterJoin(link); return; }
    if (state.opening) return;
    if (h === 'try') { if (!state.demo) startDemo(); else { state.view = 'swap'; draw(); } return; }
    if (state.g && TABS.indexOf(h) >= 0) { state.view = h; if (!state.demo) { state.prefs.tab = h; savePrefs(); } draw(); schedulePoll(); return; }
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
    main.className = 'wrap' + (state.view === 'new' ? ' narrow' : '');
    var html;
    if (state.view === 'new') html = newHtml();
    else if (tabs) {
      var s = st();
      html = headHtml(s) + (state.view === 'swap' ? swapHtml(s) : state.view === 'table' ? tableHtml(s) : state.view === 'vote' ? voteHtml(s) : moreHtml(s));
    } else html = homeHtml();
    main.innerHTML = html;
    state.just = false;
    if (state.view === 'new') wireNew();
    var j = $('#joinForm'); if (j) wireJoin(j);
    document.title = tabs ? state.g.title + ' - Dozen' : 'Dozen - the cookie swap, sorted';
  }
  function ribbon() {
    if (state.demo) {
      var host = state.demo.role === 'host';
      return '<div class="ribbon"><b>An example with made-up neighbours</b> - tap anything, nothing is sent. It is ' + (state.demo.party ? 'the day of the swap' : 'Thursday, December 10, nine days before') + ', and you are ' + (host ? 'Ada, who started it' : 'Chidi, who was sent the link') + '. <span class="btn-row mt8"><button class="link-btn" type="button" data-act="demoswap">See it as ' + (host ? 'Chidi' : 'Ada') + '</button> <button class="link-btn" type="button" data-act="demoparty">' + (state.demo.party ? 'Back to planning' : 'See the day itself') + '</button> <button class="link-btn" type="button" data-act="new">Start your own</button></span></div>';
    }
    if (state.offline) return '<div class="ribbon" role="status">You look offline - this is the last copy this phone saw. ' + esc(OFFLINE) + '</div>';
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
  function alChips(b) {
    if (!b.cookie) return '';
    if (!b.said) return '<div class="chips">' + chip('s-wait', 'Not said yet') + '</div>';
    if (!b.al.length) return '<div class="chips">' + chip('s-met', 'None of the seven') + '</div>';
    return '<div class="chips">' + b.al.map(function (k) { return chip('', C.allergenOf(k)[1]); }).join('') + '</div>';
  }
  function segHtml(name, opts, cur, lbl) {
    return '<div class="field"><span id="' + name + 'Lbl">' + esc(lbl) + '</span><div class="seg" role="group" aria-labelledby="' + name + 'Lbl">' + opts.map(function (o) {
      return '<button type="button" data-act="seg" data-v="' + o[0] + '" aria-pressed="' + (o[0] === cur) + '">' + esc(o[1]) + '</button>';
    }).join('') + '</div><input type="hidden" name="' + name + '" value="' + esc(cur) + '"></div>';
  }

  /* ---------------- home and new ---------------- */

  function homeHtml() {
    var list = state.list.length ? '<section class="section"><h2>Your swaps</h2><ul class="list mt8">' + state.list.map(function (g) {
      return '<li><button class="item" type="button" data-act="open" data-id="' + esc(g.id) + '"><span class="grow"><span class="t">' + esc(g.title) + '</span><br><span class="s">You started it</span></span><span class="tag" aria-hidden="true">Open</span></button></li>';
    }).join('') + '</ul></section>' : '';
    var join = state.join.length ? '<section class="section"><h2>Swaps you are in</h2><ul class="list mt8">' + state.join.map(function (m, i) {
      return '<li><button class="item" type="button" data-act="openjoin" data-n="' + i + '"><span class="grow"><span class="t">' + esc(m.title) + '</span><br><span class="s">' + (m.me ? 'You are on the sheet' : 'Opened from the link') + '</span></span><span class="tag" aria-hidden="true">Open</span></button></li>';
    }).join('') + '</ul></section>' : '';
    return '<section class="hero"><h1>The cookie swap, sorted.</h1>' +
      '<p class="lede">Eight friends, eight kinds of cookie, and a group chat that still hasn’t settled who is making the snickerdoodles - or how many. Dozen is one link: everyone picks a cookie so nobody doubles up, sees exactly how many to bake, and says what is in it.</p>' +
      '<div class="btn-row"><button class="btn" type="button" data-act="new">Start a swap</button><button class="btn ghost" type="button" data-act="demo">See one</button></div></section>' + list + join +
      '<section class="section"><h2>How it works</h2><ol class="steps">' +
      '<li><span class="n">1</span><div><h3>Start it, send one link</h3><p class="muted mb0">Say how many of each cookie everyone takes home. Dozen does the sum - eight bakers, half a dozen each: bake 48 - and keeps it right as people join.</p></div></li>' +
      '<li><span class="n">2</span><div><h3>Everyone picks a cookie</h3><p class="muted mb0">No two the same: the second person to type “snickerdoodles” is told who got there first. Stuck? There are ' + C.IDEAS.length + ' ideas nobody has taken yet. Each baker ticks what is in theirs - milk, egg, wheat, nuts.</p></div></li>' +
      '<li><span class="n">3</span><div><h3>On the day</h3><p class="muted mb0">Print a card for every plate, tap what someone must avoid to see which plates to skip or ask about, and vote for the favourite - one vote each, nobody sees the count until it is announced. The recipes are there afterwards.</p></div></li>' +
      '</ol></section>' +
      '<section class="section"><p class="small muted">Free, with no sign-in and no app to install. ' + esc(PRIVACY) + ' A swap nobody touches for ' + C.LIMITS.keepDays + ' days deletes itself.</p></section>';
  }
  function expectOpts(cur, min) {
    var out = '';
    for (var i = Math.max(2, min || 2); i <= C.LIMITS.bakers; i++) out += '<option value="' + i + '"' + (i === cur ? ' selected' : '') + '>' + i + '</option>';
    return out;
  }
  function detailFields(d, min) {
    return '<label class="field"><span>The swap’s name</span><input class="input" name="title" maxlength="' + C.LIMITS.title + '" value="' + esc(d.title) + '" placeholder="' + esc(C.DEFAULT_TITLE) + '" autocomplete="off"></label>' +
      '<div class="two"><label class="field"><span>The day (if you know it)</span><input class="input" name="when" type="date" value="' + esc(d.when) + '"></label>' +
      '<label class="field"><span>Bakers you expect</span><select class="input" name="expect">' + expectOpts(d.expect, min) + '</select></label></div>' +
      segHtml('take', C.TAKES, d.take, 'Of each cookie, everyone takes home') +
      segHtml('plate', C.PLATES, d.plate, 'Extra to taste on the day') +
      '<p class="sumline" id="sumLine" role="status"></p>';
  }
  /** The sum under the form, as the numbers are tapped. */
  function wireSum(f) {
    function upd() { $('#sumLine', f).textContent = 'Each baker: ' + C.bakeWords(C.sums(Number(f.expect.value), Number(f.take.value), Number(f.plate.value))).replace(/^Bake/, 'bake'); }
    f.addEventListener('change', upd); f.addEventListener('click', function () { setTimeout(upd, 0); }); upd();
  }
  function newHtml() {
    return '<h1>Start a swap</h1><p class="lede mt8">A minute, no sign-in; this phone keeps it. You are the first baker on the sheet.</p>' +
      '<form id="newForm" class="mt24" novalidate><label class="field"><span>Your first name</span><input class="input" name="name" maxlength="' + C.LIMITS.name + '" value="' + esc(state.prefs.name) + '" autocomplete="given-name" required></label>' +
      detailFields({ title: '', when: '', expect: 8, take: 6, plate: 6 }) +
      '<div id="formErr"></div><button class="btn block" type="submit">Start the swap</button></form>' +
      '<p class="small muted mt16">' + esc(PRIVACY) + '</p>';
  }
  function detailsOf(f) { return { title: f.title.value, when: f.when.value, expect: Number(f.expect.value), take: Number(f.take.value), plate: Number(f.plate.value) }; }
  function wireNew() {
    var f = $('#newForm'); if (!f) return;
    wireSum(f);
    f.addEventListener('submit', function (e) {
      e.preventDefault();
      var err = $('#formErr'), body = detailsOf(f); body.name = f.name.value;
      try {
        if (!C.cleanName(body.name)) throw C.fail(400, 'Type your first name.');
        C.cleanSwap(body);
      } catch (er) { showError(er, err); return; }
      var btn = $('button[type=submit]', f); btn.disabled = true;
      api('POST', 'api/swaps', body).then(function (r) {
        state.prefs.name = C.cleanName(body.name); savePrefs();
        state.link = null; show(r.g, 'swap'); syncMine();
        toast('It’s started. Pick your cookie, then send the link.', 4500);
      }).catch(function (er) { btn.disabled = false; showError(er, err); });
    });
  }

  /* ---------------- the swap ---------------- */

  function wireJoin(f) {
    f.addEventListener('submit', function (e) {
      e.preventDefault();
      var err = $('#joinErr'), name = C.cleanName(f.name.value);
      if (!name) { showError(new Error('Type your first name.'), err); return; }
      var p;
      try { p = send({ t: 'join', name: name }); } catch (er) { showError(er, err); return; }
      p.then(function () { state.prefs.name = name; savePrefs(); redraw(); toast('You’re on the sheet. Now pick your cookie.', 4500); }).catch(function (er) { showError(er, err); });
    });
  }
  function bakerSub(b) {
    var bits = [];
    if (b.cookie) bits.push(b.words); else bits.push('Not picked yet');
    if (b.recipe) bits.push('recipe');
    return bits.join(' · ');
  }
  function bakerRow(b) {
    return '<li><button class="item" type="button" data-act="baker" data-bid="' + b.bid + '"><span class="grow"><span class="s">' + esc(b.name) + (b.mine ? ' · you' : '') + '</span><br><span class="t' + (b.cookie ? '' : ' none') + '">' + esc(b.cookie || 'Still deciding') + '</span><br><span class="s">' + esc(bakerSub(b)) + '</span></span><span class="tag" aria-hidden="true">' + (b.mine || isHost() ? 'Edit' : 'See') + '</span></button></li>';
  }
  function mineHtml(s) {
    var g = state.g, me = s.me;
    if (!me) {
      if (state.demo) return '';
      return '<section class="card now" aria-label="Join"><p class="k">You have the link</p><h2 class="what">Join the swap</h2><p class="how">' + esc(g.host.name) + ' started it. Add your first name, then pick a cookie nobody else has.</p>' +
        '<form id="joinForm" class="mt16" novalidate><label class="field"><span>Your first name</span><input class="input" name="name" maxlength="' + C.LIMITS.name + '" value="' + esc(state.prefs.name) + '" autocomplete="given-name" required></label><div id="joinErr"></div><button class="btn" type="submit">Join</button></form></section>';
    }
    var html = '<section class="card now" aria-label="Your cookie"><p class="k">Your cookie</p>';
    if (!me.cookie) {
      html += '<h2 class="what">Not picked yet</h2><p class="how">Pick one before somebody else does - ' + plural(C.freeIdeas(g).length, 'idea') + ' still free if you are stuck.</p><div class="btn-row mt16"><button class="btn" type="button" data-act="cookie" data-bid="' + me.bid + '">Pick my cookie</button></div>';
    } else {
      html += '<h2 class="what">' + esc(me.cookie) + '</h2>' + (me.note ? '<p class="how">' + esc(me.note) + '</p>' : '') + alChips(me) +
        (me.said ? '' : '<p class="caution mt16">Say what is in it - someone at the table may need to know.</p>') +
        '<div class="btn-row mt16"><button class="btn' + (me.said ? ' ghost' : '') + '" type="button" data-act="cookie" data-bid="' + me.bid + '">' + (me.said ? 'Change it' : 'Say what is in it') + '</button><button class="btn ghost" type="button" data-act="recipe" data-bid="' + me.bid + '">' + (me.recipe ? 'Edit the recipe' : 'Add the recipe') + '</button></div>';
    }
    return html + '</section>';
  }
  function swapHtml(s) {
    var g = state.g, m = s.sums, me = s.me, html = '';
    if (s.phase === 'vote') html += '<p class="ribbon" role="status"><b>The vote is open.</b> ' + s.voted + ' of ' + s.voters + ' have voted. <button class="link-btn" type="button" data-act="tab" data-tab="vote">Go and vote</button></p>';
    html += '<section class="card now" aria-label="How many to bake"><p class="k">How many to bake</p><h2 class="what num">' + m.bake + ' cookies</h2>' +
      '<p class="how">' + esc(C.bakeWords(m)) + '</p>' +
      (me && me.batches ? '<p class="how mt8">Your recipe makes ' + me.yield + ': that is <b>' + plural(me.batches, 'batch', 'batches') + '</b>.</p>' : '') +
      '<p class="small muted mt16 mb0">You go home with ' + m.home + ' - ' + m.take + ' each of ' + plural(m.kinds, 'kind') + '. Bring a tin.' + (g.expect > s.n ? ' Worked out for the ' + g.expect + ' bakers expected; ' + s.n + ' on the sheet so far.' : '') + '</p></section>';
    html += mineHtml(s);
    if (isHost() && s.n < 2) html += '<section class="card now" aria-label="Send the link"><p class="k">Next</p><h2 class="what">Send the link</h2><p class="how">One link for everyone. They add a first name and pick a cookie - no account, no app.</p><div class="btn-row mt16"><button class="btn" type="button" data-act="copyinvite">Copy the invitation</button><button class="btn ghost" type="button" data-act="sharelink">Share</button></div></section>';
    html += '<section class="section"><div class="section-title"><h2>Who is baking what</h2>' + (isHost() ? '<button class="btn small ghost" type="button" data-act="add">Add a baker</button>' : '') + '</div>' +
      '<p class="small muted">' + s.claimed.length + ' of ' + s.n + ' picked' + (s.unsaid.length ? ' · ' + plural(s.unsaid.length, 'cookie') + ' with nothing said about what is in ' + (s.unsaid.length === 1 ? 'it' : 'them') : '') + '</p>' + meter(s.claimed.length, s.n) +
      '<ul class="list mt8">' + s.bakers.map(bakerRow).join('') + '</ul>' +
      (g.expect > s.n ? '<p class="quietline small muted">' + plural(g.expect - s.n, 'more baker') + ' expected.</p>' : '') + '</section>';
    return html;
  }
  function bakerSheet(bid) {
    var s = st(), b = s.bakers.filter(function (x) { return x.bid === bid; })[0]; if (!b) return;
    var mine = b.mine || isHost();
    var html = '<h2>' + esc(b.name) + (b.mine ? ' (you)' : '') + '</h2>';
    if (b.cookie) {
      html += '<div class="card now inner"><p class="what">' + esc(b.cookie) + '</p>' + (b.note ? '<p class="how">' + esc(b.note) + '</p>' : '') + alChips(b) + '</div>' +
        (b.recipe ? '<h3>The recipe</h3><p class="recipe">' + esc(b.recipe) + '</p><div class="btn-row"><button class="btn small ghost" type="button" data-act="copyrecipe" data-bid="' + bid + '">Copy the recipe</button></div>' : '<p class="muted mt16">No recipe yet.</p>');
    } else html += '<p class="muted">Still deciding.</p>';
    if (mine) {
      html += '<h3>Change</h3><div class="btn-row"><button class="btn small" type="button" data-act="cookie" data-bid="' + bid + '">' + (b.cookie ? 'The cookie' : 'Pick a cookie') + '</button>' +
        (b.cookie ? '<button class="btn small ghost" type="button" data-act="recipe" data-bid="' + bid + '">The recipe</button>' : '') +
        '<button class="btn small ghost" type="button" data-act="rename" data-bid="' + bid + '">The name</button>' +
        (b.host ? '' : '<button class="btn small danger" type="button" data-act="remove" data-bid="' + bid + '">' + (b.mine ? 'Leave the swap' : 'Take off the sheet') + '</button>') + '</div><div id="formErr"></div>';
    }
    sheet(html);
  }
  /** Ideas nobody has taken, eight at a time. */
  function ideasHtml() {
    var free = C.freeIdeas(state.g), n = 8, from = free.length ? (state.ideas * n) % free.length : 0;
    var rows = free.slice(from, from + n);
    if (!rows.length) return '';
    return '<div class="field"><span>Stuck? Nobody has taken these</span><div class="picks">' + rows.map(function (i) {
      return '<button class="gbtn idea" type="button" data-act="idea" data-n="' + C.IDEAS.indexOf(i) + '">' + esc(i[0]) + '</button>';
    }).join('') + (free.length > n ? '<button class="gbtn idea" type="button" data-act="moreideas">More…</button>' : '') + '</div></div>';
  }
  function alPicks(al, said) {
    return '<div class="field"><span id="alLbl">What is in it? Tap all that apply</span><div class="picks" role="group" aria-labelledby="alLbl">' + C.ALLERGENS.map(function (a) {
      return '<button class="gbtn" type="button" data-act="al" data-k="' + a[0] + '" aria-pressed="' + (al.indexOf(a[0]) >= 0) + '">' + esc(a[1]) + '</button>';
    }).join('') + '<button class="gbtn" type="button" data-act="alnone" aria-pressed="' + Boolean(said && !al.length) + '">None of these</button></div><p class="small muted mb0">Check your own recipe and packets - chocolate chips often hold soy and milk.</p></div>';
  }
  function cookieSheet(bid) {
    var s = st(), b = s.bakers.filter(function (x) { return x.bid === bid; })[0]; if (!b) return;
    var d = { cookie: b.cookie, al: b.al, said: b.said, yield: b.yield || '', note: b.note };
    sheet('<h2>' + (b.mine ? 'Your cookie' : esc(b.name) + '’s cookie') + '</h2><form id="cForm" novalidate>' +
      '<label class="field"><span>The cookie</span><input class="input" name="cookie" maxlength="' + C.LIMITS.cookie + '" value="' + esc(d.cookie) + '" placeholder="Snickerdoodles" autocomplete="off"></label>' +
      '<div id="ideasBox">' + ideasHtml() + '</div>' + alPicks(d.al, d.said) +
      '<div class="two"><label class="field"><span>One batch makes (optional)</span><input class="input" name="yield" type="number" inputmode="numeric" min="1" max="' + C.LIMITS.yield + '" value="' + esc(String(d.yield || '')) + '" placeholder="24"></label>' +
      '<label class="field"><span>A note (optional)</span><input class="input" name="note" maxlength="' + C.LIMITS.note + '" value="' + esc(d.note) + '" placeholder="Flaky salt on top" autocomplete="off"></label></div>' +
      '<div id="formErr"></div><button class="btn block" type="submit">Save</button>' +
      (b.cookie ? '<button class="btn ghost block" type="button" data-act="unpick" data-bid="' + bid + '">Give this cookie up</button>' : '') + '</form>', function (root) {
      onSubmit(root, 'cForm', function (f) {
        var al = $$('.gbtn[data-act="al"][aria-pressed="true"]', f).map(function (x) { return x.dataset.k; });
        var none = $('.gbtn[data-act="alnone"]', f).getAttribute('aria-pressed') === 'true';
        if (!C.line(f.cookie.value, C.LIMITS.cookie)) { showError(new Error('Type the cookie’s name.'), $('#formErr')); return; }
        run({ t: 'cookie', bid: bid, cookie: f.cookie.value, al: al, said: none || al.length > 0, yield: Number(f.yield.value) || 0, note: f.note.value }, 'Saved.');
      });
    });
  }
  function recipeSheet(bid) {
    var s = st(), b = s.bakers.filter(function (x) { return x.bid === bid; })[0]; if (!b) return;
    sheet('<h2>The recipe</h2><p class="muted">' + esc(b.cookie) + '. Paste it as text - everyone with the link can read it.</p><form id="rForm" novalidate><label class="field"><span>Ingredients and method</span><textarea class="input tall" name="text" maxlength="' + C.LIMITS.recipe + '">' + esc(b.recipe) + '</textarea></label><div id="formErr"></div><button class="btn block" type="submit">Save</button></form>', function (root) {
      onSubmit(root, 'rForm', function (f) { run({ t: 'recipe', bid: bid, text: f.text.value }, 'Saved.'); });
    });
  }
  function nameSheet(bid, add) {
    var b = bid ? state.g.bakers[bid] : null;
    sheet('<h2>' + (add ? 'Add a baker' : 'The name') + '</h2>' + (add ? '<p class="muted">For someone who will not open the link. You fill in their row; they can’t change it or vote from their own phone.</p>' : '') +
      '<form id="nForm" novalidate><label class="field"><span>First name</span><input class="input" name="name" maxlength="' + C.LIMITS.name + '" value="' + esc(b ? b.name : '') + '" autocomplete="off" required></label><div id="formErr"></div><button class="btn block" type="submit">' + (add ? 'Add' : 'Save') + '</button></form>', function (root) {
      onSubmit(root, 'nForm', function (f) {
        if (!C.cleanName(f.name.value)) { showError(new Error('Type a first name.'), $('#formErr')); return; }
        if (add) run({ t: 'add', name: f.name.value }, 'Added. Tap their row to pick their cookie.');
        else run({ t: 'name', bid: bid, name: f.name.value }, 'Saved.');
      });
    });
  }

  /* ---------------- the table ---------------- */

  function verdict(b) {
    var avoid = state.prefs.avoid;
    if (!avoid.length) return '';
    var v = C.safeFor(b, avoid);
    if (v.is === 'ask') return chip('s-wait', 'Ask the baker');
    if (v.is === 'no') return chip('s-broken', 'Has ' + C.listOf(v.hit.map(function (k) { return C.allergenOf(k)[1].toLowerCase().replace(' (gluten)', ''); }), 3));
    return chip('s-met', 'None of those');
  }
  function cardsHtml(s) {
    return '<div class="cards printonly">' + s.claimed.map(function (b) {
      return '<div class="tcard"><p class="tname">' + esc(b.cookie) + '</p><p class="tby">Baked by ' + esc(b.name) + '</p><p class="tal">' + esc(b.words) + '</p>' + (b.note ? '<p class="tby">' + esc(b.note) + '</p>' : '') + '</div>';
    }).join('') + '</div>';
  }
  function tableHtml(s) {
    var avoid = state.prefs.avoid, html;
    if (!s.claimed.length) return '<p class="empty">No cookies on the table yet. Once people pick, this is where you see what is in each one.</p>';
    html = '<section class="section first noprint"><h2>Can I eat it?</h2><p class="small muted mt8 mb16">Tap what you - or someone you are baking for - must avoid. It stays on this phone.</p><div class="picks" role="group" aria-label="What to avoid">' + C.ALLERGENS.map(function (a) {
      return '<button class="gbtn" type="button" data-act="avoid" data-k="' + a[0] + '" aria-pressed="' + (avoid.indexOf(a[0]) >= 0) + '">' + esc(a[1]) + '</button>';
    }).join('') + '</div>';
    if (avoid.length) {
      var ok = s.claimed.filter(function (b) { return C.safeFor(b, avoid).is === 'ok'; }).length;
      html += '<p class="big" role="status">' + ok + ' of ' + plural(s.claimed.length, 'cookie') + ' ' + (ok === 1 ? 'has' : 'have') + ' none of those.</p>';
    }
    html += '<p class="small muted">' + esc(CRUMBS) + '</p></section>';
    html += '<section class="section noprint"><h2>On the table</h2><ul class="list mt8">' + s.claimed.map(function (b) {
      return '<li><button class="item" type="button" data-act="baker" data-bid="' + b.bid + '"><span class="grow"><span class="t">' + esc(b.cookie) + '</span><br><span class="s">' + esc(b.name) + ' · ' + esc(b.words) + (b.recipe ? ' · recipe' : '') + '</span></span>' + verdict(b) + '</button></li>';
    }).join('') + '</ul>' +
      '<div class="addbar"><button class="btn ghost" type="button" data-act="print">Print the table cards</button><button class="btn ghost" type="button" data-act="copysheet">Copy the sheet</button>' + (s.recipes.length ? '<button class="btn ghost" type="button" data-act="copybook">Copy ' + (s.recipes.length === 1 ? 'the recipe' : 'all ' + s.recipes.length + ' recipes') + '</button>' : '') + '</div>' +
      '<p class="small muted mt16">A card for every plate: the cookie, who baked it and what is in it. ' + plural(s.recipes.length, 'recipe') + ' so far.</p></section>';
    return html + cardsHtml(s);
  }

  /* ---------------- the vote ---------------- */

  function voteHtml(s) {
    var host = isHost(), html;
    if (s.phase === 'plan') {
      return '<section class="section first"><h2>The favourite</h2><p class="muted">On the day, every baker gets one vote for the cookie they liked best - not their own. Nobody sees a count until ' + (host ? 'you announce' : esc(state.g.host.name) + ' announces') + ' it.</p>' +
        (host ? '<div class="btn-row"><button class="btn" type="button" data-act="phase" data-to="vote"' + (s.claimed.length < 2 ? ' disabled' : '') + '>Open the vote</button></div>' + (s.claimed.length < 2 ? '<p class="small muted mt8">A vote needs at least two cookies on the table.</p>' : '')
          : '<p class="small muted">The vote isn’t open yet. This page will say when it is.</p>') + '</section>';
    }
    if (s.phase === 'vote') {
      html = '<section class="section first"><h2>Which was the best?</h2><p class="muted">One vote each, and you can change it until it is announced. ' + s.voted + ' of ' + s.voters + ' have voted.</p>' + meter(s.voted, s.voters);
      if (!s.me) html += '<p class="caution mt16">Bakers vote. Join the swap first - on the Swap tab.</p>';
      html += '<ul class="list mt16">' + s.claimed.filter(function (b) { return !b.mine; }).map(function (b) {
        var on = s.myVote === b.bid;
        return '<li class="row"><div class="item"><button class="tick" type="button" data-act="vote" data-bid="' + b.bid + '" aria-pressed="' + on + '" aria-label="' + esc(b.cookie) + ': ' + (on ? 'your vote - tap to take it back' : 'vote for it') + '"' + (s.me ? '' : ' disabled') + '>' + ROUND + '</button><span class="grow"><span class="t">' + esc(b.cookie) + '</span><br><span class="s">' + esc(b.name) + '</span></span></div></li>';
      }).join('') + '</ul>';
      if (host) html += '<div class="addbar"><button class="btn" type="button" data-act="phase" data-to="done">Announce the favourite</button><button class="btn ghost" type="button" data-act="phase" data-to="plan">Call it off</button></div><p class="small muted mt8">Announcing closes the vote and shows everyone the count.</p>';
      return html + '</section>';
    }
    var w = s.winners;
    html = '<div class="fin' + (state.just ? ' just' : '') + '"><div class="bow">' + TICK + '</div><p class="k">' + (w.length > 1 ? 'A tie for the favourite' : (w.length ? 'The favourite' : 'Nobody voted')) + '</p>' +
      w.map(function (r) { return '<p class="who">' + esc(r.cookie) + '</p><p class="how">' + esc(r.name) + ' · ' + plural(r.votes, 'vote') + '</p>'; }).join('') + '</div>';
    var top = s.results.length ? Math.max(1, s.results[0].votes) : 1;
    html += '<section class="section"><h2>Every vote</h2><ul class="list mt8">' + s.results.map(function (r) {
      return '<li><div class="item"><span class="grow"><span class="t">' + esc(r.cookie) + '</span><br><span class="s">' + esc(r.name) + '</span>' + meter(r.votes, top) + '</span><span class="tag num">' + r.votes + '</span></div></li>';
    }).join('') + '</ul>' + (host ? '<div class="addbar"><button class="btn ghost" type="button" data-act="phase" data-to="vote">Reopen the vote</button></div>' : '') + '</section>';
    return html;
  }

  /* ---------------- more ---------------- */

  function shareLink() { return state.demo ? HERE + '#try' : C.joinLink(HERE, state.g.id, state.g.share); }
  function moreHtml(s) {
    var g = state.g, host = isHost();
    return (host ? '<section class="section first"><div class="section-title"><h2>Invite the bakers</h2></div>' +
      '<p class="muted">One link for everyone. Whoever opens it sees the sheet, adds a first name and picks a cookie; only their phone - or you - can change their row.</p>' +
      '<div class="btn-row"><button class="btn" type="button" data-act="copyinvite">Copy the invitation</button><button class="btn ghost" type="button" data-act="copylink">Just the link</button><button class="btn ghost" type="button" data-act="sharelink">Share</button><button class="btn ghost" type="button" data-act="qr">Show a QR code</button></div>' +
      '<p class="quietline small muted">Nothing is sent to anyone - you send the link yourself. <button class="link-btn" type="button" data-act="relink">Replace the link</button></p></section>'
      : '<section class="section first"><h2>A shared sheet</h2><p class="muted">' + esc(g.host.name) + ' started this swap and sent you its link. ' + (s.me ? 'Your row is yours: this phone holds the key to it.' : 'You are reading it; join on the Swap tab to pick a cookie.') + '</p>' +
        (s.me ? '<div class="btn-row"><button class="btn danger" type="button" data-act="remove" data-bid="' + s.me.bid + '">Leave the swap</button></div>' : '') + '</section>') +
      '<section class="section"><div class="section-title"><h2>Details</h2>' + (host ? '<button class="btn small ghost" type="button" data-act="details">Edit</button>' : '') + '</div><ul class="list">' +
      '<li><div class="item"><span class="grow"><span class="s">The day</span><br>' + esc(g.when ? C.dayWords(g.when, true) + (s.until ? ' - ' + s.until : '') : 'Not set yet') + '</span></div></li>' +
      '<li><div class="item"><span class="grow"><span class="s">Everyone takes home</span><br>' + g.take + ' of each cookie' + (g.plate ? ', and brings ' + g.plate + ' extra to taste' : '') + '</span></div></li>' +
      '<li><div class="item"><span class="grow"><span class="s">Bakers</span><br>' + s.n + ' on the sheet, ' + g.expect + ' expected</span></div></li>' +
      '<li><div class="item"><span class="grow"><span class="s">Started by</span><br>' + esc(g.host.name) + (host ? ' - on this phone' + (signedIn() ? ' and your account' : '') : '') + '</span></div></li></ul>' +
      (!host || signedIn() || state.demo ? '' : '<p class="muted">Only this phone and the link can open it. <button class="link-btn" type="button" data-act="account">Sign in (free)</button> to open it on your other phone too.</p>') + '</section>' +
      (host ? '<section class="section"><h2>Finished with it?</h2><div class="btn-row mt8"><button class="btn danger" type="button" data-act="delete">Delete this swap</button></div></section>' : '') +
      '<section class="section"><p class="small muted">' + esc(PRIVACY) + ' ' + esc(CRUMBS) + ' A swap nobody touches for ' + C.LIMITS.keepDays + ' days deletes itself.</p></section>';
  }
  function detailsSheet() {
    var g = state.g;
    sheet('<h2>Details</h2><form id="dForm" novalidate>' + detailFields({ title: g.title, when: g.when, expect: g.expect, take: g.take, plate: g.plate }, Object.keys(g.bakers).length) +
      '<div id="formErr"></div><button class="btn block" type="submit">Save</button></form>', function (root) {
      var f = onSubmit(root, 'dForm', function (form) { var d = detailsOf(form); d.t = 'details'; run(d, 'Saved.'); });
      wireSum(f);
    });
  }
  function qrSheet() {
    if (state.demo) { toast(DEMO_OFF); return; }
    sheet('<h2>The swap’s link</h2><p class="muted">Point a baker’s camera at it. It opens this sheet.</p>' + (QR ? '<div class="qrbox">' + QR.svg(shareLink(), 'A link to this swap') + '</div>' : ''));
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
    p.then(function (g) { closeSheet(); redraw(); if (then) then(g); if (okMsg) { toast(okMsg); say(okMsg); } })
      .catch(function (err) { showError(err, $('#formErr')); if (err && err.status === 409) reread(); });
  }
  function quick(action, okMsg, then) {
    var p;
    try { p = send(action); } catch (err) { redraw(); showError(err); return; }
    p.then(function () { closeSheet(true); redraw(); if (then) then(); if (okMsg) { toast(okMsg); say(okMsg); } }).catch(function (err) { redraw(); showError(err); if (err && err.status === 409) reread(); });
  }
  function onSubmit(root, id, fn) { var f = $('#' + id, root); f.addEventListener('submit', function (e) { e.preventDefault(); fn(f); }); return f; }

  /* ---------------- sharing ---------------- */

  function copy(text, ok) {
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(function () { toast(ok); }, function () { toast('Could not copy - select it and copy by hand.', 5000); });
    else toast('Could not copy - select it and copy by hand.', 5000);
  }
  function shareOut(text) {
    if (navigator.share) navigator.share({ text: text }).catch(function () { /* closed */ });
    else copy(text, 'Copied.');
  }

  /* ---------------- the example ---------------- */

  function startDemo(role, party) {
    clearTimeout(pollTimer);
    state.demo = { doc: D.build(party), role: role || 'host', party: Boolean(party) }; state.link = null; state.tick = 0; state.offline = false;
    demoView();
    state.view = party ? 'vote' : 'swap';
    history.replaceState(null, '', BASE + '#try');
    draw(); scrollTo(0, 0);
  }
  /** The same example from the other side - what was tapped so far stays. */
  function swapDemo() {
    state.demo.role = state.demo.role === 'host' ? 'guest' : 'host';
    closeSheet(true); demoView(); draw(); scrollTo(0, 0);
  }

  /* ---------------- the account (only for your own second phone) ---------------- */

  function loadMe() {
    return api('GET', 'api/me').then(function (me) { state.me = me; drawTop(); return me; })
      .catch(function () { state.me = { signedIn: false }; drawTop(); return state.me; });
  }
  function drawTop() { $('#acct').textContent = signedIn() ? 'Account' : 'Sign in'; }
  /** Signed in: keep the swaps this phone started on the account, and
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
    }).catch(function () { /* the phone's own list of swaps stands */ });
  }
  var FREE_LINE = 'Dozen is free with no account, and the other bakers never need one. A free account does one thing: the swaps you start open on your other phone. One account works across every app on this site.';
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
    sheet('<h2>Account</h2><p class="small muted">' + esc(state.me.email) + '</p><p class="small">The swaps you start are filed on this account, so they open on your other phone when you sign in there. Nobody else ever sees this address.</p>' +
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
  function flip(el) { var on = el.getAttribute('aria-pressed') !== 'true'; el.setAttribute('aria-pressed', String(on)); return on; }
  function voteTap(el) {
    var bid = el.dataset.bid, on = el.getAttribute('aria-pressed') !== 'true';
    quick({ t: 'vote', for: on ? bid : '' }, '', function () {
      var msg = on ? 'Your vote is in.' : 'Vote taken back.';
      toast(msg); say(msg);
      var again = $('.tick[data-bid="' + bid + '"]'); if (again) try { again.focus({ preventScroll: true }); } catch (e) { /* ignore */ }
    });
  }
  function phaseTap(to) {
    var s = st();
    if (to === 'done' && !confirm('Announce it? ' + s.voted + ' of ' + s.voters + ' have voted, and the vote closes.')) return;
    if (to === 'plan' && !confirm('Call the vote off? The votes so far are thrown away.')) return;
    quick({ t: 'phase', to: to }, to === 'vote' ? 'The vote is open - every baker’s phone says so.' : to === 'done' ? '' : 'Called off.', function () { if (to !== 'plan') { state.view = 'vote'; draw(); scrollTo(0, 0); } });
  }
  document.addEventListener('click', function (e) {
    var el = e.target.closest('[data-act]'); if (!el) return;
    var a = el.dataset.act, id = el.dataset.id, g = state.g, bid = el.dataset.bid;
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
    else if (a === 'demoswap') swapDemo();
    else if (a === 'demoparty') startDemo(state.demo.role, !state.demo.party);
    else if (a === 'open') enter(id);
    else if (a === 'openjoin') { var m = state.join[Number(el.dataset.n)]; if (m) enterJoin({ id: m.id, k: m.k, me: m.me }); }
    else if (a === 'seg') { pressIn(el); $('input[type=hidden]', el.closest('.field')).value = el.dataset.v; }
    else if (a === 'baker') bakerSheet(bid);
    else if (a === 'cookie') { state.ideas = 0; cookieSheet(bid); }
    else if (a === 'recipe') recipeSheet(bid);
    else if (a === 'rename') nameSheet(bid, false);
    else if (a === 'add') nameSheet('', true);
    else if (a === 'al') { if (flip(el)) $('.gbtn[data-act="alnone"]', el.parentNode).setAttribute('aria-pressed', 'false'); }
    else if (a === 'alnone') { if (flip(el)) $$('.gbtn[data-act="al"]', el.parentNode).forEach(function (x) { x.setAttribute('aria-pressed', 'false'); }); }
    else if (a === 'idea') {
      // The usual recipe's contents are a start, for the baker to correct.
      var idea = C.IDEAS[Number(el.dataset.n)], f = $('#cForm');
      if (idea && f) {
        f.cookie.value = idea[0];
        $$('.gbtn[data-act="al"]', f).forEach(function (x) { x.setAttribute('aria-pressed', String(idea[1].indexOf(x.dataset.k) >= 0)); });
        $('.gbtn[data-act="alnone"]', f).setAttribute('aria-pressed', 'false');
        say(idea[0] + '. Usually holds ' + C.listOf(idea[1].map(function (k) { return C.allergenOf(k)[1].toLowerCase(); }), 8) + ' - check your own recipe.');
      }
    }
    else if (a === 'moreideas') { state.ideas++; var box = $('#ideasBox'); if (box) box.innerHTML = ideasHtml(); }
    else if (a === 'unpick') { if (confirm('Give this cookie up? Somebody else can then take it.')) run({ t: 'cookie', bid: bid, cookie: '', al: [], said: false, yield: 0, note: '' }, 'Given up.'); }
    else if (a === 'remove') {
      var mine = g.me === bid;
      if (confirm(mine ? 'Leave the swap? Your cookie goes back on the shelf.' : 'Take ' + g.bakers[bid].name + ' off the sheet?')) run({ t: 'remove', bid: bid }, mine ? 'You have left the swap.' : 'Taken off.', function () {
        if (mine && state.link) { state.link.me = ''; remember(state.g); }
      });
    }
    else if (a === 'avoid') { flip(el); state.prefs.avoid = $$('.gbtn[data-act="avoid"][aria-pressed="true"]').map(function (x) { return x.dataset.k; }); savePrefs(); redraw(); }
    else if (a === 'vote') voteTap(el);
    else if (a === 'phase') phaseTap(el.dataset.to);
    else if (a === 'details') detailsSheet();
    else if (a === 'copyinvite') { if (state.demo) toast(DEMO_OFF); else copy(C.inviteText(g, shareLink()), 'Invitation copied - paste it in the group chat.'); }
    else if (a === 'copylink') { if (state.demo) toast(DEMO_OFF); else copy(shareLink(), 'Link copied.'); }
    else if (a === 'sharelink') { if (state.demo) toast(DEMO_OFF); else shareOut(C.inviteText(g, shareLink())); }
    else if (a === 'qr') qrSheet();
    else if (a === 'relink') { if (state.demo) toast(DEMO_OFF); else if (confirm('Replace the link? The old one stops working at once - everyone needs the new one.')) quick({ t: 'relink' }, 'New link made - send it again.'); }
    else if (a === 'copysheet') copy(C.sheetText(g), 'Sheet copied.');
    else if (a === 'copybook') copy(C.bookText(g), 'Recipes copied.');
    else if (a === 'copyrecipe') { var rb = g.bakers[bid]; if (rb) copy(rb.cookie + ' - ' + rb.name + '\n' + rb.recipe, 'Recipe copied.'); }
    else if (a === 'print') { closeSheet(true); if (state.view !== 'table') { state.view = 'table'; draw(); } window.print(); }
    else if (a === 'delete') {
      if (state.demo) { toast(DEMO_OFF); return; }
      if (confirm('Delete this swap for good? The link stops working for everyone.')) api('DELETE', 'api/h/' + encodeURIComponent(g.id)).then(function () { forgetLocal(g.id); state.g = null; go('home'); toast('Deleted.'); }).catch(function (er) { showError(er); });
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
  if (C.parseJoin(h0) || h0 === 'try' || h0 === 'new') route();
  else if (state.prefs.cur && h0 !== 'home') enter(state.prefs.cur, TABS.indexOf(h0) >= 0 ? h0 : state.prefs.tab);
  else if (!state.list.length && state.join.length && h0 !== 'home') enterJoin({ id: state.join[0].id, k: state.join[0].k, me: state.join[0].me }, TABS.indexOf(h0) >= 0 ? h0 : '');
  else route();
})();
