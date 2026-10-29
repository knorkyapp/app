import { describe, it, expect, beforeEach } from 'vitest'
import { defineComponent, nextTick, ref } from 'vue'
import { mount, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import { __setRepository, getRepository } from '@/storage'
import { useClientsStore } from '@/stores/clients'
import { useProjectsStore } from '@/stores/projects'
import { useViewStore } from '@/stores/view'
import { ALL_SCOPE, type ReportScope } from '@/utils/reportScope'
import { useReportScopeSync } from './useReportScopeSync'

async function seed() {
  const repo = await getRepository()
  const ws = await repo.createWorkspace({ name: 'One', color: '#111111' })
  const c1 = await repo.createClient({ name: 'Acme', color: '#ff0000', workspaceId: ws.id })
  const p1 = await repo.createProject({
    name: 'Web',
    color: '#ff0000',
    clientId: c1.id,
    workspaceId: ws.id,
  })
  const loose = await repo.createProject({
    name: 'Own',
    color: '#ff0000',
    clientId: null,
    workspaceId: ws.id,
  })
  return { ws, c1, p1, loose }
}

const loadStores = () => Promise.all([useClientsStore().loadAll(), useProjectsStore().loadAll()])

function syncWith(initial: ReportScope) {
  const scope = ref(initial)
  mount(
    defineComponent({
      setup() {
        useReportScopeSync(() => scope.value)
        return () => null
      },
    }),
  )
  return scope
}

describe('useReportScopeSync', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    __setRepository(createMemoryAdapter())
  })

  it('selects the client, its project tab and its workspace in the app', async () => {
    const { ws, c1, p1 } = await seed()
    await loadStores()
    syncWith({ ...ALL_SCOPE, clientId: c1.id, projectId: p1.id })
    await nextTick()
    const view = useViewStore()
    expect(view.selectedClientId).toBe(c1.id)
    expect(view.selectedProjectId).toBe(p1.id)
    expect(view.selectedWorkspaceId).toBe(ws.id)
  })

  it('selects a project without a client', async () => {
    const { loose } = await seed()
    await loadStores()
    syncWith({ ...ALL_SCOPE, projectId: loose.id })
    await nextTick()
    expect(useViewStore().selectedLooseProjectId).toBe(loose.id)
  })

  it("puts the app on all of a client's projects when the report shows all of them", async () => {
    const { c1, p1 } = await seed()
    await loadStores()
    const view = useViewStore()
    view.selectClient(c1.id)
    view.selectProject(p1.id)
    syncWith({ ...ALL_SCOPE, clientId: c1.id })
    await nextTick()
    expect(view.selectedProjectId).toBe('all')
  })

  it('leaves the app alone for a workspace alone, for "All" and for an unknown client', async () => {
    const { ws, c1 } = await seed()
    await loadStores()
    const view = useViewStore()
    view.selectClient(c1.id)
    const scope = syncWith({ ...ALL_SCOPE, workspaceId: ws.id })
    await nextTick()
    scope.value = ALL_SCOPE
    await nextTick()
    scope.value = { ...ALL_SCOPE, clientId: 'gone' }
    await nextTick()
    expect(view.selectedClientId).toBe(c1.id)
    expect(view.selectedWorkspaceId).toBe(null)
  })

  it("does not undo the user's own pick in the app when the data reloads", async () => {
    const { c1 } = await seed()
    await loadStores()
    syncWith({ ...ALL_SCOPE, clientId: c1.id })
    await nextTick()
    const view = useViewStore()
    view.selectWorkspace('other') // a workspace clicked in the sidebar, no navigation
    await loadStores() // another device's change reloads the lookups
    await flushPromises()
    expect(view.selectedWorkspaceId).toBe('other')
  })

  it('keeps an address client while clients are still loading, and follows once known', async () => {
    const { c1 } = await seed()
    syncWith({ ...ALL_SCOPE, clientId: c1.id })
    await nextTick()
    expect(useViewStore().selectedClientId).toBe(null)
    await loadStores()
    await flushPromises()
    expect(useViewStore().selectedClientId).toBe(c1.id)
  })
})
