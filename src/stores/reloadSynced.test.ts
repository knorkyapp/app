import { describe, it, expect, beforeEach, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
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
import { useTaskFieldsStore } from './taskFields'
import { useNotesStore } from './notes'
import { reloadSynced } from './reloadSynced'
import { flushPromises } from '@vue/test-utils'
import { __setRepository } from '@/storage'
import { SYNCED_TABLES } from '@/sync/tables'

describe('reloadSynced', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('reloads every store that mirrors a synced table', async () => {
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
    const taskFields = useTaskFieldsStore()
    const notes = useNotesStore()

    const spies = [
      vi.spyOn(workspaces, 'load').mockResolvedValue(undefined),
      vi.spyOn(workspaces, 'loadAll').mockResolvedValue(undefined),
      vi.spyOn(clients, 'load').mockResolvedValue(undefined),
      vi.spyOn(clients, 'loadAll').mockResolvedValue(undefined),
      vi.spyOn(projects, 'load').mockResolvedValue(undefined),
      vi.spyOn(projects, 'loadAll').mockResolvedValue(undefined),
      vi.spyOn(tasks, 'loadAll').mockResolvedValue(undefined),
      // Time entries from elsewhere change the per-task and "work today" totals.
      vi.spyOn(tasks, 'loadTotals').mockResolvedValue(undefined),
      vi.spyOn(tags, 'load').mockResolvedValue(undefined),
      vi.spyOn(tags, 'loadAll').mockResolvedValue(undefined),
      vi.spyOn(taskLinks, 'loadAll').mockResolvedValue(undefined),
      vi.spyOn(savedViews, 'load').mockResolvedValue(undefined),
      vi.spyOn(invoiceExports, 'load').mockResolvedValue(undefined),
      vi.spyOn(entries, 'reload').mockResolvedValue(undefined),
      // A break started or ended on another device.
      vi.spyOn(breaks, 'load').mockResolvedValue(undefined),
      // A task field defined, renamed or removed on another device.
      vi.spyOn(taskFields, 'loadAll').mockResolvedValue(undefined),
      // A note written, changed or copied on another device.
      vi.spyOn(notes, 'reload').mockResolvedValue(undefined),
    ]

    await reloadSynced()

    for (const spy of spies) expect(spy).toHaveBeenCalledTimes(1)
  })

  it('reloads only what shows the tables that changed', async () => {
    const tasks = useTasksStore()
    const load = vi.spyOn(tasks, 'loadAll').mockResolvedValue(undefined)
    const others = [
      vi.spyOn(tasks, 'loadTotals').mockResolvedValue(undefined),
      vi.spyOn(useClientsStore(), 'loadAll').mockResolvedValue(undefined),
      vi.spyOn(useNotesStore(), 'reload').mockResolvedValue(undefined),
    ]

    // a tag put on a task shows on the task
    await reloadSynced(new Set(['task_tags']))

    expect(load).toHaveBeenCalledTimes(1)
    for (const spy of others) expect(spy).not.toHaveBeenCalled()
  })

  /** Read by the screens themselves (`useSyncedChange`), or by the settings. */
  const NO_STORE = ['agent_work', 'task_field_values', 'account_settings']

  it.each(SYNCED_TABLES.filter((t) => !NO_STORE.includes(t)))(
    'reloads something for %s',
    async (table) => {
      const calls = vi.fn(async () => [])
      __setRepository(
        new Proxy({}, { get: (_, key) => (key === 'then' ? undefined : calls) }) as never,
      )
      // stores that re-read only what was asked for before
      useNotesStore().load()
      await flushPromises()
      calls.mockClear()

      await reloadSynced(new Set([table]))

      expect(calls).toHaveBeenCalled()
      __setRepository(null)
    },
  )
})
