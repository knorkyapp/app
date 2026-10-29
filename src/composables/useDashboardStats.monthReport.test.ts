import { describe, it, expect, beforeEach } from 'vitest'
import { defineComponent } from 'vue'
import { mount, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import { __setRepository, getRepository } from '@/storage'
import { useDashboardStats } from './useDashboardStats'
import { ALL_SCOPE } from '@/utils/reportScope'
import { useClientsStore } from '@/stores/clients'
import { useWorkspacesStore } from '@/stores/workspaces'
import type { ClientReport } from '@/utils/monthReport'

// Exposes monthReport on the vm so a test can call it after mutating store
// state directly — the same trick `wrapper.vm.submit()` uses elsewhere in
// this codebase for methods a template has no reason to call itself.
const Harness = defineComponent({
  setup() {
    const { monthReport } = useDashboardStats(() => ALL_SCOPE)
    return { monthReport }
  },
  template: '<div />',
})

describe('useDashboardStats monthReport — deleted-ancestor rule', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    __setRepository(createMemoryAdapter())
  })

  // A device that was offline can still hold a live task under a project
  // whose client (or workspace) another device already deleted — the
  // cascade has not reached this row yet. Simulated here by dropping the
  // ancestor straight out of the store's own lookup, the same shape
  // `buildMetaIndex`'s tests use by omitting it from `MetaSources`, since
  // this adapter's own `deleteClient`/`deleteWorkspace` cascade to the task
  // and entry too and would stop the report from ever seeing this row.
  async function seedFinishedEntry() {
    const repo = await getRepository()
    const ws = await repo.createWorkspace({ name: 'Studio', color: '#333333' })
    const client = await repo.createClient({
      name: 'Acme',
      color: '#ff0000',
      icon: '🏢',
      workspaceId: ws.id,
    })
    const project = await repo.createProject({
      name: 'Website',
      color: '#00ff00',
      clientId: client.id,
      workspaceId: ws.id,
    })
    const task = await repo.createTask({ projectId: project.id, title: 'Build' })
    const start = new Date('2026-01-10T09:00:00.000Z')
    const end = new Date('2026-01-10T11:00:00.000Z')
    await repo.createEntry({
      taskId: task.id,
      startTime: start.toISOString(),
      endTime: end.toISOString(),
    })
    return { ws, client, project, task }
  }

  it('yields no ClientReport for a finished entry whose client is absent from the clients store', async () => {
    const { client } = await seedFinishedEntry()
    const wrapper = mount(Harness)
    await flushPromises()

    // sanity: with everything present, the client's time does show up
    const before = wrapper.vm.monthReport('2026-01') as ClientReport[]
    expect(before.some((c) => c.clientId === client.id)).toBe(true)

    useClientsStore().lookup.delete(client.id)

    const after = wrapper.vm.monthReport('2026-01') as ClientReport[]
    expect(after.some((c) => c.clientId === client.id)).toBe(false)
  })

  it('yields no ClientReport for a finished entry whose workspace is absent from the workspaces store', async () => {
    const { ws, client } = await seedFinishedEntry()
    const wrapper = mount(Harness)
    await flushPromises()

    const before = wrapper.vm.monthReport('2026-01') as ClientReport[]
    expect(before.some((c) => c.clientId === client.id)).toBe(true)

    useWorkspacesStore().lookup.delete(ws.id)

    const after = wrapper.vm.monthReport('2026-01') as ClientReport[]
    expect(after.some((c) => c.clientId === client.id)).toBe(false)
  })
})
