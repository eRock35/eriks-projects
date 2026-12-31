// Sealed's page. The rules are in sealed-core.js; this file draws what
// they say and sends taps. A capsule lives on this phone (localStorage)
// until it is put on a link; a capsule on a link is read from and written
// to the server, and this phone keeps a copy. See ../CLAUDE.md.
//
// Every URL is relative to BASE, so the app works under any mount. No
// inline script, no on*= handler and no style attribute: clicks come
// through one listener on `data-act`, forms through one on `submit`.
(function () {
  'use strict';
  const Core = window.SealedCore;
  const Demo = window.SealedDemo;
  const BASE = location.pathname.replace(/[^/]*$/, '');
  const LIST_KEY = 'sealed-list-v1';
  const SHARE_KEY = 'sealed-share-v1';
  const ME_KEY = 'sealed-me-v1';   // the first name this phone last typed, to save typing it again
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
  /** The next 31 December that is not today: when a new capsule opens. */
  function nextEve() {
    const d = new Date();
    const y = d.getFullYear() + (d.getMonth() === 11 && d.getDate() === 31 ? 1 : 0);
    return `${y}-12-31`;
  }
  const blank = () => ({ id: '', title: 'Time capsule', open: nextEve(), v: 0, notes: {} });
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
    tab: 'capsule',
    busy: false,
  };
  let mine = null; // this phone's own capsule, set aside while the example is open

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

  /* ---------------------------------------------------------------- *
   * The server (only for a capsule on a link)
   * ---------------------------------------------------------------- */
  async function api(method, url, body) {
    const headers = {};
    if (state.share) headers['X-Sealed-Link'] = state.share.key;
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
  /** The capsule on the link is gone (destroyed here or on another phone).
   *  A copy that came sealed has no words in it, so there is nothing to
   *  keep: this phone starts clean. An opened one is kept. */
  function unshared(msg) {
    state.share = null;
    ls.del(SHARE_KEY);
    if (Core.notesOf(state.doc).some((n) => !n.text)) { ls.del(LIST_KEY); state.doc = blank(); state.made = false; state.tab = 'capsule'; } else save();
    toast(msg || 'The capsule was destroyed.');
    render();
  }
  async function refresh(quiet) {
    if (!state.share || state.demo) return;
    const sh = state.share;
    try {
      // A capsule that has opened since this phone last read it is asked for
      // whole: its version has not moved, but its words can now be sent.
      const stale = Core.plan(state.doc, today()).hollow;
      const out = await api('GET', `api/l/${state.share.id}?since=${stale ? 'open' : encodeURIComponent(String(state.doc.v))}`);
      if (state.share !== sh) return; // the example was opened, or the link changed, while this was in the air
      if (out.g) { setDoc(out.g); if (!sheetOpen()) render(); }
    } catch (e) {
      if (state.share !== sh) return;
      if (e.code === 'gone') unshared();
      else if (!quiet) toast(e.message);
    }
  }

  /** Every change goes through the core's one door: here first, so the tap
   *  shows at once, then - for a capsule on a link - on the server, whose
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
        if (state.share !== sh) return true; // the answer is for a capsule this page no longer shows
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
    if (state.demo) return '<p class="ribbon">This is an example - a made-up capsule from a year ago, opened today. Tap anything; nothing is saved. <button type="button" class="link-btn" data-act="leave-demo">Back to your own capsule</button></p>';
    if (state.share) return '<p class="ribbon">On a link: everyone with the link adds to the same capsule. Nobody can read it until the day.</p>';
    return '';
  }

  function landing() {
    return `<section class="hero">
      <h1>What will next year bring? Seal it until New Year’s Eve.</h1>
      <p class="lede">Everyone at the table writes a few predictions for the year ahead - who moves house, who gets a dog, what we’ll all be arguing about. They go into the capsule unread. Next New Year’s Eve it opens, and you find out who called it.</p>
      <div class="btn-row">
        <button type="button" class="btn" data-act="setup">Start a capsule</button>
        <button type="button" class="btn ghost" data-act="demo">See one opened</button>
      </div>
    </section>
    <section class="section">
      <h2>How it works</h2>
      <ol class="steps">
        <li><span class="n">1</span><div><h3>Pass round one link</h3><p class="muted mb0">Each person adds their predictions from their own phone, with their first name.</p></div></li>
        <li><span class="n">2</span><div><h3>It’s sealed</h3><p class="muted mb0">You can see who has put something in and how many - never what. Not even your own.</p></div></li>
        <li><span class="n">3</span><div><h3>Open it in a year</h3><p class="muted mb0">Read them out, mark each one “came true” or “didn’t”, and see who was right most.</p></div></li>
      </ol>
    </section>
    <section class="section">
      <p class="muted small">Free, no sign-in, no AI. On a link the words stay on our server and are not sent to anyone’s phone until the day - but it is a party game, not a vault: don’t seal anything that matters. Keep it kind; everyone will hear it read out.</p>
    </section>`;
  }

  const PROMPTS = ['Who will have moved house?', 'What will we all be watching?', 'Who gets a new job - or a new pet?', 'Where will we be this time next year?', 'What will have gone up in price the most?'];
  const count = (n) => plural(n, 'prediction', 'predictions');
  /** "Ana", "Ana and Ben", "Ana, Ben and Cy". */
  const listOf = (names) => (names.length > 2 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : names.join(' and '));
  const toGo = (n) => (n === 1 ? 'tomorrow' : `in ${n} days`);
  function sealedPage(p) {
    const who = p.people.map((x) => `<li class="rd"><div class="grow"><div class="t">${esc(x.who)}</div></div><span class="amt num">${count(x.n)}</span></li>`).join('');
    const stand = `<div class="card stand"><p class="k">Sealed until</p><p class="what">${esc(Core.sayDay(p.open))}</p><p class="how">${p.daysTo === null ? '' : `It opens ${toGo(p.daysTo)}. `}${p.count ? `${count(p.count)} from ${plural(p.people.length, 'person', 'people')} inside.` : 'Nothing in it yet.'}</p></div>`;
    return `${ribbon()}<div class="g-head"><h1>${esc(state.doc.title)}</h1><p class="sub">A time capsule</p></div>
      ${stand}
      <div class="addbar"><button type="button" class="btn" data-act="note"${p.full ? ' disabled' : ''}>Add a prediction</button></div>
      ${who ? `<section class="section"><div class="section-title"><h2>Who’s in</h2><span class="tag">${p.people.length}</span></div><ul class="list">${who}</ul><p class="muted small mt8">What they said is sealed. So is what you said.</p></section>` : ''}
      <section class="section"><h2>Stuck? Try one of these</h2><ul class="prompts">${PROMPTS.map((q) => `<li>${q}</li>`).join('')}</ul></section>`;
  }
  function openPage(p) {
    if (p.hollow) {
      return `${ribbon()}<div class="g-head"><h1>${esc(state.doc.title)}</h1><p class="sub">A time capsule</p></div>
        <div class="card stand"><p class="k">It opens today</p><p class="what">Nearly.</p><p class="how">The capsule keeps one clock for everyone (UTC), and it is not quite ${esc(Core.sayDay(p.open))} there yet. Try again in a few hours.</p></div>
        <div class="addbar"><button type="button" class="btn" data-act="reload">Try now</button></div>`;
    }
    const head = !p.count ? 'It opened with nothing in it.'
      : p.winners.length ? `${esc(listOf(p.winners))} called it best: ${p.people.find((x) => x.who === p.winners[0]).hits} right.`
        : p.marked === p.count ? 'All marked. Nobody got one right - a strange year.'
          : `${p.marked} of ${p.count} marked so far · ${p.hits} came true.`;
    const people = p.people.map((x) => `<section class="section"><div class="section-title"><h2>${esc(x.who)}</h2><span class="tag">${x.hits} of ${x.n} came true</span></div><ul class="list">${x.notes.map((n) => `<li class="rd"><div class="grow"><div class="said${n.hit === true ? ' hit' : n.hit === false ? ' miss' : ''}">${esc(n.text)}</div></div><div class="marks"><button type="button" class="gbtn yes" data-act="mark" data-id="${n.id}" data-hit="yes" aria-pressed="${n.hit === true}">Came true<span class="vh">: ${esc(n.text)}</span></button><button type="button" class="gbtn no" data-act="mark" data-id="${n.id}" data-hit="no" aria-pressed="${n.hit === false}">Didn’t<span class="vh">: ${esc(n.text)}</span></button></div></li>`).join('')}</ul></section>`).join('');
    return `${ribbon()}<div class="g-head"><h1>${esc(state.doc.title)}</h1><p class="sub">Opened ${esc(Core.sayDay(p.open))}</p></div>
      <div class="card stand ok"><p class="k">It’s open</p><p class="what">${head}</p><p class="how">${count(p.count)} from ${plural(p.people.length, 'person', 'people')}. Read them out, then say how each one went.</p></div>
      ${people}
      ${state.demo ? '' : '<section class="section"><h2>Next year’s</h2><p class="muted">This one is finished: nothing more can go in. Start again under More to seal a new one.</p></section>'}`;
  }

  function morePage(p) {
    const share = state.demo ? '<p class="muted">The example can’t be put on a link.</p>'
      : state.share
        ? `<p class="muted">Send this to everyone who is in on it. Anyone with it can add a prediction and see who has added how many. ${p.sealed ? 'Nobody, on any phone, is sent the words before the day.' : 'It is open: anyone with it can read it all.'}</p>
           <code class="linkbox" id="linkbox">${esc(linkUrl())}</code>
           <div class="btn-row"><button type="button" class="btn" data-act="copy-link">Copy the link</button>${navigator.share ? '<button type="button" class="btn ghost" data-act="send-link">Send it</button>' : ''}<button type="button" class="btn danger" data-act="unshare">Destroy the capsule</button></div>`
        : `<p class="muted">Right now the capsule is only on this phone, and anything in it is only hidden, not locked. Put it on a link and the words move to our server: every phone can add, and none can read until the day. No account.</p>
           <div class="btn-row"><button type="button" class="btn" data-act="share"${state.busy ? ' disabled' : ''}>Put it on a link</button></div>`;
    return `${ribbon()}<div class="g-head"><h1>More</h1></div>
      <section class="section first"><h2>Pass it round</h2>${share}</section>
      <section class="section"><h2>Its name and the day it opens</h2>
        <form data-form="details">
          <label class="field mt16"><span>What to call it</span><input class="input" name="title" maxlength="${Core.LIMITS.title}" value="${esc(state.doc.title)}" autocomplete="off"></label>
          <label class="field"><span>Opens on</span><input class="input" type="date" name="open" value="${esc(p.open)}" min="2000-01-01" max="2099-12-31"${p.count ? ' disabled' : ''}></label>
          <p class="muted small hint">${p.count ? 'The day is fixed once something is in the capsule - otherwise anyone could bring it forward and peek.' : 'Any day after today, up to two years off. It is fixed once the first prediction goes in.'}</p>
          <p class="err" id="detailsErr" hidden></p>
          <button type="submit" class="btn ghost">Save</button>
        </form>
      </section>
      ${state.demo ? '' : `<section class="section"><h2>See one opened</h2><p class="muted">A made-up capsule, sealed a year ago and opened today.</p><button type="button" class="btn ghost" data-act="demo">Open the example</button></section>
      <section class="section"><h2>Start again</h2><p class="muted">${state.share ? 'Destroy the capsule first (above); then this phone is clear.' : 'Takes the capsule off this phone, with everything in it. It can’t be undone.'}</p>${state.share ? '' : '<button type="button" class="btn danger" data-act="wipe">Start again</button>'}</section>`}
      <section class="section"><h2>What this keeps</h2>
        <p class="muted">The capsule’s name, the day it opens, and for each prediction a first name, up to 140 characters, when it went in and - once open - whether it came true. A capsule on a link is kept on our server, and deleted 1,100 days after it was last changed or at once when you destroy it. No email, no account, no AI, and nothing about who opened it.</p>
        <p class="muted">Sealed means the server will not send the words to any phone before the day. It is not encryption and it is not a vault: whoever runs the server could read them, and a capsule that is only on one phone is merely hidden from view. If the link is lost, so is the capsule - there is no way to look it up.</p>
      </section>`;
  }

  function render() {
    const any = state.made || state.demo || Boolean(state.share);
    if (!any) state.tab = 'capsule';
    $('tabbar').hidden = !any;
    $('topnav').hidden = !any;
    for (const b of document.querySelectorAll('[data-act="tab"]')) {
      if (b.dataset.tab === state.tab) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
    }
    if (!any) { main.innerHTML = landing(); return; }
    const p = Core.plan(state.doc, today());
    main.innerHTML = state.tab === 'more' ? morePage(p) : p.sealed ? sealedPage(p) : openPage(p);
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
  function noteSheet() {
    const me = typeof ls.get(ME_KEY) === 'string' ? ls.get(ME_KEY) : '';
    openSheet('Add a prediction', `<h2>By ${esc(Core.sayDay(state.doc.open))}…</h2>
      <form data-form="note">
        <label class="field"><span>What do you predict?</span><input class="input" name="text" maxlength="${Core.LIMITS.text}" autocomplete="off" placeholder="Sam finally passes his driving test"></label>
        <label class="field"><span>Your first name</span><input class="input" name="who" maxlength="${Core.LIMITS.who}" value="${esc(me)}" autocomplete="off"></label>
        <p class="muted small hint">Once it is in, nobody can read it until the day - you included. Check it now.</p>
        <p class="err" id="noteErr" hidden></p>
        <button type="submit" class="btn block">Seal it</button>
      </form>`);
    const first = sheet.querySelector('input[name="text"]');
    if (first) first.focus();
  }
  async function submitNote(form) {
    const action = { t: 'note', id: newId('n'), note: { who: form.elements.who.value, text: form.elements.text.value } };
    try { Core.act(state.doc, action, ctx()); } catch (e) { showErr('noteErr', e.message); return; }
    if (!state.demo) ls.set(ME_KEY, Core.tidy(action.note.who));
    hideSheet();
    await change(action);
    render();
    toast('Sealed. Add another?');
  }
  async function submitDetails(form) {
    const action = { t: 'details', title: form.elements.title.value };
    if (!form.elements.open.disabled) action.open = form.elements.open.value;
    try { Core.act(state.doc, action, ctx()); } catch (e) { showErr('detailsErr', e.message); return; }
    await change(action);
    render();
    toast('Saved.');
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
      toast('It’s on a link now. Pass it round.');
    } catch (e) { toast(e.message); }
    state.busy = false; render();
  }
  async function stopShare() {
    try { await api('DELETE', `api/l/${state.share.id}`); } catch (e) { if (e.code !== 'gone') { toast(e.message); return; } }
    closeSheet();
    unshared('Destroyed.');
  }
  /** A link was opened: #l=<id>.<key>. The key is read, taken out of the
   *  address bar at once, and sent only in a header from here on. */
  let pending = null;
  async function openLink(link) {
    history.replaceState(null, '', location.pathname + location.search);
    if (state.share && state.share.id === link.id) { await refresh(); return; }
    if (state.share || (state.made && Object.keys(state.doc.notes).length)) {
      pending = link;
      openSheet('Open this capsule', `<h2>Open this capsule?</h2>
        <p>This phone already has a capsule of its own. Opening this one replaces it here.</p>
        <button type="button" class="btn block" data-act="take-link">Open this capsule</button>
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
      state.tab = 'capsule';
      toast('You’re in. Add your predictions.');
    } catch (e) {
      state.share = was;
      toast(e.code === 'gone' ? 'That link doesn’t open a capsule any more.' : e.message);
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
    state.tab = 'capsule';
    render();
    main.focus();
  }
  function leaveDemo() {
    if (!state.demo) return;
    state.demo = false;
    state.doc = mine ? mine.doc : readLocal();
    state.share = mine ? mine.share : null;
    mine = null;
    state.tab = 'capsule';
    if (location.hash === '#try') history.replaceState(null, '', location.pathname + location.search);
    render();
  }

  /* ---------------------------------------------------------------- *
   * Taps
   * ---------------------------------------------------------------- */
  const acts = {
    home(e) { e.preventDefault(); closeSheet(); state.tab = 'capsule'; render(); window.scrollTo(0, 0); },
    tab(e, el) { state.tab = el.dataset.tab; render(); window.scrollTo(0, 0); main.focus({ preventScroll: true }); },
    setup() { save(); state.tab = 'capsule'; render(); window.scrollTo(0, 0); noteSheet(); },
    note() { noteSheet(); },
    async mark(e, el) {
      const n = Core.notesOf(state.doc).find((x) => x.id === el.dataset.id);
      if (!n) return;
      const want = el.dataset.hit === 'yes';
      // Tapping the one that is already on takes the mark off again.
      await change({ t: 'mark', id: n.id, hit: n.hit === want ? null : want });
      render();
    },
    reload() { refresh(false); },
    close() { pending = null; closeSheet(); },
    'copy-link'() { copy(linkUrl(), 'Link copied.'); },
    'send-link'() { navigator.share({ title: state.doc.title, text: `${state.doc.title} - add your predictions. It opens ${Core.sayDay(state.doc.open)}.`, url: linkUrl() }).catch(() => {}); },
    share() { startShare(); },
    unshare() {
      openSheet('Destroy the capsule', `<h2>Destroy the capsule?</h2><p>The link stops working for everyone and the capsule is deleted from our server${Core.isSealed(state.doc, today()) ? ' - with everything sealed in it, unread' : ''}. It can’t be undone.</p>
        <button type="button" class="btn danger block" data-act="unshare-yes">Destroy it</button><button type="button" class="btn ghost block" data-act="close">Keep it</button>`);
    },
    'unshare-yes'() { stopShare(); },
    'take-link'() { const l = pending; pending = null; hideSheet(); if (l) takeLink(l); },
    demo() { closeSheet(); enterDemo(); window.scrollTo(0, 0); },
    'leave-demo'() { leaveDemo(); window.scrollTo(0, 0); },
    wipe() {
      openSheet('Start again', `<h2>Start again?</h2><p>The capsule comes off this phone, with everything in it. It can’t be undone.</p>
        <button type="button" class="btn danger block" data-act="wipe-yes">Start again</button><button type="button" class="btn ghost block" data-act="close">Keep it</button>`);
    },
    'wipe-yes'() { ls.del(LIST_KEY); state.doc = blank(); state.made = false; state.tab = 'capsule'; closeSheet(); toast('Cleared.'); },
  };
  document.addEventListener('click', (e) => {
    const el = e.target.closest('[data-act]');
    if (!el) return;
    const fn = acts[el.dataset.act];
    if (fn) fn(e, el);
  });
  const forms = { note: submitNote, details: submitDetails };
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
  // A capsule on a link is re-read every 20 seconds while the page is showing;
  // once a minute the page redraws anyway, so midnight moves the count of days on.
  setInterval(() => { if (state.share && !state.demo && document.visibilityState === 'visible' && !sheetOpen() && state.tab !== 'more') refresh(true); }, 20000);
  setInterval(() => { if (document.visibilityState === 'visible' && !sheetOpen() && state.tab !== 'more') render(); }, 60000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') refresh(true); });
}());
