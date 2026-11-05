import { describe, it, expect, beforeEach } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import { __setRepository, getRepository } from '@/storage'
import { useProjectsStore } from './projects'

describe('projectsStore', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    __setRepository(createMemoryAdapter())
  })

  it('creates a project (nullable client) and lists it', async () => {
    const store = useProjectsStore()
    await store.create({ workspaceId: 'w1', name: 'Website', color: '#00ff00' })
    expect(store.items).toHaveLength(1)
    expect(store.items[0].clientId).toBeNull()
  })

  // the title bar's total reads it to find the workspace of a task's project
  it('keeps the lookup current when a project is created or moves to a client', async () => {
    const store = useProjectsStore()
    const created = await store.create({ workspaceId: 'w1', name: 'New', color: '#00ff00' })
    expect(store.lookup.get(created.id)?.clientId).toBeNull()

    const repo = await getRepository()
    const client = await repo.createClient({ workspaceId: 'w1', name: 'Acme', color: '#ff0000' })
    await store.update({ ...created, clientId: client.id }, created)
    expect(store.lookup.get(created.id)?.clientId).toBe(client.id)
  })

  it('archives a project', async () => {
    const store = useProjectsStore()
    await store.create({ workspaceId: 'w1', name: 'Website', color: '#00ff00' })
    await store.archive(store.items[0].id)
    expect(store.items).toHaveLength(0)
  })

  it('loadAll fills the lookup including archived', async () => {
    const store = useProjectsStore()
    await store.create({ workspaceId: 'w1', name: 'Active', color: '#ff0000' })
    await store.create({ workspaceId: 'w1', name: 'Gone', color: '#00ff00' })
    await store.archive(store.items[1] ? store.items[1].id : store.items[0].id)
    await store.loadAll()
    expect(store.lookup.size).toBe(2)
  })
})
