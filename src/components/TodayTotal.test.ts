import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mount, flushPromises, type VueWrapper } from '@vue/test-utils'
import { createRouter, createMemoryHistory } from 'vue-router'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import { __setRepository, getRepository } from '@/storage'
import { useTimerStore } from '@/stores/timer'
import { useTasksStore } from '@/stores/tasks'
import { useViewStore } from '@/stores/view'
import { formatHoursMinutes } from '@/utils/duration'
import { i18n } from '@/i18n'
import TodayTotal from './TodayTotal.vue'
import TaskDrawer from './TaskDrawer.vue'

let activePinia: ReturnType<typeof createPinia>
let taskId1: string
let taskId2: string
let wrapper: VueWrapper | null = null

let router: ReturnType<typeof createRouter>

function mountIt(props: { compact?: boolean } = {}) {
  router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/:any(.*)*', component: { template: '<div />' } }],
  })
  return mount(TodayTotal, {
    props,
    global: { plugins: [activePinia, router], stubs: { teleport: true, TaskDrawer: true } },
  })
}

/** Ten finished minutes on `taskId` today, the tasks loaded, and the popup open. */
async function openWithTimeOn(taskId: string) {
  const end = new Date()
  const repo = await getRepository()
  await repo.createEntry({
    taskId,
    startTime: clampedStart(600_000, end).toISOString(),
    endTime: end.toISOString(),
    note: '',
  })
  await useTasksStore().loadAll()
  wrapper = mountIt()
  await flushPromises()
  await wrapper.find('[data-test="today-total"]').trigger('click')
  await flushPromises()
  return wrapper
}

/**
 * A "started N ms ago" fixture clamped to never start before local midnight.
 * Between 00:00 and 01:00, `Date.now() - msAgo` alone can land the start on
 * *yesterday*, which todayRange() then excludes from the total — clamping
 * keeps the fixture meaningful (and the assertion honest) at every hour.
 */
function clampedStart(msAgo: number, end: Date): Date {
  const startOfToday = new Date(end.getFullYear(), end.getMonth(), end.getDate())
  return new Date(Math.max(end.getTime() - msAgo, startOfToday.getTime()))
}

/**
 * The BlinkingClock text for the span [start, end]. Mirrors the component's own
 * branch — seconds under a minute (e.g. "42s"), blinking H:MM (colon or space) at
 * or above it — so the assertion stays honest even when a clamped fixture lands
 * under 60s (possible in the first minute after local midnight).
 */
function hmRegex(start: Date, end: Date): RegExp {
  const ms = end.getTime() - start.getTime()
  if (ms < 60_000) {
    return new RegExp(`${Math.floor(ms / 1000)}s$`)
  }
  const totalMinutes = Math.floor(ms / 60_000)
  const h = Math.floor(totalMinutes / 60)
  const m = totalMinutes % 60
  return new RegExp(`${h}[:\\s]${String(m).padStart(2, '0')}`)
}

