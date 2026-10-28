import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia, type Pinia } from 'pinia'
import { createRouter, createMemoryHistory, type Router } from 'vue-router'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import { __setRepository, getRepository } from '@/storage'
import { useBreadcrumbsStore } from '@/stores/breadcrumbs'
import { useWorkspacesStore } from '@/stores/workspaces'
import EditWorkspace from './edit.vue'

const router: Router = createRouter({
  history: createMemoryHistory(),
  routes: [
    { path: '/', component: { template: '<div />' } },
    { path: '/settings/workspaces', component: { template: '<div />' } },
    { path: '/workspace/:id/edit', component: EditWorkspace },
  ],
})

async function mountAt(id: string, pinia: Pinia) {
  await router.push(`/workspace/${id}/edit`)
  await router.isReady()
  const wrapper = mount(EditWorkspace, { global: { plugins: [pinia, router] } })
  await flushPromises()
  return wrapper
}

describe('Edit workspace page', () => {
  let pinia: Pinia
  let workspaceId: string

  beforeEach(async () => {
    pinia = createPinia()
    setActivePinia(pinia)
    __setRepository(createMemoryAdapter())
    const repo = await getRepository()
    const w = await repo.createWorkspace({
      name: 'Acme',
      color: '#ff0000',
      icon: '🏢',
    })
    workspaceId = w.id
  })
  afterEach(() => __setRepository(null))

  it('prefills the form and shows breadcrumbs', async () => {
    const wrapper = await mountAt(workspaceId, pinia)
    expect(useBreadcrumbsStore().items.map((c) => c.label)).toContain('Acme')
    expect(
      (wrapper.find('[data-test="workspace-name-input"]').element as HTMLInputElement).value,
    ).toBe('Acme')
    expect(
      (wrapper.find('[data-test="workspace-icon-input"]').element as HTMLInputElement).value,
    ).toBe('🏢')
  })

  it('shows the workspace’s task fields between the form and the danger zone', async () => {
    const repo = await getRepository()
    await repo.createTaskField({ workspaceId, label: 'Ticket', type: 'text' })
    const wrapper = await mountAt(workspaceId, pinia)
    const html = wrapper.html()
    const card = html.indexOf('data-test="workspace-fields"')
    expect(card).toBeGreaterThan(html.indexOf('data-test="workspace-name-input"'))
    expect(card).toBeLessThan(html.indexOf('data-test="workspace-archive"'))
    expect(wrapper.findAll('[data-test="field-row"]')).toHaveLength(1)
  })

  it('save is disabled until a field changes', async () => {
    const wrapper = await mountAt(workspaceId, pinia)
    const save = wrapper.find('[data-test="workspace-save"]')
    expect((save.element as HTMLButtonElement).disabled).toBe(true)
    await wrapper.find('[data-test="workspace-name-input"]').setValue('Acme Inc')
    await flushPromises()
    expect((save.element as HTMLButtonElement).disabled).toBe(false)
  })

  it('saves changes, stays on the page, and re-disables save', async () => {
    const wrapper = await mountAt(workspaceId, pinia)
    await wrapper.find('[data-test="workspace-name-input"]').setValue('Acme Inc')
    await flushPromises()
    await wrapper.find('[data-test="workspace-save"]').trigger('click')
    await flushPromises()

    const repo = await getRepository()
    expect((await repo.listWorkspaces()).some((w) => w.name === 'Acme Inc')).toBe(true)
    // stays on the edit page and confirms inline
    expect(router.currentRoute.value.path).toBe(`/workspace/${workspaceId}/edit`)
    expect(wrapper.find('[data-test="saved-flag"]').exists()).toBe(true)
    // no longer dirty -> save disabled again
    expect(
      (wrapper.find('[data-test="workspace-save"]').element as HTMLButtonElement).disabled,
    ).toBe(true)
  })

  it('does not revert a field another device changed while this page was open', async () => {
    // Same scenario as the matching test in `client/[id]/edit.test.ts`:
    // `workspace.value` is live, and a sync reload replaces it with another
    // device's change.
    // Diffing `save()` against that live row instead of the snapshot this
    // page loaded would make the form's own stale value for the untouched
    // `color` field look "changed" and write it back, reverting the other
    // device's edit.
    const ws = useWorkspacesStore()
    const wrapper = await mountAt(workspaceId, pinia)

    const original = ws.lookup.get(workspaceId)!
    await ws.update({ ...original, color: '#00ff00' }, original)
    expect(ws.lookup.get(workspaceId)?.color).toBe('#00ff00') // the remote change landed

    await wrapper.find('[data-test="workspace-name-input"]').setValue('Acme Inc')
    await flushPromises()
    await wrapper.find('[data-test="workspace-save"]').trigger('click')
    await flushPromises()

    const repo = await getRepository()
    const saved = (await repo.listWorkspaces()).find((w) => w.id === workspaceId)
    expect(saved?.name).toBe('Acme Inc') // this device's own edit landed
    expect(saved?.color).toBe('#00ff00') // the other device's edit was not reverted
  })

  it('does not revert a remote field across two consecutive saves of different fields', async () => {
    // Same scenario as the matching test in `client/[id]/edit.test.ts`.
    const ws = useWorkspacesStore()
    const wrapper = await mountAt(workspaceId, pinia)

    const original = ws.lookup.get(workspaceId)!
    await ws.update({ ...original, color: '#00ff00' }, original)

    await wrapper.find('[data-test="workspace-name-input"]').setValue('Acme Inc')
    await flushPromises()
    await wrapper.find('[data-test="workspace-save"]').trigger('click')
    await flushPromises()

    await wrapper.find('[data-test="workspace-icon-input"]').setValue('🎯')
    await flushPromises()
    await wrapper.find('[data-test="workspace-save"]').trigger('click')
    await flushPromises()

    const repo = await getRepository()
    const saved = (await repo.listWorkspaces()).find((w) => w.id === workspaceId)
    expect(saved?.name).toBe('Acme Inc') // first save's edit landed
    expect(saved?.icon).toBe('🎯') // second save's edit landed
    expect(saved?.color).toBe('#00ff00') // never reverted, across either save
  })

  it('shows a deleted notice, not the generic not-found one, when the row disappears', async () => {
    const ws = useWorkspacesStore()
    const wrapper = await mountAt(workspaceId, pinia)
    expect(wrapper.find('[data-test="workspace-missing"]').exists()).toBe(false)

    await ws.remove(workspaceId) // simulates a remote (or local) hard delete
    await flushPromises()

    expect(wrapper.find('[data-test="workspace-deleted"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="workspace-missing"]').exists()).toBe(false)
  })

  it('resets the baseline and re-seeds the form when navigating to a different workspace', async () => {
    const repo = await getRepository()
    const other = await repo.createWorkspace({ name: 'Consulting', color: '#0000ff', icon: '🅱️' })
    const wrapper = await mountAt(workspaceId, pinia)
    expect(
      (wrapper.find('[data-test="workspace-name-input"]').element as HTMLInputElement).value,
    ).toBe('Acme')

    await router.push(`/workspace/${other.id}/edit`)
    await flushPromises()

    expect(
      (wrapper.find('[data-test="workspace-name-input"]').element as HTMLInputElement).value,
    ).toBe('Consulting')

    await wrapper.find('[data-test="workspace-name-input"]').setValue('Consulting Inc')
    await wrapper.find('[data-test="workspace-save"]').trigger('click')
    await flushPromises()

    const saved = await repo.listWorkspaces()
    expect(saved.find((w) => w.id === other.id)?.name).toBe('Consulting Inc')
    expect(saved.find((w) => w.id === workspaceId)?.name).toBe('Acme') // untouched
  })

  it('archives the workspace and navigates to the list', async () => {
    const wrapper = await mountAt(workspaceId, pinia)
    await wrapper.find('[data-test="workspace-archive"]').trigger('click')
    await flushPromises()

    const repo = await getRepository()
    expect(await repo.listWorkspaces()).toHaveLength(0) // archived -> gone from active list
    expect(router.currentRoute.value.path).toBe('/settings/workspaces')
  })

  it('shows the not-found state for an unknown id', async () => {
    const wrapper = await mountAt('missing-id', pinia)
    expect(wrapper.find('[data-test="workspace-missing"]').exists()).toBe(true)
  })

  it('permanently deletes an already-archived workspace', async () => {
    const repo = await getRepository()
    await repo.archiveWorkspace(workspaceId)
    const wrapper = await mountAt(workspaceId, pinia)
    await wrapper.find('[data-test="workspace-delete"]').trigger('click')
    await flushPromises()

    expect(await repo.listAllWorkspaces()).toHaveLength(0)
    expect(router.currentRoute.value.path).toBe('/settings/workspaces')
  })
})
