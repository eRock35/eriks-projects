# For Claude: Perch

Where the elf goes tonight. A toy elf "moves" every night of December: the
grown-ups put it somewhere new after bedtime, the children find it in the
morning. Perch is for the grown-ups: an idea for every night up to Christmas
Eve from what is actually in the house, a tick both of them can see once it
has been moved, and a way out on the morning nobody did.

Built 2026-12-08 as drop #83. An **everyday** app by kind (Chit, the newest
drop before it, was a business one), so the next regular drop is a business
one. No holiday that day and the ideas inbox was empty; the run for
2026-12-07 ended without building anything. It is December 8 on purpose:
this is the week a household runs out of ideas, with sixteen nights still
to go.

## Why it exists

Every parent with one of these elves has sat up at 11pm because it is
exactly where it was this morning. The ideas online are a scroll of other
people's photographs that need googly eyes and an hour; nobody knows which
of the two grown-ups did it last night; and the morning it did not move
needs a story, fast.

Perch is the idea, the tick and the story.

It is **not a repeat** of Ajar (an advent calendar of family activities
planned around the week - things the children do, shown to the children),
Chorus or Pawlog (who did which household job), Tada (children's routines),
Kindly, Yoink, Seated or Envelope (other December jobs). The Christmas
seeds in `challenge/CLAUDE.md` (gift budget and list sharing, secret Santa,
thank-you notes) are still free for the 25th.

**The trademark.** The best-known elf of this kind is a registered brand.
Perch never uses its name, its characters or its art, anywhere - the page,
the card and these notes say "the elf" (tested for the page and the rules).
Keep it that way.

## What it does

- **A plan in a minute, no sign-in** (`#new`): your first name, the elf's
  name (optional), how much effort (Keep it easy / A mix / Go big) and
  **what is in the house** (23 things as toggles, seven common ones ticked
  to begin with). Every night from tonight to Christmas Eve is dealt an
  idea at once.
- **Tonight**: tonight's idea in full - what it is called, how to set it
  up, what it needs, how long - with a note "from the elf" to copy out by
  hand on some. "Moved it", "Another idea", "Something quicker" (30-second
  ideas only), "Change it". Once ticked: "Moved by Ada at 9:42 pm. Sleep
  well." Then tomorrow's, and how far through.
- **The morning after** (5am to noon on the phone's clock, last night not
  ticked): "Did Pip move last night?" with a line to say if it did not
  (twelve, `EXCUSES`; "Another line"), the ten-second save, and "It did
  move - tick it".
- **Plan**: every night as a row - tick, date, idea, who moved it. A
  night's sheet: another idea, one of a given size, your own in your own
  words, lock, mark moved. "Deal the rest again" re-deals from tonight on,
  leaving locked and ticked nights alone. Print, copy as text. The tab
  opens scrolled to tonight.
- **Ideas**: what is in the house (tap to change - saved at once), then the
  ideas that fit it or all 63, each with what it needs and the night it is
  on. An idea's sheet puts it on any open night.
- **More**: the household's link (copy, share, QR, replace), details (the
  elf's name, the plan's name, the pace), hiding, delete.
- **The household's link** (`#join=<house>.<key>`): the other grown-up
  opens the same plan and ticks nights under their own first name.
- **Hide**: a button at the top of every screen inside a plan. The screen
  becomes a shopping list (`DECOY`, twelve dull things) with no navigation,
  and stays that way through a reload (`prefs.hide`) until "Done shopping".
- **See one mid-December** (`#try`): the Okafors' elf Pip on the evening of
  Tuesday December 8 - six nights moved by Ada or Chidi, last night missed,
  Saturday locked - as either of them, and "See the morning after". The
  same code and rules, in memory only.

**Where it lives:** `challenge/apps/perch`, served at
`challenge.strongtechnicalconsulting.com/perch/`, data in `perch_*`
collections of the lab's `challenge` database. See `challenge/CLAUDE.md`.
Every browser URL is relative to `BASE`; keep it that way.

## Nothing a child should read

The children this is hidden from can read. So:

- **The tab is only ever "Perch"** (or "Shopping list" when hidden);
  `document.title` is set in one place. The home-screen name and the
  manifest never say the word. The page's `<meta>` description and the
  link-preview tags do (nobody sees those on the phone).
- The plan copied as text starts with the house's own title, and the share
  text is just the link.
- The page says to send the link "not to a phone a child reads".
- Tested: `nothing a child could read over a shoulder`.

## No model

**No model is called anywhere in Perch**, and the page claims none (tested:
the server has no client, `package.json` has no SDK). Every idea is a row
of `IDEAS`, written by hand. The shared account is mounted only so the
starter can open their plan on a second phone.

## The ideas: `IDEAS` in `public/perch-core.js`

