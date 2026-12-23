// The daily drop's checks (scripts/drop.js): the guard and its on-ask rule,
// the PR guard, the report template and validator, and the suite helpers.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const D = require('../scripts/drop');
const LAB = require('../lab');

let n = 0;
const ok = (name) => { n++; console.log('  ok  ' + name); };
const LAB_DIR = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(LAB_DIR, f), 'utf8');

const app = (slug, dropped, extra = {}) => ({
  slug, name: slug[0].toUpperCase() + slug.slice(1), emoji: '\u{1F600}', color: '#112233', color2: '#445566', dropped,
  tagline: 't', blurb: 'b', features: ['a', 'b', 'c', 'd'], audience: 'x', status: 'testing', ...extra,
});

// --- the guard ---
{
  const apps = [app('one', '2026-12-10'), app('two', '2026-12-11'), app('ask', '2026-12-12', { onAsk: true })];
  const src = "{\n // The 2026-12-10 drop: a business one.\n slug: 'one',\n}, {\n // The 2026-12-11 drop: an everyday one (One was business).\n slug: 'two',\n}, {\n slug: 'ask',\n}";
  let g = D.guard(apps, '2026-12-11', { source: src });
  assert.strictEqual(g.exists, true);
  assert.deepStrictEqual(g.todays.map((a) => a.slug), ['two']);
  ok('a date with a daily drop has its drop');
  g = D.guard(apps, '2026-12-12', { source: src });
  assert.strictEqual(g.exists, false, 'an app built on Erik\'s ask, dated today, is not the day\'s drop');
  assert.deepStrictEqual(g.onAsk.map((a) => a.slug), ['ask']);
  assert.strictEqual(g.newestDaily.slug, 'two');
  assert.strictEqual(g.newestDaily.kind, 'everyday');
  assert.strictEqual(g.kindToday, 'business');
  assert.match(D.guardMessage(g), /build one/);
  assert.match(D.guardMessage(g), /does not count/);
  ok('onAsk: true never counts as the daily drop, and is skipped for the newest daily drop');
  g = D.guard(apps.concat(app('three', '2026-12-13', { onAsk: true })), '2026-12-14', { source: src });
  assert.strictEqual(g.newestDaily.slug, 'two', 'on-ask apps do not turn the alternation');
  ok('the alternation reads the newest DAILY drop');
  g = D.guard(apps, '2026-12-25', { holidays: D.parseHolidays(read('CLAUDE.md')) });
  assert.strictEqual(g.holiday, 'Christmas');
  assert.strictEqual(g.kindToday, null, 'no kind without a comment that says it');
  assert.match(D.guardMessage(g), /read its lab.js comment/);
  assert.throws(() => D.guard(apps, '2026-02-30'));
  ok('holidays come from the table in CLAUDE.md; a bad date throws');
  const h = D.parseHolidays('| Date | Holiday | Seeds |\n|---|---|---|\n| 2026-12-31 / 2027-01-01 | New Year\'s Eve / Day | x |\n| 2027-02-14 | Valentine\'s Day | y |');
  assert.deepStrictEqual(h, { '2026-12-31': "New Year's Eve / Day", '2027-01-01': "New Year's Eve / Day", '2027-02-14': "Valentine's Day" });
  ok('a two-date holiday row covers both dates');
}

// --- the real registry ---
{
  const asks = LAB.APPS.filter((a) => a.onAsk).map((a) => a.slug);
  assert.deepStrictEqual(asks, ['insidejoke', 'flight', 'asfiled', 'fluent', 'included', 'overhead', 'eyeball'], 'the apps built on Erik\'s ask, as challenge/CLAUDE.md lists them');
  assert.ok(LAB.APPS.every((a) => a.onAsk === undefined || a.onAsk === true));
  const src = read('lab.js');
  const holidays = D.parseHolidays(read('CLAUDE.md'));
  assert.strictEqual(D.guard(LAB.APPS, '2026-12-12', { source: src, holidays }).exists, true, 'Carol is 2026-12-12\'s drop');
  assert.strictEqual(D.guard(LAB.APPS, '2026-10-02', { source: src, holidays }).todays[0].slug, 'boxed');
  ok('the real lab.js: seven on-ask apps, and dates with drops have them');
  // Every holiday date in the table is a real date.
  assert.ok(Object.keys(holidays).length >= 28 && Object.keys(holidays).every(D.isDay));
  ok('the holiday table parses');
}

