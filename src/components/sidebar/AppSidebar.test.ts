import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createRouter, createMemoryHistory } from 'vue-router'
import { useUiStore } from '@/stores/ui'
import { useSidebarWidth } from '@/composables/useSidebarWidth'
import { __resetIsPhone, PHONE_MAX_WIDTH } from '@/composables/useIsPhone'
import { useWorkspacesStore } from '@/stores/workspaces'
import { useClientsStore } from '@/stores/clients'
import { useProjectsStore } from '@/stores/projects'
import { useViewStore } from '@/stores/view'
import { useAccountStore } from '@/stores/account'
import { useSettingsStore } from '@/stores/settings'
import type { Project, Workspace } from '@/domain/types'
import AppSidebar from './AppSidebar.vue'
import SidebarWorkspace from './SidebarWorkspace.vue'

// The phone layout: the sidebar is a panel over the content.
function phoneScreen() {
  const answer = (query: string) => ({
    matches: query === `(max-width: ${PHONE_MAX_WIDTH}px)`,
    addEventListener: () => {},
    removeEventListener: () => {},
  })
  vi.stubGlobal('matchMedia', vi.fn(answer))
}

const stub = { template: '<div />' }
async function mountSidebar(attachTo?: HTMLElement) {
  const pinia = createPinia()
  setActivePinia(pinia)
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', component: stub },
      { path: '/reports', component: stub },
      { path: '/notes', component: stub },
      { path: '/workspaces/new', component: stub },
      { path: '/clients/new', component: stub },
    ],
  })
  await router.push('/')
  await router.isReady() // the first navigation would close the panel
  const { drag } = useSidebarWidth()
  const wrapper = mount(AppSidebar, {
    props: { width: 240, drag },
    global: { plugins: [pinia, router] },
    attachTo,
  })
  return { wrapper, ui: useUiStore() }
}

const popped = () =>
  new Promise<void>((r) => window.addEventListener('popstate', () => r(), { once: true }))

describe('AppSidebar on a phone', () => {
  beforeEach(() => {
    __resetIsPhone()
    phoneScreen()
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    __resetIsPhone()
  })

  it('closes on Back instead of leaving the page under it', async () => {
    const { wrapper, ui } = await mountSidebar()
    ui.openDrawer()
    await flushPromises()
    expect(wrapper.find('[data-test="sidebar-backdrop"]').exists()).toBe(true)

    const wait = popped()
    window.history.back()
    await wait
    await flushPromises()

    expect(ui.drawerOpen).toBe(false)
    expect(wrapper.find('[data-test="sidebar-backdrop"]').exists()).toBe(false)
  })

  it('takes its Back entry out when closed with the backdrop', async () => {
    const { wrapper, ui } = await mountSidebar()
    ui.openDrawer()
    await flushPromises()
    const back = vi.spyOn(window.history, 'back')
    await wrapper.find('[data-test="sidebar-backdrop"]').trigger('click')
    await flushPromises()
    await new Promise((r) => setTimeout(r, 0)) // the entry goes a moment later
    expect(back).toHaveBeenCalledTimes(1)
    back.mockRestore()
  })

  it('closes for "Add project", so the dialog is what the user sees and types in', async () => {
    const host = document.body.appendChild(document.createElement('div'))
    const { wrapper, ui } = await mountSidebar(host)
    const ws = { id: 'w1', name: 'Studio', color: '#333333', archived: false } as Workspace
    const workspaces = useWorkspacesStore()
    workspaces.items = [ws]
    workspaces.allItems = [ws]
    workspaces.loaded = true
    useClientsStore().loaded = true
    useProjectsStore().loaded = true
    ui.openDrawer()
    await flushPromises()

    wrapper.findComponent(SidebarWorkspace).vm.$emit('add-project')
    await flushPromises()

    expect(ui.drawerOpen).toBe(false)
    const input = document.body.querySelector('[data-test="project-name-input"]')
    expect(input).not.toBeNull()
    expect(document.activeElement).toBe(input)
    wrapper.unmount()
    host.remove()
  })
})

