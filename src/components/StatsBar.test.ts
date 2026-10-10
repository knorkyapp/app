import { describe, it, expect, beforeEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import StatsBar from './StatsBar.vue'

beforeEach(() => setActivePinia(createPinia()))

const stats = { totalMs: 3_600_000, daysThisMonth: 3, earnedCents: 5000, currency: 'EUR' }

describe('StatsBar', () => {
  it('shows the days worked this month', () => {
    const wrapper = mount(StatsBar, { props: { stats } })
    expect(wrapper.find('[data-test="days-month"]').text()).toBe('3')
    expect(wrapper.find('.stat-label').text()).toBe('Days this month')
  })

  it('says day for a single one', () => {
    const wrapper = mount(StatsBar, { props: { stats: { ...stats, daysThisMonth: 1 } } })
    expect(wrapper.find('.stat-label').text()).toBe('Day this month')
  })

  it('shows neither tracked time nor earnings', () => {
    const wrapper = mount(StatsBar, { props: { stats } })
    expect(wrapper.find('[data-test="total-time"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="earned"]').exists()).toBe(false)
    // the money must not reach the DOM at all, masked or otherwise
    expect(wrapper.text()).not.toMatch(/50[.,]00/)
    expect(wrapper.text()).not.toContain('•')
    // 1h 0m / 1:00 — whichever duration format is in play, no hour figure at all
    expect(wrapper.text()).not.toMatch(/\b1\s*h\b|1:00/)
  })

  it('is not a card: the header it sits in is the top-level element', () => {
    const wrapper = mount(StatsBar, { props: { stats } })
    expect(wrapper.findAll('.card')).toHaveLength(0)
    expect(wrapper.find('.stat-bar').exists()).toBe(true)
  })
})
