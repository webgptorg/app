# D-42. The licence in the engine UI

- **Lane:** D · **Module:** `packages/protocol`, `packages/engine-api`, `packages/conformance`, `apps/dashboard`, `apps/mock-engine`, `apps/engine-ui` · **Milestone:** M5
- **Depends on:** D-30 (#412)
- **Status:** approved design; implementation pending
- **Spec:** ADR [0021](../../adr/0021-website-license-authority.md), [website licensing](../../design/website-licensing.md), [heartbeat](../../engine-integration/heartbeat.md), ADR [0016](../../adr/0016-engine-capabilities.md)

The product decisions below have been approved; implementation follows this design (#327).

## Goal

People working in a project see the same quiet licence line the dashboard shows (plan, Trial or Expired) and one click takes them to ptbk.io. engine-ui runs under the engine's CSP and reaches only the engine, so the licence travels dashboard → heartbeat reply → engine → engine-api → engine-ui. Advisory: nothing anywhere reads it to allow or refuse anything.

## Approved design

1. **Protocol.** `HeartbeatReply` (`v: 1`) gains an optional `license`, additive like `attention` on the request. Only v2 heartbeats get a reply; v1 keeps its 204. Shape, strict on the dashboard side and read tolerantly by the engine:
   `license: null | { status: 'active' | 'trial' | 'scheduled' | 'expired', label: { en: string | null, cs: string | null }, manageUrl: string }`.
   Labels are plain text of at most 64 characters, with no `<`, `>` or control characters. The `en` label is the plan name the dashboard header shows (`Business`), and the `cs` label is the website's label as written. `manageUrl` is HTTPS, at most 2,048 characters, without credentials; the dashboard must validate its exact origin against its configured website origin (official ptbk.io origin in production). `null` means no licence to show; leaving the field out means the dashboard doesn't read licences, and the engine keeps what it had.
2. **Dashboard.** `handleHeartbeatV2` adds the licence from the **stored** reading (`WebsiteLicenseStore.readLicense` plus `summarizeLicense`) for the engine's organization. It never calls the website on the heartbeat path. Nothing else about the engine or its content is involved.
3. **engine-api.** `EngineInfo.license`, `.nullable().default(null)`, on `GET /engine`, the way `dashboardUrl` travels. That makes it a minor version bump and regenerates `openapi.json`. The in-memory engine and the mock engine hold the last value from the reply, kept across resets like `dashboardUrl`.
4. **engine-ui.** One quiet line in Settings for every project member: the plan name in the reader's language (or "ptbk.io license"), the state, and "Manage on ptbk.io" through `ExternalLink`. Nothing without a licence or without the field. The shell comes later, if at all.
5. **Conformance.** The fake dashboard's reply carries a licence, and `GET /engine` shows the same values. A reply without the field leaves them unchanged.
6. **Engine team.** An `AGENT_BRIEF.md` entry ("Changed", "Redo") and a checklist ENG item, written as the notifications entry was. The real engine copies the reply's `license` into `EngineInfo` and nothing else.

About two days over five PRs (protocol and conformance, dashboard, engine-api with the mock engine, engine-ui, docs).

## Decisions

- **Visibility:** every member of the project sees the advisory licence name and state from `GET /engine`; it does not grant or deny access.
- **Labels:** send both `en` and `cs` from the dashboard, with the generic localized label as fallback.
- **Management:** provide a link to ptbk.io. Validate the exact configured website origin before sending; production must use the official ptbk.io HTTPS origin, and staging may use its explicitly configured HTTPS origin. Do not accept credentials or untrusted redirect destinations.
