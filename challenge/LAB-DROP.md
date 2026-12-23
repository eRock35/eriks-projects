# The daily drop: how to run it

You are the daily Challenge Lab run ("a new app every day"). You are a fresh
Claude Code cloud session with **only this repository**. Nobody is watching:
do the whole job, never ask a question, and finish with the report below.
Today is the UTC date the session started (`date -u +%F`).

This file is the procedure. `challenge/CLAUDE.md` is the reference behind it
(the lab's design, every rule's history); the repo-root `CLAUDE.md` holds the
site-wide rules (this repo is public, no email addresses, no Claude session
links). Where this file says "see CLAUDE.md §X", read that section there.

**You never need a Google Cloud credential.** You build, test and push.
Pushing to `main` starts `.github/workflows/deploy-challenge.yml`, which
tests, deploys, checks the live site and rolls back on its own.

## 0. Before you start

- Work on a branch `claude/drop-<date>` cut from `origin/main`.
- Read: `challenge/CLAUDE.md` ("Adding an app", "Who the drops are for",
  "Holiday drops", "Ideas from Friction", "Link previews", "Build stats",
  "Lab card colours"), `challenge/apps/spar/CLAUDE.md` (the app pattern), and
  the **newest drop** in `challenge/lab.js` with its folder - the freshest
  example of the current patterns and look.
- Install once: `cd challenge && npm ci` (Node 22; `python3` is needed by the
  build-stats test). Apps resolve express, Firestore, the Anthropic SDK and
  the passkey library from this one install.
- The checkout's folder must be named `eriks-projects` for
  `scripts/sync-shared.js` to see the copies it checks (it resolves them as
  `../eriks-projects/...`). In any other folder it passes without checking;
  CI runs it properly.

## 1. Is there already a drop today?

```
cd challenge && npm run drop:guard -- <date>
```

Exit 3: today's daily drop exists - **build nothing**, write the report
("Not built: today's drop already exists"), stop. Exit 0: build one; it also
prints the holiday (if any), the newest daily drop and today's kind.

The rule it applies: an entry with `onAsk: true` in `lab.js` was built on
Erik's ask, outside the alternation (Inside Joke, Flight, As Filed, Fluent,
Included, Overhead, Eyeball).
It **never counts as its date's daily drop**, even when it carries today's
date, and it is skipped when finding the newest daily drop. Every entry
without `onAsk` is a daily drop. Nothing is read from comments.

## 2. Pick today's app

In this order:

1. **A holiday** in the table (CLAUDE.md "Holiday drops") wins: the drop is
   themed for it - a job the holiday creates, not a greeting card - and
   counts as business or everyday, whichever it is.
2. Otherwise **the opposite kind** (business / everyday) of the newest
   **daily** drop (`drop:guard` says which). A missed day does not skip a
   kind. Kind is not a field: each entry's lab.js comment states it ("The
   2026-12-11 drop: a business one"), and so must yours.
3. **The ideas inbox**: an app idea of today's kind can be today's drop. Read
   it with the Lab-data token if the environment provides `LAB_DATA_TOKEN`
   (docs/VM-DECOMMISSION.md, "The Lab-data token"):
   `curl -s -H "Authorization: Bearer $LAB_DATA_TOKEN" "https://strongtechnicalconsulting.com/api/inbox?status=new"`.
   The token can read app ideas and nothing else, and cannot mark them, so
   name the idea you used (by its words, never a person) in the lab.js
   comment and under "For Erik" in the report. No token, or the route says
   no: say "inbox not read" in the report and carry on.
4. **Friction** on a business day:
   `curl -s https://friction.strongtechnicalconsulting.com/api/spikes`
   (public, no token: the problems Friction's preview already shows, each
   with a one-line "could be an app" `hint`), and
   `/api/public/board` for the same set with `pulse.trend` and `score`
   (rising and strongest). Prefer one that fits; a holiday still outranks
   it. Name a Friction problem by title only, never quote anyone. Where a
   Google credential exists (not in a cloud session) `node scripts/friction-spikes.js --text`
   reads the whole board.
5. Otherwise your own idea of today's kind.

The bar, for both kinds (CLAUDE.md "Who the drops are for"): a real problem
people have, genuinely fun, finished well, could be an iPhone app, **not a
repeat** of any lab or portfolio app (search `lab.js` and the landing's
projects). Everyday apps work for someone who never signs in.

