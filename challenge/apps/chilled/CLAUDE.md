# For Claude: Chilled

The fridge temperature log, off the clipboard. A kitchen names its
fridges, freezers and hot-holds with the limit it works to; staff log a
reading in a few seconds; a unit that is out of range or overdue a check
is the first thing on the screen; and the record goes to the owner or an
inspector as a read-only link or a spreadsheet.

Built 2026-12-26 as drop #104, the day's daily drop. A **business** app by
kind (Hatful, the day before, was an everyday one), so the next regular
drop is an everyday one. No holiday that day; nothing was spiking in
Friction; the ideas inbox was not read (the session had no Lab-data
token). The first idea of the day - January price rises - turned out to
be Hike already.

## Why it exists

Anywhere that sells food keeps a temperature sheet by the fridge: twice a
day, a number and initials. In practice it is filled in when someone
remembers, in a pen that has stopped working, and occasionally all at
once on the morning the inspector is due. Nobody notices the display
fridge has been at 7 degrees since the delivery, and the sheet for
October is in a drawer nobody can name. The paid systems that fix this
are wireless probes on a subscription. A phone and thirty seconds twice a
day is most of the value.

It is **not a repeat** of Shelflife (what at home will go off first),
Baste (an oven timeline), Aisle (counting stock), Zoned (finding fridge
controllers on a till network), Pop Quiz (staff training) or Mislaid
(lost property - the same two-link shape, a different record). Nothing
else in the lab or the portfolio logs temperatures or is a food-safety
record.

## What it does

- **Now** (the first tab): one card - "Everything is in range and
  checked", or a line for each unit that is out of range ("Display fridge
  is out of range: 7.2°C (limit at or below 5.0°C)") or due a check; then
  each unit with its last reading, how long ago, who, and a "Log" button.
- **Logging**: what it reads (a point or a comma, a minus), your name or
  initials (remembered on the phone, `chilled-me-v1`), a note. **An
  out-of-range reading with no note asks once** what was done, then takes
  it as it is on a second tap.
- **Record**: "23 checks in the last 7 days · 2 out of range"; every
  reading by day, newest first, the bad ones marked; "Download the
  spreadsheet"; Undo on a reading for 15 minutes.
- **More**: the two links; the units (change, take out of use, bring
  back); the kitchen's name, how often a check is wanted (4, 6, 8, 12 or
  24 hours) and the scale; clearing readings older than 120 days; the
  example; start again; what is kept.
- **The read-only page** (`#v=<id>.<key>`): the same card, units and
  record, with one button - the spreadsheet.
- **See one** (`#try`, or the button): a made-up café - four units, a
  week of checks, a display fridge running warm with a note, a freezer
  overdue.

**Where it lives:** `challenge/apps/chilled`, served at
`challenge.strongtechnicalconsulting.com/chilled/`, data in `chilled_*`
collections of the lab's `challenge` database. See `challenge/CLAUDE.md`.
Every browser URL is relative to `BASE`; keep it that way.

## No model

**No model is called anywhere in Chilled**, and the page claims none
(tested: the server has no client, `package.json` has no SDK). The shared
account is mounted at `/api/auth` only so the lab's one sign-in and its
confirm-your-email banner behave here as everywhere; nothing in the app
asks for it, and being signed in opens nothing (tested).

## What it must never claim

