# For Claude: Whofrom

"Who was that one from?" Note each present as it is opened - who opened
it, what it was, who it was from - then tick off the thank-yous, one note
for each person who gave, with a start for each to copy.

Built 2026-12-24 as drop #102, the day's daily drop. An **everyday** app
by kind (Mislaid, the day before, was a business one), so the next
regular drop is a business one - though 2026-12-25 is a holiday in the
table and takes its own theme. Christmas Eve is not in the holiday table;
nothing was spiking in Friction; the ideas inbox was not read (the
session had no Lab-data token). Built the day before it is needed, on
purpose: it has to be on the phone before the first present is opened.

## Why it exists

Christmas morning with children: paper everywhere, gift tags in the bin
bag, three presents opened at once. By lunchtime nobody can say who gave
the walkie-talkies, and the thank-you notes either never get written or
thank the wrong aunt. The fix people try is a pen and the back of an
envelope, which lasts four presents.

It is **not a repeat** of Stashed (where presents are hidden before the
day), Kindly (who to buy for and what to give), Stamped (the Christmas
card list), Envelope (holiday tips), Yoink (a gift game) or Included
(batteries and the night-before build). Nothing else in the lab or the
portfolio records who gave what or tracks thank-yous.

## What it does

- **Presents** (the first tab): a quick form that stays on the page -
  "Who's opening?", "What is it?", "Who's it from?" - with every name
  already used as a button under its box. After "Note it" the person
  opening stays, the other two boxes clear and the cursor goes back to
  "What is it?", so the next present from the same pile is a few letters
  and a tap. Below: each person and what they opened, newest first; tap
  one to change it, tick it or take it off.
- **Thank-yous**: "3 of 12" written; then each giver, with one row for
  each person they gave to - "From Mia: Scooter and Dinosaur book" - a
  "Note" button (a start for the note, to copy) and a tick ("Not yet" /
  "Sent"). Givers with nothing left go to the bottom. When the last is
  ticked: "Every thank-you is written."
- **More**: put the list on a link for the other grown-up, the list's
  name, copy the whole list in words, the example, start again, what is
  kept.
- **See one** (`#try`, or the button): a made-up Christmas morning -
  thirteen presents for three people from six givers, twelve notes, three
  written.
- Nothing in it is Christmas except the example: a birthday, a wedding,
  a baby shower.

**Where it lives:** `challenge/apps/whofrom`, served at
`challenge.strongtechnicalconsulting.com/whofrom/`, data in `whofrom_*`
collections of the lab's `challenge` database. See `challenge/CLAUDE.md`.
Every browser URL is relative to `BASE`; keep it that way.

## No model

**No model is called anywhere in Whofrom**, and the page claims none
(tested: the server has no client, `package.json` has no SDK). The shared
account is mounted at `/api/auth` only so the lab's one sign-in and its
confirm-your-email banner behave here as everywhere; nothing in the app
asks for it, and being signed in opens nothing (tested).

## What it must never claim: it does not write the note, or send it

The "start for the note" is **a fixed sentence with the user's words
dropped in** (`noteText`): "Dear Grandma Jo, / Thank you so much for the
scooter and the dinosaur book. / Love from Mia". The page says so
("Nobody wrote it for you, and it sends nothing") and calls it "a start,
not the note". The test refuses "written for you", "personalised",
"heartfelt" and "we'll send". There is no `mailto:` or `sms:` link: the
app holds no addresses and should not look as if it does.

## The rules: `public/whofrom-core.js`

One UMD rules file, run three times (the page, the server, the tests). **No
clock and no dice**: `now` and every id are handed in (tested by reading
the source). There are no dates in it at all.

- **Text.** What a present was (40), who opened it and who it was from
  (24 each - a first name, or "Grandma and Grandad"), the list's name
  (60). Each passes `refuse`: an email address, a link, seven digits in a
  row, `<` or `>` - refused with a reason, never quietly changed. No
  price, no shop.
