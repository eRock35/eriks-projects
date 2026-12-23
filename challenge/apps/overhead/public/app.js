// Overhead's page. The rules and the words are in overhead-core.js; this
// file draws what they say and sends taps. The sky itself is worked out on
// the server (GET api/tonight, api/live) for a place rounded to about a
// kilometre; this phone keeps the place, its choices and the last answer
// (localStorage), and moves the dots between the points it was sent.
// See ../CLAUDE.md.
//
// Every URL is relative to BASE, so the app works under any mount. No
// inline script, no on*= handler and no style attribute: clicks come
// through one listener on `data-act`, and every drawing is an SVG's own
// attributes or a canvas.
(function () {
  'use strict';
  const C = window.OverheadCore;
  const Land = window.OverheadLand;
  const BASE = location.pathname.replace(/[^/]*$/, '');
  const PLACE_KEY = 'overhead-place-v1';
  const PREFS_KEY = 'overhead-alerts-v1';
  const SKY_KEY = 'overhead-sky-v1';
  const UI_KEY = 'overhead-ui-v1';
  const TABS = ['tonight', 'sky', 'passes', 'launches'];
  const $ = (id) => document.getElementById(id);
  const main = $('main'), sheet = $('sheet'), sheetBack = $('sheetBack');

  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const cap = (s) => String(s).charAt(0).toUpperCase() + String(s).slice(1);
  const ls = {
    get(k) { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch (e) { return null; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* storage refused by the browser: the page still works until it is closed */ } },
    del(k) { try { localStorage.removeItem(k); } catch (e) { /* nothing to remove */ } },
  };
  const TZ = (() => {
    try { const z = Intl.DateTimeFormat().resolvedOptions().timeZone; return C.tzOk(z) ? z : 'UTC'; } catch (e) { return 'UTC'; }
  })();
  const media = (q) => Boolean(window.matchMedia && window.matchMedia(q).matches);
  const stillPlease = () => media('(prefers-reduced-motion: reduce)');
  const standalone = () => media('(display-mode: standalone)') || navigator.standalone === true;

  /* ---------------------------------------------------------------- *
   * State
   * ---------------------------------------------------------------- */
  function readPlace() {
    const p = ls.get(PLACE_KEY);
    const at = p && C.roundPlace(p.lat, p.lon);
    if (!at) return null;
    return { lat: at.lat, lon: at.lon, name: String(p.name || '').slice(0, 60) || C.coordText(at.lat, at.lon) };
  }
  const uiSaved = ls.get(UI_KEY) || {};
  const ui = {
    units: uiSaved.units === 'mi' || uiSaved.units === 'km' ? uiSaved.units : C.defaultUnits(navigator.language),
    passMode: uiSaved.passMode === 'all' ? 'all' : 'best',
    names: uiSaved.names !== false,
    installLater: Number(uiSaved.installLater) || 0,
  };
  const saveUi = () => ls.set(UI_KEY, ui);
  const tabFromHash = () => { const h = location.hash.replace(/^#/, ''); return TABS.includes(h) ? h : 'tonight'; };

  const state = {
    place: readPlace(),
    tab: tabFromHash(),
    sky: null,          // the answer to GET api/tonight
    skyAt: 0,           // when this phone got it
    skyErr: '',
    loading: false,
    live: null,         // the answer to GET api/live
    liveAt: 0,
    liveErr: '',
    offset: 0,          // the server's clock minus this phone's, ms
    alerts: { state: 'off', prefs: C.cleanPrefs(ls.get(PREFS_KEY)), sub: null, busy: false, err: '' },
    compass: { on: false, raw: null, asked: 0 },
    phase: '',
  };
  const now = () => Date.now() + state.offset;

  // The last answer for this place, if it is recent enough to be worth
  // showing while a fresh one is fetched (a pass list is good for hours).
  (function restoreSky() {
    const saved = ls.get(SKY_KEY);
    if (!saved || !state.place || !saved.data || !saved.place) return;
    if (saved.place.lat !== state.place.lat || saved.place.lon !== state.place.lon) return;
    if (!(Date.now() - saved.at < 6 * C.HOUR) || !Array.isArray(saved.data.passes)) return;
    state.sky = saved.data;
    state.skyAt = saved.at;
  }());

  /* ---------------------------------------------------------------- *
   * The server
   * ---------------------------------------------------------------- */
  async function api(method, url, body) {
    const opts = { method, credentials: 'same-origin', headers: {} };
    if (body !== undefined) { opts.headers['Content-Type'] = 'application/json'; opts.body = JSON.stringify(body); }
    let res;
    try {
      res = await fetch(BASE + url, opts);
    } catch (e) {
      throw Object.assign(new Error('No signal. Try again when you are back online.'), { offline: true });
    }
    let data = null;
    try { data = await res.json(); } catch (e) { data = null; }
    if (!res.ok) throw Object.assign(new Error((data && data.error) || 'Something went wrong.'), { status: res.status });
    return data;
  }
  const placeQuery = () => `lat=${state.place.lat}&lon=${state.place.lon}&tz=${encodeURIComponent(TZ)}`;

  const scripts = new Map();
  /** A data file fetched only when a screen needs it (the stars, the cities). */
  function loadScript(name) {
    if (!scripts.has(name)) {
      scripts.set(name, new Promise((resolve, reject) => {
        const s = document.createElement('script');
        s.src = BASE + name;
        s.addEventListener('load', () => resolve());
        s.addEventListener('error', () => { scripts.delete(name); s.remove(); reject(new Error('Could not load. Check your signal and try again.')); });
        document.head.appendChild(s);
      }));
    }
    return scripts.get(name);
  }

  async function loadSky() {
    if (!state.place || state.loading) return;
    const asked = state.place;
    state.loading = true;
    try {
      const data = await api('GET', `api/tonight?${placeQuery()}`);
      if (state.place !== asked) return; // the place changed while this was in the air
      state.sky = data;
      state.skyAt = Date.now();
      state.skyErr = '';
      const server = Date.parse(data.now);
      if (Number.isFinite(server)) state.offset = server - Date.now();
      ls.set(SKY_KEY, { at: state.skyAt, place: { lat: asked.lat, lon: asked.lon }, data });
    } catch (e) {
      if (state.place === asked) state.skyErr = e.message;
    } finally {
      state.loading = false;
      if (state.place !== asked) loadSky();
      else if (!sheetOpen()) render();
    }
  }
  let liveBusy = false;
  let liveTried = 0;
  // Asked for from the drawing loop, so it holds itself back: one request
  // at a time, and never two within ten seconds whatever the answer was (no
  // signal, an empty sky) - or a failure would be asked again every frame.
  async function loadLive() {
    if (!state.place || liveBusy || Date.now() - liveTried < 10000) return;
    const asked = state.place;
    liveBusy = true;
    liveTried = Date.now();
    try {
      const data = await api('GET', `api/live?lat=${asked.lat}&lon=${asked.lon}`);
      if (state.place !== asked) return;
      state.live = data;
      state.liveAt = Date.now();
      state.liveErr = '';
      const server = Date.parse(data.t0);
      if (Number.isFinite(server)) state.offset = server - Date.now();
    } catch (e) {
      if (state.place === asked) state.liveErr = e.message;
    } finally {
      liveBusy = false;
      if (state.tab === 'sky' && !sheetOpen()) drawUpNow();
    }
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
  const dist = (km) => C.distText(km, ui.units);
  const CHEV = '<svg class="chev" viewBox="0 0 16 16" aria-hidden="true"><path d="M6 3l5 5-5 5"/></svg>';
  const passId = (p) => `${p.sat}|${p.start}`;
  const findPass = (id) => ((state.sky && state.sky.passes) || []).find((p) => passId(p) === id) || null;
  const upcoming = () => ((state.sky && state.sky.passes) || []).filter((p) => Date.parse(p.end) > now());
  const alertsOn = () => state.alerts.state === 'on';

  /* ---------------------------------------------------------------- *
   * Drawings: a pass across the sky, the Moon, the clouds
   * ---------------------------------------------------------------- */

  /** A pass on the same map of the sky as the Sky tab: north up, east right. */
  function arcSvg(p) {
    const c = 100;
    const R = 82;
    const at = (az, el) => { const q = C.project(az, Math.max(0, el), 0); return [c + R * q.x, c + R * q.y]; };
    const pts = (p.path || []).map((q) => at(q[0], q[1]));
    if (pts.length < 2) return '';
    const f = (v) => v.toFixed(1);
    const d = pts.map((q, i) => `${i ? 'L' : 'M'}${f(q[0])} ${f(q[1])}`).join('');
    const a = pts[0];
    const b = pts[pts.length - 1];
    const b0 = pts[pts.length - 2];
    const ang = Math.atan2(b[1] - b0[1], b[0] - b0[0]);
    const tip = (len, turn) => `${f(b[0] + len * Math.cos(ang + turn))},${f(b[1] + len * Math.sin(ang + turn))}`;
    const label = `The pass on a map of the sky, north at the top: from the ${C.dirWords(p.startDir)} to the ${C.dirWords(p.endDir)}, ${Math.round(p.maxEl)} degrees up at its highest.`;
    return `<svg class="arc" viewBox="0 0 200 200" role="img" aria-label="${esc(label)}">
      <circle class="disc" cx="100" cy="100" r="99"/>
      <circle class="ring" cx="100" cy="100" r="${f(R / 3)}"/><circle class="ring" cx="100" cy="100" r="${f((2 * R) / 3)}"/>
      <circle class="rim" cx="100" cy="100" r="${R}"/>
      <text x="100" y="9.500">N</text><text x="190.500" y="100">E</text><text x="100" y="191">S</text><text x="9.500" y="100">W</text>
      <path class="path" d="${d}"/>
      <circle class="start" cx="${f(a[0])}" cy="${f(a[1])}" r="4"/>
      <polygon class="head" points="${tip(8, 0)} ${tip(6, 2.5)} ${tip(6, -2.5)}"/>
      <circle class="here" data-pass="${esc(passId(p))}" cx="100" cy="100" r="0"/>
    </svg>`;
  }

  // The little round drawings beside a row: a night-sky disc with the thing
  // itself on it - the Moon at tonight's phase, a planet sized by how
  // bright it is, a station, a meteor.
  const orb = (inner) => `<svg class="orb" viewBox="0 0 44 44" aria-hidden="true"><circle class="bg" cx="22" cy="22" r="22"/>${inner}</svg>`;
  /** While a pass is under way, a dot rides its arc (every arc on screen). */
  function moveHere(t) {
    for (const dot of document.querySelectorAll('.arc .here')) {
      const p = findPass(dot.dataset.pass);
      const at = p && C.passPhase(p, t) === 'during' ? C.trackAt(p.path, p.start, 10, t) : null;
      if (!at) { dot.setAttribute('r', '0'); continue; }
      const q = C.project(at.az, Math.max(0, at.el), 0);
      dot.setAttribute('cx', (100 + 82 * q.x).toFixed(1));
      dot.setAttribute('cy', (100 + 82 * q.y).toFixed(1));
      dot.setAttribute('r', '5.5');
    }
  }
  function moonOrb(phaseAngle) {
    return orb(`<circle class="dim" cx="22" cy="22" r="13"/><path class="lit" d="${C.moonPath(phaseAngle, 13, 22, 22, state.place.lat < 0)}"/>`);
  }
  function planetOrb(mag) {
    const r = mag <= -3 ? 8 : mag <= -1 ? 6.5 : mag <= 1 ? 5 : 3.5;
    return orb(`<circle class="planet" cx="22" cy="22" r="${r}"/>`);
  }
  const SAT_ORB = orb('<circle class="halo" cx="22" cy="22" r="11"/><circle class="sat" cx="22" cy="22" r="5"/>');
  const SATS_ORB = orb('<circle class="far" cx="14" cy="26" r="2"/><circle class="far" cx="23" cy="17" r="2"/><circle class="far" cx="30" cy="27" r="2"/>');
  const METEOR_ORB = orb('<path class="streak" d="M30 12L17 25"/><path class="streak thin" d="M34 20l-9 9M22 11l-7 7"/><circle class="lit" cx="15.500" cy="26.500" r="2.200"/>');

  /** The night's cloud, an hour a cell. */
  function cloudStrip(list, summary) {
    const w = 22;
    const W = Math.max(list.length, 14) * w;
    const hour = new Intl.DateTimeFormat('en-US', { timeZone: TZ, hour: 'numeric' });
    const cells = list.map((h, i) => `<rect class="c${C.cloudBand(h[1])}" x="${i * w + 1}" y="0" width="${w - 2}" height="14" rx="3"/>`).join('');
    const labels = list.map((h, i) => (C.hourOf(h[0], TZ) % 3 === 0 ? `<text class="hr" x="${i * w + w / 2}" y="27">${esc(hour.format(new Date(h[0])).replace(/\u202f/g, ' '))}</text>` : '')).join('');
    return `<svg class="strip" viewBox="0 0 ${W} 30" role="img" aria-label="${esc(`Cloud cover hour by hour. ${summary}`)}">${cells}${labels}</svg>`;
  }

  /* ---------------------------------------------------------------- *
   * Welcome (no place yet)
   * ---------------------------------------------------------------- */
  function welcome() {
    return `<section class="hero">
      <h1>The sky over you, live.</h1>
      <p class="lede">See the space station fly over your house. Tonight’s Moon and planets. Rocket launches you can watch from the yard - and a tap on the shoulder from your phone before each one.</p>
      <div class="btn-row">
        <button type="button" class="btn" data-act="locate">Use my location</button>
        <button type="button" class="btn ghost" data-act="place">Pick a city</button>
      </div>
      <p class="err" id="locErr" role="alert" hidden></p>
    </section>
    <section class="section">
      <h2>What you get</h2>
      <ol class="steps">
        <li><span class="n">1</span><div><h3>The next pass, in plain words</h3><p class="muted mb0">“ISS, tonight 6:23 PM. Rises in the west, climbs to 47°. Clear sky.”</p></div></li>
        <li><span class="n">2</span><div><h3>The sky, live</h3><p class="muted mb0">A map of the dome above you that turns with your phone’s compass: stars, planets, the Moon and the satellites crossing it right now.</p></div></li>
        <li><span class="n">3</span><div><h3>A heads-up before it happens</h3><p class="muted mb0">Add it to your Home Screen and it can alert you before a bright pass on a clear night, a launch you could see, or a meteor shower’s peak.</p></div></li>
      </ol>
    </section>
    <section class="section">
      <p class="muted small">Free, no sign-in, no AI. Your location is rounded to about a kilometre on this phone before it is used, and is only kept by the server if you turn alerts on.</p>
    </section>`;
  }

  /* ---------------------------------------------------------------- *
   * Tonight
   * ---------------------------------------------------------------- */
  function passChips(p) {
    const cloud = C.cloudWords(p.cloud);
    const q = p.quality === 'faint' ? '<span class="chip s-quiet">Faint</span>' : `<span class="chip s-acc">${C.qualityLabel(p.quality)}</span>`;
    const c = cloud ? `<span class="chip ${cloud.tone === 'good' ? 's-good' : cloud.tone === 'warn' ? 's-warn' : 's-bad'}">${cloud.label}</span>` : '';
    return q + c;
  }

  function countText(p, t) {
    if (C.passPhase(p, t) === 'during') {
      const at = C.trackAt(p.path, p.start, 10, t);
      return at ? `Up now: ${Math.round(at.el)}° up in the ${C.dirWords(C.compass(at.az))}` : 'Up now';
    }
    return cap(C.countdown(Date.parse(p.start) - t));
  }

  const BELL = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 16.500V11a6 6 0 0 1 12 0v5.500l1.500 2h-15z"/><path d="M10 20.500a2.200 2.200 0 0 0 4 0"/></svg>';
  function alertCta() {
    if (alertsOn()) return '';
    return `<button type="button" class="btn" data-act="alerts">${BELL}Alert me</button>`;
  }

  /** Were any orbits read? With none there is nothing to say about passes -
   *  and "none coming" would be a claim nobody checked. */
  function orbitsRead(s) { return Boolean(s && s.feeds && s.feeds.elementsAt); }
  const NO_ORBITS = 'Passes are worked out from the stations’ published orbits, and the services that publish them aren’t answering right now. I’ll keep trying - look again in a little while.';

  function nextCard(s, t) {
    const up = C.nextUp(s.passes, t);
    if (!orbitsRead(s)) {
      return `<section class="card next">
        <p class="k">Next visible pass</p>
        <h1 class="what">Can’t reach the orbit data right now</h1>
        <p class="how">${NO_ORBITS} The Moon, the planets and the launches below are current.</p>
      </section>`;
    }
    if (!up) {
      return `<section class="card next">
        <p class="k">Next visible pass</p>
        <h1 class="what">None in the next 10 days</h1>
        <p class="how">The stations go through stretches when every pass here is in daylight or in Earth’s shadow. They end. Turn on alerts and I’ll tell you when one is coming.</p>
        ${alertsOn() ? '' : `<div class="btn-row">${alertCta()}</div>`}
      </section>`;
    }
    const p = up.pass;
    const during = C.passPhase(p, t) === 'during';
    const bright = p.quality === 'faint' ? 'A faint one. ' : '';
    const others = upcoming().filter((x) => x !== p && C.worthALook(x)).slice(0, 2);
    return `<section class="card next">
      <div class="next-grid">
        <div>
          <p class="k">${during ? 'Flying over right now' : up.best ? 'Next pass worth stepping outside for' : 'Next visible pass'}</p>
          <h1 class="what">${esc(p.short)} · ${esc(C.whenText(p.start, TZ, t))}</h1>
          <p class="count num" id="nextCount" data-pass="${esc(passId(p))}">${esc(countText(p, t))}</p>
          <p class="how">${bright}${esc(C.passSentence(p))} Visible for ${C.lengthText(p.durationS)}.</p>
          <div class="chips">${passChips(p)}</div>
        </div>
        ${arcSvg(p)}
      </div>
      <div class="btn-row">
        ${alertCta()}
        <button type="button" class="btn ${alertsOn() ? '' : 'ghost'}" data-act="pass" data-id="${esc(passId(p))}">Details</button>
      </div>
      ${others.length ? `<ul class="list also">${others.map(passRow).join('')}</ul>` : ''}
    </section>`;
  }

  function passRow(p) {
    return `<li><button type="button" class="item" data-act="pass" data-id="${esc(passId(p))}">
      <span class="when num">${esc(C.timeText(p.start, TZ))}<small>${esc(state.tab === 'tonight' ? C.dayLabel(p.start, TZ, now()).replace(/^(Sat|Sun|Mon|Tue|Wed|Thu|Fri), /, '') : C.lengthText(p.durationS))}</small></span>
      <span class="grow"><span class="t">${esc(p.short)} · up to ${Math.round(p.maxEl)}°</span><span class="s">${esc(cap(C.dirWords(p.startDir)))} to ${esc(C.dirWords(p.endDir))}</span><span class="chips mt8">${passChips(p)}</span></span>
      ${CHEV}</button></li>`;
  }

  function issCard(s) {
    if (!s.iss) return '';
    return `<section class="card now-card mt16">
      <h2><span class="live-dot" aria-hidden="true"></span>The space station right now</h2>
      <canvas class="map" id="map" width="640" height="320" role="img" aria-label="A map of the world with the space station’s position and where it is heading over the next ten minutes."></canvas>
      <dl class="facts">
        <div><dt>Height</dt><dd class="num" id="issAlt">${esc(dist(s.iss.altKm))}</dd></div>
        <div><dt>Speed</dt><dd class="num">${esc(C.speedText(s.iss.speedKmh, ui.units))}</dd></div>
        <div><dt>From you</dt><dd class="num" id="issDist">${esc(dist(s.iss.distanceKm))}</dd></div>
      </dl>
      <p class="now-line" id="issLine"></p>
    </section>`;
  }

  function nightSection(s, t) {
    const n = s.night || {};
    const tt = (iso) => (iso ? esc(C.timeText(iso, TZ)) : '-');
    const from = n.isDark ? t : (n.sunset ? Date.parse(n.sunset) : t);
    const to = n.dawn ? Date.parse(n.dawn) : from + 12 * C.HOUR;
    const hours = C.cloudHours(s.clouds, from, to).slice(0, 16);
    const summary = C.cloudSummary(hours);
    const m = s.moon;
    const moonUp = m.el > 0;
    const moonWhere = moonUp ? `Up now, ${C.heightWords(m.el)} in the ${C.dirWords(C.compass(m.az))}.` : 'Below the horizon now.';
    const moonNext = moonUp ? (m.set ? ` Sets ${C.timeText(m.set, TZ)}.` : '') : (m.rise ? ` Rises ${C.timeText(m.rise, TZ)}.` : '');
    const full = m.nextFull && m.nextNew ? (Date.parse(m.nextFull) < Date.parse(m.nextNew) ? ` Full Moon ${C.shortDate(m.nextFull, TZ)}.` : ` New Moon ${C.shortDate(m.nextNew, TZ)}.`) : '';
    const moonName = /Moon$/.test(m.phase) ? m.phase : `${m.phase} Moon`;
    const seen = s.planets.filter((p) => p.tonight);
    const unseen = s.planets.filter((p) => !p.tonight).map((p) => p.name);
    const planetRows = seen.map((p) => {
      const upNow = n.isDark && p.el >= 8 ? `Up now, ${C.heightWords(p.el)} in the ${C.dirWords(p.dir)}. ` : '';
      return `<li class="item">${planetOrb(p.mag)}<span class="grow"><span class="t">${esc(p.name)} <span class="muted small">· ${C.planetBrightness(p.mag)}</span></span><span class="s">${esc(upNow)}${esc(C.planetLine(p, TZ))}</span></span></li>`;
    }).join('');
    return `<section class="section">
      <div class="section-title"><h2>${n.isDark ? 'Tonight' : 'The night ahead'}</h2></div>
      <ul class="night">
        <li><span class="l">Sunset</span><span class="n num">${tt(n.sunset)}</span></li>
        <li><span class="l">Dark by</span><span class="n num">${tt(n.dark)}</span></li>
        <li><span class="l">Light at</span><span class="n num">${tt(n.dawn)}</span></li>
      </ul>
      ${hours.length ? `${cloudStrip(hours, summary)}<p class="strip-key"><strong class="muted">${esc(summary)}</strong><span><i class="c0"></i>Clear</span><span><i class="c1"></i>Some cloud</span><span><i class="c2"></i>Mostly cloudy</span><span><i class="c3"></i>Overcast</span></p>` : ''}
      <ul class="list mt8">
        <li class="item">${moonOrb(m.phaseAngle)}<span class="grow"><span class="t">${esc(moonName)} <span class="muted small">· ${m.illum}% lit</span></span><span class="s">${esc(moonWhere + moonNext + full)}</span></span></li>
        ${planetRows}
      </ul>
      ${unseen.length ? `<p class="muted small mt8">Not in tonight’s dark sky: ${esc(unseen.join(', '))}.</p>` : ''}
    </section>`;
  }

  function launchRow(l, t) {
    const w = C.launchWhen(l, TZ, t);
    const v = C.launchViewText(l, w);
    const st = C.launchStatus(l);
    const tone = st.tone === 'good' ? 's-good' : st.tone === 'warn' ? 's-warn' : st.tone === 'bad' ? 's-bad' : 's-quiet';
    return `<li><button type="button" class="item" data-act="launch" data-id="${esc(l.id)}">
      <span class="when num">${esc(w.top)}<small>${esc(w.sub)}</small></span>
      <span class="grow"><span class="t">${esc(l.rocket || l.name)}</span><span class="s">${esc([l.mission, l.place || l.pad].filter(Boolean).join(' · '))}</span><span class="chips mt8">${v.see ? '<span class="chip s-acc">You could see it</span>' : ''}<span class="chip ${tone}">${esc(st.label)}</span></span></span>
      ${CHEV}</button></li>`;
  }

  function showerRow(sh, t) {
    return `<li class="item">${METEOR_ORB}<span class="grow"><span class="t">${esc(sh.name)} <span class="muted small">· up to ${sh.zhr} an hour</span></span><span class="s">${esc(C.showerWhen(sh, TZ, t))}, or a night either side. Look ${esc(sh.radiant)}. ${esc(C.moonlightWords(sh))}</span></span></li>`;
  }

  function comingUp(s, t) {
    const launches = s.launches || [];
    const mine = launches.find((l) => C.launchViewText(l, C.launchWhen(l, TZ, t)).see) || launches[0];
    const sh = (s.showers || [])[0];
    if (!mine && !sh) return '';
    return `<section class="section">
      <div class="section-title"><h2>Coming up</h2><button type="button" class="link-btn small" data-act="tab" data-tab="launches">All launches</button></div>
      <ul class="list">${mine ? launchRow(mine, t) : ''}${sh ? showerRow(sh, t) : ''}</ul>
    </section>`;
  }

  function installCard() {
    if (standalone() || Date.now() - ui.installLater < 14 * C.DAY) return '';
    const d = C.device({ ua: navigator.userAgent, maxTouchPoints: navigator.maxTouchPoints, standalone: false });
    if (d.kind === 'desktop' && !installEvent) return '';
    return `<section class="card mt16">
      <h3>Put Overhead on your Home Screen</h3>
      <p class="muted small mt8">It opens like an app${d.kind === 'ios' ? ', and on an iPhone that is what lets it alert you before a pass' : ' and is one tap away when you step outside'}.</p>
      <div class="btn-row"><button type="button" class="btn small" data-act="install">Show me how</button><button type="button" class="btn small ghost" data-act="install-later">Not now</button></div>
    </section>`;
  }

  function foot(s) {
    const f = (s && s.feeds) || {};
    const t = now();
    const bits = [];
    if (f.elementsAt) bits.push(`Orbits from CelesTrak${f.elementsFrom === 'backup' ? ', by way of a second service that republishes them' : ''}, read ${C.ago(t - Date.parse(f.elementsAt))}.`);
    if (f.launchesAt) bits.push('Launches from The Space Devs.');
    if (f.cloudsAt) bits.push('Cloud forecast from Open-Meteo.');
    return `<footer class="foot">
      <p>${esc(bits.join(' '))}</p>
      <p>Worked out for ${esc(C.coordText(state.place.lat, state.place.lon))}. Times are in this phone’s time zone.</p>
      <p><button type="button" class="link-btn" data-act="about">About Overhead, units and credits</button></p>
    </footer>`;
  }

  function ribbons(s) {
    let h = '';
    if (s && s.sample) h += '<p class="ribbon warn">Sample data. This copy is running without its live feeds, so nothing here is a real forecast.</p>';
    const age = Date.now() - state.skyAt;
    if (s && age > 20 * C.MIN) h += `<p class="ribbon">${state.skyErr ? esc(state.skyErr) : 'Checking for a newer sky.'} Showing what this phone last saw, ${esc(C.ago(age))}.</p>`;
    return h;
  }

  function waiting(what) {
    if (state.skyErr && !state.sky) return `<section class="hero"><h1>Couldn’t reach the sky</h1><p class="lede">${esc(state.skyErr)}</p><button type="button" class="btn" data-act="retry">Try again</button></section>`;
    return `<p class="empty" role="status">${what}</p>`;
  }

  function tonightPage() {
    const s = state.sky;
    if (!s) return waiting('Working out your sky…');
    const t = now();
    const fresh = Date.now() - state.skyAt < 9 * C.MIN;
    return `${ribbons(s)}${nextCard(s, t)}${installCard()}${fresh ? issCard(s) : ''}${nightSection(s, t)}${comingUp(s, t)}${foot(s)}`;
  }

  /* ---------------------------------------------------------------- *
   * Passes
   * ---------------------------------------------------------------- */
  function passesPage() {
    const s = state.sky;
    if (!s) return waiting('Working out your passes…');
    const t = now();
    const all = upcoming();
    const list = ui.passMode === 'all' ? all : all.filter(C.worthALook);
    const groups = C.groupByDay(list, TZ, t);
    const body = groups.map((g) => `<h2 class="day-head">${esc(g.label)}</h2><ul class="list">${g.passes.map(passRow).join('')}</ul>`).join('');
    const none = ui.passMode === 'all'
      ? 'No visible passes in the next 10 days. The stations go through stretches like this - every pass in daylight, or in Earth’s shadow. They end.'
      : `Nothing bright in the next 10 days.${all.length ? ' There are fainter passes under All.' : ''}`;
    return `${ribbons(s)}<div class="g-head"><h1>Passes</h1><p class="lede small mt8">Every time a station crosses your sky while it is dark where you are and the station is still in sunlight. The next 10 days.</p></div>
      <div class="seg mt16" role="group" aria-label="Which passes">
        <button type="button" data-act="pass-mode" data-mode="best" aria-pressed="${ui.passMode === 'best'}">Worth a look</button>
        <button type="button" data-act="pass-mode" data-mode="all" aria-pressed="${ui.passMode === 'all'}">All ${all.length ? `(${all.length})` : ''}</button>
      </div>
      ${body || `<p class="empty">${orbitsRead(s) ? none : NO_ORBITS}</p>`}
      <p class="muted small mt24">ISS, China’s Tiangong and the Hubble telescope. “Very bright” and “bright” are estimates from how far away it is and how the Sun lights it; cloud is the forecast for the hour it starts, where the forecast reaches.</p>
      ${foot(s)}`;
  }

  /* ---------------------------------------------------------------- *
   * Launches
   * ---------------------------------------------------------------- */
  function launchesPage() {
    const s = state.sky;
    if (!s) return waiting('Looking up launches…');
    const t = now();
    const list = s.launches || [];
    return `${ribbons(s)}<div class="g-head"><h1>Launches</h1><p class="lede small mt8">Rockets leaving Earth soon, and whether you could watch one go from ${esc(state.place.name)}.</p></div>
      ${list.length ? `<ul class="list mt16">${list.map((l) => launchRow(l, t)).join('')}</ul>` : '<p class="empty">No launches listed right now. The list is read again within the hour.</p>'}
      <section class="section">
        <div class="section-title"><h2>Meteor showers</h2></div>
        <ul class="list">${(s.showers || []).map((sh) => showerRow(sh, t)).join('')}</ul>
        <p class="muted small mt8">The rate is the most you would count in an hour under a perfectly dark sky with the shower straight overhead. From a back yard, expect a fraction of it.</p>
      </section>
      ${foot(s)}`;
  }

  /* ---------------------------------------------------------------- *
   * Sky
   * ---------------------------------------------------------------- */
  function skyPage() {
    return `${ribbons(state.sky)}<div class="g-head"><h1>The sky right now</h1><p class="lede small mt8">The dome above ${esc(state.place.name)}, as a map: the middle is straight up, the rim is the horizon.</p></div>
      <div class="skywrap"><canvas class="sky" id="sky" width="640" height="640" role="img" aria-label="A live map of the sky: stars, planets, the Moon and satellites above the horizon."></canvas></div>
      <p class="sky-note" id="skyNote" role="status"></p>
      <div class="sky-ctl">
        <button type="button" class="gbtn" data-act="compass" aria-pressed="${state.compass.on}"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.500"/><path d="M15.500 8.500l-2 5-5 2 2-5z"/></svg>Follow my compass</button>
        <button type="button" class="gbtn" data-act="names" aria-pressed="${ui.names}">Names</button>
      </div>
      <section class="section">
        <div class="section-title"><h2>Up now</h2></div>
        <ul class="list" id="upNow"></ul>
        <p class="muted small mt8">Satellites are drawn where they are. Whether you can see one depends on the light: Passes lists the times you can.</p>
      </section>
      ${state.sky ? foot(state.sky) : ''}`;
  }

  function drawUpNow() {
    const el = $('upNow');
    if (!el) return;
    const L = state.live;
    if (!L) { el.innerHTML = `<li class="item"><span class="grow"><span class="s">${esc(state.liveErr || 'Reading the sky…')}</span></span></li>`; return; }
    const t = now();
    const rows = [];
    const where = (az, alt) => `${cap(C.heightWords(alt))} in the ${C.dirWords(C.compass(az))} · ${Math.round(alt)}° up`;
    for (const s of L.sats.filter((x) => x.followed)) {
      const at = C.trackAt(s.track, L.t0, L.step, t);
      if (at && at.el > 0) rows.push({ el: 100, html: `<li class="item">${SAT_ORB}<span class="grow"><span class="t">${esc(s.name)} <span class="chip s-acc">Overhead now</span></span><span class="s">${esc(where(at.az, at.el))}</span></span></li>` });
    }
    for (const b of L.bodies) {
      if (b.kind === 'sun' || !(b.el > 0)) continue;
      rows.push({ el: b.el, html: `<li class="item">${b.kind === 'moon' ? moonOrb(b.phaseAngle) : planetOrb(b.mag)}<span class="grow"><span class="t">${esc(b.name)}</span><span class="s">${esc(where(b.az, b.el))}</span></span></li>` });
    }
    const others = L.sats.filter((x) => !x.followed).filter((x) => { const at = C.trackAt(x.track, L.t0, L.step, t); return at && at.el > 0; }).length;
    const sun = L.bodies.find((b) => b.kind === 'sun');
    rows.sort((a, b) => b.el - a.el);
    let html = rows.map((r) => r.html).join('');
    if (others) html += `<li class="item">${SATS_ORB}<span class="grow"><span class="t">${others} other bright satellite${others === 1 ? '' : 's'}</span><span class="s">Above your horizon at this moment.</span></span></li>`;
    if (!html) html = '<li class="item"><span class="grow"><span class="s">Nothing bright is above the horizon at this moment.</span></span></li>';
    el.innerHTML = html;
    const note = $('skyNote');
    if (note) {
      const facing = state.compass.on && sky.heading !== null ? `Facing ${C.dirWords(C.compass(sky.heading))}. Hold your phone flat. ` : '';
      note.textContent = `${facing}${sun && sun.el > -6 ? 'The Sun is up, so the stars are there but washed out.' : 'North is at the top, east on the right.'}`;
    }
  }

  // The chart. One canvas, drawn many times a second while the tab is open
  // (once a second when the phone asks for less motion): it is a clock, not
  // a decoration - the satellites really are moving.
  const sky = { canvas: null, raf: 0, timer: 0, stars: null, pos: null, posAt: 0, heading: null, colors: null, lastList: 0 };
  const SYS = '-apple-system, BlinkMacSystemFont, system-ui, "Segoe UI", Roboto, sans-serif';
  const FONT_CON = `600 9px ${SYS}`;
  const FONT_STAR = `500 10px ${SYS}`;
  const FONT_BODY = `600 11px ${SYS}`;
  const FONT_SAT = `700 12px ${SYS}`;
  const cssVar = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

  function fitCanvas(canvas, ratio) {
    const w = Math.max(160, Math.round(canvas.clientWidth || canvas.parentElement.clientWidth || 320));
    const h = Math.round(w * ratio);
    const dpr = Math.min(3, window.devicePixelRatio || 1);
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { ctx, w, h };
  }

  function prepareStars() {
    const S = window.OverheadStars;
    if (!S || sky.stars) return;
    const t = now();
    const stars = [];
    for (let i = 0; i < S.stars.length; i += 3) {
      const [ra, dec] = C.precess(S.stars[i], S.stars[i + 1], t);
      stars.push({ ra, dec, mag: S.stars[i + 2] });
    }
    const fix = (p) => { const [ra, dec] = C.precess(p[0], p[1], t); return { ra, dec }; };
    sky.stars = {
      stars,
      names: S.names.map((n) => ({ ...fix(n), name: n[2] })),
      lines: S.lines.map((run) => run.map(fix)),
      cons: S.constellations.map((n) => ({ ...fix(n), name: n[2] })),
    };
  }

  function startSky() {
    const canvas = $('sky');
    if (!canvas) return;
    sky.canvas = canvas;
    sky.colors = {
      sky: cssVar('--sky'), rim: cssVar('--sky-rim'), grid: cssVar('--sky-grid'), star: cssVar('--sky-star'), text: cssVar('--sky-text'),
      dim: cssVar('--sky-dim'), sat: cssVar('--sky-sat'), planet: cssVar('--sky-planet'), moon: cssVar('--sky-moon'),
    };
    loadScript('stars.js').then(() => { prepareStars(); }).catch(() => { /* the chart still shows planets and satellites */ });
    if (!state.live || Date.now() - state.liveAt > 2 * C.MIN) loadLive();
    drawUpNow();
    stopSkyLoop();
    if (stillPlease()) {
      drawSky();
      sky.timer = setInterval(drawSky, 1000);
    } else {
      const frame = () => { drawSky(); sky.raf = requestAnimationFrame(frame); };
      sky.raf = requestAnimationFrame(frame);
    }
  }
  function stopSkyLoop() {
    if (sky.raf) cancelAnimationFrame(sky.raf);
    if (sky.timer) clearInterval(sky.timer);
    sky.raf = 0;
    sky.timer = 0;
  }

  function drawSky() {
    const canvas = sky.canvas;
    if (!canvas || !document.contains(canvas) || document.visibilityState !== 'visible') return;
    const { ctx, w } = fitCanvas(canvas, 1);
    const col = sky.colors;
    const t = now();
    const c = w / 2;
    const R = w / 2 - 18; // the horizon; the letters sit between it and the edge
    if (state.compass.on && state.compass.raw !== null) sky.heading = C.easeAngle(sky.heading, state.compass.raw, 0.18);
    const rot = state.compass.on && sky.heading !== null ? sky.heading : 0;
    const at = (az, el) => { const q = C.project(az, el, rot); return [c + R * q.x, c + R * q.y]; };
    const L = state.live;
    const sun = L && L.bodies.find((b) => b.kind === 'sun');
    const day = Boolean(sun && sun.el > -6);
    // Names are placed last, the most important first, and one that would
    // sit on another (or run off the chart) is left out.
    const labels = [];

    ctx.clearRect(0, 0, w, w);
    ctx.fillStyle = col.sky;
    ctx.beginPath(); ctx.arc(c, c, w / 2, 0, Math.PI * 2); ctx.fill();
    ctx.lineWidth = 1;
    ctx.strokeStyle = col.grid;
    for (const f of [1 / 3, 2 / 3]) { ctx.beginPath(); ctx.arc(c, c, R * f, 0, Math.PI * 2); ctx.stroke(); }
    ctx.strokeStyle = col.rim;
    ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.arc(c, c, R, 0, Math.PI * 2); ctx.stroke();

    // Stars are still for seconds at a time: their places are worked out
    // every two seconds and only turned (the compass) in between.
    const S = sky.stars;
    if (S) {
      if (!sky.pos || Math.abs(t - sky.posAt) > 2000) {
        const f = (p) => C.altAz(p.ra, p.dec, state.place.lat, state.place.lon, t);
        sky.pos = { stars: S.stars.map(f), names: S.names.map(f), lines: S.lines.map((run) => run.map(f)), cons: S.cons.map(f) };
        sky.posAt = t;
      }
      const P = sky.pos;
      ctx.save();
      ctx.beginPath(); ctx.arc(c, c, R, 0, Math.PI * 2); ctx.clip();
      ctx.globalAlpha = day ? 0.12 : 0.3;
      ctx.strokeStyle = col.dim;
      ctx.lineWidth = 1;
      for (const run of P.lines) {
        ctx.beginPath();
        let pen = false;
        for (const p of run) {
          if (p.el < -3) { pen = false; continue; }
          const [x, y] = at(p.az, p.el);
          if (pen) ctx.lineTo(x, y); else ctx.moveTo(x, y);
          pen = true;
        }
        ctx.stroke();
      }
      ctx.fillStyle = col.star;
      for (let i = 0; i < P.stars.length; i++) {
        const p = P.stars[i];
        if (p.el < 0) continue;
        const mag = S.stars[i].mag;
        const [x, y] = at(p.az, p.el);
        ctx.globalAlpha = (day ? 0.3 : 1) * C.clamp(1.05 - mag * 0.17, 0.35, 1);
        ctx.beginPath(); ctx.arc(x, y, C.clamp(2.5 - mag * 0.45, 0.6, 3.2), 0, Math.PI * 2); ctx.fill();
      }
      ctx.restore();
      if (ui.names && !day) {
        for (let i = 0; i < P.cons.length; i++) {
          const p = P.cons[i];
          if (p.el < 12) continue;
          const [x, y] = at(p.az, p.el);
          labels.push({ text: S.cons[i].name.toUpperCase(), x, y, pr: 10, color: col.dim, font: FONT_CON, alpha: 0.8, center: true });
        }
        for (let i = 0; i < P.names.length; i++) {
          const p = P.names[i];
          if (p.el < 6) continue;
          const [x, y] = at(p.az, p.el);
          labels.push({ text: S.names[i].name, x, y, pr: 60 - i, color: col.text, font: FONT_STAR, off: 6 });
        }
      }
    }

    // The Sun, the Moon and the planets, where the server said they are.
    ctx.globalAlpha = 1;
    for (const b of (L ? L.bodies : [])) {
      if (!(b.el > 0)) continue;
      const [x, y] = at(b.az, b.el);
      if (b.kind === 'moon') {
        ctx.fillStyle = col.grid;
        ctx.beginPath(); ctx.arc(x, y, 8, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = col.moon;
        ctx.fill(new Path2D(C.moonPath(b.phaseAngle, 8, x, y, state.place.lat < 0)));
      } else {
        const r = b.kind === 'sun' ? 7 : C.clamp(4.2 - (b.mag || 0) * 0.5, 2.6, 6);
        ctx.fillStyle = col.planet;
        ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
      }
      if (ui.names) labels.push({ text: b.name, x, y, pr: b.kind === 'moon' || b.kind === 'sun' ? 90 : 80 - (b.mag || 0), color: b.kind === 'moon' ? col.moon : col.planet, font: FONT_BODY, off: 12 });
    }

    // Satellites, moved along the track the server sent.
    if (L) {
      // Stale: there were satellites, and the clock has run off the end of every track.
      let stale = L.sats.length > 0;
      for (const s of L.sats) {
        const p = C.trackAt(s.track, L.t0, L.step, t);
        if (p) stale = false;
        if (!p || p.el <= 0) continue;
        const [x, y] = at(p.az, p.el);
        if (!s.followed) {
          ctx.fillStyle = col.dim;
          ctx.beginPath(); ctx.arc(x, y, 1.8, 0, Math.PI * 2); ctx.fill();
          continue;
        }
        // where it is heading, as far as the track goes
        const i0 = Math.ceil((t - Date.parse(L.t0)) / (L.step * 1000));
        ctx.strokeStyle = col.sat;
        ctx.globalAlpha = 0.55;
        ctx.lineWidth = 1.5;
        ctx.setLineDash([3, 4]);
        ctx.beginPath(); ctx.moveTo(x, y);
        for (let i = Math.max(0, i0); i < s.track.length; i++) {
          if (s.track[i][1] <= 0) break;
          const q = at(s.track[i][0], s.track[i][1]);
          ctx.lineTo(q[0], q[1]);
        }
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.globalAlpha = 0.25;
        ctx.fillStyle = col.sat;
        ctx.beginPath(); ctx.arc(x, y, 10, 0, Math.PI * 2); ctx.fill();
        ctx.globalAlpha = 1;
        ctx.beginPath(); ctx.arc(x, y, 4.5, 0, Math.PI * 2); ctx.fill();
        // `lead`: is it heading right? Then its name goes on the left, clear of the path ahead.
        const ahead = s.track[Math.min(s.track.length - 1, Math.max(0, i0) + 6)];
        labels.push({ text: s.name, x, y, pr: 100, color: col.sat, font: FONT_SAT, off: 13, lead: at(ahead[0], ahead[1])[0] - x });
      }
      // The track runs ten minutes; ask again well before it runs out.
      if ((stale || Date.now() - state.liveAt > 2 * C.MIN) && !liveBusy) loadLive();
    }

    ctx.textBaseline = 'middle';
    const taken = [];
    const inside = (x, y) => Math.hypot(x - c, y - c) < R - 2;
    labels.sort((a, b) => b.pr - a.pr);
    for (const l of labels) {
      ctx.font = l.font;
      const tw = ctx.measureText(l.text).width;
      // to the right of its dot, or to the left when the right is taken or off the chart
      const right = [l.x + l.off, l.x + l.off + tw, l.y];
      const left = [l.x - l.off - tw, l.x - l.off, l.y];
      const tries = l.center ? [[l.x - tw / 2, l.x + tw / 2, l.y]]
        : [...(l.lead > 0 ? [left, right] : [right, left]), [l.x - tw / 2, l.x + tw / 2, l.y - l.off - 4], [l.x - tw / 2, l.x + tw / 2, l.y + l.off + 4]];
      for (const [x0, x1, y] of tries) {
        const box = [x0 - 3, y - 8, x1 + 3, y + 8];
        if (!inside(box[0], box[1]) || !inside(box[2], box[1]) || !inside(box[0], box[3]) || !inside(box[2], box[3])) continue;
        if (taken.some((t) => box[0] < t[2] && box[2] > t[0] && box[1] < t[3] && box[3] > t[1])) continue;
        taken.push(box);
        ctx.globalAlpha = l.alpha || 1;
        ctx.fillStyle = l.color;
        ctx.textAlign = 'left';
        ctx.fillText(l.text, x0, y + 1);
        break;
      }
    }

    // N, E, S, W - they turn with the chart.
    ctx.globalAlpha = 1;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = FONT_SAT;
    for (const [name, az] of [['N', 0], ['E', 90], ['S', 180], ['W', 270]]) {
      const q = C.project(az, 0, rot);
      ctx.fillStyle = name === 'N' ? col.sat : col.text;
      ctx.fillText(name, c + (R + 9.5) * q.x, c + (R + 9.5) * q.y);
    }

    if (t - sky.lastList > 5000) { sky.lastList = t; drawUpNow(); }
  }

  /* ---------------------------------------------------------------- *
   * The compass
   * ---------------------------------------------------------------- */
  function onOrient(ev) {
    const angle = (screen.orientation && typeof screen.orientation.angle === 'number') ? screen.orientation.angle : (Number(window.orientation) || 0);
    const h = C.headingFrom(ev, angle);
    if (h !== null) state.compass.raw = h;
  }
  function compassOff(msg) {
    state.compass.on = false;
    state.compass.raw = null;
    sky.heading = null;
    window.removeEventListener('deviceorientationabsolute', onOrient);
    window.removeEventListener('deviceorientation', onOrient);
    if (msg) toast(msg);
    const b = document.querySelector('[data-act="compass"]');
    if (b) b.setAttribute('aria-pressed', 'false');
    drawUpNow();
  }
  async function compassOn() {
    const DOE = window.DeviceOrientationEvent;
    if (!DOE) { toast('This device has no compass to follow.'); return; }
    try {
      // iPhones ask the first time, and only from a tap.
      if (typeof DOE.requestPermission === 'function') {
        const r = await DOE.requestPermission();
        if (r !== 'granted') { toast('Motion access was turned down, so the map can’t follow the compass.'); return; }
      }
    } catch (e) { toast('The compass could not be started.'); return; }
    state.compass.on = true;
    state.compass.raw = null;
    state.compass.asked = Date.now();
    window.addEventListener('deviceorientationabsolute', onOrient);
    window.addEventListener('deviceorientation', onOrient);
    const b = document.querySelector('[data-act="compass"]');
    if (b) b.setAttribute('aria-pressed', 'true');
    const asked = state.compass.asked;
    setTimeout(() => { if (state.compass.on && state.compass.asked === asked && state.compass.raw === null) compassOff('This device isn’t reporting a compass direction.'); }, 3500);
  }

  /* ---------------------------------------------------------------- *
   * The station right now (the dot map)
   * ---------------------------------------------------------------- */
  let landLayer = null;
  function landDots(w, h, color) {
    const key = `${w}x${h}:${color}`;
    if (landLayer && landLayer.key === key) return landLayer.canvas;
    const cv = document.createElement('canvas');
    const dpr = Math.min(3, window.devicePixelRatio || 1);
    cv.width = Math.round(w * dpr);
    cv.height = Math.round(h * dpr);
    const g = cv.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.fillStyle = color;
    let bytes = null;
    try { const bin = atob(Land.bits); bytes = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i); } catch (e) { bytes = null; }
    if (bytes) {
      const cw = w / Land.cols;
      const r = Math.max(0.6, cw * 0.36);
      for (let row = 0; row < Land.rows; row++) {
        for (let cl = 0; cl < Land.cols; cl++) {
          if (!C.landBit(bytes, Land.cols, Land.rows, cl, row)) continue;
          g.beginPath(); g.arc((cl + 0.5) * cw, (row + 0.5) * (h / Land.rows), r, 0, Math.PI * 2); g.fill();
        }
      }
    }
    landLayer = { key, canvas: cv };
    return cv;
  }

  function drawIss() {
    const canvas = $('map');
    const s = state.sky;
    if (!canvas || !s || !s.iss) return;
    const t = now();
    const g = C.groundAt(s.iss.ground, s.iss.t0, 10, t);
    const line = $('issLine');
    if (!g) {
      // The ten minutes the server sent have run out: ask again.
      if (line) line.textContent = 'Finding it again…';
      if (!state.loading) loadSky();
      return;
    }
    const { ctx, w, h } = fitCanvas(canvas, 0.5);
    const accent = cssVar('--accent');
    const text = cssVar('--text');
    const bg = cssVar('--bg');
    ctx.clearRect(0, 0, w, h);
    ctx.drawImage(landDots(w, h, cssVar('--dot')), 0, 0, w, h);
    const xy = (lat, lon) => [((lon + 180) / 360) * w, ((90 - lat) / 180) * h];
    // where it is heading
    const i0 = Math.ceil((t - Date.parse(s.iss.t0)) / 10000);
    ctx.strokeStyle = accent;
    ctx.lineWidth = 2;
    ctx.lineCap = 'round';
    ctx.globalAlpha = 0.5;
    ctx.beginPath();
    let [px, py] = xy(g.lat, g.lon);
    ctx.moveTo(px, py);
    let prevLon = g.lon;
    for (let i = Math.max(0, i0); i < s.iss.ground.length; i++) {
      const [la, lo] = s.iss.ground[i];
      const [x, y] = xy(la, lo);
      if (Math.abs(lo - prevLon) > 180) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      prevLon = lo;
    }
    ctx.stroke();
    ctx.globalAlpha = 1;
    // you
    const [ux, uy] = xy(state.place.lat, state.place.lon);
    ctx.fillStyle = bg;
    ctx.strokeStyle = text;
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(ux, uy, 4, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    // the station
    [px, py] = xy(g.lat, g.lon);
    ctx.fillStyle = accent;
    ctx.globalAlpha = 0.25;
    ctx.beginPath(); ctx.arc(px, py, 10, 0, Math.PI * 2); ctx.fill();
    ctx.globalAlpha = 1;
    ctx.beginPath(); ctx.arc(px, py, 4.5, 0, Math.PI * 2); ctx.fill();

    const look = C.lookFromGround(state.place, g);
    const alt = $('issAlt');
    const far = $('issDist');
    if (alt) alt.textContent = dist(g.altKm);
    if (far) far.textContent = dist(look.rangeKm);
    if (line) {
      const up = look.el > 0;
      line.className = `now-line${up ? ' up' : ''}`;
      line.textContent = up
        ? `Above your horizon right now: ${Math.round(look.el)}° up in the ${C.dirWords(C.compass(look.az))}.`
        : `Over ${C.coordText(g.lat, g.lon)}, below your horizon. The circle is you.`;
    }
  }

  /* ---------------------------------------------------------------- *
   * Render
   * ---------------------------------------------------------------- */
  function chrome() {
    const has = Boolean(state.place);
    $('tabbar').hidden = !has;
    $('topnav').hidden = !has;
    $('placeBtn').hidden = !has;
    $('alertBtn').hidden = !has;
    if (has) $('placeName').textContent = state.place.name;
    $('alertBtn').classList.toggle('on', alertsOn());
    $('alertBtn').setAttribute('aria-label', alertsOn() ? 'Alerts are on' : 'Alerts');
    for (const b of document.querySelectorAll('[data-act="tab"][data-tab]')) {
      if (b.closest('#tabbar, #topnav') && b.dataset.tab === state.tab) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
    }
  }
  function phaseKey() {
    const up = state.sky ? C.nextUp(state.sky.passes, now()) : null;
    return up ? `${passId(up.pass)}:${C.passPhase(up.pass, now())}` : 'none';
  }
  function render() {
    chrome();
    if (!state.place) { stopSkyLoop(); main.innerHTML = welcome(); return; }
    state.phase = phaseKey();
    main.innerHTML = state.tab === 'sky' ? skyPage() : state.tab === 'passes' ? passesPage() : state.tab === 'launches' ? launchesPage() : tonightPage();
    if (state.tab === 'sky') startSky(); else stopSkyLoop();
    moveHere(now());
    drawIss();
  }
  function go(tab, quiet) {
    if (!TABS.includes(tab)) return;
    if (state.tab === 'sky' && tab !== 'sky' && state.compass.on) compassOff();
    state.tab = tab;
    if (!quiet) { try { history.replaceState(null, '', tab === 'tonight' ? location.pathname : `#${tab}`); } catch (e) { /* the address bar is not ours to change here */ } }
    render();
    window.scrollTo(0, 0);
  }

  /* ---------------------------------------------------------------- *
   * Sheets
   * ---------------------------------------------------------------- */
  let lastFocus = null;
  let sheetKind = '';
  const sheetOpen = () => !sheet.hidden;
  function openSheet(kind, label, html) {
    if (!sheetOpen()) lastFocus = document.activeElement;
    sheetKind = kind;
    sheet.setAttribute('aria-label', label);
    sheet.innerHTML = `<button type="button" class="btn small ghost close" data-act="close">Close</button>${html}`;
    sheet.hidden = false; sheetBack.hidden = false;
    document.body.classList.add('sheet-open');
    sheet.scrollTop = 0;
    const h = sheet.querySelector('h2');
    if (h) { h.tabIndex = -1; h.focus(); }
  }
  function closeSheet() {
    if (!sheetOpen()) return;
    sheet.hidden = true; sheetBack.hidden = true; sheet.innerHTML = '';
    sheetKind = '';
    document.body.classList.remove('sheet-open');
    render();
    if (lastFocus && document.contains(lastFocus)) lastFocus.focus();
  }
  // Tab stays inside an open sheet.
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Tab' || !sheetOpen()) return;
    const f = [...sheet.querySelectorAll('button, a[href], input, select, [tabindex]:not([tabindex="-1"])')].filter((x) => !x.disabled && x.offsetParent !== null);
    if (!f.length) return;
    const first = f[0];
    const last = f[f.length - 1];
    if (!sheet.contains(document.activeElement)) { e.preventDefault(); first.focus(); } else if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); } else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  });

  /* ---- a pass ---- */
  function passSheet(p) {
    const t = now();
    const cloud = C.cloudWords(p.cloud);
    const mag = p.mag === null || p.mag === undefined ? '' : `About magnitude ${p.mag > 0 ? '+' : ''}${p.mag}: ${C.magWords(p.mag)}`;
    const ics = `${BASE}api/pass.ics?${placeQuery()}&sat=${encodeURIComponent(p.sat)}&start=${encodeURIComponent(p.start)}`;
    openSheet('pass', 'A pass', `<h2>${esc(p.short)} · ${esc(C.whenText(p.start, TZ, t))}</h2>
      <p class="sub">${esc(p.full || p.name)}</p>
      ${arcSvg(p)}
      <p class="mt16">${esc(C.passSentence(p))}</p>
      <div class="chips">${passChips(p)}</div>
      <dl class="kv mt16">
        <dt>Appears</dt><dd class="num">${esc(C.timeText(p.start, TZ))} · ${esc(C.dirWords(p.startDir))}, ${Math.round(p.startEl)}° up</dd>
        <dt>Highest</dt><dd class="num">${esc(C.timeText(p.peak, TZ))} · ${esc(C.dirWords(p.peakDir))}, ${Math.round(p.maxEl)}° up</dd>
        <dt>${p.fades ? 'Fades out' : 'Sets'}</dt><dd class="num">${esc(C.timeText(p.end, TZ))} · ${esc(C.dirWords(p.endDir))}, ${Math.round(p.endEl)}° up</dd>
        <dt>In view for</dt><dd>${C.lengthText(p.durationS)}</dd>
        <dt>Closest</dt><dd class="num">${esc(dist(p.rangeKm))}</dd>
        ${mag ? `<dt>Brightness</dt><dd>${esc(mag)}</dd>` : ''}
        ${cloud ? `<dt>Cloud forecast</dt><dd>${esc(cloud.label)} · ${Math.round(cloud.cc)}%</dd>` : '<dt>Cloud forecast</dt><dd>Not out that far yet</dd>'}
      </dl>
      <p class="note">${p.sat === C.HUBBLE ? 'Hubble is small and faint: you need a dark sky and to know where to look.' : 'No telescope needed. It looks like a bright star gliding steadily across the sky - no blinking lights, no sound.'} Brightness is an estimate. Heights are degrees above the horizon: 90° is straight up, and a fist at arm’s length covers about 10°.</p>
      <a class="btn block" href="${esc(ics)}">Add to my calendar</a>
      <button type="button" class="btn ghost block" data-act="share-pass" data-id="${esc(passId(p))}">Share</button>`);
    moveHere(now());
  }

  /* ---- a launch ---- */
  function launchSheet(l) {
    const t = now();
    const w = C.launchWhen(l, TZ, t);
    const v = C.launchViewText(l, w);
    const st = C.launchStatus(l);
    const watch = typeof l.watch === 'string' && /^https:\/\//.test(l.watch) ? l.watch : '';
    openSheet('launch', 'A launch', `<h2>${esc(l.rocket || l.name)}</h2>
      <p class="sub">${esc(l.mission || '')}</p>
      ${v.text ? `<p class="note ${v.see ? 'good' : ''}">${esc(v.text)}</p>` : ''}
      <dl class="kv mt16">
        <dt>When</dt><dd class="num">${esc(w.text)}</dd>
        <dt>Status</dt><dd>${esc(st.label)}</dd>
        ${l.provider ? `<dt>By</dt><dd>${esc(l.provider)}</dd>` : ''}
        ${l.place || l.pad ? `<dt>From</dt><dd>${esc([l.pad, l.place].filter(Boolean).join(', '))}</dd>` : ''}
        ${l.orbit ? `<dt>Going to</dt><dd>${esc(l.orbit)}</dd>` : ''}
        ${l.view ? `<dt>From you</dt><dd class="num">${esc(dist(l.view.distanceKm))} to the ${esc(l.view.dirWords)}</dd>` : ''}
      </dl>
      ${l.missionText ? `<p class="mt16">${esc(l.missionText)}</p>` : ''}
      <p class="muted small">Launch times move, often on the day. ${w.exact ? 'This one was read from The Space Devs within the hour.' : 'This one has no firm time yet.'}</p>
      ${watch ? `<a class="btn ghost block" href="${esc(watch)}" target="_blank" rel="noopener noreferrer">Watch the webcast</a>` : ''}`);
  }

  /* ---- where are you ---- */
  function placeSheet() {
    openSheet('place', 'Where are you', `<h2>Where are you?</h2>
      <p class="sub">${state.place ? `Showing the sky over ${esc(state.place.name)}.` : 'Passes are worked out for one spot on Earth.'}</p>
      <button type="button" class="btn block" data-act="locate">Use my location</button>
      <p class="err" id="locErr" role="alert" hidden></p>
      <label class="field mt24"><span>Or find a city</span><input class="input" id="cityQ" type="search" autocomplete="off" autocapitalize="words" spellcheck="false" placeholder="Atlanta" enterkeyhint="search"></label>
      <ul class="list cities" id="cityList"></ul>
      <p class="muted small mt16">A position is rounded to about a kilometre on this phone before it is used. The server keeps it only if you turn alerts on.</p>`);
    loadScript('cities.js').catch(() => { const el = $('cityList'); if (el) el.innerHTML = '<li class="item"><span class="grow"><span class="s">The city list could not be loaded. Check your signal.</span></span></li>'; });
  }
  let regionNames = null;
  function regionName(code) {
    try { regionNames = regionNames || new Intl.DisplayNames(['en'], { type: 'region' }); return regionNames.of(code) || code; } catch (e) { return code; }
  }
  function drawCities() {
    const q = $('cityQ');
    const el = $('cityList');
    if (!q || !el) return;
    const rows = window.OverheadCities || [];
    const found = C.searchCities(rows, q.value, 8);
    if (C.fold(q.value).length < 2) { el.innerHTML = ''; return; }
    el.innerHTML = found.length
      ? found.map((c) => `<li><button type="button" class="item" data-act="city" data-lat="${c.lat}" data-lon="${c.lon}" data-name="${esc(C.cityLabel(c, regionName))}"><span class="grow"><span class="t">${esc(C.cityLabel(c, regionName))}</span><span class="s num">${esc(C.coordText(c.lat, c.lon))}</span></span></button></li>`).join('')
      : '<li class="item"><span class="grow"><span class="s">No big city by that name. Try the nearest large one - passes are the same for miles around.</span></span></li>';
  }

  function setPlace(lat, lon, name) {
    const at = C.roundPlace(lat, lon);
    if (!at) return false;
    state.place = { lat: at.lat, lon: at.lon, name: String(name || '').slice(0, 60) || C.coordText(at.lat, at.lon) };
    ls.set(PLACE_KEY, state.place);
    ls.del(SKY_KEY);
    state.sky = null; state.skyAt = 0; state.skyErr = '';
    state.live = null; state.liveAt = 0; liveTried = 0;
    sky.pos = null;
    if (sheetOpen()) closeSheet(); else render();
    loadSky();
    if (alertsOn()) sendSub().catch(() => {}); // alerts follow the phone to its new place
    return true;
  }

  function locate() {
    const err = (msg) => { const el = $('locErr'); if (el) { el.textContent = msg; el.hidden = false; } else toast(msg); };
    if (!navigator.geolocation) { err('This browser can’t share a location. Pick a city instead.'); return; }
    const btn = document.querySelector('[data-act="locate"]');
    if (btn) { btn.disabled = true; btn.textContent = 'Finding you…'; }
    navigator.geolocation.getCurrentPosition(async (pos) => {
      // Rounded here, before it is kept or sent anywhere.
      const at = C.roundPlace(pos.coords.latitude, pos.coords.longitude);
      if (!at) { err('That position is too close to a pole for this to work. Pick a city instead.'); if (btn) { btn.disabled = false; btn.textContent = 'Use my location'; } return; }
      let name = C.coordText(at.lat, at.lon);
      try {
        await loadScript('cities.js');
        const near = C.nearestCity(window.OverheadCities || [], at, 40);
        if (near) name = `Near ${C.cityLabel(near, regionName)}`;
      } catch (e) { /* the coordinates will do as a name */ }
      setPlace(at.lat, at.lon, name);
    }, (e) => {
      if (btn) { btn.disabled = false; btn.textContent = 'Use my location'; }
      err(e && e.code === 1 ? 'Location is switched off for this page. Pick a city instead, or allow it in your browser’s settings.' : 'Couldn’t get a position just now. Pick a city instead.');
    }, { enableHighAccuracy: false, timeout: 12000, maximumAge: 10 * C.MIN });
  }

  /* ---------------------------------------------------------------- *
   * Alerts
   * ---------------------------------------------------------------- */
  let swReg = null;
  let installEvent = null;
  function env(sub) {
    return {
      ua: navigator.userAgent, maxTouchPoints: navigator.maxTouchPoints, standalone: standalone(),
      hasServiceWorker: 'serviceWorker' in navigator, hasPush: 'PushManager' in window, hasNotification: 'Notification' in window,
      permission: 'Notification' in window ? Notification.permission : 'default', subscribed: Boolean(sub),
    };
  }
  async function currentSub() {
    try {
      if (!swReg && 'serviceWorker' in navigator) swReg = await navigator.serviceWorker.getRegistration(BASE);
      return swReg && swReg.pushManager ? await swReg.pushManager.getSubscription() : null;
    } catch (e) { return null; }
  }
  async function checkAlerts() {
    let sub = await currentSub();
    if (sub) {
      // Does the server still have this phone? (It forgets one whose push
      // service said the subscription is gone.)
      try {
        const r = await api('POST', 'api/push/status', { subscription: sub.toJSON() });
        if (!r.on) sub = null;
        else { state.alerts.prefs = C.cleanPrefs(r.prefs); ls.set(PREFS_KEY, state.alerts.prefs); }
      } catch (e) { /* no signal: believe the browser */ }
    }
    state.alerts.sub = sub;
    state.alerts.state = C.alertState(env(sub));
    chrome();
    if (sheetKind === 'alerts') alertSheet(); else if (!sheetOpen() && state.tab === 'tonight' && state.place) render();
  }
  /** What the service worker needs if the browser ever replaces this
   *  phone's subscription while the page is closed. */
  async function stash() {
    try {
      const c = await caches.open('overhead-config');
      await c.put('config', new Response(JSON.stringify({ lat: state.place.lat, lon: state.place.lon, tz: TZ, prefs: state.alerts.prefs }), { headers: { 'Content-Type': 'application/json' } }));
    } catch (e) { /* the alerts still work; only an automatic renewal would not */ }
  }
  async function sendSub() {
    const sub = state.alerts.sub;
    if (!sub || !state.place) return;
    const r = await api('POST', 'api/push/subscribe', { subscription: sub.toJSON(), lat: state.place.lat, lon: state.place.lon, tz: TZ, prefs: state.alerts.prefs });
    state.alerts.prefs = C.cleanPrefs(r.prefs);
    ls.set(PREFS_KEY, state.alerts.prefs);
    stash();
  }
  function sameKey(sub, bytes) {
    try {
      const have = sub.options && sub.options.applicationServerKey ? new Uint8Array(sub.options.applicationServerKey) : null;
      if (!have) return true;
      return have.length === bytes.length && have.every((b, i) => b === bytes[i]);
    } catch (e) { return true; }
  }
  function turnOn() {
    if (!state.place || state.alerts.busy) return;
    if (!('Notification' in window) || !('serviceWorker' in navigator) || !('PushManager' in window)) { alertSheet(); return; }
    // Asked for first, straight from the tap: an iPhone only shows the
    // question to a tap, and forgets it was one after a wait.
    const asked = Notification.requestPermission();
    state.alerts.busy = true;
    state.alerts.err = '';
    alertSheet();
    (async () => {
      try {
        const perm = await asked;
        if (perm !== 'granted') { state.alerts.state = perm === 'denied' ? 'blocked' : 'off'; return; }
        swReg = swReg || await navigator.serviceWorker.register(`${BASE}sw.js`);
        const reg = await navigator.serviceWorker.ready;
        const { key } = await api('GET', 'api/push/key');
        const bytes = C.keyBytes(key);
        let sub = await reg.pushManager.getSubscription();
        if (sub && !sameKey(sub, bytes)) { await sub.unsubscribe(); sub = null; }
        if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes });
        state.alerts.sub = sub;
        await sendSub();
        state.alerts.state = 'on';
        say('Alerts are on.');
      } catch (e) {
        state.alerts.err = e && e.status ? e.message : e && e.offline ? e.message : 'Alerts could not be turned on here. Try again in a moment.';
        state.alerts.state = C.alertState(env(null));
      } finally {
        state.alerts.busy = false;
        chrome();
        if (sheetKind === 'alerts') alertSheet();
      }
    })();
  }
  async function turnOff() {
    if (state.alerts.busy) return;
    state.alerts.busy = true;
    alertSheet();
    const sub = state.alerts.sub || await currentSub();
    try {
      if (sub) {
        await api('POST', 'api/push/unsubscribe', { subscription: sub.toJSON() });
        await sub.unsubscribe().catch(() => {});
      }
      state.alerts.sub = null;
      state.alerts.err = '';
      try { const c = await caches.open('overhead-config'); await c.delete('config'); } catch (e) { /* nothing kept */ }
      say('Alerts are off.');
    } catch (e) {
      state.alerts.err = e.message;
    } finally {
      state.alerts.busy = false;
      state.alerts.state = C.alertState(env(state.alerts.sub));
      chrome();
      if (sheetKind === 'alerts') alertSheet();
    }
  }
  let prefTimer = null;
  function setPref(key, value) {
    state.alerts.prefs = C.cleanPrefs({ ...state.alerts.prefs, [key]: value });
    ls.set(PREFS_KEY, state.alerts.prefs);
    clearTimeout(prefTimer);
    prefTimer = setTimeout(() => { sendSub().catch((e) => toast(e.offline ? 'No signal - that choice is only on this phone until you change it again online.' : e.message)); }, 500);
  }

  function installSteps() {
    const d = C.device({ ua: navigator.userAgent, maxTouchPoints: navigator.maxTouchPoints, standalone: standalone() });
    if (d.kind === 'ios' && d.inApp) {
      return '<ol class="steps"><li><span class="n">1</span><div><h3>Open this page in Safari</h3><p class="muted mb0">You are inside another app’s browser, which can’t add to the Home Screen. Use its menu (••• or the compass) and choose <b>Open in Safari</b>.</p></div></li><li><span class="n">2</span><div><h3>Then add it to your Home Screen</h3><p class="muted mb0">Tap Share, then <b>Add to Home Screen</b>.</p></div></li></ol>';
    }
    if (d.kind === 'ios') {
      return '<ol class="steps"><li><span class="n">1</span><div><h3>Tap Share</h3><p class="muted mb0">The square with an arrow pointing up, in your browser’s toolbar.</p></div></li><li><span class="n">2</span><div><h3>Tap “Add to Home Screen”</h3><p class="muted mb0">Scroll down the list to find it, then tap <b>Add</b>.</p></div></li><li><span class="n">3</span><div><h3>Open Overhead from your Home Screen</h3><p class="muted mb0">Then tap the bell and turn alerts on. An iPhone only allows alerts from there.</p></div></li></ol>';
    }
    if (d.kind === 'android') {
      return `${installEvent ? '<button type="button" class="btn block" data-act="install-now">Install Overhead</button>' : ''}<ol class="steps mt16"><li><span class="n">1</span><div><h3>Open your browser’s menu</h3><p class="muted mb0">The three dots, top right in Chrome.</p></div></li><li><span class="n">2</span><div><h3>Tap “Add to Home screen”</h3><p class="muted mb0">It may say <b>Install app</b>. Then tap Install.</p></div></li></ol>`;
    }
    return `${installEvent ? '<button type="button" class="btn block" data-act="install-now">Install Overhead</button>' : ''}<p class="muted mt16">Overhead is made for a phone: open this page there and add it to the Home Screen. On this computer, Chrome and Edge can install it from the address bar.</p>`;
  }

  const SWITCHES = [
    ['passes', 'Space station passes', 'The ISS and Tiangong, before one you can see.'],
    ['bright', 'Only the bright ones', 'Skip faint passes low on the horizon.'],
    ['clear', 'Only when the sky should be clear', 'Skip a pass when the forecast is mostly cloud.'],
    ['early', 'Early ones too', 'Include passes between midnight and 7 AM.'],
    ['launches', 'Launches I could see', 'About half an hour before a night launch within range.'],
    ['showers', 'Meteor shower peaks', 'The evening of each big shower.'],
  ];
  function alertSheet() {
    const a = state.alerts;
    const st = a.busy ? a.state : (a.state = C.alertState(env(a.sub)));
    const err = a.err ? `<p class="err" role="alert">${esc(a.err)}</p>` : '';
    let body;
    if (st === 'on') {
      const p = a.prefs;
      body = `<p class="note good">Alerts are on for ${esc(state.place.name)}.</p>
        <h3>Tell me about</h3>
        <div>${SWITCHES.map(([k, t, s]) => `<div class="switch-row"><label><span class="grow"><span class="t">${t}</span><span class="s">${s}</span></span><input class="switch" type="checkbox" role="switch" data-pref="${k}"${p[k] ? ' checked' : ''}${(k === 'bright' || k === 'clear' || k === 'early') && !p.passes ? ' disabled' : ''}></label></div>`).join('')}</div>
        <h3>How far ahead of a pass</h3>
        <div class="seg" role="group" aria-label="How far ahead of a pass">${C.LEADS.map((m) => `<button type="button" data-act="lead" data-min="${m}" aria-pressed="${p.lead === m}">${m} min</button>`).join('')}</div>
        ${err}
        <button type="button" class="btn ghost block mt24" data-act="alert-test"${a.busy ? ' disabled' : ''}>Send a test alert</button>
        <button type="button" class="btn danger block" data-act="alerts-off"${a.busy ? ' disabled' : ''}>Turn alerts off</button>
        <p class="muted small mt16">Alerts are sent by a check that runs every ten minutes, so one can come up to ten minutes sooner than you asked - or later, if a check runs late. Each one says the clock time. This phone’s push address, your place to about a kilometre and these choices are kept so alerts can be sent; turning alerts off deletes them.</p>`;
    } else if (st === 'install') {
      body = `<p>On an iPhone, alerts work once Overhead is on your Home Screen.</p>${installSteps()}`;
    } else if (st === 'blocked') {
      body = '<p class="note warn">Notifications are switched off for Overhead on this device.</p><p class="mt16">Turn them back on in your phone’s Settings (Notifications, then Overhead) or in your browser’s site settings, and come back here.</p>';
    } else if (st === 'unsupported') {
      body = `<p>This browser can’t receive alerts. On a phone, add Overhead to your Home Screen and open it from there.</p>${installSteps()}`;
    } else {
      body = `<p>I’ll send a notification about ${a.prefs.lead} minutes before the space station makes a bright pass over ${esc(state.place.name)} on a clear night, before a rocket launch you could see from there, and on the evening of a meteor shower’s peak.</p>
        ${err}
        <button type="button" class="btn block" data-act="alerts-on"${a.busy ? ' disabled' : ''}>${a.busy ? 'Turning on…' : 'Turn on alerts'}</button>
        <p class="muted small mt16">Your phone will ask whether Overhead may send notifications. You choose which alerts you get after that, and can turn them off here at any time. No account, no email.</p>`;
    }
    openSheet('alerts', 'Alerts', `<h2>Alerts</h2>${body}`);
  }

  function aboutSheet() {
    openSheet('about', 'About Overhead', `<h2>About Overhead</h2>
      <p>Where the space stations are and when you can see them, worked out from their published orbits for your spot on Earth. Nothing here is guessed, and no AI is involved.</p>
      <h3>Distances in</h3>
      <div class="seg" role="group" aria-label="Units"><button type="button" data-act="units" data-u="mi" aria-pressed="${ui.units === 'mi'}">Miles</button><button type="button" data-act="units" data-u="km" aria-pressed="${ui.units === 'km'}">Kilometres</button></div>
      <h3>How a pass is found</h3>
      <p class="small">A pass is listed when three things are true at once: the station is more than 10° above your horizon, the Sun is at least 6° below it (your sky is dark), and the station itself is still in sunlight. That is why passes come just after dusk and just before dawn - and why one can fade out in mid-sky, as the station slips into Earth’s shadow.</p>
      <h3>Where the numbers come from</h3>
      <ul class="credits">
        <li>Orbits: CelesTrak (celestrak.org), refreshed every two hours. When it does not answer, the stations’ orbits come by way of the TLE API (tle.ivanstanojevic.me) or Where the ISS at? (wheretheiss.at), which republish CelesTrak’s. Positions by SGP4.</li>
        <li>Launches: The Space Devs’ Launch Library 2 (thespacedevs.com).</li>
        <li>Cloud forecast: Open-Meteo (open-meteo.com), CC BY 4.0.</li>
        <li>Sun, Moon and planets: the astronomy-engine library.</li>
        <li>Stars and constellations: d3-celestial (Olaf Frohn, BSD-3-Clause), from ESA’s Hipparcos catalogue.</li>
        <li>The dot map: Natural Earth. City names and positions: GeoNames (geonames.org), CC BY 4.0.</li>
      </ul>
      <h3>What is kept</h3>
      <p class="small">Your place, your choices and the last sky this phone saw stay on this phone. Each time the page asks for your sky it sends your place rounded to about a kilometre; the server works the sky out and does not store the place. For the cloud forecast the server asks Open-Meteo about an area roughly 10 km across, not your spot. If you turn alerts on, the server keeps this phone’s push address, that rounded place, your time zone and your alert choices until you turn them off.</p>
      ${standalone() ? '' : '<button type="button" class="btn ghost block" data-act="install">Add to my Home Screen</button>'}
      <a class="btn ghost block" href="../">More from The Challenge Lab</a>`);
  }

  function installSheet() {
    openSheet('install', 'Add to Home Screen', `<h2>Add to your Home Screen</h2><p class="sub">Overhead then opens like any other app.</p>${installSteps()}`);
  }

  /* ---------------------------------------------------------------- *
   * Taps
   * ---------------------------------------------------------------- */
  const acts = {
    home(e) { e.preventDefault(); if (sheetOpen()) closeSheet(); go('tonight'); },
    tab(_e, el) { if (sheetOpen()) closeSheet(); go(el.dataset.tab); },
    close() { closeSheet(); },
    retry() { state.skyErr = ''; render(); loadSky(); },
    place() { placeSheet(); if (!state.place) { const q = $('cityQ'); if (q) q.focus(); } },
    locate() { locate(); },
    city(_e, el) { setPlace(el.dataset.lat, el.dataset.lon, el.dataset.name); },
    pass(_e, el) { const p = findPass(el.dataset.id); if (p) passSheet(p); },
    launch(_e, el) { const l = ((state.sky && state.sky.launches) || []).find((x) => x.id === el.dataset.id); if (l) launchSheet(l); },
    'pass-mode'(_e, el) { ui.passMode = el.dataset.mode === 'all' ? 'all' : 'best'; saveUi(); render(); },
    alerts() { state.alerts.err = ''; alertSheet(); },
    'alerts-on'() { turnOn(); },
    'alerts-off'() { turnOff(); },
    async 'alert-test'(_e, el) {
      if (!state.alerts.sub) return;
      el.disabled = true;
      try { await api('POST', 'api/push/test', { subscription: state.alerts.sub.toJSON() }); toast('Sent. It should arrive in a few seconds.'); } catch (e) { toast(e.message); }
      el.disabled = false;
    },
    lead(_e, el) { setPref('lead', Number(el.dataset.min)); alertSheet(); },
    about() { aboutSheet(); },
    units(_e, el) { ui.units = el.dataset.u === 'mi' ? 'mi' : 'km'; saveUi(); aboutSheet(); },
    install() { installSheet(); },
    'install-later'() { ui.installLater = Date.now(); saveUi(); render(); },
    async 'install-now'() {
      if (!installEvent) return;
      const ev = installEvent;
      installEvent = null;
      try { ev.prompt(); await ev.userChoice; } catch (e) { /* the browser showed nothing */ }
      closeSheet();
    },
    compass() { if (state.compass.on) compassOff(); else compassOn(); },
    names(_e, el) { ui.names = !ui.names; saveUi(); el.setAttribute('aria-pressed', String(ui.names)); },
    'share-pass'(_e, el) {
      const p = findPass(el.dataset.id);
      if (!p) return;
      const text = `${p.short} flies over ${state.place.name.replace(/^Near /, '')} ${C.whenText(p.start, TZ, now()).replace(/^(Today|Tonight|Tomorrow)/, (m) => m.toLowerCase()).replace(' · ', ' at ')}. ${C.passSentence(p)}`;
      const url = `${location.origin}${BASE}`;
      if (navigator.share) navigator.share({ title: 'Overhead', text, url }).catch(() => {});
      else if (navigator.clipboard) navigator.clipboard.writeText(`${text} ${url}`).then(() => toast('Copied.'), () => toast('Couldn’t copy that.'));
    },
  };
  document.addEventListener('click', (e) => {
    const el = e.target.closest('[data-act]');
    if (!el) return;
    const fn = acts[el.dataset.act];
    if (fn) fn(e, el);
  });
  document.addEventListener('change', (e) => {
    const el = e.target.closest('input[data-pref]');
    if (!el) return;
    setPref(el.dataset.pref, el.checked);
    if (el.dataset.pref === 'passes') alertSheet();
  });
  document.addEventListener('input', (e) => { if (e.target && e.target.id === 'cityQ') drawCities(); });
  sheetBack.addEventListener('click', closeSheet);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && sheetOpen()) closeSheet(); });
  $('skip').addEventListener('click', (e) => { e.preventDefault(); main.focus(); });

  /* ---------------------------------------------------------------- *
   * Start
   * ---------------------------------------------------------------- */
  // Once a second: the countdown, the station's dot, and a redraw when the
  // pass at the top begins or ends.
  setInterval(() => {
    if (document.visibilityState !== 'visible' || !state.place) return;
    const t = now();
    const el = $('nextCount');
    if (el) { const p = findPass(el.dataset.pass); if (p) { const txt = countText(p, t); if (el.textContent !== txt) el.textContent = txt; } }
    moveHere(t);
    drawIss();
    if (!sheetOpen() && state.sky && state.tab !== 'sky' && phaseKey() !== state.phase) render();
  }, 1000);
  // Every half minute: is what this phone holds getting old?
  function freshen() {
    if (document.visibilityState !== 'visible' || !state.place) return;
    if (Date.now() - state.skyAt > 5 * C.MIN) loadSky();
  }
  setInterval(freshen, 30000);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    freshen();
    if (state.tab === 'sky' && state.place) { sky.pos = null; loadLive(); }
  });
  window.addEventListener('hashchange', () => { const t = tabFromHash(); if (t !== state.tab && state.place) go(t, true); });
  window.addEventListener('resize', () => { landLayer = null; drawIss(); });
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installEvent = e; if (!sheetOpen() && state.tab === 'tonight') render(); });
  window.addEventListener('appinstalled', () => { installEvent = null; if (!sheetOpen()) render(); });
  if (window.matchMedia) {
    const dark = window.matchMedia('(prefers-color-scheme: dark)');
    const onTheme = () => { landLayer = null; if (!sheetOpen()) render(); };
    if (dark.addEventListener) dark.addEventListener('change', onTheme);
  }

  render();
  if (state.place) loadSky();
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register(`${BASE}sw.js`).then((reg) => { swReg = reg; checkAlerts(); }, () => { checkAlerts(); });
    // A tap on an alert that finds the app already open brings it to the right tab.
    navigator.serviceWorker.addEventListener('message', (e) => {
      const tab = e.data && e.data.type === 'overhead-open' && String(e.data.tab || '');
      if (tab && TABS.includes(tab) && state.place) { if (sheetOpen()) closeSheet(); go(tab); }
    });
  } else {
    checkAlerts();
  }
}());
