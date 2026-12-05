/* Envelope - the page. The year-end thank-yous: everyone who helps a
 * household all year, what each is getting, what to ask the bank for and
 * who has been thanked.
 *
 * Every rule is EnvelopeCore's (envelope-core.js): the page draws what the
 * server sent this phone and asks the server to change it. The example
 * ("See one half-done") runs the SAME rules on a made-up household held in
 * memory - nothing in it is sent anywhere.
 *
 * Views: home, new, and inside a list four tabs:
 *   list   everyone, the amounts, what it comes to against the budget,
 *          "Trim to fit", and a tick as each one is handed over
 *   bank   exactly which notes to ask for, envelope by envelope; what to
 *          buy; what to send
 *   cards  a line to write in each card
 *   more   the household's link, printing, the details, next year
 *
 * Every URL is relative to BASE (the lab mounts the app under /envelope/).
 * No inline script, no handler attribute, no style attribute: one click
 * listener reads data-act. A change needs a signal - changes are not saved
 * up for later, and the page says so.
 */
(function () {
  'use strict';

  var C = window.EnvelopeCore;
  var D = window.EnvelopeDemo;
  var S = window.EnvelopeStore;
  var QR = window.EnvelopeQR;
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  var BASE = new URL('.', document.baseURI).pathname;
  var HERE = location.origin + BASE;
  var esc = C.esc, plural = C.plural, usd = C.usd;
  var POLL_MS = 8000;
  var TABS = S.TABS;
  var OFFLINE = 'Ticking someone off needs a signal - changes are not saved up for later.';
  var DEMO_OFF = 'In the example that is switched off.';
  var PRIVACY = 'Envelope keeps first names, what each person does for you and an amount - it never asks for an email, a phone number or an address.';
  var NOT_ADVICE = 'Nobody on your list is told anything: this is your own list, and you hand over every envelope yourself.';
  var TICK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4.500 12.500l5 5 10-11"/></svg>';
  var ROUND = '<svg viewBox="0 0 28 28" aria-hidden="true"><circle cx="14" cy="14" r="11"/><path class="mk" d="M8.500 14.500l3.700 3.700 7.300-8.200"/></svg>';

  var real = S.local();
  var state = {
    me: null, view: 'home', g: null, demo: null, link: null,
    list: real.getList(), join: real.getJoin(), prefs: real.getPrefs(),
    offline: false, stale: false, just: false, tick: 0,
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
  function st() { return C.state(state.g, state.demo ? D.NOW : Date.now()); }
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

  /* ---------------- the list on screen ---------------- */

  var pollTimer = null;
  function inside() { return Boolean(state.g && TABS.indexOf(state.view) >= 0); }
  function wantPoll() { return Boolean(inside() && !state.demo && document.visibilityState === 'visible'); }
  function schedulePoll(ms) { clearTimeout(pollTimer); if (wantPoll()) pollTimer = setTimeout(poll, ms === undefined ? POLL_MS : ms); }
  function path() { var g = state.g; return (g.role === 'host' ? 'api/l/' : 'api/s/') + encodeURIComponent(g.id); }
  function keyHeader() { return state.g.role === 'partner' && state.link ? { 'X-Envelope-Link': state.link.k } : null; }
  /** The page's one moment: the last envelope has just been handed over. */
  function mark(before, g) { if (!C.state(before).done && C.state(g).done) state.just = true; }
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
      state.g = null; state.link = null; closeSheet(true); go('home'); toast('That list isn’t here any more.', 4500);
    }
  }
  function show(g, tab) {
    adopt(g);
    state.view = TABS.indexOf(tab) >= 0 ? tab : 'list';
    state.prefs.tab = state.view; savePrefs();
    history.replaceState(null, '', BASE + '#' + state.view);
    draw(); scrollTo(0, 0); schedulePoll();
  }
  function enter(id, tab) {
    state.demo = null; state.link = null;
    return api('GET', 'api/l/' + encodeURIComponent(id)).then(function (r) { state.offline = false; show(r.g, tab); }).catch(function (err) {
      if (err && err.status === 404) { forgetLocal(id); state.view = 'home'; draw(); toast('That list isn’t here any more.', 4500); return; }
      var last = real.getLast();
      if (err instanceof TypeError && last && last.g.id === id && last.g.role === 'host') { state.offline = true; show(last.g, tab); return; }
      state.view = 'home'; draw(); showError(err);
    });
  }
  /** The household's link: the key goes in a header, and comes out of the
   *  address bar as soon as it has been read. */
  function enterJoin(link, tab) {
    state.demo = null; state.link = link; state.g = null;
    history.replaceState(null, '', BASE + '#list');
    return api('GET', 'api/s/' + encodeURIComponent(link.id), null, { 'X-Envelope-Link': link.k }).then(function (r) { state.offline = false; show(r.g, tab); }).catch(function (err) {
      if (err && err.status === 404) { forgetLocal(link.id, true); state.link = null; state.view = 'home'; history.replaceState(null, '', BASE + '#home'); draw(); toast('That link doesn’t open a list any more - ask for a new one.', 6000); return; }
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
      ids: Array.from({ length: C.LIMITS.batch + 2 }, function () { return C.newId(dice, 8, 'x'); }),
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
    if (h === 'try') { if (!state.demo) startDemo(); else { state.view = 'list'; draw(); } return; }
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
      var s = st();
      html = headHtml(s) + (state.view === 'list' ? listHtml(s) : state.view === 'bank' ? bankHtml(s) : state.view === 'cards' ? cardsHtml(s) : moreHtml(s));
    } else html = homeHtml();
    main.innerHTML = html;
    state.just = false;
    if (state.view === 'new') wireNew();
    document.title = (g && tabs ? g.title + ' - ' : '') + 'Envelope';
  }
  function ribbon() {
    if (state.demo) {
      var host = state.demo.role === 'host';
      return '<div class="ribbon"><b>An example with made-up people</b> - tap anything, nothing is sent. You are ' + (host ? 'Ada, who started the list' : 'Chidi, who was sent the household’s link') + '. <span class="btn-row mt8"><button class="link-btn" type="button" data-act="demoswap">See it as ' + (host ? 'Chidi' : 'Ada') + '</button> <button class="link-btn" type="button" data-act="new">Start your own</button></span></div>';
    }
    if (state.offline) return '<div class="ribbon" role="status">You look offline - this is the last copy this phone saw. ' + esc(OFFLINE) + '</div>';
    return '';
  }
  function chip(kind, label) { return '<span class="chip ' + kind + '">' + esc(label) + '</span>'; }
  function headHtml(s) {
    var g = state.g, when = C.daysText(s);
    return ribbon() + '<div class="g-head"><h1>' + esc(g.title) + '</h1><p class="sub">' + plural(s.tot.n, 'person', 'people') + (when ? ' · ' + esc(when) : '') + '</p></div>';
  }
  /** The budget meter: an SVG, its width an attribute. */
  function meter(part, whole, cls) {
    var w = whole > 0 ? Math.max(0, Math.min(100, Math.round(part / whole * 100))) : 0;
    return '<svg class="meter" viewBox="0 0 100 4" preserveAspectRatio="none" aria-hidden="true"><rect class="track" width="100" height="4" rx="2"/><rect class="fill ' + cls + '" width="' + w + '" height="4" rx="2"/></svg>';
  }

  /* ---------------- home and new ---------------- */

  function homeHtml() {
    var list = state.list.length ? '<section class="section"><h2>Your lists</h2><ul class="list mt8">' + state.list.map(function (g) {
      return '<li><button class="item" type="button" data-act="open" data-id="' + esc(g.id) + '"><span class="grow"><span class="t">' + esc(g.title) + '</span><br><span class="s">You started it</span></span><span class="tag" aria-hidden="true">Open</span></button></li>';
    }).join('') + '</ul></section>' : '';
    var join = state.join.length ? '<section class="section"><h2>Lists you share</h2><ul class="list mt8">' + state.join.map(function (m, i) {
      return '<li><button class="item" type="button" data-act="openjoin" data-n="' + i + '"><span class="grow"><span class="t">' + esc(m.title) + '</span><br><span class="s">Opened from the household’s link</span></span><span class="tag" aria-hidden="true">Open</span></button></li>';
    }).join('') + '</ul></section>' : '';
    return '<section class="hero"><h1>Holiday tips, sorted.</h1>' +
      '<p class="lede">The cleaner, the sitter, the dog walker, the door staff, the mail carrier - everyone who helps you all year, on one list. See the custom for each, what it comes to against your budget, and exactly which notes to ask the bank for. Tick each envelope as you hand it over.</p>' +
      '<div class="btn-row"><button class="btn" type="button" data-act="new">Start my list</button><button class="btn ghost" type="button" data-act="demo">See one half-done</button></div></section>' + list + join +
      '<section class="section"><h2>How it works</h2><ol class="steps">' +
      '<li><span class="n">1</span><div><h3>Tap everyone who helps you</h3><p class="muted mb0">Each comes with the custom - “one visit’s worth”, “$20 to $80” - and the rules that are not customs, like the mail carrier’s: a gift, never cash.</p></div></li>' +
      '<li><span class="n">2</span><div><h3>Make it fit</h3><p class="muted mb0">Set a budget and tap “Trim to fit”: everyone is brought down by the same share, and whoever you lock keeps their amount.</p></div></li>' +
      '<li><span class="n">3</span><div><h3>One trip to the bank</h3><p class="muted mb0">“Ask for 11 × $20, 1 × $10, 2 × $5” - and which notes go in whose envelope. A line for each card is written for you.</p></div></li>' +
      '</ol></section>' +
      '<section class="section"><p class="small muted">' + esc(C.CUSTOMS) + '</p><p class="small muted">Free, with no sign-in and no app to install. ' + esc(PRIVACY) + ' ' + esc(NOT_ADVICE) + ' A list nobody touches for ' + C.LIMITS.keepDays + ' days deletes itself - so it is still here next December.</p></section>';
  }
  /** The kinds of helper, as toggles. "Someone else" has its own box. */
  function picksHtml() {
    return '<div class="picks" role="group" aria-label="Who helps you through the year">' + C.ROLES.filter(function (r) { return r.k !== 'other'; }).map(function (r) {
      return '<button class="gbtn" type="button" data-act="rolepick" data-k="' + r.k + '" aria-pressed="false">' + esc(r.label) + '</button>';
    }).join('') + '</div>';
  }
  function picked(root) { return $$('.gbtn[aria-pressed="true"]', root).map(function (b) { return { role: b.dataset.k }; }); }
  function newHtml() {
    return '<h1>Start my list</h1><p class="lede mt8">No sign-in. This phone keeps it; nobody on it is told anything.</p>' +
      '<form id="newForm" class="mt24" novalidate><label class="field"><span>Your first name</span><input class="input" name="name" maxlength="' + C.LIMITS.name + '" value="' + esc(state.prefs.name) + '" autocomplete="given-name" required></label>' +
      '<h2 class="mt24 mb16">Who helps you through the year?</h2><p class="small muted hint">Tap everyone - names and amounts come next.</p>' + picksHtml() +
      '<label class="field mt24"><span>A budget for all of it (optional)</span><input class="input" name="budget" type="number" inputmode="numeric" min="0" max="' + C.LIMITS.budget + '" step="1" placeholder="400" autocomplete="off"></label>' +
      '<div id="formErr"></div><button class="btn block" type="submit">Start the list</button></form>' +
      '<p class="small muted mt16">' + esc(PRIVACY) + '</p>';
  }
  function wireNew() {
    var f = $('#newForm');
    f.addEventListener('submit', function (e) {
      e.preventDefault();
      var err = $('#formErr'), body = { name: f.name.value, budget: f.budget.value === '' ? 0 : Number(f.budget.value), people: picked(f) };
      try {
        if (!C.cleanName(body.name)) throw C.fail(400, 'Type your first name.');
        C.cleanList(body, C.yearOf(Date.now()));
        if (!body.people.length) throw C.fail(400, 'Tap at least one person who helps you.');
      } catch (er) { showError(er, err); return; }
      var btn = $('button[type=submit]', f); btn.disabled = true;
      api('POST', 'api/lists', body).then(function (r) {
        state.prefs.name = C.cleanName(body.name); savePrefs();
        state.link = null; show(r.g, 'list'); syncMine();
        toast('Your list is open - tap anyone to set their amount.', 4500);
      }).catch(function (er) { btn.disabled = false; showError(er, err); });
    });
  }

  /* ---------------- the list ---------------- */

  function sumHtml(s) {
    var t = s.tot, html = '<section class="card sum" aria-label="What it comes to"><p class="k">Comes to</p><p class="v">' + usd(t.all) + (s.budget ? ' <small>of a ' + usd(s.budget) + ' budget</small>' : '') + '</p>';
    if (s.budget) html += meter(t.all, s.budget, s.over ? 'over' : '');
    else if (t.all) html += meter(t.given, t.all, 'done');
    if (s.over) html += '<p class="s over" role="status">' + usd(s.over) + ' over your budget.</p>';
    else if (s.budget && t.all) html += '<p class="s">' + (s.under ? usd(s.under) + ' under your budget.' : 'Right on your budget.') + '</p>';
    html += '<p class="s">' + t.nGiven + ' of ' + t.n + ' given' + (t.given ? ' · ' + usd(t.given) : '') + (t.left && t.nGiven ? ' · ' + usd(t.left) + ' to go' : '') + (t.zero ? ' · ' + plural(t.zero, 'amount') + ' still to set' : '') + '</p>';
    // Offered only while there is something left that could come down.
    if (s.over && t.free) html += '<div class="btn-row"><button class="btn" type="button" data-act="trim">Trim to fit</button></div><p class="s small">Everyone comes down by the same share, to the nearest $5. Whoever is locked or already given keeps their amount.</p>';
    return html + '</section>';
  }
  function subLine(p) {
    if (p.given) return 'Given' + (p.by ? ' by ' + p.by : '');
    var bits = [p.name ? p.roleLabel : (p.sug.range ? 'Custom: ' + p.sug.range : p.sug.ask ? 'Custom: ' + C.roleOf(p.role).unit : '')];
    if (p.kind === 'gift') bits.push('a gift'); else if (p.kind === 'sent') bits.push('sent');
    if (p.lock) bits.push('locked');
    if (p.last) bits.push('last year ' + usd(p.last));
    return bits.filter(Boolean).join(' · ');
  }
  function rowHtml(p) {
    return '<li class="row' + (p.given ? ' given' : '') + '"><div class="item"><button class="tick" type="button" data-act="give" data-id="' + p.pid + '" aria-pressed="' + Boolean(p.given) + '" aria-label="' + esc(p.label) + ': ' + (p.given ? 'given - tap to undo' : 'mark as given') + '">' + ROUND + '</button>' +
      '<button class="who" type="button" data-act="person" data-id="' + p.pid + '"><span class="grow"><span class="t">' + esc(p.label) + '</span><br><span class="s">' + esc(subLine(p)) + '</span></span>' +
      (p.amt ? '<span class="amt">' + usd(p.amt) + '</span>' : '<span class="amt none">Set amount</span>') + '</button></div>' +
      (p.flags.length ? '<p class="flag">' + esc(p.flags.join(' ')) + '</p>' : '') + '</li>';
  }
  function listHtml(s) {
    if (!s.tot.n) return '<div class="empty"><p class="big">Nobody on the list yet.</p><p>Tap everyone who helps you through the year.</p><button class="btn" type="button" data-act="add">Add people</button></div>';
    var html = '';
    if (s.done) html += '<div class="fin' + (state.just ? ' just' : '') + '"><div class="bow">' + TICK + '</div><p class="k">Everyone thanked</p><p class="how">' + plural(s.tot.n, 'envelope') + ', ' + usd(s.tot.all) + '. This list will be here next December - start next year’s from it under More.</p></div>';
    html += sumHtml(s);
    html += '<ul class="list mt16">' + s.people.map(rowHtml).join('') + '</ul>';
    html += '<div class="addbar noprint"><button class="btn ghost" type="button" data-act="add">Add people</button>' +
      (s.people.some(function (p) { return !p.given && !p.lock && p.sug.amt && p.sug.amt !== p.amt; }) ? '<button class="btn ghost" type="button" data-act="customs">Back to the customs</button>' : '') + '</div>';
    return html + '<p class="small muted mt24">' + esc(C.CUSTOMS) + '</p>';
  }

  /* ---------------- a person ---------------- */

  function customHtml(role, base, amt) {
    var sug = C.suggest(role, base);
    return '<div class="custom"><p>' + esc(sug.why) + (sug.amt && sug.amt !== amt ? ' <button class="link-btn" type="button" data-act="usecustom" data-amt="' + sug.amt + '">Use ' + usd(sug.amt) + '</button>' : '') + '</p>' + (sug.also ? '<p class="also">' + esc(sug.also) + '</p>' : '') + '</div>' +
      (sug.check ? '<p class="caution">' + esc(sug.check) + '</p>' : '');
  }
  function roleOptions(cur) { return C.ROLES.map(function (r) { return '<option value="' + r.k + '"' + (r.k === cur ? ' selected' : '') + '>' + esc(r.label) + '</option>'; }).join(''); }
  function segHtml(name, opts, cur, lbl) {
    return '<div class="field"><span id="' + name + 'Lbl">' + esc(lbl) + '</span><div class="seg" role="group" aria-labelledby="' + name + 'Lbl">' + opts.map(function (o) {
      return '<button type="button" data-act="seg" data-v="' + o[0] + '" aria-pressed="' + (o[0] === cur) + '">' + esc(o[1]) + '</button>';
    }).join('') + '</div><input type="hidden" name="' + name + '" value="' + esc(cur) + '"></div>';
  }
  function personSheet(pid) {
    var s = st(), p = s.people.filter(function (x) { return x.pid === pid; })[0]; if (!p) return;
    var r = C.roleOf(p.role);
    sheet('<h2>' + esc(p.label) + '</h2>' + (p.given ? '<p class="muted">Given' + (p.by ? ' by ' + esc(p.by) : '') + '. Mark it not given to change the amount.</p>' : '') +
      (p.flags.length ? '<p class="flag">' + esc(p.flags.join(' ')) + '</p>' : '') +
      '<form id="pForm" novalidate><label class="field"><span>Their first name (optional)</span><input class="input" name="name" maxlength="' + C.LIMITS.person + '" value="' + esc(p.name) + '" autocomplete="off"></label>' +
      '<label class="field"><span>What they do for you</span><select class="input" name="role">' + roleOptions(p.role) + '</select></label>' +
      '<label class="field" id="baseField"' + (r.how === 'base' ? '' : ' hidden') + '><span id="baseLbl">' + esc(r.ask || 'What you usually pay') + '</span><input class="input" name="base" type="number" inputmode="numeric" min="0" max="' + C.LIMITS.base + '" step="1" value="' + (p.base || '') + '" autocomplete="off"></label>' +
      '<div id="customBox">' + customHtml(p.role, p.base, p.amt) + '</div>' +
      '<label class="field"><span>The amount ($)</span><input class="input" name="amt" type="number" inputmode="numeric" min="0" max="' + C.LIMITS.amt + '" step="1" value="' + (p.amt || '') + '" autocomplete="off"' + (p.given ? ' readonly' : '') + '></label>' +
      segHtml('kind', C.KINDS, p.kind, 'How it goes') +
      '<label class="field"><span>A note to yourself (optional)</span><input class="input" name="note" maxlength="' + C.LIMITS.note + '" value="' + esc(p.note) + '" placeholder="A card from the kids too" autocomplete="off"></label>' +
      '<div id="formErr"></div><button class="btn block" type="submit">Save</button></form>' +
      '<div class="btn-row mt16"><button class="btn small ghost" type="button" data-act="give" data-id="' + pid + '" data-close="1">' + (p.given ? 'Mark not given' : 'Mark as given') + '</button>' +
      (p.given ? '' : '<button class="btn small ghost" type="button" data-act="lock" data-id="' + pid + '" data-on="' + (p.lock ? '' : '1') + '">' + (p.lock ? 'Unlock the amount' : 'Lock the amount') + '</button>') + '</div>' +
      (p.given || p.lock ? '' : '<p class="small muted mt8">Locked, this amount stays put when you tap “Trim to fit”.</p>') +
      '<h3>For the card</h3><div class="cardline"><p class="q">' + esc(C.cardLine(state.g, pid)) + '</p><button class="btn small ghost" type="button" data-act="copycard" data-id="' + pid + '">Copy</button></div>' +
      '<button class="btn danger block" type="button" data-act="del" data-id="' + pid + '">Take ' + esc(p.label) + ' off the list</button>', function (root) {
      var f = onSubmit(root, 'pForm', function (form) {
        run({ t: 'edit', pid: pid, name: form.name.value, role: form.role.value, base: form.base.value === '' || $('#baseField').hidden ? 0 : Number(form.base.value), amt: form.amt.value === '' ? 0 : Number(form.amt.value), kind: form.kind.value, note: form.note.value }, 'Saved.');
      });
      // The custom is said again as the role or the usual pay changes.
      function again(roleChanged) {
        var role = C.roleOf(f.role.value), base = Number(f.base.value) || 0;
        $('#baseField').hidden = role.how !== 'base';
        $('#baseLbl').textContent = role.ask || 'What you usually pay';
        if (roleChanged) { f.kind.value = role.kind; $$('.seg button', f).forEach(function (b) { b.setAttribute('aria-pressed', String(b.dataset.v === role.kind)); }); }
        $('#customBox').innerHTML = customHtml(role.k, role.how === 'base' ? base : 0, Number(f.amt.value) || 0);
      }
      f.role.addEventListener('change', function () { again(true); });
      f.base.addEventListener('input', function () { again(false); });
      f.amt.addEventListener('input', function () { again(false); });
    });
  }
  function addSheet() {
    sheet('<h2>Add people</h2><form id="aForm" novalidate><p class="small muted hint">Tap everyone to add. Two of the same? Add them one after the other.</p>' + picksHtml() +
      '<label class="field"><span>Someone not listed? Their name</span><input class="input" name="other" maxlength="' + C.LIMITS.person + '" placeholder="Coach Bea" autocomplete="off"></label>' +
      '<div id="formErr"></div><button class="btn block" type="submit">Add them</button></form><p class="small muted mt16">' + esc(PRIVACY) + '</p>', function (root) {
      onSubmit(root, 'aForm', function (f) {
        var people = picked(f);
        if (f.other.value.trim()) people.push({ role: 'other', name: f.other.value });
        if (!people.length) { showError(new Error('Tap at least one person.'), $('#formErr')); return; }
        run({ t: 'add', people: people }, plural(people.length, 'person', 'people') + ' added.');
      });
    });
  }
  /** A partner's first tap asks who they are, so "given by" can say. */
  function needName(then) {
    if (state.demo || isHost() || state.prefs.name) { then(); return; }
    sheet('<h2>Who is ticking?</h2><p class="muted">Your first name, so the list can say who handed each one over.</p><form id="nForm" novalidate><label class="field"><span>Your first name</span><input class="input" name="name" maxlength="' + C.LIMITS.name + '" autocomplete="given-name" required></label><div id="formErr"></div><button class="btn block" type="submit">Carry on</button></form>', function (root) {
      onSubmit(root, 'nForm', function (f) {
        var n = C.cleanName(f.name.value);
        if (!n) { showError(new Error('Type your first name.'), $('#formErr')); return; }
        state.prefs.name = n; savePrefs(); closeSheet(); then();
      });
    });
  }

  /* ---------------- the bank ---------------- */

  function bankHtml(s) {
    var g = state.g, b = C.bank(g), html = '';
    if (!s.tot.n) return '<div class="empty"><p class="big">Nothing to fetch yet.</p><p>Add the people who help you first.</p><button class="btn" type="button" data-act="add">Add people</button></div>';
    html += '<section class="ask"><p class="k">At the bank</p><p class="say">' + esc(C.bankText(b)) + '</p>' +
      (b.notes.length ? '<div class="bills">' + b.notes.map(function (x) { return '<div class="bill"><span class="n">' + x[1] + '</span><span class="d">' + usd(x[0]) + ' notes</span></div>'; }).join('') + '</div>' : '') + '</section>';
    if (b.envelopes.length) {
      html += (isHost() ? segHtml('notes', C.NOTES, b.which, 'Which notes').replace(/data-act="seg"/g, 'data-act="notes"').replace('class="field"', 'class="field mt16 noprint"') : '') +
        '<section class="section"><h2>Envelope by envelope</h2><p class="small muted">Deal the notes straight in. Tick each one as you hand it over.</p><ul class="list">' + b.envelopes.map(function (e) {
          return '<li class="row"><div class="item"><button class="tick" type="button" data-act="give" data-id="' + e.pid + '" aria-pressed="false" aria-label="' + esc(e.label) + ': mark as given">' + ROUND + '</button><span class="grow"><span class="t">' + esc(e.label) + '</span><br><span class="s num">' + esc(C.notesText(e.notes)) + '</span></span><span class="amt">' + usd(e.amt) + '</span></div></li>';
        }).join('') + '</ul></section>';
    }
    function other(title, hint, rows) {
      return rows.length ? '<section class="section"><h2>' + title + '</h2><p class="small muted">' + hint + '</p><ul class="list">' + rows.map(function (e) {
        return '<li class="row"><div class="item"><button class="tick" type="button" data-act="give" data-id="' + e.pid + '" aria-pressed="false" aria-label="' + esc(e.label) + ': mark as given">' + ROUND + '</button><span class="grow"><span class="t">' + esc(e.label) + '</span></span><span class="amt">' + usd(e.amt) + '</span></div></li>';
      }).join('') + '</ul></section>' : '';
    }
    html += other('To buy', 'Gifts, with about what each is worth.', b.gifts) + other('To send', 'By app, cheque or bank transfer - no envelope needed.', b.sent);
    if (s.tot.nGiven) html += '<p class="small muted mt24">' + plural(s.tot.nGiven, 'envelope') + ' already handed over - not counted here.</p>';
    if (s.tot.zero) html += '<p class="small muted mt8">' + plural(s.tot.zero, 'person', 'people') + ' with no amount yet - not counted here.</p>';
    return html + '<p class="small muted mt24">New notes are a nice touch - ask the teller for crisp ones.</p>';
  }

  /* ---------------- the cards ---------------- */

  function cardsHtml(s) {
    var g = state.g;
    if (!s.tot.n) return '<div class="empty"><p class="big">No cards to write yet.</p><p>Add the people who help you first.</p><button class="btn" type="button" data-act="add">Add people</button></div>';
    var sign = g.sign || g.host.name;
    return '<p class="lede mt16">A line for each card, to write by hand. A few warm words matter more than the amount.</p>' +
      '<p class="small muted">Signed “' + esc(sign) + '”' + (isHost() ? ' - change it under More, Details.' : '.') + '</p><div class="mt16">' + s.people.map(function (p) {
        return '<div class="cardline"><p class="k">' + esc(p.label) + (p.given ? ' · given' : '') + '</p><p class="q">' + esc(C.cardLine(g, p.pid)) + '</p><button class="btn small ghost noprint" type="button" data-act="copycard" data-id="' + p.pid + '">Copy</button></div>';
      }).join('') + '</div>';
  }

  /* ---------------- more ---------------- */

  function shareLink() { return state.demo ? HERE + '#try' : C.joinLink(HERE, state.g.id, state.g.share); }
  function moreHtml(s) {
    var g = state.g, host = isHost();
    return (host ? '<section class="section"><div class="section-title"><h2>Share it with your other half</h2></div>' +
      '<p class="muted">One link for your household. Whoever opens it sees this list, can add people and change amounts, and ticks envelopes off as they hand them over - so nobody gets thanked twice, or not at all.</p>' +
      '<div class="btn-row"><button class="btn" type="button" data-act="copylink">Copy the link</button><button class="btn ghost" type="button" data-act="sharelink">Share</button><button class="btn ghost" type="button" data-act="qr">Show a QR code</button></div>' +
      '<p class="quietline small muted">Nothing is sent to anyone - you send the link yourself. Only send it to someone you would show the amounts to. <button class="link-btn" type="button" data-act="relink">Replace the link</button></p></section>'
      : '<section class="section"><h2>A shared list</h2><p class="muted">' + esc(g.host.name) + ' started this list and sent you the household’s link. You can add people, change amounts and tick envelopes off; ' + esc(g.host.name) + ' keeps its details and its link.</p></section>') +
      '<section class="section"><h2>On paper</h2><div class="btn-row mt8"><button class="btn ghost" type="button" data-act="print">Print the list</button><button class="btn ghost" type="button" data-act="copylist">Copy as text</button></div></section>' +
      '<section class="section"><div class="section-title"><h2>Details</h2>' + (host ? '<button class="btn small ghost" type="button" data-act="details">Edit</button>' : '') + '</div><ul class="list">' +
      '<li><div class="item"><span class="grow"><span class="s">Budget</span><br>' + (s.budget ? usd(s.budget) : 'None set') + '</span></div></li>' +
      '<li><div class="item"><span class="grow"><span class="s">Cards are signed</span><br>' + esc(g.sign || g.host.name) + '</span></div></li>' +
      '<li><div class="item"><span class="grow"><span class="s">To be given by</span><br>' + (s.by ? esc(C.dayWords(s.by)) : 'No day set') + '</span></div></li>' +
      '<li><div class="item"><span class="grow"><span class="s">Started by</span><br>' + esc(g.host.name) + (host ? ' - on this phone' + (signedIn() ? ' and your account' : '') : '') + '</span></div></li></ul>' +
      (!host || signedIn() || state.demo ? '' : '<p class="muted">Only this phone and the household’s link can open it. <button class="link-btn" type="button" data-act="account">Sign in (free)</button> to open it on your other phone too.</p>') + '</section>' +
      (host ? '<section class="section"><h2>Next year</h2><p class="muted">Turn this into ' + (s.year + 1) + '’s list: everyone stays, every amount is remembered as “last year”, and nothing is given yet.</p><div class="btn-row"><button class="btn ghost" type="button" data-act="rollover">Start ' + (s.year + 1) + '’s list</button><button class="btn danger" type="button" data-act="delete">Delete this list</button></div></section>' : '') +
      '<section class="section"><p class="small muted">' + esc(PRIVACY) + ' ' + esc(NOT_ADVICE) + ' A list nobody touches for ' + C.LIMITS.keepDays + ' days deletes itself.</p></section>';
  }
  function detailsSheet() {
    var g = state.g;
    sheet('<h2>Details</h2><form id="dForm" novalidate><label class="field"><span>The list’s name</span><input class="input" name="title" maxlength="' + C.LIMITS.title + '" value="' + esc(g.title) + '" autocomplete="off" required></label>' +
      '<label class="field"><span>A budget for all of it ($, empty for none)</span><input class="input" name="budget" type="number" inputmode="numeric" min="0" max="' + C.LIMITS.budget + '" step="1" value="' + (g.budget || '') + '" autocomplete="off"></label>' +
      '<label class="field"><span>How you sign the cards</span><input class="input" name="sign" maxlength="' + C.LIMITS.sign + '" value="' + esc(g.sign) + '" placeholder="The Okafors" autocomplete="off"></label>' +
      '<label class="field"><span>Have them given by</span><input class="input" name="by" type="date" value="' + esc(g.by) + '"></label>' +
      '<div id="formErr"></div><button class="btn block" type="submit">Save</button></form>', function (root) {
      onSubmit(root, 'dForm', function (f) { run({ t: 'details', title: f.title.value, budget: f.budget.value === '' ? 0 : Number(f.budget.value), sign: f.sign.value, by: f.by.value, notes: g.notes }, 'Saved.'); });
    });
  }
  function qrSheet() {
    if (state.demo) { toast(DEMO_OFF); return; }
    sheet('<h2>The household’s link</h2><p class="muted">Point your other half’s camera at it. It opens this list - amounts and all - so show it only to them.</p>' + (QR ? '<div class="qrbox">' + QR.svg(shareLink(), 'A link to this list') + '</div>' : ''));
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
    state.demo = { doc: D.build(), role: role || 'host' }; state.link = null; state.tick = 0; state.offline = false;
    demoView();
    state.view = 'list';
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
  /** Signed in: keep the lists this phone started on the account, and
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
  var FREE_LINE = 'Envelope is free with no account, and your other half never needs one. A free account does one thing: the lists you start open on your other phone. One account works across every app on this site.';
  function openAccount() {
    var mode = 'register';
    function draw2(root) {
      $('.body', root).innerHTML =
        '<h2>' + (mode === 'register' ? 'Create a free account' : 'Welcome back') + '</h2><p class="muted">' + esc(FREE_LINE) + '</p>' +
        '<form id="authForm"><label class="field"><span>Your email (for your account only - never shown to anyone on a list)</span><input class="input" name="email" type="email" autocomplete="email" required></label>' +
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
    sheet('<h2>Account</h2><p class="small muted">' + esc(state.me.email) + '</p><p class="small">The lists you start are filed on this account, so they open on your other phone when you sign in there. Nobody on a list ever sees this address.</p>' +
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
  function giveTap(el) {
    var id = el.dataset.id, p = state.g.people[id]; if (!p) return;
    var on = !p.given, label = C.labelOf(p);
    if (on && !p.amt) { personSheet(id); toast('Set an amount for ' + label + ' first.'); return; }
    needName(function () {
      quick({ t: 'give', pid: id, on: on }, '', function () {
        var s = st(), msg = on ? (s.done ? 'Everyone thanked.' : label + ' - given. ' + (s.tot.n - s.tot.nGiven) + ' to go.') : label + ' - not given yet.';
        toast(msg); say(msg);
        var again = $('.tick[data-id="' + id + '"]'); if (again) try { again.focus({ preventScroll: true }); } catch (e) { /* ignore */ }
      });
    });
  }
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
    else if (a === 'rolepick') el.setAttribute('aria-pressed', String(el.getAttribute('aria-pressed') !== 'true'));
    else if (a === 'seg') { pressIn(el); $('input[type=hidden]', el.closest('.field')).value = el.dataset.v; }
    else if (a === 'notes') { if (el.getAttribute('aria-pressed') !== 'true') quick({ t: 'details', title: g.title, budget: g.budget, sign: g.sign, by: g.by, notes: el.dataset.v }, ''); }
    else if (a === 'usecustom') { var f = el.closest('form') || $('#pForm'); if (f && !f.amt.readOnly) { f.amt.value = el.dataset.amt; f.amt.dispatchEvent(new Event('input')); } }
    else if (a === 'person') personSheet(id);
    else if (a === 'add') addSheet();
    else if (a === 'give') giveTap(el);
    else if (a === 'lock') run({ t: 'lock', pid: id, on: Boolean(el.dataset.on) }, el.dataset.on ? 'Locked - it stays put when you trim.' : 'Unlocked.');
    else if (a === 'del') { if (confirm('Take them off the list?')) run({ t: 'del', pid: id }, 'Removed.'); }
    else if (a === 'trim') {
      quick({ t: 'trim' }, '', function () { var s = st(), msg = 'Trimmed to ' + usd(s.tot.all) + ' - ' + (s.under ? usd(s.under) + ' under' : 'right on') + ' your budget.'; toast(msg, 4500); say(msg); });
    }
    else if (a === 'customs') { if (confirm('Put everyone who is not locked or given back to the custom?')) quick({ t: 'customs' }, 'Back to the customs.'); }
    else if (a === 'copycard') copy(C.cardLine(g, id), 'Copied - now write it by hand.');
    else if (a === 'details') detailsSheet();
    else if (a === 'copylink') { if (state.demo) toast(DEMO_OFF); else copy(shareLink(), 'Link copied - send it to your other half.'); }
    else if (a === 'sharelink') { if (state.demo) toast(DEMO_OFF); else shareOut(shareLink()); }
    else if (a === 'qr') qrSheet();
    else if (a === 'relink') { if (state.demo) toast(DEMO_OFF); else if (confirm('Replace the link? The old one stops working at once.')) quick({ t: 'relink' }, 'New link made - send it again.'); }
    else if (a === 'copylist') copy(C.listText(g, state.demo ? D.NOW : Date.now()), 'List copied.');
    else if (a === 'print') { if (state.view !== 'list' && state.view !== 'cards' && state.view !== 'bank') { state.view = 'list'; draw(); } window.print(); }
    else if (a === 'rollover') { if (confirm('Turn this into next year’s list? Every amount becomes “last year” and nothing is given yet.')) quick({ t: 'rollover' }, 'Next year’s list is ready.', function () { if (state.demo) { state.view = 'list'; draw(); } else go('list'); }); }
    else if (a === 'delete') {
      if (state.demo) { toast(DEMO_OFF); return; }
      if (confirm('Delete this list for good? The household’s link stops working.')) api('DELETE', 'api/l/' + encodeURIComponent(g.id)).then(function () { forgetLocal(g.id); state.g = null; go('home'); toast('Deleted.'); }).catch(function (er) { showError(er); });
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
