# For Claude: Seated

Who sits where at the big dinner: the tables drawn, the guests, the host's
wishes (these two together, those two apart), one tap to seat everyone,
and a link so each guest finds their seat.

Built 2026-12-04 as drop #79. An **everyday** app by kind (Handback, the
newest drop before it, was a business one), so the next regular drop is a
business one. No holiday that day, and the ideas inbox was empty. It is
early December on purpose: the dinners people are about to host.

## Why it exists

Whoever hosts the holiday dinner ends up rearranging the same thirteen
names on the back of an envelope: the couple who must sit together, the
two uncles who must not, Grandma at the head near the kitchen, the kids at
their own table. Every swap breaks something else, and nobody can read the
envelope on the day.

Seated is the envelope that checks itself: tables you can see, wishes it
keeps count of, and a chart every guest can open.

It is **not a repeat** of Champ (a tournament's tables and who plays
next), Baste (the oven and the day's timeline), Arrivals (who lands when),
Chorus or Rota (who does what), Yoink or Ajar (other holiday jobs) or
Settle (where to eat). It keeps ONE thing: who sits in which seat.

## What it does

- **A plan in a minute, no sign-in** (`#new`): the host's first name, what
  the dinner is, when (free text, shown to guests), the first tables (a
  shape, seats at each, how many) and an optional **pasted guest list** - a
  household or a person to a line: `The Okafors: Ada & Chidi, Zora` is a
  household of three with Ada and Chidi wished together.
- **Chart**: every table drawn as an SVG - round, long (two sides), or
  long with a seat at each end. What is wrong is said at the top in words
  ("Rob and Uncle Jim should be apart - they are right beside each other")
  and ringed on the seats. **Moving someone is two taps**: the guest (in a
  seat or in the "No seat yet" tray), then a seat; two people swap. A bar
  above the navigation names who is in hand. An empty seat tapped with
  nobody in hand asks "Who sits here?".
- **Seat everyone**: one tap deals everyone who is not locked into the
  seats that are left so that as few wishes as possible are broken, and
  the page says plainly which ones are. It is a search from a random
  start, not a proof - the page never says "best" or "perfect".
- **Guests**: everyone, their household and where they sit. A guest's
  sheet: move, lock in this seat, take the seat away, their wishes, rename,
  household, remove (their wishes go too).
- **Wishes**: together (side by side or straight across) or apart
  (anything but), each Met / Broken (and why) / Waiting (someone has no
  seat). One wish a pair. Households are listed below: a preference, not a
  wish.
- **More**: the guests' link (copy, share, QR, replace), place cards and
  the chart to print, the chart as text, details, clear the seats, delete.
- **The guests' link** (`#see=<plan>.<key>`): "Find your seat - type your
  name" answers with the table and who is beside and across, and picks the
  seat out on the chart. Read only, and it re-reads every 8 seconds.
- **See one half-sorted** (`#try`): Christmas dinner at Ada's - thirteen
  people, Grandma Rose locked at the head, three kids locked at their own
  table, three of five wishes broken until "Seat everyone" is tapped - as
  Ada or as a guest. The same code and rules, in memory only.

**Where it lives:** `challenge/apps/seated`, served at
`challenge.strongtechnicalconsulting.com/seated/`, data in `seated_*`
collections of the lab's `challenge` database. See `challenge/CLAUDE.md`.
Every browser URL is relative to `BASE`; keep it that way.

## No model

**No model is called anywhere in Seated**, and the page claims none
(tested: the server has no client, `package.json` has no SDK). "Seat
everyone" is `arrange()` in the rules file. The shared account is mounted
only so a host can open their plan on a second phone.

## The rules: `public/seated-core.js`

One UMD rules file, run three times (the page, the server, the tests). **No
clock and no dice**: `now`, every new id, every link key and the seed an
arrangement starts from are handed in (tested by reading the source).

- **Text.** Every text field passes `refuse`: an email address (an at-sign
  of any width), a link, seven digits in a row, markup - refused with a
  reason, never quietly changed. Names keep letters, digits, spaces,
  apostrophes, dots and hyphens.
- **Seats** (`geom`, `layout`): round seats run clockwise from the top;
  a long table is its left side top to bottom, then its right; with ends,
  seat 0 is the top end and the last seat the bottom. `next` is side by
  side (an end sits beside the first or last seat of each side), `across`
  is straight over a long table. **"Together" = next or across; "apart" =
  neither.** `layout` gives where each seat and its name is drawn (a 340
  box, 360 for a long table; seats 44 across, never overlapping - tested
  for every shape and size).
- **One door for the host** (`act`): `details`, `addtable`, `edittable`
  (whoever sat in a seat that goes has none), `deltable`, `addguests`
  (with `pairs`; one bad row refuses the lot), `editguest`, `delguest`,
  `seat` (a swap; a locked guest is never bumped), `unseat`, `lock` (only
  once seated), `addrule`, `delrule`, `arrange`, `clear` (the locked keep
  their seats), `relink`.
- **Nothing derived is stored**: who is in which seat comes from each
  guest's `tid` and `seat` (`seating`; a seat that no longer exists, or is
  taken, is simply no seat); every wish's state, the notes and `done` come
  from `state(doc)` on every read.
