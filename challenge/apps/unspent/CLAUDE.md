# For Claude: Unspent

The gift cards you were given: what is left on each, which run out soon,
and which to spend first. A household writes down each card - the shop,
the amount, who it was from, the date on the back - and takes off what it
spends; the page does the sums.

Built 2026-12-27 as drop #105, the day's daily drop. An **everyday** app by
kind (Chilled, the day before, was a business one), so the next regular
drop is a business one. No holiday that day; nothing was spiking in
Friction; the ideas inbox was not read (the session had no Lab-data
token). Two days after Christmas on purpose.

## Why it exists

The week after Christmas a household holds more gift cards than it will
all year: a bookshop from Gran, a coffee chain from a colleague, a cinema
voucher. They go in a drawer or the back of a wallet. Nobody remembers
whether the coffee one has four dollars or fourteen on it, the cinema one
runs out in the spring without anyone noticing, and there turn out to be
two for the same shop. The money was a present; losing it is a small,
common, entirely avoidable waste.

It is **not a repeat** of Chit (a *shop* selling and redeeming its own
gift cards), Takeback (return windows and refunds), Drip (subscriptions),
Whofrom (who gave which present, for thank-yous), Stashed (where presents
are hidden) or Jars (pocket money). Nothing else in the lab or the
portfolio keeps what a person holds on gift cards.

## What it does

- **Cards** (the first tab): one card - "Left to spend $88.75 on 4 cards
  · $21.25 spent so far" - then a line for each thing worth knowing:
  "Maple Books runs out in 12 days: $25.00 left.", "2 cards for Maple
  Books: $40.00 between them.", "Past its date: Harbor Sports ($50.00).
  Worth asking the shop.", "1 card has no date written down. Check the
  back." Then **To spend** (soonest to run out first), **Past their
  date** and **Used up**. Each row opens the card; "Spend" takes money
  off it.
