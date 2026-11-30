# U-30. Dashboard: a notifications page and a settings panel

- **Lane:** U · **Module:** `apps/dashboard` (and `packages/ui` for a shared control) · **Milestone:** M5
- **Depends on:** D-41
- **Status:** done (#404)
- **Spec:** ADRs [0027](../../adr/0027-notifications.md), [0015](../../adr/0015-ui-architecture-and-design-system.md); [docs/design/ui.md](../../design/ui.md)

## Goal

Notifications on app.ptbk.io get their own page, readable at a glance, and their settings get their own panel, out of Account settings.

## Context

D-41 shipped a bell dropdown and per-kind preferences inside Account settings, as decided then. Seb, 2026-11-30: "we should have dedicated page for them, showing the timestamps showing it nicely, probably even with colors and have some dedicated modal or page or sidepanel or something for the settings, don't put it all into the account and visually it must make sense and look good, be convenient". This reverses D-41's "bell dropdown only, no full page, preferences in Account settings".

## Scope

- **`/notifications`** in the dashboard shell, for the active organization (as the bell):
  - Grouped by day: "Today", "Yesterday", then dates.
  - Each row: an icon coloured by tone, the project as its identity (fingerprint mark and name), the kind's own line, and the time, relative in a `<time dateTime>` with the exact local date and time as its title. An outage shows how long it lasted, or that it is ongoing.
  - Tones: danger for offline and a plan limit reached; warning for things waiting (join request, engine counts, update waiting); success for back online and first online; neutral for people and role changes. Defined once per kind and variant, beside the kind registry, so a new kind cannot miss one.
  - Unread rows have a dot and stronger weight. Clicking a row follows its link and marks it seen.
  - "Mark all as read" in the header; an All / Unread filter; a calm empty state.
  - The existing list and seen endpoints; no API change.
- **The bell** stays a quick peek, with "See all notifications" and a settings link in its footer.
- **"Notification settings"**, a side panel opened from a gear on the page header and from the bell:
  - Deep-linkable as `/notifications?settings=1`; emails link there, and `/account#notifications` (older emails) redirects there.
  - Grouped by topic (Project status, People and access, Billing, Inside projects), one row per kind with a short description and an Off / In app / Email control, the role's default marked. Saving as before.
  - Account settings keeps one row that opens it.
- English and Czech copy through Paraglide.

## Out of scope

- History of closed notifications, paging past the 50 open rows the API returns, and browser push.

## Design notes

- Tone, icon, topic and description per kind live in one client module typed as a `Record` over `NotificationKind`, so adding a kind without them fails to compile.
- The segmented control is a radio group (arrow keys move and choose), shared through `packages/ui`.
- The panel is the `Drawer` (native modal `<dialog>`: focus trap, Esc, focus return). Its open state is the `settings` search param, so Back closes it.
- Strict production CSP: no inline styles or scripts. Works from 360 px.

## Acceptance criteria

- [x] Client tests: day grouping, tones per kind and variant, relative time and outage duration, the Unread filter, mark all as read, the panel's deep link and the `/account#notifications` redirect; axe passes.
- [x] The dashboard CSP browser test visits `/notifications` and opens the panel under the production CSP, at desktop and 360 px, without violations or horizontal overflow.
- [x] Emails link to `/notifications?settings=1`, with its test updated.
- [x] The bundle budget holds, or is raised with the measured numbers and why (entry 168000, hostnames route 58000; see `bundle-budgets.json`).
- [x] **Status** line above set to `done (#404)`.

## Risks and open points

- The page lists open notifications only (the API's 50 newest); seen informational rows close a day after they were seen, so the page is "what is open", not a full history.
