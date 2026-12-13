# For Claude: Envelope

The year-end thank-you list: everyone who helps a household through the
year (the cleaner, the sitter, the dog walker, the door staff, the mail
carrier), the custom for each, what it comes to against a budget, exactly
which notes to ask the bank for, and a tick as each envelope is handed over.

Built 2026-12-05 as drop #81. An **everyday** app by kind (Shred, the
newest drop before it, was a business one), so the next regular drop is a
business one. No holiday that day, and the ideas inbox was empty. It is
early December on purpose: holiday tips are given in the two or three weeks
before the 25th, and the Christmas drop itself is still to come.

## Why it exists

Every December people stand at a cash machine wondering what you are
supposed to give the person who cleans the house, and whether the mail
carrier is even allowed to take it. The answer is scattered across etiquette
columns, the total is always a surprise, and one half of a couple tips the
door staff while the other half does it again.

Envelope is the list, the customs, the arithmetic and the tick.

It is **not a repeat** of Kindly (birthdays and what to give the people who
matter to you), Tipout (a restaurant splitting its tip pool among staff),
Dibs (splitting a bill), Jars or Drip (pocket money, subscriptions), or
Yoink and Ajar (other December jobs). The Christmas seeds in
`challenge/CLAUDE.md` (gift budget and list sharing, secret Santa, thank-you
notes) are about family presents; this is about the people you pay all year.

## What it does

- **A list in a minute, no sign-in** (`#new`): your first name, then **tap
  everyone who helps you** (21 kinds of helper as toggles) and an optional
  budget. Each person starts at the custom.
- **List**: what it all comes to (and against the budget, with a meter),
  how many are given, and every person as a row: a **tick** to mark it
  given, their name or what they do, and the amount. A row's sheet: first
  name, what they do, what you usually pay ("What does one visit cost?"),
  the custom said in words with "Use $120", the amount, how it goes (cash /
  a gift / sent), a private note, lock, the line for the card, remove.
- **Trim to fit**: shown only when the list is over its budget. Everyone
  not locked and not given comes down by the same share.
- **Back to the customs**: undoes a trim for everyone not locked or given.
- **Bank**: "Ask for 11 × $20, 1 × $10, 2 × $5 - $240 in all, for 5
  envelopes", the count of each note, then **envelope by envelope** which
  notes go in which. Twenties and smaller, or any notes (the starter's
  choice). Gifts ("To buy") and what is sent ("To send") are listed apart.
- **Cards**: a line to write by hand in each card. Never an amount.
- **More**: the household's link (copy, share, QR, replace), print, copy as
  text, details (name, budget, how cards are signed, the day to have them
  given by), **next year** and delete.
- **The household's link** (`#join=<list>.<key>`): the other half opens the
  same list, adds people, changes amounts and ticks envelopes off under
  their own first name - so nobody is thanked twice or missed.
- **Next year** (`rollover`): everyone stays, every amount becomes "last
  year $120", nothing is given or locked. A list is kept **400 days** so it
  is still there next December.
- **See one half-done** (`#try`): the Okafors - nine people, $515 against a
  $400 budget, Maria locked, two given - as Ada or as Chidi. The same code
  and rules, in memory only.

**Where it lives:** `challenge/apps/envelope`, served at
`challenge.strongtechnicalconsulting.com/envelope/`, data in `envelope_*`
collections of the lab's `challenge` database. See `challenge/CLAUDE.md`.
Every browser URL is relative to `BASE`; keep it that way.

## No model

**No model is called anywhere in Envelope**, and the page claims none
(tested: the server has no client, `package.json` has no SDK). Every amount
it offers is a row of `ROLES`. The shared account is mounted only so the
starter can open their list on a second phone.

## The customs: honest about what they are

`ROLES` in `public/envelope-core.js`, one row a kind of helper. Two shapes:
`base` ("one visit", "one week's pay" - it follows what the person says
they pay) and `flat` (a usual range, with a starting point inside it).

- **They are customs, not rules**, and the page says so wherever one is
  shown (`CUSTOMS`, on the home page and under the list; tested). The
  wording is always "The custom: ...", never "you should". The ranges are
  the ones United States etiquette guides commonly print; they were written
  from general knowledge, **not copied from or checked against one named
  source**, so the page names none. If a figure is ever challenged, change
  the row - do not add a citation that was not actually read.