- **A present** is `{what, to, from, th, at}`, id `w` and eight hex
  digits, 200 to a list. All three words are needed. `th` (thanked for)
  only on a real `true`.
- **One door** (`act`): `gift` (note or correct; the page chooses the id,
  so the same tap twice notes it once; a NEW present is never thanked for,
  whatever the page says; a correction changes only what differs and
  never `th` or `at`), `ungift`, `thank` (`{id, on}`: one present),
  `thanks` (`{to, from, on}`: a whole note - every present that giver gave
  that person, names matched by `fold`, only the ones that differ
  written), `details`. A change is `{set, del}` of dotted keys; the same
  thing twice writes nothing and the version does not move.
- **Names fold by case** (`fold`): "mia" and "Mia" are one person,
  "grandma jo" and "Grandma Jo" one giver; the first spelling typed is the
  one shown. Nothing is rewritten in the stored present. "Gran" and
  "Grandma Jo" are two givers: the buttons are what keep spellings the
  same, and a present can be corrected.
- **Nothing derived is stored**: each person's pile, the notes (one per
  giver and person, `done` when every present in it is ticked), the
  givers and how many notes each has left, the counts - all from
  `plan(view)`. **A new present from someone already thanked opens their
  note again** (tested): the note is not done.
- **`noteText`** and `inline`: a present reads lower-case in the sentence
  only when it starts with a capital followed by a small letter
  ("Scooter" becomes "scooter"); "iPad case", "LEGO set" and "2 books"
  are left as typed. "Lego" does become "lego" - the price of not
  shouting "Scooter" mid-sentence; it is a start and people edit it.

## The data

**Until it is put on a link, a list is only on the phone**
(`localStorage`, `whofrom-list-v1`): the page applies the same `act`
itself. Nothing is sent.

**On a link**: `POST /api/lists` sends what the phone holds (cleaned by
`cleanList`; nothing else posted is read) and answers, once, with an id
and a key. From then on:

- `lists/<id>` - ONE versioned document: `{title, v, share, gifts:
  {<wid>: present}, createdAt, updatedAt}`.
- **The link is `#l=<id>.<key>`.** The key (128 random bits) is stored as
  it is. The page reads it from the fragment, takes it out of the address
  bar at once, keeps it (`whofrom-share-v1`) and sends it only in the
  **`X-Whofrom-Link` header** - never in a URL, so it is in no log.
- **Whoever holds the link can read and change the list, and switch the
  link off.** It is for the other adult in the room.
- **Every change is decided on the current document inside a
  transaction** (`transactKeys`), so two people noting at once both land,
  and one note ticked twenty times writes once (tested). The time on a
  present noted on a link is the server's.
- **The same 404, word for word**, for an unknown id, a malformed one, a
  wrong or missing key and a deleted list.
- **Expiry on read: 90 days** after the last change - long enough for the
  thank-yous of even a slow January. No timer. Switching the link off
  deletes the document at once; each phone keeps its copy.
- The page re-reads a list on a link (`?since=<version>`) every 8 seconds
  while it is showing. **A redraw keeps a present that is half typed**
  (the three boxes and the focus are carried across - tested in a
  browser). An answer that arrives after the page has moved on is dropped
  (`if (state.share !== sh) return`), as in Returnable.
- **`clock`** (exported from `server.js`) is the server's one "now".

### Privacy, said plainly

What each present was, two first names and a tick. No surname, no price,
no email address, phone number, postal address or account id, and nothing
about who opened a list. This is a list of children's first names and
their presents; it is kept to that.

### Limits (per instance, in memory: they slow a script, not a determined one)

10 new lists on a link per address an hour; 30 distinct wrong ids or
keys per address in 15 minutes (the same dead link asked for again is not
counted twice); 600 writes per address and 400 per list in 10 minutes;
bodies 64 KB (a full list fits in one request - tested); 200 presents.

## The look

