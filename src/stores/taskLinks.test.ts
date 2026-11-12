// @vitest-environment node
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

  describe('a task with several links', () => {
    const github = {
      source: 'github' as const,
      externalId: 'acme/web#42',
      identifier: 'acme/web#42',
      url: 'https://github.com/acme/web/issues/42',
    }

    it('keeps both links, Linear’s and GitHub’s', async () => {
      const store = useTaskLinksStore()
      const repo = await getRepository()
      const task = await repo.createTask({ projectId, title: 'Fix login' })
      await store.link(task.id, link)
      await store.link(task.id, github)

      expect(store.linksFor(task.id).map((l) => l.source)).toEqual(['linear', 'github'])
      expect(store.taskForIssue('github', 'acme/web#42')).toBe(task.id)
      expect(store.linkCount).toBe(2)
    })

    it('reads both back after a reload', async () => {
      const repo = await getRepository()
      const task = await repo.createTask({ projectId, title: 'Fix login' })
      await repo.linkTask(task.id, link)
      await repo.linkTask(task.id, github)
      const store = useTaskLinksStore()
      await store.loadAll()
      expect(store.linksFor(task.id)).toHaveLength(2)
    })

    it('keeps two issues of one tracker side by side', async () => {
      const store = useTaskLinksStore()
      const repo = await getRepository()
      const task = await repo.createTask({ projectId, title: 'Fix login' })
      await store.link(task.id, github)
      await store.link(task.id, { ...github, externalId: 'acme/web#51', identifier: 'web#51' })
      expect(store.linksFor(task.id).map((l) => l.externalId)).toEqual([
        'acme/web#42',
        'acme/web#51',
      ])
    })

    it('has no links for a task without any', () => {
      expect(useTaskLinksStore().linksFor('nope')).toEqual([])
    })
  })
})
