import type { AbstractPowerSyncDatabase } from '@powersync/common'
import { txOver, type SqlExecutor, type SqlRow, type SqlTx, type SqlValue } from './executor'

/** Booleans as SQLite stores them: every boolean column is INTEGER 0/1. */
const bind = (params: readonly SqlValue[]) =>
  params.map((p) => (typeof p === 'boolean' ? (p ? 1 : 0) : p))

/**
 * The data layer's executor over a PowerSync database: reads through its read
 * connection, writes in one of its write transactions — which is what lets
 * PowerSync's CRUD triggers queue each write for upload as part of it.
 */
export function createPowerSyncExecutor(db: AbstractPowerSyncDatabase): SqlExecutor {
  return {
    all: (sql, params = []) => db.getAll<SqlRow>(sql, bind(params)),
    transaction<T>(fn: (tx: SqlTx) => Promise<T>): Promise<T> {
      return db.writeTransaction((tx) =>
        fn(
          txOver(
            (sql, params = []) => tx.getAll<SqlRow>(sql, bind(params)),
            async (sql, params = []) => (await tx.execute(sql, bind(params))).rowsAffected ?? 0,
          ),
        ),
      )
    },
  }
}
