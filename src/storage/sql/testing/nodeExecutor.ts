import type { DatabaseSync } from 'node:sqlite'
import SCHEMA from '../../schema.sql?raw'
import { txOver, type SqlExecutor, type SqlRow, type SqlTx, type SqlValue } from '../executor'

export interface NodeDatabase {
  executor: SqlExecutor
  /** The raw connection, for a test to look at or set up rows directly. */
  db: DatabaseSync
}

// Loaded through `process.getBuiltinModule`, not an import: Vite 5 does not know
// `node:sqlite` is a builtin and tries to resolve it as a package.
const { DatabaseSync: Database } = (
  globalThis as unknown as {
    process: { getBuiltinModule(id: 'node:sqlite'): typeof import('node:sqlite') }
  }
).process.getBuiltinModule('node:sqlite')

const toSqlite = (p: SqlValue) => (typeof p === 'boolean' ? (p ? 1 : 0) : p)

/**
 * Node's SQLite binds a plain argument list only to `?` placeholders; numbered
 * ones (`?1`, `?2`, as the data layer uses where a value repeats) need an
 * object keyed by their number. SQLite itself, as the desktop and the browser
 * run it, binds either form by position.
 */
function bind(sql: string, params: readonly SqlValue[]): Array<Record<string, unknown> | unknown> {
  if (!/\?\d/.test(sql)) return params.map(toSqlite)
  return [Object.fromEntries(params.map((p, i) => [String(i + 1), toSqlite(p)]))]
}

/** The first two keywords of a statement, upper-cased. */
const keywords = (sql: string) =>
  sql
    .replace(/--[^\n]*|\/\*[\s\S]*?\*\//g, ' ')
    .trim()
    .split(/[^A-Za-z]+/)
    .slice(0, 2)
    .map((w) => w.toUpperCase())

/**
 * The statements the desktop's SQL bridge accepts (`check_allowed` in
 * `src-tauri/src/sql_bridge.rs`), so a test fails on a statement the desktop
 * would refuse.
 */
function checkAllowed(sql: string, place: 'reader' | 'transaction'): void {
  const [first, second] = keywords(sql)
  const ok =
    place === 'reader'
      ? first === 'SELECT' || first === 'WITH'
      : ['SELECT', 'WITH', 'INSERT', 'UPDATE', 'DELETE', 'SAVEPOINT', 'RELEASE'].includes(first) ||
        (first === 'ROLLBACK' && second === 'TO')
  if (!ok) throw new Error(`the SQL bridge does not run \`${first}\` statements here`)
}

/**
 * A fresh in-memory database with the app's real schema, for tests. Runs the
 * same SQL the desktop runs, on Node's built-in SQLite. Transactions are
 * queued, so two never interleave on the one connection — as on the desktop,
 * where a transaction holds the only writer.
 *
 * There is one connection here, where the desktop reads on separate ones. So a
 * read outside a transaction while one is open is refused: on the desktop it
 * would not see that transaction's rows, and here it would.
 */
export function openNodeDatabase(): NodeDatabase {
  const db = new Database(':memory:')
  db.exec('PRAGMA foreign_keys = ON')
  db.exec(SCHEMA)

  const all = async (sql: string, params: readonly SqlValue[] = []): Promise<SqlRow[]> => {
    checkAllowed(sql, 'transaction')
    const stmt = db.prepare(sql)
    return stmt.columns().length === 0
      ? (stmt.run(...(bind(sql, params) as never[])), [])
      : (stmt.all(...(bind(sql, params) as never[])) as SqlRow[])
  }
  const run = async (sql: string, params: readonly SqlValue[] = []): Promise<number> => {
    checkAllowed(sql, 'transaction')
    return Number(db.prepare(sql).run(...(bind(sql, params) as never[])).changes)
  }

  let queue: Promise<unknown> = Promise.resolve()
  let open = false
  const executor: SqlExecutor = {
    async all(sql, params = []) {
      if (open) {
        throw new Error('a read outside the open transaction would not see its rows; use the tx')
      }
      checkAllowed(sql, 'reader')
      return db.prepare(sql).all(...(bind(sql, params) as never[])) as SqlRow[]
    },
    transaction<T>(fn: (tx: SqlTx) => Promise<T>): Promise<T> {
      const result = queue.then(async () => {
        db.exec('BEGIN')
        open = true
        try {
          const value = await fn(txOver(all, run))
          db.exec('COMMIT')
          return value
        } catch (err) {
          if (db.isTransaction) db.exec('ROLLBACK')
          throw err
        } finally {
          open = false
        }
      })
      queue = result.catch(() => undefined)
      return result
    },
  }
  return { executor, db }
}
