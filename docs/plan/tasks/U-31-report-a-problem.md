# U-31. Engine UI: "Report a problem" through the dashboard

- **Lane:** U · **Module:** `apps/engine-ui` · **Milestone:** M5
- **Depends on:** D-46
- **Status:** in progress (feat/u-31-report-a-problem)
- **Spec:** ADR [0030](../../adr/0030-user-feedback.md); [ADR 0003](../../adr/0003-ui-as-signed-bundle.md) (ships in a signed UI release)

## Goal

A member reports a problem from inside a project with a screenshot they reviewed and redacted, without engine-ui talking to anyone.

## Scope

- "Report a problem" in the account menu, hidden when the engine's `dashboardUrl` is null or not https.
- The D-46 dialog and capture. "Continue on app.ptbk.io" opens `dashboardUrl + '/feedback#r=' + base64url(JSON)` in a new tab with `noopener,noreferrer`: the message, the screenshot if any, the page as origin and path only, the engine ID and when it was prepared.
- The fragment is capped at about 1 MB: JPEG quality and size step down to fit, and the screenshot is dropped with a visible note if it still does not fit.
- No network call, no CSP or engine header change.

## Acceptance criteria

- [ ] Unit tests for the menu entry's visibility and the handoff URL.
- [ ] engine-ui `test:csp`: the dialog, capture (mocked `getDisplayMedia`) and editor run with no CSP or Trusted Types violation, and opening the handoff makes no request.
- [ ] **Status** line above set to `done (#<PR>)`.
