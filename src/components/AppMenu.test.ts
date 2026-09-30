import { describe, it, expect } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createRouter, createMemoryHistory, type Router } from 'vue-router'
import AppMenu from './AppMenu.vue'

const router: Router = createRouter({
  history: createMemoryHistory(),
  routes: [
    { path: '/', component: { template: '<div />' } },
    { path: '/settings', component: { template: '<div />' } },
  ],
})

describe('AppMenu', () => {
  it('toggles the menu and navigates to settings', async () => {
    const wrapper = mount(AppMenu, { global: { plugins: [router] } })
    await router.isReady()

    expect(wrapper.find('[data-test="app-menu-list"]').exists()).toBe(false)
    await wrapper.find('[data-test="app-menu"]').trigger('click')
    expect(wrapper.find('[data-test="app-menu-list"]').exists()).toBe(true)
    // Quit is desktop-only — hidden on web
    expect(wrapper.find('[data-test="menu-quit"]').exists()).toBe(false)

    await wrapper.find('[data-test="menu-settings"]').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.path).toBe('/settings')
    expect(wrapper.find('[data-test="app-menu-list"]').exists()).toBe(false) // closes after
  })
})