- **Spending**: how much, and optionally on what; or "I spent all of it".
  More than is left is refused in words ("Only $12.50 is left on that
  card.").
- **A card's sheet**: change it, see what was spent from it, undo a
  spend, remove the card.
- **Spent**: every spend, newest first, each with Undo.
- **More**: share with your household (one link), the list's name and
  money sign ($, £, € or none), the example, start again, what is kept.
- **See one** (`#try`, or the button): a made-up household - six cards,
  one about to run out, two for one shop, one past its date, one used up.

**Where it lives:** `challenge/apps/unspent`, served at
`challenge.strongtechnicalconsulting.com/unspent/`, data in `unspent_*`
collections of the lab's `challenge` database. See `challenge/CLAUDE.md`.
Every browser URL is relative to `BASE`; keep it that way.

## No model

**No model is called anywhere in Unspent**, and the page claims none
(tested: the server has no client, `package.json` has no SDK). The shared
account is mounted at `/api/auth` only so the lab's one sign-in and its
confirm-your-email banner behave here as everywhere; nothing in the app
asks for it, and being signed in opens nothing (tested).

## What it must never take, and never claim

- **It holds never a card's number, PIN or barcode.** There is no field
  for one in the rules, the page or the store (tested by listing every
  input the page draws and by reading the rules' source), and `refuse`
  turns away seven digits in a row anywhere, so a number typed into the
  shop's name is a 400. This is the point of the design, not an
  omission: a list of card numbers and PINs on a shareable link would be
  a list of money anyone could spend. **Do not add a photo of the card, a
  barcode to show at the till or a "card number (optional)" box** without
  Erik deciding to hold that risk.
- **It does not know the real balance.** What is left is what was typed,
  less what was typed. The page says "the shop's till has the last word"
  and the test refuses "check your balance", "live balance" and
  "real-time".
- **It does not say what happens after the date.** Whether a card past
  its date is dead, extendable or protected by law differs by shop and
  country; the page says "ask", and calls such a card "past its date",
  never "expired and worthless". A past-date card can still be spent
  from, because some shops honour them.
- **It reminds nobody.** Nothing is pushed or scheduled; the test refuses
  "we'll remind" and "notify you". The first screen is the reminder.

## The rules: `public/unspent-core.js`

One UMD rules file, run three times (the page, the server, the tests). **No
clock and no dice**: `now`, today and every id are handed in (tested by
reading the source).

- **Money is whole hundredths** (12.50 is `1250`), 1 to 1,000,000
  (10,000.00), so nothing meets a floating-point fraction (tested: ten
  thousand lots of 0.10 are exactly 1,000.00). What is typed is read by
  its shape (`parseMoney`: digits, an optional point or comma and one or
  two more, an optional sign in front), never `parseFloat` (tested by
  reading the page). The door takes only a whole number: `'100'`, `1.5`
  and `[100]` are refused. The sign (`cur`) is only a label, one of four;
  there are no exchange rates and no per-card currency.
- **Dates.** A day is `"2027-03-31"`, checked against the calendar
  (`isDay`: leap years, month lengths, 2000 to 2099) and turned into a
  day count by arithmetic (`dayNo`, days-from-civil), so the rules never
  build a `Date`. **Today is the page's**: `plan(view, today)` is handed
  this phone's own calendar day (tested: the page uses `getFullYear()`,
  not the UTC date), because "runs out today" means the holder's today.
- **Text.** The list's name (60), a shop (30), who it was from (24), a
  spend's note (40). Each passes `refuse`: an email address, a link,
  seven digits in a row, `<` or `>` - refused with a reason.
- **A card** is `{shop, amount, from, exp, at}`, id `c` and eight hex
  digits, 60 to a list. `amount` is what was on it to begin with; `exp`
  is `''` or a day.
- **A spend** is `{c, amt, note, at}`, id `s` and eight hex digits, 400
  to a list, held beside the cards (not inside them) so each is one key
  to add and one to delete. **`at` is the rules' `now`, never the
  page's** - on a link, the server's.
- **One door** (`act`): `card` (add or change; **it cannot have started
  with less than has been spent from it**), `uncard` (the card and its
  spends go together), `spend` (**never more than is left, to the cent**;
  the same id twice takes it off once), `unspend`, `details` (name and
  sign). A change is `{set, del}` of dotted keys; the same thing twice
  writes nothing and the version does not move.
- **Nothing derived is stored**: what is left, what was spent, days to
  go and each card's `state` - `used` (nothing left, whatever its date),
  else `lapsed` (today is after the day on the card: **the day printed
  is its last good day**), else `soon` (30 days or fewer), else `ok` -
  all from `plan` on every read. Order: soon, ok, lapsed, used; inside
  each, the sooner date first and cards with no date after those with
  one. `left` (the big number) counts only `soon` and `ok`; a past-date
  card's money is `lost` and shown apart. `shops` names a shop held on
  two or more live cards (folded by case).

## The data

**Until it is put on a link, a list is only on the phone**
(`localStorage`, `unspent-list-v1`): the page applies the same `act`
itself. Nothing is sent.

**On a link**: `POST /api/lists` sends what the phone holds (cleaned by
`cleanList`: a spend must belong to a card that is there, and a card
cannot arrive overspent; nothing else posted is read) and answers, once,
with an id and a key. From then on:

- `lists/<id>` - ONE versioned document: `{title, cur, v, share, cards:
  {<cid>: card}, spends: {<sid>: spend}, createdAt, updatedAt}`.
- **The link is `#l=<id>.<key>`.** The key (128 random bits) is stored as
  it is. The page reads it from the fragment, takes it out of the address
  bar at once, keeps it (`unspent-share-v1`) and sends it only in the
  **`X-Unspent-Link` header** - never in a URL, so it is in no log.
- **Whoever holds the link can read and change the list, and switch the
  link off.** It is for the other adult in the household; the page says
  "not a group chat".
- **Every change is decided on the current document inside a
  transaction** (`transactKeys`), so two phones spending the last of one
  card at once cannot both land: one is told "Nothing is left on that
  card" (tested, and with twenty-six taps on a card with twenty-five
  left).
- **The same 404, word for word**, for an unknown id, a malformed one, a
  wrong or missing key and a deleted list.
- **Expiry on read: 400 days** after the last change - a gift card is
  often good for a year or more and may sit untouched for months. No
  timer. Switching the link off deletes the document at once; each phone
  keeps its copy.
- The page re-reads a list on a link (`?since=<version>`) every 20
  seconds while it is showing, not while a sheet is open or on More; once
  a minute it redraws anyway, so midnight moves "in 12 days" on. An
  answer that arrives after the page has moved on is dropped (`if
  (state.share !== sh) return`), as in Returnable.
- **`clock`** (exported from `server.js`) is the server's one "now".

### Privacy, said plainly

The list's name and sign; per card a shop, an amount, a first name and a
date; per spend an amount, a note and a time. No card number, no email
address, phone number or account id, and nothing about who opened a list.

### Limits (per instance, in memory: they slow a script, not a determined one)

10 new lists on a link per address an hour; 30 distinct wrong ids or keys
per address in 15 minutes (the same dead link asked for again is not
counted twice); 600 writes per address and 400 per list in 10 minutes;
bodies 64 KB (a full list is about 54 KB and fits in one request -
tested); 60 cards; 400 spends.

