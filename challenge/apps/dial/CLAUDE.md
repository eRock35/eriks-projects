# For Claude: Dial

A household's meter readings. Type the number on the electricity, gas or
water meter whenever you pass it; Dial works out what was used since the
last reading, the rate a day, about what it cost, and whether that is
more or less a day than the time before - and turns away a number that
cannot be right.

Built 2026-12-29 as drop #107, the day's daily drop. An **everyday** app by
kind (Kitty, the day before, was a business one), so the next regular
drop is a business one. No holiday that day; nothing was spiking in
Friction; the ideas inbox was not read (the session had no Lab-data
token). The end of December on purpose: the heating is on, and the
year-end reading is the one people mean to take.

## Why it exists

Most households get bills built on an estimate, and find out it was wrong
months later, as a demand or a credit. The cure is a real reading now and
then - which people write on an envelope, lose, and mistype when they do
send one. Nobody knows what "normal" is for their home, so nobody can
tell a leak, a broken thermostat or a new housemate's heater from a cold
month. Smart meters fix this where they exist and work; many homes do not
have one, and water almost never does.

It is **not a repeat** of Duly (bills paid on time), Snug (the jobs that
keep a home working), Drip (subscriptions), Chilled (a kitchen's
temperature log - the same "read it, log it" shape, a different record),
Odo (a mileage log) or Glovebox (a car). Nothing else in the lab or the
portfolio keeps utility readings.

## What it does

- **Meters** (the first tab): a card for each meter - "Used in the 30
  days to 28 Dec 2026: **312 kWh** · 10.4 a day · about $89.67 · the
  meter said 41,432", then "15% more a day than the time before.",
  "Since 30 Aug 2026: 1,132 kWh, about $325.34.", and, when it applies,
  "No reading for 41 days. Worth a look next time you pass it." Each has
  "Add a reading" and "Change".
- **A reading**: the number and the day (today unless changed). A number
  under the last reading is refused in words: "A meter only goes up -
  check the digits."
- **A meter**: a name, what it counts in (kWh, m³, ft³, gal, L, units)
  and, optionally, the price of one.
- **Readings**: every reading by day, newest first, each with what was
  used since the one before; Remove; "Download the spreadsheet".
- **More**: share with your household (one link), the home's name and
  money sign, the example, start again, what is kept.
- **See one** (`#try`, or the button): a made-up flat - electricity up
  15% a day, gas up 34%, and a water meter nobody has read for 41 days.

**Where it lives:** `challenge/apps/dial`, served at
`challenge.strongtechnicalconsulting.com/dial/`, data in `dial_*`
collections of the lab's `challenge` database. See `challenge/CLAUDE.md`.
Every browser URL is relative to `BASE`; keep it that way.

## No model

**No model is called anywhere in Dial**, and the page claims none
(tested: the server has no client, `package.json` has no SDK). The shared
account is mounted at `/api/auth` only so the lab's one sign-in and its
confirm-your-email banner behave here as everywhere; nothing in the app
asks for it, and being signed in opens nothing (tested).

## What it must never claim

- **The cost is a guide, not the bill.** It is the units used times the
  one price typed. A real bill has standing charges, taxes, tiers and
  time-of-day prices; gas billed in kWh is converted from the volume on
  the meter by a factor Dial does not have. So every cost on the page is
  "about" (tested: each one is preceded by the word), the page says "the
  bill as the bill", and there is no monthly total across meters.
- **It does not read the meter or tell the supplier.** No smart-meter
  link, no supplier, no account number (there is no box for one, and
  seven digits in a row typed as a name are refused). The page says
  "giving them a reading is still for you to do".
- **It predicts nothing and promises no saving.** The test refuses
  "predict", "forecast", "save you" and "carbon". "15% more a day than
  the time before" is arithmetic on two stretches; it does not say why,
  and it does not adjust for weather.
- **It reminds nobody.** "No reading for 41 days" is said when someone
  looks.

## The rules: `public/dial-core.js`

One UMD rules file, run three times (the page, the server, the tests). **No
clock and no dice**: `now`, today and every id are handed in (tested by
reading the source).

- **What a meter says is whole thousandths** (12345.6 is `12345600`), 0
  to 99,999,999.999, so nothing meets a floating-point fraction. What is
  typed is read by its shape (`parseVal`: digits, leading zeros,
  thousands commas, a decimal point or a decimal comma, up to three
  places), never `parseFloat` (tested by reading the page). The door
  takes only a whole number.
- **A price is whole ten-thousandths** of the money for one unit (0.2874
  is `2874`), 0 to 100; 0 means "no price" and then no cost is shown.
  `costOf` is units times price, rounded to the cent.
