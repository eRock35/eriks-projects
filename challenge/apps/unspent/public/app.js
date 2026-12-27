// Unspent's page. The rules are in unspent-core.js; this file draws what
// they say and sends taps. A list lives on this phone (localStorage)
// until it is put on a link; a list on a link is read from and written
// to the server, and this phone keeps a copy. See ../CLAUDE.md.
//
// Every URL is relative to BASE, so the app works under any mount. No
// inline script, no on*= handler and no style attribute: clicks come
// through one listener on `data-act`, forms through one on `submit`.
(function () {
  'use strict';
  const Core = window.UnspentCore;
  const Demo = window.UnspentDemo;
  const BASE = location.pathname.replace(/[^/]*$/, '');
  const LIST_KEY = 'unspent-list-v1';
  const SHARE_KEY = 'unspent-share-v1';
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
  const blank = () => ({ id: '', title: 'Gift cards', cur: '$', v: 0, cards: {}, spends: {} });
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
    tab: 'cards',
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
  /** Today on this phone's own calendar, as the rules want it. */
  function today() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  /** "2027-03-31" -> "31 Mar 2027". */
  const showDay = (s) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || ''); return m ? `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]} ${m[1]}` : ''; };
  const whenOf = (at) => { const d = new Date(at); return `${d.getDate()} ${MONTHS[d.getMonth()]}`; };
  const money = (n) => Core.showMoney(n, state.doc.cur);

  /* ---------------------------------------------------------------- *
   * The server (only for a shared list)
   * ---------------------------------------------------------------- */
  async function api(method, url, body) {
    const headers = {};
    if (state.share) headers['X-Unspent-Link'] = state.share.key;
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
    if (state.demo) return '<p class="ribbon">This is an example - a made-up household’s cards. Tap anything; nothing is saved. <button type="button" class="link-btn" data-act="leave-demo">Back to your own cards</button></p>';
    if (state.share) return '<p class="ribbon">On a link: everyone with the link sees the same cards and can take a spend off them.</p>';
    return '';
  }

  function landing() {
    return `<section class="hero">
      <h1>The gift cards you were given - before they run out.</h1>
      <p class="lede">Write down each card: where it’s for, how much is on it and the date on the back. Take off what you spend. Unspent shows what’s left on every card and which one to use first.</p>
      <div class="btn-row">
        <button type="button" class="btn" data-act="setup">Add my cards</button>
        <button type="button" class="btn ghost" data-act="demo">See an example</button>
      </div>
    </section>
    <section class="section">
      <h2>How it works</h2>
      <ol class="steps">
        <li><span class="n">1</span><div><h3>Add each card</h3><p class="muted mb0">The shop, the amount, who it was from, and the date it runs out if it has one.</p></div></li>
        <li><span class="n">2</span><div><h3>Take off what you spend</h3><p class="muted mb0">Two taps at the till. What’s left is worked out for you.</p></div></li>
        <li><span class="n">3</span><div><h3>Use the right one first</h3><p class="muted mb0">“Maple Books runs out in 12 days: $25.00 left.” The one about to go is always at the top.</p></div></li>
      </ol>
    </section>
    <section class="section">
      <p class="muted small">Free, no sign-in, no AI. Never type a card’s number or PIN here - Unspent has nowhere to put them and does not want them. It keeps what you type; it cannot ask a shop what is really on a card. The cards stay on this phone unless you put them on a link.</p>
    </section>`;
  }

  /** The chip that says when a card runs out. */
  function dateChip(r) {
    if (r.state === 'used') return '<span class="chip s-quiet">Used up</span>';
    if (!r.exp) return '';
    if (r.state === 'lapsed') return `<span class="chip s-broken">Past its date (${esc(showDay(r.exp))})</span>`;
    if (r.state === 'soon') return `<span class="chip s-wait">Runs out ${Core.sayDays(r.days)}</span>`;
    return `<span class="chip s-quiet">Until ${esc(showDay(r.exp))}</span>`;
  }
  const cardRow = (r) => `<li class="item"><button type="button" class="open grow" data-act="card" data-id="${r.id}"><span class="t">${esc(r.shop)}</span><span class="s"><span class="num">${money(r.left)}</span> left${r.spent ? ` of <span class="num">${money(r.amount)}</span>` : ''}${r.from ? ` · from ${esc(r.from)}` : ''}</span>${dateChip(r) ? `<span class="chips">${dateChip(r)}</span>` : ''}</button>${r.left ? `<button type="button" class="btn small" data-act="spend" data-id="${r.id}">Spend<span class="vh"> from ${esc(r.shop)}</span></button>` : ''}</li>`;
  function cardsPage(p) {
    const notes = []; // each line is built from escaped names
    for (const r of p.soon.slice(0, 3)) notes.push(`${esc(r.shop)} runs out ${Core.sayDays(r.days)}: ${money(r.left)} left.`);
    if (p.soon.length > 3) notes.push(`And ${p.soon.length - 3} more in the next ${Core.LIMITS.soonDays} days.`);
    for (const g of p.shops) notes.push(`${g.n} cards for ${esc(g.shop)}: ${money(g.left)} between them. The one that runs out first is listed first.`);
    if (p.lapsed.length) notes.push(`Past ${p.lapsed.length === 1 ? 'its' : 'their'} date: ${p.lapsed.map((r) => esc(r.shop)).join(', ')} (${money(p.lost)}). Worth asking the shop.`);
    if (p.undated) notes.push(`${plural(p.undated, 'card has', 'cards have')} no date written down. Check the back.`);
    const stand = !p.count ? ''
      : `<div class="card stand${p.live.length && !notes.length ? ' ok' : ''}"><p class="k">Left to spend</p><p class="what num">${money(p.left)}</p><p class="how">on ${plural(p.live.length, 'card', 'cards')}${p.spent ? ` · ${money(p.spent)} spent so far` : ''}</p>${notes.length ? `<ul class="fixes">${notes.map((line) => `<li>${line}</li>`).join('')}</ul>` : p.live.length ? `<ul class="fixes"><li>Nothing runs out in the next ${Core.LIMITS.soonDays} days.</li></ul>` : ''}</div>`;
    const group = (title, rows) => (rows.length ? `<section class="section"><div class="section-title"><h2>${title}</h2><span class="tag">${rows.length}</span></div><ul class="list">${rows.map(cardRow).join('')}</ul></section>` : '');
    return `${ribbon()}<div class="g-head"><h1>${esc(state.doc.title)}</h1><p class="sub">Gift cards and vouchers</p></div>
      ${stand}
      <div class="addbar"><button type="button" class="btn" data-act="card"${p.full ? ' disabled' : ''}>Add a card</button></div>
      ${p.count ? '' : '<p class="empty">No cards yet. Add the first one - the shop, the amount and the date on the back.</p>'}
      ${group('To spend', p.live)}${group('Past their date', p.lapsed)}${group('Used up', p.used)}`;
  }

  function spentPage(p) {
    const byId = new Map(p.cards.map((r) => [r.id, r]));
    const all = Core.spendsOf(state.doc).slice().reverse();
    const rows = all.map((s) => `<li class="item"><span class="grow"><span class="t"><span class="num">${money(s.amt)}</span> · ${esc(byId.get(s.c).shop)}</span><span class="s">${esc(whenOf(s.at))}${s.note ? ` · ${esc(s.note)}` : ''}</span></span><button type="button" class="btn small ghost" data-act="unspend" data-id="${s.id}">Undo<span class="vh"> ${money(s.amt)} at ${esc(byId.get(s.c).shop)}</span></button></li>`).join('');
    return `${ribbon()}<div class="g-head"><h1>Spent</h1><p class="sub">${all.length ? `${money(p.spent)} in ${plural(all.length, 'spend', 'spends')}, newest first` : 'What has come off the cards'}</p></div>
      ${rows ? `<ul class="list mt16">${rows}</ul>` : '<p class="empty">Nothing spent yet. Tap “Spend” on a card when you use it.</p>'}`;
  }

  function morePage() {
    const share = state.demo ? '<p class="muted">The example can’t be put on a link.</p>'
      : state.share
        ? `<p class="muted">Send this to the other person who spends these cards. Anyone with it can see every card and change the list - so it is for your household, not a group chat.</p>
           <code class="linkbox" id="linkbox">${esc(linkUrl())}</code>
           <div class="btn-row"><button type="button" class="btn" data-act="copy-link">Copy the link</button>${navigator.share ? '<button type="button" class="btn ghost" data-act="send-link">Send it</button>' : ''}<button type="button" class="btn danger" data-act="unshare">Switch the link off</button></div>`
        : `<p class="muted">Right now the cards are only on this phone. Put them on a link and a partner sees the same list and can take a spend off from their own phone. No account.</p>
           <div class="btn-row"><button type="button" class="btn" data-act="share"${state.busy ? ' disabled' : ''}>Put it on a link</button></div>`;
    const signs = Core.CURS.map((c) => `<option value="${c}"${state.doc.cur === c ? ' selected' : ''}>${c || 'No sign'}</option>`).join('');
    return `${ribbon()}<div class="g-head"><h1>More</h1></div>
      <section class="section first"><h2>Share with your household</h2>${share}</section>
      <section class="section"><h2>Name and money sign</h2>
        <form data-form="details">
          <div class="two mt16">
            <label class="field"><span>What to call the list</span><input class="input" name="title" maxlength="${Core.LIMITS.title}" value="${esc(state.doc.title)}" autocomplete="off"></label>
            <label class="field"><span>Money sign</span><select class="input" name="cur">${signs}</select></label>
          </div>
          <p class="err" id="detailsErr" hidden></p>
          <button type="submit" class="btn ghost">Save</button>
        </form>
      </section>
      ${state.demo ? '' : `<section class="section"><h2>See an example</h2><p class="muted">A made-up household a few days after Christmas: six cards, one about to run out.</p><button type="button" class="btn ghost" data-act="demo">Open the example</button></section>
      <section class="section"><h2>Start again</h2><p class="muted">${state.share ? 'Switch the link off first; then you can clear this phone.' : 'Takes every card off this phone. It can’t be undone.'}</p>${state.share ? '' : '<button type="button" class="btn danger" data-act="wipe">Start again</button>'}</section>`}
      <section class="section"><h2>What this keeps</h2>
        <p class="muted">The list’s name and money sign; for each card the shop, the amount, who gave it and the date it runs out; and for each spend the amount, a note and when. Until you put it on a link, all of it stays on this phone. A list on a link is kept on our server so the other phone can open it, and deleted 400 days after it was last changed - or at once when you switch the link off. No email, no account, no AI, and nothing about who opened it.</p>
        <p class="muted">Never a card’s number, PIN or barcode: there is no box for one, and a long number typed anywhere is refused. So Unspent cannot spend a card or look one up - what is left is your own sums, and the shop’s till has the last word. Dates and rules about what happens after them vary by shop and by country; if a card is past its date, ask.</p>
      </section>`;
  }

  function render() {
    const any = state.made || state.demo || Boolean(state.share);
    if (!any) state.tab = 'cards';
    $('tabbar').hidden = !any;
    $('topnav').hidden = !any;
    for (const b of document.querySelectorAll('[data-act="tab"]')) {
      if (b.dataset.tab === state.tab) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
    }
    if (!any) { main.innerHTML = landing(); return; }
    const p = Core.plan(state.doc, today());
    main.innerHTML = state.tab === 'spent' ? spentPage(p) : state.tab === 'more' ? morePage(p) : cardsPage(p);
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
  const rowOf = (id) => Core.plan(state.doc, today()).cards.find((r) => r.id === id) || null;
  function cardSheet(r) {
    const hist = r && r.spends.length ? `<h3>Spent from it</h3><ul class="list">${r.spends.map((s) => `<li class="item"><span class="grow"><span class="t num">${money(s.amt)}</span><span class="s">${esc(whenOf(s.at))}${s.note ? ` · ${esc(s.note)}` : ''}</span></span><button type="button" class="btn small ghost" data-act="unspend" data-id="${s.id}">Undo<span class="vh"> ${money(s.amt)}</span></button></li>`).join('')}</ul>` : '';
    openSheet(r ? 'Change a card' : 'Add a card', `<h2>${r ? esc(r.shop) : 'Add a card'}</h2>
      ${r ? `<p class="muted"><span class="num">${money(r.left)}</span> left of <span class="num">${money(r.amount)}</span>.</p>` : ''}
      <form data-form="card" data-id="${r ? r.id : ''}">
        <label class="field"><span>Where is it for?</span><input class="input" name="shop" maxlength="${Core.LIMITS.shop}" value="${r ? esc(r.shop) : ''}" autocomplete="off" placeholder="Maple Books"></label>
        <div class="two">
          <label class="field"><span>How much was on it?</span><input class="input" name="amount" inputmode="decimal" maxlength="9" value="${r ? Core.showMoney(r.amount) : ''}" autocomplete="off" placeholder="25.00"></label>
          <label class="field"><span>Who was it from? (optional)</span><input class="input" name="from" maxlength="${Core.LIMITS.from}" value="${r ? esc(r.from) : ''}" autocomplete="off"></label>
        </div>
        <label class="field"><span>Runs out on (optional - check the back)</span><input class="input" type="date" name="exp" value="${r ? esc(r.exp) : ''}" min="2000-01-01" max="2099-12-31"></label>
        <p class="muted small hint">Not the card’s number or PIN - only what it’s worth.</p>
        <p class="err" id="cardErr" hidden></p>
        <button type="submit" class="btn block">${r ? 'Save' : 'Add it'}</button>
        ${r ? `<button type="button" class="btn danger block" data-act="uncard" data-id="${r.id}">Remove this card</button>` : ''}
      </form>${hist}`);
  }
  async function submitCard(form) {
    const id = form.dataset.id || newId('c');
    const amount = Core.parseMoney(form.elements.amount.value);
    if (amount === null) { showErr('cardErr', 'How much is on it? Like 25 or 25.00, up to 10,000.'); return; }
    const card = { shop: form.elements.shop.value, amount, from: form.elements.from.value, exp: form.elements.exp.value };
    try { Core.act(state.doc, { t: 'card', id, card }, ctx()); } catch (e) { showErr('cardErr', e.message); return; }
    hideSheet();
    await change({ t: 'card', id, card });
    render();
    toast(form.dataset.id ? 'Saved.' : 'Added.');
  }
  function spendSheet(r) {
    if (!r || !r.left) return;
    openSheet('Spend from a card', `<h2>${esc(r.shop)}</h2>
      <p class="muted"><span class="num">${money(r.left)}</span> left${r.exp ? ` · ${r.state === 'lapsed' ? 'past its date' : `until ${esc(showDay(r.exp))}`}` : ''}.</p>
      <form data-form="spend" data-id="${r.id}">
        <div class="two">
          <label class="field"><span>How much did you spend?</span><input class="input" name="amt" inputmode="decimal" maxlength="9" autocomplete="off" placeholder="${Core.showMoney(r.left)}"></label>
          <label class="field"><span>On what? (optional)</span><input class="input" name="note" maxlength="${Core.LIMITS.note}" autocomplete="off"></label>
        </div>
        <p class="err" id="spendErr" hidden></p>
        <button type="submit" class="btn block">Take it off</button>
        <button type="button" class="btn ghost block" data-act="spend-all" data-id="${r.id}">I spent all of it (${money(r.left)})</button>
      </form>`);
    const first = sheet.querySelector('input[name="amt"]');
    if (first) first.focus();
  }
  async function takeOff(cardId, amt, note) {
    const action = { t: 'spend', id: newId('s'), spend: { c: cardId, amt, note } };
    try { Core.act(state.doc, action, ctx()); } catch (e) { showErr('spendErr', e.message); return; }
    hideSheet();
    await change(action);
    render();
    const r = rowOf(cardId);
    toast(r && r.left ? `${money(r.left)} left at ${r.shop}.` : 'That card is used up.');
  }
  async function submitSpend(form) {
    const amt = Core.parseMoney(form.elements.amt.value);
    if (amt === null) { showErr('spendErr', 'How much? Like 12 or 12.50.'); return; }
    await takeOff(form.dataset.id, amt, form.elements.note.value);
  }
  async function submitDetails(form) {
    const action = { t: 'details', title: form.elements.title.value, cur: form.elements.cur.value };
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
    if (state.share || (state.made && Object.keys(state.doc.cards).length)) {
      pending = link;
      openSheet('Open this list', `<h2>Open this list?</h2>
        <p>This phone already has cards of its own. Opening this one replaces it here.</p>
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
      state.tab = 'cards';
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
    state.doc = { ...Core.view(Demo.make(Date.now())), v: 1 };
    state.tab = 'cards';
    render();
    main.focus();
  }
  function leaveDemo() {
    if (!state.demo) return;
    state.demo = false;
    state.doc = mine ? mine.doc : readLocal();
    state.share = mine ? mine.share : null;
    mine = null;
    state.tab = 'cards';
    if (location.hash === '#try') history.replaceState(null, '', location.pathname + location.search);
    render();
  }

  /* ---------------------------------------------------------------- *
   * Taps
   * ---------------------------------------------------------------- */
  const acts = {
    home(e) { e.preventDefault(); closeSheet(); state.tab = 'cards'; render(); window.scrollTo(0, 0); },
    tab(e, el) { state.tab = el.dataset.tab; render(); window.scrollTo(0, 0); main.focus({ preventScroll: true }); },
    setup() { save(); state.tab = 'cards'; render(); window.scrollTo(0, 0); cardSheet(null); },
    card(e, el) { cardSheet(el.dataset.id ? rowOf(el.dataset.id) : null); },
    spend(e, el) { spendSheet(rowOf(el.dataset.id)); },
    'spend-all'(e, el) { const r = rowOf(el.dataset.id); const f = el.closest('form'); if (r && r.left) takeOff(r.id, r.left, f ? f.elements.note.value : ''); },
    close() { pending = null; closeSheet(); },
    async uncard(e, el) {
      const r = rowOf(el.dataset.id);
      if (!r) { closeSheet(); return; }
      openSheet('Remove a card', `<h2>Remove ${esc(r.shop)}?</h2><p>The card and what was spent from it come off the list${r.left ? ` - with ${money(r.left)} still on it` : ''}. It can’t be undone.</p>
        <button type="button" class="btn danger block" data-act="uncard-yes" data-id="${r.id}">Remove it</button><button type="button" class="btn ghost block" data-act="close">Keep it</button>`);
    },
    async 'uncard-yes'(e, el) { const id = el.dataset.id; hideSheet(); await change({ t: 'uncard', id }); render(); toast('Removed.'); },
    async unspend(e, el) { const id = el.dataset.id; hideSheet(); await change({ t: 'unspend', id }); render(); toast('Put back on the card.'); },
    'copy-link'() { copy(linkUrl(), 'Link copied.'); },
    'send-link'() { navigator.share({ title: state.doc.title, text: `${state.doc.title} - what’s left on our gift cards`, url: linkUrl() }).catch(() => {}); },
    share() { startShare(); },
    unshare() {
      openSheet('Switch the link off', `<h2>Switch the link off?</h2><p>The link stops working for everyone and the copy on our server is deleted. This phone keeps the cards.</p>
        <button type="button" class="btn danger block" data-act="unshare-yes">Switch it off</button><button type="button" class="btn ghost block" data-act="close">Keep the link</button>`);
    },
    'unshare-yes'() { stopShare(); },
    'take-link'() { const l = pending; pending = null; hideSheet(); if (l) takeLink(l); },
    demo() { closeSheet(); enterDemo(); window.scrollTo(0, 0); },
    'leave-demo'() { leaveDemo(); window.scrollTo(0, 0); },
    wipe() {
      openSheet('Start again', `<h2>Start again?</h2><p>Every card comes off this phone. It can’t be undone.</p>
        <button type="button" class="btn danger block" data-act="wipe-yes">Start again</button><button type="button" class="btn ghost block" data-act="close">Keep them</button>`);
    },
    'wipe-yes'() { ls.del(LIST_KEY); state.doc = blank(); state.made = false; state.tab = 'cards'; closeSheet(); toast('Cleared.'); },
  };
  document.addEventListener('click', (e) => {
    const el = e.target.closest('[data-act]');
    if (!el) return;
    const fn = acts[el.dataset.act];
    if (fn) fn(e, el);
  });
  const forms = { card: submitCard, spend: submitSpend, details: submitDetails };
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
  // A list on a link is re-read every 20 seconds while the page is showing;
  // once a minute the page redraws anyway, so a new day moves the dates on.
  setInterval(() => { if (state.share && !state.demo && document.visibilityState === 'visible' && !sheetOpen() && state.tab !== 'more') refresh(true); }, 20000);
  setInterval(() => { if (document.visibilityState === 'visible' && !sheetOpen() && state.tab !== 'more') render(); }, 60000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') refresh(true); });
}());
