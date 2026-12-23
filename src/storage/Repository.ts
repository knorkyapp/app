import type {
  Break,
  Client,
  ClientUpdate,
  DateRange,
  EntryQuery,
  NewClient,
  NewProject,
  NewSavedView,
  NewTag,
  NewTask,
  NewWorkspace,
  Project,
  SavedView,
  SearchResult,
  Tag,
  AgentAtWork,
  AgentWork,
  TaskField,
  TaskFieldValue,
  NewTaskField,
  Task,
  TaskEdit,
  TaskFilter,
  TimeEntry,
  WorkingDay,
  AccountSettingName,
  AccountSettings,
  Workspace,
} from '@/domain/types'
import type {
  DashboardWidget,
  DashboardWidgetPatch,
  NewDashboardWidget,
} from '@/domain/dashboardWidgets'
import type { NewNote, Note, NotePatch } from '@/domain/notes'
import { uuid } from '@/utils/uuid'
import type { RestoreCounts, TableDump } from './sql/tableDump'
import { clockNowIso } from '@/utils/clock'
import type { SyncedTable } from '@/sync/tables'

/** A summary per synced table, that differs once the table's rows do. */
export type DataFingerprint = Readonly<Record<SyncedTable, string>>

/** One task's tracked time, summed by the database (`taskTimeTotals`). */
export interface TaskTime {
  taskId: string
  /** Its finished entries' time in ms: exact, for a figure rounded once at the end. */
  finishedMs: number
  /** The same in seconds, each entry rounded on its own, as the task clocks count. */
  finishedSeconds: number
  /** Those of the finished entries that started in `today`, in the same seconds. */
  todaySeconds: number
  /** When its latest entry started, a running one included. */
  lastStarted: string
  /** The finished entries written since `writtenSince`. */
  recentIds: string[]
}

/** Injectable seams so adapters are deterministic under test. */
export interface Clock {
  nowIso(): string
}

export interface IdGen {
  next(): string
}

export const systemClock: Clock = {
  nowIso: clockNowIso,
}

export const uuidGen: IdGen = {
  next: () => uuid(),
}

/** Fields an entry edit may change. */
export interface EntryPatch {
  startTime: string
  endTime: string | null
  note: string
  taskId?: string
}

/** Fields a break edit may change. */
export interface BreakPatch {
  startTime: string
  endTime: string | null
  note: string
}

/** A manually created (already finished) time entry. */
export interface NewEntry {
  taskId: string
  startTime: string
  endTime: string
  note?: string
}

export type IssueSource = 'linear' | 'github'

/** A linked issue's state, sorted into the app's own categories so one set
 *  of icons serves every tracker. Linear's workflow-state types map onto it
 *  one to one; GitHub's open/closed/merged/draft are placed in it. */
export type IssueStatus = 'backlog' | 'todo' | 'inProgress' | 'done' | 'canceled'

export interface TaskLink {
  /** The row's id: what sync and the change log know it by. */
  id: string
  taskId: string
  source: IssueSource
  externalId: string
  /** The readable reference (`ENG-214`) and the issue's page: both null while
   *  only the tracker's own id is known (a link imported from a backup). */
  identifier: string | null
  url: string | null
  linkedAt: string
  /** The issue's state when the tracker was last asked, and the tracker's
   *  own name for it (Linear's "In Review", GitHub's "merged"). Both null
   *  until the first status sync. */
  status: IssueStatus | null
  statusName: string | null
}

/** A new link row's id, derived from what it links (see `task_links` in
 *  schema.sql). Links made before a task could hold several kept the older
 *  "task:source": read a link's `id`, never rebuild it. */
export function taskLinkRowId(taskId: string, source: IssueSource, externalId: string): string {
  return `${taskId}:${source}:${externalId}`
}

/** How `stopTimer` ends an entry. */
export interface StopOptions {
  /** when it ended; now when left out */
  endTime?: string
}

/** One issue's state as a tracker reports it, for `setTaskLinkStatuses`. */
export interface TaskLinkStatusUpdate {
  source: IssueSource
  externalId: string
  status: IssueStatus
  statusName: string | null
}

