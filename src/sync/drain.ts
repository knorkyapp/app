import type { AbstractPowerSyncDatabase } from '@powersync/common'
import type { SyncConnector } from './connector'
import { counts } from './queue'
import type { SyncSql } from './sql'

/**
 * Uploads everything the queue holds, one transaction after another, until
 * it is empty — outside PowerSync's own upload loop, for a database that is
 * not connected: the web app's, before its tables are rebuilt for a new
 * schema (`web/schemaUpgrade.ts`).
 *
 * `onProgress` hears how many changes still wait before each upload, and `0`
 * at the end. A failed upload throws as the connector does: what it had sent
 * is completed, the rest still waits. A queue that does not shrink after an
 * upload is a defect of this code; it throws rather than loop for ever.
 */
export async function drainQueue(
  database: AbstractPowerSyncDatabase,
  sql: SyncSql,
  connector: Pick<SyncConnector, 'uploadData'>,
  onProgress?: (remaining: number) => void,
): Promise<void> {
  let remaining = (await counts(sql)).pending
  while (remaining > 0) {
    onProgress?.(remaining)
    await connector.uploadData(database)
    const left = (await counts(sql)).pending
    if (left >= remaining) {
      throw new Error(`the upload queue did not shrink: ${left} change(s) still waiting`)
    }
    remaining = left
  }
  onProgress?.(0)
}
