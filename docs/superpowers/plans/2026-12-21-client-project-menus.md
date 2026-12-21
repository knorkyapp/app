# Client and project "⋯" menus Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the tasks page's pencils with a client "⋯" menu beside the client's name and a project "⋯" menu beside every project heading, and always show a real project's heading.

**Architecture:** Two self-contained menu components (`ClientMenu`, `ProjectMenu`) built on Reka's DropdownMenu through `AppDropdownContent`. Each one does its own navigation, archive (behind `ConfirmDialog`) and, for the project, its own new-note dialog. It emits only what the page already handles (edit project, new task, new project). `TasksScopeBar` and `ProjectTaskGroup` host them; `pages/index.vue` only wires the emits and the heading rule.

**Tech Stack:** Vue 3 `<script setup>`, Pinia, reka-ui DropdownMenu, `@lucide/vue` (`Ellipsis`), vue-i18n, Vitest + @vue/test-utils.

**Spec:** `docs/superpowers/specs/2026-12-21-client-project-menus-design.md`

## Global Constraints

- A pencil only renames text in place; no pencil opens a page or dialog on the tasks page. The gear is never used here.
- Every button is a `BaseButton`, or Reka's `DropdownMenuTrigger` / `DropdownMenuItem` (as in `TaskSortMenu.vue`). Never a bare `<button>`.
- Items use class `app-menu-item` (`danger` added for Archive), separators `DropdownMenuSeparator` with class `app-menu-sep`.
- Every word goes through `src/i18n/index.ts`, in English and German.
- The trigger's accessible name says what it acts on: "Actions for {name}" / "Aktionen für {name}".
- `vue/max-lines-per-block`: template 150, script 200, style 150. `pages/index.vue`'s script is near 200 lines: add at most a few lines there.
- Create invoice is desktop only (`isTauri()`), the same as on the reports page.
- Client menu, in order: Edit client · New project · Create invoice (desktop) · Timesheet · ── · Archive client.
- Project menu, in order: Edit project · New task · New note · Reports · ── · Archive project.
- Invoice and timesheet open the current month: `/invoice/<clientId>/<YYYY-MM>`, `/timesheet/<clientId>/<YYYY-MM>`, month from `monthKeyOf(new Date())` (`src/utils/workGoal.ts`).

## Review Focus

1. Archiving the project a pill has picked: the page must fall back to "all", not show an empty list for a project that is gone (test in Task 2).
2. Archiving the selected client: the page selects the first remaining client, or none (test in Task 1).
3. Cancelling the archive confirmation changes nothing (tests in Tasks 1 and 2).
4. A client with only tasks without a project ("No project" alone): no heading, no menu; a real single project gets both (test in Task 4).
5. Web build: Create invoice is absent; Timesheet is present (test in Task 1).

---

### Task 1: ClientMenu

**Files:**

