import { describe, it, expect, vi, beforeEach } from 'vitest'
import { defineComponent, nextTick } from 'vue'
import { mount, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import { useSettingsStore } from '@/stores/settings'

const telemetry = vi.hoisted(() => ({ setConsent: vi.fn(), pageview: vi.fn() }))
vi.mock('@/telemetry/telemetry', () => ({ telemetry }))

import { useTelemetry } from './useTelemetry'

const Page = defineComponent({ template: '<div />' })

async function setup() {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', name: '/', component: Page },
      { path: '/clients/:id', name: '/clients/[id]', component: Page },
    ],
  })
  const Host = defineComponent({
    setup() {
      useTelemetry()
    },
    template: '<RouterView />',
  })
  const wrapper = mount(Host, { global: { plugins: [router] } })
  await router.push('/')
  await flushPromises()
  return { router, wrapper }
}

describe('useTelemetry', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    telemetry.setConsent.mockClear()
    telemetry.pageview.mockClear()
  })

  it('hands over the switches only once the settings are read, then on each change', async () => {
    await setup()
    const settings = useSettingsStore()
    expect(telemetry.setConsent).not.toHaveBeenCalled()
    settings.isLoaded = true
    await nextTick()
    expect(telemetry.setConsent).toHaveBeenLastCalledWith({ usage: false, errors: false })
    settings.sendErrorReports = true
    await nextTick()
    expect(telemetry.setConsent).toHaveBeenLastCalledWith({ usage: false, errors: true })
  })

  it('names each page by its route, never by its address', async () => {
    const { router } = await setup()
    await router.push('/clients/c-42')
    expect(telemetry.pageview).toHaveBeenLastCalledWith('/clients/[id]')
    expect(JSON.stringify(telemetry.pageview.mock.calls)).not.toContain('c-42')
  })
})
