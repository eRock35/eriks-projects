/* Chit - the page. Gift cards for a shop with no gift card system: sell
 * one from a phone, find it by its code, take a bit off it at a time, and
 * always know what the shop still owes.
 *
 * Every rule is ChitCore's (chit-core.js): the page draws what the server
 * sent this phone and asks the server to change it. The example ("See a
 * shop mid-December") runs the SAME rules on a made-up shop held in memory
 * - nothing in it is sent anywhere.
 *
 * Three sides:
 *   the owner   started the book on this phone: the till, every card, what
 *               is owed, the till link, the details
 *   the till    opened the shop's till link: sell a card, find one by its
 *               code, take money off it - never the list or the totals
 *   a holder    opened a card's own link: what is left on it, and its code
 *               to show at the counter
 *
 * Views: home, new, card (a holder's), and inside a book four tabs:
 *   till   sell a card, take a card; today and the latest (the owner's)
 *   cards  every card, searched and filtered (the owner's)
 *   owed   what the shop owes, the till day by day, the CSV (the owner's)
 *   more   the till link, the details, deleting
 *
 * Every URL is relative to BASE (the lab mounts the app under /chit/). No
 * inline script, no handler attribute, no style attribute: one click
 * listener reads data-act. Everything that moves money needs a signal -
 * nothing is saved up for later, and the page says so.
 */
