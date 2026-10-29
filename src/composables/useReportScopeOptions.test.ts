import { describe, it, expect, beforeEach } from 'vitest'
import { defineComponent } from 'vue'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import { __setRepository, getRepository } from '@/storage'
import { useClientsStore } from '@/stores/clients'
import { useProjectsStore } from '@/stores/projects'
import { useWorkspacesStore } from '@/stores/workspaces'
import { ALL_ID, ALL_SCOPE, type ReportScope } from '@/utils/reportScope'
import { useReportScopeOptions } from './useReportScopeOptions'

const ids = (options: { id: string }[]) => options.map((o) => o.id)

async function seed() {
  const repo = await getRepository()
  const w1 = await repo.createWorkspace({ name: 'One', color: '#111111' })
  const w2 = await repo.createWorkspace({ name: 'Two', color: '#222222' })
  const c1 = await repo.createClient({ name: 'Acme', color: '#ff0000', workspaceId: w1.id })
  const c2 = await repo.createClient({ name: 'Beta', color: '#00ff00', workspaceId: w2.id })
  const gone = await repo.createClient({ name: 'Old', color: '#0000ff', workspaceId: w1.id })
  await repo.updateClient({ ...gone, archived: true }, gone)
  const p1 = await repo.createProject({
    name: 'Web',
    color: '#ff0000',
    clientId: c1.id,
    workspaceId: w1.id,
  })
  const loose1 = await repo.createProject({
    name: 'Own',
    color: '#ff0000',
    clientId: null,
    workspaceId: w1.id,
  })
  const loose2 = await repo.createProject({
    name: 'Side',
    color: '#ff0000',
    clientId: null,
    workspaceId: w2.id,
  })
  // the lists (load) and the lookups, archived included (loadAll)
  await Promise.all(
    [useWorkspacesStore(), useClientsStore(), useProjectsStore()].flatMap((store) => [
      store.load(),
      store.loadAll(),
    ]),
  )
  return { w1, w2, c1, c2, gone, p1, loose1, loose2 }
}

// the composable needs a component around it, for its translations
function optionsFor(scope: ReportScope) {
  let options!: ReturnType<typeof useReportScopeOptions>
  mount(
    defineComponent({
      setup() {
        options = useReportScopeOptions(() => scope)
        return () => null
      },
    }),
  )
  return { options }
}

describe('useReportScopeOptions', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    __setRepository(createMemoryAdapter())
  })

  it('offers "All" first in every box', async () => {
    await seed()
    const { options } = optionsFor(ALL_SCOPE)
    expect(options.workspaceOptions.value[0]).toEqual({ id: ALL_ID, label: 'All workspaces' })
    expect(options.clientOptions.value[0]).toEqual({ id: ALL_ID, label: 'All clients' })
    expect(options.projectOptions.value[0]).toEqual({ id: ALL_ID, label: 'All projects' })
  })

  it("offers only the chosen workspace's active clients", async () => {
    const { w1, c1, c2 } = await seed()
    expect(ids(optionsFor(ALL_SCOPE).options.clientOptions.value)).toEqual([ALL_ID, c1.id, c2.id])
    const { options } = optionsFor({ ...ALL_SCOPE, workspaceId: w1.id })
    expect(ids(options.clientOptions.value)).toEqual([ALL_ID, c1.id])
  })

  it("offers a client's projects, or projects without a client when none is chosen", async () => {
    const { w2, c1, p1, loose1, loose2 } = await seed()
    expect(ids(optionsFor({ ...ALL_SCOPE, clientId: c1.id }).options.projectOptions.value)).toEqual(
      [ALL_ID, p1.id],
    )
    expect(ids(optionsFor(ALL_SCOPE).options.projectOptions.value)).toEqual([
      ALL_ID,
      loose1.id,
      loose2.id,
    ])
    expect(
      ids(optionsFor({ ...ALL_SCOPE, workspaceId: w2.id }).options.projectOptions.value),
    ).toEqual([ALL_ID, loose2.id])
  })

  it('still names an archived client the address chose', async () => {
    const { gone } = await seed()
    const { options } = optionsFor({ ...ALL_SCOPE, clientId: gone.id })
    expect(options.clientOptions.value.map((o) => o.label)).toContain('Old')
  })

  it('hides the workspace box with a single workspace', async () => {
    const repo = await getRepository()
    await repo.createWorkspace({ name: 'Only', color: '#111111' })
    await useWorkspacesStore().load()
    expect(optionsFor(ALL_SCOPE).options.showWorkspace.value).toBe(false)
  })
})
