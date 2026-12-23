# U-35. External activity log

- **Lane:** U · **Module:** `apps/engine-ui`, `packages/engine-api`, `apps/mock-engine` · **Milestone:** M2
- **Depends on:** U-08
- **Status:** in progress (feat/external-activity)

## Goal

Make the engine's durable external action log a first-class, read-only screen, reached from Work navigation and Home. This is separate from the generic platform activity feed; the engine remains the authority for aggregation, impact, priority, drill-down and record details.

## Acceptance criteria

- Advertise a versioned capability and gate both navigation and API on a project-wide management permission; keep older engines working.
- Home shows a bounded recent external-action preview and a link even when there are no records.
- The full log supports the engine's four views, three sort modes, outcome filter, independent impact cutoff, paging and drill-down into groups and individual records.
- Render agent-authored data as plain text; do not expose live secrets, execute actions or duplicate the audit store.
- Localize the UI in English and Czech; test the contract, permission gates and the UI.
