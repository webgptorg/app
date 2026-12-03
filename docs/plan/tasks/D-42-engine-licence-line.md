# D-42. The licence in the engine UI

- **Lane:** D · **Module:** `packages/protocol`, `packages/engine-api`, `packages/conformance`, `apps/dashboard`, `apps/mock-engine`, `apps/engine-ui` · **Milestone:** M5
- **Depends on:** D-30 (#412)
- **Status:** in progress (docs/d-42-engine-licence-line)
- **Spec:** ADR [0021](../../adr/0021-website-license-authority.md), [website licensing](../../design/website-licensing.md), [heartbeat](../../engine-integration/heartbeat.md), ADR [0016](../../adr/0016-engine-capabilities.md)

Implementation awaits the decisions below (#327).

## Goal

People working in a project see the same quiet licence line the dashboard shows (plan, Trial or Expired) and one click takes them to ptbk.io. engine-ui runs under the engine's CSP and reaches only the engine, so the licence travels dashboard → heartbeat reply → engine → engine-api → engine-ui. Advisory: nothing anywhere reads it to allow or refuse anything.

## Proposed design

1. **Protocol.** `HeartbeatReply` (`v: 1`) gains an optional `license`, additive like `attention` on the request. Only v2 heartbeats get a reply; v1 keeps its 204. Shape, strict on the dashboard side and read tolerantly by the engine:
   `license: null | { status: 'active' | 'trial' | 'scheduled' | 'expired', label: { en: string | null, cs: string | null }, manageUrl: string }`.
   Labels are plain text of at most 64 characters, with no `<`, `>` or control characters. The `en` label is the plan name the dashboard header shows (`Business`), and the `cs` label is the website's label as written. `manageUrl` is https, at most 2,048 characters, without credentials. `null` means no licence to show; leaving the field out means the dashboard doesn't read licences, and the engine keeps what it had.
2. **Dashboard.** `handleHeartbeatV2` adds the licence from the **stored** reading (`WebsiteLicenseStore.readLicense` plus `summarizeLicense`) for the engine's organization. It never calls the website on the heartbeat path. Nothing else about the engine or its content is involved.
3. **engine-api.** `EngineInfo.license`, `.nullable().default(null)`, on `GET /engine`, the way `dashboardUrl` travels. That makes it a minor version bump and regenerates `openapi.json`. The in-memory engine and the mock engine hold the last value from the reply, kept across resets like `dashboardUrl`.
4. **engine-ui.** One quiet line in Settings: the plan name in the reader's language (or "ptbk.io license"), the state, and "Manage on ptbk.io" through `ExternalLink`. Nothing without a licence or without the field. The shell comes later, if at all.
5. **Conformance.** The fake dashboard's reply carries a licence, and `GET /engine` shows the same values. A reply without the field leaves them unchanged.
6. **Engine team.** An `AGENT_BRIEF.md` entry ("Changed", "Redo") and a checklist ENG item, written as the notifications entry was. The real engine copies the reply's `license` into `EngineInfo` and nothing else.

About two days over five PRs (protocol and conformance, dashboard, engine-api with the mock engine, engine-ui, docs).

## Decisions needed (Seb)

- **Who sees it:** every member of the project (`GET /engine`, recommended, as the licence is the organization's and holds no secret), or only those with `settings.manage` (a `Settings` field).
- **Labels:** send `en` and `cs` from the dashboard (recommended: the website's Czech label needs the dashboard's English reading), or send only `status` and let engine-ui name it generically.
- **`manageUrl`:** pin it to `https://www.ptbk.io` in the protocol, or accept any https URL (recommended: the protocol is MIT and portable, and staging may use another website origin; the dashboard validates the origin before sending).
