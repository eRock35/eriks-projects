# For Claude: Aisle

Count the whole shop in an afternoon: every phone takes a section, counts
are checked against the books, and what's off gets counted again.

Built 2026-11-30 as drop #76. A **business** app by kind (Champ, the day
before, was an everyday drop), so the next regular drop is an everyday one.
No holiday that day, the ideas inbox was empty, and Friction had no spiking
or rising problem (its strongest five are all already lab apps), so the
idea came from the calendar: December is when small shops count their stock.

## Why it exists

A small shop has to count everything it holds at year end - for the tax
return, the insurer, and to find out what walked out the door. It is done
with clipboards and a printed spreadsheet: someone reads, someone tallies,
somebody keys it all in afterwards, and nobody knows which numbers were
miscounted until the totals look wrong in January. Proper stock-count
practice is well known (count blind, recount what differs, a second pair of
eyes) and almost never followed, because paper makes it slow. Aisle makes
the proper way the easy way.

It is **not a repeat** of Tally (closes the day's cash), Shelflife (food at
home), Whichbox (moving boxes), Sorted (decluttering) or Doorbuster (a
deal's break-even). It runs ONE physical stock count.

## What it does

- **A count in a minute, no sign-in** (`#new`): the organizer's first name,
  the count's name, blind or not (default blind), and the stock list pasted
  from a spreadsheet - optional, items can be added later.
- **The list** (`parseList`): one item to a line - name, number on the
  books, unit cost - split by tabs, semicolons or commas (quoted fields
  work). Both numbers are optional; a code may come first; a first row of
  column names is skipped; a line starting with `#`, ending with `:` or in
  `[brackets]` names the section for the lines under it. A line it cannot
  read is left out and the page says which and why before anything is sent.
- **One link** (`#join=CODE`, the six-character code, or the QR square): a
  first name and you are counting.
- **Count**: a section picker, a search box, and three lists - To count,
  Again, Done. Each row is a stepper (-, a number box, +). **A first count
  saves itself** (800 ms after the last tap). **A second count is typed
  from empty and saved with a tap**, so a number passed through on the way
  up can never settle an item by accident.
- **Sections**: how far along each is, who has it ("Take it" only tells
  everyone it's covered - anyone can still count anywhere).
- **Check**: for the organizer, the report - counted, how many differ, stock
  on the shelves at cost, short and over, shrink, every difference biggest
  money first, things found that were not on the list, the CSV, Print, Close
  the count. For a counter: progress, what needs counting again, and who
  has counted how many.
- **More**: the link, how this one runs, details, phones, delete or leave.
- **See one half-counted** (`#try`): Juniper Gift Shop, 19 items in three
  sections with 13 counted, as Sam (a counter with the Back room) or as Ana
  (the organizer). The same code and the same rules, in memory only.

**Where it lives:** `challenge/apps/aisle`, served at
`challenge.strongtechnicalconsulting.com/aisle/`, data in `aisle_*`
collections of the lab's `challenge` database. See `challenge/CLAUDE.md`.
Every browser URL is relative to `BASE`; keep it that way.

## No model

**No model is called anywhere in Aisle**, and the page claims none (tested:
the server has no client, `package.json` has no SDK). Reading a pasted list
is a rule (`parseList`), and a count is arithmetic. The shared account is
mounted only so an organizer can open their count on a second phone.

## The rules: `public/aisle-core.js`

One UMD rules file, run three times (the page, the server, the tests). **No
clock and no dice**: `now` and the dice for every new id are handed in
(tested by reading the source). A new id is never one already in use.

- **When an item is done** (`state`): `todo`; `match` (the count is what the
  books say - done); `recount` (one count, not what the books say); `diff`
  (two counts agree and differ from the books - done); `split` (two counts
  disagree and neither is the books); `counted` (no number on the books:
  one count is enough - done); `found` (a counter added it - done); `set`
  (the organizer settled it - done). A counter is told only `todo`, `again`
  or `done` (`coarse`).
- **Who may count** (`count`): nobody has - this is the first count. Only
  you have - this replaces yours (a slip of the thumb), unless `again`,
  which makes it the second count (a one-person shop). Somebody else has
  and it is not done - this is the second count. Two disagree - this
  replaces the second, and if it agrees with either, they are the pair.
  **Done is done**: only the organizer settles (`settle`) or clears
  (`reopen`). A closed count takes nothing.
- **A count carries the phone's own stamp `n`**, so the same count sent
  twice (a retry after no signal) changes nothing. Without it a retried
  second count would confirm itself.
- **Blind by default** (`view`): a counter is NEVER sent a cost; in a blind
  count never what the books say nor anybody else's number, only their own.
  Nobody is sent a key hash or a tag - only the organizer gets the phones'
  tags, to remove one. What still shows in a blind count: that an item
  needs counting again (so a count differed from the books, without saying
  by how much), and the first names beside counts.
- **One door for the organizer** (`act`): `details`, `additems`, `item`
  (edit, move, give or take away the book number and cost), `delitem`,
  `addsec`, `rensec`, `delsec` (empty only), `free`, `settle`, `reopen`,
  `close`, `open`, `kick`.
- **One door for anyone** (`me`): `take` and `drop` a section, `found` (an
  item not on the list, with its count).
- **The report** (`report`, from the document or the organizer's view):
  `stock` is units counted times cost over every counted item with a cost;
  short, over and `shrinkPct` are over the counted items that have BOTH a
  book number and a cost. Money is whole cents throughout.
- **The CSV** (`csv`): one row an item; a cell a spreadsheet would run as a
  formula (`=`, `+`, `-`, `@`) is prefixed with `'`.
- **Text.** Every text field passes `refuse`: an email address, a link,
  markup - refused with a reason, never quietly changed. Seven digits in a
  row are refused in a title or a section (a phone number) but allowed in an
  item's own name and code (a barcode). A first name is letters only.

## The data (no account)

- `counts/<id>` - ONE versioned document: `{code, title, blind, v, closed,
  host: {name, keyHash, owner?}, members: {<tag>: {name, ts}}, secs:
  {<sid>: {name, ts, o, who?, whoName?}}, items: {<iid>: {n, s, o, ts, k?,
  b?, c?, f?}}, cn: {<iid>: {a, b, ok}}, createdAt, updatedAt}`. A count
  entry is `{q, by, tg, at, n?}`. At most 300 items, 24 sections and 40
  phones, so one document holds (about 100 KB at the limit).
- **Every change is decided on the current document inside a transaction**
  (`change()` in `server.js`, through the store's `transactKeys`), so twenty
  phones counting one item leave one first count and one second (tested).
  `POST /count` takes up to 60 counts and applies them in order in ONE
  write; one that is refused comes back in `refused` and the rest land.
  Firestore refuses a write to both `cn.<id>` and `cn.<id>.b` in one
  update, so the route folds them - keep that if the batch code changes.
- `mine/<owner tag>` - a signed-in organizer's list.
- **A browser is known by `aisle_k`**, an HttpOnly cookie (22 random
  characters, `Path` = the app's base, SameSite=Lax), minted only once a
  start or a join was accepted. Stored only as `tag` = sha256("aisle
  browser v1:" + key + ":" + count id). The organizer's tag is
  `host.keyHash` on every phone they use, so they are one counter.
- **The same 404, word for word**, for an unknown id, a malformed one, one
  that expired and one that is not yours.
- **Expiry on read: 30 days** after the last change. No timer.

### What the numbers are, said plainly

The figures are the owner's own numbers added up - units counted times the
cost they typed. The page says so and says to check before a tax form. It
values nothing by FIFO, LIFO or market; it is not an inventory system and
keeps no stock between counts.

### Limits (per instance, in memory: they slow a script, not a determined one)

10 new counts and 60 new phones per address an hour; 30 distinct wrong
codes or ids per address in 15 minutes; 3,000 writes per address and 1,200
per browser in 10 minutes (a stepper is tapped a lot); bodies 64 KB (a
pasted list is read to 40,000 characters).

## Offline: `aisle-queue-v1`

Stock rooms have no signal. `public/sw.js` keeps the app's own files
(network first, never `api/`); `aisle-last-v1` keeps the last copy of the
count; and **numbers counted with no signal are kept on the phone**
(`aisle-queue-v1`, the latest tap per item) and sent when the signal is
back - on the next poll, or the browser's `online` event. Everything else
(settling, adding items, taking a section) needs a signal and says so.
Inside a count each phone re-reads every 6 seconds while visible (`?since=`
answers `{same: true}` when nothing moved); what arrives while a number is
being typed or a sheet is open is drawn afterwards (`settle()` in `app.js`).

## Signed in (free): the organizer's other phone

`POST /api/c/:id/keep` (organizer only) writes `host.owner` = an HMAC of
the account id AND the count id ("aisle seat v1") and adds the count to
`mine/<tag>` ("aisle owner v1"; 30 kept). A counter's seat is never tied to
an account.

## The look

The lab's house style (`public/app.css` opens with the rules): a pure white
page (true black in the dark theme), hairlines, system fonts, one accent -
a stock-room green, `#00704a` where it carries text on white (`#7fe0b8` in
the dark theme), the lab card's `#008858` as the brand dot. On phones a
floating pill (Count, Sections, Check, More); from 900px the same in the
header. Sheets are bottom sheets on phones and dialogs from 900px. Motion
is only the soft transitions inside `prefers-reduced-motion:
no-preference`. No style attribute anywhere: a bar's width is a class
(`.p0`-`.p20`).

**The lab card's colours** are that green and a cardboard brown gone dark,
`#008858` and `#4c0400`, by Stroll's rule (no colour is 20+ in CIE Lab from
every card any more): 20+ from every card whose own test demands 20,
otherwise far from the rest - 16.3 and 18.9 from their nearest neighbours.
Aisle's test holds 16+ against the cards that existed when it dropped and
asks nothing of later ones.

## Local run and tests

```
npm run dev     # memory store, at http://localhost:8188/aisle/
npm test        # the rules first, then end to end over HTTP under an /aisle mount
```

`AISLE_MEMORY=1` **throws on Cloud Run**. There is no fake-AI switch
because there is no AI. `npm test` runs with
`REQUIRE_VERIFIED_FOR_FREE_AI=0` like every lab app. `test/run.js` (33
tests): text; codes and money; the pasted list; adding to the list; the
details; when an item is done; counting; the same count sent twice;
sections and found items; the organizer's door; what each phone is shown;
progress; the report; the CSV; the example; storage and the queue; no clock
or dice; contrast and the lab card; the page's promises; the copy and the
switches; and over HTTP: signed out, cross-site writes, starting and
joining, a whole count, a batch after no signal, many phones at once,
organizer-only changes, what a counter is never sent, the same 404 and
expiry, the limiters, hostile input, the account on a second phone, and
what the store holds.

The shared files (`lib/identity.js`, `identity-store.js`, `byok.js`,
`stripe.js`, `webauthn.js`; `public/passkey-client.js`, `verify-banner.js`)
are synced copies - edit them in `eriks-projects/shared/`. `public/qr.js`
is the lab's vendored encoder (Stroll's copy, renamed `AisleQR`).

## Routes

Public: `GET /api/health`, `/healthz`, `/api/me`, `/sw.js`, the page. No
account: `POST /api/counts`, `GET|POST /api/join/:code`, `GET /api/c/:id`
(`?since=t`), `POST /api/c/:id/count`, `POST /api/c/:id/me`, `DELETE
/api/c/:id/me`; organizer: `POST /api/c/:id/act`, `DELETE /api/c/:id`.
Signed in: `GET /api/mine`, `POST /api/c/:id/keep`, `DELETE
/api/mine/:id`. The shared account at `/api/auth`.

## Not built, on purpose

- Scanning a barcode with the camera (no browser API on an iPhone; the
  search box finds a code typed or pasted).
- Fractions: a count is a whole number (weigh-outs and cut lengths are
  counted in their smallest whole unit).
- Stock carried from one count to the next, purchase orders, a till
  integration, FIFO or LIFO valuation - it is one count, not an inventory
  system.
- Printed count sheets; a second organizer; pictures of items; reading a
  list from a photo (that would be a model call).
- Queued offline changes other than counts.
- Anything about a person beyond a first name; any model call.

## Security

A script CSP on every page; no inline `<script>`, `on*=` or `style=`;
clicks by one `data-act` listener. Every non-GET `/api/*` outside the
shared account refuses another site's request (403) and a body that is not
JSON (415). Every name is untrusted: cleaned in the core, escaped on
render. `Referrer-Policy: no-referrer` and `noindex` on the count APIs.
Only the app's own errors reach the page in their words. An item or section
id is checked against the document's own keys before it is ever used in a
dotted write (an id is `[a-z][a-z0-9]{5,24}`, so `__proto__` and `a.b` are
a 404 - tested).

## Commit and PR conventions

Never put a Claude session link in anything pushed to GitHub. See the repo
root CLAUDE.md.
