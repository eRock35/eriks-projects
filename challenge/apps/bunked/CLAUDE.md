# For Claude: Bunked

Everyone's coming to stay: who sleeps where, every night. List the beds,
the sofa and the air mattress; add who is coming and which nights; Bunked
shows each night at a glance, says what is still to sort (a bed
double-booked, someone with nowhere, the house one place short) and
writes the list of sheets to make up and change.

Built 2026-12-18 as drop #95, the day's daily drop. An **everyday** app by
kind (Returnable, the day before, was a business one), so the next
regular drop is a business one. No holiday that day; nothing was spiking
in Friction; the ideas inbox was not read (the session had no Lab-data
token). A week before Christmas on purpose: it is when the host does this
sum on the back of an envelope.

## Why it exists

Nine people, five places to sleep, arriving and leaving on different
days. The plan lives in one person's head until the night everyone turns
up, when it is discovered that the sofa bed was promised twice, that the
cousin who "might come" has nowhere, and that the spare room needs
changing between the grandparents and whoever follows them. None of it is
hard; all of it is found out too late to borrow an air mattress.

It is **not a repeat** of Seated (who sits where at a table), Arrivals
(who lands when and who collects them), Packed (what to bring), Baste
(the oven) or Chorus (chores). Nothing else in the lab or the portfolio
puts guests in beds across nights.

## What it does

- **Nights** (the first tab): "All sorted - everyone has a bed", or
  "Still to sort" with each thing to fix as a link: a double-booked bed
  (jumps to its first bad night), a person with no bed (opens them), and,
  when the fullest night has more people than places, how many short.
  Then a strip of every night with how many sleep here; the chosen night
  drawn room by room, bed by bed, with each person a button; anyone here
  that night with no bed listed apart. "Add a person" and "Copy the plan"
  (words for the family chat).
- **People**: everyone coming, arrivals first: their days, nights and bed.
- **Beds**: every place to sleep with its room and how many it sleeps;
  then **the sheets** - make each bed up before its first guest, change it
  when someone new follows someone who has gone.
- **Adding a bed**: eight usual ones to tap (double, single, sofa bed,
  sofa, air mattress, the two bunks, travel cot) or type it; the room;
  sleeps 1 to 4.
- **Adding a person**: a first name, arrives, leaves, and "Sleeping in" -
  a list of the beds that says, for those exact nights, "free", "with Ana
  and Tom" or "full (Ana and Tom)". It re-reads when the days change.
  A full bed can still be chosen: the plan then says it is double-booked.
- **More**: put the plan on a link, its name, the example, start again,
  what is kept.
- **See one** (`#try`, or the button): a made-up house at Christmas with
  one clash, one person with nowhere and one place short. The same code
  and rules, in memory only.

**Where it lives:** `challenge/apps/bunked`, served at
`challenge.strongtechnicalconsulting.com/bunked/`, data in `bunked_*`
collections of the lab's `challenge` database. See `challenge/CLAUDE.md`.
Every browser URL is relative to `BASE`; keep it that way.

## No model

**No model is called anywhere in Bunked**, and the page claims none
(tested: the server has no client, `package.json` has no SDK). The shared
account is mounted at `/api/auth` only so the lab's one sign-in and its
confirm-your-email banner behave here as everywhere; nothing in the app
asks for it, and being signed in opens nothing (tested).

## The rules: `public/bunked-core.js`

One UMD rules file, run three times (the page, the server, the tests). **No
clock and no dice**: `now`, today and every id are handed in (tested by
reading the source).

- **Text.** A first name (24), a bed's name (30), its room (24), the
  plan's name (60). Each passes `refuse`: an email address, a link, seven
  digits in a row, `<` or `>` - refused with a reason, never quietly
  changed. **First names only**, said on the page: there is no field for a
  surname, a phone number, a diet or a note.
- **A bed** is `{name, room, sleeps, at}`, id `b` and eight hex digits,
  thirty to a plan. `sleeps` is a real whole number 1 to 4. Rooms keep
  together in the order their first bed was added.