/** A link whose state a status sync changed: the link as it now is, and the
 *  state it had before. */
export interface TaskLinkStatusChange {
  link: TaskLink
  previous: { status: IssueStatus | null; statusName: string | null }
}

/** A link's readable reference and page, once the tracker has told them. */
export interface TaskLinkDetails {
  identifier: string
  url: string
}

/** What a caller supplies; `linkedAt` is stamped by the adapter. The
 *  identifier and url come together, or not at all. */
export interface NewTaskLink {
  source: IssueSource
  externalId: string
  identifier?: string | null
  url?: string | null
  /** the issue's state, when it was looked up before linking */
  status?: IssueStatus | null
  statusName?: string | null
}

/**
 * A saved view as it comes out of storage. `query` is `unknown` on purpose:
 * query_json may have been written by a newer app version or hand-edited in the
 * database file, so it is not a SavedView until the store has validated it.
 */
export interface StoredSavedView extends Omit<SavedView, 'query' | 'groupBy' | 'mode'> {
  query: unknown
  groupBy: string[]
  /** unknown for the same reason as `query`, plus: rows written before saved
   * views carried a mode have none at all. */
  mode: unknown
}

export interface InvoiceExport {
  id: string
  clientId: string
  month: string // "YYYY-MM"
  provider: string // 'lexware'
  externalId: string
  totalCents: number
  currency: string
  createdAt: string
  updatedAt: string
  deletedAt: string | null
}

export interface NewInvoiceExport {
  clientId: string
  month: string
  provider: string
  externalId: string
  totalCents: number
  currency: string
}

export interface Repository {
  // workspaces
  listWorkspaces(): Promise<Workspace[]>
  listAllWorkspaces(): Promise<Workspace[]> // includes archived (excludes soft-deleted)
  createWorkspace(input: NewWorkspace): Promise<Workspace>
  // `baseline` is the row the caller loaded before editing; only fields that
  // differ from it are written, so a value another device changed in the
  // meantime survives an edit to an unrelated field. Pass the loaded row
  // itself, never `workspace` — that finds no differences and writes
  // nothing. Same contract as `updateTask`.
  updateWorkspace(workspace: Workspace, baseline: Workspace): Promise<Workspace>
  archiveWorkspace(id: string): Promise<void>
  deleteWorkspace(id: string): Promise<void> // permanent: cascade soft-delete of clients/projects/tasks/entries

  // clients
  listClients(): Promise<Client[]>
  listAllClients(): Promise<Client[]> // includes archived (excludes soft-deleted)
  createClient(input: NewClient): Promise<Client>
  // `baseline` is the row the caller loaded before editing; only fields that
  // differ from it are written, so a value another device changed in the
  // meantime survives. Pass the loaded row itself, never `client` — that finds
  // no differences and writes nothing. Same contract as `updateTask`.
  updateClient(client: ClientUpdate, baseline: Client): Promise<Client>
  archiveClient(id: string): Promise<void>
  deleteClient(id: string): Promise<void> // permanent: cascade soft-delete of projects/tasks/entries

  // tags
  listTags(): Promise<Tag[]>
  listAllTags(): Promise<Tag[]> // includes archived (excludes soft-deleted)
  createTag(input: NewTag): Promise<Tag>
  // Same baseline contract as `updateTask`: pass the row as loaded, never `tag`.
  updateTag(tag: Tag, baseline: Tag): Promise<Tag>
  archiveTag(id: string): Promise<void>
  // soft delete (the row survives so sync can express it); drops its task_tags rows
  deleteTag(id: string): Promise<void>

