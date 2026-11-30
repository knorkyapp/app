import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import WorkGoalCard from './WorkGoalCard.vue'
import { monthDays, defaultWorkingDays, monthPlan } from '@/utils/workGoal'
import { useSettingsStore } from '@/stores/settings'
import { formatDuration, formatHoursMinutes } from '@/utils/duration'
import type { ClientGoal } from '@/domain/types'

const H = 3_600_000
const MIN = 60_000

const goal = (minutes: number, label = ''): ClientGoal => ({
  id: `g${minutes}`,
  clientId: 'c1',
  label,
  minutes,
})

// one pinia per test, shared with the mounted card so a test can seed or read
// the persisted goal pick the card works from
let pinia: ReturnType<typeof createPinia>

function mountCard(props: {
  goals: ClientGoal[]
  weekMs: number
  monthMs: number
  compact?: boolean
  daily?: Map<string, number>
  toggleable?: boolean
}) {
  return mount(WorkGoalCard, { props, global: { plugins: [pinia] } })
}

beforeEach(() => {
  // a week inside one month (Tue 2026-09-15), so no test lands on a week the
  // month's edge cuts; those have their own block and their own day
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(2026, 8, 15, 9, 0, 0))
  pinia = createPinia()
  setActivePinia(pinia)
  // most of these describe the plain week; the catch-up bar has its own block
  useSettingsStore().workGoalBar = 'week'
})

