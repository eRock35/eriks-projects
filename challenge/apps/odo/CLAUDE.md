# For Claude: Odo

The mileage log you'll actually keep. Log each business trip in a few taps
- the day, where from, where to, what for, how far - make the weekly ones
one tap, and hand the accountant the year added up with a spreadsheet of
every trip behind it.

Built 2026-12-15 as drop #92, the day's daily drop. A **business** app by
kind (Packed, the day before, was an everyday one), so the next regular
drop is an everyday one. No holiday that day; nothing was spiking or
rising in Friction; the ideas inbox was not read (the session had no
Lab-data token). Mid-December on purpose: it is when the self-employed
remember that the year's mileage log is a shoebox of fuel receipts.

## Why it exists

Anyone who drives for their own business can claim the miles, and almost
nobody keeps the log. It gets rebuilt in January from a calendar, fuel
receipts and guesswork, which is slow, usually short of the truth, and
not what a log is supposed to be. The apps that fix it track the phone
all day and charge a subscription. Most small businesses make the same
six trips over and over: that is a list of buttons, not a tracker.

It is **not a repeat** of Glovebox (what a car needs and when - a
maintenance plan from the odometer), Tally or Stray (takings and
payments), Payee (who needs a 1099), Duly (bills on time) or Trek (a
crew's walks and rides along a map). Nothing else in the lab or the
portfolio logs business trips or adds up a year of them.

## What it does

- **Log** (the first tab): the year's total so far in big type, "Log a
  trip", the usual trips as buttons ("Wholesaler · 62.4" - one tap logs
  it for today), then every trip of the year a month at a time, newest
  first, each month with its total. A trip opens to be changed or taken
  out.
- **Logging a trip**: the day (today by default), from (the last trip's
  "from" by default), to, what for (six business purposes), how far one
  way - or the odometer at the start and at the end - "there and back"
  (counts double), a note, and "Save as a usual trip".
- **The nudge**: after seven days with nothing logged the first screen
  says "Nothing logged for 9 days. Anything to add?" - the whole point is
  to log while you still remember.
- **Year**: the total, the trips, and - if a rate was typed - what it is
  worth; every month as a bar with its distance and trip count; the total
  by purpose; "Download the spreadsheet" (a CSV made on the phone) and
  "Copy the summary". A switch for earlier years once there are any.
- **More**: keep the log on a link; manage the usual trips; the log's
  name, miles or kilometres, the rate; the example; start again; what is
  kept.
- **See one** (`#try`, or the button): a made-up florist's van, most of a
  year in. The same code and rules, in memory only.

**Where it lives:** `challenge/apps/odo`, served at
`challenge.strongtechnicalconsulting.com/odo/`, data in `odo_*`
collections of the lab's `challenge` database. See `challenge/CLAUDE.md`.
Every browser URL is relative to `BASE`; keep it that way.

## No model

**No model is called anywhere in Odo**, and the page claims none (tested:
the server has no client, `package.json` has no SDK). The shared account
is mounted at `/api/auth` only so the lab's one sign-in and its
confirm-your-email banner behave here as everywhere; nothing in the app
asks for it, and being signed in opens nothing (tested).

## What it must never claim

- **It is a record, not tax advice**, and the page says so on the first
  screen and under the year. Never "IRS-approved", "compliant",
  "audit-proof" or "guaranteed" (the test refuses those words).
- **No rate is built in.** The rate a mile changes every year and differs
  by country and by who is paying; a number in the code would be wrong by
  January. The user types it; the rules hold none (tested). If Erik asks
  for a default, it needs a source and a date beside it, like Fluent's
  facts.
- **It never asks where the phone is.** No location API, no map, no
  distance lookup: places are words the user types, distances are numbers
  they type. That is the privacy and the simplicity, and it is tested.
- **Changing miles to kilometres relabels; it does not convert.** Said on
  the page. Converting a year of typed numbers would invent precision.

## The rules: `public/odo-core.js`

One UMD rules file, run three times (the page, the server, the tests). **No
clock and no dice**: `now`, today and every id are handed in (tested by
reading the source).

