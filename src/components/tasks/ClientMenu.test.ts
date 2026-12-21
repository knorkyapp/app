import { describe, it, expect, afterEach, vi } from 'vitest'
import { enableAutoUnmount, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createRouter, createMemoryHistory } from 'vue-router'
import { i18n } from '@/i18n'
import type { Client } from '@/domain/types'
import { useClientsStore } from '@/stores/clients'
import { useViewStore } from '@/stores/view'
import { monthKeyOf } from '@/utils/workGoal'
import { mountAttached, settle } from '@/components/ui/dialogTesting'
import { page } from '@/components/ui/menuTesting'
import ClientMenu from './ClientMenu.vue'

// A menu left mounted would still hold the page's pointer events and focus.
enableAutoUnmount(afterEach)

const STAMP = '2026-01-01T00:00:00.000Z'
function client(id: string, name: string): Client {
  return {
    id,
    name,
    color: '#ff8800',
    archived: false,
    deletedAt: null,
    createdAt: STAMP,
    updatedAt: STAMP,
  } as unknown as Client
}

async function mountMenu() {
  const pinia = createPinia()
  setActivePinia(pinia)
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', component: { template: '<div />' } },
      { path: '/client/:id/edit', component: { template: '<div />' } },
      { path: '/invoice/:client/:month', component: { template: '<div />' } },
      { path: '/timesheet/:client/:month', component: { template: '<div />' } },
    ],
  })
  await router.push('/')
  const clients = useClientsStore()
  const view = useViewStore()
  const c1 = client('c1', 'Bäckerei Hansen')
  clients.items = [c1, client('c2', 'Müller & Söhne GmbH')]
  view.selectClient('c1')
  // archiving drops the client from the active list, as the store does
  const archive = vi.spyOn(clients, 'archive').mockImplementation(async (id: string) => {
    clients.items = clients.items.filter((c) => c.id !== id)
  })
  const wrapper = mountAttached(ClientMenu, {
    props: { client: c1 },
    global: { plugins: [pinia, router, i18n] },
  })
  return { wrapper, router, view, archive }
}

async function pick(wrapper: Awaited<ReturnType<typeof mountMenu>>['wrapper'], item: string) {
  await wrapper.get('[data-test="client-menu"]').trigger('click')
  await settle()
  await page().get(`[data-test="client-menu-${item}"]`).trigger('click')
  await settle()
  await flushPromises()
}

describe('ClientMenu', () => {
  it("opens the client's settings page from Client settings", async () => {
    const { wrapper, router } = await mountMenu()
    await wrapper.get('[data-test="client-menu"]').trigger('click')
    await settle()
    expect(page().get('[data-test="client-menu-settings"]').text()).toBe('Client settings')
    await page().get('[data-test="client-menu-settings"]').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.path).toBe('/client/c1/edit')
  })

  it('asks the page for a new project', async () => {
    const { wrapper } = await mountMenu()
    await pick(wrapper, 'new-project')
    expect(wrapper.emitted('new-project')).toHaveLength(1)
  })

  it("opens this month's timesheet", async () => {
    const { wrapper, router } = await mountMenu()
    await pick(wrapper, 'timesheet')
    expect(router.currentRoute.value.path).toBe(`/timesheet/c1/${monthKeyOf(new Date())}`)
  })

  it('has no Create invoice on the web', async () => {
    const { wrapper } = await mountMenu()
    await wrapper.get('[data-test="client-menu"]').trigger('click')
    await settle()
    expect(page().find('[data-test="client-menu-timesheet"]').exists()).toBe(true)
    expect(page().find('[data-test="client-menu-invoice"]').exists()).toBe(false)
  })

  it('archives after confirming and selects the next client', async () => {
    const { wrapper, view, archive } = await mountMenu()
    await pick(wrapper, 'archive')
    expect(archive).not.toHaveBeenCalled()
    await page().get('[data-test="confirm-ok"]').trigger('click')
    await flushPromises()
    expect(archive).toHaveBeenCalledWith('c1')
    expect(view.selectedClientId).toBe('c2')
  })

  it('cancelling the confirmation archives nothing', async () => {
    const { wrapper, view, archive } = await mountMenu()
    await pick(wrapper, 'archive')
    await page().get('[data-test="confirm-cancel"]').trigger('click')
    await flushPromises()
    expect(archive).not.toHaveBeenCalled()
    expect(view.selectedClientId).toBe('c1')
    expect(page().find('[data-test="confirm-dialog"]').exists()).toBe(false)
  })

  it("names the client in the trigger's label", async () => {
    const { wrapper } = await mountMenu()
    expect(wrapper.get('[data-test="client-menu"]').attributes('aria-label')).toBe(
      'Actions for Bäckerei Hansen',
    )
  })
})
