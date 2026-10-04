import { invoke } from '@tauri-apps/api/core'
import { txOver, type SqlExecutor, type SqlRow, type SqlTx, type SqlValue } from './executor'

interface StatementResult {
  rows: SqlRow[]
  changes: number
}

/** Rust answers a failed command with its message as a plain string. */
async function call<T>(cmd: string, args: Record<string, unknown>): Promise<T> {
  try {
    return await invoke<T>(cmd, args)
  } catch (err) {
    throw err instanceof Error ? err : new Error(String(err))
  }
}

/**
 * The desktop's executor: every statement goes to the SQLite file through the
 * Rust SQL bridge (`src-tauri/src/sql_bridge.rs`). Reads use a read-only
 * connection; a transaction holds the single writer until it ends.
 */
export function createTauriExecutor(): SqlExecutor {
  return {
    all: (sql: string, params: readonly SqlValue[] = []) =>
      call<SqlRow[]>('sql_query', { sql, params }),

    async transaction<T>(fn: (tx: SqlTx) => Promise<T>): Promise<T> {
      const tx = await call<number>('sql_begin', {})
      const exec = (sql: string, params: readonly SqlValue[] = []) =>
        call<StatementResult>('sql_run', { tx, sql, params })
      let value: T
      try {
        value = await fn(
          txOver(
            async (sql, params) => (await exec(sql, params)).rows,
            async (sql, params) => (await exec(sql, params)).changes,
          ),
        )
      } catch (err) {
        // Best effort: the error from `fn` is what the caller needs to see.
        await call('sql_rollback', { tx }).catch(() => undefined)
        throw err
      }
      await call('sql_commit', { tx })
      return value
    },
  }
}
