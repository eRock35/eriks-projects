# For Claude: Yoink

Run the white elephant gift swap from everyone's phones - whose turn it is,
who holds what, how many steals each gift has left and which are locked.

Built 2026-12-01 as drop #77. An **everyday** app by kind (Aisle, the day
before, was a business drop), so the next regular drop is a business one.
No holiday that day, and the ideas inbox was empty. December is white
elephant season; the Christmas table's seeds (gift budget, secret Santa,
thank-you notes) are left for the 25th - this is a different game.

## Why it exists

A white elephant (a Yankee swap, a dirty Santa) is the gift exchange where
each person in turn opens a wrapped gift or steals one already opened, and
whoever is stolen from goes again. By the fifth gift nobody remembers whose
turn it is, how many times the waffle iron has been stolen, whether it can
be stolen back, or whether the organizer rigged who goes last. Yoink is the
referee: the order from the server's dice, the rules in code, the state on
every phone.

Erik's standing ask for group apps is that they work **when he is not with
the people** (he travels). So there are two ways to play: in one room, and
**apart** - everyone wraps a gift here in secret, opens by number on a
video call, and the end says who posts what to whom.

It is **not a repeat** of Kindly (who to buy for and what), Ajar (an advent
calendar), Champ (runs a competition's draw and results), Pencil (keeps
score) or Dibs (splits a bill). It runs ONE gift swap.

## What it does

- **A swap in a minute, no sign-in** (`#new`): the organizer's first name,
  the swap's name, a line about the gifts ("$20 limit, wrapped"), **in one
  room** or **apart**, how many steals lock a gift (1-5, 3 unless said),
  whether the first player gets a trade at the end (default yes), whether
  anyone who joined may tap for whoever is up (default **no**), whether
  people may add themselves (default yes), and the players, one to a line.
- **One link** (`#join=CODE`, the six-character code, or the QR square): a
  first name and you are in. Before the start a joiner adds themselves (and
  can take themselves back out), or tells the phone which listed player
  they are. **One phone to a name**: a name is a seat that takes turns.
