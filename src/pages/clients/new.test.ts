import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { flushPromises, enableAutoUnmount } from '@vue/test-utils'
import { mountAttached } from '@/components/ui/dialogTesting'
import { createPinia, setActivePinia, type Pinia } from 'pinia'
import { createRouter, createMemoryHistory, type Router } from 'vue-router'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import { __setRepository, getRepository } from '@/storage'
import { useViewStore } from '@/stores/view'
import { useBreadcrumbsStore } from '@/stores/breadcrumbs'
import NewClient from './new.vue'

const router: Router = createRouter({
  history: createMemoryHistory(),
  routes: [
    { path: '/', component: { template: '<div />' } },
    { path: '/clients', component: { template: '<div />' } },
    { path: '/clients/new', component: NewClient },
  ],
})

async function mountNew(pinia: Pinia) {
  await router.push('/clients/new')
  await router.isReady()
  // Through a RouterView, as in the app: the page's leave guard hooks into the
  // route record, and has none to hook into when mounted on its own.
  const wrapper = mountAttached(
    { template: '<RouterView />' },
    { global: { plugins: [pinia, router] } },
  )
  await flushPromises()
  return wrapper
}

enableAutoUnmount(afterEach)

describe('New client page', () => {
  let pinia: Pinia

  beforeEach(() => {
    pinia = createPinia()
    setActivePinia(pinia)
    __setRepository(createMemoryAdapter())
  })
  afterEach(() => __setRepository(null))

  it('shows the breadcrumb trail', async () => {
    await mountNew(pinia)
    const crumbs = useBreadcrumbsStore().items.map((c) => c.label)
    expect(crumbs).toContain('Clients')
    expect(crumbs).toContain('New client')
  })

  it('create is disabled until a name is entered', async () => {
    const wrapper = await mountNew(pinia)
    const create = wrapper.find('[data-test="client-create"]')
    expect((create.element as HTMLButtonElement).disabled).toBe(true)
    await wrapper.find('[data-test="client-name-input"]').setValue('Initech')
    await flushPromises()
    expect((create.element as HTMLButtonElement).disabled).toBe(false)
  })

  it('creates the client, selects it, and navigates home', async () => {
    const wrapper = await mountNew(pinia)
    await wrapper.find('[data-test="client-name-input"]').setValue('Initech')
    await flushPromises()
    await wrapper.find('[data-test="client-create"]').trigger('click')
    await flushPromises()

    const repo = await getRepository()
    const created = (await repo.listClients()).find((c) => c.name === 'Initech')
    expect(created).toBeTruthy()
    expect(useViewStore().selectedClientId).toBe(created!.id)
    expect(router.currentRoute.value.path).toBe('/')
  })

  it('pressing Escape returns to the clients list without creating', async () => {
    const wrapper = await mountNew(pinia)
    await wrapper.find('[data-test="client-name-input"]').trigger('keyup.escape')
    await flushPromises()

    const repo = await getRepository()
    expect(await repo.listClients()).toHaveLength(0)
    expect(router.currentRoute.value.path).toBe('/clients')
  })

  describe('leaving with unsaved changes', () => {
    it('asks first, and stays when told to keep editing', async () => {
      const wrapper = await mountNew(pinia)
      await wrapper.find('[data-test="client-name-input"]').setValue('Initech')
      void router.push('/')
      await flushPromises()

      const dialog = wrapper.find('[data-test="confirm-dialog"]')
      expect(dialog.text()).toContain('all of these changes will be lost')
      await wrapper.find('[data-test="confirm-cancel"]').trigger('click')
      await flushPromises()
      expect(router.currentRoute.value.path).toBe('/clients/new')
    })

    it('leaves once the changes are discarded', async () => {
      const wrapper = await mountNew(pinia)
      await wrapper.find('[data-test="client-name-input"]').setValue('Initech')
      void router.push('/')
      await flushPromises()
      await wrapper.find('[data-test="confirm-ok"]').trigger('click')
      await flushPromises()
      expect(router.currentRoute.value.path).toBe('/')
    })

    it('leaves without asking when nothing was changed, or after creating', async () => {
      await mountNew(pinia)
      await router.push('/clients')
      await flushPromises()
      expect(router.currentRoute.value.path).toBe('/clients')

      const wrapper = await mountNew(pinia)
      await wrapper.find('[data-test="client-name-input"]').setValue('Initech')
      await flushPromises()
      await wrapper.find('[data-test="client-create"]').trigger('click')
      await flushPromises()
      expect(router.currentRoute.value.path).toBe('/')
      expect(wrapper.find('[data-test="confirm-dialog"]').exists()).toBe(false)
    })
  })
})
