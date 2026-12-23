# Overhead - work in progress (handover)

Not wired into the lab yet: no `lab.js` entry, no og image, no sync-shared line,
no page (public/ holds only verify-banner.js), no tests, no tick workflow.

Done and checked by hand:
- lib/sky.js: OMM (CelesTrak CSV) -> TLE writer, checked column for column
  against the published 2008 ISS TLE; SGP4 looks, Earth-shadow test, visible
  pass finder (10 days in ~0.25 s per satellite), magnitude estimate, Sun /
  Moon / planets (astronomy-engine), launch visibility from a place, meteor
  showers with moonlight.
- lib/feeds.js: CelesTrak STATIONS + VISUAL (2 h, back off 1 h on any
  non-200), Launch Library 2 2.3.0 (1 h), Open-Meteo clouds (1 h); sample
  mode (OVERHEAD_SAMPLE_FEEDS=1, data/sample.js) since the build sandbox
  cannot reach those hosts.
- lib/plan.js (tonight/live payloads), lib/push.js (VAPID keys made once in
  the store, endpoint allowlist), lib/alerts.js (tick: passes, launches,
  showers, sent-once keys), server.js (routes) - written, loads, not tested.

Left: public/ (index.html, app.css, app.js with Tonight / Sky (live canvas +
compass) / Passes / Launches tabs and settings sheet, sw.js, manifest, PNG
icons), test/run.js, CLAUDE.md, lab.js entry (onAsk: true), npm run og,
scripts/sync-shared.js line, .github/workflows/overhead-tick.yml (cron */10
POST /overhead/api/tick), TOKENS.md, phone screenshots.
