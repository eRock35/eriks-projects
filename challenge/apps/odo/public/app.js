// Odo's page. The rules are in odo-core.js; this file draws what they say
// and sends taps. A log lives on this phone (localStorage) until it is put
// on a link; a log on a link is read from and written to the server, and
// this phone keeps a copy. See ../CLAUDE.md.
//
// Every URL is relative to BASE, so the app works under any mount. No
// inline script, no on*= handler and no style attribute: clicks come
// through one listener on `data-act`.
(function () {
  'use strict';
  const Core = window.OdoCore;
  const Demo = window.OdoDemo;
  const BASE = location.pathname.replace(/[^/]*$/, '');
  const LIST_KEY = 'odo-list-v1';
  const SHARE_KEY = 'odo-share-v1';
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
  const blank = () => ({ id: '', title: 'Mileage log', unit: 'mi', rate: 0, v: 0, routes: {}, trips: {} });
  function readLocal() {
    const d = ls.get(LIST_KEY);
    if (!d || typeof d !== 'object') return blank();
    const v = Core.view({ ...d, v: Number(d.v) || 0 });
    return { ...v, v: Number(v.t) || 0 };
  }
  const state = {
    doc: readLocal(),
    share: (() => { const s = ls.get(SHARE_KEY); return s && Core.isListId(s.id) && Core.isKey(s.key) ? s : null; })(),
    demo: false,
    tab: 'log',
    year: '',      // the year the Year tab shows; '' is this one
    busy: false,
  };
  let mine = null; // this phone's own log, set aside while the example is open

  function save() {
    if (state.demo) return;
    const d = state.doc;
    ls.set(LIST_KEY, { title: d.title, unit: d.unit, rate: d.rate, v: d.v, routes: d.routes, trips: d.trips });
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
    if (state.share) headers['X-Odo-Link'] = state.share.key;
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
    try {
      const out = await api('GET', `api/l/${state.share.id}?since=${encodeURIComponent(String(state.doc.v))}`);
      if (out.g) { setDoc(out.g); if (!sheetOpen()) render(); }
    } catch (e) {
      if (e.code === 'gone') unshared();
      else if (!quiet) toast(e.message);
    }
  }

  /** Every change goes through the core's one door: here first, so the tap
   *  shows at once, then - for a log on a link - on the server, whose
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
      try {
        const out = await api('POST', `api/l/${state.share.id}/act`, { action });
        setDoc(out.g);
      } catch (e) {
        if (e.code === 'gone') { unshared(); return true; }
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

  const dist = (tenths) => Core.withUnit(tenths, state.doc.unit);
  const shortUnit = () => (state.doc.unit === 'km' ? 'km' : 'mi');

  /* ---------------------------------------------------------------- *
   * The pages
   * ---------------------------------------------------------------- */
  function ribbon() {
    if (state.demo) return '<p class="ribbon">This is an example - a made-up florist’s van. Tap anything; nothing is saved. <button type="button" class="link-btn" data-act="leave-demo">Back to your own log</button></p>';
    if (state.share) return '<p class="ribbon">On a link: this log opens on any phone or computer that has the link.</p>';
    return '';
  }

  function landing() {
    return `<section class="hero">
      <h1>The mileage log you’ll actually keep.</h1>
      <p class="lede">Every business trip in a few taps: the day, where from, where to, why and how far. The trips you make every week are one tap. In January your accountant gets the year added up, and the spreadsheet behind it.</p>
      <div class="btn-row">
        <button type="button" class="btn" data-act="add">Log your first trip</button>
        <button type="button" class="btn ghost" data-act="demo">See an example</button>
      </div>
    </section>
    <section class="section">
      <h2>How it works</h2>
      <ol class="steps">
        <li><span class="n">1</span><div><h3>Log it when you park</h3><p class="muted mb0">Type the distance, or the odometer before and after. “There and back” doubles it.</p></div></li>
        <li><span class="n">2</span><div><h3>Save the usual ones</h3><p class="muted mb0">Shop to the wholesaler, shop to the bank: one tap logs today’s.</p></div></li>
        <li><span class="n">3</span><div><h3>Hand over the year</h3><p class="muted mb0">Totals by month and by purpose, what it’s worth at your rate, and a spreadsheet with every trip.</p></div></li>
      </ol>
    </section>
    <section class="section">
      <p class="muted small">Free, no sign-in, no AI. Your log stays on this phone unless you put it on a link. It never asks where you are: you type the places as you’d say them. It is a record, not tax advice.</p>
    </section>`;
  }

  function tripRow(t) {
    const sub = [Core.whyOf(t.why).label, t.rt ? 'there and back' : '', t.note].filter(Boolean).map(esc).join(' · ');
    return `<li><button type="button" class="trip" data-act="edit" data-id="${t.id}"><span class="when">${esc(Core.dayWords(t.d))}</span><span class="grow"><span class="t">${esc(Core.tripLabel(t))}</span><span class="s">${sub}</span></span><span class="far num">${esc(Core.distance(Core.total(t)))}</span></button></li>`;
  }

  function logPage(p) {
    if (!p.count && !Core.tripsOf(state.doc).length && !p.routes.length && !state.demo && !state.share) return landing();
    const nudge = p.quiet !== null && p.quiet >= 7 ? `Nothing logged for ${p.quiet} days. Anything to add?` : (p.count ? `${plural(p.count, 'trip', 'trips')} so far` : 'No trips yet this year.');
    const usual = p.routes.length ? `<section class="section first"><div class="section-title"><h2>Usual trips</h2><span class="tag">Tap to log today’s</span></div>
        <div class="picks">${p.routes.map((r) => `<button type="button" class="gbtn" data-act="go" data-id="${r.id}">${esc(r.to)} · ${esc(Core.distance(Core.total(r)))}</button>`).join('')}</div></section>` : '';
    const groups = p.groups.map((g) => `<section class="section first"><div class="section-title"><h2>${esc(g.name)}</h2><span class="tag num">${esc(dist(g.tenths))}</span></div><ul class="list">${g.trips.map(tripRow).join('')}</ul></section>`).join('');
    return `${ribbon()}<div class="g-head"><h1>${esc(state.doc.title)}</h1></div>
      <div class="card stand"><p class="k">${esc(p.year)} so far</p><p class="what num">${esc(dist(p.tenths))}</p><p class="how">${esc(nudge)}</p></div>
      <div class="addbar"><button type="button" class="btn" data-act="add">Log a trip</button></div>
      ${usual}${groups}`;
  }

  function yearPage(p) {
    const years = p.years.length > 1 ? `<div class="seg mt16" role="group" aria-label="Year">${p.years.map((y) => `<button type="button" data-act="year" data-year="${y}" aria-pressed="${y === p.year}">${y}</button>`).join('')}</div>` : '';
    const worth = p.cents !== null
      ? `<p class="what num">${esc(Core.money(p.cents))}</p><p class="how">${esc(dist(p.tenths))} at ${esc(Core.rateWords(p.rate))} cents a ${esc(p.unit.one)}</p>`
      : `<p class="what num">${esc(dist(p.tenths))}</p><p class="how">Add a rate under More to see what the year is worth.</p>`;
    const bar = (tenths) => { const w = p.peak ? Math.max(tenths ? 2 : 0, Math.round((tenths / p.peak) * 100)) : 0; return `<svg class="meter" viewBox="0 0 100 8" preserveAspectRatio="none" aria-hidden="true"><rect class="track" width="100" height="8" rx="4"/>${w ? `<rect class="fill" width="${w}" height="8" rx="4"/>` : ''}</svg>`; };
    const months = p.months.map((m) => `<li class="mrow"><span class="mname">${m.short}</span>${bar(m.tenths)}<span class="far num">${m.count ? esc(Core.distance(m.tenths)) : '–'}</span><span class="tag num">${m.count || ''}</span></li>`).join('');
    const why = p.why.map((w) => `<li class="item"><div class="grow"><div class="t">${esc(w.label)}</div><div class="s">${plural(w.count, 'trip', 'trips')}</div></div><span class="far num">${esc(dist(w.tenths))}</span></li>`).join('');
    return `${ribbon()}<div class="g-head"><h1>The year</h1><p class="sub">${esc(state.doc.title)} · ${esc(p.year)}</p></div>
      ${years}
      <div class="card stand"><p class="k">${plural(p.count, 'trip', 'trips')}</p>${worth}</div>
      ${p.count ? `<div class="btn-row mt16"><button type="button" class="btn" data-act="csv">Download the spreadsheet</button><button type="button" class="btn ghost" data-act="copy-sum">Copy the summary</button></div>
      <section class="section"><div class="section-title"><h2>By month</h2><span class="tag">${esc(shortUnit())} · trips</span></div><ul class="months">${months}</ul></section>
      <section class="section"><h2>By purpose</h2><ul class="list">${why}</ul></section>` : '<p class="empty">No trips logged in this year.</p>'}
      <p class="muted small mt24">A record of what you typed, added up. It is not tax advice: check this year’s rate and rules, or ask your accountant.</p>`;
  }

  function morePage(p) {
    const share = state.demo ? '<p class="muted">The example can’t be put on a link.</p>'
      : state.share
        ? `<p class="muted">Open this link on your other phone or your computer, or send it to your bookkeeper. Anyone with it can read the log - and change it - so send it only to people you’d hand the notebook to.</p>
           <code class="linkbox" id="linkbox">${esc(linkUrl())}</code>
           <div class="btn-row"><button type="button" class="btn" data-act="copy-link">Copy the link</button>${navigator.share ? '<button type="button" class="btn ghost" data-act="send-link">Send it</button>' : ''}<button type="button" class="btn danger" data-act="unshare">Switch the link off</button></div>`
        : `<p class="muted">A log that lives on one phone goes when the phone does. Put it on a link and it opens on your other devices, or for your bookkeeper. No account.</p>
           <div class="btn-row"><button type="button" class="btn" data-act="share"${state.busy ? ' disabled' : ''}>Put it on a link</button></div>`;
    const routes = p.routes.map((r) => `<li class="item"><div class="grow"><div class="t">${esc(Core.tripLabel(r))}</div><div class="s">${esc(Core.whyOf(r.why).label)} · ${esc(dist(Core.total(r)))}${r.rt ? ' there and back' : ''}</div></div><button type="button" class="btn small ghost" data-act="route" data-id="${r.id}">Change</button></li>`).join('');
    const units = Core.UNITS.map((u) => `<option value="${u.id}"${state.doc.unit === u.id ? ' selected' : ''}>${u.label}</option>`).join('');
    return `${ribbon()}<div class="g-head"><h1>More</h1></div>
      <section class="section first"><h2>Keep it on a link</h2>${share}</section>
      <section class="section"><h2>Usual trips</h2>
        ${routes ? `<ul class="list">${routes}</ul>` : '<p class="muted">None yet. Tick “Save as a usual trip” when you log one, or add one here.</p>'}
        ${p.routes.length < Core.LIMITS.routes ? '<div class="addbar"><button type="button" class="btn small ghost" data-act="route">Add a usual trip</button></div>' : ''}
      </section>
      <section class="section"><h2>The log</h2>
        <form data-form="details">
          <label class="field mt16"><span>Its name (the business, or the vehicle)</span><input class="input" name="title" maxlength="${Core.LIMITS.title}" value="${esc(state.doc.title)}" autocomplete="off"></label>
          <div class="two">
            <label class="field"><span>Measured in</span><select class="input" name="unit">${units}</select></label>
            <label class="field"><span>Rate, in cents (optional)</span><input class="input" name="rate" inputmode="decimal" value="${state.doc.rate ? esc(Core.rateWords(state.doc.rate)) : ''}" autocomplete="off" placeholder="e.g. 70"></label>
          </div>
          <p class="muted small hint">The rate is whatever your tax authority or employer allows a mile this year. Odo does not know it; type it and the year is priced. Changing miles to kilometres relabels the numbers - it does not convert them.</p>
          <p class="err" id="detailsErr" hidden></p>
          <button type="submit" class="btn ghost">Save</button>
        </form>
      </section>
      ${state.demo ? '' : `<section class="section"><h2>See an example</h2><p class="muted">A made-up florist’s van with most of a year logged, to tap around.</p><button type="button" class="btn ghost" data-act="demo">Open the example</button></section>
      <section class="section"><h2>Start again</h2><p class="muted">${state.share ? 'Switch the link off first; then you can clear this phone’s log.' : 'Takes every trip off this phone. Download the spreadsheet first: it can’t be undone.'}</p>${state.share ? '' : '<button type="button" class="btn danger" data-act="wipe">Clear the log</button>'}</section>`}
      <section class="section"><h2>What this keeps</h2>
        <p class="muted">The trips you type: a day, two place names, a purpose, a note and a distance. Until you put it on a link, all of it stays on this phone. A log on a link is kept on our server so your other devices can open it, and deleted 400 days after it was last changed - or at once when you switch the link off. No email, no account, no AI, and it never asks for your location.</p>
      </section>`;
  }

  function render() {
    const p = Core.plan(state.doc, today(), state.tab === 'year' ? state.year : '');
    const any = Core.tripsOf(state.doc).length > 0 || p.routes.length > 0 || state.demo || Boolean(state.share);
    if (!any) state.tab = 'log';
    $('tabbar').hidden = !any;
    $('topnav').hidden = !any;
    for (const b of document.querySelectorAll('[data-act="tab"]')) {
      if (b.dataset.tab === state.tab) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
    }
    main.innerHTML = state.tab === 'year' ? yearPage(p) : state.tab === 'more' ? morePage(p) : logPage(p);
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
  const kindOptions = (cur) => Core.KINDS.map((k) => `<option value="${k.id}"${cur === k.id ? ' selected' : ''}>${k.label}</option>`).join('');

  function hideSheet() {
    sheet.hidden = true; sheetBack.hidden = true; sheet.innerHTML = '';
    document.body.classList.remove('sheet-open');
  }
  function showErr(id, msg) { const el = $(id); if (el) { el.textContent = msg; el.hidden = false; } else toast(msg); }
  const whyOptions = (cur) => Core.WHY.map((w) => `<option value="${w.id}"${cur === w.id ? ' selected' : ''}>${esc(w.label)}</option>`).join('');
  const whereFields = (v) => `<div class="two">
          <label class="field"><span>From</span><input class="input" name="from" maxlength="${Core.LIMITS.place}" value="${esc(v.from)}" autocomplete="off" placeholder="Shop" required></label>
          <label class="field"><span>To</span><input class="input" name="to" maxlength="${Core.LIMITS.place}" value="${esc(v.to)}" autocomplete="off" placeholder="Wholesaler" required></label>
        </div>
        <label class="field"><span>What for</span><select class="input" name="why">${whyOptions(v.why)}</select></label>
        <label class="field"><span>How far, one way (${shortUnit()})</span><input class="input" name="far" inputmode="decimal" value="${v.tenths ? esc(Core.distance(v.tenths).replace(/,/g, '')) : ''}" autocomplete="off" placeholder="12.4"></label>`;

  function tripSheet(t) {
    const last = Core.tripsOf(state.doc)[0];
    const v = t || { d: today(), from: last ? last.from : '', to: '', why: 'client', note: '', tenths: 0, rt: false };
    openSheet(t ? 'Change a trip' : 'Log a trip', `<h2>${t ? 'Change a trip' : 'Log a trip'}</h2>
      <form data-form="trip"${t ? ` data-id="${t.id}"` : ''}>
        <label class="field"><span>The day</span><input class="input" type="date" name="d" value="${esc(v.d)}" max="${today()}" required></label>
        ${whereFields(v)}
        <div class="two">
          <label class="field"><span>Or odometer at the start</span><input class="input" name="odo1" inputmode="decimal" autocomplete="off"></label>
          <label class="field"><span>and at the end</span><input class="input" name="odo2" inputmode="decimal" autocomplete="off"></label>
        </div>
        <label class="check"><input type="checkbox" name="rt"${v.rt ? ' checked' : ''}><span>There and back (counts double)</span></label>
        <label class="field mt8"><span>A note (optional)</span><input class="input" name="note" maxlength="${Core.LIMITS.note}" value="${esc(v.note)}" autocomplete="off"></label>
        ${t ? '' : '<label class="check"><input type="checkbox" name="keep"><span>Save as a usual trip</span></label>'}
        <p class="err" id="tripErr" hidden></p>
        <button type="submit" class="btn block">${t ? 'Save' : 'Log it'}</button>
        ${t ? `<button type="button" class="btn danger block" data-act="del" data-id="${t.id}">Take it out of the log</button>` : ''}
      </form>`);
  }
  /** The distance a form gives: typed, or worked out from the odometer. */
  function farOf(f) {
    const typed = f.elements.far.value.trim();
    if (typed) { const n = Core.parseDistance(typed); if (n === null) throw Core.fail(400, 'Type how far as a number, like 12 or 12.4.'); return n; }
    if (f.elements.odo1 && (f.elements.odo1.value.trim() || f.elements.odo2.value.trim())) {
      const n = Core.fromOdometer(f.elements.odo1.value, f.elements.odo2.value);
      if (n === null) throw Core.fail(400, 'The odometer at the end must be more than at the start.');
      return n;
    }
    throw Core.fail(400, 'Type how far it was, or the odometer before and after.');
  }
  async function submitTrip(f) {
    const id = f.dataset.id;
    let action, keep = null;
    try {
      const base = { from: f.elements.from.value, to: f.elements.to.value, why: f.elements.why.value, tenths: farOf(f), rt: f.elements.rt.checked };
      action = id ? { t: 'edit', id, trip: { ...base, d: f.elements.d.value, note: f.elements.note.value } } : { t: 'add', id: newId('t'), trip: { ...base, d: f.elements.d.value, note: f.elements.note.value } };
      Core.act(state.doc, action, ctx());
      if (!id && f.elements.keep.checked) { keep = { t: 'route', id: newId('r'), route: base }; Core.act(state.doc, keep, ctx()); }
    } catch (e) { showErr('tripErr', e.message); return; }
    hideSheet();
    await change(action);
    if (keep) await change(keep);
    toast(id ? 'Saved.' : `Logged: ${Core.withUnit(Core.total(action.trip), state.doc.unit)}.`);
  }

  function routeSheet(r) {
    const v = r || { from: '', to: '', why: 'supplies', tenths: 0, rt: true };
    openSheet(r ? 'Change a usual trip' : 'Add a usual trip', `<h2>${r ? 'Change a usual trip' : 'Add a usual trip'}</h2>
      <form data-form="route"${r ? ` data-id="${r.id}"` : ''}>
        ${whereFields(v)}
        <label class="check"><input type="checkbox" name="rt"${v.rt ? ' checked' : ''}><span>There and back (counts double)</span></label>
        <p class="err" id="routeErr" hidden></p>
        <button type="submit" class="btn block">${r ? 'Save' : 'Add it'}</button>
        ${r ? `<button type="button" class="btn danger block" data-act="unroute" data-id="${r.id}">Take it off - trips already logged stay</button>` : ''}
      </form>`);
  }
  async function submitRoute(f) {
    let action;
    try {
      action = { t: 'route', id: f.dataset.id || newId('r'), route: { from: f.elements.from.value, to: f.elements.to.value, why: f.elements.why.value, tenths: farOf(f), rt: f.elements.rt.checked } };
      Core.act(state.doc, action, ctx());
    } catch (e) { showErr('routeErr', e.message); return; }
    hideSheet();
    await change(action);
    toast('Saved.');
  }
  async function submitDetails(f) {
    const rate = Core.parseRate(f.elements.rate.value);
    if (rate === null) { showErr('detailsErr', 'Type the rate in cents, like 70 or 72.5 - or leave it empty.'); return; }
    const action = { t: 'details', title: f.elements.title.value, unit: f.elements.unit.value, rate };
    try { Core.act(state.doc, action, ctx()); } catch (e) { showErr('detailsErr', e.message); return; }
    await change(action);
    toast('Saved.');
  }
  /** One tap on a usual trip logs it for today. */
  async function logUsual(id) {
    const r = Core.routesOf(state.doc).find((x) => x.id === id);
    if (!r) return;
    const trip = { d: today(), from: r.from, to: r.to, why: r.why, note: '', tenths: r.tenths, rt: r.rt };
    if (await change({ t: 'add', id: newId('t'), trip })) toast(`Logged today: ${r.to}, ${Core.withUnit(Core.total(r), state.doc.unit)}.`);
  }
  function download() {
    const p = Core.plan(state.doc, today(), state.year);
    const url = URL.createObjectURL(new Blob([Core.csv(state.doc, today(), p.year)], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url; a.download = `mileage-${p.year}.csv`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    toast(`Downloaded ${p.year}.`);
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
      const d = state.doc;
      const out = await api('POST', 'api/lists', { title: d.title, unit: d.unit, rate: d.rate, routes: d.routes, trips: d.trips });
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
    unshared('Link switched off. This phone kept the log.');
  }
  /** A link was opened: #l=<id>.<key>. The key is read, taken out of the
   *  address bar at once, and sent only in a header from here on. */
  async function openLink(link) {
    history.replaceState(null, '', location.pathname + location.search);
    if (state.share && state.share.id === link.id) { await refresh(); return; }
    const own = Core.tripsOf(state.doc).length;
    if (state.share || own) {
      pending = link;
      openSheet('Open this log', `<h2>Open this log?</h2>
        <p>This phone already has a log of its own (${plural(own, 'trip', 'trips')}). Opening this one replaces it here - download the spreadsheet first if you need it.</p>
        <button type="button" class="btn block" data-act="take-link">Open this log</button>
        <button type="button" class="btn ghost block" data-act="close">Keep my own</button>`);
      return;
    }
    await takeLink(link);
  }
  let pending = null;
  async function takeLink(link) {
    const was = state.share;
    state.share = link;
    try {
      const out = await api('GET', `api/l/${link.id}`);
      ls.set(SHARE_KEY, link);
      state.demo = false; mine = null;
      setDoc(out.g);
      state.tab = 'log';
      toast('Log opened.');
    } catch (e) {
      state.share = was;
      toast(e.code === 'gone' ? 'That link doesn’t open a log any more.' : e.message);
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
    state.tab = 'log'; state.year = '';
    render();
    main.focus();
  }
  function leaveDemo() {
    if (!state.demo) return;
    state.demo = false;
    state.doc = mine ? mine.doc : readLocal();
    state.share = mine ? mine.share : null;
    mine = null;
    state.tab = 'log'; state.year = '';
    if (location.hash === '#try') history.replaceState(null, '', location.pathname + location.search);
    render();
  }

  /* ---------------------------------------------------------------- *
   * Taps
   * ---------------------------------------------------------------- */
  const acts = {
    home(e) { e.preventDefault(); closeSheet(); state.tab = 'log'; render(); window.scrollTo(0, 0); },
    tab(e, el) { state.tab = el.dataset.tab; render(); window.scrollTo(0, 0); main.focus({ preventScroll: true }); },
    year(e, el) { state.year = /^\d{4}$/.test(el.dataset.year) ? el.dataset.year : ''; render(); },
    add() { tripSheet(null); },
    edit(e, el) { const t = Core.tripsOf(state.doc).find((x) => x.id === el.dataset.id); if (t) tripSheet(t); },
    go(e, el) { logUsual(el.dataset.id); },
    route(e, el) { routeSheet(el.dataset.id ? Core.routesOf(state.doc).find((r) => r.id === el.dataset.id) : null); },
    close() { pending = null; closeSheet(); },
    async del(e, el) { const id = el.dataset.id; hideSheet(); await change({ t: 'del', id }); toast('Taken out of the log.'); },
    async unroute(e, el) { const id = el.dataset.id; hideSheet(); await change({ t: 'unroute', id }); toast('Taken off.'); },
    csv() { download(); },
    'copy-sum'() { copy(Core.summaryText(state.doc, today(), state.year), 'Copied.'); },
    'copy-link'() { copy(linkUrl(), 'Link copied.'); },
    'send-link'() { navigator.share({ title: 'Odo', text: state.doc.title, url: linkUrl() }).catch(() => {}); },
    share() { startShare(); },
    unshare() {
      openSheet('Switch the link off', `<h2>Switch the link off?</h2><p>The link stops working and the copy on our server is deleted. This phone keeps the log; any other device keeps what it last saw.</p>
        <button type="button" class="btn danger block" data-act="unshare-yes">Switch it off</button><button type="button" class="btn ghost block" data-act="close">Keep the link</button>`);
    },
    'unshare-yes'() { stopShare(); },
    'take-link'() { const l = pending; pending = null; hideSheet(); if (l) takeLink(l); },
    demo() { closeSheet(); enterDemo(); window.scrollTo(0, 0); },
    'leave-demo'() { leaveDemo(); window.scrollTo(0, 0); },
    wipe() {
      openSheet('Clear the log', `<h2>Clear the log?</h2><p>Every trip comes off this phone. It can’t be undone.</p>
        <button type="button" class="btn danger block" data-act="wipe-yes">Clear it</button><button type="button" class="btn ghost block" data-act="close">Keep it</button>`);
    },
    'wipe-yes'() { ls.del(LIST_KEY); state.doc = blank(); state.tab = 'log'; closeSheet(); toast('Cleared.'); },
  };
  document.addEventListener('click', (e) => {
    const el = e.target.closest('[data-act]');
    if (!el) return;
    const fn = acts[el.dataset.act];
    if (fn) fn(e, el);
  });
  const forms = { trip: submitTrip, route: submitRoute, details: submitDetails };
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
  // A log on a link is re-read every 20 seconds while the page is showing.
  setInterval(() => { if (state.share && !state.demo && document.visibilityState === 'visible' && !sheetOpen()) refresh(true); }, 20000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') refresh(true); });
}());
