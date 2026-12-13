// The Atlas text line pages (2026-12-13). Erik registered "Atlas, Erik's
// assistant" with Twilio as a Sole Proprietor, and carriers read these pages
// when they review it, so the wording they look for must be on them plainly:
//
// - /sms says what the line is, how people opt in (Erik gives them the
//   number, they text first; no form, no list), the exact first reply,
//   STOP / START / HELP, frequency, rates and the carrier line, and links
//   the terms and privacy pages. The number shows in one marked place.
// - /terms has "Text messaging (Atlas)"; /privacy has "Text messages", with
//   the carriers' no-sharing sentence word for word, exactly once.
// - Every page with the site footer links /sms after Privacy and Terms.
// - No page carries a phone number or an email address.
const h = require('./harness.js');
h.install();
const path = require('path');

const PORT = 9384;
Object.assign(process.env, {
  IDENTITY_SESSION_SECRET: 'identity-secret-abcdefghijklmn', SESSION_SECRET: 'landing-secret-abcdefghijklm',
  ADMIN_PASSWORD: 'admin-password-here-1', IDENTITY_DATABASE_ID: 'identity', GOOGLE_CLOUD_PROJECT: 'test',
  KITS_SECRET: 'kits-test-secret-0123456789abcdefghij', PORT: String(PORT),
});
delete process.env.FIRESTORE_DATABASE_ID;

require(path.join(__dirname, '..', 'server.js'));

let pass = 0, fail = 0;
const ok = (n, c, x) => { if (c) { pass++; console.log('  PASS  ' + n); } else { fail++; console.log('  FAIL  ' + n + (x !== undefined ? '  <- ' + x : '')); } };
const base = 'http://127.0.0.1:' + PORT;
const get = async (p) => { const r = await fetch(base + p, { redirect: 'manual' }); return { status: r.status, headers: r.headers, html: await r.text() }; };
// Tags out, entities in, whitespace collapsed: what a reader sees.
const text = (html) => html.replace(/<!--[\s\S]*?-->/g, ' ').replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ')
  .replace(/&amp;/g, '&').replace(/&middot;/g, '·').replace(/&larr;/g, '←').replace(/&rsquo;/g, "'").replace(/\s+/g, ' ');
const ADDRESS = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const PHONE = /(?:\+?\d{1,3}[ .-]?)?\(?\b\d{3}\)?[ .-]\d{3}[ .-]\d{4}\b|\+1\d{10}\b/;
const NUMBER_SPAN = /<span data-atlas-number>([^<]*)<\/span>/g;

const FIRST_REPLY = "Hi, this is Atlas, Erik's assistant. Got your message, and Erik will reply. Atlas, Erik's assistant. Msg frequency varies. Msg & data rates may apply. Reply HELP for help, STOP to opt out.";
const NO_SHARING = 'No mobile information will be shared with third parties or affiliates for marketing or promotional purposes. Text messaging originator opt-in data and consent will not be shared with any third parties.';
const FOOTER_PAGES = ['/', '/privacy', '/terms', '/sms', '/kits', '/kits/app-stack', '/kits/chief-of-staff', '/kits/thanks', '/kits/download'];