- **One row is a rule, not a custom: the mail carrier.** United States
  postal rules let a carrier accept a gift worth $20 or less and never cash
  or a gift card that works like cash. That row is `kind: 'gift'`,
  `noCash`, `max: 20`, and `flagsFor` puts a warning on the row when the
  list says cash or more than $20. It warns; it does not block.
- **"Someone else's rules may apply"** (`check`): teachers, daycare, the
  trash crew, delivery drivers, carers. The page says to ask; it does not
  claim to know a school's or an agency's policy.
- United States only: dollars, US customs. Not built for anywhere else.

## The rules: `public/envelope-core.js`

One UMD rules file, run three times (the page, the server, the tests). **No
clock and no dice**: `now`, every new id and every link key are handed in
(tested by reading the source).

- **Text.** Every text field passes `refuse`: an email address, a link,
  seven digits in a row, markup - refused with a reason, never quietly
  changed. An amount is a whole number of dollars (`money`), refused
  otherwise: at most $2,000 a person, $20,000 a budget.
- **One door** (`act`): `add` (up to 20 at once, whole or not at all),
  `edit`, `lock`, `give`, `del`, `trim`, `customs`, and for whoever started
  the list only (`HOST_ONLY`, a 403 otherwise): `details`, `rollover`,
  `relink`.
- **Given** records `given` (the time) and `by` (a first name the SERVER
  decides: the starter's own, or the one a partner's phone sent, cleaned).
  A second tick changes nothing - the first stands. A given amount cannot
  be changed until it is marked not given (409).
- **Nothing derived is stored**: totals, over / under, flags, `done` and
  the days left come from `state(doc, now)` on every read.
- **`trim(doc)`**: locked and given amounts hold. Everyone else is scaled
  by the same share, rounded DOWN to $5, never under $5 (or their own
  amount if smaller), never up; what rounding frees goes back $5 at a time,
  largest amount first. Someone who was getting more never ends with less
  than someone who was getting less (tested on 300 made-up lists). It
  refuses, with the reason, when what is held is already over the budget or
  it would leave under $5 each.
- **`bank(doc)`**: every cash amount not yet given, broken into notes
  greedily, each envelope on its own. `notes: 'small'` is $20 and under
  (what people tip with), `'any'` adds $50 and $100.
- **`cardLine`**: three sentence shapes picked by the person's place in the
  list. No amount, ever (tested).
- **What each side is shown** (`view`): the starter and the partner both
  get the whole list - it is one household's. Neither is sent
  `host.keyHash` or `host.owner`; only the starter is sent `share`.

## The data (no account)

- `lists/<id>` - ONE versioned document: `{title, year, budget, sign, by,
  notes, v, share, host: {name, keyHash, owner?}, people: {<pid>: {role,
  amt, kind, o, name?, base?, note?, lock?, given?, by?, last?}},
  createdAt, updatedAt}`. At most 40 people.
