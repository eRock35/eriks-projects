# For Claude: Hatful

Names in a hat, on your phones. Everyone puts a few names in - from their
own phone, where nobody else can see - and then one phone runs the three
rounds: describe it, one word only, act it out. It shows the slip, runs
the clock, takes "Got it" or "Pass" and keeps the score.

Built 2026-12-25 as drop #103, the day's daily drop: **Christmas**, a
holiday in the table, so it is themed for the day. An **everyday** app by
kind (so was Whofrom, the day before: a holiday keeps its theme and
counts as whichever kind it is), so the next regular drop is a business
one. The table's Christmas seeds were not used: a gift budget and a
secret Santa are for the weeks before, and thank-you notes went out the
day before as Whofrom. This is what a full house does after dinner.
Nothing was spiking in Friction; the ideas inbox was not read (the
session had no Lab-data token).

## Why it exists

The names-in-a-hat game (also called the hat game, fishbowl, salad bowl)
is a **traditional parlour game** that nobody owns; this is not a copy of
anyone's product. It needs paper, pens, scissors, a bowl and a timer -
and in practice it has three problems: half the slips cannot be read,
everyone recognises Grandma's handwriting, and the same name goes in
three times. Phones fix all three, as long as the phone that runs the
game does not show the hat to anyone.

It is **not a repeat** of Pencil (keeps score for any game - it does not
run one), Yoink (a white elephant swap), Inside Joke (trivia from a
group's own photos), Carol (song sheets), Spotted (a car game) or Champ
(a tournament bracket). Nothing else in the lab or the portfolio is a
party game run from one phone with entries from many.

## What it does

- **Hat** (the first tab) changes with the game:
  - *Filling*: "9 slips" in big type and who has put in how many (never
    what); "Start the game" (six slips or more); the guests' link to
    send round the room; and a form to add on this phone for anyone
    without one - what is added is not shown again.
  - *Between turns*: the round and its rule, the score, who is up, how
    many slips are left, "Start the turn".
  - *A turn*: the whole screen - the clock, the slip as big as the phone
    allows, "Got it" and "Pass". No tabs, so nothing is tapped by
    mistake. Time up: the slip in hand goes back and the next team is up.
  - *Over*: who won, the score, "Play again, same hat", "Tip the hat
    out".
- **Scores**: a table, team by round, and the rules.
- **More**: the game's name, slips each (1 to 8), seconds a turn (30,
  45, 60, 90), two to four team names; the host link; "Someone wants to
  start over" (takes one person's slips out, unread); the example; start
  again; what is kept.
- **A guest's page** (`#v=<id>.<key>`): a first name and a slip, "You've
  put in 2 of 4", how full the hat is - and once the game is on, the
  round and the score.
- **See one** (`#try`, or the button): a made-up family, eighteen slips,
  part-way through round two.

**Where it lives:** `challenge/apps/hatful`, served at
`challenge.strongtechnicalconsulting.com/hatful/`, data in `hatful_*`
collections of the lab's `challenge` database. See `challenge/CLAUDE.md`.
Every browser URL is relative to `BASE`; keep it that way.

## No model

**No model is called anywhere in Hatful**, and the page claims none
(tested: the server has no client, `package.json` has no SDK). The shared
account is mounted at `/api/auth` only so the lab's one sign-in and its
confirm-your-email banner behave here as everywhere; nothing in the app
asks for it, and being signed in opens nothing (tested).

## What it must never claim

- **It is not cheat-proof.** The host's phone holds every slip: whoever
  holds it could read the hat if they went looking (the browser's
  storage, or the host link on another device). The page says so: "It is
  built so that nobody sees it by accident." The test refuses
  "cheat-proof", "secure" and "encrypted".
- What it does guarantee is narrower and is the server's doing: **a
  guest's link is sent never what is on a slip** (below).

## The rules: `public/hatful-core.js`

One UMD rules file, run three times (the page, the server, the tests). **No
clock and no dice**: `now` and every id are handed in (tested by reading
the source). **The dice are the page's**: which slip comes out is
`pick()` in `app.js` (`crypto.getRandomValues`), and so is the turn's
clock. The rules only ever hear "this slip was guessed" and "time is up".

- **Text.** A slip (30), a first name (24), a team's name (24), the
  game's name (60). Each passes `refuse`: an email address, a link, seven
  digits in a row, `<` or `>` - refused with a reason.
- **A slip** is `{text, by, at}`, id `h` and eight hex digits, 120 to a
  hat. A name may put in `per` slips (matched by `fold`, so "ana" and
  "Ana" are one person) and **the same thing cannot go in twice**
  ("Someone already put that in" - which tells a guest that much, and is
  worth it).
- **`round`**: 0 filling, 1 to 3 the rounds (`ROUNDS`), 4 over. **`turn`**
  counts turns from 0; the team up is `turn % teams.length`.
  **`got`** is `{r1: {<slip id>: team}, r2, r3}`.
