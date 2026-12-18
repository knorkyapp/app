import { describe, it, expect, afterEach } from 'vitest'
import { enableAutoUnmount } from '@vue/test-utils'
import { createRouter, createMemoryHistory, type Router } from 'vue-router'
import { i18n } from '@/i18n'
import { ISSUES_PANEL_ID } from '@/panels/registry'
import StatusBarMore from './StatusBarMore.vue'
import { mountAttached, pressEscape, settle } from '@/components/ui/dialogTesting'
import { focusedText, openWithKeyboard, press } from '@/components/ui/menuTesting'

// A menu left mounted would still hold the page's pointer events and focus.
enableAutoUnmount(afterEach)

let router: Router

async function mountMore(path = '/') {
  router = createRouter({
    history: createMemoryHistory(),
    routes: ['/', '/calendar', '/history'].map((p) => ({
      path: p,
      component: { template: '<div />' },
    })),
  })
  await router.push(path)
  return mountAttached(StatusBarMore, { global: { plugins: [router] } })
}
const menuItem = (id: string) =>
  document.querySelector<HTMLButtonElement>(`[data-test="more-${id}"]`)

describe('StatusBarMore', () => {
  afterEach(() => {
    i18n.global.locale.value = 'en'
  })

  it('opens the calendar from its menu, and closes', async () => {
    const wrapper = await mountMore()
    await wrapper.get('[data-test="statusbar-more"]').trigger('click')
    await settle()
    const menu = document.querySelector('[data-test="statusbar-more-menu"]')
    expect(menu).not.toBeNull()
    // tapped open: the menu takes the focus, so the arrow keys work in it
    expect(menu!.contains(document.activeElement)).toBe(true)

    menuItem('calendar')!.click()
    await settle()
    expect(router.currentRoute.value.path).toBe('/calendar')
    expect(document.querySelector('[data-test="statusbar-more-menu"]')).toBeNull()
  })

  it('opens a side panel where you are', async () => {
    const wrapper = await mountMore('/history')
    await wrapper.get('[data-test="statusbar-more"]').trigger('click')
    await settle()
    menuItem('issues')!.click()
    await settle()
    expect(router.currentRoute.value.path).toBe('/history')
    expect(router.currentRoute.value.query.panel).toBe(ISSUES_PANEL_ID)
  })

  it('opens the notes panel where you are', async () => {
    const wrapper = await mountMore('/history')
    await wrapper.get('[data-test="statusbar-more"]').trigger('click')
    await settle()
    menuItem('notes')!.click()
    await settle()
    expect(router.currentRoute.value.path).toBe('/history')
    expect(router.currentRoute.value.query.panel).toBe('notes')
  })

  it('marks where you are, on the button and in the menu', async () => {
    const wrapper = await mountMore('/calendar')
    const trigger = wrapper.get('[data-test="statusbar-more"]')
    expect(trigger.classes()).toContain('active')
    await trigger.trigger('click')
    await settle()
    expect(menuItem('calendar')!.classList.contains('active')).toBe(true)
    expect(menuItem('history')!.classList.contains('active')).toBe(false)
  })

  it('moves with the arrow keys and closes on Escape, back on its button', async () => {
    const wrapper = await mountMore()
    const trigger = wrapper.get('[data-test="statusbar-more"]').element
    await openWithKeyboard(trigger)
    expect(document.activeElement).toBe(menuItem('calendar'))
    press('ArrowUp')
    expect(document.activeElement).toBe(menuItem('history')) // round, to the last
    press('ArrowDown')
    expect(focusedText()).toBe('Calendar')

    pressEscape(document.activeElement!)
    await settle()
    expect(document.querySelector('[data-test="statusbar-more-menu"]')).toBeNull()
    expect(document.activeElement).toBe(trigger)
  })

  it('opens upwards, at the end of its button: the bar is at the bottom', async () => {
    const wrapper = await mountMore()
    await openWithKeyboard(wrapper.get('[data-test="statusbar-more"]').element)
    const menu = document.querySelector('[data-test="statusbar-more-menu"]')!
    expect(menu.getAttribute('data-side')).toBe('top')
    expect(menu.getAttribute('data-align')).toBe('end')
  })

  it('speaks German', async () => {
    i18n.global.locale.value = 'de'
    const wrapper = await mountMore()
    const trigger = wrapper.get('[data-test="statusbar-more"]')
    expect(trigger.attributes('aria-label')).toBe('Mehr')
    await trigger.trigger('click')
    await settle()
    expect(menuItem('calendar')!.textContent).toContain('Kalender')
  })
})
