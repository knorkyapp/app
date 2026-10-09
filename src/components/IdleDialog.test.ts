import { describe, it, expect, beforeEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import IdleDialog from './IdleDialog.vue'
import { APP_NAME } from '@/config/app'

beforeEach(() => setActivePinia(createPinia()))

describe('IdleDialog', () => {
  const props = { awaySeconds: 600 }

  it('shows the away time and emits the chosen action', async () => {
    const wrapper = mount(IdleDialog, { props })
    expect(wrapper.text()).toContain('10m') // away duration, hours+minutes format
    expect(wrapper.find('p strong').text()).toBe('10m') // and bold

    await wrapper.find('[data-test="idle-keep"]').trigger('click')
    await wrapper.find('[data-test="idle-discard"]').trigger('click')
    await wrapper.find('[data-test="idle-break"]').trigger('click')

    expect(wrapper.emitted('keep')).toHaveLength(1)
    expect(wrapper.emitted('discard')).toHaveLength(1)
    expect(wrapper.emitted('break')).toHaveLength(1)
  })

  it('offers keep, discard and count as break — no stop-timer choice', () => {
    const wrapper = mount(IdleDialog, { props })
    expect(wrapper.find('[data-test="idle-stop"]').exists()).toBe(false)
    expect(wrapper.findAll('button').map((b) => b.find('.choice-label').text())).toEqual([
      'Keep it',
      'Discard & continue',
      'Count as break',
    ])
  })

  it('shows how long the break would be', () => {
    const wrapper = mount(IdleDialog, { props })
    expect(wrapper.find('[data-test="idle-break-time"]').text()).toBe('10m')
  })

  it('shows the "app was closed" message for the closed reason', () => {
    const wrapper = mount(IdleDialog, { props: { awaySeconds: 600, reason: 'closed' } })
    expect(wrapper.text()).toContain(`${APP_NAME} was closed`)
    expect(wrapper.text()).toContain('10m')
  })

  it('formats a multi-hour away time as hours and minutes', () => {
    const wrapper = mount(IdleDialog, { props: { awaySeconds: 3900 } }) // 1h 5m
    expect(wrapper.find('p strong').text()).toBe('1h 5m')
  })

  it('shows the resulting time for keep (away included) and the roll-back for discard', () => {
    const wrapper = mount(IdleDialog, {
      props: { awaySeconds: 600, keepMs: 90 * 60_000, discardMs: 80 * 60_000 },
    })
    expect(wrapper.find('[data-test="idle-keep-time"]').text()).toBe('1h 30m')
    expect(wrapper.find('[data-test="idle-discard-time"]').text()).toBe('1h 30m → 1h 20m')
  })

  it('shows the bare discard result when there is no keep total to compare against', () => {
    const wrapper = mount(IdleDialog, { props: { awaySeconds: 600, discardMs: 80 * 60_000 } })
    expect(wrapper.find('[data-test="idle-discard-time"]').text()).toBe('1h 20m')
  })

  it('drops the arrow when discarding does not move the total', () => {
    // the app-closed case: the offline gap was never credited, so both choices
    // land on the same number and "21h 7m -> 21h 7m" would be pure noise
    const wrapper = mount(IdleDialog, {
      props: {
        awaySeconds: 118 * 3600,
        reason: 'closed' as const,
        keepMs: 76_020_000, // 21h 7m
        discardMs: 76_020_000,
      },
    })
    expect(wrapper.find('[data-test="idle-discard-time"]').text()).toBe('21h 7m')
  })

  it('omits the resulting time when not provided', () => {
    const wrapper = mount(IdleDialog, { props: { awaySeconds: 600 } })
    expect(wrapper.find('[data-test="idle-keep-time"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="idle-discard-time"]').exists()).toBe(false)
  })
})
