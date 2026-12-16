// Stamped's page. The rules are in stamped-core.js; this file draws what
// they say and sends taps. A list lives on this phone (localStorage) until
// it is shared; a shared list is read from and written to the server, and
// this phone keeps a copy. See ../CLAUDE.md.
//
// Every URL is relative to BASE, so the app works under any mount. No
// inline script, no on*= handler and no style attribute: clicks come
// through one listener on `data-act`.
(function () {
  'use strict';
  const Core = window.StampedCore;
  const Demo = window.StampedDemo;
  const BASE = location.pathname.replace(/[^/]*$/, '');
  const LIST_KEY = 'stamped-list-v1';
  const SHARE_KEY = 'stamped-share-v1';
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
  const blank = () => ({ id: '', title: 'Christmas cards', when: '', v: 0, cards: {} });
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
    tab: 'list',
    just: false,   // the ring has just closed
    busy: false,
  };
  let mine = null; // this phone's own list, set aside while the example is open

  function save() {
    if (state.demo) return;
    const d = state.doc;
    ls.set(LIST_KEY, { title: d.title, when: d.when, v: d.v, cards: d.cards });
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
    if (state.share) headers['X-Stamped-Link'] = state.share.key;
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
    return true;
  }
  async function change(action) {
    const wasAll = Core.plan(state.doc, today()).allPosted;
    let moved;
    try { moved = applyLocal(action); } catch (e) { toast(e.message); return false; }
    if (!moved) return true;
    state.just = !wasAll && Core.plan(state.doc, today()).allPosted;
    save();
    render();
    if (state.just) say('Every card is sent.');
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
    return `<svg class="ring${all ? ' all' : ''}${just ? ' just' : ''}" viewBox="0 0 88 88" role="img" aria-label="${done} of ${total} sent">`
      + `<circle class="track" cx="44" cy="44" r="${r}"/>`
      + (part > 0 ? `<circle class="fill" cx="44" cy="44" r="${r}" stroke-dasharray="${on} ${off}" transform="rotate(-90 44 44)"/>` : '')
      + `<text x="44" y="52" text-anchor="middle">${done}/${total}</text></svg>`;
  }

  /* ---------------------------------------------------------------- *
   * The pages
   * ---------------------------------------------------------------- */
  function ribbon() {
    if (state.demo) return '<p class="ribbon">This is an example - a made-up household, part-way through its cards. Tap anything; nothing is saved. <button type="button" class="link-btn" data-act="leave-demo">Back to your own list</button></p>';
    if (state.share) return '<p class="ribbon">Shared: whoever has the link sees and ticks the same list.</p>';
    return '';
  }

  function landing() {
    return `<section class="hero">
      <h1>The Christmas card list.</h1>
      <p class="lede">Who gets one, who’s written, who’s posted - and who sent you one first. Stamped counts the stamps to buy, puts the ones going abroad at the top, and keeps the list for next year.</p>
      <div class="btn-row">
        <button type="button" class="btn" data-act="paste">Add the names</button>
        <button type="button" class="btn ghost" data-act="demo">See an example</button>
      </div>
    </section>
    <section class="section">
      <h2>How it works</h2>
      <ol class="steps">
        <li><span class="n">1</span><div><h3>Type or paste the names</h3><p class="muted mb0">One a line: “The Hendersons”, “Auntie Bea”. Say which go abroad and which you’ll hand over.</p></div></li>
        <li><span class="n">2</span><div><h3>Tick as you go</h3><p class="muted mb0">Written, then posted. When one arrives from someone, tick “Got theirs” - if yours hasn’t gone, they jump to the top.</p></div></li>
        <li><span class="n">3</span><div><h3>Keep it</h3><p class="muted mb0">In January, “Next year” clears the ticks and keeps every name.</p></div></li>
      </ol>
    </section>
    <section class="section">
      <p class="muted small">Free, no sign-in, no AI. Names only - never an address; your address book keeps those. The list stays on this phone unless you share it by a link.</p>
    </section>`;
  }

  function standCard(p) {
    const stamps = p.stamps ? `${plural(p.stamps, 'stamp', 'stamps')} to buy${p.stampsAbroad ? ` · ${p.stampsAbroad} for abroad` : ''}` : (p.left ? 'No stamps to buy.' : '');
    const what = p.allPosted ? 'All sent' : (p.countdown || `${p.left} to go`);
    const how = p.allPosted ? 'Every card is written and gone. Put the kettle on.' : [p.countdown ? `${p.left} to go` : '', stamps].filter(Boolean).join(' · ');
    return `<div class="card stand">${ring(p.posted, p.total, state.just)}
      <div><p class="k">${p.dayWords ? `Last posting day: ${esc(p.dayWords)}` : 'No last posting day set'}</p><p class="what">${esc(what)}</p><p class="how">${esc(how)}</p></div></div>`;
  }

  const MARKS = [['w', 'Written'], ['p', 'Posted'], ['g', 'Got theirs']];
  function marks(c, only) {
    return MARKS.filter(([k]) => !only || only.includes(k)).map(([k, label]) => `<button type="button" class="mk${k === 'g' ? ' got' : ''}" data-act="mark" data-id="${c.id}" data-k="${k}" aria-pressed="${c[k] === true}"><span class="box">${TICK}</span>${k === 'p' && c.hand ? 'Handed over' : label}</button>`).join('');
  }
  function cardRow(c, only) {
    const sub = [c.abroad ? 'abroad' : '', c.hand ? 'by hand' : '', c.note].filter(Boolean).map(esc).join(' · ');
    return `<li class="cardrow"><div class="head"><div class="grow"><div class="t">${esc(c.name)}</div>${sub ? `<div class="s">${sub}</div>` : ''}</div>`
      + `<button type="button" class="ibtn" data-act="edit" data-id="${c.id}" aria-label="Change ${esc(c.name)}">${PENCIL}</button></div>`
      + `<div class="marks">${marks(c, only)}</div></li>`;
  }

  function listPage(p) {
    if (!p.total && !state.demo && !state.share) return landing();
    const groups = p.groups.map((g) => `<section class="section first">
        <div class="section-title"><h2>${esc(g.label)}</h2><span class="tag num">${g.posted} of ${g.total} sent</span></div>
        <ul class="list">${g.cards.map((c) => cardRow(c)).join('')}</ul>
      </section>`).join('');
    return `${ribbon()}<div class="g-head"><h1>${esc(state.doc.title)}</h1></div>
      ${p.total ? standCard(p) : '<p class="empty">No names on the list yet.</p>'}
      <div class="btn-row mt16"><button type="button" class="btn" data-act="add">Add a name</button><button type="button" class="btn ghost" data-act="paste">Paste a list</button></div>
      ${groups}`;
  }

  function todoPage(p) {
    const sec = (title, sub, rows, only, cls) => (rows.length ? `<section class="section${cls || ''}"><div class="section-title"><h2>${title}</h2><span class="tag">${esc(sub)}</span></div><ul class="list">${rows.map((c) => cardRow(c, only)).join('')}</ul></section>` : '');
    const stamps = p.stamps || p.byHand
      ? `<div class="note"><p class="t">${p.stamps ? `${plural(p.stamps, 'stamp', 'stamps')} to buy` : 'No stamps to buy'}</p><p>${[p.stampsHome ? `${p.stampsHome} ordinary` : '', p.stampsAbroad ? `${p.stampsAbroad} for abroad` : '', p.byHand ? `${p.byHand} go by hand and need none` : ''].filter(Boolean).join(' · ')}.</p></div>` : '';
    const done = p.allPosted ? '<div class="note"><p class="t">That’s the lot</p><p>Every card is written and gone.</p></div>' : '';
    return `${ribbon()}<div class="g-head"><h1>To do</h1><p class="sub">${p.dayWords ? `${esc(p.countdown)} · ${esc(p.dayWords)}` : `${p.posted} of ${p.total} sent`}</p></div>
      ${done}${stamps}
      ${sec('They sent one. You haven’t.', plural(p.owe.length, 'card', 'cards'), p.owe, ['w', 'p'], ' first')}
      ${sec('To write', `${p.toWrite.length} · abroad first`, p.toWrite, ['w'])}
      ${sec('Written, to post', `${p.toPost.length} · abroad first`, p.toPost, ['p'])}
      ${!p.total ? '<p class="empty">No names on the list yet.</p>' : ''}`;
  }

  function morePage(p) {
    const share = state.demo ? '<p class="muted">The example can’t be shared.</p>'
      : state.share
        ? `<p class="muted">Whoever has this link sees the same list and can tick things off. Send it to whoever is writing the other half.</p>
           <code class="linkbox" id="linkbox">${esc(linkUrl())}</code>
           <div class="btn-row"><button type="button" class="btn" data-act="copy-link">Copy the link</button>${navigator.share ? '<button type="button" class="btn ghost" data-act="send-link">Send it</button>' : ''}<button type="button" class="btn danger" data-act="unshare">Stop sharing</button></div>`
        : `<p class="muted">Two of you writing them? Make a link: you both see the same list, and a tick on one phone shows on the other. No account for either of you.</p>
           <div class="btn-row"><button type="button" class="btn" data-act="share"${state.busy ? ' disabled' : ''}>Share the list</button></div>`;
    return `${ribbon()}<div class="g-head"><h1>More</h1></div>
      <section class="section first"><h2>Share with one other person</h2>${share}</section>
      <section class="section"><h2>The list</h2>
        <form data-form="details">
          <label class="field mt16"><span>Its name</span><input class="input" name="title" maxlength="${Core.LIMITS.title}" value="${esc(state.doc.title)}" autocomplete="off"></label>
          <label class="field"><span>The last day to post (optional)</span><input class="input" type="date" name="when" value="${esc(state.doc.when)}"></label>
          <p class="muted small hint">Stamped does not know your post office’s last posting dates - they change every year and by country. Look yours up and type the earliest one; cards for abroad usually have to go sooner.</p>
          <p class="err" id="detailsErr" hidden></p>
          <button type="submit" class="btn ghost">Save</button>
        </form>
      </section>
      <section class="section"><h2>What’s left</h2><p class="muted">Who is still to write and post, as words for a message.</p>
        <div class="btn-row"><button type="button" class="btn ghost" data-act="copy-left">Copy what’s left</button></div>
      </section>
      <section class="section"><h2>Next year</h2><p class="muted">Clears every tick and keeps every name, ready for next December.</p>
        <div class="btn-row"><button type="button" class="btn ghost" data-act="again">Start next year’s list</button></div>
      </section>
      ${state.demo ? '' : `<section class="section"><h2>See an example</h2><p class="muted">A made-up household part-way through, to tap around.</p><button type="button" class="btn ghost" data-act="demo">Open the example</button></section>
      <section class="section"><h2>Start again</h2><p class="muted">${state.share ? 'Stop sharing first; then you can clear this phone’s list.' : `Takes all ${plural(p.total, 'name', 'names')} off this phone. It can’t be undone.`}</p>${state.share ? '' : '<button type="button" class="btn danger" data-act="wipe">Clear the list</button>'}</section>`}
      <section class="section"><h2>What this keeps</h2>
        <p class="muted">Names, which group, a short note and three ticks. Never an address: one typed by mistake is refused. Until you share, all of it stays on this phone. A shared list is kept on our server so two phones can see it, and deleted 400 days after it was last changed - or at once when you stop sharing. No email, no account, no AI.</p>
      </section>`;
  }

  function render() {
    const p = Core.plan(state.doc, today());
    const inList = p.total > 0 || state.demo || Boolean(state.share);
    if (!inList) state.tab = 'list';
    $('tabbar').hidden = !inList;
    $('topnav').hidden = !inList;
    for (const b of document.querySelectorAll('[data-act="tab"]')) {
      if (b.dataset.tab === state.tab) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
    }
    main.innerHTML = state.tab === 'owe' ? todoPage(p) : state.tab === 'more' ? morePage(p) : listPage(p);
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

  function hideSheet() {
    sheet.hidden = true; sheetBack.hidden = true; sheet.innerHTML = '';
    document.body.classList.remove('sheet-open');
  }
  function showErr(id, msg) { const el = $(id); if (el) { el.textContent = msg; el.hidden = false; } else toast(msg); }
  const groupOptions = (cur) => Core.GROUPS.map((g) => `<option value="${g.id}"${cur === g.id ? ' selected' : ''}>${esc(g.label)}</option>`).join('');
  let lastGroup = 'family';

  function cardSheet(c) {
    const v = c || { name: '', group: lastGroup, abroad: false, hand: false, note: '' };
    openSheet(c ? 'Change a name' : 'Add a name', `<h2>${c ? 'Change a name' : 'Add a name'}</h2>
      <form data-form="card"${c ? ` data-id="${c.id}"` : ''}>
        <label class="field"><span>The name, as it goes on the envelope</span><input class="input" name="name" maxlength="${Core.LIMITS.name}" value="${esc(v.name)}" autocomplete="off" placeholder="The Hendersons" required></label>
        <label class="field"><span>Group</span><select class="input" name="group">${groupOptions(v.group)}</select></label>
        <label class="check"><input type="checkbox" name="abroad"${v.abroad ? ' checked' : ''}><span>It’s going abroad</span></label>
        <label class="check"><input type="checkbox" name="hand"${v.hand ? ' checked' : ''}><span>By hand - no stamp</span></label>
        <label class="field mt8"><span>A note (optional)</span><input class="input" name="note" maxlength="${Core.LIMITS.note}" value="${esc(v.note)}" autocomplete="off"></label>
        <p class="err" id="cardErr" hidden></p>
        <button type="submit" class="btn block">${c ? 'Save' : 'Add them'}</button>
        ${c ? `<button type="button" class="btn danger block" data-act="del" data-id="${c.id}">Take them off the list</button>` : ''}
      </form>`);
    if (!c) sheet.querySelector('input[name="name"]').focus();
  }
  async function submitCard(f) {
    const id = f.dataset.id;
    const card = { name: f.elements.name.value, group: f.elements.group.value, abroad: f.elements.abroad.checked, hand: f.elements.hand.checked, note: f.elements.note.value };
    const action = id ? { t: 'edit', id, card } : { t: 'add', id: newId('c'), card };
    // Checked here first so the reason shows in the sheet, beside the form.
    try { Core.act(state.doc, action, ctx()); } catch (e) { showErr('cardErr', e.message); return; }
    lastGroup = card.group;
    hideSheet();
    await change(action);
    say(id ? 'Saved.' : 'Added.');
  }

  function pasteSheet() {
    openSheet('Add several names', `<h2>Add several names</h2>
      <form data-form="paste">
        <label class="field"><span>One name a line</span><textarea class="input" name="names" rows="8" autocomplete="off" placeholder="The Hendersons&#10;Auntie Bea&#10;Priya and Tom"></textarea></label>
        <label class="field"><span>Put them all in</span><select class="input" name="group">${groupOptions(lastGroup)}</select></label>
        <p class="muted small">Up to ${Core.LIMITS.bulk} at a time. Names only - a line with an address is refused.</p>
        <p class="err" id="pasteErr" hidden></p>
        <button type="submit" class="btn block">Add them</button>
      </form>`);
    sheet.querySelector('textarea').focus();
  }
  async function submitPaste(f) {
    const names = Core.splitNames(f.elements.names.value);
    const group = f.elements.group.value;
    if (!names.length) { showErr('pasteErr', 'Type at least one name.'); return; }
    // Names already on the list are left out, whatever their capitals.
    const have = new Set(Core.cardsOf(state.doc).map((c) => c.name.toLowerCase()));
    const fresh = names.filter((n) => !have.has(n.toLowerCase()));
    if (!fresh.length) { showErr('pasteErr', 'Those names are already on the list.'); return; }
    const cards = {};
    for (const name of fresh) cards[newId('c')] = { name, group };
    const action = { t: 'bulk', cards };
    try { Core.act(state.doc, action, ctx()); } catch (e) { showErr('pasteErr', e.message); return; }
    lastGroup = group;
    hideSheet();
    await change(action);
    toast(`Added ${plural(fresh.length, 'name', 'names')}${fresh.length < names.length ? `; ${names.length - fresh.length} already there` : ''}.`);
  }
  async function submitDetails(f) {
    const action = { t: 'details', title: f.elements.title.value, when: f.elements.when.value };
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
      const out = await api('POST', 'api/lists', { title: d.title, when: d.when, cards: d.cards });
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
    const own = Core.cardsOf(state.doc).length;
    if (state.share || own) {
      pending = link;
      openSheet('Open the shared list', `<h2>Open the shared list?</h2>
        <p>This phone already has a list of its own (${plural(own, 'name', 'names')}). Opening the shared one replaces it here.</p>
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
      state.tab = 'list';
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
    state.tab = 'list';
    render();
    main.focus();
  }
  function leaveDemo() {
    if (!state.demo) return;
    state.demo = false;
    state.doc = mine ? mine.doc : readLocal();
    state.share = mine ? mine.share : null;
    mine = null;
    state.tab = 'list';
    if (location.hash === '#try') history.replaceState(null, '', location.pathname + location.search);
    render();
  }

  /* ---------------------------------------------------------------- *
   * Taps
   * ---------------------------------------------------------------- */
  const acts = {
    home(e) { e.preventDefault(); closeSheet(); state.tab = 'list'; render(); window.scrollTo(0, 0); },
    tab(e, el) { state.tab = el.dataset.tab; render(); window.scrollTo(0, 0); main.focus({ preventScroll: true }); },
    add() { cardSheet(null); },
    paste() { pasteSheet(); },
    edit(e, el) { const c = Core.cardsOf(state.doc).find((x) => x.id === el.dataset.id); if (c) cardSheet(c); },
    close() { pending = null; closeSheet(); },
    mark(e, el) { change({ t: 'mark', id: el.dataset.id, k: el.dataset.k, on: el.getAttribute('aria-pressed') !== 'true' }); },
    async del(e, el) { const id = el.dataset.id; hideSheet(); await change({ t: 'del', id }); toast('Taken off the list.'); },
    'copy-left'() { copy(Core.leftText(state.doc, today()), 'Copied.'); },
    again() {
      openSheet('Next year', `<h2>Start next year’s list?</h2><p>Every tick comes off - written, posted and “got theirs” - on every phone. Every name stays.</p>
        <button type="button" class="btn block" data-act="again-yes">Clear the ticks</button><button type="button" class="btn ghost block" data-act="close">Not yet</button>`);
    },
    async 'again-yes'() { hideSheet(); await change({ t: 'reset' }); state.tab = 'list'; render(); toast('Ready for next year.'); },
    'copy-link'() { copy(linkUrl(), 'Link copied.'); },
    'send-link'() { navigator.share({ title: 'Stamped', text: 'Our card list', url: linkUrl() }).catch(() => {}); },
    share() { startShare(); },
    unshare() {
      openSheet('Stop sharing', `<h2>Stop sharing?</h2><p>The link stops working and the shared copy is deleted. This phone keeps the list; the other phone keeps what it last saw.</p>
        <button type="button" class="btn danger block" data-act="unshare-yes">Stop sharing</button><button type="button" class="btn ghost block" data-act="close">Keep sharing</button>`);
    },
    'unshare-yes'() { stopShare(); },
    'take-link'() { const l = pending; pending = null; hideSheet(); if (l) takeLink(l); },
    demo() { closeSheet(); enterDemo(); window.scrollTo(0, 0); },
    'leave-demo'() { leaveDemo(); window.scrollTo(0, 0); },
    wipe() {
      openSheet('Clear the list', `<h2>Clear the list?</h2><p>Every name comes off this phone. It can’t be undone.</p>
        <button type="button" class="btn danger block" data-act="wipe-yes">Clear it</button><button type="button" class="btn ghost block" data-act="close">Keep it</button>`);
    },
    'wipe-yes'() { ls.del(LIST_KEY); state.doc = blank(); state.tab = 'list'; closeSheet(); toast('Cleared.'); },
  };
  document.addEventListener('click', (e) => {
    const el = e.target.closest('[data-act]');
    if (!el) return;
    const fn = acts[el.dataset.act];
    if (fn) fn(e, el);
  });
  const forms = { card: submitCard, paste: submitPaste, details: submitDetails };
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
