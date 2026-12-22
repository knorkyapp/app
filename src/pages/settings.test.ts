import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mount, flushPromises, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createRouter, createMemoryHistory, type Router } from 'vue-router'
import { SETTINGS_TREE } from '@/settings/tree'
import { resetSettingsSearch } from '@/composables/useSettingsSearch'
import { useBreadcrumbsStore } from '@/stores/breadcrumbs'
import { __resetSettingsBackground, installSettingsBackground } from '@/router/settingsModal'
import { __resetIsPhone, PHONE_MAX_WIDTH } from '@/composables/useIsPhone'
import { i18n } from '@/i18n'
import Settings from './settings.vue'
import SettingsIndex from './settings/index.vue'

const Blank = { template: '<div />' }

function makeRouter(): Router {
  const flat = SETTINGS_TREE.flatMap((n) => [n, ...(n.children ?? [])])
  return createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', component: Blank },
      { path: '/history', component: Blank },
      {
        path: '/settings',
        component: Settings,
        children: [
          { path: '', component: SettingsIndex },
          ...flat.map((n) => ({ path: n.id, component: Blank })),
        ],
      },
    ],
  })
}

// Mount a <RouterView> root rather than Settings itself: mounting the shell
// directly would leave its own <RouterView> at depth 0, which resolves back to
// the /settings record and renders the shell a second time.
const Root = { template: '<RouterView />' }

// Attached to the page: a detached element has no computed style (jsdom 31,
// like a browser), so isVisible() could not see a v-show that hides it.
let mounted: VueWrapper | null = null
afterEach(() => {
  mounted?.unmount()
  mounted = null
})

async function mountShell(path: string, from?: string) {
  const pinia = createPinia()
  setActivePinia(pinia)
  const router = makeRouter()
  __resetSettingsBackground()
  installSettingsBackground(router)
  if (from) await router.push(from)
  await router.push(path)
  await router.isReady()
  const wrapper = mount(Root, { attachTo: document.body, global: { plugins: [pinia, router] } })
  mounted = wrapper
  await flushPromises()
  return { wrapper, router }
}

