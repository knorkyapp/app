/**
 * What the SQL data layer needs from a database: run a read, and run a group
 * of statements as one transaction. Every query the app makes is written once,
 * in this folder, against this interface. The desktop runs it on its SQLite
 * file through Rust (`tauriExecutor.ts`); tests run it on Node's built-in
 * SQLite (`testing/nodeExecutor.ts`).
 */

/** A value SQLite stores. Booleans are written as 0/1 and read back as numbers. */
export type SqlValue = string | number | boolean | null

/** One result row, keyed by column name. */
export type SqlRow = Record<string, SqlValue>

/** The statements of one transaction. */
export interface SqlTx {
  /** Rows a statement returns (empty for a write). */
  all(sql: string, params?: readonly SqlValue[]): Promise<SqlRow[]>
  /** Run a write; resolves to the number of rows it changed. */
  run(sql: string, params?: readonly SqlValue[]): Promise<number>
  /**
   * A nested group that rolls back on its own when `fn` throws, without
   * ending the outer transaction (a SQL SAVEPOINT).
   */
  savepoint<T>(fn: (tx: SqlTx) => Promise<T>): Promise<T>
}

export interface SqlExecutor {
  /** A read outside any transaction. Must not write. */
  all(sql: string, params?: readonly SqlValue[]): Promise<SqlRow[]>
  /**
   * Run `fn` as one transaction: committed when it resolves, rolled back when
   * it throws (and the error rethrown). Writes happen only in here.
   */
  transaction<T>(fn: (tx: SqlTx) => Promise<T>): Promise<T>
}

/** A SqlTx over a single connection's raw `all`/`run`, with savepoints on top. */
export function txOver(all: SqlTx['all'], run: SqlTx['run'], depth = 0): SqlTx {
  const tx: SqlTx = {
    all,
    run,
    async savepoint<T>(fn: (inner: SqlTx) => Promise<T>): Promise<T> {
      const name = `sp_${depth + 1}`
      await run(`SAVEPOINT ${name}`)
      try {
        const value = await fn(txOver(all, run, depth + 1))
        await run(`RELEASE SAVEPOINT ${name}`)
        return value
      } catch (err) {
        // Best effort: the original error is what the caller needs to see.
        try {
          await run(`ROLLBACK TO SAVEPOINT ${name}`)
          await run(`RELEASE SAVEPOINT ${name}`)
        } catch {
          /* the outer transaction's rollback still undoes everything */
        }
        throw err
      }
    },
  }
  return tx
}
