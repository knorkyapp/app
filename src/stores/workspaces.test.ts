import { describe, it, expect, beforeEach, vi } from 'vitest'
import { flushPromises } from '@vue/test-utils'
import { setActivePinia, createPinia } from 'pinia'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import { __setRepository, getRepository } from '@/storage'
import { i18n } from '@/i18n'
import { useWorkspacesStore } from './workspaces'
import { useNotesStore } from './notes'

describe('useWorkspacesStore loadAll', () => {
  it('never lets an older read overwrite a newer one', async () => {
    setActivePinia(createPinia())
    const memory = createMemoryAdapter()
    __setRepository(memory)
    const first = await memory.createWorkspace({ name: 'Private', color: '#3257e8' })
    const store = useWorkspacesStore()
    const real = memory.listAllWorkspaces.bind(memory)
    const stale = await real()
    let finishOlder: (rows: typeof stale) => void = () => {}
    memory.listAllWorkspaces = () => new Promise((resolve) => (finishOlder = resolve))
    const older = store.loadAll()
    await flushPromises()

    memory.listAllWorkspaces = real
    await memory.updateWorkspace({ ...first, inDailyTotal: false }, first)
    await store.loadAll()
    expect(store.lookup.get(first.id)?.inDailyTotal).toBe(false)

    finishOlder(stale)
    await older
    expect(store.lookup.get(first.id)?.inDailyTotal).toBe(false)
  })
})

describe('workspacesStore', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    __setRepository(createMemoryAdapter())
  })

  it('loads an empty list initially', async () => {
    const store = useWorkspacesStore()
    await store.load()
    expect(store.items).toEqual([])
    expect(store.loading).toBe(false)
  })

  it('creates a workspace and reflects it in items', async () => {
    const store = useWorkspacesStore()
    await store.create({ name: 'Acme', color: '#ff0000' })
    expect(store.items).toHaveLength(1)
    expect(store.items[0].name).toBe('Acme')
  })

  it('captures validation errors instead of throwing through load', async () => {
    const store = useWorkspacesStore()
    await expect(store.create({ name: '', color: 'red' })).rejects.toThrow()
    expect(store.error).not.toBeNull()
    expect(store.items).toHaveLength(0)
  })

  it('archives a workspace (drops from items)', async () => {
    const store = useWorkspacesStore()
    await store.create({ name: 'Acme', color: '#ff0000' })
    await store.archive(store.items[0].id)
    expect(store.items).toHaveLength(0)
  })

  it('loadAll fills the lookup including archived', async () => {
    const store = useWorkspacesStore()
    await store.create({ name: 'Active', color: '#ff0000' })
    await store.create({ name: 'Gone', color: '#00ff00' })
    await store.archive(store.items[1] ? store.items[1].id : store.items[0].id)
    await store.loadAll()
    expect(store.lookup.size).toBe(2) // archived still present in lookup
  })

  it('remove() permanently deletes a workspace (gone from allItems)', async () => {
    const store = useWorkspacesStore()
    const w = await store.create({ name: 'Acme', color: '#ff0000' })
    await store.remove(w!.id)
    await store.loadAll()
    expect(store.items).toHaveLength(0)
    expect(store.allItems).toHaveLength(0)
  })

  it('remove() takes the notes of the workspace off the screen', async () => {
    const workspaces = useWorkspacesStore()
    const notes = useNotesStore()
    const gone = await workspaces.create({ name: 'Gone', color: '#ff0000' })
    const kept = await workspaces.create({ name: 'Kept', color: '#00ff00' })
    const base = { type: 'normal' as const, body: '', noteDate: '2026-12-17' }
    for (const [title, w] of [
      ['in gone', gone],
      ['in kept', kept],
    ] as const) {
      await notes.create({ ...base, title, workspaceId: w.id, clientId: null, projectId: null })
    }
    await workspaces.remove(gone.id)
    expect(notes.items.map((n) => n.title)).toEqual(['in kept'])
  })

  it('allItems lists active first then archived', async () => {
    const store = useWorkspacesStore()
    const active = await store.create({ name: 'Active', color: '#ff0000' })
    const gone = await store.create({ name: 'Gone', color: '#00ff00' })
    await store.archive(gone!.id)

    expect(store.items.map((w) => w.name)).toEqual(['Active']) // active only
    expect(store.allItems.map((w) => w.name)).toEqual(['Active', 'Gone']) // archived last
    expect(store.allItems.find((w) => w.id === active!.id)?.archived).toBe(false)
    expect(store.allItems.find((w) => w.id === gone!.id)?.archived).toBe(true)
  })

  describe('ensureDefault', () => {
    it('creates a default workspace when none exists', async () => {
      const store = useWorkspacesStore()
      const w = await store.ensureDefault()
      expect(w.name).toBe('My Workspace')
      expect(store.allItems).toHaveLength(1)
    })

    it("names it in the user's language", async () => {
      i18n.global.locale.value = 'de'
      try {
        expect((await useWorkspacesStore().ensureDefault()).name).toBe('Mein Arbeitsbereich')
      } finally {
        i18n.global.locale.value = 'en'
      }
    })

    it('returns the existing workspace when one is already present', async () => {
      const store = useWorkspacesStore()
      const created = await store.create({ name: 'Existing', color: '#00ff00' })
      const w = await store.ensureDefault()
      expect(w.id).toBe(created!.id)
      expect(store.allItems).toHaveLength(1)
    })

    it('makes none when the workspaces could not be read', async () => {
      const repo = await getRepository()
      vi.spyOn(repo, 'listAllWorkspaces').mockRejectedValue(new Error('the database is busy'))
      const create = vi.spyOn(repo, 'createWorkspace')
      await expect(useWorkspacesStore().ensureDefault()).rejects.toThrow('the database is busy')
      expect(create).not.toHaveBeenCalled()
    })

    it("makes none while another read of the account's own is still on its way", async () => {
      const repo = await getRepository()
      const own = await repo.createWorkspace({ name: 'Own', color: '#00ff00' })
      const create = vi.spyOn(repo, 'createWorkspace')
      const store = useWorkspacesStore()
      const list = repo.listAllWorkspaces.bind(repo)
      let answer = () => {}
      const held = new Promise<void>((resolve) => (answer = resolve))
      let calls = 0
      // the reload after a sync begins a newer read, and that one is slow
      vi.spyOn(repo, 'listAllWorkspaces').mockImplementation(async () => {
        if (++calls === 1) void store.loadAll()
        else await held
        return list()
      })
      const asked = store.ensureDefault()
      await new Promise((resolve) => setTimeout(resolve, 0))
      answer()
      expect((await asked).id).toBe(own.id)
      expect(create).not.toHaveBeenCalled()
    })
  })
})
