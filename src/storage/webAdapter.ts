import { dropPendingBodies } from '@/notes/pendingBodies'
import { wipeData } from '@/sync/wipe'
import { webRuntime } from '@/sync/web/webRuntime'
import type { Repository } from './Repository'
import { createPowerSyncExecutor } from './sql/powersyncExecutor'
import { createSqlAdapter } from './sql/sqlAdapter'

/**
 * The signed-in web app's repository: the shared SQL data layer on PowerSync's
 * browser database. `null` when there is no session after all.
 */
export async function createWebAdapter(): Promise<Repository | null> {
  const rt = await webRuntime()
  if (!rt) return null
  return createSqlAdapter(createPowerSyncExecutor(rt.db), {
    // Refused while signed in (SYNC_ACTIVE), as on the desktop: it would
    // delete the account's data on every device.
    wipeAllData: async () => {
      await rt.db.writeTransaction((tx) => wipeData(tx, true))
      dropPendingBodies()
    },
    rebuildDatabase: (force = false) => rt.controller.rebuild(force),
  })
}
