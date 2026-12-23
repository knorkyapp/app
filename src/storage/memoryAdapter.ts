import type {
  AccountSettingName,
  AccountSettings,
  AgentAtWork,
  AgentWork,
  Break,
  WorkingDay,
  Client,
  ClientGoal,
  ClientUpdate,
  DateRange,
  EntryQuery,
  NewClient,
  NewClientGoal,
  NewProject,
  NewSavedView,
  NewTag,
  NewTask,
  NewWorkspace,
  Project,
  SavedView,
  SearchResult,
  Tag,
  Task,
  TaskEdit,
  TaskFilter,
  TimeEntry,
  Workspace,
} from '@/domain/types'
import {
  breakEditSchema,
  dayKeySchema,
  dueDateSchema,
  entryEditSchema,
  newClientSchema,
  newEntrySchema,
  newInvoiceExportSchema,
  newProjectSchema,
  newSavedViewSchema,
  newTagSchema,
  newTaskLinkSchema,
  taskLinkDetailsSchema,
  validStatusUpdates,
  newTaskSchema,
  newWorkspaceSchema,
} from '@/domain/schemas'
import {
  type BreakPatch,
  type Clock,
  type EntryPatch,
  type IdGen,
  type InvoiceExport,
  type IssueSource,
  type NewEntry,
  type NewInvoiceExport,
  type NewTaskLink,
  type Repository,
  type SeedAgentWork,
  type StopOptions,
  type TaskLink,
  type TaskLinkDetails,
  type TaskLinkStatusChange,
  type TaskLinkStatusUpdate,
  type TaskTime,
  systemClock,
  taskLinkRowId,
  uuidGen,
} from './Repository'
import { OWNER_SILENCE_MS } from './sql/entries'
import { BACKUP_UNAVAILABLE } from './sql/tableDump'
import { checkMinutes } from './sql/workingDays'
import { createMemoryTaskFields } from './memoryTaskFields'
import { createMemoryDashboardWidgets } from './memoryDashboardWidgets'
import { createMemoryNotes } from './memoryNotes'
import { defaultProjectId } from '@/domain/defaultProject'
import { DEFAULT_TASK_TYPE, tracksTime } from '@/domain/taskTypes'
import { TaskHoldsNoTimeError } from './taskTypeErrors'

export interface MemoryDeps {
  clock?: Clock
  ids?: IdGen
}

/** A task as it is kept here: with its description, which no list hands out. */
type StoredTask = Task & { notes: string }

function withoutText(stored: StoredTask): Task {
  const task: TaskEdit = { ...stored }
  delete task.notes
  return task
}

// The columns `updateTask` diffs `next` against `baseline` for — every scalar
// column `SetClause` in the SQL adapter's `updateTask` sets, in the same order. `tagIds`
// is deliberately excluded: it lives in its own store and is diffed on its own;
// so is the description, which an edit may leave out.
const TASK_DIFF_FIELDS = [
  'projectId',
  'parentId',
  'title',
  'estimateMinutes',
  'billable',
  'dueDate',
  'starred',
  'myDay',
  'done',
  'sortOrder',
  'hourlyRateCents',
] as const satisfies ReadonlyArray<keyof Task>

// The columns `updateClient` diffs `next` against `baseline` for — every
// scalar column `SetClause` in the SQL adapter's `updateClient` sets, in the same
// order. `goals` is deliberately excluded: it lives in its own diff below,
// exactly like `tagIds` for tasks.
const CLIENT_DIFF_FIELDS = [
  'name',
  'color',
  'icon',
  'hourlyRateCents',
  'currency',
  'lexwareContactId',
  'sevdeskContactId',
  'easybillCustomerId',
  'taxType',
  'taxRatePercentage',
  'archived',
] as const satisfies ReadonlyArray<keyof Omit<Client, 'goals'>>

// The columns `updateWorkspace` diffs `next` against `baseline` for — every
// scalar column `SetClause` in the SQL adapter's `updateWorkspace` sets, in the same order.
const WORKSPACE_DIFF_FIELDS = [
  'name',
  'color',
  'icon',
  'organizationId',
  'hourlyRateCents',
  'currency',
  'sortOrder',
  'inDailyTotal',
  'archived',
] as const satisfies ReadonlyArray<keyof Workspace>

// The columns `updateProject` diffs `next` against `baseline` for — every
// scalar column `SetClause` in the SQL adapter's `updateProject` sets, in the same
// order. `workspaceId` is deliberately excluded: the SQL adapter's `updateProject`
// never writes it either — a project cannot change workspace, and doing so
// here would outflank the consistency check just below.
const PROJECT_DIFF_FIELDS = [
  'clientId',
  'name',
  'color',
  'hourlyRateCents',
  'defaultTaskType',
  'archived',
] as const satisfies ReadonlyArray<keyof Project>

// The columns `updateTag` diffs `next` against `baseline` for — every scalar
// column `SetClause` in the SQL adapter's `updateTag` sets, in the same order.
const TAG_DIFF_FIELDS = ['name', 'color', 'archived'] as const satisfies ReadonlyArray<keyof Tag>

// The scalar columns `updateSavedView` diffs `next` against `baseline` for.
// `query` and `groupBy` are handled separately, just below: the SQL adapter stores them
// as `query_json` (a JSON string) and `group_by` (a joined string), so the
// SQL adapter's diff is really a string comparison of the serialised form, not
// of the parsed `EntryQuery`/array these hold on the TS side — comparing the
// objects themselves with `!==` would treat every save as "changed", since a
// freshly loaded object is never referentially equal to another one.
// `workspaceId` is deliberately excluded, for the same reason as
// `PROJECT_DIFF_FIELDS`.
const SAVED_VIEW_DIFF_FIELDS = ['name', 'mode', 'sortOrder'] as const satisfies ReadonlyArray<
  keyof SavedView
>

// Generic version of `setIfChanged`/`setClientFieldIfChanged` (inside
// `createMemoryAdapter`), usable for `Workspace`, `Project`, `Tag` and
// `SavedView`: none of these has a union or intersection member type that
// defeats a generic indexed assignment the way `ClientUpdate`'s `goals`
// override does.
function setFieldIfChanged<T, K extends keyof T>(
  patch: Partial<T>,
  key: K,
  next: T,
  baseline: T,
): boolean {
  if (next[key] === baseline[key]) return false
  patch[key] = next[key]
  return true
}

/** The memory adapter's real return type: the shared `Repository` interface
 *  plus `setEntryOwner` and `setEntryHeartbeat`, test-only mutators kept off
 *  `Repository` so other adapters need not implement them. Tests that need one
 *  hold this widened instance directly (`createMemoryAdapter()`, not
 *  `getRepository()`) and call the seam on it. */
export type MemoryRepository = Repository & {
  /** Test seam: a running entry with a NULL owner, as written before entries
   *  had owners or by a build without a device id. No product path writes this
   *  shape. Nothing in this app calls it outside a test. */
  setEntryOwner(id: string, owner: string | null): Promise<TimeEntry>
  /** Test seam: produces a heartbeat no product path writes directly — staleness
   *  always comes from time elapsing, not from being set. Lets a test manufacture
   *  a silent owner without waiting out `OWNER_SILENCE_MS`. The desktop adapter
   *  has no matching command and must never be called in production; only the
   *  memory adapter (used by every frontend test) implements it for real. */
  setEntryHeartbeat(id: string, heartbeatAt: string): Promise<TimeEntry>
  /** Test seam: any type string, as a newer app might have synced. */
  setTaskType(id: string, taskType: string): Promise<void>
  setTaskNumber(id: string, number: number): Promise<void>
  /** Test seam: puts agent work in. Only the server writes it in the product. */
  seedAgentWork(rows: SeedAgentWork[]): Promise<void>
}

type StoredAgentWork = AgentWork & { deletedAt: string | null; workingUntil: string | null }