// --- the PR guard ---
{
  const base = [app('one', '2026-12-10'), app('two', '2026-12-11')];
  const opts = { today: '2026-12-12', appExists: () => true };
  assert.deepStrictEqual(D.prGuard(base, base.concat(app('three', '2026-12-12')), opts).problems, []);
  assert.deepStrictEqual(D.prGuard(base, base.concat(app('three', '2026-12-11', { onAsk: true })), opts).problems, [], 'an on-ask app may share a date');
  assert.deepStrictEqual(D.prGuard(base, [base[0], { ...base[1], status: 'retired' }], opts).problems, [], 'retiring is fine');
  ok('a sound drop, an on-ask twin and a retirement pass');
  const bad = (head, re, o = opts) => {
    const p = D.prGuard(base, head, o).problems;
    assert.ok(p.some((x) => re.test(x)), `expected ${re} in ${JSON.stringify(p)}`);
  };
  bad(base.concat(app('three', '2026-12-11')), /already has its daily drop/);
  bad([base[1], base[0]], /reordered/);
  bad([base[0]], /removed/);
  bad([base[0], app('three', '2026-12-12'), base[1]], /after every existing/);
  bad(base.concat(app('three', '2026-12-12', { status: 'live' })), /status 'testing'/);
  bad(base.concat(app('three', '2026-12-12', { onAsk: 'yes' })), /onAsk is true or absent/);
  bad(base.concat(app('three', '2026-12-20')), /in the future/);
  bad(base.concat(app('three', '2026-13-01')), /not a YYYY-MM-DD/);
  bad(base.concat(app('three', '2026-12-12', { features: ['a'] })), /four features/);
  bad(base.concat(app('three', '2026-12-12', { color: 'red' })), /color is not/);
  bad(base.concat(app('Three', '2026-12-12')), /lower-case/);
  bad(base.concat(app('pulse', '2026-12-12')), /taken by the host/);
  bad(base.concat(app('one', '2026-12-12')), /appears twice/);
  bad(base.concat(app('three', '2026-12-12')), /does not exist/, { ...opts, appExists: () => false });
  const { tagline, ...noTagline } = app('three', '2026-12-12');
  bad(base.concat(noTagline), /has no tagline/);
  ok('the PR guard refuses a second daily drop, reorders, removals, bad fields, future dates and missing folders');
}

