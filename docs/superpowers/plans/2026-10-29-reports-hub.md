# Reports Hub Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn "Dashboard" into "Reports": one page at `/reports` with Workspace → Client → Project boxes that live in the address and switch the app's scope, the month and detailed reports moved under `/reports/…`.

**Architecture:** A small pure module (`src/utils/reportScope.ts`) defines the scope and how it maps to the address and to tasks. `useDashboardStats` filters by that scope instead of a client id, and prices time with the report engine's rate rules. The pages move to `src/pages/reports/`; the overview reads its scope from the address, shows the boxes, and a composable mirrors a named client or project into `useViewStore`.

**Tech Stack:** Vue 3 `<script setup>`, Pinia, vue-router (file routes, typed), vue-i18n, Vitest + @vue/test-utils, lucide icons.

**Spec:** `docs/superpowers/specs/2026-10-29-reports-hub-design.md`

## Global Constraints

- Names: **Reports** / **Berichte** (overview), **Detailed report** / **Detailbericht** (the filterable report). Icon: lucide `ChartColumn`.
- Addresses: `/reports`, `/reports/YYYY-MM`, `/reports/detailed`. No redirects from `/dashboard`, `/client`, `/report`, `/report/YYYY-MM`.
- Address query keys: `workspace`, `client`, `project`; absent = "All".
- Every user-facing word through `src/i18n/index.ts`, EN and DE.
- `.vue` blocks: template ≤150, script ≤200, style ≤150 lines.
- Keymap command id `nav.dashboard` stays (users' stored bindings use it); only its target and label change.
- `pnpm test`, `pnpm lint`, `pnpm build`, `pnpm format:check` clean after every task; `pnpm audit:phone --states` after Task 4.
- Commit trailer: `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>` only, no session link.

## Review Focus

1. Cold load of `/reports?client=X` before the stores have loaded: the scope must stay X (not fall back to "All"), and the app's scope must switch once X is known. → Task 4, test "keeps an address client while clients are still loading".
2. An address naming a deleted or unknown id: the page shows "All" for that box, does not throw, and does not touch the app's scope. → Task 4, test "ignores an unknown client in the address".
3. An address where `client` and `project` disagree (project of another client): the project's own client wins in the boxes and in the app. → Task 1, test `normalizeScope` "project's client wins".
4. A running timer on a task outside the chosen project must not count in the week/month totals or the daily heat map. → Task 1, test "running entry outside the project is not counted".
5. Back after two box picks returns to the first pick, boxes and app scope included. → Task 4, test "Back restores the previous choice".

---

### Task 1: Report scope and scope-filtered stats

**Files:**

- Create: `src/utils/reportScope.ts`, `src/utils/reportScope.test.ts`
- Modify: `src/composables/useDashboardStats.ts` (param + every `keep`), `src/utils/clientStats.ts` (`computeDashboardTotals` takes a `keep` predicate instead of `filterClientId`)
- Modify callers: `src/components/DashboardView.vue`, `src/pages/calendar/index.vue`, `src/pages/index.vue`, `src/pages/invoice/[client]/[month].vue`, `src/pages/report/[month].vue`
- Test: `src/composables/useDashboardStats.test.ts` (exists? else create), `src/utils/clientStats.test.ts`

**Interfaces:**

- Produces:

  ```ts
  export interface ReportScope {
    workspaceId: string | null
    clientId: string | null
    projectId: string | null
  }
  export const ALL_SCOPE: ReportScope // all three null
  export function clientScope(clientId: string | null): ReportScope
  export function scopeFromQuery(query: LocationQuery): ReportScope // first string value of workspace/client/project, else null
  export function scopeToQuery(scope: ReportScope): Record<string, string> // only non-null keys
  /** Corrects a scope against what exists: a project's own client and workspace win; ids not (yet) found are kept as they are. */
  export function normalizeScope(
    scope: ReportScope,
    projects: ReadonlyMap<string, Project>,
    clients: ReadonlyMap<string, Client>,
  ): ReportScope
  /** Does time on this project count in the scope? `project` undefined = unknown → only under ALL_SCOPE. */
  export function projectInScope(scope: ReportScope, project: Project | undefined): boolean
  export function useDashboardStats(scope: () => ReportScope) // was (clientId: () => string | null)
  ```

  `monthReport` keeps grouping by client and passes `scope().clientId` to `buildMonthReport` as today.

- [ ] **Step 1: Write failing tests** in `src/utils/reportScope.test.ts`:
  - `scopeFromQuery({ client: 'c1', project: ['p1','p2'], x: 'y' })` → `{ workspaceId: null, clientId: 'c1', projectId: 'p1' }`; `scopeToQuery` of that → `{ client: 'c1', project: 'p1' }`; round trip of `ALL_SCOPE` → `{}`.
  - `projectInScope`: workspace filter matches `project.workspaceId`; client filter matches `project.clientId`; project filter matches `project.id`; a loose project (`clientId: null`) is out of any client filter; `undefined` project counts only for `ALL_SCOPE`.
  - `normalizeScope` "project's client wins": scope `{ws:'w1', client:'c1', project:'p2'}` where p2 belongs to c2 in w2 → `{ws:'w2', client:'c2', project:'p2'}`; loose project p3 in w1 → `{ws:'w1', client:null, project:'p3'}`; client c2 in w2 with ws w1 → ws becomes w2; unknown ids pass through unchanged.
- [ ] **Step 2: Run** `node node_modules/vitest/vitest.mjs run src/utils/reportScope.test.ts` → FAIL (module missing).
- [ ] **Step 3: Implement** `src/utils/reportScope.ts`.
- [ ] **Step 4: Failing stats tests** (useDashboardStats test, mount in a host component as the existing tests do): with entries on project A (client c1) and project B (client c1) and a running entry on B, scope `{project:'A'}` → `daily`, `weekMs`, `calendarEvents`, `tasksForDay` include only A's time ("running entry outside the project is not counted"); scope `{workspaceId:'w2'}` counts only w2's projects; `clientScope('c1')` behaves as before (existing tests keep passing after their call sites switch to `clientScope`).
- [ ] **Step 5: Run** → FAIL.
- [ ] **Step 6: Implement**: one `keep(taskId)` = `projectInScope(scope(), projects.lookup.get(task.projectId))` used by `trackedInRange`, `stats`, `daily`, `tasksForDay`, `calendarEvents`, `rangeSummary`. `computeDashboardTotals(entries, ownerOf, keep, now)`. Callers pass `() => clientScope(id)`.
- [ ] **Step 7: Run** the two test files, then `pnpm test`, `pnpm lint`, `pnpm build` → all green.
- [ ] **Step 8: Commit** `refactor(reports): filter the overview's numbers by workspace, client or project`.

### Task 2: Money by the report engine's rules

**Files:**

- Modify: `src/composables/useDashboardStats.ts` (`ownerOf`, `spanOwnerOf`, `stats.currency`), `src/utils/clientStats.ts` (`EntryOwner.clientId: string | null`)
- Test: `src/composables/useDashboardStats.test.ts`

**Interfaces:**

- Consumes: Task 1's `keep`.
- Produces: `ownerOf(taskId)` returns an owner for every task whose ancestry resolves (`ancestryResolves`), with `rateCents = effectiveRateCents(meta)` and `currency = effectiveCurrency(meta)`; `EntryOwner` gains `currency: string`. A private `metaOf(taskId): EntryMeta | undefined` is shared by `ownerOf` and `monthReport` (no second copy of the meta building).

- [ ] **Step 1: Failing tests** via `rangeSummary(range).earned`: a task with no rate in a project with rate 9000 under a client with rate 5000 → priced at 9000; a loose project (no client) with workspace rate 4000 and workspace currency `CHF` → one amount in CHF at 4000 (today: none); a task rate of 0 beats inherited rates (no amount).
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement** with `effectiveRateCents` / `effectiveCurrency` from `src/utils/report/rate.ts`. `stats.currency`: the chosen client's, else the chosen workspace's, else the first client's, else `EUR` (unchanged otherwise).
- [ ] **Step 4: Run** → PASS; full `pnpm test`, `pnpm lint`, `pnpm build`.
- [ ] **Step 5: Commit** `fix(reports): price the overview's time like the reports do`.

### Task 3: Move the pages to /reports and rename to Reports

**Files:**

- Move: `src/pages/dashboard.vue` → `src/pages/reports/index.vue`; `src/pages/report/index.vue` → `src/pages/reports/detailed.vue`; `src/pages/report/[month].vue` → `src/pages/reports/[month].vue` (and their tests alongside). Delete `src/pages/client/index.vue` (keep `src/pages/client/[id]/edit.vue`).
- Modify: every link listed by `grep -rnE "'/report|'/dashboard|'/client'|\`/report" src scripts`(sidebar, TasksScopeBar, useContextSwitcher, keymap`NAV_ROUTES`, calendar and month crumbs, invoice page back link, SidebarSavedViews, panel registry `fullRoute`, `scripts/responsive-audit.mjs`, `scripts/responsive/states.mjs`), their tests, `typed-router.d.ts`(regenerated by the build),`src/i18n/index.ts`.
- Test: `src/components/sidebar/AppSidebar.test.ts`, `src/components/ContextSwitcher.test.ts`, `src/components/tasks/TasksScopeBar` test, `src/keymap` test, `src/pages/reports/*.test.ts`.

**Interfaces:**

- Consumes: `scopeFromQuery`, `scopeToQuery`, `useDashboardStats(scope)`.
- Produces: `DashboardView` takes `scope: ReportScope` (was `clientId`). `/reports/index.vue` passes `scopeFromQuery(route.query)`. i18n: `nav.reports` ('Reports' / 'Berichte') replaces `nav.dashboard`; `cmd.nav.dashboard` label 'Go to Reports' / 'Zu den Berichten'; `report.title` 'Detailed report' / 'Detailbericht'; `nav.openClient` → 'Open the client\'s reports' / DE equivalent; `dashboard.noClient` removed if unused.

- [ ] **Step 1: Failing tests:** sidebar link `href` is `/reports` with label "Reports" and a `ChartColumn` icon (assert the `lucide-chart-column` class); TasksScopeBar button pushes `{ path: '/reports', query: { client: 'c1' } }` and with project tab p1 open `{ client: 'c1', project: 'p1' }`; ContextSwitcher name → `/reports?client=c1`, and for a loose project → `/reports?project=p9`; keymap `nav.dashboard` runs `router.push('/reports')`; `/reports?client=c1` renders the client's numbers (port the old `/client` page test); month report's "detailed" link goes to `/reports/detailed?…`; saved view link path `/reports/detailed`.
- [ ] **Step 2: Run** those files → FAIL.
- [ ] **Step 3: Implement** the moves and link changes (use `git mv`). Breadcrumbs: overview `[Reports]`; month report `[Reports(to /reports with client)] › month`; calendar `[Reports(to /reports with client)] › Calendar`; detailed `[Reports(to /reports)] › Detailed report`.
- [ ] **Step 4: Run** `pnpm test`, `pnpm lint`, `pnpm build`, then `grep -rnE "'/report[/'?]|'/dashboard'|'/client'" src scripts` → no hits outside `client/[id]/edit` paths.
- [ ] **Step 5: Commit** `feat(reports): Dashboard becomes Reports, under one address`.

### Task 4: The scope boxes, and the report switching the app

**Files:**

- Create: `src/components/reports/ReportScopeBoxes.vue` (+ test), `src/composables/useReportScopeOptions.ts` (+ test), `src/composables/useReportScopeSync.ts` (+ test)
- Modify: `src/components/DashboardView.vue` (rename to `src/components/reports/ReportsOverview.vue` and split the activity card into `ReportsActivity.vue` so each block stays under its cap), `src/pages/reports/index.vue`, `src/i18n/index.ts`, `scripts/responsive/states.mjs` if a new state is needed.

**Interfaces:**

- Consumes: Task 1, Task 3's `scope` prop.
- Produces:

  ```ts
  export const ALL_ID = '__all__'
  export function useReportScopeOptions(scope: () => ReportScope): {
    workspaceOptions: ComputedRef<PillOption[]> // ALL_ID first, then active workspaces
    clientOptions: ComputedRef<PillOption[]> // ALL_ID first, then active clients of the chosen workspace (or all)
    projectOptions: ComputedRef<PillOption[]> // ALL_ID first; client chosen → its active projects; else loose projects of the chosen workspace (or all)
    showWorkspace: ComputedRef<boolean> // false with one workspace
  }
  /** Picking writes the address with router.push; a change in an upper box drops lower picks that no longer fit. */
  export function pickScope(
    current: ReportScope,
    box: 'workspace' | 'client' | 'project',
    id: string,
  ): ReportScope
  /** Mirrors a client or project named by the (normalized) scope into useViewStore, without navigating. */
  export function useReportScopeSync(scope: () => ReportScope): void
  ```

  i18n: `reports.allWorkspaces`, `reports.allClients`, `reports.allProjects` ('All workspaces' / 'Alle Arbeitsbereiche', 'All clients' / 'Alle Kunden', 'All projects' / 'Alle Projekte'), `reports.detailed` ('Detailed report' / 'Detailbericht'), `reports.scope` (aria-label of the box group: 'Report scope' / 'Berichtsumfang').

- [ ] **Step 1: Failing tests:**
  - `pickScope`: client c2 (in w2) while workspace w1 → `{w2, c2, null}`; workspace change to w3 drops client and project not in w3; project pick of a loose project clears the client; `ALL_ID` sets that box (and the ones below it) to null.
  - `useReportScopeOptions`: options per the Produces block; archived clients and projects not offered.
  - `useReportScopeSync`: scope `{client:'c1', project:'p1'}` → `view.selectedClientId === 'c1'`, `selectedProjectId === 'p1'`, `selectedWorkspaceId === c1's workspace`, route unchanged; loose project → `selectedLooseProjectId`; workspace only → view store untouched; `ALL_SCOPE` → view store untouched; "ignores an unknown client in the address" (no throw, store untouched); "keeps an address client while clients are still loading" (store switches once the client appears in `clients.lookup`).
  - Overview: boxes reflect `?client=c1&project=p1`; picking a client pushes `?client=…`; "Back restores the previous choice" (push two picks, `router.back()`, boxes and `view.selectedClientId` show the first); work goal card shown for `?client=c1` (with goals), hidden for `?client=c1&project=p1`; month button pushes `/reports/YYYY-MM?client=c1`; full calendar pushes `/calendar?client=c1`; the new "Detailed report" link pushes `/reports/detailed` with `routeQueryFrom({ clientIds:['c1'], projectIds:['p1'] }, …)`; with only a workspace chosen these links carry no client.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement.** The overview normalizes the address scope (`normalizeScope`) before using it. Boxes use `SelectPill`, in a wrapping flex row under the `h1` ("Reports"). `AddDayTimeModal`'s `preset-client-id` gets the scope's client.
- [ ] **Step 4: Run** tests → PASS; `pnpm test`, `pnpm lint` (no new block-size warnings), `pnpm build`.
- [ ] **Step 5: Phone check:** `pnpm exec vite` + `pnpm audit:phone --states --width 390 --width 360 --width 320`; look at `320-reports.png`. Fix until "Everything fits".
- [ ] **Step 6: Commit** `feat(reports): choose workspace, client and project; the app follows`.

### Task 5: Reports for a project without a client, changelog, feature list

**Files:**

- Modify: `src/components/tasks/TasksScopeBar.vue` (+ test), `CHANGELOG.md`, `private/funkotron/docs/app-features.md` (separate repo; follow the `app-feature-list` skill; never mention it in this repo).

- [ ] **Step 1: Failing test:** with a loose project selected, the scope bar shows the Reports button and it pushes `{ path: '/reports', query: { project: 'p9' } }`.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS.
- [ ] **Step 5: Changelog** under "## Unreleased" (one entry): Dashboard is now called Reports, with a new icon; choose workspace, client and project at the top, and the app switches with you; a client's or project's Reports button opens it already chosen; projects without a client have reports too; earnings there now use project and workspace rates, as the reports do; the detailed report is reached from Reports.
- [ ] **Step 6:** full `pnpm test`, `pnpm lint`, `pnpm build`, `pnpm format:check`.
- [ ] **Step 7: Commit** `feat(reports): reports for a project without a client`. Feature list committed in its own repo on a branch.
