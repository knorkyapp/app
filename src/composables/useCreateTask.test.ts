import { describe, it, expect, beforeEach, vi } from 'vitest'
import { defineComponent, h } from 'vue'
import { mount } from '@vue/test-utils'
import { setActivePinia, createPinia } from 'pinia'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import { __setRepository, getRepository } from '@/storage'
import { useToastsStore } from '@/stores/toasts'
import type { ExternalIssue } from '@/integrations/issues/types'
import { useCreateTask } from './useCreateTask'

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

  it('an issue another task holds: the toast names that task and opens it', async () => {
    const repo = await getRepository()
    const p = await repo.createProject({ workspaceId: 'w1', name: 'Site', color: '#00ff00' })
    const holder = await repo.createTaskFromIssue(
      { projectId: p.id, title: 'Serve security.txt' },
      { source: 'linear', externalId: 'uuid-1', identifier: 'KTS-992', url: issue.url },
    )
    const leave = vi.fn()

    const made = await harness(leave).createTask({ projectId: p.id, title: 'Again', issue })

    expect(made).toBe(false)
    const toasts = useToastsStore()
    const [toast] = toasts.items
    expect(toast.message).toBe('KTS-992 is already linked to the task “Serve security.txt”.')
    expect(toast.actionLabel).toBe('Open the linked task')
    toasts.runAction(toast.id)
    expect(leave).toHaveBeenCalled()
    expect(push).toHaveBeenCalledWith(`/task/${holder.id}/edit`)
  })

  it('any other failure: a toast with nothing to open', async () => {
    const made = await harness(vi.fn()).createTask({ projectId: 'nope', title: 'X' })
    expect(made).toBe(false)
    const [toast] = useToastsStore().items
    expect(toast.message).toMatch(/^Could not add the issue: /)
    expect(toast.actionLabel).toBeUndefined()
  })
})