- **Dates.** A day is `"2027-03-31"`, checked against the calendar and
  counted by arithmetic (`dayNo`, and `dayOf` back), so the rules never
  build a `Date`. **Today is the page's** own calendar day in
  `plan(view, today)`. The door is told the server's day and **refuses a
  reading dated more than one day after it** - one day of grace because
  a phone ahead of UTC is already in tomorrow.
- **Text.** The home's name (60) and a meter's name (30). Each passes
  `refuse`: an email address, a link, seven digits in a row, `<` or `>`.
- **A meter** is `{name, unit, price, at}`, id `m` and eight hex digits,
  8 to a home; no two share a name (folded by case). **A reading** is
  `{m, val, day, at}`, id `r` and eight hex digits, 1,200 to a home,
  held beside the meters.
- **A meter only goes up** (`fits`): a reading may not be under the
  nearest reading before its day, nor over the nearest after it; equal
  is fine (nothing was used). The refusal names the neighbour and its
  number. This is the app's one piece of cleverness and its main use:
  the classic mistake is a swapped or dropped digit. A meter that was
  replaced or has gone round the clock is a new meter - the message says
  so.
- **One reading a meter a day.** A second reading for the same meter and
  day replaces the first (its id is deleted in the same change), and
  must still fit between its neighbours; the same number again writes
  nothing.
- **One door** (`act`): `meter` (add or change; a change keeps its
  place), `unmeter` (its readings go with it), `read`, `unread`,
  `details` (name and sign). A change is `{set, del}` of dotted keys;
  the same thing twice writes nothing and the version does not move.
- **Nothing derived is stored**: per reading, what was used since the one
  before, the days, the rate a day (whole thousandths) and the cost; per
  meter, `change` (the last stretch's rate against the one before it, as
  a whole percent - `null` with fewer than three readings or a flat
  stretch before), `span` (first reading to last), `since` (days since
  the last reading) and `late` (more than 35) - all from `plan` on every
  read.
- **The spreadsheet** (`csv`, `cell`): oldest first, plain numbers (no
  thousands commas), and a name that starts with `=`, `+`, `-` or an
  at-sign gets a leading apostrophe (tested).

## The data

**Until it is put on a link, a list is only on the phone**
(`localStorage`, `dial-list-v1`): the page applies the same `act`
itself. Nothing is sent.

**On a link**: `POST /api/lists` sends what the phone holds (cleaned by
`cleanList`: a reading must belong to a meter that is there, one a meter
a day, and each meter's readings must still only go up; nothing else
posted is read) and answers, once, with an id and a key. From then on:

- `lists/<id>` - ONE versioned document: `{title, cur, v, share, meters:
  {<mid>: meter}, reads: {<rid>: reading}, createdAt, updatedAt}`.
- **The link is `#l=<id>.<key>`.** The key (128 random bits) is stored as
  it is. The page reads it from the fragment, takes it out of the address
  bar at once, keeps it (`dial-share-v1`) and sends it only in the
  **`X-Dial-Link` header** - never in a URL, so it is in no log.
- **Whoever holds the link can read and change the list, and switch the
  link off.** It is for the people who live there.
- **Every change is decided on the current document inside a
  transaction** (`transactKeys`), so two people reading the same meter on
  the same day leave one reading, and a low number is refused whoever
  sends it (tested).
- **The same 404, word for word**, for an unknown id, a malformed one, a
  wrong or missing key and a deleted list.
- **Expiry on read: 800 days** after the last change - readings are
  worth most a year later, against the same month. No timer. Switching
  the link off deletes the document at once; each phone keeps its copy.
- The page re-reads a list on a link (`?since=<version>`) every 20
  seconds while it is showing, not while a sheet is open or on More; once
  a minute it redraws anyway. An answer that arrives after the page has
  moved on is dropped (`if (state.share !== sh) return`), as in
  Returnable.
- **`clock`** (exported from `server.js`) is the server's one "now", and
  its day is the `today` the door is given.

### Privacy, said plainly

A home's name (whatever was typed - "The flat", not an address) and
sign; per meter a name, a unit and a price; per reading a number and a
day. No supplier, account number, address, email address or phone
number, and nothing about who opened a list. Readings do say when a home
used little - a list on a link is for the household, and the page says
so.

### Limits (per instance, in memory: they slow a script, not a determined one)

10 new lists on a link per address an hour; 30 distinct wrong ids or keys
per address in 15 minutes (the same dead link asked for again is not
counted twice); 600 writes per address and 400 per list in 10 minutes;
bodies 256 KB (a full list fits in one request - tested); 8 meters;
1,200 readings (a hundred years of monthly ones).

