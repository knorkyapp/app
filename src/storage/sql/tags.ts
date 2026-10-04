// Tags.

import type { NewTag, Tag } from '@/domain/types'
import { newTagSchema } from '@/domain/schemas'
import type { SqlRow, SqlTx } from './executor'
import { SetClause, bool, exists, first, optStr, str, type SqlContext } from './common'

function mapTag(row: SqlRow): Tag {
  return {
    id: str(row, 'id'),
    workspaceId: str(row, 'workspace_id'),
    name: str(row, 'name'),
    color: str(row, 'color'),
    archived: bool(row, 'archived'),
    createdAt: str(row, 'created_at'),
    updatedAt: str(row, 'updated_at'),
    deletedAt: optStr(row, 'deleted_at'),
  }
}

/**
 * `deleted_at IS NULL` because deleting a tag is a soft delete: without it,
 * `updateTag` would happily write to a tag every list has stopped showing.
 */
async function getTag(tx: SqlTx, id: string): Promise<Tag> {
  const row = await first(tx, 'SELECT * FROM tags WHERE id = ? AND deleted_at IS NULL', [id])
  if (!row) throw new Error(`tag ${id} not found`)
  return mapTag(row)
}

export async function listTags(ctx: SqlContext): Promise<Tag[]> {
  const rows = await ctx.db.all(
    'SELECT * FROM tags WHERE deleted_at IS NULL AND archived = 0 ORDER BY name',
  )
  return rows.map(mapTag)
}

export async function listAllTags(ctx: SqlContext): Promise<Tag[]> {
  const rows = await ctx.db.all(
    'SELECT * FROM tags WHERE deleted_at IS NULL ORDER BY archived, name',
  )
  return rows.map(mapTag)
}

export async function createTag(ctx: SqlContext, input: NewTag): Promise<Tag> {
  const t = newTagSchema.parse(input)
  return ctx.db.transaction(async (tx) => {
    const id = ctx.ids.next()
    const now = ctx.clock.nowIso()
    await tx.run(
      `INSERT INTO tags (id, workspace_id, name, color, archived, created_at, updated_at, deleted_at)
       VALUES (?1, ?2, ?3, ?4, 0, ?5, ?5, NULL)`,
      [id, t.workspaceId, t.name, t.color, now],
    )
    return getTag(tx, id)
  })
}

/**
 * Save the fields the caller actually edited. A soft-deleted tag is not there
 * to be renamed: checked up front, because `SetClause.apply`'s plain
 * `WHERE id = ?` would otherwise write to the tombstone and bump `updated_at`
 * before the caller is told the tag does not exist — a change "the later
 * arrival wins" would carry.
 */
export async function updateTag(ctx: SqlContext, t: Tag, baseline: Tag): Promise<Tag> {
  return ctx.db.transaction(async (tx) => {
    if (!(await exists(tx, 'SELECT 1 FROM tags WHERE id = ? AND deleted_at IS NULL', [t.id]))) {
      throw new Error(`tag ${t.id} not found`)
    }
    const now = ctx.clock.nowIso()
    const set = new SetClause()
    set.set('name', t.name, baseline.name)
    set.set('color', t.color, baseline.color)
    set.set('archived', t.archived, baseline.archived)
    if (!set.isEmpty() && (await set.apply(tx, 'tags', t.id, now)) === 0) {
      throw new Error(`tag ${t.id} not found`)
    }
    return getTag(tx, t.id)
  })
}

/** Same filter, and for the same reason, as `updateTag`. */
export async function archiveTag(ctx: SqlContext, id: string): Promise<void> {
  return ctx.db.transaction(async (tx) => {
    const changed = await tx.run(
      'UPDATE tags SET archived=1, updated_at=?2 WHERE id=?1 AND deleted_at IS NULL',
      [id, ctx.clock.nowIso()],
    )
    if (changed === 0) throw new Error(`tag ${id} not found`)
  })
}

/**
 * Soft delete, like every other entity. The `task_tags` rows must be removed
 * explicitly: the foreign key's `ON DELETE CASCADE` never fires, because the
 * tag row stays. Both statements run in one transaction so a task can never
 * be left pointing at a tag the lists no longer show.
 */
export async function deleteTag(ctx: SqlContext, id: string): Promise<void> {
  return ctx.db.transaction(async (tx) => {
    const changed = await tx.run(
      'UPDATE tags SET deleted_at=?2, updated_at=?2 WHERE id=?1 AND deleted_at IS NULL',
      [id, ctx.clock.nowIso()],
    )
    if (changed === 0) throw new Error(`tag ${id} not found`)
    await tx.run('DELETE FROM task_tags WHERE tag_id = ?', [id])
  })
}
