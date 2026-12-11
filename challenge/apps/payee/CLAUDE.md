# For Claude: Payee

1099s, sorted before January. A small business lists everyone it paid who
is not on the payroll; Payee says who gets a 1099 and who does not (with
the reason), chases the W-9s that are missing with a link for each payee,
and counts down to the day the forms are due.

Built 2026-12-11 as drop #86. A **business** app by kind (Dozen, the newest
drop before it, was an everyday one), so the next regular drop is an
everyday one. No holiday that day, the ideas inbox was empty and nothing
was spiking in Friction. Friction's rising problems that day (credit-policy
limits on AI assistants, LibreOffice breaking finance workbooks, bank CSVs
for bookkeeping agents, loan systems that double-disburse) were left for
another day: each is close to an app the lab already has (Sieve and Canon,
Parity, Feedfix and Tieout, Stray and Preflight). Mid-December is when this
problem bites: the forms are due at the end of January and the W-9s nobody
collected have to be chased over the holidays.

## Why it exists

A business that pays a contractor, a landlord or a lawyer has to send them
(and the IRS) a 1099 after the year ends. Three things go wrong every
January: nobody is sure who needs one (the plumber who is an S corporation
does not; the lawyer who is one does; whatever went on the card does not);
the W-9 with the payee's tax details was never collected, and the payee has
stopped answering; and the amount on the form turns out not to match what
the payee has, which is found out after it is filed. For payments made in
2026 the line also moved, from $600 to $2,000, so last year's habits are
wrong.