// --- reports ---
{
  const tpl = read('drops/TEMPLATE.md');
  const fresh = D.renderReport(tpl, { DATE: '2026-12-14', NAME: 'Three', SLUG: 'three', N: 89 });
  assert.match(fresh, /^# Lab drop 2026-12-14: Three \(drop #89, /);
  assert.ok(D.validateReport(fresh, '2026-12-14').some((p) => /placeholders/.test(p)), 'an unfilled template fails');
  const good = [
    '# Lab drop 2026-12-14: Three (drop #89, business)', '',
    '**Live:** https://challenge.strongtechnicalconsulting.com/three/', '',
    'A thing for shops. No holiday; yesterday was everyday.', '',
    '- It does one thing.', '- And another.', '',
    '**Tests**', '- Three: 30/30.', '- Lab host suites: 8/8. Other app suites: 88/88.', '',
    '**Rollback:** previous revision `challenge-00130-8m4`.', '',
    '**For Erik**', '- Nothing.', '',
  ].join('\n');
  assert.deepStrictEqual(D.validateReport(good, '2026-12-14'), []);
  ok('the template fills; a finished report passes and an unfilled one does not');
  const bad = (text, re) => assert.ok(D.validateReport(text, '2026-12-14').some((p) => re.test(p)), `expected ${re}`);
  bad(good.replace('2026-12-14', '2026-12-13'), /first line/);
  bad(good.replace(/\*\*Rollback:\*\*.*\n/, ''), /Rollback/);
  bad(good.replace('**For Erik**', ''), /For Erik/);
  bad(good.replace('- Nothing.', '- Mail someone@example.com.'), /email/);
  bad(good.replace('- Nothing.', '- Call (555) 012-3456.'), /phone/);
  bad(good.replace('- Nothing.', '- See https://claude.ai/code/' + 'session' + '_abc.' /* built, so no link sits in the repo */), /session link/);
  bad(good.replace('- Nothing.', '- Shots in ~/lab-drops/x.'), /path on somebody/);
  bad(good.replace('- Nothing.', '- ' + 'word '.repeat(260)), /words/);
  bad(good.replace(/\*\*Live:\*\*.*\n/, ''), /Live:/);
  assert.deepStrictEqual(D.validateReport('# Lab drop 2026-12-14\n\n**Not built:** the run stopped at the usage limit.\n\n**For Erik**\n- Start it again.\n', '2026-12-14'), [], 'a day with nothing built');
  ok('reports are refused for a wrong date, missing sections, private details and length');
  // The copied VM reports carry nothing private.
  const dir = path.join(LAB_DIR, 'drops');
  for (const f of fs.readdirSync(dir).filter((x) => /^\d{4}-\d{2}-\d{2}\.md$/.test(x))) {
    const t = fs.readFileSync(path.join(dir, f), 'utf8');
    assert.ok(!/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/.test(t), `${f} has an email address`);
    assert.ok(!/claude\.ai\/code\/session|\/home\/|strongtechnicalconsulting_/.test(t), `${f} has a session link or a home path`);
  }
  ok('no committed report has an email address, a session link or a home path');
}

// --- helpers and wiring ---
{
  const pkg = JSON.parse(read('package.json'));
  const host = D.hostTests(pkg);
  assert.ok(host.includes('test/lab.js') && host.includes('test/og.js') && host.includes('test/drop.js'));
  for (const s of ['drop:guard', 'drop:check', 'drop:check-all', 'drop:report']) assert.match(pkg.scripts[s], /^node scripts\/drop\.js /);
  ok('the host tests are read from package.json and the drop scripts are wired');
  assert.ok(D.looksTiming('AssertionError: the board answers in under 200 ms (took 412ms)'));
  assert.ok(D.looksTiming('Error: timed out after 5000 ms'));
  assert.ok(!D.looksTiming("AssertionError: expected 'a' to equal 'b'"));
  assert.ok(D.looksMissingModule("Error: Cannot find module 'express'"));
  assert.ok(D.looksMissingModule("Error: ENOENT: no such file or directory, open '/x/apps/boxed/node_modules/@anthropic-ai/sdk/package.json'"));
  assert.ok(!D.looksMissingModule("Error: ENOENT: no such file or directory, open '/x/data.json'"));
  ok('timing failures and missing modules are told apart');
  // The CLI: exit 3 on a date that has its drop, 0 on one that does not, 2 on nonsense.
  const cli = (...a) => spawnSync(process.execPath, [path.join(LAB_DIR, 'scripts', 'drop.js'), ...a], { encoding: 'utf8' });
  assert.strictEqual(cli('guard', '2026-12-12').status, 3);
  const free = cli('guard', '2099-01-01', '--json');
  assert.strictEqual(free.status, 0);
  assert.strictEqual(JSON.parse(free.stdout).exists, false);
  assert.strictEqual(cli('nonsense').status, 2);
  assert.strictEqual(cli('report', 'not-a-date').status, 2);
  ok('the CLI exit codes: 3 = already dropped, 0 = build, 2 = usage');
}

console.log(`\ndrop: ${n} checks passed`);
