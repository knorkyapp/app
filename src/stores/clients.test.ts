import { describe, it, expect, beforeEach } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import { __setRepository } from '@/storage'
import { useClientsStore } from './clients'
import { useNotesStore } from './notes'
import { useProjectsStore } from './projects'

describe('clientsStore', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    __setRepository(createMemoryAdapter())
  })

  it('loads an empty list initially', async () => {
    const store = useClientsStore()
    await store.load()
    expect(store.items).toEqual([])
    expect(store.loading).toBe(false)
  })

  it('creates a client and reflects it in items', async () => {
    const store = useClientsStore()
    await store.create({ workspaceId: 'w1', name: 'Acme', color: '#ff0000' })
    expect(store.items).toHaveLength(1)
    expect(store.items[0].name).toBe('Acme')
  })

  it('captures validation errors instead of throwing through load', async () => {
    const store = useClientsStore()
    await expect(store.create({ workspaceId: 'w1', name: '', color: 'red' })).rejects.toThrow()
    expect(store.error).not.toBeNull()
    expect(store.items).toHaveLength(0)
  })

  it('archives a client (drops from items)', async () => {
    const store = useClientsStore()
    await store.create({ workspaceId: 'w1', name: 'Acme', color: '#ff0000' })
    await store.archive(store.items[0].id)
    expect(store.items).toHaveLength(0)
  })

  it('loadAll fills the lookup including archived', async () => {
    const store = useClientsStore()
    await store.create({ workspaceId: 'w1', name: 'Active', color: '#ff0000' })
    await store.create({ workspaceId: 'w1', name: 'Gone', color: '#00ff00' })
    await store.archive(store.items[1] ? store.items[1].id : store.items[0].id)
    await store.loadAll()
    expect(store.lookup.size).toBe(2) // archived still present in lookup
  })

  it('remove() permanently deletes a client (gone from allItems)', async () => {
    const store = useClientsStore()
    const c = await store.create({ workspaceId: 'w1', name: 'Acme', color: '#ff0000' })
    await store.remove(c!.id)
    await store.loadAll()
    expect(store.items).toHaveLength(0)
    expect(store.allItems).toHaveLength(0)
  })

  it('remove() takes the notes of the client and of its projects off the screen', async () => {
    const repo = createMemoryAdapter()
    __setRepository(repo)
    const clients = useClientsStore()
    const notes = useNotesStore()
    const ws = await repo.createWorkspace({ name: 'W', color: '#000000' })
    const c = await clients.create({ workspaceId: ws.id, name: 'Acme', color: '#ff0000' })
    const other = await clients.create({ workspaceId: ws.id, name: 'Other', color: '#ff0000' })
    const p = await useProjectsStore().create({
      workspaceId: ws.id,
      clientId: c.id,
      name: 'P',
      color: '#00ff00',
    })
    const base = { workspaceId: ws.id, type: 'normal' as const, body: '', noteDate: '2026-12-17' }
    await notes.create({ ...base, title: 'own', clientId: c.id, projectId: null })
    await notes.create({ ...base, title: 'in project', clientId: null, projectId: p.id })
    await notes.create({ ...base, title: 'other', clientId: other.id, projectId: null })
    await notes.create({ ...base, title: 'loose', clientId: null, projectId: null })
    await clients.remove(c.id)
    expect(notes.items.map((n) => n.title).sort()).toEqual(['loose', 'other'])
  })

  it('allItems lists active first then archived', async () => {
    const store = useClientsStore()
    const active = await store.create({ workspaceId: 'w1', name: 'Active', color: '#ff0000' })
    const gone = await store.create({ workspaceId: 'w1', name: 'Gone', color: '#00ff00' })
    await store.archive(gone!.id)

    expect(store.items.map((c) => c.name)).toEqual(['Active']) // active only
    expect(store.allItems.map((c) => c.name)).toEqual(['Active', 'Gone']) // archived last
    expect(store.allItems.find((c) => c.id === active!.id)?.archived).toBe(false)
    expect(store.allItems.find((c) => c.id === gone!.id)?.archived).toBe(true)
  })
})
