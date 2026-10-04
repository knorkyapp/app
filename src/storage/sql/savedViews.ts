// Saved report views.

import type { NewSavedView, SavedView } from '@/domain/types'
import { newSavedViewSchema } from '@/domain/schemas'
import type { StoredSavedView } from '../Repository'
import type { SqlRow, SqlTx } from './executor'
import { SetClause, first, num, optStr, str, type SqlContext } from './common'

/**
 * Structural conversion only. `query_json` may have been written by a newer
 * app version or hand-edited in the database file, so a malformed one comes
 * back as `null` rather than throwing out of a list call; the store validates
 * what it gets.
 */
function mapSavedView(row: SqlRow): StoredSavedView {
  let query: unknown = null
  try {
    query = JSON.parse(str(row, 'query_json'))
  } catch {
    query = null
  }
  const groupBy = row.group_by
  return {
    id: str(row, 'id'),
    workspaceId: str(row, 'workspace_id'),
    name: str(row, 'name'),
    query,
    groupBy: typeof groupBy === 'string' ? groupBy.split(',').filter(Boolean) : [],
    mode: row.mode,
    sortOrder: num(row, 'sort_order'),
    createdAt: str(row, 'created_at'),
    updatedAt: str(row, 'updated_at'),
    deletedAt: optStr(row, 'deleted_at'),
  }
}

async function getSavedView(tx: SqlTx, id: string): Promise<StoredSavedView> {
  const row = await first(tx, 'SELECT * FROM saved_views WHERE id = ?', [id])
  if (!row) throw new Error(`saved view ${id} not found`)
  return mapSavedView(row)
}

export async function listSavedViews(ctx: SqlContext): Promise<StoredSavedView[]> {
  const rows = await ctx.db.all(
    'SELECT * FROM saved_views WHERE deleted_at IS NULL ORDER BY sort_order, created_at',
  )
  return rows.map(mapSavedView)
}

export async function createSavedView(
  ctx: SqlContext,
  input: NewSavedView,
): Promise<StoredSavedView> {
  const v = newSavedViewSchema.parse(input)
  return ctx.db.transaction(async (tx) => {
    const id = ctx.ids.next()
    const now = ctx.clock.nowIso()
    await tx.run(
      `INSERT INTO saved_views (id, workspace_id, name, query_json, group_by, mode, sort_order, created_at, updated_at, deleted_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, 0, ?7, ?7, NULL)`,
      [id, v.workspaceId, v.name, JSON.stringify(v.query), v.groupBy.join(','), v.mode, now],
    )
    return getSavedView(tx, id)
  })
}

/**
 * Save the fields the caller actually edited. The query and the grouping are
 * compared in their stored form — a JSON string and a joined string — so a
 * freshly loaded object, never identical to another one, does not count as a
 * change. `workspaceId` is deliberately not written: a view changing
 * workspace is a capability nothing asks for.
 */
export async function updateSavedView(
  ctx: SqlContext,
  v: SavedView,
  baseline: SavedView,
): Promise<StoredSavedView> {
  return ctx.db.transaction(async (tx) => {
    const set = new SetClause()
    set.set('name', v.name, baseline.name)
    set.set('query_json', JSON.stringify(v.query), JSON.stringify(baseline.query))
    set.set('group_by', v.groupBy.join(','), baseline.groupBy.join(','))
    set.set('mode', v.mode, baseline.mode)
    set.set('sort_order', v.sortOrder, baseline.sortOrder)
    if (!set.isEmpty() && (await set.apply(tx, 'saved_views', v.id, ctx.clock.nowIso())) === 0) {
      throw new Error(`saved view ${v.id} not found`)
    }
    return getSavedView(tx, v.id)
  })
}

/** Soft delete, matching every other entity. */
export async function deleteSavedView(ctx: SqlContext, id: string): Promise<void> {
  return ctx.db.transaction(async (tx) => {
    const now = ctx.clock.nowIso()
    const changed = await tx.run(
      'UPDATE saved_views SET deleted_at=?2, updated_at=?2 WHERE deleted_at IS NULL AND id=?1',
      [id, now],
    )
    if (changed === 0) throw new Error(`saved view ${id} not found`)
  })
}
