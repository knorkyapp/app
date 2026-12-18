import { z } from 'zod'
import {
  GROUP_DIMENSIONS,
  REPORT_MODES,
  TASK_FIELD_LABEL_MAX,
  TASK_FIELD_TYPES,
  TAX_TYPES,
  type TaskFieldConfig,
} from './types'
import { isDueDate } from '@/utils/dueDate'

const hexColor = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'color must be a #rrggbb hex value')
const isoDateTime = z.iso.datetime({ error: 'must be ISO-8601 UTC' })

export const newWorkspaceSchema = z.object({
  name: z.string().trim().min(1, 'name is required'),
  color: hexColor,
  icon: z.string().trim().max(8).default(''),
  organizationId: z.string().min(1).nullable().default(null),
  hourlyRateCents: z.number().int().nonnegative().nullable().default(null),
  currency: z.string().trim().length(3).default('EUR'),
  sortOrder: z.number().int().nonnegative().default(0),
  inDailyTotal: z.boolean().default(true),
})

export const newClientGoalSchema = z.object({
  // An existing goal sends its id back so the save updates it in place; a
  // brand-new row sends none. See `replaceGoals` in sql/clients.ts.
  //
  // Normalised rather than rejected, because both layers underneath already read
  // an empty id as "brand new" — `submittedId` in sql/clients.ts and `submittedGoalId` in
  // memoryAdapter.ts. Rejecting it here would be a third answer to one input,
  // and would make the same payload throw in memory and succeed on the desktop.
  id: z
    .string()
    .optional()
    .transform((v) => (v ? v : undefined)),
  label: z.string().trim().max(40).default(''),
  minutes: z.number().int().positive(),
})

export const newClientSchema = z.object({
  workspaceId: z.string().min(1),
  name: z.string().trim().min(1, 'name is required'),
  color: hexColor,
  icon: z.string().trim().max(8).default(''),
  hourlyRateCents: z.number().int().nonnegative().nullable().default(null),
  currency: z.string().trim().length(3).default('EUR'),
  lexwareContactId: z.string().min(1).nullable().default(null),
  sevdeskContactId: z.string().min(1).nullable().default(null),
  easybillCustomerId: z.string().min(1).nullable().default(null),
  taxType: z.enum(TAX_TYPES).default('net'),
  taxRatePercentage: z.number().min(0).max(100).default(19),
  goals: z.array(newClientGoalSchema).default([]),
})

export const newProjectSchema = z.object({
  workspaceId: z.string().min(1),
  name: z.string().trim().min(1, 'name is required'),
  color: hexColor,
  clientId: z.string().min(1).nullable().default(null),
  hourlyRateCents: z.number().int().nonnegative().nullable().default(null),
  defaultTaskType: z.enum(['timed', 'todo']).optional(),
})

/** A task's due date: a real day written YYYY-MM-DD. */
export const dueDateSchema = z
  .string()
  .refine(isDueDate, 'due date must be a day written YYYY-MM-DD')

export const newTaskSchema = z.object({
  projectId: z.string().min(1, 'projectId is required'),
  title: z.string().trim().min(1, 'title is required'),
  estimateMinutes: z.number().int().positive().nullable().default(null),
  billable: z.boolean().default(true),
  // Optional so storage can fall back to the project's default type.
  taskType: z.enum(['timed', 'todo']).optional(),
  dueDate: dueDateSchema.nullable().default(null),
  notes: z.string().default(''),
  noteId: z.string().min(1).nullable().default(null),
})

const issueIdentifier = z.string().trim().min(1, 'identifier is required')
// zod's z.url() alone accepts javascript: and other non-http schemes, and
// this value reaches a plain <a :href> in TaskDetails.vue with no CSP to
// fall back on — require https:// explicitly rather than trust the scheme.
const issueUrl = z
  .url({ error: 'url must be absolute' })
  .startsWith('https://', 'url must use https')

/** The app's categories of an issue's state (`IssueStatus`). */
export const ISSUE_STATUSES = ['backlog', 'todo', 'inProgress', 'done', 'canceled'] as const

