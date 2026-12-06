# For Claude: Chit

Gift cards for a shop with no gift card system: sell one from a phone, find
it by its code, take a bit off it at a time, and always know - to the cent -
what the shop still owes.

Built 2026-12-06 as drop #82. A **business** app by kind (Envelope, the day
before, was an everyday drop), so the next regular drop is an everyday one.
No holiday that day, the ideas inbox was empty, and Friction had nothing
spiking; its rising problems were either already built (Handback, Shred) or
not small-shop problems. This one comes from the calendar instead: December
is when small shops sell most of their gift cards.

## Why it exists

A café, a bookshop, a salon or a market stall sells gift cards as paper
certificates from a pad. The record is a notebook by the till. In January
someone comes in with "I think there's fifteen dollars left on this", two
members of staff disagree, and the owner has no idea how much the shop owes
in total - which is real money already taken. A point-of-sale system with
gift cards costs a monthly fee and a card reader; many small shops have
neither.

Chit is the pad, the notebook and the sum at the bottom of it.

It is **not a repeat** of Tally (closing the day's card sales), Stroll (a
shop-local stamp passport), Doorbuster (will a deal make money), Tipout (a
tip pool), Aisle (counting stock), Rush (preorders) or Kindly (what to give
people). None of them holds a balance that is spent down.

## What it does

- **A book in a minute, no sign-in** (`#new`): your first name, the shop's
  name and the line printed on every card (a usual one is offered).
- **Till**: two big buttons. **Sell a card** - $10 / $25 / $50 / $100 or
  any amount from $1 to $500, how they paid (cash / card / other), optional
  To, From and a message. The card gets a code (`K7QF-M2XD`), a link of its
  own and a QR code; print it (only the card prints) or share the link.
  **Take a card** - type the code, see what is left, take what they are
  spending ("All $18.75" is one tap), and a tick says what was taken and
  what is left, with "take it back" beside it. The owner also sees today's
  till line and the latest movements.
- **Scanning**: a card's QR is its own link. Opened on a phone that runs
  that shop's book or till it opens the card at the counter, ready to take;
  anywhere else it is the holder's view. No camera permission is asked for:
  the phone's own camera app does the scanning.