describe('Settings shell', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    localStorage.clear()
    resetSettingsSearch()
  })

  it('redirects /settings to the first section', async () => {
    const { router } = await mountShell('/settings')
    await flushPromises()
    expect(router.currentRoute.value.path).toBe('/settings/appearance')
  })

  // a modal over the page: the page's own trail stays in the status bar
  it('leaves the breadcrumbs to the page behind it', async () => {
    await mountShell('/settings/mcp')
    expect(useBreadcrumbsStore().items.map((c) => c.label)).not.toContain('Settings')
  })

  it('shows as a modal dialog, named Settings', async () => {
    const { wrapper } = await mountShell('/settings/appearance')
    const dialog = wrapper.get('[role="dialog"]')
    expect(dialog.attributes('aria-modal')).toBe('true')
    expect(dialog.find('h1').text()).toBe('Settings')
  })

  it('offers Quit under the sections on the desktop only', async () => {
    const web = await mountShell('/settings/appearance')
    expect(web.wrapper.find('[data-test="settings-quit"]').exists()).toBe(false)
    web.wrapper.unmount()

    vi.stubGlobal('__TAURI_INTERNALS__', {})
    try {
      const { wrapper } = await mountShell('/settings/appearance')
      expect(wrapper.find('[data-test="settings-quit"]').exists()).toBe(true)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('goes back to the page it was opened from when closed', async () => {
    const { wrapper, router } = await mountShell('/settings/appearance', '/history')
    await wrapper.find('[data-node="keymap"]').trigger('click')
    await flushPromises()
    await wrapper.find('[data-test="settings-close"]').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.path).toBe('/history')
  })

  it('closes to the start page when opened from an address of its own', async () => {
    const { wrapper, router } = await mountShell('/settings/appearance')
    await wrapper.find('[data-test="settings-close"]').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.path).toBe('/')
  })

  it('closes on Escape, but clears a search first', async () => {
    const { wrapper, router } = await mountShell('/settings/appearance', '/history')
    const search = wrapper.find('[data-test="settings-search"]')
    await search.setValue('accent')
    const escape = () =>
      search.element.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
      )
    escape()
    await flushPromises()
    expect((search.element as HTMLInputElement).value).toBe('')
    expect(router.currentRoute.value.path).toBe('/settings/appearance')
    escape()
    await flushPromises()
    expect(router.currentRoute.value.path).toBe('/history')
  })

  it('navigates when a tree node is clicked', async () => {
    const { wrapper, router } = await mountShell('/settings/appearance')
    await wrapper.find('[data-node="keymap"]').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.path).toBe('/settings/keymap')
  })

  it('filters the tree from the search box', async () => {
    const { wrapper } = await mountShell('/settings/appearance')
    await wrapper.find('[data-test="settings-search"]').setValue('archived')
    await flushPromises()
    const shown = wrapper.findAll('[data-test="tree-node"]').map((n) => n.attributes('data-node'))
    expect(shown).toEqual(['tracking'])
  })

  it('clears the search from the clear button', async () => {
    const { wrapper } = await mountShell('/settings/appearance')
    await wrapper.find('[data-test="settings-search"]').setValue('archived')
    await flushPromises()
    await wrapper.find('[data-test="settings-search-clear"]').trigger('click')
    await flushPromises()
    // back to the default collapsed tree: the roots, no children
    const shown = wrapper.findAll('[data-test="tree-node"]').map((n) => n.attributes('data-node'))
    expect(shown).toEqual(SETTINGS_TREE.map((n) => n.id))
  })

  it('scrolls the first hit in the detail pane into view', async () => {
    const scrollIntoView = vi.fn()
    const { wrapper } = await mountShell('/settings/appearance')

    // stand in for the section page's rendered rows (children are stubbed here)
    const pane = wrapper.find('[data-test="settings-detail"]').element
    const row = document.createElement('div')
    row.className = 'setting-row hit'
    row.scrollIntoView = scrollIntoView
    pane.appendChild(row)

    await wrapper.find('[data-test="settings-search"]').setValue('accent')
    await flushPromises()

    expect(scrollIntoView).toHaveBeenCalledWith({ block: 'nearest' })
  })
})

describe('Settings shell on a phone', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    localStorage.clear()
    resetSettingsSearch()
    __resetIsPhone()
    vi.stubGlobal(
      'matchMedia',
      vi.fn((query: string) => ({
        matches: query === `(max-width: ${PHONE_MAX_WIDTH}px)`,
        media: query,
        addEventListener: () => {},
        removeEventListener: () => {},
      })),
    )
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    __resetIsPhone()
  })

  it('opens on the list of sections, without one opened beside it', async () => {
    const { wrapper, router } = await mountShell('/settings')
    expect(router.currentRoute.value.path).toBe('/settings')
    expect(wrapper.find('[data-test="settings-tree"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="settings-detail"]').isVisible()).toBe(false)
    expect(wrapper.find('[data-test="settings-back"]').exists()).toBe(false)
  })

  it('shows a section alone, with a way back to the list', async () => {
    const { wrapper, router } = await mountShell('/settings/general')
    expect(wrapper.find('[data-test="settings-tree"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="settings-detail"]').isVisible()).toBe(true)

    await wrapper.find('[data-test="settings-back"]').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.path).toBe('/settings')
    expect(wrapper.find('[data-test="settings-tree"]').exists()).toBe(true)
  })

  it('names the way back, in German too', async () => {
    i18n.global.locale.value = 'de'
    const { wrapper } = await mountShell('/settings/general')
    expect(wrapper.find('[data-test="settings-back"]').text()).toBe('Alle Einstellungen')
    i18n.global.locale.value = 'en'
  })
})
