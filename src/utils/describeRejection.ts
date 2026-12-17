import type { Rejection } from '@/stores/sync'
import { SOURCE_NAME } from '@/integrations/issues/types'
import { agentLabel } from './agentWork'

/** What `describeRejection` needs from the app: translation and formatting. */
export interface DescribeDeps {
  t: (key: string, named?: Record<string, unknown>) => string
  /** A task's title, or null when the task is not on this device. */
  taskTitle: (id: string) => string | null
  /** A tag's name, or null when the tag is not on this device. */
  tagName: (id: string) => string | null
  /** A task field's label, or null when the field is not on this device. */
  fieldLabel: (id: string) => string | null
  /** A clock time, per the user's settings. */
  time: (iso: string) => string
  /** A calendar date, per the user's settings. */
  date: (iso: string) => string
}

type Fields = Record<string, unknown>

/** The i18n key naming a row of each table that has a name to show. */
const NAMED: Record<string, { key: string; field: string }> = {
  tasks: { key: 'sync.rejections.task', field: 'title' },
  projects: { key: 'sync.rejections.project', field: 'name' },
  clients: { key: 'sync.rejections.client', field: 'name' },
  workspaces: { key: 'sync.rejections.workspace', field: 'name' },
  tags: { key: 'sync.rejections.tag', field: 'name' },
  task_fields: { key: 'sync.rejections.taskField', field: 'label' },
  saved_views: { key: 'sync.rejections.savedView', field: 'name' },
  dashboard_widgets: { key: 'sync.rejections.dashboardWidget', field: 'title' },
  notes: { key: 'sync.rejections.note', field: 'title' },
}

/** A JSON object column, or null for anything else — absent, unreadable, or
 *  not an object. */
export function parseObject(json: string | null): Fields | null {
  if (json === null) return null
  try {
    const value: unknown = JSON.parse(json)
    return value !== null && typeof value === 'object' && !Array.isArray(value)
      ? (value as Fields)
      : null
  } catch {
    return null
  }
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null
}

/** "A time entry on “Build login” from 10:00 to 11:30 on 2026-09-28", or null. */
function describeEntry(fields: Fields, deps: DescribeDeps): string | null {
  const start = text(fields.start_time)
  if (!start) return null
  const taskId = text(fields.task_id)
  const title = taskId ? deps.taskTitle(taskId) : null
  const task = title
    ? deps.t('sync.rejections.quoted', { text: title })
    : deps.t('sync.rejections.unknownTask')
  const end = text(fields.end_time)
  const date = deps.date(start)
  return end
    ? deps.t('sync.rejections.entry', { task, start: deps.time(start), end: deps.time(end), date })
    : deps.t('sync.rejections.entryOpen', { task, start: deps.time(start), date })
}

/** "A break from 12:00 to 12:30 on 2026-10-09", or null. */
function describeBreak(fields: Fields, deps: DescribeDeps): string | null {
  const start = text(fields.start_time)
  if (!start) return null
  const end = text(fields.end_time)
  const date = deps.date(start)
  return end
    ? deps.t('sync.rejections.break', { start: deps.time(start), end: deps.time(end), date })
    : deps.t('sync.rejections.breakOpen', { start: deps.time(start), date })
}

