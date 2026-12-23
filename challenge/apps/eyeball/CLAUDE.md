# For Claude: Eyeball

A one-minute daily game for anyone who reads charts. Five charts a day, the
same five for everyone, each asking for one number read by eye: how strong
the link is (r), where the average sits, what share is coral, where the
trend meets the right edge, and how many dots there were (four seconds to
look). Up to 100 a chart, 500 a day, a streak, a result to share as five
squares, practice by kind, a read on which way your eye leans, a crew board
for a team, and one notification a day at the hour you pick.

Built on Erik's ask on 2026-12-23, as a second try after Overhead: "try
again build something better the app could look a lot better tho take a
look at the App Store Apple for inspo on look and feel". `onAsk: true` in
`lab.js`; it never counts as a daily drop.

**No model is called, no outside data is read, and there is no key or cost.**
Every chart is made on the phone from the day's number.

## Where things are

- `public/eyeball-core.js` - **the rules**, one file run by the page and by
  the server (`lib/crews.js`, `lib/daily.js` require it): days, the five
  chart makers, scoring, grades and titles, the share text, streaks, the
  "your eye" profile, the name and code cleaners, and what a phone can be
  asked about alerts. No DOM, no clock of its own.
- `public/app.js` - the page: four tabs (Today, Practice, Crew, You), the
  game sheet, the small sheets, alerts, crews. Everything it draws is a
  string of HTML with no `style=` and no handlers; one delegated listener
  per event type. `public/app.css` - the look. `public/sw.js` - push, the
  tap on a notification, and an offline copy of the app's own files.
- `server.js` - push subscriptions and the tick, crews, the shared account
  at `/api/auth` (nothing in Eyeball needs it; it is there so the lab's
  sign-in and its confirm-your-email banner behave as everywhere).
  `lib/push.js`, `lib/daily.js`, `lib/crews.js`, `lib/store.js` (Firestore
  database `challenge`, or memory with `EYEBALL_MEMORY=1`).
- `tools/build-icons.js` - writes `public/icon.svg` and the PNGs from one
  drawing. Run it after changing the icon; commit what it writes.
