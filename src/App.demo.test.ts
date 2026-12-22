import { describe, it, expect, beforeEach, vi } from 'vitest'
import { defineComponent, h } from 'vue'
import { mount, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createRouter, createMemoryHistory } from 'vue-router'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import { __setRepository } from '@/storage'
import { __resetDemoMode } from '@/composables/useDemoMode'
import { useAccountStore } from '@/stores/account'
import { useClientsStore } from '@/stores/clients'
import { useDashboardStats } from '@/composables/useDashboardStats'
import { ALL_SCOPE } from '@/utils/reportScope'
import { useViewStore } from '@/stores/view'
import { DEMO } from '@/demo/demoData'
import { i18n } from '@/i18n'
import App from './App.vue'

// The web app: no Tauri, so every backend call fails.
vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn(async () => {
    throw new TypeError("Cannot read properties of undefined (reading 'invoke')")
  }),
}))

const stub = { template: '<div />' }
const router = createRouter({
  history: createMemoryHistory(),
  routes: [
    { path: '/', component: stub },
    { path: '/settings/account', component: stub },
  ],
})

/** Sealing the encrypted sample note takes a while, longer on a busy machine. */
const SEEDED = { timeout: 5000 }

async function open(demo: boolean, address = '/') {
  await router.replace(address)
  __setRepository(createMemoryAdapter(), { demo })
  const wrapper = mount(App, { global: { plugins: [router] }, attachTo: document.body })
  await flushPromises()
  return wrapper
}

describe('App demo mode (the signed-out web app)', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    __resetDemoMode()
    i18n.global.locale.value = 'en'
  })

  it('welcomes with sign-in, registration and a way to just try it out', async () => {
    const wrapper = await open(true)
    const dialog = wrapper.find('[data-test="demo-welcome"]')
    expect(dialog.exists()).toBe(true)
    expect(dialog.find('[data-test="demo-welcome-wordmark"] svg').exists()).toBe(true)
    expect(dialog.find('[data-test="demo-welcome-register"]').exists()).toBe(true)
    expect(dialog.find('[data-test="demo-welcome-sign-in"]').exists()).toBe(true)
    expect(dialog.text()).toContain('Try it out')
    wrapper.unmount()
  })

  it('closes the welcome on "Try it out" and keeps the banner with its call to register', async () => {
    const wrapper = await open(true)
    await wrapper.find('[data-test="demo-welcome-try"]').trigger('click')
    expect(wrapper.find('[data-test="demo-welcome"]').exists()).toBe(false)
    const banner = wrapper.find('[data-test="demo-banner"]')
    expect(banner.text()).toContain('nothing is saved')
    expect(banner.find('[data-test="demo-banner-register"]').text()).toBe('Create a free account')
    wrapper.unmount()
  })

  it('fills the demo with the sample data from "Try with demo data" and opens a client', async () => {
    const wrapper = await open(true)
    await wrapper.find('[data-test="demo-welcome-try-demo"]').trigger('click')
    await vi.waitFor(
      () => expect(useClientsStore().items).toHaveLength(DEMO.clients.length),
      SEEDED,
    )
    expect(wrapper.find('[data-test="demo-welcome"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="demo-banner"]').exists()).toBe(true)
    expect(useViewStore().selectedClientId).toBe(useClientsStore().items[0].id)
    wrapper.unmount()
  })

  /** The month overview reads its entries when its page opens, before the data is there. */
  it('shows the sample time on a page that was already open when the data came', async () => {
    const wrapper = await open(true)
    const figures = mount(
      defineComponent(() => {
        const { stats } = useDashboardStats(() => ALL_SCOPE)
        return () => h('span', String(stats.value.totalMs))
      }),
    )
    await flushPromises()
    expect(figures.text()).toBe('0')

    await wrapper.find('[data-test="demo-welcome-try-demo"]').trigger('click')

    await vi.waitFor(() => expect(Number(figures.text())).toBeGreaterThan(0), SEEDED)
    figures.unmount()
    wrapper.unmount()
  })

  it('loads the sample data at once from ?demo, skips the welcome and drops ?demo', async () => {
    const wrapper = await open(true, '/?demo&lang=de')
    await vi.waitFor(
      () => expect(useClientsStore().items).toHaveLength(DEMO.clients.length),
      SEEDED,
    )
    expect(wrapper.find('[data-test="demo-welcome"]').exists()).toBe(false)
    // ?demo is gone; the tasks page names its client there now
    expect(router.currentRoute.value.query).not.toHaveProperty('demo')
    expect(router.currentRoute.value.query.lang).toBe('de')
    wrapper.unmount()
  })

  /** Signed in, the sample data would sync into the account. */
  it('adds nothing from ?demo where the data is stored, and drops it', async () => {
    const wrapper = await open(false, '/?demo')
    await flushPromises()
    expect(useClientsStore().items).toHaveLength(0)
    expect(router.currentRoute.value.query).toEqual({})
    wrapper.unmount()
  })

  it('opens registration from the banner', async () => {
    const wrapper = await open(true)
    const account = useAccountStore()
    const signIn = vi.spyOn(account, 'signIn').mockResolvedValue()
    vi.spyOn(account, 'configured', 'get').mockReturnValue(true)
    await wrapper.find('[data-test="demo-banner-register"]').trigger('click')
    expect(signIn).toHaveBeenCalledWith('register')
    wrapper.unmount()
  })

  it('signs in from the welcome, which then closes', async () => {
    const wrapper = await open(true)
    const account = useAccountStore()
    const signIn = vi.spyOn(account, 'signIn').mockResolvedValue()
    vi.spyOn(account, 'configured', 'get').mockReturnValue(true)
    await wrapper.find('[data-test="demo-welcome-sign-in"]').trigger('click')
    await flushPromises()
    expect(signIn).toHaveBeenCalledWith('sign-in')
    expect(wrapper.find('[data-test="demo-welcome"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('shows neither where the data is stored (signed in, or the desktop)', async () => {
    const wrapper = await open(false)
    expect(wrapper.find('[data-test="demo-welcome"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="demo-banner"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('says it in German too', async () => {
    i18n.global.locale.value = 'de'
    const wrapper = await open(true)
    expect(wrapper.find('[data-test="demo-welcome-try"]').text()).toBe('Ausprobieren')
    expect(wrapper.find('[data-test="demo-welcome-try-demo"]').text()).toBe(
      'Mit Demodaten ausprobieren',
    )
    expect(wrapper.find('[data-test="demo-banner"]').text()).toContain('Nichts wird gespeichert')
    wrapper.unmount()
  })
})
