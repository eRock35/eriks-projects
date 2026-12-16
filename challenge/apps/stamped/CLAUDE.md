# For Claude: Stamped

The Christmas card list. Who gets one, who is written, who is posted, how
many stamps are still to buy - and who has sent you one and not had yours.

Built 2026-12-16 as drop #93, the day's daily drop. An **everyday** app by
kind (Odo, the day before, was a business one), so the next regular drop
is a business one. No holiday that day. The ideas inbox was not read: the
session had no Lab-data token. The week before the last posting days on
purpose: it is when the list gets written, and when a card arrives from
someone who is not on it.

## Why it exists

The card list lives on the back of last year's envelope, or in one
person's head. Nobody remembers who has been done. Stamps run out at nine
at night. The cards for abroad go in the same pile as the rest and miss
their date. And every year a card arrives from somebody who was forgotten,
too late to send one back without it being obvious.

It is **not a repeat** of Kindly (the people who matter, their dates and
what to give them), Envelope (holiday tips: who to thank and how much),
Included, Yoink, Seated, Dozen, Perch, Carol or the drop before the last
(other December jobs), or Chit (a shop's own vouchers). Nothing else in
the lab or the portfolio keeps a list of cards to send. The Christmas
seeds in `challenge/CLAUDE.md` (a budget and list for what to give, secret
Santa, thank-you notes) are still free for the 25th - thank-you notes
especially would sit well beside this.

## What it does

- **List** (the first tab): a ring of how many are sent, the last posting
  day and the days left (if one was set), the stamps still to buy; "Add a
  name" and "Paste a list"; then every name by group (Family, Friends,
  Neighbours, Work, Everyone else), in name order, each with three ticks:
  **Written**, **Posted** ("Handed over" for a by-hand card) and **Got
  theirs**. The pencil changes a name or takes it off.
- **To do**: the stamps to buy (ordinary, for abroad, and how many go by
  hand and need none), then three lists with only the tick that matters
  on each: **"They sent one. You haven't."**, "To write" and "Written, to
  post" - abroad first in all of them.
- **Paste a list**: one name a line, a bullet or "1." taken off the
  front, the same name twice kept once, names already on the list left
  out, sixty at a time, all into one group.
- **More**: share with one other person; the list's name and the last
  posting day; "Copy what's left"; **"Next year"** (every tick comes off,
  every name stays); the example; start again; what is kept.
- **See one** (`#try`, or the button): a made-up household of eighteen
  names, part-way through. The same code and rules, in memory only.

**Where it lives:** `challenge/apps/stamped`, served at
`challenge.strongtechnicalconsulting.com/stamped/`, data in `stamped_*`
collections of the lab's `challenge` database. See `challenge/CLAUDE.md`.
Every browser URL is relative to `BASE`; keep it that way.

## No model

**No model is called anywhere in Stamped**, and the page claims none
(tested: the server has no client, `package.json` has no SDK). The shared
account is mounted at `/api/auth` only so the lab's one sign-in and its
confirm-your-email banner behave here as everywhere; nothing in the app
asks for it, and being signed in opens nothing (tested).

## Names, never an address

This is the rule that shapes the app. A card list wants to become an
address book, and an address book of other people is exactly what this
public, account-free lab should not hold. So:

- The only free text is a name as it goes on the envelope's front, a
  short note and the list's name. **A street address, a UK postcode or a
  US ZIP code in a name or a note is refused** with "No addresses - a name
  is all this needs. Your address book keeps where they live."
  (`looksLikeAddress`; tested with a dozen shapes, and with names that
  only look like one - "Number 14", "Flat 3", "St Mary's choir").
- It is a pattern, not a proof: an address written to dodge it gets in.
  The page never offers a place to put one, which is the real guard.
- The page never reads the phone's contacts (tested: no contacts API).
- The same refusals as every recent drop still apply: an email address, a
  link, seven digits in a row, `<` or `>`.

## What it must never claim

