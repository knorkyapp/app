// Tasks and their tag lists.

import type { NewTask, Task, TaskEdit, TaskFilter } from '@/domain/types'
import { z } from 'zod'
import { dueDateSchema, newTaskSchema } from '@/domain/schemas'
import { DEFAULT_TASK_TYPE, tracksTime } from '@/domain/taskTypes'
import { TaskHoldsNoTimeError } from '../taskTypeErrors'
import type { SqlRow, SqlTx, SqlValue } from './executor'
import {
  SetClause,
  bool,
  exists,
  first,
  num,
  optNum,
  optStr,
  pairId,
  sameIdSet,
  str,
  type SqlContext,
} from './common'

/**
 * What `mapTask` reads. Named one by one, for a list to leave the descriptions
 * (`notes`) in the database: only a task's details show one.
 */
const TASK_COLUMNS = [
  'id',
  'project_id',
  'parent_id',
  'title',
  'estimate_minutes',
  'billable',
  'done',
  'task_type',
  'due_date',
  'starred',
  'my_day',
  'number',
  'note_id',
  'sort_order',
  'hourly_rate_cents',
  'created_at',
  'updated_at',
  'deleted_at',
].join(', ')

function mapTask(row: SqlRow): Task {
  return {
    id: str(row, 'id'),
    projectId: str(row, 'project_id'),
    parentId: optStr(row, 'parent_id'),
    title: str(row, 'title'),
    estimateMinutes: optNum(row, 'estimate_minutes'),
    billable: bool(row, 'billable'),
    done: bool(row, 'done'),
    taskType: str(row, 'task_type'),
    dueDate: optStr(row, 'due_date'),
    starred: bool(row, 'starred'),
    myDay: optStr(row, 'my_day'),
    number: optNum(row, 'number'),
    noteId: optStr(row, 'note_id'),
    // task_tags is a separate table: callers fill this in afterwards.
    tagIds: [],
    sortOrder: num(row, 'sort_order'),
    hourlyRateCents: optNum(row, 'hourly_rate_cents'),
    createdAt: str(row, 'created_at'),
    updatedAt: str(row, 'updated_at'),
    deletedAt: optStr(row, 'deleted_at'),
  }
}

export async function taskExists(tx: Pick<SqlTx, 'all'>, id: string): Promise<boolean> {
  return exists(tx, 'SELECT 1 FROM tasks WHERE id = ? AND deleted_at IS NULL', [id])
}

/**
 * Refuse a task that holds no time (a to-do, or a type this app does not
 * know), or that does not exist.
 */
export async function assertTaskTracksTime(tx: Pick<SqlTx, 'all'>, id: string): Promise<void> {
  const row = await first(tx, 'SELECT task_type FROM tasks WHERE id = ? AND deleted_at IS NULL', [
    id,
  ])
  if (!row) throw new Error(`task ${id} not found`)
  if (!tracksTime(str(row, 'task_type'))) throw new TaskHoldsNoTimeError(id)
}

/**
 * Apply the submitted tag list as a difference, not a rewrite. Deleting every
 * row and reinserting is invisible on one device, but once two devices sync it
 * turns a drag-reorder into a delete-and-recreate of every tag on every
 * sibling task — resurrecting tags another device removed.
 */
function replaceTaskTags(tx: SqlTx, taskId: string, tagIds: readonly string[]): Promise<void> {
  return tx.savepoint(async (sp) => {
    const existing = (await sp.all('SELECT tag_id FROM task_tags WHERE task_id = ?', [taskId])).map(
      (r) => str(r, 'tag_id'),
    )
    for (const gone of existing.filter((t) => !tagIds.includes(t))) {
      await sp.run('DELETE FROM task_tags WHERE task_id = ? AND tag_id = ?', [taskId, gone])
    }
    const inserted = new Set<string>()
    for (const added of tagIds.filter((t) => !existing.includes(t))) {
      // A repeated id in one payload would insert the same derived pair id
      // twice and refuse the whole save on the primary key.
      if (inserted.has(added)) continue
      inserted.add(added)
      // Not a tag the database holds as deleted: the tag row survives its own
      // soft delete, so the foreign key alone would let a task point at a tag
      // every list has stopped showing. Phrased as "no tombstone with this id"
      // on purpose: an id with no tag row at all still reaches the INSERT and
      // is refused by the foreign key, so a bogus id remains an error.
      await sp.run(
        `INSERT INTO task_tags (id, task_id, tag_id)
         SELECT ?1, ?2, ?3
         WHERE NOT EXISTS (SELECT 1 FROM tags WHERE id = ?3 AND deleted_at IS NOT NULL)`,
        [pairId(taskId, added), taskId, added],
      )
    }
  })
}

