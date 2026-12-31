# Wallet desktop fallback

`wallet-desktop@1` lets the owner control the engine host's primary display when the private Wallet browser tab cannot show a native sign-in prompt. It is an optional extension to `wallet-sign-in@1`. The private tab remains in the same project browser profile with the original Wallet record or exact pending step. Without the capability, including `browser-tab@1`-only engines, the tab flow is unchanged.

See [ADR 0019](../adr/0019-live-sessions-inside-the-tunnel.md) and the [typed routes](../../packages/engine-api/src/capabilities/wallet-desktop.ts). The engine's legacy `/computer` page and `/api/v1/computer` endpoints are not part of this App contract.

## Routes and authorization

All paths below are relative to `/api/v1/live-sessions/{sessionId}/desktop`. The gateway requires the original owner session with `browser.watch`, `browser.control`, and `wallet.manage`. Access also requires a live attached `sign-in` tab with a still-valid Wallet binding. A different gateway session cannot use the browser session ID or lease ID. No credential appears in a URL.

| Method   | Path               | Purpose                                                                                                                                      |
| -------- | ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET`    | base               | Read `available`, `unavailable` (with a reason), or `active` (with lease ID and expiry). Does not capture or acquire input control.          |
| `POST`   | base               | Confirm exclusive desktop control with an empty JSON object. Requires fresh passkey step-up.                                                 |
| `GET`    | `/{leaseId}/frame` | Read one private PNG with dimensions and an expiring frame ID.                                                                               |
| `POST`   | `/{leaseId}/input` | Send one allowlisted click, wheel, key or text operation referencing the displayed frame. No clipboard actions, arbitrary shortcuts or code. |
| `DELETE` | `/{leaseId}`       | End only desktop control and let the existing browser viewer display the same tab again.                                                     |

These exchanges use HTTPS on the engine origin through the existing end-to-end TLS tunnel. The gateway enforces same-origin requests. Responses are `Cache-Control: no-store`; the UI holds only transient pixels and never writes typed values to mutation caches or storage. A failed or uncertain input is not automatically replayed. A stale input frame must be reobserved. The engine refuses unsafe or ineligible native capture and input rather than downgrading to the legacy global viewer.

A desktop lease lasts at most two minutes with a 45-second inactivity limit and ends when the underlying attachment or authorization is lost. No desktop operation verifies credentials or changes Wallet request state. An agent has no view of the desktop stream, input or typed text. The tab's independent origin and account checks still apply at its explicit hand-back.

## Verification

- Run the mock engine with `MOCK_WALLET_DESKTOP=available` for a fake desktop or `MOCK_WALLET_DESKTOP=headless` for the unavailable path. The mock never captures the test host. The App CSP tests exercise the owner flow at a phone viewport and browser-tab-only fallback.
- On a supported graphical macOS or Windows engine with desktop capture/input permissions, configure the project browser for a visible window. Use a disposable Wallet login and invoke a genuine OS authenticator selection dialog in the project browser. Confirm that the tab alone does not show it, then use the App on desktop and a physical phone to take over and interact with the prompt. Confirm on the host that physical input keeps priority, and stop if a protected prompt or hardware authentication requires local interaction.
- Return to the tab and confirm the exact sign-in still waits before explicitly handing it back. Check that the wrong account remains pending. Close the viewer during a separate attempt and confirm that the desktop lease releases without completing the request. Repeat on a headless engine and verify that no desktop capture or control is offered.