  // task fields: the task templates of a workspace, a client or a project, and each task's values
  listAllTaskFields(): Promise<TaskField[]> // not deleted; by workspace, then order
  createTaskField(input: NewTaskField): Promise<TaskField> // after the last field of its place
  // Same baseline contract as `updateTask`. Label and options only: the type is fixed.
  updateTaskField(field: TaskField, baseline: TaskField): Promise<TaskField>
  // swaps with the neighbour in its workspace; nothing at either end
  moveTaskField(id: string, direction: 'up' | 'down'): Promise<void>
  // soft delete; its values stay, unshown
  deleteTaskField(id: string): Promise<void>
  // a task's values; one this version cannot read is left out
  // Agent work is written by the server and only read here: no create or update.
  // The lists leave out a row with no time and no turn yet: a first turn under way.
  listAgentWork(fromDay: string, toDay: string): Promise<AgentWork[]> // not deleted; days inclusive; by day, then agent
  listAgentWorkForTask(taskId: string): Promise<AgentWork[]> // not deleted; any day
  // agents working on a task at `now` (ISO), one per task and agent, the longest-lasting report's
  listAgentsAtWork(now: string): Promise<AgentAtWork[]>
  listTaskFieldValues(taskId: string): Promise<TaskFieldValue[]>
  // `null` or blank text clears the value; setting again revives the same row
  setTaskFieldValue(taskId: string, fieldId: string, value: string | null): Promise<void>
  // the tasks whose text or multi-line field holds `query` (any case); for the task search
  taskIdsWithFieldText(query: string): Promise<string[]>

  // saved views
  listSavedViews(): Promise<StoredSavedView[]>
  createSavedView(input: NewSavedView): Promise<StoredSavedView>
  // Same baseline contract as `updateTask`: pass the view as loaded, never `view`.
  updateSavedView(view: SavedView, baseline: SavedView): Promise<StoredSavedView>
  deleteSavedView(id: string): Promise<void>

  // invoice exports (what has already been billed)
  listInvoiceExports(clientId?: string): Promise<InvoiceExport[]>
  createInvoiceExport(input: NewInvoiceExport): Promise<InvoiceExport>

  // projects
  listProjects(): Promise<Project[]>
  listAllProjects(): Promise<Project[]> // includes archived (excludes soft-deleted)
  createProject(input: NewProject): Promise<Project>
  // Same baseline contract as `updateTask`: pass the project as loaded, never
  // `project` — that finds no differences and writes nothing. `workspaceId` is
  // not diffed on the Rust side (a project cannot change workspace), so it is
  // never part of what this writes either way.
  updateProject(project: Project, baseline: Project): Promise<Project>
  archiveProject(id: string): Promise<void>
  /**
   * The client's no-project project (domain/defaultProject.ts): made with
   * this name and the client's color when missing, brought back when deleted or archived,
   * and otherwise returned untouched — so calling it again writes nothing.
   */
  ensureDefaultProject(input: { clientId: string; name: string }): Promise<Project>

  // tasks
  listTasks(filter?: TaskFilter): Promise<Task[]>
  createTask(input: NewTask): Promise<Task>
  // `baseline` is the row the caller loaded before editing; only fields that
  // differ from it are written, so a value another device changed in the
  // meantime survives. Pass the loaded row itself, never `task` — that finds
  // no differences and writes nothing. The description is written only when the
  // edit names one; its baseline is the text as it was read.
  updateTask(task: TaskEdit, baseline: TaskEdit): Promise<Task>
  // whole batch in one transaction / one IPC round trip; each pair is
  // (edited, as-loaded), same rule as updateTask
  updateTasks(pairs: Array<[TaskEdit, TaskEdit]>): Promise<Task[]>
  setTaskDone(id: string, done: boolean): Promise<Task>
  /** A task's description; '' for none, and for a task that is gone. */
  taskDescription(id: string): Promise<string>
  /** Every description that is not empty, by task id: for an export. */
  listTaskDescriptions(): Promise<Map<string, string>>
  /**
   * Removes a task for good, not soft-deleted: its time entries, tags and
   * issue link go with it. Its subtasks stay, moved up to where it was.
   * Refused while one of its entries is running (on any device: stop it
   * first) and for a task that does not exist. Answers the subtasks, moved.
   */
  deleteTask(id: string): Promise<Task[]>

