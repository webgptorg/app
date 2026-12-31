# Product terminology

The [Promptbook glossary](https://docs.google.com/document/d/1f3ByFYsm1S53Tdglbz57OdWx2fDjhY7UNs7qBT3YU3I/edit) is authoritative. Companion engine change: [webgptorg/promptbook#433](https://github.com/webgptorg/promptbook/pull/433).

| Preferred term         | Czech                          | Meaning                                                                                            |
| ---------------------- | ------------------------------ | -------------------------------------------------------------------------------------------------- |
| Tool                   | Nástroj                        | Umbrella category for configured project tools.                                                    |
| Harness / Harness Tool | Harness / Nástroj typu harness | Execution technology / its named configured tool instance; UI: Harnesses. Browser is another Tool. |
| Built-in Agent         | Vestavěný agent                | Engine-defined, e.g. Expert.                                                                       |
| Core Agent             | Základní agent                 | Materialized foundational agent Book.                                                              |
| Specialist Agent       | Specializovaný agent           | Other project-specific agent Book.                                                                 |
| Billable Agent         | Licencovaný agent              | Commercial classification, currently exactly Specialist Agents.                                    |
| Content Task           | Obsahový úkol                  | Serves the project's goals.                                                                        |
| Operational Task       | Provozní úkol                  | Enables the project's work; independent of provenance.                                             |
| Engine-owned Task      | Úkol vlastněný enginem         | Engine-defined task.                                                                               |
| External Activity      | Externí aktivita               | External change; independent of Trace, the harness output.                                         |
| Who to Ask / TURN TO   | Na koho se obrátit             | Canonical Book commitment; engine migrates TEAM and compound withdrawals.                          |
| Project Console        | Projektová konzole             | CLI `ptbk console`; `--no-console` opts out. No legacy CLI aliases in the new engine.              |
| Promptbook Dashboard   | Promptbook Dashboard           | Central account and engine registration, not per-project App.                                      |

Project Books are Agent, Task, Chat and Decision. An Artifact is a project output file, not a Book entity. Integration and Skill retain distinct implementation contracts.

The engine migrates `TASK PURPOSE SYSTEM` to `TASK PURPOSE OPERATIONAL`. The App translates the three legacy v1 origin values (`content`, `core`, `system`) to Specialist, Core and Built-in Agents; old and new engines still expose the v1 purpose value `system` for Operational Tasks. The URL, event, capability, permission, schema, billing grant and persisted identifiers (including `ai-tools@1` and `specialists`) remain compatible; a breaking contract migration needs a new version alongside existing versions. Billing still counts only Specialist Agents, not all project Books.

Review both PRs together and release the next minor versions after approval and passing checks.
