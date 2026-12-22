import { watch } from 'vue'
import { useSyncStore } from '@/stores/sync'
import type { SyncedTable } from '@/sync/tables'

/**
 * Runs `reload` after a sync brought rows of one of `tables`: for a screen that
 * reads them straight from the repository, which no store reloads for it.
 */
export function useSyncedChange(tables: readonly SyncedTable[], reload: () => unknown): void {
  const sync = useSyncStore()
  watch(
    () => sync.revision,
    () => {
      if (sync.reloadedAny(tables)) void reload()
    },
    // at once: the tables of the next reload would replace these
    { flush: 'sync' },
  )
}
