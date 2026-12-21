import { describe, it, expect, beforeEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import { i18n } from '@/i18n'
import { useViewStore } from '@/stores/view'
import { useProjectsStore } from '@/stores/projects'
import { useClientsStore } from '@/stores/clients'
import type { Client, Project } from '@/domain/types'
import type { DashboardStats } from '@/utils/clientStats'
import ClientMenu from './ClientMenu.vue'
import ProjectMenu from './ProjectMenu.vue'
import TasksScopeBar from './TasksScopeBar.vue'

const STAMP = '2026-01-01T00:00:00.000Z'
function project(id: string, name: string, clientId: string | null = 'c1'): Project {
  return {
    id,
    workspaceId: 'w1',
    clientId,
    name,
    color: '#00ff00',
    hourlyRateCents: null,
    archived: false,
    defaultTaskType: 'work',
    deletedAt: null,
    createdAt: STAMP,
    updatedAt: STAMP,
  }
}

function mountBar(projects: Project[]) {
  const pinia = createPinia()
  setActivePinia(pinia)
  useClientsStore().items = [{ id: 'c1', name: 'Müller' } as unknown as Client]
  const store = useProjectsStore()
  store.items = projects
  store.lookup = new Map(projects.map((p) => [p.id, p]))
  const view = useViewStore()
  view.selectClient('c1')
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/', component: {} }],
  })
  const wrapper = mount(TasksScopeBar, {
    props: { stats: {} as DashboardStats },
    global: { plugins: [pinia, i18n, router], stubs: { StatsBar: true } },
  })
  return { wrapper, view }
}

describe('TasksScopeBar: the client and project menus', () => {
  beforeEach(() => setActivePinia(createPinia()))

  it('shows the client menu, not a pencil', () => {
    const { wrapper } = mountBar([project('p1', 'Website')])
    expect(wrapper.find('[data-test="client-menu"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="client-settings"]').exists()).toBe(false)
    expect(wrapper.find('.lucide-pencil').exists()).toBe(false)
  })

  it('names no project beside the client', async () => {
    const { wrapper, view } = mountBar([project('p1', 'Website'), project('p2', 'Garden')])
    view.selectProject('p1')
    await wrapper.vm.$nextTick()
    expect(wrapper.find('[data-test^="edit-project-"]').exists()).toBe(false)
    expect(wrapper.find('.crumb').exists()).toBe(false)
    expect(wrapper.findComponent(ProjectMenu).exists()).toBe(false)
  })

  it('a project without a client gets the project menu', async () => {
    const loose = project('p9', 'Garden', null)
    const { wrapper, view } = mountBar([loose])
    view.selectLooseProject('p9')
    await wrapper.vm.$nextTick()
    const menu = wrapper.findComponent(ProjectMenu)
    expect(menu.exists()).toBe(true)
    expect(wrapper.find('[data-test="project-menu-p9"]').exists()).toBe(true)
    menu.vm.$emit('edit', loose)
    menu.vm.$emit('add-task', 'p9')
    expect(wrapper.emitted('edit-project')).toEqual([[loose]])
    expect(wrapper.emitted('add-task')).toEqual([['p9']])
  })

  it("passes the client menu's new project on", () => {
    const { wrapper } = mountBar([project('p1', 'Website')])
    wrapper.findComponent(ClientMenu).vm.$emit('new-project')
    expect(wrapper.emitted('new-project')).toHaveLength(1)
  })
})
