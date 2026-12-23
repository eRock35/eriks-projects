# For Claude: Overhead

The sky over you, live. Where the space station is right now, every time it
(and China's Tiangong) will cross your sky in the next ten days while you
could actually see it, tonight's Moon and planets, a map of the sky that
turns with the phone's compass, rocket launches visible from where you
stand, the next meteor shower - and a push alert before each of them.

Built 2026-12-23 on Erik's ask (**`onAsk: true`** in `lab.js`): a
phone-first app to keep on the Home Screen, with push notifications, the
idea left to the builder. He asked late on December 22 his time, which is
the 23rd by the lab's UTC dates. An **everyday** app by kind. It is outside
the business/everyday alternation, never counts as its date's daily drop,
and the next regular drop is still the opposite kind of the newest *daily*
drop. Drop #100 as built on its branch; see "Before it ships".

## Why it exists

The International Space Station passes over most towns a few evenings a
month, brighter than any star, in silence, for about five minutes - and
almost nobody looks up, because nobody knows when. The apps that do know
are either NASA's email list or dense tools for people who already read
azimuths. Overhead says it the way you would to someone on the porch:
"Tonight 6:23 PM. Rises in the northwest, climbs to 47° and sets in the
east-southeast. Very bright. Clear sky." And then it taps you on the
shoulder a quarter of an hour before.

It is **not a repeat** of anything in the lab or the portfolio: nothing
else here knows about the sky, uses a place, or sends a push.

## What it does

- **Tonight** (the first tab): the next pass worth stepping outside for,
  with a countdown, its path drawn across a small sky, "Alert me" and
  "Details"; the next few after it; where the station is right now on a
  dot map of the world (height, speed, how far from you); the night ahead
  (sunset, dark, first light, the cloud forecast hour by hour in one strip
  and one line); the Moon and each planet with when it is best; the next
  launch you could see and the next meteor shower.
- **Sky**: the dome above you as a round map - straight up in the middle,
  the horizon the rim, **north at the top and east on the right** - with
  519 stars, constellation lines, the Moon in its phase, the planets, and
  every bright satellite that is up, moving. "Follow my compass" turns it
  with the phone. "Up now" lists what is above the horizon.
- **Passes**: every visible pass for ten days, by day. "Worth a look"
  (the default) leaves out Hubble and faint passes that stay low; "All"
  shows everything. A pass opens to its path, times, brightness, the cloud
  forecast for its hour, **Add to calendar** and Share.
- **Launches**: the next launches anywhere, each dated only as exactly as
  its publisher knows it, with "You could see it" on one that is close
  enough, set to a time and after dark where you are.
- **Place**: a city from a list of 1,722 (no lookup service), or the
  phone's own position - rounded to about a kilometre before it is kept.
- **Alerts** (the bell): on or off, six switches and how far ahead.
- **Add to Home Screen**: steps for an iPhone, an Android phone or an
  in-app browser, and the browser's own install prompt where there is one.

**Where it lives:** `challenge/apps/overhead`, served at
`challenge.strongtechnicalconsulting.com/overhead/`, data in `overhead_*`
collections of the lab's `challenge` database. See `challenge/CLAUDE.md`.
Every browser URL is relative to `BASE`; keep it that way.

## No model

**No model is called anywhere in Overhead**, and the page claims none
(tested: no client in the server or `lib/`, no SDK in `package.json`). The
shared account is mounted at `/api/auth` so the lab's sign-in and its
confirm-your-email banner behave as everywhere; nothing in Overhead needs
it, reads it or spends from it. No key, no secret, no cost per use.

## What it must never claim

- **That you will see it.** A pass is a prediction from an orbit published
  hours ago; "Very bright" is an estimate (a standard magnitude, the range
  and how the Sun lights it); the cloud is a forecast. The page says
  "should", "estimate" and "forecast", and a faint pass is called faint.
- **A launch time its publisher has not set.** A launch known to the day
  shows a day; to the month, a month; to a quarter or a year, the year
  (`launchWhen`). "You could see it" is never said of one with no time.
- **An alert to the minute.** See "Alert timing" - the copy says "about".
- **That nothing is kept** once alerts are on. See "The data".

## The sums: `lib/sky.js`

- **Orbits.** CelesTrak publishes OMM records as CSV. `ommToTle` writes the
  classic two lines from one (checksums and all), and `satellite.js`
  (SGP4) does the rest. Tested against the 2008 ISS element set printed in
  every description of the format, character for character. A record whose
  six orbital numbers are not all numbers is refused (`bad elements`), not
  printed as "NaN".
- **A visible pass** (`passes`, `finish`) needs three things at once: the
  satellite **10° or more** above the horizon (`MIN_EL`), the Sun **6° or
  more below** the observer's horizon (`DARK_SUN`), and the satellite
  **in sunlight** (`sunlit`: Earth's shadow as a cylinder). It steps 20 s
  through ten days, then walks each rise-to-set every 2 s. The pass listed
  is the visible stretch only: it can start or end in mid-sky, and
  `fades` says it left into shadow. Under 45 seconds is not a pass. The
  test re-checks all three conditions at the start, peak and end of every
  pass in the sample ten days.
- **Brightness** (`magnitude`): standard magnitude at 1,000 km (`FOLLOW`
  in `lib/feeds.js`: ISS -1.8, Tiangong -0.8, Hubble 2.2), range, and a
  diffuse-sphere phase function. `quality`: brilliant (-2.5 or brighter and
  40°+), good (-1.2 or brighter, or 35°+), else faint.
- **Sun, Moon, planets**: the `astronomy-engine` library. `night` gives
  sunset, dark (-6°), first light and sunrise for the night that is
  under way or coming.
- **Launch visibility** (`launchView`): within 1,200 km of the pad and the
  Sun 4° or more below your horizon at liftoff. Deliberately simple - no
  trajectory, no azimuth of flight. It says "could", and which way to look
  is the bearing to the pad.
- **Meteor showers**: eight major annual ones with their usual peak date,
  worded "or a night either side", and the Moon's light that night.

## The rules and the words: `public/overhead-core.js`

One file, used by the page, by the server (the calendar entry) and by the
tests: how a time, a pass, a launch and a night of cloud are put into
words; `worthALook` and `nextUp` (which pass leads the page - the same rule
as the alert's "only the bright ones"); the calendar entry (`passIcs`, RFC
5545, folded on whole characters); where a star is (`gmstDeg`, `precess`,
`altAz` - checked against astronomy-engine to a quarter of a degree);
`project` (the chart); `trackAt` / `groundAt` (moving a dot between the
points the server sent); `lookFromGround` (where the station is in your sky
between two reads, round-Earth, within half a degree of the server);
`moonPath`; `headingFrom` (iPhone `webkitCompassHeading`, Android absolute
`alpha`); `device` and `alertState`; `cleanPrefs` (the server's own rule).

**The chart is a map, not a planisphere: east on the right.** Held flat,
what is drawn to the right is to your right, which is what "where do I
look" needs. The price is that constellations are mirrored from how a
star atlas prints them. If that ever changes, `project` is the one place.

## The feeds: `lib/feeds.js`

Three public feeds (and a second source for one of them, below), fetched
by the server only, each asked the way its publisher asks to be asked:

| Feed | What | How often |
| --- | --- | --- |
| CelesTrak (`gp.php`, CSV) | groups STATIONS and VISUAL | every 2 hours, compressed; **any answer but 200 means stop for an hour** (their rule) and the last good copy carries on |
| Launch Library 2 (The Space Devs, 2.3.0) | 15 upcoming launches | hourly; every ten minutes while one that is Go or TBC is within two hours (six an hour, inside their fifteen) |
| Open-Meteo | hourly cloud cover, three days | hourly per ~10 km square, **in memory only** |

Every request carries a `User-Agent` naming the app and its page (no
address). A launch is cut down to what the page shows (`slimLaunch`); its
"watch" link is kept only from a short list of sites. A pad or a cloud
hour with no figure stays unknown - `Number(null)` is 0, which is a real
place and a clear sky (both were bugs the tests found).

`OVERHEAD_SAMPLE_FEEDS=1` answers all three from `data/sample.js` and the
page shows "Sample data". It **throws on Cloud Run**. The build sandbox
could not reach any of the hosts, so every screenshot and test here ran on
sample data.

### What the first deploy found (2026-12-23)

Launch Library 2 and Open-Meteo answered Cloud Run and read correctly.
**CelesTrak did not answer at all**: both requests hung until they were
given up on. CelesTrak firewalls addresses it has had too many bad requests
from, and Cloud Run calls out from addresses shared with every other Google
customer. With no orbits there were no passes, and the page said "None in
the next 10 days" - a claim nobody had checked. Two fixes, the same day:

- **A second source for the stations.** While CelesTrak has given no copy
  under a day old, `feeds.satellites()` asks for the two printed lines of
  the three followed satellites: the TLE API (`tle.ivanstanojevic.me`, all
  three) and Where the ISS at? (`api.wheretheiss.at`, the ISS only), each
  satellite from the first that has good lines for it, kept six hours
  (`cache/tle-backup`). Both republish CelesTrak's sets. `sky.satFromTle`
  checks what comes back before SGP4 sees it: both lines whole, the right
  catalog number, good checksums, an epoch no more than fourteen days old.
  The bright satellites of the sky map (group VISUAL) have no second source;
  with CelesTrak silent the map shows the stations, the Moon and planets.
  `feeds.elementsFrom` in the answer is `celestrak` or `backup`, and the
  page's credit says which.
- **No orbits is said as no orbits.** When nothing could be read
  (`feeds.elementsAt` is null) the first card and the Passes screen say
  "Can't reach the orbit data right now", never that no pass is coming.

**Neither second source has been read from Cloud Run by this code yet**:
the same check applies after the next deploy - open the page, pick a
place, and see passes listed and "Orbits from CelesTrak, by way of a second
service that republishes them". If both are silent too, the page says so.
A feed asked for twice inside one answer is now asked once (`flying`).

## Alerts

A phone that turns alerts on hands over its browser's push subscription,
its rounded place, its time zone and its choices
(`POST /api/push/subscribe`). `lib/push.js` signs each alert with a VAPID
key pair made once and kept in the store (`config/vapid`), and only ever
posts to the browsers' own push services (`PUSH_HOSTS`: Apple, Google,
Mozilla, Microsoft) - an endpoint is an address this server will POST to,
so it is never one a caller chose.

**What is sent** (`lib/alerts.js` `dueFor`):

- a **pass** of the ISS or Tiangong (never Hubble), `lead` minutes ahead
  (5, 10, 15 or 30); with the default choices only a bright one (not a
  faint pass under 30°), only when the forecast hour has 60% cloud or less
  (no forecast counts as clear), and not between midnight and 7 AM;
- a **launch** that is Go or TBC, within 35 minutes, and visible from the
  phone's place by `launchView`;
- a **meteor shower** between 7 and 11 PM local on its peak night.

Each has a key (`pass:25544:2026-12-23T23:23`); keys sent are kept on the
phone's record for four days, so nothing goes out twice.

### Alert timing

The lab is billed per request and keeps no timers. Alerts go out from
`POST /api/tick`, which **`.github/workflows/overhead-tick.yml`** calls
every ten minutes. So a pass is due from `lead` **+ ten minutes** before it
rises (`SLACK`) until two minutes before: whenever the pass is, a check
that runs on time lands at least `lead` minutes ahead (tested for all ten
offsets), and the alert's title carries the clock time ("ISS overhead at
6:23 PM"). The copy says "about 15 minutes" and that one "can come up to
ten minutes sooner than you asked - or later, if a check runs late".

GitHub starts scheduled workflows late when it is busy (minutes, sometimes
more) and now and then skips one. A late check still sends, down to two
minutes before the pass; a check later than that sends nothing for it. The
workflow needs no secret (`permissions: {}`), treats a 404 as "not
deployed" rather than a failure, and only runs once it is on `main`.

`tick` runs at most once a minute whoever calls it, answers with counts
only, and gives itself 40 seconds: working out ten days of passes for a
new place is about half a second of sums, redone each hour. Past the
budget it stops and the next tick starts where it left off (`cursor`).
That is what **100 phones** (`LIMITS.maxPhones`) can carry; the 101st is
told alerts are full, and everything else still works.

### On an iPhone

Web push works only for a page opened **from the Home Screen** (iOS 16.4
and later). `alertState` answers `install` for an iPhone in a browser tab
and the sheet shows the steps instead of a switch that cannot work.
`Notification.requestPermission()` is called as the first thing the tap
does - an iPhone only shows the question to a tap. The service worker
shows a notification for **every** push (an iPhone withdraws permission
from a worker that does not).

## The data

What the store holds (`lib/store.js`), and nothing else:

- `subs/<sha256 of the push endpoint>`: `endpoint`, `keys`, `lat`, `lon`
  (two decimals), `tz`, `prefs`, `sent`, `createdAt`, `updatedAt`. Written
  when a phone turns alerts on; **deleted** when it turns them off, or
  when the push service answers 404 or 410.
- `cache/tle-stations`, `cache/tle-visual`, `cache/launches`: the feeds'
  last answers, so a cold start does not ask their publishers again.
- `config/vapid`: the signing key pair.

On the phone (localStorage): the place and its name
(`overhead-place-v1`), the alert choices (`overhead-alerts-v1`), units and
view choices (`overhead-ui-v1`) and the last sky it was sent
(`overhead-sky-v1`, shown for up to six hours with no signal). The service
worker keeps a copy of the app's own files, and - only while alerts are
on - the place, zone and choices in a cache of its own
(`overhead-config`), so it can re-subscribe if the browser replaces the
subscription.

### Privacy, said plainly

A place is rounded to 0.01° (about a kilometre) **on the phone**, before
it is kept or sent (`roundPlace`; the server rounds again). Looking at the
sky stores nothing on the server: no place, no address, no cookie - the
test dumps the store after a busy evening and looks. The cloud forecast is
asked of Open-Meteo for a square about 10 km across, by the server, and
held in memory only. With alerts on, the server keeps the rounded place
beside the push endpoint until they are turned off. No account, no email,
no name. The page says all of this under "What is kept".

### Limits (per instance, in memory: they slow a script, not a determined one)

120 reads and 30 writes per address in ten minutes (IPv6 by its /64); 10
new phones per address a day; 3 test alerts per phone an hour; 100 phones
in all; an 8 KB body.

## The look

The lab's house style: a white page (true black in dark mode), hairline
cards, system fonts, one accent - a twilight violet, `#9747ff` (white text
on it holds 4.51:1, pinned by the test; dark mode uses `#c9a6ff`). The
sky chart, the pass arcs and the small discs for the Moon and planets are
the same night-sky navy in both themes (`--sky-*`). A floating pill tab
bar on a phone, the same four in the header from 900px. Every text colour
holds 4.5:1 on its surface in both themes and on the sky panels (tested
from the tokens). All motion sits inside `prefers-reduced-motion:
no-preference`; with motion reduced the chart is redrawn once a second
instead of every frame. No `style=` anywhere: drawings are SVG attributes
or a canvas.

The lab card: the violet and a night plum `#2c0023`, 12.76 from Settle and
12.80 from Champ, the nearest cards (this card's floor is 12.7), 20+ from
the ten that demand it. Emoji: the satellite.

Icons are PNG (an iPhone's Home Screen will not take an SVG):
`tools/build-icons.js` renders them from the one glyph; rerun it from
`challenge/` if the colour changes.

## The data files

`public/stars.js` (519 stars to magnitude 4, 33 names, constellation
lines, 22 constellation names), `public/land.js` (the dot map: 144 x 72
bits) and `public/cities.js` (1,722 cities: the US from 50,000 people, the
world from 500,000) are **generated** by `tools/build-data.js` from
d3-celestial (BSD-3-Clause, notice kept in the file; Hipparcos data),
Natural Earth via world-atlas (public domain) and GeoNames via
all-the-cities (CC BY 4.0). The source packages are not dependencies: the
header of the tool says how to fetch them and run it. Credits are on the
page under "Where the numbers come from".

## Local run and tests

```
npm run dev     # memory store and sample feeds, at http://localhost:8201/overhead/
npm test        # the rules, the sums, the feeds, the alerts, then over HTTP under /overhead
```

`OVERHEAD_MEMORY=1` and `OVERHEAD_SAMPLE_FEEDS=1` both **throw on Cloud
Run**. `test/run.js` (37 tests) stands the clock at 6:10 PM on December 23,
2026 in Marietta, Georgia, thirteen minutes before the sample station flies
over. It never touches the network: where the fetching itself is tested,
`lib/feeds.js` is loaded a second time with the sample switch off and a
stand-in `fetch`; alerts go to a stand-in push service
(`push._setSender`). The star positions and the almanac figures are
checked against astronomy-engine and against what an almanac says for
Atlanta that evening.

The shared files (`lib/identity.js`, `identity-store.js`, `byok.js`,
`stripe.js`, `webauthn.js`; `public/verify-banner.js`) are synced copies -
edit them in `eriks-projects/shared/`.

New dependencies, pinned: `satellite.js` 5.0.0, `astronomy-engine` 2.1.19,
`web-push` 3.6.7. Loaded, the app is 73 MB resident against Platter's 70
(measured as `challenge/CLAUDE.md` says to); ten days of passes for a new
place take about half a second.

## Routes

Public reads: `GET /api/health`, `/healthz`, `/api/tonight?lat&lon&tz`,
`/api/live?lat&lon`, `/api/pass.ics?lat&lon&tz&sat&start`,
`/api/push/key`, the page, `/sw.js` (never cached). Writes (JSON, same
origin): `POST /api/push/subscribe`, `/unsubscribe`, `/status`, `/test`,
and `POST /api/tick`. The shared account at `/api/auth`.

## For Erik

- **It has not been tried on a real phone.** Everything was checked in a
  headless phone-size browser on sample data. On an iPhone these want a
  real look: adding to the Home Screen, turning alerts on and "Send a test
  alert", the compass on the Sky tab (it asks for motion access on the
  first tap), and "Add to calendar" on a pass.
- **A more punctual alert** is a Cloud Scheduler job calling
  `/overhead/api/tick` every five minutes in place of the GitHub schedule.
  It is new infrastructure and a few cents a month, so it is your call,
  not something to add quietly.
- **More than 100 phones** would want the tick spread over several
  requests or a real queue. Nothing to do until it matters.

## Before it ships

Built on branch `claude/surprise-app`, not deployed. A daily drop will
have landed on `main` first: rebase, then recheck the drop number above,
the colour distances (`npm test` here measures them against every card
that exists) and the link preview (`npm run og`).

## Not built, on purpose

- Accounts, or alerts that follow you between phones: an alert belongs to
  the phone that asked for it.
- Other satellites by name (Starlink trains, Iridium), or a search. Three
  are followed; the rest are unnamed dots on the chart.
- A camera view that overlays the sky. The compass map is the honest
  version of what a web page can do.
- A real trajectory for a launch, or a countdown clock with holds.
- Weather beyond cloud cover (the Moon's glare, haze, seeing).
- Aurora, comets, eclipses, Iridium-style flares.
- Looking up an address. A city list and the phone's own position cover
  it without sending a place name to anyone.
- Any model call.

## Security

A script CSP on every page; no inline `<script>`, `on*=` or `style=`;
clicks by one `data-act` listener. Every non-GET `/api/*` outside the
shared account refuses another site's request (403) and a body that is not
JSON (415). A push endpoint must be a string on one of the browsers' own
push hosts, https, no port, no userinfo (an array that stringifies to a
good URL is refused - tested). Everything from a feed is untrusted: cut
down on the way in, escaped on render, and a "watch" link is only ever an
https address on a listed site, opened with `noopener noreferrer`. The
service worker takes one thing from a push about where to go - the name of
one of the app's four tabs - and never an address. A calendar entry is
built from the server's own pass, found again by satellite and start time;
the caller's numbers are never echoed. `Referrer-Policy: no-referrer`;
`Permissions-Policy` allows the motion sensors and geolocation to this
page only. Only the app's own errors reach the page in their words, and a
body that will not parse is never logged.

## Commit and PR conventions

Never put a Claude session link in anything pushed to GitHub. See the repo
root CLAUDE.md.
