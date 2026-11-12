import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia, type Pinia } from 'pinia'
import { createRouter, createMemoryHistory, type Router } from 'vue-router'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import { __setRepository, getRepository } from '@/storage'
import { useBreadcrumbsStore } from '@/stores/breadcrumbs'
import { useProjectsStore } from '@/stores/projects'
import { useViewStore } from '@/stores/view'
import EditProject from './edit.vue'

const router: Router = createRouter({
  history: createMemoryHistory(),
  routes: [
    { path: '/', component: { template: '<div />' } },
    { path: '/project/:id/edit', component: EditProject },
  ],
})

async function mountAt(id: string, pinia: Pinia) {
  await router.push(`/project/${id}/edit`)
  await router.isReady()
  const wrapper = mount(EditProject, { global: { plugins: [pinia, router] } })
  await flushPromises()
  return wrapper
}

describe('Edit project page', () => {
  let pinia: Pinia
  let projectId: string

  beforeEach(async () => {
    pinia = createPinia()
    setActivePinia(pinia)
    __setRepository(createMemoryAdapter())
    const repo = await getRepository()
    const p = await repo.createProject({
      name: 'Website',
      color: '#3257e8',
      clientId: null,
      workspaceId: 'w1',
      hourlyRateCents: 9000,
    })
    projectId = p.id
  })
  afterEach(() => __setRepository(null))

  it('prefills the form and shows breadcrumbs', async () => {
    const wrapper = await mountAt(projectId, pinia)
    expect(useBreadcrumbsStore().items.map((c) => c.label)).toContain('Website')
    expect(
      (wrapper.find('[data-test="project-name-input"]').element as HTMLInputElement).value,
    ).toBe('Website')
    expect(
      (wrapper.find('[data-test="project-rate-input"]').element as HTMLInputElement).value,
    ).toBe('90')
  })

  it('adds a task field that belongs to this project alone', async () => {
    const wrapper = await mountAt(projectId, pinia)
    const card = wrapper.find('[data-test="project-fields"]')
    expect(card.text()).toContain('only this project')
    await card.find('[data-test="field-add-label"]').setValue('Guest')
    await card.find('[data-test="field-add"]').trigger('click')
    await flushPromises()
    const [field] = await (await getRepository()).listAllTaskFields()
    expect(field).toMatchObject({
      label: 'Guest',
      workspaceId: 'w1',
      projectId,
      clientId: null,
    })
    const label = wrapper.find('[data-test="project-fields"] [data-test="field-label"]')
    expect((label.element as HTMLInputElement).value).toBe('Guest')
  })

  it('save is disabled until a field changes', async () => {
    const wrapper = await mountAt(projectId, pinia)
    const save = wrapper.find('[data-test="project-save"]')
    expect((save.element as HTMLButtonElement).disabled).toBe(true)
    await wrapper.find('[data-test="project-name-input"]').setValue('Website v2')
    expect((save.element as HTMLButtonElement).disabled).toBe(false)
  })

  it('persists name, color and rate', async () => {
    const wrapper = await mountAt(projectId, pinia)
    await wrapper.find('[data-test="project-name-input"]').setValue('Website v2')
    await wrapper.find('[data-test="color-#d23b3b"]').trigger('click')
    await wrapper.find('[data-test="project-rate-input"]').setValue('120.50')
    await wrapper.find('[data-test="project-save"]').trigger('click')
    await flushPromises()

    const repo = await getRepository()
    const saved = (await repo.listProjects()).find((p) => p.id === projectId)
    expect(saved).toMatchObject({
      name: 'Website v2',
      color: '#d23b3b',
      hourlyRateCents: 12050,
    })
    expect(wrapper.find('[data-test="saved-flag"]').exists()).toBe(true)
  })

  it('does not revert a field another device changed while this page was open', async () => {
    // Same scenario as the matching test in `client/[id]/edit.test.ts`:
    // `project.value` is live, and a sync reload replaces it with another
    // device's change.
    // Diffing `save()` against that live row instead of the snapshot this
    // page loaded would make the form's own stale value for the untouched
    // `hourlyRateCents` field look "changed" and write it back, reverting
    // the other device's edit.
    const projects = useProjectsStore()
    const wrapper = await mountAt(projectId, pinia)

    const original = projects.lookup.get(projectId)!
    await projects.update({ ...original, hourlyRateCents: 15000 }, original)
    await projects.loadAll() // `update()` alone does not refresh `lookup`
    expect(projects.lookup.get(projectId)?.hourlyRateCents).toBe(15000) // the remote change landed

    await wrapper.find('[data-test="project-name-input"]').setValue('Website v2')
    await wrapper.find('[data-test="project-save"]').trigger('click')
    await flushPromises()

    const repo = await getRepository()
    const saved = (await repo.listProjects()).find((p) => p.id === projectId)
    expect(saved?.name).toBe('Website v2') // this device's own edit landed
    expect(saved?.hourlyRateCents).toBe(15000) // the other device's edit was not reverted
  })

  it('does not revert a remote field across two consecutive saves of different fields', async () => {
    // Same scenario as the matching test in `client/[id]/edit.test.ts`.
    const projects = useProjectsStore()
    const wrapper = await mountAt(projectId, pinia)

    const original = projects.lookup.get(projectId)!
    await projects.update({ ...original, color: '#00ff00' }, original)
    await projects.loadAll()

    await wrapper.find('[data-test="project-name-input"]').setValue('Website v2')
    await wrapper.find('[data-test="project-save"]').trigger('click')
    await flushPromises()

    await wrapper.find('[data-test="project-rate-input"]').setValue('120.50')
    await flushPromises()
    await wrapper.find('[data-test="project-save"]').trigger('click')
    await flushPromises()

    const repo = await getRepository()
    const saved = (await repo.listProjects()).find((p) => p.id === projectId)
    expect(saved?.name).toBe('Website v2') // first save's edit landed
    expect(saved?.hourlyRateCents).toBe(12050) // second save's edit landed
    expect(saved?.color).toBe('#00ff00') // never reverted, across either save
  })

  it('shows a deleted notice, not the generic not-found one, when the row disappears', async () => {
    // Projects have no direct delete action; a real disappearance comes from
    // a cascade (its workspace being deleted), the same shape a remote
    // device's delete would take once synced.
    const repo = await getRepository()
    const projects = useProjectsStore()
    const workspace = await repo.createWorkspace({ name: 'Temp', color: '#123456' })
    const doomed = await repo.createProject({
      name: 'Doomed',
      color: '#111111',
      clientId: null,
      workspaceId: workspace.id,
    })
    const wrapper = await mountAt(doomed.id, pinia)
    expect(wrapper.find('[data-test="project-missing"]').exists()).toBe(false)

    await repo.deleteWorkspace(workspace.id) // cascades to soft-delete the project
    await Promise.all([projects.load(), projects.loadAll()])
    await flushPromises()

    expect(wrapper.find('[data-test="project-deleted"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="project-missing"]').exists()).toBe(false)
  })

  it('resets the baseline and re-seeds the form when navigating to a different project', async () => {
    const repo = await getRepository()
    const other = await repo.createProject({
      name: 'Mobile app',
      color: '#0000ff',
      clientId: null,
      workspaceId: 'w1',
    })
    const wrapper = await mountAt(projectId, pinia)
    expect(
      (wrapper.find('[data-test="project-name-input"]').element as HTMLInputElement).value,
    ).toBe('Website')

    await router.push(`/project/${other.id}/edit`)
    await flushPromises()

    expect(
      (wrapper.find('[data-test="project-name-input"]').element as HTMLInputElement).value,
    ).toBe('Mobile app')

    await wrapper.find('[data-test="project-name-input"]').setValue('Mobile app v2')
    await wrapper.find('[data-test="project-save"]').trigger('click')
    await flushPromises()

    const saved = await repo.listProjects()
    expect(saved.find((p) => p.id === other.id)?.name).toBe('Mobile app v2')
    expect(saved.find((p) => p.id === projectId)?.name).toBe('Website') // untouched
  })

  it('clears the rate when the field is emptied', async () => {
    const wrapper = await mountAt(projectId, pinia)
    await wrapper.find('[data-test="project-rate-input"]').setValue('')
    await wrapper.find('[data-test="project-save"]').trigger('click')
    await flushPromises()

    const repo = await getRepository()
    const saved = (await repo.listProjects()).find((p) => p.id === projectId)
    expect(saved?.hourlyRateCents).toBeNull()
  })

  it('archives the project, clears its selection and leaves the page', async () => {
    const view = useViewStore()
    view.selectLooseProject(projectId)
    const wrapper = await mountAt(projectId, pinia)
    await wrapper.find('[data-test="project-archive"]').trigger('click')
    await flushPromises()

    expect(useProjectsStore().items.some((p) => p.id === projectId)).toBe(false)
    expect(view.selectedLooseProjectId).toBeNull()
    expect(router.currentRoute.value.path).toBe('/')
  })

  it('shows a not-found notice for an unknown id', async () => {
    const wrapper = await mountAt('nope', pinia)
    expect(wrapper.find('[data-test="project-missing"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="project-name-input"]').exists()).toBe(false)
  })
})
