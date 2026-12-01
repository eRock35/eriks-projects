/* Yoink - the page. Run the white elephant gift swap from everyone's
 * phones: whose turn it is, who holds what, how many steals each gift has
 * left and which are locked.
 *
 * Every rule is YoinkCore's (yoink-core.js): the page draws what the server
 * sent this phone and asks the server to change it. The example ("See one
 * mid-swap") runs the SAME rules on a made-up swap held in memory - nothing
 * in it is sent anywhere.
 *
 * Views: home, new, and - inside a swap - four tabs:
 *   now    whose go it is and what they may do, every opened gift (who has
 *          it, how many steals are left), what is still wrapped, the
 *          latest moves - or, at the end, who went home with what
 *   order  the order of turns, and what each player holds
 *   log    every move, newest first (the organizer can take the last back)
 *   more   the link to bring people in, the rules of this swap, leaving
 *
 * Every URL is relative to BASE (the lab mounts the app under /yoink/).
 * No inline script, no handler attribute, no style attribute: one click
 * listener reads data-act. A move needs a signal - moves are not saved up
 * for later, and the page says so.
 */
(function () {
  'use strict';

  var C = window.YoinkCore;
  var D = window.YoinkDemo;
  var S = window.YoinkStore;
  var QR = window.YoinkQR;
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  var BASE = new URL('.', document.baseURI).pathname;
  var HERE = location.origin + BASE;
  var esc = C.esc, plural = C.plural;
  var POLL_MS = 4000;
  var TABS = S.TABS;
  var OFFLINE = 'Opening or stealing needs a signal - moves are not saved up for later.';
  var DEMO_OFF = 'In the example that is switched off.';
  var BOW = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 11.500h14V20H5zM3.500 7.500h17v4h-17zM12 7.500V20M12 7.500C10.500 4 7 4 7 6s3.500 1.500 5 1.500c1.500 0 5 .5 5-1.500s-3.500-2-5 1.500"/></svg>';
  var LOCK = '<svg class="lock" viewBox="0 0 24 24" aria-hidden="true"><path d="M6.500 11h11v8.500h-11zM8.500 11V8a3.500 3.500 0 0 1 7 0v3"/></svg>';

  var real = S.local();
  var state = {
    me: null, view: 'home', g: null, demo: null,
    list: real.getList(), prefs: real.getPrefs(), offline: false, just: '', stale: false,
  };

  /* ---------------- plumbing ---------------- */

  function api(method, path, body) {
    if (!body && method === 'POST') body = {};
    return fetch(BASE + path, {
      method: method, credentials: 'same-origin',
      headers: body ? { 'Content-Type': 'application/json' } : {},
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
  function meWho() { var g = state.g; return { role: g.role, name: g.you.name, pid: g.you.pid }; }
  function dice(n) { return Math.floor(Math.random() * n); }
  function remember(g) {
    var row = { id: g.id, title: g.title, where: g.where, role: g.role };
    state.list = [row].concat(state.list.filter(function (x) { return x.id !== g.id; }));
    real.putList(state.list); state.list = real.getList();
    state.prefs.cur = g.id; savePrefs();
    real.putLast(g, Date.now());
  }
  function forgetLocal(id) {
    state.list = state.list.filter(function (x) { return x.id !== id; });
    real.putList(state.list);
    if (state.prefs.cur === id) { state.prefs.cur = ''; savePrefs(); }
    var last = real.getLast(); if (last && last.g.id === id) real.clearLast();
  }

  /* ---------------- the swap on screen ---------------- */

  var pollTimer = null;
  function inside() { return Boolean(state.g && TABS.indexOf(state.view) >= 0); }
  function wantPoll() { return Boolean(inside() && !state.demo && document.visibilityState === 'visible'); }
  function schedulePoll(ms) { clearTimeout(pollTimer); if (wantPoll()) pollTimer = setTimeout(poll, ms === undefined ? POLL_MS : ms); }
  /** What changed between two copies that deserves the page's one moment:
   *  the end, or this phone's player being stolen from. */
  function mark(before, g) {
    var a = C.state(before), b = C.state(g);
    if (a.phase !== 'done' && b.phase === 'done') { state.just = 'done'; return; }
    var pid = g.you.pid;
    if (pid && b.actor === pid && b.robbedBy && (a.actor !== pid || a.moves.length !== b.moves.length)) {
      state.just = 'robbed';
      say(C.nameOf(g, b.robbedBy) + ' stole your ' + C.bare(b.byId[b.robbedOf].what) + '. You’re up again.');
    }
  }
  function reread() {
    if (!state.g || state.demo) return Promise.resolve();
    var id = state.g.id;
    return api('GET', 'api/s/' + encodeURIComponent(id) + '?since=' + encodeURIComponent(state.g.t)).then(function (r) {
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
    forgetLocal(id);
    if (state.g && state.g.id === id) { state.g = null; closeSheet(true); go('home'); toast('That swap isn’t here any more.', 4500); }
  }
  function show(g, tab) {
    adopt(g);
    state.view = TABS.indexOf(tab) >= 0 ? tab : 'now';
    state.prefs.tab = state.view; savePrefs();
    history.replaceState(null, '', BASE + '#' + state.view);
    draw(); scrollTo(0, 0); schedulePoll();
  }
  function enter(id, tab) {
    state.demo = null;
    return api('GET', 'api/s/' + encodeURIComponent(id)).then(function (r) { state.offline = false; show(r.g, tab); }).catch(function (err) {
      if (err && err.status === 404) { forgetLocal(id); state.view = 'home'; draw(); toast('That swap isn’t here any more.', 4500); return; }
      var last = real.getLast();
      if (err instanceof TypeError && last && last.g.id === id) { state.offline = true; show(last.g, tab); return; }
      state.view = 'home'; draw(); showError(err);
    });
  }
  function demoView() { state.g = C.view(state.demo.doc, D.who(state.demo.doc, state.demo.role)); }

  /** One change, through the same three doors the server has (play, me,
   *  act) - or, in the example, run on the made-up swap. Resolves once
   *  state.g is the new copy. */
  function send(kind, payload) {
    var before = state.g;
    if (state.demo) {
      return new Promise(function (resolve) {
        var d = state.demo, who = D.who(d.doc, d.role);
        var ctx = { now: Date.now(), ids: Array.from({ length: C.LIMITS.batch }, function () { return C.newId(dice, 8, 'p'); }), rand: dice };
        var c;
        if (kind === 'play') c = C.play(d.doc, payload, who, ctx);
        else if (kind === 'me') c = C.me(d.doc, payload.action, who, ctx);
        else { if (who.role !== 'host') throw C.fail(403, C.HOST_ONLY); c = C.act(d.doc, payload.action, ctx); }
        d.doc = C.patch(d.doc, c); d.doc.v = (d.doc.v || 0) + 1;
        demoView(); mark(before, state.g); resolve(state.g);
      });
    }
    // What the server would refuse for a plain reason is refused here first,
    // by the same rule, so a slip costs no round trip. The server still
    // decides.
    var g = state.g, t = payload.action && payload.action.t;
    if (kind === 'play') C.play(g, payload, meWho(), { now: 0 });
    else if (kind === 'act' && (t === 'addplayers' || t === 'rename' || t === 'details' || t === 'wrapfor')) C.act(g, payload.action, { now: 0, ids: Array.from({ length: C.LIMITS.batch }, function () { return C.newId(dice, 8, 'p'); }), rand: dice });
    else if (kind === 'me' && t === 'wrap') C.cleanWhat(payload.action.what);
    return api('POST', 'api/s/' + encodeURIComponent(g.id) + '/' + kind, payload).then(function (r) { state.offline = false; adopt(r.g); mark(before, r.g); return r.g; });
  }

  /* ---------------- routing ---------------- */

  function go(view) { history.pushState(null, '', BASE + '#' + view); route(); scrollTo(0, 0); }
  function route() {
    var h = location.hash.replace(/^#/, '');
    var m = /^join=([A-Za-z0-9-]{1,12})$/.exec(h);
    if (m) { history.replaceState(null, '', BASE + '#home'); state.view = 'home'; state.g = null; state.demo = null; draw(); arrive(m[1]); return; }
    if (h === 'try') { if (!state.demo) startDemo(); else { state.view = 'now'; draw(); } return; }
    if (TABS.indexOf(h) >= 0 && state.g) { state.view = h; if (!state.demo) { state.prefs.tab = h; savePrefs(); } draw(); schedulePoll(); return; }
    clearTimeout(pollTimer);
    if (!state.demo || h === 'new' || h === 'home' || h === '') {
      if (state.g && !state.demo) { state.prefs.cur = ''; savePrefs(); }
      state.g = null; state.demo = null;
    }
    state.view = h === 'new' ? 'new' : 'home';
    draw();
  }
  function arrive(code) {
    code = C.normalizeCode(code);
    if (!C.isCode(code)) { toast('That code doesn’t look right - it is six letters and numbers.', 4500); return; }
    api('GET', 'api/join/' + code).then(function (info) {
      if (info.already) enter(info.already); else joinSheet(code, info);
    }).catch(function (err) { showError(err); });
  }

  /* ---------------- drawing ---------------- */

  function keepPlace(fn) { var y = scrollY; fn(); scrollTo(0, y); }
  function redraw() { keepPlace(draw); }
  function draw() {
    var main = $('#main'), g = state.g, inTab = inside();
    $('#tabbar').hidden = !inTab; $('#topnav').hidden = !inTab;
    $$('[data-tab]').forEach(function (b) { if (b.dataset.tab === state.view && inTab) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); });
    main.className = 'wrap' + (state.view === 'new' ? ' narrow' : '');
    var html;
    if (!inTab) html = state.view === 'new' ? newHtml() : homeHtml();
    else {
      var st = C.state(g);
      html = ribbon() + headHtml() + (state.view === 'now' ? nowHtml(st) : state.view === 'order' ? orderHtml(st) : state.view === 'log' ? logHtml(st) : moreHtml(st));
    }
    main.innerHTML = html;
    if (state.view === 'new') wireNew();
    state.just = '';
    document.title = (g && inTab ? g.title + ' - ' : '') + 'Yoink';
  }
  function ribbon() {
    if (state.demo) {
      var d = state.demo;
      return '<div class="ribbon"><b>An example with made-up people</b> - tap anything, nothing is sent. You are ' + esc(state.g.you.name) + (d.role === 'host' ? ', the organizer' : ', a player') + '. <span class="btn-row mt8"><button class="link-btn" type="button" data-act="demoswap">See it as ' + (d.role === 'host' ? 'a player' : 'the organizer') + '</button> <button class="link-btn" type="button" data-act="demowhere">See one played ' + (d.where === 'remote' ? 'in one room' : 'apart') + '</button> <button class="link-btn" type="button" data-act="new">Start your own</button></span></div>';
    }
    if (state.offline) return '<div class="ribbon" role="status">You look offline - this is the last copy this phone saw. ' + esc(OFFLINE) + '</div>';
    return '';
  }
  function chip(kind, label) { return '<span class="chip ' + kind + '">' + esc(label) + '</span>'; }
  function headHtml() {
    var g = state.g, n = Object.keys(g.players).length;
    return '<div class="g-head"><h1>' + esc(g.title) + '</h1><p class="sub">' + esc(C.whereName(g.where) + (g.note ? ' · ' + g.note : '') + ' · ' + plural(n, 'player')) + '</p></div>';
  }
  function twentieths(n, of) { return of > 0 ? Math.max(n > 0 ? 1 : 0, Math.min(20, Math.round(n * 20 / of))) : 0; }
  function nm(pid) { return C.nameOf(state.g, pid); }
  function youTag(pid) { return pid && pid === state.g.you.pid ? ' <span class="tag">(you)</span>' : ''; }
  function mine(st) { return Boolean(st.actor && st.actor === state.g.you.pid); }
  function canTap(st) { return C.mayPlay(state.g, st, meWho()); }
  /** " for Leo" when this phone is tapping for someone else. */
  function forWho(st) { return mine(st) ? '' : ' for ' + nm(st.actor); }

  /* ---------------- home and new ---------------- */

  function homeHtml() {
    var list = state.list.length ? '<section class="section"><h2>On this phone</h2><ul class="list mt8">' + state.list.map(function (g) {
      return '<li><button class="item" type="button" data-act="open" data-id="' + esc(g.id) + '"><span class="grow"><span class="t">' + esc(g.title) + '</span><br><span class="s">' + esc(C.whereName(g.where) + (g.role === 'host' ? ' · you run it' : '')) + '</span></span><span class="tag" aria-hidden="true">Open</span></button></li>';
    }).join('') + '</ul></section>' : '';
    return '<section class="hero"><h1>Run the white elephant from your phone.</h1>' +
      '<p class="lede">The gift swap where you open one or steal someone else’s - and nobody can remember whose turn it is or how many times the waffle iron has been stolen. Yoink keeps the order, who holds what and which gifts are locked, on every phone. In one room, or miles apart.</p>' +
      '<div class="btn-row"><button class="btn" type="button" data-act="new">Start a swap</button><button class="btn ghost" type="button" data-act="join">Join with a code</button></div>' +
      '<p class="mt8 mb0"><button class="link-btn" type="button" data-act="demo">See one mid-swap</button></p></section>' + list +
      '<section class="section"><h2>How it works</h2><ol class="steps">' +
      '<li><span class="n">1</span><div><h3>Name it and bring everyone in</h3><p class="muted mb0">Type the names, or send one link and let people add themselves. Playing apart? Everyone wraps a gift here first - nobody sees what it is until it’s opened.</p></div></li>' +
      '<li><span class="n">2</span><div><h3>Tap Start</h3><p class="muted mb0">The order is shuffled by the server’s dice, not by you - so nobody can say you picked who goes last.</p></div></li>' +
      '<li><span class="n">3</span><div><h3>Open one, or yoink one</h3><p class="muted mb0">Whoever is up opens a gift or steals one. Their phone says “you’re up”; everyone’s shows who has what, how many steals are left and what’s locked for good.</p></div></li>' +
      '</ol></section>' +
      '<section class="section"><p class="small muted">Free, with no sign-in and no app to install. Yoink keeps first names and what the gifts are - it never asks for an email, a phone number or an address - and a swap deletes itself 30 days after its last move.</p></section>';
  }
  function whereSeg(cur) {
    return '<div class="field"><span id="whLbl">Where is everyone?</span><div class="seg" role="group" aria-labelledby="whLbl"><button type="button" data-act="where" data-w="room" aria-pressed="' + (cur !== 'remote') + '">In one room</button><button type="button" data-act="where" data-w="remote" aria-pressed="' + (cur === 'remote') + '">Apart</button></div><input type="hidden" name="where" value="' + (cur === 'remote' ? 'remote' : 'room') + '"></div>' +
      '<p class="small muted hint" id="whHint">' + esc(whereHint(cur)) + '</p>';
  }
  function whereHint(w) { return w === 'remote' ? 'A video call, or a family in five cities: everyone says here what they’re giving, kept secret and numbered by the server. Open a number to see what’s inside; post the gifts afterwards.' : 'The wrapped gifts are in a pile. Whoever opens one says what was inside, so every phone can follow it.'; }
  function swapFields(g) {
    var fresh = !g;
    g = g || { title: '', note: '', where: 'room', steals: 3, finale: true, open: false, signup: true };
    var opts = ''; for (var i = 1; i <= C.LIMITS.steals; i++) opts += '<option value="' + i + '"' + (i === g.steals ? ' selected' : '') + '>' + i + (i === 3 ? ' (the usual)' : '') + '</option>';
    return '<label class="field"><span>The swap’s name</span><input class="input" name="title" maxlength="' + C.LIMITS.title + '" value="' + esc(g.title) + '" placeholder="The Office White Elephant" required></label>' +
      '<label class="field"><span>A line about the gifts (optional)</span><input class="input" name="note" maxlength="' + C.LIMITS.note + '" value="' + esc(g.note) + '" placeholder="$20 limit, wrapped"></label>' +
      (g.started ? '' : whereSeg(g.where) +
        '<label class="field"><span>How many times can a gift be stolen before it’s locked?</span><select class="input" name="steals">' + opts + '</select></label>' +
        '<label class="check"><input type="checkbox" name="finale"' + (g.finale ? ' checked' : '') + '><span>The first player gets one trade at the end</span></label>') +
      '<label class="check"><input type="checkbox" name="open"' + (g.open ? ' checked' : '') + '><span>Anyone who joined can tap for whoever is up</span></label>' +
      '<label class="check"><input type="checkbox" name="signup"' + (g.signup ? ' checked' : '') + '><span>People can add themselves until it starts</span></label>' +
      (fresh ? '' : '');
  }
  function swapBody(f) {
    var b = { title: f.title.value, note: f.note.value, open: f.open.checked, signup: f.signup.checked };
    if (f.where) { b.where = f.where.value; b.steals = Number(f.steals.value); b.finale = f.finale.checked; }
    return b;
  }
  function linesOf(v) { return String(v || '').split(/[\n,]+/).map(function (s) { return s.trim(); }).filter(Boolean); }
  function newHtml() {
    return '<h1>Start a swap</h1><p class="lede mt8">It takes a minute, and you can change all of it until you tap Start.</p>' +
      '<form id="newForm" class="mt24" novalidate><label class="field"><span>Your first name</span><input class="input" name="name" maxlength="' + C.LIMITS.name + '" autocomplete="given-name" value="' + esc(state.prefs.name) + '" required></label>' +
      swapFields() +
      '<label class="field mt16"><span>The players, one to a line - first names (optional: you can add them later, or people can add themselves)</span><textarea class="input" name="players" rows="6" placeholder="Maya&#10;Sam&#10;Grandpa Joe"></textarea></label>' +
      '<div id="formErr"></div><button class="btn block" type="submit">Make the swap</button></form>';
  }
  function wireNew() {
    var f = $('#newForm');
    f.addEventListener('submit', function (e) {
      e.preventDefault();
      var btn = $('button[type=submit]', f); btn.disabled = true;
      var body = swapBody(f); body.name = f.name.value; body.players = linesOf(f.players.value);
      api('POST', 'api/swaps', body).then(function (r) {
        state.prefs.name = C.cleanName(f.name.value); savePrefs();
        show(r.g, 'now');
        if (signedIn()) syncMine();
      }).catch(function (err) { btn.disabled = false; showError(err, $('#formErr')); });
    });
  }

  /* ---------------- Now ---------------- */

  function shareCard() {
    var g = state.g;
    return '<section class="section"><h2>Bring everyone in</h2><p class="muted mt8">' + (g.started ? 'Anyone with the link follows the swap live - and takes their own turn, once their phone knows who they are.' : (g.signup ? 'Send the link: people add themselves' + (g.where === 'remote' ? ', wrap their gift' : '') + ' and follow it live once it starts.' : 'Send the link so everyone can follow it live.')) + '</p>' +
      '<p class="code">' + esc(C.formatCode(g.code)) + '</p>' + (QR && !state.demo ? '<div class="qrbox">' + QR.svg(C.joinLink(HERE, g.code), 'Scan to join ' + g.title) + '</div>' : '') +
      '<div class="btn-row mt8"><button class="btn" type="button" data-act="share">Share the link</button><button class="btn ghost" type="button" data-act="copylink">Copy it</button></div></section>';
  }
  function wrapCard() {
    var g = state.g, me = g.you.pid && g.players[g.you.pid];
    if (g.where !== 'remote' || !me) return '';
    if (g.you.what) return '<div class="you"><p class="k">Your gift is wrapped</p><p class="v">' + esc(g.you.what) + '</p><p class="s">Only you can see this until someone opens it.</p><button class="btn ghost" type="button" data-act="wrap">Change it</button></div>';
    return '<div class="you"><p class="k">One thing left to do</p><p class="v">Wrap your gift</p><p class="s">Say what you’re giving. Nobody sees it - not even the organizer - until it’s opened.</p><button class="btn" type="button" data-act="wrap">Wrap my gift</button></div>';
  }
  function setupHtml() {
    var g = state.g, ids = C.playerIds(g), n = ids.length, host = isHost(), me = g.you.pid && g.players[g.you.pid], remote = g.where === 'remote';
    var wrapped = remote ? ids.filter(function (id) { return C.hasGift(g, id); }).length : 0;
    var ready = n >= C.LIMITS.minPlayers && (!remote || wrapped === n);
    var acts = '';
    if (host) acts = '<div class="btn-row mt16"><button class="btn" type="button" data-act="start"' + (ready ? '' : ' disabled') + '>Start the swap</button><button class="btn ghost" type="button" data-act="addplayers">Add players</button>' + (me ? '' : '<button class="btn ghost" type="button" data-act="signup">Add me too</button>' + (n ? '<button class="btn ghost" type="button" data-act="who">I’m on the list</button>' : '')) + '</div>';
    else if (me) acts = '<p class="mt16 okline">' + chip('s-ok', 'You’re in') + '<span>as ' + esc(me.name) + '.</span>' + (me.mine ? ' <button class="link-btn" type="button" data-act="withdraw">Take me out</button>' : '') + '</p>';
    else if (g.signup) acts = '<div class="btn-row mt16"><button class="btn" type="button" data-act="signup">Add me to the swap</button>' + (n ? '<button class="btn ghost" type="button" data-act="who">I’m already on the list</button>' : '') + '</div>';
    else if (n) acts = '<div class="btn-row mt16"><button class="btn ghost" type="button" data-act="who">Tell this phone who you are</button></div>';
    var sub = n ? C.sizeLine(n, g.where) + (remote && n >= C.LIMITS.minPlayers ? ' ' + wrapped + ' of ' + n + ' wrapped so far.' : '') : (host ? 'Add them yourself, or send the link and let people add themselves.' : 'Waiting for ' + g.hostName + ' to add the players.');
    return wrapCard() + '<section class="section"><p class="big">' + esc(n ? plural(n, 'player') + ' in the swap' : 'No players yet') + '</p><p class="muted">' + esc(sub) + (host || !n ? '' : ' ' + esc(g.hostName) + ' starts it.') + '</p>' + acts +
      (n ? '<div class="chips">' + ids.map(function (id) { return chip(id === g.you.pid ? 's-way' : (remote && C.hasGift(g, id) ? 's-ok' : ''), g.players[id].name + (remote ? (C.hasGift(g, id) ? ' - wrapped' : ' - not yet') : '')); }).join('') + '</div>' : '') + '</section>' + shareCard();
  }
  function turnCard(st) {
    var g = state.g, my = mine(st), can = canTap(st), A = nm(st.actor), k, v, s = '', btn = '';
    var options = C.stealable(st, st.actor);
    if (st.phase === 'finale') {
      var held = st.byId[st.held[st.actor]];
      k = my ? 'Your last trade' : 'The last trade';
      v = my ? 'Trade yours, or keep it' : A + ' may trade, or keep theirs';
      s = 'Every gift is open. ' + (my ? 'You went first with nothing to steal, so you get one trade: tap a gift below that isn’t locked.' : A + ' went first with nothing to steal, so gets one trade.' + (can ? ' You can tap for them.' : ''));
      if (can) btn = '<button class="btn" type="button" data-act="keep">Keep ' + esc(held ? C.inline(held.what) : 'it') + '</button>';
    } else {
      var robbed = st.robbedBy ? st.byId[st.robbedOf] : null;
      if (my) {
        k = robbed ? nm(st.robbedBy) + ' stole your ' + C.bare(robbed.what) : 'It’s your turn';
        v = robbed ? 'You’re up again' : 'Open a gift, or steal one';
        s = options.length ? (g.where === 'remote' ? 'Pick a wrapped number below' : 'Open one from the pile') + ', or tap an opened gift to steal it.' + (robbed ? ' Not the one just taken - it can’t be stolen back this turn.' : '') : 'Nothing can be stolen right now - ' + (g.where === 'remote' ? 'pick a wrapped number below.' : 'open one from the pile.');
      } else {
        k = 'Turn ' + Math.min(st.turn + 1, st.n) + ' of ' + st.n;
        v = A + ' is up';
        s = (robbed ? nm(st.robbedBy) + ' stole ' + C.inline(robbed.what) + ' from them, so they go again. ' : '') + (can ? 'You can tap for them.' : '');
      }
      if (can && g.where !== 'remote') btn = '<button class="btn" type="button" data-act="opengift">Open a gift' + esc(forWho(st)) + '</button>';
    }
    return '<div class="you' + (state.just === 'robbed' ? ' just' : '') + (my ? '' : ' other') + '"><p class="k">' + esc(k) + '</p><p class="v">' + esc(v) + '</p>' + (s ? '<p class="s">' + esc(s) + '</p>' : '') + btn + '</div>';
  }
  /** What this phone's own player has, when it is someone else's go. */
  function mineLine(st) {
    var g = state.g, pid = g.you.pid;
    if (!pid) return Object.keys(g.players).length ? '<p class="quietline small muted">Playing? <button class="link-btn" type="button" data-act="who">Tell this phone who you are</button> and it takes your turn.</p>' : '';
    if (mine(st)) return '';
    var n = C.nextFor(g, pid, st);
    if (!n) return '';
    if (n.kind === 'has') return '<p class="quietline">You have <b>' + esc(C.inline(n.gift.what)) + '</b> <span class="muted">· ' + esc(C.giftLine(n.gift, st.max).toLowerCase()) + '</span></p>';
    if (n.kind === 'wait') return '<p class="quietline">' + (n.ahead <= 1 ? 'You’re next.' : esc(plural(n.ahead - 1, 'more turn')) + ' before yours.') + '</p>';
    return '';
  }
  function pips(g, max) {
    var out = '';
    for (var i = 0; i < max; i++) out += '<i' + (i < g.steals ? ' class="on"' : '') + '></i>';
    return '<span class="pips" aria-hidden="true">' + out + '</span>';
  }
  function giftRow(st, x) {
    var can = canTap(st) && x.holder !== st.actor && st.phase !== 'done';
    var right = x.locked ? '<span class="chip s-done">' + LOCK + 'Locked</span>' : C.own(st.moved, x.id) ? chip('s-late', 'Just moved') : can ? chip('s-way', st.phase === 'finale' ? 'Trade' : 'Steal') : '';
    return '<li><button class="item" type="button" data-act="gift" data-id="' + x.id + '"><span class="grow"><span class="t">' + esc(x.what) + '</span><br><span class="s">With ' + esc(nm(x.holder)) + youTag(x.holder) + ' · ' + esc(C.giftLine(x, st.max).toLowerCase()) + '</span>' + pips(x, st.max) + '</span>' + right + '</button></li>';
  }
  function giftsHtml(st) {
    if (!st.gifts.length) return '<section class="section"><h2>Opened</h2><p class="muted mt8">Nothing is open yet.</p></section>';
    return '<section class="section"><h2>Opened</h2><ul class="list mt8">' + st.gifts.map(function (x) { return giftRow(st, x); }).join('') + '</ul></section>';
  }
  function pileHtml(st) {
    var g = state.g;
    if (st.phase !== 'live') return '';
    if (g.where !== 'remote') return '<section class="section"><h2>Still wrapped</h2><p class="big mt8">' + esc(plural(st.left, 'gift')) + ' in the pile</p></section>';
    var can = canTap(st);
    return '<section class="section"><h2>Still wrapped</h2><p class="muted mt8">' + esc(plural(st.left, 'gift')) + '. ' + (can ? 'Tap a number to open it' + esc(forWho(st)) + '.' : 'Whoever is up picks a number.') + '</p><div class="pile">' + st.pile.map(function (n) {
      var own = g.you.n === n;
      return '<button type="button" class="wrapbtn' + (own ? ' own' : '') + '" data-act="pick" data-n="' + n + '"><span class="vh">Gift </span>' + n + (own ? '<span class="mk">yours</span>' : '') + '</button>';
    }).join('') + '</div></section>';
  }
  function latestHtml(st, max) {
    var last = st.moves.slice(-max).reverse();
    if (!last.length) return '';
    return '<section class="section"><h2>Latest</h2><ul class="list mt8">' + last.map(function (m) { return '<li><div class="item"><span class="grow">' + esc(C.moveLine(state.g, st, m)) + '</span></div></li>'; }).join('') + '</ul></section>';
  }
  function doneHtml(st) {
    var g = state.g, pid = g.you.pid, held = pid && C.own(st.held, pid) ? st.byId[st.held[pid]] : null, hot = C.hottest(st), remote = g.where === 'remote';
    var rows = st.order.map(function (id) {
      var x = C.own(st.held, id) ? st.byId[st.held[id]] : null;
      var from = remote && x && x.from ? (x.from === id ? ' · their own came home' : ' · from ' + nm(x.from)) : '';
      return '<li><button class="item" type="button" data-act="gift" data-id="' + (x ? x.id : '') + '"><span class="av" aria-hidden="true">' + esc(C.initials(nm(id))) + '</span><span class="grow"><span class="t">' + esc(nm(id)) + youTag(id) + '</span><br><span class="s">' + esc((x ? x.what : 'Nothing') + from) + '</span></span></button></li>';
    }).join('');
    return '<section class="fin' + (state.just === 'done' ? ' just' : '') + '"><div class="bow">' + BOW + '</div><p class="k">That’s a wrap</p><p class="who">' + esc(held ? 'You got ' + C.inline(held.what) : g.title) + '</p><p class="how">' + esc(plural(st.n, 'gift') + ', ' + plural(st.steals, 'steal') + '.' + (hot ? ' Most fought over: ' + C.inline(hot.what) + ', stolen ' + C.times(hot.steals) + '.' : '')) + '</p>' +
      '<div class="btn-row"><button class="btn" type="button" data-act="shareresult">Share who got what</button>' + (isHost() ? '<button class="btn ghost" type="button" data-act="restart">Play it again</button>' : '') + '</div></section>' +
      '<section class="section"><h2>Who went home with what</h2>' + (remote ? '<p class="muted mt8">Now the posting: whoever brought a gift sends it to whoever ended up with it. Sort out addresses between yourselves - Yoink never asks for one.</p>' : '') + '<ul class="list mt8">' + rows + '</ul></section>';
  }
  function nowHtml(st) {
    if (st.phase === 'setup') return setupHtml();
    if (st.phase === 'done') return doneHtml(st) + latestHtml(st, 5);
    var opened = st.n - st.left;
    return turnCard(st) + mineLine(st) +
      '<div class="progress"><p>' + esc(opened + ' of ' + plural(st.n, 'gift') + ' opened · ' + plural(st.steals, 'steal')) + '</p><div class="bar" role="img" aria-label="' + esc(opened + ' of ' + st.n + ' opened') + '"><i class="p' + twentieths(opened, st.n) + '"></i></div></div>' +
      giftsHtml(st) + pileHtml(st) + latestHtml(st, 4);
  }

  /* ---------------- Order ---------------- */

  function orderLine(st, pid, i) {
    var g = state.g;
    if (st.phase === 'setup') return (g.where === 'remote' ? (C.hasGift(g, pid) ? 'Gift wrapped' : 'Hasn’t wrapped a gift yet') : 'In the swap') + (g.players[pid].mine ? ' · you added this one' : '');
    var x = C.own(st.held, pid) ? st.byId[st.held[pid]] : null;
    if (st.actor === pid) return st.phase === 'finale' ? 'The last trade - has ' + (x ? C.inline(x.what) : 'nothing') : st.robbedBy ? 'Up again - stolen from by ' + nm(st.robbedBy) : 'Up now';
    if (x) return 'Has ' + C.inline(x.what) + (x.locked ? ' - locked' : '');
    return i - st.turn <= 1 ? 'Next' : 'Still to go';
  }
  function orderHtml(st) {
    var g = state.g, setup = st.phase === 'setup', ids = setup ? C.playerIds(g) : st.order, host = isHost();
    var acts = '';
    if (setup) {
      if (host) acts = '<div class="addbar"><button class="btn" type="button" data-act="addplayers">Add players</button></div>';
      else if (g.signup && !(g.you.pid && g.players[g.you.pid])) acts = '<div class="addbar"><button class="btn" type="button" data-act="signup">Add me to the swap</button></div>';
    }
    if (!ids.length) return '<p class="empty">' + (host ? 'Nobody is in the swap yet. Add the players here, or send the link from More and let people add themselves.' : 'Nobody is in the swap yet.') + '</p>' + acts;
    return '<section class="section"><p class="muted">' + (setup ? 'The order of turns is drawn when ' + esc(host ? 'you tap' : g.hostName + ' taps') + ' Start.' : 'The order of turns, as the server drew it.') + '</p><ol class="list mt8">' + ids.map(function (id, i) {
      return '<li><button class="item" type="button" data-act="player" data-id="' + id + '"><span class="av' + (st.actor === id ? ' on' : '') + '" aria-hidden="true">' + (setup ? esc(C.initials(g.players[id].name)) : i + 1) + '</span><span class="grow"><span class="t">' + esc(g.players[id].name) + youTag(id) + '</span><br><span class="s">' + esc(orderLine(st, id, i)) + '</span></span></button></li>';
    }).join('') + '</ol>' + acts + (!setup && host ? '<p class="small muted mt16">The players are fixed once it has started. To change them, start over from More.</p>' : '') + '</section>';
  }

  /* ---------------- Moves ---------------- */

  function logHtml(st) {
    var g = state.g, n = st.moves.length;
    if (st.phase === 'setup') return '<p class="empty">Every move turns up here once the swap starts.</p>';
    var undo = isHost() && n ? '<div class="addbar"><button class="btn ghost" type="button" data-act="undo">Take back the last move</button></div>' : '';
    if (!n) return '<p class="empty">No moves yet - ' + esc(nm(st.actor)) + ' goes first.</p>';
    return '<section class="section"><p class="muted">' + esc(plural(n, 'move') + ' so far, newest first.') + '</p><ol class="list mt8" reversed>' + st.moves.slice().reverse().map(function (m, i) {
      return '<li><div class="item"><span class="av" aria-hidden="true">' + (n - i) + '</span><span class="grow"><span class="t">' + esc(C.moveLine(g, st, m)) + '</span>' + (m.by && m.by !== nm(m.p) ? '<br><span class="s">Tapped by ' + esc(m.by) + '</span>' : '') + '</span></div></li>';
    }).join('') + '</ol>' + undo + '</section>';
  }

  /* ---------------- More ---------------- */

  function moreHtml(st) {
    var g = state.g, host = isHost();
    var lines = C.rules(g).concat([
      g.open ? 'Anyone who joined can tap for whoever is up.' : 'Only the player who is up - or ' + (host ? 'you' : g.hostName) + ', for them - can open or steal.',
      st.phase === 'setup' ? (g.signup ? 'People can add themselves until it starts.' : (host ? 'You add' : g.hostName + ' adds') + ' the players.') : 'The order was shuffled by the server, not by ' + (host ? 'you' : g.hostName) + ' - unless it was started “as listed”.',
      plural(g.phones, 'other phone') + ' joined.',
    ]);
    if (g.where === 'remote') lines.splice(5, 0, 'Nobody sees what is inside a gift until it is opened, and the numbers were shuffled by the server.');
    return shareCard() +
      '<section class="section"><h2>How this one runs</h2><ul class="list mt8">' + lines.map(function (r) { return '<li><div class="item"><span class="grow">' + esc(r) + '</span></div></li>'; }).join('') + '</ul>' +
      (host ? '<div class="btn-row mt16"><button class="btn ghost" type="button" data-act="details">Change the details</button>' + (g.phones ? '<button class="btn ghost" type="button" data-act="phones">See the phones</button>' : '') + (g.started ? '<button class="btn ghost" type="button" data-act="restart">Start over</button>' : '') + '</div>' : '') + '</section>' +
      '<section class="section"><h2>What Yoink keeps</h2><p class="muted mt8">First names, what the gifts are and the moves - nothing else. Yoink never asks for an email, a phone number or an address, and this swap deletes itself 30 days after its last move.' + (host ? ' A free account does one thing: this swap opens on your other phone, as its organizer.' : '') + '</p>' +
      '<div class="btn-row">' + (host ? '<button class="btn danger" type="button" data-act="delete">Delete the swap</button>' : '<button class="btn danger" type="button" data-act="leave">Leave this swap</button>') + '</div></section>';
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
  function run(kind, payload, okMsg, then) {
    var p;
    try { p = send(kind, payload); } catch (err) { showError(err, $('#formErr')); return; }
    p.then(function (g) { closeSheet(); if (then) then(g); else redraw(); if (okMsg) { toast(okMsg); say(okMsg); } })
      .catch(function (err) { showError(err, $('#formErr')); if (err && err.data && err.data.code === 'stale') reread(); });
  }
  /** A move: the count of moves this phone has seen goes with it, so a tap
   *  on a stale screen is refused rather than played for the next person. */
  function move(body) {
    body.k = C.state(state.g).moves.length;
    run('play', body, '', function (g) {
      var st = C.state(g), last = st.moves[st.moves.length - 1];
      var msg = last ? C.moveLine(g, st, last) + '.' : '';
      if (st.phase === 'done') { state.view = 'now'; if (!state.demo) history.replaceState(null, '', BASE + '#now'); draw(); scrollTo(0, 0); }
      else redraw();
      if (msg) { toast(msg); say(msg); }
    });
  }

  function openSheet() {
    var st = C.state(state.g);
    if (st.phase !== 'live' || !canTap(st)) return;
    sheet('<h2>Open a gift' + esc(forWho(st)) + '</h2><p class="muted">Unwrap one from the pile, then say what was inside - so every phone can follow it.</p>' +
      '<form id="openForm" novalidate><label class="field"><span>What is it?</span><input class="input" name="what" maxlength="' + C.LIMITS.what + '" autocomplete="off" placeholder="Fuzzy socks" required></label><div id="formErr"></div><button class="btn block" type="submit">It’s open</button></form>', function (root) {
      var f = $('#openForm', root);
      f.addEventListener('submit', function (e) { e.preventDefault(); move({ t: 'open', what: f.what.value }); });
      setTimeout(function () { try { f.what.focus(); } catch (e) { /* ignore */ } }, 60);
    });
  }
  function pickSheet(n) {
    var g = state.g, st = C.state(g);
    if (st.phase !== 'live' || st.pile.indexOf(n) < 0) return;
    var head = '<h2>Gift ' + n + '</h2>';
    if (!canTap(st)) { sheet(head + '<p class="muted">Still wrapped. It’s ' + esc(nm(st.actor)) + '’s turn - only their phone or ' + esc(isHost() ? 'you' : g.hostName) + ' can open it for them.</p>'); return; }
    var own = g.you.n === n && mine(st) && st.left > 1;
    if (own) { sheet(head + '<p class="muted">That one is the gift you brought - only you can see that. Pick another number.</p>'); return; }
    sheet(head + '<p class="muted">Open number ' + n + esc(forWho(st)) + '? Nobody knows what is inside.</p><div id="formErr"></div><button class="btn block" type="button" data-act="pickgo">Open it</button>', function (root) { root.dataset.n = String(n); });
  }
  function giftSheet(id) {
    var g = state.g, st = C.state(g), x = st.byId[id];
    if (!x) return;
    var can = canTap(st), hist = st.moves.filter(function (m) { return m.g === id || m.gave === id; });
    var why = '', btn = '';
    if (st.phase === 'live' || st.phase === 'finale') {
      var verb = st.phase === 'finale' ? 'Trade for it' : 'Steal it';
      if (x.holder === st.actor) why = st.actor === g.you.pid ? 'This one is yours.' : '';
      else if (x.locked) why = 'Locked: it has been stolen ' + C.times(x.steals) + ', so it stays with ' + nm(x.holder) + '.';
      else if (C.own(st.moved, x.id)) why = 'It has already changed hands this turn, so it can’t be taken again until the next one.';
      else if (!can) why = 'It’s ' + nm(st.actor) + '’s turn - only their phone or ' + (isHost() ? 'you' : g.hostName) + ' can take it for them.';
      else btn = '<div id="formErr"></div><button class="btn block" type="button" data-act="steal">' + verb + esc(forWho(st)) + '</button>';
    }
    sheet('<h2>' + esc(x.what) + '</h2><p class="muted">With ' + esc(nm(x.holder)) + '. ' + esc(C.giftLine(x, st.max)) + '.' + (x.from && st.phase === 'done' ? ' Brought by ' + esc(nm(x.from)) + '.' : '') + '</p>' +
      (why ? '<p class="small muted">' + esc(why) + '</p>' : '') + btn +
      '<h3>Where it has been</h3><ul class="list">' + hist.map(function (m) { return '<li><div class="item"><span class="grow">' + esc(C.moveLine(g, st, m)) + '</span></div></li>'; }).join('') + '</ul>', function (root) { root.dataset.gift = id; });
  }
  function startSheet() {
    var g = state.g, ids = C.playerIds(g), n = ids.length;
    var missing = g.where === 'remote' ? ids.filter(function (id) { return !C.hasGift(g, id); }) : [];
    sheet('<h2>Start the swap</h2><p class="muted">' + esc(C.sizeLine(n, g.where)) + '</p>' +
      (missing.length ? '<p class="err" role="alert">' + esc(C.list(missing.map(nm)) + (missing.length === 1 ? ' hasn’t' : ' haven’t') + ' wrapped a gift yet. Tap their name under Order to do it for them, or take them out.') + '</p>' : '') +
      '<div class="field"><span id="seedLbl">The order of turns</span><div class="seg" role="group" aria-labelledby="seedLbl"><button type="button" data-act="seed" data-s="random" aria-pressed="true">Shuffle it</button><button type="button" data-act="seed" data-s="listed" aria-pressed="false">Keep the order listed</button></div></div>' +
      '<p class="small muted hint" id="seedHint">The server shuffles, so nobody can say you picked who goes last.</p>' +
      '<p class="small muted">Once it starts the players and the rules are fixed. You can start over at any time.</p><div id="formErr"></div><button class="btn block" type="button" data-act="startgo">Start</button>', function (root) { root.dataset.seed = 'random'; });
  }
  function detailsSheet() {
    sheet('<h2>The details</h2><form id="detForm" novalidate>' + swapFields(state.g) + '<div id="formErr"></div><button class="btn block" type="submit">Save</button></form>', function (root) {
      var f = $('#detForm', root);
      f.addEventListener('submit', function (e) { e.preventDefault(); var a = swapBody(f); a.t = 'details'; run('act', { action: a }, 'Saved.'); });
    });
  }
  function addPlayersSheet() {
    var g = state.g, left = C.LIMITS.players - Object.keys(g.players).length;
    sheet('<h2>Add players</h2><p class="muted">One to a line - first names. Room for ' + esc(plural(Math.max(0, left), 'more', 'more')) + '.' + (g.where === 'remote' ? ' Each needs a gift wrapped before you start: they do it from their own phone, or you do it for them.' : '') + '</p><form id="addForm" novalidate><label class="field"><span>Names</span><textarea class="input" name="names" rows="6" placeholder="Maya&#10;Sam&#10;Grandpa Joe"></textarea></label><div id="formErr"></div><button class="btn block" type="submit">Add them</button></form>', function (root) {
      var f = $('#addForm', root);
      f.addEventListener('submit', function (e) { e.preventDefault(); run('act', { action: { t: 'addplayers', names: linesOf(f.names.value) } }, 'Added.'); });
      setTimeout(function () { try { f.names.focus(); } catch (e) { /* ignore */ } }, 60);
    });
  }
  function signupSheet() {
    var g = state.g;
    sheet('<h2>Add me to the swap</h2><p class="muted">Your first name. It is all Yoink keeps about you.</p><form id="suForm" novalidate><label class="field"><span>Play as</span><input class="input" name="name" maxlength="' + C.LIMITS.player + '" value="' + esc(g.you.name) + '" required></label><div id="formErr"></div><button class="btn block" type="submit">I’m in</button></form>', function (root) {
      var f = $('#suForm', root);
      f.addEventListener('submit', function (e) { e.preventDefault(); run('me', { action: { t: 'signup', name: f.name.value } }, g.where === 'remote' ? 'You’re in - now wrap your gift.' : 'You’re in.'); });
    });
  }
  function wrapSheet() {
    var g = state.g;
    sheet('<h2>' + (g.you.what ? 'Change your gift' : 'Wrap your gift') + '</h2><p class="muted">Say what you’re giving' + (g.note ? ' (' + esc(g.note) + ')' : '') + '. It is kept from everyone - the organizer too - until someone opens it. Nobody is told which number is yours.</p><form id="wrapForm" novalidate><label class="field"><span>What is it?</span><input class="input" name="what" maxlength="' + C.LIMITS.what + '" autocomplete="off" value="' + esc(g.you.what || '') + '" placeholder="Fuzzy socks" required></label><div id="formErr"></div><button class="btn block" type="submit">Wrap it</button></form>', function (root) {
      var f = $('#wrapForm', root);
      f.addEventListener('submit', function (e) { e.preventDefault(); run('me', { action: { t: 'wrap', what: f.what.value } }, 'Wrapped.'); });
      setTimeout(function () { try { f.what.focus(); } catch (e) { /* ignore */ } }, 60);
    });
  }
  function whoSheet() {
    var g = state.g, ids = C.playerIds(g);
    sheet('<h2>Which one is you?</h2><p class="muted">So this phone can take your turn and say when you’re up. One phone to a name.</p><div id="formErr"></div><ul class="list">' + ids.map(function (id) {
      return '<li><button class="item" type="button" data-act="claim" data-id="' + id + '"><span class="av" aria-hidden="true">' + esc(C.initials(g.players[id].name)) + '</span><span class="grow"><span class="t">' + esc(g.players[id].name) + youTag(id) + '</span></span></button></li>';
    }).join('') + '</ul>' + (g.you.pid ? '<button class="btn ghost block" type="button" data-act="claim" data-id="">I’m not playing</button>' : ''));
  }
  function playerSheet(pid) {
    var g = state.g, p = g.players[pid];
    if (!p) return;
    var host = isHost(), my = g.you.pid === pid, remoteSetup = g.where === 'remote' && !g.started;
    sheet('<h2>' + esc(p.name) + '</h2>' +
      (host ? '<form id="rnForm" novalidate><label class="field"><span>Name</span><input class="input" name="name" maxlength="' + C.LIMITS.player + '" value="' + esc(p.name) + '" required></label><div id="formErr"></div><button class="btn block" type="submit">Save the name</button></form>' : '<div id="formErr"></div>') +
      (host && remoteSetup && !my ? '<form id="wfForm" novalidate><h3>' + (C.hasGift(g, pid) ? 'Their gift is wrapped' : 'No phone? Wrap their gift for them') + '</h3><label class="field"><span>What are they giving? (You will know this one.)</span><input class="input" name="what" maxlength="' + C.LIMITS.what + '" autocomplete="off" placeholder="Fuzzy socks"></label><button class="btn ghost block" type="submit">' + (C.hasGift(g, pid) ? 'Replace their gift' : 'Wrap it for them') + '</button></form>' : '') +
      '<button class="btn ghost block" type="button" data-act="claim" data-id="' + (my ? '' : pid) + '">' + (my ? 'This isn’t me' : 'This is me') + '</button>' +
      (host && !g.started ? '<button class="btn danger block" type="button" data-act="delplayer" data-id="' + pid + '">Take out of the swap</button>' : ''), function (root) {
      var f = $('#rnForm', root);
      if (f) f.addEventListener('submit', function (e) { e.preventDefault(); run('act', { action: { t: 'rename', id: pid, name: f.name.value } }, 'Saved.'); });
      var w = $('#wfForm', root);
      if (w) w.addEventListener('submit', function (e) { e.preventDefault(); run('act', { action: { t: 'wrapfor', id: pid, what: w.what.value } }, 'Wrapped.'); });
    });
  }
  function phonesSheet() {
    var g = state.g, list = g.members || [];
    sheet('<h2>' + esc(plural(list.length, 'phone')) + ' joined</h2><p class="muted">First names only. Remove one that should not be here - it can join again with the link.</p><div id="formErr"></div><ul class="list">' + list.map(function (m) {
      return '<li><div class="item"><span class="grow"><span class="t">' + esc(m.name) + '</span>' + (m.pid ? '<br><span class="s">Playing as ' + esc(nm(m.pid)) + '</span>' : '') + '</span><button class="btn small ghost" type="button" data-act="kick" data-id="' + esc(m.tag) + '" data-name="' + esc(m.name) + '">Remove</button></div></li>';
    }).join('') + '</ul>');
  }
  function joinSheet(code, info) {
    var head = info ? '<h2>Join ' + esc(info.title) + '</h2><p class="muted">' + esc(C.whereName(info.where) + (info.note ? ' · ' + info.note : '') + ' · ' + plural(info.players, 'player') + ' · run by ' + info.host + (info.started ? ' · already under way' : '')) + '</p>' : '<h2>Join a swap</h2><p class="muted">Type the six-character code from whoever is running it.</p>';
    sheet(head + '<form id="joinForm" novalidate>' + (info ? '' : '<label class="field"><span>The code</span><input class="input codein" name="code" maxlength="7" autocapitalize="characters" autocomplete="off" spellcheck="false" required></label>') +
      '<label class="field"><span>Your first name</span><input class="input" name="name" maxlength="' + C.LIMITS.name + '" autocomplete="given-name" value="' + esc(state.prefs.name) + '" required></label><p class="small muted hint">It is all Yoink asks for: no email, no phone number, no account.</p><div id="formErr"></div><button class="btn block" type="submit">Join</button></form>', function (root) {
      var f = $('#joinForm', root);
      f.addEventListener('submit', function (e) {
        e.preventDefault();
        var c = C.normalizeCode(info ? code : f.code.value);
        if (!C.isCode(c)) { showError(new Error('That code doesn’t look right - it is six letters and numbers.'), $('#formErr')); return; }
        api('POST', 'api/join/' + c, { name: f.name.value }).then(function (r) {
          state.prefs.name = C.cleanName(f.name.value) || state.prefs.name; savePrefs();
          closeSheet(true); return enter(r.id);
        }).catch(function (err) { showError(err, $('#formErr')); });
      });
    });
  }

  /* ---------------- sharing ---------------- */

  function link() { return C.joinLink(HERE, state.g.code); }
  function copy(text, ok) {
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(function () { toast(ok); }, function () { toast('Could not copy - the code is ' + C.formatCode(state.g.code) + '.', 5000); });
    else toast('Could not copy - the code is ' + C.formatCode(state.g.code) + '.', 5000);
  }
  function shareOut(text) {
    if (state.demo) { toast(DEMO_OFF); return; }
    if (navigator.share) navigator.share({ text: text }).catch(function () { /* closed */ });
    else copy(text, 'Copied - paste it into the group chat.');
  }

  /* ---------------- the example ---------------- */

  function startDemo(where, role) {
    clearTimeout(pollTimer);
    state.demo = { doc: D.build(where || 'room'), role: role || 'member', where: where || 'room' };
    state.offline = false;
    demoView();
    state.view = 'now';
    history.replaceState(null, '', BASE + '#try');
    draw(); scrollTo(0, 0);
  }
  /** The same example from the other seat - what was tapped so far stays. */
  function startDemoKeep(role) {
    state.demo.role = role; closeSheet(true); demoView(); draw(); scrollTo(0, 0);
  }

  /* ---------------- the account (only for the organizer's second phone) ---------------- */

  function loadMe() {
    return api('GET', 'api/me').then(function (me) { state.me = me; drawTop(); return me; })
      .catch(function () { state.me = { signedIn: false }; drawTop(); return state.me; });
  }
  function drawTop() { $('#acct').textContent = signedIn() ? 'Account' : 'Sign in'; }
  /** Signed in: keep the swaps this phone runs on the account, and bring
   *  the account's to this phone. */
  function syncMine() {
    if (!signedIn() || !state.me.keep) return Promise.resolve();
    var chain = Promise.resolve();
    state.list.filter(function (g) { return g.role === 'host'; }).forEach(function (g) { chain = chain.then(function () { return api('POST', 'api/s/' + encodeURIComponent(g.id) + '/keep').catch(function () { /* gone, or not ours */ }); }); });
    return chain.then(function () { return api('GET', 'api/mine'); }).then(function (r) {
      var have = {}; state.list.forEach(function (g) { have[g.id] = 1; });
      (r.list || []).forEach(function (g) { if (!have[g.id]) state.list.push(g); });
      real.putList(state.list); state.list = real.getList();
      if (state.view === 'home') keepPlace(draw);
    }).catch(function () { /* the phone's own list stands */ });
  }
  var FREE_LINE = 'Yoink is free with no account, and players never need one. A free account does one thing: the swaps you run open on your other phone, as their organizer. One account works across every app on this site.';
  function openAccount() {
    var mode = 'register';
    function draw2(root) {
      $('.body', root).innerHTML =
        '<h2>' + (mode === 'register' ? 'Create a free account' : 'Welcome back') + '</h2><p class="muted">' + esc(FREE_LINE) + '</p>' +
        '<form id="authForm"><label class="field"><span>Your email (for your account only - never shown to players)</span><input class="input" name="email" type="email" autocomplete="email" required></label>' +
        '<label class="field"><span>Password' + (mode === 'register' ? ' (10+ characters)' : '') + '</span><input class="input" name="password" type="password" autocomplete="' + (mode === 'register' ? 'new-password' : 'current-password') + '" required minlength="' + (mode === 'register' ? 10 : 1) + '"></label>' +
        '<div id="authErr"></div><button class="btn block" type="submit">' + (mode === 'register' ? 'Create free account' : 'Sign in') + '</button></form>' +
        (pkOk() && mode === 'login' ? '<button class="btn ghost block" id="pkBtn" type="button">Sign in with Face ID / passkey</button>' : '') +
        '<p class="small muted center mt16">' + (mode === 'register' ? 'Already have an account? <button class="link-btn" id="swap" type="button">Sign in</button>' : 'New here? <button class="link-btn" id="swap" type="button">Create an account</button>') + '</p>';
      function done() { closeSheet(); return loadMe().then(function () { toast('You’re in.'); return syncMine(); }).then(function () { keepPlace(draw); }); }
      $('#swap', root).addEventListener('click', function () { mode = mode === 'register' ? 'login' : 'register'; draw2(root); });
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
    sheet('<h2>Account</h2><p class="small muted">' + esc(state.me.email) + '</p><p class="small">The swaps you run are kept on this account, so they open on your other phone when you sign in there. No player ever sees this address.</p>' +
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

  function quick(kind, payload, okMsg, then) {
    var p;
    try { p = send(kind, payload); } catch (err) { showError(err); return; }
    p.then(function (g) { if (then) then(g); else redraw(); if (okMsg) toast(okMsg); }).catch(function (err) { showError(err); });
  }
  function gCall(method, tail, ok) {
    if (state.demo) { toast(DEMO_OFF); return; }
    api(method, 'api/s/' + encodeURIComponent(state.g.id) + tail).then(ok).catch(function (er) { showError(er); });
  }
  function pressIn(el) { $$('button', el.parentNode).forEach(function (b) { b.setAttribute('aria-pressed', String(b === el)); }); }
  document.addEventListener('click', function (e) {
    var el = e.target.closest('[data-act]'); if (!el) return;
    var a = el.dataset.act, id = el.dataset.id;
    if (a === 'home') { e.preventDefault(); closeSheet(true); go('home'); }
    else if (a === 'tab') { if (state.g) { if (state.demo) { state.view = el.dataset.tab; draw(); scrollTo(0, 0); } else go(el.dataset.tab); } }
    else if (a === 'closesheet') closeSheet();
    else if (a === 'account') { if (signedIn()) openAccountSheet(); else openAccount(); }
    else if (a === 'new') go('new');
    else if (a === 'join') joinSheet('', null);
    else if (a === 'demo') startDemo();
    else if (a === 'demoswap') startDemoKeep(state.demo.role === 'host' ? 'member' : 'host');
    else if (a === 'demowhere') startDemo(state.demo.where === 'remote' ? 'room' : 'remote', state.demo.role);
    else if (a === 'open') enter(id);
    else if (a === 'where') { pressIn(el); var form = el.closest('form'); form.where.value = el.dataset.w; $('#whHint', form).textContent = whereHint(el.dataset.w); }
    else if (a === 'opengift') openSheet();
    else if (a === 'pick') pickSheet(Number(el.dataset.n));
    else if (a === 'pickgo') move({ t: 'open', n: Number($('#sheet').dataset.n) });
    else if (a === 'gift') { if (id) giftSheet(id); }
    else if (a === 'steal') move({ t: C.state(state.g).phase === 'finale' ? 'swap' : 'steal', g: $('#sheet').dataset.gift });
    else if (a === 'keep') { if (confirm('Keep it, and end the swap?')) { var k = C.state(state.g).moves.length; quick('play', { t: 'keep', k: k }, '', function () { draw(); scrollTo(0, 0); }); } }
    else if (a === 'undo') { if (confirm('Take back the last move? Everyone’s phone goes back one step.')) quick('act', { action: { t: 'undo' } }, 'Taken back.'); }
    else if (a === 'start') startSheet();
    else if (a === 'seed') { pressIn(el); $('#sheet').dataset.seed = el.dataset.s; $('#seedHint').textContent = el.dataset.s === 'listed' ? 'The first name listed goes first - and gets the last trade, if this swap has one.' : 'The server shuffles, so nobody can say you picked who goes last.'; }
    else if (a === 'startgo') run('act', { action: { t: 'start', seed: $('#sheet').dataset.seed === 'listed' ? 'listed' : 'random' } }, 'It’s on.', function () { state.view = 'now'; if (!state.demo) history.replaceState(null, '', BASE + '#now'); draw(); scrollTo(0, 0); });
    else if (a === 'restart') { if (confirm('Start over? Every move is cleared and the order is drawn again. The players stay.')) quick('act', { action: { t: 'restart' } }, 'Back to the start.'); }
    else if (a === 'details') detailsSheet();
    else if (a === 'addplayers') addPlayersSheet();
    else if (a === 'signup') signupSheet();
    else if (a === 'wrap') wrapSheet();
    else if (a === 'withdraw') { if (confirm('Take yourself out of the swap?')) quick('me', { action: { t: 'withdraw' } }, 'You’re out of the swap.'); }
    else if (a === 'who') whoSheet();
    else if (a === 'claim') run('me', { action: { t: 'claim', pid: id || '' } }, id ? 'Got it - this phone will say when you’re up.' : 'Okay.');
    else if (a === 'player') playerSheet(id);
    else if (a === 'delplayer') { if (confirm('Take this player out of the swap?')) run('act', { action: { t: 'delplayer', id: id } }, 'Taken out.'); }
    else if (a === 'phones') phonesSheet();
    else if (a === 'kick') { if (confirm('Remove ' + el.dataset.name + '’s phone from this swap?')) run('act', { action: { t: 'kick', tag: id } }, 'Removed.'); }
    else if (a === 'share') shareOut(C.invite(state.g, HERE));
    else if (a === 'shareresult') shareOut(C.summary(state.g, HERE));
    else if (a === 'copylink') { if (state.demo) toast(DEMO_OFF); else copy(link(), 'Link copied.'); }
    else if (a === 'leave') { if (confirm('Leave this swap? You can join again with the link.')) gCall('DELETE', '/me', function () { forgetLocal(state.g.id); state.g = null; go('home'); toast('You’ve left.'); }); }
    else if (a === 'delete') { if (confirm('Delete this swap for everyone? Every move is gone for good.')) gCall('DELETE', '', function () { forgetLocal(state.g.id); state.g = null; go('home'); toast('Deleted.'); }); }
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
  if (/^join=/.test(h0) || h0 === 'try' || h0 === 'new') route();
  else if (state.prefs.cur && h0 !== 'home') enter(state.prefs.cur, TABS.indexOf(h0) >= 0 ? h0 : state.prefs.tab);
  else route();
})();
