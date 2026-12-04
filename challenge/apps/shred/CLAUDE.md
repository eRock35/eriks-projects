# For Claude: Shred

A small company's retention schedule that actually runs: every kind of
personal data it holds, how long each is kept, who looks after it, the
clear-outs that are due - and a line of evidence each time one is done.

Built on 2026-12-04 by the daily run **for 2026-12-03**, which had been
missed; its lab entry is dated 2026-12-03 and sits after Seated, so it is
drop #80. A **business** app by kind (Seated, the newest drop before it,
was an everyday one), so the next regular drop is an everyday one. No
holiday that day, and the ideas inbox was empty. It answers a rising
problem in Friction: "No approved retention schedule or evidence trail for
personal-data categories".

## Why it exists

Most small companies have a retention policy somebody wrote once. Nobody
knows whether it was ever approved, nobody is named against each line, and
nothing ever gets deleted - until a customer's security questionnaire, an
insurer or an auditor asks "how long do you keep this, and can you show
it?". The honest answer is a shrug and a folder of CVs from 2019.

Shred is the schedule, the approval, the reminder and the evidence: one
page for whoever keeps it, a link of their own for each owner, and one link
for whoever signs it off.

It is **not a repeat** of Handback (physical kit), Lastday (a leaver's
accounts), Shadow (software nobody approved), Replay (records of automated
decisions), Canon (metric definitions), Leash or Sieve (AI agents) or Snug
(a home's recurring jobs). It keeps ONE thing: what personal data is kept
for how long, and proof it was cleared out on time.

## What it does

- **A schedule in a minute, no sign-in** (`#new`): the keeper's first
  name, the schedule's name and an optional **pasted list** - one kind of
  data to a line: what it is, then how long ("6 months"), where it lives
  and who looks after it, commas or tabs. A line with no period gets the
  starting point for what it sounds like, **marked "suggested"** until
  someone edits the row. Owners are made from the names.
- **Now**: due now, on hold, cleared out; whether the schedule is approved
  as it stands; a card per clear-out that is due, with the one sentence
  that says what to delete **to the date** ("Delete what was collected
  before Jun 3, 2026."), who owns it, what they said is in the way, and
  "Record the clear-out"; what is coming up in 14 days; what needs a look
  (no period, no owner, unchecked suggestions); what is on hold; the
  latest evidence.
- **Schedule**: every row, searchable, filtered All / Due / On hold / To
  fix. A row is edited, given to an owner, put on hold (a reason is
  needed), cleared out, has its last clear-out taken back, or is taken off
  (its evidence stays).
- **People**: the owners, each with their own link (copy, share, QR), a
  note to send them, rename, replace the link, remove - and the approver's
  link.
- **An owner's own link** (`#me=<schedule>.<person>.<key>`): the rows they
  look after and **nothing about anyone else's**. For each one due: what
  to delete, "Record the clear-out" (deleted, with an optional count and
  note - or checked, nothing to delete) or "Can't yet" (what is in the
  way; it stays due and the keeper sees it).
- **The approver's link** (`#ok=<schedule>.<key>`): the schedule to read -
  rows, owners' names, holds - and two buttons: approve it as it stands
  (a name is asked; refused while any row has no period) or ask for
  changes (a note). No evidence, no activity, nobody's link.
- **An approval covers a fingerprint of each row** (`print`): label,
  category, why, how long, from when, how often. Change any of those, add
  a row or take one off and the page says the schedule is **no longer
  approved as it stands** and which rows. Where it lives, who owns it, a
  hold and a clear-out do not touch it. Changing a row back is the
  approved schedule again.
- **Evidence**: every clear-out is a line - what, the cut-off it was done
  to, how long that was, who, the day, an optional count and note - with a
  reference (`SH-XXXX-XXXX`) worked out from the record, the same on the
  keeper's and the owner's copy. An approval has one too (`AP-...`). They
  are references, **not signatures**, and the page says so.
- **More**: the name, the schedule as CSV, the evidence as CSV (formula
  cells defused), print, all activity, what is kept, delete.
- **See one in use** (`#try`): Harbour & Finch on Thursday December 3 -
  ten kinds of data, approved by Dana in September with two rows added
  since, the rejected CVs 13 days late with Maya's reason, the CCTV due
  today, the customer contracts on hold, the staff health notes with no
  period - as Sam who keeps it, Maya who owns three rows or Dana who
  approves. The same code and rules, in memory only, on its own fixed day.

**Where it lives:** `challenge/apps/shred`, served at
`challenge.strongtechnicalconsulting.com/shred/`, data in `shred_*`
collections of the lab's `challenge` database. See `challenge/CLAUDE.md`.
Every browser URL is relative to `BASE`; keep it that way.

## What it must never claim

- **It deletes nothing.** Shred has no access to anybody's systems. It
  says what is due and keeps the record that a person said they did it.
  The page says "Shred deletes nothing in your systems" in four places;
  keep that.
- **Its suggestions are not legal advice.** The periods in `GUESS` are
  starting points many small firms use (six months for rejected CVs,
  seven years for payroll, thirty days for CCTV...). What must be kept,
  and for how long, depends on the country and the trade. A suggested
  period is marked until a person edits the row, the approver sees the
  mark, and **nothing is suggested for health or criminal-record data**.
  The page never says "compliant", "compliance", "GDPR-ready" or
  "guarantee" (tested).
- **A reference is not a signature**, and an approval is a name typed by
  whoever held the link.

## No model

**No model is called anywhere in Shred**, and the page claims none
(tested: the server has no client, `package.json` has no SDK). The
category and the starting period are a short table of words; the note to
an owner is three templates. The shared account is mounted only so a
keeper can open their schedule on a second phone.

## The rules: `public/shred-core.js`

One UMD rules file, run three times (the page, the server, the tests). **No
clock and no dice**: `now`, `today`, every new id and every link key are
handed in (tested by reading the source).

- **Text.** Every text field passes `refuse`: an email address (an at-sign
  of any width), a link, seven digits in a row, markup - refused with a
  reason, never quietly changed. The count on a clear-out is a whole
  number up to 9,999,999: a count, never a list.
- **A row**: `{label, cat, where, basis, n, unit, from, every, pid, ts,
  since, g?, hold?, cant?}`. `n: 0` is "not decided yet" - a gap the page
  keeps pointing at, never due. `unit` d/w/m/y (at most 3650 days, 520
  weeks, 600 months, 100 years); `from` is what the time is counted from
  (collected / the person left or the account closed / the end of its
  financial year / the last contact); `every` is 1, 3, 6 or 12 months.
- **When a clear-out is due** (`state`): the first on the day the row was
  added (`since`), then `every` calendar months after the last one
  recorded (`addMonths`: Jan 31 + 1 month is the end of February).
  `due` on the day, `late` after it, `soon` within 14 days before, `hold`
  while held, `gap` with no period.
- **The cut-off** (`cutoff`): today minus the period, by the calendar.
  `cutSays` turns it into the sentence on the card.
- **Recording one** (`runChange`, used by both doors): refused on a held
  row, a row with no period, and a second time on the same day for the
  same row (409 `already` - which is also what makes twenty taps one
  line). The line snapshots the label, the cut-off and the period, so it
  still reads right after the row is renamed, changed or removed. The
  latest 500 are kept.
- **One door for the keeper** (`act`): `details`, `addpeople`,
  `renameperson`, `delperson` (only once they look after nothing),
  `relink`, `relinkok`, `addrows` (a `pid`, or a `who` name that is
  matched or made; one bad row refuses the lot), `editrow` (clears the
  "suggested" mark), `delrow` (not while held), `assign`, `hold`,
  `unhold`, `run`, `undorun`, `clearcant`.
- **One door for an owner** (`mine`): `run`, `cant` (a note is required),
  `uncant` - **on a row they look after, or it is a 404**.
- **One door for the approver** (`sign`): `approve`, `ask` - a name is
  required for both.
- **Nothing derived is stored**: what is due, the chips, whether the
  schedule is approved as it stands and every reference come from
  `state(doc, today)` / `approvalOf(doc)` on every read.
- **What each side is shown** (`view`): the keeper gets the schedule,
  never `host.keyHash` or `host.owner`. An owner gets their own name,
  their own rows and the evidence for those rows - **no other owner, no
  other row, no log, no approval, no link key**. The approver gets every
  row (no "can't" notes), the owners' names, the approval and their own
  request for changes - **no evidence, no log, no link key**. All shaped
  like the document, so the page runs the same `state` on each.
- Maps keyed by typed names have no prototype.

## The data (no account)

- `books/<id>` - ONE versioned document: `{title, v, host: {name,
  keyHash, owner?}, sign: {k}, people: {<pid>: {name, ts, k}}, rows:
  {<rid>: ...}, ev: [{t, rid, label, d, at, by, cut, from, keep, c?,
  n?}], approval?: {at, d, by, fp}, review?: {at, by, n}, log: [...],
  createdAt, updatedAt}`. At most 40 people, 80 rows, the latest 500
  clear-outs and 200 events. (The collection is called `books` because
  the server was built on Handback’s copy of the lab's skeleton; the page
  says "schedule".)
- **Every change is decided on the current document inside a transaction**
  (`change()` in `server.js`, through the store's `transactKeys`).
- **The day it is where the person is**: the page sends its own calendar
  day with each change; the server believes it only within one day of its
  own UTC day (`dayFor`), so a clear-out cannot be dated last month.
- **The keeper's browser is known by `shred_k`**, an HttpOnly cookie (22
  random characters, `Path` = the app's base, SameSite=Lax), minted only
  once the schedule was accepted. Stored only as sha256("shred browser
  v1:" + key + ":" + schedule id).
- **An owner's link key (`people.<pid>.k`) and the approver's
  (`sign.k`), 128 random bits each, are stored as they are**: the keeper
  has to be able to show the links again. `relink` / `relinkok` replace
  one and the old link stops at once. The page sends a key in the
  **`X-Shred-Link` header**, never in a URL, and takes it out of the
  address bar as soon as it is read (`#mine` / `#ok`); the phone keeps it
  in `shred-mine-v1` / `shred-oks-v1` so the page opens again.
- **The same 404, word for word**, for an unknown id, a malformed one, one
  that expired, one that is not yours, a wrong link key and someone
  else's.
- **Expiry on read: 400 days** after the last change (longer than the
  yearly cadence): the read that finds it deletes it. No timer.
- `mine/<owner tag>` - a signed-in keeper's list.

### Privacy, said plainly

Kinds of data, first names and what was recorded; nothing else, held in
code. **No record of anyone's personal data, no email address and no
phone number is ever asked for** - a hold's reason asks for "no names of
the people involved". Anyone holding an owner's link can record a
clear-out for that owner's rows under that owner's name; anyone holding
the approver's link can approve under any name they type. Those are
links the keeper sends to people they trust, and can replace. What it
does not stop: someone recording a clear-out they did not do. The page
does not claim more.

### Limits (per instance, in memory: they slow a script, not a determined one)

10 new schedules per address an hour; 30 distinct wrong ids or links per
address in 15 minutes; 900 writes per address and 300 per seat (the
keeper, one owner's link, the approver's link) in 10 minutes; bodies 32
KB.

## Signed in (free): the keeper's other phone

`POST /api/b/:id/keep` (keeper only) writes `host.owner` = an HMAC of the
account id AND the schedule id ("shred seat v1") and adds the schedule to
`mine/<tag>` (an HMAC of the account id, "shred owner v1"; 30 kept).
Signed in on another phone, that account is the keeper. An owner's or the
approver's link is never tied to an account.

## Offline

`public/sw.js` (network first, this app's own files only, never `api/`)
plus the last copy in `shred-last-v1`: once loaded, what is due opens
with no signal. **A change needs the network and is not queued** - the
ribbon says so. An open page re-reads every 8 seconds while visible
(`?since=` answers `{same: true}` when nothing moved).

## The look

The lab's house style (`public/app.css` opens with the rules): a pure white
page (true black in the dark theme), hairlines, system fonts, one accent -
a deep green, `#004400` (`#a4e5a4` in the dark theme), which is also the
lab card's first colour. On phones a floating pill (Now, Schedule, People,
More); from 900px the same in the header; an owner's list and the
approver's page have no navigation at all. Sheets are bottom sheets on
phones and dialogs from 900px. One moment of motion, inside
`prefers-reduced-motion: no-preference`: the tick lands when the last
clear-out that was due is recorded, or when the schedule is approved
(`.fin.just .bow`). No style attribute anywhere.

**The lab card's colours** are that green and a midnight navy, `#004400`
and `#000068`, picked by Stroll's rule: 20+ in CIE Lab from every card
whose own test demands 20, otherwise the farthest free - 16.4 (Feedfix)
and 16.9 (Haul) from their nearest neighbours. Shred's test holds 16.3+
against the cards that existed when it dropped and asks nothing of later
ones. The emoji is the wastebasket.

## Local run and tests

```
npm run dev     # memory store, at http://localhost:8193/shred/
npm test        # the rules first, then end to end over HTTP under a /shred mount
```

`SHRED_MEMORY=1` **throws on Cloud Run**. There is no fake-AI switch
because there is no AI. `npm test` runs with
`REQUIRE_VERIFIED_FOR_FREE_AI=0` like every lab app. `test/run.js` (40
tests): text; days; ids and the two links; a row; what a name sounds
like; the cut-off; adding rows; people; when a clear-out is due;
recording one; a hold; an owner's door; the approver's door; what an
approval covers; what each side is shown; references; the reminder; the
pasted list; the CSVs; the log; no clock and no dice; the example;
storage; contrast and the lab card; the page's promises; the copy and
the switches; and over HTTP: signed out, cross-site writes, starting, a
whole quarter, the day it is, a link opening nothing else, replaced
links, many taps at once, keeper-only changes, the same 404 and expiry,
the limiters, hostile input, the account on a second phone, and what the
store holds.

The shared files (`lib/identity.js`, `identity-store.js`, `byok.js`,
`stripe.js`, `webauthn.js`; `public/passkey-client.js`, `verify-banner.js`)
are synced copies - edit them in `eriks-projects/shared/`. `public/qr.js`
is the lab's vendored encoder (Handback’s copy, renamed `ShredQR`).

## Routes

Public: `GET /api/health`, `/healthz`, `/api/me`, `/sw.js`, the page. No
account: `POST /api/books`; the keeper: `GET /api/b/:id` (`?since=t`),
`POST /api/b/:id/act`, `DELETE /api/b/:id`; an owner's link (the
`X-Shred-Link` header): `GET /api/h/:id/:pid`, `POST
/api/h/:id/:pid/act`; the approver's link (the same header): `GET
/api/a/:id`, `POST /api/a/:id/act`. Signed in: `GET /api/mine`, `POST
/api/b/:id/keep`, `DELETE /api/mine/:id`. The shared account at
`/api/auth`.

## Not built, on purpose

- Deleting anything anywhere: no connectors to mail, drives, HR or
  accounting systems (each would be a new credential and a new risk).
- Legal advice, a country picker, statutory minimums per jurisdiction.
- Sending anything: no email, no text, no push. The keeper sends the
  links and the note themselves, so Shred never holds a contact detail.
- Data-subject requests, a record of processing, DPIAs, consent logs.
- Files as evidence (screenshots, exports): a count and a note only.
- E-signatures; a second approver; roles beyond keeper, owner, approver.
- A full history of each row's past periods beyond the latest 200 events;
  queued offline changes.
- Any model call.

## Security

A script CSP on every page; no inline `<script>`, `on*=` or `style=`;
clicks by one `data-act` listener. Every non-GET `/api/*` outside the
shared account refuses another site's request (403) and a body that is not
JSON (415). Every name, label and note is untrusted: cleaned in the core,
escaped on render. `Referrer-Policy: no-referrer` and `noindex` on the
schedule APIs. Only the app's own errors reach the page in their words.
Ids are checked against their shape before they are ever used as a key,
and a new schedule takes nothing from the page but names and rows (a
posted `host`, `sign`, `ev`, `approval` or `log` is ignored - tested).

## Commit and PR conventions

Never put a Claude session link in anything pushed to GitHub. See the repo
root CLAUDE.md.
