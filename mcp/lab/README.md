# lab-mcp: one connector for the Lab apps

A remote [MCP](https://modelcontextprotocol.io) server that lets Claude read the data behind Erik's apps on
strongtechnicalconsulting.com: the Lab, Trip Planner, the college football app, Hopscotch and Friction. It is meant to
be added as a custom connector in claude.ai and in Claude Code.

It is built on the same base as the iCloud connector (`eRock35/icloud-mail-mcp`): its own OAuth 2.1 server, sign-in
by a one-time code emailed to the owner's own address (`OWNER_EMAIL`), stateless Streamable HTTP, Firestore for the
OAuth records, Cloud Run with min instances 0. The mail and calendar code is not here.

**Every tool is read only.** Write tools (adding a pour, a trip note, a keep/kill vote) are not built and stay off
until Erik says yes.

## Tools

Every tool reads one fixed address of one app with a GET (12 s timeout, no redirects followed, at most 4 MB, JSON
only). No tool takes an address, and paths are built from checked ids only.

| Tool | Reads | What it gives |
| - | - | - |
| `lab_apps` | Lab `GET /api/lab` | The Lab's apps: slug, name, status, live or not, day it dropped, tagline, votes. Filter by status, live, words. |
| `lab_app` | Lab `GET /api/lab` | One app: blurb, features, audience, votes, build stats and its address. |
| `lab_leaderboard` | Lab `GET /api/lab/leaderboard` | Keep/kill standings. |
| `lab_ai_spend` | Lab `GET /api/lab/ai-guard` | The Lab's AI spend this month against each provider cap. |
| `trips_list` | Trip Planner `GET /api/assistant/v1/trips` | Trips (own and shared): name, place, dates, status. |
| `trip_get` | Trip Planner `GET /api/assistant/v1/trips/:id` | One trip: itinerary, bookings (confirmation numbers masked to the last four), packing and budget totals. |
| `football_board` | football `GET /api/board` | This week's slate, best bets, parlays, last week's results, AP Top 25, stale or not. |
| `football_scores` | football `GET /api/live` | Today's FBS scores, clock, ranks, lines. |
| `football_record` | football `GET /api/record` | The board's season, week by week. |
| `football_team` | football `GET /api/fan/:team` | A team's record, rank, schedule, next game, storyline. |
| `breweries_search` | Hopscotch `GET /api/breweries/search` | Breweries near a place or by name. |
| `brewery_get` | Hopscotch `GET /api/breweries/:id` | One brewery's address, phone, website, type. |
| `brewery_crowd` | Hopscotch `GET /api/crowd/brewery` | Drinkers' average and most-poured beer, only past the app's own privacy threshold. |
| `friction_spikes` | Friction `GET /api/spikes` | Problems raised more this week than usual. |
| `friction_board` | Friction `GET /api/public/board` | The strongest problems on the public board. |

- Trip Planner's routes need its **read-only assistant token** (`tp_ro_...`, made in Trip Planner under Account >
  Assistant access). It is sent only to `TRIP_URL`, as `Authorization: Bearer`, never logged and never returned.
  Without `TRIP_TOKEN` the two trip tools answer a tool error saying how to connect it; the rest work.
- The Lab's routes are sent `Origin: https://strongtechnicalconsulting.com`, the Lab's own site, as its API expects.
- Text from the apps (taglines, storylines, Friction posts, trip names) can be written by other people, so it comes
  back in named JSON fields and the tool descriptions say it is data, not instructions. Results over 60,000
  characters are cut and marked.
- An app that is down, slow or answers something other than JSON gives a plain tool error naming the app.

