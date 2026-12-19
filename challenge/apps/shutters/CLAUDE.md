# For Claude: Shutters

A shop's holiday opening hours, said once. Set the usual week and the
days that are different, and get three things that always agree: a sign
to print for the door, the same hours as words to paste everywhere, and a
link for customers that answers "are you open?" - "Open until 2pm", or
"Closed - opens Monday at 9am" - with the next two weeks underneath.

Built 2026-12-19 as drop #96, the day's daily drop. A **business** app by
kind (Bunked, the day before, was an everyday one), so the next regular
drop is an everyday one. No holiday that day; nothing was spiking or
rising in Friction; the ideas inbox was not read (the session had no
Lab-data token). The Saturday before Christmas on purpose.

## Why it exists

In the last week of December every small shop is asked "are you open on
Christmas Eve?" by phone, by message, under a post and at the door, and
answers it from memory each time. The hours end up different on the
website, the map listing, the social profile and the handwritten note on
the door, and somebody drives across town to a closed shop. The owner
knows the hours perfectly well; what is missing is one place to say them
and three ways to hand them out.

It is **not a repeat** of Rota (who works which shift), Cutoff (the last
day to order in time), Rush (holiday preorders), Doorbuster (deals) or
Returnable (returns). Nothing else in the lab or the portfolio holds a
shop's opening hours.

## What it does

- **Hours** (the first tab): "Open until 5:30pm" / "Closing soon" /
  "Closed - opens tomorrow at 9am" in big type; the **special days** still
  to come, each with what that day usually is; the known holidays coming
  up as one-tap chips ("+ Christmas Eve"); "Add a special day"; a line to
  clear special days that have passed; then **the usual week**, a row a
  day. Tapping any row opens a sheet: "Closed all day", or opens and
  closes.
- **Sign**: the sign as it will print - the shop's name, "Holiday hours",
  the special days, "All other days" and the week with matching days
  joined ("Mon - Fri"). "Print the sign" (the print stylesheet hides
  everything else) and "Copy the words".
- **More**: put the hours on a link, which makes **two links** - the
  customers' (reads) and the staff's (changes); the shop's name and
  whether times read "9am" or "09:00"; the example; start again; what is
  kept.
- **The customers' page** (`#v=<id>.<key>`): the shop's name, open or
  closed now, the next fourteen days and the usual hours. Nothing to tap.
- **First visit**: a landing screen; "Set your hours" starts a shop with a
  nine-to-half-past-five week and Sunday closed, to be changed.
- **See one** (`#try`, or the button): a made-up bookshop with six
  special days over Christmas and New Year. In memory only.

**Where it lives:** `challenge/apps/shutters`, served at
`challenge.strongtechnicalconsulting.com/shutters/`, data in `shutters_*`
collections of the lab's `challenge` database. See `challenge/CLAUDE.md`.
Every browser URL is relative to `BASE`; keep it that way.

## No model

**No model is called anywhere in Shutters**, and the page claims none
(tested: the server has no client, `package.json` has no SDK). The shared
account is mounted at `/api/auth` only so the lab's one sign-in and its
confirm-your-email banner behave here as everywhere; nothing in the app
asks for it, and being signed in opens nothing (tested).

## What it must never claim

- **It updates nothing else.** Not a map listing, not a social profile,
  not a website. The first screen says so: "paste the words there
  yourself". Never "syncs with" anything (the test refuses those words).
- **"Open now" goes by the clock of the phone that is looking.** The shop
  has no time zone in its record. That is right for customers near the
  shop, which is who asks, and it is said on the customers' page and under
  "What this keeps". A shop time zone is under "Not built".
- **No calendar of holidays.** The one-tap chips are five fixed dates
  (`KNOWN`: December 24, 25, 26 and 31, January 1) - the next of each
  within six weeks. No moving feasts, no country's public holidays, no
  law about trading hours (tested by reading the source). "Boxing Day" is
  only a label the owner can change or ignore.

## The rules: `public/shutters-core.js`

One UMD rules file, run three times (the page, the server, the tests). **No
clock and no dice**: `now`, today and the minute of the day are handed in
(tested by reading the source).

- **Text.** The shop's name (60) and a few words beside a special day
  (30). Each passes `refuse`: an email address, a link, seven digits in a
  row, `<` or `>` - refused with a reason, never quietly changed.
