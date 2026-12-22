import { beforeEach, describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { useAccountStore } from '@/stores/account'
import { useSettingsStore } from '@/stores/settings'
import { isOn, setSwitch } from '@/components/ui/switchTesting'
import Appearance from './appearance.vue'

describe('settings: appearance, the pages in the sidebar', () => {
  beforeEach(() => setActivePinia(createPinia()))

  it('hides My Day and brings it back', async () => {
    const box = mount(Appearance).get('[data-test="show-my-day"]')
    expect(isOn(box)).toBe(true)
    await setSwitch(box, false)
    expect(useSettingsStore().showMyDay).toBe(false)
    await setSwitch(box, true)
    expect(useSettingsStore().showMyDay).toBe(true)
  })

  it('offers the dashboard switch only to an account that has the dashboard', async () => {
    const wrapper = mount(Appearance)
    expect(wrapper.find('[data-test="show-dashboard"]').exists()).toBe(false)
    useAccountStore().account = { subject: 'u1', email: null, name: null } as never
    await wrapper.vm.$nextTick()
    await setSwitch(wrapper.get('[data-test="show-dashboard"]'), false)
    expect(useSettingsStore().showDashboard).toBe(false)
  })
})
