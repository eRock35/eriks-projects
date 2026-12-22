# For Claude: Platter

Who's bringing what? One list for a shared meal: the host says how many
of each course they are hoping for, everyone adds their own dish from a
link, and the page shows the gaps, the doubles (two people on roast
potatoes) and what a vegetarian, a vegan or someone avoiding gluten can
actually eat.

Built 2026-12-22 as drop #99, the day's daily drop. An **everyday** app by
kind (Nextup, the day before, was a business one), so the next regular
drop is a business one. No holiday that day; nothing was spiking in
Friction; the ideas inbox was not read (the session had no Lab-data
token). Three days before Christmas dinner on purpose - and "who brings
what" is a seed the holiday table has carried since Thanksgiving.

## Why it exists

A shared dinner is organised in a group chat. Three people announce roast
potatoes, nobody says pudding, the drinks are assumed, and the vegetarian
niece gets sides. The host finds out on the day. A spreadsheet fixes it
and nobody opens a spreadsheet on a phone.

It is **not a repeat** of Baste (the cook's oven timeline for the big
dinner), Seated (who sits where), Dozen (a cookie swap: one bake each and
the maths of the split), Dibs (splitting a bill) or Flight (a beer
tasting). Nothing else in the lab or the portfolio collects dishes for
one meal from many people.

## What it does

- **Table** (the first tab): one card that says where the dinner stands
  - "11 dishes so far of 15 hoped for", then a line each for what is
  still needed, each double and who is on it, "No vegetarian main yet",
  and what contains nuts - then every course with its dishes (what, who,
  the ticks), its count against what was hoped for, and under a short
  course "2 more needed" with **"I'll bring one"** (the add sheet, on
  that course). Then "Who can eat what": three numbers.
- **Adding a dish**: what it is; who is bringing it (the phone remembers
  the last first name typed, `platter-me-v1`; everyone already on the
  list as chips); the course; four ticks - vegetarian, vegan,
  gluten-free, contains nuts.
- **People**: each person and what they are bringing.
- **More**: put it on a link and send it; how many of each course; the
  dinner's name; copy the list as text for the chat; the example; start
  again; what is kept.
- **See one** (`#try`, or the button): a made-up Christmas dinner -
  eleven dishes from eight people, three gaps, two lots of roast
  potatoes and no main without meat.
- Nothing in it is Christmas except the example: a potluck, a street
  party, a barbecue.

**Where it lives:** `challenge/apps/platter`, served at
`challenge.strongtechnicalconsulting.com/platter/`, data in `platter_*`
collections of the lab's `challenge` database. See `challenge/CLAUDE.md`.
Every browser URL is relative to `BASE`; keep it that way.

## No model

**No model is called anywhere in Platter**, and the page claims none
(tested: the server has no client, `package.json` has no SDK). The shared
account is mounted at `/api/auth` only so the lab's one sign-in and its
confirm-your-email banner behave here as everywhere; nothing in the app
asks for it, and being signed in opens nothing (tested).

## What it must never claim: it does not know what is in the food