- **Every change is decided on the current document inside a transaction**
  (`change()` in `server.js`, through the store's `transactKeys`), so
  twenty phones ticking one envelope record it once (tested).
- **The starter's browser is known by `envelope_k`**, an HttpOnly cookie
  (22 random characters, `Path` = the app's base, SameSite=Lax), minted
  only once the list was accepted. Stored only as sha256("envelope browser
  v1:" + key + ":" + list id).
- **The household's link key (`share`, 128 random bits) is stored as it
  is**: the starter has to be able to show the link again. The page sends
  it in the **`X-Envelope-Link` header**, never in a URL, and takes it out
  of the address bar as soon as it is read; the phone keeps it in
  `envelope-join-v1`. `relink` replaces it and the old one stops at once.
  **Unlike Seated's guest link this one can write** (people, amounts,
  ticks) - it is for a partner, and the page says to send it only to
  someone you would show the amounts to. It cannot change the details,
  replace the link, roll the year or delete the list.
- **The same 404, word for word**, for an unknown id, a malformed one, one
  that expired, one that is not yours and a wrong link key.
- **Expiry on read: 400 days** after the last change. No timer.
- `mine/<owner tag>` - a signed-in starter's lists.

### Privacy, said plainly

A first name (optional), what the person does for the household, and an
amount; nothing else, held in code. **No email address, phone number or
address is ever asked for.** The people on a list are never contacted and
never told anything - it is the household's own note. Amounts of money
given to named people are still worth keeping private, which is why the
link's key travels in a header and the copy warns about who to send it to.

### Limits (per instance, in memory: they slow a script, not a determined one)

10 new lists per address an hour; 30 distinct wrong ids or links per
address in 15 minutes; 900 writes per address and 400 per list in 10
minutes; bodies 32 KB.

## Signed in (free): your other phone

`POST /api/l/:id/keep` (starter only) writes `host.owner` = an HMAC of the
account id AND the list id ("envelope host v1") and adds the list to
`mine/<tag>` (an HMAC of the account id, "envelope owner v1"; 30 kept).

## Offline

`public/sw.js` (network first, this app's own files only, never `api/`)
plus the last copy in `envelope-last-v1`: once loaded, the bank run opens
with no signal. **A change needs the network and is not queued** - the
ribbon says so. An open list re-reads every 8 seconds while visible.

## The look

The lab's house style (`public/app.css` opens with the rules): white page,
hairlines, system fonts, one accent - a plum, `#7c0064` (`#f2a8e2` in the
dark theme), the lab card's second colour. On phones a floating pill (List,
Bank, Cards, More); from 900px the same in the header. One moment of
motion, inside `prefers-reduced-motion: no-preference`: the tick lands when
the last envelope is handed over. **No style attribute anywhere**: the
budget meter is an SVG whose width is an attribute.

**The lab card's colours** are a stamp red and that plum, `#d04058` and
`#7c0064`: 20+ in CIE Lab from every card whose own test demands 20, and
15.8 (Pencil) and 14.9 (Glowup) from their nearest neighbours. The colour
space is crowded now: a search of the whole cube found about a hundred
free colours that hold white text. The emoji is the envelope.

## Local run and tests

```
npm run dev     # memory store, at http://localhost:8194/envelope/
npm test        # the rules first, then end to end over HTTP under an /envelope mount
```

`ENVELOPE_MEMORY=1` **throws on Cloud Run**. There is no fake-AI switch
because there is no AI. `test/run.js` (33 tests): text and money; ids,
days and the link; the customs; what a list may hold; adding; one person;
given; what it comes to; "Trim to fit"; back to the customs; the bank run;
the card; next year; what each side is shown; expiry and patches; no clock
and no dice; the example; storage; contrast and the lab card; the page's
promises; the copy and the switches; and over HTTP: signed out, cross-site
writes, starting, a whole December, what the link may not do, many taps at
once, starter-only changes, the same 404 and expiry, the limiters, hostile
input, the account on a second phone, and what the store holds.

The shared files (`lib/identity.js`, `identity-store.js`, `byok.js`,
`stripe.js`, `webauthn.js`; `public/passkey-client.js`, `verify-banner.js`)
are synced copies - edit them in `eriks-projects/shared/`. `public/qr.js`
is the lab's vendored encoder (Seated's copy, renamed `EnvelopeQR`).

## Routes

Public: `GET /api/health`, `/healthz`, `/api/me`, `/sw.js`, the page. No
account: `POST /api/lists`; the starter: `GET /api/l/:id` (`?since=t`),
`POST /api/l/:id/act`, `DELETE /api/l/:id`; the household's link (the
`X-Envelope-Link` header): `GET /api/s/:id`, `POST /api/s/:id/act`. Signed
in: `GET /api/mine`, `POST /api/l/:id/keep`, `DELETE /api/mine/:id`. The
shared account at `/api/auth`.

## Not built, on purpose

- Sending anything: no email, no text, no push, no payment. "Sent" is a
  label for what the household sends itself.
- Any currency but dollars, any customs but the United States'.
- A citation for each custom (see above: none was read to write them).
- Telling anyone on the list anything, or a page for them.
- Reminders: the days left are on the page when it is opened.
- Queued offline changes; an undo beyond "Back to the customs".
- More than one link, or a link that only reads.
- Any model call.

## Security

A script CSP on every page; no inline `<script>`, `on*=` or `style=`;
clicks by one `data-act` listener. Every non-GET `/api/*` outside the
shared account refuses another site's request (403) and a body that is not
JSON (415). Every name is untrusted: cleaned in the core, escaped on
render. `Referrer-Policy: no-referrer` and `noindex` on the list APIs. Only
the app's own errors reach the page in their words. Ids are checked against
their shape before they are ever used as a key, and a new list takes
nothing from the page but a name, the details and the people (a posted
`host`, `share`, `v` or `year` is ignored - tested).

## Commit and PR conventions

Never put a Claude session link in anything pushed to GitHub. See the repo
root CLAUDE.md.
