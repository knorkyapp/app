import { describe, it, expect, beforeEach, afterEach, onTestFinished, vi } from 'vitest'
import { flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import { __setRepository, getRepository } from '@/storage'
import EditTimeModal from './EditTimeModal.vue'
import type { Task } from '@/domain/types'
import { cleanUpAfterEach, mountAttached, pressEscape, pressTab, settle } from './ui/dialogTesting'
import { FREE, planWith } from './plan/planTesting'
import { useTasksStore } from '@/stores/tasks'
import { useProjectsStore } from '@/stores/projects'

cleanUpAfterEach()

function makeTask(id: string): Task {
  return {
    id,
    projectId: 'p1',
    parentId: null,
    title: 'Build',
    estimateMinutes: null,
    billable: true,
    done: false,
    taskType: 'timed',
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

    const wrapper = mountAttached(EditTimeModal, { props: { task: makeTask(task.id) } })
    await flushPromises()

    await wrapper.find('[data-test="duration-field"]').setValue('2h30')
    await wrapper.find('form').trigger('submit')
    await flushPromises()

    expect(await todayTrackedSeconds(task.id)).toBe(2.5 * 3600)
    expect(wrapper.emitted('saved')).toBeTruthy()
  })

  it("leaves a read-only task's time alone and opens the upgrade window", async () => {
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
    await repo.createEntry({
      taskId: task.id,
      startTime: new Date(now - 3_600_000).toISOString(),
      endTime: new Date(now).toISOString(),
    })
    const plan = planWith(FREE)
    // the project sits in the newer workspace, outside what Free keeps editable
    const projects = useProjectsStore()
    projects.lookup = new Map(projects.lookup).set(p.id, { ...p, workspaceId: 'w-new' })
    const shown = { ...makeTask(task.id), projectId: p.id }
    useTasksStore().lookup = new Map([[task.id, shown]])

    const wrapper = mountAttached(EditTimeModal, { props: { task: shown } })
    await flushPromises()
    await wrapper.find('[data-test="duration-field"]').setValue('2h')
    await wrapper.find('form').trigger('submit')
    await flushPromises()

    // the hour is still there: nothing was deleted for an entry the server would refuse
    expect(await todayTrackedSeconds(task.id)).toBe(3600)
    expect(plan.upgradeFor).toBe('read-only')
    expect(wrapper.emitted('saved')).toBeFalsy()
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

    const wrapper = mountAttached(EditTimeModal, { props: { task: makeTask(task.id) } })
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
    const wrapper = mountAttached(EditTimeModal, { props: { task: makeTask(task.id) } })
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

    const shown = mountAttached(EditTimeModal, { props: { task: makeTask(task.id) } })
    const hidden = mountAttached(EditTimeModal, {
      props: { task: makeTask(task.id), showHistory: false },
    })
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

    const wrapper = mountAttached(EditTimeModal, { props: { task: makeTask(task.id) } })
    await flushPromises()

    const field = wrapper.find('[data-test="duration-field"]').element as HTMLInputElement
    expect(field.value).toBe('30m')
  })

  it('disables editing while the task timer is running', async () => {
    const repo = await getRepository()
    const p = await repo.createProject({ name: 'Website', color: '#00ff00', workspaceId: 'w1' })
    const task = await repo.createTask({ projectId: p.id, title: 'Build' })
    const running = await repo.startTimer(task.id, '', 'test-device')

    const wrapper = mountAttached(EditTimeModal, { props: { task: makeTask(task.id) } })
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

describe('EditTimeModal, keyboard', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    __setRepository(createMemoryAdapter())
  })
  afterEach(() => {
    __setRepository(null)
  })

  async function openFrom(opener: HTMLElement) {
    const repo = await getRepository()
    const p = await repo.createProject({ name: 'Website', color: '#00ff00', workspaceId: 'w1' })
    const task = await repo.createTask({ projectId: p.id, title: 'Build' })
    const yesterday = Date.now() - 24 * 3600_000
    await repo.createEntry({
      taskId: task.id,
      startTime: new Date(yesterday - 3600_000).toISOString(),
      endTime: new Date(yesterday).toISOString(),
      note: '',
    })
    document.body.appendChild(opener)
    opener.focus()
    const wrapper = mountAttached(EditTimeModal, {
      props: { task: makeTask(task.id) },
      attachTo: document.body,
    })
    await settle()
    return wrapper
  }

  it('is a dialog named by its title, with the focus inside', async () => {
    const wrapper = await openFrom(document.createElement('button'))
    const dlg = wrapper.get('[data-test="edit-time-modal"]').element
    expect(dlg.getAttribute('role')).toBe('dialog')
    expect(document.getElementById(dlg.getAttribute('aria-labelledby')!)?.textContent).toContain(
      'Build',
    )
    expect(dlg.contains(document.activeElement)).toBe(true)
    wrapper.unmount()
  })

  it('opens with the cursor in the time field, the reason it was opened', async () => {
    const wrapper = await openFrom(document.createElement('button'))
    expect(document.activeElement).toBe(wrapper.get('[data-test="duration-field"]').element)
    wrapper.unmount()
  })

  it("shows today's time in the field that holds the cursor, once it has loaded", async () => {
    const repo = await getRepository()
    const p = await repo.createProject({ name: 'Website', color: '#00ff00', workspaceId: 'w1' })
    const task = await repo.createTask({ projectId: p.id, title: 'Build' })
    const now = Date.now()
    await repo.createEntry({
      taskId: task.id,
      startTime: new Date(now - 20 * 60_000).toISOString(),
      endTime: new Date(now).toISOString(),
      note: '',
    })
    const wrapper = mountAttached(EditTimeModal, {
      props: { task: makeTask(task.id) },
      attachTo: document.body,
    })
    await settle()
    const field = wrapper.get('[data-test="duration-field"]').element as HTMLInputElement
    expect(document.activeElement).toBe(field)
    expect(field.value).toBe('20m')
    wrapper.unmount()
  })

  it('with the timer running, leaves the shut field and keeps the focus inside', async () => {
    const repo = await getRepository()
    const p = await repo.createProject({ name: 'Website', color: '#00ff00', workspaceId: 'w1' })
    const task = await repo.createTask({ projectId: p.id, title: 'Build' })
    await repo.startTimer(task.id, '', 'test-device')
    const opener = document.createElement('button')
    document.body.appendChild(opener)
    opener.focus()
    const wrapper = mountAttached(EditTimeModal, {
      props: { task: makeTask(task.id) },
      attachTo: document.body,
    })
    await settle()
    await flushPromises()
    expect(document.activeElement).toBe(wrapper.get('[data-test="edit-time-close"]').element)
    wrapper.unmount()
  })

  it('keeps Tab inside: from the close button backwards it goes to the last control', async () => {
    const wrapper = await openFrom(document.createElement('button'))
    const dlg = wrapper.get('[data-test="edit-time-modal"]').element
    const close = wrapper.get('[data-test="edit-time-close"]').element as HTMLElement
    expect(close.getAttribute('aria-label')).toBe('Close')
    close.focus()
    pressTab(close, { shift: true })
    expect(document.activeElement).not.toBe(close)
    expect(dlg.contains(document.activeElement)).toBe(true)
    wrapper.unmount()
  })

  it('closes on Escape and gives the focus back to what opened it', async () => {
    const opener = document.createElement('button')
    const wrapper = await openFrom(opener)
    pressEscape(wrapper.get('[data-test="duration-field"]').element)
    await settle()
    expect(wrapper.emitted('close')).toHaveLength(1)
    wrapper.unmount()
    expect(document.activeElement).toBe(opener)
  })

  it('Escape in a history row being retimed cancels that, and leaves the dialog open', async () => {
    const wrapper = await openFrom(document.createElement('button'))
    await wrapper.find('[data-test="duration-edit"]').trigger('click')
    const field = wrapper.get('[data-test="duration-input"]')
    pressEscape(field.element)
    await settle()
    expect(wrapper.find('[data-test="duration-input"]').exists()).toBe(false)
    expect(wrapper.emitted('close')).toBeUndefined()
    wrapper.unmount()
  })
})