**It does not know any post office's last posting dates.** They change
every year and differ by country and by service; a date in the code would
be wrong, and wrong in the direction that costs someone a card. The user
looks theirs up and types the earliest; the page says so, and the rules
hold no date at all (tested).

## The rules: `public/stamped-core.js`

One UMD rules file, run three times (the page, the server, the tests). **No
clock and no dice**: `now`, today and every id are handed in (tested by
reading the source).

- **A card** is `{name, group, abroad, hand, note, w, p, g, at}`: one of
  five groups; `abroad` (post it earlier; a different stamp); `hand`
  (handed over: no stamp); and three ticks stored only when true - `w`
  written, `p` posted, `g` theirs arrived. An id is `c` and eight hex
  digits. Three hundred names to a list.
- **The ticks hang together** (`mark`): posting a card writes it;
  un-writing a card un-posts it; un-posting leaves it written; "got
  theirs" stands alone. `flagsOf` applies "posted means written" to
  anything read from a document too. An edit cannot set a tick.
- **One door** (`act`): `add` (the page chooses the id, so the same tap
  twice adds once), `bulk` (up to 60 names, all or none), `edit` (keeps
  the ticks and the place), `mark`, `del`, `reset` (next year),
  `details`. A change is `{set, del}` of dotted keys; the same thing
  twice writes nothing and the version does not move.
- **Nothing derived is stored**: the groups, the three to-do lists, the
  stamp counts, the ring, the days left - all from `plan(view, today)` on
  every read.
- **Stamps** = every card not yet posted that is not by hand, whether or
  not it is written; abroad counted apart. **Owe** = theirs has arrived
  and yours has not gone. Each to-do list is abroad first, then by name.
- **The last posting day** is optional (`''`); with none set there is no
  countdown and the card says "No last posting day set".

## The data

**Until it is shared, a list is only on the phone** (`localStorage`,
`stamped-list-v1`): the page applies the same `act` itself. Nothing is
sent.

**Shared**: `POST /api/lists` sends what the phone holds (cleaned by
`cleanList`; nothing else posted is read) and answers, once, with an id
and a key. From then on:

- `lists/<id>` - ONE versioned document: `{title, when, v, share, cards:
  {<cid>: card}, createdAt, updatedAt}`.
- **The link is `#l=<id>.<key>`.** The key (128 random bits) is stored as
  it is. The page reads it from the fragment, takes it out of the address
  bar at once, keeps it (`stamped-share-v1`) and sends it only in the
  **`X-Stamped-Link` header** - never in a URL, so it is in no log.
- **Whoever holds the link can read and change the list, and stop
  sharing.** It is for the two people writing the cards; there is no
  "owner". No cookie is set.
- **Every change is decided on the current document inside a
  transaction** (`transactKeys`), so twenty phones adding at once all land
  and twenty ticking the same card write once (tested).
- **The same 404, word for word**, for an unknown id, a malformed one, a
  wrong or missing key and a deleted list.
- **Expiry on read: 400 days** after the last change, so a list shared
  this December is still there next December (tested at a year). No
  timer. "Stop sharing" deletes the document at once; each phone keeps its
  own copy.
- The page re-reads a shared list (`?since=<version>`, answered `{same:
  true}` when nothing moved) every 8 seconds while it is showing.
- **`clock`** (exported from `server.js`) is the server's one "now".

### Privacy, said plainly

Names of the people you send cards to, a group, a note and three ticks.
No address of any kind, no email, no phone number, no account id, and
nothing about who opened a list. These are other people's names: that is
why the list stays on the phone by default and a shared one is reachable
only by its link.

### Limits (per instance, in memory: they slow a script, not a determined one)

10 new shared lists per address an hour; 30 distinct wrong ids or keys per
address in 15 minutes (the same dead link asked for again is not counted
twice); 600 writes per address and 400 per list in 10 minutes; bodies 128
KB (a full list of 300 names fits - tested); 300 names a list, 60 a paste.

## The look

