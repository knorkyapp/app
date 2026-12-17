// Workspaces: the top of the hierarchy every other row hangs off.

import type { NewWorkspace, Workspace } from '@/domain/types'
import { newWorkspaceSchema } from '@/domain/schemas'
import type { SqlRow, SqlTx } from './executor'
import { SetClause, bool, first, num, optNum, optStr, str, type SqlContext } from './common'

function mapWorkspace(row: SqlRow): Workspace {
  return {
    id: str(row, 'id'),
    name: str(row, 'name'),
    color: str(row, 'color'),
    icon: str(row, 'icon'),
    organizationId: optStr(row, 'organization_id'),
    hourlyRateCents: optNum(row, 'hourly_rate_cents'),
    currency: str(row, 'currency'),
    sortOrder: num(row, 'sort_order'),
    inDailyTotal: bool(row, 'in_daily_total'),
    archived: bool(row, 'archived'),
    createdAt: str(row, 'created_at'),
    updatedAt: str(row, 'updated_at'),
    deletedAt: optStr(row, 'deleted_at'),
  }
}

export async function listWorkspaces(ctx: SqlContext): Promise<Workspace[]> {
  const rows = await ctx.db.all(
    'SELECT * FROM workspaces WHERE deleted_at IS NULL AND archived = 0 ORDER BY sort_order, name',
  )
  return rows.map(mapWorkspace)
}

export async function listAllWorkspaces(ctx: SqlContext): Promise<Workspace[]> {
  const rows = await ctx.db.all(
    'SELECT * FROM workspaces WHERE deleted_at IS NULL ORDER BY sort_order, name',
  )
  return rows.map(mapWorkspace)
}

async function getWorkspace(tx: SqlTx, id: string): Promise<Workspace> {
  const row = await first(tx, 'SELECT * FROM workspaces WHERE id = ?', [id])
  if (!row) throw new Error(`workspace ${id} not found`)
  return mapWorkspace(row)
}

export async function createWorkspace(ctx: SqlContext, input: NewWorkspace): Promise<Workspace> {
  const w = newWorkspaceSchema.parse(input)
  return ctx.db.transaction(async (tx) => {
    const id = ctx.ids.next()
    const now = ctx.clock.nowIso()
    await tx.run(
      `INSERT INTO workspaces (id, name, color, icon, organization_id, hourly_rate_cents, currency, sort_order, in_daily_total, archived, created_at, updated_at, deleted_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, NULL)`,
      [
        id,
        w.name,
        w.color,
        w.icon,
        w.organizationId,
        w.hourlyRateCents,
        w.currency,
        w.sortOrder,
        w.inDailyTotal ? 1 : 0,
        now,
        now,
      ],
    )
    return getWorkspace(tx, id)
  })
}

/**
 * Save the fields the caller actually edited. `baseline` is the workspace as
 * the caller loaded it; anything equal in both is left alone, so a value
 * another device changed in the meantime survives an edit to an unrelated
 * field.
 */
export async function updateWorkspace(
  ctx: SqlContext,
  w: Workspace,
  baseline: Workspace,
): Promise<Workspace> {
  return ctx.db.transaction(async (tx) => {
    const now = ctx.clock.nowIso()
    const set = new SetClause()
    set.set('name', w.name, baseline.name)
    set.set('color', w.color, baseline.color)
    set.set('icon', w.icon, baseline.icon)
    set.set('organization_id', w.organizationId, baseline.organizationId)
    set.set('hourly_rate_cents', w.hourlyRateCents, baseline.hourlyRateCents)
    set.set('currency', w.currency, baseline.currency)
    set.set('sort_order', w.sortOrder, baseline.sortOrder)
    set.set('in_daily_total', w.inDailyTotal, baseline.inDailyTotal)
    set.set('archived', w.archived, baseline.archived)
    if (!set.isEmpty() && (await set.apply(tx, 'workspaces', w.id, now)) === 0) {
      throw new Error(`workspace ${w.id} not found`)
    }
    return getWorkspace(tx, w.id)
  })
}

export async function archiveWorkspace(ctx: SqlContext, id: string): Promise<void> {
  return ctx.db.transaction(async (tx) => {
    const changed = await tx.run('UPDATE workspaces SET archived=1, updated_at=? WHERE id=?', [
      ctx.clock.nowIso(),
      id,
    ])
    if (changed === 0) throw new Error(`workspace ${id} not found`)
  })
}

/** Soft-delete a workspace and cascade down to its clients, projects, notes, tasks and entries. */
export async function deleteWorkspace(ctx: SqlContext, id: string): Promise<void> {
  return ctx.db.transaction(async (tx) => {
    const now = ctx.clock.nowIso()
    await tx.run(
      `UPDATE time_entries SET deleted_at=?1, updated_at=?1
       WHERE deleted_at IS NULL AND task_id IN (
         SELECT t.id FROM tasks t JOIN projects p ON t.project_id = p.id WHERE p.workspace_id = ?2
       )`,
      [now, id],
    )
    await tx.run(
      `UPDATE tasks SET deleted_at=?1, updated_at=?1
       WHERE deleted_at IS NULL AND project_id IN (SELECT id FROM projects WHERE workspace_id = ?2)`,
      [now, id],
    )
    await tx.run(
      'UPDATE notes SET deleted_at=?1, updated_at=?1 WHERE deleted_at IS NULL AND workspace_id = ?2',
      [now, id],
    )
    await tx.run(
      'UPDATE projects SET deleted_at=?1, updated_at=?1 WHERE deleted_at IS NULL AND workspace_id = ?2',
      [now, id],
    )
    await tx.run(
      'UPDATE clients SET deleted_at=?1, updated_at=?1 WHERE deleted_at IS NULL AND workspace_id = ?2',
      [now, id],
    )
    const changed = await tx.run(
      'UPDATE workspaces SET deleted_at=?1, updated_at=?1 WHERE deleted_at IS NULL AND id = ?2',
      [now, id],
    )
    if (changed === 0) throw new Error(`workspace ${id} not found`)
  })
}
