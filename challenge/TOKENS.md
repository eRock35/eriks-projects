# Tokens per app

What it cost to build each lab app, counted from the builder agents'
transcripts with `scripts/token-ledger.py`. "In" is everything the model read
(fresh input, cache writes and cache reads); most of it is cache reads, the
agent re-reading its own work each step, which cost about a tenth of fresh
input. Not counted: the main session's own review and shipping time per app
(one long conversation, not separable by app), and visitors' AI use, which is
in the `identity` database's `usage` collection by `app`.

The daily run appends its drop here, and the Friday LinkedIn draft uses the
week's rows. The same numbers, plus agents and agent time, live in
`build-stats.json`, which the lab page draws ("How it's built" and a line on
each card); `token-ledger.py --stats` writes both from the same transcripts
(see CLAUDE.md, "Build stats"). Keep the two in step.

Agent time is each agent's active span (its transcript's last timestamp minus
its first), summed over agents. For a workflow the agents overlap, so start to
finish is shorter than agent time.

## Week 1 (2026-09-24 to 2026-09-25)

| App | Built by | In | of which cached | Out | Agents | Agent time | Exact? |
|---|---|---|---|---|---|---|---|
| Spar | earlier daily session, with the lab itself | ~25–35M | — | ~200K | 1 | ~45 min | estimate (transcript not in this session) |
| Snapquote | earlier daily session | ~25–35M | — | ~200K | 1 | ~45 min | estimate |
| Chaser | one builder agent | 31.2M | 30.3M | 197K | 1 | 48 min | exact |
| Rave | one builder agent | 24.4M | 23.9M | 199K | 1 | 36 min | exact |
| Pop Quiz | one builder agent | 19.6M | 18.9M | 203K | 1 | 33 min | exact |
| Glowup | one builder agent | 31.0M | 30.5M | 221K | 1 | 44 min | exact |
| Booth | one builder agent | 24.9M | 24.4M | 198K | 1 | 34 min | exact |
| Receipt | workflow: 5 pitches, 3 judges, builder, 4 reviewers, 111 skeptic checks, fixer | 202.1M | 192.0M | 936K | 130 | 3 h 21 m (2 h 34 m start to finish) | exact |

Receipt by stage: ideas and judging 2.7M in / 59K out · build 56.5M / 328K ·
review 66.9M / 271K · skeptic checks 35.7M / 129K · fixes 40.3M / 149K. The
idea was about 1% of the tokens; making it good was the rest. Its review found
32 confirmed problems in the first version (31 fixed).

Week total: about 393M in (96% cached, where the split is known) and 2.4M
out, from 137 agents over 8 h 5 m of agent time, with Spar and Snapquote at
their midpoints (30M in, 200K out, 45 min each). Receipt's cached figure was
first written here as 194.0M; the ledger reads 192.0M, corrected 2026-09-26.

Visitors' AI use in the lab this week: 4 calls (Spar 3, Snapquote 1), about
7K in / 2K out, $0.04.

Not an app: the LinkedIn API research workflow, 64.1M in / 248K out.

## Week 2 (2026-09-26 to 2026-10-02)

| App | Built by | In | of which cached | Out | Agents | Agent time | Exact? |
|---|---|---|---|---|---|---|---|
| Tally | one builder agent | 33.1M | 32.6M | ~210K | 1 | 36 min | in exact; out estimated |
| Tipout | one builder agent | 32.3M | 31.8M | ~210K | 1 | 37 min | in exact; out estimated |
| Tells | one builder agent | 50.2M | 49.6M | ~300K | 1 | 53 min | in exact; out estimated |
| Covenant | one builder agent | 27.2M | 26.7M | ~180K | 1 | 31 min | in exact; out estimated |
| Hike | one builder agent | 34.4M | 33.9M | ~235K | 1 | 41 min | in exact; out estimated |
| Dibs | one builder agent | 33.9M | 33.4M | ~225K | 1 | 39 min | in exact; out estimated |
| Leash | one builder agent | 27.8M | 27.1M | ~220K | 1 | 38 min | in exact; out estimated |
| Drip | one builder agent | 37.0M | 36.2M | ~265K | 1 | 47 min | in exact; out estimated |
| Boxed | one builder agent | 38.1M | 37.2M | ~230K | 1 | 41 min | in exact; out estimated |
| Inside Joke | one builder agent | 40.9M | 40.1M | ~280K | 1 | 50 min | in exact; out estimated |
| Flight | one builder agent | 31.4M | 30.6M | ~215K | 1 | 38 min | in exact; out estimated |

