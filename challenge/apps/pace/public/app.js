// Pace's page. The rules are in pace-core.js; this file draws what
// they say and sends taps. A year lives on this phone (localStorage)
// until it is put on a link; a year on a link is read from and written
// to the server, and this phone keeps a copy. See ../CLAUDE.md.
//
// Every URL is relative to BASE, so the app works under any mount. No
// inline script, no on*= handler and no style attribute: clicks come
// through one listener on `data-act`, forms through one on `submit`.
(function () {
  'use strict';
  const Core = window.PaceCore;
  const Demo = window.PaceDemo;
  const BASE = location.pathname.replace(/[^/]*$/, '');
  const LIST_KEY = 'pace-list-v1';
  const SHARE_KEY = 'pace-share-v1';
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
  const two = (n) => String(n).padStart(2, '0');
  /** Today, by this phone's own calendar. */
  function today() { const d = new Date(); return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`; }
  const blank = () => ({ id: '', title: 'My business', what: 'Sales', cur: '$', year: new Date().getFullYear(), goal: 0, v: 0, last: {}, act: {} });
  function readLocal() {
    const d = ls.get(LIST_KEY);
    if (!d || typeof d !== 'object') return blank();
    const v = Core.view({ ...d, v: Number(d.v) || 0 });
    if (!v.year) v.year = new Date().getFullYear();
    return { ...v, v: Number(v.t) || 0 };
  }
  const state = {
    doc: readLocal(),
    made: Boolean(ls.get(LIST_KEY)),
    share: (() => { const s = ls.get(SHARE_KEY); return s && Core.isListId(s.id) && Core.isKey(s.key) ? s : null; })(),
    demo: false,
    tab: 'year',
    busy: false,
  };
  let mine = null; // this phone's own year, set aside while the example is open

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
  /** Where the year stands. The example has a "today" of its own, so it
   *  looks the same whenever it is opened. */
  const planNow = () => Core.plan(state.doc, state.demo ? Demo.today(state.doc) : today());
  const money = (n) => Core.show(n, state.doc.cur);


  /* ---------------------------------------------------------------- *
   * The server (only for a shared list)
   * ---------------------------------------------------------------- */
  async function api(method, url, body) {
    const headers = {};
    if (state.share) headers['X-Pace-Link'] = state.share.key;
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
   *  shows at once, then - for numbers on a link - on the server, whose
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
        if (state.share !== sh) return true; // the answer is for a year this page no longer shows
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
    if (state.demo) return '<p class="ribbon">This is an example - a made-up bookshop, eight months into its year. Tap anything; nothing is saved. <button type="button" class="link-btn" data-act="leave-demo">Back to your own</button></p>';
    if (state.share) return '<p class="ribbon">On a link: everyone with the link sees and changes the same numbers.</p>';
    return '';
  }

  function landing() {
    return `<section class="hero">
      <h1>This year’s number, month by month.</h1>
      <p class="lede">Type in what each month of last year brought. Pace shows you the shape of your year, shares this year’s target out the same way - a big December gets a big December - and tells you, month by month, whether you’re on pace.</p>
      <div class="btn-row">
        <button type="button" class="btn" data-act="setup">Start with last year</button>
        <button type="button" class="btn ghost" data-act="demo">See an example</button>
      </div>
    </section>
    <section class="section">
      <h2>How it works</h2>
      <ol class="steps">
        <li><span class="n">1</span><div><h3>Last year, in twelve numbers</h3><p class="muted mb0">Type them, or paste a column from your spreadsheet. You get the year in review: the total, the best month, the quiet ones.</p></div></li>
        <li><span class="n">2</span><div><h3>Set this year’s target</h3><p class="muted mb0">“Last year plus 10%”, or any number. Each month gets its fair share of it.</p></div></li>
        <li><span class="n">3</span><div><h3>Add each month as it closes</h3><p class="muted mb0">“Behind plan by $2,900. $138,200 to go over four months.” One number a month.</p></div></li>
      </ol>
    </section>
    <section class="section">
      <p class="muted small">Free, no sign-in, no AI. It is arithmetic on the numbers you type: a target and a pace, not a forecast and not your accounts. Everything stays on this phone unless you put it on a link.</p>
    </section>`;
  }

  const listWords = (a) => (a.length < 2 ? a.join('') : `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}`);
  /** One month of this year: its share of the target, and what came in. */
  function monthRow(r, p) {
    const sub = [p.goal ? `Plan ${money(r.plan)}` : '', r.last !== null ? `${p.lastYear}: ${money(r.last)}` : ''].filter(Boolean).join(' · ') || 'Nothing to compare with yet';
    let right;
    if (r.act !== null) {
      const tag = r.diff === null ? '' : r.diff > 0 ? `<span class="bal up">${money(r.diff)} ahead</span>` : r.diff < 0 ? `<span class="bal down">${money(-r.diff)} behind</span>` : '<span class="bal">on plan</span>';
      right = `<span class="amt num">${money(r.act)}${tag}</span>`;
    } else if (r.need !== null && !p.reached) right = `<span class="amt num quiet">${money(r.need)}<span class="bal">${r.due ? 'not in yet' : 'needed'}</span></span>`;
    else right = `<span class="amt quiet"><span class="bal">${r.due ? 'not in yet' : 'add'}</span></span>`;
    return `<li><button type="button" class="rowbtn rd" data-act="month" data-of="act" data-m="${r.m}"><span class="grow"><span class="t">${r.name}</span><span class="s">${sub}</span></span>${right}</button></li>`;
  }
  function yearPage(p) {
    const notes = [];
    let what; let k; let bar = '';
    if (!p.goal) {
      k = p.n ? `${esc(p.what)} so far in ${p.year}` : `${p.year}`;
      what = p.n ? money(p.ytd) : 'No target yet';
      if (p.n && p.vsLast !== null) notes.push(`${Core.pct(p.vsLast)} on the same ${p.n === 1 ? 'month' : 'months'} of ${p.lastYear}.`);
      if (p.pace !== null) notes.push(`At this pace the year ends at about ${money(p.pace)}.`);
      notes.push('Set a target and every month gets its share of it.');
    } else {
      k = `${esc(p.what)} target for ${p.year}`;
      what = money(p.goal);
      const done = Math.min(100, Math.floor((p.ytd * 100) / p.goal));
      bar = `<progress class="bar" max="100" value="${done}" aria-label="${done}% of the target is in"></progress>`;
      if (p.n) notes.push(`${money(p.ytd)} in from ${plural(p.n, 'month', 'months')}: ${done}% of the target.`);
      if (p.state === 'reached') notes.push(p.ytd > p.goal ? `Target reached, with ${money(p.ytd - p.goal)} to spare.` : 'Target reached.');
      else if (p.state === 'missed') notes.push(`The year closed ${money(p.goal - p.ytd)} short of the target.`);
      else if (p.state === 'ahead') notes.push(`Ahead of plan by ${money(p.diff)}.`);
      else if (p.state === 'behind') notes.push(`Behind plan by ${money(-p.diff)}.`);
      else if (p.state === 'on') notes.push('Exactly on plan.');
      else notes.push(p.growth !== null ? `${Core.pct(p.growth)} on ${p.lastYear}. Add January when it closes.` : 'Add the first month when it closes.');
      if (p.n && p.vsLast !== null) notes.push(`${Core.pct(p.vsLast)} on the same ${p.n === 1 ? 'month' : 'months'} of ${p.lastYear}.`);
      if (p.pace !== null && !p.reached) notes.push(`At this pace the year ends at about ${money(p.pace)}.`);
      if (p.left > 0 && p.toGo > 0 && p.n) notes.push(`${money(p.left)} to go over ${plural(p.toGo, 'month', 'months')}.`);
    }
    if (p.due.length) notes.push(`${listWords(p.due)} ${p.due.length === 1 ? 'is' : 'are'} not in yet.`);
    if (!p.shaped) notes.push(`Every month counts the same until all twelve months of ${p.lastYear} are in.`);
    const tone = p.state === 'behind' || p.state === 'missed' ? ' low' : p.state === 'ahead' || p.state === 'reached' ? ' ok' : '';
    const stand = `<div class="card stand${tone}"><p class="k">${k}</p><p class="what num">${what}</p>${bar}<ul class="fixes">${notes.map((line) => `<li>${line}</li>`).join('')}</ul></div>`;
    const next = p.next >= 0 ? p.rows[p.next] : null;
    return `${ribbon()}<div class="g-head"><h1>${esc(state.doc.title)}</h1><p class="sub">${esc(p.what)} · ${p.year}</p></div>
      ${stand}
      <div class="addbar">${next ? `<button type="button" class="btn" data-act="month" data-of="act" data-m="${next.m}">Add ${next.name}</button>` : ''}<button type="button" class="btn ghost" data-act="goal">${p.goal ? 'Change the target' : 'Set a target'}</button></div>
      <section class="section"><div class="section-title"><h2>Month by month</h2><span class="tag">${p.n} of 12 in</span></div><ul class="list">${p.rows.map((r) => monthRow(r, p)).join('')}</ul></section>
      <p class="muted small mt24">“Plan” is each month’s share of the target, by the shape of ${p.shaped ? `${p.lastYear}` : 'an even year'}. “At this pace” scales up the months that are in by the same shape. It is a sum, not a forecast.</p>`;
  }

  function lastRow(r, p) {
    const right = r.last === null ? '<span class="amt quiet"><span class="bal">add</span></span>'
      : `<span class="amt num">${money(r.last)}${p.shaped ? `<span class="bal">${(r.share / 10).toFixed(1)}% of the year</span>` : ''}</span>`;
    return `<li><button type="button" class="rowbtn rd" data-act="month" data-of="last" data-m="${r.m}"><span class="grow"><span class="t">${r.name}</span>${r.last === null ? '' : `<progress class="bar thin" max="100" value="${r.bar}" aria-hidden="true"></progress>`}</span>${right}</button></li>`;
  }
  function lastPage(p) {
    const notes = [];
    if (p.lastN && p.lastN < 12) notes.push(`${plural(12 - p.lastN, 'month', 'months')} still to add. Until all twelve are in, every month of ${p.year} counts the same.`);
    if (p.shaped) {
      notes.push(`Best month: ${Core.NAMES[p.best]}, ${money(p.rows[p.best].last)} (${(p.rows[p.best].share / 10).toFixed(1)}% of the year).`);
      notes.push(`Quietest: ${Core.NAMES[p.worst]}, ${money(p.rows[p.worst].last)}.`);
      notes.push(`The best three months brought ${p.top3Pct}% of the year.`);
      notes.push(`First half ${money(p.h1)}, second half ${money(p.h2)}.`);
    }
    const stand = p.lastN
      ? `<div class="card stand"><p class="k">${esc(p.what)} in ${p.lastYear}</p><p class="what num">${money(p.lastTotal)}</p><ul class="fixes">${notes.map((line) => `<li>${line}</li>`).join('')}</ul></div>`
      : `<div class="card stand"><p class="k">${p.lastYear}</p><p class="what">Twelve numbers</p><p class="how">What did each month of ${p.lastYear} bring? Tap a month to type it, or paste all twelve from a spreadsheet. Nothing to hand? Skip this: every month then gets an equal share.</p></div>`;
    return `${ribbon()}<div class="g-head"><h1>${p.lastYear} in review</h1><p class="sub">${esc(state.doc.title)} · ${esc(p.what)}</p></div>
      ${stand}
      <div class="addbar"><button type="button" class="btn${p.lastN === 12 ? ' ghost' : ''}" data-act="paste">Paste twelve months</button>${p.lastN ? `<button type="button" class="btn${p.lastN === 12 && !p.goal ? '' : ' ghost'}" data-act="goal">${p.goal ? 'Change the target' : `Set the ${p.year} target`}</button>` : ''}</div>
      <section class="section"><div class="section-title"><h2>Month by month</h2><span class="tag">${p.lastN} of 12 in</span></div><ul class="list">${p.rows.map((r) => lastRow(r, p)).join('')}</ul></section>`;
  }

  function morePage(p) {
    const share = state.demo ? '<p class="muted">The example can’t be put on a link.</p>'
      : state.share
        ? `<p class="muted">Send this to your business partner or bookkeeper. Anyone with it can see the numbers and change them - so it is for people you would show your sales to, not a group chat.</p>
           <code class="linkbox" id="linkbox">${esc(linkUrl())}</code>
           <div class="btn-row"><button type="button" class="btn" data-act="copy-link">Copy the link</button>${navigator.share ? '<button type="button" class="btn ghost" data-act="send-link">Send it</button>' : ''}<button type="button" class="btn danger" data-act="unshare">Switch the link off</button></div>`
        : `<p class="muted">Right now the numbers are only on this phone. Put them on a link and a partner or a bookkeeper sees the same year from their own phone, and can add a month. No account.</p>
           <div class="btn-row"><button type="button" class="btn" data-act="share"${state.busy ? ' disabled' : ''}>Put it on a link</button></div>`;
    const signs = Core.CURS.map((c) => `<option value="${c}"${state.doc.cur === c ? ' selected' : ''}>${c || 'No sign'}</option>`).join('');
    return `${ribbon()}<div class="g-head"><h1>More</h1></div>
      <section class="section first"><h2>Share it</h2>${share}</section>
      <section class="section"><h2>Name, what you count, sign and year</h2>
        <form data-form="details">
          <label class="field mt16"><span>Whose numbers are these?</span><input class="input" name="title" maxlength="${Core.LIMITS.title}" value="${esc(state.doc.title)}" autocomplete="off"></label>
          <label class="field"><span>What are you counting?</span><input class="input" name="what" maxlength="${Core.LIMITS.what}" value="${esc(state.doc.what)}" autocomplete="off" placeholder="Sales"></label>
          <div class="two">
            <label class="field"><span>Money sign</span><select class="input" name="cur">${signs}</select></label>
            <label class="field"><span>This year is</span><input class="input" name="year" inputmode="numeric" maxlength="4" value="${p.year}" autocomplete="off"></label>
          </div>
          <p class="err" id="detailsErr" hidden></p>
          <button type="submit" class="btn ghost">Save</button>
        </form>
      </section>
      <section class="section"><h2>The spreadsheet</h2><p class="muted">Both years, the plan and what is still needed, a row a month.</p>
        <div class="btn-row"><button type="button" class="btn ghost" data-act="csv"${p.lastN || p.n ? '' : ' disabled'}>Download the spreadsheet</button></div></section>
      <section class="section"><h2>When the year turns</h2><p class="muted">Once ${p.year} is over: its months become “last year”, the target is cleared and you set one for ${p.year + 1}.</p>
        <div class="btn-row"><button type="button" class="btn ghost" data-act="roll"${p.n ? '' : ' disabled'}>Start ${p.year + 1}</button></div></section>
      ${state.demo ? '' : `<section class="section"><h2>See an example</h2><p class="muted">A made-up bookshop with a big December, eight months into its year and a little behind.</p><button type="button" class="btn ghost" data-act="demo">Open the example</button></section>
      <section class="section"><h2>Start again</h2><p class="muted">${state.share ? 'Switch the link off first; then you can clear this phone.' : 'Takes every number off this phone. It can’t be undone.'}</p>${state.share ? '' : '<button type="button" class="btn danger" data-act="wipe">Start again</button>'}</section>`}
      <section class="section"><h2>What this keeps</h2>
        <p class="muted">A name, what you are counting, a money sign, the year, the target and up to twelve numbers for each of two years. Until you put it on a link, all of it stays on this phone. Numbers on a link are kept on our server so every phone can open them, and deleted 500 days after they were last changed - or at once when you switch the link off. No email, no account, no AI, and nothing about who opened it.</p>
        <p class="muted">Pace does arithmetic on what you type. It does not read your till or your bank, it is not your accounts, and “at this pace” is a sum from last year’s shape, not a promise about this one.</p>
      </section>`;
  }

  function render() {
    const any = state.made || state.demo || Boolean(state.share);
    if (!any) state.tab = 'year';
    $('tabbar').hidden = !any;
    $('topnav').hidden = !any;
    for (const b of document.querySelectorAll('.tabbar [data-act="tab"], .topnav [data-act="tab"]')) {
      if (b.dataset.tab === state.tab) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
    }
    if (!any) { main.innerHTML = landing(); return; }
    const p = planNow();
    main.innerHTML = state.tab === 'last' ? lastPage(p) : state.tab === 'more' ? morePage(p) : yearPage(p);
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
  function monthSheet(of, m) {
    if (!Core.isMonth(m)) return;
    const p = planNow();
    const r = p.rows[Core.MONTHS.indexOf(m)];
    const isLast = of === 'last';
    const had = isLast ? r.last : r.act;
    const yr = isLast ? p.lastYear : p.year;
    const hint = isLast ? `What did ${r.name} ${yr} bring?` : [p.goal ? `Its share of the target is <span class="num">${money(r.plan)}</span>.` : '', r.last !== null ? `${r.name} ${p.lastYear} brought <span class="num">${money(r.last)}</span>.` : ''].filter(Boolean).join(' ') || `What did ${r.name} bring?`;
    openSheet(`${r.name} ${yr}`, `<h2>${r.name} ${yr}</h2>
      <p class="muted">${hint}</p>
      <form data-form="month" data-of="${isLast ? 'last' : 'act'}" data-m="${m}">
        <label class="field"><span>${esc(p.what)} for the month</span><input class="input" name="amt" inputmode="decimal" maxlength="14" autocomplete="off" placeholder="0" value="${had === null ? '' : Core.show(had)}"></label>
        <p class="err" id="monthErr" hidden></p>
        <button type="submit" class="btn block">Save</button>
        ${had === null ? '' : `<button type="button" class="btn ghost block" data-act="unmonth" data-of="${isLast ? 'last' : 'act'}" data-m="${m}">Take ${r.name} out</button>`}
      </form>`);
    const first = sheet.querySelector('input[name="amt"]');
    if (first) { first.focus(); first.select(); }
  }
  async function submitMonth(form) {
    const amt = Core.parseAmt(form.elements.amt.value);
    if (amt === null) { showErr('monthErr', 'A whole amount, like 18200 or 18,200. Use 0 for a month with nothing.'); return; }
    const action = { t: 'month', of: form.dataset.of, m: form.dataset.m, amt };
    try { Core.act(state.doc, action, ctx()); } catch (e) { showErr('monthErr', e.message); return; }
    hideSheet();
    await change(action);
    render();
    const p = planNow();
    const r = p.rows[Core.MONTHS.indexOf(action.m)];
    toast(action.of === 'act' && r.diff ? `${r.name}: ${money(Math.abs(r.diff))} ${r.diff > 0 ? 'ahead of' : 'behind'} its share.` : action.of === 'last' && p.lastN === 12 ? 'All twelve are in.' : 'Saved.');
  }
  function goalSheet() {
    const p = planNow();
    const chips = p.shaped ? `<p class="muted">${p.lastYear} brought <span class="num">${money(p.lastTotal)}</span>. The same again, or more?</p>
      <div class="chips">${[0, 5, 10, 15, 20].map((n) => `<button type="button" class="chipbtn" data-act="pct" data-p="${n}">${n ? `+${n}%` : 'The same'}</button>`).join('')}</div>` : `<p class="muted">What should ${p.year} bring in all?</p>`;
    openSheet('The target', `<h2>The ${p.year} target</h2>
      ${chips}
      <form data-form="goal">
        <label class="field"><span>${esc(p.what)} for the whole year</span><input class="input" name="amt" inputmode="decimal" maxlength="16" autocomplete="off" placeholder="0" value="${p.goal ? Core.show(p.goal) : ''}"></label>
        <p class="err" id="goalErr" hidden></p>
        <button type="submit" class="btn block">Set the target</button>
        ${p.goal ? '<button type="button" class="btn ghost block" data-act="ungoal">No target</button>' : ''}
      </form>`);
    const first = sheet.querySelector('input[name="amt"]');
    if (first && !p.shaped) first.focus();
  }
  /** A year's target may be bigger than any one month: read it in two parts. */
  function parseGoal(v) {
    const s = Core.tidy(v).replace(/^[$£€]\s?/, '').replace(/\.\d{1,2}$/, '');
    if (!/^(\d{1,3}(?:[, ]\d{3})+|\d{1,10})$/.test(s)) return null;
    const n = Number(s.replace(/[, ]/g, ''));
    return Core.isGoal(n) && n > 0 ? n : null;
  }
  async function submitGoal(form) {
    const amt = parseGoal(form.elements.amt.value);
    if (amt === null) { showErr('goalErr', 'A whole amount for the year, like 320000 or 320,000.'); return; }
    const action = { t: 'goal', amt };
    try { Core.act(state.doc, action, ctx()); } catch (e) { showErr('goalErr', e.message); return; }
    hideSheet();
    state.tab = 'year';
    await change(action);
    render(); window.scrollTo(0, 0);
    toast('Every month has its share.');
  }
  function pasteSheet() {
    const p = planNow();
    openSheet('Paste twelve months', `<h2>Paste ${p.lastYear}</h2>
      <p class="muted">Twelve amounts, January first: one a line, or a row copied from a spreadsheet. They replace what is there.</p>
      <form data-form="paste">
        <label class="field"><span>January to December</span><textarea class="input area" name="rows" rows="6" autocomplete="off" spellcheck="false"></textarea></label>
        <p class="err" id="pasteErr" hidden></p>
        <button type="submit" class="btn block">Fill in ${p.lastYear}</button>
      </form>`);
    const first = sheet.querySelector('textarea');
    if (first) first.focus();
  }
  async function submitPaste(form) {
    const parts = String(form.elements.rows.value || '').split(/[\n\r\t;]+/).map((s) => s.trim()).filter(Boolean);
    if (parts.length !== 12) { showErr('pasteErr', `That is ${plural(parts.length, 'amount', 'amounts')}. It takes twelve, January to December.`); return; }
    const amts = parts.map((s) => Core.parseAmt(s));
    const bad = amts.findIndex((n) => n === null);
    if (bad >= 0) { showErr('pasteErr', `${Core.NAMES[bad]} could not be read. Whole amounts, like 18200 or 18,200.`); return; }
    const action = { t: 'lastall', amts };
    try { Core.act(state.doc, action, ctx()); } catch (e) { showErr('pasteErr', e.message); return; }
    hideSheet();
    await change(action);
    render(); window.scrollTo(0, 0);
    toast('All twelve are in.');
  }
  async function submitDetails(form) {
    const y = String(form.elements.year.value || '').trim();
    if (!/^\d{4}$/.test(y)) { showErr('detailsErr', 'The year, as four digits.'); return; }
    const action = { t: 'details', title: form.elements.title.value, what: form.elements.what.value, cur: form.elements.cur.value, year: Number(y) };
    try { Core.act(state.doc, action, ctx()); } catch (e) { showErr('detailsErr', e.message); return; }
    await change(action);
    render();
    toast('Saved.');
  }
  /** The spreadsheet, made on this phone and handed to the browser to save. */
  function download() {
    const text = Core.csv(state.doc, state.demo ? Demo.today(state.doc) : today());
    const a = document.createElement('a');
    const url = URL.createObjectURL(new Blob([text], { type: 'text/csv' }));
    a.href = url;
    a.download = `pace-${state.doc.year}.csv`;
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
    if (state.share || (state.made && (Object.keys(state.doc.last).length || Object.keys(state.doc.act).length))) {
      pending = link;
      openSheet('Open these numbers', `<h2>Open these numbers?</h2>
        <p>This phone already has numbers of its own. Opening these replaces them here.</p>
        <button type="button" class="btn block" data-act="take-link">Open these</button>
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
      state.tab = 'year';
      toast('Opened.');
    } catch (e) {
      state.share = was;
      toast(e.code === 'gone' ? 'That link doesn’t open anything any more.' : e.message);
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
    state.tab = 'year';
    render();
    main.focus();
  }
  function leaveDemo() {
    if (!state.demo) return;
    state.demo = false;
    state.doc = mine ? mine.doc : readLocal();
    state.share = mine ? mine.share : null;
    mine = null;
    state.tab = 'year';
    if (location.hash === '#try') history.replaceState(null, '', location.pathname + location.search);
    render();
  }

  /* ---------------------------------------------------------------- *
   * Taps
   * ---------------------------------------------------------------- */
  const acts = {
    home(e) { e.preventDefault(); closeSheet(); state.tab = 'year'; render(); window.scrollTo(0, 0); },
    tab(e, el) { state.tab = el.dataset.tab; render(); window.scrollTo(0, 0); main.focus({ preventScroll: true }); },
    setup() { save(); state.tab = 'last'; render(); window.scrollTo(0, 0); main.focus({ preventScroll: true }); },
    month(e, el) { monthSheet(el.dataset.of, el.dataset.m); },
    async unmonth(e, el) {
      const action = { t: 'month', of: el.dataset.of, m: el.dataset.m, amt: null };
      hideSheet();
      await change(action); render(); toast('Taken out.');
    },
    goal() { goalSheet(); },
    pct(e, el) {
      const p = planNow();
      const g = Core.goalFrom(p.lastTotal, Number(el.dataset.p));
      const input = sheet.querySelector('input[name="amt"]');
      if (g && input) { input.value = Core.show(g); input.focus(); }
    },
    async ungoal() { hideSheet(); await change({ t: 'goal', amt: 0 }); render(); toast('No target now.'); },
    paste() { pasteSheet(); },
    csv() { download(); },
    roll() {
      const p = planNow();
      openSheet(`Start ${p.year + 1}`, `<h2>Start ${p.year + 1}?</h2>
        <p>The ${plural(p.n, 'month', 'months')} of ${p.year} become “last year”${state.share ? ' for everyone on the link' : ''}, replacing ${p.lastYear}. The target is cleared. It can’t be undone - download the spreadsheet first.</p>
        ${p.n < 12 ? `<p class="muted">Only ${p.n} of the twelve months are in. Until all twelve are, every month of ${p.year + 1} will count the same.</p>` : ''}
        <button type="button" class="btn block" data-act="roll-yes">Start ${p.year + 1}</button>
        <button type="button" class="btn ghost block" data-act="close">Not yet</button>`);
    },
    async 'roll-yes'() {
      const action = { t: 'roll', from: state.doc.year };
      try { Core.act(state.doc, action, ctx()); } catch (err) { toast(err.message); return; }
      hideSheet();
      state.tab = 'last';
      await change(action);
      render(); window.scrollTo(0, 0);
      toast(`${state.doc.year} it is. Set its target when you are ready.`);
    },
    close() { pending = null; closeSheet(); },
    'copy-link'() { copy(linkUrl(), 'Link copied.'); },
    'send-link'() { navigator.share({ title: state.doc.title, text: `${state.doc.title} - ${state.doc.what} ${state.doc.year}`, url: linkUrl() }).catch(() => {}); },
    share() { startShare(); },
    unshare() {
      openSheet('Switch the link off', `<h2>Switch the link off?</h2><p>The link stops working for everyone and the copy on our server is deleted. This phone keeps the numbers.</p>
        <button type="button" class="btn danger block" data-act="unshare-yes">Switch it off</button><button type="button" class="btn ghost block" data-act="close">Keep the link</button>`);
    },
    'unshare-yes'() { stopShare(); },
    'take-link'() { const l = pending; pending = null; hideSheet(); if (l) takeLink(l); },
    demo() { closeSheet(); enterDemo(); window.scrollTo(0, 0); },
    'leave-demo'() { leaveDemo(); window.scrollTo(0, 0); },
    wipe() {
      openSheet('Start again', `<h2>Start again?</h2><p>Every number comes off this phone. It can’t be undone.</p>
        <button type="button" class="btn danger block" data-act="wipe-yes">Start again</button><button type="button" class="btn ghost block" data-act="close">Keep them</button>`);
    },
    'wipe-yes'() { ls.del(LIST_KEY); state.doc = blank(); state.made = false; state.tab = 'year'; closeSheet(); toast('Cleared.'); },
  };

  document.addEventListener('click', (e) => {
    const el = e.target.closest('[data-act]');
    if (!el) return;
    const fn = acts[el.dataset.act];
    if (fn) fn(e, el);
  });
  const forms = { month: submitMonth, goal: submitGoal, paste: submitPaste, details: submitDetails };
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
  // Numbers on a link are re-read every 20 seconds while the page is showing.
  setInterval(() => { if (state.share && !state.demo && document.visibilityState === 'visible' && !sheetOpen() && state.tab !== 'more') refresh(true); }, 20000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') refresh(true); });
}());
