# For Claude: Stashed

Where did you hide it? Every hidden present - what it is, who it is for
and where it was put - with what is still to wrap, whether the piles are
even, and a list to fetch them all by on the night, one hiding place at a
time, so nothing is found in the wardrobe in March.

Built 2026-12-20 as drop #97, the day's daily drop. An **everyday** app by
kind (Shutters, the day before, was a business one), so the next regular
drop is a business one. No holiday that day; nothing was spiking in
Friction; the ideas inbox was not read (the session had no Lab-data
token). Five days before Christmas on purpose.

## Why it exists

Presents are bought over six weeks and hidden wherever there was room
that day: the garage, the top of the wardrobe, the boot of the car, a
neighbour's. On Christmas Eve somebody has to remember all of it at
eleven at night. One is always missed. Separately, nobody counts until
the piles are under the tree and one child's is visibly smaller, and
wrapped parcels with no name on are a guessing game.

It is **not a repeat** of Kindly (who to buy for and what to give),
Included (batteries and the night-before build list), Yoink (a gift
game), Whichbox (labelling boxes for a move) or Boomerang (things lent).
Nothing else in the lab or the portfolio records where presents are
hidden or walks the house collecting them.

## What it does

- **Presents** (the first tab): each person's pile - the count, how many
  are wrapped, each present with its hiding place and a "Wrapped" tick -
  and, above them, one line: "Leo has 2 presents fewer than Mia", or "The
  piles are even". A present with no hiding place says so in amber.
- **Wrap**: how many are left to wrap and to label; "To wrap"; then
  "Wrapped, but whose is it?" - wrapped presents with no name on, each
  with a "Labelled" tick.
- **Fetch**: how many are still hidden; then each hiding place with what
  is still in it and a "Got it" tick each, places first and "No place
  written down" last; what has been fetched, below. When the last is
  ticked: "Nothing left in a hiding place."
- **Adding a present**: what it is; who it is for (the last person, and
  everyone already on the list as chips); where it is hidden (the places
  already used, then eight usual ones, as chips); "Already wrapped".
- **More**: share with one other person, the list's name, the example,
  start again, what is kept.
- **See one** (`#try`, or the button): a made-up household - eleven
  presents, five hiding places, one with no place, one pile two short.
- It works for a birthday or any surprise: nothing in it is Christmas
  except the example's name.

**Where it lives:** `challenge/apps/stashed`, served at
`challenge.strongtechnicalconsulting.com/stashed/`, data in `stashed_*`
collections of the lab's `challenge` database. See `challenge/CLAUDE.md`.
Every browser URL is relative to `BASE`; keep it that way.

## No model

**No model is called anywhere in Stashed**, and the page claims none
(tested: the server has no client, `package.json` has no SDK). The shared
account is mounted at `/api/auth` only so the lab's one sign-in and its
confirm-your-email banner behave here as everywhere; nothing in the app
asks for it, and being signed in opens nothing (tested).

## What it must never claim: there is no lock

This is a list of secrets on a phone children pick up. **The app has no
lock, no PIN and no hidden mode, and must never say or imply it does**
(the test refuses "locked", "passcode", "private mode", "hidden from").
What it does do, and says:

- the tab title is "Stashed" and the page never changes it (tested), so
  a glance at the open tabs gives nothing away;
- the first screen says "anyone who opens it can read it, so mind who
  borrows your phone", and "What this keeps" says "There is no lock on
  it";
- the share text says "not the family chat".

A PIN would be theatre: the data is in `localStorage` on an unlocked
phone. If Erik asks for one, say that first.

## The rules: `public/stashed-core.js`

One UMD rules file, run three times (the page, the server, the tests). **No
clock and no dice**: `now` and every id are handed in (tested by reading
the source). There are no dates in it at all.

- **Text.** What a present is (40), a first name (24), a hiding place
  (30), the list's name (60). Each passes `refuse`: an email address, a
  link, seven digits in a row, `<` or `>` - refused with a reason, never
  quietly changed. No price, shop or note field.
- **A present** is `{name, who, spot, w, t, o, at}`, id `s` and eight hex
  digits, 120 to a list. `name` and `who` are needed; `spot` may be empty
  ("no place written down"). `w` wrapped, `t` labelled, `o` out (fetched):
  each only a real `true`.
- **One door** (`act`): `gift` (add or change; the page chooses the id, so
  the same tap twice adds once), `tick` (`{id, k, on}`, one field),
  `ungift`, `details`. A change is `{set, del}` of dotted keys; the same
  thing twice writes nothing and the version does not move.
- **Ticks change only through `tick`.** A `gift` edit keeps the stored
  ticks whatever the page sends. A NEW present may arrive already wrapped
  but never labelled or fetched. **Moving a present to a different hiding
  place un-fetches it** (`o` goes false): it has been hidden again.
- **People and places fold by case** (`fold`): "mia" and "Mia" are one
  pile, "the garage" and "The garage" one place; the first spelling typed
  is the one shown. Nothing is rewritten in the stored present.
- **Nothing derived is stored**: the piles, the gap (`even`: most, least
  and by how many - `null` with one person), each place and what is left
  in it, what to wrap, what to label, what is out - all from `plan(view)`.
  "To label" is only presents already wrapped: an unwrapped one needs
  paper first.

## The data

**Until it is shared, a list is only on the phone** (`localStorage`,
`stashed-list-v1`): the page applies the same `act` itself. Nothing is
sent.

**On a link**: `POST /api/lists` sends what the phone holds (cleaned by
`cleanList`; nothing else posted is read) and answers, once, with an id
and a key. From then on:

- `lists/<id>` - ONE versioned document: `{title, v, share, gifts:
  {<sid>: present}, createdAt, updatedAt}`.
