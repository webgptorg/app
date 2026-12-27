# AI tools: status, checks and signing in again from the browser

The coding tools a project's agents run on (Claude Code, OpenAI Codex, Gemini CLI, …; the engine's harnesses) can stop working after setup: a provider sign-in expires or is revoked, a key runs out of credit, a tool is signed out. Until now the only way back was a terminal on the engine's host, which a non-technical owner of a project on a server does not have. `ai-tools@1` gives the browser that way back.

Contract: [ai-tools.ts](../../packages/engine-api/src/capabilities/ai-tools.ts). Reference behaviour: the in-memory engine's [ai-tools.ts](../../packages/engine-api/src/in-memory/ai-tools.ts) with its tests. Implementation brief for the engine: the [AGENT_BRIEF entry "AI tools management (ai-tools@1)" of 2026-11-24](AGENT_BRIEF.md), with test cases AT-01 to AT-16.

**Additive under API 1.15.0.** `ENGINE_API_VERSION` does not change: the capability is off until an engine advertises it, the UI shows nothing of it before then, and the one new field on an existing shape (`ChatRecheck.aiToolId`) defaults to `null`.

## What the owner can do

- **See** the enabled tools configured for this project, in the engine's order: their status, how it is authenticated (an account sign-in or an API key, never the key), when a real call last went through it, and what is wrong when something is.
- **Check now**: a real call through the tool, which updates its status.
- **Sign in again**: the provider's own sign-in, completed in the browser with onboarding's `harness-login` prompt (a device code, or a code pasted back).
- **Use an API key instead**: onboarding's `secret` prompt with a link to the provider's key page. The engine verifies the key with a real call before it replaces anything.
- **Sign out**: the configured tool's account sign-in or key is removed from the project. Its selection remains, so it needs sign-in until the owner renews it.
- **Add AI tool**: an explicit owner action reveals other known tools separately from the active list. A catalog tool with a supported browser sign-in may be set up; it joins the configured list only after verification succeeds. Uninstalled or host-only tools need setup on the host. Cancelling leaves the selection unchanged.

Chat turns that fail because a tool needs signing in name the tool, so the chat offers "Sign in again", and Home shows a quiet line while a configured tool needs it. A known or installed but unselected tool is not an error and does not produce a login request or attention notification.

## Temporary availability

A configured tool can be temporarily unavailable without requiring a new credential. The engine can keep it configured, use other permitted tools, and schedule another check. For `AiTool`, keep the existing `status: 'error'` and relevant `problem` while unavailable. For `OnboardingActivity`, report a settled check as `status: 'done'` with optional availability rather than inventing a new status or reporting a successful inference. Setup can continue even when verification must wait. A waiting chat may set `ChatRecheck.availability` without setting its sign-in-only `aiToolId`. A task waiting for a permitted tool can use the existing `waiting-until` state and its reason.

The optional `availability` object is additive in `ai-tools@1`, `onboarding@1` and chat responses:

- `kind`: `quota` (allowance resets), `temporary` (transient provider problem), or `budget` (credits may need replenishing).
- `recheckAt`: optional UTC timestamp of the engine's next planned check, not a promise of availability.
- `toolName`: optional display name (useful for chat rechecks); no credentials or provider account details.

Keep these fields absent for healthy tools and genuine sign-in or installation failures. The engine owns scheduling and retry; the UI presents the waiting state, not its own retry loop. Existing clients ignore the additive fields. No separate member notification is needed for routine quota renewal or transient provider failures. A `budget` reason may show an in-app hint to replenish credits without blocking work on other tools. A rejected or ambiguous new API key must not silently replace an independently verified working credential.

## The model

`AiTool`:

