import { describe, it, expect, beforeEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import CalendarView from './CalendarView.vue'

// vue-cal itself is stubbed: these tests are about what a click on it means
const VueCalStub = {
  props: ['activeView'],
  emits: ['cell-click', 'event-click', 'view-change'],
  template: '<div data-test="vue-cal" />',
}

function mountCalendar(props: Record<string, unknown> = {}) {
  return mount(CalendarView, {
    props: { events: [], ...props },
    global: { stubs: { VueCal: VueCalStub } },
  })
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
})
