import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { flushPromises, enableAutoUnmount } from '@vue/test-utils'
import { mountAttached } from '@/components/ui/dialogTesting'
import { createPinia, setActivePinia, type Pinia } from 'pinia'
import { createRouter, createMemoryHistory, type Router } from 'vue-router'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import { __setRepository, getRepository } from '@/storage'
import { useBreadcrumbsStore } from '@/stores/breadcrumbs'
import { useToastsStore } from '@/stores/toasts'
import { useClientsStore } from '@/stores/clients'
import EditClient from './edit.vue'

const router: Router = createRouter({
  history: createMemoryHistory(),
  routes: [
    { path: '/', component: { template: '<div />' } },
    { path: '/clients', component: { template: '<div />' } },
    { path: '/client/:id/edit', component: EditClient },
  ],
})

async function mountAt(id: string, pinia: Pinia) {
  await router.push(`/client/${id}/edit`)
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

describe('Edit client page', () => {
  let pinia: Pinia
  let clientId: string

  beforeEach(async () => {
    pinia = createPinia()
    setActivePinia(pinia)
    __setRepository(createMemoryAdapter())
    const repo = await getRepository()
    const c = await repo.createClient({
      name: 'Acme',
      color: '#ff0000',
      icon: '🚀',
      workspaceId: 'w1',
    })
    clientId = c.id
  })
  afterEach(() => __setRepository(null))

  it('prefills the form and shows breadcrumbs', async () => {
    const wrapper = await mountAt(clientId, pinia)
    expect(useBreadcrumbsStore().items.map((c) => c.label)).toContain('Acme')
    expect(
      (wrapper.find('[data-test="client-name-input"]').element as HTMLInputElement).value,
    ).toBe('Acme')
    expect(
      (wrapper.find('[data-test="client-icon-input"]').element as HTMLInputElement).value,
    ).toBe('🚀')
  })

  it('adds a task field that belongs to this client', async () => {
    const wrapper = await mountAt(clientId, pinia)
    const card = wrapper.find('[data-test="client-fields"]')
    expect(card.text()).toContain('this client’s projects')
    await card.find('[data-test="field-add-label"]').setValue('PO number')
    await card.find('[data-test="field-add"]').trigger('click')
    await flushPromises()
    const [field] = await (await getRepository()).listAllTaskFields()
    expect(field).toMatchObject({
      label: 'PO number',
      workspaceId: 'w1',
      clientId,
      projectId: null,
    })
  })

  it('save is disabled until a field changes', async () => {
    const wrapper = await mountAt(clientId, pinia)
    const save = wrapper.find('[data-test="client-save"]')
    expect((save.element as HTMLButtonElement).disabled).toBe(true)
    await wrapper.find('[data-test="client-name-input"]').setValue('Acme Inc')
    await flushPromises()
    expect((save.element as HTMLButtonElement).disabled).toBe(false)
  })

  it('passes the client it loaded as the baseline, not the edited copy', async () => {
    // The row this page was rendered from has to travel as the second
    // argument, untouched by the edit. Passing the edited copy as its own
    // baseline diffs an object against itself and silently writes nothing.
    const clients = useClientsStore()
    const spy = vi.spyOn(clients, 'update')

    const wrapper = await mountAt(clientId, pinia)
    await wrapper.find('[data-test="client-name-input"]').setValue('Acme Ltd')
    await wrapper.find('[data-test="client-save"]').trigger('click')
    await flushPromises()

    const [next, baseline] = spy.mock.calls[0]
    expect(next.name).toBe('Acme Ltd')
    // the baseline must be what was loaded, or the diff sees no change at all
    expect(baseline.name).toBe('Acme')
  })

  it('does not revert a field another device changed while this page was open', async () => {
    // `client.value` is live, and a sync reload (`reloadSynced`) replaces it
    // with whatever another device just wrote. If `save()` diffed against
    // that live row instead of the snapshot this page loaded, the form's stale
    // value for the untouched `color` field would look "changed" and get
    // written back, silently reverting the other device's edit.
    const clients = useClientsStore()
    const wrapper = await mountAt(clientId, pinia)

    // Another device recolors it, simulated the way `reloadSynced` would
    // surface it: written directly, then the store reloaded.
    const original = clients.lookup.get(clientId)!
    await clients.update({ ...original, color: '#00ff00' }, original)
    expect(clients.lookup.get(clientId)?.color).toBe('#00ff00') // the remote change landed

    await wrapper.find('[data-test="client-name-input"]').setValue('Acme Ltd')
    await wrapper.find('[data-test="client-save"]').trigger('click')
    await flushPromises()

    const repo = await getRepository()
    const saved = (await repo.listClients()).find((c) => c.id === clientId)
    expect(saved?.name).toBe('Acme Ltd') // this device's own edit landed
    expect(saved?.color).toBe('#00ff00') // the other device's edit was not reverted
  })

  it('does not revert a remote field across two consecutive saves of different fields', async () => {
    // If a save re-armed the baseline from the *persisted* row, that row would
    // already carry the remote's fresh value for a field the form does not
    // manage as "changed", while the form's own (never-resynced) value for it
    // is still whatever it was at mount. The second save's payload for that
    // field is that same stale value; diffed against a baseline that has moved
    // on to the remote's value, it would look "changed" and be written back.
    const clients = useClientsStore()
    const wrapper = await mountAt(clientId, pinia)

    const original = clients.lookup.get(clientId)!
    await clients.update({ ...original, color: '#00ff00' }, original)
    await clients.loadAll()

    await wrapper.find('[data-test="client-name-input"]').setValue('Acme Ltd')
    await wrapper.find('[data-test="client-save"]').trigger('click')
    await flushPromises()

    await wrapper.find('[data-test="client-icon-input"]').setValue('🎯')
    await flushPromises()
    await wrapper.find('[data-test="client-save"]').trigger('click')
    await flushPromises()

    const repo = await getRepository()
    const saved = (await repo.listClients()).find((c) => c.id === clientId)
    expect(saved?.name).toBe('Acme Ltd') // first save's edit landed
    expect(saved?.icon).toBe('🎯') // second save's edit landed
    expect(saved?.color).toBe('#00ff00') // never reverted, across either save
  })

  it('does not tombstone a remote goal across two saves', async () => {
    // A goal another device added is not in the form's goal list. The
    // baseline must follow the form (payload goals), not persisted.goals, or
    // Save lights up with no edit and the next save deletes the remote goal.
    const clients = useClientsStore()
    const wrapper = await mountAt(clientId, pinia)
    const original = clients.lookup.get(clientId)!
    await clients.update({ ...original, goals: [{ label: 'Remote', minutes: 1200 }] }, original)
    await clients.loadAll()

    await wrapper.find('[data-test="client-name-input"]').setValue('Acme Ltd')
    await wrapper.find('[data-test="client-save"]').trigger('click')
    await flushPromises()
    expect((wrapper.find('[data-test="client-save"]').element as HTMLButtonElement).disabled).toBe(
      true,
    ) // the remote goal did not light Save up

    await wrapper.find('[data-test="client-icon-input"]').setValue('🎯')
    await flushPromises()
    await wrapper.find('[data-test="client-save"]').trigger('click')
    await flushPromises()

    const repo = await getRepository()
    const saved = (await repo.listClients()).find((c) => c.id === clientId)
    expect(saved?.icon).toBe('🎯')
    expect(saved?.goals.map((g) => g.label)).toEqual(['Remote'])
  })

  it('shows a deleted notice, not the generic not-found one, when the row disappears', async () => {
    const clients = useClientsStore()
    const wrapper = await mountAt(clientId, pinia)
    expect(wrapper.find('[data-test="client-missing"]').exists()).toBe(false)

    await clients.remove(clientId) // simulates a remote (or local) hard delete
    await flushPromises()

    expect(wrapper.find('[data-test="client-deleted"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="client-missing"]').exists()).toBe(false)
    expect(wrapper.text()).toContain('deleted')
  })

  it('resets the baseline and re-seeds the form when navigating to a different client', async () => {
    // `RouterView` reuses this exact page instance across a param-only
    // navigation — the same thing this test simulates by pushing a new
    // route without ever unmounting `wrapper`. Without a per-id reset, the
    // frozen baseline (and the form's own fields, without :key) would keep
    // showing client A's row while the URL already says B.
    const repo = await getRepository()
    const other = await repo.createClient({
      name: 'Beta',
      color: '#0000ff',
      icon: '🅱️',
      workspaceId: 'w1',
    })
    const wrapper = await mountAt(clientId, pinia)
    expect(
      (wrapper.find('[data-test="client-name-input"]').element as HTMLInputElement).value,
    ).toBe('Acme')

    await router.push(`/client/${other.id}/edit`)
    await flushPromises()

    expect(
      (wrapper.find('[data-test="client-name-input"]').element as HTMLInputElement).value,
    ).toBe('Beta')

    await wrapper.find('[data-test="client-name-input"]').setValue('Beta Inc')
    await wrapper.find('[data-test="client-save"]').trigger('click')
    await flushPromises()

    const saved = await repo.listClients()
    expect(saved.find((c) => c.id === other.id)?.name).toBe('Beta Inc')
    expect(saved.find((c) => c.id === clientId)?.name).toBe('Acme') // A untouched
  })

  it('saves changes, stays on the page, and re-disables save', async () => {
    const wrapper = await mountAt(clientId, pinia)
    await wrapper.find('[data-test="client-name-input"]').setValue('Acme Inc')
    await flushPromises()
    await wrapper.find('[data-test="client-save"]').trigger('click')
    await flushPromises()

    const repo = await getRepository()
    expect((await repo.listClients()).some((c) => c.name === 'Acme Inc')).toBe(true)
    // stays on the edit page and confirms inline
    expect(router.currentRoute.value.path).toBe(`/client/${clientId}/edit`)
    expect(wrapper.find('[data-test="saved-flag"]').exists()).toBe(true)
    // no longer dirty -> save disabled again
    expect((wrapper.find('[data-test="client-save"]').element as HTMLButtonElement).disabled).toBe(
      true,
    )
  })

  it('says so when the save is refused instead of looking saved', async () => {
    // `clients.update` rethrows. Unhandled, a refused save would look like a
    // successful one and leave an unhandled rejection behind.
    const wrapper = await mountAt(clientId, pinia)
    const repo = await getRepository()
    vi.spyOn(repo, 'updateClient').mockRejectedValue(new Error('database is locked'))
    const toastSpy = vi.spyOn(useToastsStore(), 'show')

    await wrapper.find('[data-test="client-name-input"]').setValue('Acme Inc')
    await flushPromises()
    await wrapper.find('[data-test="client-save"]').trigger('click')
    await flushPromises()

    expect(toastSpy).toHaveBeenCalledTimes(1)
    expect(String(toastSpy.mock.calls[0][0].message)).toContain('database is locked')
    expect(wrapper.find('[data-test="saved-flag"]').exists()).toBe(false)
  })

  it('archives the client', async () => {
    const wrapper = await mountAt(clientId, pinia)
    await wrapper.find('[data-test="client-archive"]').trigger('click')
    await flushPromises()

    const repo = await getRepository()
    expect(await repo.listClients()).toHaveLength(0) // archived -> gone from active list
  })

  it('asks before leaving with unsaved changes, and not after saving them', async () => {
    const wrapper = await mountAt(clientId, pinia)

    await wrapper.find('[data-test="client-name-input"]').setValue('Acme Ltd')
    void router.push('/')
    await flushPromises()
    expect(wrapper.find('[data-test="confirm-dialog"]').exists()).toBe(true)
    await wrapper.find('[data-test="confirm-cancel"]').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.path).toBe(`/client/${clientId}/edit`)

    await wrapper.find('[data-test="client-save"]').trigger('click')
    await flushPromises()
    await router.push('/')
    await flushPromises()
    expect(router.currentRoute.value.path).toBe('/')
  })
})
