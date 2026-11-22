// The dashboard's widgets. One dashboard per account for now, so a widget
// has no parent; spec and layout are stored as JSON text and handed out
// parsed. Writes go through the local database, so sync uploads them.

import {
  dashboardWidgetPatchSchema,
  newDashboardWidgetSchema,
  parseWidgetLayout,
  parseWidgetSpec,
  type DashboardWidget,
  type DashboardWidgetPatch,
  type NewDashboardWidget,
} from '@/domain/dashboardWidgets'
import type { SqlRow, SqlTx } from './executor'
import { SetClause, first, num, str, type SqlContext } from './common'

function mapWidget(row: SqlRow): DashboardWidget {
  return {
    id: str(row, 'id'),
    title: str(row, 'title'),
    layout: parseWidgetLayout(str(row, 'layout')),
    catalogVersion: num(row, 'catalog_version'),
    spec: parseWidgetSpec(str(row, 'spec')),
  }
}

async function liveRow(tx: Pick<SqlTx, 'all'>, id: string): Promise<SqlRow> {
  const row = await first(
    tx,
    'SELECT * FROM dashboard_widgets WHERE id = ? AND deleted_at IS NULL',
    [id],
  )
  if (!row) throw new Error(`dashboard widget ${id} not found`)
  return row
}

/** The widgets not deleted, oldest first. */
export async function listDashboardWidgets(ctx: SqlContext): Promise<DashboardWidget[]> {
  const rows = await ctx.db.all(
    'SELECT * FROM dashboard_widgets WHERE deleted_at IS NULL ORDER BY created_at, id',
  )
  return rows.map(mapWidget)
}

export async function createDashboardWidget(
  ctx: SqlContext,
  input: NewDashboardWidget,
): Promise<DashboardWidget> {
  const w = newDashboardWidgetSchema.parse(input)
  return ctx.db.transaction(async (tx) => {
    const id = ctx.ids.next()
    await tx.run(
      `INSERT INTO dashboard_widgets (id, title, spec, layout, catalog_version, created_at, updated_at, deleted_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6, NULL)`,
      [id, w.title, w.spec, JSON.stringify(w.layout), w.catalogVersion, ctx.clock.nowIso()],
    )
    return mapWidget(await liveRow(tx, id))
  })
}

/**
 * Writes the fields `patch` names, and only those that differ from what is
 * stored, so moving a widget does not upload its spec again and a patch
 * that changes nothing writes nothing.
 */
export async function updateDashboardWidget(
  ctx: SqlContext,
  id: string,
  patch: DashboardWidgetPatch,
): Promise<DashboardWidget> {
  const p = dashboardWidgetPatchSchema.parse(patch)
  return ctx.db.transaction(async (tx) => {
    const stored = await liveRow(tx, id)
    const set = new SetClause()
    if (p.title !== undefined) set.set('title', p.title, str(stored, 'title'))
    if (p.spec !== undefined) set.set('spec', p.spec, str(stored, 'spec'))
    if (p.layout !== undefined) set.set('layout', JSON.stringify(p.layout), str(stored, 'layout'))
    if (p.catalogVersion !== undefined) {
      set.set('catalog_version', p.catalogVersion, num(stored, 'catalog_version'))
    }
    await set.apply(tx, 'dashboard_widgets', id, ctx.clock.nowIso())
    return mapWidget(await liveRow(tx, id))
  })
}

/** Soft delete, matching every other entity. */
export async function deleteDashboardWidget(ctx: SqlContext, id: string): Promise<void> {
  return ctx.db.transaction(async (tx) => {
    const now = ctx.clock.nowIso()
    const changed = await tx.run(
      'UPDATE dashboard_widgets SET deleted_at = ?2, updated_at = ?2 WHERE id = ?1 AND deleted_at IS NULL',
      [id, now],
    )
    if (changed === 0) throw new Error(`dashboard widget ${id} not found`)
  })
}