- **Every distance is a whole number of tenths** (12.4 miles is `124`)
  and the rate is a whole number of tenths of a cent (72.5 cents is
  `725`), so no sum meets a floating-point fraction: ten thousand trips of
  0.1 are exactly 1,000 (tested). What is typed is parsed by pattern
  (`parseDistance`, `parseRate`, `fromOdometer`: one decimal place, a
  comma or a point), never `parseFloat`. The door takes only a real
  number: `'12'` or `[12]` is refused (found by the hostile-input test).
  Money is whole cents, halves up (`centsFor`).
- **Text.** A place (40), a note (60), the log's name (60). Each passes
  `refuse`: an email address, a link, seven digits in a row, `<` or `>` -
  refused with a reason, never quietly changed.
- **A trip** is `{d, from, to, why, note, tenths, rt, at}`: a real day
  from about two years back to **tomorrow** (the server's day; a device
  may be a time zone ahead), both places, one of six purposes - all
  business ones; there is no "personal" - the one-way distance, and `rt`
  (there and back, which counts double: `total`). An id is `t` and eight
  hex digits. Fifteen hundred to a log. A trip already stored is trusted
  to keep its day however old it gets.
- **A usual trip** is `{from, to, why, tenths, rt, at}`, id `r` and eight
  hex digits, thirty to a log. Changing or removing one never touches a
  trip already logged.
- **One door** (`act`): `add` (the page chooses the id, so the same tap
  twice logs once), `edit`, `del`, `route` (add or change), `unroute`,
  `details`. A change is `{set, del}` of dotted keys; the same thing twice
  writes nothing and the version does not move.
- **Nothing derived is stored**: totals, months, purposes, what it is
  worth, the days since the last trip - all from `plan(view, today,
  year)` on every read. The months and the purposes each add up to the
  year (tested).
- **The spreadsheet** (`csv`): the year's trips oldest first and a total
  row, CRLF line ends, cells quoted when they hold a comma, a quote or a
  line break - and **a cell that starts with `=`, `+`, `-` or an at-sign
  gets a leading apostrophe**, so a place called `=HYPERLINK(...)` cannot
  run in the accountant's spreadsheet (tested). Numbers carry no thousands
  comma.

## The data

**Until it is put on a link, a log is only on the phone** (`localStorage`,
`odo-list-v1`): the page applies the same `act` itself. Nothing is sent,
and the page says a log that lives on one phone goes when the phone does.

**On a link**: `POST /api/lists` sends what the phone holds (cleaned by
`cleanList`; nothing else posted is read) and answers, once, with an id
and a key. From then on:

- `lists/<id>` - ONE versioned document: `{title, unit, rate, v, share,
  routes: {<rid>: usual trip}, trips: {<tid>: trip}, createdAt,
  updatedAt}`. Fifteen hundred trips is about a quarter of a megabyte,
  well inside a document.
- **The link is `#l=<id>.<key>`.** The key (128 random bits) is stored as
  it is. The page reads it from the fragment, takes it out of the address
  bar at once, keeps it (`odo-share-v1`) and sends it only in the
  **`X-Odo-Link` header** - never in a URL, so it is in no log.
- **Whoever holds the link can read and change the log, and switch the
  link off.** The page says so in those words: "Anyone with it can read
  the log - and change it". There is no read-only link; see "Not built".
- **Every change is decided on the current document inside a
  transaction** (`transactKeys`), so twenty devices logging at once all
  land and the same trip sent twenty times is in once (tested).
- **The same 404, word for word**, for an unknown id, a malformed one, a
  wrong or missing key and a deleted log.
- **Expiry on read: 400 days** after the last change - a year's log has
  to outlive the year and the filing after it. No timer. Switching the
  link off deletes the document at once; each device keeps its own copy.
- The page re-reads a log on a link (`?since=<version>`, answered `{same:
  true}` when nothing moved) every 20 seconds while it is showing: this is
  one person's log on two devices, not a live board.
- **`clock`** (exported from `server.js`) is the server's one "now".

### Privacy, said plainly

Place names as the user typed them, purposes, notes and distances. No
email address, phone number or account id, **no location of any kind**,
and nothing about which device opened a log.

### Limits (per instance, in memory: they slow a script, not a determined one)

10 new logs on a link per address an hour; 30 distinct wrong ids or keys
per address in 15 minutes (the same dead link asked for again is not
counted twice); 600 writes per address and 400 per log in 10 minutes;
bodies 512 KB (a full log fits in one request - tested); 1,500 trips and
30 usual trips a log.

