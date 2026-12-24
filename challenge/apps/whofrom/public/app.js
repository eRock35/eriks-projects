// Whofrom's page. The rules are in whofrom-core.js; this file draws what
// they say and sends taps. A list lives on this phone (localStorage)
// until it is put on a link; a list on a link is read from and written
// to the server, and this phone keeps a copy. See ../CLAUDE.md.
//
// Every URL is relative to BASE, so the app works under any mount. No
// inline script, no on*= handler and no style attribute: clicks come
// through one listener on `data-act`, forms through one on `submit`.
(function () {
  'use strict';
  const Core = window.WhofromCore;
  const Demo = window.WhofromDemo;
  const BASE = location.pathname.replace(/[^/]*$/, '');
  const LIST_KEY = 'whofrom-list-v1';
  const SHARE_KEY = 'whofrom-share-v1';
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
    made: Boolean(ls.get(LIST_KEY)),
    share: (() => { const s = ls.get(SHARE_KEY); return s && Core.isListId(s.id) && Core.isKey(s.key) ? s : null; })(),
    demo: false,
    tab: 'open',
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
  const ctx = () => ({ now: Date.now() });

  /* ---------------------------------------------------------------- *
   * The server (only for a shared list)
   * ---------------------------------------------------------------- */
  async function api(method, url, body) {
    const headers = {};
    if (state.share) headers['X-Whofrom-Link'] = state.share.key;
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
    if (state.demo) return '<p class="ribbon">This is an example - a made-up Christmas morning. Tap anything; nothing is saved. <button type="button" class="link-btn" data-act="leave-demo">Back to your own list</button></p>';
    if (state.share) return '<p class="ribbon">On a link: two of you can note presents at once.</p>';
    return '';
  }

  function landing() {
    return `<section class="hero">
      <h1>“Who was that one from?”</h1>
      <p class="lede">Christmas morning: paper everywhere, tags in the bin, and by lunchtime nobody knows who gave the walkie-talkies. Note each present as it is opened - who opened it, what it was, who it was from - in about five seconds. Afterwards there is a list of thank-yous to write, with a start for each.</p>
      <div class="btn-row">
        <button type="button" class="btn" data-act="setup">Start a list</button>
        <button type="button" class="btn ghost" data-act="demo">See an example</button>
      </div>
    </section>
    <section class="section">
      <h2>How it works</h2>
      <ol class="steps">
        <li><span class="n">1</span><div><h3>Note it as it’s opened</h3><p class="muted mb0">Names you have used come back as buttons, so most presents are three taps and a few letters.</p></div></li>
        <li><span class="n">2</span><div><h3>See the thank-yous</h3><p class="muted mb0">One note for each person who gave: “Mia to Grandma Jo - the scooter and the dinosaur book”.</p></div></li>
        <li><span class="n">3</span><div><h3>Tick them off</h3><p class="muted mb0">Copy a start for each note, write it your way, and tick it when it is sent.</p></div></li>
      </ol>
    </section>
    <section class="section">
      <p class="muted small">Free, no sign-in, no AI. First names only. The list stays on this phone unless you put it on a link. Works for a birthday too.</p>
    </section>`;
  }

  let names = [], givers = []; // the chips on the page, read back by index
  const chips = (list, field) => (list.length ? `<div class="picks">${list.map((n, i) => `<button type="button" class="gbtn" data-act="pick" data-f="${field}" data-i="${i}">${esc(n)}</button>`).join('')}</div>` : '');
  function openPage(p) {
    names = p.names.slice(0, 10); givers = p.from.slice(0, 14);
    const people = p.people.map((per) => `<section class="section"><div class="section-title"><h2>${esc(per.name)}</h2><span class="tag num">${per.gifts.length}</span></div>
        <ul class="list">${per.gifts.map((g) => `<li><button type="button" class="item" data-act="gift" data-id="${g.id}"><span class="grow"><span class="t">${esc(g.what)}</span><span class="s">from ${esc(g.from)}${g.th ? ' · thanked' : ''}</span></span><span class="far muted small">Change</span></button></li>`).join('')}</ul></section>`).join('');
    return `${ribbon()}<div class="g-head"><h1>${esc(state.doc.title)}</h1><p class="sub">${plural(p.count, 'present', 'presents')} noted${p.count ? ` · ${plural(p.left, 'thank-you', 'thank-yous')} to write` : ''}</p></div>
      ${p.full ? '<p class="muted">That is 200 presents - as many as a list holds.</p>' : `<form data-form="gift" class="card quick">
        <label class="field"><span>Who’s opening?</span><input class="input" name="to" maxlength="${Core.LIMITS.who}" autocomplete="off" autocapitalize="words"></label>
        ${chips(names, 'to')}
        <label class="field"><span>What is it?</span><input class="input" name="what" maxlength="${Core.LIMITS.what}" autocomplete="off"></label>
        <label class="field"><span>Who’s it from?</span><input class="input" name="from" maxlength="${Core.LIMITS.who}" autocomplete="off" autocapitalize="words"></label>
        ${chips(givers, 'from')}
        <p class="err" id="giftErr" hidden></p>
        <button type="submit" class="btn block">Note it</button>
      </form>`}
      ${people || '<p class="empty">Nothing noted yet. The first present is the slow one: after that the names are buttons.</p>'}`;
  }

  let notesNow = []; // the notes on the page, read back by index
  function thanksPage(p) {
    notesNow = p.notes;
    const stand = !p.notes.length ? ''
      : p.allDone ? `<div class="card stand ok"><p class="what">Every thank-you is written.</p><p class="how">${plural(p.notes.length, 'note', 'notes')} for ${plural(p.count, 'present', 'presents')}.</p></div>`
        : `<div class="card stand"><p class="k">Thank-yous written</p><p class="what num">${p.written} of ${p.notes.length}</p><p class="how">${plural(p.left, 'note', 'notes')} still to write, to ${plural(p.givers.filter((g) => g.left).length, 'person', 'people')}.</p></div>`;
    const groups = p.givers.map((gv) => `<section class="section"><div class="section-title"><h2>${esc(gv.name)}</h2><span class="tag${gv.left ? ' short' : ''}">${gv.left ? `${gv.left} to write` : 'done'}</span></div>
        <ul class="list">${gv.notes.map((n) => { const i = p.notes.indexOf(n); return `<li class="tn"><div class="grow"><div class="t">From ${esc(n.to)}</div><div class="s">${esc(Core.listed(n.gifts.map((g) => g.what)))}</div></div>
          <div class="tn-acts"><button type="button" class="btn small ghost" data-act="note" data-i="${i}"><span class="vh">${esc(n.to)} to ${esc(n.from)}: </span>Note</button><button type="button" class="mk" data-act="thanks" data-i="${i}" aria-pressed="${n.done}"><span class="vh">${esc(n.to)} to ${esc(n.from)}: </span>${n.done ? 'Sent' : 'Not yet'}</button></div></li>`; }).join('')}</ul></section>`).join('');
    return `${ribbon()}<div class="g-head"><h1>Thank-yous</h1><p class="sub">One note from each person to everyone who gave them something.</p></div>
      ${stand}
      ${groups || '<p class="empty">Note some presents first; the thank-yous to write appear here.</p>'}`;
  }

  function morePage(p) {
    const share = state.demo ? '<p class="muted">The example can’t be put on a link.</p>'
      : state.share
        ? `<p class="muted">Send this to the other grown-up taking notes. Anyone with it can read the list and change it.</p>
           <code class="linkbox" id="linkbox">${esc(linkUrl())}</code>
           <div class="btn-row"><button type="button" class="btn" data-act="copy-link">Copy the link</button>${navigator.share ? '<button type="button" class="btn ghost" data-act="send-link">Send it</button>' : ''}<button type="button" class="btn danger" data-act="unshare">Switch the link off</button></div>`
        : `<p class="muted">Right now the list lives on this phone. Put it on a link and someone else can note presents too - one of you by the tree, one on the sofa. No account.</p>
           <div class="btn-row"><button type="button" class="btn" data-act="share"${state.busy ? ' disabled' : ''}>Put the list on a link</button></div>`;
    return `${ribbon()}<div class="g-head"><h1>More</h1></div>
      <section class="section first"><h2>Two of you noting</h2>${share}</section>
      <section class="section"><h2>The list</h2>
        <form data-form="details">
          <label class="field mt16"><span>Its name</span><input class="input" name="title" maxlength="${Core.LIMITS.title}" value="${esc(state.doc.title)}" autocomplete="off"></label>
          <p class="err" id="detailsErr" hidden></p>
          <button type="submit" class="btn ghost">Save</button>
        </form>
      </section>
      <section class="section"><h2>All of it, in words</h2><p class="muted">Who gave whom what, to paste somewhere you will find it next year.</p><button type="button" class="btn ghost" data-act="copy-all"${p.count ? '' : ' disabled'}>Copy the whole list</button></section>
      ${state.demo ? '' : `<section class="section"><h2>See an example</h2><p class="muted">A made-up Christmas morning: thirteen presents, twelve thank-yous, three written.</p><button type="button" class="btn ghost" data-act="demo">Open the example</button></section>
      <section class="section"><h2>Start again</h2><p class="muted">${state.share ? 'Switch the link off first; then you can clear this phone.' : 'Takes the list off this phone. It can’t be undone.'}</p>${state.share ? '' : '<button type="button" class="btn danger" data-act="wipe">Start again</button>'}</section>`}
      <section class="section"><h2>What this keeps</h2>
        <p class="muted">The list’s name and, for each present: what it was, who opened it, who it was from and whether it has been thanked for. Until you put it on a link, all of it stays on this phone. A list on a link is kept on our server so the link works, and deleted 90 days after it was last changed - or at once when you switch the link off. No email, no account, no AI, and nothing about who opened it.</p>
        <p class="muted">The start for each note is a fixed sentence with your words dropped in. Nobody wrote it for you, and it sends nothing: you copy it, make it yours and send it yourself.</p>
      </section>`;
  }

  function render() {
    const any = state.made || state.demo || Boolean(state.share);
    if (!any) state.tab = 'open';
    $('tabbar').hidden = !any;
    $('topnav').hidden = !any;
    for (const b of document.querySelectorAll('[data-act="tab"]')) {
      if (b.dataset.tab === state.tab) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
    }
    if (!any) { main.innerHTML = landing(); return; }
    const p = Core.plan(state.doc);
    if (state.tab === 'open') {
      // Redrawing must not eat a present that is half typed.
      const form = main.querySelector('form[data-form="gift"]');
      const keep = form ? { to: form.elements.to.value, what: form.elements.what.value, from: form.elements.from.value, focus: document.activeElement && document.activeElement.form === form ? document.activeElement.name : '' } : null;
      main.innerHTML = openPage(p);
      const again = main.querySelector('form[data-form="gift"]');
      if (again) {
        if (keep) { again.elements.to.value = keep.to; again.elements.what.value = keep.what; again.elements.from.value = keep.from; if (keep.focus && again.elements[keep.focus]) again.elements[keep.focus].focus(); }
        else if (p.last) again.elements.to.value = p.last.to;
      }
      return;
    }
    main.innerHTML = state.tab === 'thanks' ? thanksPage(p) : morePage(p);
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
  /** The quick form: note it, keep who is opening, and go back to "what". */
  async function submitGift(form) {
    const action = { t: 'gift', id: newId('w'), gift: { what: form.elements.what.value, to: form.elements.to.value, from: form.elements.from.value } };
    try { Core.act(state.doc, action, ctx()); } catch (e) { showErr('giftErr', e.message); return; }
    form.elements.what.value = ''; form.elements.from.value = '';
    await change(action);
    const f = main.querySelector('form[data-form="gift"]');
    if (f) f.elements.what.focus();
    toast('Noted.');
    say(`Noted: ${action.gift.what}.`);
  }
  function editSheet(g) {
    if (!g) return;
    openSheet('Change it', `<h2>Change it</h2>
      <form data-form="edit" data-id="${g.id}">
        <label class="field"><span>What it was</span><input class="input" name="what" maxlength="${Core.LIMITS.what}" value="${esc(g.what)}" autocomplete="off"></label>
        <label class="field"><span>Who opened it</span><input class="input" name="to" maxlength="${Core.LIMITS.who}" value="${esc(g.to)}" autocomplete="off"></label>
        <label class="field"><span>Who it was from</span><input class="input" name="from" maxlength="${Core.LIMITS.who}" value="${esc(g.from)}" autocomplete="off"></label>
        <p class="err" id="editErr" hidden></p>
        <button type="submit" class="btn block">Save</button>
      </form>
      <button type="button" class="btn ghost block" data-act="thank" data-id="${g.id}" data-on="${g.th ? '0' : '1'}">${g.th ? 'Not thanked for after all' : 'Thanked for this one'}</button>
      <button type="button" class="btn danger block" data-act="ungift" data-id="${g.id}">Take it off the list</button>`);
  }
  async function submitEdit(form) {
    const action = { t: 'gift', id: form.dataset.id, gift: { what: form.elements.what.value, to: form.elements.to.value, from: form.elements.from.value } };
    try { Core.act(state.doc, action, ctx()); } catch (e) { showErr('editErr', e.message); return; }
    hideSheet();
    await change(action);
    render();
    toast('Saved.');
  }
  async function submitDetails(form) {
    const action = { t: 'details', title: form.elements.title.value };
    try { Core.act(state.doc, action, ctx()); } catch (e) { showErr('detailsErr', e.message); return; }
    await change(action);
    render();
    toast('Saved.');
  }
  function noteSheet(n) {
    if (!n) return;
    openSheet('A start for the note', `<h2>A start for the note</h2>
      <div class="pre" id="notetext">${esc(Core.noteText(n))}</div>
      <p class="muted small">A start, not the note: say what they will do with it. Copy it into a card, a message or an email.</p>
      <button type="button" class="btn block" data-act="copy-note">Copy it</button>`);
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
    if (state.share || (state.made && Object.keys(state.doc.gifts).length)) {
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
      state.tab = 'open';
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
    state.tab = 'open';
    render();
    main.focus();
  }
  function leaveDemo() {
    if (!state.demo) return;
    state.demo = false;
    state.doc = mine ? mine.doc : readLocal();
    state.share = mine ? mine.share : null;
    mine = null;
    state.tab = 'open';
    if (location.hash === '#try') history.replaceState(null, '', location.pathname + location.search);
    render();
  }

  /* ---------------------------------------------------------------- *
   * Taps
   * ---------------------------------------------------------------- */
  const acts = {
    home(e) { e.preventDefault(); closeSheet(); state.tab = 'open'; render(); window.scrollTo(0, 0); },
    tab(e, el) { state.tab = el.dataset.tab; render(); window.scrollTo(0, 0); main.focus({ preventScroll: true }); },
    setup() { save(); state.tab = 'open'; render(); window.scrollTo(0, 0); const f = main.querySelector('input[name="to"]'); if (f) f.focus(); },
    pick(e, el) {
      const list = el.dataset.f === 'to' ? names : givers;
      const form = main.querySelector('form[data-form="gift"]');
      const s = list[Number(el.dataset.i)];
      if (!form || !s) return;
      form.elements[el.dataset.f === 'to' ? 'to' : 'from'].value = s;
      // The next empty box is where the thumb goes.
      const next = !form.elements.what.value ? form.elements.what : !form.elements.from.value ? form.elements.from : null;
      if (next) next.focus();
    },
    gift(e, el) { editSheet(Core.giftsOf(state.doc).find((g) => g.id === el.dataset.id)); },
    async thank(e, el) { const id = el.dataset.id, on = el.dataset.on === '1'; hideSheet(); await change({ t: 'thank', id, on }); render(); toast(on ? 'Ticked.' : 'Unticked.'); },
    async ungift(e, el) { const id = el.dataset.id; hideSheet(); await change({ t: 'ungift', id }); render(); toast('Taken off.'); },
    async thanks(e, el) {
      const n = notesNow[Number(el.dataset.i)];
      if (!n) return;
      await change({ t: 'thanks', to: n.to, from: n.from, on: !n.done });
      say(`${n.to} to ${n.from}: ${n.done ? 'not sent' : 'sent'}.`);
    },
    note(e, el) { noteSheet(notesNow[Number(el.dataset.i)]); },
    'copy-note'() { const el = $('notetext'); if (el) copy(el.textContent, 'Copied.'); },
    'copy-all'() { copy(Core.sayText(state.doc), 'Copied.'); },
    close() { pending = null; closeSheet(); },
    'copy-link'() { copy(linkUrl(), 'Link copied.'); },
    'send-link'() { navigator.share({ title: state.doc.title, text: `${state.doc.title} - who gave what`, url: linkUrl() }).catch(() => {}); },
    share() { startShare(); },
    unshare() {
      openSheet('Switch the link off', `<h2>Switch the link off?</h2><p>The link stops working for everyone and the copy on our server is deleted. This phone keeps the list.</p>
        <button type="button" class="btn danger block" data-act="unshare-yes">Switch it off</button><button type="button" class="btn ghost block" data-act="close">Keep the link</button>`);
    },
    'unshare-yes'() { stopShare(); },
    'take-link'() { const l = pending; pending = null; hideSheet(); if (l) takeLink(l); },
    demo() { closeSheet(); enterDemo(); window.scrollTo(0, 0); },
    'leave-demo'() { leaveDemo(); window.scrollTo(0, 0); },
    wipe() {
      openSheet('Start again', `<h2>Start again?</h2><p>The list comes off this phone. It can’t be undone.</p>
        <button type="button" class="btn danger block" data-act="wipe-yes">Start again</button><button type="button" class="btn ghost block" data-act="close">Keep it</button>`);
    },
    'wipe-yes'() { ls.del(LIST_KEY); state.doc = blank(); state.made = false; state.tab = 'open'; closeSheet(); toast('Cleared.'); },
  };
  document.addEventListener('click', (e) => {
    const el = e.target.closest('[data-act]');
    if (!el) return;
    const fn = acts[el.dataset.act];
    if (fn) fn(e, el);
  });
  const forms = { gift: submitGift, edit: submitEdit, details: submitDetails };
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
  // A list on a link is re-read every 8 seconds while the page is showing:
  // two people are noting at once.
  setInterval(() => { if (state.share && !state.demo && document.visibilityState === 'visible' && !sheetOpen() && state.tab !== 'more') refresh(true); }, 8000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') refresh(true); });
}());