async function taskTagsFor(tx: Pick<SqlTx, 'all'>, taskId: string): Promise<string[]> {
  const rows = await tx.all('SELECT tag_id FROM task_tags WHERE task_id = ? ORDER BY tag_id', [
    taskId,
  ])
  return rows.map((r) => str(r, 'tag_id'))
}

/** task_id -> tag ids, for the whole table. One query beats N per task. */
async function taskTagIndex(tx: Pick<SqlTx, 'all'>): Promise<Map<string, string[]>> {
  const index = new Map<string, string[]>()
  for (const r of await tx.all('SELECT task_id, tag_id FROM task_tags')) {
    const taskId = str(r, 'task_id')
    const list = index.get(taskId)
    if (list) list.push(str(r, 'tag_id'))
    else index.set(taskId, [str(r, 'tag_id')])
  }
  return index
}

export async function listTasks(ctx: SqlContext, filter: TaskFilter = {}): Promise<Task[]> {
  let sql = `SELECT ${TASK_COLUMNS} FROM tasks WHERE deleted_at IS NULL`
  const params: SqlValue[] = []
  if (filter.projectId !== undefined && filter.projectId !== null) {
    sql += ' AND project_id = ?'
    params.push(filter.projectId)
  }
  if (!filter.includeDone) sql += ' AND done = 0'
  // `sort_order` alone is not a total order: two devices creating a task
  // offline in the same project both compute MIN(sort_order) - 1. created_at
  // then id makes the result the same on every device and every refresh.
  sql += ' ORDER BY sort_order, created_at, id'
  const rows = await ctx.db.all(sql, params)
  const tags = await taskTagIndex(ctx.db)
  return rows.map((row) => {
    const task = mapTask(row)
    return { ...task, tagIds: tags.get(task.id) ?? [] }
  })
}

export async function getTask(tx: Pick<SqlTx, 'all'>, id: string): Promise<Task> {
  const row = await first(tx, `SELECT ${TASK_COLUMNS} FROM tasks WHERE id = ?`, [id])
  if (!row) throw new Error(`task ${id} not found`)
  return { ...mapTask(row), tagIds: await taskTagsFor(tx, id) }
}

export async function taskDescription(ctx: SqlContext, id: string): Promise<string> {
  const row = await first(ctx.db, 'SELECT notes FROM tasks WHERE id = ? AND deleted_at IS NULL', [
    id,
  ])
  return row ? str(row, 'notes') : ''
}

export async function listTaskDescriptions(ctx: SqlContext): Promise<Map<string, string>> {
  const rows = await ctx.db.all(
    "SELECT id, notes FROM tasks WHERE deleted_at IS NULL AND notes <> ''",
  )
  return new Map(rows.map((row) => [str(row, 'id'), str(row, 'notes')]))
}

/**
 * Check a new task's input before any transaction opens. `tagIds` is not part
 * of the schema's validated shape; it is carried through as given.
 */
export function validateTask(input: NewTask) {
  return { ...newTaskSchema.parse(input), tagIds: tagIdsSchema.parse(input.tagIds ?? []) }
}

const tagIdsSchema = z.array(z.string().min(1))

/** A new task, validated: what `insertTask` writes. */
export type ValidTask = ReturnType<typeof validateTask>

