/* Perch - the page. Where the elf goes tonight: an idea for every night
 * up to Christmas Eve, a tick both grown-ups can see, and a way out on the
 * morning nobody moved it.
 *
 * Every rule is PerchCore's (perch-core.js): the page draws what the server
 * sent this phone and asks the server to change it. The example ("See one
 * mid-December") runs the SAME rules on a made-up household held in memory
 * - nothing in it is sent anywhere.
 *
 * Views: home, new, and inside a plan four tabs:
 *   tonight  tonight's idea, "Moved it", another idea; in the morning, what
 *            to say if nobody moved it
 *   plan     every night to Christmas Eve; lock, swap, write your own
 *   ideas    what is in the house, and every idea that fits it
 *   more     the household's link, the details, hiding the screen
 *
 * "Tonight" is this phone's own clock (PerchCore.whenOf): before 5am it is
 * still last night; until noon it is the morning after.
 *
 * Every URL is relative to BASE (the lab mounts the app under /perch/).
 * No inline script, no handler attribute, no style attribute: one click
 * listener reads data-act. A change needs a signal - changes are not saved
 * up for later, and the page says so.
 */
(function () {
  'use strict';

  var C = window.PerchCore;
  var D = window.PerchDemo;
  var S = window.PerchStore;
  var QR = window.PerchQR;
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  var BASE = new URL('.', document.baseURI).pathname;
  var HERE = location.origin + BASE;
  var esc = C.esc, plural = C.plural;
  var POLL_MS = 8000;
  var TABS = S.TABS;
  var IDEA_COUNT = C.IDEAS.length;
  var OFFLINE = 'A tick needs a signal - changes are not saved up for later.';
  var DEMO_OFF = 'In the example that is switched off.';
  var PRIVACY = 'Perch keeps two first names - yours and the elf’s - what is in the house and the plan. It never asks about your children, and never for an email, a phone number or an address.';
  var TICK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4.500 12.500l5 5 10-11"/></svg>';
  var ROUND = '<svg viewBox="0 0 28 28" aria-hidden="true"><circle cx="14" cy="14" r="11"/><path class="mk" d="M8.500 14.500l3.700 3.700 7.300-8.200"/></svg>';

  var real = S.local();
  var state = {
    me: null, view: 'home', g: null, demo: null, link: null,
    list: real.getList(), join: real.getJoin(), prefs: real.getPrefs(),
    offline: false, stale: false, just: false, tick: 0, exc: 0, all: false,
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
  /** Which night this phone's clock means, and whether it is the morning
   *  after. The example is always the evening (or morning) of its own day. */
  function clock() {
    if (state.demo) return { night: D.TONIGHT, morning: Boolean(state.demo.morning) };
    var d = new Date();
    return C.whenOf(d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'), d.getHours());
  }
  function st() { return C.state(state.g, clock().night); }
  function remember(g) {
    if (g.role === 'host') {
      state.list = [{ id: g.id, title: g.title }].concat(state.list.filter(function (x) { return x.id !== g.id; }));
      real.putList(state.list); state.list = real.getList();
      state.prefs.cur = g.id; savePrefs();
    } else if (state.link) {
      var l = state.link;
      state.join = [{ id: l.id, k: l.k, title: g.title }].concat(state.join.filter(function (x) { return x.id !== l.id; }));
      real.putJoin(state.join); state.join = real.getJoin();
    }
    real.putLast(g, Date.now());
  }
  function forgetLocal(id, partner) {
    if (partner) { state.join = state.join.filter(function (x) { return x.id !== id; }); real.putJoin(state.join); }
    else {
      state.list = state.list.filter(function (x) { return x.id !== id; }); real.putList(state.list);
      if (state.prefs.cur === id) { state.prefs.cur = ''; savePrefs(); }
    }
    var last = real.getLast(); if (last && last.g.id === id) real.clearLast();
  }

  /* ---------------- the plan on screen ---------------- */

  var pollTimer = null;
  function inside() { return Boolean(state.g && TABS.indexOf(state.view) >= 0); }
  function wantPoll() { return Boolean(inside() && !state.demo && document.visibilityState === 'visible'); }
  function schedulePoll(ms) { clearTimeout(pollTimer); if (wantPoll()) pollTimer = setTimeout(poll, ms === undefined ? POLL_MS : ms); }
  function path() { var g = state.g; return (g.role === 'host' ? 'api/h/' : 'api/s/') + encodeURIComponent(g.id); }
  function keyHeader() { return state.g.role === 'partner' && state.link ? { 'X-Perch-Link': state.link.k } : null; }
  /** The page's one moment: the last night has just been ticked. */
  function mark(before, g) { if (!C.state(before, '').finished && C.state(g, '').finished) state.just = true; }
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
      forgetLocal(id, state.g.role === 'partner');
      state.g = null; state.link = null; closeSheet(true); go('home'); toast('That plan isn’t here any more.', 4500);
    }
  }
  function show(g, tab) {
    adopt(g);
    state.view = TABS.indexOf(tab) >= 0 ? tab : 'tonight';
    state.prefs.tab = state.view; savePrefs();
    history.replaceState(null, '', BASE + '#' + state.view);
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
  /** The household's link: the key goes in a header, and comes out of the
   *  address bar as soon as it has been read. */
  function enterJoin(link, tab) {
    state.demo = null; state.link = link; state.g = null;
    history.replaceState(null, '', BASE + '#tonight');
    return api('GET', 'api/s/' + encodeURIComponent(link.id), null, { 'X-Perch-Link': link.k }).then(function (r) { state.offline = false; show(r.g, tab); }).catch(function (err) {
      if (err && err.status === 404) { forgetLocal(link.id, true); state.link = null; state.view = 'home'; history.replaceState(null, '', BASE + '#home'); draw(); toast('That link doesn’t open a plan any more - ask for a new one.', 6000); return; }
      var last = real.getLast();
      if (err instanceof TypeError && last && last.g.id === link.id && last.g.role === 'partner') { state.offline = true; show(last.g, tab); return; }
      state.link = null; state.view = 'home'; draw(); showError(err);
    });
  }
  function demoView() { state.g = C.view(state.demo.doc, state.demo.role); }

  /** One change, through the same door the server has - or, in the
   *  example, run on the made-up household. Resolves once state.g is the
   *  new copy. */
  function ctx() {
    var host = state.g.role === 'host';
    return {
      now: nowMs(), role: state.g.role, who: state.demo ? (host ? 'Ada' : 'Chidi') : (host ? state.g.host.name : state.prefs.name),
      seed: dice(2147483647), keys: [C.newKey(dice)],
    };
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
    var body = { action: action };
    if (before.role === 'partner') body.by = state.prefs.name;
    return api('POST', path() + '/act', body, keyHeader()).then(function (r) { state.offline = false; adopt(r.g); mark(before, r.g); return r.g; });
  }

  /* ---------------- routing ---------------- */

  function go(view) { history.pushState(null, '', BASE + '#' + view); route(); scrollTo(0, 0); }
  function route() {
    var h = location.hash.replace(/^#/, '');
    var link = C.parseJoin(h);
    if (link) { enterJoin(link); return; }
    if (h === 'try') { if (!state.demo) startDemo(); else { state.view = 'tonight'; draw(); } return; }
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
    var main = $('#main'), tabs = inside(), hidden = Boolean(state.prefs.hide && tabs);
    $('#tabbar').hidden = !tabs || hidden; $('#topnav').hidden = !tabs || hidden; $('#hideBtn').hidden = !tabs || hidden;
    $('#acct').hidden = hidden; $('.lablink').hidden = hidden;
    $$('[data-tab]').forEach(function (b) { if (b.dataset.tab === state.view && tabs) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); });
    main.className = 'wrap' + (state.view === 'new' ? ' narrow' : '');
    var html;
    if (hidden) html = decoyHtml();
    else if (state.view === 'new') html = newHtml();
    else if (tabs) {
      var s = st();
      html = headHtml(s) + (state.view === 'tonight' ? tonightHtml(s) : state.view === 'plan' ? planHtml(s) : state.view === 'ideas' ? ideasHtml(s) : moreHtml(s));
    } else html = homeHtml();
    main.innerHTML = html;
    state.just = false;
    if (state.view === 'new' && !hidden) wireNew();
    // The tab's title never says what this is: it sits where anyone can read it.
    document.title = hidden ? 'Shopping list' : 'Perch';
  }
  function ribbon() {
    if (state.demo) {
      var host = state.demo.role === 'host';
      return '<div class="ribbon"><b>An example with a made-up family</b> - tap anything, nothing is sent. It is ' + (state.demo.morning ? 'the morning of' : 'the evening of') + ' Tuesday, December 8, and you are ' + (host ? 'Ada, who started the plan' : 'Chidi, who was sent the household’s link') + '. <span class="btn-row mt8"><button class="link-btn" type="button" data-act="demoswap">See it as ' + (host ? 'Chidi' : 'Ada') + '</button> <button class="link-btn" type="button" data-act="demomorning">' + (state.demo.morning ? 'Back to the evening' : 'See the morning after') + '</button> <button class="link-btn" type="button" data-act="new">Start your own</button></span></div>';
    }
    if (state.offline) return '<div class="ribbon" role="status">You look offline - this is the last copy this phone saw. ' + esc(OFFLINE) + '</div>';
    return '';
  }
  function chip(kind, label) { return '<span class="chip ' + kind + '">' + esc(label) + '</span>'; }
  function elfName() { return state.g.elf || 'the elf'; }
  function ElfName() { return state.g.elf || 'The elf'; }
  function headHtml(s) {
    var g = state.g;
    return ribbon() + '<div class="g-head"><h1>' + esc(g.title) + '</h1><p class="sub">' + esc(C.leftText(s)) + ' · ' + s.done + ' of ' + s.n + ' moved</p></div>';
  }
  /** How far through: an SVG, its width an attribute. */
  function meter(part, whole) {
    var w = whole > 0 ? Math.max(0, Math.min(100, Math.round(part / whole * 100))) : 0;
    return '<svg class="meter" viewBox="0 0 100 4" preserveAspectRatio="none" aria-hidden="true"><rect class="track" width="100" height="4" rx="2"/><rect class="fill" width="' + w + '" height="4" rx="2"/></svg>';
  }
  function timeOf(ms) { try { return new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }); } catch (e) { return ''; } }
  /** The decoy: small feet on the stairs. Nothing on it says what the app
   *  is, and it stays put through a reload. */
  function decoyHtml() {
    return '<div class="g-head"><h1>Shopping list</h1><p class="sub">' + C.DECOY.length + ' things</p></div><ul class="list mt16">' + C.DECOY.map(function (x) {
      return '<li class="row"><div class="item"><button class="tick" type="button" data-act="decoytick" aria-pressed="false" aria-label="' + esc(x) + '">' + ROUND + '</button><span class="grow"><span class="t">' + esc(x) + '</span></span></div></li>';
    }).join('') + '</ul><div class="addbar"><button class="btn ghost" type="button" data-act="unhide">Done shopping</button></div>';
  }

  /* ---------------- home and new ---------------- */

  function homeHtml() {
    var list = state.list.length ? '<section class="section"><h2>Your plans</h2><ul class="list mt8">' + state.list.map(function (g) {
      return '<li><button class="item" type="button" data-act="open" data-id="' + esc(g.id) + '"><span class="grow"><span class="t">' + esc(g.title) + '</span><br><span class="s">You started it</span></span><span class="tag" aria-hidden="true">Open</span></button></li>';
    }).join('') + '</ul></section>' : '';
    var join = state.join.length ? '<section class="section"><h2>Plans you share</h2><ul class="list mt8">' + state.join.map(function (m, i) {
      return '<li><button class="item" type="button" data-act="openjoin" data-n="' + i + '"><span class="grow"><span class="t">' + esc(m.title) + '</span><br><span class="s">Opened from the household’s link</span></span><span class="tag" aria-hidden="true">Open</span></button></li>';
    }).join('') + '</ul></section>' : '';
    return '<section class="hero"><h1>Where does the elf go tonight?</h1>' +
      '<p class="lede">It is 10pm, the children are asleep, and the elf is exactly where it was this morning. Perch has an idea for every night up to Christmas Eve - from what is actually in your house - and a tick both grown-ups can see, so nobody lies awake wondering who moved it.</p>' +
      '<div class="btn-row"><button class="btn" type="button" data-act="new">Plan our nights</button><button class="btn ghost" type="button" data-act="demo">See one mid-December</button></div></section>' + list + join +
      '<section class="section"><h2>How it works</h2><ol class="steps">' +
      '<li><span class="n">1</span><div><h3>Tick what is in the house</h3><p class="muted mb0">Toilet roll, tape, toy cars, a tree. Every night gets one of ' + IDEA_COUNT + ' hand-written ideas you can actually do - 30 seconds on a school night, something bigger on a Saturday, nothing twice.</p></div></li>' +
      '<li><span class="n">2</span><div><h3>Move it, tick it</h3><p class="muted mb0">Send one link to the other grown-up. Whoever moves the elf taps “Moved it”, and the other phone says so.</p></div></li>' +
      '<li><span class="n">3</span><div><h3>Forgot? There is a way out</h3><p class="muted mb0">The morning after, Perch has something to say - “it was too foggy to fly” - and a ten-second save.</p></div></li>' +
      '</ol></section>' +
      '<section class="section"><p class="small muted">Small feet on the stairs? “Hide” turns the screen into a shopping list, and the tab is only ever called Perch.</p><p class="small muted">Free, with no sign-in and no app to install. ' + esc(PRIVACY) + ' A plan nobody touches for ' + C.LIMITS.keepDays + ' days deletes itself.</p></section>';
  }
  /** What is in the house, as toggles. */
  function picksHtml(have) {
    return '<div class="picks" role="group" aria-label="What is in the house">' + C.PROPS.map(function (p) {
      return '<button class="gbtn" type="button" data-act="pick" data-k="' + p[0] + '" aria-pressed="' + (have.indexOf(p[0]) >= 0) + '">' + esc(p[1]) + '</button>';
    }).join('') + '</div>';
  }
  function picked(root) { return $$('.gbtn[aria-pressed="true"]', root).map(function (b) { return b.dataset.k; }); }
  function segHtml(name, opts, cur, lbl) {
    return '<div class="field"><span id="' + name + 'Lbl">' + esc(lbl) + '</span><div class="seg" role="group" aria-labelledby="' + name + 'Lbl">' + opts.map(function (o) {
      return '<button type="button" data-act="seg" data-v="' + o[0] + '" aria-pressed="' + (o[0] === cur) + '">' + esc(o[1]) + '</button>';
    }).join('') + '</div><input type="hidden" name="' + name + '" value="' + esc(cur) + '"><p class="small muted mt8 mb0" data-hint="' + name + '">' + esc(name === 'pace' ? C.PACE_HINT[cur] : '') + '</p></div>';
  }
  function newHtml() {
    var w = clock(), season = C.seasonOf(w.night);
    if (!season.ok) {
      return '<h1>Not just yet</h1><p class="lede mt8">Perch plans the nights from mid-November to Christmas Eve. Come back then - or see how a December looks.</p><div class="btn-row mt24"><button class="btn" type="button" data-act="demo">See one mid-December</button></div>';
    }
    var nights = C.daysOf(w.night, season.end).length;
    return '<h1>Plan our nights</h1><p class="lede mt8">' + (nights === 1 ? 'One night left: tonight' : nights + ' nights, tonight to Christmas Eve') + '. No sign-in; this phone keeps it.</p>' +
      '<form id="newForm" class="mt24" novalidate><label class="field"><span>Your first name</span><input class="input" name="name" maxlength="' + C.LIMITS.name + '" value="' + esc(state.prefs.name) + '" autocomplete="given-name" required></label>' +
      '<label class="field"><span>The elf’s name (optional)</span><input class="input" name="elf" maxlength="' + C.LIMITS.elf + '" placeholder="Pip" autocomplete="off"></label>' +
      segHtml('pace', C.PACES, 'mix', 'How much effort?') +
      '<h2 class="mt24 mb16">What is in the house?</h2><p class="small muted hint">Tap what you have. An idea is only offered if you have everything it needs.</p>' + picksHtml(C.COMMON) +
      '<div id="formErr"></div><button class="btn block" type="submit">Plan the nights</button></form>' +
      '<p class="small muted mt16">' + esc(PRIVACY) + '</p>';
  }
  function wireNew() {
    var f = $('#newForm'); if (!f) return;
    f.addEventListener('submit', function (e) {
      e.preventDefault();
      var err = $('#formErr'), body = { name: f.name.value, elf: f.elf.value, pace: f.pace.value, have: picked(f), from: clock().night };
      try {
        if (!C.cleanName(body.name)) throw C.fail(400, 'Type your first name.');
        C.cleanHouse(body);
      } catch (er) { showError(er, err); return; }
      var btn = $('button[type=submit]', f); btn.disabled = true;
      api('POST', 'api/houses', body).then(function (r) {
        state.prefs.name = C.cleanName(body.name); savePrefs();
        state.link = null; show(r.g, 'tonight'); syncMine();
        toast('Every night has an idea. Tonight’s is first.', 4500);
      }).catch(function (er) { btn.disabled = false; showError(er, err); });
    });
  }

  /* ---------------- tonight ---------------- */

  function chipsHtml(n) {
    var out = [chip(n.effort === 3 ? 's-acc' : 's-quiet', C.effortLabel(n.effort))];
    n.needs.forEach(function (x) { out.push(chip('', x)); });
    if (n.mess) out.push(chip('s-wait', 'A little to clear up'));
    if (n.lock) out.push(chip('s-quiet', 'Locked'));
    return '<div class="chips">' + out.join('') + '</div>';
  }
  function noteHtml(n) {
    return n.note ? '<div class="noteline"><p class="k">A note from ' + esc(elfName()) + ', if you like - copy it out by hand</p><p class="q">' + esc(n.note) + '</p><button class="btn small ghost noprint" type="button" data-act="copynote" data-day="' + n.day + '">Copy</button></div>' : '';
  }
  /** One night's idea, in full. */
  function ideaHtml(n) {
    if (!n.set) return '<p class="big">Nothing planned.</p>';
    return '<h2 class="what">' + esc(n.title) + '</h2><p class="how">' + esc(n.how) + '</p>' + (n.idea ? chipsHtml(n) : (n.lock ? '<div class="chips">' + chip('s-quiet', 'Locked') + '</div>' : '')) + noteHtml(n);
  }
  function rescueHtml(s) {
    var n = s.last;
    return '<section class="card rescue" aria-label="This morning"><p class="k">This morning</p><h2>Did ' + esc(elfName()) + ' move last night?</h2>' +
      '<p class="muted">' + esc(C.dayWords(n.day, true)) + ' isn’t ticked' + (n.set ? ' - the plan was “' + esc(n.idea ? n.title : n.own) + '”' : '') + '.</p>' +
      '<div class="noteline"><p class="k">If it didn’t, say this</p><p class="q">' + esc(C.excuse(state.g, state.exc)) + '</p><button class="btn small ghost" type="button" data-act="excuse">Another line</button></div>' +
      '<p class="small muted mt16">Or the ten-second save: “let’s look again after breakfast” - and move it while teeth are being brushed.</p>' +
      '<div class="btn-row mt8"><button class="btn ghost" type="button" data-act="done" data-day="' + n.day + '" data-on="1">It did move - tick it</button></div></section>';
  }
  function tonightHtml(s) {
    var w = clock(), html = '';
    if (s.finished || s.over) {
      return '<div class="fin' + (state.just ? ' just' : '') + '"><div class="bow">' + TICK + '</div><p class="k">' + (s.finished ? 'Home for another year' : 'Christmas Eve has passed') + '</p><p class="how">' + esc(ElfName()) + ' moved on ' + s.done + ' of ' + plural(s.n, 'night') + '. Well done - that is a lot of bedtimes. See you next November.</p></div>';
    }
    if (s.before) {
      var first = s.nights[0];
      return '<section class="card now"><p class="k">Starts ' + esc(C.dayWords(first.day, true)) + '</p>' + ideaHtml(first) + '<div class="btn-row mt16"><button class="btn ghost" type="button" data-act="night" data-day="' + first.day + '">Change it</button></div></section>';
    }
    var n = s.now;
    if (w.morning && s.last && s.last.missed) html += rescueHtml(s);
    html += '<section class="card now" aria-label="Tonight"><p class="k">' + (n.last ? 'The last night' : 'Tonight') + ' · ' + esc(C.dayWords(n.day)) + '</p>' + ideaHtml(n);
    if (n.done) {
      html += '<p class="moved" role="status">' + TICK + '<span>Moved' + (n.by ? ' by ' + esc(n.by) : '') + (state.demo ? '' : ' at ' + esc(timeOf(n.done))) + '. Sleep well.</span></p><div class="btn-row"><button class="btn small ghost" type="button" data-act="done" data-day="' + n.day + '" data-on="">Not moved after all</button></div>';
    } else if (!n.set) {
      html += '<div class="btn-row mt16"><button class="btn" type="button" data-act="swap" data-day="' + n.day + '">Give me an idea</button><button class="btn ghost" type="button" data-act="night" data-day="' + n.day + '">Write my own</button></div>';
    } else {
      html += '<div class="btn-row mt16"><button class="btn" type="button" data-act="done" data-day="' + n.day + '" data-on="1">Moved it</button><button class="btn ghost" type="button" data-act="swap" data-day="' + n.day + '">Another idea</button>' +
        (n.effort > 1 ? '<button class="btn ghost" type="button" data-act="swap" data-day="' + n.day + '" data-effort="1">Something quicker</button>' : '') +
        '<button class="btn ghost" type="button" data-act="night" data-day="' + n.day + '">Change it</button></div>';
    }
    html += '</section>';
    if (!w.morning && s.last && s.last.missed) html += '<p class="small muted mt16">Last night isn’t ticked. <button class="link-btn" type="button" data-act="done" data-day="' + s.last.day + '" data-on="1">It did move</button></p>';
    if (s.next) html += '<section class="section"><h2>Tomorrow</h2><ul class="list mt8">' + nightRow(s.next, true) + '</ul></section>';
    html += '<section class="section"><p class="k small muted">' + s.done + ' of ' + s.n + ' nights moved</p>' + meter(s.done, s.n) + '</section>';
    return html + '<p class="small muted mt24">Small feet on the stairs? Tap <b>Hide</b> at the top: the screen turns into a shopping list.</p>';
  }

  /* ---------------- the plan ---------------- */

  function nightSub(n) {
    var bits = [];
    if (n.done) bits.push('Moved' + (n.by ? ' by ' + n.by : ''));
    else if (n.missed) bits.push('Not ticked');
    if (!n.done && n.idea) bits.push(C.effortLabel(n.effort));
    if (n.lock) bits.push('locked');
    return bits.join(' · ');
  }
  function nightRow(n, plain) {
    var name = n.set ? (n.idea ? n.title : n.own) : 'Nothing yet';
    var who = '<button class="who" type="button" data-act="night" data-day="' + n.day + '"><span class="grow"><span class="s num">' + esc(C.dayWords(n.day)) + (n.tonight ? ' · tonight' : '') + '</span><br><span class="t">' + esc(name) + '</span>' + (nightSub(n) ? '<br><span class="s">' + esc(nightSub(n)) + '</span>' : '') + '</span>' + (n.weekend && !n.done ? '<span class="tag" aria-hidden="true">Weekend</span>' : '') + '</button>';
    if (plain) return '<li class="row"><div class="item">' + who + '</div></li>';
    return '<li class="row' + (n.done ? ' given' : '') + (n.tonight ? ' cur' : '') + '"><div class="item"><button class="tick" type="button" data-act="done" data-day="' + n.day + '" data-on="' + (n.done ? '' : '1') + '" aria-pressed="' + Boolean(n.done) + '" aria-label="' + esc(C.dayWords(n.day, true)) + ': ' + (n.done ? 'moved - tap to undo' : 'mark as moved') + '">' + ROUND + '</button>' + who + '</div></li>';
  }
  function planHtml(s) {
    var from = planFrom(s);
    return '<ul class="list mt16">' + s.nights.map(function (n) { return nightRow(n); }).join('') + '</ul>' +
      '<div class="addbar noprint">' + (from ? '<button class="btn ghost" type="button" data-act="replan">Deal the rest again</button>' : '') + '<button class="btn ghost" type="button" data-act="print">Print</button><button class="btn ghost" type="button" data-act="copyplan">Copy as text</button></div>' +
      '<p class="small muted mt16">“Deal the rest again” gives every night from tonight a new idea - except the nights you have locked or already ticked.</p>';
  }
  /** The first night a re-deal would touch - or '' once it is all over. */
  function planFrom(s) { return s.over || s.finished ? '' : (s.before ? state.g.start : clock().night); }
  function nightSheet(day) {
    var s = st(), n = s.nights.filter(function (x) { return x.day === day; })[0]; if (!n) return;
    var future = !s.over && clock().night && day > clock().night;
    var html = '<h2>' + esc(C.dayWords(day, true)) + '</h2>' + (n.last ? '<p class="muted">The last night: a goodbye.</p>' : '') + '<div class="card now inner">' + ideaHtml(n) + '</div>';
    if (n.done) {
      html += '<p class="muted mt16">Moved' + (n.by ? ' by ' + esc(n.by) : '') + '. Untick it to change the idea.</p><button class="btn ghost block" type="button" data-act="done" data-day="' + day + '" data-on="" data-close="1">Not moved after all</button>';
    } else {
      html += '<h3>A different idea</h3><div class="btn-row"><button class="btn small ghost" type="button" data-act="swap" data-day="' + day + '" data-stay="1">Another</button>' +
        (n.last ? '' : C.EFFORTS.map(function (e) { return '<button class="btn small ghost" type="button" data-act="swap" data-day="' + day + '" data-effort="' + e[0] + '" data-stay="1">' + esc(e[1]) + '</button>'; }).join('')) + '</div>' +
        '<div id="formErr"></div>' +
        '<form id="ownForm" novalidate><label class="field mt16"><span>Or your own idea, in your words</span><input class="input" name="text" maxlength="' + C.LIMITS.own + '" value="' + esc(n.own) + '" placeholder="Riding the dog’s back" autocomplete="off"></label><button class="btn small ghost" type="submit">Use mine</button></form>' +
        '<div class="btn-row mt16">' + (future ? '' : '<button class="btn small" type="button" data-act="done" data-day="' + day + '" data-on="1" data-close="1">Moved it</button>') +
        (n.set ? '<button class="btn small ghost" type="button" data-act="lock" data-day="' + day + '" data-on="' + (n.lock ? '' : '1') + '">' + (n.lock ? 'Unlock' : 'Lock this night') + '</button>' : '') + '</div>' +
        '<p class="small muted mt8">Locked, a night keeps its idea when you deal the rest again.</p>';
    }
    sheet(html, function (root) {
      var f = $('#ownForm', root);
      if (f) f.addEventListener('submit', function (e) { e.preventDefault(); run({ t: 'own', day: day, text: f.text.value }, 'Saved.'); });
    });
  }

  /* ---------------- ideas ---------------- */

  function ideasHtml() {
    var g = state.g, lib = C.library(g), fits = lib.filter(function (i) { return i.ok; }), rows = state.all ? lib : fits;
    return '<section class="section first"><h2>What is in the house</h2><p class="small muted mt8 mb16">Tap to change. Ideas that need something you don’t have are never dealt.</p>' + picksHtml(g.have).replace(/data-act="pick"/g, 'data-act="have"') + '</section>' +
      '<section class="section"><div class="seg" role="group" aria-label="Which ideas"><button type="button" data-act="filter" data-v="" aria-pressed="' + !state.all + '">Fits the house (' + fits.length + ')</button><button type="button" data-act="filter" data-v="1" aria-pressed="' + Boolean(state.all) + '">All ' + lib.length + '</button></div>' +
      '<ul class="list mt8">' + rows.map(function (i) {
        var sub = [C.effortLabel(i.effort)];
        if (i.bye) sub.push('a goodbye');
        if (!i.ok) sub.push('needs ' + C.listOf(i.missing.map(function (x) { return x.toLowerCase(); }), 3));
        if (i.used) sub.push('on ' + C.dayWords(i.used));
        return '<li><button class="item" type="button" data-act="idea" data-k="' + i.k + '"><span class="grow"><span class="t">' + esc(i.title) + '</span><br><span class="s">' + esc(sub.join(' · ')) + '</span></span>' + (i.used ? '<span class="tag" aria-hidden="true">In the plan</span>' : '') + '</button></li>';
      }).join('') + '</ul></section>';
  }
  function ideaSheet(k) {
    var g = state.g, s = st(), i = C.library(g).filter(function (x) { return x.k === k; })[0]; if (!i) return;
    var tonight = clock().night;
    var open = s.nights.filter(function (n) { return !n.done && n.last === i.bye && (!tonight || n.day >= tonight || s.before); });
    var n = { day: '', title: i.title, how: i.how, note: '', needs: i.needs, effort: i.effort, mess: i.mess, lock: false, idea: i.k, set: true };
    sheet('<h2>' + esc(i.title) + '</h2><p class="how">' + esc(i.how) + '</p>' + chipsHtml(n) + (i.note ? '<div class="noteline"><p class="k">A note from ' + esc(elfName()) + '</p><p class="q">' + esc(i.note) + '</p></div>' : '') +
      (!i.ok ? '<p class="caution mt16">You would need ' + esc(C.listOf(i.missing.map(function (x) { return x.toLowerCase(); }))) + '.</p>' : '') +
      (i.used ? '<p class="muted mt16">Already in the plan, on ' + esc(C.dayWords(i.used, true)) + '.</p>' : '') +
      (open.length ? '<form id="useForm" class="mt16" novalidate><label class="field"><span>Put it on</span><select class="input" name="day">' + open.map(function (x) { return '<option value="' + x.day + '">' + esc(C.dayWords(x.day, true)) + (x.tonight ? ' - tonight' : '') + (x.set ? ' (instead of “' + esc(x.idea ? x.title : 'your own idea') + '”)' : '') + '</option>'; }).join('') + '</select></label><div id="formErr"></div><button class="btn block" type="submit">Use this idea</button></form>'
        : '<p class="muted mt16">' + (i.bye ? 'The last night is already ticked.' : 'There is no open night left to put it on.') + '</p>'), function (root) {
      var f = $('#useForm', root);
      if (f) f.addEventListener('submit', function (e) { e.preventDefault(); run({ t: 'set', day: f.day.value, idea: k }, 'It’s in the plan.'); });
    });
  }

  /* ---------------- more ---------------- */

  function shareLink() { return state.demo ? HERE + '#try' : C.joinLink(HERE, state.g.id, state.g.share); }
  function moreHtml() {
    var g = state.g, host = isHost();
    return (host ? '<section class="section first"><div class="section-title"><h2>Share it with the other grown-up</h2></div>' +
      '<p class="muted">One link for your household. Whoever opens it sees the same plan, can change an idea, and ticks a night off when they have moved ' + esc(elfName()) + ' - so you both know.</p>' +
      '<div class="btn-row"><button class="btn" type="button" data-act="copylink">Copy the link</button><button class="btn ghost" type="button" data-act="sharelink">Share</button><button class="btn ghost" type="button" data-act="qr">Show a QR code</button></div>' +
      '<p class="quietline small muted">Nothing is sent to anyone - you send the link yourself, and not to a phone a child reads. <button class="link-btn" type="button" data-act="relink">Replace the link</button></p></section>'
      : '<section class="section first"><h2>A shared plan</h2><p class="muted">' + esc(g.host.name) + ' started this plan and sent you the household’s link. You can change ideas and tick nights off; ' + esc(g.host.name) + ' keeps its details and its link.</p></section>') +
      '<section class="section"><div class="section-title"><h2>Details</h2>' + (host ? '<button class="btn small ghost" type="button" data-act="details">Edit</button>' : '') + '</div><ul class="list">' +
      '<li><div class="item"><span class="grow"><span class="s">The elf</span><br>' + esc(g.elf || 'No name - “the elf”') + '</span></div></li>' +
      '<li><div class="item"><span class="grow"><span class="s">How much effort</span><br>' + esc(C.paceOf(g.pace)[1]) + ' - ' + esc(C.PACE_HINT[g.pace]) + '</span></div></li>' +
      '<li><div class="item"><span class="grow"><span class="s">Nights</span><br>' + esc(C.dayWords(g.start)) + ' to ' + esc(C.dayWords(g.end)) + '</span></div></li>' +
      '<li><div class="item"><span class="grow"><span class="s">Started by</span><br>' + esc(g.host.name) + (host ? ' - on this phone' + (signedIn() ? ' and your account' : '') : '') + '</span></div></li></ul>' +
      (!host || signedIn() || state.demo ? '' : '<p class="muted">Only this phone and the household’s link can open it. <button class="link-btn" type="button" data-act="account">Sign in (free)</button> to open it on your other phone too.</p>') + '</section>' +
      '<section class="section"><h2>Small feet on the stairs</h2><p class="muted">“Hide” at the top turns this screen into a shopping list, and it stays that way through a reload until you tap “Done shopping”. The tab and the home-screen icon only ever say Perch.</p><div class="btn-row"><button class="btn ghost" type="button" data-act="hide">Hide now</button></div></section>' +
      (host ? '<section class="section"><h2>Finished with it?</h2><div class="btn-row mt8"><button class="btn danger" type="button" data-act="delete">Delete this plan</button></div></section>' : '') +
      '<section class="section"><p class="small muted">' + esc(PRIVACY) + ' A plan nobody touches for ' + C.LIMITS.keepDays + ' days deletes itself.</p></section>';
  }
  function detailsSheet() {
    var g = state.g;
    sheet('<h2>Details</h2><form id="dForm" novalidate><label class="field"><span>The elf’s name (empty for “the elf”)</span><input class="input" name="elf" maxlength="' + C.LIMITS.elf + '" value="' + esc(g.elf) + '" autocomplete="off"></label>' +
      '<label class="field"><span>The plan’s name</span><input class="input" name="title" maxlength="' + C.LIMITS.title + '" value="' + esc(g.title) + '" autocomplete="off"></label>' +
      segHtml('pace', C.PACES, g.pace, 'How much effort?') +
      '<p class="small muted">A new pace is used the next time ideas are dealt - nights already planned keep theirs.</p>' +
      '<div id="formErr"></div><button class="btn block" type="submit">Save</button></form>', function (root) {
      onSubmit(root, 'dForm', function (f) {
        // A title still at its default follows the elf's new name.
        var title = f.title.value.trim() === C.defaultTitle(g.elf) ? '' : f.title.value;
        run({ t: 'details', title: title, elf: f.elf.value, pace: f.pace.value }, 'Saved.');
      });
    });
  }
  function qrSheet() {
    if (state.demo) { toast(DEMO_OFF); return; }
    sheet('<h2>The household’s link</h2><p class="muted">Point the other grown-up’s camera at it. It opens this plan, so show it only to them.</p>' + (QR ? '<div class="qrbox">' + QR.svg(shareLink(), 'A link to this plan') + '</div>' : ''));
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
    p.then(function () { closeSheet(true); redraw(); if (then) then(); if (okMsg) { toast(okMsg); say(okMsg); } }).catch(function (err) { redraw(); showError(err); });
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

  function startDemo(role) {
    clearTimeout(pollTimer);
    state.demo = { doc: D.build(), role: role || 'host', morning: false }; state.link = null; state.tick = 0; state.offline = false; state.exc = 0;
    demoView();
    state.view = 'tonight';
    history.replaceState(null, '', BASE + '#try');
    draw(); scrollTo(0, 0);
  }
  /** The same example from the other side - what was tapped so far stays. */
  function swapDemo() {
    state.demo.role = state.demo.role === 'host' ? 'partner' : 'host';
    closeSheet(true); demoView(); draw(); scrollTo(0, 0);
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
  var FREE_LINE = 'Perch is free with no account, and the other grown-up never needs one. A free account does one thing: the plans you start open on your other phone. One account works across every app on this site.';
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
    sheet('<h2>Account</h2><p class="small muted">' + esc(state.me.email) + '</p><p class="small">The plans you start are filed on this account, so they open on your other phone when you sign in there. Nobody else ever sees this address.</p>' +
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
  /** A partner's first tick asks who they are, so "moved by" can say. */
  function needName(then) {
    if (state.demo || isHost() || state.prefs.name) { then(); return; }
    sheet('<h2>Who is ticking?</h2><p class="muted">Your first name, so the plan can say who moved it.</p><form id="nForm" novalidate><label class="field"><span>Your first name</span><input class="input" name="name" maxlength="' + C.LIMITS.name + '" autocomplete="given-name" required></label><div id="formErr"></div><button class="btn block" type="submit">Carry on</button></form>', function (root) {
      onSubmit(root, 'nForm', function (f) {
        var n = C.cleanName(f.name.value);
        if (!n) { showError(new Error('Type your first name.'), $('#formErr')); return; }
        state.prefs.name = n; savePrefs(); closeSheet(); then();
      });
    });
  }
  function doneTap(el) {
    var day = el.dataset.day, on = Boolean(el.dataset.on), w = clock();
    if (on && w.night && day > w.night && !st().over) { toast('That night hasn’t come yet.'); return; }
    needName(function () {
      quick({ t: 'done', day: day, on: on }, '', function () {
        var s = st(), msg = on ? (s.finished ? 'That’s the last one. Well done.' : (day === w.night ? 'Moved. Sleep well.' : C.dayWords(day) + ' - ticked.')) : C.dayWords(day) + ' - not moved.';
        toast(msg); say(msg);
        var again = $('.tick[data-day="' + day + '"]'); if (again) try { again.focus({ preventScroll: true }); } catch (e) { /* ignore */ }
      });
    });
  }
  function swapTap(el) {
    var day = el.dataset.day, a = { t: 'swap', day: day };
    if (el.dataset.effort) a.effort = Number(el.dataset.effort);
    var p;
    try { p = send(a); } catch (err) { showError(err, el.dataset.stay ? $('#formErr') : null); return; }
    p.then(function () {
      var n = st().nights.filter(function (x) { return x.day === day; })[0];
      if (el.dataset.stay) { state.stale = true; nightSheet(day); } else redraw();
      say(n ? n.title : 'Changed.');
    }).catch(function (err) { showError(err, el.dataset.stay ? $('#formErr') : null); if (err && err.status === 409) reread(); });
  }
  function haveTap(el) {
    el.setAttribute('aria-pressed', String(el.getAttribute('aria-pressed') !== 'true'));
    var have = picked(el.parentNode);
    quick({ t: 'have', have: have }, '');
  }
  document.addEventListener('click', function (e) {
    var el = e.target.closest('[data-act]'); if (!el) return;
    var a = el.dataset.act, id = el.dataset.id, g = state.g;
    if (a === 'home') { e.preventDefault(); if (state.prefs.hide && inside()) return; closeSheet(true); go('home'); }
    else if (a === 'tab') {
      if (g) {
        closeSheet(true);
        if (state.demo) { state.view = el.dataset.tab; draw(); scrollTo(0, 0); } else go(el.dataset.tab);
        // The plan opens at tonight, not at the first of the month.
        var cur = el.dataset.tab === 'plan' && $('.row.cur');
        if (cur) cur.scrollIntoView({ block: 'center' });
      }
    }
    else if (a === 'closesheet') closeSheet();
    else if (a === 'account') { if (signedIn()) openAccountSheet(); else openAccount(); }
    else if (a === 'new') go('new');
    else if (a === 'demo') startDemo();
    else if (a === 'demoswap') swapDemo();
    else if (a === 'demomorning') { state.demo.morning = !state.demo.morning; state.view = 'tonight'; draw(); scrollTo(0, 0); }
    else if (a === 'open') enter(id);
    else if (a === 'openjoin') { var m = state.join[Number(el.dataset.n)]; if (m) enterJoin({ id: m.id, k: m.k }); }
    else if (a === 'pick') el.setAttribute('aria-pressed', String(el.getAttribute('aria-pressed') !== 'true'));
    else if (a === 'seg') {
      pressIn(el);
      var fld = el.closest('.field'), inp = $('input[type=hidden]', fld), hint = $('[data-hint]', fld);
      inp.value = el.dataset.v;
      if (hint && inp.name === 'pace') hint.textContent = C.PACE_HINT[el.dataset.v] || '';
    }
    else if (a === 'hide') { closeSheet(true); state.prefs.hide = true; savePrefs(); draw(); scrollTo(0, 0); }
    else if (a === 'unhide') { state.prefs.hide = false; savePrefs(); draw(); scrollTo(0, 0); }
    else if (a === 'decoytick') el.setAttribute('aria-pressed', String(el.getAttribute('aria-pressed') !== 'true'));
    else if (a === 'done') doneTap(el);
    else if (a === 'swap') swapTap(el);
    else if (a === 'night') nightSheet(el.dataset.day);
    else if (a === 'lock') run({ t: 'lock', day: el.dataset.day, on: Boolean(el.dataset.on) }, el.dataset.on ? 'Locked - it keeps its idea.' : 'Unlocked.');
    else if (a === 'excuse') { state.exc++; redraw(); say(C.excuse(g, state.exc)); }
    else if (a === 'copynote') { var nn = st().nights.filter(function (x) { return x.day === el.dataset.day; })[0]; if (nn) copy(nn.note, 'Copied - now write it small, by hand.'); }
    else if (a === 'have') haveTap(el);
    else if (a === 'filter') { state.all = Boolean(el.dataset.v); redraw(); }
    else if (a === 'idea') ideaSheet(el.dataset.k);
    else if (a === 'replan') {
      var from = planFrom(st());
      if (from && confirm('Give every night from ' + (from === clock().night ? 'tonight' : 'the first') + ' on a new idea? Locked and ticked nights keep theirs.')) quick({ t: 'plan', from: from }, 'Dealt again.');
    }
    else if (a === 'details') detailsSheet();
    else if (a === 'copylink') { if (state.demo) toast(DEMO_OFF); else copy(shareLink(), 'Link copied - send it to the other grown-up.'); }
    else if (a === 'sharelink') { if (state.demo) toast(DEMO_OFF); else shareOut(shareLink()); }
    else if (a === 'qr') qrSheet();
    else if (a === 'relink') { if (state.demo) toast(DEMO_OFF); else if (confirm('Replace the link? The old one stops working at once.')) quick({ t: 'relink' }, 'New link made - send it again.'); }
    else if (a === 'copyplan') copy(C.planText(g), 'Plan copied.');
    else if (a === 'print') { if (state.view !== 'plan') { state.view = 'plan'; draw(); } window.print(); }
    else if (a === 'delete') {
      if (state.demo) { toast(DEMO_OFF); return; }
      if (confirm('Delete this plan for good? The household’s link stops working.')) api('DELETE', 'api/h/' + encodeURIComponent(g.id)).then(function () { forgetLocal(g.id); state.g = null; go('home'); toast('Deleted.'); }).catch(function (er) { showError(er); });
    }
  });
  window.addEventListener('popstate', function () { closeSheet(true); route(); });
  window.addEventListener('hashchange', route);
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState !== 'visible') { clearTimeout(pollTimer); return; }
    // Left open overnight, "tonight" has moved on.
    if (inside() && $('#sheet').hidden) redraw();
    if (wantPoll()) schedulePoll(0);
  });
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js', { scope: './' }).catch(function () { /* no offline copy; online it still works */ });

  /* ---------------- boot ---------------- */

  draw();
  loadMe().then(syncMine);
  var h0 = location.hash.replace(/^#/, '');
  if (C.parseJoin(h0) || h0 === 'try' || h0 === 'new') route();
  else if (state.prefs.cur && h0 !== 'home') enter(state.prefs.cur, TABS.indexOf(h0) >= 0 ? h0 : state.prefs.tab);
  else if (!state.list.length && state.join.length && h0 !== 'home') enterJoin({ id: state.join[0].id, k: state.join[0].k }, TABS.indexOf(h0) >= 0 ? h0 : '');
  else route();
})();
