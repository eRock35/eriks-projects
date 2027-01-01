# For Claude: Pace

This year's number, month by month. Last year goes in as twelve numbers
and comes back as a year in review; this year's target is shared out by
last year's shape, so a shop with a big December gets a big December; then
one number a month says whether the year is ahead or behind, what is
still needed and where it ends "at this pace".

Built 2027-01-01 as drop #110, the day's daily drop: **New Year's Day**,
the holiday drop, and a **business** app by kind (Sealed, the day before,
was an everyday one), so the next regular drop is an everyday one. The
holiday table's seed was "year-in-review for a business"; this is the
review and the resolution in one. Nothing was spiking in Friction; the
ideas inbox was not read (the session had no Lab-data token). The first
idea for the day, a year-end stock count, is Aisle's already.

## Why it exists

A small-business owner says "ten percent more this year" on the first of
January. By March nobody knows whether it is happening: the target was one
number for the year, the months are not equal, and a quiet February looks
like failure when February is always quiet. The fix is a spreadsheet with
a seasonality column, which most owners never build.

It is **not a repeat** of Hike (raising prices), Tally (closing a day's
card sales against the payout), Stars (which menu items earn), Doorbuster
(whether a deal pays), Waterfall (deferred revenue), Burnrate (an agent's
tokens), Kitty (a cash tin) or Odo (a mileage log - the same "a number at
a time, then a spreadsheet" shape, a different record). Nothing else in
the lab or the portfolio sets a target for a year or tracks one.

## What it does

- **Last year** (the tab a new user lands on): twelve rows, tap one to
  type it, or **Paste twelve months** (a column or a row from a
  spreadsheet; newlines, tabs or semicolons between them). Then the
  review: the total, "Best month: December, $48,500 (16.3% of the
  year).", the quietest, "The best three months brought 36% of the
  year.", the two halves, and a bar a month.
- **The target**: "The same", +5%, +10%, +15%, +20% of last year fill the
  box; or any number. No target is fine: the page still compares with
  last year.
- **This year** (the first tab): the target, a progress bar, and what is
  worth knowing - "$181,800 in from 8 months: 56% of the target.",
  "Behind plan by $2,898.", "+5.7% on the same months of 2025.", "At this
  pace the year ends at about $314,979.", "$138,200 to go over 4
  months.", "September and October are not in yet." Then every month:
  its plan, last year's figure, what came in and how far ahead or behind
  its own share; for months to come, what each now needs.
- **More**: share by a link, the name, what is counted ("Sales",
  "Covers", "Bookings"), the money sign and the year; the spreadsheet;
  **Start next year** (this year becomes last year, in one tap); the
  example; start again; what is kept.
- **See one** (`#try`, or the button): a made-up bookshop eight months
  into a year, a little behind.

**Where it lives:** `challenge/apps/pace`, served at
`challenge.strongtechnicalconsulting.com/pace/`, data in `pace_*`
collections of the lab's `challenge` database. See `challenge/CLAUDE.md`.
Every browser URL is relative to `BASE`; keep it that way.

## No model

**No model is called anywhere in Pace**, and the page claims none (tested:
the server has no client, `package.json` has no SDK). The shared account
is mounted at `/api/auth` only so the lab's one sign-in and its
confirm-your-email banner behave here as everywhere; nothing in the app
asks for it, and being signed in opens nothing (tested).

## What it must never claim

- **It is a sum, not a forecast.** "At this pace" scales the months that
  are in by last year's shape. The page says so under the months and
  under "What this keeps", and the test refuses "predict", "projected",
  "on track to", "will reach", "guaranteed" and "financial advice". Keep
  the wording "at this pace ... about".
- **It is not accounts.** It reads no till and no bank; the numbers are
  whatever was typed. No profit, no tax, no audit (the test refuses the
  words).
- **A target is the owner's own.** The +10% buttons are shortcuts, never a
  recommendation of what a business should aim for.

## The rules: `public/pace-core.js`