**Never pick an idea that needs new infrastructure**: a new secret, bucket,
API, database, service or IAM change. That is the wrong idea for a daily
drop - note it for Erik and pick another.

**An app Erik asks for** (not this job's usual work, but if a session is
asked to build one): it gets `onAsk: true`, carries the date Erik approved
it, and a short section in CLAUDE.md like Fluent's. The daily drop for that
date is still built.

## 3. Build it

In `challenge/apps/<slug>/` (slug: lower-case letters and digits, not `og`,
`pulse`, `api` or `drops`). Follow CLAUDE.md "Adding an app" steps 1-4
exactly; in short:

- The Spar pattern: exports `{ app }`, listens only when run directly,
  every browser URL relative to `BASE`, `<SLUG>_MEMORY` / `<SLUG>_FAKE_AI` /
  `<SLUG>_COLLECTION_PREFIX`.
- `<script src="verify-banner.js" data-mount="api/auth" defer></script>` in
  `public/index.html`; the app's `public/` line (and `lib/` line if it uses
  the shared identity) in the repo-root `scripts/sync-shared.js`, then
  `node scripts/sync-shared.js` from the root; `REQUIRE_VERIFIED_FOR_FREE_AI=0`
  in its `npm test` script.
- **No inline script, no `on…=` handlers** (the host's CSP; `test/lab.js`
  checks every page). No `style=` attributes in new work.
- Its own `CLAUDE.md` (what it is, why, the decisions that matter, data,
  limits) and **thorough tests** in `test/run.js`: every route, every rule,
  hostile input, and the colour test below.
- **Everything works without AI and without signing in.** AI only behind the
  lab's usual gates: the Lab AI guard (`allow` -> identity gates -> call ->
  `record`, CLAUDE.md "Lab AI guard") and the identity budget.
- **The look** (the current style): clean white Apple-like page, system
  fonts only, hairline cards (1 px, 12 px corners), one accent, big tap
  targets (44 px; 48 px for primary actions), a floating pill nav on phones,
  light and dark, motion only inside
  `@media (prefers-reduced-motion: no-preference)`, phone first, nothing
  sideways at 320 or 390 px, every text colour 4.5:1 on its surface in both
  themes.
