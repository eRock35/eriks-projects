// Eyeball's page. Four screens behind a tab bar (Today, Practice, Crew, You),
// the game as a sheet over them, and small sheets for the few forms.
//
// The rules - the charts, the answers, the scores, the streaks - are all in
// eyeball-core.js, which the server runs too. This file draws and listens.
// A player's games are kept on their own phone (localStorage); the server
// hears about a player only if they turn alerts on or join a crew.
//
// Every URL is relative to BASE, so the app works under any mount. No inline
// script, no handler attributes, no style attributes: the lab's one origin
// allows script from its own files only.

(function () {
  'use strict';

  const C = window.EyeballCore;
  const BASE = location.pathname.replace(/[^/]*$/, '');
  const $ = (sel, root) => (root || document).querySelector(sel);
  const esc = (v) => String(v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const media = (q) => Boolean(window.matchMedia && window.matchMedia(q).matches);
  const standalone = () => media('(display-mode: standalone)') || navigator.standalone === true;
  const calm = () => media('(prefers-reduced-motion: reduce)');
  const TZ = (() => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch (e) { return 'UTC'; } })();

  /* ---------------------------------------------------------------- *
   * What is kept on this phone
   * ---------------------------------------------------------------- */

  const KEY = 'eyeball:1';
  const blank = () => ({ games: {}, practice: [], live: null, me: null, crew: null, board: null, prefs: { keepDots: false, hour: 8, nudge: true }, told: {} });
  function load() {
    try {
      const j = JSON.parse(localStorage.getItem(KEY) || 'null');
      if (!j || typeof j !== 'object') return blank();
      const d = Object.assign(blank(), j);
      d.prefs = Object.assign(blank().prefs, j.prefs || {});
      if (!d.games || typeof d.games !== 'object') d.games = {};
      if (!Array.isArray(d.practice)) d.practice = [];
      if (!d.told || typeof d.told !== 'object') d.told = {};
      return d;
    } catch (e) { return blank(); }
  }
  let db = load();
  function save() { try { localStorage.setItem(KEY, JSON.stringify(db)); } catch (e) { /* a full or private store: the game still plays */ } }

  const today = () => Math.max(1, C.dayNumber(C.localYmd(new Date())) || 1);
  const game = (day) => db.games[day] || null;
  const games = () => Object.values(db.games).filter((g) => g && Array.isArray(g.rounds));
  const ownDays = () => games().filter((g) => g.onDay).map((g) => g.day);
  const streak = () => C.streaks(ownDays(), today());
  const rounds = () => games().flatMap((g) => g.rounds).concat(db.practice);
  const dateOf = (day) => { const [y, m, d] = C.dateOfDay(day).split('-').map(Number); return new Date(y, m - 1, d); };
  const shortDate = (day) => dateOf(day).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });

  /* ---------------------------------------------------------------- *
   * The server
   * ---------------------------------------------------------------- */

  async function api(method, url, body) {
    const opts = { method, credentials: 'same-origin', headers: {} };
    if (body !== undefined) { opts.headers['Content-Type'] = 'application/json'; opts.body = JSON.stringify(body); }
    let res;
    try { res = await fetch(BASE + url, opts); } catch (e) { throw Object.assign(new Error('No signal. Try again when you are back online.'), { offline: true }); }
    let data = null;
    try { data = await res.json(); } catch (e) { data = null; }
    if (!res.ok) throw Object.assign(new Error((data && data.error) || 'Something went wrong.'), { status: res.status });
    return data;
  }

  /* ---------------------------------------------------------------- *
   * Art: every coloured card is drawn here, from a seed, as an SVG.
   * The drawing sits in the top three fifths; words go on the scrim below.
   * ---------------------------------------------------------------- */

  const KIND = {
    link: { a: '#4b3fd6', b: '#0a6fe0', blurb: 'Read a correlation off a scatter.' },
    mean: { a: '#f2681c', b: '#d81b60', blurb: 'Find the average of a lopsided pile.' },
    share: { a: '#e0245e', b: '#7b3fc4', blurb: 'Judge a share by eye.' },
    trend: { a: '#0b9a8d', b: '#1d7a3a', blurb: 'Carry a trend to the edge.' },
    count: { a: '#c2410c', b: '#c98008', blurb: 'Four seconds. How many dots?' },
  };
  const DAY_COLORS = [['#4b3fd6', '#d81b60'], ['#0a6fe0', '#0b9a8d'], ['#f2681c', '#d81b60'], ['#7b3fc4', '#0a6fe0'], ['#0b7d73', '#b7791f'], ['#d81b60', '#7b3fc4'], ['#c2410c', '#e0245e']];
  let artN = 0;
  const f1 = (v) => (Math.round(v * 10) / 10).toFixed(1).replace(/\.0$/, '');

  function motif(kind, R) {
    const W = 'fill="#fff"';
    let s = '';
    if (kind === 'link') {
      for (let i = 0; i < 44; i++) {
        const t = R();
        const x = 12 + 76 * t;
        const y = 52 - 38 * t + 13 * (R() + R() - 1);
        s += `<circle cx="${f1(x)}" cy="${f1(y)}" r="${f1(1.5 + 1.3 * R())}" ${W} fill-opacity="${f1(0.55 + 0.4 * R())}"/>`;
      }
      s += '<path d="M10 54 L90 13" stroke="#fff" stroke-opacity=".5" stroke-width="1.6" stroke-linecap="round" fill="none"/>';
    } else if (kind === 'mean') {
      const heights = [2, 4, 7, 9, 8, 6, 5, 3, 3, 2, 1, 1, 1];
      heights.forEach((h, c) => {
        for (let k = 0; k < h; k++) s += `<circle cx="${f1(14 + c * 6)}" cy="${f1(55 - k * 5)}" r="2.2" ${W} fill-opacity="${k === h - 1 ? '.95' : '.7'}"/>`;
      });
      s += '<path d="M42 6 V60" stroke="#fff" stroke-width="1.6" stroke-linecap="round" stroke-dasharray="1 4" fill="none"/>';
    } else if (kind === 'share') {
      s += '<circle cx="50" cy="34" r="26" fill="#fff" fill-opacity=".24"/>';
      s += '<path d="M50 34 L50 8 A26 26 0 0 1 72.500 47 Z" fill="#fff" fill-opacity=".95"/>';
    } else if (kind === 'trend') {
      const pts = [];
      for (let i = 0; i < 9; i++) pts.push([10 + i * 8, 54 - i * 4.4 + 9 * (R() - 0.5)]);
      s += `<path d="M${pts.map((p) => `${f1(p[0])} ${f1(p[1])}`).join(' L')}" stroke="#fff" stroke-opacity=".85" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round" fill="none"/>`;
      s += pts.map((p) => `<circle cx="${f1(p[0])}" cy="${f1(p[1])}" r="2.3" ${W}/>`).join('');
      s += '<path d="M76 21 L92 12" stroke="#fff" stroke-width="1.8" stroke-linecap="round" stroke-dasharray="1 4.5" fill="none"/><circle cx="92" cy="12" r="3.4" fill="none" stroke="#fff" stroke-width="1.6"/>';
    } else {
      for (let i = 0; i < 38; i++) s += `<circle cx="${f1(10 + 80 * R())}" cy="${f1(8 + 50 * R())}" r="${f1(1.4 + 3.2 * R() * R())}" ${W} fill-opacity="${f1(0.5 + 0.45 * R())}"/>`;
    }
    return s;
  }

  /** A card's whole background: two colours, two soft lights, the kind's drawing. */
  function art(kind, seed, colors) {
    const id = `g${++artN}`;
    const R = C.rng(`art/${seed}`);
    const [a, b] = colors || [KIND[kind].a, KIND[kind].b];
    // The box is fitted to the card's width and pinned to its top, so the
    // drawing (which keeps to the box's upper three fifths) is never cropped
    // and never runs under the words; the colour is painted far past the box.
    return `<svg class="art" viewBox="0 0 100 100" preserveAspectRatio="xMidYMin meet" aria-hidden="true" focusable="false">
      <defs><linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="100" y2="140"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient></defs>
      <rect x="-200" y="-50" width="500" height="500" fill="url(#${id})"/>
      <circle cx="${f1(15 + 30 * R())}" cy="${f1(-6 + 20 * R())}" r="46" fill="#fff" fill-opacity=".09"/>
      <circle cx="${f1(70 + 30 * R())}" cy="${f1(60 + 20 * R())}" r="38" fill="#fff" fill-opacity=".06"/>
      ${motif(kind, R)}
    </svg>`;
  }
  /** The small rounded square that stands for a kind of chart. */
  function tileIcon(kind) {
    return `<span class="tileico k-${kind}"><svg viewBox="0 6 100 62" preserveAspectRatio="xMidYMid meet" aria-hidden="true" focusable="false">${motif(kind, C.rng(`icon/${kind}`))}</svg></span>`;
  }
  const FLAME = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M13.400 2.200c.500 3.100-.800 4.900-2.300 6.500C9.300 10.600 7 12.600 7 15.800 7 19 9.300 21.500 12.200 21.500S17.500 19.200 17.500 16c0-1.900-.700-3.300-1.600-4.600-.400 1.500-1.200 2.300-2.100 2.700.700-2.400.800-4.400.300-6.600-.300-1.300-.800-3.200-.700-5.300z"/></svg>';
  const CROSS = '<svg viewBox="0 0 14 14" aria-hidden="true"><path d="M2 2l10 10M12 2L2 12"/></svg>';

  /* ---------------------------------------------------------------- *
   * Charts. Chart units are 0 to 100 each way with y upward; the SVG's
   * y runs downward, so Y() turns one into the other.
   * ---------------------------------------------------------------- */

  const Y = (y) => f1(100 - y);
  const MX = (v) => 5 + v * 0.9; // the average chart's number line, inside the frame
  const GRID = [25, 50, 75].map((v) => `<path class="c-grid" d="M${v} 3V97M3 ${v}H97"/>`).join('');

  function chartBase(p, showDots) {
    if (p.type === 'link') return GRID + p.points.map((d) => `<circle class="c-dot" cx="${d[0]}" cy="${Y(d[1])}" r="1.45"/>`).join('');
    if (p.type === 'mean') {
      const cols = new Map();
      let most = 1;
      for (const v of p.values) { const b = Math.round(v / 2.5); const n = (cols.get(b) || 0) + 1; cols.set(b, n); if (n > most) most = n; }
      const step = Math.min(3.8, 42 / most);
      const r = Math.min(1.7, step / 2 - 0.12);
      let s = `<path class="c-axis" d="M${MX(0)} ${Y(15)}H${MX(100)}"/>`;
      for (const t of [0, 25, 50, 75, 100]) s += `<path class="c-axis" d="M${MX(t)} ${Y(15)}v1.600"/><text class="c-lab" x="${MX(t)}" y="${Y(8.500)}" text-anchor="middle">${t}</text>`;
      for (const [b, n] of cols) for (let k = 0; k < n; k++) s += `<circle class="c-dot" cx="${f1(MX(b * 2.5))}" cy="${Y(17.500 + k * step + r)}" r="${f1(r)}"/>`;
      return s;
    }
    if (p.type === 'share') {
      if (p.variant === 'pie') {
        const a0 = (p.start0 - 90) * Math.PI / 180;
        const a1 = a0 + p.truth / 100 * 2 * Math.PI;
        const pt = (a) => `${f1(50 + 40 * Math.cos(a))} ${f1(50 + 40 * Math.sin(a))}`;
        return `<circle class="c-soft" cx="50" cy="50" r="40"/><path class="c-coral" d="M50 50L${pt(a0)}A40 40 0 ${p.truth > 50 ? 1 : 0} 1 ${pt(a1)}Z"/>`;
      }
      if (p.variant === 'bars') {
        const bar = (x, h, cls) => `<rect class="${cls}" x="${x}" y="${Y(10 + h * 0.84)}" width="24" height="${f1(h * 0.84)}" rx="2.500"/>`;
        const coral = bar(p.coralFirst ? 20 : 56, p.short, 'c-coral');
        const gray = bar(p.coralFirst ? 56 : 20, p.tall, 'c-soft');
        return `<path class="c-axis" d="M8 ${Y(10)}H92"/>${gray}${coral}`;
      }
      return p.dots.map((d) => `<circle class="${d[2] ? 'c-coral' : 'c-soft'}" cx="${d[0]}" cy="${Y(d[1])}" r="1.750"/>`).join('');
    }
    if (p.type === 'trend') {
      return `${GRID}<path class="c-mid" d="M${p.edge} 3V97"/><path class="c-path" d="M${p.points.map((d) => `${d[0]} ${Y(d[1])}`).join('L')}"/>${p.points.map((d) => `<circle class="c-dot" cx="${d[0]}" cy="${Y(d[1])}" r="1.550"/>`).join('')}`;
    }
    if (!showDots) return '';
    return p.dots.map((d) => `<circle class="c-dot" cx="${d[0]}" cy="${Y(d[1])}" r="${p.variant === 'sizes' ? (d[2] ? 2.6 : 1.25) : 1.5}"/>`).join('');
  }

  const anchor = (x) => (x > 78 ? 'end' : x < 22 ? 'start' : 'middle');
  /** What moves with the slider, and - once the answer is in - the truth. */
  function chartOver(p, v, reveal) {
    let s = '';
    if (p.type === 'mean') {
      // The average chart is drawn in the lower 62 of the 100 units: its
      // lines and their names stop short of y = 40. A name sits beside its
      // line, on the side away from the other lines.
      const tag = (cls, x, y, side, text) => `<text class="c-tag ${cls}" x="${f1(MX(x) + side * 1.4)}" y="${y}" text-anchor="${side > 0 ? 'start' : 'end'}">${esc(text)}</text>`;
      if (reveal) {
        const far = Math.abs(p.truth - p.median) >= 3;
        if (far) s += `<path class="c-mid" d="M${f1(MX(p.median))} ${Y(15)}V54"/>${tag('mid', p.median, 57.500, p.median > p.truth ? 1 : -1, 'middle dot')}`;
        s += `<path class="c-true draw" d="M${f1(MX(p.truth))} ${Y(15)}V42"/>${tag('true appear', p.truth, 45.500, v <= p.truth ? 1 : -1, 'average')}`;
        s += `<path class="c-you" d="M${f1(MX(v))} ${Y(15)}V48"/>${tag('you', v, 51.500, v <= p.truth ? -1 : 1, 'you')}`;
      } else {
        s += `<path class="c-you" d="M${f1(MX(v))} ${Y(15)}V41"/>`;
      }
    } else if (p.type === 'trend') {
      const mx = C.mean(p.points.map((d) => d[0])), my = C.mean(p.points.map((d) => d[1]));
      const at4 = my + (v - my) * (4 - mx) / (p.edge - mx);
      s += `<path class="c-you dash" d="M4 ${Y(at4)}L${p.edge} ${Y(v)}"/>`;
      if (reveal) s += `<path class="c-true draw" d="M4 ${Y(p.a + p.b * 4)}L${p.edge} ${Y(p.a + p.b * p.edge)}"/><circle class="c-true-dot appear" cx="${p.edge}" cy="${Y(p.truth)}" r="2.400"/>`;
      s += `<circle class="c-you-dot" cx="${p.edge}" cy="${Y(v)}" r="2.700"/>`;
    } else if (p.type === 'link' && reveal) {
      const l = C.fitLine(p.points);
      s += `<path class="c-true draw" d="M4 ${Y(l.a + l.b * 4)}L96 ${Y(l.a + l.b * 96)}"/>`;
    }
    return s;
  }
  function chartLabel(p, hidden) {
    if (p.type === 'link') return `A scatter of ${p.points.length} dots.`;
    if (p.type === 'mean') return `${p.values.length} dots stacked along a line from 0 to 100.`;
    if (p.type === 'trend') return `A line of ${p.points.length} points across the left of the chart, and an empty right edge.`;
    if (p.type === 'count') return hidden ? 'The dots are hidden.' : 'A field of dots.';
    if (p.variant === 'pie') return 'A circle with one coral slice.';
    if (p.variant === 'bars') return 'A coral bar and a taller gray bar.';
    return `A field of ${p.n} coral and gray dots.`;
  }

  /* ---------------------------------------------------------------- *
   * Screens
   * ---------------------------------------------------------------- */

  const ui = { tab: 'today', boardMode: 'today' };
  const TABS = ['today', 'practice', 'crew', 'you'];

  function head(over, title, id, extra) {
    return `<header class="head"><div><p class="over">${esc(over)}</p><h1 class="large" id="h-${id}">${esc(title)}</h1></div>${extra || ''}</header>`;
  }
  function streakChip() {
    const s = streak();
    return `<button type="button" class="chip${s.current ? '' : ' cold'}" data-act="tab" data-tab="you" aria-label="${s.current ? `${s.current}-day streak` : 'No streak yet'}. Your numbers.">${FLAME}<span class="num">${s.current}</span></button>`;
  }
  const squares = (rs) => rs.map((r) => C.square(r.s)).join('');
  const squaresSaid = (rs) => rs.map((r) => `${C.NAMES[r.type]} ${r.s}`).join(', ');

  function hero(t) {
    const g = game(t);
    const list = C.daily(t);
    const live = db.live && db.live.day === t && db.live.answers.length ? db.live : null;
    const s = streak();
    const picture = art(list[0].type, `day/${t}`, DAY_COLORS[t % DAY_COLORS.length]);
    if (g) {
      return `<div class="hero">${picture}
        <button type="button" class="hero-main" data-act="result" data-day="${t}" aria-label="Eyeball number ${t}: ${g.total} out of 500. See today’s result.">
          <span class="over">Eyeball #${t} · played</span>
          <span class="big num">${g.total}<small> / 500</small></span>
          <span class="blurb">${esc(C.title(g.total))}${s.current >= 2 ? ` · ${s.current}-day streak` : ''}. Tomorrow’s five arrive at midnight.</span>
        </button>
        <div class="lockup"><div class="t"><b class="squares" aria-label="${esc(squaresSaid(g.rounds))}">${squares(g.rounds)}</b><span>Same five for everyone today</span></div><button type="button" class="pill onart" data-act="share" data-day="${t}">Share</button></div>
      </div>`;
    }
    return `<div class="hero">${picture}
      <button type="button" class="hero-main" data-act="play" data-day="${t}" aria-label="Eyeball number ${t}. ${live ? 'Carry on with today’s five charts' : 'Play today’s five charts'}.">
        <span class="over">Eyeball #${t}</span>
        <span class="h">${live ? 'Pick up where you left off.' : 'Five charts. One minute.'}</span>
        <span class="blurb">${live ? `${live.answers.length} of 5 done.` : 'How good is your eye for data today?'}</span>
      </button>
      <div class="lockup"><img class="ico" src="icon-192.png" alt="" width="52" height="52"><div class="t"><b>Today’s five</b><span>${s.current >= 2 ? `Keep your ${s.current}-day streak` : 'Same five for everyone'}</span></div><button type="button" class="pill onart" data-act="play" data-day="${t}">${live ? 'Resume' : 'Play'}</button></div>
    </div>`;
  }

  function shelf(t) {
    const days = [];
    for (let d = t - 1; d >= Math.max(1, t - 6); d--) days.push(d);
    if (!days.length) return '';
    return `<div class="sec"><div><h2>Earlier this week</h2><p class="sub">Catch up on a day you missed</p></div></div>
      <div class="shelf">${days.map((d) => {
        const g = game(d);
        const pic = art(C.daily(d)[0].type, `day/${d}`, DAY_COLORS[d % DAY_COLORS.length]);
        return `<button type="button" class="story" data-act="${g ? 'result' : 'play'}" data-day="${d}" aria-label="Eyeball number ${d}, ${esc(shortDate(d))}: ${g ? `${g.total} out of 500` : 'not played. Play it now'}.">${pic}<span class="over">#${d} · ${esc(dateOf(d).toLocaleDateString(undefined, { weekday: 'short' }))}</span><b>${g ? g.total : 'Play'}</b><span>${g ? esc(C.title(g.total)) : 'Missed'}</span></button>`;
      }).join('')}</div>`;
  }

  function eyeCard() {
    const pr = C.profile(rounds());
    return `<div class="sec"><div><h2>Your eye</h2><p class="sub">What your answers say so far</p></div></div>
      <div class="card">${C.TYPES.map((k) => {
        const x = pr[k];
        return `<button type="button" class="row" data-act="practice" data-kind="${k}" aria-label="${C.NAMES[k]}. ${esc(x.line)} ${x.n ? `Average ${x.avg}.` : ''} Practice it.">${tileIcon(k)}<span class="t"><b>${C.NAMES[k]}</b><span>${esc(x.line)}</span></span><span class="pill score num${x.n && x.avg >= 85 ? ' hot' : ''}">${x.n ? x.avg : '–'}</span></button>`;
      }).join('')}</div>`;
  }
  function howCard() {
    const steps = [['Read the chart', 'A scatter, a pile of dots, a pie, a trend - one at a time.'], ['Slide to your answer', 'No sums. It is your eye against the numbers.'], ['See how close you were', 'Up to 100 a chart, 500 a day, and a line on what you missed.']];
    return `<div class="sec"><div><h2>How it works</h2></div></div>
      <div class="card">${steps.map((s, i) => `<div class="row plain"><span class="n">${i + 1}</span><span class="t"><b>${s[0]}</b><span>${s[1]}</span></span></div>`).join('')}</div>`;
  }
  function installCard() {
    if (standalone() || db.told.installLater > Date.now() - 14 * 86400000) return '';
    const d = C.device({ ua: navigator.userAgent, maxTouchPoints: navigator.maxTouchPoints });
    if (d.kind === 'desktop' && !installEvent) return '';
    return `<div class="card padded mt24"><h3>Put Eyeball on your Home Screen</h3><p class="note in">It opens like an app${d.kind === 'ios' ? ', and on an iPhone that is what lets it tell you when each day’s five are up' : ', one tap from your morning coffee'}.</p><div class="btn-row mt12"><button type="button" class="pill solid" data-act="install">Show me how</button><button type="button" class="pill" data-act="install-later">Not now</button></div></div>`;
  }

  function renderToday() {
    const t = today();
    const d = new Date();
    $('#view-today').innerHTML = `${head(d.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' }), 'Today', 'today', streakChip())}
      ${hero(t)}
      ${shelf(t)}
      ${rounds().length ? eyeCard() : howCard()}
      ${installCard()}
      <p class="foot">Free. No sign-in, no ads, no AI.<br>Your scores stay on this phone.<br><button type="button" class="link" data-act="about">About Eyeball</button></p>`;
  }

  function renderPractice() {
    const pr = C.profile(rounds());
    $('#view-practice').innerHTML = `${head('As many as you like', 'Practice', 'practice')}
      <div class="tiles">${C.TYPES.map((k, i) => `<button type="button" class="tile${i === 4 ? ' wide' : ''}" data-act="practice" data-kind="${k}" aria-label="Practice ${C.NAMES[k]}. ${esc(KIND[k].blurb)}">${art(k, `tile/${k}`)}<b>${C.NAMES[k]}</b><span>${pr[k].n ? `Your average: ${pr[k].avg}` : esc(KIND[k].blurb)}</span></button>`).join('')}</div>
      <p class="foot">Practice charts are new every time and never touch your streak.<br>They do sharpen the notes under “Your eye”.</p>`;
  }

  /* ---- You ---- */

  const BUCKETS = [[0, '0'], [250, '250'], [350, '350'], [420, '420'], [470, '470']];
  function renderYou() {
    const gs = games();
    const s = streak();
    const avg = gs.length ? Math.round(C.mean(gs.map((g) => g.total))) : null;
    const best = gs.length ? Math.max(...gs.map((g) => g.total)) : null;
    const counts = BUCKETS.map(([lo], i) => gs.filter((g) => g.total >= lo && (i === BUCKETS.length - 1 || g.total < BUCKETS[i + 1][0])).length);
    const top = Math.max(1, ...counts);
    const mine = game(today());
    const spread = gs.length ? `<div class="sec"><div><h2>Your scores</h2><p class="sub">Every day you have played, out of 500</p></div></div>
      <div class="card padded"><div class="spread" role="img" aria-label="${esc(BUCKETS.map(([, name], i) => `${counts[i]} at ${name} or more`).join(', '))}">${BUCKETS.map(([, name], i) => `<div><em class="num">${counts[i] || ''}</em><i class="h${Math.round(counts[i] / top * 10)}${mine && mine.total >= BUCKETS[i][0] && (i === BUCKETS.length - 1 || mine.total < BUCKETS[i + 1][0]) ? ' on' : ''}"></i><span>${name}${i === BUCKETS.length - 1 ? '+' : ''}</span></div>`).join('')}</div></div>` : '';
    $('#view-you').innerHTML = `${head(db.me && db.me.name ? db.me.name : 'Your numbers', 'You', 'you')}
      <div class="card"><div class="strip">
        <div><p class="k">Played</p><p class="v num">${gs.length}</p><p class="u">${gs.length === 1 ? 'day' : 'days'}</p></div>
        <div><p class="k">Average</p><p class="v num">${avg === null ? '–' : avg}</p><p class="u">of 500</p></div>
        <div><p class="k">Streak</p><p class="v num">${s.current}</p><p class="u">${s.current === 1 ? 'day' : 'days'}</p></div>
        <div><p class="k">Best</p><p class="v num">${best === null ? '–' : best}</p><p class="u">${s.best ? `streak ${s.best}` : 'so far'}</p></div>
      </div></div>
      ${spread}
      ${alertsCard()}
      <div class="sec"><div><h2>Settings</h2></div></div>
      <div class="card">
        <label class="row plain"><span class="t"><b>Keep count dots on screen</b><span>Turns off the four-second look, if a timer does not suit you.</span></span><span class="switch"><input type="checkbox" role="switch" data-set="keepDots"${db.prefs.keepDots ? ' checked' : ''}><i></i></span></label>
        ${standalone() ? '' : '<button type="button" class="row plain" data-act="install"><span class="t"><b>Add to Home Screen</b><span>Opens like an app, full screen.</span></span><span class="pill">How</span></button>'}
        <button type="button" class="row plain" data-act="about"><span class="t"><b>About Eyeball</b><span>How scoring works and what is kept.</span></span><span class="pill">Open</span></button>
      </div>
      <p class="foot"><button type="button" class="link" data-act="erase">Erase my scores on this phone</button></p>`;
  }

  /* ---------------------------------------------------------------- *
   * Sheets
   * ---------------------------------------------------------------- */

  let lastFocus = null;
  function openSheet(html) {
    const el = $('#sheet');
    if (el.hidden) { lastFocus = document.activeElement; el.classList.add('in'); }
    el.hidden = false;
    el.innerHTML = html;
    el.scrollTop = 0;
    document.body.classList.add('locked');
    const f = $('[data-focus]', el) || $('.x', el);
    if (f) f.focus({ preventScroll: true });
  }
  function closeSheet() {
    const el = $('#sheet');
    if (el.hidden) return;
    stopGlance();
    el.hidden = true;
    el.classList.remove('in');
    el.innerHTML = '';
    G = null;
    document.body.classList.remove('locked');
    render();
    if (lastFocus && document.contains(lastFocus)) lastFocus.focus({ preventScroll: true });
  }
  let miniFocus = null;
  function openMini(title, body) {
    const el = $('#mini');
    if (el.hidden) { miniFocus = document.activeElement; el.classList.add('in'); }
    el.hidden = false;
    el.innerHTML = `<div class="mini-in"><div class="grab"></div><div class="mini-head"><h2 id="mini-title">${esc(title)}</h2><button type="button" class="x" data-act="mini-close" aria-label="Close">${CROSS}</button></div>${body}</div>`;
    const f = $('input, [data-focus]', el) || $('.x', el);
    if (f) f.focus({ preventScroll: true });
  }
  function closeMini() {
    const el = $('#mini');
    if (el.hidden) return;
    el.hidden = true;
    el.classList.remove('in');
    el.innerHTML = '';
    miniKind = '';
    if (miniFocus && document.contains(miniFocus)) miniFocus.focus({ preventScroll: true });
  }
  let miniKind = '';
  let toastTimer = 0;
  function say(text) {
    const el = $('#toast');
    el.textContent = text;
    el.classList.add('on');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('on'), 2600);
  }

  /* ---------------------------------------------------------------- *
   * The game
   * ---------------------------------------------------------------- */

  // mode: 'daily' (today's five, counts for the streak), 'past' (an earlier
  // day's five), 'practice' (one chart of a kind, over and over).
  let G = null;
  let glanceTimer = 0;
  function stopGlance() { clearTimeout(glanceTimer); glanceTimer = 0; }

  function startDay(day) {
    const t = today();
    if (!C.validDay(day) || day > t || game(day)) return;
    const mode = day === t ? 'daily' : 'past';
    const list = C.daily(day);
    const live = db.live && db.live.day === day && Array.isArray(db.live.answers) ? db.live.answers.filter((a, i) => C.cleanAnswer(list[i], a) !== null) : [];
    G = { mode, day, list, i: Math.min(live.length, C.ROUNDS - 1), recs: live.map((a, i) => C.keep(list[i], a)), answers: live.slice() };
    if (live.length >= C.ROUNDS) { finishDay(); return; }
    askRound();
  }
  function startPractice(kind) {
    if (!C.TYPES.includes(kind)) return;
    const seed = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e9).toString(36)}`;
    G = { mode: 'practice', kind, list: [C.practice(kind, seed)], i: 0, recs: [], answers: [] };
    askRound();
  }

  function askRound() {
    const p = G.list[G.i];
    G.value = p.start;
    G.touched = false;
    G.phase = p.type === 'count' && !db.prefs.keepDots ? 'ready' : 'ask';
    drawRound();
  }

  function topBar() {
    const n = G.mode === 'practice' ? 0 : C.ROUNDS;
    const pips = n ? `<div class="pips" aria-hidden="true">${G.list.map((_, i) => `<i class="${i < G.recs.length ? 'done' : i === G.i ? 'now' : ''}"></i>`).join('')}</div>` : '<div class="pips"></div>';
    const sum = G.recs.reduce((a, r) => a + r.s, 0);
    return `<div class="g-top"><button type="button" class="x" data-act="close" aria-label="Close">${CROSS}</button>${pips}<span class="tally num" aria-label="${n ? `${sum} points so far` : ''}">${n && G.recs.length ? sum : ''}</span></div>`;
  }
  function wordsFor(p, v) {
    if (p.type === 'link') return C.linkWords(v);
    if (p.type === 'share') return p.variant === 'bars' ? 'of gray’s height' : p.variant === 'pie' ? 'of the circle' : 'of the dots';
    if (p.type === 'count') return 'dots';
    if (p.type === 'mean') return 'on the line below the dots';
    return 'where the line meets the edge';
  }

  function drawRound() {
    const p = G.list[G.i];
    const reveal = G.phase === 'reveal';
    const showDots = p.type !== 'count' || db.prefs.keepDots || G.phase === 'glance' || reveal;
    const over = G.mode === 'practice' ? `Practice · ${p.name}` : `Round ${G.i + 1} of ${C.ROUNDS} · ${p.name}`;
    const veil = p.type === 'count' && !showDots
      ? `<div class="veil"><p>${G.phase === 'ready' ? `<b>Ready?</b>The dots show for ${C.GLANCE_S} seconds.` : '<b>How many?</b>Slide to your best guess.'}</p></div>` : '';
    const rec = reveal ? G.recs[G.recs.length - 1] : null;
    const last = G.mode !== 'practice' && G.i === C.ROUNDS - 1;
    let below;
    if (reveal) {
      below = `<div class="verdict" role="status"><p class="pts num pop">+${rec.s}<small> / 100</small></p><p class="grade${rec.s >= 85 ? ' hot' : ''}">${C.grade(rec.s)}</p></div>
        <div class="versus"><span class="you">You <b class="num">${esc(C.say(p, rec.a))}</b></span><span class="true">Actual <b class="num">${esc(C.say(p, p.truth))}</b></span></div>
        <p class="insight">${esc(C.insight(p, rec.a))}</p>
        <div class="g-end">${G.mode === 'practice'
          ? '<div class="btn-row"><button type="button" class="btn quiet" data-act="close">Done</button><button type="button" class="btn" data-act="again" data-focus>Another</button></div>'
          : `<button type="button" class="btn" data-act="next" data-focus>${last ? 'See my result' : 'Next chart'}</button>`}</div>`;
    } else {
      const locked = G.phase === 'ready' || G.phase === 'glance';
      below = `<p class="hint">${esc(p.hint)}</p>
        <div class="read"><p class="v num" id="rv">${locked ? '?' : esc(C.say(p, G.value))}</p><p class="w" id="rw">${esc(wordsFor(p, G.value))}</p></div>
        <div class="dial"><button type="button" class="step" data-act="dec" aria-label="A little less"${locked ? ' disabled' : ''}>−</button><input class="range" id="range" type="range" min="${p.min}" max="${p.max}" step="${p.step}" value="${G.value}" aria-label="Your answer" aria-valuetext="${esc(C.say(p, G.value))}"${locked ? ' disabled' : ''}><button type="button" class="step" data-act="inc" aria-label="A little more"${locked ? ' disabled' : ''}>+</button></div>
        <div class="g-end">${G.phase === 'ready' ? '<button type="button" class="btn" data-act="glance" data-focus>Show me the dots</button>'
          : `<button type="button" class="btn" data-act="lock" id="lock"${G.touched && !locked ? '' : ' disabled'}>${G.phase === 'glance' ? 'Look…' : 'Lock it in'}</button>`}</div>`;
    }
    openSheet(`<div class="g">${topBar()}
      <div class="g-q"><p class="over">${esc(over)}</p><h1 id="sheet-title">${esc(p.prompt)}</h1></div>
      <div class="chart${p.type === 'mean' ? ' wide' : ''}" id="chart" data-kind="${p.type}">
        <svg viewBox="0 0 100 ${p.type === 'mean' ? 62 : 100}" role="img" aria-label="${esc(chartLabel(p, !showDots))}"><g${p.type === 'mean' ? ' transform="translate(0 -38)"' : ''}><g id="c-base">${chartBase(p, showDots)}</g><g id="c-over">${chartOver(p, reveal ? rec.a : G.value, reveal)}</g></g></svg>
        ${veil}${G.phase === 'glance' ? '<i class="timer go"></i>' : ''}
      </div>
      ${below}</div>`);
  }

  /** The slider moved (or the chart was dragged): only what changes is redrawn. */
  function setValue(v, fromRange) {
    const p = G.list[G.i];
    const c = C.cleanAnswer(p, Math.min(p.max, Math.max(p.min, v)));
    if (c === null || G.phase !== 'ask') return;
    G.value = c;
    if (!G.touched) { G.touched = true; const b = $('#lock'); if (b) b.disabled = false; }
    const range = $('#range');
    if (range) { if (!fromRange) range.value = String(c); range.setAttribute('aria-valuetext', C.say(p, c)); }
    $('#rv').textContent = C.say(p, c);
    $('#rw').textContent = wordsFor(p, c);
    $('#c-over').innerHTML = chartOver(p, c, false);
  }

  function glance() {
    if (!G || G.phase !== 'ready') return;
    G.phase = 'glance';
    drawRound();
    stopGlance();
    glanceTimer = setTimeout(() => { if (G && G.phase === 'glance') { G.phase = 'ask'; drawRound(); const r = $('#range'); if (r) r.focus({ preventScroll: true }); } }, C.GLANCE_S * 1000);
  }

  function lock() {
    if (!G || G.phase !== 'ask' || !G.touched) return;
    const p = G.list[G.i];
    const rec = C.keep(p, G.value);
    G.recs.push(rec);
    G.answers.push(rec.a);
    if (G.mode === 'practice') {
      db.practice.push(rec);
      if (db.practice.length > 200) db.practice = db.practice.slice(-200);
    } else {
      // Kept at once: closing the game cannot buy a second look at a chart.
      db.live = { day: G.day, answers: G.answers.slice() };
    }
    save();
    G.phase = 'reveal';
    drawRound();
  }

  function next() {
    if (!G || G.phase !== 'reveal') return;
    if (G.mode === 'practice') { startPractice(G.kind); return; }
    if (G.i >= C.ROUNDS - 1) { finishDay(); return; }
    G.i++;
    askRound();
  }

  function finishDay() {
    const total = G.recs.reduce((a, r) => a + r.s, 0);
    const g = { day: G.day, total, at: Date.now(), onDay: G.mode === 'daily', rounds: G.recs.slice() };
    db.games[G.day] = g;
    if (db.live && db.live.day === G.day) db.live = null;
    save();
    if (g.onDay) { tellServerPlayed(); postCrewScore(G.day); }
    showResult(G.day, true);
  }

  function resultRows(g) {
    const list = C.daily(g.day);
    return g.rounds.map((r, i) => `<div class="row">${tileIcon(r.type)}<span class="t"><b>${C.NAMES[r.type]}</b><span>You ${esc(C.say(list[i], r.a, true))} · Actual ${esc(C.say(list[i], r.t, true))}</span></span><span class="pill score num${r.s >= 85 ? ' hot' : ''}">${r.s}</span></div>`).join('');
  }
  function showResult(day, fresh) {
    const g = game(day);
    if (!g) return;
    G = { mode: 'result', day, list: [], recs: [], i: 0 };
    const s = streak();
    const isToday = day === today();
    const nudge = isToday && alerts.state !== 'on' && alerts.state !== 'unsupported' && !db.told.nudgeLater
      ? `<div class="card padded mt16"><h3>Tomorrow’s five, when they land</h3><p class="note in">One notification a day, at the hour you pick. Nothing else.</p><div class="btn-row mt12"><button type="button" class="pill solid" data-act="alerts">Set it up</button><button type="button" class="pill" data-act="nudge-later">Not now</button></div></div>` : '';
    const crew = isToday && db.crew ? `<p class="foot">Your score is on ${esc(db.crew.name)}’s board. <button type="button" class="link" data-act="tab" data-tab="crew">See the board</button></p>`
      : isToday ? '<p class="foot">Playing with a team? <button type="button" class="link" data-act="tab" data-tab="crew">Start a crew</button></p>' : '';
    openSheet(`<div class="g"><div class="g-top"><button type="button" class="x" data-act="close" aria-label="Close">${CROSS}</button><div class="pips"></div><span class="tally"></span></div>
      <div class="result">
        <p class="over">Eyeball #${day} · ${esc(shortDate(day))}</p>
        <p class="total num" id="total" aria-label="${g.total} out of 500">${fresh && !calm() ? 0 : g.total}</p>
        <p class="of">out of 500</p>
        <h1 id="sheet-title">${esc(C.title(g.total))}</h1>
        <p class="squares" aria-label="${esc(squaresSaid(g.rounds))}">${squares(g.rounds)}</p>
        <p class="streak">${g.onDay ? (s.current >= 2 ? `${s.current}-day streak` : 'Day one of a streak. Come back tomorrow.') : 'Played after its day, so it sits outside your streak.'}</p>
      </div>
      <div class="card mt16">${resultRows(g)}</div>
      ${nudge}${crew}
      <div class="g-end btn-row mt24"><button type="button" class="btn quiet" data-act="close">Done</button><button type="button" class="btn" data-act="share" data-day="${day}" data-focus>Share</button></div>
    </div>`);
    if (fresh && !calm()) countUp($('#total'), g.total);
  }
  function countUp(el, to) {
    const t0 = performance.now();
    const step = (t) => {
      if (!el.isConnected) return;
      const k = Math.min(1, (t - t0) / 900);
      el.textContent = String(Math.round(to * (1 - Math.pow(1 - k, 3))));
      if (k < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  async function share(day) {
    const g = game(day);
    if (!g) return;
    const text = C.shareText(day, g.rounds.map((r) => r.s), g.total, g.onDay ? streak().current : 0);
    try {
      if (navigator.share) { await navigator.share({ text }); return; }
      await navigator.clipboard.writeText(text);
      say('Copied. Paste it anywhere.');
    } catch (e) {
      if (e && e.name === 'AbortError') return;
      openMini('Your result', `<p class="ink">Copy this and paste it anywhere:</p><div class="card padded mt12"><p class="ink" id="sharetext">${esc(text).replace(/\n/g, '<br>')}</p></div>`);
    }
  }

  /* ---------------------------------------------------------------- *
   * Alerts: one notification when the day's five are up
   * ---------------------------------------------------------------- */

  const alerts = { state: 'off', busy: false, sub: null, err: '' };
  let swReg = null;
  let installEvent = null;
  function env(sub) {
    return {
      ua: navigator.userAgent, maxTouchPoints: navigator.maxTouchPoints, standalone: standalone(),
      hasServiceWorker: 'serviceWorker' in navigator, hasPush: 'PushManager' in window, hasNotification: 'Notification' in window,
      permission: 'Notification' in window ? Notification.permission : 'default', subscribed: Boolean(sub),
    };
  }
  const lastOwnDay = () => Math.max(0, ...ownDays());
  const subBody = (sub) => ({ subscription: sub.toJSON(), tz: TZ, prefs: { hour: db.prefs.hour, nudge: db.prefs.nudge }, lastDay: lastOwnDay(), streak: streak().current });
  async function currentSub() {
    try {
      if (!swReg && 'serviceWorker' in navigator) swReg = await navigator.serviceWorker.getRegistration(BASE);
      return swReg && swReg.pushManager ? await swReg.pushManager.getSubscription() : null;
    } catch (e) { return null; }
  }
  /** What the service worker needs if the browser ever swaps this phone's subscription on its own. */
  function leaveConfig() {
    if (!('caches' in window)) return;
    caches.open('eyeball-config').then((c) => c.put('config', new Response(JSON.stringify({ tz: TZ, prefs: { hour: db.prefs.hour, nudge: db.prefs.nudge }, lastDay: lastOwnDay(), streak: streak().current }), { headers: { 'Content-Type': 'application/json' } }))).catch(() => {});
  }
  async function sendSub() {
    const r = await api('POST', 'api/push/subscribe', subBody(alerts.sub));
    if (r && r.prefs) { db.prefs.hour = r.prefs.hour; db.prefs.nudge = r.prefs.nudge; save(); }
    leaveConfig();
  }
  async function checkAlerts() {
    let sub = await currentSub();
    if (sub) {
      // Does the server still have this phone? If not, alerts are off here too.
      try {
        const r = await api('POST', 'api/push/status', { subscription: sub.toJSON() });
        if (!r.on) { await sub.unsubscribe().catch(() => {}); sub = null; }
      } catch (e) { /* no signal: believe the phone until the next look */ }
    }
    alerts.sub = sub;
    alerts.state = C.alertState(env(sub));
    if (ui.tab === 'you' && $('#sheet').hidden) renderYou();
  }
  function sameKey(sub, bytes) {
    try {
      const k = new Uint8Array(sub.options.applicationServerKey);
      return k.length === bytes.length && k.every((b, i) => b === bytes[i]);
    } catch (e) { return true; }
  }
  function alertsOn() {
    if (alerts.busy) return;
    if (alerts.state === 'install') { installSheet(); return; }
    if (!('Notification' in window) || !('serviceWorker' in navigator) || !('PushManager' in window)) { say('This browser cannot send notifications.'); return; }
    // Asked for straight from the tap: an iPhone only shows the question to a tap.
    const asked = Notification.requestPermission();
    alerts.busy = true;
    alerts.err = '';
    (async () => {
      try {
        const perm = await asked;
        if (perm !== 'granted') { alerts.state = perm === 'denied' ? 'blocked' : 'off'; return; }
        swReg = swReg || await navigator.serviceWorker.register(`${BASE}sw.js`);
        const reg = await navigator.serviceWorker.ready;
        const { key } = await api('GET', 'api/push/key');
        const bytes = C.keyBytes(key);
        let sub = await reg.pushManager.getSubscription();
        if (sub && !sameKey(sub, bytes)) { await sub.unsubscribe(); sub = null; }
        if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes });
        alerts.sub = sub;
        await sendSub();
        alerts.state = 'on';
        say(`Done. You’ll hear from me around ${C.hourText(db.prefs.hour)}.`);
      } catch (e) {
        alerts.err = e && (e.status || e.offline) ? e.message : 'Notifications could not be turned on here. Try again in a moment.';
        alerts.state = C.alertState(env(null));
      } finally {
        alerts.busy = false;
        refresh();
      }
    })();
  }
  async function alertsOff() {
    if (alerts.busy) return;
    alerts.busy = true;
    const sub = alerts.sub || await currentSub();
    try {
      if (sub) {
        await api('POST', 'api/push/unsubscribe', { subscription: sub.toJSON() }).catch(() => {});
        await sub.unsubscribe().catch(() => {});
      }
      alerts.sub = null;
      alerts.state = C.alertState(env(null));
      say('Notifications are off.');
    } finally {
      alerts.busy = false;
      refresh();
    }
  }
  function tellServerPlayed() {
    leaveConfig();
    if (!alerts.sub) return;
    api('POST', 'api/push/played', { subscription: alerts.sub.toJSON(), day: lastOwnDay(), streak: streak().current }).catch(() => {});
  }
  async function testAlert() {
    if (!alerts.sub) return;
    try { await api('POST', 'api/push/test', { subscription: alerts.sub.toJSON() }); say('Sent. It should arrive in a few seconds.'); } catch (e) { say(e.message); }
  }

  function alertsCard() {
    const st = alerts.state;
    let body;
    if (st === 'on') {
      const hours = [];
      for (let h = 5; h <= 22; h++) hours.push(`<option value="${h}"${h === db.prefs.hour ? ' selected' : ''}>${C.hourText(h)}</option>`);
      body = `<label class="row plain"><span class="t"><b>Tell me when the day’s five are up</b><span>One notification a day.</span></span><span class="switch"><input type="checkbox" role="switch" data-set="alerts" checked><i></i></span></label>
        <label class="row plain"><span class="t"><b>When</b><span>Your time: ${esc(TZ.replace(/_/g, ' '))}</span></span><select class="select" data-set="hour" aria-label="Hour of the day">${hours.join('')}</select></label>
        <label class="row plain"><span class="t"><b>Save my streak</b><span>A second nudge at 8 PM, only if a streak is about to end.</span></span><span class="switch"><input type="checkbox" role="switch" data-set="nudge"${db.prefs.nudge ? ' checked' : ''}${db.prefs.hour >= 19 ? ' disabled' : ''}><i></i></span></label>
        <button type="button" class="row plain" data-act="alert-test"><span class="t"><b>Send a test</b><span>Check that it reaches this phone.</span></span><span class="pill">Send</span></button>`;
    } else if (st === 'install') {
      body = '<button type="button" class="row plain" data-act="install"><span class="t"><b>Tell me when the day’s five are up</b><span>An iPhone allows notifications only from the Home Screen. Add Eyeball there first.</span></span><span class="pill solid">How</span></button>';
    } else if (st === 'blocked') {
      body = '<div class="row plain"><span class="t"><b>Notifications are blocked</b><span>They were turned off for this site. Allow them in your browser’s or phone’s settings, then come back here.</span></span></div>';
    } else if (st === 'unsupported') {
      body = '<div class="row plain"><span class="t"><b>No notifications in this browser</b><span>It cannot send them. Everything else works.</span></span></div>';
    } else {
      body = `<label class="row plain"><span class="t"><b>Tell me when the day’s five are up</b><span>One notification a day, at an hour you pick.</span></span><span class="switch"><input type="checkbox" role="switch" data-set="alerts"${alerts.busy ? ' disabled' : ''}><i></i></span></label>`;
    }
    return `<div class="sec"><div><h2>Notifications</h2></div></div><div class="card">${body}</div>${alerts.err ? `<p class="note warn">${esc(alerts.err)}</p>` : ''}`;
  }

  function installSteps() {
    const d = C.device({ ua: navigator.userAgent, maxTouchPoints: navigator.maxTouchPoints, standalone: standalone() });
    const li = (n, b, s) => `<li><span class="n">${n}</span><div><b>${b}</b><span>${s}</span></div></li>`;
    if (d.kind === 'ios' && d.inApp) return `<ol class="steps mt12">${li(1, 'Open this page in Safari', 'You are inside another app’s browser, which cannot add to the Home Screen. Use its menu and choose Open in Safari.')}${li(2, 'Then add it to your Home Screen', 'Tap Share, then Add to Home Screen.')}</ol>`;
    if (d.kind === 'ios') return `<ol class="steps mt12">${li(1, 'Tap Share', 'The square with an arrow pointing up, in your browser’s toolbar.')}${li(2, 'Tap “Add to Home Screen”', 'Scroll down the list to find it, then tap Add.')}${li(3, 'Open Eyeball from your Home Screen', 'Then turn notifications on under You. An iPhone only allows them from there.')}</ol>`;
    const now = installEvent ? '<button type="button" class="btn mt16" data-act="install-now">Install Eyeball</button>' : '';
    if (d.kind === 'android') return `${now}<ol class="steps mt12">${li(1, 'Open your browser’s menu', 'The three dots, top right in Chrome.')}${li(2, 'Tap “Add to Home screen”', 'It may say Install app. Then tap Install.')}</ol>`;
    return `${now}<p>Eyeball is made for a phone: open this page there and add it to the Home Screen. On this computer, Chrome and Edge can install it from the address bar.</p>`;
  }
  function installSheet() { miniKind = 'install'; openMini('On your Home Screen', installSteps()); }

  function aboutSheet() {
    miniKind = 'about';
    openMini('About Eyeball', `<p class="ink">Five charts a day, the same five for everyone, made from the day’s number alone. Each asks for one number read by eye.</p>
      <p><b>Scoring.</b> Up to 100 a chart. A correlation within 0.03, an average or a share within 1, a trend within 1.5 or a count within 3% is a bullseye; from there the score falls steadily to zero by an error of about 0.5 in r, 20 to 25 on the 0 to 100 charts, or a count 80% out.</p>
      <p><b>Your streak</b> counts days played on their own day. Earlier days can be played late; they do not count toward it.</p>
      <p><b>What is kept.</b> Your games stay on this phone. If you turn notifications on, the server keeps this phone’s push address, your time zone, the hour you chose and the last day you played. If you join a crew, it keeps the name you typed and that crew’s daily scores. No account, no email, no ads, no AI.</p>
      <p>Part of The Challenge Lab by Strong Technical Consulting.</p>`);
  }
  function eraseSheet() {
    miniKind = 'erase';
    openMini('Erase your scores?', `<p class="ink">This removes every game, your practice history and your streak from this phone. It cannot be undone.${db.crew ? ' Scores already on your crew’s board stay there.' : ''}</p><div class="btn-row mt16"><button type="button" class="btn quiet" data-act="mini-close">Keep them</button><button type="button" class="btn" data-act="erase-yes">Erase</button></div>`);
  }

  /* ---------------------------------------------------------------- *
   * Crew: one board for a team
   * ---------------------------------------------------------------- */

  function randomChars(n, alphabet) {
    const out = [];
    const buf = new Uint8Array(n * 2);
    crypto.getRandomValues(buf);
    for (let i = 0; i < buf.length && out.length < n; i++) if (buf[i] < Math.floor(256 / alphabet.length) * alphabet.length) out.push(alphabet[buf[i] % alphabet.length]);
    return out.length === n ? out.join('') : randomChars(n, alphabet);
  }
  function me(name) {
    if (!db.me || !db.me.id || !db.me.secret) db.me = { id: randomChars(20, 'abcdefghijklmnopqrstuvwxyz0123456789'), secret: randomChars(40, 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-'), name: '' };
    if (name) db.me.name = name;
    save();
    return db.me;
  }
  const crewLink = () => `${location.origin}${BASE}#join=${db.crew.code}`;
  const crew = { busy: false, err: '', note: '' };

  async function loadBoard() {
    if (!db.crew) return;
    crew.note = '';
    try {
      const b = await api('GET', `api/crew/${db.crew.code}?day=${today()}&me=${me().id}`);
      db.board = { at: Date.now(), day: b.day, name: b.name, members: b.members, today: b.today, week: b.week };
      db.crew.name = b.name;
      save();
    } catch (e) {
      if (e.status === 404) { db.crew = null; db.board = null; save(); crew.note = 'That crew is gone.'; } else crew.note = e.offline ? 'No signal. Showing the last board this phone saw.' : e.message;
    }
    if (ui.tab === 'crew' && $('#sheet').hidden) renderCrew();
  }
  function postCrewScore(day) {
    const g = game(day);
    if (!db.crew || !g || !g.onDay) return;
    api('POST', 'api/crew/score', { code: db.crew.code, player: { id: me().id, secret: me().secret }, day, answers: g.rounds.map((r) => r.a) }).then(loadBoard, () => {});
  }

  function boardRows(list, week) {
    if (!list || !list.length) return `<p class="empty">${week ? 'No scores in the last seven days yet.' : 'Nobody has played today yet. Be the first.'}</p>`;
    return list.map((r, i) => `<div class="row${r.me ? ' mine' : ''}"><span class="n num">${i + 1}</span><span class="face f${C.hash32(r.name) % 6}" aria-hidden="true">${esc(Array.from(r.name)[0].toUpperCase())}</span><span class="t"><b>${esc(r.name)}</b><span>${week ? `${r.days} ${r.days === 1 ? 'day' : 'days'} played` : `<span class="squares" aria-hidden="true">${r.scores.map(C.square).join('')}</span>`}</span></span><span class="pill score num${!week && r.total >= 420 ? ' hot' : ''}">${r.total}</span></div>`).join('');
  }
  function renderCrew() {
    const el = $('#view-crew');
    if (!db.crew) {
      el.innerHTML = `${head('Same five charts, one board', 'Crew', 'crew')}
        <div class="hero">${art('link', 'crew', ['#0a6fe0', '#7b3fc4'])}
          <div class="hero-main"><span class="over">Play it together</span><span class="h">Whose eye is sharpest?</span><span class="blurb">Start a crew for your team or your family and share the link. Everyone gets the same five charts each day; the board keeps score.</span></div>
          <div class="lockup"><div class="t"><b>Start a crew</b><span>Free, no sign-in. Up to 30 people.</span></div><button type="button" class="pill onart" data-act="crew-new">Start</button></div>
        </div>
        <div class="card mt24"><button type="button" class="row plain" data-act="crew-join"><span class="t"><b>Have a code?</b><span>Join a crew someone else started.</span></span><span class="pill">Join</span></button></div>
        ${crew.note ? `<p class="note warn">${esc(crew.note)}</p>` : ''}
        <p class="foot">A crew sees the name you type and your daily scores. Nothing else.</p>`;
      return;
    }
    const b = db.board && db.board.day === today() ? db.board : null;
    const week = ui.boardMode === 'week';
    const mine = game(today());
    el.innerHTML = `${head(`${b ? b.members : ''} ${b && b.members === 1 ? 'player' : 'players'}`.trim(), db.crew.name, 'crew', '<button type="button" class="pill solid" data-act="crew-invite">Invite</button>')}
      <div class="seg" role="group" aria-label="Which board"><button type="button" data-act="board" data-mode="today" aria-pressed="${!week}">Today</button><button type="button" data-act="board" data-mode="week" aria-pressed="${week}">This week</button></div>
      <div class="card mt12">${b ? boardRows(week ? b.week : b.today, week) : '<p class="empty">Fetching the board…</p>'}</div>
      ${crew.note ? `<p class="note warn">${esc(crew.note)}</p>` : ''}
      ${mine ? '' : `<div class="card padded mt16"><h3>You have not played today</h3><p class="note in">Your score goes on the board the moment you finish.</p><div class="btn-row mt12"><button type="button" class="pill solid" data-act="play" data-day="${today()}">Play today’s five</button></div></div>`}
      <p class="foot">Everyone plays the same five charts. The first score you post for a day stands.<br><button type="button" class="link" data-act="crew-leave">Leave this crew</button></p>`;
  }

  function crewForm(kind, code, crewName) {
    miniKind = kind;
    const mine = db.me && db.me.name ? db.me.name : '';
    const title = kind === 'crew-new' ? 'Start a crew' : crewName ? `Join ${crewName}` : 'Join a crew';
    openMini(title, `<form id="crew-form" data-kind="${kind}" novalidate>
      ${kind === 'crew-new' ? '<label class="field"><span>Crew name</span><input name="crew" maxlength="24" autocomplete="off" autocapitalize="words" placeholder="The Insights Team" required></label>' : crewName ? `<input type="hidden" name="code" value="${esc(code)}">` : `<label class="field"><span>Code</span><input name="code" maxlength="14" autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="10 letters and numbers" value="${esc(code || '')}" required></label>`}
      <label class="field"><span>Your name on the board</span><input name="name" maxlength="16" autocomplete="given-name" autocapitalize="words" placeholder="First name is plenty" value="${esc(mine)}" required></label>
      <p class="err" id="crew-err" role="alert">${esc(crew.err)}</p>
      <button type="submit" class="btn"${crew.busy ? ' disabled' : ''}>${kind === 'crew-new' ? 'Start the crew' : 'Join'}</button>
      <p>Names are letters, numbers and spaces. Your crew sees your name and your daily scores, and nothing else.</p>
    </form>`);
  }
  async function submitCrew(form) {
    if (crew.busy) return;
    const kind = form.dataset.kind;
    const val = (n) => (form.elements[n] ? String(form.elements[n].value || '') : '');
    const name = C.cleanName(val('name'));
    const fail = (m) => { crew.err = m; $('#crew-err').textContent = m; };
    if (!name) return fail('Use up to 16 letters, numbers or spaces for your name.');
    let body, url;
    if (kind === 'crew-new') {
      const cn = C.cleanName(val('crew'), C.CREW_NAME_MAX);
      if (!cn) return fail('Use up to 24 letters, numbers or spaces for the crew’s name.');
      url = 'api/crew'; body = { name: cn, player: { ...me(), name } };
    } else {
      const code = C.cleanCode(val('code'));
      if (!code) return fail('A code is 10 letters and numbers.');
      url = 'api/crew/join'; body = { code, player: { ...me(), name } };
    }
    crew.busy = true;
    try {
      const r = await api('POST', url, body);
      me(name);
      db.crew = { code: r.code, name: r.name };
      db.board = null;
      crew.err = '';
      save();
      closeMini();
      setTab('crew');
      postCrewScore(today());
      await loadBoard();
      say(kind === 'crew-new' ? 'Crew started. Invite your people.' : `You’re in ${r.name}.`);
    } catch (e) { fail(e.message); } finally { crew.busy = false; }
  }
  async function invite() {
    const text = `Play Eyeball with ${db.crew.name}: five charts a day, one board.`;
    try {
      if (navigator.share) { await navigator.share({ text, url: crewLink() }); return; }
      await navigator.clipboard.writeText(crewLink());
      say('Invite link copied.');
    } catch (e) {
      if (e && e.name === 'AbortError') return;
      openMini('Invite your crew', `<p class="ink">Send this link, or give them the code <b>${esc(db.crew.code)}</b>:</p><div class="card padded mt12"><p class="ink">${esc(crewLink())}</p></div>`);
    }
  }
  async function leaveCrew() {
    const c = db.crew;
    if (!c) return;
    try { await api('POST', 'api/crew/leave', { code: c.code, player: { id: me().id, secret: me().secret } }); } catch (e) { if (e.offline) { say(e.message); return; } }
    db.crew = null; db.board = null; save();
    closeMini();
    renderCrew();
    say(`You left ${c.name}.`);
  }
  /** Opened from an invite link: #join=<code>. */
  async function joinFromLink() {
    const m = /^#join=([A-Za-z0-9-]{10,14})$/.exec(location.hash);
    if (!m) return;
    history.replaceState(null, '', location.pathname);
    const code = C.cleanCode(m[1]);
    if (!code) return;
    setTab('crew');
    if (db.crew && db.crew.code === code) return;
    if (db.crew) { say(`You are already in ${db.crew.name}. Leave it to join another.`); return; }
    crew.err = '';
    try {
      const b = await api('GET', `api/crew/${code}?day=${today()}`);
      crewForm('crew-join', code, b.name);
    } catch (e) { crew.note = e.status === 404 ? 'That invite link is for a crew that is gone.' : e.message; renderCrew(); }
  }

  /* ---------------------------------------------------------------- *
   * Tabs, taps and the rest
   * ---------------------------------------------------------------- */

  function render() {
    if (ui.tab === 'today') renderToday();
    else if (ui.tab === 'practice') renderPractice();
    else if (ui.tab === 'crew') renderCrew();
    else renderYou();
  }
  /** After something changed behind an open sheet. */
  function refresh() { if ($('#sheet').hidden) render(); }
  function setTab(tab) {
    if (!TABS.includes(tab)) return;
    if (!$('#sheet').hidden) closeSheet();
    ui.tab = tab;
    for (const t of TABS) $(`#view-${t}`).hidden = t !== tab;
    for (const b of document.querySelectorAll('.tab')) { if (b.dataset.tab === tab) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); }
    render();
    window.scrollTo(0, 0);
    if (tab === 'crew') loadBoard();
  }

  document.addEventListener('click', (e) => {
    const tab = e.target.closest('.tab');
    if (tab) { setTab(tab.dataset.tab); return; }
    if (e.target.id === 'mini') { closeMini(); return; }
    const el = e.target.closest('[data-act]');
    if (!el) return;
    const act = el.dataset.act;
    const day = Number(el.dataset.day);
    if (act === 'tab') setTab(el.dataset.tab);
    else if (act === 'play') startDay(day);
    else if (act === 'result') showResult(day, false);
    else if (act === 'share') share(day);
    else if (act === 'practice') startPractice(el.dataset.kind);
    else if (act === 'again') startPractice(G && G.kind);
    else if (act === 'close') closeSheet();
    else if (act === 'mini-close') closeMini();
    else if (act === 'glance') glance();
    else if (act === 'lock') lock();
    else if (act === 'next') next();
    else if (act === 'inc' || act === 'dec') { if (G && G.phase === 'ask') setValue(G.value + (act === 'inc' ? 1 : -1) * G.list[G.i].step); }
    else if (act === 'alerts') { closeSheet(); setTab('you'); if (alerts.state === 'install') installSheet(); else alertsOn(); }
    else if (act === 'nudge-later') { db.told.nudgeLater = Date.now(); save(); el.closest('.card').remove(); }
    else if (act === 'alert-test') testAlert();
    else if (act === 'install') installSheet();
    else if (act === 'install-later') { db.told.installLater = Date.now(); save(); render(); }
    else if (act === 'install-now') { if (installEvent) { const ev = installEvent; installEvent = null; closeMini(); ev.prompt(); } }
    else if (act === 'about') aboutSheet();
    else if (act === 'erase') eraseSheet();
    else if (act === 'erase-yes') { const keep = { me: db.me, crew: db.crew, prefs: db.prefs }; db = Object.assign(blank(), keep); save(); closeMini(); render(); say('Erased.'); }
    else if (act === 'crew-new') { crew.err = ''; crewForm('crew-new'); }
    else if (act === 'crew-join') { crew.err = ''; crewForm('crew-join'); }
    else if (act === 'crew-invite') invite();
    else if (act === 'crew-leave') { miniKind = 'leave'; openMini(`Leave ${db.crew.name}?`, '<p class="ink">Your name and scores come off its board. You can join again with the code.</p><div class="btn-row mt16"><button type="button" class="btn quiet" data-act="mini-close">Stay</button><button type="button" class="btn" data-act="crew-leave-yes">Leave</button></div>'); }
    else if (act === 'crew-leave-yes') leaveCrew();
    else if (act === 'board') { ui.boardMode = el.dataset.mode === 'week' ? 'week' : 'today'; renderCrew(); }
  });

  document.addEventListener('input', (e) => {
    if (e.target.id === 'range' && G) setValue(Number(e.target.value), true);
  });
  document.addEventListener('change', (e) => {
    const set = e.target.dataset && e.target.dataset.set;
    if (!set) return;
    if (set === 'keepDots') { db.prefs.keepDots = e.target.checked; save(); }
    else if (set === 'alerts') { if (e.target.checked) alertsOn(); else alertsOff(); }
    else if (set === 'hour' || set === 'nudge') {
      if (set === 'hour') db.prefs.hour = Number(e.target.value); else db.prefs.nudge = e.target.checked;
      save();
      if (alerts.sub) sendSub().then(() => { say(set === 'hour' ? `Moved to ${C.hourText(db.prefs.hour)}.` : db.prefs.nudge ? 'Streak saver on.' : 'Streak saver off.'); refresh(); }, (err) => say(err.message));
    }
  });
  document.addEventListener('submit', (e) => {
    if (e.target.id === 'crew-form') { e.preventDefault(); submitCrew(e.target); }
  });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (!$('#mini').hidden) closeMini(); else if (!$('#sheet').hidden) closeSheet();
  });

  // Dragging on the chart itself, for the two answers that live on it.
  let dragging = false;
  function chartValue(e) {
    const box = $('#chart').getBoundingClientRect();
    const p = G.list[G.i];
    if (p.type === 'mean') return ((e.clientX - box.left) / box.width * 100 - 5) / 0.9;
    return 100 - (e.clientY - box.top) / box.height * 100;
  }
  document.addEventListener('pointerdown', (e) => {
    const c = e.target.closest && e.target.closest('#chart');
    if (!c || !G || G.phase !== 'ask') return;
    const kind = G.list[G.i].type;
    if (kind !== 'mean' && kind !== 'trend') return;
    dragging = true;
    c.setPointerCapture(e.pointerId);
    setValue(chartValue(e));
  });
  document.addEventListener('pointermove', (e) => { if (dragging && G && G.phase === 'ask') setValue(chartValue(e)); });
  const drop = () => { dragging = false; };
  document.addEventListener('pointerup', drop);
  document.addEventListener('pointercancel', drop);

  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installEvent = e; refresh(); });
  window.addEventListener('appinstalled', () => { installEvent = null; refresh(); });
  // Midnight comes while the app sits open: show the new day when it is looked at again.
  let shownDay = today();
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    if (today() !== shownDay) { shownDay = today(); refresh(); }
    if (ui.tab === 'crew') loadBoard();
  });

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register(`${BASE}sw.js`).then((reg) => { swReg = reg; checkAlerts(); }, () => { checkAlerts(); });
    navigator.serviceWorker.addEventListener('message', (e) => { if (e.data && e.data.type === 'eyeball-open') setTab('today'); });
  } else {
    alerts.state = C.alertState(env(null));
  }

  setTab('today');
  joinFromLink();
}());
