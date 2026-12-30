// Dayoff's page. The rules are in dayoff-core.js; this file draws what
// they say and sends taps. A chart lives on this phone (localStorage)
// until it is put on a link; a chart on a link is read from and written
// to the server, and this phone keeps a copy. See ../CLAUDE.md.
//
// Every URL is relative to BASE, so the app works under any mount. No
// inline script, no on*= handler and no style attribute: clicks come
// through one listener on `data-act`, forms through one on `submit`.
(function () {
  'use strict';
  const Core = window.DayoffCore;
  const Demo = window.DayoffDemo;
  const BASE = location.pathname.replace(/[^/]*$/, '');
  const LIST_KEY = 'dayoff-list-v1';
  const SHARE_KEY = 'dayoff-share-v1';
  const ME_KEY = 'dayoff-me-v1';   // the person this phone last booked for, to save picking them again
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
  const blank = () => ({ id: '', title: 'The team', allow: 0, max: 0, v: 0, people: {}, offs: {} });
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
    tab: 'chart',
    year: 0,       // the year the chart is showing; 0 is this year
    busy: false,
  };
  let mine = null; // this phone's own chart, set aside while the example is open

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
  /** Today on this phone's own calendar, as the rules want it. */
  function today() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  /* ---------------------------------------------------------------- *
   * The server (only for a shared list)
   * ---------------------------------------------------------------- */
  async function api(method, url, body) {
    const headers = {};
    if (state.share) headers['X-Dayoff-Link'] = state.share.key;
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
   *  shows at once, then - for a chart on a link - on the server, whose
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
        if (state.share !== sh) return true; // the answer is for a chart this page no longer shows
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
    if (state.demo) return '<p class="ribbon">This is an example - a made-up team’s chart. Tap anything; nothing is saved. <button type="button" class="link-btn" data-act="leave-demo">Back to your own chart</button></p>';
    if (state.share) return '<p class="ribbon">On a link: everyone with the link sees the same chart and can book time off.</p>';
    return '';
  }

  function landing() {
    return `<section class="hero">
      <h1>Who’s off when - and who can still take a day.</h1>
      <p class="lede">The holiday chart for a small team, without the spreadsheet. Everyone books their own time off from one link. Dayoff counts the working days, shows how many each person has left this year, and says where too many of you are off at once.</p>
      <div class="btn-row">
        <button type="button" class="btn" data-act="setup">Start a chart</button>
        <button type="button" class="btn ghost" data-act="demo">See an example</button>
      </div>
    </section>
    <section class="section">
      <h2>How it works</h2>
      <ol class="steps">
        <li><span class="n">1</span><div><h3>Add the team</h3><p class="muted mb0">First names, and how many days off a year - one number for everyone, or their own.</p></div></li>
        <li><span class="n">2</span><div><h3>Book time off</h3><p class="muted mb0">A first day and a last day. Weekends are left out of the count.</p></div></li>
        <li><span class="n">3</span><div><h3>See it before it’s a problem</h3><p class="muted mb0">“9-13 Aug: 3 off (Ana, Ben, Cy).” “Priya has 4 days left.” “Sam is 2 days over.”</p></div></li>
      </ol>
    </section>
    <section class="section">
      <p class="muted small">Free, no sign-in, no AI. It is a shared chart, not an approval system: anyone with the link can book or change time off, and nobody is asked to say yes. It counts Monday to Friday and does not know your public holidays or your contracts. The chart stays on this phone unless you put it on a link.</p>
    </section>`;
  }

  const days = (n) => plural(n, 'day', 'days');
  const range = (r, p) => Core.sayRange(r.from, r.to, p.year);
  function yearBar(p) {
    return `<div class="yr"><button type="button" class="btn small ghost" data-act="year" data-step="-1"${p.year <= 2000 ? ' disabled' : ''}><span class="vh">Go to </span>${p.year - 1}</button><span class="now num">${p.year}</span><button type="button" class="btn small ghost" data-act="year" data-step="1"${p.year >= 2099 ? ' disabled' : ''}><span class="vh">Go to </span>${p.year + 1}</button></div>`;
  }
  function offRow(r, p) {
    return `<li class="rd"><div class="grow"><div class="t">${esc(r.name)}${r.now ? ' <span class="chip s-acc">Off now</span>' : ''}</div><div class="s">${esc(range(r, p))}${r.note ? ` · ${esc(r.note)}` : ''}</div></div><span class="amt num">${days(r.inYear)}</span><button type="button" class="btn small ghost" data-act="off" data-id="${r.id}">Change<span class="vh"> ${esc(r.name)}, ${esc(range(r, p))}</span></button></li>`;
  }
  function chartPage(p) {
    const notes = [];
    notes.push(p.off.length ? `<li>Off today: ${p.off.map((o) => `${esc(o.name)} (back after ${esc(Core.sayRange(o.to, o.to, p.year))})`).join(', ')}.</li>` : '<li>Nobody is off today.</li>');
    for (const c of p.clashes.filter((x) => !x.past).slice(0, 4)) notes.push(`<li class="late">${esc(Core.sayRange(c.from, c.to, p.year))}: ${c.n} off (${c.who.map(esc).join(', ')}).</li>`);
    const more = p.clashes.filter((x) => !x.past).length - 4;
    if (more > 0) notes.push(`<li class="late">And ${more} more ${more === 1 ? 'time' : 'times'} when more than ${p.max} are off.</li>`);
    if (p.over) notes.push(`<li class="late">${plural(p.over, 'person is', 'people are')} over their allowance for ${p.year}.</li>`);
    const stand = p.count ? `<div class="card stand"><p class="k">${plural(p.count, 'person', 'people')} · ${plural(p.booked, 'booking', 'bookings')} in ${p.year}</p><ul class="fixes">${notes.join('')}</ul></div>` : '';
    const months = [];
    for (const r of p.rows) {
      const m = r.from.slice(0, 4) === String(p.year) ? Number(r.from.slice(5, 7)) - 1 : 0;
      if (!months.length || months[months.length - 1].m !== m) months.push({ m, rows: [] });
      months[months.length - 1].rows.push(r);
    }
    const list = months.map((g) => `<section class="day"><h3>${Core.MONTHS[g.m]} ${p.year}</h3><ul class="list">${g.rows.map((r) => offRow(r, p)).join('')}</ul></section>`).join('');
    return `${ribbon()}<div class="g-head"><h1>${esc(state.doc.title)}</h1><p class="sub">Time off</p></div>
      ${stand}
      <div class="addbar"><button type="button" class="btn" data-act="off"${p.count ? '' : ' disabled'}>Book time off</button>${p.count ? '' : '<button type="button" class="btn ghost" data-act="person">Add a person</button>'}</div>
      ${p.count ? yearBar(p) : '<p class="empty">Nobody on the chart yet. Add the team first.</p>'}
      ${list || (p.count ? `<p class="empty">Nothing booked in ${p.year} yet.</p>` : '')}`;
  }

  function peoplePage(p) {
    const rows = p.people.map((c) => `<li class="rd"><div class="grow"><div class="t">${esc(c.name)}${c.over ? ` <span class="chip s-wait">${days(c.over)} over</span>` : ''}</div><div class="s">${c.used ? `${days(c.used)} booked in ${p.year}${c.taken ? ` · ${c.taken} gone, ${c.booked} to come` : ''}` : `Nothing booked in ${p.year}`}${c.own ? ' · own allowance' : ''}</div></div><span class="amt num">${c.left === null ? days(c.used) : c.left}<span class="bal">${c.left === null ? 'booked' : `left of ${c.allow}`}</span></span><button type="button" class="btn small ghost" data-act="person" data-id="${c.id}">Change<span class="vh"> ${esc(c.name)}</span></button></li>`).join('');
    return `${ribbon()}<div class="g-head"><h1>The team</h1><p class="sub">${p.allow ? `${days(p.allow)} off a year each, unless they have their own` : 'No allowance set: days are counted, not capped'}</p></div>
      ${p.count ? yearBar(p) : ''}
      ${rows ? `<ul class="list mt16">${rows}</ul>` : '<p class="empty">Nobody yet. Add the first person.</p>'}
      <div class="addbar"><button type="button" class="btn" data-act="person"${p.full ? ' disabled' : ''}>Add a person</button><button type="button" class="btn ghost" data-act="csv"${p.count ? '' : ' disabled'}>Download ${p.year}</button></div>`;
  }

  function morePage(p) {
    const share = state.demo ? '<p class="muted">The example can’t be put on a link.</p>'
      : state.share
        ? `<p class="muted">Send this to the team. Anyone with it can see everyone’s time off and book, change or remove any of it - it is a shared wall chart for people who work together, not a sign-off system.</p>
           <code class="linkbox" id="linkbox">${esc(linkUrl())}</code>
           <div class="btn-row"><button type="button" class="btn" data-act="copy-link">Copy the link</button>${navigator.share ? '<button type="button" class="btn ghost" data-act="send-link">Send it</button>' : ''}<button type="button" class="btn danger" data-act="unshare">Switch the link off</button></div>`
        : `<p class="muted">Right now the chart is only on this phone. Put it on a link and everyone books their own time off from their own phone. No account.</p>
           <div class="btn-row"><button type="button" class="btn" data-act="share"${state.busy ? ' disabled' : ''}>Put it on a link</button></div>`;
    const opts = (n, cur, zero) => Array.from({ length: n + 1 }, (_, i) => `<option value="${i}"${cur === i ? ' selected' : ''}>${i === 0 ? zero : i}</option>`).join('');
    return `${ribbon()}<div class="g-head"><h1>More</h1></div>
      <section class="section first"><h2>Share with the team</h2>${share}</section>
      <section class="section"><h2>The team’s settings</h2>
        <form data-form="details">
          <label class="field mt16"><span>The team’s name</span><input class="input" name="title" maxlength="${Core.LIMITS.title}" value="${esc(state.doc.title)}" autocomplete="off"></label>
          <div class="two">
            <label class="field"><span>Days off a year, each</span><select class="input" name="allow">${opts(Core.LIMITS.maxAllow, p.allow, 'Not counting')}</select></label>
            <label class="field"><span>How many can be off at once</span><select class="input" name="max">${opts(Core.LIMITS.people, p.max, 'No limit')}</select></label>
          </div>
          <p class="muted small hint">A year is January to December. Going over either number is allowed - the chart just says so.</p>
          <p class="err" id="detailsErr" hidden></p>
          <button type="submit" class="btn ghost">Save</button>
        </form>
      </section>
      ${state.demo ? '' : `<section class="section"><h2>See an example</h2><p class="muted">A made-up team of five: a summer with too many off at once, and one person over their days.</p><button type="button" class="btn ghost" data-act="demo">Open the example</button></section>
      <section class="section"><h2>Start again</h2><p class="muted">${state.share ? 'Switch the link off first; then you can clear this phone.' : 'Takes the chart off this phone. It can’t be undone.'}</p>${state.share ? '' : '<button type="button" class="btn danger" data-act="wipe">Start again</button>'}</section>`}
      <section class="section"><h2>What this keeps</h2>
        <p class="muted">The team’s name and two settings; a first name and an allowance for each person; and for each stretch of time off who, the first and last day, and a note. Until you put it on a link, all of it stays on this phone. A chart on a link is kept on our server so everyone can open it, and deleted 800 days after it was last changed - or at once when you switch the link off. No email, no account, no AI, and nothing about who opened it.</p>
        <p class="muted">Dayoff counts Monday to Friday. It does not know your public holidays, part-time days, half days or what a contract says, and it approves nothing - so treat the numbers as the team’s own tally, not as a record of anyone’s entitlement. Keep the reason out of the note unless the person is happy for the team to see it.</p>
      </section>`;
  }

  function render() {
    const any = state.made || state.demo || Boolean(state.share);
    if (!any) state.tab = 'chart';
    $('tabbar').hidden = !any;
    $('topnav').hidden = !any;
    for (const b of document.querySelectorAll('[data-act="tab"]')) {
      if (b.dataset.tab === state.tab) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
    }
    if (!any) { main.innerHTML = landing(); return; }
    const p = Core.plan(state.doc, today(), state.year);
    main.innerHTML = state.tab === 'people' ? peoplePage(p) : state.tab === 'more' ? morePage(p) : chartPage(p);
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
  const planNow = () => Core.plan(state.doc, today(), state.year);
  function personSheet(c) {
    const team = Core.allowOf(state.doc);
    openSheet(c ? 'Change a person' : 'Add a person', `<h2>${c ? esc(c.name) : 'Add a person'}</h2>
      <form data-form="person" data-id="${c ? c.id : ''}">
        <label class="field"><span>First name</span><input class="input" name="name" maxlength="${Core.LIMITS.name}" value="${c ? esc(c.name) : ''}" autocomplete="off"></label>
        <label class="field"><span>Days off a year</span><select class="input" name="allow"><option value="">${team ? `The team’s (${team})` : 'The team’s (not counting)'}</option>${Array.from({ length: Core.LIMITS.maxAllow + 1 }, (_, i) => `<option value="${i}"${c && c.own && c.allow === i ? ' selected' : ''}>${i === 0 ? 'Their own: not counting' : `Their own: ${i}`}</option>`).join('')}</select></label>
        <p class="err" id="personErr" hidden></p>
        <button type="submit" class="btn block">${c ? 'Save' : 'Add them'}</button>
        ${c ? `<button type="button" class="btn danger block" data-act="unperson" data-id="${c.id}">Take them off the chart</button>` : ''}
      </form>`);
    const first = sheet.querySelector('input[name="name"]');
    if (first && !c) first.focus();
  }
  async function submitPerson(form) {
    const id = form.dataset.id || newId('p');
    const raw = form.elements.allow.value;
    const person = { name: form.elements.name.value, allow: raw === '' ? null : parseInt(raw, 10) };
    try { Core.act(state.doc, { t: 'person', id, person }, ctx()); } catch (e) { showErr('personErr', e.message); return; }
    hideSheet();
    await change({ t: 'person', id, person });
    render();
    toast(form.dataset.id ? 'Saved.' : 'Added.');
  }
  function offSheet(r) {
    const p = planNow();
    if (!p.count) return;
    const me = typeof ls.get(ME_KEY) === 'string' ? ls.get(ME_KEY) : '';
    const pick = r ? r.p : (p.people.find((c) => c.id === me) || p.people[0]).id;
    openSheet(r ? 'Change time off' : 'Book time off', `<h2>${r ? 'Change time off' : 'Book time off'}</h2>
      <form data-form="off" data-id="${r ? r.id : ''}">
        <label class="field"><span>Who is it for?</span><select class="input" name="p">${p.people.map((c) => `<option value="${c.id}"${c.id === pick ? ' selected' : ''}>${esc(c.name)}</option>`).join('')}</select></label>
        <div class="two">
          <label class="field"><span>First day off</span><input class="input" type="date" name="from" value="${r ? r.from : ''}" min="2000-01-01" max="2099-12-31"></label>
          <label class="field"><span>Last day off</span><input class="input" type="date" name="to" value="${r ? r.to : ''}" min="2000-01-01" max="2099-12-31"></label>
        </div>
        <label class="field"><span>A note the team will see (optional)</span><input class="input" name="note" maxlength="${Core.LIMITS.note}" value="${r ? esc(r.note) : ''}" autocomplete="off"></label>
        <p class="muted small hint">Leave the last day empty for a single day. Weekends are not counted.</p>
        <p class="err" id="offErr" hidden></p>
        <button type="submit" class="btn block">${r ? 'Save' : 'Book it'}</button>
        ${r ? `<button type="button" class="btn danger block" data-act="unoff" data-id="${r.id}">Cancel this time off</button>` : ''}
      </form>`);
  }
  async function submitOff(form) {
    const id = form.dataset.id || newId('o');
    const off = { p: form.elements.p.value, from: form.elements.from.value, to: form.elements.to.value, note: form.elements.note.value };
    try { Core.act(state.doc, { t: 'off', id, off }, ctx()); } catch (e) { showErr('offErr', e.message); return; }
    if (!state.demo) ls.set(ME_KEY, off.p);
    hideSheet();
    // Show the year it was booked in.
    state.year = Number(off.from.slice(0, 4));
    await change({ t: 'off', id, off });
    render();
    const p = planNow();
    const mine = p.rows.find((x) => x.id === id);
    const who = mine && p.people.find((c) => c.id === mine.p);
    toast(!mine || !who ? 'Saved.' : who.over ? `${days(mine.inYear)}. ${who.name} is now ${days(who.over)} over for ${p.year}.` : who.left === null ? `${days(mine.inYear)} booked.` : `${days(mine.inYear)} booked. ${who.name} has ${who.left} left in ${p.year}.`);
  }
  async function submitDetails(form) {
    const action = { t: 'details', title: form.elements.title.value, allow: parseInt(form.elements.allow.value, 10), max: parseInt(form.elements.max.value, 10) };
    try { Core.act(state.doc, action, ctx()); } catch (e) { showErr('detailsErr', e.message); return; }
    await change(action);
    render();
    toast('Saved.');
  }
  /** The spreadsheet, made on this phone and handed to the browser to save. */
  function download() {
    const p = planNow();
    const text = Core.csv(state.doc, today(), p.year);
    const a = document.createElement('a');
    const url = URL.createObjectURL(new Blob([text], { type: 'text/csv' }));
    a.href = url;
    a.download = `time-off-${p.year}.csv`;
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
    if (state.share || (state.made && Object.keys(state.doc.people).length)) {
      pending = link;
      openSheet('Open this chart', `<h2>Open this chart?</h2>
        <p>This phone already has a chart of its own. Opening this one replaces it here.</p>
        <button type="button" class="btn block" data-act="take-link">Open this chart</button>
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
      state.tab = 'chart';
      toast('Chart opened.');
    } catch (e) {
      state.share = was;
      toast(e.code === 'gone' ? 'That link doesn’t open a chart any more.' : e.message);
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
    state.year = Demo.year(today());
    state.tab = 'chart';
    render();
    main.focus();
  }
  function leaveDemo() {
    if (!state.demo) return;
    state.demo = false;
    state.doc = mine ? mine.doc : readLocal();
    state.share = mine ? mine.share : null;
    mine = null;
    state.tab = 'chart';
    state.year = 0;
    if (location.hash === '#try') history.replaceState(null, '', location.pathname + location.search);
    render();
  }

  /* ---------------------------------------------------------------- *
   * Taps
   * ---------------------------------------------------------------- */
  const acts = {
    home(e) { e.preventDefault(); closeSheet(); state.tab = 'chart'; render(); window.scrollTo(0, 0); },
    tab(e, el) { state.tab = el.dataset.tab; render(); window.scrollTo(0, 0); main.focus({ preventScroll: true }); },
    setup() { save(); state.tab = 'people'; render(); window.scrollTo(0, 0); personSheet(null); },
    year(e, el) { state.year = planNow().year + (el.dataset.step === '-1' ? -1 : 1); render(); },
    person(e, el) { personSheet(el.dataset.id ? planNow().people.find((c) => c.id === el.dataset.id) || null : null); },
    off(e, el) { offSheet(el.dataset.id ? Core.offsOf(state.doc).find((r) => r.id === el.dataset.id) || null : null); },
    unperson(e, el) {
      const c = Core.peopleOf(state.doc).find((x) => x.id === el.dataset.id);
      if (!c) { closeSheet(); return; }
      const n = Core.offsOf(state.doc).filter((o) => o.p === c.id).length;
      openSheet('Take a person off', `<h2>Take ${esc(c.name)} off the chart?</h2><p>${esc(c.name)} and ${n ? `their ${plural(n, 'booking', 'bookings')}, in every year,` : 'their place'} come off the chart. It can’t be undone.</p>
        <button type="button" class="btn danger block" data-act="unperson-yes" data-id="${c.id}">Take them off</button><button type="button" class="btn ghost block" data-act="close">Keep them</button>`);
    },
    async 'unperson-yes'(e, el) { const id = el.dataset.id; hideSheet(); await change({ t: 'unperson', id }); render(); toast('Taken off the chart.'); },
    async unoff(e, el) { const id = el.dataset.id; hideSheet(); await change({ t: 'unoff', id }); render(); toast('Cancelled.'); },
    csv() { download(); },
    close() { pending = null; closeSheet(); },
    'copy-link'() { copy(linkUrl(), 'Link copied.'); },
    'send-link'() { navigator.share({ title: state.doc.title, text: `${state.doc.title} - book your time off here`, url: linkUrl() }).catch(() => {}); },
    share() { startShare(); },
    unshare() {
      openSheet('Switch the link off', `<h2>Switch the link off?</h2><p>The link stops working for everyone and the copy on our server is deleted. This phone keeps the chart.</p>
        <button type="button" class="btn danger block" data-act="unshare-yes">Switch it off</button><button type="button" class="btn ghost block" data-act="close">Keep the link</button>`);
    },
    'unshare-yes'() { stopShare(); },
    'take-link'() { const l = pending; pending = null; hideSheet(); if (l) takeLink(l); },
    demo() { closeSheet(); enterDemo(); window.scrollTo(0, 0); },
    'leave-demo'() { leaveDemo(); window.scrollTo(0, 0); },
    wipe() {
      openSheet('Start again', `<h2>Start again?</h2><p>The chart comes off this phone. It can’t be undone.</p>
        <button type="button" class="btn danger block" data-act="wipe-yes">Start again</button><button type="button" class="btn ghost block" data-act="close">Keep it</button>`);
    },
    'wipe-yes'() { ls.del(LIST_KEY); state.doc = blank(); state.made = false; state.tab = 'chart'; closeSheet(); toast('Cleared.'); },
  };
  document.addEventListener('click', (e) => {
    const el = e.target.closest('[data-act]');
    if (!el) return;
    const fn = acts[el.dataset.act];
    if (fn) fn(e, el);
  });
  const forms = { person: submitPerson, off: submitOff, details: submitDetails };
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
  // A chart on a link is re-read every 20 seconds while the page is showing;
  // once a minute the page redraws anyway, so midnight moves "off today" on.
  setInterval(() => { if (state.share && !state.demo && document.visibilityState === 'visible' && !sheetOpen() && state.tab !== 'more') refresh(true); }, 20000);
  setInterval(() => { if (document.visibilityState === 'visible' && !sheetOpen() && state.tab !== 'more') render(); }, 60000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') refresh(true); });
}());