- **Start** (organizer): shuffle (the server's `crypto.randomInt`) or keep
  the order listed. Three players at least, forty at most.
- **Now**: the turn card ("It's your turn", "Leo stole your waffle iron -
  you're up again", "Turn 4 of 8 - Leo is up", the last trade), what this
  phone's player holds or how many turns off they are, every opened gift
  (who has it, the steal pips, Steal / Just moved / Locked), what is still
  wrapped, the latest moves. Over: who went home with what, the most
  fought-over gift, lines to share.
- **Order** (the turn order and what each holds), **Moves** (every move,
  newest first; the organizer can take the last one back), **More** (the
  link, the rules of this swap, the phones, start over, delete, leave).
- **Apart**: before the start each player wraps a gift (types what it is);
  the organizer can wrap one for someone with no phone. At the start the
  server numbers the gifts in an order of its own. A player opens a number;
  only then is what is inside sent to anyone. Nobody opens their own unless
  it is the last one left. At the end every row says who brought it.
- **See one mid-swap** (`#try`): the Office White Elephant, eight players,
  four gifts open, three steals, and the visitor (Maya) just robbed and up
  again - as Maya or as the organizer - or the Cousins' Swap played apart.
  The same code and the same rules, in memory only.

**Where it lives:** `challenge/apps/yoink`, served at
`challenge.strongtechnicalconsulting.com/yoink/`, data in `yoink_*`
collections of the lab's `challenge` database. See `challenge/CLAUDE.md`.
Every browser URL is relative to `BASE`; keep it that way.

## No model

**No model is called anywhere in Yoink**, and the page claims none (tested:
the server has no client, `package.json` has no SDK). The game is a small
state machine; there was nothing a model would do better than a rule. The
shared account is mounted only so an organizer can open their swap on a
second phone.

## The rules: `public/yoink-core.js`

One UMD rules file, run three times (the page, the server, the tests). **No
clock and no dice**: `now`, every new id and both shuffles are handed in
(tested by reading the source).

- **Text.** Every text field passes `refuse`: an email address (an @ of any
  width), a link, seven digits in a row, markup - refused with a reason,
  never quietly changed. A first name is letters only, 20 at most; a player
  24; what a gift is, 40 (`cleanWhat`, never empty).
- **Nothing derived is stored.** The swap keeps `order` and `log` (the
  moves); whose turn it is, who holds what and what is locked are worked
  out by `state(doc)` on every read, by replaying the log through `step`.
  **A stored move the rules would refuse is skipped, never obeyed** (tested
  with junk in the log).
- **A move** is `{t, p, at, by}` plus `what` (open, in one room), `n`
  (open, apart) or `g` (steal / swap). `p` is always whoever was up - a
  phone cannot name anyone else - and `by` is the first name on the phone
  that tapped.
- **The game** (`step`): turns go in `order`; on yours you open or steal.
  Whoever is stolen from goes at once. **A gift cannot change hands twice
  in one turn** (`moved`), which is both "no stealing straight back" and
  why a turn always ends. A gift stolen `steals` times is `locked`. A turn
  ends when a gift is opened, so there is always a wrapped gift for whoever
  ends up empty-handed. When every gift is open, **the last trade**
  (`finale`): the first player, who never had anything to steal, may `swap`
  for any gift that is not locked, or `keep` - unless it is switched off,
  their own gift is locked, or nothing is free. Gift ids are `g<number>`:
  the order opened (in one room) or the wrapped number (apart).
  Tested: every size from 3 to 40, and 300 random games in which nobody
  ever holds two gifts and none is lost.
- **Who may tap** (`mayPlay`, `play`): the organizer for anyone; a phone
  for the player it claimed, on their go; anyone who joined only when
  `open` is exactly `true`. `play` takes **`k`**, how many moves that phone
  had seen: a tap from a stale screen is a 409 `stale` ("Something just
  changed - look again") rather than a move made for the next person. The
  page always sends it.
- **One door for the organizer** (`act`): `details` (name, line, `open`,
  `signup` at any time; where, steals and the last trade only before the
  start), `addplayers`, `rename`, `delplayer`, `wrapfor`, `start`, `undo`
  (drops the last move), `restart`, `kick`.
- **One door for anyone** (`me`): `claim` (409 `taken` when another phone
  has that name), `signup`, `withdraw` (only a player that phone added),
  `wrap` (apart, before the start).
- **What each phone is shown** (`view`): shaped like the document so the
  page runs the same `state` on it. **Never a key hash, an account tag or a
  phone's tag** (the organizer gets the phones' tags, to remove one).
  **Apart, `gifts` and `wrap` never leave the server** until it is over: a
  phone gets `wrapped` (who has wrapped one), its own gift and its own
  number (`you.what`, `you.n`), and what each OPENED gift is, written onto
  the move that opened it. Once the phase is `done`, `wrap` is sent so the
  page can say who brought what. The organizer gets no more than a player -
  except a gift they typed in for someone with `wrapfor`, and the page says
  so there.

## The data (no account)

- `swaps/<id>` - ONE versioned document: `{code, title, note, where,
  steals, finale, open, signup, v, host: {name, keyHash, owner?, pid?},
  players: {<pid>: {name, ts, by?}}, members: {<tag>: {name, ts, pid?}},
  gifts: {<pid>: {what, ts}}, started, order, wrap, log, createdAt,
  updatedAt}`. At most 40 players, 120 phones and 400 moves.
- **Every change is decided on the current document inside a transaction**
  (`change()` in `server.js`, through the store's `transactKeys`), so
  twenty taps on one gift leave one steal (tested). `log` is written whole;
  with `k` and the turn rule two phones cannot both append.
- `mine/<owner tag>` - a signed-in organizer's list.
- **A browser is known by `yoink_k`**, an HttpOnly cookie (22 random
  characters, `Path` = the app's base, SameSite=Lax), minted only once a
  start or a join was accepted. Stored only as `tag` = sha256("yoink
  browser v1:" + key + ":" + swap id). Different in every swap.
- **The same 404, word for word**, for an unknown id, a malformed one, one
  that expired and one that is not yours.
- **Expiry on read: 30 days** after the last change, by id or by code: the
  read that finds it deletes it. No timer.

### Privacy and fairness, said plainly

First names, what the gifts are and the moves; nothing else, held in code.
**No address is ever asked for**, not even apart: the end screen says to
sort out posting between yourselves. Anyone with the link can join and
watch; only whoever is up (or the organizer) moves, every move carries the
first name that tapped it, the organizer can take the last move back or
remove a phone. What it does not stop: a joiner claiming a listed name
that is not theirs before its owner does (the organizer sees the phones
and can remove one). The page does not claim more.

### Limits (per instance, in memory: they slow a script, not a determined one)

40 players and 120 phones a swap (refused, never cut); 10 new swaps and 60
new phones per address an hour; 30 distinct wrong codes or ids per address
in 15 minutes; 900 writes per address and 200 per browser in 10 minutes;
bodies 16 KB.

## Signed in (free): the organizer's other phone

`POST /api/s/:id/keep` (organizer only) writes `host.owner` = an HMAC of
the account id AND the swap id ("yoink seat v1") and adds the swap to
`mine/<tag>` (an HMAC of the account id, "yoink owner v1"; 30 kept).
Signed in on another phone, that account is the organizer. A member's seat
is never tied to an account.

## Offline

`public/sw.js` (network first, this app's own files only, never `api/`)
plus the last copy of the swap in `yoink-last-v1`: once loaded, who has
what opens with no signal. **A move needs the network and is not queued** -
the ribbon says so. Every phone inside a swap re-reads it every 4 seconds
while visible (`?since=` answers `{same: true}` when nothing moved).

## The look

The lab's house style (`public/app.css` opens with the rules): a pure white
page (true black in the dark theme), hairlines, system fonts, one accent -
a ribbon violet, `#7a2bc0` where it carries text on white (`#dbb5ff` in the
dark theme), the lab card's `#a844e4` as the brand dot. On phones a
floating pill (Now, Order, Moves, More); from 900px the same in the header.
Sheets are bottom sheets on phones and dialogs from 900px. Two moments of
motion, both inside `prefers-reduced-motion: no-preference`: the turn card
jolts once when your gift is stolen (`.you.just`), and the bow lands when
the swap is over (`.fin.just .bow`). No style attribute anywhere: a bar's
width is a class (`.p0`-`.p20`). Gift names are typed with their article
("A waffle iron"), so sentences use `inline` / `bare` ("stole a waffle
iron", "your waffle iron").

**The lab card's colours** are that violet and an elephant grey with a
plum cast, `#a844e4` and `#584060`, picked by Stroll's rule: 20+ in CIE Lab
from every card whose own test demands 20, otherwise the farthest free -
18.4 and 17.6 from their nearest neighbours. Yoink's test holds 17+
against the cards that existed when it dropped and asks nothing of later
ones. The emoji is the elephant.

## Local run and tests

```
npm run dev     # memory store, at http://localhost:8190/yoink/
npm test        # the rules first, then end to end over HTTP under a /yoink mount
```

`YOINK_MEMORY=1` **throws on Cloud Run**. There is no fake-AI switch
because there is no AI. `npm test` runs with
`REQUIRE_VERIFIED_FOR_FREE_AI=0` like every lab app. `test/run.js` (35
tests): text; codes; a swap's details; a turn at every size; a steal and
300 random games; a lock; the last trade; who may tap and the stale tap;
junk in the log; the organizer's door; what anyone does for themselves;
apart; what is next for a player; what each phone is shown; the words; no
clock and no dice; the examples; storage; contrast and the lab card; the
page's promises; the copy and the switches; and over HTTP: signed out,
cross-site writes, starting and joining, a whole swap in one room, a whole
swap apart (and what no phone is sent), the shuffle, many phones at once,
organizer-only changes, what a member is never sent, the same 404 and
expiry, the limiters, hostile input, the account on a second phone, and
what the store holds.

The shared files (`lib/identity.js`, `identity-store.js`, `byok.js`,
`stripe.js`, `webauthn.js`; `public/passkey-client.js`, `verify-banner.js`)
are synced copies - edit them in `eriks-projects/shared/`. `public/qr.js`
is the lab's vendored encoder (Stroll's copy, renamed `YoinkQR`).

## Routes

Public: `GET /api/health`, `/healthz`, `/api/me`, `/sw.js`, the page. No
account: `POST /api/swaps`, `GET|POST /api/join/:code`, `GET /api/s/:id`
(`?since=t`), `POST /api/s/:id/play`, `POST /api/s/:id/me`, `DELETE
/api/s/:id/me`; organizer: `POST /api/s/:id/act`, `DELETE /api/s/:id`.
Signed in: `GET /api/mine`, `POST /api/s/:id/keep`, `DELETE
/api/mine/:id`. The shared account at `/api/auth`.

## Not built, on purpose

- House rules beyond these: a steal limit per player, several last trades,
  "three steals and you're safe" per person, themed rounds, dice games.
- Late arrivals or leavers once it has started (start over, or the
  organizer plays an absent player's turns).
- Postal addresses, wish lists, budgets, photos of the gifts.
- Queued offline moves; push ("you're up" is on the page, not a
  notification); a TV view; more than one undo at a tap (tap it again).
- A second organizer; moving a claimed name between phones without the
  organizer removing the first phone.
- Anything about a person beyond a first name; any model call.

## Security

A script CSP on every page; no inline `<script>`, `on*=` or `style=`;
clicks by one `data-act` listener. Every non-GET `/api/*` outside the
shared account refuses another site's request (403) and a body that is not
JSON (415). Every name and every gift is untrusted: cleaned in the core,
escaped on render. `Referrer-Policy: no-referrer` and `noindex` on the
swap APIs. Only the app's own errors reach the page in their words. The
map keyed by typed names has no prototype (a player called "constructor"
is just a player - tested), and a gift id is checked against the state
before it is ever used as a key.

## Commit and PR conventions

Never put a Claude session link in anything pushed to GitHub. See the repo
root CLAUDE.md.
