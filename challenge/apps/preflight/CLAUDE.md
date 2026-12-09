# For Claude: Preflight

Check a payment file before the bank does - a NACHA ACH file or an ISO
20022 pain.001 XML file - on the device, in plain words; then hand the
result to whoever approves it, who checks their own copy against it and
says yes or no.

Built 2026-12-09 as drop #84. A **business** app by kind (Perch, the day
before, was an everyday drop), so the next regular drop is an everyday one.
No holiday that day and the ideas inbox was empty. It comes from Friction's
rising problem **"Payment file validation (NACHA/ISO 20022 pain.001) handed
off with unclear results"** (named by title only).

## Why it exists

Someone in finance or payment operations builds the ACH file - from a
payroll export, an accounting system, sometimes a spreadsheet and a text
editor - and someone else has to approve it. The approver cannot read a
fixed-width file, so "approval" is a glance at a total in an email. When the
file is wrong the bank's answer is a rejection code hours later, or worse,
money moving twice. And nothing records what was actually checked, or
whether the file that was approved is the file that was sent.

Preflight is the check, the plain-words result, and the hand-off.

It is **not a repeat** of Feedfix (a bank statement file that will not
import into accounting software), Parity (proving migrated data matches),
Tieout (a statement PDF to CSV), Stray (misapplied payments), Reset (loan
rate resets) or Covenant. None of them reads a payment instruction file or
carries an approval.

## What it does

- **Check** (the first screen): choose a file, drop it anywhere, or paste
  it. The verdict in a word - **Ready**, **Ready, with N things to look
  at**, **Not ready** - then payments, money out and money in, **what to
  fix** (every finding a sentence, with "Show line 7": the record itself,
  the field marked, in a box that scrolls sideways on its own), and **what
  is in the file** (each batch: company, class, description, date, count,
  total).
- **Hand it off**: your first name, a label for the file, an optional note.
  One link. The page then shows "Waiting for an answer" and follows it.
- **The approver's side** (the link): who sent it, the same verdict and
  findings, **Check your own copy** - their copy is checked on *their*
  device and compared by its SHA-256 fingerprint: "Same file, byte for
  byte" or "Not the same file. Yours: ... The one that was checked: ..." -
  then **Approve** or **Send back** under a first name. The sender sees
  "Approved by Sam - after checking the same file on their own device" (or
  "without checking a copy of the file").
- **Hand-offs**: the ones sent from this device and the ones opened here.
- **Rules**: all 77 checks in a line each, and what is *not* checked.
- **Examples** (first screen): a payroll file with five things wrong, a
  clean supplier file, a pain.001 with four things wrong; and "See what the
  approver gets" (`#example`), a hand-off held in memory that can be seen
  from both sides. `#try` runs the payroll example.

**Where it lives:** `challenge/apps/preflight`, served at
`challenge.strongtechnicalconsulting.com/preflight/`, data in `preflight_*`
collections of the lab's `challenge` database. See `challenge/CLAUDE.md`.
Every browser URL is relative to `BASE`; keep it that way.

## The file never leaves the device

This is the rule everything else hangs on. A payment file is account
numbers and names.

- It is read, checked and fingerprinted **in the browser**
  (`public/preflight-core.js`, `crypto.subtle`). The page has one `fetch`,
  and the test lists every path it calls: none carries the file.
- It is **never stored** - not on the server, not in `localStorage`, not in
  the service worker's cache. Close the page and it is gone. The storage
  module has no field for a file, a result or a fingerprint.
- A hand-off sends a **slip** (`slipOf`): the kind, counts, totals, each
  batch's company name / class / description / date / count / totals, the
  findings as `{code, line, p}`, and the fingerprint. **Never** a record, an
  account number, a routing number or the name of anyone paid (tested by
  searching the slip, and the whole store, for every one in the example).
- **A finding travels as a code and short parameters, never a sentence.**
  `say()` writes the sentence on whichever device shows it. So a slip
  cannot carry text somebody typed to mislead an approver; parameters are
  numbers or at most 48 characters from a small set (`PARAM`).
- The server rebuilds a posted slip field by field (`cleanSend` ->
  `slipOf`); anything else posted is dropped. The body limit is 96 KB -
  room for the biggest slip, not for a payment file.
- **The server cannot re-check a file it never sees**, so a slip is what
  the sender's browser said. That is why the approver's own copy matters,
  and why the page says "Preflight never saw it". The counts can never say
  fewer problems than the listed findings show.

**No model is called anywhere in Preflight**, and the page claims none.

## The rules: `public/preflight-core.js`

