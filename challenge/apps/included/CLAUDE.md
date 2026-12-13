# For Claude: Included

"Batteries not included" - sorted before the big morning. List the
presents; Included adds up every battery to buy by size, and makes the
checklist for the night before: what to charge, what to build, what needs
an update, and when to go and find the small screwdriver.

Built 2026-12-13 as drop #90, **on Erik's ask** ("do a cloud drop right
now"): it carries `onAsk: true` in `lab.js`, sits after Cutoff (that day's
daily drop) and does not count in the business/everyday alternation. It
was the first drop built, checked and shipped by a cloud session with no
VM. The app itself was picked the way the next daily drop would be: an
**everyday** one (Cutoff, the newest daily drop, is a business one), no
holiday in the table, and the ideas inbox was not read (the session had no
Lab-data token). Twelve days before Christmas on purpose.

## Why it exists

Every year somebody stands in a kitchen at 6 AM with a remote-control car,
no AA batteries, a battery door held shut by a screw, and a child. Or the
console that was the big present spends its first two hours downloading an
update. Or the bike is still in its box. None of it is hard; all of it is
found out too late, when the shops are shut.

It is **not a repeat** of Kindly (who to buy for and what), Yoink (a gift
game), Ajar (an advent calendar), Envelope (holiday tips), Takeback
(returns), Baste (an oven timeline) or Snug (jobs around the house).
Nothing else in the lab or the portfolio counts batteries or plans the
night before. The Christmas seeds in `challenge/CLAUDE.md` (gift budget and
list sharing, secret Santa, thank-you notes) are still free for the 25th.

## What it does

- **Presents** (the first tab): each present with what it still needs as
  buttons to tick - "6 AA", "Charge", "Build · 1 h", "Update" - and
  "Ready" once all are done. A ring shows how many are ready beside the
  day and the days left. "Add a present" opens a sheet: sixteen usual ones
  to tap (a remote-control car, a console, a bike...) or type your own;
  the battery and how many, whether they are in the box, charging,
  an update, a screwdriver, and how long building takes.
- **Batteries**: one row a size - the number to buy, "4 packs of 4",
  spares, and which presents they are for; "Got them" ticks every present
  of that size at once. A spare pack of AA and AAA is one tick box. "Copy
  the list" gives words for a message (sizes and packs, never a name).
  Batteries said to be in the box are listed apart, with a nudge to check.
- **Night before**: Charge, Build (with about how long is left), Update
  and set up - each a row to tick - and the screwdriver note.
- **More**: share with one other person, the list's name and day, the
  example, start again, and what is kept.
- **See one** (`#try`, or the button): a made-up house a few days out.
  The same code and rules, in memory only; nothing is saved or sent.
- It works for a birthday: the day is the list's own (the next December
  25 until changed; a month back to 400 days on).

**Where it lives:** `challenge/apps/included`, served at
`challenge.strongtechnicalconsulting.com/included/`, data in `included_*`
collections of the lab's `challenge` database. See `challenge/CLAUDE.md`.
Every browser URL is relative to `BASE`; keep it that way.

## No model

**No model is called anywhere in Included**, and the page claims none
(tested: the server has no client, `package.json` has no SDK). The shared
account is mounted at `/api/auth` only so the lab's one sign-in and its
confirm-your-email banner behave here as everywhere; nothing in the app
asks for it, and being signed in opens nothing (tested).

## The rules: `public/included-core.js`

One UMD rules file, run three times (the page, the server, the tests). **No
clock and no dice**: `now`, today and every id are handed in (tested by
reading the source).

- **Text.** Three free-text fields: a present's name (60), a first name
  (24), the list's name (60). Each passes `refuse`: an email address, a
  link, seven digits in a row, `<` or `>` - refused with a reason, never
  quietly changed. Hidden and direction-override characters are removed.
- **A present** is `{name, who, cell, n, inc, charge, build, tool, update,
  done, at}`: `cell` is one of seven battery ids or `''`; `n` 1 to 12;
  `inc` = they are in the box; `build` is minutes from a fixed list;
  `done` holds only what is true (`b` batteries bought, `c` charged, `a`
  built, `u` updated). Only a real `true` switches anything on.
- **What it needs** (`needsOf`): batteries only if it takes some that are
  not in the box; then charge, build, update. `tool` is not a need - it is
  a note that lasts until the present is ready. A present that needs
  nothing is ready as it is.
- **One door** (`act`): `add` (the page chooses the id, so the same tap
  sent twice adds once), `edit` (keeps the ticks that still apply), `tick`,
  `got` (every present of one battery size), `del`, `details`. A change is
  `{set, del}` of dotted keys; the same thing twice writes nothing and the
  version does not move. Sixty presents a list.
- **Nothing derived is stored**: the shopping list, packs, spares, the
  night-before lists, the minutes left, the ring - all from `plan(view,
  today)` on every read.
- **Packs** come from `CELLS[].pack` (AA and AAA in fours, C and D in
  twos, the rest singly). **Spares** are one more pack of AA and of AAA,
  only while some of that size are still to buy.
- **The usual presents** (`PRESETS`) are guesses - kinds of thing, no
  brand names (tested) - and the page says so twice: "The counts for the
  usual presents are guesses. The box is right." If someone says a count
  is wrong, it is one number in that list.

## The data

**Until it is shared, a list is only on the phone** (`localStorage`,
`included-list-v1`): the page applies the same `act` itself. Nothing is
sent.

**Shared**: `POST /api/lists` sends what the phone holds (cleaned by
`cleanList`; nothing else posted is read) and answers, once, with an id
and a key. From then on:

