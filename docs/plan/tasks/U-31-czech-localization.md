# U-31. Czech localization of engine-supplied web copy

- **Lane:** U · **Module:** `apps/engine-ui`, `apps/dashboard`, `packages/gateway-pages` · **Milestone:** M5
- **Depends on:** U-02, U-20, D-09
- **Status:** in progress (fix/u-31-czech-localization)

## Scope

Localize known Promptbook system copy in the Czech web UI, including task states, setup, sign-in diagnostics and the
editor. Keep user text, IDs, answers and engine state unchanged. Prefer typed states and IDs when the engine already
provides them and match the shipped English templates only when the current API sends plain text.

The signed UI stays compatible with existing engines. This does not change the engine API, stored project content, or
the standalone fallback, host desktop and native terminal pages shipped in the Promptbook engine itself.

## Acceptance

- Home and task views show Czech for running work and Wallet waits in Czech without changing English.
- Czech setup prompts keep their original reply values and action IDs.
- User-supplied names and messages are not translated as UI copy.
- Cover the translated presentation and the English and unknown-text fallbacks with tests.
