// Platter's page. The rules are in platter-core.js; this file draws what
// they say and sends taps. A dinner lives on this phone (localStorage)
// until it is put on a link; a dinner on a link is read from and written
// to the server, and this phone keeps a copy. See ../CLAUDE.md.
//
// Every URL is relative to BASE, so the app works under any mount. No
// inline script, no on*= handler and no style attribute: clicks come
// through one listener on `data-act`, forms through one on `submit`.
(function () {
  'use strict';
  const Core = window.PlatterCore;
  const Demo = window.PlatterDemo;
  const BASE = location.pathname.replace(/[^/]*$/, '');
  const LIST_KEY = 'platter-list-v1';
  const SHARE_KEY = 'platter-share-v1';
  const ME_KEY = 'platter-me-v1';   // the first name this phone last typed, to save typing it again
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
  const blank = () => ({ id: '', title: 'Dinner', v: 0, want: Core.wantOf({}), dishes: {} });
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
    tab: 'table',
    busy: false,
  };
  let mine = null; // this phone's own dinner, set aside while the example is open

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
    if (state.share) headers['X-Platter-Link'] = state.share.key;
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
   *  shows at once, then - for a dinner on a link - on the server, whose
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
        if (state.share !== sh) return true; // the answer is for a dinner this page no longer shows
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
    if (state.demo) return '<p class="ribbon">This is an example - a made-up Christmas dinner. Tap anything; nothing is saved. <button type="button" class="link-btn" data-act="leave-demo">Back to your own dinner</button></p>';
    if (state.share) return '<p class="ribbon">On a link: everyone with the link sees the same table and can add what they’re bringing.</p>';
    return '';
  }

  function landing() {
    return `<section class="hero">
      <h1>Who’s bringing what?</h1>
      <p class="lede">Say how many mains, sides and desserts you’re hoping for and send one link. Everyone adds what they’re bringing. Platter shows what’s still missing, who has doubled up - and whether there is anything the vegetarian can actually eat.</p>
      <div class="btn-row">
        <button type="button" class="btn" data-act="setup">Plan a dinner</button>
        <button type="button" class="btn ghost" data-act="demo">See an example</button>
      </div>
    </section>
    <section class="section">
      <h2>How it works</h2>
      <ol class="steps">
        <li><span class="n">1</span><div><h3>Say what you’re hoping for</h3><p class="muted mb0">Three mains, five sides, three desserts, someone on drinks.</p></div></li>
        <li><span class="n">2</span><div><h3>Send the link</h3><p class="muted mb0">Each person adds their dish, its course, and whether it’s vegetarian, vegan, gluten-free or has nuts in.</p></div></li>
        <li><span class="n">3</span><div><h3>See the gaps before the day</h3><p class="muted mb0">“Still needed: 1 dessert.” “Roast potatoes: Sam and Leo.” “No vegetarian main yet.”</p></div></li>
      </ol>
    </section>
    <section class="section">
      <p class="muted small">Free, no sign-in, no AI. First names only. The plan stays on this phone unless you put it on a link. The ticks about who can eat what are what the cook said - if an allergy is serious, ask them.</p>
    </section>`;
  }

  const tags = (d) => Core.TAGS.filter((t) => d[t.id] && !(t.id === 'veg' && d.vgn)).map((t) => `<span class="chip ${t.id === 'nuts' ? 's-wait' : 's-met'}">${t.label}</span>`).join('');
  const dishRow = (d, withCourse) => `<li><button type="button" class="item" data-act="dish" data-id="${d.id}"><span class="grow"><span class="t">${esc(d.name)}</span><span class="s">${withCourse ? esc(Core.courseOf(d.course).label) : esc(d.who)}${d.doubled ? ' · also being brought by someone else' : ''}</span>${tags(d) ? `<span class="chips">${tags(d)}</span>` : ''}</span></button></li>`;
  function tablePage(p) {
    const notes = []; // each line is built from escaped names
    if (p.short) notes.push(`Still needed: ${p.gaps.map((c) => `${c.short} ${c.short === 1 ? c.one : c.label.toLowerCase().replace(/^nibbles and /, '')}`).join(', ')}.`);
    for (const g of p.doubles) notes.push(`${esc(g.name)}: ${esc([...new Set(g.who)].join(' and '))} are both bringing it.`);
    if (p.mains && !p.vegMain) notes.push('No vegetarian main yet.');
    if (p.eats.nuts.length) notes.push(`Contains nuts: ${p.eats.nuts.map(esc).join(', ')}.`);
    const stand = !p.count && !p.wanted ? ''
      : p.sorted && !p.doubles.length && (p.vegMain || !p.mains) ? `<div class="card stand ok"><p class="k">All sorted</p><p class="what">Every course is covered.</p><p class="how">${plural(p.count, 'dish', 'dishes')} from ${plural(p.people.length, 'person', 'people')}.</p></div>`
        : `<div class="card stand"><p class="k">${plural(p.count, 'dish', 'dishes')} so far${p.wanted ? ` of ${p.wanted} hoped for` : ''}</p><ul class="fixes">${notes.map((line) => `<li>${line}</li>`).join('') || '<li>Nothing missing that you asked for.</li>'}</ul></div>`;
    const courses = p.courses.filter((c) => c.dishes.length || c.want).map((c) => `<section class="section"><div class="section-title"><h2>${c.label}</h2><span class="tag${c.short ? ' short' : ''}">${c.want ? `${c.have} of ${c.want}` : `${c.have}`}</span></div>
      ${c.dishes.length ? `<ul class="list">${c.dishes.map((d) => dishRow(d, false)).join('')}</ul>` : ''}
      ${c.short ? `<p class="gap">${c.short} more ${c.short === 1 ? 'needed' : 'needed'} <button type="button" class="btn small ghost" data-act="dish" data-course="${c.id}">I’ll bring one</button></p>` : ''}</section>`).join('');
    const eats = p.eats.of ? `<section class="section"><h2>Who can eat what</h2><ul class="tally"><li><span class="n num">${p.eats.veg}</span><span class="l">vegetarian</span></li><li><span class="n num">${p.eats.vgn}</span><span class="l">vegan</span></li><li><span class="n num">${p.eats.gf}</span><span class="l">gluten-free</span></li></ul><p class="muted small mt8">Of ${plural(p.eats.of, 'dish', 'dishes')}, not counting drinks - as each cook ticked them.</p></section>` : '';
    return `${ribbon()}<div class="g-head"><h1>${esc(state.doc.title)}</h1><p class="sub">Who’s bringing what</p></div>
      ${stand}
      <div class="addbar"><button type="button" class="btn" data-act="dish">Add a dish</button>${p.count ? '<button type="button" class="btn ghost" data-act="copy-plan">Copy the list</button>' : ''}</div>
      ${courses || '<p class="empty">Nothing yet. Say what you’re hoping for under More, or add the first dish.</p>'}
      ${eats}`;
  }

  function peoplePage(p) {
    const rows = p.people.map((per) => `<section class="section"><div class="section-title"><h2>${esc(per.name)}</h2><span class="tag">${plural(per.dishes.length, 'dish', 'dishes')}</span></div><ul class="list">${per.dishes.map((d) => dishRow(d, true)).join('')}</ul></section>`).join('');
    return `${ribbon()}<div class="g-head"><h1>Who’s bringing</h1><p class="sub">${plural(p.people.length, 'person', 'people')} · ${plural(p.count, 'dish', 'dishes')}</p></div>
      ${rows || '<p class="empty">Nobody has added anything yet.</p>'}
      <div class="addbar"><button type="button" class="btn" data-act="dish">Add a dish</button></div>`;
  }

  function morePage(p) {
    const share = state.demo ? '<p class="muted">The example can’t be put on a link.</p>'
      : state.share
        ? `<p class="muted">Send this to everyone who is coming. Anyone with it can add a dish, and change or remove any dish - it is a shared list between people who know each other, not a sign-up form.</p>
           <code class="linkbox" id="linkbox">${esc(linkUrl())}</code>
           <div class="btn-row"><button type="button" class="btn" data-act="copy-link">Copy the link</button>${navigator.share ? '<button type="button" class="btn ghost" data-act="send-link">Send it</button>' : ''}<button type="button" class="btn danger" data-act="unshare">Switch the link off</button></div>`
        : `<p class="muted">Right now the plan lives on this phone. Put it on a link and everyone adds their own dish from their own phone. No account.</p>
           <div class="btn-row"><button type="button" class="btn" data-act="share"${state.busy ? ' disabled' : ''}>Put it on a link</button></div>`;
    const want = Core.COURSES.map((c) => `<label class="field"><span>${c.label}</span><select class="input" name="${c.id}">${Array.from({ length: Core.LIMITS.want + 1 }, (_, n) => `<option value="${n}"${p.want[c.id] === n ? ' selected' : ''}>${n === 0 ? 'Not asking' : n}</option>`).join('')}</select></label>`).join('');
    return `${ribbon()}<div class="g-head"><h1>More</h1></div>
      <section class="section first"><h2>Send it round</h2>${share}</section>
      <section class="section"><h2>What you’re hoping for</h2><p class="muted">How many dishes of each course. The table shows what is still missing.</p>
        <form data-form="want"><div class="two">${want}</div><p class="err" id="wantErr" hidden></p><button type="submit" class="btn ghost">Save</button></form>
      </section>
      <section class="section"><h2>Its name</h2>
        <form data-form="details">
          <label class="field mt16"><span>What is the occasion?</span><input class="input" name="title" maxlength="${Core.LIMITS.title}" value="${esc(state.doc.title)}" autocomplete="off"></label>
          <p class="err" id="detailsErr" hidden></p>
          <button type="submit" class="btn ghost">Save</button>
        </form>
      </section>
      ${state.demo ? '' : `<section class="section"><h2>See an example</h2><p class="muted">A made-up Christmas dinner, part-way through being organised.</p><button type="button" class="btn ghost" data-act="demo">Open the example</button></section>
      <section class="section"><h2>Start again</h2><p class="muted">${state.share ? 'Switch the link off first; then you can clear this phone.' : 'Takes the dinner off this phone. It can’t be undone.'}</p>${state.share ? '' : '<button type="button" class="btn danger" data-act="wipe">Start again</button>'}</section>`}
      <section class="section"><h2>What this keeps</h2>
        <p class="muted">The occasion’s name, how many of each course you’re hoping for, and for each dish: what it is, a first name, its course and four ticks. Until you put it on a link, all of it stays on this phone. A dinner on a link is kept on our server so everyone can open it, and deleted 60 days after it was last changed - or at once when you switch the link off. No email, no account, no AI, and nothing about who opened it.</p>
        <p class="muted">“Vegetarian”, “vegan”, “gluten-free” and “contains nuts” are what the person bringing the dish ticked. Platter does not check them. If an allergy is serious, ask the cook.</p>
      </section>`;
  }

  function render() {
    const any = state.made || state.demo || Boolean(state.share);
    if (!any) state.tab = 'table';
    $('tabbar').hidden = !any;
    $('topnav').hidden = !any;
    for (const b of document.querySelectorAll('[data-act="tab"]')) {
      if (b.dataset.tab === state.tab) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
    }
    if (!any) { main.innerHTML = landing(); return; }
    const p = Core.plan(state.doc);
    main.innerHTML = state.tab === 'people' ? peoplePage(p) : state.tab === 'more' ? morePage(p) : tablePage(p);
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
  function dishSheet(d, course) {
    const me = typeof ls.get(ME_KEY) === 'string' ? ls.get(ME_KEY) : '';
    const cur = d ? d.course : Core.courseOf(course) ? course : 'side';
    openSheet(d ? 'Change a dish' : 'Add a dish', `<h2>${d ? esc(d.name) : 'What are you bringing?'}</h2>
      <form data-form="dish" data-id="${d ? d.id : ''}">
        <label class="field"><span>The dish</span><input class="input" name="name" maxlength="${Core.LIMITS.name}" value="${d ? esc(d.name) : ''}" autocomplete="off" placeholder="Roast potatoes"></label>
        <div class="two">
          <label class="field"><span>Who’s bringing it? (first name)</span><input class="input" name="who" maxlength="${Core.LIMITS.who}" value="${esc(d ? d.who : me)}" autocomplete="off"></label>
          <label class="field"><span>Course</span><select class="input" name="course">${Core.COURSES.map((c) => `<option value="${c.id}"${cur === c.id ? ' selected' : ''}>${c.label}</option>`).join('')}</select></label>
        </div>
        ${Core.TAGS.map((t) => `<label class="check"><input type="checkbox" name="${t.id}"${d && d[t.id] ? ' checked' : ''}><span>${t.label}</span></label>`).join('')}
        <p class="err" id="dishErr" hidden></p>
        <button type="submit" class="btn block">${d ? 'Save' : 'Add it'}</button>
        ${d ? `<button type="button" class="btn danger block" data-act="undish" data-id="${d.id}">Not bringing it any more</button>` : ''}
      </form>`);
  }
  async function submitDish(form) {
    const id = form.dataset.id || newId('p');
    const dish = { name: form.elements.name.value, who: form.elements.who.value, course: form.elements.course.value };
    for (const t of Core.TAGS) dish[t.id] = form.elements[t.id].checked;
    try { Core.act(state.doc, { t: 'dish', id, dish }, ctx()); } catch (e) { showErr('dishErr', e.message); return; }
    if (!state.demo) ls.set(ME_KEY, Core.tidy(dish.who));
    hideSheet();
    await change({ t: 'dish', id, dish });
    render();
    toast(form.dataset.id ? 'Saved.' : 'Added. Thank you.');
  }
  async function submitWant(form) {
    const want = {};
    for (const c of Core.COURSES) want[c.id] = Number(form.elements[c.id].value);
    try { Core.act(state.doc, { t: 'want', want }, ctx()); } catch (e) { showErr('wantErr', e.message); return; }
    await change({ t: 'want', want });
    state.tab = 'table'; render(); window.scrollTo(0, 0);
    toast('Saved.');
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
    if (state.share || (state.made && Object.keys(state.doc.dishes).length)) {
      pending = link;
      openSheet('Open this dinner', `<h2>Open this dinner?</h2>
        <p>This phone already has a dinner of its own. Opening this one replaces it here.</p>
        <button type="button" class="btn block" data-act="take-link">Open this dinner</button>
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
      state.tab = 'table';
      toast('Dinner opened. Add what you’re bringing.');
    } catch (e) {
      state.share = was;
      toast(e.code === 'gone' ? 'That link doesn’t open a dinner any more.' : e.message);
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
    state.tab = 'table';
    render();
    main.focus();
  }
  function leaveDemo() {
    if (!state.demo) return;
    state.demo = false;
    state.doc = mine ? mine.doc : readLocal();
    state.share = mine ? mine.share : null;
    mine = null;
    state.tab = 'table';
    if (location.hash === '#try') history.replaceState(null, '', location.pathname + location.search);
    render();
  }

  /* ---------------------------------------------------------------- *
   * Taps
   * ---------------------------------------------------------------- */
  const acts = {
    home(e) { e.preventDefault(); closeSheet(); state.tab = 'table'; render(); window.scrollTo(0, 0); },
    tab(e, el) { state.tab = el.dataset.tab; render(); window.scrollTo(0, 0); main.focus({ preventScroll: true }); },
    setup() { save(); state.tab = 'more'; render(); window.scrollTo(0, 0); main.focus({ preventScroll: true }); toast('Start with what you’re hoping for.'); },
    dish(e, el) { dishSheet(el.dataset.id ? Core.dishesOf(state.doc).find((d) => d.id === el.dataset.id) : null, el.dataset.course); },
    close() { pending = null; closeSheet(); },
    async undish(e, el) { const id = el.dataset.id; hideSheet(); await change({ t: 'undish', id }); render(); toast('Taken off the table.'); },
    'copy-plan'() { copy(Core.sayText(state.doc), 'Copied.'); },
    'copy-link'() { copy(linkUrl(), 'Link copied.'); },
    'send-link'() { navigator.share({ title: state.doc.title, text: `${state.doc.title} - who’s bringing what`, url: linkUrl() }).catch(() => {}); },
    share() { startShare(); },
    unshare() {
      openSheet('Switch the link off', `<h2>Switch the link off?</h2><p>The link stops working for everyone and the copy on our server is deleted. This phone keeps the dinner.</p>
        <button type="button" class="btn danger block" data-act="unshare-yes">Switch it off</button><button type="button" class="btn ghost block" data-act="close">Keep the link</button>`);
    },
    'unshare-yes'() { stopShare(); },
    'take-link'() { const l = pending; pending = null; hideSheet(); if (l) takeLink(l); },
    demo() { closeSheet(); enterDemo(); window.scrollTo(0, 0); },
    'leave-demo'() { leaveDemo(); window.scrollTo(0, 0); },
    wipe() {
      openSheet('Start again', `<h2>Start again?</h2><p>The dinner comes off this phone. It can’t be undone.</p>
        <button type="button" class="btn danger block" data-act="wipe-yes">Start again</button><button type="button" class="btn ghost block" data-act="close">Keep it</button>`);
    },
    'wipe-yes'() { ls.del(LIST_KEY); state.doc = blank(); state.made = false; state.tab = 'table'; closeSheet(); toast('Cleared.'); },
  };
  document.addEventListener('click', (e) => {
    const el = e.target.closest('[data-act]');
    if (!el) return;
    const fn = acts[el.dataset.act];
    if (fn) fn(e, el);
  });
  const forms = { dish: submitDish, want: submitWant, details: submitDetails };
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
  // A dinner on a link is re-read every 15 seconds while the page is showing.
  setInterval(() => { if (state.share && !state.demo && document.visibilityState === 'visible' && !sheetOpen() && state.tab !== 'more') refresh(true); }, 15000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') refresh(true); });
}());
