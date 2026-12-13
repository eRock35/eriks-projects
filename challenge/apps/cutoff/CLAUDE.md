# For Claude: Cutoff

The last day to order and still have it in time for Christmas, worked out
for every way a small shop gets an order to someone - and one page for its
customers that counts down to it.

Built 2026-12-13 as drop #89. A **business** app by kind (Carol, the newest
daily drop before it, was an everyday one; Fluent, dated the day before, was
built on Erik's ask and does not count), so the next regular drop is an
everyday one. No holiday that day, the ideas inbox was empty and nothing
was spiking in Friction. Friction's rising and strongest problems that day
(payment-file validation, credit-policy limits and guardrails for AI
assistants, LibreOffice breaking finance workbooks, bank CSVs for
bookkeeping agents, unapproved free trials, SCRA rate-cap checks) were left:
each is close to an app the lab already has (Preflight, Sieve and Canon,
Parity, Feedfix and Tieout, Shadow, Muster). Mid-December is when this
problem bites: every shop that posts things is asked all day whether an
order will arrive, and most answer from memory.

## Why it exists

A small shop that sells online in December has several ways of getting an
order to someone - standard post, something faster, its own delivery round,
pickup at the counter - and each has a different last day. Working one out
means counting back through the days the shop packs, the days the carrier
moves, a weekend, Christmas Day and a margin, from an hour on the shop's own
clock. Shops get it wrong in both directions: they stop taking orders days
early, or they take one that arrives on the 27th. Then they answer "will it
get here?" by hand, fifty times.

It is **not a repeat** of Rush (holiday preorders for food shops: slots, the bake list, a pickup line), Chit (gift cards), Doorbuster (whether a deal makes money), Stroll (a shop-local passport), Takeback (a shopper's return windows), Arrivals (who lands when) or Ajar (a countdown to a day for a family). None of them works out a carrier's days or a shop's last order moment.

## What it does

- **A plan in a minute, no sign-in** (`#new`): your first name, the shop's
  name, the day it has to arrive by (this year's Christmas Eve unless
  changed), what it is in time for, the hour orders stop going out the same
  day, and which of seven usual options to begin with. The phone's own time
  zone is taken.
- **Dates**: the next cut-off and how long is left; every option's last
  moment (tap for the working, a line a step); "If someone orders right
  now" - when each option would arrive and whether that is in time - with
  "Copy as a reply".
- **Options**: each way an order gets to someone - a name, a kind (a
  carrier, you deliver, they collect), days to pack, days with the carrier,
  Saturdays - with a switch. Off means customers no longer see it.
- **Share**: publish or take down; the customers' link; the line for the
  top of a site and a post or email, to copy; a sign for the counter, to
  print (the print stylesheet shows the sign and nothing else).
- **More**: the details, the days the shop is shut, how it is worked out,
  delete.
- **The customers' page** (`#c=<plan id>`): one page - what is still open,
  the countdown to the next cut-off, each moment in the shop's time and, if
  the phone is in another zone, "(3 PM your time)". Closed options are
  struck through. The owner sees the same page as a preview.
- **See one** (`#try`): Fern & Finch Candles on Sunday, December 13, 2026,
  ten in the morning Central - economy closed on Friday, standard closes
  Tuesday at 2 PM - as Noor (the owner) or as a customer. Same code, memory
  only; its clock runs on from that morning so the countdown moves.

**Where it lives:** `challenge/apps/cutoff`, served at
`challenge.strongtechnicalconsulting.com/cutoff/`, data in `cutoff_*`
collections of the lab's `challenge` database. See `challenge/CLAUDE.md`.
Every browser URL is relative to `BASE`; keep it that way.

## No model

**No model is called anywhere in Cutoff**, and the page claims none (tested:
the server has no client, `package.json` has no SDK). Every date is
arithmetic on a calendar. The shared account is mounted only so the owner
can open a plan on a second phone.

## The rules: `public/cutoff-core.js`

One UMD rules file, run three times (the page, the server, the tests). **No
clock and no dice**: `now`, today and every id are handed in (tested by
reading the source). Time zones come from the platform's own table (`Intl`).

- **`arrival(p, m, orderMs)` works FORWARD**, the way it really goes:
  1. the order **counts** on the day it is placed if the shop packs that
     day and it came in before the cut-off hour; otherwise on the shop's
     next packing day;
  2. it is **packed**: `handle` more packing days;
  3. a carrier takes it on the first day that is BOTH a packing day and a
     carrier day and delivers it `days` carrier days later. The shop's own
     delivery and pickup are there the day they are packed.
- **Carrier days** are Monday to Friday (Saturday too when the option says
  so), never one of the **six** days no major U.S. carrier collects or
  delivers: New Year's Day, Memorial Day, Independence Day, Labor Day,
  Thanksgiving, Christmas Day (`holidays(year)`, checked against the
  calendar for 2026-2028 in the test). Juneteenth and the other postal
  holidays are deliberately not in it: the private carriers work them.
- **`cutoffOf(p, m)` only ever asks `arrival`**: it walks back from the day
  and returns the cut-off hour on the latest packing day from which an
  order placed a minute earlier still lands in time. So the cut-off and the
  arrival **cannot disagree** - the test builds 400 made-up shops and checks
  a minute before is in time and the moment itself is not. Do not write a
  second, backward calculation.
- **In time** means on or before the day - **less the days to spare
  (`pad`, 0-3, default 1) for a carrier only**. Pickup and the shop's own
  delivery have no margin taken.
- **No day works** (`cutoffOf` is null) for a shop that packs only on days
  its carrier does not collect. The page says so on that option.
- **The cut-off is an hour on the shop's clock** (`tz`, any zone `Intl`
  knows; `instantOf` / `localOf`, tested either side of the clocks changing).
  `cut` is minutes of the day, 00:01 to 23:59.
