import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { nextTick } from 'vue'
import { mount } from '@vue/test-utils'
import { ANNOUNCE_DELAY_MS, announce } from '@/a11y/announcer'
import LiveAnnouncer from './LiveAnnouncer.vue'

describe('LiveAnnouncer', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  async function after(ms: number) {
    vi.advanceTimersByTime(ms)
    await nextTick()
  }

  it('holds a polite and an assertive region, there before anything is said', () => {
    const wrapper = mount(LiveAnnouncer)
    const polite = wrapper.get('[data-test="announce-polite"]')
    const assertive = wrapper.get('[data-test="announce-assertive"]')
    expect(polite.attributes('role')).toBe('status')
    expect(polite.attributes('aria-live')).toBe('polite')
    expect(assertive.attributes('role')).toBe('alert')
    expect(assertive.attributes('aria-live')).toBe('assertive')
  })

  it('puts what is announced into the matching region', async () => {
    const wrapper = mount(LiveAnnouncer)
    announce('Break started')
    announce('Could not start the break', 'assertive')
    await after(ANNOUNCE_DELAY_MS)
    expect(wrapper.get('[data-test="announce-polite"]').text()).toBe('Break started')
    expect(wrapper.get('[data-test="announce-assertive"]').text()).toBe('Could not start the break')
  })

  it('shows an empty region between the same message said twice', async () => {
    const wrapper = mount(LiveAnnouncer)
    const polite = () => wrapper.get('[data-test="announce-polite"]').text()
    announce('Timer stopped')
    await after(ANNOUNCE_DELAY_MS)
    expect(polite()).toBe('Timer stopped')

    announce('Timer stopped')
    await nextTick()
    // in the DOM for the whole delay, so the browser sees the change
    expect(polite()).toBe('')
    await after(ANNOUNCE_DELAY_MS - 1)
    expect(polite()).toBe('')
    await after(1)
    expect(polite()).toBe('Timer stopped')
  })

  it('shows the newer of two messages sent within the delay', async () => {
    const wrapper = mount(LiveAnnouncer)
    announce('Timer started: Alpha')
    await after(ANNOUNCE_DELAY_MS / 2)
    announce('Switched to Beta')
    await after(ANNOUNCE_DELAY_MS)
    expect(wrapper.get('[data-test="announce-polite"]').text()).toBe('Switched to Beta')
  })
})