## The look

The lab's house style (`public/app.css` opens with the rules): white page,
hairlines, system fonts, one accent - a deep meter navy, `#001a76`, for
the brand dot, links and the primary button (`#c3ccf5` in the dark
theme). The one number that matters on a card - what was used - is the
big one; "No reading for 41 days" is amber and is a sentence, never
colour alone. On phones a floating pill (Meters, Readings, More); from
900px the same in the header. No animation beyond colour transitions,
all inside `prefers-reduced-motion: no-preference`. **No style attribute
anywhere**, and no chart: a bar a month would be the natural next thing
and needs an inline SVG drawn with classes, not styles.

**The lab card's colours** are that navy and a raspberry, `#001a76` and
`#cc427a`: 11.6 (11.61) from Shred and 11.6 (11.64) from Takeback, and
20+ from every card whose own test demands 20. White text holds 14.90:1
and 4.54:1. This test pins 11.6. The rule needs Erik's decision: see
`challenge/CLAUDE.md` "Lab card colours". The emoji is the electric plug.

## Local run and tests

```
npm run dev     # memory store, at http://localhost:8215/dial/
npm test        # the rules first, then end to end over HTTP under a /dial mount
```

`DIAL_MEMORY=1` **throws on Cloud Run**. There is no fake-AI switch
because there is no AI. `test/run.js` (28 tests): text; ids and the link;
numbers; dates; a meter; a reading; one a day; the details; where each
meter stands; the spreadsheet; what the page is sent and expiry; putting
a held list on a link; no clock and no dice; the example; contrast and
the lab card; the page's promises; the copy and the switches; and over
HTTP: signed out, cross-site writes, putting a list on a link, two phones
on one list, many taps at once, the same 404, expiry, the limiters,
hostile input, the account, and what the store holds.

The shared files (`lib/identity.js`, `identity-store.js`, `byok.js`,
`stripe.js`, `webauthn.js`; `public/verify-banner.js`) are synced copies -
edit them in `eriks-projects/shared/`. The server, the store and the link
half of the page follow Kitty; the dates follow Unspent; the spreadsheet
follows Chilled.

## Routes

Public: `GET /api/health`, `/healthz`, the page. A list on a link (the
`X-Dial-Link` header): `POST /api/lists`, `GET /api/l/:id`
(`?since=t`), `POST /api/l/:id/act`, `DELETE /api/l/:id`. The shared
account at `/api/auth`.

## Not built, on purpose

- **The real bill**: standing charges, taxes, tiers, day and night
  rates, the gas volume-to-energy conversion. Each needs a tariff per
  supplier and country; a per-day standing charge on a meter would be the
  first step and the easiest to get right.
- **A chart** (above), and comparing with the same month last year - the
  data is kept long enough for it.
- **Reminders** to read the meter. Nothing is scheduled in the lab;
  Overhead's push and tick are the pattern.
- Reading the number from a photo of the meter: the one natural model
  call, behind the lab's usual gates and its AI guard.
- Smart-meter or supplier connections; sending a reading to a supplier.
- Splitting the cost between housemates. Dibs splits a bill by what each
  had; a share per person here would be a small addition.
- A meter that goes round the clock or is replaced, joined up as one
  history. Today it is a new meter.
- Weather, so "more than last time" could say "but it was colder": needs
  a place and a feed.
- Working with no signal from a cold start (no service worker). Once the
  page is open a list that is not on a link needs no network at all -
  which matters in a cellar or a meter cupboard.
- Any model call.

## Security

A script CSP on every page; no inline `<script>`, `on*=` or `style=`;
clicks by one `data-act` listener, forms by one `submit` listener. Every
non-GET `/api/*` outside the shared account refuses another site's request
(403) and a body that is not JSON (415). Every name is untrusted: cleaned
in the core, escaped on render, and made safe again for a spreadsheet.
The spreadsheet is made in the browser and handed to it as a download;
nothing is uploaded. Ids and units are checked against their shapes and
lists before they are ever used (`__proto__` as an id, a unit or a
reading's meter does nothing - tested). Numbers are checked as whole and
in range at the door, on the server, inside the transaction.
`Referrer-Policy: no-referrer` and `noindex` on the list APIs. Only the
app's own errors reach the page in their words. A list put on a link
takes nothing from the page but its name, sign, meters and readings (a
posted `share`, `v`, `id`, `createdAt`, `serial` or `supplier` is
ignored - tested).

## Commit and PR conventions

Never put a Claude session link in anything pushed to GitHub. See the repo
root CLAUDE.md.