describe('WorkGoalCard', () => {
  const base = {
    goals: [goal(3600, 'Minimum'), goal(4800, 'Desired')],
    weekMs: 9 * H,
    monthMs: 42 * H,
  }

  // the last goal is where the bar ends, so it needs no line of its own
  it('marks every goal but the last, which is the end of the bar', () => {
    const w = mountCard(base)
    expect(w.findAll('[data-test="goal-marker"]')).toHaveLength(1)
  })

  it('marks two of three goals', () => {
    const w = mountCard({ ...base, goals: [goal(3600), goal(4800), goal(7200)] })
    expect(w.findAll('[data-test="goal-marker"]')).toHaveLength(2)
  })

  it('marks nothing for a single goal', () => {
    const w = mountCard({ ...base, goals: [goal(3600)] })
    expect(w.findAll('[data-test="goal-marker"]')).toHaveLength(0)
  })

  it('falls back to a positional name for an unlabelled goal', () => {
    const w = mountCard({ ...base, goals: [goal(3600), goal(4800)] })
    expect(w.find('[data-test="goal-remaining"]').text()).toContain('Goal 1')
    expect(w.find('[data-test="goal-remaining"]').text()).toContain('Goal 2')
  })

  it("uses the goal's own label when it has one", () => {
    const w = mountCard(base)
    expect(w.find('[data-test="goal-remaining"]').text()).toContain('Minimum')
    expect(w.find('[data-test="goal-remaining"]').text()).toContain('Desired')
  })

  it("carries each rung's own weekly pace next to what is left to it", () => {
    const w = mountCard(base)
    const weeklyMin = (3600 / (52 / 12)) * 60_000
    const line = w.find('[data-test="goal-remaining-g3600"]').text()
    expect(line).toContain(`+${formatHoursMinutes(weeklyMin - 9 * H)}`)
    expect(line).toContain(formatHoursMinutes(weeklyMin))
  })

  it('colours the bar by zone', () => {
    expect(
      mountCard({ ...base, weekMs: 5 * H })
        .find('[data-test="goal-bar"]')
        .classes(),
    ).toContain('zone-under-min')
    expect(
      mountCard({ ...base, weekMs: 15 * H })
        .find('[data-test="goal-bar"]')
        .classes(),
    ).toContain('zone-on-track')
    const over = mountCard({ ...base, weekMs: 20 * H })
    expect(over.find('[data-test="goal-bar"]').classes()).toContain('zone-exceeded')
    expect(over.find('[data-test="goal-fill"]').attributes('style')).toContain('width: 100%')
  })

  it('swaps a goal line to "reached" once it is met', () => {
    const w = mountCard({ ...base, weekMs: 15 * H })
    const text = w.find('[data-test="goal-remaining"]').text()
    expect(text).toMatch(/Minimum reached/i)
    expect(text).toMatch(/to Desired/i)
  })

  it('states the month against the goal in play, not against every goal', () => {
    const w = mountCard(base)
    // whole hours drop their "0m"
    expect(w.find('[data-test="goal-stat-tracked"]').text()).toBe('42h')
    expect(w.find('[data-test="goal-stat-target"]').text()).toBe('60h')
    expect(w.find('[data-test="goal-stat-remaining"]').text()).toBe('18h')
    // the other goal's 80h belongs to the switch, not to five numbers at once
    expect(w.find('[data-test="goal-month-stats"]').text()).not.toContain(
      formatHoursMinutes(80 * H),
    )
  })

  it('renders nothing goal-shaped when the list is empty', () => {
    const w = mountCard({ ...base, goals: [] })
    expect(w.findAll('[data-test="goal-marker"]')).toHaveLength(0)
    expect(w.find('[data-test="goal-remaining"]').exists()).toBe(false)
  })

  describe('month plan', () => {
    // A fixed mid-month weekday: on the real date, the last day of a month
    // has no working day left to switch off or plan for.
    beforeEach(() => {
      vi.useFakeTimers()
      vi.setSystemTime(new Date(2026, 8, 15, 9, 0, 0)) // Tue 2026-09-15
    })
    afterEach(() => vi.useRealTimers())

    // the month the card sees: the faked one
    const days = () => monthDays(new Date())
    const working = () => defaultWorkingDays(days())
    // 42 h tracked against a 60 h minimum -> Minimum is the next unreached goal
    const planFor = (goals: ClientGoal[], monthMs: number, on = working()) =>
      monthPlan(
        monthMs,
        [...goals].sort((a, b) => a.minutes - b.minutes)[0],
        on,
        undefined,
        new Date(),
      )

    it("shows the working days left and the active goal's per-day spread", () => {
      const w = mountCard(base)
      const expected = planFor(base.goals, base.monthMs)
      expect(w.find('[data-test="goal-pace"]').exists()).toBe(true)
      expect(w.find('[data-test="goal-pace-days"]').text()).toBe(String(expected.daysLeft))
      // the card drops "0m" on a whole hour, so this must too: today's spread can be one
      expect(w.find('[data-test="goal-stat-perday"]').text()).toBe(
        formatDuration(expected.perDayMs, { style: 'hm', dropZeroMinutes: true }),
      )
      // which goal those numbers follow is the switch's job to say
      expect(w.find('[data-test="goal-pick-g3600"]').classes()).toContain('active')
    })

    it('follows the next unreached goal until one is picked', () => {
      const w = mountCard(base)
      expect(w.find('[data-test="goal-pick-g3600"]').classes()).toContain('active')
      expect(w.find('[data-test="goal-pick-g4800"]').classes()).not.toContain('active')
    })

    it('rebuilds the plan around the goal you pick', async () => {
      const w = mountCard(base)
      const before = w.find('[data-test="goal-stat-perday"]').text()
      await w.find('[data-test="goal-pick-g4800"]').trigger('click')
      const expected = monthPlan(base.monthMs, base.goals[1], working(), undefined, new Date())
      const perDay = w.find('[data-test="goal-stat-perday"]').text()
      expect(perDay).not.toBe(before)
      expect(perDay).toBe(formatDuration(expected.perDayMs, { style: 'hm', dropZeroMinutes: true }))
      expect(w.find('[data-test="goal-stat-target"]').text()).toBe('80h')
      expect(w.find('[data-test="goal-pick-g4800"]').classes()).toContain('active')
    })

    it('offers the one goal next to a custom target when there is only one goal', () => {
      const w = mountCard({ ...base, goals: [goal(3600, 'Minimum')] })
      const pick = w.find('[data-test="goal-pick"]')
      const names = pick.findAll('button').map((b) => b.attributes('aria-label') ?? b.text())
      expect(names).toEqual(['Minimum', 'Try another monthly target'])
      expect(pick.find('button.active').text()).toBe('Minimum')
      expect(w.find('[data-test="goal-month-grid"]').exists()).toBe(true)
    })

    it('draws the whole month, not just the days that are left', () => {
      const w = mountCard(base)
      const all = days()
      const cells = w.findAll('[data-test="goal-month-grid"] .pace-cell')
      expect(cells).toHaveLength(all.length)
      expect(cells[0].text()).toContain(String(all[0].dayOfMonth))
      expect(cells.at(-1)?.text()).toContain(String(all.at(-1)!.dayOfMonth))
    })

    it('starts the 1st in its own weekday column', () => {
      const w = mountCard(base)
      const first = days()[0]
      // the column sits on the day's slot, which holds the day and its pencil
      const cell = w.find(`[data-test="goal-month-day-${first.dateKey}"]`)
      expect(cell.element.parentElement?.getAttribute('style')).toContain(
        `grid-column-start: ${first.weekday + 1}`,
      )
    })

    it('rotates the weekday header and the first-day column with the week start', () => {
      useSettingsStore().weekStart = 'sunday'
      const w = mountCard({ goals: [goal(160 * 60)], weekMs: 0, monthMs: 0 })
      const headers = w.findAll('.grid-weekday').map((h) => h.text())
      // 2024-01-07 is a Sunday; the header must lead with it
      const sunName = new Intl.DateTimeFormat('en', { weekday: 'short' }).format(
        new Date(2024, 0, 7),
      )
      expect(headers[0]).toBe(sunName)
      const first = w.findAll('[data-test="goal-month-grid"] .day-slot')[0]
      const today = new Date()
      const firstOfMonth = new Date(today.getFullYear(), today.getMonth(), 1)
      expect(first.attributes('style')).toContain(`grid-column-start: ${firstOfMonth.getDay() + 1}`)
    })

    // Today carries a "share left" plan only on a working day (see
    // MonthPlanDay.planMs); on a day off nothing is owed and the cell shows a
    // single tracked total. These tests are about the working-day case, so the
    // clock is pinned to a weekday.
    describe('on a working weekday', () => {
      beforeEach(() => {
        vi.useFakeTimers()
        vi.setSystemTime(new Date(2026, 8, 15, 9, 0, 0)) // Tue 2026-09-15
      })
      afterEach(() => vi.useRealTimers())

      it('marks today with its total so far and what is left on it', () => {
        const todayKey = monthDays(new Date()).find((d) => d.isToday)!.dateKey
        // a quarter hour: small enough to stay under the day's share on any
        // day of any month, so the number below the total is never 0:00
        const daily = new Map([[todayKey, 15 * MIN]])
        const w = mountCard({ ...base, daily })
        const expected = monthPlan(base.monthMs, base.goals[0], working(), daily, new Date())
        const cell = w.find(`[data-test="goal-month-day-${todayKey}"]`)
        expect(cell.classes()).toContain('today')
        // what is left of today's share — the day's share less what is already
        // on it — and below it the total tracked today
        expect(cell.find('.day-time').text()).toBe(
          `+${formatHoursMinutes(expected.perDayMs - 15 * MIN)}`,
        )
        expect(cell.find('[data-test="goal-month-sub"]').text()).toBe(formatHoursMinutes(15 * MIN))
      })
    })

    it('gives every cell the same three line boxes, whatever it has to say', () => {
      const w = mountCard(base)
      const cells = w.findAll('[data-test="goal-month-grid"] .pace-cell')
      for (const cell of cells) {
        expect(cell.find('.pace-day-head').exists()).toBe(true)
        expect(cell.find('.day-time').exists()).toBe(true)
        expect(cell.find('[data-test="goal-month-sub"]').exists()).toBe(true)
      }
    })

    it('leaves the day-number line to the day number alone', () => {
      const w = mountCard(base)
      const todayKey = monthDays(new Date()).find((d) => d.isToday)!.dateKey
      const head = w.find(`[data-test="goal-month-day-${todayKey}"] .pace-day-head`)
      expect(head.text()).toBe(String(new Date().getDate()))
      expect(head.find('svg').exists()).toBe(false)
    })

    it('hangs the share tick in the cell corner, outside the number lines', () => {
      const day = shareDay()
      const norm = planFor(base.goals, base.monthMs).normPerDayMs
      const w = mountCard({ ...base, daily: new Map([[day.dateKey, norm]]) })
      const tick = w.find(
        `[data-test="goal-month-day-${day.dateKey}"] [data-test="goal-month-won"]`,
      )
      expect(tick.element.parentElement).toBe(
        w.find(`[data-test="goal-month-day-${day.dateKey}"]`).element,
      )
      expect(tick.attributes('width')).toBe('14')
    })

    // pinned to a weekday for the same reason as the block above
    describe('on a working weekday', () => {
      beforeEach(() => {
        vi.useFakeTimers()
        vi.setSystemTime(new Date(2026, 8, 15, 9, 0, 0)) // Tue 2026-09-15
      })
      afterEach(() => vi.useRealTimers())

      it('singles out what today still asks for as the one emphasised number', () => {
        const todayKey = monthDays(new Date()).find((d) => d.isToday)!.dateKey
        const daily = new Map([[todayKey, 15 * MIN]])
        const w = mountCard({ ...base, daily })
        const expected = monthPlan(base.monthMs, base.goals[0], working(), daily, new Date())
        const emphasised = w.findAll('[data-test="goal-month-grid"] .day-today')
        expect(emphasised).toHaveLength(1)
        expect(emphasised[0].text()).toBe(`+${formatHoursMinutes(expected.perDayMs - 15 * MIN)}`)
        expect(w.find(`[data-test="goal-month-day-${todayKey}"] .day-time`).classes()).toContain(
          'day-today',
        )
      })
    })

    it('shows only one number on a day that is not today', () => {
      const w = mountCard(base)
      const expected = planFor(base.goals, base.monthMs)
      const ahead = expected.days.find((d) => !d.isPast && !d.isToday && d.isWorking)
      const past = expected.days.find((d) => d.isPast)
      // late in a month there may be no working day left after today
      // the sub-line exists on every cell so the rows stay level; it is blank
      // on every day but today
      if (ahead) {
        const cell = w.find(`[data-test="goal-month-day-${ahead.dateKey}"]`)
        expect(cell.find('.day-time').text()).toBe(formatHoursMinutes(expected.perDayMs))
        expect(cell.find('[data-test="goal-month-sub"]').text()).toBe('')
      }
      if (past) {
        expect(
          w
            .find(`[data-test="goal-month-day-${past.dateKey}"]`)
            .find('[data-test="goal-month-sub"]')
            .text(),
        ).toBe('')
      }
    })

    it('reports what was tracked on a past day rather than a plan', () => {
      const past = days().filter((d) => d.isPast)
      // nothing to assert on the 1st of a month — the util test pins the rule
      if (past.length === 0) return
      const daily = new Map([[past[0].dateKey, 3 * H]])
      const w = mountCard({ ...base, daily })
      const cell = w.find(`[data-test="goal-month-day-${past[0].dateKey}"]`)
      expect(cell.classes()).toContain('past')
      expect(cell.text()).toContain(formatHoursMinutes(3 * H))
    })

    it('starts with weekends switched off', () => {
      const w = mountCard(base)
      const weekend = days().filter((d) => d.isWeekend)
      for (const d of weekend) {
        expect(w.find(`[data-test="goal-month-day-${d.dateKey}"]`).classes()).toContain('off')
      }
    })

    it('switches a day off when clicked, spreading the work over fewer days', async () => {
      const w = mountCard(base)
      const expected = planFor(base.goals, base.monthMs)
      const target = expected.days.find((d) => d.isWorking && !d.isPast)!
      await w.find(`[data-test="goal-month-day-${target.dateKey}"]`).trigger('click')

      const fewer = new Set(working())
      fewer.delete(target.dateKey)
      const after = planFor(base.goals, base.monthMs, fewer)
      expect(w.find(`[data-test="goal-month-day-${target.dateKey}"]`).classes()).toContain('off')
      expect(w.find('[data-test="goal-pace-days"]').text()).toContain(String(after.daysLeft))
      expect(after.daysLeft).toBe(expected.daysLeft - 1)
      if (after.daysLeft > 0) {
        expect(w.find('[data-test="goal-stat-perday"]').text()).toBe(
          formatDuration(after.perDayMs, { style: 'hm', dropZeroMinutes: true }),
        )
      }
    })

    it('switches a weekend on when clicked', async () => {
      const weekend = days().find((d) => d.isWeekend && !d.isPast)
      // late in a month there may be no weekend left; the toggle is symmetric
      if (!weekend) return
      const w = mountCard(base)
      const before = w.find('[data-test="goal-pace-days"]').text()
      await w.find(`[data-test="goal-month-day-${weekend.dateKey}"]`).trigger('click')
      const cell = w.find(`[data-test="goal-month-day-${weekend.dateKey}"]`)
      expect(cell.classes()).not.toContain('off')
      expect(w.find('[data-test="goal-pace-days"]').text()).not.toBe(before)
    })

    it('still draws the month once every goal is reached', () => {
      const w = mountCard({ ...base, monthMs: 100 * H })
      expect(w.find('[data-test="goal-month-grid"]').exists()).toBe(true)
      // nothing left to do, so the "left" number becomes the verdict
      expect(w.find('[data-test="goal-stat-remaining"]').text()).toMatch(/reached/i)
    })

    // Today is never tinted — it wears the primary ring instead — so the tint
    // and the tick are checked on a past day whenever the month has one.
    const shareDay = () => days().find((d) => d.isPast) ?? days().find((d) => d.isToday)!

    it('ticks a day that carried its share of the month', () => {
      const day = shareDay()
      const norm = planFor(base.goals, base.monthMs).normPerDayMs
      const w = mountCard({ ...base, daily: new Map([[day.dateKey, norm]]) })
      const cell = w.find(`[data-test="goal-month-day-${day.dateKey}"]`)
      expect(cell.find('[data-test="goal-month-won"]').exists()).toBe(true)
      if (day.isPast) expect(cell.classes()).toContain('tier-full')
      // the tick says in words what the tint says in colour
      expect(cell.attributes('title')).toMatch(/daily share met/i)
      // and it is the only day with one — no other day has hours on it
      expect(w.findAll('[data-test="goal-month-won"]')).toHaveLength(1)
    })

    it('leaves a day that fell short of its share unticked', () => {
      const day = shareDay()
      const norm = planFor(base.goals, base.monthMs).normPerDayMs
      const w = mountCard({ ...base, daily: new Map([[day.dateKey, norm / 2]]) })
      const cell = w.find(`[data-test="goal-month-day-${day.dateKey}"]`)
      if (day.isPast) expect(cell.classes()).toContain('tier-partial')
      expect(cell.find('[data-test="goal-month-won"]').exists()).toBe(false)
      expect(cell.attributes('title')).not.toMatch(/daily share met/i)
    })

    it('ticks a day that beat its share, not just one that met it', () => {
      const day = shareDay()
      const norm = planFor(base.goals, base.monthMs).normPerDayMs
      const w = mountCard({ ...base, daily: new Map([[day.dateKey, 3 * norm]]) })
      const cell = w.find(`[data-test="goal-month-day-${day.dateKey}"]`)
      if (day.isPast) expect(cell.classes()).toContain('tier-over')
      expect(cell.find('[data-test="goal-month-won"]').exists()).toBe(true)
    })

    it('ticks no day the month has nothing on', () => {
      const w = mountCard(base)
      expect(w.findAll('[data-test="goal-month-won"]')).toHaveLength(0)
    })

    it('leaves the month row to the compact card: the plan says it in full', () => {
      expect(mountCard(base).find('[data-test="goal-month-row"]').exists()).toBe(false)
    })

    it('renders no month plan in the compact card', () => {
      const w = mountCard({ ...base, compact: true })
      expect(w.find('[data-test="goal-pace"]').exists()).toBe(false)
    })

    it('renders no month plan without goals', () => {
      const w = mountCard({ ...base, goals: [] })
      expect(w.find('[data-test="goal-pace"]').exists()).toBe(false)
    })
  })

  describe('compact variant', () => {
    // a monthly target as the weekly pace it spreads to — the bar's full width
    const weekly = (minutes: number) => (minutes / (52 / 12)) * 60_000
    const weeklyMax = () => weekly(4800)
    const weeklyMin = () => weekly(3600)

    it('shows a slim bar and a tracked / target total', () => {
      const w = mountCard({ ...base, compact: true })
      expect(w.find('.goal').classes()).toContain('compact')
      expect(w.find('[data-test="goal-bar"]').exists()).toBe(true)
      // 42h tracked this month: Minimum is the goal in play, so the bar is its
      // ladder alone — one rung, which is the end of the track and needs no line
      expect(w.findAll('[data-test="goal-marker"]')).toHaveLength(0)
      const total = w.find('[data-test="goal-compact-total"]').text()
      expect(total).toContain('9h') // tracked
      expect(total).toContain(formatHoursMinutes(weeklyMin())) // ≈ 13h 51m
    })

    it('omits the full-card month stats and big week total', () => {
      const w = mountCard({ ...base, compact: true })
      expect(w.find('[data-test="goal-week-total"]').exists()).toBe(false)
      expect(w.find('[data-test="goal-month-stats"]').exists()).toBe(false)
    })

    it('drops the prose under the bar', () => {
      const w = mountCard({ ...base, compact: true })
      expect(w.find('[data-test="goal-remaining"]').exists()).toBe(false)
    })

    it('rides the remaining time to the next goal on the fill edge', () => {
      // 9h tracked: below both weekly targets (~13h51m min, ~18h28m desired)
      const w = mountCard({ ...base, compact: true })
      const badge = w.find('[data-test="goal-bar-badge"]')
      expect(badge.exists()).toBe(true)
      // the minimum is the next rung — and the track the bar runs to
      expect(badge.text()).toBe(`+${formatHoursMinutes(weeklyMin() - 9 * H)}`)
      // anchored where the fill ends, not at a fixed spot on the track
      // (Number() drops the trailing zeros the DOM drops when it reparses)
      const fillPct = Number((((9 * H) / weeklyMin()) * 100).toFixed(2))
      expect(badge.attributes('style')).toContain(`left: ${fillPct}%`)
      expect(badge.classes()).not.toContain('inside')
    })

    it('counts down to the next unreached goal once the first is met', () => {
      // 15h tracked: past the weekly minimum (~13h51m), still under desired
      const w = mountCard({ ...base, weekMs: 15 * H, monthMs: 60 * H, compact: true })
      const badge = w.find('[data-test="goal-bar-badge"]')
      expect(badge.text()).toBe(`+${formatHoursMinutes(weeklyMax() - 15 * H)}`)
      // no empty track left to write on, so the label sits inside the fill
      expect(badge.classes()).toContain('inside')
    })

    it('shows a tick instead of a number once every goal is met', () => {
      const w = mountCard({ ...base, weekMs: 20 * H, monthMs: 100 * H, compact: true })
      const badge = w.find('[data-test="goal-bar-badge"]')
      expect(badge.text()).toBe('')
      expect(badge.find('[data-test="goal-bar-done"]').exists()).toBe(true)
    })

    it('keeps the whole ladder on the bar as a tooltip', () => {
      const w = mountCard({ ...base, weekMs: 15 * H, monthMs: 60 * H, compact: true })
      const title = w.find('[data-test="goal-bar"]').attributes('title') ?? ''
      expect(title).toMatch(/Minimum reached/i)
      expect(title).toMatch(/to Desired/i)
    })

    it('carries no badge when there is nothing to aim at', () => {
      const w = mountCard({ ...base, goals: [], compact: true })
      expect(w.find('[data-test="goal-bar-badge"]').exists()).toBe(false)
    })

    // the month is what the goals are about, so it leads
    it('leads with the month: its total against the goal in play, above the week', () => {
      const w = mountCard({ ...base, compact: true })
      const row = w.find('[data-test="goal-month-row"]')
      expect(row.exists()).toBe(true)
      expect(row.text()).toContain(
        new Intl.DateTimeFormat('en', { month: 'long' }).format(new Date()),
      )
      // 42h tracked of Minimum's 60h, whole hours without "0m"
      expect(row.find('[data-test="goal-month-total"]').text()).toBe('42h / 60h')
      const html = w.html()
      expect(html.indexOf('goal-month-row')).toBeLessThan(html.indexOf('goal-week-range'))
      // the switch picks the goal of both rows, so it sits in the first
      expect(row.find('[data-test="goal-pick"]').exists()).toBe(true)
      expect(w.findAll('[data-test="goal-pick"]')).toHaveLength(1)
    })

    it('measures the month against the goal you switch to', async () => {
      const w = mountCard({ ...base, compact: true })
      await w.find('[data-test="goal-pick-g4800"]').trigger('click')
      expect(w.find('[data-test="goal-month-total"]').text()).toBe('42h / 80h')
    })

    it('shows the month total without a target when there are no goals', () => {
      const w = mountCard({ ...base, goals: [], compact: true })
      expect(w.find('[data-test="goal-month-total"]').text()).toBe('42h')
    })

    it('offers the goal switch, marking the goal in play', () => {
      const w = mountCard({ ...base, compact: true })
      expect(w.find('[data-test="goal-pick"]').exists()).toBe(true)
      expect(w.find('[data-test="goal-pick-g3600"]').classes()).toContain('active')
      expect(w.find('[data-test="goal-pick-g4800"]').classes()).not.toContain('active')
    })

    it('offers no goal switch when there is only one goal', () => {
      const w = mountCard({ ...base, goals: [goal(3600, 'Minimum')], compact: true })
      expect(w.find('[data-test="goal-pick"]').exists()).toBe(false)
    })

    it('rescales the bar to the goal you switch to', async () => {
      const w = mountCard({ ...base, compact: true })
      await w.find('[data-test="goal-pick-g4800"]').trigger('click')

      expect(w.find('[data-test="goal-pick-g4800"]').classes()).toContain('active')
      // the track now runs to Desired, so Minimum joins it as a rung on the way
      expect(w.findAll('[data-test="goal-marker"]')).toHaveLength(1)
      expect(w.find('[data-test="goal-compact-total"]').text()).toContain(
        formatHoursMinutes(weeklyMax()),
      )
      expect(w.find('[data-test="goal-fill"]').attributes('style')).toContain(
        `width: ${Number((((9 * H) / weeklyMax()) * 100).toFixed(2))}%`,
      )
      // and the badge counts down to the rung the bar now ends on
      expect(w.find('[data-test="goal-bar-badge"]').text()).toBe(
        `+${formatHoursMinutes(weeklyMin() - 9 * H)}`,
      )
    })

    it('remembers the switch as a setting, so it survives a restart', async () => {
      const w = mountCard({ ...base, compact: true })
      await w.find('[data-test="goal-pick-g4800"]').trigger('click')
      expect(useSettingsStore().workGoalId).toBe('g4800')
    })

    it('starts from the remembered goal rather than the next unreached one', () => {
      useSettingsStore().workGoalId = 'g4800'
      const w = mountCard({ ...base, compact: true })
      expect(w.find('[data-test="goal-pick-g4800"]').classes()).toContain('active')
      expect(w.find('[data-test="goal-compact-total"]').text()).toContain(
        formatHoursMinutes(weeklyMax()),
      )
    })

    it('keeps the full card intact when compact is not set', () => {
      const w = mountCard(base)
      expect(w.find('.goal').classes()).not.toContain('compact')
      expect(w.find('[data-test="goal-week-total"]').exists()).toBe(true)
      expect(w.find('[data-test="goal-month-stats"]').exists()).toBe(true)
      expect(w.find('[data-test="goal-compact-total"]').exists()).toBe(false)
    })

    it('reuses the remaining lines in the full card too', () => {
      const w = mountCard(base) // not compact
      expect(w.find('[data-test="goal-remaining"]').exists()).toBe(true)
      expect(w.find('[data-test="goal-remaining-g3600"]').text()).toMatch(/to Minimum/i)
      expect(w.find('[data-test="goal-remaining-g4800"]').text()).toMatch(/to Desired/i)
    })

    it('shows the day-toggle hint under the grid, not over it', () => {
      const w = mountCard(base)
      const hint = w.find('.grid-hint')
      expect(hint.exists()).toBe(true)
      expect(hint.element.previousElementSibling).toBe(
        w.find('[data-test="goal-month-grid"]').element,
      )
    })
  })
  describe('expand/collapse chevron', () => {
    it('renders no button unless the card is toggleable', () => {
      const w = mountCard(base)
      expect(w.find('[data-test="goal-expand"]').exists()).toBe(false)
      expect(w.find('[data-test="goal-collapse"]').exists()).toBe(false)
    })

    it('emits toggle from the compact chevron, announced as collapsed', async () => {
      const w = mountCard({ ...base, compact: true, toggleable: true })
      const btn = w.find('[data-test="goal-expand"]')
      expect(btn.attributes('aria-expanded')).toBe('false')
      await btn.trigger('click')
      expect(w.emitted('toggle')).toHaveLength(1)
    })

    it('hangs the chevron off the card itself, not inside the header', () => {
      const w = mountCard({ ...base, compact: true, toggleable: true })
      const btn = w.find('[data-test="goal-expand"]').element
      expect(btn.parentElement).toBe(w.element) // card-level, so it can sit on the border
      expect(w.find('.goal-head [data-test="goal-expand"]').exists()).toBe(false)
    })

    it('emits toggle from the expanded chevron, announced as expanded', async () => {
      const w = mountCard({ ...base, toggleable: true })
      const btn = w.find('[data-test="goal-collapse"]')
      expect(btn.attributes('aria-expanded')).toBe('true')
      await btn.trigger('click')
      expect(w.emitted('toggle')).toHaveLength(1)
    })
  })
})

