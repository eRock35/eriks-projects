# For Claude: the Challenge Lab

`challenge.strongtechnicalconsulting.com` — where Erik's "new app every day"
experiments live while they are being tested. Erik asked for it on
2026-09-24: one fun landing page for the test apps, each app at `/<slug>`,
and the ones he likes get moved to a dedicated subdomain.

## One service, many apps — on purpose

The lab is **one** Cloud Run service (`challenge`), **one** Firestore database
(`challenge`) and **one** runtime account (`challenge-run@`). Every trial app
is an ordinary Express app in `apps/<slug>/`, exported from its `server.js`
and mounted by `server.js` here at `/<slug>/`.

That is the whole point: a new app needs **no new infrastructure** — no
service, no database, no runtime account, no IAM change. Creating an account
and binding roles is the one step the deployer cannot do (it has no IAM-admin
rights, deliberately), so one-service-per-trial would have put Erik on the
critical path of every drop. Here he did it once.

Same reasoning as trip-planner's "one app, many trips": don't let "give each
trial its own deploy" creep back in. Graduation is when an app gets its own.

## How an app lives here

- **Data**: before requiring an app, the host sets `<SLUG>_COLLECTION_PREFIX`
  to `<slug>_`, and the app's `lib/store.js` prefixes every top-level
  collection with it (`spar_players`, `snapquote_quotes`, …). Apps never touch
  each other's collections, and graduating one is a copy of one prefix.
- **URLs**: every browser URL in an app is relative to `BASE`
  (`location.pathname` up to the last slash), and asset links in its
  `index.html` are relative. `/<slug>` redirects to `/<slug>/` so they resolve.
  The redirect checks the raw path — Express matches `/spar/` against a
  `/spar` route, and the first version redirected `/spar/` to itself forever.
- **Sign-in**: every app mounts the shared identity at its own
  `/<slug>/api/auth`. The cookie is `Path=/` and, with
  `PASSKEY_RP_ID=strongtechnicalconsulting.com` on the service, scoped to the
  whole domain — so one account (and its $2 credit) works across the lab and
  every other app, and Face ID works on the subdomain.
- **Isolation**: one broken app must not take the lab down; a failed `require`
  is logged and that app is simply not mounted.
- **Local**: `npm run dev` (port 8095) sets `<SLUG>_MEMORY=1` and
  `<SLUG>_FAKE_AI=1` for every app. Each app's own tests mount it under its
  slug too, so the base path is always exercised.

## Adding an app (what the daily routine does)

Every day at 07:00 UTC a fresh Claude Code cloud session with only this repo
picks an idea, builds it, tests it, and ships it here — two hours before the
landing page's 09:00 UTC countdown turns over. **`LAB-DROP.md` (beside this
file) is its complete procedure**; this section is the reference behind it.
It changed from every other day to daily on 2026-09-24, at Erik's request; he
decides which drops earn their own domain. (From 2026-11-26 the run was a cron
job on Erik's VM; it moved to the cloud so nothing depends on that machine. The session holds no Google Cloud credential: pushing to
`main` deploys, through `.github/workflows/deploy-challenge.yml`.)

**A daily run never creates infrastructure or changes IAM.** Everything it
needs already exists: this service, this database, `challenge-run@`. If an
idea needs a new secret, a bucket or a new API, it is the wrong idea for a
daily drop — pick another, and note the one that needs Erik. The lab ships
from `main`.

1. Build it in `challenge/apps/<slug>/` following Spar (`apps/spar/CLAUDE.md`):
   exports `{ app }`, listens only when run directly, BASE-relative URLs,
   `<SLUG>_MEMORY` / `<SLUG>_FAKE_AI` / `<SLUG>_COLLECTION_PREFIX`.
   Since 2026-09-27 (email verification, root CLAUDE.md) that also means:
   `<script src="verify-banner.js" data-mount="api/auth" defer>` in
   `public/index.html`, the app's `public/` line in
   `eriks-projects/scripts/sync-shared.js` listing `verify-banner.js`, and
   `REQUIRE_VERIFIED_FOR_FREE_AI=0` in its `npm test` script (its suite
   registers fresh, unconfirmed accounts and spends; the gate itself is held
   by the root suite and `test/lab.js`). `test/lab.js` fails if a mounted
   app does not load the banner.
2. Add its entry to `lab.js` (name, emoji, two colours, drop date, tagline,
   blurb, four features, audience, `status: 'testing'`), appended at the end.
   An app built on Erik's ask, outside the alternation, also carries
   `onAsk: true` (Inside Joke, Flight, As Filed, Fluent, Included,
   Overhead, Eyeball): it never
   counts as its date's daily drop (`npm run drop:guard`, `scripts/drop.js`).
3. Record what it cost to build (see "Build stats" below):
   `python3 scripts/token-ledger.py --stats <slug> <builder transcript.jsonl>`
   (from the repo root; the session's own transcript when it built the app
   itself)
   (or `--workflow <dir>` for a workflow build), then add its row to
   `TOKENS.md`. Both are committed; the lab serves the JSON.
4. Draw its link preview: `npm run og` (here, in `challenge/`; `npm install`
   first so the devDependencies are there). It writes `public/og/<slug>.png`,
   redraws `public/og/lab.png` (the app count and the newest nine tiles
   change every drop), writes the `<!-- lab:og -->` tags into the new app's
   `public/index.html` and the landing's, and updates `og-manifest.json`.
   Look at the new PNG before committing it. Commit all of it. See "Link
   previews" below.
5. `npm test` here runs the host tests, the build-stats tests, the
   engagement and link-preview tests and every app's suite. `test/og.js`
   **fails if step 4 was skipped** or `lab.js` changed after it.
6. Commit, push the branch, and once `npm run drop:check -- <slug>` and
   `npm run drop:check-all` pass, fast-forward `main`. The push to `main`
   runs `deploy-challenge.yml` (tests, image-only deploy, live check,
   automatic rollback). `gcpdeploy ship challenge` by hand, with a deploy
   credential, is the fallback.

### Who the drops are for: alternate business and everyday (Erik, 2026-09-29)

The first thirteen drops were all small-business tools. Erik asked for
everyday people too: people at home, with friends and family, with their
own money, health, time and hobbies. Then he set the shape: **still one app
a day, alternating** between a business problem and an everyday one.

- **Which kind today:** the opposite of the newest drop in `lab.js`. Hike
  (business) and Dibs (everyday) both dropped on 2026-09-29, the day this
  was decided; Dibs is the newer, so 2026-09-30 is a business drop,
  2026-10-01 an everyday one, and so on. A missed day does not skip a kind:
  the next run still takes the opposite of the newest drop.
- **Holidays** keep their date and theme, and count as whichever kind they
  are; the next day is the other kind.
- **An inbox app idea** can be today's drop only if it is today's kind;
  otherwise it waits for the next day of its kind (mark it `seen` with a
  note saying when).
- The same bar for both: a real problem people have, genuinely fun,
  finished well, could be an iPhone app, not a repeat of a lab or portfolio
  app. An everyday app works for someone who never signs in (free first, the
  model only behind the usual gates) and is something a person would show a
  friend. Friction's problems are business ones, so Friction feeds the
  business days; everyday ideas come from ordinary life.

### Built on Erik's ask (2026-10-02)

Two everyday ideas Erik asked for in conversation, then asked to have built
the same day rather than queued. Both shipped on 2026-10-02 as Inside Joke
and Flight, so the newest drop is everyday and 2026-10-03 is a business day.
What he asked for, kept for the record:

