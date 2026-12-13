# Running without the VM

Until December 2026 three things only worked from Erik's VM: the daily Lab
drop (a cron job that built, tested and shipped with `gcpdeploy` as the
`lab-deployer` account, impersonated through Erik's own `gcloud` login), the
landing and lab deploys in general, and the HOA Desk demo deploy. This page
is what replaces them and the **one-time setup only Erik can do**. Nothing on
this page has been run; every command is written out for him.

**This file is in a public repo.** It names the project, services, accounts
and roles (as DEPLOY.md already does) but no secret, no email address and
no project number - commands look the number up.

What replaces what:

| Was (VM) | Now |
|---|---|
| `~/.local/bin/lab-drop.sh` at 07:00 UTC + its prompt | A Claude Code cloud routine that reads [`challenge/LAB-DROP.md`](../challenge/LAB-DROP.md) and pushes to `main` |
| `gcpdeploy ship challenge` from the VM | [`.github/workflows/deploy-challenge.yml`](../.github/workflows/deploy-challenge.yml) on every push to `main` touching `challenge/` |
| `gcpdeploy ship landing` from the VM | [`.github/workflows/deploy-landing.yml`](../.github/workflows/deploy-landing.yml) on every other push to `main` |
| `deploy-demo.sh` (HOA Desk, outside the repo) | `.github/workflows/deploy-demo.yml` in `eRock35/hoa-desk` (its own pull request) |
| `~/.local/bin/night-shift.sh` | [`ops/night-shift.md`](../ops/night-shift.md): a cloud routine that reports instead of writing a file |
| Reading the ideas inbox / Friction with a Google token | One narrow Lab-data token (below), and Friction's public `/api/spikes` |

The workflows sign in **keyless** through Workload Identity Federation: no
key file, no long-lived secret anywhere. Each deploys exactly what
`gcpdeploy ship` deploys (Cloud Build on the same Dockerfile, the same
`erik-projects` registry, an image-only patch of the live service so every
env var and secret stays), records the revision serving before it, checks
the live site afterwards and, if that fails, sends all traffic back to the
recorded revision.

## 1. Workload Identity Federation (Erik, once, in Cloud Shell)

```bash
PROJECT_ID=metal-celerity-236019
PROJECT_NUMBER=$(gcloud projects describe "$PROJECT_ID" --format='value(projectNumber)')
OWNER_ID=81382357   # GitHub's numeric id for the eRock35 account (public; survives a rename)

# The token exchange needs the Security Token Service (IAM Credentials is already on).
gcloud services enable sts.googleapis.com iamcredentials.googleapis.com --project "$PROJECT_ID"

# A pool for GitHub, and one provider that trusts ONLY Erik's two deploying
# repositories, and only on their live branches.
gcloud iam workload-identity-pools create github \
  --project "$PROJECT_ID" --location global \
  --display-name "GitHub Actions" \
  --description "Keyless deploys from eRock35 repositories"

gcloud iam workload-identity-pools providers create-oidc github-oidc \
  --project "$PROJECT_ID" --location global \
  --workload-identity-pool github \
  --display-name "GitHub OIDC (eRock35)" \
  --issuer-uri "https://token.actions.githubusercontent.com" \
  --attribute-mapping "google.subject=assertion.sub,attribute.repository=assertion.repository,attribute.repository_owner=assertion.repository_owner,attribute.ref=assertion.ref,attribute.workflow=assertion.workflow" \
  --attribute-condition "assertion.repository_owner == 'eRock35' && assertion.repository_owner_id == '${OWNER_ID}' && ((assertion.repository == 'eRock35/eriks-projects' && assertion.ref == 'refs/heads/main') || (assertion.repository == 'eRock35/hoa-desk' && assertion.ref == 'refs/heads/claude/hoa-member-signin'))"
```

The condition is the gate: a token from any other owner, any other
repository, a fork, a pull request, or another branch of these two is
refused before any account is involved. If HOA Desk's live branch changes,
change its `ref` here (`providers update-oidc ... --attribute-condition`).

## 2. The deploy account: a new, narrower one (recommended)

What the existing `lab-deployer` holds today (read from IAM on 2026-12-13):

| Role | On | Needed by the workflows? |
|---|---|---|
| `roles/cloudbuild.builds.editor` | project | yes: submit and read builds |
| `roles/storage.objectCreator` + `objectViewer` | bucket `metal-celerity-236019-cb-source` | yes: upload the source tarball |
| `roles/artifactregistry.reader` | repo `erik-projects` | yes: Cloud Run checks the caller can read the image on every deploy and traffic change (found on the first run, 2026-12-13) |
| `roles/run.developer` | services `challenge`, `landing-page`, `hoa-desk-demo` | yes |
| `roles/run.developer` | `college-football-app`, `hopscotch`, `trip-planner`, `friction`, `dataviz` | not by these workflows |
| `roles/iam.serviceAccountUser` | `challenge-run`, `landing-run`, `hoa-demo-run` | yes: a revision runs as these |
| `roles/iam.serviceAccountUser` | `football-run`, `hopscotch-run`, `trip-planner-run`, `friction-run`, `dataviz-run` | not by these workflows |
| `roles/datastore.user` (condition: database `challenge` only) | project | no |
| Token Creator on itself | Erik's own Google account | the VM's impersonation; goes with the VM |

**Recommendation: a new `github-deployer`** with only the "yes" rows. The
workflows then cannot touch the sibling apps or any database, and
`lab-deployer` can be retired with the VM without breaking GitHub. (Reusing
`lab-deployer` also works - skip 2a-2d, use its email in step 3 and in
`GCP_DEPLOY_SA` - but GitHub would inherit its extra rows.)

One caveat either way: `cloudbuild.builds.editor` lets the account start a
build, and a build runs as Cloud Build's own account, which on this project
is broad. That is true of `lab-deployer` today; the federation condition
above (two repositories, two branches) is what keeps it narrow.

```bash
DEPLOYER=github-deployer@${PROJECT_ID}.iam.gserviceaccount.com

# 2a. The account.
gcloud iam service-accounts create github-deployer --project "$PROJECT_ID" \
  --display-name "GitHub Actions deploys (challenge, landing-page, hoa-desk-demo)"

# 2b. Submit and read Cloud Build builds (project level: Cloud Build has no narrower grant).
gcloud projects add-iam-policy-binding "$PROJECT_ID" \
  --member "serviceAccount:$DEPLOYER" --role roles/cloudbuild.builds.editor --condition=None

# 2c. Upload source to the build bucket gcpdeploy already uses.
gcloud storage buckets add-iam-policy-binding gs://metal-celerity-236019-cb-source \
  --member "serviceAccount:$DEPLOYER" --role roles/storage.objectCreator
gcloud storage buckets add-iam-policy-binding gs://metal-celerity-236019-cb-source \
  --member "serviceAccount:$DEPLOYER" --role roles/storage.objectViewer

# 2c2. Read images in the registry (Cloud Run checks this on a deploy and on a rollback).
gcloud artifacts repositories add-iam-policy-binding erik-projects --location us-central1 --project "$PROJECT_ID" \
  --member "serviceAccount:$DEPLOYER" --role roles/artifactregistry.reader
# 2d. Update these three services only, and act as their runtime accounts only.
for s in challenge landing-page hoa-desk-demo; do
  gcloud run services add-iam-policy-binding "$s" --project "$PROJECT_ID" --region us-central1 \
    --member "serviceAccount:$DEPLOYER" --role roles/run.developer
done
for sa in challenge-run landing-run hoa-demo-run; do
  gcloud iam service-accounts add-iam-policy-binding "${sa}@${PROJECT_ID}.iam.gserviceaccount.com" \
    --project "$PROJECT_ID" --member "serviceAccount:$DEPLOYER" --role roles/iam.serviceAccountUser
done
```

## 3. Let the two repositories (and only them) act as the deploy account

```bash
POOL=projects/${PROJECT_NUMBER}/locations/global/workloadIdentityPools/github
for repo in eRock35/eriks-projects eRock35/hoa-desk; do
  gcloud iam service-accounts add-iam-policy-binding "$DEPLOYER" --project "$PROJECT_ID" \
    --role roles/iam.workloadIdentityUser \
    --member "principalSet://iam.googleapis.com/${POOL}/attribute.repository/${repo}"
done

# The value for the GCP_WIF_PROVIDER variable:
echo "projects/${PROJECT_NUMBER}/locations/global/workloadIdentityPools/github/providers/github-oidc"
```

Branch restriction: the binding names the repository; the provider's
attribute condition (step 1) admits only `main` for eriks-projects and the
live branch for hoa-desk, so a workflow on any other branch cannot get a
token at all.

## 4. Repository variables (not secrets)

Neither value is a credential; they only say which door to knock on.

```bash
for repo in eRock35/eriks-projects eRock35/hoa-desk; do
  gh variable set GCP_WIF_PROVIDER -R "$repo" --body "projects/${PROJECT_NUMBER}/locations/global/workloadIdentityPools/github/providers/github-oidc"
  gh variable set GCP_DEPLOY_SA    -R "$repo" --body "$DEPLOYER"
done
```

(Or Settings > Secrets and variables > Actions > Variables in each repo.)

## 5. Test it, in this order

1. Do steps 1-4 **before** merging the pull request that adds the
   workflows. (Merged first, the deploy jobs stop at "auth" with nothing
   changed, and the rollback job does not run because no revision was
   recorded.)
2. Merge. The merge commit touches `challenge/` and root files, so **both**
   deploy workflows start: watch Actions > "Deploy the Challenge Lab" and
   "Deploy the landing page". Each summary names the previous and the new
   revision. Expect: tests green, a new revision of each service with the
   same settings, live check green.
3. Later deploys can be started by hand on `main`: Actions > the workflow >
   Run workflow (`workflow_dispatch`). Run it from `main` only; any other
   branch is refused by the provider condition, by design.
4. HOA Desk: in `eRock35/hoa-desk`, run "Deploy the HOA Desk demo" by hand
   once (`workflow_dispatch` on `claude/hoa-member-signin`) before relying
   on pushes.
5. Once one lab deploy has gone green from Actions, **stop the VM's cron
   line for `lab-drop.sh`** (otherwise the VM and the routine both build a
   drop, and both deploy), and create the cloud routine (section 6).

## 6. The daily drop as a cloud routine

A Claude Code routine with **only this repository**, daily at 07:00 UTC,
creating a new session each time. Its prompt:

> You are today's Challenge Lab daily drop. Read `challenge/LAB-DROP.md` in
> this repository and follow it exactly for today's date (UTC). Never ask a
> question; finish with the report it describes.

Its environment: package registries allowed (the default); network access
to `strongtechnicalconsulting.com`, `friction.strongtechnicalconsulting.com`
and `challenge.strongtechnicalconsulting.com` (inbox, Friction, the live
check); and, once the server change below is in, the secret
`LAB_DATA_TOKEN`. **No Google Cloud credential**: shipping is the push to
`main`. If an older cloud routine stood by while the VM ran, point it at
LAB-DROP.md or retire it, so only one builds each day.

## 7. Rolling back any of this

- **One bad deploy**: the workflow already rolled back if its live check
  failed. By hand: `gcloud run services update-traffic <service>
  --to-revisions=<previous>=100 --region us-central1 --project metal-celerity-236019`
  (the previous revision is in the run's summary). The next green deploy
  sends traffic to the newest revision again.
- **Stop GitHub deploying at all** (instant, nothing else affected):
  ```bash
  for repo in eRock35/eriks-projects eRock35/hoa-desk; do
    gcloud iam service-accounts remove-iam-policy-binding "$DEPLOYER" --project "$PROJECT_ID" \
      --role roles/iam.workloadIdentityUser \
      --member "principalSet://iam.googleapis.com/${POOL}/attribute.repository/${repo}"
  done
  ```
  or disable the provider: `gcloud iam workload-identity-pools providers
  disable github-oidc --workload-identity-pool github --location global
  --project "$PROJECT_ID"`. `gcpdeploy` from a machine with a deploy
  credential still works throughout.

## 8. The Lab-data token

The daily drop reads two things besides the repo: Erik's **ideas inbox**
(app ideas he files by Siri or on `/admin/inbox`) and **Friction** (business
problems spiking this week). On the VM both were read straight from
Firestore with a Google token, which a cloud session must not hold.

- **Name:** `LAB_DATA_TOKEN`. One token, `ibx_` + 32 random bytes like the
  inbox's other tokens, shown once when minted.
- **Where it lives:** only as a secret in the cloud routine's environment
  (section 6). Not a GitHub Actions secret: no workflow reads the inbox.
- **What it can do - read only, two routes:**
  1. `GET https://strongtechnicalconsulting.com/api/inbox?status=new` -
     items of kind `idea` and `app idea` only, fields `id, text, kind,
     status, tags, createdAt`. Never asks (`kind: 'ask'`) or their captures
     and pictures, never notes, bugs or features, never `claudeNote`.
  2. Optionally `GET https://friction.strongtechnicalconsulting.com/api/spikes`
     with the whole board (minus problems Erik passed on) instead of the
     public preview set. Without it the drop uses the public answer, which
     needs no token at all.
- **What it cannot do:** any write (no POST, PATCH or DELETE on the inbox:
  so it cannot mark an idea `seen`; the drop names the idea it used in its
  report and Erik marks it), mint, list or revoke tokens, the admin pages,
  any other app (it is not an identity session), Friction's scans (those
  spend; the cron key stays the only way in), and nothing in Google Cloud.
  Same rate limit as the other tokens (30 a minute).
- **Minted** with the existing mechanism (root CLAUDE.md "Concierge front
  door"): a new scope `lab` beside `phone` and `agent`, stored as its
  SHA-256 at `inbox-tokens/<sha256>` with `{scope: 'lab', label: 'Lab
  drop', ref, createdAt, lastUsedAt}`, minted and revoked on `/admin/inbox`.
  Revoking it there ends it at once.

**The existing mechanism cannot do this yet** - today `phone` cannot list
and `agent` lists asks only. The small server change (not built in this
pull request; ~30 lines plus tests):

1. `lib/inbox.js`: `SCOPES = ['phone', 'agent', 'lab']`; `mintToken`'s
   default label for `lab` is "Lab drop".
2. `server.js`: `GET /api/inbox` admits `inboxScopes('agent', 'lab')`; for
   `lab`, force `kind` to ideas, keep only kinds `idea` / `app idea`,
   default `status` to `new`, return the six fields above and no counts,
   and `touchScoped`. Every other inbox route already admits named scopes
   only (`inboxScopes(...)`, or `admin` for PATCH on ideas and DELETE), so
   `lab` gets nothing else; the refusal text in `inboxScopes` gains a line
   for it.
3. `/admin/inbox` (`site/assets/inbox.js`): a third choice when minting.
4. Tests in `test/concierge.js`: `lab` lists ideas only, with only those
   fields; is refused (403) on capture, reply, answers, claim, context,
   image, PATCH, DELETE and the token routes; a revoked `lab` token is a 401.
5. Optional, Friction (`apps/friction/server.js` `/api/spikes`): treat a
   bearer token whose SHA-256 equals the plain setting
   `LAB_DATA_TOKEN_SHA256` on the `friction` service as `full` for that GET
   only. A hash is not a secret; unsetting it revokes Friction's half.

## 9. Every deploy path on the VM, and what replaces it

Credentials, by name: **lab-deployer** = impersonating
`lab-deployer@` through Erik's own `gcloud` login on the VM, set by
`~/.config/lab-deploy.env` (`GCP_IMPERSONATE_SA`); **owner** = Erik's own
`gcloud` account directly.

| Tool or path | What it deploys (service, region, repo/branch) | Credential | Replaced by |
|---|---|---|---|
| `gcpdeploy ship challenge` | `challenge`, us-central1, eriks-projects `main` (`challenge/`) | lab-deployer | `deploy-challenge.yml` |
| `gcpdeploy ship landing` | `landing-page`, us-central1, eriks-projects `main` (root) | lab-deployer | `deploy-landing.yml` |
| `gcpdeploy ship friction` | `friction`, us-central1, eriks-projects `apps/friction` | lab-deployer | not covered |
| `gcpdeploy ship dataviz` | `dataviz`, us-central1, eriks-projects `apps/dataviz` | lab-deployer | not covered |
| `gcpdeploy ship nextmove` | `nextmove` service + its Cloud Run jobs, eriks-projects `apps/nextmove` (no such service is running today) | lab-deployer | not covered |
| `gcpdeploy ship football` | `college-football-app`, us-central1, college-football-app `main` (checkout `~/apps3`) | lab-deployer | not covered |
| `gcpdeploy ship trip` | `trip-planner`, us-central1, trip-planner `main` | lab-deployer | not covered |
| `gcpdeploy ship beer` | `hopscotch`, us-central1, beer-app (default branch is not `main`) | lab-deployer | not covered (beer-app's own manual `deploy.yml` is a different path: `cloudbuild.yaml`, a `hopscotch` registry, key or WIF secrets) |
| `gcpdeploy ship spellbook` | `spellbook`, us-central1, spellbook | owner (lab-deployer has no grant) | not covered |
| `gcpdeploy ship vacation` | refuses: retired | - | - |
| `gcpdeploy create <app>` | first deploy of a new service | owner (or a key) | not covered, by design (rare; needs Erik) |
| `gcpdeploy verify <app>` | forces a Scheduler job, reads Firestore | owner (lab-deployer cannot run Scheduler) | not covered |
| `gcpdeploy page` | `index.html` to the rollback bucket `www.strongtechnicalconsulting.com` | owner | not needed (rollback copy only) |
| `~/.local/bin/lab-drop.sh` | the daily drop, then `gcpdeploy ship challenge` | lab-deployer (+ GitHub sign-in from the desktop keyring) | cloud routine + `LAB-DROP.md` + `deploy-challenge.yml` |
| `~/.local/bin/night-shift.sh` | nothing (pulls and tests, writes a summary) | GitHub sign-in | `ops/night-shift.md` |
| `~/.local/bin/ask-gemini` | nothing (read-only Vertex helper) | owner | not needed |
| `deploy-demo.sh build` / `deploy` / `open` (outside the repo) | `hoa-desk-demo`, us-central1, hoa-desk `claude/hoa-member-signin` (the script's default branch is older) | build and deploy: lab-deployer; `open`: owner | hoa-desk `deploy-demo.yml` (image-only; `open` is not repeated: the service is already public) |
| `~/lab-notes/erik-run-me.sh` | one-off: kits secret binding, bucket, zip upload, `landing-page` env | owner | not needed (done 2026-11-24) |
| `~/lab-notes/kit-test-install.sh` | a throwaway test project for a kit install | owner + Erik's test keys | not covered, by design (manual test) |
| Kits: `scripts/package.sh` then `gcloud storage cp dist/*.zip gs://metal-celerity-236019-lab-kits/<kit>/` (each kit's MAINTAINERS.md) | kit downloads for app-stack-kit and chief-of-staff-kit | owner | not covered |
| `atlas-imessage`, by hand (`gcloud builds submit` / `gcloud run deploy`) | `atlas-imessage`, **us-east1**, repo atlas-sms; image in `erik-projects` | owner | not covered |
| `icloud-mail-mcp`, by hand (`gcloud builds submit` / `gcloud run deploy`) | `icloud-mail-mcp`, us-central1, repo icloud-mail-mcp (private service) | owner | not covered |

### Not covered yet, and what each would need

Each would be a workflow of the same shape (tests, keyless auth, build,
image-only `gcloud run services update`, live check, rollback) in its own
repository, plus: that repository added to the provider's attribute
condition (with its live branch) and to the `workloadIdentityUser`
bindings, and the deploy account given `run.developer` on that service and
`serviceAccountUser` on its runtime account.

- **college-football-app** (`football-run`), **trip-planner**
  (`trip-planner-run`): the above; both already have `ci.yml` for tests.
- **beer-app / hopscotch** (`hopscotch-run`): the above, and retire or
  rewrite its manual `deploy.yml` (it deploys differently from `gcpdeploy`).
  Its revisions can take ten minutes to start: give the live check longer.
- **spellbook** (runs as `cover-sheet-deployer`, the old deployer, which
  also signs its own deploys): the above; consider giving it a runtime
  account of its own first.
- **friction, dataviz** (subfolders here): a `deploy-friction.yml` /
  `deploy-dataviz.yml` like `deploy-challenge.yml` with `paths:
  apps/<name>/**`, and the grants above. Note the landing workflow already
  rebuilds the landing image when these folders change (they are in it),
  which is harmless.
- **nextmove**: its jobs need their image patched after each ship
  (`apps/nextmove/CLAUDE.md`); only when the service exists again.
- **Kits release upload**: a manual `release.yml` in each kit repo that runs
  `make test` and `scripts/package.sh`, then uploads to its own prefix of
  the kits bucket; a separate account with `roles/storage.objectAdmin` on
  that bucket only (an IAM condition on the `<kit>/` prefix), and the kit
  repo in the provider condition. Keep the "previous release" copy step the
  MAINTAINERS.md describes.
- **atlas-imessage** (us-east1, `atlas-sms-run`) and **icloud-mail-mcp**
  (`icloud-mail-mcp-run`): no workflow and no tests in CI yet; each needs
  a CI workflow first, then the deploy shape above (region us-east1 for
  Atlas), the grants above, and, because both are still behind Erik's
  "not live without my word", `workflow_dispatch` only, no push trigger.

## 10. The nightly repo report

`~/.local/bin/night-shift.sh` swept every repo on the VM each evening. The
cloud version, with a ready-to-paste routine prompt and what it can and
cannot do there, is [`ops/night-shift.md`](../ops/night-shift.md).