It is **not a repeat** of Chaser (chasing customers for unpaid invoices), Handback (getting a leaver's laptop and keys back, a link each), Duly (a household's bills), Boxed (reading K-1s), Preflight and Stray (payment files; unapplied payments), Shred (a retention schedule with an owner's link) or Tally and Tipout (the till; the tip pool). None of them knows what a 1099 is.

## What it does

- **A book in a minute, no sign-in** (`#new`): your first name, the
  business's name, the tax year (2025 or 2026).
- **Paste who you paid** (a sheet): one line a payment or one line a
  payee; `parseLines` finds the name and the amount in any order, skips
  dates and cheque numbers, adds the lines up per payee, and counts a line
  whose method column says "Visa", "card" or "PayPal" as paid by card. It
  shows what it read before anything is added. Or add one at a time.
- **Today**: the days left to the first due date, how many forms, how much
  to report, how many W-9s are still to come; "Check these amounts" (a
  payee said the figure is wrong); "W-9s still to come" with one button a
  row (Copy the ask / Ask again / Got it); "Close to the line" (under the
  threshold, and by how much).
- **Payees**: everyone, with a chip - 1099-NEC, Likely 1099-NEC, Under
  $2,000, No form, Ask your accountant. Tap for the reason in a sentence.
- **Forms**: by form, with its dates, each row a box, an amount and a tick
  for "filed"; who gets no form and why; the spreadsheet (CSV, made on the
  phone), a summary to copy, print.
- **More**: the accountant's read-only link, the details, "How Payee
  decides" (the six rules in plain words), delete.
- **A payee's own link** (`#w=`): one page. What the books say they were
  paid directly, the form to expect and by when; then "matches my records /
  doesn't", what kind of business they are (line 3 of the W-9), "I have
  sent my W-9" and how, a note. The blank form is one link to
  `irs.gov/FormW9` - the page's only address that is not its own.
- **See one** (`#try`): Maple Street Bakery on Friday, December 11, 2026 -
  nine payees who between them show every answer; as Ada (who keeps the
  books), as Sam (a payee) or as the accountant. Same code, memory only.

**Where it lives:** `challenge/apps/payee`, served at
`challenge.strongtechnicalconsulting.com/payee/`, data in `payee_*`
collections of the lab's `challenge` database. See `challenge/CLAUDE.md`.
Every browser URL is relative to `BASE`; keep it that way.

## No model

**No model is called anywhere in Payee**, and the page claims none (tested:
the server has no client, `package.json` has no SDK). Who gets a form is a
table of rules. The shared account is mounted only so the starter can open
a book on a second phone.

## Never a tax number

The W-9 itself never touches Payee: it goes from the payee to the business
by whatever way they already use. Payee holds a yes/no on it. This is the
rule the whole design hangs on, and it is **in code, not copy**:

- there is no field for a tax number, an address, an email or a bank
  detail anywhere (the test lists every field name the page has);
- every text field passes `refuse`, and `tinLike` catches anything shaped
  like an SSN (3-2-4), an EIN (2-7) or any bare nine-digit number, with
  "That looks like a tax number. Payee never holds one...";
- a pasted list with one on ANY line is refused whole, naming the line
  (`code: 'tin'`) - not skipped, not masked: a list with a TIN column in it
  should never be half-kept;
- the tests build every such number from pieces, and fail if any file in
  the app carries one.

Do not add W-9 upload, TIN matching or e-filing. Each would make this a
store of tax numbers, which needs a different kind of care than a daily
drop can give (and a bucket, and a secret).

## The rules: `public/payee-core.js`

One UMD rules file, run three times (the page, the server, the tests). **No
clock and no dice**: `now`, today, every id and every key are handed in
(tested by reading the source).

- **The threshold is the year's** (`YEARS`): $600 for payments made in
  2025, **$2,000 for 2026** (Public Law 119-21, section 70433, which
  amended the $600 in sections 6041 and 6041A for payments made after
  2025). From 2027 the figure is indexed for inflation, so **no later year
  is offered until its number is published - add the row then**, and check
  `defaultYear`. "At or over" is a form; a cent under is not.
- **`verdict({kind, ent, direct, card}, year)`** answers `is`: `form`,
  `pending` (over the line, business type not known: counted as due until
  the W-9 says otherwise), `under` (and `short`, the cents to go), `ask`
  (not a U.S. person: a W-8 and other forms - say so and stop), `none` -
  always with `why`, a sentence. In order:
  wages -> none (W-2); goods -> none; nothing paid directly but some by
  card -> none (the processor reports it on a 1099-K); tax-exempt or
  government -> none; not U.S. -> ask; a C or S corporation -> none
  **unless** the payment is to a lawyer (1099-NEC box 1) or is medical
  (1099-MISC box 6); under the threshold -> under; else the form:
  services and legal fees 1099-NEC box 1, rent 1099-MISC box 1, prizes and
  awards 1099-MISC box 3, medical 1099-MISC box 6.
- **Only what was paid directly counts** (cash, cheque, ACH, Zelle, wire).
  Card and payment-app money is kept apart (`card`) and never in the sum.
- **`deadlines(year)`**: 1099-NEC to the payee and the IRS by January 31;
  1099-MISC to the payee by January 31, to the IRS by the end of February
  on paper or March 31 e-filed; a Saturday or Sunday rolls to Monday. For
  2026 that is **Monday, February 1, 2027** (January 31 is a Sunday), and
  Monday, March 1. The test checks the weekdays against the calendar.
- **Whose word on the business type** (`effEnt`): the starter's if they
  gave one, else the payee's own answer - marked "(their word)" wherever
  it is shown, in the CSV too.
- **One door** (`act`). The starter only (`HOST_ONLY`, a 403 otherwise):
  `add`, `import`, `edit`, `w9`, `ask`, `remove`, `details`, `relink`,
  `rekey`. The starter or the accountant: `filed`. A payee, from their own
  link, for their own row: `answer`. A change is a patch of keys; the same
  thing twice writes nothing and the version does not move.
- **`import` replaces, never adds**: a payee already on the list (by
  `payeeKey`: case, punctuation and accents make no difference) has their
  two amounts set to the pasted totals; anyone new is added. Pasting the
  whole year again in January doubles nothing. What is known about a payee
  (business type, W-9, answers) is kept. The paste sheet says, before
  anything is added, who is already on the list and what their amount
  was - so a paste of one month is not mistaken for the year.
- **`ask`** counts a nudge and its day, once a day. `answer` with `sent`
  moves the W-9 from asked to "they say sent"; only the starter's `w9: have`
  makes it "on file", and a payee's later answer never takes that away.
- **What each side is shown** (`view(doc, role, pid)`): the starter gets
  everything and every link key; the reader the same book and **no key of
  any kind**; a payee **one row** - name, what was paid directly, the W-9's
  state, their own answers, the form to expect - never another payee, a
  total, a note, or what went by card. Nobody is sent `host.keyHash` or
  `host.owner`.
- **Nothing derived is stored**: the answer, the step, the dates, the
  totals - all from `state(view, today)` on every read. So a rule fixed
  here is right for every book the next time it is opened.
- **The CSV** quotes every cell and puts a `'` before one that starts with
  `=`, `+`, `-` or the at sign, so a name can never run as a formula.

It is **not tax advice** and the page says so on every tab: general federal
rules for two forms. Not modelled, and said to be: state filing rules,
royalties ($10), rent paid to a property manager, fishing boat proceeds,
direct sales, crop insurance, payments by a household that is not a
business, foreign payees beyond "ask".

## The data (no account)

- `books/<id>` - ONE versioned document: `{title, year, v, share, host:
  {name, keyHash, owner?}, payees: {<pid>: {name, kind, ent, direct, card,
  note, w9, asks?, askedOn?, filed?, said?: {ent, sent, how, match, note,
  at}, k, at}}, createdAt, updatedAt}`. Amounts are whole cents. A payee id
  is `p` and sixteen hex digits: safe as a key inside a document.
- **Every change is decided on the current document inside a transaction**
  (`change()` in `server.js`, through the store's `transactKeys`): twenty
  adds of the same payee leave one (tested).
- **The starter's browser is known by `payee_k`**, an HttpOnly cookie (22
  random characters, `Path` = the app's base, SameSite=Lax), minted only
  once the book was accepted. Stored only as sha256("payee browser v1:" +
  key + ":" + book id).
- **Link keys are stored as they are** (`share`, and `payees.<pid>.k`, 128
  random bits each): the starter has to be able to show a link again. The
  page sends them in **headers** - `X-Payee-Read` for the read-only link,
  `X-Payee-Link` for a payee's - never in a URL, and takes them out of the
  address bar as soon as they are read. `relink` and `rekey` replace one,
  and the old one stops at once. A key opens only its own door (tested:
  each key at each route).
- **The same 404, word for word**, for an unknown id, a malformed one, one
  that expired, one that is not yours, a wrong key, and a payee who was
  taken off the list.
- **Expiry on read: 200 days** after the last change (December to the
  March e-file date, with room). No timer.
- `mine/<owner tag>` - a signed-in starter's books.
- **`clock`** (exported from `server.js`) is the server's one source of
  "now", so the tests stand on one afternoon.

### Privacy, said plainly

Names as the business knows them, what was paid, what kind of business,
where the W-9 stands, and what a payee chose to answer. No tax number, no
address, no email, no phone, no bank detail. A payee's link shows them
their own row only.

### Limits (per instance, in memory: they slow a script, not a determined one)

10 new books per address an hour; 30 distinct wrong ids or keys per
address in 15 minutes; 900 writes per address and 400 per book in 10
minutes; bodies 64 KB; 60 payees a book; a paste 20,000 characters and 400
lines.

## Signed in (free): your other phone

`POST /api/h/:id/keep` (starter only) writes `host.owner` = an HMAC of the
account id AND the book id ("payee host v1") and adds the book to
`mine/<tag>` (an HMAC of the account id, "payee owner v1"; 30 kept).

## A link opened in a tab that is already open

The same care as the app before it: setting the address to a `#w=` or
`#r=` link in a tab that already has the page open fires `popstate` and
then `hashchange`. `state.opening` makes `route()` wait until the link has
loaded, and the loaded link is put back before anything is shown (tested by
reading the source; the build's browser run opened a payee's link that way).

## Offline

`public/sw.js` (network first, this app's own files only, never `api/`)
plus the last copy in `payee-last-v1`: once loaded, the book opens with no
signal. **A change needs the network and is not queued** - the ribbon says
so. An open book re-reads every 8 seconds while visible, which is how the
starter sees a payee's answer arrive; a payee part-way through their
answers is not redrawn under their thumb.

## The look

The lab's house style (`public/app.css` opens with the rules): white page,
hairlines, system fonts, one accent - a form-ink blue, `#00008c`, dark
enough to carry text as it is (`#b9bcff` in the dark theme). On phones a
floating pill (Today, Payees, Forms, More); from 900px the same in the
header; a payee's own page has no navigation. One moment of motion, inside
`prefers-reduced-motion: no-preference`: the tick lands when the last form
is ticked off. **No style attribute anywhere**: the meter is an SVG whose
width is an attribute.

**The lab card's colours** are that blue and a mulberry, `#00008c` and
`#6c304c`: 20+ in CIE Lab from every card whose own test demands 20, and
16.0 (Sniff) and 14.9 (Tipout) from their nearest neighbours; white text
holds 15.23:1 and 9.70:1. A search of the whole cube on a 4-step grid
found 85 free colours. The emoji is the card index.

## Local run and tests

```
npm run dev     # memory store, at http://localhost:8199/payee/
npm test        # the rules first, then end to end over HTTP under a /payee mount
```

`PAYEE_MEMORY=1` **throws on Cloud Run**. There is no fake-AI switch
because there is no AI. `test/run.js` (37 tests): text and tax numbers;
money; ids and links; the dates; the threshold; who gets a form; the
pasted list; a tax number in a paste; what a book may hold; adding;
importing; editing and removing; the W-9; a payee's answers; starter-only
changes; what each side is shown; where things stand; the words and the
CSV; expiry and patches; no clock and no dice; the example; storage;
contrast and the lab card; the page's promises; the copy and the switches;
and over HTTP: signed out, cross-site writes, starting, a whole book, what
each link may not do, many taps at once, strangers, the same 404 and
expiry, the limiters, hostile input, the account on a second phone, and
what the store holds.

The shared files (`lib/identity.js`, `identity-store.js`, `byok.js`,
`stripe.js`, `webauthn.js`; `public/passkey-client.js`, `verify-banner.js`)
are synced copies - edit them in `eriks-projects/shared/`.

## Routes

Public: `GET /api/health`, `/healthz`, `/api/me`, `/sw.js`, the page. No
account: `POST /api/books`; the starter: `GET /api/h/:id` (`?since=t`),
`POST /api/h/:id/act`, `DELETE /api/h/:id`; the read-only link (the
`X-Payee-Read` header): `GET /api/r/:id`, `POST /api/r/:id/act`; a payee's
link (the `X-Payee-Link` header): `GET /api/w/:id/:pid`, `POST
/api/w/:id/:pid/act`. Signed in: `GET /api/mine`, `POST /api/h/:id/keep`,
`DELETE /api/mine/:id`. The shared account at `/api/auth`.

## Not built, on purpose

- Holding, reading or checking a W-9 or a tax number (above).
- Filing anything, or making the 1099 itself: Payee gives the form, the
  box and the amount to whoever files.
- Sending anything to anyone: the starter sends every link themselves.
- State rules, and the federal odd cases listed under the rules.
- A year after 2026, until its threshold is published.
- Reading a bank or accounting file directly (Feedfix and Tieout read
  those; here a paste is enough and keeps account numbers out).
- Queued offline changes.
- Any model call. "Guess what this payment was for" would be the natural
  one, behind the lab's usual gates - and it would have to stay a
  suggestion the starter confirms.

## Security

A script CSP on every page; no inline `<script>`, `on*=` or `style=`;
clicks by one `data-act` listener. Every non-GET `/api/*` outside the
shared account refuses another site's request (403) and a body that is not
JSON (415). Every name and note is untrusted: cleaned in the core, escaped
on render. `Referrer-Policy: no-referrer` and `noindex` on the book APIs.
Only the app's own errors reach the page in their words. Ids are checked
against their shape before they are ever used as a key, and a new book
takes nothing from the page but a name, a title and a year (a posted
`host`, `share`, `v` or `payees` is ignored - tested).

## Commit and PR conventions

Never put a Claude session link in anything pushed to GitHub. See the repo
root CLAUDE.md.
