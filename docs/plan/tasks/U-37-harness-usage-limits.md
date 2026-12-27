# U-37. Show harness account usage limits

- **Lane:** U · **Module:** `apps/engine-ui`, `packages/engine-api`, `apps/mock-engine` · **Milestone:** M5
- **Depends on:** U-25, C-18
- **Status:** in progress (feat/u-37-harness-usage-limits)

## Goal

Show current provider-reported quota windows, spend and credits for each named AI tool in Settings, with a link to the provider's own settings.

## Acceptance criteria

- Additive, read-only, permission-gated contract; old engine responses remain readable.
- All available meters are dynamic; missing, stale and unlimited data are explicit and distinct from zero.
- Use only the selected account's safe normalized observations, with refresh deduplicated by the engine (five-minute TTL and manual refresh).
- No history, alerts, Home changes, paid probing or routing changes. English and Czech UI, mock data and tests.
- Cross-reference the engine pull request.