afterEach(() => vi.useRealTimers())

describe("WorkGoalCard on a week cut by the month's edge", () => {
  // Mon 2026-11-30: the week runs to Sun 6 Dec, but only the 30th is in
  // November. 60 h a month, 62 h done: 3 h of it today, 5 h on Sunday the 29th
  // (last week), and 2 h already booked on 1 Dec would be December's.
  const props = {
    goals: [goal(3600, 'Min'), goal(4800, 'Perfect')],
    weekMs: 5 * H,
    monthMs: 62 * H,
    daily: new Map([
      ['2026-11-29', 5 * H],
      ['2026-11-30', 3 * H],
      ['2026-12-01', 2 * H],
    ]),
  }
  beforeEach(() => vi.setSystemTime(new Date(2026, 10, 30, 15, 0, 0)))

  it('shows only the days of the week in this month, and their time', () => {
    const w = mountCard(props)
    expect(w.find('[data-test="goal-week-range"]').text()).toMatch(/30/)
    expect(w.find('[data-test="goal-week-range"]').text()).not.toMatch(/6/)
    expect(w.find('[data-test="goal-week-total"]').text()).toBe(formatHoursMinutes(3 * H))
  })

  it('asks the plain week only its share of a whole week', () => {
    // one working day of the week's five is November's
    const w = mountCard(props)
    const line = w.find('[data-test="goal-remaining-g3600"]').text()
    const weeklyMin = (3600 / (52 / 12) / 5) * MIN
    expect(line).toContain(`(${formatHoursMinutes(weeklyMin)})`)
  })

  it('gives a goal the month already meets no target in brackets on the catch-up bar', () => {
    useSettingsStore().workGoalBar = 'catchUp'
    const w = mountCard(props)
    const met = w.find('[data-test="goal-remaining-g3600"]').text()
    expect(met).toContain('Min reached')
    expect(met).not.toContain('(')
    // Perfect still lacks 18 h, all of it due by tonight
    expect(w.find('[data-test="goal-remaining-g4800"]').text()).toContain(
      `+${formatHoursMinutes(18 * H)}`,
    )
  })
})

