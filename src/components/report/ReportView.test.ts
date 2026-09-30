import { describe, it, expect, beforeEach, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createRouter, createMemoryHistory, type Router } from 'vue-router'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import { __setRepository, getRepository } from '@/storage'
import { useSyncStore } from '@/stores/sync'
import ReportView from './ReportView.vue'

// ReportView is rendered in two places: as the body of /report, and inside the
// side panel on whatever route the user is already on. These tests cover the
// second placement — specifically that the report's own URL writes leave the
// framing route's query alone.
const router: Router = createRouter({
  history: createMemoryHistory(),
  routes: [
    { path: '/report', component: { template: '<div />' } },
    { path: '/', component: { template: '<div />' } },
    { path: '/client', component: { template: '<div />' } },
  ],
})

async function seed() {
  const repo = await getRepository()
  const client = await repo.createClient({ name: 'Acme', color: '#ff0000', workspaceId: 'w1' })
  const project = await repo.createProject({
    name: 'Site',
    color: '#00aa00',
    clientId: client.id,
    workspaceId: 'w1',
  })
  const task = await repo.createTask({ projectId: project.id, title: 'Build' })
  await repo.createEntry({
    taskId: task.id,
    startTime: '2026-08-15T09:00:00.000Z',
    endTime: '2026-08-15T11:00:00.000Z',
    note: '',
  })
  return client
}

async function mountInPanel(path: string) {
  const pinia = createPinia()
  setActivePinia(pinia)
  await router.push(path)
  await router.isReady()
  const wrapper = mount(ReportView, { global: { plugins: [pinia, router] } })
  await flushPromises()
  return wrapper
}

describe('ReportView in the side panel', () => {
  beforeEach(() => {
    __setRepository(createMemoryAdapter())
  })

  // apply() must merge into the query rather than replace it: dropping `panel`
  // would close the panel the moment a filter is touched.
  it('keeps the framing panel open when a filter changes', async () => {
    const client = await seed()
    const wrapper = await mountInPanel('/client?panel=report')

    await wrapper.find('[data-test="filter-client"]').setValue(client.id)
    await flushPromises()

    expect(router.currentRoute.value.query.panel).toBe('report')
    expect(router.currentRoute.value.query.clients).toBe(client.id)
    // and it stays on the route it was opened over, rather than navigating
    expect(router.currentRoute.value.path).toBe('/client')
  })

  // `entries` is fetched straight from the repository, not through a store
  // `reloadSynced` refreshes on its own, so the sync store's `revision`
  // (bumped once per completed reload after a `sync-applied` event) has to be
  // watched here too, or another device's change would never reach this view
  // until the date range was touched by hand.
  it('refetches its entries when the sync store bumps revision', async () => {
    await seed()
    await mountInPanel('/client?panel=report')
    const repo = await getRepository()
    const spy = vi.spyOn(repo, 'listEntries')
    const callsBeforeBump = spy.mock.calls.length

    useSyncStore().revision++
    await flushPromises()

    expect(spy.mock.calls.length).toBeGreaterThan(callsBeforeBump)
  })

  it('keeps the panel open when the grouping changes', async () => {
    await seed()
    const wrapper = await mountInPanel('/client?panel=report')

    await wrapper.find('[data-test="group-1"]').setValue('project')
    await flushPromises()

    expect(router.currentRoute.value.query.panel).toBe('report')
    expect(router.currentRoute.value.query.group).toBe('project')
  })

  // `panelFrom` is what the panel's full-screen hand-off leaves behind so the
  // page can collapse back to where it came from. Losing it on a filter change
  // would strand the user on /report with a dead collapse button. It is
  // deliberately not called `from` — the report owns that key for its range.
  it('preserves an unrelated query key it does not own', async () => {
    const client = await seed()
    const wrapper = await mountInPanel('/client?panel=report&panelFrom=%2Fclient')

    // deliberately NOT the text filter: that one is debounced, so a setValue
    // here would assert against a URL write that had not happened yet and the
    // test would pass no matter what apply() did
    await wrapper.find('[data-test="filter-client"]').setValue(client.id)
    await flushPromises()

    expect(router.currentRoute.value.query.clients).toBe(client.id)
    expect(router.currentRoute.value.query.panelFrom).toBe('/client')
    expect(router.currentRoute.value.query.panel).toBe('report')
  })

  // The flip side of preserving foreign keys: the report's own keys must still
  // be cleared, or removing a filter would leave it stuck in the URL.
  it('still clears its own keys when a filter is removed', async () => {
    const client = await seed()
    const wrapper = await mountInPanel(`/client?panel=report&clients=${client.id}`)

    await wrapper.find(`[data-test="chip-remove-client-${client.id}"]`).trigger('click')
    await flushPromises()

    expect(router.currentRoute.value.query.clients).toBeUndefined()
    expect(router.currentRoute.value.query.panel).toBe('report')
  })
})
