/* Champ - the page. Run the tournament from your phone: a knockout bracket
 * or a round robin, live on every phone in the room.
 *
 * Every rule is ChampCore's (champ-core.js): the page draws what the server
 * sent this phone and asks the server to change it. The example ("See one
 * in full swing") runs the SAME rules on a made-up tournament held in
 * memory - nothing in it is sent anywhere.
 *
 * Views: home, new, and - inside a tournament - four tabs:
 *   now      what this phone's player does next, what is on each table,
 *            what is up next, the latest results - or the champion
 *   draw     the bracket (a knockout) or the table and fixtures (a round
 *            robin)
 *   players  who is in, and how each is doing
 *   more     the link to bring people in, how this one runs, leaving
 *
 * Every URL is relative to BASE (the lab mounts the app under /champ/).
 * No inline script, no handler attribute, no style attribute: one click
 * listener reads data-act. Recording a result needs a signal - results are
 * not saved up for later, and the page says so.
 */
(function () {
  'use strict';

  var C = window.ChampCore;
  var D = window.ChampDemo;
  var S = window.ChampStore;
  var QR = window.ChampQR;
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  var BASE = new URL('.', document.baseURI).pathname;
  var HERE = location.origin + BASE;
  var esc = C.esc, plural = C.plural;
  var POLL_MS = 5000;
  var TABS = S.TABS;
  var OFFLINE = 'Recording a result needs a signal - results are not saved up for later.';
  var DEMO_OFF = 'In the example that is switched off.';
  var TICK = '<svg class="tick" viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12.500 4.500 4.500L19 7"/></svg>';
  var CUP = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 4h8v4.500a4 4 0 0 1-8 0zM8 5.500H5v1.200a3.200 3.200 0 0 0 3.200 3.200M16 5.500h3v1.200a3.200 3.200 0 0 1-3.200 3.200M12 12.500V16M8.500 20h7M10 16h4v4h-4z"/></svg>';

  var real = S.local();
  var state = {
    me: null, view: 'home', g: null, demo: null,
    list: real.getList(), prefs: real.getPrefs(), offline: false, just: '', stale: false, round: 0,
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
  function canRecord() { return Boolean(state.g && (state.g.role === 'host' || state.g.open)); }
  function dice(n) { return Math.floor(Math.random() * n); }
  function remember(g) {
    var row = { id: g.id, title: g.title, game: g.game, format: g.format, role: g.role };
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

  /* ---------------- the tournament on screen ---------------- */

  var pollTimer = null;
  function inside() { return Boolean(state.g && TABS.indexOf(state.view) >= 0); }
  function wantPoll() { return Boolean(inside() && !state.demo && document.visibilityState === 'visible'); }
  function schedulePoll(ms) { clearTimeout(pollTimer); if (wantPoll()) pollTimer = setTimeout(poll, ms === undefined ? POLL_MS : ms); }
  function reread() {
    if (!state.g || state.demo) return Promise.resolve();
    var id = state.g.id;
    return api('GET', 'api/c/' + encodeURIComponent(id) + '?since=' + encodeURIComponent(state.g.t)).then(function (r) {
      if (!state.g || state.g.id !== id) return;
      var was = state.offline; state.offline = false;
      if (r.same) { if (was) redraw(); return; }
      var before = C.statusOf(state.g).phase;
      adopt(r.g);
      if (before !== 'done' && C.statusOf(r.g).phase === 'done') state.just = 'champ';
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
    if (state.g && state.g.id === id) { state.g = null; closeSheet(true); go('home'); toast('That tournament isn’t here any more.', 4500); }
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
    return api('GET', 'api/c/' + encodeURIComponent(id)).then(function (r) { state.offline = false; show(r.g, tab); }).catch(function (err) {
      if (err && err.status === 404) { forgetLocal(id); state.view = 'home'; draw(); toast('That tournament isn’t here any more.', 4500); return; }
      var last = real.getLast();
      if (err instanceof TypeError && last && last.g.id === id) { state.offline = true; show(last.g, tab); return; }
      state.view = 'home'; draw(); showError(err);
    });
  }
  function demoView() { state.g = C.view(state.demo.doc, D.who(state.demo.doc, state.demo.role)); }

  /** One change, the same three doors the server has - run on the made-up
   *  tournament in the example. Resolves once state.g is the new copy. */
  function send(kind, payload) {
    var before = C.statusOf(state.g).phase;
    var after = function () { if (before !== 'done' && C.statusOf(state.g).phase === 'done') state.just = 'champ'; };
    if (state.demo) {
      return new Promise(function (resolve) {
        var d = state.demo, who = D.who(d.doc, d.role);
        var ctx = { now: Date.now(), ids: Array.from({ length: C.LIMITS.batch }, function () { return C.newId(dice, 8, 'p'); }), rand: dice };
        var c;
        if (kind === 'result') c = C.report(d.doc, payload.m, payload, who, ctx);
        else if (kind === 'me') c = C.me(d.doc, payload.action, who, ctx);
        else { if (who.role !== 'host') throw C.fail(403, C.HOST_ONLY); c = C.act(d.doc, payload.action, ctx); }
        d.doc = C.patch(d.doc, c); d.doc.v = (d.doc.v || 0) + 1;
        demoView(); after(); resolve(state.g);
      });
    }
    // What the server would refuse for a plain reason is refused here first,
    // by the same rule, so a typing slip costs no round trip. The server
    // still decides.
    var g = state.g, t = payload.action && payload.action.t;
    if (kind === 'result') C.report(g, payload.m, payload, { role: g.role, name: g.you.name }, { now: 0 });
    else if (kind === 'act' && (t === 'addplayers' || t === 'rename' || t === 'details')) C.act(g, payload.action, { now: 0, ids: Array.from({ length: C.LIMITS.batch }, function () { return C.newId(dice, 8, 'p'); }), rand: dice });
    return api('POST', 'api/c/' + encodeURIComponent(state.g.id) + '/' + kind, payload).then(function (r) { state.offline = false; adopt(r.g); after(); return r.g; });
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
    if (g) $$('.drawlabel').forEach(function (el) { el.textContent = g.format === 'rr' ? 'Table' : 'Bracket'; });
    main.className = 'wrap' + (state.view === 'new' ? ' narrow' : '');
    var html;
    if (!inTab) html = state.view === 'new' ? newHtml() : homeHtml();
    else {
      var s = C.schedule(g), st = C.statusOf(g, s);
      html = ribbon() + headHtml(s) + (state.view === 'now' ? nowHtml(s, st) : state.view === 'draw' ? drawHtml(s, st) : state.view === 'players' ? playersHtml(s, st) : moreHtml(s, st));
    }
    main.innerHTML = html;
    if (state.view === 'new') wireNew();
    state.just = '';
    document.title = (g && inTab ? g.title + ' - ' : '') + 'Champ';
  }
  function ribbon() {
    if (state.demo) {
      var d = state.demo;
      return '<div class="ribbon"><b>An example with made-up players</b> - tap anything, nothing is sent. You are ' + esc(state.g.you.name) + (d.role === 'host' ? ', the organizer' : ', a player') + '. <span class="btn-row mt8"><button class="link-btn" type="button" data-act="demoswap">See it as ' + (d.role === 'host' ? 'a player' : 'the organizer') + '</button> <button class="link-btn" type="button" data-act="demoformat">See a ' + (d.format === 'rr' ? 'knockout' : 'round robin') + '</button> <button class="link-btn" type="button" data-act="new">Start your own</button></span></div>';
    }
    if (state.offline) return '<div class="ribbon" role="status">You look offline - this is the last copy this phone saw. ' + esc(OFFLINE) + '</div>';
    return '';
  }
  function chip(kind, label) { return '<span class="chip ' + kind + '">' + esc(label) + '</span>'; }
  function headHtml() {
    var g = state.g, n = Object.keys(g.players).length;
    return '<div class="g-head"><h1>' + esc(g.title) + '</h1><p class="sub">' + esc(C.formatName(g.format) + (g.game ? ' · ' + g.game : '') + ' · ' + plural(n, 'player')) + '</p></div>';
  }
  function twentieths(n, of) { return of > 0 ? Math.max(n > 0 ? 1 : 0, Math.min(20, Math.round(n * 20 / of))) : 0; }
  function nm(pid) { return C.nameOf(state.g, pid); }
  function youTag(pid) { return pid && pid === state.g.you.pid ? ' <span class="tag">(you)</span>' : ''; }
  function tableWord() { return 'Table'; }

  /* ---------------- home and new ---------------- */

  function homeHtml() {
    var list = state.list.length ? '<section class="section"><h2>On this phone</h2><ul class="list mt8">' + state.list.map(function (g) {
      return '<li><button class="item" type="button" data-act="open" data-id="' + esc(g.id) + '"><span class="grow"><span class="t">' + esc(g.title) + '</span><br><span class="s">' + esc(C.formatName(g.format) + (g.game ? ' · ' + g.game : '') + (g.role === 'host' ? ' · you run it' : '')) + '</span></span><span class="tag" aria-hidden="true">Open</span></button></li>';
    }).join('') + '</ul></section>' : '';
    return '<section class="hero"><h1>Run the tournament from your phone.</h1>' +
      '<p class="lede">Ping-pong in the garage, cornhole in the yard, pool at the pub, Mario Kart on the sofa. Add the players and tap Start: every phone in the room shows the bracket, who’s on which table and who’s up next.</p>' +
      '<div class="btn-row"><button class="btn" type="button" data-act="new">Start a tournament</button><button class="btn ghost" type="button" data-act="join">Join with a code</button></div>' +
      '<p class="mt8 mb0"><button class="link-btn" type="button" data-act="demo">See one in full swing</button></p></section>' + list +
      '<section class="section"><h2>How it works</h2><ol class="steps">' +
      '<li><span class="n">1</span><div><h3>Name it and add the players</h3><p class="muted mb0">A knockout bracket or a round robin where everyone plays everyone. Type the names, or send one link and let people add themselves.</p></div></li>' +
      '<li><span class="n">2</span><div><h3>Tap Start</h3><p class="muted mb0">The draw is shuffled by the server’s dice, not by you - byes go where they should, and each match is given a table as one comes free.</p></div></li>' +
      '<li><span class="n">3</span><div><h3>Tap who won</h3><p class="muted mb0">Anyone playing can record a result, with the score or without. The bracket moves on, the next match is called, and every phone says who’s up.</p></div></li>' +
      '</ol></section>' +
      '<section class="section"><p class="small muted">Free, with no sign-in and no app to install. Champ keeps first names and results - it never asks for an email or a phone number - and a tournament deletes itself 30 days after its last result.</p></section>';
  }
  function fmtSeg(cur) {
    return '<div class="field"><span id="fmtLbl">The format</span><div class="seg" role="group" aria-labelledby="fmtLbl"><button type="button" data-act="fmt" data-f="ko" aria-pressed="' + (cur !== 'rr') + '">Knockout</button><button type="button" data-act="fmt" data-f="rr" aria-pressed="' + (cur === 'rr') + '">Round robin</button></div><input type="hidden" name="format" value="' + (cur === 'rr' ? 'rr' : 'ko') + '"></div>' +
      '<p class="small muted hint" id="fmtHint">' + esc(fmtHint(cur)) + '</p>';
  }
  function fmtHint(f) { return f === 'rr' ? 'Everyone plays everyone once; the table decides it. Up to ' + C.LIMITS.rrPlayers + ' players.' : 'Lose and you’re out; win and you go through. Up to ' + C.LIMITS.players + ' players - any number, byes are worked out for you.'; }
  function cupFields(g) {
    g = g || { title: '', game: '', format: 'ko', tables: 1, open: true, signup: true };
    var opts = ''; for (var i = 1; i <= C.LIMITS.tables; i++) opts += '<option value="' + i + '"' + (i === g.tables ? ' selected' : '') + '>' + i + '</option>';
    return '<label class="field"><span>The tournament’s name</span><input class="input" name="title" maxlength="' + C.LIMITS.title + '" value="' + esc(g.title) + '" placeholder="Garage Ping-Pong Cup" required></label>' +
      '<label class="field"><span>The game (optional)</span><input class="input" name="game" maxlength="' + C.LIMITS.game + '" value="' + esc(g.game) + '" placeholder="Ping-pong, first to 11"></label>' +
      (g.started ? '' : fmtSeg(g.format)) +
      '<label class="field"><span>How many matches can be on at once? (tables, courts, boards, controllers)</span><select class="input" name="tables">' + opts + '</select></label>' +
      '<label class="check"><input type="checkbox" name="open"' + (g.open ? ' checked' : '') + '><span>Anyone who joins can record a result</span></label>' +
      '<label class="check"><input type="checkbox" name="signup"' + (g.signup ? ' checked' : '') + '><span>People can add themselves until it starts</span></label>';
  }
  function cupBody(f) {
    var b = { title: f.title.value, game: f.game.value, tables: Number(f.tables.value), open: f.open.checked, signup: f.signup.checked };
    if (f.format) b.format = f.format.value;
    return b;
  }
  function linesOf(v) { return String(v || '').split(/[\n,]+/).map(function (s) { return s.trim(); }).filter(Boolean); }
  function newHtml() {
    return '<h1>Start a tournament</h1><p class="lede mt8">It takes a minute, and you can change all of it until you tap Start.</p>' +
      '<form id="newForm" class="mt24" novalidate><label class="field"><span>Your first name</span><input class="input" name="name" maxlength="' + C.LIMITS.name + '" autocomplete="given-name" value="' + esc(state.prefs.name) + '" required></label>' +
      cupFields() +
      '<label class="field mt16"><span>The players, one to a line - first names or teams (optional: you can add them later, or people can add themselves)</span><textarea class="input" name="players" rows="6" placeholder="Maya&#10;Sam&#10;Dad &amp; Leo"></textarea></label>' +
      '<div id="formErr"></div><button class="btn block" type="submit">Make the tournament</button></form>';
  }
  function wireNew() {
    var f = $('#newForm');
    f.addEventListener('submit', function (e) {
      e.preventDefault();
      var btn = $('button[type=submit]', f); btn.disabled = true;
      var body = cupBody(f); body.name = f.name.value; body.players = linesOf(f.players.value);
      api('POST', 'api/cups', body).then(function (r) {
        state.prefs.name = C.cleanName(f.name.value); savePrefs();
        show(r.g, r.g.order.length || Object.keys(r.g.players).length ? 'now' : 'players');
        if (signedIn()) syncMine();
      }).catch(function (err) { btn.disabled = false; showError(err, $('#formErr')); });
    });
  }

  /* ---------------- a match, drawn ---------------- */

  function feederLabel(s, m, which) {
    if (m.bye) return 'Bye';
    var f = s.format === 'ko' && m.round > 1 ? s.byId['r' + (m.round - 1) + 'm' + (2 * m.idx + (which === 'a' ? 0 : 1))] : null;
    return f && f.a && f.b ? 'Winner of ' + nm(f.a) + ' v ' + nm(f.b) : 'To be decided';
  }
  function sideHtml(s, m, which) {
    var pid = m[which];
    if (!pid) return '<span class="side tbd"><span class="nm">' + esc(feederLabel(s, m, which)) + '</span></span>';
    var cls = 'side', sc = '', win = false;
    if (m.res) { win = m.res.w === which; cls += win ? ' win' : m.res.w === 'd' ? '' : ' lost'; if (C.own(m.res, 'sa')) sc = String(which === 'a' ? m.res.sa : m.res.sb); }
    else if (m.bye) { win = true; cls += ' win'; }
    return '<span class="' + cls + '"><span class="nm">' + esc(nm(pid)) + youTag(pid) + '</span>' + (win ? TICK + '<span class="vh">won</span>' : '') + '<span class="sc">' + esc(sc) + '</span></span>';
  }
  function matchCard(s, m, label) {
    var right = m.bye ? 'Straight through' : m.table ? tableWord() + ' ' + m.table + ' · on now' : m.res ? (m.res.w === 'd' ? 'Drawn' : 'Played') : m.ready ? 'Waiting for a table' : '';
    var inner = '<span class="cap"><span>' + esc(label || C.matchName(s.format, m, s.rounds.length)) + '</span><span>' + esc(right) + '</span></span>' + sideHtml(s, m, 'a') + sideHtml(s, m, 'b');
    if (m.ready && !m.bye) return '<button class="mt' + (m.table ? ' live' : '') + '" type="button" data-act="match" data-id="' + m.id + '">' + inner + '</button>';
    return '<div class="mt">' + inner + '</div>';
  }

  /* ---------------- Now ---------------- */

  function shareCard() {
    var g = state.g;
    return '<section class="section"><h2>Bring everyone in</h2><p class="muted mt8">' + (g.started ? 'Anyone with the link sees the ' + (g.format === 'rr' ? 'table' : 'bracket') + ' live' + (g.open ? ' and can record a result.' : '.') : (g.signup ? 'Send the link: people add themselves to the draw, and see it live once it starts.' : 'Send the link so everyone can follow it live.')) + '</p>' +
      '<p class="code">' + esc(C.formatCode(g.code)) + '</p>' + (QR && !state.demo ? '<div class="qrbox">' + QR.svg(C.joinLink(HERE, g.code), 'Scan to join ' + g.title) + '</div>' : '') +
      '<div class="btn-row mt8"><button class="btn" type="button" data-act="share">Share the link</button><button class="btn ghost" type="button" data-act="copylink">Copy it</button></div></section>';
  }
  function youHtml(s) {
    var g = state.g, pid = g.you.pid;
    if (!pid) return Object.keys(g.players).length ? '<p class="quietline small muted">Playing? <button class="link-btn" type="button" data-act="who">Tell this phone who you are</button> and it says when you’re up.</p>' : '';
    var n = C.nextFor(g, pid, s);
    if (!n) return '';
    var k, v, sub = '', btn = '';
    if (n.kind === 'play') {
      if (n.table) { k = 'You’re on now'; v = tableWord() + ' ' + n.table + ' · v ' + nm(n.opp); if (canRecord()) btn = '<button class="btn" type="button" data-act="match" data-id="' + n.match.id + '">Record the result</button>'; }
      else { k = 'You’re up soon'; v = 'v ' + nm(n.opp); sub = n.ahead ? plural(n.ahead, 'match', 'matches') + ' before yours gets a table.' : 'Yours is next when a table comes free.'; }
      sub = C.matchName(s.format, n.match, s.rounds.length) + (sub ? ' · ' + sub : '');
    } else if (n.kind === 'wait') {
      k = 'You’re waiting'; v = n.feeder && n.feeder.a && n.feeder.b ? 'For the winner of ' + nm(n.feeder.a) + ' v ' + nm(n.feeder.b) : 'For your next opponent';
      sub = 'Your next match is the ' + C.matchName(s.format, n.match, s.rounds.length).toLowerCase() + '.';
    } else if (n.kind === 'out') {
      k = 'You’re out'; v = 'Beaten by ' + nm(n.match.w); sub = 'In the ' + C.matchName(s.format, n.match, s.rounds.length).toLowerCase() + '. Stick around - someone has to keep score.';
    } else if (n.kind === 'finished') { k = 'You’ve played all yours'; v = 'Now it’s down to the others'; }
    else return '';
    return '<div class="you"><p class="k">' + esc(k) + '</p><p class="v">' + esc(v) + '</p>' + (sub ? '<p class="s">' + esc(sub) + '</p>' : '') + btn + '</div>';
  }
  function latestHtml(s, max) {
    var done = s.list.filter(function (m) { return m.res; }).sort(function (a, b) { return b.res.at - a.res.at; }).slice(0, max);
    if (!done.length) return '';
    return '<section class="section"><h2>Latest results</h2><ul class="list mt8">' + done.map(function (m) {
      return '<li><button class="item" type="button" data-act="match" data-id="' + m.id + '"><span class="grow"><span class="t">' + esc(C.resultLine(state.g, m)) + '</span><br><span class="s">' + esc(C.matchName(s.format, m, s.rounds.length)) + '</span></span></button></li>';
    }).join('') + '</ul></section>';
  }
  function standingsHtml(s, top) {
    var rows = C.standings(state.g, s);
    if (top) rows = rows.slice(0, top);
    return '<div class="tablebox"><table class="standings"><thead><tr><th scope="col"><span class="vh">Place</span>#</th><th scope="col">Player</th><th scope="col"><abbr title="Played">P</abbr></th><th scope="col"><abbr title="Won">W</abbr></th><th scope="col"><abbr title="Drawn">D</abbr></th><th scope="col"><abbr title="Lost">L</abbr></th><th scope="col"><abbr title="Score difference">+/-</abbr></th><th scope="col"><abbr title="Points">Pts</abbr></th></tr></thead><tbody>' +
      rows.map(function (r) { return '<tr><td>' + r.rank + '</td><td>' + esc(r.name) + youTag(r.id) + '</td><td>' + r.p + '</td><td>' + r.w + '</td><td>' + r.d + '</td><td>' + r.l + '</td><td>' + (r.diff > 0 ? '+' : '') + r.diff + '</td><td>' + r.pts + '</td></tr>'; }).join('') +
      '</tbody></table></div>';
  }
  function setupHtml() {
    var g = state.g, ids = C.playerIds(g), n = ids.length, host = isHost(), mine = g.you.pid && g.players[g.you.pid];
    var acts = '';
    if (host) acts = '<div class="btn-row mt16"><button class="btn" type="button" data-act="start"' + (n < 2 ? ' disabled' : '') + '>Start the tournament</button><button class="btn ghost" type="button" data-act="addplayers">Add players</button></div>';
    else if (mine) acts = '<p class="mt16 okline">' + chip('s-ok', 'You’re in') + '<span>as ' + esc(mine.name) + '.</span>' + (mine.mine ? ' <button class="link-btn" type="button" data-act="withdraw">Take me out</button>' : '') + '</p>';
    else if (g.signup) acts = '<div class="btn-row mt16"><button class="btn" type="button" data-act="signup">Add me to the draw</button>' + (n ? '<button class="btn ghost" type="button" data-act="who">I’m already on the list</button>' : '') + '</div>';
    else if (n) acts = '<div class="btn-row mt16"><button class="btn ghost" type="button" data-act="who">Tell this phone who you are</button></div>';
    return '<section class="section"><p class="big">' + esc(n ? plural(n, 'player') + ' in the draw' : 'No players yet') + '</p><p class="muted">' + esc(n ? C.sizeLine(n, g.format) : (host ? 'Add them yourself, or send the link and let people add themselves.' : 'Waiting for ' + g.hostName + ' to add the players.')) + (host || !n ? '' : ' ' + esc(g.hostName) + ' starts it.') + '</p>' + acts +
      (n ? '<div class="chips">' + ids.map(function (id) { return chip(id === g.you.pid ? 's-way' : '', g.players[id].name); }).join('') + '</div>' : '') + '</section>' + shareCard();
  }
  function champHtml(s, st) {
    var g = state.g, names = st.champs.map(nm), how;
    if (s.format === 'ko') how = C.resultLine(g, st.final) + ' in the final.';
    else { var top = C.standings(g, s)[0]; how = names.length > 1 ? 'Level on points, on the matches between them and on the scores - play a decider.' : plural(top.w, 'win') + ' from ' + plural(top.p, 'match', 'matches') + ' - top of the table.'; }
    return '<section class="champ' + (state.just === 'champ' ? ' just' : '') + '"><div class="cup">' + CUP + '</div><p class="k">' + (names.length > 1 ? 'Joint champions' : 'Champion') + '</p><p class="who">' + esc(C.list(names)) + '</p><p class="how">' + esc(how) + '</p>' +
      '<div class="btn-row"><button class="btn" type="button" data-act="shareresult">Share the result</button>' + (isHost() ? '<button class="btn ghost" type="button" data-act="restart">Play it again</button>' : '') + '</div></section>' +
      (s.format === 'rr' ? '<section class="section"><h2>Final table</h2>' + standingsHtml(s) + '</section>' : '');
  }
  function nowHtml(s, st) {
    var g = state.g;
    if (st.phase === 'setup') return setupHtml();
    if (st.phase === 'done') return champHtml(s, st) + latestHtml(s, 6);
    var T = g.tables, onBy = {}, t;
    s.list.forEach(function (m) { if (m.table) onBy[m.table] = m; });
    var tables = '';
    for (t = 1; t <= T; t++) {
      var m = onBy[t];
      if (m) tables += '<div class="tbl"><p class="lbl"><span>' + tableWord() + ' ' + t + '</span><span>' + esc(C.matchName(s.format, m, s.rounds.length)) + '</span></p><p class="vs">' + esc(nm(m.a)) + youTag(m.a) + ' <i>v</i> ' + esc(nm(m.b)) + youTag(m.b) + '</p>' + (canRecord() ? '<button class="btn small" type="button" data-act="match" data-id="' + m.id + '">Record the result</button>' : '') + '</div>';
      else if (T > 1) tables += '<div class="tbl free"><p class="lbl"><span>' + tableWord() + ' ' + t + '</span></p><p class="vs">Free - the next match isn’t ready yet.</p></div>';
    }
    var queue = s.list.filter(function (x) { return x.ready && !x.done && !x.table; }).slice(0, 4);
    var pending = s.format === 'ko' ? s.list.filter(function (x) { return !x.ready && !x.done; }).slice(0, queue.length ? 1 : 2) : [];
    var next = queue.concat(pending);
    return youHtml(s) +
      '<div class="progress"><p>' + esc(st.played + ' of ' + plural(st.total, 'match', 'matches') + ' played') + '</p><div class="bar" role="img" aria-label="' + esc(st.played + ' of ' + st.total + ' played') + '"><i class="p' + twentieths(st.played, st.total) + '"></i></div></div>' +
      '<section class="section"><h2>On now</h2><div class="tables">' + (tables || '<p class="muted">Nothing is on - the next match is waiting for its players.</p>') + '</div></section>' +
      (next.length ? '<section class="section"><h2>Up next</h2><div class="mlist">' + next.map(function (x) { return matchCard(s, x); }).join('') + '</div></section>' : '') +
      latestHtml(s, 4);
  }

  /* ---------------- Bracket / Table ---------------- */

  function curRound(s) {
    if (state.round >= 1 && state.round <= s.rounds.length) return state.round;
    for (var i = 0; i < s.rounds.length; i++) if (s.rounds[i].matches.some(function (m) { return !m.done; })) return i + 1;
    return s.rounds.length;
  }
  function drawHtml(s, st) {
    var g = state.g;
    if (st.phase === 'setup') return '<section class="section"><p class="big">' + (g.format === 'rr' ? 'The fixtures are made' : 'The bracket is drawn') + ' when ' + esc(isHost() ? 'you tap' : g.hostName + ' taps') + ' Start.</p><p class="muted">' + esc(C.sizeLine(Object.keys(g.players).length, g.format)) + '</p>' + (isHost() ? '<div class="btn-row mt16"><button class="btn" type="button" data-act="start"' + (Object.keys(g.players).length < 2 ? ' disabled' : '') + '>Start the tournament</button></div>' : '') + '</section>';
    var cur = curRound(s);
    var rounds = s.rounds.map(function (rd) {
      return '<section class="rd' + (rd.n === cur ? ' cur' : '') + '"><h3>' + esc(rd.name) + '</h3><div class="mlist">' + rd.matches.map(function (m) { return matchCard(s, m, s.format === 'ko' ? (s.rounds.length - rd.n > 2 || rd.matches.length > 1 ? 'Match ' + (m.idx + 1) : rd.name) : ' '); }).join('') + '</div>' + (rd.rest ? '<p class="rest">' + esc(nm(rd.rest)) + ' sits this round out.</p>' : '') + '</section>';
    }).join('');
    if (s.format === 'rr') return '<div class="rr"><section class="section"><h2>The table</h2>' + standingsHtml(s) + '<p class="small muted mt8">Two points a win, one a draw. Level on points: the matches between them, then the score difference, then the score.</p></section><section class="section"><h2>Fixtures</h2><div class="rounds">' + rounds + '</div></section></div>';
    var nav = s.rounds.length > 1 ? '<div class="rdnav"><div class="seg" role="group" aria-label="Round">' + s.rounds.map(function (rd) { return '<button type="button" data-act="round" data-r="' + rd.n + '" aria-pressed="' + (rd.n === cur) + '">' + esc(shortRound(rd, s)) + '</button>'; }).join('') + '</div></div>' : '';
    return '<div class="ko">' + nav + '<div class="rounds cols' + Math.min(5, s.rounds.length) + '">' + rounds + '</div></div>';
  }
  function shortRound(rd, s) { var left = s.rounds.length - rd.n; return left === 0 ? 'Final' : left === 1 ? 'Semis' : left === 2 ? 'Quarters' : 'Last ' + Math.pow(2, left + 1); }

  /* ---------------- Players ---------------- */

  function playerLine(s, st, pid, table) {
    var g = state.g;
    if (st.phase === 'setup') return g.players[pid].mine ? 'In the draw - you added this one' : 'In the draw';
    if (s.format === 'rr') { var r = table[pid]; return r ? (st.phase === 'done' && r.rank === 1 ? 'Champion · ' : '') + plural(r.w, 'win') + (r.d ? ', ' + plural(r.d, 'draw') : '') + ', ' + plural(r.l, 'loss', 'losses') + ' · ' + plural(r.pts, 'pt') : ''; }
    var n = C.nextFor(g, pid, s);
    if (!n) return '';
    if (n.kind === 'champ') return 'Champion';
    if (n.kind === 'out') return 'Out in the ' + C.roundName('ko', n.match.round, s.rounds.length).toLowerCase().replace(/s$/, '');
    if (n.kind === 'play') return (n.table ? 'On ' + tableWord().toLowerCase() + ' ' + n.table + ' now' : 'Next') + ': v ' + nm(n.opp);
    return 'Through to the ' + C.roundName('ko', n.match.round, s.rounds.length).toLowerCase().replace(/s$/, '');
  }
  function playersHtml(s, st) {
    var g = state.g, ids = st.phase === 'setup' ? C.playerIds(g) : g.order.slice(), host = isHost(), table = {};
    if (s.format === 'rr' && st.phase !== 'setup') { var rows = C.standings(g, s); rows.forEach(function (r) { table[r.id] = r; }); ids = rows.map(function (r) { return r.id; }); }
    var acts = '';
    if (st.phase === 'setup') {
      if (host) acts = '<div class="addbar"><button class="btn" type="button" data-act="addplayers">Add players</button></div>';
      else if (g.signup && !(g.you.pid && g.players[g.you.pid])) acts = '<div class="addbar"><button class="btn" type="button" data-act="signup">Add me to the draw</button></div>';
    }
    if (!ids.length) return '<p class="empty">' + (host ? 'Nobody is in the draw yet. Add the players here, or send the link from More and let people add themselves.' : 'Nobody is in the draw yet.') + '</p>' + acts;
    return '<section class="section"><ul class="list">' + ids.map(function (id) {
      return '<li><button class="item" type="button" data-act="player" data-id="' + id + '"><span class="av" aria-hidden="true">' + esc(C.initials(g.players[id].name)) + '</span><span class="grow"><span class="t">' + esc(g.players[id].name) + youTag(id) + '</span><br><span class="s">' + esc(playerLine(s, st, id, table)) + '</span></span></button></li>';
    }).join('') + '</ul>' + acts + (st.phase !== 'setup' && host ? '<p class="small muted mt16">The players are fixed once it has started. To change them, start over from More.</p>' : '') + '</section>';
  }

  /* ---------------- More ---------------- */

  function moreHtml(s, st) {
    var g = state.g, host = isHost();
    var rules = [
      C.formatName(g.format) + (g.format === 'rr' ? ': everyone plays everyone once.' : ': lose and you’re out.'),
      g.tables === 1 ? 'One match on at a time.' : g.tables + ' matches on at once.',
      g.open ? 'Anyone here can record a result. Only ' + (host ? 'you' : g.hostName) + ' can change one.' : 'Only ' + (host ? 'you record' : g.hostName + ' records') + ' results.',
      st.phase === 'setup' ? (g.signup ? 'People can add themselves until it starts.' : (host ? 'You add' : g.hostName + ' adds') + ' the players.') : 'The draw was shuffled by the server, not by ' + (host ? 'you' : g.hostName) + ' - unless it was started “as listed”.',
      plural(g.phones, 'other phone') + ' joined.',
    ];
    return shareCard() +
      '<section class="section"><h2>How this one runs</h2><ul class="list mt8">' + rules.map(function (r) { return '<li><div class="item"><span class="grow">' + esc(r) + '</span></div></li>'; }).join('') + '</ul>' +
      (host ? '<div class="btn-row mt16"><button class="btn ghost" type="button" data-act="details">Change the details</button>' + (g.phones ? '<button class="btn ghost" type="button" data-act="phones">See the phones</button>' : '') + (g.started ? '<button class="btn ghost" type="button" data-act="restart">Start over</button>' : '') + '</div>' : '') + '</section>' +
      '<section class="section"><h2>What Champ keeps</h2><p class="muted mt8">First names, team names and results - nothing else. Champ never asks for an email or a phone number, and this tournament deletes itself 30 days after its last result.' + (host ? ' A free account does one thing: this tournament opens on your other phone, as its organizer.' : '') + '</p>' +
      '<div class="btn-row">' + (host ? '<button class="btn danger" type="button" data-act="delete">Delete the tournament</button>' : '<button class="btn danger" type="button" data-act="leave">Leave this tournament</button>') + '</div></section>';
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
      .catch(function (err) { showError(err, $('#formErr')); });
  }

  function resultSheet(mid) {
    var g = state.g, s = C.schedule(g), m = s.byId[mid];
    if (!m || !m.ready) return;
    var A = nm(m.a), B = nm(m.b), host = isHost(), title = C.matchName(s.format, m, s.rounds.length);
    var head = '<h2>' + esc(title) + '</h2><p class="muted">' + esc((m.table ? tableWord() + ' ' + m.table + ' · ' : '') + A + ' v ' + B) + '</p>';
    if (m.res && !host) { sheet(head + '<p class="big">' + esc(C.resultLine(g, m)) + '</p><p class="small muted">' + esc((m.res.by ? 'Recorded by ' + m.res.by + '. ' : '') + 'Only ' + g.hostName + ' can change a result once it is in.') + '</p>'); return; }
    if (!canRecord()) { sheet(head + '<p class="small muted">Only ' + esc(g.hostName) + ' records results in this tournament.</p>'); return; }
    var val = function (k) { return m.res && C.own(m.res, k) ? String(m.res[k]) : ''; };
    sheet(head + (m.res ? '<p class="okline">' + chip('s-done', 'In') + '<span>' + esc(C.resultLine(g, m)) + (m.res.by ? ' - recorded by ' + esc(m.res.by) : '') + '</span></p>' : '') +
      '<form id="resForm" novalidate><div class="two"><label class="field"><span>' + esc(A) + '</span><input class="input score" name="sa" inputmode="numeric" pattern="[0-9]*" maxlength="3" autocomplete="off" value="' + esc(val('sa')) + '"></label>' +
      '<label class="field"><span>' + esc(B) + '</span><input class="input score" name="sb" inputmode="numeric" pattern="[0-9]*" maxlength="3" autocomplete="off" value="' + esc(val('sb')) + '"></label></div>' +
      '<div id="formErr"></div><button class="btn block" type="submit">Save the score</button></form>' +
      '<h3>No score? Just say who won</h3><div class="btn-row"><button class="btn ghost" type="button" data-act="win" data-w="a">' + esc(A) + ' won</button><button class="btn ghost" type="button" data-act="win" data-w="b">' + esc(B) + ' won</button>' + (s.format === 'rr' ? '<button class="btn ghost" type="button" data-act="win" data-w="d">A draw</button>' : '') + '</div>' +
      (m.res && host ? '<div class="btn-row mt16"><button class="btn danger" type="button" data-act="clearres">Clear this result</button></div>' : ''), function (root) {
      root.dataset.mid = mid;
      $('#resForm', root).addEventListener('submit', function (e) {
        e.preventDefault();
        var f = e.target, sa = f.sa.value.trim(), sb = f.sb.value.trim();
        if (sa === '' || sb === '' || !/^\d{1,3}$/.test(sa) || !/^\d{1,3}$/.test(sb)) { showError(new Error('Type both scores as whole numbers - or just tap who won.'), $('#formErr')); return; }
        saveResult(mid, { sa: Number(sa), sb: Number(sb) });
      });
    });
  }
  function saveResult(mid, body) {
    body.m = mid;
    run('result', body, '', function (g) {
      var m = C.schedule(g).byId[mid], msg = m && m.res ? C.resultLine(g, m) + '.' : 'Cleared.';
      redraw(); toast(msg); say(msg);
    });
  }
  function startSheet() {
    var g = state.g, n = Object.keys(g.players).length;
    sheet('<h2>Start the tournament</h2><p class="muted">' + esc(C.sizeLine(n, g.format)) + ' ' + esc(g.tables === 1 ? 'One match on at a time.' : g.tables + ' matches on at once.') + '</p>' +
      '<div class="field"><span id="seedLbl">The draw</span><div class="seg" role="group" aria-labelledby="seedLbl"><button type="button" data-act="seed" data-s="random" aria-pressed="true">Shuffle it</button><button type="button" data-act="seed" data-s="listed" aria-pressed="false">Keep the order listed</button></div></div>' +
      '<p class="small muted hint" id="seedHint">The server shuffles, so nobody can say you picked your own side of the bracket.</p>' +
      '<p class="small muted">Once it starts the players are fixed. You can start over at any time.</p><div id="formErr"></div><button class="btn block" type="button" data-act="startgo">Start</button>', function (root) { root.dataset.seed = 'random'; });
  }
  function detailsSheet() {
    sheet('<h2>The details</h2><form id="detForm" novalidate>' + cupFields(state.g) + '<div id="formErr"></div><button class="btn block" type="submit">Save</button></form>', function (root) {
      var f = $('#detForm', root);
      f.addEventListener('submit', function (e) { e.preventDefault(); var a = cupBody(f); a.t = 'details'; run('act', { action: a }, 'Saved.'); });
    });
  }
  function addPlayersSheet() {
    var g = state.g, left = C.maxPlayers(g.format) - Object.keys(g.players).length;
    sheet('<h2>Add players</h2><p class="muted">One to a line - first names or teams. Room for ' + esc(plural(Math.max(0, left), 'more', 'more')) + '.</p><form id="addForm" novalidate><label class="field"><span>Names</span><textarea class="input" name="names" rows="6" placeholder="Maya&#10;Sam&#10;Dad &amp; Leo"></textarea></label><div id="formErr"></div><button class="btn block" type="submit">Add them</button></form>', function (root) {
      var f = $('#addForm', root);
      f.addEventListener('submit', function (e) { e.preventDefault(); run('act', { action: { t: 'addplayers', names: linesOf(f.names.value) } }, 'Added.'); });
      setTimeout(function () { try { f.names.focus(); } catch (e) { /* ignore */ } }, 60);
    });
  }
  function signupSheet() {
    var g = state.g;
    sheet('<h2>Add me to the draw</h2><p class="muted">Your first name, or your team’s. It is all Champ keeps about you.</p><form id="suForm" novalidate><label class="field"><span>Play as</span><input class="input" name="name" maxlength="' + C.LIMITS.player + '" value="' + esc(g.you.name) + '" required></label><div id="formErr"></div><button class="btn block" type="submit">I’m in</button></form>', function (root) {
      var f = $('#suForm', root);
      f.addEventListener('submit', function (e) { e.preventDefault(); run('me', { action: { t: 'signup', name: f.name.value } }, 'You’re in the draw.'); });
    });
  }
  function whoSheet() {
    var g = state.g, ids = C.playerIds(g);
    sheet('<h2>Which one is you?</h2><p class="muted">Only so this phone can say when you’re up. It changes nothing for anyone else.</p><div id="formErr"></div><ul class="list">' + ids.map(function (id) {
      return '<li><button class="item" type="button" data-act="claim" data-id="' + id + '"><span class="av" aria-hidden="true">' + esc(C.initials(g.players[id].name)) + '</span><span class="grow"><span class="t">' + esc(g.players[id].name) + youTag(id) + '</span></span></button></li>';
    }).join('') + '</ul>' + (g.you.pid ? '<button class="btn ghost block" type="button" data-act="claim" data-id="">I’m not playing</button>' : ''));
  }
  function playerSheet(pid) {
    var g = state.g, p = g.players[pid];
    if (!p) return;
    var host = isHost(), mine = g.you.pid === pid;
    sheet('<h2>' + esc(p.name) + '</h2>' +
      (host ? '<form id="rnForm" novalidate><label class="field"><span>Name</span><input class="input" name="name" maxlength="' + C.LIMITS.player + '" value="' + esc(p.name) + '" required></label><div id="formErr"></div><button class="btn block" type="submit">Save the name</button></form>' : '<div id="formErr"></div>') +
      '<button class="btn ghost block" type="button" data-act="claim" data-id="' + (mine ? '' : pid) + '">' + (mine ? 'This isn’t me' : 'This is me') + '</button>' +
      (host && !g.started ? '<button class="btn danger block" type="button" data-act="delplayer" data-id="' + pid + '">Take out of the draw</button>' : ''), function (root) {
      var f = $('#rnForm', root);
      if (f) f.addEventListener('submit', function (e) { e.preventDefault(); run('act', { action: { t: 'rename', id: pid, name: f.name.value } }, 'Saved.'); });
    });
  }
  function phonesSheet() {
    var g = state.g, list = g.members || [];
    sheet('<h2>' + esc(plural(list.length, 'phone')) + ' joined</h2><p class="muted">First names only. Remove one that should not be recording results - it can join again with the link, so close recording to everyone else in the details if it keeps happening.</p><div id="formErr"></div><ul class="list">' + list.map(function (m) {
      return '<li><div class="item"><span class="grow"><span class="t">' + esc(m.name) + '</span>' + (m.pid ? '<br><span class="s">Playing as ' + esc(nm(m.pid)) + '</span>' : '') + '</span><button class="btn small ghost" type="button" data-act="kick" data-id="' + esc(m.tag) + '" data-name="' + esc(m.name) + '">Remove</button></div></li>';
    }).join('') + '</ul>');
  }
  function joinSheet(code, info) {
    var head = info ? '<h2>Join ' + esc(info.title) + '</h2><p class="muted">' + esc(C.formatName(info.format) + (info.game ? ' · ' + info.game : '') + ' · ' + plural(info.players, 'player') + ' · run by ' + info.host + (info.started ? ' · already under way' : '')) + '</p>' : '<h2>Join a tournament</h2><p class="muted">Type the six-character code from whoever is running it.</p>';
    sheet(head + '<form id="joinForm" novalidate>' + (info ? '' : '<label class="field"><span>The code</span><input class="input score" name="code" maxlength="7" autocapitalize="characters" autocomplete="off" spellcheck="false" required></label>') +
      '<label class="field"><span>Your first name</span><input class="input" name="name" maxlength="' + C.LIMITS.name + '" autocomplete="given-name" value="' + esc(state.prefs.name) + '" required></label><p class="small muted hint">It is all Champ asks for: no email, no phone number, no account.</p><div id="formErr"></div><button class="btn block" type="submit">Join</button></form>', function (root) {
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

  function startDemo(format, role) {
    clearTimeout(pollTimer);
    state.demo = { doc: D.build(format || 'ko'), role: role || 'member', format: format || 'ko' };
    state.offline = false; state.round = 0;
    demoView();
    state.view = 'now';
    history.replaceState(null, '', BASE + '#try');
    draw(); scrollTo(0, 0);
  }

  /* ---------------- the account (only for the organizer's second phone) ---------------- */

  function loadMe() {
    return api('GET', 'api/me').then(function (me) { state.me = me; drawTop(); return me; })
      .catch(function () { state.me = { signedIn: false }; drawTop(); return state.me; });
  }
  function drawTop() { $('#acct').textContent = signedIn() ? 'Account' : 'Sign in'; }
  /** Signed in: keep the tournaments this phone runs on the account, and
   *  bring the account's to this phone. */
  function syncMine() {
    if (!signedIn() || !state.me.keep) return Promise.resolve();
    var chain = Promise.resolve();
    state.list.filter(function (g) { return g.role === 'host'; }).forEach(function (g) { chain = chain.then(function () { return api('POST', 'api/c/' + encodeURIComponent(g.id) + '/keep').catch(function () { /* gone, or not ours */ }); }); });
    return chain.then(function () { return api('GET', 'api/mine'); }).then(function (r) {
      var have = {}; state.list.forEach(function (g) { have[g.id] = 1; });
      (r.list || []).forEach(function (g) { if (!have[g.id]) state.list.push(g); });
      real.putList(state.list); state.list = real.getList();
      if (state.view === 'home') keepPlace(draw);
    }).catch(function () { /* the phone's own list stands */ });
  }
  var FREE_LINE = 'Champ is free with no account, and players never need one. A free account does one thing: the tournaments you run open on your other phone, as their organizer. One account works across every app on this site.';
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
    sheet('<h2>Account</h2><p class="small muted">' + esc(state.me.email) + '</p><p class="small">The tournaments you run are kept on this account, so they open on your other phone when you sign in there. No player ever sees this address.</p>' +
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
    api(method, 'api/c/' + encodeURIComponent(state.g.id) + tail).then(ok).catch(function (er) { showError(er); });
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
    else if (a === 'demoswap') startDemoKeep(state.demo.format, state.demo.role === 'host' ? 'member' : 'host');
    else if (a === 'demoformat') startDemo(state.demo.format === 'rr' ? 'ko' : 'rr', state.demo.role);
    else if (a === 'open') enter(id);
    else if (a === 'fmt') { pressIn(el); var form = el.closest('form'); form.format.value = el.dataset.f; $('#fmtHint', form).textContent = fmtHint(el.dataset.f); }
    else if (a === 'round') { state.round = Number(el.dataset.r); redraw(); var b = $('[data-act="round"][data-r="' + state.round + '"]'); if (b) b.focus({ preventScroll: true }); }
    else if (a === 'match') resultSheet(id);
    else if (a === 'win') saveResult($('#sheet').dataset.mid, { w: el.dataset.w });
    else if (a === 'clearres') { if (confirm('Clear this result? The match goes back to waiting to be played.')) saveResult($('#sheet').dataset.mid, { clear: true }); }
    else if (a === 'start') startSheet();
    else if (a === 'seed') { pressIn(el); $('#sheet').dataset.seed = el.dataset.s; $('#seedHint').textContent = el.dataset.s === 'listed' ? 'The first name listed is the top seed: it meets the lowest, and the top two can only meet in the final.' : 'The server shuffles, so nobody can say you picked your own side of the bracket.'; }
    else if (a === 'startgo') run('act', { action: { t: 'start', seed: $('#sheet').dataset.seed === 'listed' ? 'listed' : 'random' } }, 'It’s on.', function () { state.round = 0; state.view = 'now'; if (!state.demo) history.replaceState(null, '', BASE + '#now'); draw(); scrollTo(0, 0); });
    else if (a === 'restart') { if (confirm('Start over? Every result is cleared and the draw is made again. The players stay.')) quick('act', { action: { t: 'restart' } }, 'Back to the start.', function () { state.round = 0; redraw(); }); }
    else if (a === 'details') detailsSheet();
    else if (a === 'addplayers') addPlayersSheet();
    else if (a === 'signup') signupSheet();
    else if (a === 'withdraw') { if (confirm('Take yourself out of the draw?')) quick('me', { action: { t: 'withdraw' } }, 'You’re out of the draw.'); }
    else if (a === 'who') whoSheet();
    else if (a === 'claim') run('me', { action: { t: 'claim', pid: id || '' } }, id ? 'Got it - this phone will say when you’re up.' : 'Okay.');
    else if (a === 'player') playerSheet(id);
    else if (a === 'delplayer') { if (confirm('Take this player out of the draw?')) run('act', { action: { t: 'delplayer', id: id } }, 'Taken out.'); }
    else if (a === 'phones') phonesSheet();
    else if (a === 'kick') { if (confirm('Remove ' + el.dataset.name + '’s phone from this tournament?')) run('act', { action: { t: 'kick', tag: id } }, 'Removed.'); }
    else if (a === 'share') shareOut(C.invite(state.g, HERE));
    else if (a === 'shareresult') shareOut(C.summary(state.g, HERE));
    else if (a === 'copylink') { if (state.demo) toast(DEMO_OFF); else copy(link(), 'Link copied.'); }
    else if (a === 'leave') { if (confirm('Leave this tournament? You can join again with the link.')) gCall('DELETE', '/me', function () { forgetLocal(state.g.id); state.g = null; go('home'); toast('You’ve left.'); }); }
    else if (a === 'delete') { if (confirm('Delete this tournament for everyone? Every result is gone for good.')) gCall('DELETE', '', function () { forgetLocal(state.g.id); state.g = null; go('home'); toast('Deleted.'); }); }
  });
  /** The same example from the other seat - what was tapped so far stays. */
  function startDemoKeep(format, role) {
    state.demo.role = role; closeSheet(true); demoView(); draw(); scrollTo(0, 0);
  }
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