/** The insert half of `createTask`, for callers already in a transaction. */
export async function insertTask(ctx: SqlContext, tx: SqlTx, t: ValidTask): Promise<Task> {
  if (
    !(await exists(tx, 'SELECT 1 FROM projects WHERE id = ? AND deleted_at IS NULL', [t.projectId]))
  ) {
    throw new Error(`project ${t.projectId} not found`)
  }
  // New tasks land on top: a sort_order below every sibling.
  const sortRow = await first(
    tx,
    'SELECT COALESCE(MIN(sort_order), 1) - 1 AS sort_order FROM tasks WHERE project_id = ?',
    [t.projectId],
  )
  const sortOrder = sortRow ? num(sortRow, 'sort_order') : 0
  // Snapshot the project's or client's current hourly rate, so a later rate
  // change does not retroactively alter this task's earnings. The project's
  // rate wins over the client's. The workspace tier is deliberately not
  // frozen: it is resolved live when neither has a rate. The same row gives
  // the project's default task type, for a task created without one.
  const rateRow = await first(
    tx,
    `SELECT COALESCE(p.hourly_rate_cents, c.hourly_rate_cents) AS rate,
            p.default_task_type AS default_task_type FROM projects p
     LEFT JOIN clients c ON p.client_id = c.id WHERE p.id = ?`,
    [t.projectId],
  )
  const rate = rateRow ? optNum(rateRow, 'rate') : null
  const taskType = t.taskType ?? (rateRow ? str(rateRow, 'default_task_type') : DEFAULT_TASK_TYPE)
  const id = ctx.ids.next()
  const now = ctx.clock.nowIso()
  await tx.savepoint(async (sp) => {
    await sp.run(
      `INSERT INTO tasks (id, project_id, title, estimate_minutes, billable, done, notes, sort_order, hourly_rate_cents, task_type, due_date, created_at, updated_at, deleted_at, note_id)
       VALUES (?1, ?2, ?3, ?4, ?5, 0, ?6, ?7, ?8, ?10, ?11, ?9, ?9, NULL, ?12)`,
      [
        id,
        t.projectId,
        t.title,
        t.estimateMinutes,
        t.billable,
        t.notes,
        sortOrder,
        rate,
        now,
        taskType,
        t.dueDate,
        t.noteId,
      ],
    )
    await replaceTaskTags(sp, id, t.tagIds)
  })
  return getTask(tx, id)
}

export async function createTask(ctx: SqlContext, input: NewTask): Promise<Task> {
  const t = validateTask(input)
  return ctx.db.transaction((tx) => insertTask(ctx, tx, t))
}

/**
 * Save the fields the caller actually edited. `baseline` is the task as the
 * caller loaded it; anything equal in both is left alone, so a value another
 * device changed in the meantime survives.
 *
 * The tag replacement runs in the same savepoint as the row UPDATE — a tag
 * swap that fails partway (a stale tag id) must not leave the task re-tagged
 * with only some of the requested tags.
 */
function saveTask(ctx: SqlContext, tx: SqlTx, t: TaskEdit, baseline: TaskEdit): Promise<Task> {
  return tx.savepoint(async (sp) => {
    const now = ctx.clock.nowIso()
    const set = new SetClause()
    set.set('project_id', t.projectId, baseline.projectId)
    // A number belongs to its project; the server gives a new one there.
    // Cleared whatever the loaded copy held: a number may have synced down
    // since it was loaded.
    if (t.projectId !== baseline.projectId) set.always('number', null)
    set.set('parent_id', t.parentId, baseline.parentId)
    set.set('title', t.title, baseline.title)
    set.set('estimate_minutes', t.estimateMinutes, baseline.estimateMinutes)
    set.set('billable', t.billable, baseline.billable)
    set.set('done', t.done, baseline.done)
    if (t.notes !== undefined) set.set('notes', t.notes, baseline.notes ?? null)
    set.set('sort_order', t.sortOrder, baseline.sortOrder)
    set.set('hourly_rate_cents', t.hourlyRateCents, baseline.hourlyRateCents)
    if (t.dueDate !== baseline.dueDate) {
      set.set('due_date', dueDateSchema.nullable().parse(t.dueDate), baseline.dueDate)
    }
    set.set('starred', t.starred, baseline.starred)
    if (t.myDay !== baseline.myDay) {
      set.set('my_day', dueDateSchema.nullable().parse(t.myDay), baseline.myDay)
    }

    // Skip the tag table entirely when the caller did not touch the list, so
    // an unchanged save writes nothing there either. Order does not count.
    const tagsChanged = !sameIdSet(t.tagIds ?? [], baseline.tagIds ?? [])

    if (!set.isEmpty()) {
      if ((await set.apply(sp, 'tasks', t.id, now)) === 0) {
        throw new Error(`task ${t.id} not found`)
      }
    } else if (tagsChanged) {
      // `task_tags` carries no timestamp of its own, so without this a
      // tag-only edit would leave no evidence anywhere — undetectable by sync,
      // reporting, or the calendar, which all read `tasks.updated_at`.
      const changed = await sp.run(
        'UPDATE tasks SET updated_at=? WHERE id=? AND deleted_at IS NULL',
        [now, t.id],
      )
      if (changed === 0) throw new Error(`task ${t.id} not found`)
    } else if (!(await taskExists(sp, t.id))) {
      // Nothing to write, but a caller saving a task that has since been
      // deleted still deserves the error it would have got.
      throw new Error(`task ${t.id} not found`)
    }
    if (tagsChanged) await replaceTaskTags(sp, t.id, t.tagIds ?? [])
    return getTask(sp, t.id)
  })
}

