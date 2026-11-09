import { describe, it, expect, beforeEach, vi } from 'vitest'
import { defineComponent, h } from 'vue'
import { mount } from '@vue/test-utils'
import { setActivePinia, createPinia } from 'pinia'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import { __setRepository, getRepository } from '@/storage'
import { useTaskLinksStore } from '@/stores/taskLinks'
import { useTasksStore } from '@/stores/tasks'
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

/** Tasks linked to the issue, by title, and the stores read afterwards. */
async function linked(...titles: string[]) {
  const repo = await getRepository()
  const p = await repo.createProject({ workspaceId: 'w1', name: 'Site', color: '#00ff00' })
  const tasks = []
  for (const title of titles) {
    tasks.push(await repo.createTaskFromIssue({ projectId: p.id, title }, link))
  }
  await Promise.all([useTaskLinksStore().loadAll(), useTasksStore().loadAll()])
  return tasks
}

describe('useLinkRefusal', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    __setRepository(createMemoryAdapter())
    push.mockClear()
  })

  it('warns about the other task holding the issue, and offers it', async () => {
    const [first, second] = await linked('Serve security.txt', 'Again')
    const warning = await harness().sharedWarning(second.id, 'linear', 'uuid-1', 'KTS-992')
    expect(warning).toEqual({
      message: 'KTS-992 is also linked to the task “Serve security.txt”.',
      taskId: first.id,
      warning: true,
    })
  })

  it('counts the other tasks when several hold the issue', async () => {
    const [first, , third] = await linked('A', 'B', 'C')
    const warning = await harness().sharedWarning(third.id, 'linear', 'uuid-1', 'KTS-992')
    expect(warning).toEqual({
      message: 'KTS-992 is also linked to 2 other tasks.',
      taskId: first.id,
      warning: true,
    })
  })

  it('says nothing when no other task holds the issue', async () => {
    const [only] = await linked('Serve security.txt')
    expect(await harness().sharedWarning(only.id, 'linear', 'uuid-1', 'KTS-992')).toBeNull()
  })

  it('names a task that came by sync since the tasks were read', async () => {
    const [first, second] = await linked('Serve security.txt', 'Again')
    useTasksStore().lookup.clear()
    const warning = await harness().sharedWarning(second.id, 'linear', 'uuid-1', 'KTS-992')
    expect(warning).toEqual({
      message: 'KTS-992 is also linked to the task “Serve security.txt”.',
      taskId: first.id,
      warning: true,
    })
  })

  it('offers nothing when the other task cannot be read', async () => {
    const [only] = await linked('Serve security.txt')
    const links = useTaskLinksStore()
    links.byTask.set('ghost', [{ ...links.linksFor(only.id)[0], id: 'g', taskId: 'ghost' }])
    const warning = await harness().sharedWarning(only.id, 'linear', 'uuid-1', 'KTS-992')
    expect(warning).toEqual({
      message: 'KTS-992 is also linked to another task.',
      taskId: null,
      warning: true,
    })
  })

  it('words a failure with the given key', () => {
    const refusal = harness().describe(new Error('disk full'), 'issues.addFailed')
    expect(refusal).toEqual({ message: 'Could not add the issue: disk full', taskId: null })
  })

  it('opens the task', () => {
    harness().openTask('t1')
    expect(push).toHaveBeenCalledWith('/task/t1/edit')
  })
})
