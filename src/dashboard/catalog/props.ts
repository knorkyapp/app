import { z } from 'zod'
import { GROUP_DIMENSIONS } from '@/domain/types'

// The props of every dashboard component, as an agent writes them.
//
// Plain structural types only: these schemas are also exported to JSON Schema
// for the server (`widgetSchema.ts`), and refinements or transforms do not
// survive that export. Every object is strict, so a prop the catalog does not
// know is an error the agent can read, not a silently ignored typo.

/** Every range moves with the calendar, so a widget stays current. There are no fixed dates. */
export const RANGE_PRESETS = [
  'today',
  'thisWeek',
  'lastWeek',
  'thisMonth',
  'lastMonth',
  'last30Days',
  'last3Months',
  'last12Months',
  'thisYear',
  'lastYear',
] as const

/** The most a rolling "last n days" range covers: one leap year. */
export const MAX_LAST_DAYS = 366

/** The most a rolling "last n months" range covers: two years. */
export const MAX_LAST_MONTHS = 24

export const rangeSchema = z.union([
  z.enum(RANGE_PRESETS),
  z
    .strictObject({ lastDays: z.number().int().min(1).max(MAX_LAST_DAYS) })
    .describe('The last n days, today included'),
  z
    .strictObject({ lastMonths: z.number().int().min(1).max(MAX_LAST_MONTHS) })
    .describe('The last n calendar months, this month included'),
])

const ids = z.array(z.string().min(1)).max(50)

export const reportSourceSchema = z.strictObject({
  kind: z.literal('report'),
  range: rangeSchema,
  filter: z
    .strictObject({
      clientIds: ids.optional(),
      projectIds: ids.optional(),
      tagIds: ids.optional(),
      billable: z.boolean().optional(),
      hasIssue: z
        .boolean()
        .optional()
        .describe(
          'true: only time on tasks linked to a Linear or GitHub issue; false: only time on tasks linked to none',
        ),
    })
    .optional(),
  /** The first dimension is the axis or the slices, the second the series. */
  // an array, not a union of tuples: a wrong dimension is then reported at
  // its own index, not as "matches neither form"
  groupBy: z.array(z.enum(GROUP_DIMENSIONS)).min(1).max(2),
})

export const MEASURES = ['hours', 'billableHours', 'amount', 'entries'] as const
export const measureSchema = z.enum(MEASURES)

export const chartPropsSchema = z.strictObject({
  kind: z.enum(['bar', 'line', 'area', 'pie']),
  measure: measureSchema,
  source: reportSourceSchema,
  stacked: z.boolean().optional(),
})

export const metricPropsSchema = z.strictObject({
  label: z.string().min(1).max(60),
  measure: measureSchema,
  /** Only the range and filter are read; a metric is one total. */
  source: reportSourceSchema,
  compare: z.literal('previousPeriod').optional(),
})

export const goalCardPropsSchema = z.strictObject({
  clientId: z.string().min(1),
  variant: z.enum(['compact', 'full']),
})

/** The most rows a table lists. */
export const MAX_TABLE_ROWS = 50

export const tablePropsSchema = z.strictObject({
  label: z.string().min(1).max(60),
  measure: measureSchema,
  /** groupBy[0] names the rows; a second dimension is not read. */
  source: reportSourceSchema,
  limit: z.number().int().min(1).max(MAX_TABLE_ROWS),
})

export const rowPropsSchema = z.strictObject({})

export type ReportSource = z.infer<typeof reportSourceSchema>
export type Measure = z.infer<typeof measureSchema>
export type RangeSpec = z.infer<typeof rangeSchema>
export type ChartProps = z.infer<typeof chartPropsSchema>
export type MetricProps = z.infer<typeof metricPropsSchema>
export type GoalCardProps = z.infer<typeof goalCardPropsSchema>
export type TableProps = z.infer<typeof tablePropsSchema>