export async function updateTask(ctx: SqlContext, t: TaskEdit, baseline: TaskEdit): Promise<Task> {
  return ctx.db.transaction((tx) => saveTask(ctx, tx, t, baseline))
}

/**
 * Many task layout writes in ONE transaction. A drag reorder or an ungroup
 * rewrites every sibling row; one transaction per row makes those drags
 * crawl. Each pair is `[edited, asLoaded]`.
 */
export async function updateTasks(
  ctx: SqlContext,
  pairs: ReadonlyArray<readonly [TaskEdit, TaskEdit]>,
): Promise<Task[]> {
  return ctx.db.transaction(async (tx) => {
    const out: Task[] = []
    for (const [next, baseline] of pairs) out.push(await saveTask(ctx, tx, next, baseline))
    return out
  })
}

/** Answers the subtasks, moved up to where the task was. */
export async function deleteTask(ctx: SqlContext, id: string): Promise<Task[]> {
  return ctx.db.transaction(async (tx) => {
    const task = await first(
      tx,
      'SELECT parent_id FROM tasks WHERE id = ? AND deleted_at IS NULL',
      [id],
    )
    if (!task) throw new Error(`task ${id} not found`)
    const running = await exists(
      tx,
      'SELECT 1 FROM time_entries WHERE task_id = ? AND end_time IS NULL AND deleted_at IS NULL',
      [id],
    )
    if (running) throw new Error(`task ${id} has a running timer`)
    const children = await tx.all(
      'SELECT id FROM tasks WHERE parent_id = ? AND deleted_at IS NULL',
      [id],
    )
    // its subtasks move up to where it was, rather than going with it
    await tx.run('UPDATE tasks SET parent_id = ?2, updated_at = ?3 WHERE parent_id = ?1', [
      id,
      optStr(task, 'parent_id'),
      ctx.clock.nowIso(),
    ])
    await tx.run('DELETE FROM time_entries WHERE task_id = ?', [id])
    await tx.run('DELETE FROM task_tags WHERE task_id = ?', [id])
    await tx.run('DELETE FROM task_links WHERE task_id = ?', [id])
    await tx.run('DELETE FROM task_field_values WHERE task_id = ?', [id])
    await tx.run('DELETE FROM agent_work WHERE task_id = ?', [id])
    await tx.run('DELETE FROM tasks WHERE id = ?', [id])
    const moved: Task[] = []
    for (const child of children) moved.push(await getTask(tx, str(child, 'id')))
    return moved
  })
}

export async function setTaskDone(ctx: SqlContext, id: string, done: boolean): Promise<Task> {
  return ctx.db.transaction(async (tx) => {
    const changed = await tx.run(
      'UPDATE tasks SET done=?2, updated_at=?3 WHERE id=?1 AND deleted_at IS NULL',
      [id, done, ctx.clock.nowIso()],
    )
    if (changed === 0) throw new Error(`task ${id} not found`)
    return getTask(tx, id)
  })
}
