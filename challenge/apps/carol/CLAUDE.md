# For Claude: Carol

Carolling without the song sheets. Somebody leads; everyone else has the
words on their own phone, on the verse the leader is on. Each carol has
the note it starts on, which the phone will sound. Anyone can ask for a
carol.

Built 2026-12-12 as drop #87. An **everyday** app by kind (the newest drop
before it was a business one), so the next regular drop is a business
one. No holiday that day and the ideas inbox was empty. It is the
fortnight before Christmas on purpose: this is when streets, choirs,
schools, offices and families go carolling.

## Why it exists

Carolling is organised with photocopies. There are never enough, nobody
can read them in the dark, half the group is on the wrong verse by the
second song, and whoever starts each carol starts it wherever their voice
happens to be - usually too high, which everyone finds out at "sleep in
heavenly peace". Nobody has a piano on a doorstep.

Carol is one link that puts the words on every phone, moves them when the
leader moves, and gives the first note.

It is **not a repeat** of Ajar (an advent calendar of things to do, planned around a family's week), Inside Joke or Pencil (games and scores), Spotted (a road-trip game with every phone playing), Baste, Yoink, Seated, Envelope, Perch or Dozen (other December jobs: an oven timeline, a gift game, a seating plan, tips, an elf, a cookie exchange), or Chapter (a book club). Payee, the day before, was a business drop. Nothing else in the lab or the portfolio shows words, plays a note or has one phone lead the others. The Christmas seeds in `challenge/CLAUDE.md` (gift budget and list sharing, secret Santa, thank-you notes) are still free for the 25th.

## What it does

- **The songbook** (`#book`, and the Songbook tab inside a sing): 24
  carols. Find one by its title or by a line you remember ("one-horse
  open sleigh"); filter Festive or Sacred. A carol opens with every
  verse, who wrote it and when, and "Hear the note". It needs no sing, no
  name and - once the page has loaded - no signal.
- **A sing in a minute, no sign-in** (`#new`): your first name, a name for
  it, the day if you know it, and a set to start from: the eight everyone
  knows, festive only, or an empty list. Whoever starts it leads it.
- **Set list**: the songs in order, about how long they run, the note each
  starts on. The leader moves a song up or down, takes it off, chooses how
  many verses to sing and moves the note lower or higher (five steps
  either way). "Asked for" lists the carols singers asked for, with who
  asked, and an Add button.
- **Sing**: before the start, the leader sees "Start the singing" and
  everyone else is told what is first. Once it starts, every phone shows
  the song being sung with the current verse marked; the leader has Back
  and Next ("Next: Chorus", "Next song: Joy to the World", and at the end
  "Finish") or taps any verse to jump to it. Each phone re-reads every 2.5
  seconds while the singing is on, scrolls the new verse into view, and
  holds a screen wake lock so it does not go dark mid-carol. After
  "Finish": what was sung, to copy.
- **Asking for a carol**: following along needs nothing. A phone that adds
  a first name may ask for one carol at a time; the leader sees who asked.
  Adding the carol to the list answers everyone who asked for it.
- **More**: the invitation and the link (copy, share, QR, replace), the
  names that are in, the details, the size of the words (three sizes, kept
  on the phone), starting the evening over, deleting.
- **See one** (`#try`): the Birch Lane carol walk a week out - eight
  songs, six names, two carols asked for - as Nora, who is leading, or
  Tomas, who was sent the link; and "See it mid-song": the night itself,
  on the second verse of Silent Night. The same code and rules, in memory
  only.

**Where it lives:** `challenge/apps/carol`, served at
`challenge.strongtechnicalconsulting.com/carol/`, data in `carol_*`
collections of the lab's `challenge` database. See `challenge/CLAUDE.md`.
Every browser URL is relative to `BASE`; keep it that way.

## No model

**No model is called anywhere in Carol**, and the page claims none (tested:
the server has no client, `package.json` has no SDK). The shared account is
mounted only so the leader can lead from a second phone.

## The songbook: `public/songs.js`

Every word was typed out by hand from texts in the **public domain**: each
carol was in print before 1910 (the test reads every year in every `by`
line). **Nothing newer goes in.** "Rudolph", "White Christmas", "Winter
Wonderland", "Carol of the Bells" (the English words are from 1936) and
their like belong to somebody; the test names several and fails if one
appears. If Erik asks for a modern song, the answer is a licence, not a
quiet addition.

A song is `{id, title, by, kind: 'festive' | 'sacred', key, minor, start,
pace, parts}`. `parts` are `['v' | 'c', [lines]]`: verses are numbered as
they come, a `c` is the chorus. The Twelve Days and I Saw Three Ships are
built from their pattern. Lines use curly quotes (the test refuses a
straight one, so a line can never end a string early).

**The starting note** is `start`, a MIDI number (60 is middle C), given
in `key`: the usual hymnal key or a step or two under it, so the top of
the tune stays near D above middle C's octave. The test checks that every
song starts on the keynote, the third or the fifth of its key, and pins
which is which for all 24 (Joy to the World on the keynote, The First
Noel on the third, Silent Night on the fifth...). It was written from
knowing the tunes, not measured against recordings: if someone says a
note is wrong, check the tune's first note against its key and fix
`start`. The page says, everywhere the note appears, that it is "a place
to start" and the leader can move it.

`pace` is rough seconds a line and is used for "about 13 minutes" and
nothing else.

## The rules: `public/carol-core.js`

One UMD rules file, run three times (the page, the server, the tests). **No
clock and no dice**: `now`, today, every id and every key are handed in
(tested by reading the source).

- **Text.** Every text field passes `refuse`: an email address, a link,
  seven digits in a row, markup - refused with a reason, never quietly
  changed. There are only two free-text fields: a first name and the
  sing's name.
- **The set list** is one key, `set`, an array of `{id, s, n, tr}`: a
  place id (`i` and eight hex digits), a song id from the book, how many
  verses (0 = all) and how far the note was moved. `setOf` cleans it on
  every read (unknown songs, repeated ids and repeated songs are dropped),
  so a song is on a list once. A change to the list writes the whole
  array, decided on the current one inside the server's transaction.
- **`partsOf(song, n)`**: every part up to the n-th verse and the chorus
  that follows it. A song that opens with its chorus (Go, Tell It on the
  Mountain) keeps that chorus.
- **Where the leader is**: `pos: {i, p}` - a place on the list and a part
  of that song. **`go` names the place it is going to**, never "next", so
  the same tap sent twice (or twenty times) is one step and writes
  nothing the second time. `sung.<item id>` is set the first time a song
  is stood on.
- **The evening has three steps** (`phase`): `plan`, `live`, `done`.
  Starting needs a song and lands on the first part of the first one;
  `done` needs `live`; `done` back to `live` keeps the place; back to
  `plan` clears the place and what was sung.
- **The list changes under the leader's feet**: a song taken off while it
  is being sung moves the place to the one after it (or before it; or
  nowhere, with nothing left - the page then says so). Cutting a song to
  fewer verses than where the leader stands puts them on its last part.
- **One door** (`act`): `join` (a phone with the link, once), `name`,
  `remove` (your own row, or the leader anyone's - but never the
  leader's own), `ask`, and for the leader only (`HOST_ONLY`, a 403
  otherwise): `song`, `drop`, `move`, `verses`, `pitch`, `go`, `phase`,
  `details`, `relink`. A change is a patch of keys; the same thing twice
  writes nothing and the version does not move.
- **What each side is shown** (`view(doc, role, me)`): the same thing -
  the set list, the place, first names and what each asked for. Nobody is
  sent `host.keyHash`, `host.owner` or a singer's `th`; only the leader is
  sent `share`. Before the start nobody is sent a place.
- **Nothing derived is stored**: the parts, the minutes, what is next,
  who asked for what - all from `state(view, today)` on every read.

## The data (no account)

- `sings/<id>` - ONE versioned document: `{title, when, phase, v, share,
  host: {name, sid, keyHash, owner?}, singers: {<sid>: {name, ask, th?,
  at}}, set: [{id, s, n, tr}], pos: {i, p}, sung: {<item id>: 1},
  createdAt, updatedAt}`. A singer id is `s` and sixteen hex digits: safe
  as a key inside a document. **Not one word of a carol is stored** - the
  words are a file the page loads (tested against the store's dump).
- **Every change is decided on the current document inside a
  transaction** (`change()` in `server.js`, through the store's
  `transactKeys`), so the same carol added twenty times at once is on the
  list once, and twenty phones adding a name at once are all in (tested).
- **The leader's browser is known by `carol_k`**, an HttpOnly cookie (22
  random characters, `Path` = the app's base, SameSite=Lax), minted only
  once the sing was accepted. Stored only as sha256("carol browser v1:" +
  key + ":" + sing id).
- **The link key (`share`, 128 random bits) is stored as it is**: the
  leader has to be able to show the link again. The page sends it in the
  **`X-Carol-Link` header**, never in a URL, and takes it out of the
  address bar as soon as it is read. `relink` replaces it and the old one
  stops at once.
- **A singer's own key.** Adding a name answers, once, with `me`:
  "<singer id>.<22 random characters>". The phone keeps it
  (`carol-join-v1`) and sends it in the **`X-Carol-Me` header**; the
  server stores only `singers.<sid>.th` = sha256("carol singer v1:" + key
  + sing id + singer id). Singer ids are sent to everyone, so an id
  without its key - or with another singer's - is just a reader (tested).
  A singer's key survives a new link.
- **The same 404, word for word**, for an unknown id, a malformed one,
  one that expired, one that is not yours and a wrong link key.
- **Expiry on read: 30 days** after the last change. No timer.
- `mine/<owner tag>` - a signed-in leader's sings.
- **`clock`** (exported from `server.js`) is the server's one source of
  "now", so the tests stand on one evening.

### Privacy, said plainly

First names, a set list and which carol each name asked for. No email
address, phone number or address. How big the words are drawn is kept on
the phone and never sent. The note is played by the phone; **nothing is
ever listened to or recorded** (no microphone is asked for; tested).

### Limits (per instance, in memory: they slow a script, not a determined one)

10 new sings per address an hour; 30 distinct wrong ids or links per
address in 15 minutes; 900 writes per address and 400 per sing in 10
minutes; bodies 32 KB; 60 names a sing; 40 songs a set (the book holds
24).

## Following the leader

There is no socket and nothing pushed: an open sing re-reads
`?since=<version>` (answered `{same: true}` when nothing moved) every 8
seconds, every 4 on the Sing tab before the start (a phone waiting for
the first song), and every 2.5 seconds while the phase is `live` - only
while the page is showing. A verse change therefore reaches a phone within about three
seconds - fine for carols, where the leader taps as the last line ends.
Each read is one document. The page scrolls the new verse into view only
when the place changes (so reading ahead is not pulled back), smoothly
only without reduced motion.

**The wake lock** is asked for only while the phase is `live`, the Sing
tab is showing and the page is visible, and is released otherwise. A
browser without one simply dims as usual.

**The note** is two triangle-wave oscillators through one gain envelope
(Web Audio, about two seconds): the note and, quieter, the octave above,
because a phone's speaker loses a low D. It needs a tap (browsers allow
sound only from one), which every "Hear the note" is.

## Signed in (free): your other phone

`POST /api/h/:id/keep` (leader only) writes `host.owner` = an HMAC of the
account id AND the sing id ("carol host v1") and adds the sing to
`mine/<tag>` (an HMAC of the account id, "carol owner v1"; 30 kept).

## Offline

`public/sw.js` (network first, this app's own files only, never `api/`)
keeps the page and `songs.js`, so **the whole songbook opens with no
signal**; the last copy of the sing is in `carol-last-v1`, so the set
list does too. **Following the leader and every change need the network
and nothing is queued** - the ribbon says so.

## The look

The lab's house style (`public/app.css` opens with the rules): white page,
hairlines, system fonts, one accent - a midnight blue, `#00184c`
(`#a9c4ff` in the dark theme). On phones a floating pill (Sing, Set list,
Songbook, More); from 900px the same in the header. The words are the
page: every part of the song, the one being sung with the accent rule
beside it and full-strength text, the others quieter. The leader's Back
and Next sit in a bar that stays above the pill. One moment of motion,
inside `prefers-reduced-motion: no-preference`: the tick lands when the
evening is called done. **No style attribute anywhere**: the meter is an
SVG whose width is an attribute, and the three sizes of the words are
classes.

**The lab card's colours** are that blue and an advent violet, `#00184c`
and `#8800b8`: 20+ in CIE Lab from every card whose own test demands 20,
and 14.2 (Tells) and 14.9 (Yoink) from their nearest neighbours; white
text holds 17.00:1 and 7.67:1. A search of the whole cube on a 4-step
grid found 32 free colours - the cube is nearly full, and a later drop
may have to relax the rule. The emoji is the musical notes.

## Local run and tests

```
npm run dev     # memory store, at http://localhost:8198/carol/
npm test        # the rules first, then end to end over HTTP under a /carol mount
```

`CAROL_MEMORY=1` **throws on Cloud Run**. There is no fake-AI switch
because there is no AI. `test/run.js` (32 tests): text; ids and the link;
the songbook; the parts of a song; the starting note; what a sing may
hold; adding a name; asking for a carol; the set list; leading; what each
side is shown; where things stand; the words; expiry and patches; no
clock and no dice; the example; storage; contrast and the lab card; the
page's promises; the copy and the switches; and over HTTP: signed out,
cross-site writes, starting, a whole evening, what the link may not do,
many taps at once, strangers, the same 404 and expiry, the limiters,
hostile input, the account on a second phone, and what the store holds.

The shared files (`lib/identity.js`, `identity-store.js`, `byok.js`,
`stripe.js`, `webauthn.js`; `public/passkey-client.js`, `verify-banner.js`)
are synced copies - edit them in `eriks-projects/shared/`. `public/qr.js`
is the lab's vendored encoder (renamed `CarolQR`).

## Routes

Public: `GET /api/health`, `/healthz`, `/api/me`, `/sw.js`, the page. No
account: `POST /api/sings`; the leader: `GET /api/h/:id` (`?since=t`),
`POST /api/h/:id/act`, `DELETE /api/h/:id`; the link (the `X-Carol-Link`
header, and `X-Carol-Me` once a name is in): `GET /api/s/:id`, `POST
/api/s/:id/act`. Signed in: `GET /api/mine`, `POST /api/h/:id/keep`,
`DELETE /api/mine/:id`. The shared account at `/api/auth`.

## Not built, on purpose

- Any song still in copyright (above).
- The tune: no sheet music, no melody played, no backing track. One note.
- Handing the lead to another phone mid-evening (the account does it for
  the leader's own second phone).
- Knowing how many phones are following: that would mean every phone
  writing every few seconds. The page says names are not a head count.
- A door-by-door route or a map: Carol holds no address.
- Your own songs or changed words: free text that every phone displays is
  a moderation job, and the copyright rule could not be kept.
- Other languages' carols, and other seasons' songs. A second book would
  be a small change to `songs.js` and the filter.
- Printing. The point is not to.
- Queued offline changes.
- Any model call. "Build me a 20-minute set for children" would be the
  natural one, behind the lab's usual gates.

## Security

A script CSP on every page; no inline `<script>`, `on*=` or `style=`;
clicks by one `data-act` listener. Every non-GET `/api/*` outside the
shared account refuses another site's request (403) and a body that is not
JSON (415). Every name and title is untrusted: cleaned in the core, escaped
on render; a song is only ever an id looked up in the book.
`Referrer-Policy: no-referrer` and `noindex` on the sing APIs. Only the
app's own errors reach the page in their words. Ids are checked against
their shape before they are ever used as a key, and a new sing takes
nothing from the page but two names, a day and which set to start from (a
posted `host`, `share`, `v`, `phase`, `singers`, `set`, `pos` or `sung`
is ignored - tested).

## Commit and PR conventions

Never put a Claude session link in anything pushed to GitHub. See the repo
root CLAUDE.md.
