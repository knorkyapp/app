import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { enableAutoUnmount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import DayTimeDialog from './DayTimeDialog.vue'
import { mountAttached, pressEscape, pressTab, settle } from '@/components/ui/dialogTesting'

// A dialog left mounted would still answer Escape and hold the focus.
enableAutoUnmount(afterEach)

beforeEach(() => setActivePinia(createPinia()))
afterEach(() => {
  document.body.innerHTML = ''
})

async function openFrom(opener: HTMLElement, ownMinutes: number | null = 90) {
  document.body.appendChild(opener)
  opener.focus()
  const wrapper = mountAttached(DayTimeDialog, {
    props: { dateKey: '2026-10-05', ownMinutes, planMs: 2 * 3_600_000 },
    global: { stubs: { teleport: true } },
  })
  await settle()
  return wrapper
}

const box = () => document.querySelector('[data-test="day-time-dialog"]')!

describe('DayTimeDialog', () => {
  it('is a dialog named by the day, with the cursor in the time field', async () => {
    await openFrom(document.createElement('button'))
    const dlg = document.querySelector('[role="dialog"]')!
    expect(document.getElementById(dlg.getAttribute('aria-labelledby')!)?.textContent).toContain(
      'October',
    )
    expect(document.activeElement).toBe(box().querySelector('input'))
  })

  it('saves the typed time on submit', async () => {
    const wrapper = await openFrom(document.createElement('button'))
    await wrapper.get('[data-test="day-time-dialog"]').trigger('submit')
    expect(wrapper.emitted('save')?.[0]).toEqual([90])
  })

  it('keeps Tab inside, in both directions', async () => {
    await openFrom(document.createElement('button'))
    const field = box().querySelector('input') as HTMLElement
    const save = document.querySelector('[data-test="day-time-save"]') as HTMLElement
    save.focus()
    pressTab(save)
    expect(document.activeElement).toBe(field)
    pressTab(field, { shift: true })
    expect(document.activeElement).toBe(save)
  })

  it('cancels on Escape and gives the focus back to what opened it', async () => {
    const opener = document.createElement('button')
    const wrapper = await openFrom(opener)
    pressEscape(box().querySelector('input')!)
    await settle()
    expect(wrapper.emitted('cancel')).toHaveLength(1)
    expect(wrapper.emitted('save')).toBeUndefined()
    wrapper.unmount()
    expect(document.activeElement).toBe(opener)
  })

  it('cancels on a click on the backdrop', async () => {
    const wrapper = await openFrom(document.createElement('button'))
    document
      .querySelector('[data-test="day-time-overlay"]')!
      .dispatchEvent(new MouseEvent('click', { bubbles: true }))
    expect(wrapper.emitted('cancel')).toHaveLength(1)
  })
})
