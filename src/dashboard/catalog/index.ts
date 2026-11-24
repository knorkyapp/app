import { defineCatalog } from '@json-render/core'
import { schema } from '@json-render/vue/schema'
import type { z } from 'zod'
import {
  chartPropsSchema,
  goalCardPropsSchema,
  metricPropsSchema,
  rowPropsSchema,
  tablePropsSchema,
} from './props'

/**
 * Raised on every change that adds a component or a prop. Never for a change
 * that would make a stored widget invalid: the catalog only grows, the way the
 * synced columns do (docs/sync.md, "Version skew").
 */
export const CATALOG_VERSION = 2

interface ComponentRule {
  props: z.ZodType
  description: string
  /** How many children the element may have; leaves have none. */
  children: { min: number; max: number }
  /** App cards wrap a screen of the app and come first in the agent's list. */
  kind: 'appCard' | 'building'
}

/** One table for the renderer's catalog, the validator and the schema export. */
export const COMPONENTS = {
  GoalCard: {
    props: goalCardPropsSchema,
    description:
      "A client's monthly work goals: the month against the goal and this week's pace, as the Tasks page shows them.",
    children: { min: 0, max: 0 },
    kind: 'appCard',
  },
  Chart: {
    props: chartPropsSchema,
    description:
      'A bar, line, area or pie chart of tracked time or money. groupBy[0] is the axis (or the slices), groupBy[1] the series.',
    children: { min: 0, max: 0 },
    kind: 'building',
  },
  Metric: {
    props: metricPropsSchema,
    description: 'One number for a range, optionally against the period before it.',
    children: { min: 0, max: 0 },
    kind: 'building',
  },
  Table: {
    props: tablePropsSchema,
    description:
      'A ranked list: the top rows of groupBy[0] by the measure, largest first (oldest first for date, week and month), with a total.',
    children: { min: 0, max: 0 },
    kind: 'building',
  },
  Row: {
    props: rowPropsSchema,
    description: 'Places two to four elements side by side.',
    children: { min: 2, max: 4 },
    kind: 'building',
  },
} satisfies Record<string, ComponentRule>

export type ComponentType = keyof typeof COMPONENTS
export const COMPONENT_TYPES = Object.keys(COMPONENTS) as ComponentType[]

export const catalog = defineCatalog(schema, {
  actions: {},
  components: {
    GoalCard: { props: goalCardPropsSchema, description: COMPONENTS.GoalCard.description },
    Chart: { props: chartPropsSchema, description: COMPONENTS.Chart.description },
    Metric: { props: metricPropsSchema, description: COMPONENTS.Metric.description },
    Table: { props: tablePropsSchema, description: COMPONENTS.Table.description },
    Row: { props: rowPropsSchema, slots: ['default'], description: COMPONENTS.Row.description },
  },
})
