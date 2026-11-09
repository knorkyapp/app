import { describe, it, expect, beforeEach, vi } from 'vitest'
import { defineComponent, nextTick } from 'vue'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import { __setRepository } from '@/storage'
import { readOnlyWorld } from '@/capabilities/testing/readOnlyWorld'
import type { IssueSource, Repository } from '@/storage/Repository'
import { IssueApiError } from '@/integrations/issues/types'
import type { StatusSources } from '@/integrations/issues/statusSync'
import { integrationsChanged } from '@/integrations/revision'
import { useAccountStore } from '@/stores/account'
import { useProjectsStore } from '@/stores/projects'
import { useSettingsStore } from '@/stores/settings'
import { useTaskLinksStore } from '@/stores/taskLinks'
import { useViewStore } from '@/stores/view'
import { STATUS_SYNC_INTERVAL_MS, useIssueStatusSync } from './useIssueStatusSync'

async function seed(repo: Repository) {
  const ws = await repo.createWorkspace({ name: 'W', color: '#000000' })
  const client = await repo.createClient({ name: 'C', color: '#000000', workspaceId: ws.id })
  const project = await repo.createProject({
    name: 'P',
    color: '#000000',
    clientId: client.id,
    workspaceId: ws.id,
  })
  const task = await repo.createTaskFromIssue(
    { projectId: project.id, title: 'Fix it' },
    { source: 'linear', externalId: 'uuid-1', identifier: 'ENG-1', url: 'https://linear.app/x' },
  )
  useProjectsStore().items = [project]
  return { clientId: client.id, taskId: task.id }
}

function mountHost(repo: Repository, linear: StatusSources['linear']) {
  const asked: Record<IssueSource, boolean>[] = []
  const attachments: boolean[] = []
  const Host = defineComponent({
    setup: () => {
      useIssueStatusSync({
        repository: async () => repo,
        sources: async (enabled, options) => {
          asked.push({ ...enabled })
          attachments.push(options.attachments)
          return { linear: enabled.linear ? linear : null, github: null }
        },
        checkedAt: { load: async () => ({}), save: async () => {} },
        carried: { load: async () => [], save: async () => {} },
        now: () => new Date(),
      })
      return () => null
    },
  })
  return { wrapper: mount(Host), asked, attachments }
}

const done: StatusSources['linear'] = async (ids) =>
  ids.map((externalId) => ({ externalId, status: 'done', statusName: 'Done' }))

