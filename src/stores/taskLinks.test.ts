import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import { __setRepository, getRepository } from '@/storage'
import { useTaskLinksStore } from './taskLinks'

const link = {
  source: 'linear' as const,
  externalId: 'uuid-1',
  identifier: 'ENG-214',
  url: 'https://linear.app/acme/issue/ENG-214',
}

describe('taskLinks store', () => {
  let projectId: string

  beforeEach(async () => {
    setActivePinia(createPinia())
    __setRepository(createMemoryAdapter())
    const repo = await getRepository()
    projectId = (await repo.createProject({ name: 'Web', color: '#00ff00', workspaceId: 'w1' })).id
  })
  afterEach(() => __setRepository(null))

  it('creates a linked task and indexes it both ways', async () => {
    const store = useTaskLinksStore()
    const task = await store.createFromIssue({ projectId, title: 'Fix login' }, link)

    expect(store.linkFor(task.id)?.identifier).toBe('ENG-214')
    expect(store.taskForIssue('linear', 'uuid-1')).toBe(task.id)
  })

  it('reports no task for an unknown issue', async () => {
    const store = useTaskLinksStore()
    await store.loadAll()
    expect(store.taskForIssue('linear', 'nope')).toBeNull()
  })

  it('loads links persisted before the store existed', async () => {
    const repo = await getRepository()
    const task = await repo.createTaskFromIssue({ projectId, title: 'Fix login' }, link)

    const store = useTaskLinksStore()
    await store.loadAll()
    expect(store.linkFor(task.id)?.url).toBe(link.url)
  })
})
