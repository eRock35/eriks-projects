# For Claude: Dayoff

The holiday chart for a small team. Everyone books their own time off
from one link; Dayoff counts the working days, shows how many each person
has left this year, and lists every stretch when more people are off than
the team can spare.

Built 2026-12-30 as drop #108, the day's daily drop. A **business** app by
kind (Dial, the day before, was an everyday one), so the next regular
drop is an everyday one. No holiday that day; nothing was spiking in
Friction; the ideas inbox was not read (the session had no Lab-data
token). Two days before January on purpose: the week a small team asks
who has already booked August.

## Why it exists

A team of four to twenty has no HR system. Time off lives in a
spreadsheet one person keeps, a wall planner nobody can see from home, or
a chat thread. Nobody knows how many days they have left without asking;
the owner finds out in July that three of five people are away the same
week; and someone is told in November they have six days to use by the
end of the year. The products that fix it are priced a seat a month and
come with approvals, policies and accruals a team that size does not
want.

It is **not a repeat** of Rota (who works which shift next week), First
Day and Last Day (joiners and leavers), Bunked (who sleeps where), Seated
or Arrivals. Nothing else in the lab or the portfolio keeps time off.

## What it does

- **Chart** (the first tab): a card - "5 people · 10 bookings in 2027",
  "Off today: Ana (back after 5 Jan)" or "Nobody is off today.", then in
  amber each stretch with too many off ("9-13 Aug: 3 off (Ana, Ben,
  Cy).") and "1 person is over their allowance for 2027." Then **Book
  time off**, a year bar (2026 · **2027** · 2028) and the year's bookings
  by month, each with its working days and "Change".
- **Booking**: who (the phone remembers the last person it booked for,
  `dayoff-me-v1`), a first day, a last day (empty for one day), a note
  the team will see. A second booking on a day someone is already off is
  refused in words: "Ana is already off 2-13 Aug 2027. Change that one
  instead."
- **Team**: each person - "15 days booked in 2027 · 5 gone, 10 to come",
  and "5 left of 20" or "5 days over" - with "Change"; "Add a person";
  "Download 2027".
- **More**: share with the team (one link), the team's name, days off a
  year each and how many can be off at once, the example, start again,
  what is kept.
- **See one** (`#try`, or the button): a made-up studio of five - a week
  in August with three off when two may be, one person with their own
  allowance and one five days over.

**Where it lives:** `challenge/apps/dayoff`, served at
`challenge.strongtechnicalconsulting.com/dayoff/`, data in `dayoff_*`
collections of the lab's `challenge` database. See `challenge/CLAUDE.md`.
Every browser URL is relative to `BASE`; keep it that way.

## No model

**No model is called anywhere in Dayoff**, and the page claims none
(tested: the server has no client, `package.json` has no SDK). The shared
account is mounted at `/api/auth` only so the lab's one sign-in and its
confirm-your-email banner behave here as everywhere; nothing in the app
asks for it, and being signed in opens nothing (tested).

## What it must never claim

- **It is a shared chart, not an approval system.** Anyone with the link
  can book, change or cancel anyone's time off, and nobody is asked to
  say yes. The page says so on the first screen and beside the link; the
  test refuses "approved", "pending approval" and "request leave".
  Going over the allowance or the at-once number is allowed and shown,
  never blocked: the team decides, not the app.
- **It is the team's tally, not anyone's entitlement.** It knows no
  public holidays, part-time patterns, half days, carry-over, accrual or
  what a contract or the law says. The test refuses "statutory", "legal
  minimum", "entitled to" and "compliant". If Erik wants any of those,
  each is a rule per country: say so first.
- **It never asks why.** There is no reason field and no type of leave
  (tested by listing every input the page draws; the test also refuses
  the words for kinds of health and family leave on the page). The note
  is free text the whole team sees, and the page says to keep the reason
  out of it unless the person is happy for that. Time off for illness is
  health information about a named person: do not add a "type" without
  Erik deciding to hold it.
- **It reminds nobody** and tells nobody when something is booked.

## The rules: `public/dayoff-core.js`

One UMD rules file, run three times (the page, the server, the tests). **No
clock and no dice**: `now`, today and every id are handed in (tested by
reading the source).

