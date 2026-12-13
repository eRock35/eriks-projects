// Included's page. The rules are in included-core.js; this file draws what
// they say and sends taps. A list lives on this phone (localStorage) until
// it is shared; a shared list is read from and written to the server, and
// this phone keeps a copy. See ../CLAUDE.md.
//
// Every URL is relative to BASE, so the app works under any mount. No
// inline script, no on*= handler and no style attribute: clicks come
// through one listener on `data-act`.
(function () {
  'use strict';
  const Core = window.IncludedCore;
  const Demo = window.IncludedDemo;
  const BASE = location.pathname.replace(/[^/]*$/, '');
  const LIST_KEY = 'included-list-v1';
  const SHARE_KEY = 'included-share-v1';
  const $ = (id) => document.getElementById(id);
  const main = $('main'), sheet = $('sheet'), sheetBack = $('sheetBack');

  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  function today() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }
  function newId() {
    const b = new Uint8Array(4);
    crypto.getRandomValues(b);
    return `g${Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('')}`;
  }
  const ls = {
    get(k) { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch (e) { return null; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* private mode: the page still works until it is closed */ } },
    del(k) { try { localStorage.removeItem(k); } catch (e) { /* nothing to remove */ } },
  };

  /* ---------------------------------------------------------------- *
   * State
   * ---------------------------------------------------------------- */
  const blank = () => ({ id: '', title: 'Our list', when: Core.nextBigDay(today()), spare: false, v: 0, items: {} });
  function readLocal() {
    const d = ls.get(LIST_KEY);
    if (!d || typeof d !== 'object') return blank();
    const v = Core.view({ ...d, v: Number(d.v) || 0 });
    return { ...v, when: v.when || Core.nextBigDay(today()), v: Number(v.t) || 0 };
  }
  const state = {
    doc: readLocal(),
    share: (() => { const s = ls.get(SHARE_KEY); return s && Core.isListId(s.id) && Core.isKey(s.key) ? s : null; })(),
    demo: false,
    tab: 'gifts',
    just: false,   // the ring has just closed
    busy: false,
  };
  let mine = null; // this phone's own list, set aside while the example is open

  function save() {
    if (state.demo) return;
    const d = state.doc;
    ls.set(LIST_KEY, { title: d.title, when: d.when, spare: d.spare, v: d.v, items: d.items });
  }
  function setDoc(g) {
    state.doc = { ...g, v: Number(g.t) || 0 };
    save();
  }

  /* ---------------------------------------------------------------- *
   * The server (only for a shared list)
   * ---------------------------------------------------------------- */
  async function api(method, url, body) {
    const headers = {};
    if (state.share) headers['X-Included-Link'] = state.share.key;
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
  async function change(action) {
    const before = state.doc;
    const wasReady = Core.plan(before, today()).allReady;
    let c;
    try {
      c = Core.act(before, action, { now: Date.now(), today: today() });
    } catch (e) { toast(e.message); return false; }
    if (!Core.changed(c)) return true;
    const next = Core.patch(before, c);
    state.doc = { ...Core.view({ ...next, v: before.v + 1 }), v: before.v + 1 };
    state.doc.when = state.doc.when || before.when;
    state.just = !wasReady && Core.plan(state.doc, today()).allReady;
    save();
    render();
    if (state.just) say('Everything is ready.');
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
    if (state.demo) return '<p class="ribbon">This is an example - the Okafor house, a few days out. Tap anything; nothing is saved. <button type="button" class="link-btn" data-act="leave-demo">Back to your own list</button></p>';
    if (state.share) return '<p class="ribbon">Shared: whoever has the link sees and ticks the same list.</p>';
    return '';
  }

  function landing() {
    return `<section class="hero">
      <h1>Batteries not included? Sorted before the big morning.</h1>
      <p class="lede">List the presents. Included adds up every battery to buy, and makes the checklist for the night before: what to charge, what to build, and what needs an update before anyone can play.</p>
      <div class="btn-row">
        <button type="button" class="btn" data-act="add">Add the first present</button>
        <button type="button" class="btn ghost" data-act="demo">See an example</button>
      </div>
    </section>
    <section class="section">
      <h2>How it works</h2>
      <ol class="steps">
        <li><span class="n">1</span><div><h3>List what you’ve bought</h3><p class="muted mb0">Tap a usual one - a remote-control car, a console, a bike - or type your own, and say what it takes.</p></div></li>
        <li><span class="n">2</span><div><h3>Buy the batteries in one go</h3><p class="muted mb0">One list by size: “14 AA - 4 packs of 4”. Tick each off at the shop.</p></div></li>
        <li><span class="n">3</span><div><h3>Do the night before, the night before</h3><p class="muted mb0">Charge it, build it, run the update - and find the small screwdriver while the shops are open.</p></div></li>
      </ol>
    </section>
    <section class="section">
      <p class="muted small">Free, no sign-in, no AI. Your list stays on this phone unless you share it with one other person by a link. A present’s name and a first name are all it holds.</p>
    </section>`;
  }

  function standCard(p) {
    const bits = [];
    if (p.toBuy) bits.push(`${plural(p.toBuy, 'battery', 'batteries')} to buy`);
    if (p.left) bits.push(`${plural(p.left, 'job', 'jobs')} for the night before`);
    const how = p.allReady ? 'Every present is ready. Go to bed.' : (bits.join(' · ') || 'Nothing needs doing yet.');
    return `<div class="card stand">${ring(p.ready, p.count, state.just)}
      <div><p class="k">${esc(p.dayWords)}</p><p class="what">${esc(p.countdown)}</p><p class="how">${esc(how)}</p></div></div>`;
  }

  function giftRow(it) {
    const needs = Core.needsOf(it);
    const sub = [];
    if (it.who) sub.push(`For ${esc(it.who)}`);
    if (it.cell && it.inc) sub.push(`${it.n} ${esc(Core.cellOf(it.cell).label)} in the box`);
    if (it.tool) sub.push('needs a screwdriver');
    if (!needs.length && !it.cell) sub.push('needs nothing');
    const btns = needs.map((k) => `<button type="button" class="need" data-act="tick" data-id="${it.id}" data-k="${k}" aria-pressed="${it.done[k] === true}"><span class="box">${TICK}</span>${esc(Core.needLabel(it, k))}</button>`).join('');
    return `<li class="gift"><div class="head"><div class="grow"><div class="t">${esc(it.name)}</div>${sub.length ? `<div class="s">${sub.join(' · ')}</div>` : ''}</div>`
      + (Core.isReady(it) ? '<span class="readytag">Ready</span>' : '')
      + `<button type="button" class="ibtn" data-act="edit" data-id="${it.id}" aria-label="Change ${esc(it.name)}">${PENCIL}</button></div>`
      + (btns ? `<div class="needs">${btns}</div>` : '') + '</li>';
  }

  function giftsPage(p) {
    if (!p.count && !state.demo && !state.share) return landing();
    return `${ribbon()}<div class="g-head"><h1>${esc(state.doc.title)}</h1></div>
      ${p.count ? standCard(p) : '<p class="empty">No presents on the list yet.</p>'}
      <section class="section first">
        <div class="section-title"><h2>Presents</h2><span class="tag num">${p.ready} of ${p.count} ready</span></div>
        <ul class="list">${p.items.map(giftRow).join('')}</ul>
        <div class="addbar"><button type="button" class="btn" data-act="add">Add a present</button></div>
      </section>`;
  }

  function shopPage(p) {
    const rows = p.shop.map((r) => {
      const packs = r.pack > 1 && r.total ? `${plural(r.packs, 'pack', 'packs')} of ${r.pack}` : '';
      const forWho = r.for.map((f) => `${esc(f.label)} ×${f.n}`).join(', ');
      const sub = r.got ? `Bought · ${forWho}` : [packs, r.spare ? `${r.spare} spare` : '', forWho].filter(Boolean).join(' · ');
      return `<li class="buy${r.got ? ' got' : ''}"><span class="n">${r.got ? r.bought : r.total}</span>
        <div><div class="t">${esc(r.label)}</div><div class="s">${sub}</div></div>
        <button type="button" class="btn small ${r.got ? 'quiet' : 'ghost'}" data-act="got" data-cell="${r.cell}" aria-pressed="${r.got}">${r.got ? 'Bought' : 'Got them'}</button></li>`;
    }).join('');
    const boxed = p.boxed.length ? `<div class="note"><p class="t">Said to be in the box</p><p>${p.boxed.map(esc).join(', ')}. Worth a look before the day - the ones in the box are often for the shop’s demo and run flat fast.</p></div>` : '';
    const tools = p.tools.length ? `<div class="note"><p class="t">A small cross-head screwdriver</p><p>Battery doors and bolts on: ${p.tools.map(esc).join(', ')}.</p></div>` : '';
    return `${ribbon()}<div class="g-head"><h1>Batteries to buy</h1><p class="sub">${p.toBuy ? `${plural(p.toBuy, 'battery', 'batteries')} in all` : (p.shop.length ? 'All bought.' : 'Nothing on the list takes batteries you need to buy.')}</p></div>
      ${rows ? `<ul class="list mt16">${rows}</ul>` : ''}
      ${p.shop.length ? `<label class="check mt16"><input type="checkbox" id="spare" data-act="spare"${state.doc.spare ? ' checked' : ''}><span>Add a spare pack of AA and AAA</span></label>
      <div class="btn-row mt8"><button type="button" class="btn ghost" data-act="copy-shop">Copy the list</button></div>` : ''}
      ${tools}${boxed}
      <p class="muted small mt24">The counts are what you typed, and the usual ones are guesses. The box says what it really takes.</p>`;
  }

  function tickRow(k, r, tag) {
    return `<li><button type="button" class="tick" data-act="tick" data-id="${r.id}" data-k="${k}" aria-pressed="${r.done}"><span class="box">${TICK}</span><span class="t">${esc(r.label)}</span>${tag ? `<span class="tag">${esc(tag)}</span>` : ''}</button></li>`;
  }
  function evePage(p) {
    const sec = (title, sub, rows) => (rows ? `<section class="section first"><div class="section-title"><h2>${title}</h2>${sub ? `<span class="tag">${esc(sub)}</span>` : ''}</div><ul class="list">${rows}</ul></section>` : '');
    const charge = p.charge.map((r) => tickRow('c', r)).join('');
    const build = p.build.map((r) => tickRow('a', r, Core.minutes(r.build))).join('');
    const update = p.update.map((r) => tickRow('u', r)).join('');
    const any = charge || build || update;
    const tools = p.tools.length ? `<div class="note"><p class="t">Find the small screwdriver now</p><p>You’ll want it for: ${p.tools.map(esc).join(', ')}.</p></div>` : '';
    return `${ribbon()}<div class="g-head"><h1>The night before</h1><p class="sub">${esc(p.dayWords)}${p.countdown ? ` · ${esc(p.countdown)}` : ''}</p></div>
      ${any ? '' : '<p class="empty">Nothing to charge, build or update. Lucky you.</p>'}
      ${sec('Charge', 'Plug in before bed', charge)}
      ${sec('Build', p.buildWords ? `About ${p.buildWords} left` : 'All built', build)}
      ${sec('Update and set up', 'It can take an hour', update)}
      ${tools}
      ${update ? '<p class="muted small mt24">A console or tablet often wants a long download and an account before it does anything. Do it once, then put it back in the box.</p>' : ''}`;
  }

  function morePage(p) {
    const share = state.demo ? '<p class="muted">The example can’t be shared.</p>'
      : state.share
        ? `<p class="muted">Whoever has this link sees the same list and can tick things off. Send it to one person you trust with the surprise.</p>
           <code class="linkbox" id="linkbox">${esc(linkUrl())}</code>
           <div class="btn-row"><button type="button" class="btn" data-act="copy-link">Copy the link</button>${navigator.share ? '<button type="button" class="btn ghost" data-act="send-link">Send it</button>' : ''}<button type="button" class="btn danger" data-act="unshare">Stop sharing</button></div>`
        : `<p class="muted">Doing this with someone? Make a link: you both see the same list, and a tick on one phone shows on the other. No account for either of you.</p>
           <div class="btn-row"><button type="button" class="btn" data-act="share"${state.busy ? ' disabled' : ''}>Share the list</button></div>`;
    return `${ribbon()}<div class="g-head"><h1>More</h1></div>
      <section class="section first"><h2>Share with one other person</h2>${share}</section>
      <section class="section"><h2>The list</h2>
        <form data-form="details">
          <label class="field mt16"><span>Its name</span><input class="input" name="title" maxlength="${Core.LIMITS.title}" value="${esc(state.doc.title)}" autocomplete="off"></label>
          <label class="field"><span>The day it has to be ready for</span><input class="input" type="date" name="when" value="${esc(state.doc.when)}"></label>
          <p class="err" id="detailsErr" hidden></p>
          <button type="submit" class="btn ghost">Save</button>
        </form>
      </section>
      ${state.demo ? '' : `<section class="section"><h2>See an example</h2><p class="muted">A made-up house a few days out, to tap around.</p><button type="button" class="btn ghost" data-act="demo">Open the example</button></section>
      <section class="section"><h2>Start again</h2><p class="muted">${state.share ? 'Stop sharing first; then you can clear this phone’s list.' : `Takes all ${plural(p.count, 'present', 'presents')} off this phone. It can’t be undone.`}</p>${state.share ? '' : '<button type="button" class="btn danger" data-act="wipe">Clear the list</button>'}</section>`}
      <section class="section"><h2>What this keeps</h2>
        <p class="muted">A present’s name, a first name, and what it needs. Until you share, all of it stays on this phone. A shared list is kept on our server so two phones can see it, and deleted 60 days after it was last changed - or at once when you stop sharing. No email, no address, no account, no AI.</p>
        <p class="muted small">Battery counts for the usual presents are guesses. The box is right.</p>
      </section>`;
  }

  function render() {
    const p = Core.plan(state.doc, today());
    const inList = p.count > 0 || state.demo || Boolean(state.share);
    if (!inList) state.tab = 'gifts';
    $('tabbar').hidden = !inList;
    $('topnav').hidden = !inList;
    for (const b of document.querySelectorAll('[data-act="tab"]')) {
      if (b.dataset.tab === state.tab) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
    }
    main.innerHTML = state.tab === 'shop' ? shopPage(p) : state.tab === 'eve' ? evePage(p) : state.tab === 'more' ? morePage(p) : giftsPage(p);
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

  function giftSheet(it) {
    const v = it || { name: '', who: '', cell: '', n: 2, inc: false, charge: false, build: 0, tool: false, update: false };
    const presets = it ? '' : `<h3>A usual one</h3><div class="picks">${Core.PRESETS.map((p) => `<button type="button" class="gbtn" data-act="preset" data-id="${p.id}">${esc(p.label)}</button>`).join('')}</div>`;
    const cells = ['<option value="">No batteries</option>'].concat(Core.CELLS.map((c) => `<option value="${c.id}"${v.cell === c.id ? ' selected' : ''}>${esc(c.label)}</option>`)).join('');
    const counts = Array.from({ length: Core.LIMITS.count }, (_, i) => `<option value="${i + 1}"${Number(v.n) === i + 1 ? ' selected' : ''}>${i + 1}</option>`).join('');
    const builds = Core.BUILD.map((m) => `<option value="${m}"${Number(v.build) === m ? ' selected' : ''}>${m ? Core.minutes(m) : 'No building'}</option>`).join('');
    const chk = (name, label, on) => `<label class="check"><input type="checkbox" name="${name}"${on ? ' checked' : ''}><span>${label}</span></label>`;
    openSheet(it ? 'Change a present' : 'Add a present', `<h2>${it ? 'Change a present' : 'Add a present'}</h2>
      <form data-form="gift"${it ? ` data-id="${it.id}"` : ''}>
        ${presets}
        <label class="field"><span>What is it?</span><input class="input" name="name" maxlength="${Core.LIMITS.name}" value="${esc(v.name)}" autocomplete="off" required></label>
        <label class="field"><span>Who is it for? (a first name, if you like)</span><input class="input" name="who" maxlength="${Core.LIMITS.who}" value="${esc(v.who)}" autocomplete="off"></label>
        <div class="two">
          <label class="field"><span>Batteries</span><select class="input" name="cell">${cells}</select></label>
          <label class="field"><span>How many</span><select class="input" name="n">${counts}</select></label>
        </div>
        ${chk('inc', 'The batteries are in the box', v.inc)}
        ${chk('charge', 'It needs charging first', v.charge)}
        ${chk('update', 'It needs an update or setting up', v.update)}
        ${chk('tool', 'It needs a small screwdriver', v.tool)}
        <label class="field mt8"><span>Building it takes</span><select class="input" name="build">${builds}</select></label>
        <p class="err" id="giftErr" hidden></p>
        <button type="submit" class="btn block">${it ? 'Save' : 'Add it'}</button>
        ${it ? `<button type="button" class="btn danger block" data-act="del" data-id="${it.id}">Take it off the list</button>` : ''}
      </form>`);
  }
  function fillPreset(id) {
    const p = Core.PRESETS.find((x) => x.id === id);
    const f = sheet.querySelector('form[data-form="gift"]');
    if (!p || !f) return;
    f.elements.name.value = p.label;
    f.elements.cell.value = p.cell || '';
    f.elements.n.value = String(p.n || 2);
    f.elements.inc.checked = false;
    f.elements.charge.checked = p.charge === true;
    f.elements.update.checked = p.update === true;
    f.elements.tool.checked = p.tool === true;
    f.elements.build.value = String(p.build || 0);
    for (const b of sheet.querySelectorAll('[data-act="preset"]')) b.setAttribute('aria-pressed', String(b.dataset.id === id));
    f.elements.who.focus();
  }
  function readGift(f) {
    return {
      name: f.elements.name.value, who: f.elements.who.value,
      cell: f.elements.cell.value, n: Number(f.elements.n.value),
      inc: f.elements.inc.checked, charge: f.elements.charge.checked,
      update: f.elements.update.checked, tool: f.elements.tool.checked,
      build: Number(f.elements.build.value),
    };
  }
  function showErr(id, msg) { const el = $(id); if (el) { el.textContent = msg; el.hidden = false; } else toast(msg); }

  async function submitGift(f) {
    const id = f.dataset.id;
    const item = readGift(f);
    // Checked here first so the reason shows in the sheet, beside the form.
    try { Core.cleanItem(item, 1); } catch (e) { showErr('giftErr', e.message); return; }
    const action = id ? { t: 'edit', id, item } : { t: 'add', id: newId(), item };
    try { Core.act(state.doc, action, { now: Date.now(), today: today() }); } catch (e) { showErr('giftErr', e.message); return; }
    sheet.hidden = true; sheetBack.hidden = true; sheet.innerHTML = '';
    document.body.classList.remove('sheet-open');
    await change(action);
    say(id ? 'Saved.' : 'Added.');
  }
  async function submitDetails(f) {
    const action = { t: 'details', title: f.elements.title.value, when: f.elements.when.value };
    try { Core.act(state.doc, action, { now: Date.now(), today: today() }); } catch (e) { showErr('detailsErr', e.message); return; }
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
      const out = await api('POST', 'api/lists', { title: d.title, when: d.when, spare: d.spare, items: d.items });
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
    const own = Core.plan(state.doc, today()).count;
    if (state.share || own) {
      pending = link;
      openSheet('Open the shared list', `<h2>Open the shared list?</h2>
        <p>This phone already has a list of its own (${plural(own, 'present', 'presents')}). Opening the shared one replaces it here.</p>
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
      state.tab = 'gifts';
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
    const d = Demo.make(today());
    state.doc = { ...Core.view(d), v: 1 };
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
  const itemById = (id) => Core.itemsOf(state.doc).find((it) => it.id === id);
  const acts = {
    home(e) { e.preventDefault(); closeSheet(); state.tab = 'gifts'; render(); window.scrollTo(0, 0); },
    tab(e, el) { state.tab = el.dataset.tab; render(); window.scrollTo(0, 0); main.focus({ preventScroll: true }); },
    add() { giftSheet(null); },
    edit(e, el) { const it = itemById(el.dataset.id); if (it) giftSheet(it); },
    preset(e, el) { fillPreset(el.dataset.id); },
    close() { pending = null; closeSheet(); },
    tick(e, el) { change({ t: 'tick', id: el.dataset.id, k: el.dataset.k, on: el.getAttribute('aria-pressed') !== 'true' }); },
    got(e, el) { change({ t: 'got', cell: el.dataset.cell, on: el.getAttribute('aria-pressed') !== 'true' }); },
    async del(e, el) { const id = el.dataset.id; sheet.hidden = true; sheetBack.hidden = true; sheet.innerHTML = ''; document.body.classList.remove('sheet-open'); await change({ t: 'del', id }); toast('Taken off the list.'); },
    'copy-shop'() { copy(Core.shopText(state.doc, today()), 'Copied.'); },
    'copy-link'() { copy(linkUrl(), 'Link copied.'); },
    'send-link'() { navigator.share({ title: 'Included', text: `Our list: ${state.doc.title}`, url: linkUrl() }).catch(() => {}); },
    share() { startShare(); },
    unshare() {
      openSheet('Stop sharing', `<h2>Stop sharing?</h2><p>The link stops working and the shared copy is deleted. This phone keeps the list; the other phone keeps what it last saw.</p>
        <button type="button" class="btn danger block" data-act="unshare-yes">Stop sharing</button><button type="button" class="btn ghost block" data-act="close">Keep sharing</button>`);
    },
    'unshare-yes'() { stopShare(); },
    'take-link'() { const l = pending; pending = null; sheet.hidden = true; sheetBack.hidden = true; sheet.innerHTML = ''; document.body.classList.remove('sheet-open'); if (l) takeLink(l); },
    demo() { closeSheet(); enterDemo(); window.scrollTo(0, 0); },
    'leave-demo'() { leaveDemo(); window.scrollTo(0, 0); },
    wipe() {
      openSheet('Clear the list', `<h2>Clear the list?</h2><p>Every present comes off this phone. It can’t be undone.</p>
        <button type="button" class="btn danger block" data-act="wipe-yes">Clear it</button><button type="button" class="btn ghost block" data-act="close">Keep it</button>`);
    },
    'wipe-yes'() { ls.del(LIST_KEY); state.doc = blank(); state.tab = 'gifts'; closeSheet(); toast('Cleared.'); },
  };
  document.addEventListener('click', (e) => {
    const el = e.target.closest('[data-act]');
    if (!el || el.tagName === 'INPUT') return;
    const fn = acts[el.dataset.act];
    if (fn) fn(e, el);
  });
  document.addEventListener('change', (e) => {
    if (e.target.id === 'spare') change({ t: 'details', spare: e.target.checked });
  });
  document.addEventListener('submit', (e) => {
    const f = e.target.closest('form[data-form]');
    if (!f) return;
    e.preventDefault();
    if (f.dataset.form === 'gift') submitGift(f); else if (f.dataset.form === 'details') submitDetails(f);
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