One UMD rules file, run three times (the page, the server, the tests). **No
clock and no dice**: `today` (a `YYYY-MM-DD` string, the phone's own day)
is handed in, and only `plan` and `csv` take it - to say which months of
the year are over and not in yet.

- **Amounts are whole units** (no cents: this is a year's sales, not a
  till), 0 to 99,999,999, read by their shape (`parseAmt`: thousands
  commas or spaces, a sign in front, cents rounded away), never
  `parseFloat`. **0 is a month** (a closed month); "nothing in" is the
  key being absent. A goal is for the whole year (`isGoal`, up to twelve
  full months); 0 is "no target".
- **Text.** The name (60) and what is counted (24). Each passes `refuse`:
  an email address, a link, seven digits in a row, `<` or `>`.
- **The document**: `{title, what, cur, year, goal, last: {m01..m12},
  act: {m01..m12}}`. A month is one of twelve fixed keys (`isMonth`),
  checked before it is ever used as a key.
- **`split(total, weights)`** shares a total out in whole units that add
  up to exactly the total: each share rounded down, then the units left
  over go to the **largest remainder**, earliest first on a tie. It uses
  BigInt, because a large goal times a large month is past what a double
  holds exactly. A weight of 0 never gets a unit.
- **The shape** is last year's twelve months **when all twelve are in
  and they add up to something** (`shaped`); otherwise every month
  weighs the same and the page says so. One missing month means no shape
  on purpose: a shape from eleven months would quietly give the twelfth
  nothing.
- **`plan(view, today)`** - nothing it answers is stored:
  - each month's `plan` (its share of the goal);
  - `ytd`, and `planYtd` = the shares of **the months that are in** (not
    of the months the calendar says are over), so `diff` is like for
    like whichever months were typed;
  - `need`: what is left of the goal, shared over the months not in by
    their own weights (adds up to `left` - tested);
  - `pace`: `ytd / (weight of the months in) * (weight of the year)`,
    rounded; `null` with nothing in, with all twelve in, or when the
    months in weighed nothing last year;
  - `vsLast`: against the same months of last year, when every one of
    them is in; `growth`: the goal against last year's total;
  - `due`: months of this year that are over (by `today`) and not in;
  - `state`: `none` (no goal), `start`, `ahead`, `behind`, `on`,
    `reached`, `missed` (all twelve in and short);
  - the review: `best`, `worst` (the first of equals), `top3Pct`, the
    halves, each month's `share` (tenths of a percent) and `bar`.
- **One door** (`act`): `month` (`of: 'last'|'act'`, an amount or `null`
  to take it out), `lastall` (twelve at once), `goal`, `details`, and
  **`roll`**: this year's months become last year's (a month that never
  came in leaves no number behind), the goal is cleared, the year moves
  on by one. `roll` carries `from`, the year being closed, so two phones
  tapping it at once roll once (tested), and it is refused while nothing
  is in. A change is `{set, del}` of dotted keys; the same thing twice
  writes nothing and the version does not move.
- **The spreadsheet** (`csv`, `cell`): a row a month and a total; plain
  digits with a minus sign where one belongs; what is counted is the one
  typed cell, and it is quoted and made safe against a leading `=`, `+`,
  `-` or at-sign.

## The data

**Until it is put on a link, a year is only on the phone**
(`localStorage`, `pace-list-v1`): the page applies the same `act` itself.
Nothing is sent.

**On a link**: `POST /api/lists` sends what the phone holds (checked by
`cleanList`: a year is needed; anything that is not what the page makes
is refused whole; nothing else posted is read) and answers, once, with an
id and a key. From then on:

- `lists/<id>` - ONE versioned document: `{title, what, cur, year, goal,
  v, share, last, act, createdAt, updatedAt}`.
- **The link is `#l=<id>.<key>`.** The key (128 random bits) is stored as
  it is. The page reads it from the fragment, takes it out of the address
  bar at once, keeps it (`pace-share-v1`) and sends it only in the
  **`X-Pace-Link` header** - never in a URL, so it is in no log.
- **Whoever holds the link can see every number, change any of them,
  turn the year and switch the link off.** One key: there is no
  read-only link (see "Not built"). The page says it is for a partner or
  a bookkeeper, "not a group chat".
- **Every change is decided on the current document inside a
  transaction** (`transactKeys`).
- **The same 404, word for word**, for an unknown id, a malformed one, a
  wrong or missing key and deleted numbers.
- **Expiry on read: 500 days** after the last change (a year that is
  only looked at should still be there next January). No timer.
  Switching the link off deletes the document at once; each phone keeps
  its copy.
- The page re-reads a year on a link (`?since=<version>`) every 20
  seconds while it is showing, not while a sheet is open or on More. An
  answer that arrives after the page has moved on is dropped (`if
  (state.share !== sh) return`), as in Returnable.
- **`clock`** (exported from `server.js`) is the server's one "now"; the
  server never needs a "today" (only the page's `plan` does).

### Privacy, said plainly

A name, what is counted, a money sign, a year, a target and up to
twenty-four numbers. No email address, phone number or account id, and
nothing about who opened it. The numbers are a business's sales, so the
link is the thing to look after: the page says so.

### Limits (per instance, in memory: they slow a script, not a determined one)

10 new years on a link per address an hour; 30 distinct wrong ids or keys
per address in 15 minutes (the same dead link asked for again is not
counted twice); 600 writes per address and 400 per year in 10 minutes;
bodies 256 KB (the largest year is under 1 KB).

## The look

The lab's house style (`public/app.css` opens with the rules): white page,
hairlines, system fonts, one accent - a deep magenta, `#600c5e`, for the
brand dot, links, the primary button and the bars (`#f0c4ee`, and
`#c765c3` for the bars, in the dark theme). "Ahead" is green and "behind"
red, always with the word. **The bars are `<progress>` elements**, so no
width is ever written as a style. A month is one full-width button
(`.rowbtn`). On phones a floating pill (This year, Last year, More); from
900px the same in the header. No animation beyond colour transitions, all
inside `prefers-reduced-motion: no-preference`. **No style attribute
anywhere.**

**The lab card's colours** are that magenta and a brick red, `#600c5e` and
`#cc4c32`: 11.5 (11.49) from Envelope and 11.5 (11.51) from Preflight, and
20+ from every card whose own test demands 20. White text holds 12.27:1
and 4.52:1. The brick red was the last colour at 11.5 or more, so this
test pins 11.4. The rule needs Erik's decision: see `challenge/CLAUDE.md`
"Lab card colours". The emoji is the direct hit (the target).

## Local run and tests

```
npm run dev     # memory store, at http://localhost:8218/pace/
npm test        # the rules first, then end to end over HTTP under a /pace mount
```

`PACE_MEMORY=1` **throws on Cloud Run**. There is no fake-AI switch
because there is no AI. `test/run.js` (28 tests): text; ids and the link;
amounts; sharing a total out; the door; the turn of the year; where the
year stands; no shape; the review; the spreadsheet; what the page is sent
and expiry; putting a held year on a link; no clock and no dice; the
example; contrast and the lab card; the page's promises; the copy and the
switches; and over HTTP: signed out, cross-site writes, putting a year on
a link, two phones on one year, many taps at once, the same 404, expiry,
the limiters, hostile input, the account, and what the store holds.

**The example keeps a "today" of its own** (`PaceDemo.today`: the 10th of
September of its year), and its year is the newest one that is already
eight months old, so it reads the same on any day and never shows a month
"not in yet".

The shared files (`lib/identity.js`, `identity-store.js`, `byok.js`,
`stripe.js`, `webauthn.js`; `public/verify-banner.js`) are synced copies -
edit them in `eriks-projects/shared/`. The server, the store and the link
half of the page follow Kitty.

## Routes

Public: `GET /api/health`, `/healthz`, the page. A year on a link (the
`X-Pace-Link` header): `POST /api/lists`, `GET /api/l/:id` (`?since=t`),
`POST /api/l/:id/act`, `DELETE /api/l/:id`. The shared account at
`/api/auth`.

## Not built, on purpose

- **Weeks or days.** A month is the unit an owner already has a number
  for. A weekly pace inside the month would need the till.
- **More than one line** (two shops, or sales and covers side by side),
  and more than one earlier year for the shape. An average of three
  years would be a steadier shape; the document would hold them easily.
- **A read-only link** for a bookkeeper or a bank. Chilled's two keys
  (`canOpen`) are the pattern.
- **Reading the numbers from a till, a bank feed or accounts software.**
  Every one of those is a new credential or API: Erik's call.
- **Costs, margin or profit.** It would stop being one number a month.
- **A reminder when a month closes.** Nothing is scheduled; web push
  exists in the lab (Overhead) and would be Erik's call here.
- Cents. Whole units on purpose.
- Working with no signal from a cold start (no service worker).
- Any model call.

## Security

A script CSP on every page; no inline `<script>`, `on*=` or `style=`;
clicks by one `data-act` listener, forms by one `submit` listener. Every
non-GET `/api/*` outside the shared account refuses another site's request
(403) and a body that is not JSON (415). The name and what is counted are
untrusted: cleaned in the core, escaped on render, and made safe again for
a spreadsheet. The spreadsheet is made in the browser and handed to it as
a download; nothing is uploaded. Months and fields are checked against
their fixed lists before they are ever used as keys (`__proto__` as a
month does nothing - tested). An amount is checked as a whole number in
range at the door, on the server, inside the transaction.
`Referrer-Policy: no-referrer` and `noindex` on the list APIs. Only the
app's own errors reach the page in their words. A year put on a link
takes nothing from the page but its name, what is counted, sign, year,
goal and months (a posted `share`, `v`, `id` or `createdAt` is ignored -
tested).

## Commit and PR conventions

Never put a Claude session link in anything pushed to GitHub. See the repo
root CLAUDE.md.
