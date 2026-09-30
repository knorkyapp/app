import { describe, it, expect, beforeEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createI18n } from 'vue-i18n'
import DayTasksModal from './DayTasksModal.vue'

const H = 3_600_000

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: {
    en: {
      common: { close: 'Close' },
      dashboard: { dayTasksEmpty: 'No tasks tracked on this day.' },
    },
  },
})

const day = { key: '2026-07-13', date: '2026-07-13', ms: 5 * H }

function mountModal(rows: Array<{ taskId: string; title: string; ms: number }>) {
  return mount(DayTasksModal, {
    props: { day, rows },
    global: { plugins: [i18n] },
  })
}

describe('DayTasksModal', () => {
  beforeEach(() => setActivePinia(createPinia()))

  it('renders one row per task with its total', () => {
    const wrapper = mountModal([
      { taskId: 't2', title: 'Design', ms: 3 * H },
      { taskId: 't1', title: 'Build', ms: 2 * H },
    ])
    const rows = wrapper.findAll('[data-test="day-task-row"]')
    expect(rows).toHaveLength(2)
    expect(rows[0].text()).toContain('Design')
    expect(rows[0].text()).toContain('3h 0m')
  })

  it('emits select with the task id when a row is clicked', async () => {
    const wrapper = mountModal([{ taskId: 't1', title: 'Build', ms: 2 * H }])
    await wrapper.find('[data-test="day-task-row"]').trigger('click')
    expect(wrapper.emitted('select')?.[0]).toEqual(['t1'])
  })

  it('emits close from the close button', async () => {
    const wrapper = mountModal([{ taskId: 't1', title: 'Build', ms: 2 * H }])
    await wrapper.find('[data-test="day-tasks-close"]').trigger('click')
    expect(wrapper.emitted('close')).toHaveLength(1)
  })

  it('shows an empty state when there are no tasks', () => {
    const wrapper = mountModal([])
    expect(wrapper.find('[data-test="day-tasks-empty"]').exists()).toBe(true)
    expect(wrapper.findAll('[data-test="day-task-row"]')).toHaveLength(0)
  })
})
