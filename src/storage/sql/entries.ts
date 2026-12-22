// Time entries and the running timer.

import type { DateRange, TimeEntry } from '@/domain/types'
import { entryEditSchema, newEntrySchema } from '@/domain/schemas'
import type { EntryPatch, NewEntry, StopOptions, TaskTime } from '../Repository'
import type { SqlRow, SqlTx } from './executor'
import { SetClause, first, num, optStr, str, type SqlContext } from './common'
import { assertTaskTracksTime, taskExists } from './tasks'

/**
 * How long an owner may be silent before another device may take its running
 * entries over. The heartbeat is 15 s, so this is eight missed beats — long
 * enough that a busy machine or a slow sync is not mistaken for a closed lid.
 */
export const OWNER_SILENCE_MS = 120_000

function mapEntry(row: SqlRow): TimeEntry {
  return {
    id: str(row, 'id'),
    taskId: str(row, 'task_id'),
    note: str(row, 'note'),
    startTime: str(row, 'start_time'),
    endTime: optStr(row, 'end_time'),
    durationMs: num(row, 'duration_ms'),
    createdAt: str(row, 'created_at'),
    updatedAt: str(row, 'updated_at'),
    deletedAt: optStr(row, 'deleted_at'),
    ownerDeviceId: optStr(row, 'owner_device_id'),
    heartbeatAt: optStr(row, 'heartbeat_at'),
  }
}

/** An ISO-8601 timestamp as epoch milliseconds; refuses one that is not. */
function parseMs(iso: string): number {
  const ms = Date.parse(iso)
  if (Number.isNaN(ms)) throw new Error(`invalid timestamp: ${iso}`)
  return ms
}

async function getEntry(tx: Pick<SqlTx, 'all'>, id: string): Promise<TimeEntry> {
  const row = await first(tx, 'SELECT * FROM time_entries WHERE id = ?', [id])
  if (!row) throw new Error(`entry ${id} not found`)
  return mapEntry(row)
}

/** The entry, unless it was deleted: a deleted entry takes no timer write. */
async function getLiveEntry(tx: Pick<SqlTx, 'all'>, id: string): Promise<TimeEntry> {
  const row = await first(tx, 'SELECT * FROM time_entries WHERE id = ? AND deleted_at IS NULL', [
    id,
  ])
  if (!row) throw new Error(`entry ${id} not found`)
  return mapEntry(row)
}

/**
 * Create a manual, already-finished entry. Unlike `startTimer` this does not
 * touch a running timer — it just inserts a closed entry.
 */
export async function createEntry(ctx: SqlContext, input: NewEntry): Promise<TimeEntry> {
  const e = newEntrySchema.parse(input)
  return ctx.db.transaction(async (tx) => {
    await assertTaskTracksTime(tx, e.taskId)
    const id = ctx.ids.next()
    const now = ctx.clock.nowIso()
    const durationMs = Math.max(0, parseMs(e.endTime) - parseMs(e.startTime))
    await tx.run(
      `INSERT INTO time_entries (id, task_id, note, start_time, end_time, duration_ms, created_at, updated_at, deleted_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?7, NULL)`,
      [id, e.taskId, e.note, e.startTime, e.endTime, durationMs, now],
    )
    return getEntry(tx, id)
  })
}

export async function startTimer(
  ctx: SqlContext,
  taskId: string,
  note: string,
  deviceId: string,
): Promise<TimeEntry> {
  return ctx.db.transaction(async (tx) => {
    await assertTaskTracksTime(tx, taskId)
    const now = ctx.clock.nowIso()
    const id = ctx.ids.next()
    await tx.run(
      `INSERT INTO time_entries
       (id, task_id, note, start_time, end_time, duration_ms, created_at, updated_at, deleted_at, owner_device_id, heartbeat_at)
       VALUES (?1, ?2, ?3, ?4, NULL, 0, ?4, ?4, NULL, ?5, ?4)`,
      [id, taskId, note, now, deviceId],
    )
    return getEntry(tx, id)
  })
}

/**
 * Close a running entry at `durationMs`. Any device may stop any timer: this
 * is the one deliberate cross-device write in the design — a user pressing
 * Stop means it. A finished entry has no owner.
 */
