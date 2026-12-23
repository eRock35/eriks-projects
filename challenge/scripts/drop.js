#!/usr/bin/env node
/**
 * The daily drop's checks, as one small tool (LAB-DROP.md is the guide).
 * Runnable by the cloud session that builds a drop and by GitHub Actions.
 *
 *   npm run drop:guard -- [<date>]            does <date> (default: today, UTC) already have its daily drop?
 *                                             exit 0 = no, build one; exit 3 = yes, build nothing
 *   npm run drop:guard -- --pr <base-ref>     CI: is this branch's change to lab.js a sound drop?
 *   npm run drop:check -- <slug>              the new app's suite, every host test, og, build stats, wiring
 *   npm run drop:check-all [-- --install]     every host test and every app suite, failures retried alone
 *   npm run drop:report -- <date> [--check]   create drops/<date>.md from the template, or validate it
 *
 * The one rule the guard adds (Erik's asks): an entry with `onAsk: true` in
 * lab.js was built on Erik's ask, outside the business/everyday alternation
 * (Inside Joke, Flight, As Filed, Fluent, Included, Overhead, Eyeball). It never counts as a date's daily
 * drop and is skipped when finding the newest daily drop. Every other entry
 * is a daily drop. So a date "has its drop" when some entry without
 * `onAsk` carries that date - nothing is read from comments.
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync, execFileSync } = require('child_process');

const LAB_DIR = path.join(__dirname, '..');
const REPO_DIR = path.join(LAB_DIR, '..');
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const SITE = 'https://challenge.strongtechnicalconsulting.com';

/* ---------- small helpers ---------- */

