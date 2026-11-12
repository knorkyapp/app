// @vitest-environment node
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import { __setRepository } from '@/storage'
import { useTagsStore } from './tags'

describe('tagsStore', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    __setRepository(createMemoryAdapter())
  })

  it('loads an empty list initially', async () => {
    const store = useTagsStore()
    await store.load()
    expect(store.items).toEqual([])
    expect(store.loading).toBe(false)
  })

  it('creates a tag and reflects it in items', async () => {
    const store = useTagsStore()
    await store.create({ workspaceId: 'w1', name: 'urgent', color: '#ff0000' })
    expect(store.items).toHaveLength(1)
    expect(store.items[0].name).toBe('urgent')
  })

  it('loads active and all tags, and indexes them by id', async () => {
    const store = useTagsStore()
    const urgent = await store.create({ workspaceId: 'w1', name: 'urgent', color: '#ff0000' })
    const gone = await store.create({ workspaceId: 'w1', name: 'gone', color: '#00ff00' })
    await store.archive(gone!.id)
    await store.loadAll()

    expect(store.lookup.get(urgent!.id)?.name).toBe('urgent')
    expect(store.allItems.map((t) => t.archived)).toEqual([false, true]) // archived last
  })

  it('captures validation errors instead of throwing through load', async () => {
    const store = useTagsStore()
    await expect(store.create({ workspaceId: 'w1', name: '', color: 'red' })).rejects.toThrow()
    expect(store.error).not.toBeNull()
    expect(store.items).toHaveLength(0)
  })

  it('surfaces a repository failure through error instead of throwing', async () => {
    const repo = createMemoryAdapter()
    vi.spyOn(repo, 'listTags').mockRejectedValue(new Error('boom'))
    __setRepository(repo)

    const store = useTagsStore()
    await store.load()
    expect(store.error).toBeTruthy()
    expect(store.items).toEqual([])
  })

  it('archives a tag (drops from items)', async () => {
    const store = useTagsStore()
    await store.create({ workspaceId: 'w1', name: 'urgent', color: '#ff0000' })
    await store.archive(store.items[0].id)
    expect(store.items).toHaveLength(0)
  })

  it('remove() permanently deletes a tag (gone from allItems)', async () => {
    const store = useTagsStore()
    const t = await store.create({ workspaceId: 'w1', name: 'urgent', color: '#ff0000' })
    await store.remove(t!.id)
    await store.loadAll()
    expect(store.items).toHaveLength(0)
    expect(store.allItems).toHaveLength(0)
  })
})
