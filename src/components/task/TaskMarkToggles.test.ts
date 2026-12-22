import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { useSettingsStore } from '@/stores/settings'
import { useTasksStore } from '@/stores/tasks'
import type { Task } from '@/domain/types'
import { localDay } from '@/utils/dueDate'
import TaskMarkToggles from './TaskMarkToggles.vue'

function makeTask(over: Partial<Task> = {}): Task {
  return {
    id: 't1',
    projectId: 'p1',
    parentId: null,
    title: 'Write the offer',
    estimateMinutes: null,
    billable: true,
    done: false,
    taskType: 'timed',
    dueDate: null,
    starred: false,
    myDay: null,
    tagIds: [],
    sortOrder: 0,
    hourlyRateCents: null,
    createdAt: '2026-06-09T10:00:00.000Z',
    updatedAt: '2026-06-09T10:00:00.000Z',
    deletedAt: null,
    ...over,
  }
}

describe('TaskMarkToggles', () => {
  let update: ReturnType<typeof vi.fn>

  beforeEach(() => {
    setActivePinia(createPinia())
    update = vi.fn().mockResolvedValue(undefined)
    useTasksStore().update = update as never
  })

  it('puts a timed task on today and stars it', async () => {
    const task = makeTask()
    const w = mount(TaskMarkToggles, { props: { task } })
    await w.get('[data-test="task-mark-my-day"]').trigger('click')
    await w.get('[data-test="task-mark-star"]').trigger('click')
    await flushPromises()
    expect(update).toHaveBeenCalledWith({ ...task, myDay: localDay() }, task)
    expect(update).toHaveBeenCalledWith({ ...task, starred: true }, task)
  })

  it('offers only the star while My Day is hidden', () => {
    useSettingsStore().showMyDay = false
    const w = mount(TaskMarkToggles, { props: { task: makeTask() } })
    expect(w.find('[data-test="task-mark-star"]').exists()).toBe(true)
    expect(w.find('[data-test="task-mark-my-day"]').exists()).toBe(false)
  })

  it("takes a task off today's My Day, but counts an earlier pick as off", async () => {
    const today = makeTask({ myDay: localDay() })
    const w = mount(TaskMarkToggles, { props: { task: today } })
    expect(w.get('[data-test="task-mark-my-day"]').attributes('aria-pressed')).toBe('true')
    await w.get('[data-test="task-mark-my-day"]').trigger('click')
    await flushPromises()
    expect(update).toHaveBeenCalledWith({ ...today, myDay: null }, today)

    const old = makeTask({ myDay: '2020-01-01' })
    const pressed = mount(TaskMarkToggles, { props: { task: old } })
      .get('[data-test="task-mark-my-day"]')
      .attributes('aria-pressed')
    expect(pressed).toBe('false')
  })
})
