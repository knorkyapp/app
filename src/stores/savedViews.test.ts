// @vitest-environment node
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import { __setRepository } from '@/storage'
import { useToastsStore } from '@/stores/toasts'
import { useSavedViewsStore } from './savedViews'

const query = { from: '2026-08-01T00:00:00.000Z', to: '2026-09-01T00:00:00.000Z' }

describe('savedViewsStore', () => {
  let repo: ReturnType<typeof createMemoryAdapter>

  beforeEach(() => {
    setActivePinia(createPinia())
    repo = createMemoryAdapter()
    __setRepository(repo)
  })

  async function seedTwoViews() {
    await repo.createSavedView({
      workspaceId: 'w1',
      name: 'August retainer',
      query,
      groupBy: ['client'],
      mode: 'overview',
    })
    await repo.createSavedView({
      workspaceId: 'w1',
      name: 'This week',
      query,
      groupBy: ['client'],
      mode: 'detailed',
    })
  }

  it('loads saved views and keeps them in repository order', async () => {
    await seedTwoViews()
    const store = useSavedViewsStore()
    await store.load()
    expect(store.items.map((v) => v.name)).toEqual(['August retainer', 'This week'])
  })

  it('reloads after create so the new view appears without a manual refresh', async () => {
    const store = useSavedViewsStore()
    await store.create({
      workspaceId: 'w1',
      name: 'New',
      query,
      groupBy: ['client'],
      mode: 'overview',
    })
    expect(store.items.some((v) => v.name === 'New')).toBe(true)
  })

  it('skips a view whose stored query is unusable and says so once', async () => {
    vi.spyOn(repo, 'listSavedViews').mockResolvedValue([
      {
        id: 'v1',
        workspaceId: 'w1',
        name: 'Good',
        query,
        groupBy: ['client'],
        mode: 'overview',
        sortOrder: 0,
        createdAt: 'x',
        updatedAt: 'x',
        deletedAt: null,
      },
      {
        id: 'v2',
        workspaceId: 'w1',
        name: 'Broken',
        query: null,
        groupBy: ['client'],
        mode: 'overview',
        sortOrder: 1,
        createdAt: 'x',
        updatedAt: 'x',
        deletedAt: null,
      },
      {
        id: 'v3',
        workspaceId: 'w1',
        name: 'BadGroup',
        query,
        groupBy: ['bogus'],
        mode: 'overview',
        sortOrder: 2,
        createdAt: 'x',
        updatedAt: 'x',
        deletedAt: null,
      },
    ])
    const toastSpy = vi.spyOn(useToastsStore(), 'show')

    const store = useSavedViewsStore()
    await store.load()

    expect(store.items.map((v) => v.name)).toEqual(['Good'])
    // one toast for the batch, not one per broken row
    expect(toastSpy).toHaveBeenCalledTimes(1)
  })

  it('does not toast when every stored view validates', async () => {
    await seedTwoViews()
    const toastSpy = vi.spyOn(useToastsStore(), 'show')
    const store = useSavedViewsStore()
    await store.load()
    expect(toastSpy).not.toHaveBeenCalled()
  })

  it('surfaces a repository failure through error instead of throwing', async () => {
    vi.spyOn(repo, 'listSavedViews').mockRejectedValue(new Error('boom'))
    const store = useSavedViewsStore()
    await store.load()
    expect(store.error).toBeTruthy()
    expect(store.items).toEqual([])
  })

  it('update() writes through the repository and reloads', async () => {
    await seedTwoViews()
    const store = useSavedViewsStore()
    await store.load()
    const view = store.items[0]
    await store.update({ ...view, name: 'Renamed' }, view)
    expect(store.items.find((v) => v.id === view.id)?.name).toBe('Renamed')
  })

  it('a save does not drop query fields this version does not know', async () => {
    await repo.createSavedView({
      workspaceId: 'w1',
      name: 'September',
      query: {
        from: '2026-09-01T00:00:00.000Z',
        to: '2026-10-01T00:00:00.000Z',
        invoiceState: 'unbilled',
      } as never,
      groupBy: ['client'],
      mode: 'overview',
    })

    const store = useSavedViewsStore()
    await store.load() // this is where the strip happened
    const loaded = store.items[0]
    await store.update({ ...loaded, name: 'Sept' }, loaded)
    await store.load()

    expect((store.items[0].query as Record<string, unknown>).invoiceState).toBe('unbilled')
  })

  it('remove() deletes a saved view and reloads', async () => {
    await seedTwoViews()
    const store = useSavedViewsStore()
    await store.load()
    const id = store.items[0].id
    await store.remove(id)
    expect(store.items.some((v) => v.id === id)).toBe(false)
  })

  it('keeps each view in the mode it was saved in', async () => {
    await seedTwoViews()
    const store = useSavedViewsStore()
    await store.load()
    expect(store.items.map((v) => v.mode)).toEqual(['overview', 'detailed'])
  })

  // `mode` shipped after the first saved views did, so rows written by the
  // older build have no mode column at all. Those are perfectly good views and
  // must survive — as Overview, the only mode they could have been saved in —
  // rather than being dropped as corrupt.
  it('reads a view stored before modes existed as an overview view', async () => {
    vi.spyOn(repo, 'listSavedViews').mockResolvedValue([
      {
        id: 'v1',
        workspaceId: 'w1',
        name: 'Legacy',
        query,
        groupBy: ['client'],
        mode: undefined,
        sortOrder: 0,
        createdAt: 'x',
        updatedAt: 'x',
        deletedAt: null,
      },
    ])
    const toastSpy = vi.spyOn(useToastsStore(), 'show')
    const store = useSavedViewsStore()
    await store.load()

    expect(store.items.map((v) => v.mode)).toEqual(['overview'])
    // degraded, not skipped: no "could not be loaded" toast
    expect(toastSpy).not.toHaveBeenCalled()
  })

  it('forWorkspace() returns only the views belonging to that workspace', async () => {
    await seedTwoViews()
    await repo.createSavedView({
      workspaceId: 'w2',
      name: 'Other workspace',
      query,
      groupBy: ['client'],
      mode: 'overview',
    })
    const store = useSavedViewsStore()
    await store.load()

    expect(store.forWorkspace('w1').map((v) => v.name)).toEqual(['August retainer', 'This week'])
    expect(store.forWorkspace('w2').map((v) => v.name)).toEqual(['Other workspace'])
    expect(store.forWorkspace('nope')).toEqual([])
  })
})