1. **Game night -> Inside Joke.** Family/friends trivia generated from a
   group's own photos and group-chat exports - "who said it", "where was
   this", "what year" - with real multimodal work. The point Erik stressed:
   **playable when he is not with the people** (he travels a lot), so it
   needs an async mode (a daily round each person plays on their own time,
   a group leaderboard, streaks) as well as a live mode for a video call
   (room code, everyone on their own phone, like Dibs's table). Group-private:
   members only, photos kept only as small thumbnails the group can delete,
   chat exports read once and never stored (only the generated questions).
2. **Beer buddies -> Flight.** An app to
   share fun stuff with his beer friends. Not a repeat of Hopscotch (the
   portfolio's beer passport): a group thing - for example blind-tasting
   showdowns, "guess who brought it", voting on the next brewery or crawl,
   a crew leaderboard. If it can read a Hopscotch crawl or passport by its
   share link rather than duplicating it, better.

### As Filed, on Erik's ask (2026-11-23)

Erik asked for an app that reads public company filings and shows what you
can learn from them. It shipped as **As Filed** (drop #70) outside the
alternation, like the two above. It is the lab's one app with a build-time
data pipeline (`apps/asfiled/tools/`, raw downloads cached outside the repo)
and a hard rule that nothing is shown a primary source does not state; read
`apps/asfiled/CLAUDE.md` before touching its data. Since 2026-11-23 it can
also look up any SEC registrant on request (sec.gov from the server, rate
limited; needs `SEC_USER_AGENT` as a secret on the service) and, for a
signed-in member, ask Claude Haiku 5.5 to pick relationship sentences that
the build's verifier then checks - through the Lab AI guard as `asfiled`.
Since 2026-11-24 each company page also has cash and capital return, the
latest quarter, peers by SIC code (static files from the SEC's frames),
backlog and employees, proxy pay and Form 4 insider transactions, and
year-on-year risk-factor changes - all from SEC filings, no model, and a
looked-up company's documents are read by a second on-request route.
The owner can also prepare a list of likely lookups ahead of time
(`POST /asfiled/api/admin/prewarm`, owner flag only): the same two steps,
metered and recorded as `asfiled`; its burst book is asked for as
`asfiledbatch`, so `LAB_AI_BURST_APP_ASFILEDBATCH` gives it its own.

### Fluent, on Erik's ask (2026-12-13)

Erik asked for an AI learning app (plan approved 2026-12-12). It shipped as
**Fluent** (drop #88), outside the alternation like the ones above, on a
branch of its own and dated 2026-12-12, the day Erik approved it (first
written as 2026-12-13; moved so that day's daily run still builds its own
drop). Sharing a date with a daily drop is fine: two drops on one date order
by their place in `lab.js`, and the next regular drop is still the opposite
kind of the newest *daily* drop. Since 2026-12-13 every app built on Erik's
ask carries `onAsk: true` in `lab.js`, so the guard needs no date games.
No model is called. It is the lab's one app whose content is
teaching material about APIs and protocols, with a hard rule that every
model id, header, parameter and MCP detail comes from documentation, pinned
by its test; read `apps/fluent/CLAUDE.md` ("Accuracy") before touching its
lessons or code snippets. Two proposals for Erik sit in its folder
(notifications; feeding its "What's new" from his daily briefing): neither
is built.

### Included, on Erik's ask: the first cloud drop (2026-12-13)

Erik asked for "a cloud drop right now": proof that a cloud session with
only this repository can build, check and ship a drop with no VM. Cutoff,
that day's daily drop, already existed, so it shipped as **Included** (drop
#90) with `onAsk: true`, dated 2026-12-13, outside the alternation like the
ones above. The app was picked the way the next daily drop would be (an
everyday one, the opposite of Cutoff; no holiday; the ideas inbox not read,
because the session had no Lab-data token): "batteries not included" -
every battery to buy added up by size, and a checklist for the night
before (charge, build, update, find the screwdriver). No model is called.
A list lives on one phone until it is shared by a link; read
`apps/included/CLAUDE.md` ("The data") before touching that. The next
regular drop is still the opposite kind of the newest *daily* drop
(Cutoff, business), so 2026-12-14 is an everyday day.

### Overhead, on Erik's ask (2026-12-23)

Erik asked for a phone-first app to keep on his Home Screen, with push
notifications, and left the idea to the builder. It was built as
**Overhead** with `onAsk: true`, dated 2026-12-23 (he asked late on the
22nd his time, the 23rd by the lab's UTC dates), outside the alternation
like the ones above: where the space station is right now, every pass of
it you could see from your own spot in the next ten days, tonight's Moon
and planets, a sky map that follows the compass, launches visible from
where you stand, and an alert before each. No model is called and there
is no key or cost. Three things in it are new to the lab, so read
`apps/overhead/CLAUDE.md` before touching them:

- **Web push and a service worker.** A phone that turns alerts on is kept
  as its browser's push address, a place rounded to about a kilometre and
  its choices (`overhead_subs`), and forgotten when it turns them off.
- **A schedule outside the lab.** The lab keeps no timers, so alerts go
  out from `POST /overhead/api/tick`, which
  `.github/workflows/overhead-tick.yml` calls every ten minutes. It holds
  no secret, and does nothing until it is on `main`.
- **Three public feeds read by the server** (CelesTrak, Launch Library 2,
  Open-Meteo), each on its publisher's own terms, and three pinned
  libraries (`satellite.js`, `astronomy-engine`, `web-push`).

It was built and tested on sample data in a sandbox that could not reach
those feeds, and **has not been tried on a real phone**: its notes list
what to look at first. The next regular drop is still the opposite kind
of the newest *daily* drop.

### Eyeball, on Erik's ask (2026-12-23)

The same day, on seeing Overhead, Erik asked for a second try: "try again
build something better the app could look a lot better tho take a look at
the App Store Apple for inspo on look and feel". It was built as
**Eyeball** with `onAsk: true`, dated 2026-12-23, outside the alternation:
five charts a day, the same five for everyone, each asking for one number
read by eye (how strong the link is, where the average sits, what share is
coral, where the trend is heading, how many dots), a score out of 500, a
streak, a result to share, practice, a crew board and one alert a day. No
model is called, no outside data is read and there is no key or cost. Read
`apps/eyeball/CLAUDE.md` before touching it; three things matter most:

- **One file of rules runs on the phone and on the server**
  (`public/eyeball-core.js`), and every phone must make the same charts
  from the day's number: only `+ - * /` and square root go into a chart or
  a score, and changing a chart maker changes every day already played.
- **Its look is the App Store's** (gray page, white cards, story cards,
  pills, a frosted tab bar), not the lab's usual one-accent page. The lab
  card's two colours are for the lab's wall only.
- **Web push, a service worker and a schedule outside the lab**, as at
  Overhead: `.github/workflows/eyeball-tick.yml` calls
  `POST /eyeball/api/tick` every fifteen minutes, holds no secret, and
  does nothing until it is on `main`.

It was checked in a headless phone-size browser and **has not been tried
on a real phone or against a real push service**. The next regular drop is
still the opposite kind of the newest *daily* drop.

### Rebuilding the lost drops, one a day (Erik, 2026-11-21)

Eight drops built and reviewed from 2026-11-12 to 2026-11-19 were lost with
their build container before they were pushed. Erik said yes to rebuilding
all eight (2026-11-21), and **the Claude Code on his VM does the rebuilds**
from the specs in the repo-root `HANDOFF.md` - the daily routine does not,
and keeps building new apps. Each rebuild is a fresh build, gets its own
drop number and date, and its CLAUDE.md says it is a rebuild. Strike it
here when it lands.

- Business: ~~Rush~~ (rebuilt 2026-11-21, drop #62) - holiday preorders for bakeries
  and food shops: slots that fill, the bake list, a pickup line that moves;
  ~~Stars~~ (rebuilt 2026-11-22, drop #68) - find the stars on a restaurant menu, and the dogs eating its
  margin; ~~Punch~~ (rebuilt 2026-11-22, drop #69) - walk the job, pin every fix on a photo, close it out
  with a before-and-after the client signs; ~~Reset~~ (rebuilt 2026-11-22, drop #66) - every loan rate
  reset worked out from the note: new rate, new payment, which cap bit.
- Everyday: ~~Spotted~~ (rebuilt 2026-11-22, drop #65) - the license plate game for the whole car, every
  phone playing; ~~Trek~~ (rebuilt 2026-11-22, drop #67) - a journey for a crew, every walk, run and ride
  moving everyone along the map; ~~Ladle~~ (rebuilt 2026-11-21, drop #64) - save the family recipe cards,
  then scale, shop and cook from the phone; ~~Snug~~ (rebuilt 2026-11-21, drop #63) - the boring jobs that
  keep a home working, on time, and the breaker panel finally labelled.

**Push the working branch as soon as a drop is committed.** Local-only
commits are what was lost.

### Ideas from Friction (Erik, 2026-09-25)

Before picking, the daily run reads what Friction is hearing:
`node scripts/friction-spikes.js --text` (read-only; Firestore REST with a
Google token, for a machine that has one). A cloud session has no Google
credential and reads Friction's public `GET /api/spikes` and
`/api/public/board` instead (LAB-DROP.md step 2). It
applies Friction's own rules from `apps/friction/lib/pulse.js` and prints the
spiking problems (3x their usual week), the rising ones and the strongest by
score, each with a one-line "could be an app" hint. Prefer one of those when it
fits; a holiday still outranks it. The app's CLAUDE.md names the Friction
problem by title only, never quoting anyone's complaint.

### Lab card colours (the rule in use since 2026-11-28)

Every card's two colours are its identity on the lab page, the og card and
the landing. The first rule - **20+ in CIE Lab from every other card** - ran
out of room at Doorbuster (2026-11-27). Since Stroll the rule each drop's
lab.js comment states is: **"20+ in CIE Lab from every card whose own test
demands 20 of every other card, and otherwise the colours FARTHEST from every
card."** Both colours must hold white text at 4.5:1, and the emoji is on no
other card. In practice (Chit, Envelope, Dozen, Carol) the new card stands
**14+ from every earlier card and 20+ from the strict ten** (snug, ladle,
spotted, reset, trek, stars, punch, arrivals, baste, doorbuster), distance
being CIE76 (Euclidean in CIE Lab). Search the RGB cube against the cards of
the day, write the nearest card and distance for each colour and both
contrast ratios in the lab.js comment, and pin them in the app's own colour
test (copy Carol's). A later card answers for its own distance. Room is
getting short (about 32 free colours at Carol, **three at Packed on
2026-12-14**, which took two of them): if no colour clears 14, take the
farthest and say so in the report for Erik. **Odo (2026-12-15) was the
first that could not**: it took the two farthest colours there were (13.96
and 13.73) and its test pins 13.5; Stamped (2026-12-16) did the same
(13.92 and 13.98), and Returnable (2026-12-17: 14.00 and 13.75, with its
second colour 20.0005 from Snug). **Bunked (2026-12-18) took the last two
colours at 13.5 or more** (13.71 and 13.61): the next card cannot reach
13.5 and its test must pin a lower floor. Shutters (2026-12-19) is that
card: 13.27 and 13.47, its test pins 13.2, and only ten colours were left
at 12.9 or more. Stashed (2026-12-20): 12.85 and 12.98, its test pins
12.8. Nextup (2026-12-21): 12.60 and 12.84, its test pins 12.5. Platter
(2026-12-22): 12.44 and 12.51, its test pins 12.4. Mislaid
(2026-12-23): 12.38 and 12.17, its test pins 12.1. Each drop from here will land a little
closer to its neighbours until Erik changes the rule (for example: one
colour per card chosen for distance and the second free; or a lower
floor, stated).

### Holiday drops (Erik, 2026-09-24)

On a holiday the day's drop is **themed for it** — "a Halloween, Thanksgiving,
Christmas one on those days". The run fires at 07:00 UTC, so it is live by
the morning of the day itself. Fun leads, but it should still be something
people actually use that day: a household or small-business job the holiday
creates, not a greeting card. The usual rules all still apply.

| Date | Holiday | Seeds (not binding) |
|---|---|---|
| 2026-10-31 | Halloween | costume/party planner, trick-or-treat route + candy-house map, a shop's spooky-promo kit |
| 2026-11-26 | Thanksgiving | oven & dish timeline, who-brings-what, leftovers planner |
| 2026-11-27 | Black Friday | small-shop deal builder, price-drop sanity check |
| 2026-11-28 | Small Business Saturday | shop-local passport, promo planner |
| 2026-12-25 | Christmas | gift budget + list sharing, family secret-Santa, thank-you notes |
| 2026-12-31 / 2027-01-01 | New Year's Eve / Day | resolution tracker, year-in-review for a business |
| 2027-02-14 | Valentine's Day | date planner, a restaurant's prix-fixe builder |
| 2027-03-17 | St. Patrick's Day | pub crawl / party planner |
| 2027-03-28 | Easter | egg-hunt planner, brunch booking |
| 2027-05-09 | Mother's Day | gift + brunch planner |
| 2027-05-31 | Memorial Day | cookout planner |
| 2027-06-20 | Father's Day | gift + grill planner |
| 2027-07-04 | Independence Day | cookout + fireworks-spot planner |
| 2027-09-06 | Labor Day | end-of-summer party planner |
| 2027-10-31 | Halloween | as 2026, or build on whichever 2026 holiday drop was kept |
| 2027-11-25 | Thanksgiving | 〃 |
| 2027-11-26 | Black Friday | 〃 |
| 2027-11-27 | Small Business Saturday | 〃 |
| 2027-12-25 | Christmas | 〃 |
| 2027-12-31 / 2028-01-01 | New Year's Eve / Day | 〃 |
| 2028-02-14 | Valentine's Day | 〃 |
| 2028-03-17 | St. Patrick's Day | 〃 |
| 2028-04-16 | Easter | 〃 |
| 2028-05-14 | Mother's Day | 〃 |
| 2028-05-29 | Memorial Day | 〃 |
| 2028-06-18 | Father's Day | 〃 |
| 2028-07-04 | Independence Day | 〃 |
| 2028-09-04 | Labor Day | 〃 |

Moving holidays were checked against the calendar (Thanksgiving = fourth
Thursday of November, Easter by the Gregorian computus, and so on).
Extend the table a year ahead each September; last extended 2026-09-25,
through Labor Day 2028. A repeat holiday should not repeat an app: build
on the kept one, or pick a new job the holiday creates.

## The landing page

`public/` — no model calls, no account. Cards per drop with Try / 🔥 Keep /
💀 Kill, a private "tell Erik" note, a mystery card with a countdown to the
next drop (09:00 UTC daily, matching the routine), and "how the lab
works". Votes are one per browser (an opaque `lab_vid` cookie; no IP, no user
agent), changeable and withdrawable. A card shows how many voted but not
which way until this browser has voted on it (see "Crowd reveal" below).
Notes are stored in `lab_notes` and **never displayed** — nothing to moderate, nothing to deface. Read them in
Firestore.

**Order (Erik, 2026-09-27):** the drops show newest first, with a sort bar
above them: Newest, Oldest, Most votes, Not voted yet, A–Z. The choice is kept
in this browser (`localStorage` `lab-sort`, wrapped in try/catch), never sent
anywhere. The **drop number is the app's place in `lab.js`**, not its place on
screen, so a sort never renumbers anything; two drops on one date order by
that number. Retired apps sit at the end of every order and the "Classified"
next-drop card is always last. A vote redraws its card in place and does not
re-sort, so Most votes does not jump under your thumb.

### The 2026-11-23 redesign: a sibling of the main site

Erik asked for the vote page (the link in every LinkedIn post, and the lab's
busiest page) to look as finished as the main site's 2026-11-22 design and
visibly related to it. Every behaviour above and below is unchanged; what
moved is the look, the order of the page and how 69+ drops are scanned.

- **The design system** is the main site's, copied as tokens at the top of
  `public/lab.css` (it is a different origin, so nothing is shared at run
  time): a light or dark page under **dark navy panels in both themes** (the
  top bar, the hero, the "Classified" card, "How it's built" — class `dk`,
  which re-points the generic tokens, so one component works on both), fine
  grid lines, a cyan and a violet glow, mono "instrument" labels, system
  fonts only (the two Google Fonts are gone; nothing is downloaded). The
  cyan-to-violet pair is for lines, glows and the hero buttons, **never
  small text on a light surface**. Keep is green and Kill is red, as solid
  tokens with their own on-colours. `icon.svg` is the flask in that pair on
  navy. `/pulse` took the same palette and fonts through its own tokens
  (`test/pulse.js` still measures them).
- **Order of the page:** hero (headline, and **today's drop, votable right
  there** — the newest drop that is not retired, with Try, Keep / Kill, the
  reveal and the note) with three readouts under it (apps shipped, days
  running, until the next drop; a fourth, votes cast, is switched off —
  below) → **Your streak** and the
  **Leaderboard** side by side → the drops → "How it's built" → "How the lab
  works". The leaderboard shows the top five; "Show all N" opens the rest in
  columns (rank, votes, and the split only from this browser's own reveal,
  as before).
- **Small live numbers are off: `data-counts="off"` on `<html>`** (Erik,
  2026-11-23), the main site's switch and for the same reason: a low count
  reads as low traction. Today it covers one thing, the hero's "votes cast"
  readout (`.live-count`, the sum of the public per-app totals): hidden by
  CSS, not filled by the script, and the row is three readouts at every
  width. **Remove the attribute from `public/index.html` to bring it back**;
  nothing else changes. Give any future small live count the `live-count`
  class. The per-card "N votes" and the leaderboard's vote counts are the
  voting itself and are not under the switch.
- **The drops grid is compact:** a card is the tile, name, drop number and
  date, tagline, Try, Keep / Kill, the reveal line, and "About" (a
  `<details>` holding the blurb, the four features, who it is for and the
  Build line) beside "Tell Erik". It shows the **first 11 of the chosen
  order plus "Classified"**; "Show all N drops" shows the rest. Above it:
  **search** (name, tagline, blurb, features, audience — only what `lab.js`
  holds; business / everyday is not in it and is not guessed), **Show**
  (All, To vote, Voted — from this browser's own votes) and the same five
  sorts. Search and Show are not stored and not sent; only the sort is
  remembered. Searching or filtering shows every match; "Classified" is
  still last. A vote still redraws in place: it does not re-sort, and it
  does not drop a card out of "To vote" until the filter is next changed.
- **One drop can be drawn twice** (the hero and its card). `vote()` redraws
  every `[data-slug]` drawing of it where it stands (`RENDER` by
  `data-kind`); the one that was tapped gets the animation, the "Next" line
  and "Badge unlocked", and keeps focus on the button. A link to a card the
  grid is not showing ("Next: Booth →", a leaderboard name, `#app-<slug>` in
  the address) clears the search and filter, shows all and focuses the card
  (`goTo`).
- **No `style` attribute anywhere**, in the HTML or in what the script
  writes: an app's two colours and every bar width travel as `data-c1`,
  `data-c2` and `data-w`, and `paint()` sets them as custom properties (a hex
  colour or a 0-100 number only). The CSP has no `style-src` yet; the page
  would pass one.
- **The note** is a modal `<dialog>`: focus stays inside, Escape closes it,
  focus returns to the button, and a refusal ("Say a little more.") is said
  inside it — a toast would sit under the dialog. **Badge hints** are said
  in a status line under the badges, not a toast. After a vote the
  leaderboard is re-read past the browser's own 15-second copy, so the row's
  count matches the card.
- **Motion** is all inside `prefers-reduced-motion: no-preference`: the
  equaliser and the live dot, the hero glow that leans toward a mouse, the
  reveal bar and percentage, the build numbers' count-up, the vote burst and
  shake. Nothing is hidden until scrolled to; with reduced motion every
  number is final at once.
- **Measured in headless Chrome (2026-11-23)** at 1280, 390 and 320 px,
  light and dark, with every drop shown, every "About" open, the whole
  leaderboard open and a reveal on screen: lowest text contrast 6.17:1
  light and 5.89:1 dark, every link and button at least 44 px, nothing
  sideways, headings in order, no console error or CSP violation.

## The leaderboard

`GET /api/lab/leaderboard` — Keep/Kill standings from `lab_votes`: per app
`slug`, `name`, `emoji`, both colours, `drop` number, `dropped`, `status`,
`live`, **`votes` (the total) and `rank`**, plus `leader`. **No split**: no
`keep`, `kill` or `keepPct` — see "No split in public" below. Ranked on the
lower bound of a 95% Wilson interval on the keep share, worked out on the
server and not sent (one keep does not outrank 9 of 10); a leader is named
only with 2+ votes and a strict lead, else `null`. Retired apps are left out.
Counts only: it never mints `lab_vid` (it reads nothing per visitor), CORS
for the apex and `www.` like `/api/lab`, 15 s in memory (a vote clears it)
and `max-age=15`. Read by the lab's own page (the Leaderboard section), the
main site's `/api/activity` (the home page's banner and "Live now" feed) and
the `/challenge` teaser's Leaderboard line. `standings()` is exported and
tested in `test/lab.js`. A daily drop needs no change here.

### No split in public (2026-09-27)

Erik reviewed the crowd reveal and chose to make "you see the split only
after you vote" real rather than a nudge: until then the leaderboard handed
every app's keep % to anyone, so the lab page hid a number the API published.
Now a keep % leaves the lab in exactly one place, `/api/lab`'s per-browser
`split` (voted on that app, 5+ votes). Every reader was changed with it:

- the lab's Leaderboard section takes the % from `data.apps[].split`, else
  "🔒 Vote to see" / "Split at 5";
- the main site's `/api/activity` (`lib/activity.js`) keeps `votes` and
  `rank` only, and drops any split a lab might still send; its leader line
  is "Glowup leads the Keep votes · 10 votes";
- the home banner's three cells say "**10** votes", the leader's with an
  outline and the heading "Glowup leads now" — the keep meter under each
  cell is gone;
- the `/challenge` teaser line reads "1. ✨ Glowup leads, **10** votes · 2.
  …". Its `FALLBACK` (drops, for when the lab is down) never had numbers.

What still leaks, and is accepted: the rank order plus vote counts, watched
over time, can say which way one new vote went (two apps with the same count
swap places). The order is the point of a leaderboard, and the brief kept it.

The daily routine's LinkedIn line ("the Keep/Kill leaders from `lab_votes`,
stated honestly") reads Firestore with the deploy token, not this API, so it
can still quote real numbers. Nothing in `scripts/` reads the leaderboard.

## Build stats: tokens, agents and time per app (2026-09-26)

Erik asked for "how many tokens input output on the challenge page and also
how many agents have run and time it's used". The truth source is the builder
agents' own transcripts; the page never estimates anything itself.

- **`build-stats.json`** (committed, here) — `{updated, apps: {<slug>: {in,
  cached, out, agents, agentMs, wallMs, exact, note}}, totals}`. `in` is fresh
  input + cache writes + cache reads; `cached` is the cache reads alone (null
  when an estimate has no split); `agentMs` sums each agent's active span (last
  minus first timestamp in its transcript); `wallMs` is first to last across
  the agents (shorter than `agentMs` for a workflow, whose agents overlap).
  **Apps only**: totals are the sum of the app rows, nothing else. If the lab's
  own setup or other non-app work is ever counted, it goes in as a clearly
  labelled row, not folded into an app.
- **Written only by `scripts/token-ledger.py --stats`**, idempotent (re-running
  a slug replaces its row and recomputes totals):
  - one agent: `python3 scripts/token-ledger.py --stats <slug> <agent.jsonl> --note "One builder agent."`
  - a workflow: `python3 scripts/token-ledger.py --stats <slug> --workflow <dir> --note "..."`
    (counts every `agent-*.jsonl` in it; `journal.jsonl` is not an agent)
  - no transcript: `--estimate --in 30e6 --out 200e3 --agents 1 --agent-min 45 --note "..."`,
    which marks the row `exact: false`; the page labels it "est.".
  `--dry-run` prints the row without writing. Builder transcripts are under
  `~/.claude/projects/<project>/<session>/subagents/` in the session that ran
  them, so the ledger has to run in that session, before it ends.
- **Served** on `GET /api/lab`: `build` on each app that has a row, and
  `buildTotals` (the sums, `apps`, `estimated`, `cachedShare` over the rows
  that know their split, `updated`). Read once at startup; missing or
  malformed, the fields are simply absent. `readBuildStats()` cleans every
  row (whole non-negative counts, `exact` only when `true`, no `<>` in notes).
  Tests: `test/build-stats.js`, which also runs the ledger on a fixture.
- **Drawn** on the lab page as "How it's built" (tokens in, tokens out,
  agents run, agent time, apps shipped, and one plain line on why most input
  is cached) plus a "Build" line on each card; and on the main site's
  `/challenge` teaser as one "Built so far" line in held space. Numbers count
  up once, only without reduced motion.
- Spar and Snapquote were built in a session whose transcripts are gone: they
  are estimates at the midpoint of TOKENS.md's range, 45 minutes each.

## The teaser on the main site

`site/challenge.html` (www…/challenge) is a **teaser**, not a second lab:
two lines of story, the latest drop, the locked next one with its countdown,
and the earlier drops as blurred emoji behind "N more waiting in the lab".
It reads `/api/lab` live, so a daily drop needs no change there; its
`FALLBACK` only matters when the lab is unreachable. Full cards, votes and
"how it works" stay here. Erik asked for it that way on 2026-09-24 because
the two pages were showing the same thing twice.

**Transcripts can under-report output** (found 2026-09-26): newer builder
transcripts record only the start of each streamed reply, so a whole build can
read ~5K tokens out. If a ledger run shows under ~20K out, record the exact
input and an estimated output with `--estimate ... --note`, as Tally's row does.

## Graduating an app

When Erik picks a keeper:
1. `git mv challenge/apps/<slug> apps/<slug>` and give it a normal `apps.json`
   entry; drop its `lab.js` status to `graduated` with `home:` its new URL.
   Its `index.html` still carries the lab's `<!-- lab:og -->` block, pointing
   at `challenge.…/og/<slug>.png` and `og:url` on the lab: rewrite it for the
   new address (the PNG can move with it), then `npm run og` here to redraw
   the landing card without it.
2. Erik runs `scripts/new-app-accounts.sh <slug>` in Cloud Shell.
3. `gcpdeploy create <slug> --env PASSKEY_RP_ID=strongtechnicalconsulting.com --domain <slug>.strongtechnicalconsulting.com`.
4. Copy its `<slug>_*` collections from `challenge` into its own database
   without the prefix, if its trial data is worth keeping.
5. Flight and Inside Joke are also iPhone apps (`mobile/README.md`). If one
   graduates, move its entry out of the lab's
   `/.well-known/apple-app-site-association` (`IOS_APPS` in `server.js`) to
   the new host, and change its `server.url` and entitlements in
   `mobile/scripts/generate.mjs`, regenerate, and ship a new build.

## Crowd reveal, voting streaks and badges (2026-09-26)

Erik asked for features that "draw users in, feature rich, and make it fun".
No model call in any of it, and nothing scheduled: all of it is worked out
inside the request.

**The crowd reveal.** Before this browser votes on an app, `/api/lab` sends
`votes: {total}` and `split: null` for it: how many voted, never which way,
so the crowd cannot steer the first tap. After a vote, and only with
`MIN_SPLIT` (5) votes behind it, `split: {keep, kill, keepPct}`; the card
grows the bar in and counts up "You sided with 71% (Keep)", tags a side
under 35% "Contrarian" and 80%+ "With the crowd", and says "You've voted on 6
of 9 drops · Next: Booth →" (the newest drop you have not voted on). Under 5
it says so ("Only 3 votes so far — the split shows at 5"). Withdrawing hides
it again. `reveal()` is the one rule; the vote route answers with it.

- **The public leaderboard carries no split** (since 2026-09-27; it did on
  the first day, which made this a nudge — see "No split in public"). The
  lab's own Leaderboard section draws the rank and votes for every app, and
  the % and bar only from this browser's own `split` ("🔒 Vote to see",
  "Split at 5" otherwise).

**The streak.** Consecutive **drop days** on which this browser voted on
that day's drop *while it was the newest*. "Newest" comes from the registry
the running instance was deployed with, not the clock: a drop is today's
from the deploy that ships it to the deploy that ships the next, in every
time zone. So a vote on an older drop is a vote but not a streak day,
yesterday's drop cannot be voted on today to backfill a miss, and a day the
routine missed is not a drop day at all, so it neither counts nor breaks
anyone's streak. A streak is `pending` (alive) until the next drop lands
without a vote; missing one drop day resets it. `streakOf()` does the sums.

- **Stored** in `lab_streaks/<lab_vid>`: `{days: [drop dates credited],
  earned: [badge ids]}` — array-unioned (`store.merge`, `arrayUnion`), so two
  votes at once cannot drop a day, and written only when something is new
  (most votes write nothing there). No time, no IP, no device. The streak
  is computed on read from `days` against `dropDays()`.
- **Badges** (`BADGES`): First vote; 3-day and 7-day streak (from the best
  run, so they stay once earned); Full week (a vote on every drop dropped in
  the seven days ending at the newest drop — at least two of them; the vote
  route reads only those `lab_voters` docs, never every drop the lab has
  had); Contrarian (sided with under 35% of 5+ votes at the moment you
  voted). Earned badges stay when the vote is withdrawn. Only the known set
  is ever returned, whatever a record holds. The vote route returns
  `newBadges` and the card says "Badge unlocked" under the reveal — not a
  toast, which sat on top of the split on a phone.
- `/api/lab` adds `me: {streak, best, pending, voted, of, today, badges}` for
  a request that carries (or is minted) a `lab_vid`; the main site's
  cross-origin read carries no cookie and gets no `me`. The page draws it as
  the "Your streak" panel under the hero: streak and what to do next ("Vote
  on today's drop, Tally, to make it 4 →"), N of M drops voted, and all five
  badges, locked ones greyed with their hint on tap (said in a line under
  them).
- **Per browser, not per account.** The lab's own page has no sign-in: the
  shared account is mounted inside each app (`/<slug>/api/auth`), not by the
  host, so a streak cannot follow someone to another device. Doing that would
  mean the host reading the identity session (and `identity-session-secret`,
  which `challenge-run@` already holds) and folding the `lab_vid` record into
  a uid-keyed one on sign-in — the football app's `adoptAnon` shape. Not done.

Tests: `test/engage.js` (reveal hidden before a vote and under 5, shown at
5; the streak across simulated drop deploys, a missed day resetting it, no
backfill, the day with no drop; every badge; what is stored; hostile input).

## Link previews: og:image cards (2026-09-26)

The daily LinkedIn and Typefully posts link to the lab and to each app, and
those links unfolded into nothing. Now every live app and the landing page
carry `og:*` and `twitter:*` (`summary_large_image`) tags with **absolute**
`https://challenge.strongtechnicalconsulting.com/...` URLs, and a 1200x630
card each.

- **Static, drawn at build time** by `scripts/og.js` (`npm run og`), not in
  the runtime image. It uses the football app's renderer (`@resvg/resvg-js`
  2.6.2, SVG -> PNG) with its Inter TTFs copied to `scripts/fonts/` (SIL OFL,
  licence beside them). Both it and the emoji set are **devDependencies**,
  and the Dockerfile installs `--omit=dev`; `.dockerignore` leaves out
  `scripts/` and `og-manifest.json`. A card only changes when `lab.js` does,
  which only changes with a deploy, so a live renderer would buy nothing but
  a native binary in the image. The live keep % is deliberately not on the
  card: unfurlers cache for days, so it would be wrong by the time it was
  seen.
- **The emoji.** Inter's Latin subset has none, and resvg does not draw a
  colour emoji font (tried: NotoColorEmoji draws blank). Each emoji is drawn
  from Noto Emoji's own SVGs (`@iconify-json/noto`, Apache-2.0), looked up by
  code point, ids prefixed so two emoji on one card cannot share a gradient.
  An emoji the set lacks becomes the app's initial on a white tile. The card
  is the app's two colours, darkened only as far as white text needs for
  4.5:1 (Spar's orange and Snapquote's teal needed it; the test checks every
  app), its name, tagline, drop number and address.
- **Redrawn 2026-11-23 to match the redesigned page** (Erik's ask): every
  card is the lab's navy panel — fine grid, a cyan and a violet glow, the
  flask mark, letter-spaced labels (Inter; no mono face is bundled and none
  was added), a luminous rule with ticks above the address. The app's
  identity is its two colours as a tile behind its emoji, in the page's
  viewfinder brackets, with a soft glow of the same colours kept to the
  right of the words. All text sits on the navy in white or near-white; the
  tile's colours are still deepened to the 4.5:1 the test checks. Redrawn
  with `npm run og -- --redraw`, so every card has a new `?v=`.
- **The landing card** (`public/og/lab.png`) shows how many apps have
  shipped and the newest nine as tiles, the newest ringed "NEW", so it is
  redrawn by every drop.
- **Tags** live between `<!-- lab:og ... -->` and `<!-- /lab:og -->` in
  `public/index.html` and each `apps/<slug>/public/index.html`, written by the
  script (never by hand), just before `</head>`. Every value is escaped.
  `og:image` carries `?v=<first 10 hex of the PNG's sha256>`, so a redrawn
  card is a new URL and LinkedIn's cache cannot serve the old one. Served
  from `public/og/` by the host's static handler, so no app may be called
  `og` (tested).
- **`og-manifest.json`** records, per card, a hash of the `lab.js` fields it
  was drawn from and the PNG's version. `test/og.js` recomputes both and
  compares every tag block byte for byte, so a new app without a card, an
  edited tagline without a redraw, or a hand-edited tag fails `npm test`.
  `npm run og -- --check` says what is stale without writing;
  `npm run og -- --redraw` redraws every card (after changing the drawing
  code, which the input hash does not cover).
- Unfurlers read the landing's and the apps' own HTML. An app's share pages
  (Booth's `s/<token>`) reuse its `index.html`, so they show the app's card —
  never the shared record.

## Deploy

- Service `challenge`, database `challenge`, runtime account `challenge-run@`
  (datastore.user on `challenge` + `identity`; secrets `anthropic-api-key`,
  `identity-session-secret`).
- **Live since 2026-09-24** at `https://challenge-u4h4ftn3fa-uc.a.run.app`,
  and at `https://challenge.strongtechnicalconsulting.com` since its CNAME
  went in on 2026-09-25.
- First deploy (done):
  `gcpdeploy create challenge --env PASSKEY_RP_ID=strongtechnicalconsulting.com --domain challenge.strongtechnicalconsulting.com`
  then DNS at the registrar: `CNAME challenge -> ghs.googlehosted.com`
  (done 2026-09-25).
- Every deploy after: a push to `main` that touches `challenge/` runs
  `.github/workflows/deploy-challenge.yml` (keyless; does what
  `gcpdeploy ship challenge` does, then a live check and rollback).
  `gcpdeploy ship challenge` by hand still works where a deploy credential
  exists.
- Billed per request (`cpuIdle: true`) like everything else — never keep
  working after a response.
- **Optional, plain (not secret) settings on the service:**
  `CHAPTER_BOOKSHOP_ID` and `CHAPTER_AMAZON_TAG` - affiliate ids for
  Chapter's "Buy this book" links (2026-11-22). Unset, the links are
  ordinary store searches; see `apps/chapter/CLAUDE.md`. Chapter's "Read it"
  frames `https://archive.org` - allowed today because the host's CSP sets
  no `frame-src` or `default-src`; adding either must allow that origin.

### One copy of the heavy dependencies (2026-10-18)

The instance has **512 MiB**, which gives Node about a 256 MB heap. Every app
ships express, Firestore, the Anthropic SDK and the passkey library at the
same ranges, and each loaded its own copy: ~8 MB of heap per app. At 34 apps
(Sniff, 2026-10-17) a cold start needed ~305 MB, so instances died out of
memory a second after "[lab] mounted" and visitors got 503s for a day;
Boomerang's deploy then never became ready. Now `server.js` resolves those
four packages, when an app's own source file requires them, from the host's
`node_modules` (`SHARED_DEPS`): one copy for the lab, ~40 MB of heap at 35
apps. The host's `package.json` lists all four at the apps' ranges, so a new
app with the same dependencies costs almost nothing. `test/lab.js` fails if
an app's own copy is loaded. An app run on its own (its tests, `npm run dev`
in its folder) still uses its own `node_modules`. **A new app with a heavy
dependency of its own** should either add it to the host and `SHARED_DEPS`,
or be measured: `node --expose-gc -e "require('./server.js');gc();console.log(process.memoryUsage())"`.
Raising the memory is a service setting, not a daily-run change.

## Security fixes (2026-09-27)

A review of the lab found these; all fixed the same day.

- **Vote stuffing.** `POST /api/lab/:slug/vote` minted a `lab_vid` for any
  cookieless request, so a curl loop added a vote (and a `lab_voters` and a
  `lab_streaks` write) per request. A vote now needs an id the request already
  carries (the page's own `GET /api/lab` mints it before anything can be
  tapped; a bare request is a 400 "Reload the page to vote."), and an address
  may bring at most `LIMITS.votersPerIp` (20) different ids to the vote route
  an hour, 2,000 across the instance; the rest are 429 and count nothing.
  IPv6 counts by its /64. Withdrawing a vote never cast writes nothing. Notes
  need an id too and are capped at 10 an hour per address and 300 across the
  instance. In memory, per instance, like Receipt's `newVotersPerIp`. The id
  is still random rather than signed, so this slows stuffing rather than
  stopping it: someone with many addresses can still vote many times.
- **A script CSP on the host and every app** (`script-src 'self';
  object-src 'none'; base-uri 'self'` plus `frame-ancestors`). All the apps
  share this origin, so one app's injection would run as every app. No page
  has an inline `<script>` or `on*=` handler, which `test/lab.js` checks on
  every `index.html`; every page was rendered in headless Chromium at 390 and
  1280 px with no CSP violation. **A new app must not add inline script.**
- **Teammates' uids.** Booth and Pop Quiz sent members each other's uids
  (base64url of the email). Now a per-event (per-team) opaque HMAC id, `mine`
  and `you`; see those apps' notes.
- **Spar's public names.** New players are "Player 4821" until they pick a
  name; an old handle made from the email is shown neutral on public surfaces.
- **Snapquote** reads its 9 MB draft body only after the sign-in and budget
  checks; **Spar** team codes have Booth's wrong-guess limiter; **Spar,
  Snapquote, Chaser, Glowup, Rave, Booth and Pop Quiz** no longer pass a
  model provider's error to the page (Receipt's `fail()`).

## Lab Pulse: /pulse (2026-11-08)

After the 2026-11-01 iPhone builds all failed on an unaccepted Apple
agreement and nothing said so anywhere Erik looks, he asked for one page
showing the five iPhone apps and every lab app:
`challenge.strongtechnicalconsulting.com/pulse`, public like the rest of the
lab, linked from the landing footer. Read-only: no model call, no sign-in, no
cookie, nothing stored. Logic in `pulse.js`, routes in `server.js`, page in
`public/pulse.html`, `pulse.css`, `pulse-page.js`; tests in `test/pulse.js`.

- **Two sources.** (1) `pulse.json` on this repo's orphan `pulse-data`
  branch, written every three hours by `.github/workflows/pulse.yml`
  (`mobile/scripts/pulse.py`, see `mobile/README.md`): per iPhone app, the
  latest `ios.yml` job result with its run, the last successful upload,
  and from App Store Connect (read-only) the newest build's version and
  number, processing and beta state, upload and expiry dates; plus the
  latest `ci.yml` run on main. (2) What this instance knows at request
  time: every drop in `lab.js`, which apps it actually mounted, and
  `build-stats.json`. The 57 lab rows never depend on (1).
- **pulse.json is untrusted** (it comes from a git branch): fetched inside
  the request from `raw.githubusercontent.com` (no timer), 3 s timeout,
  256 KB cap, no redirects, then `validate()` field by field: known keys
  only, enums, bounded patterns, `https://github.com/eRock35/eriks-projects/actions/...`
  URLs only, a bundle ID that must match the host's own table. A bad field
  is dropped and reported by path; no readable schema or date and the whole
  file counts as missing. App names come from the host, never the data. The
  page draws with `textContent` only and re-checks every link.
- **Cached** in memory five minutes; a failed fetch is remembered for a
  minute and keeps showing the last good copy, marked. Missing (before the
  first workflow run), invalid or unreachable: `/api/pulse` still answers
  200 with every lab row and says the build data is unavailable.
- **The banners.** "Accept the updated Apple Developer Program License
  Agreement at developer.apple.com (Account Holder), then re-run 'iPhone
  apps to TestFlight'." when App Store Connect answered with the agreement
  403 or the latest builds failed on it (the gatherer reads a failed job's
  log once and keeps only one word). A second one when a newest TestFlight
  build expires before the next scheduled build (1st of the month, 09:23
  UTC; `test/pulse.js` fails if `ios.yml`'s cron moves).
- **No per-app test result, on purpose.** `ci.yml` runs the landing's
  suites, a syntax check and shared-file drift, not this folder's `npm
  test`, so the page shows one CI line for the repo and says so. Adding the
  lab's suites to CI would make that line mean more; it is not done.
  Business/everyday "kind" is not in `lab.js`, so the page does not guess it.
- **Never in pulse.json or on the page**: the Team ID, the key id, the
  issuer id, any token, any email address, any App Store Connect numeric
  id. Both the gatherer and the host check for them.
- No app may be called `pulse` (apps mount ahead of the host's routes;
  tested). Contrast is 4.5:1 or better for every text colour in both
  themes (tested from the CSS tokens and measured in the browser), tap
  targets 44 px, the table scrolls in its own box at 390 px.

## Lab AI guard (2026-11-23)

Erik approved moving some lab apps' AI to Gemini (Vertex AI) and keeping
others on Claude, with cost guards enforced **in the apps**, on top of his
Google Cloud budget alerts: **$25 a month per provider** (claude, gemini)
and **burst limits per person**. Apps are redesigned one at a time; each
redesigned app calls this guard around its model call. **An app not yet
redesigned does not touch it and works exactly as before.** Code in
`lib/ai-guard.js` and `lib/vertex.js`, tests in `test/ai-guard.js`.

- **Why a global.** The host creates one guard before any app is required
  and sets `global.LAB_AI_GUARD`. Apps are separate packages the host mounts
  (and run on their own for their tests), so they cannot require the host's
  files - the same reason `SHARED_DEPS` exists - and a copy per app would
  mean one month cache and one burst book per app. An app run on its own has
  no guard: treat `global.LAB_AI_GUARD` undefined as "not in the lab".
- **The rule for every redesigned app's model call:**
  `allow` -> the existing identity gates (`requireBudget` etc., unchanged)
  -> the call -> `record`.

  ```js
  const guard = global.LAB_AI_GUARD;
  const g = guard && await guard.allow({ provider: 'gemini', req, app: 'rave' });
  if (g && !g.ok) return res.status(g.status).json({ error: g.message, code: g.code });
  // ... identity gates, then the call ...
  const { json, usage } = await guard.gemini.generate({ model: 'gemini-3.8-flash', contents, responseSchema });
  await guard.record({ provider: 'gemini', app: 'rave', usd: guard.priceUsd({ provider: 'gemini', model: 'gemini-3.8-flash', ...usage }) });
  ```
- **`allow({ provider, req, app })`** resolves `{ ok: true }` (and counts the
  call) or `{ ok: false, status, code, message }`: `burst-minute` (429, "Lots
  of people are using AI right now - try again in a minute."), `burst-day`
  (429) or `monthly-cap` (503, "AI answers are resting until next month;
  everything else still works."). Send the message; never call the model.
  Bursts: **5 a minute and 30 a day per signed-in account** (`req.user.id`,
  across every app and both providers) **and the same per address** (`req.ip`,
  IPv6 by its /64, the vote limiter's `ipKey`). Sliding windows, in memory,
  per instance, at most 10,000 keys. Checked and counted synchronously, so
  parallel requests cannot all pass. **They fail open** (a bug there logs and
  allows). The cap is checked first.
- **`record({ provider, app, usd })`** after a call, with the cost from
  `priceUsd`: `FieldValue.increment` on `lab_ai_spend/<provider>-<YYYY-MM>`
  (UTC month, field `usd`) in the `challenge` database through the host's
  store (memory under `LAB_MEMORY=1`). Created on first write. Bad arguments
  throw; a store failure is logged and resolves `false` (the answer still
  goes out). Record a call that failed after the model billed it too
  (`VertexError.usage`).
- **The cap.** Month-to-date dollars are cached per instance and re-read at
  most every 30 s (this instance's own records add at once), so instances
  can overshoot by up to 30 s of spend. **It fails closed**: no readable
  total and no cached value for this month -> `monthly-cap`. One log line
  when a cap is crossed (`[ai-guard] gemini monthly cap reached for
  2026-11: $25.01 of $25.00`), no user data.
- **Changing the numbers** is a Cloud Run env change, no code:
  `LAB_AI_CAP_CLAUDE_USD`, `LAB_AI_CAP_GEMINI_USD` (default 25 each);
  `LAB_AI_BURST_MINUTE` (5), `LAB_AI_BURST_DAY` (30), and
  `LAB_AI_BURST_IP_MINUTE` / `LAB_AI_BURST_IP_DAY` (default to the account
  numbers). To lift a cap early in a month, raise its env var (or, with
  Erik's say-so, lower that month's `usd` in Firestore).
- **A per-app allowance** (Erik, 2026-11-23, for Spar, whose practice round
  is a call a turn): `LAB_AI_BURST_APP_<SLUG>="<perMinute>/<perDay>"` gives
  that app its own burst book per account and per address instead of the
  shared one, so its calls neither use up nor are stopped by the lab-wide
  5/30. Set on the service: `LAB_AI_BURST_APP_SPAR=15/150`. Malformed values
  are ignored. The monthly caps are unchanged and still apply.
- **An owner's grant** (root CLAUDE.md "Owner AI grants"): when
  `req.user.aiGrant` is present and not past its `until`, its `perMinute` /
  `perDay` raise (never lower) that person's account numbers, shared book or
  an app's own. Their address is then counted in a book of its own (`ig:<ip>`)
  at the same raised numbers rather than the shared `i:<ip>` one: the
  per-address book stops one actor with many accounts, a granted account is
  one Erik approved, and this way neither the grant nor housemates use each
  other up. Only a request signed in as that account gets it (`req.user`
  carries the whole record: identity's `attachUser`). The monthly caps are
  untouched.
- **`priceUsd({ provider, model, inputTokens, outputTokens, at })`**: Claude
  from the identity's `PRICES`/`priceOf` (read from an app's synced copy -
  the image has no `shared/`; optional `cacheWriteTokens`, `cacheReadTokens`,
  `webSearches`, `iterations`, or the response's whole `usage` object, which
  then wins; per-model cache rates and the advisor tool's
  `usage.iterations` are priced there - see the root notes on pricing). **An
  app that adds the advisor tool passes `usage: res.usage`**, or the
  advisor's tokens are not counted against the cap; Gemini `gemini-3.8-flash` $0.75 in / $3.75 out per 1M
  through 2026-12-31, **$1.50 / $7.50 from 2027-01-01 UTC**;
  `gemini-3.5-flash-lite` $0.30 / $2.50. An unknown model **throws** - never
  priced as zero. New Gemini models go in `GEMINI_PRICES` (and `lib/vertex.js`
  `MODELS`).
- **`gemini.generate({ model, contents, responseSchema, systemInstruction,
  generationConfig, timeoutMs, fake })`** -> `{ json, usage: { inputTokens,
  outputTokens } }`. A token from the metadata server (the runtime account,
  cached to near expiry), POST to the global Vertex endpoint in
  `metal-celerity-236019`, JSON mode with the schema, 30 s timeout, no
  redirects, thinking tokens counted as output. Errors are `VertexError`
  (`code`: timeout, token, http, blocked, bad-json, too-large) with no
  provider text in the message - still never pass them to the page. Fake
  (a sample built from the schema, no network) with `LAB_FAKE_AI=1`, which
  the host sets under `LAB_MEMORY=1`, or a caller's `fake`. It does not call
  `allow`/`record` itself. Using it needs Vertex AI enabled and
  `aiplatform.user` for `challenge-run@` - Erik's step, not a daily run's.
- **`GET /api/lab/ai-guard`**: `{ claude: { capUsd, monthUsd }, gemini: {
  capUsd, monthUsd } }` to the cent (`monthUsd` null when unreadable).
  Public and board-free: nothing per user or per app. `max-age=30`.
- Memory: the guard costs about nothing at start (the identity price table
  loads on the first Claude price).

## Claude through federation (2026-11-23)

Erik set up workload identity federation on the Claude Console (rule "gcp",
issuer "google-cloud", target service account "erik-apps") and asked for the
lab's own Claude usage to run on it instead of the long-lived API key.
`lib/claude-auth.js`, installed by `server.js` right after the AI guard;
tests in `test/claude-auth.js`.

- **Off unless `LAB_CLAUDE_AUTH=federation`** on the service. Unset it (an env
  change, no deploy) to go straight back to the key. The ids are plain
  settings, never in this public repo: `LAB_WIF_RULE_ID` (fdrl_...),
  `LAB_WIF_ORG_ID`, `LAB_WIF_SERVICE_ACCOUNT_ID` (svac_..., optional),
  `LAB_WIF_WORKSPACE_ID` (wrkspc_...; required because the rule is enabled in
  every workspace), `LAB_WIF_GOOGLE_SA` (the Google service account the rule
  matches), `LAB_WIF_AUDIENCE` (default `https://api.anthropic.com`).
- **How.** Every app builds `new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY })`
  from the host's copy of the SDK (SHARED_DEPS), so the host swaps the SDK's
  `client.js` `Anthropic` export for a subclass before any app is required.
  A client made with **the lab's key** gets a fetch that sends
  `Authorization: Bearer <federated token>` and no `x-api-key`; a client made
  with **any other key (BYOK)** is untouched. No app changed.
- **The token.** `challenge-run@` (Token Creator on the Google service
  account) asks IAM Credentials for that account's Google ID token (audience,
  `includeEmail`), exchanges it at `POST /v1/oauth/token`, and caches the
  Anthropic token until a minute before it ends (10 minutes on the rule); one
  exchange at a time. The exchange itself is free.
- **Never breaks the lab.** No token (any failure) -> the request goes out with
  the API key, a one-minute back-off, one log line a minute
  (`[claude-auth] federation unavailable (<code>); using the API key`), no
  ids or secrets. A token the API refuses (401) is dropped and that request
  is re-sent with the key. So `ANTHROPIC_API_KEY` stays on the service as the
  fallback.
- **`GET /api/lab/claude-auth`**: `{mode, configured, lastOkAt, lastError,
  exchanges, fallbacks}`, nothing secret; `?check=1` tries an exchange (no
  model call), at most once a minute per instance.
- The guard's `priceUsd`/`record` are unchanged: same models, same prices.
  Usage shows in the Console under the rule's workspace.

## Prompt caching from the host (2026-11-23)

Erik approved making Claude cheaper before adding the advisor tool anywhere.
`lib/claude-cache.js`, installed by `server.js` right after federation (on
top of whatever class that left, so the two compose); tests in
`test/claude-auth.js`. **No app changed.**

- **Off unless `LAB_CLAUDE_CACHE=1`** on the service (an env change; unset to
  go back). Then every `messages.create` / `messages.stream` request from any
  lab client - the lab's key, federated or not, and BYOK alike - gets
  `cache_control: {type: 'ephemeral'}` on its **last system block** (a string
  system becomes one text block), which caches tools + system together. One
  breakpoint, never more; the caller's params are never mutated.
- **Only when it can pay.** Not when the request already has any
  `cache_control` of its own (top level, tools, system or messages: the app
  decided); not when system + tools is under the model's minimum
  (`MIN_TOKENS`: 512 on Opus 5/5.5, Sonnet 5.5, Haiku 5.5, Fable/Mythos;
  1024 on Sonnet 5, Sonnet 4.6, Opus 4.8; 4096 on Haiku 4.5), estimated at 4
  characters a token so a borderline prompt is left alone; not for an unknown
  model; and **not the first time a model+tools+system prefix is seen in five
  minutes**. A write costs 1.25x, so a prefix that differs every request
  would pay it every time and never read it back; marking only a repeat
  means a read can follow. One uncached call per idle prefix is the cost.
- **The cap.** Apps report input/output tokens to the guard, and a cached
  prefix leaves `input_tokens`. So for a lab-key call it marked, the module
  records the cache part itself (`guard.record`, app `lab-cache`) and tags
  the usage object so a later `priceUsd({ usage })` does not count it twice.
  BYOK spend is the member's and is not recorded. The identity ledger
  (`meter`/`recordUsage`) prices the whole usage and needs nothing.
- **Who benefits today** (2026-11-23 survey): every app's free tier is Haiku
  4.5, whose 4,096-token minimum no lab prompt reaches, so nothing caches
  there. On the paid tier (Sonnet 5, 1,024) about a dozen apps with big tool
  schemas or prompts will: boxed, covenant, drill, duohunt, lastday, leash,
  receipt (recap), reset, shadow, shelflife (items), sprout, tieout. A model
  move to Haiku 5.5 / Sonnet 5.5 (512) would bring in most of the rest.
  Spar marks its own system prompt, but it carries `turnsLeft`, so it writes
  every turn and never reads: move that line into the messages to fix it.
- `GET /api/lab/claude-auth` now carries `cache: {on, marked, firstSeen,
  short, own, prefixes}` (counts only).

## Commit and PR conventions

Never put a Claude session link in anything pushed to GitHub. See the repo
root CLAUDE.md.
