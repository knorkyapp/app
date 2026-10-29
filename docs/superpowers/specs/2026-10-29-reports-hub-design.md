# Reports: one page for hours, months and the detailed report

## Why

The sidebar's "Dashboard" is where the owner looks first at how much they
worked, and where they find the month button that leads to an invoice.
Colleagues use its calendar and activity view. The name "Dashboard" says
none of that, and its icon does not either.

The same view exists twice: `/dashboard` adds up all clients, `/client`
shows the selected client (opened by the "Dashboard" button in a client's
task view). A project without a client has no such page. The detailed,
filterable report (`/report`) and the month report (`/report/YYYY-MM`)
exist too, but are hard to find.

Other time trackers (Toggl, Clockify, Harvest) call this area **Reports**.
The owner chose that name: from Reports you reach the month report and the
detailed report.

## Goals

1. **Name and icon.** The sidebar entry and the page are called
   **Reports** / **Berichte**, with a bar-chart icon (lucide `ChartColumn`
   or the closest). Every place that says "Dashboard" for this view says
   "Reports" / "Berichte": sidebar, client view button, breadcrumbs,
   keymap command label, page title.
2. **Addresses** (owner's decision; no redirects from the old ones):
   | Page                                                                  | Old                     | New                 |
   | --------------------------------------------------------------------- | ----------------------- | ------------------- |
   | Reports overview                                                      | `/dashboard`, `/client` | `/reports`          |
   | Month report                                                          | `/report/YYYY-MM`       | `/reports/YYYY-MM`  |
   | Detailed report                                                       | `/report`               | `/reports/detailed` |
   | Saved views (`SidebarSavedViews.vue`) build their address in code and |
   | follow the move.                                                      |
3. **Scope boxes.** The overview has three select boxes at the top, the
   same component and look as in the new-task dialog (`SelectPill`,
   `useTaskScopePicker`): **Workspace → Client → Project**. Each box
   offers only what fits the one before it. Each box has an "All" choice.
   A project without a client is offered in the project box when no
   client is chosen (it belongs to a workspace only).
4. **What the overview shows follows the boxes.** Stats, work goal,
   activity graph, calendar and activity breakdown are filtered to the
   chosen workspace, client and/or project. Today only a client filter
   exists (`useDashboardStats(clientId)`); workspace and project filters
   are new.
5. **Opening it:**
   - From the sidebar: everything, all three boxes on "All".
   - From a client's task view (the button that said "Dashboard"): that
     client chosen; if a project tab is open there, that project too.
   - From a project without a client: the same button, new, with that
     project chosen.
6. **The choice lives in the address**: `/reports?workspace=…&client=…&project=…`.
   Back, reload and bookmarks keep it. No parameter means "All". The
   address leads: the boxes write the address, and the page reads its
   filter from the address only.
7. **The report switches the app's current scope** (owner's decision).
   Whenever the address names a client or a project (a pick in a box,
   Back, reload, a bookmark), the app selects it too: sidebar and task
   list, through `useViewStore` (`selectClient` + `selectProject`, or
   `selectLooseProject`, plus `selectWorkspace` of its workspace). This
   must not navigate away: the sidebar's own pick functions jump to the
   task list and cannot be reused as they are.
   - A **workspace alone** (client "All") only filters the report; the
     app's scope stays. Otherwise the sidebar could show workspace B while
     the task list shows a client of workspace A.
   - **"All"** changes only the report: the app keeps its last client, so
     going back to the task list lands where the user was.
8. **The overview leads on to the other reports**: the month button to
   the month report (exists), and a new, visible way to the detailed
   report. Both carry the current choice along as far as the target can
   express it: the month report and the calendar take a client; the
   detailed report takes clients and projects (`clientIds`, `projectIds`).
   A workspace choice alone is not carried. _(My call.)_

9. **Money follows the detailed report's rules** (owner's decision). The
   overview's earnings use `effectiveRateCents` / `effectiveCurrency`
   (task → project → client → workspace), not today's task-or-client rate
   in `useDashboardStats`. A project without a client earns at its own or
   its workspace's rate instead of 0. This knowingly changes the numbers
   existing users see where project or workspace rates are set. Mixed
   currencies under "All" or a workspace are shown the way the detailed
   report's totals show them.
10. **The phone title bar's name** (`useContextSwitcher.openCurrent`) leads
    to Reports: a client to `/reports?client=…`, a project without a
    client to `/reports?project=…` (it now has a report).

## Non-goals

- No redirects from `/dashboard`, `/client`, `/report`, `/report/YYYY-MM`.
- No new report types. "Free reports" = the existing detailed report.
- No change to what the month report or detailed report compute.
- The work goal card stays per client: shown only when exactly one client
  is chosen **and** the project box is on "All" (owner's decision): goals
  belong to the whole client, and next to project-only numbers they would
  disagree.

## Anti-goals

- Two pages for the same view again. `/client` goes away.
- Choosing "All" in the boxes leaving the task list empty or on a random
  client.
- The boxes disagreeing with the numbers below them (e.g. stats still for
  the old client after a switch).

## Constraints (from the repo)

- Every word through i18n, English and German (`AGENTS.md`).
- Component blocks capped (template 150, script 200, style 150 lines).
  `DashboardView.vue` will grow; split it, and consider renaming it
  (`ReportsOverview.vue`).
- Phone layout: the three boxes must fit at 320 px; run
  `pnpm audit:phone --states`.
- Changelog line under "## Unreleased".
- Keymap: users may have rebound the `nav.dashboard` command, stored under
  its id. Keep the id or migrate stored bindings; the visible label says
  Reports.
- Tests for each behaviour; `pnpm test`, `pnpm lint`, `pnpm build` clean.

## Left to the builder

- How the three boxes are laid out on a phone (wrap, stack, or a single
  row that scrolls), as long as the audit passes and nothing is cut to
  uselessness.
- Whether the workspace box is hidden when there is only one workspace.
- File and component names, and how the filters are threaded through
  `useDashboardStats`.
- Order of the work, split into tasks that each ship on their own.