  // task links (external issue provenance)
  createTaskFromIssue(input: NewTask, link: NewTaskLink): Promise<Task> // one transaction
  linkTask(taskId: string, link: NewTaskLink): Promise<TaskLink> // an existing task, after the fact
  getTaskLink(taskId: string): Promise<TaskLink | null>
  /** The issue's first link; several tasks may hold one issue. */
  getTaskLinkByExternal(source: IssueSource, externalId: string): Promise<TaskLink | null>
  listTaskLinks(): Promise<TaskLink[]>
  /** Fill in the identifier and url of every link to an issue that waited for them. */
  setTaskLinkDetails(
    source: IssueSource,
    externalId: string,
    details: TaskLinkDetails,
  ): Promise<TaskLink>
  /** Store the trackers' states of linked issues, in one transaction, on every
   *  task's link to each issue. Only a link whose state differs is written — an
   *  unchanged one would be a sync upload and a change-log row for nothing — and
   *  an update naming no link is skipped (unlinked meanwhile). Answers the
   *  links that changed. */
  setTaskLinkStatuses(updates: TaskLinkStatusUpdate[]): Promise<TaskLinkStatusChange[]>

  // time entries
  createEntry(input: NewEntry): Promise<TimeEntry> // manual finished entry; does NOT touch a running timer
  // `deviceId` names the owner that will bank this entry's credited duration.
  // Mandatory: every caller has a real device identity to pass (see
  // src/stores/device.ts), and a Repository double that accepted a missing one
  // where the desktop requires it would silently diverge from production.
  startTimer(taskId: string, note: string, deviceId: string): Promise<TimeEntry> // adds a running entry; does NOT stop others
  // No device: stopping is a deliberate act, not a race, so any device may
  // stop any timer (the one cross-device write the design makes on purpose).
  // Stopping clears `ownerDeviceId`/`heartbeatAt`, since a finished entry has
  // no owner. It ends the entry now, or at `endTime` (idle: when the user
  // left). A deleted entry is not found.
  stopTimer(id: string, durationMs: number, options?: StopOptions): Promise<TimeEntry> // close + persist credited duration
  // `deviceId` names the calling device. For a *running* entry only its owner
  // may bank the duration — refused otherwise, message included, by the Rust
  // side (and mirrored here for the memory adapter) — because two devices
  // writing this column from their own clocks would credit more time than
  // elapsed once parallel tracking divides it. A finished entry has no owner
  // and may be corrected by anyone; editing history is not banking.
  setEntryDuration(id: string, durationMs: number, deviceId: string): Promise<TimeEntry>
  getRunningEntries(): Promise<TimeEntry[]> // all open entries, oldest first
  /**
   * Entries for a query. An adapter MAY narrow beyond the date range as an
   * optimisation and MAY return a superset of the matches — it MUST NOT return
   * fewer. `filterEntries` in src/utils/report re-applies the whole query, so a
   * superset is corrected and a subset is silently wrong.
   */
  listEntries(query: EntryQuery): Promise<TimeEntry[]>
  /**
   * Every task's tracked time over all entries ever, summed where they are
   * stored. One read, so the sums and `recentIds` agree. `today` is the local
   * day's range, `writtenSince` how far back an entry's id is of interest.
   */
  taskTimeTotals(today: DateRange, writtenSince: string): Promise<TaskTime[]>
  listEntriesByTask(taskId: string): Promise<TimeEntry[]> // full history of one task, newest first
  /** The project of the entry that started last, running or not; null: no time tracked yet. */
  lastTrackedProjectId(): Promise<string | null>
  // `baseline` is the patch as the dialog was opened with; only fields that
  // differ from it are written, so a note or task reassignment another device
  // made survives an edit to the times. Same contract as `updateTask`.
  updateEntry(id: string, patch: EntryPatch, baseline: EntryPatch): Promise<TimeEntry>
  deleteEntry(id: string): Promise<void>
  /** Take over banking an entry whose owner has gone silent for
   *  `OWNER_SILENCE_MS`, or that nobody owns at all (a running entry predating
   *  ownership, or a build without a device id — `createMemoryAdapter`'s
   *  `setEntryOwner` test seam reproduces the shape). Refused, with the current
   *  entry unchanged, while the owner is still beating — see
   *  `claimRunningEntry` in sql/entries.ts for the exact rule this mirrors on both
   *  adapters. */
  claimRunningEntry(id: string, deviceId: string): Promise<TimeEntry>

