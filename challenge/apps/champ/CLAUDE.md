# For Claude: Champ

Run the tournament from your phone - the bracket, the tables and who's up
next, live on every phone in the room.

Built 2026-11-29 as drop #75. An **everyday** app by kind (Stroll, the day
before, was a business drop), so the next regular drop is a business one.
No holiday that day, and the ideas inbox was empty.

## Why it exists

Every family gathering, office and club ends up with a ping-pong, cornhole,
pool or video-game tournament, and one person running it on the back of an
envelope: who plays whom, who had the bye, which table is free, who is up
next, and an argument about whether the organizer fixed their own side of
the bracket. Champ is that envelope on every phone, with the draw made by
the server's dice.

It is **not a repeat** of Pencil (keeps score across games all year),
Pickup (who's in, fair teams, who owes for the court) or Rota (shifts). It
runs ONE tournament: a draw, matches, tables, a champion.

## What it does

- **A tournament in a minute, no sign-in** (`#new`): the organizer's first
  name, the tournament's name, the game (optional), **knockout** or **round
  robin**, how many matches can be on at once (1-8 "tables"), whether anyone
  who joins may record a result (default yes), whether people may add
  themselves until it starts (default yes), and the players, one to a line.
- **One link** (`#join=CODE`, or the six-character code, or the QR square):
  a first name and you are in the room. Before the start a joiner can add
  themselves to the draw (first name or a team name) and take themselves
  back out; anyone can tell their phone "this is me".
- **Start** (organizer): shuffle (the server's `crypto.randomInt`) or keep
  the order listed (first listed = top seed). Any number of players: byes
  are worked out and go to the top seeds.
- **Now**: what this phone's player does next ("You're on now - Table 2 - v
  Leo", "2 matches before yours", "waiting for the winner of A v B", "out"),
  progress, the match on each table, up next, the latest results. When it
  is over: the champion, and a line to share.
- **Bracket / Table**: the knockout's rounds (one at a time on a phone, all
  side by side from 900px), or the round robin's standings and fixtures.
- **A result**: tap a match; both scores, or just who won (or a draw, in a
  round robin). Anyone in the room records one that is not in yet; only the
  organizer changes or clears one.
- **Players**, **More** (the link, how this one runs, the phones that
  joined with a Remove button for the organizer, start over, delete, leave).
- **See one in full swing** (`#try`): the Garage Ping-Pong Cup, eight
  players on two tables with three matches played, as Maya (on now) or as
  the organizer - or a five-player round robin. Drawn by the same code and
  changed by the same rules, in memory only.

**Where it lives:** `challenge/apps/champ`, served at
`challenge.strongtechnicalconsulting.com/champ/`, data in `champ_*`
collections of the lab's `challenge` database. See `challenge/CLAUDE.md`.
Every browser URL is relative to `BASE`; keep it that way.

## No model

**No model is called anywhere in Champ**, and the page claims none (tested:
the server has no client, `package.json` has no SDK). A bracket is
arithmetic; there was nothing a model would do better than a rule. The
shared account is mounted only so an organizer can open their tournament on
a second phone.

## The rules: `public/champ-core.js`

One UMD rules file, run three times (the page, the server, the tests). **No
clock and no dice**: `now`, every new id and the shuffle are handed in
(tested by reading the source).

- **Text.** Every text field passes `refuse`: an email address (an @ of any
  width), a link, seven digits in a row, markup - refused with a reason,
  never quietly changed. A person's first name is letters only, 20 at most;
  a player may be a team ("Dad & Leo", "Team 2"), 24 at most. Two players
  cannot share a name (compared without case or accents).
- **The bracket** (`schedule`, `seedSlots`): the standard seed positions
  (`[1,8,4,5,2,7,3,6]` for eight), so 1 meets the lowest and 1 and 2 can
  only meet in the final; the bracket is the next power of two and the
  missing seeds are byes, which therefore go to the top seeds and never
  meet each other. Tested for every size from 2 to 32: n players is n-1
  matches, and with the higher seed always winning, 1 beats 2 in the final.
  Match ids are `r<round>m<index>`; a later round's players are the winners
  of the two matches under it, worked out on read - **nothing derived is
  stored**, only `order` and `res`.
- **The round robin**: the circle method (an odd number gets a ghost, so
  one player sits each round out; ids keep the gap). 12 players at most (66
  matches). **Standings**: two points a win, one a draw; level on points
  goes to the results between the level players, then score difference,
  then score for; level on all of it shares the place - and the title.
- **The tables** (`tablesChange`): a match keeps its table until it has a
  result; a free table takes the next match in order whose players are not
  already playing. Run inside every result (and a change in the number of
  tables), so the result and the next call are ONE write. `on` is the only
  scheduling state stored; junk in it is dropped on read.
- **A result** (`report`): both scores (0-999) or just `w` (`a`, `b`, `d`);
  a knockout refuses a draw. A member records only a match that has no
  result (and only if `open`); the organizer changes or clears one. **In a
  knockout a result is fixed once the match it feeds has been played** (409,
  "Clear that one first"), so a stored result can never sit under players
  who did not play it - and `schedule` ignores one that somehow does.
- **One door for the organizer** (`act`): `details`, `addplayers`, `rename`,
  `delplayer`, `start`, `restart`, `kick`. Players and format are fixed once
  it has started; starting over keeps the players and clears the rest.
- **One door for anyone** (`me`): `claim` (which player this phone is - it
  only changes what that phone is told), `signup`, `withdraw` (only a
  player that phone added: `players.<id>.by` is its tag).
- **What each phone is shown** (`view`): shaped like the document, so the
  page runs the same `schedule`/`standings`/`nextFor` on it. **Never a key
  hash, an account tag or a phone's tag** - except that the organizer gets
  the phones' tags, to remove one.

## The data (no account)

- `cups/<id>` - ONE versioned document: `{code, title, game, format,
  tables, open, signup, v, host: {name, keyHash, owner?, pid?}, players:
  {<pid>: {name, ts, by?}}, members: {<tag>: {name, ts, pid?}}, started,
  order, res: {<match id>: {w, sa?, sb?, at, by}}, on: {<match id>: table},
  createdAt, updatedAt}`. One document is right here (unlike Stroll's
  cards): at most 32 players and 120 phones, and a result has to move the
  bracket and the tables in the same transaction.
- **Every change is decided on the current document inside a transaction**
  (`change()` in `server.js`, through the store's `transactKeys`), so twenty
  phones recording one match leave one result (tested). The Firestore
  backend's `transactKeys` hands back the document as it WAS, so `change()`
  works out what was written with `Core.patch` rather than trusting the
  return.
- `mine/<owner tag>` - a signed-in organizer's list.
- **A browser is known by `champ_k`**, an HttpOnly cookie (22 random
  characters, `Path` = the app's base, SameSite=Lax), minted only once a
  start or a join was accepted. Stored only as `tag` = sha256("champ
  browser v1:" + key + ":" + cup id) - a key in `members`, or
  `host.keyHash`. Different in every cup.
- **The same 404, word for word**, for an unknown id, a malformed one, one
  that expired and one that is not yours.
- **Expiry on read: 30 days** after the last change (`updatedAt`), by id or
  by code: the read that finds it deletes it. No timer.

### Privacy and fairness, said plainly

First names, team names and results; nothing else is collected, held in
code (`refuse`, `cleanName`, `cleanPlayer`). Anyone with the link can join
and, by default, record a result that is not in yet - that is the point (a
family, not a league). What stands against mischief: every result carries
the first name that recorded it, only the organizer can change one, the
organizer can remove a phone or close recording to everyone else, and
joining and guessing are limited. The page does not claim more.

### Limits (per instance, in memory: they slow a script, not a determined one)

32 players a knockout, 12 a round robin, 120 phones a cup (refused, never
cut); 10 new cups and 60 new phones per address an hour; 30 distinct wrong
codes or ids per address in 15 minutes; 900 writes per address and 200 per
browser in 10 minutes; bodies 16 KB.

## Signed in (free): the organizer's other phone

`POST /api/c/:id/keep` (organizer only) writes `host.owner` = an HMAC of
the account id AND the cup id ("champ seat v1") and adds the cup to
`mine/<tag>` (the tag an HMAC of the account id, "champ owner v1"; 30
kept). Signed in on another phone, that account is the organizer. A
member's seat is never tied to an account.

## Offline

`public/sw.js` (network first, this app's own files only, never `api/`)
plus the last copy of the tournament in `champ-last-v1`: once loaded, the
bracket opens with no signal. **A result needs the network and is not
queued** - the ribbon says so. Every phone inside a tournament re-reads it
every 5 seconds while visible (`?since=` answers `{same: true}` when
nothing moved).

## The look

The lab's house style (`public/app.css` opens with the rules): a pure white
page (true black in the dark theme), hairlines, system fonts, one accent -
a blue-ribbon blue, `#1f3fd0` where it carries text on white (`#aebcff` in
the dark theme), the lab card's `#0000ff` as the brand dot. On phones a
floating pill (Now, Bracket or Table, Players, More); from 900px the same
in the header. Sheets are bottom sheets on phones and dialogs from 900px.
The one moment of motion is the cup landing when a champion is crowned
(`.champ.just .cup`), inside `prefers-reduced-motion: no-preference` like
every transition. No style attribute anywhere: a bar's width is a class
(`.p0`-`.p20`), a bracket's columns are a class (`.cols1`-`.cols5`).

**The lab card's colours** are that blue and a midnight aubergine,
`#0000ff` and `#18002a`, picked by Stroll's rule (no colour is 20+ in CIE
Lab from every card any more): 20+ from every card whose own test demands
20 of every other card, otherwise the farthest free - 18.1 and 19.4 from
their nearest neighbours. Champ's test holds 18+ against the cards that
existed when it dropped and asks nothing of later ones.

## Local run and tests

```
npm run dev     # memory store, at http://localhost:8187/champ/
npm test        # the rules first, then end to end over HTTP under a /champ mount
```

`CHAMP_MEMORY=1` **throws on Cloud Run**. There is no fake-AI switch
because there is no AI. `npm test` runs with
`REQUIRE_VERIFIED_FOR_FREE_AI=0` like every lab app. `test/run.js` (31
tests): text; codes; a cup's details; the bracket at every size; the round
robin; its table and tie-breaks; the tables; a result; the organizer's
door; what anyone does for themselves; what is next for a player; what
each phone is shown; the words; the examples; storage; contrast and the
lab card; the page's promises; the copy and the switches; and over HTTP:
signed out, cross-site writes, starting and joining, a whole knockout, the
shuffle, many phones at once, organizer-only changes, what a member is
never sent, the same 404 and expiry, the limiters, hostile input, the
account on a second phone, and what the store holds.

The shared files (`lib/identity.js`, `identity-store.js`, `byok.js`,
`stripe.js`, `webauthn.js`; `public/passkey-client.js`, `verify-banner.js`)
are synced copies - edit them in `eriks-projects/shared/`. `public/qr.js`
is the lab's vendored encoder (Stroll's copy, renamed `ChampQR`).

## Routes

Public: `GET /api/health`, `/healthz`, `/api/me`, `/sw.js`, the page. No
account: `POST /api/cups`, `GET|POST /api/join/:code`, `GET /api/c/:id`
(`?since=t`), `POST /api/c/:id/result`, `POST /api/c/:id/me`, `DELETE
/api/c/:id/me`; organizer: `POST /api/c/:id/act`, `DELETE /api/c/:id`.
Signed in: `GET /api/mine`, `POST /api/c/:id/keep`, `DELETE
/api/mine/:id`. The shared account at `/api/auth`.

## Not built, on purpose

- Double elimination, a third-place match, groups followed by a knockout,
  a double round robin, Swiss pairing.
- Late entries or withdrawals once it has started (record the walkover as a
  result, or start over).
- Best-of-N sets: a match has one score.
- Queued offline results; push ("you're up" is on the page, not a
  notification); a TV/kiosk view; printing the bracket properly.
- A second organizer; names for the tables; rest time between a player's
  matches.
- Anything about a person beyond a first name; any model call.

## Security

A script CSP on every page; no inline `<script>`, `on*=` or `style=`;
clicks by one `data-act` listener. Every non-GET `/api/*` outside the
shared account refuses another site's request (403) and a body that is not
JSON (415). Every name is untrusted: cleaned in the core, escaped on
render. `Referrer-Policy: no-referrer` and `noindex` on the cup APIs. Only
the app's own errors reach the page in their words. The map keyed by typed
names has no prototype (a player called "constructor" is just a player -
tested), and a match id is checked against the schedule before it is ever
used as a key.

## Commit and PR conventions

Never put a Claude session link in anything pushed to GitHub. See the repo
root CLAUDE.md.
