import { describe, it, expect, beforeEach, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createI18n } from 'vue-i18n'
import CalendarView from './CalendarView.vue'

// vue-cal itself is stubbed: these tests are about what a click on it means
const VueCalStub = {
  props: ['activeView', 'onEventCreate', 'editableEvents', 'dragToCreateEvent'],
  emits: ['cell-click', 'event-click', 'view-change'],
  template: '<div data-test="vue-cal" />',
}

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: { en: { calendar: { worked: 'Time worked: {duration}' } } },
})

function mountCalendar(props: Record<string, unknown> = {}, stub: object = VueCalStub) {
  return mount(CalendarView, {
    props: { events: [], ...props },
    global: { plugins: [i18n], stubs: { VueCal: stub } },
  })
}

// vue-cal's week of Monday 19 to Sunday 25 October 2026, through its two slots
const weekView = {
  id: 'week',
  startDate: new Date(2026, 9, 19),
  endDate: new Date(2026, 9, 25, 23, 59, 59),
}
const WeekStub = {
  data: () => ({
    view: weekView,
    headings: [19, 20].map((d, i) => ({
      label: ['Monday', 'Tuesday'][i],
      date: new Date(2026, 9, d),
    })),
  }),
  template: `<div>
    <h2 data-test="title"><slot name="title" title="Week 43 (October 2026)" :view="view" /></h2>
    <div v-for="h in headings" data-test="day">
      <slot name="weekday-heading" :heading="h" :view="view" />
    </div>
  </div>`,
}

describe('CalendarView', () => {
  beforeEach(() => setActivePinia(createPinia()))

  it('asks to add time from the clicked hour, on the quarter hour before it', async () => {
    const wrapper = mountCalendar({ addable: true })
    const cal = wrapper.findComponent(VueCalStub)
    cal.vm.$emit('cell-click', new Date(2026, 9, 5, 14, 37))

    expect(wrapper.emitted('addTime')).toEqual([['2026-10-05', 14 * 60 + 30]])
  })

  it('starts a month day at 09:00, from the day or from its task count', async () => {
    const wrapper = mountCalendar({ addable: true })
    const cal = wrapper.findComponent(VueCalStub)
    cal.vm.$emit('view-change', { view: 'month' })
    cal.vm.$emit('cell-click', new Date(2026, 9, 5, 3, 12))
    cal.vm.$emit('event-click', { taskId: '', start: new Date(2026, 9, 6, 0, 0) })

    expect(wrapper.emitted('addTime')).toEqual([
      ['2026-10-05', 9 * 60],
      ['2026-10-06', 9 * 60],
    ])
  })

  it('leaves clicks on a day alone unless adding is switched on', async () => {
    const wrapper = mountCalendar()
    wrapper.findComponent(VueCalStub).vm.$emit('cell-click', new Date(2026, 9, 5, 14, 0))

    expect(wrapper.emitted('addTime')).toBeUndefined()
  })

  it('asks to add the span dragged out, and removes the drawn span again', async () => {
    const wrapper = mountCalendar({ addable: true })
    const cal = wrapper.findComponent(VueCalStub)
    expect(cal.props('dragToCreateEvent')).toBe(true)

    const remove = vi.fn()
    const start = new Date(2026, 9, 5, 9, 15)
    const end = new Date(2026, 9, 5, 11, 0)
    expect(cal.props('onEventCreate')({ start, end }, remove)).toBe(true)
    cal.vm.$emit('event-drag-create', { start, end })
    // the browser's click at the end of the drag
    cal.vm.$emit('cell-click', new Date(2026, 9, 5, 11, 0))

    expect(remove).toHaveBeenCalledOnce()
    expect(wrapper.emitted('addTime')).toEqual([['2026-10-05', 9 * 60 + 15, 105 * 60_000]])
  })

  it('does not drag out spans unless adding is switched on', async () => {
    const wrapper = mountCalendar()
    const cal = wrapper.findComponent(VueCalStub)
    expect(cal.props('dragToCreateEvent')).toBe(false)
    expect(cal.props('editableEvents')).toBe(false)
  })

  it('shows the time worked beside the week and under each day worked', () => {
    const H = 3_600_000
    const dayTotals = new Map([
      ['2026-10-18', 9 * H], // the Sunday before: not this week
      ['2026-10-19', 4 * H],
      ['2026-10-21', 2.5 * H],
    ])
    const wrapper = mountCalendar({ dayTotals }, WeekStub)

    expect(wrapper.get('[data-test="title"]').text()).toBe('Week 43 (October 2026)· 6h 30m')
    const days = wrapper.findAll('[data-test="day"]')
    expect(days[0].find('.worked').text()).toBe('4h')
    expect(days[0].find('.full').text()).toBe('Monday')
    expect(days[0].find('.small').text()).toBe('Mon')
    expect(days[0].text()).toContain(' 19')
    // nothing worked on Tuesday: no figure
    expect(days[1].find('.worked').exists()).toBe(false)
  })

  it('shows no hours when it is given none', () => {
    const wrapper = mountCalendar({}, WeekStub)
    expect(wrapper.get('[data-test="title"]').text()).toBe('Week 43 (October 2026)')
    expect(wrapper.find('.worked').exists()).toBe(false)
  })
})
