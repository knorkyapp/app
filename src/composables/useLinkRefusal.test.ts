import { describe, it, expect, beforeEach, vi } from 'vitest'
import { defineComponent, h } from 'vue'
import { mount } from '@vue/test-utils'
import { setActivePinia, createPinia } from 'pinia'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import { __setRepository, getRepository } from '@/storage'
import { IssueAlreadyLinkedError, TaskAlreadyLinkedError } from '@/storage/linkErrors'
import { useTaskLinksStore } from '@/stores/taskLinks'
import { useLinkRefusal } from './useLinkRefusal'

const push = vi.fn()
vi.mock('vue-router', () => ({ useRouter: () => ({ push }) }))

const link = {
  source: 'linear' as const,
  externalId: 'uuid-1',
  identifier: 'KTS-992',
  url: 'https://linear.app/x/issue/KTS-992',
}

// i18n is installed for every mount by vitest.setup.ts
function harness() {
  let api!: ReturnType<typeof useLinkRefusal>
  mount(
    defineComponent({
      setup() {
        api = useLinkRefusal()
        return () => h('div')
      },
    }),
  )
  return api
}

/** A done task holding the issue, made behind the stores' back — as sync does. */
async function holder() {
  const repo = await getRepository()
  const p = await repo.createProject({ workspaceId: 'w1', name: 'Site', color: '#00ff00' })
  const task = await repo.createTaskFromIssue(
    { projectId: p.id, title: 'Serve security.txt' },
    link,
  )
  await repo.setTaskDone(task.id, true)
  return { repo, projectId: p.id, task }
}

describe('useLinkRefusal', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    __setRepository(createMemoryAdapter())
    push.mockClear()
  })

  it('names the task that holds the issue, and offers it', async () => {
    const { repo, projectId, task } = await holder()
    const err = await repo.createTaskFromIssue({ projectId, title: 'Again' }, link).catch((e) => e)
    const refusal = await harness().describe(err, 'issues.addFailed')
    expect(refusal).toEqual({
      message: 'KTS-992 is already linked to the task “Serve security.txt”.',
      taskId: task.id,
    })
  })

  it('re-reads the links, so the screen shows the issue as taken', async () => {
    const { task } = await holder()
    const links = useTaskLinksStore()
    expect(links.taskForIssue('linear', 'uuid-1')).toBeNull()
    await harness().describe(new IssueAlreadyLinkedError('KTS-992', task.id), 'issues.addFailed')
    expect(links.taskForIssue('linear', 'uuid-1')).toBe(task.id)
  })

  it('offers nothing when the holder cannot be found', async () => {
    const refusal = await harness().describe(
      new IssueAlreadyLinkedError('KTS-992', 'gone'),
      'issues.addFailed',
    )
    expect(refusal).toEqual({
      message: 'KTS-992 is already linked to another task.',
      taskId: null,
    })
  })

  it('words a task that has an issue already', async () => {
    const refusal = await harness().describe(
      new TaskAlreadyLinkedError('t1', 'KTS-1'),
      'taskInfo.connectFailed',
    )
    expect(refusal).toEqual({ message: 'This task is already linked to KTS-1.', taskId: null })
  })

  it('words any other failure with the given key', async () => {
    const refusal = await harness().describe(new Error('disk full'), 'issues.addFailed')
    expect(refusal).toEqual({ message: 'Could not add the issue: disk full', taskId: null })
  })

  it('opens the task', () => {
    harness().openTask('t1')
    expect(push).toHaveBeenCalledWith('/task/t1/edit')
  })
})
