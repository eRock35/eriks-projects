// Hatful's rules, in one file that runs three times: in the page, in
// the server and in the tests. See ../CLAUDE.md.
//
// NO CLOCK AND NO DICE HERE: `now` and every id are handed in, and which
// slip comes out of the hat is the page's choice, so the same game always
// gives the same answer (tested by reading this source).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.HatfulCore = factory();
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const DAY = 86400000;
  const LIMITS = { slips: 120, title: 60, text: 30, who: 24, team: 24, perMin: 1, perMax: 8, perDefault: 4, teamsMin: 2, teamsMax: 4, minSlips: 6, keepDays: 14 };
  const SECS = [30, 45, 60, 90];

  /** An error the app means: its words may be shown. */
  function fail(status, message, extra) {
    return Object.assign(new Error(message), { status, expose: true }, extra || {});
  }
  const own = (o, k) => Object.prototype.hasOwnProperty.call(o || {}, k);

  /* ---------------------------------------------------------------- *
   * Text: the game's name, a team's name, a first name and a slip.
   * ---------------------------------------------------------------- */
  function tidy(v) {
    let s = typeof v === 'string' ? v : '';
    try { s = s.normalize('NFKC'); } catch (e) { /* keep as typed */ }
    // Control characters, zero-width characters and direction overrides.
    s = s.replace(/[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁠-⁩﻿]/g, ' ');
    return s.replace(/\s+/g, ' ').trim();
  }
  function refuse(v, max, what) {
    const s = tidy(v);
    if (s.length > max) throw fail(400, `Keep ${what} to ${max} characters.`);
    if (/[<>]/.test(s)) throw fail(400, `No < or > in ${what}.`);
    if (/@/.test(s)) throw fail(400, `No email addresses - ${what} is all this needs.`);
    if (/(https?:|www\.|:\/\/)/i.test(s) || /\b[a-z0-9-]+\.(com|net|org|io|co|uk|app|me)\b/i.test(s)) throw fail(400, `No links in ${what}.`);
    if (/\d(?:[\s().-]*\d){6,}/.test(s)) throw fail(400, `No phone or card numbers - ${what} is all this needs.`);
    return s;
  }
  const cleanTitle = (v) => refuse(v, LIMITS.title, 'the game’s name');
  /** Two slips, or two names, are the same whatever their capitals. */
  const fold = (s) => tidy(s).toLowerCase();

  /* ---------------------------------------------------------------- *
   * Ids and the links
   * ---------------------------------------------------------------- */
  const isListId = (s) => typeof s === 'string' && /^[A-Za-z0-9_-]{16}$/.test(s);
  const isKey = (s) => typeof s === 'string' && /^[A-Za-z0-9_-]{22}$/.test(s);
  /** A slip's id is `h` and eight hex digits: safe as a key inside a
   *  document. */
  const isSlipId = (s) => typeof s === 'string' && /^h[0-9a-f]{8}$/.test(s);
  /** "<list id>.<key>", as the link's #fragment carries it. */
  function parseLink(s) {
    const m = /^([A-Za-z0-9_-]{16})\.([A-Za-z0-9_-]{22})$/.exec(typeof s === 'string' ? s : '');
    return m ? { id: m[1], key: m[2] } : null;
  }

  /* ---------------------------------------------------------------- *
   * The three rounds. The same slips go back in the hat for each.
   * ---------------------------------------------------------------- */
  const ROUNDS = [
    { n: 1, name: 'Say anything', rule: 'Describe it any way you like - just don’t say any word on the slip.' },
    { n: 2, name: 'One word', rule: 'One word. That is all you get.' },
    { n: 3, name: 'Act it out', rule: 'No words and no sounds. Act it out.' },
  ];
  /** 0: filling the hat. 1 to 3: that round. 4: the game is over. */
  const roundOf = (doc) => (Number.isInteger(doc && doc.round) && doc.round >= 0 && doc.round <= 4 ? doc.round : 0);
  const turnOf = (doc) => (Number.isInteger(doc && doc.turn) && doc.turn >= 0 ? doc.turn : 0);
  const perOf = (doc) => (Number.isInteger(doc && doc.per) && doc.per >= LIMITS.perMin && doc.per <= LIMITS.perMax ? doc.per : LIMITS.perDefault);
  const secsOf = (doc) => (SECS.includes(doc && doc.secs) ? doc.secs : 45);
  function teamsOf(doc) {
    const src = Array.isArray(doc && doc.teams) ? doc.teams : [];
    const out = src.map((t) => tidy(t).slice(0, LIMITS.team)).filter(Boolean).slice(0, LIMITS.teamsMax);
    return out.length >= LIMITS.teamsMin ? out : ['Team A', 'Team B'];
  }
  function cleanTeams(v) {
    if (!Array.isArray(v)) throw fail(400, 'Name the teams.');
    const out = v.map((t) => refuse(t, LIMITS.team, 'a team’s name')).filter(Boolean);
    if (out.length < LIMITS.teamsMin || out.length > LIMITS.teamsMax) throw fail(400, `${LIMITS.teamsMin} to ${LIMITS.teamsMax} teams.`);
    if (new Set(out.map(fold)).size !== out.length) throw fail(400, 'Two teams have the same name.');
    return out;
  }

  /* ---------------------------------------------------------------- *
   * A slip: {text, by, at}. What is on it, and the first name of who
   * put it in.
   * ---------------------------------------------------------------- */
  function cleanSlip(d) {
    const src = d && typeof d === 'object' ? d : {};
    const text = refuse(src.text, LIMITS.text, 'a slip');
    if (!text) throw fail(400, 'Write something on the slip.');
    const by = refuse(src.by, LIMITS.who, 'your first name');
    if (!by) throw fail(400, 'Whose slip is it? A first name.');
    return { text, by };
  }
  function slipsOf(doc) {
    const src = doc && doc.slips && typeof doc.slips === 'object' && !Array.isArray(doc.slips) ? doc.slips : {};
    const out = [];
    for (const id of Object.keys(src)) {
      if (!isSlipId(id)) continue;
      const d = src[id];
      if (!d || typeof d !== 'object') continue;
      const text = tidy(d.text).slice(0, LIMITS.text), by = tidy(d.by).slice(0, LIMITS.who);
      if (!text || !by) continue;
      out.push({ id, text, by, at: Number(d.at) || 0 });
    }
    out.sort((a, b) => (a.at - b.at) || (a.id < b.id ? -1 : 1));
    return out.slice(0, LIMITS.slips);
  }
  /** Who guessed which slip, round by round: {r1: {<slip id>: team}, ...}.
   *  Only real slips and real teams are counted. */
  function gotOf(doc) {
    const src = doc && doc.got && typeof doc.got === 'object' ? doc.got : {};
    const ids = new Set(slipsOf(doc).map((s) => s.id));
    const n = teamsOf(doc).length;
    const out = {};
    for (const r of [1, 2, 3]) {
      const g = src[`r${r}`] && typeof src[`r${r}`] === 'object' ? src[`r${r}`] : {};
      out[`r${r}`] = {};
      for (const id of Object.keys(g)) if (ids.has(id) && Number.isInteger(g[id]) && g[id] >= 0 && g[id] < n) out[`r${r}`][id] = g[id];
    }
    return out;
  }

  /** What a new game on a link may take from the page: its name, its
   *  settings and the slips already in the hat. A game always goes on a
   *  link before it starts, so no round, turn or score is read. */
  function cleanList(b, now) {
    const src = b && typeof b === 'object' ? b : {};
    const title = cleanTitle(src.title) || 'The hat';
    const per = src.per === undefined ? LIMITS.perDefault : src.per;
    if (typeof per !== 'number' || !Number.isInteger(per) || per < LIMITS.perMin || per > LIMITS.perMax) throw fail(400, `Slips each: ${LIMITS.perMin} to ${LIMITS.perMax}.`);
    const secs = src.secs === undefined ? 45 : src.secs;
    if (!SECS.includes(secs)) throw fail(400, 'Seconds a turn: 30, 45, 60 or 90.');
    const teams = src.teams === undefined ? ['Team A', 'Team B'] : cleanTeams(src.teams);
    const given = src.slips && typeof src.slips === 'object' && !Array.isArray(src.slips) ? src.slips : {};
    const ids = Object.keys(given);
    if (ids.length > LIMITS.slips) throw fail(400, `A hat holds ${LIMITS.slips} slips.`);
    const slips = {};
    const seen = new Set();
    ids.forEach((id, i) => {
      if (!isSlipId(id)) throw fail(400, 'That hat could not be read.');
      const s = cleanSlip(given[id]);
      if (seen.has(fold(s.text))) throw fail(400, 'That hat could not be read.');
      seen.add(fold(s.text));
      slips[id] = { ...s, at: Number(given[id] && given[id].at) || now + i };
    });
    return { title, per, secs, teams, round: 0, turn: 0, slips };
  }

  /** One door for every change. Answers {set, del}: dotted keys to write
   *  and to remove. The same thing twice writes nothing. */
  function act(doc, action, ctx) {
    const a = action && typeof action === 'object' ? action : {};
    const now = Number(ctx && ctx.now) || 0;
    const none = { set: {}, del: [] };
    const slips = slipsOf(doc), round = roundOf(doc), turn = turnOf(doc), teams = teamsOf(doc);
    if (a.t === 'slip') {
      // A slip goes in the hat: only before the game starts, only so many
      // from one name, and never the same thing twice. The page chooses
      // the id, so the same tap sent twice adds once.
      if (!isSlipId(a.id)) throw fail(400, 'That slip could not go in.');
      if (slips.some((s) => s.id === a.id)) return none;
      if (round !== 0) throw fail(400, 'The game has started - the hat is closed.');
      const s = cleanSlip(a.slip);
      if (slips.length >= LIMITS.slips) throw fail(400, `The hat is full: ${LIMITS.slips} slips.`);
      if (slips.filter((x) => fold(x.by) === fold(s.by)).length >= perOf(doc)) throw fail(400, `That is your ${perOf(doc)}. The hat has enough from you.`);
      if (slips.some((x) => fold(x.text) === fold(s.text))) throw fail(400, 'Someone already put that in. Try another.');
      return { set: { [`slips.${a.id}`]: { ...s, at: now } }, del: [] };
    }
    if (a.t === 'unslips') {
      // Everything one person put in comes out again (they start over),
      // without anyone reading it. Only before the game starts.
      if (round !== 0) throw fail(400, 'The game has started - the hat is closed.');
      const by = fold(refuse(a.by, LIMITS.who, 'a first name'));
      return { set: {}, del: slips.filter((s) => fold(s.by) === by).map((s) => `slips.${s.id}`) };
    }
    if (a.t === 'setup') {
      // Settings: only before the game starts, so a turn's length and the
      // teams cannot move under a game.
      const set = {};
      if (a.title !== undefined) { const t = cleanTitle(a.title) || 'The hat'; if (t !== doc.title) set.title = t; }
      if (a.per !== undefined || a.secs !== undefined || a.teams !== undefined) {
        if (round !== 0) throw fail(400, 'The game has started. Finish it, or start a new one.');
        if (a.per !== undefined) {
          if (typeof a.per !== 'number' || !Number.isInteger(a.per) || a.per < LIMITS.perMin || a.per > LIMITS.perMax) throw fail(400, `Slips each: ${LIMITS.perMin} to ${LIMITS.perMax}.`);
          if (a.per !== perOf(doc) || !own(doc, 'per')) set.per = a.per;
        }
        if (a.secs !== undefined) {
          if (!SECS.includes(a.secs)) throw fail(400, 'Seconds a turn: 30, 45, 60 or 90.');
          if (a.secs !== secsOf(doc) || !own(doc, 'secs')) set.secs = a.secs;
        }
        if (a.teams !== undefined) {
          const t = cleanTeams(a.teams);
          if (JSON.stringify(t) !== JSON.stringify(Array.isArray(doc.teams) ? doc.teams : null)) set.teams = t;
        }
      }
      return { set, del: [] };
    }
    if (a.t === 'start') {
      if (round !== 0) return none;
      if (slips.length < LIMITS.minSlips) throw fail(400, `The hat needs at least ${LIMITS.minSlips} slips.`);
      return { set: { round: 1, turn: 0, got: { r1: {}, r2: {}, r3: {} } }, del: [] };
    }
    if (a.t === 'got') {
      // The team whose turn it is guessed a slip. Which round and whose
      // turn are the game's, never the page's: a tap that arrives for a
      // round that is over, or a slip already guessed, writes nothing.
      if (round < 1 || round > 3 || a.round !== round) return none;
      if (!isSlipId(a.id) || !slips.some((s) => s.id === a.id)) throw fail(404, 'That slip is not in the hat.');
      const got = gotOf(doc)[`r${round}`];
      if (own(got, a.id)) return none;
      const set = { [`got.r${round}.${a.id}`]: turn % teams.length };
      // The last slip of a round: the round is over, and so is the turn.
      if (Object.keys(got).length + 1 >= slips.length) { set.round = round + 1; set.turn = turn + 1; }
      return { set, del: [] };
    }
    if (a.t === 'next') {
      // Time is up: the next team. `turn` is the turn that ended, so the
      // same tap sent twice moves on once.
      if (round < 1 || round > 3 || a.turn !== turn) return none;
      return { set: { turn: turn + 1 }, del: [] };
    }
    if (a.t === 'again') {
      // The same hat, a new game: scores go, the slips stay.
      if (round === 0) return none;
      return { set: { round: 1, turn: 0, got: { r1: {}, r2: {}, r3: {} } }, del: [] };
    }
    if (a.t === 'empty') {
      // Tip the hat out: every slip and the game go; the settings stay.
      if (!slips.length && round === 0) return none;
      return { set: { round: 0, turn: 0, got: { r1: {}, r2: {}, r3: {} } }, del: slips.map((s) => `slips.${s.id}`) };
    }
    throw fail(400, 'That is not something this game can do.');
  }

  const changed = (c) => Boolean(c && (Object.keys(c.set || {}).length || (c.del || []).length));
  /** The document with a change written into it (a copy). */
  function patch(doc, c) {
    const next = JSON.parse(JSON.stringify(doc));
    for (const [key, v] of Object.entries((c && c.set) || {})) {
      const parts = key.split('.');
      let at = next;
      for (const p of parts.slice(0, -1)) { if (!at[p] || typeof at[p] !== 'object') at[p] = {}; at = at[p]; }
      at[parts[parts.length - 1]] = JSON.parse(JSON.stringify(v));
    }
    for (const key of (c && c.del) || []) {
      const parts = key.split('.');
      let at = next;
      let ok = true;
      for (const p of parts.slice(0, -1)) { if (!at[p] || typeof at[p] !== 'object') { ok = false; break; } at = at[p]; }
      if (ok) delete at[parts[parts.length - 1]];
    }
    return next;
  }

  const head = (doc) => ({
    id: isListId(doc.id) ? doc.id : '',
    title: tidy(doc.title).slice(0, LIMITS.title) || 'The hat',
    per: perOf(doc), secs: secsOf(doc), teams: teamsOf(doc),
    round: roundOf(doc), turn: turnOf(doc),
    t: String(Number(doc.v) || 0),
  });
  /** What the HOST's page is sent: the whole game, never a link key.
   *  `t` is the version, for `?since=`. */
  function view(doc) {
    const slips = {};
    for (const s of slipsOf(doc)) { const { id, ...rest } = s; slips[id] = rest; }
    return { ...head(doc), slips, got: gotOf(doc) };
  }
  /** What a GUEST's page is sent: how full the hat is and who has put how
   *  many in - never what is on a slip, and no slip ids. Nobody learns
   *  what is in the hat by opening the link. */
  function hat(doc) {
    const by = new Map();
    for (const s of slipsOf(doc)) { const k = fold(s.by); if (!by.has(k)) by.set(k, { name: s.by, n: 0 }); by.get(k).n += 1; }
    const p = plan(doc);
    return { ...head(doc), hat: true, count: slipsOf(doc).length, by: [...by.values()], scores: p.scores, left: p.left.length };
  }
  /** Past its keep-by day: 14 days after the last change. */
  function expired(doc, now) {
    const t = Date.parse(doc && doc.updatedAt);
    return !Number.isFinite(t) || now - t > LIMITS.keepDays * DAY;
  }

  /* ---------------------------------------------------------------- *
   * Where the game stands. Nothing here is stored.
   * ---------------------------------------------------------------- */
  function plan(v) {
    const slips = slipsOf(v), teams = teamsOf(v), round = roundOf(v), turn = turnOf(v), got = gotOf(v);
    const by = new Map();
    for (const s of slips) { const k = fold(s.by); if (!by.has(k)) by.set(k, { name: s.by, n: 0 }); by.get(k).n += 1; }
    const per = perOf(v);
    const rounds = [1, 2, 3].map((r) => teams.map((_, i) => Object.values(got[`r${r}`]).filter((x) => x === i).length));
    const scores = teams.map((name, i) => ({ name, score: rounds[0][i] + rounds[1][i] + rounds[2][i], rounds: rounds.map((r) => r[i]) }));
    const now = round >= 1 && round <= 3 ? got[`r${round}`] : {};
    const left = round >= 1 && round <= 3 ? slips.filter((s) => !own(now, s.id)) : [];
    const top = Math.max(0, ...scores.map((s) => s.score));
    const done = round === 4;
    return {
      slips, teams, round, turn, per, secs: secsOf(v),
      count: slips.length, people: [...by.values()].map((p) => ({ ...p, full: p.n >= per })),
      canStart: round === 0 && slips.length >= LIMITS.minSlips, need: Math.max(0, LIMITS.minSlips - slips.length),
      rule: round >= 1 && round <= 3 ? ROUNDS[round - 1] : null,
      up: round >= 1 && round <= 3 ? { i: turn % teams.length, name: teams[turn % teams.length] } : null,
      left, scores, done,
      winners: done && top > 0 ? scores.filter((s) => s.score === top).map((s) => s.name) : [],
      full: slips.length >= LIMITS.slips,
    };
  }

  return {
    LIMITS, SECS, ROUNDS, DAY,
    fail, own, tidy, refuse, cleanTitle, cleanTeams, fold,
    isListId, isKey, isSlipId, parseLink,
    roundOf, turnOf, perOf, secsOf, teamsOf, cleanSlip, slipsOf, gotOf, cleanList, act, changed, patch, view, hat, expired, plan,
  };
}));
