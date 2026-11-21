import { z } from 'zod'
import { GROUP_DIMENSIONS } from '@/domain/types'

// The props of every dashboard component, as an agent writes them.
//
// Plain structural types only: these schemas are also exported to JSON Schema
// for the server (`widgetSchema.ts`), and refinements or transforms do not
// survive that export. Every object is strict, so a prop the catalog does not
// know is an error the agent can read, not a silently ignored typo.

/** Relative ranges keep a widget current; an absolute one is for a fixed period. */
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

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'a day as YYYY-MM-DD')

export const rangeSchema = z.union([
  z.enum(RANGE_PRESETS),
  z.strictObject({ from: day, to: day }).describe('Both days inclusive'),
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

export const rowPropsSchema = z.strictObject({})

export type ReportSource = z.infer<typeof reportSourceSchema>
export type Measure = z.infer<typeof measureSchema>
export type RangeSpec = z.infer<typeof rangeSchema>
export type ChartProps = z.infer<typeof chartPropsSchema>
export type MetricProps = z.infer<typeof metricPropsSchema>
export type GoalCardProps = z.infer<typeof goalCardPropsSchema>