## The look

The lab's house style (`public/app.css` opens with the rules): white page,
hairlines, system fonts, one accent - an ink slate-blue, `#424866`, for
the brand dot, links and the primary button (`#c6cdea` in the dark
theme). "Runs out in 12 days" is amber and "Past its date" red, each a
phrase, never colour alone. On phones a floating pill (Cards, Spent,
More); from 900px the same in the header. No animation beyond colour
transitions, all inside `prefers-reduced-motion: no-preference`. **No
style attribute anywhere.** A card's row is two buttons side by side -
the words open it, "Spend" spends - not a button inside a button; each
Spend and Undo carries its shop for a screen reader.

**The lab card's colours** are that slate-blue and an orchid, `#424866`
and `#ae48d0`: 11.8 (11.83) from Yoink and 12.1 (12.06) from Inside Joke,
and 20+ from every card whose own test demands 20. White text holds
8.93:1 and 4.53:1. This test pins 11.8: after these two, the farthest
colour left on a 2-step grid was 11.74. The orchid is the card's second
colour only; on the page's pale accent tint it would not hold 4.5:1, so
the page's accent is the slate-blue. The rule needs Erik's decision: see
`challenge/CLAUDE.md` "Lab card colours". The emoji is the purse (the
credit card is Chit's).

## Local run and tests

```
npm run dev     # memory store, at http://localhost:8213/unspent/
npm test        # the rules first, then end to end over HTTP under a /unspent mount
```

`UNSPENT_MEMORY=1` **throws on Cloud Run**. There is no fake-AI switch
because there is no AI. `test/run.js` (27 tests): text; ids and the link;
money; dates; a card; the door; a spend; the details; where the cards
stand; what the page is sent and expiry; putting a held list on a link;
no clock and no dice; the example; contrast and the lab card; the page's
promises; the copy and the switches; and over HTTP: signed out,
cross-site writes, putting a list on a link, two phones on one list, many
taps at once, the same 404, expiry, the limiters, hostile input, the
account, and what the store holds.

The shared files (`lib/identity.js`, `identity-store.js`, `byok.js`,
`stripe.js`, `webauthn.js`; `public/verify-banner.js`) are synced copies -
edit them in `eriks-projects/shared/`. The server, the store, the link
half of the page and the HTTP tests follow Platter; whole-number money
follows Chilled's tenths.

## Routes

Public: `GET /api/health`, `/healthz`, the page. A list on a link (the
`X-Unspent-Link` header): `POST /api/lists`, `GET /api/l/:id`
(`?since=t`), `POST /api/l/:id/act`, `DELETE /api/l/:id`. The shared
account at `/api/auth`.

## Not built, on purpose

- **The card's number, PIN, barcode or a photo of it** (above).
- **Looking up a balance.** Every chain has its own page and none has a
  public interface for it; it would also need the number.
- **Reminders** before a card runs out. Nothing is scheduled in the lab;
  Overhead's push and its ten-minute tick are the pattern if Erik wants
  one, and it would be the natural next thing.
- Topping a card up, or a card whose balance was only ever checked, not
  known ("about $20"). Changing the starting amount is the workaround.
- Whose card it is, when a family shares a list. A `whose` field and a
  filter would do it.
- More than one currency in a list.
- Store credit, vouchers with conditions ("one free coffee") and loyalty
  points. A voucher worth a sum of money already fits.
- Selling or swapping a card nobody wants.
- "Where can I spend it near me": needs a place and a data source.
- Working with no signal from a cold start (no service worker). Once the
  page is open a list that is not on a link needs no network at all -
  which matters at a till in a basement shop.
- Any model call.

## Security

A script CSP on every page; no inline `<script>`, `on*=` or `style=`;
clicks by one `data-act` listener, forms by one `submit` listener. Every
non-GET `/api/*` outside the shared account refuses another site's request
(403) and a body that is not JSON (415). Every name and note is
untrusted: cleaned in the core, escaped on render. Ids are checked
against their shapes before they are ever used as a key (`__proto__` as a
card, a spend or a spend's card does nothing - tested). Money is checked
as a whole number in range at the door, on the server, inside the
transaction. `Referrer-Policy: no-referrer` and `noindex` on the list
APIs. Only the app's own errors reach the page in their words. A list put
on a link takes nothing from the page but its name, sign, cards and
spends (a posted `share`, `v`, `id`, `createdAt`, `number` or `pin` is
ignored - tested).

## Commit and PR conventions

Never put a Claude session link in anything pushed to GitHub. See the repo
root CLAUDE.md.
