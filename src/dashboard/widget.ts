import type { WidgetSpec } from './catalog/validateSpec'

/** The height of one grid row, in pixels. */
export const GRID_ROW_PX = 80

/** Where a widget sits in the dashboard grid, in grid cells. */
export interface WidgetLayout {
  x: number
  y: number
  w: number
  h: number
}

/** One dashboard widget as it is stored: the agent writes `spec`, the user `layout`. */
export interface Widget {
  id: string
  title: string
  layout: WidgetLayout
  /** The catalog version the spec was written against. */
  catalogVersion: number
  /** Unchecked: whatever was stored. The frame validates it before it renders. */
  spec: WidgetSpec | unknown
}