- **`done`** = everyone has a seat and no wish is broken. A split
  household is a **note**, never a broken wish, and someone **locked** does
  not count toward it (the kids' table is on purpose).
- **`arrange(doc, seed)`**: locked guests hold their seats; everyone else
  is dealt in (households together, each table to the same share) and
  then pairs are swapped by simulated annealing from the seed, at most
  20,000 steps. What it weighs, heaviest first: a wish (10-12); a
  household at one table (5 a table beyond the first); nobody with an
  empty chair on both sides (3); tables about as full as each other; and
  nobody moved to another table for no reason (0.6 - this is what keeps a
  grown-up out of the spare chair at the kids' table). 150 guests at 12
  tables takes well under a second. The same seed gives the same chart.
- **What each side is shown** (`view`): the host gets the plan, never
  `host.keyHash` or `host.owner`. A guest with the link gets the title,
  when, the host's first name, the tables and each guest's name and seat -
  **never a wish, a household, a lock or the link key**. Nobody should
  read that they were kept away from someone. Shaped like the document, so
  the page runs the same `state` on it.

## The data (no account)

- `plans/<id>` - ONE versioned document: `{title, when, v, share, host:
  {name, keyHash, owner?}, tables: {<tid>: {name, shape, seats, o}},
  guests: {<gid>: {name, ts, grp?, tid?, seat?, lock?}}, rules: {<rid>:
  {t: 'with' | 'apart', a, b}}, createdAt, updatedAt}`. At most 12 tables
  (round 2-12 seats, long 2-16, with ends 4-16), 150 guests, 80 wishes.
- **Every change is decided on the current document inside a
  transaction** (`change()` in `server.js`, through the store's
  `transactKeys`), so twenty phones putting twenty guests in one seat
  leave one guest in it (tested).
- **The host's browser is known by `seated_k`**, an HttpOnly cookie (22
  random characters, `Path` = the app's base, SameSite=Lax), minted only
  once the plan was accepted. Stored only as sha256("seated browser v1:" +
  key + ":" + plan id).
- **The guests' link key (`share`, 128 random bits) is stored as it is**:
  the host has to be able to show the link again. It opens the chart to
  read and nothing else; `relink` replaces it and the old one stops at
  once. The page sends it in the **`X-Seated-Link` header**, never in a URL
  (so it is in no request log), and takes it out of the address bar as
  soon as it is read (`#see`); the phone keeps it in `seated-see-v1` so the
  chart opens again.
- **The same 404, word for word**, for an unknown id, a malformed one, one
  that expired, one that is not yours and a wrong link key.
- **Expiry on read: 120 days** after the last change: the read that finds
  it deletes it. No timer.
- `mine/<owner tag>` - a signed-in host's list.

### Privacy, said plainly

First names, households and seats; nothing else, held in code. **No email
address, phone number or address is ever asked for.** Anyone holding the
guests' link can read who sits where - that is what it is for, and the
host sends it themselves. Wishes stay with the host. The page does not
claim more.

### Limits (per instance, in memory: they slow a script, not a determined one)

10 new plans per address an hour; 30 distinct wrong ids or links per
address in 15 minutes; 900 writes per address and 400 per plan in 10
minutes; 40 "Seat everyone" per plan in 10 minutes (it is the one costly
action); bodies 32 KB.

## Signed in (free): the host's other phone

`POST /api/p/:id/keep` (host only) writes `host.owner` = an HMAC of the
account id AND the plan id ("seated host v1") and adds the plan to
`mine/<tag>` (an HMAC of the account id, "seated owner v1"; 30 kept).
Signed in on another phone, that account is the host. The guests' link is
never tied to an account.

## Offline

`public/sw.js` (network first, this app's own files only, never `api/`)
plus the last copy in `seated-last-v1`: once loaded, the chart opens with
no signal. **A change needs the network and is not queued** - the ribbon
says so. An open plan or chart re-reads every 8 seconds while visible
(`?since=` answers `{same: true}` when nothing moved).

## The look

The lab's house style (`public/app.css` opens with the rules): a pure white
page (true black in the dark theme), hairlines, system fonts, one accent -
a wine red, `#780444` (`#ffb0d0` in the dark theme), which is also the lab
card's first colour. On phones a floating pill (Chart, Guests, Wishes,
More); from 900px the same in the header and the tables two to a row; a
guest's view has no navigation at all. Sheets are bottom sheets on phones
and dialogs from 900px. One moment of motion, inside
`prefers-reduced-motion: no-preference`: the tick lands when the last wish
is met (`.fin.just .bow`). **No style attribute anywhere**: a seat is placed
by SVG attributes (`cx`, `cy`, `x`, `y`, `transform`), and its state is a
class (`empty`, `bad`, `sel`, `me`). A seat is an SVG group with
`role="button"`, a tab stop, and Enter / Space; each has a 54-unit target
behind a 44-unit circle.

**The lab card's colours** are that wine red and a candle amber, `#780444`
and `#b4600c`: 20+ in CIE Lab from every card whose own test demands 20,
and the farthest free colour in each one's hue from the rest - 14.1 (Jars)
and 14.5 (Zoned) from their nearest neighbours. Seated's test holds 14+
against the cards that existed when it dropped and asks nothing of later
ones. The emoji is the chair.

## Local run and tests

```
npm run dev     # memory store, at http://localhost:8192/seated/
npm test        # the rules first, then end to end over HTTP under a /seated mount
```

`SEATED_MEMORY=1` **throws on Cloud Run**. There is no fake-AI switch
because there is no AI. `npm test` runs with
`REQUIRE_VERIFIED_FOR_FREE_AI=0` like every lab app. `test/run.js` (31
tests): text; ids and the link; which seat is next to which and where each
is drawn; details and tables; the pasted list; guests; a seat; wishes;
households; "Seat everyone"; find your seat; what each side is shown;
expiry and patches; no clock and no dice; the example; storage; contrast
and the lab card; the page's promises; the copy and the switches; and over
HTTP: signed out, cross-site writes, starting, a whole dinner, the guests'
link opening nothing else, many taps at once, host-only changes, the same
404 and expiry, the limiters, hostile input, the account on a second
phone, and what the store holds.

The shared files (`lib/identity.js`, `identity-store.js`, `byok.js`,
`stripe.js`, `webauthn.js`; `public/passkey-client.js`, `verify-banner.js`)
are synced copies - edit them in `eriks-projects/shared/`. `public/qr.js`
is the lab's vendored encoder (Handback's copy, renamed `SeatedQR`).

## Routes

Public: `GET /api/health`, `/healthz`, `/api/me`, `/sw.js`, the page. No
account: `POST /api/plans`; the host: `GET /api/p/:id` (`?since=t`), `POST
/api/p/:id/act`, `DELETE /api/p/:id`; the guests' link (the
`X-Seated-Link` header): `GET /api/s/:id` - and nothing to write to.
Signed in: `GET /api/mine`, `POST /api/p/:id/keep`, `DELETE
/api/mine/:id`. The shared account at `/api/auth`.