- **No limit is built in.** What a fridge, a freezer or a hot-hold must
  be kept at differs by country and by what is in it; a number in the
  code would be a legal claim, and wrong somewhere. Every unit's limit is
  typed by the kitchen (the form says "from your own food-safety plan or
  your inspector"), and the test reads the rules' source for any default.
  The placeholders in the forms are examples of a *reading*, not limits.
  If Erik asks for defaults, each needs a source and a jurisdiction
  beside it, like Fluent's facts.
- **It is a record of what was typed.** It reads no thermometer, raises
  no alarm and messages nobody. The test refuses "compliant", "HACCP",
  "certified", "approved by", "audit-proof" and "alarm" on the page.
- **It does not know the rules**: what must be logged, how often, and for
  how long is "for you and your inspector" - said on the first screen and
  under "What this keeps".
- **The time on a reading is when it was logged**, not when the
  thermometer was read. Said on the read-only page, where it matters.

## The rules: `public/chilled-core.js`

One UMD rules file, run three times (the page, the server, the tests). **No
clock and no dice**: `now` and every id are handed in (tested by reading
the source). Turning a time into a date is the page's job (`stamp`).

- **Temperatures are whole tenths of a degree** (4.5 is `45`, -18 is
  `-180`), from -90.0 to 300.0, so nothing meets a floating-point
  fraction (tested: ten thousand tenths are exactly a thousand). What is
  typed is read by its shape (`parseTemp`: one decimal place, a point or
  a comma, either kind of minus), never `parseFloat` (tested by reading
  the page). The door takes only a whole number: `'35'`, `3.55` and
  `[35]` are refused.
- **Text.** The kitchen's name (60), a unit's name (30), who checked
  (24), a note (80). Each passes `refuse`: an email address, a link,
  seven digits in a row, `<` or `>` - refused with a reason.
- **A unit** is `{name, kind, limit, gone, at}`, id `u` and eight hex
  digits, 20 to a log. `kind` is `cold` (a reading ABOVE the limit is out
  of range - a fridge and a freezer are both this) or `hot` (BELOW it
  is). **A reading exactly on the limit is in range.** Two units in use
  cannot share a name. **A unit is never deleted**: `retire` sets `gone`,
  it leaves the first screen and takes no new reading, and its readings
  stay in the record under its name.
- **A reading** is `{u, temp, by, note, at}`, id `r` and eight hex
  digits, 2,000 to a log (a full log with every note at full length is
  about 380 KB: inside one request and well inside one document). **`at`
  is the rules' `now`, never the page's** - on a link, the server's.
- **One door** (`act`): `unit`, `retire {id, on}`, `read`, `unread`
  (**within 15 minutes of `at`, to the millisecond; after that a 400:
  "part of the record now"** - a log anyone can quietly edit is not a
  log), `trim` (readings older than 120 days), `details` (name; `every`;
  `deg`, which is **refused once there is a unit or a reading**, because
  changing it would relabel every number). A change is `{set, del}` of
  dotted keys; the same thing twice writes nothing.
- **Nothing derived is stored**: whether a reading was in range is worked
  out from the unit's limit *as it is now* - so correcting a limit
  re-marks every reading of that unit (said in the form). Each unit's
  `state` is `out` (its last reading is out of range), else `due` (no
  reading, or the last is `every` hours old or more), else `ok`.
- **The spreadsheet** (`csv`, `cell`): oldest first; date and time as the
  page's own two cells; the limit beside each reading and "yes" / "NO".
  A cell with a comma or a quote is quoted, and **a cell that starts with
  `=`, `+`, `-` or an at-sign gets a leading apostrophe** so a note
  cannot run as a formula in an inspector's spreadsheet - except a
  temperature, which is written as a number, minus sign and all (tested).

## The data and the two links

**Until it is put on a link, a log is only on the phone**
(`localStorage`, `chilled-list-v1`): the page applies the same `act`
itself. Nothing is sent - and the page says a log that lives on one phone
goes when the phone does.

**On a link**: `POST /api/lists` sends what the phone holds (cleaned by
`cleanList`: a reading keeps its time, must have one, cannot be more than
a day ahead, and must belong to a unit that is there) and answers, once,
with an id and **two keys**.

- `lists/<id>` - ONE versioned document: `{title, deg, every, v, share,
  look, units, reads, createdAt, updatedAt}`.
- **`share` is the staff key; `look` is the read-only key** (Mislaid's
  `canOpen`). The staff link is `#l=<id>.<key>`: out of the address bar
  at once, kept (`chilled-share-v1`), sent only in the **`X-Chilled-Link`
  header**. The read-only link is `#v=<id>.<key>`: it stays in the
  address bar so the page can be reloaded, travels only in the header,
  and the page stores nothing on a reader's phone.
- **Both links are sent the same `view`** - an inspector needs the names
  and the notes. What differs is what they may do: with the read-only key
  every change and the delete are the same 404, word for word, as a wrong
  link (tested on every action). The staff link can do everything,
  including change a limit: there is no owner-only key (see "Not built").
- **A staff read is told the read-only key** so a second phone can show
  the link. Neither key is in `view`.
- **Every change is decided on the current document inside a
  transaction** (`transactKeys`): twenty phones logging at once all land.
- **The same 404** for an unknown id, a malformed one, a wrong or missing
  key, another log's key of either kind, and a deleted log.
- **Expiry on read: 400 days** after the last change; a read does not
  reset it and writes nothing. Switching the links off deletes at once.
- The staff page re-reads every 20 seconds (`?since=<version>`), the
  read-only page every 30; once a minute the page redraws anyway so "2
  hours ago" and "check due" move on.
- **`clock`** (exported from `server.js`) is the server's one "now".

### Privacy, said plainly

A kitchen's name; unit names and limits; per reading a temperature, a
first name or initials, a note and a time. No email address, phone
number or account id, and **nothing about who read the log** (a read
writes nothing - tested). The initials are staff's own, typed by them.

### Limits (per instance, in memory: they slow a script, not a determined one)

10 new logs on a link per address an hour; 30 distinct wrong ids or keys
per address in 15 minutes (the same dead link asked for again is not
counted twice); 600 writes per address and 400 per log in 10 minutes;
bodies 512 KB (a full log fits in one request - tested); 20 units; 2,000
readings.

## The look

The lab's house style (`public/app.css` opens with the rules): white page,
hairlines, system fonts, one accent - a deep leaf green, `#145a00`, for
the brand dot, links and the primary button (`#a9e39a` in the dark
theme). "Out of range" is red and "Check due" amber, each a word, never
colour alone. On phones a floating pill (Now, Record, More); from 900px
the same in the header. No animation beyond colour transitions, all
inside `prefers-reduced-motion: no-preference`. **No style attribute
anywhere.** Each Log button carries its unit's name for a screen reader.

**The lab card's colours** are that green and a sage, `#145a00` and
`#488260`: 12.1 (12.08) from Feedfix and 12.1 (12.08) from Sprout, and
20+ from every card whose own test demands 20. White text holds 8.43:1
and 4.53:1. This test pins 12.0: only 57 colours on a 2-step grid were
left at 11.5 or more. The rule needs Erik's decision: see
`challenge/CLAUDE.md` "Lab card colours". The emoji is the thermometer.

## Local run and tests

```
npm run dev     # memory store, at http://localhost:8212/chilled/
npm test        # the rules first, then end to end over HTTP under a /chilled mount
```

`CHILLED_MEMORY=1` **throws on Cloud Run**. There is no fake-AI switch
because there is no AI. `test/run.js` (27 tests): text; ids and the
links; temperatures; a unit; a reading; the details and old readings;
where the log stands; the spreadsheet; what is kept; putting a held log
on a link; no clock and no dice; the example; contrast and the lab card;
the page's promises; the copy and the switches; and over HTTP: signed
out, cross-site writes, putting a log on a link, **the read-only link
reads and nothing else**, two staff phones on one log, many taps at once,
the same 404, expiry, the limiters, hostile input, the account, and what
the store holds. In the test file the file reader is `text()`, because
`read()` logs a reading.

The shared files (`lib/identity.js`, `identity-store.js`, `byok.js`,
`stripe.js`, `webauthn.js`; `public/verify-banner.js`) are synced copies -
edit them in `eriks-projects/shared/`. The server, the store, the two-key
link code and the HTTP tests follow Mislaid; the spreadsheet follows Odo.

## Routes

Public: `GET /api/health`, `/healthz`, the page. A log on a link (the
`X-Chilled-Link` header): `POST /api/lists`; `GET /api/l/:id` (`?since=t`;
either key); `POST /api/l/:id/act` and `DELETE /api/l/:id` (the staff key
only). The shared account at `/api/auth`.

## Not built, on purpose

- **Reading a probe.** Bluetooth thermometers exist and Web Bluetooth
  does not on an iPhone; it would also turn "what you typed" into "what
  we measured", which is a different promise.
- **Alerts**: a text or a push when a unit is out of range or a check is
  missed. Nothing is scheduled in the lab and sending needs a provider
  and a secret. The first screen is the alert, when someone looks.
- **Built-in limits or any country's rules** (above).
- **An owner-only key**, so that staff could log but not change a limit
  or retire a unit. A third key is a small change to `canOpen` and the
  act route (Hatful's `guestMay` is the shape, turned round).
- Other checks on the same sheet: cooking and cooling temperatures,
  deliveries, cleaning, opening and closing lists. A "what was probed"
  field would be the start; each is its own record.
- Signing a day off, or a manager's countersignature.
- Charts. An inspector wants the list; a trend line is the natural next
  thing for an owner.
- More than one site in a log: one log per kitchen.
- Working with no signal from a cold start (no service worker). Once the
  page is open a log that is not on a link needs no network at all -
  which matters in a walk-in.
- Any model call.

## Security

A script CSP on every page; no inline `<script>`, `on*=` or `style=`;
clicks by one `data-act` listener, forms by one `submit` listener. Every
non-GET `/api/*` outside the shared account refuses another site's request
(403) and a body that is not JSON (415). Every name and note is
untrusted: cleaned in the core, escaped on render, and made safe again
for a spreadsheet. The spreadsheet is made in the browser and handed to
it as a download; nothing is uploaded. `Referrer-Policy: no-referrer` and
`noindex` on the log APIs. Only the app's own errors reach the page in
their words. Ids and kinds are checked against their shapes and lists
before they are ever used; a reading's time is the rules' and the
server's, never the page's (a posted `at` on `read` is ignored - tested);
and a log put on a link takes nothing from the page but its name,
settings, units and readings (a posted `share`, `look`, `v`, `id` or
`createdAt` is ignored - tested).

## Commit and PR conventions

Never put a Claude session link in anything pushed to GitHub. See the repo
root CLAUDE.md.
