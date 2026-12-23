# For Claude: Mislaid

The lost property book, sorted. Staff log what is handed in - what kind
of thing, a description, where it was put - and hand it back with a note
of how the person showed it was theirs. The public get a link to a board
that says "a phone, found Saturday evening" and nothing more.

Built 2026-12-23 as drop #101, the day's daily drop. A **business** app by
kind (Platter, the day before, was an everyday one; Overhead, also dated
2026-12-23, was built on Erik's ask and is outside the alternation), so
the next regular drop is an everyday one. No holiday that day; nothing
was spiking in Friction; the ideas inbox was not read (the session had no
Lab-data token). Party season on purpose.

## Why it exists

Every bar, café, gym and venue has a drawer of phones, scarves and single
gloves, and - if it has anything - a notebook nobody can read. The
Tuesday shift cannot tell a caller whether the Saturday shift found their
coat. Posting a photo of found things on social media invites anyone to
claim the nice ones. And nobody knows when the drawer may be emptied.

It is **not a repeat** of Boomerang (things you lent and want back),
Whichbox (labelling boxes for a move), Stashed (where presents are
hidden), Leash (a lost pet) or Aisle (counting a shop's stock). Nothing
else in the lab or the portfolio logs found property or shows a public
board of it.

## What it does

- **Held** (the first tab, for staff): a card when something is past the
  keep-by days or will be within a week; "Log something"; "Where things
  are" (each place and how many are in it); then everything held, newest
  first - kind, description, when found, where kept, and tags ("Past 28
  days", "2 days left", "Not on the board") - each with "Hand back" and
  "More" (move it on, change it, remove it).
- **Logging**: the kind (eleven, `KINDS`), a description for staff, where
  it is kept (places already used and four usual ones as chips), and
  "Show it on the board". **Wallets, cards and jewellery start off the
  board** (`quiet` on the kind): someone who has lost one will ask, and a
  list of valuables is an invitation.
- **Hand back**: one tap on how they showed it was theirs - described it,
  unlocked it, showed ID that matched, staff know them. **Move it on**:
  given to charity, handed to the police, thrown away.
- **Gone**: what was handed back or moved on, newest first, with Undo;
  "Clear the list" removes those and leaves what is held.
- **Board**: what the public see, as a preview, and the board link.
- **More**: put the book on a link (two links: staff and board), the
  venue's name, the days things are kept (7 to 180, 28 to start), the
  line the board ends with ("Ask at the bar and describe it."), the
  example, start again, what is kept.
- **The public page** (`#v=<id>.<key>`): the venue's name, each kind with
  "Found Sat 19 Dec, evening" under it, the claim line, and "Some things
  are kept off this list, so ask even if yours is not here". Nothing to
  press.
- **See one** (`#try`, or the button): a made-up pub - nine things held
  in five places, one past its 28 days, one two days off, two handed back,
  one gone to charity. In memory only.

**Where it lives:** `challenge/apps/mislaid`, served at
`challenge.strongtechnicalconsulting.com/mislaid/`, data in `mislaid_*`
collections of the lab's `challenge` database. See `challenge/CLAUDE.md`.
Every browser URL is relative to `BASE`; keep it that way.

## No model

**No model is called anywhere in Mislaid**, and the page claims none
(tested: the server has no client, `package.json` has no SDK). The shared
account is mounted at `/api/auth` only so the lab's one sign-in and its
confirm-your-email banner behave here as everywhere; nothing in the app
asks for it, and being signed in opens nothing (tested).

## What it must never claim

- **It does not know the law.** How long lost property must be kept, and
  what may be done with it afterwards, differs by country, by venue and
  by what the thing is (a passport is not a scarf). The page says
  "Mislaid counts the days you type; it does not know the rules", and the
  test refuses "legally" and "compliant". Never build a default per
  country without a source beside it.
- **It contacts nobody.** No text, email or push to an owner: there is no
  owner on record. The test refuses "we'll text", "notify", "reunite".
- **The board is never sent a description.** See "The board" below; this
  is the server's doing, not the page's.

## The rules: `public/mislaid-core.js`

One UMD rules file, run three times (the page, the server, the tests). **No
clock and no dice**: `now` and every id are handed in (tested by reading
the source). Formatting a time into words is the page's job (`when`).

- **Text.** The venue's name (60), the claim line (80), a description
  (80), where it is kept (30). Each passes `refuse`: an email address, a
  link, seven digits in a row, `<` or `>` - refused with a reason, never
  quietly changed. **Seven digits in a row is what stops a card number or
  a phone number being typed into a description** (tested), and the form
  says "Never the number or the name on a card".
- **An item** is `{kind, desc, spot, pub, at, out, how, outAt}`, id `m`
  and eight hex digits, 300 to a book. `kind` is one of `KINDS`; `desc`
  is needed; `spot` may be empty; `pub` only on a real `true`. `at` is
  when it was logged. `out` is `''` held, `'back'` handed back or `'gone'`
  moved on; `how` is then one of `PROOFS` or one of `ENDS`. **No owner's
  name, no finder's name, no contact detail - there is no field for one.**
- **One door** (`act`): `item` (log or correct; the page chooses the id,
  so the same tap twice logs once; a correction changes only what
  differs and never `at` or `out`), `back` and `gone` (`{id, how}`; one or
  the other - the second is refused until `undo`; the same again writes
  nothing, a different proof corrects `how` and keeps the time), `undo`,
  `unitem`, `clear` (removes everything that has gone), `details`. A
  change is `{set, del}` of dotted keys; the same thing twice writes
  nothing and the version does not move.
- **Nothing derived is stored**: the days a thing has been held, `over`
  (days >= `keep`), `soon` (within seven days of it), each place and its
  count (folded by case, the first spelling shown), the log - all from
  `plan(view, now)`. A day is 24 hours from `at`, not a calendar day.

## The data, the two links and the board

**Until it is put on a link, a book is only on the phone**
(`localStorage`, `mislaid-list-v1`): the page applies the same `act`
itself. Nothing is sent.

**On a link**: `POST /api/lists` sends what the phone holds (cleaned by
`cleanList`; nothing else posted is read) and answers, once, with an id
and **two keys**. From then on:

- `lists/<id>` - ONE versioned document: `{title, keep, claim, v, share,
  look, items, createdAt, updatedAt}`.
- **`share` is the staff key; `look` is the board's key** (Nextup's
  `canOpen`). The staff link is `#l=<id>.<key>`: out of the address bar
  at once, kept (`mislaid-share-v1`), sent only in the **`X-Mislaid-Link`
  header**. The board link is `#v=<id>.<key>`: it stays in the address
  bar so the page can be reloaded, still travels only in the header, and
  the page stores nothing on a visitor's phone (tested in a browser).
- **The board.** A read with the board's key is answered with
  **`board(doc)`**, not `view(doc)`: for each thing that is still held
  AND has `pub`, `{kind, at}` with `at` rounded down to the hour, keyed
  `b1`, `b2`... It is sent **never a description**, a place or an item
  id, and things kept off the board, handed back or moved on are not in
  it at all - not even as a count - so nobody learns a wallet is there by
  asking the API (tested over HTTP by reading the raw response).
  `shown(v)` gives the same rows for the staff preview and for a board.
  **Any new field on an item must be considered for `board` before it
  ships.**
- **A board key can only read.** Any write or delete with it is the same
  404, word for word, as a wrong link (tested on every action).
- **A staff read is told the board's key** so a second phone can show the
  link. Neither key is in `view` or `board`.
- **Every change is decided on the current document inside a
  transaction** (`transactKeys`): twenty phones logging at once all land,
  and two people handing the same thing back make one write (tested).
- **The same 404** for an unknown id, a malformed one, a wrong or missing
  key, another book's key of either kind, and a deleted book.
- **Expiry on read: 180 days** after the last change - a venue that goes
  quiet for a season should not lose its book; a read does not reset it
  and writes nothing. Switching the links off deletes at once.
- The staff page re-reads every 10 seconds (`?since=<version>`), a board
  every 30. A board that finds its book gone says so and stops.
- **`clock`** (exported from `server.js`) is the server's one "now":
  every `at` and `outAt` on a shared book is the server's time.

### Privacy, said plainly

A venue's name and claim line; per item a kind, a description of an
object, a place in the building, and when and how it left. No name of
anyone, no email address, no phone number, no account id, and **nothing
about who looked at the board** (a read writes nothing - tested). A
description is free text, so a member of staff could type a name from a
card into it; the form and "What this keeps" both say not to.

### Limits (per instance, in memory: they slow a script, not a determined one)

10 new books on a link per address an hour; 30 distinct wrong ids or
keys per address in 15 minutes (the same dead link asked for again is not
counted twice, so a board left open on a switched-off book is never
blocked); 600 writes per address and 400 per book in 10 minutes; bodies
128 KB (a full book of 300 is about 75 KB and fits in one request -
tested); 300 items. Reads are not limited beyond the wrong-link counter.

## The look

The lab's house style (`public/app.css` opens with the rules): white page,
hairlines, system fonts, one accent - a mulberry, `#58003e`, for the
brand dot, links and the primary button (`#f0b6d6` in the dark theme). On
phones a floating pill (Held, Gone, Board, More); from 900px the same in
the header. No animation beyond colour transitions, all inside
`prefers-reduced-motion: no-preference`. **No style attribute anywhere.**
"Past 28 days" is red and "2 days left" amber, each a word, never colour
alone. Each row's buttons carry the thing's kind for a screen reader.

**The lab card's colours** are that mulberry and a teal, `#58003e` and
`#18828c`: 12.4 (12.38) and 12.2 (12.17) from Waterfall, the nearest to
both, and 20+ from every card whose own test demands 20. White text
holds 14.15:1 and 4.55:1. This test pins 12.1. The rule needs Erik's
decision: see `challenge/CLAUDE.md` "Lab card colours". The emoji is the
scarf.

## Local run and tests

```
npm run dev     # memory store, at http://localhost:8209/mislaid/
npm test        # the rules first, then end to end over HTTP under a /mislaid mount
```

`MISLAID_MEMORY=1` **throws on Cloud Run**. There is no fake-AI switch
because there is no AI. `test/run.js` (26 tests): text; ids and the
links; logging; a thing's journey; the details; where the book stands;
the board; what is kept; putting a held book on a link; no clock and no
dice; the example; contrast and the lab card; the page's promises; the
copy and the switches; and over HTTP: signed out, cross-site writes,
putting a book on a link, **the board link reads and nothing else**, two
staff phones on one book, many taps at once, the same 404, expiry, the
limiters, hostile input, the account, and what the store holds.

The shared files (`lib/identity.js`, `identity-store.js`, `byok.js`,
`stripe.js`, `webauthn.js`; `public/verify-banner.js`) are synced copies -
edit them in `eriks-projects/shared/`. The server, the store, the two-key
link code and the HTTP tests follow Nextup.

## Routes

Public: `GET /api/health`, `/healthz`, the page. A book on a link (the
`X-Mislaid-Link` header): `POST /api/lists`; `GET /api/l/:id` (`?since=t`;
the staff key is sent the book, the board key the board);
`POST /api/l/:id/act` and `DELETE /api/l/:id` (the staff key only). The
shared account at `/api/auth`.

## Not built, on purpose

- **Photos.** The obvious feature and the wrong one for a daily drop:
  storing images needs a bucket (new infrastructure, Erik's call), and a
  photo on a public board is exactly what lets a stranger describe a
  thing they never owned. A staff-only photo would be the shape.
- **"I lost something" reports from the public**, matched to what is
  found. It turns the read-only link into a write link and means holding
  strangers' names and numbers.
- **Telling an owner their thing was found.** No owner is on record, and
  sending anything needs a provider and a secret.
- A signature or a name on hand-back. "How they showed it" is the record;
  a name would be personal data about someone who is not a user.
- The law: keep-by periods by country, or what must go to the police.
- More than one site in a book (one book per venue), who logged it, or a
  staff rota of who is on.
- An item's value, or anything for an insurer.
- Working with no signal from a cold start (no service worker).
- Any model call. "Describe it from a photo" would be the natural one,
  behind the lab's usual gates - and it needs the photo.

## Security

A script CSP on every page; no inline `<script>`, `on*=` or `style=`;
clicks by one `data-act` listener, forms by one `submit` listener, and
one `change` listener that only ticks a box. Every non-GET `/api/*`
outside the shared account refuses another site's request (403) and a
body that is not JSON (415). Every description and place is untrusted:
cleaned in the core, escaped on render, and never sent to a board. The
place chips are read back by index from a list the page built, never
from the DOM into HTML. `Referrer-Policy: no-referrer` and `noindex` on
the book APIs. Only the app's own errors reach the page in their words.
Ids, kinds, proofs and ends are checked against their lists before they
are ever used (`how: "__proto__"` is a 400 - tested); when a thing was
found and whether it has gone are the rules' and the server's, never the
page's (a posted `at` or `out` on `item` is ignored - tested); and a book
put on a link takes nothing from the page but its name, settings and
items (a posted `share`, `look`, `v`, `id` or `createdAt` is ignored -
tested).

## Commit and PR conventions

Never put a Claude session link in anything pushed to GitHub. See the repo
root CLAUDE.md.
