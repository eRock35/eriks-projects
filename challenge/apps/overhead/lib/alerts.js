// Which alerts are due, for whom - and sending each exactly once.
//
// A phone gets an alert when:
//   - pass: the ISS or Tiangong makes a VISIBLE pass (dark sky, the station
//     in sunlight, above 10 degrees) starting in `lead` minutes, and - with
//     the phone's choices - it climbs to 30 degrees or more or is "good",
//     the forecast hour has 60% cloud or less (unknown counts as clear),
//     and it is not between midnight and 7 AM unless early ones are on.
//     The check that sends these runs every ten minutes and can run late,
//     so a pass is due from `lead` + 10 minutes out: the alert comes at
//     least `lead` minutes ahead when the check is on time, never in a gap
//     between two checks, and its title carries the clock time;
//   - launch: a launch that is "Go" or "To Be Confirmed" lifts off within
//     the next 35 minutes AND could be seen from the phone's place (dark
//     there, and close enough to clear the horizon - sky.launchView);
//   - shower: it is the evening (7 to 11 PM) of a major meteor shower's
//     usual peak night.
// Every alert has a key; the keys sent are kept on the phone's record for
// four days, so a tick that runs twice sends nothing twice.

const { store } = require('./store');
const push = require('./push');
const plan = require('./plan');
const feeds = require('./feeds');
const sky = require('./sky');

const clock = plan.clock;
let lastTick = 0;
let cursor = 0;
const MIN_GAP = 55 * 1000;
const KEEP_SENT = 4 * 86400000;
const SLACK = 10 * 60000; // the gap between two checks
const STATIONS = [25544, 48274]; // Hubble is too faint to be worth an alert
// One tick is one request, and a request must end. Past this it stops and
// the next tick starts where this one left off.
const BUDGET_MS = 40 * 1000;
const timer = { now: () => Date.now() };

function dirWords(d) { return sky.COMPASS_WORDS[d] || d; }

function passMessage(p, tz) {
  const at = plan.timeText(new Date(p.start), tz);
  const mins = Math.max(1, Math.round(p.durationS / 60));
  const bright = p.quality === 'brilliant' ? 'Very bright. ' : p.quality === 'good' ? 'Bright. ' : '';
  const fade = p.fades ? ` It fades out in the ${dirWords(p.endDir)} as it enters Earth's shadow.` : ` It sets in the ${dirWords(p.endDir)}.`;
  return {
    title: `${p.short} overhead at ${at}`,
    body: `${bright}Look ${dirWords(p.startDir)}: it rises there and climbs to ${Math.round(p.maxEl)}° for about ${mins} min.${fade}`,
    tag: `pass-${p.sat}-${p.start.slice(0, 16)}`,
    url: './#passes',
  };
}

function launchMessage(l, tz) {
  const at = plan.timeText(new Date(l.net), tz);
  const v = l.view;
  const what = l.rocket || 'A rocket';
  return {
    title: `${what} launches at ${at}`,
    body: `${l.mission || l.name} from ${l.place || l.pad || 'the launch site'}. If skies are clear, look low in the ${v.dirWords} a few minutes after liftoff${v.twilight ? ' - in twilight the plume can glow high in sunlight' : ''}.`,
    tag: `launch-${String(l.id).replace(/[^A-Za-z0-9-]/g, '').slice(0, 40)}`,
    url: './#launches',
  };
}

function showerMessage(s) {
  const moon = s.moonlight === 'bright' ? 'The Moon is bright, so expect only the brighter ones.' : s.moonlight === 'some' ? 'Some moonlight tonight.' : 'Dark skies, no bright Moon.';
  return {
    title: `${s.name} peak tonight`,
    body: `Up to about ${s.zhr} an hour under perfect skies. Best looking ${s.radiant}. ${moon}`,
    tag: `shower-${s.id}`,
    url: './',
  };
}

