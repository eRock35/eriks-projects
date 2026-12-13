# For Claude: Fluent

An AI learning app: understand how models work, then use them well. Three
paths of short lessons (Beginner, Intermediate, Advanced), each lesson ending
in a quick check; quizzes and spaced flashcards; longer articles; a "What's
new" feed; a glossary; and hands-on exercises with copy-ready code for the
Claude API and MCP.

Built 2026-12-13 as drop #88. **An Erik-requested app, outside the daily
alternation** (he approved the plan on 2026-12-12), like Inside Joke, Flight
and As Filed. It carries the date 2026-12-12 (the day he approved it; shipped on the 13th),
so **the daily run on 2026-12-13 still builds its own drop** - the job skips a
day whose date already has an entry. Two drops on one
date order by their place in `lab.js`. The next regular drop is the opposite
kind of the newest *daily* drop, not of this one.

**When this branch is merged:** `lab.js`, `og-manifest.json`,
`public/og/lab.png`, `public/index.html`, `build-stats.json`, `TOKENS.md` and
`scripts/sync-shared.js` will all conflict with the daily drop that landed
on main in the meantime. Keep both entries (Fluent's drop number may become
#89 if the daily drop sorts first - then change the `88` in `test/run.js`
and re-check the colour test, which only measures against EARLIER cards),
then re-run `npm run og` and the ledger's `--stats` line so the landing card
and the totals are redrawn from the merged `lab.js`.

## The name