The four ticks are **what the person bringing the dish ticked**. Platter
checks nothing, and it must never read as an allergy tool. The page says
so twice ("Platter does not check them. If an allergy is serious,
ask the cook."), and the test refuses "allergen", "nut-free", "safe" and
"suitable for" anywhere on the page. "Contains nuts" is a warning a cook
can give; its absence is not a promise, and nothing says "nut-free".
There is no dairy, egg or shellfish tick on purpose: four ticks people
will fill in beat fourteen they will not, and a longer list would look
like the allergy matrix it is not.

## The rules: `public/platter-core.js`

One UMD rules file, run three times (the page, the server, the tests). **No
clock and no dice**: `now` and every id are handed in (tested by reading
the source). There are no dates in it at all.

- **Text.** What a dish is (40), a first name (24), the dinner's name
  (60). Each passes `refuse`: an email address, a link, seven digits in a
  row, `<` or `>` - refused with a reason, never quietly changed.
- **A dish** is `{name, who, course, veg, vgn, gf, nuts, at}`, id `p` and
  eight hex digits, 80 to a dinner. Six courses (`COURSES`: nibbles,
  main, side, dessert, drink, other). Each tick only a real `true`;
  **vegan is also vegetarian** (`veg` is set whenever `vgn` is).
- **What is hoped for** is `want: {<course>: 0..12}`; a new dinner hopes
  for nothing, and then nothing is "short" and it is never called sorted.
- **One door** (`act`): `dish` (add or change; the page chooses the id,
  so the same tap twice adds once; a change keeps its place in the
  order), `undish`, `want` (only the courses named are touched),
  `details`. A change is `{set, del}` of dotted keys; the same thing
  twice writes nothing and the version does not move.
- **Doubles** are found by `gist`: lower case, punctuation out, each word
  to a rough stem (`stem`: a final s, then a final e, then y to i), so
  "Roast potatoes" and "roast potato!" are one dish and so are pies and
  pie, berries and berry. It is deliberately crude and only ever
  *mentions* a double - it never merges or refuses one. "Red wine" twice
  is a double too; that is fine, the line is a nudge.
- **People fold by case** (`fold`); the first spelling typed is shown.
- **Nothing derived is stored**: each course against what was hoped for,
  the gaps, the doubles, each person, `eats` (how many dishes that are
  not drinks are vegetarian, vegan, gluten-free; which have nuts),
  `vegMain` - all from `plan(view)` on every read. `sayText` is the list
  in words for the chat: no ticks, no link.

## The data

**Until it is put on a link, a dinner is only on the phone**
(`localStorage`, `platter-list-v1`): the page applies the same `act`
itself. Nothing is sent.

**On a link**: `POST /api/lists` sends what the phone holds (cleaned by
`cleanList`; nothing else posted is read) and answers, once, with an id
and a key. From then on:

- `lists/<id>` - ONE versioned document: `{title, v, share, want,
  dishes: {<pid>: dish}, createdAt, updatedAt}`.
- **The link is `#l=<id>.<key>`.** The key (128 random bits) is stored as
  it is. The page reads it from the fragment, takes it out of the address
  bar at once, keeps it (`platter-share-v1`) and sends it only in the
  **`X-Platter-Link` header** - never in a URL, so it is in no log.
- **Whoever holds the link can add a dish, change or remove any dish,
  change what is hoped for, and switch the link off.** The page says so:
  "a shared list between people who know each other, not a sign-up
  form". There is no host key; see "Not built".
- **Every change is decided on the current document inside a
  transaction** (`transactKeys`), so twenty guests adding at once all
  land, and one dish sent twenty times is on once (tested).
- **The same 404, word for word**, for an unknown id, a malformed one, a
  wrong or missing key and a deleted dinner.
- **Expiry on read: 60 days** after the last change. No timer. Switching
  the link off deletes the document at once; each phone keeps its copy.
- The page re-reads a dinner on a link (`?since=<version>`) every 15
  seconds while it is showing, not while a sheet is open or on More. An
  answer that arrives after the page has moved on is dropped (`if
  (state.share !== sh) return`), as in Returnable.
- **`clock`** (exported from `server.js`) is the server's one "now".

### Privacy, said plainly

The dinner's name, what is hoped for, and for each dish what it is, a
first name, its course and four ticks. No surname, no email address,
phone number or account id, and nothing about who opened a dinner.

### Limits (per instance, in memory: they slow a script, not a determined one)

10 new dinners on a link per address an hour; 30 distinct wrong ids or
keys per address in 15 minutes (the same dead link asked for again is not
counted twice); 600 writes per address and 400 per dinner in 10 minutes;
bodies 64 KB (a full dinner fits in one request - tested); 80 dishes.

## The look

The lab's house style (`public/app.css` opens with the rules): white page,
hairlines, system fonts, one accent - a damson violet, `#7400e0`, for the
brand dot, links and the primary button (`#d9b8ff` in the dark theme). On
phones a floating pill (Table, People, More); from 900px the same in the
header. No animation beyond colour transitions, all inside
`prefers-reduced-motion: no-preference`. **No style attribute anywhere.**
The lines in the standing card are built from escaped names and then
joined; keep it that way if one is added.

**The lab card's colours** are that violet and a midnight navy, `#7400e0`
and `#000e2c`: 12.4 (12.44) from Settle and 12.5 (12.51) from Tieout, and
20+ from every card whose own test demands 20. White text holds 7.45:1
and 19.11:1. Nothing reaches 12.5 on both any more, so this test pins
12.4. The rule needs Erik's decision: see `challenge/CLAUDE.md` "Lab card
colours". The emoji is the plate with a knife and fork.

## Local run and tests

```
npm run dev     # memory store, at http://localhost:8208/platter/
npm test        # the rules first, then end to end over HTTP under a /platter mount
```

`PLATTER_MEMORY=1` **throws on Cloud Run**. There is no fake-AI switch
because there is no AI. `test/run.js` (25 tests): text; ids and the link;
a dish; the door; doubles; where the dinner stands; the list in words;
what the page is sent and expiry; putting a held dinner on a link; no
clock and no dice; the example; contrast and the lab card; the page's
promises; the copy and the switches; and over HTTP: signed out,
cross-site writes, putting a dinner on a link, a host and a guest on one
dinner, many taps at once, the same 404, expiry, the limiters, hostile
input, the account, and what the store holds.

The shared files (`lib/identity.js`, `identity-store.js`, `byok.js`,
`stripe.js`, `webauthn.js`; `public/verify-banner.js`) are synced copies -
edit them in `eriks-projects/shared/`. The server, the store, the link
half of the page and the HTTP tests follow Stashed.

## Routes

Public: `GET /api/health`, `/healthz`, the page. A dinner on a link (the
`X-Platter-Link` header): `POST /api/lists`, `GET /api/l/:id`
(`?since=t`), `POST /api/l/:id/act`, `DELETE /api/l/:id`. The shared
account at `/api/auth`.

## Not built, on purpose

- A host key, so only the host could change what is hoped for or remove
  someone else's dish. Shutters' and Nextup's two-key links (`canOpen`)
  are the pattern; among family it is friction, for a street party it
  would matter.
- More ticks (dairy, egg, shellfish, halal, kosher), or free-text
  ingredients (above).
- How many each dish serves, and whether the total feeds the table. A
  `serves` field and the head count would do it; people guess both.
- Guests who are coming and bringing nothing, RSVPs, or who eats what by
  name. This is a list of dishes, not of people.
- Who needs the oven or the hob when they arrive. Baste holds the cook's
  timeline; a "needs the oven" tick here would be the bridge.
- Suggesting what to bring. The natural model call, behind the lab's
  usual gates - and the gaps already say it.
- Reminders: nothing is pushed.
- Working with no signal from a cold start (no service worker).
- Any model call.

## Security

A script CSP on every page; no inline `<script>`, `on*=` or `style=`;
clicks by one `data-act` listener, forms by one `submit` listener. Every
non-GET `/api/*` outside the shared account refuses another site's request
(403) and a body that is not JSON (415). Every name is untrusted: cleaned
in the core, escaped on render. A course is checked against the list of
six before it is ever used as a key, as is a dish's id against its shape
(`want: {"__proto__": 3}` is a 400 - tested). `Referrer-Policy:
no-referrer` and `noindex` on the list APIs. Only the app's own errors
reach the page in their words. A dinner put on a link takes nothing from
the page but its name, what is hoped for and its dishes (a posted
`share`, `v`, `id` or `createdAt` is ignored - tested).

## Commit and PR conventions

Never put a Claude session link in anything pushed to GitHub. See the repo
root CLAUDE.md.
