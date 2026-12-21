# For Claude: Nextup

Take a number, without the machine. A walk-in queue for a small counter:
staff add people as they arrive and call the next; customers get a link
to a board that shows who is being served, the numbers waiting and - for
the number they type - how many are ahead and about how long.

Built 2026-12-21 as drop #98, the day's daily drop. A **business** app by
kind (Stashed, the day before, was an everyday one), so the next regular
drop is an everyday one. No holiday that day; nothing was spiking or
rising in Friction; the ideas inbox was not read (the session had no
Lab-data token). The last shopping week on purpose.

## Why it exists

A barber the Saturday before Christmas, a deli counter, a phone-repair
desk, a gift-wrap table: a line out of the door, people who give up
because they cannot tell how long it is, and a member of staff answering
"how long?" instead of serving. The ticket machines and paging systems
that fix it cost money and a contract. A phone behind the counter and a
link on a sign by the door do the same job.

It is **not a repeat** of Rush (holiday preorders with pickup slots and a
pickup line for orders already placed), Champ (a tournament's "who's up
next"), Rota (staff shifts), Seated (who sits where) or Pickup (a game's
players). Nothing else in the lab or the portfolio runs a walk-in queue
with numbers.

## What it does

- **Queue** (the first tab, for staff): "Call 14" (the next number);
  "Now serving" with Done and More for each; "Waiting" in number order,
  each with how many are ahead, about how long, and how long they have
  been here; "Add someone" - an optional first name, how many, and
  "Give ticket 15". "More" on a ticket: call it now (out of turn), "They
  left" / "Didn't answer", "Put back in the line".
- **Board**: what customers see, as a preview, and the board link to copy
  or send.
- **More**: put the queue on a link (two links: staff and board), the
  counter's name, minutes a customer (0 = work it out), a new day, the
  example, start again, what is kept.
- **The customers' page** (`#v=<id>.<key>`): the counter's name, "Now
  serving" in big numbers, the numbers waiting, and "Your number" - type
  it and see "3 ahead of you · about 12 min", "you're next", or "it's
  you. Come to the counter." Nothing to run the queue with.
- **First visit**: a landing screen; "Start a queue" starts an empty one.
- **See one** (`#try`, or the button): a made-up barbershop, two chairs
  busy, five waiting, six served. In memory only.

**Where it lives:** `challenge/apps/nextup`, served at
`challenge.strongtechnicalconsulting.com/nextup/`, data in `nextup_*`
collections of the lab's `challenge` database. See `challenge/CLAUDE.md`.
Every browser URL is relative to `BASE`; keep it that way.

## No model

**No model is called anywhere in Nextup**, and the page claims none
(tested: the server has no client, `package.json` has no SDK). The shared
account is mounted at `/api/auth` only so the lab's one sign-in and its
confirm-your-email banner behave here as everywhere; nothing in the app
asks for it, and being signed in opens nothing (tested).

## What it must never claim

- **It messages nobody.** No text, no call, no push: customers look at
  the board when they like. The page says so twice and the test refuses
  "we'll text", "notify you" and "SMS". Sending a text needs a provider,
  a secret, phone numbers and consent: see "Not built".
- **The wait is an estimate, not a promise** - said on the board's page
  and under "What this keeps". Before three people have been served (and
  with no minutes typed) there is no number of minutes at all, only how
  many are ahead.
- **The board shows numbers and never a name.** See "The board" below;
  this is enforced on the server, not by the page.

## The rules: `public/nextup-core.js`

One UMD rules file, run three times (the page, the server, the tests). **No
clock and no dice**: `now` and every id are handed in (tested by reading
the source).

- **Text.** The counter's name (60) and an optional first name on a
  ticket (24). Each passes `refuse`: an email address, a link, seven
  digits in a row (so no phone number), `<` or `>` - refused with a
  reason, never quietly changed.
- **A ticket** is `{n, name, size, s, at, calledAt, endAt}` under
  `tix.<id>`. Its **id** is `k` and eight hex digits, chosen by the page
  so the same tap sent twice adds once. Its **number** `n` is given by
  the rules: `seqOf(doc) + 1`, decided inside the server's transaction,
  so twenty phones adding at once get twenty numbers in a row (tested).
  `seq` is the last number given; a number is never reused in a day.
  `size` is 1 to 12. 300 tickets a day.