| Field           | Meaning                                                                                                                                                                  |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `id`            | A stable name, the same on every engine for the same tool: `claude-code`, `codex`, `gemini-cli`, `opencode`. Opaque to the UI.                                           |
| `name`          | The tool's own name, e.g. "Claude Code".                                                                                                                                 |
| `version`       | The installed version as the tool reports it; `null` when not installed.                                                                                                 |
| `status`        | `signed-in`, `needs-sign-in`, `error`, `not-installed`, `not-configured` or `disabled` (below).                                                                          |
| `auth`          | `{ method: 'account' \| 'api-key', account }` or `null` while the tool has no credentials. `account` is what the provider calls the account; never anything about a key. |
| `signInMethods` | The ways the owner can sign it in from the browser, in the engine's order; empty when only the host can.                                                                 |
| `checkedAt`     | When a real call through the tool last finished, whatever its outcome; `null` before the first.                                                                          |
| `checking`      | A check runs now; `ai-tool.changed` follows when it ends.                                                                                                                |
| `problem`       | `{ code, message }` on configured tool failures; `null` for `signed-in`, `not-configured` and `disabled`.                                                                |

Statuses:

- `signed-in`: the last real call got an answer.
- `needs-sign-in`: never signed in on this project, signed out, or the provider no longer accepts its sign-in. The owner fixes it here. Problem `not-signed-in` or `sign-in-expired`.
- `error`: the configured tool is not ready for a non-login reason. Problem `key-rejected`, `quota-exceeded`, `provider-unavailable` or `check-failed`.
- `not-installed`: a configured tool is not on this host. Installing is setup's job, not this capability's. Problem `not-installed`.
- `not-configured`: a tool known to the engine but not selected for this project. It is a neutral catalog entry; `problem: null`.
- `disabled`: an explicitly disabled tool. It is a neutral catalog entry; `problem: null` (even when old credentials remain).

`GET /ai-tools` returns `{ items, availableItems? }`. The first list contains only enabled tools that are configured or were selected intentionally, including selected tools with unfinished authentication. The optional second list contains only neutral catalog entries. Presence/installation of a binary and machine-wide credentials are not proof of project selection. A catalog entry does not participate in automatic checks, routing, sign-in notifications, or Home attention; explicit sign-in is allowed only with `ai-tools.manage` and its normal step-up. A rejected or abandoned sign-in does not enable the tool.

Both lists together contain at most 16 unique IDs. Older UI readers ignore `availableItems` and receive only the active list; newer UI readers accept older responses without the catalog and retain the older engine's list semantics, since intent cannot be inferred. No capability-version bump is required.

`problem.message` is the engine's words or the tool's own diagnostic, e.g. "OAuth session expired and could not be refreshed". It is untrusted text the UI renders as text, and it never contains a key, a token or a login code.

## Routes

| Route                                                  | Permission        | Step-up | What it does                                                                                                       |
| ------------------------------------------------------ | ----------------- | ------- | ------------------------------------------------------------------------------------------------------------------ |
| `GET /ai-tools`                                        | `ai-tools.read`   | –       | `{ items, availableItems? }`, at most `MAX_AI_TOOLS` (16) total, no paging                                         |
| `GET /ai-tools/{aiToolId}`                             | `ai-tools.read`   | –       | One tool                                                                                                           |
| `POST /ai-tools/{aiToolId}/check`                      | `ai-tools.read`   | –       | 202 with the tool, `checking` while the call runs; 404 for catalog entries; 409 `ai-tool-not-installed`            |
| `POST /ai-tools/{aiToolId}/sign-ins`                   | `ai-tools.manage` | yes     | `{ method }`; 201 `AiToolSignIn` with its first prompt; 422 `ai-tool-method-unsupported`                           |
| `GET /ai-tools/{aiToolId}/sign-ins/{signInId}`         | `ai-tools.manage` | –       | The sign-in, for polling                                                                                           |
| `POST /ai-tools/{aiToolId}/sign-ins/{signInId}/answer` | `ai-tools.manage` | –       | An answer or an alternative; 409 `ai-tool-sign-in-stale` for a prompt the engine moved past                        |
| `DELETE /ai-tools/{aiToolId}/sign-ins/{signInId}`      | `ai-tools.manage` | –       | Abandon it; the tool keeps what it had                                                                             |
| `DELETE /ai-tools/{aiToolId}/credentials`              | `ai-tools.manage` | yes     | Sign out (idempotent for a configured tool); answers `needs-sign-in` with `not-signed-in`; 404 for catalog entries |

