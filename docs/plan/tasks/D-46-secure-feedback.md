# D-46. Secure feedback with screenshots: our own reporter and the dashboard side

- **Lane:** D · **Modules:** `packages/ui`, `apps/dashboard` (and `apps/engine-ui`'s message catalogue for the shared strings) · **Milestone:** M5
- **Depends on:** D-06, U-02
- **Status:** in progress (feat/d-46-secure-feedback)
- **Spec:** ADR [0030](../../adr/0030-user-feedback.md) (decisions and threat analysis); [spec, Security hardening](../../spec/zero-trust-spec.md); [docs/design/ui.md](../../design/ui.md)

## Goal

People report a problem with a screenshot they have seen and redacted, from the dashboard and (U-31) from a project, and Contember's support works on it in clientcare as today. Nobody can make a report leave without the person's click, and our servers never see one.

## Context

Draft PR #301 put the third-party ucho widget into the dashboard. It needs CSP relaxations (Trusted Types, inline styles, `data:` images) that we will not make, and it could never run in engine-ui. clientcare accepts a plain JSON POST of ucho's `FeedbackPayload`, so we produce that payload ourselves and drop the dependency.

## Scope

1. **Reporter in `packages/ui`**, CSP-safe (no inline styles, no `<img>` with `data:`/`blob:`, canvas only):
   - a feedback dialog with a message, "Add screenshot" and a screenshot editor;
   - capture of the current tab with `getDisplayMedia` (steered to this tab, one frame, every track stopped at once), the dialog hidden meanwhile, downscaled to ≤ 1920 px wide;
   - the editor: highlight, redact (an opaque box burned into the pixels), undo, clear; what the canvas shows is what is sent;
   - the handoff format engine-ui and the dashboard share: `{ v: 1, message, screenshot?, page, engineId, preparedAt }`, base64url JSON in a URL fragment, a strict schema, ≤ 1 MB, with JPEG quality and size stepped down to fit.
2. **Dashboard**:
   - "Send feedback" in the user menu opens the dialog; Send POSTs ucho's `FeedbackPayload` from the browser to `https://clientcare.contember.com/ucho/project/<id>/task`;
   - `/feedback` receives a project's report from the fragment, strips it at once, keeps it in memory (and in `sessionStorage` under a one-time key across sign-in), shows it for review and more redaction, labels its source, and sends it the same way;
   - the sender (email, user ID, org ID) always comes from the session; the console is always `[]`; locations are origin and path only;
   - CSP: `connect-src` gains `https://clientcare.contember.com`, nothing else;
   - on only when the build sets `VITE_UCHO_PROJECT` (a UUID); the staging build sets it.
3. **ADR 0030** with the threat analysis, and the security and spec docs that said nothing ever leaves a project updated for this user-initiated path.

## Out of scope

- "Report a problem" in engine-ui (U-31).
- An owner setting to turn reporting off for a project (needs an engine-api setting; follow-up in ADR 0030).
- Any server-side storage or proxy of reports.

## Acceptance criteria

- [ ] Unit tests: handoff schema and encode/decode, size stepping, sanitising, payload building; redaction changes the pixels.
- [ ] Dashboard CSP test: the dialog, capture (mocked `getDisplayMedia`), the editor and the `/feedback` receiver run with no CSP or Trusted Types violation, and the only foreign request is the POST to clientcare.
- [ ] Scoped checks for `@ptbk/ui` and `@ptbk/dashboard` pass.
- [ ] **Status** line above set to `done (#<PR>)`.