/** A stored row without its bookkeeping. */
function toAgentWork(row: StoredAgentWork): AgentWork {
  const { deletedAt, workingUntil, ...work } = row
  void deletedAt
  void workingUntil
  return work
}

/** Not a first turn still under way: its row has nothing to count yet. */
const counted = (row: StoredAgentWork) => row.workMs > 0 || row.turns > 0

export function createMemoryAdapter(deps: MemoryDeps = {}): MemoryRepository {
  const clock = deps.clock ?? systemClock
  const ids = deps.ids ?? uuidGen

  const workspaces = new Map<string, Workspace>()
  const clients = new Map<string, Client>()
  const projects = new Map<string, Project>()
  const tasks = new Map<string, StoredTask>()
  const entries = new Map<string, TimeEntry>()
  /** The entry, unless it was deleted: a deleted entry takes no timer write. */
  function liveEntry(id: string): TimeEntry {
    const e = entries.get(id)
    if (!e || e.deletedAt) throw new Error(`entry ${id} not found`)
    return e
  }
  /** The task must exist and hold time (not a to-do, nor a type this app does not know).
   *  Like the checks it replaces, a deleted task still counts as existing here. */
  function assertTracksTime(taskId: string): void {
    const t = tasks.get(taskId)
    if (!t) throw new Error(`task ${taskId} not found`)
    if (!tracksTime(t.taskType)) throw new TaskHoldsNoTimeError(taskId)
  }
  // by row id, in the order they were made; a task holds any number
  const taskLinks = new Map<string, TaskLink>()
  /** Every task's link to one issue, in the order they were made. */
  const linksOfIssue = (source: IssueSource, externalId: string): TaskLink[] =>
    [...taskLinks.values()].filter((l) => l.source === source && l.externalId === externalId)
  const tags = new Map<string, Tag>()
  // Goal ids this repository has seen removed, per client. `replaceGoals` in
  // The SQL adapter soft-deletes the row and keeps it, which is what lets its
  // `ON CONFLICT … WHERE deleted_at IS NULL` refuse to revive a goal a stale
  // save resubmits — the "deleting wins" conflict rule. There is no
  // deleted-goal store here to play that part, so the ids are kept instead.
  const deletedGoalIds = new Map<string, Set<string>>() // clientId -> goal ids

  // Mirrors `SetClause.set` in sql/common.ts: records `key` on `patch` only if `next`
  // differs from `baseline`, and reports whether it did.
  function setIfChanged<K extends keyof Task>(
    patch: Partial<Task>,
    key: K,
    next: Task,
    baseline: Task,
  ): boolean {
    if (next[key] === baseline[key]) return false
    patch[key] = next[key]
    return true
  }

  // Same as `setIfChanged`, but for `Client`'s scalar columns. `next` is typed
  // as `Client` rather than reusing `ClientUpdate` here: TS resolves a generic
  // indexed access on an intersection type (`ClientUpdate`'s `goals` override)
  // too loosely to let the assignment below type-check, even though `key`
  // never ranges over `'goals'`. Callers pass a `ClientUpdate`, cast at the
  // call site — safe because `CLIENT_DIFF_FIELDS` never includes `goals`.
  function setClientFieldIfChanged<K extends keyof Omit<Client, 'goals'>>(
    patch: Partial<Client>,
    key: K,
    next: Client,
    baseline: Client,
  ): boolean {
    if (next[key] === baseline[key]) return false
    patch[key] = next[key]
    return true
  }
  const savedViews = new Map<string, SavedView>()
  const taskTags = new Map<string, string[]>() // taskId -> tagIds
  const invoiceExports = new Map<string, InvoiceExport>()
  const breaks = new Map<string, Break>()
  const workingDays = new Map<string, WorkingDay>() // by day: no two devices here
  const accountSettings = new Map<AccountSettingName, unknown>()
  const taskFields = createMemoryTaskFields(clock, ids, (taskId) => {
    const task = tasks.get(taskId)
    const project = task ? projects.get(task.projectId) : undefined
    return project
      ? { workspaceId: project.workspaceId, projectId: project.id, clientId: project.clientId }
      : null
  })
  const agentWork = new Map<string, StoredAgentWork>()
  const dashboardWidgets = createMemoryDashboardWidgets(clock, ids)
  const notes = createMemoryNotes(clock, ids)

  const live = <T extends { deletedAt: string | null }>(rows: Iterable<T>): T[] =>
    [...rows].filter((r) => r.deletedAt === null)

  // newest first: sync can bring two running breaks (two devices offline)
  const runningBreakRow = (): Break | null =>
    live(breaks.values())
      .filter((b) => b.endTime === null)
      .sort((a, b) => b.startTime.localeCompare(a.startTime))[0] ?? null

  const fullDurationMs = (startIso: string, endIso: string): number =>
    Math.max(0, Date.parse(endIso) - Date.parse(startIso))

  /** Goals always leave the repository sorted ascending, so callers never sort. */
  function sortGoals(goals: ClientGoal[]): ClientGoal[] {
    return [...goals].sort((a, b) => a.minutes - b.minutes)
  }

  // An empty id means "brand new", not "the row whose id is the empty
  // string": across the Tauri bridge a goal the user just added has no `id`
  // field at all, and mirrors of it (e.g. a full `Client` sent back as-is)
  // can carry `""`. Both mean the same thing here, so both are normalised.
  const submittedGoalId = (id: string | undefined): string | undefined =>
    id && id.length > 0 ? id : undefined

  // Goal identity as a sortable string, so two lists can be compared as sets.
  // Mirrors `sameGoalSet` in sql/clients.ts: identity is `id` +
  // `label` + `minutes`. `clientId` is deliberately left out — a goal a form
  // submits never carries one (`NewClientGoal` has no such field), so comparing
  // it in would make every save that carries an existing goal look "changed"
  // against a freshly loaded `baseline`, whose goals do.
  //
  // A NUL cannot occur in an id and the free-text label comes last, so two
  // different goals cannot collide on a key.
  const goalKey = (id: string | undefined, label: string, minutes: number): string =>
    `${submittedGoalId(id) ?? ''}\u0000${minutes}\u0000${label}`

  /**
   * Do these two goal lists hold the same goals, in any order? The form can
   * hand back the same set in a different order — remove a goal and re-add it —
   * and treating that as a change bumps `updated_at` and hands sync an upload
   * for an edit nobody made. Mirrors `sameGoalSet` in the SQL adapter.
   */
  function sameGoalSet(incoming: NewClientGoal[], baseline: ClientGoal[]): boolean {
    if (incoming.length !== baseline.length) return false
    const a = incoming.map((g) => goalKey(g.id, g.label, g.minutes)).sort()
    const b = baseline.map((g) => goalKey(g.id, g.label, g.minutes)).sort()
    return a.every((key, i) => key === b[i])
  }

  /** Same question for a tag-id list. Mirrors `sameIdSet` in the SQL adapter. */
  function sameIdSet(incoming: string[], baseline: string[]): boolean {
    if (incoming.length !== baseline.length) return false
    const a = [...incoming].sort()
    const b = [...baseline].sort()
    return a.every((id, i) => id === b[i])
  }

  /** Which client already owns `goalId` — a live goal or a tombstoned one. */
  function goalOwner(goalId: string): string | undefined {
    for (const c of clients.values()) {
      if (c.goals.some((g) => g.id === goalId)) return c.id
    }
    for (const [clientId, removed] of deletedGoalIds) {
      if (removed.has(goalId)) return clientId
    }
    return undefined
  }

  /**
   * Apply a submitted goal list against what is stored for a client: update
   * the ones that came back with an id, insert the ones that did not, and
   * drop the ones the caller left out. Mirrors `replaceGoals` in the SQL adapter.
   * Goals keep their ids across saves: reinserting them under fresh ids is
   * harmless with one repository instance, but doubles a client's goals once
   * two devices sync.
   *
   * Two submitted ids are deliberately *not* adopted, because `replace_goals`
   * inserts with `ON CONFLICT(id) DO UPDATE … WHERE client_goals.deleted_at IS
   * NULL AND client_goals.client_id = excluded.client_id`, and a collision on
   * either condition leaves the stored row alone instead of refusing the save:
   * a goal this client has removed (deleting wins, even against a stale window
   * that resubmits it) and a goal id another client owns (one client's save
   * must not overwrite another's, nor steal the row).
   */
  function diffGoals(
    clientId: string,
    existing: ClientGoal[],
    incoming: NewClientGoal[],
  ): ClientGoal[] {
    const byId = new Map(existing.map((g) => [g.id, g]))
    const removed = deletedGoalIds.get(clientId)
    const kept: ClientGoal[] = []
    for (const g of incoming) {
      const id = submittedGoalId(g.id)
      const current = id === undefined ? undefined : byId.get(id)
      if (current === undefined && id !== undefined) {
        // An id we have never seen is still treated as new — a goal that
        // arrived by sync and was then edited offline must not be lost to a
        // failed lookup. Only these two collisions are refused.
        if (removed?.has(id)) continue
        const owner = goalOwner(id)
        if (owner !== undefined && owner !== clientId) continue
      }
      kept.push({
        id: current?.id ?? id ?? ids.next(),
        clientId,
        label: g.label,
        minutes: g.minutes,
      })
    }
    // Anything in `existing` whose id is not among the kept ids is absent from
    // the result and remembered as removed — the in-memory equivalent of the
    // soft delete `replace_goals` performs, which is what makes the refusal
    // above possible on the next save.
    const survivors = new Set(kept.map((g) => g.id))
    for (const g of existing) {
      if (survivors.has(g.id)) continue
      const tombstones = deletedGoalIds.get(clientId) ?? new Set<string>()
      tombstones.add(g.id)
      deletedGoalIds.set(clientId, tombstones)
    }
    return kept
  }

  /**
   * Apply the submitted tag list as a difference, not a rewrite, mirroring
   * `replaceTaskTags` in the SQL adapter: kept tags are left alone and only new ids are
   * added, so an untouched tag is never dropped and re-added.
   *
   * A tag the repository holds as deleted is dropped rather than stored, because
   * the database drops it too: the tag row survives its own soft delete, so the
   * foreign key would not refuse a task that points at a tag every list has
   * stopped showing.
   *
   * Sorted on the way out because `taskTagsFor` in the SQL adapter reads `ORDER BY
   * tag_id`. Without that, a UI test could pass against an order the desktop
   * never produces.
   */
  function diffTaskTags(existing: string[], incoming: string[]): string[] {
    const submitted = incoming.filter((id) => {
      // Only a tombstone is dropped. An id with no tag behind it at all is left
      // alone: the SQL adapter leaves that one to the foreign key, and this adapter has
      // never checked tag ids, so silently swallowing it here would diverge in
      // the other direction.
      const tag = tags.get(id)
      return tag === undefined || tag.deletedAt === null
    })
    const kept = existing.filter((id) => submitted.includes(id))
    const added = submitted.filter((id) => !existing.includes(id))
    return [...new Set([...kept, ...added])].sort()
  }

  return {
    ...taskFields.methods,
    ...dashboardWidgets.methods,
    ...notes.methods,

    // ---- agent work (read only) ----
    async listAgentWork(fromDay: string, toDay: string) {
      return live(agentWork.values())
        .filter((w) => counted(w) && w.day >= fromDay && w.day <= toDay)
        .sort((a, b) => a.day.localeCompare(b.day) || a.agent.localeCompare(b.agent))
        .map(toAgentWork)
    },
    async listAgentWorkForTask(taskId: string) {
      return live(agentWork.values())
        .filter((w) => counted(w) && w.taskId === taskId)
        .sort((a, b) => a.day.localeCompare(b.day) || a.agent.localeCompare(b.agent))
        .map(toAgentWork)
    },
    async listAgentsAtWork(now: string) {
      const found = new Map<string, AgentAtWork>()
      for (const { taskId, agent, workingUntil } of live(agentWork.values())) {
        if (!taskId || !workingUntil || workingUntil <= now) continue
        const key = `${taskId} ${agent}`
        const before = found.get(key)
        if (!before || before.workingUntil < workingUntil) {
          found.set(key, { taskId, agent, workingUntil })
        }
      }
      return [...found.values()].sort(
        (a, b) => a.taskId.localeCompare(b.taskId) || a.agent.localeCompare(b.agent),
      )
    },
    async seedAgentWork(rows: SeedAgentWork[]) {
      for (const r of rows) {
        agentWork.set(r.id, {
          ...r,
          deletedAt: r.deletedAt ?? null,
          workingUntil: r.workingUntil ?? null,
        })
      }
    },

    // ---- workspaces ----
    async listWorkspaces() {
      return live(workspaces.values()).filter((w) => !w.archived)
    },
    async listAllWorkspaces() {
      return live(workspaces.values())
    },
    async createWorkspace(input: NewWorkspace) {
      const v = newWorkspaceSchema.parse(input)
      const now = clock.nowIso()
      const workspace: Workspace = {
        id: ids.next(),
        name: v.name,
        color: v.color,
        icon: v.icon,
        organizationId: v.organizationId,
        hourlyRateCents: v.hourlyRateCents,
        currency: v.currency,
        sortOrder: v.sortOrder,
        inDailyTotal: v.inDailyTotal,
        archived: false,
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
      }
      workspaces.set(workspace.id, workspace)
      return workspace
    },
    // `baseline` is the row the caller loaded before editing, same contract as
    // `updateTask`: only the columns that differ from it are written, so a
    // value another device changed in the meantime survives an edit to an
    // unrelated field.
    async updateWorkspace(workspace: Workspace, baseline: Workspace) {
      const current = workspaces.get(workspace.id)
      if (!current || current.deletedAt !== null)
        throw new Error(`workspace ${workspace.id} not found`)
      let changed = false
      const patch: Partial<Workspace> = {}
      for (const key of WORKSPACE_DIFF_FIELDS) {
        if (setFieldIfChanged(patch, key, workspace, baseline)) changed = true
      }
      const next: Workspace = {
        ...current,
        ...patch,
        updatedAt: changed ? clock.nowIso() : current.updatedAt,
      }
      workspaces.set(next.id, next)
      return next
    },
    async archiveWorkspace(id: string) {
      const w = workspaces.get(id)
      if (!w) throw new Error(`workspace ${id} not found`)
      workspaces.set(id, { ...w, archived: true, updatedAt: clock.nowIso() })
    },
    async deleteWorkspace(id: string) {
      const w = workspaces.get(id)
      if (!w) throw new Error(`workspace ${id} not found`)
      const now = clock.nowIso()
      workspaces.set(id, { ...w, deletedAt: now, updatedAt: now })
      notes.deleteWhere((n) => n.workspaceId === id, now)
      // cascade: clients scoped to this workspace, and projects scoped to this
      // workspace (+ their tasks/entries) — mirrors deleteWorkspace in the SQL adapter,
      // which soft-deletes both independently rather than via client->project links.
      for (const c of clients.values()) {
        if (c.workspaceId !== id || c.deletedAt !== null) continue
        clients.set(c.id, { ...c, deletedAt: now, updatedAt: now })
      }
      for (const p of projects.values()) {
        if (p.workspaceId !== id || p.deletedAt !== null) continue
        projects.set(p.id, { ...p, deletedAt: now, updatedAt: now })
        for (const t of tasks.values()) {
          if (t.projectId !== p.id || t.deletedAt !== null) continue
          tasks.set(t.id, { ...t, deletedAt: now, updatedAt: now })
          for (const e of entries.values()) {
            if (e.taskId === t.id && e.deletedAt === null) {
              entries.set(e.id, { ...e, deletedAt: now, updatedAt: now })
            }
          }
        }
      }
    },

    // ---- clients ----
    async listClients() {
      return live(clients.values()).filter((c) => !c.archived)
    },
    async listAllClients() {
      return live(clients.values())
    },
    async createClient(input: NewClient) {
      const v = newClientSchema.parse(input)
      const now = clock.nowIso()
      const id = ids.next()
      const client: Client = {
        id,
        workspaceId: v.workspaceId,
        name: v.name,
        color: v.color,
        icon: v.icon,
        hourlyRateCents: v.hourlyRateCents,
        currency: v.currency,
        lexwareContactId: v.lexwareContactId,
        sevdeskContactId: v.sevdeskContactId,
        easybillCustomerId: v.easybillCustomerId,
        taxType: v.taxType,
        taxRatePercentage: v.taxRatePercentage,
        // No existing rows to diff against — a brand-new client's goals are
        // all inserts, though one may already carry an id (e.g. a client
        // restored from a backup), which diffGoals honours rather than
        // discarding.
        goals: sortGoals(diffGoals(id, [], v.goals)),
        archived: false,
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
      }
      clients.set(client.id, client)
      return client
    },
    // `baseline` is the row the caller loaded before editing, same contract as
    // `updateTask`: only the columns that differ from it are written, so a
    // value another device changed in the meantime survives an edit to an
    // unrelated field. Diffing against the *stored* row instead would see
    // whatever another device wrote since `baseline` was loaded and write it
    // right back out as this device's edit.
    async updateClient(client: ClientUpdate, baseline: Client) {
      const stored = clients.get(client.id)
      if (!stored || stored.deletedAt !== null) throw new Error(`client ${client.id} not found`)
      let changed = false
      const patch: Partial<Client> = {}
      for (const key of CLIENT_DIFF_FIELDS) {
        if (setClientFieldIfChanged(patch, key, client as unknown as Client, baseline)) {
          changed = true
        }
      }
      // The goal list is its own diff, skipped entirely when the caller never
      // touched it — so a name-only edit does not re-sort or re-stamp every
      // goal row. Mirrors `replaceGoals` being skipped in the SQL adapter's
      // `updateClient`, and order-insensitive for the same reason as the tag
      // list above: `sameGoalSet` in the SQL adapter.
      const goalsTouched = !sameGoalSet(client.goals, baseline.goals)
      const goals = goalsTouched
        ? sortGoals(diffGoals(client.id, stored.goals, client.goals))
        : stored.goals
      const next: Client = {
        ...stored,
        ...patch,
        goals,
        updatedAt: changed || goalsTouched ? clock.nowIso() : stored.updatedAt,
      }
      clients.set(next.id, next)
      return next
    },
    async archiveClient(id: string) {
      const c = clients.get(id)
      if (!c) throw new Error(`client ${id} not found`)
      clients.set(id, { ...c, archived: true, updatedAt: clock.nowIso() })
    },
    async deleteClient(id: string) {
      const c = clients.get(id)
      if (!c) throw new Error(`client ${id} not found`)
      const now = clock.nowIso()
      clients.set(id, { ...c, deletedAt: now, updatedAt: now })
      // cascade: notes of the client and of its projects, then projects -> tasks -> entries
      const projectIds = new Set(
        [...projects.values()].filter((p) => p.clientId === id).map((p) => p.id),
      )
      notes.deleteWhere(
        (n) => n.clientId === id || (n.projectId !== null && projectIds.has(n.projectId)),
        now,
      )
      for (const p of projects.values()) {
        if (p.clientId !== id || p.deletedAt !== null) continue
        projects.set(p.id, { ...p, deletedAt: now, updatedAt: now })
        for (const t of tasks.values()) {
          if (t.projectId !== p.id || t.deletedAt !== null) continue
          tasks.set(t.id, { ...t, deletedAt: now, updatedAt: now })
          for (const e of entries.values()) {
            if (e.taskId === t.id && e.deletedAt === null) {
              entries.set(e.id, { ...e, deletedAt: now, updatedAt: now })
            }
          }
        }
      }
    },

    // ---- tags ----
    async listTags() {
      return live(tags.values()).filter((t) => !t.archived)
    },
    async listAllTags() {
      return live(tags.values())
    },
    async createTag(input: NewTag) {
      const v = newTagSchema.parse(input)
      const now = clock.nowIso()
      const tag: Tag = {
        id: ids.next(),
        workspaceId: v.workspaceId,
        name: v.name,
        color: v.color,
        archived: false,
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
      }
      tags.set(tag.id, tag)
      return tag
    },
    // A deleted tag is not there to be written to, in either direction: the
    // desktop refuses both of these before touching the row, so the double has to
    // as well or a UI test can pass against a write the desktop never performs.
    // `baseline` is the row the caller loaded before editing, same contract as
    // `updateTask`.
    async updateTag(tag: Tag, baseline: Tag) {
      const current = tags.get(tag.id)
      if (!current || current.deletedAt !== null) throw new Error(`tag ${tag.id} not found`)
      let changed = false
      const patch: Partial<Tag> = {}
      for (const key of TAG_DIFF_FIELDS) {
        if (setFieldIfChanged(patch, key, tag, baseline)) changed = true
      }
      const next: Tag = {
        ...current,
        ...patch,
        updatedAt: changed ? clock.nowIso() : current.updatedAt,
      }
      tags.set(next.id, next)
      return next
    },
    async archiveTag(id: string) {
      const t = tags.get(id)
      if (!t || t.deletedAt !== null) throw new Error(`tag ${id} not found`)
      tags.set(id, { ...t, archived: true, updatedAt: clock.nowIso() })
    },
    async deleteTag(id: string) {
      const t = tags.get(id)
      if (!t || t.deletedAt !== null) throw new Error(`tag ${id} not found`)
      const now = clock.nowIso()
      tags.set(id, { ...t, deletedAt: now, updatedAt: now })
      // the row survives (so sync can express the delete), so the join rows
      // must go explicitly: mirrors the SQL adapter, where the foreign key's
      // cascade does not fire for a soft delete
      for (const [taskId, tagIds] of taskTags) {
        if (!tagIds.includes(id)) continue
        const remaining = tagIds.filter((t) => t !== id)
        taskTags.set(taskId, remaining)
        const task = tasks.get(taskId)
        if (task) tasks.set(taskId, { ...task, tagIds: remaining })
      }
    },

    // ---- saved views ----
    async listSavedViews() {
      return live(savedViews.values())
    },
    async createSavedView(input: NewSavedView) {
      const v = newSavedViewSchema.parse(input)
      const now = clock.nowIso()
      const siblings = [...savedViews.values()].filter((s) => s.workspaceId === v.workspaceId)
      const view: SavedView = {
        id: ids.next(),
        workspaceId: v.workspaceId,
        name: v.name,
        query: v.query,
        groupBy: v.groupBy,
        mode: v.mode,
        sortOrder: siblings.length,
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
      }
      savedViews.set(view.id, view)
      return view
    },
    // `baseline` is the row the caller loaded before editing, same contract as
    // `updateTask`. `query` and `groupBy` are diffed by serialised value, not
    // by reference — see the comment on `SAVED_VIEW_DIFF_FIELDS`.
    async updateSavedView(view: SavedView, baseline: SavedView) {
      const current = savedViews.get(view.id)
      if (!current || current.deletedAt !== null) throw new Error(`saved view ${view.id} not found`)
      let changed = false
      const patch: Partial<SavedView> = {}
      for (const key of SAVED_VIEW_DIFF_FIELDS) {
        if (setFieldIfChanged(patch, key, view, baseline)) changed = true
      }
      if (JSON.stringify(view.query) !== JSON.stringify(baseline.query)) {
        patch.query = view.query
        changed = true
      }
      const groupByTouched =
        view.groupBy.length !== baseline.groupBy.length ||
        view.groupBy.some((d, i) => d !== baseline.groupBy[i])
      if (groupByTouched) {
        patch.groupBy = view.groupBy
        changed = true
      }
      const next: SavedView = {
        ...current,
        ...patch,
        updatedAt: changed ? clock.nowIso() : current.updatedAt,
      }
      savedViews.set(next.id, next)
      return next
    },
    async deleteSavedView(id: string) {
      const v = savedViews.get(id)
      if (!v) throw new Error(`saved view ${id} not found`)
      const now = clock.nowIso()
      savedViews.set(id, { ...v, deletedAt: now, updatedAt: now })
    },

    // ---- invoice exports ----
    async listInvoiceExports(clientId?: string) {
      // deleted_at IS NULL, mirrored from the SQL adapter's listInvoiceExports
      const all = live(invoiceExports.values())
      return clientId === undefined ? all : all.filter((e) => e.clientId === clientId)
    },
    async createInvoiceExport(input: NewInvoiceExport) {
      const v = newInvoiceExportSchema.parse(input)
      const now = clock.nowIso()
      const record: InvoiceExport = {
        id: ids.next(),
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
        ...v,
      }
      invoiceExports.set(record.id, record)
      return record
    },

    // ---- projects ----
    async listProjects() {
      return live(projects.values()).filter((p) => !p.archived)
    },
    async listAllProjects() {
      return live(projects.values())
    },
    async createProject(input: NewProject) {
      const v = newProjectSchema.parse(input)
      if (v.clientId) {
        const client = clients.get(v.clientId)
        if (!client) throw new Error(`client ${v.clientId} not found`)
        // INVARIANT: a project's client must belong to the same workspace as the project.
        if (client.workspaceId !== v.workspaceId) {
          throw new Error(`client ${v.clientId} is not in workspace ${v.workspaceId}`)
        }
      }
      const now = clock.nowIso()
      const project: Project = {
        id: ids.next(),
        workspaceId: v.workspaceId,
        clientId: v.clientId,
        name: v.name,
        color: v.color,
        hourlyRateCents: v.hourlyRateCents,
        defaultTaskType: v.defaultTaskType ?? DEFAULT_TASK_TYPE,
        archived: false,
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
      }
      projects.set(project.id, project)
      return project
    },
    async ensureDefaultProject(input: { clientId: string; name: string }) {
      const client = clients.get(input.clientId)
      if (!client || client.deletedAt !== null)
        throw new Error(`client ${input.clientId} not found`)
      const id = defaultProjectId(client.id)
      const now = clock.nowIso()
      const found = projects.get(id)
      if (!found) {
        const v = newProjectSchema.parse({
          ...input,
          color: client.color,
          workspaceId: client.workspaceId,
        })
        projects.set(id, {
          id,
          workspaceId: client.workspaceId,
          clientId: client.id,
          name: v.name,
          color: v.color,
          hourlyRateCents: null,
          defaultTaskType: DEFAULT_TASK_TYPE,
          archived: false,
          createdAt: now,
          updatedAt: now,
          deletedAt: null,
        })
      } else if (found.deletedAt !== null || found.archived) {
        projects.set(id, { ...found, deletedAt: null, archived: false, updatedAt: now })
      }
      return projects.get(id)!
    },
    // `baseline` is the row the caller loaded before editing, same contract as
    // `updateTask`. The consistency check runs before anything is diffed or
    // written, mirroring the SQL adapter's `updateProject` — `workspaceId` is not one of
    // the diffed columns, so the value it validates is the one already stored.
    async updateProject(project: Project, baseline: Project) {
      const current = projects.get(project.id)
      if (!current || current.deletedAt !== null) throw new Error(`project ${project.id} not found`)
      if (project.clientId) {
        const client = clients.get(project.clientId)
        if (!client) throw new Error(`client ${project.clientId} not found`)
        // INVARIANT: a project's client must belong to the same workspace as the project.
        if (client.workspaceId !== project.workspaceId) {
          throw new Error(`client ${project.clientId} is not in workspace ${project.workspaceId}`)
        }
      }
      let changed = false
      const patch: Partial<Project> = {}
      for (const key of PROJECT_DIFF_FIELDS) {
        if (setFieldIfChanged(patch, key, project, baseline)) changed = true
      }
      const next: Project = {
        ...current,
        ...patch,
        updatedAt: changed ? clock.nowIso() : current.updatedAt,
      }
      projects.set(next.id, next)
      return next
    },
    async archiveProject(id: string) {
      const p = projects.get(id)
      if (!p) throw new Error(`project ${id} not found`)
      projects.set(id, { ...p, archived: true, updatedAt: clock.nowIso() })
    },

    // ---- tasks ----
    async listTasks(filter: TaskFilter = {}) {
      return (
        live(tasks.values())
          .filter((t) => (filter.projectId ? t.projectId === filter.projectId : true))
          .filter((t) => (filter.includeDone ? true : !t.done))
          // `sortOrder` alone is not a total order: two devices creating a task
          // offline in the same project both compute the same `topOrder`, so
          // createdAt then id makes the result the same on every device and on
          // every refresh (mirrors `ORDER BY sort_order, created_at, id` in the SQL adapter).
          .sort(
            (a, b) =>
              a.sortOrder - b.sortOrder ||
              a.createdAt.localeCompare(b.createdAt) ||
              a.id.localeCompare(b.id),
          )
          .map((t) => ({ ...withoutText(t), tagIds: taskTags.get(t.id) ?? [] }))
      )
    },
    async taskDescription(id: string) {
      const t = tasks.get(id)
      return t && t.deletedAt === null ? t.notes : ''
    },
    async listTaskDescriptions() {
      const written = live(tasks.values()).filter((t) => t.notes !== '')
      return new Map(written.map((t) => [t.id, t.notes]))
    },
    async createTask(input: NewTask) {
      const v = newTaskSchema.parse(input)
      const project = projects.get(v.projectId)
      if (!project) throw new Error(`project ${v.projectId} not found`)
      const now = clock.nowIso()
      const siblings = [...tasks.values()].filter((t) => t.projectId === v.projectId)
      // new tasks land on top: a sortOrder below every sibling
      const topOrder = siblings.length ? Math.min(...siblings.map((t) => t.sortOrder)) - 1 : 0
      // snapshot the effective hourly rate (project takes precedence over client) so
      // later rate changes don't retroactively alter this task's earnings — mirrors
      // the SQL adapter's `COALESCE(project_rate, client_rate)` in createTask (the SQL adapter). `??` treats
      // 0 as a present rate; only null/undefined falls through to the next source.
      // Intentionally NOT frozen: the workspace tier is the coarsest default and is
      // resolved live by callers when neither project nor client has a rate.
      const client = project.clientId ? clients.get(project.clientId) : undefined
      const rateCents = project.hourlyRateCents ?? client?.hourlyRateCents ?? null
      // Through the same diff as `updateTask`, against no existing rows: the SQL adapter's
      // `createTask` also goes through `replaceTaskTags` and reads the result
      // back in tag-id order, so a new task's tag ids must come back the same way.
      const tagIds = diffTaskTags([], input.tagIds ?? [])
      const task: StoredTask = {
        id: ids.next(),
        projectId: v.projectId,
        parentId: null,
        title: v.title,
        estimateMinutes: v.estimateMinutes,
        billable: v.billable,
        done: false,
        taskType: v.taskType ?? project.defaultTaskType,
        dueDate: v.dueDate,
        starred: false,
        myDay: null,
        noteId: v.noteId,
        notes: v.notes,
        tagIds,
        sortOrder: topOrder,
        hourlyRateCents: rateCents,
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
      }
      tasks.set(task.id, task)
      taskTags.set(task.id, tagIds)
      return withoutText(task)
    },
    // `baseline` is the row the caller loaded before editing. Only the columns
    // that differ from it are written — mirrors `SetClause` in sql/common.ts. Diffing
    // against the *stored* row instead would see whatever another device wrote
    // since `baseline` was loaded and write it right back out as this device's
    // edit.
    async updateTask(task: TaskEdit, baseline: TaskEdit) {
      const current = tasks.get(task.id)
      if (!current || current.deletedAt !== null) throw new Error(`task ${task.id} not found`)
      if (task.dueDate !== baseline.dueDate) dueDateSchema.nullable().parse(task.dueDate)
      if (task.myDay !== baseline.myDay) dueDateSchema.nullable().parse(task.myDay)
      let changed = false
      const patch: Partial<StoredTask> = {}
      for (const key of TASK_DIFF_FIELDS) {
        if (setIfChanged(patch, key, task, baseline)) changed = true
      }
      if (task.notes !== undefined && task.notes !== baseline.notes) {
        patch.notes = task.notes
        changed = true
      }
      // The tag list is its own store, diffed independently of the other
      // columns, and skipped entirely when the caller never touched it — so a
      // save that only edits e.g. notes does not even re-sort an unrelated
      // tag list. Order-insensitive, mirroring `sameIdSet` in the SQL adapter's
      // `updateTask`: the picker hands back the same *set* in a different
      // order when a tag is removed and put back, and that is not a change.
      const tagIdsTouched = !sameIdSet(task.tagIds, baseline.tagIds)
      const tagIds = tagIdsTouched
        ? diffTaskTags(taskTags.get(task.id) ?? [], task.tagIds)
        : (taskTags.get(task.id) ?? [])
      // An unchanged save must not even touch updatedAt, or every form open
      // produces a sync upload. A tag-only edit DOES bump it, though: tags have
      // no timestamp of their own, so if this stayed put, a tag change would
      // leave no timestamp evidence anywhere sync, reporting, or the calendar
      // could read — mirrors the SQL adapter's direct `UPDATE tasks SET updated_at=…`
      // on the tags-changed-but-no-scalar-column-changed path.
      const next = {
        ...current,
        ...patch,
        // A number belongs to its project; only the server assigns a new one.
        ...(patch.projectId !== undefined && current.number != null ? { number: null } : {}),
        tagIds,
        updatedAt: changed || tagIdsTouched ? clock.nowIso() : current.updatedAt,
      }
      tasks.set(next.id, next)
      if (tagIdsTouched) taskTags.set(next.id, tagIds)
      return withoutText(next)
    },
    async updateTasks(pairs: Array<[TaskEdit, TaskEdit]>) {
      const out: Task[] = []
      for (const [task, baseline] of pairs) out.push(await this.updateTask(task, baseline))
      return out
    },
    async setTaskDone(id: string, done: boolean) {
      const t = tasks.get(id)
      if (!t || t.deletedAt !== null) throw new Error(`task ${id} not found`)
      const next = { ...t, done, updatedAt: clock.nowIso() }
      tasks.set(id, next)
      return { ...withoutText(next), tagIds: taskTags.get(id) ?? [] }
    },

    async deleteTask(id: string) {
      const t = tasks.get(id)
      if (!t || t.deletedAt !== null) throw new Error(`task ${id} not found`)
      const own = [...entries.values()].filter((e) => e.taskId === id)
      if (own.some((e) => e.endTime === null && e.deletedAt === null)) {
        throw new Error(`task ${id} has a running timer`)
      }
      const now = clock.nowIso()
      const moved = [...tasks.values()]
        .filter((child) => child.parentId === id)
        .map((child) => ({ ...child, parentId: t.parentId, updatedAt: now }))
      for (const child of moved) tasks.set(child.id, child)
      for (const e of own) entries.delete(e.id)
      taskTags.delete(id)
      for (const l of [...taskLinks.values()]) if (l.taskId === id) taskLinks.delete(l.id)
      taskFields.dropTask(id)
      for (const w of [...agentWork.values()]) if (w.taskId === id) agentWork.delete(w.id)
      tasks.delete(id)
      return live(moved).map((c) => ({ ...withoutText(c), tagIds: taskTags.get(c.id) ?? [] }))
    },

    // ---- task links ----
    // An issue may be linked to several tasks: the screen warns, storage never refuses.
    async createTaskFromIssue(input: NewTask, link: NewTaskLink) {
      const v = newTaskLinkSchema.parse(link)
      const task = await this.createTask(input)
      const created = {
        id: taskLinkRowId(task.id, v.source, v.externalId),
        taskId: task.id,
        ...v,
        linkedAt: clock.nowIso(),
      }
      taskLinks.set(created.id, created)
      return task
    },
    /** The same link, made for a task that already exists. Only the same issue
     *  on the same task is refused, as the SQL adapter's primary key does. */
    async linkTask(taskId: string, link: NewTaskLink) {
      const v = newTaskLinkSchema.parse(link)
      if (!tasks.has(taskId)) throw new Error(`task ${taskId} not found`)
      const id = taskLinkRowId(taskId, v.source, v.externalId)
      if (taskLinks.has(id)) {
        throw new Error(`task ${taskId} is already linked to ${v.identifier ?? v.externalId}`)
      }
      const created = {
        id,
        taskId,
        ...v,
        linkedAt: clock.nowIso(),
      }
      taskLinks.set(created.id, created)
      return created
    },
    async getTaskLink(taskId: string) {
      for (const l of taskLinks.values()) if (l.taskId === taskId) return l
      return null
    },
    /** The issue's first link, in the order they were made. */
    async getTaskLinkByExternal(source: IssueSource, externalId: string) {
      return linksOfIssue(source, externalId)[0] ?? null
    },
    async listTaskLinks() {
      return [...taskLinks.values()]
    },
    // An issue's details and status belong to the issue: every task's link to it changes.
    async setTaskLinkDetails(source: IssueSource, externalId: string, details: TaskLinkDetails) {
      const d = taskLinkDetailsSchema.parse(details)
      const own = linksOfIssue(source, externalId)
      if (!own.length) throw new Error(`no task is linked to ${source} issue ${externalId}`)
      const updated = own.map((l) => ({ ...l, ...d }))
      for (const l of updated) taskLinks.set(l.id, l)
      return updated[0]
    },
    async setTaskLinkStatuses(updates: TaskLinkStatusUpdate[]) {
      const valid = validStatusUpdates(updates)
      const changes: TaskLinkStatusChange[] = []
      for (const u of valid) {
        for (const own of linksOfIssue(u.source, u.externalId)) {
          if (own.status === u.status && own.statusName === u.statusName) continue
          const updated = { ...own, status: u.status, statusName: u.statusName }
          taskLinks.set(updated.id, updated)
          changes.push({
            link: updated,
            previous: { status: own.status, statusName: own.statusName },
          })
        }
      }
      return changes
    },

    // ---- time entries ----
    async createEntry(input: NewEntry) {
      const v = newEntrySchema.parse(input)
      assertTracksTime(v.taskId)
      const now = clock.nowIso()
      const entry: TimeEntry = {
        id: ids.next(),
        taskId: v.taskId,
        note: v.note,
        startTime: v.startTime,
        endTime: v.endTime,
        durationMs: fullDurationMs(v.startTime, v.endTime),
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
        // A manually typed, already-finished entry was never running, so
        // nothing owns it — mirrors createEntry in the SQL adapter.
        ownerDeviceId: null,
        heartbeatAt: null,
      }
      entries.set(entry.id, entry)
      return entry
    },
    async startTimer(taskId: string, note: string, deviceId: string) {
      assertTracksTime(taskId)
      const now = clock.nowIso()
      const entry: TimeEntry = {
        id: ids.next(),
        taskId,
        note,
        startTime: now,
        endTime: null,
        durationMs: 0,
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
        // Stamped so every device can show this entry running while only the
        // owner banks it — mirrors startTimer in the SQL adapter.
        ownerDeviceId: deviceId,
        heartbeatAt: now,
      }
      entries.set(entry.id, entry)
      return entry
    },
    // The interface's `deviceId` is not declared here — unused on both adapters,
    // mirroring `stopTimer` in the SQL adapter: stopping is a deliberate act, not a race,
    // so any device may stop any timer. `ownerDeviceId`/`heartbeatAt` are
    // cleared because a finished entry has no owner — a stale owner on a
    // closed entry would make `claimRunningEntry` reason about a machine that
    // stopped mattering.
    async stopTimer(id: string, durationMs: number, options: StopOptions = {}) {
      const e = liveEntry(id)
      const now = clock.nowIso()
      const endTime = options.endTime ?? now
      if (Number.isNaN(Date.parse(endTime))) throw new Error(`invalid timestamp: ${endTime}`)
      const next = {
        ...e,
        endTime,
        durationMs,
        updatedAt: now,
        ownerDeviceId: null,
        heartbeatAt: null,
      }
      entries.set(id, next)
      return next
    },
    // Mirrors `setEntryDuration` in the SQL adapter: only the owning device may bank a
    // *running* entry — two devices writing this column from their own clocks
    // would credit more time than elapsed once parallel tracking divides it.
    // A finished entry has no owner and may be corrected by anyone.
    //
    // A NULL owner is refused too, not just a conflicting one: this would
    // otherwise also refresh `heartbeatAt` below, making an unclaimed entry
    // look alive and blocking the claim meant to rescue it. Claim it first.
    async setEntryDuration(id: string, durationMs: number, deviceId: string) {
      const e = liveEntry(id)
      const isRunning = e.endTime === null
      if (isRunning && e.ownerDeviceId !== deviceId) {
        if (e.ownerDeviceId === null) {
          throw new Error(
            `entry ${id} is running and unclaimed; claim it before banking its duration`,
          )
        }
        throw new Error(
          `entry ${id} is running on another device (owner ${e.ownerDeviceId}); ` +
            'only its owner banks its duration',
        )
      }
      const now = clock.nowIso()
      const next: TimeEntry = {
        ...e,
        durationMs,
        updatedAt: now,
        // banking refreshes the owner's heartbeat, mirroring setEntryDuration in the SQL adapter
        heartbeatAt: isRunning ? now : e.heartbeatAt,
      }
      entries.set(id, next)
      return next
    },
    async getRunningEntries() {
      return live(entries.values())
        .filter((e) => e.endTime === null)
        .sort((a, b) => a.startTime.localeCompare(b.startTime))
    },
    async listEntries(query: EntryQuery) {
      // push-down contract: only from/to are applied here. The other EntryQuery
      // fields are deliberately ignored — filterEntries re-applies the whole
      // query, so returning a superset is correct and returning a subset is not.
      return live(entries.values())
        .filter((e) => e.startTime >= query.from && e.startTime < query.to)
        .sort((a, b) => a.startTime.localeCompare(b.startTime))
    },
    async taskTimeTotals(today: DateRange, writtenSince: string) {
      const byTask = new Map<string, TaskTime>()
      for (const e of live(entries.values())) {
        const sum = byTask.get(e.taskId) ?? {
          taskId: e.taskId,
          finishedMs: 0,
          finishedSeconds: 0,
          todaySeconds: 0,
          lastStarted: e.startTime,
          recentIds: [],
        }
        const seconds = e.endTime ? Math.round(e.durationMs / 1000) : 0
        const isToday = e.startTime >= today.from && e.startTime < today.to
        const isRecent = e.endTime !== null && e.updatedAt >= writtenSince
        byTask.set(e.taskId, {
          ...sum,
          finishedMs: sum.finishedMs + (e.endTime ? e.durationMs : 0),
          finishedSeconds: sum.finishedSeconds + seconds,
          todaySeconds: sum.todaySeconds + (isToday ? seconds : 0),
          lastStarted: e.startTime > sum.lastStarted ? e.startTime : sum.lastStarted,
          recentIds: isRecent ? [...sum.recentIds, e.id] : sum.recentIds,
        })
      }
      return [...byTask.values()]
    },
    async listEntriesByTask(taskId: string) {
      return live(entries.values())
        .filter((e) => e.taskId === taskId)
        .sort((a, b) => b.startTime.localeCompare(a.startTime)) // newest first
    },
    async lastTrackedProjectId() {
      const latest = live(entries.values())
        .filter((e) => tasks.get(e.taskId)?.deletedAt === null)
        .sort((a, b) => b.startTime.localeCompare(a.startTime))[0]
      return latest ? tasks.get(latest.taskId)!.projectId : null
    },
    // `baseline` is the patch as the dialog was opened with, same contract as
    // `updateTask`: only fields that differ from it are written, so a note or
    // task reassignment another device made survives an edit to the times.
    // `durationMs` is derived from the two timestamps rather than submitted, so
    // it is compared against what the baseline's timestamps imply — mirrors
    // `duration_of` in the SQL adapter's `updateEntry`.
    async updateEntry(id: string, patch: EntryPatch, baseline: EntryPatch) {
      const e = entries.get(id)
      if (!e || e.deletedAt !== null) throw new Error(`entry ${id} not found`)
      const v = entryEditSchema.parse(patch)
      if (v.taskId && tasks.get(v.taskId)?.deletedAt !== null)
        throw new Error(`task ${v.taskId} not found`)
      if (v.taskId && v.taskId !== e.taskId) assertTracksTime(v.taskId)

      // edited entries are never divided: full wall-clock when finished, 0 while running
      const durationOf = (startTime: string, endTime: string | null): number =>
        endTime ? fullDurationMs(startTime, endTime) : 0

      const taskId = v.taskId ?? e.taskId
      const baselineTaskId = baseline.taskId ?? e.taskId

      let changed = false
      const next: Partial<TimeEntry> = {}
      if (taskId !== baselineTaskId) {
        next.taskId = taskId
        changed = true
      }
      if (v.note !== baseline.note) {
        next.note = v.note
        changed = true
      }
      if (v.startTime !== baseline.startTime) {
        next.startTime = v.startTime
        changed = true
      }
      if (v.endTime !== baseline.endTime) {
        next.endTime = v.endTime
        changed = true
      }
      const durationNext = durationOf(v.startTime, v.endTime)
      const durationBaseline = durationOf(baseline.startTime, baseline.endTime)
      if (durationNext !== durationBaseline) {
        next.durationMs = durationNext
        changed = true
      }

      const updated: TimeEntry = {
        ...e,
        ...next,
        updatedAt: changed ? clock.nowIso() : e.updatedAt,
      }
      entries.set(id, updated)
      return updated
    },
    async deleteEntry(id: string) {
      const e = entries.get(id)
      if (!e) throw new Error(`entry ${id} not found`)
      const now = clock.nowIso()
      entries.set(id, { ...e, deletedAt: now, updatedAt: now })
    },
    /** Test seam: clearing the owner also clears the heartbeat, as on an entry
     *  written before entries had owners. That is what makes it free for
     *  `claimRunningEntry` to adopt (mirrors the SQL adapter: `claimRunningEntry` keys
     *  off `heartbeat_at` being NULL, not `owner_device_id`). Setting a real
     *  owner leaves the heartbeat alone. */
    async setEntryOwner(id: string, owner: string | null) {
      const e = entries.get(id)
      if (!e) throw new Error(`entry ${id} not found`)
      const next = {
        ...e,
        ownerDeviceId: owner,
        heartbeatAt: owner === null ? null : e.heartbeatAt,
      }
      entries.set(id, next)
      return next
    },
    /** Test seam: sets a task's type to any string. */
    async setTaskType(id: string, taskType: string) {
      const t = tasks.get(id)
      if (!t) throw new Error(`task ${id} not found`)
      tasks.set(id, { ...t, taskType })
    },
    /** Test seam: gives a task the number only the server assigns. */
    async setTaskNumber(id: string, number: number) {
      const t = tasks.get(id)
      if (!t) throw new Error(`task ${id} not found`)
      tasks.set(id, { ...t, number })
    },
    /** Test seam: produces a heartbeat no product path writes directly — see
     *  Repository.ts. Lets a test manufacture a silent owner without waiting
     *  out `OWNER_SILENCE_MS`. */
    async setEntryHeartbeat(id: string, heartbeatAt: string) {
      const e = entries.get(id)
      if (!e) throw new Error(`entry ${id} not found`)
      const next = { ...e, heartbeatAt }
      entries.set(id, next)
      return next
    },
    // Mirrors `claimRunningEntry` in the SQL adapter exactly, including its edge cases
    // (already-mine no-op, finished entries refused, staleness measured off
    // `heartbeatAt` alone). Every frontend test runs against this double, so a
    // divergence here hides desktop bugs.
    async claimRunningEntry(id: string, deviceId: string) {
      const e = liveEntry(id)
      if (e.endTime !== null) throw new Error(`entry ${id} is not running`)
      if (e.ownerDeviceId === deviceId) return e
      const silentFor =
        e.heartbeatAt === null
          ? // No heartbeat at all: nothing has ever banked it, so it is free.
            OWNER_SILENCE_MS + 1
          : Date.parse(clock.nowIso()) - Date.parse(e.heartbeatAt)
      if (silentFor < OWNER_SILENCE_MS) {
        throw new Error(`entry ${id} is still being tracked on another device`)
      }
      const now = clock.nowIso()
      const next = { ...e, ownerDeviceId: deviceId, heartbeatAt: now, updatedAt: now }
      entries.set(id, next)
      return next
    },

    // ---- breaks ---- (mirrors src/storage/sql/breaks.ts)
    async startBreak(deviceId: string, note: string) {
      if (runningBreakRow()) throw new Error('a break is already running')
      const now = clock.nowIso()
      const b: Break = {
        id: ids.next(),
        startTime: now,
        endTime: null,
        note,
        ownerDeviceId: deviceId,
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
      }
      breaks.set(b.id, b)
      return b
    },
    async addBreak(deviceId: string, startIso: string, endIso: string, note: string) {
      const next = breakEditSchema.parse({ startTime: startIso, endTime: endIso, note })
      const now = clock.nowIso()
      if (endIso > now) throw new Error('endTime must not be in the future')
      const b: Break = {
        id: ids.next(),
        startTime: next.startTime,
        endTime: next.endTime,
        note: next.note,
        ownerDeviceId: deviceId,
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
      }
      breaks.set(b.id, b)
      return b
    },
    async endBreak(id: string, endIso: string) {
      const b = breaks.get(id)
      if (!b) throw new Error(`break ${id} not found`)
      if (b.endTime !== null) throw new Error(`break ${id} is not running`)
      breakEditSchema.parse({ startTime: b.startTime, endTime: endIso, note: b.note })
      const ended = { ...b, endTime: endIso, updatedAt: clock.nowIso() }
      breaks.set(id, ended)
      return ended
    },
    async updateBreak(id: string, patch: BreakPatch) {
      const next = breakEditSchema.parse(patch)
      if (next.startTime > clock.nowIso()) throw new Error('startTime must not be in the future')
      const b = breaks.get(id)
      if (!b) throw new Error(`break ${id} not found`)
      if (b.endTime !== null && next.endTime === null) {
        throw new Error('a finished break cannot be reopened')
      }
      const edited = { ...b, ...next, updatedAt: clock.nowIso() }
      breaks.set(id, edited)
      return edited
    },
    async deleteBreak(id: string) {
      const b = breaks.get(id)
      if (!b) throw new Error(`break ${id} not found`)
      const now = clock.nowIso()
      breaks.set(id, { ...b, deletedAt: now, updatedAt: now })
    },
    async runningBreak() {
      return runningBreakRow()
    },
    async latestFinishedBreak() {
      return live(breaks.values()).reduce<Break | null>(
        (latest, b) =>
          b.endTime !== null && (latest === null || b.endTime > (latest.endTime ?? ''))
            ? b
            : latest,
        null,
      )
    },
    async listBreaks(fromIso: string, toIso: string) {
      return live(breaks.values())
        .filter((b) => b.startTime < toIso && (b.endTime === null || b.endTime > fromIso))
        .sort((a, b) => a.startTime.localeCompare(b.startTime))
    },

    // ---- working days ---- (mirrors src/storage/sql/workingDays.ts)
    async listWorkingDays() {
      return live(workingDays.values()).sort((a, b) => a.day.localeCompare(b.day))
    },
    async setWorkingDay(day: string, working: boolean, minutes: number | null = null) {
      dayKeySchema.parse(day)
      checkMinutes(working, minutes)
      const now = clock.nowIso()
      const current = workingDays.get(day)
      const next: WorkingDay = current
        ? current.working === working && current.minutes === minutes
          ? current
          : { ...current, working, minutes, updatedAt: now }
        : {
            id: ids.next(),
            day,
            working,
            minutes,
            createdAt: now,
            updatedAt: now,
            deletedAt: null,
          }
      workingDays.set(day, next)
      return next
    },

    // ---- account settings ---- (mirrors src/storage/sql/accountSettings.ts)
    async getAccountSetting<K extends AccountSettingName>(name: K) {
      return (accountSettings.get(name) ?? null) as AccountSettings[K] | null
    },
    async setAccountSetting<K extends AccountSettingName>(name: K, value: AccountSettings[K]) {
      accountSettings.set(name, value)
    },

    // ---- search ----
    async search(query: string) {
      const q = query.trim().toLowerCase()
      if (q === '') return []
      const results: SearchResult[] = []
      for (const c of live(clients.values())) {
        if (c.name.toLowerCase().includes(q)) {
          results.push({ kind: 'client', id: c.id, label: c.name, context: null })
        }
      }
      for (const p of live(projects.values())) {
        if (p.name.toLowerCase().includes(q)) {
          results.push({ kind: 'project', id: p.id, label: p.name, context: null })
        }
      }
      for (const t of live(tasks.values())) {
        if (t.title.toLowerCase().includes(q) || t.notes.toLowerCase().includes(q)) {
          const proj = projects.get(t.projectId)
          results.push({
            kind: 'task',
            id: t.id,
            label: t.title,
            context: proj ? proj.name : null,
          })
        }
      }
      return results
    },

    // ---- maintenance ----
    async wipeAllData() {
      entries.clear()
      tasks.clear()
      projects.clear()
      clients.clear()
      deletedGoalIds.clear() // the goal rows are gone too, tombstones included
      workspaces.clear()
      breaks.clear()
      taskFields.clear()
      agentWork.clear()
      accountSettings.clear()
      dashboardWidgets.clear()
      notes.clear()
    },
    // No schema in the in-memory store, so a "rebuild" is equivalent to a wipe.
    async rebuildDatabase() {
      entries.clear()
      tasks.clear()
      projects.clear()
      clients.clear()
      deletedGoalIds.clear() // the goal rows are gone too, tombstones included
      workspaces.clear()
      breaks.clear()
      taskFields.clear()
      agentWork.clear()
      accountSettings.clear()
      dashboardWidgets.clear()
      notes.clear()
    },

    // The signed-out web demo keeps nothing, so it has nothing to back up and
    // nowhere a restore would last.
    async dumpTables() {
      throw new Error(BACKUP_UNAVAILABLE)
    },
    async restoreTables() {
      throw new Error(BACKUP_UNAVAILABLE)
    },

    // Signed out, nothing syncs: no checkpoint ever asks.
    async dataFingerprint() {
      return null
    },
  }
}
