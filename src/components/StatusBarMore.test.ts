import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { createRouter, createMemoryHistory, type Router } from 'vue-router'
import { i18n } from '@/i18n'
import { ISSUES_PANEL_ID } from '@/panels/registry'
import StatusBarMore from './StatusBarMore.vue'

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
  return mount(StatusBarMore, { global: { plugins: [router, i18n] }, attachTo: document.body })
}
const menuItem = (id: string) =>
  document.querySelector<HTMLButtonElement>(`[data-test="more-${id}"]`)

describe('StatusBarMore', () => {
  beforeEach(() => {
    document.body.innerHTML = ''
  })
  afterEach(() => {
    i18n.global.locale.value = 'en'
  })

  it('opens the calendar from its menu, and closes', async () => {
    const wrapper = await mountMore()
    await wrapper.get('[data-test="statusbar-more"]').trigger('click')
    expect(document.querySelector('[data-test="statusbar-more-menu"]')).not.toBeNull()
    expect(document.activeElement).toBe(menuItem('calendar'))

    menuItem('calendar')!.click()
    await flush()
    expect(router.currentRoute.value.path).toBe('/calendar')
    expect(document.querySelector('[data-test="statusbar-more-menu"]')).toBeNull()
    wrapper.unmount()
  })

  it('opens a side panel where you are', async () => {
    const wrapper = await mountMore('/history')
    await wrapper.get('[data-test="statusbar-more"]').trigger('click')
    menuItem('issues')!.click()
    await flush()
    expect(router.currentRoute.value.path).toBe('/history')
    expect(router.currentRoute.value.query.panel).toBe(ISSUES_PANEL_ID)
    wrapper.unmount()
  })

  it('marks where you are, on the button and in the menu', async () => {
    const wrapper = await mountMore('/calendar')
    const trigger = wrapper.get('[data-test="statusbar-more"]')
    expect(trigger.classes()).toContain('active')
    await trigger.trigger('click')
    expect(menuItem('calendar')!.classList.contains('active')).toBe(true)
    expect(menuItem('history')!.classList.contains('active')).toBe(false)
    wrapper.unmount()
  })

  it('moves with the arrow keys and closes on Escape, back on its button', async () => {
    const wrapper = await mountMore()
    const trigger = wrapper.get('[data-test="statusbar-more"]')
    await trigger.trigger('click')
    const menu = document.querySelector<HTMLElement>('[data-test="statusbar-more-menu"]')!
    menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }))
    expect(document.activeElement).toBe(menuItem('history'))
    menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await flush()
    expect(document.querySelector('[data-test="statusbar-more-menu"]')).toBeNull()
    expect(document.activeElement).toBe(trigger.element)
    wrapper.unmount()
  })

  it('speaks German', async () => {
    i18n.global.locale.value = 'de'
    const wrapper = await mountMore()
    const trigger = wrapper.get('[data-test="statusbar-more"]')
    expect(trigger.attributes('aria-label')).toBe('Mehr')
    await trigger.trigger('click')
    expect(menuItem('calendar')!.textContent).toContain('Kalender')
    wrapper.unmount()
  })
})

async function flush() {
  await new Promise((r) => setTimeout(r, 0))
}
