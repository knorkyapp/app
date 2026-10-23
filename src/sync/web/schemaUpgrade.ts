import type { AbstractPowerSyncDatabase } from '@powersync/common'
import { useSchemaUpgradeStore } from '@/stores/schemaUpgrade'
import { SyncApi, type AccessTokenSource } from '../api'
import { SyncConnector } from '../connector'
import { drainQueue } from '../drain'
import type { SyncSql } from '../sql'
import type { TableColumns } from '../tables'

/** What uploading before a rebuild needs from the signed-in web app. */
export interface UpgradeUploadDeps {
  /** The sync API's address, or null when the stored session does not say. */
  apiUrl: string | null
  tokens: AccessTokenSource
  deviceId: string
  /** Injectable for tests. */
  fetch?: typeof fetch
}

/**
 * Before the web app's tables are rebuilt for a new schema: the changes
 * still waiting in the queue go to the server now, with this build's
 * protocol. The server takes them in their old shape, since its migrations
 * only add columns. Only when they cannot go up — no connection, a refused
 * sign-in, a server older than this build — does the user decide, in the
 * dialog the store drives, between trying again and keeping them in the
 * not-saved list, which `rebuildForSchema` does with whatever is left.
 * Resolves once the rebuild may go on.
 */
export function uploadBeforeSchemaRebuild(
  db: AbstractPowerSyncDatabase & SyncSql,
  columns: TableColumns,
  pending: number,
  deps: UpgradeUploadDeps,
): Promise<void> {
  const store = useSchemaUpgradeStore()
  return store.uploadBeforeRebuild(pending, async (onProgress) => {
    if (deps.apiUrl === null) throw new Error('the stored sign-in names no sync server')
    const api = new SyncApi({
      base: deps.apiUrl,
      tokens: deps.tokens,
      deviceId: deps.deviceId,
      fetch: deps.fetch,
    })
    // A refused protocol (426) is told like any other failure here; the
    // controller records the pause once it connects after the rebuild.
    const connector = new SyncConnector({ api: () => api, columns, onPaused: () => undefined })
    await drainQueue(db, db, connector, onProgress)
  })
}