`ai-tools.read` is for who oversees the project (the mock's policy: owners and admins); `ai-tools.manage` decides whose model account and bill the project uses, so engine policy gives it to owners only, like `browser.control`. A check changes no credential, so `ai-tools.read` covers it; rate-limit it (the mock allows 30 a minute per client), since every check is a model call.

### A sign-in

`AiToolSignIn` is one owner's attempt to sign one tool in:

- `id`, `aiToolId`, `method` (the method shown now; an alternative switches it), `expiresAt` (the engine forgets an unfinished sign-in then), `activity` (onboarding's `OnboardingActivity`, e.g. "Check Claude Code"), `tool` (the tool as it is now).
- `status`: `pending` while a prompt waits; `working` while the engine verifies new credentials and shows none; `completed` once they are verified and in use.
- `prompt`: exactly onboarding's `harness-login` or `secret` prompt ([onboarding.ts](../../packages/engine-api/src/capabilities/onboarding.ts)), present exactly while `pending`. `canGoBack` is always `false`. A `harness-login` prompt for an account sign-in offers the alternative "Use an API key instead" when the tool has `api-key` in `signInMethods`; a `secret` prompt offers "Sign in with your account instead" the other way round. Alternatives without `href` are sent as `{ action: 'alternative', alternativeId }`.
- Answers are onboarding's `secret` (`{ value }`) and `harness-login` (`{ returnCode }`, `null` to start the login again) answers, as `{ promptId, action: 'answer', answer }`.

Rules:

1. **Bound to its session.** A sign-in belongs to the gateway session that started it. Any other session, the same member's included, gets 404 for it. Starting a sign-in for a tool ends any earlier one of that tool.
2. **Old credentials stay until new ones work.** Nothing replaces the tool's current credentials until the engine verified the new ones with a real call. A refused key comes back as a new `secret` prompt (new `id`) with `error`; a refused login as the `harness-login` prompt with `status: 'failed'` and the provider's `diagnostic`. Abandoning or letting the sign-in expire changes nothing.
3. **Keys go to the engine's store only.** A key is never sent back, logged, audited, put into an error, a chat, a Book or the heartbeat. The refusal text is fixed, whatever was pasted. Login codes (`userCode`, the returned code) are transient and treated the same way.
4. **Audit, without secrets:** `ai-tool.sign-in.start` (the route), `ai-tool.sign-in.complete` (when new credentials are verified, `details: { method }`) and `ai-tool.sign-out`, each with target `{ kind: 'ai-tool', id, name }`; denied attempts as `denied`.

### Events

`ai-tool.changed { aiToolId }` on `/events`, to members with `ai-tools.read`, whenever a tool's status, credentials or check changes. It carries the ID only; clients read the list again.

## Chat turns that need a sign-in

Work that cannot start because the tool it runs on needs signing in fails with problem code `ai-tool-sign-in-required` (503), whose extension `aiToolId` names the tool:

- A thread's `recheck` carries `aiToolId` (since 2026-11-24, default `null`) when the failed reply needs that tool signed in. The UI shows "Sign in again" on the failure, linking to `/settings/ai-tools?signIn=<aiToolId>`.
- A reply stream that fails for that reason ends with `{ type: 'failed', problem }` where `problem.code` is `ai-tool-sign-in-required` and `problem.aiToolId` is set.
- Any other route that runs a model call (a test chat, a transcription) may answer 503 `ai-tool-sign-in-required` with `aiToolId` the same way.

The engine should not keep retrying such a turn on its own schedule while the tool still needs signing in; once it is signed in again, the recheck may run at once.

## Why not reopen onboarding

The 2026-11-23 brief (item 5) suggested reopening onboarding with a `harness-login` step when a provider sign-in expires, as a stopgap. That mixes a one-time setup flow with day-to-day maintenance, hides the cause from Home and the chat, and gives admins no read-only view. `ai-tools@1` supersedes it: setup stays setup, and the same prompt shapes serve both, so neither the engine nor the UI builds the sign-in twice.

## Conformance

`engine-api.ai-tools.*`, each skipping when `ai-tools@1` is not advertised:

- `engine-api.ai-tools.check`: list and get agree, an unknown tool is 404, Check now answers 202 and settles with a fresh `checkedAt`, a tool that is not installed is 409.
- `engine-api.ai-tools.permissions`: without `ai-tools.read` no list, get or check; without `ai-tools.manage` no sign-in or sign-out (403 naming `ai-tools.manage`), and nothing changes.
- `engine-api.ai-tools.sign-in-flow`: an account sign-in shows a prompt without Back, belongs to its session, refuses a stale or mismatched answer, and leaves the credentials alone until cancelled.
- `engine-api.ai-tools.secret-never-echoed`: a made-up key comes back as a new `secret` prompt with an error, and no response (sign-in, tool, list, audit log) ever contains it.
- `engine-api.ai-tools.sign-in-required`: with the target's test-mode levers (`ConformanceTarget.aiTools`: expire and renew the sign-in of the tool chats run on), the tool reads `needs-sign-in` and a new chat turn fails naming it. Skips without the levers.

## Open for the engine team

1. Which `id` does each harness get? We propose `claude-code`, `codex`, `gemini-cli` and `opencode`.
2. Can every harness verify a key or a sign-in with a cheap real call, and how long does it take? `checking` and `working` exist for calls that take longer than a request should.
3. Does Claude Code's `claude setup-token` fit as a third method, or as an `api-key`-like secret prompt?

## Named harness management (ai-tool-management@1)

A newer engine advertises this separately from `ai-tools@1`. The latter remains available to older clients.
`GET /ai-tool-management` lists all saved harness instances, including disabled ones, their opaque instance IDs,
names, variants and revisions, plus a separate adapter catalog with installation availability. Several named
connections may share a provider. Their instance IDs address the original check/sign-in routes; the engine retains
provider aliases for legacy clients. No resolved credentials are returned.

`POST /ai-tool-management` requires `ai-tools.manage` and fresh step-up. Actions: add (adapter and unique name),
rename, enable, disable, remove, and move up/down. Existing-record actions require the shown instance ID and revision.
A successful add installs supported missing software, saves a disabled connection and then the UI offers the
existing verified sign-in flow. Cancelling leaves a disabled connection, not a secretly enabled account.
A response with `needs-confirmation` has independent last-enabled and current-work requirements; the user must
acknowledge the specific consequence before retrying. Keep shared software and other project credentials intact.
The engine uses the same scoped Git persistence and tool refresh as CLI. Never run onboarding again.

### Provider usage (optional `ai-tool-usage@1`)

`GET /api/v1/ai-tool-usage/{aiToolId}` requires `ai-tools.read`. The ID is the configured tool's existing opaque ID, including named instances. The optional query `refresh=true` requests a fresh, rate-limited provider metadata read. Default reads use a five-minute engine cache; concurrent callers share an in-flight read. Only the Settings page polls. No model check, scheduling policy, notifications, or history are involved.

The strict response contains `status` (fresh, stale, unavailable, unsupported), `observedAt` (nullable), `meters` (an open collection of provider-defined labels/kinds/scopes, optionally percentages, used/total/remaining quantities, units, window lengths, resets and unlimited entitlement), optional-in-meaning nullable `plan` and HTTPS `settingsUrl`, and `sharedWith` for explicitly identified shared profiles. Unknown data is null, never zero; percentages always mean consumed (not remaining), can exceed 100, and are not estimates of costs. Reader schemas tolerate new fields and statuses. The engine returns no raw provider JSON or credentials. Older engines omit the capability, so older Settings behavior remains unchanged.