One UMD rules file, run three times (the page, the server, the tests). **No
clock and no dice**: "today" and the fingerprint are handed in (tested by
reading the source).

- `RULES`: 77 rules, each `{k: nacha|pain|both, sev: error|warn, t, say}`.
  `error` = a bank would refuse the file or money would go wrong; `warn` =
  look before sending. **Every rule is raised by a test** (the suite fails
  if one is not), and the lab card's "77 checks" is checked against the
  table.
- **NACHA** (`checkNacha`): 94-character records (a file with no line
  breaks is cut every 94); plain characters only; the header's fixed
  values; batches opened and closed; service class against the entries;
  routing check digits (weights 3, 7, 1); zero-filled number fields;
  prenotes carry no money; addenda announced, numbered and pointed at
  their payment; every batch's and the file's count, entry hash, debit and
  credit totals; block count and padding; effective dates that are not
  dates, have passed, fall on a weekend or on a Federal Reserve holiday;
  the same account paid the same amount twice in one batch.
- **pain.001** (`checkPain`, versions 03 and 09): a small XML reader
  (`parseXml`: no DOCTYPE, no entity expansion beyond the five and numeric
  ones, depth and node limits); the parts every bank needs; `NbOfTxs` and
  `CtrlSum` for the file and each block; IBAN mod-97 and country length;
  BIC shape; amounts, currency and decimals; repeated end-to-end IDs;
  doubles; characters outside the basic Latin set.
- **Money is never a float**: NACHA amounts are whole cents; XML amounts
  are read to 1/100000ths as integers; everything travels as a decimal
  string ("16441.50").
- Limits: 6 MB, 60,000 records, 200 findings listed (the counts cover all
  of them), 120 batches listed.

### What was written from general knowledge

The NACHA record layouts, transaction and addenda codes, the entry classes,
the routing and IBAN check-digit methods, the pain.001 element names and
the Federal Reserve holiday list were written from general knowledge of the
formats and were **not checked against** the Nacha Operating Rules, the ISO
schemas or the Fed's published calendar in this build. They are tested for
consistency (a file the writer makes is clean; each rule fires on its own
mutation; check digits by hand-worked examples and published example
IBANs), not against a bank. If a real file disagrees, believe the file's
bank spec and fix the rule. The page says the same thing in its own words:
structure and arithmetic only, a bank's own rules can add more, and a clean
result is not the bank's approval.

**Preflight never changes a file**, and there is deliberately no "fix the
totals" button: a control total is a control, and a tool that quietly made
the totals agree would defeat it.

## The data (no account)

- `slips/<id>` - `{title, from, note, slip, key, v, dec: [{by, v, note, at,
  same}], host: {keyHash, owner?}, createdAt, updatedAt}`. `v` moves with
  every answer (`?since=<v>` answers `{same: true}`).
