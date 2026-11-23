// Dashboard widgets for the memory adapter: the same behaviour as
// sql/dashboardWidgets.ts.

import {
  dashboardWidgetPatchSchema,
  newDashboardWidgetSchema,
  parseWidgetLayout,
  parseWidgetSpec,
  type DashboardWidget,
} from '@/domain/dashboardWidgets'
import type { Clock, IdGen, Repository } from './Repository'

type DashboardWidgetMethods = Pick<
  Repository,
  | 'listDashboardWidgets'
  | 'createDashboardWidget'
  | 'updateDashboardWidget'
  | 'deleteDashboardWidget'
>

/** A row as the table holds it: spec and layout as JSON text. */
interface StoredWidget {
  id: string
  title: string
  spec: string
  layout: string
  catalogVersion: number
  createdAt: string
  updatedAt: string
  deletedAt: string | null
}

export interface MemoryDashboardWidgets {
  methods: DashboardWidgetMethods
  clear(): void
}

const toWidget = (w: StoredWidget): DashboardWidget => ({
  id: w.id,
  title: w.title,
  layout: parseWidgetLayout(w.layout),
  catalogVersion: w.catalogVersion,
  spec: parseWidgetSpec(w.spec),
})

const byAge = (a: StoredWidget, b: StoredWidget) =>
  a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id)

export function createMemoryDashboardWidgets(clock: Clock, ids: IdGen): MemoryDashboardWidgets {
  const widgets = new Map<string, StoredWidget>()

  function live(id: string): StoredWidget {
    const w = widgets.get(id)
    if (!w || w.deletedAt !== null) throw new Error(`dashboard widget ${id} not found`)
    return w
  }

  const methods: DashboardWidgetMethods = {
    async listDashboardWidgets() {
      return [...widgets.values()]
        .filter((w) => w.deletedAt === null)
        .sort(byAge)
        .map(toWidget)
    },

    async createDashboardWidget(input) {
      const w = newDashboardWidgetSchema.parse(input)
      const now = clock.nowIso()
      const stored: StoredWidget = {
        id: ids.next(),
        title: w.title,
        spec: w.spec,
        layout: JSON.stringify(w.layout),
        catalogVersion: w.catalogVersion,
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
      }
      widgets.set(stored.id, stored)
      return toWidget(stored)
    },

    async updateDashboardWidget(id, patch) {
      const p = dashboardWidgetPatchSchema.parse(patch)
      const before = live(id)
      const after: StoredWidget = {
        ...before,
        title: p.title ?? before.title,
        spec: p.spec ?? before.spec,
        layout: p.layout === undefined ? before.layout : JSON.stringify(p.layout),
        catalogVersion: p.catalogVersion ?? before.catalogVersion,
      }
      const changed =
        after.title !== before.title ||
        after.spec !== before.spec ||
        after.layout !== before.layout ||
        after.catalogVersion !== before.catalogVersion
      if (!changed) return toWidget(before)
      const written = { ...after, updatedAt: clock.nowIso() }
      widgets.set(id, written)
      return toWidget(written)
    },

    async deleteDashboardWidget(id) {
      const before = live(id)
      const now = clock.nowIso()
      widgets.set(id, { ...before, deletedAt: now, updatedAt: now })
    },
  }

  return { methods, clear: () => widgets.clear() }
}