Tally's transcript records only the start of each streamed reply's output
(about 5K in total), a logging change since week 1's builds, so its output is
estimated from comparable single-agent builds (197K–221K). **If a future
transcript's output comes out under ~20K for a whole build, treat it the same
way**: keep the exact input, estimate the output, and label it.

Visitors' AI use in the lab on 2026-09-26: none.

Tipout's transcript under-reports output the same way (about 4K for the whole
build), so its output is estimated like Tally's.

Visitors' AI use in the lab on 2026-09-27 (up to the drop, 07:00 UTC): none.

Tells (an extra drop on 2026-09-27, asked for by Erik) is a larger build than
the daily drops (web app, Chrome/Safari-ready extension, bookmarklet,
Shortcut). Its transcript under-reports output the same way (~2K), so output
is estimated from Tipout's rate over its longer agent time.

Visitors' AI use in the lab on 2026-09-27 (whole day): Tells, 1 call,
about 1.6K in / 0.9K out, under $0.01.

Covenant's transcript under-reports output the same way (~4K), so output is
estimated from Tipout's rate over its shorter agent time.

Visitors' AI use in the lab on 2026-09-28: none.

Hike's transcript under-reports output the same way (~4K), so output is
estimated from Tipout's rate over each one's agent time.

Dibs (an extra drop on 2026-09-29, the lab's first for everyday people,
asked for by Erik) under-reports output the same way (~5K), so output is
estimated from Tipout's rate over each one's agent time.

Visitors' AI use in the lab on 2026-09-29: none.

Leash's transcript under-reports output the same way (~4K), so output is
estimated from Tipout's rate over each one's agent time.

Visitors' AI use in the lab on 2026-09-30: none.

Drip's transcript under-reports output the same way (~7K), so output is
estimated from Tipout's rate over each one's agent time.

Visitors' AI use in the lab on 2026-10-01: none.

Boxed's transcript under-reports output the same way (~4K), so output is
estimated from Tipout's rate over each one's agent time. Its builder also fixed a
date-dependent assertion in Drip's suite that started failing on 2026-10-02.

Inside Joke and Flight were two extra drops on 2026-10-02, asked for by Erik
the same day and built in parallel. Both transcripts under-report output
the same way (~5-7K), so output is estimated from Tipout's rate.

Not an app in the lab: the Next Move build (apps/nextmove, a portfolio app
on Cloud Run and BigQuery), 48.3M in over 50 min of one builder agent.

Visitors' AI use in the lab on 2026-10-02: none.

Not a new app: Flight's Cellar & Swap feature (2026-10-03, asked for by
Erik), 24.8M in over 27 min of one builder agent.

## Week 3 (2026-10-03 to 2026-10-09)

| App | Built by | In | of which cached | Out | Agents | Agent time | Exact? |
|---|---|---|---|---|---|---|---|
| Shadow | one builder agent | 33.4M | 32.7M | ~240K | 1 | 43 min | in exact; out estimated |
| Chorus | one builder agent | 36.0M | 35.5M | ~215K | 1 | 38 min | in exact; out estimated |
| Tieout | one builder agent | 30.2M | 29.4M | ~200K | 1 | 36 min | in exact; out estimated |
| Shelf Life | one builder agent | 25.8M | 25.0M | ~205K | 1 | 37 min | in exact; out estimated |
| Burnrate | one builder agent | 32.8M | 31.9M | ~205K | 1 | 37 min | in exact; out estimated |
| Pickup | one builder agent | 26.5M | 25.1M | ~225K | 1 | 41 min | in exact; out estimated |
| Parity | one builder agent | 32.8M | 31.6M | ~285K | 1 | 51 min | in exact; out estimated |

