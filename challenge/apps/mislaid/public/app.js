// Mislaid's page. The rules are in mislaid-core.js; this file draws what
// they say and sends taps. A book lives on this phone (localStorage)
// until it is put on a link; from then it is read from and written to the
// server, and this phone keeps a copy. Opened by the board link (#v=) the
// page only reads: it is sent each thing's kind and when it was found,
// never its description, and stores nothing. See ../CLAUDE.md.
//
// Every URL is relative to BASE, so the app works under any mount. No
// inline script, no on*= handler and no style attribute: clicks come
// through one listener on `data-act`, forms through one on `submit`.
(function () {
  'use strict';
  const Core = window.MislaidCore;
  const Demo = window.MislaidDemo;
  const BASE = location.pathname.replace(/[^/]*$/, '');
  const LIST_KEY = 'mislaid-list-v1';
  const SHARE_KEY = 'mislaid-share-v1';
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
  const blank = () => ({ id: '', title: 'Lost property', keep: Core.LIMITS.keepDefault, claim: '', v: 0, items: {} });
  function readLocal() {
    const d = ls.get(LIST_KEY);
    if (!d || typeof d !== 'object') return blank();
    const v = Core.view({ ...d, v: Number(d.v) || 0 });
    return { ...v, v: Number(v.t) || 0 };
  }
  const state = {
    doc: readLocal(),
    made: Boolean(ls.get(LIST_KEY)),   // this phone has a book of its own
    share: (() => { const s = ls.get(SHARE_KEY); return s && Core.isListId(s.id) && Core.isKey(s.key) ? s : null; })(),
    viewer: null,  // {id, key, g}: opened by the board link; read-only, nothing stored
    demo: false,
    tab: 'held',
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

  /* ---------------------------------------------------------------- *
   * The server (only for a shared list)
   * ---------------------------------------------------------------- */
  async function api(method, url, body, key) {
    const headers = {};
    // The key asked for (the public board reading), else this phone's own.
    if (key) headers['X-Mislaid-Link'] = key;
    else if (state.share) headers['X-Mislaid-Link'] = state.share.key;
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
   * Words for a time
   * ---------------------------------------------------------------- */
  function when(at) {
    const d = new Date(at);
    const h = d.getHours();
    const part = h < 6 ? 'early hours' : h < 12 ? 'morning' : h < 18 ? 'afternoon' : 'evening';
    return `${d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })}, ${part}`;
  }
  const day = (at) => new Date(at).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
  const kindLabel = (id) => (Core.kindOf(id) || { label: 'Something' }).label;
  const labelOf = (list, id) => (list.find((x) => x.id === id) || { label: '' }).label;

  /* ---------------------------------------------------------------- *
   * The pages
   * ---------------------------------------------------------------- */
  function ribbon() {
    if (state.demo) return '<p class="ribbon">This is an example - a made-up pub. Tap anything; nothing is saved. <button type="button" class="link-btn" data-act="leave-demo">Back to your own book</button></p>';
    if (state.share) return '<p class="ribbon">On a link: every staff phone keeps the same book, and the board follows it.</p>';
    return '';
  }

  function landing() {
    return `<section class="hero">
      <h1>The lost property book, sorted.</h1>
      <p class="lede">For a bar, a café, a gym or a venue in party season. Log what is handed in, in a few taps. Give people a board that says “a phone, found Saturday evening” and nothing more - so whoever asks has to describe it. Hand it back, and know what is past its keep-by date.</p>
      <div class="btn-row">
        <button type="button" class="btn" data-act="setup">Start a book</button>
        <button type="button" class="btn ghost" data-act="demo">See an example</button>
      </div>
    </section>
    <section class="section">
      <h2>How it works</h2>
      <ol class="steps">
        <li><span class="n">1</span><div><h3>Log it</h3><p class="muted mb0">What kind of thing, a description for staff, and where you put it.</p></div></li>
        <li><span class="n">2</span><div><h3>Show the board</h3><p class="muted mb0">A link for your door, your site or your socials. It shows the kind and the day - never the description, and nothing about valuables you keep off it.</p></div></li>
        <li><span class="n">3</span><div><h3>Hand it back</h3><p class="muted mb0">Note how they showed it was theirs. After your keep-by days, what nobody came for is flagged to move on.</p></div></li>
      </ol>
    </section>
    <section class="section">
      <p class="muted small">Free, no sign-in, no AI. The book stays on this phone unless you put it on a link. It keeps no names and no phone numbers, and it contacts nobody.</p>
    </section>`;
  }

  function itemRow(it) {
    const tags = `${it.over ? `<span class="tag late">Past ${state.doc.keep} days</span>` : it.soon ? `<span class="tag due">${plural(it.left, 'day', 'days')} left</span>` : ''}${it.pub ? '' : '<span class="tag off">Not on the board</span>'}`;
    return `<li class="tk"><div class="grow"><div class="t">${esc(kindLabel(it.kind))}</div><div class="d">${esc(it.desc)}</div><div class="s">Found ${esc(when(it.at))}${it.spot ? ` · ${esc(it.spot)}` : ' · no place written down'}</div>${tags ? `<div class="tags">${tags}</div>` : ''}</div>
        <div class="tk-acts"><button type="button" class="btn small" data-act="hand" data-id="${it.id}"><span class="vh">${esc(kindLabel(it.kind))}: </span>Hand back</button><button type="button" class="btn small ghost" data-act="item" data-id="${it.id}" aria-label="More for ${esc(kindLabel(it.kind))}: ${esc(it.desc)}">More</button></div></li>`;
  }
  function heldPage(p) {
    const notes = []; // each line is plain words and numbers
    if (p.over.length) notes.push(`${plural(p.over.length, 'thing is', 'things are')} past ${p.keep} days and can be moved on.`);
    if (p.soon.length) notes.push(`${plural(p.soon.length, 'thing reaches', 'things reach')} ${p.keep} days within a week.`);
    const where = p.spots.length > 1 || (p.spots[0] && p.spots[0].name)
      ? `<ul class="where">${p.spots.map((s) => `<li><span class="num">${s.count}</span> ${s.name ? esc(s.name) : 'no place written down'}</li>`).join('')}</ul>` : '';
    return `${ribbon()}<div class="g-head"><h1>${esc(state.doc.title)}</h1><p class="sub">${plural(p.held.length, 'thing', 'things')} held · ${p.back} handed back${p.gone ? ` · ${p.gone} moved on` : ''}</p></div>
      ${notes.length ? `<div class="card stand"><ul class="fixes">${notes.map((line) => `<li>${line}</li>`).join('')}</ul></div>` : ''}
      <div class="btn-row mt16"><button type="button" class="btn" data-act="add"${p.full ? ' disabled' : ''}>Log something</button></div>
      ${p.full ? '<p class="muted">That is 300 things. Clear what has gone, under More.</p>' : ''}
      ${where ? `<section class="section first"><h2>Where things are</h2>${where}</section>` : ''}
      <section class="section${where ? '' : ' first'}"><h2>Held</h2>
        ${p.held.length ? `<ul class="list">${p.held.map(itemRow).join('')}</ul>` : '<p class="muted">Nothing is being held.</p>'}
      </section>`;
  }

  function logPage(p) {
    const rows = p.log.map((it) => `<li class="tk"><div class="grow"><div class="t">${esc(kindLabel(it.kind))}</div><div class="d">${esc(it.desc)}</div><div class="s">${it.out === 'back' ? `Handed back ${esc(day(it.outAt))} · ${esc(labelOf(Core.PROOFS, it.how))}` : `${esc(labelOf(Core.ENDS, it.how))} ${esc(day(it.outAt))}`} · found ${esc(day(it.at))}</div></div>
        <div class="tk-acts"><button type="button" class="btn small ghost" data-act="undo" data-id="${it.id}"><span class="vh">${esc(kindLabel(it.kind))}: </span>Undo</button></div></li>`).join('');
    return `${ribbon()}<div class="g-head"><h1>Gone</h1><p class="sub">${p.back} handed back · ${p.gone} moved on</p></div>
      <section class="section first">${rows ? `<ul class="list">${rows}</ul>` : '<p class="muted">Nothing has been handed back or moved on yet.</p>'}</section>
      ${rows ? `<section class="section"><h2>Clear this list</h2><p class="muted">Takes everything handed back or moved on out of the book${state.share ? ', on every phone' : ''}. What is still held stays.</p><button type="button" class="btn danger" data-act="clear">Clear the list</button></section>` : ''}`;
  }

  /** The board: what the public sees. `g` is a book or a board. */
  function boardHtml(g) {
    const s = Core.shown(g);
    const groups = s.groups.map((k) => `<div class="bgroup"><h3>${esc(k.many)} <span class="num muted">${k.rows.length}</span></h3><ul>${k.rows.map((r) => `<li>Found ${esc(when(r.at))}</li>`).join('')}</ul></div>`).join('');
    return `<div class="board">
        <p class="k">Handed in and waiting</p>
        ${groups || '<p class="muted mb0">Nothing on the board just now.</p>'}
      </div>
      <p class="claim">${g.claim ? esc(g.claim) : 'Ask a member of staff and describe what you lost.'}</p>`;
  }
  function boardPage(p) {
    return `${ribbon()}<div class="g-head"><h1>The board</h1><p class="sub">What the public sees: the kind of thing and when it was found. Never the description. ${p.onBoard} of ${p.held.length} held ${p.held.length === 1 ? 'thing is' : 'things are'} on it.</p></div>
      ${boardHtml(state.doc)}
      <section class="section"><h2>Give it out</h2>
        ${state.demo ? '<p class="muted">The example has no board link.</p>' : state.share ? `<p class="muted">Anyone with this link can see the board. It can only read. Put it on your site, your socials or a sign by the door.</p>
          <code class="linkbox" id="lookbox">${esc(lookUrl())}</code>
          <div class="btn-row"><button type="button" class="btn" data-act="copy-look">Copy the board link</button>${navigator.share ? '<button type="button" class="btn ghost" data-act="send-look">Send it</button>' : ''}</div>` : '<p class="muted">Put the book on a link (under More) and it gets a board link to hand out.</p>'}
      </section>`;
  }

  function morePage(p) {
    const links = state.demo ? '<p class="muted">The example can’t be put on a link.</p>'
      : state.share
        ? `<p class="muted">The staff link opens the whole book: every description, and the buttons. Anyone with it can change it - so keep it to staff. The board link is on the Board tab.</p>
           <code class="linkbox" id="linkbox">${esc(linkUrl())}</code>
           <div class="btn-row"><button type="button" class="btn" data-act="copy-link">Copy the staff link</button><button type="button" class="btn danger" data-act="unshare">Switch both links off</button></div>`
        : `<p class="muted">Right now the book lives on this phone. Put it on a link and you get two: one for staff, which opens the whole book, and one for the public, which shows the board and can only read. No account.</p>
           <div class="btn-row"><button type="button" class="btn" data-act="share"${state.busy ? ' disabled' : ''}>Put the book on a link</button></div>`;
    return `${ribbon()}<div class="g-head"><h1>More</h1></div>
      <section class="section first"><h2>The links</h2>${links}</section>
      <section class="section"><h2>The venue</h2>
        <form data-form="details">
          <label class="field mt16"><span>Its name</span><input class="input" name="title" maxlength="${Core.LIMITS.title}" value="${esc(state.doc.title)}" autocomplete="off"></label>
          <label class="field"><span>Days you keep things (${Core.LIMITS.keepMin} to ${Core.LIMITS.keepMax})</span><input class="input" name="keep" inputmode="numeric" maxlength="3" value="${state.doc.keep}" autocomplete="off"></label>
          <label class="field"><span>How to claim, as the board says it</span><input class="input" name="claim" maxlength="${Core.LIMITS.claim}" value="${esc(state.doc.claim)}" placeholder="Ask at the bar and describe it." autocomplete="off"></label>
          <p class="muted small hint">How long you must keep lost property, and what you may do with it afterwards, depends on where you are and what it is. Mislaid counts the days you type; it does not know the rules.</p>
          <p class="err" id="detailsErr" hidden></p>
          <button type="submit" class="btn ghost">Save</button>
        </form>
      </section>
      ${state.demo ? '' : `<section class="section"><h2>See an example</h2><p class="muted">A made-up pub with a week of party season behind the bar.</p><button type="button" class="btn ghost" data-act="demo">Open the example</button></section>
      <section class="section"><h2>Start again</h2><p class="muted">${state.share ? 'Switch the links off first; then you can clear this phone.' : 'Takes the book off this phone. It can’t be undone.'}</p>${state.share ? '' : '<button type="button" class="btn danger" data-act="wipe">Start again</button>'}</section>`}
      <section class="section"><h2>What this keeps</h2>
        <p class="muted">For each thing: its kind, your description, where it is kept, whether it is on the board, when it was logged, and how and when it left. Until you put it on a link, all of it stays on this phone. A book on a link is kept on our server so the links work, and deleted 180 days after it was last changed - or at once when you switch the links off. The board link is never sent a description or a place. No names, no email, no phone number, no account, no AI, and nothing about who looked.</p>
        <p class="muted">Don’t type what is printed on a card or an ID: “blue debit card, found by the till” is enough. Mislaid contacts nobody; people look at the board when they like.</p>
      </section>`;
  }

  function viewerPage() {
    const g = state.viewer.g;
    return `<div class="g-head"><h1>${esc(g.title)}</h1><p class="sub">Lost something here? This is what has been handed in.</p></div>
      ${boardHtml(g)}
      <p class="muted small mt24">Only the kind of thing and when it was found are shown; staff will ask you to describe yours. Some things are kept off this list, so ask even if yours is not here. Made with <a href="./">Mislaid</a>.</p>`;
  }

  function render() {
    if (state.viewer) {
      $('tabbar').hidden = true; $('topnav').hidden = true;
      main.innerHTML = viewerPage();
      return;
    }
    const any = state.made || state.demo || Boolean(state.share);
    if (!any) state.tab = 'held';
    $('tabbar').hidden = !any;
    $('topnav').hidden = !any;
    for (const b of document.querySelectorAll('[data-act="tab"]')) {
      if (b.dataset.tab === state.tab) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
    }
    if (!any) { main.innerHTML = landing(); return; }
    const p = Core.plan(state.doc, Date.now());
    main.innerHTML = state.tab === 'log' ? logPage(p) : state.tab === 'board' ? boardPage(p) : state.tab === 'more' ? morePage(p) : heldPage(p);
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
  const USUAL = ['Behind the bar', 'Office', 'Safe', 'Lost property box'];
  let picks = []; // the places offered in the open sheet, by index
  function itemForm(it) {
    const p = Core.plan(state.doc, Date.now());
    picks = [...p.places, ...USUAL.filter((u) => !p.places.some((x) => Core.fold(x) === Core.fold(u)))].slice(0, 8);
    const kind = it ? it.kind : 'phone';
    const pub = it ? it.pub : !Core.kindOf(kind).quiet;
    openSheet(it ? 'Change it' : 'Log something', `<h2>${it ? 'Change it' : 'Log something'}</h2>
      <form data-form="item"${it ? ` data-id="${it.id}"` : ''}>
        <label class="field"><span>What kind of thing</span><select class="input" name="kind">${Core.KINDS.map((k) => `<option value="${k.id}"${k.id === kind ? ' selected' : ''}>${esc(k.label)}</option>`).join('')}</select></label>
        <label class="field"><span>Describe it, for staff</span><input class="input" name="desc" maxlength="${Core.LIMITS.desc}" value="${it ? esc(it.desc) : ''}" placeholder="Black, cracked corner, green case" autocomplete="off"></label>
        <p class="muted small hint">Enough to check a claim against. Never the number or the name on a card.</p>
        <label class="field"><span>Where you’re keeping it</span><input class="input" name="spot" maxlength="${Core.LIMITS.spot}" value="${it ? esc(it.spot) : ''}" autocomplete="off"></label>
        <div class="picks">${picks.map((s, i) => `<button type="button" class="gbtn" data-act="pick" data-i="${i}">${esc(s)}</button>`).join('')}</div>
        <label class="check"><input type="checkbox" name="pub"${pub ? ' checked' : ''}><span>Show it on the board (its kind and when it was found - nothing else)</span></label>
        <p class="muted small hint">Wallets, cards and jewellery start off the board: someone who has lost one will ask.</p>
        <p class="err" id="itemErr" hidden></p>
        <button type="submit" class="btn block">${it ? 'Save' : 'Log it'}</button>
      </form>`);
    const f = sheet.querySelector('input[name="desc"]');
    if (f && !it) f.focus();
  }
  function itemSheet(it) {
    if (!it) return;
    openSheet(kindLabel(it.kind), `<h2>${esc(kindLabel(it.kind))}</h2>
      <p>${esc(it.desc)}</p>
      <p class="muted">Found ${esc(when(it.at))}${it.spot ? ` · ${esc(it.spot)}` : ''} · ${it.pub ? 'on the board' : 'not on the board'}</p>
      <button type="button" class="btn block" data-act="hand" data-id="${it.id}">Hand it back</button>
      <button type="button" class="btn ghost block" data-act="move" data-id="${it.id}">Nobody came: move it on</button>
      <button type="button" class="btn ghost block" data-act="edit" data-id="${it.id}">Change it</button>
      <button type="button" class="btn danger block" data-act="remove" data-id="${it.id}">Logged by mistake: remove it</button>`);
  }
  function chooseSheet(it, act, title, lead, list) {
    if (!it) return;
    openSheet(title, `<h2>${title}</h2>
      <p class="muted">${esc(kindLabel(it.kind))}: ${esc(it.desc)}</p><p>${lead}</p>
      ${list.map((x) => `<button type="button" class="btn ghost block" data-act="${act}" data-id="${it.id}" data-how="${x.id}">${esc(x.label)}</button>`).join('')}`);
  }
  async function submitItem(form) {
    const id = form.dataset.id || newId('m');
    const action = { t: 'item', id, item: { kind: form.elements.kind.value, desc: form.elements.desc.value, spot: form.elements.spot.value, pub: form.elements.pub.checked } };
    try { Core.act(state.doc, action, ctx()); } catch (e) { showErr('itemErr', e.message); return; }
    hideSheet();
    await change(action);
    render();
    toast(form.dataset.id ? 'Saved.' : 'Logged.');
    say(form.dataset.id ? 'Saved.' : 'Logged.');
  }
  async function submitDetails(form) {
    const raw = form.elements.keep.value.trim();
    const keep = /^\d{1,3}$/.test(raw) ? Number(raw) : NaN;
    const action = { t: 'details', title: form.elements.title.value, keep, claim: form.elements.claim.value };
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
    unshared('Links switched off. This phone kept the book.');
  }
  /** The staff link was opened: #l=<id>.<key>. The key is read, taken out
   *  of the address bar at once, and sent only in a header from here on. */
  let pending = null;
  async function openLink(link) {
    history.replaceState(null, '', location.pathname + location.search);
    state.viewer = null;
    if (state.share && state.share.id === link.id) { await refresh(); return; }
    if (state.share || (state.made && Object.keys(state.doc.items).length)) {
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
      if (out.can !== 'edit') throw Object.assign(new Error('gone'), { code: 'gone' });
      state.share = { ...link, look: Core.isKey(out.look) ? out.look : '' };
      ls.set(SHARE_KEY, state.share);
      state.demo = false; mine = null;
      setDoc(out.g);
      state.tab = 'held';
      toast('Book opened.');
    } catch (e) {
      state.share = was;
      toast(e.code === 'gone' ? 'That link doesn’t open a book any more.' : e.message);
    }
    render();
  }
  /** The board link was opened: #v=<id>.<key>. It only reads. The key
   *  stays in the address bar - it is meant to be handed out, and a
   *  visitor who reloads the page needs it - and nothing is stored on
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
      toast(e.code === 'gone' ? 'That link doesn’t open a book any more.' : e.message);
    }
  }
  async function refreshView() {
    const v = state.viewer;
    if (!v || !v.g) return;
    try {
      const out = await api('GET', `api/l/${v.id}?since=${encodeURIComponent(v.g.t)}`, undefined, v.key);
      if (state.viewer === v && out.g) v.g = out.g;
    } catch (e) {
      if (e.code === 'gone' && state.viewer === v) { state.viewer = null; render(); toast('This board has been switched off.'); return; }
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
    state.tab = 'held';
    render();
    main.focus();
  }
  function leaveDemo() {
    if (!state.demo) return;
    state.demo = false;
    state.doc = mine ? mine.doc : readLocal();
    state.share = mine ? mine.share : null;
    mine = null;
    state.tab = 'held';
    if (location.hash === '#try') history.replaceState(null, '', location.pathname + location.search);
    render();
  }

  /* ---------------------------------------------------------------- *
   * Taps
   * ---------------------------------------------------------------- */
  const itemAt = (el) => Core.itemsOf(state.doc).find((it) => it.id === el.dataset.id);
  async function step(action, words) {
    hideSheet();
    await change(action);
    render();
    toast(words);
    say(words);
  }
  const acts = {
    home(e) { if (state.viewer) return; e.preventDefault(); closeSheet(); state.tab = 'held'; render(); window.scrollTo(0, 0); },
    tab(e, el) { state.tab = el.dataset.tab; render(); window.scrollTo(0, 0); main.focus({ preventScroll: true }); },
    setup() { save(); state.tab = 'held'; render(); window.scrollTo(0, 0); main.focus({ preventScroll: true }); },
    add() { itemForm(null); },
    item(e, el) { itemSheet(itemAt(el)); },
    edit(e, el) { const it = itemAt(el); hideSheet(); if (it) itemForm(it); },
    pick(e, el) { const f = sheet.querySelector('input[name="spot"]'); const s = picks[Number(el.dataset.i)]; if (f && s) f.value = s; },
    hand(e, el) { const it = itemAt(el); hideSheet(); chooseSheet(it, 'back', 'Hand it back', 'How did they show it was theirs?', Core.PROOFS); },
    move(e, el) { const it = itemAt(el); hideSheet(); chooseSheet(it, 'gone', 'Move it on', 'Where is it going?', Core.ENDS); },
    back(e, el) { step({ t: 'back', id: el.dataset.id, how: el.dataset.how }, 'Handed back.'); },
    gone(e, el) { step({ t: 'gone', id: el.dataset.id, how: el.dataset.how }, 'Moved on.'); },
    undo(e, el) { step({ t: 'undo', id: el.dataset.id }, 'Back in the book as held.'); },
    remove(e, el) { step({ t: 'unitem', id: el.dataset.id }, 'Removed.'); },
    close() { pending = null; closeSheet(); },
    clear() {
      openSheet('Clear the list', `<h2>Clear the list?</h2><p>Everything handed back or moved on leaves the book. It can’t be undone.</p>
        <button type="button" class="btn danger block" data-act="clear-yes">Clear the list</button><button type="button" class="btn ghost block" data-act="close">Keep it</button>`);
    },
    'clear-yes'() { step({ t: 'clear' }, 'Cleared.'); },
    'copy-link'() { copy(linkUrl(), 'Staff link copied.'); },
    'copy-look'() { copy(lookUrl(), 'Board link copied.'); },
    'send-look'() { navigator.share({ title: state.doc.title, text: `${state.doc.title} - lost property`, url: lookUrl() }).catch(() => {}); },
    share() { startShare(); },
    unshare() {
      openSheet('Switch the links off', `<h2>Switch both links off?</h2><p>The staff link and the board link stop working, and the copy on our server is deleted. This phone keeps the book.</p>
        <button type="button" class="btn danger block" data-act="unshare-yes">Switch them off</button><button type="button" class="btn ghost block" data-act="close">Keep the links</button>`);
    },
    'unshare-yes'() { stopShare(); },
    'take-link'() { const l = pending; pending = null; hideSheet(); if (l) takeLink(l); },
    demo() { closeSheet(); enterDemo(); window.scrollTo(0, 0); },
    'leave-demo'() { leaveDemo(); window.scrollTo(0, 0); },
    wipe() {
      openSheet('Start again', `<h2>Start again?</h2><p>The book comes off this phone. It can’t be undone.</p>
        <button type="button" class="btn danger block" data-act="wipe-yes">Start again</button><button type="button" class="btn ghost block" data-act="close">Keep it</button>`);
    },
    'wipe-yes'() { ls.del(LIST_KEY); state.doc = blank(); state.made = false; state.tab = 'held'; closeSheet(); toast('Cleared.'); },
  };
  document.addEventListener('click', (e) => {
    const el = e.target.closest('[data-act]');
    if (!el) return;
    const fn = acts[el.dataset.act];
    if (fn) fn(e, el);
  });
  const forms = { item: submitItem, details: submitDetails };
  document.addEventListener('submit', (e) => {
    const f = e.target.closest('form[data-form]');
    if (!f) return;
    e.preventDefault();
    if (forms[f.dataset.form]) forms[f.dataset.form](f);
  });
  sheetBack.addEventListener('click', () => { pending = null; closeSheet(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && sheetOpen()) { pending = null; closeSheet(); } });
  $('skip').addEventListener('click', (e) => { e.preventDefault(); main.focus(); });
  // A new thing's kind decides whether the board box starts ticked.
  document.addEventListener('change', (e) => {
    const f = e.target.name === 'kind' ? e.target.closest('form[data-form="item"]') : null;
    if (f && !f.dataset.id) f.elements.pub.checked = !Core.kindOf(e.target.value).quiet;
  });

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
  // A book on a link is re-read every 10 seconds while the page is
  // showing, a board every 30.
  setInterval(() => { if (state.share && !state.viewer && !state.demo && document.visibilityState === 'visible' && !sheetOpen()) refresh(true); }, 10000);
  setInterval(() => { if (state.viewer && document.visibilityState === 'visible') refreshView(); }, 30000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState !== 'visible') return; if (state.viewer) refreshView(); else refresh(true); });
}());
