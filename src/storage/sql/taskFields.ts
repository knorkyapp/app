// Task fields: the task templates of a workspace, a client or a project, and
// each task's values.

import type { NewTaskField, TaskField, TaskFieldValue } from '@/domain/types'
import {
  newTaskFieldSchema,
  taskFieldLabelSchema,
  parseTaskFieldConfig,
  parseTaskFieldValue,
  taskFieldConfigSchema,
  taskFieldTypeSchema,
} from '@/domain/schemas'
import type { SqlRow, SqlTx } from './executor'
import { SetClause, first, num, optStr, pairId, str, type SqlContext } from './common'

/**
 * A field of a type this version does not know (a newer app's) is left out:
 * shown as text, it would take text a newer app cannot read. A config this
 * version cannot read reads as no options, and is not overwritten by that: an
 * edit writes `config` only when the options themselves changed.
 */
function mapField(row: SqlRow): TaskField | null {
  const type = taskFieldTypeSchema.safeParse(str(row, 'type'))
  if (!type.success) return null
  return {
    id: str(row, 'id'),
    workspaceId: str(row, 'workspace_id'),
    clientId: optStr(row, 'client_id'),
    projectId: optStr(row, 'project_id'),
    label: str(row, 'label'),
    type: type.data,
    config: parseTaskFieldConfig(str(row, 'config')) ?? { options: [] },
    sortOrder: num(row, 'sort_order'),
    createdAt: str(row, 'created_at'),
    updatedAt: str(row, 'updated_at'),
    deletedAt: optStr(row, 'deleted_at'),
  }
}

const ORDER = 'ORDER BY workspace_id, sort_order, created_at, id'

async function getField(tx: Pick<SqlTx, 'all'>, id: string): Promise<TaskField> {
  const row = await first(tx, 'SELECT * FROM task_fields WHERE id = ? AND deleted_at IS NULL', [id])
  const field = row ? mapField(row) : null
  if (!field) throw new Error(`task field ${id} not found`)
  return field
}

const mapFields = (rows: SqlRow[]): TaskField[] => rows.flatMap((row) => mapField(row) ?? [])

/**
 * The fields that share a field's place: the same workspace, client and
 * project. Each place numbers its own fields; moving one swaps it with a
 * neighbour of the same place.
 */
const SAME_PLACE = `workspace_id = ? AND client_id IS ? AND project_id IS ? AND deleted_at IS NULL`

export async function listAllTaskFields(ctx: SqlContext): Promise<TaskField[]> {
  const rows = await ctx.db.all(`SELECT * FROM task_fields WHERE deleted_at IS NULL ${ORDER}`)
  return mapFields(rows)
}

export async function createTaskField(ctx: SqlContext, input: NewTaskField): Promise<TaskField> {
  const f = newTaskFieldSchema.parse(input)
  return ctx.db.transaction(async (tx) => {
    const id = ctx.ids.next()
    const now = ctx.clock.nowIso()
    const last = await first(
      tx,
      `SELECT MAX(sort_order) AS top FROM task_fields WHERE ${SAME_PLACE}`,
      [f.workspaceId, f.clientId, f.projectId],
    )
    const top = last?.top
    const sortOrder = typeof top === 'number' ? top + 1 : 0
    await tx.run(
      `INSERT INTO task_fields
         (id, workspace_id, client_id, project_id, label, type, config, sort_order, created_at, updated_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?9)`,
      [
        id,
        f.workspaceId,
        f.clientId,
        f.projectId,
        f.label,
        f.type,
        JSON.stringify(f.config),
        sortOrder,
        now,
      ],
    )
    return getField(tx, id)
  })
}

/** Writes the label and the options the caller changed. The type never changes. */
export async function updateTaskField(
  ctx: SqlContext,
  field: TaskField,
  baseline: TaskField,
): Promise<TaskField> {
  const label = taskFieldLabelSchema.parse(field.label)
  const config = taskFieldConfigSchema.parse(field.config)
  return ctx.db.transaction(async (tx) => {
    await getField(tx, field.id)
    const set = new SetClause()
    set.set('label', label, baseline.label)
    set.set('config', JSON.stringify(config), JSON.stringify(baseline.config))
    if (
      !set.isEmpty() &&
      (await set.apply(tx, 'task_fields', field.id, ctx.clock.nowIso())) === 0
    ) {
      throw new Error(`task field ${field.id} not found`)
    }
    return getField(tx, field.id)
  })
}

/**
 * Swaps a field with its neighbour in its place (see `SAME_PLACE`). The
 * place's fields are numbered 0..n-1 first: two devices adding a field at once can leave two
 * with the same sort order, and a swap between equals would change nothing.
 */