- **Where a ticket stands** (`s`): `w` waiting -> `c` called -> `d` done,
  or `x` left from waiting or called.
- **One door** (`act`): `add`; `call` (waiting -> called; **calling a
  ticket already called writes nothing**, which is what makes two people
  tapping "Call next" call one customer - the page sends `call` for the
  first waiting ticket's id, never a bare "next"); `done` (called only);
  `gone`; `back` (anything -> waiting, times cleared, in its old place by
  number); `newday` (every ticket goes, `seq` 0); `details` (name;
  `mins`, a whole number 0 to 120). A change is `{set, del}` of dotted
  keys; the same thing twice writes nothing and the version does not move.
- **The pace** (`pace`): the minutes typed, if any. Otherwise the
  **median** of called-to-done for the last ten served, once three have
  been - a median so one two-hour job does not double everyone's wait
  (tested) - rounded to a whole minute, at least 1. Tickets that left
  are not counted. `null` when there is not enough to say.
- **The wait** (`plan`): for the i-th waiting ticket, `(i + 1) * pace /
  desks`, where `desks` is how many are being served right now, at least
  one. It is deliberately simple and it is labelled "about".
- **Nothing derived is stored**: who is being served, the line, how many
  ahead, the wait, how many people, the pace - all on every read.
  `place(v, n, now)` answers for one number.

## The data, the two links and the board

**Until it is put on a link, a queue is only on the phone**
(`localStorage`, `nextup-list-v1`): the page applies the same `act`
itself. Nothing is sent.

**On a link**: `POST /api/lists` sends what the phone holds (cleaned by
`cleanList`: numbers must be whole, positive and not repeated; `seq` is
worked out from the tickets, whatever was posted) and answers, once, with
an id and **two keys**. From then on:

- `lists/<id>` - ONE versioned document: `{title, mins, seq, v, share,
  look, tix, createdAt, updatedAt}`.
- **`share` is the staff key; `look` is the board's key** (as in
  Shutters, whose `canOpen` this is). The staff link is `#l=<id>.<key>`:
  out of the address bar at once, kept (`nextup-share-v1`), sent only in
  the **`X-Nextup-Link` header**. The board link is `#v=<id>.<key>`: it
  stays in the address bar so a customer can reload, still travels only
  in the header, and the page stores nothing on their phone.
- **The board.** A read with the board's key is answered with
  **`board(doc)`**, not `view(doc)`: the same queue with every name and
  party size removed and the tickets keyed `n<number>` instead of by id.
  So a customer's browser is never sent a name, a size or a ticket id,
  whatever the page does with it (tested over HTTP by reading the raw
  response). `plan` and `place` read a board through `rowsOf` and give
  the same answers as for the queue (tested). **Any new field on a
  ticket must be considered for `board` before it ships.**
- **A board key can only read.** Any write or delete with it is the
  same 404, word for word, as a wrong link (tested on every action).
- **A staff read is told the board's key** so a second phone can show
  the link. Neither key is in `view` or `board`.
- **Every change is decided on the current document inside a
  transaction** (`transactKeys`).
- **The same 404** for an unknown id, a malformed one, a wrong or
  missing key, another queue's key of either kind, and a deleted queue.
- **Expiry on read: 60 days** after the last change; a read does not
  reset it and writes nothing. Switching the links off deletes at once.
- The staff page re-reads every 5 seconds (`?since=<version>`), a board
  every 8. A board that finds its queue gone says so and stops.
- **`clock`** (exported from `server.js`) is the server's one "now":
  every `at`, `calledAt` and `endAt` on a shared queue is the server's
  time, whatever a phone's clock says.

### Privacy, said plainly

A counter's name; per ticket a number, an optional first name, how many,
and three times. No phone number (one typed as a name is refused), no
email address, no account id, and **nothing about who watched the board**
(a read writes nothing - tested). "Start a new day" removes the day's
tickets, names included.

### Limits (per instance, in memory: they slow a script, not a determined one)

10 new queues on a link per address an hour; 30 distinct wrong ids or
keys per address in 15 minutes (the same dead link asked for again is not
counted twice, so a board left open on a switched-off queue is never
blocked); 600 writes per address and 400 per queue in 10 minutes - a
counter adding, calling and finishing a customer a minute is 30 writes in
ten; bodies 64 KB (a full day fits - tested); 300 tickets a day. **Reads
are not limited** beyond the wrong-link counter, and a board polls every 8
seconds: fifty customers watching is about six reads a second on one
document. That is fine at this scale; if a board is ever put on a busy
screen wall, a 5-second `max-age` on a board read is the first thing to
add.

