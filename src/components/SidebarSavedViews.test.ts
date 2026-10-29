import { describe, it, expect, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createRouter, createMemoryHistory, type Router } from 'vue-router'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import { __setRepository, getRepository } from '@/storage'
import { useSavedViewsStore } from '@/stores/savedViews'
import { useSettingsStore } from '@/stores/settings'
import SidebarSavedViews from './SidebarSavedViews.vue'

const router: Router = createRouter({
  history: createMemoryHistory(),
  routes: [
    { path: '/', component: { template: '<div />' } },
    { path: '/reports/detailed', component: { template: '<div />' } },
  ],
})

const baseQuery = { from: '2026-08-01T00:00:00.000Z', to: '2026-09-01T00:00:00.000Z' }

async function seed() {
  const repo = await getRepository()
  await repo.createSavedView({
    workspaceId: 'w1',
    name: 'August retainer',
    query: { ...baseQuery, clientIds: ['acme'] },
    groupBy: ['project'],
    mode: 'detailed',
  })
  await repo.createSavedView({
    workspaceId: 'w2',
    name: 'Other workspace',
    query: baseQuery,
    groupBy: ['client'],
    mode: 'overview',
  })
}

async function mountViews(workspaceId = 'w1') {
  const pinia = createPinia()
  setActivePinia(pinia)
  __setRepository(createMemoryAdapter())
  await seed()
  await useSavedViewsStore().load()

  const wrapper = mount(SidebarSavedViews, {
    props: { workspaceId },
    global: { plugins: [pinia, router] },
  })
  await flushPromises()
  return wrapper
}

describe('SidebarSavedViews', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    localStorage.clear()
    __setRepository(null)
  })

  it('lists only the views of its own workspace', async () => {
    const wrapper = await mountViews('w1')
    expect(wrapper.text()).toContain('August retainer')
    expect(wrapper.text()).not.toContain('Other workspace')
  })

  // The whole point of hanging views off the sidebar: one click from anywhere
  // in the app to that exact report, with no report on screen to inherit from.
  it('links to the report URL the view describes, mode included', async () => {
    const wrapper = await mountViews('w1')
    const href = wrapper.find('a').attributes('href') ?? ''
    expect(href).toContain('/reports/detailed?')
    expect(href).toContain('from=2026-08-01')
    expect(href).toContain('group=project')
    expect(href).toContain('clients=acme')
    expect(href).toContain('mode=detailed')
  })

  it('renders nothing for a workspace with no views', async () => {
    const wrapper = await mountViews('w3')
    expect(wrapper.find('[data-test="sidebar-views"]').exists()).toBe(false)
  })

  it('drops the names when the sidebar is collapsed, keeping the icons', async () => {
    const wrapper = await mountViews('w1')
    useSettingsStore().sidebarCollapsed = true
    await flushPromises()
    expect(wrapper.text()).not.toContain('August retainer')
    expect(wrapper.findAll('a')).toHaveLength(1)
  })

  // Folds like a workspace section does — a workspace with many views must not
  // be able to push its neighbours off the sidebar.
  it('folds the list away and remembers it, keyed by workspace', async () => {
    const wrapper = await mountViews('w1')
    expect(wrapper.findAll('a')).toHaveLength(1)

    await wrapper.find('[data-test="sidebar-views-toggle-w1"]').trigger('click')
    expect(wrapper.findAll('a')).toHaveLength(0)
    expect(useSettingsStore().collapsedViewGroupIds).toEqual(['w1'])

    await wrapper.find('[data-test="sidebar-views-toggle-w1"]').trigger('click')
    expect(wrapper.findAll('a')).toHaveLength(1)
    expect(useSettingsStore().collapsedViewGroupIds).toEqual([])
  })

  it('reports the fold state on the toggle for screen readers', async () => {
    const wrapper = await mountViews('w1')
    const toggle = wrapper.find('[data-test="sidebar-views-toggle-w1"]')
    expect(toggle.attributes('aria-expanded')).toBe('true')
    await toggle.trigger('click')
    expect(toggle.attributes('aria-expanded')).toBe('false')
  })

  // Collapsed to icons there is no header to click, so a remembered fold would
  // hide the views with no way to get them back.
  it('ignores a remembered fold while the sidebar is icons-only', async () => {
    const wrapper = await mountViews('w1')
    await wrapper.find('[data-test="sidebar-views-toggle-w1"]').trigger('click')
    expect(wrapper.findAll('a')).toHaveLength(0)

    useSettingsStore().sidebarCollapsed = true
    await flushPromises()
    expect(wrapper.find('[data-test="sidebar-views-toggle-w1"]').exists()).toBe(false)
    expect(wrapper.findAll('a')).toHaveLength(1)
  })
})
