import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { i18n } from '@/i18n'
import { useClientsStore } from '@/stores/clients'
import { useProjectsStore } from '@/stores/projects'
import { useWorkspacesStore } from '@/stores/workspaces'
import { useSyncStore } from '@/stores/sync'
import { useViewStore } from '@/stores/view'
import type { Client, Project } from '@/domain/types'
import ContextSwitcher from './ContextSwitcher.vue'

vi.mock('vue-router', () => ({
  useRouter: () => ({ push: vi.fn() }),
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

const mountIt = () => mount(ContextSwitcher, { global: { plugins: [pinia] } })

describe('ContextSwitcher', () => {
  it('asks to pick a client, in German too, before one is picked', () => {
    i18n.global.locale.value = 'de'
    expect(mountIt().find('[data-test="context-switcher"]').text()).toContain('Kunde wählen')
  })

  it('says it is loading, not "pick a client", while the clients are on their way', async () => {
    useClientsStore().items = []
    useProjectsStore().items = []
    useSyncStore().firstSyncWaiting = true // just signed in: the account is downloading
    const wrapper = mountIt()
    const button = wrapper.find('[data-test="context-switcher"]')
    expect(button.text()).toContain('Loading')
    expect(button.text()).not.toContain('Choose a client')

    await button.trigger('click')
    const list = wrapper.find('[data-test="context-list"]')
    expect(list.find('[data-test="loading-hint"]').exists()).toBe(true)
    expect(list.text()).not.toContain('Use + to add a workspace')
  })

  it('shows owner / name once a project is picked', () => {
    const view = useViewStore()
    view.selectClient('c1')
    view.selectProject('p1')
    const button = mountIt().find('[data-test="context-switcher"]')
    expect(button.find('.owner').text()).toBe('Acme')
    expect(button.find('.name').text()).toBe('Website')
  })

  it('lists clients and projects, marks the current one, and closes after a pick', async () => {
    useViewStore().selectClient('c1')
    const wrapper = mountIt()
    await wrapper.find('[data-test="context-switcher"]').trigger('click')

    const client = wrapper.find('[data-test="context-client"]')
    expect(client.text()).toContain('Acme')
    expect(client.attributes('aria-current')).toBe('true')

    await wrapper.find('[data-test="context-project"]').trigger('click')

    expect(useViewStore().selectedProjectId).toBe('p1')
    expect(wrapper.find('[data-test="context-list"]').exists()).toBe(false)
  })

  it('closes on Escape', async () => {
    const wrapper = mountIt()
    await wrapper.find('[data-test="context-switcher"]').trigger('click')
    await wrapper.find('[data-test="context-list"]').trigger('keydown', { key: 'Escape' })
    expect(wrapper.find('[data-test="context-list"]').exists()).toBe(false)
  })
})
