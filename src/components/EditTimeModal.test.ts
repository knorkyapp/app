import { describe, it, expect, beforeEach, afterEach, onTestFinished, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import { __setRepository, getRepository } from '@/storage'
import EditTimeModal from './EditTimeModal.vue'
import type { Task } from '@/domain/types'

function makeTask(id: string): Task {
  return {
    id,
    projectId: 'p1',
    parentId: null,
    title: 'Build',
    estimateMinutes: null,
    billable: true,
    done: false,
    notes: '',
    tagIds: [],
    sortOrder: 0,
    hourlyRateCents: null,
    createdAt: '2026-06-09T10:00:00.000Z',
    updatedAt: '2026-06-09T10:00:00.000Z',
    deletedAt: null,
  }
}

/** Seconds of finished, today-dated tracked time for a task. */
async function todayTrackedSeconds(taskId: string): Promise<number> {
  const repo = await getRepository()
  const today = new Date()
  const key = `${today.getFullYear()}-${today.getMonth()}-${today.getDate()}`
  let s = 0
  for (const e of await repo.listEntriesByTask(taskId)) {
    if (!e.endTime) continue
    const d = new Date(e.startTime)
    if (`${d.getFullYear()}-${d.getMonth()}-${d.getDate()}` !== key) continue
    s += (Date.parse(e.endTime) - Date.parse(e.startTime)) / 1000
  }
  return s
}

describe('EditTimeModal', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    __setRepository(createMemoryAdapter())
  })
  afterEach(() => __setRepository(null))

  it("overrides today's total with the duration typed", async () => {
    const repo = await getRepository()
    const p = await repo.createProject({ name: 'Website', color: '#00ff00', workspaceId: 'w1' })
    const task = await repo.createTask({ projectId: p.id, title: 'Build' })

    const wrapper = mount(EditTimeModal, { props: { task: makeTask(task.id) } })
    await flushPromises()

    await wrapper.find('[data-test="duration-field"]').setValue('2h30')
    await wrapper.find('form').trigger('submit')
    await flushPromises()

    expect(await todayTrackedSeconds(task.id)).toBe(2.5 * 3600)
    expect(wrapper.emitted('saved')).toBeTruthy()
  })

  it('replaces existing logged time for today rather than adding to it', async () => {
    const repo = await getRepository()
    const p = await repo.createProject({ name: 'Website', color: '#00ff00', workspaceId: 'w1' })
    const task = await repo.createTask({ projectId: p.id, title: 'Build' })
    // an existing 1h session today
    const now = Date.now()
    await repo.createEntry({
      taskId: task.id,
      startTime: new Date(now - 3_600_000).toISOString(),
      endTime: new Date(now).toISOString(),
    })

    const wrapper = mount(EditTimeModal, { props: { task: makeTask(task.id) } })
    await flushPromises()

    await wrapper.find('[data-test="duration-field"]').setValue('3:00')
    await wrapper.find('form').trigger('submit')
    await flushPromises()

    expect(await todayTrackedSeconds(task.id)).toBe(3 * 3600) // not 4h
  })

  it('saves nothing for text that is not a duration, and says why', async () => {
    const repo = await getRepository()
    const p = await repo.createProject({ name: 'Website', color: '#00ff00', workspaceId: 'w1' })
    const task = await repo.createTask({ projectId: p.id, title: 'Build' })
    const wrapper = mount(EditTimeModal, { props: { task: makeTask(task.id) } })
    await flushPromises()

    const field = wrapper.find('[data-test="duration-field"]')
    await field.setValue('1:75')
    await field.trigger('keydown', { key: 'Enter' })
    await wrapper.find('form').trigger('submit')
    await flushPromises()

    expect(wrapper.find('[data-test="duration-error"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="edit-apply"]').attributes('disabled')).toBeDefined()
    expect(await todayTrackedSeconds(task.id)).toBe(0)
  })

  it('leaves out the history where the page already shows it', async () => {
    const repo = await getRepository()
    const p = await repo.createProject({ name: 'Website', color: '#00ff00', workspaceId: 'w1' })
    const task = await repo.createTask({ projectId: p.id, title: 'Build' })

    const shown = mount(EditTimeModal, { props: { task: makeTask(task.id) } })
    const hidden = mount(EditTimeModal, { props: { task: makeTask(task.id), showHistory: false } })
    await flushPromises()

    expect(shown.find('.history').exists()).toBe(true)
    expect(hidden.find('.history').exists()).toBe(false)
  })

  it("starts at today's credited time, not the clock time", async () => {
    // Local noon: the hour-long entry below must not reach back into yesterday,
    // which it does when the suite runs shortly after midnight.
    vi.useFakeTimers({ now: new Date(2026, 0, 15, 12, 0), toFake: ['Date'] })
    onTestFinished(() => {
      vi.useRealTimers()
    })
    const repo = await getRepository()
    const p = await repo.createProject({ name: 'Website', color: '#00ff00', workspaceId: 'w1' })
    const task = await repo.createTask({ projectId: p.id, title: 'Build' })
    const now = Date.now()
    const e = await repo.createEntry({
      taskId: task.id,
      startTime: new Date(now - 3_600_000).toISOString(),
      endTime: new Date(now).toISOString(),
    })
    await repo.setEntryDuration(e.id, 1_800_000, 'device-a') // shared: half the hour

    const wrapper = mount(EditTimeModal, { props: { task: makeTask(task.id) } })
    await flushPromises()

    const field = wrapper.find('[data-test="duration-field"]').element as HTMLInputElement
    expect(field.value).toBe('30m')
  })

  it('disables editing while the task timer is running', async () => {
    const repo = await getRepository()
    const p = await repo.createProject({ name: 'Website', color: '#00ff00', workspaceId: 'w1' })
    const task = await repo.createTask({ projectId: p.id, title: 'Build' })
    const running = await repo.startTimer(task.id, '', 'test-device')

    const wrapper = mount(EditTimeModal, { props: { task: makeTask(task.id) } })
    await flushPromises()

    // inputs + apply disabled, hint shown
    expect(wrapper.find('[data-test="edit-running-hint"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="duration-field"]').attributes('disabled')).toBeDefined()
    expect(wrapper.find('[data-test="edit-apply"]').attributes('disabled')).toBeDefined()

    // a click does nothing; the running timer is untouched and no entry was logged
    await wrapper.find('[data-test="edit-apply"]').trigger('click')
    await flushPromises()
    expect((await repo.getRunningEntries())[0]?.id).toBe(running.id)
    expect(await todayTrackedSeconds(task.id)).toBe(0)
    expect(wrapper.emitted('saved')).toBeFalsy()
  })
})
