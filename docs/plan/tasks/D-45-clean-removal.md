# D-45. Clean removal: one "Remove project", a removed state and a signed unlink

- **Lane:** D · **Modules:** `packages/protocol`, `apps/dashboard`, `apps/mock-engine`, `packages/conformance` · **Milestone:** M5
- **Depends on:** C-03, D-05, D-06, D-41, D-43, I-05, M-06
- **Status:** done (#431)
- **Engine side:** `ptbk unlink`, `ptbk uninstall` and the removed state are with the engine team through the AGENT_BRIEF entry.
- **Spec:** ADR [0028](../../adr/0028-clean-removal.md) (decisions, contract changes, threat analysis); ADR [0014](../../adr/0014-cryptography.md) and [0010](../../adr/0010-protocol-design-principles.md) §5 (signing contexts); ADR [0026](../../adr/0026-teams-v2.md) (a team is deleted only when empty); ADR [0027](../../adr/0027-notifications.md) (who is told); ADR [0025](../../adr/0025-metering-and-subscriptions.md) (a removed project stops counting); [spec, Pairing and identity](../../spec/zero-trust-spec.md#pairing-and-identity); [engineering.md](../../engineering.md#request-handling-every-http-endpoint); [docs/design/ui.md](../../design/ui.md)

## Goal

A project leaves the platform one way, **Remove project**, from the dashboard or from its own server, and the engine learns that it was removed instead of retrying against a 403 in silence. A removed identity never comes back, in any organization.

## Context

Today "Revoke project" (`engine.revoke`) suspends an engine for good with `status_reason = 'owner-revoked'`, and teams v1's "Delete project" did the same and deleted the team. Teams v2 (D-43) already refuses to delete a team that still holds projects. Neither path tells the engine, and only someone signed in to the dashboard can remove a project. ADR 0028 replaces both with one removal and adds an engine-initiated, signed unlink.

Naming: screens say **Project**; code keeps `engine`.

## Scope

Delivered as these PRs, each with `Refs: D-45`:

1. this brief;
2. protocol: `ProblemDetails.reason`, the unlink contract and its signing context;
3. dashboard server: the unlink route, `reason` on the 403s, `engine.remove`, tombstones, audit, notifications and usage, with the client adapted only as far as the changed API needs;
4. dashboard screens: one "Remove project";
5. mock engine and conformance: the removed state, the unlink request, forged and replayed unlinks; the engine team's AGENT_BRIEF entry.

The protocol, server, screens and mock engine PRs get an independent security review before they merge.

### Protocol (`packages/protocol`)

- `ProblemDetails` and `TolerantProblemDetails` gain an optional `reason: 'removed' | 'suspended'`, sent only with `engine-suspended`. Old engines strip it.
- `UnlinkRequest` v1: `z.strictObject({ v: 1, engineId, ts, nonce })`, `nonce` exactly 16 bytes as canonical base64url. `UNLINK_REQUEST_MAX_BYTES = 1024`.
- `UnlinkResponse` v1: `{ v: 1, removed: true }`, strict, with a tolerant variant for the engine.
- Signing context `ptbk-unlink-v1` in `SIGNING_CONTEXT`. The signature is `Ptbk-Signature: ed25519=<sig>` over `signingInput('ptbk-unlink-v1', origin, sha256(body))`, where `origin` is the dashboard's origin (`https://app.ptbk.io` in production), so neither another engine signature nor a request to another dashboard can be replayed as an unlink.
- `unlinkPath(engineId)`, `buildUnlinkRequest`, `signUnlink(signer, origin, body)` and `verifyUnlink({ rawBody, signatureHeader, engineId, publicKey, origin, now })`, which checks in ADR 0028's order: size, header, signature over the raw bytes, then UTF-8, JSON and the strict schema, path ID equals body ID, `|now − ts| ≤ 120 s`. Nonce freshness is the caller's (it needs a store).
- Coverage stays at the package's ≥ 90 % lines and branches.

### Dashboard server

- **Unlink route.** `POST /v1/engines/:engineId/unlink` through the typed route helper: `auth: 'engine-signature'`, no permission, a per-address rate limit and a per-engine one, raw body capped at 1 KiB, the signature header as for heartbeats. Checks in the ADR's order; the registered public key is looked up by the path's engine ID, also for removed and suspended engines (their key is kept). Then the nonce is recorded as unseen-or-refused for 5 minutes (keyed by engine ID and nonce; expired ones pruned).
- **Answers.** `200 { v: 1, removed: true }` when the engine is now removed, also when it already was or was platform-suspended (idempotent; a platform suspension becomes a removal and its admin audit entries stay); `401 bad-signature` for a missing or malformed header and a signature that does not verify; `401 stale-timestamp` with `serverTime`; `400 invalid-body` for a body that fails the schema or whose ID differs from the path's; `409 replayed-nonce` for a nonce seen within 5 minutes; `404 not-found` for an engine ID the dashboard never registered; `413` and `429` from the route helper.
- **`reason` on the 403s.** Heartbeats and re-registration of a suspended engine get `403 engine-suspended` with `reason: 'removed'` for a removed engine and `reason: 'suspended'` for a platform suspension.
- **One removal.** `engine.remove` (org owners and admins, `SENSITIVE`, step-up) replaces `engine.revoke`, and `POST /api/engines/:engineId/remove` replaces `/revoke`. Both paths (the dashboard and the unlink) run the same domain operation: status `suspended` with `status_reason = 'removed'` (existing `owner-revoked` rows are migrated to it), the tombstone, the org audit entry, notifications and the usage event, all or nothing in D1 where they are in D1. A second removal changes nothing and writes nothing.
- **Tombstones.** A removed engine's ID, public key and hostname are kept for good in a table with no reference to the organization, so they survive deleting it. Registration of a tombstoned ID is refused (`403 engine-suspended`, `reason: removed`) in every organization, the relay registry never returns it, and no custom hostname of it is routed. Existing owner-revoked engines get tombstones in the migration.
- **Audit.** The org audit log records `engine.remove` with the acting user, or with the engine itself as actor for an unlink, without rebuilding `org_audit_log`.
- **Notifications** (ADR 0027): the org's owners and admins and the team's admins are told, in-app and by email by default: "<project> was removed by <person>" and "<project> was removed from its server (`ptbk unlink`)". No content, as every notification.
- **Usage.** `engine.removed` with `via: 'removed' | 'unlinked'` (the `revoked` and `team-deleted` values stay readable for old rows). A removed project stops counting at once (ADR 0025 counts active engines only); its tombstone is never a project.
- **Teams.** Removing a project never deletes its team; the team stays, possibly empty, and is deleted on its own (D-43).
- Logs carry the engine ID and the outcome only, never the nonce, signature or body.

### Dashboard screens

- One **Remove project** in the project's overflow menu replaces "Revoke project", for whoever holds `engine.remove`. It asks for a passkey (step-up) in the confirmation dialog.
- The dialog, in plain words (en and cs): the project stops being reachable within minutes; "If this server or its keys may have been copied, removing the project is what stops the copy: nobody can bring it back, not even you. To use the server again, link it as a new project; its data stays."; and the command to run on the server to remove Promptbook from it, `ptbk uninstall`, with a copy button.
- A removed project reads **Removed** in lists and on its page, with a calm note saying what happened and how to link the server again. The list's "Show revoked" becomes "Show removed".
- Calm, as [docs/design/ui.md](../../design/ui.md): destructive action in the overflow menu, no red walls. Screenshots of the dialog on desktop light and dark and on a phone.

### Mock engine and conformance

- The mock engine handles `403 engine-suspended` by `reason`: `removed` → the removed state: it stops heartbeats and closes and stops opening tunnels, and shows ADR 0028's message ("Removed from <dashboard> on <date>. Your data is still on this server. Link again: `ptbk link` (a new identity and address). Uninstall: `ptbk uninstall`.") in its terminal and `status` command; `suspended` or absent → as today. The state survives a restart.
- An `unlink` operator command (the mock's `ptbk unlink`) sends the signed request, enters the removed state on `200`, and says the project must be removed in the dashboard on `404` from an old dashboard.
- Conformance: the fake dashboard answers heartbeats with `reason: removed`, and the suite checks that the engine sends no heartbeat and opens no tunnel after it; a valid unlink is accepted once; a forged one (another key), one signed under another context or origin, a replayed nonce and a stale timestamp are refused, against a reference verifier.
- The AGENT_BRIEF gets a dated entry for the engine team covering ADR 0028 (b) to (d): the removed state and message, `ptbk unlink`, and `ptbk uninstall` with its steps and the `--purge` confirmation.

### Docs

- Spec: "Engine key compromised" says remove, not revoke; "The platform cannot" adds "and tell an engine it was removed, which stops it connecting"; the metadata table keeps a removed engine's ID, public key and hostname for good.
- Engine integration docs for the unlink request and `reason`.

## Out of scope

- The real engine's `ptbk unlink` and `ptbk uninstall` (engine team, from the AGENT_BRIEF entry).
- An undo, or reusing a removed identity (ADR 0028, decision 1).
- Deleting organizations (no such flow yet); tombstones are only made ready for it.

## Acceptance criteria

- [ ] Protocol: every unlink reject path is a test (forged signature, wrong key, a signature under another context or origin, path ID ≠ body ID, stale `ts` in both directions, oversize, unknown field, malformed nonce); coverage ≥ 90 %.
- [ ] Unlink route: the check order is tested (a bad signature on an oversized or malformed body is refused before parsing); a replayed nonce within 5 minutes is refused; a removed or platform-suspended engine answers `200` idempotently and a suspended one becomes removed; unknown engine `404`; per-address and per-engine rate limits.
- [ ] Heartbeat and re-registration answer `reason: removed` or `reason: suspended` as the engine's state says.
- [ ] Remove project: step-up required, `SENSITIVE` blocked during the recovery cooldown, members refused, idempotent, the team stays, audit entry with the user, notifications to org owners and admins and the team's admins, usage `engine.removed` `via: removed`.
- [ ] Unlink: audit entry with the engine as actor, the same notifications, usage `via: unlinked`.
- [ ] Tombstones: re-registration of a removed ID is refused in its own and in another organization; the registry never returns it; existing owner-revoked engines are tombstoned by the migration.
- [ ] Screens: one Remove project with passkey step-up and the copy above, en and cs; screenshots approved.
- [ ] Mock engine and conformance: removed state and message, no heartbeat or tunnel after removal, a signed unlink, forged and replayed unlink cases.
- [ ] AGENT_BRIEF entry and spec updates.

## Risks and open points

- An engine that never upgrades keeps beating against the 403 as today (ADR 0028, Downgrade); the per-engine heartbeat limit already bounds it.
- The origin in the signed input must be the dashboard's public origin as engines see it; behind a proxy or in the local stack it is configured, never read from the request.
