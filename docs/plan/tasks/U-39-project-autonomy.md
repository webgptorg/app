# U-39. Project autonomy and decision lifecycle

- **Lane:** U · **Module:** `apps/engine-ui`, `packages/engine-api` · **Milestone:** M2
- **Depends on:** U-38
- **Status:** in progress (feat/project-autonomy)

## Goal

Engine-owned project decision autonomy policy shared by CLI, setup and application; maintain decision history and link external-activity Books.

## Acceptance criteria

- Capability-gated project autonomy settings with three presets and editable thresholds, project versioned engine persistence.
- Strict typed API; mock and UI tests; engine-driven setup.
- No decision content leaves the engine. Existing clients retain compatible responses.