The lab's house style (`public/app.css` opens with the rules): white page,
hairlines, system fonts, one accent - a sealing-wax brown, `#602e18`, for
the brand dot, the ring, links and the primary button (`#f2bca4` in the
dark theme). "Got theirs" lights in the accent, the other two ticks in
green, so the one that is about them reads apart from the two about you.
On phones a floating pill (List, To do, More); from 900px the same in the
header. One moment of motion, inside `prefers-reduced-motion:
no-preference`: the ring thumps when the last card is sent. **No style
attribute anywhere**: the ring is an SVG whose arc is an attribute.

The tick chips are class `mk`, **not `mark`**: the header's brand dot is
`.brand .mark`, and the first cut drew the dot as a chip (found in the
browser; the test now checks it).

**The lab card's colours** are that brown and an ink navy, `#602e18` and
`#00004e`. Like the drop before, they could not meet the rule's 14: they
are the farthest there were - 13.9 from Tally and 14.0 (13.98) from Tells
- and still 20+ from every card whose own test demands 20. White text
holds 11.04:1 and 18.92:1. The app's test pins 13.5. See
`challenge/CLAUDE.md` "Lab card colours": the rule is waiting on Erik.
The emoji is the postbox.

## Local run and tests

```
npm run dev     # memory store, at http://localhost:8202/stamped/
npm test        # the rules first, then end to end over HTTP under a /stamped mount
```

`STAMPED_MEMORY=1` **throws on Cloud Run**. There is no fake-AI switch
because there is no AI. `test/run.js` (29 tests): text; names and never
an address; days; ids and the link; a card; the three ticks; adding;
pasting; changing, removing, next year and details; where things stand;
what is left in words; what the page is sent and expiry; sharing a held
list; no clock and no dice; the example; contrast and the lab card; the
page's promises; the copy and the switches; and over HTTP: signed out,
cross-site writes, sharing (a full list included), two phones on one
list, many taps at once, the same 404, expiry, the limiters, hostile
input, the account, and what the store holds.

The shared files (`lib/identity.js`, `identity-store.js`, `byok.js`,
`stripe.js`, `webauthn.js`; `public/verify-banner.js`) are synced copies -
edit them in `eriks-projects/shared/`. The server, the store, the sharing
half of the page and the HTTP tests follow Included and the drops since.

## Routes

Public: `GET /api/health`, `/healthz`, the page. A shared list (the
`X-Stamped-Link` header): `POST /api/lists`, `GET /api/l/:id`
(`?since=t`), `POST /api/l/:id/act`, `DELETE /api/l/:id`. The shared
account at `/api/auth`.

## Not built, on purpose

- Addresses, labels to print, or an import from the phone's contacts
  (above). It never becomes an address book.
- Any last posting date (above).
- The price of stamps, or which stamp a card abroad needs.
- Who sent a card last year: "Next year" clears "got theirs" with the
  rest. Keeping it as "sent us one last year" would be a small, good
  addition - one more stored flag and a line under the name.
- Other occasions with their own lists (a wedding's thank-yous, a new
  address): rename the list and it works, but it is one list a phone.
- Reminders: nothing is pushed.
- Working with no signal from a cold start (no service worker). Once the
  page is open a list that is not shared needs no network at all.
- Any model call. "Write three lines for Grandad" would be the natural
  one, behind the lab's usual gates.

## Security

A script CSP on every page; no inline `<script>`, `on*=` or `style=`;
clicks by one `data-act` listener, forms by one `submit` listener. Every
non-GET `/api/*` outside the shared account refuses another site's request
(403) and a body that is not JSON (415). Every name and note is
untrusted: cleaned in the core, escaped on render. `Referrer-Policy:
no-referrer` and `noindex` on the list APIs. Only the app's own errors
reach the page in their words. Ids are checked against their shape before
they are ever used as a key, a tick is one of three letters and nothing
else, and a shared list takes nothing from the page but its name, its day
and its names (a posted `share`, `v`, `id` or `createdAt` is ignored -
tested).

## Commit and PR conventions

Never put a Claude session link in anything pushed to GitHub. See the repo
root CLAUDE.md.
