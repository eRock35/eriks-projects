/* Seated - the page. Who sits where at the dinner: the tables, the guests,
 * the host's wishes (these two together, those two apart) and the chart.
 *
 * Every rule is SeatedCore's (seated-core.js): the page draws what the
 * server sent this phone and asks the server to change it. The example
 * ("See one half-sorted") runs the SAME rules on a made-up dinner held in
 * memory - nothing in it is sent anywhere.
 *
 * Views: home, new, and - for whoever hosts a plan - four tabs:
 *   chart   every table drawn, whoever has no seat yet, what is still
 *           wrong, and "Seat everyone"
 *   guests  everyone, the household they came with and where they sit
 *   wishes  who should sit together and who apart, and whether each is met
 *   more    the details, the guests' link, place cards, deleting it
 * and, for a guest who opened the link, one view:
 *   see     find your seat, and the chart to read
 *
 * Moving someone is two taps: the guest, then the seat. A table is an SVG;
 * seats are placed by SVG attributes, never a style attribute.
 *
 * Every URL is relative to BASE (the lab mounts the app under /seated/).
 * No inline script, no handler attribute, no style attribute: one click
 * listener reads data-act. A change needs a signal - changes are not saved
 * up for later, and the page says so.
 */
(function () {
  'use strict';

  var C = window.SeatedCore;
  var D = window.SeatedDemo;
  var S = window.SeatedStore;
  var QR = window.SeatedQR;
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  var BASE = new URL('.', document.baseURI).pathname;
  var HERE = location.origin + BASE;
  var esc = C.esc, plural = C.plural;
  var POLL_MS = 8000;
  var TABS = S.TABS;
  var OFFLINE = 'Moving someone needs a signal - changes are not saved up for later.';
  var DEMO_OFF = 'In the example that is switched off.';
  var PRIVACY = 'Seated keeps first names and seats - it never asks for an email, a phone number or an address.';
  var SECRET_WISHES = 'Guests with the link see who sits where - never your wishes, the households or the locks.';
  var TICK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4.500 12.500l5 5 10-11"/></svg>';

  var real = S.local();
  var state = {
    me: null, view: 'home', g: null, demo: null, link: null, sel: '', find: '',
    list: real.getList(), see: real.getSee(), prefs: real.getPrefs(),
    offline: false, stale: false, just: false, q: '', tick: 0,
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
  function st() { return C.state(state.g); }
  function first(name) { return String(name || '').split(' ')[0] || 'them'; }
  function remember(g) {
    if (g.role === 'host') {
      state.list = [{ id: g.id, title: g.title }].concat(state.list.filter(function (x) { return x.id !== g.id; }));
      real.putList(state.list); state.list = real.getList();
      state.prefs.cur = g.id; savePrefs();
    } else if (state.link) {
      var l = state.link;
      state.see = [{ id: l.id, k: l.k, title: g.title }].concat(state.see.filter(function (x) { return x.id !== l.id; }));
      real.putSee(state.see); state.see = real.getSee();
    }
    real.putLast(g, Date.now());
  }
  function forgetLocal(id, guest) {
    if (guest) { state.see = state.see.filter(function (x) { return x.id !== id; }); real.putSee(state.see); }
    else {
      state.list = state.list.filter(function (x) { return x.id !== id; }); real.putList(state.list);
      if (state.prefs.cur === id) { state.prefs.cur = ''; savePrefs(); }
    }
    var last = real.getLast(); if (last && last.g.id === id) real.clearLast();
  }

  /* ---------------- the plan on screen ---------------- */

  var pollTimer = null;
  function inside() { return Boolean(state.g && (state.g.role === 'host' ? TABS.indexOf(state.view) >= 0 || state.view === 'cards' : state.view === 'see')); }
  function wantPoll() { return Boolean(inside() && !state.demo && document.visibilityState === 'visible'); }
  function schedulePoll(ms) { clearTimeout(pollTimer); if (wantPoll()) pollTimer = setTimeout(poll, ms === undefined ? POLL_MS : ms); }
  function path() { var g = state.g; return (g.role === 'host' ? 'api/p/' : 'api/s/') + encodeURIComponent(g.id); }
  function keyHeader() { return state.g.role === 'guest' && state.link ? { 'X-Seated-Link': state.link.k } : null; }
  /** The page's one moment: the last wish has just been met. */
  function mark(before, g) { if (g.role === 'host' && !C.state(before).done && C.state(g).done) state.just = true; }
  function reread() {
    if (!state.g || state.demo) return Promise.resolve();
    var id = state.g.id;
    return api('GET', path() + '?since=' + encodeURIComponent(state.g.t), null, keyHeader()).then(function (r) {
      if (!state.g || state.g.id !== id) return;
      var was = state.offline; state.offline = false;
      if (r.same) { if (was) redraw(); return; }
      adopt(r.g);
      if (!$('#sheet').hidden || document.activeElement === $('#findBox')) state.stale = true; else redraw();
    }).catch(function (err) {
      if (err && err.status === 404) return gone(id);
      if (err instanceof TypeError && !state.offline) { state.offline = true; redraw(); }
    });
  }
  function poll() { if (wantPoll()) reread().then(function () { schedulePoll(); }); }
  function adopt(g) {
    state.g = g;
    if (state.sel && !C.own(g.guests, state.sel)) state.sel = '';
    if (!state.demo) remember(g);
  }
  function gone(id) {
    if (state.g && state.g.id === id) {
      forgetLocal(id, state.g.role === 'guest');
      state.g = null; state.link = null; state.sel = ''; closeSheet(true); go('home'); toast('That seating plan isn’t here any more.', 4500);
    }
  }
  function show(g, tab) {
    adopt(g);
    state.view = g.role === 'host' ? (TABS.indexOf(tab) >= 0 ? tab : 'chart') : 'see';
    if (g.role === 'host') { state.prefs.tab = state.view; savePrefs(); }
    history.replaceState(null, '', BASE + '#' + state.view);
    draw(); scrollTo(0, 0); schedulePoll();
  }
  function enter(id, tab) {
    state.demo = null; state.link = null; state.sel = '';
    return api('GET', 'api/p/' + encodeURIComponent(id)).then(function (r) { state.offline = false; show(r.g, tab); }).catch(function (err) {
      if (err && err.status === 404) { forgetLocal(id); state.view = 'home'; draw(); toast('That seating plan isn’t here any more.', 4500); return; }
      var last = real.getLast();
      if (err instanceof TypeError && last && last.g.id === id && last.g.role === 'host') { state.offline = true; show(last.g, tab); return; }
      state.view = 'home'; draw(); showError(err);
    });
  }
  /** The guests' link: the key goes in a header, and comes out of the
   *  address bar as soon as it has been read. */
  function enterSee(link) {
    state.demo = null; state.link = link; state.g = null; state.sel = ''; state.find = '';
    history.replaceState(null, '', BASE + '#see');
    return api('GET', 'api/s/' + encodeURIComponent(link.id), null, { 'X-Seated-Link': link.k }).then(function (r) { state.offline = false; show(r.g); }).catch(function (err) {
      if (err && err.status === 404) { forgetLocal(link.id, true); state.link = null; state.view = 'home'; history.replaceState(null, '', BASE + '#home'); draw(); toast('That link doesn’t open a chart any more - ask your host for a new one.', 6000); return; }
      var last = real.getLast();
      if (err instanceof TypeError && last && last.g.id === link.id && last.g.role === 'guest') { state.offline = true; show(last.g); return; }
      state.link = null; state.view = 'home'; draw(); showError(err);
    });
  }
  function demoView() { state.g = C.view(state.demo.doc, state.demo.role); }

  /** One change, through the same door the server has - or, in the
   *  example, run on the made-up dinner. Resolves once state.g is the new
   *  copy. */
  function ctx() {
    return {
      now: nowMs(), seed: 1 + dice(2147483646),
      ids: Array.from({ length: C.LIMITS.batch * 2 + 2 }, function () { return C.newId(dice, 8, 'x'); }),
      keys: [C.newId(dice, 22, '')],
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
    // by the same rule, so a slip costs no round trip. The server decides
    // (and "Seat everyone" is worked out there, once).
    if (action.t !== 'arrange') C.act(before, action, ctx());
    return api('POST', path() + '/act', { action: action }).then(function (r) { state.offline = false; adopt(r.g); mark(before, r.g); return r.g; });
  }

  /* ---------------- routing ---------------- */

  function go(view) { history.pushState(null, '', BASE + '#' + view); route(); scrollTo(0, 0); }
  function route() {
    var h = location.hash.replace(/^#/, '');
    var link = C.parseSee(h);
    if (link) { enterSee(link); return; }
    if (h === 'try') { if (!state.demo) startDemo(); else { state.view = state.g.role === 'host' ? 'chart' : 'see'; draw(); } return; }
    if (state.g && state.g.role === 'host' && (TABS.indexOf(h) >= 0 || h === 'cards')) { state.view = h; if (!state.demo && h !== 'cards') { state.prefs.tab = h; savePrefs(); } draw(); schedulePoll(); return; }
    if (state.g && state.g.role === 'guest' && h === 'see') { state.view = 'see'; draw(); schedulePoll(); return; }
    clearTimeout(pollTimer);
    if (state.g && !state.demo && state.g.role === 'host') { state.prefs.cur = ''; savePrefs(); }
    state.g = null; state.demo = null; state.link = null; state.sel = '';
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
    main.className = 'wrap' + (state.view === 'new' || state.view === 'see' ? ' narrow' : '');
    var html;
    if (state.view === 'new') html = newHtml();
    else if (inside() && g.role === 'guest') html = seeHtml();
    else if (inside()) {
      var s = st();
      html = state.view === 'cards' ? cardsHtml(s) : headHtml(s) + (state.view === 'chart' ? chartHtml(s) : state.view === 'guests' ? guestsHtml(s) : state.view === 'wishes' ? wishesHtml(s) : moreHtml(s));
    } else html = homeHtml();
    main.innerHTML = html;
    state.just = false;
    drawPick();
    if (state.view === 'new') wireNew();
    if (state.view === 'guests' && inside()) wireGuests();
    if (state.view === 'see' && inside()) wireSee();
    document.title = (g && inside() ? g.title + ' - ' : '') + 'Seated';
  }
  /** The guest in hand, said in a bar above the navigation. */
  function drawPick() {
    var bar = $('#pick'), on = Boolean(state.sel && isHost() && state.view === 'chart' && C.own(state.g.guests, state.sel));
    bar.hidden = !on;
    if (!on) { bar.innerHTML = ''; return; }
    var gu = state.g.guests[state.sel];
    bar.innerHTML = '<span class="who">' + esc(gu.name) + ' - tap a seat</span><button type="button" data-act="guest" data-id="' + state.sel + '">Details</button>' +
      (gu.tid ? '<button type="button" data-act="pickoff">No seat</button>' : '') + '<button type="button" data-act="pickx" aria-label="Put ' + esc(gu.name) + ' down">Cancel</button>';
  }
  function ribbon() {
    if (state.demo) {
      var host = state.demo.role === 'host';
      return '<div class="ribbon"><b>An example with made-up people</b> - tap anything, nothing is sent. You are ' + (host ? 'Ada, and Christmas dinner is at yours' : 'a guest who was sent the link') + '. <span class="btn-row mt8"><button class="link-btn" type="button" data-act="demoswap">See it as ' + (host ? 'a guest' : 'Ada, the host') + '</button> <button class="link-btn" type="button" data-act="new">Start your own</button></span></div>';
    }
    if (state.offline) return '<div class="ribbon" role="status">You look offline - this is the last copy this phone saw. ' + esc(OFFLINE) + '</div>';
    return '';
  }
  function chip(kind, label) { return '<span class="chip ' + kind + '">' + esc(label) + '</span>'; }
  function headHtml(s) {
    var g = state.g;
    return ribbon() + '<div class="g-head"><h1>' + esc(g.title) + '</h1><p class="sub">' + (g.when ? esc(g.when) + ' · ' : '') + plural(s.tot.guests, 'guest') + ' · ' + plural(s.tot.seats, 'seat') + ' at ' + plural(s.tables.length, 'table') + '</p></div>';
  }

  /* ---------------- a table, drawn ---------------- */

  var LOCK = 'M-3.200 -.500h6.400v4.700h-6.400zM-1.900 -.500v-1.700a1.900 1.900 0 0 1 3.800 0v1.700';
  /** opts: {ro: read only, me: a guest to pick out, bad: {gid: 1}} */
  function tableSvg(t, opts) {
    var g = state.g, L = C.layout(t.shape, t.n), sh = L.table;
    var out = '<svg viewBox="0 0 ' + L.w + ' ' + L.h + '" role="group" aria-label="' + esc(t.name) + ', ' + plural(t.n, 'seat') + '">';
    out += sh.kind === 'circle' ? '<circle class="tbl-shape" cx="' + sh.cx + '" cy="' + sh.cy + '" r="' + sh.r + '"/>' : '<rect class="tbl-shape" x="' + sh.x + '" y="' + sh.y + '" width="' + sh.w + '" height="' + sh.h + '" rx="10"/>';
    L.seats.forEach(function (p, i) {
      var gid = t.seats[i], gu = gid ? g.guests[gid] : null;
      var cls = 'seat' + (gu ? '' : ' empty') + (gid && opts.bad && opts.bad[gid] ? ' bad' : '') + (gid && gid === state.sel && !opts.ro ? ' sel' : '') + (gid && gid === opts.me ? ' me' : '');
      var label = 'Seat ' + (i + 1) + ': ' + (gu ? gu.name + (gu.lock ? ', locked' : '') + (gid && opts.bad && opts.bad[gid] ? ', a wish is broken' : '') : 'empty');
      out += '<g class="' + cls + '"' + (opts.ro ? ' role="img"' : ' role="button" tabindex="0" data-act="seat" data-tid="' + t.tid + '" data-seat="' + i + '"') + ' aria-label="' + esc(label) + '">' +
        '<circle class="hit" cx="' + p.x + '" cy="' + p.y + '" r="27"/><circle class="dot" cx="' + p.x + '" cy="' + p.y + '" r="22"/>' +
        (gu ? '<text class="ini" x="' + p.x + '" y="' + (p.y + 5) + '">' + esc(C.initials(gu.name)) + '</text><text class="nm" x="' + p.lx + '" y="' + p.ly + '" text-anchor="' + p.anchor + '">' + esc(C.short(gu.name, p.max)) + '</text>'
          : '<text class="no" x="' + p.x + '" y="' + (p.y + 4) + '">' + (i + 1) + '</text>') +
        (gu && gu.lock ? '<circle class="lk" cx="' + (p.x + 16) + '" cy="' + (p.y - 16) + '" r="8"/><path class="lk-in" d="' + LOCK + '" transform="translate(' + (p.x + 16) + ' ' + (p.y - 17) + ')"/>' : '') + '</g>';
    });
    return out + '</svg>';
  }
  function tableCard(t, opts) {
    var shape = C.shapeOf(t.shape)[1].toLowerCase();
    return '<section class="card tbl' + (opts.ro ? ' ro' : '') + '"><div class="tbl-head"><div class="grow"><h3>' + esc(t.name) + '</h3><p class="s">' + t.taken + ' of ' + t.n + ' seats taken · ' + esc(shape) + '</p></div>' +
      (opts.ro ? '' : '<button class="btn small ghost noprint" type="button" data-act="edittable" data-id="' + t.tid + '" aria-label="Change ' + esc(t.name) + '">Change</button>') + '</div>' + tableSvg(t, opts) + '</section>';
  }

  /* ---------------- home and new ---------------- */

  function homeHtml() {
    var list = state.list.length ? '<section class="section"><h2>Your seating plans</h2><ul class="list mt8">' + state.list.map(function (g) {
      return '<li><button class="item" type="button" data-act="open" data-id="' + esc(g.id) + '"><span class="grow"><span class="t">' + esc(g.title) + '</span><br><span class="s">You are the host</span></span><span class="tag" aria-hidden="true">Open</span></button></li>';
    }).join('') + '</ul></section>' : '';
    var see = state.see.length ? '<section class="section"><h2>Charts you were sent</h2><ul class="list mt8">' + state.see.map(function (m, i) {
      return '<li><button class="item" type="button" data-act="opensee" data-n="' + i + '"><span class="grow"><span class="t">' + esc(m.title) + '</span><br><span class="s">Find your seat</span></span><span class="tag" aria-hidden="true">Open</span></button></li>';
    }).join('') + '</ul></section>' : '';
    return '<section class="hero"><h1>Who sits where - sorted.</h1>' +
      '<p class="lede">A seating chart for the big dinner. Draw your tables, paste your guest list, say who should sit together and who really shouldn’t - then tap once and everyone has a seat. Send one link and each guest finds theirs.</p>' +
      '<div class="btn-row"><button class="btn" type="button" data-act="new">Start a seating plan</button><button class="btn ghost" type="button" data-act="demo">See one half-sorted</button></div></section>' + list + see +
      '<section class="section"><h2>How it works</h2><ol class="steps">' +
      '<li><span class="n">1</span><div><h3>Tables and guests</h3><p class="muted mb0">Round, long, or long with a seat at each end. Paste the guest list a household to a line - “Ada &amp; Chidi” sit together without another word.</p></div></li>' +
      '<li><span class="n">2</span><div><h3>Wishes and locks</h3><p class="muted mb0">These two together, those two apart. Put Grandma at the head and lock her there; lock the kids at their own table.</p></div></li>' +
      '<li><span class="n">3</span><div><h3>Seat everyone</h3><p class="muted mb0">One tap deals everyone in so that as few wishes as possible are broken, and says plainly which ones are. Move anyone by hand: tap them, tap a seat.</p></div></li>' +
      '</ol></section>' +
      '<section class="section"><p class="small muted">Free, with no sign-in and no app to install. ' + esc(PRIVACY) + ' ' + esc(SECRET_WISHES) + ' A plan nobody touches for ' + C.LIMITS.keepDays + ' days deletes itself.</p></section>';
  }
  function shapeOpts(cur) {
    return '<div class="field"><span id="shapeLbl">Shape</span><div class="opts" role="group" aria-labelledby="shapeLbl">' + C.SHAPES.map(function (x) {
      return '<button type="button" data-act="shape" data-s="' + x[0] + '" aria-pressed="' + (x[0] === cur) + '">' + esc(x[1]) + ' <span class="muted small">' + x[2] + ' to ' + x[3] + ' seats</span></button>';
    }).join('') + '</div><input type="hidden" name="shape" value="' + esc(cur) + '"></div>';
  }
  function planFields(g) {
    return '<label class="field"><span>What is it?</span><input class="input" name="title" maxlength="' + C.LIMITS.title + '" value="' + esc(g.title || '') + '" placeholder="Christmas dinner" autocomplete="off" required></label>' +
      '<label class="field"><span>When (optional - shown to your guests)</span><input class="input" name="when" maxlength="' + C.LIMITS.when + '" value="' + esc(g.when || '') + '" placeholder="Friday the 25th, four o’clock" autocomplete="off"></label>';
  }
  var PASTE_HINT = 'A household or a person to a line, names split by commas. “The Okafors: Ada & Chidi, Zora” makes a household of three and seats Ada beside Chidi. First names are plenty.';
  function pasteField() {
    return '<label class="field"><span>Your guest list</span><textarea class="input" name="paste" placeholder="The Okafors: Ada &amp; Chidi, Zora, Kai&#10;Grandma Rose&#10;Rob + Priya" autocomplete="off" spellcheck="false"></textarea></label><p class="small muted hint">' + esc(PASTE_HINT) + '</p><div id="pasteSay" class="small" aria-live="polite"></div>';
  }
  function newHtml() {
    return '<h1>Start a seating plan</h1><p class="lede mt8">No sign-in. This phone keeps it; your guests only ever see who sits where.</p>' +
      '<form id="newForm" class="mt24" novalidate><label class="field"><span>Your first name</span><input class="input" name="name" maxlength="' + C.LIMITS.name + '" value="' + esc(state.prefs.name) + '" autocomplete="given-name" required></label>' +
      planFields({}) + '<h2 class="mt24 mb16">Your tables</h2>' + shapeOpts('round') +
      '<div class="two"><label class="field"><span>Seats at each</span><input class="input" name="seats" type="number" inputmode="numeric" min="2" max="16" value="8" required></label>' +
      '<label class="field"><span>How many tables</span><input class="input" name="count" type="number" inputmode="numeric" min="1" max="' + C.LIMITS.tables + '" value="1" required></label></div>' +
      '<p class="small muted hint">Different tables? Start with one kind - you can add and change them after.</p>' +
      pasteField() + '<div id="formErr"></div><button class="btn block" type="submit">Start the plan</button></form>' +
      '<p class="small muted mt16">' + esc(PRIVACY) + '</p>';
  }
  /** What a pasted list would add, said as it is typed. */
  function pasteSays(form) {
    var box = $('#pasteSay', form), v = form.paste.value;
    if (!v.trim()) { box.innerHTML = ''; return null; }
    var p = C.parseGuests(v), grp = {};
    p.guests.forEach(function (x) { if (x.grp) grp[C.norm(x.grp)] = 1; });
    var n = Object.keys(grp).length;
    box.innerHTML = (p.guests.length ? '<p class="mb0">' + esc(plural(p.guests.length, 'guest') + (n ? ' in ' + plural(n, 'household') : '') + (p.pairs.length ? ', ' + plural(p.pairs.length, 'pair') + ' to sit together' : '')) + '.</p>' : '') +
      p.errors.map(function (e) { return '<p class="err">Line ' + e.line + ': ' + esc(e.why) + '</p>'; }).join('');
    return p;
  }
  function wireNew() {
    var f = $('#newForm');
    f.paste.addEventListener('input', function () { pasteSays(f); });
    f.addEventListener('submit', function (e) {
      e.preventDefault();
      var p = pasteSays(f) || { guests: [], pairs: [], errors: [] }, err = $('#formErr');
      if (p.errors.length) { showError(new Error('Fix the lines marked above, or take them out.'), err); return; }
      if (p.guests.length > C.LIMITS.batch) { showError(new Error(C.LIMITS.batch + ' guests at a time - paste the rest once the plan is open.'), err); return; }
      var count = Number(f.count.value), tables = [];
      var body = { name: f.name.value, title: f.title.value, when: f.when.value, guests: p.guests, pairs: p.pairs };
      try {
        if (!C.cleanName(body.name)) throw C.fail(400, 'Type your first name, so your guests know whose table it is.');
        C.cleanPlan(body);
        var t = C.cleanTable({ shape: f.shape.value, seats: Number(f.seats.value), name: '' });
        if (!Number.isInteger(count) || count < 1 || count > C.LIMITS.tables) throw C.fail(400, 'One to ' + C.LIMITS.tables + ' tables.');
        for (var i = 0; i < count; i++) tables.push({ name: '', shape: t.shape, seats: t.seats });
      } catch (er) { showError(er, err); return; }
      body.tables = tables;
      var btn = $('button[type=submit]', f); btn.disabled = true;
      api('POST', 'api/plans', body).then(function (r) {
        state.prefs.name = C.cleanName(body.name); savePrefs();
        state.link = null; show(r.g, 'chart'); syncMine();
        toast(p.guests.length ? 'Your plan is open - tap “Seat everyone”.' : 'Your plan is open.');
      }).catch(function (er) { btn.disabled = false; showError(er, err); });
    });
  }

  /* ---------------- the chart ---------------- */

  function statusHtml(s) {
    if (!s.tot.guests) return '<div class="empty"><p class="big">Nobody is coming yet.</p><p>Add your guests, then tap “Seat everyone”.</p><button class="btn" type="button" data-act="addguests">Add guests</button></div>';
    var html = '';
    if (s.done) {
      html += '<div class="fin' + (state.just ? ' just' : '') + '"><div class="bow">' + TICK + '</div><p class="k">Everyone has a seat</p><p class="how">' +
        (s.tot.wishes ? (s.tot.wishes === 1 ? 'Your one wish is met.' : 'All ' + s.tot.wishes + ' wishes are met.') : 'No wishes to keep - add one under Wishes.') + ' Send your guests the chart from More.</p></div>';
    } else if (s.issues.length) {
      html += '<div class="issues" role="status"><h2>' + (s.tot.broken ? plural(s.tot.broken, 'wish', 'wishes') + ' broken' : 'Not enough seats') + '</h2><ul>' + s.issues.map(function (i) { return '<li>' + esc(i.text) + '</li>'; }).join('') + '</ul></div>';
    }
    if (s.notes.length) html += '<p class="notes">' + s.notes.map(esc).join(' ') + ' Lock anyone you put apart on purpose and this note goes.</p>';
    return html;
  }
  function chartHtml(s) {
    var html = statusHtml(s);
    if (s.tot.guests) {
      html += '<div class="addbar noprint"><button class="btn" type="button" data-act="arrange">' + (s.tot.seated ? 'Seat everyone again' : 'Seat everyone') + '</button>' +
        (s.done || !s.tot.seated ? '' : '<span class="small muted quietline">' + (s.tot.locked ? plural(s.tot.locked, 'locked guest') + ' will stay put.' : 'Lock anyone who must stay put first.') + '</span>') + '</div>';
    }
    if (s.unseated.length) {
      html += '<section class="section noprint"><h2>No seat yet <span class="tag num">' + s.unseated.length + '</span></h2><p class="small muted mb0">Tap someone, then tap a seat.</p><div class="tray">' + s.unseated.map(function (gid) {
        return '<button class="gbtn" type="button" data-act="pick" data-id="' + gid + '" aria-pressed="' + (gid === state.sel) + '">' + esc(state.g.guests[gid].name) + '</button>';
      }).join('') + '</div></section>';
    }
    html += s.tables.length ? '<div class="tables">' + s.tables.map(function (t) { return tableCard(t, { bad: s.bad }); }).join('') + '</div>' : '<div class="empty"><p class="big">No tables yet.</p></div>';
    html += '<div class="addbar noprint"><button class="btn ghost" type="button" data-act="addtable">Add a table</button>' + (s.tot.guests ? '<button class="btn ghost" type="button" data-act="addguests">Add guests</button>' : '') + '</div>';
    if (s.tot.seated) html += '<p class="small muted mt16 noprint">To move someone, tap them and then tap a seat - two people swap. A padlock marks whoever is locked in place.</p>';
    return html;
  }
  function seatTap(tid, seat) {
    var s = st(), t = s.tables.filter(function (x) { return x.tid === tid; })[0]; if (!t) return;
    var there = t.seats[seat];
    if (!state.sel) {
      if (there) { state.sel = there; redraw(); say(state.g.guests[there].name + ' picked up. Tap a seat.'); }
      else whoSheet(t, seat);
      return;
    }
    if (there === state.sel) { state.sel = ''; redraw(); return; }
    var gid = state.sel, name = state.g.guests[gid].name;
    state.sel = '';
    quick({ t: 'seat', gid: gid, tid: tid, seat: seat }, '', function () { say(name + ' is at ' + t.name + ', seat ' + (seat + 1) + '.'); focusSeat(tid, seat); });
  }
  function focusSeat(tid, seat) { var el = $('.seat[data-tid="' + tid + '"][data-seat="' + seat + '"]'); if (el && el.focus) try { el.focus({ preventScroll: true }); } catch (e) { /* ignore */ } }
  /** An empty seat tapped with nobody in hand: who sits here? */
  function whoSheet(t, seat) {
    var s = st();
    if (!s.unseated.length) { toast(s.tot.guests ? 'Tap a guest first, then this seat.' : 'Add your guests first.'); return; }
    sheet('<h2>Who sits here?</h2><p class="muted">' + esc(t.name) + ', seat ' + (seat + 1) + '.</p><ul class="list">' + s.unseated.map(function (gid) {
      return '<li><button class="item" type="button" data-act="seathere" data-id="' + gid + '" data-tid="' + t.tid + '" data-seat="' + seat + '"><span class="av" aria-hidden="true">' + esc(C.initials(state.g.guests[gid].name)) + '</span><span class="grow t">' + esc(state.g.guests[gid].name) + '</span></button></li>';
    }).join('') + '</ul><div id="formErr"></div>');
  }

  /* ---------------- guests ---------------- */

  function whereLine(s, gid) {
    var at = s.where[gid];
    if (!at) return 'No seat yet';
    var t = s.tables.filter(function (x) { return x.tid === at.tid; })[0];
    return t.name + ', seat ' + (at.seat + 1);
  }
  function guestsHtml(s) {
    var g = state.g;
    if (!s.tot.guests) return '<div class="empty"><p class="big">Nobody is coming yet.</p><p>Paste your guest list - a household or a person to a line.</p><button class="btn" type="button" data-act="addguests">Add guests</button></div>';
    return '<dl class="figs"><div><dt>Guests</dt><dd>' + s.tot.guests + '</dd></div><div><dt>Seated</dt><dd>' + s.tot.seated + '</dd></div><div><dt>Seats</dt><dd>' + s.tot.seats + '</dd></div></dl>' +
      '<div class="addbar"><button class="btn" type="button" data-act="addguests">Add guests</button></div>' +
      (s.tot.guests > 8 ? '<label class="field mt16"><span>Find a guest</span><input class="input" id="gq" type="search" value="' + esc(state.q) + '" autocomplete="off"></label>' : '') +
      '<ul class="list mt8" id="glist">' + s.guests.map(function (gid) {
        var gu = g.guests[gid];
        return '<li data-n="' + esc(C.norm(gu.name + ' ' + (gu.grp || ''))) + '"><button class="item" type="button" data-act="guest" data-id="' + gid + '"><span class="av" aria-hidden="true">' + esc(C.initials(gu.name)) + '</span><span class="grow"><span class="t">' + esc(gu.name) + '</span><br><span class="s">' + (gu.grp ? esc(gu.grp) + ' · ' : '') + esc(whereLine(s, gid)) + '</span></span>' +
          (s.bad[gid] ? chip('s-broken', 'Wish broken') : gu.lock ? chip('s-quiet', 'Locked') : !s.where[gid] ? chip('s-wait', 'No seat') : '') + '</button></li>';
      }).join('') + '</ul>';
  }
  function applyGuestFilter() {
    var q = C.norm(state.q);
    $$('#glist > li').forEach(function (li) { li.hidden = Boolean(q) && li.dataset.n.indexOf(q) < 0; });
  }
  function wireGuests() {
    var q = $('#gq'); if (!q) return;
    q.addEventListener('input', function () { state.q = q.value; applyGuestFilter(); });
    applyGuestFilter();
  }
  function wishWords(r, gid) {
    var other = C.nameOf(state.g, r.a === gid ? r.b : r.a);
    return (r.t === 'with' ? 'Together with ' : 'Apart from ') + other;
  }
  function wishChip(r) { return r.s === 'met' ? chip('s-met', 'Met') : r.s === 'broken' ? chip('s-broken', 'Broken') : chip('s-wait', 'Waiting'); }
  function guestSheet(gid) {
    var s = st(), gu = state.g.guests[gid]; if (!gu) return;
    var at = s.where[gid], mine = s.rules.filter(function (r) { return r.a === gid || r.b === gid; });
    sheet('<h2>' + esc(gu.name) + '</h2><p class="muted">' + esc(C.aroundText(state.g, gid)) + '</p>' +
      '<div class="btn-row"><button class="btn small" type="button" data-act="move" data-id="' + gid + '">' + (at ? 'Move' : 'Give a seat') + '</button>' +
      (at ? '<button class="btn small ghost" type="button" data-act="lock" data-id="' + gid + '" data-on="' + (gu.lock ? '' : '1') + '">' + (gu.lock ? 'Unlock' : 'Lock in this seat') + '</button><button class="btn small ghost" type="button" data-act="unseat" data-id="' + gid + '">Take the seat away</button>' : '') + '</div>' +
      (at && !gu.lock ? '<p class="small muted mt8">Locked, ' + esc(first(gu.name)) + ' stays put when you tap “Seat everyone”.</p>' : '') +
      '<h3>Wishes</h3>' + (mine.length ? '<ul class="list">' + mine.map(function (r) {
        return '<li><div class="item"><span class="grow">' + esc(wishWords(r, gid)) + '</span>' + wishChip(r) + '<button class="btn small ghost" type="button" data-act="delrule" data-id="' + r.rid + '" aria-label="Remove: ' + esc(wishWords(r, gid)) + '">Remove</button></div></li>';
      }).join('') + '</ul>' : '<p class="muted small">None yet.</p>') +
      '<button class="btn small ghost" type="button" data-act="addrule" data-id="' + gid + '">Add a wish for ' + esc(first(gu.name)) + '</button>' +
      '<h3>Name and household</h3><form id="gForm" novalidate><label class="field"><span>Name</span><input class="input" name="name" maxlength="' + C.LIMITS.guest + '" value="' + esc(gu.name) + '" autocomplete="off" required></label>' +
      '<label class="field"><span>Household (optional - kept at one table)</span><input class="input" name="grp" maxlength="' + C.LIMITS.grp + '" value="' + esc(gu.grp || '') + '" placeholder="The Okafors" autocomplete="off"></label>' +
      '<div id="formErr"></div><button class="btn block" type="submit">Save</button></form>' +
      '<button class="btn danger block" type="button" data-act="delguest" data-id="' + gid + '">Take ' + esc(first(gu.name)) + ' off the list</button>', function (root) {
      onSubmit(root, 'gForm', function (f) { run({ t: 'editguest', gid: gid, name: f.name.value, grp: f.grp.value }, 'Saved.'); });
    });
  }
  function addGuestsSheet() {
    sheet('<h2>Add guests</h2><form id="agForm" novalidate>' + pasteField() + '<div id="formErr"></div><button class="btn block" type="submit">Add them</button></form><p class="small muted mt16">' + esc(PRIVACY) + '</p>', function (root) {
      var f = onSubmit(root, 'agForm', function (form) {
        var p = pasteSays(form) || { guests: [], pairs: [], errors: [] };
        if (p.errors.length) { showError(new Error('Fix the lines marked above, or take them out.'), $('#formErr')); return; }
        if (!p.guests.length) { showError(new Error('Type at least one name.'), $('#formErr')); return; }
        run({ t: 'addguests', guests: p.guests, pairs: p.pairs }, plural(p.guests.length, 'guest') + ' added.');
      });
      f.paste.addEventListener('input', function () { pasteSays(f); });
      setTimeout(function () { try { f.paste.focus(); } catch (e) { /* ignore */ } }, 60);
    });
  }

  /* ---------------- wishes ---------------- */

  function wishesHtml(s) {
    var g = state.g;
    var html = '<p class="lede mt16">Who should sit together, and who apart. “Together” is side by side or straight across; “apart” is anything but.</p>' +
      '<div class="addbar"><button class="btn" type="button" data-act="addrule"' + (s.tot.guests < 2 ? ' disabled' : '') + '>Add a wish</button></div>';
    html += s.rules.length ? '<ul class="list mt16">' + s.rules.map(function (r) {
      var words = C.nameOf(g, r.a) + ' and ' + C.nameOf(g, r.b);
      return '<li><div class="item"><span class="grow"><span class="t">' + esc(words) + '</span><br><span class="s">' + (r.t === 'with' ? 'Together' : 'Apart') + (r.why ? ' - ' + esc(r.why) : '') + '</span></span>' + wishChip(r) +
        '<button class="btn small ghost" type="button" data-act="delrule" data-id="' + r.rid + '" aria-label="Remove the wish for ' + esc(words) + '">Remove</button></div></li>';
    }).join('') + '</ul>' : '<div class="empty"><p class="big">No wishes yet.</p><p>The newlyweds together, the two uncles apart - add as many as you like. A pair typed “Ada &amp; Chidi” in your guest list is here already.</p></div>';
    if (s.groups.length) {
      html += '<section class="section"><h2>Households</h2><p class="small muted">Kept at one table where it can be - a preference, not a wish. Change someone’s under Guests.</p><ul class="list">' + s.groups.map(function (gr) {
        return '<li><div class="item"><span class="grow"><span class="t">' + esc(gr.grp) + '</span><br><span class="s">' + esc(C.listOf(gr.gids.map(function (id) { return C.nameOf(g, id); }), 5)) + '</span></span>' + (gr.split ? chip('s-wait', 'Split') : '') + '</div></li>';
      }).join('') + '</ul></section>';
    }
    return html + '<p class="small muted mt24">' + esc(SECRET_WISHES) + '</p>';
  }
  function guestOptions(s, cur) {
    return '<option value="">Pick someone</option>' + s.guests.map(function (gid) { return '<option value="' + gid + '"' + (gid === cur ? ' selected' : '') + '>' + esc(state.g.guests[gid].name) + '</option>'; }).join('');
  }
  function ruleSheet(gid) {
    var s = st();
    sheet('<h2>Add a wish</h2><form id="rForm" novalidate><div class="field"><span id="wLbl">These two should sit</span><div class="seg" role="group" aria-labelledby="wLbl">' + C.WISHES.map(function (w, i) {
      return '<button type="button" data-act="wish" data-w="' + w[0] + '" aria-pressed="' + (i === 0) + '">' + esc(w[1]) + '</button>';
    }).join('') + '</div><input type="hidden" name="w" value="with"></div>' +
      '<label class="field"><span>This guest</span><select class="input" name="a" required>' + guestOptions(s, gid || '') + '</select></label>' +
      '<label class="field"><span>And this one</span><select class="input" name="b" required>' + guestOptions(s, '') + '</select></label>' +
      '<p class="small muted">' + esc(SECRET_WISHES) + '</p><div id="formErr"></div><button class="btn block" type="submit">Add the wish</button></form>', function (root) {
      onSubmit(root, 'rForm', function (f) {
        if (!f.a.value || !f.b.value) { showError(new Error('Pick two people.'), $('#formErr')); return; }
        run({ t: 'addrule', w: f.w.value, a: f.a.value, b: f.b.value }, 'Wish added.');
      });
    });
  }

  /* ---------------- tables ---------------- */

  function tableSheet(tid) {
    var t = tid ? state.g.tables[tid] : null;
    if (tid && !t) return;
    sheet('<h2>' + (t ? 'Change this table' : 'Add a table') + '</h2><form id="tForm" novalidate><label class="field"><span>Its name (optional)</span><input class="input" name="name" maxlength="' + C.LIMITS.tname + '" value="' + esc(t ? t.name : '') + '" placeholder="Kids’ table" autocomplete="off"></label>' +
      shapeOpts(t ? t.shape : 'round') +
      '<label class="field"><span>Seats</span><input class="input" name="seats" type="number" inputmode="numeric" min="2" max="16" value="' + (t ? t.seats : 8) + '" required></label>' +
      (t ? '<p class="small muted">Fewer seats, and whoever sat in the ones that go has no seat again.</p>' : '') +
      '<div id="formErr"></div><button class="btn block" type="submit">' + (t ? 'Save' : 'Add the table') + '</button></form>' +
      (t ? '<button class="btn danger block" type="button" data-act="deltable" data-id="' + tid + '">Remove this table</button>' : ''), function (root) {
      onSubmit(root, 'tForm', function (f) {
        var a = { t: t ? 'edittable' : 'addtable', name: f.name.value, shape: f.shape.value, seats: Number(f.seats.value) };
        if (t) a.tid = tid;
        run(a, t ? 'Saved.' : 'Table added.');
      });
    });
  }

  /* ---------------- more ---------------- */

  function shareLink() { return state.demo ? HERE + '#try' : C.seeLink(HERE, state.g.id, state.g.share); }
  function moreHtml(s) {
    var g = state.g;
    return '<section class="section"><div class="section-title"><h2>Send your guests the chart</h2></div>' +
      '<p class="muted">One link for everyone. Each guest types their name and sees their table and who is beside them. ' + esc(SECRET_WISHES) + '</p>' +
      '<div class="btn-row"><button class="btn" type="button" data-act="copylink">Copy the link</button><button class="btn ghost" type="button" data-act="sharelink">Share</button><button class="btn ghost" type="button" data-act="qr">Show a QR code</button></div>' +
      '<p class="quietline small muted">Nothing is sent to anyone - you send the link yourself. <button class="link-btn" type="button" data-act="relink">Replace the link</button></p></section>' +
      '<section class="section"><h2>On paper</h2><div class="btn-row mt8"><button class="btn ghost" type="button" data-act="cards">Place cards</button><button class="btn ghost" type="button" data-act="print">Print the chart</button><button class="btn ghost" type="button" data-act="copychart">Copy as text</button></div></section>' +
      '<section class="section"><div class="section-title"><h2>Details</h2><button class="btn small ghost" type="button" data-act="details">Edit</button></div><ul class="list">' +
      '<li><div class="item"><span class="grow"><span class="s">What</span><br>' + esc(g.title) + (g.when ? ' - ' + esc(g.when) : '') + '</span></div></li>' +
      '<li><div class="item"><span class="grow"><span class="s">Hosted by</span><br>' + esc(g.host.name) + ' - on this phone' + (signedIn() ? ' and your account' : '') + '</span></div></li></ul>' +
      (signedIn() || state.demo ? '' : '<p class="muted">Only this phone can change it. <button class="link-btn" type="button" data-act="account">Sign in (free)</button> to open it on your other phone too.</p>') + '</section>' +
      '<section class="section"><h2>Start again</h2><p class="muted">' + (s.tot.seated ? 'Stand everyone up - whoever is locked keeps their seat.' : 'Nobody is seated.') + '</p><div class="btn-row"><button class="btn ghost" type="button" data-act="clear"' + (s.tot.seated > s.tot.locked ? '' : ' disabled') + '>Clear the seats</button><button class="btn danger" type="button" data-act="delete">Delete this plan</button></div></section>' +
      '<section class="section"><p class="small muted">' + esc(PRIVACY) + ' A plan nobody touches for ' + C.LIMITS.keepDays + ' days deletes itself.</p></section>';
  }
  function detailsSheet() {
    sheet('<h2>Details</h2><form id="dForm" novalidate>' + planFields(state.g) + '<div id="formErr"></div><button class="btn block" type="submit">Save</button></form>', function (root) {
      onSubmit(root, 'dForm', function (f) { run({ t: 'details', title: f.title.value, when: f.when.value }, 'Saved.'); });
    });
  }
  function qrSheet() {
    if (state.demo) { toast(DEMO_OFF); return; }
    sheet('<h2>The guests’ link</h2><p class="muted">Point a phone’s camera at it - on the fridge, or by the door. It opens the chart to read and nothing else.</p>' + (QR ? '<div class="qrbox">' + QR.svg(shareLink(), 'A link to the seating chart') + '</div>' : ''));
  }
  /** Place cards: a name and a table each, to print and cut. */
  function cardsHtml(s) {
    var g = state.g, seated = s.guests.filter(function (id) { return s.where[id]; });
    return '<div class="noprint"><button class="link-btn" type="button" data-act="tab" data-tab="more">Back</button><h1>Place cards</h1><p class="lede mt8">One for everyone with a seat. Print, cut along the lines, fold.</p><div class="btn-row"><button class="btn" type="button" data-act="print"' + (seated.length ? '' : ' disabled') + '>Print</button></div></div>' +
      (seated.length ? '<div class="cards">' + seated.map(function (id) {
        var t = s.tables.filter(function (x) { return x.tid === s.where[id].tid; })[0];
        return '<div class="pcard"><p class="n">' + esc(g.guests[id].name) + '</p><p class="t">' + esc(t.name) + '</p></div>';
      }).join('') + '</div>' : '<div class="empty"><p class="big">Nobody has a seat yet.</p></div>');
  }

  /* ---------------- a guest's view: find your seat ---------------- */

  function foundHtml(s) {
    var g = state.g, q = C.norm(state.find);
    if (!q) return { html: '', me: '' };
    var hits = s.guests.filter(function (id) { return C.norm(g.guests[id].name).indexOf(q) >= 0; });
    var exact = hits.filter(function (id) { return C.norm(g.guests[id].name) === q; });
    if (exact.length === 1) hits = exact;
    if (!hits.length) return { html: '<p class="muted mt8">Nobody by that name on the list - try a shorter spelling, or ask ' + esc(g.host.name) + '.</p>', me: '' };
    return {
      me: hits.length === 1 ? hits[0] : '',
      html: hits.slice(0, 4).map(function (id) {
        var a = C.around(g, id);
        return '<div class="found"><p class="k">' + esc(g.guests[id].name) + '</p><p class="v">' + esc(a ? a.table + (a.head ? ', at the head' : '') : 'No seat yet') + '</p><p class="s">' +
          esc(a ? (a.beside.length ? 'Next to ' + C.listOf(a.beside) + '. ' : '') + (a.across.length ? 'Across from ' + C.listOf(a.across) + '.' : '') : g.host.name + ' is still working on it - look again later.') + '</p></div>';
      }).join('') + (hits.length > 4 ? '<p class="small muted mt8">And ' + (hits.length - 4) + ' more - type a little more of the name.</p>' : ''),
    };
  }
  function seeTables(s, me) { return s.tables.map(function (t) { return tableCard(t, { ro: true, me: me }); }).join(''); }
  function seeHtml() {
    var g = state.g, s = st(), f = foundHtml(s);
    return ribbon() + '<div class="g-head"><h1>' + esc(g.title) + '</h1><p class="sub">' + (g.when ? esc(g.when) + ' · ' : '') + 'Hosted by ' + esc(g.host.name) + '</p></div>' +
      (s.tot.seated ? '<label class="field mt24"><span>Find your seat - type your name</span><input class="input" id="findBox" type="search" value="' + esc(state.find) + '" autocomplete="off" autocapitalize="words"></label><div id="found" aria-live="polite">' + f.html + '</div>' +
        '<section class="section"><h2>The whole chart</h2><div class="tables" id="seeTables">' + seeTables(s, f.me) + '</div></section>'
        : '<div class="empty"><p class="big">Nobody has a seat yet.</p><p>' + esc(g.host.name) + ' is still working on it - this page updates by itself.</p></div>') +
      (s.unseated.length && s.tot.seated ? '<p class="small muted mt16">No seat yet: ' + esc(C.listOf(s.unseated.map(function (id) { return g.guests[id].name; }), 8)) + '.</p>' : '') +
      '<p class="small muted mt24">This page shows who sits where and nothing else. It keeps itself up to date while it is open.</p>';
  }
  function wireSee() {
    var box = $('#findBox'); if (!box) return;
    box.addEventListener('input', function () {
      state.find = box.value;
      var s = st(), f = foundHtml(s);
      $('#found').innerHTML = f.html; $('#seeTables').innerHTML = seeTables(s, f.me);
    });
    box.addEventListener('blur', function () { if (state.stale) { state.stale = false; redraw(); } });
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
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') { if (!$('#sheet').hidden) closeSheet(); else if (state.sel) { state.sel = ''; redraw(); } return; }
    // A seat is an SVG group with role="button": Enter and Space press it.
    if ((e.key === 'Enter' || e.key === ' ') && e.target && e.target.closest) {
      var seat = e.target.closest('.seat[data-act]');
      if (seat) { e.preventDefault(); seatTap(seat.dataset.tid, Number(seat.dataset.seat)); }
    }
  });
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
    p.then(function () { redraw(); if (then) then(); if (okMsg) { toast(okMsg); say(okMsg); } }).catch(function (err) { redraw(); showError(err); });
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
    state.demo = { doc: D.build(), role: role || 'host' }; state.link = null; state.tick = 0; state.sel = ''; state.find = '';
    state.offline = false; state.q = '';
    demoView();
    state.view = state.g.role === 'host' ? 'chart' : 'see';
    history.replaceState(null, '', BASE + '#try');
    draw(); scrollTo(0, 0);
  }
  /** The same example from the other side - what was tapped so far stays. */
  function swapDemo() {
    state.demo.role = state.demo.role === 'host' ? 'guest' : 'host'; state.sel = '';
    closeSheet(true); demoView(); state.view = state.g.role === 'host' ? 'chart' : 'see'; draw(); scrollTo(0, 0);
  }

  /* ---------------- the account (only for the host's second phone) ---------------- */

  function loadMe() {
    return api('GET', 'api/me').then(function (me) { state.me = me; drawTop(); return me; })
      .catch(function () { state.me = { signedIn: false }; drawTop(); return state.me; });
  }
  function drawTop() { $('#acct').textContent = signedIn() ? 'Account' : 'Sign in'; }
  /** Signed in: keep the plans this phone hosts on the account, and bring
   *  the account's to this phone. */
  function syncMine() {
    if (!signedIn() || !state.me.keep) return Promise.resolve();
    var chain = Promise.resolve();
    state.list.forEach(function (g) { chain = chain.then(function () { return api('POST', 'api/p/' + encodeURIComponent(g.id) + '/keep').catch(function () { /* gone, or not ours */ }); }); });
    return chain.then(function () { return api('GET', 'api/mine'); }).then(function (r) {
      var have = {}; state.list.forEach(function (g) { have[g.id] = 1; });
      (r.list || []).forEach(function (g) { if (!have[g.id]) state.list.push(g); });
      real.putList(state.list); state.list = real.getList();
      if (state.view === 'home') keepPlace(draw);
    }).catch(function () { /* the phone's own list stands */ });
  }
  var FREE_LINE = 'Seated is free with no account, and your guests never need one. A free account does one thing: the plans you host open on your other phone. One account works across every app on this site.';
  function openAccount() {
    var mode = 'register';
    function draw2(root) {
      $('.body', root).innerHTML =
        '<h2>' + (mode === 'register' ? 'Create a free account' : 'Welcome back') + '</h2><p class="muted">' + esc(FREE_LINE) + '</p>' +
        '<form id="authForm"><label class="field"><span>Your email (for your account only - never shown to your guests)</span><input class="input" name="email" type="email" autocomplete="email" required></label>' +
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
    sheet('<h2>Account</h2><p class="small muted">' + esc(state.me.email) + '</p><p class="small">The plans you host are filed on this account, so they open on your other phone when you sign in there. No guest ever sees this address.</p>' +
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
    else if (a === 'opensee') { var m = state.see[Number(el.dataset.n)]; if (m) enterSee({ id: m.id, k: m.k }); }
    else if (a === 'shape') { pressIn(el); el.closest('form').shape.value = el.dataset.s; }
    else if (a === 'wish') { pressIn(el); el.closest('form').w.value = el.dataset.w; }
    else if (a === 'seat') seatTap(el.dataset.tid, Number(el.dataset.seat));
    else if (a === 'seathere') run({ t: 'seat', gid: id, tid: el.dataset.tid, seat: Number(el.dataset.seat) }, '');
    else if (a === 'pick') { state.sel = state.sel === id ? '' : id; redraw(); if (state.sel) say(g.guests[id].name + ' picked up. Tap a seat.'); }
    else if (a === 'pickx') { state.sel = ''; redraw(); }
    else if (a === 'pickoff') { var who = state.sel; state.sel = ''; quick({ t: 'unseat', gid: who }, 'Seat taken away.'); }
    else if (a === 'move') { state.sel = id; closeSheet(true); if (state.view !== 'chart') { if (state.demo) { state.view = 'chart'; draw(); } else go('chart'); } else redraw(); toast('Now tap a seat for ' + first(g.guests[id].name) + '.'); }
    else if (a === 'arrange') {
      el.disabled = true; state.sel = '';
      quick({ t: 'arrange' }, '', function () { var s = st(); var msg = s.done ? 'Everyone has a seat.' : s.tot.broken ? plural(s.tot.broken, 'wish', 'wishes') + ' could not be met - see the top.' : 'Seated who fits.'; toast(msg); say(msg); });
    }
    else if (a === 'clear') { if (confirm('Stand everyone up? Whoever is locked keeps their seat.')) quick({ t: 'clear' }, 'Seats cleared.'); }
    else if (a === 'guest') guestSheet(id);
    else if (a === 'addguests') addGuestsSheet();
    else if (a === 'lock') run({ t: 'lock', gid: id, on: Boolean(el.dataset.on) }, el.dataset.on ? 'Locked in place.' : 'Unlocked.');
    else if (a === 'unseat') run({ t: 'unseat', gid: id }, 'Seat taken away.');
    else if (a === 'delguest') { if (confirm('Take them off the list? Their wishes go too.')) run({ t: 'delguest', gid: id }, 'Removed.'); }
    else if (a === 'addrule') ruleSheet(id || '');
    else if (a === 'delrule') { if (confirm('Remove this wish?')) run({ t: 'delrule', rid: id }, 'Wish removed.'); }
    else if (a === 'addtable') tableSheet('');
    else if (a === 'edittable') tableSheet(id);
    else if (a === 'deltable') { if (confirm('Remove this table? Whoever sat at it has no seat again.')) run({ t: 'deltable', tid: id }, 'Table removed.'); }
    else if (a === 'details') detailsSheet();
    else if (a === 'copylink') { if (state.demo) toast(DEMO_OFF); else copy(shareLink(), 'Link copied - send it to your guests.'); }
    else if (a === 'sharelink') { if (state.demo) toast(DEMO_OFF); else shareOut(shareLink()); }
    else if (a === 'qr') qrSheet();
    else if (a === 'relink') { if (state.demo) toast(DEMO_OFF); else if (confirm('Replace the link? The old one stops working at once.')) quick({ t: 'relink' }, 'New link made - send it again.'); }
    else if (a === 'copychart') copy(C.chartText(g), 'Chart copied.');
    else if (a === 'cards') { if (state.demo) { state.view = 'cards'; draw(); scrollTo(0, 0); } else go('cards'); }
    else if (a === 'print') { if (state.view === 'more') { state.view = 'chart'; draw(); } window.print(); }
    else if (a === 'delete') {
      if (state.demo) { toast(DEMO_OFF); return; }
      if (confirm('Delete this plan for good? The guests’ link stops working.')) api('DELETE', 'api/p/' + encodeURIComponent(g.id)).then(function () { forgetLocal(g.id); state.g = null; go('home'); toast('Deleted.'); }).catch(function (er) { showError(er); });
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
  if (C.parseSee(h0) || h0 === 'try' || h0 === 'new') route();
  else if (h0 === 'see' && state.see.length) enterSee({ id: state.see[0].id, k: state.see[0].k });
  else if (state.prefs.cur && h0 !== 'home') enter(state.prefs.cur, TABS.indexOf(h0) >= 0 ? h0 : state.prefs.tab);
  else route();
})();
