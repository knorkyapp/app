import { describe, it, expect, beforeEach, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { useSettingsStore } from '@/stores/settings'
import CalendarView from './CalendarView.vue'

// vue-cal itself is stubbed: these tests are about what a click on it means
const VueCalStub = {
  props: [
    'activeView',
    'selectedDate',
    'onEventCreate',
    'editableEvents',
    'dragToCreateEvent',
    'events',
    'locale',
  ],
  emits: ['cell-click', 'event-click', 'view-change', 'ready'],
  template: '<div data-test="vue-cal" />',
}

function mountCalendar(props: Record<string, unknown> = {}) {
  return mount(CalendarView, {
    props: { events: [], ...props },
    global: { stubs: { VueCal: VueCalStub }, mocks: { $t: (key: string) => key } },
    attachTo: document.body,
  })
}

describe('CalendarView', () => {
  beforeEach(() => setActivePinia(createPinia()))

  it("gives vue-cal the app's language as a code, which it also writes into its lang", () => {
    useSettingsStore().locale = 'de'
    const cal = mountCalendar().findComponent(VueCalStub)
    expect(cal.props('locale')).toBe('de')
    useSettingsStore().locale = 'en'
    expect(mountCalendar().findComponent(VueCalStub).props('locale')).toBe('en')
  })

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

  it('tells which days it shows, the last one included', () => {
    const wrapper = mountCalendar()
    const cal = wrapper.findComponent(VueCalStub)
    cal.vm.$emit('view-change', {
      view: 'week',
      startDate: new Date(2026, 9, 26),
      endDate: new Date(2026, 10, 1, 23, 59),
    })
    expect(wrapper.emitted('range')).toEqual([
      ['week', new Date(2026, 9, 26), new Date(2026, 10, 2)],
    ])
  })

  describe('blocks', () => {
    const ev = (taskId: string, title: string, h: number, m: number, minutes: number) => ({
      taskId,
      title,
      start: new Date(2026, 9, 5, h, m),
      end: new Date(2026, 9, 5, h, m + minutes),
    })
    // an element standing in for the block vue-cal draws, to place the list by
    function clickOn(cal: ReturnType<typeof mountCalendar>['vm'], block: unknown) {
      const el = document.createElement('div')
      el.className = 'vuecal__event'
      document.body.appendChild(el)
      ;(cal as unknown as { $emit: (n: string, ...a: unknown[]) => void }).$emit(
        'event-click',
        block,
        { target: el },
      )
    }

    it('draws a task resumed after a short pause as one block with its name', () => {
      const wrapper = mountCalendar({
        events: [ev('t1', 'Ship', 13, 0, 20), ev('t1', 'Ship', 13, 25, 20)],
      })
      const drawn = wrapper.findComponent(VueCalStub).props('events')
      expect(drawn).toHaveLength(1)
      expect(drawn[0]).toMatchObject({ taskId: 't1', title: 'Ship' })
    })

    it('opens the tasks of a block of several, and a task from there', async () => {
      const wrapper = mountCalendar({
        clickable: true,
        events: [ev('t1', 'Ship', 10, 0, 60), ev('t2', 'Keys', 10, 30, 20)],
      })
      const cal = wrapper.findComponent(VueCalStub)
      const [block] = cal.props('events')
      expect(block.title).toBe('2')
      clickOn(cal.vm, block)
      await wrapper.vm.$nextTick()

      const rows = document.querySelectorAll('[data-test="block-task"]')
      expect([...rows].map((r) => r.querySelector('.name')?.textContent)).toEqual(['Ship', 'Keys'])
      ;(rows[1] as HTMLElement).click()
      await wrapper.vm.$nextTick()

      expect(wrapper.emitted('select')).toEqual([['t2']])
      expect(document.querySelector('[data-test="block-tasks"]')).toBeNull()
      wrapper.unmount()
    })

    it('opens a block of one task straight away', () => {
      const wrapper = mountCalendar({ clickable: true, events: [ev('t1', 'Ship', 10, 0, 60)] })
      const cal = wrapper.findComponent(VueCalStub)
      clickOn(cal.vm, cal.props('events')[0])
      expect(wrapper.emitted('select')).toEqual([['t1']])
      wrapper.unmount()
    })
  })

  describe('the view and day it shows', () => {
    it('shows the view and day it is given', () => {
      const cal = mountCalendar({ shownView: 'month', shownDate: '2026-10-01' }).findComponent(
        VueCalStub,
      )
      expect(cal.props('activeView')).toBe('month')
      expect(cal.props('selectedDate')).toBe('2026-10-01')
    })

    it('reports a move by the user, not the first range when it opens', () => {
      const wrapper = mountCalendar()
      const cal = wrapper.findComponent(VueCalStub)
      const week = {
        view: 'week',
        startDate: new Date(2026, 9, 5),
        endDate: new Date(2026, 9, 11, 23, 59),
      }
      cal.vm.$emit('ready', week)
      expect(wrapper.emitted('navigate')).toBeUndefined()
      cal.vm.$emit('view-change', {
        ...week,
        startDate: new Date(2026, 9, 12),
        endDate: new Date(2026, 9, 18, 23, 59),
      })
      expect(wrapper.emitted('navigate')).toEqual([['week', '2026-10-12']])
    })
  })
})
