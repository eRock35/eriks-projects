/* Dozen - the page. The cookie swap: who is baking what, how many to
 * bake, what is in each one, every recipe afterwards, and a vote for the
 * best.
 *
 * Every rule is DozenCore's (dozen-core.js): the page draws what the
 * server sent this phone and asks the server to change it. The example
 * ("See one in full swing") runs the SAME rules on a made-up swap held in
 * memory - nothing in it is sent anywhere.
 *
 * Views: home, new, and inside a swap four tabs:
 *   swap     the number to bake, and who is baking what
 *   table    on the day: what to collect, what is in each, the vote
 *   recipes  every recipe, to copy or print
 *   more     the bakers' link, the lock, the details, table cards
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
  var OFFLINE = 'Changing anything needs a signal - changes are not saved up for later.';
  var DEMO_OFF = 'In the example that is switched off.';
  var PRIVACY = 'Dozen keeps first names, cookies and recipes - it never asks for an email, a phone number or an address.';
  var TICK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4.500 12.500l5 5 10-11"/></svg>';
  var ROUND = '<svg viewBox="0 0 28 28" aria-hidden="true"><circle cx="14" cy="14" r="11"/><path class="mk" d="M8.500 14.500l3.700 3.700 7.300-8.200"/></svg>';

  var real = S.local();
  var state = {
    me: null, view: 'home', g: null, demo: null, link: null,
    list: real.getList(), join: real.getJoin(), prefs: real.getPrefs(), took: real.getTook(),
    offline: false, stale: false, just: false, tick: 0, avoid: {},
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
  function today() { return state.demo ? D.NOW : Date.now(); }
  function pl() { return C.plan(state.g); }
  function rowOf(p, bid) { return p.rows.filter(function (r) { return r.bid === bid; })[0] || null; }
  function hostName() { return state.g.host.name || 'the host'; }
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
  function path() { var g = state.g; return (g.role === 'host' ? 'api/l/' : 'api/s/') + encodeURIComponent(g.id); }
  function keyHeader() { return state.g.role === 'guest' && state.link ? { 'X-Dozen-Link': state.link.k } : null; }
  /** The page's one moment: the winners have just been revealed. */
  function mark(before, g) { if (before && before.phase !== 'done' && g.phase === 'done') state.just = true; }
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
    return api('GET', 'api/l/' + encodeURIComponent(id)).then(function (r) { state.offline = false; show(r.g, tab); }).catch(function (err) {
      if (err && err.status === 404) { forgetLocal(id); state.view = 'home'; draw(); toast('That swap isn’t here any more.', 4500); return; }
      var last = real.getLast();
      if (err instanceof TypeError && last && last.g.id === id && last.g.role === 'host') { state.offline = true; show(last.g, tab); return; }
      state.view = 'home'; draw(); showError(err);
    });
  }
  /** The bakers' link: the key goes in a header, and comes out of the
   *  address bar as soon as it has been read. */
  function enterJoin(link, tab) {
    state.demo = null; state.link = link; state.g = null;
    history.replaceState(null, '', BASE + '#swap');
    return api('GET', 'api/s/' + encodeURIComponent(link.id), null, { 'X-Dozen-Link': link.k }).then(function (r) { state.offline = false; show(r.g, tab); }).catch(function (err) {
      if (err && err.status === 404) { forgetLocal(link.id, true); state.link = null; state.view = 'home'; history.replaceState(null, '', BASE + '#home'); draw(); toast('That link doesn’t open a swap any more - ask for a new one.', 6000); return; }
      var last = real.getLast();
      if (err instanceof TypeError && last && last.g.id === link.id && last.g.role === 'guest') { state.offline = true; show(last.g, tab); return; }
      state.link = null; state.view = 'home'; draw(); showError(err);
    });
  }
  function demoView() { var d = state.demo; state.g = C.view(d.doc, d.role, D.me(d.doc, d.role)); }

  /** One change, through the same door the server has - or, in the
   *  example, run on the made-up swap. Resolves once state.g is the new
   *  copy. */
  function ctx() {
    return { now: nowMs(), role: state.g.role, me: state.g.me, kh: 'this-browser', ids: [C.newId(dice, 8, 'x')], keys: [C.newId(dice, 22, '')] };
  }
  function send(action) {
    var before = state.g;
    if (state.demo) {
      return new Promise(function (resolve) {
        var d = state.demo, c = ctx();
        c.me = D.me(d.doc, d.role);
        d.doc = C.patch(d.doc, C.act(d.doc, action, c)); d.doc.v = (d.doc.v || 0) + 1;
        // The other made-up bakers vote the moment the voting opens.
        if (action.t === 'phase' && action.to === 'vote') d.doc = D.others(d.doc);
        demoView(); mark(before, state.g); resolve(state.g);
      });
    }
    // What the server would refuse for a plain reason is refused here first,
    // by the same rule, so a slip costs no round trip. The server decides.
    C.act(before, action, ctx());
    return api('POST', path() + '/act', { action: action }, keyHeader()).then(function (r) { state.offline = false; adopt(r.g); mark(before, r.g); return r.g; });
  }

  /* ---------------- routing ---------------- */

  function go(view) { history.pushState(null, '', BASE + '#' + view); route(); scrollTo(0, 0); }
  function route() {
    var h = location.hash.replace(/^#/, '');
    var link = C.parseJoin(h);
    if (link) { enterJoin(link); return; }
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
    var main = $('#main'), g = state.g, tabs = inside();
    $('#tabbar').hidden = !tabs; $('#topnav').hidden = !tabs;
    $$('[data-tab]').forEach(function (b) { if (b.dataset.tab === state.view && tabs) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); });
    main.className = 'wrap' + (state.view === 'new' ? ' narrow' : '');
    var html;
    if (state.view === 'new') html = newHtml();
    else if (tabs) {
      var p = pl();
      html = headHtml(p) + (state.view === 'swap' ? swapHtml(p) : state.view === 'table' ? tableHtml(p) : state.view === 'recipes' ? recipesHtml(p) : moreHtml(p));
    } else html = homeHtml();
    main.innerHTML = html;
    state.just = false;
    if (state.view === 'new') wireNew();
    if (tabs && state.view === 'swap') wireJoin();
    document.title = (g && tabs ? g.title + ' - ' : '') + 'Dozen';
  }
  function ribbon() {
    if (state.demo) {
      var host = state.demo.role === 'host';
      return '<div class="ribbon"><b>An example with made-up bakers</b> - tap anything, nothing is sent. You are ' + (host ? 'Priya, the host' : 'Sam, who was sent the link') + '. <span class="btn-row mt8"><button class="link-btn" type="button" data-act="demoswap">See it as ' + (host ? 'Sam' : 'Priya') + '</button> <button class="link-btn" type="button" data-act="new">Start your own</button></span></div>';
    }
    if (state.offline) return '<div class="ribbon" role="status">You look offline - this is the last copy this phone saw. ' + esc(OFFLINE) + '</div>';
    return '';
  }
  function chip(kind, label) { return '<span class="chip ' + kind + '">' + esc(label) + '</span>'; }
  function headHtml(p) {
    var g = state.g, when = C.daysText(g.day, today());
    return ribbon() + '<div class="g-head"><h1>' + esc(g.title) + '</h1><p class="sub">' + (when ? esc(when) + ' · ' : '') + plural(p.n, 'baker') + '</p>' + (g.note ? '<p class="sub note">' + esc(g.note) + '</p>' : '') + '</div>';
  }
  function alChips(al) { return al.length ? '<span class="als">' + al.map(function (k) { return chip('s-wait', C.pairOf(C.ALLERGENS, k)[1]); }).join('') + '</span>' : ''; }

  /* ---------------- home and new ---------------- */

  function homeHtml() {
    var list = state.list.length ? '<section class="section"><h2>Your swaps</h2><ul class="list mt8">' + state.list.map(function (g) {
      return '<li><button class="item" type="button" data-act="open" data-id="' + esc(g.id) + '"><span class="grow"><span class="t">' + esc(g.title) + '</span><br><span class="s">You are hosting</span></span><span class="tag" aria-hidden="true">Open</span></button></li>';
    }).join('') + '</ul></section>' : '';
    var join = state.join.length ? '<section class="section"><h2>Swaps you are baking for</h2><ul class="list mt8">' + state.join.map(function (m, i) {
      return '<li><button class="item" type="button" data-act="openjoin" data-n="' + i + '"><span class="grow"><span class="t">' + esc(m.title) + '</span><br><span class="s">Opened from the bakers’ link</span></span><span class="tag" aria-hidden="true">Open</span></button></li>';
    }).join('') + '</ul></section>' : '';
    return '<section class="hero"><h1>The cookie swap, sorted.</h1>' +
      '<p class="lede">Who is baking what, so nobody brings the same thing. How many to bake, worked out as people join. What is in every cookie. And afterwards, every recipe in one place - plus a vote for the best one.</p>' +
      '<div class="btn-row"><button class="btn" type="button" data-act="new">Start a swap</button><button class="btn ghost" type="button" data-act="demo">See one in full swing</button></div></section>' + list + join +
      '<section class="section"><h2>How it works</h2><ol class="steps">' +
      '<li><span class="n">1</span><div><h3>Send one link</h3><p class="muted mb0">Everyone taps it, types a first name and claims a cookie. If the snickerdoodles are taken, Dozen says who has them.</p></div></li>' +
      '<li><span class="n">2</span><div><h3>Everyone gets the same number</h3><p class="muted mb0">“Bake 42 - 3½ dozen: 6 for each of the other 6 bakers, and 6 for the tasting plate.” It moves as people join, until the host locks it.</p></div></li>' +
      '<li><span class="n">3</span><div><h3>On the day</h3><p class="muted mb0">Tick each kind into your tin, see what is in every cookie, vote for the tastiest - and go home with every recipe.</p></div></li>' +
      '</ol></section>' +
      '<section class="section"><p class="small muted">' + esc(C.CAUTION) + '</p><p class="small muted">Free, with no sign-in and no app to install. ' + esc(PRIVACY) + ' A swap nobody touches for ' + C.LIMITS.keepDays + ' days deletes itself - so the recipes are still here next December.</p></section>';
  }
  function segHtml(name, opts, cur, lbl) {
    return '<div class="field"><span id="' + name + 'Lbl">' + esc(lbl) + '</span><div class="seg" role="group" aria-labelledby="' + name + 'Lbl">' + opts.map(function (o) {
      return '<button type="button" data-act="seg" data-v="' + o[0] + '" aria-pressed="' + (String(o[0]) === String(cur)) + '">' + esc(o[1]) + '</button>';
    }).join('') + '</div><input type="hidden" name="' + name + '" value="' + esc(cur) + '"></div>';
  }
  var EACH = [[3, '3'], [4, '4'], [6, 'Half a dozen'], [12, 'A dozen']];
  function eachOpts(cur) { return EACH.some(function (o) { return o[0] === cur; }) ? EACH : EACH.concat([[cur, String(cur)]]); }
  function newHtml() {
    return '<h1>Start a swap</h1><p class="lede mt8">No sign-in. You are the host and the first baker; everyone else joins from one link.</p>' +
      '<form id="newForm" class="mt24" novalidate><label class="field"><span>Your first name</span><input class="input" name="name" maxlength="' + C.LIMITS.name + '" value="' + esc(state.prefs.name) + '" autocomplete="given-name" required></label>' +
      '<label class="field"><span>The swap’s name (optional)</span><input class="input" name="title" maxlength="' + C.LIMITS.title + '" placeholder="Maple Street cookie swap" autocomplete="off"></label>' +
      '<label class="field"><span>The day (optional)</span><input class="input" name="day" type="date"></label>' +
      segHtml('each', EACH, 6, 'How many of each kind does everyone take home?') +
      '<label class="field"><span>What are you baking? (optional - you can decide later)</span><input class="input" name="cookie" maxlength="' + C.LIMITS.cookie + '" placeholder="Cardamom snowballs" autocomplete="off"></label>' +
      '<div id="formErr"></div><button class="btn block" type="submit">Start the swap</button></form>' +
      '<p class="small muted mt16">' + esc(PRIVACY) + '</p>';
  }
  function wireNew() {
    var f = $('#newForm');
    f.addEventListener('submit', function (e) {
      e.preventDefault();
      var err = $('#formErr'), body = { name: f.name.value, title: f.title.value, day: f.day.value, each: Number(f.each.value), bake: { cookie: f.cookie.value } };
      try {
        if (!C.cleanName(body.name)) throw C.fail(400, 'Type your first name.');
        C.cleanSwap(body, C.cleanName(body.name));
        C.cleanBake({ name: body.name, cookie: body.bake.cookie });
      } catch (er) { showError(er, err); return; }
      var btn = $('button[type=submit]', f); btn.disabled = true;
      api('POST', 'api/swaps', body).then(function (r) {
        state.prefs.name = C.cleanName(body.name); savePrefs();
        state.link = null; show(r.g, 'swap'); syncMine();
        toast('Your swap is open - send the bakers’ link next.', 4500);
      }).catch(function (er) { btn.disabled = false; showError(er, err); });
    });
  }

  /* ---------------- the swap: the number, and who is baking what ---------------- */

  function sumHtml(p) {
    var g = state.g, html = '<section class="card sum" aria-label="How many to bake"><p class="k">Everyone bakes</p>';
    if (!p.ready) return html + '<p class="v none">-</p><p class="s">' + esc(C.bakeText(p)) + (isHost() ? ' Send the bakers’ link - it is under More.' : '') + '</p></section>';
    html += '<p class="v">' + p.bake + (p.bake >= 12 ? ' <small>' + esc(C.dozens(p.bake)) + '</small>' : '') + '</p>' +
      '<p class="s">' + p.take + ' for each of the other ' + plural(p.n - 1, 'baker') + (p.plate > 0 ? ', and ' + p.plate + ' for the tasting plate' : '') + '.</p>' +
      '<p class="s">' + esc(C.homeText(p)) + '</p>';
    html += p.locked ? '<p class="s lockline">' + chip('s-met', 'Locked') + ' The number is final - sized for ' + plural(p.locked, 'baker') + (p.locked !== p.n ? '; there are ' + p.n + ' now, so the shares were worked out again from the same batch' : '') + '.</p>'
      : '<p class="s lockline">' + chip('s-quiet', 'Not final') + ' It moves if bakers join or drop out, until ' + (isHost() ? 'you lock it under More.' : esc(hostName()) + ' locks it.') + '</p>';
    return html + '</section>';
  }
  function joinHtml(p) {
    var g = state.g;
    if (g.me || g.role === 'host') return '';
    if (p.locked) return '<section class="card warn mt16"><p class="mb0">The baking numbers are locked, so new bakers go through ' + esc(hostName()) + ' - ask to be added.</p></section>';
    return '<section class="card joinbox mt16"><h2>' + esc(hostName()) + ' invited you to bake</h2><p class="muted">Type your first name and claim a cookie - or join now and decide later.</p>' +
      '<form id="joinForm" novalidate><label class="field"><span>Your first name</span><input class="input" name="name" maxlength="' + C.LIMITS.name + '" value="' + esc(state.prefs.name) + '" autocomplete="given-name" required></label>' +
      '<label class="field"><span>What are you baking? (optional)</span><input class="input" name="cookie" maxlength="' + C.LIMITS.cookie + '" placeholder="Gingerbread stars" autocomplete="off"></label>' +
      '<div id="joinErr"></div><button class="btn block" type="submit">Join the swap</button></form></section>';
  }
  function wireJoin() {
    var f = $('#joinForm'); if (!f) return;
    f.addEventListener('submit', function (e) {
      e.preventDefault();
      var p;
      try { p = send({ t: 'join', name: f.name.value, cookie: f.cookie.value }); } catch (er) { showError(er, $('#joinErr')); return; }
      var btn = $('button[type=submit]', f); btn.disabled = true;
      p.then(function () {
        state.prefs.name = C.cleanName(f.name.value); savePrefs(); redraw();
        var n = pl(); toast(n.ready ? 'You’re in. Bake ' + n.bake + '.' : 'You’re in.', 4500);
      }).catch(function (er) { btn.disabled = false; showError(er, $('#joinErr')); if (er && er.status === 409) reread(); });
    });
  }
  function subLine(r) {
    var bits = [r.name + (r.bid === state.g.me ? ' (you)' : r.host ? ' (host)' : '')];
    if (r.out) bits.push('can’t make it');
    else if (r.cookie) { if (r.al.length) bits.push(C.allergenText(r.al).toLowerCase()); }
    return bits.join(' · ');
  }
  function bakerRow(r) {
    var mine = r.bid === state.g.me, can = mine || isHost();
    return '<li class="row' + (r.out ? ' given' : '') + '"><button class="who item" type="button" data-act="baker" data-id="' + r.bid + '">' +
      '<span class="grow"><span class="t' + (r.cookie ? '' : ' undecided') + '">' + esc(r.cookie || 'Still deciding') + '</span><br><span class="s">' + esc(subLine(r)) + '</span></span>' +
      (r.out ? chip('s-quiet', 'Out') : r.baked ? chip('s-met', 'Baked') : !r.cookie && can ? chip('s-acc', 'Pick one') : '') + '</button>' +
      (r.dup.length && !r.out ? '<p class="flag">' + esc(C.listOf(r.dup)) + ' ' + (r.dup.length > 1 ? 'are' : 'is') + ' baking the same thing.</p>' : '') + '</li>';
  }
  function swapHtml(p) {
    var g = state.g, me = rowOf(p, g.me), html = joinHtml(p) + sumHtml(p);
    if (me && !me.out && !me.cookie) html += '<section class="card nudge mt16"><p class="big">What are you baking?</p><p class="muted">Claim it before someone else does.</p><button class="btn" type="button" data-act="baker" data-id="' + me.bid + '">Pick my cookie</button></section>';
    else if (me && !me.out && me.cookie && !me.baked && p.ready) html += '<div class="addbar"><button class="btn ghost" type="button" data-act="baked" data-id="' + me.bid + '" data-on="1">I’ve baked my ' + p.bake + '</button></div>';
    html += '<section class="section"><div class="section-title"><h2>Who is baking what</h2></div>' +
      '<p class="small muted">' + plural(p.kinds.length, 'cookie') + ' claimed' + (p.missing.length ? ' · ' + p.missing.length + ' still deciding' : '') + ' · ' + p.nBaked + ' of ' + p.n + ' baked' + (p.out ? ' · ' + p.out + ' out' : '') + '</p>' +
      '<ul class="list">' + p.rows.map(bakerRow).join('') + '</ul>';
    if (isHost()) html += '<div class="addbar noprint"><button class="btn ghost" type="button" data-act="add">Add a baker yourself</button><button class="btn ghost" type="button" data-act="copylink">Copy the bakers’ link</button></div>';
    return html + '</section><p class="small muted mt24">' + esc(C.CAUTION) + '</p>';
  }

  /* ---------------- a baker ---------------- */

  function alPicks(cur) {
    return '<div class="field"><span id="alLbl">It contains</span><div class="picks" role="group" aria-labelledby="alLbl">' + C.ALLERGENS.map(function (a) {
      return '<button class="gbtn" type="button" data-act="toggle" data-k="' + a[0] + '" aria-pressed="' + (cur.indexOf(a[0]) >= 0) + '">' + esc(a[1]) + '</button>';
    }).join('') + '</div></div>';
  }
  function picked(root) { return $$('.gbtn[aria-pressed="true"]', root).map(function (b) { return b.dataset.k; }); }
  function bakeFields(r) {
    return '<label class="field"><span>First name</span><input class="input" name="name" maxlength="' + C.LIMITS.name + '" value="' + esc(r ? r.name : '') + '" autocomplete="off" required></label>' +
      '<label class="field"><span>The cookie</span><input class="input" name="cookie" maxlength="' + C.LIMITS.cookie + '" value="' + esc(r ? r.cookie : '') + '" placeholder="Brown butter snickerdoodles" autocomplete="off"></label>' +
      alPicks(r ? r.al : []) +
      '<label class="field"><span>A note (optional)</span><input class="input" name="note" maxlength="' + C.LIMITS.bnote + '" value="' + esc(r ? r.note : '') + '" placeholder="Chewy in the middle" autocomplete="off"></label>' +
      '<label class="field"><span>The recipe (optional - everyone gets it afterwards)</span><textarea class="input tall" name="recipe" maxlength="' + C.LIMITS.recipe + '" placeholder="Makes about 36.&#10;&#10;1 cup butter…">' + esc(r ? r.recipe : '') + '</textarea></label>';
  }
  function bakeOf(f) { return { name: f.name.value, cookie: f.cookie.value, al: picked(f), note: f.note.value, recipe: f.recipe.value }; }
  function readSheet(r) {
    sheet('<h2>' + esc(r.cookie || 'Still deciding') + '</h2><p class="muted">' + esc(r.name) + (r.out ? ' - can’t make it' : r.baked ? ' - baked' : '') + '</p>' +
      (r.al.length ? '<p>' + alChips(r.al) + '</p>' : r.cookie ? '<p class="small muted">Nothing marked as in it - that is not the same as free from. Ask ' + esc(r.name) + '.</p>' : '') +
      (r.note ? '<p>' + esc(r.note) + '</p>' : '') +
      (r.recipe ? '<h3>The recipe</h3><p class="recipe">' + esc(r.recipe) + '</p><button class="btn small ghost" type="button" data-act="copyrecipe" data-id="' + r.bid + '">Copy the recipe</button>' : r.cookie ? '<p class="small muted">No recipe added yet.</p>' : ''));
  }
  function bakerSheet(bid) {
    var p = pl(), r = rowOf(p, bid); if (!r) return;
    var mine = bid === state.g.me;
    if (!mine && !isHost()) { readSheet(r); return; }
    sheet('<h2>' + (mine ? 'Your cookie' : esc(r.name) + '’s cookie') + '</h2>' +
      (r.managed ? '<p class="small muted">You added ' + esc(r.name) + ', so you keep this row for them.</p>' : '') +
      '<form id="bForm" novalidate>' + bakeFields(r) + '<div id="formErr"></div><button class="btn block" type="submit">Save</button></form>' +
      '<div class="btn-row mt16">' + (r.out ? '' : '<button class="btn small ghost" type="button" data-act="baked" data-id="' + bid + '" data-on="' + (r.baked ? '' : '1') + '">' + (r.baked ? 'Not baked yet' : 'Mark as baked') + '</button>') +
      '<button class="btn small ghost" type="button" data-act="out" data-id="' + bid + '" data-on="' + (r.out ? '' : '1') + '">' + (r.out ? (mine ? 'I can make it after all' : 'Back in') : (mine ? 'I can’t make it' : 'Can’t make it')) + '</button></div>' +
      (isHost() && !r.host ? '<button class="btn danger block" type="button" data-act="del" data-id="' + bid + '">Take ' + esc(r.name) + ' out of the swap</button>' : ''), function (root) {
      onSubmit(root, 'bForm', function (f) { var b = bakeOf(f); b.t = 'edit'; b.bid = bid; run(b, 'Saved.'); });
    });
  }
  function addSheet() {
    sheet('<h2>Add a baker yourself</h2><p class="muted">For someone who will not open the link. You keep their row; they cannot vote from a phone.</p><form id="aForm" novalidate>' + bakeFields(null) + '<div id="formErr"></div><button class="btn block" type="submit">Add them</button></form>', function (root) {
      onSubmit(root, 'aForm', function (f) { var b = bakeOf(f); b.t = 'add'; run(b, 'Added.'); });
    });
  }

  /* ---------------- the table: on the day ---------------- */

  function tookNow() { return (state.took[state.g.id] || []).slice(); }
  function avoidHtml() {
    return '<div class="field mt16"><span id="avLbl">Hide what contains</span><div class="picks" role="group" aria-labelledby="avLbl">' + C.ALLERGENS.map(function (a) {
      return '<button class="gbtn" type="button" data-act="avoid" data-k="' + a[0] + '" aria-pressed="' + Boolean(state.avoid[a[0]]) + '">' + esc(a[1]) + '</button>';
    }).join('') + '</div></div>';
  }
  function tableRow(r, took, p) {
    var mine = r.bid === state.g.me, bad = r.al.filter(function (k) { return state.avoid[k]; }), on = took.indexOf(r.bid) >= 0;
    var sub = r.name + (mine ? ' (you) - yours, take none' : '') + (r.al.length ? ' · ' + C.allergenText(r.al).toLowerCase() : '');
    return '<li class="row' + (bad.length ? ' avoid' : '') + (on ? ' given' : '') + '"><div class="item">' +
      (mine ? '<span class="tick ghosted" aria-hidden="true"></span>' : '<button class="tick" type="button" data-act="took" data-id="' + r.bid + '" aria-pressed="' + on + '" aria-label="' + esc(r.cookie) + ': ' + (on ? 'in your tin - tap to undo' : 'tick when it is in your tin') + '">' + ROUND + '</button>') +
      '<button class="who" type="button" data-act="read" data-id="' + r.bid + '"><span class="grow"><span class="t">' + esc(r.cookie) + '</span><br><span class="s">' + esc(sub) + '</span></span>' +
      (bad.length ? chip('s-broken', 'Skip') : mine ? '' : '<span class="amt">' + p.take + '</span>') + '</button></div></li>';
  }
  function voteHtml(p) {
    var g = state.g, html = '<section class="section"><h2>The vote</h2>';
    if (g.phase === 'plan') {
      return html + '<p class="muted">Three prizes - ' + esc(C.listOf(C.CATS.map(function (c) { return c[1].toLowerCase(); }))) + '. Everyone picks from their own phone, never their own cookie, and nobody sees the count until it is revealed.</p>' +
        (isHost() ? '<div class="btn-row"><button class="btn" type="button" data-act="phase" data-to="vote">Open the voting</button></div>' : '<p class="small muted">' + esc(hostName()) + ' opens the voting on the day.</p>') + '</section>';
    }
    if (g.phase === 'done') {
      html += '<div class="fin' + (state.just ? ' just' : '') + '"><div class="bow">' + TICK + '</div><p class="k">The winners</p></div><ul class="list winners">' + C.CATS.map(function (c) {
        var w = (g.winners && g.winners[c[0]]) || [];
        return '<li><div class="item"><span class="grow"><span class="s">' + esc(c[1]) + '</span><br><span class="t">' + (w.length ? esc(C.listOf(w.map(function (x) { return x.cookie; }))) : 'No votes') + '</span>' +
          (w.length ? '<br><span class="s">' + esc(C.listOf(w.map(function (x) { return x.name; }))) + (w.length > 1 ? ' - a tie' : '') + ' · ' + plural(w[0].n, 'vote') + '</span>' : '') + '</span></div></li>';
      }).join('') + '</ul>';
      return html + (isHost() ? '<div class="btn-row mt16"><button class="btn ghost" type="button" data-act="phase" data-to="vote">Reopen the voting</button><button class="btn ghost" type="button" data-act="copywinners">Copy the winners</button></div>' : '') + '</section>';
    }
    var mine = (g.me && g.votes[g.me]) || {}, opts = p.kinds.filter(function (r) { return r.bid !== g.me; });
    if (!g.me) html += '<p class="muted">The voting is open. Join the swap to vote.</p>';
    else if (rowOf(p, g.me) && rowOf(p, g.me).managed) html += '';
    else {
      html += '<p class="muted">One pick for each prize - not your own. Tap again to take it back. Nobody sees who you chose.</p>';
      C.CATS.forEach(function (c) {
        html += '<h3 class="cat" id="cat-' + c[0] + '">' + esc(c[1]) + '</h3><div class="opts" role="group" aria-labelledby="cat-' + c[0] + '">' + opts.map(function (r) {
          return '<button type="button" data-act="vote" data-cat="' + c[0] + '" data-id="' + r.bid + '" aria-pressed="' + (mine[c[0]] === r.bid) + '">' + esc(r.cookie) + ' <span class="by">' + esc(r.name) + '</span></button>';
        }).join('') + '</div>';
      });
    }
    html += '<p class="small muted" role="status">' + plural(g.voters, 'baker') + ' ' + (g.voters === 1 ? 'has' : 'have') + ' voted so far.</p>';
    if (isHost()) html += '<div class="btn-row"><button class="btn" type="button" data-act="phase" data-to="done">Reveal the winners</button><button class="btn ghost" type="button" data-act="phase" data-to="plan">Close without revealing</button></div>';
    return html + '</section>';
  }
  function cardsHtml(p) {
    return '<div class="tcards printonly">' + p.kinds.map(function (r) {
      return '<div class="tcard"><p class="c">' + esc(r.cookie) + '</p><p class="b">baked by ' + esc(r.name) + '</p><p class="a">' + (r.al.length ? esc(C.allergenText(r.al)) : 'Ask the baker what is in it') + '</p>' + (r.note ? '<p class="n">' + esc(r.note) + '</p>' : '') + '</div>';
    }).join('') + '</div>';
  }
  function tableHtml(p) {
    if (!p.kinds.length) return '<div class="empty"><p class="big">Nothing on the table yet.</p><p>Once bakers claim their cookies, this is the list to collect from on the day.</p></div>';
    var took = tookNow().filter(function (b) { return p.kinds.some(function (r) { return r.bid === b; }); });
    var mineIn = p.kinds.some(function (r) { return r.bid === state.g.me; }), toGet = p.kinds.length - (mineIn ? 1 : 0);
    var hiding = Object.keys(state.avoid).some(function (k) { return state.avoid[k]; });
    var html = '<section class="ask"><p class="k">On the day</p><p class="say">' + (p.ready ? 'Take ' + p.take + ' of each kind' + (mineIn ? ' but your own' : '') + '.' : 'Waiting for a second baker.') + '</p>' +
      '<p class="s">' + took.length + ' of ' + toGet + ' in your tin' + (p.ready && p.plate > 0 ? ' · ' + p.plate + ' of each stay on the plate for tasting' : '') + '</p></section>' +
      avoidHtml() +
      (hiding ? '<p class="small muted">' + esc(C.CAUTION) + '</p>' : '') +
      '<ul class="list mt8">' + p.kinds.map(function (r) { return tableRow(r, took, p); }).join('') + '</ul>' +
      (p.missing.length ? '<p class="small muted mt16">' + esc(C.listOf(p.missing.map(function (r) { return r.name; }))) + ' ' + (p.missing.length > 1 ? 'are' : 'is') + ' still deciding.</p>' : '') +
      (hiding ? '' : '<p class="small muted mt16">' + esc(C.CAUTION) + '</p>');
    return html + voteHtml(p) + cardsHtml(p);
  }

  /* ---------------- the recipes ---------------- */

  function recipesHtml(p) {
    if (!p.kinds.length) return '<div class="empty"><p class="big">No recipes yet.</p><p>Each baker adds theirs with their cookie.</p></div>';
    var g = state.g;
    return '<p class="lede mt16">' + p.nRecipes + ' of ' + plural(p.kinds.length, 'recipe') + ' in. Everyone in the swap can read them here, for as long as the swap is kept.</p>' +
      '<div class="btn-row noprint"><button class="btn ghost" type="button" data-act="copyrecipes">Copy them all</button><button class="btn ghost" type="button" data-act="print">Print</button></div>' +
      '<div class="mt16">' + p.kinds.map(function (r) {
        var can = r.bid === g.me || isHost();
        return '<article class="cardline"><h3>' + esc(r.cookie) + '</h3><p class="k">' + esc(r.name) + (r.al.length ? ' · ' + esc(C.allergenText(r.al).toLowerCase()) : '') + '</p>' +
          (r.recipe ? '<p class="recipe">' + esc(r.recipe) + '</p><button class="btn small ghost noprint" type="button" data-act="copyrecipe" data-id="' + r.bid + '">Copy</button>'
            : '<p class="q muted">No recipe yet.</p>' + (can ? '<button class="btn small ghost noprint" type="button" data-act="baker" data-id="' + r.bid + '">Add the recipe</button>' : '')) + '</article>';
      }).join('') + '</div>';
  }

  /* ---------------- more ---------------- */

  function shareLink() { return state.demo ? HERE + '#try' : C.joinLink(HERE, state.g.id, state.g.share); }
  function moreHtml(p) {
    var g = state.g, host = isHost(), me = rowOf(p, g.me);
    return (host ? '<section class="section"><div class="section-title"><h2>The bakers’ link</h2></div>' +
      '<p class="muted">One link for everyone baking. Whoever opens it sees the swap, joins with a first name and claims a cookie - and can change only their own row.</p>' +
      '<div class="btn-row"><button class="btn" type="button" data-act="copylink">Copy the link</button><button class="btn ghost" type="button" data-act="sharelink">Share</button><button class="btn ghost" type="button" data-act="qr">Show a QR code</button></div>' +
      '<p class="quietline small muted">Nothing is sent to anyone - you send the link yourself. <button class="link-btn" type="button" data-act="relink">Replace the link</button></p></section>' +
      '<section class="section"><h2>The number to bake</h2>' + (p.locked
        ? '<p class="muted">Locked at ' + (p.bake) + ' each, sized for ' + plural(p.locked, 'baker') + '. New bakers cannot join from the link; you can still add someone or mark someone out, and the shares are worked out again from the same batch.</p><div class="btn-row"><button class="btn ghost" type="button" data-act="lock" data-on="">Unlock the number</button></div>'
        : '<p class="muted">' + (p.ready ? 'Right now it is ' + p.bake + ' each. ' : '') + 'Lock it once everyone is in, so nobody has to bake again when a late name appears. A few days before is about right.</p><div class="btn-row"><button class="btn ghost" type="button" data-act="lock" data-on="1"' + (p.ready ? '' : ' disabled') + '>Lock the number</button></div>') + '</section>'
      : '<section class="section"><h2>' + esc(hostName()) + '’s swap</h2><p class="muted">' + esc(hostName()) + ' is hosting and sent you the bakers’ link. You can change your own cookie, recipe and whether you can make it; ' + esc(hostName()) + ' keeps the details and the number.</p>' +
        (me ? '<div class="btn-row"><button class="btn ghost" type="button" data-act="out" data-id="' + me.bid + '" data-on="' + (me.out ? '' : '1') + '">' + (me.out ? 'I can make it after all' : 'I can’t make it') + '</button></div>' : '') + '</section>') +
      '<section class="section"><h2>On paper</h2><p class="muted">A card for each cookie to stand on the table - its name, who baked it and what is in it.</p><div class="btn-row mt8"><button class="btn ghost" type="button" data-act="printcards">Print table cards</button><button class="btn ghost" type="button" data-act="copyswap">Copy the swap as text</button></div></section>' +
      '<section class="section"><div class="section-title"><h2>Details</h2>' + (host ? '<button class="btn small ghost" type="button" data-act="details">Edit</button>' : '') + '</div><ul class="list">' +
      '<li><div class="item"><span class="grow"><span class="s">The day</span><br>' + (g.day ? esc(C.dayWords(g.day)) : 'No day set') + '</span></div></li>' +
      '<li><div class="item"><span class="grow"><span class="s">Everyone takes home</span><br>' + g.each + ' of each kind</span></div></li>' +
      '<li><div class="item"><span class="grow"><span class="s">The tasting plate</span><br>' + (g.extra ? g.extra + ' of each kind' : 'None') + '</span></div></li>' +
      '<li><div class="item"><span class="grow"><span class="s">Two bakers, the same cookie</span><br>' + (g.dupes ? 'Allowed - Dozen just points it out' : 'Not allowed - one of each') + '</span></div></li>' +
      '<li><div class="item"><span class="grow"><span class="s">Hosted by</span><br>' + esc(hostName()) + (host ? ' - on this phone' + (signedIn() ? ' and your account' : '') : '') + '</span></div></li></ul>' +
      (!host || signedIn() || state.demo ? '' : '<p class="muted">Only this phone can host it. <button class="link-btn" type="button" data-act="account">Sign in (free)</button> to open it on your other phone too.</p>') + '</section>' +
      (host ? '<section class="section"><div class="btn-row"><button class="btn danger" type="button" data-act="delete">Delete this swap</button></div></section>' : '') +
      '<section class="section"><p class="small muted">' + esc(PRIVACY) + ' ' + esc(C.CAUTION) + ' A swap nobody touches for ' + C.LIMITS.keepDays + ' days deletes itself.</p></section>';
  }
  function detailsSheet() {
    var g = state.g, locked = Boolean(g.lock);
    sheet('<h2>Details</h2><form id="dForm" novalidate><label class="field"><span>The swap’s name</span><input class="input" name="title" maxlength="' + C.LIMITS.title + '" value="' + esc(g.title) + '" autocomplete="off" required></label>' +
      '<label class="field"><span>The day</span><input class="input" name="day" type="date" value="' + esc(g.day) + '"></label>' +
      '<label class="field"><span>A note for everyone (where, when, what to bring)</span><input class="input" name="note" maxlength="' + C.LIMITS.note + '" value="' + esc(g.note) + '" placeholder="At Priya’s, 2 o’clock. Bring a tin." autocomplete="off"></label>' +
      (locked ? '<p class="small muted">The number is locked, so how many everyone takes cannot change. Unlock it first, under More.</p><input type="hidden" name="each" value="' + g.each + '"><input type="hidden" name="extra" value="' + g.extra + '">'
        : segHtml('each', eachOpts(g.each), g.each, 'Everyone takes home, of each kind') +
        '<label class="field"><span>On the tasting plate, of each kind (0 for none)</span><input class="input" name="extra" type="number" inputmode="numeric" min="0" max="' + C.LIMITS.extra + '" step="1" value="' + g.extra + '" autocomplete="off"></label>') +
      '<label class="check"><input type="checkbox" name="dupes"' + (g.dupes ? ' checked' : '') + '><span>Let two bakers bring the same cookie</span></label>' +
      '<div id="formErr"></div><button class="btn block" type="submit">Save</button></form>', function (root) {
      onSubmit(root, 'dForm', function (f) { run({ t: 'details', title: f.title.value, day: f.day.value, note: f.note.value, each: Number(f.each.value), extra: f.extra.value === '' ? 0 : Number(f.extra.value), dupes: f.dupes.checked ? 1 : 0 }, 'Saved.'); });
    });
  }
  function qrSheet() {
    if (state.demo) { toast(DEMO_OFF); return; }
    sheet('<h2>The bakers’ link</h2><p class="muted">Point a baker’s camera at it. It opens this swap and lets them join.</p>' + (QR ? '<div class="qrbox">' + QR.svg(shareLink(), 'A link to this swap') + '</div>' : ''));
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
    state.demo = { doc: D.build(), role: role || 'host' }; state.link = null; state.tick = 0; state.offline = false; state.avoid = {};
    demoView();
    state.view = 'swap';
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
    state.list.forEach(function (g) { chain = chain.then(function () { return api('POST', 'api/l/' + encodeURIComponent(g.id) + '/keep').catch(function () { /* gone, or not ours */ }); }); });
    return chain.then(function () { return api('GET', 'api/mine'); }).then(function (r) {
      var have = {}; state.list.forEach(function (g) { have[g.id] = 1; });
      (r.list || []).forEach(function (g) { if (!have[g.id]) state.list.push(g); });
      real.putList(state.list); state.list = real.getList();
      if (state.view === 'home') keepPlace(draw);
    }).catch(function () { /* the phone's own list stands */ });
  }
  var FREE_LINE = 'Dozen is free with no account, and the bakers never need one. A free account does one thing: the swaps you host open on your other phone. One account works across every app on this site.';
  function openAccount() {
    var mode = 'register';
    function draw2(root) {
      $('.body', root).innerHTML =
        '<h2>' + (mode === 'register' ? 'Create a free account' : 'Welcome back') + '</h2><p class="muted">' + esc(FREE_LINE) + '</p>' +
        '<form id="authForm"><label class="field"><span>Your email (for your account only - never shown to anyone in a swap)</span><input class="input" name="email" type="email" autocomplete="email" required></label>' +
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
    sheet('<h2>Account</h2><p class="small muted">' + esc(state.me.email) + '</p><p class="small">The swaps you host are filed on this account, so they open on your other phone when you sign in there. Nobody in a swap ever sees this address.</p>' +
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
  function refocus(sel) { var again = $(sel); if (again) try { again.focus({ preventScroll: true }); } catch (e) { /* ignore */ } }
  function tookTap(id) {
    var g = state.g, list = tookNow(), i = list.indexOf(id);
    if (i >= 0) list.splice(i, 1); else list.push(id);
    state.took[g.id] = list;
    if (!state.demo) { real.putTook(state.took); state.took = real.getTook(); state.took[g.id] = state.took[g.id] || list; }
    redraw();
    var r = rowOf(pl(), id), msg = r ? r.cookie + (i >= 0 ? ' - not in your tin yet.' : ' - in your tin.') : '';
    say(msg); refocus('.tick[data-id="' + id + '"]');
  }
  function printCards() {
    if (state.view !== 'table') { state.view = 'table'; draw(); }
    document.body.classList.add('p-cards');
    window.print();
  }
  window.addEventListener('afterprint', function () { document.body.classList.remove('p-cards'); });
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
    else if (a === 'openjoin') { var m = state.join[Number(el.dataset.n)]; if (m) enterJoin({ id: m.id, k: m.k }); }
    else if (a === 'toggle') el.setAttribute('aria-pressed', String(el.getAttribute('aria-pressed') !== 'true'));
    else if (a === 'seg') { pressIn(el); $('input[type=hidden]', el.closest('.field')).value = el.dataset.v; }
    else if (a === 'avoid') { state.avoid[el.dataset.k] = !state.avoid[el.dataset.k]; redraw(); refocus('.gbtn[data-act="avoid"][data-k="' + el.dataset.k + '"]'); }
    else if (a === 'baker') bakerSheet(id);
    else if (a === 'read') { var rr = rowOf(pl(), id); if (rr) readSheet(rr); }
    else if (a === 'add') addSheet();
    else if (a === 'took') tookTap(id);
    else if (a === 'baked') quick({ t: 'baked', bid: id, on: Boolean(el.dataset.on) }, el.dataset.on ? 'Baked - nice.' : 'Not baked yet.');
    else if (a === 'out') {
      var on = Boolean(el.dataset.on);
      if (!on || confirm(id === g.me ? 'Drop out of the swap? Everyone’s number to bake may change.' : 'Mark them as not coming? Everyone’s number to bake may change.')) quick({ t: 'out', bid: id, on: on }, '', function () { var p = pl(), msg = (on ? 'Out of the swap.' : 'Back in.') + (p.ready ? ' Everyone bakes ' + p.bake + '.' : ''); toast(msg, 4500); say(msg); });
    }
    else if (a === 'del') { if (confirm('Take them out of the swap for good?')) run({ t: 'del', bid: id }, 'Removed.'); }
    else if (a === 'vote') {
      var cat = el.dataset.cat, cur = (g.votes[g.me] || {})[cat];
      quick({ t: 'vote', cat: cat, bid: cur === id ? '' : id }, '', function () { say(cur === id ? 'Vote taken back.' : 'Voted.'); refocus('[data-act="vote"][data-cat="' + cat + '"][data-id="' + id + '"]'); });
    }
    else if (a === 'phase') {
      var to = el.dataset.to;
      if (to === 'done' && !confirm('Reveal the winners to everyone?')) return;
      quick({ t: 'phase', to: to }, to === 'vote' ? 'The voting is open.' : to === 'done' ? 'The winners are in.' : 'Voting closed.');
    }
    else if (a === 'lock') {
      var lk = Boolean(el.dataset.on);
      if (!lk || confirm('Lock the number? New bakers will not be able to join from the link.')) quick({ t: 'lock', on: lk }, '', function () { var p = pl(), msg = lk ? 'Locked: everyone bakes ' + p.bake + '.' : 'Unlocked - the number moves with the bakers again.'; toast(msg, 4500); say(msg); });
    }
    else if (a === 'details') detailsSheet();
    else if (a === 'copylink') { if (state.demo) toast(DEMO_OFF); else copy(shareLink(), 'Link copied - send it to your bakers.'); }
    else if (a === 'sharelink') { if (state.demo) toast(DEMO_OFF); else shareOut(shareLink()); }
    else if (a === 'qr') qrSheet();
    else if (a === 'relink') { if (state.demo) toast(DEMO_OFF); else if (confirm('Replace the link? The old one stops working at once - every baker will need the new one.')) quick({ t: 'relink' }, 'New link made - send it again.'); }
    else if (a === 'copyswap') copy(C.swapText(g, today()), 'Copied.');
    else if (a === 'copyrecipes') copy(C.recipesText(g), 'Every recipe copied.');
    else if (a === 'copyrecipe') { var r1 = rowOf(pl(), id); if (r1) copy(r1.cookie + ' - ' + r1.name + '\n' + (r1.al.length ? C.allergenText(r1.al) + '.\n' : '') + '\n' + r1.recipe, 'Recipe copied.'); }
    else if (a === 'copywinners') copy(C.CATS.map(function (c) { return C.winnerText(c[0], (g.winners && g.winners[c[0]]) || []); }).join('\n'), 'Copied.');
    else if (a === 'print') window.print();
    else if (a === 'printcards') printCards();
    else if (a === 'delete') {
      if (state.demo) { toast(DEMO_OFF); return; }
      if (confirm('Delete this swap for good? The bakers’ link stops working and the recipes go with it.')) api('DELETE', 'api/l/' + encodeURIComponent(g.id)).then(function () { forgetLocal(g.id); state.g = null; go('home'); toast('Deleted.'); }).catch(function (er) { showError(er); });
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
  else if (!state.list.length && state.join.length && h0 !== 'home') enterJoin({ id: state.join[0].id, k: state.join[0].k }, TABS.indexOf(h0) >= 0 ? h0 : '');
  else route();
})();