/** The alerts due for one phone right now (not yet filtered by `sent`). */
async function dueFor(sub, now) {
  const out = [];
  const pr = push.cleanPrefs(sub.prefs);
  const p = { lat: sub.lat, lon: sub.lon };
  const tz = sub.tz;
  if (pr.passes) {
    const [list, cl] = await Promise.all([plan.passesFor(p, STATIONS), feeds.clouds(p.lat, p.lon)]);
    for (const x of list) {
      if (!STATIONS.includes(x.sat)) continue;
      const start = Date.parse(x.start);
      const send = start - pr.lead * 60000 - SLACK;
      // Due from `lead` + 10 minutes out until two minutes before it rises:
      // a late tick still helps, a pass already up does not need a heads-up.
      if (now < send || now > start - 2 * 60000) continue;
      if (pr.bright && x.maxEl < 30 && x.quality === 'faint') continue;
      if (pr.clear) {
        const cc = feeds.cloudAt(cl.hours, start);
        if (cc !== null && cc > 60) continue;
      }
      const h = plan.localHour(new Date(start), tz);
      if (!pr.early && h < 7) continue;
      out.push({ key: `pass:${x.sat}:${x.start.slice(0, 16)}`, msg: passMessage(x, tz) });
    }
  }
  if (pr.launches) {
    const { list } = await feeds.launches();
    for (const l of list) {
      if (!l.net || !['Go', 'TBC'].includes(l.status)) continue;
      const t = Date.parse(l.net);
      if (now > t || t - now > 35 * 60000) continue;
      const view = sky.launchView(p, { lat: l.lat, lon: l.lon }, l.net);
      if (!view || !view.visible) continue;
      out.push({ key: `launch:${l.id}:${l.net.slice(0, 16)}`, msg: launchMessage({ ...l, view }, tz) });
    }
  }
  if (pr.showers) {
    const today = plan.localDate(new Date(now), tz);
    const h = plan.localHour(new Date(now), tz);
    if (h >= 19 && h <= 22) {
      for (const s of sky.nextShowers(new Date(now), 2, (d) => plan.localDate(d, tz))) {
        if (s.night === today) out.push({ key: `shower:${s.id}:${s.night}`, msg: showerMessage(s) });
      }
    }
  }
  return out;
}

/** One run over every phone. At most once a minute, whoever calls it. */
async function tick() {
  const now = clock.now();
  if (now - lastTick < MIN_GAP) return { skipped: true };
  lastTick = now;
  const subs = (await store.list('subs', { limit: 500 })).sort((a, b) => String(a.id).localeCompare(String(b.id)));
  let sent = 0;
  let gone = 0;
  let done = 0;
  const began = timer.now();
  const from = subs.length ? cursor % subs.length : 0;
  for (let k = 0; k < subs.length; k++) {
    if (timer.now() - began > BUDGET_MS) { cursor = (from + k) % subs.length; break; }
    const sub = subs[(from + k) % subs.length];
    done++;
    let due;
    try { due = await dueFor(sub, now); } catch (e) { console.error('[overhead] tick: could not work out alerts'); continue; }
    const already = sub.sent || {};
    const fresh = due.filter((d) => !already[safeKey(d.key)]);
    if (!fresh.length) continue;
    const marks = {};
    for (const d of fresh) {
      const r = await push.send(sub, d.msg);
      if (r === 'gone') { gone++; break; }
      if (r === 'sent') { sent++; marks[safeKey(d.key)] = now; }
    }
    if (Object.keys(marks).length) {
      await store.transact('subs', sub.id, (cur) => {
        if (!cur) return undefined;
        const kept = {};
        for (const [k, t] of Object.entries(cur.sent || {})) if (now - t < KEEP_SENT) kept[k] = t;
        return { ...cur, sent: { ...kept, ...marks } };
      }).catch(() => {});
    }
  }
  if (done === subs.length) cursor = 0;
  return { ok: true, phones: subs.length, checked: done, sent, gone };
}

// Firestore field names: no dots, no slashes.
function safeKey(k) { return String(k).replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 120); }

function _reset() { lastTick = 0; cursor = 0; }

module.exports = { tick, dueFor, passMessage, launchMessage, showerMessage, safeKey, timer, BUDGET_MS, SLACK, _reset };