export async function stopTimer(
  ctx: SqlContext,
  id: string,
  durationMs: number,
  options: StopOptions = {},
): Promise<TimeEntry> {
  return ctx.db.transaction(async (tx) => {
    const now = ctx.clock.nowIso()
    const endTime = options.endTime ?? now
    parseMs(endTime) // refuses a timestamp that is none
    const changed = await tx.run(
      `UPDATE time_entries SET end_time=?2, duration_ms=?3, updated_at=?4,
       owner_device_id = NULL, heartbeat_at = NULL WHERE id=?1 AND deleted_at IS NULL`,
      [id, endTime, durationMs, now],
    )
    if (changed === 0) throw new Error(`entry ${id} not found`)
    return getEntry(tx, id)
  })
}

/**
 * Bank a running entry's credited duration.
 *
 * Only the owning device may do this for a *running* entry: two devices
 * writing this column from their own clocks credit more time than elapsed
 * once parallel tracking divides it. A finished entry has no owner and may be
 * corrected by anyone — editing history is not banking.
 *
 * A null owner on a running entry is refused too: a permitted write here also
 * refreshes `heartbeat_at`, which would make an unclaimed entry look alive and
 * block the very claim that exists to rescue it. Claim it first.
 */
export async function setEntryDuration(
  ctx: SqlContext,
  id: string,
  durationMs: number,
  deviceId: string,
): Promise<TimeEntry> {
  return ctx.db.transaction(async (tx) => {
    const existing = await getLiveEntry(tx, id)
    if (existing.endTime === null) {
      const owner = existing.ownerDeviceId
      if (owner === null) {
        throw new Error(
          `entry ${id} is running and unclaimed; claim it before banking its duration`,
        )
      }
      if (owner !== deviceId) {
        throw new Error(
          `entry ${id} is running on another device (owner ${owner}); only its owner banks its duration`,
        )
      }
    }
    const now = ctx.clock.nowIso()
    const changed = await tx.run(
      `UPDATE time_entries SET duration_ms=?2, updated_at=?3,
       heartbeat_at = CASE WHEN end_time IS NULL THEN ?3 ELSE heartbeat_at END
       WHERE id=?1`,
      [id, durationMs, now],
    )
    if (changed === 0) throw new Error(`entry ${id} not found`)
    return getEntry(tx, id)
  })
}

/**
 * Take over banking an entry whose owner has gone quiet — a closed laptop
 * lid, a killed process. Refused while the owner is still beating, so two
 * devices cannot trade ownership back and forth every beat.
 */
export async function claimRunningEntry(
  ctx: SqlContext,
  id: string,
  deviceId: string,
): Promise<TimeEntry> {
  return ctx.db.transaction(async (tx) => {
    const existing = await getLiveEntry(tx, id)
    if (existing.endTime !== null) throw new Error(`entry ${id} is not running`)
    if (existing.ownerDeviceId === deviceId) return existing
    const now = ctx.clock.nowIso()
    // No heartbeat at all: nothing has ever banked it, so it is free.
    const silentFor =
      existing.heartbeatAt === null
        ? OWNER_SILENCE_MS + 1
        : parseMs(now) - parseMs(existing.heartbeatAt)
    if (silentFor < OWNER_SILENCE_MS) {
      throw new Error(`entry ${id} is still being tracked on another device`)
    }
    await tx.run(
      'UPDATE time_entries SET owner_device_id=?2, heartbeat_at=?3, updated_at=?3 WHERE id=?1',
      [id, deviceId, now],
    )
    return getEntry(tx, id)
  })
}

/** All open entries, oldest first. */
export async function getRunningEntries(ctx: SqlContext): Promise<TimeEntry[]> {
  const rows = await ctx.db.all(
    'SELECT * FROM time_entries WHERE end_time IS NULL AND deleted_at IS NULL ORDER BY start_time',
  )
  return rows.map(mapEntry)
}

/** The project of the entry that started last, running or not; null: none yet. */
export async function lastTrackedProjectId(ctx: SqlContext): Promise<string | null> {
  const row = await first(
    ctx.db,
    `SELECT t.project_id FROM time_entries e JOIN tasks t ON t.id = e.task_id
     WHERE e.deleted_at IS NULL AND t.deleted_at IS NULL
     ORDER BY e.start_time DESC LIMIT 1`,
  )
  return row ? str(row, 'project_id') : null
}

/**
 * Entries starting in `[from, to)`. Only the date range is pushed down; the
 * rest of a query is re-applied by the report engine, so a wider result is
 * fine (see `listEntries` in Repository.ts).
 */
export async function listEntries(ctx: SqlContext, range: DateRange): Promise<TimeEntry[]> {
  const rows = await ctx.db.all(
    `SELECT * FROM time_entries
     WHERE deleted_at IS NULL AND start_time >= ? AND start_time < ?
     ORDER BY start_time`,
    [range.from, range.to],
  )
  return rows.map(mapEntry)
}

