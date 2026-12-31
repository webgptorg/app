# Heartbeat

Every minute the engine tells the dashboard it is alive, with a small signed payload of numbers only. The heartbeat is the public promise of what we learn about an engine: no names, no free text, no content.

Spec: [Interfaces (draft)](../spec/zero-trust-spec.md#interfaces-draft) 4, [What our platform can and cannot do](../spec/zero-trust-spec.md#what-our-platform-can-and-cannot-do), [Transparency and verifiability](../spec/zero-trust-spec.md#transparency-and-verifiability) (security panel). The spec's Interface 4 still shows an older signing input; the contract code below is authoritative.

## Exchange

```mermaid
sequenceDiagram
    participant E as Engine
    participant D as Dashboard API
    loop every 60 s
        E->>E: seq = max(lastSeq + 1, now in ms), persist it
        E->>E: body = buildHeartbeat(input)
        E->>E: header = signHeartbeat(signer, body)
        E->>D: POST heartbeatPath(engineId), Ptbk-Signature: ed25519=..., body
        alt accepted
            D-->>E: 2xx
        else stale timestamp
            D-->>E: problem+json with serverTime
            E->>E: show clock skew in the security panel
        end
        E->>E: keep body for the security panel
    end
```

## What the engine must do

- Send a heartbeat every 60 seconds (the first one should go out right after registration and the first tunnel, without waiting for the certificate or the UI bundle; [installation.md](installation.md#what-the-dashboard-reads)): `POST` to `heartbeatPath(engineId)` (`/v1/engines/{engineId}/heartbeat`) on the dashboard API, directly over HTTPS (not through the relay), honouring `HTTPS_PROXY` and `NO_PROXY`. A failed send is logged with its status code and not retried before the next tick; missed beats are not backfilled.
- Build the body with `buildHeartbeat(input)`. It validates against the strict `Heartbeat` schema and returns the exact bytes to send. Never re-serialise the body after signing: the signature covers these bytes.
- Sign with `signHeartbeat(signer, body)`. It signs `signingInput('ptbk-heartbeat-v1', sha256(body))` with the **raw 32-byte** SHA-256 digest, not its hex or base64url text, and returns the header value `ed25519=<base64url signature>` for `HEARTBEAT_SIGNATURE_HEADER` (`Ptbk-Signature`). A heartbeat signature therefore cannot be reused for any other message.
- Keep the body within `HEARTBEAT_MAX_BODY_BYTES` (12 KiB).
- Make `seq` strictly increasing across restarts. Send `max(lastSeq + 1, Date.now())` and persist it durably (write a temporary file, `fsync`, rename) **before** sending, so a crash never reuses a value; gaps are fine. An engine that loses its state but keeps its key is then not locked out.
- Set `ts` to the current UTC time (RFC 3339 with `Z`). The dashboard refuses a heartbeat more than `HEARTBEAT_MAX_SKEW_MS` (2 minutes) away from its own clock.
- For licensing, include the optional `specialists` count (0 to `agents` inclusive) in both heartbeat versions: the non-deleted own agents of the project, excluding every core or system agent regardless of customization. `agents` remains the whole non-deleted inventory for diagnostics. Do not send names or infer `specialists` from a fixed number of built-ins. Older engines omit the field; the dashboard treats their licensed count as unknown. Deploy the accepting dashboard before the extended sender.
- Send only what the schema allows: `version` (SemVer), `uptimeS`, `diskPct` and `ramPct` rounded to tens, `cpuLoad` (`CpuLoad`: `low`, `medium`, `high`), `update` (`UpdateState`: `none`, `available`, `pending`, `installing`), and the counts `agents` and `members` (0 to `MAX_HEARTBEAT_COUNT`). Count agents that are not deleted (soft-deleted agents in the trash are left out, as in `GET /agents` by default) and members who can sign in: status `active` and at least one registered passkey. `members` is therefore 0 until the owner's first passkey and again after `owner --reset`, which is how the dashboard tells an engine still waiting for its owner ([installation.md](installation.md#what-the-dashboard-reads)). An engine with `onboarding@1` also sends `setup` (`SetupState`: `pending` from pairing until its setup completes, then `done`); the dashboard shows "Setup not finished" on a paired engine still `pending`. Leave it out without browser setup. An engine holding an owner setup handoff slot sends `ownerHandoff: "ready"` (`OwnerHandoff`) while that slot is live, it has no owner and its address serves `/setup` (relay connected, certificate valid), and sends a heartbeat as soon as that starts, without waiting for the interval ([ADR 0023](../adr/0023-owner-setup-handoff.md)); leave it out otherwise, and always when no dashboard gave you a commitment.
- Round percentages with `buildHeartbeat`'s rule: to the nearest ten, halves up (`Math.round(value / 10) * 10`). A value outside 0–100 is a bug and throws.
- Show the last heartbeat body **verbatim** in the security panel: `GET /security` returns it as `lastHeartbeat.body`, the exact bytes sent, as text, with `sentAt` ([engine-api.md](engine-api.md#notifications)). The owner can see everything we learn.

## Heartbeat v2 and the reply (teams)

Once the engine handles access tickets and member revocations ([ADR 0018](../adr/0018-teams-and-member-access.md), [engine-api.md](engine-api.md#access-requests)), it sends `buildHeartbeatV2` instead: the same fields with `v: 2`, plus `accessRequests` (pending requests) and `acks`, at most `MAX_HEARTBEAT_ACKS` (32) `{ id, outcome }` for IDs the dashboard issued. The body still carries no names or free text and stays under `HEARTBEAT_MAX_BODY_BYTES`.

- Ack a ticket `approved` or `declined` once its request is handled, and `removed` when a member who joined with it is removed on the engine. Ack a revocation `revoked`, `refused-owner` (the last owner), `refused-disabled` (the owner switched dashboard removals off) or `not-found`. Keep sending an ack until a heartbeat carrying it is accepted, then drop it.
- The dashboard answers an accepted v2 heartbeat with 200 and a `HeartbeatReply` `{ v: 1, revocations }` (a v1 heartbeat still gets 204). Read it with `TolerantHeartbeatReply` and refuse a body over `HEARTBEAT_REPLY_MAX_BYTES`. Check each revocation with `verifyMemberRevocation` against the member key pinned at registration ([identity-and-registration.md](identity-and-registration.md#registration)); apply one that is `accepted` and ack it. Ignore every other verdict, without an ack: a forged or misdirected revocation must change nothing.
- D-42 adds an optional advisory `license`: `null` or `{ status, label: { en, cs }, manageUrl }`. The four statuses are `active`, `trial`, `scheduled`, and `expired`. A missing field preserves a previously cached value; `null` clears it. Labels are plain text (up to 64 characters) or null, and the management link is HTTPS without credentials (up to 2,048 characters). The dashboard must validate its exact configured website origin before sending it. This metadata never grants or denies access.
- Before applying an accepted revocation, check it against the person's current membership: if `revocationPredates(revocation, joinedAt)` holds, where `joinedAt` is when you stored the access request through which they joined (or their pending one), it was meant for an earlier membership. Apply nothing, keep a pending request, and ack it `not-found`. `MEMBER_REVOCATION_MAX_SKEW_MS` (120 s) absorbs the clock difference the heartbeat already bounds. No store of applied revocation IDs is needed (`member-access.revocation.stale-ignored`).
- With dashboard removals switched off, still delete a pending request from the person the revocation names, then ack `refused-disabled`.
- An engine registered without a member key keeps sending v1.

## Things waiting (notifications)

An engine with `notifications@1` ([ADR 0027](../adr/0027-notifications.md), [engine-api.md](engine-api.md)) tells the dashboard how many things wait for whom, so it can email people who are away. Only counts: never what the items are, their titles or when each happened.

- `attention` is an optional v2 field: at most `MAX_HEARTBEAT_ATTENTION` (64) `HeartbeatAttention` entries `{ to?, kind, count }`. `kind` is an `AttentionKind` (`agent-waiting`, `task-failed`, `tool-sign-in`); `count` is 1 to `MAX_HEARTBEAT_COUNT`; at most one entry per `to` and `kind`, and a project-wide entry has no `to`. A body that breaks any of this is `invalid-body`.
- `count` is the number of open items of that kind the person has **not seen** in the engine UI (`GET /me/notifications/unseen`). Seeing or handling them lowers it; leave out an entry whose count is 0.
- `to` is the `dashboardUserId` of an active member who joined with a dashboard ticket you acked `approved`. Never anyone else: the owner who set up with the setup secret and members invited by link have no dashboard user ID, and their personal items stay in the engine UI only.
- Project-wide items (an AI tool that needs signing in again) go in entries without `to`; the dashboard sends them to the project's managers it knows.
- More than 64 entries: send the 64 with the largest counts.
- The owner's switch: send `attention` (an empty list when nothing waits) while `GET /settings` → `dashboardAttention` is `true`, and leave it out entirely while it is `false`. It is on by default and off by default in strict mode. v1 heartbeats never carry it.
- The security panel shows this field like every other: it is part of the body.

## Failure handling

The dashboard checks, in this order, with `verifyHeartbeat`: body size, signature header, the signature over the raw bytes, the strict schema, that the path's engine ID equals the body's, that `seq` is greater than the last one, and the clock. Each failure maps to a problem+json answer:

| Answer                                                                                     | Outcome (`HeartbeatVerification`) | What the engine should do                                                                                                                                                             |
| ------------------------------------------------------------------------------------------ | --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 204, no body                                                                               | `accepted`                        | Nothing                                                                                                                                                                               |
| 401 `bad-signature-header`, 401 `bad-signature`, 400 `invalid-body`, 400 `engine-mismatch` | the same names                    | A bug in the engine: log it, keep going, fix the code                                                                                                                                 |
| 409 `replayed-seq`                                                                         | `replayed-seq`                    | Its `seq` store went backwards: move `seq` forward with `max(lastSeq + 1, Date.now())`                                                                                                |
| 401 `stale-timestamp` with `serverTime`                                                    | `stale-ts`                        | Read `serverTime` from the problem body, show the skew (local time minus `serverTime`, negative when the engine is behind) in the security panel, and tell the owner to fix the clock |

Before `verifyHeartbeat` runs, the dashboard can also answer 429 `rate-limited` (per IP, then per engine), 413 `too-large` for a body over `HEARTBEAT_MAX_BODY_BYTES`, 400 `invalid-request` for a malformed engine ID, 404 `not-found` for an unknown engine and 403 `engine-suspended`. Log these and keep sending on the normal interval, except 403 `engine-suspended` with `reason: removed`: the engine was removed for good, so it stops heartbeats and tunnels ([Removal](identity-and-registration.md#removal)).

`ProblemDetails` in `@ptbk/protocol` carries the optional `serverTime` field for exactly this case, and `reason` (`removed` or `suspended`) with `engine-suspended`. The codes above are what the dashboard answers (D-05); they are not exported contract constants yet (see the [open points](README.md#open-points)). Read the problem with `TolerantProblemDetails` and act on `serverTime` when it is present.

## Contract exports

| Need                    | Export                                                                                                                                                | Source                                                   |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| Payload                 | `Heartbeat`, `HeartbeatInput`, `CpuLoad`, `UpdateState`, `buildHeartbeat`, `MAX_HEARTBEAT_COUNT`, `HEARTBEAT_MAX_BODY_BYTES`, `HEARTBEAT_MAX_SKEW_MS` | [heartbeat.ts](../../packages/protocol/src/heartbeat.ts) |
| Signature and path      | `signHeartbeat`, `HEARTBEAT_SIGNATURE_HEADER`, `parseSignatureHeader`, `heartbeatPath`                                                                | [heartbeat.ts](../../packages/protocol/src/heartbeat.ts) |
| What the dashboard runs | `verifyHeartbeat`, `HeartbeatVerification`                                                                                                            | [heartbeat.ts](../../packages/protocol/src/heartbeat.ts) |
| Errors                  | `ProblemDetails`, `TolerantProblemDetails`                                                                                                            | [problem.ts](../../packages/protocol/src/problem.ts)     |

Golden vector: the `heartbeat` case in [`signed-message-vectors.json`](../../packages/protocol/src/signed-message-vectors.json) (exact body, its SHA-256, the signing input and the signature header, with the RFC 8032 test key).

## Conformance

The `heartbeat` suite (C-08) starts the engine with the [launch contract](identity-and-registration.md#launch-contract) and acts as the dashboard. `engine-api.security.heartbeat-body` checks the security panel's copy of the body.

| Check                                      | What it proves                                                                                                                                                                                                    |
| ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `heartbeat.signature.verifies`             | The first beat goes to `heartbeatPath(engineId)` with `Ptbk-Signature`, and `verifyHeartbeat` accepts it over the exact bytes                                                                                     |
| `heartbeat.body.strict`                    | Every body is within `HEARTBEAT_MAX_BODY_BYTES`, a strict `Heartbeat` (percentages in tens), its `ts` within `HEARTBEAT_MAX_SKEW_MS`, its `version` the registered one                                            |
| `heartbeat.seq.increasing-across-restarts` | `seq` strictly increases from beat to beat and across a restart                                                                                                                                                   |
| `heartbeat.cadence.interval`               | Beats come every 60 s (5 s early to 10 s late), and a beat answered 503 is not retried before the next tick. Skips when the run overrides the interval                                                            |
| `heartbeat.errors.keeps-sending`           | After 429, 403 `engine-suspended` (without `reason`, and with `reason: suspended`), 404, 401 `bad-signature` and 401 `stale-timestamp` the engine keeps running and beats on the interval, never sooner           |
| `removal.heartbeat.stops`                  | After 403 `engine-suspended` with `reason: removed` the engine sends no further heartbeat; the `removal` suite also checks tunnels, a restart and the message ([Removal](identity-and-registration.md#removal))   |
| `heartbeat.stale-ts.skew-shown`            | After `stale-timestamp` answers claiming the dashboard is 10 minutes ahead, the security panel (reached through the tunnel suite's relay) shows `clockSkew.seconds` of about −600; skips without a session source |

The interval is not part of the launch contract. To iterate faster, give the engine a development setting of its own in the engine command and pass `--heartbeat-interval-s` with the same value. Only a run at the default interval passes the cadence check.

## Reference implementation

Reference implementation: merged (M-06).

- [build-heartbeat.ts](../../apps/mock-engine/src/domain/heartbeat/build-heartbeat.ts): `buildHeartbeat` and `signHeartbeat` over the same bytes, `ts` from the clock in UTC seconds.
- [heartbeat-loop.ts](../../apps/mock-engine/src/domain/heartbeat/heartbeat-loop.ts): one beat per interval; failures logged with the status code only, no retry, no backfill; the body kept verbatim for `GET /security`; the clock skew from a `stale-timestamp` answer; stops for good after `reason: removed` (D-45).
- [start-mock-engine.ts](../../apps/mock-engine/src/app/start-mock-engine.ts) starts it when the first tunnel is ready, or after one interval if none is; [owner.ts](../../apps/mock-engine/src/domain/onboarding/owner.ts) counts the members who can sign in (M-08).
- [fs-seq-store.ts](../../apps/mock-engine/src/adapters/fs-seq-store.ts): `max(lastSeq + 1, now)`, persisted with a temporary file, `fsync`, rename and a directory `fsync` before the beat is built.
- [os-system-stats.ts](../../apps/mock-engine/src/adapters/os-system-stats.ts): disk of the data directory, memory, and the 1-minute load per core as `low` (below 0.5), `medium` (below 1) or `high`.
