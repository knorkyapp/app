import { describe, it, expect, afterEach, vi } from 'vitest'
import { enableAutoUnmount, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createRouter, createMemoryHistory } from 'vue-router'
import { i18n } from '@/i18n'
import type { Project } from '@/domain/types'
import { useProjectsStore } from '@/stores/projects'
import { useViewStore } from '@/stores/view'
import { mountAttached, settle } from '@/components/ui/dialogTesting'
import { page } from '@/components/ui/menuTesting'
import NewNoteModal from '@/components/notes/NewNoteModal.vue'
import ProjectMenu from './ProjectMenu.vue'

// A menu left mounted would still hold the page's pointer events and focus.
enableAutoUnmount(afterEach)

const STAMP = '2026-01-01T00:00:00.000Z'
function project(clientId: string | null): Project {
  return {
    id: 'p1',
    workspaceId: 'w1',
    clientId,
    name: 'Social Media',
    color: '#00aa55',
    hourlyRateCents: null,
    archived: false,
    defaultTaskType: 'work',
    deletedAt: null,
    createdAt: STAMP,
    updatedAt: STAMP,
  }
}

async function mountMenu(p = project('c1')) {
  const pinia = createPinia()
  setActivePinia(pinia)
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', component: { template: '<div />' } },
      { path: '/reports', component: { template: '<div />' } },
      { path: '/project/:id/edit', component: { template: '<div />' } },
      { path: '/notes/:id', component: { template: '<div />' } },
    ],
  })
  await router.push('/')
  const projects = useProjectsStore()
  const view = useViewStore()
  const archive = vi.spyOn(projects, 'archive').mockResolvedValue(undefined)
  const wrapper = mountAttached(ProjectMenu, {
    props: { project: p },
    global: { plugins: [pinia, router, i18n], stubs: { NewNoteModal: true } },
  })
  return { wrapper, router, view, archive, p }
}

async function pick(wrapper: Awaited<ReturnType<typeof mountMenu>>['wrapper'], item: string) {
  await wrapper.get('[data-test="project-menu-p1"]').trigger('click')
  await settle()
  await page().get(`[data-test="project-menu-${item}"]`).trigger('click')
  await settle()
  await flushPromises()
}

describe('ProjectMenu', () => {
  it('asks the page to rename the project', async () => {
    const { wrapper, p } = await mountMenu()
    await pick(wrapper, 'rename')
    expect(wrapper.emitted('edit')?.[0]).toEqual([p])
  })

  it("opens the project's settings page", async () => {
    const { wrapper, router } = await mountMenu()
    await pick(wrapper, 'settings')
    expect(router.currentRoute.value.path).toBe('/project/p1/edit')
  })

  it('names its first items Rename and Project settings', async () => {
    const { wrapper } = await mountMenu()
    await wrapper.get('[data-test="project-menu-p1"]').trigger('click')
    await settle()
    expect(page().get('[data-test="project-menu-rename"]').text()).toBe('Rename')
    expect(page().get('[data-test="project-menu-settings"]').text()).toBe('Project settings')
  })

  it('asks the page for a new task in it', async () => {
    const { wrapper } = await mountMenu()
    await pick(wrapper, 'new-task')
    expect(wrapper.emitted('add-task')?.[0]).toEqual(['p1'])
  })

  it('opens the new-note dialog for this project', async () => {
    const { wrapper, router } = await mountMenu()
    expect(wrapper.findComponent(NewNoteModal).exists()).toBe(false)
    await pick(wrapper, 'new-note')
    const modal = wrapper.findComponent(NewNoteModal)
    expect(modal.props('presetProjectId')).toBe('p1')
    expect(modal.props('presetClientId')).toBe('c1')
    modal.vm.$emit('created', 'n1')
    await flushPromises()
    expect(router.currentRoute.value.path).toBe('/notes/n1')
    expect(wrapper.findComponent(NewNoteModal).exists()).toBe(false)
  })

  it("opens the project's reports", async () => {
    const { wrapper, router } = await mountMenu()
    await pick(wrapper, 'reports')
    expect(router.currentRoute.value.path).toBe('/reports')
    expect(router.currentRoute.value.query).toEqual({ client: 'c1', project: 'p1' })
  })

  it('archiving the picked project falls back to all', async () => {
    const { wrapper, view, archive } = await mountMenu()
    view.selectClient('c1')
    view.selectProject('p1')
    await pick(wrapper, 'archive')
    expect(archive).not.toHaveBeenCalled()
    await page().get('[data-test="confirm-ok"]').trigger('click')
    await flushPromises()
    expect(archive).toHaveBeenCalledWith('p1')
    expect(view.selectedProjectId).toBe('all')
  })

  it('archiving the open project without a client leaves it', async () => {
    const { wrapper, view } = await mountMenu(project(null))
    view.selectLooseProject('p1')
    await pick(wrapper, 'archive')
    await page().get('[data-test="confirm-ok"]').trigger('click')
    await flushPromises()
    expect(view.selectedLooseProjectId).toBeNull()
  })

  // the dialog goes with the project: closed first, it would hand the focus
  // back to this button just before the archive takes the button away
  it('keeps the confirmation open until the archive is done', async () => {
    const { wrapper, archive } = await mountMenu()
    let finish = () => {}
    archive.mockImplementation(() => new Promise<void>((resolve) => (finish = resolve)))
    await pick(wrapper, 'archive')
    await page().get('[data-test="confirm-ok"]').trigger('click')
    await flushPromises()
    expect(page().find('[data-test="confirm-dialog"]').exists()).toBe(true)
    finish()
    await flushPromises()
    expect(page().find('[data-test="confirm-dialog"]').exists()).toBe(false)
  })

  it('cancelling the confirmation archives nothing', async () => {
    const { wrapper, view, archive } = await mountMenu()
    view.selectClient('c1')
    view.selectProject('p1')
    await pick(wrapper, 'archive')
    await page().get('[data-test="confirm-cancel"]').trigger('click')
    await flushPromises()
    expect(archive).not.toHaveBeenCalled()
    expect(view.selectedProjectId).toBe('p1')
  })
})