- **The link is `#l=<id>.<key>`.** The key (128 random bits) is stored as
  it is. The page reads it from the fragment, takes it out of the address
  bar at once, keeps it (`stashed-share-v1`) and sends it only in the
  **`X-Stashed-Link` header** - never in a URL, so it is in no log.
- **Whoever holds the link can read and change the list, and switch the
  link off.** It is for the one other adult who is in on it.
- **Every change is decided on the current document inside a
  transaction** (`transactKeys`), so two people ticking as they carry
  things downstairs both land, and one tick sent twenty times writes once
  (tested).
- **The same 404, word for word**, for an unknown id, a malformed one, a
  wrong or missing key and a deleted list.
- **Expiry on read: 60 days** after the last change. No timer. Switching
  the link off deletes the document at once; each phone keeps its copy.
- The page re-reads a shared list (`?since=<version>`) every 8 seconds
  while it is showing - on the night two people are ticking at once. An
  answer that arrives after the page has moved on is dropped (`if
  (state.share !== sh) return`), as in Returnable.
- **`clock`** (exported from `server.js`) is the server's one "now".

### Privacy, said plainly

What each present is, a first name, a hiding place and three ticks. No
price, no shop, no surname, no email address, phone number or account id,
and nothing about who opened a list.

### Limits (per instance, in memory: they slow a script, not a determined one)

10 new shared lists per address an hour; 30 distinct wrong ids or keys
per address in 15 minutes (the same dead link asked for again is not
counted twice); 600 writes per address and 400 per list in 10 minutes;
bodies 64 KB (a full list fits in one request - tested); 120 presents.

## The look

The lab's house style (`public/app.css` opens with the rules): white page,
hairlines, system fonts, one accent - a ribbon crimson, `#c6004a`, for
the brand dot, links, a tick that is on and the primary button (`#ffb0c6`
in the dark theme). On phones a floating pill (Presents, Wrap, Fetch,
More); from 900px the same in the header. No animation beyond colour
transitions, all inside `prefers-reduced-motion: no-preference`. **No
style attribute anywhere.** A tick is a pill button with `aria-pressed`
and the present's name in a visually hidden prefix, so "Scooter: Got it"
is what a screen reader hears. Its class is `.mk`, never `.mark` (the
brand dot's; the two collided once in Stamped).

**The lab card's colours** are that crimson and a midnight violet,
`#c6004a` and `#1e003a`: 12.9 (12.85) from Envelope and 13.0 (12.98) from
Fluent, and 20+ from every card whose own test demands 20. White text
holds 6.00:1 and 18.81:1. Nothing reaches 13 any more, so this test pins
12.8; a search of the whole cube on a 2-step grid found sixteen colours
at 12.6 or more. The rule needs Erik's decision: see `challenge/CLAUDE.md`
"Lab card colours". The emoji is the old key.

## Local run and tests

```
npm run dev     # memory store, at http://localhost:8206/stashed/
npm test        # the rules first, then end to end over HTTP under a /stashed mount
```

`STASHED_MEMORY=1` **throws on Cloud Run**. There is no fake-AI switch
because there is no AI. `test/run.js` (24 tests): text; ids and the link;
a present; the door; ticking; where things stand; what the page is sent
and expiry; sharing a held list; no clock and no dice; the example;
contrast and the lab card; the page's promises; the copy and the
switches; and over HTTP: signed out, cross-site writes, sharing, two
phones on one list, many taps at once, the same 404, expiry, the
limiters, hostile input, the account, and what the store holds.

The shared files (`lib/identity.js`, `identity-store.js`, `byok.js`,
`stripe.js`, `webauthn.js`; `public/verify-banner.js`) are synced copies -
edit them in `eriks-projects/shared/`. The server, the store, the link
half of the page and the HTTP tests follow Bunked.

## Routes

Public: `GET /api/health`, `/healthz`, the page. A shared list (the
`X-Stashed-Link` header): `POST /api/lists`, `GET /api/l/:id`
(`?since=t`), `POST /api/l/:id/act`, `DELETE /api/l/:id`. The shared
account at `/api/auth`.

## Not built, on purpose

- A lock, a PIN or a disguise (above).
- What each present cost, so the piles could be evened by money as well
  as by count. A `cents` field and a second line in `even` would do it;
  it is also the number people least want on a phone a child might see.
- Photos of the hiding place.
- "Next year": keep the people and the places, clear the presents.
  Stamped's `renew` is the pattern.
- Stocking fillers as a kind of their own, or who each present is *from*
  (Santa, us, Grandma). A `from` field would be the change.
- Copying the fetch list as text: the one thing this list should not do
  is end up in a message thread.
- Reminders: nothing is pushed.
- Working with no signal from a cold start (no service worker). Once the
  page is open a list that is not shared needs no network at all - which
  matters in a loft.
- Any model call.

## Security

A script CSP on every page; no inline `<script>`, `on*=` or `style=`;
clicks by one `data-act` listener, forms by one `submit` listener. The
chips in the add sheet read their text from a list the page built, by
index, never from the DOM back into HTML. Every non-GET `/api/*` outside
the shared account refuses another site's request (403) and a body that
is not JSON (415). Every name is untrusted: cleaned in the core, escaped
on render. `Referrer-Policy: no-referrer` and `noindex` on the list APIs.
Only the app's own errors reach the page in their words. Ids are checked
against their shape before they are ever used as a key, and a shared
list takes nothing from the page but its name and presents (a posted
`share`, `v`, `id` or `createdAt` is ignored - tested).

## Commit and PR conventions

Never put a Claude session link in anything pushed to GitHub. See the repo
root CLAUDE.md.
