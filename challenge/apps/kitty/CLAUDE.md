# For Claude: Kitty

The petty cash tin, off the notebook. Money in, money out and counts are
written down in a few seconds on any phone; the first screen always says
what should be in the tin; a count says whether it is; and the book goes
to the bookkeeper as a spreadsheet.

Built 2026-12-28 as drop #106, the day's daily drop. A **business** app by
kind (Unspent, the day before, was an everyday one), so the next regular
drop is an everyday one. No holiday that day; nothing was spiking in
Friction; the ideas inbox was not read (the session had no Lab-data
token). The last week of the year on purpose: the tin gets counted and a
new book starts in January.

## Why it exists

Any small office, studio, shop or club has a cash tin: a float for milk,
stamps, a taxi, a window cleaner. The record is a notebook in the same
drawer, kept up by whoever remembers, and a handful of receipts. Nobody
knows what should be in the tin, so nobody can say whether what is in it
is right; when it is counted, the difference is a shrug. Accounts software
has a petty cash account, but nobody opens it to buy milk.

It is **not a repeat** of Tally (closing the day's card sales against the
payout), Tipout (splitting a tip pool), Doorbuster or Hike (pricing), Dibs
(splitting a bill), Jars (pocket money), Envelope (holiday tips), Unspent
(gift cards) or Odo (a mileage log - the same "log it, export it" shape, a
different record). Nothing else in the lab or the portfolio keeps a cash
float.

## What it does

- **Tin** (the first tab): "Should be in the tin $16.11", then what is
  worth knowing: "Under your low mark of $20.00. Time to top it up.",
  "Last counted 7 days ago by Dana: $2.50 short.", "Since then: 3 times
  out ($38.50)." Three buttons - **Money out**, **Money in**, **Count the
  tin** - and the latest five entries.
- **An entry**: how much, what for (needed when money goes out), and a
  first name or initials (remembered on the phone, `kitty-me-v1`). The
  time is filled in. More out than the book says is in the tin is refused
  in words: "Only $81.10 should be in the tin. If there is more, count it
  first."
- **A count**: type what is really there. "To the cent." or "$2.50 short.
  It's on the record." The book then carries on from what was counted.
- **Book**: every entry by day, newest first, each with the balance after
  it; totals in, out, found short and found over; "Download the
  spreadsheet"; Undo on the newest entry for 15 minutes.
- **More**: share with your staff (one link), the tin's name, money sign
  and low mark, start a new book (the balance is brought forward), the
  example, start again, what is kept.
- **See one** (`#try`, or the button): a made-up studio - a float, six
  spends, a count 2.50 short and a tin under its low mark.

**Where it lives:** `challenge/apps/kitty`, served at
`challenge.strongtechnicalconsulting.com/kitty/`, data in `kitty_*`
collections of the lab's `challenge` database. See `challenge/CLAUDE.md`.
Every browser URL is relative to `BASE`; keep it that way.

## No model

**No model is called anywhere in Kitty**, and the page claims none
(tested: the server has no client, `package.json` has no SDK). The shared
account is mounted at `/api/auth` only so the lab's one sign-in and its
confirm-your-email banner behave here as everywhere; nothing in the app
asks for it, and being signed in opens nothing (tested).

## What it must never claim

- **It is a cash book, not accounts software.** It holds no receipts,
  works out no tax, has no categories or ledger codes and posts nowhere.
  The page says so on the first screen and under "What this keeps"; the
  test refuses "compliant", "audit-proof", "tamper-proof", "tax-ready"
  and any tax authority's name.
- **It does not know who typed a name.** "Dana" is whatever was typed;
  there is no sign-in and no per-person key. The page says "it cannot
  tell who typed a name". So it must never be described as proof of who
  took money, and the page never uses the words for that (the test
  refuses them): a count that is short is "short", nothing more.
- **It does not say how long to keep records.** "For you and your
  accountant."
- **The time on an entry is when it was written down**, not when the
  money moved.

## The rules: `public/kitty-core.js`

One UMD rules file, run three times (the page, the server, the tests). **No
clock and no dice**: `now` and every id are handed in (tested by reading
the source). Turning a time into a date is the page's job (`stamp`).

- **Money is whole hundredths** (12.50 is `1250`), 1 to 1,000,000, read
  by its shape (`parseMoney`), never `parseFloat` - Unspent's code. Only
  a **count** may be 0 (`isCount`, `parseCount`): an empty tin is a
  finding. The sign (`cur`) is a label, one of four.
