// Fluent's suite. First the content (every lesson, question, flashcard,
// term, article, exercise, guide, snippet and feed entry against its shape),
// then the rules (markup, questions, progress, the streak, "Continue", the
// flashcard scheduler, merging two copies), the storage module, the look and
// the page's promises, then end to end over HTTP against the memory store:
//   FLUENT_MEMORY=1 node test/run.js   (or `npm test`)
//
// The HTTP half drives the real Express app mounted under /fluent, the way
// the lab mounts it. Every name and address here is made up.

const assert = require('assert');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const express = require('express');

if (process.env.FLUENT_MEMORY !== '1') {
  console.error('run with FLUENT_MEMORY=1');
  process.exit(1);
}

const { app, store, identityStore, ownerTag, LIMITS } = require('../server');
const C = require('../public/fluent-core');
const S = require('../public/fluent-store');
const content = require('../public/content');

const ROOT = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const tests = [];
const test = (name, fn) => tests.push({ name, fn });
const AT = String.fromCharCode(64);
const clone = (v) => JSON.parse(JSON.stringify(v));
const D0 = '2026-12-13';
const day = (n) => C.addDays(D0, n);
const NOW = Date.parse('2026-12-13T09:00:00Z');

function lum(hex) {
  const v = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2];
}
function ratio(a, b) { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); }
function cieLab(h) {
  const lin = (c) => { c /= 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  const [r, g, b] = [1, 3, 5].map((i) => lin(parseInt(h.slice(i, i + 2), 16)));
  const f = (t) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  const x = f((r * 0.4124 + g * 0.3576 + b * 0.1805) / 0.95047), y = f(r * 0.2126 + g * 0.7152 + b * 0.0722), z = f((r * 0.0193 + g * 0.1192 + b * 0.9505) / 1.08883);
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
}
const labDist = (a, b) => { const x = cieLab(a), y = cieLab(b); return Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]); };

/** A copy of the content with one thing changed, for "validate notices". */
function broken(fn) { const c = clone(content); fn(c); return C.validate(c); }
const notices = (fn, re) => { const bad = broken(fn); assert.ok(bad.some((b) => re.test(b)), `expected ${re} in: ${bad.slice(0, 3).join(' | ') || '(nothing)'}`); };

/* ================= the content ================= */

test('every lesson, check, quiz question, flashcard, glossary term, article, exercise, guide and feed entry fits its shape: ids unique, no empty text, one correct answer or a valid order, every glossary link resolves', () => {
  assert.deepStrictEqual(C.validate(content), []);
  const ids = (list) => list.map((x) => x.id);
  for (const k of ['lessons', 'quiz', 'flashcards', 'glossary', 'articles', 'exercises', 'guides']) assert.strictEqual(new Set(ids(content[k])).size, content[k].length, `${k} ids are unique`);
  assert.strictEqual(new Set(ids(content.feed.entries)).size, content.feed.entries.length);
  // Every question anywhere: exactly one right answer, or a valid order.
  const all = [].concat(...content.lessons.map((l) => l.check), content.quiz, ...content.exercises.map((x) => x.questions || []));
  assert.ok(all.length >= 130, `${all.length} questions`);
  for (const q of all) {
    assert.ok(C.QTYPES.includes(q.type));
    if (q.type === 'choice' || q.type === 'spot') {
      assert.ok(Number.isInteger(q.answer) && q.answer >= 0 && q.answer < q.options.length, q.q);
      assert.strictEqual(q.options.filter((_, i) => C.grade(q, i)).length, 1, 'exactly one option is right: ' + q.q);
    } else if (q.type === 'tf') {
      assert.strictEqual([true, false].filter((v) => C.grade(q, v)).length, 1);
    } else {
      assert.ok(q.steps.length >= 3 && new Set(q.steps).size === q.steps.length);
      assert.ok(C.grade(q, q.steps.map((_, i) => i)));
    }
    assert.ok(q.why.trim().length > 30, 'an explanation, not a word: ' + q.q);
  }
});

test('what is there: 36 lessons in three paths of twelve (four each on AI basics, best practices and MCP), each a 3-6 minute read with a check of 1-3 questions; 10 articles of 5+ minutes; 80+ glossary terms; 10-15 feed entries; every kind of question is used', () => {
  assert.strictEqual(content.lessons.length, 36);
  for (const p of C.PATHS) {
    assert.strictEqual(C.lessonsOf(content, p).length, 12, p);
    for (const s of C.SECTIONS) assert.ok(C.lessonsOf(content, p).filter((l) => l.section === s).length >= 3, `${p} ${s}`);
  }
  for (const l of content.lessons) {
    const m = C.minutes(l.body);
    assert.ok(m >= 3 && m <= 6, `${l.id} is a ${m} minute read (${C.words(l.body)} words)`);
    assert.ok(l.check.length >= 1 && l.check.length <= 3);
    assert.ok(l.summary.length <= 120, l.id + ' summary fits a row');
  }
  assert.ok(content.articles.length >= 8 && content.articles.length <= 12);
  for (const a of content.articles) assert.ok(C.minutes(a.body) >= 5, `${a.id}: ${C.minutes(a.body)} min`);
  assert.ok(content.glossary.length >= 80, `${content.glossary.length} terms`);
  assert.ok(content.feed.entries.length >= 10 && content.feed.entries.length <= 15);
  assert.ok(content.flashcards.length >= 50);
  const kinds = {};
  content.lessons.forEach((l) => l.check.forEach((q) => { kinds[q.type] = (kinds[q.type] || 0) + 1; }));
  for (const t of C.QTYPES) assert.ok(kinds[t] >= 4, `${t} is used in lesson checks (${kinds[t] || 0})`);
  const prompts = content.exercises.filter((x) => x.kind === 'prompt'), mcps = content.exercises.filter((x) => x.kind === 'mcp');
  assert.ok(prompts.length >= 6 && mcps.length >= 5);
  assert.ok(mcps.some((x) => x.rubric) && mcps.some((x) => x.questions), 'MCP exercises both ask questions and ask for a design');
  assert.ok(content.guides.length >= 7);
  // The lab card counts what the content holds.
  const lab = require('../../../lab').get('fluent');
  assert.ok(lab.blurb.includes(`${content.lessons.length} lessons`) && lab.blurb.includes(`${content.glossary.length} terms`) && lab.features.join(' ').includes(`${content.glossary.length}-term`));
  assert.ok(/^Ten longer articles/.test(lab.features[3]) && content.articles.length === 10);
});

test('glossary links: every [[term]] in every lesson and article resolves, most lessons link at least one, most terms are linked from somewhere, and "see also" never points at nothing', () => {
  const termIds = new Set(content.glossary.map((t) => t.id));
  const used = new Set();
  let linking = 0;
  for (const x of content.lessons.concat(content.articles)) {
    const links = C.linksIn(x.body);
    if (links.length) linking += 1;
    for (const id of links) { assert.ok(termIds.has(id), `${x.id} links [[${id}]]`); used.add(id); }
  }
  assert.ok(linking >= 40, `${linking} of 46 pieces link the glossary`);
  assert.ok(used.size >= content.glossary.length * 0.8, `${used.size} of ${content.glossary.length} terms are linked`);
  for (const t of content.glossary) for (const s of t.see || []) assert.ok(termIds.has(s) && s !== t.id);
});

test('validate notices what is wrong: a repeated id, empty text, no right answer, two the same, a bad order, a link to no term, an unknown path, a backtick, an unclosed block, a guide with no date, an exercise with no rubric', () => {
  notices((c) => { c.lessons[1].id = c.lessons[0].id; }, /lessons: id b-llm twice/);
  notices((c) => { c.lessons[0].title = '  '; }, /lesson b-llm: no title/);
  notices((c) => { c.lessons[0].body = ''; }, /empty body/);
  notices((c) => { c.lessons[0].check[0].answer = 9; }, /exactly one correct answer/);
  notices((c) => { c.lessons[0].check[0].answer = [0, 1]; }, /exactly one correct answer/);
  notices((c) => { c.lessons[0].check[0].options[1] = c.lessons[0].check[0].options[0]; }, /two options are the same/);
  notices((c) => { c.lessons[0].check[0].why = ''; }, /no explanation/);
  notices((c) => { c.lessons[0].check[1].answer = 'false'; }, /boolean answer/);
  notices((c) => { c.lessons[0].check = []; }, /a check is 1 to 3 questions/);
  notices((c) => { const q = c.lessons.find((l) => l.id === 'b-hallucination').check[2]; q.steps = q.steps.slice(0, 2); }, /3 to 6 steps/);
  notices((c) => { const q = c.lessons.find((l) => l.id === 'b-hallucination').check[2]; q.steps[1] = q.steps[0]; }, /two steps are the same/);
  notices((c) => { c.lessons[0].body += '\n\nSee [[no-such-term]].'; }, /\[\[no-such-term\]\] resolves to nothing/);
  notices((c) => { c.articles[0].body += '\n\nSee [[nope|this]].'; }, /article t-transformers: glossary link/);
  notices((c) => { c.lessons[0].path = 'expert'; }, /unknown path/);
  notices((c) => { c.lessons[0].body += '\n\nUse `code` here.'; }, /a backtick/);
  notices((c) => { c.lessons[0].body += '\n\n~~~\nopen'; }, /unclosed ~~~/);
  notices((c) => { c.glossary[0].def = ''; }, /no definition/);
  notices((c) => { c.glossary[1].term = c.glossary[0].term; }, /there twice/);
  notices((c) => { c.glossary[0].see = ['nothing']; }, /see nothing resolves to nothing/);
  notices((c) => { c.glossary[0].def = 'One. Two. Three. Four.'; }, /one or two sentences/);
  notices((c) => { c.flashcards[0].back = ''; }, /a front and a back/);
  notices((c) => { c.quiz[0].section = 'other'; }, /unknown section/);
  notices((c) => { delete c.guides[0].checked; }, /the day it was checked/);
  notices((c) => { c.guides[0].steps[0].file = '../secrets.txt'; }, /bad snippet name/);
  notices((c) => { c.exercises[0].rubric = ['one']; }, /a rubric is 3 to 7 lines/);
  notices((c) => { c.exercises[0].model = ''; }, /no model/);
  notices((c) => { const x = c.exercises.find((e) => e.kind === 'mcp' && e.questions); x.rubric = ['a', 'b', 'c']; }, /either questions, or a rubric/);
  notices((c) => { c.lessons = c.lessons.filter((l) => !(l.path === 'advanced' && l.section === 'mcp')); }, /path advanced has no mcp lesson/);
  notices((c) => { delete c.quiz; }, /quiz: missing/);
});