  // breaks — their own table, never time entries (see src/stores/breaks.ts)
  startBreak(deviceId: string, note: string): Promise<Break> // running, start = now; refused while one runs
  endBreak(id: string, endIso: string): Promise<Break>
  addBreak(deviceId: string, startIso: string, endIso: string, note: string): Promise<Break> // finished; end may not be in the future
  updateBreak(id: string, patch: BreakPatch): Promise<Break> // start may not be in the future
  deleteBreak(id: string): Promise<void> // soft delete
  runningBreak(): Promise<Break | null>
  latestFinishedBreak(): Promise<Break | null> // the one that ended last
  listBreaks(fromIso: string, toIso: string): Promise<Break[]> // overlapping the range, oldest first

  // working days — the month plan's changed days (see src/stores/workingDays.ts)
  listWorkingDays(): Promise<WorkingDay[]> // one per day, the newest where a day has several, by day
  // day: YYYY-MM-DD, local; minutes: the working day's own time, null to spread the goal over it
  setWorkingDay(day: string, working: boolean, minutes?: number | null): Promise<WorkingDay>

  // account settings — the same on every device (see AccountSettings)
  // null: never written, or not readable
  getAccountSetting<K extends AccountSettingName>(name: K): Promise<AccountSettings[K] | null>
  setAccountSetting<K extends AccountSettingName>(name: K, value: AccountSettings[K]): Promise<void>

  // dashboard widgets — built by the AI chat (src/storage/sql/dashboardWidgets.ts)
  listDashboardWidgets(): Promise<DashboardWidget[]> // not deleted, oldest first
  createDashboardWidget(input: NewDashboardWidget): Promise<DashboardWidget>
  // writes only the fields named that differ from the stored ones; refused for a deleted widget
  updateDashboardWidget(id: string, patch: DashboardWidgetPatch): Promise<DashboardWidget>
  deleteDashboardWidget(id: string): Promise<void> // soft delete

  // notes — of a workspace, a client or a project (src/storage/sql/notes.ts)
  listNotes(): Promise<Note[]> // not deleted; pinned first, then note_date, then created_at, newest first
  // refused: both a client and a project; an encrypted body that is no envelope; a normal
  // text over NOTE_TEXT_MAX_BYTES
  createNote(input: NewNote): Promise<Note>
  // writes only the named fields that differ from the stored ones; the merged result must keep
  // at most one of client and project; refused for a missing or deleted note
  updateNote(id: string, patch: NotePatch): Promise<Note>
  // a new body_rev, body_base = baseRev (the revision the editor loaded, not the stored one);
  // the stored text again writes nothing and returns the stored note
  saveNoteBody(id: string, body: string, baseRev: string): Promise<Note>
  deleteNote(id: string): Promise<void> // soft delete

  // search
  search(query: string): Promise<SearchResult[]>

  // maintenance
  wipeAllData(): Promise<void> // Danger Zone: permanently delete ALL clients/projects/tasks/entries
  /**
   * Dev tool: drop & recreate all tables (repairs schema drift; deletes ALL
   * data). While sync is on, changes waiting to upload refuse it with
   * `PENDING:<n>` unless `force`, which keeps them in the not-saved list.
   */
  rebuildDatabase(force?: boolean): Promise<void>

  // complete backup (src/storage/sql/tableDump.ts)
  /** Every row of every user table, as stored. */
  dumpTables(): Promise<TableDump>
  /**
   * Replaces all data with `dump`, all or nothing. Refused while sync is on
   * (`SYNC_ACTIVE:`), for a backup from a newer version (`NEWER_BACKUP:`) and
   * for rows whose references do not resolve (`BROKEN_REFERENCES:`).
   */
  restoreTables(dump: TableDump): Promise<RestoreCounts>

  /**
   * A summary of the synced data that a running timer's heartbeat leaves
   * unchanged and every other write changes (src/storage/sql/dataFingerprint.ts).
   * `null` where nothing syncs, so nothing can be compared.
   */
  dataFingerprint(): Promise<DataFingerprint | null>
}

/** A row for the `seedAgentWork` test seam (memory adapter and the SQL test
 *  repository): the only writer of agent work in this app. */
export type SeedAgentWork = AgentWork & {
  deletedAt?: string | null
  workingUntil?: string | null
}