describe('WorkGoalCard catch-up bar', () => {
  // Wed 2026-09-16, 100 h a month, two idle weeks behind: 25 h so far, all
  // of it this Monday. A plain week (23 h) is met; to be back on the month's
  // pace by Sunday (14 of 22 working days, about 63.6 h) the week needs more.
  const props = {
    goals: [goal(6000, 'Month')],
    weekMs: 25 * H,
    monthMs: 25 * H,
    daily: new Map([['2026-09-14', 25 * H]]),
    compact: true,
  }
  const catchUpMs = (100 * H * 14) / 22

  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 8, 16, 10, 0, 0))
    useSettingsStore().workGoalBar = 'catchUp'
  })
  afterEach(() => vi.useRealTimers())

  it('measures the week against what the month still needs, not one plain week', () => {
    const w = mountCard(props)
    expect(w.find('[data-test="goal-bar"]').classes()).not.toContain('zone-exceeded')
    expect(w.find('[data-test="goal-compact-total"]').text()).toContain(
      formatHoursMinutes(catchUpMs),
    )
    expect(w.find('[data-test="goal-bar-badge"]').text()).toBe(
      `+${formatHoursMinutes(catchUpMs - 25 * H)}`,
    )
  })

  it('names the view it shows', () => {
    const w = mountCard(props)
    expect(w.find('[data-test="goal-week-title"]').text()).toContain('Catch up')
  })

  it('marks where the week should be by tonight', () => {
    const w = mountCard(props)
    const mark = w.find('[data-test="goal-by-now"]')
    const byNowMs = (100 * H * 12) / 22
    const left = Number(/left: ([\d.]+)%/.exec(mark.attributes('style') ?? '')?.[1])
    expect(left).toBeCloseTo((byNowMs / catchUpMs) * 100, 1)
    expect(mark.attributes('title')).toContain(formatHoursMinutes(byNowMs))
  })

  it('drops the mark once it reaches the end of the bar', () => {
    // Saturday: the week's working days are over, so by tonight is the whole
    // week, which is where the bar ends anyway
    vi.setSystemTime(new Date(2026, 8, 19, 10, 0, 0))
    const w = mountCard(props)
    expect(w.find('[data-test="goal-by-now"]').exists()).toBe(false)
  })

  it('switches to the plain week with a tap on the bar, and back', async () => {
    const w = mountCard(props)
    await w.find('[data-test="goal-bar"]').trigger('click')
    expect(useSettingsStore().workGoalBar).toBe('week')
    expect(w.find('[data-test="goal-bar"]').classes()).toContain('zone-exceeded')
    expect(w.find('[data-test="goal-week-title"]').text()).toContain('This week')

    await w.find('[data-test="goal-bar"]').trigger('keydown', { key: 'Enter' })
    expect(useSettingsStore().workGoalBar).toBe('catchUp')
  })

  it('says on the bar what a tap does', () => {
    const w = mountCard(props)
    const bar = w.find('[data-test="goal-bar"]')
    expect(bar.attributes('role')).toBe('button')
    // the name starts with the time shown on the bar
    const badge = bar.get('[data-test="goal-bar-badge"]').text()
    expect(bar.attributes('aria-label')).toBe(`${badge}, Tap to show the plain weekly goal`)
  })

  it('counts the time owed to each goal in the expanded card from the same view', () => {
    const w = mountCard({ ...props, compact: false })
    expect(w.find('[data-test="goal-remaining-g6000"]').text()).toContain(
      `+${formatHoursMinutes(catchUpMs - 25 * H)}`,
    )
  })
})