- **Text.** The book's name (60), what it was for (40), a name or
  initials (24). Each passes `refuse`: an email address, a link, seven
  digits in a row, `<` or `>` - refused with a reason.
- **An entry** is `{k, amt, what, by, at}`, id `e` and eight hex digits,
  1,500 to a book. `k` is `in`, `out` or `count`. `by` is always needed;
  `what` only for `out`.
- **`walk`** is the whole of the arithmetic: from the oldest entry, `in`
  adds, `out` takes away, and **a count replaces the balance with what
  was counted**, recording `diff` (counted less expected) against that
  count. So a count's difference never changes afterwards, and "found
  short" is the sum of the negative ones.
- **One door** (`act`):
  - `ent`: **`at` is the rules' `now`, never the page's, and always at
    least a millisecond after the entry before it** - so the book has
    one order whatever a phone's clock says (tested with twenty phones at
    once). **Money out is never more than the book says is in the tin**,
    to the cent, decided inside the server's transaction. The page picks
    the id, so the same tap twice writes once.
  - `unent`: **only the newest entry, and only within 15 minutes of its
    `at`, to the millisecond.** Anything else is a 400 that says to put
    it right with a new entry. This is what makes it a book and not a
    spreadsheet anyone can quietly edit - and because only the newest can
    go, a count's `diff` can never be changed from underneath it.
  - `carry`: a new book. Every entry is deleted and, if anything should
    be in the tin, one `in` entry "Brought forward" is written with the
    given id. Sent twice, done once.
  - `details`: name, sign, `low` (0 is "no mark").
  A change is `{set, del}` of dotted keys; the same thing twice writes
  nothing and the version does not move.
- **Nothing derived is stored**: the balance, each entry's balance after
  it, a count's difference, what has moved since the last count, the
  totals and `isLow` (under the mark, not at it; never for an empty
  book) - all from `plan(view, now)`.
- **The spreadsheet** (`csv`, `cell`): oldest first; In, Out and Counted
  each in their own column as plain numbers (no sign, no thousands
  comma), the difference, the running balance. A cell with a comma or a
  quote is quoted, and **a cell that starts with `=`, `+`, `-` or an
  at-sign gets a leading apostrophe** so a reason cannot run as a formula
  in a bookkeeper's spreadsheet (tested).

## The data

**Until it is put on a link, a book is only on the phone**
(`localStorage`, `kitty-list-v1`): the page applies the same `act`
itself. Nothing is sent - and then the times are that phone's.

**On a link**: `POST /api/lists` sends what the phone holds (cleaned by
`cleanList`: an entry keeps its own time, must have one, and cannot be
more than a day ahead; a book that pays out more than it holds is
refused; nothing else posted is read) and answers, once, with an id and a
key. From then on:

- `lists/<id>` - ONE versioned document: `{title, cur, low, v, share,
  ents: {<eid>: entry}, createdAt, updatedAt}`.
- **The link is `#l=<id>.<key>`.** The key (128 random bits) is stored as
  it is. The page reads it from the fragment, takes it out of the address
  bar at once, keeps it (`kitty-share-v1`) and sends it only in the
  **`X-Kitty-Link` header** - never in a URL, so it is in no log.
- **Whoever holds the link can read the book, write in it, start a new
  one and switch the link off.** One key: there is no read-only link and
  no owner key (see "Not built").
- **Every change is decided on the current document inside a
  transaction** (`transactKeys`).
- **The same 404, word for word**, for an unknown id, a malformed one, a
  wrong or missing key and a deleted book.
- **Expiry on read: 400 days** after the last change. No timer.
  Switching the link off deletes the document at once; each phone keeps
  its copy.
- The page re-reads a book on a link (`?since=<version>`) every 20
  seconds while it is showing, not while a sheet is open or on More; once
  a minute it redraws anyway, so "2 hours ago" moves and a spent Undo
  goes. An answer that arrives after the page has moved on is dropped
  (`if (state.share !== sh) return`), as in Returnable.
- **`clock`** (exported from `server.js`) is the server's one "now".

### Privacy, said plainly

A tin's name, sign and low mark; per entry an amount, a reason, a first
name or initials and a time. No email address, phone number or account
id, and nothing about who opened a book.

### Limits (per instance, in memory: they slow a script, not a determined one)

10 new books on a link per address an hour; 30 distinct wrong ids or keys
per address in 15 minutes (the same dead link asked for again is not
counted twice); 600 writes per address and 400 per book in 10 minutes;
bodies 256 KB (a full book is about 200 KB and fits in one request -
tested); 1,500 entries, then "start a new book".

