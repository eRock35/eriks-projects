# For Claude: Packed

The packing list everyone can tick. Say who is going, for how many nights
and how cold it is; Packed starts a list for each person, keeps the things
that cannot go in until the morning on a short list of their own, and ends
with the jobs on the way out of the door.

Built 2026-12-14 as drop #91, the day's daily drop. An **everyday** app by
kind (Cutoff, the newest daily drop before it, was a business one; Included
was built on Erik's ask and does not count), so the next regular drop is a
business one. No holiday that day. The ideas inbox was not read: the
session had no Lab-data token. The week before Christmas on purpose: it is
when families pack the car for somebody else's house.

## Why it exists

One person packs for everyone and carries the whole list in their head.
The rest ask "have we got my charger?" from the car. What gets left behind
is never a jumper: it is the thing that could not be packed the night
before - the toothbrush, the phone charger, the toy a child sleeps with -
or the thing that belonged to nobody (the presents, the tickets). And
somebody always wonders, an hour down the road, whether the heating is off.

It is **not a repeat** of Whichbox (which moving box a thing is in), Sorted
(clearing clutter), Arrivals (who lands when), Seated, Baste, Dozen, Yoink,
Envelope, Perch, Carol or Included (other December jobs), Chorus (chores)
or Tada (children's routines), and not of Trip Planner in the portfolio,
which plans where to go and what to do. Nothing else in the lab makes a
packing list. The Christmas seeds in `challenge/CLAUDE.md` (a budget and
list for what to give, secret Santa, thank-you notes) are still free for
the 25th.

## What it does

- **Plan a trip** (the first screen): a name, the day you leave, nights
  away, the weather there (cold, mild, hot), whether presents are coming,
  and up to six first names, each an adult, a child or a baby. That one
  sheet builds everything below.
- **Pack** (the first tab): a ring of how many things are in, the day and
  the days left, then a section for each person and one for "Everyone".
  A row is a tick; things that wait for the morning say "morning". The
  pencil changes a thing (its name, whose it is, how many, whether it
  waits) or takes it off. "Add for Maja" adds one.
- **Way out**: "In the morning" - everything marked as waiting, from every
  person, with whose it is - and "Before you lock the door": the jobs
  (heating down, windows, bins, fridge, plants, lights, door). Jobs are
  ticked like things but never count toward the ring.
- **More**: share the list; who is going (add someone, with or without a
  starter list; change them; "not coming" takes them and their things
  off); the trip's details; "Copy what's left" (words for a message);
  "Pack for the way home" (every tick comes off, nothing is removed); the
  example; start again; what is kept.
- **See one** (`#try`, or the button): a made-up family of four, three
  days out, bags half packed. The same code and rules, in memory only.

**Where it lives:** `challenge/apps/packed`, served at
`challenge.strongtechnicalconsulting.com/packed/`, data in `packed_*`
collections of the lab's `challenge` database. See `challenge/CLAUDE.md`.
Every browser URL is relative to `BASE`; keep it that way.

## No model

**No model is called anywhere in Packed**, and the page claims none
(tested: the server has no client, `package.json` has no SDK). The shared
account is mounted at `/api/auth` only so the lab's one sign-in and its
confirm-your-email banner behave here as everywhere; nothing in the app
asks for it, and being signed in opens nothing (tested).

## The rules: `public/packed-core.js`

One UMD rules file, run three times (the page, the server, the tests). **No
clock and no dice**: `now`, today and every id are handed in (tested by
reading the source).

- **Text.** Three free-text fields: a thing's name (40), a first name
  (24), the trip's name (60). Each passes `refuse`: an email address, a
  link, seven digits in a row, `<` or `>` - refused with a reason, never
  quietly changed. Hidden and direction-override characters are removed.
- **People** are `{name, kind, at}`, kind `adult`, `kid` or `baby`; eight
  to a trip. An id is `p` and eight hex digits.
- **A thing** is `{name, who, n, late, done, at}`: `who` is a person's id,
  `'all'` (everyone's) or `'door'` (a job on the way out); `n` 1 to 99;
  `late` = it waits for the morning; `done` is stored only when true. A
  job has no count and is never `late`. An id is `i` and eight hex digits;
  the two kinds of id cannot be mistaken for each other. Two hundred
  things to a list. **A thing whose person is gone is not shown**
  (`itemsOf` checks `who` against the people on every read).
- **The lists it starts with** (`starter(kind, nights, weather)`,
  `starterShared(presents)`, `starterDoor()`): **guesses**, and the page
  says so. Counts grow with the nights and stop (seven tops, eight pairs
  of socks: you will wash); a baby gets six nappies a night up to sixty.
  Cold adds a coat, hat and gloves, jumpers (a pramsuit for a baby); hot
  adds a swimsuit, sun hat and shorts. Kinds of thing only, no brand
  names (tested). They carry no ids and no owner: the page gives them
  both and sends them as one `bulk`.
- **One door** (`act`): `add` (the page chooses the id, so the same tap
  twice adds once), `bulk` (up to 80 things, all or none), `edit` (keeps
  the tick and the place), `tick`, `del`, `person` (add or change),
  `unperson` (the person and their things together), `reset` (every tick
  off), `details`. A change is `{set, del}` of dotted keys; the same
  thing twice writes nothing and the version does not move.
- **Nothing derived is stored**: the groups, the morning list, the counts,
  the ring, the days left - all from `plan(view, today)` on every read.
- **Changing the nights or the weather later changes nothing already on
  the list** (the page says so): the starter lists are a start, not a
  rule that keeps running.

## The data

**Until it is shared, a list is only on the phone** (`localStorage`,
`packed-list-v1`): the page applies the same `act` itself. Nothing is sent.

**Shared**: `POST /api/lists` sends what the phone holds (cleaned by
`cleanList`; nothing else posted is read) and answers, once, with an id
and a key. From then on:

- `lists/<id>` - ONE versioned document: `{title, when, nights, weather,
  v, share, people: {<pid>: person}, items: {<iid>: thing}, createdAt,
  updatedAt}`.
- **The link is `#l=<id>.<key>`.** The key (128 random bits) is stored as
  it is. The page reads it from the fragment, takes it out of the address
  bar at once, keeps it (`packed-share-v1`) and sends it only in the
  **`X-Packed-Link` header** - never in a URL, so it is in no log.
- **Whoever holds the link can read and change the whole list, and stop
  sharing.** That is the design: it is one family's list and there is no
  "owner". A child with the link can untick a parent's bag; the page does
  not pretend otherwise. No cookie is set.
- **Every change is decided on the current document inside a
  transaction** (`transactKeys`), so twenty phones adding at once all land
  and twenty ticking the same thing write once (tested).
- **The same 404, word for word**, for an unknown id, a malformed one, a
  wrong or missing key and a deleted list.
- **Expiry on read: 60 days** after the last change. No timer. "Stop
  sharing" deletes the document at once; each phone keeps its own copy.
- The page re-reads a shared list (`?since=<version>`, answered `{same:
  true}` when nothing moved) every 8 seconds while it is showing. A tap
  shows at once on the phone that made it and is then replaced by the
  server's answer; with no signal the page says the change is only on this
  phone.
- **`clock`** (exported from `server.js`) is the server's one "now".

### Privacy, said plainly

First names, what goes in each bag, and ticks. No email address, phone
number, home address or account id, nothing about where the trip goes
beyond the name you give it, and nothing about who opened a list.

### Limits (per instance, in memory: they slow a script, not a determined one)

10 new shared lists per address an hour; 30 distinct wrong ids or keys per
address in 15 minutes (the same dead link asked for again is not counted
twice); 600 writes per address and 400 per list in 10 minutes; bodies 64
KB (a full list of 200 things fits); 200 things and 8 people a list.

## The look

The lab's house style (`public/app.css` opens with the rules): white page,
hairlines, system fonts, one accent - a luggage oxblood, `#480026`, for the
brand dot, the ring, links and the primary button (`#f2a9c6` in the dark
theme). On phones a floating pill (Pack, Way out, More); from 900px the
same in the header. One moment of motion, inside `prefers-reduced-motion:
no-preference`: the ring thumps when the last thing goes in. **No style
attribute anywhere**: the ring is an SVG whose arc is an attribute.

**The lab card's colours** are that oxblood and a dusk plum, `#480026` and
`#744678`: 20+ in CIE Lab from every card whose own test demands 20, and
14.1 (Hike) and 14.1 (Yoink) from their nearest neighbours; white text
holds 16.11:1 and 7.27:1. **A search of the whole cube on a 2-step grid
found three free colours**, and these are two of them: the next drop will
very likely have to relax the rule (take the farthest colour and say so).
The emoji is the luggage.

## Local run and tests

```
npm run dev     # memory store, at http://localhost:8200/packed/
npm test        # the rules first, then end to end over HTTP under a /packed mount
```

`PACKED_MEMORY=1` **throws on Cloud Run**. There is no fake-AI switch
because there is no AI. `test/run.js` (29 tests): text; days and the trip;
ids and the link; people; a thing; the starter lists; adding; ticking,
changing and removing; not coming, the way home and details; where things
stand; what is left in words; what the page is sent and expiry; sharing a
held list; no clock and no dice; the example; contrast and the lab card;
the page's promises; the copy and the switches; and over HTTP: signed out,
cross-site writes, sharing, three phones on one list, many taps at once,
the same 404, expiry, the limiters, hostile input, the account, and what
the store holds.

The shared files (`lib/identity.js`, `identity-store.js`, `byok.js`,
`stripe.js`, `webauthn.js`; `public/verify-banner.js`) are synced copies -
edit them in `eriks-projects/shared/`. The server, the store, the sharing
half of the page and the HTTP tests follow Included, the drop before.

## Routes

Public: `GET /api/health`, `/healthz`, the page. A shared list (the
`X-Packed-Link` header): `POST /api/lists`, `GET /api/l/:id`
(`?since=t`), `POST /api/l/:id/act`, `DELETE /api/l/:id`. The shared
account at `/api/auth`.

## Not built, on purpose

- A weather forecast for where you are going: that is an API and a place.
  You say cold, mild or hot.
- Luggage weight or airline allowances.
- More than one trip on a phone, or a trip kept on an account. "Pack for
  the way home" is the reuse there is.
- Each person able to change only their own bag (above): one link, one
  list.
- Re-sizing the list when the nights change (above).
- Reminders: nothing is pushed.
- Working with no signal from a cold start (no service worker). Once the
  page is open a list that is not shared needs no network at all.
- A QR code for the link; "Send it" uses the phone's share sheet.
- Any model call. "Pack for a week of skiing with a toddler" would be the
  natural one, behind the lab's usual gates.

## Security

A script CSP on every page; no inline `<script>`, `on*=` or `style=`;
clicks by one `data-act` listener, forms by one `submit` listener. Every
non-GET `/api/*` outside the shared account refuses another site's request
(403) and a body that is not JSON (415). Every name is untrusted: cleaned
in the core, escaped on render. `Referrer-Policy: no-referrer` and
`noindex` on the list APIs. Only the app's own errors reach the page in
their words. Ids are checked against their shape before they are ever used
as a key, a thing's owner must be a person on the trip, and a shared list
takes nothing from the page but the trip, its people and its things (a
posted `share`, `v`, `id` or `createdAt` is ignored - tested).

## Commit and PR conventions

Never put a Claude session link in anything pushed to GitHub. See the repo
root CLAUDE.md.
