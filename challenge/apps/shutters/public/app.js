// Shutters' page. The rules are in shutters-core.js; this file draws
// what they say and sends taps. A shop's hours live on this phone
// (localStorage) until they are put on a link; from then they are read
// from and written to the server, and this phone keeps a copy. Opened by
// the customers' link (#v=) the page only reads: it shows whether the shop
// is open and stores nothing. See ../CLAUDE.md.
//
// Every URL is relative to BASE, so the app works under any mount. No
// inline script, no on*= handler and no style attribute: clicks come
// through one listener on `data-act`, forms through one on `submit`.
(function () {
  'use strict';
  const Core = window.ShuttersCore;
  const Demo = window.ShuttersDemo;
  const BASE = location.pathname.replace(/[^/]*$/, '');
  const LIST_KEY = 'shutters-list-v1';
  const SHARE_KEY = 'shutters-share-v1';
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

  /** The minute of the day by this device's clock. */
  function minuteNow() { const d = new Date(); return d.getHours() * 60 + d.getMinutes(); }

  /* ---------------------------------------------------------------- *
   * State
   * ---------------------------------------------------------------- */
  const blank = () => ({ id: '', title: 'Our shop', h24: false, v: 0, week: { ...Core.USUAL }, days: {} });
  function readLocal() {
    const d = ls.get(LIST_KEY);
    if (!d || typeof d !== 'object') return blank();
    const v = Core.view({ ...d, v: Number(d.v) || 0 });
    return { ...v, v: Number(v.t) || 0 };
  }
  const state = {
    doc: readLocal(),
    made: Boolean(ls.get(LIST_KEY)),   // this phone has a shop of its own
    share: (() => { const s = ls.get(SHARE_KEY); return s && Core.isListId(s.id) && Core.isKey(s.key) ? s : null; })(),
    viewer: null,  // {id, key, g}: opened by the customers' link; read-only, nothing stored
    demo: false,
    tab: 'hours',
    busy: false,
  };
  let mine = null; // this phone's own shop, set aside while the example is open

  function save() {
    if (state.demo) return;
    const { id, t, ...rest } = state.doc;
    ls.set(LIST_KEY, rest);
    state.made = true;
  }
  function setDoc(g) {
    state.doc = { ...g, v: Number(g.t) || 0 };
    save();
  }
  const ctx = () => ({ now: Date.now(), today: today() });

  /* ---------------------------------------------------------------- *
   * The server (only for a shared list)
   * ---------------------------------------------------------------- */
  async function api(method, url, body, key) {
    const headers = {};
    // The key asked for (a customer's page reading), else this phone's own.
    if (key) headers['X-Shutters-Link'] = key;
    else if (state.share) headers['X-Shutters-Link'] = state.share.key;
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
      if (out.look && Core.isKey(out.look) && state.share.look !== out.look) { state.share = { ...state.share, look: out.look }; ls.set(SHARE_KEY, state.share); }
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
    if (state.demo) return '<p class="ribbon noprint">This is an example - a made-up bookshop. Tap anything; nothing is saved. <button type="button" class="link-btn" data-act="leave-demo">Back to your own shop</button></p>';
    if (state.share) return '<p class="ribbon noprint">On a link: change the hours here and the customers’ link changes with them.</p>';
    return '';
  }

  function landing() {
    return `<section class="hero">
      <h1>Are you open on Christmas Eve? Say it once.</h1>
      <p class="lede">Set your shop’s holiday hours in a minute. Shutters gives you a sign to print for the door, the words to paste on your website and socials, and one link that tells customers whether you are open right now.</p>
      <div class="btn-row">
        <button type="button" class="btn" data-act="setup">Set your hours</button>
        <button type="button" class="btn ghost" data-act="demo">See an example</button>
      </div>
    </section>
    <section class="section">
      <h2>How it works</h2>
      <ol class="steps">
        <li><span class="n">1</span><div><h3>Your usual week</h3><p class="muted mb0">When you open and close, each day. Joined up where days match.</p></div></li>
        <li><span class="n">2</span><div><h3>The days that are different</h3><p class="muted mb0">Closed on the 25th, shut at two on Christmas Eve, a late night on the 23rd. The usual ones are a tap.</p></div></li>
        <li><span class="n">3</span><div><h3>Tell everyone, the same thing</h3><p class="muted mb0">A sign for the door, words to paste, and a link that answers “are you open?” - today and for the next two weeks.</p></div></li>
      </ol>
    </section>
    <section class="section">
      <p class="muted small">Free, no sign-in, no AI. Your hours stay on this phone unless you put them on a link. Shutters does not update your map listing or any other site: paste the words there yourself.</p>
    </section>`;
  }

  const statusCard = (s) => `<div class="card stand ${s.open ? (s.soon ? 'warn' : 'ok') : 'shut'}"><p class="k">${s.open ? (s.soon ? 'Closing soon' : 'Open now') : 'Closed now'}</p><p class="what">${esc(s.words)}</p>${s.label ? `<p class="how">${esc(s.label)}</p>` : ''}</div>`;
  const dayRows = (rows) => rows.map((n) => `<li class="hrow${n.special ? ' special' : ''}"><span class="hd">${esc(n.name)}${n.label ? `<span class="hl">${esc(n.label)}</span>` : ''}</span><span class="hh num${n.closed ? ' closed' : ''}">${esc(n.hours)}</span></li>`).join('');

  function hoursPage(p) {
    const coming = p.coming.map((d) => `<li><button type="button" class="item" data-act="day" data-id="${d.id}"><span class="grow"><span class="t">${esc(d.name)}${d.label ? ` · ${esc(d.label)}` : ''}</span><span class="s">Usually ${esc(d.usual)}</span></span><span class="hh num${d.x ? ' closed' : ''}">${esc(d.hours)}</span></button></li>`).join('');
    const sug = p.suggest.length && !p.full ? `<div class="picks">${p.suggest.map((s) => `<button type="button" class="gbtn" data-act="day" data-new="${s.id}">+ ${esc(s.label)}</button>`).join('')}</div>` : '';
    const week = Core.WEEK.map((k) => `<li><button type="button" class="item" data-act="week" data-day="${k}"><span class="grow"><span class="t">${Core.WEEK_NAMES[k]}</span></span><span class="hh num${p.week[k].x ? ' closed' : ''}">${esc(Core.hoursWords(p.week[k], state.doc.h24))}</span></button></li>`).join('');
    return `${ribbon()}<div class="g-head"><h1>${esc(state.doc.title)}</h1><p class="sub">Opening hours</p></div>
      ${statusCard(p.status)}
      <section class="section first"><div class="section-title"><h2>Special days</h2><span class="tag">${plural(p.coming.length, 'day', 'days')}</span></div>
        ${coming ? `<ul class="list">${coming}</ul>` : '<p class="muted">The days your hours are different: a holiday closed, a short day, a late night.</p>'}
        ${sug}
        ${p.full ? '' : '<div class="addbar"><button type="button" class="btn" data-act="day">Add a special day</button></div>'}
        ${p.past ? `<p class="quietline muted small">${plural(p.past, 'special day has', 'special days have')} passed. <button type="button" class="link-btn" data-act="tidy">Clear ${p.past === 1 ? 'it' : 'them'}</button></p>` : ''}
      </section>
      <section class="section"><h2>The usual week</h2><ul class="list">${week}</ul></section>`;
  }

  function signHtml(p) {
    const special = p.coming.map((d) => `<li class="hrow"><span class="hd">${esc(d.name)}${d.label ? `<span class="hl">${esc(d.label)}</span>` : ''}</span><span class="hh num${d.x ? ' closed' : ''}">${esc(d.hours)}</span></li>`).join('');
    const usual = p.weekLines.map((w) => `<li class="hrow"><span class="hd">${esc(w.days)}</span><span class="hh num${w.hours === 'Closed' ? ' closed' : ''}">${esc(w.hours)}</span></li>`).join('');
    return `<div class="sign" id="sign">
        <p class="sign-shop">${esc(state.doc.title)}</p>
        <p class="sign-head">${p.coming.length ? 'Holiday hours' : 'Opening hours'}</p>
        ${special ? `<ul class="hlist">${special}</ul><p class="sign-sub">All other days</p>` : ''}
        <ul class="hlist">${usual}</ul>
      </div>`;
  }
  function signPage(p) {
    return `${ribbon()}<div class="g-head noprint"><h1>The sign</h1><p class="sub">For the door, and the same words for everywhere else.</p></div>
      ${signHtml(p)}
      <div class="btn-row mt16 noprint"><button type="button" class="btn" data-act="print">Print the sign</button><button type="button" class="btn ghost" data-act="copy-sign">Copy the words</button></div>
      <p class="muted small mt16 noprint">Paste the words on your website, your map listing, a post and your email footer. The sign shows the special days still to come; add them under Hours.</p>`;
  }

  function morePage() {
    const links = state.demo ? '<p class="muted">The example can’t be put on a link.</p>'
      : state.share
        ? `<h3 class="mt16">For customers</h3><p class="muted">Put this in your bio, on your website or in a text. It shows whether you are open right now and the next two weeks. It can only read.</p>
           <code class="linkbox" id="lookbox">${esc(lookUrl())}</code>
           <div class="btn-row"><button type="button" class="btn" data-act="copy-look">Copy the customers’ link</button>${navigator.share ? '<button type="button" class="btn ghost" data-act="send-look">Send it</button>' : ''}</div>
           <h3 class="mt24">For you and your staff</h3><p class="muted">This one changes the hours. Anyone with it can - so keep it to people who should.</p>
           <code class="linkbox" id="linkbox">${esc(linkUrl())}</code>
           <div class="btn-row"><button type="button" class="btn ghost" data-act="copy-link">Copy the staff link</button><button type="button" class="btn danger" data-act="unshare">Switch both links off</button></div>`
        : `<p class="muted">Right now the hours live on this phone. Put them on a link and you get two: one for customers, which shows whether you are open and can only read, and one for you and your staff, which changes the hours. No account.</p>
           <div class="btn-row"><button type="button" class="btn" data-act="share"${state.busy ? ' disabled' : ''}>Put the hours on a link</button></div>`;
    return `${ribbon()}<div class="g-head"><h1>More</h1></div>
      <section class="section first"><h2>The links</h2>${links}</section>
      <section class="section"><h2>The shop</h2>
        <form data-form="details">
          <label class="field mt16"><span>Its name</span><input class="input" name="title" maxlength="${Core.LIMITS.title}" value="${esc(state.doc.title)}" autocomplete="off"></label>
          <label class="field"><span>Times read as</span><select class="input" name="h24"><option value="12"${state.doc.h24 ? '' : ' selected'}>9am - 5:30pm</option><option value="24"${state.doc.h24 ? ' selected' : ''}>09:00 - 17:30</option></select></label>
          <p class="err" id="detailsErr" hidden></p>
          <button type="submit" class="btn ghost">Save</button>
        </form>
      </section>
      ${state.demo ? '' : `<section class="section"><h2>See an example</h2><p class="muted">A made-up bookshop with its Christmas and New Year hours set.</p><button type="button" class="btn ghost" data-act="demo">Open the example</button></section>
      <section class="section"><h2>Start again</h2><p class="muted">${state.share ? 'Switch the links off first; then you can clear this phone.' : 'Takes the hours off this phone. It can’t be undone.'}</p>${state.share ? '' : '<button type="button" class="btn danger" data-act="wipe">Start again</button>'}</section>`}
      <section class="section"><h2>What this keeps</h2>
        <p class="muted">The shop’s name, its usual week and its special days. Until you put them on a link, all of it stays on this phone. Hours on a link are kept on our server so the links work, and deleted 400 days after they were last changed - or at once when you switch the links off. No email, no account, no AI, and nothing about who looked.</p>
        <p class="muted">“Open now” goes by the clock of the phone that is looking, so it is right for customers near you. Hours that run past midnight are not handled: close at 23:59.</p>
      </section>`;
  }

  /** What a customer sees: is it open, and the next two weeks. */
  function viewerPage() {
    const g = state.viewer.g;
    const p = Core.plan(g, today(), minuteNow());
    const usual = p.weekLines.map((w) => `<li class="hrow"><span class="hd">${esc(w.days)}</span><span class="hh num${w.hours === 'Closed' ? ' closed' : ''}">${esc(w.hours)}</span></li>`).join('');
    return `<div class="g-head"><h1>${esc(g.title)}</h1><p class="sub">Opening hours</p></div>
      ${statusCard(p.status)}
      <section class="section first"><h2>The next two weeks</h2><ul class="hlist">${dayRows(p.next)}</ul></section>
      <section class="section"><h2>Usual hours</h2><ul class="hlist">${usual}</ul></section>
      <p class="muted small mt24">“Open now” goes by your phone’s clock. Made with <a href="./">Shutters</a>.</p>`;
  }

  function render() {
    if (state.viewer) {
      $('tabbar').hidden = true; $('topnav').hidden = true;
      main.innerHTML = viewerPage();
      return;
    }
    const any = state.made || state.demo || Boolean(state.share);
    if (!any) state.tab = 'hours';
    $('tabbar').hidden = !any;
    $('topnav').hidden = !any;
    for (const b of document.querySelectorAll('[data-act="tab"]')) {
      if (b.dataset.tab === state.tab) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
    }
    if (!any) { main.innerHTML = landing(); return; }
    const p = Core.plan(state.doc, today(), minuteNow());
    main.innerHTML = state.tab === 'sign' ? signPage(p) : state.tab === 'more' ? morePage() : hoursPage(p);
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
  const hoursFields = (h) => `<label class="check"><input type="checkbox" name="x"${h.x ? ' checked' : ''}><span>Closed all day</span></label>
        <div class="two">
          <label class="field"><span>Opens</span><input class="input" type="time" name="o" value="${esc(h.o || '09:00')}"></label>
          <label class="field"><span>Closes</span><input class="input" type="time" name="c" value="${esc(h.c || '17:30')}"></label>
        </div>`;
  const readHours = (form) => (form.elements.x.checked ? { x: true } : { o: form.elements.o.value, c: form.elements.c.value });
  function weekSheet(day) {
    if (!Core.WEEK.includes(day)) return;
    openSheet(Core.WEEK_NAMES[day], `<h2>${Core.WEEK_NAMES[day]}s</h2>
      <form data-form="week" data-day="${day}">
        ${hoursFields(Core.weekOf(state.doc)[day])}
        <p class="err" id="weekErr" hidden></p>
        <button type="submit" class="btn block">Save</button>
      </form>`);
  }
  /** A special day: one already set, a suggested one (`fresh`), or new. */
  function daySheet(cur, fresh) {
    const day = cur ? cur.day : fresh ? fresh.day : '';
    const usual = day ? Core.weekOf(state.doc)[Core.weekdayOf(day)] : { o: '09:00', c: '17:30' };
    const h = cur || (fresh ? { x: true } : usual);
    openSheet(cur ? 'Change a special day' : 'Add a special day', `<h2>${cur ? esc(Core.dayShort(cur.day)) : 'A special day'}</h2>
      <form data-form="day" data-id="${cur ? cur.id : ''}">
        ${cur ? '' : `<label class="field"><span>Which day?</span><input class="input" type="date" name="day" value="${esc(day)}" min="${today()}"></label>`}
        <label class="field"><span>What is it? (optional)</span><input class="input" name="label" maxlength="${Core.LIMITS.label}" value="${esc(cur ? cur.label : fresh ? fresh.label : '')}" autocomplete="off" placeholder="Christmas Eve"></label>
        ${hoursFields(h)}
        <p class="err" id="dayErr" hidden></p>
        <button type="submit" class="btn block">${cur ? 'Save' : 'Add it'}</button>
        ${cur ? `<button type="button" class="btn danger block" data-act="unday" data-id="${cur.id}">Back to the usual hours</button>` : ''}
      </form>`);
  }
  async function submitWeek(form) {
    const action = { t: 'week', day: form.dataset.day, hours: readHours(form) };
    try { Core.act(state.doc, action, ctx()); } catch (e) { showErr('weekErr', e.message); return; }
    hideSheet();
    await change(action);
    render();
    toast('Saved.');
  }
  async function submitDay(form) {
    const day = form.dataset.id ? '' : form.elements.day.value;
    if (!form.dataset.id && !Core.isDay(day)) { showErr('dayErr', 'Which day?'); return; }
    const action = { t: 'day', id: form.dataset.id || Core.idOfDay(day), hours: { ...readHours(form), label: form.elements.label.value } };
    try { Core.act(state.doc, action, ctx()); } catch (e) { showErr('dayErr', e.message); return; }
    hideSheet();
    await change(action);
    render();
    toast(form.dataset.id ? 'Saved.' : 'Added.');
  }
  async function submitDetails(form) {
    const action = { t: 'details', title: form.elements.title.value, h24: form.elements.h24.value === '24' };
    try { Core.act(state.doc, action, ctx()); } catch (e) { showErr('detailsErr', e.message); return; }
    await change(action);
    render();
    toast('Saved.');
  }

  /* ---------------------------------------------------------------- *
   * The links
   * ---------------------------------------------------------------- */
  const linkUrl = () => (state.share ? `${location.origin}${BASE}#l=${state.share.id}.${state.share.key}` : '');
  const lookUrl = () => (state.share && state.share.look ? `${location.origin}${BASE}#v=${state.share.id}.${state.share.look}` : '');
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
      state.share = { id: out.id, key: out.key, look: out.look };
      ls.set(SHARE_KEY, state.share);
      setDoc(out.g);
      toast('The links are ready.');
    } catch (e) { toast(e.message); }
    state.busy = false; render();
  }
  async function stopShare() {
    try { await api('DELETE', `api/l/${state.share.id}`); } catch (e) { if (e.code !== 'gone') { toast(e.message); return; } }
    closeSheet();
    unshared('Links switched off. This phone kept the hours.');
  }
  /** The staff link was opened: #l=<id>.<key>. The key is read, taken out
   *  of the address bar at once, and sent only in a header from here on. */
  let pending = null;
  async function openLink(link) {
    history.replaceState(null, '', location.pathname + location.search);
    state.viewer = null;
    if (state.share && state.share.id === link.id) { await refresh(); return; }
    if (state.share || state.made) {
      pending = link;
      openSheet('Open these hours', `<h2>Open these hours?</h2>
        <p>This phone already has a shop of its own. Opening this one replaces it here.</p>
        <button type="button" class="btn block" data-act="take-link">Open these hours</button>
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
      if (out.can !== 'edit') throw Object.assign(new Error('gone'), { code: 'gone' });
      state.share = { ...link, look: Core.isKey(out.look) ? out.look : '' };
      ls.set(SHARE_KEY, state.share);
      state.demo = false; mine = null;
      setDoc(out.g);
      state.tab = 'hours';
      toast('Hours opened.');
    } catch (e) {
      state.share = was;
      toast(e.code === 'gone' ? 'That link doesn’t open a shop’s hours any more.' : e.message);
    }
    render();
  }
  /** The customers' link was opened: #v=<id>.<key>. It only reads. The
   *  key stays in the address bar - it is meant to be handed out, and a
   *  customer who reloads or bookmarks the page needs it - and nothing is
   *  stored on their phone. */
  async function openView(link) {
    const v = { id: link.id, key: link.key, g: null };
    try {
      const out = await api('GET', `api/l/${link.id}`, undefined, link.key);
      v.g = out.g;
      state.viewer = v; state.demo = false;
      closeSheet();
      render();
    } catch (e) {
      state.viewer = null;
      render();
      toast(e.code === 'gone' ? 'That link doesn’t open a shop’s hours any more.' : e.message);
    }
  }
  async function refreshView() {
    const v = state.viewer;
    if (!v || !v.g) return;
    try {
      const out = await api('GET', `api/l/${v.id}?since=${encodeURIComponent(v.g.t)}`, undefined, v.key);
      if (state.viewer === v && out.g) v.g = out.g;
    } catch (e) { /* keep showing what was last read */ }
    if (state.viewer === v) render();
  }

  /* ---------------------------------------------------------------- *
   * The example
   * ---------------------------------------------------------------- */
  function enterDemo() {
    if (state.demo) return;
    mine = { doc: state.doc, share: state.share };
    state.demo = true; state.share = null; state.viewer = null;
    state.doc = { ...Core.view(Demo.make(today())), v: 1 };
    state.tab = 'hours';
    render();
    main.focus();
  }
  function leaveDemo() {
    if (!state.demo) return;
    state.demo = false;
    state.doc = mine ? mine.doc : readLocal();
    state.share = mine ? mine.share : null;
    mine = null;
    state.tab = 'hours';
    if (location.hash === '#try') history.replaceState(null, '', location.pathname + location.search);
    render();
  }

  /* ---------------------------------------------------------------- *
   * Taps
   * ---------------------------------------------------------------- */
  const acts = {
    home(e) { if (state.viewer) return; e.preventDefault(); closeSheet(); state.tab = 'hours'; render(); window.scrollTo(0, 0); },
    tab(e, el) { state.tab = el.dataset.tab; render(); window.scrollTo(0, 0); main.focus({ preventScroll: true }); },
    setup() { save(); state.tab = 'hours'; render(); window.scrollTo(0, 0); main.focus({ preventScroll: true }); toast('Start with your usual week, then the special days.'); },
    week(e, el) { weekSheet(el.dataset.day); },
    day(e, el) {
      if (el.dataset.id) { const cur = Core.daysOf(state.doc).find((d) => d.id === el.dataset.id); if (cur) daySheet(cur, null); return; }
      const s = el.dataset.new ? Core.suggest(state.doc, today()).find((x) => x.id === el.dataset.new) : null;
      daySheet(null, s || null);
    },
    close() { pending = null; closeSheet(); },
    async unday(e, el) { const id = el.dataset.id; hideSheet(); await change({ t: 'unday', id }); render(); toast('Back to the usual hours.'); },
    async tidy() { await change({ t: 'tidy' }); render(); toast('Cleared.'); },
    print() { window.print(); },
    'copy-sign'() { copy(Core.signText(state.doc, today()), 'Copied.'); },
    'copy-link'() { copy(linkUrl(), 'Staff link copied.'); },
    'copy-look'() { copy(lookUrl(), 'Customers’ link copied.'); },
    'send-look'() { navigator.share({ title: state.doc.title, text: `${state.doc.title} - opening hours`, url: lookUrl() }).catch(() => {}); },
    share() { startShare(); },
    unshare() {
      openSheet('Switch the links off', `<h2>Switch both links off?</h2><p>The customers’ link and the staff link stop working, and the copy on our server is deleted. This phone keeps the hours.</p>
        <button type="button" class="btn danger block" data-act="unshare-yes">Switch them off</button><button type="button" class="btn ghost block" data-act="close">Keep the links</button>`);
    },
    'unshare-yes'() { stopShare(); },
    'take-link'() { const l = pending; pending = null; hideSheet(); if (l) takeLink(l); },
    demo() { closeSheet(); enterDemo(); window.scrollTo(0, 0); },
    'leave-demo'() { leaveDemo(); window.scrollTo(0, 0); },
    wipe() {
      openSheet('Start again', `<h2>Start again?</h2><p>The hours come off this phone. It can’t be undone.</p>
        <button type="button" class="btn danger block" data-act="wipe-yes">Start again</button><button type="button" class="btn ghost block" data-act="close">Keep them</button>`);
    },
    'wipe-yes'() { ls.del(LIST_KEY); state.doc = blank(); state.made = false; state.tab = 'hours'; closeSheet(); toast('Cleared.'); },
  };
  document.addEventListener('click', (e) => {
    const el = e.target.closest('[data-act]');
    if (!el) return;
    const fn = acts[el.dataset.act];
    if (fn) fn(e, el);
  });
  const forms = { week: submitWeek, day: submitDay, details: submitDetails };
  document.addEventListener('submit', (e) => {
    const f = e.target.closest('form[data-form]');
    if (!f) return;
    e.preventDefault();
    if (forms[f.dataset.form]) forms[f.dataset.form](f);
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
    const look = /^#v=/.test(h) ? Core.parseLink(h.slice(3)) : null;
    if (look) { openView(look); return; }
    if (state.viewer) { state.viewer = null; render(); }
    if (h === '#try') enterDemo();
  }
  window.addEventListener('hashchange', route);
  render();
  route();
  if (state.share && !state.viewer) refresh(true);
  // Hours on a link are re-read every 20 seconds while the page is showing;
  // a customer's page every minute, which also moves "open now" on.
  setInterval(() => { if (state.share && !state.viewer && !state.demo && document.visibilityState === 'visible' && !sheetOpen()) refresh(true); }, 20000);
  setInterval(() => { if (document.visibilityState !== 'visible' || sheetOpen()) return; if (state.viewer) refreshView(); else if (state.tab === 'hours') render(); }, 60000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState !== 'visible') return; if (state.viewer) refreshView(); else refresh(true); });
}());