- **One door** (`act`), and **only the owner comes through it**: `add`,
  `edit`, `toggle`, `remove`, `details`, `closed`, `publish`. A change is a
  patch of keys; the same thing twice writes nothing and the version does
  not move. A customer's role gets a 403 from the core - and has no route
  to ask on.
- **What each side is shown** (`view(doc, role)`): the owner everything; a
  customer the published plan and the options that are ON - never the
  owner's name, an option that is off, `host.keyHash` or `host.owner`; and
  nothing at all (null) for a plan that is not published. `guestOf(g)` is
  the owner's preview, and equals what a customer is sent (tested).
- **Nothing derived is stored**: every date, what is open and how long is
  left come from `state(view, now)` on every read. A rule fixed here is
  right for every plan the next time it is opened, and the page counts down
  with no signal.
- **The words** (`bannerText`, `captionText`, `replyText`, `workingOf`)
  come from the same `state`, and say "estimate" where a promise might be
  read.

It is an **estimate, not a promise**: the carrier days are the shop's own
numbers for its own carrier, and the page says so to the owner (on Dates,
Options and More) and to customers (under the list, on the sign, in the
reply). Never add copy that says an order "will" arrive.

## The data (no account)

- `plans/<id>` - ONE versioned document: `{title, occasion, target, tz,
  cut, ships, closed, pad, note, after, live, v, host: {name, keyHash,
  owner?}, methods: {<mid>: {name, kind, handle, days, sat, on, at}},
  createdAt, updatedAt}`. An option's id is `m` and sixteen hex digits:
  safe as a key inside a document.
