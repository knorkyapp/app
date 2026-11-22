// The dashboard's widgets as the app stores them (`dashboard_widgets`). The
// AI chat writes a widget's spec; the user moves it in the grid. The spec is
// kept as it was written: the widget frame validates it before it renders.

import { z } from 'zod'

/** Where a widget sits in the dashboard grid, in grid cells. */
export interface DashboardWidgetLayout {
  x: number
  y: number
  w: number
  h: number
}

/** One stored widget; the same shape as `Widget` in src/dashboard/widget.ts. */
export interface DashboardWidget {
  id: string
  title: string
  layout: DashboardWidgetLayout
  /** The widget catalog version the spec was written against. */
  catalogVersion: number
  /** Unchecked: whatever was stored, parsed from JSON; null when it is not JSON. */
  spec: unknown
}

export interface NewDashboardWidget {
  title: string
  spec: unknown
  layout: DashboardWidgetLayout
  catalogVersion: number
}

/** The fields to change; the others stay as they are. */
export type DashboardWidgetPatch = Partial<NewDashboardWidget>

export const DASHBOARD_WIDGET_TITLE_MAX = 120

/** A spec longer than this, as JSON, is refused: it would not fit one upload. */
export const DASHBOARD_WIDGET_SPEC_MAX_CHARS = 256 * 1024

/** Where a widget goes whose stored layout cannot be read. */
export const FALLBACK_WIDGET_LAYOUT: DashboardWidgetLayout = { x: 0, y: 0, w: 4, h: 3 }

const cell = z.number().int().nonnegative()
const span = z.number().int().positive()

export const dashboardWidgetLayoutSchema = z.object({ x: cell, y: cell, w: span, h: span })

const title = z
  .string()
  .trim()
  .min(1, 'title is required')
  .max(DASHBOARD_WIDGET_TITLE_MAX, `title is at most ${DASHBOARD_WIDGET_TITLE_MAX} characters`)

const catalogVersion = z.number().int().positive()

/** The spec as the JSON text it is stored as; refused when it is not JSON. */
const specJson = z.unknown().transform((spec, ctx) => {
  let json: string | undefined
  try {
    json = JSON.stringify(spec)
  } catch {
    json = undefined
  }
  if (json === undefined) {
    ctx.addIssue({ code: 'custom', message: 'spec must be JSON' })
    return z.NEVER
  }
  if (json.length > DASHBOARD_WIDGET_SPEC_MAX_CHARS) {
    ctx.addIssue({ code: 'custom', message: 'spec is too large' })
    return z.NEVER
  }
  return json
})

export const newDashboardWidgetSchema = z.object({
  title,
  spec: specJson,
  layout: dashboardWidgetLayoutSchema,
  catalogVersion,
})

export const dashboardWidgetPatchSchema = z.object({
  title: title.optional(),
  spec: specJson.optional(),
  layout: dashboardWidgetLayoutSchema.optional(),
  catalogVersion: catalogVersion.optional(),
})

/** A stored spec, parsed; null when the text is not JSON. */
export function parseWidgetSpec(json: string): unknown {
  try {
    return JSON.parse(json) as unknown
  } catch {
    return null
  }
}

/** A stored layout, parsed; the fallback when it is not one. */
export function parseWidgetLayout(json: string): DashboardWidgetLayout {
  try {
    const parsed = dashboardWidgetLayoutSchema.safeParse(JSON.parse(json))
    return parsed.success ? parsed.data : { ...FALLBACK_WIDGET_LAYOUT }
  } catch {
    return { ...FALLBACK_WIDGET_LAYOUT }
  }
}