- **A guest** is `{name, from, to, bed, at}`, id `g` and eight hex digits,
  sixty to a plan. **They sleep here from the night of `from` up to, not
  including, `to` - the day they go** (`here`). One to thirty nights;
  `from` from thirty days back to four hundred ahead of the server's
  today. `bed` is a bed's id or `''`. A guest has ONE bed for the whole
  stay: see "Not built". Someone whose stay has already begun keeps days
  that are now in the past when only their name or bed changes (tested).
- **One door** (`act`): `bed` and `guest` (add or change; the page chooses
  the id, so the same tap twice adds once), `unbed` (the bed goes and, in
  the same write, everyone in it has `bed: ''`), `unguest`, `place` (one
  field: move someone or take them out), `details`. A change is `{set,
  del}` of dotted keys; the same thing twice writes nothing and the
  version does not move. The page sends the whole person through `guest`;
  `place` is there for a client that only moves someone and is tested
  over HTTP.
- **Reading is forgiving, writing is not.** `guestsOf` treats a bed id
  that is no longer in the plan as no bed, so two phones racing (one
  removing a bed, one placing into it) can never leave someone pointing
  at nothing.
- **Nothing derived is stored**: the nights, each night's rooms, the
  clashes, who is unplaced, the fullest night, places short, the sheets -
  all from `plan(view, today, night)` on every read. `roomFor(doc, stay,
  selfId)` is the "which beds are free" list; `sayText` is the copy.
- **The night shown**: the one asked for if anyone is here then; else
  tonight; else the next night anyone is here; else the first. At most 45
  nights are drawn.
- **The sheets** (`plan().jobs`): for each bed, the first arrival is
  "make up"; a later arrival day is "change" only when someone has left
  it by then and nobody is staying across that day - joining a person who
  is still in the bed is not a change.

## The data

**Until it is put on a link, a plan is only on the phone** (`localStorage`,
`bunked-list-v1`): the page applies the same `act` itself. Nothing is
sent.

**On a link**: `POST /api/lists` sends what the phone holds (cleaned by
`cleanList`; nothing else posted is read) and answers, once, with an id
and a key. From then on:

- `lists/<id>` - ONE versioned document: `{title, v, share, beds: {<bid>:
  bed}, guests: {<gid>: guest}, createdAt, updatedAt}`.
- **The link is `#l=<id>.<key>`.** The key (128 random bits) is stored as
  it is. The page reads it from the fragment, takes it out of the address
  bar at once, keeps it (`bunked-share-v1`) and sends it only in the
  **`X-Bunked-Link` header** - never in a URL, so it is in no log.
- **Whoever holds the link can read and change the plan, and switch the
  link off.** The page says so: "Anyone with it can read the plan and
  change it." If it goes to the whole family, the whole family can move
  themselves. That is accepted; a read-only link is under "Not built".
- **Every change is decided on the current document inside a
  transaction** (`transactKeys`), so twenty phones adding at once all land
  and the same person sent twenty times is on once (tested).
- **The same 404, word for word**, for an unknown id, a malformed one, a
  wrong or missing key and a deleted plan.
- **Expiry on read: 60 days** after the last change. No timer. Switching
  the link off deletes the document at once; each phone keeps its copy.
- The page re-reads a plan on a link (`?since=<version>`, answered
  `{same: true}` when nothing moved) every 10 seconds while it is
  showing. An answer that arrives after the page has moved on (the example
  opened mid-request) is dropped (`if (state.share !== sh) return`), as in
  Returnable.
- **`clock`** (exported from `server.js`) is the server's one "now".

### Privacy, said plainly

Bed names, room names, first names and days. No surname, email address,
phone number, home address or account id, and nothing about who opened a
plan. The tab title says "Bunked", not whose house it is.

### Limits (per instance, in memory: they slow a script, not a determined one)

10 new plans on a link per address an hour; 30 distinct wrong ids or keys
per address in 15 minutes (the same dead link asked for again is not
counted twice); 600 writes per address and 400 per plan in 10 minutes;
bodies 64 KB (a full plan fits in one request - tested); 30 beds and 60
people a plan.

## The look

