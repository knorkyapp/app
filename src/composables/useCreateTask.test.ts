import { describe, it, expect, beforeEach, vi } from 'vitest'
import { defineComponent, h } from 'vue'
import { mount } from '@vue/test-utils'
import { setActivePinia, createPinia } from 'pinia'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import { __setRepository, getRepository } from '@/storage'
import { useToastsStore } from '@/stores/toasts'
import type { ExternalIssue } from '@/integrations/issues/types'
import { useCreateTask } from './useCreateTask'
import { defaultProjectId } from '@/domain/defaultProject'

const push = vi.fn()
vi.mock('vue-router', () => ({ useRouter: () => ({ push }) }))

const issue = {
  source: 'linear',
  externalId: 'uuid-1',
  identifier: 'KTS-992',
  url: 'https://linear.app/x/issue/KTS-992',
  title: 'Serve security.txt',
} as ExternalIssue

// i18n is installed for every mount by vitest.setup.ts
function harness(leave: () => void) {
  let api!: ReturnType<typeof useCreateTask>
  mount(
    defineComponent({
      setup() {
        api = useCreateTask(leave)
        return () => h('div')
      },
    }),
  )
  return api
}

describe('useCreateTask', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    __setRepository(createMemoryAdapter())
    push.mockClear()
  })

  it('an issue another task holds: creates the task, and the toast names and opens the other', async () => {
    const repo = await getRepository()
    const p = await repo.createProject({ workspaceId: 'w1', name: 'Site', color: '#00ff00' })
    const holder = await repo.createTaskFromIssue(
      { projectId: p.id, title: 'Serve security.txt' },
      { source: 'linear', externalId: 'uuid-1', identifier: 'KTS-992', url: issue.url },
    )
    const leave = vi.fn()

    const made = await harness(leave).createTask({ projectId: p.id, title: 'Again', issue })

    expect(made).not.toBeNull()
    expect(await repo.getTaskLink(made!)).toMatchObject({ externalId: 'uuid-1' })
    const toasts = useToastsStore()
    const [toast] = toasts.items
    expect(toast.message).toBe('KTS-992 is also linked to the task “Serve security.txt”.')
    expect(toast.actionLabel).toBe('Open the linked task')
    toasts.runAction(toast.id)
    expect(leave).toHaveBeenCalled()
    expect(push).toHaveBeenCalledWith(`/task/${holder.id}/edit`)
  })

  it('an issue no other task holds: creates the task without a toast', async () => {
    const repo = await getRepository()
    const p = await repo.createProject({ workspaceId: 'w1', name: 'Site', color: '#00ff00' })

    const made = await harness(vi.fn()).createTask({ projectId: p.id, title: 'Fix', issue })

    expect(made).not.toBeNull()
    expect(useToastsStore().items).toEqual([])
  })

  it('passes the type through', async () => {
    const repo = await getRepository()
    const p = await repo.createProject({ workspaceId: 'w1', name: 'Site', color: '#00ff00' })

    const id = await harness(vi.fn()).createTask({
      projectId: p.id,
      title: 'Call back',
      taskType: 'todo',
    })

    const task = (await repo.listTasks({ includeDone: true })).find((t) => t.id === id)
    expect(task?.taskType).toBe('todo')
  })

  it('any other failure: a toast with nothing to open', async () => {
    const made = await harness(vi.fn()).createTask({ projectId: 'nope', title: 'X' })
    expect(made).toBeNull()
    const [toast] = useToastsStore().items
    expect(toast.message).toMatch(/^Could not add the issue: /)
    expect(toast.actionLabel).toBeUndefined()
  })
})

describe('useCreateTask, without a project', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    __setRepository(createMemoryAdapter())
  })

  it("makes the client's no-project project with the first such task, and puts it there", async () => {
    const repo = await getRepository()
    const ws = await repo.createWorkspace({ name: 'Studio', color: '#333333' })
    const acme = await repo.createClient({ workspaceId: ws.id, name: 'Acme', color: '#ff0000' })
    const api = harness(vi.fn())

    const callBack = await api.createTask({
      projectId: defaultProjectId(acme.id),
      title: 'Call back',
    })
    const mail = await api.createTask({ projectId: defaultProjectId(acme.id), title: 'Mail' })

    const own = (await repo.listProjects()).filter((p) => p.clientId === acme.id)
    expect(own).toHaveLength(1)
    expect(own[0]).toMatchObject({ id: defaultProjectId(acme.id), name: 'No project' })
    expect(own[0].color).toBe('#ff0000') // the client's
    const titles = (await repo.listTasks({ projectId: own[0].id })).map((t) => t.title)
    expect(titles.sort()).toEqual(['Call back', 'Mail'])
    const ids = (await repo.listTasks({ projectId: own[0].id })).map((t) => t.id)
    expect(ids.sort()).toEqual([callBack, mail].sort()) // the ids it returned
  })
})