- **The lab.js entry**, appended at the end: `slug, name, emoji, color,
  color2, dropped: '<date>', tagline, blurb, features` (four), `audience,
  status: 'testing'`. Its comment says which day's drop it is, its kind and
  why ("No holiday in the table, an empty ideas inbox and nothing spiking in
  Friction; ..."), the emoji ("on no other card"), and the colours with
  their measured distances and contrast.
- **Lab card colours** (CLAUDE.md "Lab card colours"; the "20+ from every
  card" rule ran out of room on 2026-11-28): both colours hold white text
  at 4.5:1; "Stroll's rule: 20+ in CIE Lab from every card whose own test
  demands 20 of every other card, and otherwise the colours FARTHEST from
  every card" - in practice at least 14 from every earlier card (CIE76,
  Euclidean in CIE Lab) and 20 from the strict ten. Search the RGB cube
  against today's cards; the app's test pins the distances its comment
  states (copy Carol's colour test). The emoji is on no other card.
- No heavy dependency of its own without measuring memory (CLAUDE.md "One
  copy of the heavy dependencies").

**Commit and push as soon as the first working version exists**, and again
at the end. Unpushed drops have been lost (CLAUDE.md "Rebuilding the lost
drops"). Push the branch, not `main`, until step 6.

## 4. Build stats and the link preview

- **Build stats** (CLAUDE.md "Build stats"): from the repo root,
  `python3 scripts/token-ledger.py --stats <slug> <transcript.jsonl> --note "One builder session."`
  with this session's own transcript (the newest `~/.claude/projects/*/*.jsonl`, or a builder
  subagent's under `<session>/subagents/` if you delegated the build). It
  must run in this session, before it ends. Under ~20K tokens out means the
  transcript under-reported: record `--estimate` as CLAUDE.md says. Then add
  the row to `challenge/TOKENS.md`.
- **Link preview**: `cd challenge && npm run og`, then **look at**
  `public/og/<slug>.png` (and `public/og/lab.png`) before committing. Commit
  all of it. Re-run it if `lab.js` changes afterwards (`test/og.js` fails).

## 5. Check

```
cd challenge
npm run drop:check -- <slug>      # its suite, every host test, og, build stats, banner, shared-file drift
npm run drop:check-all            # every host test and every app suite; failures retried once, alone
cd .. && npm test                 # the repo-root suites (after `npm ci` at the root)
```

- `drop:check-all` retries each failed suite once after the rest: a handful
  of apps (drip, feedfix, parity, receipt, muster, seated, stray) have speed
  tests that can lose a race on a busy machine and pass alone. The summary
  says which passed only alone and whether the failure looked like timing.
  A suite that fails twice is a real failure.
- An app that cannot find a module gets its own `npm ci` and one more try
  (Boxed needed this once).
- Root suites: `test/owner.js` boots Trip Planner and Football beside this
  repo; without them (`SIBLING_REPOS`, see `.github/workflows/ci.yml`) it
  fails, which is expected in a session that has only this repo - say so.
- **In a browser**: phone (390 px) and desktop (1280 px), light and dark,
  with `npm run dev` (port 8095): no console errors, no CSP violations, no
  sideways scroll. Use the headless Chrome or Chromium your environment
  provides (for example `--headless=new --no-sandbox --disable-gpu
  --disable-dev-shm-usage`, or Playwright if installed). Keep screenshots in
  a scratch folder; do not commit them. Never kill browser processes by name.
  Cloud Run reserves `/healthz` (its edge answers it); the lab's real probe
  is `/api/health`.

## 6. Ship - only if every check passed

If anything in step 5 failed, **do not ship**: leave the pushed branch and
say what failed in the report.

Otherwise:

```
git fetch origin
git rebase origin/main          # only if main moved; then re-run drop:check -- <slug>
git push origin HEAD:main       # fast-forward only; never force
```

That push starts **Deploy the Challenge Lab** (`deploy-challenge.yml`):
every suite again, then the image is built from `challenge/` and the live
service is updated image-only (every setting and secret stays), then the live
check (the lab answers 200, `/api/lab` lists the newest app in `lab.js` as
live, `/<slug>/` answers 200). **If the live check fails, the workflow sends
all traffic back to the revision it recorded first, and the run fails.** The
run's summary names the previous and new revisions.

Follow the run if your environment can read GitHub Actions (the GitHub tools
or `gh run list --workflow deploy-challenge.yml`), and open the live page
yourself if your network allows `challenge.strongtechnicalconsulting.com`.
If you can do neither, say "deploy started by <short sha>; result in the
Actions run" in the report.

By hand, if ever needed: re-run the workflow (Actions > Deploy the Challenge
Lab > Run workflow, which deploys `main`); roll back with Erik's own
`gcloud run services update-traffic challenge --to-revisions=<previous>=100
--region us-central1 --project metal-celerity-236019`.

## 7. The report - always, last

```
npm run drop:report -- <date>            # starts challenge/drops/<date>.md from the template
npm run drop:report -- <date> --check    # checks it
```

Under 250 words, plain language: the app's name, the live link (or
"**Not shipped:** why" / "**Not built:** why"), what it does in 3-5
bullets, test results with numbers, the previous revision for rollback, and
"For Erik": anything only he can decide or fix. Nothing private (no email,
phone number, token, path on a machine or session link). Commit it and push
it to `main` (a report alone does not start a deploy: `.md` files are left
out of the trigger). Your final message is the same report.

## Commits

`git -c user.name=Claude -c user.email=noreply@anthropic.com commit`; every
message ends with a line `Co-Authored-By: Claude <model> <noreply@anthropic.com>`.
**Never** a Claude session link or `Claude-Session:` trailer in anything
pushed (root CLAUDE.md). One commit per meaningful step is fine; the first
working cut is pushed at once.

## Never

- Create or change infrastructure, IAM, secrets, GitHub secrets or
  variables, Stripe, Apple, DNS.
- Push anything but a fast-forward to `main`; force-push; use bare
  `git stash`; delete anything outside your own branch's work.
- Touch other repositories.
- Ship with a failing check.

## Known quirks

- **Boxed** may need its own `npm ci` (drop:check-all does it).
- **`test/owner.js`** (repo root) needs the sibling repos; expected to fail
  in a session that has only this repo.
- **`/healthz`** is swallowed by Cloud Run's edge in production; use
  `/api/health`.
- **sync-shared** checks nothing unless the checkout folder is named
  `eriks-projects` (above).
- Two drops on one date (a daily one and an on-ask one) order by their place
  in `lab.js`; the drop number is that place, so never reorder entries
  (`drop-guard` refuses it on a pull request).
- **Speed tests** in a few apps can fail on a loaded machine; a pass when run
  alone counts, and the report says which.
