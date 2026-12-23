// Entities (rows as the app sees them; camelCase, ISO-8601 UTC timestamps).
import type { TaskGrouping, TaskSort } from '@/utils/taskOrder'
import type { TaskType } from './taskTypes'

export interface Workspace {
  id: string
  name: string
  color: string
  icon: string
  organizationId: string | null
  hourlyRateCents: number | null
  currency: string
  sortOrder: number
  /** Whether its work counts in the title bar's day total. */
  inDailyTotal: boolean
  archived: boolean
  createdAt: string
  updatedAt: string
  deletedAt: string | null
}

/** One work-hour target for a client. Monthly minutes; the UI shows hours. */
export interface ClientGoal {
  id: string
  clientId: string
  /** User-facing name. May be empty — the UI falls back to "Goal {n}". */
  label: string
  /** Monthly target, in minutes. Always > 0. */
  minutes: number
}

/**
 * What a form submits. `id` is absent for a goal the user has just added —
 * the repository assigns one. An existing goal sends its id back so the save
 * updates it in place instead of recreating it.
 */
export type NewClientGoal = Omit<ClientGoal, 'id' | 'clientId'> & { id?: string }

/**
 * The tax treatments the app offers. Lexware's own list is longer
 * (intraCommunitySupply, constructionService13b, …); anything beyond these
 * three is adjusted in the Lexware draft, which is why the draft exists.
 */
export const TAX_TYPES = ['net', 'gross', 'vatfree'] as const
export type TaxType = (typeof TAX_TYPES)[number]

export interface Client {
  id: string
  workspaceId: string
  name: string
  color: string
  icon: string // short prefix shown before the name (a character or emoji)
  hourlyRateCents: number | null
  currency: string
  /** The Lexware Office contact this client invoices as, or null when unlinked. */
  lexwareContactId: string | null
  /** The client's contact in sevDesk; null: not linked. */
  sevdeskContactId: string | null
  /** The client's customer in easybill; null: not linked. */
  easybillCustomerId: string | null
  taxType: TaxType
  /** 0..100. Forced to 0 on export when `taxType` is 'vatfree'. */
  taxRatePercentage: number
  /** Work-hour targets, always sorted ascending by `minutes`. */
  goals: ClientGoal[]
  archived: boolean
  createdAt: string
  updatedAt: string
  deletedAt: string | null
}

export interface Project {
  id: string
  workspaceId: string
  clientId: string | null
  name: string
  color: string
  hourlyRateCents: number | null
  /** The type new tasks in this project start with. A string: a newer app may sync a type this one does not know. */
  defaultTaskType: string
  archived: boolean
  createdAt: string
  updatedAt: string
  deletedAt: string | null
}

export interface Task {
  id: string
  projectId: string
  /** Grouping: id of the task this one is nested under, or null for a top-level task. */
  parentId: string | null
  title: string
  estimateMinutes: number | null
  billable: boolean
  done: boolean
  /** 'timed' or 'todo', fixed at creation. A string: see `tracksTime` for unknown values. */
  taskType: string
  /** The day it is due, YYYY-MM-DD in the user's own calendar; null without one. */
  dueDate: string | null
  /** Marked important: it shows under Important on the My Day page. */
  starred: boolean
  /**
   * The day it was picked for My Day, YYYY-MM-DD in the user's own calendar;
   * null when never picked or taken off. On My Day while this is today.
   */
  myDay: string | null
  /**
   * The short number within its project (#12), assigned by the server only.
   * Null or absent until the server has given one (never on a signed-out
   * device); cleared when the task moves to another project.
   */
  number?: number | null
  /**
   * The note this to-do was made from (a line of it), or null. Only a link:
   * the task outlives its note, so the note may be gone. Optional so a task
   * built without one needs no extra field; never in a share link, an export
   * or the MCP tools' output.
   */
  noteId?: string | null
  /**
   * Tag ids carried by this task. Entries inherit them.
   *
   * Diffed against the baseline on update, not replaced wholesale: a save that
   * did not touch the list leaves it alone entirely, and one that did adds and
   * removes only the ids that differ. Order does not count as a change.
   */
  tagIds: string[]
  sortOrder: number
  hourlyRateCents: number | null // rate snapshotted at creation (frozen vs. later client changes)
  createdAt: string
  updatedAt: string
  deletedAt: string | null
}

/**
 * A task with its description (Markdown), for an edit that may change it. Every
 * list of tasks leaves the text out, as only a task's details show it: read it
 * with `taskDescription`.
 */
export type TaskEdit = Task & { notes?: string }