/** A stored value that may come from another device or a newer build. */
export function isIssueStatus(value: unknown): value is (typeof ISSUE_STATUSES)[number] {
  return typeof value === 'string' && (ISSUE_STATUSES as readonly string[]).includes(value)
}

// A tracker's name for a state, never markup. A workspace may name a column
// anything: a blank one is no name, and an overlong one is cut rather than
// refused — one odd column must not stop every other state from being stored.
const statusName = z
  .string()
  .nullable()
  .transform((v) => v?.trim().slice(0, 100) || null)

export const newTaskLinkSchema = z
  .object({
    source: z.enum(['linear', 'github']),
    externalId: z.string().min(1, 'externalId is required'),
    // Both null while only the tracker's own id is known (a link imported from
    // a backup); filled in together once the tracker is connected.
    identifier: issueIdentifier.nullable().default(null),
    url: issueUrl.nullable().default(null),
    // known when the issue was looked up before linking; else the first sync's
    status: z.enum(ISSUE_STATUSES).nullable().default(null),
    statusName: statusName.default(null),
  })
  .refine((v) => (v.identifier === null) === (v.url === null), {
    message: 'identifier and url come together, or not at all',
  })

export const taskLinkStatusSchema = z.object({
  source: z.enum(['linear', 'github']),
  externalId: z.string().min(1, 'externalId is required'),
  status: z.enum(ISSUE_STATUSES),
  statusName: statusName,
})

/** The updates that are valid, each normalised. One a tracker answered oddly
 *  is dropped by itself: the rest of the batch is still worth storing. */
export function validStatusUpdates(updates: unknown[]): z.infer<typeof taskLinkStatusSchema>[] {
  return updates.flatMap((u) => {
    const parsed = taskLinkStatusSchema.safeParse(u)
    return parsed.success ? [parsed.data] : []
  })
}

/** The details a waiting link is filled in with: both, never one. */
export const taskLinkDetailsSchema = z.object({ identifier: issueIdentifier, url: issueUrl })

export const newEntrySchema = z
  .object({
    taskId: z.string().min(1, 'taskId is required'),
    startTime: isoDateTime,
    endTime: isoDateTime,
    note: z.string().default(''),
  })
  .refine((v) => v.endTime > v.startTime, {
    message: 'endTime must be after startTime',
    path: ['endTime'],
  })

export const entryEditSchema = z
  .object({
    startTime: isoDateTime,
    endTime: isoDateTime.nullable(),
    note: z.string().default(''),
    taskId: z.string().min(1).optional(),
  })
  .refine((v) => v.endTime === null || v.endTime > v.startTime, {
    message: 'endTime must be after startTime',
    path: ['endTime'],
  })

/** The fields a break edit may change. "Not in the future" needs the
 *  adapter's clock, so the adapters check it, not this schema. */
export const breakEditSchema = z
  .object({
    startTime: isoDateTime,
    endTime: isoDateTime.nullable(),
    note: z.string().default(''),
  })
  .refine((v) => v.endTime === null || v.endTime > v.startTime, {
    message: 'endTime must be after startTime',
    path: ['endTime'],
  })

/** A local calendar day, YYYY-MM-DD, that exists (no 2026-02-30). */
export const dayKeySchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'day must be YYYY-MM-DD')
  .refine((v) => {
    const [y, m, d] = v.split('-').map(Number)
    const date = new Date(y, m - 1, d)
    return date.getFullYear() === y && date.getMonth() === m - 1 && date.getDate() === d
  }, 'day must be a real date')

/** A working day's own time in the month plan: whole minutes, within one day. */
export const dayMinutesSchema = z
  .number()
  .int()
  .min(1)
  .max(24 * 60)

export const newTagSchema = z.object({
  workspaceId: z.string().min(1),
  name: z.string().trim().min(1, 'name is required').max(40),
  color: hexColor,
})

export const taskFieldTypeSchema = z.enum(TASK_FIELD_TYPES)

const fieldLabel = z.string().trim().min(1, 'label is required').max(TASK_FIELD_LABEL_MAX)

