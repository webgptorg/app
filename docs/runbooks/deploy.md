# Deploys and releases

The dashboard, relay and engine UI have independent release pipelines and [switches](#github-settings).

| What                        | In CI                                                                                     | Deployed by                                                                           | Gate                                                      |
| --------------------------- | ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| Dashboard (Worker, SPA, D1) | `deploy-dashboard.yml` builds and dry-runs pull requests                                  | CI or a maintainer on `main` ([below](#dashboard))                                    | Dashboard environment rules                               |
| Relay image                 | `release-relay.yml` builds and signs on a push to `main` touching the relay¹, or dispatch | `release-relay.yml`: staging on every run, production on a dispatch with `production` | the relays' signature check; the dispatch, for production |
| Engine UI bundle (X-03)     | `ui-release.yml` builds and signs on a `ui-v*` tag push                                   | `ui-staging.yml` on main or [manual fallback](#manual-fallback)                       | successful main CI and staging verification               |

¹ The push trigger for the relay requires `STAGING_DEPLOY_ENABLED=true` ([staging runbook](../staging-runbook.md#next-ci)).

Every workflow has `permissions: {}` at the top and grants each job only what it uses, pins actions to commit SHAs, caches nothing and passes untrusted values through `env`; zizmor audits them in CI. Pull requests only build: they never get a deploy credential, `id-token: write` or `packages: write`.

## GitHub settings

The public repository supports environments on GitHub Free. Use the restricted environments below for deployment secrets. Keep these non-secret switches in Settings → Secrets and variables → Actions → Variables.

| Variable                      | Value                                                           | What it switches                                                                                                |
| ----------------------------- | --------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `STAGING_DEPLOY_ENABLED`      | `true` once staging exists                                      | A push to `main` releases the relay to staging; unset, only a dispatch does. The dashboard has its own switch   |
| `STAGING_RELAY_HOSTS`         | `relay-fsn.ptbk.link`                                           | The staging relays, space-separated, in rollout order                                                           |
| `PRODUCTION_RELAY_HOSTS`      | the production relays, e.g. `relay-1.<domain> relay-2.<domain>` | The same for production, rolled out only by a dispatch with `production`                                        |
| `DASHBOARD_CI_DEPLOY`         | `true` once the environments hold the token                     | A push to `main` deploys the dashboard to staging; production waits for approval. `rollback-dashboard.yml` runs |
| `DASHBOARD_PRODUCTION_DEPLOY` | unset until production exists                                   | `deploy-dashboard.yml`'s `production` job runs (after staging, with the environment's approval)                 |
| `UI_STAGING_AUTO`             | unset or `false` until [first activation](#first-activation)    | `true` enables automatic staging UI releases and revocation list renewal                                        |

**The trade-off.** Nothing in GitHub makes a second maintainer approve a production relay rollout: anyone with write access who dispatches **Release relay** from `main` with `production` rolls it out, and the dispatch is the approval. What a rollout can install is unchanged: each relay accepts only an image `release-relay.yml` signed on `main` (exact identity, issuer, Rekor entry and timestamp) and refuses one much older than what it runs, so a careless or stolen dispatch can at worst roll out what is on `main`.

Create separate dashboard and UI environments. The UI coordinator can run without an additional deployment approval because only the reviewed `main` branch can access its environment.

| Environment  | Required reviewers           | Prevent self-review | Deployment refs    | Secrets                                                                                                            | Variables                                        |
| ------------ | ---------------------------- | ------------------- | ------------------ | ------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------ |
| `staging`    | none (deploys on every push) | —                   | `main`             | `CLOUDFLARE_API_TOKEN` (`ptbk-staging-deploy`)                                                                     | `CLOUDFLARE_ACCOUNT_ID`                          |
| `production` | the maintainers              | on                  | `main`             | `CLOUDFLARE_API_TOKEN` (`ptbk-production-deploy`)                                                                  | `CLOUDFLARE_ACCOUNT_ID`                          |
| `ui-staging` | none                         | —                   | branch `main` only | `UI_STAGING_RELEASE_KEY`, `UI_STAGING_R2_ACCESS_KEY_ID`, `UI_STAGING_R2_SECRET_ACCESS_KEY`, `UI_STAGING_TAG_TOKEN` | `UI_STAGING_R2_ENDPOINT`, `UI_STAGING_R2_BUCKET` |

- "Prevent self-review" means the approver is not the person who pushed; with two maintainers, each release needs both.
- The relay deploy needs no secret in either case: relays pull, and the jobs move their tags with the run's `GITHUB_TOKEN` (`packages: write`).
- The R2 token for UI releases has Object Read & Write on the release bucket only.

## Dashboard

**By hand, until `DASHBOARD_CI_DEPLOY`.** A maintainer deploys from a clean, up-to-date `main`, with the deploy token from the password manager: the same steps as the workflow's staging job ([staging runbook, step 8](../staging-runbook.md#8-dashboard) did the first one). Production is the same with `CLOUDFLARE_ENV=production`, `--env production`, its own token and its origin.

```sh
cd apps/dashboard
bun run db:check   # the migration guards: drift, unmarked destructive changes
bun run generate && CLOUDFLARE_ENV=staging bun run build
read -rs CLOUDFLARE_API_TOKEN && export CLOUDFLARE_API_TOKEN  # ptbk-staging-deploy
export CLOUDFLARE_ACCOUNT_ID=42b20127fa7293cb5160f22ed42ef43b
bunx wrangler d1 migrations apply DB --env staging --remote
bunx wrangler deploy --env staging --strict --message "git $(git rev-parse HEAD)"
unset CLOUDFLARE_API_TOKEN
node scripts/smoke-test.ts --origin https://app.ptbk.io --environment staging
```

`deploy-dashboard.yml`, once `DASHBOARD_CI_DEPLOY` is `true`, on a push to `main` that touches `apps/dashboard`, `packages/protocol`, `packages/ui` or the lockfile:

1. `check`: the dashboard's generate, typecheck and tests on the merged commit, including D-01's migration guards (drift, unmarked destructive changes); the whole repository's check already ran on the pull request.
2. `staging`: builds with `CLOUDFLARE_ENV=staging`, `wrangler d1 migrations apply DB --env staging --remote`, `wrangler deploy --env staging --strict` (Worker and SPA assets in one upload; `--strict` refuses if someone changed the Worker outside the pipeline), then `scripts/smoke-test.ts`: `/v1/health` answers for `staging`, and `/` is the SPA shell under the exact production CSP.
3. `production`: waits for approval, rebuilds the same commit with `CLOUDFLARE_ENV=production` (the Vite plugin bakes the environment in; wrangler refuses `--env` that does not match the build), applies the migrations, deploys and smoke-tests.

Migrations run before the new Worker and are never undone by a rollback, so every migration works with the Worker that is live: **expand, deploy, contract** ([apps/dashboard/README.md, Migrations](../../apps/dashboard/README.md#migrations)). Deploys only ever run `wrangler d1 migrations apply`; nobody runs `drizzle-kit push` or `migrate` against a remote database.

Pull requests build both environments and run `wrangler deploy --dry-run`, with no credential.

### Application secrets

CI never carries them. A maintainer logged in with their own Cloudflare account (`bunx wrangler login`, a super admin with hardware keys) sets them once per environment from `apps/dashboard`, and again when they rotate:

```sh
bunx wrangler secret put RATE_LIMIT_HMAC_KEY --env staging     # base64url, at least 256 bits
```

Production charges, so it needs both Stripe secrets (config refuses `ADAPTERS.billing = "off"` there). Staging runs billing off and needs none (ADR 0017). To switch staging on later, put them first (config accepts them while off and ignores them), then change `ADAPTERS.billing` to `"stripe"` and replace `BILLING_OFF_PLAN` with the commented `BILLING_PLANS` in `wrangler.jsonc`, in one PR, and register the webhook endpoint (`apps/dashboard/README.md`, Environments). No data migration is needed.

```sh
bunx wrangler secret put STRIPE_SECRET_KEY --env production       # rk_live_… (rk_test_… if staging is switched on)
bunx wrangler secret put STRIPE_WEBHOOK_SECRET --env production   # whsec_…
```

### Rolling back the dashboard

1. Find the version: `bunx wrangler versions list --env production` (maintainer login) or the Worker's Deployments tab in Cloudflare. Each deploy carries the message `git <commit>`.
2. From `apps/dashboard`, with the deploy token exported as above: `bunx wrangler rollback <version> --env production --message "<reason>"`, then the smoke test. Once `DASHBOARD_CI_DEPLOY` is set, **Roll back dashboard** (`rollback-dashboard.yml`) from `main` does the same behind the environment's approval. The smoke test compares the CSP with the current source, so after a rollback across a CSP change it fails even though the rollback worked; check `/` by hand then.
3. A rollback does not undo migrations. If a migration itself was wrong, fix it forward with a new migration in a PR.

## Relay

`release-relay.yml` on a push to `main` that touches `apps/relay`, `packages/protocol` or the lockfile:

1. `publish` (`packages: write`): builds `apps/relay/Dockerfile` with no cache (Node 24 base pinned by digest, uid 10001), writes an SPDX SBOM with syft, pushes `ghcr.io/webgptorg/relay:git-<commit>` and takes its digest.
2. `sign` (the only job with `id-token: write`): `cosign sign` keylessly through GitHub OIDC, with a Rekor entry and an RFC 3161 timestamp from `timestamp.sigstore.dev`, then verifies exactly as the relays will, and attaches the SBOM and a SLSA v1 provenance as signed attestations.
3. `select`: the digest to roll out, verified again.
4. `staging` (`packages: write`): `infra/relay/scripts/rolling-deploy.sh` moves the deploy tag of each relay in `STAGING_RELAY_HOSTS` in turn and stops at the first failure.
5. `production`, only on a dispatch from `main` with `production` checked, after staging succeeded: the same for `PRODUCTION_RELAY_HOSTS`. A push never reaches production.

Relays pull their deploys; nothing reaches into a relay to deploy, and there is no deploy key ([decided 2026-10-23](../plan/tasks/I-03-deploy-pipelines.md#decisions)). Each relay follows its own tag, `ghcr.io/webgptorg/relay:deploy-<relay hostname>`. `rolling-deploy.sh` moves the tags one at a time: it points a relay's tag at the digest, waits for that relay's `/healthz` to report it (`ptbk-relay-image`) and to still report it once the relay's deploy window has passed, and only then moves the next tag. If the relay does not take the image, it moves the tag back and stops; the relays after it keep their tags and never pull the image.

What a relay does (`ptbk-relay-deploy.timer`, every minute, runs `ptbk-relay-deploy.service`, root, sandboxed):

1. Reads its tag with the read-only registry token (`/etc/ptbk-relay/credentials/registry-auth` through `LoadCredential`). Nothing to do if it names what runs, or a digest this relay already refused or rolled back from. If the registry, Sigstore's TUF repository or DNS does not answer, the run fails without remembering anything and the next one tries again; only a verdict on the image itself (no or another signature, no timestamp, no build time, too old) is remembered as refused.
2. Verifies the image with cosign: `--certificate-identity https://github.com/webgptorg/app/.github/workflows/release-relay.yml@refs/heads/main --certificate-oidc-issuer https://token.actions.githubusercontent.com --certificate-github-workflow-repository webgptorg/app --use-signed-timestamps`, against Sigstore's public-good root through TUF. Exact values from `/etc/ptbk-relay/deploy.env`, never a pattern ([ADR 0014](../adr/0014-cryptography.md)). Anything else is refused before it is pulled.
3. **Downgrade guard:** refuses an image built more than `PTBK_DEPLOY_MAX_DOWNGRADE_DAYS` (30) days before the newest image this relay ever ran (a high-water mark in its state directory that only goes up), or before `PTBK_DEPLOY_MIN_CREATED`, the floor that covers a fresh or rebuilt host. The build time is in the image config, which the signed digest covers; an image without one is refused. Exempt: this relay's previous image (a rollback) and digests listed in `/etc/ptbk-relay/allow-downgrade` (root's, one per line). So moving a tag can only choose a recent signed image, and a chain of small steps cannot walk a relay back either.
4. Pulls it, writes `/var/lib/ptbk-relay-deploy/image.env`, restarts `ptbk-relay.service` (the relay closes its tunnels with `SHUTTING_DOWN`; engines move to a peer relay and come back within 10 s).
5. Waits up to 60 s for the unit to run the new image, `/healthz` to answer on the relay's own hostname with its own certificate, and 90 % of the engines connected before the swap to be back. Otherwise it restores the previous image and remembers the digest as failed.

Tunnel counts stay on the relay: the pipeline sees only which image a relay reports, which is why it waits out the relay's own window instead of reading engine numbers from outside.

### Rolling back a relay

- **Automatic:** a relay that does not come up rolls itself back, and the rollout moves its tag back and stops.
- **To an earlier release, everywhere:** run **Release relay** (`release-relay.yml`) from `main` with `digest: sha256:<…>`, and `production` checked to include production. The digest must carry this workflow's signature from `main`; `select` and every relay check it, and it moves the tags as for a release. The previous release always passes the downgrade guard; anything older needs its digest in `allow-downgrade` on each relay first (as an admin). Digests are in each run's summary, on the image's GHCR page, or on a relay: `sudo ptbk-relay-deploy status`.
- **Break glass, one relay at once (admin):** `sudo ptbk-relay-deploy rollback` swaps back to the previous image, which stays on the host, so it needs neither GitHub, GHCR nor Sigstore, and the relay keeps it even though its tag still names the newer image. `sudo ptbk-relay-deploy resume` lets the relay follow its tag again. Use this when the workflow cannot run or is too slow.

A rollback dispatch runs in its own concurrency groups, so it is not queued behind a rollout or replaced by a pending one; it can therefore run while a rollout moves the same tags. In an emergency, cancel the running rollout first, or use break glass.

### What a tag move can and cannot do

`packages: write` is not scoped to an environment: any workflow run that grants it, on any branch, gets a `GITHUB_TOKEN` that can move the `deploy-*` tags, and so can any person with write access to the package. The relays bound what that buys: each one verifies that the image was signed by `release-relay.yml` on `main` and refuses anything built long before the newest image it ever ran. The worst case is therefore a denial of service (tags pointed at images the relays refuse, or at an older recent release), not code we did not sign on `main`, and not an old vulnerable release. Follow-up once the GitHub plan has environment secrets: move the tags with a dedicated, environment-scoped token (a machine account with write access to the relay package only) instead of `GITHUB_TOKEN`, so only an approved environment job can move them.

## UI releases

The staging channel at `https://ui.ptbk.link` is independent of the dashboard, engine and desktop installers. See [ADR 0031](../adr/0031-automatic-staging-ui.md) for the staging-only trust trade-off.

### First activation

1. Keep the existing PR and CI protection on `main`. In GitHub Settings → Environments create **ui-staging**, choose **Selected branches and tags**, and allow only the **branch** `main`. No tags or other branches. Keep the dashboard's environment separate.
2. Set its variables `UI_STAGING_R2_ENDPOINT=https://42b20127fa7293cb5160f22ed42ef43b.r2.cloudflarestorage.com` and `UI_STAGING_R2_BUCKET=ptbk-ui-releases-staging`. Require an existing verified revocation list. The one-time bootstrap of an empty mirror is in [the staging runbook](../staging-runbook.md#11-ui-release-prepare-now-publish-with-ci).
3. From a trusted checkout of merged main, with Node 24, PowerShell and a current GitHub CLI signed in as an app administrator, run `./scripts/setup-ui-staging.ps1`. It reads the local, ignored `.env` (or `-EnvFile <path>`) as data and prompts privately for missing values. Use a dedicated file containing just these keys if the default file contains unrelated credentials. The script checks the environment restriction and verifies the seed against the public staging policy before uploading anything. Secrets go to the environment through stdin.
   - `UI_STAGING_RELEASE_KEY` (alias `UI_RELEASE_KEY`) is either Ed25519 seed in the staging policy's `releaseKeys`, 32 bytes as unpadded base64url. Engines that predate the chosen key reject what it signs and must update; staging keeps no compatibility with them.
   - `UI_STAGING_R2_ACCESS_KEY_ID` and `UI_STAGING_R2_SECRET_ACCESS_KEY` (aliases `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`) are the S3 credentials for Object Read & Write on this bucket only.
   - `UI_STAGING_TAG_TOKEN` is a dedicated expiring [fine-grained token](https://github.com/settings/personal-access-tokens/new) for owner `webgptorg`, only `app`, **Contents: read and write**. The built-in token's pushes [do not trigger a new push workflow](https://docs.github.com/en/actions/concepts/security/github_token). Record the expiry and rotate before it.
4. Setup pauses the repository switch `UI_STAGING_AUTO` and dispatches **Stage signed UI** with `dry_run=true` on main. This creates a real dry-run tag, tests R2 reads and checks both signatures without uploading to R2. After a successful publish job and an unchanged main, setup enables the switch and dispatches the first real staging release. Keep the terminal open through both runs. If first publication fails, setup switches automation back off. Check the actual state before resuming an interrupted setup.

### Normal operation and recovery

- A push to main compares the published manifest's commit to HEAD for changes in engine-ui, its shared packages and root build inputs. Markdown alone is ignored. Queued runs coalesce. A newer main push can supersede an earlier plan. The coordinator always waits for green `ci.yml` push CI for its exact commit.
- With package version `0.2.10`, run N creates `ui-v0.2.11-staging.N`. The next plain patch remains available. A manual run on main skips the diff and defaults to `ui-v0.0.0-dryrun.<100000000+N>`. Tag pushes run the pinned `ui-release.yml` build and Sigstore attestation. A tag alone has no deployment rights.
- The coordinator imports only the named data files from the exact successful run, binds them to the intended SHA and version, signs with the staging key and checks the public revocation list, signatures, transparency log and archive. After publishing, it downloads and verifies the public files and checks [latest.json](https://ui.ptbk.link/ui/latest.json). The engine independently checks compatibility and its update policy, including the five-minute staging delay after discovery on auto.
- **Pause** by setting the repository variable `UI_STAGING_AUTO=false` and cancelling active coordinator and renewal runs. This also pauses daily list renewal. Monitor expiration manually while paused. To recover, inspect the failed run and the mirror before enabling the switch and dispatching **Stage signed UI** on main with dry run unchecked. Use a fresh run number after a partial upload. Never move a tag or overwrite a published version. Fix or revert through a PR and ship a higher version.
- **Renew staging UI revocations** checks the authenticated R2 object daily. At 16 days of validity remaining or less, it verifies the previous list, preserves revocations, requires a staging release key as the new signer (either one, also when it differs from the published list) and uses the original ETag for a conditional write. A concurrent change stops the write. Investigate failures immediately. For manual revocations, follow [the revocation procedure](../development.md#revocation-list) with the latest list and a staging release key.

### Manual fallback

Pause automation first. From a clean checkout of the intended release commit use the matching `ui-release.yml` artifacts within seven days. Verify the SHA and tag before signing. Production signing remains a separate hardware-key process.

```sh
run=<run ID>                                         # gh run list --workflow ui-release.yml
git clean -fdX apps/engine-ui/release                # release:sign never overwrites a release.json
gh run download "$run" -n ui-bundle -D apps/engine-ui/release
gh run download "$run" -n ui-signatures -D apps/engine-ui/release
read -rs UI_RELEASE_KEY && export UI_RELEASE_KEY     # the UI_STAGING_RELEASE_KEY seed
bun run --filter @ptbk/engine-ui release:sign
unset UI_RELEASE_KEY
curl -fsS https://ui.ptbk.link/release-log/revocations.json -o apps/engine-ui/release/revocations.json
bun run --filter @ptbk/engine-ui release:verify release
export R2_ENDPOINT=https://42b20127fa7293cb5160f22ed42ef43b.r2.cloudflarestorage.com R2_BUCKET=ptbk-ui-releases-staging
read -rs R2_ACCESS_KEY_ID && export R2_ACCESS_KEY_ID
read -rs R2_SECRET_ACCESS_KEY && export R2_SECRET_ACCESS_KEY
bun run --filter @ptbk/engine-ui release:publish --version <version>
unset R2_ACCESS_KEY_ID R2_SECRET_ACCESS_KEY
```

Download each artifact on its own: `gh run download` with several `-n` puts each into a subdirectory, where the scripts do not look. `release:verify` checks everything an engine checks, against the staging trust policy, and prints the tag and `<version>`. A dry-run tag (`ui-v0.0.0-dryrun.<n>`) stops there: it is never published. `release:publish` refuses a version that already exists. It then moves `ui/latest.json`, which engines read to find the release, to `<version>`, never backwards.

## Rotating credentials

Rotate at least yearly, when someone with access leaves, and at once after a leak (below). Record each rotation (date, who, what) in the ops log.

| Credential                        | Rotate                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ptbk-<env>-deploy` (Cloudflare)  | Create a new token with the scopes in [infra/cloudflare/README.md](../../infra/cloudflare/README.md#api-tokens), check it with `scripts/verify-deploy-token.sh`, store it in the password manager (and the environment's `CLOUDFLARE_API_TOKEN`, once there is one), run a deploy, then delete the old token in Cloudflare.                                                                                                                 |
| GHCR pull token (`registry-auth`) | Never a person's token: a classic `read:packages` token reads every package its owner can, so it belongs to a dedicated machine account whose only access is read on the `relay` package. On each relay: `ssh <admin>@<relay> 'sudo install -m 0600 /dev/stdin /etc/ptbk-relay/credentials/registry-auth' <<< '<account>:<token>'`, then `sudo systemctl start ptbk-relay-deploy.service` and check its journal; then revoke the old token. |
| UI release R2 token               | Replace the Object Read & Write token for the staging release bucket in the password manager and `ui-staging`. Test it and delete the old token.                                                                                                                                                                                                                                                                                            |
| `UI_STAGING_TAG_TOKEN`            | Replace the repository-scoped token in `ui-staging` before expiry. Test a dry run and revoke the old token.                                                                                                                                                                                                                                                                                                                                 |
| `UI_STAGING_RELEASE_KEY`          | Add the new public key to the staging trust policy by PR and distribute it to engines first. Plan the revocation list signer change explicitly. Replace the seed in the password manager and `ui-staging` only after consumers trust it.                                                                                                                                                                                                    |

## If a credential leaks

First take it out of service, then find out what it was used for, then rotate.

- **`ptbk-<env>-deploy` (Cloudflare).** It can deploy any Worker code to the dashboard and run D1 statements, but not touch DNS or certificates. Delete the token in Cloudflare at once (Manage Account, API Tokens). Check the account's audit log and `wrangler deployments list --env <env>` for deploys that match no deploy a maintainer made (each carries `git <commit>`); redeploy `main` ([Dashboard](#dashboard)) or roll back to the last good version. Review D1 for changes made outside the app (`admin_audit_log`, new sessions or passkeys) and treat the accounts involved as compromised. The dashboard holds no engine content, so engine data is not exposed, but treat account data as read.
- **GHCR pull token.** It can read the relay image (commercial code, no secrets in it), and nothing else if it is the machine account's. Revoke it, rotate as above.
- **Write access to the relay package** (a `GITHUB_TOKEN` with `packages: write` during a run, or a person with write access). It can move deploy tags, but only among images `release-relay.yml` signed on `main` and not much older than what runs; a relay refuses anything else. Check each relay's tag and `journalctl -u ptbk-relay-deploy`, and run the workflow with the current release's digest to put the tags back.
- **UI release R2 token.** Revoke it, pause releases, audit the bucket for changed or missing objects, restore verified releases and rotate credentials.
- **The staging release key.** Pause staging immediately. It can sign both releases and revocations. Audit both, replace the compromised trust root on affected engines and rotate the key. Never reuse it in production.
- **A maintainer's GitHub account or tag token.** Revoke access and pause affected deployments. Inspect recent pushes, tags, workflow and environment changes, publications and revocations. Restore reviewed code and rotate any credentials that may have been exposed.
- **An OIDC token or `GITHUB_TOKEN`.** Both expire with the run (at most a few hours) and are scoped to it; check the run's logs, the packages it pushed and the tags it moved.

Whatever leaked, note it in the ops log and in the incident record, with the rotation.
