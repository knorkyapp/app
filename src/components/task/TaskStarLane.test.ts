import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { useTasksStore } from '@/stores/tasks'
import { useToastsStore } from '@/stores/toasts'
import type { Task } from '@/domain/types'
import TaskStarLane from './TaskStarLane.vue'

function makeTask(over: Partial<Task> = {}): Task {
  return {
    id: 't1',
    projectId: 'p1',
    parentId: null,
    title: 'Call the tax office',
    estimateMinutes: null,
    billable: true,
    done: false,
    taskType: 'todo',
    dueDate: null,
    starred: false,
    myDay: null,
    notes: '',
    tagIds: [],
    sortOrder: 0,
    hourlyRateCents: null,
    createdAt: '2026-06-09T10:00:00.000Z',
    updatedAt: '2026-06-09T10:00:00.000Z',
    deletedAt: null,
    ...over,
  }
}

describe('TaskStarLane', () => {
  let update: ReturnType<typeof vi.fn>

  beforeEach(() => {
    setActivePinia(createPinia())
    update = vi.fn().mockResolvedValue(undefined)
    useTasksStore().update = update as never
  })

  const star = (task: Task) =>
    mount(TaskStarLane, { props: { task } }).get('[data-test="task-star"]')

  it('stars a to-do, named for its task and not pressed yet', async () => {
    const task = makeTask()
    const button = star(task)
    expect(button.attributes('aria-label')).toBe('Mark Call the tax office as important')
    expect(button.attributes('aria-pressed')).toBe('false')
    await button.trigger('click')
    await flushPromises()
    expect(update).toHaveBeenCalledWith({ ...task, starred: true }, task)
  })

  it('takes the star off a starred to-do', async () => {
    const task = makeTask({ starred: true })
    const button = star(task)
    expect(button.attributes('aria-pressed')).toBe('true')
    await button.trigger('click')
    await flushPromises()
    expect(update).toHaveBeenCalledWith({ ...task, starred: false }, task)
  })

  it('says so when the star could not be saved', async () => {
    update.mockRejectedValue(new Error('disk full'))
    const show = vi.spyOn(useToastsStore(), 'show')
    await star(makeTask()).trigger('click')
    await flushPromises()
    expect(show).toHaveBeenCalledWith({ message: 'Could not save the change: disk full' })
  })
})
