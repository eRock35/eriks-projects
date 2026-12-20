// Stashed's page. The rules are in stashed-core.js; this file draws what
// they say and sends taps. A list lives on this phone (localStorage) until
// it is put on a link; a list on a link is read from and written to the
// server, and this phone keeps a copy. See ../CLAUDE.md.
//
// Every URL is relative to BASE, so the app works under any mount. No
// inline script, no on*= handler and no style attribute: clicks come
// through one listener on `data-act`, forms through one on `submit`.
(function () {
  'use strict';
  const Core = window.StashedCore;
  const Demo = window.StashedDemo;
  const BASE = location.pathname.replace(/[^/]*$/, '');
  const LIST_KEY = 'stashed-list-v1';
  const SHARE_KEY = 'stashed-share-v1';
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
  const blank = () => ({ id: '', title: 'Presents', v: 0, gifts: {} });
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
    tab: 'gifts',
    busy: false,
  };
  let mine = null; // this phone's own list, set aside while the example is open

  function save() {
    if (state.demo) return;
    const { id, t, ...rest } = state.doc;
    ls.set(LIST_KEY, rest);
  }
  function setDoc(g) {
    state.doc = { ...g, v: Number(g.t) || 0 };
    save();
  }
  const ctx = () => ({ now: Date.now() });

  /* ---------------------------------------------------------------- *
   * The server (only for a shared list)
   * ---------------------------------------------------------------- */
  async function api(method, url, body) {
    const headers = {};
    if (state.share) headers['X-Stashed-Link'] = state.share.key;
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
    if (state.demo) return '<p class="ribbon">This is an example - a made-up household. Tap anything; nothing is saved. <button type="button" class="link-btn" data-act="leave-demo">Back to your own list</button></p>';
    if (state.share) return '<p class="ribbon">On a link: both of you see the same list, and can change it.</p>';
    return '';
  }

  function landing() {
    return `<section class="hero">
      <h1>Where did you hide it?</h1>
      <p class="lede">Every hidden present: what it is, who it’s for and where you put it. Stashed shows what’s still to wrap, whether the piles are even - and on the night, a list to fetch them all by, so nothing turns up in the wardrobe in March.</p>
      <div class="btn-row">
        <button type="button" class="btn" data-act="gift">Add the first present</button>
        <button type="button" class="btn ghost" data-act="demo">See an example</button>
      </div>
    </section>
    <section class="section">
      <h2>How it works</h2>
      <ol class="steps">
        <li><span class="n">1</span><div><h3>Write it down as you hide it</h3><p class="muted mb0">The scooter, for Mia, in the garage. The usual hiding places are a tap.</p></div></li>
        <li><span class="n">2</span><div><h3>See what’s left to do</h3><p class="muted mb0">What still needs wrapping, what has no name on it - and that Leo has two fewer than Mia.</p></div></li>
        <li><span class="n">3</span><div><h3>Fetch them all on the night</h3><p class="muted mb0">One hiding place at a time, ticking as you go, until it says nothing is left.</p></div></li>
      </ol>
    </section>
    <section class="section">
      <p class="muted small">Free, no sign-in, no AI. The list stays on this phone unless you share it with one other person. The tab only ever says “Stashed” - but anyone who opens it can read it, so mind who borrows your phone.</p>
    </section>`;
  }

  const tick = (g, k, label) => `<button type="button" class="mk" data-act="tick" data-id="${g.id}" data-k="${k}" aria-pressed="${g[k]}"><span class="vh">${esc(g.name)}: </span>${label}</button>`;
  function giftsPage(p) {
    const piles = p.even && p.even.gap > 0 ? `<p class="note-line">${esc(p.even.least)} has ${plural(p.even.gap, 'present', 'presents')} fewer than ${esc(p.even.most)}.</p>` : p.even ? '<p class="note-line">The piles are even.</p>' : '';
    const people = p.people.map((per) => `<section class="section"><div class="section-title"><h2>${esc(per.name)}</h2><span class="tag">${plural(per.count, 'present', 'presents')} · ${per.wrapped} wrapped</span></div>
      <ul class="list">${per.gifts.map((g) => `<li class="grow-row"><button type="button" class="item" data-act="gift" data-id="${g.id}"><span class="grow"><span class="t">${esc(g.name)}</span><span class="s${g.spot ? '' : ' missing'}">${esc(g.spot || 'No hiding place written down')}${g.o ? ' · fetched' : ''}</span></span></button>${tick(g, 'w', 'Wrapped')}</li>`).join('')}</ul></section>`).join('');
    return `${ribbon()}<div class="g-head"><h1>${esc(state.doc.title)}</h1><p class="sub">${plural(p.count, 'present', 'presents')} · ${p.wrapped} wrapped · ${plural(p.spots.filter((s) => s.known).length, 'hiding place', 'hiding places')}</p></div>
      ${piles}
      ${people}
      ${p.count < Core.LIMITS.gifts ? '<div class="addbar"><button type="button" class="btn" data-act="gift">Add a present</button></div>' : ''}`;
  }

  function wrapPage(p) {
    const row = (g, k, label) => `<li class="grow-row"><div class="item"><div class="grow"><div class="t">${esc(g.name)}</div><div class="s">For ${esc(g.who)}${g.spot ? ` · ${esc(g.spot)}` : ''}</div></div></div>${tick(g, k, label)}</li>`;
    const stand = p.ready ? '<div class="card stand ok"><p class="k">Done</p><p class="what">Everything is wrapped and labelled.</p></div>'
      : `<div class="card stand"><p class="k">Still to do</p><p class="what num">${p.toWrap.length} to wrap${p.toTag.length ? ` · ${p.toTag.length} to label` : ''}</p><p class="how">${p.wrapped} of ${p.count} wrapped.</p></div>`;
    return `${ribbon()}<div class="g-head"><h1>Wrapping</h1><p class="sub">What still needs paper, and a name on it.</p></div>
      ${stand}
      ${p.toWrap.length ? `<section class="section first"><h2>To wrap</h2><ul class="list">${p.toWrap.map((g) => row(g, 'w', 'Wrapped')).join('')}</ul></section>` : ''}
      ${p.toTag.length ? `<section class="section${p.toWrap.length ? '' : ' first'}"><h2>Wrapped, but whose is it?</h2><p class="muted">Wrapped presents all look the same by Christmas Eve. Put a name on each.</p><ul class="list">${p.toTag.map((g) => row(g, 't', 'Labelled')).join('')}</ul></section>` : ''}`;
  }

  function fetchPage(p) {
    const stand = p.allOut ? '<div class="card stand ok"><p class="k">All out</p><p class="what">Nothing left in a hiding place.</p></div>'
      : `<div class="card stand"><p class="k">Still hidden</p><p class="what num">${plural(p.left.length, 'present', 'presents')}</p><p class="how">${p.out} of ${p.count} fetched.${p.nowhere ? ` ${plural(p.nowhere, 'has', 'have')} no hiding place written down.` : ''}</p></div>`;
    const spots = p.spots.filter((s) => s.left.length).map((s) => `<section class="section"><div class="section-title"><h2>${esc(s.name)}</h2><span class="tag">${plural(s.left.length, 'present', 'presents')}</span></div>
      <ul class="list">${s.left.map((g) => `<li class="grow-row"><div class="item"><div class="grow"><div class="t">${esc(g.name)}</div><div class="s">For ${esc(g.who)}${g.w ? '' : ' · not wrapped yet'}</div></div></div>${tick(g, 'o', 'Got it')}</li>`).join('')}</ul></section>`).join('');
    const done = p.gifts.filter((g) => g.o);
    return `${ribbon()}<div class="g-head"><h1>Fetch them</h1><p class="sub">One hiding place at a time. Tick as you go.</p></div>
      ${stand}${spots}
      ${done.length ? `<section class="section"><h2>Fetched</h2><ul class="list">${done.map((g) => `<li class="grow-row"><div class="item"><div class="grow"><div class="t">${esc(g.name)}</div><div class="s">For ${esc(g.who)}</div></div></div>${tick(g, 'o', 'Got it')}</li>`).join('')}</ul></section>` : ''}`;
  }

  function morePage() {
    const share = state.demo ? '<p class="muted">The example can’t be put on a link.</p>'
      : state.share
        ? `<p class="muted">Send this link to the one other person who is in on it. Anyone with it can read the list and change it - so not the family chat.</p>
           <code class="linkbox" id="linkbox">${esc(linkUrl())}</code>
           <div class="btn-row"><button type="button" class="btn" data-act="copy-link">Copy the link</button>${navigator.share ? '<button type="button" class="btn ghost" data-act="send-link">Send it</button>' : ''}<button type="button" class="btn danger" data-act="unshare">Switch the link off</button></div>`
        : `<p class="muted">Right now the list lives on this phone. Put it on a link and the other person hiding things sees the same list, on their phone. No account.</p>
           <div class="btn-row"><button type="button" class="btn" data-act="share"${state.busy ? ' disabled' : ''}>Put it on a link</button></div>`;
    return `${ribbon()}<div class="g-head"><h1>More</h1></div>
      <section class="section first"><h2>Share it with one person</h2>${share}</section>
      <section class="section"><h2>Its name</h2>
        <form data-form="details">
          <label class="field mt16"><span>What is this list?</span><input class="input" name="title" maxlength="${Core.LIMITS.title}" value="${esc(state.doc.title)}" autocomplete="off"></label>
          <p class="err" id="detailsErr" hidden></p>
          <button type="submit" class="btn ghost">Save</button>
        </form>
      </section>
      ${state.demo ? '' : `<section class="section"><h2>See an example</h2><p class="muted">A made-up household with eleven presents in five hiding places.</p><button type="button" class="btn ghost" data-act="demo">Open the example</button></section>
      <section class="section"><h2>Start again</h2><p class="muted">${state.share ? 'Switch the link off first; then you can clear this phone.' : 'Takes every present off this phone. It can’t be undone.'}</p>${state.share ? '' : '<button type="button" class="btn danger" data-act="wipe">Start again</button>'}</section>`}
      <section class="section"><h2>What this keeps</h2>
        <p class="muted">For each present: what it is, a first name, where it is hidden and three ticks. Until you put it on a link, all of it stays on this phone. A list on a link is kept on our server so the other phone can open it, and deleted 60 days after it was last changed - or at once when you switch the link off. No email, no account, no AI, and nothing about who opened it.</p>
        <p class="muted">There is no lock on it. Anyone holding this phone, unlocked, can open the page and read the list.</p>
      </section>`;
  }

  function render() {
    const any = Object.keys(state.doc.gifts).length > 0 || state.demo || Boolean(state.share);
    if (!any) state.tab = 'gifts';
    $('tabbar').hidden = !any;
    $('topnav').hidden = !any;
    for (const b of document.querySelectorAll('[data-act="tab"]')) {
      if (b.dataset.tab === state.tab) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
    }
    if (!any) { main.innerHTML = landing(); return; }
    const p = Core.plan(state.doc);
    if (!p.count && state.tab !== 'more') {
      main.innerHTML = `${ribbon()}<div class="g-head"><h1>${esc(state.doc.title)}</h1></div><p class="empty">Nothing hidden yet.</p><div class="btn-row"><button type="button" class="btn" data-act="gift">Add a present</button></div>`;
      return;
    }
    main.innerHTML = state.tab === 'wrap' ? wrapPage(p) : state.tab === 'fetch' ? fetchPage(p) : state.tab === 'more' ? morePage() : giftsPage(p);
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
  function giftSheet(g) {
    const p = Core.plan(state.doc);
    const last = p.gifts[p.gifts.length - 1];
    const places = [...p.places, ...Core.SPOTS.filter((s) => !p.places.some((x) => Core.fold(x) === Core.fold(s)))].slice(0, 10);
    openSheet(g ? 'Change a present' : 'Add a present', `<h2>${g ? esc(g.name) : 'A present'}</h2>
      <form data-form="gift" data-id="${g ? g.id : ''}">
        <label class="field"><span>What is it?</span><input class="input" name="name" maxlength="${Core.LIMITS.name}" value="${g ? esc(g.name) : ''}" autocomplete="off"></label>
        <label class="field"><span>Who is it for? (a first name)</span><input class="input" name="who" maxlength="${Core.LIMITS.who}" value="${esc(g ? g.who : last ? last.who : '')}" autocomplete="off"></label>
        ${p.names.length ? `<div class="picks">${p.names.map((n, i) => `<button type="button" class="gbtn" data-act="pick" data-field="who" data-i="${i}">${esc(n)}</button>`).join('')}</div>` : ''}
        <label class="field"><span>Where is it hidden?</span><input class="input" name="spot" maxlength="${Core.LIMITS.spot}" value="${g ? esc(g.spot) : ''}" autocomplete="off"></label>
        <div class="picks">${places.map((s, i) => `<button type="button" class="gbtn" data-act="pick" data-field="spot" data-i="${i}">${esc(s)}</button>`).join('')}</div>
        ${g ? '' : '<label class="check"><input type="checkbox" name="w"><span>Already wrapped</span></label>'}
        <p class="err" id="giftErr" hidden></p>
        <button type="submit" class="btn block">${g ? 'Save' : 'Add it'}</button>
        ${g ? `<button type="button" class="btn danger block" data-act="ungift" data-id="${g.id}">Take it off the list</button>` : ''}
      </form>`);
    sheet.dataset.places = JSON.stringify(places);
    sheet.dataset.names = JSON.stringify(p.names);
  }
  async function submitGift(form) {
    const id = form.dataset.id || newId('s');
    const gift = { name: form.elements.name.value, who: form.elements.who.value, spot: form.elements.spot.value };
    if (!form.dataset.id) gift.w = form.elements.w.checked;
    try { Core.act(state.doc, { t: 'gift', id, gift }, ctx()); } catch (e) { showErr('giftErr', e.message); return; }
    hideSheet();
    await change({ t: 'gift', id, gift });
    render();
    toast(form.dataset.id ? 'Saved.' : 'Added.');
  }
  async function submitDetails(form) {
    try { Core.act(state.doc, { t: 'details', title: form.elements.title.value }, ctx()); } catch (e) { showErr('detailsErr', e.message); return; }
    await change({ t: 'details', title: form.elements.title.value });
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
    if (state.share || Object.keys(state.doc.gifts).length) {
      pending = link;
      openSheet('Open this list', `<h2>Open this list?</h2>
        <p>This phone already has a list of its own. Opening this one replaces it here.</p>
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
      state.tab = 'gifts';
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
    state.doc = { ...Core.view(Demo.make()), v: 1 };
    state.tab = 'gifts';
    render();
    main.focus();
  }
  function leaveDemo() {
    if (!state.demo) return;
    state.demo = false;
    state.doc = mine ? mine.doc : readLocal();
    state.share = mine ? mine.share : null;
    mine = null;
    state.tab = 'gifts';
    if (location.hash === '#try') history.replaceState(null, '', location.pathname + location.search);
    render();
  }

  /* ---------------------------------------------------------------- *
   * Taps
   * ---------------------------------------------------------------- */
  const acts = {
    home(e) { e.preventDefault(); closeSheet(); state.tab = 'gifts'; render(); window.scrollTo(0, 0); },
    tab(e, el) { state.tab = el.dataset.tab; render(); window.scrollTo(0, 0); main.focus({ preventScroll: true }); },
    gift(e, el) { giftSheet(el.dataset.id ? Core.giftsOf(state.doc).find((g) => g.id === el.dataset.id) : null); },
    pick(e, el) {
      // A name or a hiding place tapped rather than typed.
      const form = el.closest('form');
      let list = [];
      try { list = JSON.parse(sheet.dataset[el.dataset.field === 'who' ? 'names' : 'places'] || '[]'); } catch (err) { list = []; }
      const v = list[Number(el.dataset.i)];
      if (!form || typeof v !== 'string') return;
      form.elements[el.dataset.field === 'who' ? 'who' : 'spot'].value = v;
    },
    async tick(e, el) {
      const id = el.dataset.id, k = el.dataset.k, on = el.getAttribute('aria-pressed') !== 'true';
      await change({ t: 'tick', id, k, on });
      const again = document.querySelector(`.mk[data-id="${id}"][data-k="${k}"]`);
      if (again) again.focus({ preventScroll: true });
      if (k === 'o' && on && Core.plan(state.doc).allOut) { toast('That’s all of them.'); say('Every present is out of its hiding place.'); }
    },
    close() { pending = null; closeSheet(); },
    async ungift(e, el) { const id = el.dataset.id; hideSheet(); await change({ t: 'ungift', id }); render(); toast('Taken off the list.'); },
    'copy-link'() { copy(linkUrl(), 'Link copied.'); },
    'send-link'() { navigator.share({ title: 'Stashed', url: linkUrl() }).catch(() => {}); },
    share() { startShare(); },
    unshare() {
      openSheet('Switch the link off', `<h2>Switch the link off?</h2><p>The link stops working and the copy on our server is deleted. This phone keeps the list; the other phone keeps what it last saw.</p>
        <button type="button" class="btn danger block" data-act="unshare-yes">Switch it off</button><button type="button" class="btn ghost block" data-act="close">Keep the link</button>`);
    },
    'unshare-yes'() { stopShare(); },
    'take-link'() { const l = pending; pending = null; hideSheet(); if (l) takeLink(l); },
    demo() { closeSheet(); enterDemo(); window.scrollTo(0, 0); },
    'leave-demo'() { leaveDemo(); window.scrollTo(0, 0); },
    wipe() {
      openSheet('Start again', `<h2>Start again?</h2><p>Every present comes off this phone. It can’t be undone.</p>
        <button type="button" class="btn danger block" data-act="wipe-yes">Start again</button><button type="button" class="btn ghost block" data-act="close">Keep it</button>`);
    },
    'wipe-yes'() { ls.del(LIST_KEY); state.doc = blank(); state.tab = 'gifts'; closeSheet(); toast('Cleared.'); },
  };
  document.addEventListener('click', (e) => {
    const el = e.target.closest('[data-act]');
    if (!el) return;
    const fn = acts[el.dataset.act];
    if (fn) fn(e, el);
  });
  const forms = { gift: submitGift, details: submitDetails };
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
  // A list on a link is re-read every 8 seconds while the page is showing.
  setInterval(() => { if (state.share && !state.demo && document.visibilityState === 'visible' && !sheetOpen()) refresh(true); }, 8000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') refresh(true); });
}());
