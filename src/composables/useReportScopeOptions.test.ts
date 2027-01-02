import { describe, it, expect, beforeEach } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import { __setRepository, getRepository } from '@/storage'
import { useClientsStore } from '@/stores/clients'
import { useProjectsStore } from '@/stores/projects'
import { useWorkspacesStore } from '@/stores/workspaces'
import { ALL_SCOPE } from '@/utils/reportScope'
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

describe('useReportScopeOptions', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    __setRepository(createMemoryAdapter())
  })

  it('offers what is active', async () => {
    const { w1, w2, c1, c2, p1, loose1, loose2 } = await seed()
    const options = useReportScopeOptions(() => ALL_SCOPE)
    expect(ids(options.workspaces.value)).toEqual([w1.id, w2.id])
    expect(ids(options.clients.value)).toEqual([c1.id, c2.id])
    expect(ids(options.projects.value).sort()).toEqual([p1.id, loose1.id, loose2.id].sort())
  })

  it('keeps an archived client the address chose', async () => {
    const { gone } = await seed()
    const options = useReportScopeOptions(() => ({ ...ALL_SCOPE, clientId: gone.id }))
    expect(ids(options.clients.value)).toContain(gone.id)
  })
})