- `test/` - `core.test.js` (the rules), `server.test.js` (push, the tick,
  crews, limits), `page.test.js` (the page's promises, as text). `npm test`.

## The rule that must not break: every phone makes the same charts

A day's five charts come from `daily(n)`: seed strings
`eyeball/<VERSION>/<day>/<index>/<type>` into a small PRNG (xmur3 +
mulberry32). The server scores a crew's answers against the same charts, so
phone and server must agree to the last digit.

- **Only `+ - * /` and `Math.sqrt` go into a chart or a score.** IEEE 754
  fixes those exactly; `Math.sin`, `log`, `exp`, `pow` and `**` are allowed
  to differ between engines and are banned from the core (a test reads the
  source for them). Bell-shaped values are six uniforms summed.
  `app.js` may use anything to *draw*.
- **Changing a chart maker, `VERSION` or `LAUNCH` changes every day already
  played**: recorded answers stop matching their charts and crew boards
  re-score differently. `test/core.test.js` pins day 1 and a hash of the
  first thirty days so this cannot happen by accident. If a maker really
  must change, add a new variant chosen only for days after a cut-over day.
- Day 1 is `LAUNCH` (2026-12-23). A day is the calendar day **where the
  player is** (`localYmd`), so the server accepts a crew score for the UTC
  day, the one before and the one after.

## Scoring (also on the About sheet - change both)

100 inside a small band, then straight down to 0: link within 0.03, then
100 lost per 0.5 of r; average within 1, then over 20; share within 1, then
over 24; trend within 1.5, then over 25; count within max(1, 3%), then by
how many times over or under, measured from the band's edge, zero at 80%
out. Grades: Bullseye 97+, Sharp 85+, Near 65+, Wide 35+, Miss; a result's
squares follow them (green for Sharp or better, yellow, orange, white). Day titles:
Eagle eye 470+, Sharp eye 420+, Good eye 350+, Fair eye 250+, Squinting.

## What is kept, and where

- **On the phone** (`localStorage`, key `eyeball:1`): every game (answers,
  truths, scores), up to 200 practice rounds, the game in progress, the
  player's made-up id and secret, the crew they are in, and three settings.
  An answer is saved the moment it is locked in (`db.live`), so closing the
  game cannot buy a second look at a chart. "Erase my scores" clears it.
- **On the server**: `subs/<hash>` (a phone with alerts on: the browser's
  push address and keys, time zone, the hour, the evening nudge, the last
  day it said it played and its streak then, what was sent), `crews/<code>`,
  `days/<code>_<day>`, `config/vapid`. Never an email, an account id or an
  IP. Names are what people type for a board, held by `cleanName` to
  letters, marks, digits, spaces, an apostrophe or a hyphen, with a letter
  in them and at most four digits - so never a link, an address or a phone
  number. A player's name is at most 16, a crew's 24.
- **A crew's board is scored by the server from the five answers.** A phone
  never sends a score. The rules are public, so a perfect score can still
  be faked by reading them: a crew is a game among friends, not a contest.
  The first score posted for a day stands. Only a game played on its own
  day is posted or counted toward a streak (`onDay`).

## Alerts

Web push (`web-push`, VAPID keys made once and kept in `config/vapid`, or
`EYEBALL_VAPID_PUBLIC` / `EYEBALL_VAPID_PRIVATE`). The lab keeps no timers,
so alerts go out from `POST /eyeball/api/tick`, which
`.github/workflows/eyeball-tick.yml` calls every fifteen minutes; it holds
no secret, runs at most once a minute and sends each alert once (keys
`daily-<n>`, `nudge-<n>` kept four days on the phone's record).

- **daily**: "Eyeball #n is up", in the hour the phone chose (8 AM unless
  changed), due for two hours, only if day n is not played yet.
- **nudge**: 8 or 9 PM, only with a streak of two or more still alive and
  today unplayed, and only if the switch is on.
- An iPhone allows web push only from the Home Screen, so the page shows
  the install steps first there (`alertState` in the core).
- A push endpoint is a URL the server posts to, so only the browsers' own
  push services are accepted (`PUSH_HOSTS`). A notification's tap opens
  this app and nothing else; nothing in a message says where to go.

Limits (`LIMITS` in `server.js`, in memory, per instance): reads 120 and
writes 40 per address in ten minutes, three test alerts an hour per phone,
ten new phones a day per address, 500 phones in all, five new crews a day
per address, 30 members a crew, 2000 crews.

## The look

Modelled on Apple's App Store, on Erik's word: a quiet gray page (`#f2f2f7`,
black in dark), white cards with deep corners and a soft shadow, a small
gray caps overline over a heavy 34 px title, full-colour story cards whose
words sit on a dark scrim above a frosted bar with a rounded-square icon
and a pill button, rows with rounded icons, sideways shelves and a frosted
tab bar. System fonts only; nothing is fetched from another origin.

- Tokens at the top of `app.css`, light then dark. Every text colour clears
  4.5:1 on its surface in both (`page.test.js` measures them); white words
  on a coloured card always sit on the scrim or the bar, where the lightest
  card colour still carries them.
- The cards' art is drawn in `app.js` (`art()`), from a seed, in the top
  three fifths of the card, so it never runs under the words. The five
  kinds' colour pairs are in `KIND` and again in `.k-*` in the CSS; a test
  holds them equal.
- Every animation and transition is inside
  `@media (prefers-reduced-motion: no-preference)`. The count's timer bar
  runs for `GLANCE_S` seconds (a test ties the CSS to the constant), and
  "Keep count dots on screen" in settings removes the timed look for
  anyone it does not suit.
- Targets are 44 px or more (the 34 px pill and close button by a larger
  `::after`).

## Run it

    npm run dev      # http://localhost:8202/eyeball/ , memory store
    npm test         # 62 tests

`node_modules` here is the app's own on Cloud Run (the image installs each
app's `package.json`); the four dependencies are Overhead's minus its two
sky libraries, at the same versions.

## Checked, and not

Checked in a headless phone-size browser, light and dark, at 320, 390 and
1280 wide (and the first screen at 768): first open, a whole day (all five kinds, asking and
revealing), the result, a week of history, practice, You, alerts on (with
a stand-in push service), a crew with six players (today and the week), the
About and install sheets - no console error, failed request or sideways
scroll on any.

**Not checked**, because the sandbox it was built in cannot do them:

- **a real phone**: the feel of the slider under a thumb, the four-second
  look, the frosted bars on iOS Safari, the install to the Home Screen;
- **a real push**: Apple's and Google's push services have never been
  reached - the tests send to a stand-in. Turn alerts on, tap "Send a
  test", and read the service's logs for `[eyeball]` if nothing arrives;
- **Firestore**: the store ran in memory only. Its queries are single
  documents and whole small collections; no index is needed.

## Not built, on purpose

Accounts for the game (a streak lives on one phone; the shared account is
mounted but unused), a global leaderboard (the answers can be read from the
rules), sounds, haptics, an archive beyond the last six days, and any
chart that needs outside data.
