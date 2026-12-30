# X-10. Align product terminology with the Promptbook glossary

- **Lane:** Cross-cutting · **Module:** `apps/engine-ui`, `apps/dashboard`, documentation · **Milestone:** M5
- **Depends on:** None
- **Status:** done (#529)
- **Spec:** [Promptbook glossary](https://docs.google.com/document/d/1f3ByFYsm1S53Tdglbz57OdWx2fDjhY7UNs7qBT3YU3I/edit)

Companion engine change: https://github.com/webgptorg/promptbook/pull/433

## Goal

Align English and Czech UI terminology with the engine's companion change, without changing user controls, permissions, API or persisted data.

## Acceptance criteria

- [x] Use Harnesses instead of AI tools in both languages; known legacy onboarding labels remain accepted.
- [x] Label the existing licence count Billable Agents; keep the `specialists` wire field and eligibility unchanged.
- [x] Label Operational and Engine-owned Tasks separately; label the external activity page and count External Activity / Activities; preserve v1 IDs and filters.
- [x] Use the approved `TURN TO` and `TASK PURPOSE OPERATIONAL` vocabulary in the fallback Book editor; the engine migrates old Book sources.
- [x] Distinguish Specialist, Core and Built-in Agents in the grid, table and origin filter; map v1 origins at the boundary.
- [x] Link the companion engine pull request and document unchanged compatibility names.
- [ ] `bun run check` passes; review before merge.
