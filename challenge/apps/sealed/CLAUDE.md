# For Claude: Sealed

A time capsule of predictions. Everyone at the table adds a few for the
year ahead from one link; nobody can read them - not even their own -
until the day it opens; then the group reads them out, marks what came
true, and sees who called the year best.

Built 2026-12-31 as drop #109, the day's daily drop and the **New Year's
Eve holiday drop**. An **everyday** app by kind (Dayoff, the day before,
was a business one), so the next regular drop is a business one. The
holiday table's seeds were a resolution tracker and a year in review;
neither is something a room of people does together at eleven at night.
Nothing was spiking in Friction; the ideas inbox was not read (the
session had no Lab-data token).

## Why it exists

New Year's Eve has a long flat hour before midnight, and the
conversation always turns to next year. People make predictions out
loud and nobody remembers them. Writing them down and sealing them is
the old version of this game; it fails because the envelope is lost, or
somebody peeks, or nobody remembers where it is a year later. A link in
the group chat is findable in a year, and a server can do what an
envelope cannot: refuse to show anyone the words until the day.

It is **not a repeat** of Hatful (names in a hat, a game played and
finished the same night), Inside Joke (trivia from a group's own photos),
Pencil (keeping score), Ajar (a door a day) or Kindly (dates that
matter). Nothing else in the lab or the portfolio keeps something shut
until a date.

## What it does

- **Shut** (the first screen until the day): "Sealed until 31 Dec 2027 ·
  It opens in 365 days. 7 predictions from 4 people inside.", **Add a
  prediction**, "Who's in" (a name and a count each - never the words)
  and a few prompts for the stuck.
- **Adding**: what you predict (140 characters) and your first name (the
  phone remembers it, `sealed-me-v1`). The form says to check it now:
  once in, nobody can read it, the writer included.
- **Open** (from the day): every prediction under its writer, each with
  **Came true** / **Didn't** (tap again to take the mark off); "6 of 9
  marked so far · 4 came true", and when every one is marked, "Ana and
  Cy called it best: 2 right." Nothing more can go in.
- **More**: pass it round (one link), the capsule's name and the day it
  opens, the example, start again, what is kept.
- **See one opened** (`#try`, or the button): a made-up capsule from a
  year ago, opened today - nine predictions, six marked.
- Any day up to two years off: it works for a birthday or a wedding.

**Where it lives:** `challenge/apps/sealed`, served at
`challenge.strongtechnicalconsulting.com/sealed/`, data in `sealed_*`
collections of the lab's `challenge` database. See `challenge/CLAUDE.md`.
Every browser URL is relative to `BASE`; keep it that way.

## No model

**No model is called anywhere in Sealed**, and the page claims none
(tested: the server has no client, `package.json` has no SDK). The shared
account is mounted at `/api/auth` only so the lab's one sign-in and its
confirm-your-email banner behave here as everywhere; nothing in the app
asks for it, and being signed in opens nothing (tested).

## The seal: what it is, and what it must never be called

**On a link, the words are kept on the server and are not sent to any
phone before the day.** That is the whole mechanism, and it is real: the
test reads every answer the server gives across a sealed year - to the
writer, to another phone, to a read, a write, a refusal and a `since` -
and finds no word in any of them.

- **`seal(view, today)`** (the rules) copies the capsule with every
  prediction's `text` emptied and `hit` nulled while `isSealed`. **Every
  place `server.js` answers with a capsule it answers with
  `Core.seal(Core.view(doc), today())`** - three places, and the test
  counts them. A new route that returns a capsule must do the same.
- **It fails closed.** `isSealed` is true when the day it opens or today
  cannot be read; only a readable today on or after a readable day opens
  it.
- **The day cannot be moved once something is in.** `details` refuses any
  change to `open` while there is a prediction (tested with every way of
  asking, and over HTTP with a posted date, a header and a query string).
  Without this rule the seal would be worthless: anyone with the link
  could bring the day forward and read it.
- **The server's day is UTC's.** A capsule for 31 December opens at
  midnight UTC, which is the evening of the 30th in the Americas and the
  morning of the 31st in Australia. A phone whose own calendar says it is
  the day while the server's does not is shown "Nearly. The capsule keeps
  one clock for everyone (UTC)". A time zone per capsule would fix it and
  is not built.
- **The phone that seals it keeps no copy.** After `POST /api/lists` the
  local copy is replaced by the server's sealed answer, so the words are
  on no phone (tested in the browser by reading `localStorage`).
- **It is not encryption and not a vault**, and the page says so in those
  words: whoever runs the server (Erik, the lab's database) can read
  every prediction, and **a capsule that is only on one phone is merely
  hidden** - the words are in that phone's `localStorage`. The test
  refuses "encrypted", "secure", "end-to-end" and "tamper" on the page.
  Real secrecy would mean encrypting in the browser to a key released on
  the day; nothing here does that.
- **A link is the only way back.** There is no account and no lookup; the
  page says a lost link is a lost capsule.
- **Kindness.** Predictions about named friends are read out a year
  later. The page says "Keep it kind; everyone will hear it read out."
  There is no moderation, and nobody can read it to moderate it.

## The rules: `public/sealed-core.js`

One UMD rules file, run three times (the page, the server, the tests). **No
clock and no dice**: `now`, today and every id are handed in (tested by
reading the source).

- **Days** are `"2027-12-31"`, checked against the calendar and counted
  by arithmetic (Dial's `dayNo`). `cleanOpen`: a real day, after today,
  at most 731 days off (two New Year's Eves from tonight).
- **Text.** The capsule's name (60), a first name (24), a prediction
  (140). Each passes `refuse`: an email address, a link, seven digits in
  a row, `<` or `>` - refused with a reason. A year or a small number in
  a prediction is fine.
- **A prediction** is `{who, text, hit, at}`, id `n` and eight hex
  digits, 200 to a capsule. `hit` is `null` until the capsule is open;
  nothing arrives already marked. **`at` is the rules' `now`.**
- **One door** (`act`, with `ctx.today`):
  - `note`: only while shut ("It is open now. Nothing more can go in").
    The page picks the id, so the same tap twice adds once.
  - `unnote`: only while shut. **The page does not offer it** - sealed,
    nobody can tell which prediction is theirs - but the rule is there
    for a later "take back the one I just added".
  - `mark {id, hit}`: only once open; `true`, `false` or `null`; writes
    the one field `notes.<id>.hit`.
  - `details {title, open}`: the name always; the day only while empty.
  A change is `{set, del}` of dotted keys; the same thing twice writes
  nothing and the version does not move.
- **Nothing derived is stored**: `plan(view, today)` gives `sealed`,
  `daysTo`, the people in the order they first added (folded by case)
  with their counts, and - only when open - their predictions, hits and
  misses; `winners` (most right, ties named together) only when every
  prediction is marked and somebody got one; and `hollow`: open by this
  phone's calendar, but the copy came sealed and has no words yet.
- `view` is the kept form (words and all, never the link key); `seal` is
  what leaves. `cleanList` refuses a hollow copy, so a sealed capsule
  cannot be put on a link a second time with its words gone.

## The data

**Until it is put on a link, a capsule is only on the phone**
(`localStorage`, `sealed-list-v1`), words included, and opens by that
phone's own calendar.

**On a link**: `POST /api/lists` sends what the phone holds (cleaned by
`cleanList`) and answers, once, with an id, a key and the sealed capsule.

- `lists/<id>` - ONE versioned document: `{title, open, v, share, notes:
  {<nid>: prediction}, createdAt, updatedAt}`.
- **The link is `#l=<id>.<key>`.** The key (128 random bits) is stored as
  it is. The page reads it from the fragment, takes it out of the address
  bar at once, keeps it (`sealed-share-v1`) and sends it only in the
  **`X-Sealed-Link` header** - never in a URL, so it is in no log.
- **Whoever holds the link can add a prediction, see who has added how
  many, and destroy the capsule**; once open, read it all and mark it.
- **Every change is decided on the current document inside a
  transaction** (`transactKeys`), with the server's own day.
- **`?since=<version>`** answers `{same: true}` when nothing has moved.
  Opening does not move the version, so **the page asks with
  `since=open`** (which never matches) once its own calendar says it is
  the day and its copy is hollow.
- **The same 404, word for word**, for an unknown id, a malformed one, a
  wrong or missing key and a deleted capsule.
- **Expiry on read: 1,100 days** after the last change - two years
  sealed and a year to enjoy it. No timer. **"Destroy the capsule"**
  deletes the document at once; a phone whose copy came sealed keeps
  nothing (there are no words in it to keep), one that had already
  opened keeps what it read.
- **`clock`** (exported from `server.js`) is the server's one "now", and
  its UTC day is the `today` of every seal.

### Privacy, said plainly

A capsule's name and day; per prediction a first name, up to 140
characters, a mark and a time. No email address, phone number or account
id, and nothing about who opened it. Predictions are about real people
and are kept for up to three years: the page says so.

### Limits (per instance, in memory: they slow a script, not a determined one)

10 new capsules on a link per address an hour; 30 distinct wrong ids or
keys per address in 15 minutes (the same dead link asked for again is not
counted twice); 600 writes per address and 400 per capsule in 10 minutes;
bodies 256 KB (a full capsule fits in one request - tested); 200
predictions.

## The look

The lab's house style (`public/app.css` opens with the rules): white page,
hairlines, system fonts, one accent - a bottle green, `#2a4e18`, for the
brand dot, links and the primary button (`#b9dba6` in the dark theme). A
prediction that came true is green and its "Came true" button is
pressed; one that did not is struck through and its "Didn't" is pressed:
never colour alone. On phones a floating pill with two places (Capsule,
More); from 900px the same in the header. No animation beyond colour
transitions, all inside `prefers-reduced-motion: no-preference` - so
there is no countdown ticking and no confetti at the opening; a reveal
one prediction at a time would be the natural next thing. **No style
attribute anywhere.**

**The lab card's colours** are that bottle green and a signal red,
`#2a4e18` and `#da383c`: 11.5 (11.50) from Shred and 11.5 (11.54) from
Rep, and 20+ from every card whose own test demands 20. White text holds
9.54:1 and 4.55:1. This test pins 11.5, and **one colour is left at 11.5
or more** (a 2-step grid): the next card must pin a lower floor. The
rule needs Erik's decision: see `challenge/CLAUDE.md` "Lab card colours".
The emoji is the crystal ball.

## Local run and tests

```
npm run dev     # memory store, at http://localhost:8217/sealed/
npm test        # the rules first, then end to end over HTTP under a /sealed mount
```

`SEALED_MEMORY=1` **throws on Cloud Run**. There is no fake-AI switch
because there is no AI. `test/run.js` (25 tests): text; ids and the link;
the day it opens; a prediction; shut and open; the details; what leaves
the server; where the capsule stands; putting a held capsule on a link;
no clock and no dice; the example; contrast and the lab card; the page's
promises; the copy and the switches; and over HTTP: signed out,
cross-site writes, putting a capsule on a link, **the seal across a
year**, many taps at once, the same 404, expiry, the limiters, hostile
input, the account, and what the store holds.

The shared files (`lib/identity.js`, `identity-store.js`, `byok.js`,
`stripe.js`, `webauthn.js`; `public/verify-banner.js`) are synced copies -
edit them in `eriks-projects/shared/`. The server, the store, the dates
and the link half of the page follow Dayoff; the idea of a view that
holds less than the document follows Nextup's `board` and Hatful's `hat`.

## Routes

Public: `GET /api/health`, `/healthz`, the page. A capsule on a link (the
`X-Sealed-Link` header): `POST /api/lists`, `GET /api/l/:id`
(`?since=t`), `POST /api/l/:id/act`, `DELETE /api/l/:id`. The shared
account at `/api/auth`.

## Not built, on purpose

- **A reminder when it opens.** The one thing this app most wants, and
  the lab schedules nothing: Overhead's push and its ten-minute tick are
  the pattern, and a capsule would need a phone's push address kept for a
  year. Erik's call. Until then the link in the group chat is the
  reminder.
- **Real secrecy** (encrypting in the browser), and a time zone per
  capsule (above).
- Taking back or correcting a prediction once it is in (the rule exists;
  the page would need a "this one is mine" token kept on the phone).
- Resolutions - a promise to yourself rather than a guess about the
  year - and checking in on them through the year. A second kind of note
  would do it; it is a different, lonelier app.
- Photos, a letter to your future self, voice notes.
- Opening one prediction at a time, votes on whether one "really" came
  true, a league across years.
- Working with no signal from a cold start (no service worker).
- Any model call.

## Security

A script CSP on every page; no inline `<script>`, `on*=` or `style=`;
clicks by one `data-act` listener, forms by one `submit` listener. Every
non-GET `/api/*` outside the shared account refuses another site's request
(403) and a body that is not JSON (415). Every name and prediction is
untrusted: cleaned in the core, escaped on render. Ids are checked
against their shape before they are ever used as a key (`__proto__`, and
`<id>.text` or `<id>.hit` as an id, do nothing - tested). The day is the
server's: no posted date, header or query string moves it (tested).
`Referrer-Policy: no-referrer` and `noindex` on the capsule APIs. Only
the app's own errors reach the page in their words. A capsule put on a
link takes nothing from the page but its name, day and predictions (a
posted `share`, `v`, `id`, `createdAt`, `sealed` or `hit` is ignored -
tested).

## Commit and PR conventions

Never put a Claude session link in anything pushed to GitHub. See the repo
root CLAUDE.md.
