# For Claude: Returnable

"Can I return this?" - one answer at the till, whoever is behind it. A
small shop sets its returns policy once; at the counter a few taps say
what the customer has, and Returnable gives the answer, the rule behind
it, the last day it could come back and a line to say out loud. Each
answer can be logged in one tap, and the log shows what came back and why.

Built 2026-12-17 as drop #94, the day's daily drop. A **business** app by
kind (Stamped, the day before, was an everyday one), so the next regular
drop is an everyday one. No holiday that day; nothing was spiking or
rising in Friction; the ideas inbox was not read (the session had no
Lab-data token). The week before Christmas on purpose: the returns start
on the 26th.

## Why it exists

In a small shop the returns policy lives in the owner's head. The
part-timer on the till the week after Christmas gets asked forty times a
day, guesses, and guesses differently from the owner: one customer gets
cash back on an opened sale item with a gift receipt, the next is refused
an unopened one. The big chains solve this in the till software. A gift
shop with a card reader and a cash drawer has a laminated sign, if that.

It is **not a repeat** of Takeback, which is the customer's side (my own
return windows, and whether the refund landed). Nor of Doorbuster (a
shop's deals), Rush (preorders), or Tally and Stray (takings). Nothing else in the lab or the portfolio decides a return from a
shop's own rules or logs what came back.

## What it does

- **Check** (the first tab, the till): receipt / gift receipt / no
  receipt; the day it was bought (with "Today", "A week ago", "30 days
  ago"); opened or used, bought on sale, faulty. The answer redraws on
  every tap: **Refund to how they paid**, **Exchange or store credit**, or
  **No return**; every rule that applied; "Returns open until Friday,
  January 15 - 29 days left"; and a line to say. Then "Log it", with the
  value if they want to type it, and "Next customer".
- **Log**: the last seven days and all of it as three numbers each
  (refund, exchange or credit, no return) with what they were worth; the
  rules counted ("Why"); every answer a day at a time, each removable.
- **Policy**: the shop's name; the days (0 = no returns unless faulty);
  what a gift receipt, no receipt, an opened box and a sale item get; an
  optional holiday window (bought from / back until); the policy **in
  plain words** to copy for a sign, a receipt or a website; put the shop
  on a link; the example; clear the log; start again; what is kept.
- **First visit**: a landing screen, then the policy form
  ("Save and start checking"). The tabs appear once a policy is set.
- **See one** (`#try`, or the button): a made-up candle shop with a
  holiday window and three weeks of answers. The same code and rules, in
  memory only.

**Where it lives:** `challenge/apps/returnable`, served at
`challenge.strongtechnicalconsulting.com/returnable/`, data in
`returnable_*` collections of the lab's `challenge` database. See
`challenge/CLAUDE.md`. Every browser URL is relative to `BASE`; keep it
that way.

## No model

**No model is called anywhere in Returnable**, and the page claims none
(tested: the server has no client, `package.json` has no SDK). The shared
account is mounted at `/api/auth` only so the lab's one sign-in and its
confirm-your-email banner behave here as everywhere; nothing in the app
asks for it, and being signed in opens nothing (tested).

## What it must never claim

- **It applies the shop's own rules. It is not legal advice** and it does
  not know consumer law anywhere. The page says so on the first screen,
  under "What this keeps", and on every faulty answer ("Faulty goods are
  usually covered by law whatever a shop's policy says"). The rules file
  holds no statute, country or number of days anyone is owed (tested).
  Never "compliant", "guaranteed" or "your rights are".
- **Faulty is always put right**, whatever the window and the other rules
  say. That is the one answer the shop cannot configure, because a policy
  that refuses faulty goods is the one most likely to be unlawful. The
  answer says refund, repair or replacement and does not pick.
- **No receipt never gets money back** (`CHOICES.noReceipt` has no
  `full`): with no proof of what was paid, cash back is how return fraud
  works. If a shop asks for it, that is the list to change.

## The rules: `public/returnable-core.js`

One UMD rules file, run three times (the page, the server, the tests). **No
clock and no dice**: `now`, today and every id are handed in (tested by
reading the source).

- **Text.** One free-text field anywhere: the shop's name (60). It passes
  `refuse`: an email address, a link, seven digits in a row, `<` or `>` -
  refused with a reason, never quietly changed. **There is no field for a
  customer, an item or a note, on purpose** (tested from the page's
  inputs): a returns log with names in it is a liability a small shop
  does not need.
- **The policy** is `{days, noReceipt, gift, opened, sale, holFrom,
  holUntil}` on the document itself: `days` 0 to 365; each choice from its
  own short list (`CHOICES`); the holiday pair both set or both empty, in
  order, at most 120 days apart. `policyOf` reads a document and falls
  back to `DEFAULTS` for any damaged part. `ready` is true once a policy
  has been saved.
- **The decision** (`decide(policy, facts, today)`), facts being
  `{bought, receipt: yes|gift|none, opened, sale, faulty}`:
  faulty -> refund, nothing else asked. Else the last day is `bought +
  days`, or the holiday window's last day when it was bought inside the
  window and that is later (`deadline`); past it -> no return, and "late"
  is the whole answer. Else every rule that applies is named and **the
  most restrictive wins** (refund > exchange or credit > no). `bought` may
  be empty only with no receipt: the window cannot be checked and the
  no-receipt rule answers. A day up to **tomorrow** is accepted (a till
  may be a time zone ahead of the server). Only a real `true` switches a
  fact on.
- **A logged answer** is `{d, out, why: [rule ids], cents, at}`, id `e`
  and eight hex digits, 1,500 to a shop. `d` must be within a day of
  today when logged (sixty days back at most); a stored row keeps its day.
  Money is whole cents, parsed by pattern (`parseMoney`), never
  `parseFloat`; the door takes only a real whole number.
- **One door** (`act`): `policy` (with the name), `log` (the page chooses
  the id, so the same tap twice logs once), `unlog`, `clear`. A change is
  `{set, del}` of dotted keys; the same thing twice writes nothing and the
  version does not move.
- **Nothing derived is stored**: the tallies, the week, the reasons, the
  day groups, whether the holiday window is open - all from `plan(view,
  today)` on every read. `policyText` writes the sign.

## The data

**Until it is put on a link, a shop is only on the phone** (`localStorage`,
`returnable-list-v1`): the page applies the same `act` itself. Nothing is
sent. What is on the counter right now (`state.facts`) is never stored
anywhere.

**On a link**: `POST /api/lists` sends what the phone holds (cleaned by
`cleanList`; nothing else posted is read) and answers, once, with an id
and a key. From then on:

- `lists/<id>` - ONE versioned document: `{title, ready, days, noReceipt,
  gift, opened, sale, holFrom, holUntil, v, share, log: {<eid>: answer},
  createdAt, updatedAt}`.
- **The link is `#l=<id>.<key>`.** The key (128 random bits) is stored as
  it is. The page reads it from the fragment, takes it out of the address
  bar at once, keeps it (`returnable-share-v1`) and sends it only in the
  **`X-Returnable-Link` header** - never in a URL, so it is in no log.
- **Whoever holds the link can read and change the policy and the log,
  and switch the link off.** The page says so: "Anyone with it can read
  the policy and the log - and change them - so send it only to people who
  work the till". There is no till-only link; see "Not built".
- **Every change is decided on the current document inside a
  transaction** (`transactKeys`), so twenty tills logging at once all land
  and the same answer sent twenty times is in once (tested).
- **The same 404, word for word**, for an unknown id, a malformed one, a
  wrong or missing key and a deleted shop.
- **Expiry on read: 400 days** after the last change, so a shop that
  only uses it at Christmas finds it next Christmas. No timer. Switching
  the link off deletes the document at once; each device keeps its copy.
- The page re-reads a shop on a link (`?since=<version>`, answered
  `{same: true}` when nothing moved) every 20 seconds while it is showing.
  An answer that arrives after the page has moved on (the example was
  opened mid-request) is dropped: `if (state.share !== sh) return`. The
  older siblings built on this pattern (Included, Packed, Odo, Stamped) do
  not have that guard; it is a narrow race, found here in the browser run.
- **`clock`** (exported from `server.js`) is the server's one "now".

### Privacy, said plainly

A shop's name, its rules, and rows of day / answer / rules / value. No
customer, no item, no email address, phone number or account id, and
nothing about which device opened a shop.

### Limits (per instance, in memory: they slow a script, not a determined one)

10 new shops on a link per address an hour; 30 distinct wrong ids or keys
per address in 15 minutes (the same dead link asked for again is not
counted twice); 600 writes per address and 400 per shop in 10 minutes;
bodies 512 KB (a full log fits in one request - tested); 1,500 answers a
shop.

## The look

The lab's house style (`public/app.css` opens with the rules): white page,
hairlines, system fonts, one accent - a till-receipt magenta, `#7a008c`,
for the brand dot, links, the chosen receipt and the primary button
(`#e8a8f5` in the dark theme). The answer's big word is green, amber or
red - status colours, always beside the words - and each holds 4.5:1 on
the page in both themes (tested). On phones a floating pill (Check, Log,
Policy); from 900px the same in the header. No animation beyond colour
transitions, all inside `prefers-reduced-motion: no-preference`. **No
style attribute anywhere.** The receipt choice is three real radio
buttons drawn as pills; one `change` listener redraws only the answer, so
the form keeps its focus.

**The lab card's colours** are that magenta and a returns-desk rose,
`#7a008c` and `#c04e68`. Like Odo and Stamped, no colour that holds white
text is 14 in CIE Lab from every card any more, so these are the two
farthest there were: 14.0 (13.996) from Inside Joke and 13.7 (13.75) from
Kindly, and still 20+ from every card whose own test demands 20 (the rose
is 20.0005 from Snug - there is no room left there at all). White text
holds 9.52:1 and 4.63:1. The app's test pins 13.5. The rule needs Erik's
decision: see `challenge/CLAUDE.md` "Lab card colours". The emoji is the
repeat arrows.

## Local run and tests

```
npm run dev     # memory store, at http://localhost:8203/returnable/
npm test        # the rules first, then end to end over HTTP under a /returnable mount
```

`RETURNABLE_MEMORY=1` **throws on Cloud Run**. There is no fake-AI switch
because there is no AI. `test/run.js` (29 tests): text; days; money; ids
and the link; the policy; the decision; the holiday window and faulty
goods; the log; setting the policy; where things stand; the policy in
words; what the page is sent and expiry; putting a held shop on a link; no
clock and no dice; the example; contrast and the lab card; the page's
promises; the copy and the switches; and over HTTP: signed out, cross-site
writes, putting a shop on a link (a full one included), two tills on one
shop, many taps at once, the same 404, expiry, the limiters, hostile
input, the account, and what the store holds.

The shared files (`lib/identity.js`, `identity-store.js`, `byok.js`,
`stripe.js`, `webauthn.js`; `public/verify-banner.js`) are synced copies -
edit them in `eriks-projects/shared/`. The server, the store, the link
half of the page and the HTTP tests follow Odo.

## Routes

Public: `GET /api/health`, `/healthz`, the page. A shop on a link (the
`X-Returnable-Link` header): `POST /api/lists`, `GET /api/l/:id`
(`?since=t`), `POST /api/l/:id/act`, `DELETE /api/l/:id`. The shared
account at `/api/auth`.

## Not built, on purpose

- Any country's consumer law, cooling-off periods for online orders, or
  "what you must offer". It would need sources and dates beside every
  line, like Fluent's facts, and a lawyer's eye.
- Rules by department or product (final-sale items, food, underwear,
  earrings). One policy for the shop; a `kind` on the facts and a rule
  table per kind would be the change.
- A restocking fee, or partial refunds.
- Who gave the answer (staff names or PINs), and a till-only link that
  can check and log but not change the policy: a second kind of key would
  be a small change to `canOpen` and the door.
- Looking up the sale: it does not talk to a till or a card reader.
- Customer names, items, receipt numbers or photos in the log (above).
- A spreadsheet of the log. `csv` in Odo is the pattern if it is asked for.
- Working with no signal from a cold start (no service worker). Once the
  page is open a shop that is not on a link needs no network at all.
- Any model call. "Paste your current policy and turn it into rules"
  would be the natural one, behind the lab's usual gates.

## Security

A script CSP on every page; no inline `<script>`, `on*=` or `style=`;
clicks by one `data-act` listener, forms by one `submit` listener, the
till by one `change` listener. Every non-GET `/api/*` outside the shared
account refuses another site's request (403) and a body that is not JSON
(415). The shop's name is untrusted: cleaned in the core, escaped on
render. `Referrer-Policy: no-referrer` and `noindex` on the shop APIs.
Only the app's own errors reach the page in their words. Ids are checked
against their shape before they are ever used as a key, and a shop put on
a link takes nothing from the page but its name, policy and log (a posted
`share`, `v`, `id` or `createdAt` is ignored - tested).

## Commit and PR conventions

Never put a Claude session link in anything pushed to GitHub. See the repo
root CLAUDE.md.
