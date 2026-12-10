# For Claude: Dozen

The cookie swap, sorted. Everyone bakes one kind of cookie, brings enough
for every other baker to take some home, and leaves with a tin of
everything. Dozen is the sheet for it: who is baking what (nothing twice),
how many each person bakes, what is in each one, the recipes afterwards,
and a vote for the favourite on the day.

Built 2026-12-10 as drop #85. An **everyday** app by kind (Preflight, the
newest drop before it, was a business one), so the next regular drop is a
business one. No holiday that day and the ideas inbox was empty. It is
mid-December on purpose: this is the fortnight cookie swaps happen.

## Why it exists

A cookie swap is organised in a group chat, and the chat never settles
three things: who is making what (two people always bring chocolate chip),
how many ("is it a dozen each or half a dozen?" - the answer depends on how
many bakers there are, and that changes as people say yes), and what is in
them (someone at the table cannot eat nuts, and nobody wrote anything
down). Afterwards everyone asks for the same recipe one message at a time.

Dozen is one link that holds the answers.

It is **not a repeat** of Baste (one cook's oven timeline for a big dinner; its helper link lets people claim a dish and add what they are bringing, but there is no sum, no "nothing twice", no contents and no vote), Flight (blind beer tastings scored by a crew), Ladle (one family's own recipe cards), Yoink, Seated, Envelope or Perch (other December jobs), or Settle and Pickup (deciding where to eat; who is in for a game). The Christmas seeds in `challenge/CLAUDE.md` (gift budget and list sharing, secret Santa, thank-you notes) are still free for the 25th.

## What it does

- **A swap in a minute, no sign-in** (`#new`): your first name, a name for
  the swap, the day if you know it, how many bakers you expect, how many
  of each cookie everyone takes home (3, 4, 6 or 12) and extras to taste
  on the day (0, 6 or 12). The sum is shown as the numbers are tapped.
  Whoever starts it is the first baker on the sheet.
