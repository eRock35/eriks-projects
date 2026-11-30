/* Aisle - the page. Count the whole shop in an afternoon: every phone takes
 * a section, counts are checked against the books, and what differs is
 * counted again.
 *
 * Every rule is AisleCore's (aisle-core.js): the page draws what the server
 * sent this phone and asks the server to change it. The example ("See one
 * half-counted") runs the SAME rules on a made-up shop held in memory -
 * nothing in it is sent anywhere.
 *
 * Views: home, new, and - inside a count - four tabs:
 *   count   the items, each with a stepper; a first count saves itself, a
 *           second count is saved with a tap
 *   secs    the sections: how far along each is, and who has it
 *   check   the organizer's report (differences, stock at cost, the CSV) -
 *           or, for a counter, what needs counting again
 *   more    the link to bring people in, how this one runs, leaving
 *
 * Every URL is relative to BASE (the lab mounts the app under /aisle/).
 * No inline script, no handler attribute, no style attribute: one click
 * listener reads data-act. A number counted with no signal is kept on the
 * phone and sent when the signal is back.
 */
(function () {
  'use strict';

  var C = window.AisleCore;
  var D = window.AisleDemo;
  var S = window.AisleStore;
  var QR = window.AisleQR;
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  var BASE = new URL('.', document.baseURI).pathname;
  var HERE = location.origin + BASE;
  var esc = C.esc, plural = C.plural;
  var POLL_MS = 6000;
  var SAVE_MS = 800;
  var TABS = S.TABS;
  var OFFLINE = 'Keep counting - your numbers are kept on this phone and sent when the signal is back.';
  var DEMO_OFF = 'In the example that is switched off.';
  var FORMAT = 'One item to a line: the name, how many the books say, what one costs. Paste straight from a spreadsheet, or type commas. Both numbers are optional, a code can come first, and a line starting with # names a section.';
  var SAMPLE = '# Front shelves&#10;Soy candle - cedar, 24, 6.50&#10;Stoneware mug, 30, 5.25&#10;# Back room&#10;Gift wrap roll, 45, 1.10';

  var PRECHECK = ['details', 'additems', 'item', 'addsec', 'rensec', 'delsec'];

  var real = S.local();
  var state = {
    me: null, view: 'home', g: null, demo: null,
    list: real.getList(), prefs: real.getPrefs(), offline: false, stale: false,
    sec: '', filter: 'todo', find: '', keep: {}, draft: {}, queue: {}, sending: false,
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
    if (err instanceof TypeError) msg = 'You look offline. That needs a signal - only counting is saved up for later.';
    if (where) { where.innerHTML = '<p class="err" role="alert">' + esc(msg) + '</p>'; } else toast(msg, 4500);
  }
  function signedIn() { return Boolean(state.me && state.me.signedIn); }
  function pkOk() { return Boolean(window.Passkey && Passkey.supported() && !/\.run\.app$/.test(location.hostname)); }
  function savePrefs() { real.putPrefs(state.prefs); }
  function isHost() { return Boolean(state.g && state.g.role === 'host'); }
  function dice(n) { return Math.floor(Math.random() * n); }
  function remember(g) {
    var row = { id: g.id, title: g.title, role: g.role };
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
    real.putQueue(id, {});
  }

  /* ---------------- the count on screen ---------------- */

  var pollTimer = null, saveTimer = null;
  function inside() { return Boolean(state.g && TABS.indexOf(state.view) >= 0); }
  function wantPoll() { return Boolean(inside() && !state.demo && document.visibilityState === 'visible'); }
  function schedulePoll(ms) { clearTimeout(pollTimer); if (wantPoll()) pollTimer = setTimeout(poll, ms === undefined ? POLL_MS : ms); }
  /** Typing a number, or a sheet open: what arrives waits its turn. */
  function busy() { var a = document.activeElement; return !$('#sheet').hidden || Boolean(a && a.classList && (a.classList.contains('qty') || a.id === 'find')); }
  function settle() { if (busy()) state.stale = true; else redraw(); }
  function reread() {
    if (!state.g || state.demo) return Promise.resolve();
    if (Object.keys(state.queue).length) return flush();
    var id = state.g.id;
    return api('GET', 'api/c/' + encodeURIComponent(id) + '?since=' + encodeURIComponent(state.g.t)).then(function (r) {
      if (!state.g || state.g.id !== id) return;
      var was = state.offline; state.offline = false;
      if (r.same) { if (was) settle(); return; }
      adopt(r.g); settle();
    }).catch(function (err) {
      if (err && err.status === 404) return gone(id);
      if (err instanceof TypeError && !state.offline) { state.offline = true; settle(); }
    });
  }
  function poll() { if (wantPoll()) reread().then(function () { schedulePoll(); }); }
  function adopt(g) { state.g = g; if (!state.demo) remember(g); }
  function gone(id) {
    forgetLocal(id);
    if (state.g && state.g.id === id) { state.g = null; closeSheet(true); go('home'); toast('That count isn’t here any more.', 4500); }
  }
  function show(g, tab) {
    adopt(g);
    state.queue = state.demo ? {} : real.getQueue(g.id);
    state.keep = {}; state.draft = {}; state.find = ''; state.filter = 'todo';
    var mine = C.secIds(g).filter(function (sid) { return g.secs[sid].who === 'me'; });
    state.sec = mine.length === 1 ? mine[0] : '';
    state.view = TABS.indexOf(tab) >= 0 ? tab : 'count';
    state.prefs.tab = state.view; savePrefs();
    history.replaceState(null, '', BASE + '#' + state.view);
    draw(); scrollTo(0, 0); schedulePoll();
    if (Object.keys(state.queue).length) flush();
  }
  function enter(id, tab) {
    state.demo = null;
    return api('GET', 'api/c/' + encodeURIComponent(id)).then(function (r) { state.offline = false; show(r.g, tab); }).catch(function (err) {
      if (err && err.status === 404) { forgetLocal(id); state.view = 'home'; draw(); toast('That count isn’t here any more.', 4500); return; }
      var last = real.getLast();
      if (err instanceof TypeError && last && last.g.id === id) { state.offline = true; show(last.g, tab); return; }
      state.view = 'home'; draw(); showError(err);
    });
  }
  function demoView() { state.g = C.view(state.demo.doc, D.who(state.demo.doc, state.demo.role)); }

  /** One change through the organizer's door or anyone's - or, in the
   *  example, the same rules run on the made-up shop. */
  function send(kind, payload) {
    if (state.demo) {
      return new Promise(function (resolve) {
        var d = state.demo, who = D.who(d.doc, d.role), ctx = { now: Date.now(), rand: dice }, c;
        if (kind === 'me') c = C.me(d.doc, payload.action, who, ctx);
        else { if (who.role !== 'host') throw C.fail(403, C.HOST_ONLY); c = C.act(d.doc, payload.action, ctx); }
        d.doc = C.patch(d.doc, c); d.doc.v = (d.doc.v || 0) + 1;
        demoView(); resolve(state.g);
      });
    }
    // What the server would refuse for a plain reason (a name already on the
    // list, a bad number) is refused here first, by the same rule, so a typing
    // slip costs no round trip. The server still decides.
    var t = payload.action && payload.action.t;
    if (kind === 'act' && isHost() && PRECHECK.indexOf(t) >= 0) C.act(state.g, payload.action, { now: 0, rand: dice });
    return api('POST', 'api/c/' + encodeURIComponent(state.g.id) + '/' + kind, payload).then(function (r) { state.offline = false; adopt(r.g); return r.g; });
  }

  /* ---------------- counting: the queue ---------------- */

  function waiting() { return Object.keys(state.queue).length; }
  /** A number for an item: kept on the phone at once, sent a moment later
   *  (so five taps on + are one request). */
  function setCount(iid, q, again) {
    var e = { q: q, n: Date.now() };
    if (again) e.again = true;
    if (state.demo) {
      var d = state.demo;
      try {
        var c = C.count(d.doc, { i: iid, q: q, again: again, n: e.n }, D.who(d.doc, d.role), { now: Date.now() });
        d.doc = C.patch(d.doc, c); d.doc.v = (d.doc.v || 0) + 1; demoView();
      } catch (err) { showError(err); }
      mark(iid, 'Saved'); settle();
      return;
    }
    state.queue[iid] = e;
    real.putQueue(state.g.id, state.queue);
    mark(iid, state.offline ? 'Kept on this phone' : 'Saving');
    clearTimeout(saveTimer);
    saveTimer = setTimeout(flush, SAVE_MS);
  }
  function mark(iid, word) { var el = $('[data-mark="' + iid + '"]'); if (el) el.textContent = word; }
  function flush() {
    if (state.demo || !state.g || state.sending) return Promise.resolve();
    var ids = Object.keys(state.queue).slice(0, C.LIMITS.batch);
    if (!ids.length) return Promise.resolve();
    var gid = state.g.id, sent = {};
    var counts = ids.map(function (i) { var e = state.queue[i]; sent[i] = e.n; return e.again ? { i: i, q: e.q, n: e.n, again: true } : { i: i, q: e.q, n: e.n }; });
    state.sending = true;
    var drop = function () { ids.forEach(function (i) { if (state.queue[i] && state.queue[i].n === sent[i]) delete state.queue[i]; }); real.putQueue(gid, state.queue); };
    return api('POST', 'api/c/' + encodeURIComponent(gid) + '/count', { counts: counts }).then(function (r) {
      state.sending = false;
      if (!state.g || state.g.id !== gid) return;
      state.offline = false; drop();
      ids.forEach(function (i) { mark(i, 'Saved'); });
      adopt(r.g);
      if (r.refused && r.refused.length) toast(r.refused[0].error, 4500);
      settle();
      if (waiting()) saveTimer = setTimeout(flush, SAVE_MS);
    }).catch(function (err) {
      state.sending = false;
      if (err && err.status === 404) return gone(gid);
      if (err instanceof TypeError) {
        var was = state.offline; state.offline = true;
        ids.forEach(function (i) { mark(i, 'Kept on this phone'); });
        if (!was) settle();
        return;
      }
      // Refused for a reason of its own (settled meanwhile, closed): it is
      // not sent again.
      drop(); showError(err);
      return reread();
    });
  }

  /* ---------------- routing ---------------- */

  function go(view) { history.pushState(null, '', BASE + '#' + view); route(); scrollTo(0, 0); }
  function route() {
    var h = location.hash.replace(/^#/, '');
    var m = /^join=([A-Za-z0-9-]{1,12})$/.exec(h);
    if (m) { history.replaceState(null, '', BASE + '#home'); state.view = 'home'; state.g = null; state.demo = null; draw(); arrive(m[1]); return; }
    if (h === 'try') { if (!state.demo) startDemo(); else { state.view = 'count'; draw(); } return; }
    if (TABS.indexOf(h) >= 0 && state.g) { state.view = h; state.keep = {}; if (!state.demo) { state.prefs.tab = h; savePrefs(); } draw(); schedulePoll(); return; }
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
  function tabTo(tab) { if (state.demo) { state.view = tab; state.keep = {}; draw(); scrollTo(0, 0); } else go(tab); }

  /* ---------------- drawing ---------------- */

  function keepPlace(fn) { var y = scrollY; fn(); scrollTo(0, y); }
  function redraw() { state.stale = false; keepPlace(draw); }
  function draw() {
    var main = $('#main'), g = state.g, inTab = inside();
    $('#tabbar').hidden = !inTab; $('#topnav').hidden = !inTab;
    $$('[data-tab]').forEach(function (b) { if (b.dataset.tab === state.view && inTab) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); });
    main.className = 'wrap' + (state.view === 'new' ? ' narrow' : '');
    var html;
    if (!inTab) html = state.view === 'new' ? newHtml() : homeHtml();
    else {
      var p = C.progress(g);
      html = ribbon() + headHtml(p) + (state.view === 'count' ? countHtml(p) : state.view === 'secs' ? secsHtml(p) : state.view === 'check' ? checkHtml(p) : moreHtml(p));
    }
    main.innerHTML = html;
    if (state.view === 'new') wireNew();
    document.title = (g && inTab ? g.title + ' - ' : '') + 'Aisle';
  }
  function ribbon() {
    var out = '';
    if (state.demo) {
      var d = state.demo;
      out += '<div class="ribbon"><b>An example with a made-up shop</b> - tap anything, nothing is sent. You are ' + esc(state.g.you.name) + (d.role === 'host' ? ', who runs the count and sees the books' : ', counting the Back room') + '. <span class="btn-row mt8"><button class="link-btn" type="button" data-act="demoswap">See it as ' + (d.role === 'host' ? 'a counter' : 'the organizer') + '</button> <button class="link-btn" type="button" data-act="new">Start your own</button></span></div>';
    }
    if (state.g.closed) out += '<div class="ribbon" role="status"><b>This count is closed.</b> ' + (isHost() ? 'Open it again from More to change anything.' : 'Thank you - ' + esc(state.g.hostName) + ' has the numbers.') + '</div>';
    if (state.offline) out += '<div class="ribbon" role="status">You look offline - this is the last copy this phone saw. ' + esc(OFFLINE) + (waiting() ? ' <b>' + esc(plural(waiting(), 'count')) + ' waiting.</b>' : '') + '</div>';
    return out;
  }
  function chip(kind, label) { return '<span class="chip ' + kind + '">' + esc(label) + '</span>'; }
  function headHtml(p) {
    return '<div class="g-head"><h1>' + esc(state.g.title) + '</h1><p class="sub">' + esc(C.progressLine(p)) + '</p></div>';
  }
  function twentieths(n, of) { return of > 0 ? Math.max(n > 0 ? 1 : 0, Math.min(20, Math.round(n * 20 / of))) : 0; }
  function bar(n, of, label) { return '<div class="bar" role="img" aria-label="' + esc(label || (n + ' of ' + of)) + '"><i class="p' + twentieths(n, of) + '"></i></div>'; }

  /* ---------------- home and new ---------------- */

  function homeHtml() {
    var list = state.list.length ? '<section class="section"><h2>On this phone</h2><ul class="list mt8">' + state.list.map(function (g) {
      return '<li><button class="item" type="button" data-act="open" data-id="' + esc(g.id) + '"><span class="grow"><span class="t">' + esc(g.title) + '</span><br><span class="s">' + (g.role === 'host' ? 'You run it' : 'You’re counting') + '</span></span><span class="tag" aria-hidden="true">Open</span></button></li>';
    }).join('') + '</ul></section>' : '';
    return '<section class="hero"><h1>Count the whole shop in an afternoon.</h1>' +
      '<p class="lede">The year-end stock count, without the clipboards. Paste your stock list, send one link, and every phone takes a section. What doesn’t match the books gets a second count - and you get the differences and what’s on the shelves at cost.</p>' +
      '<div class="btn-row"><button class="btn" type="button" data-act="new">Start a count</button><button class="btn ghost" type="button" data-act="join">Join with a code</button></div>' +
      '<p class="mt8 mb0"><button class="link-btn" type="button" data-act="demo">See one half-counted</button></p></section>' + list +
      '<section class="section"><h2>How it works</h2><ol class="steps">' +
      '<li><span class="n">1</span><div><h3>Paste what you stock</h3><p class="muted mb0">Straight from a spreadsheet: the item, how many the books say, what one costs. Split it into sections - front shelves, counter, back room.</p></div></li>' +
      '<li><span class="n">2</span><div><h3>Everyone takes a section</h3><p class="muted mb0">One link, a first name, no app. Tap + as you count. It’s a blind count unless you say otherwise: counters don’t see what the books say, and never see a cost.</p></div></li>' +
      '<li><span class="n">3</span><div><h3>What’s off gets counted again</h3><p class="muted mb0">A count that matches the books is done. One that doesn’t needs a second count; when two agree, that’s your number. You see every difference, in units and in money.</p></div></li>' +
      '</ol></section>' +
      '<section class="section"><p class="small muted">Free, with no sign-in and no app to install. Aisle keeps your stock list, the numbers counted and first names - it never asks for an email or a phone number - and a count deletes itself 30 days after its last change. The figures are your own numbers added up; check them before they go on a tax form.</p></section>';
  }
  function previewLine(text) {
    if (!String(text || '').trim()) return '';
    var p = C.parseList(text), secs = {};
    p.rows.forEach(function (r) { secs[C.norm(r.sec)] = 1; });
    var s = plural(p.rows.length, 'item') + ' in ' + plural(Object.keys(secs).length || 1, 'section');
    if (p.skipped.length) s += ' · ' + plural(p.skipped.length, 'line') + ' left out (line ' + p.skipped[0].line + ': ' + p.skipped[0].why + ')';
    if (p.rows.length > C.LIMITS.items) s += ' · that is more than the ' + C.LIMITS.items + ' a count holds';
    return s;
  }
  function listField(rows) {
    return '<label class="field mt16"><span>Your stock list</span><textarea class="input mono" name="text" rows="' + (rows || 7) + '" spellcheck="false" autocapitalize="off" placeholder="' + SAMPLE + '"></textarea></label>' +
      '<p class="small muted hint" id="listHint">' + esc(FORMAT) + '</p><p class="small okline" id="listPreview" role="status"></p>';
  }
  function wireList(f) {
    f.text.addEventListener('input', function () { $('#listPreview', f.parentNode).textContent = previewLine(f.text.value); });
  }
  function newHtml() {
    return '<h1>Start a count</h1><p class="lede mt8">It takes a minute. You can add or fix items at any time.</p>' +
      '<form id="newForm" class="mt24" novalidate><label class="field"><span>Your first name</span><input class="input" name="name" maxlength="' + C.LIMITS.name + '" autocomplete="given-name" value="' + esc(state.prefs.name) + '" required></label>' +
      '<label class="field"><span>The count’s name</span><input class="input" name="title" maxlength="' + C.LIMITS.title + '" placeholder="Year-end count 2026" required></label>' +
      '<label class="check"><input type="checkbox" name="blind" checked><span>A blind count: counters don’t see what the books say</span></label>' +
      '<p class="small muted hint">Recommended - people count what is there, not what they expect. Counters never see costs either way.</p>' +
      listField(8) + '<p class="small muted">No list to hand? Leave it empty and add items later.</p>' +
      '<div id="formErr"></div><button class="btn block" type="submit">Make the count</button></form>';
  }
  function wireNew() {
    var f = $('#newForm');
    wireList(f);
    f.addEventListener('submit', function (e) {
      e.preventDefault();
      var btn = $('button[type=submit]', f); btn.disabled = true;
      api('POST', 'api/counts', { name: f.name.value, title: f.title.value, blind: f.blind.checked, text: f.text.value }).then(function (r) {
        state.prefs.name = C.cleanName(f.name.value); savePrefs();
        show(r.g, 'count');
        if (signedIn()) syncMine();
      }).catch(function (err) { btn.disabled = false; showError(err, $('#formErr')); });
    });
  }

  /* ---------------- Count ---------------- */

  function shareCard() {
    var g = state.g;
    return '<section class="section"><h2>Bring in the counters</h2><p class="muted mt8">Anyone with the link joins with a first name and starts counting' + (g.blind ? ' - blind: they don’t see what the books say.' : '.') + ' They never see a cost.</p>' +
      '<p class="code">' + esc(C.formatCode(g.code)) + '</p>' + (QR && !state.demo ? '<div class="qrbox">' + QR.svg(C.joinLink(HERE, g.code), 'Scan to join ' + g.title) + '</div>' : '') +
      '<div class="btn-row mt8"><button class="btn" type="button" data-act="share">Share the link</button><button class="btn ghost" type="button" data-act="copylink">Copy it</button></div></section>';
  }
  /** The number a row shows: what is waiting to be sent, a second count
   *  being typed, or what the server last said this phone may see. */
  function shown(iid) {
    if (C.own(state.draft, iid)) return state.draft[iid];
    if (C.own(state.queue, iid)) return state.queue[iid].q;
    var e = state.g.cn[iid];
    if (!e || !Number.isInteger(e.q)) return null;
    // A second count starts from empty: the first number is not a hint.
    if (e.st === 'again' && state.keep[iid] !== 'first') return null;
    return e.q;
  }
  function rowSub(iid, it, e) {
    var g = state.g, parts = [];
    if (it.k) parts.push(it.k);
    if (Number.isInteger(it.b)) parts.push('Books ' + it.b);
    if (it.f) parts.push('Found by ' + it.f);
    if (e && e.st === 'again') {
      if (isHost() && e.a) parts.push('First ' + e.a.q + ' (' + e.a.by + ')' + (e.b ? ', then ' + e.b.q + ' (' + e.b.by + ')' : ''));
      else if (e.mine && Number.isInteger(e.q)) parts.push('You counted ' + e.q);
      else if (e.by) parts.push('First count by ' + e.by);
    } else if (e && e.st === 'done') {
      parts.push((isHost() && e.full ? C.STATUS[e.full] : 'Counted') + (e.by && !(isHost() && e.full === 'set') ? ' · ' + e.by : ''));
    }
    return parts.map(esc).join(' · ') + (g.closed ? '' : ' <span class="mark" data-mark="' + iid + '">' + (C.own(state.queue, iid) ? (state.offline ? 'Kept on this phone' : 'Saving') : '') + '</span>');
  }
  function rowHtml(iid) {
    var g = state.g, it = g.items[iid], e = g.cn[iid], st = e ? e.st : 'todo';
    var again = st === 'again' && state.keep[iid] !== 'first';
    var live = !g.closed && (st !== 'done' || state.keep[iid] === 'first');
    var q = shown(iid), val = q === null ? '' : String(q);
    var name = '<span class="t">' + esc(it.n) + '</span>';
    var left = '<span class="grow">' + (st === 'again' ? '<span class="rowchip">' + chip('s-late', 'Count again') + '</span>' : '') + (isHost() || !live ? '<button class="rowname" type="button" data-act="item" data-id="' + iid + '">' + name + '</button>' : name) + '<br><span class="s">' + rowSub(iid, it, e) + '</span></span>';
    var right;
    if (live) {
      right = '<span class="step"><button type="button" class="stepbtn" data-act="dec" data-id="' + iid + '" aria-label="One fewer: ' + esc(it.n) + '">&minus;</button>' +
        '<input class="qty" inputmode="numeric" pattern="[0-9]*" maxlength="5" autocomplete="off" data-id="' + iid + '" aria-label="How many: ' + esc(it.n) + '" value="' + esc(val) + '" placeholder="-">' +
        '<button type="button" class="stepbtn" data-act="inc" data-id="' + iid + '" aria-label="One more: ' + esc(it.n) + '">+</button></span>' +
        (again ? '<button class="btn small savebtn" type="button" data-act="savecount" data-id="' + iid + '">Save</button>' : '');
    } else {
      right = '<span class="got num">' + (Number.isInteger(e && e.q) ? e.q : '<span class="vh">Counted</span>&#10003;') + '</span>';
    }
    return '<li class="row' + (again ? ' again' : '') + '" data-row="' + iid + '">' + left + right + '</li>';
  }
  function countHtml(p) {
    var g = state.g, host = isHost();
    if (!p.items) {
      return '<section class="section"><p class="big">No items yet</p><p class="muted">' + (host ? 'Paste your stock list - or add the first few by hand.' : 'Waiting for ' + esc(g.hostName) + ' to add the stock list.') + '</p>' +
        (host ? '<div class="btn-row mt16"><button class="btn" type="button" data-act="additems">Add your stock list</button></div>' : '') + '</section>' + (host ? shareCard() : '');
    }
    var secs = C.secIds(g);
    if (state.sec && !C.own(g.secs, state.sec)) state.sec = '';
    var sp = state.sec ? p.secs[state.sec] : p;
    var opts = '<option value="">All sections (' + p.todo + ' to count)</option>' + secs.map(function (sid) { var s = g.secs[sid]; return '<option value="' + sid + '"' + (sid === state.sec ? ' selected' : '') + '>' + esc(s.name + ' (' + p.secs[sid].todo + ' to count)' + (s.who === 'me' ? ' - yours' : s.who ? ' - ' + s.whoName : '')) + '</option>'; }).join('');
    var seg = [['todo', 'To count', sp.todo], ['again', 'Again', sp.again], ['done', 'Done', sp.done]].map(function (f) { return '<button type="button" data-act="filter" data-f="' + f[0] + '" aria-pressed="' + (state.filter === f[0]) + '">' + f[1] + ' <span class="num">' + f[2] + '</span></button>'; }).join('');
    var find = C.norm(state.find);
    var ids = C.itemIds(g).filter(function (iid) {
      var it = g.items[iid], e = g.cn[iid], st = e ? e.st : 'todo';
      if (state.sec && it.s !== state.sec) return false;
      if (find) return C.norm(it.n + ' ' + (it.k || '')).indexOf(find) >= 0;
      return st === state.filter || C.own(state.keep, iid);
    });
    var body = '', lastSec = null;
    ids.forEach(function (iid) {
      var sid = g.items[iid].s;
      if (!state.sec && sid !== lastSec) { body += (lastSec === null ? '' : '</ul>') + '<h3 class="sechead">' + esc(g.secs[sid].name) + '</h3><ul class="list rows">'; lastSec = sid; }
      else if (lastSec === null) { body += '<ul class="list rows">'; lastSec = sid; }
      body += rowHtml(iid);
    });
    if (ids.length) body += '</ul>';
    else body = '<p class="empty">' + (find ? 'Nothing here matches “' + esc(state.find) + '”.' : state.filter === 'todo' ? (sp.again ? 'Everything here has a first count - ' + sp.again + ' to count again.' : 'All counted here. Nice work.') : state.filter === 'again' ? 'Nothing to count again here.' : 'Nothing is done here yet.') + '</p>';
    var take = '';
    if (state.sec && !g.closed) { var s = g.secs[state.sec]; take = s.who === 'me' ? '<p class="small muted quietline">This section is yours. <button class="link-btn" type="button" data-act="drop" data-id="' + state.sec + '">Give it back</button></p>' : s.who ? '<p class="small muted quietline">' + esc(s.whoName) + ' has this section - you can still count in it.</p>' : '<p class="small muted quietline">Nobody has this section. <button class="link-btn" type="button" data-act="take" data-id="' + state.sec + '">I’ll take it</button></p>'; }
    return '<div class="progress">' + bar(sp.items - sp.todo, sp.items, (sp.items - sp.todo) + ' of ' + sp.items + ' counted') + '</div>' +
      '<div class="tools"><label class="field"><span>Section</span><select class="input" id="secSel">' + opts + '</select></label>' +
      '<label class="field"><span>Find an item</span><input class="input" id="find" type="search" autocomplete="off" value="' + esc(state.find) + '" placeholder="Name or code"></label></div>' + take +
      (find ? '' : '<div class="seg mt8" role="group" aria-label="Show">' + seg + '</div>') +
      (state.filter === 'again' && !find && sp.again ? '<p class="small muted mt8">These didn’t match' + (g.blind && !host ? '' : ' the books') + '. Count each again from scratch and tap Save - when two counts agree, that’s the number.</p>' : '') +
      body +
      (g.closed ? '' : '<div class="addbar"><button class="btn ghost" type="button" data-act="found">Found something not on the list</button>' + (host ? '<button class="btn ghost" type="button" data-act="additems">Add items</button>' : '') + '</div>' +
        '<p class="small muted mt16">A first count saves itself. Tap &minus; on an empty box to record none.</p>');
  }

  /* ---------------- Sections ---------------- */

  function secsHtml(p) {
    var g = state.g, host = isHost(), secs = C.secIds(g);
    if (!secs.length) return '<p class="empty">No sections yet - they are made when the stock list is added.</p>' + (host ? '<div class="addbar"><button class="btn" type="button" data-act="additems">Add your stock list</button></div>' : '');
    return '<section class="section"><ul class="list">' + secs.map(function (sid) {
      var s = g.secs[sid], sp = p.secs[sid], n = sp.items - sp.todo;
      var who = s.who === 'me' ? chip('s-way', 'Yours') : s.who ? chip('', s.whoName) : '';
      var btn = g.closed ? '' : s.who === 'me' ? '<button class="btn small ghost" type="button" data-act="drop" data-id="' + sid + '">Give back</button>' : s.who ? (host ? '<button class="btn small ghost" type="button" data-act="free" data-id="' + sid + '">Free it</button>' : '') : '<button class="btn small" type="button" data-act="take" data-id="' + sid + '">Take it</button>';
      return '<li><div class="item secrow"><button class="rowname grow" type="button" data-act="opensec" data-id="' + sid + '"><span class="t">' + esc(s.name) + '</span> ' + who + '<br><span class="s">' + esc(sp.items ? n + ' of ' + sp.items + ' counted' + (sp.again ? ' · ' + sp.again + ' again' : '') : 'Empty') + '</span>' + bar(n, sp.items) + '</button>' + btn +
        (host ? '<button class="btn small ghost" type="button" data-act="editsec" data-id="' + sid + '" aria-label="Rename or delete ' + esc(s.name) + '">Edit</button>' : '') + '</div></li>';
    }).join('') + '</ul>' + (host && !g.closed ? '<div class="addbar"><button class="btn ghost" type="button" data-act="addsec">Add a section</button></div>' : '') +
      '<p class="small muted mt16">Taking a section just tells everyone it’s covered - anyone can still count anywhere.</p></section>';
  }

  /* ---------------- Check ---------------- */

  function tallyHtml() {
    var t = state.g.tally || [];
    if (!t.length) return '';
    return '<section class="section"><h2>Who’s counted what</h2><ul class="list mt8">' + t.map(function (x) { return '<li><div class="item"><span class="grow"><span class="t">' + esc(x.name) + '</span></span><span class="num tag">' + esc(plural(x.n, 'count')) + '</span></div></li>'; }).join('') + '</ul></section>';
  }
  function againList(ids) {
    var g = state.g;
    return '<ul class="list mt8">' + ids.map(function (iid) { var it = g.items[iid]; return '<li><button class="item" type="button" data-act="goagain" data-id="' + iid + '"><span class="grow"><span class="t">' + esc(it.n) + '</span><br><span class="s">' + esc(g.secs[it.s].name + (it.k ? ' · ' + it.k : '')) + '</span></span><span class="tag" aria-hidden="true">Count</span></button></li>'; }).join('') + '</ul>';
  }
  function diffRow(x) {
    var money = x.cents === null ? '' : ' · ' + C.money(x.cents);
    return '<li><button class="item" type="button" data-act="item" data-id="' + x.id + '"><span class="grow"><span class="t">' + esc(x.n) + '</span><br><span class="s">' + esc(x.secName + ' · books ' + x.b + ', counted ' + x.q + (x.final ? '' : ' (one count)')) + '</span></span><span class="num delta ' + (x.d < 0 ? 'neg' : 'pos') + '">' + esc(C.signed(x.d) + money) + '</span></button></li>';
  }
  function checkHtml(p) {
    var g = state.g, againIds = C.itemIds(g).filter(function (iid) { return g.cn[iid] && g.cn[iid].st === 'again'; });
    var again = againIds.length ? '<section class="section noprint"><h2>To count again</h2><p class="muted mt8">' + (isHost() ? 'One count that isn’t what the books say, or two that disagree.' : 'These need a second pair of eyes.') + '</p>' + againList(againIds) + '</section>' : '';
    if (!isHost()) {
      return '<section class="section"><p class="big">' + esc(p.items ? p.done + ' of ' + plural(p.items, 'item') + ' done' : 'No items yet') + '</p>' + bar(p.done, p.items) +
        '<p class="muted mt8">' + (g.blind ? 'This is a blind count: you see your own numbers, not what the books say. ' : '') + esc(g.hostName) + ' sees the differences.</p></section>' + again + tallyHtml();
    }
    var r = C.report(g);
    var figs = '<dl class="figs"><div><dt>Counted</dt><dd>' + r.counted + '<small> of ' + r.items + '</small></dd></div><div><dt>Differ from the books</dt><dd>' + r.diffs.length + '</dd></div><div><dt>On the shelves, at cost</dt><dd>' + esc(C.money(r.stock)) + '</dd></div></dl>';
    var notes = [];
    if (r.noCost) notes.push(plural(r.noCost, 'counted item') + ' ' + (r.noCost === 1 ? 'has' : 'have') + ' no cost, so ' + (r.noCost === 1 ? 'it is' : 'they are') + ' not in that total.');
    if (r.items - r.counted) notes.push(plural(r.items - r.counted, 'item') + ' still to count.');
    var diffs = r.diffs.length ? '<section class="section"><h2>Differences</h2><p class="muted mt8">Biggest money first. Tap one to settle it or have it counted again.</p><ul class="list mt8">' + r.diffs.map(diffRow).join('') + '</ul></section>' : '';
    var found = r.found.length ? '<section class="section"><h2>Not on the list</h2><p class="muted mt8">Counters found these. Give one a number on the books and a cost to bring it into the totals.</p><ul class="list mt8">' + r.found.map(function (x) { return '<li><button class="item" type="button" data-act="item" data-id="' + x.id + '"><span class="grow"><span class="t">' + esc(x.n) + '</span><br><span class="s">' + esc(x.secName + ' · found by ' + (g.items[x.id].f || 'a counter')) + '</span></span><span class="num delta pos">' + x.q + '</span></button></li>'; }).join('') + '</ul></section>' : '';
    return '<section class="section">' + figs + '<p class="mt16"><b>' + esc(C.verdict(r)) + '</b></p>' + (notes.length ? '<p class="small muted">' + esc(notes.join(' ')) + '</p>' : '') +
      '<div class="btn-row mt16 noprint"><button class="btn" type="button" data-act="csv"' + (r.items ? '' : ' disabled') + '>Download the CSV</button><button class="btn ghost" type="button" data-act="print">Print this</button>' +
      (g.closed ? '<button class="btn ghost" type="button" data-act="reopencount">Open it again</button>' : '<button class="btn ghost" type="button" data-act="closecount"' + (r.counted ? '' : ' disabled') + '>Close the count</button>') + '</div>' +
      '<p class="small muted mt16">Your own numbers, added up: units counted times the cost you gave. Not an accountant - check it before it goes on a tax form.</p></section>' + again + diffs + found + tallyHtml();
  }

  /* ---------------- More ---------------- */

  function moreHtml(p) {
    var g = state.g, host = isHost();
    var rules = [
      g.blind ? 'A blind count: counters don’t see what the books say, or each other’s numbers.' : 'An open count: counters see what the books say.',
      'Nobody but ' + (host ? 'you' : g.hostName) + ' sees a cost.',
      'A count that matches the books is done. One that doesn’t is counted again; two that agree are the number.',
      'Only ' + (host ? 'you' : g.hostName) + ' can settle or reopen an item.',
      plural(p.items, 'item') + ' in ' + plural(C.secIds(g).length, 'section') + ' · ' + plural(g.phones, 'other phone') + ' joined.',
    ];
    return shareCard() +
      '<section class="section"><h2>How this one runs</h2><ul class="list mt8">' + rules.map(function (r) { return '<li><div class="item"><span class="grow">' + esc(r) + '</span></div></li>'; }).join('') + '</ul>' +
      (host ? '<div class="btn-row mt16"><button class="btn ghost" type="button" data-act="details">Change the details</button><button class="btn ghost" type="button" data-act="additems">Add items</button>' + (g.phones ? '<button class="btn ghost" type="button" data-act="phones">See the phones</button>' : '') + (g.closed ? '<button class="btn ghost" type="button" data-act="reopencount">Open the count again</button>' : '') + '</div>' : '') + '</section>' +
      '<section class="section"><h2>What Aisle keeps</h2><p class="muted mt8">The stock list, the numbers counted and first names - nothing else. Aisle never asks for an email or a phone number, and this count deletes itself 30 days after its last change.' + (host ? ' A free account does one thing: this count opens on your other phone, as its organizer.' : '') + '</p>' +
      '<div class="btn-row">' + (host ? '<button class="btn danger" type="button" data-act="delete">Delete the count</button>' : '<button class="btn danger" type="button" data-act="leave">Leave this count</button>') + '</div></section>';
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
    if (state.stale && inside()) redraw();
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

  function addItemsSheet() {
    var left = C.LIMITS.items - Object.keys(state.g.items).length;
    sheet('<h2>Add items</h2><p class="muted">Room for ' + left + ' more.</p><form id="addForm" novalidate>' + listField(8) + '<div id="formErr"></div><button class="btn block" type="submit">Add them</button></form>', function (root) {
      var f = $('#addForm', root);
      wireList(f);
      f.addEventListener('submit', function (e) { e.preventDefault(); run('act', { action: { t: 'additems', text: f.text.value } }, 'Added.'); });
    });
  }
  function secOptions(cur) { var g = state.g; return C.secIds(g).map(function (sid) { return '<option value="' + sid + '"' + (sid === cur ? ' selected' : '') + '>' + esc(g.secs[sid].name) + '</option>'; }).join(''); }
  function foundSheet() {
    var g = state.g, secs = C.secIds(g);
    if (!secs.length) { toast('There are no sections yet.'); return; }
    sheet('<h2>Not on the list</h2><p class="muted">Something on the shelf the list doesn’t have. ' + esc(isHost() ? 'It goes in your report.' : g.hostName + ' will see it in the report.') + '</p><form id="foundForm" novalidate>' +
      '<label class="field"><span>What is it?</span><input class="input" name="name" maxlength="' + C.LIMITS.item + '" autocomplete="off" required></label>' +
      '<div class="two"><label class="field"><span>Where?</span><select class="input" name="sid">' + secOptions(state.sec) + '</select></label>' +
      '<label class="field"><span>How many?</span><input class="input" name="q" inputmode="numeric" pattern="[0-9]*" maxlength="5" autocomplete="off" required></label></div>' +
      '<div id="formErr"></div><button class="btn block" type="submit">Add it</button></form>', function (root) {
      var f = $('#foundForm', root);
      f.addEventListener('submit', function (e) { e.preventDefault(); run('me', { action: { t: 'found', name: f.name.value, sid: f.sid.value, q: f.q.value.trim() } }, 'Added to the count.'); });
    });
  }
  function itemSheet(iid) {
    var g = state.g, it = g.items[iid], e = g.cn[iid];
    if (!it) return;
    var head = '<h2>' + esc(it.n) + '</h2>';
    if (!isHost()) {
      var mine = e && e.first && !g.closed;
      sheet(head + '<p class="muted">' + esc(g.secs[it.s].name + (it.k ? ' · ' + it.k : '')) + '</p>' +
        (e ? '<p class="okline">' + chip(e.st === 'done' ? 's-ok' : 's-late', e.st === 'done' ? 'Done' : 'Count again') + '<span>' + esc('First count by ' + (e.by || 'someone') + (Number.isInteger(e.q) ? ' · ' + (e.mine ? 'you counted ' : '') + e.q : '')) + '</span></p>' : '') +
        (mine ? '<form id="fixForm" novalidate><label class="field"><span>Change your count</span><input class="input score" name="q" inputmode="numeric" pattern="[0-9]*" maxlength="5" autocomplete="off" value="' + esc(Number.isInteger(e.q) ? e.q : '') + '"></label><div id="formErr"></div><button class="btn block" type="submit">Save</button></form>' : '<p class="small muted">Only ' + esc(g.hostName) + ' can reopen an item that is done.</p>'), function (root) {
        var f = $('#fixForm', root);
        if (f) f.addEventListener('submit', function (ev) {
          ev.preventDefault();
          var q = C.intIn(f.q.value, 0, C.LIMITS.qty, null);
          if (q === null) { showError(new Error(C.QTY), $('#formErr')); return; }
          state.keep[iid] = 'first'; closeSheet(); setCount(iid, q, false);
        });
      });
      return;
    }
    var hist = '';
    if (e) {
      var lines = [];
      if (e.a) lines.push('First count: ' + e.a.q + ' by ' + e.a.by);
      if (e.b) lines.push('Second count: ' + e.b.q + ' by ' + e.b.by);
      if (e.ok) lines.push('Settled at ' + e.ok.q);
      var cands = [];
      [e.a && e.a.q, e.b && e.b.q, it.b].forEach(function (n) { if (Number.isInteger(n) && cands.indexOf(n) < 0) cands.push(n); });
      hist = '<h3>The counts</h3><p class="okline">' + chip(e.final ? 's-ok' : 's-late', C.STATUS[e.full] || '') + '</p><p>' + lines.map(esc).join('<br>') + '</p>' +
        '<div class="btn-row">' + cands.map(function (n) { return '<button class="btn small ghost" type="button" data-act="settle" data-id="' + iid + '" data-q="' + n + '">Settle at ' + n + '</button>'; }).join('') +
        '<button class="btn small ghost" type="button" data-act="reopen" data-id="' + iid + '">Clear the counts</button></div>';
    }
    sheet(head + '<form id="itForm" novalidate><label class="field"><span>Name</span><input class="input" name="n" maxlength="' + C.LIMITS.item + '" value="' + esc(it.n) + '" required></label>' +
      '<div class="two"><label class="field"><span>Code (optional)</span><input class="input" name="k" maxlength="' + C.LIMITS.sku + '" autocomplete="off" autocapitalize="off" value="' + esc(it.k || '') + '"></label>' +
      '<label class="field"><span>Section</span><select class="input" name="s">' + secOptions(it.s) + '</select></label></div>' +
      '<div class="two"><label class="field"><span>On the books</span><input class="input" name="b" inputmode="numeric" pattern="[0-9]*" maxlength="5" autocomplete="off" value="' + (Number.isInteger(it.b) ? it.b : '') + '"></label>' +
      '<label class="field"><span>Cost of one ($)</span><input class="input" name="c" inputmode="decimal" maxlength="10" autocomplete="off" value="' + (Number.isInteger(it.c) ? (it.c / 100).toFixed(2) : '') + '"></label></div>' +
      '<div id="formErr"></div><button class="btn block" type="submit">Save the item</button></form>' + hist +
      '<div class="btn-row mt16"><button class="btn danger" type="button" data-act="delitem" data-id="' + iid + '">Delete this item</button></div>', function (root) {
      var f = $('#itForm', root);
      f.addEventListener('submit', function (ev) { ev.preventDefault(); run('act', { action: { t: 'item', id: iid, n: f.n.value, k: f.k.value, s: f.s.value, b: f.b.value.trim(), c: f.c.value.trim() } }, 'Saved.'); });
    });
  }
  function secSheet(sid) {
    var g = state.g, s = sid ? g.secs[sid] : null;
    sheet('<h2>' + (s ? 'Edit the section' : 'Add a section') + '</h2><form id="secForm" novalidate><label class="field"><span>Its name</span><input class="input" name="name" maxlength="' + C.LIMITS.section + '" value="' + esc(s ? s.name : '') + '" placeholder="Back room" required></label><div id="formErr"></div><button class="btn block" type="submit">Save</button></form>' +
      (s ? '<button class="btn danger block" type="button" data-act="delsec" data-id="' + sid + '">Delete this section</button><p class="small muted mt8">Only an empty section can be deleted.</p>' : ''), function (root) {
      var f = $('#secForm', root);
      f.addEventListener('submit', function (e) { e.preventDefault(); run('act', { action: s ? { t: 'rensec', sid: sid, name: f.name.value } : { t: 'addsec', name: f.name.value } }, 'Saved.'); });
    });
  }
  function detailsSheet() {
    var g = state.g;
    sheet('<h2>The details</h2><form id="detForm" novalidate><label class="field"><span>The count’s name</span><input class="input" name="title" maxlength="' + C.LIMITS.title + '" value="' + esc(g.title) + '" required></label>' +
      '<label class="check"><input type="checkbox" name="blind"' + (g.blind ? ' checked' : '') + '><span>A blind count: counters don’t see what the books say</span></label><div id="formErr"></div><button class="btn block" type="submit">Save</button></form>', function (root) {
      var f = $('#detForm', root);
      f.addEventListener('submit', function (e) { e.preventDefault(); run('act', { action: { t: 'details', title: f.title.value, blind: f.blind.checked } }, 'Saved.'); });
    });
  }
  function phonesSheet() {
    var list = state.g.members || [];
    sheet('<h2>' + esc(plural(list.length, 'phone')) + ' joined</h2><p class="muted">First names only. Remove one that should not be counting - what it counted stays, under its name, for you to clear or keep.</p><div id="formErr"></div><ul class="list">' + list.map(function (m) {
      return '<li><div class="item"><span class="grow"><span class="t">' + esc(m.name) + '</span></span><button class="btn small ghost" type="button" data-act="kick" data-id="' + esc(m.tag) + '" data-name="' + esc(m.name) + '">Remove</button></div></li>';
    }).join('') + '</ul>');
  }
  function joinSheet(code, info) {
    var head = info ? '<h2>Join ' + esc(info.title) + '</h2><p class="muted">' + esc(plural(info.items, 'item') + ' in ' + plural(info.sections, 'section') + ' · run by ' + info.host + (info.closed ? ' · closed' : '')) + '</p>' : '<h2>Join a count</h2><p class="muted">Type the six-character code from whoever is running it.</p>';
    sheet(head + '<form id="joinForm" novalidate>' + (info ? '' : '<label class="field"><span>The code</span><input class="input score" name="code" maxlength="7" autocapitalize="characters" autocomplete="off" spellcheck="false" required></label>') +
      '<label class="field"><span>Your first name</span><input class="input" name="name" maxlength="' + C.LIMITS.name + '" autocomplete="given-name" value="' + esc(state.prefs.name) + '" required></label><p class="small muted hint">It goes beside what you count. It is all Aisle asks for: no email, no phone number, no account.</p><div id="formErr"></div><button class="btn block" type="submit">Join</button></form>', function (root) {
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

  /* ---------------- sharing, the CSV ---------------- */

  function link() { return C.joinLink(HERE, state.g.code); }
  function copy(text, ok) {
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(function () { toast(ok); }, function () { toast('Could not copy - the code is ' + C.formatCode(state.g.code) + '.', 5000); });
    else toast('Could not copy - the code is ' + C.formatCode(state.g.code) + '.', 5000);
  }
  function shareOut(text) {
    if (state.demo) { toast(DEMO_OFF); return; }
    if (navigator.share) navigator.share({ text: text }).catch(function () { /* closed */ });
    else copy(text, 'Copied - paste it into the staff chat.');
  }
  function downloadCsv() {
    var blob = new Blob(['﻿' + C.csv(state.g)], { type: 'text/csv;charset=utf-8' });
    var url = URL.createObjectURL(blob), a = document.createElement('a');
    a.href = url; a.download = (C.norm(state.g.title).replace(/ /g, '-') || 'count') + '.csv';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 2000);
    toast('Downloaded.');
  }

  /* ---------------- the example ---------------- */

  function startDemo(role) {
    clearTimeout(pollTimer);
    state.demo = { doc: D.build(), role: role || 'member' };
    state.offline = false;
    demoView();
    state.queue = {}; state.keep = {}; state.draft = {}; state.find = ''; state.filter = 'todo';
    var mine = C.secIds(state.g).filter(function (sid) { return state.g.secs[sid].who === 'me'; });
    state.sec = mine.length === 1 && state.demo.role !== 'host' ? mine[0] : '';
    state.view = state.demo.role === 'host' ? 'check' : 'count';
    history.replaceState(null, '', BASE + '#try');
    draw(); scrollTo(0, 0);
  }

  /* ---------------- the account (only for the organizer's second phone) ---------------- */

  function loadMe() {
    return api('GET', 'api/me').then(function (me) { state.me = me; drawTop(); return me; })
      .catch(function () { state.me = { signedIn: false }; drawTop(); return state.me; });
  }
  function drawTop() { $('#acct').textContent = signedIn() ? 'Account' : 'Sign in'; }
  /** Signed in: keep the counts this phone runs on the account, and bring
   *  the account's to this phone. */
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
  var FREE_LINE = 'Aisle is free with no account, and counters never need one. A free account does one thing: the counts you run open on your other phone, as their organizer. One account works across every app on this site.';
  function openAccount() {
    var mode = 'register';
    function draw2(root) {
      $('.body', root).innerHTML =
        '<h2>' + (mode === 'register' ? 'Create a free account' : 'Welcome back') + '</h2><p class="muted">' + esc(FREE_LINE) + '</p>' +
        '<form id="authForm"><label class="field"><span>Your email (for your account only - never shown to counters)</span><input class="input" name="email" type="email" autocomplete="email" required></label>' +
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
    sheet('<h2>Account</h2><p class="small muted">' + esc(state.me.email) + '</p><p class="small">The counts you run are kept on this account, so they open on your other phone when you sign in there. No counter ever sees this address.</p>' +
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
    p.then(function (g) { closeSheet(); if (then) then(g); else redraw(); if (okMsg) toast(okMsg); }).catch(function (err) { showError(err); });
  }
  function gCall(method, tail, ok) {
    if (state.demo) { toast(DEMO_OFF); return; }
    api(method, 'api/c/' + encodeURIComponent(state.g.id) + tail).then(ok).catch(function (er) { showError(er); });
  }
  /** How a row was first touched in this pass: a second count ('again') is
   *  typed and then saved with a tap; anything else saves itself. */
  function modeOf(iid) {
    if (!C.own(state.keep, iid)) { var e = state.g.cn[iid]; state.keep[iid] = e && e.st === 'again' ? 'again' : 'first'; }
    return state.keep[iid];
  }
  function typed(iid, q) {
    var e = state.g.cn[iid];
    if (modeOf(iid) === 'again') { state.draft[iid] = q; mark(iid, 'Not saved yet'); return; }
    // Only this phone has counted it, or nobody: this is (still) the first count.
    setCount(iid, q, false, e);
  }
  function step(iid, by) {
    var input = $('.qty[data-id="' + iid + '"]'); if (!input) return;
    var cur = C.intIn(input.value, 0, C.LIMITS.qty, null);
    var q = cur === null ? (by > 0 ? 1 : 0) : Math.max(0, Math.min(C.LIMITS.qty, cur + by));
    input.value = String(q);
    typed(iid, q);
  }
  function saveSecond(iid) {
    var input = $('.qty[data-id="' + iid + '"]');
    var q = C.intIn(input ? input.value : '', 0, C.LIMITS.qty, null);
    if (q === null) { toast('Count it first - type the number or tap +.'); return; }
    delete state.draft[iid]; delete state.keep[iid];
    setCount(iid, q, true);
    if (!state.demo) { clearTimeout(saveTimer); flush(); }
  }
  document.addEventListener('click', function (e) {
    var el = e.target.closest('[data-act]'); if (!el) return;
    var a = el.dataset.act, id = el.dataset.id;
    if (a === 'home') { e.preventDefault(); closeSheet(true); go('home'); }
    else if (a === 'tab') { if (state.g) tabTo(el.dataset.tab); }
    else if (a === 'closesheet') closeSheet();
    else if (a === 'account') { if (signedIn()) openAccountSheet(); else openAccount(); }
    else if (a === 'new') go('new');
    else if (a === 'join') joinSheet('', null);
    else if (a === 'demo') startDemo();
    else if (a === 'demoswap') { closeSheet(true); startDemo(state.demo.role === 'host' ? 'member' : 'host'); }
    else if (a === 'open') enter(id);
    else if (a === 'inc') step(id, 1);
    else if (a === 'dec') step(id, -1);
    else if (a === 'savecount') saveSecond(id);
    else if (a === 'filter') { state.filter = el.dataset.f; state.keep = {}; state.draft = {}; redraw(); var b = $('[data-act="filter"][data-f="' + state.filter + '"]'); if (b) b.focus({ preventScroll: true }); }
    else if (a === 'opensec') { state.sec = id; state.filter = 'todo'; state.find = ''; tabTo('count'); }
    else if (a === 'goagain') { state.sec = state.g.items[id] ? state.g.items[id].s : ''; state.filter = 'again'; state.find = ''; tabTo('count'); }
    else if (a === 'take') quick('me', { action: { t: 'take', sid: id } }, 'It’s yours.');
    else if (a === 'drop') quick('me', { action: { t: 'drop', sid: id } }, 'Given back.');
    else if (a === 'free') quick('act', { action: { t: 'free', sid: id } }, 'Freed.');
    else if (a === 'found') foundSheet();
    else if (a === 'additems') addItemsSheet();
    else if (a === 'item') itemSheet(id);
    else if (a === 'settle') run('act', { action: { t: 'settle', id: id, q: Number(el.dataset.q) } }, 'Settled at ' + el.dataset.q + '.');
    else if (a === 'reopen') { if (confirm('Clear every count of this item? It goes back to “to count”.')) run('act', { action: { t: 'reopen', id: id } }, 'Back to be counted.'); }
    else if (a === 'delitem') { if (confirm('Delete this item and its counts?')) run('act', { action: { t: 'delitem', id: id } }, 'Deleted.'); }
    else if (a === 'addsec') secSheet('');
    else if (a === 'editsec') secSheet(id);
    else if (a === 'delsec') { if (confirm('Delete this section?')) run('act', { action: { t: 'delsec', sid: id } }, 'Deleted.'); }
    else if (a === 'details') detailsSheet();
    else if (a === 'phones') phonesSheet();
    else if (a === 'kick') { if (confirm('Remove ' + el.dataset.name + '’s phone from this count?')) run('act', { action: { t: 'kick', tag: id } }, 'Removed.'); }
    else if (a === 'csv') downloadCsv();
    else if (a === 'print') window.print();
    else if (a === 'closecount') { if (confirm('Close the count? Nobody can change a number until you open it again.')) quick('act', { action: { t: 'close' } }, 'The count is closed.'); }
    else if (a === 'reopencount') quick('act', { action: { t: 'open' } }, 'Open again.');
    else if (a === 'share') shareOut(C.invite(state.g, HERE));
    else if (a === 'copylink') { if (state.demo) toast(DEMO_OFF); else copy(link(), 'Link copied.'); }
    else if (a === 'leave') { if (confirm('Leave this count? What you counted stays. You can join again with the link.')) gCall('DELETE', '/me', function () { forgetLocal(state.g.id); state.g = null; go('home'); toast('You’ve left.'); }); }
    else if (a === 'delete') { if (confirm('Delete this count for everyone? Every number is gone for good - download the CSV first.')) gCall('DELETE', '', function () { forgetLocal(state.g.id); state.g = null; go('home'); toast('Deleted.'); }); }
  });
  document.addEventListener('input', function (e) {
    var el = e.target;
    if (el.classList && el.classList.contains('qty')) {
      var clean = el.value.replace(/\D/g, '').slice(0, 5);
      if (clean !== el.value) el.value = clean;
      if (clean !== '') typed(el.dataset.id, Number(clean));
    } else if (el.id === 'find') {
      state.find = el.value; state.keep = {};
      var at = el.selectionStart;
      redraw();
      var again = $('#find'); if (again) { again.focus({ preventScroll: true }); try { again.setSelectionRange(at, at); } catch (err) { /* ignore */ } }
    }
  });
  document.addEventListener('change', function (e) {
    if (e.target.id === 'secSel') { state.sec = e.target.value; state.keep = {}; state.draft = {}; redraw(); var s = $('#secSel'); if (s) s.focus({ preventScroll: true }); }
  });
  // Something arrived while a number was being typed: draw it once the
  // typing is over.
  document.addEventListener('focusout', function () { setTimeout(function () { if (state.stale && inside() && !busy()) redraw(); }, 200); });
  window.addEventListener('online', function () { if (inside() && !state.demo) { flush(); schedulePoll(0); } });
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