- `lists/<id>` - ONE versioned document: `{title, when, spare, v, share,
  items: {<gid>: present}, createdAt, updatedAt}`. A present's id is `g`
  and eight hex digits: safe as a key inside a document.
- **The link is `#l=<id>.<key>`.** The key (128 random bits) is stored as
  it is. The page reads it from the fragment, takes it out of the address
  bar at once, keeps it (`included-share-v1`) and sends it only in the
  **`X-Included-Link` header** - never in a URL, so it is in no log.
- **Whoever holds the link can read and change the list, and stop
  sharing.** That is the design: it is for two adults planning a
  surprise, and there is no "owner". No cookie is set.
- **Every change is decided on the current document inside a
  transaction** (`transactKeys`), so twenty phones adding at once all land
  and twenty ticking the same thing write once (tested).
- **The same 404, word for word**, for an unknown id, a malformed one, a
  wrong or missing key and a deleted list.
- **Expiry on read: 60 days** after the last change. No timer. "Stop
  sharing" deletes the document at once; each phone keeps its own copy.
- The page re-reads a shared list (`?since=<version>`, answered `{same:
  true}` when nothing moved) every 8 seconds while it is showing. A tap
  shows at once on the phone that made it and is then replaced by the
  server's answer; with no signal the page says the change is only on this
  phone.
- **`clock`** (exported from `server.js`) is the server's one "now".

### Privacy, said plainly

Present names, first names and ticks. No email address, phone number,
address or account id, and nothing about who opened a list. The tab title
says "Included", not what is in the list.

### Limits (per instance, in memory: they slow a script, not a determined one)

10 new shared lists per address an hour; 30 distinct wrong ids or keys per
address in 15 minutes (the same dead link asked for again is not counted
twice); 600 writes per address and 400 per list in 10 minutes; bodies 32
KB; 60 presents a list.

## The look

The lab's house style (`public/app.css` opens with the rules): white page,
hairlines, system fonts, one accent - a charge blue, `#006ef4`, for the
brand dot, the ring and the primary button; text in the accent uses a
darker step (`--link`, `#0050b8`) so it holds 4.5:1 on every surface
(`#8fc0ff` and `#a8cdff` in the dark theme). On phones a floating pill
(Presents, Batteries, Night before, More); from 900px the same in the
header. One moment of motion, inside `prefers-reduced-motion:
no-preference`: the ring thumps when the last present becomes ready. **No
style attribute anywhere**: the ring is an SVG whose arc is an attribute.

**The lab card's colours** are that blue and a battery brass, `#006ef4`
and `#787842`: 20+ in CIE Lab from every card whose own test demands 20,
and 14.8 (Rep) and 14.4 (Rush) from their nearest neighbours; white text
holds 4.63:1 and 4.60:1. A search of the whole cube on a 2-step grid found
48 free colours. The emoji is the battery.

## Local run and tests

```
npm run dev     # memory store, at http://localhost:8199/included/
npm test        # the rules first, then end to end over HTTP under an /included mount
```

`INCLUDED_MEMORY=1` **throws on Cloud Run**. There is no fake-AI switch
because there is no AI. `test/run.js` (30 tests): text; days; ids and the
link; a present; the usual presents; adding; ticking; "Got them";
changing and removing; details; where things stand; the shopping list in
words; what the page is sent and expiry; sharing a held list; no clock and
no dice; the example; contrast and the lab card; the page's promises; the
copy and the switches; and over HTTP: signed out, cross-site writes,
sharing, two phones on one list, many taps at once, the same 404, expiry,
the limiters, hostile input, the account, and what the store holds.

The shared files (`lib/identity.js`, `identity-store.js`, `byok.js`,
`stripe.js`, `webauthn.js`; `public/verify-banner.js`) are synced copies -
edit them in `eriks-projects/shared/`.

## Routes

Public: `GET /api/health`, `/healthz`, the page. A shared list (the
`X-Included-Link` header): `POST /api/lists`, `GET /api/l/:id`
(`?since=t`), `POST /api/l/:id/act`, `DELETE /api/l/:id`. The shared
account at `/api/auth`.

## Not built, on purpose

- Looking a toy up by name or barcode to learn what it takes: that needs a
  product database or a model. The usual ones are guesses and say so.
- Prices, or a link to buy batteries.
- Reminders: nothing is pushed. The page shows the days left when opened.
- More than one list on a phone, or a list kept on an account.
- An owner of a shared list (above): either phone can stop sharing.
- A sign-in button: nothing here uses an account.
- Working with no signal from a cold start (no service worker). Once the
  page is open a list that is not shared needs no network at all.
- A QR code for the link; "Send it" uses the phone's share sheet.
- Any model call. "Photograph the box and read what it takes" would be
  the natural one, behind the lab's usual gates.

## Security

A script CSP on every page; no inline `<script>`, `on*=` or `style=`;
clicks by one `data-act` listener. Every non-GET `/api/*` outside the
shared account refuses another site's request (403) and a body that is not
JSON (415). Every name is untrusted: cleaned in the core, escaped on
render. `Referrer-Policy: no-referrer` and `noindex` on the list APIs.
Only the app's own errors reach the page in their words. Ids are checked
against their shape before they are ever used as a key, and a shared list
takes nothing from the page but a name, a day, spares and presents (a
posted `share`, `v`, `id` or `createdAt` is ignored - tested).

## Commit and PR conventions

Never put a Claude session link in anything pushed to GitHub. See the repo
root CLAUDE.md.