/**
 * Every task's tracked time (see `taskTimeTotals` in Repository.ts). Summed
 * here, not from rows handed over: a few years of entries are tens of
 * thousands of rows, for one line per task.
 */
export async function taskTimeTotals(
  ctx: SqlContext,
  today: DateRange,
  writtenSince: string,
): Promise<TaskTime[]> {
  const rows = await ctx.db.all(
    `SELECT task_id,
       SUM(CASE WHEN end_time IS NOT NULL THEN duration_ms ELSE 0 END) AS finished_ms,
       SUM(CASE WHEN end_time IS NOT NULL THEN CAST((duration_ms + 500) / 1000 AS INTEGER) ELSE 0 END)
         AS finished_seconds,
       SUM(CASE WHEN end_time IS NOT NULL AND start_time >= ?1 AND start_time < ?2
         THEN CAST((duration_ms + 500) / 1000 AS INTEGER) ELSE 0 END) AS today_seconds,
       MAX(start_time) AS last_started,
       GROUP_CONCAT(CASE WHEN end_time IS NOT NULL AND updated_at >= ?3 THEN id END, ' ')
         AS recent_ids
     FROM time_entries WHERE deleted_at IS NULL GROUP BY task_id`,
    [today.from, today.to, writtenSince],
  )
  return rows.map((row) => ({
    taskId: str(row, 'task_id'),
    finishedMs: num(row, 'finished_ms'),
    finishedSeconds: num(row, 'finished_seconds'),
    todaySeconds: num(row, 'today_seconds'),
    lastStarted: str(row, 'last_started'),
    recentIds: optStr(row, 'recent_ids')?.split(' ') ?? [],
  }))
}

/** The full history of one task, newest first. */
export async function listEntriesByTask(ctx: SqlContext, taskId: string): Promise<TimeEntry[]> {
  const rows = await ctx.db.all(
    `SELECT * FROM time_entries
     WHERE deleted_at IS NULL AND task_id = ?
     ORDER BY start_time DESC`,
    [taskId],
  )
  return rows.map(mapEntry)
}

/**
 * Save the fields the dialog actually edited. `baseline` is the patch as the
 * dialog was opened with; anything equal in both is left alone, so a note or
 * a task reassignment another device made survives an edit to the times.
 */
export async function updateEntry(
  ctx: SqlContext,
  id: string,
  patch: EntryPatch,
  baseline: EntryPatch,
): Promise<TimeEntry> {
  const next = entryEditSchema.parse(patch)
  return ctx.db.transaction(async (tx) => {
    const existing = await getEntry(tx, id)
    if (next.taskId !== undefined && !(await taskExists(tx, next.taskId))) {
      throw new Error(`task ${next.taskId} not found`)
    }
    // Moving an entry onto a task that holds no time is refused; an edit that
    // leaves the task where it is stays allowed, even on an old to-do entry.
    if (next.taskId !== undefined && next.taskId !== existing.taskId) {
      await assertTaskTracksTime(tx, next.taskId)
    }
    // `duration_ms` is derived from the two timestamps rather than submitted,
    // so it is compared against what the baseline's timestamps imply —
    // otherwise an untouched entry would still rewrite the column, and a save
    // that changed nothing would produce a sync upload.
    const durationOf = (p: { startTime: string; endTime: string | null }) =>
      p.endTime === null ? 0 : Math.max(0, parseMs(p.endTime) - parseMs(p.startTime))

    const set = new SetClause()
    set.set('task_id', next.taskId ?? existing.taskId, baseline.taskId ?? existing.taskId)
    set.set('note', next.note, baseline.note)
    set.set('start_time', next.startTime, baseline.startTime)
    set.set('end_time', next.endTime, baseline.endTime)
    set.set('duration_ms', durationOf(next), durationOf(baseline))
    if (!set.isEmpty() && (await set.apply(tx, 'time_entries', id, ctx.clock.nowIso())) === 0) {
      throw new Error(`entry ${id} not found`)
    }
    return getEntry(tx, id)
  })
}

export async function deleteEntry(ctx: SqlContext, id: string): Promise<void> {
  return ctx.db.transaction(async (tx) => {
    const now = ctx.clock.nowIso()
    const changed = await tx.run(
      'UPDATE time_entries SET deleted_at=?2, updated_at=?2 WHERE id=?1',
      [id, now],
    )
    if (changed === 0) throw new Error(`entry ${id} not found`)
  })
}
