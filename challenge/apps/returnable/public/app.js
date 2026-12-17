// Returnable's page. The rules are in returnable-core.js; this file draws
// what they say and sends taps. A shop lives on this phone (localStorage)
// until it is put on a link; a shop on a link is read from and written to
// the server, and this phone keeps a copy. See ../CLAUDE.md.
//
// Every URL is relative to BASE, so the app works under any mount. No
// inline script, no on*= handler and no style attribute: clicks come
// through one listener on `data-act`, forms through one on `submit`, and
// the till's own taps through one on `change`.
(function () {
  'use strict';
  const Core = window.ReturnableCore;
  const Demo = window.ReturnableDemo;
  const BASE = location.pathname.replace(/[^/]*$/, '');
  const LIST_KEY = 'returnable-list-v1';
  const SHARE_KEY = 'returnable-share-v1';
  const $ = (id) => document.getElementById(id);
  const main = $('main'), sheet = $('sheet'), sheetBack = $('sheetBack');

  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  function today() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }
  function newId(prefix) {
    const b = new Uint8Array(4);
    crypto.getRandomValues(b);
    return `${prefix}${Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('')}`;
  }
  const ls = {
    get(k) { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch (e) { return null; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* private mode: the page still works until it is closed */ } },
    del(k) { try { localStorage.removeItem(k); } catch (e) { /* nothing to remove */ } },
  };

  /* ---------------------------------------------------------------- *
   * State
   * ---------------------------------------------------------------- */
  const blank = () => ({ id: '', title: 'Our shop', ready: false, ...Core.DEFAULTS, v: 0, log: {} });
  function readLocal() {
    const d = ls.get(LIST_KEY);
    if (!d || typeof d !== 'object') return blank();
    const v = Core.view({ ...d, v: Number(d.v) || 0 });
    return { ...v, v: Number(v.t) || 0 };
  }
  const noFacts = () => ({ bought: '', receipt: 'yes', opened: false, sale: false, faulty: false });
  const state = {
    doc: readLocal(),
    share: (() => { const s = ls.get(SHARE_KEY); return s && Core.isListId(s.id) && Core.isKey(s.key) ? s : null; })(),
    demo: false,
    tab: 'check',
    facts: noFacts(),  // what is on the counter right now; never stored
    setup: false,      // the first screen's "Set your policy" was tapped
    busy: false,
  };
  let mine = null; // this phone's own shop, set aside while the example is open

  function save() {
    if (state.demo) return;
    const { id, t, ...rest } = state.doc;
    ls.set(LIST_KEY, rest);
  }
  function setDoc(g) {
    state.doc = { ...g, v: Number(g.t) || 0 };
    save();
  }
  const ctx = () => ({ now: Date.now(), today: today() });

  /* ---------------------------------------------------------------- *
   * The server (only for a shared list)
   * ---------------------------------------------------------------- */
  async function api(method, url, body) {
    const headers = {};
    if (state.share) headers['X-Returnable-Link'] = state.share.key;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    let res;
    try {
      res = await fetch(BASE + url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), credentials: 'same-origin' });
    } catch (e) {
      throw Object.assign(new Error('No signal. Try again when you are back online.'), { offline: true });
    }
    let data = null;
    try { data = await res.json(); } catch (e) { data = null; }
    if (!res.ok) throw Object.assign(new Error((data && data.error) || 'Something went wrong.'), { status: res.status, code: data && data.code });
    return data;
  }
  /** The shared list is gone (deleted, or sharing was stopped on the other
   *  phone): this phone keeps what it last saw, as its own list again. */
  function unshared(msg) {
    state.share = null;
    ls.del(SHARE_KEY);
    save();
    toast(msg || 'The link was switched off. This phone kept its copy.');
    render();
  }
  async function refresh(quiet) {
    if (!state.share || state.demo) return;
    const sh = state.share;
    try {
      const out = await api('GET', `api/l/${state.share.id}?since=${encodeURIComponent(String(state.doc.v))}`);
      if (state.share !== sh) return; // the example was opened, or the link changed, while this was in the air
      if (out.g) { setDoc(out.g); if (!sheetOpen()) render(); }
    } catch (e) {
      if (state.share !== sh) return;
      if (e.code === 'gone') unshared();
      else if (!quiet) toast(e.message);
    }
  }

  /** Every change goes through the core's one door: here first, so the tap
   *  shows at once, then - for a shop on a link - on the server, whose
   *  answer replaces what this phone guessed. */
  function applyLocal(action) {
    const before = state.doc;
    const c = Core.act(before, action, ctx());
    if (!Core.changed(c)) return false;
    const next = Core.patch(before, c);
    state.doc = { ...Core.view({ ...next, v: before.v + 1 }), v: before.v + 1 };
    return true;
  }
  async function change(action) {
    let moved;
    try { moved = applyLocal(action); } catch (e) { toast(e.message); return false; }
    if (!moved) return true;
    save();
    render();
    if (state.share && !state.demo) {
      const sh = state.share;
      try {
        const out = await api('POST', `api/l/${state.share.id}/act`, { action });
        if (state.share !== sh) return true; // the answer is for a shop this page no longer shows
        setDoc(out.g);
      } catch (e) {
        if (e.code === 'gone') { unshared(); return true; }
        if (state.share !== sh) return true;
        toast(e.offline ? 'No signal - that change is only on this phone until you make it again online.' : e.message);
        if (!e.offline) await refresh(true);
      }
      if (!sheetOpen()) render();
    }
    return true;
  }

  /* ---------------------------------------------------------------- *
   * Small pieces
   * ---------------------------------------------------------------- */
  let toastTimer = null;
  function toast(msg) {
    const old = document.querySelector('.toast');
    if (old) old.remove();
    const el = document.createElement('div');
    el.className = 'toast';
    el.setAttribute('role', 'status');
    el.textContent = msg;
    document.body.appendChild(el);
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.remove(), 3600);
  }
  function say(msg) { $('live').textContent = ''; setTimeout(() => { $('live').textContent = msg; }, 30); }
  const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;


  /* ---------------------------------------------------------------- *
   * The pages
   * ---------------------------------------------------------------- */
  function ribbon() {
    if (state.demo) return '<p class="ribbon">This is an example - a made-up candle shop. Tap anything; nothing is saved. <button type="button" class="link-btn" data-act="leave-demo">Back to your own shop</button></p>';
    if (state.share) return '<p class="ribbon">On a link: every till and phone with the link gives the same answer and adds to the same log.</p>';
    return '';
  }

  function landing() {
    return `<section class="hero">
      <h1>“Can I return this?” One answer, every time.</h1>
      <p class="lede">Set your shop’s returns policy once. At the till, tap what the customer has - a receipt, a gift receipt, an opened box - and get the answer everyone on your team gives, with the reason and a line to say.</p>
      <div class="btn-row">
        <button type="button" class="btn" data-act="setup">Set your policy</button>
        <button type="button" class="btn ghost" data-act="demo">See an example</button>
      </div>
    </section>
    <section class="section">
      <h2>How it works</h2>
      <ol class="steps">
        <li><span class="n">1</span><div><h3>Write the rules down once</h3><p class="muted mb0">How many days, and what happens with a gift receipt, no receipt, an opened box or a sale item. A holiday window if you give one.</p></div></li>
        <li><span class="n">2</span><div><h3>Ask it at the till</h3><p class="muted mb0">A few taps. Refund, exchange or no - the same from the owner and the Saturday help.</p></div></li>
        <li><span class="n">3</span><div><h3>See what comes back</h3><p class="muted mb0">Log each answer in one tap. The log shows how many, how much and why - never who.</p></div></li>
      </ol>
    </section>
    <section class="section">
      <p class="muted small">Free, no sign-in, no AI. Your policy stays on this phone unless you put it on a link. It applies the rules you set; it does not know the law where you trade, which may give customers more - above all for faulty goods.</p>
    </section>`;
  }

  const OUT_CLASS = { full: 'o-full', credit: 'o-credit', no: 'o-no' };
  function answerHtml() {
    const f = state.facts;
    if (f.receipt !== 'none' && !f.bought && !f.faulty) {
      return '<div class="card answer o-wait"><p class="k">Waiting</p><p class="how">Type the day on the receipt to get the answer.</p></div>';
    }
    let a;
    try { a = Core.decide(state.doc, f.faulty && !f.bought && f.receipt !== 'none' ? { ...f, bought: today() } : f, today()); }
    catch (e) { return `<div class="card answer o-wait"><p class="k">Check the day</p><p class="how">${esc(e.message)}</p></div>`; }
    const o = Core.outOf(a.out);
    const window_ = a.left === null ? ''
      : a.left < 0 ? `<p class="how">Returns closed ${esc(Core.dayWords(a.last))}.</p>`
        : `<p class="how">Returns open until ${esc(Core.dayWords(a.last))} - ${a.left === 0 ? 'today is the last day' : plural(a.left, 'day', 'days') + ' left'}.</p>`;
    return `<div class="card answer ${OUT_CLASS[a.out]}" data-out="${a.out}">
        <p class="k">The answer</p>
        <p class="what">${esc(o.long)}</p>
        <ul class="why">${a.why.map((w) => `<li>${esc(Core.RULES[w])}</li>`).join('')}</ul>
        ${window_}
        <p class="sayit"><span class="tag">Say</span> “${esc(a.say)}”</p>
        ${a.why.includes('faulty') ? '<p class="muted small mb0">Faulty goods are usually covered by law whatever a shop’s policy says. If you are unsure, check the rules where you trade.</p>' : ''}
      </div>
      <form data-form="log" class="logit">
        <label class="field"><span>Value (optional)</span><input class="input" name="cents" inputmode="decimal" autocomplete="off" placeholder="e.g. 24.99"></label>
        <button type="submit" class="btn">Log it</button>
      </form>
      <p class="err" id="logErr" hidden></p>`;
  }
  function checkPage(p) {
    const f = state.facts;
    const rc = (id, label) => `<label class="pick"><input type="radio" name="receipt" value="${id}"${f.receipt === id ? ' checked' : ''}><span>${label}</span></label>`;
    const ck = (name, label) => `<label class="check"><input type="checkbox" name="${name}"${f[name] ? ' checked' : ''}><span>${label}</span></label>`;
    const hol = p.holiday === 'on' ? `<p class="muted small">Holiday returns: bought from ${esc(Core.shortDay(p.policy.holFrom))}, back until ${esc(Core.shortDay(p.policy.holUntil))}.</p>` : '';
    return `${ribbon()}<div class="g-head"><h1>Can they return it?</h1><p class="sub">${esc(state.doc.title)} · ${p.policy.days ? `${p.policy.days}-day returns` : 'no returns unless faulty'}</p></div>
      <form data-form="check" class="till mt16" autocomplete="off">
        <fieldset class="fs"><legend>What do they have?</legend><div class="picks">${rc('yes', 'Receipt')}${rc('gift', 'Gift receipt')}${rc('none', 'No receipt')}</div></fieldset>
        <label class="field"><span>Bought on${f.receipt === 'none' ? ' (if they know)' : ''}</span><input class="input" type="date" name="bought" value="${esc(f.bought)}" max="${today()}"></label>
        <div class="btn-row mb16"><button type="button" class="btn small ghost" data-act="ago" data-days="0">Today</button><button type="button" class="btn small ghost" data-act="ago" data-days="7">A week ago</button><button type="button" class="btn small ghost" data-act="ago" data-days="30">30 days ago</button></div>
        ${ck('opened', 'Opened or used')}${ck('sale', 'Bought on sale')}${ck('faulty', 'It’s faulty')}
      </form>
      ${hol}
      <div id="answer" class="mt16" aria-live="polite">${answerHtml()}</div>
      <p class="quietline"><button type="button" class="link-btn" data-act="reset">Next customer</button></p>`;
  }

  function logPage(p) {
    const cell = (t) => `<li><span class="n num">${t.count}</span><span class="l">${esc(t.label)}</span>${t.cents ? `<span class="tag num">${esc(Core.money(t.cents))}</span>` : ''}</li>`;
    const why = p.why.map((w) => `<li class="item"><div class="grow"><div class="t">${esc(Core.ruleShort(w.id))}</div></div><span class="far num">${w.count}</span></li>`).join('');
    const groups = p.groups.map((g) => `<section class="section"><div class="section-title"><h2>${esc(g.name)}</h2><span class="tag">${plural(g.entries.length, 'answer', 'answers')}</span></div>
      <ul class="list">${g.entries.map((e) => `<li class="item logrow"><span class="chip ${OUT_CLASS[e.out]}">${esc(Core.outOf(e.out).label)}</span><div class="grow"><div class="s">${esc(e.why.map(Core.ruleShort).join(' · '))}</div></div>${e.cents ? `<span class="far num">${esc(Core.money(e.cents))}</span>` : ''}<button type="button" class="btn small ghost" data-act="unlog" data-id="${e.id}" aria-label="Take this answer out of the log">Remove</button></li>`).join('')}</ul></section>`).join('');
    return `${ribbon()}<div class="g-head"><h1>The log</h1><p class="sub">${esc(state.doc.title)} · ${plural(p.count, 'answer', 'answers')} logged</p></div>
      ${p.count ? `<section class="section first"><div class="section-title"><h2>The last seven days</h2><span class="tag">${plural(p.weekCount, 'answer', 'answers')}</span></div><ul class="tally">${p.week.map(cell).join('')}</ul></section>
      <section class="section"><h2>All of it</h2><ul class="tally">${p.all.map(cell).join('')}</ul></section>
      <section class="section"><h2>Why</h2><ul class="list">${why}</ul></section>${groups}
      <p class="muted small mt24">The log holds the day, the answer, the rules that applied and the value if you typed one. Never a customer’s name or what they brought back.</p>`
    : '<p class="empty">Nothing logged yet. Check a return, then tap “Log it”.</p>'}`;
  }

  const sel = (name, cur, labels) => `<select class="input" name="${name}">${Core.CHOICES[name].map((c) => `<option value="${c}"${cur === c ? ' selected' : ''}>${labels[c]}</option>`).join('')}</select>`;
  const GETS = { full: 'Refund', credit: 'Exchange or store credit', no: 'No return' };
  function policyForm(first) {
    const d = state.doc, p = Core.policyOf(d);
    return `<form data-form="policy">
        <label class="field mt16"><span>The shop’s name</span><input class="input" name="title" maxlength="${Core.LIMITS.title}" value="${first && d.title === 'Our shop' ? '' : esc(d.title)}" autocomplete="off" placeholder="Our shop"></label>
        <label class="field"><span>Days to bring it back (0 = no returns unless faulty)</span><input class="input" name="days" inputmode="numeric" value="${p.days}" autocomplete="off"></label>
        <div class="two">
          <label class="field"><span>Gift receipt</span>${sel('gift', p.gift, GETS)}</label>
          <label class="field"><span>No receipt</span>${sel('noReceipt', p.noReceipt, GETS)}</label>
        </div>
        <div class="two">
          <label class="field"><span>Opened or used</span>${sel('opened', p.opened, GETS)}</label>
          <label class="field"><span>Sale items</span>${sel('sale', p.sale, GETS)}</label>
        </div>
        <h3 class="mt8">Holiday returns (optional)</h3>
        <p class="muted small">Anything bought from the first day can come back until the second, however short your usual window.</p>
        <div class="two">
          <label class="field"><span>Bought from</span><input class="input" type="date" name="holFrom" value="${esc(p.holFrom)}"></label>
          <label class="field"><span>Back until</span><input class="input" type="date" name="holUntil" value="${esc(p.holUntil)}"></label>
        </div>
        <p class="err" id="policyErr" hidden></p>
        <button type="submit" class="btn">${first ? 'Save and start checking' : 'Save the policy'}</button>
      </form>`;
  }
  function setupPage() {
    return `<div class="g-head"><h1>Your returns policy</h1><p class="sub">Set it once. Change it whenever you like.</p></div>${policyForm(true)}
      <p class="quietline"><button type="button" class="link-btn" data-act="home">Not now</button></p>`;
  }
  function policyPage(p) {
    const share = state.demo ? '<p class="muted">The example can’t be put on a link.</p>'
      : state.share
        ? `<p class="muted">Open this link on the till, the back-office computer and your team’s phones. Anyone with it can read the policy and the log - and change them - so send it only to people who work the till.</p>
           <code class="linkbox" id="linkbox">${esc(linkUrl())}</code>
           <div class="btn-row"><button type="button" class="btn" data-act="copy-link">Copy the link</button>${navigator.share ? '<button type="button" class="btn ghost" data-act="send-link">Send it</button>' : ''}<button type="button" class="btn danger" data-act="unshare">Switch the link off</button></div>`
        : `<p class="muted">Right now the policy and the log live on this phone. Put them on a link and every till and phone gives the same answer and adds to one log. No account.</p>
           <div class="btn-row"><button type="button" class="btn" data-act="share"${state.busy ? ' disabled' : ''}>Put it on a link</button></div>`;
    return `${ribbon()}<div class="g-head"><h1>The policy</h1><p class="sub">${esc(state.doc.title)}</p></div>
      <section class="section first"><h2>The rules</h2>${policyForm(false)}</section>
      <section class="section"><h2>In plain words</h2><p class="muted">For a sign by the till, the bottom of a receipt or your website.</p>
        <div class="pre" id="policyText">${esc(Core.policyText(state.doc))}</div>
        <button type="button" class="btn ghost" data-act="copy-policy">Copy it</button></section>
      <section class="section"><h2>One answer on every till</h2>${share}</section>
      ${state.demo ? '' : `<section class="section"><h2>See an example</h2><p class="muted">A made-up candle shop with a holiday window and three weeks of answers logged.</p><button type="button" class="btn ghost" data-act="demo">Open the example</button></section>
      <section class="section"><h2>Clear the log</h2><p class="muted">Takes every logged answer out${state.share ? ', on every device with the link' : ''}. The policy stays.</p><button type="button" class="btn danger" data-act="clear"${p.count ? '' : ' disabled'}>Clear the log</button></section>
      <section class="section"><h2>Start again</h2><p class="muted">${state.share ? 'Switch the link off first; then you can clear this phone.' : 'Takes the policy and the log off this phone. It can’t be undone.'}</p>${state.share ? '' : '<button type="button" class="btn danger" data-act="wipe">Start again</button>'}</section>`}
      <section class="section"><h2>What this keeps</h2>
        <p class="muted">The shop’s name, its rules, and one row for each answer you log: the day, the answer, which rules applied and the value if you typed it. Nothing about the customer or the item - there is nowhere to type it. Until you put it on a link, all of it stays on this phone. A shop on a link is kept on our server and deleted 400 days after it was last changed - or at once when you switch the link off. No email, no account, no AI.</p>
        <p class="muted">Returnable applies the rules you set. It is not legal advice and it does not know consumer law where you trade.</p>
      </section>`;
  }

  function render() {
    const any = state.doc.ready || state.demo || Boolean(state.share);
    if (!any) state.tab = 'check';
    $('tabbar').hidden = !any;
    $('topnav').hidden = !any;
    for (const b of document.querySelectorAll('[data-act="tab"]')) {
      if (b.dataset.tab === state.tab) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
    }
    if (!any) { main.innerHTML = state.setup ? setupPage() : landing(); return; }
    const p = Core.plan(state.doc, today());
    main.innerHTML = state.tab === 'log' ? logPage(p) : state.tab === 'policy' ? policyPage(p) : checkPage(p);
  }
  /** The till: a tap changes the facts and only the answer is redrawn, so
   *  the form keeps its focus. */
  function readFacts(form) {
    const r = form.querySelector('input[name="receipt"]:checked');
    const bought = form.elements.bought.value;
    state.facts = {
      bought: Core.isDay(bought) ? bought : '',
      receipt: r && Core.RECEIPTS.includes(r.value) ? r.value : 'yes',
      opened: form.elements.opened.checked, sale: form.elements.sale.checked, faulty: form.elements.faulty.checked,
    };
    const a = $('answer');
    if (a) a.innerHTML = answerHtml();
  }

  /* ---------------------------------------------------------------- *
   * Sheets
   * ---------------------------------------------------------------- */
  let lastFocus = null;
  const sheetOpen = () => !sheet.hidden;
  function openSheet(label, html) {
    lastFocus = document.activeElement;
    sheet.setAttribute('aria-label', label);
    sheet.innerHTML = `<button type="button" class="btn small ghost close" data-act="close">Close</button>${html}`;
    sheet.hidden = false; sheetBack.hidden = false;
    document.body.classList.add('sheet-open');
    const h = sheet.querySelector('h2');
    if (h) { h.tabIndex = -1; h.focus(); }
  }
  function closeSheet() {
    if (!sheetOpen()) return;
    sheet.hidden = true; sheetBack.hidden = true; sheet.innerHTML = '';
    document.body.classList.remove('sheet-open');
    if (lastFocus && document.contains(lastFocus)) lastFocus.focus();
    render();
  }

  function hideSheet() {
    sheet.hidden = true; sheetBack.hidden = true; sheet.innerHTML = '';
    document.body.classList.remove('sheet-open');
  }
  function showErr(id, msg) { const el = $(id); if (el) { el.textContent = msg; el.hidden = false; } else toast(msg); }

  /* ---------------------------------------------------------------- *
   * Forms
   * ---------------------------------------------------------------- */
  async function submitPolicy(form) {
    const v = (n) => form.elements[n].value;
    const days = /^\d{1,3}$/.test(v('days').trim()) ? Number(v('days').trim()) : NaN;
    const policy = { days, gift: v('gift'), noReceipt: v('noReceipt'), opened: v('opened'), sale: v('sale'), holFrom: v('holFrom'), holUntil: v('holUntil') };
    try { Core.act(state.doc, { t: 'policy', policy, title: v('title') }, ctx()); }
    catch (e) { showErr('policyErr', e.message); return; }
    const first = !state.doc.ready;
    await change({ t: 'policy', policy, title: v('title') });
    state.setup = false;
    if (first) { state.tab = 'check'; render(); window.scrollTo(0, 0); }
    toast(first ? 'Policy set. Ask it anything.' : 'Policy saved.');
  }
  async function submitLog(form) {
    const cents = Core.parseMoney(form.elements.cents.value);
    if (cents === null) { showErr('logErr', 'Type the value as an amount, like 24.99 - or leave it empty.'); return; }
    const card = document.querySelector('.answer[data-out]');
    if (!card) return;
    const f = state.facts;
    let a;
    try { a = Core.decide(state.doc, f.faulty && !f.bought && f.receipt !== 'none' ? { ...f, bought: today() } : f, today()); }
    catch (e) { showErr('logErr', e.message); return; }
    const ok = await change({ t: 'log', id: newId('e'), entry: { d: today(), out: a.out, why: a.why, cents } });
    if (!ok) return;
    state.facts = noFacts();
    render();
    toast(`Logged: ${Core.outOf(a.out).label.toLowerCase()}.`);
    say('Logged. Ready for the next customer.');
  }

  /* ---------------------------------------------------------------- *
   * Sharing
   * ---------------------------------------------------------------- */
  const linkUrl = () => (state.share ? `${location.origin}${BASE}#l=${state.share.id}.${state.share.key}` : '');
  async function copy(text, done) {
    try { await navigator.clipboard.writeText(text); toast(done); }
    catch (e) { openSheet('Copy this', `<h2>Copy this</h2><div class="pre">${esc(text)}</div>`); }
  }
  async function startShare() {
    if (state.busy) return;
    state.busy = true; render();
    try {
      const { id, t, v, ...body } = state.doc;
      const out = await api('POST', 'api/lists', body);
      state.share = { id: out.id, key: out.key };
      ls.set(SHARE_KEY, state.share);
      setDoc(out.g);
      toast('It’s on a link now.');
    } catch (e) { toast(e.message); }
    state.busy = false; render();
  }
  async function stopShare() {
    try { await api('DELETE', `api/l/${state.share.id}`); } catch (e) { if (e.code !== 'gone') { toast(e.message); return; } }
    closeSheet();
    unshared('Link switched off. This phone kept its copy.');
  }
  /** A link was opened: #l=<id>.<key>. The key is read, taken out of the
   *  address bar at once, and sent only in a header from here on. */
  let pending = null;
  async function openLink(link) {
    history.replaceState(null, '', location.pathname + location.search);
    if (state.share && state.share.id === link.id) { await refresh(); return; }
    if (state.share || state.doc.ready) {
      pending = link;
      openSheet('Open this shop', `<h2>Open this shop?</h2>
        <p>This phone already has a policy of its own. Opening this one replaces it here.</p>
        <button type="button" class="btn block" data-act="take-link">Open this shop</button>
        <button type="button" class="btn ghost block" data-act="close">Keep my own</button>`);
      return;
    }
    await takeLink(link);
  }
  async function takeLink(link) {
    const was = state.share;
    state.share = link;
    try {
      const out = await api('GET', `api/l/${link.id}`);
      ls.set(SHARE_KEY, link);
      state.demo = false; mine = null;
      setDoc(out.g);
      state.tab = 'check';
      toast('Shop opened.');
    } catch (e) {
      state.share = was;
      toast(e.code === 'gone' ? 'That link doesn’t open a shop any more.' : e.message);
    }
    render();
  }

  /* ---------------------------------------------------------------- *
   * The example
   * ---------------------------------------------------------------- */
  function enterDemo() {
    if (state.demo) return;
    mine = { doc: state.doc, share: state.share };
    state.demo = true; state.share = null;
    state.doc = { ...Core.view(Demo.make(today())), v: 1 };
    state.tab = 'check'; state.facts = noFacts();
    render();
    main.focus();
  }
  function leaveDemo() {
    if (!state.demo) return;
    state.demo = false;
    state.doc = mine ? mine.doc : readLocal();
    state.share = mine ? mine.share : null;
    mine = null;
    state.tab = 'check'; state.facts = noFacts();
    if (location.hash === '#try') history.replaceState(null, '', location.pathname + location.search);
    render();
  }

  /* ---------------------------------------------------------------- *
   * Taps
   * ---------------------------------------------------------------- */
  const acts = {
    home(e) { e.preventDefault(); closeSheet(); state.tab = 'check'; state.setup = false; render(); window.scrollTo(0, 0); },
    tab(e, el) { state.tab = el.dataset.tab; render(); window.scrollTo(0, 0); main.focus({ preventScroll: true }); },
    setup() { state.setup = true; render(); window.scrollTo(0, 0); main.focus({ preventScroll: true }); },
    ago(e, el) {
      const n = Number(el.dataset.days);
      const form = el.closest('form');
      if (!form || !Number.isInteger(n) || n < 0 || n > 400) return;
      form.elements.bought.value = Core.addDays(today(), -n);
      readFacts(form);
    },
    reset() { state.facts = noFacts(); render(); window.scrollTo(0, 0); },
    close() { pending = null; closeSheet(); },
    async unlog(e, el) { await change({ t: 'unlog', id: el.dataset.id }); toast('Taken out of the log.'); },
    'copy-policy'() { copy(Core.policyText(state.doc), 'Copied.'); },
    'copy-link'() { copy(linkUrl(), 'Link copied.'); },
    'send-link'() { navigator.share({ title: 'Returnable', text: state.doc.title, url: linkUrl() }).catch(() => {}); },
    share() { startShare(); },
    unshare() {
      openSheet('Switch the link off', `<h2>Switch the link off?</h2><p>The link stops working and the copy on our server is deleted. This phone keeps the policy and the log; any other device keeps what it last saw.</p>
        <button type="button" class="btn danger block" data-act="unshare-yes">Switch it off</button><button type="button" class="btn ghost block" data-act="close">Keep the link</button>`);
    },
    'unshare-yes'() { stopShare(); },
    'take-link'() { const l = pending; pending = null; hideSheet(); if (l) takeLink(l); },
    demo() { closeSheet(); enterDemo(); window.scrollTo(0, 0); },
    'leave-demo'() { leaveDemo(); window.scrollTo(0, 0); },
    clear() {
      openSheet('Clear the log', `<h2>Clear the log?</h2><p>Every logged answer goes. The policy stays. It can’t be undone.</p>
        <button type="button" class="btn danger block" data-act="clear-yes">Clear it</button><button type="button" class="btn ghost block" data-act="close">Keep it</button>`);
    },
    async 'clear-yes'() { hideSheet(); await change({ t: 'clear' }); render(); toast('Log cleared.'); },
    wipe() {
      openSheet('Start again', `<h2>Start again?</h2><p>The policy and the log come off this phone. It can’t be undone.</p>
        <button type="button" class="btn danger block" data-act="wipe-yes">Start again</button><button type="button" class="btn ghost block" data-act="close">Keep it</button>`);
    },
    'wipe-yes'() { ls.del(LIST_KEY); state.doc = blank(); state.tab = 'check'; state.setup = false; state.facts = noFacts(); closeSheet(); toast('Cleared.'); },
  };
  document.addEventListener('click', (e) => {
    const el = e.target.closest('[data-act]');
    if (!el) return;
    const fn = acts[el.dataset.act];
    if (fn) fn(e, el);
  });
  const forms = { policy: submitPolicy, log: submitLog, check() {} };
  document.addEventListener('submit', (e) => {
    const f = e.target.closest('form[data-form]');
    if (!f) return;
    e.preventDefault();
    if (forms[f.dataset.form]) forms[f.dataset.form](f);
  });
  document.addEventListener('change', (e) => {
    const f = e.target.closest('form[data-form="check"]');
    if (f) readFacts(f);
  });
  sheetBack.addEventListener('click', () => { pending = null; closeSheet(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && sheetOpen()) { pending = null; closeSheet(); } });
  $('skip').addEventListener('click', (e) => { e.preventDefault(); main.focus(); });

  /* ---------------------------------------------------------------- *
   * Start
   * ---------------------------------------------------------------- */
  function route() {
    const h = location.hash;
    const link = /^#l=/.test(h) ? Core.parseLink(h.slice(3)) : null;
    if (link) { openLink(link); return; }
    if (h === '#try') enterDemo();
  }
  window.addEventListener('hashchange', route);
  render();
  route();
  if (state.share) refresh(true);
  // A shop on a link is re-read every 20 seconds while the page is showing.
  setInterval(() => { if (state.share && !state.demo && document.visibilityState === 'visible' && !sheetOpen()) refresh(true); }, 20000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') refresh(true); });
}());
