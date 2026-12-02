# D-43. Teams v2: team admins and several projects per team

- **Lane:** D · **Module:** `apps/dashboard` · **Milestone:** M5
- **Depends on:** D-13, D-14, D-40, D-41
- **Status:** done (#420)
- **Follow-up:** once production runs #417, a small contract PR drops `team_members.access`; it waits for the production environment.
- **Spec:** ADR [0026](../../adr/0026-teams-v2.md) (decisions, permission table, data model, threat analysis); [teams spec](../../spec/teams.md); ADRs [0006](../../adr/0006-organizations-and-roles.md), [0018](../../adr/0018-teams-and-member-access.md), [0025](../../adr/0025-metering-and-subscriptions.md), [0027](../../adr/0027-notifications.md), [0028](../../adr/0028-clean-removal.md); [docs/design/ui.md](../../design/ui.md)

## Goal

A team is a department: it holds several projects, and its team admins add colleagues who are already in the organization, link projects into it and see its usage, without asking an org owner. The engine still approves every person on every project.

## Context

Teams v1 (D-13, D-14) let only org owners and admins manage people, and a team held at most one engine (the unique `engines.team_id`). ADR 0026 lifts both, and ADR 0018 designed the model so that this is additive: invites, members and requests hang off the team; tickets, acks and revocations are per engine. Nothing changes in the contracts or on the engine.

Naming: screens say **Team** and **Project**; code keeps `team` and `engine`.

## Scope

Delivered as three PRs, each mergeable on its own:

1. this brief;
2. data model, policy, API and the notification hook, with the client adapted only as far as the changed API needs;
3. the screens.

### Behaviour

- **Several projects per team.** A team lists its projects: engines bound to it that were not removed (owner-revoked). A platform-suspended project still counts. A team may have none.
- **Team role.** Each team member is `admin` or `member` of that team. Team creators, invited people and people added later start as `member`.
- **Permissions** exactly as ADR 0026's table, with its footnotes:
  - org owners and admins keep every power they have today, in every team;
  - only an owner acts on an owner, also for appointing and demoting;
  - a team admin removes only people whose org role is `member` (footnote \*\*): an org owner or admin is `forbidden`;
  - a team admin cannot appoint team admins, invite into the organization, change org roles, see billing or org usage, rename or remove projects, or create, rename or delete teams.
- **Linking into a team** uses the existing team link code; the entitlement and limit checks of `issueLinkCode` apply unchanged (`not-entitled`, `engine-limit`). `team-has-engine` is gone. A team may have several pending codes; issuing one no longer ends the others.
- **Access is per project.** `GET /api/teams/:teamId` shows each member's access on each of the team's projects. "Open" asks for a ticket for one project. Who linked a project holds its setup secret and is recorded as approved on it.
- **Proposed role** in a ticket: `admin` for org owners and admins and for the team admins of the ticket's team; `member` otherwise.
- **Leaving and removal** queue a member revocation on every project of the team (not on removed ones, which never ack). Removal from the organization does so for every team.
- **A `removed` ack** (an engine admin removed someone who joined by ticket) resets that person's access to **that project** to none; they stay in the team. Teams v1 dropped them from the team, which with several projects would hide them from the dashboard while they keep the other projects, and leave the organization no way to remove them there. They can ask that project again, which its approvers may decline; a team admin or org manager removes them from the team if they should go.
- **Deleting a team** is refused with `409 team-has-projects` while it has projects; it no longer revokes anything. Projects are removed first on their own pages (today "Revoke project"; ADR 0028's single "Remove project" is its own task). Deleting an empty team still needs a step-up.
- **Team usage**: the team's counts on ADR 0025's meters (projects, agents, people), per project, the organization's totals beside them so the share is visible, and the team's daily history. No limits, prices, invoices or payment state.
- **People picker**: a team admin sees the organization's people who are not yet in the team, as user ID and email only: no org roles, teams or invitations.
- **Invitations on the team page** are listed only to those who may read the organization's people (`org.members.read`); team admins and members no longer get them.

### Policy

`DASHBOARD_POLICY` gains a rule scope `team`: `{ scope: 'team', orgRoles: MANAGERS, teamRoles: ['admin'] }` allows org managers on any team of their organization and team admins on their own team. The route binder resolves the actor's team role from the route's `:teamId` (a route with a `team` permission and no `:teamId` refuses to mount) and passes it in the resource `{ kind: 'team', orgId, teamId, teamRole }`. Deny by default:

- not in the team, or a team of another organization: `not-member`, answered as 404, so another team reads as one that does not exist;
- in the team as `member`: `role`, 403 `forbidden`.

| Action                    | Rule                                        | Flags       |
| ------------------------- | ------------------------------------------- | ----------- |
| `team.members.manage`     | `team`, with team admins (was org MANAGERS) | `SENSITIVE` |
| `team.engine.link` (new)  | `team`, with team admins                    | `PLAIN`     |
| `team.usage.read` (new)   | `team`, with team admins                    | `PLAIN`     |
| `team.people.pick` (new)  | `team`, with team admins                    | `PLAIN`     |
| `team.roles.manage` (new) | org MANAGERS                                | `SENSITIVE` |
| all others                | unchanged                                   |             |

`orgPermissions` (the session's capability list) includes a `team` rule for the org roles it names, since org managers hold it on every team. A team view carries `permissions`: the `team` and team-related actions the actor holds on that team, so the SPA renders by permission and never by role name.

### Routes

All through the typed route helper, strict input, explicit permission.

| Route                                                         | Permission            | Change                                                                                                          |
| ------------------------------------------------------------- | --------------------- | --------------------------------------------------------------------------------------------------------------- |
| `GET /api/teams`, `GET /api/teams/:teamId`                    | `team.read`           | Team view: `engineIds` (oldest first) replaces `engineId`; adds `role` (the actor's, or null) and `permissions` |
| `GET /api/teams/:teamId`                                      | `team.read`           | Members carry `teamRole` and `access: [{ engineId, access }]`; `invites` only with `org.members.read`           |
| `POST /api/teams/:teamId/members`                             | `team.members.manage` | Team admins too; the person must be in the organization                                                         |
| `POST /api/teams/:teamId/members/:userId/remove`              | `team.members.manage` | Team admins: org members only                                                                                   |
| `POST /api/teams/:teamId/members/:userId/role` (new)          | `team.roles.manage`   | Body `{ role: 'admin' \| 'member' }`; only an owner acts on an owner; `not-found` for someone not in the team   |
| `GET /api/teams/:teamId/people` (new)                         | `team.people.pick`    | `{ people: [{ userId, email }] }`, org people not in the team                                                   |
| `GET /api/teams/:teamId/usage` (new)                          | `team.usage.read`     | The team's meters, projects, org totals and history                                                             |
| `POST /api/teams/:teamId/link-codes`                          | `team.engine.link`    | Was `engine.link`; no single-project refusal                                                                    |
| `GET /api/teams/:teamId/link-eligibility` (new)               | `team.engine.link`    | As `linkEligibility`, for the team admin's link flow                                                            |
| `GET /api/teams/:teamId/link-codes/:linkCodeId` (new)         | `team.engine.link`    | As `getLinkCode`, for codes of that team only                                                                   |
| `POST /api/teams/:teamId/link-codes/:linkCodeId/cancel` (new) | `team.engine.link`    | As `cancelLinkCode`, for codes of that team only                                                                |
| `POST /api/teams/:teamId/engines/:engineId/access-ticket`     | `team.read`           | Replaces `/api/teams/:teamId/access-ticket`; the project must be the team's                                     |
| `POST /api/teams/:teamId/delete`                              | `team.delete`         | `409 team-has-projects`; revokes nothing                                                                        |

### Data model

One expand migration from `drizzle-kit generate`, one data migration from `drizzle-kit generate --custom`, and a later contract migration, per the [migration rules](../../../apps/dashboard/README.md#migrations):

- **Expand:** drop the unique index `engines_team_id_unique` and add a plain index `engines_team_id_idx` (no table rebuild); add `team_members.role` (`text NOT NULL DEFAULT 'member'`, no CHECK, parsed by a closed zod enum like the org role); add `engine_access (engine_id, user_id, access, updated_at)` with primary key `(engine_id, user_id)`.
- **Backfill:** copy each `team_members.access` other than `none` into `engine_access` through the team's engine.
- **Contract** (after the expand has been deployed): copy again any row the old Worker wrote between migration and deploy (`ON CONFLICT DO NOTHING`), then drop `team_members.access`, with the `-- contract:` marker. Until then the new code neither reads nor writes the column.
- `schema-allowlist.test.ts` lists the new table and column.

### Notifications

`directoryPeople` in `recipient-rules.ts` gives a person who is an org member and a team admin of the project's team the role `team-admin`, and makes them a manager once their access to that project is `approved` (ADR 0027). For organization-level kinds, people keep their org role. The D1 and memory directories read team roles and `engine_access`. The `team-admin` note in `notification-kind.ts` goes.

## Out of scope

- Moving a project to another team (ADR 0026 point 7).
- ADR 0028's "Remove project" and engine-initiated unlink.
- Approvals across projects (ADR 0026 option B).
- Telling the team admin whose link a plan limit blocked: the `plan-limit` kind stays with the org managers.
- Any contract or engine change.

## Design notes

- Handlers never compare role names. The rule "a team admin removes org members only" and "only an owner acts on an owner" live in `domain/teams/teams.ts`, next to `mayActOn`.
- `TeamStore` keeps taking the `orgId` first. New or changed methods: projects per team on `TeamRecord`, `memberRole`, `setMemberRole`, per-project access in `listMembers`, `delete` answering `has-projects`. The memory store and the shared store contract change with it.
- Screens: the team page lists its projects (each with status and Open), marks team admins, offers appoint and demote to org managers and add and remove to team admins, "Link project" into the team, and a usage section. Calm and consistent with People and Projects (docs/design/ui.md); EN and CS; phone widths (U-28). Seb reviews screenshots (light and dark, desktop and phone) before the screens PR merges.

## Acceptance criteria

- [ ] Authorizer tests for the `team` scope: org owner and admin on any team of their organization; team admin on their own team; team admin on another team and anyone on another organization's team `not-member`; team member `role`; recovery cooldown denies `SENSITIVE` team actions to team admins too.
- [ ] A route-table test: a `team` permission without `:teamId` refuses to mount.
- [ ] Flow tests for every refusal in ADR 0026's table: a team admin cannot invite into the organization, change org roles, read billing or org usage, rename or revoke a project, create, rename or delete a team, appoint or demote a team admin, or remove an org owner or admin from their team; a member can do none of the team admin's actions; an org admin cannot appoint or demote an owner.
- [ ] Flow tests for what a team admin can do on their own team: add an org member, remove an org member (revocations queued on every project), link a project (and the plan limit refuses past the quota), see usage, pick people (no roles or invitations in the answer).
- [ ] A team links a second project; each project gets its own ticket and access; a team admin's ticket proposes `admin`.
- [ ] A `removed` ack resets access to that project only; the person stays in the team.
- [ ] Deleting a team with projects is `409 team-has-projects`; an empty team deletes.
- [ ] Store contract tests pass for the D1 and memory team stores; migration tests show the backfill copies access through the team's engine.
- [ ] Recipient directory tests: a team admin with approved access is a `team-admin` manager of the team's projects, and not of another team's.
- [ ] `db:check` passes: no drift, and the contract migration carries its marker.
- [ ] The teams spec, ADR 0026 links and the dashboard README describe the new behaviour.
- [ ] Screens PR: screenshots in light and dark, desktop and phone; EN and CS messages.
- [ ] **Status** line above set to `done (#<PR>)`.

## Risks and open points

- The contract step (drop `team_members.access`) waits until production runs #417; it is a follow-up PR under this task.

- The `removed` ack keeping the person in the team (above) departs from teams v1. It follows from access becoming per project; Seb confirms or overrules.
- The team view's `engineId` becomes `engineIds`. The SPA and the Worker ship together; a tab still open on the old SPA fails once on Open and reloads.