/** "Mon, 2026-10-05 as a day off", or null. */
function describeWorkingDay(fields: Fields, deps: DescribeDeps): string | null {
  const day = text(fields.day)
  if (!day || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return null
  // local midnight: a bare "YYYY-MM-DD" reads as UTC, the day before west of it
  const date = deps.date(`${day}T00:00`)
  if (fields.working === 1) return deps.t('sync.rejections.workingDay', { date })
  if (fields.working === 0) return deps.t('sync.rejections.dayOff', { date })
  return deps.t('sync.rejections.workingDayUnknown', { date })
}

/** The task a joined row points at, quoted — or null when it is not here. */
function quotedTask(fields: Fields, deps: DescribeDeps): string | null {
  const taskId = text(fields.task_id)
  const title = taskId ? deps.taskTitle(taskId) : null
  return title ? deps.t('sync.rejections.quoted', { text: title }) : null
}

/** "The link from task “X” to Linear issue ZEI-1", or null. */
function describeLink(fields: Fields, deps: DescribeDeps): string | null {
  const identifier = text(fields.identifier)
  const source = text(fields.source)
  if (!identifier || !source) return null
  const named = { source: SOURCE_NAME[source as keyof typeof SOURCE_NAME] ?? source, identifier }
  const task = quotedTask(fields, deps)
  return task
    ? deps.t('sync.rejections.link', { ...named, task })
    : deps.t('sync.rejections.linkUnknownTask', named)
}

/** "The tag “Y” on task “X”", or what of it is known. */
function describeTaskTag(fields: Fields, deps: DescribeDeps): string {
  const tagId = text(fields.tag_id)
  const name = tagId ? deps.tagName(tagId) : null
  const tag = name ? deps.t('sync.rejections.quoted', { text: name }) : null
  const task = quotedTask(fields, deps)
  if (tag && task) return deps.t('sync.rejections.taskTag', { tag, task })
  if (tag) return deps.t('sync.rejections.taskTagUnknownTask', { tag })
  if (task) return deps.t('sync.rejections.taskTagUnknownTag', { task })
  return deps.t('sync.rejections.taskTagUnknown')
}

/** "The field “Ticket” on task “X”", or what of it is known. */
function describeFieldValue(fields: Fields, deps: DescribeDeps): string {
  const fieldId = text(fields.field_id)
  const label = fieldId ? deps.fieldLabel(fieldId) : null
  const field = label ? deps.t('sync.rejections.quoted', { text: label }) : null
  const task = quotedTask(fields, deps)
  if (field && task) return deps.t('sync.rejections.fieldValue', { field, task })
  if (field) return deps.t('sync.rejections.fieldValueUnknownTask', { field })
  if (task) return deps.t('sync.rejections.fieldValueUnknownField', { task })
  return deps.t('sync.rejections.fieldValueUnknown')
}

/** "Claude Code on 2026-10-30", or null when the row names no agent or day. */
function describeAgentWork(fields: Fields, deps: DescribeDeps): string | null {
  const agent = text(fields.agent)
  const day = text(fields.day)
  if (!agent || !day || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return null
  // local midnight, as for a working day: a bare date reads as UTC
  const date = deps.date(`${day}T00:00`)
  return deps.t('sync.rejections.agentWork', { agent: agentLabel(agent), day: date })
}

/** What the row was, in words — falling back to its table and id. */
function subject(r: Rejection, fields: Fields, deps: DescribeDeps): string {
  if (r.tableName === 'time_entries') {
    const entry = describeEntry(fields, deps)
    if (entry) return entry
  }
  if (r.tableName === 'breaks') {
    const brk = describeBreak(fields, deps)
    if (brk) return brk
  }
  if (r.tableName === 'working_days') {
    const day = describeWorkingDay(fields, deps)
    if (day) return day
  }
  if (r.tableName === 'task_links') {
    const link = describeLink(fields, deps)
    if (link) return link
  }
  if (r.tableName === 'agent_work') {
    const work = describeAgentWork(fields, deps)
    if (work) return work
  }
  if (r.tableName === 'account_settings') {
    const key = text(fields.name) === 'breaks_enabled' ? 'breaksSetting' : 'setting'
    return deps.t(`sync.rejections.${key}`)
  }
  if (r.tableName === 'task_tags') return describeTaskTag(fields, deps)
  if (r.tableName === 'task_field_values') return describeFieldValue(fields, deps)
  const named = NAMED[r.tableName]
  const name = named ? text(fields[named.field]) : null
  if (named && name)
    return deps.t(named.key, { name: deps.t('sync.rejections.quoted', { text: name }) })
  return deps.t('sync.rejections.row', { table: r.tableName, id: r.rowId })
}

/**
 * The app's own reasons for keeping a change here (code 0), as they are stored
 * — in English, by the desktop's sync and the web's alike, and matched by that
 * text elsewhere — mapped to what the reader sees. A server's reason is its
 * own message and is shown as it is.
 */
const LOCAL_REASONS: Record<string, string> = {
  'not uploaded before signing out': 'sync.rejections.reasons.signedOut',
  "not uploaded before resyncing — the server's copy replaces this change":
    'sync.rejections.reasons.resync',
  'not uploaded — kept here': 'sync.rejections.reasons.lostInsert',
  'discarded when rebuilding the database': 'sync.rejections.reasons.rebuild',
  'schema-update': 'sync.rejections.reasons.schemaUpdate',
}

/**
 * The data server's reasons for refusing a change (code 409) that the app can
 * say better, matched on the exact text the server sends
 * (`server/src/task_types.rs`). Any other server reason is shown as sent.
 */
const SERVER_REASONS: Record<string, string> = {
  'the task is a to-do and holds no time': 'sync.rejections.reasons.taskHoldsNoTime',
  "a task's type cannot change": 'sync.rejections.reasons.taskTypeFixed',
}

/** The code of a refusal for the account's plan; its reason is always the same. */
const PLAN_REFUSED = 402

function reasonText(r: Rejection, deps: DescribeDeps): string {
  const key =
    r.code === 0
      ? LOCAL_REASONS[r.reason]
      : r.code === 409
        ? SERVER_REASONS[r.reason]
        : r.code === PLAN_REFUSED
          ? 'sync.rejections.reasons.paidPlan'
          : undefined
  return key ? deps.t(key) : r.reason
}

/** The i18n key saying what happened to the row on this device. */
function outcomeKey(r: Rejection): string {
  // Code 0 is not the server's: the change was kept here when sync stopped
  // (sign-out, resync or rebuild, forced) before it could upload.
  if (r.code === 0) return 'sync.rejections.notUploaded'
  if (r.op === 'DELETE') return 'sync.rejections.restored'
  if (r.op === 'PATCH') return 'sync.rejections.reverted'
  return 'sync.rejections.removed'
}

/**
 * One refused change in plain words: what the row was and what became of it
 * on this device. The local row (as it was when the refusal arrived) wins
 * over the operation's data, which for an edit holds only what changed.
 */
export function describeRejection(r: Rejection, deps: DescribeDeps): string {
  const fields = { ...parseObject(r.data), ...parseObject(r.localRow) }
  return deps.t(outcomeKey(r), { what: subject(r, fields, deps), reason: reasonText(r, deps) })
}

/** Everything about a refused change, as JSON to copy: nothing is lost. */
export function rejectionDetails(r: Rejection): string {
  const column = (json: string | null) => parseObject(json) ?? json
  return JSON.stringify(
    {
      table: r.tableName,
      rowId: r.rowId,
      op: r.op,
      code: r.code,
      reason: r.reason,
      rejectedAt: r.rejectedAt,
      data: column(r.data),
      localRow: column(r.localRow),
    },
    null,
    2,
  )
}
