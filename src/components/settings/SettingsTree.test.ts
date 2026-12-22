import { describe, it, expect, beforeEach, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createRouter, createMemoryHistory, type Router } from 'vue-router'
import { SETTINGS_TREE } from '@/settings/tree'
import { resetSettingsSearch, useSettingsSearch } from '@/composables/useSettingsSearch'
import SettingsTree from './SettingsTree.vue'

const Blank = { template: '<div />' }

function makeRouter(): Router {
  const flat = SETTINGS_TREE.flatMap((n) => [n, ...(n.children ?? [])])
  return createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', component: Blank },
      { path: '/settings', component: Blank },
      ...flat.map((n) => ({ path: n.path, component: Blank })),
    ],
  })
}

async function mountTree(path = '/settings/appearance') {
  const router = makeRouter()
  await router.push(path)
  await router.isReady()
  let api!: ReturnType<typeof useSettingsSearch>
  const Probe = {
    setup() {
      api = useSettingsSearch()
      return () => null
    },
  }
  mount(Probe)
  const wrapper = mount(SettingsTree, { global: { plugins: [router] } })
  return { wrapper, router, api }
}

// The roots, as the web shows them. Tracking shows on the web too: breaks work
// there, only idle detection does not. Integrations: the web app keeps its
// tokens in the account. Account: the web app signs in too.
const ROOTS = [
  'account',
  'ai',
  'api',
  'appearance',
  'general',
  'tracking',
  'integrations',
  'keymap',
  'data',
]

const ids = (w: Awaited<ReturnType<typeof mountTree>>['wrapper']) =>
  w.findAll('[data-test="tree-node"]').map((n) => n.attributes('data-node'))

describe('SettingsTree', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    resetSettingsSearch()
  })

  it('shows the desktopOnly Integrations node under Tauri', async () => {
    ;(window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {}
    try {
      const { wrapper } = await mountTree()
      expect(ids(wrapper)).toContain('integrations')
    } finally {
      delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__
    }
  })

  it('lists one section per integration, the desktop ones only on the desktop', async () => {
    const web = await mountTree('/settings/linear')
    expect(ids(web.wrapper)).toEqual([
      ...ROOTS.slice(0, ROOTS.indexOf('integrations') + 1),
      'linear',
      'github',
      ...ROOTS.slice(ROOTS.indexOf('integrations') + 1),
    ])
    ;(window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {}
    try {
      vi.stubEnv('VITE_FEATURES', '')
      const desktop = await mountTree('/settings/linear')
      expect(ids(desktop.wrapper)).toContain('lexware')
      expect(ids(desktop.wrapper)).not.toContain('sevdesk') // its feature is off
      vi.stubEnv('VITE_FEATURES', 'invoiceTools')
      const withTools = await mountTree('/settings/linear')
      expect(ids(withTools.wrapper)).toEqual(expect.arrayContaining(['sevdesk', 'easybill']))
    } finally {
      vi.unstubAllEnvs()
      delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__
    }
  })

  it('starts with every branch collapsed, showing only the roots', async () => {
    const { wrapper } = await mountTree()
    expect(ids(wrapper)).toEqual(ROOTS)
  })

  it('expands the branch holding the current section', async () => {
    // deep link straight to a child — its parent must open or it is invisible
    const { wrapper } = await mountTree('/settings/danger')
    expect(ids(wrapper)).toEqual([...ROOTS, 'import', 'danger'])
  })

  it('opens a collapsed branch when navigating into it', async () => {
    const { wrapper, router } = await mountTree()
    expect(ids(wrapper)).not.toContain('datetime')
    await router.push('/settings/datetime')
    await flushPromises()
    expect(ids(wrapper)).toContain('datetime')
  })

  it('marks the node matching the current route as active', async () => {
    const { wrapper } = await mountTree()
    const active = wrapper.findAll('[data-test="tree-node"].active')
    expect(active).toHaveLength(1)
    expect(active[0].attributes('data-node')).toBe('appearance')
  })

  it('navigates when a node is clicked', async () => {
    const { wrapper, router } = await mountTree()
    await wrapper.find('[data-node="keymap"]').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.path).toBe('/settings/keymap')
  })

  // data-node must identify exactly one element per node: if the twisty carried
  // it too, `[data-node="data"]` would hit the twisty and collapse the branch
  // instead of navigating.
  it('identifies each node with a single data-node element', async () => {
    const { wrapper } = await mountTree()
    for (const id of ['ai', 'general', 'tracking', 'data']) {
      expect(wrapper.findAll(`[data-node="${id}"]`), id).toHaveLength(1)
    }
  })

  it('navigates rather than toggling when a parent node is clicked', async () => {
    const { wrapper, router } = await mountTree('/settings/import') // data branch open
    await wrapper.find('[data-node="data"]').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.path).toBe('/settings/data')
    expect(ids(wrapper)).toContain('import') // still open — the click did not collapse it
  })

  it('filters to matching sections while a query is active', async () => {
    const { wrapper, api } = await mountTree()
    api.query.value = 'accent'
    await flushPromises()
    expect(ids(wrapper)).toEqual(['appearance'])
  })

  it('keeps a matching child visible under its parent', async () => {
    const { wrapper, api } = await mountTree()
    api.query.value = 'repositor'
    await flushPromises()
    expect(ids(wrapper)).toEqual(['integrations', 'github'])
  })

  it('shows an empty message when nothing matches', async () => {
    const { wrapper, api } = await mountTree()
    api.query.value = 'zzzznotasetting'
    await flushPromises()
    expect(ids(wrapper)).toEqual([])
    expect(wrapper.find('[data-test="tree-empty"]').text()).toContain('No matching settings')
  })

  it('restores the collapsed tree when the query is cleared', async () => {
    const { wrapper, api } = await mountTree()
    api.query.value = 'accent'
    await flushPromises()
    api.query.value = ''
    await flushPromises()
    expect(ids(wrapper)).toEqual(ROOTS)
  })

  it('expands and collapses a parent from its twisty', async () => {
    const { wrapper } = await mountTree()
    const twisty = '[data-test="tree-toggle"][data-toggle="general"]'
    const item = wrapper.get('[data-test="tree-node"][data-node="general"]')
    expect(ids(wrapper)).not.toContain('datetime')
    expect(item.attributes('aria-expanded')).toBe('false')
    await wrapper.find(twisty).trigger('click')
    expect(ids(wrapper)).toContain('datetime')
    expect(item.attributes('aria-expanded')).toBe('true')
    // a leaf has nothing to fold
    const leaf = wrapper.get('[data-test="tree-node"][data-node="datetime"]')
    expect(leaf.attributes('aria-expanded')).toBeUndefined()
    await wrapper.find(twisty).trigger('click')
    expect(ids(wrapper)).not.toContain('datetime')
    // the twisty is no stop of its own in the tree: the item carries the state
    expect(wrapper.get(twisty).attributes('tabindex')).toBe('-1')
    expect(wrapper.get(twisty).attributes('aria-hidden')).toBe('true')
    // a press does not move the focus onto it
    const down = new MouseEvent('mousedown', { bubbles: true, cancelable: true })
    wrapper.get(twisty).element.dispatchEvent(down)
    expect(down.defaultPrevented).toBe(true)
  })

  it('expands everything while filtering, regardless of collapsed state', async () => {
    const { wrapper, api } = await mountTree()
    api.query.value = 'repositor' // matches a child of the collapsed integrations branch
    await flushPromises()
    expect(ids(wrapper)).toEqual(['integrations', 'github'])
  })
})
