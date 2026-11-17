import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import { __setRepository, getRepository } from '@/storage'
import { useTasksStore } from '@/stores/tasks'
import { useTimerStore } from '@/stores/timer'
import { useToastsStore } from '@/stores/toasts'
import type { Task } from '@/domain/types'
import TaskDeleteButton from './TaskDeleteButton.vue'

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(async () => 'device-xyz') }))

async function seed(): Promise<Task> {
  const repo = await getRepository()
  const p = await repo.createProject({ workspaceId: 'w1', name: 'Web', color: '#00ff00' })
  return repo.createTask({ projectId: p.id, title: 'Build login' })
}

const tasksLeft = async () => (await (await getRepository()).listTasks()).map((t) => t.title)

describe('TaskDeleteButton', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    __setRepository(createMemoryAdapter())
  })
  afterEach(() => __setRepository(null))

  const mountButton = (task: Task, trackedMs = 0) =>
    mount(TaskDeleteButton, { props: { task, trackedMs }, attachTo: document.body })

  it('asks first, naming the tracked time that goes with the task', async () => {
    const task = await seed()
    const w = mountButton(task, 90 * 60_000)
    await w.get('[data-test="task-delete"]').trigger('click')
    const dialog = w.get('[data-test="confirm-dialog"]').text()
    expect(dialog).toContain('Delete this task for good?')
    expect(dialog).toContain('“Build login” and its 1h 30m of tracked time')
    expect(w.get('[data-test="confirm-ok"]').classes()).toContain('base-btn--danger')
    w.unmount()
  })

  it('leaves out the time when there is none', async () => {
    const task = await seed()
    const w = mountButton(task)
    await w.get('[data-test="task-delete"]').trigger('click')
    expect(w.get('[data-test="confirm-dialog"]').text()).not.toContain('tracked time')
    w.unmount()
  })

  it('deletes nothing when cancelled', async () => {
    const task = await seed()
    const w = mountButton(task)
    await w.get('[data-test="task-delete"]').trigger('click')
    await w.get('[data-test="confirm-cancel"]').trigger('click')
    await flushPromises()
    expect(await tasksLeft()).toEqual(['Build login'])
    expect(w.emitted('deleted')).toBeUndefined()
    w.unmount()
  })

  it('deletes the task when confirmed, and says so', async () => {
    const task = await seed()
    const show = vi.spyOn(useToastsStore(), 'show')
    const w = mountButton(task)
    await w.get('[data-test="task-delete"]').trigger('click')
    await w.get('[data-test="confirm-ok"]').trigger('click')
    await flushPromises()
    expect(await tasksLeft()).toEqual([])
    expect(useTasksStore().lookup.has(task.id)).toBe(false)
    expect(w.emitted('deleted')).toHaveLength(1)
    expect(show).toHaveBeenCalledWith({ message: 'Deleted “Build login”' })
    w.unmount()
  })

  it('stops a timer running on the task first', async () => {
    const task = await seed()
    const timer = useTimerStore()
    await timer.start(task.id, '')
    const w = mountButton(task)
    await w.get('[data-test="task-delete"]').trigger('click')
    await w.get('[data-test="confirm-ok"]').trigger('click')
    await flushPromises()
    expect(timer.runningEntries).toEqual([])
    expect(await tasksLeft()).toEqual([])
    expect(await (await getRepository()).listEntriesByTask(task.id)).toEqual([])
    w.unmount()
  })

  it('keeps the task and says why when the delete fails', async () => {
    const failing = createMemoryAdapter()
    failing.deleteTask = vi.fn().mockRejectedValue(new Error('disk full'))
    __setRepository(failing)
    const task = await seed()
    const show = vi.spyOn(useToastsStore(), 'show')
    const w = mountButton(task)
    await w.get('[data-test="task-delete"]').trigger('click')
    await w.get('[data-test="confirm-ok"]').trigger('click')
    await flushPromises()
    expect(show).toHaveBeenCalledWith({ message: 'Could not delete the task: disk full' })
    expect(w.emitted('deleted')).toBeUndefined()
    w.unmount()
  })
})
