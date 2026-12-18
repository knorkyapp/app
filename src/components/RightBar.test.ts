import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createRouter, createMemoryHistory, type Router } from 'vue-router'
import RightBar from './RightBar.vue'

const router: Router = createRouter({
  history: createMemoryHistory(),
  routes: [
    { path: '/', component: { template: '<div />' } },
    { path: '/issues', component: { template: '<div />' } },
    { path: '/client', component: { template: '<div />' } },
    { path: '/report', component: { template: '<div />' } },
    { path: '/calendar', component: { template: '<div />' } },
  ],
})

/** `isTauri()` sniffs this global. */
function pretendDesktop(on: boolean) {
  const w = window as unknown as Record<string, unknown>
  if (on) w.__TAURI_INTERNALS__ = {}
  else delete w.__TAURI_INTERNALS__
}

function mountBar() {
  const pinia = createPinia()
  setActivePinia(pinia)
  return mount(RightBar, { global: { plugins: [pinia, router] } })
}

describe('RightBar', () => {
  beforeEach(() => pretendDesktop(false))
  afterEach(() => pretendDesktop(false))

  it('opens the Issues panel on the current route instead of navigating away', async () => {
    pretendDesktop(true)
    await router.push('/client')
    const wrapper = mountBar()

    await wrapper.find('[data-test="rightbar-issues"]').trigger('click')
    await flushPromises()

    expect(router.currentRoute.value.path).toBe('/client')
    expect(router.currentRoute.value.query.panel).toBe('issues')
  })

  it('opens the notes panel where you are, on the web too', async () => {
    await router.push('/client')
    const wrapper = mountBar()

    const button = wrapper.get('[data-test="rightbar-notes"]')
    expect(button.find('svg').classes()).toContain('lucide-sticky-note')
    await button.trigger('click')
    await flushPromises()

    expect(router.currentRoute.value.path).toBe('/client')
    expect(router.currentRoute.value.query.panel).toBe('notes')
  })

  it('closes the panel when the icon is clicked again', async () => {
    pretendDesktop(true)
    await router.push('/client?panel=issues')
    const wrapper = mountBar()

    await wrapper.find('[data-test="rightbar-issues"]').trigger('click')
    await flushPromises()

    expect(router.currentRoute.value.query.panel).toBeUndefined()
  })

  it('opens the report panel on the current route instead of navigating away', async () => {
    await router.push('/client')
    const wrapper = mountBar()

    await wrapper.find('[data-test="rightbar-report"]').trigger('click')
    await flushPromises()

    expect(router.currentRoute.value.path).toBe('/client')
    expect(router.currentRoute.value.query.panel).toBe('report')
  })

  it('closes the report panel when the icon is clicked again', async () => {
    await router.push('/client?panel=report')
    const wrapper = mountBar()

    await wrapper.find('[data-test="rightbar-report"]').trigger('click')
    await flushPromises()

    expect(router.currentRoute.value.query.panel).toBeUndefined()
  })

  it('swaps between panels rather than stacking them', async () => {
    pretendDesktop(true)
    await router.push('/client?panel=issues')
    const wrapper = mountBar()

    await wrapper.find('[data-test="rightbar-report"]').trigger('click')
    await flushPromises()

    expect(router.currentRoute.value.query.panel).toBe('report')
  })

  // Both panels work on web: the report reads the repository, the issue
  // trackers are reached through the account.
  it('keeps the rail up off the desktop, with both panel toggles', () => {
    const wrapper = mountBar()
    expect(wrapper.find('[data-test="rightbar"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="rightbar-report"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="rightbar-issues"]').exists()).toBe(true)
  })

  it('goes to the calendar from anywhere', async () => {
    await router.push('/client')
    const wrapper = mountBar()

    await wrapper.find('[data-test="rightbar-calendar"]').trigger('click')
    await flushPromises()

    expect(router.currentRoute.value.path).toBe('/calendar')
  })
})