63 rows: 60 moves and 3 goodbyes. Each has a key (stored on a night), a
name, how to set it up (it must say `{elf}`), what it needs from `PROPS`,
an effort (1 = 30 seconds, 2 = 5 minutes, 3 = go big), whether it leaves
something to clear up, a room, and sometimes a note. 27 need nothing but
the house, so a home with nothing ticked still gets 24 different nights.

- **Kind, and safe.** No idea threatens a child ("naughty", "no presents")
  or involves heat, flame or blades; no excuse blames a child. The test
  holds the word list - extend it rather than relax it.
- **Renaming a key orphans the nights that hold it** (they read as empty
  and can be dealt again). Add rows; do not rename.
- `{elf}` becomes the elf's name; a nameless elf is "the elf" ("The elf" at
  the start of a sentence): `fill`.

## The rules: `public/perch-core.js`

One UMD rules file, run three times (the page, the server, the tests). **No
clock and no dice**: `now`, which night is tonight, every link key and the
**seed** of every shuffle are handed in (tested by reading the source).
`rng(seed)` is mulberry32.

- **Text.** Every text field passes `refuse`: an email address, a link,
  seven digits in a row, markup - refused with a reason, never quietly
  changed.
- **Tonight is the phone's own clock**: `whenOf(localDay, hour)`. Before
  5am it is still last night; from 5am to noon it is "the morning after";
  after that, tonight. The server never decides it - it only checks, when a
  plan starts, that the phone's date is within two days of its own and in
  season (`seasonOf`: November 15 to December 24).
- **A night** is keyed `d20261208` inside `nights` (a key that is safe in a
  field path) and holds `{idea | own, lock?, done?, by?}`. A plan runs from
  the night it was started to December 24, at most 45 nights.
- **Dealing** (`pick`, `deal`): only ideas whose needs are all in `have`;
  never one already in the plan while anything unused is left (then the one
  used longest ago); the pace weights each effort for school nights and for
  Friday and Saturday nights (`PACE_W`); on "Keep it easy" a school night
  never gets something to clear up; the same room two nights running is
  made unlikely; **the last night is always a goodbye**.
- **One door** (`act`): `plan` (deal from a night on, leaving locked and
  ticked nights), `swap` (another idea, optionally of one effort), `set`
  (a named idea - a goodbye only on the last night, and only a goodbye
  there; if it is already on a night still to come, the two nights trade), `own` (your words, 140 characters), `lock`, `done`, `have`, and
  for whoever started the plan only (`HOST_ONLY`, a 403 otherwise):
  `details`, `relink`.
- **Moved** records `done` (the time) and `by` (a first name the SERVER
  decides: the starter's own, or the one a partner's phone sent, cleaned).
  A second tick changes nothing - the first stands, and the version does
  not move. A ticked night's idea cannot be changed until it is unticked
  (409).
- **Nothing derived is stored**: tonight, missed, how many are left and
  finished come from `state(doc, tonight)` on every read.
- **What each side is shown** (`view`): both get the whole plan. Neither is
  sent `host.keyHash` or `host.owner`; only the starter is sent `share`.

## The data (no account)

- `houses/<id>` - ONE versioned document: `{title, elf, pace, year, start,
  end, have: [...], v, share, host: {name, keyHash, owner?}, nights:
  {<d20261208>: {idea? | own?, lock?, done?, by?}}, createdAt, updatedAt}`.