- **Cards** (the owner's): every card, searched by code or name, filtered
  With money on / Spent / Cancelled / All. A card's sheet has every
  movement with who made it, print, share, names and message, **Cancel**
  (with a reason) and un-cancel.
- **Owed** (the owner's): "You owe, in goods: $288.76", the line
  **sold = spent + cancelled + still owed**, the till **day by day** ("2
  cards sold for $75 ($50 cash, $25 card). $9.99 paid with gift cards.") to
  check against the till's own report, the five cards longest unspent, and
  two CSVs: the cards, and every movement with the balance after it.
- **More**: the till link (copy, share, QR, replace), the details, delete.
- **The till's link** (`#till=<book>.<key>`): staff sell, find by code and
  take, under a first name the phone asks for once. They never see the
  list of cards, what is owed, the CSV, or a cancel button.
- **A card's own link** (`#c=<book>.<code>`): whoever holds it sees the
  shop, what is left, the code and QR to show at the till, and what has
  happened on it (amounts and days only). Read-only.
- **See a shop mid-December** (`#try`): Tidewater Books at 2:30 pm on
  Sunday December 6 - ten cards sold for $405, $66.24 spent, one cancelled,
  $288.76 owed across eight cards - as Nora the owner or Eli at the till.
  The same code and rules, in memory only.

**Where it lives:** `challenge/apps/chit`, served at
`challenge.strongtechnicalconsulting.com/chit/`, data in `chit_*`
collections of the lab's `challenge` database. See `challenge/CLAUDE.md`.
Every browser URL is relative to `BASE`; keep it that way.

## No model, and no payment

**No model is called anywhere in Chit**, and the page claims none (tested:
the server has no client, `package.json` has no SDK). **Chit takes no
payment either**: it records that a card was sold and how the buyer paid;
the shop's own till takes the money. The page says so wherever a sale is
made. Do not add a checkout to it - that is a different product with
different duties. The shared account is mounted only so the owner can open
a book on a second phone.

## The rules: `public/chit-core.js`

One UMD rules file, run three times (the page, the server, the tests). **No
clock and no dice**: `now`, every code and every link key are handed in
(tested by reading the source).

- **Money is whole cents.** `cents()` reads what was typed ("12.50",
  "$12.5", 12.5) exactly, by its digits, and refuses a third decimal; `usd`
  writes `$25` or `$12.50`. Nothing multiplies or divides an amount, so
  nothing is rounded.
- **The identity: sold = spent + cancelled + still owed**, for every book
  (`summary`; tested on 300 made-up histories, and the days add up to the
  book). Nothing derived is stored: status, totals and each day's line are
  worked out on every read.
- **A code** is eight characters from 32 with no 0, 1, I or O (about a
  million million), drawn by the server. `normCode` forgives spaces, dashes
  and lower case and never guesses at a wrong character.
- **Selling** (`sell`): $1 to $500, a first name and message if they like.
- **One door for a card** (`actCard`), returning the whole new card or the
  same object when nothing changes:
  - `use` - never more than is left; the refusal (409 `short`) says "take
    $31.25 here and the other $8.75 another way". It carries an id for the
    tap (`n`): **the same tap sent twice takes once**.
  - `undo` - takes back the LAST redemption only: the till for 15 minutes,
    the owner any time; once.
  - `void` (a reason is required), `restore` (puts back exactly what was
    on it), `edit` (names and message) - **the owner's alone**
    (`OWNER_ONLY`, a 403 for the till).
  - A card holds 60 movements, then says to sell a new one for what is left.
- **Text.** Every text field passes `refuse`: an email address, a link,
  seven digits in a row (so a phone or payment card number), markup -
  refused with a reason, never quietly changed.
- **Days are the shop's own**: the book keeps an IANA time zone (the
  starter's phone's; "use this phone's" under Details), so a sale at 11 pm
  belongs to that evening. An unknown zone is UTC.
- **What each side is shown** (`cardView`, `bookView`): the shop sees who
  did what; a holder sees amounts and days - never a name from the till,
  how it was paid for, why it was cancelled or a tap's id. Nobody is sent a
  key hash; only the owner is sent the till link's key.
- **The CSV** defuses a cell that starts like a formula (a minus amount
  included) and quotes commas and quotes.

## Cards never expire - and what that does and does not mean

Chit has **no expiry at all**, and says why (`NO_EXPIRY`): United States
federal law gives a gift card at least five years and some states allow no
expiry, so there is no setting to get wrong. That sentence is the only
legal statement the page makes; `NOT_ADVICE` says the rest plainly - what a
shop must do with gift card money (unclaimed property, cash-out of small
balances) differs by state and is not this app's to decide. Both were
written from general knowledge, **not checked against a named source**: if
one is challenged, change the sentence, do not add a citation nobody read.
The line printed on a card (`TERMS`) is the owner's to edit.

One honest limit: **a book is kept three years (1,100 days) after its last
change** - any sale or movement is a change - and the page says so beside
"download the spreadsheet before then". "Never expire" is the shop's
promise; the CSV is how it keeps it past this app.

## The data (no account)

- `books/<id>` - `{shop, terms, tz, v, n, share, host: {name, keyHash,
  owner?}, createdAt, updatedAt}`. `n` counts cards sold (at most 1,000);
  `v` moves whenever anything in the book does.
- `cards/<book id>_<code>` - `{book, code, amt, bal, pay, at, by, to?,
  from?, msg?, void?: {at, by, why, c}, moves: [{t, c, at, by, n?}]}`. One
  document a card, listed by `book ==` (single-field, no index to make).
- **Every movement is a transaction on its card** (`cardRoute`), so twenty
  tills taking $5 from a $50 card serve exactly ten and never overdraw it
  (tested, with the unsafe version beside it to show the difference).
- **A sale reserves its place first**: one transaction on the book checks
  the till's key is still good, the count is under 1,000, and bumps `n` and
  `v`; then the card is created under a fresh code (a clash draws again).
  A sale refused for a plain reason reserves nothing.
- **After a movement the book is touched** (`touchBook`: `v` + 1 and
  `updatedAt`), which is how the owner's page knows to read again
  (`?since=<v>` answers from the book document alone) and why a book in use
  never ages out. It is a second write, not in the card's transaction: if
  it fails it is logged and the owner's page lags until the next change.
- **The owner's browser is known by `chit_k`**, an HttpOnly cookie (22
  random characters, `Path` = the app's base, SameSite=Lax), minted only
  once the book was accepted. Stored only as sha256("chit browser v1:" +
  key + ":" + book id).
- **The till link's key (`share`, 128 random bits) is stored as it is**
  (the owner has to show the link again) and travels in the
  **`X-Chit-Link` header**; a card's code travels in **`X-Chit-Card`**.
  Both come out of the address bar as soon as they are read. `relink`
  replaces the till key and the old one stops at once.
- **A code is stored as it is**: it is the shop's own voucher number.
  Whoever holds a code (or its link) can show it at the till - it is a
  bearer card, like the paper one, and the page says so.
- **The same 404, word for word**, for an unknown book id, a malformed one,
  an expired one, one that is not yours and a wrong till key; and one
  sentence of its own for every way a card's link can be wrong.
- **Expiry on read**: the read that finds a book past its day deletes it
  and its cards. No timer. Deleting a book deletes its cards.
- `mine/<owner tag>` - a signed-in owner's books.

### Privacy, said plainly

The shop's name; first names of staff (typed at the till); on a card, an
optional To, From and a short message. **No customer email, phone number or
address is ever asked for, and no payment card is ever seen.** Nothing is
sent to anyone: the shop prints or sends a card itself.

### Limits (per instance, in memory: they slow a script, not a determined one)

10 new books per address an hour; **30 distinct wrong ids, links or codes
per address in 15 minutes**, then even the right one waits (the same wrong
code typed twice is one slip); 900 writes per address and 600 per book in
10 minutes; 300 cards sold per book an hour; 30 whole-book downloads per
book in 10 minutes; bodies 16 KB.

## Signed in (free): your other phone

`POST /api/b/:id/keep` (owner only) writes `host.owner` = an HMAC of the
account id AND the book id ("chit host v1") and adds the book to
`mine/<tag>` (an HMAC of the account id, "chit owner v1"; 30 kept). The
page nudges an owner to do this: a book that lives on one phone is lost
with it.

## Offline

`public/sw.js` keeps the app's own files (network first, never `api/`).
That is all: **no balance is ever kept on the phone** and nothing is queued
- a till must never take money on an old balance. Offline, the page says
selling and taking need a signal. The owner's page re-reads every 8
seconds while visible, a till every 30, a holder's card every 15.

## The look

The lab's house style (`public/app.css` opens with the rules): white page,
hairlines, system fonts, one accent - a claret, `#700014` (`#ffb0bc` in the
dark theme), the lab card's first colour. On phones a floating pill (Till,
Cards, Owed, More; a till sees only Till and More); from 900px the same in
the header. The gift card is the one thing drawn as a thing (`.gc`). One
moment of motion, inside `prefers-reduced-motion: no-preference`: the tick
lands when money comes off a card. **No style attribute anywhere.**

**The lab card's colours** are holly's: a claret and a dark leaf green,
`#700014` and `#1c3400`: 20+ in CIE Lab from every card whose own test
demands 20, and 15.3 (Aisle) and 15.6 (Tally) from their nearest
neighbours. The emoji is the credit card.

## Local run and tests

```
npm run dev     # memory store, at http://localhost:8195/chit/
npm test        # the rules first, then end to end over HTTP under a /chit mount
```

`CHIT_MEMORY=1` **throws on Cloud Run**. There is no fake-AI switch because
there is no AI. `test/run.js` (38 tests): text; money; codes and links;
days; what a book and a sale may hold; selling; taking; the sixty-movement
limit; taking it back; cancelling; the identity on 300 books; a day's till
line; the longest unspent and the latest; what each side is shown; the
spreadsheets; the words to send; the book's own changes; no clock and no
dice; the example; storage; contrast and the lab card; the page's
promises; the copy and the switches; and over HTTP: signed out, cross-site
writes, starting, a whole day, what the till link may not do, the owner's
changes, a card's own link, many tills at once, strangers, the same 404
and expiry, the thousand-card limit, the limiters, hostile input, the
account on a second phone, and what the store holds.

The shared files (`lib/identity.js`, `identity-store.js`, `byok.js`,
`stripe.js`, `webauthn.js`; `public/passkey-client.js`, `verify-banner.js`)
are synced copies - edit them in `eriks-projects/shared/`. `public/qr.js`
is the lab's vendored encoder (Envelope's copy, renamed `ChitQR`).

