// Chilled's page. The rules are in chilled-core.js; this file draws what
// they say and sends taps. A log lives on this phone (localStorage) until
// it is put on a link; from then it is read from and written to the
// server, and this phone keeps a copy. Opened by the read-only link (#v=)
// the page shows the same log with nothing to press but "download", and
// stores nothing. See ../CLAUDE.md.
//
// Every URL is relative to BASE, so the app works under any mount. No
// inline script, no on*= handler and no style attribute: clicks come
// through one listener on `data-act`, forms through one on `submit`.
(function () {
  'use strict';
  const Core = window.ChilledCore;
  const Demo = window.ChilledDemo;
  const BASE = location.pathname.replace(/[^/]*$/, '');
  const LIST_KEY = 'chilled-list-v1';
  const SHARE_KEY = 'chilled-share-v1';
  const ME_KEY = 'chilled-me-v1';   // the name or initials this phone last logged with, to save typing them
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
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* private mode: the page still works until it is closed */ } },
    del(k) { try { localStorage.removeItem(k); } catch (e) { /* nothing to remove */ } },
  };

  /* ---------------------------------------------------------------- *
   * State
   * ---------------------------------------------------------------- */
  const blank = () => ({ id: '', title: 'Our kitchen', deg: 'C', every: 12, v: 0, units: {}, reads: {} });
  function readLocal() {
    const d = ls.get(LIST_KEY);
    if (!d || typeof d !== 'object') return blank();
    const v = Core.view({ ...d, v: Number(d.v) || 0 });
    return { ...v, v: Number(v.t) || 0 };
  }
  const state = {
    doc: readLocal(),
    made: Boolean(ls.get(LIST_KEY)),   // this phone has a log of its own
    share: (() => { const s = ls.get(SHARE_KEY); return s && Core.isListId(s.id) && Core.isKey(s.key) ? s : null; })(),
    viewer: null,  // {id, key, g}: opened by the read-only link; nothing stored
    demo: false,
    tab: 'now',
    busy: false,
  };
  let mine = null; // this phone's own log, set aside while the example is open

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
  const ctx = () => ({ now: Date.now() });

  /* ---------------------------------------------------------------- *
   * The server (only for a shared list)
   * ---------------------------------------------------------------- */
  async function api(method, url, body, key) {
    const headers = {};
    // The key asked for (the read-only page reading), else this phone's own.
    if (key) headers['X-Chilled-Link'] = key;
    else if (state.share) headers['X-Chilled-Link'] = state.share.key;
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
      const sh = state.share;
      try {
        const out = await api('POST', `api/l/${state.share.id}/act`, { action });
        if (state.share !== sh) return true; // the answer is for a log this page no longer shows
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
   * Words for a time and a temperature
   * ---------------------------------------------------------------- */
  const two = (n) => String(n).padStart(2, '0');
  /** A time as the kitchen's own date and time: two cells of the sheet. */
  function stamp(at) {
    const d = new Date(at);
    return [`${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`, `${two(d.getHours())}:${two(d.getMinutes())}`];
  }
  const dayWords = (at) => new Date(at).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' });
  const clock = (at) => stamp(at)[1];
  function ago(at) {
    const mins = Math.max(0, Math.floor((Date.now() - at) / 60000));
    if (mins < 1) return 'just now';
    if (mins < 60) return `${mins} min ago`;
    const h = Math.floor(mins / 60);
    return h < 48 ? `${plural(h, 'hour', 'hours')} ago` : `${Math.floor(h / 24)} days ago`;
  }
  const temp = (n, deg) => `${Core.showTemp(n)}°${deg}`;
  const limitWords = (u, deg) => `${u.kind === 'hot' ? 'at or above' : 'at or below'} ${temp(u.limit, deg)}`;

  /* ---------------------------------------------------------------- *
   * The pages
   * ---------------------------------------------------------------- */
  function ribbon() {
    if (state.demo) return '<p class="ribbon">This is an example - a made-up café. Tap anything; nothing is saved. <button type="button" class="link-btn" data-act="leave-demo">Back to your own log</button></p>';
    if (state.share) return '<p class="ribbon">On a link: every staff phone logs to the same record.</p>';
    return '';
  }

  function landing() {
    return `<section class="hero">
      <h1>The fridge log, off the clipboard.</h1>
      <p class="lede">For a café, a food shop or a kitchen that writes fridge and freezer temperatures on a sheet by the door - when someone remembers. Log a reading in a few seconds. A unit that is out of range, or has not been checked, is the first thing you see. Hand the owner or an inspector a link that can only read, or a spreadsheet.</p>
      <div class="btn-row">
        <button type="button" class="btn" data-act="setup">Start a log</button>
        <button type="button" class="btn ghost" data-act="demo">See an example</button>
      </div>
    </section>
    <section class="section">
      <h2>How it works</h2>
      <ol class="steps">
        <li><span class="n">1</span><div><h3>Name your units</h3><p class="muted mb0">Each fridge, freezer or hot-hold, with the limit you work to.</p></div></li>
        <li><span class="n">2</span><div><h3>Log the checks</h3><p class="muted mb0">The number, your initials, and what you did if it was off. The time is filled in for you.</p></div></li>
        <li><span class="n">3</span><div><h3>Show the record</h3><p class="muted mb0">Every reading by day, out-of-range ones marked, as a read-only link or a spreadsheet.</p></div></li>
      </ol>
    </section>
    <section class="section">
      <p class="muted small">Free, no sign-in, no AI. Chilled records what you type: it does not read a thermometer, and it does not know your food-safety rules - the limits are yours. The log stays on this phone unless you put it on a link.</p>
    </section>`;
  }

  /** Where things stand: the lines at the top, in plain words. */
  function standHtml(p) {
    if (!p.units.length) return '';
    if (p.allOk) return '<div class="card stand ok"><p class="what">Everything is in range and checked.</p></div>';
    const lines = []; // each line is built from escaped names
    for (const u of p.out) lines.push(`${esc(u.name)} is out of range: ${temp(u.last.temp, p.deg)} (limit ${limitWords(u, p.deg)}).`);
    for (const u of p.due.filter((x) => x.state !== 'out')) lines.push(u.last ? `${esc(u.name)} is due a check - last one ${esc(ago(u.last.at))}.` : `${esc(u.name)} has no reading yet.`);
    return `<div class="card stand"><ul class="fixes">${lines.map((line) => `<li>${line}</li>`).join('')}</ul></div>`;
  }
  function unitRow(u, p, canLog) {
    const tags = `${u.state === 'out' ? '<span class="tag late">Out of range</span>' : ''}${u.due ? `<span class="tag due">${u.last ? 'Check due' : 'No reading yet'}</span>` : ''}`;
    return `<li class="tk"><div class="grow"><div class="t">${esc(u.name)}</div><div class="s">${u.last ? `<span class="num">${temp(u.last.temp, p.deg)}</span> · ${esc(ago(u.last.at))} · ${esc(u.last.by)}` : `Limit ${limitWords(u, p.deg)}`}</div>${tags ? `<div class="tags">${tags}</div>` : ''}</div>
        ${canLog ? `<div class="tk-acts"><button type="button" class="btn small" data-act="log" data-id="${u.id}"><span class="vh">${esc(u.name)}: </span>Log</button></div>` : ''}</li>`;
  }
  function nowPage(p) {
    return `${ribbon()}<div class="g-head"><h1>${esc(state.doc.title)}</h1><p class="sub">${plural(p.units.length, 'unit', 'units')} · a check every ${p.every} hours</p></div>
      ${standHtml(p)}
      ${p.units.length ? `<section class="section first"><h2>Units</h2><ul class="list">${p.units.map((u) => unitRow(u, p, true)).join('')}</ul></section>`
    : '<p class="empty">No units yet. Add your first fridge or freezer, with the limit you work to.</p>'}
      <div class="btn-row mt16"><button type="button" class="btn${p.units.length ? ' ghost' : ''}" data-act="unit-new"${p.unitsFull ? ' disabled' : ''}>Add a unit</button></div>`;
  }

  /** The record: every reading by day, newest first. `canUndo` only on a
   *  staff phone. */
  function historyHtml(p, canUndo) {
    if (!p.rows.length) return '<p class="muted">No readings yet.</p>';
    const days = [];
    for (const r of p.rows) {
      const key = stamp(r.at)[0];
      if (!days.length || days[days.length - 1].key !== key) days.push({ key, at: r.at, rows: [] });
      days[days.length - 1].rows.push(r);
    }
    return days.map((d) => `<section class="day"><h3>${esc(dayWords(d.at))}</h3><ul class="list">${d.rows.map((r) => `<li class="rd"><span class="when num">${esc(clock(r.at))}</span><div class="grow"><div class="t">${esc(r.name)} <span class="num">${temp(r.temp, p.deg)}</span>${r.out ? ' <span class="tag late">Out of range</span>' : ''}</div><div class="s">${esc(r.by)}${r.note ? ` · ${esc(r.note)}` : ''}</div></div>${canUndo && r.undo ? `<button type="button" class="btn small ghost" data-act="unread" data-id="${r.id}"><span class="vh">${esc(r.name)} ${esc(clock(r.at))}: </span>Undo</button>` : ''}</li>`).join('')}</ul></section>`).join('');
  }
  function logPage(p) {
    return `${ribbon()}<div class="g-head"><h1>The record</h1><p class="sub">${plural(p.week.checks, 'check', 'checks')} in the last 7 days · ${p.week.out} out of range</p></div>
      <div class="btn-row mt16"><button type="button" class="btn ghost" data-act="csv"${p.rows.length ? '' : ' disabled'}>Download the spreadsheet</button></div>
      <p class="muted small">A reading can be undone for 15 minutes. After that it is part of the record.</p>
      ${historyHtml(p, true)}`;
  }

  function morePage(p) {
    const fixed = p.units.length + p.retired.length + p.count > 0;
    const links = state.demo ? '<p class="muted">The example can’t be put on a link.</p>'
      : state.share
        ? `<p class="muted">The staff link logs readings and changes the units. Anyone with it can - so keep it to staff.</p>
           <code class="linkbox" id="linkbox">${esc(linkUrl())}</code>
           <div class="btn-row"><button type="button" class="btn ghost" data-act="copy-link">Copy the staff link</button></div>
           <p class="muted mt16">The read-only link shows the whole log - readings, names and notes. It can only read. For the owner, a manager or an inspector.</p>
           <code class="linkbox" id="lookbox">${esc(lookUrl())}</code>
           <div class="btn-row"><button type="button" class="btn ghost" data-act="copy-look">Copy the read-only link</button><button type="button" class="btn danger" data-act="unshare">Switch both links off</button></div>`
        : `<p class="muted">Right now the log lives on this phone. Put it on a link and you get two: one for staff, which logs readings, and one that can only read. No account.</p>
           <div class="btn-row"><button type="button" class="btn" data-act="share"${state.busy ? ' disabled' : ''}>Put the log on a link</button></div>`;
    const unitList = [...p.units, ...p.retired].map((u) => `<li class="tk"><div class="grow"><div class="t">${esc(u.name)}${u.gone ? ' <span class="tag off">Not in use</span>' : ''}</div><div class="s">${u.kind === 'hot' ? 'Hot hold' : 'Fridge or freezer'} · ${limitWords(u, p.deg)}</div></div>
        <div class="tk-acts"><button type="button" class="btn small ghost" data-act="unit-edit" data-id="${u.id}"><span class="vh">${esc(u.name)}: </span>Change</button><button type="button" class="btn small ghost" data-act="retire" data-id="${u.id}" data-on="${u.gone ? '0' : '1'}"><span class="vh">${esc(u.name)}: </span>${u.gone ? 'Back in use' : 'Not in use'}</button></div></li>`).join('');
    return `${ribbon()}<div class="g-head"><h1>More</h1></div>
      <section class="section first"><h2>The links</h2>${links}</section>
      <section class="section"><h2>The units</h2>${unitList ? `<ul class="list">${unitList}</ul>` : '<p class="muted">None yet.</p>'}
        <p class="muted small">A unit taken out of use keeps its readings in the record.</p>
        <div class="btn-row"><button type="button" class="btn ghost" data-act="unit-new"${p.unitsFull ? ' disabled' : ''}>Add a unit</button></div></section>
      <section class="section"><h2>The kitchen</h2>
        <form data-form="details">
          <label class="field mt16"><span>Its name</span><input class="input" name="title" maxlength="${Core.LIMITS.title}" value="${esc(state.doc.title)}" autocomplete="off"></label>
          <div class="two">
            <label class="field"><span>A check every</span><select class="input" name="every">${Core.EVERY.map((n) => `<option value="${n}"${n === p.every ? ' selected' : ''}>${n} hours</option>`).join('')}</select></label>
            <label class="field"><span>Degrees</span><select class="input" name="deg"${fixed ? ' disabled' : ''}><option value="C"${p.deg === 'C' ? ' selected' : ''}>Celsius</option><option value="F"${p.deg === 'F' ? ' selected' : ''}>Fahrenheit</option></select></label>
          </div>
          ${fixed ? '<p class="muted small hint">The scale is fixed once there is a unit or a reading: every number in the log is in it.</p>' : ''}
          <p class="err" id="detailsErr" hidden></p>
          <button type="submit" class="btn ghost">Save</button>
        </form>
      </section>
      ${p.old ? `<section class="section"><h2>Old readings</h2><p class="muted">${plural(p.old, 'reading is', 'readings are')} more than ${Core.LIMITS.keepReadDays} days old. Download the spreadsheet first if you need them.</p><button type="button" class="btn danger" data-act="trim">Clear them</button></section>` : ''}
      ${state.demo ? '' : `<section class="section"><h2>See an example</h2><p class="muted">A made-up café: four units, a week of checks, one fridge running warm.</p><button type="button" class="btn ghost" data-act="demo">Open the example</button></section>
      <section class="section"><h2>Start again</h2><p class="muted">${state.share ? 'Switch the links off first; then you can clear this phone.' : 'Takes the log off this phone. It can’t be undone.'}</p>${state.share ? '' : '<button type="button" class="btn danger" data-act="wipe">Start again</button>'}</section>`}
      <section class="section"><h2>What this keeps</h2>
        <p class="muted">The kitchen’s name, each unit and its limit, and for each reading: the unit, the temperature, the name or initials typed, a note and the time. Until you put it on a link, all of it stays on this phone. A log on a link is kept on our server so the links work, and deleted 400 days after it was last changed - or at once when you switch the links off. No email, no phone number, no account, no AI, and nothing about who looked.</p>
        <p class="muted">Chilled records what you type. It does not read a thermometer, it does not set your limits, and it does not know the food-safety rules where you are: what you must log, how often and for how long is for you and your inspector. The time on a reading is when it was logged.</p>
      </section>`;
  }

  /** The read-only page: the same log, and nothing to press but download. */
  function viewerPage() {
    const g = state.viewer.g;
    const p = Core.plan(g, Date.now());
    return `<div class="g-head"><h1>${esc(g.title)}</h1><p class="sub">Temperature log · read-only · ${plural(p.week.checks, 'check', 'checks')} in the last 7 days, ${p.week.out} out of range</p></div>
      ${standHtml(p)}
      ${p.units.length ? `<section class="section first"><h2>Units</h2><ul class="list">${p.units.map((u) => unitRow(u, p, false)).join('')}</ul></section>` : ''}
      <section class="section"><h2>The record</h2>
        <div class="btn-row"><button type="button" class="btn ghost" data-act="csv"${p.rows.length ? '' : ' disabled'}>Download the spreadsheet</button></div>
        ${historyHtml(p, false)}</section>
      <p class="muted small mt24">The time on a reading is when it was logged. This page checks for new readings while it is open. Made with <a href="./">Chilled</a>.</p>`;
  }

  function render() {
    if (state.viewer) {
      $('tabbar').hidden = true; $('topnav').hidden = true;
      main.innerHTML = viewerPage();
      return;
    }
    const any = state.made || state.demo || Boolean(state.share);
    if (!any) state.tab = 'now';
    $('tabbar').hidden = !any;
    $('topnav').hidden = !any;
    for (const b of document.querySelectorAll('[data-act="tab"]')) {
      if (b.dataset.tab === state.tab) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
    }
    if (!any) { main.innerHTML = landing(); return; }
    const p = Core.plan(state.doc, Date.now());
    main.innerHTML = state.tab === 'log' ? logPage(p) : state.tab === 'more' ? morePage(p) : nowPage(p);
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
  function readSheet(u) {
    if (!u) return;
    const deg = Core.degOf(state.doc);
    openSheet(`Log ${u.name}`, `<h2>${esc(u.name)}</h2>
      <p class="muted">Limit: ${limitWords(u, deg)}.</p>
      <form data-form="read" data-id="${u.id}">
        <label class="field"><span>What does it read? (°${deg})</span><input class="input" name="temp" inputmode="text" maxlength="6" autocomplete="off" placeholder="${u.kind === 'hot' ? '70' : u.limit < 0 ? '-19' : '3.5'}"></label>
        <label class="field"><span>Your name or initials</span><input class="input" name="by" maxlength="${Core.LIMITS.who}" value="${esc(state.demo ? '' : (ls.get(ME_KEY) || ''))}" autocomplete="off"></label>
        <label class="field"><span>A note - what you did, if it is out of range</span><input class="input" name="note" maxlength="${Core.LIMITS.note}" autocomplete="off"></label>
        <p class="err" id="readErr" hidden></p>
        <button type="submit" class="btn block">Log it</button>
      </form>`);
    const f = sheet.querySelector('input[name="temp"]');
    if (f) f.focus();
  }
  async function submitRead(form) {
    const t = Core.parseTemp(form.elements.temp.value);
    if (t === null) { showErr('readErr', 'What does it read? A temperature, like 3.5 or -19.'); return; }
    const action = { t: 'read', id: newId('r'), read: { u: form.dataset.id, temp: t, by: form.elements.by.value, note: form.elements.note.value } };
    try { Core.act(state.doc, action, ctx()); } catch (e) { showErr('readErr', e.message); return; }
    const u = Core.unitsOf(state.doc).find((x) => x.id === form.dataset.id);
    const out = u && Core.isOut(u, t);
    // Out of range with nothing said about it: ask once, then take it as it is.
    if (out && !form.elements.note.value.trim() && !form.dataset.asked) {
      form.dataset.asked = '1';
      showErr('readErr', 'That is out of range. Add a note saying what you did - or tap “Log it” again to log it as it is.');
      form.elements.note.focus();
      return;
    }
    if (!state.demo) ls.set(ME_KEY, Core.tidy(form.elements.by.value));
    hideSheet();
    await change(action);
    render();
    toast(out ? 'Logged - out of range.' : 'Logged.');
    say(out ? 'Logged. Out of range.' : 'Logged.');
  }
  function unitSheet(u) {
    const deg = Core.degOf(state.doc);
    openSheet(u ? 'Change the unit' : 'Add a unit', `<h2>${u ? 'Change the unit' : 'Add a unit'}</h2>
      <form data-form="unit"${u ? ` data-id="${u.id}"` : ''}>
        <label class="field"><span>What you call it</span><input class="input" name="name" maxlength="${Core.LIMITS.name}" value="${u ? esc(u.name) : ''}" autocomplete="off" placeholder="Walk-in fridge"></label>
        <label class="field"><span>It is a</span><select class="input" name="kind">${Core.KINDS.map((k) => `<option value="${k.id}"${u && u.kind === k.id ? ' selected' : ''}>${esc(k.label)} (${esc(k.rule)} its limit)</option>`).join('')}</select></label>
        <label class="field"><span>Its limit (°${deg})</span><input class="input" name="limit" inputmode="text" maxlength="6" value="${u ? Core.showTemp(u.limit) : ''}" autocomplete="off"></label>
        <p class="muted small hint">The limit is the number you work to - from your own food-safety plan or your inspector. Chilled has none built in.${u ? ' Changing it re-marks every reading of this unit against the new number.' : ''}</p>
        <p class="err" id="unitErr" hidden></p>
        <button type="submit" class="btn block">${u ? 'Save' : 'Add it'}</button>
      </form>`);
    const f = sheet.querySelector('input[name="name"]');
    if (f && !u) f.focus();
  }
  async function submitUnit(form) {
    const limit = Core.parseTemp(form.elements.limit.value);
    if (limit === null) { showErr('unitErr', 'What is its limit? A temperature, like 5 or -18.'); return; }
    const action = { t: 'unit', id: form.dataset.id || newId('u'), unit: { name: form.elements.name.value, kind: form.elements.kind.value, limit } };
    try { Core.act(state.doc, action, ctx()); } catch (e) { showErr('unitErr', e.message); return; }
    hideSheet();
    await change(action);
    render();
    toast(form.dataset.id ? 'Saved.' : 'Added.');
  }
  async function submitDetails(form) {
    const action = { t: 'details', title: form.elements.title.value, every: Number(form.elements.every.value) };
    if (!form.elements.deg.disabled) action.deg = form.elements.deg.value;
    try { Core.act(state.doc, action, ctx()); } catch (e) { showErr('detailsErr', e.message); return; }
    await change(action);
    render();
    toast('Saved.');
  }
  /** The spreadsheet, made on this phone and handed to the browser to save. */
  function download() {
    const g = state.viewer ? state.viewer.g : state.doc;
    const text = Core.csv(g, Date.now(), stamp);
    const a = document.createElement('a');
    const url = URL.createObjectURL(new Blob([text], { type: 'text/csv' }));
    a.href = url;
    a.download = `temperature-log-${stamp(Date.now())[0]}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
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
    unshared('Links switched off. This phone kept the log.');
  }
  /** The staff link was opened: #l=<id>.<key>. The key is read, taken out
   *  of the address bar at once, and sent only in a header from here on. */
  let pending = null;
  async function openLink(link) {
    history.replaceState(null, '', location.pathname + location.search);
    state.viewer = null;
    if (state.share && state.share.id === link.id) { await refresh(); return; }
    if (state.share || (state.made && Object.keys(state.doc.units).length)) {
      pending = link;
      openSheet('Open this log', `<h2>Open this log?</h2>
        <p>This phone already has a log of its own. Opening this one replaces it here.</p>
        <button type="button" class="btn block" data-act="take-link">Open this log</button>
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
      state.tab = 'now';
      toast('Log opened.');
    } catch (e) {
      state.share = was;
      toast(e.code === 'gone' ? 'That link doesn’t open a log any more.' : e.message);
    }
    render();
  }
  /** The read-only link was opened: #v=<id>.<key>. It only reads. The key
   *  stays in the address bar - it is meant to be handed out, and a
   *  reader who reloads the page needs it - and nothing is stored on
   *  their phone. */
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
      toast(e.code === 'gone' ? 'That link doesn’t open a log any more.' : e.message);
    }
  }
  async function refreshView() {
    const v = state.viewer;
    if (!v || !v.g) return;
    try {
      const out = await api('GET', `api/l/${v.id}?since=${encodeURIComponent(v.g.t)}`, undefined, v.key);
      if (state.viewer === v && out.g) v.g = out.g;
    } catch (e) {
      if (e.code === 'gone' && state.viewer === v) { state.viewer = null; render(); toast('This log has been switched off.'); return; }
    }
    if (state.viewer === v) render();
  }

  /* ---------------------------------------------------------------- *
   * The example
   * ---------------------------------------------------------------- */
  function enterDemo() {
    if (state.demo) return;
    mine = { doc: state.doc, share: state.share };
    state.demo = true; state.share = null; state.viewer = null;
    state.doc = { ...Core.view(Demo.make(Date.now())), v: 1 };
    state.tab = 'now';
    render();
    main.focus();
  }
  function leaveDemo() {
    if (!state.demo) return;
    state.demo = false;
    state.doc = mine ? mine.doc : readLocal();
    state.share = mine ? mine.share : null;
    mine = null;
    state.tab = 'now';
    if (location.hash === '#try') history.replaceState(null, '', location.pathname + location.search);
    render();
  }

  /* ---------------------------------------------------------------- *
   * Taps
   * ---------------------------------------------------------------- */
  const unitAt = (el) => Core.unitsOf(state.doc).find((u) => u.id === el.dataset.id);
  const acts = {
    home(e) { if (state.viewer) return; e.preventDefault(); closeSheet(); state.tab = 'now'; render(); window.scrollTo(0, 0); },
    tab(e, el) { state.tab = el.dataset.tab; render(); window.scrollTo(0, 0); main.focus({ preventScroll: true }); },
    setup() { save(); state.tab = 'now'; render(); window.scrollTo(0, 0); main.focus({ preventScroll: true }); },
    log(e, el) { if (!state.viewer) readSheet(unitAt(el)); },
    'unit-new'() { unitSheet(null); },
    'unit-edit'(e, el) { const u = unitAt(el); if (u) unitSheet(u); },
    async retire(e, el) {
      const on = el.dataset.on === '1';
      try { Core.act(state.doc, { t: 'retire', id: el.dataset.id, on }, ctx()); } catch (err) { toast(err.message); return; }
      await change({ t: 'retire', id: el.dataset.id, on });
      render();
      toast(on ? 'Taken out of use. Its readings stay.' : 'Back in use.');
    },
    async unread(e, el) { if (state.viewer) return; await change({ t: 'unread', id: el.dataset.id }); render(); toast('Undone.'); },
    csv() { download(); },
    trim() {
      openSheet('Clear old readings', `<h2>Clear old readings?</h2><p>Every reading more than ${Core.LIMITS.keepReadDays} days old leaves the log${state.share ? ', on every phone' : ''}. It can’t be undone.</p>
        <button type="button" class="btn danger block" data-act="trim-yes">Clear them</button><button type="button" class="btn ghost block" data-act="close">Keep them</button>`);
    },
    async 'trim-yes'() { hideSheet(); await change({ t: 'trim' }); render(); toast('Cleared.'); },
    close() { pending = null; closeSheet(); },
    'copy-link'() { copy(linkUrl(), 'Staff link copied.'); },
    'copy-look'() { copy(lookUrl(), 'Read-only link copied.'); },
    share() { startShare(); },
    unshare() {
      openSheet('Switch the links off', `<h2>Switch both links off?</h2><p>The staff link and the read-only link stop working, and the copy on our server is deleted. This phone keeps the log.</p>
        <button type="button" class="btn danger block" data-act="unshare-yes">Switch them off</button><button type="button" class="btn ghost block" data-act="close">Keep the links</button>`);
    },
    'unshare-yes'() { stopShare(); },
    'take-link'() { const l = pending; pending = null; hideSheet(); if (l) takeLink(l); },
    demo() { closeSheet(); enterDemo(); window.scrollTo(0, 0); },
    'leave-demo'() { leaveDemo(); window.scrollTo(0, 0); },
    wipe() {
      openSheet('Start again', `<h2>Start again?</h2><p>The log comes off this phone. It can’t be undone.</p>
        <button type="button" class="btn danger block" data-act="wipe-yes">Start again</button><button type="button" class="btn ghost block" data-act="close">Keep it</button>`);
    },
    'wipe-yes'() { ls.del(LIST_KEY); state.doc = blank(); state.made = false; state.tab = 'now'; closeSheet(); toast('Cleared.'); },
  };
  document.addEventListener('click', (e) => {
    const el = e.target.closest('[data-act]');
    if (!el) return;
    const fn = acts[el.dataset.act];
    if (fn) fn(e, el);
  });
  const forms = { read: submitRead, unit: submitUnit, details: submitDetails };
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
  // A log on a link is re-read every 20 seconds while the page is showing,
  // the read-only page every 30; once a minute the page redraws anyway, so
  // "2 hours ago" and "check due" move on.
  setInterval(() => { if (state.share && !state.viewer && !state.demo && document.visibilityState === 'visible' && !sheetOpen()) refresh(true); }, 20000);
  setInterval(() => { if (state.viewer && document.visibilityState === 'visible') refreshView(); }, 30000);
  setInterval(() => { if (!state.viewer && state.tab !== 'more' && document.visibilityState === 'visible' && !sheetOpen()) render(); }, 60000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState !== 'visible') return; if (state.viewer) refreshView(); else refresh(true); });
}());