The lab's house style (`public/app.css` opens with the rules): white page,
hairlines, system fonts, one accent - a fir green, `#3e5e42`, for the
brand dot, links and the primary button (`#b9dcbd` in the dark theme). On
phones a floating pill (Presents, Thank-yous, More); from 900px the same
in the header. No animation beyond colour transitions, all inside
`prefers-reduced-motion: no-preference`. **No style attribute anywhere.**
A tick is a pill button with `aria-pressed` and "Mia to Grandma Jo:" in a
visually hidden prefix. Its class is `.mk`, never `.mark` (the brand
dot's). The name buttons are read back by index from lists the page
built, never from the DOM into HTML.

**The lab card's colours** are that green and a gingerbread brown,
`#3e5e42` and `#b0622c`: 12.1 (12.14) from Fluent and 12.1 (12.13) from
Leash, and 20+ from every card whose own test demands 20. White text
holds 7.28:1 and 4.54:1. This test pins 12.1, as Mislaid's did the day
before: a search of the whole cube on a 2-step grid found 186 colours at
11.5 or more. The rule needs Erik's decision: see `challenge/CLAUDE.md`
"Lab card colours". The emoji is the love letter.

## Local run and tests

```
npm run dev     # memory store, at http://localhost:8210/whofrom/
npm test        # the rules first, then end to end over HTTP under a /whofrom mount
```

`WHOFROM_MEMORY=1` **throws on Cloud Run**. There is no fake-AI switch
because there is no AI. `test/run.js` (24 tests): text; ids and the link;
noting a present; ticking; where the thank-yous stand; a note's start;
what the page is sent and expiry; putting a held list on a link; no clock
and no dice; the example; contrast and the lab card; the page's promises;
the copy and the switches; and over HTTP: signed out, cross-site writes,
putting a list on a link, two phones on one list, many taps at once, the
same 404, expiry, the limiters, hostile input, the account, and what the
store holds.

The shared files (`lib/identity.js`, `identity-store.js`, `byok.js`,
`stripe.js`, `webauthn.js`; `public/verify-banner.js`) are synced copies -
edit them in `eriks-projects/shared/`. The server, the store, the link
half of the page and the HTTP tests follow Platter.

## Routes

Public: `GET /api/health`, `/healthz`, the page. A list on a link (the
`X-Whofrom-Link` header): `POST /api/lists`, `GET /api/l/:id`
(`?since=t`), `POST /api/l/:id/act`, `DELETE /api/l/:id`. The shared
account at `/api/auth`.

## Not built, on purpose

- Writing the note with a model. The natural call, behind the lab's usual
  gates - and the one a grandparent would least want to learn about.
- Sending anything: no addresses are held, and none should be.
- Photos of a present, or of a child holding it for the card.
- Speaking a present instead of typing it. The browser's speech
  recognition sends audio to its maker's servers; the page would have to
  say so, and Christmas morning is loud.
- What each present cost, or evening the piles (Stashed counts presents
  before the day).
- Presents GIVEN, and whether a thank-you came back.
- "Next year": keep the people and the givers, clear the presents.
- Merging two spellings of one giver. Correct the present instead.
- Reminders: nothing is pushed. The count on the first tab is the nudge.
- Working with no signal from a cold start (no service worker). Once the
  page is open a list that is not on a link needs no network at all.

## Security

A script CSP on every page; no inline `<script>`, `on*=` or `style=`;
clicks by one `data-act` listener, forms by one `submit` listener. Every
non-GET `/api/*` outside the shared account refuses another site's request
(403) and a body that is not JSON (415). Every name is untrusted: cleaned
in the core, escaped on render, and the note's start is drawn as escaped
text and copied from `textContent`. `Referrer-Policy: no-referrer` and
`noindex` on the list APIs. Only the app's own errors reach the page in
their words. Ids are checked against their shape before they are ever
used as a key; `thanks` matches by folded name and never builds a key
from one; and a list put on a link takes nothing from the page but its
name and presents (a posted `share`, `v`, `id` or `createdAt` is ignored -
tested).

## Commit and PR conventions

Never put a Claude session link in anything pushed to GitHub. See the repo
root CLAUDE.md.
