import { describe, it, expect, beforeEach } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import DayTimeDialog from './DayTimeDialog.vue'
import {
  cleanUpAfterEach,
  mountAttached,
  pressEscape,
  pressTab,
  settle,
} from '@/components/ui/dialogTesting'

cleanUpAfterEach()

beforeEach(() => setActivePinia(createPinia()))

async function openFrom(
  opener: HTMLElement,
  ownMinutes: number | null = 90,
  trackedMs = 0,
  more: { startMs?: number | null; isPast?: boolean } = {},
) {
  document.body.appendChild(opener)
  opener.focus()
  const wrapper = mountAttached(DayTimeDialog, {
    props: {
      dateKey: '2026-10-05',
      ownMinutes,
      startMs: 2 * 3_600_000,
      trackedMs,
      isPast: false,
      ...more,
    },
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

  it('takes 5 minutes off or adds them with the buttons beside the slider', async () => {
    const wrapper = await openFrom(document.createElement('button'))
    // a plain click, which leaves the focus in the field as Safari does: the
    // button takes it, so the field shows the new time
    const click = (test: string) => wrapper.get(`[data-test="${test}"]`).trigger('click')
    await click('day-time-more')
    await click('day-time-more')
    await click('day-time-less')
    await settle()
    expect((wrapper.get('[data-test="duration-field"]').element as HTMLInputElement).value).toBe(
      '1h 35m',
    )
    await wrapper.get('[data-test="day-time-dialog"]').trigger('submit')
    expect(wrapper.emitted('save')?.[0]).toEqual([95])
  })

  it('moves in 5-minute steps on the slider, and snaps an odd time onto them', async () => {
    const wrapper = await openFrom(document.createElement('button'), 93)
    const range = wrapper.get('[data-test="day-time-range"]')
    expect(range.attributes('step')).toBe(String(5 * 60_000))
    await wrapper.get('[data-test="day-time-more"]').trigger('click')
    await wrapper.get('[data-test="day-time-dialog"]').trigger('submit')
    // 1h 33m goes to the next mark, 1h 35m
    expect(wrapper.emitted('save')?.[0]).toEqual([95])
  })

  it('steps down from an odd time to the mark below', async () => {
    const wrapper = await openFrom(document.createElement('button'), 93)
    await wrapper.get('[data-test="day-time-less"]').trigger('click')
    await wrapper.get('[data-test="day-time-dialog"]').trigger('submit')
    expect(wrapper.emitted('save')?.[0]).toEqual([90])
  })

  it('steps on past 12 hours, up to the 24 the field allows', async () => {
    const wrapper = await openFrom(document.createElement('button'), 13 * 60)
    const more = wrapper.get('[data-test="day-time-more"]')
    expect(more.attributes('disabled')).toBeUndefined()
    await more.trigger('click')
    await wrapper.get('[data-test="day-time-dialog"]').trigger('submit')
    expect(wrapper.emitted('save')?.[0]).toEqual([13 * 60 + 5])
    // the track reaches past the time, so the knob is not stuck at its end
    expect(Number(wrapper.get('[data-test="day-time-range"]').attributes('max'))).toBeGreaterThan(
      (13 * 60 + 5) * 60_000,
    )
  })

  it('starts an empty field at 5 minutes with +, and cannot go lower', async () => {
    const wrapper = await openFrom(document.createElement('button'), null, 0, { startMs: null })
    expect(wrapper.get('[data-test="day-time-save"]').attributes('disabled')).toBeDefined()
    expect(wrapper.get('[data-test="day-time-less"]').attributes('disabled')).toBeDefined()
    expect(wrapper.get('[data-test="day-time-range"]').attributes('aria-valuetext')).toBe(
      'No time entered',
    )
    await wrapper.get('[data-test="day-time-more"]').trigger('click')
    await wrapper.get('[data-test="day-time-dialog"]').trigger('submit')
    expect(wrapper.emitted('save')?.[0]).toEqual([5])
  })

  it('shows what is tracked on the day, and what that leaves to work', async () => {
    const wrapper = await openFrom(document.createElement('button'), 240, 90 * 60_000)
    expect(wrapper.get('[data-test="day-time-tracked"]').text()).toBe('1h 30m')
    expect(wrapper.get('[data-test="day-time-left"]').text()).toBe('2h 30m')
    // the whole day's time changes, the tracked part stays
    await wrapper.get('[data-test="day-time-more"]').trigger('click')
    expect(wrapper.get('[data-test="day-time-left"]').text()).toBe('2h 35m')
  })

  it('shows only what was tracked on a day gone by, nothing still to work', async () => {
    const wrapper = await openFrom(document.createElement('button'), 240, 90 * 60_000, {
      isPast: true,
    })
    expect(wrapper.get('[data-test="day-time-tracked"]').text()).toBe('1h 30m')
    expect(wrapper.find('[data-test="day-time-left"]').exists()).toBe(false)
  })

  it('leaves the tally out on a day with nothing tracked', async () => {
    const wrapper = await openFrom(document.createElement('button'))
    expect(wrapper.find('[data-test="day-time-tally"]').exists()).toBe(false)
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
