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
      vi.spyOn(tasks, 'reload').mockResolvedValue(undefined),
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
})