## The look

The lab's house style (`public/app.css` opens with the rules): white page,
hairlines, system fonts, one accent - a road-at-dusk indigo, `#402c5c`,
for the brand dot, links, the bars and the primary button (`#cbbcf2` in
the dark theme). On phones a floating pill (Log, Year, More); from 900px
the same in the header. No animation beyond colour transitions, all
inside `prefers-reduced-motion: no-preference`. **No style attribute
anywhere**: every bar is an SVG whose width is an attribute.

**The lab card's colours** are that indigo and a tarmac aubergine,
`#402c5c` and `#140018`. **This is the first card that could not meet the
rule's 14**: no colour that holds white text is 14 in CIE Lab from every
card any more, so these are the two farthest there were - 14.0 (13.96)
from Yoink and 13.7 from Triage - and still 20+ from every card whose own
test demands 20. White text holds 12.12:1 and 20.14:1. The app's test
pins 13.5. The rule needs Erik's decision before many more drops: see
`challenge/CLAUDE.md` "Lab card colours". The emoji is the motorway.

## Local run and tests

```
npm run dev     # memory store, at http://localhost:8201/odo/
npm test        # the rules first, then end to end over HTTP under an /odo mount
```

`ODO_MEMORY=1` **throws on Cloud Run**. There is no fake-AI switch because
there is no AI. `test/run.js` (27 tests): text; days; distance and money;
ids and the link; a trip; logging; usual trips and details; where things
stand; the summary and the spreadsheet; what the page is sent and expiry;
putting a held log on a link; no clock, no dice and no fractions; the
example; contrast and the lab card; the page's promises; the copy and the
switches; and over HTTP: signed out, cross-site writes, putting a log on a
link (a full one included), two devices on one log, many taps at once,
the same 404, expiry, the limiters, hostile input, the account, and what
the store holds.

The shared files (`lib/identity.js`, `identity-store.js`, `byok.js`,
`stripe.js`, `webauthn.js`; `public/verify-banner.js`) are synced copies -
edit them in `eriks-projects/shared/`. The server, the store, the
link half of the page and the HTTP tests follow Included and its sibling
from the day before.

## Routes

Public: `GET /api/health`, `/healthz`, the page. A log on a link (the
`X-Odo-Link` header): `POST /api/lists`, `GET /api/l/:id` (`?since=t`),
`POST /api/l/:id/act`, `DELETE /api/l/:id`. The shared account at
`/api/auth`.

## Not built, on purpose

- Tracking the phone, a map, or working a distance out from two
  addresses: a location permission, a maps API and its bill. You type the
  number, or the odometer.
- A built-in rate, or any country's rules (above).
- Personal trips, or the split of a vehicle's year between business and
  private use. A log of business trips is what is asked for; the split
  needs the year's whole odometer and is the accountant's sum.
- A read-only link for the accountant. The spreadsheet is the hand-over;
  a second kind of key would be a small change to `canOpen` and the door.
- More than one vehicle in a log: start a second log in another browser,
  or name the vehicle in the note. A `vehicle` field would be the change.
- Fuel, tolls, parking and other costs.
- Reminders: nothing is pushed. The nudge shows when the page is opened.
- Working with no signal from a cold start (no service worker). Once the
  page is open a log that is not on a link needs no network at all.
- Any model call. "Read my calendar and draft the trips" would be the
  natural one, behind the lab's usual gates.

## Security

A script CSP on every page; no inline `<script>`, `on*=` or `style=`;
clicks by one `data-act` listener, forms by one `submit` listener. Every
non-GET `/api/*` outside the shared account refuses another site's request
(403) and a body that is not JSON (415). Every place and note is
untrusted: cleaned in the core, escaped on render, and made safe again
for a spreadsheet. `Referrer-Policy: no-referrer` and `noindex` on the log
APIs. Only the app's own errors reach the page in their words. Ids are
checked against their shape before they are ever used as a key, and a log
put on a link takes nothing from the page but its name, unit, rate, usual
trips and trips (a posted `share`, `v`, `id` or `createdAt` is ignored -
tested).

## Commit and PR conventions

Never put a Claude session link in anything pushed to GitHub. See the repo
root CLAUDE.md.
