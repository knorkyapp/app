import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia, type Pinia } from 'pinia'
import { createRouter, createMemoryHistory, type Router } from 'vue-router'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import { __setRepository, getRepository } from '@/storage'
import WorkspacesList from './workspaces.vue'

const router: Router = createRouter({
  history: createMemoryHistory(),
  routes: [
    { path: '/', component: { template: '<div />' } },
    { path: '/settings/workspaces', component: WorkspacesList },
    { path: '/workspaces/new', component: { template: '<div />' } },
    { path: '/workspace/:id/edit', component: { template: '<div />' } },
  ],
})

async function mountList(pinia: Pinia) {
  await router.push('/settings/workspaces')
  await router.isReady()
  const wrapper = mount(WorkspacesList, { global: { plugins: [pinia, router] } })
  await flushPromises()
  return wrapper
}

describe('Workspaces list page', () => {
  let pinia: Pinia

  beforeEach(() => {
    pinia = createPinia()
    setActivePinia(pinia)
    __setRepository(createMemoryAdapter())
  })
  afterEach(() => __setRepository(null))

  it('lists every workspace with a New workspace button', async () => {
    const repo = await getRepository()
    await repo.createWorkspace({ name: 'Acme', color: '#ff0000', icon: '🚀' })
    await repo.createWorkspace({ name: 'Globex', color: '#00ff00', icon: '🌐' })

    const wrapper = await mountList(pinia)
    const rows = wrapper.findAll('[data-test="workspace-row"]')
    expect(rows).toHaveLength(2)
    expect(wrapper.text()).toContain('Acme')
    expect(wrapper.text()).toContain('Globex')
    expect(wrapper.find('[data-test="add-workspace"]').exists()).toBe(true)
  })

  it('names the workspace on each edit button', async () => {
    const repo = await getRepository()
    await repo.createWorkspace({ name: 'Acme', color: '#ff0000', icon: '🚀' })
    const wrapper = await mountList(pinia)
    expect(wrapper.get('[data-test^="edit-workspace-"]').attributes('aria-label')).toBe('Edit Acme')
  })

  it('shows the client count for each workspace', async () => {
    const repo = await getRepository()
    const w = await repo.createWorkspace({ name: 'Acme', color: '#ff0000', icon: '🚀' })
    await repo.createClient({ name: 'Client A', color: '#111111', icon: 'A', workspaceId: w.id })
    await repo.createClient({ name: 'Client B', color: '#222222', icon: 'B', workspaceId: w.id })

    const wrapper = await mountList(pinia)
    const row = wrapper.find('[data-test="workspace-row"]')
    expect(row.text()).toContain('2')
  })

  it('add button navigates to the create page', async () => {
    const wrapper = await mountList(pinia)
    await wrapper.find('[data-test="add-workspace"]').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.path).toBe('/workspaces/new')
  })

  it('clicking a row navigates to the workspace edit page', async () => {
    const repo = await getRepository()
    const w = await repo.createWorkspace({ name: 'Acme', color: '#ff0000', icon: '🚀' })

    const wrapper = await mountList(pinia)
    await wrapper.find('[data-test="workspace-row"]').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.path).toBe(`/workspace/${w.id}/edit`)
  })

  it('shows an empty state when there are no workspaces', async () => {
    const wrapper = await mountList(pinia)
    expect(wrapper.find('[data-test="workspaces-empty"]').exists()).toBe(true)
    expect(wrapper.findAll('[data-test="workspace-row"]')).toHaveLength(0)
  })
})
