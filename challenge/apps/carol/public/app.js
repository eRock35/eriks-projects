/* Carol - the page. Carolling without the song sheets: a set list, every
 * phone on the leader's verse, the note each carol starts on, and
 * requests.
 *
 * Every rule is CarolCore's (carol-core.js): the page draws what the server
 * sent this phone and asks the server to change it. The example ("See
 * one") runs the SAME rules on a made-up sing held in memory - nothing in
 * it is sent anywhere.
 *
 * Views: home, new, book (the songbook on its own), and inside a sing
 * four tabs:
 *   sing   the song being sung, the verse marked; the leader's Next
 *   set    the set list, in order; what has been asked for
 *   songs  the songbook: add a song (the leader) or ask for one
 *   more   the link, who is signed in, the details, leaving or deleting
 *
 * Every URL is relative to BASE (the lab mounts the app under /carol/).
 * No inline script, no handler attribute, no style attribute: one click
 * listener reads data-act. A change needs a signal - changes are not saved
 * up for later, and the page says so.
 */
(function () {
  'use strict';

  var C = window.CarolCore;
  var D = window.CarolDemo;
  var S = window.CarolStore;
  var QR = window.CarolQR;
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  var BASE = new URL('.', document.baseURI).pathname;
  var HERE = location.origin + BASE;
  var esc = C.esc, plural = C.plural;
  var POLL_MS = 8000, POLL_WAIT_MS = 4000, POLL_LIVE_MS = 2500;
  var TABS = S.TABS;
  var OFFLINE = 'A change needs a signal - changes are not saved up for later.';
  var DEMO_OFF = 'In the example that is switched off.';
  var PRIVACY = 'Carol keeps first names, the set list and what was asked for. It never asks for an email, a phone number or an address.';
  var NOTE_LINE = 'The note is a place to start, in a key most groups can manage - whoever leads can move it.';
  var TICK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4.500 12.500l5 5 10-11"/></svg>';
  var NOTE = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9.500 17.500V6l9-2v11.500"/><ellipse cx="7" cy="17.500" rx="2.500" ry="2"/><ellipse cx="16" cy="15.500" rx="2.500" ry="2"/></svg>';
  var UP = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 14.500l6-6 6 6"/></svg>';
  var DOWN = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9.500l6 6 6-6"/></svg>';

  var real = S.local();
  var state = {
    me: null, view: 'home', g: null, demo: null, link: null,
    list: real.getList(), join: real.getJoin(), prefs: real.getPrefs(),
    offline: false, stale: false, just: false, tick: 0, opening: '', q: '', seen: '',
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
  function calm() { return !window.matchMedia || window.matchMedia('(prefers-reduced-motion: reduce)').matches; }
  /** Today on this phone's own calendar; the example stands on its own day. */
  function today() {
    if (state.demo) return state.demo.live ? state.demo.doc.when : D.TODAY;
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

  /* ---------------- the note: one tone, made on this phone ---------------- */

  var audio = null;
  function playNote(hz, words) {
    try {
      var AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) { toast('This browser cannot play a note. ' + words + '.', 5000); return; }
      audio = audio || new AC();
      if (audio.state === 'suspended') audio.resume();
      var t = audio.currentTime, out = audio.createGain();
      out.gain.setValueAtTime(0.0001, t);
      out.gain.exponentialRampToValueAtTime(0.5, t + 0.04);
      out.gain.exponentialRampToValueAtTime(0.0001, t + 2);
      out.connect(audio.destination);
      // The note and, quieter, the one an octave up: a small speaker loses the low one.
      [[hz, 1], [hz * 2, 0.35]].forEach(function (v) {
        var o = audio.createOscillator(), g = audio.createGain();
        o.type = 'triangle'; o.frequency.value = v[0]; g.gain.value = v[1];
        o.connect(g); g.connect(out); o.start(t); o.stop(t + 2.1);
      });
      say(words);
    } catch (e) { toast('Could not play the note. ' + words + '.', 5000); }
  }

  /* ---------------- the screen stays awake while the singing is on ---------------- */

  var lock = null;
  function wake() {
    var want = Boolean(state.g && state.g.phase === 'live' && state.view === 'sing' && document.visibilityState === 'visible');
    if (!want) { if (lock) { try { lock.release(); } catch (e) { /* gone already */ } lock = null; } return; }
    if (lock || !navigator.wakeLock || !navigator.wakeLock.request) return;
    navigator.wakeLock.request('screen').then(function (l) { lock = l; l.addEventListener('release', function () { if (lock === l) lock = null; }); }).catch(function () { /* the phone said no */ });
  }

  /* ---------------- the sing on screen ---------------- */

  var pollTimer = null;
  function inside() { return Boolean(state.g && TABS.indexOf(state.view) >= 0); }
  function wantPoll() { return Boolean(inside() && !state.demo && document.visibilityState === 'visible'); }
  /** Faster while the singing is on; and on the Sing tab before it starts,
   *  where a phone is waiting for the first song. */
  function pollMs() { return state.g.phase === 'live' ? POLL_LIVE_MS : (state.g.phase === 'plan' && state.view === 'sing' ? POLL_WAIT_MS : POLL_MS); }
  function schedulePoll(ms) { clearTimeout(pollTimer); if (wantPoll()) pollTimer = setTimeout(poll, ms === undefined ? pollMs() : ms); }
  function path() { var g = state.g; return (g.role === 'host' ? 'api/h/' : 'api/s/') + encodeURIComponent(g.id); }
  /** The link's key and this phone's own singer key go in headers, never in
   *  a URL. */
  function keysOf(link) { var h = { 'X-Carol-Link': link.k }; if (link.me) h['X-Carol-Me'] = link.me; return h; }
  function keyHeader() { return state.g.role === 'guest' && state.link ? keysOf(state.link) : null; }
  /** The page's one moment: the evening has just been called done. */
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
      state.g = null; state.link = null; closeSheet(true); go('home'); toast('That sing isn’t here any more.', 4500);
    }
  }
  function show(g, tab) {
    adopt(g);
    state.view = TABS.indexOf(tab) >= 0 ? tab : 'sing';
    state.prefs.tab = state.view; savePrefs();
    history.replaceState(null, '', BASE + '#' + state.view);
    state.seen = '';
    draw(); scrollTo(0, 0); follow(); schedulePoll();
  }
  function enter(id, tab) {
    state.demo = null; state.link = null;
    return api('GET', 'api/h/' + encodeURIComponent(id)).then(function (r) { state.offline = false; show(r.g, tab); }).catch(function (err) {
      if (err && err.status === 404) { forgetLocal(id); state.view = 'home'; draw(); toast('That sing isn’t here any more.', 4500); return; }
      var last = real.getLast();
      if (err instanceof TypeError && last && last.g.id === id && last.g.role === 'host') { state.offline = true; show(last.g, tab); return; }
      state.view = 'home'; draw(); showError(err);
    });
  }
  /** The sing's link: the key goes in a header, and comes out of the
   *  address bar as soon as it has been read. A phone that added its name
   *  before is still that singer. */
  function enterJoin(link, tab) {
    var known = state.join.filter(function (x) { return x.id === link.id && x.k === link.k; })[0];
    link = { id: link.id, k: link.k, me: link.me || (known ? known.me : '') };
    state.demo = null; state.link = link; state.g = null;
    // A link opened in a tab that already has Carol open fires two events
    // (popstate, then hashchange). The second finds '#sing' and no sing yet:
    // `opening` tells route() to leave the link alone until it has loaded.
    state.opening = link.id;
    history.replaceState(null, '', BASE + '#sing');
    return api('GET', 'api/s/' + encodeURIComponent(link.id), null, keysOf(link)).then(function (r) { state.opening = ''; state.link = link; state.offline = false; show(r.g, tab); }).catch(function (err) {
      state.opening = '';
      if (err && err.status === 404) { forgetLocal(link.id, true); state.link = null; state.view = 'home'; history.replaceState(null, '', BASE + '#home'); draw(); toast('That link doesn’t open a sing any more - ask for a new one.', 6000); return; }
      var last = real.getLast();
      if (err instanceof TypeError && last && last.g.id === link.id && last.g.role === 'guest') { state.offline = true; show(last.g, tab); return; }
      state.link = null; state.view = 'home'; draw(); showError(err);
    });
  }
  function demoView() { var d = state.demo; state.g = C.view(d.doc, d.role, d.role === 'host' ? D.HOST : D.GUEST); }

  /** One change, through the same door the server has - or, in the
   *  example, run on the made-up sing. Resolves once state.g is the new
   *  copy. */
  function ctx() {
    return { now: nowMs(), role: state.g.role, me: state.g.me, ids: [C.newSid(dice), C.newItemId(dice)], keys: [C.newKey(dice)], th: '' };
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
      // Signed in: this phone is now that singer, and keeps the key that says so.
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
    if (h === 'try') { if (!state.demo) startDemo(); else { state.view = 'sing'; draw(); } return; }
    if (state.g && TABS.indexOf(h) >= 0) { state.view = h; if (!state.demo) { state.prefs.tab = h; savePrefs(); } state.seen = ''; draw(); follow(); schedulePoll(); return; }
    clearTimeout(pollTimer);
    if (state.g && !state.demo && state.g.role === 'host') { state.prefs.cur = ''; savePrefs(); }
    state.g = null; state.demo = null; state.link = null;
    state.view = h === 'new' ? 'new' : h === 'book' ? 'book' : 'home';
    draw();
  }

  /* ---------------- drawing ---------------- */

  function keepPlace(fn) { var y = scrollY; fn(); scrollTo(0, y); }
  function redraw() { keepPlace(draw); follow(); }
  /** The verse being sung comes into view when the leader moves - and only
   *  then, so reading ahead is not pulled back by every re-read. */
  function follow() {
    var g = state.g;
    var key = g && g.pos && state.view === 'sing' && g.phase === 'live' ? g.pos.i + '.' + g.pos.p : '';
    if (key === state.seen) return;
    var first = !state.seen; state.seen = key;
    var el = key && $('.part.on');
    if (!el || !el.scrollIntoView) return;
    // Opened mid-song: go to the verse only if it is not already on screen.
    if (first && el.getBoundingClientRect().bottom < window.innerHeight - 140) return;
    el.scrollIntoView({ block: 'center', behavior: first || calm() ? 'auto' : 'smooth' });
  }
  function draw() {
    var main = $('#main'), tabs = inside();
    $('#tabbar').hidden = !tabs; $('#topnav').hidden = !tabs;
    $$('[data-tab]').forEach(function (b) { if (b.dataset.tab === state.view && tabs) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); });
    main.className = 'wrap' + (state.view === 'new' ? ' narrow' : '');
    var html;
    if (state.view === 'new') html = newHtml();
    else if (state.view === 'book') html = '<h1>The songbook</h1><p class="lede mt8">' + C.SONGS.length + ' carols, every word of them long out of copyright. Tap one for the words and the note it starts on.</p>' + bookHtml(null);
    else if (tabs) {
      var s = st();
      html = headHtml(s) + (state.view === 'sing' ? singHtml(s) : state.view === 'set' ? setHtml(s) : state.view === 'songs' ? songsHtml(s) : moreHtml(s));
    } else html = homeHtml();
    main.innerHTML = html;
    state.just = false;
    if (state.view === 'new') wireNew();
    wireSearch();
    document.title = tabs ? state.g.title + ' - Carol' : 'Carol - carolling without the song sheets';
    wake();
  }
  function ribbon() {
    if (state.demo) {
      var host = state.demo.role === 'host';
      return '<div class="ribbon"><b>An example with made-up neighbours</b> - tap anything, nothing is sent. It is ' + (state.demo.live ? 'the night of the walk' : 'Saturday, December 12, a week before') + ', and you are ' + (host ? 'Nora, who is leading' : 'Tomas, who was sent the link') + '. <span class="btn-row mt8"><button class="link-btn" type="button" data-act="demoside">See it as ' + (host ? 'Tomas' : 'Nora') + '</button> <button class="link-btn" type="button" data-act="demolive">' + (state.demo.live ? 'Back to planning' : 'See it mid-song') + '</button> <button class="link-btn" type="button" data-act="new">Start your own</button></span></div>';
    }
    if (state.offline) return '<div class="ribbon" role="status">You look offline - this is the last copy this phone saw, and it will not follow the leader until the signal is back. Every carol is still in the Songbook. ' + esc(OFFLINE) + '</div>';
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
  function picksHtml(name, opts, cur, lbl) {
    return '<div class="field"><span id="' + name + 'Lbl">' + esc(lbl) + '</span><div class="picks" role="group" aria-labelledby="' + name + 'Lbl">' + opts.map(function (o) {
      return '<button class="gbtn" type="button" data-act="pick" data-v="' + o[0] + '" aria-pressed="' + (o[0] === cur) + '">' + esc(o[1]) + '</button>';
    }).join('') + '</div><input type="hidden" name="' + name + '" value="' + esc(cur) + '"></div>';
  }
  /** The words of a song. `on` marks the part being sung; `tap` makes each
   *  part a button (the leader jumps to a verse by tapping it). */
  function lyricsHtml(parts, on, tap, itemId) {
    return '<div class="lyr z' + state.prefs.size + (on < 0 ? ' all' : '') + '">' + parts.map(function (p, i) {
      var body = '<span class="lb">' + esc(p.label) + (i === on ? ' - now' : '') + '</span>' + p.lines.map(function (l) { return '<span class="ln">' + esc(l) + '</span>'; }).join('');
      // Spans inside a button; each is drawn as its own line.
      return tap ? '<button class="part' + (i === on ? ' on' : '') + '" type="button" data-act="goto" data-item="' + itemId + '" data-p="' + i + '"' + (i === on ? ' aria-current="true"' : '') + '>' + body + '</button>'
        : '<div class="part' + (i === on ? ' on' : '') + '"' + (i === on ? ' aria-current="true"' : '') + '>' + body + '</div>';
    }).join('') + '</div>';
  }
  function noteRow(song, tr, itemId) {
    var n = C.noteOf(song, tr);
    return '<div class="noterow"><button class="btn small ghost" type="button" data-act="note" data-song="' + song.id + '" data-tr="' + n.shift + '">' + NOTE + 'Hear the note</button><span class="nt">' + esc(n.words) + '</span>' +
      (itemId && isHost() ? '<span class="btn-row"><button class="btn small ghost" type="button" data-act="pitch" data-item="' + itemId + '" data-by="-1"' + (n.shift <= -C.LIMITS.shift ? ' disabled' : '') + '>Lower</button><button class="btn small ghost" type="button" data-act="pitch" data-item="' + itemId + '" data-by="1"' + (n.shift >= C.LIMITS.shift ? ' disabled' : '') + '>Higher</button></span>' : '') + '</div>';
  }
  function sizer() {
    return '<div class="field mt24"><span id="sizeLbl">How big the words are, on this phone</span><div class="seg sizer" role="group" aria-labelledby="sizeLbl">' + [0, 1, 2].map(function (z) {
      return '<button type="button" data-act="size" data-v="' + z + '" aria-pressed="' + (state.prefs.size === z) + '" aria-label="' + ['Small', 'Medium', 'Large'][z] + '">A</button>';
    }).join('') + '</div></div>';
  }

  /* ---------------- home and new ---------------- */

  function homeHtml() {
    var list = state.list.length ? '<section class="section"><h2>Your sings</h2><ul class="list mt8">' + state.list.map(function (g) {
      return '<li><button class="item" type="button" data-act="open" data-id="' + esc(g.id) + '"><span class="grow"><span class="t">' + esc(g.title) + '</span><br><span class="s">You are leading it</span></span><span class="tag" aria-hidden="true">Open</span></button></li>';
    }).join('') + '</ul></section>' : '';
    var join = state.join.length ? '<section class="section"><h2>Sings you were sent</h2><ul class="list mt8">' + state.join.map(function (m, i) {
      return '<li><button class="item" type="button" data-act="openjoin" data-n="' + i + '"><span class="grow"><span class="t">' + esc(m.title) + '</span><br><span class="s">' + (m.me ? 'Your name is in' : 'Opened from the link') + '</span></span><span class="tag" aria-hidden="true">Open</span></button></li>';
    }).join('') + '</ul></section>' : '';
    return '<section class="hero"><h1>Carolling without the song sheets.</h1>' +
      '<p class="lede">Twelve neighbours on a doorstep, four photocopies between them, and nobody knows the third verse. Carol is one link: the words on every phone, on the verse the leader is on - and a note to start on, so nobody starts too high.</p>' +
      '<div class="btn-row"><button class="btn" type="button" data-act="new">Start a sing</button><button class="btn ghost" type="button" data-act="demo">See one</button><button class="btn ghost" type="button" data-act="book">Open the songbook</button></div></section>' + list + join +
      '<section class="section"><h2>How it works</h2><ol class="steps">' +
      '<li><span class="n">1</span><div><h3>Pick the songs</h3><p class="muted mb0">Start from the eight everyone knows, or build your own set from ' + C.SONGS.length + ' carols. Carol says about how long it will run, and you choose how many verses of each.</p></div></li>' +
      '<li><span class="n">2</span><div><h3>Send one link</h3><p class="muted mb0">Whoever opens it has the words - no account, no app, nothing to print. They can add a first name and ask for a carol.</p></div></li>' +
      '<li><span class="n">3</span><div><h3>Lead from your phone</h3><p class="muted mb0">Tap “Hear the note” and everyone has the first note. Tap Next and every phone moves to the next verse with you. The screen stays awake while you sing.</p></div></li>' +
      '</ol></section>' +
      '<section class="section"><p class="small muted">Free, with no sign-in and no app to install. ' + esc(PRIVACY) + ' A sing nobody touches for ' + C.LIMITS.keepDays + ' days deletes itself. Every carol here was in print before 1910; nothing newer is in the book, on purpose.</p></section>';
  }
  function detailFields(d) {
    return '<label class="field"><span>A name for it</span><input class="input" name="title" maxlength="' + C.LIMITS.title + '" value="' + esc(d.title) + '" placeholder="' + esc(C.DEFAULT_TITLE) + '" autocomplete="off"></label>' +
      '<label class="field"><span>The day (if you know it)</span><input class="input" name="when" type="date" value="' + esc(d.when) + '"></label>';
  }
  function newHtml() {
    return '<h1>Start a sing</h1><p class="lede mt8">A minute, no sign-in; this phone keeps it. You lead; everyone else follows from the link.</p>' +
      '<form id="newForm" class="mt24" novalidate><label class="field"><span>Your first name</span><input class="input" name="name" maxlength="' + C.LIMITS.name + '" value="' + esc(state.prefs.name) + '" autocomplete="given-name" required></label>' +
      detailFields({ title: '', when: '' }) + picksHtml('pack', C.PACKS, 'known', 'Start the set list with') +
      '<div id="formErr"></div><button class="btn block" type="submit">Start the sing</button></form>' +
      '<p class="small muted mt16">' + esc(PRIVACY) + '</p>';
  }
  function wireNew() {
    var f = $('#newForm'); if (!f) return;
    f.addEventListener('submit', function (e) {
      e.preventDefault();
      var err = $('#formErr'), body = { name: f.name.value, title: f.title.value, when: f.when.value, pack: f.pack.value };
      try {
        if (!C.cleanName(body.name)) throw C.fail(400, 'Type your first name.');
        C.cleanSing(body);
      } catch (er) { showError(er, err); return; }
      var btn = $('button[type=submit]', f); btn.disabled = true;
      api('POST', 'api/sings', body).then(function (r) {
        state.prefs.name = C.cleanName(body.name); savePrefs();
        state.link = null; show(r.g, 'set'); syncMine();
        toast('It’s started. Check the set list, then send the link.', 4500);
      }).catch(function (er) { btn.disabled = false; showError(er, err); });
    });
  }

  /* ---------------- sing: the song on every phone ---------------- */

  function singHtml(s) {
    var g = state.g, host = isHost(), html = '';
    if (s.phase === 'plan') {
      if (!s.items.length) {
        html += '<section class="card now" aria-label="Next"><p class="k">Next</p><h2 class="what">No songs yet</h2><p class="how">' + (host ? 'Put a few carols on the set list, then start.' : esc(g.host.name) + ' is still choosing the songs. You can ask for one in the Songbook.') + '</p>' +
          '<div class="btn-row mt16"><button class="btn" type="button" data-act="tab" data-tab="songs">Open the songbook</button></div></section>';
      } else if (host) {
        html += '<section class="card now" aria-label="Start"><p class="k">Ready when you are</p><h2 class="what">' + plural(s.items.length, 'song') + ', ' + esc(C.minsWords(s.secs)) + '</h2>' +
          '<p class="how">When you start, every phone with the link shows ' + esc(s.items[0].song.title) + ' - and moves on when you tap Next.</p>' +
          '<div class="btn-row mt16"><button class="btn" type="button" data-act="phase" data-to="live">Start the singing</button><button class="btn ghost" type="button" data-act="' + (s.n < 2 ? 'copyinvite' : 'tab') + '" data-tab="set">' + (s.n < 2 ? 'Copy the invitation' : 'The set list') + '</button></div></section>';
      } else {
        html += '<section class="card now" aria-label="Not started"><p class="k">Not started yet</p><h2 class="what">' + esc(s.items[0].song.title) + ' is first</h2>' +
          '<p class="how">' + esc(g.host.name) + ' is leading. Keep this page open: when the singing starts the words appear here, and they move on by themselves.</p>' +
          '<div class="btn-row mt16"><button class="btn ghost" type="button" data-act="tab" data-tab="set">See the set list</button>' + (s.me ? '' : '<button class="btn ghost" type="button" data-act="joinsheet">Add my name</button>') + '</div></section>';
      }
      return html + sizer();
    }
    if (s.phase === 'live' && !s.cur) {
      return '<section class="card now" aria-label="Nothing to sing"><p class="k">Singing</p><h2 class="what">Nothing on the set list</h2><p class="how">' + (host ? 'Add a carol, then tap it on the set list and choose “Sing this now”.' : esc(g.host.name) + ' is choosing the next one.') + '</p><div class="btn-row mt16"><button class="btn" type="button" data-act="tab" data-tab="' + (host ? 'songs' : 'set') + '">' + (host ? 'Open the songbook' : 'See the set list') + '</button></div></section>';
    }
    if (s.phase === 'done') {
      var sung = s.items.filter(function (it) { return it.sung; });
      html += '<div class="fin' + (state.just ? ' just' : '') + '"><div class="bow">' + TICK + '</div><p class="k">That’s the lot</p><p class="who">' + plural(sung.length, 'carol') + ' sung</p><p class="how">' + esc(C.minsWords(s.sungSecs)) + ' of singing, ' + plural(s.n, 'name') + ' in.</p></div>' +
        '<section class="section"><h2>What we sang</h2><ul class="list mt8">' + sung.map(function (it, i) {
          return '<li><div class="item"><span class="ord">' + (i + 1) + '</span><span class="grow"><span class="t">' + esc(it.song.title) + '</span></span></div></li>';
        }).join('') + '</ul><div class="addbar"><button class="btn ghost" type="button" data-act="copysung">Copy the list</button>' + (host ? '<button class="btn ghost" type="button" data-act="phase" data-to="live">Back to singing</button>' : '') + '</div></section>';
      return html;
    }
    var it = s.cur.item;
    html += '<section class="card now" aria-label="Now singing"><p class="k">Song ' + (it.at + 1) + ' of ' + s.items.length + (s.next && s.next.song ? ' · then ' + esc(s.next.words) : '') + '</p><h2 class="what">' + esc(it.song.title) + '</h2>' + noteRow(it.song, it.tr, it.id) + '</section>' +
      lyricsHtml(it.parts, s.cur.p, host, it.id);
    if (host) {
      html += '<div class="leadbar"><button class="btn ghost" type="button" data-act="step" data-to="prev"' + (s.prev ? '' : ' disabled') + '>Back</button>' +
        (s.next ? '<button class="btn next" type="button" data-act="step" data-to="next">' + (s.next.song ? 'Next song: ' : 'Next: ') + esc(s.next.words) + '</button>'
          : '<button class="btn next" type="button" data-act="phase" data-to="done">Finish - that’s the lot</button>') + '</div>' +
        '<p class="quietline small muted">Tap any verse to jump to it. Every phone with the link follows.' + (s.next ? ' <button class="link-btn" type="button" data-act="phase" data-to="done">Finish here</button>' : '') + '</p>';
    } else html += '<p class="quietline small muted">' + esc(g.host.name) + ' is leading - this page moves on when they do.</p>';
    return html + sizer();
  }
  function stepTap(to) {
    var s = st(), t = to === 'next' ? s.next : s.prev;
    if (t) quick({ t: 'go', item: t.i, p: t.p });
  }
  function phaseTap(to) {
    var s = st();
    if (to === 'done' && s.cur && !s.cur.last && !confirm('Finish now? There are songs left on the list.')) return;
    if (to === 'plan' && !confirm('Start over? Nothing counts as sung, and every phone goes back to waiting.')) return;
    quick({ t: 'phase', to: to }, to === 'live' ? 'Singing - every phone with the link is on the song.' : '', function () { state.view = 'sing'; state.seen = ''; draw(); scrollTo(0, 0); follow(); schedulePoll(0); });
  }

  /* ---------------- the set list ---------------- */

  function itemSub(it) {
    var bits = [it.n ? plural(it.n, 'verse') + ' of ' + it.verses : plural(it.verses, 'verse'), it.note.words.replace(/^Starts on/, 'starts on')];
    return bits.join(' · ');
  }
  function setHtml(s) {
    var g = state.g, host = isHost();
    var html = '<section class="section first"><div class="section-title"><h2>The set list</h2>' + (host ? '<button class="btn small ghost" type="button" data-act="tab" data-tab="songs">Add a song</button>' : '') + '</div>' +
      '<p class="small muted">' + (s.items.length ? plural(s.items.length, 'song') + ', ' + esc(C.minsWords(s.secs)) + ' of singing' + (s.phase !== 'plan' ? ' · ' + s.sungCount + ' sung' : '') : 'Nothing on it yet.') + '</p>' + (s.phase !== 'plan' ? meter(s.sungCount, s.items.length) : '');
    html += '<ul class="list mt8">' + s.items.map(function (it, i) {
      return '<li class="row"><div class="item' + (it.on ? ' cur' : '') + '"><span class="ord">' + (i + 1) + '</span><button class="item grow" type="button" data-act="item" data-item="' + it.id + '"><span class="grow"><span class="t">' + esc(it.song.title) + '</span><br><span class="s">' + esc(itemSub(it)) + '</span></span>' +
        (it.on ? chip('s-acc', 'Now') : it.sung ? chip('s-met', 'Sung') : '') + '</button>' +
        (host ? '<button class="ibtn" type="button" data-act="move" data-item="' + it.id + '" data-by="-1" aria-label="Move ' + esc(it.song.title) + ' up"' + (i ? '' : ' disabled') + '>' + UP + '</button><button class="ibtn" type="button" data-act="move" data-item="' + it.id + '" data-by="1" aria-label="Move ' + esc(it.song.title) + ' down"' + (i < s.items.length - 1 ? '' : ' disabled') + '>' + DOWN + '</button>' : '') + '</div></li>';
    }).join('') + '</ul>';
    if (s.items.length) html += '<div class="addbar"><button class="btn ghost" type="button" data-act="copyset">Copy the set list</button></div>';
    html += '</section>';
    if (s.asks.length) {
      html += '<section class="section"><h2>Asked for</h2><ul class="list mt8">' + s.asks.map(function (a) {
        return '<li><div class="item"><button class="item grow" type="button" data-act="songsheet" data-song="' + a.song.id + '"><span class="grow"><span class="t">' + esc(a.song.title) + '</span><br><span class="s">' + esc(C.listOf(a.names, 4)) + ' asked</span></span></button>' +
          (host ? '<button class="btn small" type="button" data-act="addsong" data-song="' + a.song.id + '">Add</button>' : '') + '</div></li>';
      }).join('') + '</ul></section>';
    } else if (!host) html += '<p class="quietline small muted">Want one that is not here? Ask for it in the Songbook - ' + esc(g.host.name) + ' sees who asked.</p>';
    return html;
  }
  function itemSheet(id) {
    var s = st(), it = s.items.filter(function (x) { return x.id === id; })[0]; if (!it) return;
    var host = isHost();
    var counts = []; for (var i = 1; i < it.verses; i++) counts.push([i, String(i)]); counts.push([0, 'All ' + it.verses]);
    var html = '<h2>' + esc(it.song.title) + '</h2><p class="small muted">' + esc(it.song.by) + '</p>' + noteRow(it.song, it.tr, it.id);
    if (host) {
      html += '<div class="field mt16"><span id="vLbl">Verses to sing</span><div class="seg" role="group" aria-labelledby="vLbl">' + counts.map(function (o) {
        return '<button type="button" data-act="verses" data-item="' + it.id + '" data-n="' + o[0] + '" aria-pressed="' + (o[0] === it.n) + '">' + o[1] + '</button>';
      }).join('') + '</div></div><div id="formErr"></div><div class="btn-row">' +
        (s.phase === 'live' && !it.on ? '<button class="btn small" type="button" data-act="goto" data-item="' + it.id + '" data-p="0">Sing this now</button>' : '') +
        '<button class="btn small danger" type="button" data-act="drop" data-item="' + it.id + '">Take it off the list</button></div>';
    }
    sheet(html + lyricsHtml(it.parts, -1) + '<p class="small muted credit">' + esc(NOTE_LINE) + '</p>');
  }

  /* ---------------- the songbook ---------------- */

  function songRows(s) {
    var rows = C.findSongs(state.q, state.prefs.kind);
    if (!rows.length) return '<li><p class="empty">Nothing in the book matches that. Every carol here is an old one - try a line you remember.</p></li>';
    return rows.map(function (song) {
      var sub = (song.kind === 'festive' ? 'Festive' : 'Sacred') + ' · ' + plural(C.verseCount(song), 'verse');
      var tag = '';
      if (s) {
        var asked = s.asks.filter(function (a) { return a.song.id === song.id; })[0];
        if (s.inSet[song.id]) tag = chip('s-met', 'On the list');
        else if (asked) tag = chip('s-wait', asked.mine ? 'You asked' : 'Asked for');
      }
      return '<li><button class="item" type="button" data-act="songsheet" data-song="' + song.id + '"><span class="grow"><span class="t">' + esc(song.title) + '</span><br><span class="s">' + esc(sub) + '</span></span>' + tag + '</button></li>';
    }).join('');
  }
  function bookHtml(s) {
    return '<label class="field search"><span>Find a carol - a title, or a line you remember</span><input class="input" id="bookQ" type="search" value="' + esc(state.q) + '" maxlength="60" autocomplete="off" placeholder="“in a one-horse open sleigh”"></label>' +
      '<div class="seg" role="group" aria-label="Which carols">' + C.KINDS.map(function (k) { return '<button type="button" data-act="kind" data-v="' + k[0] + '" aria-pressed="' + (state.prefs.kind === k[0]) + '">' + esc(k[1]) + '</button>'; }).join('') + '</div>' +
      '<ul class="list mt16" id="bookList">' + songRows(s) + '</ul>';
  }
  function songsHtml(s) {
    var host = isHost();
    return '<section class="section first"><h2>The songbook</h2><p class="muted">' + (host ? 'Tap a carol to read it, hear its note and add it to the set list.' : 'Tap a carol to read it and hear its note - or ask ' + esc(state.g.host.name) + ' for it.') + '</p>' + bookHtml(s) + '</section>';
  }
  function wireSearch() {
    var q = $('#bookQ'); if (!q) return;
    q.addEventListener('input', function () { state.q = q.value; $('#bookList').innerHTML = songRows(inside() ? st() : null); });
  }
  function songSheet(id) {
    var song = C.songOf(id); if (!song) return;
    var g = state.g, html = '<h2>' + esc(song.title) + '</h2><p class="small muted">' + esc(song.by) + '</p>';
    var s = g && inside() ? st() : null;
    var it = s ? s.items.filter(function (x) { return x.song.id === id; })[0] : null;
    html += noteRow(song, it ? it.tr : 0, '');
    if (s) {
      html += '<div id="formErr"></div><div class="btn-row mt16">';
      if (it) html += chip('s-met', 'On the set list');
      else if (isHost()) html += '<button class="btn small" type="button" data-act="addsong" data-song="' + id + '">Add to the set list</button>';
      else if (!s.me) html += '<button class="btn small" type="button" data-act="joinsheet" data-song="' + id + '">Add my name to ask for it</button>';
      else if (s.me.ask === id) html += '<button class="btn small ghost" type="button" data-act="ask" data-song="">Take my request back</button>';
      else html += '<button class="btn small" type="button" data-act="ask" data-song="' + id + '">Ask for this one</button>';
      html += '</div>' + (!it && !isHost() && s.me && s.me.ask && s.me.ask !== id ? '<p class="small muted mt8">One request at a time: this replaces ' + esc(C.songOf(s.me.ask).title) + '.</p>' : '');
    }
    sheet(html + lyricsHtml(C.partsOf(song, 0), -1) + '<p class="small muted credit">' + esc(NOTE_LINE) + '</p>');
  }

  /* ---------------- more ---------------- */

  function shareLink() { return state.demo ? HERE + '#try' : C.joinLink(HERE, state.g.id, state.g.share); }
  function moreHtml(s) {
    var g = state.g, host = isHost();
    return (host ? '<section class="section first"><div class="section-title"><h2>Invite the singers</h2></div>' +
      '<p class="muted">One link for everyone. Whoever opens it has the words and follows your place; nobody but you can move it or change the set list.</p>' +
      '<div class="btn-row"><button class="btn" type="button" data-act="copyinvite">Copy the invitation</button><button class="btn ghost" type="button" data-act="copylink">Just the link</button><button class="btn ghost" type="button" data-act="sharelink">Share</button><button class="btn ghost" type="button" data-act="qr">Show a QR code</button></div>' +
      '<p class="quietline small muted">Nothing is sent to anyone - you send the link yourself. <button class="link-btn" type="button" data-act="relink">Replace the link</button></p></section>'
      : '<section class="section first"><h2>You were sent the link</h2><p class="muted">' + esc(g.host.name) + ' is leading this sing. ' + (s.me ? 'Your name is in, so you can ask for a carol; this phone holds the key to your row.' : 'You can follow the words as you are. Add a first name if you want to ask for a carol.') + '</p>' +
        '<div class="btn-row">' + (s.me ? '<button class="btn ghost" type="button" data-act="rename" data-sid="' + s.me.sid + '">Change my name</button><button class="btn danger" type="button" data-act="remove" data-sid="' + s.me.sid + '">Take my name off</button>' : '<button class="btn" type="button" data-act="joinsheet">Add my name</button>') + '</div></section>') +
      '<section class="section"><h2>Names in</h2><p class="small muted">' + plural(s.n, 'singer') + '. Following along needs no name, so there may be more voices than this.</p><ul class="list mt8">' + s.singers.map(function (b) {
        return '<li><div class="item"><span class="grow"><span class="t">' + esc(b.name) + (b.mine ? ' (you)' : '') + '</span><br><span class="s">' + (b.host ? 'Leading' : b.ask ? 'Asked for ' + esc(C.songOf(b.ask).title) : 'Singing') + '</span></span>' +
          (host && !b.host ? '<button class="btn small ghost" type="button" data-act="remove" data-sid="' + b.sid + '">Remove</button>' : host ? '<button class="btn small ghost" type="button" data-act="rename" data-sid="' + b.sid + '">Rename</button>' : '') + '</div></li>';
      }).join('') + '</ul></section>' +
      '<section class="section"><div class="section-title"><h2>Details</h2>' + (host ? '<button class="btn small ghost" type="button" data-act="details">Edit</button>' : '') + '</div><ul class="list">' +
      '<li><div class="item"><span class="grow"><span class="s">The day</span><br>' + esc(g.when ? C.dayWords(g.when, true) + (s.until ? ' - ' + s.until : '') : 'Not set yet') + '</span></div></li>' +
      '<li><div class="item"><span class="grow"><span class="s">Led by</span><br>' + esc(g.host.name) + (host ? ' - on this phone' + (signedIn() ? ' and your account' : '') : '') + '</span></div></li></ul>' +
      (!host || signedIn() || state.demo ? '' : '<p class="muted">Only this phone can lead it. <button class="link-btn" type="button" data-act="account">Sign in (free)</button> to lead from your other phone too.</p>') +
      sizer() + '</section>' +
      (host ? '<section class="section"><h2>Finished with it?</h2><div class="btn-row mt8">' + (s.phase !== 'plan' ? '<button class="btn ghost" type="button" data-act="phase" data-to="plan">Start the evening over</button>' : '') + '<button class="btn danger" type="button" data-act="delete">Delete this sing</button></div></section>' : '') +
      '<section class="section"><p class="small muted">' + esc(PRIVACY) + ' ' + esc(NOTE_LINE) + ' A sing nobody touches for ' + C.LIMITS.keepDays + ' days deletes itself.</p></section>';
  }
  function detailsSheet() {
    var g = state.g;
    sheet('<h2>Details</h2><form id="dForm" novalidate>' + detailFields({ title: g.title, when: g.when }) +
      '<div id="formErr"></div><button class="btn block" type="submit">Save</button></form>', function (root) {
      onSubmit(root, 'dForm', function (f) { var d = { title: f.title.value, when: f.when.value }; d.t = 'details'; run(d, 'Saved.'); });
    });
  }
  function qrSheet() {
    if (state.demo) { toast(DEMO_OFF); return; }
    sheet('<h2>The sing’s link</h2><p class="muted">Point a singer’s camera at it. It opens the words on their phone.</p>' + (QR ? '<div class="qrbox">' + QR.svg(shareLink(), 'A link to this sing') + '</div>' : ''));
  }
  /** A first name: a phone with the link adding itself (and, straight
   *  after, the carol it wanted), or a name being changed. */
  function nameSheet(sid, song) {
    var joining = !sid, cur = joining ? state.prefs.name : state.g.singers[sid].name;
    sheet('<h2>' + (joining ? 'Add your name' : 'Change the name') + '</h2>' + (joining ? '<p class="muted">A first name is all - it is how ' + esc(state.g.host.name) + ' knows who asked for what. Following the words needs no name.</p>' : '') +
      '<form id="nForm" novalidate><label class="field"><span>First name</span><input class="input" name="name" maxlength="' + C.LIMITS.name + '" value="' + esc(cur) + '" autocomplete="given-name" required></label><div id="formErr"></div><button class="btn block" type="submit">' + (joining ? 'Add my name' : 'Save') + '</button></form>', function (root) {
      onSubmit(root, 'nForm', function (f) {
        var name = C.cleanName(f.name.value);
        if (!name) { showError(new Error('Type a first name.'), $('#formErr')); return; }
        if (!joining) { run({ t: 'name', sid: sid, name: name }, 'Saved.'); return; }
        run({ t: 'join', name: name }, song ? '' : 'Your name is in. Ask for a carol in the Songbook.', function () {
          state.prefs.name = name; savePrefs();
          if (state.link) remember(state.g);
          if (song) askFor(song);
        });
      });
    });
  }
  function askFor(song) {
    quick({ t: 'ask', song: song }, song ? 'Asked. ' + state.g.host.name + ' will see it on the set list.' : 'Request taken back.');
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
  function quick(action, okMsg, then, keep) {
    var p;
    try { p = send(action); } catch (err) { redraw(); showError(err); return; }
    p.then(function () { if (!keep) closeSheet(true); redraw(); if (then) then(); if (okMsg) { toast(okMsg); say(okMsg); } }).catch(function (err) { redraw(); showError(err); if (err && err.status === 409) reread(); });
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

  function startDemo(role, live) {
    clearTimeout(pollTimer);
    state.demo = { doc: D.build(live), role: role || 'host', live: Boolean(live) }; state.link = null; state.tick = 0; state.offline = false;
    demoView();
    state.view = 'sing'; state.seen = '';
    history.replaceState(null, '', BASE + '#try');
    draw(); scrollTo(0, 0); follow();
  }
  /** The same example from the other side - what was tapped so far stays. */
  function sideDemo() {
    state.demo.role = state.demo.role === 'host' ? 'guest' : 'host';
    closeSheet(true); demoView(); state.seen = ''; draw(); scrollTo(0, 0); follow();
  }

  /* ---------------- the account (only for your own second phone) ---------------- */

  function loadMe() {
    return api('GET', 'api/me').then(function (me) { state.me = me; drawTop(); return me; })
      .catch(function () { state.me = { signedIn: false }; drawTop(); return state.me; });
  }
  function drawTop() { $('#acct').textContent = signedIn() ? 'Account' : 'Sign in'; }
  /** Signed in: keep the sings this phone started on the account, and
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
    }).catch(function () { /* the phone's own list of sings stands */ });
  }
  var FREE_LINE = 'Carol is free with no account, and the singers never need one. A free account does one thing: the sings you lead open on your other phone. One account works across every app on this site.';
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
    sheet('<h2>Account</h2><p class="small muted">' + esc(state.me.email) + '</p><p class="small">The sings you lead are filed on this account, so they open on your other phone when you sign in there. Nobody else ever sees this address.</p>' +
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
    var a = el.dataset.act, id = el.dataset.id, g = state.g, sid = el.dataset.sid, item = el.dataset.item, song = el.dataset.song;
    if (a === 'home') { e.preventDefault(); closeSheet(true); go('home'); }
    else if (a === 'tab') {
      if (g) {
        closeSheet(true);
        if (state.demo) { state.view = el.dataset.tab; state.seen = ''; draw(); scrollTo(0, 0); follow(); } else go(el.dataset.tab);
      }
    }
    else if (a === 'closesheet') closeSheet();
    else if (a === 'account') { if (signedIn()) openAccountSheet(); else openAccount(); }
    else if (a === 'new') go('new');
    else if (a === 'book') go('book');
    else if (a === 'demo') startDemo();
    else if (a === 'demoside') sideDemo();
    else if (a === 'demolive') startDemo(state.demo.role, !state.demo.live);
    else if (a === 'open') enter(id);
    else if (a === 'openjoin') { var m = state.join[Number(el.dataset.n)]; if (m) enterJoin({ id: m.id, k: m.k, me: m.me }); }
    else if (a === 'pick') { pressIn(el); $('input[type=hidden]', el.closest('.field')).value = el.dataset.v; }
    else if (a === 'size') { state.prefs.size = Number(el.dataset.v); savePrefs(); state.prefs = real.getPrefs(); $$('.lyr').forEach(function (l) { l.classList.remove('z0', 'z1', 'z2'); l.classList.add('z' + state.prefs.size); }); $$('[data-act="size"]').forEach(function (b) { b.setAttribute('aria-pressed', String(Number(b.dataset.v) === state.prefs.size)); }); }
    else if (a === 'kind') { state.prefs.kind = el.dataset.v; savePrefs(); state.prefs = real.getPrefs(); pressIn(el); $('#bookList').innerHTML = songRows(inside() ? st() : null); }
    else if (a === 'note') { var ns = C.songOf(song); if (ns) { var n = C.noteOf(ns, Number(el.dataset.tr)); playNote(n.hz, n.words); } }
    else if (a === 'pitch') {
      var it = st().items.filter(function (x) { return x.id === item; })[0];
      if (it) {
        var tr = it.tr + Number(el.dataset.by), open = !$('#sheet').hidden;
        quick({ t: 'pitch', item: item, tr: tr }, '', function () { var moved = C.noteOf(it.song, tr); playNote(moved.hz, moved.words); if (open) itemSheet(item); }, true);
      }
    }
    else if (a === 'step') stepTap(el.dataset.to);
    else if (a === 'goto') {
      var p = Number(el.dataset.p);
      if (g.phase !== 'live') return;
      quick({ t: 'go', item: item, p: p }, '', function () { if (state.view !== 'sing') { state.view = 'sing'; state.seen = ''; draw(); scrollTo(0, 0); follow(); } });
    }
    else if (a === 'phase') phaseTap(el.dataset.to);
    else if (a === 'item') { if (isHost()) itemSheet(item); else { var gi = st().items.filter(function (x) { return x.id === item; })[0]; if (gi) songSheet(gi.song.id); } }
    else if (a === 'move') quick({ t: 'move', item: item, by: Number(el.dataset.by) }, '', function () { var again = $('.ibtn[data-item="' + item + '"][data-by="' + el.dataset.by + '"]'); if (again && !again.disabled) try { again.focus({ preventScroll: true }); } catch (er) { /* ignore */ } });
    else if (a === 'verses') quick({ t: 'verses', item: item, n: Number(el.dataset.n) }, '', function () { itemSheet(item); }, true);
    else if (a === 'drop') { if (confirm('Take it off the set list?')) run({ t: 'drop', item: item }, 'Taken off.'); }
    else if (a === 'songsheet') songSheet(song);
    else if (a === 'addsong') run({ t: 'song', song: song }, C.songOf(song).title + ' is on the set list.');
    else if (a === 'ask') { closeSheet(true); askFor(song); }
    else if (a === 'joinsheet') nameSheet('', song || '');
    else if (a === 'rename') nameSheet(sid, '');
    else if (a === 'remove') {
      var mine = g.me === sid;
      if (confirm(mine ? 'Take your name off? You can still follow the words.' : 'Remove ' + g.singers[sid].name + '? They can still follow the words.')) quick({ t: 'remove', sid: sid }, mine ? 'Your name is off.' : 'Removed.', function () {
        if (mine && state.link) { state.link.me = ''; remember(state.g); }
      });
    }
    else if (a === 'details') detailsSheet();
    else if (a === 'copyinvite') { if (state.demo) toast(DEMO_OFF); else copy(C.inviteText(g, shareLink()), 'Invitation copied - paste it in the group chat.'); }
    else if (a === 'copylink') { if (state.demo) toast(DEMO_OFF); else copy(shareLink(), 'Link copied.'); }
    else if (a === 'sharelink') { if (state.demo) toast(DEMO_OFF); else shareOut(C.inviteText(g, shareLink())); }
    else if (a === 'qr') qrSheet();
    else if (a === 'relink') { if (state.demo) toast(DEMO_OFF); else if (confirm('Replace the link? The old one stops working at once - everyone needs the new one.')) quick({ t: 'relink' }, 'New link made - send it again.'); }
    else if (a === 'copyset') copy(C.setText(g), 'Set list copied.');
    else if (a === 'copysung') copy(C.sungText(g), 'Copied.');
    else if (a === 'delete') {
      if (state.demo) { toast(DEMO_OFF); return; }
      if (confirm('Delete this sing for good? The link stops working for everyone.')) api('DELETE', 'api/h/' + encodeURIComponent(g.id)).then(function () { forgetLocal(g.id); state.g = null; go('home'); toast('Deleted.'); }).catch(function (er) { showError(er); });
    }
  });
  window.addEventListener('popstate', function () { closeSheet(true); route(); });
  window.addEventListener('hashchange', route);
  document.addEventListener('visibilitychange', function () {
    wake();
    if (document.visibilityState !== 'visible') { clearTimeout(pollTimer); return; }
    if (wantPoll()) schedulePoll(0);
  });
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js', { scope: './' }).catch(function () { /* no offline copy; online it still works */ });

  /* ---------------- boot ---------------- */

  draw();
  loadMe().then(syncMine);
  var h0 = location.hash.replace(/^#/, '');
  if (C.parseJoin(h0) || h0 === 'try' || h0 === 'new' || h0 === 'book') route();
  else if (state.prefs.cur && h0 !== 'home') enter(state.prefs.cur, TABS.indexOf(h0) >= 0 ? h0 : state.prefs.tab);
  else if (!state.list.length && state.join.length && h0 !== 'home') enterJoin({ id: state.join[0].id, k: state.join[0].k, me: state.join[0].me }, TABS.indexOf(h0) >= 0 ? h0 : '');
  else route();
})();