export async function moveTaskField(
  ctx: SqlContext,
  id: string,
  direction: 'up' | 'down',
): Promise<void> {
  return ctx.db.transaction(async (tx) => {
    const field = await getField(tx, id)
    const siblings = mapFields(
      await tx.all(`SELECT * FROM task_fields WHERE ${SAME_PLACE} ${ORDER}`, [
        field.workspaceId,
        field.clientId,
        field.projectId,
      ]),
    )
    const from = siblings.findIndex((f) => f.id === id)
    const to = direction === 'up' ? from - 1 : from + 1
    if (to < 0 || to >= siblings.length) return
    const order = siblings.map((f) => f.id)
    ;[order[from], order[to]] = [order[to], order[from]]
    const now = ctx.clock.nowIso()
    for (const [index, fieldId] of order.entries()) {
      const was = siblings.find((f) => f.id === fieldId)?.sortOrder
      if (was === index) continue
      await tx.run('UPDATE task_fields SET sort_order = ?, updated_at = ? WHERE id = ?', [
        index,
        now,
        fieldId,
      ])
    }
  })
}

/** Soft delete. Its values stay where they are; the app stops showing them. */
export async function deleteTaskField(ctx: SqlContext, id: string): Promise<void> {
  return ctx.db.transaction(async (tx) => {
    const changed = await tx.run(
      'UPDATE task_fields SET deleted_at = ?2, updated_at = ?2 WHERE id = ?1 AND deleted_at IS NULL',
      [id, ctx.clock.nowIso()],
    )
    if (changed === 0) throw new Error(`task field ${id} not found`)
  })
}

/** A task's values. A value this version cannot read is left out, not thrown. */
export async function listTaskFieldValues(
  ctx: SqlContext,
  taskId: string,
): Promise<TaskFieldValue[]> {
  const rows = await ctx.db.all(
    'SELECT * FROM task_field_values WHERE task_id = ? AND deleted_at IS NULL ORDER BY field_id',
    [taskId],
  )
  return rows.flatMap((row) => {
    const value = parseTaskFieldValue(str(row, 'value'))
    if (value === null) return []
    return [
      {
        id: str(row, 'id'),
        taskId: str(row, 'task_id'),
        fieldId: str(row, 'field_id'),
        value,
        updatedAt: str(row, 'updated_at'),
      },
    ]
  })
}

/**
 * Sets one value; `null` or blank text clears it. Clearing removes the row
 * rather than soft-deleting it: the server's "deleting wins" rule never
 * clears a stored `deleted_at`, so a value cleared and set again would stay
 * gone on every other device. The id is derived from the pair, so setting it
 * again writes the same row id, and two devices writing the same field
 * produce an update, never a duplicate. A row written deleted (its task was
 * deleted) is left as it is.
 */
export async function setTaskFieldValue(
  ctx: SqlContext,
  taskId: string,
  fieldId: string,
  value: string | null,
): Promise<void> {
  const id = pairId(taskId, fieldId)
  const now = ctx.clock.nowIso()
  return ctx.db.transaction(async (tx) => {
    if (value === null || value.trim() === '') {
      await tx.run('DELETE FROM task_field_values WHERE id = ? AND deleted_at IS NULL', [id])
      return
    }
    const json = JSON.stringify(value)
    const current = await first(tx, 'SELECT value FROM task_field_values WHERE id = ?', [id])
    if (current?.value === json) return
    await tx.run(
      `INSERT INTO task_field_values (id, task_id, field_id, value, created_at, updated_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?5)
       ON CONFLICT(id) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
         WHERE task_field_values.deleted_at IS NULL`,
      [id, taskId, fieldId, json, now],
    )
  })
}

/**
 * The tasks with a text or multi-line field whose value holds `query`, for
 * the task search. A selection holds an option id, nothing a person types, and
 * a removed field's values are shown nowhere, so neither is searched; nor is
 * the value of a workspace's, client's or project's field on a task that has
 * since moved away from it, which the task no longer shows. Matched
 * here, not in SQL: SQLite's LOWER knows no umlauts, LIKE reads % and _ as
 * wildcards, and the stored value is JSON, not the text itself.
 */
export async function taskIdsWithFieldText(ctx: SqlContext, query: string): Promise<string[]> {
  const q = query.trim().toLowerCase()
  if (!q) return []
  const rows = await ctx.db.all(
    `SELECT v.task_id, v.value FROM task_field_values v
     JOIN task_fields f ON f.id = v.field_id
     JOIN tasks t ON t.id = v.task_id
     JOIN projects p ON p.id = t.project_id
     WHERE v.deleted_at IS NULL AND f.deleted_at IS NULL AND f.type IN ('text', 'textarea')
       AND f.workspace_id = p.workspace_id
       AND (f.project_id IS NULL OR f.project_id = p.id)
       AND (f.client_id IS NULL OR f.client_id IS p.client_id)`,
  )
  const found = rows.filter((r) =>
    (parseTaskFieldValue(str(r, 'value')) ?? '').toLowerCase().includes(q),
  )
  return [...new Set(found.map((r) => str(r, 'task_id')))]
}
