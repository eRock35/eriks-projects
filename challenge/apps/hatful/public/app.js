// Hatful's page. The rules are in hatful-core.js; this file draws what
// they say and sends taps. A game lives on this phone (localStorage)
// until it is put on a link; from then it is read from and written to the
// server, and this phone keeps a copy. Opened by the guests' link (#v=)
// the page can put a slip in the hat and see how full it is: it is never
// sent what is on a slip, and stores nothing. See ../CLAUDE.md.
//
// The dice are here, not in the rules: which slip comes out of the hat is
// this page's pick (crypto.getRandomValues), and so is the turn's clock.
//
// Every URL is relative to BASE, so the app works under any mount. No
// inline script, no on*= handler and no style attribute: clicks come
// through one listener on `data-act`, forms through one on `submit`.
(function () {
  'use strict';
  const Core = window.HatfulCore;
  const Demo = window.HatfulDemo;
  const BASE = location.pathname.replace(/[^/]*$/, '');
  const LIST_KEY = 'hatful-list-v1';
  const SHARE_KEY = 'hatful-share-v1';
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
  const blank = () => ({ id: '', title: 'The hat', per: Core.LIMITS.perDefault, secs: 45, teams: ['Team A', 'Team B'], round: 0, turn: 0, v: 0, slips: {}, got: { r1: {}, r2: {}, r3: {} } });
  function readLocal() {
    const d = ls.get(LIST_KEY);
    if (!d || typeof d !== 'object') return blank();
    const v = Core.view({ ...d, v: Number(d.v) || 0 });
    return { ...v, v: Number(v.t) || 0 };
  }
  const state = {
    doc: readLocal(),
    made: Boolean(ls.get(LIST_KEY)),   // this phone has a game of its own
    share: (() => { const s = ls.get(SHARE_KEY); return s && Core.isListId(s.id) && Core.isKey(s.key) ? s : null; })(),
    viewer: null,  // {id, key, g}: opened by the guests' link; it can add a slip, and nothing is stored
    me: '',        // the first name a guest typed, kept only while the page is open
    turnOn: null,  // {id, ends}: a turn is running on this phone - the slip showing, and when time is up
    said: '',      // what the last turn ended with, shown until the next one starts
    demo: false,
    tab: 'hat',
    busy: false,
  };
  let mine = null; // this phone's own game, set aside while the example is open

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
    // The key asked for (a guest's page), else this phone's own.
    if (key) headers['X-Hatful-Link'] = key;
    else if (state.share) headers['X-Hatful-Link'] = state.share.key;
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
   *  shows at once, then - for a game on a link - on the server, whose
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
        if (state.share !== sh) return true; // the answer is for a game this page no longer shows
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
   * A turn: this phone's clock and this phone's pick from the hat
   * ---------------------------------------------------------------- */
  function pick(list, not) {
    const pool = list.length > 1 ? list.filter((s) => s.id !== not) : list;
    if (!pool.length) return null;
    const b = new Uint32Array(1);
    crypto.getRandomValues(b);
    return pool[b[0] % pool.length];
  }
  function stopTurn(said) { state.turnOn = null; state.said = said; }
  const secsLeft = () => (state.turnOn ? Math.max(0, Math.ceil((state.turnOn.ends - Date.now()) / 1000)) : 0);
  /** Time is up: the slip goes back in the hat and the next team is up. */
  async function timeUp() {
    if (!state.turnOn) return;
    const turn = state.doc.turn;
    stopTurn('Time! That slip goes back in the hat.');
    if (navigator.vibrate) { try { navigator.vibrate(300); } catch (e) { /* no buzz on this phone */ } }
    await change({ t: 'next', turn });
    render();
    say('Time is up.');
  }

  /* ---------------------------------------------------------------- *
   * The pages
   * ---------------------------------------------------------------- */
  function ribbon() {
    if (state.demo) return '<p class="ribbon">This is an example - a made-up family, part-way through round two. Tap anything; nothing is saved. <button type="button" class="link-btn" data-act="leave-demo">Back to your own game</button></p>';
    return '';
  }

  function landing() {
    return `<section class="hero">
      <h1>Names in a hat. No pen, no paper, no peeking.</h1>
      <p class="lede">The after-dinner game: everyone puts a few names in the hat - a person, a character, anything the room will know. Then three rounds with the same slips: describe it, one word only, act it out. Everyone adds from their own phone, nobody sees what anyone else wrote, and one phone runs the clock and keeps the score.</p>
      <div class="btn-row">
        <button type="button" class="btn" data-act="setup">Start a game</button>
        <button type="button" class="btn ghost" data-act="demo">See an example</button>
      </div>
    </section>
    <section class="section">
      <h2>How it works</h2>
      <ol class="steps">
        <li><span class="n">1</span><div><h3>Fill the hat</h3><p class="muted mb0">Send one link round the room, or pass this phone. A few slips each.</p></div></li>
        <li><span class="n">2</span><div><h3>Play three rounds</h3><p class="muted mb0">Teams take turns against the clock. Got it, or pass. When the hat is empty the slips go back in for the next round.</p></div></li>
        <li><span class="n">3</span><div><h3>Watch it get silly</h3><p class="muted mb0">By round three everyone knows what is in the hat - and has to mime it.</p></div></li>
      </ol>
    </section>
    <section class="section">
      <p class="muted small">Free, no sign-in, no AI. First names only. The game stays on this phone unless you put it on a link.</p>
    </section>`;
  }

  const scoreRow = (p) => `<ul class="scores">${p.scores.map((s, i) => `<li${p.up && p.up.i === i ? ' class="up"' : ''}><span class="nm">${esc(s.name)}</span><span class="sc num">${s.score}</span></li>`).join('')}</ul>`;

  /** Filling the hat: the host's page shows who has put in how many, and
   *  never what. */
  function fillPage(p) {
    const people = p.people.length ? `<ul class="where">${p.people.map((x) => `<li><span class="num">${x.n}</span> ${esc(x.name)}${x.full ? ' <span class="vh">(done)</span>' : ''}</li>`).join('')}</ul>` : '';
    const invite = state.demo ? ''
      : state.share ? `<section class="section"><h2>Everyone adds from their own phone</h2><p class="muted">Send this link round the room. It can put slips in the hat and nothing else - nobody can read the hat with it.</p>
          <code class="linkbox" id="lookbox">${esc(lookUrl())}</code>
          <div class="btn-row"><button type="button" class="btn ghost" data-act="copy-look">Copy the link</button>${navigator.share ? '<button type="button" class="btn ghost" data-act="send-look">Send it</button>' : ''}</div></section>`
        : `<section class="section"><h2>Everyone adds from their own phone</h2><p class="muted">Put the hat on a link and send it round the room - or skip this and pass this phone instead.</p>
          <div class="btn-row"><button type="button" class="btn ghost" data-act="share"${state.busy ? ' disabled' : ''}>Put the hat on a link</button></div></section>`;
    return `${ribbon()}<div class="g-head"><h1>${esc(state.doc.title)}</h1><p class="sub">${p.per} slips each · ${p.secs} seconds a turn · ${esc(p.teams.join(' v '))}</p></div>
      <div class="card stand"><p class="k">In the hat</p><p class="what num">${plural(p.count, 'slip', 'slips')}</p>${people}</div>
      <div class="btn-row mt16"><button type="button" class="btn" data-act="start"${p.canStart ? '' : ' disabled'}>Start the game</button></div>
      ${p.canStart ? '' : `<p class="muted small">The hat needs ${plural(p.need, 'more slip', 'more slips')} before you can start.</p>`}
      ${invite}
      <section class="section"><h2>Add slips on this phone</h2>
        ${p.full ? '<p class="muted">The hat is full.</p>' : `<p class="muted">Pass the phone: type your name, add your slips, hand it on. What you add is not shown again.</p>
        <form data-form="slip" class="quick">
          <label class="field"><span>Your first name</span><input class="input" name="by" maxlength="${Core.LIMITS.who}" autocomplete="off" autocapitalize="words"></label>
          <label class="field"><span>On the slip</span><input class="input" name="text" maxlength="${Core.LIMITS.text}" autocomplete="off" placeholder="A person, a character, a thing"></label>
          <p class="err" id="slipErr" hidden></p>
          <button type="submit" class="btn ghost">Put it in the hat</button>
        </form>`}
      </section>`;
  }

  /** Between turns: whose go it is, and the rule for the round. */
  function betweenPage(p) {
    return `${ribbon()}<div class="g-head"><h1>Round ${p.round}: ${esc(p.rule.name)}</h1><p class="sub">${esc(p.rule.rule)}</p></div>
      ${state.said ? `<p class="said" role="status">${esc(state.said)}</p>` : ''}
      ${scoreRow(p)}
      <div class="card stand"><p class="k">Up next</p><p class="what">${esc(p.up.name)}</p><p class="how">${plural(p.left.length, 'slip', 'slips')} left in the hat · ${p.secs} seconds. Hand the phone to whoever is describing.</p></div>
      <div class="btn-row mt16"><button type="button" class="btn big-btn" data-act="go">Start the turn</button></div>`;
  }
  /** A turn: one slip, the clock, and two buttons. */
  function turnPage(p) {
    const s = p.slips.find((x) => x.id === state.turnOn.id);
    return `<div class="turn">
      <p class="k">Round ${p.round}: ${esc(p.rule.name)} · ${esc(p.up.name)}</p>
      <p class="clock num" id="clock" aria-live="off">${secsLeft()}</p>
      <p class="slip">${s ? esc(s.text) : ''}</p>
      <div class="turn-acts"><button type="button" class="btn big-btn" data-act="got">Got it</button><button type="button" class="btn ghost big-btn" data-act="skip"${p.left.length > 1 ? '' : ' disabled'}>Pass</button></div>
      <p class="muted small center">${plural(p.left.length, 'slip', 'slips')} left · ${esc(p.rule.rule)}</p>
    </div>`;
  }
  function donePage(p) {
    const who = p.winners.length === 1 ? `${esc(p.winners[0])} win.` : p.winners.length ? `A draw: ${esc(p.winners.join(' and '))}.` : 'Nobody scored.';
    return `${ribbon()}<div class="g-head"><h1>${who}</h1><p class="sub">Three rounds, ${plural(p.count, 'slip', 'slips')}.</p></div>
      ${scoreRow(p)}
      <div class="btn-row mt16"><button type="button" class="btn" data-act="again">Play again, same hat</button><button type="button" class="btn ghost" data-act="empty">Tip the hat out</button></div>`;
  }
  function hatPage(p) {
    if (p.round === 0) return fillPage(p);
    if (p.done) return donePage(p);
    return state.turnOn ? turnPage(p) : betweenPage(p);
  }

  function scoresPage(p) {
    const head = `<tr><th scope="col">Team</th>${Core.ROUNDS.map((r) => `<th scope="col" class="num">${r.n}</th>`).join('')}<th scope="col" class="num">Total</th></tr>`;
    const rows = p.scores.map((s) => `<tr><th scope="row">${esc(s.name)}</th>${s.rounds.map((n) => `<td class="num">${n}</td>`).join('')}<td class="num tot">${s.score}</td></tr>`).join('');
    return `${ribbon()}<div class="g-head"><h1>Scores</h1><p class="sub">${p.round === 0 ? 'The game has not started.' : p.done ? 'Final.' : `Round ${p.round} of 3 · ${plural(p.left.length, 'slip', 'slips')} left in the hat.`}</p></div>
      <table class="table"><thead>${head}</thead><tbody>${rows}</tbody></table>
      <section class="section"><h2>The rounds</h2><ol class="rules">${Core.ROUNDS.map((r) => `<li><b>${esc(r.name)}.</b> ${esc(r.rule)}</li>`).join('')}</ol>
        <p class="muted">Got it scores a point and the slip stays out for the round. Pass puts it back. When time is up the slip in your hand goes back too. Empty hat: every slip goes back in for the next round.</p></section>`;
  }

  function morePage(p) {
    const started = p.round !== 0;
    const links = state.demo ? '<p class="muted">The example can’t be put on a link.</p>'
      : state.share
        ? `<p class="muted">The host link runs the game and can read the hat - keep it to whoever is holding this phone. The guests’ link is on the Hat tab.</p>
           <code class="linkbox" id="linkbox">${esc(linkUrl())}</code>
           <div class="btn-row"><button type="button" class="btn ghost" data-act="copy-link">Copy the host link</button><button type="button" class="btn danger" data-act="unshare">Switch both links off</button></div>`
        : started ? '<p class="muted">A game that has started stays on this phone.</p>'
          : `<p class="muted">Right now the game lives on this phone. Put it on a link and you get two: one for guests, which puts slips in, and one for the host, which runs the game.</p>
           <div class="btn-row"><button type="button" class="btn" data-act="share"${state.busy ? ' disabled' : ''}>Put the hat on a link</button></div>`;
    const teamInputs = [0, 1, 2, 3].map((i) => `<label class="field"><span>Team ${i + 1}${i > 1 ? ' (optional)' : ''}</span><input class="input" name="team${i}" maxlength="${Core.LIMITS.team}" value="${esc(p.teams[i] || '')}" autocomplete="off"${started ? ' disabled' : ''}></label>`).join('');
    return `${ribbon()}<div class="g-head"><h1>More</h1></div>
      <section class="section first"><h2>The game</h2>
        <form data-form="setup">
          <label class="field mt16"><span>Its name</span><input class="input" name="title" maxlength="${Core.LIMITS.title}" value="${esc(state.doc.title)}" autocomplete="off"></label>
          <div class="two">
            <label class="field"><span>Slips each</span><select class="input" name="per"${started ? ' disabled' : ''}>${[1, 2, 3, 4, 5, 6, 7, 8].map((n) => `<option value="${n}"${n === p.per ? ' selected' : ''}>${n}</option>`).join('')}</select></label>
            <label class="field"><span>Seconds a turn</span><select class="input" name="secs"${started ? ' disabled' : ''}>${Core.SECS.map((n) => `<option value="${n}"${n === p.secs ? ' selected' : ''}>${n}</option>`).join('')}</select></label>
          </div>
          ${teamInputs}
          ${started ? '<p class="muted small hint">The teams and the clock are fixed once a game has started.</p>' : ''}
          <p class="err" id="setupErr" hidden></p>
          <button type="submit" class="btn ghost">Save</button>
        </form>
      </section>
      <section class="section"><h2>The links</h2>${links}</section>
      ${!started && p.people.length ? `<section class="section"><h2>Someone wants to start over</h2><p class="muted">Takes everything one person put in back out, unread, so they can add again.</p>
        <div class="picks">${p.people.map((x, i) => `<button type="button" class="gbtn" data-act="unslips" data-i="${i}">${esc(x.name)} (${x.n})</button>`).join('')}</div></section>` : ''}
      ${started ? `<section class="section"><h2>Start over</h2><p class="muted">Same hat, scores back to nothing - or tip every slip out and fill it again.</p><div class="btn-row"><button type="button" class="btn ghost" data-act="again">Play again, same hat</button><button type="button" class="btn danger" data-act="empty">Tip the hat out</button></div></section>` : ''}
      ${state.demo ? '' : `<section class="section"><h2>See an example</h2><p class="muted">A made-up family, eighteen slips, part-way through round two.</p><button type="button" class="btn ghost" data-act="demo">Open the example</button></section>
      <section class="section"><h2>Start again</h2><p class="muted">${state.share ? 'Switch the links off first; then you can clear this phone.' : 'Takes the game off this phone. It can’t be undone.'}</p>${state.share ? '' : '<button type="button" class="btn danger" data-act="wipe">Start again</button>'}</section>`}
      <section class="section"><h2>What this keeps</h2>
        <p class="muted">The game’s name and settings, each slip with the first name of who put it in, and who guessed what. Until you put it on a link, all of it stays on this phone. A game on a link is kept on our server so the links work, and deleted 14 days after it was last changed - or at once when you switch the links off. The guests’ link is never sent what is on a slip. No email, no account, no AI, and nothing about who opened it.</p>
        <p class="muted">It is a party game between people in one room: whoever holds the host’s phone could read the hat if they went looking. It is built so that nobody sees it by accident.</p>
      </section>`;
  }

  /** A guest's page: put slips in, see how full the hat is, and - once
   *  the game is on - the score. `g` is a hat, never a game. */
  function viewerPage() {
    const g = state.viewer.g;
    const mine = state.me ? (g.by.find((x) => Core.fold(x.name) === Core.fold(state.me)) || { n: 0 }).n : 0;
    const open = g.round === 0;
    const form = !open ? '' : mine >= g.per ? `<p class="said">That’s your ${g.per}, ${esc(state.me)}. The hat has enough from you.</p>`
      : `<form data-form="guest" class="quick">
          <label class="field"><span>Your first name</span><input class="input" name="by" maxlength="${Core.LIMITS.who}" value="${esc(state.me)}" autocomplete="off" autocapitalize="words"></label>
          <label class="field"><span>On the slip</span><input class="input" name="text" maxlength="${Core.LIMITS.text}" autocomplete="off" placeholder="A person, a character, a thing"></label>
          <p class="err" id="guestErr" hidden></p>
          <button type="submit" class="btn block">Put it in the hat</button>
        </form>
        <p class="muted small">${state.me ? `You’ve put in ${mine} of ${g.per}. ` : `${g.per} slips each. `}Someone everyone in the room will know. Nobody sees what you wrote until it is pulled out.</p>`;
    const scores = open ? '' : `<ul class="scores">${g.scores.map((s) => `<li><span class="nm">${esc(s.name)}</span><span class="sc num">${s.score}</span></li>`).join('')}</ul>`;
    return `<div class="g-head"><h1>${esc(g.title)}</h1><p class="sub">${open ? 'Put your slips in the hat.' : g.round === 4 ? 'The game is over.' : `Round ${g.round} of 3 is on. The hat is closed.`}</p></div>
      <div class="card stand"><p class="k">${open ? 'In the hat' : 'Left in the hat this round'}</p><p class="what num">${plural(open ? g.count : g.left, 'slip', 'slips')}</p></div>
      ${form}${scores}
      <p class="muted small mt24">Made with <a href="./">Hatful</a>.</p>`;
  }

  function render() {
    if (state.viewer) {
      $('tabbar').hidden = true; $('topnav').hidden = true;
      const f = main.querySelector('form[data-form="guest"]');
      const keep = f ? { by: f.elements.by.value, text: f.elements.text.value, focus: document.activeElement && document.activeElement.form === f ? document.activeElement.name : '' } : null;
      main.innerHTML = viewerPage();
      const again = main.querySelector('form[data-form="guest"]');
      if (keep && again) { again.elements.by.value = keep.by; again.elements.text.value = keep.text; if (keep.focus) again.elements[keep.focus].focus(); }
      return;
    }
    const any = state.made || state.demo || Boolean(state.share);
    if (!any) state.tab = 'hat';
    // A turn takes the whole screen: no tabs to tap by mistake. A turn
    // cannot outlive its game: when the last slip ends the game (or another
    // phone ended it), the turn is over too.
    if (state.turnOn && !Core.plan(state.doc).up) state.turnOn = null;
    const playing = Boolean(state.turnOn);
    $('tabbar').hidden = !any || playing;
    $('topnav').hidden = !any || playing;
    for (const b of document.querySelectorAll('[data-act="tab"]')) {
      if (b.dataset.tab === state.tab) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
    }
    if (!any) { main.innerHTML = landing(); return; }
    const p = Core.plan(state.doc);
    if (playing) { main.innerHTML = turnPage(p); return; }
    if (state.tab === 'hat' && p.round === 0) {
      // Redrawing must not eat a slip that is half typed.
      const f = main.querySelector('form[data-form="slip"]');
      const keep = f ? { by: f.elements.by.value, text: f.elements.text.value, focus: document.activeElement && document.activeElement.form === f ? document.activeElement.name : '' } : null;
      main.innerHTML = hatPage(p);
      const again = main.querySelector('form[data-form="slip"]');
      if (keep && again) { again.elements.by.value = keep.by; again.elements.text.value = keep.text; if (keep.focus) again.elements[keep.focus].focus(); }
      return;
    }
    main.innerHTML = state.tab === 'scores' ? scoresPage(p) : state.tab === 'more' ? morePage(p) : hatPage(p);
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
  /** A slip added on the host's phone: in it goes, and it is not shown. */
  async function submitSlip(form) {
    const action = { t: 'slip', id: newId('h'), slip: { text: form.elements.text.value, by: form.elements.by.value } };
    try { Core.act(state.doc, action, ctx()); } catch (e) { showErr('slipErr', e.message); return; }
    form.elements.text.value = '';
    await change(action);
    const f = main.querySelector('form[data-form="slip"]');
    if (f) f.elements.text.focus();
    toast('In the hat.');
    say('In the hat.');
  }
  /** A slip added from a guest's phone: sent with the guests' key, and
   *  answered with the count - never with the hat. */
  async function submitGuest(form) {
    const v = state.viewer;
    if (!v) return;
    const by = form.elements.by.value, text = form.elements.text.value;
    try { Core.cleanSlip({ text, by }); } catch (e) { showErr('guestErr', e.message); return; }
    try {
      const out = await api('POST', `api/l/${v.id}/act`, { action: { t: 'slip', id: newId('h'), slip: { text, by } } }, v.key);
      if (state.viewer !== v) return;
      v.g = out.g;
      state.me = Core.tidy(by);
      form.elements.text.value = '';
      render();
      const f = main.querySelector('form[data-form="guest"] input[name="text"]');
      if (f) f.focus();
      toast('In the hat.');
    } catch (e) {
      if (e.code === 'gone') { state.viewer = null; render(); toast('This game has been switched off.'); return; }
      showErr('guestErr', e.message);
    }
  }
  async function submitSetup(form) {
    const action = { t: 'setup', title: form.elements.title.value };
    if (Core.roundOf(state.doc) === 0) {
      action.per = Number(form.elements.per.value);
      action.secs = Number(form.elements.secs.value);
      action.teams = [0, 1, 2, 3].map((i) => form.elements[`team${i}`].value).filter((s) => s.trim());
    }
    try { Core.act(state.doc, action, ctx()); } catch (e) { showErr('setupErr', e.message); return; }
    await change(action);
    render();
    toast('Saved.');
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
      const { id, t, v, round, turn, got, ...body } = state.doc;
      const out = await api('POST', 'api/lists', body);
      state.share = { id: out.id, key: out.key, look: out.look };
      ls.set(SHARE_KEY, state.share);
      setDoc(out.g);
      toast('The links are ready. Send the guests’ one round.');
    } catch (e) { toast(e.message); }
    state.busy = false; render();
  }
  async function stopShare() {
    try { await api('DELETE', `api/l/${state.share.id}`); } catch (e) { if (e.code !== 'gone') { toast(e.message); return; } }
    closeSheet();
    unshared('Links switched off. This phone kept the game.');
  }
  /** The staff link was opened: #l=<id>.<key>. The key is read, taken out
   *  of the address bar at once, and sent only in a header from here on. */
  let pending = null;
  async function openLink(link) {
    history.replaceState(null, '', location.pathname + location.search);
    state.viewer = null;
    if (state.share && state.share.id === link.id) { await refresh(); return; }
    if (state.share || (state.made && Object.keys(state.doc.slips).length)) {
      pending = link;
      openSheet('Open this game', `<h2>Open this game?</h2>
        <p>This phone already has a game of its own. Opening this one replaces it here.</p>
        <button type="button" class="btn block" data-act="take-link">Open this game</button>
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
      state.tab = 'hat';
      toast('Game opened.');
    } catch (e) {
      state.share = was;
      toast(e.code === 'gone' ? 'That link doesn’t open a game any more.' : e.message);
    }
    render();
  }
  /** The guests' link was opened: #v=<id>.<key>. It reads the count and adds slips. The key
   *  stays in the address bar - it is meant to be handed out, and a
   *  guest who reloads the page needs it - and nothing is stored on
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
      toast(e.code === 'gone' ? 'That link doesn’t open a game any more.' : e.message);
    }
  }
  async function refreshView() {
    const v = state.viewer;
    if (!v || !v.g) return;
    try {
      const out = await api('GET', `api/l/${v.id}?since=${encodeURIComponent(v.g.t)}`, undefined, v.key);
      if (state.viewer === v && out.g) v.g = out.g;
    } catch (e) {
      if (e.code === 'gone' && state.viewer === v) { state.viewer = null; render(); toast('This game has been switched off.'); return; }
    }
    if (state.viewer === v) render();
  }

  /* ---------------------------------------------------------------- *
   * The example
   * ---------------------------------------------------------------- */
  function enterDemo() {
    if (state.demo) return;
    mine = { doc: state.doc, share: state.share };
    state.demo = true; state.share = null; state.viewer = null; stopTurn('');
    state.doc = { ...Core.view(Demo.make()), v: 1 };
    state.tab = 'hat';
    render();
    main.focus();
  }
  function leaveDemo() {
    if (!state.demo) return;
    state.demo = false; stopTurn('');
    state.doc = mine ? mine.doc : readLocal();
    state.share = mine ? mine.share : null;
    mine = null;
    state.tab = 'hat';
    if (location.hash === '#try') history.replaceState(null, '', location.pathname + location.search);
    render();
  }

  /* ---------------------------------------------------------------- *
   * Taps
   * ---------------------------------------------------------------- */
  const acts = {
    home(e) { if (state.viewer || state.turnOn) { e.preventDefault(); return; } e.preventDefault(); closeSheet(); state.tab = 'hat'; render(); window.scrollTo(0, 0); },
    tab(e, el) { state.tab = el.dataset.tab; render(); window.scrollTo(0, 0); main.focus({ preventScroll: true }); },
    setup() { save(); state.tab = 'hat'; render(); window.scrollTo(0, 0); main.focus({ preventScroll: true }); },
    async start() { stopTurn(''); await change({ t: 'start' }); render(); window.scrollTo(0, 0); },
    /** Start the turn: the clock starts and the first slip comes out. */
    go() {
      const p = Core.plan(state.doc);
      const s = pick(p.left, '');
      if (!s) return;
      state.said = '';
      state.turnOn = { id: s.id, ends: Date.now() + p.secs * 1000 };
      render();
      window.scrollTo(0, 0);
    },
    async got() {
      if (!state.turnOn) return;
      const id = state.turnOn.id, round = state.doc.round;
      const ends = state.turnOn.ends;
      await change({ t: 'got', id, round });
      const p = Core.plan(state.doc);
      // The hat is empty: the round is over, and so is the turn.
      if (p.round !== round) { stopTurn(p.done ? '' : `The hat is empty. That was round ${round}; every slip goes back in.`); render(); window.scrollTo(0, 0); return; }
      const s = pick(p.left, id);
      if (!s || !state.turnOn) { render(); return; }
      state.turnOn = { id: s.id, ends };
      render();
    },
    skip() {
      if (!state.turnOn) return;
      const s = pick(Core.plan(state.doc).left, state.turnOn.id);
      if (s) { state.turnOn = { id: s.id, ends: state.turnOn.ends }; render(); }
    },
    again() {
      openSheet('Play again', `<h2>Play again?</h2><p>The scores go back to nothing. Every slip stays in the hat.</p>
        <button type="button" class="btn block" data-act="again-yes">Play again, same hat</button><button type="button" class="btn ghost block" data-act="close">Not yet</button>`);
    },
    async 'again-yes'() { hideSheet(); stopTurn(''); await change({ t: 'again' }); state.tab = 'hat'; render(); window.scrollTo(0, 0); },
    empty() {
      openSheet('Tip the hat out', `<h2>Tip the hat out?</h2><p>Every slip and the scores go. The teams and settings stay. It can’t be undone.</p>
        <button type="button" class="btn danger block" data-act="empty-yes">Tip it out</button><button type="button" class="btn ghost block" data-act="close">Keep it</button>`);
    },
    async 'empty-yes'() { hideSheet(); stopTurn(''); await change({ t: 'empty' }); state.tab = 'hat'; render(); toast('The hat is empty.'); },
    async unslips(e, el) {
      const x = Core.plan(state.doc).people[Number(el.dataset.i)];
      if (!x) return;
      await change({ t: 'unslips', by: x.name });
      render();
      toast(`${x.name} can start over.`);
    },
    close() { pending = null; closeSheet(); },
    'copy-link'() { copy(linkUrl(), 'Host link copied.'); },
    'copy-look'() { copy(lookUrl(), 'Link copied. Send it round the room.'); },
    'send-look'() { navigator.share({ title: state.doc.title, text: `${state.doc.title} - put your names in the hat`, url: lookUrl() }).catch(() => {}); },
    share() { startShare(); },
    unshare() {
      openSheet('Switch the links off', `<h2>Switch both links off?</h2><p>The host link and the guests’ link stop working, and the copy on our server is deleted. This phone keeps the game.</p>
        <button type="button" class="btn danger block" data-act="unshare-yes">Switch them off</button><button type="button" class="btn ghost block" data-act="close">Keep the links</button>`);
    },
    'unshare-yes'() { stopShare(); },
    'take-link'() { const l = pending; pending = null; hideSheet(); if (l) takeLink(l); },
    demo() { closeSheet(); enterDemo(); window.scrollTo(0, 0); },
    'leave-demo'() { leaveDemo(); window.scrollTo(0, 0); },
    wipe() {
      openSheet('Start again', `<h2>Start again?</h2><p>The game comes off this phone. It can’t be undone.</p>
        <button type="button" class="btn danger block" data-act="wipe-yes">Start again</button><button type="button" class="btn ghost block" data-act="close">Keep it</button>`);
    },
    'wipe-yes'() { ls.del(LIST_KEY); stopTurn(''); state.doc = blank(); state.made = false; state.tab = 'hat'; closeSheet(); toast('Cleared.'); },
  };
  document.addEventListener('click', (e) => {
    const el = e.target.closest('[data-act]');
    if (!el) return;
    const fn = acts[el.dataset.act];
    if (fn) fn(e, el);
  });
  const forms = { slip: submitSlip, guest: submitGuest, setup: submitSetup };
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
  // The turn's clock: four times a second it writes the seconds left, and
  // at nothing it ends the turn. It runs from the time the turn ends at,
  // so a phone that dozed for a moment is not given extra time.
  setInterval(() => {
    if (!state.turnOn) return;
    const el = $('clock');
    const s = secsLeft();
    if (el && el.textContent !== String(s)) { el.textContent = String(s); el.classList.toggle('low', s <= 10); }
    if (s <= 0) timeUp();
  }, 250);
  // While the hat is filling, a game on a link is re-read every 5 seconds
  // (the count goes up as guests add); a guest's page every 8. Never
  // during a turn.
  setInterval(() => { if (state.share && !state.viewer && !state.demo && !state.turnOn && state.doc.round === 0 && document.visibilityState === 'visible' && !sheetOpen() && state.tab === 'hat') refresh(true); }, 5000);
  setInterval(() => { if (state.viewer && document.visibilityState === 'visible') refreshView(); }, 8000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState !== 'visible') return; if (state.viewer) refreshView(); else if (!state.turnOn) refresh(true); });
}());