export interface TimeEntry {
  id: string
  taskId: string
  note: string
  startTime: string
  endTime: string | null
  /** Credited duration in ms. Equals endTime−startTime unless divided by parallel tracking. */
  durationMs: number
  createdAt: string
  updatedAt: string
  deletedAt: string | null
  /** The device banking this entry's credited duration; null for an entry that
   *  was never running (e.g. a manually typed, already-finished entry). */
  ownerDeviceId: string | null
  /** When the owner last banked. Null alongside ownerDeviceId: null. */
  heartbeatAt: string | null
}

/**
 * Work a coding agent (Claude Code, Codex, ...) did in one session on one day:
 * its time and tokens. Never the person's working time, so no sum of work
 * time includes it.
 */
export interface AgentWork {
  id: string
  /** Which agent: 'claude-code', 'codex', ... */
  agent: string
  sessionId: string
  /** Local calendar day, YYYY-MM-DD. */
  day: string
  taskId: string | null
  projectId: string | null
  model: string
  startedAt: string
  lastAt: string
  workMs: number
  turns: number
  inputTokens: number
  outputTokens: number
  cacheReadTokens: number
  cacheWriteTokens: number
}

/** A coding agent at work on a task right now, as its last report said. */
export interface AgentAtWork {
  taskId: string
  agent: string
  /** Until when that counts, unless a later report says otherwise. */
  workingUntil: string
}

/**
 * A break: time the person tracked as not working. Its own table, never a
 * time entry, so no sum of work time can include it. No task, no workspace:
 * a break belongs to the person. Length is always end − start.
 */
/**
 * A day of the month plan the user changed: whether it is a working day, and
 * how long the user wants to work on it. A day with no such record is one if
 * it falls Monday to Friday.
 */
export interface WorkingDay {
  id: string
  /** local date, YYYY-MM-DD */
  day: string
  working: boolean
  /** The time the user set for this working day; null: the plan spreads the
   *  month's goal over it like over any other working day. */
  minutes: number | null
  createdAt: string
  updatedAt: string
  deletedAt: string | null
}

/**
 * Settings that belong to the account rather than to one device: every
 * device and the server read the same value. Stored as JSON, by name.
 */
export interface AccountSettings {
  /** Breaks are tracked: the app shows the coffee cup, and the AI assistant
   *  and the API may start a break. Off when never set. */
  breaks_enabled: boolean
  /** How the task lists are sorted. Own order when never set. */
  task_sort: TaskSort
  /** Which headings the open task lists show. Last worked when never set. */
  task_grouping: TaskGrouping
  /** The dashboard widgets shown at the top of every client's page, in
   *  order; only the first shows for now. The goal card when empty. */
  client_slot_widgets: string[]
  /** My Day is offered: its link, its shortcut and the sun on tasks. On when never set. */
  show_my_day: boolean
  /** The sidebar links to the dashboard. On when never set. */
  show_dashboard: boolean
}

export type AccountSettingName = keyof AccountSettings

export interface Break {
  id: string
  startTime: string
  /** null while the break is running */
  endTime: string | null
  note: string
  /** The device that started it; ending it there resumes that device's tasks. */
  ownerDeviceId: string | null
  createdAt: string
  updatedAt: string
  deletedAt: string | null
}

// Input DTOs (what callers pass when creating/updating).

export interface NewWorkspace {
  name: string
  color: string
  icon?: string
  organizationId?: string | null
  hourlyRateCents?: number | null
  currency?: string
  sortOrder?: number
  inDailyTotal?: boolean
}

export interface NewClient {
  workspaceId: string
  name: string
  color: string
  icon?: string
  hourlyRateCents?: number | null
  currency?: string
  lexwareContactId?: string | null
  sevdeskContactId?: string | null
  easybillCustomerId?: string | null
  taxType?: TaxType
  taxRatePercentage?: number
  goals?: NewClientGoal[]
}

/**
 * A client as accepted on write. A goal that carries an id is updated in place;
 * one without is inserted, and one the submission omits is soft-deleted. That is
 * what lets a caller pass a client straight back in unchanged without its goals
 * being recreated under new ids on every save, which would double a client's
 * goals once two devices synced.
 */
export type ClientUpdate = Omit<Client, 'goals'> & { goals: NewClientGoal[] }

export interface NewProject {
  workspaceId: string
  name: string
  color: string
  clientId?: string | null
  hourlyRateCents?: number | null
  defaultTaskType?: TaskType
}

