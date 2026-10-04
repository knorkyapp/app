import type { AbstractPowerSyncDatabase, CrudEntry, CrudTransaction } from '@powersync/common'
import type { DatabaseSync } from 'node:sqlite'
import { openNodeDatabase } from '@/storage/sql/testing/nodeExecutor'
import { readColumns, type TableColumns } from '../tables'
import type { SyncSql } from '../sql'

/**
 * The app's schema on Node's SQLite, plus a `ps_crud` queue shaped like
 * PowerSync's — enough to drive the connector and the rejection log in tests.
 * There is no core extension here, so no CRUD triggers: a test queues the
 * entries it wants with `queue`.
 */
export interface FakeSyncDb {
  raw: DatabaseSync
  sql: SyncSql
  columns: TableColumns
  /** Queue one change, as a CRUD trigger would. Returns its client id. */
  queue(entry: {
    op: 'PUT' | 'PATCH' | 'DELETE'
    type: string
    id: string
    data?: object
    metadata?: string
    txId?: number
  }): number
  /** The queued entries, oldest first. */
  queued(): Array<{ id: number; data: string }>
  /** A stand-in for the PowerSync database the connector is handed. */
  database: AbstractPowerSyncDatabase
}

export function syncSqlOver(raw: DatabaseSync): SyncSql {
  return {
    getAll: async <T>(sql: string, params: unknown[] = []) =>
      raw.prepare(sql).all(...(params as never[])) as T[],
    execute: async (sql: string, params: unknown[] = []) => ({
      rowsAffected: Number(raw.prepare(sql).run(...(params as never[])).changes),
    }),
  }
}

export async function openFakeSyncDb(): Promise<FakeSyncDb> {
  const { db: raw } = openNodeDatabase()
  raw.exec('CREATE TABLE ps_crud (id INTEGER PRIMARY KEY AUTOINCREMENT, data TEXT, tx_id INTEGER)')
  // PowerSync's write-only virtual table the back-fill inserts into; a plain
  // table here, so a test can read back what was queued, in order.
  raw.exec(
    'CREATE TABLE powersync_crud (seq INTEGER PRIMARY KEY AUTOINCREMENT, op, id, type, data, metadata)',
  )
  const sql = syncSqlOver(raw)
  const columns = await readColumns(sql)

  const queue: FakeSyncDb['queue'] = ({ op, type, id, data, metadata, txId = 1 }) => {
    const payload = JSON.stringify({ op, type, id, data, metadata })
    return Number(
      raw.prepare('INSERT INTO ps_crud (data, tx_id) VALUES (?, ?)').run(payload, txId)
        .lastInsertRowid,
    )
  }
  const queued = () =>
    raw.prepare('SELECT id, data FROM ps_crud ORDER BY id').all() as Array<{
      id: number
      data: string
    }>

  const database = {
    async getNextCrudTransaction(): Promise<CrudTransaction | null> {
      const first = queued()[0]
      if (!first) return null
      const txId = (
        raw.prepare('SELECT tx_id FROM ps_crud WHERE id = ?').all(first.id)[0] as {
          tx_id: number
        }
      ).tx_id
      const rows = raw
        .prepare('SELECT id, data FROM ps_crud WHERE tx_id = ? ORDER BY id')
        .all(txId) as Array<{ id: number; data: string }>
      const crud = rows.map((r): CrudEntry => {
        const d = JSON.parse(r.data) as {
          op: 'PUT' | 'PATCH' | 'DELETE'
          type: string
          id: string
          data?: Record<string, unknown>
          metadata?: string
        }
        return {
          clientId: r.id,
          op: d.op as CrudEntry['op'],
          table: d.type,
          id: d.id,
          opData: d.data,
          metadata: d.metadata,
          transactionId: txId,
        } as CrudEntry
      })
      const last = rows[rows.length - 1].id
      return {
        crud,
        transactionId: txId,
        complete: async () => {
          raw.prepare('DELETE FROM ps_crud WHERE id <= ?').run(last)
        },
      } as unknown as CrudTransaction
    },
    async get<T>(query: string): Promise<T> {
      if (query.includes('powersync_client_id()')) return { client_id: 'client-1' } as T
      return (raw.prepare(query).all()[0] ?? null) as T
    },
    async writeTransaction<T>(fn: (tx: SyncSql) => Promise<T>): Promise<T> {
      raw.exec('BEGIN')
      try {
        const value = await fn(sql)
        raw.exec('COMMIT')
        return value
      } catch (err) {
        if (raw.isTransaction) raw.exec('ROLLBACK')
        throw err
      }
    },
  } as unknown as AbstractPowerSyncDatabase

  return { raw, sql, columns, queue, queued, database }
}
