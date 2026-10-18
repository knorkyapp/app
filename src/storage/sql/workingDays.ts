// The month plan's working days: one row per day the user changed.

import type { WorkingDay } from '@/domain/types'
import { dayKeySchema } from '@/domain/schemas'
import type { SqlRow, SqlTx } from './executor'
import { bool, first, flag, optStr, str, type SqlContext } from './common'

function mapWorkingDay(row: SqlRow): WorkingDay {
  return {
    id: str(row, 'id'),
    day: str(row, 'day'),
    working: bool(row, 'working'),
    createdAt: str(row, 'created_at'),
    updatedAt: str(row, 'updated_at'),
    deletedAt: optStr(row, 'deleted_at'),
  }
}

// Two devices offline can each write a row for the same day; the one written
// last counts. The id breaks a tie, so every device picks the same row.
const NEWEST_FIRST = 'ORDER BY day, updated_at DESC, id DESC'

export async function listWorkingDays(ctx: SqlContext): Promise<WorkingDay[]> {
  const rows = await ctx.db.all(
    `SELECT * FROM working_days WHERE deleted_at IS NULL ${NEWEST_FIRST}`,
  )
  const newest = new Map<string, WorkingDay>()
  for (const row of rows) {
    const d = mapWorkingDay(row)
    if (!newest.has(d.day)) newest.set(d.day, d)
  }
  return [...newest.values()]
}

async function newestOf(tx: Pick<SqlTx, 'all'>, day: string): Promise<WorkingDay | null> {
  const row = await first(
    tx,
    `SELECT * FROM working_days WHERE day = ? AND deleted_at IS NULL ${NEWEST_FIRST} LIMIT 1`,
    [day],
  )
  return row ? mapWorkingDay(row) : null
}

/**
 * Says whether `day` is a working day. A day that has a row already keeps it
 * (every row of the day, should sync have brought two), so toggling a day
 * back and forth writes no new rows.
 */
export async function setWorkingDay(
  ctx: SqlContext,
  day: string,
  working: boolean,
): Promise<WorkingDay> {
  dayKeySchema.parse(day)
  return ctx.db.transaction(async (tx) => {
    const now = ctx.clock.nowIso()
    if (await newestOf(tx, day)) {
      // only the rows that differ: an unchanged row would still upload its updated_at
      await tx.run(
        `UPDATE working_days SET working = ?2, updated_at = ?3
         WHERE day = ?1 AND deleted_at IS NULL AND working <> ?2`,
        [day, flag(working), now],
      )
    } else {
      await tx.run(
        `INSERT INTO working_days (id, day, working, created_at, updated_at, deleted_at)
         VALUES (?1, ?2, ?3, ?4, ?4, NULL)`,
        [ctx.ids.next(), day, flag(working), now],
      )
    }
    const saved = await newestOf(tx, day)
    if (!saved) throw new Error(`working day ${day} was not saved`)
    return saved
  })
}