- **Every change is decided on the current document inside a transaction**
  (`change()` in `server.js`, through the store's `transactKeys`): twenty
  adds of the same option leave one (tested).
- **The owner's browser is known by `cutoff_k`**, an HttpOnly cookie (22
  random characters, `Path` = the app's base, SameSite=Lax), minted only
  once the plan was accepted. Stored only as sha256("cutoff browser v1:" +
  key + ":" + plan id).
- **The customers' link carries the plan's id and nothing else**
  (`GET /api/c/:id`). There is no key in it on purpose: the shop posts that
  link in public, so nothing a customer is sent is a secret, and the id is
  96 random bits. It opens only a published plan, only to read. The owner's
  routes (`/api/h/:id`) need the cookie or the account, so knowing the id
  changes nothing.
- **The same 404, word for word**, for an unknown id, a malformed one, one
  that expired, one that is not yours and one that is not published.
- **Expiry on read: 120 days** after the last change. No timer.
- `mine/<owner tag>` - a signed-in owner's plans.
- **`clock`** (exported from `server.js`) is the server's one source of
  "now", so the tests stand on one morning.

### Privacy, said plainly

A shop's name, its dates, its options, two lines the owner wrote for
customers, and the owner's first name. No customer, no order, no email, no
phone, no address. Text fields refuse an email address, a link, a phone
number or other long number, and markup - because customers see them.

### Limits (per instance, in memory: they slow a script, not a determined one)

10 new plans per address an hour; 30 distinct wrong ids per address in 15
minutes; 900 writes per address and 400 per plan in 10 minutes; bodies 64
KB; 8 options a plan; 20 shut days.

## Signed in (free): your other phone

`POST /api/h/:id/keep` (owner only) writes `host.owner` = an HMAC of the
account id AND the plan id ("cutoff host v1") and adds the plan to
`mine/<tag>` (an HMAC of the account id, "cutoff owner v1"; 30 kept).

## A link opened in a tab that is already open

Setting the address to a `#c=` link in a tab that already has the page open
fires `popstate` and then `hashchange`. `state.opening` stops the same load
starting twice, and `route()` leaves a plain hash alone while a link is
loading (tested by reading the source; the build's browser run opened a
customer's link that way). Unlike the apps before it, the link **stays in
the address bar**: it is the shop's public page, and a customer may send it
on.

## Offline, and the countdown

`public/sw.js` (network first, this app's own files only, never `api/`)
plus the last copy in `cutoff-last-v1`: once loaded, a plan opens with no
signal and still counts down. **A change needs the network and is not
queued** - the ribbon says so. An open plan re-reads every 30 seconds while
visible. Every 15 seconds `tick()` rewrites the countdown's words
(`[data-cd]`), and redraws the page only when `stamp(state)` changes - when
something closes, or the day turns.

## The look

The lab's house style (`public/app.css` opens with the rules): white page,
hairlines, system fonts, one accent - a postmark ink, `#3e2436` (a
parcel-paper `#e6c9a0` in the dark theme); the brand dot is kraft brown. On
phones a floating pill (Dates, Options, Share, More); from 900px the same
in the header; the customers' page has no navigation. One moment of motion,
inside `prefers-reduced-motion: no-preference`: "Live" lands when the plan
is published. **No style attribute anywhere**: the switch is a button drawn
by its own pseudo-elements.

**The lab card's colours** are a kraft brown and that ink, `#986e36` and
`#3e2436`: 20+ in CIE Lab from every card whose own test demands 20, and
14.8 (Chapter) and 15.2 (Triage) from their nearest neighbours; white text
holds 4.55:1 and 13.90:1. A search of the whole cube on a 4-step grid found
**six** free colours, all of them that ink; the kraft came from a 2-step
grid (108 free). The 14-apart rule has almost no room left. The emoji is
the delivery truck.

## Local run and tests

```
npm run dev     # memory store, at http://localhost:8201/cutoff/
npm test        # the rules first, then end to end over HTTP under a /cutoff mount
```

`CUTOFF_MEMORY=1` **throws on Cloud Run**. There is no fake-AI switch
because there is no AI. `test/run.js` (33 tests): text; ids and links; the
calendar and the carriers' holidays; time zones; what a plan may hold; an
option; when an order arrives; the last moment to order; 400 made-up shops;
the door for options; the details, shut days and publishing; what each side
is shown; where things stand; the words; expiry and patches; no clock and
no dice; the example; storage; contrast and the lab card; the page's
promises; the copy and the switches; and over HTTP: signed out, cross-site
writes, starting, a whole plan, a customer cannot write, many taps at once,
strangers, the same 404 and expiry, the limiters, hostile input, the
account on a second phone, and what the store holds.

The shared files (`lib/identity.js`, `identity-store.js`, `byok.js`,
`stripe.js`, `webauthn.js`; `public/passkey-client.js`, `verify-banner.js`)
are synced copies - edit them in `eriks-projects/shared/`.

## Routes

Public: `GET /api/health`, `/healthz`, `/api/me`, `/sw.js`, the page, and
`GET /api/c/:id` (a published plan, to read; `?since=t`). No account:
`POST /api/plans`; the owner: `GET /api/h/:id` (`?since=t`),
`POST /api/h/:id/act`, `DELETE /api/h/:id`. Signed in: `GET /api/mine`,
`POST /api/h/:id/keep`, `DELETE /api/mine/:id`. The shared account at
`/api/auth`.

## Not built, on purpose

- Carrier names or carrier-published deadlines. They change every year and
  differ by service and distance; a wrong one would be worse than none, and
  the shop already knows what its carrier quotes. The seven presets are
  generic starting points.
- Transit by distance or zone, international post, customs.
- A capacity limit ("only forty orders a day") - Rush does slots.
- Taking, counting or tracking orders, or anything about a customer.
- Sending anything to anyone: the owner posts every link and line.
- A widget to embed on another site, or a picture of the sign: the line to
  paste and the link cover it without another origin loading this one.
- Carrier holidays outside the U.S. (the owner can add shut days, which
  move the packing days, not the carrier's).
- Queued offline changes.
- Any model call. "Write my announcement in my shop's voice" would be the
  natural one, behind the lab's usual gates.

## Security

A script CSP on every page; no inline `<script>`, `on*=` or `style=`;
clicks by one `data-act` listener. Every non-GET `/api/*` outside the
shared account refuses another site's request (403) and a body that is not
JSON (415). Every name and note is untrusted and shown to strangers:
cleaned in the core, escaped on render. `Referrer-Policy: no-referrer` and
`noindex` on the plan APIs. Only the app's own errors reach the page in
their words. Ids are checked against their shape before they are ever used
as a key, and a new plan takes nothing from the page but a name, the
details and a list of preset names (a posted `host`, `v`, `live`, `closed`
or `methods` is ignored - tested).

## Commit and PR conventions

Never put a Claude session link in anything pushed to GitHub. See the repo
root CLAUDE.md.
