import type { Clock, IdGen } from '../Repository'
import type { SqlExecutor, SqlRow, SqlTx, SqlValue } from './executor'

/** Everything a query function needs: the database and the two test seams. */
export interface SqlContext {
  db: SqlExecutor
  clock: Clock
  ids: IdGen
}

/**
 * The id of a row whose identity *is* its pair of foreign keys.
 *
 * Deriving rather than generating is deliberate: two devices writing the same
 * pair produce the same id, so sync merges them instead of creating a
 * duplicate. Changing this format changes every existing row's identity — do
 * not, without a migration that rewrites them.
 */
export function pairId(left: string, right: string): string {
  return `${left}:${right}`
}

/** A column SQLite stores as INTEGER 0/1. */
export const flag = (value: boolean): number => (value ? 1 : 0)

/** Read helpers: SQLite hands back exactly what the schema stores. */
export const str = (row: SqlRow, col: string): string => row[col] as string
export const optStr = (row: SqlRow, col: string): string | null =>
  (row[col] as string | null) ?? null
export const num = (row: SqlRow, col: string): number => row[col] as number
export const optNum = (row: SqlRow, col: string): number | null =>
  (row[col] as number | null) ?? null
export const bool = (row: SqlRow, col: string): boolean => row[col] !== 0

/** The first row, or `null`. */
export async function first(
  tx: Pick<SqlTx, 'all'>,
  sql: string,
  params: readonly SqlValue[] = [],
): Promise<SqlRow | null> {
  const rows = await tx.all(sql, params)
  return rows[0] ?? null
}

/** Does any row match? */
export async function exists(
  tx: Pick<SqlTx, 'all'>,
  sql: string,
  params: readonly SqlValue[] = [],
): Promise<boolean> {
  return (await first(tx, sql, params)) !== null
}

/** Do these two id lists hold the same ids, in any order? */
export function sameIdSet(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false
  const sa = [...a].sort()
  const sb = [...b].sort()
  return sa.every((v, i) => v === sb[i])
}

/** `undefined` and `null` are the same absent value to a nullable column. */
const normalise = (value: SqlValue | undefined): SqlValue => {
  if (value === undefined) return null
  if (typeof value === 'boolean') return flag(value)
  return value
}

/**
 * Collects the columns whose value actually changed, so a save writes only
 * those.
 *
 * A whole-row `UPDATE` is fine on one machine and wrong the moment two sync:
 * the object a form submits was loaded minutes ago, so writing all of it
 * overwrites whatever another device changed in the meantime with a stale
 * copy. Comparing against the *stored* row cannot help — it would see the
 * difference and write it. Only the caller knows which fields it edited, and
 * the baseline is how it says so.
 */
export class SetClause {
  private readonly changes: Array<[string, SqlValue]> = []

  /** Record `column` only if `next` differs from what the caller loaded. */
  set(column: string, next: SqlValue | undefined, baseline: SqlValue | undefined): void {
    const n = normalise(next)
    if (n !== normalise(baseline)) this.changes.push([column, n])
  }

  /**
   * Record `column` whatever the stored value: for a column the caller does
   * not edit but must reset, such as a task's number on a move, where the
   * loaded copy cannot say what is stored now.
   */
  always(column: string, value: SqlValue): void {
    this.changes.push([column, normalise(value)])
  }

  isEmpty(): boolean {
    return this.changes.length === 0
  }

  /**
   * Write the collected columns, plus `updated_at`. Resolves to the number of
   * rows changed. An empty clause writes nothing at all, not even the
   * timestamp, or opening and closing a form would produce a sync upload
   * every time.
   *
   * A soft-deleted row is not written: a stale edit would otherwise move its
   * `updated_at`, and sync would carry that change to every device.
   *
   * `table` and the column names are literals from this folder, never user
   * input; every value is bound.
   */
  async apply(tx: SqlTx, table: string, id: string, now: string): Promise<number> {
    if (this.changes.length === 0) return 0
    const assignments = this.changes.map(([column]) => `${column} = ?`).join(', ')
    const sql = `UPDATE ${table} SET ${assignments}, updated_at = ? WHERE id = ? AND deleted_at IS NULL`
    return tx.run(sql, [...this.changes.map(([, value]) => value), now, id])
  }
}
