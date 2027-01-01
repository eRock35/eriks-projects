// The lab's registry: every trial app, in the order they dropped.
//
// Adding an app is one entry here plus its folder in apps/<slug>. The host
// mounts it at /<slug>/, gives its collections the `<slug>_` prefix in the
// shared `challenge` database, and the landing page draws its card from this.
//
// `status`:
//   testing    - live in the lab, open for votes
//   graduated  - moved to its own subdomain; the card links there instead
//   retired    - killed; the card stays as a tombstone, the app is unmounted

const APPS = [
  {
    slug: 'spar',
    name: 'Spar',
    emoji: '🥊',
    color: '#ff5a36',
    color2: '#ff8a3d',
    dropped: '2026-09-24',
    tagline: 'Practise the hard conversation before it counts.',
    blurb: 'Spar against an AI counterpart with real reasons to say no — a cold-called CFO, a procurement lead with a cheaper quote, your boss when you ask for a raise. Their mood moves with every line, they are hiding what would really move them, and a coach scores you at the end.',
    features: ['Live mood meter + hidden motives', 'Coach’s scorecard & replay', 'Daily challenge leaderboard', 'Teams: assign drills to your reps'],
    audience: 'Sales teams, managers, anyone negotiating',
    status: 'testing',
  },
  {
    slug: 'snapquote',
    name: 'Snapquote',
    emoji: '📸',
    color: '#10b981',
    color2: '#06b6d4',
    dropped: '2026-09-24',
    tagline: 'A few photos and a voice note become a pro quote in 60 seconds.',
    blurb: 'For painters, landscapers, handymen, cleaners and every small service business that loses jobs to whoever quotes first. Snap the job, describe it, and get an itemized quote with good/better/best options — then send a branded link your customer can accept and sign.',
    features: ['Photo + voice → itemized quote', 'Good / Better / Best tiers', 'Branded link customers sign', 'Pipeline & win-rate scoreboard'],
    audience: 'Trades & small service businesses',
    status: 'testing',
  },
  {
    slug: 'chaser',
    name: 'Chaser',
    emoji: '💸',
    color: '#7c5cff',
    color2: '#ff5fa2',
    dropped: '2026-09-24',
    tagline: 'Get paid without the awkward part.',
    blurb: 'For freelancers, agencies and small service businesses owed money. Add what you’re owed — or snap the invoice — and Chaser tells you who to chase today, writes the chase in your own voice, and turns every “paid” into a small celebration.',
    features: ['Today’s chase list, ranked by what matters', 'Nudge → firm → final, in your voice', 'Client scorecards & a 4-week cash forecast', 'Printable statements with a share link'],
    audience: 'Freelancers, agencies & small service businesses',
    status: 'testing',
  },
  {
    slug: 'rave',
    name: 'Rave',
    emoji: '⭐',
    color: '#d97706',
    color2: '#e11d48',
    dropped: '2026-09-24',
    tagline: 'Answer every review like a pro — even the ones that sting.',
    blurb: 'For restaurants, salons, contractors, clinics and shops that live on their stars. Paste or screenshot a review and Rave triages it, drafts a reply in your voice, and cools down the angry one before you post it — with a checklist that catches the mistakes that go viral.',
    features: ['Review inbox with triage & risk flags', 'Replies in your voice, or free templates', 'Cool down: a heat meter for angry replies', 'Scoreboard, streaks & a wall of love'],
    audience: 'Restaurants, salons, contractors, clinics & shops',
    status: 'testing',
  },
  {
    slug: 'popquiz',
    name: 'Pop Quiz',
    emoji: '🧠',
    // Both ends hold white text at 4.5:1 or better, including under the
    // card's white highlight in the top corner.
    color: '#1e40af',
    color2: '#6b21a8',
    dropped: '2026-09-24',
    tagline: 'Staff training that plays like a daily game.',
    blurb: 'For any small team with new hires and rules that must stick. Paste the menu or the closing checklist — or snap the page — approve the questions, and your staff play five a day. Misses come back tomorrow, and you see what the whole team keeps getting wrong.',
    features: ['Paste or snap the binder → a quiz', 'Five a day, streaks & a leaderboard', 'Misses come back until they stick', 'Blind spots: what to retrain'],
    audience: 'Restaurants, shops, salons, clinics, gyms & hotels',
    status: 'testing',
  },
  {
    slug: 'glowup',
    name: 'Glowup',
    emoji: '✨',
    // Plum to ember, dark enough that white text holds 4.5:1 at both ends
    // and in the middle under the card's white highlight.
    color: '#6d1b7b',
    color2: '#8c2410',
    dropped: '2026-09-25',
    tagline: 'Give your listing a glow-up — and watch the score climb.',
    blurb: 'For hosts, Etsy and eBay sellers and local pros whose sales hang on one listing. Paste it or snap it for a 0–100 score with a fix for every point, then a rewrite that never invents a fact — scored by the same rules, so the jump is real.',
    features: ['A 0–100 glow score with five rings', 'A fix for every point you lose', '3 titles, new copy & a shot list', 'Versions, a streak & a share card'],
    audience: 'Airbnb & Vrbo hosts, Etsy & eBay sellers, local pros',
    status: 'testing',
  },
  {
    slug: 'booth',
    name: 'Booth',
    emoji: '🎪',
    // Tent red to navy. White text holds 4.5:1 at both ends and at the
    // midpoint under the card's white highlight (4.9:1 there, the worst spot).
    color: '#991b1b',
    color2: '#1e3a8a',
    dropped: '2026-09-25',
    tagline: 'Trade-show leads that don’t go cold.',
    blurb: 'For small teams who work trade shows, conferences, markets and pop-ups. Capture a lead in ten seconds — type it or snap the card — tap hot, warm or cold, and every lead gets a follow-up clock. A live booth leaderboard, then a scorecard: did the show pay off?',
    features: ['10-second capture, or snap the card', 'A going-cold clock on every lead', 'Follow-ups in your voice, or free', 'Booth leaderboard & ROI scorecard'],
    audience: 'Founders, reps & makers at shows, markets & pop-ups',
    status: 'testing',
  },
  {
    slug: 'receipt',
    name: 'Receipt',
    emoji: '🧾',
    // Register teal to receipt-ink crimson. White text holds 9.6:1 or better
    // at both ends and 5.0:1 at the worst spot, the midpoint under the card's
    // white highlight.
    color: '#0f4c45',
    color2: '#881337',
    dropped: '2026-09-25',
    tagline: 'Every meeting gets a receipt.',
    blurb: 'For anyone who runs or sits in meetings. Receipt prices the meeting live from role bands, rings every agenda item with its overrun in dollars, lets the room vote from their phones, and prints a receipt at the end — with TIME GIVEN BACK when you finish early.',
    features: ['Live cost ticker & agenda rings', 'Room vote by QR, plus bingo', 'A receipt with time given back', 'Keep / Shrink / Kill the repeats'],
    audience: 'Team leads, founders, PMs & anyone who books the weekly sync',
    status: 'testing',
  },
  {
    slug: 'tally',
    name: 'Tally',
    emoji: '🧮',
    // Ledger green to copper. White text holds 10:1 or better at both ends
    // and 5.0:1 at the worst spot, the midpoint under the card's white
    // highlight.
    color: '#0e4526',
    color2: '#72290c',
    dropped: '2026-09-26',
    tagline: 'Close the day in a minute. Know every card sale got paid.',
    blurb: 'For cafés, shops, salons and restaurants. Type or snap the day’s card totals, drop in your bank’s CSV, and Tally matches every day to its deposit: matched, short, pending or missing, in plain words. A short payout, a lost batch or fee creep can’t slip by.',
    features: ['Close the day in 4 numbers, or snap it', 'Bank CSV in, card payouts picked out', 'Matched · short · pending · missing', 'Month heatmap, fee creep & export'],
    audience: 'Cafés, shops, salons & restaurants that take cards',
    status: 'testing',
  },
  {
    slug: 'tipout',
    name: 'Tipout',
    emoji: '💵',
    // Bar-room burgundy to dollar green. White text needs 4.5:1 across the
    // gradient; npm run og darkens further if it does not hold.
    color: '#6b1530',
    color2: '#14532d',
    dropped: '2026-09-27',
    tagline: 'Split the tip pool in a minute. Show everyone the working.',
    blurb: 'For bars, restaurants and coffee shops that pool tips. Pick who worked, set their hours, enter card and cash tips, and Tipout splits the pool by hours, points or tip-outs, down to the cent. It builds each person\u2019s cash envelope from the bills in the drawer, and a receipt link shows staff exactly how their share was worked out.',
    features: ['Hours, points or tip-out rules', 'Split to the cent, every cent paid out', 'Cash envelopes from the bills you have', 'A receipt link that shows the working'],
    audience: 'Bars, restaurants & coffee shops that pool tips',
    status: 'testing',
  },
  {
    slug: 'tells',
    name: 'Tells',
    emoji: '🔎',
    // Ink violet to highlighter crimson. White text holds 4.5:1 at both ends
    // and across the gradient; npm run og darkens further if it does not.
    color: '#2e1a5e',
    color2: '#8a1538',
    dropped: '2026-09-27',
    tagline: 'See the tells of AI in a post, a page, a picture or a video.',
    blurb: 'Paste a post, give a link, or drop a picture or a video. Tells highlights the exact passages and signals that read as AI, gives a likelihood with how sure it is, reads Content Credentials and generator metadata, and checks separately whether the ideas are original, with the earlier sources it found. Evidence, not a verdict.',
    features: ['Highlights every tell, with its reason', 'A likelihood with a confidence band', 'Content Credentials & generator metadata', 'Originality check with earlier sources'],
    audience: 'Anyone reading LinkedIn, X or the news, and anyone hiring or grading',
    status: 'testing',
  },
  {
    slug: 'covenant',
    name: 'Covenant',
    emoji: '📜',
    // Bank green to navy. White text holds well over 4.5:1 at both ends and
    // across the gradient; npm run og darkens further if it does not.
    color: '#0f4a30',
    color2: '#1b2c52',
    dropped: '2026-09-28',
    tagline: 'Know what your business loan expects of you - before the bank tells you.',
    blurb: 'For small businesses with a bank or SBA loan, and the lenders who serve them. Paste the agreement or snap its pages and Covenant lists every covenant in plain English, each checked against the document\u2019s own words. A free health check says how much headroom you have in dollars, reporting deadlines go straight to your calendar, and each covenant comes with a plain explanation a lender\u2019s staff can hand a customer.',
    features: ['Reads the agreement, quotes checked', 'Health check with headroom in dollars', 'Deadlines straight to your calendar', 'Explanations lender staff can share'],
    audience: 'Small businesses with a bank or SBA loan, and the lenders who serve them',
    status: 'testing',
  },
  {
    slug: 'hike',
    name: 'Hike',
    emoji: '🏷️',
    // Price-tag rust to plum. White text holds well over 4.5:1 at both ends
    // and across the gradient; npm run og darkens further if it does not.
    color: '#8f2d0f',
    color2: '#4a1942',
    dropped: '2026-09-29',
    tagline: 'Raise your prices without losing your regulars.',
    blurb: 'For cafés, salons, trades and shops that haven\u2019t raised prices in a while. Hike tells you in one sentence how many customers you could lose and still make more, rounds your price list like a pro and holds it under $10, writes the announcement and the counter script for when someone asks why, and a tracker tells you afterwards whether it worked.',
    features: ['Your break-even in one sentence', 'A price list rounded like a pro', 'The announcement & counter script', 'A tracker that says if it worked'],
    audience: 'Cafés, salons, trades & shops that haven\u2019t raised prices in a while',
    status: 'testing',
  },
  {
    slug: 'dibs',
    name: 'Dibs',
    emoji: '🙋',
    // Basil to tomato - the salad and the steak on one bill. White text
    // holds 4.5:1 at both ends; npm run og darkens further if it does not.
    color: '#3f6212',
    color2: '#b3261e',
    dropped: '2026-09-29',
    tagline: 'Split the bill by what everyone actually had.',
    blurb: 'Snap or paste the receipt and share a QR code: everyone at the table taps what they had on their own phone, no account needed for friends. Shared plates, tax and tip are split fairly to the cent, the maths is checked against the printed total, and each person gets a Venmo, Cash App or PayPal link to whoever paid.',
    features: ['Snap or paste the receipt', 'Everyone taps their own, no account', 'Tax & tip split fairly to the cent', 'Pay links to whoever paid'],
    audience: 'Friends, couples, roommates & anyone who\u2019s ever done the bill maths at the table',
    status: 'testing',
  },
  {
    slug: 'leash',
    name: 'Leash',
    emoji: '🦮',
    // Slate teal to a warning amber-brown - calm control, and the worst
    // day's colour. White text holds well over 4.5:1 at both ends; npm run
    // og darkens further if it does not.
    color: '#1d4e5f',
    color2: '#8a4a0b',
    dropped: '2026-09-30',
    tagline: 'Know what your AI agent can do - before it does it.',
    blurb: 'For teams putting an AI agent in front of customers, money or data. Tick what it can do or paste its prompt, and Leash gives a blast-radius score and its worst day in dollars ("it could refund $240,000 before anyone looks"), the fixes that drop the score most, a timed bad-day drill that scores how ready you really are, and a one-page charter with a kill switch.',
    features: ['A blast-radius score and the worst day in dollars', 'Fixes ranked by how much they drop it', 'A timed bad-day drill', 'A one-page charter with a kill switch'],
    audience: 'Teams putting an AI agent in front of customers, money or data',
    status: 'testing',
  },
  {
    slug: 'drip',
    name: 'Drip',
    emoji: '💧',
    // Deep ocean blue to deep teal - water, calm, money staying put. White
    // text holds well over 4.5:1 at both ends; npm run og darkens further
    // if it does not.
    color: '#0b4a8f',
    color2: '#0f6466',
    dropped: '2026-10-01',
    tagline: 'Find every subscription quietly draining your account.',
    blurb: 'Drop in your bank or card CSV - read on your phone, never uploaded - and Drip finds every recurring charge, what it costs a year, the price creeps and the trials that turned paid. Swipe keep or cut, watch the savings add up, and get reminders before the next charge.',
    features: ['Your statement read on your phone, never uploaded', 'Every drip with its cost a year', 'Price creeps, trials and doubles flagged', 'Swipe keep or cut, reminders before the charge'],
    audience: 'Anyone with a bank account who suspects they\u2019re paying for things they don\u2019t use',
    status: 'testing',
  },
  {
    slug: 'boxed',
    name: 'Boxed',
    emoji: '🗂️',
    // Ledger green-grey to tax-form violet - greyer than Covenant's bank
    // green and ending in violet, not navy. White text holds well over 4.5:1
    // at both ends; npm run og darkens further if it does not.
    color: '#405c55',
    color2: '#3a2d74',
    dropped: '2026-10-02',
    tagline: 'Every K-1 box read, checked and rolled up - in minutes, not hours.',
    blurb: 'For preparers with partnership-heavy clients. Drop in the Schedule K-1 PDFs and Boxed reads every box and code with the page it came from, checks Item L and the boxes for keying errors, rolls them up across the client, tracks the K-1s still missing with reminders and a chase list, and exports CSV. Files are read once and not kept; partner TINs are never stored.',
    features: ['Every box and code read, with its page', 'Item L and the boxes checked for keying errors', 'A roll-up across the client, CSV out', 'What\u2019s still missing, with reminders'],
    audience: 'CPA firms, tax preparers and investors with a stack of K-1s',
    status: 'testing',
  },
  {
    slug: 'insidejoke',
    name: 'Inside Joke',
    emoji: '🤫',
    // Lagoon teal to party fuchsia - a game night, not a ledger. White text
    // holds 5.4:1 and 6.3:1; npm run og darkens further if it does not.
    color: '#0e7490',
    color2: '#a21caf',
    dropped: '2026-10-02',
    tagline: 'Trivia made from your own photos and group chat - play together, even miles apart.',
    blurb: 'Make a group for your family or friends and everyone joins with a code, no account. Questions come from your own photos (where was this, what year, who took it, caption this), your group chat read on your phone (who\u2019s the night owl, who said it?) and whatever you write. Play five a day on your own time with a leaderboard and streaks, or live together on a video call.',
    features: ['Questions from your own photos and group chat', 'Five a day, on your own time, with streaks', 'Live game night on everyone\u2019s phone', 'Members join with a code, no account'],
    audience: 'Families and friend groups, near or far',
    status: 'testing',
    // Built on Erik's ask, outside the business/everyday alternation:
    // never counts as its date's daily drop (scripts/drop.js guard).
    onAsk: true,
  },
  {
    slug: 'flight',
    name: 'Flight',
    emoji: '🍻',
    // Golden ale to stout - the two ends of a tasting flight. White text
    // holds 5.3:1 and 15:1; npm run og darkens further if it does not.
    color: '#946000',
    color2: '#3d1f0c',
    dropped: '2026-10-02',
    tagline: 'Blind tastings and beer games for your crew - in the same bar or different cities.',
    blurb: 'Everyone brings a beer, it gets a shuffled letter, and the crew scores it blind - stars, a style guess, an ABV guess - then guesses who brought what before the reveal hands out awards. Apart? A Same-Can Challenge has everyone score the same beer on their own time from wherever they are. Vote on the next brewery (paste a Hopscotch crawl link), keep a crew leaderboard, and swap what\u2019s in your fridge: have/want lists that match across the crew, swaps in person, and gifts through a licensed seller for a friend far away. Friends join with a code, no account.',
    features: ['Blind tastings with shuffled letters and awards', 'Guess who brought it, or a Same-Can Challenge when you\u2019re apart', 'Vote on the next one, crew leaderboard', 'Cellar & Swap: have/want matches, in-person swaps, gifts via licensed sellers'],
    audience: 'Beer crews, homebrew clubs and anyone who argues about IPAs',
    status: 'testing',
    // Built on Erik's ask, outside the business/everyday alternation:
    // never counts as its date's daily drop (scripts/drop.js guard).
    onAsk: true,
  },
  {
    slug: 'shadow',
    name: 'Shadow',
    emoji: '🔦',
    // Midnight slate to a flashlight's amber: finding what is in the dark.
    // White text holds over 4.5:1 at both ends; npm run og darkens further
    // if it does not.
    color: '#243048',
    color2: '#8a3c08',
    dropped: '2026-10-03',
    tagline: 'Find the software your team signed up for without asking.',
    blurb: 'Free trials turn into tools full of customer, staff or student data that nobody approved, owns or has a contract for. Drop in the company card statement and your Google Workspace or Microsoft 365 app-access export - read on your device, never uploaded - and Shadow lists every tool with who approved it, what data it holds, what access it was granted and what it costs. A risk score, the fixes that lower it most, a trial and renewal radar, a link staff use to ask first, and AI that reads a vendor\u2019s terms with every quote checked.',
    features: ['Card and sign-in exports read on your device, never uploaded', 'A Shadow score and the fixes that lower it most', 'Trials and renewals on a radar, with calendar reminders', '\u201cCan I use this?\u201d requests from staff, no account needed'],
    audience: 'IT, ops and finance at small companies, schools and public agencies',
    status: 'testing',
  },
  {
    slug: 'chorus',
    name: 'Chorus',
    emoji: '\u{1F9F9}',
    // Fresh sage to plum: a clean kitchen, then a calm evening. White text
    // holds 7:1 or better at both ends.
    color: '#3f6212',
    color2: '#6b21a8',
    dropped: '2026-10-04',
    tagline: 'Chores split fairly - and everyone can see it.',
    blurb: 'For roommates, couples and families. Chorus deals the week\u2019s chores by how big each job is, how much each person can take on (kids count half), what they can\u2019t do, and who had the worst one last time - and says why in plain words. Tick yours, swap what you can\u2019t get to, nudge without nagging, and the Fairness tab shows who\u2019s really carrying the house. Everyone joins with a code, no account.',
    features: ['A fair rotation weighed by effort and capacity', 'Tick, swap and nudge from everyone\u2019s phone', 'Fairness: who did what this month, in one line', 'Starter chores for roommates, couples and families, or snap a room for AI suggestions'],
    audience: 'Roommates, couples and families who share a home',
    status: 'testing',
  },
  {
    slug: 'tieout',
    name: 'Tieout',
    emoji: '\u{1FAA2}',
    // Rope red to ledger navy, the knot's two colours. White text holds
    // 8.2:1 and 14.5:1.
    color: '#9b1c1c',
    color2: '#13294b',
    dropped: '2026-10-05',
    tagline: 'Any bank statement PDF to a clean CSV - proven to tie out to the penny.',
    blurb: 'For bookkeepers and small businesses who re-key statements. Drop in any bank or card statement PDF (or photos of it) and Tieout reads every row, then proves it against the statement\u2019s own arithmetic - opening plus every row equals closing, the running balance row by row - and names the exact row that was misread, with the fix. Edit any cell, re-read one page, check a CSV you already have for free, and export CSV, QuickBooks Online, Xero or OFX. Statements are read once and not kept.',
    features: ['Any bank\u2019s PDF or photos, read by AI', 'Proven to tie out - the wrong row named', 'Fix in one tap, or re-read one page', 'CSV, QuickBooks, Xero or OFX, months merged'],
    audience: 'Bookkeepers, accountants and small-business owners',
    status: 'testing',
  },
  {
    slug: 'shelflife',
    name: 'Shelf Life',
    emoji: '\u{1F96C}',
    // Leaf green to tomato. White text holds 6.4:1 and 7.3:1.
    color: '#2f6b3a',
    color2: '#9a3412',
    dropped: '2026-10-06',
    tagline: 'Eat what\u2019s about to go off first - and stop binning food.',
    blurb: 'For households, couples and roommates who keep finding the spinach has turned. Shelf Life sorts your fridge, freezer and pantry by what needs eating - past its date, today, tomorrow, this week - ranks forty-odd simple recipes by how much of it they use up, and keeps score: eaten vs binned, money rescued, your no-waste streak, and what you keep binning. Add food in taps from 150 everyday foods, or snap the fridge or a receipt. Share one kitchen with the household by code, no account.',
    features: ['Eat-first board: today, tomorrow, this week', 'Tonight: recipes that use what\u2019s going off', 'Saved: eaten vs binned, streaks, money rescued', '150 foods in taps, or snap the fridge with AI'],
    audience: 'Households, couples and roommates who share a fridge',
    status: 'testing',
  },
  {
    slug: 'burnrate',
    name: 'Burnrate',
    emoji: '\u{1F525}',
    // Ember orange to night indigo. White text holds 7.3:1 and 11.4:1.
    color: '#9a3412',
    color2: '#312e81',
    dropped: '2026-10-07',
    tagline: 'See where your coding agent\u2019s tokens go - and cut the waste.',
    blurb: 'For engineering leads, founders and developers paying for Claude Code. Drop in your ~/.claude/projects folder - read on your device, never uploaded - and Burnrate prices every turn at list prices: by day, project, model, session and person, subagents apart, with a projected month. Then it finds the waste - caches gone cold, files re-read, giant test logs, bloated sessions, loops, big models on small turns, subagents duplicating each other - each with dollars attached and a fix to paste into CLAUDE.md. Compare the team, export Markdown, CSV or a summary card, and let AI write your fixes from the numbers alone.',
    features: ['Transcripts read on your device, never uploaded', 'Seven waste patterns, each with dollars and a fix', 'Team view with a seat-cost line, by day and person', 'Markdown, CSV and a share card; AI writes your CLAUDE.md fixes'],
    audience: 'Engineering leaders, founders and developers paying for coding agents',
    status: 'testing',
  },
  {
    slug: 'pickup',
    name: 'Pickup',
    emoji: '\u{1F3C0}',
    // Court orange to navy. White text holds 5.2:1 and 10.4:1.
    color: '#c2410c',
    color2: '#1e3a8a',
    dropped: '2026-10-08',
    tagline: 'Who\u2019s in, fair teams, and who owes for the court.',
    blurb: 'For anyone who runs a weekly pickup game - basketball, five-a-side, volleyball, pickleball, ultimate, padel - out of a group chat. Everyone taps In, Maybe or Out from a link, no app and no account; past the cap there\u2019s a waitlist, and when someone drops the next one\u2019s in. One tap makes even teams by skill, positions and who should play apart, results build a season with streaks and a Player of the Week vote, and the court cost is split among who actually played, with Paid ticks and a reminder ready to paste. Paste the group chat and Pickup reads the replies for you.',
    features: ['In / Maybe / Out with a cap and a waitlist', 'Fair teams in one tap, reshuffle for a new split', 'Season standings, streaks, Player of the Week', 'Court money split among who played, no chasing'],
    audience: 'Anyone who organises a weekly pickup game or rec group',
    status: 'testing',
  },
  {
    slug: 'parity',
    name: 'Parity',
    emoji: '\u2696\uFE0F',
    // Deep teal to slate night. White text holds 6.8:1 and 12.2:1.
    color: '#0b6474',
    color2: '#0b3b45',
    dropped: '2026-10-09',
    tagline: 'Prove the migrated data matches - without it leaving your machine.',
    blurb: 'For data engineers, platform leads and DBAs moving a table between schemas or systems where the data can\u2019t go to a cloud diff tool. Drop the table before and after - CSV, TSV or JSON Lines, up to about 1 GB each, read on your device and never uploaded. Parity pairs the columns, learns the rules from rows that share a key (trim, cents to dollars, date formats, code tables) and names every missing, duplicated or changed row with its key and what happened to it - truncated, shifted by hours, null turned empty. Aggregates side by side, a sign-off report in HTML, Markdown or JSON, and fingerprints for two machines that can\u2019t share data at all.',
    features: ['Read on your device, works with the network off', 'Columns mapped and rules learned, no code', 'Every problem named, with keys and before \u2192 after', 'Fingerprints compare two air-gapped machines'],
    audience: 'Data engineers, platform leads and DBAs running migrations',
    status: 'testing',
  },
  {
    slug: 'sprout',
    name: 'Sprout',
    emoji: '\u{1F331}',
    // Leaf green to watering-can blue. White text holds 6.5:1 and 8.5:1.
    color: '#2d6a3e',
    color2: '#0d4f86',
    dropped: '2026-10-10',
    tagline: 'Know which plants need you today - and hand them to a plant-sitter in one link.',
    blurb: 'For anyone with houseplants, from one pothos to a jungle, who waters on vibes, drowns some and forgets others, and panics before a trip. Pick from 89 common plants and Sprout sorts them every morning - thirsty today, check the soil, coming up, happy - learns each plant\u2019s real pace from every \u201cNot yet\u201d, stretches the gaps in winter, warns when one sits in the wrong light, and keeps a streak, a history and a photo diary. Going away? One link gives your sitter a day-by-day list to tick off, and the plan lives in the link itself - nothing stored on a server. Not sure what it is, or why it\u2019s yellowing? Snap it and AI takes a look.',
    features: ['Today board: thirsty, check soil, coming up, happy', 'Learns each plant\u2019s pace, longer in winter', 'Plant-sitter link: a day-by-day list, no app, no server', '89 plants with care and pet safety; AI reads a photo'],
    audience: 'Anyone with houseplants - especially the ones who travel',
    status: 'testing',
  },
  {
    slug: 'lanes',
    name: 'Lanes',
    emoji: '\u{1F6A6}',
    // Lane teal to night asphalt. White text holds 6.1:1 and 16.5:1.
    color: '#0b6e64',
    color2: '#15202b',
    dropped: '2026-10-11',
    tagline: 'Run coding agents in parallel without them stepping on each other.',
    blurb: 'For developers and engineering leads running several coding agents at once - Claude Code, Codex, Cursor - or several people on parallel branches. Copy one command, run it in your repo, and Lanes reads every branch\u2019s changes on your device (nothing is uploaded) and shows what will collide before you merge: the same lines changed twice, lockfiles, two migrations numbered 0042, version bumps, the same helper written twice - then the merge order that needs the fewest rebases, with the commands. Starting fresh? Plan a lane per agent from your real file tree, with rules for shared files, reserved migration numbers and a brief for each agent - or let AI split the tasks from your file paths alone.',
    features: ['Diffs read on your device, never uploaded', 'Collisions by line, lockfiles, migrations, duplicate helpers', 'A merge order with the fewest rebases, and the commands', 'Lanes and a brief per agent; AI splits tasks from paths only'],
    audience: 'Developers and engineering leads running coding agents in parallel',
    status: 'testing',
  },
  {
    slug: 'glovebox',
    name: 'Glovebox',
    emoji: '\u{1F9E4}',
    // Dashboard blue to night dash. White text holds 8.1:1 and 15.6:1.
    color: '#1d4f91',
    color2: '#1b2433',
    dropped: '2026-10-12',
    tagline: 'Know what your car needs next - and what that warning light means.',
    blurb: 'For any driver whose only record is the oil-change sticker, who can\u2019t remember when the tyres were rotated, panics at an orange light on the dash, and has nothing to show a buyer. Tell Glovebox your car and the odometer, and it builds a maintenance plan - oil, tyres, brakes, filters, battery, renewals; no oil changes on an EV - then sorts what\u2019s due into overdue, due soon, coming up and all good, by miles or months, whichever comes first, projected from how far you actually drive. Pick a warning light by colour and shape for what it means and what to do - red always says stop safely. Log services and costs, keep receipt photos on your phone, and hand a buyer a tidy service history in one link that nothing on a server ever sees. AI reads a dashboard or receipt photo if you want.',
    features: ['What\u2019s due: miles or months, whichever comes first', '42 warning lights by colour and shape, free', 'Service log, costs and cost per mile on your phone', 'A buyer\u2019s service history in one link; AI reads photos'],
    audience: 'Any driver - especially before a road trip, or when it\u2019s time to sell',
    status: 'testing',
  },
  {
    slug: 'triage',
    name: 'Triage',
    emoji: '\u{1FA7A}',
    // Triage crimson to night slate. White text holds 8.0:1 and 16.1:1.
    color: '#9b1c3a',
    color2: '#1b2130',
    dropped: '2026-10-13',
    tagline: 'Review the giant AI-written PR in the order that matters - and skim the rest with a clear conscience.',
    blurb: 'For engineering leads and reviewers whose coding agents now open 3,000-line pull requests several times a day. Paste the diff, or run one command - Triage reads it on your device (nothing is uploaded) and sorts the real changes from the renames, reformatting, lockfile churn, snapshots and generated code. What\u2019s left is ranked by what it touches - permission checks, migrations, routes with no test, config defaults, new dependencies, secrets and hidden characters - with why and what to look for. You get a review plan with a time estimate, the one check that makes skimming each group safe, a split into smaller stacked PRs with the git commands and a comment for the author, and a report for the PR. AI explains one hunk if you ask, after you see exactly what it would send.',
    features: ['Diffs read on your device, never uploaded', 'Mechanical vs meaningful, line by line, conservatively', 'A risk-ordered review plan with checklists and checks', 'Split it into stacked PRs, with the commands'],
    audience: 'Engineering leads and reviewers facing large AI-written pull requests',
    status: 'testing',
  },
  {
    slug: 'settle',
    name: 'Settle',
    emoji: '\u{1F91D}',
    // Settle violet to deep berry. White text holds 7.1:1 and 7.9:1.
    color: '#6d28d9',
    color2: '#9d174d',
    dropped: '2026-10-14',
    tagline: 'Where are we eating? Settle it in a minute.',
    blurb: 'For friends, couples, families and housemates stuck in the group-chat loop of \u201cI don\u2019t mind, what do you want?\u201d - dinner, a takeaway, a movie, the weekend plan, a holiday spot. Ask once, pick options or a ready-made deck, and drop one link in the chat: everyone swipes Yes, No or Love on their own phone, no app and no account, and nobody sees anyone\u2019s votes until the reveal. The first thing everyone said yes to is the match; a tie spins a wheel that lands the same on every phone. Rank-a-top-3 mode runs ranked choice and explains every round, everyone gets one veto, and AI can fill the deck with ideas.',
    features: ['Everyone swipes Yes, No or Love - no app, no account', 'It\u2019s a match: the first thing everyone said yes to', 'Ranked choice with every round in words, one veto each', 'Built-in decks for dinner, movies, date night and more'],
    audience: 'Friends, couples and families who can\u2019t decide where to eat',
    status: 'testing',
  },
  {
    slug: 'zoned',
    name: 'Zoned',
    emoji: '\u{1F6A7}',
    // Hazard orange to night slate. White text holds 6.3:1 and 15.6:1.
    color: '#a3420c',
    color2: '#1c2433',
    dropped: '2026-10-15',
    tagline: 'Find the building and fridge controllers on your till network - and fence them off.',
    blurb: 'For IT directors and single-site IT generalists at grocers, convenience stores, restaurants, clinics and small offices, where the HVAC or refrigeration contractor plugged their controllers - and often a cellular modem - into the same flat network as the tills, the office PCs and the guest Wi-Fi. Bring a scan you already ran (nmap, an ARP table or the router\u2019s DHCP list): Zoned reads it on your device - it never scans anything and nothing is uploaded - and names every device with why it thinks so, from the maker names, ports and banners. You get the findings in plain words, six zones with every device placed, default-deny firewall rules, steps for UniFi, Meraki, pfSense and FortiGate, a checklist and a letter for the contractor, and a report. AI suggests what the unknowns are if you ask, after you see exactly what it would send - never an address.',
    features: ['Scans read on your device; Zoned never scans anything', 'Refrigeration, HVAC and remote-access boxes found, with why', 'Six zones, every device placed, default-deny firewall rules', 'A contractor checklist and letter with the exact ports'],
    audience: 'Store and small-office IT people with a contractor\u2019s controllers on the till network',
    status: 'testing',
  },
  {
    slug: 'jars',
    name: 'Jars',
    emoji: '\u{1FAD9}',
    // Jar purple to berry. White text holds 8.4:1 and 7.2:1.
    color: '#5b2fb3',
    color2: '#a3215e',
    dropped: '2026-10-16',
    tagline: 'Pocket money in three jars - spend, save, give - and watch the savings grow.',
    blurb: 'For parents of kids about 5 to 12 who want to teach money with the pocket money they already give - but whose system is coins in a drawer, an IOU they forget, and a kid who can\u2019t tell how long until the LEGO set. Set each child\u2019s pocket money, payday and split, and payday runs itself: open Jars and the money drops into three jars a kid can tap, missed weeks caught up, never twice. Goals show \u201cabout 6 more paydays\u201d, optional Bank of Mum & Dad interest makes saving visible, and a grown-up PIN guards anything that adds money or dips into Save. Grandparents get a read-only link and can send back a gift note. Everything stays on your phone: no account, no AI, nothing uploaded.',
    features: ['Payday runs itself - split three ways, never paid twice', 'Goals counted in paydays, with a celebration when reached', 'Bank of Mum & Dad interest, with a with-vs-without chart', 'A grandparents\u2019 link and gift notes - no account, no server'],
    audience: 'Parents of kids about 5 to 12 who give pocket money',
    status: 'testing',
  },
  {
    slug: 'sniff',
    name: 'Sniff',
    emoji: '\u{1F43D}',
    // Indigo to magenta. White text holds 9.2:1 and 7.1:1.
    color: '#4b2bb0',
    color2: '#a21f6b',
    dropped: '2026-10-17',
    tagline: 'Before you install that app, see where it could send your data.',
    blurb: 'For IT generalists, security-minded power users and small-business owners about to install a browser extension, an npm or PyPI package, a repo, or an AI-built tool from one person. Drop a folder, a .zip, a .crx or a .tgz, or paste code - Sniff reads it on your device (nothing is uploaded) and shows what it could read (cookies, keys, env vars, the clipboard, ~/.ssh and .npmrc, browser passwords, wallets) joined to where it could send each one, risky destinations named - a Discord webhook, a raw IP, a tunnel. It flags the hiding (base64, eval, packed code, a date gate), the postinstall scripts that run before you use it, and every extension permission in plain words. Static reading, not proof - it finds what the code could do. Built-in samples, good and bad, and AI can weigh in on one finding after you see the exact lines it would send.',
    features: ['Read on your device - a folder, .zip, .crx, .tgz or pasted code, never uploaded', 'A data map: what it reads → how it leaves → where, risky hosts first', 'Hiding, install-time scripts and extension permissions, in plain words', 'A made-up sample to try; AI explains a finding from only the lines you confirm'],
    audience: 'IT generalists, power users and owners vetting a single-contributor or AI-built app',
    status: 'testing',
  },
  {
    slug: 'boomerang',
    name: 'Boomerang',
    emoji: '\u{1FA83}',
    // Boomerang teal to burnt orange. White text holds 6.3:1 and 7.3:1.
    color: '#0f6b66',
    color2: '#9a3412',
    dropped: '2026-10-18',
    tagline: 'Lend it. Get it back.',
    blurb: 'For anyone with friends, family, roommates or neighbours who has lent a drill, a book, a jacket, a dish or a board game and can\u2019t remember who has it - and finds asking for it back awkward. Add a loan in seconds (the emoji picks itself, a photo stays on your phone) and your shelf sorts itself into out now, due soon, overdue and back home, with a little personality: \u201cYour ladder has been on holiday for 94 days\u201d, your return rate and your most reliable borrower. Send them a receipt link they confirm with one tap - no app, no account - and later tap \u201cI\u2019ve given it back\u201d while you tap \u201cIt\u2019s back\u201d. When it\u2019s overdue, slide a tone dial from Polite to Legal-ish for a ready-to-send nudge. Free and no account; sign in to have your shelf on every phone, and AI can write a custom nudge.',
    features: ['Lent and borrowed in seconds, sorted by what\u2019s overdue', 'A receipt link your friend confirms - no app, no account', 'Nudges from Polite to Legal-ish, ready to send', 'Stats with personality and a celebration when it comes back'],
    audience: 'Anyone with friends, family, roommates or neighbours',
    status: 'testing',
  },
  {
    slug: 'drill',
    name: 'Drill',
    emoji: '\u{1F6A8}',
    // Alarm red to night navy. White text holds 6.5:1 and 14.3:1.
    color: '#b4232a',
    color2: '#1e2a44',
    dropped: '2026-10-19',
    tagline: 'Rehearse the bad day before it happens.',
    blurb: 'For owners and managers of small businesses - 5 to 200 people - and whoever would be on the call: the IT person, the office manager, finance. Most have no incident plan and have never rehearsed one, yet insurers and auditors ask whether you have run a tabletop exercise, and consultants charge thousands to run one. Drill runs it for you: ransomware on a Monday, a leaked customer list, the payroll email that wasn’t from the CEO, an AI agent that emailed the wrong people, the website down on launch day. Timed injects land on a role, everyone votes from their own phone - no app, no account - the facilitator locks the call, and the story branches on what you chose. You leave with a readiness score per area, the three gaps to fix, an action list with owners and the timeline, as Markdown or a printable page. Try a 5-minute drill solo first; AI can write a scenario around your own business and tools.',
    features: ['A 5-minute drill, solo, no setup', 'Run it as a room: everyone joins by code on their own phone', 'Branching injects to each role, votes, a decision clock', 'An after-action report you can hand your insurer'],
    audience: 'Owners, managers and the IT person at small businesses (5-200 people)',
    status: 'testing',
  },
  {
    slug: 'duly',
    name: 'Duly',
    emoji: '\u{1F4C5}',
    // On-time green to calendar indigo. White text holds 6.5:1 and 10.0:1.
    color: '#0b6b4f',
    color2: '#2b3a8f',
    dropped: '2026-10-20',
    tagline: 'Every bill on time - without paying them yourself.',
    blurb: 'For anyone running a household\u2019s bills who would love to never pay one by hand again. The safe version of that is every bill on its provider\u2019s own AutoPay - and something that watches them and only speaks up when one is wrong, late, new or not on AutoPay. Add a bill in seconds (who it\u2019s from, about how much, the due day - monthly, every few months, yearly or per statement) and Duly scores your AutoPay health with the steps to switch the rest on (statement balance, not the minimum; from checking; keep a buffer), draws the month with what is paid and still to come, flags an amount 20% over its usual, and puts every due date in your own calendar with a reminder. Duly never pays a bill, never signs in to a bank, card or utility, and never holds a password or an account number - it refuses them. Free and no account; sign in to have your bills on every phone, and AI can read a pasted bill or a photo of one.',
    features: ['A sample household to try in one tap', 'AutoPay health, with the steps to turn on the rest', 'The month: paid, due soon, late - and \u201chigher than usual\u201d', 'Every due date in your own calendar (.ics), with a reminder'],
    audience: 'Anyone running a household\u2019s bills',
    status: 'testing',
  },
  {
    slug: 'rota',
    name: 'Rota',
    emoji: '\u{1F5D3}\u{FE0F}',
    // Shift teal to rota plum. White text holds 7.1:1 and 9.9:1.
    color: '#0e6170',
    color2: '#5b2a86',
    dropped: '2026-10-21',
    tagline: 'Next week\u2019s shifts, fair and filled - without the group-chat chaos.',
    blurb: 'For managers of small hourly teams - cafes, bars, restaurants, shops and clinic front desks, 4 to 30 people - who build the week by hand in a spreadsheet, collect availability by text and lose track of swaps in a group chat nobody can follow. Set up the week\u2019s shifts from a template or last week, and share one link: each person taps their name on their own phone - no app, no account - and marks can, prefer not or can\u2019t, with hours if they have them. Fill the gaps builds the week without ever breaking a can\u2019t, a role, an overlap, the rest between a close and an open, or anyone\u2019s max hours; it spreads closes and weekends across the month, moves people toward the hours they asked for, explains every placement and says plainly what it couldn\u2019t fill and why. A fairness panel shows who has been short-changed over four weeks. Publish, and everyone gets their shifts with Add to calendar, offers swaps to the teammates the rules allow, and you approve. AI can read the availability texts they already sent you.',
    features: ['One link: staff mark availability on their own phones', 'Fill the gaps - every rule kept, every placement explained', 'A fairness panel over four weeks: hours, closes, weekends', 'Swaps only to eligible teammates, with Add to calendar'],
    audience: 'Managers of small hourly teams: cafes, bars, restaurants, shops and front desks',
    status: 'testing',
  },
  {
    slug: 'kindly',
    name: 'Kindly',
    emoji: '\u{1F381}',
    // Ribbon raspberry to gift-box plum. White text holds 7.2:1 and 9.9:1.
    color: '#a3214a',
    color2: '#5b2a86',
    dropped: '2026-10-22',
    tagline: 'Never miss the people who matter - and always know what to give.',
    blurb: 'For anyone with friends and family whose birthdays and anniversaries slip by, whose gift ideas heard in July are gone by December, and who has a nagging feeling they gave the same scarf last year. Add the people and their dates - birthdays with or without the year, anniversaries, a dog’s gotcha day, Feb 29 kept on the 28th or the 1st - and Coming up counts down the next 60 days, flags the milestones (“turns 40”, the silver anniversary) and nudges you at each person’s lead time with “order by Oct 26 to arrive”. Save an idea with one tap the moment you hear it, mark it bought and given, and Kindly keeps what you gave each year and warns you before you repeat it, with a budget per occasion and what you have spent so far. Send someone a wishlist link - no app, no account, it shows only their first name and a box - and their ideas land on your list marked “from them”. Every date goes into your own calendar as a yearly event with a reminder. Free and on your phone with no account; sign in to sync, and AI can suggest five ideas from their notes - never told their name.',
    features: ['Coming up: countdowns, milestones and “order by” nudges', 'Gift ideas all year, with a “given before” warning', 'A wishlist link they fill in - no app, no account', 'Every date in your own calendar (.ics), with a reminder'],
    audience: 'Anyone with friends and family',
    status: 'testing',
  },
  {
    slug: 'firstday',
    name: 'Firstday',
    emoji: '\u{1F44B}',
    // Sunrise rust to welcome indigo. White text holds 6.1:1 and 7.9:1.
    color: '#a8401a',
    color2: '#4338ca',
    dropped: '2026-10-23',
    tagline: 'A new hire\u2019s first week, planned in ten minutes - and nobody forgets the laptop.',
    blurb: 'For owners and managers of small businesses - 5 to 100 people, no HR team - hiring their next person. A new hire\u2019s first day is usually improvised: no laptop, no logins, nobody told the team, no plan - and people decide in the first week whether they\u2019ll stay. Pick a template (front of house, office, trades, remote or part-time), add their first name and start date, and Firstday lays out the whole thing: what to order and set up before day 1, day 1 hour by hour, days 2 to 5, and check-ins at 30, 60 and 90 days - every task with an owner and a due date counted in business days, skipping weekends and your holidays. A readiness meter says \u201c7 of 9 done - laptop not ordered, 3 days to go\u201d and calls out anything overdue. Send three links - no app, no account: the new hire gets a warm welcome page (where to go, when, who to ask for, what to bring, the week, their to-dos), the buddy and IT/admin see only their own tasks, and everyone can add theirs to a calendar. On day 5, 30, 60 and 90 the new hire answers three short questions on their link. First names and tasks only - salaries, bank and ID numbers are refused. Free with no account; sign in and AI can tailor a plan to your role and business.',
    features: ['A whole first week from a template, dated in business days', 'A readiness meter: \u201c7 of 9 done - laptop not ordered\u201d', 'A welcome page for the new hire; the buddy sees only their tasks', 'Check-ins at day 5, 30, 60 and 90 - and AI can tailor the plan'],
    audience: 'Owners and managers of small businesses (5-100 people) with no HR team',
    status: 'testing',
  },
  {
    slug: 'pawlog',
    name: 'Pawlog',
    emoji: '\u{1F43E}',
    // Collar teal to biscuit brown. White text holds 6.4:1 and 8.4:1.
    color: '#0d6b5a',
    color2: '#7a3d12',
    dropped: '2026-10-24',
    tagline: 'Fed? Walked? Meds given? The whole house knows.',
    blurb: 'For households with a pet and more than one person - partners, families, flatmates - and the sitters and dog walkers who step in. \u201cDid anyone feed the dog?\u201d gets asked every day, so the dog is fed twice or not at all, a dose of medicine is missed, and the booster date is on a card in a drawer. Pawlog gives each pet a routine from its kind - a dog\u2019s breakfast, dinner and two walks, a cat\u2019s meals and litter, a tank\u2019s weekly water change - each with a time window, and a Today board where one tap marks it done: \u201cFed by Sam 7:42am\u201d. Tap it again and Pawlog asks \u201cAlready fed by Sam at 7:42 - do it again?\u201d, the same for a medicine dose. Overdue jobs glow, and a tick can be undone for two minutes. Share one link and everyone at home opens the board on their own phone - no app, no account - picks their name and sees it update; make a sitter link that closes the day you\u2019re back and shows the pets, the routine, your notes and the vet\u2019s number. Medicine courses with an end date, vaccinations and flea and worm treatments with due dates and calendar reminders, a weight chart, and a week view (\u201cwalked 13 of 14 times\u201d) with streaks and a gentle who-did-what. Free with no account; sign in to keep your household on every phone, and AI can read a photo of the vet\u2019s paperwork - never storing your address or account numbers.',
    features: ['One tap: \u201cFed by Sam 7:42am\u201d - and a guard against feeding twice', 'One household link, and a sitter link that closes on its own', 'Medicines, vaccinations and flea treatments, with calendar reminders', 'The week: \u201cwalked 13 of 14 times\u201d, streaks and who did what'],
    audience: 'Households with pets, flatmates, pet sitters and dog walkers',
    status: 'testing',
  },
  {
    slug: 'duohunt',
    name: 'Duo Hunt',
    emoji: '\u{1F4F1}',
    // Indigo to deep teal. White text holds 7.0:1 and 5.4:1.
    color: '#3b3fc4',
    color2: '#0e7490',
    dropped: '2026-10-24',
    tagline: 'Find an iPhone Duo near you - Apple, Best Buy and the carriers in one place.',
    blurb: 'Built on Erik’s own ask, the day after Apple’s first foldable went on sale and sold out to January. Apple’s online dates slipped to 2027, stores get a handful a day, and Best Buy, AT&T, Verizon and T-Mobile each have their own allocation - so finding one means five websites and a lot of refreshing. Pick the storage, colour and carrier and add your ZIP. Apple turns away stock checks from servers, so Duo Hunt doesn’t pretend: one tap opens Apple’s own page for your exact model, where Check availability is one more, and “Check from my iPhone” hands you a Shortcut, filled in for your model and ZIP, that asks Apple for pickup from your phone - on a schedule if you like. Best Buy is checked live, online and in store, once it’s connected, and Watch re-checks it every five minutes while the tab stays open. The carriers have no public stock check and block bots, so Duo Hunt never asks them anything: one tap opens each carrier’s iPhone Duo page or store finder, and you mark what you saw so you know when you last looked. Free, no account, no AI - your ZIP stays on your phone.',
    features: ['Apple’s page for your model, plus an iPhone Shortcut that checks pickup', 'Best Buy online and in-store stock, side by side', 'One-tap links to AT&T, Verizon and T-Mobile - and when you last looked', 'Watch Best Buy on this tab: re-checks every 5 minutes and alerts you'],
    audience: 'Anyone hunting for an iPhone Duo in the US',
    status: 'testing',
  },
  {
    slug: 'proof',
    name: 'Proof',
    emoji: '\u{1F575}\u{FE0F}',
    // Receipt green to ink blue. White text holds 7.3:1 and 8.6:1.
    color: '#14633f',
    color2: '#1f4f78',
    dropped: '2026-10-25',
    tagline: 'Did the agent actually do it? Check its claims against its own receipts.',
    blurb: 'For engineers and leads running coding and ops agents - Claude Code, Codex, Cursor-style or their own tool-calling agent - who get a confident “Done! All tests pass” and need to know whether it is true before they merge. Built for a problem Friction keeps hearing: no way to tell whether an agent run actually did what it was asked. Drop the run - a Claude Code transcript, a messages export, a tool log, or the terminal output pasted - and Proof reads it on your device (nothing is uploaded), pulls every claim out of the agent’s summary and matches each one to the run’s own receipts: did a test run after the last edit, and what did it say; which files really changed; which errors it walked past; did that PR or deploy ever happen. Each claim is Backed, Partly, No evidence or Contradicted, with the exact steps and lines. It flags the tricks - a failing test skipped, a weakened assertion, an empty catch, a failure hidden with || true, a mock of the thing under test, a hard-coded expected value - and ends with a trust score, its reasons and the three things to check before merging, ready to paste into the PR. Add your own acceptance criteria and it checks those too; signed in, AI can give a second opinion on just the snippets you confirm.',
    features: ['Every claim matched to the run’s own receipts, step by step', 'Catches skipped tests, stale test runs, swallowed errors and scope creep', 'Your acceptance criteria checked too - plus an AI second opinion', 'A trust score and what to check, ready to paste into the PR'],
    audience: 'Engineers and leads running coding or ops agents',
    status: 'testing',
  },
  {
    slug: 'rep',
    name: 'Rep',
    emoji: '\u{1F3CB}\u{FE0F}',
    // Bumper-plate blue to plate red. White text holds 6.7:1 and 6.5:1.
    color: '#1d4ed8',
    color2: '#b91c1c',
    dropped: '2026-10-26',
    tagline: 'Lift, log, beat last time.',
    blurb: 'For anyone lifting at a gym or at home, beginner to intermediate, whose numbers live in a notes app or nowhere - so they guess what to put on the bar, rest too long or too short, and never see their progress. Rep puts last time’s sets greyed beside every set, with one rule for each lift: all reps done - try 82.5 kg; missed reps - stay; a third miss in a row - deload to 72.5 kg. Log a set with one thumb (big steppers, “same as last set” in one tap, an RPE if you track it), and the rest timer starts by itself, buzzes at zero and survives a locked screen. The plate calculator loads the bar in kg or lb from the plates you own - and gives the nearest weight below and above when yours can’t be made. PRs land as they happen (heaviest, most reps at a weight, estimated 1RM, volume), with an e1RM chart per lift, sets per muscle each week and a streak of weeks you hit your goal. Three starter routines, labelled as general templates; try a sample month first. Free, offline, no account; sign in to sync, and AI can plan your next four weeks from your numbers - never your name or notes.',
    features: ['Last time’s sets beside every set, and what to try next', 'One-thumb logging and a rest timer that survives a locked screen', 'A plate calculator in kg or lb - and the nearest weight when it can’t be made', 'PRs as they happen, e1RM charts, sets per muscle and a weekly streak'],
    audience: 'Anyone strength training at a gym or at home, beginner to intermediate',
    status: 'testing',
  },
  {
    slug: 'canon',
    name: 'Canon',
    emoji: '\u{1F4CF}',
    // Ledger indigo to ink teal. White text holds 10.4:1 and 5.5:1.
    color: '#3730a3',
    color2: '#0f766e',
    dropped: '2026-10-27',
    tagline: 'One definition of every metric - and a check on every AI answer that uses it.',
    blurb: 'For analytics and BI owners and data-savvy operators at small and mid-size companies whose teams now ask an AI for numbers - \u201crevenue last quarter\u201d - and get confident SQL that quietly counts refunds, test accounts or the wrong date. Built for a problem Friction keeps hearing: AI-written dashboards giving wrong answers without a maintained semantic layer. Write each metric down once: its other names, the measure, the filters that always apply, the date column and its time zone, the grain and what it can be split by, plus your tables and which ones fan out. Then paste the question and the SQL an AI (or a person) wrote, and Canon checks it on your device - nothing uploaded: does it sum the right column, keep out refunds and test orders (in any equivalent form, = false or NOT is_test), date by paid_at in New York time, cut off the last day with BETWEEN, count an order once per line after a join, use AVG where the canon divides, or group by something the metric does not allow. Each check is Matches, Missing, Different or Can\u2019t tell, with the SQL line and the definition side by side, one verdict line - \u201c2 problems: refunds included, test orders included\u201d - and a fix shown as a diff where it is safe. Export the canon as a Markdown glossary for your AI tool, dbt-style YAML or JSON, or share a read-only link with your team. Try it on a made-up coffee shop; sign in to sync, and AI can draft definitions from your schema or explain an answer in plain words.',
    features: ['One written definition of every metric - measure, filters, date, time zone, grain', 'Paste the question and the SQL: each check side by side with the canon', 'Catches refunds, test rows, the wrong date, BETWEEN and join double counting - with a fix', 'Export for your AI tool (Markdown, dbt-style YAML, JSON) or share a read-only link'],
    audience: 'Analytics and BI owners and data-savvy operators at small and mid-size companies',
    status: 'testing',
  },
  {
    slug: 'tada',
    name: 'Tada',
    emoji: '\u{1F389}',
    // Sunrise orange to bedtime violet. White text holds 5.2:1 and 11.0:1.
    color: '#c2410c',
    color2: '#4c1d95',
    dropped: '2026-10-28',
    tagline: 'Routines your kids tap through - out the door on time, into bed without the battle.',
    blurb: 'For parents and carers of children about 3 to 10, twice a day: the school-morning scramble and the bedtime battle, where the paper chart on the fridge has stopped working. Tada turns a routine into one big picture and one big Done! button at a time - pajamas on, brush your teeth, story time - with a gentle ring timer that never buzzes and never turns red (past time it just says “take your time”), a soft chime, read-aloud for children who don’t read yet, and a sticker at the end. Pick morning or bedtime, a name and an age, and when lights go out or the bus comes: ready-made steps for that age appear with the start time worked back for you - “Start by 7:05 PM”. The parent view shows each child at a glance (“Maya: 4 of 6 - on track for 8:05”), with an editor for steps, pictures, minutes, order and days, a sticker book with a gentle streak, a fridge chart to print and a weekly “Start bedtime” in your calendar. Up to four children, side by side on a tablet. The clocks go back on Sunday: Tada spots the change itself and offers to ease bedtime 15 minutes a day over the four days before. Free, offline, nothing leaves the device; sign in to share it between your phone and the family tablet, and AI can build a routine from one sentence or turn a step into a game - never told your child’s name.',
    features: ['One step at a time: a big picture, a big Done!, a sticker at the end', '“Start by 7:05 PM” worked back from lights-out or the school bus', 'Clocks changing? Bedtime eased 15 minutes a day, then put back', 'Up to four children, side by side on a tablet - plus a fridge chart and a calendar reminder'],
    audience: 'Parents and carers of children about 3 to 10',
    status: 'testing',
  },
  {
    slug: 'stray',
    name: 'Stray',
    emoji: '\u{1F9ED}',
    // Deep harbour blue to copper, a compass's two colours. White text holds 8.9:1 and 7.3:1.
    color: '#0b4f6c',
    color2: '#9a3412',
    dropped: '2026-10-29',
    tagline: 'Every stray payment home to the right account - with the reason it belongs there.',
    blurb: 'For loan servicing and cash-application teams at credit unions, community banks and auto and consumer lenders - and anyone whose customers pay without the right reference: property managers, schools, clubs, B2B receivables. Built for a problem Friction keeps hearing: payments that can’t be matched to a loan account, held in suspense while the borrower thinks they paid. Load the suspense list and the account list (CSV or TSV, any columns - Stray guesses which is which and you check it), and Stray reads them on your device - nothing is uploaded - and scores every payment against every account: the account number exact, with leading zeros or dashes, one digit wrong or two digits swapped; the number hiding in the memo; the payer’s name in any order, by initial or nickname (“OKAFOR WM” is William Okafor), the co-borrower, a business paying for its owner; the amount as the scheduled payment, the past due, a late fee on top, two months at once or the payoff; and one check covering a household’s two loans, proposed as a split. Each payment is Match, Check, Split, Two possible or No match, with the reasons side by side: “Name matches; amount is the scheduled $412.37; account 104452 has two digits swapped from 104425”. A person accepts every one - J/K and A on a desktop, one thumb on a phone - while a meter fills and an ageing strip shows what has sat past your policy’s limit. Export a posting file for your servicing system, a research list and the day’s summary. Try it on a made-up credit union; sign in to keep your column layouts, and AI can draft the “which account is this for?” letter - told only the kind of letter, never a name or an amount.',
    features: ['Account numbers a digit off or swapped, and the number hiding in the memo', 'Names in any order, initials, nicknames, co-borrowers and households', 'Match, Check, Split, Two possible or No match - with the reasons side by side', 'Read on your device, accepted one by one, exported as a posting file'],
    audience: 'Loan servicing and cash-application teams at credit unions, banks and lenders',
    status: 'testing',
  },
  {
    slug: 'sorted',
    name: 'Sorted',
    emoji: '\u{1F9FA}',
    // Fresh-start green to donation plum. White text holds 6.5:1 and 8.0:1.
    color: '#0f6b52',
    color2: '#7a2f8f',
    dropped: '2026-10-30',
    tagline: 'Keep, sell, donate or toss - one swipe at a time. Watch the clutter go and the cash add up.',
    blurb: 'For anyone clearing out a closet, a garage, a kid’s outgrown clothes and toys, or a whole home before a move - where it stalls on two things: deciding about every single thing, and the piles that never leave the house (the sell pile nobody lists, the donate bag that rides in the car boot for a month). Sorted makes the decision fast and playful: one big card at a time, swipe right to keep, left to toss, up to sell, down to donate, or tap Maybe - with buttons, arrow keys and Undo for anyone who would rather not swipe. Start a 10-minute sprint in one room (the clock pauses, never beeps), add things by name with a picture picked for you or by photo, and get a recap: “12 things in 10 minutes - 5 to donate, 3 to sell (about $85), 3 to toss, 1 kept”. Then each pile has somewhere to go: listing text in one tap, asking prices and a 15% drop after a week listed, money made; bags ticked off as they are dropped off, with your own estimated values for your records; plain hints for the toss pile; and a Maybe box that comes back in 30 days, with a calendar reminder. Before anything goes, send friends an “Up for grabs” link - they claim what they want with a first name, no account, first come first served. A tally by week and by room, a gentle streak, and a recap image to share. Try a made-up closet first; it is free and stays on your phone. Sign in to make a link, and AI can estimate what something could sell for from its photo.',
    features: ['One swipe per thing: keep, toss, sell, donate - or the Maybe box', 'A 10-minute sprint per room, with a recap of what is leaving', 'Listing text, price drops, donation bags and toss hints - so it actually goes', '“Up for grabs”: friends claim things first, no account needed'],
    audience: 'Anyone clearing out a closet, a garage, a kid’s room or a home before a move',
    status: 'testing',
  },
  {
    slug: 'haul',
    name: 'Haul',
    emoji: '\u{1F383}',
    // Pumpkin orange to night purple, the Halloween drop. White text holds 5.7:1 and 14.4:1.
    color: '#b83d0b',
    color2: '#3d0f66',
    dropped: '2026-10-31',
    tagline: 'Tip out the bag. Count it, trade it fair - and make it last.',
    blurb: 'The lab’s Halloween drop, for tonight and the days after: every trick-or-treating house ends the night with the bags tipped onto the floor, siblings haggling over a peanut butter cup, a “how many a day?” negotiation - and a stash that is mysteriously gone by Tuesday. Haul turns all of it into a game. Add each trick-or-treater with a first name or nickname and a costume, then count with big tap-to-count tiles for 48 common treats (chocolate, fruity and sour, gummies, hard candy, the full-size bars everyone talks about, and the not-candy - stickers, pencils, toothbrushes, raisins), with a running total, a bar by category, search, an Other tile and Undo. Fair trade puts two children on one screen: each taps what they offer and a meter weighs it by a simple points tier the family can change - “Leo’s 2 peanut butter cups for Maya’s 6 lollipops is fair” - with a hint to even it up, a swap, and a trade log. Make it last sets pieces a day and which days, says “The stash lasts until Sun Nov 22”, and keeps count with an Eat one button; an optional Switch Witch or buyback says what trading in 20 pieces is worth. Set aside what your family can’t have - your own choices, no allergy claims, always read the label - and it stays out of the plan and out of trades. Then share a haul card: total, full-size, top three, rarest find and a title like “The Chocolate Baron”, drawn on the phone. Try a made-up haul first; it is free, needs no sign-in and stays on the device. Sign in and AI can count it from one photo of the candy spread out - shown as numbers you check before anything changes.',
    features: ['Big tap-to-count tiles for 48 treats, by category, with Undo', 'A fair-trade meter for siblings: “2 peanut butter cups for 6 lollipops is fair”', 'Pieces a day, an Eat one button and the day the stash runs out', 'Set aside for allergies, and a haul card to share - “The Chocolate Baron”'],
    audience: 'Families with trick-or-treaters, on Halloween night and the days after',
    status: 'testing',
  },
  {
    slug: 'sieve',
    name: 'Sieve',
    emoji: '\u{1F6E1}\u{FE0F}',
    // Deep violet to gold, what is left in the pan after sieving. White text holds 8.7:1 and 6.9:1.
    color: '#5b21b6',
    color2: '#854d0e',
    dropped: '2026-11-01',
    tagline: 'Tune your agent’s guardrails until nothing leaks - and nothing legit gets blocked.',
    blurb: 'For engineers, security and platform people shipping AI agents - internal or customer-facing - at small and mid-size companies. Built for a problem Friction keeps hearing: guardrails that either leak data or break the agent. The filters on what goes in to an agent and comes out are usually a pile of regexes nobody measures: too loose and a card number or an API key leaks, too tight and the agent refuses an order number that looks like a card. Sieve is the way out: a labelled test set and a score, re-run on every change. Switch on and tune the built-in detectors (cards with the Luhn check, IBANs with mod-97, SSNs with the impossible ranges skipped, emails, phones, AWS, GitHub, Slack and Stripe keys, private keys, JWTs, IPv4), write your own regexes and keyword lists, allow-list what is yours, and choose redact, block or flag for input, output or both. Every message in the set comes back Leak, Break, Partial or Correct, side by side with what was expected; the scoreboard (“Leaks 3 · Breaks 5 · 32 correct of 40”) and a chart of both move as you type. Suggested fixes are simulated first - “Turn on the Luhn check: −2 breaks, no new leaks” - and applied in one tap. Then Attack my rules rewrites every caught value ten ways people hide it (full-width digits, zero-width characters, look-alike letters, base64, words…) and shows what gets through, and what a normaliser would buy. Your regexes run in a background worker with a time limit, so a catastrophic one is stopped and named, never freezing the page. Test cases never leave the device. Try a made-up support agent’s naive rules and fix them to zero; sign in to keep your rule set across devices, and AI can write tricky test cases - told only the kind and one sentence about your agent.',
    features: ['Leak, Break or Correct for every message, with the score re-run as you type', 'Fixes simulated before you apply them: “−2 breaks, no new leaks”', 'Attack my rules: ten evasion tricks, and what a normaliser buys', 'Your regexes in a worker with a time limit - on your device, nothing uploaded'],
    audience: 'Engineers, security and platform teams shipping AI agents',
    status: 'testing',
  },
  {
    slug: 'takeback',
    name: 'Takeback',
    emoji: '\u21A9\uFE0F',
    // Cobalt to raspberry, the return arrow's two colours. White text holds 8.7:1 and 6.0:1.
    color: '#1e40af',
    color2: '#be185d',
    dropped: '2026-11-02',
    tagline: 'Never miss a return window - and make sure the refund actually lands.',
    blurb: 'For anyone who shops online or in stores - especially through the holidays - and has a “should I send this back?” pile, a return label they never printed, or a refund they never checked arrived. Return windows quietly close, and refunds go missing without anyone noticing. Takeback keeps both in view. Add a purchase in seconds - the store (with the ones you have used before one tap away), what you bought and the price, several items from one order at once - and pick the return window from the receipt: 14, 30, 60 or 90 days, or “until a date” for the longer holiday windows many stores run. Takeback never guesses a store’s policy. Everything is sorted by what needs you soonest - “Return by Fri Nov 6 · 4 days left”, amber under a week, red under two days - with Keep it and Send it back one tap away. Sending it back is a checklist that ends with the money: return started (with the store’s returns page), label printed, packed, dropped off (keep a photo of the drop-off receipt), then a refund expected ten business days later. The refund watch flags the one that never came - “No refund yet from Juniper Outfitters - 4 days late” - with what to do and a polite message to send them. Add reminders to your calendar for three days before and the morning of, note what you learned about each store, export it all as a spreadsheet, and see your money tally: “$642 recovered this year · $214 still returnable” - with a recap image to share. Try a made-up list first; it is free, needs no sign-in and stays on your phone. Sign in to sync a phone and a laptop, and AI can read a receipt or order email from one photo - shown for you to check before anything is added.',
    features: ['A countdown on every purchase: amber under a week, red under two days', 'Keep it or send it back - a checklist from label to drop-off', 'A refund watch that flags the refund that never came', 'Calendar reminders, store notes and a yearly money tally'],
    audience: 'Anyone with a “should I send this back?” pile, especially through the holidays',
    status: 'testing',
  },
  {
    slug: 'lastday',
    name: 'Lastday',
    emoji: '\u{1F6AA}',
    // Dusk indigo to the last ember: Firstday's sunrise (rust to indigo)
    // run backwards, as a sunset. White text holds 11.4:1 and 7.3:1.
    color: '#312e81',
    color2: '#9a3412',
    dropped: '2026-11-03',
    tagline: 'When someone leaves, every account leaves with them.',
    blurb: 'For IT managers, MSP technicians and office managers at small and mid-size companies who handle leavers. Built for two problems Friction keeps hearing: removing someone from the identity provider leaves orphaned accounts and live sessions in apps, and leaver requests arrive as prose that gets re-typed into a ticket. Disabling someone in Okta, Entra ID or Google Workspace does not reach apps that are not on single sign-on, does not end live sessions or API tokens, and does not give the licence back - so leavers keep access for months, and nobody can prove otherwise. Drop in your identity provider’s user export and each app’s user list - read on your device, never uploaded - and Lastday matches them by address (case, plus-addressing and your alias domains folded) and then by name, flagged for you to check. Every app account comes back Orphan, Suspended in the identity provider but active here, External, Shared or service, Dormant or OK, admins with no active person behind them first: “7 orphaned accounts in 4 apps · 2 are admins · oldest leaver: 94 days”, and a per-person view - “Jordan Reyes: suspended in Okta since Aug 1 - still active in Accounting (admin), File share, Video meetings”. Then paste the leaver email - “Sam’s last day is Friday, keep their mailbox for the office manager” - and Lastday reads it into the leaver’s details, each with the words it came from, asks about what is missing, and builds a timed checklist from your system list: before the last day, at the moment they leave (or the moment of notice, when it is involuntary), within 24 hours and within 30 days, with the apps it found them in pre-filled. Tick each step with who did it, when and the evidence, then export it as CSV, JSON for your PSA, or Markdown for the ticket. Try a made-up dental practice; it is free and needs no sign-in. Sign in to keep your system list across devices, and AI can read a messy request - masked on your device first, so it never sees a name, an address or a phone number.',
    features: ['Orphaned accounts found from your exports - admins first, on your device', 'A per-person view: who left, and everything they can still open', 'A pasted leaver email read into a timed checklist, every answer sourced', 'Who did each step, when and the evidence - out as CSV, JSON or Markdown'],
    audience: 'IT managers, MSP technicians and office managers who handle leavers',
    status: 'testing',
  },
  {
    slug: 'again',
    name: 'Again',
    emoji: '\u{1F35D}',
    // Tomato to deep teal - the sauce and the plate. White text holds 6.6:1 and 7.9:1.
    color: '#b4231a',
    color2: '#0e5a63',
    dropped: '2026-11-04',
    tagline: 'Remember what you loved - and order it again.',
    blurb: 'For anyone who eats out and forgets what was good last time - “what did we get here that we loved?”, “which one was the soggy fries?” - and anyone whose friends keep recommending dishes they then forget. Notes apps and photo rolls are where this memory goes to die. Again keeps it in one place, on your phone. Log a visit in seconds: pick the place (or type a new one, with its neighbourhood, city and cuisine), type each dish and tap how it was - ❤️ Order again, 👍 Fine or 👎 Skip - with a one-line note like “ask for it spicy”, the price, who you were with and a photo that never leaves the phone. Next time, search the place - “orzolino”, “hickory and hush”, even a typo - and get one big card: what to order again (biggest, the ones you keep ordering first), what was fine, what to skip and why, the last visit and who was there, and what friends said to try there. Want to try keeps every recommendation with who said it and when - “the mole at Casa Lunaria - from Priya” - and one tap after you try it says “Priya was right ❤️”. Browse by city and cuisine, see every ❤️ in Riverton, search for anything with short rib, and see the year so far: places tried, your favourite cuisine, the dish you order again most. Make a “My top dishes in Riverton” card to send, drawn on the phone, and export it all as JSON or CSV. Try a made-up list of ten places first; it is free, needs no sign-in and stays on your phone. Sign in to sync a phone and a laptop, to send a friend a read-only link to your ❤️ list for a city (they save dishes to their own Want to try with no account), and AI can read a menu from one photo - and, if you ask, pick up to three dishes from it based on what you loved and skipped elsewhere.',
    features: ['“I’m here”: one big card - order again, fine, skip - with the last visit', 'Log a visit in seconds: one tap per dish, ❤️ 👍 or 👎', 'Want to try: friends’ picks with who said it - “Priya was right ❤️”', 'Every ❤️ in a city, a share card, and a link friends open with no account'],
    audience: 'Anyone who eats out and forgets what was good last time',
    status: 'testing',
  },
  {
    slug: 'feedfix',
    name: 'Feedfix',
    emoji: '\u{1FA79}',
    // Ledger green to the auditor's magenta pen - a long way from the
    // newest cards (Again's tomato and teal, Lastday's indigo and ember,
    // Takeback's cobalt and raspberry, Sieve's violet and gold). White text
    // holds 6.6:1 and 7.4:1.
    color: '#1b6b2a',
    color2: '#a3136a',
    dropped: '2026-11-05',
    tagline: 'Your bank file imported zero rows? Find out why - and fix it.',
    blurb: 'For bookkeepers, accountants and small-business owners who import bank statement files into QuickBooks Online, Xero, FreeAgent, Wave and the like when the bank feed is broken or missing. Importers turn a file away for reasons nobody can see - an invisible byte-order mark, semicolons instead of commas, the bank’s name and the period above the header, a closing-balance row, 03/04 dates that could be either way round, amounts written 1.234,56 or (84.12), two transactions sharing one FITID - and say only “0 transactions imported”, so people re-type the statement by hand. Drop the CSV, TSV, OFX, QFX or QIF file - read on your device, never uploaded - and Feedfix names every problem with its severity (Blocks import, Will import wrong, Worth knowing), the exact line and a before and after, asks the one question it cannot answer alone (day/month or month/day? with both readings, and the one that keeps the statement in order), checks the running balance row by row for a missing transaction, and flags duplicates without ever removing them silently. Pick your software - QuickBooks Online 3- or 4-column, Xero, a generic ISO-dated CSV or a rebuilt OFX 1.0.2 with unique FITIDs - and it writes the clean file, lists every fix with an Undo, reads the output back as a new file to prove it is clean, and shows the totals before and after: “19 rows · in €4,430.85 · out €1,796.90 · same as the original”. Export the fixed file, a masked diagnosis report and the duplicates list. Try three made-up broken files from Bank of Riverton, Lakeport Credit Union and Harbour Mutual; it is free and needs no sign-in. Sign in to keep your settings - which software you use, which way round each bank writes its dates - and AI can help read awkward columns from their names and shapes alone, never a value.',
    features: ['Every problem named, with its line and a before and after', 'Day/month or month/day? Both readings, and the one that runs in order', 'A clean file for QuickBooks Online, Xero, ISO CSV or OFX 1.0.2', 'Re-checked, with totals before and after - same as the original'],
    audience: 'Bookkeepers, accountants and small-business owners importing bank files',
    status: 'testing',
  },
  {
    slug: 'chapter',
    name: 'Chapter',
    emoji: '\u{1F516}',
    // Aubergine cloth to a walnut shelf - a bound book and where it lives.
    // Well away from the newest cards (Feedfix's green and magenta, Again's
    // tomato and teal, Lastday's indigo and ember, Takeback's cobalt and
    // raspberry). White text holds 10.5:1 and 7.4:1.
    color: '#5b2a6e',
    color2: '#7a4a1c',
    dropped: '2026-11-06',
    tagline: 'A book club that keeps up - and never spoils the ending.',
    blurb: 'For book clubs of friends, neighbours, colleagues and families - especially the ones where people read at different speeds and the group chat ruins the twist. Every club has the same three problems: nobody knows who has read how far, the fast reader spoils it in the chat, and “what next?” becomes a forty-message thread. Chapter solves all three, free and with no accounts. Start a club with the book and its chapters, share a six-letter code, and friends join with a first name and an emoji. Everyone moves their bookmark as they read, and the board shows the whole club along the book - “Maya is 3 chapters ahead of you” - with the next meeting as the finish line and a nudge when you fall behind: “read 4 chapters a day to reach chapter 42 by Thu”. Notes, reactions and discussion questions are tagged with the chapter they are about, and stay locked until you have read that far - “4 notes waiting past chapter 18 🔒” - then open with a small reveal when you move your bookmark. The server never sends a note’s words to anyone who has not reached it. Plan the meetup with a place or a call link, RSVPs and a calendar file; nominate what to read next and tap every book you would read, with a clear winner and the tie-break shown; and keep a shelf of every book you have finished together, with each reader’s stars and the club average - plus a card to share, “Our club finished it - 4.2★ avg”, drawn on your phone. Try a made-up club reading Pride and Prejudice first. Sign in only if you want: to keep your clubs on your account across devices, and to have AI suggest discussion questions for the chapters you have read - told the title, author and chapter range and nothing else.',
    features: ['A board of bookmarks: who is where, and “read 2 a day to finish by Thu”', 'Notes locked by chapter until you get there - enforced by the server', 'What’s next: approval voting with a clear winner and the tie-break shown', 'Meetups with RSVPs and a calendar file, and a shelf of club ratings'],
    audience: 'Book clubs of friends, neighbours, colleagues and families',
    status: 'testing',
  },
  {
    slug: 'replay',
    name: 'Replay',
    emoji: '\u{1F4FC}',
    // Graphite to a deep sky blue - a tape deck and its playback light.
    // Well away from the newest cards (Chapter's aubergine and walnut,
    // Feedfix's green and magenta, Again's tomato and teal, Lastday's indigo
    // and ember). White text holds 14.6:1 and 5.9:1.
    color: '#1e293b',
    color2: '#0369a1',
    dropped: '2026-11-07',
    tagline: 'Every automated decision, recorded well enough to replay - and explain.',
    blurb: 'For risk, compliance and engineering teams at lenders, fintechs and fraud teams that let an AI model or a scoring system approve, decline, refer or flag. When an examiner, an auditor or a customer asks “why was this declined?”, teams find out their decision log never kept the model version, the prompt version, the inputs or the reasons - or that nothing proves the log was not edited since. Drop the log - JSON Lines, a JSON array or CSV, nested keys and all, read on your device and never uploaded - confirm which key holds what, and Replay checks every record: against your must-record profile (with the share that can be replayed in full), declines with no reasons or with codes nobody can put into words, calls at a temperature above 0, the same inputs getting different outcomes, prompt and model changes that have no entry in your change log, a SHA-256 hash chain verified link by link with the first broken link named, missing, duplicate and out-of-order records, overrides with nobody’s name on them, and stretches with nothing logged at a normally busy time. Then build the one-page replay pack for any single decision - what went in, which model and prompt, the parameters, the tool calls, the reasons in words, who reviewed and overrode it, the hash proof, and what is missing to replay it - as Markdown or JSON with the case id masked. Draw a reproducible review sample stratified by outcome and version, from a seed you can write down, and export the findings, the flagged records and the sample. Try a made-up lender’s October first; it is free and needs no sign-in. Sign in to keep your checking settings - the profile, your reason codes, key-name presets - and AI can help map awkward fields from their names and shapes alone, never a value. A starting checklist, not legal advice.',
    features: ['Every record against a must-record profile - and the share you can replay', 'Declines with no reasons, unlogged prompt changes, temperature above 0', 'A SHA-256 hash chain checked link by link, the first broken link named', 'A one-page replay pack for any decision, and a reproducible review sample'],
    audience: 'Risk, compliance and engineering teams at lenders, fintechs and fraud teams',
    status: 'testing',
  },
  {
    slug: 'whichbox',
    name: 'Whichbox',
    emoji: '\u{1F3F7}\u{FE0F}',
    // Parcel-tape kraft to a marker-pen violet blue - a box and the ink on
    // its label. Well away from the newest cards (Replay's slate and sky,
    // Chapter's aubergine and walnut, Feedfix's green and magenta, Again's
    // tomato and teal). White text holds 6.3:1 and 10.2:1.
    color: '#8a5300',
    color2: '#3a3196',
    dropped: '2026-11-08',
    tagline: 'Which box is the kettle in? Label it, scan it, find it.',
    blurb: 'For anyone moving house, and anyone with boxes in a loft, a garage, a basement or a storage unit - including the holiday-decorations boxes about to come down. “Which box is it in?” is the maddening question of every move and every December, and the answer is usually “one of the forty in the hall”. Whichbox gives every box a number. Add one in seconds as you pack: the room it goes to, what goes in (type and press Enter, with suggestions from what you have already listed), Fragile, Heavy, Open first or This way up, and a photo of the open box if you like - shrunk on your phone with its location removed, and kept there. Then print the labels, six to a page or two big ones, on Letter or A4: the number huge, the room as a coloured band in words, the flags in bold (it prints well in black and white too), and a QR code that opens that box. Tape a room sign on each door of the new place. Search “kettle” and get “Box 14 · Kitchen · Delivered” - plurals, accents and small typos are fine, and when nothing matches it says which boxes have nothing listed yet. On moving day, scan a label on the truck and tap Delivered, and watch each room fill up - “Kitchen: 12 of 14 delivered” - with the open-first boxes pinned and a list of what was loaded but never delivered. Share the move with helpers using a six-letter code - no accounts - so they can tick boxes off too; photos stay on your phone. Storage mode keeps a shelf and a season for each box: “Holiday decorations · Loft left · Box 3”. Export it all as a spreadsheet. Try a made-up move halfway through moving day first; it is free, needs no sign-in and stays on your phone. Sign in only if you want AI to list what is in a box from one photo - shown for you to check before anything is added.',
    features: ['Numbered labels with a QR code and a colour band for the room - Letter or A4', 'Find anything: “kettle” → Box 14 · Kitchen · Delivered', 'Moving day: scan, tap Delivered, “Kitchen: 12 of 14 delivered”', 'Share with helpers by code - or keep the loft’s list: what’s where, by season'],
    audience: 'Anyone moving house, or with boxes in a loft, garage or storage unit',
    status: 'testing',
  },
  {
    slug: 'muster',
    name: 'Muster',
    emoji: '\u{1F396}\u{FE0F}',
    // Olive drab to a dress-uniform navy - the field and the ribbon. Well
    // away from the newest cards (Whichbox's kraft and violet-blue, Replay's
    // slate and sky, Chapter's aubergine and walnut, Feedfix's green and
    // magenta). White text holds 7.55:1 and 10.56:1.
    color: '#4b5a1e',
    color2: '#1c3d78',
    dropped: '2026-11-09',
    tagline: 'Find the servicemembers in your loan book - and apply the 6% cap with the paper trail.',
    blurb: 'For servicing and compliance teams at banks, credit unions, auto lenders, card issuers and consumer-finance servicers checking their book under the Servicemembers Civil Relief Act. The check is a day of error-prone stitching: build DMDC’s fixed-width multiple-record request file by hand from an export of SSNs, dates of birth and names, match the results back to loans in a spreadsheet, decide who is owed the 6% cap, estimate what, and keep a trail an examiner can follow. Drop the portfolio export - read on your device, never uploaded, SSNs never saved - confirm which column is which (co-borrowers included), and Muster checks every row first: SSNs that were never issued, missing or implausible dates of birth, names cut to fit or folded to plain letters, with the exact rows. It builds the request file - one record per borrower per loan, every line 119 characters - with a ruler that colours each field and a layout table you can check and edit against DMDC’s current guide. When the results come back, read them as a CSV or map any fixed-width layout with the ruler, and every record is decided with the rule it rests on: eligible (with the one-year tail for a mortgage), released in the last 367 days, taken out during service, at or under 6%, a future call-up to watch, or check by hand. Each eligible case shows the 6% math in cents - interest above 6% owed so far and the monthly payment drop, fees counted as interest - as an estimate. Then a worklist (rate reduced, refund applied, letter sent, done) whose every change goes into a SHA-256-chained audit log, an exam pack (every loan and result as a CSV, a one-page summary, the log) and a borrower letter filled on your device. Try a made-up credit union’s book first; it is free and needs no sign-in. Sign in to keep your layouts and preferences, and AI can draft the letter in plain words from the decision’s dates and amounts alone - never a name, a loan number or an SSN. A starting checklist, not legal advice.',
    features: ['Row checks before anything is sent: never-issued SSNs, names cut to fit', 'The DMDC request file, 119 characters a line, on a ruler you can check', 'Every result decided with its rule - and the 6% math in cents', 'A worklist with a SHA-256-chained audit log, and an exam pack'],
    audience: 'Servicing and compliance teams at banks, credit unions, auto lenders, card issuers and consumer-finance servicers',
    status: 'testing',
  },
  {
    slug: 'pencil',
    name: 'Pencil',
    emoji: '\u{270F}\u{FE0F}',
    // Card-table felt to a playing-card red - the table and the hearts on
    // it. Well away from the newest cards (Muster's olive and navy,
    // Whichbox's kraft and violet-blue, Replay's slate and sky, Chapter's
    // aubergine and walnut). White text holds 7.63:1 and 7.43:1.
    color: '#0f5f48',
    color2: '#a3222f',
    dropped: '2026-11-10',
    tagline: 'Keep score at game night - every game, every round, and who’s ahead all year.',
    blurb: 'For families and friend groups who play cards, dice, darts, bowling or mini golf - especially the game nights of Thanksgiving week and the holidays. Every game night has the same stub of pencil in the box, a score sheet torn off a pad, somebody’s maths disputed, and nobody sure who won last time. Pencil is a scorekeeper that knows how each game is scored. Hearts checks every hand adds up to 26 and shoots the moon in one tap. Five dice shows what each box would score when you tap the dice, refuses an impossible score and says how far you are from the 35 bonus. Bowling works out strikes and spares, and its keypad only offers the pins still standing. Darts 501 calls the bust and suggests the checkout - “T20 T20 Bull”. Cribbage pegs a drawn board to 121 and calls the skunk. Mini golf keeps par. Rummy, Euchre, Card golf, a word game or any game you make up: high or low, to a target or a number of rounds. A big keypad, the leader crowned, the dealer moved round, undo and redo, and a late player caught up. At the end the winner is called (a tie said plainly), with a recap card to send the group - drawn on your phone. Show the table and everyone watches the scores land on their own phone with a six-letter code, no accounts; hand the pencil to someone else at any time. Our table keeps wins, streaks, records and head-to-head across every night: “Next to beat: Marcus’s 287 in Bowling”. Try a made-up family game night first; it is free, needs no sign-in and stays on your phone. Sign in only if you want AI to copy a paper score sheet in from a photo, for you to check.',
    features: ['Knows the rules: Hearts, Five dice, Bowling, Darts 501, Cribbage, Mini golf and more', 'A big keypad, the leader crowned, undo, a recap card to send the group', 'Show the table: everyone watches the score live - hand the pencil on', 'Our table: wins, streaks, records, head to head, “Next to beat”'],
    audience: 'Families and friend groups at game night',
    status: 'testing',
  },
  {
    slug: 'waterfall',
    name: 'Waterfall',
    emoji: '\u{1F30A}',
    // A deep cyan to a plum - the water and the ledger's ink. No card pairs
    // these two; well away from the newest (Pencil's felt green and card
    // red, Muster's olive and navy, Whichbox's kraft and violet-blue,
    // Replay's slate and sky). White text holds 6.23:1 and 9.55:1.
    color: '#036a7f',
    color2: '#74275f',
    dropped: '2026-11-11',
    tagline: 'Billings in, revenue out - the deferred revenue schedule that ties to your ledger.',
    blurb: 'For finance leads, controllers and bookkeepers at subscription and usage-billing companies - and the engineers who get pulled into month-end. The billing dashboard shows MRR and cash; the books need recognised and deferred revenue; and nobody can say line by line why the two never tie. Load a billing export - a Stripe invoice line-item export or any billing system’s CSV, read on your device and never uploaded - confirm which column is which, and Waterfall asks once about anything that reads two ways: whether a period ends on its last day or the next period’s first (it shows the evidence from your file), day or month first, cents or dollars, amounts before or after discount and tax. Choose a rule per product - over the service period by day, on the invoice date, over N months, or exclude - and every line is split across the months it is earned, to the cent: void invoices left out, uncollectible ones listed apart, tax never revenue, each currency its own schedule. You get recognised revenue by month with a chart, the waterfall triangle, the deferred revenue roll-forward (every closing equal to the next opening, checked), balanced journal entries, and a drill-down for any customer. Then type the month’s dashboard figure and your ledger’s revenue and deferred balance, and Waterfall explains every gap in buckets with the exact lines behind each - annual prepayments, prorations, usage billed in arrears, credits, discounts, voids, tax, other currencies. Export the schedule, the waterfall, the roll-forward and the journal as CSV, and a one-page close memo. Try a made-up company’s 14 months first; it is free and needs no sign-in. Sign in to keep your presets and rules, and AI can suggest a rule per product from the product names alone - never a customer, an amount or a date. Waterfall applies the rules you choose - your accountant decides the policy.',
    features: ['Every invoice line split across the months it is earned, to the cent', 'The waterfall triangle, the roll-forward and balanced journal entries', 'Why the dashboard and the ledger disagree - buckets with the exact lines', 'Read on your device: billing exports are never uploaded'],
    audience: 'Finance leads, controllers and bookkeepers at subscription and usage-billing companies',
    status: 'testing',
  },
  {
    slug: 'ajar',
    name: 'Ajar',
    emoji: '\u{1F31F}',
    // A paper-chain orange to an ink indigo - the calendar's warm paper and
    // the dark of a December evening. CIE Lab distance from the newest stops:
    // the orange is 29.8 from Pencil's red #a3222f (its nearest), 33 from
    // Whichbox's kraft, 40 from Chapter's walnut and 70+ from the rest; the
    // indigo is 25.0 from Whichbox's violet-blue #3a3196 (its nearest), 46
    // from Chapter's aubergine, 53 from Muster's navy and 58+ from the rest.
    // White text holds 5.18:1 and 7.90:1.
    color: '#c2410c',
    color2: '#4338ca',
    dropped: '2026-11-20',
    tagline: 'One little door a day to the big day - planned around your real week.',
    blurb: 'For families with kids - and anyone counting down to something - who want a countdown calendar of small things to do together, one little door a day, without the December scramble: twenty-four ideas to find, the busy Tuesday that gets the messy baking, the craft that needed glue nobody bought, the big outing that landed on a school night. 1 December is eleven days away and families set these up the weekend before. Pick the big day - Christmas, from the first Sunday of Advent, or any day with 3 to 31 doors: a birthday, a trip, the last day of school - and swipe through about a hundred small activities in plain words, or add your own. Tell Ajar which evenings are busy and what is fixed on the calendar, and it plans the doors around your real week: 5-minute ones and little jokes on busy evenings, the half-day ones at weekends, nothing that needs shopping on the first two days, no two messy ones in a row, the budget kept - and it says why each day has what it has. One shopping list with buy-by dates; doors that wiggle on their day and swing open; kid mode on the phone; door cards to print 8 to a sheet for a calendar you already have; and a recap card at the end. Free, no sign-in, works offline, and it stays on your phone - photos never leave it. Sign in to keep two parents’ phones in step, and AI can suggest more ideas from the kids’ ages - never their names.',
    features: ['Planned around your week: quick doors on busy evenings, big ones at weekends', 'About a hundred ideas to swipe, a shopping list with buy-by dates', 'Doors that open on their day, kid mode, cards to print 8 a sheet', 'Free and on your phone; sign in to keep two parents in step'],
    audience: 'Families with kids counting down to Christmas, a birthday, a trip - any big day',
    status: 'testing',
  },
  {
    slug: 'rush',
    name: 'Rush',
    emoji: '\u{1F967}',
    // A golden pie crust to a berry-box rose. The first build's crust,
    // #866a44, was 17.4 in CIE Lab from Chapter's walnut #7a4a1c - under 20 -
    // so it was nudged to #826c4a: now 20.7 from the walnut (its nearest),
    // 24.4 from Muster's olive, 31.1 from Whichbox's kraft and 38+ from the
    // rest. The rose is 27.1 from Waterfall's plum #74275f (its nearest),
    // 33.2 from Chapter's aubergine and 36+ from the rest. White text holds
    // 5.01:1 and 5.22:1.
    color: '#826c4a',
    color2: '#8a6078',
    dropped: '2026-11-21',
    tagline: 'Holiday preorders without the chaos: slots that fill, the bake list, a pickup line that moves.',
    blurb: 'For small food businesses taking holiday preorders - bakeries and cafes, butchers, caterers, farm stands and home bakers. Thanksgiving is Thursday and this is the week the orders pile up on paper pads and in the till’s notes: twelve people booked into 2:00, the night-before scramble to work out how many pecan pies to bake, the pickup line where nobody can find order 47. Set up the pickup days and hours, slots of 15 to 60 minutes with so many orders each, and the menu with a cap a day for every item. Take an order with big steppers and the caps live beside each item; every pickup time is a little pie that fills slice by slice, and overselling is blocked with a way out. The bake list counts what must be ready by the first pickup in oven loads to tick; on the day, the pickup line puts Late first and the balance due big on every card; box labels print ten to a sheet. Free, no sign-in, works offline and stays on the phone - and it never asks for a customer’s phone number or email. Sign in to keep two phones at the counter in step, and AI can read a paper order slip into drafts you check and book.',
    features: ['Pickup slots drawn as pies that fill, with a cap per item per day', 'The bake list in oven loads to tick, hour by hour', 'A pickup line that moves: Late first, balance due, box labels', 'Free and on the phone; sign in to keep two phones in step'],
    audience: 'Bakeries, cafes, butchers, caterers and home bakers taking holiday preorders',
    status: 'testing',
  },
  {
    slug: 'snug',
    name: 'Snug',
    emoji: '\u{1F3E1}',
    // A rebuild of the 2026-11-18 drop, which had a wine door #701830 and a
    // sage grey #647268. Rechecked against today's cards, both were too
    // close: the wine was 2.6 in CIE Lab from Tipout's #6b1530 (and 10.6 from
    // Receipt's, 11.1 from Tells'), the sage 11.4 from Boxed's #405c55. The
    // maroons are crowded, so the nearest wine 20+ from every card is a
    // brick rose, #924a4c (moved 18.8): 20.4 from Tipout's #6b1530, 21.3
    // from Tells', 21.5 from Receipt's, 22.2 from Rush's rose. The sage moved
    // 15.9 to a slate #6c7484: 20.3 from Boxed's #405c55, 20.8 from Rush's
    // rose and 21.6+ from the rest. White text holds 6.35:1 and 4.70:1.
    color: '#924a4c',
    color2: '#6c7484',
    dropped: '2026-11-21',
    tagline: 'The boring jobs that keep a home working, on time - and the breaker panel finally labelled.',
    blurb: 'For homeowners and renters, first-time buyers especially - nobody hands you the list. Tap a few chips about your home (own or rent, how it is heated, gutters, a sump pump - never an address, never a location) and Snug makes a plan from 44 jobs, each with why it matters, how to do it, how long it takes and whether it is a pro’s job. Renters see the landlord’s jobs marked, with a polite note ready to send. Overdue, this week and this month, a house-shaped ring that fills as you stay on time, and a Winter-ready checklist before the first freeze. Map the breaker panel space by space, search it in the dark and print a label for the door; keep the house facts (where the water shutoff is - never a code or a password) with photos that stay on the phone; print a house manual and put every job in your calendar. Free, no sign-in, works offline. Sign in to keep two phones in step, and AI can read an appliance’s rating plate into a record you check - never the serial number.',
    features: ['A plan from 44 jobs, each with why, how, how long and DIY or pro', 'Overdue, this week, a house-shaped on-time ring and Winter-ready', 'The breaker panel mapped, searchable, with a door label to print', 'House facts and a manual; photos stay on the phone, no codes'],
    audience: 'Homeowners and renters, first-time buyers especially',
    status: 'testing',
  },
  {
    slug: 'ladle',
    name: 'Ladle',
    emoji: '\u{1F944}',
    // A rebuild of the 2026-11-16 drop, which had a terracotta #8e452c and an
    // index-card blue #466e9e. Rechecked against today's cards, both were
    // too close: the terracotta was 10.5 in CIE Lab from Pawlog's #7a3d12
    // (and 12.0 from Tally's, 14.0 from Chapter's walnut, 14.6 from
    // Shadow's), the blue 8.9 from Replay's #0369a1 (13.5 from Proof's,
    // 14.2 from Sprout's). The reds and browns that hold white text are
    // crowded, so the nearest colour 20+ from every card is a cocoa, the
    // wood of an old spoon, #644642 (moved 27.7): 20.3 from Flight's
    // #3d1f0c, 20.4 from Snug's #924a4c, 21.1 from Rush's rose and 22.1+
    // from the rest. The blue moved 12.9 to a faded-ink #706ea0: 20.5 from
    // Replay's #0369a1, 20.7 from Snug's slate and 21.1+ from the rest.
    // White text holds 8.41:1 and 4.74:1. The app itself keeps the
    // original terracotta and blue.
    color: '#644642',
    color2: '#706ea0',
    dropped: '2026-11-21',
    tagline: 'Save the family recipes before the cards fade - then scale, shop and cook from your phone.',
    blurb: 'For anyone with family recipes on index cards - Nana’s pie in faded pencil, the dressing nobody else can make, a card with a grease spot right over the oven temperature. Thanksgiving is Thursday, and this is the week those cards come out of the drawer. Photograph a card (the photo stays on your phone, its location stripped) and type it up - or, signed in, have AI type it up for you to check beside the card; it never reads a name off it and drops anything a card does not say. Say whose recipe it is. Then scale it with real fractions - serves 8, cooking for 14, ¾ cup becomes about 1 ⅓ cups, and a doubled 2 tbsp is said as ¼ cup - in US cups or metric, with the oven temperature in both. Pick the dishes and get one shopping list across all of them: the eggs and the butter added up exactly, sorted by aisle, ticked as you go and sent to whoever is shopping. Cook mode shows one big step at a time, keeps the screen awake where the phone allows and starts the timers the card mentions. Print a fresh card for the cousins. Free, no sign-in, works offline; sign in to keep two phones in step.',
    features: ['A card typed up beside its photo - the photo stays on your phone', 'Scale with real fractions; US cups or metric in one tap', 'One shopping list across recipes, added up and sorted by aisle', 'Cook mode with big steps, timers and the screen kept awake'],
    audience: 'Anyone with family recipes on index cards',
    status: 'testing',
  },
  {
    slug: 'spotted',
    name: 'Spotted',
    emoji: '\u{1F697}',
    // A rebuild of the 2026-11-12 drop, which had a burnt orange #b5420e and
    // a plate blue #2a2f78. Rechecked against today's cards, both were too
    // close: the orange was 3.4 in CIE Lab from Haul's #b83d0b (6.3 from
    // the #c2410c of Pickup, Tada and Ajar, 8.1 from Zoned's), the blue 4.8
    // from Boxed's #3a2d74 (6.6 from Burnrate's and Last Day's #312e81, 6.8
    // from Booth's and Pickup's #1e3a8a). Every orange and brown that holds
    // white text is taken, so the nearest colour 20+ from every card is a
    // plate red, #ea0000 (moved 33.2): 20.7 from Spar's #ff5a36 and 27.1+
    // from the rest (Snug's #924a4c and Ladle's #644642 among them). The
    // blue moved 23.9 to a dusk violet #7b5dae: 20.7 from Rota's and
    // Kindly's #5b2a86, 20.9 from Sorted's, 21.3 from Ladle's #706ea0 and
    // more from the rest, Snug's included. White text holds 4.67:1 and
    // 5.23:1. The app itself
    // keeps the original orange and blue. (Punch's lost #d00000 sits near
    // the new red; its rebuild rechecks against this card, as all do.)
    color: '#ea0000',
    color2: '#7b5dae',
    dropped: '2026-11-22',
    tagline: 'The license plate game for the whole car - every phone playing, first to spot it scores.',
    blurb: 'For families and friends on a road trip - and Thanksgiving week is the year’s biggest drive. Start a car game and everyone joins on their own phone with a six-letter code and a first name: no accounts, nothing to install. The first phone to tap a plate scores it, and rarer plates score more - Texas and Ohio are 1, Vermont, Wyoming, Alaska and Hawaii 5. A live scoreboard keeps up, and a drawn map of the states fills in with each player’s colour. One phone, or no signal? Play on this phone and pass it round; it works offline. Every trip is kept on your phone with a map of every plate you have ever seen, and the drive ends with a recap card shared as a picture to the family chat. Free, no sign-in; sign in only to keep your trips on two phones. Plates only - no photos of anyone’s car.',
    features: ['Everyone joins with a code and a first name - no accounts', 'First tap wins, and rarer plates score more', 'A live scoreboard and a drawn map filling in', 'Trip history on the phone and a recap card to share'],
    audience: 'Families and friends on a road trip',
    status: 'testing',
  },
  {
    slug: 'reset',
    name: 'Reset',
    emoji: '\u{1F4C8}',
    // A rebuild of the 2026-11-13 drop, which had a brass #6d5200 and a
    // ledger slate #33475b. Rechecked against today's cards, both were too
    // close: the brass was 14.7 in CIE Lab from Whichbox's #8a5300 (15.1
    // from Sieve's, 15.7 from Chapter's walnut, 15.9 from Flight's), the
    // slate 8.7 from Leash's #1d4e5f (10.6 from Stray's, 10.7 from
    // Shadow's). The nearest brass 20+ from every card is an olive brass,
    // #6f6303 (moved 10.8): 20.3 from Muster's olive, 20.5 from Flight's
    // gold, 22.5 from Whichbox's. Every dark blue and slate that holds
    // white text is taken - the nearest free one is 46 away, a bright
    // blue - so the slate moved 27.5 to the nearest free dark, a ledger
    // green #2a301e: 20.7 from Tally's #0e4526, 20.8 from Flight's
    // #3d1f0c, 21.0 from Covenant's and Receipt's, and 20+ from Snug's,
    // Ladle's and Spotted's; 43.6 from its own brass. White text holds
    // 6.07:1 and 13.64:1. The app itself keeps the original brass and slate.
    color: '#6f6303',
    color2: '#2a301e',
    dropped: '2026-11-22',
    tagline: 'Every rate reset worked out from the note - new rate, new payment, which cap bit.',
    blurb: 'For servicing and loan-accounting teams at small banks and credit unions, where every adjustable-rate change is still worked by hand from the note - index plus margin, rounded to the nearest eighth, then the caps - and a payment that is a cent off means a corrected notice. Type a loan’s rate-change terms once (or photograph the note’s rate-change section and let AI read them for you to check): index, margin, rounding and increment, lookback, reset frequency, the first-change, periodic and lifetime caps, floor and ceiling. With the balance, months left, the current rate and the index value, Reset works out the new rate step by step, says which rule bit, and amortises the new payment in exact cents - never a float. Run a whole batch from a CSV on the phone, with per-row results and errors and the results exported as CSV; play future resets under a what-if index path; and draft the change notice as plain text for a person to check - not legal advice. Free, no sign-in, works offline. Loans by nickname only: a borrower’s name, a tax id or an account number is refused.',
    features: ['The new rate worked step by step, and which cap bit', 'The payment amortised in exact cents, with the working', 'A batch from CSV, future resets under a what-if index', 'A draft change notice; loans by nickname only'],
    audience: 'Servicing and loan-accounting teams at small banks and credit unions',
    status: 'testing',
  },
  {
    slug: 'trek',
    name: 'Trek',
    emoji: '\u{1F97E}',
    // A rebuild of the 2026-11-14 drop, which had a forest green #2e7d32
    // and a lake blue #1f5fbf. Rechecked against today's cards, both were
    // too close: the green was 8.2 in CIE Lab from Feedfix's #1b6b2a (16.0
    // from Shelflife's, 17.5 from Dibs's and Chorus's), the blue 16.9 from
    // Duly's #2b3a8f (17.1 from Booth's and Pickup's, 17.5 from Drip's).
    // The nearest green 20+ from every card is a brighter leaf green,
    // #218721 (moved 13.8): 20.3 from Feedfix's, 25.9 from Dibs's and
    // Chorus's. The nearest blue is #2769cc (moved 4.1): 20.5 from Drip's,
    // 20.9 from Duly's, Pop Quiz's and Takeback's. Both are 20+ from Snug's,
    // Ladle's, Spotted's and Reset's. White text holds 4.61:1 and 5.28:1.
    // The app itself keeps the original green and blue.
    color: '#218721',
    color2: '#2769cc',
    dropped: '2026-11-22',
    tagline: 'A journey for your whole crew - every walk, run and ride moves you all along the map.',
    blurb: 'For friends, families, coworkers and walking groups who want a reason to get out together, even when they live apart. Start a crew, pick a famous trail or a coast-to-coast line - Hadrian’s Wall, England’s Coast to Coast, the Camino, the Appalachian Trail, the Pacific Crest Trail or across America - and everyone joins on their own phone with a six-letter code and a first name: no accounts, nothing to install. Log minutes or distance for a walk, run, ride, swim or wheelchair push, and Trek turns it into one fair trail distance (a ride counts a third, a swim four times) that moves the whole crew along a drawn map together, with a postcard at every checkpoint. The leaderboard rewards showing up as much as distance: points for every day out, a daily cap on distance, and weekly streaks for you and the whole crew. Share a recap card as a picture. Free, no sign-in, works offline on one phone; no GPS, no location, no health data.',
    features: ['One crew, one line on a drawn trail map - joined by code', 'Walk, run, ride, swim or roll, turned into fair trail distance', 'Points for showing up, weekly streaks for you and the crew', 'Postcards at every checkpoint and a recap card to share'],
    audience: 'Friends, families, coworkers and walking groups',
    status: 'testing',
  },
  {
    slug: 'stars',
    name: 'Stars',
    // The original ⭐ (U+2B50) is kept, though Rave has it too: no lab test
    // forbids a shared emoji, and the HANDOFF spec keeps each rebuild's
    // original. Stars' own test checks it is shared with Rave alone.
    emoji: '\u2B50',
    // A rebuild of the 2026-11-15 drop, which had a raspberry #b0175c and a
    // walnut brown #5b3a29. Rechecked against today's cards, both were too
    // close: the raspberry was 5.9 in CIE Lab from Takeback's #be185d (7.1
    // from Jars's, 8.1 from Settle's), the brown 10.3 from Ladle's #644642
    // (12.5 from Flight's). The nearest raspberry 20+ from every card is a
    // brighter magenta, #da0185 (moved 21.4): 20.1 from Chaser's, 20.2 from
    // Feedfix's, 20.6 from Takeback's. The nearest brown is a dark olive
    // brown, #453702 (moved 19.9): 20.2 from Flight's and Muster's, 20.4
    // from Chapter's. Both are 20+ from Snug's, Ladle's, Spotted's, Reset's
    // and Trek's. White text holds 4.86:1 and 11.66:1. The app itself keeps
    // the original raspberry and brown.
    color: '#da0185',
    color2: '#453702',
    dropped: '2026-11-22',
    tagline: 'Find the stars on your menu - and the dogs eating your margin.',
    blurb: 'For owners, chefs and managers of independent restaurants who change the menu on gut feel. Type each dish’s price, plate cost and units sold - or open the till’s sales export and match its columns - and Stars works out every dish’s contribution margin, food cost and popularity against the rest of its section, the classic menu-engineering way: stars, plowhorses, puzzles and dogs, on a quadrant chart with a table beside it. Each dish gets plain suggestions - reprice, reposition, rework the plate cost or cut - with the exact price that would cross the margin line and a what-if to try it. Print the whole report for the kitchen meeting. Free, no sign-in, works offline; with a free account, AI reads a photo of your menu into dishes and prices for you to confirm - your costs and sales are never sent.',
    features: ['Margin and popularity, section by section, in exact cents', 'Stars, plowhorses, puzzles and dogs on a quadrant chart', 'Plain suggestions with a what-if price that crosses the line', 'Sales CSV with a column mapper, AI menu reading, a printable report'],
    audience: 'Owners, chefs and managers of independent restaurants',
    status: 'testing',
  },
  {
    slug: 'punch',
    name: 'Punch',
    // The original 📌 (U+1F4CC), on no other card.
    emoji: '\u{1F4CC}',
    // A rebuild of the 2026-11-17 drop, which had a signal red #d00000 and a
    // blueprint blue #0044d6. Rechecked against today's cards, both were too
    // close: the red was 10.0 in CIE Lab from Spotted's rebuilt #ea0000
    // (18.4 from Rep's #b91c1c, 19.4 from Spar's, 19.6 from Pickup's), the
    // blue 6.7 from Rep's #1d4ed8 (8.7 from First Day's and Ajar's #4338ca,
    // 8.9 from Duohunt's). Every red, maroon and brick that holds white text
    // is taken (searched over the whole RGB cube), so the nearest colour
    // 20+ from every card is a dusty rose, #ae5887 (moved 73.5): 20.4 from
    // Rush's #8a6078 and Sniff's, 20.5 from Jars's, 20.7 from Waterfall's.
    // The blue moved 26.2 to a brighter cobalt, #003dff: 20.2 from Settle's
    // #6d28d9, 24.3 from Chaser's, 26.2 from First Day's. Both are 20+ from
    // Snug's, Ladle's, Spotted's, Reset's, Trek's and Stars'. White text
    // holds 4.62:1 and 6.75:1. The app itself keeps the original red and
    // blue.
    color: '#ae5887',
    color2: '#003dff',
    dropped: '2026-11-22',
    tagline: 'Walk the job, pin every fix on a photo, close it out with a before-and-after the client signs.',
    blurb: 'For contractors, remodelers, builders and handymen at the end of a job. Photograph each room and drop a numbered pin on every fix - its trade, priority, due date and a few words. Move each one from open to fixed to verified, with the after photo beside the before; hand each sub a list of their own fixes, highest priority first, as text to share or a page to print. When the walk is done the client signs on your phone, and the closeout prints with every room, every before-and-after and the signature. Free, no sign-in, works offline, and the photos never leave the phone; with a free account two phones on one job stay in step, merged pin by pin.',
    features: ['Numbered pins on each room’s photo: trade, priority, due date, note', 'Open, fixed, verified - the after photo beside the before', 'A list for each sub by trade, to share or print', 'The client signs on the phone; a printable closeout'],
    audience: 'Contractors, remodelers, builders and handymen',
    status: 'testing',
  },
  {
    // Built on Erik's own ask (2026-11-23), so it takes the next drop slot
    // whatever the business/everyday alternation says; see its CLAUDE.md.
    slug: 'asfiled',
    name: 'As Filed',
    // The link emoji (U+1F517), on no other card.
    emoji: '\u{1F517}',
    // Both colours were searched over the whole RGB cube against today's 69
    // cards: with white text held at 4.5:1 only a handful of regions are
    // still 20+ in CIE Lab from every card. An electric violet, #8200fe:
    // 23.8 from Settle's #6d28d9, 24.0 from Punch's #003dff, 35.4 from
    // Chaser's. A near-black wine, #280010: 21.9 from Hike's #4a1942, 22.6
    // from Flight's #3d1f0c, 22.9 from Triage's. The two are 117.6 apart.
    // White text holds 6.21:1 and 19.13:1. The app's one accent is the
    // violet.
    color: '#8200fe',
    color2: '#280010',
    dropped: '2026-11-23',
    tagline: 'What big tech’s public filings say - every number with its filing, every link with the exact quote.',
    blurb: 'For investors, analysts, students and anyone curious how big tech connects. Eighty-one companies - the S&P 500’s information technology sector, plus Amazon, Alphabet, Meta, TSMC and ASML - from chip equipment to cloud and IT services, read from their own annual reports: revenue, gross margin, R&D, capital spending and inventory over a dozen years, where the money comes from, and how much rides on a few customers. Then the patterns across the chain, and a map of who names whom as supplier, customer, partner or competitor. Every figure opens the filing it came from on sec.gov, and every line on the map shows the exact sentence, who said it, the document, the section and the date - a link the documents do not state is not drawn. From public filings. Not investment advice. Free, no sign-in, nothing to type.',
    features: ['A dozen years of each company’s own reported figures, charted', 'Every number opens its filing: form, period, accession number', 'A map of stated relationships - tap a line for the exact quote', 'Patterns across the chain: inventory, R&D, capital spending, customers'],
    audience: 'Investors, analysts, students and anyone curious how big tech connects',
    status: 'testing',
    // Built on Erik's ask, outside the business/everyday alternation:
    // never counts as its date's daily drop (scripts/drop.js guard).
    onAsk: true,
  },
  {
    slug: 'arrivals',
    name: 'Arrivals',
    // The landing plane (U+1F6EC), on no other card.
    emoji: '\u{1F6EC}',
    // Searched over the whole RGB cube against today's 70 cards: with white
    // text held at 4.5:1, the only regions still 20+ in CIE Lab from every
    // card are an olive green and a band of violets and orchids. A dusk
    // sky, then - the hour the Wednesday flights land. A dusk violet,
    // #8660d6: 20.2 from Jars's #5b2fb3, 20.5 from Duo Hunt's #3b3fc4, 20.6
    // from Spotted's #7b5dae. An orchid, #be44a8: 21.8 from Inside Joke's
    // #a21caf, 21.9 from Feedfix's #a3136a and Sorted's #7a2f8f. The two are
    // 32.3 apart. White text holds 4.51:1 and 4.58:1. The app's one accent
    // is the violet, deepened to #6a46c9 where it carries text on white.
    color: '#8660d6',
    color2: '#be44a8',
    dropped: '2026-11-25',
    tagline: 'Who lands when, and who’s picking them up - the whole family’s arrival board on every phone.',
    blurb: 'For families and friends converging on one house - a holiday, a wedding, a reunion, a weekend away. Name the gathering, send one link, and everyone adds their own flight, train, bus or drive - or one person adds them all. The board sorts every arrival by time in the house’s own time zone, whatever zone it was typed in, and one tap says on the way, delayed 40 minutes, landed or here. Pickups shows who still needs a ride, two pickups at different airports in the same hour, and which ones could be a single run; a driver claims a ride in a tap and sees their own runs for the day. Paste or screenshot a booking confirmation and it fills in the arrival as a draft to check. Free, no sign-in, no phone numbers or emails collected, and the gathering deletes itself two weeks after it ends.',
    features: ['A live arrivals board, by day, in the house’s time zone', 'One tap: on the way, delayed, landed, here', 'Who needs a ride, clashes, and pickups that could be one run', 'Paste or screenshot a confirmation to fill in a draft'],
    audience: 'Families and friends travelling to one place',
    status: 'testing',
  },
  {
    // The 2026-11-26 Thanksgiving holiday drop: the job the day creates.
    slug: 'baste',
    name: 'Baste',
    // The turkey (U+1F983), on no other card.
    emoji: '\u{1F983}',
    // Searched over the whole RGB cube against today's 71 cards: with white
    // text held at 4.5:1, what is still 20+ in CIE Lab from every card is a
    // sliver of olive green and a band of magentas and violets. So: the
    // herbs and the cranberry. A sage green, #5c8200: 20.1 from Dibs's and
    // Chorus's #3f6212, 21.0 from Trek's #218721, 27.2 from Reset's. A
    // cranberry magenta, #dc00ae (the nearest free colour to cranberry):
    // 22.0 from Stars's #da0185 and Arrivals's #be44a8, 23.1 from Inside
    // Joke's #a21caf. The two are 140.8 apart. White text holds 4.52:1 and
    // 4.51:1. The app's one accent is the green, deepened to #476800 where
    // it carries text on white.
    color: '#5c8200',
    color2: '#dc00ae',
    dropped: '2026-11-26',
    tagline: 'One oven, nine dishes, dinner at four - the whole day worked backward, on every phone in the kitchen.',
    blurb: 'For whoever is cooking the big dinner - Thanksgiving today, Christmas and Easter after it. Say when you eat, how many ovens you have and what you’re making: a turkey by weight, stuffed or not, ham, the sides, the rolls, the pies, or your own dishes. Baste works every dish backward from dinner into one timeline - prep, in, out, rest - and fits the oven: two dishes that need it at different temperatures at once are flagged with fixes to tap, like using the turkey’s rest for the sides, sharing at one temperature with the time marked as an estimate, making it ahead or moving it to the stovetop. On the day it is a live now-and-next list with countdowns; “running late” pushes everything that depends on it, and if dinner has to move it says so. Helpers join with one link, see the same timeline, claim a dish or a step, and guests add what they’re bringing. Paste or photograph a recipe and it fills in a dish as a draft to check. Free, no sign-in, in Fahrenheit or Celsius; times are estimates - use a thermometer.',
    features: ['The whole day worked backward from dinner, fitted to your oven', 'Oven conflicts flagged, each with fixes to tap', 'A live now-and-next list; “running late” pushes what depends on it', 'One link for helpers: claim a dish, tick a step, add what you’re bringing'],
    audience: 'Whoever is cooking the big holiday dinner, and their helpers',
    status: 'testing',
  },
  {
    // The 2026-11-27 Black Friday holiday drop: the job the day creates for
    // a small shop.
    slug: 'doorbuster',
    name: 'Doorbuster',
    // The shopping bags (U+1F6CD U+FE0F), on no other card.
    emoji: '\u{1F6CD}\u{FE0F}',
    // Searched over the whole RGB cube against today's 72 cards: with white
    // text held at 4.5:1, what is still 20+ in CIE Lab from every card is
    // one sliver of electric violet and magenta. So both colours come from
    // it. An electric violet, #c009f9: 20.1 from As Filed's #8200fe, 26.0
    // from Settle's #6d28d9. A magenta, #cf06d5: 20.1 from Inside Joke's
    // #a21caf, 23.1 from Baste's #dc00ae. The two are 20.7 apart. White
    // text holds 4.52:1 and 4.53:1. The app's one accent is the violet,
    // deepened to #8f00c2 where it carries text on white.
    color: '#c009f9',
    color2: '#cf06d5',
    dropped: '2026-11-27',
    tagline: 'Will this deal make money? Know your break-even before the sign goes up.',
    blurb: 'For the shop owner who feels they have to run a Black Friday deal - a gift shop, a boutique, a bakery, a bike shop, a bookshop. Add what you sell (the price, what it costs you, how many you’d usually sell) and type the deal you’re thinking of: percent off, an amount off, buy 2 get 1, a bundle, or spend and save. Doorbuster shows what the shopper pays, what you make on each before and after, and the break-even in plain words - “you usually sell 20 and make $240; at 30% off you need to sell 45, 2.3x as many, before this makes you a cent more”. It says when a deal sells below cost and what each one needs in the same basket to pay for itself, when the stock can’t reach the break-even, and offers up to three kinder shapes of the same deal from your own items, to apply in a tap and undo. Then it prints an honest shelf sign, and on the day every phone at the counter taps +1: a bar to break-even, the stock left, and afterwards what the sale really made. Staff join with one link and see prices and stock - never your costs. Paste or photograph a price list and it fills in draft items to check. Free, no sign-in; every figure is an estimate from your own usual numbers.',
    features: ['The break-even for every deal, in plain words, before the sign goes up', 'Up to three kinder shapes of the same deal, to apply in a tap and undo', 'An honest printable sign, a post and a one-line text for each deal', 'A live +1 tally on every phone at the counter - staff never see costs'],
    audience: 'Small shop owners planning a Black Friday or Small Business Saturday deal, and their staff',
    status: 'testing',
  },
  {
    // The 2026-11-28 Small Business Saturday holiday drop: the job the day
    // creates for a street of shops.
    slug: 'stroll',
    name: 'Stroll',
    // The admission tickets (U+1F39F U+FE0F), on no other card.
    emoji: '\u{1F39F}\u{FE0F}',
    // Searched over the whole RGB cube against today's 73 cards: with white
    // text held at 4.5:1, NOTHING is 20+ in CIE Lab from every card any
    // more (Doorbuster took the last sliver). So the rule is loosened, as
    // little as it can be: 20+ from every card whose own test demands 20
    // of every other card (Snug, Ladle, Spotted, Reset, Trek, Stars, Punch,
    // Arrivals, Baste, Doorbuster), and otherwise the colours FARTHEST from
    // every card. A main-street brick, #b06042: 18.3 from First Day's
    // #a8401a, the nearest; 20.6 from Snug's #924a4c. An awning sage,
    // #647c5c: 18.4 from Sprout's #2d6a3e, the nearest; 20.6 from Rush's
    // #826c4a. The two are 47.9 apart. White text holds 4.57:1 and 4.59:1.
    // The app's one accent is the brick, deepened to #9c4a2f where it
    // carries text on white.
    color: '#b06042',
    color2: '#647c5c',
    dropped: '2026-11-28',
    tagline: 'A shop-local passport for your street: a stamp at every counter, a prize at the end.',
    blurb: 'For whoever is rallying a street of independent shops for Small Business Saturday - a main-street association, a market organizer, or the one shop owner who said they’d sort it. Name the passport, list the shops, say how many stamps finish it and what the prize is. Stroll makes a sign for every counter, each with its own square to scan and a four-letter code, and one poster to start a passport - they print one to a page. Shoppers point their phone’s camera at a sign: no app, no sign-up, just a first name, and the stamp lands on their passport. Each shop can offer passport holders a perk. Finished passports go into the prize draw, with one more entry for every extra shop; the server rolls the dice, and the winner’s phone shows a claim code to match against yours. You see what a paper card never told you: how many passports, how many stamps, and visits shop by shop and day by day. Free, no sign-in, no AI; Stroll never asks a shopper for an email or a phone number, and a passport deletes itself a month after its last day.',
    features: ['A printable sign for every counter - scan the square for a stamp', 'No app, no sign-up for shoppers: a first name is all it keeps', 'A fair prize draw, with a claim code on the winner’s phone', 'Live counts for the organizer: passports, stamps, visits by shop'],
    audience: 'Main-street associations, market organizers and shop owners running a shop-local event',
    status: 'testing',
  },
  {
    // The 2026-11-29 drop: an everyday one (Stroll, the day before, was a
    // business drop).
    slug: 'champ',
    name: 'Champ',
    // The trophy (U+1F3C6), on no other card.
    emoji: '\u{1F3C6}',
    // Searched over the whole RGB cube against today's 74 cards, by
    // Stroll's rule (nothing is 20+ in CIE Lab from every card any more):
    // 20+ from every card whose own test demands 20 of every other card,
    // and otherwise the colours FARTHEST from every card. A blue-ribbon
    // blue, #0000ff: 18.1 from As Filed’s #8200fe, the
    // nearest; 23.3 from Punch’s #003dff. A midnight
    // aubergine, #18002a: 19.4 from Hike’s #4a1942, the nearest;
    // 19.5 from Tieout’s #13294b. The two are
    // 109.6 apart. White text holds 8.59:1 and 19.58:1. The app's one
    // accent is the blue, softened to #1f3fd0 where it carries text on
    // white.
    color: '#0000ff',
    color2: '#18002a',
    dropped: '2026-11-29',
    tagline: 'Run the tournament from your phone: the bracket, the tables and who’s up next.',
    blurb: 'For whoever ends up running the ping-pong tournament in the garage, the cornhole in the yard, the pool night at the pub or the Mario Kart on the sofa. Name it, pick a knockout bracket or a round robin where everyone plays everyone, and add the players - or send one link and let people add themselves. Tap Start and the server shuffles the draw, works out the byes and puts the first matches on your tables. Anyone playing taps who won, with the score or without: the bracket moves on, the next match is called to the table that just came free, and each phone tells its own player “you’re on now, Table 2, v Leo” or how many matches are ahead. A round robin keeps the table, with the tie-breaks worked out. At the end there is a champion to share. Free, no sign-in, no app; first names only, and the tournament deletes itself a month after its last result.',
    features: ['A knockout bracket or a round robin - any number of players, byes worked out', 'Matches called to each table as it comes free', 'Anyone playing taps who won; every phone moves on at once', 'Each phone tells its own player when they’re up, and who they play'],
    audience: 'Families, friends, clubs and offices running a tournament for fun',
    status: 'testing',
  },
  {
    // The 2026-11-30 drop: a business one (Champ, the day before, was an
    // everyday drop). December is when shops count their stock.
    slug: 'aisle',
    name: 'Aisle',
    // The package (U+1F4E6), on no other card.
    emoji: '\u{1F4E6}',
    // Searched over the whole RGB cube against today's 75 cards, by
    // Stroll's rule (nothing is 20+ in CIE Lab from every card any more):
    // 20+ from every card whose own test demands 20 of every other card,
    // and otherwise the colours FARTHEST from every card that still suit a
    // stock room. A stock-room green, #008858: 16.3 from Shelflife's
    // #2f6b3a, the nearest; 16.5 from Sprout's #2d6a3e. A cardboard brown
    // gone dark, #4c0400: 18.9 from Tally's #72290c, the nearest; 19.2
    // from Tipout's #6b1530. The two are 83.8 apart. White text holds
    // 4.50:1 and 15.85:1. The app's one accent is the green, deepened to
    // #00704a where it carries text on white.
    color: '#008858',
    color2: '#4c0400',
    dropped: '2026-11-30',
    tagline: 'Count the whole shop in an afternoon - and what’s off gets counted again.',
    blurb: 'For the shop owner facing the year-end stock count - a gift shop, a bike shop, a bakery’s dry store, a market stall’s lock-up. Paste your stock list straight from a spreadsheet (the item, how many the books say, what one costs), split into sections like front shelves, counter and back room. Send one link: staff join with a first name, take a section and tap + as they count. It’s a blind count unless you say otherwise - counters don’t see what the books say, and never see a cost. A count that matches the books is done; one that doesn’t is flagged for a second count, and when two counts agree, that’s the number. Something on the shelf that isn’t on the list gets added in a tap. Numbers counted in a back room with no signal are kept on the phone and sent when it’s back. You see every difference, biggest money first, what’s on the shelves at cost, what’s short and over, and the shrink - then download it all as a CSV for the accountant. Free, no sign-in, no AI; first names only, and a count deletes itself a month after its last change.',
    features: ['Paste your stock list; every phone takes a section and taps to count', 'A blind count: counters never see the books or a cost', 'What doesn’t match is counted again - two counts that agree are the number', 'Differences in units and money, stock at cost, shrink - and a CSV'],
    audience: 'Small shop owners and their staff doing a year-end or monthly stock count',
    status: 'testing',
  },
  {
    // The 2026-12-01 drop: an everyday one (Aisle, the day before, was a
    // business drop). December is white elephant season - the office
    // party, the family, the cousins on a video call.
    slug: 'yoink',
    name: 'Yoink',
    // The elephant (U+1F418), on no other card.
    emoji: '\u{1F418}',
    // Searched over the whole RGB cube against today's 76 cards, by
    // Stroll's rule (nothing is 20+ in CIE Lab from every card any more):
    // 20+ from every card whose own test demands 20 of every other card,
    // and otherwise the colours FARTHEST from every card. A ribbon violet,
    // #a844e4: 18.4 from Settle's #6d28d9, the nearest; 18.6 from Inside
    // Joke's #a21caf. An elephant grey with a plum cast, #584060: 17.6
    // from Rush's #8a6078, the nearest; 17.6 from Hike's #4a1942. The two
    // are 71.7 apart. White text holds 4.55:1 and 9.06:1. The app's one
    // accent is the violet, deepened to #7a2bc0 where it carries text on
    // white.
    color: '#a844e4',
    color2: '#584060',
    dropped: '2026-12-01',
    tagline: 'Run the white elephant from your phone: whose turn, who has what, and what’s locked.',
    blurb: 'For whoever is running the white elephant this December - the office party, the family, the cousins on a video call. It’s the gift swap where you open one or steal someone else’s, and by the fifth gift nobody remembers whose turn it is or how many times the waffle iron has been stolen. Name the swap, add the players - or send one link and let people add themselves - and tap Start: the server shuffles the order, so nobody can say you picked who goes last. Whoever is up opens a gift or steals one; steal from someone and they go straight away. Every phone shows who has what, how many steals each gift has left and which are locked for good, and each phone tells its own player “you’re up”. At the end the first player gets the one trade they never had. Playing apart? Everyone wraps a gift here first - nobody, the organizer included, sees what’s inside until it’s opened - and the end shows who posts what to whom. Free, no sign-in, no AI; first names only, and a swap deletes itself a month after its last move.',
    features: ['Whose turn it is - and each phone tells its own player “you’re up”', 'Who has what, steals left on every gift, and what’s locked for good', 'The order drawn by the server; the rules enforced, so no arguments', 'In one room or apart: wrap gifts in secret, open by number'],
    audience: 'Offices, families and friends running a white elephant gift swap - together or over a video call',
    status: 'testing',
  },
  {
    // The 2026-12-02 drop: a business one (Yoink, the day before, was an
    // everyday drop). From Friction's rising problem "Company hardware
    // assigned to employees never gets returned at offboarding".
    slug: 'handback',
    name: 'Handback',
    // The laptop (U+1F4BB), on no other card.
    emoji: '\u{1F4BB}',
    // Searched over the RGB cube against today's 77 cards, by Stroll's
    // rule: 20+ in CIE Lab from every card whose own test demands 20 of
    // every other card, and otherwise the colours FARTHEST from every
    // card. An ultramarine, #0000b0: 17.9 from Sieve's #5b21b6, the
    // nearest. A signal pink, #e80064: 17.0 from Rave's #e11d48, the
    // nearest. The two are 100.5 apart. White text holds 12.91:1 and
    // 4.55:1. The app's one accent is the ultramarine.
    color: '#0000b0',
    color2: '#e80064',
    dropped: '2026-12-02',
    tagline: 'Every laptop, key and badge back when someone leaves - with a receipt for both of you.',
    blurb: 'For the office manager or founder at a small company who finds out, three weeks after someone left, that the laptop went with them. Paste the kit list you already have - what it is, its tag, what it cost, who has it - and Handback sorts laptops from keys and builds the register. Everyone gets a link of their own that shows only their own things, to confirm what they hold or say “that one isn’t mine”. When someone gives notice, pick their last day: their link turns into a hand-back list where they say how each thing is coming - bringing it in, posting it (with the tracking reference), can’t find it. You check each one in as it arrives and note its condition; the board shows who is late, what is still out and what it’s worth. A reminder is written for you, firmer as the days pass and never a threat. When the last thing is home, both of you hold the same receipt with a reference to quote. Free, no sign-in, no AI; names and kit only - never an email, a phone number or a home address.',
    features: ['Paste your kit list: laptops, keys and badges sorted, people made for you', 'Each person’s own link: confirm what they hold, or say how it’s coming back', 'Who is late, what is still out and what it’s worth - and the reminder, written', 'Check it in on arrival; both sides get the same receipt'],
    audience: 'Office managers, founders and IT-of-one at small companies handing out laptops, phones, keys and badges',
    status: 'testing',
  },
  {
    slug: 'seated',
    name: 'Seated',
    // The chair (U+1FA91), on no other card.
    emoji: '\u{1FA91}',
    // A dinner table's own pair: a wine red, #780444, and candle amber,
    // #b4600c - each the farthest free colour in its hue from today's 78
    // cards (14.1 from Jars' #a3215e and 14.5 from Zoned's #a3420c, the
    // nearest), 20+ in CIE Lab from every card whose own test demands 20
    // of every other card. White text holds 11.06:1 and 4.55:1. The app's
    // one accent is the wine red.
    color: '#780444',
    color2: '#b4600c',
    dropped: '2026-12-04',
    tagline: 'Who sits where - sorted. The couples together, the feud apart, Grandma at the head.',
    blurb: 'For whoever is hosting the big dinner and has been rearranging the same thirteen names on the back of an envelope. Draw your tables - round, long, or long with a seat at each end - and paste the guest list a household to a line. Say who should sit together and who really shouldn\u2019t, put Grandma at the head and lock her there, lock the kids at their own table. Then tap \u201cSeat everyone\u201d: everyone is dealt in so that as few wishes as possible are broken, and the page says plainly which ones are. Move anyone by hand - tap them, tap a seat, two people swap. Send one link and each guest types their name to find their table and who is beside them; they see who sits where and never your wishes. Place cards print from the same page. Free, no sign-in, no AI; first names only - never an email, a phone number or an address.',
    features: ['Round or long tables, drawn - tap a guest, tap a seat', 'Wishes: these two together, those two apart; lock anyone in place', '\u201cSeat everyone\u201d in one tap - and it says which wishes it couldn\u2019t keep', 'One link: each guest finds their seat - and never sees a wish'],
    audience: 'Anyone hosting a holiday dinner, a wedding table or a big family lunch',
    status: 'testing',
  },
  {
    slug: 'shred',
    name: 'Shred',
    // The wastebasket (U+1F5D1), on no other card.
    emoji: '\u{1F5D1}\uFE0F',
    // Stroll's rule again: 20+ in CIE Lab from every card whose own test
    // demands 20 of every other card, and otherwise the colours FARTHEST
    // from every card. A filing-cabinet green, #004400: 16.4 from
    // Feedfix, the nearest. A midnight navy, #000068: 16.9 from Haul, the
    // nearest. White text holds 11.50:1 and 17.50:1. The app's one accent
    // is the green.
    color: '#004400',
    color2: '#000068',
    // Built on 2026-12-04 by the run for 2026-12-03, which had been
    // missed: it sits after Seated in this list (so it is drop #80) and
    // carries the day it was for.
    dropped: '2026-12-03',
    tagline: 'Know what you keep, how long - and prove you deleted it.',
    blurb: 'For the office manager, ops lead or founder at a small company who has a data-retention policy in a drawer and no idea whether anyone follows it. Paste the kinds of personal data you hold - rejected CVs, payroll, CCTV, the newsletter list - with how long each is kept; leave a period out and Shred offers a starting point, marked as a suggestion until someone checks it. One link goes to whoever signs the schedule off: they approve it as it stands or ask for changes, and if a period changes later the page says that row is no longer approved. Each owner gets a link of their own showing only their rows and exactly what is due - “Delete what was collected before June 3” - and one tap records it: who, when, how many, with a reference. Put a row on hold when a dispute means nothing may be deleted. The schedule and the evidence download as CSV for the auditor, the insurer or the customer’s questionnaire. Free, no sign-in, no AI. It names kinds of data, never a record; it deletes nothing itself; and its suggestions are not legal advice.',
    features: ['Paste what you hold: categories sorted, a starting period offered and marked', 'An approver’s link: approve it as it stands - a later change shows as not approved', 'Each owner’s own link: what to delete, to the date, and one tap to record it', 'Legal holds, late chips, and evidence with a reference - as CSV'],
    audience: 'Office managers, ops leads and founders at small companies who hold customer and staff data and get asked how long they keep it',
    status: 'testing',
  },
  {
    slug: 'envelope',
    name: 'Envelope',
    // The envelope (U+2709), on no other card.
    emoji: '\u2709\uFE0F',
    // Stroll's rule again: 20+ in CIE Lab from every card whose own test
    // demands 20 of every other card, and otherwise the colours FARTHEST
    // from every card. A stamp red, #d04058: 15.8 from Pencil, the
    // nearest. A plum, #7c0064: 14.9 from Glowup, the nearest. White
    // text holds 4.61:1 and 10.29:1. The app's one accent is the plum.
    color: '#d04058',
    color2: '#7c0064',
    dropped: '2026-12-05',
    tagline: 'Holiday tips, sorted: who to thank, how much, and what to ask the bank for.',
    blurb: 'For anyone who stands at the cash machine every December wondering what you are supposed to give the cleaner, the sitter, the dog walker, the door staff and the mail carrier. Tap everyone who helps you through the year and Envelope shows the custom for each - \u201cone visit\u2019s worth\u201d, \u201c$20 to $80\u201d - and the rules that are not customs, like the mail carrier\u2019s: a gift worth $20 or less, never cash. Set a budget and \u201cTrim to fit\u201d brings everyone down by the same share, while whoever you lock keeps their amount. Then one trip to the bank: \u201cAsk for 11 \u00d7 $20, 1 \u00d7 $10, 2 \u00d7 $5\u201d, and which notes go in whose envelope. A line for each card is written for you to copy out by hand. Send one link to your other half and you both tick envelopes off as they are handed over - nobody thanked twice, nobody missed. Next December the list is still there, with what you gave last year. Free, no sign-in, no AI; first names and amounts only - never an email, a phone number or an address. The amounts are customs, not rules.',
    features: ['The custom for 21 kinds of helper - and the rules that aren\u2019t customs', 'A budget and \u201cTrim to fit\u201d: the same share off everyone you haven\u2019t locked', 'The bank run: exactly which notes, envelope by envelope', 'One link for your household - tick each off, and keep it for next year'],
    audience: 'Anyone who tips the people who help them through the year - and never knows how much',
    status: 'testing',
  },
  {
    slug: 'chit',
    name: 'Chit',
    // The credit card (U+1F4B3), on no other card.
    emoji: '\u{1F4B3}',
    // Stroll's rule again: 20+ in CIE Lab from every card whose own test
    // demands 20 of every other card, and otherwise the colours FARTHEST
    // from every card. A holly-berry claret, #700014: 15.3 from Aisle,
    // the nearest. A holly-leaf green gone dark, #1c3400: 15.6 from
    // Tally, the nearest. White text holds 12.36:1 and 13.63:1. The
    // app's one accent is the claret.
    color: '#700014',
    color2: '#1c3400',
    dropped: '2026-12-06',
    tagline: 'Gift cards without the system: sell one from your phone, and know what every one has left.',
    blurb: 'For the caf\u00e9, bookshop, salon or market stall whose gift cards are a pad of paper certificates and a notebook nobody trusts - in the month most of them are sold. Start a book with the shop\u2019s name and sell a card in a few taps: any amount from $1 to $500, a first name and a message if they like. Every card gets a code like K7QF-M2XD and a link of its own - print it, or let the buyer send it on, and whoever holds it sees what is left. At the counter, type the code or scan the card, take what they are spending, and the balance is right on every phone: two tills can never spend the same money, and a tap sent twice takes once. Staff get one link that sells and redeems under their own first name and never shows the list of cards or the totals. You see what you owe to the cent - sold = spent + cancelled + still owed, always - what today\u2019s till should show (\u201c2 cards sold for $75 ($50 cash, $25 card). $9.99 paid with gift cards.\u201d), and a spreadsheet for the accountant. Free, no sign-in, no AI. It records the card and never takes the payment; first names only - never an email, a phone number or a card number. Cards never expire.',
    features: ['Sell a card in a few taps: a code, a link of its own, a card to print', 'Type the code or scan it: take a bit at a time, the balance right on every phone', 'A till link for staff: sell and redeem under their name - never the list or the totals', 'What you owe to the cent, what today\u2019s till should show - and a CSV'],
    audience: 'Small shops, caf\u00e9s, salons and market stalls that sell gift cards on paper',
    status: 'testing',
  },
  {
    slug: 'perch',
    name: 'Perch',
    // The elf (U+1F9DD), on no other card.
    emoji: '\u{1F9DD}',
    // Stroll's rule again: 20+ in CIE Lab from every card whose own test
    // demands 20 of every other card, and otherwise the colours FARTHEST
    // from every card. A felt-hat red, #e0002c: 14.7 from Rave, the
    // nearest. A moss green, #608040: 14.7 from Dibs, the nearest. White
    // text holds 4.99:1 and 4.51:1. The app's one accent is the red,
    // deepened to #b00020 where it carries text.
    color: '#e0002c',
    color2: '#608040',
    dropped: '2026-12-08',
    tagline: 'Where does the elf go tonight? An idea for every night, and a tick once it has moved.',
    blurb: 'For every parent who has sat bolt upright at 11pm because the elf is exactly where it was this morning. Tick what is in the house - toilet roll, tape, toy cars, a tree - and Perch deals an idea to every night up to Christmas Eve: 30 seconds on a school night, something bigger on a Saturday, nothing twice, and nothing that needs flour you don\u2019t have. Tonight\u2019s is on the first screen with a little note from the elf to copy out by hand; \u201cAnother idea\u201d or \u201cSomething quicker\u201d swaps it. Send one link to the other grown-up and whoever moves it taps \u201cMoved it\u201d - the other phone says so. Forgot? The morning after has a line to say (\u201cit was too foggy to fly\u201d) and a ten-second save. Small feet on the stairs: \u201cHide\u201d turns the screen into a shopping list, and the tab only ever says Perch. Christmas Eve is a goodbye. Free, no sign-in, no AI; two first names - yours and the elf\u2019s - and never a word about your children.',
    features: ['63 hand-written ideas, dealt from what\u2019s in the house: quick on school nights, bigger at weekends', '\u201cMoved it\u201d: one link for both grown-ups, so nobody wonders who did', 'Forgot? A line to say in the morning - and a ten-second save', '\u201cHide\u201d: small feet on the stairs and the screen is a shopping list'],
    audience: 'Parents with an elf to move every night of December - and no ideas left by the 8th',
    status: 'testing',
  },
  {
    // The 2026-12-09 drop: a business one (Perch, the day before, was an
    // everyday drop). From Friction's rising problem "Payment file
    // validation (NACHA/ISO 20022 pain.001) handed off with unclear
    // results".
    slug: 'preflight',
    name: 'Preflight',
    // The check mark (U+2705), on no other card.
    emoji: '\u2705',
    // Stroll's rule again: 20+ in CIE Lab from every card whose own test
    // demands 20 of every other card, and otherwise the colours FARTHEST
    // from every card. A stamp red, #c45044: 14.9 from Drill, the
    // nearest. A printer's ink, #140400: 16.5 from Lanes, the nearest.
    // White text holds 4.59:1 and 20.06:1. The app's one accent is the
    // red, deepened to #a83a2e where it carries text.
    color: '#c45044',
    color2: '#140400',
    dropped: '2026-12-09',
    tagline: 'Check a payment file before the bank does - and hand it off with a clear yes or no.',
    blurb: 'For whoever builds the ACH or wire file at a small company or in a lender\u2019s back office - and whoever has to approve it without really being able to read it. Drop in a NACHA ACH file or an ISO 20022 pain.001 XML file and Preflight checks every record and every total on your own device: line lengths, routing check digits, batch and file totals, the entry hash, dates that fall on a weekend or a Federal Reserve holiday, payments that look like doubles. It says what is wrong in plain words, with the line it is on - \u201cbatch 1\u2019s control record says $16,441.50 in credits; its entries add to $16,541.50\u201d - and never changes the file. Then hand it off: one link shows the approver what was checked. They drop in their own copy, Preflight confirms it is the same file byte for byte by its fingerprint, and they approve it or send it back with a line saying why - you see the answer, and whether they checked a copy. Free, no sign-in, no AI. The file never leaves your device: a hand-off carries counts, totals and which checks failed - never an account number or the name of anyone being paid. A clean result is not the bank\u2019s approval.',
    features: ['77 checks on NACHA and pain.001 files - run on your device, the file never sent', 'What is wrong in plain words, with the line and the field marked', 'One link for the approver: their copy confirmed the same file, byte for byte', 'Approved or sent back, by name - and whether they checked a copy'],
    audience: 'Finance and payment-ops people at small companies, lenders and servicers who build or approve ACH and wire files',
    status: 'testing',
  },
  {
    // The 2026-12-10 drop: an everyday one (Preflight, the day before, was
    // a business drop). No holiday in the table and an empty ideas inbox;
    // mid-December is cookie-swap season.
    slug: 'dozen',
    name: 'Dozen',
    // The cookie (U+1F36A), on no other card.
    emoji: '\u{1F36A}',
    // Stroll's rule again: 20+ in CIE Lab from every card whose own test
    // demands 20 of every other card, and otherwise the colours FARTHEST
    // from every card. A dark cocoa, #4c1820: 15.1 from Tipout, the
    // nearest. A milk-carton blue, #0058fc: 14.3 from Rep, the nearest.
    // White text holds 14.40:1 and 5.52:1. The app's one accent is the
    // cocoa, dark enough to carry text as it is.
    color: '#4c1820',
    color2: '#0058fc',
    dropped: '2026-12-10',
    tagline: 'The cookie swap, sorted: who’s baking what, how many - and what’s in it.',
    blurb: 'For whoever is running the cookie swap this December, and the group chat that still hasn’t settled who is making the snickerdoodles. Start a swap, say how many of each cookie everyone takes home, and send one link. Dozen does the sum - eight bakers, half a dozen each, a few to taste: bake 48 - and keeps it right as people join; tell it your recipe makes 24 and it says two batches. Everyone picks a cookie under a first name, and no two are the same: the second person to type “snickerdoodle cookies” is told Chidi already has them. Stuck? There are 40 ideas, and the ones already taken drop off the list. Each baker ticks what is in theirs - milk, egg, wheat, peanuts, tree nuts, soy, sesame - so anyone can tap what they must avoid and see which plates are fine, which are not, and which to ask about. On the day, print a card for every plate and vote for the favourite: one vote each, never your own, and nobody sees a count until the host announces it. The recipes are there afterwards. Free, no sign-in, no AI; first names only - never an email or a phone number. What is in a cookie is the baker’s word, not a promise.',
    features: ['One link: everyone picks a cookie, and no two are the same', 'How many to bake, worked out as people join - and in batches of your recipe', 'What’s in each one: tap what you avoid, see what you can eat', 'A card for every plate, a secret vote for the favourite, the recipes after'],
    audience: 'Anyone hosting or baking for a cookie swap - friends, neighbours, the office, the school',
    status: 'testing',
  },
  {
    // The 2026-12-11 drop: a business one (Dozen, the day before, was an
    // everyday drop). No holiday in the table, an empty ideas inbox and
    // nothing spiking in Friction; mid-December is when a small business
    // finds out which W-9s it never collected.
    slug: 'payee',
    name: 'Payee',
    // The card index (U+1F4C7), on no other card.
    emoji: '\u{1F4C7}',
    // Stroll's rule again: 20+ in CIE Lab from every card whose own test
    // demands 20 of every other card, and otherwise the colours FARTHEST
    // from every card. A form-ink blue, #00008c: 16.0 from Sniff, the
    // nearest. A mulberry, #6c304c: 14.9 from Tipout, the nearest. White
    // text holds 15.23:1 and 9.70:1. The app's one accent is the blue.
    color: '#00008c',
    color2: '#6c304c',
    dropped: '2026-12-11',
    tagline: '1099s, sorted before January: who needs one, who doesn\u2019t - and whose W-9 you\u2019re still missing.',
    blurb: 'For the owner or bookkeeper of a small business who finds out every January that half the contractors never sent a W-9. Paste who you paid this year - one line a payment is fine, Payee adds them up - and each payee gets an answer with its reason: a 1099-NEC, a 1099-MISC, or no form at all because they are under $2,000 for 2026 (it was $600 for 2025), a corporation, or were paid by card. The exceptions are in: a lawyer gets one even as a corporation, and so do medical payments. Then the chase. Every payee has a link of their own and a message written for you to send; they say what kind of business they are, that the form is on its way, and whether the amount matches their own records - \u201cSam says $3,100 doesn\u2019t match\u201d shows up before you file, not after. The first screen counts down to the day the forms are due (Monday, February 1, 2027) and says how many W-9s are still to come. Your accountant gets one read-only link or a spreadsheet: every form, its box, its amount. Free, no sign-in, no AI. There is nowhere to type a tax number, an address or a bank detail, and one pasted by mistake is refused. It files nothing itself, and it is not tax advice.',
    features: ['Paste who you paid: 1099-NEC, 1099-MISC or no form - with the reason', 'A link for each payee: their business type, \u201cW-9 sent\u201d, and whether the amount matches', 'A countdown to the due date, and whose W-9 is still to come', 'One read-only link or a spreadsheet for your accountant - never a tax number'],
    audience: 'Owners and bookkeepers of small businesses that pay contractors, freelancers, a landlord or a lawyer',
    status: 'testing',
  },
  {
    // The 2026-12-12 drop: an everyday one (Payee, the day before, was a
    // business drop). No holiday in the table and an empty ideas inbox;
    // the fortnight before Christmas is when streets, choirs, offices and
    // families go carolling.
    slug: 'carol',
    name: 'Carol',
    // The musical notes (U+1F3B6), on no other card.
    emoji: '\u{1F3B6}',
    // Stroll's rule again: 20+ in CIE Lab from every card whose own test
    // demands 20 of every other card, and otherwise the colours FARTHEST
    // from every card. A midnight blue, #00184c: 14.2 from Tells, the
    // nearest. An advent violet, #8800b8: 14.9 from Yoink, the nearest.
    // White text holds 17.00:1 and 7.67:1. The app's one accent is the
    // blue.
    color: '#00184c',
    color2: '#8800b8',
    dropped: '2026-12-12',
    tagline: 'Carolling without the song sheets: every phone on the leader’s verse - and a note to start on.',
    blurb: 'For whoever is leading the carols this year - the street, the choir’s night out, the office, the family round the tree - and for everyone squinting at one photocopy between four. Pick the songs: start from the eight everyone knows or build a set from 24 carols, choose how many verses of each, and Carol says about how long it will run. Send one link. Whoever opens it has the words on their own phone - no account, no app, nothing to print - and when you tap Next, every phone moves to the next verse with you. Nobody has a piano on a doorstep, so each carol has the note it starts on: tap, and the phone sounds it, in a key most groups can manage; lower or raise it if the sopranos complain. Anyone can add a first name and ask for a carol, and you see who asked. The screen stays awake while you sing, the words come in three sizes, and the whole songbook works with no signal. Afterwards: what you sang. Free, no sign-in, no AI; first names only. Every carol in the book was in print before 1910 - nothing newer is there, on purpose.',
    features: ['One link: the words on every phone, on the verse the leader is on', '“Hear the note”: the first note of every carol, lower or higher if you need', 'A set list from 24 carols: your order, your verses, about how long it runs', 'Anyone can ask for a carol - and the songbook works with no signal'],
    audience: 'Anyone leading or joining carols - neighbours, choirs, schools, offices, families',
    status: 'testing',
  },
  {
    // Built on Erik's ask (approved 2026-12-12), OUTSIDE the daily
    // alternation, like Inside Joke, Flight and As Filed: an AI learning
    // app. It carries the date 2026-12-12, the day he approved it, so the
    // daily run on 2026-12-13 still builds its own drop; that day's daily
    // drop sits before it (two drops on one date order by their place
    // here), and the next regular drop is still the opposite kind of the
    // newest DAILY drop, not of this one.
    slug: 'fluent',
    name: 'Fluent',
    // The graduation cap (U+1F393), on no other card.
    emoji: '\u{1F393}',
    // Stroll's rule again: 20+ in CIE Lab from every card whose own test
    // demands 20 of every other card, and otherwise the colours FARTHEST
    // from every card. A deep plum, #400048: 14.4 from Tells, the
    // nearest. A moss, #585c3c: 14.2 from Stroll, the nearest. White
    // text holds 16.01:1 and 6.97:1. The app's one accent is the plum.
    color: '#400048',
    color2: '#585c3c',
    dropped: '2026-12-12',
    tagline: 'Understand AI, then use it well: short lessons from zero to advanced, with practice.',
    blurb: 'For curious professionals and builders who use AI every day and want to know what is actually going on - and for anyone who keeps hearing \u201cagents\u201d, \u201cRAG\u201d and \u201cMCP\u201d and nodding. Three paths, Beginner to Advanced: 36 lessons you can read in a few minutes each, on how models work (tokens, context windows, hallucination and how to check, embeddings, tool use, agents, evals), how to use them well (clear instructions, examples, structured output, cost, caching, human review) and the Model Context Protocol, from what it is to writing a server and keeping it safe. Every lesson ends with a quick check that explains the answer. Then make it stick: quizzes that draw a different set each time, flashcards that come back just before you forget them, a streak, and a ring for each path. Ten longer articles for the theory; a glossary of 99 terms you can tap from any lesson; a \u201cWhat\u2019s new\u201d feed of changes worth knowing. And hands-on: rewrite a weak prompt and mark it against a rubric, spot the security hole in an MCP setup, and copy working code for the Claude API and MCP servers - each guide says which documentation it was checked against, and when. Free, no sign-in, and no AI is called: your progress stays on your device, and a free account only carries it to your other ones.',
    features: ['36 short lessons in three paths, each with a quick check and its explanation', 'Quizzes, spaced flashcards, a streak and a progress ring - Continue in one tap', 'Hands-on: prompt rewrites, MCP exercises and copy-ready code, dated and sourced', 'Ten longer articles, a 99-term glossary and a \u201cWhat\u2019s new\u201d feed'],
    audience: 'Professionals and builders who want to understand and use AI properly, from zero to advanced',
    status: 'testing',
    // Built on Erik's ask, outside the business/everyday alternation:
    // never counts as its date's daily drop (scripts/drop.js guard).
    onAsk: true,
  },
  {
    // The 2026-12-13 drop: a business one (Carol, the newest daily drop
    // before it, was an everyday drop; Fluent was built on Erik's ask and
    // does not count). No holiday in the table, an empty ideas inbox and
    // nothing spiking in Friction; mid-December is when every small shop
    // is asked fifty times a day whether an order will arrive in time.
    slug: 'cutoff',
    name: 'Cutoff',
    // The delivery truck (U+1F69A), on no other card.
    emoji: '\u{1F69A}',
    // Stroll's rule again: 20+ in CIE Lab from every card whose own test
    // demands 20 of every other card, and otherwise the colours FARTHEST
    // from every card. A parcel-paper kraft, #986e36: 14.8 from Chapter,
    // the nearest. A postmark ink, #3e2436: 15.2 from Triage, the nearest.
    // White text holds 4.55:1 and 13.90:1. The app's one accent is the
    // ink. (A 4-step grid had six free colours left, all of them this
    // ink; the kraft came from a 2-step grid.)
    color: '#986e36',
    color2: '#3e2436',
    dropped: '2026-12-13',
    tagline: 'The last day to order in time for Christmas - worked out, and counting down.',
    blurb: 'For the small shop - candles, prints, cakes, a market stall with a website - that answers the same message fifty times every December: “if I order today, will it get here in time?” Say the day it has to arrive, the hour you stop taking the day’s orders and the days you pack, then add each way an order gets to someone: standard post, express, your own delivery round, pickup at the counter. Cutoff counts back through packing days, carrier days, weekends and the six holidays carriers take off, keeps a day to spare, and gives the last moment to order for each - “Standard shipping: order by Tue, Dec 15 at 2 PM” - with the working shown. Publish it and your customers get one page that counts down, in your time and theirs, and crosses each option off as it closes. You get the line for the top of your site, a post, a sign to print for the counter, and an answer to paste when someone asks what happens if they order right now. Shut for a day? Add it and every date moves. Free, no sign-in, no AI. It holds a shop’s name, its dates and your first name - never a customer or an order. The dates are your estimate from your carrier’s usual times, not a carrier’s guarantee.',
    features: ['The last moment to order for each option - with the working shown', 'One page for customers that counts down, in your time and theirs', 'The banner line, a post, a sign for the counter - and a reply to paste', 'Packing days, weekends, carrier holidays, days you’re shut, a day to spare'],
    audience: 'Small shops, makers and market stalls that post, deliver or hand over orders in December',
    status: 'testing',
  },
  {
    // Built on Erik's ask (2026-12-13, "do a cloud drop right now"),
    // OUTSIDE the daily alternation, like Inside Joke, Flight, As Filed
    // and Fluent: the first drop built and shipped by a cloud session with
    // no VM. Cutoff is that day's daily drop and sits before it. The app
    // was picked as the next daily drop would be: an everyday one (Cutoff,
    // the newest daily drop, is a business one), no holiday in the table,
    // the ideas inbox not read (no token in the session); twelve days
    // before Christmas is when the presents are bought and nobody has
    // counted the batteries. The next regular drop is still the opposite
    // kind of the newest DAILY drop, not of this one.
    slug: 'included',
    name: 'Included',
    // The battery (U+1F50B), on no other card.
    emoji: '\u{1F50B}',
    // Stroll's rule again: 20+ in CIE Lab from every card whose own test
    // demands 20 of every other card, and otherwise the colours FARTHEST
    // from every card. A charge blue, #006ef4: 14.8 from Rep, the
    // nearest. A battery brass, #787842: 14.4 from Rush, the nearest.
    // White text holds 4.63:1 and 4.60:1. The app's one accent is the
    // blue. (A 2-step grid had 48 free colours left.)
    color: '#006ef4',
    color2: '#787842',
    dropped: '2026-12-13',
    tagline: 'Batteries not included? Sorted before the big morning.',
    blurb: 'For whoever is in charge of the presents - and has stood in a kitchen at 6 AM with a remote-control car, no AA batteries and a child. List what you’ve bought: tap a usual one (a remote-control car, a talking toy, a console, a bike) or type your own, and say what it takes. Included adds every battery up by size - “14 AA - 4 packs of 4” - leaves out the ones that come in the box, and adds a spare pack if you want one; tick each size off at the shop, or copy the list into a message. Then the night before, as a checklist: what to charge, what to build and about how long that will take, and what needs an update and an account before anyone can play - a new console can want an hour of downloading. It also says when to go and find the small screwdriver. A ring fills as each present is ready, with the days left beside it. Doing it with someone? One link puts the same list on both phones, and a tick on one shows on the other. It works for a birthday too: the day is yours to set. Free, no sign-in, no AI. The list stays on your phone unless you share it, and holds a present’s name and a first name - nothing else. The counts for the usual presents are guesses; the box is right.',
    features: ['Every battery added up by size - “14 AA, 4 packs of 4” - minus what’s in the box', 'The night before: what to charge, build and update, and how long it takes', 'A ring that fills as each present is ready, and the days left', 'One link puts the list on two phones - no account for either'],
    audience: 'Parents, grandparents and anyone giving presents that need batteries, charging or building',
    status: 'testing',
    // Built on Erik's ask, outside the business/everyday alternation:
    // never counts as its date's daily drop (scripts/drop.js guard).
    onAsk: true,
  },
  {
    // The 2026-12-14 drop: an everyday one (Cutoff, the newest daily drop
    // before it, was a business drop; Included was built on Erik's ask and
    // does not count). No holiday in the table, and the ideas inbox was
    // not read (the session had no token); the week before Christmas is
    // when families pack the car for somebody else's house.
    slug: 'packed',
    name: 'Packed',
    // The luggage (U+1F9F3), on no other card.
    emoji: '\u{1F9F3}',
    // Stroll's rule again: 20+ in CIE Lab from every card whose own test
    // demands 20 of every other card, and otherwise the colours FARTHEST
    // from every card. A luggage oxblood, #480026: 14.1 from Hike, the
    // nearest. A dusk plum, #744678: 14.1 from Yoink, the nearest. White
    // text holds 16.11:1 and 7.27:1. The app's one accent is the oxblood.
    // (A 2-step grid had three free colours left; these are two of them.)
    color: '#480026',
    color2: '#744678',
    dropped: '2026-12-14',
    tagline: 'The packing list everyone can tick - and the last things to grab on the way out.',
    blurb: 'For whoever packs for the whole family - and finds out two hours down the road that nobody brought the charger, the baby’s comforter or the presents. Say where you’re going, the day you leave, how many nights and whether it’s cold, mild or hot, then who’s coming: adults, children, a baby. Packed starts a list for each of them - five tops for four nights, a coat and gloves if it’s cold, more nappies than seems reasonable - and one for everyone: tickets, medicines, snacks, the presents. Change anything; the lists it starts with are guesses. Send one link and everybody ticks their own bag on their own phone, no account, and you can see who hasn’t started. Some things can’t go in until the morning - the toothbrush, the phone charger, the toy they sleep with - so those wait on their own short list, next to the jobs on the way out: heating down, bins out, door locked. A ring fills as the bags do, with the days left beside it. Coming home? One tap unticks it all and you pack the same list again. Free, no sign-in, no AI. The list stays on your phone unless you share it, and holds first names and what goes in each bag - nothing else.',
    features: ['A list for each adult, child and baby - sized for your nights and the weather', 'One link: everyone ticks their own bag, and you see who hasn’t started', 'The morning list: what couldn’t go in last night, then the jobs on the way out', 'Pack for the way home: one tap and the same list starts again'],
    audience: 'Families and anyone packing for more than one person - a holiday visit, a weekend away, a first trip with a baby',
    status: 'testing',
  },  {
    // The 2026-12-15 drop: a business one (Packed, the day before, was an
    // everyday drop). No holiday in the table, the ideas inbox was not
    // read (the session had no token) and nothing spiking or rising in
    // Friction; mid-December is when the self-employed remember that the
    // year's mileage log is a shoebox of fuel receipts.
    slug: 'odo',
    name: 'Odo',
    // The motorway (U+1F6E3), on no other card.
    emoji: '\u{1F6E3}️',
    // Stroll's rule, RELAXED for the first time: 20+ in CIE Lab from every
    // card whose own test demands 20 of every other card, and otherwise
    // the colours FARTHEST from every card - but no colour that holds
    // white text is 14 from every card any more, so these are simply the
    // two farthest. A road-at-dusk indigo, #402c5c: 14.0 from Yoink, the
    // nearest. A tarmac aubergine, #140018: 13.7 from Triage, the
    // nearest. White text holds 12.12:1 and 20.14:1. The app's one accent
    // is the indigo.
    color: '#402c5c',
    color2: '#140018',
    dropped: '2026-12-15',
    tagline: 'The mileage log you’ll actually keep - and the year added up for your accountant.',
    blurb: 'For anyone who drives for their own business - a florist’s van, a plumber, a mobile hairdresser, a rep - and rebuilds the year’s mileage every January from fuel receipts and guesswork. Log a trip when you park: the day, where from, where to, what for and how far. Type the distance, or the odometer before and after; “there and back” counts it double. The trips you make every week - shop to the wholesaler, shop to the bank - are saved as usual trips, and one tap logs today’s. Go a week without logging and Odo says so, while you can still remember. Then the year: every month as a bar, the total by purpose, and - if you type the rate your tax authority allows - what it is worth, to the cent. Your accountant gets a spreadsheet with every trip and the total, or a summary to paste. Put the log on a link and it opens on your other phone, your computer or your bookkeeper’s. Miles or kilometres. Free, no sign-in, no AI. It never asks where you are - you type the places as you’d say them - and the log stays on your phone unless you put it on a link. It is a record, not tax advice, and it does not know this year’s rate: you do.',
    features: ['Log a trip in a few taps - a distance, or the odometer before and after', 'Usual trips: one tap logs today’s run to the wholesaler', 'The year by month and by purpose - and what it’s worth at your rate', 'A spreadsheet of every trip for your accountant, or one link'],
    audience: 'The self-employed and small businesses that drive for work: trades, deliveries, mobile services, reps',
    status: 'testing',
  },  {
    // The 2026-12-16 drop: an everyday one (Odo, the day before, was a
    // business drop). No holiday in the table and the ideas inbox was not
    // read (the session had no token); the week before the last posting
    // days is when the card list gets written - and when a card arrives
    // from someone who is not on it.
    slug: 'stamped',
    name: 'Stamped',
    // The postbox (U+1F4EE), on no other card.
    emoji: '\u{1F4EE}',
    // Stroll's rule, relaxed as at Odo: 20+ in CIE Lab from every card
    // whose own test demands 20 of every other card, and otherwise the
    // colours FARTHEST from every card - no colour that holds white text
    // is 14 from every card any more. A sealing-wax brown, #602e18: 13.9
    // from Tally, the nearest. An ink navy, #00004e: 14.0 (13.98) from
    // Tells, the nearest. White text holds 11.04:1 and 18.92:1. The
    // app's one accent is the brown.
    color: '#602e18',
    color2: '#00004e',
    dropped: '2026-12-16',
    tagline: 'The Christmas card list: who’s written, who’s posted - and who sent you one first.',
    blurb: 'For whoever writes the cards - and has ever opened one from the Hendersons on the 20th and realised they are not on the list. Type the names, or paste them one a line: “The Hendersons”, “Auntie Bea”. Say which are going abroad and which you will hand over, and put them in groups: family, friends, neighbours, work. Then tick as you go - written, posted. Stamped counts the stamps still to buy, with the ones for abroad counted apart and the hand-delivered ones left out, and puts the cards going overseas at the top, because they have to go first. When a card arrives, tick “Got theirs”: anyone who has sent you one and not had yours jumps to the top of the list, under a heading that does not mince words. Set the last day to post and the first screen counts down to it. Two of you writing them? One link puts the same list on both phones. In January, “Next year” clears every tick and keeps every name. Free, no sign-in, no AI. It holds names and never an address - one typed by mistake is refused; your address book keeps those - and the list stays on your phone unless you share it. It does not know the post office’s last posting dates: look yours up and type it in.',
    features: ['Written, posted, “got theirs”: three ticks for every name', '“They sent one. You haven’t.” - at the top, before it’s too late', 'The stamps still to buy, with abroad counted apart and by-hand left out', 'One link for two phones - and “Next year” keeps the names'],
    audience: 'Anyone who sends Christmas cards - and whoever in the house ends up writing them',
    status: 'testing',
  },  {
    // The 2026-12-17 drop: a business one (Stamped, the day before, was an
    // everyday drop). No holiday in the table, nothing spiking or rising
    // in Friction, and the ideas inbox was not read (the session had no
    // token). The week before Christmas on purpose: the returns start on
    // the 26th, and the Saturday help will be the one asked.
    slug: 'returnable',
    name: 'Returnable',
    // The repeat arrows (U+1F501), on no other card.
    emoji: '\u{1F501}',
    // Stroll's rule, relaxed as at Odo: 20+ in CIE Lab from every card
    // whose own test demands 20 of every other card, and otherwise the
    // colours FARTHEST from every card - no colour that holds white text
    // is 14 from every card any more. A till-receipt magenta, #7a008c:
    // 14.0 (13.996) from Inside Joke, the nearest. A returns-desk rose, #c04e68:
    // 13.7 (13.75) from Kindly, the nearest. White text holds 9.52:1 and
    // 4.63:1. The app's one accent is the magenta.
    color: '#7a008c',
    color2: '#c04e68',
    dropped: '2026-12-17',
    tagline: '“Can I return this?” One answer at the till, whoever is behind it.',
    blurb: 'For a small shop where the returns policy lives in the owner’s head - and the Saturday help, on the 27th of December, is the one being asked. Set the rules once: how many days, and what a customer gets with a gift receipt, with no receipt, with an opened box, with a sale item. Add a holiday window if you give one - bought from the first of November, back until mid-January. Then, at the till, tap what is on the counter: receipt, gift receipt or none; the day it was bought; opened, on sale, faulty. Returnable gives one answer - refund, exchange or store credit, or no - with the rule behind it, the last day it could have come back, and a line to say out loud. Log the answer in one tap, with the value if you like, and the log shows the week: how many came back, how much, and why. It also writes the policy out in plain words for a sign by the till or the bottom of a receipt. Put the shop on a link and every till and phone gives the same answer and adds to one log. Free, no sign-in, no AI. The log never holds a customer’s name or what they brought back - there is nowhere to type it. It applies the rules you set: it is not legal advice and does not know consumer law where you trade, which may give customers more, above all when something is faulty.',
    features: ['Set the policy once: days, gift receipts, no receipt, opened, sale', 'At the till: a few taps, one answer, the reason and a line to say', 'A holiday return window that knows when it closes', 'A log of what came back and why - and the policy in plain words for a sign'],
    audience: 'Small shops and market stalls - gifts, clothes, books, toys, homeware - and whoever is on the till after Christmas',
    status: 'testing',
  },  {
    // The 2026-12-18 drop: an everyday one (Returnable, the day before,
    // was a business drop). No holiday in the table, nothing spiking in
    // Friction, and the ideas inbox was not read (the session had no
    // token). A week before Christmas: the family is coming, and the
    // sums are done on the back of an envelope the night they arrive.
    slug: 'bunked',
    name: 'Bunked',
    // The bed (U+1F6CF), on no other card.
    emoji: '\u{1F6CF}\u{FE0F}',
    // Stroll's rule, relaxed as at Odo: 20+ in CIE Lab from every card
    // whose own test demands 20 of every other card, and otherwise the
    // colours FARTHEST from every card - no colour that holds white text
    // is 14 from every card any more. A wooden-bedstead tan, #9e6a4c:
    // 13.7 (13.71) from Cutoff, the nearest. A blanket sage, #567e74:
    // 13.6 (13.61) from Boxed, the nearest. White text holds 4.55:1 and
    // 4.53:1. These were the last two colours at 13.5 or more: the next
    // card cannot reach it. The app's one accent is the tan.
    color: '#9e6a4c',
    color2: '#567e74',
    dropped: '2026-12-18',
    tagline: 'Everyone’s coming to stay. Who sleeps where - every night, sorted.',
    blurb: 'For whoever is hosting - nine people, five places to sleep, and a plan that lives in one head until the night everyone arrives. List what there is: the spare-room double, the bunks, the sofa bed, the air mattress, and how many each sleeps. Add who is coming: a first name, the day they arrive and the day they go. Put each person in a bed, and Bunked tells you which are free for their whole stay and who they would be sharing with. Then step through the nights. Every room, every bed, who is in it. It says, plainly, what is still to sort: three in the double on the 24th, Nell with nowhere to sleep, and that on the fullest night you are one place short - while there is still time to borrow an air mattress. It also writes the list nobody remembers: which beds to make up before the first guest, and which to change when one visitor follows another. Copy the whole plan into the family chat, or put it on a link so everyone can see where they are sleeping - and argue about it before they arrive. Free, no sign-in, no AI. First names only, and the plan stays on your phone unless you share it.',
    features: ['Every bed, bunk, sofa and air mattress - and how many each sleeps', 'Step through the nights: who is where, and how full the house is', 'Double-booked beds, people with nowhere yet, and how many places short', 'The sheets: what to make up, and what to change between guests'],
    audience: 'Anyone with family or friends coming to stay - Christmas, a wedding weekend, a holiday let, a full house',
    status: 'testing',
  },  {
    // The 2026-12-19 drop: a business one (Bunked, the day before, was an
    // everyday drop). No holiday in the table, nothing spiking or rising
    // in Friction, and the ideas inbox was not read (the session had no
    // token). The Saturday before Christmas: the week every shop is asked
    // "are you open on the 24th?" on five different channels.
    slug: 'shutters',
    name: 'Shutters',
    // The placard (U+1FAA7), on no other card.
    emoji: '\u{1FAA7}',
    // Stroll's rule, relaxed as at Odo: 20+ in CIE Lab from every card
    // whose own test demands 20 of every other card, and otherwise the
    // colours FARTHEST from every card. No colour that holds white text
    // is 13.5 from every card any more (Bunked took the last two), so
    // this card's floor is 13.2. A painted-shutter plum, #883a84: 13.3
    // (13.27) from Sorted, the nearest. A weathered-wood grey, #767462:
    // 13.5 (13.47) from Stroll, the nearest. White text holds 7.03:1 and
    // 4.72:1. The app's one accent is the plum.
    color: '#883a84',
    color2: '#767462',
    dropped: '2026-12-19',
    tagline: 'Your holiday opening hours, said once: a sign, the words to paste, and an “open now” link.',
    blurb: 'For a small shop, cafe or salon in the week everyone asks “are you open on Christmas Eve?” - on the phone, by message, under a post, at the door. Set your usual week once. Then the days that are different: shut at two on the 24th, closed the 25th and 26th, a late night on the 23rd - the usual holidays are a tap. Shutters turns that into three things that always agree. A sign to print for the door, with the special days big enough to read from the pavement. The same hours as words, to paste on your website, your map listing, a post and your email footer. And a link for customers that answers the actual question: “Open until 2pm”, or “Closed - opens Monday at 9am”, with the next two weeks underneath. Change a day and the link changes with it. The customers’ link can only read; a second link, for you and your staff, changes the hours. Free, no sign-in, no AI. Your hours stay on your phone unless you put them on a link. It does not update your map listing or any other site for you - paste the words there - and “open now” goes by the clock of the phone that is looking.',
    features: ['Your usual week, and the days that are different - the usual holidays are a tap', 'A sign to print for the door', 'The same hours as words, to paste everywhere', 'A customers’ link: “Open until 2pm” - and the next two weeks'],
    audience: 'Small shops, cafes, salons, studios and market stalls - anyone whose hours change over the holidays',
    status: 'testing',
  },  {
    // The 2026-12-20 drop: an everyday one (Shutters, the day before, was
    // a business drop). No holiday in the table and the ideas inbox was
    // not read (the session had no token). Five days before Christmas:
    // the presents are bought, hidden in six places, and nobody wrote
    // down which.
    slug: 'stashed',
    name: 'Stashed',
    // The old key (U+1F5DD), on no other card.
    emoji: '\u{1F5DD}\u{FE0F}',
    // Stroll's rule, relaxed as at Odo: 20+ in CIE Lab from every card
    // whose own test demands 20 of every other card, and otherwise the
    // colours FARTHEST from every card. Nothing reaches 13 any more, so
    // this card's floor is 12.8. A ribbon crimson, #c6004a: 12.9 (12.85)
    // from Envelope, the nearest. A midnight violet, #1e003a: 13.0
    // (12.98) from Fluent, the nearest. White text holds 6.00:1 and
    // 18.81:1. The app's one accent is the crimson.
    color: '#c6004a',
    color2: '#1e003a',
    dropped: '2026-12-20',
    tagline: 'Where did you hide it? Every present, every hiding place - and a list to fetch them by.',
    blurb: 'For whoever hides the presents - and has ever found one in the wardrobe in March. Write each one down as you hide it: the scooter, for Mia, in the garage. The usual hiding places are a tap, and so is anyone already on the list. Stashed shows each person’s pile, and says plainly when one is shorter than another, while there is still a shopping day left. It lists what still needs wrapping, and then the ones that are wrapped but have no name on - because by Christmas Eve every parcel looks the same. Then, on the night, the part that matters: a list to fetch them by, one hiding place at a time. The garage: two. Top of the wardrobe: three. Tick each as you carry it down, until it says there is nothing left in a hiding place. A present with no place written down is flagged, so you can go and look now rather than at midnight. Two of you hiding things? One link puts the same list on both phones. Free, no sign-in, no AI. The list stays on your phone unless you share it, and the tab only ever says “Stashed” - but there is no lock on it, so mind who borrows your phone.',
    features: ['Every present: what, who for, and where you hid it', 'The piles, side by side - and who is two short', 'What still needs wrapping, and what is wrapped with no name on', 'On the night: fetch them one hiding place at a time, until nothing is left'],
    audience: 'Anyone hiding presents from the rest of the house - Christmas, birthdays, any surprise with more than one hiding place',
    status: 'testing',
  },  {
    // The 2026-12-21 drop: a business one (Stashed, the day before, was an
    // everyday drop). No holiday in the table, nothing spiking or rising
    // in Friction, and the ideas inbox was not read (the session had no
    // token). The last shopping week: the queue at the barber, the deli
    // counter and the gift-wrap table is out of the door.
    slug: 'nextup',
    name: 'Nextup',
    // The bellhop bell (U+1F6CE), on no other card.
    emoji: '\u{1F6CE}\u{FE0F}',
    // Stroll's rule, relaxed as at Odo: 20+ in CIE Lab from every card
    // whose own test demands 20 of every other card, and otherwise the
    // colours FARTHEST from every card. This card's floor is 12.5. A
    // counter slate, #3c444e: 12.6 (12.60) from Leash, the nearest. A
    // dark oxblood, #321a1a: 12.8 (12.84) from As Filed, the nearest.
    // White text holds 9.86:1 and 16.18:1. The app's one accent is the
    // slate.
    color: '#3c444e',
    color2: '#321a1a',
    dropped: '2026-12-21',
    tagline: 'Take a number - without the machine. A walk-in queue, and a board customers can watch.',
    blurb: 'For a counter with a line out of the door: a barber the Saturday before Christmas, a deli, a repair desk, a gift-wrap table. One tap gives the next ticket - a first name and how many, if you want them. “Call 14” calls the next; then Done, or didn’t answer. Two of you serving? Put the queue on a link and both phones run the same one, and calling the same customer twice is not possible. The same link has a second half for customers: a board that shows who is being served and the numbers waiting, to put on a sign by the door or open on a screen. A customer types the number they were given and sees their own place: “3 ahead of you”. Once three people have been served it adds how long, worked out from how long people have really been taking - or type your own minutes. So they can go and finish their shopping instead of standing in your doorway. The board can only read, and it is never sent a name: numbers only. Free, no sign-in, no AI. It sends nobody a message - people look when they like - and the wait is an estimate, not a promise.',
    features: ['One tap gives the next number; “Call 14” calls the next', 'Two phones, one queue - and nobody is called twice', 'A board for customers: now serving, and “3 ahead of you”', 'The wait worked out from how long people have really been taking'],
    audience: 'Barbers, delis, repair desks, clinics’ front desks, market stalls - any small counter with walk-ins and a rush',
    status: 'testing',
  },  {
    // The 2026-12-22 drop: an everyday one (Nextup, the day before, was a
    // business drop). No holiday in the table and the ideas inbox was not
    // read (the session had no token). Three days before Christmas dinner:
    // the group chat has three people on roast potatoes and nobody on
    // pudding.
    slug: 'platter',
    name: 'Platter',
    // The plate with fork and knife (U+1F37D), on no other card.
    emoji: '\u{1F37D}\u{FE0F}',
    // Stroll's rule, relaxed as at Odo: 20+ in CIE Lab from every card
    // whose own test demands 20 of every other card, and otherwise the
    // colours FARTHEST from every card. This card's floor is 12.4. A
    // candlelit violet, #7400e0: 12.4 (12.44) from Settle, the nearest. A
    // midnight navy, #000e2c: 12.5 (12.51) from Tieout, the nearest.
    // White text holds 7.45:1 and 19.11:1. The app's one accent is the
    // violet.
    color: '#7400e0',
    color2: '#000e2c',
    dropped: '2026-12-22',
    tagline: 'Who’s bringing what? The gaps, the doubles - and what the vegetarian can eat.',
    blurb: 'For whoever is hosting the big dinner and organising it in a group chat: three people on roast potatoes, nobody on pudding, and a vegetarian niece nobody planned for. Say how many of each course you are hoping for - three mains, five sides, three desserts, someone on drinks - and send one link. Everyone adds what they are bringing from their own phone: the dish, their first name, the course, and whether it is vegetarian, vegan, gluten-free or has nuts in. Platter keeps the table: each course with what is coming and how many are still needed, with an “I’ll bring one” button on every gap. It says plainly when two people are bringing the same thing - it knows “Mince pies” and “mince pie” are one dish - and when there is no vegetarian main yet. It counts what the vegetarian, the vegan and the coeliac can actually eat, and lists everything with nuts in. Copy the whole list back into the chat when it is settled. Free, no sign-in, no AI. First names only, and the plan stays on your phone unless you share it. The ticks are what each cook said - if an allergy is serious, ask them.',
    features: ['Say how many of each course you’re hoping for; guests add their own dish', 'Every gap, with “I’ll bring one” on it', 'Doubles called out: two people, one dish of roast potatoes', 'What the vegetarian, the vegan and the coeliac can eat - and what has nuts in'],
    audience: 'Anyone hosting a shared meal - Christmas dinner, a potluck, a street party, a family barbecue',
    status: 'testing',
  },
  {
    // Built on Erik's ask (late on 2026-12-22 his time, the 23rd by the
    // lab's UTC dates): a phone-first app to keep on the Home Screen, with
    // push alerts, the idea left to the builder. An everyday one: the
    // space station flies over most towns a few evenings a month, brighter
    // than any star, and almost nobody knows to look up. The next regular
    // drop is still the opposite kind of the newest DAILY drop, not of
    // this one.
    slug: 'overhead',
    name: 'Overhead',
    // The satellite (U+1F6F0), on no other card.
    emoji: '\u{1F6F0}\u{FE0F}',
    // Stroll's rule, relaxed as at Odo: 20+ in CIE Lab from every card
    // whose own test demands 20 of every other card, and otherwise the
    // colours FARTHEST from every card. This card's floor is 12.7. A
    // twilight violet, #9747ff: 12.8 (12.76) from Settle, the nearest. A
    // night plum, #2c0023: 12.8 (12.80) from Champ, the nearest. White
    // text holds 4.51:1 and 18.56:1. The app's one accent is the violet.
    color: '#9747ff',
    color2: '#2c0023',
    dropped: '2026-12-23',
    tagline: 'The sky over you, live: the space station, tonight’s planets and launches you can see.',
    blurb: 'For anyone who has looked up at a bright light gliding across the sky and wondered what it was. Pick your town and Overhead works out, for your spot on Earth, every time the International Space Station and China’s Tiangong will cross your sky in the next ten days while it is dark where you are and the station is still in sunlight: the time, where it rises, how high it climbs, how bright it should be and what the cloud forecast says. It shows where the station is right now, tonight’s Moon and planets and when each is at its best, a map of the sky that turns with your phone’s compass, rocket launches you could actually see from your yard, and the next meteor shower. Put it on your Home Screen and it sends an alert about fifteen minutes before a bright pass on a clear night. Free, no sign-in, no AI: orbits from CelesTrak, launches from The Space Devs, cloud from Open-Meteo, and the sums done here. Your place is rounded to about a kilometre and stays on your phone unless you turn alerts on.',
    features: ['Every visible pass of the space stations for ten days: when, where to look, how bright', 'An alert on your phone about 15 minutes before a bright pass on a clear night', 'Tonight’s Moon and planets, and a sky map that follows your compass', 'Rocket launches you could see from your yard, and the next meteor shower'],
    audience: 'Anyone who looks up: parents with curious kids, backyard stargazers, people within sight of a Florida launch',
    status: 'testing',
    // Built on Erik's ask, outside the business/everyday alternation:
    // never counts as its date's daily drop (scripts/drop.js guard).
    onAsk: true,
  },
  {
    // The 2026-12-23 drop: a business one (Platter, the day before, was
    // an everyday drop; Overhead, dated today, was built on Erik's ask
    // and does not count). No holiday in the table, nothing spiking in
    // Friction, and the ideas inbox was not read (the session had no
    // token). Party season: every bar has a drawer of phones, scarves
    // and single gloves, and a notebook nobody can read.
    slug: 'mislaid',
    name: 'Mislaid',
    // The scarf (U+1F9E3), on no other card.
    emoji: '\u{1F9E3}',
    // Stroll's rule, relaxed as at Odo: 20+ in CIE Lab from every card
    // whose own test demands 20 of every other card, and otherwise the
    // colours FARTHEST from every card. This card's floor is 12.1. A
    // mulberry, #58003e: 12.4 (12.38) from Waterfall, the nearest. A
    // teal, #18828c: 12.2 (12.17) from Waterfall, the nearest. White
    // text holds 14.15:1 and 4.55:1. The app's one accent is the
    // mulberry.
    color: '#58003e',
    color2: '#18828c',
    dropped: '2026-12-23',
    tagline: 'The lost property book, sorted: log it, show a board that gives nothing away, hand it back.',
    blurb: 'For the bar, café, gym or venue with a drawer of phones, scarves and single gloves and a notebook nobody can read - in the week of the year most of it is left behind. Log what is handed in with a few taps: what kind of thing, a description for staff, and where you put it. Put the book on a link and every staff phone keeps the same one, so the Tuesday shift can find what the Saturday shift logged. The same link has a second half for the public: a board that says “a phone, found Saturday evening” and nothing more - never the description, and nothing at all about the wallets and cards you keep off it - so whoever asks has to describe what they lost. Hand it back and note how they showed it was theirs: described it, unlocked it, showed ID. After the days you choose, what nobody came for is flagged to go to charity or the police. Free, no sign-in, no AI. It keeps no names and no phone numbers, and it contacts nobody.',
    features: ['Log a found thing in a few taps: what, a description, where you put it', 'A public board that shows the kind and the day - never the description', 'Hand it back with how they proved it was theirs', 'What is past your keep-by days, flagged to move on'],
    audience: 'Bars, pubs, cafés, gyms, venues, schools and offices - anywhere things get left behind',
    status: 'testing',
  },
  {
    // The 2026-12-24 drop: an everyday one (Mislaid, the day before, was
    // a business drop). Christmas Eve is not a holiday in the table and
    // the ideas inbox was not read (the session had no token). Built the
    // day before it is needed: tomorrow morning the paper flies, the tags
    // go in the bin, and by lunchtime nobody knows who gave what.
    slug: 'whofrom',
    name: 'Whofrom',
    // The love letter (U+1F48C), on no other card.
    emoji: '\u{1F48C}',
    // Stroll's rule, relaxed as at Odo: 20+ in CIE Lab from every card
    // whose own test demands 20 of every other card, and otherwise the
    // colours FARTHEST from every card. This card's floor is 12.1. A fir
    // green, #3e5e42: 12.1 (12.14) from Fluent, the nearest. A gingerbread
    // brown, #b0622c: 12.1 (12.13) from Leash, the nearest. White text
    // holds 7.28:1 and 4.54:1. The app's one accent is the green.
    color: '#3e5e42',
    color2: '#b0622c',
    dropped: '2026-12-24',
    tagline: '“Who was that one from?” Note each present as it’s opened - and tick off the thank-yous after.',
    blurb: 'For Christmas morning, when the paper flies, the tags go in the bin and by lunchtime nobody can say who gave the walkie-talkies. Note each present as it is opened: who opened it, what it was, who it was from. Names you have used come back as buttons, so most presents are three taps and a few letters - quick enough to keep up with a six-year-old. Put the list on a link and two of you can note at once, one by the tree and one on the sofa. Afterwards the Thank-yous tab has done the sorting: one note for each person who gave, listing everything they gave - “Mia to Grandma Jo: the scooter and the dinosaur book” - with a start for the note to copy and make your own, and a tick for when it is sent. It counts what is left, so the last three do not wait until February. Works for a birthday, a wedding or a baby shower. Free, no sign-in, no AI: the note starter is a fixed sentence with your words in it. First names only.',
    features: ['Note a present in seconds: who opened it, what, who from', 'Two phones noting at once on one link', 'One thank-you per giver, listing everything they gave', 'A start for each note to copy - and a tick when it’s sent'],
    audience: 'Parents on Christmas morning - and anyone opening a pile of presents: birthdays, weddings, baby showers',
    status: 'testing',
  },
  {
    // The 2026-12-25 drop: Christmas, a holiday in the table, so the drop
    // is themed for it. An everyday one (the table's seeds - a gift
    // budget, a secret Santa - are for the weeks before, and thank-you
    // notes went out the day before as Whofrom): what a full house does
    // after Christmas dinner. The ideas inbox was not read (the session
    // had no token). The names-in-a-hat game is a traditional parlour
    // game, not anyone's product.
    slug: 'hatful',
    name: 'Hatful',
    // The top hat (U+1F3A9), on no other card.
    emoji: '\u{1F3A9}',
    // Stroll's rule, relaxed as at Odo: 20+ in CIE Lab from every card
    // whose own test demands 20 of every other card, and otherwise the
    // colours FARTHEST from every card. This card's floor is 12.1. A
    // top-hat purple, #540078: 12.1 (12.12) from Tada, the nearest. A
    // violet, #7e42d8: 12.1 (12.12) from Sieve, the nearest. White text
    // holds 12.74:1 and 5.74:1. The app's one accent is the purple.
    color: '#540078',
    color2: '#7e42d8',
    dropped: '2026-12-25',
    tagline: 'Names in a hat - no pen, no paper, no peeking. The after-dinner game, on your phones.',
    blurb: 'For a full house after Christmas dinner - or any night with enough people for two teams. Everyone puts a few names in the hat: a person, a character, anything the room will know. Send one link round and each person adds from their own phone; nobody, the host included, sees what anyone else wrote, and the same thing cannot go in twice. Then one phone runs the game. Round one: describe it any way you like. Round two: the same slips, one word only. Round three: the same slips again, no words at all - act it out. The phone shows the slip, runs the clock, takes “Got it” or “Pass”, puts a passed slip back in the hat, and hands over to the next team when time is up. It keeps the score round by round and says who won. No scraps of paper, nobody recognising Grandma’s handwriting, and no arguing about the time. Free, no sign-in, no AI. First names only.',
    features: ['Everyone adds slips from their own phone - and nobody can read the hat', 'Three rounds, same slips: describe it, one word, act it out', 'The clock, “Got it” and “Pass” on one phone you hand round', 'The score kept round by round, for two to four teams'],
    audience: 'Families and friends with a full room: Christmas afternoon, New Year’s Eve, birthdays, a rainy holiday let',
    status: 'testing',
  },
  {
    // The 2026-12-26 drop: a business one (Hatful, the day before, was an
    // everyday drop). No holiday in the table, nothing spiking in
    // Friction, and the ideas inbox was not read (the session had no
    // token). The first idea - January price rises - is Hike's already.
    // The week kitchens are fullest and the clipboard by the fridge is
    // emptiest.
    slug: 'chilled',
    name: 'Chilled',
    // The thermometer (U+1F321), on no other card.
    emoji: '\u{1F321}\u{FE0F}',
    // Stroll's rule, relaxed as at Odo: 20+ in CIE Lab from every card
    // whose own test demands 20 of every other card, and otherwise the
    // colours FARTHEST from every card. This card's floor is 12.0. A deep
    // leaf green, #145a00: 12.1 (12.08) from Feedfix, the nearest. A sage,
    // #488260: 12.1 (12.08) from Sprout, the nearest. White text holds
    // 8.43:1 and 4.53:1. The app's one accent is the leaf green.
    color: '#145a00',
    color2: '#488260',
    dropped: '2026-12-26',
    tagline: 'The fridge temperature log, off the clipboard: a reading in seconds - and a record to hand over.',
    blurb: 'For the café, deli, food stall or kitchen that writes fridge and freezer temperatures on a sheet by the door - when someone remembers, in a pen that has stopped working. Name each unit with the limit you work to. Logging a check takes a few seconds: tap the unit, type what it reads, your initials are remembered. A unit that is out of range, or has gone too long without a check, is the first thing on the screen - and an out-of-range reading asks what you did about it. Put the log on a link and every staff phone logs to the same record, with the time filled in by the server, not by whoever is holding the pen. The record shows every reading by day with the bad ones marked; hand the owner or an inspector a link that can only read, or download it as a spreadsheet. A reading can be undone for fifteen minutes and then it is part of the record. Free, no sign-in, no AI. It records what you type: it does not read a thermometer, and the limits are yours - it does not know your food-safety rules.',
    features: ['Log a reading in seconds; the time is filled in for you', 'Out of range, or overdue a check: first thing on the screen', 'Every staff phone on one record', 'A read-only link and a spreadsheet for the owner or inspector'],
    audience: 'Cafés, delis, bakeries, food stalls, pubs with a kitchen, school and community kitchens',
    status: 'testing',
  },
  {
    // Drop #105, 2026-12-27: an EVERYDAY one (Chilled, the day before, was
    // a business drop). No holiday in the table, nothing spiking in
    // Friction, and the ideas inbox was not read (the session had no
    // token). Two days after Christmas: the week a household holds the
    // most gift cards it will all year, and has spent none of them.
    slug: 'unspent',
    name: 'Unspent',
    // The purse (U+1F45B), on no other card.
    emoji: '\u{1F45B}',
    // Stroll's rule, relaxed as at Odo: 20+ in CIE Lab from every card
    // whose own test demands 20 of every other card, and otherwise the
    // colours FARTHEST from every card. This card's floor is 11.8. An ink
    // slate-blue, #424866: 11.8 (11.83) from Yoink, the nearest. An
    // orchid, #ae48d0: 12.1 (12.06) from Inside Joke, the nearest. White
    // text holds 8.93:1 and 4.53:1. The app's one accent is the slate-blue.
    color: '#424866',
    color2: '#ae48d0',
    dropped: '2026-12-27',
    tagline: 'The gift cards you were given: what’s left on each - and which to spend before it runs out.',
    blurb: 'For the week after Christmas, when there are five gift cards on the kitchen counter and by March two are in a drawer and one has quietly run out. Add each card: the shop, how much is on it, who it was from and the date on the back. Take off what you spend in two taps at the till, and what is left is worked out for you. The first screen says what you have to spend in all, which card runs out soonest, which shop you hold two cards for, and which have no date written down. Put the list on a link and a partner sees the same cards and can take a spend off from their own phone. Free, no sign-in, no AI. It never asks for a card’s number or PIN - there is no box for one, and a long number typed anywhere is refused - so it cannot spend a card or look one up: what is left is your own sums, and the shop’s till has the last word.',
    features: ['What’s left on every card, and in all', 'The card that runs out soonest is always first', 'Take a spend off in two taps; undo it if you slip', 'Never a card number or PIN - there is nowhere to put one'],
    audience: 'Anyone who was given gift cards or vouchers and means to actually use them; couples and families who share them',
    status: 'testing',
  },
  {
    // Drop #106, 2026-12-28: a BUSINESS one (Unspent, the day before, was
    // an everyday drop). No holiday in the table, nothing spiking in
    // Friction, and the ideas inbox was not read (the session had no
    // token). The last week of the year: the tin gets counted, the book
    // gets closed, and a new one starts in January.
    slug: 'kitty',
    name: 'Kitty',
    // The coin (U+1FA99), on no other card.
    emoji: '\u{1FA99}',
    // Stroll's rule, relaxed as at Odo: 20+ in CIE Lab from every card
    // whose own test demands 20 of every other card, and otherwise the
    // colours FARTHEST from every card. This card's floor is 11.6. A
    // cash-tin plum, #2e1e3e: 11.6 (11.61) from Cutoff, the nearest. A
    // vermilion, #da3c26: 11.7 (11.74) from Rep, the nearest. White text
    // holds 15.31:1 and 4.51:1. The app's one accent is the plum.
    color: '#2e1e3e',
    color2: '#da3c26',
    dropped: '2026-12-28',
    tagline: 'The petty cash tin, off the notebook: every in and out - and whether what’s in the tin is what should be.',
    blurb: 'For the office, studio, shop or club with a cash tin in a drawer and a notebook nobody keeps up. Put the float in. Each time money comes out, write down how much, what for and who - a few seconds on any phone, with the time filled in for you. Kitty always shows what should be in the tin, and warns you when it drops under the mark you set. Count the tin and type what is really there: “to the cent”, or “$2.50 short” on the record, and the book carries on from what you counted. Put the book on a link and everyone who uses the tin writes in the same one. An entry can be undone for fifteen minutes and then it is part of the book, like ink. Download the whole thing as a spreadsheet for your bookkeeper, then start a new book with the balance brought forward. Free, no sign-in, no AI. It is a cash book, not accounts software: it keeps what you type, holds no receipts and works out no tax.',
    features: ['What should be in the tin, always on the first screen', 'Count it: to the cent, or short - on the record', 'Every phone writes in one book; entries set like ink after 15 minutes', 'A spreadsheet for the bookkeeper, and the balance brought forward'],
    audience: 'Small offices, studios, shops, cafés, salons, clubs, PTAs and charities with a cash tin or a float',
    status: 'testing',
  },
  {
    // Drop #107, 2026-12-29: an EVERYDAY one (Kitty, the day before, was a
    // business drop). No holiday in the table, nothing spiking in
    // Friction, and the ideas inbox was not read (the session had no
    // token). The coldest bills of the year are being run up this week,
    // and the year-end reading is the one people mean to take.
    slug: 'dial',
    name: 'Dial',
    // The electric plug (U+1F50C), on no other card.
    emoji: '\u{1F50C}',
    // Stroll's rule, relaxed as at Odo: 20+ in CIE Lab from every card
    // whose own test demands 20 of every other card, and otherwise the
    // colours FARTHEST from every card. This card's floor is 11.6. A deep
    // meter navy, #001a76: 11.6 (11.61) from Shred, the nearest. A
    // raspberry, #cc427a: 11.6 (11.64) from Takeback, the nearest. White
    // text holds 14.90:1 and 4.54:1. The app's one accent is the navy.
    color: '#001a76',
    color2: '#cc427a',
    dropped: '2026-12-29',
    tagline: 'Read the meter, see what you’re really using: units, a rate a day - and about what it cost.',
    blurb: 'For anyone who gets an estimated bill and no idea whether it is right. Add your electricity, gas and water meters, with the price of a unit if you know it. Whenever you pass one, type the number on it - ten seconds. Dial works out what you used since last time, how much a day, about what that cost, and whether you are using more or less a day than the time before. A reading lower than the last one is turned away, because a meter only goes up: the mistyped digit is caught at the meter, not on the bill. A meter nobody has read for five weeks says so. Put the list on a link and whoever is passing the meter adds the reading from their own phone. Download every reading as a spreadsheet. Free, no sign-in, no AI. It keeps the numbers you type: it does not read your meter, send anything to your supplier or know your tariff, and the cost leaves out standing charges and tax.',
    features: ['What you used, how much a day, and about what it cost', 'A mistyped digit is caught: a meter only goes up', 'More or less a day than the time before', 'One link for the household, and a spreadsheet of every reading'],
    audience: 'Households on estimated bills, renters and house-shares splitting utilities, anyone trying to use less',
    status: 'testing',
  },
  {
    // Drop #108, 2026-12-30: a BUSINESS one (Dial, the day before, was an
    // everyday drop). No holiday in the table, nothing spiking in
    // Friction, and the ideas inbox was not read (the session had no
    // token). Two days before the new leave year: the week every small
    // team starts asking who has booked August.
    slug: 'dayoff',
    name: 'Dayoff',
    // The beach with umbrella (U+1F3D6 U+FE0F), on no other card.
    emoji: '\u{1F3D6}\u{FE0F}',
    // Stroll's rule, relaxed as at Odo: 20+ in CIE Lab from every card
    // whose own test demands 20 of every other card, and otherwise the
    // colours FARTHEST from every card. This card's floor is 11.5. A sea
    // blue, #107eac: 11.6 (11.56) from Inside Joke, the nearest. A
    // periwinkle, #5a64fa: 11.6 (11.59) from Chaser, the nearest. White
    // text holds 4.56:1 and 4.53:1. The app's accent is the sea blue,
    // deepened to #0b5d80 for links and buttons.
    color: '#107eac',
    color2: '#5a64fa',
    dropped: '2026-12-30',
    tagline: 'Who’s off when: the team’s holiday chart, the days each has left - and where too many are off at once.',
    blurb: 'For the small team whose holiday chart is a spreadsheet one person keeps, or a wall planner nobody can see from home. Add the team and how many days off a year they get - one number for everyone, or their own. Everyone books their own time off from one link: a first day, a last day, a note if they like. Dayoff counts the working days, leaves out weekends, and shows how many each person has left this year, how many are still to come, and who has booked more than they have. Say how many of you can be off at once and it lists every stretch where more are: “9-13 Aug: 3 off (Ana, Ben, Cy).” Nobody can be booked off twice on the same day. Download a year as a spreadsheet for payroll. Free, no sign-in, no AI. It is a shared chart, not an approval system: nobody is asked to say yes, it counts Monday to Friday, and it does not know your public holidays or your contracts.',
    features: ['Everyone books their own time off from one link', 'Working days counted, and what each person has left', 'Too many off at once is listed before it happens', 'A year as a spreadsheet for payroll'],
    audience: 'Small teams without HR software: studios, shops, practices, trades, cafés, charities',
    status: 'testing',
  },
  {
    // Drop #109, 2026-12-31: New Year's Eve, the holiday drop, and an
    // EVERYDAY one (Dayoff, the day before, was a business drop). The
    // table's seeds were a resolution tracker and a year in review; this
    // is the thing a room full of people can do at eleven tonight, and
    // come back to in a year. Nothing spiking in Friction, and the ideas
    // inbox was not read (the session had no token).
    slug: 'sealed',
    name: 'Sealed',
    // The crystal ball (U+1F52E), on no other card.
    emoji: '\u{1F52E}',
    // Stroll's rule, relaxed as at Odo: 20+ in CIE Lab from every card
    // whose own test demands 20 of every other card, and otherwise the
    // colours FARTHEST from every card. This card's floor is 11.5. A
    // bottle green, #2a4e18: 11.5 (11.50) from Shred, the nearest. A
    // signal red, #da383c: 11.5 (11.54) from Rep, the nearest. White text
    // holds 9.54:1 and 4.55:1. The app's one accent is the bottle green.
    color: '#2a4e18',
    color2: '#da383c',
    dropped: '2026-12-31',
    tagline: 'What will next year bring? Everyone’s predictions, sealed until New Year’s Eve - then see who called it.',
    blurb: 'For tonight, around eleven, when the conversation turns to next year. Pass round one link. Everyone writes a few predictions from their own phone - who moves house, who gets a dog, what we will all be arguing about - and they go into the capsule unread. You can see who has put something in and how many; nobody can read a word, not even their own. On a link the words stay on the server and are not sent to any phone until the day it opens, and that day cannot be moved once the first prediction is in. Next New Year’s Eve, open it: read them out, mark each one “came true” or “didn’t”, and see who called the year best. It works for a birthday or a wedding too - any day up to two years off. Free, no sign-in, no AI. It is a party game, not a vault: do not seal anything that matters, and keep the link, because that is the only way back in.',
    features: ['Everyone adds predictions from one link, on their own phone', 'Sealed: no phone is sent the words before the day', 'The opening day is fixed once something is in', 'Next year: mark what came true, and see who called it'],
    audience: 'Families and friends on New Year’s Eve; any group marking a birthday, a wedding or the start of something',
    status: 'testing',
  },
  {
    // Drop #110, 2027-01-01: New Year's Day, the holiday drop, and a
    // BUSINESS one (Sealed, the day before, was an everyday drop). The
    // table's seed was a year in review for a business; this is the
    // review and the resolution together - last year's shape, and this
    // year's number shared out by it. Nothing spiking in Friction, and
    // the ideas inbox was not read (the session had no token).
    slug: 'pace',
    name: 'Pace',
    // The direct hit (U+1F3AF), on no other card.
    emoji: '\u{1F3AF}',
    // Stroll's rule, relaxed as at Odo: 20+ in CIE Lab from every card
    // whose own test demands 20 of every other card, and otherwise the
    // colours FARTHEST from every card. This card's floor is 11.4. A
    // deep magenta, #600c5e: 11.5 (11.49) from Envelope, the nearest. A
    // brick red, #cc4c32: 11.5 (11.51) from Preflight, the nearest. White
    // text holds 12.27:1 and 4.52:1. The app's one accent is the magenta.
    color: '#600c5e',
    color2: '#cc4c32',
    dropped: '2027-01-01',
    tagline: 'This year’s number, month by month: last year’s shape, each month’s share - and whether you’re on pace.',
    blurb: 'For the owner who says “I want to do 10% more this year” on the first of January and by March has no idea whether it is happening. Type in what each month of last year brought, or paste the column from a spreadsheet, and you have the year in review: the total, the best month, the quiet ones, how much of the year the best three months carried. Set this year’s target - last year plus 10%, or any number - and Pace shares it out by last year’s shape, so a shop with a big December gets a big December and a quiet February is not a failure. Then one number a month: “Behind plan by $2,898. $138,200 to go over 4 months. At this pace the year ends at about $314,979.” Put it on a link for a partner or a bookkeeper, download it as a spreadsheet, and when the year turns, this year becomes last year in one tap. Free, no sign-in, no AI. It is arithmetic on the numbers you type - a target and a pace, not a forecast and not your accounts.',
    features: ['Last year in review: the total, the best month, the quiet ones', 'This year’s target shared out by last year’s shape', 'One number a month: ahead or behind, and what is still needed', 'One link for a partner or bookkeeper; a spreadsheet to keep'],
    audience: 'Owners of small shops, cafés, studios, practices and trades who set themselves a number for the year',
    status: 'testing',
  },
];

function slugs() { return APPS.map((a) => a.slug); }
function get(slug) { return APPS.find((a) => a.slug === slug) || null; }

module.exports = { APPS, slugs, get };