- **One door** (`act`):
  - `slip` and `unslips` (one person's slips out) - only in round 0;
  - `setup` - the name any time; `per`, `secs` and `teams` only in round
    0, so the clock and the teams cannot move under a game;
  - `start` - six slips or more;
  - `got {id, round}` - scores for the team whose turn it is. **Whose
    turn and which round are the game's, never the page's**: a posted
    `team` is ignored, and a tap for a round that is over or a slip
    already guessed writes nothing, so two phones tapping score once.
    The last slip of a round sets `round + 1` and `turn + 1` in the same
    write: every slip is back in the hat because `left` is worked out
    from that round's `got`;
  - `next {turn}` - time up. `turn` is the turn that ended, so the same
    tap sent twice passes the turn once;
  - `again` (scores go, slips stay) and `empty` (slips and game go,
    settings stay).
- **Nothing derived is stored**: who has put in how many, whether it can
  start, who is up, what is left in the hat, the score by round, the
  winners (a draw names both) - all from `plan(view)`. Scores count only
  real slips and real teams, whatever a damaged document holds.
- **Pass** is not an action: the page puts the slip back by simply not
  sending anything, and picks another. So is the clock running out.

## The data, the two links and what a guest is sent

**Until it is put on a link, a game is only on the phone**
(`localStorage`, `hatful-list-v1`): the page applies the same `act`
itself, so a game can be played with one phone passed round to fill the
hat and no network at all.

**On a link**: `POST /api/lists` sends what the phone holds (cleaned by
`cleanList`: name, settings and slips; **a posted round, turn or score is
not read**, so a game always starts on the server) and answers, once,
with an id and **two keys**. A game that has started cannot be put on a
link from the page.

- `lists/<id>` - ONE versioned document: `{title, per, secs, teams,
  round, turn, v, share, look, slips, got, createdAt, updatedAt}`.
- **`share` is the host's key; `look` is the guests'** (Mislaid's
  `canOpen`). The host link is `#l=<id>.<key>`: out of the address bar at
  once, kept (`hatful-share-v1`), sent only in the **`X-Hatful-Link`
  header**. The guests' link is `#v=<id>.<key>`: it stays in the address
  bar so the page can be reloaded, travels only in the header, and the
  page stores nothing on a guest's phone - their name is kept only while
  the page is open (tested in a browser).
- **What a guest is sent.** A read with the guests' key is answered with
  **`hat(doc)`**, not `view(doc)`: the count, who has put in how many,
  the settings, the round, how many are left and the score - **never
  what is on a slip**, and no slip ids. Adding a slip is answered with
  the same: not even the guest's own slip comes back (tested over HTTP by
  reading the raw responses). **Any new field on a slip or the game must
  be considered for `hat` before it ships.**
- **A guest's key does one thing.** In the act route, `guestMay(action)`
  is true only for `{t: 'slip'}`; anything else with that key - start,
  got, next, setup, unslips, again, empty, a delete - is the same 404,
  word for word, as a wrong link, checked before the transaction and
  again inside it (tested on every action). This is the lab's first link
  that can write one thing: Nextup's notes named the shape ("a third key
  that can only add"); here the second key is that key.
- **A host read is told the guests' key** so a second phone can show the
  link. Neither key is in `view` or `hat`.
- **Every change is decided on the current document inside a
  transaction** (`transactKeys`): twenty guests adding at once all land;
  twenty slips at once under one name stop at that name's limit; twenty
  people writing the same thing get one slip between them (all tested).
- **The same 404** for an unknown id, a malformed one, a wrong or missing
  key, another game's key of either kind, and a deleted game.
- **Expiry on read: 14 days** after the last change - it is a party game;
  a read does not reset it and writes nothing. Switching the links off
  deletes at once.
- While the hat is filling the host's page re-reads every 5 seconds
  (`?since=<version>`), a guest's every 8. **Never during a turn.** A
  redraw keeps a slip that is half typed, on both pages.
- **`clock`** (exported from `server.js`) is the server's one "now".

### The turn's clock

`state.turnOn = {id, ends}`: the slip showing and when time is up. Four
times a second the page writes the seconds left from `ends - Date.now()`,
so a phone that dozed is not given extra time; at nothing it sends
`next`. Under ten seconds the number turns red - a colour change, not an
animation. It vibrates once where the phone allows; there is no sound.
**A turn cannot outlive its game**: `render` drops `turnOn` when the plan
has nobody up (the last slip ended the game - found by the browser test,
which crashed there once).

### Privacy, said plainly

Slips are whatever people type - usually famous names and silly things -
and a first name each. No surname, no email address, phone number or
account id, and nothing about who looked. A guest's page stores nothing.

### Limits (per instance, in memory: they slow a script, not a determined one)

