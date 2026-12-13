# Proposal: feeding "What's new" from the daily AI briefing

**Status: a proposal for Erik to decide on. Nothing here is built.**
Today the feed is one static file, `public/content/feed.json`, with 14
seed entries, changed by a commit. Its shape and rules are in this
folder's `CLAUDE.md` ("What's new").

Written 2026-12-13.

## The situation

Erik's daily AI briefing routine posts ten linked items each morning to a
channel and archives them in a Claude Doc. **The lab cannot reach either
today**: the lab is a Cloud Run service with no credential for the channel
or for Claude Docs, and it runs nothing between requests. The briefing and
the lab's daily build are separate routines.

So the question is how items get from the briefing into `feed.json` (or
something that replaces it), and who decides which ones.

## Two things to settle first, whichever option is chosen

**1. The briefing is not the feed.** Ten news links a day is a briefing.
Fluent's feed is for a learner: "this changed, here is why it matters to
how you use AI". Most days zero to two briefing items qualify (a new model
capability, an API change, a protocol revision, a notable tool). A feed of
ten a day would bury the entries that teach something. Proposed rule: **at
most two entries a day, at most sixty in the file** (oldest dropped), each
rewritten into the feed's shape - a plain summary and a "why it matters" -
not copied headlines.

**2. The seed entries carry no release dates or prices, and the test
enforces it.** Briefing items are dated news with links, so entries from
the briefing can honestly say more. Proposed change when this is built: add
one optional field, `published` (the date the *source* gives, never
inferred), require `source.url` for briefing entries, and keep the ban on
prices and benchmark figures unless they are quoted from the linked page.
`added` stays what it is: the day the entry entered the feed.

Everything that arrives this way is **untrusted input to a public page**:
it must pass `FluentCore.validateFeed` (known fields only, length caps,
https links), and the page already draws every field as escaped text.

## Option A: the routine opens a pull request (recommended)

The briefing routine (or a second small routine that runs after it) picks
the learner-relevant items, writes them as feed entries, appends them to
`feed.json` on a branch, runs `npm test` in `challenge/apps/fluent`, and
opens a pull request. The lab's daily run - or Erik - merges it, and the
next deploy ships it.

- **New infrastructure, secrets, IAM: none.** It is a commit to a file.
- **Delay:** up to a day (the lab ships once a day, at 07:00 UTC). For a
  learning feed that is fine.
- **Review:** every entry is visible in a diff before it is public. The
  test rejects a malformed entry, so a bad run fails loudly instead of
  publishing.
- **What Erik would need to approve:** the briefing routine's environment
  having this repository with push access to a `feed/*` branch (it may
  already; the lab's daily routine pushes to main), the editorial rule
  above, and whether the daily lab run may merge a green feed PR without
  him or whether he wants to read each one.
- **Risk:** a merge conflict with the daily drop, since both touch the lab
  on the same morning. `feed.json` is touched by nothing else, so in
  practice the PR merges cleanly.

A variant with no routine change at all: **a Claude Code session on Erik's
VM does it weekly.** That session can already read Claude Docs through
Erik's connector, so "read this week's archive, propose up to ten entries,
open a PR" is a prompt, not a build. Slower, but it needs nothing approved
except the habit.

## Option B: a writable feed in the lab's database

Fluent gains `POST /fluent/api/feed` (entries are validated and stored in
`fluent_feed`) and `GET /fluent/api/feed` (the page reads it, with the
static file as the fallback and the seed). The routine posts its entries
with a token.

- **Same-day**, no deploy, and it is the natural trigger for a
  notification if `PROPOSAL-notifications.md` goes ahead.
- **Needs a secret:** a scoped agent token for the routine, checked by the
  lab. The landing already has this pattern for the Concierge inbox
  (`inbox-tokens/<sha256>`, scopes, per-day caps); the lab would need its
  own token collection or a secret on the `challenge` service. **A daily
  run cannot create that - Erik's step** - and the routine's environment
  needs the lab's domain allowed and the token set.
- **No review before it is public.** The validator stops malformed entries
  and markup, not wrong ones. It would need caps (two a day), an "unpublish"
  path, and an owner-only view of what was posted.
- More code: two routes, a store, a cache, tests, and a way to prune.

## Option C: the lab reads the Claude Doc or the channel itself

The lab would hold a credential for Claude Docs or the channel and fetch
the archive on request.

- **Not recommended.** It puts a credential for Erik's own workspace on a
  public service that hosts 88 experimental apps on one origin, to read a
  document meant for him. It also makes the feed depend on a document's
  layout. The briefing should push a small, validated result outward; the
  lab should not reach in.

## Option D: leave it manual

Whoever adds a lesson also adds a feed entry when something relevant
changes. This is the status quo. It keeps the feed as curated as the
lessons and costs nothing, and the feed will go quiet for weeks at a time.

## Recommendation

**Option A**, starting with the VM-session variant for a week or two to
see what a good entry looks like, then moving it into the briefing routine
once the editorial rule has settled:

1. Agree the rule: at most two a day, sixty in the file, rewritten for a
   learner, linked to a source.
2. Add the optional `published` field and the "briefing entries must carry
   a `source.url`" check to `FluentCore.validateFeed` and the test.
3. Give the routine a short playbook (a skill file, generic - the repo is
   public): how to pick, the shape, run the test, open the PR.
4. Decide merge policy: auto-merge on green, or Erik reads it.

Move to **Option B** only if same-day matters (for example, if
notifications are approved), and treat the token as the one thing that
needs Erik.

## What Erik needs to approve, in one list

- Whether the feed should take briefing items at all, and the cap.
- The briefing routine (or the VM session) writing to this repository.
- Auto-merge or review for feed PRs.
- (Option B only) a token for the routine and the lab's domain in the
  routine's allowed hosts.
