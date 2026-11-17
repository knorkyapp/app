import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { flushPromises, enableAutoUnmount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import MonthGoalPlan from './MonthGoalPlan.vue'
import { useWorkingDaysStore } from '@/stores/workingDays'
import { useToastsStore } from '@/stores/toasts'
import { __setRepository, getRepository } from '@/storage'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import { formatHoursMinutes } from '@/utils/duration'
import { defaultWorkingDays, monthDays, monthPlan } from '@/utils/workGoal'
import { drag } from '@/composables/testing/pointer'
import type { ClientGoal } from '@/domain/types'
import { mountAttached } from '@/components/ui/dialogTesting'

// A dialog left mounted would still answer Escape and hold the focus.
enableAutoUnmount(afterEach)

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
  return mountAttached(MonthGoalPlan, {
    props: { goal, goalName: 'Goal 1', monthMs: 5 * H, daily, choices: [] },
    // the own-time dialog renders in place rather than at the end of <body>
    global: { plugins: [pinia], stubs: { teleport: true } },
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
  it('opens on this month, with the next one to go to', () => {
    const w = mountPlan()
    expect(monthName(w)).toMatch(/October 2026/)
    expect(firstDay(w)).toBe('goal-month-day-2026-10-01')
    expect(w.find('[data-test="goal-month-forward"]').attributes('disabled')).toBeUndefined()
    expect(w.find('[data-test="goal-month-current"]').attributes('disabled')).toBeDefined()
  })

  it('reaches one month ahead and no further', async () => {
    const w = mountPlan()
    const forward = w.find('[data-test="goal-month-forward"]')
    await forward.trigger('click')
    await forward.trigger('click')
    expect(monthName(w)).toMatch(/November 2026/)
    expect(firstDay(w)).toBe('goal-month-day-2026-11-01')
    expect(forward.attributes('disabled')).toBeDefined()
    expect(w.find('[data-test="goal-month-current"]').attributes('disabled')).toBeUndefined()
  })

  /** Next month is planned ahead: nothing tracked yet, the goal spread over
   *  its working days (November 2026 has 21). */
  it('plans the next month from its working days', async () => {
    const w = mountPlan()
    await w.find('[data-test="goal-month-forward"]').trigger('click')
    expect(w.find('[data-test="goal-stat-tracked"]').text()).toBe('0m')
    expect(w.find('[data-test="goal-stat-target"]').text()).toBe('60h')
    expect(w.find('[data-test="goal-stat-remaining"]').text()).toBe('60h')
    // 60h over 21 days
    expect(w.find('[data-test="goal-stat-perday"]').text()).toBe('2h 51m')
  })

  it('takes a day of the next month off, and spreads the goal over the rest', async () => {
    const w = mountPlan()
    await w.find('[data-test="goal-month-forward"]').trigger('click')
    await w.find('[data-test="goal-month-day-2026-11-02"]').trigger('click')
    await flushPromises()
    expect(useWorkingDaysStore().workingDaysOf('2026-11').has('2026-11-02')).toBe(false)
    // 60h over the 20 days left
    expect(w.find('[data-test="goal-stat-perday"]').text()).toBe('3h')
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
    // one month ahead, and nothing after it
    drag(grid, { x: 140 }, { x: 20 })
    await flushPromises()
    expect(monthName(w)).toMatch(/November 2026/)
    drag(grid, { x: 140 }, { x: 20 })
    await flushPromises()
    expect(monthName(w)).toMatch(/November 2026/)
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

describe('MonthGoalPlan, a custom target', () => {
  const slider = (w: ReturnType<typeof mountPlan>) => w.find('[data-test="goal-custom-slider"]')
  const target = (w: ReturnType<typeof mountPlan>) =>
    w.find('[data-test="goal-stat-target"]').text()
  const perDay = (w: ReturnType<typeof mountPlan>) =>
    w.find('[data-test="goal-stat-perday"]').text()

  it('offers a custom target in the switch as an icon, with no slider until it is picked', () => {
    const w = mountPlan()
    const [goalBtn, customBtn] = w.findAll('[data-test="goal-pick"] button')
    expect(goalBtn.text()).toBe('Goal 1')
    // the icon stands in for the word; the name is still there for a screen reader
    expect(customBtn.text()).toBe('')
    expect(customBtn.find('svg').exists()).toBe(true)
    expect(customBtn.attributes('aria-label')).toBe('Try another monthly target')
    expect(customBtn.attributes('title')).toBe('Try another monthly target')
    expect(goalBtn.attributes('aria-label')).toBeUndefined()
    expect(slider(w).exists()).toBe(false)
  })

  it('starts the slider at the goal and replans the month as it moves', async () => {
    const w = mountPlan()
    const goalPerDay = perDay(w)
    await w.find('[data-test="goal-pick-custom"]').trigger('click')
    expect((slider(w).element as HTMLInputElement).value).toBe('60')
    expect(target(w)).toBe('60h')
    expect(perDay(w)).toBe(goalPerDay)

    await slider(w).setValue('120')
    const expected = monthPlan(
      5 * H,
      { ...goal, minutes: 120 * 60 },
      defaultWorkingDays(monthDays(NOW)),
      daily,
      NOW,
    )
    expect(target(w)).toBe('120h')
    expect(w.find('[data-test="goal-custom-value"]').text()).toBe('120h')
    expect(perDay(w)).toBe(formatHoursMinutes(expected.perDayMs))
    expect(perDay(w)).not.toBe(goalPerDay)
  })

  it('goes back to the goal when the goal is picked again, without picking another', async () => {
    const w = mountPlan()
    await w.find('[data-test="goal-pick-custom"]').trigger('click')
    await slider(w).setValue('120')
    await w.find('[data-test="goal-pick-g1"]').trigger('click')
    expect(slider(w).exists()).toBe(false)
    expect(target(w)).toBe('60h')
    expect(w.emitted('pick')).toBeUndefined()
  })

  it('keeps nothing: a new plan starts on the goal again', async () => {
    const first = mountPlan()
    await first.find('[data-test="goal-pick-custom"]').trigger('click')
    await slider(first).setValue('120')
    first.unmount()

    const w = mountPlan()
    expect(slider(w).exists()).toBe(false)
    expect(target(w)).toBe('60h')
  })
})

describe('MonthGoalPlan, own time of a day', () => {
  // November 2026: 21 working days, nothing tracked, a 60 h goal
  async function openNovember() {
    const w = mountPlan()
    await w.find('[data-test="goal-month-forward"]').trigger('click')
    return w
  }
  const day = (w: ReturnType<typeof mountPlan>, key: string) =>
    w.find(`[data-test="goal-month-day-${key}"]`)

  async function setOwnTime(w: ReturnType<typeof mountPlan>, key: string, text: string) {
    await day(w, key).trigger('contextmenu')
    const field = w.find('[data-test="day-time-dialog"] input')
    await field.setValue(text)
    await w.find('[data-test="day-time-dialog"]').trigger('submit')
    await flushPromises()
  }

  it('opens on a right-click, without switching the day', async () => {
    const w = await openNovember()
    await day(w, '2026-11-02').trigger('contextmenu')
    expect(w.find('[data-test="day-time-dialog"]').exists()).toBe(true)
    expect(useWorkingDaysStore().workingDaysOf('2026-11').has('2026-11-02')).toBe(true)
    // it starts from what the plan asks of the day now
    expect((w.find('[data-test="day-time-dialog"] input').element as HTMLInputElement).value).toBe(
      '2h 51m',
    )
  })

  it('opens from the pencil too, without switching the day', async () => {
    const w = await openNovember()
    await w.find('[data-test="goal-month-edit-2026-11-02"]').trigger('click')
    expect(w.find('[data-test="day-time-dialog"]').exists()).toBe(true)
    expect(useWorkingDaysStore().workingDaysOf('2026-11').has('2026-11-02')).toBe(true)
  })

  it('names the pencil after its day', async () => {
    const w = await openNovember()
    expect(w.find('[data-test="goal-month-edit-2026-11-02"]').attributes('aria-label')).toBe(
      'Set own time for Monday, November 2',
    )
  })

  it('starts today from its whole share, not from what is left of it', async () => {
    // Mon 5 Oct: 5 h tracked today, 60 h over the 20 days from today on is
    // 3 h a day. Today's 3 h are covered, but its own time is still 3 h.
    vi.setSystemTime(new Date(2026, 9, 5, 10, 0))
    const w = mountPlan()
    await day(w, '2026-10-05').trigger('contextmenu')
    const field = w.find('[data-test="day-time-dialog"] input').element as HTMLInputElement
    expect(field.value).toBe('3h 0m')
    expect(w.find('[data-test="day-time-tracked"]').text()).toBe('5h 0m')
    expect(w.find('[data-test="day-time-left"]').text()).toBe('0m')
  })

  it('gives the day the time typed, and spreads the rest over the others', async () => {
    const w = await openNovember()
    await setOwnTime(w, '2026-11-02', '10')
    expect(w.find('[data-test="day-time-dialog"]').exists()).toBe(false)
    expect(useWorkingDaysStore().ownMinutesOn('2026-11-02')).toBe(600)
    expect(day(w, '2026-11-02').find('[data-test="goal-month-own"]').exists()).toBe(true)
    // 50 h over the 20 other days
    expect(w.find('[data-test="goal-stat-perday"]').text()).toBe('2h 30m')
  })

  it('goes back to the spread of the plan with "Automatic"', async () => {
    const w = await openNovember()
    await setOwnTime(w, '2026-11-02', '10')
    await day(w, '2026-11-02').trigger('contextmenu')
    await w.find('[data-test="day-time-auto"]').trigger('click')
    await flushPromises()
    expect(useWorkingDaysStore().ownMinutesOn('2026-11-02')).toBeNull()
    expect(day(w, '2026-11-02').find('[data-test="goal-month-own"]').exists()).toBe(false)
    expect(w.find('[data-test="goal-stat-perday"]').text()).toBe('2h 51m')
  })

  it('changes nothing on cancel', async () => {
    const w = await openNovember()
    await day(w, '2026-11-02').trigger('contextmenu')
    await w.find('[data-test="day-time-cancel"]').trigger('click')
    expect(w.find('[data-test="day-time-dialog"]').exists()).toBe(false)
    expect(useWorkingDaysStore().ownMinutesOn('2026-11-02')).toBeNull()
  })

  it('makes a day off a working day with its own time', async () => {
    const w = await openNovember()
    await setOwnTime(w, '2026-11-07', '3h') // a Saturday
    expect(useWorkingDaysStore().workingDaysOf('2026-11').has('2026-11-07')).toBe(true)
    expect(day(w, '2026-11-07').text()).toContain('3h')
  })
})
