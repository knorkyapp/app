import { describe, it, expect, afterEach, vi } from 'vitest'
import { enableAutoUnmount, flushPromises } from '@vue/test-utils'
import { createRouter, createMemoryHistory, type Router } from 'vue-router'
import { DropdownMenuContent } from 'reka-ui'
import { i18n } from '@/i18n'
import AppMenu from './AppMenu.vue'
import { mountAttached, pressEscape, settle } from '@/components/ui/dialogTesting'
import { openWithKeyboard, page } from '@/components/ui/menuTesting'
import { tabTo } from '@/components/ui/tooltipTesting'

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

  // The tooltip around the button is a placed popup of its own, and the
  // button would register with it instead of with its menu: the list then
  // has nothing to hang from and lands at the window's top-left corner.
  it('places the list against its own button', async () => {
    const wrapper = mountAttached(AppMenu, { global: { plugins: [router] } })
    const trigger = wrapper.get('[data-test="app-menu"]').element
    await wrapper.find('[data-test="app-menu"]').trigger('click')
    await settle()
    expect(list().exists()).toBe(true)
    expect(wrapper.findComponent(DropdownMenuContent).props('reference')).toBe(trigger)
  })

  it('names its icon button, in German too', () => {
    i18n.global.locale.value = 'de'
    const wrapper = mountAttached(AppMenu, { global: { plugins: [router] } })
    expect(wrapper.get('[data-test="app-menu"]').attributes('aria-label')).toBe('Menü')
    expect(wrapper.get('[data-test="app-menu"]').attributes('title')).toBeUndefined()
  })

  it('shows its name as a tooltip when the button is focused', async () => {
    const wrapper = mountAttached(AppMenu, { global: { plugins: [router] } })
    tabTo(wrapper.get<HTMLElement>('[data-test="app-menu"]').element)
    await vi.waitFor(() => {
      expect(document.body.querySelector('.app-tooltip')?.textContent).toContain('Menu')
    })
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
