# U-38. Project decisions

- **Lane:** U · **Module:** `apps/engine-ui`, `packages/engine-api`, `apps/mock-engine` · **Milestone:** M2
- **Depends on:** U-36
- **Status:** in progress (feat/project-decisions)

## Goal

One engine-owned board of human decisions, independent of chat threads and linked to affected tasks and external activities. No engine content is stored by the dashboard or relay.

## Acceptance criteria

- Capability-gated, authenticated list/detail and explicit version-checked answer, revision, archive and revocation operations; readers need chat read permission, decision makers need chat write permission.
- Pending count, impact/age ordering, options, custom answer and comment, future preference checked by default, expandable detailed context, linked work and author, and separate history.
- Localized accessible UI; older engines continue to work; strict contract and mock coverage.