## Routes

Public: `GET /api/health`, `/healthz`, `/api/me`, `/sw.js`, the page. No
account: `POST /api/books`. The owner: `GET /api/b/:id` (`?since=v`),
`GET /api/b/:id/export`, `POST /api/b/:id/act`, `DELETE /api/b/:id`. The
counter, for the owner under `/api/b/:id` and the till link under
`/api/t/:id` (the `X-Chit-Link` header): `POST .../sell`, `.../find`,
`.../card`; and `GET /api/t/:id`. A holder: `GET /api/c/:id` (the
`X-Chit-Card` header). Signed in: `GET /api/mine`, `POST /api/b/:id/keep`,
`DELETE /api/mine/:id`. The shared account at `/api/auth`.

## Not built, on purpose

- Taking payment, or anything that touches a payment card.
- Adding money to a card (a "reload"): sell another card.
- An expiry date, a fee on an unused card, or cash-out rules by state.
- Sending anything: no email, no text, no push. The shop prints or shares.
- A camera scanner inside the page (the phone's camera opens the link).
- A PIN on a card on top of its code; a card is a bearer card.
- Per-person till links, or a till that sees the list. One link, replaced
  when someone leaves; every movement carries a first name.
- Queued offline redemptions - they are how a card gets spent twice.
- Any currency but dollars.
- Any model call.

## Security

A script CSP on every page; no inline `<script>`, `on*=` or `style=`;
clicks by one `data-act` listener. Every non-GET `/api/*` outside the
shared account refuses another site's request (403) and a body that is not
JSON (415). Every name is untrusted: cleaned or refused in the core,
escaped on render. `Referrer-Policy: no-referrer`, `no-store` and
`noindex` on the book and card APIs. Only the app's own errors reach the
page in their words. Ids and codes are checked against their shape before
they are ever used as a key, and a new book takes nothing from the page but
a name and the details (a posted `host`, `share`, `v`, `n` or `cards` is
ignored - tested). The till's role is re-checked inside the sale's
transaction, so a replaced link cannot finish a sale it started.

## Commit and PR conventions

Never put a Claude session link in anything pushed to GitHub. See the repo
root CLAUDE.md.
