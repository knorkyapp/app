import { describe, it, expect, vi, beforeEach } from 'vitest'
import { nextTick, defineComponent, reactive, type ComputedRef } from 'vue'
import { mount } from '@vue/test-utils'
import { i18n } from '@/i18n'

const timer = reactive({
  runningEntries: [] as Array<{ taskId: string }>,
  get primaryEntry() {
    return this.runningEntries[0] ?? null
  },
})
vi.mock('@/stores/timer', () => ({ useTimerStore: () => timer }))
const tasks = reactive({ lookup: new Map<string, { title: string }>() })
vi.mock('@/stores/tasks', () => ({ useTasksStore: () => tasks }))

import { useRunningTaskTitle } from './useRunningTaskTitle'

function setup(): ComputedRef<string | null> {
  let title!: ComputedRef<string | null>
  mount(
    defineComponent({
      setup() {
        title = useRunningTaskTitle()
        return () => null
      },
    }),
    { global: { plugins: [i18n] } },
  )
  return title
}

describe('useRunningTaskTitle', () => {
  beforeEach(() => {
    timer.runningEntries = []
    tasks.lookup = new Map([
      ['a', { title: 'Write offer' }],
      ['b', { title: 'Fix login' }],
    ])
    i18n.global.locale.value = 'en'
  })

  it('is null while no timer runs', () => {
    expect(setup().value).toBeNull()
  })

  it('names the oldest running timer, then the rest as +N, and follows a rename', async () => {
    const title = setup()
    timer.runningEntries = [{ taskId: 'a' }]
    await nextTick()
    expect(title.value).toBe('Write offer')
    timer.runningEntries = [{ taskId: 'a' }, { taskId: 'b' }]
    await nextTick()
    expect(title.value).toBe('Write offer +1')
    tasks.lookup = new Map([['a', { title: 'Write the offer' }]])
    await nextTick()
    expect(title.value).toBe('Write the offer +1')
  })

  it('says "Task" for a task it does not know', async () => {
    const title = setup()
    timer.runningEntries = [{ taskId: 'gone' }]
    await nextTick()
    expect(title.value).toBe('Task')
  })
})
