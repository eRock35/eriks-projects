// Bunked's page. The rules are in bunked-core.js; this file draws what
// they say and sends taps. A plan lives on this phone (localStorage) until
// it is put on a link; a plan on a link is read from and written to the
// server, and this phone keeps a copy. See ../CLAUDE.md.
//
// Every URL is relative to BASE, so the app works under any mount. No
// inline script, no on*= handler and no style attribute: clicks come
// through one listener on `data-act`, forms through one on `submit`.
(function () {
  'use strict';
  const Core = window.BunkedCore;
  const Demo = window.BunkedDemo;
  const BASE = location.pathname.replace(/[^/]*$/, '');
  const LIST_KEY = 'bunked-list-v1';
  const SHARE_KEY = 'bunked-share-v1';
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
  const blank = () => ({ id: '', title: 'Our house', v: 0, beds: {}, guests: {} });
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
    tab: 'nights',
    night: '',     // the night the first tab shows; '' is tonight, or the first
    busy: false,
  };
  let mine = null; // this phone's own plan, set aside while the example is open

  function save() {
    if (state.demo) return;
    const { id, t, ...rest } = state.doc;
    ls.set(LIST_KEY, rest);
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
    if (state.share) headers['X-Bunked-Link'] = state.share.key;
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
   *  shows at once, then - for a plan on a link - on the server, whose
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
        if (state.share !== sh) return true; // the answer is for a plan this page no longer shows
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
    if (state.demo) return '<p class="ribbon">This is an example - a made-up house at Christmas. Tap anything; nothing is saved. <button type="button" class="link-btn" data-act="leave-demo">Back to your own plan</button></p>';
    if (state.share) return '<p class="ribbon">On a link: everyone with the link sees the same plan, and can change it.</p>';
    return '';
  }

  function landing() {
    return `<section class="hero">
      <h1>Everyone’s coming to stay. Who sleeps where?</h1>
      <p class="lede">List the beds, the sofa and the air mattress. Add who is coming and which nights. Bunked shows every night at a glance - who is where, which bed is double-booked, who has nowhere yet - and which sheets to change in between.</p>
      <div class="btn-row">
        <button type="button" class="btn" data-act="bed">Add the first bed</button>
        <button type="button" class="btn ghost" data-act="demo">See an example</button>
      </div>
    </section>
    <section class="section">
      <h2>How it works</h2>
      <ol class="steps">
        <li><span class="n">1</span><div><h3>Count the places to sleep</h3><p class="muted mb0">Every bed, bunk, sofa and air mattress, and how many each sleeps.</p></div></li>
        <li><span class="n">2</span><div><h3>Add who’s coming</h3><p class="muted mb0">A first name, the day they arrive and the day they go. Put them in a bed - Bunked shows which are free for their whole stay.</p></div></li>
        <li><span class="n">3</span><div><h3>Fix what it finds</h3><p class="muted mb0">Three in the double on the 24th. Nell with nowhere to sleep. The spare room to change on the 28th.</p></div></li>
      </ol>
    </section>
    <section class="section">
      <p class="muted small">Free, no sign-in, no AI. First names only. The plan stays on this phone unless you put it on a link for the family.</p>
    </section>`;
  }

  const person = (g) => `<button type="button" class="gbtn" data-act="guest" data-id="${g.id}">${esc(g.name)}</button>`;
  function nightsPage(p) {
    if (!p.guests.length) {
      return `${ribbon()}<div class="g-head"><h1>Who sleeps where</h1><p class="sub">${esc(state.doc.title)} · ${plural(p.beds.length, 'bed', 'beds')}, sleeping ${p.places}</p></div>
        <p class="empty">No one is coming yet. Add the first person and the nights they are staying.</p>
        <div class="btn-row"><button type="button" class="btn" data-act="guest">Add a person</button><button type="button" class="btn ghost" data-act="bed">Add a bed</button></div>`;
    }
    const stand = p.sorted
      ? `<div class="card stand ok"><p class="k">All sorted</p><p class="what">Everyone has a bed.</p><p class="how">${plural(p.guests.length, 'person', 'people')} over ${plural(p.nights.length, 'night', 'nights')}. The fullest is ${esc(p.busiest.words)}: ${p.busiest.count} sleeping here.</p></div>`
      : `<div class="card stand warn"><p class="k">Still to sort</p><p class="what">${[p.unplaced.length ? `${plural(p.unplaced.length, 'person has', 'people have')} no bed` : '', p.clashes.length ? `${plural(p.clashes.length, 'bed is', 'beds are')} double-booked` : ''].filter(Boolean).join(' · ')}</p>
          ${p.short ? `<p class="how">On ${esc(p.busiest.words)}, ${p.busiest.count} people sleep here and the beds hold ${p.places}: you are ${plural(p.short, 'place', 'places')} short.</p>` : ''}
          <ul class="fixes">${p.clashes.map((c) => `<li><button type="button" class="link-btn" data-act="night" data-night="${c.first}">${esc(Core.bedLabel(c.bed))}</button>: ${esc(Core.names(c.guests))} on ${esc(Core.shortDay(c.first))}${c.nights > 1 ? ` and ${plural(c.nights - 1, 'more night', 'more nights')}` : ''} - it sleeps ${c.bed.sleeps}.</li>`).join('')}
          ${p.unplaced.map((g) => `<li><button type="button" class="link-btn" data-act="guest" data-id="${g.id}">${esc(g.name)}</button> needs a bed for ${esc(Core.stayWords(g))}.</li>`).join('')}</ul></div>`;
    const strip = `<div class="nights" role="group" aria-label="Night">${p.nights.map((n) => `<button type="button" class="nbtn" data-act="night" data-night="${n.d}" aria-pressed="${n.d === p.night}"><span class="nd">${esc(n.short)}</span><span class="nc num">${n.count}</span></button>`).join('')}</div>`;
    const rooms = p.rooms.map((r) => `<section class="room"><h3>${esc(r.name || 'Around the house')}</h3><ul class="list">${r.beds.map((b) => `<li class="bedrow${b.over ? ' over' : ''}">
        <div class="bedname"><span class="t">${esc(b.name)}</span><span class="s">${b.over ? `${b.guests.length} in a bed for ${b.sleeps}` : b.guests.length ? (b.free ? `${plural(b.free, 'place', 'places')} free` : 'Full') : `Empty · sleeps ${b.sleeps}`}</span></div>
        <div class="who">${b.guests.map(person).join('')}</div></li>`).join('')}</ul></section>`).join('');
    const loose = p.tonightUnplaced.length ? `<section class="room"><h3>No bed yet</h3><div class="who loose">${p.tonightUnplaced.map(person).join('')}</div></section>` : '';
    return `${ribbon()}<div class="g-head"><h1>Who sleeps where</h1><p class="sub">${esc(state.doc.title)} · ${plural(p.beds.length, 'bed', 'beds')}, sleeping ${p.places}</p></div>
      ${stand}
      <section class="section first"><div class="section-title"><h2>${esc(p.nightWords)}</h2><span class="tag">${plural(p.tonight.length, 'person', 'people')} here</span></div>
        ${strip}${loose}${rooms || '<p class="empty">No beds yet. Add them under Beds.</p>'}
      </section>
      <div class="addbar"><button type="button" class="btn" data-act="guest">Add a person</button><button type="button" class="btn ghost" data-act="copy-plan">Copy the plan</button></div>`;
  }

  function peoplePage(p) {
    const bedOf = (g) => p.beds.find((b) => b.id === g.bed);
    const rows = p.guests.map((g) => `<li><button type="button" class="item" data-act="guest" data-id="${g.id}"><span class="grow"><span class="t">${esc(g.name)}</span><span class="s">${esc(Core.stayWords(g))}</span></span>${g.bed ? `<span class="tag">${esc(Core.bedLabel(bedOf(g)))}</span>` : '<span class="chip s-wait">No bed yet</span>'}</button></li>`).join('');
    return `${ribbon()}<div class="g-head"><h1>Who’s coming</h1><p class="sub">${plural(p.guests.length, 'person', 'people')}${p.busiest ? ` · the fullest night is ${esc(p.busiest.short)} with ${p.busiest.count}` : ''}</p></div>
      ${rows ? `<ul class="list mt16">${rows}</ul>` : '<p class="empty">Nobody yet.</p>'}
      ${p.guests.length < Core.LIMITS.guests ? '<div class="addbar"><button type="button" class="btn" data-act="guest">Add a person</button></div>' : ''}`;
  }

  function bedsPage(p) {
    const rows = p.beds.map((b) => `<li><button type="button" class="item" data-act="bed" data-id="${b.id}"><span class="grow"><span class="t">${esc(b.name)}</span><span class="s">${esc(b.room || 'Around the house')} · sleeps ${b.sleeps}</span></span><span class="tag">${plural(p.guests.filter((g) => g.bed === b.id).length, 'person', 'people')}</span></button></li>`).join('');
    const jobs = p.jobs.map((j) => `<li class="item"><span class="when num">${esc(Core.shortDay(j.d))}</span><div class="grow"><div class="t">${j.kind === 'make' ? 'Make up' : 'Change'} the ${esc(Core.bedLabel(j.bed))}</div><div class="s">For ${esc(Core.names(j.for))}${j.kind === 'change' && j.after.length ? ` - after ${esc(Core.names(j.after))}` : ''}</div></div></li>`).join('');
    return `${ribbon()}<div class="g-head"><h1>The beds</h1><p class="sub">${plural(p.beds.length, 'bed', 'beds')}, sleeping ${p.places}</p></div>
      ${rows ? `<ul class="list mt16">${rows}</ul>` : '<p class="empty">No beds yet. Count the sofa and the air mattress too.</p>'}
      ${p.beds.length < Core.LIMITS.beds ? '<div class="addbar"><button type="button" class="btn" data-act="bed">Add a bed</button></div>' : ''}
      <section class="section"><h2>The sheets</h2>
        ${jobs ? `<p class="muted">Make each bed up before its first guest, and change it when someone new follows someone else.</p><ul class="list">${jobs}</ul>` : '<p class="muted">Put people in beds and the list of what to make up, and when to change it, appears here.</p>'}
      </section>`;
  }

  function morePage() {
    const share = state.demo ? '<p class="muted">The example can’t be put on a link.</p>'
      : state.share
        ? `<p class="muted">Send this link to whoever is helping you plan - or to the whole family, so everyone knows where they are sleeping. Anyone with it can read the plan and change it.</p>
           <code class="linkbox" id="linkbox">${esc(linkUrl())}</code>
           <div class="btn-row"><button type="button" class="btn" data-act="copy-link">Copy the link</button>${navigator.share ? '<button type="button" class="btn ghost" data-act="send-link">Send it</button>' : ''}<button type="button" class="btn danger" data-act="unshare">Switch the link off</button></div>`
        : `<p class="muted">Right now the plan lives on this phone. Put it on a link and it opens on any phone - for whoever is helping you plan, or the whole family. No account.</p>
           <div class="btn-row"><button type="button" class="btn" data-act="share"${state.busy ? ' disabled' : ''}>Put it on a link</button></div>`;
    return `${ribbon()}<div class="g-head"><h1>More</h1></div>
      <section class="section first"><h2>Share the plan</h2>${share}</section>
      <section class="section"><h2>Its name</h2>
        <form data-form="details">
          <label class="field mt16"><span>What is this plan for?</span><input class="input" name="title" maxlength="${Core.LIMITS.title}" value="${esc(state.doc.title)}" autocomplete="off"></label>
          <p class="err" id="detailsErr" hidden></p>
          <button type="submit" class="btn ghost">Save</button>
        </form>
      </section>
      ${state.demo ? '' : `<section class="section"><h2>See an example</h2><p class="muted">A made-up house with nine people over a week, one bed double-booked and one person with nowhere yet.</p><button type="button" class="btn ghost" data-act="demo">Open the example</button></section>
      <section class="section"><h2>Start again</h2><p class="muted">${state.share ? 'Switch the link off first; then you can clear this phone.' : 'Takes every bed and every person off this phone. It can’t be undone.'}</p>${state.share ? '' : '<button type="button" class="btn danger" data-act="wipe">Start again</button>'}</section>`}
      <section class="section"><h2>What this keeps</h2>
        <p class="muted">The beds you list, and for each person a first name, the day they arrive, the day they leave and their bed. Until you put it on a link, all of it stays on this phone. A plan on a link is kept on our server so other phones can open it, and deleted 60 days after it was last changed - or at once when you switch the link off. No email, no account, no AI, and nothing about who opened it.</p>
      </section>`;
  }

  function render() {
    const any = Object.keys(state.doc.beds).length > 0 || Object.keys(state.doc.guests).length > 0 || state.demo || Boolean(state.share);
    if (!any) state.tab = 'nights';
    $('tabbar').hidden = !any;
    $('topnav').hidden = !any;
    for (const b of document.querySelectorAll('[data-act="tab"]')) {
      if (b.dataset.tab === state.tab) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
    }
    if (!any) { main.innerHTML = landing(); return; }
    const p = Core.plan(state.doc, today(), state.night);
    main.innerHTML = state.tab === 'people' ? peoplePage(p) : state.tab === 'beds' ? bedsPage(p) : state.tab === 'more' ? morePage() : nightsPage(p);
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
  function bedSheet(b) {
    const kinds = b ? '' : `<div class="picks">${Core.KINDS.map((k, i) => `<button type="button" class="gbtn" data-act="kind" data-k="${i}">${esc(k.name)}</button>`).join('')}</div>`;
    const rooms = [...new Set(Core.bedsOf(state.doc).map((x) => x.room).filter(Boolean))];
    openSheet(b ? 'Change a bed' : 'Add a bed', `<h2>${b ? 'Change this bed' : 'Add a bed'}</h2>
      <form data-form="bed" data-id="${b ? b.id : ''}">
        ${kinds}
        <label class="field"><span>What is it?</span><input class="input" name="name" maxlength="${Core.LIMITS.bed}" value="${b ? esc(b.name) : ''}" autocomplete="off" placeholder="Double bed"></label>
        <div class="two">
          <label class="field"><span>Which room?</span><input class="input" name="room" maxlength="${Core.LIMITS.room}" value="${b ? esc(b.room) : esc(rooms[rooms.length - 1] || '')}" autocomplete="off" placeholder="Spare room"></label>
          <label class="field"><span>Sleeps</span><select class="input" name="sleeps">${[1, 2, 3, 4].map((n) => `<option value="${n}"${(b ? b.sleeps : 2) === n ? ' selected' : ''}>${n}</option>`).join('')}</select></label>
        </div>
        <p class="err" id="bedErr" hidden></p>
        <button type="submit" class="btn block">${b ? 'Save' : 'Add it'}</button>
        ${b ? `<button type="button" class="btn danger block" data-act="unbed" data-id="${b.id}">Take this bed out</button>` : ''}
      </form>`);
  }
  /** The beds to choose from for a stay, each saying whether it is free. */
  function bedOptions(stay, g) {
    const ok = Core.isDay(stay.from) && Core.isDay(stay.to) && stay.from < stay.to && Core.daysTo(stay.to, stay.from) <= Core.LIMITS.stay;
    const beds = ok ? Core.roomFor(state.doc, stay, g ? g.id : '') : Core.bedsOf(state.doc).map((b) => ({ ...b, free: b.sleeps, withThem: [] }));
    const cur = g ? g.bed : '';
    return `<option value="">Not decided yet</option>${beds.map((b) => `<option value="${b.id}"${cur === b.id ? ' selected' : ''}>${esc(Core.bedLabel(b))} - ${b.free <= 0 ? `full (${esc(Core.names(b.withThem))})` : b.withThem.length ? `with ${esc(Core.names(b.withThem))}` : 'free'}</option>`).join('')}`;
  }
  function guestSheet(g) {
    const last = Core.guestsOf(state.doc).slice(-1)[0];
    const from = g ? g.from : last ? last.from : Core.addDays(today(), 1);
    const to = g ? g.to : last ? last.to : Core.addDays(today(), 3);
    openSheet(g ? 'Change a person' : 'Add a person', `<h2>${g ? esc(g.name) : 'Who’s coming?'}</h2>
      <form data-form="guest" data-id="${g ? g.id : ''}">
        <label class="field"><span>First name</span><input class="input" name="name" maxlength="${Core.LIMITS.name}" value="${g ? esc(g.name) : ''}" autocomplete="off"></label>
        <div class="two">
          <label class="field"><span>Arrives</span><input class="input" type="date" name="from" value="${esc(from)}"></label>
          <label class="field"><span>Leaves</span><input class="input" type="date" name="to" value="${esc(to)}"></label>
        </div>
        <label class="field"><span>Sleeping in</span><select class="input" name="bed" id="bedPick">${bedOptions({ from, to }, g)}</select></label>
        ${Core.bedsOf(state.doc).length ? '' : '<p class="muted small hint">There are no beds on the plan yet - add them under Beds.</p>'}
        <p class="err" id="guestErr" hidden></p>
        <button type="submit" class="btn block">${g ? 'Save' : 'Add them'}</button>
        ${g ? `<button type="button" class="btn danger block" data-act="unguest" data-id="${g.id}">Not coming any more</button>` : ''}
      </form>`);
  }
  async function submitBed(form) {
    const id = form.dataset.id || newId('b');
    const bed = { name: form.elements.name.value, room: form.elements.room.value, sleeps: Number(form.elements.sleeps.value) };
    try { Core.act(state.doc, { t: 'bed', id, bed }, ctx()); } catch (e) { showErr('bedErr', e.message); return; }
    hideSheet();
    if (!form.dataset.id && !Object.keys(state.doc.guests).length) state.tab = 'beds';
    await change({ t: 'bed', id, bed });
    render();
    toast(form.dataset.id ? 'Saved.' : 'Bed added.');
  }
  async function submitGuest(form) {
    const id = form.dataset.id || newId('g');
    const guest = { name: form.elements.name.value, from: form.elements.from.value, to: form.elements.to.value, bed: form.elements.bed.value };
    try { Core.act(state.doc, { t: 'guest', id, guest }, ctx()); } catch (e) { showErr('guestErr', e.message); return; }
    hideSheet();
    await change({ t: 'guest', id, guest });
    render();
    toast(form.dataset.id ? 'Saved.' : `${Core.tidy(guest.name)} is on the plan.`);
  }
  async function submitDetails(form) {
    try { Core.act(state.doc, { t: 'details', title: form.elements.title.value }, ctx()); } catch (e) { showErr('detailsErr', e.message); return; }
    await change({ t: 'details', title: form.elements.title.value });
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
    if (state.share || Object.keys(state.doc.beds).length || Object.keys(state.doc.guests).length) {
      pending = link;
      openSheet('Open this plan', `<h2>Open this plan?</h2>
        <p>This phone already has a plan of its own. Opening this one replaces it here.</p>
        <button type="button" class="btn block" data-act="take-link">Open this plan</button>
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
      state.tab = 'nights'; state.night = '';
      toast('Plan opened.');
    } catch (e) {
      state.share = was;
      toast(e.code === 'gone' ? 'That link doesn’t open a plan any more.' : e.message);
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
    state.tab = 'nights'; state.night = '';
    render();
    main.focus();
  }
  function leaveDemo() {
    if (!state.demo) return;
    state.demo = false;
    state.doc = mine ? mine.doc : readLocal();
    state.share = mine ? mine.share : null;
    mine = null;
    state.tab = 'nights'; state.night = '';
    if (location.hash === '#try') history.replaceState(null, '', location.pathname + location.search);
    render();
  }

  /* ---------------------------------------------------------------- *
   * Taps
   * ---------------------------------------------------------------- */
  const acts = {
    home(e) { e.preventDefault(); closeSheet(); state.tab = 'nights'; state.night = ''; render(); window.scrollTo(0, 0); },
    tab(e, el) { state.tab = el.dataset.tab; render(); window.scrollTo(0, 0); main.focus({ preventScroll: true }); },
    night(e, el) { if (Core.isDay(el.dataset.night)) { state.night = el.dataset.night; state.tab = 'nights'; render(); const on = document.querySelector('.nbtn[aria-pressed="true"]'); if (on) on.focus({ preventScroll: true }); } },
    bed(e, el) { bedSheet(el.dataset.id ? Core.bedsOf(state.doc).find((b) => b.id === el.dataset.id) : null); },
    guest(e, el) { guestSheet(el.dataset.id ? Core.guestsOf(state.doc).find((g) => g.id === el.dataset.id) : null); },
    kind(e, el) {
      const k = Core.KINDS[Number(el.dataset.k)];
      const form = el.closest('form');
      if (!k || !form) return;
      form.elements.name.value = k.name; form.elements.sleeps.value = String(k.sleeps);
      form.elements.room.focus();
    },
    close() { pending = null; closeSheet(); },
    async unbed(e, el) { const id = el.dataset.id; hideSheet(); await change({ t: 'unbed', id }); render(); toast('Bed taken out. Anyone in it needs a new one.'); },
    async unguest(e, el) { const id = el.dataset.id; hideSheet(); await change({ t: 'unguest', id }); render(); toast('Taken off the plan.'); },
    'copy-plan'() { copy(Core.sayText(state.doc, today()), 'Copied.'); },
    'copy-link'() { copy(linkUrl(), 'Link copied.'); },
    'send-link'() { navigator.share({ title: 'Bunked', text: state.doc.title, url: linkUrl() }).catch(() => {}); },
    share() { startShare(); },
    unshare() {
      openSheet('Switch the link off', `<h2>Switch the link off?</h2><p>The link stops working and the copy on our server is deleted. This phone keeps the plan; any other phone keeps what it last saw.</p>
        <button type="button" class="btn danger block" data-act="unshare-yes">Switch it off</button><button type="button" class="btn ghost block" data-act="close">Keep the link</button>`);
    },
    'unshare-yes'() { stopShare(); },
    'take-link'() { const l = pending; pending = null; hideSheet(); if (l) takeLink(l); },
    demo() { closeSheet(); enterDemo(); window.scrollTo(0, 0); },
    'leave-demo'() { leaveDemo(); window.scrollTo(0, 0); },
    wipe() {
      openSheet('Start again', `<h2>Start again?</h2><p>Every bed and every person comes off this phone. It can’t be undone.</p>
        <button type="button" class="btn danger block" data-act="wipe-yes">Start again</button><button type="button" class="btn ghost block" data-act="close">Keep it</button>`);
    },
    'wipe-yes'() { ls.del(LIST_KEY); state.doc = blank(); state.tab = 'nights'; state.night = ''; closeSheet(); toast('Cleared.'); },
  };
  document.addEventListener('click', (e) => {
    const el = e.target.closest('[data-act]');
    if (!el) return;
    const fn = acts[el.dataset.act];
    if (fn) fn(e, el);
  });
  const forms = { bed: submitBed, guest: submitGuest, details: submitDetails };
  document.addEventListener('submit', (e) => {
    const f = e.target.closest('form[data-form]');
    if (!f) return;
    e.preventDefault();
    if (forms[f.dataset.form]) forms[f.dataset.form](f);
  });
  // Changing the days in the "who's coming" sheet re-reads which beds are free.
  document.addEventListener('change', (e) => {
    const f = e.target.closest('form[data-form="guest"]');
    if (!f || (e.target.name !== 'from' && e.target.name !== 'to')) return;
    const g = f.dataset.id ? Core.guestsOf(state.doc).find((x) => x.id === f.dataset.id) : null;
    const keep = f.elements.bed.value;
    $('bedPick').innerHTML = bedOptions({ from: f.elements.from.value, to: f.elements.to.value }, g ? { ...g, bed: keep } : { id: '', bed: keep });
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
  // A plan on a link is re-read every 10 seconds while the page is showing.
  setInterval(() => { if (state.share && !state.demo && document.visibilityState === 'visible' && !sheetOpen()) refresh(true); }, 10000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') refresh(true); });
}());