The lab's house style (`public/app.css` opens with the rules): white page,
hairlines, system fonts, one accent - a wooden-bedstead tan, `#9e6a4c`,
for the brand dot, the chosen night and the primary button. White on it
is 4.55:1; **text in the accent uses a darker step** (`--link`, `#7d4c31`)
so it holds 4.5:1 on every surface (`#e6b99f` and `#f0cdb8` in the dark
theme). "Still to sort" is amber and "All sorted" green, each beside its
words. On phones a floating pill (Nights, People, Beds, More); from 900px
the same in the header. No animation beyond colour transitions, all
inside `prefers-reduced-motion: no-preference`. **No style attribute
anywhere.** The strip of nights scrolls sideways inside its own box.

**The lab card's colours** are that tan and a blanket sage, `#9e6a4c` and
`#567e74`. Like the three drops before, no colour that holds white text
is 14 in CIE Lab from every card, so these are the two farthest there
were: 13.7 (13.71) from Cutoff and 13.6 (13.61) from Boxed, and 20+ from
every card whose own test demands 20. White text holds 4.55:1 and
4.53:1. **They were the last colours at 13.5 or more** (a search of the
whole cube on a 2-step grid found six, all neighbours of these two): the
next card cannot reach 13.5, and its test will have to pin something
lower unless Erik changes the rule first. See `challenge/CLAUDE.md` "Lab
card colours". The emoji is the bed.

## Local run and tests

```
npm run dev     # memory store, at http://localhost:8204/bunked/
npm test        # the rules first, then end to end over HTTP under a /bunked mount
```

`BUNKED_MEMORY=1` **throws on Cloud Run**. There is no fake-AI switch
because there is no AI. `test/run.js` (29 tests): text; days; ids and the
link; a bed; a guest; the door; someone already here; which beds are
free; where things stand; the sheets; the plan in words; what the page is
sent and expiry; putting a held plan on a link; no clock and no dice; the
example; contrast and the lab card; the page's promises; the copy and the
switches; and over HTTP: signed out, cross-site writes, putting a plan on
a link (a full one included), two phones on one plan, many taps at once,
the same 404, expiry, the limiters, hostile input, the account, and what
the store holds.

The shared files (`lib/identity.js`, `identity-store.js`, `byok.js`,
`stripe.js`, `webauthn.js`; `public/verify-banner.js`) are synced copies -
edit them in `eriks-projects/shared/`. The server, the store, the link
half of the page and the HTTP tests follow Returnable.

## Routes

Public: `GET /api/health`, `/healthz`, the page. A plan on a link (the
`X-Bunked-Link` header): `POST /api/lists`, `GET /api/l/:id`
(`?since=t`), `POST /api/l/:id/act`, `DELETE /api/l/:id`. The shared
account at `/api/auth`.

## Not built, on purpose

- **Moving beds mid-stay.** A guest has one bed for the whole visit. Add
  them twice (two stays) to move them; a `moves` list on the guest would
  be the real change, and `here`/`plan` the places to read it.
- **"Place everyone for me."** A solver would split couples and put
  Grandma on the air mattress: it does not know who shares with whom or
  who needs a real bed. The "which beds are free" list is the help.
- Couples or "must share with", cots for babies as a kind of guest, who
  needs the ground floor.
- A read-only link for the family: a second kind of key would be a small
  change to `canOpen` and the door.
- Ticking the sheets off as they are done.
- Towels, pillows, who is cooking: Packed and Baste are next door.
- Reminders: nothing is pushed.
- Working with no signal from a cold start (no service worker). Once the
  page is open a plan that is not on a link needs no network at all.
- Any model call.

## Security

A script CSP on every page; no inline `<script>`, `on*=` or `style=`;
clicks by one `data-act` listener, forms by one `submit` listener, and
one `change` listener that only redraws the list of beds in the open
sheet. Every non-GET `/api/*` outside the shared account refuses another
site's request (403) and a body that is not JSON (415). Every name is
untrusted: cleaned in the core, escaped on render. `Referrer-Policy:
no-referrer` and `noindex` on the plan APIs. Only the app's own errors
reach the page in their words. Ids are checked against their shape before
they are ever used as a key, and a plan put on a link takes nothing from
the page but its name, beds and guests (a posted `share`, `v`, `id` or
`createdAt` is ignored - tested).

## Commit and PR conventions

Never put a Claude session link in anything pushed to GitHub. See the repo
root CLAUDE.md.
