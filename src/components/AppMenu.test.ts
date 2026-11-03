import { describe, it, expect, afterEach } from 'vitest'
import { enableAutoUnmount, flushPromises } from '@vue/test-utils'
import { createRouter, createMemoryHistory, type Router } from 'vue-router'
import { i18n } from '@/i18n'
import AppMenu from './AppMenu.vue'
import { mountAttached, pressEscape, settle } from '@/components/ui/dialogTesting'
import { openWithKeyboard, page } from '@/components/ui/menuTesting'

// A menu left mounted would still hold the page's pointer events and focus.
enableAutoUnmount(afterEach)

const router: Router = createRouter({
  history: createMemoryHistory(),
  routes: [
    { path: '/', component: { template: '<div />' } },
    { path: '/settings', component: { template: '<div />' } },
  ],
})

const list = () => page().find('[data-test="app-menu-list"]')

describe('AppMenu', () => {
  afterEach(() => {
    i18n.global.locale.value = 'en'
  })

  it('opens the menu and navigates to settings', async () => {
    const wrapper = mountAttached(AppMenu, { global: { plugins: [router] } })
    await router.isReady()

    expect(list().exists()).toBe(false)
    await wrapper.find('[data-test="app-menu"]').trigger('click')
    await settle()
    expect(list().exists()).toBe(true)
    // Quit is desktop-only — hidden on web
    expect(page().find('[data-test="menu-quit"]').exists()).toBe(false)

    await page().get('[data-test="menu-settings"]').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.path).toBe('/settings')
    expect(list().exists()).toBe(false) // closes after
  })

  it('names its icon button, in German too', () => {
    i18n.global.locale.value = 'de'
    const wrapper = mountAttached(AppMenu, { global: { plugins: [router] } })
    expect(wrapper.get('[data-test="app-menu"]').attributes('aria-label')).toBe('Menü')
  })

  it('closes on Escape, back on its button', async () => {
    const wrapper = mountAttached(AppMenu, { global: { plugins: [router] } })
    const trigger = wrapper.get('[data-test="app-menu"]').element
    await openWithKeyboard(trigger)
    expect(document.activeElement).toBe(page().get('[data-test="menu-settings"]').element)

    pressEscape(document.activeElement!)
    await settle()
    expect(list().exists()).toBe(false)
    expect(document.activeElement).toBe(trigger)
  })
})