describe('TodayTotal', () => {
  beforeEach(async () => {
    activePinia = createPinia()
    setActivePinia(activePinia)
    __setRepository(createMemoryAdapter())
    localStorage.clear()
    const repo = await getRepository()
    const cust = await repo.createClient({ name: 'Acme', color: '#ff0000', workspaceId: 'w1' })
    const p = await repo.createProject({
      name: 'Website',
      color: '#00ff00',
      clientId: cust.id,
      workspaceId: 'w1',
    })
    taskId1 = (await repo.createTask({ projectId: p.id, title: 'Alpha' })).id
    taskId2 = (await repo.createTask({ projectId: p.id, title: 'Beta' })).id
  })

  afterEach(async () => {
    i18n.global.locale.value = 'en'
    setActivePinia(activePinia)
    const timer = useTimerStore()
    if (timer.runningEntries.length > 0) await timer.stopAll()
    wrapper?.unmount()
    wrapper = null
  })

  it('is there before anything ran today, labelled and at zero', async () => {
    wrapper = mountIt()
    await flushPromises()

    expect(wrapper.find('[data-test="today-label"]').text()).toBe('Work today')
    expect(wrapper.find('[data-test="today-total"]').text()).toMatch(/0s$/)
  })

  it('shows the time alone when compact, where the bar has no room for the words', async () => {
    wrapper = mountIt({ compact: true })
    await flushPromises()

    expect(wrapper.find('[data-test="today-label"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="today-total"]').text()).toMatch(/0s$/)
  })

  it("shows today's total worked time (all tasks), not the current session", async () => {
    wrapper = mountIt()
    await flushPromises()

    const timer = useTimerStore()
    const tasks = useTasksStore()
    await tasks.loadAll()

    // a past, finished session today on task1 (clamped so it can't spill into
    // yesterday when this runs between 00:00 and 01:00 local time)
    const end = new Date()
    const start = clampedStart(3_600_000, end)
    const repo = await getRepository()
    await repo.createEntry({
      taskId: taskId1,
      startTime: start.toISOString(),
      endTime: end.toISOString(),
      note: '',
    })
    await tasks.loadTotals()

    await timer.start(taskId1, '') // new live session starts at 0
    await flushPromises()

    // the clock reflects today's total (finished + live), shown as a blinking
    // H:MM clock (the ':' may be a space mid-blink)
    expect(wrapper.find('[data-test="today-total"]').text()).toMatch(hmRegex(start, end))
  })

  it('opens the popup from the total and breaks it down per task, longest first', async () => {
    wrapper = mountIt()
    await flushPromises()

    const tasks = useTasksStore()
    const repo = await getRepository()
    // two finished sessions today on different tasks (clamped so neither can
    // spill into yesterday when this runs between 00:00 and 01:00 local time)
    const end = new Date()
    const start1 = clampedStart(3_600_000, end)
    // derive start2 from start1 (not from `end`) so its span is always strictly
    // shorter than start1's, even when both would otherwise clamp to the same
    // midnight instant — that keeps the longest-first assertion a real check
    const start2 = new Date(start1.getTime() + (end.getTime() - start1.getTime()) / 2)
    await repo.createEntry({
      taskId: taskId1,
      startTime: start1.toISOString(),
      endTime: end.toISOString(),
      note: '',
    })
    await repo.createEntry({
      taskId: taskId2,
      startTime: start2.toISOString(),
      endTime: end.toISOString(),
      note: '',
    })
    await tasks.loadAll()
    await tasks.loadTotals()
    await flushPromises()

    expect(wrapper.find('[data-test="today-pop"]').exists()).toBe(false)
    await wrapper.find('[data-test="today-total"]').trigger('click')
    await flushPromises()

    expect(wrapper.find('[data-test="today-pop"]').exists()).toBe(true)
    const rows = wrapper.findAll('[data-test="today-task"]')
    expect(rows).toHaveLength(2)
    expect(rows[0].text()).toContain('Alpha')
    expect(rows[0].text()).toContain(formatHoursMinutes(end.getTime() - start1.getTime()))
  })

  /** A task that is gone still has time today; its row says so in the app's language. */
  it('names a task it cannot find in the app language', async () => {
    i18n.global.locale.value = 'de'
    wrapper = mountIt()
    await flushPromises()

    const end = new Date()
    const repo = await getRepository()
    await repo.createEntry({
      taskId: taskId1,
      startTime: clampedStart(600_000, end).toISOString(),
      endTime: end.toISOString(),
      note: '',
    })
    // The tasks list is never loaded, so the task is unknown here.
    await wrapper.find('[data-test="today-total"]').trigger('click')
    await flushPromises()

    const row = wrapper.find('[data-test="today-task"]')
    expect(row.text()).toContain('Aufgabe')
    // nothing to open: the row is inert
    expect(row.attributes('disabled')).toBeDefined()
  })

  it('opens an open task in the side panel and closes the popup', async () => {
    const w = await openWithTimeOn(taskId1)

    expect(w.findComponent(TaskDrawer).exists()).toBe(false)
    await w.find('[data-test="today-task"]').trigger('click')
    await flushPromises()

    expect(w.find('[data-test="today-pop"]').exists()).toBe(false)
    expect(w.findComponent(TaskDrawer).props('task')).toMatchObject({ id: taskId1 })
    expect(useViewStore().highlightTaskId).toBeNull()
  })

  it('jumps to a done task on the Tasks screen and flags it to flash', async () => {
    const repo = await getRepository()
    await repo.setTaskDone(taskId2, true)
    const w = await openWithTimeOn(taskId2)
    await router.push('/report/2026-10')

    const row = w.find('[data-test="today-task"]')
    expect(row.classes()).toContain('done')
    await row.trigger('click')
    await flushPromises()

    expect(w.find('[data-test="today-pop"]').exists()).toBe(false)
    expect(w.findComponent(TaskDrawer).exists()).toBe(false)
    expect(router.currentRoute.value.path).toBe('/')
    expect(useViewStore().highlightTaskId).toBe(taskId2)
  })
})
