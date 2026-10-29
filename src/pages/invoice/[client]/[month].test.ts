import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createRouter, createMemoryHistory, createWebHistory, type Router } from 'vue-router'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import { __setRepository, getRepository } from '@/storage'
import { useBreadcrumbsStore } from '@/stores/breadcrumbs'
import InvoicePage from './[month].vue'
import InvoiceExport from '@/components/report/InvoiceExport.vue'

vi.mock('@/storage', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/storage')>()),
  isTauri: () => tauriEnabled,
}))
let tauriEnabled = true

// No key stored: the export shows its "blocked" notice, which is enough to
// know it is there. The export's own flows are in InvoiceExport.test.ts.
vi.mock('@/integrations/secrets', () => ({
  getSecret: vi.fn().mockResolvedValue(null),
  SecretUnavailableError: class extends Error {},
}))

function makeRouter(history = createMemoryHistory()): Router {
  return createRouter({
    history,
    routes: [
      { path: '/invoice/:client/:month', component: InvoicePage },
      { path: '/reports/:month', component: { template: '<div />' } },
      { path: '/clients', component: { template: '<div />' } },
      { path: '/', component: { template: '<div />' } },
    ],
  })
}

/** A client with two hours in July 2026; its id. */
async function seed(): Promise<string> {
  const repo = await getRepository()
  const ws = await repo.createWorkspace({ name: 'Studio', color: '#333333' })
  const client = await repo.createClient({
    name: 'Acme',
    color: '#ff0000',
    hourlyRateCents: 9500,
    workspaceId: ws.id,
  })
  const project = await repo.createProject({
    name: 'Site',
    color: '#00ff00',
    clientId: client.id,
    workspaceId: ws.id,
  })
  const task = await repo.createTask({ projectId: project.id, title: 'Build the thing' })
  await repo.createEntry({
    taskId: task.id,
    startTime: new Date('2026-07-10T09:00:00').toISOString(),
    endTime: new Date('2026-07-10T11:00:00').toISOString(),
    note: '',
  })
  return client.id
}

async function open(path: string) {
  const router = makeRouter()
  await router.push(path)
  await router.isReady()
  const wrapper = mount(InvoicePage, {
    global: { plugins: [router], stubs: { RouterLink: true } },
  })
  await flushPromises()
  return { wrapper, router }
}

describe('Invoice page', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    __setRepository(createMemoryAdapter())
    tauriEnabled = true
  })
  afterEach(() => __setRepository(null))

  it("shows the client's month as an invoice to create, with its trail", async () => {
    const id = await seed()
    const { wrapper } = await open(`/invoice/${id}/2026-07`)
    expect(wrapper.text()).toContain('Create a draft invoice')
    expect(wrapper.text()).toContain('Acme')
    expect(wrapper.find('[data-test="invoice-export"]').exists()).toBe(true)
    const trail = useBreadcrumbsStore().items.map((c) => c.label)
    expect(trail).toEqual(['Clients', 'Acme', 'July 2026', 'Create a draft invoice'])
  })

  it('says invoices are made in the desktop app, in the browser', async () => {
    tauriEnabled = false
    const id = await seed()
    const { wrapper } = await open(`/invoice/${id}/2026-07`)
    expect(wrapper.find('[data-test="invoice-desktop-only"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="invoice-export"]').exists()).toBe(false)
  })

  it('says there is nothing to invoice for a month without time', async () => {
    const id = await seed()
    const { wrapper } = await open(`/invoice/${id}/2026-01`)
    expect(wrapper.find('[data-test="invoice-nothing"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="invoice-export"]').exists()).toBe(false)
  })
  it("goes back to the month's report on leaving, when opened directly", async () => {
    const id = await seed()
    const { wrapper, router } = await open(`/invoice/${id}/2026-07`)
    wrapper.findComponent(InvoiceExport).vm.$emit('close')
    await flushPromises()
    expect(router.currentRoute.value.fullPath).toBe(`/reports/2026-07?client=${id}`)
  })

  it('goes back to where it was opened from', async () => {
    const id = await seed()
    // the app's own kind of history: it records where a page was opened from
    const router = makeRouter(createWebHistory())
    await router.push('/reports/2026-07')
    await router.push(`/invoice/${id}/2026-07`)
    await router.isReady()
    const wrapper = mount(InvoicePage, {
      global: { plugins: [router], stubs: { RouterLink: true } },
    })
    await flushPromises()
    // back() is the browser's: done when the router has moved, not after a tick
    const moved = new Promise<void>((resolve) => {
      const stop = router.afterEach(() => {
        stop()
        resolve()
      })
    })
    wrapper.findComponent(InvoiceExport).vm.$emit('close')
    await moved
    expect(router.currentRoute.value.fullPath).toBe('/reports/2026-07')
  })
})