describe('AppSidebar workspace hint', () => {
  const STAMP = '2026-10-01T00:00:00.000Z'
  const ws = { id: 'w1', name: 'Studio', color: '#333333', archived: false } as Workspace

  async function withProjects(list: Project[], attachTo?: HTMLElement) {
    const { wrapper } = await mountSidebar(attachTo)
    const workspaces = useWorkspacesStore()
    workspaces.items = [ws]
    workspaces.allItems = [ws]
    workspaces.loaded = true
    useClientsStore().loaded = true
    const projects = useProjectsStore()
    projects.items = list
    projects.loaded = true
    await flushPromises()
    return wrapper
  }

  it('holds its place until workspaces, clients and projects are all read', async () => {
    const { wrapper } = await mountSidebar()
    const workspaces = useWorkspacesStore()
    workspaces.items = [ws]
    workspaces.allItems = [ws]
    workspaces.loaded = true
    const clients = useClientsStore()
    clients.items = [{ id: 'c1', name: 'Acme', color: '#ff0000', workspaceId: 'w1' } as never]
    clients.loaded = true
    await flushPromises()

    // the projects are not read yet: no list that grows row by row
    expect(wrapper.find('[data-test="skeleton"]').exists()).toBe(true)
    expect(wrapper.text()).not.toContain('Acme')

    useProjectsStore().loaded = true
    await flushPromises()
    expect(wrapper.find('[data-test="skeleton"]').exists()).toBe(false)
    expect(wrapper.text()).toContain('Acme')
  })

  it('says a workspace is empty only when it has neither clients nor projects', async () => {
    expect((await withProjects([])).text()).toContain('No projects or clients here yet.')
  })

  it('offers a project and a client right where it says the workspace is empty', async () => {
    const host = document.body.appendChild(document.createElement('div'))
    const wrapper = await withProjects([], host)
    const hint = wrapper.find('[data-test="workspace-empty-w1"]')
    expect(hint.find('[data-test="empty-add-project-w1"]').text()).toBe('Project')
    expect(hint.find('[data-test="empty-add-client-w1"]').text()).toBe('Client')

    await hint.find('[data-test="empty-add-project-w1"]').trigger('click')
    await flushPromises()
    expect(document.body.querySelector('[data-test="project-name-input"]')).not.toBeNull()

    await hint.find('[data-test="empty-add-client-w1"]').trigger('click')
    await flushPromises()
    expect(wrapper.vm.$router.currentRoute.value.path).toBe('/clients/new')
    wrapper.unmount()
    host.remove()
  })

  it('folds and unfolds a workspace with a click on its name, and selects it', async () => {
    const wrapper = await withProjects([])
    const head = wrapper.find('[data-test="workspace-link-w1"]')
    expect(head.attributes('aria-expanded')).toBe('true')

    await head.trigger('click')
    expect(head.attributes('aria-expanded')).toBe('false')
    expect(wrapper.text()).not.toContain('No projects or clients here yet.')
    expect(useViewStore().selectedWorkspaceId).toBe('w1')

    await head.trigger('click')
    expect(head.attributes('aria-expanded')).toBe('true')
    expect(wrapper.text()).toContain('No projects or clients here yet.')
  })

  it('sidebar_workspace_is_a_button', async () => {
    const wrapper = await withProjects([])
    const head = wrapper.find('[data-test="workspace-link-w1"]')
    expect(head.element.tagName).toBe('BUTTON')
    expect(head.attributes('type')).toBe('button')
    expect(head.attributes('role')).toBeUndefined()
  })

  it('lists a project without a client instead of calling the workspace empty', async () => {
    const garden = {
      id: 'p1',
      workspaceId: 'w1',
      clientId: null,
      name: 'Garden',
      color: '#00ff00',
      hourlyRateCents: null,
      archived: false,
      createdAt: STAMP,
      updatedAt: STAMP,
      deletedAt: null,
    } as Project
    const wrapper = await withProjects([garden])
    expect(wrapper.text()).toContain('Garden')
    expect(wrapper.text()).not.toContain('No projects or clients here yet.')
  })

  it('links to My Day with a sun icon, first', async () => {
    const { wrapper } = await mountSidebar()
    const link = wrapper.find('a.navlink')
    expect(link.attributes('href')).toBe('/my-day')
    expect(link.text()).toBe('My Day')
    expect(link.find('svg').classes()).toContain('lucide-sun')
  })

  it('drops the links to My Day and the dashboard once they are hidden', async () => {
    const { wrapper } = await mountSidebar()
    await vi.waitFor(() => expect(useAccountStore().loaded).toBe(true))
    await flushPromises() // the sidebar has read who is signed in: nobody
    // no plan answer limits nothing, so signing in is all the dashboard needs
    useAccountStore().account = { subject: 'u1', email: null, name: null } as never
    await flushPromises()
    const links = () => wrapper.findAll('a.navlink').map((a) => a.attributes('href'))
    expect(links()).toEqual(['/my-day', '/reports', '/dashboard'])

    useSettingsStore().showMyDay = false
    await flushPromises()
    expect(links()).toEqual(['/reports', '/dashboard'])

    useSettingsStore().showDashboard = false
    await flushPromises()
    expect(links()).toEqual(['/reports'])
  })

  it('has no Notes link: notes open from the right rail', async () => {
    const { wrapper } = await mountSidebar()
    expect(wrapper.find('a.navlink[href="/notes"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="nav-notes"]').exists()).toBe(false)
  })

  it('links to Reports with a bar-chart icon', async () => {
    const { wrapper } = await mountSidebar()
    const link = wrapper.find('a.navlink[href="/reports"]')
    expect(link.attributes('href')).toBe('/reports')
    expect(link.text()).toBe('Reports')
    expect(link.find('svg').classes()).toContain('lucide-chart-column')
  })

  it('has no "+" for a new workspace next to Reports any more', async () => {
    const wrapper = await withProjects([])
    expect(wrapper.find('nav').findAll('button')).toHaveLength(0)
  })

  it('offers a new workspace where there is none at all', async () => {
    const { wrapper } = await mountSidebar()
    const workspaces = useWorkspacesStore()
    workspaces.items = []
    workspaces.allItems = []
    workspaces.loaded = true
    useClientsStore().loaded = true
    useProjectsStore().loaded = true
    await flushPromises()
    const link = wrapper.find('[data-test="sidebar-new-workspace"]')
    expect(link.text()).toBe('New workspace')
    await link.trigger('click')
    await flushPromises()
    expect(wrapper.vm.$router.currentRoute.value.path).toBe('/workspaces/new')
  })
})
