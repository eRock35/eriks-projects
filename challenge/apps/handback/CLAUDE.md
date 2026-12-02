# For Claude: Handback

A small company's kit register - who holds which laptop, phone, key and
badge - and, when someone leaves, everything back with a receipt for both
sides.

Built 2026-12-02 as drop #78. A **business** app by kind (Yoink, the day
before, was an everyday drop), so the next regular drop is an everyday one.
No holiday that day, and the ideas inbox was empty. It answers a rising
problem in Friction: "Company hardware assigned to employees never gets
returned at offboarding".

## Why it exists

At a company of ten to a hundred people nobody owns the asset list. It is a
spreadsheet last touched in March. Someone gives notice, their last day is
a blur, and three weeks later the office manager realises the laptop, the
door key and the company card all walked out. Chasing it is awkward, there
is no record of what was agreed, and the person who left has no proof they
returned anything either.

Handback is the register, the hand-back list and the receipt: one page for
whoever keeps the kit, and a link of their own for every person in it.

It is **not a repeat** of Lastday (a leaver's *accounts* - hardware is one
line of its checklist), Firstday (a new hire's first week), Boomerang
(things you lent a friend), Aisle (counting stock) or Shadow (software
nobody approved). It keeps ONE thing: who physically holds what, and
getting it back.

## What it does

- **A register in a minute, no sign-in** (`#new`): the keeper's first name,
  the register's name, one line on how to hand things back, $ / £ / €, and
  an optional **pasted list** - one thing to a line: what it is, then its
  tag, what it cost and who has it, in any order, commas or tabs. The kind
  (laptop, phone, key, badge...) is worked out from the name and the people
  are made from the names.
- **Now**: signed out, due back and the value due; a card per person
  handing things back (late chip, progress, each thing with how it is
  coming and a Check in button, "Write the reminder"); what someone says is
  not theirs; how many things nobody has confirmed; who is all home, with
  their receipt; the latest events.
- **Kit**: every item, searchable, filtered All / Out / In / Gone. An item
  is given to someone, handed on, checked in (good / worn / damaged, a
  note), written off (lost, sold to them, kept as a gift, scrapped - it
  stays on record and can be put back), edited, or deleted from the
  cupboard.
- **People**: everyone and what each holds. A person's sheet has their own
  link (copy, share, QR), "They're leaving" (a last day), the reminder, the
  receipt, "take back the last check-in", rename, replace the link, remove.
- **A person's own link** (`#me=<register>.<person>.<key>`): their own
  things and **nothing about anyone else**. Not leaving: "I have it" or
  "Not mine" (with what happened). Leaving: for each thing, bringing it in
  / posting it (a tracking reference) / can't find it / would like to keep
  it. All home: the receipt.
- **The reminder** is written for the day it is - a heads-up, the last
  day, a first reminder (1-6 days after), a firmer one (7-20), a last one
  (21+) - with the person's link and the keeper's own instructions.
  **Handback sends nothing**: the keeper copies it into the message they
  would send anyway. It is firmer as the days pass and **never a threat**:
  no word about pay, deductions, the law or the police (tested). What an
  employer may hold back is a lawyer's question, not a template's.
- **The receipt**: when the last thing a leaver held is checked in or
  written off, the handback is done and both sides see the same lines and
  the same reference (`HB-XXXX-XXXX`, worked out from what came back and
  when). It is a record both can quote, **not a signature**, and the page
  says so.
- **More**: the details, the CSV (formula cells defused), all activity,
  what is kept, delete.
- **See one mid-handback** (`#try`): Northside Studio on Wednesday
  December 2 - Dana six days late with a laptop in the post and a badge
  she cannot find, Priya due Friday, Marcus all home, Leo's monitor
  flagged - as Sam who keeps the kit or as Priya. The same code and rules,
  in memory only, on its own fixed day.

**Where it lives:** `challenge/apps/handback`, served at
`challenge.strongtechnicalconsulting.com/handback/`, data in `handback_*`
collections of the lab's `challenge` database. See `challenge/CLAUDE.md`.
Every browser URL is relative to `BASE`; keep it that way.

## No model

**No model is called anywhere in Handback**, and the page claims none
(tested: the server has no client, `package.json` has no SDK). The kind of
an item is a short table of words; the reminder is five templates. The
shared account is mounted only so a keeper can open their register on a
second phone.

## The rules: `public/handback-core.js`

One UMD rules file, run three times (the page, the server, the tests). **No
clock and no dice**: `now`, `today`, every new id and every link key are
handed in (tested by reading the source).

- **Text.** Every text field passes `refuse`: an email address (an at-sign of any
  width), a link, seven digits in a row, markup - refused with a reason,
  never quietly changed. **A long number is allowed in exactly two
  fields**: an item's tag (`cleanTag`, a serial number) and a tracking
  reference (`cleanRef`). A value is whole units, 0-99,999.
- **One door for the keeper** (`act`): `details`, `addpeople`,
  `renameperson`, `delperson` (only once they hold nothing), `relink`,
  `additems` (a `pid`, or a `who` name that is matched or made; one bad row
  refuses the lot), `edititem`, `delitem` (only from the cupboard), `give`,
  `checkin`, `writeoff`, `restore`, `leave`, `unleave`, `undoline`, `way`.
- **One door for a person** (`mine`): `ack`, `flag` (a note is required),
  `unflag`, `way` (only while they are leaving) - **on an item they hold,
  or it is a 404**. It writes that one item and a log line, nothing else.
- **A handback** is `people.<pid>.leave = {last, at, lines, done?}`. A
  check-in or write-off of something a leaver holds appends a line (a
  snapshot: label, tag, kind, condition or reason, when, who checked it
  in), and when it was the last thing they held, `done` is set. Nothing is
  given to, or handed straight on from, someone who is leaving. `undoline`
  pops the last line if the thing has not moved on since.
- **What someone said goes when a thing changes hands** (`bare`): `ack`,
  `flag` and `way` belong to whoever held it.
- **Nothing derived is stored**: totals, who is late, the chips and the
  receipt's reference come from `state(doc, today)` on every read.
- **What each side is shown** (`view`): the keeper gets the register,
  never `host.keyHash` or `host.owner`. A person gets their own name,
  their own items (no value, no condition), their own handback (no
  keeper's note) and the keeper's first name - **no other person, no other
  item, no log, no link key**. Shaped like the document, so the page runs
  the same `state` on it.
- Maps keyed by typed names have no prototype (a person called
  "constructor" is just a person - the test caught the first version
  refusing them).

## The data (no account)

- `books/<id>` - ONE versioned document: `{title, note, cur, v, host:
  {name, keyHash, owner?}, people: {<pid>: {name, ts, k, leave?}}, items:
  {<iid>: {kind, label, tag, value, pid, ts, since, ack?, flag?, way?,
  cond?, off?}}, log: [{t, at, by, i?, p?, x?}], createdAt, updatedAt}`.
  At most 150 people, 400 items, 40 things a person, the latest 200 events.
- **Every change is decided on the current document inside a transaction**
  (`change()` in `server.js`, through the store's `transactKeys`), so
  twenty check-ins of one laptop leave one line (tested).
- **The keeper's browser is known by `handback_k`**, an HttpOnly cookie
  (22 random characters, `Path` = the app's base, SameSite=Lax), minted
  only once the register was accepted. Stored only as sha256("handback
  browser v1:" + key + ":" + register id).
- **A person's link key (`people.<pid>.k`, 128 random bits) is stored as
  it is**: the keeper has to be able to show the link again. It opens that
  one person's list and nothing else; `relink` replaces it and the old one
  stops at once. The page sends it in the **`X-Handback-Link` header**,
  never in a URL (so it is in no request log), and takes it out of the
  address bar as soon as it is read (`#mine`); the phone keeps it in
  `handback-mine-v1` so the list opens again.
- **The same 404, word for word**, for an unknown id, a malformed one, one
  that expired, one that is not yours, a wrong link key and someone else's.
- **Expiry on read: 400 days** after the last change: the read that finds
  it deletes it. No timer. (A register is meant to live; a month would be
  wrong here.)
- `mine/<owner tag>` - a signed-in keeper's list.

### Privacy, said plainly

Names, kit and what happened to it; nothing else, held in code. **No email
address, phone number or home address is ever asked for** - posting
something back is sorted out between the two people, and the page says so.
Anyone holding a person's link can read that person's list and say the
four things it allows; they cannot check anything in. What it does not
stop: a keeper checking in something that never arrived (the log carries
the keeper's name on every check-in, and the receipt names who checked
each thing in). The page does not claim more.

### Limits (per instance, in memory: they slow a script, not a determined one)

10 new registers per address an hour; 30 distinct wrong ids or links per
address in 15 minutes; 900 writes per address and 300 per seat (the
keeper, or one person's link) in 10 minutes; bodies 32 KB.

## Signed in (free): the keeper's other phone

`POST /api/b/:id/keep` (keeper only) writes `host.owner` = an HMAC of the
account id AND the register id ("handback seat v1") and adds the register
to `mine/<tag>` (an HMAC of the account id, "handback owner v1"; 30 kept).
Signed in on another phone, that account is the keeper. A person's link is
never tied to an account.

## Offline

`public/sw.js` (network first, this app's own files only, never `api/`)
plus the last copy in `handback-last-v1`: once loaded, who has what opens
with no signal. **A change needs the network and is not queued** - the
ribbon says so. An open register or list re-reads every 8 seconds while
visible (`?since=` answers `{same: true}` when nothing moved).

## The look

The lab's house style (`public/app.css` opens with the rules): a pure white
page (true black in the dark theme), hairlines, system fonts, one accent -
an ultramarine, `#0000b0` (`#b9c3ff` in the dark theme), which is also the
lab card's first colour. On phones a floating pill (Now, Kit, People,
More); from 900px the same in the header; a person's own list has no
navigation at all. Sheets are bottom sheets on phones and dialogs from
900px. One moment of motion, inside `prefers-reduced-motion:
no-preference`: the tick lands when everything from someone is home
(`.fin.just .bow`). No style attribute anywhere: a bar's width is a class
(`.p0`-`.p20`).

**The lab card's colours** are that ultramarine and a signal pink,
`#0000b0` and `#e80064`, picked by Stroll's rule: 20+ in CIE Lab from
every card whose own test demands 20, otherwise the farthest free - 17.9
(Sieve) and 17.0 (Rave) from their nearest neighbours. Handback's test
holds 16.9+ against the cards that existed when it dropped and asks
nothing of later ones. The emoji is the laptop.

## Local run and tests

```
npm run dev     # memory store, at http://localhost:8191/handback/
npm test        # the rules first, then end to end over HTTP under a /handback mount
```

`HANDBACK_MEMORY=1` **throws on Cloud Run**. There is no fake-AI switch
because there is no AI. `npm test` runs with
`REQUIRE_VERIFIED_FOR_FREE_AI=0` like every lab app. `test/run.js` (35
tests): text; kinds; days; ids and the link; details; adding kit; people;
an item's life; a handback; the receipt; a person's door; what each side
is shown; the reminder; the pasted list; the CSV; the log; no clock and no
dice; the example; storage; contrast and the lab card; the page's
promises; the copy and the switches; and over HTTP: signed out, cross-site
writes, starting, a whole handback, a person's link opening nothing else,
a replaced link, many taps at once, keeper-only changes, the same 404 and
expiry, the limiters, hostile input, the account on a second phone, and
what the store holds.

The shared files (`lib/identity.js`, `identity-store.js`, `byok.js`,
`stripe.js`, `webauthn.js`; `public/passkey-client.js`, `verify-banner.js`)
are synced copies - edit them in `eriks-projects/shared/`. `public/qr.js`
is the lab's vendored encoder (Stroll's copy, renamed `HandbackQR`).

## Routes

Public: `GET /api/health`, `/healthz`, `/api/me`, `/sw.js`, the page. No
account: `POST /api/books`; the keeper: `GET /api/b/:id` (`?since=t`),
`POST /api/b/:id/act`, `DELETE /api/b/:id`; a person's link (the
`X-Handback-Link` header): `GET /api/h/:id/:pid`, `POST
/api/h/:id/:pid/act`. Signed in: `GET /api/mine`, `POST /api/b/:id/keep`,
`DELETE /api/mine/:id`. The shared account at `/api/auth`.

## Not built, on purpose

- Sending anything: no email, no text, no push. The keeper sends the link
  and the reminder themselves, so Handback never holds a contact detail.
- Anything about pay, deposits or deductions; an agreement to sign;
  e-signatures (the receipt is a record, not a signature).
- Postal addresses, shipping labels, courier tracking look-ups.
- Photos of the kit or its condition; barcode scanning; MDM or device
  wiping (Lastday lists that step; an MDM does it).
- A second keeper beyond the same account on another phone; roles.
- Queued offline changes; depreciation; a full per-item history beyond
  the register's latest 200 events.
- Any model call.

## Security

A script CSP on every page; no inline `<script>`, `on*=` or `style=`;
clicks by one `data-act` listener. Every non-GET `/api/*` outside the
shared account refuses another site's request (403) and a body that is not
JSON (415). Every name, label, tag and note is untrusted: cleaned in the
core, escaped on render. `Referrer-Policy: no-referrer` and `noindex` on
the register APIs. Only the app's own errors reach the page in their
words. Ids are checked against their shape before they are ever used as a
key.

## Commit and PR conventions

Never put a Claude session link in anything pushed to GitHub. See the repo
root CLAUDE.md.