## Not built, on purpose

- Sending anything: no email, no text, no push. The host sends the link.
- RSVPs, meal choices, allergies, plus-ones: a guest list here is who is
  coming, already decided. (Allergies would be health details about named
  people on a link anyone can forward.)
- A guest ever seeing a wish, or a wish written by a guest.
- Dragging: two taps work with a thumb, a mouse and a keyboard alike.
- Free-form rooms: tables are not placed on a floor plan; odd shapes
  (U-shaped, a head table on one side only).
- "Near the kitchen", "needs the end seat", high chairs: put that guest
  where they need to be and lock them.
- A second host beyond the same account on another phone.
- Queued offline changes; an undo beyond moving someone back.
- Any model call.

## Security

A script CSP on every page; no inline `<script>`, `on*=` or `style=`;
clicks by one `data-act` listener. Every non-GET `/api/*` outside the
shared account refuses another site's request (403) and a body that is not
JSON (415). Every name is untrusted: cleaned in the core, escaped on
render. `Referrer-Policy: no-referrer` and `noindex` on the plan APIs. Only
the app's own errors reach the page in their words. Ids are checked
against their shape before they are ever used as a key, and a new plan
takes nothing from the page but names, tables and pairs (a posted `host`,
`share`, `v` or `rules` is ignored - tested).

## Commit and PR conventions

Never put a Claude session link in anything pushed to GitHub. See the repo
root CLAUDE.md.