Shadow's, Chorus's, Tieout's, Shelf Life's, Burnrate's, Pickup's and Parity's
transcripts under-report output the same way (~4K, ~5K, ~6K, ~7K, ~4K, ~2K, ~5K), so output is estimated from Tipout's rate over each one's
agent time.

## Week 4 (2026-10-10 to 2026-10-16)

| App | Built by | In | of which cached | Out | Agents | Agent time | Exact? |
|---|---|---|---|---|---|---|---|
| Sprout | one builder agent | 33.7M | 32.5M | ~235K | 1 | 42 min | in exact; out estimated |
| Lanes | one builder agent | 40.0M | 38.9M | ~265K | 1 | 48 min | in exact; out estimated |
| Glovebox | one builder agent | 38.1M | 36.9M | ~250K | 1 | 45 min | in exact; out estimated |
| Triage | one builder agent | 30.6M | 29.8M | ~245K | 1 | 44 min | in exact; out estimated |
| Settle | one builder agent | 34.0M | 33.5M | ~260K | 1 | 47 min | in exact; out estimated |
| Zoned | one builder agent | 31.1M | 30.0M | ~230K | 1 | 42 min | in exact; out estimated |
| Jars | one builder agent | 33.5M | 32.6M | ~250K | 1 | 45 min | in exact; out estimated |

Sprout's, Lanes's, Glovebox's, Triage's, Settle's, Zoned's and Jars's transcripts
under-report output the same way as Week 3's (~2K, ~1K, ~2K, ~1K, ~2K, ~4K, ~5K), so output is estimated from Tipout's rate over each one's agent time.

## Week 5 (2026-10-17 to 2026-10-23)

| App | Built by | In | of which cached | Out | Agents | Agent time | Exact? |
|---|---|---|---|---|---|---|---|
| Sniff | one builder agent (plus one review round) | 44.6M | 43.3M | ~275K | 1 | 50 min | in exact; out estimated |
| Boomerang | one builder agent | 31.3M | 30.8M | ~200K | 1 | 36 min | in exact; out estimated |
| Drill | one builder agent | 39.6M | 39.1M | ~235K | 1 | 42 min | in exact; out estimated |
| Duly | one builder agent | 29.4M | 28.9M | ~200K | 1 | 37 min | in exact; out estimated |
| Rota | one builder agent | 34.7M | 34.2M | ~220K | 1 | 40 min | in exact; out estimated |
| Kindly | one builder agent | 24.0M | 23.5M | 157K | 1 | 32 min | exact |
| Firstday | one builder agent | 35.1M | 34.6M | 178K | 1 | 32 min | exact |

Sniff's, Boomerang's, Drill's, Duly's and Rota's transcripts under-report output the same way (~4K, ~7K, ~8K, ~5K, ~8K), so output is estimated from Tipout's rate over each one's agent time.
Visitors' AI use in the lab on 2026-10-16: none.
Visitors' AI use in the lab on 2026-10-17: none.
Visitors' AI use in the lab on 2026-10-18: none.
Visitors' AI use in the lab on 2026-10-19: none.
Visitors' AI use in the lab on 2026-10-20 to 2026-10-22: not read (no deploy credential in these runs' containers).

## Week 6 (2026-10-24 to 2026-10-30)

