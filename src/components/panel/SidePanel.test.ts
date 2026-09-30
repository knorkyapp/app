import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia, type Pinia } from 'pinia'
import { createRouter, createMemoryHistory, type Router } from 'vue-router'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import { __setRepository } from '@/storage'
import { useSettingsStore } from '@/stores/settings'
import { issueProvidersKey, type IssueProvider } from '@/integrations/issues/types'
import SidePanel from './SidePanel.vue'

// IssuesView reads/writes its last-used-project preference via settingsPersistence,
// which — once pretendDesktop(true) makes isTauri() true — goes through the real
// @tauri-apps/plugin-store. jsdom's faked __TAURI_INTERNALS__ has no working
// `invoke`, so that real plugin would reject with an unhandled rejection unrelated
// to anything this file is testing. Stub it the same way secrets.test.ts stubs
// @tauri-apps/api/core for the same class of problem.
vi.mock('@tauri-apps/plugin-store', () => ({
  load: async () => ({
    get: async () => undefined,
    set: async () => {},
    save: async () => {},
  }),
}))

// unconfigured throughout: these tests are about the panel shell, not the list
function unconfigured(id: IssueProvider['id']): IssueProvider {
  return {
    id,
    configuration: async () => 'noToken',
    search: async () => [],
    suggest: async () => [],
    get: async () => null,
    resolve: async () => [],
  }
}
const providers = { linear: unconfigured('linear'), github: unconfigured('github') }

const router: Router = createRouter({
  history: createMemoryHistory(),
  routes: [
    { path: '/', component: { template: '<div />' } },
    { path: '/issues', component: { template: '<div />' } },
    { path: '/settings/integrations', component: { template: '<div />' } },
  ],
})

function pretendDesktop(on: boolean) {
  const w = window as unknown as Record<string, unknown>
  if (on) w.__TAURI_INTERNALS__ = {}
  else delete w.__TAURI_INTERNALS__
}

async function mountAt(fullPath: string, pinia: Pinia) {
  await router.push(fullPath)
  await router.isReady()
  const wrapper = mount(SidePanel, {
    global: { plugins: [pinia, router], provide: { [issueProvidersKey as symbol]: providers } },
  })
  await flushPromises()
  return wrapper
}