(async () => {
  for (let i = 0; i < 60; i++) { try { await fetch(base + '/api/health'); break; } catch { await new Promise((r) => setTimeout(r, 100)); } }

  /* ---------- /sms ---------- */
  const sms = await get('/sms');
  const st = text(sms.html);
  ok('/sms is served', sms.status === 200 && /^text\/html/.test(sms.headers.get('content-type') || ''), sms.status);
  ok('...as site/sms.html, on the legal pages\' stylesheet', /<title>Atlas text line<\/title>/.test(sms.html) && /<link rel="stylesheet" href="\/legal\.css">/.test(sms.html));
  ok('...with the same head as the other legal pages', /<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">/.test(sms.html)
    && /<meta name="color-scheme" content="light dark">/.test(sms.html) && /<meta name="description" content="[^"]{40,}">/.test(sms.html)
    && /<script src="\/contact\.js" defer><\/script>/.test(sms.html));
  ok('...names the program', st.includes("Atlas, Erik's assistant"));
  ok('...says who it is for: people Erik gave the number to', /people Erik knows and has given the number to/i.test(st));
  ok('...says how people opt in: Erik gives the number, they text first', /Erik gives you the number/.test(st) && /in person or in a message of his own/.test(st) && /You text it first/.test(st));
  ok('...no web form and no purchased list', /no web form/i.test(st) && /no purchased or shared list/i.test(st));
  ok('...quotes the first reply word for word', st.includes(FIRST_REPLY), st.slice(st.indexOf('Hi, this is'), st.indexOf('Hi, this is') + 220));
  ok('...in its own block, marked as the first reply', /<h2 id="first">The first reply<\/h2>/.test(sms.html) && /<blockquote class="reply">Hi, this is Atlas/.test(sms.html));
  ok('...STOP, START and HELP, and what each does', /STOP\s*<\/dt>\s*<dd>Opts you out/.test(sms.html) && /START\s*<\/dt>\s*<dd>Opts you back in/.test(sms.html) && /HELP\s*<\/dt>\s*<dd>Atlas replies with/.test(sms.html));
  ok('...message frequency varies', /Message frequency varies/.test(st));
  ok('...message and data rates may apply', /Message and data rates may apply/.test(st));
  ok('...carriers are not liable', /Carriers are not liable for delayed or undelivered messages/.test(st));
  ok('...links the terms and the privacy policy', /href="\/terms(#sms)?"/.test(sms.html) && /href="\/privacy(#sms)?"/.test(sms.html));
  ok('...email is a data-contact link', /<a href="#" data-contact[^>]*>Email Erik<\/a>/.test(sms.html));
  const spans = [...sms.html.matchAll(NUMBER_SPAN)];
  // When Twilio assigns the number it replaces "coming soon"; then this reads
  // the number instead, and the phone check below still skips that one span.
  ok('the number is shown in exactly one marked place', spans.length === 1 && (spans[0][1] === 'coming soon' || PHONE.test(spans[0][1])), spans.map((m) => m[1]).join(' | '));
  ok('...reading "coming soon" until Twilio assigns it', spans.length === 1 && spans[0][1] === 'coming soon');
  ok('...with a comment saying where to change it', /THE ATLAS NUMBER:[\s\S]*?replace "coming soon"/.test(sms.html));
  ok('/sms is in the sitemap', (await get('/sitemap.xml')).html.includes('<loc>https://strongtechnicalconsulting.com/sms</loc>'));

  /* ---------- /terms ---------- */
  const terms = await get('/terms');
  const tt = text(terms.html);
  ok('/terms has the "Text messaging (Atlas)" section, listed on the page', /<h2 id="sms">Text messaging \(Atlas\)<\/h2>/.test(terms.html) && /<a href="#sms">Text messaging \(Atlas\)<\/a>/.test(terms.html));
  const tsec = text(terms.html.slice(terms.html.indexOf('<h2 id="sms">'), terms.html.indexOf('<h2', terms.html.indexOf('<h2 id="sms">') + 5)));
  ok('...program name', tsec.includes("Program name: Atlas, Erik's assistant"));
  ok('...replies only to people who text first, who Erik gave the number to', /Atlas only replies to people who text it first: people I have given the number to/.test(tsec));
  ok('...answers simple questions and passes messages to Erik', /answers simple questions and passes messages to me/.test(tsec));
  ok('...frequency, rates', /Message frequency varies/.test(tsec) && /Message and data rates may apply/.test(tsec));
  ok('...STOP, START, HELP', /Reply STOP to opt out/.test(tsec) && /Reply START to opt back in/.test(tsec) && /Reply HELP for help/.test(tsec));
  ok('...contact by a data-contact link', /<a href="#" data-contact>email Erik<\/a>/.test(terms.html));
  ok('...carriers are not liable', /Carriers are not liable for delayed or undelivered messages/.test(tsec));
  ok('...and the effective date moved', /Effective December 13, 2026/.test(tt));

  /* ---------- /privacy ---------- */
  const priv = await get('/privacy');
  const pt = text(priv.html);
  ok('/privacy has the "Text messages" section, listed on the page', /<h2 id="sms">Text messages<\/h2>/.test(priv.html) && /<a href="#sms">Text messages<\/a>/.test(priv.html));
  ok('...numbers and messages used only to reply and pass messages to Erik', /phone number and the content of your messages are used only to reply to you and to pass your messages to me/.test(pt));
  ok('...kept 30 days', /kept 30 days/.test(pt));
  ok('...the no-sharing sentence word for word, exactly once', pt.split(NO_SHARING).length === 2, pt.split(NO_SHARING).length - 1);
  ok('...effective December 13, 2026', /<p class="meta">Erik's Apps &middot; Effective December 13, 2026<\/p>/.test(priv.html));

  /* ---------- every footer links /sms, after Privacy and Terms ---------- */
  for (const p of FOOTER_PAGES) {
    const r = await get(p);
    const m = /<footer class="foot">[\s\S]*?<\/footer>|<p class="foot">[\s\S]*?<\/p>/.exec(r.html);
    const foot = m ? m[0] : '';
    const at = (href) => foot.indexOf(`href="${href}"`);
    ok(`${p}: the footer links Privacy, Terms, SMS in that order`, r.status === 200 && at('/privacy') >= 0 && at('/terms') > at('/privacy') && at('/sms') > at('/terms'), `${r.status} ${foot.slice(0, 200)}`);
  }

  /* ---------- no phone number, no email address ---------- */
  for (const p of [...FOOTER_PAGES, '/writing', '/challenge']) {
    const r = await get(p);
    const html = r.html.replace(NUMBER_SPAN, '');
    const found = (html.match(ADDRESS) || []).filter((a) => !/example\.com$/.test(a) && !/^[^@]*@\d/.test(a) && !a.endsWith('.png') && !a.endsWith('.jpg') && !a.endsWith('.webp'));
    ok(`${p} carries no email address and no mailto:`, found.length === 0 && !/mailto:/i.test(html), found.join(', '));
    const phone = PHONE.exec(text(html));
    ok(`${p} carries no phone number`, !phone, phone && phone[0]);
  }

  /* ---------- the page's own rules ---------- */
  const body = sms.html.slice(sms.html.indexOf('<body'));
  const scripts = sms.html.match(/<script\b[^>]*>/gi) || [];
  ok('/sms has no inline script, handler or style attribute', scripts.every((t) => /\bsrc="\/[a-z.-]+"/.test(t)) && !/\son[a-z]+\s*=\s*["']/i.test(body) && !/\sstyle\s*=/i.test(body) && !/<style\b/i.test(sms.html));
  ok('...one h1, and headings never skip a level', (sms.html.match(/<h1\b/g) || []).length === 1
    && (body.match(/<h[1-6]\b/g) || []).map((x) => Number(x[2])).every((l, i, a) => i === 0 || l <= a[i - 1] + 1));

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((err) => { console.error(err); process.exit(1); });
