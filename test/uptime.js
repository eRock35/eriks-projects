// The uptime prober: two failures before it speaks, one word when it recovers,
// and silence otherwise. Silence is the common case, so it is the one that
// most needs a test - an alert that fires every 15 minutes gets muted.
const h = require('./harness.js');
h.install();
process.env.GOOGLE_CLOUD_PROJECT = 'test';
process.env.IDENTITY_DATABASE_ID = 'identity';

const uptime = require(require('path').join(__dirname, '..', 'lib', 'uptime.js'));

let pass = 0, fail = 0;
const ok = (n, c, x) => { if (c) { pass++; console.log('PASS  ' + n); } else { fail++; console.log('FAIL  ' + n + (x ? '  <- ' + x : '')); } };

// Stand in for the network: every target answers however `state` says.
let state = 'up';
global.fetch = async () => {
  if (state === 'down') throw new Error('connect ECONNREFUSED');
  if (state === 'gated') return { ok: false, status: 302 };
  return { ok: true, status: 200 };
};

(async () => {
  let r = await uptime.check();
  ok('all up: nothing to say', !uptime.compose(r), JSON.stringify(r.nowDown));
  ok('...and every target was probed', r.results.length === uptime.TARGETS.length);

  state = 'gated';
  r = await uptime.check();
  ok('a redirect to /login counts as healthy', r.results.every((x) => x.ok) && !uptime.compose(r));

  state = 'down';
  r = await uptime.check();
  ok('ONE failure is still silence (cold starts happen)', !uptime.compose(r), JSON.stringify(r.nowDown));

  r = await uptime.check();
  let mail = uptime.compose(r);
  ok('the second failure alerts', Boolean(mail) && r.nowDown.length === uptime.TARGETS.length, mail && mail.subject);
  ok('...and the subject says how many', /not answering/.test(mail.subject), mail.subject);
  ok('...and the body names the app and the reason', /Trip Planner/.test(mail.text) && /ECONNREFUSED/.test(mail.text));

  r = await uptime.check();
  ok('it does not alert again while still down', !uptime.compose(r), JSON.stringify(r.nowDown));

  state = 'up';
  r = await uptime.check();
  mail = uptime.compose(r);
  ok('recovery is reported once', Boolean(mail) && /back up/i.test(mail.subject), mail && mail.subject);

  r = await uptime.check();
  ok('...and then it goes quiet again', !uptime.compose(r));

  // The document is written with merge:true, and a merge does not delete keys
  // the new map leaves out. So a record that once failed kept the failure's
  // body forever, sitting under a green HTTP 200 - which is exactly how a
  // healthy app gets misread as broken.
  const doc = h.bag('identity').get('control/uptime');
  const rec = doc.apps[uptime.TARGETS[0].key];
  ok('a healthy record reports 200', rec.lastStatus === 200, JSON.stringify(rec.lastStatus));
  ok('...and carries no stale failure body', !rec.lastBody, JSON.stringify(rec.lastBody));
  ok('...and no stale error either', !rec.lastError, JSON.stringify(rec.lastError));

  // An app whose health URL was never configured must look wrong rather than
  // quietly drop off the board - an unwatched app that reports nothing is
  // indistinguishable from a healthy one, which is the failure mode that
  // matters here.
  ok('Santa Rosa is retired and not probed', !uptime.TARGETS.some((t) => t.key === 'santarosa'));
  const unconfigured = await uptime.probeOne({ key: 'x', label: 'X', url: '' });
  ok('an unconfigured target fails loudly', unconfigured.ok === false, JSON.stringify(unconfigured.ok));
  ok('...and says why', /no health URL configured/.test(unconfigured.error || ''), JSON.stringify(unconfigured.error));

  // 2026-12-13: the website, the Lab, HOA Desk, the iCloud connector and
  // Atlas joined the list, and state changes are now kept as a short history.
  const keys = uptime.TARGETS.map((t) => t.key);
  for (const k of ['site', 'lab', 'hoa', 'icloudmcp', 'atlas', 'spellbook']) ok(`${k} is probed`, keys.includes(k));
  const hoa = uptime.TARGETS.find((t) => t.key === 'hoa');
  ok('HOA Desk is probed at its home page, not /gate (which only exists with a passcode)', hoa && new URL(hoa.url).pathname === '/');
  ok('no target probes /healthz (Cloud Run swallows it)', uptime.TARGETS.every((t) => !/\/healthz$/.test(t.url)));
  ok('every target is https', uptime.TARGETS.every((t) => /^https:\/\//.test(t.url)));
  ok('keys are unique', new Set(keys).size === keys.length);

  const st = await uptime.status();
  const kinds = st.events.map((e) => e.kind);
  ok('history holds the outage and the recovery, newest first', kinds[0] === 'up' && kinds.includes('down'), JSON.stringify(kinds.slice(0, 3)));
  ok('...one event per app per change, not one per probe', st.events.length === uptime.TARGETS.length * 2, String(st.events.length));
  ok('...and the down event says why', st.events.filter((e) => e.kind === 'down').every((e) => /ECONNREFUSED/.test(e.reason)));
  ok('status lists every app as up now', st.apps.length === uptime.TARGETS.length && st.apps.every((a) => a.up === true));

  for (let i = 0; i < 40; i++) { state = i % 4 < 2 ? 'down' : 'up'; await uptime.check(); }
  ok('history is capped', (await uptime.status()).events.length === uptime.EVENTS_KEPT);

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
