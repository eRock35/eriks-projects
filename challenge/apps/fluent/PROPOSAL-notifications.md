# Proposal: notifications for Fluent

**Status: a proposal for Erik to decide on. Nothing here is built.** Fluent
ships with no push and no email on purpose (its test fails if a service
worker, a `Notification` call or a VAPID key appears). Today "What's new"
is in the app only: an entry added since the learner last looked is marked
"New", and the home page shows the count.

Written 2026-12-13.

## What a notification would be for

Two candidates, and they are different products:

1. **"Something new was added"** - when the What's new feed gets an entry.
   Low volume if the feed is curated (a few a week).
2. **"Your flashcards are due" / "keep your streak"** - a daily nudge. This
   is what learning apps actually use push for, and it is the one people
   switch off.

The recommendation below is about (1) first. (2) needs the server to know
each learner's schedule, which today lives only on their device unless they
have signed in.

## Option A: web push (service worker + VAPID)

How it works: the page registers a service worker, asks the browser for
permission, and gets a **push subscription** (an endpoint URL at Apple,
Google or Mozilla, plus two keys). The server stores it. To notify, the
server sends an encrypted message to that endpoint, signed with a **VAPID**
key pair that identifies the sender. The service worker wakes and shows it.

What it would take here:

- **A service worker for `/fluent/`.** The lab's apps share one origin, so
  its scope must stay `/fluent/` (Carol already does this for offline use).
  It is new code that outlives a deploy, so it needs a careful update path.
- **A VAPID key pair.** The public key ships in the page. **The private key
  is a new secret** on the `challenge` service. A daily run cannot create a
  secret or grant `challenge-run@` access to it: that is Erik, once.
- **Sending.** Either a small library (`web-push`, a new dependency for the
  host and `SHARED_DEPS`, to be measured against the 512 MiB instance) or
  about 150 lines of Node `crypto` (a VAPID JWT and RFC 8291 encryption).
  The second avoids a dependency and is the kind of code that must be tested
  against real browsers.
- **Something to trigger the send.** The lab is billed per request and runs
  nothing between requests. So either (a) the send happens inside the
  request that adds a feed entry (which needs the feed to be writable at run
  time - see `PROPOSAL-whats-new-feed.md`, option B), or (b) a **Cloud
  Scheduler job** calls a send endpoint (new infrastructure: Erik), or (c)
  the daily Claude Code routine calls a send endpoint with a token (a new
  secret in the routine's environment: Erik).
- **Storage.** One document per subscription in `fluent_push/<hash of the
  endpoint>`: the endpoint, the two keys, when it was created, the last
  success, and - only for due-card nudges - the learner's next due day.
  **A subscription is personal data** (it addresses one browser), so: no
  account id beside it unless the learner is signed in, deleted on
  unsubscribe, and deleted the first time the push service answers 404 or
  410 (that is how a browser says "gone").
- **Limits.** One notification a day at most; a per-instance cap on sends;
  the send endpoint refuses anything but the scheduler's or the routine's
  credential.

What the learner gets and must do:

- **Consent is the browser's own prompt**, and it must come from a tap on a
  clearly labelled button ("Tell me when something new is added"), never on
  page load. Refused once, a site usually cannot ask again.
- **On an iPhone, web push only works for a site added to the Home Screen**
  (iOS 16.4 and later), opened from that icon. In Safari itself there is no
  prompt. So for most iPhone visitors - most of the lab's traffic comes from
  links in posts - this option does nothing until they install it. On
  Android and desktop browsers it works in the browser.
- **Unsubscribe** in the app (a switch on the same screen, which deletes the
  stored subscription) and in the browser's own site settings. Every
  notification should open the app at the thing it is about.

Cost: the push services are free. Sending is a handful of outbound requests
per subscriber per day inside one Cloud Run request; storage is one small
document per subscriber. At the lab's scale this is cents. The real cost is
the code and its upkeep.

## Option B: native push through the iPhone app shell

The lab has Capacitor shells for five apps (`mobile/README.md`): Trip
Planner, Hopscotch, Flight, Inside Joke and Football. **Fluent is not one of
them.** Native push would mean:

- **A sixth shell** for Fluent: a row in `mobile/scripts/generate.mjs`, a
  bundle id, an App Store Connect record, TestFlight test information and a
  Beta App Review - all Erik's Apple steps, as for the other five.
- **The Push Notifications capability** on that app id, an `aps-environment`
  entitlement, and Capacitor's push plugin in the shell (new native code;
  only the macOS runner can prove it builds).
- **An APNs key** (.p8) with its key id and team id as **new secrets** on the
  `challenge` service, and a sender that signs a JWT and posts to Apple over
  HTTP/2. The Team ID must stay out of the repo, as now.
- **Device tokens** stored like the subscriptions above, with the same
  deletion rules, plus a build every 90 days (already scheduled for the
  other apps).

It reaches iPhone users reliably, with the system's own permission prompt
and settings. It reaches nobody on Android or the web, and it is far more
setup than Option A - for an app Erik has not yet decided to keep.

## What both options need that a daily run cannot do

| Needed | Who |
|---|---|
| A new secret (VAPID private key, or the APNs key) and the runtime account's access to it | Erik |
| A scheduler or a routine credential to trigger sends | Erik |
| For native: the Apple app record, capability, review | Erik |
| A decision on what is sent, how often, and the privacy wording | Erik |

`challenge/CLAUDE.md` is explicit that a daily run never creates
infrastructure, secrets or IAM bindings, so none of this can arrive as a
drop.

## Recommendation

1. **Do nothing yet.** Fluent is in testing. Push is the most intrusive
   thing a small app can ask for, and the "New" marker already tells a
   returning learner what changed. Decide after the keep/kill vote.
2. **If Fluent is kept, do Option A, for "something new" only**, opt-in,
   at most one a day, triggered by the routine that adds feed entries. It
   needs one secret and no Apple work, and it covers Android, desktop and
   installed iPhone web apps. Build it with the lab's existing pattern: a
   switch in the app, a hashed-endpoint document, deletion on 404/410, a
   test that no subscription is ever stored with an email beside it.
3. **Leave due-card nudges** until there is evidence people want them. They
   need the server to hold each learner's schedule and a daily fan-out,
   which is where cost and annoyance both come from.
4. **Consider Option B only if Fluent graduates** to its own domain and Erik
   wants it in the App Store with the others. At that point the shell work
   is being done anyway.

A cheaper alternative worth naming: **no push at all, and a calendar
reminder instead** - a button that downloads an `.ics` "Review your Fluent
flashcards" event repeating daily (the Concierge feature already produces
`.ics` files). It needs no secret, no service worker and no stored
subscription, the phone's own calendar does the nudging, and the learner
can delete it like any other event.
