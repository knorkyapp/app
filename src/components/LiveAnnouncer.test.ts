import { describe, it, expect } from 'vitest'
import { nextTick } from 'vue'
import { mount } from '@vue/test-utils'
import { announce } from '@/a11y/announcer'
import LiveAnnouncer from './LiveAnnouncer.vue'

describe('LiveAnnouncer', () => {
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
    await nextTick()
    await nextTick()
    expect(wrapper.get('[data-test="announce-polite"]').text()).toBe('Break started')
    expect(wrapper.get('[data-test="announce-assertive"]').text()).toBe('Could not start the break')
  })
})
