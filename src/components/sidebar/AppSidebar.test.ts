import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createRouter, createMemoryHistory } from 'vue-router'
import { useUiStore } from '@/stores/ui'
import { useSidebarWidth } from '@/composables/useSidebarWidth'
import { __resetIsPhone, PHONE_MAX_WIDTH } from '@/composables/useIsPhone'
import AppSidebar from './AppSidebar.vue'

// The phone layout: the sidebar is a panel over the content.
function phoneScreen() {
  const answer = (query: string) => ({
    matches: query === `(max-width: ${PHONE_MAX_WIDTH}px)`,
    addEventListener: () => {},
    removeEventListener: () => {},
  })
  vi.stubGlobal('matchMedia', vi.fn(answer))
}

const stub = { template: '<div />' }
async function mountSidebar() {
  const pinia = createPinia()
  setActivePinia(pinia)
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', component: stub },
      { path: '/dashboard', component: stub },
    ],
  })
  await router.push('/')
  await router.isReady() // the first navigation would close the panel
  const { drag } = useSidebarWidth()
  const wrapper = mount(AppSidebar, {
    props: { width: 240, drag },
    global: { plugins: [pinia, router] },
  })
  return { wrapper, ui: useUiStore() }
}

const popped = () =>
  new Promise<void>((r) => window.addEventListener('popstate', () => r(), { once: true }))

describe('AppSidebar on a phone', () => {
  beforeEach(() => {
    __resetIsPhone()
    phoneScreen()
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    __resetIsPhone()
  })

  it('closes on Back instead of leaving the page under it', async () => {
    const { wrapper, ui } = await mountSidebar()
    ui.openDrawer()
    await flushPromises()
    expect(wrapper.find('[data-test="sidebar-backdrop"]').exists()).toBe(true)

    const wait = popped()
    window.history.back()
    await wait
    await flushPromises()

    expect(ui.drawerOpen).toBe(false)
    expect(wrapper.find('[data-test="sidebar-backdrop"]').exists()).toBe(false)
  })

  it('takes its Back entry out when closed with the backdrop', async () => {
    const { wrapper, ui } = await mountSidebar()
    ui.openDrawer()
    await flushPromises()
    const back = vi.spyOn(window.history, 'back')
    await wrapper.find('[data-test="sidebar-backdrop"]').trigger('click')
    await flushPromises()
    expect(back).toHaveBeenCalledTimes(1)
    back.mockRestore()
  })
})
