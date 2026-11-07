import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { enableAutoUnmount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import DayTasksModal from './DayTasksModal.vue'
import { mountAttached, pressEscape, pressTab, settle } from './ui/dialogTesting'

// A dialog left mounted would still answer Escape and hold the focus.
enableAutoUnmount(afterEach)

const H = 3_600_000

const day = { key: '2026-07-13', date: '2026-07-13', ms: 5 * H }

function mountModal(rows: Array<{ taskId: string; title: string; ms: number }>) {
  return mountAttached(DayTasksModal, {
    props: { day, rows }, // the app's own i18n is installed for every test (vitest.setup.ts)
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
    // an icon alone: a screen reader needs its name
    expect(wrapper.get('[data-test="day-tasks-close"]').attributes('aria-label')).toBe('Close')
    await wrapper.find('[data-test="day-tasks-close"]').trigger('click')
    expect(wrapper.emitted('close')).toHaveLength(1)
  })

  it('shows an empty state when there are no tasks', () => {
    const wrapper = mountModal([])
    expect(wrapper.find('[data-test="day-tasks-empty"]').exists()).toBe(true)
    expect(wrapper.findAll('[data-test="day-task-row"]')).toHaveLength(0)
  })
})

describe('DayTasksModal, keyboard', () => {
  afterEach(() => {
    document.body.innerHTML = ''
  })

  async function openFrom(opener: HTMLElement) {
    document.body.appendChild(opener)
    opener.focus()
    const wrapper = mountModal([
      { taskId: 't1', title: 'Build', ms: 2 * H },
      { taskId: 't2', title: 'Design', ms: 1 * H },
    ])
    await settle()
    return wrapper
  }

  it('is a dialog named by its title (the date and the total)', async () => {
    await openFrom(document.createElement('button'))
    const dlg = document.querySelector('[data-test="day-tasks-modal"]')!
    expect(dlg.getAttribute('role')).toBe('dialog')
    const name = document.getElementById(dlg.getAttribute('aria-labelledby')!)?.textContent
    expect(name).toContain('July')
    expect(name).toContain('5h 0m')
  })

  it('keeps Tab inside, in both directions', async () => {
    const wrapper = await openFrom(document.createElement('button'))
    const rows = wrapper.findAll('[data-test="day-task-row"]')
    const last = rows[rows.length - 1].element as HTMLElement
    const close = wrapper.get('[data-test="day-tasks-close"]').element as HTMLElement
    last.focus()
    pressTab(last)
    expect(document.activeElement).toBe(close)
    pressTab(close, { shift: true })
    expect(document.activeElement).toBe(last)
  })

  it('closes on Escape and gives the focus back to what opened it', async () => {
    const opener = document.createElement('button')
    const wrapper = await openFrom(opener)
    pressEscape(wrapper.get('[data-test="day-task-row"]').element)
    await settle()
    expect(wrapper.emitted('close')).toHaveLength(1)
    wrapper.unmount()
    expect(document.activeElement).toBe(opener)
  })
})