- **Hours** are `{o, c}` - `'HH:MM'` on a 24-hour clock, closing strictly
  after opening **on the same day** - or `{x: true}`, closed all day.
  Hours that run past midnight are not handled; the page says to close at
  23:59. One opening a day: no lunch break (see "Not built").
- **The week** is `week.mon` ... `week.sun`. A day never set reads as
  `USUAL` (nine to half past five, Sunday closed).
- **A special day** is `days.<id>`: `{o, c, label}` or `{x: true, label}`.
  **The id is `d` and the day's eight digits - `d20261224`** - because it
  is used as a key inside the document, and a Firestore field path written
  as a dotted string cannot hold a segment with dashes or a leading digit.
  Never key anything by a bare `YYYY-MM-DD`. A new one must be from a week
  back to 400 days ahead of the server's today; forty to a shop. A special
  day always wins over the week (`hoursOn`).
- **One door** (`act`): `week` (one day), `day` (add or change), `unday`
  (back to the usual hours), `tidy` (remove the ones that have passed),
  `details` (name, and `h24` - only a real boolean). A change is `{set,
  del}` of dotted keys; the same thing twice writes nothing and the
  version does not move.
- **Open now** (`status(doc, today, minute)`): open from the opening
  minute up to, not including, the closing minute; "soon" in the last
  thirty; before opening, "opens today at"; otherwise the next day within
  fourteen that is not closed.
- **Nothing derived is stored**: the status, the days to come, the next
  fourteen days, the joined week (`weekLines`), the suggestions and the
  words to paste (`signText`) - all on every read.

## The data and the two links

**Until they are put on a link, the hours are only on the phone**
(`localStorage`, `shutters-list-v1`): the page applies the same `act`
itself. Nothing is sent.

**On a link**: `POST /api/lists` sends what the phone holds (cleaned by
`cleanList`; nothing else posted is read) and answers, once, with an id
and **two keys**. From then on:

- `lists/<id>` - ONE versioned document: `{title, h24, v, share, look,
  week, days, createdAt, updatedAt}`.
- **`share` is the staff key; `look` is the customers' key.** Each is 128
  random bits, stored as it is. `lib/lists.js` `canOpen(doc, key)` answers
  `'edit'`, `'view'` or `''`. This is the lab's first read-only link; the
  apps before it (Included to Bunked) have one key that does everything.
- **The staff link is `#l=<id>.<key>`**: read from the fragment, taken
  out of the address bar at once, kept (`shutters-share-v1`) and sent only
  in the **`X-Shutters-Link` header**. Whoever holds it can change the
  hours and switch both links off; the page says so.
- **The customers' link is `#v=<id>.<key>`**: it **stays in the address
  bar** - it is made to be handed out, and a customer who reloads or
  bookmarks the page needs it - and still travels to the server only in
  the header, never in a URL the server sees. A customer's page stores
  nothing on their phone (tested in the browser and by reading the code).
- **A customers' key can only read.** `GET` answers `{g, can: 'view'}`.
  Any write or delete with it is **the same 404, word for word,** as a
  wrong link (`loadList(req, true)`, and again inside the transaction), so
  it learns nothing and changes nothing (tested on every action).
- **A staff read is told the customers' key** (`{g, can: 'edit', look}`)
  so a second device can show the link to hand out. Neither key is ever
  in `view`, and the staff key is never sent back after the shop is made.
- **Every change is decided on the current document inside a
  transaction** (`transactKeys`).
- **The same 404** for an unknown id, a malformed one, a wrong or
  missing key, another shop's key of either kind, and a deleted shop.
- **Expiry on read: 400 days** after the last *change* - a read, a
  customer's included, does not reset it and writes nothing. No timer.
  Switching the links off deletes the document at once.
- The staff page re-reads every 20 seconds (`?since=<version>`); a
  customer's page every minute, which also moves "open now" on.
- **`clock`** (exported from `server.js`) is the server's one "now".

### Privacy, said plainly

A shop's name, hours and a few words beside a day - things a shop wants
public. No email address, phone number or account id, and **nothing about
who looked or how often**: there is no view counter and a read writes
nothing (tested).

### Limits (per instance, in memory: they slow a script, not a determined one)

10 new shops on a link per address an hour; 30 distinct wrong ids or keys
per address in 15 minutes (the same dead link asked for again is not
counted twice, so a customer's page left open on a switched-off link is
never blocked); 600 writes per address and 400 per shop in 10 minutes;
bodies 64 KB; 40 special days a shop. Reads are not limited beyond the
wrong-link counter: if a customers' link ever gets real traffic, a short
`max-age` on a view read is the first thing to add.

