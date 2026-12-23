import { getRepository } from '@/storage'
import { useWorkspacesStore } from './workspaces'
import { useClientsStore } from './clients'
import { useProjectsStore } from './projects'
import { useTasksStore } from './tasks'
import { useTagsStore } from './tags'
import { useTaskLinksStore } from './taskLinks'
import { useSavedViewsStore } from './savedViews'
import { useInvoiceExportsStore } from './invoiceExports'
import { useEntriesStore } from './entries'
import { useBreaksStore } from './breaks'
import { useWorkingDaysStore } from './workingDays'
import { useTaskFieldsStore } from './taskFields'
import { useDashboardStore } from './dashboard'
import { useNotesStore } from './notes'
import { useAgentActivityStore } from './agentActivity'
import type { DataFingerprint } from '@/storage/Repository'
import type { SyncedTable } from '@/sync/tables'
import { forgetReadsUnderWay } from '@/storage/sql/sharedReads'
import { createLogger } from '@/utils/log'

const log = createLogger('sync')

/**
 * Re-reads the stores that mirror a table PowerSync can write to from another
 * device, after `<slug>://sync-applied` says a checkpoint landed: those of the
 * tables in `changed`, or every one without it.
 *
 * There is no per-row diff on this side: PowerSync's own bucket download
 * already applied the change to SQLite, so "another device's edit is now
 * visible" is exactly "re-run the same loads the store already runs". Each
 * store decides for itself what "reload" means for its shape (`load()` +
 * `loadAll()` for the active/all-including-archived split, `reload()` for a
 * store that remembers what was last asked for). What a screen reads without
 * a store it reads again itself (`useSyncedChange`).
 */
export async function reloadSynced(changed: ReadonlySet<SyncedTable> | null = null): Promise<void> {
  forgetReadsUnderWay() // a read begun before the checkpoint may lack its rows
  const workspaces = useWorkspacesStore()
  const clients = useClientsStore()
  const projects = useProjectsStore()
  const tasks = useTasksStore()
  const tags = useTagsStore()

  const loads: ReadonlyArray<readonly [readonly SyncedTable[], () => Promise<unknown>]> = [
    [['workspaces'], () => Promise.all([workspaces.load(), workspaces.loadAll()])],
    [['clients', 'client_goals'], () => Promise.all([clients.load(), clients.loadAll()])],
    [['projects'], () => Promise.all([projects.load(), projects.loadAll()])],
    [['tasks', 'task_tags'], () => tasks.loadAll()],
    // time from elsewhere changes the totals, and the range an entry list shows
    [['time_entries'], () => Promise.all([tasks.loadTotals(), useEntriesStore().reload()])],
    [['tags'], () => Promise.all([tags.load(), tags.loadAll()])],
    [['task_links'], () => useTaskLinksStore().loadAll()],
    [['saved_views'], () => useSavedViewsStore().load()],
    [['invoice_exports'], () => useInvoiceExportsStore().load()],
    [['breaks'], () => useBreaksStore().load()],
    [['working_days'], () => useWorkingDaysStore().load()],
    [['task_fields'], () => useTaskFieldsStore().loadAll()],
    // a widget the chat built on another device
    [['dashboard_widgets'], () => useDashboardStore().load()],
    [['notes'], () => useNotesStore().reload()],
    // an agent began or ended a turn on a task
    [['agent_work'], () => useAgentActivityStore().load()],
  ]
  await Promise.all(
    loads
      .filter(([tables]) => changed === null || tables.some((t) => changed.has(t)))
      .map(([, load]) => load()),
  )
}

/**
 * The repository's summary of the synced data (`dataFingerprint`), or `null`
 * when it cannot be read — then the caller reloads, as it would without one.
 */
export async function syncedDataFingerprint(): Promise<DataFingerprint | null> {
  forgetReadsUnderWay() // as in `reloadSynced`
  try {
    return await (await getRepository()).dataFingerprint()
  } catch (e) {
    log.error('could not summarise the data; reloading everything', e)
    return null
  }
}