10 new games on a link per address an hour; 30 distinct wrong ids or
keys per address in 15 minutes (the same dead link asked for again is not
counted twice); 600 writes per address and 400 per game in 10 minutes -
a room of twenty adding four slips each is 80, and a whole game of 60
slips is about 200; bodies 64 KB (a full hat fits - tested); 120 slips;
8 a name. **A guest's key can fill a hat with rubbish** up to those
limits: it is a link for a room of people who know each other, and
"Tip the hat out" is the remedy.

## The look

The lab's house style (`public/app.css` opens with the rules): white page,
hairlines, system fonts, one accent - a top-hat purple, `#540078`, for
the brand dot, links, the team that is up and the primary button
(`#e2b8ff` in the dark theme). On phones a floating pill (Hat, Scores,
More); from 900px the same in the header; neither during a turn. No
animation beyond colour transitions, all inside `prefers-reduced-motion:
no-preference`. **No style attribute anywhere.** The turn's two buttons
are 64px tall: they are tapped by someone who is also miming a penguin.

**The lab card's colours** are that purple and a violet, `#540078` and
`#7e42d8`: 12.1 (12.12) from Tada and 12.1 (12.12) from Sieve, and 20+
from every card whose own test demands 20. White text holds 12.74:1 and
5.74:1. This test pins 12.1, like the two before it. The rule needs
Erik's decision: see `challenge/CLAUDE.md` "Lab card colours". The emoji
is the top hat.

## Local run and tests

```
npm run dev     # memory store, at http://localhost:8211/hatful/
npm test        # the rules first, then end to end over HTTP under a /hatful mount
```

`HATFUL_MEMORY=1` **throws on Cloud Run**. There is no fake-AI switch
because there is no AI. `test/run.js` (27 tests): text; ids and the
links; filling the hat; the settings; a game; again and empty; where the
game stands; what each link is sent; what is kept; putting a held hat on
a link; no clock and no dice; the example; contrast and the lab card;
the page's promises; the copy and the switches; and over HTTP: signed
out, cross-site writes, putting a hat on a link, **a guest's link puts a
slip in and nothing else**, two host phones on one game, many guests at
once, the same 404, expiry, the limiters, hostile input, the account,
and what the store holds.

`npm run dev` starts node under npm: to stop it, stop the node process,
not only npm (a stale one kept the port, and its limiter, for a whole
browser run).

The shared files (`lib/identity.js`, `identity-store.js`, `byok.js`,
`stripe.js`, `webauthn.js`; `public/verify-banner.js`) are synced copies -
edit them in `eriks-projects/shared/`. The server, the store, the two-key
link code and the HTTP tests follow Mislaid.

## Routes

Public: `GET /api/health`, `/healthz`, the page. A game on a link (the
`X-Hatful-Link` header): `POST /api/lists`; `GET /api/l/:id` (`?since=t`;
the host's key is sent the game, the guests' key the hat);
`POST /api/l/:id/act` (the host's key: anything; the guests' key: a slip
and nothing else); `DELETE /api/l/:id` (the host's key only). The shared
account at `/api/auth`.

## Not built, on purpose

- **Hiding the hat from the host's phone.** The server could keep the
  slips and deal one at a time to the host, so that not even the host's
  storage holds the hat. It would make the game need a signal on every
  slip, mid-mime, in a house full of relatives on one router. Said
  plainly instead.
- A buzzer or any sound when time is up (a vibration only): the room is
  loud and a phone's speaker is not, and autoplay rules differ by phone.
- Suggested slips, or packs of them. People's own names are the game;
  a model call for "give me ten" would be the natural one, behind the
  lab's usual gates.
- Guests watching the turn live (the slip must not reach them), or
  buzzing in.
- Who is on which team: people sort that out with their feet.
- Carrying the leftover seconds of a turn into the next round, a penalty
  for passing, or a limit on passes. House rules vary; these are the
  plainest.
- More than four teams, or uneven turns.
- A history of games, or scores across nights (Pencil keeps those).
- Working with no signal from a cold start (no service worker). Once the
  page is open a game that is not on a link needs no network at all.
- Any model call.

## Security

A script CSP on every page; no inline `<script>`, `on*=` or `style=`;
clicks by one `data-act` listener, forms by one `submit` listener. Every
non-GET `/api/*` outside the shared account refuses another site's request
(403) and a body that is not JSON (415) - a guest's slip included.
Every slip and name is untrusted: cleaned in the core, escaped on render,
and drawn in exactly one place, the turn (tested by counting). A guest
can write one kind of thing, bounded in length, count per name and total,
and can read nothing that was written. `Referrer-Policy: no-referrer` and
`noindex` on the game APIs. Only the app's own errors reach the page in
their words. Ids are checked against their shape before they are ever
used as a key; whose turn it is, which round, and when a slip went in are
the rules' and the server's, never the page's; and a hat put on a link
takes nothing from the page but its name, settings and slips (a posted
`share`, `look`, `v`, `id`, `round`, `turn`, `got` or `createdAt` is
ignored - tested).

## Commit and PR conventions

Never put a Claude session link in anything pushed to GitHub. See the repo
root CLAUDE.md.