## The look

The lab's house style (`public/app.css` opens with the rules): white page,
hairlines, system fonts, one accent - a counter slate, `#3c444e`, for the
brand dot, links, the number being served on the board and the primary
button (`#c9d3df` in the dark theme). The number being served is green
on the staff page, beside the words "Being served". On phones a floating
pill (Queue, Board, More); from 900px the same in the header. No
animation beyond colour transitions, all inside `prefers-reduced-motion:
no-preference`; nothing flashes or sounds when a number is called.
**No style attribute anywhere.** Redrawing the queue keeps a name that is
half typed.

**The lab card's colours** are that slate and a dark oxblood, `#3c444e`
and `#321a1a`: 12.6 (12.60) from Leash and 12.8 (12.84) from As Filed,
and 20+ from every card whose own test demands 20. White text holds
9.86:1 and 16.18:1. This test pins 12.5; twelve colours were left at 12.4
or more. The rule needs Erik's decision: see `challenge/CLAUDE.md` "Lab
card colours". The emoji is the bellhop bell.

## Local run and tests

```
npm run dev     # memory store, at http://localhost:8207/nextup/
npm test        # the rules first, then end to end over HTTP under a /nextup mount
```

`NEXTUP_MEMORY=1` **throws on Cloud Run**. There is no fake-AI switch
because there is no AI. `test/run.js` (28 tests): text; ids and the
links; giving out numbers; a ticket's journey; a new day and details; the
pace; where the queue stands; the board; a customer's place; what is kept;
putting a held queue on a link; no clock and no dice; the example;
contrast and the lab card; the page's promises; the copy and the
switches; and over HTTP: signed out, cross-site writes, putting a queue
on a link, **the board link reads and nothing else**, two staff phones on
one queue, many taps at once (twenty numbers in a row), the same 404,
expiry, the limiters, hostile input, the account, and what the store
holds.

The shared files (`lib/identity.js`, `identity-store.js`, `byok.js`,
`stripe.js`, `webauthn.js`; `public/verify-banner.js`) are synced copies -
edit them in `eriks-projects/shared/`. The server, the store, the two-key
link code and the HTTP tests follow Shutters.

## Routes

Public: `GET /api/health`, `/healthz`, the page. A queue on a link (the
`X-Nextup-Link` header): `POST /api/lists`; `GET /api/l/:id` (`?since=t`;
the staff key is sent the queue, the board key the board);
`POST /api/l/:id/act` and `DELETE /api/l/:id` (the staff key only). The
shared account at `/api/auth`.

## Not built, on purpose

- **Texting a customer when they are nearly up.** A provider, a secret
  on the service, phone numbers stored and consent rules: new
  infrastructure and Erik's call. The landing already holds a mail key;
  nothing here holds a messaging one.
- **Customers adding themselves** from the board link. It would make the
  read-only link a write link and the queue a target for a script; a
  staff member adds people. A third key that can only `add`, with its own
  limiter, would be the shape.
- More than one line (a queue per barber, or "cut" versus "shave").
- Appointments mixed in with walk-ins.
- A sound or a flash on the board when a number is called.
- Ticket numbers on paper: a customer is told theirs, or reads it off
  the staff phone.
- Statistics across days: a new day clears it.
- Working with no signal from a cold start (no service worker).
- Any model call.

## Security

A script CSP on every page; no inline `<script>`, `on*=` or `style=`;
clicks by one `data-act` listener, forms by one `submit` listener. Every
non-GET `/api/*` outside the shared account refuses another site's request
(403) and a body that is not JSON (415). Names are untrusted: cleaned in
the core, escaped on render, and never sent to a board. `Referrer-Policy:
no-referrer` and `noindex` on the queue APIs. Only the app's own errors
reach the page in their words. Ids are checked against their shape before
they are ever used as a key; a ticket's number, state and times are the
rules' and the server's, never the page's (a posted `n`, `s` or `at` on
`add` is ignored - tested); and a queue put on a link takes nothing from
the page but its name, minutes and tickets (a posted `share`, `look`,
`v`, `id`, `seq` or `createdAt` is ignored - tested).

## Commit and PR conventions

Never put a Claude session link in anything pushed to GitHub. See the repo
root CLAUDE.md.