- **Every change is decided on the current document inside a transaction**
  (`change()` in `server.js`, through the store's `transactKeys`), so
  twenty phones ticking tonight record it once (tested).
- **The starter's browser is known by `perch_k`**, an HttpOnly cookie (22
  random characters, `Path` = the app's base, SameSite=Lax), minted only
  once the plan was accepted. Stored only as sha256("perch browser v1:" +
  key + ":" + house id).
- **The household's link key (`share`, 128 random bits) is stored as it
  is**: the starter has to be able to show the link again. The page sends
  it in the **`X-Perch-Link` header**, never in a URL, and takes it out of
  the address bar as soon as it is read; the phone keeps it in
  `perch-join-v1`. `relink` replaces it and the old one stops at once. The
  link can write (ideas, locks, ticks, what is in the house); it cannot
  change the details, replace the link or delete the plan.
- **The same 404, word for word**, for an unknown id, a malformed one, one
  that expired, one that is not yours and a wrong link key.
- **Expiry on read: 60 days** after the last change. No timer. Next year is
  a new plan.
- `mine/<owner tag>` - a signed-in starter's plans.
- **`clock`** (exported from `server.js`) is the server's one source of
  "now", so the tests stand in December whatever the month.

### Privacy, said plainly

Two first names - the grown-up's and the elf's - what is in the house and
the plan. **Nothing about a child is ever asked for or kept**: no name, no
age, no count. No email address, phone number or address either.

### Limits (per instance, in memory: they slow a script, not a determined one)

10 new plans per address an hour; 30 distinct wrong ids or links per
address in 15 minutes; 900 writes per address and 400 per plan in 10
minutes; bodies 32 KB.

## Signed in (free): your other phone

`POST /api/h/:id/keep` (starter only) writes `host.owner` = an HMAC of the
account id AND the house id ("perch host v1") and adds the plan to
`mine/<tag>` (an HMAC of the account id, "perch owner v1"; 30 kept).

## Offline

`public/sw.js` (network first, this app's own files only, never `api/`)
plus the last copy in `perch-last-v1`: once loaded, tonight's idea opens
with no signal. **A tick needs the network and is not queued** - the ribbon
says so. An open plan re-reads every 8 seconds while visible, and redraws
when the phone wakes (tonight may have become tomorrow).

## The look

The lab's house style (`public/app.css` opens with the rules): white page,
hairlines, system fonts, one accent - a felt red. The lab card's `#e0002c`
is the brand dot; where it carries text or a white label it is deepened to
`#b00020` (`#ff9aa6` in the dark theme). On phones a floating pill (Tonight,
Plan, Ideas, More); from 900px the same in the header. One moment of motion,
inside `prefers-reduced-motion: no-preference`: the tick lands when the last
night is ticked. **No style attribute anywhere**: the progress meter is an
SVG whose width is an attribute.

**The lab card's colours** are that red and a moss green, `#e0002c` and
`#608040`: 20+ in CIE Lab from every card whose own test demands 20, and
14.7 (Rave) and 14.7 (Dibs) from their nearest neighbours; white text holds
4.99:1 and 4.51:1. A search of the whole cube found 166 free colours on a
4-step grid. The emoji is the elf.

## Local run and tests

```
npm run dev     # memory store, at http://localhost:8197/perch/
npm test        # the rules first, then end to end over HTTP under a /perch mount
```

`PERCH_MEMORY=1` **throws on Cloud Run**. There is no fake-AI switch
because there is no AI. `test/run.js` (36 tests): text; days and the link;
the season and the clock; the ideas; what a house may hold; dealing; the
pace; dealing again; another idea; a particular idea or your own; moved;
where things stand; the library and the plan in words; starter-only
changes; what each side is shown; expiry and patches; no clock and no dice;
the example; storage; contrast and the lab card; the page's promises;
nothing a child could read; the copy and the switches; and over HTTP:
signed out, cross-site writes, starting, out of season, a week, what the
link may not do, many taps at once, strangers, the same 404 and expiry, the
limiters, hostile input, the account on a second phone, and what the store
holds.

The shared files (`lib/identity.js`, `identity-store.js`, `byok.js`,
`stripe.js`, `webauthn.js`; `public/passkey-client.js`, `verify-banner.js`)
are synced copies - edit them in `eriks-projects/shared/`. `public/qr.js`
is the lab's vendored encoder (renamed `PerchQR`).

## Routes

Public: `GET /api/health`, `/healthz`, `/api/me`, `/sw.js`, the page. No
account: `POST /api/houses`; the starter: `GET /api/h/:id` (`?since=t`),
`POST /api/h/:id/act`, `DELETE /api/h/:id`; the household's link (the
`X-Perch-Link` header): `GET /api/s/:id`, `POST /api/s/:id/act`. Signed
in: `GET /api/mine`, `POST /api/h/:id/keep`, `DELETE /api/mine/:id`. The
shared account at `/api/auth`.

## Not built, on purpose

- Reminders at 9pm: no push from this site, and a notification is exactly
  what a child reads over a shoulder. The tick on the other phone is the
  reminder.
- Photographs of ideas, or of the household's own elf.
- Anything sent to anyone: you send the link yourself.
- Last year's plan carried into next year (a plan lasts 60 days).
- A start date other than tonight, or an end other than Christmas Eve.
- Queued offline changes; an undo beyond unticking.
- A passcode on the hidden screen: "Done shopping" is one tap, on purpose -
  it has to be quick for the grown-up, and dull for anyone else.
- Any model call. "Invent one from what I have" would be the natural one,
  behind the lab's usual gates.

## Security

A script CSP on every page; no inline `<script>`, `on*=` or `style=`;
clicks by one `data-act` listener. Every non-GET `/api/*` outside the
shared account refuses another site's request (403) and a body that is not
JSON (415). Every name is untrusted: cleaned in the core, escaped on
render. `Referrer-Policy: no-referrer` and `noindex` on the plan APIs. Only
the app's own errors reach the page in their words. Ids, night keys and
idea keys are checked against their shape or the table before they are
ever used as a key, and a new plan takes nothing from the page but a name,
the details, what is in the house and tonight's date (a posted `host`,
`share`, `v`, `year`, `end` or `nights` is ignored - tested).

## Commit and PR conventions

Never put a Claude session link in anything pushed to GitHub. See the repo
root CLAUDE.md.
