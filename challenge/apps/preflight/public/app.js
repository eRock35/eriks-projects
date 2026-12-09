/* Preflight - the page. Check a payment file before the bank does, and
 * hand the result to whoever approves it.
 *
 * THE FILE STAYS ON THIS DEVICE. It is read here, checked here by
 * PreflightCore (preflight-core.js) and forgotten when the page closes:
 * it is never sent, never stored, never put in a cache. A hand-off sends a
 * SLIP - counts, totals, which checks failed and the file's SHA-256
 * fingerprint - and whoever receives it checks their own copy of the file
 * against that fingerprint, on their own device.
 *
 * Three tabs:
 *   check     drop a file in; the verdict, what to fix, what is in it
 *   handoffs  the ones sent from here and the ones opened here from a link
 *   rules     every check Preflight makes, and what it does not check
 * and one more view, a hand-off itself: for its sender, or for whoever
 * holds its link (who approves it or sends it back).
 *
 * Every URL is relative to BASE (the lab mounts the app under
 * /preflight/). No inline script, no handler attribute, no style
 * attribute: one click listener reads data-act.
 */
(function () {
  'use strict';

  var C = window.PreflightCore;
  var D = window.PreflightDemo;
  var S = window.PreflightStore;
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  var BASE = new URL('.', document.baseURI).pathname;
  var HERE = location.origin + BASE;
  var esc = C.esc, plural = C.plural;
  var POLL_MS = 10000;
  var TABS = S.TABS;
  var STAYS = 'The file never leaves this device: it is checked here, in your browser, and forgotten when you close the page.';
  var SCOPE = 'Preflight checks the file’s structure and arithmetic. It cannot know your bank’s own extra rules, whether an account is open, or whether a payment should be made at all - a clean result is not the bank’s approval.';
  var SENT_WHAT = 'What is sent: the counts, the totals, each batch’s company name and date, which checks failed, and the file’s fingerprint. Never the file, an account number or a name of anyone being paid.';
  var DEMO_OFF = 'In the example nothing is sent.';
  var OFFLINE = 'You look offline. Checking a file works with no signal; a hand-off needs one.';
  var I_OK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4.500 12.500l5 5 10-11"/></svg>';
  var I_WARN = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 7v6.500M12 17v.500"/></svg>';
  var I_BAD = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6.500 6.500l11 11M17.500 6.500l-11 11"/></svg>';

  var real = S.local();
  var state = {
    me: null, view: 'check', file: null, fresh: false, open: {},
    cur: null, link: null, mine: null, demo: null,
    sent: real.getSent(), got: real.getGot(), prefs: real.getPrefs(),
    offline: false, stale: false,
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
    if (err instanceof TypeError) msg = OFFLINE;
    if (where) { where.innerHTML = '<p class="err" role="alert">' + esc(msg) + '</p>'; } else toast(msg, 5000);
  }
  function signedIn() { return Boolean(state.me && state.me.signedIn); }
  function pkOk() { return Boolean(window.Passkey && Passkey.supported() && !/\.run\.app$/.test(location.hostname)); }
  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  /** This device's own day - what "already passed" is measured against. */
  function todayHere() { var d = new Date(); return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()); }
  function whenText(ms) {
    try { return new Date(ms).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }); } catch (e) { return ''; }
  }

  /* ---------------- reading and checking a file, here ---------------- */

  function hex(buf) { return Array.prototype.map.call(new Uint8Array(buf), function (b) { return (b < 16 ? '0' : '') + b.toString(16); }).join(''); }
  function fingerprint(buf) {
    if (!(window.crypto && crypto.subtle)) return Promise.resolve('');
    return crypto.subtle.digest('SHA-256', buf).then(hex, function () { return ''; });
  }
  /** {name, text, hash, size, report} from bytes - or a refusal. */
  function examine(name, buf, today) {
    if (buf.byteLength > C.LIMITS.bytes) return Promise.reject(C.fail(413, 'That file is bigger than Preflight reads (6 MB).'));
    var text = new TextDecoder('utf-8').decode(buf);
    var report = C.check(text, { today: today || todayHere() });
    return fingerprint(buf).then(function (hash) {
      return { name: C.cleanTitle(name) || 'payment-file', text: text, hash: hash, size: buf.byteLength, report: report, lines: report.kind === 'nacha' ? C.splitRecords(text) : text.split(/\r\n|\n|\r/) };
    });
  }
  function examineText(name, text, today) {
    try { return examine(name, new TextEncoder().encode(text).buffer, today); } catch (e) { return Promise.reject(e); }
  }
  function readFile(f) {
    if (!f) return Promise.reject(C.fail(400, 'No file.'));
    if (f.size > C.LIMITS.bytes) return Promise.reject(C.fail(413, 'That file is bigger than Preflight reads (6 MB).'));
    var p = f.arrayBuffer ? f.arrayBuffer() : new Promise(function (ok, no) { var r = new FileReader(); r.onload = function () { ok(r.result); }; r.onerror = no; r.readAsArrayBuffer(f); });
    return p.then(function (buf) { return examine(f.name, buf); });
  }
  /** A file arrived (chosen, dropped or pasted): on a hand-off someone else
   *  sent, it is "my copy" to compare; anywhere else it is the file to check. */
  function took(promise) {
    var asCopy = state.view === 'slip' && state.cur && state.cur.role !== 'owner';
    promise.then(function (file) {
      closeSheet(true);
      if (asCopy) { state.mine = file; redraw(); var c = C.compare(state.cur.slip, C.slipOf(file.report, file.hash, file.size)); if (c) say(c.text); return; }
      state.file = file; state.fresh = true; state.open = {}; state.demo = null;
      if (state.view !== 'check') { history.pushState(null, '', BASE + '#check'); state.view = 'check'; }
      draw(); scrollTo(0, 0);
      var v = C.verdict(file.report); say(v.head + '. ' + v.sub);
      state.fresh = false;
    }).catch(function (err) { showError(err); });
  }

  /* ---------------- a hand-off on screen ---------------- */

  var pollTimer = null;
  function wantPoll() { return Boolean(state.view === 'slip' && state.cur && !state.demo && document.visibilityState === 'visible'); }
  function schedulePoll(ms) { clearTimeout(pollTimer); if (wantPoll()) pollTimer = setTimeout(poll, ms === undefined ? POLL_MS : ms); }
  function keyHeader() { return state.link ? { 'X-Preflight-Link': state.link.k } : null; }
  function remember(s) {
    if (s.role === 'owner') { state.sent = [{ id: s.id, title: s.title }].concat(state.sent.filter(function (x) { return x.id !== s.id; })); real.putSent(state.sent); state.sent = real.getSent(); }
    else if (state.link) { var l = state.link; state.got = [{ id: l.id, k: l.k, title: s.title }].concat(state.got.filter(function (x) { return x.id !== l.id; })); real.putGot(state.got); state.got = real.getGot(); }
  }
  function forgetLocal(id) {
    state.sent = state.sent.filter(function (x) { return x.id !== id; }); real.putSent(state.sent);
    state.got = state.got.filter(function (x) { return x.id !== id; }); real.putGot(state.got);
  }
  function reread(force) {
    if (!state.cur || state.demo) return Promise.resolve();
    var id = state.cur.id;
    return api('GET', 'api/s/' + encodeURIComponent(id) + (force ? '' : '?since=' + encodeURIComponent(state.cur.t)), null, keyHeader()).then(function (r) {
      if (!state.cur || state.cur.id !== id) return;
      var was = state.offline; state.offline = false;
      if (r.same) { if (was) redraw(); return; }
      var before = state.cur.status;
      state.cur = r.s;
      if (!$('#sheet').hidden) state.stale = true; else redraw();
      if (r.s.status !== before) say(C.statusText(r.s));
    }).catch(function (err) {
      if (err && err.status === 404) return gone(id);
      if (err instanceof TypeError && !state.offline) { state.offline = true; redraw(); }
    });
  }
  function poll() { if (wantPoll()) reread().then(function () { schedulePoll(); }); }
  function gone(id) {
    forgetLocal(id);
    state.cur = null; state.link = null; state.mine = null;
    toast('That hand-off isn’t here any more - it was withdrawn, or it is more than 30 days old.', 5000);
    go('handoffs');
  }
  function openSlip(id, link) {
    clearTimeout(pollTimer);
    state.demo = null; state.mine = null; state.link = link || null;
    return api('GET', 'api/s/' + encodeURIComponent(id), null, keyHeader()).then(function (r) {
      state.cur = r.s; state.offline = false;
      remember(r.s);
      state.view = 'slip';
      // The key comes out of the address bar as soon as it has been read.
      history.replaceState(null, '', BASE + '#h');
      draw(); scrollTo(0, 0); schedulePoll();
    }).catch(function (err) {
      if (err && err.status === 404) { gone(id); return; }
      showError(err); state.view = 'handoffs'; draw();
    });
  }

  /* ---------------- the example hand-off (in memory, nothing sent) ---------------- */

  function startDemoSlip() {
    clearTimeout(pollTimer);
    var s = D.samples()[0];
    examineText(s.title, s.text, D.TODAY).then(function (file) {
      var hash = file.hash || new Array(65).join('0');
      var doc = { id: 'EXAMPLEexample00', title: s.title, from: 'Dana', note: 'Friday’s payroll. Can you look before 2?', slip: C.slipOf(file.report, hash, file.size), key: '', v: 1, dec: [], createdAt: D.TODAY + 'T15:00:00Z' };
      state.demo = { doc: doc, role: 'reviewer', file: file };
      state.cur = C.slipView(doc, 'reviewer'); state.link = null; state.mine = null;
      state.view = 'slip'; history.replaceState(null, '', BASE + '#example');
      draw(); scrollTo(0, 0);
    }).catch(function (err) { showError(err); });
  }
  function demoRefresh() { var d = state.demo; d.doc.v++; state.cur = C.slipView(d.doc, d.role); redraw(); }

  /* ---------------- routing ---------------- */

  function go(view) { history.pushState(null, '', BASE + '#' + view); route(); scrollTo(0, 0); }
  function route() {
    var h = location.hash.replace(/^#/, '');
    var link = C.parseLink(h);
    if (link) { openSlip(link.id, link); return; }
    if (h === 'example') { if (!state.demo) startDemoSlip(); else { state.view = 'slip'; draw(); } return; }
    if (h === 'try') { history.replaceState(null, '', BASE + '#check'); runSample('payroll'); return; }
    if (h === 'h' && state.cur) { state.view = 'slip'; draw(); schedulePoll(); return; }
    clearTimeout(pollTimer);
    if (state.view === 'slip') { state.demo = null; state.mine = null; }
    state.view = TABS.indexOf(h) >= 0 ? h : 'check';
    draw();
  }

  /* ---------------- drawing ---------------- */

  function keepPlace(fn) { var y = scrollY; fn(); scrollTo(0, y); }
  function redraw() { keepPlace(draw); }
  function draw() {
    var main = $('#main'), tab = state.view === 'slip' ? 'handoffs' : state.view;
    $$('[data-tab]').forEach(function (el) { if (el.dataset.tab === tab) el.setAttribute('aria-current', 'page'); else el.removeAttribute('aria-current'); });
    main.className = 'wrap';
    if (state.view === 'slip' && state.cur) main.innerHTML = slipHtml();
    else if (state.view === 'handoffs') main.innerHTML = handoffsHtml();
    else if (state.view === 'rules') main.innerHTML = rulesHtml();
    else main.innerHTML = state.file ? resultHtml() : homeHtml();
    document.title = (state.view === 'check' && state.file ? state.file.name + ' - ' : '') + 'Preflight — check a payment file before the bank does';
  }

  function chip(sev) { return sev === 'error' ? '<span class="chip s-broken">Problem</span>' : '<span class="chip s-wait">Look at</span>'; }
  function sorted(findings) {
    return findings.slice().sort(function (a, b) { return (C.sevOf(a.code) === 'error' ? 0 : 1) - (C.sevOf(b.code) === 'error' ? 0 : 1); });
  }
  function recHtml(file, f) {
    var raw = file.lines[f.line - 1];
    if (raw === undefined) return '';
    var shown = raw.length > 400 ? raw.slice(0, 400) + ' …' : raw, body;
    if (f.a && file.report.kind === 'nacha') {
      var padded = shown.length < f.b ? shown + new Array(f.b - shown.length + 1).join(' ') : shown;
      body = esc(padded.slice(0, f.a - 1)) + '<mark>' + esc(padded.slice(f.a - 1, f.b)) + '</mark>' + esc(padded.slice(f.b));
    } else body = esc(shown);
    return '<div class="rec" tabindex="0" role="group" aria-label="Line ' + f.line + ' of the file"><code>' + body + '</code></div>' +
      '<p class="small muted">Line ' + f.line + (f.a ? ', position' + (f.b > f.a ? 's ' + f.a + '-' + f.b : ' ' + f.a) + ' marked' : '') + '. Shown on this device only.</p>';
  }
  function findingsHtml(report, file) {
    if (!report.findings.length) return '';
    var listed = sorted(report.findings), more = report.errors + report.warnings - listed.length;
    return '<section class="section"><h2>' + (report.errors ? 'What to fix' : 'What to look at') + '</h2><ul class="list">' + listed.map(function (f, i) {
      var can = file && f.line > 0, open = file && state.open[i];
      return '<li class="find">' + chip(C.sevOf(f.code)) + '<p class="msg">' + esc(C.say(f)) + '</p>' +
        (can ? '<button class="link-btn" type="button" data-act="rec" data-n="' + i + '" aria-expanded="' + Boolean(open) + '">' + (open ? 'Hide line ' : 'Show line ') + f.line + '</button>' + (open ? recHtml(file, f) : '') : '') + '</li>';
    }).join('') + '</ul>' + (more > 0 ? '<p class="small muted quietline">And ' + plural(more, 'more finding') + ' of the same kinds. Fix these and check again.</p>' : '') + '</section>';
  }
  function figsHtml(r) {
    var s = r.sums[0], multi = r.sums.length > 1;
    var out = multi ? r.sums.map(function (x) { return C.money(x.out, x.ccy); }).join('<br>') : C.money(s.out, s.ccy);
    return '<dl class="figs"><div><dt>Payments</dt><dd class="num">' + r.payments.toLocaleString('en-US') + '</dd></div>' +
      '<div><dt>Paying out</dt><dd class="num sm">' + out + '</dd></div>' +
      (r.kind === 'nacha' ? '<div><dt>Collecting</dt><dd class="num sm">' + C.money(s['in'], s.ccy) + '</dd></div>' : '<div><dt>Blocks</dt><dd class="num">' + r.batchCount + '</dd></div>') + '</dl>';
  }
  function batchesHtml(r) {
    if (!r.batches.length) return '';
    var more = r.batchCount - r.batches.length;
    return '<section class="section"><h2>What is in the file</h2><ul class="list">' + r.batches.map(function (b) {
      var bits = [b.name || (r.kind === 'pain' ? 'Block ' + b.n : 'Batch ' + b.n)]; if (b.sec) bits.push(b.sec); if (b.desc) bits.push(b.desc);
      var amt = [];
      if (Number(b.out) > 0 || !(Number(b['in']) > 0)) amt.push(esc(b.ccy === 'MIX' ? b.out : C.money(b.out, b.ccy)) + '<small>' + (b.ccy === 'MIX' ? 'mixed currencies' : 'out') + '</small>');
      if (Number(b['in']) > 0) amt.push(esc(C.money(b['in'], b.ccy)) + '<small>in</small>');
      return '<li class="item"><div class="grow"><div class="t">' + esc(bits.join(' · ')) + '</div><div class="s">' + plural(b.entries, 'payment') + (b.date ? ' · ' + esc(C.dayText(b.date)) : '') + '</div></div><div class="amt">' + amt.join('') + '</div></li>';
    }).join('') + '</ul>' + (more > 0 ? '<p class="small muted quietline">And ' + plural(more, 'more batch', 'more batches') + '.</p>' : '') + '</section>';
  }
  function verdictHtml(r, fresh) {
    var v = C.verdict(r);
    return '<div class="verdict ' + v.tone + (fresh ? ' fresh' : '') + '"><span class="seal">' + (v.tone === 'good' ? I_OK : v.tone === 'warn' ? I_WARN : I_BAD) + '</span><h1>' + esc(v.head) + '</h1></div><p class="lede">' + esc(v.sub) + '</p>';
  }
  function fpText(hash) { return hash ? hash.slice(0, 8) + ' … ' + hash.slice(-8) : ''; }

  /* ---------------- check: home ---------------- */

  function homeHtml() {
    return '<section class="hero"><h1>Check a payment file before the bank does.</h1>' +
      '<p class="lede">Drop in a NACHA ACH file or a pain.001 XML file. Preflight checks every record and every total, says what is wrong in plain words, and hands the result to whoever approves it.</p>' +
      '<div class="drop" id="drop"><div class="btn-row"><button class="btn" type="button" data-act="pick">Choose a file</button><button class="btn ghost" type="button" data-act="paste">Paste it instead</button></div>' +
      '<p class="small muted">Or drop it anywhere on this page. ' + esc(STAYS) + '</p></div></section>' +
      '<section class="section"><h2>Try one with mistakes in it</h2><ul class="list">' + D.samples().map(function (s) {
        return '<li><button class="item" type="button" data-act="sample" data-id="' + s.id + '"><span class="grow"><span class="t">' + esc(s.name) + '</span><br><span class="s">' + esc(s.blurb) + '</span></span><span class="tag">Check it</span></button></li>';
      }).join('') + '</ul><p class="quietline"><button class="link-btn" type="button" data-act="demoslip">See what the approver gets</button></p></section>' +
      '<section class="section"><h2>How it works</h2><ol class="steps">' +
      '<li><span class="n">1</span><div><h3>Drop the file in</h3><p class="muted mb0">Every record’s length and characters, every routing number’s check digit, every batch and file total, the dates, and payments that look like doubles - ' + C.ruleList().length + ' checks in all.</p></div></li>' +
      '<li><span class="n">2</span><div><h3>Read what is wrong, in words</h3><p class="muted mb0">“Line 15: batch 1’s control record says $16,441.50 in credits; its entries add to $16,541.50.” And the line itself, with the field marked.</p></div></li>' +
      '<li><span class="n">3</span><div><h3>Hand it off with a clear answer</h3><p class="muted mb0">One link shows the approver what was checked. They drop in their own copy, Preflight confirms it is the same file byte for byte, and they approve it or send it back.</p></div></li>' +
      '</ol></section>' +
      '<section class="section"><p class="small muted">' + esc(SCOPE) + ' Preflight never changes a file. Free, no sign-in, no AI.</p></section>';
  }

  /* ---------------- check: a result ---------------- */

  function resultHtml() {
    var f = state.file, r = f.report;
    return '<div class="g-head"><p class="tag">' + esc(f.name) + ' · ' + esc(r.label) + '</p>' + verdictHtml(r, state.fresh) + '</div>' +
      figsHtml(r) +
      '<div class="addbar"><button class="btn" type="button" data-act="handoff">Hand it off</button><button class="btn ghost" type="button" data-act="again">Check another</button></div>' +
      findingsHtml(r, f) + batchesHtml(r) +
      '<section class="section"><p class="small muted">' + esc(C.totalsText(r)) + ' ' + plural(r.lines, 'line') + (r.from ? ', from ' + esc(r.from) : '') + (r.to ? ' to ' + esc(r.to) : '') + '.' +
      (f.hash ? ' Fingerprint (SHA-256): <span class="fp">' + esc(fpText(f.hash)) + '</span>.' : '') + '</p>' +
      '<p class="small muted">' + esc(SCOPE) + '</p><p class="small muted">' + esc(STAYS) + '</p></section>';
  }
  function runSample(id) {
    var s = D.samples().filter(function (x) { return x.id === id; })[0];
    if (s) took(examineText(s.title, s.text, D.TODAY).then(function (f) { f.example = true; return f; }));
  }
  function pasteSheet() {
    sheet('<h2>Paste a file</h2><p class="muted small">' + esc(STAYS) + '</p><form id="pasteForm"><label class="field"><span>The file’s text, exactly as it is</span><textarea class="input mono" name="text" spellcheck="false" autocapitalize="off" autocomplete="off" required></textarea></label><div id="formErr"></div><button class="btn block" type="submit">Check it</button></form>', function (root) {
      onSubmit(root, 'pasteForm', function (f) {
        try { C.check(f.text.value, { today: todayHere() }); } catch (err) { showError(err, $('#formErr', root)); return; }
        took(examineText('pasted-file', f.text.value));
      });
    });
  }
  function handoffSheet() {
    var f = state.file;
    if (!f.hash) { toast('This browser cannot fingerprint a file, so it cannot hand one off. Try a current browser.', 6000); return; }
    var v = C.verdict(f.report);
    sheet('<h2>Hand it off</h2><p class="muted">Send one link to whoever approves payments. They see what was checked, check their own copy of the file against it, and approve it or send it back.</p>' +
      (f.report.errors ? '<p class="caution">This file is not ready: ' + esc(v.sub) + ' You can still hand it off - they will see every one.</p>' : '') +
      '<form id="sendForm"><label class="field"><span>Your first name</span><input class="input" name="name" autocomplete="given-name" maxlength="24" required value="' + esc(state.prefs.name) + '"></label>' +
      '<label class="field"><span>What to call the file</span><input class="input" name="title" maxlength="60" required value="' + esc(f.name) + '"></label>' +
      '<label class="field"><span>A note (optional)</span><input class="input" name="note" maxlength="240" placeholder="Friday’s payroll - can you look before 2?"></label>' +
      '<p class="small muted">' + esc(SENT_WHAT) + '</p><div id="formErr"></div><button class="btn block" type="submit">Make the link</button></form>', function (root) {
      onSubmit(root, 'sendForm', function (form) {
        if (f.example) { showError(new Error(DEMO_OFF + ' Tap “See what the approver gets” on the first page to see a hand-off.'), $('#formErr', root)); return; }
        var btn = $('button[type=submit]', form); btn.disabled = true;
        var body;
        try { body = { name: form.name.value, title: form.title.value, note: form.note.value, slip: C.slipOf(f.report, f.hash, f.size) }; C.cleanSend(body); }
        catch (err) { btn.disabled = false; showError(err, $('#formErr', root)); return; }
        api('POST', 'api/slips', body).then(function (r) {
          state.prefs.name = r.s.from; real.putPrefs(state.prefs);
          state.cur = r.s; state.link = null; state.mine = null; state.demo = null; remember(r.s);
          closeSheet(true); state.view = 'slip'; history.pushState(null, '', BASE + '#h'); draw(); scrollTo(0, 0); schedulePoll();
          toast('Link made. Send it to whoever approves.'); syncMine();
        }).catch(function (err) { btn.disabled = false; showError(err, $('#formErr', root)); });
      });
    });
  }

  /* ---------------- a hand-off ---------------- */

  function linkOf(s) { return state.demo ? HERE + '#example' : C.slipLink(HERE, s.id, s.key); }
  function stateHtml(s) {
    var d = s.dec.length ? s.dec[s.dec.length - 1] : null;
    if (!d) return '<div class="state"><p class="k">Waiting for an answer</p><p class="s">' + (s.role === 'owner' ? 'Nobody has answered yet. This page updates by itself.' : esc(s.from) + ' is waiting for yours.') + '</p></div>';
    return '<div class="state ' + (d.v === 'ok' ? 'ok' : 'back') + '"><p class="k">' + esc(C.statusText(s)) + '</p><p class="s">' + esc(whenText(d.at)) + ' - ' + esc(C.sameText(d)) + '.</p>' + (d.note ? '<p class="q">“' + esc(d.note) + '”</p>' : '') + '</div>';
  }
  function slipHtml() {
    var s = state.cur, r = s.slip, owner = s.role === 'owner', html = '';
    if (state.demo) html += '<p class="ribbon">An example: nothing here is sent anywhere. You are looking at it as ' + (owner ? 'Dana, who sent it' : 'the approver') + '. <button class="link-btn" type="button" data-act="demoswap">See it as ' + (owner ? 'the approver' : 'Dana') + '</button></p>';
    if (state.offline) html += '<p class="ribbon">' + esc(OFFLINE) + '</p>';
    html += '<div class="g-head"><p class="tag">' + (owner ? 'You sent this' : 'From ' + esc(s.from)) + (s.at ? ' · ' + esc(whenText(s.at)) : '') + ' · ' + esc(r.label) + '</p><h1>' + esc(s.title) + '</h1>' +
      (s.note ? '<p class="sub">“' + esc(s.note) + '”</p>' : '') + '</div>' + stateHtml(s);
    if (owner) {
      html += '<div class="addbar"><button class="btn" type="button" data-act="copylink">Copy the link</button><button class="btn ghost" type="button" data-act="sharelink">Share</button><button class="btn danger" type="button" data-act="withdraw">Withdraw</button></div>' +
        '<p class="small muted mt16">Send the link to one person. Whoever holds it can answer; you cannot answer your own. It is a record of who said yes, not a lock on the file - send the file itself the way you always do.</p>';
    } else {
      var cmp = state.mine ? C.compare(r, C.slipOf(state.mine.report, state.mine.hash, state.mine.size)) : null;
      html += '<section class="section"><h2>Check your own copy</h2><p class="muted">' + esc(s.from) + ' checked the file on their device; Preflight never saw it. Drop your copy of it here and it is checked again on yours, and compared with theirs by its fingerprint.</p>' +
        '<div class="btn-row"><button class="btn ghost" type="button" data-act="' + (state.demo ? 'democopy' : 'pick') + '">' + (state.mine ? 'Choose a different copy' : 'Choose your copy') + '</button>' + (state.demo ? '<button class="btn ghost" type="button" data-act="democopy" data-changed="1">Try a changed copy</button>' : '') + '</div>' +
        (cmp ? '<p class="copyline ' + (cmp.same ? 'same' : 'diff') + '" role="status">' + esc(cmp.text) + '</p>' : '') + '</section>' +
        '<div class="addbar"><button class="btn" type="button" data-act="decide" data-v="ok">Approve</button><button class="btn ghost" type="button" data-act="decide" data-v="back">Send back</button></div>';
    }
    html += '<section class="section"><h2>What ' + (owner ? 'you' : esc(s.from)) + ' checked</h2>' + verdictHtml(r, false).replace('<h1>', '<h3 class="big mb0">').replace('</h1>', '</h3>') + figsHtml(r) + '</section>' +
      findingsHtml(r, null) + batchesHtml(r);
    if (s.dec.length > 1) {
      html += '<section class="section"><h2>Every answer</h2><ul class="list">' + s.dec.slice().reverse().map(function (d) {
        return '<li class="item"><div class="grow"><div class="t">' + (d.v === 'ok' ? 'Approved by ' : 'Sent back by ') + esc(d.by) + '</div><div class="s">' + esc(whenText(d.at)) + ' - ' + esc(C.sameText(d)) + (d.note ? ' - “' + esc(d.note) + '”' : '') + '</div></div></li>';
      }).join('') + '</ul></section>';
    }
    html += '<section class="section"><p class="small muted">' + esc(C.totalsText(r)) + (r.today ? ' Checked on ' + esc(C.dayText(r.today)) + '.' : '') + ' Fingerprint (SHA-256): <span class="fp">' + esc(fpText(r.hash)) + '</span>.</p>' +
      '<p class="small muted">' + esc(SCOPE) + '</p><p class="small muted">A hand-off holds a summary, never the file, and deletes itself 30 days after its last answer.</p></section>';
    return html;
  }
  function decideSheet(v) {
    var s = state.cur, ok = v === 'ok', mine = state.mine ? C.slipOf(state.mine.report, state.mine.hash, state.mine.size) : null;
    var same = mine ? mine.hash === s.slip.hash : null;
    var warn = '';
    if (ok && same === false) warn = '<p class="caution">Your copy is a different file from the one that was checked, so it cannot be approved against this hand-off. Send it back, or ask for the right file.</p>';
    else if (ok && same === null) warn = '<p class="caution">You have not checked a copy of the file. You can still approve - it will say “without checking a copy of the file”.</p>';
    else if (ok && s.slip.errors) warn = '<p class="caution">This file has ' + plural(s.slip.errors, 'problem') + ' a bank would refuse. To approve it anyway, say why.</p>';
    sheet('<h2>' + (ok ? 'Approve' : 'Send back') + ' ' + esc(s.title) + '</h2>' + warn +
      '<form id="decForm"><label class="field"><span>Your first name</span><input class="input" name="by" autocomplete="given-name" maxlength="24" required value="' + esc(state.demo ? 'Sam' : state.prefs.name) + '"></label>' +
      '<label class="field"><span>' + (ok ? 'A note (optional' + (s.slip.errors ? ' - required here' : '') + ')' : 'What needs fixing') + '</span><input class="input" name="note" maxlength="240"' + (ok ? '' : ' required') + '></label>' +
      '<div id="formErr"></div><button class="btn block" type="submit"' + (ok && same === false ? ' disabled' : '') + '>' + (ok ? 'Approve' : 'Send it back') + '</button></form>', function (root) {
      onSubmit(root, 'decForm', function (form) {
        var body = { by: form.by.value, verdict: v, note: form.note.value };
        if (mine) body.hash = mine.hash;
        var btn = $('button[type=submit]', form);
        function done(view) {
          state.cur = view; closeSheet(true); redraw(); scrollTo(0, 0);
          var msg = C.statusText(view) + '.'; toast(msg); say(msg);
        }
        if (state.demo) {
          try { state.demo.doc.dec = C.decide(state.demo.doc, body, { now: Date.now(), owner: false }); state.demo.doc.v++; done(C.slipView(state.demo.doc, state.demo.role)); }
          catch (err) { showError(err, $('#formErr', root)); }
          return;
        }
        btn.disabled = true;
        api('POST', 'api/s/' + encodeURIComponent(s.id) + '/decide', body, keyHeader()).then(function (r) {
          state.prefs.name = C.cleanName(form.by.value) || state.prefs.name; real.putPrefs(state.prefs);
          done(r.s);
        }).catch(function (err) { btn.disabled = false; showError(err, $('#formErr', root)); });
      });
    });
  }
  /** The example's "your copy": the same file, or one with a payment changed. */
  function demoCopy(changed) {
    var s = D.samples()[0], text = s.text;
    if (changed) text = text.replace('0000098040', '0000198040');
    examineText(s.title, text, D.TODAY).then(function (file) { if (!file.hash) file.hash = changed ? new Array(65).join('1') : state.cur.slip.hash; state.mine = file; redraw(); var c = C.compare(state.cur.slip, C.slipOf(file.report, file.hash, file.size)); say(c.text); });
  }

  /* ---------------- hand-offs ---------------- */

  function handoffsHtml() {
    var html = '<div class="g-head"><h1>Hand-offs</h1><p class="sub">A check result sent to someone to approve - or sent to you.</p></div>';
    if (!state.sent.length && !state.got.length) {
      return html + '<p class="empty">Nothing yet. Check a file, then tap “Hand it off” to send the result to whoever approves payments.</p>' +
        '<div class="btn-row"><button class="btn" type="button" data-act="tab" data-tab="check">Check a file</button><button class="btn ghost" type="button" data-act="demoslip">See an example</button></div>';
    }
    if (state.sent.length) html += '<section class="section"><h2>Sent from here</h2><ul class="list">' + state.sent.map(function (g, i) {
      return '<li><button class="item" type="button" data-act="opensent" data-n="' + i + '"><span class="grow"><span class="t">' + esc(g.title) + '</span></span><span class="tag">Open</span></button></li>';
    }).join('') + '</ul></section>';
    if (state.got.length) html += '<section class="section"><h2>Sent to you</h2><ul class="list">' + state.got.map(function (g, i) {
      return '<li><button class="item" type="button" data-act="opengot" data-n="' + i + '"><span class="grow"><span class="t">' + esc(g.title) + '</span></span><span class="tag">Open</span></button></li>';
    }).join('') + '</ul></section>';
    return html + '<section class="section"><p class="small muted">This device remembers which hand-offs it sent and opened - never a file or a result. ' + (signedIn() ? 'The ones you sent are on your account too.' : 'Sign in (free) and the ones you send open on your other devices too.') + '</p></section>';
  }

  /* ---------------- rules ---------------- */

  function rulesHtml() {
    var all = C.ruleList();
    function block(title, sub, list) {
      return '<section class="section"><h2>' + title + '</h2><p class="muted">' + sub + '</p><ul class="list">' + list.map(function (r) {
        return '<li class="find">' + chip(r.sev) + '<p class="msg">' + esc(r.t) + '</p></li>';
      }).join('') + '</ul></section>';
    }
    var nacha = all.filter(function (r) { return r.k !== 'pain'; }), pain = all.filter(function (r) { return r.k !== 'nacha'; });
    return '<div class="g-head"><h1>What Preflight checks</h1><p class="sub">' + all.length + ' checks, every one run on your device. “Problem” means a bank would refuse the file or money would go wrong; “Look at” means read it before you send.</p></div>' +
      block('NACHA ACH files', nacha.length + ' checks on the fixed-width file a US bank takes.', nacha) +
      block('ISO 20022 pain.001', pain.length + ' checks on the credit transfer XML, versions 03 and 09.', pain) +
      '<section class="section"><h2>What it does not check</h2><p class="muted">Your bank’s own file specification, which can add rules. Whether a routing number or IBAN belongs to an open account. Sanctions screening, limits and cut-off times. The extra records of international (IAT) entries. And whether the payment should be made at all - that is what the approver is for.</p>' +
      '<p class="muted">Preflight never changes a file. A control total is a control: a tool that quietly made the totals agree would defeat it.</p></section>';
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
    if (state.stale) { state.stale = false; redraw(); }
    if (!quiet && lastFocus && lastFocus.focus && document.body.contains(lastFocus)) try { lastFocus.focus({ preventScroll: true }); } catch (e) { /* ignore */ }
  }
  $('#sheetBack').addEventListener('click', function () { closeSheet(); });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !$('#sheet').hidden) closeSheet(); });
  function onSubmit(root, id, fn) { var f = $('#' + id, root); f.addEventListener('submit', function (e) { e.preventDefault(); fn(f); }); return f; }

  function copy(text, ok) {
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(function () { toast(ok); }, function () { toast('Could not copy - select it and copy by hand.', 5000); });
    else toast('Could not copy - select it and copy by hand.', 5000);
  }
  function shareOut(text) {
    if (navigator.share) navigator.share({ text: text }).catch(function () { /* closed */ });
    else copy(text, 'Copied.');
  }

  /* ---------------- the account (only for your own other devices) ---------------- */

  function loadMe() {
    return api('GET', 'api/me').then(function (me) { state.me = me; drawTop(); return me; })
      .catch(function () { state.me = { signedIn: false }; drawTop(); return state.me; });
  }
  function drawTop() { $('#acct').textContent = signedIn() ? 'Account' : 'Sign in'; }
  /** Signed in: keep the hand-offs this device sent on the account, and
   *  bring the account's to this device. */
  function syncMine() {
    if (!signedIn() || !state.me.keep) return Promise.resolve();
    var chain = Promise.resolve();
    state.sent.forEach(function (g) { chain = chain.then(function () { return api('POST', 'api/s/' + encodeURIComponent(g.id) + '/keep').catch(function () { /* gone, or not ours */ }); }); });
    return chain.then(function () { return api('GET', 'api/mine'); }).then(function (r) {
      var have = {}; state.sent.forEach(function (g) { have[g.id] = 1; });
      (r.list || []).forEach(function (g) { if (!have[g.id]) state.sent.push(g); });
      real.putSent(state.sent); state.sent = real.getSent();
      if (state.view === 'handoffs') redraw();
    }).catch(function () { /* the device's own list stands */ });
  }
  var FREE_LINE = 'Preflight is free with no account, and nobody you hand a file to ever needs one. A free account does one thing: the hand-offs you send open on your other devices. One account works across every app on this site.';
  function openAccount() {
    var mode = 'register';
    function draw2(root) {
      $('.body', root).innerHTML =
        '<h2>' + (mode === 'register' ? 'Create a free account' : 'Welcome back') + '</h2><p class="muted">' + esc(FREE_LINE) + '</p>' +
        '<form id="authForm"><label class="field"><span>Your email (for your account only - never shown to anyone you hand a file to)</span><input class="input" name="email" type="email" autocomplete="email" required></label>' +
        '<label class="field"><span>Password' + (mode === 'register' ? ' (10+ characters)' : '') + '</span><input class="input" name="password" type="password" autocomplete="' + (mode === 'register' ? 'new-password' : 'current-password') + '" required minlength="' + (mode === 'register' ? 10 : 1) + '"></label>' +
        '<div id="authErr"></div><button class="btn block" type="submit">' + (mode === 'register' ? 'Create free account' : 'Sign in') + '</button></form>' +
        (pkOk() && mode === 'login' ? '<button class="btn ghost block" id="pkBtn" type="button">Sign in with Face ID / passkey</button>' : '') +
        '<p class="small muted center mt16">' + (mode === 'register' ? 'Already have an account? <button class="link-btn" id="flip" type="button">Sign in</button>' : 'New here? <button class="link-btn" id="flip" type="button">Create an account</button>') + '</p>';
      function done() { closeSheet(); return loadMe().then(function () { toast('You’re in.'); return syncMine(); }).then(function () { redraw(); }); }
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
    sheet('<h2>Account</h2><p class="small muted">' + esc(state.me.email) + '</p><p class="small">The hand-offs you send are filed on this account, so they open on your other devices when you sign in there. Nobody you hand a file to sees this address.</p>' +
      (pkOk() ? '<button class="btn ghost block" id="pkEnrol" type="button">Set up Face ID for this device</button>' : '') +
      '<button class="btn ghost block" id="signOut" type="button">Sign out</button>', function (root) {
      $('#signOut', root).addEventListener('click', function () { api('POST', 'api/auth/logout').then(function () { closeSheet(); state.me = { signedIn: false }; drawTop(); redraw(); }); });
      var pk = $('#pkEnrol', root);
      if (pk) pk.addEventListener('click', function () {
        var pw = prompt('Your password, to confirm it is you:');
        if (!pw) return;
        Passkey.enrol({ password: pw }, BASE + 'api/auth/passkey').then(function () { toast('Face ID is set up.'); }).catch(function (e) { if (!Passkey.cancelled(e)) showError(e); });
      });
    });
  }

  /* ---------------- wiring: one listener per kind of event ---------------- */

  document.addEventListener('click', function (e) {
    var el = e.target.closest('[data-act]'); if (!el) return;
    var a = el.dataset.act, s = state.cur;
    if (a === 'home') { e.preventDefault(); closeSheet(true); state.file = null; go('check'); }
    else if (a === 'tab') { closeSheet(true); go(el.dataset.tab); }
    else if (a === 'closesheet') closeSheet();
    else if (a === 'account') { if (signedIn()) openAccountSheet(); else openAccount(); }
    else if (a === 'pick') { var inp = $('#file'); inp.value = ''; inp.click(); }
    else if (a === 'paste') pasteSheet();
    else if (a === 'sample') runSample(el.dataset.id);
    else if (a === 'again') { state.file = null; state.open = {}; draw(); scrollTo(0, 0); }
    else if (a === 'rec') { var n = Number(el.dataset.n); state.open[n] = !state.open[n]; redraw(); $$('.rec').forEach(function (box) { var mk = $('mark', box); if (mk) box.scrollLeft = Math.max(0, mk.offsetLeft - 48); }); var b = $('[data-act="rec"][data-n="' + n + '"]'); if (b) try { b.focus({ preventScroll: true }); } catch (er) { /* ignore */ } }
    else if (a === 'handoff') handoffSheet();
    else if (a === 'demoslip') startDemoSlip();
    else if (a === 'demoswap') { state.demo.role = state.demo.role === 'owner' ? 'reviewer' : 'owner'; state.mine = null; demoRefresh(); scrollTo(0, 0); }
    else if (a === 'democopy') demoCopy(Boolean(el.dataset.changed));
    else if (a === 'opensent') { var g = state.sent[Number(el.dataset.n)]; if (g) openSlip(g.id, null); }
    else if (a === 'opengot') { var m = state.got[Number(el.dataset.n)]; if (m) openSlip(m.id, { id: m.id, k: m.k }); }
    else if (a === 'copylink') { if (state.demo) toast(DEMO_OFF); else copy(linkOf(s), 'Link copied - send it to whoever approves.'); }
    else if (a === 'sharelink') { if (state.demo) toast(DEMO_OFF); else shareOut(C.sendText(s, linkOf(s))); }
    else if (a === 'withdraw') {
      if (state.demo) { toast(DEMO_OFF); return; }
      if (confirm('Withdraw this hand-off? Its link stops working and its answers are deleted.')) api('DELETE', 'api/s/' + encodeURIComponent(s.id)).then(function () { forgetLocal(s.id); state.cur = null; go('handoffs'); toast('Withdrawn.'); }).catch(function (er) { showError(er); });
    }
    else if (a === 'decide') decideSheet(el.dataset.v);
  });
  $('#file').addEventListener('change', function (e) { var f = e.target.files && e.target.files[0]; if (f) took(readFile(f)); });
  // A file dropped anywhere on the page is read here - and never navigated to.
  var overs = 0;
  function hasFiles(e) { var t = e.dataTransfer && e.dataTransfer.types; return Boolean(t && Array.prototype.indexOf.call(t, 'Files') >= 0); }
  document.addEventListener('dragenter', function (e) { if (!hasFiles(e)) return; overs++; var d = $('#drop'); if (d) d.classList.add('over'); });
  document.addEventListener('dragleave', function (e) { if (!hasFiles(e)) return; overs = Math.max(0, overs - 1); if (!overs) { var d = $('#drop'); if (d) d.classList.remove('over'); } });
  document.addEventListener('dragover', function (e) { if (hasFiles(e)) e.preventDefault(); });
  document.addEventListener('drop', function (e) {
    if (!hasFiles(e)) return;
    e.preventDefault(); overs = 0; var d = $('#drop'); if (d) d.classList.remove('over');
    var f = e.dataTransfer.files && e.dataTransfer.files[0]; if (f) took(readFile(f));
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
  route();
})();
