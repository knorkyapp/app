import { describe, it, expect, beforeEach, vi } from 'vitest'
import { defineComponent } from 'vue'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import type { Repository } from '@/storage/Repository'
import { integrationsChanged } from '@/integrations/revision'
import { useTaskLinksStore } from '@/stores/taskLinks'
import type { LinkResolver } from '@/utils/superProductivityImport'
import { usePendingLinkFill } from './usePendingLinkFill'

async function seedWaitingLink(repo: Repository): Promise<string> {
  const ws = await repo.createWorkspace({ name: 'W', color: '#000000' })
  const client = await repo.createClient({ name: 'C', color: '#000000', workspaceId: ws.id })
  const project = await repo.createProject({
    name: 'P',
    color: '#000000',
    clientId: client.id,
    workspaceId: ws.id,
  })
  const task = await repo.createTaskFromIssue(
    { projectId: project.id, title: 'Imported' },
    { source: 'linear', externalId: 'uuid-1' },
  )
  return task.id
}

const details = { identifier: 'ENG-1', url: 'https://linear.app/acme/issue/ENG-1' }

function mountHost(repo: Repository, resolver: () => LinkResolver) {
  const Host = defineComponent({
    setup: () => {
      usePendingLinkFill({ repository: async () => repo, resolver })
      return () => null
    },
  })
  return mount(Host)
}

describe('usePendingLinkFill', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('fills in waiting links at startup and shows them', async () => {
    const repo = createMemoryAdapter()
    const taskId = await seedWaitingLink(repo)
    const loadAll = vi.spyOn(useTaskLinksStore(), 'loadAll').mockResolvedValue()

    mountHost(repo, () => async () => details)
    await flushPromises()

    expect((await repo.getTaskLink(taskId))?.identifier).toBe('ENG-1')
    expect(loadAll).toHaveBeenCalledOnce()
  })

  /** The usual case: the backup was imported first, Linear connected after. */
  it('tries again with a new resolver when a tracker is connected', async () => {
    const repo = createMemoryAdapter()
    const taskId = await seedWaitingLink(repo)
    vi.spyOn(useTaskLinksStore(), 'loadAll').mockResolvedValue()
    let connected = false
    const resolver = vi.fn(() => async () => (connected ? details : null))

    mountHost(repo, resolver)
    await flushPromises()
    expect((await repo.getTaskLink(taskId))?.identifier).toBeNull()

    connected = true
    integrationsChanged()
    await flushPromises()

    expect((await repo.getTaskLink(taskId))?.identifier).toBe('ENG-1')
    expect(resolver).toHaveBeenCalledTimes(2)
  })

  it('runs once more after a run, never two at once', async () => {
    const repo = createMemoryAdapter()
    await seedWaitingLink(repo)
    let inFlight = 0
    let most = 0
    const resolver = vi.fn(() => async () => {
      inFlight++
      most = Math.max(most, inFlight)
      await new Promise((r) => setTimeout(r, 5))
      inFlight--
      return null
    })

    mountHost(repo, resolver)
    integrationsChanged()
    integrationsChanged()
    await vi.waitFor(() => expect(resolver).toHaveBeenCalledTimes(2))
    await new Promise((r) => setTimeout(r, 20))

    expect(resolver).toHaveBeenCalledTimes(2)
    expect(most).toBe(1)
  })
})
