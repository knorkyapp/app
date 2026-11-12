// @vitest-environment node
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useClientsStore } from '@/stores/clients'
import { useProjectsStore } from '@/stores/projects'
import { useViewStore } from '@/stores/view'
import type { Client, Project } from '@/domain/types'
import { useContextSwitcher } from './useContextSwitcher'

const push = vi.fn()
vi.mock('vue-router', () => ({
  useRouter: () => ({ push }),
  useRoute: () => ({ path: '/' }),
}))

const STAMP = '2026-10-01T00:00:00.000Z'
function client(id: string, name: string, workspaceId = 'w1'): Client {
  return {
    id,
    workspaceId,
    name,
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
  }
}
function project(id: string, name: string, clientId: string | null, workspaceId = 'w1'): Project {
  return {
    id,
    workspaceId,
    clientId,
    name,
    color: '#0d9488',
    hourlyRateCents: null,
    defaultTaskType: 'timed',
    archived: false,
    createdAt: STAMP,
    updatedAt: STAMP,
    deletedAt: null,
  }
}

beforeEach(() => {
  setActivePinia(createPinia())
  push.mockReset()
  const clients = useClientsStore()
  clients.items = [
    client('c1', 'Müller GmbH'),
    client('c2', 'Stadtwerke'),
    client('c9', 'Other', 'w2'),
  ]
  clients.lookup = new Map(clients.items.map((c) => [c.id, c]))
  const projects = useProjectsStore()
  projects.items = [
    project('p1', 'Website', 'c1'),
    project('p2', 'Shop', 'c1'),
    project('p3', 'Portal', 'c2'),
    project('p4', 'Internal', null),
    project('p9', 'Elsewhere', 'c9', 'w2'),
  ]
  projects.lookup = new Map(projects.items.map((p) => [p.id, p]))
})

describe('useContextSwitcher', () => {
  it('names the client alone while all its projects are shown', () => {
    useViewStore().selectClient('c1')
    expect(useContextSwitcher().label.value).toBe('Müller GmbH')
  })

  it('still names only the client once one of its projects is picked', () => {
    const view = useViewStore()
    view.selectClient('c1')
    view.selectProject('p2')
    expect(useContextSwitcher().label.value).toBe('Müller GmbH')
  })

  it('names a project without a client on its own', () => {
    useViewStore().selectLooseProject('p4')
    expect(useContextSwitcher().label.value).toBe('Internal')
  })

  it('has no label before anything is picked', () => {
    expect(useContextSwitcher().label.value).toBeNull()
  })

  it("lists what the sidebar lists: the workspace's clients, then the projects without one", () => {
    const view = useViewStore()
    view.selectWorkspace('w1')
    const s = useContextSwitcher()
    expect(s.clients.value.map((c) => c.name)).toEqual(['Müller GmbH', 'Stadtwerke'])
    // a client's own projects are not listed — the pills under the bar pick them
    expect(s.looseProjects.value.map((p) => p.name)).toEqual(['Internal'])
  })

  it('lists a client once even when a project of it carries its name', () => {
    const projects = useProjectsStore()
    projects.items = [project('p5', 'Müller GmbH', 'c1')]
    useViewStore().selectWorkspace('w1')
    const names = useContextSwitcher().clients.value.map((c) => c.name)
    expect(names.filter((n) => n === 'Müller GmbH')).toHaveLength(1)
  })

  it('picks a client with all its projects, and opens the tasks page', () => {
    const switcher = useContextSwitcher()
    switcher.pickClient('c2')
    const view = useViewStore()
    expect(view.selectedClientId).toBe('c2')
    expect(view.selectedProjectId).toBe('all')
    expect(view.selectedWorkspaceId).toBe('w1')
  })

  it("picks a client's project", () => {
    useContextSwitcher().pickProject(project('p2', 'Shop', 'c1'))
    const view = useViewStore()
    expect(view.selectedClientId).toBe('c1')
    expect(view.selectedProjectId).toBe('p2')
  })

  it('picks a project without a client', () => {
    useContextSwitcher().pickProject(project('p4', 'Internal', null))
    const view = useViewStore()
    expect(view.selectedLooseProjectId).toBe('p4')
    expect(view.selectedClientId).toBeNull()
  })

  it('marks what is picked', () => {
    const view = useViewStore()
    view.selectClient('c1')
    view.selectProject('p1')
    const s = useContextSwitcher()
    // the client stays marked while one of its projects is picked: the list names no project of it
    expect(s.isCurrentClient('c1')).toBe(true)
    expect(s.isCurrentClient('c2')).toBe(false)
    expect(s.isCurrentProject(project('p1', 'Website', 'c1'))).toBe(true)
  })
})
