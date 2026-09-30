import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createI18n } from 'vue-i18n'
import ActivityBreakdown from './ActivityBreakdown.vue'

const H = 3_600_000

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: { en: { dashboard: { weekNumber: 'Week {n}', monthReport: 'Report' } } },
})

function mountBreakdown(
  daily: Map<string, number>,
  handlers: {
    onDayClick?: (day: unknown) => void
    onMonthReport?: (monthKey: string) => void
  } = {},
) {
  return mount(ActivityBreakdown, {
    props: { daily, onDayClick: () => {}, onMonthReport: () => {}, ...handlers },
    global: { plugins: [i18n] },
  })
}

describe('ActivityBreakdown', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 6, 15, 12, 0, 0)) // 2026-07-15, current month = July
  })
  afterEach(() => vi.useRealTimers())

  it('renders nothing when there is no activity', () => {
    const wrapper = mountBreakdown(new Map())
    expect(wrapper.find('[data-test="activity-breakdown"]').exists()).toBe(false)
  })

  it('seeds the current month and its weeks open; other months collapsed', () => {
    const wrapper = mountBreakdown(
      new Map([
        ['2026-07-13', 2 * H], // current month (July) -> open, days visible
        ['2026-05-04', 1 * H], // older month -> collapsed
      ]),
    )
    const months = wrapper.findAll('[data-test="month-header"]')
    expect(months).toHaveLength(2)
    // July (newest, current) expanded
    expect(months[0].attributes('aria-expanded')).toBe('true')
    // May collapsed
    expect(months[1].attributes('aria-expanded')).toBe('false')
    // current month's week is open -> a day row is visible
    expect(wrapper.find('[data-test="day-row"]').exists()).toBe(true)
  })

  it('does not auto-open when the newest month is not the current month', () => {
    const wrapper = mountBreakdown(new Map([['2026-05-04', 1 * H]]))
    const month = wrapper.find('[data-test="month-header"]')
    expect(month.attributes('aria-expanded')).toBe('false')
    expect(wrapper.find('[data-test="day-row"]').exists()).toBe(false)
  })

  it('toggles a month open and closed', async () => {
    const wrapper = mountBreakdown(new Map([['2026-05-04', 1 * H]]))
    const month = wrapper.find('[data-test="month-header"]')
    await month.trigger('click')
    expect(month.attributes('aria-expanded')).toBe('true')
    await month.trigger('click')
    expect(month.attributes('aria-expanded')).toBe('false')
  })

  it('weeks are open by default when a month is expanded', async () => {
    const wrapper = mountBreakdown(new Map([['2026-05-04', 1 * H]]))
    // manually expand the older (non-current) month
    await wrapper.find('[data-test="month-header"]').trigger('click')
    const week = wrapper.find('[data-test="week-header"]')
    expect(week.attributes('aria-expanded')).toBe('true')
    // its day is visible without any extra click
    expect(wrapper.find('[data-test="day-row"]').exists()).toBe(true)
  })

  it('lets a week be collapsed', async () => {
    // current month -> already expanded, weeks open by default
    const wrapper = mountBreakdown(new Map([['2026-07-13', 2 * H]]))
    expect(wrapper.find('[data-test="day-row"]').exists()).toBe(true)
    const week = wrapper.find('[data-test="week-header"]')
    await week.trigger('click')
    expect(week.attributes('aria-expanded')).toBe('false')
    expect(wrapper.find('[data-test="day-row"]').exists()).toBe(false)
  })

  it('fires onDayClick with the clicked day', async () => {
    const clicked: Array<{ date: string }> = []
    const wrapper = mountBreakdown(new Map([['2026-07-13', 2 * H]]), {
      onDayClick: (day) => clicked.push(day as { date: string }),
    })
    await wrapper.find('[data-test="day-row"]').trigger('click')
    expect(clicked).toHaveLength(1)
    expect(clicked[0].date).toBe('2026-07-13')
  })

  it('fires onMonthReport with the month key', async () => {
    const reported: string[] = []
    const wrapper = mountBreakdown(new Map([['2026-07-13', 2 * H]]), {
      onMonthReport: (key) => reported.push(key),
    })
    await wrapper.find('[data-test="month-report"]').trigger('click')
    expect(reported).toEqual(['2026-07'])
  })
})