- **The sender's browser is known by `preflight_k`**, an HttpOnly cookie
  (22 random characters, `Path` = the app's base, SameSite=Lax), minted only
  once the hand-off was accepted. Stored only as sha256("preflight browser
  v1:" + key + ":" + slip id).
- **The link's key (`key`, 128 random bits) is stored as it is** (the
  sender has to be able to show the link again) and travels in the
  **`X-Preflight-Link` header**; the page takes it out of the address bar
  (`#s=<id>.<key>` becomes `#h`) as soon as it is read.
- **An answer** (`decide`, inside a transaction on the slip): approve or
  send back, under a first name. Sending back needs a reason. A file with
  problems is approved only with a note saying why. An approver whose copy
  has a different fingerprint cannot approve (409). `same` is `true`,
  `false` or `null` (no copy checked) - worked out by the server from the
  fingerprint the approver's page sent. A slip keeps its last 12 answers.
- **Whoever sent it cannot answer it** (403 `self`) - from the cookie or
  the kept account, even holding the link. It is a courtesy, not a lock: a
  private window gets round it, and the page says a hand-off is "a record
  of who said yes, not a lock on the file".
- **The same 404, word for word**, for an unknown id, a malformed one, an
  expired or withdrawn one, no key and a wrong key.
- **Expiry on read**: 30 days after its last change, the read that finds a
  slip deletes it. No timer. The sender can withdraw one at once.
- `mine/<owner tag>` - a signed-in sender's hand-offs.

### Limits (per instance, in memory: they slow a script, not a determined one)

20 new hand-offs per address an hour; **30 distinct wrong ids or links per
address in 15 minutes**, then even the right one waits; 300 writes per
address and 40 answers per hand-off in 10 minutes; bodies 96 KB.

## Signed in (free): your other devices

`POST /api/s/:id/keep` (sender only) writes `host.owner` = an HMAC of the
account id AND the slip id ("preflight host v1") and adds it to
`mine/<tag>` (an HMAC of the account id, "preflight owner v1"; 40 kept).

## Offline

`public/sw.js` keeps the app's own files (network first, never `api/`). A
file is checked on the device, so **checking works with no signal**; a
hand-off needs one, and the page says so. A sender's hand-off page re-reads
every 10 seconds while visible.

## The look

The lab's house style (`public/app.css` opens with the rules): white page,
hairlines, system fonts (the system mono face only for a record from a file
and the paste box), one accent - a stamp red: `#c45044` is the lab card's
first colour and the brand dot; where it carries text or a white label it
is `#a83a2e` (`#ffb4a8` in the dark theme). On phones a floating pill
(Check, Hand-offs, Rules); from 900px the same in the header. One moment of
motion, inside `prefers-reduced-motion: no-preference`: the seal lands when
a file has been checked. **No style attribute anywhere.**

**The lab card's colours**: `#c45044` and a printer's ink, `#140400`: 20+
in CIE Lab from every card whose own test demands 20, and 14.9 (Drill) and
16.5 (Lanes) from their nearest neighbours. The emoji is the check mark.

## Local run and tests

```
npm run dev     # memory store, at http://localhost:8196/preflight/
npm test        # the rules first, then end to end over HTTP under a /preflight mount
```

`PREFLIGHT_MEMORY=1` **throws on Cloud Run**. There is no fake-AI switch
because there is no AI. `test/run.js` (40 tests): text; money; days and
holidays; check digits; clean files (200 made-up ones); the file as a
whole; a batch; the dates; a payment; addenda; the controls; a big broken
file; the XML reader; a clean pain.001; every pain.001 rule; every rule
exercised; no clock and no dice; the examples; what a slip holds; a hostile
slip; comparing a copy; sending; an answer; what each side is sent;
storage; contrast and the lab card; the page's promises; the copy and the
switches; and over HTTP: signed out, cross-site writes, sending, a whole
hand-off, the sender cannot answer, strangers and the same 404, expiry,
answers at once, the limiters, hostile input, the account on a second
device, and what the store holds.

`public/demo.js` holds the example files **and the NACHA writer the tests
use** (`nacha(spec)`): every company, person, routing number and account
number in it is invented; the IBANs are the published examples.

The shared files (`lib/identity.js`, `identity-store.js`, `byok.js`,
`stripe.js`, `webauthn.js`; `public/passkey-client.js`, `verify-banner.js`)
are synced copies - edit them in `eriks-projects/shared/`.

## Routes

Public: `GET /api/health`, `/healthz`, `/api/me`, `/sw.js`, the page. No
account: `POST /api/slips`. The sender (cookie or kept account) or the
link's holder (`X-Preflight-Link`): `GET /api/s/:id` (`?since=v`). The
link's holder: `POST /api/s/:id/decide`. The sender: `DELETE /api/s/:id`.
Signed in: `GET /api/mine`, `POST /api/s/:id/keep`, `DELETE
/api/mine/:id`. The shared account at `/api/auth`.

## Not built, on purpose

- Changing a file in any way, or "fixing" its totals.
- Uploading a file, or keeping one anywhere.
- Sending anything: no email, no text, no push. The sender shares the link.
- A lock: Preflight records who said yes; it cannot stop a file being sent.
- A bank's own file specification, same-day windows, cut-off times, limits.
- The addenda of international (IAT) entries, returns and notifications of
  change beyond their totals.
- Other formats (BAI2, MT101, pain.008, CSV templates).
- Per-person approval chains, or more than one link per hand-off.
- Any model call.

## Security

A script CSP on every page; no inline `<script>`, `on*=` or `style=`;
clicks by one `data-act` listener. Every non-GET `/api/*` outside the
shared account refuses another site's request (403) and a body that is not
JSON (415). Everything from a file or a slip is untrusted: cleaned in the
core, escaped on render; the XML reader expands nothing. `Referrer-Policy:
no-referrer`, `no-store` and `noindex` on the hand-off APIs. Only the app's
own errors reach the page in their words. Ids and keys are checked against
their shape before they are ever used as a key, and a new hand-off takes
nothing from the page but a name, a label, a note and the slip (a posted
`key`, `host`, `v` or `dec` is ignored - tested).

## Commit and PR conventions

Never put a Claude session link in anything pushed to GitHub. See the repo
root CLAUDE.md.
