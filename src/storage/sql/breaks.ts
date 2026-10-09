// Breaks: time tracked as not working. Their own table, never time entries.

import type { Break } from '@/domain/types'
import { breakEditSchema } from '@/domain/schemas'
import type { BreakPatch } from '../Repository'
import type { SqlRow, SqlTx } from './executor'
import { first, optStr, str, type SqlContext } from './common'

function mapBreak(row: SqlRow): Break {
  return {
    id: str(row, 'id'),
    startTime: str(row, 'start_time'),
    endTime: optStr(row, 'end_time'),
    note: str(row, 'note'),
    ownerDeviceId: optStr(row, 'owner_device_id'),
    createdAt: str(row, 'created_at'),
    updatedAt: str(row, 'updated_at'),
    deletedAt: optStr(row, 'deleted_at'),
  }
}

async function getBreak(tx: Pick<SqlTx, 'all'>, id: string): Promise<Break> {
  const row = await first(tx, 'SELECT * FROM breaks WHERE id = ?', [id])
  if (!row) throw new Error(`break ${id} not found`)
  return mapBreak(row)
}

// Newest first: sync can bring two running breaks (two devices offline).
const RUNNING =
  'SELECT * FROM breaks WHERE end_time IS NULL AND deleted_at IS NULL ORDER BY start_time DESC LIMIT 1'

/** A running break, start = now. Refused while one runs: there is one at a time. */
export async function startBreak(ctx: SqlContext, deviceId: string, note: string): Promise<Break> {
  return ctx.db.transaction(async (tx) => {
    if (await first(tx, RUNNING)) throw new Error('a break is already running')
    const id = ctx.ids.next()
    const now = ctx.clock.nowIso()
    await tx.run(
      `INSERT INTO breaks (id, start_time, end_time, note, owner_device_id, created_at, updated_at, deleted_at)
       VALUES (?1, ?2, NULL, ?3, ?4, ?2, ?2, NULL)`,
      [id, now, note, deviceId],
    )
    return getBreak(tx, id)
  })
}

/** A finished break with given times, e.g. idle time counted as a break. */
export async function addBreak(
  ctx: SqlContext,
  deviceId: string,
  startIso: string,
  endIso: string,
  note: string,
): Promise<Break> {
  const next = breakEditSchema.parse({ startTime: startIso, endTime: endIso, note })
  const now = ctx.clock.nowIso()
  if (endIso > now) throw new Error('endTime must not be in the future')
  return ctx.db.transaction(async (tx) => {
    const id = ctx.ids.next()
    await tx.run(
      `INSERT INTO breaks (id, start_time, end_time, note, owner_device_id, created_at, updated_at, deleted_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6, NULL)`,
      [id, next.startTime, next.endTime, next.note, deviceId, now],
    )
    return getBreak(tx, id)
  })
}

export async function endBreak(ctx: SqlContext, id: string, endIso: string): Promise<Break> {
  return ctx.db.transaction(async (tx) => {
    const b = await getBreak(tx, id)
    // an end once set stays: another device may have ended it already
    if (b.endTime !== null) throw new Error(`break ${id} is not running`)
    breakEditSchema.parse({ startTime: b.startTime, endTime: endIso, note: b.note })
    await tx.run('UPDATE breaks SET end_time=?2, updated_at=?3 WHERE id=?1', [
      id,
      endIso,
      ctx.clock.nowIso(),
    ])
    return getBreak(tx, id)
  })
}

export async function updateBreak(ctx: SqlContext, id: string, patch: BreakPatch): Promise<Break> {
  const next = breakEditSchema.parse(patch)
  if (next.startTime > ctx.clock.nowIso()) throw new Error('startTime must not be in the future')
  return ctx.db.transaction(async (tx) => {
    const existing = await getBreak(tx, id)
    if (existing.endTime !== null && next.endTime === null) {
      throw new Error('a finished break cannot be reopened')
    }
    const changed = await tx.run(
      'UPDATE breaks SET start_time=?2, end_time=?3, note=?4, updated_at=?5 WHERE id=?1',
      [id, next.startTime, next.endTime, next.note, ctx.clock.nowIso()],
    )
    if (changed === 0) throw new Error(`break ${id} not found`)
    return getBreak(tx, id)
  })
}

export async function deleteBreak(ctx: SqlContext, id: string): Promise<void> {
  return ctx.db.transaction(async (tx) => {
    const now = ctx.clock.nowIso()
    const changed = await tx.run('UPDATE breaks SET deleted_at=?2, updated_at=?2 WHERE id=?1', [
      id,
      now,
    ])
    if (changed === 0) throw new Error(`break ${id} not found`)
  })
}

export async function runningBreak(ctx: SqlContext): Promise<Break | null> {
  const row = await first(ctx.db, RUNNING)
  return row ? mapBreak(row) : null
}

/** The finished break that ended last — what a break reminder counts from. */
export async function latestFinishedBreak(ctx: SqlContext): Promise<Break | null> {
  const row = await first(
    ctx.db,
    `SELECT * FROM breaks WHERE end_time IS NOT NULL AND deleted_at IS NULL
     ORDER BY end_time DESC LIMIT 1`,
  )
  return row ? mapBreak(row) : null
}

/** Breaks overlapping `[from, to)`: started before `to`, and running or ended after `from`. */
export async function listBreaks(
  ctx: SqlContext,
  fromIso: string,
  toIso: string,
): Promise<Break[]> {
  const rows = await ctx.db.all(
    `SELECT * FROM breaks
     WHERE deleted_at IS NULL AND start_time < ? AND (end_time IS NULL OR end_time > ?)
     ORDER BY start_time`,
    [toIso, fromIso],
  )
  return rows.map(mapBreak)
}
