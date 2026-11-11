import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { i18n } from '@/i18n'
import { useProjectsStore } from '@/stores/projects'
import CalendarSummary from './CalendarSummary.vue'

const H = 3_600_000

function mountSummary(props: Record<string, unknown> = {}) {
  return mount(CalendarSummary, {
    props: {
      view: 'week',
      summary: { ms: 0, projects: [], earned: [] },
      ...props,
    },
    global: { plugins: [i18n] },
  })
}

describe('CalendarSummary', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    const projects = useProjectsStore()
    for (const [id, name, color] of [
      ['a', 'Website', '#f00'],
      ['b', 'Shop', '#0f0'],
    ])
      projects.lookup.set(id, { id, name, color } as never)
  })
  afterEach(() => {
    i18n.global.locale.value = 'en'
  })

  it("shows the week's time against the goal, the money and the projects", () => {
    const wrapper = mountSummary({
      summary: {
        ms: 30 * H,
        projects: [
          { projectId: 'a', ms: 20 * H },
          { projectId: 'b', ms: 10 * H },
        ],
        earned: [{ currency: 'EUR', cents: 150000 }],
      },
      goalMs: 40 * H,
    })
    expect(wrapper.text()).toContain('Week total')
    expect(wrapper.get('[data-test="summary-goal"]').text()).toMatch(/^of 40/)
    expect(wrapper.get('[data-test="summary-earned"]').text()).not.toContain('1,500')
    const names = wrapper.findAll('[data-test="summary-project"] .name').map((n) => n.text())
    expect(names).toEqual(['Website', 'Shop'])
  })

  it('keeps the money blurred until it is clicked, and hides it again', async () => {
    const wrapper = mountSummary({
      summary: { ms: H, projects: [], earned: [{ currency: 'EUR', cents: 9000 }] },
    })
    const earned = wrapper.get('[data-test="summary-earned"]')
    expect(earned.classes()).toContain('hidden')
    expect(earned.attributes('aria-label')).toBe('Show the amount')
    // hidden, the amount is not on the page: only dots of its length
    expect(earned.text()).toMatch(/^•+$/)
    expect(earned.text()).toHaveLength('€90.00'.length)
    await earned.trigger('click')
    expect(earned.classes()).not.toContain('hidden')
    expect(earned.attributes('aria-pressed')).toBe('true')
    expect(earned.text()).toContain('90')
    await earned.trigger('click')
    expect(earned.classes()).toContain('hidden')
    expect(earned.text()).not.toContain('90')
  })

  it('leaves out the goal, money and split when there is none', () => {
    const wrapper = mountSummary({ view: 'day', summary: { ms: H, projects: [], earned: [] } })
    expect(wrapper.text()).toContain('Day total')
    expect(wrapper.find('[data-test="summary-goal"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="summary-earned"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="summary-project"]').exists()).toBe(false)
  })

  it('puts the projects past the fourth together', () => {
    const projects = ['a', 'b', 'c', 'd', 'e', 'f'].map((id, i) => ({
      projectId: id,
      ms: (6 - i) * H,
    }))
    const wrapper = mountSummary({ summary: { ms: 21 * H, projects, earned: [] } })
    const rows = wrapper.findAll('[data-test="summary-project"]')
    expect(rows).toHaveLength(5)
    expect(rows[4].text()).toContain('Other projects')
  })

  it('speaks German', () => {
    i18n.global.locale.value = 'de'
    const wrapper = mountSummary({
      view: 'month',
      summary: { ms: H, projects: [], earned: [] },
      goalMs: 2 * H,
    })
    expect(wrapper.text()).toContain('Monat gesamt')
    expect(wrapper.get('[data-test="summary-goal"]').text()).toMatch(/^von /)
  })
})
