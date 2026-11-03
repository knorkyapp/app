import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { enableAutoUnmount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { i18n } from '@/i18n'
import { useClientsStore } from '@/stores/clients'
import { useProjectsStore } from '@/stores/projects'
import { useWorkspacesStore } from '@/stores/workspaces'
import { useSyncStore } from '@/stores/sync'
import { useViewStore } from '@/stores/view'
import type { Client, Project } from '@/domain/types'
import ContextSwitcher from './ContextSwitcher.vue'
import { mountAttached, pressEscape, settle } from '@/components/ui/dialogTesting'
import { focusedText, openWithKeyboard, page, press } from '@/components/ui/menuTesting'

// A dialog left mounted would still answer Escape and hold the focus.
enableAutoUnmount(afterEach)

const { push } = vi.hoisted(() => ({ push: vi.fn() }))
vi.mock('vue-router', () => ({
  useRouter: () => ({ push }),
  useRoute: () => ({ path: '/' }),
}))

const STAMP = '2026-10-01T00:00:00.000Z'
const ACME = {
  id: 'c1',
  workspaceId: 'w1',
  name: 'Acme',
  color: '#3257e8',
  icon: '',
  hourlyRateCents: null,
  currency: 'EUR',
  lexwareContactId: null,
  sevdeskContactId: null,
  easybillCustomerId: null,
  taxType: 'net',
  taxRatePercentage: 19,
  goals: [],
  archived: false,
  createdAt: STAMP,
  updatedAt: STAMP,
  deletedAt: null,
} as Client
const SITE = {
  id: 'p1',
  workspaceId: 'w1',
  clientId: 'c1',
  name: 'Website',
  color: '#0d9488',
  hourlyRateCents: null,
  archived: false,
  createdAt: STAMP,
  updatedAt: STAMP,
  deletedAt: null,
} as Project

let pinia: ReturnType<typeof createPinia>
beforeEach(() => {
  pinia = createPinia()
  setActivePinia(pinia)
  const clients = useClientsStore()
  clients.items = [ACME]
  clients.lookup = new Map([[ACME.id, ACME]])
  clients.loaded = true
  const projects = useProjectsStore()
  projects.items = [SITE]
  projects.lookup = new Map([[SITE.id, SITE]])
  projects.loaded = true
  useWorkspacesStore().loaded = true
  useViewStore().selectWorkspace('w1')
})
afterEach(() => {
  i18n.global.locale.value = 'en'
})

const mountIt = () => mountAttached(ContextSwitcher, { global: { plugins: [pinia] } })

describe('ContextSwitcher', () => {
  it('asks to pick a project, in German too, before one is picked', () => {
    i18n.global.locale.value = 'de'
    expect(mountIt().find('[data-test="context-label"]').text()).toBe('Projekt wählen')
  })

  it('offers to create one when there is nothing to pick, in German too', async () => {
    useClientsStore().items = []
    useProjectsStore().items = []
    i18n.global.locale.value = 'de'
    const wrapper = mountIt()
    const button = wrapper.find('[data-test="context-label"]')
    expect(button.text()).toBe('Erstellen')

    await button.trigger('click')
    await settle()
    expect(page().find('[data-test="context-new-project"]').exists()).toBe(true)
    expect(page().find('[data-test="context-new-client"]').exists()).toBe(true)
  })

  it('says it is loading, not "pick a client", while the clients are on their way', async () => {
    useClientsStore().items = []
    useProjectsStore().items = []
    useSyncStore().firstSyncWaiting = true // just signed in: the account is downloading
    const wrapper = mountIt()
    const button = wrapper.find('[data-test="context-label"]')
    expect(button.text()).toContain('Loading')
    expect(button.text()).not.toContain('Create')

    await button.trigger('click')
    await settle()
    const list = page().find('[data-test="context-list"]')
    expect(list.find('[data-test="loading-hint"]').exists()).toBe(true)
  })

  it('names only the client once one of its projects is picked', () => {
    const view = useViewStore()
    view.selectClient('c1')
    view.selectProject('p1')
    const button = mountIt().find('[data-test="context-label"]')
    expect(button.text()).toBe('Acme')
    expect(button.text()).not.toContain('Website')
  })

  it('lists each client once, like the sidebar, even beside a project of the same name', async () => {
    const twin = { ...SITE, id: 'p2', name: 'Acme' }
    useProjectsStore().items = [SITE, twin]
    useViewStore().selectClient('c1')
    const wrapper = mountIt()
    await wrapper.find('[data-test="context-toggle"]').trigger('click')
    await settle()

    const rows = page().findAll(
      '[data-test="context-list"] :is([data-test="context-client"], [data-test="context-project"])',
    )
    expect(rows.map((r) => r.text())).toEqual(['Acme'])
    expect(rows[0].attributes('aria-current')).toBe('true')
  })

  it('lists the projects without a client under "Projects", and closes after a pick', async () => {
    const loose = { ...SITE, id: 'p4', name: 'Internal', clientId: null }
    useProjectsStore().items = [SITE, loose]
    useProjectsStore().lookup = new Map([[loose.id, loose]])
    const wrapper = mountIt()
    await wrapper.find('[data-test="context-toggle"]').trigger('click')
    await settle()

    expect(
      page()
        .findAll('[data-test="context-list"] .heading')
        .map((h) => h.text()),
    ).toEqual(['Clients', 'Projects'])
    const project = page().get('[data-test="context-project"]')
    expect(project.text()).toBe('Internal')
    await project.trigger('click')
    await settle()

    expect(useViewStore().selectedLooseProjectId).toBe('p4')
    expect(page().find('[data-test="context-list"]').exists()).toBe(false)
  })

  it("opens the client's reports from the name, without opening the list", async () => {
    push.mockReset()
    const view = useViewStore()
    view.selectClient('c1')
    view.selectProject('p1')
    const wrapper = mountIt()
    const label = wrapper.find('[data-test="context-label"]')
    expect(label.attributes('title')).toBe("Open the client's reports")
    await label.trigger('click')

    expect(push).toHaveBeenCalledWith({ path: '/reports', query: { client: 'c1', project: 'p1' } })
    expect(page().find('[data-test="context-list"]').exists()).toBe(false)
  })

  it('opens the reports of a project without a client from the name', async () => {
    push.mockReset()
    const loose = { ...SITE, id: 'p4', name: 'Internal', clientId: null }
    useProjectsStore().lookup = new Map([[loose.id, loose]])
    useViewStore().selectLooseProject('p4')
    await mountIt().find('[data-test="context-label"]').trigger('click')
    expect(push).toHaveBeenCalledWith({ path: '/reports', query: { project: 'p4' } })
  })

  it('opens the list only from the arrow once something is picked', async () => {
    push.mockReset()
    useViewStore().selectClient('c1')
    const wrapper = mountIt()
    const toggle = wrapper.find('[data-test="context-toggle"]')
    expect(toggle.attributes('aria-expanded')).toBe('false')
    await toggle.trigger('click')
    await settle()

    expect(page().find('[data-test="context-list"]').exists()).toBe(true)
    expect(toggle.attributes('aria-expanded')).toBe('true')
    expect(push).not.toHaveBeenCalled()
  })

  it('opens the list from the name while nothing is picked, as it has nowhere to go', async () => {
    push.mockReset()
    const wrapper = mountIt()
    await wrapper.find('[data-test="context-label"]').trigger('click')
    await settle()
    expect(page().find('[data-test="context-list"]').exists()).toBe(true)
    expect(push).not.toHaveBeenCalled()
  })

  it('closes on Escape, back on its arrow', async () => {
    const wrapper = mountIt()
    const toggle = wrapper.get('[data-test="context-toggle"]').element
    await openWithKeyboard(toggle)
    pressEscape(document.activeElement!)
    await settle()
    expect(page().find('[data-test="context-list"]').exists()).toBe(false)
    expect(document.activeElement).toBe(toggle)
  })

  it('walks clients, projects and the two adds with the arrow keys, past the headings', async () => {
    const loose = { ...SITE, id: 'p4', name: 'Internal', clientId: null }
    useProjectsStore().items = [SITE, loose]
    const wrapper = mountIt()
    await openWithKeyboard(wrapper.get('[data-test="context-toggle"]').element)

    expect(focusedText()).toBe('Acme')
    press('ArrowDown')
    expect(focusedText()).toBe('Internal')
    press('ArrowDown')
    expect(focusedText()).toBe('New project')
    press('ArrowDown')
    expect(focusedText()).toBe('New client')
  })

  it('gives the new project dialog the focus, and the arrow back after it', async () => {
    const wrapper = mountIt()
    const toggle = wrapper.get('[data-test="context-toggle"]').element
    await openWithKeyboard(toggle)
    press('End')
    press('ArrowUp')
    expect(focusedText()).toBe('New project')
    press('Enter')
    await settle()

    const name = wrapper.get('[data-test="project-name-input"]').element
    expect(page().find('[data-test="context-list"]').exists()).toBe(false)
    expect(document.activeElement).toBe(name)

    pressEscape(name)
    await settle()
    expect(wrapper.find('[data-test="project-name-input"]').exists()).toBe(false)
    expect(document.activeElement).toBe(toggle)
  })

  it('offers a new project and a new client, even with nothing to list yet', async () => {
    push.mockReset()
    useClientsStore().items = []
    useProjectsStore().items = []
    const wrapper = mountIt()
    await wrapper.find('[data-test="context-toggle"]').trigger('click')
    await settle()
    expect(page().get('[data-test="context-new-project"]').text()).toBe('New project')
    await page().get('[data-test="context-new-client"]').trigger('click')
    await settle()

    expect(push).toHaveBeenCalledWith('/clients/new')
    expect(page().find('[data-test="context-list"]').exists()).toBe(false)
  })

  it('creates a project without a client and opens it', async () => {
    const loose = { ...SITE, id: 'p9', name: 'Garden', clientId: null }
    const projects = useProjectsStore()
    const create = vi.spyOn(projects, 'create').mockImplementation(async () => {
      projects.items = [...projects.items, loose] // what create() refreshes; lookup waits for loadAll()
      return loose
    })
    const wrapper = mountIt()
    await wrapper.find('[data-test="context-toggle"]').trigger('click')
    await settle()
    await page().get('[data-test="context-new-project"]').trigger('click')
    await settle()
    await wrapper.find('[data-test="project-name-input"]').setValue('Garden')
    await wrapper.find('[data-test="project-create"]').trigger('click')
    await new Promise((r) => setTimeout(r))

    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'Garden', clientId: null, workspaceId: 'w1' }),
    )
    expect(useViewStore().selectedLooseProjectId).toBe('p9')
    expect(wrapper.find('[data-test="context-label"]').text()).toBe('Garden')
  })
})