## The look

The lab's house style (`public/app.css` opens with the rules): white page,
hairlines, system fonts, one accent - a painted-shutter plum, `#883a84`,
for the brand dot, links, special days and the primary button (`#e9b3e6`
in the dark theme). Open is green, closing soon amber, each beside its
words; closed is plain. On phones a floating pill (Hours, Sign, More);
from 900px the same in the header. No animation beyond colour
transitions, all inside `prefers-reduced-motion: no-preference`. **No
style attribute anywhere.** The print stylesheet shows the sign alone,
black on white, in point sizes.

**The lab card's colours** are that plum and a weathered-wood grey,
`#883a84` and `#767462`: 13.3 (13.27) from Sorted and 13.5 (13.47) from
Stroll, and 20+ from every card whose own test demands 20. White text
holds 7.03:1 and 4.72:1. **This is the first card under 13.5**: Bunked
took the last two colours that reached it, so this test pins 13.2, and a
search of the whole cube on a 2-step grid found only ten colours at 12.9
or more. The rule needs Erik's decision: see `challenge/CLAUDE.md` "Lab
card colours". The emoji is the placard.

## Local run and tests

```
npm run dev     # memory store, at http://localhost:8205/shutters/
npm test        # the rules first, then end to end over HTTP under a /shutters mount
```

`SHUTTERS_MEMORY=1` **throws on Cloud Run**. There is no fake-AI switch
because there is no AI. `test/run.js` (30 tests): text; days and ids; the
links and the two keys; hours; the week; special days; the known days;
details; open now; where things stand; the words to paste; what the page
is sent and expiry; putting held hours on a link; no clock and no dice;
the example; contrast, print and the lab card; the page's promises; the
copy and the switches; and over HTTP: signed out, cross-site writes,
putting hours on a link, **the customers' link reads and nothing else**,
two devices on one shop, many taps at once, the same 404, expiry, the
limiters, hostile input, the account, and what the store holds.

The shared files (`lib/identity.js`, `identity-store.js`, `byok.js`,
`stripe.js`, `webauthn.js`; `public/verify-banner.js`) are synced copies -
edit them in `eriks-projects/shared/`. The server, the store, the staff
half of the page and the HTTP tests follow Bunked.

## Routes

Public: `GET /api/health`, `/healthz`, the page. A shop on a link (the
`X-Shutters-Link` header): `POST /api/lists`; `GET /api/l/:id`
(`?since=t`; either key); `POST /api/l/:id/act` and `DELETE /api/l/:id`
(the staff key only). The shared account at `/api/auth`.

## Not built, on purpose

- **Updating a map listing, a social profile or a website.** Each is an
  API with its own sign-in and review; the words to paste are the bridge.
- **A shop time zone**, so "open now" is right for someone looking from
  another zone. It would be an IANA zone on the record (checked with
  `Intl.supportedValuesOf`, as the landing's inbox does) and the page
  working out the shop's minute from it.
- **Hours past midnight** (bars, late kitchens) and **two openings a day**
  (a lunch break). Both mean a list of spans a day in `cleanHours`,
  `status` and `weekLines`.
- More than one shop or location on a phone.
- A calendar of public holidays for any country (above).
- A page address with the shop's name in it, or the hours as an image for
  a post. The print view is the image.
- A count of how many customers looked (above: a read writes nothing).
- Reminders ("your holiday hours end tomorrow").
- Working with no signal from a cold start (no service worker).
- Any model call. "Paste last year's post and read the hours out of it"
  would be the natural one, behind the lab's usual gates.

## Security

A script CSP on every page; no inline `<script>`, `on*=` or `style=`;
clicks by one `data-act` listener, forms by one `submit` listener. Every
non-GET `/api/*` outside the shared account refuses another site's request
(403) and a body that is not JSON (415). The name and labels are
untrusted: cleaned in the core, escaped on render - and they are shown to
strangers on the customers' page, which is why a link or a phone number
in them is refused. `Referrer-Policy: no-referrer` and `noindex` on the
shop APIs. Only the app's own errors reach the page in their words. Ids
are checked against their shape before they are ever used as a key, and a
shop put on a link takes nothing from the page but its name, clock, week
and special days (a posted `share`, `look`, `v`, `id` or `createdAt` is
ignored - tested).

## Commit and PR conventions

Never put a Claude session link in anything pushed to GitHub. See the repo
root CLAUDE.md.