- **Swap**: how many to bake ("48 cookies - 6 for each of the other 7
  bakers, plus 6 to taste on the day"; with a batch size, "2 batches"),
  your cookie, and who is baking what. A phone that opened the link and
  has not joined sees "Join the swap" here instead.
- **Picking a cookie** (a sheet): its name, 40 ideas with the taken ones
  removed (tapping one fills the name and pre-ticks what the usual recipe
  holds - "check your own recipe"), the seven things asked about or "None
  of these", an optional batch size and a note. Then the recipe, pasted as
  text.
- **Table**: "Can I eat it?" - tap what to avoid (kept on this phone only)
  and every cookie says "None of those", "Has peanuts" or "Ask the baker".
  Print gives a card for every plate; the sheet and the recipes copy as
  text.
- **Vote**: the starter opens it once two cookies are on the table. One
  vote a baker, not your own, changeable until the starter announces it.
  Then the favourite (or a tie, or nobody), and every count.
- **More**: the invitation and the link (copy, share, QR, replace), the
  details, leaving (a baker) or deleting (the starter).
- **See one** (`#try`): the Maple Street cookie swap nine days out - six
  of eight on the sheet, one who has not said what is in theirs, one still
  deciding - as Ada, who started it, or Chidi, who was sent the link; and
  "See the day itself": all eight there, six votes in. The same code and
  rules, in memory only.

**Where it lives:** `challenge/apps/dozen`, served at
`challenge.strongtechnicalconsulting.com/dozen/`, data in `dozen_*`
collections of the lab's `challenge` database. See `challenge/CLAUDE.md`.
Every browser URL is relative to `BASE`; keep it that way.

## No model

**No model is called anywhere in Dozen**, and the page claims none (tested:
the server has no client, `package.json` has no SDK). Every idea is a row
of `IDEAS`, written by hand. The shared account is mounted only so the
starter can open their swap on a second phone.

## The rules: `public/dozen-core.js`

One UMD rules file, run three times (the page, the server, the tests). **No
clock and no dice**: `now`, today, every id and every key are handed in
(tested by reading the source).

- **Text.** Every text field passes `refuse`: an email address, a link,
  seven digits in a row, markup - refused with a reason, never quietly
  changed. A recipe (`block`) keeps its lines and its numbers ("350 for
  10-12 minutes"): there only a run of ten digits is a phone number.
- **The sum** (`sums`): with N bakers each taking `take` of every OTHER
  kind, a baker bakes `take x (N - 1) + plate`. **N is the larger of the
  number expected and the number on the sheet**, so the figure is right
  before people join and only grows as they do. `batches` rounds up from
  a baker's own batch size.
- **The same cookie by another name** (`cookieKey`): case, hyphens,
  accents, a final "s" and the word "cookies" make no difference, so
  "Snickerdoodles" and "snickerdoodle cookies" clash (409, code `taken`,
  naming who has it). "Brown-butter chocolate chip" beside "Chocolate
  chip" is allowed on purpose: the baker said how theirs differs.
- **What is in it**: `al` (from the seven in `ALLERGENS`) and `said`.
  **Unsaid is not "none"**: `safeFor` answers `ask` for a cookie whose
  baker said nothing, whatever is being avoided. The page always says
  this is the baker's word and that home kitchens share crumbs; it never
  says a cookie is safe or free of anything (tested). Keep it that way.
- **One door** (`act`): `join` (a phone with the link, once), `cookie`,
  `recipe`, `name`, `remove` (your own row, or the starter anyone's - but
  never the starter's own), `vote`, and for the starter only
  (`HOST_ONLY`, a 403 otherwise): `add` (a baker with no phone),
  `details`, `phase`, `relink`. A change is a patch of keys; the same
  thing twice writes nothing and the version does not move.
- **Giving a cookie up** (an empty name) clears its contents and recipe
  and deletes the votes for it. A baker who leaves takes their vote and
  the votes for them.
- **The vote** has three steps (`phase`): `plan`, `vote`, `done`. Opening
  needs two cookies on the table; `done` needs `vote`; back to `plan`
  throws the votes away; `done` back to `vote` keeps them.
- **What each side is shown** (`view(doc, role, me)`): everyone with the
  link gets the whole sheet, recipes included. Nobody is sent
  `host.keyHash`, `host.owner` or a baker's `th`; only the starter is
  sent `share`. **Votes:** while the vote is open a phone is sent `myVote`
  and `voted` (how many have) - never who voted for what, and no count
  per cookie. `tally` is sent only when the phase is `done`, and even
  then never who.
- **Nothing derived is stored**: the sum, who has not picked, the
  favourite - all from `state(view, today)` on every read.

## The data (no account)

- `swaps/<id>` - ONE versioned document: `{title, when, take, plate,
  expect, phase, v, share, host: {name, bid, keyHash, owner?}, bakers:
  {<bid>: {name, cookie, al, said, yield, note, recipe, th?, at}}, votes:
  {<bid>: <bid>}, createdAt, updatedAt}`. A baker id is `b` and sixteen
  hex digits: safe as a key inside a document.
- **Every change is decided on the current document inside a
  transaction** (`change()` in `server.js`, through the store's
  `transactKeys`), so twenty phones claiming one cookie leave one of them
  with it, and a vote sent twenty times counts once (tested).
- **The starter's browser is known by `dozen_k`**, an HttpOnly cookie (22
  random characters, `Path` = the app's base, SameSite=Lax), minted only
  once the swap was accepted. Stored only as sha256("dozen browser v1:" +
  key + ":" + swap id).
- **The link key (`share`, 128 random bits) is stored as it is**: the
  starter has to be able to show the link again. The page sends it in the
  **`X-Dozen-Link` header**, never in a URL, and takes it out of the
  address bar as soon as it is read. `relink` replaces it and the old one
  stops at once.
- **A baker's own key.** Joining answers, once, with `me`: "<baker
  id>.<22 random characters>". The phone keeps it (`dozen-join-v1`) and
  sends it in the **`X-Dozen-Me` header**; the server stores only
  `bakers.<bid>.th` = sha256("dozen baker v1:" + key + swap id + baker
  id). Baker ids are sent to everyone, so an id without its key - or with
  another baker's - is just a reader (tested). A phone that loses its key
  cannot get the row back: the starter edits it, or takes it off so they
  can join again. A baker's key survives a new link.
- **The same 404, word for word**, for an unknown id, a malformed one,
  one that expired, one that is not yours and a wrong link key.
- **Expiry on read: 60 days** after the last change. No timer.
- `mine/<owner tag>` - a signed-in starter's swaps.
- **`clock`** (exported from `server.js`) is the server's one source of
  "now", so the tests stand on one evening.

### Privacy, said plainly

First names, cookies, what is in them, notes and the recipes people paste.
No email address, phone number or address. What to avoid ("Can I eat it?")
is a filter on the phone (`prefs.avoid`) and is never sent: nobody's
allergy is stored.

### Limits (per instance, in memory: they slow a script, not a determined one)

10 new swaps per address an hour; 30 distinct wrong ids or links per
address in 15 minutes; 900 writes per address and 400 per swap in 10
minutes; bodies 32 KB; 40 bakers a swap; a recipe 3,000 characters.

## Signed in (free): your other phone

`POST /api/h/:id/keep` (starter only) writes `host.owner` = an HMAC of the
account id AND the swap id ("dozen host v1") and adds the swap to
`mine/<tag>` (an HMAC of the account id, "dozen owner v1"; 30 kept).

## A link opened in a tab that is already open

Found in the browser on build day: setting the address to a `#join=` link
in a tab that already has Dozen open fires `popstate` and then
`hashchange`. The first starts loading the swap and tidies the address to
`#swap`; the second then found no swap on screen and cleared `state.link`,
so the sheet appeared but every change went out with no key (a 404).
`state.opening` makes `route()` wait until the link has loaded, and the
loaded link is put back before the sheet is shown (tested by reading the
source; `11-real-join-by-link` in the build's browser run drove it).

## Offline

`public/sw.js` (network first, this app's own files only, never `api/`)
plus the last copy in `dozen-last-v1`: once loaded, the sheet opens with
no signal. **A change needs the network and is not queued** - the ribbon
says so. An open swap re-reads every 8 seconds while visible, which is how
a baker's phone learns the vote has opened or been announced.

## The look

The lab's house style (`public/app.css` opens with the rules): white page,
hairlines, system fonts, one accent - a dark cocoa, `#4c1820`, dark enough
to carry text as it is (`#f0b9a8` in the dark theme). On phones a floating
pill (Swap, Table, Vote, More); from 900px the same in the header. One
moment of motion, inside `prefers-reduced-motion: no-preference`: the tick
lands when the favourite is announced. **No style attribute anywhere**:
every meter is an SVG whose width is an attribute. Printed, the Table tab
is a two-column sheet of cards and nothing else (`.printonly`).

**The lab card's colours** are that cocoa and a milk-carton blue,
`#4c1820` and `#0058fc`: 20+ in CIE Lab from every card whose own test
demands 20, and 15.1 (Tipout) and 14.3 (Rep) from their nearest
neighbours; white text holds 14.40:1 and 5.52:1. A search of the whole
cube on a 4-step grid found 104 free colours. The emoji is the cookie.

## Local run and tests

```
npm run dev     # memory store, at http://localhost:8198/dozen/
npm test        # the rules first, then end to end over HTTP under a /dozen mount
```

`DOZEN_MEMORY=1` **throws on Cloud Run**. There is no fake-AI switch
because there is no AI. `test/run.js` (36 tests): text; ids and the link;
the sums; the same cookie by another name; the ideas; what a swap may
hold; joining and adding; picking a cookie; giving one up; the recipe;
names and leaving; starter-only changes; the vote; what each side is
shown; where things stand; what is in it; the words; expiry and patches;
no clock and no dice; the example; storage; contrast and the lab card; the
page's promises; the copy and the switches; and over HTTP: signed out,
cross-site writes, starting, a whole swap, what the link may not do, many
taps at once, strangers, the same 404 and expiry, the limiters, hostile
input, the account on a second phone, and what the store holds.

The shared files (`lib/identity.js`, `identity-store.js`, `byok.js`,
`stripe.js`, `webauthn.js`; `public/passkey-client.js`, `verify-banner.js`)
are synced copies - edit them in `eriks-projects/shared/`. `public/qr.js`
is the lab's vendored encoder (renamed `DozenQR`).

## Routes

Public: `GET /api/health`, `/healthz`, `/api/me`, `/sw.js`, the page. No
account: `POST /api/swaps`; the starter: `GET /api/h/:id` (`?since=t`),
`POST /api/h/:id/act`, `DELETE /api/h/:id`; the link (the `X-Dozen-Link`
header, and `X-Dozen-Me` once joined): `GET /api/s/:id`, `POST
/api/s/:id/act`. Signed in: `GET /api/mine`, `POST /api/h/:id/keep`,
`DELETE /api/mine/:id`. The shared account at `/api/auth`.

## Not built, on purpose

- Reminders or anything sent to anyone: you send the link yourself.
- Photographs of the cookies.
- More than one cookie a baker, or more than one prize (prettiest, most
  festive): one vote for one favourite keeps the day simple.
- Votes from people who came to eat but did not bake.
- Getting a row back on a new phone without the starter (there is no
  account behind a baker, on purpose).
- Recipe links: a recipe is pasted as text, so the sheet never sends
  anyone to another site.
- Scaling a recipe to the number needed - Ladle does that for a family's
  own cards.
- Queued offline changes.
- Any model call. "Read this recipe and tick what is in it" would be the
  natural one, behind the lab's usual gates - and it would have to stay a
  suggestion the baker confirms.

## Security

A script CSP on every page; no inline `<script>`, `on*=` or `style=`;
clicks by one `data-act` listener. Every non-GET `/api/*` outside the
shared account refuses another site's request (403) and a body that is not
JSON (415). Every name, cookie, note and recipe is untrusted: cleaned in
the core, escaped on render. `Referrer-Policy: no-referrer` and `noindex`
on the swap APIs. Only the app's own errors reach the page in their words.
Ids are checked against their shape before they are ever used as a key,
and a new swap takes nothing from the page but a name and the details (a
posted `host`, `share`, `v`, `phase`, `bakers` or `votes` is ignored -
tested).

## Commit and PR conventions

Never put a Claude session link in anything pushed to GitHub. See the repo
root CLAUDE.md.
