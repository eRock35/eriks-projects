// Nextup's page. The rules are in nextup-core.js; this file draws what
// they say and sends taps. A queue lives on this phone (localStorage)
// until it is put on a link; from then it is read from and written to the
// server, and this phone keeps a copy. Opened by the board link (#v=) the
// page only reads: it shows the numbers, and stores nothing. See
// ../CLAUDE.md.
//
// Every URL is relative to BASE, so the app works under any mount. No
// inline script, no on*= handler and no style attribute: clicks come
// through one listener on `data-act`, forms through one on `submit`.
(function () {
  'use strict';
  const Core = window.NextupCore;
  const Demo = window.NextupDemo;
  const BASE = location.pathname.replace(/[^/]*$/, '');
  const LIST_KEY = 'nextup-list-v1';
  const SHARE_KEY = 'nextup-share-v1';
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
  const blank = () => ({ id: '', title: 'Our counter', mins: 0, seq: 0, v: 0, tix: {} });
  function readLocal() {
    const d = ls.get(LIST_KEY);
    if (!d || typeof d !== 'object') return blank();
    const v = Core.view({ ...d, v: Number(d.v) || 0 });
    return { ...v, v: Number(v.t) || 0 };
  }
  const state = {
    doc: readLocal(),
    made: Boolean(ls.get(LIST_KEY)),   // this phone has a queue of its own
    share: (() => { const s = ls.get(SHARE_KEY); return s && Core.isListId(s.id) && Core.isKey(s.key) ? s : null; })(),
    viewer: null,  // {id, key, g}: opened by the board link; read-only, nothing stored
    mine: 0,       // the number a customer typed into the board, kept only while the page is open
    demo: false,
    tab: 'queue',
    busy: false,
  };
  let mine = null; // this phone's own queue, set aside while the example is open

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
    // The key asked for (a customer's page reading), else this phone's own.
    if (key) headers['X-Nextup-Link'] = key;
    else if (state.share) headers['X-Nextup-Link'] = state.share.key;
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
   *  shows at once, then - for a queue on a link - on the server, whose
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
        if (state.share !== sh) return true; // the answer is for a queue this page no longer shows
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
    if (state.demo) return '<p class="ribbon">This is an example - a made-up barbershop. Tap anything; nothing is saved. <button type="button" class="link-btn" data-act="leave-demo">Back to your own queue</button></p>';
    if (state.share) return '<p class="ribbon">On a link: every staff phone runs the same queue, and the board follows it.</p>';
    return '';
  }

  function landing() {
    return `<section class="hero">
      <h1>Take a number. Without the machine.</h1>
      <p class="lede">A walk-in queue for a busy counter - a barber, a deli, a repair desk, a gift-wrap table. Add people as they arrive, call the next, and give everyone a link to a board that shows who is being served and how many are ahead of them.</p>
      <div class="btn-row">
        <button type="button" class="btn" data-act="setup">Start a queue</button>
        <button type="button" class="btn ghost" data-act="demo">See an example</button>
      </div>
    </section>
    <section class="section">
      <h2>How it works</h2>
      <ol class="steps">
        <li><span class="n">1</span><div><h3>Give out numbers</h3><p class="muted mb0">One tap adds the next ticket. A first name and how many, if you want them.</p></div></li>
        <li><span class="n">2</span><div><h3>Call the next</h3><p class="muted mb0">Done, or didn’t answer. Two of you serving? Both phones run the one queue.</p></div></li>
        <li><span class="n">3</span><div><h3>Let them wander</h3><p class="muted mb0">The board link shows “now serving” and, for their number, how many are ahead - and roughly how long, once a few people have been served.</p></div></li>
      </ol>
    </section>
    <section class="section">
      <p class="muted small">Free, no sign-in, no AI. The queue stays on this phone unless you put it on a link. The board shows numbers only - never a name - and it sends nobody a message: customers look when they like.</p>
    </section>`;
  }

  const who = (t) => `${t.name ? esc(t.name) : 'No name'}${t.size > 1 ? ` · ${t.size} people` : ''}`;
  function queuePage(p) {
    const serving = p.serving.map((t) => `<li class="tk now"><span class="num big-n">${t.n}</span><div class="grow"><div class="t">${who(t)}</div><div class="s">Being served</div></div>
        <div class="tk-acts"><button type="button" class="btn small" data-act="done" data-id="${t.id}">Done</button><button type="button" class="btn small ghost" data-act="ticket" data-id="${t.id}" aria-label="More for ticket ${t.n}">More</button></div></li>`).join('');
    const waiting = p.waiting.map((t) => `<li class="tk"><span class="num big-n">${t.n}</span><div class="grow"><div class="t">${who(t)}</div><div class="s">${t.ahead === 0 ? 'Next' : `${t.ahead} ahead`}${t.eta ? ` · about ${t.eta} min` : ''}${t.waited >= 1 ? ` · here ${t.waited} min` : ''}</div></div>
        <div class="tk-acts"><button type="button" class="btn small ghost" data-act="ticket" data-id="${t.id}" aria-label="More for ticket ${t.n}">More</button></div></li>`).join('');
    return `${ribbon()}<div class="g-head"><h1>${esc(state.doc.title)}</h1><p class="sub">${plural(p.waiting.length, 'ticket', 'tickets')} waiting${p.people > p.waiting.length ? ` (${p.people} people)` : ''} · ${p.done} served${p.gone ? ` · ${p.gone} left` : ''}</p></div>
      <div class="btn-row mt16"><button type="button" class="btn" data-act="call-next"${p.next ? '' : ' disabled'}>${p.next ? `Call ${p.next.n}` : 'Nobody waiting'}</button></div>
      ${serving ? `<section class="section first"><h2>Now serving</h2><ul class="list">${serving}</ul></section>` : ''}
      <section class="section${serving ? '' : ' first'}"><div class="section-title"><h2>Waiting</h2>${p.pace ? `<span class="tag">about ${p.pace.mins} min each${p.pace.from === 'typed' ? '' : ', measured'}</span>` : ''}</div>
        ${waiting ? `<ul class="list">${waiting}</ul>` : '<p class="muted">The line is empty.</p>'}
      </section>
      <section class="section"><h2>Add someone</h2>
        ${p.full ? '<p class="muted">That is 300 tickets. Start a new day under More.</p>' : `<form data-form="add" class="addform">
          <label class="field"><span>First name (optional)</span><input class="input" name="name" maxlength="${Core.LIMITS.name}" autocomplete="off"></label>
          <label class="field"><span>How many</span><select class="input" name="size">${[1, 2, 3, 4, 5, 6, 7, 8].map((n) => `<option value="${n}">${n}</option>`).join('')}</select></label>
          <button type="submit" class="btn">Give ticket ${p.seq + 1}</button>
        </form><p class="err" id="addErr" hidden></p>`}
      </section>`;
  }

  /** The board: what a customer sees. `g` is a queue or a board. */
  function boardHtml(g) {
    const p = Core.plan(g, Date.now());
    const serving = p.serving.length ? p.serving.map((t) => `<span class="bn on num">${t.n}</span>`).join('') : '<span class="muted">Nobody just now</span>';
    const waiting = p.waiting.length ? p.waiting.map((t) => `<span class="bn num">${t.n}</span>`).join('') : '<span class="muted">Nobody waiting</span>';
    let yours = '';
    if (state.viewer) {
      const n = state.mine;
      const pl = n ? Core.place(g, n, Date.now()) : null;
      const said = !pl ? ''
        : pl.state === 'called' ? `<p class="yours on">Number ${n}: it’s you. Come to the counter.</p>`
          : pl.state === 'waiting' ? `<p class="yours">Number ${n}: ${pl.ahead === 0 ? 'you’re next' : `${pl.ahead} ahead of you`}${pl.eta ? ` · about ${pl.eta} min` : ''}.</p>`
            : pl.state === 'done' ? `<p class="yours">Number ${n} has been served.</p>`
              : pl.state === 'gone' ? `<p class="yours">Number ${n} was called and missed. Ask at the counter.</p>`
                : `<p class="yours">Number ${n} isn’t in today’s queue.</p>`;
      yours = `<section class="section"><h2>Your number</h2>
        <form data-form="mine" class="addform"><label class="field"><span>Type the number you were given</span><input class="input" name="n" inputmode="numeric" maxlength="4" value="${n || ''}" autocomplete="off"></label><button type="submit" class="btn">Show my place</button></form>
        <div aria-live="polite">${said}</div></section>`;
    }
    return `<div class="board">
        <p class="k">Now serving</p><div class="bns big">${serving}</div>
        <p class="k">Waiting · ${p.waiting.length}${p.pace ? ` · about ${p.pace.mins} min each` : ''}</p><div class="bns">${waiting}</div>
      </div>${yours}`;
  }
  function boardPage() {
    return `${ribbon()}<div class="g-head"><h1>The board</h1><p class="sub">What customers see. Numbers only - never a name.</p></div>
      ${boardHtml(state.doc)}
      <section class="section"><h2>Give it to customers</h2>
        ${state.demo ? '<p class="muted">The example has no board link.</p>' : state.share ? `<p class="muted">Anyone with this link can watch the board. It can only read. Put it on a sign by the door, or open it on a screen facing the room.</p>
          <code class="linkbox" id="lookbox">${esc(lookUrl())}</code>
          <div class="btn-row"><button type="button" class="btn" data-act="copy-look">Copy the board link</button>${navigator.share ? '<button type="button" class="btn ghost" data-act="send-look">Send it</button>' : ''}</div>` : '<p class="muted">Put the queue on a link (under More) and it gets a board link to hand out.</p>'}
      </section>`;
  }

  function morePage(p) {
    const links = state.demo ? '<p class="muted">The example can’t be put on a link.</p>'
      : state.share
        ? `<p class="muted">The staff link runs the queue: add, call, finish. Anyone with it can - so keep it to people behind the counter. The board link is on the Board tab.</p>
           <code class="linkbox" id="linkbox">${esc(linkUrl())}</code>
           <div class="btn-row"><button type="button" class="btn" data-act="copy-link">Copy the staff link</button><button type="button" class="btn danger" data-act="unshare">Switch both links off</button></div>`
        : `<p class="muted">Right now the queue lives on this phone. Put it on a link and you get two: one for staff, which runs the queue, and one for customers, which shows the board and can only read. No account.</p>
           <div class="btn-row"><button type="button" class="btn" data-act="share"${state.busy ? ' disabled' : ''}>Put the queue on a link</button></div>`;
    return `${ribbon()}<div class="g-head"><h1>More</h1></div>
      <section class="section first"><h2>The links</h2>${links}</section>
      <section class="section"><h2>The counter</h2>
        <form data-form="details">
          <label class="field mt16"><span>Its name</span><input class="input" name="title" maxlength="${Core.LIMITS.title}" value="${esc(state.doc.title)}" autocomplete="off"></label>
          <label class="field"><span>Minutes a customer (0 = work it out)</span><input class="input" name="mins" inputmode="numeric" maxlength="3" value="${state.doc.mins}" autocomplete="off"></label>
          <p class="muted small hint">Left at 0, the wait is worked out from the last ten people served, once three have been. Until then the board shows how many are ahead and no minutes.</p>
          <p class="err" id="detailsErr" hidden></p>
          <button type="submit" class="btn ghost">Save</button>
        </form>
      </section>
      <section class="section"><h2>A new day</h2><p class="muted">Clears every ticket and starts the numbers again at 1${state.share ? ', on every phone and the board' : ''}.</p><button type="button" class="btn danger" data-act="newday"${p.count || p.seq ? '' : ' disabled'}>Start a new day</button></section>
      ${state.demo ? '' : `<section class="section"><h2>See an example</h2><p class="muted">A made-up barbershop with two chairs busy and five waiting.</p><button type="button" class="btn ghost" data-act="demo">Open the example</button></section>
      <section class="section"><h2>Start again</h2><p class="muted">${state.share ? 'Switch the links off first; then you can clear this phone.' : 'Takes the queue off this phone. It can’t be undone.'}</p>${state.share ? '' : '<button type="button" class="btn danger" data-act="wipe">Start again</button>'}</section>`}
      <section class="section"><h2>What this keeps</h2>
        <p class="muted">For each ticket: its number, a first name if you typed one, how many, and when it was added, called and finished. Until you put it on a link, all of it stays on this phone. A queue on a link is kept on our server so the links work, and deleted 60 days after it was last changed - or at once when you switch the links off. The board link is never sent a name. No email, no phone number, no account, no AI, and nothing about who looked.</p>
        <p class="muted">Nextup sends nobody a message. The wait is an estimate from how long people have been taking; it is not a promise.</p>
      </section>`;
  }

  function viewerPage() {
    const g = state.viewer.g;
    return `<div class="g-head"><h1>${esc(g.title)}</h1><p class="sub">The queue, live.</p></div>
      ${boardHtml(g)}
      <p class="muted small mt24">This page checks for changes every few seconds while it is open. The wait is an estimate. Made with <a href="./">Nextup</a>.</p>`;
  }

  function render() {
    if (state.viewer) {
      $('tabbar').hidden = true; $('topnav').hidden = true;
      const f = document.activeElement && document.activeElement.name === 'n' ? document.activeElement.value : null;
      main.innerHTML = viewerPage();
      if (f !== null) { const el = main.querySelector('input[name="n"]'); if (el) { el.value = f; el.focus(); } }
      return;
    }
    const any = state.made || state.demo || Boolean(state.share);
    if (!any) state.tab = 'queue';
    $('tabbar').hidden = !any;
    $('topnav').hidden = !any;
    for (const b of document.querySelectorAll('[data-act="tab"]')) {
      if (b.dataset.tab === state.tab) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
    }
    if (!any) { main.innerHTML = landing(); return; }
    const p = Core.plan(state.doc, Date.now());
    if (state.tab === 'queue') {
      // Redrawing must not eat a name being typed.
      const form = main.querySelector('form[data-form="add"]');
      const keep = form ? { name: form.elements.name.value, size: form.elements.size.value, focus: document.activeElement === form.elements.name } : null;
      main.innerHTML = queuePage(p);
      const again = main.querySelector('form[data-form="add"]');
      if (keep && again) { again.elements.name.value = keep.name; again.elements.size.value = keep.size; if (keep.focus) again.elements.name.focus(); }
      return;
    }
    main.innerHTML = state.tab === 'board' ? boardPage() : morePage(p);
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
  function ticketSheet(t) {
    if (!t) return;
    const label = { w: 'Waiting', c: 'Being served', d: 'Served', x: 'Left' }[t.s];
    openSheet(`Ticket ${t.n}`, `<h2>Ticket ${t.n}</h2>
      <p class="muted">${who(t)} · ${label}</p>
      ${t.s === 'w' ? `<button type="button" class="btn block" data-act="call" data-id="${t.id}">Call ${t.n} now</button>` : ''}
      ${t.s === 'c' ? `<button type="button" class="btn block" data-act="done" data-id="${t.id}">Done</button>` : ''}
      ${t.s === 'w' || t.s === 'c' ? `<button type="button" class="btn ghost block" data-act="gone" data-id="${t.id}">${t.s === 'c' ? 'Didn’t answer' : 'They left'}</button>` : ''}
      ${t.s !== 'w' ? `<button type="button" class="btn ghost block" data-act="back" data-id="${t.id}">Put back in the line</button>` : ''}`);
  }
  async function submitAdd(form) {
    const size = Number(form.elements.size.value);
    const action = { t: 'add', id: newId('k'), name: form.elements.name.value, size };
    try { Core.act(state.doc, action, ctx()); } catch (e) { showErr('addErr', e.message); return; }
    const n = Core.seqOf(state.doc) + 1;
    form.elements.name.value = ''; form.elements.size.value = '1';
    await change(action);
    const got = Core.ticketsOf(state.doc).find((t) => t.id === action.id);
    toast(`Ticket ${got ? got.n : n}.`);
    say(`Ticket ${got ? got.n : n} added.`);
  }
  async function submitDetails(form) {
    const raw = form.elements.mins.value.trim();
    const mins = raw === '' ? 0 : /^\d{1,3}$/.test(raw) ? Number(raw) : NaN;
    const action = { t: 'details', title: form.elements.title.value, mins };
    try { Core.act(state.doc, action, ctx()); } catch (e) { showErr('detailsErr', e.message); return; }
    await change(action);
    render();
    toast('Saved.');
  }
  function submitMine(form) {
    const raw = form.elements.n.value.trim();
    state.mine = /^\d{1,4}$/.test(raw) && Number(raw) > 0 ? Number(raw) : 0;
    if (document.activeElement) document.activeElement.blur();
    render();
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
      const { id, t, v, seq, ...body } = state.doc;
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
    unshared('Links switched off. This phone kept the queue.');
  }
  /** The staff link was opened: #l=<id>.<key>. The key is read, taken out
   *  of the address bar at once, and sent only in a header from here on. */
  let pending = null;
  async function openLink(link) {
    history.replaceState(null, '', location.pathname + location.search);
    state.viewer = null;
    if (state.share && state.share.id === link.id) { await refresh(); return; }
    if (state.share || (state.made && Object.keys(state.doc.tix).length)) {
      pending = link;
      openSheet('Open this queue', `<h2>Open this queue?</h2>
        <p>This phone already has a queue of its own. Opening this one replaces it here.</p>
        <button type="button" class="btn block" data-act="take-link">Open this queue</button>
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
      state.tab = 'queue';
      toast('Queue opened.');
    } catch (e) {
      state.share = was;
      toast(e.code === 'gone' ? 'That link doesn’t open a queue any more.' : e.message);
    }
    render();
  }
  /** The board link was opened: #v=<id>.<key>. It only reads. The key
   *  stays in the address bar - it is meant to be handed out, and a
   *  customer who reloads the page needs it - and nothing is stored on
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
      toast(e.code === 'gone' ? 'That link doesn’t open a queue any more.' : e.message);
    }
  }
  async function refreshView() {
    const v = state.viewer;
    if (!v || !v.g) return;
    try {
      const out = await api('GET', `api/l/${v.id}?since=${encodeURIComponent(v.g.t)}`, undefined, v.key);
      if (state.viewer === v && out.g) v.g = out.g;
    } catch (e) {
      if (e.code === 'gone' && state.viewer === v) { state.viewer = null; render(); toast('This queue has been switched off.'); return; }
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
    state.tab = 'queue';
    render();
    main.focus();
  }
  function leaveDemo() {
    if (!state.demo) return;
    state.demo = false;
    state.doc = mine ? mine.doc : readLocal();
    state.share = mine ? mine.share : null;
    mine = null;
    state.tab = 'queue';
    if (location.hash === '#try') history.replaceState(null, '', location.pathname + location.search);
    render();
  }

  /* ---------------------------------------------------------------- *
   * Taps
   * ---------------------------------------------------------------- */
  /** One step for one ticket: call, done, gone or back. */
  async function step(t, el, words) {
    const id = el.dataset.id;
    hideSheet();
    await change({ t, id });
    render();
    if (words) toast(words);
  }
  const acts = {
    home(e) { if (state.viewer) return; e.preventDefault(); closeSheet(); state.tab = 'queue'; render(); window.scrollTo(0, 0); },
    tab(e, el) { state.tab = el.dataset.tab; render(); window.scrollTo(0, 0); main.focus({ preventScroll: true }); },
    setup() { save(); state.tab = 'queue'; render(); window.scrollTo(0, 0); main.focus({ preventScroll: true }); },
    async 'call-next'() {
      const next = Core.plan(state.doc, Date.now()).next;
      if (!next) return;
      await change({ t: 'call', id: next.id });
      render();
      toast(`Calling ${next.n}${next.name ? ` - ${next.name}` : ''}.`);
      say(`Calling ticket ${next.n}.`);
    },
    ticket(e, el) { ticketSheet(Core.ticketsOf(state.doc).find((t) => t.id === el.dataset.id)); },
    call(e, el) { step('call', el, 'Called.'); },
    done(e, el) { step('done', el, 'Done.'); },
    gone(e, el) { step('gone', el, 'Marked as left.'); },
    back(e, el) { step('back', el, 'Back in the line.'); },
    close() { pending = null; closeSheet(); },
    newday() {
      openSheet('Start a new day', `<h2>Start a new day?</h2><p>Every ticket goes and the numbers start again at 1. It can’t be undone.</p>
        <button type="button" class="btn danger block" data-act="newday-yes">Start a new day</button><button type="button" class="btn ghost block" data-act="close">Keep today</button>`);
    },
    async 'newday-yes'() { hideSheet(); await change({ t: 'newday' }); state.tab = 'queue'; render(); toast('A new day. The next ticket is 1.'); },
    'copy-link'() { copy(linkUrl(), 'Staff link copied.'); },
    'copy-look'() { copy(lookUrl(), 'Board link copied.'); },
    'send-look'() { navigator.share({ title: state.doc.title, text: `${state.doc.title} - the queue`, url: lookUrl() }).catch(() => {}); },
    share() { startShare(); },
    unshare() {
      openSheet('Switch the links off', `<h2>Switch both links off?</h2><p>The staff link and the board link stop working, and the copy on our server is deleted. This phone keeps the queue.</p>
        <button type="button" class="btn danger block" data-act="unshare-yes">Switch them off</button><button type="button" class="btn ghost block" data-act="close">Keep the links</button>`);
    },
    'unshare-yes'() { stopShare(); },
    'take-link'() { const l = pending; pending = null; hideSheet(); if (l) takeLink(l); },
    demo() { closeSheet(); enterDemo(); window.scrollTo(0, 0); },
    'leave-demo'() { leaveDemo(); window.scrollTo(0, 0); },
    wipe() {
      openSheet('Start again', `<h2>Start again?</h2><p>The queue comes off this phone. It can’t be undone.</p>
        <button type="button" class="btn danger block" data-act="wipe-yes">Start again</button><button type="button" class="btn ghost block" data-act="close">Keep it</button>`);
    },
    'wipe-yes'() { ls.del(LIST_KEY); state.doc = blank(); state.made = false; state.tab = 'queue'; closeSheet(); toast('Cleared.'); },
  };
  document.addEventListener('click', (e) => {
    const el = e.target.closest('[data-act]');
    if (!el) return;
    const fn = acts[el.dataset.act];
    if (fn) fn(e, el);
  });
  const forms = { add: submitAdd, details: submitDetails, mine: submitMine };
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
  // A queue on a link is re-read every 5 seconds while the page is showing,
  // a board every 8; once a minute the page redraws anyway, so "here 12
  // min" moves on.
  setInterval(() => { if (state.share && !state.viewer && !state.demo && document.visibilityState === 'visible' && !sheetOpen()) refresh(true); }, 5000);
  setInterval(() => { if (state.viewer && document.visibilityState === 'visible') refreshView(); }, 8000);
  setInterval(() => { if (!state.viewer && state.tab !== 'more' && document.visibilityState === 'visible' && !sheetOpen()) render(); }, 60000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState !== 'visible') return; if (state.viewer) refreshView(); else refresh(true); });
}());
