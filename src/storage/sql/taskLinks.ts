// A task's link to the issue it was created from.

import type { NewTask, Task } from '@/domain/types'
import {
  isIssueStatus,
  newTaskLinkSchema,
  taskLinkDetailsSchema,
  validStatusUpdates,
} from '@/domain/schemas'
import type {
  IssueSource,
  NewTaskLink,
  TaskLink,
  TaskLinkDetails,
  TaskLinkStatusChange,
  TaskLinkStatusUpdate,
} from '../Repository'
import { taskLinkRowId } from '../Repository'
import type { SqlRow } from './executor'
import { exists, first, optStr, str, type SqlContext } from './common'
import { insertTask, validateTask } from './tasks'

function mapTaskLink(row: SqlRow): TaskLink {
  // synced: a newer build may know a category this one does not
  const status = optStr(row, 'status')
  return {
    id: str(row, 'id'),
    taskId: str(row, 'task_id'),
    source: str(row, 'source') as IssueSource,
    externalId: str(row, 'external_id'),
    identifier: optStr(row, 'identifier'),
    url: optStr(row, 'url'),
    linkedAt: str(row, 'linked_at'),
    status: isIssueStatus(status) ? status : null,
    statusName: optStr(row, 'status_name'),
  }
}

const INSERT_LINK = `INSERT INTO task_links
  (id, task_id, source, external_id, identifier, url, linked_at, status, status_name)
  VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)`

/** The order links are listed in: the order they were made. */
const LINK_ORDER = 'ORDER BY linked_at, rowid'

/** SQLite's constraint messages, said in terms of links. A task may hold any
 *  number of issues, and an issue may be linked to several tasks: only the
 *  same issue on the same task (the row id) collides. */
function linkError(err: unknown, taskId: string, issue: string): Error {
  const message = err instanceof Error ? err.message : String(err)
  if (message.includes('UNIQUE') || message.includes('PRIMARY KEY')) {
    return new Error(`task ${taskId} is already linked to ${issue}`)
  }
  if (message.includes('FOREIGN KEY')) return new Error(`task ${taskId} not found`)
  return err instanceof Error ? err : new Error(message)
}

/**
 * Create a task and its issue link in ONE transaction: a failed link must not
 * leave an orphan task behind. Other tasks may hold the issue too; the screen
 * warns about them.
 */
export async function createTaskFromIssue(
  ctx: SqlContext,
  input: NewTask,
  link: NewTaskLink,
): Promise<Task> {
  const t = validateTask(input)
  const l = newTaskLinkSchema.parse(link)
  const issue = l.identifier ?? l.externalId
  return ctx.db.transaction(async (tx) => {
    const task = await insertTask(ctx, tx, t)
    try {
      await tx.run(INSERT_LINK, [
        taskLinkRowId(task.id, l.source, l.externalId),
        task.id,
        l.source,
        l.externalId,
        l.identifier,
        l.url,
        ctx.clock.nowIso(),
        l.status,
        l.statusName,
      ])
    } catch (err) {
      throw linkError(err, task.id, issue)
    }
    return task
  })
}

/**
 * Link a task that already exists — the same row `createTaskFromIssue`
 * writes, made after the fact. A task takes any number of links, and other
 * tasks may hold the issue too.
 */
export async function linkTask(
  ctx: SqlContext,
  taskId: string,
  link: NewTaskLink,
): Promise<TaskLink> {
  const l = newTaskLinkSchema.parse(link)
  return ctx.db.transaction(async (tx) => {
    // Checked here because the foreign key is deferred: inside a transaction
    // it fires only at COMMIT, with SQLite's generic message. Any task row
    // counts, as it does for the foreign key.
    if (!(await exists(tx, 'SELECT 1 FROM tasks WHERE id = ?', [taskId]))) {
      throw new Error(`task ${taskId} not found`)
    }
    const linkedAt = ctx.clock.nowIso()
    const id = taskLinkRowId(taskId, l.source, l.externalId)
    try {
      await tx.run(INSERT_LINK, [
        id,
        taskId,
        l.source,
        l.externalId,
        l.identifier,
        l.url,
        linkedAt,
        l.status,
        l.statusName,
      ])
    } catch (err) {
      throw linkError(err, taskId, l.identifier ?? l.externalId)
    }
    return { id, taskId, ...l, linkedAt }
  })
}

export async function getTaskLink(ctx: SqlContext, taskId: string): Promise<TaskLink | null> {
  const row = await first(ctx.db, `SELECT * FROM task_links WHERE task_id = ? ${LINK_ORDER}`, [
    taskId,
  ])
  return row ? mapTaskLink(row) : null
}

/** Every task's link to one issue. */
const BY_ISSUE = `SELECT * FROM task_links WHERE source = ? AND external_id = ? ${LINK_ORDER}`

/** The issue's first link, in the order they were made. */
export async function getTaskLinkByExternal(
  ctx: SqlContext,
  source: IssueSource,
  externalId: string,
): Promise<TaskLink | null> {
  const row = await first(ctx.db, BY_ISSUE, [source, externalId])
  return row ? mapTaskLink(row) : null
}

export async function listTaskLinks(ctx: SqlContext): Promise<TaskLink[]> {
  return (await ctx.db.all(`SELECT * FROM task_links ${LINK_ORDER}`)).map(mapTaskLink)
}

export async function setTaskLinkDetails(
  ctx: SqlContext,
  source: IssueSource,
  externalId: string,
  details: TaskLinkDetails,
): Promise<TaskLink> {
  const d = taskLinkDetailsSchema.parse(details)
  return ctx.db.transaction(async (tx) => {
    await tx.run(
      'UPDATE task_links SET identifier = ?, url = ? WHERE source = ? AND external_id = ?',
      [d.identifier, d.url, source, externalId],
    )
    const row = await first(tx, BY_ISSUE, [source, externalId])
    if (!row) throw new Error(`no task is linked to ${source} issue ${externalId}`)
    return mapTaskLink(row)
  })
}

export async function setTaskLinkStatuses(
  ctx: SqlContext,
  updates: TaskLinkStatusUpdate[],
): Promise<TaskLinkStatusChange[]> {
  const valid = validStatusUpdates(updates)
  if (valid.length === 0) return []
  return ctx.db.transaction(async (tx) => {
    const changes: TaskLinkStatusChange[] = []
    // the issue's status: every task's link to it follows
    for (const u of valid) {
      for (const row of await tx.all(BY_ISSUE, [u.source, u.externalId])) {
        const before = mapTaskLink(row)
        if (before.status === u.status && before.statusName === u.statusName) continue
        await tx.run('UPDATE task_links SET status = ?, status_name = ? WHERE id = ?', [
          u.status,
          u.statusName,
          before.id,
        ])
        changes.push({
          link: { ...before, status: u.status, statusName: u.statusName },
          previous: { status: before.status, statusName: before.statusName },
        })
      }
    }
    return changes
  })
}
