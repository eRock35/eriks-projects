// The page's promises: what the HTML, the styles, the page's script, the
// service worker and the manifest hold to, checked as text. (How the screens
// look and behave was checked in a phone-size browser while building; no
// browser runs here.)

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const h = require('./harness');
const { test } = h;
const C = require('../public/eyeball-core');

const ROOT = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const HTML = read('public/index.html');
const CSS = read('public/app.css');
const JS = read('public/app.js');
const SW = read('public/sw.js');
const AT = String.fromCharCode(64);

function lum(hex) {
  const v = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2];
}
const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
/** A colour under a black scrim of that strength. */
const under = (hex, alpha) => `#${[1, 3, 5].map((i) => Math.round(parseInt(hex.slice(i, i + 2), 16) * (1 - alpha)).toString(16).padStart(2, '0')).join('')}`;
function tokens(block) {
  const out = {};
  for (const m of block.matchAll(/--([a-z0-9-]+):\s*(#[0-9a-f]{6})\b/g)) out[m[1]] = m[2];
  return out;
}
const DARK_AT = CSS.indexOf('@media (prefers-color-scheme: dark)');
const LIGHT = tokens(CSS.slice(CSS.indexOf(':root {'), DARK_AT));
const DARK = { ...LIGHT, ...tokens(CSS.slice(DARK_AT, CSS.indexOf('* { box-sizing'))) };

test('the page: no inline script, handler or style attribute; every file is this app’s own and relative; the verify banner is wired; four tabs, two sheets and a place for news to be read out', () => {
  assert.ok(!/<script(?![^>]*\ssrc=)[^>]*>/i.test(HTML), 'no inline script');
  assert.ok(!/\son[a-z]+\s*=/i.test(HTML), 'no handler attributes');
  assert.ok(!/\bstyle\s*=/i.test(HTML) && !/<style/i.test(HTML), 'no inline styles');
  const scripts = Array.from(HTML.matchAll(/<script\s+([^>]*)><\/script>/g)).map((m) => m[1]);
  assert.deepStrictEqual(scripts, ['src="eyeball-core.js" defer', 'src="app.js" defer', 'src="verify-banner.js" data-mount="api/auth" defer']);
  const linked = Array.from(HTML.matchAll(/\s(?:src|href)="([^"]+)"/g)).map((m) => m[1]);
  assert.ok(linked.length >= 8);
  for (const f of linked) assert.ok(/^[a-z0-9.-]+$/.test(f) || f === '#main', `${f} is this app's own file`);
  for (const f of linked.filter((x) => x !== '#main').concat(['sw.js'])) assert.ok(fs.existsSync(path.join(ROOT, 'public', f)), f);
  assert.ok(HTML.includes('<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">'));
  assert.ok(HTML.includes('<meta name="referrer" content="no-referrer">'));
  assert.ok(HTML.includes('<link rel="apple-touch-icon" href="icon-180.png">') && HTML.includes('<meta name="apple-mobile-web-app-capable" content="yes">'));
  assert.ok(/<!-- lab:og[\s\S]*<!-- \/lab:og -->/.test(HTML), 'the lab writes its link preview here');
  assert.deepStrictEqual(Array.from(HTML.matchAll(/class="tab" data-tab="([a-z]+)"/g)).map((m) => m[1]), ['today', 'practice', 'crew', 'you']);
  assert.deepStrictEqual(Array.from(HTML.matchAll(/<section class="view" id="view-([a-z]+)"/g)).map((m) => m[1]), ['today', 'practice', 'crew', 'you']);
  assert.ok(/id="sheet" role="dialog" aria-modal="true"/.test(HTML) && /id="mini" role="dialog" aria-modal="true"/.test(HTML));
  assert.ok(/id="toast" role="status" aria-live="polite"/.test(HTML));
  assert.ok(/<html lang="en">/.test(HTML) && /<main id="main"/.test(HTML) && /class="skip" href="#main"/.test(HTML));
});

test('the page’s script: what it draws carries no style or handler attribute, what people typed is escaped before it is drawn, and it talks to nobody but its own server', () => {
  assert.ok(!/\bstyle\s*=\s*["'`$\\]/.test(JS), 'no style attribute in anything drawn');
  assert.ok(!/\son[a-z]+\s*=\s*\\?["'`$]/i.test(JS), 'no handler attribute in anything drawn');
  assert.ok(!/\beval\(|new Function|document\.write|insertAdjacentHTML|outerHTML|\.style\.|setAttribute\('style'/.test(JS));
  // Names, codes and messages that came from a person or the server go through esc() on their way into the page.
  for (const raw of ['r.name', 'db.crew.name', 'db.me.name', 'crew.note', 'crew.err', 'alerts.err', 'db.crew.code', 'crewLink()', 'mine', 'text', 'title', 'x.line', 'p.prompt', 'p.hint']) {
    assert.ok(!new RegExp(`[>"]\\$\\{${raw.replace(/[.()]/g, '\\$&')}\\}`).test(JS), `${raw} is drawn unescaped`);
  }
  for (const safe of ['esc(r.name)', 'esc(db.crew.name)', 'esc(crew.note)', 'esc(crew.err)', 'esc(alerts.err)', 'esc(db.crew.code)', 'esc(crewLink())', 'esc(mine)', 'esc(p.prompt)', 'esc(x.line)']) assert.ok(JS.includes(safe), safe);
  // Toasts take text, never markup; the small sheet's title is escaped.
  assert.ok(JS.includes('el.textContent = text;') && JS.includes('<h2 id="mini-title">${esc(title)}</h2>'));
  // Every address it fetches is its own, under BASE.
  assert.ok(JS.includes("const BASE = location.pathname.replace(/[^/]*$/, '');") && JS.includes('res = await fetch(BASE + url, opts);'));
  assert.strictEqual((JS.match(/\bfetch\(/g) || []).length, 1, 'one way out');
  assert.ok(!/https?:\/\//.test(JS) && !/https?:\/\//.test(CSS), 'no outside address in the script or the styles');
  const fetched = Array.from(JS.matchAll(/api\('(?:GET|POST)', [`']([^`'?$]+)/g)).map((m) => m[1]);
  assert.deepStrictEqual(Array.from(new Set(fetched)).sort(), ['api/crew/', 'api/crew/leave', 'api/crew/score', 'api/push/key', 'api/push/played', 'api/push/status', 'api/push/subscribe', 'api/push/test', 'api/push/unsubscribe']);
  assert.ok(JS.includes("url = 'api/crew'; body = { name: cn,") && JS.includes("url = 'api/crew/join'; body = { code,"));
  // The game's rules are the shared file's, not a second copy here.
  assert.ok(JS.includes('const C = window.EyeballCore;') && !/function (score|daily|scoreDay|cleanAnswer)\(/.test(JS));
  // An answer is kept the moment it is locked in, so closing the game cannot buy a second look.
  assert.ok(/db\.live = \{ day: G\.day, answers: G\.answers\.slice\(\) \};\s*\}\s*save\(\);\s*G\.phase = 'reveal';/.test(JS));
  // Only a game played on its own day goes to a crew's board or counts for the streak.
  assert.ok(JS.includes('if (g.onDay) { tellServerPlayed(); postCrewScore(G.day); }') && JS.includes("onDay: G.mode === 'daily'"));
  assert.ok(JS.includes('const ownDays = () => games().filter((g) => g.onDay).map((g) => g.day);'));
  // A crew's board gets the answers, never a score: the server does the scoring.
  assert.ok(JS.includes("api('POST', 'api/crew/score', { code: db.crew.code, player: { id: me().id, secret: me().secret }, day, answers: g.rounds.map((r) => r.a) })"));
  // Asking to send notifications starts in the tap itself.
  assert.ok(/function alertsOn\(\) \{[\s\S]{0,700}const asked = Notification\.requestPermission\(\);\s*alerts\.busy = true;/.test(JS));
  // The limits people are told are the limits the rules hold.
  assert.ok(JS.includes('maxlength="24"') && JS.includes('maxlength="16"') && JS.includes('Use up to 16 letters') && JS.includes('Use up to 24 letters'));
  assert.deepStrictEqual([C.NAME_MAX, C.CREW_NAME_MAX], [16, 24]);
});

test('the look: every text colour clears 4.5 to 1 on the surfaces it sits on, in light and in dark', () => {
  for (const [name, T] of [['light', LIGHT], ['dark', DARK]]) {
    const pairs = [
      ['ink', 'bg'], ['ink', 'card'], ['ink', 'fill'],
      ['ink2', 'bg'], ['ink2', 'card'], ['ink2', 'fill'],
      ['blue-ink', 'bg'], ['blue-ink', 'card'], ['blue-ink', 'fill'],
      ['good', 'good-fill'], ['good', 'card'], ['good', 'bg'],
      ['warn-ink', 'bg'],
    ];
    for (const [fg, bg] of pairs) {
      assert.ok(T[fg] && T[bg], `${name}: ${fg} and ${bg} are tokens`);
      assert.ok(ratio(T[fg], T[bg]) >= 4.5, `${name}: ${fg} on ${bg} is ${ratio(T[fg], T[bg]).toFixed(2)}`);
    }
    assert.ok(ratio('#ffffff', T.blue) >= 4.5, `${name}: white on a filled button is ${ratio('#ffffff', T.blue).toFixed(2)}`);
  }
  assert.ok(CSS.includes('.err { color: #c9342a;') && CSS.includes('.err { color: #ff6961; }'));
  assert.ok(ratio('#c9342a', LIGHT.bg) >= 4.5 && ratio('#ff6961', DARK.bg) >= 4.5, 'the form’s error line');
  // The initials on a crew's board: white on each face colour.
  const faces = Array.from(CSS.matchAll(/\.f\d \{ background: (#[0-9a-f]{6}); \}/g)).map((m) => m[1]);
  assert.strictEqual(faces.length, 6);
  for (const f of faces) assert.ok(ratio('#ffffff', f) >= 4.5, `white on ${f} is ${ratio('#ffffff', f).toFixed(2)}`);
  // Coral and the soft gray are for dots and lines, never words.
  assert.ok(!/[^-]color:\s*var\(--(coral|dot-soft|dot)\)/.test(CSS));
  // System fonts only; nothing is fetched.
  assert.ok(!/@import|@font-face|url\(/.test(CSS));
});

test('the coloured cards: white words sit on the card’s scrim or its dark bar, where every card colour is dark enough to carry them', () => {
  const kinds = Object.fromEntries(Array.from(JS.matchAll(/^\s+(link|mean|share|trend|count): \{ a: '(#[0-9a-f]{6})', b: '(#[0-9a-f]{6})'/gm)).map((m) => [m[1], [m[2], m[3]]]));
  assert.deepStrictEqual(Object.keys(kinds).sort(), ['count', 'link', 'mean', 'share', 'trend']);
  // The same pairs in the styles (the small icons) as in the script (the cards' art).
  for (const [k, [a, b]] of Object.entries(kinds)) assert.ok(CSS.includes(`.k-${k} { background: linear-gradient(135deg, ${a}, ${b}); }`), `.k-${k} matches the script`);
  const days = Array.from(JS.slice(JS.indexOf('const DAY_COLORS'), JS.indexOf('let artN')).matchAll(/#[0-9a-f]{6}/g)).map((m) => m[0]);
  assert.strictEqual(days.length, 14, 'seven days of two colours');
  const colours = new Set(days.concat(Object.values(kinds).flat()));
  // The lightest scrim under any word is a little over a fifth black (the top
  // of the name on the wide practice tile); every colour carries white there.
  for (const c of colours) assert.ok(ratio('#ffffff', under(c, 0.2)) >= 4.5, `white on ${c} under the scrim is ${ratio('#ffffff', under(c, 0.2)).toFixed(2)}`);
  for (const sel of ['hero', 'story', 'tile']) assert.ok(new RegExp(`\\.${sel}::before \\{[^}]*linear-gradient\\(180deg, rgba\\(0, 0, 0, 0\\) (28|30|34)%`).test(CSS), `.${sel} has a scrim`);
  assert.ok(/\.lockup \{[^}]*background: rgba\(0, 0, 0, \.34\)/.test(CSS));
  // The drawing fits the card's width and hangs from its top, so it never runs under the words.
  assert.ok(JS.includes('<svg class="art" viewBox="0 0 100 100" preserveAspectRatio="xMidYMin meet" aria-hidden="true" focusable="false">'));
});

test('motion is only for those who have not asked for less: every animation and transition sits inside that one block, and the count’s timer bar runs exactly as long as the look lasts', () => {
  const start = CSS.indexOf('@media (prefers-reduced-motion: no-preference) {');
  assert.ok(start > 0);
  const outside = CSS.slice(0, start);
  assert.ok(!/\banimation(-name)?\s*:|\btransition\s*:|@keyframes/.test(outside), 'nothing moves outside the block');
  const inside = CSS.slice(start);
  assert.ok(/@keyframes drain/.test(inside) && inside.trim().endsWith('}'), 'the block runs to the end of the file');
  const m = /\.timer\.go \{ animation: drain (\d+)s linear forwards; \}/.exec(inside);
  assert.strictEqual(Number(m && m[1]), C.GLANCE_S);
  assert.ok(JS.includes('C.GLANCE_S * 1000') && JS.includes("const calm = () => media('(prefers-reduced-motion: reduce)');"));
  // The total only counts up for someone who has not asked for less motion.
  assert.ok(JS.includes('if (fresh && !calm()) countUp('));
});

test('things to tap are big: 44 px or more, the small round ones by a larger target around them', () => {
  assert.ok(/\.pill::after \{ content: ""; position: absolute; inset: -5px -2px; \}/.test(CSS) && /\.pill \{[^}]*min-height: 34px/.test(CSS));
  assert.ok(/\.x::after \{ content: ""; position: absolute; inset: -5px; \}/.test(CSS) && /\.x \{ width: 34px; height: 34px;/.test(CSS));
  assert.ok(/\.switch input \{ position: absolute; inset: -7px 0; width: 100%; height: 45px;/.test(CSS));
  for (const [sel, px] of [['.btn', 54], ['.tab', 50], ['.step', 46], ['.chip', 44], ['.row', 76], ['.link', 44], ['.seg button', 44], ['.select', 44], ['.field input', 52], ['.range', 46]]) {
    const m = new RegExp(`(?:^|\\n)\\${sel} \\{[^}]*?\\b(?:min-height|height): (\\d+)px`).exec(CSS);
    assert.ok(m && Number(m[1]) === px && px >= 44, `${sel} is ${m && m[1]} px`);
  }
});

test('the manifest and the icons: it installs as its own app under its own folder, and every icon is the size it says', () => {
  const m = JSON.parse(read('public/manifest.webmanifest'));
  assert.deepStrictEqual([m.name, m.short_name, m.id, m.start_url, m.scope, m.display], ['Eyeball', 'Eyeball', './', './', './', 'standalone']);
  assert.ok(!JSON.stringify(m).includes('http'), 'nothing in it is an address');
  const size = (f) => { const b = fs.readFileSync(path.join(ROOT, 'public', f)); assert.strictEqual(b.slice(1, 4).toString(), 'PNG', f); return [b.readUInt32BE(16), b.readUInt32BE(20)]; };
  for (const i of m.icons.filter((x) => x.type === 'image/png')) {
    const [w, hgt] = size(i.src);
    assert.strictEqual(`${w}x${hgt}`, i.sizes, i.src);
  }
  assert.deepStrictEqual(m.icons.map((i) => i.purpose), ['any', 'any', 'maskable', 'any']);
  assert.deepStrictEqual(size('icon-180.png'), [180, 180]);
  assert.deepStrictEqual(size('badge-96.png'), [96, 96]);
  // The SVG and the PNGs come from one drawing (tools/build-icons.js writes both).
  const svg = read('public/icon.svg');
  assert.ok(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">') && !/<script|href=|\son[a-z]+=/.test(svg));
  assert.ok(read('tools/build-icons.js').includes("fs.writeFileSync(path.join(out, 'icon.svg')"));
});

test('the service worker: it keeps this app’s own files for when there is no signal, never answers the server’s part from a copy, and a notification can only ever open this app', () => {
  const files = JSON.parse(/const FILES = (\[[^\]]+\]);/.exec(SW)[1].replace(/'/g, '"'));
  assert.deepStrictEqual(files, ['./', 'app.css', 'app.js', 'eyeball-core.js', 'verify-banner.js', 'icon.svg', 'icon-192.png', 'manifest.webmanifest']);
  for (const f of files.slice(1)) assert.ok(fs.existsSync(path.join(ROOT, 'public', f)), f);
  for (const f of ['badge-96.png', 'icon-192.png']) assert.ok(SW.includes(`'${f}'`) && fs.existsSync(path.join(ROOT, 'public', f)));
  assert.ok(SW.includes("if (rel.startsWith('api/')) return;"), 'the server’s answers are never served from a copy');
  assert.ok(SW.includes('if (url.origin !== scope.origin || !url.pathname.startsWith(scope.pathname)) return;'), 'only this app’s own folder');
  // Where a tap goes is not taken from the message.
  assert.ok(!/d\.url|data\.url/.test(SW));
  assert.deepStrictEqual(SW.match(/openWindow\([^;]*;/g), ["openWindow(new URL('./', scope).href);"]);
  assert.ok(/text\(d\.title, 120\)/.test(SW) && /text\(d\.body, 300\)/.test(SW), 'a message is cut to size before it is shown');
  assert.ok(!/https?:\/\//.test(SW));
  // The page and the worker agree on the message that brings the app forward and on where the phone's choices are left.
  assert.ok(SW.includes("mine.postMessage({ type: 'eyeball-open' });") && JS.includes("e.data.type === 'eyeball-open'"));
  assert.ok(SW.includes("caches.open('eyeball-config')") && JS.includes("caches.open('eyeball-config')"));
});

test('over HTTP: the page and its files are served under the lab’s mount with the lab’s headers; the worker is never stale; the rules file the page runs is the one the server runs', async () => {
  const page = await h.call('GET', '/');
  assert.strictEqual(page.status, 200);
  assert.ok(page.text.includes('<title>Eyeball - five charts a day.'));
  assert.strictEqual(page.headers.get('content-security-policy'), "script-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'self' https://strongtechnicalconsulting.com https://www.strongtechnicalconsulting.com");
  assert.strictEqual(page.headers.get('x-content-type-options'), 'nosniff');
  assert.strictEqual(page.headers.get('referrer-policy'), 'no-referrer');
  assert.strictEqual(page.headers.get('x-powered-by'), null);
  for (const f of ['app.css', 'app.js', 'eyeball-core.js', 'verify-banner.js', 'manifest.webmanifest', 'icon.svg', 'icon-192.png', 'icon-512.png', 'icon-180.png', 'icon-maskable-512.png', 'badge-96.png']) {
    assert.strictEqual((await h.call('GET', `/${f}`)).status, 200, f);
  }
  const sw = await h.call('GET', '/sw.js');
  assert.deepStrictEqual([sw.status, sw.headers.get('cache-control')], [200, 'no-cache']);
  assert.strictEqual((await h.call('GET', '/eyeball-core.js')).text, read('public/eyeball-core.js'));
  assert.ok(read('lib/crews.js').includes("const C = require('../public/eyeball-core');") && read('lib/daily.js').includes("const C = require('../public/eyeball-core');"));
  // Nothing outside public/ is served: any other address is answered with the page itself.
  for (const f of ['server.js', 'package.json', 'lib/crews.js', 'test/run.js', 'join/abcdefghjk']) assert.strictEqual((await h.call('GET', `/${f}`)).text, HTML, f);
  assert.strictEqual((await h.call('GET', '/api/nothing-here')).status, 404);
});

test('the lab’s card: built on Erik’s ask, so never a daily drop; its two colours hold white text, stand 20+ in CIE Lab from the cards that demand it and are the farthest left from every other card (12.1+); its emoji is on no other card', () => {
  const cieLab = (hex) => {
    const lin = (c) => { c /= 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
    const [r, g, b] = [1, 3, 5].map((i) => lin(parseInt(hex.slice(i, i + 2), 16)));
    const f = (t) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
    const x = f((r * 0.4124 + g * 0.3576 + b * 0.1805) / 0.95047), y = f(r * 0.2126 + g * 0.7152 + b * 0.0722), z = f((r * 0.0193 + g * 0.1192 + b * 0.9505) / 1.08883);
    return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
  };
  const labDist = (a, b) => { const x = cieLab(a), y = cieLab(b); return Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]); };
  const LAB = require('../../../lab');
  const lab = LAB.get('eyeball');
  assert.ok(lab, 'Eyeball is in lab.js');
  assert.deepStrictEqual([lab.name, lab.dropped, lab.status, lab.onAsk], ['Eyeball', '2026-12-23', 'testing', true]);
  assert.deepStrictEqual([lab.color, lab.color2], ['#7e42d9', '#3f6042']);
  assert.deepStrictEqual([ratio('#ffffff', lab.color).toFixed(2), ratio('#ffffff', lab.color2).toFixed(2)], ['5.72', '7.09']);
  // 20+ from each card whose own test demands 20 of every other card, and
  // 12.1+ from every other card that existed when Eyeball was built: these
  // are the farthest there were. A later card answers for its own distance.
  const STRICT = ['snug', 'ladle', 'spotted', 'reset', 'trek', 'stars', 'punch', 'arrivals', 'baste', 'doorbuster'];
  const mineAt = LAB.APPS.indexOf(lab);
  assert.ok(mineAt + 1 >= 102);
  const VS = String.fromCharCode(0xFE0F);
  LAB.APPS.forEach((a, i) => {
    if (a.slug === 'eyeball') return;
    assert.notStrictEqual(a.emoji.split(VS).join(''), lab.emoji.split(VS).join(''), `${a.slug} has the same emoji`);
    if (i > mineAt) return;
    const min = STRICT.includes(a.slug) ? 20 : 12.1;
    for (const c of [a.color, a.color2]) for (const mine of [lab.color, lab.color2]) assert.ok(labDist(mine, c) >= min, `${mine} is ${labDist(mine, c).toFixed(1)} from ${a.slug}'s ${c}`);
  });
  // What the comment in lab.js says was measured.
  assert.ok([LAB.get('sieve').color, LAB.get('sieve').color2].some((c) => labDist(lab.color, c).toFixed(2) === '12.19'));
  assert.ok([LAB.get('fluent').color, LAB.get('fluent').color2].some((c) => labDist(lab.color2, c).toFixed(2) === '12.33'));
  assert.strictEqual(lab.features.length, 4);
  // What the card promises is what the game does.
  assert.strictEqual(lab.tagline, 'Five charts a day. How good is your eye for data?');
  assert.ok(HTML.includes(`<title>Eyeball - ${lab.tagline[0].toLowerCase()}${lab.tagline.slice(1)}</title>`));
  assert.ok(lab.blurb.includes('four-second look') && C.GLANCE_S === 4 && lab.blurb.includes('500 points') && C.ROUNDS * 100 === 500);
  // The schedule that sends the daily alert asks this app, every quarter of an hour.
  const tick = fs.readFileSync(path.join(ROOT, '..', '..', '..', '.github', 'workflows', 'eyeball-tick.yml'), 'utf8');
  assert.ok(tick.includes("cron: '4,19,34,49 * * * *'") && tick.includes('https://challenge.strongtechnicalconsulting.com/eyeball/api/tick') && tick.includes('permissions: {}'));
  assert.ok(!/secrets\./.test(tick), 'it holds no secret');
});

test('nothing in the app’s own files is an email address, a session link or a note to self', () => {
  const skip = new Set(['node_modules', 'package-lock.json']);
  const shared = new Set(['identity.js', 'identity-store.js', 'byok.js', 'stripe.js', 'webauthn.js', 'verify-banner.js']); // synced from shared/, held by the repo's own tests
  const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (skip.has(e.name) ? [] : e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));
  const files = walk(ROOT).filter((f) => /\.(js|css|html|md|json|webmanifest|svg)$/.test(f) && !shared.has(path.basename(f)));
  assert.ok(files.length >= 15, `${files.length} files`);
  const mail = new RegExp(`[A-Za-z0-9._%+-]+${AT}[A-Za-z0-9-]+\\.[A-Za-z]{2,}`);
  const link = new RegExp(`${['claude', 'ai'].join('\\.')}/code|${['Claude', 'Session'].join('-')}|${['session', ''].join('_')}[0-9A-Za-z]{10,}`);
  const todo = new RegExp(`\\b(${['TO', 'DO'].join('')}|${['FIX', 'ME'].join('')})\\b`);
  for (const f of files) {
    const text = fs.readFileSync(f, 'utf8');
    const name = path.relative(ROOT, f);
    assert.ok(!mail.test(text), `${name} holds an address`);
    assert.ok(!link.test(text), `${name} holds a session link`);
    assert.ok(!todo.test(text), `${name} holds a note to self`);
  }
});
