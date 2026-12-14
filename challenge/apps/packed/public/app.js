// Packed's page. The rules are in packed-core.js; this file draws what
// they say and sends taps. A list lives on this phone (localStorage) until
// it is shared; a shared list is read from and written to the server, and
// this phone keeps a copy. See ../CLAUDE.md.
//
// Every URL is relative to BASE, so the app works under any mount. No
// inline script, no on*= handler and no style attribute: clicks come
// through one listener on `data-act`.
(function () {
  'use strict';
  const Core = window.PackedCore;
  const Demo = window.PackedDemo;
  const BASE = location.pathname.replace(/[^/]*$/, '');
  const LIST_KEY = 'packed-list-v1';
  const SHARE_KEY = 'packed-share-v1';
  const $ = (id) => document.getElementById(id);
  const main = $('main'), sheet = $('sheet'), sheetBack = $('sheetBack');

  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  function today() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }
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
  const blank = () => ({ id: '', title: 'Our trip', when: today(), nights: 3, weather: 'mild', v: 0, people: {}, items: {} });
  function readLocal() {
    const d = ls.get(LIST_KEY);
    if (!d || typeof d !== 'object') return blank();
    const v = Core.view({ ...d, v: Number(d.v) || 0 });
    return { ...v, when: v.when || today(), v: Number(v.t) || 0 };
  }
  const state = {
    doc: readLocal(),
    share: (() => { const s = ls.get(SHARE_KEY); return s && Core.isListId(s.id) && Core.isKey(s.key) ? s : null; })(),
    demo: false,
    tab: 'pack',
    just: false,   // the ring has just closed
    busy: false,
  };
  let mine = null; // this phone's own list, set aside while the example is open

  function save() {
    if (state.demo) return;
    const d = state.doc;
    ls.set(LIST_KEY, { title: d.title, when: d.when, nights: d.nights, weather: d.weather, v: d.v, people: d.people, items: d.items });
  }
  function setDoc(g) {
    state.doc = { ...g, v: Number(g.t) || 0 };
    save();
  }
  const ctx = () => ({ now: Date.now(), today: today() });

  /* ---------------------------------------------------------------- *
   * The server (only for a shared list)
   * ---------------------------------------------------------------- */
  async function api(method, url, body) {
    const headers = {};
    if (state.share) headers['X-Packed-Link'] = state.share.key;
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
    toast(msg || 'Sharing was stopped. This phone kept its copy.');
    render();
  }
  async function refresh(quiet) {
    if (!state.share || state.demo) return;
    try {
      const out = await api('GET', `api/l/${state.share.id}?since=${encodeURIComponent(String(state.doc.v))}`);
      if (out.g) { setDoc(out.g); if (!sheetOpen()) render(); }
    } catch (e) {
      if (e.code === 'gone') unshared();
      else if (!quiet) toast(e.message);
    }
  }

  /** Every change goes through the core's one door: here first, so the tap
   *  shows at once, then - for a shared list - on the server, whose answer
   *  replaces what this phone guessed. */
  function applyLocal(action) {
    const before = state.doc;
    const c = Core.act(before, action, ctx());
    if (!Core.changed(c)) return false;
    const next = Core.patch(before, c);
    state.doc = { ...Core.view({ ...next, v: before.v + 1 }), v: before.v + 1 };
    state.doc.when = state.doc.when || before.when;
    return true;
  }
  async function change(action) {
    const wasAll = Core.plan(state.doc, today()).allPacked;
    let moved;
    try { moved = applyLocal(action); } catch (e) { toast(e.message); return false; }
    if (!moved) return true;
    state.just = !wasAll && Core.plan(state.doc, today()).allPacked;
    save();
    render();
    if (state.just) say('Everything is packed.');
    if (state.share && !state.demo) {
      try {
        const out = await api('POST', `api/l/${state.share.id}/act`, { action });
        setDoc(out.g);
      } catch (e) {
        if (e.code === 'gone') { unshared(); return true; }
        toast(e.offline ? 'No signal - that change is only on this phone until you tap it again online.' : e.message);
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
  const TICK = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.500 8.500l3 3 6-7"/></svg>';
  const PENCIL = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 19l1-4L16.500 4.500l3 3L9 18zM14.500 6.500l3 3"/></svg>';
  const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

  function ring(done, total, just) {
    const r = 36, len = 2 * Math.PI * r;
    const part = total ? Math.max(0, Math.min(1, done / total)) : 0;
    const on = (len * part).toFixed(2), off = (len - len * part).toFixed(2);
    const all = total > 0 && done === total;
    return `<svg class="ring${all ? ' all' : ''}${just ? ' just' : ''}" viewBox="0 0 88 88" role="img" aria-label="${done} of ${total} ready">`
      + `<circle class="track" cx="44" cy="44" r="${r}"/>`
      + (part > 0 ? `<circle class="fill" cx="44" cy="44" r="${r}" stroke-dasharray="${on} ${off}" transform="rotate(-90 44 44)"/>` : '')
      + `<text x="44" y="52" text-anchor="middle">${done}/${total}</text></svg>`;
  }

  /* ---------------------------------------------------------------- *
   * The pages
   * ---------------------------------------------------------------- */
  function ribbon() {
    if (state.demo) return '<p class="ribbon">This is an example - a made-up family, three days before they leave. Tap anything; nothing is saved. <button type="button" class="link-btn" data-act="leave-demo">Back to your own list</button></p>';
    if (state.share) return '<p class="ribbon">Shared: everyone with the link sees and ticks the same list.</p>';
    return '';
  }

  function landing() {
    return `<section class="hero">
      <h1>The packing list everyone can tick.</h1>
      <p class="lede">Say who is going and for how many nights. Packed starts a list for each of you, keeps the toothbrush and the chargers for the morning, and ends with the jobs on the way out of the door.</p>
      <div class="btn-row">
        <button type="button" class="btn" data-act="trip">Plan a trip</button>
        <button type="button" class="btn ghost" data-act="demo">See an example</button>
      </div>
    </section>
    <section class="section">
      <h2>How it works</h2>
      <ol class="steps">
        <li><span class="n">1</span><div><h3>Who, how long, how cold</h3><p class="muted mb0">Each adult, child and baby gets a list to start from - five tops for four nights, more nappies than seems reasonable.</p></div></li>
        <li><span class="n">2</span><div><h3>Send one link</h3><p class="muted mb0">Everyone ticks their own bag on their own phone. You can see who hasn’t started.</p></div></li>
        <li><span class="n">3</span><div><h3>The morning you leave</h3><p class="muted mb0">One short list of what couldn’t go in last night, then: heating down, bins out, door locked.</p></div></li>
      </ol>
    </section>
    <section class="section">
      <p class="muted small">Free, no sign-in, no AI. Your list stays on this phone unless you share it by a link. First names and what goes in the bag are all it holds.</p>
    </section>`;
  }

  function standCard(p) {
    const bits = [];
    if (p.left) bits.push(`${p.left} to go`);
    if (p.lateLeft) bits.push(`${p.lateLeft} for the morning`);
    const how = p.allPacked ? (p.doorDone === p.doorTotal ? 'All in, and the house is shut. Go.' : 'Everything is in. Just the way out to do.') : bits.join(' · ');
    return `<div class="card stand">${ring(p.packed, p.total, state.just)}
      <div><p class="k">${esc(p.dayWords)} · ${esc(p.nightsWords)}</p><p class="what">${esc(p.countdown)}</p><p class="how">${esc(how)}</p></div></div>`;
  }

  function thingRow(it, whose) {
    const tag = [whose ? esc(whose) : '', it.late && !whose ? 'morning' : ''].filter(Boolean).join(' · ');
    return `<li class="thing"><button type="button" class="tick" data-act="tick" data-id="${it.id}" aria-pressed="${it.done === true}"><span class="box">${TICK}</span><span class="t">${esc(Core.label(it))}</span>${tag ? `<span class="tag">${tag}</span>` : ''}</button>`
      + `<button type="button" class="ibtn" data-act="edit" data-id="${it.id}" aria-label="Change ${esc(it.name)}">${PENCIL}</button></li>`;
  }

  function packPage(p) {
    if (!p.people.length && !p.total && !p.doorTotal && !state.demo && !state.share) return landing();
    const groups = p.groups.map((g) => `<section class="section first">
        <div class="section-title"><h2>${esc(g.name)}</h2><span class="tag num">${g.total ? `${g.packed} of ${g.total}` : 'nothing yet'}</span></div>
        <ul class="list">${g.items.map((it) => thingRow(it)).join('')}</ul>
        <div class="addbar"><button type="button" class="btn small ghost" data-act="add" data-who="${g.id}">Add for ${esc(g.name)}</button></div>
      </section>`).join('');
    return `${ribbon()}<div class="g-head"><h1>${esc(state.doc.title)}</h1></div>
      ${p.total ? standCard(p) : '<p class="empty">Nothing on the list yet.</p>'}
      ${groups}`;
  }

  function doorPage(p) {
    const late = p.late.map((it) => thingRow(it, it.whose)).join('');
    const door = p.door.map((it) => thingRow(it)).join('');
    const done = p.ready ? '<div class="note"><p class="t">That’s everything</p><p>Bags packed, house shut. Have a good trip.</p></div>' : '';
    return `${ribbon()}<div class="g-head"><h1>On the way out</h1><p class="sub">${esc(p.dayWords)}${p.countdown ? ` · ${esc(p.countdown)}` : ''}</p></div>
      ${done}
      <section class="section first">
        <div class="section-title"><h2>In the morning</h2><span class="tag">${p.late.length ? `${p.lateLeft} to grab` : ''}</span></div>
        ${late ? `<ul class="list">${late}</ul>` : '<p class="muted">Nothing is waiting for the morning. Mark a thing “only on the morning” and it shows here.</p>'}
      </section>
      <section class="section">
        <div class="section-title"><h2>Before you lock the door</h2><span class="tag num">${p.doorTotal ? `${p.doorDone} of ${p.doorTotal}` : ''}</span></div>
        ${door ? `<ul class="list">${door}</ul>` : '<p class="muted">No jobs yet.</p>'}
        <div class="addbar"><button type="button" class="btn small ghost" data-act="add" data-who="door">Add a job</button></div>
      </section>`;
  }

  function morePage(p) {
    const share = state.demo ? '<p class="muted">The example can’t be shared.</p>'
      : state.share
        ? `<p class="muted">Everyone with this link sees the same list and can tick things off. Send it to the people who are coming.</p>
           <code class="linkbox" id="linkbox">${esc(linkUrl())}</code>
           <div class="btn-row"><button type="button" class="btn" data-act="copy-link">Copy the link</button>${navigator.share ? '<button type="button" class="btn ghost" data-act="send-link">Send it</button>' : ''}<button type="button" class="btn danger" data-act="unshare">Stop sharing</button></div>`
        : `<p class="muted">Make a link and everyone packs from the same list: a tick on one phone shows on the others. No account for anyone.</p>
           <div class="btn-row"><button type="button" class="btn" data-act="share"${state.busy ? ' disabled' : ''}>Share the list</button></div>`;
    const people = p.people.map((x) => `<li class="item"><div class="grow"><div class="t">${esc(x.name)}</div><div class="s">${esc(Core.KINDS.find((k) => k.id === x.kind).label)}</div></div><button type="button" class="btn small ghost" data-act="person" data-id="${x.id}">Change</button></li>`).join('');
    const weather = Core.WEATHER.map((w) => `<option value="${w.id}"${state.doc.weather === w.id ? ' selected' : ''}>${w.label}</option>`).join('');
    return `${ribbon()}<div class="g-head"><h1>More</h1></div>
      <section class="section first"><h2>Share the list</h2>${share}</section>
      <section class="section"><h2>Who’s going</h2>
        ${people ? `<ul class="list">${people}</ul>` : '<p class="muted">Nobody yet.</p>'}
        ${p.people.length < Core.LIMITS.people ? '<div class="addbar"><button type="button" class="btn small ghost" data-act="person">Add someone</button></div>' : ''}
      </section>
      <section class="section"><h2>The trip</h2>
        <form data-form="details">
          <label class="field mt16"><span>Its name</span><input class="input" name="title" maxlength="${Core.LIMITS.title}" value="${esc(state.doc.title)}" autocomplete="off"></label>
          <div class="two">
            <label class="field"><span>The day you leave</span><input class="input" type="date" name="when" value="${esc(state.doc.when)}"></label>
            <label class="field"><span>Nights away</span><input class="input" type="number" inputmode="numeric" name="nights" min="1" max="${Core.LIMITS.nights}" value="${state.doc.nights}"></label>
          </div>
          <label class="field"><span>The weather there</span><select class="input" name="weather">${weather}</select></label>
          <p class="muted small hint">Changing the nights or the weather does not change what is already on the list.</p>
          <p class="err" id="detailsErr" hidden></p>
          <button type="submit" class="btn ghost">Save</button>
        </form>
      </section>
      <section class="section"><h2>What’s left</h2><p class="muted">Everything not ticked yet, as words for a message.</p>
        <div class="btn-row"><button type="button" class="btn ghost" data-act="copy-left">Copy what’s left</button><button type="button" class="btn ghost" data-act="again">Pack for the way home</button></div>
      </section>
      ${state.demo ? '' : `<section class="section"><h2>See an example</h2><p class="muted">A made-up family with the bags half packed, to tap around.</p><button type="button" class="btn ghost" data-act="demo">Open the example</button></section>
      <section class="section"><h2>Start again</h2><p class="muted">${state.share ? 'Stop sharing first; then you can clear this phone’s list.' : 'Takes the whole trip off this phone. It can’t be undone.'}</p>${state.share ? '' : '<button type="button" class="btn danger" data-act="wipe">Clear the list</button>'}</section>`}
      <section class="section"><h2>What this keeps</h2>
        <p class="muted">First names, and what goes in each bag. Until you share, all of it stays on this phone. A shared list is kept on our server so every phone can see it, and deleted 60 days after it was last changed - or at once when you stop sharing. No email, no address, no account, no AI.</p>
        <p class="muted small">The lists it starts you with are guesses. You know your family.</p>
      </section>`;
  }

  function render() {
    const p = Core.plan(state.doc, today());
    const inList = p.people.length > 0 || p.total > 0 || p.doorTotal > 0 || state.demo || Boolean(state.share);
    if (!inList) state.tab = 'pack';
    $('tabbar').hidden = !inList;
    $('topnav').hidden = !inList;
    for (const b of document.querySelectorAll('[data-act="tab"]')) {
      if (b.dataset.tab === state.tab) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
    }
    main.innerHTML = state.tab === 'door' ? doorPage(p) : state.tab === 'more' ? morePage(p) : packPage(p);
    state.just = false;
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
  const kindOptions = (cur) => Core.KINDS.map((k) => `<option value="${k.id}"${cur === k.id ? ' selected' : ''}>${k.label}</option>`).join('');

  /** A new trip: the details and who is going, on one sheet. */
  function tripSheet() {
    const rows = Array.from({ length: 6 }, (_, i) => `<div class="two"><label class="field"><span>${i ? `And` : 'A first name'}</span><input class="input" name="name${i}" maxlength="${Core.LIMITS.who}" autocomplete="off"></label>
      <label class="field"><span>Adult, child or baby</span><select class="input" name="kind${i}">${kindOptions('adult')}</select></label></div>`).join('');
    const weather = Core.WEATHER.map((w) => `<option value="${w.id}"${w.id === 'cold' ? ' selected' : ''}>${w.label}</option>`).join('');
    openSheet('Plan a trip', `<h2>Plan a trip</h2>
      <form data-form="trip">
        <label class="field"><span>Where to? (a name for the trip)</span><input class="input" name="title" maxlength="${Core.LIMITS.title}" autocomplete="off" placeholder="Christmas at Grandma’s"></label>
        <div class="two">
          <label class="field"><span>The day you leave</span><input class="input" type="date" name="when" value="${today()}" required></label>
          <label class="field"><span>Nights away</span><input class="input" type="number" inputmode="numeric" name="nights" min="1" max="${Core.LIMITS.nights}" value="3" required></label>
        </div>
        <label class="field"><span>The weather there</span><select class="input" name="weather">${weather}</select></label>
        <label class="check"><input type="checkbox" name="presents"><span>We’re taking presents</span></label>
        <h3>Who’s going</h3>
        ${rows}
        <p class="muted small">Leave the spare rows empty. You can add people later.</p>
        <p class="err" id="tripErr" hidden></p>
        <button type="submit" class="btn block">Start the lists</button>
      </form>`);
  }
  /** Things from a starter list, given ids and an owner. */
  function withIds(list, who) {
    const items = {};
    for (const t of list) items[newId('i')] = { ...t, who };
    return items;
  }
  function submitTrip(f) {
    const people = [];
    for (let i = 0; i < 6; i++) {
      const name = f.elements[`name${i}`].value.trim();
      if (name) people.push({ id: newId('p'), name, kind: f.elements[`kind${i}`].value });
    }
    const nights = Number(f.elements.nights.value), weather = f.elements.weather.value;
    const actions = [{ t: 'details', title: f.elements.title.value, when: f.elements.when.value, nights, weather }];
    const before = state.doc;
    try {
      if (!people.length) throw Core.fail(400, 'Add at least one person who is going.');
      for (const p of people) {
        actions.push({ t: 'person', id: p.id, name: p.name, kind: p.kind });
        actions.push({ t: 'bulk', items: withIds(Core.starter(p.kind, nights, weather), p.id) });
      }
      actions.push({ t: 'bulk', items: withIds(Core.starterShared(f.elements.presents.checked), 'all') });
      actions.push({ t: 'bulk', items: withIds(Core.starterDoor(), 'door') });
      state.doc = blank();
      for (const a of actions) applyLocal(a);
    } catch (e) { state.doc = before; showErr('tripErr', e.message); return; }
    save();
    state.tab = 'pack';
    hideSheet();
    render();
    window.scrollTo(0, 0);
    say('Your lists are ready.');
  }

  function thingSheet(it, who) {
    const v = it || { name: '', who: who || 'all', n: 1, late: false };
    const p = Core.plan(state.doc, today());
    const owners = p.people.map((x) => [x.id, x.name]).concat([['all', 'Everyone'], ['door', 'A job on the way out']]);
    const opts = owners.map(([id, name]) => `<option value="${id}"${v.who === id ? ' selected' : ''}>${esc(name)}</option>`).join('');
    openSheet(it ? 'Change it' : 'Add to the list', `<h2>${it ? 'Change it' : 'Add to the list'}</h2>
      <form data-form="thing"${it ? ` data-id="${it.id}"` : ''}>
        <label class="field"><span>What is it?</span><input class="input" name="name" maxlength="${Core.LIMITS.name}" value="${esc(v.name)}" autocomplete="off" required></label>
        <div class="two">
          <label class="field"><span>Whose</span><select class="input" name="who">${opts}</select></label>
          <label class="field"><span>How many</span><input class="input" type="number" inputmode="numeric" name="n" min="1" max="${Core.LIMITS.qty}" value="${v.n}"></label>
        </div>
        <label class="check"><input type="checkbox" name="late"${v.late ? ' checked' : ''}><span>It can only go in on the morning</span></label>
        <p class="err" id="thingErr" hidden></p>
        <button type="submit" class="btn block">${it ? 'Save' : 'Add it'}</button>
        ${it ? `<button type="button" class="btn danger block" data-act="del" data-id="${it.id}">Take it off the list</button>` : ''}
      </form>`);
    if (!it) sheet.querySelector('input[name="name"]').focus();
  }
  async function submitThing(f) {
    const id = f.dataset.id;
    const item = { name: f.elements.name.value, who: f.elements.who.value, n: f.elements.n.value === '' ? 1 : Number(f.elements.n.value), late: f.elements.late.checked };
    const action = id ? { t: 'edit', id, item } : { t: 'add', id: newId('i'), item };
    // Checked here first so the reason shows in the sheet, beside the form.
    try { Core.act(state.doc, action, ctx()); } catch (e) { showErr('thingErr', e.message); return; }
    hideSheet();
    await change(action);
    say(id ? 'Saved.' : 'Added.');
  }

  function personSheet(person) {
    const v = person || { name: '', kind: 'adult' };
    openSheet(person ? 'Change someone' : 'Add someone', `<h2>${person ? 'Change someone' : 'Add someone'}</h2>
      <form data-form="person"${person ? ` data-id="${person.id}"` : ''}>
        <label class="field"><span>A first name</span><input class="input" name="name" maxlength="${Core.LIMITS.who}" value="${esc(v.name)}" autocomplete="off" required></label>
        <label class="field"><span>Adult, child or baby</span><select class="input" name="kind">${kindOptions(v.kind)}</select></label>
        ${person ? '' : '<label class="check"><input type="checkbox" name="starter" checked><span>Start them with a usual list</span></label>'}
        <p class="err" id="personErr" hidden></p>
        <button type="submit" class="btn block">${person ? 'Save' : 'Add them'}</button>
        ${person ? `<button type="button" class="btn danger block" data-act="unperson" data-id="${person.id}">Not coming - take them and their things off</button>` : ''}
      </form>`);
  }
  async function submitPerson(f) {
    const id = f.dataset.id || newId('p');
    const action = { t: 'person', id, name: f.elements.name.value, kind: f.elements.kind.value };
    try { Core.act(state.doc, action, ctx()); } catch (e) { showErr('personErr', e.message); return; }
    const starter = !f.dataset.id && f.elements.starter.checked;
    hideSheet();
    await change(action);
    if (starter) await change({ t: 'bulk', items: withIds(Core.starter(action.kind, state.doc.nights, state.doc.weather), id) });
    say('Saved.');
  }
  async function submitDetails(f) {
    const action = { t: 'details', title: f.elements.title.value, when: f.elements.when.value, nights: Number(f.elements.nights.value), weather: f.elements.weather.value };
    try { Core.act(state.doc, action, ctx()); } catch (e) { showErr('detailsErr', e.message); return; }
    await change(action);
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
      const d = state.doc;
      const out = await api('POST', 'api/lists', { title: d.title, when: d.when, nights: d.nights, weather: d.weather, people: d.people, items: d.items });
      state.share = { id: out.id, key: out.key };
      ls.set(SHARE_KEY, state.share);
      setDoc(out.g);
      toast('Shared. Send the link to one person.');
    } catch (e) { toast(e.message); }
    state.busy = false; render();
  }
  async function stopShare() {
    try { await api('DELETE', `api/l/${state.share.id}`); } catch (e) { if (e.code !== 'gone') { toast(e.message); return; } }
    closeSheet();
    unshared('Sharing stopped. This phone kept the list.');
  }
  /** A link was opened: #l=<id>.<key>. The key is read, taken out of the
   *  address bar at once, and sent only in a header from here on. */
  async function openLink(link) {
    history.replaceState(null, '', location.pathname + location.search);
    if (state.share && state.share.id === link.id) { await refresh(); return; }
    const own = Core.plan(state.doc, today()).total;
    if (state.share || own) {
      pending = link;
      openSheet('Open the shared list', `<h2>Open the shared list?</h2>
        <p>This phone already has a list of its own (${plural(own, 'thing', 'things')}). Opening the shared one replaces it here.</p>
        <button type="button" class="btn block" data-act="take-link">Open the shared list</button>
        <button type="button" class="btn ghost block" data-act="close">Keep my own</button>`);
      return;
    }
    await takeLink(link);
  }
  let pending = null;
  async function takeLink(link) {
    const was = state.share;
    state.share = link;
    try {
      const out = await api('GET', `api/l/${link.id}`);
      ls.set(SHARE_KEY, link);
      state.demo = false; mine = null;
      setDoc(out.g);
      state.tab = 'pack';
      toast('You’re on the shared list.');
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
    state.doc = { ...Core.view(Demo.make(today())), v: 1 };
    state.tab = 'pack';
    render();
    main.focus();
  }
  function leaveDemo() {
    if (!state.demo) return;
    state.demo = false;
    state.doc = mine ? mine.doc : readLocal();
    state.share = mine ? mine.share : null;
    mine = null;
    state.tab = 'pack';
    if (location.hash === '#try') history.replaceState(null, '', location.pathname + location.search);
    render();
  }

  /* ---------------------------------------------------------------- *
   * Taps
   * ---------------------------------------------------------------- */
  const itemById = (id) => Core.itemsOf(state.doc).find((it) => it.id === id);
  const acts = {
    home(e) { e.preventDefault(); closeSheet(); state.tab = 'pack'; render(); window.scrollTo(0, 0); },
    tab(e, el) { state.tab = el.dataset.tab; render(); window.scrollTo(0, 0); main.focus({ preventScroll: true }); },
    trip() { tripSheet(); },
    add(e, el) { thingSheet(null, el.dataset.who); },
    edit(e, el) { const it = itemById(el.dataset.id); if (it) thingSheet(it); },
    person(e, el) { personSheet(el.dataset.id ? Core.peopleOf(state.doc).find((p) => p.id === el.dataset.id) : null); },
    close() { pending = null; closeSheet(); },
    tick(e, el) { change({ t: 'tick', id: el.dataset.id, on: el.getAttribute('aria-pressed') !== 'true' }); },
    async del(e, el) { const id = el.dataset.id; hideSheet(); await change({ t: 'del', id }); toast('Taken off the list.'); },
    async unperson(e, el) { const id = el.dataset.id; hideSheet(); await change({ t: 'unperson', id }); toast('Taken off the trip.'); },
    'copy-left'() { copy(Core.leftText(state.doc, today()), 'Copied.'); },
    again() {
      openSheet('Pack for the way home', `<h2>Pack for the way home?</h2><p>Every tick comes off, on every phone, so you can pack the same list again. Nothing is removed.</p>
        <button type="button" class="btn block" data-act="again-yes">Untick everything</button><button type="button" class="btn ghost block" data-act="close">Not yet</button>`);
    },
    async 'again-yes'() { hideSheet(); await change({ t: 'reset' }); state.tab = 'pack'; render(); toast('Ready to pack again.'); },
    'copy-link'() { copy(linkUrl(), 'Link copied.'); },
    'send-link'() { navigator.share({ title: 'Packed', text: 'Our packing list', url: linkUrl() }).catch(() => {}); },
    share() { startShare(); },
    unshare() {
      openSheet('Stop sharing', `<h2>Stop sharing?</h2><p>The link stops working and the shared copy is deleted. This phone keeps the list; the other phones keep what they last saw.</p>
        <button type="button" class="btn danger block" data-act="unshare-yes">Stop sharing</button><button type="button" class="btn ghost block" data-act="close">Keep sharing</button>`);
    },
    'unshare-yes'() { stopShare(); },
    'take-link'() { const l = pending; pending = null; hideSheet(); if (l) takeLink(l); },
    demo() { closeSheet(); enterDemo(); window.scrollTo(0, 0); },
    'leave-demo'() { leaveDemo(); window.scrollTo(0, 0); },
    wipe() {
      openSheet('Clear the list', `<h2>Clear the list?</h2><p>The whole trip comes off this phone. It can’t be undone.</p>
        <button type="button" class="btn danger block" data-act="wipe-yes">Clear it</button><button type="button" class="btn ghost block" data-act="close">Keep it</button>`);
    },
    'wipe-yes'() { ls.del(LIST_KEY); state.doc = blank(); state.tab = 'pack'; closeSheet(); toast('Cleared.'); },
  };
  document.addEventListener('click', (e) => {
    const el = e.target.closest('[data-act]');
    if (!el) return;
    const fn = acts[el.dataset.act];
    if (fn) fn(e, el);
  });
  const forms = { trip: submitTrip, thing: submitThing, person: submitPerson, details: submitDetails };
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
  // A shared list is re-read every 8 seconds while the page is showing.
  setInterval(() => { if (state.share && !state.demo && document.visibilityState === 'visible' && !sheetOpen()) refresh(true); }, 8000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') refresh(true); });
}());
