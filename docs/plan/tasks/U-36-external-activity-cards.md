# U-36. External activity cards

- **Lane:** U · **Module:** `apps/engine-ui`, `packages/engine-api`, `apps/mock-engine` · **Milestone:** M2
- **Depends on:** U-35
- **Status:** in progress (feat/external-activity-cards)

## Goal

One human-readable card per concrete planned logical external effect, with stable intent and independent execution history/status. Reuse the engine audit log, not a second store.

## Acceptance criteria

- Show intended effect first (destination/account/target/content); execution methods and chronological attempts separately. Plans have no execution yet.
- Expose planned/in-progress lifecycle in addition to observed outcomes; preserve all attempts and stable impact across a tool switch. Older records and engines remain readable.
- Read-only permission-gated capability, group/filter/detail and accessible localized UI, tested with real and mock contracts.