describe('useIssueStatusSync', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.spyOn(useTaskLinksStore(), 'loadAll').mockResolvedValue()
  })

  it('reads the states once the settings are in and a client is open, and shows them', async () => {
    const repo = createMemoryAdapter()
    const { clientId, taskId } = await seed(repo)
    const loadAll = vi.mocked(useTaskLinksStore().loadAll)
    const linear = vi.fn(done)
    mountHost(repo, linear)

    useViewStore().selectedClientId = clientId
    await flushPromises()
    // the stored settings may say off: nothing before they are read
    expect(linear).not.toHaveBeenCalled()

    useSettingsStore().isLoaded = true
    await flushPromises()

    expect(linear).toHaveBeenCalledWith(['uuid-1'])
    expect((await repo.getTaskLink(taskId))?.status).toBe('done')
    expect(loadAll).toHaveBeenCalledOnce()
  })

  it('links the GitHub pages Linear attached, unless that is switched off', async () => {
    const repo = createMemoryAdapter()
    const { clientId, taskId } = await seed(repo)
    const settings = useSettingsStore()
    settings.isLoaded = true
    settings.linkGithubFromLinear = false
    const loadAll = vi.mocked(useTaskLinksStore().loadAll)
    const linear = vi.fn(async (ids: string[]) =>
      ids.map((externalId) => ({
        externalId,
        status: 'inProgress' as const,
        statusName: 'In Progress',
        attachedUrls: ['https://github.com/acme/web/pull/51'],
      })),
    )
    const { attachments } = mountHost(repo, linear)
    useViewStore().selectedClientId = clientId
    await flushPromises()
    expect(attachments).toEqual([false])
    expect((await repo.listTaskLinks()).filter((l) => l.source === 'github')).toEqual([])

    // switching it on is a reason to read again
    settings.linkGithubFromLinear = true
    await flushPromises()
    expect(attachments).toEqual([false, true])
    const github = (await repo.listTaskLinks()).filter((l) => l.source === 'github')
    expect(github.map((l) => [l.taskId, l.externalId])).toEqual([[taskId, 'acme/web#51']])
    expect(loadAll).toHaveBeenCalled()
  })

  it('asks a tracker switched off in the settings nothing', async () => {
    const repo = createMemoryAdapter()
    const { clientId } = await seed(repo)
    const settings = useSettingsStore()
    settings.isLoaded = true
    settings.issueStatusSync.linear = false
    const linear = vi.fn(done)
    mountHost(repo, linear)

    useViewStore().selectedClientId = clientId
    await flushPromises()

    expect(linear).not.toHaveBeenCalled()
  })

  it('leaves a tracker that refused the key alone until its configuration changes', async () => {
    const repo = createMemoryAdapter()
    const { clientId } = await seed(repo)
    useSettingsStore().isLoaded = true
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const linear = vi.fn(async () => {
      throw new IssueApiError('auth', 'refused')
    })
    const { asked } = mountHost(repo, linear)
    const view = useViewStore()
    view.selectedClientId = clientId
    await flushPromises()
    expect(linear).toHaveBeenCalledOnce()

    // another reason to read: still refused, so not asked
    view.selectedClientId = null
    await nextTick()
    view.selectedClientId = clientId
    await flushPromises()
    expect(linear).toHaveBeenCalledOnce()
    expect(asked.at(-1)).toEqual({ linear: false, github: true })

    integrationsChanged()
    await flushPromises()
    expect(linear).toHaveBeenCalledTimes(2)
  })

  it('does not ask again when a store it reads is only reloaded', async () => {
    const repo = createMemoryAdapter()
    const { clientId } = await seed(repo)
    useSettingsStore().isLoaded = true
    const linear = vi.fn(done)
    mountHost(repo, linear)
    useViewStore().selectedClientId = clientId
    await flushPromises()
    expect(linear).toHaveBeenCalledOnce()

    // what every loadAll() does: the same contents, in new objects
    const links = useTaskLinksStore()
    links.byTask = new Map(links.byTask)
    useProjectsStore().items = [...useProjectsStore().items]
    await flushPromises()

    expect(linear).toHaveBeenCalledOnce()
  })

  it('asks a tracker that refused the key again once the user signs in again', async () => {
    const repo = createMemoryAdapter()
    const { clientId } = await seed(repo)
    useSettingsStore().isLoaded = true
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const linear = vi.fn(async () => {
      throw new IssueApiError('auth', 'session expired')
    })
    mountHost(repo, linear)
    useViewStore().selectedClientId = clientId
    await flushPromises()
    expect(linear).toHaveBeenCalledOnce()

    const account = useAccountStore()
    account.account = null
    await flushPromises()
    account.account = { subject: 'u1' } as never
    await flushPromises()

    expect(linear).toHaveBeenCalledTimes(2)
  })

  it('reads again every few minutes', async () => {
    vi.useFakeTimers()
    try {
      const repo = createMemoryAdapter()
      const { clientId } = await seed(repo)
      useSettingsStore().isLoaded = true
      const linear = vi.fn(done)
      mountHost(repo, linear)
      useViewStore().selectedClientId = clientId
      await flushPromises()
      expect(linear).toHaveBeenCalledOnce()

      await vi.advanceTimersByTimeAsync(STATUS_SYNC_INTERVAL_MS)
      await flushPromises()
      expect(linear).toHaveBeenCalledTimes(2)
    } finally {
      vi.useRealTimers()
    }
  })

  it('leaves the links of a read-only project alone', async () => {
    const repo = createMemoryAdapter()
    __setRepository(repo)
    const { readOnly, readOnlyTask, editable, editableTask, applyPlan } = await readOnlyWorld()
    await applyPlan()
    const issue = (n: number) => ({
      source: 'linear' as const,
      externalId: `uuid-${n}`,
      identifier: `ENG-${n}`,
      url: `https://linear.app/x/${n}`,
    })
    await repo.linkTask(readOnlyTask.id, issue(1))
    await repo.linkTask(editableTask.id, issue(2))
    useSettingsStore().isLoaded = true
    const linear = vi.fn(done)
    mountHost(repo, linear)

    const view = useViewStore()
    view.selectedLooseProjectId = readOnly.id
    await flushPromises()
    expect(linear).not.toHaveBeenCalled()
    expect((await repo.getTaskLink(readOnlyTask.id))?.status).not.toBe('done')

    view.selectedLooseProjectId = editable.id
    await flushPromises()
    expect(linear).toHaveBeenCalledWith(['uuid-2'])
    expect((await repo.getTaskLink(editableTask.id))?.status).toBe('done')
  })
})
