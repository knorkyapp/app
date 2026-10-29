import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { effectScope, nextTick, type EffectScope } from 'vue'
import { flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { useClientsStore } from '@/stores/clients'
import { useProjectsStore } from '@/stores/projects'
import { useSyncStore } from '@/stores/sync'
import { useViewStore } from '@/stores/view'
import type { Client, Project } from '@/domain/types'
import { __setRepository } from '@/storage'
import type { Repository } from '@/storage/Repository'
import { LAST_SCOPE_KEY, useScopeRestore } from './useScopeRestore'

const STAMP = '2026-10-01T00:00:00.000Z'
const client = (id: string, workspaceId = 'w1') =>
  ({ id, workspaceId, name: id, color: '#333', archived: false, goals: [] }) as unknown as Client
const project = (id: string, clientId: string | null, workspaceId = 'w1') =>
  ({
    id,
    workspaceId,
    clientId,
    name: id,
    color: '#333',
    hourlyRateCents: null,
    archived: false,
    createdAt: STAMP,
    updatedAt: STAMP,
    deletedAt: null,
  }) as Project

let scope: EffectScope

/** The stores as they are once loaded, holding these. */
function data(clients: Client[], projects: Project[]) {
  const c = useClientsStore()
  c.items = clients
  c.loaded = true
  const p = useProjectsStore()
  p.items = projects
  p.loaded = true
}
/** Starts the restore on a device whose time was last tracked on `lastTracked`. */
async function start(lastTracked: string | null = null) {
  __setRepository({ lastTrackedProjectId: async () => lastTracked } as unknown as Repository)
  scope = effectScope()
  scope.run(() => useScopeRestore())
  await flushPromises()
}

describe('useScopeRestore', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    localStorage.clear()
  })
  afterEach(() => {
    scope?.stop()
    vi.restoreAllMocks()
    __setRepository(null)
  })

  it('opens on the client and project used last, not the first one', async () => {
    localStorage.setItem(
      LAST_SCOPE_KEY,
      JSON.stringify({ kind: 'client', id: 'c2', projectId: 'p2' }),
    )
    data([client('c1'), client('c2', 'w2')], [project('p1', 'c1'), project('p2', 'c2', 'w2')])
    await start()

    const view = useViewStore()
    expect(view.selectedClientId).toBe('c2')
    expect(view.selectedProjectId).toBe('p2')
    expect(view.selectedWorkspaceId).toBe('w2')
  })

  it('opens where time was tracked last, not on the client looked at or made last', async () => {
    // a client just made is shown at once, and so remembered as the one used last
    localStorage.setItem(
      LAST_SCOPE_KEY,
      JSON.stringify({ kind: 'client', id: 'new', projectId: 'all' }),
    )
    data(
      [client('c1'), client('new'), client('worked', 'w2')],
      [project('p1', 'c1'), project('site', 'worked', 'w2')],
    )
    await start('site')

    const view = useViewStore()
    expect(view.selectedClientId).toBe('worked')
    expect(view.selectedProjectId).toBe('site')
    expect(view.selectedWorkspaceId).toBe('w2')
  })

  it('opens on a project without a client when time was tracked there last', async () => {
    data([client('c1')], [project('garden', null)])
    await start('garden')
    expect(useViewStore().selectedLooseProjectId).toBe('garden')
  })

  it('opens on the one used last when the tracked one is archived or gone', async () => {
    localStorage.setItem(
      LAST_SCOPE_KEY,
      JSON.stringify({ kind: 'client', id: 'c2', projectId: 'all' }),
    )
    data([client('c1'), client('c2')], [project('p2', 'c2')]) // 'old' is not among the active
    await start('old')
    expect(useViewStore().selectedClientId).toBe('c2')
  })

  it('waits for where time was tracked last before it picks anything', async () => {
    let answer: (id: string | null) => void = () => {}
    __setRepository({
      lastTrackedProjectId: () => new Promise((resolve) => (answer = resolve)),
    } as unknown as Repository)
    data([client('c1'), client('c2')], [project('p2', 'c2')])
    scope = effectScope()
    scope.run(() => useScopeRestore())
    await flushPromises()
    const view = useViewStore()
    expect(view.selectedClientId).toBeNull()

    answer('p2')
    await flushPromises()
    expect(view.selectedClientId).toBe('c2')
  })

  it('opens on the one used last when the tracked one cannot be read', async () => {
    __setRepository({
      lastTrackedProjectId: () => Promise.reject(new Error('locked')),
    } as unknown as Repository)
    localStorage.setItem(
      LAST_SCOPE_KEY,
      JSON.stringify({ kind: 'client', id: 'c2', projectId: 'all' }),
    )
    data([client('c1'), client('c2')], [])
    scope = effectScope()
    scope.run(() => useScopeRestore())
    await flushPromises()
    expect(useViewStore().selectedClientId).toBe('c2')
  })

  it('opens on the project without a client used last', async () => {
    localStorage.setItem(LAST_SCOPE_KEY, JSON.stringify({ kind: 'project', id: 'garden' }))
    data([client('c1')], [project('garden', null)])
    await start()
    expect(useViewStore().selectedLooseProjectId).toBe('garden')
  })

  it('waits for a sign-in download, then opens on the last one once it is in', async () => {
    localStorage.setItem(
      LAST_SCOPE_KEY,
      JSON.stringify({ kind: 'client', id: 'c2', projectId: 'all' }),
    )
    const sync = useSyncStore()
    sync.firstSyncWaiting = true // just signed in: the account is downloading
    data([], [])
    await start()
    const view = useViewStore()

    // the first rows arrive, but not yet the client used last
    data([client('c1')], [])
    await nextTick()
    expect(view.selectedClientId).toBeNull()

    data([client('c1'), client('c2')], [])
    sync.firstSyncWaiting = false
    await flushPromises()
    expect(view.selectedClientId).toBe('c2')
  })

  it('falls back to the first client, then to the first project without one', async () => {
    localStorage.setItem(
      LAST_SCOPE_KEY,
      JSON.stringify({ kind: 'client', id: 'gone', projectId: 'all' }),
    )
    data([client('c1')], [project('garden', null)])
    await start()
    expect(useViewStore().selectedClientId).toBe('c1')

    scope.stop()
    setActivePinia(createPinia())
    data([], [project('garden', null)])
    await start()
    expect(useViewStore().selectedLooseProjectId).toBe('garden')
  })

  it('moves off a client deleted on another device, to the next one', async () => {
    data([client('c1'), client('c2')], [])
    await start()
    const view = useViewStore()
    view.selectClient('c2')
    await nextTick()

    data([client('c1')], []) // sync took c2 away
    await nextTick()
    expect(view.selectedClientId).toBe('c1')
  })

  it('selects nothing once everything is gone, rather than a deleted client', async () => {
    data([client('c1')], [project('garden', null)])
    await start()
    const view = useViewStore()
    view.selectLooseProject('garden')
    await nextTick()

    data([], []) // all of the account's data deleted
    await nextTick()
    expect(view.selectedLooseProjectId).toBeNull()
    expect(view.selectedClientId).toBeNull()
  })

  it('stays on an archived client: archived is not gone', async () => {
    const archived = { ...client('old'), archived: true } as Client
    data([client('c1')], [])
    useClientsStore().lookup = new Map([
      ['c1', client('c1')],
      ['old', archived],
    ])
    await start()
    const view = useViewStore()
    view.selectClient('old')
    await nextTick()
    expect(view.selectedClientId).toBe('old')
  })

  it('remembers every pick for the next launch', async () => {
    data([client('c1'), client('c2')], [project('p3', 'c2'), project('garden', null)])
    await start()
    const view = useViewStore()
    view.selectClient('c2')
    view.selectProject('p3')
    await nextTick()
    expect(JSON.parse(localStorage.getItem(LAST_SCOPE_KEY)!)).toEqual({
      kind: 'client',
      id: 'c2',
      projectId: 'p3',
    })

    view.selectLooseProject('garden')
    await nextTick()
    expect(JSON.parse(localStorage.getItem(LAST_SCOPE_KEY)!)).toEqual({
      kind: 'project',
      id: 'garden',
    })
  })

  it('still opens on something when the browser refuses its storage', async () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('denied', 'SecurityError')
    })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('denied', 'SecurityError')
    })
    data([client('c1')], [])
    await start()
    expect(useViewStore().selectedClientId).toBe('c1')
  })
})