| App | Built by | In | of which cached | Out | Agents | Agent time | Exact? |
|---|---|---|---|---|---|---|---|
| Pawlog | one builder agent | 37.8M | 36.9M | 216K | 1 | 44 min | exact |
| Duo Hunt (Erik's request) | one builder agent | 15.7M | 15.4M | 95K | 1 | 21 min | exact |
| Proof | one builder agent | 58.4M | 57.0M | 396K | 1 | 70 min | exact |
| Rep | one builder agent | 58.6M | 57.2M | 336K | 1 | 63 min | exact |
| Canon | one builder agent | 70.7M | 68.6M | 407K | 1 | 67 min | exact |
| Tada | one builder agent | 89.2M | 88.1M | 343K | 1 | 68 min | exact |
| Stray | one builder agent | 68.1M | 66.5M | 342K | 1 | 78 min | exact |
| Sorted | one builder agent | 61.7M | 60.6M | 313K | 1 | 65 min | exact |

Visitors' AI use in the lab on 2026-10-23 to 2026-10-30: none.

## Week 7 (2026-10-31 to 2026-11-06)

| App | Built by | In | of which cached | Out | Agents | Agent time | Exact? |
|---|---|---|---|---|---|---|---|
| Haul (Halloween) | one builder agent | 45.4M | 44.5M | 241K | 1 | 47 min | exact |
| Sieve | one builder agent | 56.2M | 54.6M | 352K | 1 | 61 min | exact |
| Takeback | one builder agent | 55.5M | 54.6M | 249K | 1 | 54 min | exact |
| Lastday | one builder agent | 79.6M | 78.0M | 377K | 1 | 70 min | exact |
| Again | one builder agent (incl. a follow-up making the demo fictional) | 80.0M | 78.9M | 301K | 1 | 61 min | exact |
| Feedfix | one builder agent | 64.6M | 63.5M | 362K | 1 | 65 min | exact |
| Chapter | one builder agent | 65.2M | 64.1M | 305K | 1 | 61 min | exact |

Visitors' AI use in the lab on 2026-10-31 to 2026-11-06: none.

## Week 8 (2026-11-07 to 2026-11-13)

| App | Built by | In | of which cached | Out | Agents | Agent time | Exact? |
|---|---|---|---|---|---|---|---|
| Replay | one builder agent | 51.3M | 49.6M | 353K | 1 | 62 min | exact |
| Whichbox | one builder agent | 78.0M | 76.8M | 318K | 1 | 56 min | exact |
| Muster | one builder agent | 80.2M | 78.3M | 382K | 1 | 87 min | exact |
| Pencil | one builder agent | 88.0M | 87.2M | 377K | 1 | 70 min | exact |
| Waterfall | one builder agent | 101.0M | 100.0M | 381K | 1 | 60 min | exact |

Visitors' AI use in the lab from 2026-11-07 to 2026-11-10: none.

## Week 9 (2026-11-14 to 2026-11-20)

| App | Built by | In | of which cached | Out | Agents | Agent time | Exact? |
|---|---|---|---|---|---|---|---|
| Ajar | one builder agent | 96.5M | 95.3M | 390K | 1 | 69 min | exact |

Eight builds from 2026-11-12 to 2026-11-19 (Spotted and Reset in Week 8; Trek,
Stars, Ladle, Punch, Snug and Rush in Week 9) were lost with the build
container before they were pushed. They are not in the lab, so they are not
in these rows or in build-stats.json.

Visitors' AI use in the lab from 2026-11-14 to 2026-11-20: not checked (the
build session had no deploy key to read the usage records on 2026-11-20).

## Week 10 (2026-11-21 to 2026-11-27)

