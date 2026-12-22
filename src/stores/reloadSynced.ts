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
import { forgetReadsUnderWay } from '@/storage/sql/sharedReads'
import { createLogger } from '@/utils/log'

const log = createLogger('sync')

/**
 * Re-reads every store that mirrors a table PowerSync can write to from
 * another device, after `<slug>://sync-applied` says a checkpoint landed.
 *
 * There is no per-row diff on this side: PowerSync's own bucket download
 * already applied the change to SQLite, so "another device's edit is now
 * visible" is exactly "re-run the same loads every store already runs after
 * its own writes". Each store decides for itself what "reload" means for its
 * shape (`load()` + `loadAll()` for the active/all-including-archived split,
 * `reload()` for a store that remembers what was last asked for).
 */
export async function reloadSynced(): Promise<void> {
  forgetReadsUnderWay() // a read begun before the checkpoint may lack its rows
  const workspaces = useWorkspacesStore()
  const clients = useClientsStore()
  const projects = useProjectsStore()
  const tasks = useTasksStore()
  const tags = useTagsStore()
  const taskLinks = useTaskLinksStore()
  const savedViews = useSavedViewsStore()
  const invoiceExports = useInvoiceExportsStore()
  const entries = useEntriesStore()
  const breaks = useBreaksStore()
  const workingDays = useWorkingDaysStore()
  const taskFields = useTaskFieldsStore()

  await Promise.all([
    workspaces.load(),
    workspaces.loadAll(),
    clients.load(),
    clients.loadAll(),
    projects.load(),
    projects.loadAll(),
    tasks.loadAll(),
    tasks.reload(),
    tasks.loadTotals(), // time entries from elsewhere change the totals
    tags.load(),
    tags.loadAll(),
    taskLinks.loadAll(),
    savedViews.load(),
    invoiceExports.load(),
    entries.reload(),
    breaks.load(), // a break started or ended on another device
    workingDays.load(), // a day switched in or out of the month plan elsewhere
    taskFields.loadAll(), // a task field defined, renamed or removed elsewhere
    useDashboardStore().load(), // a widget the chat built on another device
    useNotesStore().reload(), // a note written, changed or copied on another device
  ])
}

/**
 * The repository's summary of the synced data (`dataFingerprint`), or `null`
 * when it cannot be read — then the caller reloads, as it would without one.
 */
export async function syncedDataFingerprint(): Promise<string | null> {
  forgetReadsUnderWay() // as in `reloadSynced`
  try {
    return await (await getRepository()).dataFingerprint()
  } catch (e) {
    log.error('could not summarise the data; reloading everything', e)
    return null
  }
}