## The look

The lab's house style (`public/app.css` opens with the rules): white page,
hairlines, system fonts, one accent - a cash-tin plum, `#2e1e3e`, for the
brand dot, links and the primary button (`#d9c8ec` in the dark theme).
Money in is green with a plus sign, money out has a minus sign, "Short"
is a red word and "Over" an amber one: never colour alone. On phones a
floating pill (Tin, Book, More); from 900px the same in the header. No
animation beyond colour transitions, all inside `prefers-reduced-motion:
no-preference`. **No style attribute anywhere.**

**The lab card's colours** are that plum and a vermilion, `#2e1e3e` and
`#da3c26`: 11.6 (11.61) from Cutoff and 11.7 (11.74) from Rep, and 20+
from every card whose own test demands 20. White text holds 15.31:1 and
4.51:1. This test pins 11.6. The rule needs Erik's decision: see
`challenge/CLAUDE.md` "Lab card colours". The emoji is the coin.

## Local run and tests

```
npm run dev     # memory store, at http://localhost:8214/kitty/
npm test        # the rules first, then end to end over HTTP under a /kitty mount
```

`KITTY_MEMORY=1` **throws on Cloud Run**. There is no fake-AI switch
because there is no AI. `test/run.js` (29 tests): text; ids and the link;
money; an entry; the door; a count; undo; a new book; the details; where
the tin stands; the spreadsheet; what the page is sent and expiry;
putting a held book on a link; no clock and no dice; the example;
contrast and the lab card; the page's promises; the copy and the
switches; and over HTTP: signed out, cross-site writes, putting a book on
a link, two phones on one book, many taps at once, the same 404, expiry,
the limiters, hostile input, the account, and what the store holds.

The shared files (`lib/identity.js`, `identity-store.js`, `byok.js`,
`stripe.js`, `webauthn.js`; `public/verify-banner.js`) are synced copies -
edit them in `eriks-projects/shared/`. The server, the store, the money
and the link half of the page follow Unspent; the 15-minute undo and the
spreadsheet follow Chilled.

## Routes

Public: `GET /api/health`, `/healthz`, the page. A book on a link (the
`X-Kitty-Link` header): `POST /api/lists`, `GET /api/l/:id`
(`?since=t`), `POST /api/l/:id/act`, `DELETE /api/l/:id`. The shared
account at `/api/auth`.

## Not built, on purpose

- **Receipts** (a photo per entry). A picture store is a bucket: new
  infrastructure, and Erik's call.
- **A read-only link** for the owner or bookkeeper, and **an owner key**
  so that staff could write entries but not start a new book or change
  the low mark. Chilled's two keys (`canOpen`) are the pattern; the
  spreadsheet covers the bookkeeper today.
- Categories, ledger codes, tax on an entry, or posting to accounts
  software. It would stop being a thing people fill in at the drawer.
- Counting by denomination (how many of each note and coin). A count
  sheet that adds up would be a nice next step and needs a currency's
  denominations, which the sign alone does not say.
- More than one tin in a book, or a float per person.
- Putting right an old entry in place. A new entry does it, on purpose.
- Alerts when the tin is low or a count is short: nothing is scheduled.
- Working with no signal from a cold start (no service worker).
- Any model call.

## Security

A script CSP on every page; no inline `<script>`, `on*=` or `style=`;
clicks by one `data-act` listener, forms by one `submit` listener. Every
non-GET `/api/*` outside the shared account refuses another site's request
(403) and a body that is not JSON (415). Every reason and name is
untrusted: cleaned in the core, escaped on render, and made safe again
for a spreadsheet. The spreadsheet is made in the browser and handed to
it as a download; nothing is uploaded. Ids and kinds are checked against
their shapes and lists before they are ever used (`__proto__` as an id
or a kind does nothing - tested). Money is checked as a whole number in
range at the door, on the server, inside the transaction; an entry's time
is the rules' and the server's, never the page's (a posted `at` on `ent`
is ignored - tested). `Referrer-Policy: no-referrer` and `noindex` on the
book APIs. Only the app's own errors reach the page in their words. A
book put on a link takes nothing from the page but its name, sign, low
mark and entries (a posted `share`, `v`, `id` or `createdAt` is ignored -
tested).

## Commit and PR conventions

Never put a Claude session link in anything pushed to GitHub. See the repo
root CLAUDE.md.
