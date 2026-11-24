import { describe, it, expect, beforeEach, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { useTasksStore } from '@/stores/tasks'
import { useToastsStore } from '@/stores/toasts'
import type { Task } from '@/domain/types'
import TaskDueDateField from './TaskDueDateField.vue'

function makeTask(over: Partial<Task> = {}): Task {
  return {
    id: 't1',
    projectId: 'p1',
    parentId: null,
    title: 'Buy nappies',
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

describe('TaskDueDateField', () => {
  let update: ReturnType<typeof vi.fn>

  beforeEach(() => {
    setActivePinia(createPinia())
    update = vi.fn().mockResolvedValue(undefined)
    useTasksStore().update = update as never
  })

  const input = (w: ReturnType<typeof mount>) =>
    w.find<HTMLInputElement>('[data-test="task-due-date"]')

  it('saves a picked day and has a named, labelled input', async () => {
    const task = makeTask()
    const w = mount(TaskDueDateField, { props: { task } })
    expect(input(w).attributes('name')).toBe('task-due-date')
    expect(w.find('label[for="task-due-date"]').exists()).toBe(true)
    await input(w).setValue('2026-11-14')
    await flushPromises()
    expect(update).toHaveBeenCalledWith({ ...task, dueDate: '2026-11-14' }, task)
  })

  it('the clear button removes the date, and shows only when there is one', async () => {
    expect(
      mount(TaskDueDateField, { props: { task: makeTask() } })
        .find('[data-test="task-due-clear"]')
        .exists(),
    ).toBe(false)
    const task = makeTask({ dueDate: '2026-11-14' })
    const w = mount(TaskDueDateField, { props: { task } })
    expect(input(w).element.value).toBe('2026-11-14')
    await w.find('[data-test="task-due-clear"]').trigger('click')
    await flushPromises()
    expect(update).toHaveBeenCalledWith({ ...task, dueDate: null }, task)
  })

  it('a failed save puts the stored date back and says why', async () => {
    update.mockRejectedValue(new Error('offline'))
    const show = vi.fn()
    useToastsStore().show = show as never
    const task = makeTask({ dueDate: '2026-11-14' })
    const w = mount(TaskDueDateField, { props: { task } })
    await input(w).setValue('2026-11-20')
    await flushPromises()
    expect(input(w).element.value).toBe('2026-11-14')
    expect(show).toHaveBeenCalledWith({ message: expect.stringContaining('offline') })
  })
})