export interface NewTask {
  projectId: string
  title: string
  estimateMinutes?: number | null
  billable?: boolean
  /** Left out, the project's default type applies. */
  taskType?: TaskType
  /** YYYY-MM-DD; left out, no due date. */
  dueDate?: string | null
  notes?: string
  tagIds?: string[]
  /** The note the task is made from; left out, none. */
  noteId?: string | null
}

// Filters & query inputs.

export interface DateRange {
  /** inclusive ISO-8601 UTC */
  from: string
  /** exclusive ISO-8601 UTC */
  to: string
}

export interface TaskFilter {
  projectId?: string
  includeDone?: boolean
}

// Query results.

export type SearchKind = 'client' | 'project' | 'task'

export interface SearchResult {
  kind: SearchKind
  id: string
  label: string
  /** A task's project name. Null otherwise: what kind of thing it is, the
   *  screen says, in the reader's language. */
  context: string | null
}

export interface Tag {
  id: string
  workspaceId: string
  name: string
  color: string
  archived: boolean
  createdAt: string
  updatedAt: string
  deletedAt: string | null
}

export interface NewTag {
  workspaceId: string
  name: string
  color: string
}

/** What a task field holds. Number, date, checkbox and multi-select come later. */
export const TASK_FIELD_TYPES = ['text', 'textarea', 'select'] as const
export type TaskFieldType = (typeof TASK_FIELD_TYPES)[number]

/** The most characters a task field's name, or an option's, may have. */
export const TASK_FIELD_LABEL_MAX = 60

/** One choice of a selection field. Values store the id, so a rename keeps them. */
export interface TaskFieldOption {
  id: string
  label: string
}

/** A field's settings, stored as JSON. `options` is empty for the text types. */
export interface TaskFieldConfig {
  options: TaskFieldOption[]
}

/**
 * A field tasks show in their details: a task template. A workspace's field
 * (no client, no project) shows on every task in the workspace, a client's on
 * the tasks of that client's projects, a project's on that project's tasks.
 */
export interface TaskField {
  id: string
  workspaceId: string
  /** set: only the tasks of this client's projects show the field */
  clientId: string | null
  /** set: only this project's tasks show the field */
  projectId: string | null
  label: string
  /** fixed once created */
  type: TaskFieldType
  config: TaskFieldConfig
  sortOrder: number
  createdAt: string
  updatedAt: string
  deletedAt: string | null
}

export interface NewTaskField {
  workspaceId: string
  clientId?: string | null
  projectId?: string | null
  label: string
  type: TaskFieldType
  config?: TaskFieldConfig
}

/** One task's value for one field: the text, or a selection's option id. */
export interface TaskFieldValue {
  /** `${taskId}:${fieldId}` */
  id: string
  taskId: string
  fieldId: string
  value: string
  updatedAt: string
}

/**
 * Which entries a report covers.
 *
 * Every field beyond the inherited range is optional, so an existing
 * `listEntries(range)` caller satisfies this type unchanged.
 *
 * Adapters MAY push any subset of this down to their storage as an
 * optimisation, and MAY return a superset of the matching rows. They MUST NOT
 * return fewer — `filterEntries` re-applies the whole query regardless, so a
 * superset is corrected and a subset is silently wrong.
 */
export interface EntryQuery extends DateRange {
  workspaceIds?: string[]
  clientIds?: string[]
  projectIds?: string[]
  taskIds?: string[]
  tagIds?: string[]
  /** true = billable only, false = non-billable only, omitted = both. */
  billable?: boolean
  /** Case-insensitive substring over the entry note and the task title. */
  text?: string
  /** Include entries whose client or project is archived. Default false. */
  includeArchived?: boolean
}

export const GROUP_DIMENSIONS = [
  'client',
  'project',
  'task',
  'tag',
  'date',
  'week',
  'month',
] as const
export type GroupDimension = (typeof GROUP_DIMENSIONS)[number]

/** Overview shows grouped totals; detailed shows the flat per-entry list. */
export const REPORT_MODES = ['overview', 'detailed'] as const
export type ReportMode = (typeof REPORT_MODES)[number]

export interface SavedView {
  id: string
  workspaceId: string
  name: string
  query: EntryQuery
  /** One or two dimensions; the second nests inside the first. */
  groupBy: GroupDimension[]
  /**
   * Overview or detailed. Part of the view because a view is opened from
   * places that have no report on screen to inherit a mode from (the sidebar),
   * where "keep the current mode" has no meaning.
   */
  mode: ReportMode
  sortOrder: number
  createdAt: string
  updatedAt: string
  deletedAt: string | null
}

export interface NewSavedView {
  workspaceId: string
  name: string
  query: EntryQuery
  groupBy: GroupDimension[]
  mode: ReportMode
}