"Fluent" is the goal, in one word: not "aware of AI", not "certified", but
able to read it, speak it and use it without stopping to translate. It is
short, it is not a pun, and it says what the learner gets rather than what
the app is. Considered and passed over: Primer (suggests beginners only,
and the app goes to advanced), Tutor (implies a model answering questions,
and no model is called), Grok (someone's product).

## What it does

- **Home** (`#home`): "Continue" resumes in one tap (the lesson left open;
  else the next one not done; else flashcards due; else an unread article),
  the streak, lessons done, cards to review, a ring per path, the two newest
  feed entries.
- **Learn** (`#learn`, `#path/<id>`, `#lesson/<id>`): 36 lessons, 12 a path,
  in three sections each: AI basics, best practices, MCP. A lesson is a 3-4
  minute read (the test holds every one to 3-6 minutes at 200 words a
  minute) and ends in a check of 1-3 questions: multiple choice, true/false,
  order-the-steps, or spot-the-problem-in-this-prompt. Right or wrong, the
  explanation is shown. **A lesson is done when its check is answered**, not
  when it is answered correctly.
- **Practice** (`#practice`): six quizzes (one per path, one per section;
  ten questions drawn from a bank of 42 plus the lessons' own 84, a
  different set each sitting), flashcards (`#cards`: 61 written cards plus
  one per glossary term; again / good / easy), exercises (`#exercises`: 8
  prompt rewrites and 6 MCP exercises), and 8 code guides (`#guides`).
- **Read** (`#library`, `#article/<id>`, `#new`): 10 articles of 6-7
  minutes with mark-as-read, and the What's new feed.
- **Glossary** (`#glossary`): 99 terms, search as you type. A term in a
  lesson or article is a button that opens its definition in a sheet.
- **Account** (optional): signed in, progress is merged with the account's
  copy so it follows the learner to another device. Nothing else needs it.

**Where it lives:** `challenge/apps/fluent`, served at
`challenge.strongtechnicalconsulting.com/fluent/`, data in the `fluent_progress`
collection of the lab's `challenge` database. See `challenge/CLAUDE.md`.
Every browser URL is relative to `BASE`; keep it that way.

## No model

**No model is called anywhere in Fluent** (tested: no SDK in `package.json`,
no provider name in the server, every `fetch` in the page is relative to
`BASE`). Prompt exercises are self-marked against a rubric and compared
with a written model answer. The shared account is mounted only for
cross-device progress. If Erik later wants an AI tutor or AI-marked
exercises, that is a new feature behind the usual gates and the Lab AI
guard (`challenge/CLAUDE.md`), not a quiet addition.

## Content is data: `public/content/`

The rendering code never holds a lesson. Everything a learner reads is in
`public/content/`, as UMD modules the page loads as `<script>`s and Node
`require`s (`content/index.js` assembles them for the server and the test):

| File | Holds | Shape |
|---|---|---|
| `lessons-<path>-<n>.js` (6 files) | 36 lessons | `{id, path, section, title, summary, body, check: [1-3 questions]}` |
| `quiz.js` | 42 quiz-only questions | a question plus `{id, path, section}` |
| `flashcards.js` | 61 cards | `{id, deck: basics/practice/mcp, front, back}` |
| `glossary.js` | 99 terms | `{id, term, def, also?, see?}` |
| `articles-<n>.js` (2 files) | 10 articles | `{id, title, dek, body}` |
| `exercises.js` | 14 exercises | `kind: 'prompt'` `{task, weak, rubric, model, notes}`; `kind: 'mcp'` `{scenario, shown?}` with `questions` OR `rubric` + `model` |
| `guides.js` | 8 code guides | `{id, title, intro, checked, source, steps: [{text, file?, label?}], notes?}` |
| `snippets/*.txt` | 24 code snippets | real files, fetched when a guide opens |
| `feed.json` | What's new | see below |

A question is `{type, q, why}` plus: `choice` / `spot`: `options`, `answer`
(one index), and for `spot` a `prompt` to show; `tf`: `answer` (boolean);
`order`: `steps` written in the correct order (the page shows them
scrambled by a seeded shuffle that is never the answer).

**Body markup** (`FluentCore.render`): blank-line blocks; `## ` and `### `
headings; `- ` and `1. ` lists; `> ` a note; a block fenced with `~~~` is
code; inline `**bold**`, `{{code}}`, `[[term-id]]` or `[[term-id|words
shown]]` for a glossary term, `[text](https://...)`. **No backticks** (the
files are template literals; the test refuses one). Everything is escaped
first, so content can never become markup or script.

**`FluentCore.validate(content)`** returns every problem as a sentence; the
test asserts it returns none, and that it notices each kind of mistake (a
repeated id, empty text, no right answer, two options the same, a bad
order, a glossary link to nothing, an unclosed block, a guide with no date,
and so on). **Adding a lesson**: add the object to the right file, run
`npm test`, and update the counts the test pins (36 lessons, 12 a path) and
the lab card's blurb, which the test compares with the content.

Reading time is `words / 200`, rounded, never typed in.

## Accuracy: the rule for anything about an API or a protocol

Erik's brief: every model id, header, parameter name, SDK call and MCP
detail must come from documentation, never from memory. That is how the
content was written, and it is the rule for every edit:

- **Claude API** details come from the `claude-api` skill (its reference was
  cached 2026-11-03): model ids `claude-opus-5-5` (the default, and the only
  one in the snippets), `claude-sonnet-5-5`, `claude-haiku-5-5`,
  `claude-fable-5-2`; the header `anthropic-version: 2026-10-21`;
  `output_config.format` for structured output and `output_config.effort`;
  `thinking: {type: "adaptive"}`; `cache_control: {type: "ephemeral"}` and
  the `cache_creation_input_tokens` / `cache_read_input_tokens` usage
  fields; `strict: true` on a tool; the stop reasons; the MCP connector
  (`mcp_servers` + an `mcp_toolset`, beta `mcp-client-2025-11-20`).
- **MCP** details come from modelcontextprotocol.io and **Claude Code**
  details from code.claude.com/docs/en/mcp, both fetched on 2026-12-13:
  the specification revision `2026-07-28` (stateless requests,
  `server/discover`, roots / sampling / logging deprecated), the Python
  quickstart's `from mcp.server import MCPServer`, the TypeScript
  quickstart's `@modelcontextprotocol/server` and `serveStdio`, the
  Inspector command, `claude mcp add`, `.mcp.json` and its `${VAR}`
  references, `claude_desktop_config.json`.
- **The test pins all of it** ("accuracy pins"): any model id outside the
  four, any `anthropic-version` but that one, any beta name but that one, a
  `budget_tokens` / `temperature` / `output_format` / `tool_choice` in a
  snippet, an older MCP SDK name (`FastMCP`, `@modelcontextprotocol/sdk`,
  `StdioServerTransport`), a `print(` or `console.log(` in a stdio server -
  each fails `npm test`. **When a pin fails after an edit, check the docs;
  do not loosen the pin from memory.** When the docs really have moved on,
  update the snippet, the pin, and the guide's `checked` date together.
- **What was deliberately left out** because it could not be pinned to a
  source or would go stale: prices (the lessons say "check the pricing
  page"), exact cache minimums per model, benchmark numbers, release dates,
  any provider's fine-tuning availability, and any SDK version number.
  Lessons that state a changing fact say to check the current documentation.
- **Not verified by running:** no snippet was executed against the API or a
  real MCP host (no key, and the brief was no model call). The Python was
  parsed, the JSON parsed, the shell syntax-checked (all three in the test)
  and the TypeScript transpiled once by hand with a TypeScript compiler
  found on the VM - syntax only; the SDKs installed here are too old to
  type-check against. So "copied from the docs' own examples and
  syntax-checked", not "run".

Each guide shows "Checked on <date> against: <source>" on the page.

## What's new: `public/content/feed.json`

In-app only: **no push, no email** (the test fails on a service worker, a
`Notification` or a VAPID key; see `PROPOSAL-notifications.md`).

```json
{
  "updated": "YYYY-MM-DD",
  "entries": [
    {
      "id": "lower-case-with-hyphens",
      "added": "YYYY-MM-DD",
      "kind": "model | api | protocol | tool | practice",
      "title": "90 characters or fewer",
      "summary": "what changed, plainly, 600 characters or fewer",
      "why": "why it matters, 400 characters or fewer",
      "source": { "label": "where it is from", "url": "https://... (optional)" }
    }
  ]
}
```

- **`added` is the day the entry was written into the feed, never a release
  date**, and the page says so. The 14 seed entries are all `2026-12-13`.
- Entries hold **no invented dates, version numbers, prices or benchmark
  claims**: each was drawn from the Claude API reference or the fetched MCP
  and Claude Code docs. The test refuses `$`, `%`, "released on" and any
  date except a protocol revision, an API version or the reference's own.
- The page sorts newest first (same-day entries keep the file's order),
  marks entries added after the learner last looked as "New", and validates
  the file (`FluentCore.validateFeed`) before drawing it - a malformed feed
  shows "could not be loaded" and the rest of the app works.
- **To append** (by hand today; `PROPOSAL-whats-new-feed.md` covers a
  routine): add the object, set `updated` to that day, run `npm test`.
  No unknown field is accepted. Nothing about the hookup is built.

## The rules: `public/fluent-core.js`

One UMD file, run three times (the page, the server, the tests). **No clock
and no dice**: today, now and every seed are handed in (tested by reading
the source).

- **Progress** is one object: `{v, done: {lesson: day}, checks: {lesson:
  {right, total}}, read: {article: day}, quiz: {quiz: {best, last, of, n,
  at}}, cards: {card: {due, i, e, n, l, f}}, ex: {exercise: {at, met, of}},
  days: [active days], last: {kind, id}, seen: day, t}`. Every change
  returns a NEW object. `clean()` is the only way anything from storage, a
  request or the network gets in: known keys, real days, bounded counts
  (800 keys a map, 800 days), keys sorted so two equal copies read the same.
- **The streak**: days in a row with something done, ending today or
  yesterday (so it is not shown as lost before the day is over). Opening a
  lesson is not a day of practice; finishing a check, a quiz, a card, an
  exercise or an article is. Days are the learner's own calendar days.
- **Continue** (`resume`): above. A lesson id that no longer exists never
  strands anyone.
- **The flashcard scheduler** (`schedule`): a card is `{due, i (gap in
  days), e (ease), n (answers), l (lapses), f (first day)}`. **Again**: gap
  0, due today (it comes round again in the sitting), ease -0.2 (floor 1.3).
  **Good**: gap 1, then 3, then `round(gap x ease)`. **Easy**: gap 4, then
  `round(gap x ease x 1.3)`, ease +0.15 (ceiling 3). A right answer never
  shortens the gap; the gap never passes 365 days. A sitting is every due
  card, longest overdue first, then new ones - **ten new cards a day across
  all decks**.
- **Merge** (`merge`): for the account. A lesson done on either side is
  done (the earlier day kept); the better check and quiz score; every active
  day; for a flashcard, the copy answered more often. Symmetric and
  idempotent (tested), so **nothing done is ever lost** whichever device
  saves first.
- **Quizzes**: `pickQuiz(content, id, seed)`; the seed is how many times
  that quiz has been taken, so a sitting is stable and the next one differs.

## The device and the account

- **On the device** (`public/fluent-store.js`, the only code that touches
  storage): `fluent-progress-v1` and `fluent-drafts-v1` (rewrites typed into
  exercises). Storage that refuses still works for the visit, and the page
  says progress will not last.
- **The account is optional.** `GET /api/progress` reads the account's copy;
  `PUT /api/progress {progress}` **merges** what was sent into what is
  stored, inside a transaction, and answers the merged result (so a stale or
  empty copy can never erase the account); `DELETE` forgets it. One document
  per account at `progress/<tag>`, where the tag is an HMAC of the account
  id under a key derived from `IDENTITY_SESSION_SECRET` ("fluent owner v1")
  - never the id or the email. Writes are JSON from the app's own page only
  (the lab's usual `Sec-Fetch-Site` / `Origin` check), 256 KB at most, 120
  saves per account per ten minutes (in memory, per instance).
- The page saves to the device at once and to the account 1.5 seconds after
  the last change. Billed per request: nothing runs after a response.

## The look

The lab's house style, as Carol: a pure white page (true black in the dark
theme), the system font stack (nothing is downloaded), hairline cards only
where grouping helps, **one accent** (the lab card's plum `#400048`;
`#e9b8f0` in the dark theme), a floating pill of five on phones and the
same five in the header from 900px, sheets for the glossary term and the
account. Rings and meters are SVG with attribute widths: **the page writes
no style attribute and no inline script** (the CSP is `script-src 'self'`).
Every text colour holds 4.5:1 on its surface in both themes (tested from
the tokens). Every target is 44px or more; a glossary term inside a
sentence gets its 44px from padding with a negative margin, so the line
does not move. Every animation sits inside `prefers-reduced-motion:
no-preference`.

Measured in headless Chrome on 2026-12-13 at 390 and 1280px, light and
dark, across 28 screens: no console error, no CSP violation, no sideways
scroll, no target under 44px.

## Local run and tests

```
npm run dev     # memory store on :8199, mounted at /fluent/
npm test        # 25 tests: content, rules, storage, look, promises, HTTP
```

`FLUENT_MEMORY=1` **throws on Cloud Run** (`K_SERVICE` set).

## Proposals for Erik (nothing in them is built)

- `PROPOSAL-notifications.md` - what real push would take in this lab.
- `PROPOSAL-whats-new-feed.md` - feeding What's new from his daily AI
  briefing.

## Not built, on purpose

- Push or email of any kind (the proposals above).
- An AI tutor, AI-marked exercises, or anything that calls a model.
- A service worker / offline mode (it would also be the first step toward
  push, so it waits on that decision).
- Per-lesson notes, certificates, leaderboards, sharing a score.
- An editor for the content: it is files, changed by a commit.
