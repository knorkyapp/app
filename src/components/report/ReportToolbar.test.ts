import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia } from 'pinia'
import ReportToolbar from './ReportToolbar.vue'
import { presetRange } from '@/composables/useReportQuery'
import { localDateKey } from '@/utils/contributions'
import type { DateRange, EntryQuery, GroupDimension } from '@/domain/types'
import type { ReportMode } from '@/composables/useReportQuery'

function baseRange(): DateRange {
  return presetRange('thisMonth', new Date())
}

function mountToolbar(
  overrides: {
    range?: DateRange
    dimensions?: GroupDimension[]
    mode?: ReportMode
    // accepted for parity with the filter-bar helper; ReportToolbar does not
    // consume it — the "switches mode" test relies on that
    query?: Partial<EntryQuery>
  } = {},
) {
  return mount(ReportToolbar, {
    props: {
      range: overrides.range ?? baseRange(),
      dimensions: overrides.dimensions ?? ['client'],
      mode: overrides.mode ?? 'overview',
    },
    global: { plugins: [createPinia()] },
  })
}

describe('ReportToolbar', () => {
  it('emits an exclusive-end range for a preset', async () => {
    const wrapper = mountToolbar()
    await wrapper.find('[data-test="range-preset"]').setValue('thisWeek')
    const range = wrapper.emitted('update:range')?.at(-1)?.[0] as DateRange
    expect(range.to > range.from).toBe(true)
  })

  it('emits both grouping levels, and drops the second when set to none', async () => {
    const wrapper = mountToolbar()
    await wrapper.find('[data-test="group-2"]').setValue('task')
    expect(wrapper.emitted('update:dimensions')?.at(-1)?.[0]).toEqual(['client', 'task'])
    await wrapper.find('[data-test="group-2"]').setValue('')
    expect(wrapper.emitted('update:dimensions')?.at(-1)?.[0]).toEqual(['client'])
  })

  it('switches mode without touching the filters', async () => {
    const wrapper = mountToolbar({ query: { clientIds: ['c1'] } })
    await wrapper.find('[data-test="mode-detailed"]').trigger('click')
    expect(wrapper.emitted('update:mode')?.at(-1)?.[0]).toBe('detailed')
    expect(wrapper.emitted('update:query')).toBeUndefined()
  })

  it('rejects an invalid custom range and leaves the previous one in place', async () => {
    // default range is "this month" (from = the 1st) — a "to" further back than
    // that is invalid on the very first edit, with no intermediate valid pair
    const wrapper = mountToolbar()
    await wrapper.find('[data-test="range-preset"]').setValue('custom')

    await wrapper.find('[data-test="range-to"]').setValue('2026-01-01')

    expect(wrapper.emitted('update:range')).toBeUndefined()
    expect(wrapper.find('[data-test="range-invalid"]').exists()).toBe(true)
  })

  it('emits once a corrected custom range clears the field again', async () => {
    const wrapper = mountToolbar()
    await wrapper.find('[data-test="range-preset"]').setValue('custom')
    // set, not left at its default: that is in the current month
    await wrapper.find('[data-test="range-from"]').setValue('2026-06-01')

    await wrapper.find('[data-test="range-to"]').setValue('2026-01-01')
    expect(wrapper.find('[data-test="range-invalid"]').exists()).toBe(true)

    await wrapper.find('[data-test="range-to"]').setValue('2026-12-31')
    expect(wrapper.find('[data-test="range-invalid"]').exists()).toBe(false)
    const range = wrapper.emitted('update:range')?.at(-1)?.[0] as DateRange
    expect(range.to > range.from).toBe(true)
  })

  // The "To" field is the last included day, not the exclusive
  // boundary — picking the same day for From and To must be a valid
  // one-day range, and a report ending 31 August must actually include
  // all of 31 August.
  it('accepts From == To as a valid single-day range', async () => {
    const wrapper = mountToolbar()
    await wrapper.find('[data-test="range-preset"]').setValue('custom')

    await wrapper.find('[data-test="range-from"]').setValue('2026-08-15')
    await wrapper.find('[data-test="range-to"]').setValue('2026-08-15')

    expect(wrapper.find('[data-test="range-invalid"]').exists()).toBe(false)
    const range = wrapper.emitted('update:range')?.at(-1)?.[0] as DateRange
    // the single picked day must be inside [from, to)
    expect(localDateKey(new Date(range.from))).toBe('2026-08-15')
    const dayAfter = new Date(range.to)
    expect(localDateKey(dayAfter)).toBe('2026-08-16') // exclusive end: the day after
  })

  it('includes the entire picked "to" day (From 2026-08-01 / To 2026-08-31)', async () => {
    const wrapper = mountToolbar()
    await wrapper.find('[data-test="range-preset"]').setValue('custom')

    await wrapper.find('[data-test="range-from"]').setValue('2026-08-01')
    await wrapper.find('[data-test="range-to"]').setValue('2026-08-31')

    const range = wrapper.emitted('update:range')?.at(-1)?.[0] as DateRange
    // a time on 31 August must fall strictly before the exclusive `to`,
    // i.e. `to` must be 1 September, not 31 August
    const lateOn31st = new Date('2026-08-31T23:00').toISOString()
    expect(lateOn31st < range.to).toBe(true)
    expect(localDateKey(new Date(range.to))).toBe('2026-09-01')
  })

  it('round-trips prop -> input -> emit -> prop without drifting the displayed days', async () => {
    const wrapper = mountToolbar()
    await wrapper.find('[data-test="range-preset"]').setValue('custom')

    await wrapper.find('[data-test="range-from"]').setValue('2026-08-01')
    await wrapper.find('[data-test="range-to"]').setValue('2026-08-31')
    const range = wrapper.emitted('update:range')?.at(-1)?.[0] as DateRange

    // simulate the page round-tripping the emitted range back in as the prop
    await wrapper.setProps({ range })

    expect((wrapper.find('[data-test="range-from"]').element as HTMLInputElement).value).toBe(
      '2026-08-01',
    )
    expect((wrapper.find('[data-test="range-to"]').element as HTMLInputElement).value).toBe(
      '2026-08-31',
    )
  })

  // The page passes a fresh `{ from, to }` object literal on every
  // render. An unrelated re-render (a new object with the SAME values) must
  // not clobber an in-progress, unconfirmed edit.
  it('does not clobber an unconfirmed edit when an unrelated re-render passes an equal-valued range object', async () => {
    const wrapper = mountToolbar()
    await wrapper.find('[data-test="range-preset"]').setValue('custom')

    const original = wrapper.props('range') as DateRange
    // type into "from" without firing the change/blur event that would emit
    await wrapper.find('[data-test="range-from"]').setValue('2026-08-05')

    // a new object, same values, different identity — simulates the parent
    // re-rendering for an unrelated reason (entries arriving, loading flip, …)
    await wrapper.setProps({ range: { from: original.from, to: original.to } })

    expect((wrapper.find('[data-test="range-from"]').element as HTMLInputElement).value).toBe(
      '2026-08-05',
    )
  })
})