| App | Built by | In | of which cached | Out | Agents | Agent time | Exact? |
|---|---|---|---|---|---|---|---|
| Rush | one builder agent (a rebuild) | 97.0M | 94.1M | 349K | 1 | 63 min | tokens exact; time is active work only |
| Snug | one builder agent (a rebuild) | 30.6M | 29.6M | 209K | 1 | 41 min | exact |
| Ladle | one builder agent (a rebuild) | 25.5M | 24.2M | 184K | 1 | 38 min | tokens exact; time is active work only |
| Spotted | one builder agent (a rebuild) | 23.3M | 22.9M | 152K | 1 | 32 min | exact |
| Reset | one builder agent (a rebuild) | 28.6M | 27.6M | 196K | 1 | 49 min | exact |
| Trek | one builder agent (a rebuild) | 27.4M | 26.5M | 170K | 1 | 33 min | exact |
| Stars | one builder agent (a rebuild) | 29.4M | 28.0M | 164K | 1 | 39 min | exact |
| Punch | one builder agent (a rebuild) | 24.1M | 23.3M | 164K | 1 | 39 min | exact |
| As Filed | one builder agent (resumed after a pause) | 31.4M | 29.1M | 207K | 1 | ~46 min | tokens exact; time estimated |
| Arrivals | one builder agent | 32.9M | 31.6M | 203K | 1 | 54 min | exact up to the commit (the agent recorded its own run, so its last few minutes are not in it) |
| Baste | one builder agent (the Thanksgiving holiday drop) | 22.0M | 20.6M | 220K | 1 | 46 min | exact up to the commit (the agent recorded its own run, so its last few minutes are not in it) |
| Doorbuster | one builder agent (the Black Friday holiday drop) | 14.0M | 13.2M | 247K | 1 | 44 min | exact |
| Stroll | one builder agent (the Small Business Saturday holiday drop) | 23.8M | 23.4M | 163K | 1 | 38 min | exact up to the commit (the agent recorded its own run, so the shipping at the end is not in it) |
| Champ | one builder agent (the daily run itself, in one session) | 14.6M | 14.3M | 166K | 1 | 31 min | exact up to the commit (the agent recorded its own run, so the last checks and the shipping are not in it) |
| Aisle | one builder agent (the daily run itself, in one session) | 18.3M | 18.0M | 154K | 1 | 44 min | exact up to the commit (the agent recorded its own run, so the last checks and the shipping are not in it) |
| Yoink | one builder agent (the daily run itself, in one session) | 16.4M | 16.0M | 156K | 1 | 48 min | exact up to the commit (the agent recorded its own run, so the last checks and the shipping are not in it) |
| Handback | one builder agent (the daily run itself, in one session) | 9.8M | 9.4M | 158K | 1 | 25 min | exact up to the commit (the agent recorded its own run, so the last checks and the shipping are not in it) |
| Seated | one builder agent (the daily run itself, in one session) | 18.3M | 17.9M | 154K | 1 | 35 min | exact up to the commit (the agent recorded its own run, so the shipping at the end is not in it) |
| Shred | one builder agent (the daily run itself, in one session) | 14.6M | 14.2M | 153K | 1 | 36 min | exact up to the commit (the agent recorded its own run, so the shipping at the end is not in it) |
| Envelope | one builder agent (the daily run itself, in one session) | 11.5M | 11.2M | 137K | 1 | 30 min | exact up to the commit (the agent recorded its own run, so the shipping at the end is not in it) |
| Chit | one builder agent (the daily run itself, in one session) | 9.5M | 9.1M | 149K | 1 | 25 min | exact up to the commit (the agent recorded its own run, so the shipping at the end is not in it) |
| Perch | one builder agent (the daily run itself, in one session) | 9.9M | 9.5M | 130K | 1 | 19 min | exact up to the commit (the agent recorded its own run, so the shipping at the end is not in it) |
| Preflight | one builder agent (the daily run itself, in one session) | 9.6M | 9.2M | 170K | 1 | 25 min | exact up to the commit (the agent recorded its own run, so the last checks and the shipping are not in it) |
| Dozen | one builder agent (the daily run itself, in one session) | 6.3M | 6.0M | 133K | 1 | 22 min | exact up to the first commit (the agent recorded its own run, so the full checks and the shipping are not in it) |
| Payee | one builder agent (the daily run itself, in one session) | 7.3M | 6.9M | 156K | 1 | 24 min | exact up to the first commit (the agent recorded its own run, so the full checks and the shipping are not in it) |
| Carol | one builder agent (the daily run itself, in one session) | 10.9M | 10.6M | 158K | 1 | 28 min | exact up to the first commit (the agent recorded its own run, so the full checks and the shipping are not in it) |
| Fluent | one builder agent (a session on Erik's VM, on Erik's ask; not the daily run) | 46.6M | 46.0M | 308K | 1 | 70 min | exact up to the last checks before the final commit (the agent recorded its own run, so that commit and the report are not in it); about 36,000 words of lessons and articles were written in it |
| Cutoff | one builder agent (the daily run itself, in one session) | 11.4M | 11.0M | 144K | 1 | 23 min | exact up to the link preview (the agent recorded its own run, so the full checks and the shipping are not in it) |
| Included | one builder agent (a cloud session, on Erik's ask; not the daily run) | 9.5M | 9.1M | 93K | 1 | 41 min | exact up to the build stats (the session recorded its own run, so the link preview, the full checks and the shipping are not in it); the time includes the session's access check and its wait for Erik's go-ahead |
| Packed | one builder agent (the daily run itself, in one cloud session) | 6.7M | 6.2M | 68K | 1 | 11 min | exact up to the build stats (the session recorded its own run, so the link preview, the full checks and the shipping are not in it); only this day's part of the session's transcript was counted, and it reused the server and tests of Included, the drop before |
| Odo | one builder agent (the daily run itself, in one cloud session) | 10.3M | 9.7M | 72K | 1 | 11 min | exact up to the build stats (the session recorded its own run, so the link preview, the full checks and the shipping are not in it); only this day's part of the session's transcript was counted, and it reused the server and tests of the two drops before |
| Stamped | one builder agent (the daily run itself, in one cloud session) | 10.3M | 9.6M | 61K | 1 | 13 min | exact up to the build stats (the session recorded its own run, so the link preview, the full checks and the shipping are not in it); only this day's part of the session's transcript was counted, and it reused the server and tests of the three drops before |
| Returnable | one builder agent (the daily run itself, in one cloud session) | 7.9M | 7.0M | 75K | 1 | 14 min | exact up to the build stats (the session recorded its own run, so the link preview, the full checks and the shipping are not in it); only this day's part of the session's transcript was counted, and it reused the server and tests of the four drops before |
| Bunked | one builder agent (the daily run itself, in one cloud session) | 5.3M | 5.0M | 72K | 1 | 12 min | exact up to the build stats (the session recorded its own run, so the link preview, the full checks and the shipping are not in it); only this day's part of the session's transcript was counted, and it reused the server and tests of the five drops before |
| Shutters | one builder agent (the daily run itself, in one cloud session) | 6.5M | 6.0M | 72K | 1 | 11 min | exact up to the build stats (the session recorded its own run, so the link preview, the full checks and the shipping are not in it); only this day's part of the session's transcript was counted, and it reused the server and tests of the six drops before |
| Stashed | one builder agent (the daily run itself, in one cloud session) | 7.4M | 6.9M | 55K | 1 | 9 min | exact up to the build stats (the session recorded its own run, so the link preview, the full checks and the shipping are not in it); only this day's part of the session's transcript was counted, and it reused the server and tests of the seven drops before |
| Nextup | one builder agent (the daily run itself, in one cloud session) | 8.0M | 7.3M | 66K | 1 | 11 min | exact up to the build stats (the session recorded its own run, so the link preview, the full checks and the shipping are not in it); only this day's part of the session's transcript was counted, and it reused the server and tests of the eight drops before |
| Platter | one builder agent (the daily run itself, in one cloud session) | 8.0M | 7.1M | 62K | 1 | 11 min | exact up to the build stats (the session recorded its own run, so the link preview, the full checks and the shipping are not in it); only this day's part of the session's transcript was counted, and it reused the server and tests of the nine drops before |
| Overhead | two builder sessions in the cloud, on Erik's ask (the first was stopped after a quarter of an hour and handed its work to the second); not the daily run | ~45M | — | ~300K | 2 | ~105 min | estimate: neither session could read its own transcript |
| Mislaid | one builder agent (the daily run itself, in one cloud session) | 8.7M | 8.3M | 79K | 1 | 13 min | exact up to the build stats (the session recorded its own run, so the link preview, the full checks and the shipping are not in it); only this day's part of the session's transcript was counted, and it reused the server and tests of the ten drops before |
| Whofrom | one builder agent (the daily run itself, in one cloud session) | 8.6M | 8.1M | 62K | 1 | 10 min | exact up to the build stats (the session recorded its own run, so the link preview, the full checks and the shipping are not in it); only this day's part of the session's transcript was counted, and it reused the server and tests of the eleven drops before |
| Hatful | one builder agent (the daily run itself, in one cloud session) | 12.7M | 12.1M | 83K | 1 | 27 min | exact up to the build stats (the session recorded its own run, so the link preview, the full checks and the shipping are not in it); only this day's part of the session's transcript was counted, and it reused the server and tests of the twelve drops before |
| Chilled | one builder agent (the daily run itself, in one cloud session) | 11.1M | 10.2M | 91K | 1 | 15 min | exact up to the build stats (the session recorded its own run, so the link preview, the full checks and the shipping are not in it); only this day's part of the session's transcript was counted, and it reused the server and tests of the thirteen drops before |
| Unspent | one builder agent (the daily run itself, in one cloud session) | 8.7M | 8.3M | 71K | 1 | 15 min | exact up to the build stats (the session recorded its own run, so the link preview, the full checks and the shipping are not in it); only this day's part of the session's transcript was counted, and it reused the server and tests of the fourteen drops before |
| Kitty | one builder agent (the daily run itself, in one cloud session) | 10.2M | 9.7M | 71K | 1 | 14 min | exact up to the build stats (the session recorded its own run, so the link preview, the full checks and the shipping are not in it); only this day's part of the session's transcript was counted, and it reused the server and tests of the fifteen drops before |
| Dial | one builder agent (the daily run itself, in one cloud session) | 6.7M | 6.2M | 63K | 1 | 11 min | exact up to the build stats (the session recorded its own run, so the link preview, the full checks and the shipping are not in it); only this day's part of the session's transcript was counted, and it reused the server and tests of the sixteen drops before |
| Dayoff | one builder agent (the daily run itself, in one cloud session) | 10.1M | 9.5M | 67K | 1 | 12 min | exact up to the build stats (the session recorded its own run, so the link preview, the full checks and the shipping are not in it); only this day's part of the session's transcript was counted, and it reused the server and tests of the seventeen drops before |
| Sealed | one builder agent (the daily run itself, in one cloud session) | 9.5M | 8.8M | 58K | 1 | 10 min | exact up to the build stats (the session recorded its own run, so the link preview, the full checks and the shipping are not in it); only this day's part of the session's transcript was counted, and it reused the server and tests of the eighteen drops before |
| Pace | one builder agent (the daily run itself, in one cloud session) | 7.3M | 7.0M | 83K | 1 | 13 min | exact up to the build stats (the session recorded its own run, so the link preview, the full checks and the shipping are not in it); only this day's part of the session's transcript was counted, and it reused the server and tests of the nineteen drops before |

Rush's builder stopped twice at the account's usage limit (about 7 hours in
all) and was resumed; the agent time leaves those hours out, so its row is
marked as an estimate in build-stats.json. Ladle's stopped once the same way
(about 2.4 hours) and its row is marked the same.
