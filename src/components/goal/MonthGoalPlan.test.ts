import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import MonthGoalPlan from './MonthGoalPlan.vue'
import { useWorkingDaysStore } from '@/stores/workingDays'
import { useToastsStore } from '@/stores/toasts'
import { __setRepository, getRepository } from '@/storage'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import { formatHoursMinutes } from '@/utils/duration'
import { drag } from '@/composables/testing/pointer'
import type { ClientGoal } from '@/domain/types'

const H = 3_600_000
const goal: ClientGoal = { id: 'g1', clientId: 'c1', label: '', minutes: 60 * 60 }

// Sat 17 Oct 2026; September 2026 has 22 working days
const NOW = new Date(2026, 9, 17, 10, 0)

const daily = new Map([
  ['2026-09-01', 4 * H],
  ['2026-09-30', 2 * H],
  ['2026-10-05', 5 * H],
])

// one pinia per test, shared with the mounted plan so a test can read its picks
let pinia: ReturnType<typeof createPinia>

function mountPlan() {
  return mount(MonthGoalPlan, {
    props: { goal, goalName: 'Goal 1', monthMs: 5 * H, daily, choices: [] },
    global: { plugins: [pinia] },
  })
}

const monthName = (w: ReturnType<typeof mountPlan>) =>
  w.find('[data-test="goal-month-name"]').text()
const firstDay = (w: ReturnType<typeof mountPlan>) =>
  w.find('[data-test^="goal-month-day-"]').attributes('data-test')

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
  pinia = createPinia()
  setActivePinia(pinia)
  __setRepository(createMemoryAdapter())
})
afterEach(() => vi.useRealTimers())

describe('MonthGoalPlan, other months', () => {
  it('opens on this month, with nothing ahead of it to go to', () => {
    const w = mountPlan()
    expect(monthName(w)).toMatch(/October 2026/)
    expect(firstDay(w)).toBe('goal-month-day-2026-10-01')
    expect(w.find('[data-test="goal-month-forward"]').attributes('disabled')).toBeDefined()
    expect(w.find('[data-test="goal-month-current"]').attributes('disabled')).toBeDefined()
  })

  it('steps back a month with the arrow', async () => {
    const w = mountPlan()
    await w.find('[data-test="goal-month-back"]').trigger('click')
    expect(monthName(w)).toMatch(/September 2026/)
    expect(firstDay(w)).toBe('goal-month-day-2026-09-01')
  })

  it('reaches back three months and no further', async () => {
    const w = mountPlan()
    const back = w.find('[data-test="goal-month-back"]')
    for (let i = 0; i < 4; i++) await back.trigger('click')
    expect(monthName(w)).toMatch(/July 2026/)
    expect(back.attributes('disabled')).toBeDefined()
  })

  it('states a past month by what was tracked in it and what it fell short by', async () => {
    const w = mountPlan()
    await w.find('[data-test="goal-month-back"]').trigger('click')
    expect(w.find('[data-test="goal-stat-tracked"]').text()).toBe('6h')
    expect(w.find('[data-test="goal-stat-target"]').text()).toBe('60h')
    expect(w.find('[data-test="goal-stat-remaining"]').text()).toBe('54h')
    expect(w.find('[data-test="goal-stat-workdays"]').text()).toBe('22')
    // nothing is left to plan in a month gone by
    expect(w.find('[data-test="goal-pace-days"]').exists()).toBe(false)
    expect(w.find('[data-test="goal-stat-perday"]').exists()).toBe(false)
  })

  it('keeps the minutes of a total that is not a whole hour', () => {
    const w = mountPlan()
    w.setProps({ monthMs: 5 * H + 20 * 60_000 })
    return w.vm.$nextTick().then(() => {
      expect(w.find('[data-test="goal-stat-tracked"]').text()).toBe(
        formatHoursMinutes(5 * H + 20 * 60_000),
      )
    })
  })

  it('goes back to this month in one tap', async () => {
    const w = mountPlan()
    const back = w.find('[data-test="goal-month-back"]')
    await back.trigger('click')
    await back.trigger('click')
    await w.find('[data-test="goal-month-current"]').trigger('click')
    expect(monthName(w)).toMatch(/October 2026/)
  })

  it('swipes right to the month before, and left to the one after', async () => {
    const w = mountPlan()
    await flushPromises() // the swipe listeners bind once the plan is there
    const grid = w.find('[data-test="goal-month-swipe"]').element
    drag(grid, { x: 20 }, { x: 140 })
    await flushPromises()
    expect(monthName(w)).toMatch(/September 2026/)
    drag(grid, { x: 140 }, { x: 20 })
    await flushPromises()
    expect(monthName(w)).toMatch(/October 2026/)
    // nothing after this month
    drag(grid, { x: 140 }, { x: 20 })
    await flushPromises()
    expect(monthName(w)).toMatch(/October 2026/)
  })

  it('keeps a day switched off in a past month to that month', async () => {
    const w = mountPlan()
    await w.find('[data-test="goal-month-back"]').trigger('click')
    await w.find('[data-test="goal-month-day-2026-09-01"]').trigger('click')
    const workingDays = useWorkingDaysStore()
    expect(workingDays.workingDaysOf('2026-09').has('2026-09-01')).toBe(false)
    expect(workingDays.workingDaysOf('2026-10').has('2026-10-01')).toBe(true)
    expect(w.find('[data-test="goal-stat-workdays"]').text()).toBe('21')
  })

  it('saves a tapped day, so it is still off after a reload', async () => {
    const w = mountPlan()
    await w.find('[data-test="goal-month-day-2026-10-05"]').trigger('click')
    await flushPromises()
    const saved = await (await getRepository()).listWorkingDays()
    expect(saved.map((d) => [d.day, d.working])).toEqual([['2026-10-05', false]])

    // a fresh start: the stores begin empty and load what was saved
    pinia = createPinia()
    setActivePinia(pinia)
    await useWorkingDaysStore().load()
    expect(useWorkingDaysStore().workingDaysOf('2026-10').has('2026-10-05')).toBe(false)
  })

  it('puts the day back and says so when it cannot be saved', async () => {
    const repo = await getRepository()
    vi.spyOn(repo, 'setWorkingDay').mockRejectedValueOnce(new Error('disk full'))
    const w = mountPlan()
    await w.find('[data-test="goal-month-day-2026-10-05"]').trigger('click')
    await flushPromises()
    expect(useWorkingDaysStore().workingDaysOf('2026-10').has('2026-10-05')).toBe(true)
    expect(useToastsStore().items.map((t) => t.message)).toEqual([
      'Could not save the working day: disk full',
    ])
  })
})