- **Days.** A day is `"2027-03-31"`, checked against the calendar and
  counted by arithmetic (`dayNo`, `dayOf` - Dial's code). `dowOf` is the
  day of the week from the count alone, and **`workdays(a, b)`** the
  number of days **Monday to Friday** between two counts, inclusive
  (tested against the calendar for a thousand stretches). `sayRange` says
  a stretch the short way: "3 Mar", "3-7 Mar", "26 Feb - 4 Mar", with the
  year only when it is not the one on screen.
- **Text.** The team's name (60), a first name (24), a note (40). Each
  passes `refuse`: an email address, a link, seven digits in a row, `<`
  or `>` - refused with a reason.
- **Settings.** `allow`: working days off a year each, 0 to 60, **0
  meaning "not counting"** (then nobody has days "left" and nobody is
  over). `max`: how many may be off on one day, 0 meaning no limit.
- **A person** is `{name, allow, at}`, id `p` and eight hex digits, 30 to
  a chart; `allow` is `null` (the team's) or their own number, and their
  own 0 is their own "not counting". No two share a name (folded by
  case; the refusal suggests an initial).
- **Time off** is `{p, from, to, note, at}`, id `o` and eight hex digits,
  600 to a chart: whole days, `to` on or after `from`, 60 days at most,
  and not all weekend. **Nobody is off twice on one day**: a booking that
  overlaps the same person's is refused, naming the one it meets -
  decided inside the server's transaction, so twenty phones booking one
  person the same week leave exactly one (tested).
- **One door** (`act`): `person`, `unperson` (their time off goes too),
  `off` (book or change; a change keeps its place and may change hands),
  `unoff`, `details`. A change is `{set, del}` of dotted keys; the same
  thing twice writes nothing and the version does not move.
- **A year is a calendar year**, 1 January to 31 December, and
  `plan(view, today, year)` reads the chart for one. A stretch that
  crosses New Year counts its working days in each year separately
  (`inYear`). Per person: `used` (in that year), `taken` (of those, the
  ones up to and including today), `booked` (still to come), `left` and
  `over` against their allowance. Nothing derived is stored.
- **Clashes**: with `max` set, every run of working days in the year on
  which more than `max` people are off, with their names - found by
  cutting the year at every booking's edges, joined across a weekend when
  the same people carry on, split when the people change, and never a
  weekend on its own (tested).
- **The spreadsheet** (`csv`, `cell`): the year's bookings with their
  working days in that year, then a second block with each person's
  allowance, booked and left. A name or note that starts with `=`, `+`,
  `-` or an at-sign gets a leading apostrophe (tested).

## The data

**Until it is put on a link, a chart is only on the phone**
(`localStorage`, `dayoff-list-v1`): the page applies the same `act`
itself. Nothing is sent.

**On a link**: `POST /api/lists` sends what the phone holds (cleaned by
`cleanList`: time off must belong to someone who is there, no two people
share a name, nobody is off twice on a day; nothing else posted is read)
and answers, once, with an id and a key. From then on:

- `lists/<id>` - ONE versioned document: `{title, allow, max, v, share,
  people: {<pid>: person}, offs: {<oid>: stretch}, createdAt,
  updatedAt}`.
- **The link is `#l=<id>.<key>`.** The key (128 random bits) is stored as
  it is. The page reads it from the fragment, takes it out of the address
  bar at once, keeps it (`dayoff-share-v1`) and sends it only in the
  **`X-Dayoff-Link` header** - never in a URL, so it is in no log.
- **Whoever holds the link can read and change everything, and switch
  the link off.** One key: there is no owner key and no read-only link
  (see "Not built").
- **Every change is decided on the current document inside a
  transaction** (`transactKeys`).
- **The same 404, word for word**, for an unknown id, a malformed one, a
  wrong or missing key and a deleted chart.
- **Expiry on read: 800 days** after the last change, so last year is
  still there when this one is planned. No timer. Switching the link off
  deletes the document at once; each phone keeps its copy.
- The page re-reads a chart on a link (`?since=<version>`) every 20
  seconds while it is showing, not while a sheet is open or on More; once
  a minute it redraws anyway, so midnight moves "off today" on. An answer
  that arrives after the page has moved on is dropped (`if (state.share
  !== sh) return`), as in Returnable.
- **`clock`** (exported from `server.js`) is the server's one "now".

### Privacy, said plainly

A team's name and two numbers; per person a first name and an allowance;
per stretch who, two days and a note. No surname, email address, phone
number, date of birth, reason or account id, and nothing about who opened
a chart. **When a named person is away is personal**: the link is for the
team, and the page says so.

### Limits (per instance, in memory: they slow a script, not a determined one)

10 new charts on a link per address an hour; 30 distinct wrong ids or
keys per address in 15 minutes (the same dead link asked for again is not
counted twice); 600 writes per address and 400 per chart in 10 minutes;
bodies 256 KB (a full chart fits in one request - tested); 30 people; 600
stretches.

## The look

The lab's house style (`public/app.css` opens with the rules): white page,
hairlines, system fonts, one accent - a sea blue. The lab card's
`#107eac` is the brand dot and the icon; links and the primary button are
its deeper shade `#0b5d80`, because the card's own colour holds only
4.19:1 on the page's grey surface (`#a8dcf2` in the dark theme). Too many
off and over-allowance are amber and are sentences, never colour alone.
On phones a floating pill (Chart, Team, More); from 900px the same in the
header. No animation beyond colour transitions, all inside
`prefers-reduced-motion: no-preference`. **No style attribute anywhere**,
so the chart is a list by month, not a grid of coloured bars: a real
calendar strip would need a class per column (`.c1`..`.c31`), which is
the natural next thing.

**The lab card's colours** are that sea blue and a periwinkle, `#107eac`
and `#5a64fa`: 11.6 (11.56) from Inside Joke and 11.6 (11.59) from
Chaser, and 20+ from every card whose own test demands 20. White text
holds 4.56:1 and 4.53:1. This test pins 11.5: three colours were left at
11.5 or more after these. The rule needs Erik's decision: see
`challenge/CLAUDE.md` "Lab card colours". The emoji is the beach with
umbrella.

## Local run and tests

```
npm run dev     # memory store, at http://localhost:8216/dayoff/
npm test        # the rules first, then end to end over HTTP under a /dayoff mount
```

`DAYOFF_MEMORY=1` **throws on Cloud Run**. There is no fake-AI switch
because there is no AI. `test/run.js` (27 tests): text; ids and the link;
days; a person; time off; the details; where the chart stands; too many
off at once; the spreadsheet; what the page is sent and expiry; putting a
held chart on a link; no clock and no dice; the example; contrast and the
lab card; the page's promises; the copy and the switches; and over HTTP:
signed out, cross-site writes, putting a chart on a link, two phones on
one chart, many taps at once, the same 404, expiry, the limiters, hostile
input, the account, and what the store holds.

The example (`public/demo.js`) is built for the year ahead (this year
until the end of September, next year after) from "the Monday on or after
a date", so it reads the same in any year (tested for four).

The shared files (`lib/identity.js`, `identity-store.js`, `byok.js`,
`stripe.js`, `webauthn.js`; `public/verify-banner.js`) are synced copies -
edit them in `eriks-projects/shared/`. The server, the store, the dates
and the link half of the page follow Dial.

## Routes

Public: `GET /api/health`, `/healthz`, the page. A chart on a link (the
`X-Dayoff-Link` header): `POST /api/lists`, `GET /api/l/:id`
(`?since=t`), `POST /api/l/:id/act`, `DELETE /api/l/:id`. The shared
account at `/api/auth`.

## Not built, on purpose

- **Approval**: a request the owner says yes or no to. It needs an owner
  key (Chilled's two keys, `canOpen`) and a state on each stretch; it is
  the first thing a bigger team would ask for, and the thing that makes
  this an HR system.
- **A link each**, so a person could change only their own time off. A
  key per person in the document would do it.
- **Public holidays**, part-time working patterns, half days, hours,
  carry-over, accrual, a leave year that does not start in January, and
  kinds of leave (above). Each is somebody's rule; "days we are shut"
  typed by the team would be the honest first step.
- A calendar grid (above), and a feed for a calendar app (an `.ics`
  address would put the link's key in a URL).
- Telling anyone: no email, no push.
- Working with no signal from a cold start (no service worker).
- Any model call.

## Security

A script CSP on every page; no inline `<script>`, `on*=` or `style=`;
clicks by one `data-act` listener, forms by one `submit` listener. Every
non-GET `/api/*` outside the shared account refuses another site's request
(403) and a body that is not JSON (415). Every name and note is
untrusted: cleaned in the core, escaped on render, and made safe again
for a spreadsheet. The spreadsheet is made in the browser and handed to
it as a download; nothing is uploaded. Ids are checked against their
shapes before they are ever used as a key (`__proto__` as a person, a
booking or a booking's person does nothing - tested). Numbers and days
are checked at the door, on the server, inside the transaction.
`Referrer-Policy: no-referrer` and `noindex` on the chart APIs. Only the
app's own errors reach the page in their words. A chart put on a link
takes nothing from the page but its name, settings, people and time off
(a posted `share`, `v`, `id`, `createdAt`, `reason` or `approved` is
ignored - tested).

## Commit and PR conventions

Never put a Claude session link in anything pushed to GitHub. See the repo
root CLAUDE.md.
