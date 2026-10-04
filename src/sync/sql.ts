/**
 * What the sync code needs from a connection: queries and writes. PowerSync's
 * own lock and transaction contexts satisfy it, so sync code runs inside them
 * unchanged; tests satisfy it with Node's SQLite.
 */
export interface SyncSql {
  getAll<T>(sql: string, params?: unknown[]): Promise<T[]>
  execute(sql: string, params?: unknown[]): Promise<{ rowsAffected?: number }>
}

/** The first row, or `null`. */
export async function getOptional<T>(
  db: SyncSql,
  sql: string,
  params: unknown[] = [],
): Promise<T | null> {
  const rows = await db.getAll<T>(sql, params)
  return rows[0] ?? null
}

/** The current time, as every timestamp column stores it. */
export const nowIso = (): string => new Date().toISOString()