test('the What’s new file: its documented shape is held ({updated, entries: [{id, added, kind, title, summary, why, source?}]}), newest first, no unknown field, no release-date claims, https sources only', () => {
  const feed = content.feed;
  assert.deepStrictEqual(C.validateFeed(feed), []);
  assert.deepStrictEqual(Object.keys(feed), ['updated', 'entries']);
  for (const e of feed.entries) {
    assert.ok(Object.keys(e).every((k) => ['id', 'added', 'kind', 'title', 'summary', 'why', 'source'].includes(k)));
    assert.ok(C.FEED_KINDS.includes(e.kind) && C.isDay(e.added) && e.added <= feed.updated);
    assert.ok(e.source && e.source.label, e.id + ' says where it is from');
    if (e.source.url) assert.match(e.source.url, /^https:\/\/(modelcontextprotocol\.io|platform\.claude\.com|code\.claude\.com)\//);
    // Nothing that reads as an invented date, price or benchmark.
    const text = `${e.title} ${e.summary} ${e.why}`;
    assert.ok(!/\$\d|\d+(\.\d+)?%|released on|launched on|as of (january|february|march|april|may|june|july|august|september|october|november|december)/i.test(text), e.id);
    for (const m of text.match(/\b20\d\d-\d\d-\d\d\b/g) || []) assert.ok(['2026-07-28', '2026-10-21', '2026-11-03'].includes(m), `${e.id} mentions ${m}: only a protocol revision, an API version or the reference's own date`);
  }
  const bad = (fn, re) => { const f = clone(feed); fn(f); const out = C.validateFeed(f); assert.ok(out.some((b) => re.test(b)), out.join('|')); };
  bad((f) => { f.entries[0].added = '13/12/2026'; }, /added is a day/);
  bad((f) => { f.entries[0].added = '2026-02-30'; }, /added is a day/);
  bad((f) => { f.entries[0].added = '2027-01-01'; }, /added after the feed was updated/);
  bad((f) => { f.entries[0].kind = 'rumour'; }, /unknown kind/);
  bad((f) => { f.entries[0].why = ''; }, /no why/);
  bad((f) => { f.entries[0].released = '2026-07-28'; }, /unknown field released/);
  bad((f) => { f.entries[0].source = { label: 'x', url: 'http://insecure.example' }; }, /https url/);
  bad((f) => { f.entries[1].id = f.entries[0].id; }, /twice/);
  bad((f) => { f.entries[0].title = 'x'.repeat(91); }, /90 characters/);
  assert.deepStrictEqual(C.validateFeed({ entries: 'no' }), ['feed: missing']);
  // Newest first; a later entry appended to the file sorts to the top.
  const f2 = clone(feed);
  f2.updated = '2026-12-20';
  f2.entries.push({ id: 'later', added: '2026-12-20', kind: 'tool', title: 't', summary: 's', why: 'w' });
  assert.deepStrictEqual(C.validateFeed(f2), []);
  assert.strictEqual(C.feedSorted(f2)[0].id, 'later');
  assert.strictEqual(C.feedSorted(f2)[1].id, feed.entries[0].id, 'same-day entries keep the file’s order');
  let p = C.blank();
  assert.strictEqual(C.feedUnseen(feed, p), feed.entries.length);
  p = C.seeFeed(p, feed.updated, NOW);
  assert.deepStrictEqual([C.feedUnseen(feed, p), C.feedUnseen(f2, p)], [0, 1]);
  assert.strictEqual(C.seeFeed(p, '2026-01-01', NOW).seen, feed.updated, 'seen never moves back');
});

test('the code guides: every snippet a guide names is a real file and every file is used; the Python compiles, the JSON parses, the shell passes a syntax check; each guide says when and against what it was checked', () => {
  const dir = path.join(ROOT, 'public', 'content', 'snippets');
  const files = fs.readdirSync(dir).sort();
  const named = [...new Set([].concat(...content.guides.map((g) => g.steps.filter((s) => s.file).map((s) => s.file))))].sort();
  assert.deepStrictEqual(files, named, 'snippets on disk are exactly the ones the guides name');
  for (const g of content.guides) {
    assert.ok(C.isDay(g.checked) && g.checked <= '2026-12-13' && g.source.length > 20, g.id);
    assert.ok(g.steps.some((s) => s.file), g.id + ' has code to copy');
  }
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fluent-snip-'));
  try {
    const have = (cmd) => spawnSync(cmd, ['--version']).status === 0;
    const py = have('python3'), sh = have('bash');
    for (const f of files) {
      const src = fs.readFileSync(path.join(dir, f), 'utf8');
      assert.ok(src.trim().length > 20 && src.endsWith('\n') && !/\t/.test(src) && !/[ ]+\n/.test(src), f + ' is tidy');
      assert.ok(src.split('\n').every((l) => l.length <= 110), f + ' has no line a phone must scroll far for');
      if (f.endsWith('.json.txt')) JSON.parse(src);
      if (f.endsWith('.py.txt') && py) {
        const at = path.join(tmp, f.replace(/\.txt$/, '').replace(/-/g, '_'));
        fs.writeFileSync(at, src);
        const r = spawnSync('python3', ['-c', 'import ast,sys; ast.parse(open(sys.argv[1]).read())', at]);
        assert.strictEqual(r.status, 0, `${f}: ${String(r.stderr).slice(0, 300)}`);
      }
      if (f.endsWith('.sh.txt') && sh) assert.strictEqual(spawnSync('bash', ['-n', path.join(dir, f)]).status, 0, f);
      if (f.endsWith('.ts.txt')) {
        // No TypeScript compiler is a dependency here: balanced brackets and no stray type-less junk.
        const stripped = src.replace(/\/\/.*$/gm, '').replace(/`(?:[^`\\]|\\.)*`/g, '""').replace(/"(?:[^"\\]|\\.)*"/g, '""').replace(/'(?:[^'\\]|\\.)*'/g, '""');
        for (const [o, c] of [['(', ')'], ['{', '}'], ['[', ']']]) assert.strictEqual(stripped.split(o).length, stripped.split(c).length, `${f}: unbalanced ${o}${c}`);
      }
    }
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('accuracy pins: every model id, API version, beta name, import and MCP name in the snippets and the lessons is one that was checked against the docs - nothing remembered, nothing invented', () => {
  const dir = path.join(ROOT, 'public', 'content', 'snippets');
  const snip = Object.fromEntries(fs.readdirSync(dir).map((f) => [f, fs.readFileSync(path.join(dir, f), 'utf8')]));
  const allSnip = Object.values(snip).join('\n');
  const prose = content.lessons.concat(content.articles).map((x) => x.body).join('\n') + JSON.stringify([content.feed, content.guides, content.exercises, content.quiz, content.flashcards, content.glossary]);
  // Model ids: only current ones from the reference, never a dated or older id.
  const MODELS = ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5', 'claude-fable-5-2'];
  for (const text of [allSnip, prose]) {
    for (const id of text.match(/\bclaude-(?:opus|sonnet|haiku|fable|mythos)[a-z0-9-]*/g) || []) assert.ok(MODELS.includes(id), `model id ${id}`);
    assert.ok(!/claude-3|claude-2|gpt-\d|gemini-\d/i.test(text));
  }
  for (const id of allSnip.match(/\bclaude-(?:opus|sonnet|haiku|fable)[a-z0-9-]*/g)) assert.strictEqual(id, 'claude-opus-5-5', 'the snippets use the one default model');
  // The API version header, wherever curl is used.
  const versions = allSnip.match(/anthropic-version: [0-9-]+/g);
  assert.ok(versions.length >= 3 && versions.every((v) => v === 'anthropic-version: 2026-10-21'));
  for (const f of ['api-curl.sh.txt', 'api-curl-parse.sh.txt', 'caching-curl.sh.txt']) {
    assert.ok(snip[f].includes('https://api.anthropic.com/v1/messages') && snip[f].includes('-H "x-api-key: $ANTHROPIC_API_KEY"') && snip[f].includes('-H "Content-Type: application/json"'), f);
  }
  // Nothing the current models reject, and no deprecated parameter.
  assert.ok(!/budget_tokens|temperature|top_p|top_k|output_format|tool_choice|prefill/.test(allSnip));
  assert.ok(!/api_key\s*=\s*["']sk-|sk-ant-/.test(allSnip), 'no key is written into a snippet');
  // SDK calls exactly as the reference writes them.
  assert.ok(snip['api-python.py.txt'].includes('import anthropic') && snip['api-python.py.txt'].includes('client = anthropic.Anthropic()') && snip['api-python.py.txt'].includes('client.messages.create('));
  assert.ok(snip['api-typescript.ts.txt'].includes('import Anthropic from "@anthropic-ai/sdk";') && snip['api-typescript.ts.txt'].includes('new Anthropic()') && snip['api-typescript.ts.txt'].includes('client.messages.create({'));
  for (const f of ['api-python.py.txt', 'api-typescript.ts.txt', 'tools-python.py.txt', 'tools-typescript.ts.txt', 'structured-python.py.txt']) assert.match(snip[f], /stop_reason/, f + ' checks why the model stopped');
  for (const f of ['tools-python.py.txt', 'tools-typescript.ts.txt']) {
    assert.ok(/"?input_schema"?:/.test(snip[f]) && snip[f].includes('tool_use_id') && snip[f].includes('is_error') && /"tool_use"/.test(snip[f]) && /"tool_result"/.test(snip[f]), f);
    assert.ok(!/inputSchema/.test(snip[f]), f + ': the Claude API spells it input_schema');
    assert.match(snip[f], /step limit/);
  }
  assert.ok(snip['structured-python.py.txt'].includes('output_config={') && snip['structured-python.py.txt'].includes('"type": "json_schema"') && snip['structured-python.py.txt'].includes('"additionalProperties": False'));
  assert.ok(snip['structured-typescript.ts.txt'].includes('import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";') && snip['structured-typescript.ts.txt'].includes('client.messages.parse({') && snip['structured-typescript.ts.txt'].includes('parsed_output'));
  assert.deepStrictEqual([JSON.parse(snip['strict-tool.json.txt']).strict, JSON.parse(snip['strict-tool.json.txt']).input_schema.additionalProperties], [true, false]);
  for (const f of ['caching-curl.sh.txt', 'caching-python.py.txt', 'caching-typescript.ts.txt', 'caching-auto-python.py.txt']) assert.match(snip[f], /"?cache_control"?\s*[:=]\s*\{\s*"?type"?: "ephemeral"/, f);
  for (const f of ['caching-python.py.txt', 'caching-typescript.ts.txt']) assert.ok(snip[f].includes('cache_creation_input_tokens') && snip[f].includes('cache_read_input_tokens'), f + ' shows how to verify a hit');
  assert.ok(snip['caching-curl.sh.txt'].includes('"ttl": "1h"'));
  // The MCP connector: both halves, the beta namespace and its beta value.
  const con = snip['mcp-connector-python.py.txt'];
  assert.ok(con.includes('client.beta.messages.create(') && con.includes('betas=["mcp-client-2025-11-20"]') && con.includes('"type": "url"') && con.includes('{"type": "mcp_toolset", "mcp_server_name": "tracker"}') && con.includes('"name": "tracker"'));
  assert.deepStrictEqual([...new Set(allSnip.match(/[a-z-]+-20\d\d-\d\d-\d\d/g))], ['mcp-client-2025-11-20'], 'the one beta name in the snippets');
  // MCP servers: the quickstart's own names; nothing on standard output.
  const py = snip['mcp-server-python.py.txt'], ts = snip['mcp-server-typescript.ts.txt'];
  assert.ok(py.includes('from mcp.server import MCPServer') && py.includes('from mcp.server.mcpserver.exceptions import ToolError') && py.includes('mcp = MCPServer("notes")') && py.includes('@mcp.tool()') && py.includes('mcp.run(transport="stdio")'));
  assert.ok(!/^\s*print\(/m.test(py), 'a stdio server never prints');
  assert.ok(ts.includes('import { McpServer } from "@modelcontextprotocol/server";') && ts.includes('import { serveStdio } from "@modelcontextprotocol/server/stdio";') && ts.includes('server.registerTool(') && ts.includes('inputSchema: z.object({') && ts.includes('serveStdio(createServer, {') && ts.includes('isError: true'));
  assert.ok(!/console\.log\(/.test(ts.replace(/\/\/.*$/gm, '')), 'a stdio server never logs to standard output');
  assert.ok(snip['mcp-server-typescript-setup.sh.txt'].includes('npm install @modelcontextprotocol/server zod') && snip['mcp-server-python-setup.sh.txt'].includes('uv add "mcp[cli]"'));
  assert.ok(snip['mcp-inspector.sh.txt'].includes('npx @modelcontextprotocol/inspector --cli node build/index.js --protocol-era modern --method tools/list'));
  // Host configuration: the shapes the hosts read.
  const proj = JSON.parse(snip['mcp-project-config.json.txt']), desk = JSON.parse(snip['mcp-desktop-config.json.txt']);
  assert.deepStrictEqual(Object.keys(proj), ['mcpServers']);
  assert.deepStrictEqual([proj.mcpServers.tracker.type, proj.mcpServers.tracker.headers.Authorization, typeof proj.mcpServers.notes.command], ['http', 'Bearer ${TRACKER_TOKEN}', 'string']);
  for (const s of Object.values(proj.mcpServers)) assert.ok(!s.url || s.type, 'an entry with a url has a type');
  assert.deepStrictEqual([Object.keys(desk), desk.mcpServers.notes.command, desk.mcpServers.notes.args.slice(-2)], [['mcpServers'], 'uv', ['run', 'notes.py']]);
  const cc = snip['mcp-claude-code.sh.txt'];
  for (const line of ['claude mcp add --transport http tracker https://mcp.example.com/mcp', 'claude mcp add --transport stdio notes -- node ', '--scope project', 'claude mcp list', 'claude mcp get tracker']) assert.ok(cc.includes(line), line);
  // The lessons name protocol methods and fields as the specification does.
  const mcpLesson = content.lessons.find((l) => l.id === 'a-mcp-protocol').body;
  for (const w of ['tools/list', 'tools/call', 'resources/read', 'prompts/get', 'server/discover', 'inputSchema', 'input_schema', 'isError', '2026-07-28', 'notifications/tools/list_changed']) assert.ok(mcpLesson.includes(w), w);
  assert.ok(!/FastMCP|@modelcontextprotocol\/sdk\b|StdioServerTransport/.test(allSnip + prose), 'no SDK name from an older release');
  // Only example hosts in what a learner copies.
  for (const u of allSnip.match(/https?:\/\/[^\s"'<>)]+/g)) assert.match(u, /^https:\/\/(api\.anthropic\.com\/v1\/messages|[a-z.]*example\.com\/|astral\.sh\/uv\/install\.sh)/, u);
  // Lessons that state a changing fact say to check the docs.
  for (const id of ['i-temperature', 'a-thinking', 'a-caching', 'a-mcp-server', 'a-mcp-protocol']) assert.match(content.lessons.find((l) => l.id === id).body, /documentation|specification|pricing page/i, id);
});

/* ================= the rules ================= */

test('markup: paragraphs, headings, lists, notes, code blocks, bold, inline code, glossary terms and links are drawn; everything else is escaped, so content can never become script', () => {
  const terms = { token: 'Token', rag: 'Retrieval-augmented generation (RAG)' };
  const html = C.render('## A heading\n\nA [[token]] and a [[rag|lookup step]], **bold**, {{max_tokens}} and {{${VAR}}}.\n\n- one\n- two\n\n1. first\n2. second\n\n> A note.\n\n~~~\n{ "a": 1 }\n\n<b>raw</b>\n~~~\n\n### Smaller\n\n[the docs](https://example.com/x) and [bad](javascript:alert(1)) and <script>alert(1)</script>', terms);
  assert.ok(html.includes('<h2>A heading</h2>') && html.includes('<h3>Smaller</h3>'));
  assert.ok(html.includes('<button type="button" class="term" data-act="term" data-id="token">token</button>'), 'a term in a sentence is written as a word');
  assert.deepStrictEqual(['[[server]]', '[[rag]]', '[[stdio]]', '[[mcp]]', '[[json-rpc]]', '[[streamable-http]]', '[[llm]]'].map((x) => C.inline(x, C.termMap(content.glossary)).replace(/<[^>]+>/g, '')), ['server', 'retrieval-augmented generation', 'stdio', 'Model Context Protocol', 'JSON-RPC', 'Streamable HTTP', 'large language model'], 'without the bracket, and keeping capitals that are its own');
  assert.ok(html.includes('data-id="rag">lookup step</button>'));
  assert.ok(html.includes('<strong>bold</strong>') && html.includes('<code>max_tokens</code>') && html.includes('<code>${VAR}</code>'));
  assert.ok(html.includes('<ul><li>one</li><li>two</li></ul>') && html.includes('<ol><li>first</li><li>second</li></ol>'));
  assert.ok(html.includes('<p class="note">A note.</p>'));
  assert.ok(html.includes('<pre class="code"><code>{ &quot;a&quot;: 1 }\n\n&lt;b&gt;raw&lt;/b&gt;</code></pre>'), 'a block keeps its blank lines and is escaped');
  assert.ok(html.includes('<a href="https://example.com/x" rel="noopener noreferrer" target="_blank">the docs</a>'));
  assert.ok(!html.includes('<script') && !html.includes('href="javascript') && html.includes('&lt;script&gt;'));
  assert.strictEqual(C.inline('[[nope]] and [[nope|shown]]', terms), 'nope and shown', 'an unknown term is plain text');
  assert.strictEqual(C.inline('"><img src=x onerror=1>', terms), '&quot;&gt;&lt;img src=x onerror=1&gt;');
  assert.deepStrictEqual(C.linksIn('a [[x]] b [[y|z]] c [[x]]'), ['x', 'y', 'x']);
  assert.deepStrictEqual([C.words('one two  three\n\n## four five'), C.words(''), C.minutes('word '.repeat(600)), C.minutes('short')], [5, 0, 3, 1]);
  assert.strictEqual(C.words('a [[token|two words]] and {{code}}\n\n~~~\nx y z\n~~~'), 8, 'links count as their shown words; a block as its own');
  // Every real lesson and article renders with no raw markup left over.
  const map = C.termMap(content.glossary);
  for (const x of content.lessons.concat(content.articles)) {
    const out = C.render(x.body, map);
    assert.ok(!/\[\[|\]\]|\{\{|\}\}|~~~|\*\*/.test(out), x.id + ' leaves markup undrawn');
    assert.ok(!/<(?!\/?(p|h2|h3|ul|ol|li|pre|code|strong|button|a)\b)/.test(out), x.id + ' draws an unexpected tag');
    assert.ok(out.includes('<h2>') && out.includes('<p'), x.id);
  }
});

test('questions: an answer is right or it is not; an order question is right only in the written order; the shuffle is fixed by its seed and an order question is never shown already solved', () => {
  const ch = { type: 'choice', q: 'q', options: ['a', 'b', 'c'], answer: 2, why: 'w' };
  assert.deepStrictEqual([C.grade(ch, 2), C.grade(ch, 0), C.grade(ch, '2'), C.grade(ch, undefined)], [true, false, false, false]);
  const tf = { type: 'tf', q: 'q', answer: false, why: 'w' };
  assert.deepStrictEqual([C.grade(tf, false), C.grade(tf, true), C.grade(tf, 0)], [true, false, false]);
  const ord = { type: 'order', q: 'q', steps: ['a', 'b', 'c', 'd'], why: 'w' };
  assert.deepStrictEqual([C.grade(ord, [0, 1, 2, 3]), C.grade(ord, [0, 2, 1, 3]), C.grade(ord, [0, 1, 2]), C.grade(ord, null)], [true, false, false, false]);
  assert.strictEqual(C.grade(null, 1), false);
  assert.deepStrictEqual([C.answerText(ch), C.answerText(tf), C.answerText(ord)], ['c', 'False', '1. a  2. b  3. c  4. d']);
  assert.deepStrictEqual(C.shuffled(8, 'seed'), C.shuffled(8, 'seed'));
  assert.deepStrictEqual(C.shuffled(8, 'seed').slice().sort((a, b) => a - b), [0, 1, 2, 3, 4, 5, 6, 7], 'a permutation');
  assert.notDeepStrictEqual(C.shuffled(8, 'seed'), C.shuffled(8, 'another'));
  for (let i = 0; i < 400; i++) for (const n of [2, 3, 4, 6]) {
    const s = C.scramble(n, 'k' + i);
    assert.ok(!s.every((v, j) => v === j), 'never the answer');
    assert.deepStrictEqual(s.slice().sort((a, b) => a - b), Array.from({ length: n }, (_, j) => j));
  }
  assert.deepStrictEqual(C.scramble(1, 'x'), [0]);
});

test('quizzes: one per path and one per section; each draws up to ten questions from its own bank and its lessons’ checks; the same sitting is the same set, the next sitting a different one', () => {
  assert.deepStrictEqual(C.QUIZZES.map((z) => z.id), ['path-beginner', 'path-intermediate', 'path-advanced', 'sec-basics', 'sec-practice', 'sec-mcp']);
  for (const z of C.QUIZZES) {
    const bank = C.bank(content, z.id);
    assert.ok(bank.length >= 25, `${z.id} has ${bank.length} to draw from`);
    assert.strictEqual(new Set(bank.map((b) => b.key)).size, bank.length);
    for (const b of bank) {
      const src = b.from ? content.lessons.find((l) => l.id === b.from) : b.q;
      if (z.path) assert.strictEqual(src.path, z.path);
      if (z.section) assert.strictEqual(src.section, z.section);
    }
    const a = C.pickQuiz(content, z.id, '0'), b = C.pickQuiz(content, z.id, '0'), c = C.pickQuiz(content, z.id, '1');
    assert.strictEqual(a.length, C.LIMITS.quizSize);
    assert.deepStrictEqual(a.map((x) => x.key), b.map((x) => x.key));
    assert.notDeepStrictEqual(a.map((x) => x.key), c.map((x) => x.key));
    assert.strictEqual(new Set(a.map((x) => x.key)).size, a.length, 'no question twice in a sitting');
  }
  assert.deepStrictEqual([C.bank(content, 'nope'), C.pickQuiz(content, 'nope', '0'), C.quizOf('nope')], [[], [], null]);
  // A score: the best is kept, the last is the last, the count goes up.
  let p = C.finishQuiz(C.blank(), 'path-beginner', 6, 10, D0, NOW);
  p = C.finishQuiz(p, 'path-beginner', 9, 10, day(1), NOW + 1);
  p = C.finishQuiz(p, 'path-beginner', 4, 10, day(2), NOW + 2);
  assert.deepStrictEqual(p.quiz['path-beginner'], { best: 9, last: 4, of: 10, n: 3, at: day(2) });
  assert.deepStrictEqual(p.days, [D0, day(1), day(2)]);
});

test('progress: a lesson is done when its check is answered, right or wrong; the first day is kept and the better score; marking an article read and unread; nothing handed in is ever changed', () => {
  const p0 = C.blank(), frozen = JSON.stringify(p0);
  let p = C.finishLesson(p0, 'b-llm', 1, 2, D0, NOW);
  assert.strictEqual(JSON.stringify(p0), frozen, 'the progress handed in is left alone');
  assert.deepStrictEqual([p.done, p.checks, p.days, p.t], [{ 'b-llm': D0 }, { 'b-llm': { right: 1, total: 2 } }, [D0], NOW]);
  p = C.finishLesson(p, 'b-llm', 2, 2, day(3), NOW + 5);
  assert.deepStrictEqual([p.done['b-llm'], p.checks['b-llm'], p.days], [D0, { right: 2, total: 2 }, [D0, day(3)]]);
  p = C.finishLesson(p, 'b-llm', 0, 2, day(3), NOW + 6);
  assert.deepStrictEqual(p.checks['b-llm'], { right: 2, total: 2 }, 'a worse try does not lower it');
  let r = C.markRead(p, 't-evals', true, day(3), NOW + 7);
  assert.strictEqual(r.read['t-evals'], day(3));
  r = C.markRead(r, 't-evals', true, day(9), NOW + 8);
  assert.strictEqual(r.read['t-evals'], day(3), 'the first day it was read');
  const un = C.markRead(r, 't-evals', false, day(9), NOW + 9);
  assert.ok(!('t-evals' in un.read) && un.days.includes(day(9)), 'unread again; the day it was read still counts');
  const x = C.finishExercise(p, 'x-email', 4, 5, day(4), NOW + 10);
  assert.deepStrictEqual(x.ex['x-email'], { at: day(4), met: 4, of: 5 });
  const o = C.openItem(p, 'lesson', 'b-tokens', NOW + 11);
  assert.deepStrictEqual([o.last, o.days], [{ kind: 'lesson', id: 'b-tokens' }, p.days], 'opening a lesson is not a day of practice');
  const pr = C.pathProgress(content, p, 'beginner');
  assert.deepStrictEqual(pr, { done: 1, total: 12, pct: 8 });
  assert.deepStrictEqual(C.pathProgress(content, p, 'advanced'), { done: 0, total: 12, pct: 0 });
  let all = C.blank();
  for (const l of C.lessonsOf(content, 'beginner')) all = C.finishLesson(all, l.id, 1, 1, D0, NOW);
  assert.strictEqual(C.pathProgress(content, all, 'beginner').pct, 100);
  // A lesson that was removed from the content is not counted against a path.
  assert.strictEqual(C.pathProgress(content, C.finishLesson(all, 'gone-lesson', 1, 1, D0, NOW), 'beginner').done, 12);
});

test('the streak: days in a row with something done, ending today - or yesterday, so it is not shown as lost before the day is over; a gap ends it', () => {
  const p = (days) => ({ ...C.blank(), days });
  assert.strictEqual(C.streak(p([]), D0), 0);
  assert.strictEqual(C.streak(p([D0]), D0), 1);
  assert.strictEqual(C.streak(p([day(-2), day(-1), D0]), D0), 3);
  assert.strictEqual(C.streak(p([day(-2), day(-1)]), D0), 2, 'yesterday still counts today');
  assert.strictEqual(C.streak(p([day(-3), day(-2)]), D0), 0, 'two days ago does not');
  assert.strictEqual(C.streak(p([day(-4), day(-2), day(-1), D0]), D0), 3, 'a gap ends the run');
  assert.strictEqual(C.streak(p(['2026-02-27', '2026-02-28', '2026-03-01']), '2026-03-01'), 3, 'across a month end');
  assert.strictEqual(C.streak(p(['2027-12-31', '2028-01-01']), '2028-01-01'), 2, 'across a year end');
  assert.strictEqual(C.streak(p(['2028-02-28', '2028-02-29', '2028-03-01']), '2028-03-01'), 3, 'through a leap day');
  assert.deepStrictEqual([C.doneToday(p([D0]), D0), C.doneToday(p([day(-1)]), D0)], [true, false]);
  assert.deepStrictEqual([C.addDays('2026-12-31', 1), C.addDays('2026-03-01', -1), C.dayDiff('2026-12-13', '2027-01-13')], ['2027-01-01', '2026-02-28', 31]);
  assert.deepStrictEqual([C.isDay('2026-12-13'), C.isDay('2026-13-01'), C.isDay('2026-02-30'), C.isDay('13/12/2026'), C.isDay(20261213)], [true, false, false, false, false]);
  assert.strictEqual(C.localDay(new Date(2026, 0, 5, 23, 59)), '2026-01-05', 'the learner’s own calendar day');
  // Many days in a row: every one counts, and the list is capped.
  let long = C.blank();
  for (let i = 0; i < 1000; i++) long = C.finishLesson(long, 'b-llm', 1, 1, day(i), NOW + i);
  assert.deepStrictEqual([long.days.length, C.streak(long, day(999))], [C.LIMITS.days, C.LIMITS.days]);
});

test('Continue: a new learner starts at the first lesson; a lesson left open is where it resumes; after that the next one not done in the same path, then the other paths in order; then flashcards that are due, then an unread article, then nothing', () => {
  const first = content.lessons[0];
  assert.deepStrictEqual(C.resume(content, C.blank(), D0), { kind: 'lesson', id: first.id, title: first.title, fresh: true });
  // Left open, not done.
  let p = C.openItem(C.blank(), 'lesson', 'i-rag', NOW);
  assert.deepStrictEqual(C.resume(content, p, D0), { kind: 'lesson', id: 'i-rag', title: 'Retrieval-augmented generation', fresh: false });
  // Done: the next in that path, not back to the beginner path.
  p = C.finishLesson(p, 'i-rag', 2, 2, D0, NOW);
  assert.strictEqual(C.resume(content, p, D0).id, 'i-temperature', 'the first not done in the path being worked on');
  for (const l of C.lessonsOf(content, 'intermediate')) p = C.finishLesson(p, l.id, 1, 1, D0, NOW);
  assert.strictEqual(C.resume(content, p, D0).id, 'b-llm', 'that path finished: the paths in order');
  for (const l of C.lessonsOf(content, 'beginner')) p = C.finishLesson(p, l.id, 1, 1, D0, NOW);
  assert.strictEqual(C.resume(content, p, D0).id, 'a-finetune');
  // A stale "last" (a lesson that no longer exists) does not strand anyone.
  assert.strictEqual(C.resume(content, { ...C.blank(), last: { kind: 'lesson', id: 'gone' } }, D0).id, first.id);
  for (const l of content.lessons) p = C.finishLesson(p, l.id, 1, 1, D0, NOW);
  const r = C.resume(content, p, D0);
  assert.deepStrictEqual([r.kind, r.id, r.title], ['cards', 'all', '10 flashcards due'], 'every lesson done: new cards wait');
  // All of today's cards answered: an unread article.
  for (const c of C.session(content, p, 'all', D0)) p = C.answerCard(p, c.id, 'good', D0, NOW);
  assert.deepStrictEqual([C.resume(content, p, D0).kind, C.resume(content, p, D0).id], ['article', content.articles[0].id]);
  for (const a of content.articles) p = C.markRead(p, a.id, true, D0, NOW);
  assert.strictEqual(C.resume(content, p, D0), null, 'everything done, nothing due');
  assert.strictEqual(C.resume(content, p, day(1)).kind, 'cards', 'tomorrow the cards are back');
  // The lesson after this one: through a path, then into the next, then none.
  assert.deepStrictEqual([C.nextLesson(content, 'b-llm').id, C.nextLesson(content, 'b-mcp-use').id, C.nextLesson(content, 'i-mcp-trust').id, C.nextLesson(content, 'a-mcp-protocol'), C.nextLesson(content, 'nope')], ['b-tokens', 'i-temperature', 'a-finetune', null, null]);
});

test('the flashcard scheduler: again keeps a card due today; good grows the gap 1, 3, then by the ease; easy starts at 4 days and grows faster; a gap never shrinks on a right answer and never passes a year', () => {
  let c = C.schedule(undefined, 'good', D0);
  assert.deepStrictEqual(c, { due: day(1), i: 1, e: 2.5, n: 1, l: 0, f: D0 });
  c = C.schedule(c, 'good', day(1));
  assert.deepStrictEqual([c.i, c.due, c.n], [3, day(4), 2]);
  c = C.schedule(c, 'good', day(4));
  assert.deepStrictEqual([c.i, c.due], [8, day(12)], '3 x 2.5, rounded');
  c = C.schedule(c, 'good', day(12));
  assert.deepStrictEqual([c.i, c.e], [20, 2.5]);
  // Again: due today, the ease drops, the lapse is counted, the first day stays.
  const lapsed = C.schedule(c, 'again', day(32));
  assert.deepStrictEqual(lapsed, { due: day(32), i: 0, e: 2.3, n: 5, l: 1, f: D0 });
  const back = C.schedule(lapsed, 'good', day(32));
  assert.deepStrictEqual([back.i, back.due, back.e], [1, day(33), 2.3], 'relearned from a day');
  // Easy.
  let e = C.schedule(undefined, 'easy', D0);
  assert.deepStrictEqual([e.i, e.e, e.due], [4, 2.65, day(4)]);
  e = C.schedule(e, 'easy', day(4));
  assert.deepStrictEqual([e.i, e.e], [14, 2.8], '4 x 2.65 x 1.3, rounded');
  // The ease has a floor and a ceiling.
  let low = C.schedule(undefined, 'again', D0);
  for (let i = 0; i < 20; i++) low = C.schedule(low, 'again', D0);
  assert.deepStrictEqual([low.e, low.i, low.l, low.due], [1.3, 0, 21, D0]);
  let high = C.schedule(undefined, 'easy', D0);
  for (let i = 0; i < 20; i++) high = C.schedule(high, 'easy', D0);
  assert.deepStrictEqual([high.e, high.i], [3, C.LIMITS.interval], 'capped at a year');
  // A right answer never shortens the gap, whatever the ease.
  let g = { due: D0, i: 2, e: 1.3, n: 3, l: 2, f: D0 };
  for (let i = 0; i < 12; i++) { const next = C.schedule(g, 'good', D0); assert.ok(next.i > g.i || next.i === C.LIMITS.interval, `${g.i} -> ${next.i}`); g = next; }
  // The card handed in is not changed; a bad answer is refused; junk is a new card.
  const before = JSON.stringify(c);
  C.schedule(c, 'easy', day(40));
  assert.strictEqual(JSON.stringify(c), before);
  assert.throws(() => C.schedule(c, 'meh', D0), /again, good or easy/);
  assert.deepStrictEqual(C.schedule({ due: 'never', i: -5 }, 'good', D0), { due: day(1), i: 1, e: 2.5, n: 1, l: 0, f: D0 });
  // No clock and no dice anywhere in the rules.
  const src = read('public/fluent-core.js');
  assert.ok(!/Date\.now|Math\.random|new Date\(\)/.test(src), 'today and now are handed in');
});

test('a flashcard sitting: what is due comes first, longest overdue first, then new cards - at most ten new a day across every deck; a card answered "again" is still due today; decks and their counts', () => {
  const cards = C.allCards(content);
  assert.strictEqual(cards.length, content.flashcards.length + content.glossary.length);
  assert.strictEqual(new Set(cards.map((c) => c.id)).size, cards.length);
  assert.ok(cards.every((c) => c.front && c.back && ['basics', 'practice', 'mcp', 'glossary'].includes(c.deck)));
  assert.deepStrictEqual(C.DECKS.map((d) => d.id), ['all', 'basics', 'practice', 'mcp', 'glossary']);
  assert.strictEqual(C.deckCards(content, 'glossary').length, content.glossary.length);
  assert.ok(C.deckCards(content, 'glossary').every((c) => /^g:/.test(c.id)));
  let p = C.blank();
  const first = C.session(content, p, 'all', D0);
  assert.strictEqual(first.length, C.LIMITS.newPerDay, 'ten new cards on day one');
  // Answer four: six new ones are left for today, in any deck.
  for (const c of first.slice(0, 4)) p = C.answerCard(p, c.id, 'good', D0, NOW);
  assert.strictEqual(C.session(content, p, 'all', D0).length, 6);
  assert.strictEqual(C.session(content, p, 'mcp', D0).length, 6, 'the daily limit is shared by every deck');
  // One answered "again" is due today as well as the six new.
  p = C.answerCard(p, first[4].id, 'again', D0, NOW);
  const s2 = C.session(content, p, 'all', D0);
  assert.deepStrictEqual([s2.length, s2[0].id], [6, first[4].id], 'the lapsed card first, then five new');
  for (const c of s2) p = C.answerCard(p, c.id, 'good', D0, NOW);
  assert.strictEqual(C.session(content, p, 'all', D0).length, 0, 'ten started today: done until tomorrow');
  // Tomorrow: the ten are due (1 day), plus ten new.
  const t1 = C.session(content, p, 'all', day(1));
  assert.strictEqual(t1.length, 20);
  assert.ok(t1.slice(0, 10).every((c) => p.cards[c.id]) && t1.slice(10).every((c) => !p.cards[c.id]), 'due before new');
  // Longest overdue first.
  let q = C.blank();
  q.cards = { 'f-predict': { due: day(-1), i: 1, e: 2.5, n: 1, l: 0, f: day(-2) }, 'f-learn': { due: day(-9), i: 1, e: 2.5, n: 1, l: 0, f: day(-10) }, 'f-window': { due: day(5), i: 8, e: 2.5, n: 3, l: 0, f: day(-20) } };
  const s3 = C.session(content, q, 'basics', D0);
  assert.deepStrictEqual(s3.slice(0, 2).map((c) => c.id), ['f-learn', 'f-predict']);
  assert.ok(!s3.some((c) => c.id === 'f-window'), 'not due yet');
  const st = C.deckStats(content, q, 'basics', D0);
  assert.deepStrictEqual([st.started, st.due, st.next, st.learned, st.total, st.sitting], [3, 2, day(5), 0, C.deckCards(content, 'basics').length, 12]);
  q.cards['f-window'].i = 30;
  assert.strictEqual(C.deckStats(content, q, 'basics', D0).learned, 1, 'three weeks or more counts as learned');
  // A card whose content was removed is ignored, not a crash.
  q.cards['f-gone'] = { due: day(-3), i: 1, e: 2.5, n: 1, l: 0, f: day(-4) };
  assert.ok(!C.session(content, q, 'all', D0).some((c) => c.id === 'f-gone'));
  // Answering records the day and leaves the old progress alone.
  const was = JSON.stringify(q);
  const after = C.answerCard(q, 'f-predict', 'easy', D0, NOW);
  assert.strictEqual(JSON.stringify(q), was);
  assert.deepStrictEqual([after.cards['f-predict'].n, after.days], [2, [D0]]);
});

test('reading progress back: anything from storage, a request or the network is made safe - known keys only, real days, bounded counts, no way to grow without limit', () => {
  assert.deepStrictEqual(C.clean(null), C.blank());
  assert.deepStrictEqual(C.clean('{"done":{}}'), C.blank());
  assert.deepStrictEqual(C.clean([1, 2]), C.blank());
  const dirty = {
    v: 99, done: { 'b-llm': D0, 'BAD ID': D0, 'b-x': 'yesterday', '__proto__': D0, 'b-y': '2026-02-30' },
    checks: { 'b-llm': { right: 9, total: 2 }, 'b-z': { right: 1, total: 0 }, 'b-q': 'no' },
    read: { 't-evals': D0, 't-x': 5 },
    quiz: { 'path-beginner': { best: 99, last: -4, of: 10, n: 0, at: D0 }, 'sec-mcp': { best: 1, of: 10, at: 'soon' } },
    cards: { 'g:token': { due: D0, i: 9999, e: 99, n: -3, l: 1.7 }, 'f-predict': { due: 'x' }, 'bad key!': { due: D0 } },
    ex: { 'x-email': { at: D0, met: 9, of: 5 }, 'x-bad': {} },
    days: [D0, D0, 'nope', day(-1), 20261213, null],
    last: { kind: 'lesson', id: '<script>' }, seen: 'never', t: -5, extra: 'dropped', html: '<img>',
  };
  const p = C.clean(dirty);
  assert.deepStrictEqual(Object.keys(p).sort(), ['cards', 'checks', 'days', 'done', 'ex', 'last', 'quiz', 'read', 'seen', 't', 'v']);
  assert.deepStrictEqual(p.done, { 'b-llm': D0 });
  assert.deepStrictEqual(p.checks, { 'b-llm': { right: 2, total: 2 } });
  assert.deepStrictEqual(p.read, { 't-evals': D0 });
  assert.deepStrictEqual(p.quiz, { 'path-beginner': { best: 10, last: 0, of: 10, n: 1, at: D0 } });
  assert.deepStrictEqual(p.cards, { 'g:token': { due: D0, i: C.LIMITS.interval, e: 3, n: 0, l: 1, f: D0 } });
  assert.deepStrictEqual(p.ex, { 'x-email': { at: D0, met: 5, of: 5 } });
  assert.deepStrictEqual([p.days, p.last, p.seen, p.t, p.v], [[day(-1), D0], null, '', 0, 1]);
  assert.ok(!JSON.stringify(p).includes('<'));
  assert.strictEqual(Object.getPrototypeOf(p.done), Object.prototype);
  // Bounded.
  const big = { done: {}, cards: {}, days: [] };
  for (let i = 0; i < 5000; i++) { big.done['l-' + i] = D0; big.cards['c-' + i] = { due: D0, i: 1, e: 2.5, n: 1, l: 0 }; big.days.push(C.addDays('2000-01-01', i)); }
  const capped = C.clean(big);
  assert.deepStrictEqual([Object.keys(capped.done).length, Object.keys(capped.cards).length, capped.days.length], [C.LIMITS.keys, C.LIMITS.keys, C.LIMITS.days]);
  assert.strictEqual(capped.days[capped.days.length - 1], C.addDays('2000-01-01', 4999), 'the newest days are the ones kept');
  assert.ok(JSON.stringify(capped).length < 200000, 'fits well inside what the server accepts');
  // Clean is stable: cleaning twice changes nothing.
  assert.deepStrictEqual(C.clean(p), p);
});

test('two copies of one learner’s progress become one, and nothing done is lost: lessons done on either, the earlier day, the better scores, every active day, and for a flashcard the copy reviewed more', () => {
  let phone = C.blank(), laptop = C.blank();
  phone = C.finishLesson(phone, 'b-llm', 1, 2, day(-3), NOW - 3000);
  phone = C.finishLesson(phone, 'b-tokens', 3, 3, day(-2), NOW - 2000);
  phone = C.finishQuiz(phone, 'path-beginner', 7, 10, day(-2), NOW - 1900);
  phone = C.answerCard(phone, 'f-predict', 'good', day(-2), NOW - 1800);
  phone = C.markRead(phone, 't-evals', true, day(-2), NOW - 1700);
  laptop = C.finishLesson(laptop, 'b-llm', 2, 2, day(-1), NOW - 1000);
  laptop = C.finishLesson(laptop, 'i-rag', 1, 2, day(-1), NOW - 900);
  laptop = C.finishQuiz(laptop, 'path-beginner', 5, 10, day(-1), NOW - 800);
  laptop = C.answerCard(laptop, 'f-predict', 'good', day(-1), NOW - 700);
  laptop = C.answerCard(laptop, 'f-predict', 'good', D0, NOW - 600);
  laptop = C.answerCard(laptop, 'g:token', 'easy', D0, NOW - 500);
  laptop = C.finishExercise(laptop, 'x-email', 3, 5, D0, NOW - 400);
  laptop = C.openItem(laptop, 'lesson', 'i-tools', NOW - 300);
  laptop = C.seeFeed(laptop, '2026-12-13', NOW - 200);
  const m = C.merge(phone, laptop);
  assert.deepStrictEqual(m.done, { 'b-llm': day(-3), 'b-tokens': day(-2), 'i-rag': day(-1) }, 'done on either is done; the earlier day');
  assert.deepStrictEqual(m.checks['b-llm'], { right: 2, total: 2 }, 'the better check');
  assert.deepStrictEqual(m.quiz['path-beginner'], { best: 7, of: 10, last: 5, n: 1, at: day(-1) }, 'the best score, the latest sitting');
  assert.deepStrictEqual([m.cards['f-predict'].n, m.cards['f-predict'].due, Boolean(m.cards['g:token'])], [2, laptop.cards['f-predict'].due, true], 'the copy reviewed more');
  assert.deepStrictEqual([m.read, m.ex['x-email'].met, m.days, m.last, m.seen, m.t], [{ 't-evals': day(-2) }, 3, [day(-3), day(-2), day(-1), D0], { kind: 'lesson', id: 'i-tools' }, '2026-12-13', NOW - 200]);
  // Either way round, twice over, and with itself: the same.
  assert.ok(C.same(C.merge(laptop, phone), m), 'the order does not matter');
  assert.ok(C.same(C.merge(m, phone), m) && C.same(C.merge(m, laptop), m) && C.same(C.merge(m, m), m), 'merging again changes nothing');
  assert.ok(C.same(C.merge(phone, C.blank()), phone) && C.same(C.merge(null, phone), phone) && C.same(C.merge('junk', undefined), C.blank()));
  // Nothing either side had is missing, whatever the two sides are.
  for (const [a, b] of [[phone, laptop], [laptop, phone], [m, C.blank()]]) {
    const out = C.merge(a, b);
    for (const side of [a, b]) {
      for (const k of Object.keys(side.done)) assert.ok(out.done[k] <= side.done[k]);
      for (const k of Object.keys(side.cards)) assert.ok(out.cards[k].n >= side.cards[k].n);
      for (const d of side.days) assert.ok(out.days.includes(d));
      for (const k of Object.keys(side.quiz)) assert.ok(out.quiz[k].best >= side.quiz[k].best);
    }
  }
  assert.ok(!C.same(phone, laptop) && C.same(phone, clone(phone)));
  // The inputs are left alone.
  const was = JSON.stringify(phone);
  C.merge(phone, laptop);
  assert.strictEqual(JSON.stringify(phone), was);
});

test('glossary search as you type: the start of the term first, then the start of any word, then anywhere, other names, then the definition; no query is every term in order', () => {
  const g = content.glossary;
  const all = C.searchTerms(g, '');
  assert.strictEqual(all.length, g.length);
  assert.deepStrictEqual(all.map((t) => t.term.toLowerCase()), all.map((t) => t.term.toLowerCase()).sort());
  const tok = C.searchTerms(g, 'tok').map((t) => t.id);
  assert.deepStrictEqual(tok.slice(0, 2), ['token', 'tokenizer'], 'terms that start with it come first');
  assert.ok(tok.includes('max-tokens') && tok.indexOf('max-tokens') > 1 && tok.includes('context-window'), 'then a word that starts with it, then definitions that mention it');
  assert.strictEqual(C.searchTerms(g, 'RAG')[0].id, 'rag', 'found by the name in brackets, whatever the case');
  assert.strictEqual(C.searchTerms(g, 'mcp')[0].id, 'mcp');
  assert.ok(C.searchTerms(g, 'function').some((t) => t.id === 'function-calling'));
  assert.ok(C.searchTerms(g, 'multishot').some((t) => t.id === 'few-shot'), 'found by another name');
  assert.ok(C.searchTerms(g, '  Prompt  ').length >= 4, 'spaces round the query do not matter');
  assert.deepStrictEqual(C.searchTerms(g, 'zzzzqq'), []);
  assert.deepStrictEqual(C.searchTerms(g, '<script>'), []);
  const map = C.termMap(g);
  assert.strictEqual(map.token, 'Token');
  assert.strictEqual(Object.keys(map).length, g.length);
});

/* ================= the device ================= */

test('what the device keeps: two keys and nothing else; storage that refuses still works for the visit; drafts are bounded; the page touches storage only through fluent-store.js', () => {
  assert.deepStrictEqual(Object.values(S.KEYS), ['fluent-progress-v1', 'fluent-drafts-v1']);
  const mem = {};
  const st = S.create({ getItem: (k) => (k in mem ? mem[k] : null), setItem: (k, v) => { mem[k] = v; }, removeItem: (k) => { delete mem[k]; } });
  assert.deepStrictEqual(st.getProgress(), C.blank());
  const p = C.finishLesson(C.blank(), 'b-llm', 2, 2, D0, NOW);
  st.putProgress(p);
  assert.deepStrictEqual(st.getProgress(), p);
  assert.deepStrictEqual(JSON.parse(mem['fluent-progress-v1']), p, 'stored clean');
  mem['fluent-progress-v1'] = '{broken';
  assert.deepStrictEqual(st.getProgress(), C.blank(), 'a damaged record is a fresh start, not a crash');
  mem['fluent-progress-v1'] = JSON.stringify({ done: { 'b-llm': D0, '<x>': D0 }, evil: 1 });
  assert.deepStrictEqual(st.getProgress().done, { 'b-llm': D0 });
  st.putDraft('x-email', 'a draft');
  st.putDraft('x-summary', 'y'.repeat(S.MAX_DRAFT + 500));
  assert.deepStrictEqual([st.getDrafts()['x-email'], st.getDrafts()['x-summary'].length], ['a draft', S.MAX_DRAFT]);
  st.putDraft('x-email', '');
  assert.ok(!('x-email' in st.getDrafts()), 'an emptied draft is removed');
  for (let i = 0; i < 60; i++) st.putDraft('x-' + i, 'd');
  assert.ok(Object.keys(st.getDrafts()).length <= S.MAX_DRAFTS);
  assert.deepStrictEqual(S.cleanDrafts({ 'BAD ID': 'x', ok: 5, 'x-ok': 'yes' }), { 'x-ok': 'yes' });
  assert.strictEqual(st.persistent(), true);
  st.reset();
  assert.deepStrictEqual([Object.keys(mem), st.getProgress(), st.getDrafts()], [[], C.blank(), {}]);
  // Storage that throws (a private window): everything still works, in memory.
  const dead = S.create({ getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); }, removeItem() { throw new Error('blocked'); } });
  dead.putProgress(p); dead.putDraft('x-email', 'still here');
  assert.deepStrictEqual([dead.getProgress(), dead.getDrafts(), dead.persistent()], [p, { 'x-email': 'still here' }, false]);
  dead.reset();
  assert.deepStrictEqual(dead.getProgress(), C.blank());
  const js = read('public/app.js');
  assert.strictEqual((js.match(/localStorage/g) || []).length, 1, 'one mention: handing it to the store');
  assert.ok(!/sessionStorage|indexedDB|document\.cookie/.test(js));
});

/* ================= the look and the promises ================= */

test('every text colour holds 4.5:1 on its surface in both themes; the lab card’s two colours hold white text, stand 14+ in CIE Lab from every earlier card (20+ from the cards that demand it) and its emoji is on no other card - drop #88, dated 2026-12-13, an Erik-requested app outside the alternation; 44px targets; motion only when asked for; system fonts only', () => {
  const css = read('public/app.css');
  const tokens = (block) => Object.fromEntries([...block.matchAll(/--([a-z0-9-]+):\s*(#[0-9a-f]{6})/gi)].map((m) => [m[1], m[2].toLowerCase()]));
  const light = tokens(css.slice(css.indexOf(':root {'), css.indexOf('@media (prefers-color-scheme: dark)')));
  const darkBlock = css.slice(css.indexOf(':root[data-theme="dark"]'));
  const dark = tokens(darkBlock.slice(0, darkBlock.indexOf('}')));
  assert.deepStrictEqual(tokens(css.slice(css.indexOf('@media (prefers-color-scheme: dark)'), css.indexOf(':root[data-theme="dark"]'))), dark, 'both dark blocks agree');
  assert.deepStrictEqual([light.bg, dark.bg, light.accent, dark.accent], ['#ffffff', '#000000', '#400048', '#e9b8f0']);
  for (const [name, t] of [['light', light], ['dark', dark]]) {
    const ok = (fg, bg, min) => assert.ok(ratio(t[fg], t[bg]) >= (min || 4.5), `${name} ${fg} on ${bg}: ${ratio(t[fg], t[bg]).toFixed(2)}`);
    for (const fg of ['text', 'muted', 'link']) for (const bg of ['bg', 'card2', 'sheet']) ok(fg, bg);
    ok('accent-ink', 'accent'); ok('link', 'accent-bg'); ok('text', 'accent-bg'); ok('accent', 'accent-bg'); ok('bg', 'text'); ok('accent', 'bg'); ok('accent', 'sheet');
    for (const k of ['good', 'warn', 'bad']) { ok(k, `${k}-bg`); ok(k, 'bg'); ok(k, 'sheet'); }
    // An answered option: its text on the tint, and the mark's letter on the solid colour.
    ok('text', 'good-bg'); ok('text', 'bad-bg'); ok('bg', 'good'); ok('bg', 'bad');
    // The ring, the brand dot and control outlines are shapes, not text.
    ok('accent', 'card2', 3); ok('brand', 'bg', 3); ok('line2', 'bg', 1.3);
  }
  const LAB = require('../../../lab');
  const lab = LAB.get('fluent');
  assert.ok(lab, 'Fluent is in lab.js');
  assert.deepStrictEqual([lab.dropped, lab.status, LAB.APPS.indexOf(lab) + 1], ['2026-12-13', 'testing', 88]);
  assert.deepStrictEqual([lab.color, lab.color2, light.brand], ['#400048', '#585c3c', '#400048']);
  assert.ok(ratio('#ffffff', lab.color) >= 4.5 && ratio('#ffffff', lab.color2) >= 4.5, 'the lab card colours hold white text');
  const STRICT = ['snug', 'ladle', 'spotted', 'reset', 'trek', 'stars', 'punch', 'arrivals', 'baste', 'doorbuster'];
  const mineAt = LAB.APPS.indexOf(lab);
  const VS = String.fromCharCode(0xFE0F);
  LAB.APPS.forEach((a, i) => {
    if (a.slug === 'fluent') return;
    assert.notStrictEqual(a.emoji.split(VS).join(''), lab.emoji.split(VS).join(''), `${a.slug} has the same emoji`);
    // A later card answers for its own distance - including the daily run's
    // own 2026-12-13 drop, which lands beside this one on main.
    if (i > mineAt) return;
    const min = STRICT.includes(a.slug) ? 20 : 14;
    for (const c of [a.color, a.color2]) for (const mine of [lab.color, lab.color2]) assert.ok(labDist(mine, c) >= min, `${mine} is ${labDist(mine, c).toFixed(1)} from ${a.slug}'s ${c}`);
  });
  assert.ok([LAB.get('tells').color, LAB.get('tells').color2].some((c) => labDist(lab.color, c).toFixed(1) === '14.4'));
  assert.ok([LAB.get('stroll').color, LAB.get('stroll').color2].some((c) => labDist(lab.color2, c).toFixed(1) === '14.2'));
  assert.deepStrictEqual([ratio('#ffffff', lab.color).toFixed(2), ratio('#ffffff', lab.color2).toFixed(2)], ['16.01', '6.97']);
  assert.strictEqual(lab.features.length, 4);
  assert.ok(/no sign-in/i.test(lab.blurb) && /no AI is called/i.test(lab.blurb));
  assert.ok(read('public/icon.svg').includes(lab.color) && read('public/manifest.webmanifest').includes(lab.color));
  // Targets.
  assert.match(css, /\.btn \{[^}]*min-height: 48px/); assert.match(css, /\.btn\.small \{[^}]*min-height: 44px/);
  assert.match(css, /\.opt \{[^}]*min-height: 52px/); assert.match(css, /\.tabbar button \{[^}]*min-height: 48px/);
  assert.match(css, /\.item \{[^}]*min-height: 56px/); assert.match(css, /\.input \{[^}]*min-height: 48px/);
  assert.match(css, /\.link-btn \{[^}]*min-height: 44px/); assert.match(css, /\.crumb \{[^}]*min-height: 44px/);
  assert.match(css, /\.term \{[^}]*min-width: 28px;[^}]*padding: 12px 8px; margin: -12px -8px/, 'a term inside a sentence still has a 44px touch area, without moving the line');
  assert.match(css, /\.gl button \{[^}]*min-height: 44px/); assert.match(css, /\.ibtn \{[^}]*width: 44px; height: 44px/);
  assert.match(css, /\.seg button \{[^}]*min-height: 44px/); assert.match(css, /\.codebox \.bar \.btn \{[^}]*min-height: 44px/);
  // Motion only when asked for.
  const motionAt = css.indexOf('@media (prefers-reduced-motion: no-preference)');
  const printAt = css.indexOf('@media print');
  assert.ok(motionAt > 0 && printAt > motionAt);
  const outside = css.slice(0, motionAt) + css.slice(printAt);
  assert.ok(!/\b(animation|transition)\s*:/.test(outside) && !/@keyframes/.test(outside), 'every animation sits inside prefers-reduced-motion: no-preference');
  assert.ok(!/prefers-reduced-motion:\s*reduce/.test(css));
  // System fonts only; nothing fetched; no gradients or textures.
  assert.ok(!/@font-face|@import|url\(|gradient\(/.test(css));
  assert.match(css, /font: 400 1rem\/1\.5 -apple-system, BlinkMacSystemFont, system-ui/);
  // One accent: no other hue is written into a rule.
  const body = css.slice(css.indexOf('* { box-sizing'));
  assert.deepStrictEqual([...new Set(body.match(/#[0-9a-f]{3,6}\b/gi) || [])].sort(), ['#000', '#fff'], 'rules use the tokens (print aside)');
});

test('the page’s promises: no inline script, style or handler anywhere; the banner is loaded; every content file is loaded, in the order Node reads them; no model, no SDK, no font, no outside request', () => {
  const html = read('public/index.html');
  assert.ok(!/<script(?![^>]*\bsrc=)/.test(html), 'no inline script');
  assert.ok(!/\son[a-z]+\s*=|\sstyle\s*=|<style/i.test(html), 'no handler, no style attribute, no style block');
  assert.ok(html.includes('<script src="verify-banner.js" data-mount="api/auth" defer></script>'));
  const srcs = [...html.matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]);
  assert.ok(srcs.every((s) => !/^(https?:)?\/\//.test(s) && !s.startsWith('/')), 'every script is the app’s own, by a relative path');
  const want = ['content/glossary.js', ...content.FILES.lessons.map((f) => `content/${f}.js`), 'content/quiz.js', 'content/flashcards.js', ...content.FILES.articles.map((f) => `content/${f}.js`), 'content/exercises.js', 'content/guides.js', 'fluent-core.js', 'fluent-store.js', 'passkey-client.js', 'verify-banner.js', 'app.js'];
  assert.deepStrictEqual(srcs, want);
  for (const s of srcs) assert.ok(fs.existsSync(path.join(ROOT, 'public', s)), s);
  // Every content file on disk is one of those (nothing written and forgotten).
  const onDisk = fs.readdirSync(path.join(ROOT, 'public', 'content')).filter((f) => f.endsWith('.js') && f !== 'index.js').map((f) => `content/${f}`).sort();
  assert.deepStrictEqual(onDisk, srcs.filter((s) => s.startsWith('content/')).sort());
  assert.ok(!/href="https?:|src="https?:/.test(html.replace(/<!-- lab:og[\s\S]*?<!-- \/lab:og -->/, '')), 'nothing loaded from another origin');
  const js = read('public/app.js');
  assert.ok(!/\.style\.|setAttribute\('style'|style="/.test(js), 'the page writes no style attribute');
  assert.ok(!/\beval\(|new Function\(|document\.write|insertAdjacentHTML/.test(js));
  assert.ok(!/https?:\/\//.test(js), 'the page itself names no outside address');
  assert.match(js, /var BASE = location\.pathname\.replace\(\/\[\^\/\]\*\$\/, ''\);/);
  for (const m of js.matchAll(/fetch\(([^,)]+)/g)) assert.match(m[1].trim(), /^BASE \+ /, 'every request is relative to BASE');
  // No model anywhere.
  const pkg = JSON.parse(read('package.json'));
  assert.deepStrictEqual(Object.keys(pkg.dependencies).sort(), ['@google-cloud/firestore', '@simplewebauthn/server', 'express']);
  assert.match(pkg.scripts.test, /^REQUIRE_VERIFIED_FOR_FREE_AI=0 FLUENT_MEMORY=1 node test\/run\.js$/);
  const server = read('server.js');
  assert.ok(!/anthropic|openai|gemini|vertex|requireBudget|LAB_AI_GUARD/i.test(server.replace(/^\s*\/\/.*$/gm, '')), 'the server calls no model and spends nothing');
  assert.ok(!/\bNotification\b|PushManager|pushManager|serviceWorker|web-push|vapid/i.test(js + server + html), 'no push, by design: see PROPOSAL-notifications.md');
  assert.ok(fs.existsSync(path.join(ROOT, 'PROPOSAL-notifications.md')) && fs.existsSync(path.join(ROOT, 'PROPOSAL-whats-new-feed.md')));
  // The memory store is refused on Cloud Run.
  const r = spawnSync(process.execPath, ['-e', "require('./lib/store')"], { cwd: ROOT, env: { ...process.env, FLUENT_MEMORY: '1', K_SERVICE: 'challenge' } });
  assert.ok(r.status !== 0 && /refused on Cloud Run/.test(String(r.stderr)));
});

/* ================= over HTTP, mounted under /fluent ================= */

let base = '';
function client(ip = '203.0.113.9') {
  const cookies = {};
  const call = async (method, url, body, headers = {}, raw) => {
    const cookie = Object.entries(cookies).map(([k, v]) => `${k}=${v}`).join('; ');
    const res = await fetch(base + url, {
      method, redirect: 'manual',
      headers: { ...(raw === undefined ? { 'Content-Type': 'application/json' } : {}), 'X-Forwarded-For': ip, ...(cookie ? { Cookie: cookie } : {}), ...headers },
      body: raw !== undefined ? raw : (body === undefined ? undefined : JSON.stringify(body)),
    });
    for (const c of res.headers.getSetCookie ? res.headers.getSetCookie() : []) { const [kv] = c.split(';'); const i = kv.indexOf('='); cookies[kv.slice(0, i)] = kv.slice(i + 1); }
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch (e) { json = null; }
    return { status: res.status, json, text, headers: res.headers };
  };
  call.cookies = cookies;
  return call;
}
const mail = (who) => `${who}${AT}example.com`;
async function register(who, c) {
  c = c || client();
  const r = await c('POST', '/api/auth/register', { email: mail(who), password: 'a long enough password' });
  assert.strictEqual(r.status, 200, r.text);
  return c;
}
async function login(who) {
  const c = client();
  const r = await c('POST', '/api/auth/login', { email: mail(who), password: 'a long enough password' });
  assert.strictEqual(r.status, 200, r.text);
  return c;
}

test('the page: served under the mount with a script CSP and no cookie; the content, the feed and the snippets are plain files; a snippet is text whatever its name ends in; nothing outside public is served', async () => {
  const c = client();
  const page = await c('GET', '/');
  assert.strictEqual(page.status, 200);
  assert.match(page.headers.get('content-security-policy'), /^script-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'self' https:\/\/strongtechnicalconsulting\.com/);
  assert.deepStrictEqual([page.headers.get('x-content-type-options'), page.headers.get('referrer-policy'), page.headers.get('x-powered-by')], ['nosniff', 'no-referrer', null]);
  assert.ok(page.text.includes('<title>Fluent - ') && page.text.includes('verify-banner.js'));
  assert.deepStrictEqual(Object.keys(c.cookies), [], 'looking around sets no cookie');
  // Any path is the page (the routes are in the #fragment), but never a missing content file.
  assert.strictEqual((await c('GET', '/anything/else')).status, 200);
  const miss = await c('GET', '/content/nope.js');
  assert.deepStrictEqual([miss.status, /<html/i.test(miss.text)], [404, false], 'a missing data file is a 404, not the page');
  const feed = await c('GET', '/content/feed.json');
  assert.deepStrictEqual([feed.status, feed.json.entries.length], [200, content.feed.entries.length]);
  for (const f of ['api-typescript.ts.txt', 'mcp-server-python.py.txt', 'mcp-project-config.json.txt', 'api-curl.sh.txt']) {
    const s = await c('GET', `/content/snippets/${f}`);
    assert.deepStrictEqual([s.status, s.headers.get('content-type')], [200, 'text/plain; charset=utf-8'], f);
    assert.strictEqual(s.text, read(`public/content/snippets/${f}`));
  }
  for (const f of ['fluent-core.js', 'content/glossary.js', 'app.css', 'icon.svg', 'manifest.webmanifest']) assert.strictEqual((await c('GET', `/${f}`)).status, 200, f);
  for (const f of ['/server.js', '/package.json', '/lib/store.js', '/content/../../server.js', '/test/run.js', '/CLAUDE.md']) {
    const r = await c('GET', f);
    assert.ok(!r.text.includes('require(') && !r.text.includes('"dependencies"') && !r.text.includes('# For Claude'), f);
  }
  const health = await c('GET', '/api/health');
  assert.deepStrictEqual(health.json, { ok: true, store: 'memory' });
  const me = await c('GET', '/api/me');
  assert.deepStrictEqual([me.json, me.headers.get('cache-control'), me.headers.get('x-robots-tag')], [{ signedIn: false }, 'no-store', 'noindex, nofollow']);
  assert.strictEqual((await c('GET', '/api/nothing')).status, 404);
});

test('no account: everything is the page’s; the progress routes ask for a sign-in and store nothing', async () => {
  const c = client();
  for (const [m, body] of [['GET'], ['PUT', { progress: C.blank() }], ['DELETE']]) {
    const r = await c(m, '/api/progress', body);
    assert.strictEqual(r.status, 401, m);
  }
  assert.ok(!store._dump().includes('"progress"') || !/b-llm/.test(store._dump()));
});

test('signed in: progress is saved to the account and merged, never overwritten - a second device with older progress loses nothing and takes nothing away; what is stored is filed under an HMAC, with no address and no account id', async () => {
  const phone = await register('learner');
  const me = await phone('GET', '/api/me');
  assert.deepStrictEqual(me.json, { signedIn: true, email: mail('learner'), sync: true });
  const empty = await phone('GET', '/api/progress');
  assert.deepStrictEqual([empty.status, empty.json.progress, empty.headers.get('cache-control')], [200, C.blank(), 'no-store']);
  let p = C.finishLesson(C.blank(), 'b-llm', 2, 2, D0, NOW);
  p = C.answerCard(p, 'f-predict', 'good', D0, NOW + 1);
  const saved = await phone('PUT', '/api/progress', { progress: p });
  assert.deepStrictEqual([saved.status, saved.json.progress], [200, p]);
  // The laptop signs in with different, older progress of its own.
  const laptop = await login('learner');
  let q = C.finishLesson(C.blank(), 'i-rag', 1, 2, day(-5), NOW - 9000);
  q = C.finishQuiz(q, 'sec-mcp', 8, 10, day(-5), NOW - 8000);
  const merged = await laptop('PUT', '/api/progress', { progress: q });
  assert.ok(C.same(merged.json.progress, C.merge(p, q)), 'the answer is both devices’ progress');
  assert.deepStrictEqual(Object.keys(merged.json.progress.done).sort(), ['b-llm', 'i-rag']);
  // The phone reads it back: the laptop's lesson is there, its own is still there.
  const back = await phone('GET', '/api/progress');
  assert.ok(C.same(back.json.progress, C.merge(p, q)));
  // A stale copy sent later takes nothing away.
  const stale = await phone('PUT', '/api/progress', { progress: C.blank() });
  assert.ok(C.same(stale.json.progress, C.merge(p, q)), 'an empty copy cannot erase the account');
  // What is stored.
  const tag = ownerTag((await identityStore.list('users'))[0].id);
  const doc = await store.get('progress', tag);
  assert.deepStrictEqual(Object.keys(doc).sort(), ['id', 'p', 'updatedAt']);
  assert.match(tag, /^[A-Za-z0-9_-]{27}$/);
  const dump = store._dump();
  assert.ok(!dump.includes(AT) && !dump.includes('example.com') && !dump.includes('learner'), 'no address is stored with the progress');
  const uid = (await identityStore.list('users'))[0].id;
  assert.ok(!dump.includes(uid), 'nor the account id');
  // Another account sees none of it.
  const other = await register('someone-else');
  assert.deepStrictEqual((await other('GET', '/api/progress')).json.progress, C.blank());
  assert.notStrictEqual(ownerTag('a'), ownerTag('b'));
  // Deleting the account's copy.
  assert.deepStrictEqual((await phone('DELETE', '/api/progress')).json, { ok: true });
  assert.deepStrictEqual((await laptop('GET', '/api/progress')).json.progress, C.blank());
  assert.strictEqual(await store.get('progress', tag), null);
});

test('what the server accepts: JSON from its own page only; hostile progress is cleaned before it is stored; a body too large, a wrong shape and another site are refused; saving is rate limited per account', async () => {
  const c = await register('careful');
  const hostile = { done: { 'b-llm': D0, '<script>alert(1)</script>': D0, '__proto__': D0 }, cards: { 'f-predict': { due: D0, i: 1e9, e: 'x', n: 1, l: 0 } }, days: ['<img src=x>', D0], admin: true, last: { kind: 'lesson', id: '../../etc' } };
  const r = await c('PUT', '/api/progress', { progress: hostile, role: 'owner' });
  assert.strictEqual(r.status, 200);
  assert.deepStrictEqual([r.json.progress.done, r.json.progress.days, r.json.progress.last, r.json.progress.cards['f-predict'].i], [{ 'b-llm': D0 }, [D0], null, C.LIMITS.interval]);
  assert.ok(!store._dump().includes('<') && !store._dump().includes('admin'));
  for (const bad of [{}, { progress: 'x' }, { progress: [1] }, { progress: null }]) assert.strictEqual((await c('PUT', '/api/progress', bad)).status, 400, JSON.stringify(bad));
  assert.strictEqual((await c('PUT', '/api/progress', undefined, {}, '{not json')).status, 415, 'a body with no JSON content type');
  assert.strictEqual((await c('PUT', '/api/progress', undefined, { 'Content-Type': 'application/json' }, '{not json')).status, 400);
  assert.strictEqual((await c('PUT', '/api/progress', undefined, { 'Content-Type': 'text/plain' }, JSON.stringify({ progress: {} }))).status, 415, 'a form-shaped post is refused');
  const big = await c('PUT', '/api/progress', { progress: { pad: 'x'.repeat(400000) } });
  assert.deepStrictEqual([big.status, big.json.error], [413, 'That is too much to send at once.']);
  // Another site.
  for (const h of [{ 'Sec-Fetch-Site': 'cross-site' }, { 'Sec-Fetch-Site': 'same-site' }, { Origin: 'https://evil.example' }]) {
    const x = await c('PUT', '/api/progress', { progress: C.blank() }, h);
    assert.deepStrictEqual([x.status, x.json.error], [403, 'That came from another site.'], JSON.stringify(h));
    assert.strictEqual((await c('DELETE', '/api/progress', undefined, h)).status, 403);
  }
  assert.strictEqual((await c('PUT', '/api/progress', { progress: C.blank() }, { 'Sec-Fetch-Site': 'same-origin', Origin: base.replace(/\/fluent$/, '') })).status, 200, 'its own page is let through');
  // A save that changes nothing writes nothing.
  const before = (await store.get('progress', ownerTag((await identityStore.list('users')).find((u) => u.email === mail('careful')).id))).updatedAt;
  await c('PUT', '/api/progress', { progress: { done: { 'b-llm': D0 } } });
  const after = (await store.get('progress', ownerTag((await identityStore.list('users')).find((u) => u.email === mail('careful')).id))).updatedAt;
  assert.strictEqual(after, before);
  // The limit.
  const busy = await register('busy');
  let last = null;
  for (let i = 0; i < LIMITS.savesPerUser + 1; i++) last = await busy('PUT', '/api/progress', { progress: C.blank() });
  assert.deepStrictEqual([last.status, /this device still has your progress/.test(last.json.error)], [429, true]);
  assert.strictEqual((await busy('GET', '/api/progress')).status, 200, 'reading is not stopped');
  assert.strictEqual((await c('PUT', '/api/progress', { progress: C.blank() })).status, 200, 'and another account is not held up');
});

/* ---------------- run ---------------- */

(async () => {
  const hostApp = express();
  hostApp.set('trust proxy', 1);
  hostApp.disable('x-powered-by');
  hostApp.use('/fluent', app);
  const server = http.createServer(hostApp).listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/fluent`;
  let failed = 0;
  for (const t of tests) {
    try { await t.fn(); console.log(`  ok  ${t.name}`); } catch (err) { failed++; console.log(`  FAIL ${t.name}\n       ${err.stack.split('\n').slice(0, 8).join('\n       ')}`); }
  }
  server.close();
  console.log(`\n${tests.length - failed}/${tests.length} passed`);
  process.exit(failed ? 1 : 0);
})();
