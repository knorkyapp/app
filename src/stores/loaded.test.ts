// @vitest-environment node
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import { __setRepository } from '@/storage'
import type { Repository } from '@/storage/Repository'
import { useClientsStore } from './clients'
import { useProjectsStore } from './projects'
import { useWorkspacesStore } from './workspaces'
import { useSyncStore, type SyncStatusView } from './sync'
import { useDataLoading } from '@/composables/useDataLoading'

// `loaded` tells "not read yet" apart from "there are none", which is what
// lets a screen show a loading indicator instead of an empty-list message.
const STORES = [
  { name: 'clients', use: useClientsStore, list: 'listClients' },
  { name: 'projects', use: useProjectsStore, list: 'listProjects' },
  { name: 'workspaces', use: useWorkspacesStore, list: 'listWorkspaces' },
] as const

beforeEach(() => {
  setActivePinia(createPinia())
  __setRepository(createMemoryAdapter())
})
afterEach(() => __setRepository(null))

describe.each(STORES)('the $name store', ({ use, list }) => {
  it('is not loaded until its first load has finished', async () => {
    const store = use()
    expect(store.loaded).toBe(false)
    await store.load()
    expect(store.loaded).toBe(true)
  })

  it('counts a failed load as finished, so the screen does not spin forever', async () => {
    const repo = createMemoryAdapter()
    vi.spyOn(repo, list).mockRejectedValue(new Error('disk gone'))
    __setRepository(repo as Repository)
    const store = use()
    await store.load()
    expect(store.error).toBe('disk gone')
    expect(store.loaded).toBe(true)
  })
})

describe('useDataLoading', () => {
  it('is loading until the store has loaded, then not', async () => {
    const loading = useDataLoading()
    expect(loading.clients.value).toBe(true)
    await useClientsStore().load()
    expect(loading.clients.value).toBe(false)
  })

  it('is loading while the first sync after sign-in is still downloading', async () => {
    const loading = useDataLoading()
    await Promise.all([
      useClientsStore().load(),
      useProjectsStore().load(),
      useWorkspacesStore().load(),
    ])
    useSyncStore().firstSyncWaiting = true
    expect(loading.clients.value).toBe(true)
    expect(loading.projects.value).toBe(true)
    expect(loading.workspaces.value).toBe(true)
  })

  it.each(['offline', 'signin', 'stuck', 'paused', 'switched', 'off'] as const)(
    'stops waiting when the sync is %s: the download cannot finish, so no endless spinner',
    async (state) => {
      const loading = useDataLoading()
      await useClientsStore().load()
      const sync = useSyncStore()
      sync.firstSyncWaiting = true
      sync.status = { ...status(), state }
      expect(loading.clients.value).toBe(false)
    },
  )

  it('keeps waiting while the sync is connecting or online', async () => {
    const loading = useDataLoading()
    await useClientsStore().load()
    const sync = useSyncStore()
    sync.firstSyncWaiting = true
    sync.status = { ...status(), state: 'connecting' }
    expect(loading.clients.value).toBe(true)
    sync.status = { ...status(), state: 'online', downloading: true }
    expect(loading.clients.value).toBe(true)
  })
})

function status(): SyncStatusView {
  return {
    state: 'online',
    uploading: false,
    downloading: false,
    lastSyncedAt: null,
    pending: 0,
    rejections: 0,
    message: null,
  }
}