/** A task field's name, checked on its own when a field is renamed. */
export const taskFieldLabelSchema = fieldLabel

export const taskFieldConfigSchema = z
  .object({
    options: z
      .array(z.object({ id: z.string().min(1), label: fieldLabel }))
      .refine((options) => new Set(options.map((o) => o.id)).size === options.length, {
        message: 'option ids must be unique',
      })
      .default([]),
  })
  .default({ options: [] })

export const newTaskFieldSchema = z
  .object({
    workspaceId: z.string().min(1),
    clientId: z.string().min(1).nullable().default(null),
    projectId: z.string().min(1).nullable().default(null),
    label: fieldLabel,
    type: taskFieldTypeSchema,
    config: taskFieldConfigSchema,
  })
  // A field belongs to one place: its workspace, one client or one project.
  .refine((f) => !(f.clientId && f.projectId), 'a field belongs to a client or a project, not both')

/** A value as v1 stores it: the text, or the option id. */
export const taskFieldValueSchema = z.string()

/** Parses stored JSON against `schema`; null when it is not JSON or does not fit. */
function parseStored<T>(schema: z.ZodType<T>, json: string): T | null {
  let raw: unknown
  try {
    raw = JSON.parse(json)
  } catch {
    return null
  }
  const parsed = schema.safeParse(raw)
  return parsed.success ? parsed.data : null
}

/** A field's stored config, or null when a newer app or a fault wrote something else. */
export const parseTaskFieldConfig = (json: string): TaskFieldConfig | null =>
  parseStored(taskFieldConfigSchema, json)

/** A stored value, or null when it is not one this app version can show. */
export const parseTaskFieldValue = (json: string): string | null =>
  parseStored(taskFieldValueSchema, json)

export const entryQuerySchema = z
  .object({
    from: isoDateTime,
    to: isoDateTime,
    workspaceIds: z.array(z.string().min(1)).default([]),
    clientIds: z.array(z.string().min(1)).default([]),
    projectIds: z.array(z.string().min(1)).default([]),
    taskIds: z.array(z.string().min(1)).default([]),
    tagIds: z.array(z.string().min(1)).default([]),
    billable: z.boolean().optional(),
    text: z.string().default(''),
    includeArchived: z.boolean().default(false),
  })
  // Unknown keys are preserved, not stripped. `saved_views.query_json` is one
  // opaque column, so an older app that opens and saves a view written by a
  // newer one is the only thing standing between a future filter and silent
  // data loss. The report engine ignores what it does not recognise.
  .passthrough()
  .refine((v) => v.to > v.from, {
    message: 'to must be after from',
    path: ['to'],
  })

export const groupDimensionSchema = z.enum(GROUP_DIMENSIONS)

export const savedViewGroupBySchema = z.array(groupDimensionSchema).min(1).max(2)

export const reportModeSchema = z.enum(REPORT_MODES)

export const newSavedViewSchema = z.object({
  workspaceId: z.string().min(1),
  name: z.string().trim().min(1, 'name is required').max(60),
  query: entryQuerySchema,
  groupBy: savedViewGroupBySchema,
  mode: reportModeSchema,
})

export const newInvoiceExportSchema = z.object({
  clientId: z.string().min(1),
  month: z.string().regex(/^\d{4}-\d{2}$/, 'month must be YYYY-MM'),
  provider: z.string().min(1).default('lexware'),
  externalId: z.string().min(1),
  totalCents: z.number().int(),
  currency: z.string().trim().length(3),
})

export type NewWorkspaceInput = z.infer<typeof newWorkspaceSchema>
export type NewClientInput = z.infer<typeof newClientSchema>
export type NewProjectInput = z.infer<typeof newProjectSchema>
export type NewTaskInput = z.infer<typeof newTaskSchema>
export type NewTaskLinkInput = z.infer<typeof newTaskLinkSchema>
export type NewEntryInput = z.infer<typeof newEntrySchema>
export type EntryEditInput = z.infer<typeof entryEditSchema>
