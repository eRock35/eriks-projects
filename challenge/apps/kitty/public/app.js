// Kitty's page. The rules are in kitty-core.js; this file draws what
// they say and sends taps. A book lives on this phone (localStorage)
// until it is put on a link; a book on a link is read from and written
// to the server, and this phone keeps a copy. See ../CLAUDE.md.
//
// Every URL is relative to BASE, so the app works under any mount. No
// inline script, no on*= handler and no style attribute: clicks come
// through one listener on `data-act`, forms through one on `submit`.
(function () {
  'use strict';
  const Core = window.KittyCore;
  const Demo = window.KittyDemo;
  const BASE = location.pathname.replace(/[^/]*$/, '');
  const LIST_KEY = 'kitty-list-v1';
  const SHARE_KEY = 'kitty-share-v1';
  const ME_KEY = 'kitty-me-v1';   // the name or initials this phone last typed, to save typing them again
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
  const blank = () => ({ id: '', title: 'Petty cash', cur: '$', low: 0, v: 0, ents: {} });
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
    tab: 'tin',
    busy: false,
  };
  let mine = null; // this phone's own book, set aside while the example is open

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
  const two = (n) => String(n).padStart(2, '0');
  /** A time as the office's own date and time: two cells of the sheet. */
  function stamp(at) {
    const d = new Date(at);
    return [`${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`, `${two(d.getHours())}:${two(d.getMinutes())}`];
  }
  const dayWords = (at) => new Date(at).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' });
  const clock = (at) => stamp(at)[1];
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  /** "26 Dec", for an entry that was not made today. */
  const shortDay = (at) => { const x = new Date(at); return `${x.getDate()} ${MONTHS[x.getMonth()]}`; };
  function ago(at) {
    const mins = Math.max(0, Math.floor((Date.now() - at) / 60000));
    if (mins < 1) return 'just now';
    if (mins < 60) return `${mins} min ago`;
    const hrs = Math.floor(mins / 60);
    if (hrs < 24) return `${hrs} ${hrs === 1 ? 'hour' : 'hours'} ago`;
    const days = Math.floor(hrs / 24);
    return `${days} ${days === 1 ? 'day' : 'days'} ago`;
  }
  const money = (n) => Core.showMoney(n, state.doc.cur);

  /* ---------------------------------------------------------------- *
   * The server (only for a shared list)
   * ---------------------------------------------------------------- */
  async function api(method, url, body) {
    const headers = {};
    if (state.share) headers['X-Kitty-Link'] = state.share.key;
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
   *  shows at once, then - for a book on a link - on the server, whose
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
        if (state.share !== sh) return true; // the answer is for a book this page no longer shows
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
    if (state.demo) return '<p class="ribbon">This is an example - a made-up studio’s tin. Tap anything; nothing is saved. <button type="button" class="link-btn" data-act="leave-demo">Back to your own book</button></p>';
    if (state.share) return '<p class="ribbon">On a link: everyone with the link writes in the same book.</p>';
    return '';
  }

  function landing() {
    return `<section class="hero">
      <h1>The petty cash tin, off the notebook.</h1>
      <p class="lede">Write down what goes in and what comes out, in a few seconds, on any phone. Kitty always knows what should be in the tin - so when you count it, you know at once whether it’s all there.</p>
      <div class="btn-row">
        <button type="button" class="btn" data-act="setup">Start a book</button>
        <button type="button" class="btn ghost" data-act="demo">See an example</button>
      </div>
    </section>
    <section class="section">
      <h2>How it works</h2>
      <ol class="steps">
        <li><span class="n">1</span><div><h3>Put the float in</h3><p class="muted mb0">“$100.00 in.” That is the book’s first line.</p></div></li>
        <li><span class="n">2</span><div><h3>Write down every time money comes out</h3><p class="muted mb0">How much, what for, and who. The time is filled in for you.</p></div></li>
        <li><span class="n">3</span><div><h3>Count the tin</h3><p class="muted mb0">Type what’s really in it. “To the cent” - or “$2.50 short”, on the record, and the book carries on from what you counted.</p></div></li>
      </ol>
    </section>
    <section class="section">
      <p class="muted small">Free, no sign-in, no AI. It is a cash book, not accounts software: it keeps what you type, and the spreadsheet it makes is for your bookkeeper. The book stays on this phone unless you put it on a link.</p>
    </section>`;
  }

  const kindWord = { in: 'In', out: 'Out', count: 'Counted' };
  /** One line of the book. */
  function entRow(r, withUndo, withDay) {
    const amt = r.k === 'in' ? `+${money(r.amt)}` : r.k === 'out' ? `-${money(r.amt)}` : money(r.amt);
    const title = r.k === 'count' ? `Counted: ${Core.sayDiff(r.diff, state.doc.cur)}` : esc(r.what || 'Money in');
    const tag = r.k === 'count' && r.diff ? ` <span class="chip ${r.diff < 0 ? 's-broken' : 's-wait'}">${r.diff < 0 ? 'Short' : 'Over'}</span>` : '';
    return `<li class="rd"><span class="when num">${esc(withDay && stamp(r.at)[0] !== stamp(Date.now())[0] ? shortDay(r.at) : clock(r.at))}</span><div class="grow"><div class="t">${title}${tag}</div><div class="s">${kindWord[r.k]} · ${esc(r.by)}${r.k === 'count' && r.what ? ` · ${esc(r.what)}` : ''}</div></div><span class="amt num${r.k === 'in' ? ' in' : ''}">${amt}<span class="bal">${money(r.bal)} in tin</span></span>${withUndo && r.undo ? `<button type="button" class="btn small ghost" data-act="unent" data-id="${r.id}">Undo<span class="vh"> the newest entry</span></button>` : ''}</li>`;
  }
  function bookHtml(rows) {
    const days = [];
    for (const r of rows) {
      const key = stamp(r.at)[0];
      if (!days.length || days[days.length - 1].key !== key) days.push({ key, at: r.at, rows: [] });
      days[days.length - 1].rows.push(r);
    }
    return days.map((d) => `<section class="day"><h3>${esc(dayWords(d.at))}</h3><ul class="list">${d.rows.map((r) => entRow(r, true)).join('')}</ul></section>`).join('');
  }
  function tinPage(p) {
    const notes = [];
    if (p.isLow) notes.push(`Under your low mark of ${money(p.low)}. Time to top it up.`);
    if (p.last) notes.push(`Last counted ${esc(ago(p.last.at))} by ${esc(p.last.by)}: ${Core.sayDiff(p.last.diff, state.doc.cur)}.`);
    else if (p.count) notes.push('Never counted yet. Count the tin to check the book against it.');
    if (p.last && p.since.n) notes.push(`Since then: ${[p.since.outs ? `${plural(p.since.outs, 'time', 'times')} out (${money(p.since.outAmt)})` : '', p.since.ins ? `${plural(p.since.ins, 'time', 'times')} in (${money(p.since.inAmt)})` : ''].filter(Boolean).join(', ')}.`);
    if (p.full) notes.push('This book is full. Download it, then start a new one under More.');
    const stand = `<div class="card stand${p.isLow ? ' low' : ''}"><p class="k">Should be in the tin</p><p class="what num">${money(p.bal)}</p>${notes.length ? `<ul class="fixes">${notes.map((line) => `<li>${line}</li>`).join('')}</ul>` : '<p class="how">Start by putting the float in.</p>'}</div>`;
    return `${ribbon()}<div class="g-head"><h1>${esc(state.doc.title)}</h1><p class="sub">Petty cash</p></div>
      ${stand}
      <div class="addbar"><button type="button" class="btn" data-act="ent" data-k="out"${p.full || !p.bal ? ' disabled' : ''}>Money out</button><button type="button" class="btn ghost" data-act="ent" data-k="in"${p.full ? ' disabled' : ''}>Money in</button><button type="button" class="btn ghost" data-act="ent" data-k="count"${p.full ? ' disabled' : ''}>Count the tin</button></div>
      ${p.count ? `<section class="section"><div class="section-title"><h2>Latest</h2><span class="tag">${plural(p.count, 'entry', 'entries')}</span></div><ul class="list">${p.rows.slice(0, 5).map((r) => entRow(r, true, true)).join('')}</ul>${p.count > 5 ? '<p class="quietline"><button type="button" class="link-btn" data-act="tab" data-tab="book">See the whole book</button></p>' : ''}</section>` : ''}`;
  }

  function bookPage(p) {
    const sums = p.count ? `${money(p.totalIn)} in · ${money(p.totalOut)} out${p.short ? ` · ${money(p.short)} found short` : ''}${p.over ? ` · ${money(p.over)} found over` : ''}` : 'Every entry, newest first';
    return `${ribbon()}<div class="g-head"><h1>The book</h1><p class="sub">${sums}</p></div>
      <div class="btn-row mt16"><button type="button" class="btn ghost" data-act="csv"${p.count ? '' : ' disabled'}>Download the spreadsheet</button></div>
      ${p.count ? bookHtml(p.rows) : '<p class="empty">Nothing in the book yet.</p>'}
      ${p.count ? '<p class="muted small mt24">An entry can be undone for 15 minutes, while it is the newest. After that it is part of the book: put a mistake right with a new entry, the way you would in ink.</p>' : ''}`;
  }

  function morePage(p) {
    const share = state.demo ? '<p class="muted">The example can’t be put on a link.</p>'
      : state.share
        ? `<p class="muted">Send this to the people who use the tin. Anyone with it can read the book and write in it - so it is for your own staff, not a group chat.</p>
           <code class="linkbox" id="linkbox">${esc(linkUrl())}</code>
           <div class="btn-row"><button type="button" class="btn" data-act="copy-link">Copy the link</button>${navigator.share ? '<button type="button" class="btn ghost" data-act="send-link">Send it</button>' : ''}<button type="button" class="btn danger" data-act="unshare">Switch the link off</button></div>`
        : `<p class="muted">Right now the book is only on this phone. Put it on a link and everyone who uses the tin writes in the same book from their own phone, with the time filled in by our server. No account.</p>
           <div class="btn-row"><button type="button" class="btn" data-act="share"${state.busy ? ' disabled' : ''}>Put it on a link</button></div>`;
    const signs = Core.CURS.map((c) => `<option value="${c}"${state.doc.cur === c ? ' selected' : ''}>${c || 'No sign'}</option>`).join('');
    return `${ribbon()}<div class="g-head"><h1>More</h1></div>
      <section class="section first"><h2>Share with your staff</h2>${share}</section>
      <section class="section"><h2>Name, sign and low mark</h2>
        <form data-form="details">
          <label class="field mt16"><span>Whose tin is it?</span><input class="input" name="title" maxlength="${Core.LIMITS.title}" value="${esc(state.doc.title)}" autocomplete="off"></label>
          <div class="two">
            <label class="field"><span>Money sign</span><select class="input" name="cur">${signs}</select></label>
            <label class="field"><span>Warn me under (0 for never)</span><input class="input" name="low" inputmode="decimal" maxlength="9" value="${Core.showMoney(p.low)}" autocomplete="off"></label>
          </div>
          <p class="err" id="detailsErr" hidden></p>
          <button type="submit" class="btn ghost">Save</button>
        </form>
      </section>
      <section class="section"><h2>Start a new book</h2><p class="muted">For a new month or year: download the spreadsheet first, then clear the entries. What should be in the tin is brought forward as the new book’s first line.</p>
        <div class="btn-row"><button type="button" class="btn ghost" data-act="csv"${p.count ? '' : ' disabled'}>Download the spreadsheet</button><button type="button" class="btn ghost" data-act="carry"${p.count ? '' : ' disabled'}>Start a new book</button></div></section>
      ${state.demo ? '' : `<section class="section"><h2>See an example</h2><p class="muted">A made-up studio’s tin: a float, a fortnight of small spends, and a count that came up short.</p><button type="button" class="btn ghost" data-act="demo">Open the example</button></section>
      <section class="section"><h2>Start again</h2><p class="muted">${state.share ? 'Switch the link off first; then you can clear this phone.' : 'Takes the book off this phone. It can’t be undone.'}</p>${state.share ? '' : '<button type="button" class="btn danger" data-act="wipe">Start again</button>'}</section>`}
      <section class="section"><h2>What this keeps</h2>
        <p class="muted">The tin’s name, sign and low mark; and for each entry an amount, what it was for, a first name or initials, and the time. Until you put it on a link, all of it stays on this phone. A book on a link is kept on our server so every phone can open it, and deleted 400 days after it was last changed - or at once when you switch the link off. No email, no account, no AI, and nothing about who opened it.</p>
        <p class="muted">Kitty is a cash book. It does not hold receipts, work out tax or post to your accounts, and it cannot tell who typed a name. How long you must keep cash records is for you and your accountant - download the spreadsheet and keep it with your books.</p>
      </section>`;
  }

  function render() {
    const any = state.made || state.demo || Boolean(state.share);
    if (!any) state.tab = 'tin';
    $('tabbar').hidden = !any;
    $('topnav').hidden = !any;
    for (const b of document.querySelectorAll('.tabbar [data-act="tab"], .topnav [data-act="tab"]')) {
      if (b.dataset.tab === state.tab) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
    }
    if (!any) { main.innerHTML = landing(); return; }
    const p = Core.plan(state.doc, Date.now());
    main.innerHTML = state.tab === 'book' ? bookPage(p) : state.tab === 'more' ? morePage(p) : tinPage(p);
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
  const myName = () => (typeof ls.get(ME_KEY) === 'string' ? ls.get(ME_KEY) : '');
  const SHEETS = {
    out: { label: 'Money out', h: 'Money out', amt: 'How much came out?', what: 'What was it for?', ph: 'Milk and biscuits', go: 'Write it down' },
    in: { label: 'Money in', h: 'Money in', amt: 'How much went in?', what: 'Where from? (optional)', ph: 'Float from the bank', go: 'Write it down' },
    count: { label: 'Count the tin', h: 'Count the tin', amt: 'How much is really in it?', what: 'A note (optional)', ph: '', go: 'Record the count' },
  };
  function entSheet(k) {
    const s = SHEETS[k];
    if (!s) return;
    const p = Core.plan(state.doc, Date.now());
    openSheet(s.label, `<h2>${s.h}</h2>
      <p class="muted">${k === 'count' ? 'Count the notes and coins, then type the total. The book says what should be there once you have.' : `The book says <span class="num">${money(p.bal)}</span> should be in the tin.`}</p>
      <form data-form="ent" data-k="${k}">
        <label class="field"><span>${s.amt}</span><input class="input" name="amt" inputmode="decimal" maxlength="9" autocomplete="off" placeholder="0.00"></label>
        <label class="field"><span>${s.what}</span><input class="input" name="what" maxlength="${Core.LIMITS.what}" autocomplete="off" placeholder="${s.ph}"></label>
        <label class="field"><span>Who are you? (first name or initials)</span><input class="input" name="by" maxlength="${Core.LIMITS.by}" value="${esc(myName())}" autocomplete="off"></label>
        <p class="err" id="entErr" hidden></p>
        <button type="submit" class="btn block">${s.go}</button>
      </form>`);
    const first = sheet.querySelector('input[name="amt"]');
    if (first) first.focus();
  }
  async function submitEnt(form) {
    const k = form.dataset.k;
    const amt = k === 'count' ? Core.parseCount(form.elements.amt.value) : Core.parseMoney(form.elements.amt.value);
    if (amt === null) { showErr('entErr', k === 'count' ? 'How much is in the tin? Like 85 or 85.50 - or 0 if it is empty.' : 'How much? Like 12 or 12.50.'); return; }
    const action = { t: 'ent', id: newId('e'), ent: { k, amt, what: form.elements.what.value, by: form.elements.by.value } };
    try { Core.act(state.doc, action, ctx()); } catch (e) { showErr('entErr', e.message); return; }
    if (!state.demo) ls.set(ME_KEY, Core.tidy(action.ent.by));
    hideSheet();
    await change(action);
    render();
    const p = Core.plan(state.doc, Date.now());
    const mine = p.rows.find((r) => r.id === action.id);
    toast(!mine ? 'Saved.' : k === 'count' ? (mine.diff ? `${Core.sayDiff(mine.diff, state.doc.cur)}. It’s on the record.` : 'To the cent.') : `${money(p.bal)} should be in the tin.`);
  }
  async function submitCarry(form) {
    const action = { t: 'carry', id: newId('e'), by: form.elements.by.value };
    try { Core.act(state.doc, action, ctx()); } catch (e) { showErr('carryErr', e.message); return; }
    if (!state.demo) ls.set(ME_KEY, Core.tidy(action.by));
    hideSheet();
    state.tab = 'tin';
    await change(action);
    render(); window.scrollTo(0, 0);
    toast('A new book. The balance was brought forward.');
  }
  async function submitDetails(form) {
    const low = Core.parseCount(form.elements.low.value === '' ? '0' : form.elements.low.value);
    if (low === null) { showErr('detailsErr', 'A low mark is an amount, like 20 - or 0 for none.'); return; }
    const action = { t: 'details', title: form.elements.title.value, cur: form.elements.cur.value, low };
    try { Core.act(state.doc, action, ctx()); } catch (e) { showErr('detailsErr', e.message); return; }
    await change(action);
    render();
    toast('Saved.');
  }
  /** The spreadsheet, made on this phone and handed to the browser to save. */
  function download() {
    const text = Core.csv(state.doc, Date.now(), stamp);
    const a = document.createElement('a');
    const url = URL.createObjectURL(new Blob([text], { type: 'text/csv' }));
    a.href = url;
    a.download = `petty-cash-${stamp(Date.now())[0]}.csv`;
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
    if (state.share || (state.made && Object.keys(state.doc.ents).length)) {
      pending = link;
      openSheet('Open this book', `<h2>Open this book?</h2>
        <p>This phone already has a book of its own. Opening this one replaces it here.</p>
        <button type="button" class="btn block" data-act="take-link">Open this book</button>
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
      state.tab = 'tin';
      toast('Book opened.');
    } catch (e) {
      state.share = was;
      toast(e.code === 'gone' ? 'That link doesn’t open a book any more.' : e.message);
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
    state.tab = 'tin';
    render();
    main.focus();
  }
  function leaveDemo() {
    if (!state.demo) return;
    state.demo = false;
    state.doc = mine ? mine.doc : readLocal();
    state.share = mine ? mine.share : null;
    mine = null;
    state.tab = 'tin';
    if (location.hash === '#try') history.replaceState(null, '', location.pathname + location.search);
    render();
  }

  /* ---------------------------------------------------------------- *
   * Taps
   * ---------------------------------------------------------------- */
  const acts = {
    home(e) { e.preventDefault(); closeSheet(); state.tab = 'tin'; render(); window.scrollTo(0, 0); },
    tab(e, el) { state.tab = el.dataset.tab; render(); window.scrollTo(0, 0); main.focus({ preventScroll: true }); },
    setup() { save(); state.tab = 'tin'; render(); window.scrollTo(0, 0); entSheet('in'); },
    ent(e, el) { entSheet(el.dataset.k); },
    async unent(e, el) {
      const id = el.dataset.id;
      try { Core.act(state.doc, { t: 'unent', id }, ctx()); } catch (err) { toast(err.message); render(); return; }
      await change({ t: 'unent', id }); render(); toast('Undone.');
    },
    csv() { download(); },
    carry() {
      const p = Core.plan(state.doc, Date.now());
      openSheet('Start a new book', `<h2>Start a new book?</h2>
        <p>All ${plural(p.count, 'entry', 'entries')} are cleared${state.share ? ' for everyone on the link' : ''}, and <span class="num">${money(p.bal)}</span> is brought forward as the first line. It can’t be undone - download the spreadsheet first.</p>
        <form data-form="carry">
          <label class="field"><span>Who are you? (first name or initials)</span><input class="input" name="by" maxlength="${Core.LIMITS.by}" value="${esc(myName())}" autocomplete="off"></label>
          <p class="err" id="carryErr" hidden></p>
          <button type="submit" class="btn danger block">Clear it and start a new book</button>
          <button type="button" class="btn ghost block" data-act="close">Keep this one</button>
        </form>`);
    },
    close() { pending = null; closeSheet(); },
    'copy-link'() { copy(linkUrl(), 'Link copied.'); },
    'send-link'() { navigator.share({ title: state.doc.title, text: `${state.doc.title} - the petty cash book`, url: linkUrl() }).catch(() => {}); },
    share() { startShare(); },
    unshare() {
      openSheet('Switch the link off', `<h2>Switch the link off?</h2><p>The link stops working for everyone and the copy on our server is deleted. This phone keeps the book.</p>
        <button type="button" class="btn danger block" data-act="unshare-yes">Switch it off</button><button type="button" class="btn ghost block" data-act="close">Keep the link</button>`);
    },
    'unshare-yes'() { stopShare(); },
    'take-link'() { const l = pending; pending = null; hideSheet(); if (l) takeLink(l); },
    demo() { closeSheet(); enterDemo(); window.scrollTo(0, 0); },
    'leave-demo'() { leaveDemo(); window.scrollTo(0, 0); },
    wipe() {
      openSheet('Start again', `<h2>Start again?</h2><p>The book comes off this phone. It can’t be undone.</p>
        <button type="button" class="btn danger block" data-act="wipe-yes">Start again</button><button type="button" class="btn ghost block" data-act="close">Keep it</button>`);
    },
    'wipe-yes'() { ls.del(LIST_KEY); state.doc = blank(); state.made = false; state.tab = 'tin'; closeSheet(); toast('Cleared.'); },
  };
  document.addEventListener('click', (e) => {
    const el = e.target.closest('[data-act]');
    if (!el) return;
    const fn = acts[el.dataset.act];
    if (fn) fn(e, el);
  });
  const forms = { ent: submitEnt, carry: submitCarry, details: submitDetails };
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
  // A book on a link is re-read every 20 seconds while the page is showing;
  // once a minute the page redraws anyway, so "2 hours ago" moves on and an
  // Undo that has run out goes.
  setInterval(() => { if (state.share && !state.demo && document.visibilityState === 'visible' && !sheetOpen() && state.tab !== 'more') refresh(true); }, 20000);
  setInterval(() => { if (document.visibilityState === 'visible' && !sheetOpen() && state.tab !== 'more') render(); }, 60000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') refresh(true); });
}());
