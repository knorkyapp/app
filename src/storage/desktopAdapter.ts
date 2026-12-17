import { invoke } from '@tauri-apps/api/core'
import { dropPendingBodies } from '@/notes/pendingBodies'
import type { Repository } from './Repository'
import { createSqlAdapter } from './sql/sqlAdapter'
import { createTauriExecutor } from './sql/tauriExecutor'

/**
 * Desktop adapter: the shared SQL data layer (`./sql`), run on the local
 * SQLite file through the Rust SQL bridge. Every query is written once, in
 * TypeScript; Rust only carries it to the database.
 *
 * The two Danger-zone resets stay Rust commands: they must coordinate with
 * sync (refused while signed in, sync disconnected first), and their errors
 * keep the exact strings the settings pages match on (`SYNC_ACTIVE:`,
 * `PENDING:<n>`).
 */
export function createDesktopAdapter(): Repository {
  return createSqlAdapter(createTauriExecutor(), {
    wipeAllData: async () => {
      await invoke('wipe_all_data')
      dropPendingBodies()
    },
    rebuildDatabase: (force = false) => invoke('rebuild_database', { force }),
  })
}
