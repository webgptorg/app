# U-34. Manage harness instances after onboarding

- **Lane:** Engine UI · **Module:** engine-ui, engine-api, mock engine · **Milestone:** M5
- **Depends on:** U-25, C-18, M-13
- **Status:** in progress (feat/u-34-harness-management)

## Scope

Owner can add, rename, reauthenticate, enable, disable, remove and reorder named harness connections from Settings → AI tools. Reuse shared onboarding prompt components, without changing project onboarding. Multiple independently authenticated connections of a provider are supported; installation uses supported engine adapters. Preserve the v1 status/sign-in surface for old engines; gate new management actions by capability. No browser/runtime editing or raw configuration editor.

## Acceptance criteria

- Instance-addressed operations and diagnostics, including duplicate provider instances and disabled connections.
- Owners only, validated request bodies, step-up for mutations, no credential disclosure, no stale overwrite.
- Engine reuses shared tool operations, verifies credentials before replacement and preserves running work with explicit acknowledgement.
- Contract, reference engine, UI and regression tests; linked engine PR.