(function () {
  'use strict';

  var C = window.ChitCore;
  var D = window.ChitDemo;
  var S = window.ChitStore;
  var QR = window.ChitQR;
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  var BASE = new URL('.', document.baseURI).pathname;
  var HERE = location.origin + BASE;
  var esc = C.esc, plural = C.plural, usd = C.usd;
  var POLL_MS = 8000, POLL_TILL_MS = 30000, POLL_CARD_MS = 15000;
  var TABS = S.TABS;
  var OFFLINE = 'Selling or taking a card needs a signal - nothing is saved up for later, so a card is never spent twice.';
  var DEMO_OFF = 'In the example that is switched off.';
  var PRIVACY = 'Chit keeps the shop’s name, first names and amounts - it never asks for a customer’s email, phone number or address, and never sees a payment card.';
  var NO_PAY = 'Chit records the card; it does not take the payment. Ring the sale through your own till as usual.';
  var TICK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4.500 12.500l5 5 10-11"/></svg>';
  var I_SELL = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="6" width="18" height="12" rx="2.500"/><path d="M12 9.500v5M9.500 12h5"/></svg>';
  var I_TAKE = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8V6a2 2 0 0 1 2-2h2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2M8 12h8"/></svg>';

  var real = S.local();
  var state = {
    me: null, view: 'home', b: null, cards: [], sum: null, recent: [], demo: null, link: null, hold: null,
    list: real.getList(), join: real.getJoin(), held: real.getCards(), prefs: real.getPrefs(),
    offline: false, stale: false, tick: 0, q: '', filter: 'live', day: '',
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
  function isOwner() { return Boolean(state.b && state.b.role === 'owner'); }
  function dice(n) { return Math.floor(Math.random() * n); }
  function nowMs() { return state.demo ? D.NOW + (++state.tick) * 1000 : Date.now(); }
  function tz() { return state.b ? state.b.tz : (state.hold && state.hold.tz) || 'UTC'; }
  function today() { return C.dayKey(state.demo ? D.NOW : Date.now(), tz()); }
  function who() { return state.demo ? (isOwner() ? 'Nora' : 'Eli') : (isOwner() ? state.b.host.name : state.prefs.name); }
  function remember(b) {
    if (b.role === 'owner') {
      state.list = [{ id: b.id, title: b.shop }].concat(state.list.filter(function (x) { return x.id !== b.id; }));
      real.putList(state.list); state.list = real.getList();
      state.prefs.cur = b.id; savePrefs();
    } else if (state.link) {
      var l = state.link;
      state.join = [{ id: l.id, k: l.k, title: b.shop }].concat(state.join.filter(function (x) { return x.id !== l.id; }));
      real.putJoin(state.join); state.join = real.getJoin();
    }
  }
  function forgetLocal(id, till) {
    if (till) { state.join = state.join.filter(function (x) { return x.id !== id; }); real.putJoin(state.join); }
    else {
      state.list = state.list.filter(function (x) { return x.id !== id; }); real.putList(state.list);
      if (state.prefs.cur === id) { state.prefs.cur = ''; savePrefs(); }
    }
  }

  /* ---------------- the book on screen ---------------- */

  var pollTimer = null;
  function inside() { return Boolean(state.b && TABS.indexOf(state.view) >= 0); }
  function wantPoll() { return Boolean((inside() || (state.view === 'card' && state.hold)) && !state.demo && document.visibilityState === 'visible'); }
  function schedulePoll(ms) {
    clearTimeout(pollTimer);
    if (wantPoll()) pollTimer = setTimeout(poll, ms === undefined ? (state.view === 'card' ? POLL_CARD_MS : isOwner() ? POLL_MS : POLL_TILL_MS) : ms);
  }
  function path() { var b = state.b; return (b.role === 'owner' ? 'api/b/' : 'api/t/') + encodeURIComponent(b.id); }
  function keyHeader() { return state.b.role === 'till' && state.link ? { 'X-Chit-Link': state.link.k } : null; }
  function adopt(r) {
    state.b = r.b;
    if (r.cards) { state.cards = r.cards; state.sum = r.sum; state.recent = r.recent || []; }
    if (!state.demo) remember(r.b);
  }
  function reread(force) {
    if (!state.b || state.demo) return Promise.resolve();
    var id = state.b.id;
    return api('GET', path() + (force ? '' : '?since=' + encodeURIComponent(state.b.t)), null, keyHeader()).then(function (r) {
      if (!state.b || state.b.id !== id) return;
      var was = state.offline; state.offline = false;
      if (r.same) { if (was) redraw(); return; }
      adopt(r);
      if (!$('#sheet').hidden) state.stale = true; else redraw();
    }).catch(function (err) {
      if (err && err.status === 404) return gone(id);
      if (err instanceof TypeError && !state.offline) { state.offline = true; redraw(); }
    });
  }
  function poll() {
    if (!wantPoll()) return;
    (state.view === 'card' ? loadHeld(true) : reread()).then(function () { schedulePoll(); });
  }
  function gone(id) {
    if (state.b && state.b.id === id) {
      forgetLocal(id, state.b.role === 'till');
      state.b = null; state.link = null; closeSheet(true); go('home'); toast('That book isn’t here any more.', 4500);
    }
  }
  function show(r, tab) {
    adopt(r);
    var t = TABS.indexOf(tab) >= 0 ? tab : 'till';
    if (!isOwner() && (t === 'cards' || t === 'owed')) t = 'till';
    state.view = t; state.day = '';
    state.prefs.tab = t; savePrefs();
    history.replaceState(null, '', BASE + '#' + t);
    draw(); scrollTo(0, 0); schedulePoll();
  }
  function enter(id, tab) {
    state.demo = null; state.link = null; state.hold = null;
    return api('GET', 'api/b/' + encodeURIComponent(id)).then(function (r) { state.offline = false; show(r, tab); }).catch(function (err) {
      if (err && err.status === 404) { forgetLocal(id); state.view = 'home'; draw(); toast('That book isn’t here any more.', 4500); return; }
      state.view = 'home'; draw(); showError(err);
    });
  }
  /** The till's link: the key goes in a header, and comes out of the
   *  address bar as soon as it has been read. */
  function enterTill(link, tab) {
    state.demo = null; state.link = link; state.b = null; state.hold = null;
    history.replaceState(null, '', BASE + '#till');
    return api('GET', 'api/t/' + encodeURIComponent(link.id), null, { 'X-Chit-Link': link.k }).then(function (r) { state.offline = false; show(r, tab); }).catch(function (err) {
      if (err && err.status === 404) { forgetLocal(link.id, true); state.link = null; state.view = 'home'; history.replaceState(null, '', BASE + '#home'); draw(); toast('That link doesn’t open a till any more - ask the owner for a new one.', 6000); return; }
      state.link = null; state.view = 'home'; draw(); showError(err);
    });
  }
  function demoView() {
    var d = state.demo, owner = d.role === 'owner';
    state.b = C.bookView(d.book, owner ? 'owner' : 'till');
    if (owner) {
      state.cards = d.cards.map(C.light).sort(function (x, y) { return y.at - x.at || (x.code < y.code ? -1 : 1); });
      state.sum = C.summary(d.cards, d.book.tz); state.recent = C.recent(d.cards, 12);
    } else { state.cards = []; state.sum = null; state.recent = []; }
  }

  /* ---------------- the counter: sell, find, move money ----------------
   * Through the same doors the server has - or, in the example, run on the
   * made-up shop. Each resolves with the card as this side may see it. */

  function ctx(extra) {
    var c = { now: nowMs(), role: state.b.role, who: who() };
    if (extra) for (var k in extra) c[k] = extra[k];
    return c;
  }
  function demoCard(code) {
    var d = state.demo, hit = d.cards.filter(function (c) { return c.code === code; })[0];
    if (!hit) throw C.fail(404, 'No card with that code in this book. Check each character - there is no O, I, 0 or 1 in a code.');
    return hit;
  }
  function body(o) { if (!isOwner()) o.by = state.prefs.name; return o; }
  function doSell(sale) {
    if (state.demo) {
      return new Promise(function (resolve) {
        var d = state.demo, card = C.sell(d.book, sale, ctx({ code: C.newCode(dice) }));
        d.cards.push(card); d.book.n++; demoView(); resolve(C.cardView(card, state.b.role));
      });
    }
    C.sell(state.b, sale, ctx({ code: '22222222' }));
    return api('POST', path() + '/sell', body({ sale: sale }), keyHeader()).then(function (r) { state.offline = false; refresh(); return r.card; });
  }
  function doFind(raw) {
    var code = C.normCode(raw);
    if (!code) return Promise.reject(C.fail(400, 'A code is eight letters and numbers, like K7QF-M2XD. There is no O, I, 0 or 1 in one.'));
    if (state.demo) return new Promise(function (resolve) { resolve(C.cardView(demoCard(code), state.b.role)); });
    return api('POST', path() + '/find', body({ code: code }), keyHeader()).then(function (r) { state.offline = false; return r.card; });
  }
  function doCard(code, action) {
    if (state.demo) {
      return new Promise(function (resolve) {
        var d = state.demo, cur = demoCard(code), next = C.actCard(cur, action, ctx());
        d.cards[d.cards.indexOf(cur)] = next; demoView(); resolve(C.cardView(next, state.b.role));
      });
    }
    return api('POST', path() + '/card', body({ code: code, action: action }), keyHeader()).then(function (r) { state.offline = false; refresh(); return r.card; });
  }
  /** The owner's lists and totals follow every movement. */
  function refresh() { if (isOwner()) reread(true); }

  /* ---------------- routing ---------------- */

  function go(view) { history.pushState(null, '', BASE + '#' + view); route(); scrollTo(0, 0); }
  function route() {
    var h = location.hash.replace(/^#/, '');
    var link = C.parseTill(h);
    if (link) { enterTill(link); return; }
    var cl = C.parseCard(h);
    if (cl) { openCardLink(cl); return; }
    if (h === 'try') { if (!state.demo) startDemo(); else { state.view = 'till'; draw(); } return; }
    if (h === 'card' && state.hold) { state.view = 'card'; draw(); schedulePoll(); return; }
    if (state.b && TABS.indexOf(h) >= 0 && (isOwner() || h === 'till' || h === 'more')) { state.view = h; if (!state.demo) { state.prefs.tab = h; savePrefs(); } draw(); schedulePoll(); return; }
    clearTimeout(pollTimer);
    if (state.b && !state.demo && state.b.role === 'owner') { state.prefs.cur = ''; savePrefs(); }
    state.b = null; state.demo = null; state.link = null; state.hold = null;
    state.view = h === 'new' ? 'new' : 'home';
    draw();
  }

  /* ---------------- drawing ---------------- */

  function keepPlace(fn) { var y = scrollY; fn(); scrollTo(0, y); }
  function redraw() { keepPlace(draw); }
  function draw() {
    var main = $('#main'), b = state.b, tabs = inside();
    $('#tabbar').hidden = !tabs; $('#topnav').hidden = !tabs;
    $$('[data-tab]').forEach(function (el) {
      if (el.dataset.tab === state.view && tabs) el.setAttribute('aria-current', 'page'); else el.removeAttribute('aria-current');
      // The list of cards and what is owed are the owner's alone.
      el.hidden = Boolean(tabs && !isOwner() && (el.dataset.tab === 'cards' || el.dataset.tab === 'owed'));
    });
    main.className = 'wrap' + (state.view === 'new' || state.view === 'card' ? ' narrow' : '');
    var html;
    if (state.view === 'new') html = newHtml();
    else if (state.view === 'card' && state.hold) html = holderHtml();
    else if (tabs) html = headHtml() + (state.view === 'till' ? tillHtml() : state.view === 'cards' ? cardsHtml() : state.view === 'owed' ? owedHtml() : moreHtml());
    else html = homeHtml();
    main.innerHTML = html;
    if (state.view === 'new') wireNew();
    if (state.view === 'cards') wireSearch();
    document.title = (b && tabs ? b.shop + ' - ' : '') + 'Chit';
  }
  function ribbon() {
    if (state.demo) {
      var owner = state.demo.role === 'owner';
      return '<div class="ribbon"><b>An example with a made-up shop</b> - tap anything, nothing is sent. You are ' + (owner ? 'Nora, who owns it' : 'Eli, at the till with the shop’s link') + '. <span class="btn-row mt8"><button class="link-btn" type="button" data-act="demoswap">See it as ' + (owner ? 'Eli' : 'Nora') + '</button> <button class="link-btn" type="button" data-act="new">Start your own</button></span></div>';
    }
    if (state.offline) return '<div class="ribbon" role="status">You look offline. ' + esc(OFFLINE) + '</div>';
    return '';
  }
  function headHtml() {
    var b = state.b;
    return ribbon() + '<div class="g-head"><h1>' + esc(b.shop) + '</h1><p class="sub">' + (isOwner() ? 'Gift cards · ' + esc(b.host.name) + '’s book' : 'Gift cards · at the till' + (who() ? ': ' + esc(who()) : '')) + '</p></div>';
  }

  /* ---------------- a gift card, drawn ---------------- */

  function gcHtml(shop, terms, card, link, zone) {
    var off = card.status === 'void' || card.status === 'spent';
    return '<div class="gc' + (off ? ' off' : '') + '"><p class="shop">' + esc(shop) + ' · gift card</p>' +
      '<p class="k">' + (card.status === 'void' ? 'Cancelled' : 'Left on this card') + '</p><p class="bal">' + usd(card.bal) + '</p>' +
      '<p class="of">' + (card.bal === card.amt ? 'Unspent' : 'of ' + usd(card.amt)) + ' · sold ' + esc(C.dateWords(card.at, zone)) + '</p>' +
      (card.to || card.from ? '<p class="tofrom">' + (card.to ? 'To ' + esc(card.to) : '') + (card.to && card.from ? ' · ' : '') + (card.from ? 'From ' + esc(card.from) : '') + '</p>' : '') +
      (card.msg ? '<p class="msg">“' + esc(card.msg) + '”</p>' : '') +
      '<div class="foot"><div><p class="codek">Code</p><p class="code">' + esc(C.showCode(card.code)) + '</p></div>' +
      (QR && link ? '<div class="qrbox">' + QR.svg(link, 'This card’s own link') + '</div>' : '') + '</div>' +
      (terms ? '<p class="terms">' + esc(terms) + '</p>' : '') + '</div>';
  }
  function linkOf(code) { return state.demo ? HERE + '#try' : C.cardLink(HERE, state.b.id, code); }
  function movesHtml(card, zone, names) {
    return '<ul class="list">' + card.moves.slice().reverse().map(function (m) {
      return '<li><div class="item"><span class="grow"><span class="t">' + esc(C.MOVE[m.t] || m.t) + '</span><br><span class="s">' + esc(C.timeWords(m.at, zone)) + (names && m.by ? ' · ' + esc(m.by) : '') + '</span></span><span class="amt num">' + esc(C.moveAmt(m)) + '</span></div></li>';
    }).join('') + '</ul>';
  }

  /* ---------------- home and new ---------------- */

  function homeHtml() {
    function rows(title, list, act, sub) {
      return list.length ? '<section class="section"><h2>' + title + '</h2><ul class="list mt8">' + list.map(function (g, i) {
        return '<li><button class="item" type="button" data-act="' + act + '" data-n="' + i + '"><span class="grow"><span class="t">' + esc(g.title || 'A gift card') + '</span><br><span class="s">' + sub + '</span></span><span class="tag" aria-hidden="true">Open</span></button></li>';
      }).join('') + '</ul></section>' : '';
    }
    return '<section class="hero"><h1>Gift cards, without the system.</h1>' +
      '<p class="lede">For the shop whose gift cards are a pad of paper certificates and a notebook nobody trusts. Sell a card from your phone, look it up by its code, take $12.50 off it and know there is $37.50 left - and see, to the cent, what you still owe.</p>' +
      '<div class="btn-row"><button class="btn" type="button" data-act="new">Start my book</button><button class="btn ghost" type="button" data-act="demo">See a shop mid-December</button></div></section>' +
      rows('Your books', state.list, 'open', 'You started it') + rows('Tills on this phone', state.join, 'opentill', 'Opened from the shop’s link') + rows('Your gift cards', state.held, 'openheld', 'A card you were given') +
      '<section class="section"><h2>How it works</h2><ol class="steps">' +
      '<li><span class="n">1</span><div><h3>Sell a card</h3><p class="muted mb0">Pick an amount, add a name and a message if they like. The card gets a code and a link of its own - print it, or let the buyer send it on.</p></div></li>' +
      '<li><span class="n">2</span><div><h3>Take a bit at a time</h3><p class="muted mb0">Type the code or scan the card. See what is left, take what they are spending, and the balance is right on every phone at the counter - two tills can never spend the same money.</p></div></li>' +
      '<li><span class="n">3</span><div><h3>Know what you owe</h3><p class="muted mb0">Sold, spent and still owed, always adding up. What today’s till should show. A spreadsheet for the accountant.</p></div></li>' +
      '</ol></section>' +
      '<section class="section"><p class="small muted">' + esc(C.NO_EXPIRY) + '</p><p class="small muted">Free, with no sign-in and no app to install. ' + esc(NO_PAY) + ' ' + esc(PRIVACY) + ' ' + esc(C.NOT_ADVICE) + ' A book nobody touches for three years is deleted - download the spreadsheet before then.</p></section>';
  }
  function newHtml() {
    return '<h1>Start my book</h1><p class="lede mt8">No sign-in. This phone keeps the book; staff get a link of their own for the till.</p>' +
      '<form id="newForm" class="mt24" novalidate><label class="field"><span>Your first name</span><input class="input" name="name" maxlength="' + C.LIMITS.name + '" value="' + esc(state.prefs.name) + '" autocomplete="given-name" required></label>' +
      '<label class="field"><span>The shop’s name (it goes on every card)</span><input class="input" name="shop" maxlength="' + C.LIMITS.shop + '" placeholder="Tidewater Books" autocomplete="organization" required></label>' +
      '<label class="field"><span>The line printed on every card</span><input class="input" name="terms" maxlength="' + C.LIMITS.terms + '" value="' + esc(C.TERMS) + '" autocomplete="off"></label>' +
      '<div id="formErr"></div><button class="btn block" type="submit">Start the book</button></form>' +
      '<p class="small muted mt16">' + esc(C.NO_EXPIRY) + '</p><p class="small muted">' + esc(PRIVACY) + '</p>';
  }
  function zoneHere() { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch (e) { return 'UTC'; } }
  function wireNew() {
    var f = $('#newForm');
    f.addEventListener('submit', function (e) {
      e.preventDefault();
      var err = $('#formErr'), b = { name: f.name.value, shop: f.shop.value, terms: f.terms.value, tz: zoneHere() };
      try {
        if (!C.cleanName(b.name)) throw C.fail(400, 'Type your first name.');
        C.cleanBook(b);
      } catch (er) { showError(er, err); return; }
      var btn = $('button[type=submit]', f); btn.disabled = true;
      api('POST', 'api/books', b).then(function (r) {
        state.prefs.name = C.cleanName(b.name); savePrefs();
        state.link = null; state.hold = null; show(r, 'till'); syncMine();
        toast('Your book is open - sell the first card.', 4500);
      }).catch(function (er) { btn.disabled = false; showError(er, err); });
    });
  }

  /* ---------------- the till ---------------- */

  function recentHtml() {
    if (!state.recent.length) return '';
    return '<section class="section"><h2>Latest</h2><ul class="list mt8">' + state.recent.map(function (m) {
      return '<li><button class="item" type="button" data-act="card" data-code="' + m.code + '"><span class="grow"><span class="t">' + esc(C.MOVE[m.t] || m.t) + ' · <span class="codet">' + esc(C.showCode(m.code)) + '</span></span><br><span class="s">' + esc(C.timeWords(m.at, tz())) + (m.by ? ' · ' + esc(m.by) : '') + (m.to ? ' · for ' + esc(m.to) : '') + '</span></span><span class="amt num">' + esc(C.moveAmt(m)) + '</span></button></li>';
    }).join('') + '</ul></section>';
  }
  function tillHtml() {
    var html = '<div class="acts"><button class="act main" type="button" data-act="sell">' + I_SELL + '<b>Sell a card</b><span>Any amount from ' + usd(C.LIMITS.min) + ' to ' + usd(C.LIMITS.max) + '</span></button>' +
      '<button class="act" type="button" data-act="take">' + I_TAKE + '<b>Take a card</b><span>Type its code, see what is left</span></button></div>' +
      '<p class="small muted mt16">Scanning a card’s QR code with this phone’s camera opens it here, ready to take.</p>';
    if (isOwner()) {
      var d = state.sum ? state.sum.days[today()] : null;
      html += '<section class="section"><h2>Today</h2><p class="daysay">' + esc(C.dayText(d)) + '</p></section>' + recentHtml();
      if (!state.cards.length) html += '<section class="section"><p class="muted">No cards yet. Sell the first one above - then give staff their own link under More.</p></section>';
    } else {
      html += '<section class="section"><p class="muted">This phone is a till for ' + esc(state.b.shop) + ': it sells cards and takes them. The list of cards and what the shop owes stay with ' + esc(state.b.host.name) + '.</p></section>';
    }
    return html + '<p class="small muted mt24">' + esc(NO_PAY) + '</p>';
  }
  function segHtml(name, opts, cur, lbl) {
    return '<div class="field"><span id="' + name + 'Lbl">' + esc(lbl) + '</span><div class="seg" role="group" aria-labelledby="' + name + 'Lbl">' + opts.map(function (o) {
      return '<button type="button" data-act="seg" data-v="' + o[0] + '" aria-pressed="' + (o[0] === cur) + '">' + esc(o[1]) + '</button>';
    }).join('') + '</div><input type="hidden" name="' + name + '" value="' + esc(cur) + '"></div>';
  }
  /** The till asks who is there once, so every movement can say. */
  function needName(then) {
    if (state.demo || isOwner() || state.prefs.name) { then(); return; }
    sheet('<h2>Who is at the till?</h2><p class="muted">Your first name, so the book can say who sold or took each card.</p><form id="nForm" novalidate><label class="field"><span>Your first name</span><input class="input" name="name" maxlength="' + C.LIMITS.name + '" autocomplete="given-name" required></label><div id="formErr"></div><button class="btn block" type="submit">Carry on</button></form>', function (root) {
      onSubmit(root, 'nForm', function (f) {
        var n = C.cleanName(f.name.value);
        if (!n) { showError(new Error('Type your first name.'), $('#formErr')); return; }
        state.prefs.name = n; savePrefs(); closeSheet(true); redraw(); then();
      });
    });
  }
  function sellSheet() {
    sheet('<h2>Sell a card</h2><form id="sForm" novalidate><div class="field"><span id="amtLbl">How much?</span><div class="picks" role="group" aria-labelledby="amtLbl">' + C.PRESETS.map(function (c) {
      return '<button class="gbtn" type="button" data-act="amtpick" data-c="' + C.plain(c) + '" aria-pressed="false">' + usd(c) + '</button>';
    }).join('') + '</div><input class="input money" name="amt" inputmode="decimal" placeholder="Another amount" autocomplete="off" aria-label="The amount in dollars"></div>' +
      segHtml('pay', C.PAYS, 'card', 'How are they paying?') +
      '<div class="two"><label class="field"><span>To (optional)</span><input class="input" name="to" maxlength="' + C.LIMITS.who + '" autocomplete="off"></label><label class="field"><span>From (optional)</span><input class="input" name="from" maxlength="' + C.LIMITS.who + '" autocomplete="off"></label></div>' +
      '<label class="field"><span>A message on the card (optional)</span><input class="input" name="msg" maxlength="' + C.LIMITS.msg + '" autocomplete="off"></label>' +
      '<div id="formErr"></div><button class="btn block" type="submit">Sell the card</button></form><p class="small muted mt16">' + esc(NO_PAY) + ' First names only - no phone numbers or emails.</p>', function (root) {
      var f = onSubmit(root, 'sForm', function (form) {
        var sale = { amt: form.amt.value.trim(), pay: form.pay.value, to: form.to.value, from: form.from.value, msg: form.msg.value };
        var btn = $('button[type=submit]', form), p;
        try { C.cleanSale(sale); p = doSell(sale); } catch (err) { showError(err, $('#formErr')); return; }
        btn.disabled = true;
        p.then(function (card) { soldSheet(card); say('Sold: a ' + usd(card.amt) + ' card.'); if (state.demo) redraw(); })
          .catch(function (err) { btn.disabled = false; showError(err, $('#formErr')); });
      });
      f.amt.addEventListener('input', function () { $$('.gbtn', f).forEach(function (b) { b.setAttribute('aria-pressed', String(b.dataset.c === f.amt.value.trim())); }); });
    });
  }
  function shareBtns(code) {
    return '<div class="btn-row noprint"><button class="btn" type="button" data-act="printcard" data-code="' + code + '">Print the card</button><button class="btn ghost" type="button" data-act="sharecard" data-code="' + code + '">Share its link</button><button class="btn ghost" type="button" data-act="copycard" data-code="' + code + '">Copy its link</button></div>';
  }
  var shown = null; // the card in the open sheet, for printing and sharing
  function soldSheet(card) {
    shown = card;
    sheet('<h2>Sold - ' + usd(card.amt) + '</h2><p class="muted">Print it, or let the buyer scan the code below to take the card’s link with them. Whoever holds the link or the code can spend the card.</p>' +
      gcHtml(state.b.shop, state.b.terms, card, linkOf(card.code), tz()) + shareBtns(card.code) +
      '<button class="btn ghost block" type="button" data-act="closesheet">Done</button><p class="small muted mt16">' + esc(NO_PAY) + '</p>');
  }
  function takeSheet() {
    sheet('<h2>Take a card</h2><p class="muted">Type the code on the card.</p><form id="fForm" class="codeform" novalidate><input class="input code" name="code" maxlength="12" placeholder="K7QF-M2XD" autocomplete="off" autocapitalize="characters" spellcheck="false" aria-label="The card’s code" required><button class="btn" type="submit">Find</button></form><div id="formErr"></div>' +
      '<p class="small muted mt16">Eight letters and numbers - there is no O, I, 0 or 1 in a code. Or scan the card’s QR code with this phone’s camera.</p>', function (root) {
      var f = onSubmit(root, 'fForm', function (form) {
        doFind(form.code.value).then(cardSheet).catch(function (err) { showError(err, $('#formErr')); });
      });
      setTimeout(function () { try { f.code.focus(); } catch (e) { /* ignore */ } }, 60);
    });
  }
  function openCard(code) { doFind(code).then(cardSheet).catch(function (err) { showError(err); }); }
  function cardSheet(card) {
    shown = card;
    var live = card.bal > 0 && card.status !== 'void', owner = isOwner(), now = state.demo ? D.NOW + state.tick * 1000 : Date.now();
    var html = '<h2>' + esc(C.showCode(card.code)) + '</h2>' + gcHtml(state.b.shop, '', card, linkOf(card.code), tz());
    if (card.void) html += '<p class="caution">Cancelled ' + esc(C.timeWords(card.void.at, tz())) + ' by ' + esc(card.void.by) + ': ' + esc(card.void.why) + '. ' + usd(card.void.c) + ' was on it.</p>';
    if (live) {
      html += '<form id="uForm" novalidate><label class="field"><span>How much are they spending?</span><input class="input money" name="c" inputmode="decimal" placeholder="0.00" autocomplete="off" required></label>' +
        '<div id="formErr"></div><div class="btn-row"><button class="btn" type="submit">Take it off the card</button><button class="btn ghost" type="button" data-act="useall" data-c="' + C.plain(card.bal) + '">All ' + usd(card.bal) + '</button></div></form>';
    } else if (!card.void) html += '<p class="muted">Nothing is left on this card.</p><div id="formErr"></div>';
    else html += '<div id="formErr"></div>';
    html += '<h3>Every movement</h3>' + movesHtml(card, tz(), true);
    var more = '';
    if (C.canUndo(card, state.b.role, now)) more += '<button class="btn small ghost" type="button" data-act="undo" data-code="' + card.code + '">Take back the last ' + usd(C.lastMove(card).c) + '</button>';
    more += '<button class="btn small ghost" type="button" data-act="printcard" data-code="' + card.code + '">Print</button><button class="btn small ghost" type="button" data-act="sharecard" data-code="' + card.code + '">Share its link</button>';
    if (owner) more += '<button class="btn small ghost" type="button" data-act="editcard" data-code="' + card.code + '">Names and message</button>' +
      (card.void ? '<button class="btn small ghost" type="button" data-act="restore" data-code="' + card.code + '">Un-cancel it</button>' : '<button class="btn small danger" type="button" data-act="void" data-code="' + card.code + '">Cancel this card</button>');
    html += '<div class="btn-row mt16 noprint">' + more + '</div>';
    sheet(html, function (root) {
      if (!live) return;
      var f = onSubmit(root, 'uForm', function (form) {
        var btn = $('button[type=submit]', form), c;
        try { c = C.cents(form.c.value.trim(), 'The amount to take'); if (c <= 0) throw C.fail(400, 'How much are they spending?'); } catch (err) { showError(err, $('#formErr')); return; }
        btn.disabled = true;
        // One id for this tap: sent twice (a slow connection), it takes once.
        doCard(card.code, { t: 'use', c: C.plain(c), n: C.newId(dice, 10, '') }).then(function (after) { tookSheet(after, c); })
          .catch(function (err) {
            btn.disabled = false; showError(err, $('#formErr'));
            if (err && err.status === 409) doFind(card.code).then(function (fresh) { if (fresh.bal !== card.bal) cardSheet(fresh); }).catch(function () { /* the message stands */ });
          });
      });
      setTimeout(function () { try { f.c.focus(); } catch (e) { /* ignore */ } }, 60);
    });
  }
  function tookSheet(card, c) {
    shown = card;
    var msg = 'Took ' + usd(c) + '. ' + (card.bal ? usd(card.bal) + ' left on the card.' : 'Nothing left - the card is spent.');
    sheet('<h2>Done</h2><div class="took"><div class="ok">' + TICK + '</div><p class="big">Took ' + usd(c) + '</p><p class="left">' + (card.bal ? usd(card.bal) + ' left on card ' + esc(C.showCode(card.code)) : 'Nothing left - card ' + esc(C.showCode(card.code)) + ' is spent') + '</p></div><div id="formErr"></div>' +
      '<button class="btn block" type="button" data-act="closesheet">Done</button><button class="btn ghost block" type="button" data-act="undo" data-code="' + card.code + '">That was a mistake - take it back</button>');
    say(msg); if (state.demo) state.stale = true;
  }
  function voidSheet(code) {
    sheet('<h2>Cancel this card</h2><p class="muted">What is left on it comes off what you owe, and the card stops working at the till. It stays in the book, marked cancelled, and can be un-cancelled.</p><form id="vForm" novalidate><label class="field"><span>Why?</span><input class="input" name="why" maxlength="' + C.LIMITS.why + '" placeholder="Refunded / lost and replaced / sold by mistake" autocomplete="off" required></label><div id="formErr"></div><button class="btn block" type="submit">Cancel the card</button></form>', function (root) {
      onSubmit(root, 'vForm', function (f) {
        doCard(code, { t: 'void', why: f.why.value }).then(function (card) { cardSheet(card); toast('Cancelled.'); if (state.demo) state.stale = true; }).catch(function (err) { showError(err, $('#formErr')); });
      });
    });
  }
  function editSheet(card) {
    sheet('<h2>Names and message</h2><form id="eForm" novalidate><div class="two"><label class="field"><span>To</span><input class="input" name="to" maxlength="' + C.LIMITS.who + '" value="' + esc(card.to) + '" autocomplete="off"></label><label class="field"><span>From</span><input class="input" name="from" maxlength="' + C.LIMITS.who + '" value="' + esc(card.from) + '" autocomplete="off"></label></div>' +
      '<label class="field"><span>The message</span><input class="input" name="msg" maxlength="' + C.LIMITS.msg + '" value="' + esc(card.msg) + '" autocomplete="off"></label><div id="formErr"></div><button class="btn block" type="submit">Save</button></form>', function (root) {
      onSubmit(root, 'eForm', function (f) {
        var p;
        try { p = doCard(card.code, { t: 'edit', to: f.to.value, from: f.from.value, msg: f.msg.value }); } catch (err) { showError(err, $('#formErr')); return; }
        p.then(function (next) { cardSheet(next); toast('Saved.'); if (state.demo) state.stale = true; }).catch(function (err) { showError(err, $('#formErr')); });
      });
    });
  }

  /* ---------------- every card (the owner's) ---------------- */

  var FILTERS = [['live', 'With money on'], ['spent', 'Spent'], ['void', 'Cancelled'], ['all', 'All']];
  function matches(c) {
    var f = state.filter;
    if (f === 'live' && !(c.status === 'full' || c.status === 'part')) return false;
    if (f === 'spent' && c.status !== 'spent') return false;
    if (f === 'void' && c.status !== 'void') return false;
    var q = state.q.trim().toLowerCase(); if (!q) return true;
    var code = q.toUpperCase().replace(/[\s-]/g, '');
    return (code && c.code.indexOf(code) >= 0) || c.to.toLowerCase().indexOf(q) >= 0 || c.from.toLowerCase().indexOf(q) >= 0;
  }
  function cardRow(c) {
    var off = c.status === 'spent' || c.status === 'void';
    return '<li class="row' + (off ? ' off' : '') + '"><button class="item" type="button" data-act="card" data-code="' + c.code + '"><span class="grow"><span class="t"><span class="codet">' + esc(C.showCode(c.code)) + '</span>' + (c.to ? ' · ' + esc(c.to) : '') + '</span><br><span class="s">Sold ' + esc(C.dateWords(c.at, tz())) + (c.from ? ' · from ' + esc(c.from) : '') + '</span></span>' +
      '<span class="amt num">' + usd(c.bal) + '<small>' + (c.status === 'full' ? 'unspent' : c.status === 'void' ? 'cancelled' : 'of ' + usd(c.amt)) + '</small></span></button></li>';
  }
  function cardListHtml() {
    var rows = state.cards.filter(matches);
    if (!rows.length) return '<p class="muted quietline">' + (state.cards.length ? 'No card matches that.' : 'No cards yet - sell the first one from the Till tab.') + '</p>';
    return '<ul class="list">' + rows.slice(0, 200).map(cardRow).join('') + '</ul>' + (rows.length > 200 ? '<p class="small muted quietline">Showing the newest 200 of ' + rows.length + ' - search by code or name to find the rest.</p>' : '');
  }
  function cardsHtml() {
    return '<label class="field search"><span>Find a card - its code, or a name on it</span><input class="input" id="q" type="search" value="' + esc(state.q) + '" autocomplete="off" spellcheck="false"></label>' +
      '<div class="seg" role="group" aria-label="Which cards">' + FILTERS.map(function (f) { return '<button type="button" data-act="filter" data-v="' + f[0] + '" aria-pressed="' + (f[0] === state.filter) + '">' + f[1] + '</button>'; }).join('') + '</div>' +
      '<div id="cardList" class="mt16" aria-live="polite">' + cardListHtml() + '</div>';
  }
  function wireSearch() {
    var q = $('#q'); if (!q) return;
    q.addEventListener('input', function () { state.q = q.value; $('#cardList').innerHTML = cardListHtml(); });
  }

  /* ---------------- what the shop owes (the owner's) ---------------- */

  function owedHtml() {
    var s = state.sum || C.summary([], tz()), day = state.day || today(), d = s.days[day];
    var html = '<section class="card sum" aria-label="What you owe"><p class="k">You owe, in goods</p><p class="v">' + usd(s.owed) + '</p>' +
      '<p class="s">' + (s.live ? 'Across ' + plural(s.live, 'card') + ' with money on ' + (s.live === 1 ? 'it' : 'them') + '.' : 'No card has money on it.') + '</p>' +
      '<p class="eq">Sold ' + usd(s.sold) + ' = spent ' + usd(s.redeemed) + ' + cancelled ' + usd(s.voided) + ' + still owed ' + usd(s.owed) + '</p></section>' +
      '<dl class="figs"><div><dt>Cards sold</dt><dd>' + s.n + '</dd></div><div><dt>Spent up</dt><dd>' + s.spent + '</dd></div><div><dt>Cancelled</dt><dd>' + s.void + '</dd></div></dl>';
    html += '<section class="section"><h2>The till, day by day</h2><div class="daynav"><button class="btn small ghost" type="button" data-act="day" data-by="-1" aria-label="The day before">Earlier</button><span class="d">' + esc(C.dayWords(day)) + (day === today() ? ' · today' : '') + '</span><button class="btn small ghost" type="button" data-act="day" data-by="1" aria-label="The day after"' + (day >= today() ? ' disabled' : '') + '>Later</button></div>' +
      '<p class="daysay" role="status">' + esc(C.dayText(d)) + '</p><p class="small muted mt8">Check it against your till’s own report for the day: gift cards sold, and gift cards taken as payment.</p></section>';
    if (s.oldest.length) {
      html += '<section class="section"><h2>Longest unspent</h2><p class="small muted">Money you were paid a while ago and still owe. It does not expire.</p><ul class="list">' + s.oldest.map(cardRow).join('') + '</ul></section>';
    }
    html += '<section class="section"><h2>For the accountant</h2><p class="muted">Two spreadsheets: every card with what is left on it, and every movement with who made it.</p><div class="btn-row"><button class="btn ghost" type="button" data-act="csv" data-which="cards">Download the cards</button><button class="btn ghost" type="button" data-act="csv" data-which="moves">Download every movement</button></div>' +
      '<p class="small muted mt16">' + esc(C.NOT_ADVICE) + '</p></section>';
    return html;
  }
  function download(name, text) {
    var a = document.createElement('a'), url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
    a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
  }
  function csvOut(which) {
    var get = state.demo ? Promise.resolve({ cards: state.demo.cards.map(function (c) { return C.cardView(c, 'owner'); }) }) : api('GET', path() + '/export');
    get.then(function (r) {
      var slug = state.b.shop.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'shop';
      if (which === 'moves') download(slug + '-gift-card-movements.csv', C.movesCsv(r.cards, tz()));
      else download(slug + '-gift-cards.csv', C.cardsCsv(r.cards, tz()));
      toast('Downloaded.');
    }).catch(function (err) { showError(err); });
  }

  /* ---------------- more ---------------- */

  function shareLink() { return state.demo ? HERE + '#try' : C.tillLink(HERE, state.b.id, state.b.share); }
  function moreHtml() {
    var b = state.b, owner = isOwner();
    return (owner ? '<section class="section"><div class="section-title"><h2>A link for the till</h2></div>' +
      '<p class="muted">One link for your staff. A phone that opens it can sell a card, find one by its code and take money off it - under the first name of whoever is using it. It cannot list your cards, cancel one, or see what you owe.</p>' +
      '<div class="btn-row"><button class="btn" type="button" data-act="copylink">Copy the link</button><button class="btn ghost" type="button" data-act="sharelink">Share</button><button class="btn ghost" type="button" data-act="qr">Show a QR code</button></div>' +
      '<p class="quietline small muted">Nothing is sent to anyone - you send the link yourself. Someone left? <button class="link-btn" type="button" data-act="relink">Replace the link</button> and the old one stops at once.</p></section>'
      : '<section class="section"><h2>This phone is a till</h2><p class="muted">' + esc(b.host.name) + ' started this book and sent the till’s link. Everything sold or taken here is recorded under your first name.</p>' +
        '<ul class="list"><li><div class="item"><span class="grow"><span class="s">At the till</span><br>' + (who() ? esc(who()) : 'Nobody yet') + '</span><button class="btn small ghost" type="button" data-act="rename">Change</button></div></li></ul>' +
        (state.demo ? '' : '<div class="btn-row mt16"><button class="btn danger" type="button" data-act="forgettill">Take this till off this phone</button></div>') + '</section>') +
      '<section class="section"><div class="section-title"><h2>Details</h2>' + (owner ? '<button class="btn small ghost" type="button" data-act="details">Edit</button>' : '') + '</div><ul class="list">' +
      '<li><div class="item"><span class="grow"><span class="s">The shop</span><br>' + esc(b.shop) + '</span></div></li>' +
      '<li><div class="item"><span class="grow"><span class="s">On every card</span><br>' + (b.terms ? esc(b.terms) : 'Nothing') + '</span></div></li>' +
      '<li><div class="item"><span class="grow"><span class="s">Days are counted in</span><br>' + esc(b.tz.replace(/_/g, ' ')) + ' time</span></div></li>' +
      '<li><div class="item"><span class="grow"><span class="s">Started by</span><br>' + esc(b.host.name) + (owner ? ' - on this phone' + (signedIn() ? ' and your account' : '') : '') + '</span></div></li></ul>' +
      (!owner || signedIn() || state.demo ? '' : '<p class="muted">Only this phone can open the whole book. <button class="link-btn" type="button" data-act="account">Sign in (free)</button> to open it on your other phone too - worth doing before this one is lost.</p>') + '</section>' +
      (owner ? '<section class="section"><h2>Delete</h2><p class="muted">Deleting the book deletes every card in it: codes stop working and what is owed can no longer be looked up. Download the spreadsheets first.</p><div class="btn-row"><button class="btn danger" type="button" data-act="delete">Delete this book</button></div></section>' : '') +
      '<section class="section"><p class="small muted">' + esc(C.NO_EXPIRY) + '</p><p class="small muted">' + esc(NO_PAY) + ' ' + esc(PRIVACY) + ' ' + esc(C.NOT_ADVICE) + ' A book nobody touches for three years is deleted - download the spreadsheet before then.</p></section>';
  }
  function detailsSheet() {
    var b = state.b;
    sheet('<h2>Details</h2><form id="dForm" novalidate><label class="field"><span>The shop’s name</span><input class="input" name="shop" maxlength="' + C.LIMITS.shop + '" value="' + esc(b.shop) + '" autocomplete="off" required></label>' +
      '<label class="field"><span>The line printed on every card</span><input class="input" name="terms" maxlength="' + C.LIMITS.terms + '" value="' + esc(b.terms) + '" autocomplete="off"></label>' +
      '<div id="formErr"></div><button class="btn block" type="submit">Save</button></form><p class="small muted mt16">Days are counted in ' + esc(b.tz.replace(/_/g, ' ')) + ' time' + (zoneHere() !== b.tz && !state.demo ? ' - <button class="link-btn" type="button" data-act="usezone">use this phone’s (' + esc(zoneHere().replace(/_/g, ' ')) + ')</button>' : '') + '.</p>', function (root) {
      onSubmit(root, 'dForm', function (f) { bookAct({ t: 'details', shop: f.shop.value, terms: f.terms.value }, 'Saved.'); });
    });
  }
  /** A change to the book itself (the owner's). */
  function bookAct(action, okMsg) {
    var p;
    if (state.demo) {
      try { var d = state.demo; d.book = C.patch(d.book, C.actBook(d.book, action, { role: 'owner', keys: [C.newId(dice, 22, '')] })); demoView(); p = Promise.resolve(); } catch (err) { showError(err, $('#formErr')); return; }
    } else {
      try { C.actBook(state.b, action, { role: 'owner', keys: ['k'.repeat(22)] }); } catch (err) { showError(err, $('#formErr')); return; }
      p = api('POST', path() + '/act', { action: action }).then(function (r) { state.b = r.b; remember(r.b); });
    }
    p.then(function () { closeSheet(); redraw(); if (okMsg) { toast(okMsg); say(okMsg); } }).catch(function (err) { showError(err, $('#formErr')); });
  }
  function qrSheet() {
    if (state.demo) { toast(DEMO_OFF); return; }
    sheet('<h2>The till’s link</h2><p class="muted">Point the till phone’s camera at it. It opens the till for ' + esc(state.b.shop) + ' - show it only to your staff.</p>' + (QR ? '<div class="qrbox">' + QR.svg(shareLink(), 'A link to this shop’s till') + '</div>' : ''));
  }

  /* ---------------- a holder's card ---------------- */

  function rememberHeld(h) {
    state.held = [{ id: h.id, code: h.code, title: h.shop }].concat(state.held.filter(function (x) { return !(x.id === h.id && x.code === h.code); }));
    real.putCards(state.held); state.held = real.getCards();
  }
  function loadHeld(quiet) {
    var h = state.hold; if (!h) return Promise.resolve();
    return api('GET', 'api/c/' + encodeURIComponent(h.id), null, { 'X-Chit-Card': h.code }).then(function (r) {
      if (state.hold !== h) return;
      var moved = !h.card || h.card.bal !== r.card.bal || h.card.moves.length !== r.card.moves.length || state.offline;
      h.shop = r.shop; h.terms = r.terms; h.tz = r.tz; h.card = r.card; state.offline = false;
      rememberHeld(h);
      if (moved || !quiet) redraw();
    }).catch(function (err) {
      if (state.hold !== h) return;
      if (err && err.status === 404) {
        state.held = state.held.filter(function (x) { return !(x.id === h.id && x.code === h.code); }); real.putCards(state.held);
        state.hold = null; state.view = 'home'; history.replaceState(null, '', BASE + '#home'); draw(); toast(err.message, 6000); return;
      }
      if (err instanceof TypeError) { if (!state.offline) { state.offline = true; redraw(); } return; }
      if (!quiet) showError(err);
    });
  }
  /** A card's own link. On a phone that runs this shop's book or till it
   *  opens the card at the counter, ready to take; anywhere else it is the
   *  holder's view. The code comes out of the address bar at once. */
  function openCardLink(cl) {
    var mine = state.list.filter(function (x) { return x.id === cl.id; })[0], till = state.join.filter(function (x) { return x.id === cl.id; })[0];
    if (mine || till) {
      history.replaceState(null, '', BASE + '#till');
      var ready = state.b && state.b.id === cl.id && !state.demo ? Promise.resolve() : (mine ? enter(cl.id, 'till') : enterTill({ id: till.id, k: till.k }, 'till'));
      ready.then(function () { if (state.b && state.b.id === cl.id) { state.view = 'till'; draw(); needName(function () { openCard(cl.code); }); } });
      return;
    }
    clearTimeout(pollTimer);
    state.b = null; state.demo = null; state.link = null;
    state.hold = { id: cl.id, code: cl.code, shop: '', terms: '', tz: 'UTC', card: null };
    state.view = 'card';
    history.replaceState(null, '', BASE + '#card');
    draw(); scrollTo(0, 0);
    loadHeld().then(function () { schedulePoll(); });
  }
  function holderHtml() {
    var h = state.hold;
    if (!h.card) return ribbon() + '<p class="muted mt24" role="status">Opening your card…</p>';
    var c = h.card, link = C.cardLink(HERE, h.id, h.code);
    return ribbon() + '<h1 class="vh">Your gift card for ' + esc(h.shop) + '</h1>' + gcHtml(h.shop, h.terms, c, link, h.tz) +
      '<p class="lede">' + (c.status === 'void' ? 'This card was cancelled by the shop - ask them about it.' : c.bal ? 'Show this at the till - the code, or the square to scan. Spend it all at once or a bit at a time.' : 'This card is spent. Thank you for shopping at ' + esc(h.shop) + '.') + '</p>' +
      '<div class="btn-row noprint"><button class="btn ghost" type="button" data-act="copyheld">Copy this card’s link</button><button class="btn ghost" type="button" data-act="print">Print</button></div>' +
      '<section class="section"><h2>What has happened on it</h2>' + movesHtml(c, h.tz, false) + '</section>' +
      '<section class="section"><p class="small muted">Keep this link to yourself: whoever has the link or the code can spend the card. ' + esc(C.NO_EXPIRY) + ' This page is kept by Chit for ' + esc(h.shop) + '; the shop decides everything about the card.</p></section>';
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
    s.hidden = true; $('#sheetBack').hidden = true; s.innerHTML = ''; shown = null;
    document.body.classList.remove('sheet-open');
    // Something moved while the sheet was open.
    if (state.stale) { state.stale = false; if (inside()) redraw(); }
    if (!quiet && lastFocus && lastFocus.focus && document.body.contains(lastFocus)) try { lastFocus.focus({ preventScroll: true }); } catch (e) { /* ignore */ }
  }
  $('#sheetBack').addEventListener('click', function () { closeSheet(); });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !$('#sheet').hidden) closeSheet(); });
  function onSubmit(root, id, fn) { var f = $('#' + id, root); f.addEventListener('submit', function (e) { e.preventDefault(); fn(f); }); return f; }

  /* ---------------- sharing and printing ---------------- */

  function copy(text, ok) {
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(function () { toast(ok); }, function () { toast('Could not copy - select it and copy by hand.', 5000); });
    else toast('Could not copy - select it and copy by hand.', 5000);
  }
  function shareOut(text) {
    if (navigator.share) navigator.share({ text: text }).catch(function () { /* closed */ });
    else copy(text, 'Copied.');
  }
  /** Print one gift card: only the card, on white. */
  function printCard(card) {
    $('#print').innerHTML = gcHtml(state.b.shop, state.b.terms, card, linkOf(card.code), tz());
    document.body.classList.add('pc');
    window.print();
  }
  window.addEventListener('afterprint', function () { document.body.classList.remove('pc'); $('#print').innerHTML = ''; });
  function withShown(code, fn) {
    if (shown && shown.code === code) fn(shown); else doFind(code).then(fn).catch(function (err) { showError(err); });
  }

  /* ---------------- the example ---------------- */

  function startDemo(role) {
    clearTimeout(pollTimer);
    var d = D.build();
    state.demo = { book: d.book, cards: d.cards, role: role || 'owner' }; state.link = null; state.hold = null; state.tick = 0; state.offline = false;
    state.q = ''; state.filter = 'live'; state.day = '';
    demoView();
    state.view = 'till';
    history.replaceState(null, '', BASE + '#try');
    draw(); scrollTo(0, 0);
  }
  /** The same example from the other side - what was tapped so far stays. */
  function swapDemo() {
    state.demo.role = state.demo.role === 'owner' ? 'till' : 'owner';
    closeSheet(true); demoView(); state.view = 'till'; draw(); scrollTo(0, 0);
  }

  /* ---------------- the account (only for your own second phone) ---------------- */

  function loadMe() {
    return api('GET', 'api/me').then(function (me) { state.me = me; drawTop(); return me; })
      .catch(function () { state.me = { signedIn: false }; drawTop(); return state.me; });
  }
  function drawTop() { $('#acct').textContent = signedIn() ? 'Account' : 'Sign in'; }
  /** Signed in: keep the books this phone started on the account, and
   *  bring the account's to this phone. */
  function syncMine() {
    if (!signedIn() || !state.me.keep) return Promise.resolve();
    var chain = Promise.resolve();
    state.list.forEach(function (g) { chain = chain.then(function () { return api('POST', 'api/b/' + encodeURIComponent(g.id) + '/keep').catch(function () { /* gone, or not ours */ }); }); });
    return chain.then(function () { return api('GET', 'api/mine'); }).then(function (r) {
      var have = {}; state.list.forEach(function (g) { have[g.id] = 1; });
      (r.list || []).forEach(function (g) { if (!have[g.id]) state.list.push(g); });
      real.putList(state.list); state.list = real.getList();
      if (state.view === 'home') keepPlace(draw);
    }).catch(function () { /* the phone's own list stands */ });
  }
  var FREE_LINE = 'Chit is free with no account, and neither your staff nor your customers ever need one. A free account does one thing: the books you start open on your other phone. One account works across every app on this site.';
  function openAccount() {
    var mode = 'register';
    function draw2(root) {
      $('.body', root).innerHTML =
        '<h2>' + (mode === 'register' ? 'Create a free account' : 'Welcome back') + '</h2><p class="muted">' + esc(FREE_LINE) + '</p>' +
        '<form id="authForm"><label class="field"><span>Your email (for your account only - never shown to staff or customers)</span><input class="input" name="email" type="email" autocomplete="email" required></label>' +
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
    sheet('<h2>Account</h2><p class="small muted">' + esc(state.me.email) + '</p><p class="small">The books you start are filed on this account, so they open on your other phone when you sign in there. Staff and customers never see this address.</p>' +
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
    var a = el.dataset.act, code = el.dataset.code, b = state.b;
    if (a === 'home') { e.preventDefault(); closeSheet(true); go('home'); }
    else if (a === 'tab') { if (b) { closeSheet(true); if (state.demo) { state.view = el.dataset.tab; draw(); scrollTo(0, 0); } else go(el.dataset.tab); } }
    else if (a === 'closesheet') closeSheet();
    else if (a === 'account') { if (signedIn()) openAccountSheet(); else openAccount(); }
    else if (a === 'new') go('new');
    else if (a === 'demo') startDemo();
    else if (a === 'demoswap') swapDemo();
    else if (a === 'open') { var g = state.list[Number(el.dataset.n)]; if (g) enter(g.id); }
    else if (a === 'opentill') { var m = state.join[Number(el.dataset.n)]; if (m) enterTill({ id: m.id, k: m.k }); }
    else if (a === 'openheld') { var hc = state.held[Number(el.dataset.n)]; if (hc) openCardLink({ id: hc.id, code: hc.code }); }
    else if (a === 'seg') { pressIn(el); $('input[type=hidden]', el.closest('.field')).value = el.dataset.v; }
    else if (a === 'amtpick') { var sf = el.closest('form'); sf.amt.value = el.dataset.c; pressIn(el); }
    else if (a === 'sell') needName(sellSheet);
    else if (a === 'take') needName(takeSheet);
    else if (a === 'card') openCard(code);
    else if (a === 'useall') { var uf = el.closest('form'); uf.c.value = el.dataset.c; uf.c.focus(); }
    else if (a === 'undo') {
      doCard(code, { t: 'undo' }).then(function (card) { cardSheet(card); var msg = 'Taken back - ' + usd(card.bal) + ' on the card again.'; toast(msg); say(msg); if (state.demo) state.stale = true; }).catch(function (err) { showError(err, $('#formErr')); });
    }
    else if (a === 'void') voidSheet(code);
    else if (a === 'restore') { if (confirm('Un-cancel this card? What was on it goes back on.')) doCard(code, { t: 'restore' }).then(function (card) { cardSheet(card); toast('The card works again.'); if (state.demo) state.stale = true; }).catch(function (err) { showError(err, $('#formErr')); }); }
    else if (a === 'editcard') withShown(code, editSheet);
    else if (a === 'printcard') withShown(code, printCard);
    else if (a === 'sharecard') { if (state.demo) toast(DEMO_OFF); else withShown(code, function (card) { shareOut(C.cardText(b, card, linkOf(card.code))); }); }
    else if (a === 'copycard') { if (state.demo) toast(DEMO_OFF); else copy(linkOf(code), 'Link copied - whoever has it has the card.'); }
    else if (a === 'copyheld') { if (state.hold) copy(C.cardLink(HERE, state.hold.id, state.hold.code), 'Link copied - keep it to yourself.'); }
    else if (a === 'print') window.print();
    else if (a === 'filter') { state.filter = el.dataset.v; pressIn(el); $('#cardList').innerHTML = cardListHtml(); }
    else if (a === 'day') { state.day = C.dayShift(state.day || today(), Number(el.dataset.by)); if (state.day > today()) state.day = today(); redraw(); var again = $('[data-act="day"][data-by="' + el.dataset.by + '"]:not([disabled])') || $('[data-act="day"]'); if (again) try { again.focus({ preventScroll: true }); } catch (er) { /* ignore */ } }
    else if (a === 'csv') csvOut(el.dataset.which);
    else if (a === 'details') detailsSheet();
    else if (a === 'usezone') bookAct({ t: 'details', shop: b.shop, tz: zoneHere() }, 'Days now follow this phone’s time zone.');
    else if (a === 'rename') { state.prefs.name = ''; needName(function () { toast('Thanks, ' + state.prefs.name + '.'); }); }
    else if (a === 'forgettill') { if (confirm('Take this till off this phone? You will need the link again to put it back.')) { forgetLocal(b.id, true); state.b = null; state.link = null; go('home'); } }
    else if (a === 'copylink') { if (state.demo) toast(DEMO_OFF); else copy(shareLink(), 'Link copied - send it to your staff.'); }
    else if (a === 'sharelink') { if (state.demo) toast(DEMO_OFF); else shareOut(shareLink()); }
    else if (a === 'qr') qrSheet();
    else if (a === 'relink') { if (state.demo) toast(DEMO_OFF); else if (confirm('Replace the till’s link? Every phone using the old one stops at once.')) bookAct({ t: 'relink' }, 'New link made - send it to your staff.'); }
    else if (a === 'delete') {
      if (state.demo) { toast(DEMO_OFF); return; }
      var owed = state.sum ? state.sum.owed : 0;
      if (confirm((owed ? 'You still owe ' + usd(owed) + ' on ' + plural(state.sum.live, 'card') + '. ' : '') + 'Delete this book and every card in it, for good? Codes and links stop working.')) api('DELETE', 'api/b/' + encodeURIComponent(b.id)).then(function () { forgetLocal(b.id); state.b = null; go('home'); toast('Deleted.'); }).catch(function (er) { showError(er); });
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
  if (C.parseTill(h0) || C.parseCard(h0) || h0 === 'try' || h0 === 'new') route();
  else if (state.prefs.cur && h0 !== 'home') enter(state.prefs.cur, TABS.indexOf(h0) >= 0 ? h0 : state.prefs.tab);
  else if (!state.list.length && state.join.length && h0 !== 'home') enterTill({ id: state.join[0].id, k: state.join[0].k }, 'till');
  else route();
})();