- Create: `src/components/tasks/ClientMenu.vue`
- Create: `src/components/tasks/more-menu.css` (the "⋯" trigger's quiet look, shared with Task 2)
- Modify: `src/i18n/index.ts` (en + de)
- Test: `src/components/tasks/ClientMenu.test.ts`

**Interfaces:**

- Produces: `ClientMenu` with props `{ client: Client }` and emits `{ 'new-project': [] }`. Trigger `data-test="client-menu"`; items `data-test` `client-menu-edit`, `client-menu-new-project`, `client-menu-invoice`, `client-menu-timesheet`, `client-menu-archive`.
- Produces i18n keys: `client.actionsFor` ("Actions for {name}" / "Aktionen für {name}"), `client.createInvoice` ("Create invoice" / "Rechnung erstellen"), `client.timesheet` ("Timesheet" / "Stundenzettel"), `client.archiveConfirmTitle` ("Archive {name}?" / "{name} archivieren?"). The confirmation's text reuses `client.archiveHint` (it says what archiving does). Reuse `client.edit`, `tasks.newProject`, `common.archive`, `common.cancel`.

- [ ] **Step 1: Write the failing tests** (use `mountAttached`, `settle`, `page` from `components/ui/dialogTesting` and `menuTesting`, as in `AppMenu.test.ts`; a memory router with `/`, `/client/:id/edit`, `/invoice/:c/:m`, `/timesheet/:c/:m`; a Pinia with the clients store seeded with two clients)
  - `opens the client's settings page from Edit` → route is `/client/c1/edit`.
  - `asks the page for a new project` → `emitted('new-project')` has length 1.
  - `opens this month's timesheet` → route is `/timesheet/c1/${monthKeyOf(new Date())}`.
  - `has no Create invoice on the web` → `client-menu-invoice` absent (no Tauri mock).
  - `archives after confirming and selects the next client` → `clients.archive` called with `'c1'`; `view.selectedClientId === 'c2'`.
  - `cancelling the confirmation archives nothing` → `clients.archive` not called.
  - `names the client in the trigger's label` → `aria-label` is `Actions for Bäckerei Hansen`.

- [ ] **Step 2: Run them and see them fail**

Run: `pnpm vitest run src/components/tasks/ClientMenu.test.ts`
Expected: FAIL, "Failed to resolve import ./ClientMenu.vue".

- [ ] **Step 3: Implement `ClientMenu.vue`**

`DropdownMenuRoot` › `DropdownMenuTrigger` (class `more-btn`, `<Ellipsis :size="16" />`) › `AppDropdownContent align="start"` with the five items. Archive opens a `ConfirmDialog` (`danger`); on confirm `await clients.archive(id)`, then `view.selectClient(clients.items[0]?.id ?? null)`. That is the same order as `client/[id]/edit.vue`'s `archive()`. Create invoice is `v-if="isTauri()"`. The trigger style lives in `more-menu.css`: `.more-btn` is a 28 px square, the same quiet grey as the old `.scope-edit`, with a visible focus ring.

- [ ] **Step 4: Run the tests and see them pass**

Run: `pnpm vitest run src/components/tasks/ClientMenu.test.ts`
Expected: 7 passed.

- [ ] **Step 5: Commit**: `feat(tasks): a client "⋯" menu`

### Task 2: ProjectMenu

**Files:**

- Create: `src/components/tasks/ProjectMenu.vue`
- Modify: `src/i18n/index.ts` (en + de)
- Test: `src/components/tasks/ProjectMenu.test.ts`

**Interfaces:**

- Consumes: `more-menu.css` from Task 1.
- Produces: `ProjectMenu` with props `{ project: Project }` and emits `{ edit: [project: Project]; 'add-task': [projectId: string] }`. Trigger `data-test="project-menu-<id>"`; items `project-menu-edit`, `project-menu-new-task`, `project-menu-new-note`, `project-menu-reports`, `project-menu-archive`.
- Produces i18n keys: `project.actionsFor` ("Actions for {name}" / "Aktionen für {name}"), `project.newNote` ("New note" / "Neue Notiz"), `project.archiveConfirmTitle` ("Archive {name}?" / "{name} archivieren?"). The confirmation's text reuses `project.archiveHint`. Reuse `project.edit`, `task.new`, `nav.reports`, `common.archive`.

- [ ] **Step 1: Write the failing tests** (the same helpers as in Task 1; a project `p1` of client `c1`)
  - `asks the page to edit the project` → `emitted('edit')[0]` is `[project]`.
  - `asks the page for a new task in it` → `emitted('add-task')[0]` is `['p1']`.
  - `opens the new-note dialog for this project` → `NewNoteModal` mounted with `presetProjectId: 'p1'`, `presetClientId: 'c1'`; its `created` event with `'n1'` routes to `/notes/n1`.
  - `opens the project's reports` → route path `/reports`, query `{ client: 'c1', project: 'p1' }` (from `scopeToQuery`; the reports page normalizes the client anyway).
  - `archiving the picked project falls back to all` → with `view.selectedProjectId === 'p1'`: `projects.archive('p1')` is called and `view.selectedProjectId === 'all'`.
  - `archiving the open project without a client leaves it` → with `view.selectedLooseProjectId === 'p1'`: that becomes `null`.
  - `cancelling the confirmation archives nothing`.

- [ ] **Step 2: Run them and see them fail**

Run: `pnpm vitest run src/components/tasks/ProjectMenu.test.ts`
Expected: FAIL, the import cannot be resolved.

- [ ] **Step 3: Implement `ProjectMenu.vue`**

Same build as `ClientMenu`. `NewNoteModal` is mounted only while open, fed from the clients, projects and workspaces stores, the same way as in `NotesSection.vue`. The reports route is `{ path: '/reports', query: scopeToQuery({ ...ALL_SCOPE, clientId: project.clientId ?? null, projectId: project.id }) }`. After `projects.archive`, apply the same two `view` resets as `project/[id]/edit.vue`'s `archive()`.

- [ ] **Step 4: Run the tests and see them pass**: 7 passed.

- [ ] **Step 5: Commit**: `feat(tasks): a project "⋯" menu`

### Task 3: Header uses the menus

**Files:**

- Modify: `src/components/tasks/TasksScopeBar.vue`
- Test: `src/components/tasks/TasksScopeBar.test.ts` (new on this branch)

**Interfaces:**

- Consumes: `ClientMenu`, `ProjectMenu`.
- Produces: `TasksScopeBar` emits `{ 'edit-project': [Project]; 'new-project': []; 'add-task': [projectId: string] }`. `pickedProject`, the crumb and the `project-edit` styles are removed, along with the `Pencil` import and `openClientSettings`.

- [ ] **Step 1: Write the failing tests**
  - `shows the client menu, not a pencil` → `[data-test="client-menu"]` exists; `[data-test="client-settings"]` and any `.lucide-pencil` do not.
  - `names no project beside the client` → with a pill picking `p1`, no `[data-test^="edit-project-"]` and no `.crumb`.
  - `a project without a client gets the project menu` → with `view.selectedLooseProjectId` set, `[data-test="project-menu-<id>"]` exists; its `edit` re-emits as `edit-project`.
  - `passes the client menu's new project on` → `emitted('new-project')`.

- [ ] **Step 2: Run them and see them fail**: `pnpm vitest run src/components/tasks/TasksScopeBar.test.ts`

- [ ] **Step 3: Replace the client pencil with `<ClientMenu :client="selectedClient" @new-project="emit('new-project')" />`. Replace the loose-project pencil with `<ProjectMenu :project="looseProject" @edit="emit('edit-project', $event)" @add-task="emit('add-task', $event)" />`. Delete the crumb block.** Use `selectedClient` from `useTaskScope()`.

- [ ] **Step 4: Run them and see them pass**

- [ ] **Step 5: Commit**: `feat(tasks): the header's pencils become "⋯" menus`

### Task 4: Project headings always shown, with their menu

**Files:**

- Modify: `src/components/tasks/ProjectTaskGroup.vue`
- Modify: `src/pages/index.vue` (the `show-head` rule and three emit handlers)
- Test: `src/pages/index.test.ts`

**Interfaces:**

- Consumes: `ProjectMenu`; the page's existing `openEditProject(p)`, `openCreateTask(projectId)` and `openCreateProject()`.
- Produces: `ProjectTaskGroup` emits `{ 'add-task': [projectId: string]; 'edit-project': [Project] }` (the first one exists already).

- [ ] **Step 1: Write the failing tests** in `index.test.ts`, with the "Bäckerei Hansen" style fixture: one client, one real project.
  - `a client's only project shows its heading with a menu` → `.group-head h2` texts equal `['Social Media']`; `[data-test="project-menu-<id>"]` exists.
  - `a picked pill keeps its project's heading` → with `selectedProjectId` set to one of two projects, one `.group-head` with that name.
  - `tasks without a project alone show no heading` → a client with only the default project: no `.group-head`.
  - `a project without a client gets no second heading` → with a loose project open: no `.group-head`.
  - `the heading's menu edits the project` → clicking `project-menu-edit` opens `ProjectModal` with that project's name.

- [ ] **Step 2: Run them and see them fail**: `pnpm vitest run src/pages/index.test.ts -t "heading"`

- [ ] **Step 3: Implement**

  - `ProjectTaskGroup`: after the `h2`, add `<ProjectMenu v-if="!isDefaultProject(group.project)" :project="group.project" @edit="emit('edit-project', $event)" @add-task="emit('add-task', $event)" />`.
  - `index.vue`: `:show-head="!looseProject && (groups.length > 1 || !isDefaultProject(g.project))"`. Add `@edit-project="openEditProject"`. On `TasksScopeBar`, add `@new-project="openCreateProject"` and `@add-task="openCreateTask"`.
  - Update the existing `index.test.ts` cases that expected no heading for a single project.

- [ ] **Step 4: Run them and see them pass**, then `pnpm test:changed`. Expected: all pass.

- [ ] **Step 5: Commit**: `feat(tasks): every project shows its heading, with its "⋯" menu`

### Task 5: Finish

**Files:**

- Modify: `CHANGELOG.md` (Unreleased)
- Private feature list per the `app-feature-list` skill (separate repo, separate commit)

- [ ] **Step 1: Changelog line**: "Clients and projects on the tasks page have a "⋯" menu: edit, new project or task, new note, invoice, timesheet, reports and archive. Every project shows its heading, even a client's only one."
- [ ] **Step 2: Checks.** Run `pnpm lint`, `pnpm format:check` and `pnpm build`. Expected: clean.
- [ ] **Step 3: Phone check.** Start `pnpm dev`, then run `pnpm audit:phone --states --shots <scratchpad>`. Expected: "Everything fits". Look at the tasks page at 360 and 390 px and on the desktop at 1200 px. The "⋯" must sit right of the name and must not wrap onto its own line.
- [ ] **Step 4: Update the feature list** in `private/funkotron` on the branch `docs/features-client-project-menus`. Do not push.
- [ ] **Step 5: Commit** the changelog. Delete the local branch `fix/sole-project-in-header`, which never left this PC.
