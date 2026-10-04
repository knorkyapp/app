import { describe, it, expect, beforeEach, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createRouter, createMemoryHistory, type Router } from 'vue-router'
import { SETTINGS_TREE } from '@/settings/tree'
import { resetSettingsSearch } from '@/composables/useSettingsSearch'
import { useBreadcrumbsStore } from '@/stores/breadcrumbs'
import Settings from './settings.vue'
import SettingsIndex from './settings/index.vue'

const Blank = { template: '<div />' }

function makeRouter(): Router {
  const flat = SETTINGS_TREE.flatMap((n) => [n, ...(n.children ?? [])])
  return createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', component: Blank },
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

async function mountShell(path: string) {
  const pinia = createPinia()
  setActivePinia(pinia)
  const router = makeRouter()
  await router.push(path)
  await router.isReady()
  const wrapper = mount(Root, { global: { plugins: [pinia, router] } })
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

  it('shows the section trail in the breadcrumbs', async () => {
    await mountShell('/settings/indicators')
    const crumbs = useBreadcrumbsStore().items.map((c) => c.label)
    expect(crumbs).toContain('Settings')
    expect(crumbs).toContain('Appearance')
    expect(crumbs).toContain('Indicators')
  })

  it('navigates when a tree node is clicked', async () => {
    const { wrapper, router } = await mountShell('/settings/appearance')
    await wrapper.find('[data-node="tracking"]').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.path).toBe('/settings/tracking')
  })

  it('filters the tree from the search box', async () => {
    const { wrapper } = await mountShell('/settings/appearance')
    await wrapper.find('[data-test="settings-search"]').setValue('archived')
    await flushPromises()
    const shown = wrapper.findAll('[data-test="tree-node"]').map((n) => n.attributes('data-node'))
    expect(shown).toEqual(['tasks', 'clients'])
  })

  it('clears the search from the clear button', async () => {
    const { wrapper } = await mountShell('/settings/appearance')
    await wrapper.find('[data-test="settings-search"]').setValue('archived')
    await flushPromises()
    await wrapper.find('[data-test="settings-search-clear"]').trigger('click')
    await flushPromises()
    // back to the default collapsed tree: seven roots, no children — integrations
    // is desktopOnly and hidden under jsdom, where isTauri() is false
    const shown = wrapper.findAll('[data-test="tree-node"]').map((n) => n.attributes('data-node'))
    expect(shown).toEqual([
      'account',
      'appearance',
      'general',
      'tracking',
      'tasks',
      'keymap',
      'data',
    ])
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