describe('SidePanel', () => {
  let pinia: Pinia

  beforeEach(() => {
    pinia = createPinia()
    setActivePinia(pinia)
    __setRepository(createMemoryAdapter())
    pretendDesktop(true)
  })
  afterEach(() => {
    pretendDesktop(false)
    __setRepository(null)
  })

  it('renders nothing with no panel in the query', async () => {
    const wrapper = await mountAt('/', pinia)
    expect(wrapper.find('[data-test="side-panel"]').exists()).toBe(false)
  })

  it('renders nothing for an unknown panel id', async () => {
    const wrapper = await mountAt('/?panel=nope', pinia)
    expect(wrapper.find('[data-test="side-panel"]').exists()).toBe(false)
  })

  it('renders the resolved panel content', async () => {
    const wrapper = await mountAt('/?panel=issues', pinia)
    expect(wrapper.find('[data-test="side-panel"]').exists()).toBe(true)
    // IssuesView's own unconfigured state proves the right component mounted
    expect(wrapper.find('[data-test="issues-unconfigured"]').exists()).toBe(true)
  })

  it('renders nothing for a desktop-only panel off the desktop', async () => {
    pretendDesktop(false)
    const wrapper = await mountAt('/?panel=issues', pinia)
    expect(wrapper.find('[data-test="side-panel"]').exists()).toBe(false)
  })

  it('renders nothing while already on the panel full-screen route', async () => {
    const wrapper = await mountAt('/issues?panel=issues', pinia)
    expect(wrapper.find('[data-test="side-panel"]').exists()).toBe(false)
  })

  it('closes by dropping only the panel param', async () => {
    const wrapper = await mountAt('/?panel=issues&client=c1', pinia)
    await wrapper.find('[data-test="panel-close"]').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.query.panel).toBeUndefined()
    expect(router.currentRoute.value.query.client).toBe('c1')
  })

  it('goes full screen carrying where it came from', async () => {
    const wrapper = await mountAt('/?panel=issues', pinia)
    await wrapper.find('[data-test="panel-full"]').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.path).toBe('/issues')
    expect(router.currentRoute.value.query.panelFrom).toBe('/?panel=issues')
  })

  it('applies the persisted width', async () => {
    const wrapper = await mountAt('/?panel=issues', pinia)
    expect(wrapper.find('[data-test="side-panel"]').attributes('style')).toContain('380px')
  })

  it('renders the panel title from the registry, not a hardcoded string', async () => {
    const wrapper = await mountAt('/?panel=issues', pinia)
    expect(wrapper.find('.panel-title').text()).toBe('Issues')
  })

  // The header is the one part of the panel that does not scroll, so content
  // that can go a level deep hands its way back out to it rather than spending
  // a row of its own on the control.
  describe('back control', () => {
    it('shows nothing while the content is at its top level', async () => {
      const wrapper = await mountAt('/?panel=issues', pinia)
      expect(wrapper.find('[data-test="panel-back"]').exists()).toBe(false)
    })

    it('draws the control its content publishes, labelled by the content', async () => {
      const wrapper = await mountAt('/?panel=issues&issue=uuid-2', pinia)
      const back = wrapper.find('[data-test="panel-back"]')
      expect(back.exists()).toBe(true)
      expect(back.attributes('aria-label')).toBe('Back to issues')
    })

    it('runs the content’s action, which drops only what opened the detail', async () => {
      const wrapper = await mountAt('/?panel=issues&issue=uuid-2', pinia)

      await wrapper.find('[data-test="panel-back"]').trigger('click')
      await flushPromises()

      expect(router.currentRoute.value.query.issue).toBeUndefined()
      expect(router.currentRoute.value.query.panel).toBe('issues')
      expect(wrapper.find('[data-test="panel-back"]').exists()).toBe(false)
    })
  })

  describe('reactive width cap', () => {
    const originalInnerWidth = window.innerWidth

    afterEach(() => {
      Object.defineProperty(window, 'innerWidth', {
        writable: true,
        configurable: true,
        value: originalInnerWidth,
      })
    })

    it('recomputes the cap on resize instead of only on route/drag changes', async () => {
      const wrapper = await mountAt('/?panel=issues', pinia)
      expect(wrapper.find('[data-test="side-panel"]').attributes('style')).toContain('380px')

      // narrow enough that sidebar + rail + the content minimum outgrow it,
      // so the cap must clamp the applied width down from the persisted 380px
      Object.defineProperty(window, 'innerWidth', {
        writable: true,
        configurable: true,
        value: 700,
      })
      window.dispatchEvent(new Event('resize'))
      await flushPromises()

      const style = wrapper.find('[data-test="side-panel"]').attributes('style')
      expect(style).toContain('280px')
      expect(style).not.toContain('380px')
    })

    it('resizes past 640px when the window has room for it', async () => {
      Object.defineProperty(window, 'innerWidth', {
        writable: true,
        configurable: true,
        value: 2000,
      })
      const wrapper = await mountAt('/?panel=issues', pinia)
      window.dispatchEvent(new Event('resize'))
      await flushPromises()

      const handle = wrapper.find('[data-test="panel-resize"]')
      // 2000 - 220 sidebar - 36 rail - 320 content minimum
      expect(handle.attributes('aria-valuemax')).toBe('1424')

      // drag left from 900 to 200: a 700px widening
      firePointer(handle.element, 'pointerdown', 900)
      firePointer(handle.element, 'pointermove', 200)
      firePointer(handle.element, 'pointerup', 200)
      await flushPromises()

      expect(useSettingsStore(pinia).rightPanelWidth).toBe(1080)
      expect(wrapper.find('[data-test="side-panel"]').attributes('style')).toContain('1080px')
    })

    it('never banks more width than the window can show', async () => {
      const wrapper = await mountAt('/?panel=issues', pinia)
      const handle = wrapper.find('[data-test="panel-resize"]').element
      const max = window.innerWidth - 220 - 36 - 320

      // drag far past the left edge of the screen
      firePointer(handle, 'pointerdown', 900)
      firePointer(handle, 'pointermove', -2000)
      firePointer(handle, 'pointerup', -2000)
      await flushPromises()

      // clamped, so dragging back the other way responds immediately instead of
      // first unwinding width the panel never showed
      expect(useSettingsStore(pinia).rightPanelWidth).toBe(max)
    })
  })

  // jsdom has no PointerEvent constructor; a MouseEvent carries the same
  // clientX the handlers read, and DOM dispatch only matches on `type`, so it
  // triggers the `pointerdown`/`pointermove`/... listeners just the same.
  function firePointer(el: Element, type: string, clientX = 0): void {
    el.dispatchEvent(new MouseEvent(type, { clientX, bubbles: true, cancelable: true }))
  }

  describe('resize handle', () => {
    afterEach(() => {
      document.body.classList.remove('panel-dragging')
    })

    it('marks the drag on document.body and clears it on pointerup', async () => {
      const wrapper = await mountAt('/?panel=issues', pinia)
      const handle = wrapper.find('[data-test="panel-resize"]').element

      firePointer(handle, 'pointerdown', 400)
      expect(document.body.classList.contains('panel-dragging')).toBe(true)

      firePointer(handle, 'pointerup', 400)
      expect(document.body.classList.contains('panel-dragging')).toBe(false)
    })

    it('clears the drag marker on pointercancel exactly like pointerup', async () => {
      const wrapper = await mountAt('/?panel=issues', pinia)
      const handle = wrapper.find('[data-test="panel-resize"]').element

      firePointer(handle, 'pointerdown', 400)
      firePointer(handle, 'pointercancel')
      expect(document.body.classList.contains('panel-dragging')).toBe(false)
    })

    it('persists the last known width on release even when the queued frame never ran', async () => {
      const wrapper = await mountAt('/?panel=issues', pinia)
      const handle = wrapper.find('[data-test="panel-resize"]').element

      // a nudge fast enough that its rAF frame has not fired by the time the
      // gesture ends — real requestAnimationFrame in jsdom is asynchronous, so
      // none of this synchronous dispatch sequence lets it run
      firePointer(handle, 'pointerdown', 400)
      firePointer(handle, 'pointermove', 350)
      firePointer(handle, 'pointerup', 350)
      await flushPromises()

      // dragging left (400 -> 350) widens the panel by the same 50px delta
      expect(useSettingsStore(pinia).rightPanelWidth).toBe(430)
    })

    it('exposes ARIA slider semantics and adjusts width with arrow keys', async () => {
      const wrapper = await mountAt('/?panel=issues', pinia)
      const handle = wrapper.find('[data-test="panel-resize"]')

      expect(handle.attributes('aria-orientation')).toBe('vertical')
      expect(handle.attributes('aria-valuemin')).toBe('280')
      // no fixed ceiling: the max is whatever the window leaves after the
      // sidebar (220), the rail (36) and the content minimum (320)
      expect(handle.attributes('aria-valuemax')).toBe(String(window.innerWidth - 220 - 36 - 320))
      expect(handle.attributes('aria-valuenow')).toBe('380')

      // mirrors the pointer drag: left widens
      await handle.trigger('keydown', { key: 'ArrowLeft' })
      expect(useSettingsStore(pinia).rightPanelWidth).toBe(396)

      await handle.trigger('keydown', { key: 'ArrowRight' })
      expect(useSettingsStore(pinia).rightPanelWidth).toBe(380)
    })
  })
})
