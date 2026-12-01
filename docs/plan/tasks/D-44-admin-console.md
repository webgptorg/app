# D-44. Platform admin console: organizations and who is over a limit

- **Lane:** D · **Module:** `apps/dashboard` · **Milestone:** M5
- **Depends on:** D-40, I-05
- **Status:** in progress (feat/d-44-admin-console)
- **Spec:** ADR [0025](../../adr/0025-metering-and-subscriptions.md) ("A future admin console lists organizations over a limit, for sales"; sudden drops flagged), ADR [0021](../../adr/0021-website-license-authority.md) (licences are advisory, read server side and cached), ADR [0017](../../adr/0017-billing-entitlements.md); [engineering.md](../../engineering.md#request-handling-every-http-endpoint); [docs/design/ui.md](../../design/ui.md)

## Goal

Sales sees who is over their limit (Seb, v1 roadmap). Platform admins get a list of every organization with its owners, its plan or licence, its counts against its limits and when it was last active, and can narrow it to those over a limit.

## Scope

Delivered as two PRs: this brief with the server, then the screens.

### Behaviour

- **Who.** Platform admins only (`users.platform_role = 'admin'`). Everyone else, an organization's owner included, gets the same 403 `forbidden` as on the other `/api/admin/*` routes, and the `/admin` pages stay hidden as today.
- **Read-only.** Nothing here changes an organization. Manual grants (ADR 0025's `manual` connector) are a later task.
- **Counts from the history, limits from today's plan.** Each organization's readings are its latest `usage_daily_meters` rows (today's, or yesterday's before the first run of the day), compared with what its plan grants when the page is read, because plans change (ADR 0025). An organization the history job does not write (no project and no team) reads zero, apart from `people`, which comes from its memberships.
- **Plan and licence.** What the dashboard already holds, never a fresh lookup:
  - the plan each organization holds under the deployment's billing adapter: its subscribed plan with Stripe, the fixed grant with billing `off`, unlimited and advisory with `website`, read for all organizations in one go;
  - with licences configured, the last cached website licence snapshot (`website_license_snapshots`), summarized as the licence page does (status, when it was checked, coverage). The console never calls the website, so a page load costs no website request per organization.
- **Over limit.** An organization is over a limit when a meter's organization-wide value exceeds its plan's `<meter>.max` (or `engines.max` for projects), when one of its projects exceeds a `<meter>.per-project.max`, or when its cached licence says `exceeded` (more projects than the licence covers). At the limit is not over. Unreported counts are lower bounds, so they never make an organization over a limit on their own.
- **Sudden drop.** For the meters engines report (`agents`, `members`), a quiet flag when the latest reading fell sharply: the highest value of the latest day and the day before (`peak`) minus the latest value is at least 5 **and** more than half of that peak. A tampered engine can under-report (ADR 0025); this shows it without accusing anyone. It covers a drop of the last day or two; the detail's 31 days show older ones.
- **Last activity.** The last UTC day a project of the organization sent a heartbeat or one of its people used a dashboard session (`usage_daily_engines`, `usage_daily_people`). Metadata only.
- **Owners.** Owners' email addresses, so sales can contact them. Other members' addresses are not shown; the people count is.

### API

- `GET /api/admin/organizations`: query `search` (name or owner email, case-insensitive, ≤ 100 characters), `filter=over-limit`, `sort` (`attention`, the default: over limit first, then a sudden drop, then most recent activity; `name`; `activity`; `created`), `cursor` (opaque). Pages of 50 with previous and next cursors and the total.
- `GET /api/admin/organizations/:orgId`: the same row, each meter's organization and per-project readings with their limits, the plan's `overLimit` (`block` or `warn`), the licence coverage, and the organization's totals for the last 31 days. 404 `not-found` for an unknown organization.
- Both declared through the route helper: `auth: 'session'`, a new `admin.organizations.read` (`scope: 'platform'`), strict query and params. Counts, limits, names, owner emails and dates only; never engine content (AGENTS.md rule 2). Staff reads are not audited, as with `admin.billing.read` and `admin.engine.read`; only staff actions are.

### Screens (second PR)

- `/admin/organizations`, linked from `/admin`: a table with name, owners, plan or licence, projects, people, agents (value against limit), last activity and an "Over limit" badge; a filter "Over limit only", search and sort bound to the URL; a quiet badge for a sudden drop.
- An organization's detail (drawer or page): each meter's readings against its limits, per project, and the last 31 days.
- Calm and consistent with the existing admin screens; desktop light and dark, phone light. Seb approves the visuals before the screens merge.

Out of scope: manual grants, contacting an organization from the console, CSV export, and member emails beyond owners.

## Acceptance criteria

- [ ] Non-admins, including organization owners, get 403 on both routes; signed-out callers 401.
- [ ] Over-limit computation: under, at and over an org quota, a per-project quota, unlimited, unreported counts, the licence's `exceeded`, and an organization without history rows.
- [ ] The drop rule: below 5, at half, more than half, a drop within the latest day, a rise.
- [ ] Search, the over-limit filter, every sort and pagination (first, middle, last page, a stale cursor) are tested.
- [ ] No website request on either route; no engine content in either response (strict output schemas).
- [ ] The screens, with screenshots, approved by Seb.
