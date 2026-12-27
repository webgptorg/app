# 0031. Automatic signed UI releases for staging

- **Status:** Proposed
- **Date:** 2026-12-16
- **Scope:** Staging only. Supplements [ADR 0003](0003-ui-as-signed-bundle.md) and [ADR 0014](0014-cryptography.md).

## Context

A merged UI fix could wait for a maintainer to download artifacts, sign them locally and upload them. The repository is now public and supports restricted GitHub environments. Installed engines pin the exact identity of the tag push in `ui-release.yml`, including its repository ID, workflow, tag, trigger and commit.

## Decision

Use the main-only `ui-staging` environment for an opt-in staging coordinator. It waits for successful push CI on the exact commit, tags that commit without a version bump on main, waits for the matching tag build, then signs and verifies the regular release on main. The tag-triggered `ui-release.yml` workflow cannot access the `ui-staging` environment. Uploads are serialized. A manual dry run checks both signatures and authenticated bucket reads without publishing. [Operations and recovery](../runbooks/deploy.md#ui-releases).

Use only staging credentials. The production hardware-key requirement, independent approval, security-release quorum, engine trust roots and update delays remain unchanged. No production key may be added to this environment.

## Consequences

The UI has access to decrypted engine data. In staging, both signatures now depend on GitHub Actions. A compromise of protected main or the CI control plane could distribute malicious UI to staging installations, including CLI installations using the embedded staging policy. The staging key can also sign revocations. Keep main protected, review every workflow, dependency and signer change, and restrict credentials to the app repository and staging bucket. Never transfer this exception to production.

The existing signed release and revocation checks still run on engines. Periodic renewal preserves every revocation. Either key in the staging policy's `releaseKeys` may sign releases and renew the list, including when the signer changes; a maintainer key may not renew in CI. Staging keeps no backward compatibility: an engine that predates the signing key refuses the release and the list, and must update the engine (decided 2026-12-22, when only the second key was available to CI). Adding a revocation and adding or removing keys remain explicit operator decisions.