const isDay = (s) => {
  if (typeof s !== 'string' || !DAY.test(s)) return false;
  const t = Date.parse(s + 'T00:00:00Z');
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === s;
};
const todayUtc = (now = new Date()) => now.toISOString().slice(0, 10);
const addDays = (day, n) => new Date(Date.parse(day + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);
const isDaily = (a) => a && a.onAsk !== true;

function loadLab(file = path.join(LAB_DIR, 'lab.js')) {
  delete require.cache[require.resolve(file)];
  return require(file).APPS;
}

/** The holiday table in CLAUDE.md: rows like `| 2026-12-25 | Christmas | ... |`
 *  or `| 2026-12-31 / 2027-01-01 | New Year's Eve / Day | ... |`. */
function parseHolidays(md) {
  const out = {};
  for (const line of String(md).split('\n')) {
    const m = /^\|\s*(\d{4}-\d{2}-\d{2})(?:\s*\/\s*(\d{4}-\d{2}-\d{2}))?\s*\|\s*([^|]+?)\s*\|/.exec(line);
    if (!m) continue;
    out[m[1]] = m[3];
    if (m[2]) out[m[2]] = m[3];
  }
  return out;
}

/** Best effort: the kind a drop's own lab.js comment gives it ("The
 *  2026-12-11 drop: a business one"). Kind is not a field; null when the
 *  comment does not say. */
function kindOf(source, slug) {
  const at = String(source).indexOf(`slug: '${slug}'`);
  if (at < 0) return null;
  const open = String(source).lastIndexOf('{', at);
  const comment = String(source).slice(open, at);
  const m = /\b(business|everyday)\s+(one|drop)\b/i.exec(comment) || /\ban?\s+(business|everyday)\b/i.exec(comment);
  return m ? m[1].toLowerCase() : null;
}

/* ---------- guard ---------- */

/**
 * Does `date` already have its daily drop?
 * -> { exists, date, todays: [...daily entries], onAsk: [...on-ask entries that day],
 *      newestDaily: {slug, name, dropped, drop, kind}, kindToday, holiday }
 */
function guard(apps, date, { source = '', holidays = {} } = {}) {
  if (!isDay(date)) throw new Error(`not a date: ${date}`);
  const withNo = apps.map((a, i) => ({ ...a, drop: i + 1 }));
  const todays = withNo.filter((a) => a.dropped === date && isDaily(a));
  const onAsk = withNo.filter((a) => a.dropped === date && !isDaily(a));
  // The newest daily drop BEFORE this date decides today's kind. (On a day
  // whose drop exists, that drop is the newest.)
  const before = withNo.filter((a) => isDaily(a) && a.dropped < date);
  const last = before[before.length - 1] || null;
  const newestDaily = last ? { slug: last.slug, name: last.name, dropped: last.dropped, drop: last.drop, kind: kindOf(source, last.slug) } : null;
  const holiday = holidays[date] || null;
  let kindToday = null;
  if (newestDaily && newestDaily.kind) kindToday = newestDaily.kind === 'business' ? 'everyday' : 'business';
  return { exists: todays.length > 0, date, todays, onAsk, newestDaily, kindToday, holiday };
}

function guardMessage(g) {
  const lines = [];
  if (g.exists) {
    lines.push(`Today's drop for ${g.date} already exists: ${g.todays.map((a) => `${a.name} (#${a.drop})`).join(', ')}. Build nothing.`);
  } else {
    lines.push(`No daily drop for ${g.date} yet: build one.`);
    if (g.holiday) lines.push(`Holiday: ${g.holiday} - the drop is themed for it (it still counts as business or everyday).`);
    if (g.newestDaily) {
      lines.push(`Newest daily drop: ${g.newestDaily.name} (#${g.newestDaily.drop}, ${g.newestDaily.dropped}, ${g.newestDaily.kind || 'kind not stated in its lab.js comment'}).`);
      lines.push(g.kindToday ? `Today's kind: ${g.kindToday} (the opposite).` : "Today's kind: the opposite of that drop's kind - read its lab.js comment.");
    }
  }
  if (g.onAsk.length) lines.push(`Built on Erik's ask and dated ${g.date} (does not count as the daily drop): ${g.onAsk.map((a) => a.name).join(', ')}.`);
  return lines.join('\n');
}

/* ---------- PR guard: is a change to lab.js a sound drop? ---------- */

const REQUIRED = ['slug', 'name', 'emoji', 'color', 'color2', 'dropped', 'tagline', 'blurb', 'features', 'audience', 'status'];
const HEX = /^#[0-9a-f]{6}$/i;

/**
 * Compares lab.js before (base) and after (head). Problems are strings; an
 * empty list passes. The rules:
 *  - nothing that existed is removed or reordered (the drop number is the
 *    place in lab.js: moving an entry renumbers every drop after it);
 *  - new entries come after every existing one, each complete, `status:
 *    'testing'`, a real date no later than tomorrow (UTC), `onAsk` absent or
 *    `true`, its folder in apps/;
 *  - at most one DAILY drop per date: a new daily entry may not share its
 *    date with any other daily entry. On-ask entries are exempt.
 */
function prGuard(base, head, { today = todayUtc(), appExists = () => true } = {}) {
  const problems = [];
  const baseSlugs = base.map((a) => a.slug);
  const headSlugs = head.map((a) => a.slug);
  const seen = new Set();
  for (const s of headSlugs) { if (seen.has(s)) problems.push(`slug '${s}' appears twice`); seen.add(s); }
  for (const s of baseSlugs) if (!headSlugs.includes(s)) problems.push(`'${s}' was removed from lab.js (retire it with status instead)`);
  const kept = headSlugs.filter((s) => baseSlugs.includes(s));
  const want = baseSlugs.filter((s) => headSlugs.includes(s));
  if (kept.join(',') !== want.join(',')) problems.push('existing entries were reordered: drop numbers are places in lab.js and must not move');
  const firstNew = head.findIndex((a) => !baseSlugs.includes(a.slug));
  if (firstNew >= 0 && head.slice(firstNew).some((a) => baseSlugs.includes(a.slug))) problems.push('new entries must come after every existing entry');
  const fresh = head.filter((a) => !baseSlugs.includes(a.slug));
  for (const a of fresh) {
    const who = `'${a.slug}'`;
    for (const k of REQUIRED) if (a[k] === undefined || a[k] === null || a[k] === '') problems.push(`${who} has no ${k}`);
    if (a.slug && !/^[a-z][a-z0-9]{1,30}$/.test(a.slug)) problems.push(`${who}: a slug is lower-case letters and digits`);
    if (['og', 'pulse', 'api', 'drops'].includes(a.slug)) problems.push(`${who}: that name is taken by the host`);
    if (a.color && !HEX.test(a.color)) problems.push(`${who}: color is not #rrggbb`);
    if (a.color2 && !HEX.test(a.color2)) problems.push(`${who}: color2 is not #rrggbb`);
    if (!Array.isArray(a.features) || a.features.length !== 4) problems.push(`${who}: four features`);
    if (a.status !== undefined && a.status !== 'testing') problems.push(`${who}: a new drop has status 'testing'`);
    if (a.onAsk !== undefined && a.onAsk !== true) problems.push(`${who}: onAsk is true or absent`);
    if (a.dropped !== undefined && !isDay(a.dropped)) problems.push(`${who}: dropped is not a YYYY-MM-DD date`);
    else if (a.dropped > addDays(today, 1)) problems.push(`${who}: dropped ${a.dropped} is in the future`);
    if (a.slug && !appExists(a.slug)) problems.push(`${who}: apps/${a.slug}/ does not exist`);
    if (isDaily(a) && a.dropped) {
      const twin = head.filter((b) => b !== a && isDaily(b) && b.dropped === a.dropped);
      if (twin.length) problems.push(`${who}: ${a.dropped} already has its daily drop (${twin.map((b) => b.slug).join(', ')}); a second app that day must be marked onAsk: true, or carry another date`);
    }
  }
  return { problems, fresh: fresh.map((a) => a.slug) };
}

/* ---------- running suites ---------- */

/** The host test files, read from package.json's test script, so a new one
 *  is picked up without editing this file. */
function hostTests(pkg) {
  const script = (pkg.scripts && pkg.scripts.test) || '';
  return [...script.matchAll(/node (test\/[\w.-]+\.js)/g)].map((m) => m[1]);
}

/** Did a failure look like a speed test losing a race on a busy machine?
 *  Used only to label a retry in the summary. */
function looksTiming(output) {
  return /timed? ?out|timeout|ETIMEDOUT|took \d+(\.\d+)? ?ms|too slow|exceeded|deadline|faster than|under \d+ ?ms|\b\d+ms\b.*(<|>|budget)|perf(ormance)?\b/i.test(String(output));
}
// Boxed's suite reads its own node_modules/@anthropic-ai/sdk/package.json, so
// a missing own install shows as ENOENT under node_modules, not a require error.
const looksMissingModule = (output) => /Cannot find module|MODULE_NOT_FOUND|ENOENT[^\n]*node_modules/.test(String(output));

function run(cmd, args, cwd, { timeoutMs = 15 * 60 * 1000, echo = false } = {}) {
  const t0 = Date.now();
  const r = spawnSync(cmd, args, { cwd, encoding: 'utf8', timeout: timeoutMs, maxBuffer: 64 * 1024 * 1024, env: process.env });
  const output = (r.stdout || '') + (r.stderr || '') + (r.error ? `\n${r.error.message}` : '');
  if (echo) process.stdout.write(output);
  return { ok: r.status === 0, status: r.status, output, ms: Date.now() - t0 };
}

const tail = (s, n = 25) => String(s).trimEnd().split('\n').slice(-n).join('\n');
const appDirs = () => fs.readdirSync(path.join(LAB_DIR, 'apps')).filter((d) => fs.existsSync(path.join(LAB_DIR, 'apps', d, 'package.json'))).sort();

function ensureHostDeps() {
  if (fs.existsSync(path.join(LAB_DIR, 'node_modules'))) return;
  console.log('installing the lab host dependencies (npm ci)...');
  const r = run('npm', ['ci', '--no-audit', '--no-fund'], LAB_DIR);
  if (!r.ok) { console.error(tail(r.output)); throw new Error('npm ci failed in challenge/'); }
}

/** One app's suite. Apps resolve the shared packages from the host's
 *  node_modules; an app that still cannot find a module (Boxed, once) gets
 *  its own `npm ci` and one more try. */
function appSuite(slug, opts = {}) {
  const dir = path.join(LAB_DIR, 'apps', slug);
  let r = run('npm', ['test'], dir, opts);
  if (!r.ok && looksMissingModule(r.output) && fs.existsSync(path.join(dir, 'package-lock.json'))) {
    const i = run('npm', ['ci', '--no-audit', '--no-fund'], dir);
    if (i.ok) { r = run('npm', ['test'], dir, opts); r.installed = true; }
  }
  return r;
}

/* ---------- reports ---------- */

const TEMPLATE_FILE = path.join(LAB_DIR, 'drops', 'TEMPLATE.md');
const MAX_WORDS = 250;

function renderReport(template, fields) {
  return String(template).replace(/\{\{(DATE|NAME|SLUG|N)\}\}/g, (m, k) => (fields[k] != null ? String(fields[k]) : m));
}

/** Problems with a report (an empty list passes). */
function validateReport(text, date) {
  const p = [];
  const t = String(text);
  if (!new RegExp(`^# Lab drop ${date}\\b`).test(t)) p.push(`the first line is "# Lab drop ${date}: <Name> (drop #N, <kind>)" or "# Lab drop ${date}" for a day with nothing built`);
  const live = /^\*\*Live:\*\* https:\/\/challenge\.strongtechnicalconsulting\.com\/[a-z0-9]+\/\s*$/m.test(t);
  const notShipped = /^\*\*Not shipped:\*\* \S/m.test(t);
  const nothing = /^\*\*Not built:\*\* \S/m.test(t);
  if (!live && !notShipped && !nothing) p.push('a "**Live:** <link>", "**Not shipped:** <why>" or "**Not built:** <why>" line');
  if (live || notShipped) {
    if (!/^\*\*Tests\*\*\s*$/m.test(t)) p.push('a "**Tests**" section');
    if (!/^- .*\d+\/\d+/m.test(t)) p.push('test results with numbers (n/m)');
  }
  if (live && !/^\*\*Rollback:\*\* \S/m.test(t)) p.push('a "**Rollback:**" line (the previous revision, from the deploy run)');
  if (!/^\*\*For Erik\*\*\s*$/m.test(t)) p.push('a "**For Erik**" section ("- Nothing." when there is nothing)');
  if (/\{\{[^}]*\}\}/.test(t)) p.push('template placeholders {{...}} are still in it');
  const words = t.replace(/[#*`_>-]/g, ' ').split(/\s+/).filter(Boolean).length;
  if (words > MAX_WORDS) p.push(`${words} words; keep it to ${MAX_WORDS}`);
  if (/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/.test(t)) p.push('an email address (this repo is public)');
  if (/(?:\+?1[ .-]?)?\(?\b\d{3}\)?[ .-]\d{3}[ .-]\d{4}\b/.test(t)) p.push('something that looks like a phone number');
  if (/claude\.ai\/code\/session|Claude-Session:/i.test(t)) p.push('a Claude session link (never pushed to GitHub)');
  if (/(^|[\s`(])(\/home\/|\/Users\/|~\/)/m.test(t)) p.push('a path on somebody\'s machine');
  return p;
}

/* ---------- CLI ---------- */

function usage(code = 2) {
  console.error(fs.readFileSync(__filename, 'utf8').split('\n').slice(1, 11).map((l) => l.replace(/^ \* ?/, '')).join('\n'));
  process.exit(code);
}

function cmdGuard(args) {
  const source = fs.readFileSync(path.join(LAB_DIR, 'lab.js'), 'utf8');
  const holidays = parseHolidays(fs.readFileSync(path.join(LAB_DIR, 'CLAUDE.md'), 'utf8'));
  const pr = args.indexOf('--pr');
  if (pr >= 0) {
    const ref = args[pr + 1];
    if (!ref) usage();
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'drop-guard-'));
    const baseFile = path.join(tmp, 'lab.js');
    fs.writeFileSync(baseFile, execFileSync('git', ['show', `${ref}:challenge/lab.js`], { cwd: REPO_DIR, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 }));
    const { problems, fresh } = prGuard(loadLab(baseFile), loadLab(), { appExists: (s) => fs.existsSync(path.join(LAB_DIR, 'apps', s, 'package.json')) });
    if (problems.length) {
      console.error(`drop-guard: lab.js on this branch is not a sound drop:\n${problems.map((x) => '  - ' + x).join('\n')}`);
      process.exit(1);
    }
    console.log(`drop-guard: lab.js is sound (${fresh.length ? 'new: ' + fresh.join(', ') : 'no new entries'}).`);
    return;
  }
  const date = args.find((a) => !a.startsWith('--')) || todayUtc();
  const g = guard(loadLab(), date, { source, holidays });
  if (args.includes('--json')) console.log(JSON.stringify({ exists: g.exists, date: g.date, todays: g.todays.map((a) => a.slug), onAsk: g.onAsk.map((a) => a.slug), newestDaily: g.newestDaily, kindToday: g.kindToday, holiday: g.holiday }, null, 2));
  else console.log(guardMessage(g));
  process.exit(g.exists ? 3 : 0);
}

function cmdCheck(args) {
  const slug = args[0];
  if (!slug) usage();
  const results = [];
  const step = (name, fn) => {
    process.stdout.write(`-- ${name} ... `);
    let r;
    try { r = fn(); } catch (err) { r = { ok: false, output: err.message }; }
    console.log(r.ok ? 'ok' : 'FAILED');
    if (!r.ok && r.output) console.log(tail(r.output).replace(/^/gm, '   '));
    results.push({ name, ok: r.ok });
  };
  const pkg = JSON.parse(fs.readFileSync(path.join(LAB_DIR, 'package.json'), 'utf8'));
  ensureHostDeps();
  step(`lab.js has '${slug}' with status 'testing'`, () => {
    const a = loadLab().find((x) => x.slug === slug);
    return { ok: Boolean(a && a.status === 'testing'), output: a ? `status is ${a.status}` : `no entry '${slug}' in lab.js` };
  });
  step(`apps/${slug}/ loads the verify banner`, () => {
    const f = path.join(LAB_DIR, 'apps', slug, 'public', 'index.html');
    const html = fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : '';
    return { ok: /<script src="verify-banner\.js" data-mount="api\/auth" defer><\/script>/.test(html), output: `${path.relative(REPO_DIR, f)} needs <script src="verify-banner.js" data-mount="api/auth" defer></script>` };
  });
  step(`${slug}'s own suite`, () => appSuite(slug));
  for (const t of hostTests(pkg)) step(`host: ${t}`, () => run(process.execPath, [t], LAB_DIR));
  step('link previews are current (npm run og -- --check)', () => run(process.execPath, ['scripts/og.js', '--check'], LAB_DIR));
  step(`build-stats.json has a row for '${slug}'`, () => {
    const s = JSON.parse(fs.readFileSync(path.join(LAB_DIR, 'build-stats.json'), 'utf8'));
    return { ok: Boolean(s.apps && s.apps[slug]), output: `run: python3 scripts/token-ledger.py --stats ${slug} <transcript.jsonl> --note "..." (from the repo root)` };
  });
  step(`TOKENS.md mentions '${slug}'`, () => {
    const a = loadLab().find((x) => x.slug === slug);
    const md = fs.readFileSync(path.join(LAB_DIR, 'TOKENS.md'), 'utf8');
    return { ok: Boolean(a) && md.toLowerCase().includes(a.name.toLowerCase()), output: 'add its row to TOKENS.md' };
  });
  const sync = path.join(REPO_DIR, 'scripts', 'sync-shared.js');
  if (fs.existsSync(sync)) step('shared files have not drifted (sync-shared --check)', () => run(process.execPath, [sync, '--check'], REPO_DIR));
  if (path.basename(REPO_DIR) !== 'eriks-projects') console.log(`   note: sync-shared only checks copies under a folder named eriks-projects; this checkout is '${path.basename(REPO_DIR)}', so that check proved nothing here (CI runs it properly).`);
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed${failed.length ? '. FAILED: ' + failed.map((r) => r.name).join('; ') : ''}`);
  process.exit(failed.length ? 1 : 0);
}

function cmdCheckAll(args) {
  const pkg = JSON.parse(fs.readFileSync(path.join(LAB_DIR, 'package.json'), 'utf8'));
  ensureHostDeps();
  if (args.includes('--install')) {
    for (const d of appDirs()) {
      if (fs.existsSync(path.join(LAB_DIR, 'apps', d, 'node_modules')) || !fs.existsSync(path.join(LAB_DIR, 'apps', d, 'package-lock.json'))) continue;
      run('npm', ['ci', '--no-audit', '--no-fund'], path.join(LAB_DIR, 'apps', d));
    }
  }
  const suites = [
    ...hostTests(pkg).map((t) => ({ name: `host ${t}`, go: () => run(process.execPath, [t], LAB_DIR) })),
    ...appDirs().map((d) => ({ name: d, go: () => appSuite(d) })),
  ];
  const first = [];
  for (const s of suites) {
    const r = s.go();
    console.log(`${r.ok ? 'ok    ' : 'FAILED'} ${s.name} (${Math.round(r.ms / 1000)} s)${r.installed ? ' [after its own npm ci]' : ''}`);
    first.push({ ...s, r });
  }
  // Retry each failure once, alone, after everything else has finished: a
  // speed test that lost a race on a busy machine passes on its own.
  const retried = [];
  const failed = [];
  for (const s of first.filter((x) => !x.r.ok)) {
    const again = s.go();
    if (again.ok) retried.push({ name: s.name, timing: looksTiming(s.r.output) });
    else { failed.push(s.name); console.log(`\n== ${s.name} failed twice. Last lines:\n${tail(again.output, 40)}`); }
  }
  const host = suites.filter((s) => s.name.startsWith('host ')).length;
  console.log('\n' + '='.repeat(60));
  console.log(`Host suites: ${host - failed.filter((n) => n.startsWith('host ')).length}/${host}. App suites: ${suites.length - host - failed.filter((n) => !n.startsWith('host ')).length}/${suites.length - host}.`);
  if (retried.length) console.log(`Passed when run alone: ${retried.map((x) => x.name + (x.timing ? ' (timing)' : ' (not obviously timing - look at it)')).join(', ')}.`);
  if (failed.length) { console.log(`FAILED: ${failed.join(', ')}`); process.exit(1); }
  console.log('All suites passed.');
}

function cmdReport(args) {
  const date = args.find((a) => !a.startsWith('--'));
  if (!isDay(date || '')) usage();
  const file = path.join(LAB_DIR, 'drops', `${date}.md`);
  if (args.includes('--check') || fs.existsSync(file)) {
    if (!fs.existsSync(file)) { console.error(`no report at challenge/drops/${date}.md (create it: npm run drop:report -- ${date})`); process.exit(1); }
    const p = validateReport(fs.readFileSync(file, 'utf8'), date);
    if (p.length) { console.error(`challenge/drops/${date}.md needs:\n${p.map((x) => '  - ' + x).join('\n')}`); process.exit(1); }
    console.log(`challenge/drops/${date}.md is complete.`);
    return;
  }
  const apps = loadLab();
  const i = apps.findIndex((a) => a.dropped === date && isDaily(a));
  const a = i >= 0 ? apps[i] : null;
  const text = renderReport(fs.readFileSync(TEMPLATE_FILE, 'utf8'), a ? { DATE: date, NAME: a.name, SLUG: a.slug, N: i + 1 } : { DATE: date });
  fs.writeFileSync(file, text);
  console.log(`wrote challenge/drops/${date}.md from the template${a ? ` for ${a.name}` : ''}; fill in every {{...}}, then: npm run drop:report -- ${date} --check`);
}

if (require.main === module) {
  const [cmd, ...args] = process.argv.slice(2);
  try {
    if (cmd === 'guard') cmdGuard(args);
    else if (cmd === 'check') cmdCheck(args);
    else if (cmd === 'check-all') cmdCheckAll(args);
    else if (cmd === 'report') cmdReport(args);
    else usage();
  } catch (err) {
    console.error(`drop: ${err.message}`);
    process.exit(1);
  }
}

module.exports = { isDay, addDays, parseHolidays, kindOf, guard, guardMessage, prGuard, hostTests, looksTiming, looksMissingModule, renderReport, validateReport, SITE, MAX_WORDS };
