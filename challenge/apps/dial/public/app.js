// Dial's page. The rules are in dial-core.js; this file draws what
// they say and sends taps. A list lives on this phone (localStorage)
// until it is put on a link; a list on a link is read from and written
// to the server, and this phone keeps a copy. See ../CLAUDE.md.
//
// Every URL is relative to BASE, so the app works under any mount. No
// inline script, no on*= handler and no style attribute: clicks come
// through one listener on `data-act`, forms through one on `submit`.
(function () {
  'use strict';
  const Core = window.DialCore;
  const Demo = window.DialDemo;
  const BASE = location.pathname.replace(/[^/]*$/, '');
  const LIST_KEY = 'dial-list-v1';
  const SHARE_KEY = 'dial-share-v1';
  const $ = (id) => document.getElementById(id);
  const main = $('main'), sheet = $('sheet'), sheetBack = $('sheetBack');

  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  function newId(prefix) {
    const b = new Uint8Array(4);
    crypto.getRandomValues(b);
    return `${prefix}${Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('')}`;
  }
  const ls = {
    get(k) { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch (e) { return null; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* storage refused by the browser: the page still works until it is closed */ } },
    del(k) { try { localStorage.removeItem(k); } catch (e) { /* nothing to remove */ } },
  };

  /* ---------------------------------------------------------------- *
   * State
   * ---------------------------------------------------------------- */
  const blank = () => ({ id: '', title: 'Home', cur: '$', v: 0, meters: {}, reads: {} });
  function readLocal() {
    const d = ls.get(LIST_KEY);
    if (!d || typeof d !== 'object') return blank();
    const v = Core.view({ ...d, v: Number(d.v) || 0 });
    return { ...v, v: Number(v.t) || 0 };
  }
  const state = {
    doc: readLocal(),
    made: Boolean(ls.get(LIST_KEY)),
    share: (() => { const s = ls.get(SHARE_KEY); return s && Core.isListId(s.id) && Core.isKey(s.key) ? s : null; })(),
    demo: false,
    tab: 'meters',
    busy: false,
  };
  let mine = null; // this phone's own list, set aside while the example is open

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
  /** Today on this phone's own calendar, as the rules want it. */
  function today() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }
  const money = (n) => Core.showMoney(n, state.doc.cur);

  /* ---------------------------------------------------------------- *
   * The server (only for a shared list)
   * ---------------------------------------------------------------- */
  async function api(method, url, body) {
    const headers = {};
    if (state.share) headers['X-Dial-Link'] = state.share.key;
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
   *  shows at once, then - for a list on a link - on the server, whose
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
        if (state.share !== sh) return true; // the answer is for a list this page no longer shows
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
    if (state.demo) return '<p class="ribbon">This is an example - a made-up home’s meters. Tap anything; nothing is saved. <button type="button" class="link-btn" data-act="leave-demo">Back to your own meters</button></p>';
    if (state.share) return '<p class="ribbon">On a link: everyone with the link sees the same meters and can add a reading.</p>';
    return '';
  }

  function landing() {
    return `<section class="hero">
      <h1>Read the meter. See what you’re really using.</h1>
      <p class="lede">Type the number on the electricity, gas or water meter whenever you pass it. Dial works out what you used since last time, how much a day, and about what it cost - and catches a mistyped digit before it becomes a wrong bill.</p>
      <div class="btn-row">
        <button type="button" class="btn" data-act="setup">Add my first meter</button>
        <button type="button" class="btn ghost" data-act="demo">See an example</button>
      </div>
    </section>
    <section class="section">
      <h2>How it works</h2>
      <ol class="steps">
        <li><span class="n">1</span><div><h3>Add each meter</h3><p class="muted mb0">A name, what it counts in, and the price of one unit if you know it.</p></div></li>
        <li><span class="n">2</span><div><h3>Type the reading</h3><p class="muted mb0">Ten seconds, standing at the meter. A number lower than last time is turned away: a meter only goes up.</p></div></li>
        <li><span class="n">3</span><div><h3>See the difference</h3><p class="muted mb0">“312 kWh in 30 days · 10.4 a day · about $89.67 · 15% more a day than the time before.”</p></div></li>
      </ol>
    </section>
    <section class="section">
      <p class="muted small">Free, no sign-in, no AI. It keeps the numbers you type: it does not read your meter, send anything to your supplier, or know your tariff. The cost is the units times the price you gave - a bill has standing charges and taxes on top. Your readings stay on this phone unless you put them on a link.</p>
    </section>`;
  }

  /** A rate a day, to one decimal place. */
  const perDay = (n) => Core.showVal(Math.round(n / 100) * 100);
  const daysAgo = (n) => (n === 0 ? 'today' : n === 1 ? 'yesterday' : n < 0 ? 'ahead of today' : `${n} days ago`);
  function meterCard(c) {
    const l = c.last;
    const notes = [];
    if (l && !l.first) {
      if (c.change !== null && c.change !== 0) notes.push(`<li>${Math.abs(c.change)}% ${c.change > 0 ? 'more' : 'less'} a day than the time before.</li>`);
      if (c.span && c.count > 2) notes.push(`<li>Since ${esc(Core.sayDay(c.span.from))}: ${Core.showVal(c.span.used)} ${esc(c.unit)}${c.span.cost ? `, about ${money(c.span.cost)}` : ''}.</li>`);
    }
    if (c.late) notes.push(`<li class="late">No reading for ${c.since} days. Worth a look next time you pass it.</li>`);
    const body = !l ? '<p class="how">No reading yet. Add the first one - the next one will show what you used.</p>'
      : l.first ? `<p class="k">Read ${esc(daysAgo(c.since))}</p><p class="what num">${Core.showVal(l.val)}</p><p class="how">One reading so far. The next one shows what you used.</p>`
        : `<p class="k">Used in the ${plural(l.days, 'day', 'days')} to ${esc(Core.sayDay(l.day))}</p><p class="what num">${Core.showVal(l.used)} ${esc(c.unit)}</p><p class="how"><span class="num">${perDay(l.perDay)}</span> a day${l.cost ? ` · about <span class="num">${money(l.cost)}</span>` : ''} · the meter said <span class="num">${Core.showVal(l.val)}</span></p>`;
    return `<section class="mt"><div class="head"><h2>${esc(c.name)}</h2><button type="button" class="link-btn" data-act="meter" data-id="${c.id}">Change<span class="vh"> ${esc(c.name)}</span></button></div>
      ${body}${notes.length ? `<ul class="fixes">${notes.join('')}</ul>` : ''}
      <div class="btn-row"><button type="button" class="btn" data-act="read" data-id="${c.id}">Add a reading<span class="vh"> for ${esc(c.name)}</span></button></div></section>`;
  }
  function metersPage(p) {
    return `${ribbon()}<div class="g-head"><h1>${esc(state.doc.title)}</h1><p class="sub">${p.count ? `${plural(p.count, 'meter', 'meters')} · ${plural(p.reads, 'reading', 'readings')}` : 'Meter readings'}</p></div>
      ${p.meters.map(meterCard).join('') || '<p class="empty">No meters yet. Add the first one - electricity, gas, water, whatever has a dial.</p>'}
      <div class="addbar"><button type="button" class="btn ghost" data-act="meter"${p.full ? ' disabled' : ''}>Add a meter</button></div>`;
  }

  function readsPage(p) {
    const days = [];
    for (const r of p.rows) {
      if (!days.length || days[days.length - 1].day !== r.day) days.push({ day: r.day, rows: [] });
      days[days.length - 1].rows.push(r);
    }
    const list = days.map((d) => `<section class="day"><h3>${esc(Core.sayDay(d.day))}</h3><ul class="list">${d.rows.map((r) => `<li class="rd"><div class="grow"><div class="t">${esc(r.name)}</div><div class="s">${r.first ? 'First reading' : `${Core.showVal(r.used)} ${esc(r.unit)} in ${plural(r.days, 'day', 'days')} · ${perDay(r.perDay)} a day${r.cost ? ` · about ${money(r.cost)}` : ''}`}</div></div><span class="amt num">${Core.showVal(r.val)}</span><button type="button" class="btn small ghost" data-act="unread" data-id="${r.id}">Remove<span class="vh"> ${esc(r.name)}, ${esc(Core.sayDay(r.day))}</span></button></li>`).join('')}</ul></section>`).join('');
    return `${ribbon()}<div class="g-head"><h1>Readings</h1><p class="sub">${p.reads ? `${plural(p.reads, 'reading', 'readings')}, newest first` : 'Every reading, newest first'}</p></div>
      <div class="btn-row mt16"><button type="button" class="btn ghost" data-act="csv"${p.reads ? '' : ' disabled'}>Download the spreadsheet</button></div>
      ${list || '<p class="empty">No readings yet.</p>'}`;
  }

  function morePage() {
    const share = state.demo ? '<p class="muted">The example can’t be put on a link.</p>'
      : state.share
        ? `<p class="muted">Send this to the people you live with. Anyone with it can see every reading and add or remove one - so it is for your household, not a group chat.</p>
           <code class="linkbox" id="linkbox">${esc(linkUrl())}</code>
           <div class="btn-row"><button type="button" class="btn" data-act="copy-link">Copy the link</button>${navigator.share ? '<button type="button" class="btn ghost" data-act="send-link">Send it</button>' : ''}<button type="button" class="btn danger" data-act="unshare">Switch the link off</button></div>`
        : `<p class="muted">Right now the readings are only on this phone. Put them on a link and whoever is passing the meter can add the reading from their own phone. No account.</p>
           <div class="btn-row"><button type="button" class="btn" data-act="share"${state.busy ? ' disabled' : ''}>Put it on a link</button></div>`;
    const signs = Core.CURS.map((c) => `<option value="${c}"${state.doc.cur === c ? ' selected' : ''}>${c || 'No sign'}</option>`).join('');
    return `${ribbon()}<div class="g-head"><h1>More</h1></div>
      <section class="section first"><h2>Share with your household</h2>${share}</section>
      <section class="section"><h2>Name and money sign</h2>
        <form data-form="details">
          <div class="two mt16">
            <label class="field"><span>What to call this home</span><input class="input" name="title" maxlength="${Core.LIMITS.title}" value="${esc(state.doc.title)}" autocomplete="off"></label>
            <label class="field"><span>Money sign</span><select class="input" name="cur">${signs}</select></label>
          </div>
          <p class="err" id="detailsErr" hidden></p>
          <button type="submit" class="btn ghost">Save</button>
        </form>
      </section>
      ${state.demo ? '' : `<section class="section"><h2>See an example</h2><p class="muted">A made-up home: electricity, gas and water, a few months of readings, and a water meter nobody has looked at lately.</p><button type="button" class="btn ghost" data-act="demo">Open the example</button></section>
      <section class="section"><h2>Start again</h2><p class="muted">${state.share ? 'Switch the link off first; then you can clear this phone.' : 'Takes every meter and reading off this phone. It can’t be undone.'}</p>${state.share ? '' : '<button type="button" class="btn danger" data-act="wipe">Start again</button>'}</section>`}
      <section class="section"><h2>What this keeps</h2>
        <p class="muted">This home’s name and money sign; for each meter a name, what it counts in and a price; and for each reading the number and the day. Until you put it on a link, all of it stays on this phone. A list on a link is kept on our server so the other phones can open it, and deleted 800 days after it was last changed - or at once when you switch the link off. No email, no account, no AI, no address, and nothing about who opened it.</p>
        <p class="muted">Dial does not read your meter and sends nothing to your supplier: giving them a reading is still for you to do. “About what it cost” is the units you used times the one price you typed. A real bill adds standing charges and taxes, and may charge different prices at different times - so treat it as a guide, and the bill as the bill.</p>
      </section>`;
  }

  function render() {
    const any = state.made || state.demo || Boolean(state.share);
    if (!any) state.tab = 'meters';
    $('tabbar').hidden = !any;
    $('topnav').hidden = !any;
    for (const b of document.querySelectorAll('[data-act="tab"]')) {
      if (b.dataset.tab === state.tab) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
    }
    if (!any) { main.innerHTML = landing(); return; }
    const p = Core.plan(state.doc, today());
    main.innerHTML = state.tab === 'reads' ? readsPage(p) : state.tab === 'more' ? morePage(p) : metersPage(p);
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
  const cardOf = (id) => Core.plan(state.doc, today()).meters.find((c) => c.id === id) || null;
  function meterSheet(c) {
    openSheet(c ? 'Change a meter' : 'Add a meter', `<h2>${c ? esc(c.name) : 'Add a meter'}</h2>
      <form data-form="meter" data-id="${c ? c.id : ''}">
        <label class="field"><span>What is it for?</span><input class="input" name="name" maxlength="${Core.LIMITS.name}" value="${c ? esc(c.name) : ''}" autocomplete="off" placeholder="Electricity"></label>
        <div class="two">
          <label class="field"><span>It counts in</span><select class="input" name="unit">${Core.UNITS.map((u) => `<option value="${u}"${c && c.unit === u ? ' selected' : ''}>${u}</option>`).join('')}</select></label>
          <label class="field"><span>Price of one (optional)</span><input class="input" name="price" inputmode="decimal" maxlength="9" value="${c && c.price ? Core.showPrice(c.price) : ''}" autocomplete="off" placeholder="0.2874"></label>
        </div>
        <p class="muted small hint">The price is on your bill, as an amount for one kWh, cubic metre or gallon. Leave it empty and Dial shows units only.</p>
        <p class="err" id="meterErr" hidden></p>
        <button type="submit" class="btn block">${c ? 'Save' : 'Add it'}</button>
        ${c ? `<button type="button" class="btn danger block" data-act="unmeter" data-id="${c.id}">Remove this meter</button>` : ''}
      </form>`);
  }
  async function submitMeter(form) {
    const id = form.dataset.id || newId('m');
    const price = Core.parsePrice(form.elements.price.value);
    if (price === null) { showErr('meterErr', 'A price is an amount for one unit, like 0.2874 - or leave it empty.'); return; }
    const meter = { name: form.elements.name.value, unit: form.elements.unit.value, price };
    try { Core.act(state.doc, { t: 'meter', id, meter }, ctx()); } catch (e) { showErr('meterErr', e.message); return; }
    hideSheet();
    await change({ t: 'meter', id, meter });
    render();
    toast(form.dataset.id ? 'Saved.' : 'Added. Now read it.');
  }
  function readSheet(c) {
    if (!c) return;
    openSheet('Add a reading', `<h2>${esc(c.name)}</h2>
      <p class="muted">${c.last ? `Last time, on ${esc(Core.sayDay(c.last.day))}, it said <span class="num">${Core.showVal(c.last.val)}</span>.` : 'The first reading for this meter.'}</p>
      <form data-form="read" data-id="${c.id}">
        <div class="two">
          <label class="field"><span>What does it say now?</span><input class="input" name="val" inputmode="decimal" maxlength="14" autocomplete="off" placeholder="${c.last ? Core.showVal(c.last.val).replace(/,/g, '') : '12345'}"></label>
          <label class="field"><span>Read on</span><input class="input" type="date" name="day" value="${today()}" min="2000-01-01" max="2099-12-31"></label>
        </div>
        <p class="muted small hint">The digits only - leave out any after a red box or a decimal point if your supplier does.</p>
        <p class="err" id="readErr" hidden></p>
        <button type="submit" class="btn block">Save the reading</button>
      </form>`);
    const first = sheet.querySelector('input[name="val"]');
    if (first) first.focus();
  }
  async function submitRead(form) {
    const val = Core.parseVal(form.elements.val.value);
    if (val === null) { showErr('readErr', 'What does the meter say? Digits only, like 12345 or 12345.6.'); return; }
    const action = { t: 'read', id: newId('r'), read: { m: form.dataset.id, val, day: form.elements.day.value } };
    try { Core.act(state.doc, action, ctx()); } catch (e) { showErr('readErr', e.message); return; }
    hideSheet();
    await change(action);
    render();
    const c = cardOf(form.dataset.id);
    const mine = c && Core.plan(state.doc, today()).rows.find((r) => r.id === action.id);
    toast(!mine ? 'Saved.' : mine.first ? 'Saved. The next reading will show what you used.' : `${Core.showVal(mine.used)} ${c.unit} in ${plural(mine.days, 'day', 'days')}.`);
  }
  async function submitDetails(form) {
    const action = { t: 'details', title: form.elements.title.value, cur: form.elements.cur.value };
    try { Core.act(state.doc, action, ctx()); } catch (e) { showErr('detailsErr', e.message); return; }
    await change(action);
    render();
    toast('Saved.');
  }
  /** The spreadsheet, made on this phone and handed to the browser to save. */
  function download() {
    const text = Core.csv(state.doc, today());
    const a = document.createElement('a');
    const url = URL.createObjectURL(new Blob([text], { type: 'text/csv' }));
    a.href = url;
    a.download = `meter-readings-${today()}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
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
    if (state.share || (state.made && Object.keys(state.doc.meters).length)) {
      pending = link;
      openSheet('Open this list', `<h2>Open this list?</h2>
        <p>This phone already has meters of its own. Opening this one replaces it here.</p>
        <button type="button" class="btn block" data-act="take-link">Open this list</button>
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
      state.tab = 'meters';
      toast('List opened.');
    } catch (e) {
      state.share = was;
      toast(e.code === 'gone' ? 'That link doesn’t open a list any more.' : e.message);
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
    state.doc = { ...Core.view(Demo.make(Date.now())), v: 1 };
    state.tab = 'meters';
    render();
    main.focus();
  }
  function leaveDemo() {
    if (!state.demo) return;
    state.demo = false;
    state.doc = mine ? mine.doc : readLocal();
    state.share = mine ? mine.share : null;
    mine = null;
    state.tab = 'meters';
    if (location.hash === '#try') history.replaceState(null, '', location.pathname + location.search);
    render();
  }

  /* ---------------------------------------------------------------- *
   * Taps
   * ---------------------------------------------------------------- */
  const acts = {
    home(e) { e.preventDefault(); closeSheet(); state.tab = 'meters'; render(); window.scrollTo(0, 0); },
    tab(e, el) { state.tab = el.dataset.tab; render(); window.scrollTo(0, 0); main.focus({ preventScroll: true }); },
    setup() { save(); state.tab = 'meters'; render(); window.scrollTo(0, 0); meterSheet(null); },
    meter(e, el) { meterSheet(el.dataset.id ? cardOf(el.dataset.id) : null); },
    read(e, el) { readSheet(cardOf(el.dataset.id)); },
    unmeter(e, el) {
      const c = cardOf(el.dataset.id);
      if (!c) { closeSheet(); return; }
      openSheet('Remove a meter', `<h2>Remove ${esc(c.name)}?</h2><p>The meter and its ${plural(c.count, 'reading', 'readings')} come off the list. It can’t be undone.</p>
        <button type="button" class="btn danger block" data-act="unmeter-yes" data-id="${c.id}">Remove it</button><button type="button" class="btn ghost block" data-act="close">Keep it</button>`);
    },
    async 'unmeter-yes'(e, el) { const id = el.dataset.id; hideSheet(); await change({ t: 'unmeter', id }); render(); toast('Removed.'); },
    async unread(e, el) { const id = el.dataset.id; await change({ t: 'unread', id }); render(); toast('Reading removed.'); },
    csv() { download(); },
    close() { pending = null; closeSheet(); },
    'copy-link'() { copy(linkUrl(), 'Link copied.'); },
    'send-link'() { navigator.share({ title: state.doc.title, text: `${state.doc.title} - our meter readings`, url: linkUrl() }).catch(() => {}); },
    share() { startShare(); },
    unshare() {
      openSheet('Switch the link off', `<h2>Switch the link off?</h2><p>The link stops working for everyone and the copy on our server is deleted. This phone keeps the readings.</p>
        <button type="button" class="btn danger block" data-act="unshare-yes">Switch it off</button><button type="button" class="btn ghost block" data-act="close">Keep the link</button>`);
    },
    'unshare-yes'() { stopShare(); },
    'take-link'() { const l = pending; pending = null; hideSheet(); if (l) takeLink(l); },
    demo() { closeSheet(); enterDemo(); window.scrollTo(0, 0); },
    'leave-demo'() { leaveDemo(); window.scrollTo(0, 0); },
    wipe() {
      openSheet('Start again', `<h2>Start again?</h2><p>Every meter and reading comes off this phone. It can’t be undone.</p>
        <button type="button" class="btn danger block" data-act="wipe-yes">Start again</button><button type="button" class="btn ghost block" data-act="close">Keep them</button>`);
    },
    'wipe-yes'() { ls.del(LIST_KEY); state.doc = blank(); state.made = false; state.tab = 'meters'; closeSheet(); toast('Cleared.'); },
  };
  document.addEventListener('click', (e) => {
    const el = e.target.closest('[data-act]');
    if (!el) return;
    const fn = acts[el.dataset.act];
    if (fn) fn(e, el);
  });
  const forms = { meter: submitMeter, read: submitRead, details: submitDetails };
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
    if (h === '#try') enterDemo();
  }
  window.addEventListener('hashchange', route);
  render();
  route();
  if (state.share) refresh(true);
  // A list on a link is re-read every 20 seconds while the page is showing;
  // once a minute the page redraws anyway, so a new day moves "3 days ago" on.
  setInterval(() => { if (state.share && !state.demo && document.visibilityState === 'visible' && !sheetOpen() && state.tab !== 'more') refresh(true); }, 20000);
  setInterval(() => { if (document.visibilityState === 'visible' && !sheetOpen() && state.tab !== 'more') render(); }, 60000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') refresh(true); });
}());
