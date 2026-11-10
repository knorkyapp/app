import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia, type Pinia } from 'pinia'
import { createRouter, createMemoryHistory, type Router } from 'vue-router'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import { __setRepository, getRepository } from '@/storage'
import { useBreadcrumbsStore } from '@/stores/breadcrumbs'
import { useClientsStore } from '@/stores/clients'
import { useViewStore } from '@/stores/view'
import ClientsList from './index.vue'

const router: Router = createRouter({
  history: createMemoryHistory(),
  routes: [
    { path: '/', component: { template: '<div />' } },
    { path: '/clients', component: ClientsList },
    { path: '/clients/new', component: { template: '<div />' } },
    { path: '/client/:id/edit', component: { template: '<div />' } },
  ],
})

async function mountList(pinia: Pinia) {
  await router.push('/clients')
  await router.isReady()
  const wrapper = mount(ClientsList, { global: { plugins: [pinia, router] } })
  await flushPromises()
  return wrapper
}

describe('Clients list page', () => {
  let pinia: Pinia

  beforeEach(async () => {
    pinia = createPinia()
    setActivePinia(pinia)
    __setRepository(createMemoryAdapter())
    const repo = await getRepository()
    await repo.createClient({ name: 'Acme', color: '#ff0000', icon: '🚀', workspaceId: 'w1' })
    await repo.createClient({ name: 'Globex', color: '#00ff00', icon: '🌐', workspaceId: 'w1' })
  })
  afterEach(() => __setRepository(null))

  it('lists every client with a breadcrumb and add button', async () => {
    const wrapper = await mountList(pinia)
    const rows = wrapper.findAll('[data-test="client-row"]')
    expect(rows).toHaveLength(2)
    expect(wrapper.text()).toContain('Acme')
    expect(wrapper.text()).toContain('Globex')
    expect(useBreadcrumbsStore().items.map((c) => c.label)).toContain('Clients')
    expect(wrapper.find('[data-test="add-client"]').exists()).toBe(true)
  })

  it("does not count a client's tasks without a project as a project", async () => {
    const repo = await getRepository()
    const acme = (await repo.listClients()).find((c) => c.name === 'Acme')!
    await repo.createProject({
      name: 'Site',
      color: '#000000',
      clientId: acme.id,
      workspaceId: 'w1',
    })
    await repo.ensureDefaultProject({ clientId: acme.id, name: 'No project' })
    const wrapper = await mountList(pinia)
    const row = wrapper.findAll('[data-test="client-row"]').find((r) => r.text().includes('Acme'))!
    expect(row.text()).toContain('1 project')
    expect(row.text()).not.toContain('1 projects')
  })

  it('names the client on each edit button', async () => {
    const wrapper = await mountList(pinia)
    const labels = wrapper.findAll('.edit-btn').map((b) => b.attributes('aria-label'))
    expect(labels).toContain('Edit Acme')
    expect(labels).toContain('Edit Globex')
  })

  it('add button navigates to the create page', async () => {
    const wrapper = await mountList(pinia)
    await wrapper.find('[data-test="add-client"]').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.path).toBe('/clients/new')
  })

  it('clicking a row selects the client and opens their tasks', async () => {
    const wrapper = await mountList(pinia)
    await wrapper.findAll('[data-test="client-row"]')[0].trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.path).toBe('/')
  })

  it('the client name is a button that selects the client and opens their tasks', async () => {
    const wrapper = await mountList(pinia)
    const id = useClientsStore().items[0].id
    const name = wrapper.get(`[data-test="open-client-${id}"]`)
    expect(name.element.tagName).toBe('BUTTON')
    await name.trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.path).toBe('/')
    expect(useViewStore().selectedClientId).toBe(id)
  })

  it('shows an empty state when there are no clients', async () => {
    __setRepository(createMemoryAdapter()) // fresh, empty repo
    const wrapper = await mountList(pinia)
    expect(wrapper.find('[data-test="clients-empty"]').exists()).toBe(true)
    expect(wrapper.findAll('[data-test="client-row"]')).toHaveLength(0)
  })
})
