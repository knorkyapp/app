import type {
  AbstractPowerSyncDatabase,
  PowerSyncBackendConnector,
  SyncStatus,
} from '@powersync/common'
import type { SyncSql } from '../sql'
import { openFakeSyncDb, type FakeSyncDb } from './fakeSyncDb'

/**
 * A stand-in for a PowerSync database, on Node's SQLite, for the controller's
 * tests. What the core extension would do is imitated in plain SQL:
 *
 * - `powersync_create_raw_table_crud_trigger` creates a real trigger that
 *   queues a `PUT`, `PATCH` (the synced columns that changed) or `DELETE`
 *   into `ps_crud`, as the core's would;
 * - `powersync_clear` empties the queue and `ps_sync_state`.
 *
 * `connect` and `disconnect` are recorded; the status is whatever the test
 * sets with `setStatus`.
 */
export interface FakePowerSync extends FakeSyncDb {
  db: AbstractPowerSyncDatabase
  connected: boolean
  connector: PowerSyncBackendConnector | null
  connects: number
  disconnects: number
  /** Make the next `connect` throw this. */
  failConnect: Error | null
  /** Make `connect` wait until `disconnect`, as PowerSync's does while
   *  another tab holds the sync lock. */
  holdConnect: boolean
  setStatus(status: Partial<FakeStatus>): void
  /** Record a completed full checkpoint, as the core would. */
  markSynced(): void
}

export interface FakeStatus {
  connected: boolean
  downloading: boolean
  uploading: boolean
  downloadError: Error | undefined
  uploadError: Error | undefined
  lastSyncedAt: Date | undefined
}

function trigger(raw: FakeSyncDb['raw'], json: string, name: string, op: string): void {
  const table = JSON.parse(json) as { table_name: string; synced_columns: string[] }
  const t = table.table_name
  const cols = table.synced_columns
  const row = (ref: 'NEW' | 'OLD') => cols.map((c) => `'${c}', ${ref}.${c}`).join(', ')
  const changed = cols.map((c) => `CASE WHEN OLD.${c} IS NOT NEW.${c} THEN '${c}' END`).join(', ')
  const body =
    op === 'INSERT'
      ? `json_object('op', 'PUT', 'type', '${t}', 'id', NEW.id, 'data', json_object(${row('NEW')}))`
      : op === 'UPDATE'
        ? // json(): a sub-query's result is not JSON to SQLite 3.51+ (Node 24.2x),
          // and json_object would nest it as a string
          `json_object('op', 'PATCH', 'type', '${t}', 'id', NEW.id, 'data',
             json((SELECT json_group_object(key, value) FROM json_each(json_object(${row('NEW')}))
              WHERE key IN (${changed}))))`
        : `json_object('op', 'DELETE', 'type', '${t}', 'id', OLD.id)`
  const when =
    op === 'UPDATE' ? `WHEN ${cols.map((c) => `OLD.${c} IS NOT NEW.${c}`).join(' OR ')}` : ''
  raw.exec(
    `CREATE TRIGGER "${name}" AFTER ${op} ON ${t} ${when}
     BEGIN INSERT INTO ps_crud (data, tx_id) VALUES (${body}, 1); END`,
  )
}

export async function openFakePowerSync(): Promise<FakePowerSync> {
  const base = await openFakeSyncDb()
  const { raw } = base
  raw.exec('CREATE TABLE ps_sync_state (priority INTEGER, last_synced_at TEXT)')

  const sql: SyncSql = {
    getAll: base.sql.getAll,
    async execute(query, params = []) {
      if (query.includes('powersync_create_raw_table_crud_trigger')) {
        const [json, name, op] = params as [string, string, string]
        trigger(raw, json, name, op)
        return { rowsAffected: 0 }
      }
      if (query.includes('powersync_clear(')) {
        raw.exec('DELETE FROM ps_crud; DELETE FROM ps_sync_state;')
        return { rowsAffected: 0 }
      }
      return base.sql.execute(query, params)
    },
  }

  let status: FakeStatus = {
    connected: false,
    downloading: false,
    uploading: false,
    downloadError: undefined,
    uploadError: undefined,
    lastSyncedAt: undefined,
  }
  const statusListeners = new Set<(s: SyncStatus) => void>()
  const changeListeners = new Set<() => void>()
  const asSyncStatus = (): SyncStatus =>
    ({
      connected: status.connected,
      lastSyncedAt: status.lastSyncedAt,
      dataFlowStatus: {
        downloading: status.downloading,
        uploading: status.uploading,
        downloadError: status.downloadError,
        uploadError: status.uploadError,
      },
    }) as unknown as SyncStatus

  const fake: FakePowerSync = {
    ...base,
    sql,
    connected: false,
    connector: null,
    connects: 0,
    disconnects: 0,
    failConnect: null,
    holdConnect: false,
    setStatus(next) {
      status = { ...status, ...next }
      for (const l of statusListeners) l(asSyncStatus())
    },
    markSynced() {
      raw
        .prepare('INSERT INTO ps_sync_state (priority, last_synced_at) VALUES (?, ?)')
        .run(2_147_483_647, 'now')
    },
    db: undefined as unknown as AbstractPowerSyncDatabase,
  }

  let releaseConnect: (() => void) | null = null
  const db = {
    ...base.database,
    getAll: sql.getAll,
    execute: sql.execute,
    async get<T>(query: string, params: unknown[] = []): Promise<T> {
      if (query.includes('powersync_client_id()')) return { client_id: 'client-1' } as T
      return (await sql.getAll<T>(query, params))[0]
    },
    async writeTransaction<T>(fn: (tx: SyncSql) => Promise<T>): Promise<T> {
      raw.exec('BEGIN')
      try {
        const value = await fn(sql)
        raw.exec('COMMIT')
        for (const l of changeListeners) l()
        return value
      } catch (err) {
        if (raw.isTransaction) raw.exec('ROLLBACK')
        throw err
      }
    },
    async connect(connector: PowerSyncBackendConnector) {
      if (fake.failConnect) throw fake.failConnect
      fake.connects++
      fake.connected = true
      fake.connector = connector
      if (fake.holdConnect) await new Promise<void>((resolve) => (releaseConnect = resolve))
    },
    async disconnect() {
      fake.disconnects++
      fake.connected = false
      releaseConnect?.()
      releaseConnect = null
    },
    get currentStatus() {
      return asSyncStatus()
    },
    registerListener(listener: { statusChanged?: (s: SyncStatus) => void }) {
      const l = listener.statusChanged
      if (!l) return () => undefined
      statusListeners.add(l)
      return () => statusListeners.delete(l)
    },
    onChangeWithCallback(handler: { onChange: () => void }) {
      changeListeners.add(handler.onChange)
      return () => changeListeners.delete(handler.onChange)
    },
  }
  fake.db = db as unknown as AbstractPowerSyncDatabase
  return fake
}