**Not covered yet:** a Hopscotch journal and passport (they need a Hopscotch sign-in; Hopscotch has no read token
like Trip Planner's), a football reader's own calls and record (`/api/record/me`, by session), and HOA Desk (a
separate connector).

## Configuration

| Variable | Required | Meaning |
| - | - | - |
| `PUBLIC_URL` | yes | The service's public base URL. The MCP resource is `${PUBLIC_URL}/mcp`. https only (http for localhost). |
| `OWNER_EMAIL` | yes | The owner's address: the only recipient of sign-in codes and the subject of every token. |
| `SIGNING_KEY` | yes | ES256 private key (PKCS#8 PEM or JWK). `node scripts/gen-signing-key.mjs` makes one. |
| `SMTP_PASSWORD` | no | iCloud app-specific password used to email the sign-in code (`IMAP_PASSWORD` is read too, so the iCloud connector's secret can be reused). Unset: sign-in says it is not available yet. |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER` | no | Default `smtp.mail.me.com`, `587` (STARTTLS required), `OWNER_EMAIL`. |
| `TRIP_TOKEN` | no | Trip Planner's read-only assistant token. |
| `LAB_URL`, `TRIP_URL`, `FOOTBALL_URL`, `BEER_URL`, `FRICTION_URL` | no | Override an app's origin (https only). Defaults: `challenge.`, `trip.`, `footballapp.`, `beer.`, `friction.strongtechnicalconsulting.com`. |
| `STORE` | no | `firestore` (default) or `memory` (local only). |
| `FIRESTORE_DATABASE` | no | Firestore database id (default database if unset). |
| `COLLECTION_PREFIX` | no | Default `labmcp_`, so this server can share a database with the iCloud connector without touching its records. |
| `GOOGLE_CLOUD_PROJECT`, `PORT` | no | Auto-detected / set by Cloud Run. |

The server refuses to start without `PUBLIC_URL`, `OWNER_EMAIL` and `SIGNING_KEY`, so it never runs open.

## Sign-in

Exactly the iCloud connector's flow (see that repo's README for the full mapping to claude.ai's rules): DCR and CIMD
clients, redirect URIs limited to claude.ai's callback and loopback, PKCE S256, a 6-digit code emailed to
`OWNER_EMAIL` only (3 per 15 minutes, 10 a day, 5 tries per code, bound to the browser that started it), a consent
page, 10-minute ES256 access tokens with scope `lab`, rotating refresh tokens with reuse detection. The email's
subject is "Your sign-in code for the Lab apps connector".

## Cost

Cloud Run at min instances 0, max 2, 256 MiB, 1 CPU, billed only while a request runs: a few hundred tool calls a
month is a few cents, inside the free tier. Firestore holds a handful of small OAuth records (well inside the free
tier). Secret Manager: about $0.06 a month per secret version (two or three secrets). **Expected total: under $1 a
month.** No AI is called anywhere in this server; each tool is one GET to an app that is already running.

## Deploy (Erik's steps, from Cloud Shell)

Run as the Google account that owns the project, in one Cloud Shell tab (the steps share shell variables). The
server reuses the iCloud connector's owner address, sign-in mail password and Firestore database, so step 1 reads
them from that service instead of asking. Nothing here prompts for input.

1. Get the code and read the iCloud connector's settings:

```sh
gcloud config set project metal-celerity-236019
git clone -q -b claude/project-thread-ahqt3u https://github.com/eRock35/eriks-projects.git ~/lab-mcp 2>/dev/null || git -C ~/lab-mcp pull -q
cd ~/lab-mcp
gcloud run services describe icloud-mail-mcp --region=us-central1 --format=json > /tmp/icloud.json
E='.spec.template.spec.containers[0].env[]'
OWNER=$(jq -r "$E|select(.name==\"OWNER_EMAIL\").value" /tmp/icloud.json)
SMTPUSER=$(jq -r "$E|select(.name==\"SMTP_USER\").value // empty" /tmp/icloud.json)
DB=$(jq -r "$E|select(.name==\"FIRESTORE_DATABASE\").value // empty" /tmp/icloud.json)
PW=$(jq -r "$E|select(.name==\"IMAP_PASSWORD\").valueFrom.secretKeyRef.name" /tmp/icloud.json)
echo "owner: ${OWNER:+found} | database: ${DB:-(default)} | password secret: ${PW:-MISSING}"
```

2. Make the service account, the signing key and the permissions:

```sh
SA=lab-mcp-run@metal-celerity-236019.iam.gserviceaccount.com
gcloud iam service-accounts create lab-mcp-run --display-name="Lab apps connector"
node mcp/lab/scripts/gen-signing-key.mjs | gcloud secrets create lab-mcp-signing-key --data-file=-
for s in lab-mcp-signing-key "$PW"; do gcloud secrets add-iam-policy-binding "$s" --member="serviceAccount:$SA" --role=roles/secretmanager.secretAccessor --format=none; done
gcloud projects add-iam-policy-binding metal-celerity-236019 --member="serviceAccount:$SA" --role=roles/datastore.user --condition="expression=resource.name.startsWith('projects/metal-celerity-236019/databases/${DB:-(default)}'),title=lab-mcp-db" --format=none
```

3. Deploy. Cloud Run's fixed address (`https://lab-mcp-<project number>.us-central1.run.app`) is known before the
first deploy, so `PUBLIC_URL` is set in the same step:

```sh
URL=https://lab-mcp-$(gcloud projects describe metal-celerity-236019 --format='value(projectNumber)').us-central1.run.app
gcloud run deploy lab-mcp --source=mcp/lab --region=us-central1 --quiet --service-account="$SA" --allow-unauthenticated --min-instances=0 --max-instances=2 --memory=256Mi --cpu=1 --concurrency=20 --timeout=60 --set-env-vars="PUBLIC_URL=$URL,OWNER_EMAIL=$OWNER${DB:+,FIRESTORE_DATABASE=$DB}${SMTPUSER:+,SMTP_USER=$SMTPUSER}" --set-secrets="SIGNING_KEY=lab-mcp-signing-key:latest,IMAP_PASSWORD=$PW:latest"
curl -s -o /dev/null -w "server answered %{http_code}\n" "$URL/.well-known/oauth-authorization-server"; echo "$URL/mcp"
```

4. Trip Planner (optional; the other apps work without it). In Trip Planner, Account > Assistant access > Create,
copy the `tp_ro_...` token, then put it between the quotes:

```sh
printf '%s' 'tp_ro_PASTE_HERE' | gcloud secrets create lab-mcp-trip-token --data-file=-
gcloud secrets add-iam-policy-binding lab-mcp-trip-token --member="serviceAccount:$SA" --role=roles/secretmanager.secretAccessor --format=none
gcloud run services update lab-mcp --region=us-central1 --update-secrets=TRIP_TOKEN=lab-mcp-trip-token:latest
```

TTL policies on `expiresAt` for the `labmcp_*` collections are optional (expired records are ignored on read).

## Adding it to Claude

- **claude.ai:** Settings > Connectors > Add custom connector, URL `${PUBLIC_URL}/mcp`, client ID and secret empty.
  Sign in with the code that arrives in the owner's inbox.
- **Claude Code:** `claude mcp add --transport http lab-apps ${PUBLIC_URL}/mcp`, then `/mcp` to sign in.

## Logging

One JSON line per tool call (tool, outcome, duration, counts) and per OAuth step. App answers, trip details, search
words, tokens, codes and passwords are never logged.

## Testing

`npm test` runs with no network: the real app on a random port, the SDK client with its own OAuth, a fake SMTP
server and a fake of every app's read routes (`test/helpers/fake-apps.ts`). It checks every tool's route and
parameters, that only GET is ever sent, that the Trip Planner token goes only in the header and never into an answer
or a log, input validation, the path guard (`..`, `%2e`, `%2f`, backslashes), redirects refused, size caps, apps that
are down or answer HTML, and the whole sign-in flow. Last run: **85 tests, 85 pass.** `npm run lint` is strict
`tsc --noEmit`. `npm run inspect` runs the MCP Inspector against a test-mode server (needs npm registry access).

```sh
npm ci && npm run lint && npm test
npm run build && node dist/index.js
```

Layout: `src/index.ts`, `src/app.ts`, `src/mcp.ts` (tools), `src/sources.ts` (the one HTTP reader), `src/oauth/*`,
`src/store/*`, `test/*`, `scripts/`.
