import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { flushPromises } from '@vue/test-utils'
import { defineComponent, h } from 'vue'
import { setActivePinia, createPinia } from 'pinia'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import { __setRepository } from '@/storage'
import { useClientsStore } from '@/stores/clients'
import { useProjectsStore } from '@/stores/projects'
import { useWorkspacesStore } from '@/stores/workspaces'
import type { Client, Project, Workspace } from '@/domain/types'
import { useSettingsStore } from '@/stores/settings'
import {
  issueProvidersKey,
  type ExternalIssue,
  type IssueProvider,
} from '@/integrations/issues/types'
import { LOOKUP_DEBOUNCE_MS } from '@/integrations/issues/useIssueLookup'
import TaskModal from './TaskModal.vue'
import {
  cleanUpAfterEach,
  mountAttached as baseMountAttached,
  pressEscape,
  pressTab,
  settle,
} from './ui/dialogTesting'
import { page } from './ui/menuTesting'

cleanUpAfterEach()
import { defaultProjectId } from '@/domain/defaultProject'
import { withTestRouter } from '@/components/ui/routerTesting'

// what it renders asks for a router; a test that needs routes brings its own
const mountAttached = withTestRouter(baseMountAttached)

function workspace(id: string, name: string): Workspace {
  return {
    id,
    name,
    color: '#3257e8',
    icon: '',
    organizationId: null,
    hourlyRateCents: null,
    currency: 'EUR',
    sortOrder: 0,
    inDailyTotal: true,
    archived: false,
    createdAt: '',
    updatedAt: '',
    deletedAt: null,
  }
}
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
    createdAt: '',
    updatedAt: '',
    deletedAt: null,
  }
}
function project(id: string, name: string, clientId: string | null, workspaceId = 'w1'): Project {
  return {
    id,
    workspaceId,
    name,
    clientId,
    color: '#1f9d57',
    hourlyRateCents: null,
    defaultTaskType: 'timed',
    archived: false,
    createdAt: '',
    updatedAt: '',
    deletedAt: null,
  }
}

const workspaces = [workspace('w1', 'WS1')]
const clients = [client('c1', 'Acme'), client('c2', 'Globex')]
const projects = [
  project('p1', 'Alpha', 'c1'),
  project('p2', 'Beta', 'c1'),
  project('p3', 'Gamma', 'c2'),
]

describe('TaskModal', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    __setRepository(createMemoryAdapter())
  })

  it('carries the full name on each pill’s tooltip, since a compact pill truncates', () => {
    const wrapper = mountAttached(TaskModal, {
      props: { clients, projects, workspaces, presetClientId: 'c1', presetProjectId: 'p2' },
    })
    expect(wrapper.find('[data-test="task-client"]').attributes('title')).toBe('Acme')
    expect(wrapper.find('[data-test="task-project"]').attributes('title')).toBe('Beta')
  })

  it('keeps the three scope pills on one row as siblings', () => {
    const wrapper = mountAttached(TaskModal, {
      props: { clients, projects, workspaces, presetClientId: 'c1', presetProjectId: 'p2' },
    })
    const meta = wrapper.find('.meta')
    for (const id of ['task-workspace', 'task-client', 'task-project']) {
      expect(meta.find(`[data-test="${id}"]`).exists()).toBe(true)
    }
  })

  it('preselects the given client + project and emits create', async () => {
    const wrapper = mountAttached(TaskModal, {
      props: {
        clients,
        projects,
        workspaces,
        presetWorkspaceId: 'w1',
        presetClientId: 'c1',
        presetProjectId: 'p2',
      },
    })
    expect(wrapper.find('[data-test="task-client"]').text()).toContain('Acme')
    expect(wrapper.find('[data-test="task-project"]').text()).toContain('Beta')

    await wrapper.find('[data-test="task-title-input"]').setValue('Do it')
    await wrapper.find('[data-test="task-create"]').trigger('click')

    expect(wrapper.emitted('create')?.[0]?.[0]).toEqual({
      projectId: 'p2',
      title: 'Do it',
      taskType: 'timed',
    })
  })

  it('starts with a preset title and type', async () => {
    const wrapper = mountAttached(TaskModal, {
      props: {
        clients,
        projects,
        workspaces,
        presetWorkspaceId: 'w1',
        presetClientId: 'c1',
        presetProjectId: 'p1',
        presetTitle: 'Call **Anna**',
        presetType: 'todo',
      },
    })
    expect(
      (wrapper.find('[data-test="task-title-input"]').element as HTMLTextAreaElement).value,
    ).toBe('Call **Anna**')
    await wrapper.find('[data-test="task-create"]').trigger('click')
    expect(wrapper.emitted('create')?.[0]?.[0]).toEqual({
      projectId: 'p1',
      title: 'Call **Anna**',
      taskType: 'todo',
    })
  })

  it('preselects a preset client even when it has zero projects yet', async () => {
    const projectless = client('c3', 'NoProj')
    const wrapper = mountAttached(TaskModal, {
      props: {
        clients: [...clients, projectless],
        projects,
        workspaces,
        presetWorkspaceId: 'w1',
        presetClientId: 'c3',
      },
    })
    // stays on the preset client rather than falling through to clientOptions[0] (Acme)
    expect(wrapper.find('[data-test="task-client"]').text()).toContain('NoProj')
    expect(wrapper.find('[data-test="task-client"]').text()).not.toContain('Acme')
  })

  it('puts a task of a client without projects under "No project"', async () => {
    const projectless = client('c3', 'NoProj')
    const wrapper = mountAttached(TaskModal, {
      props: {
        clients: [...clients, projectless],
        projects,
        workspaces,
        presetWorkspaceId: 'w1',
        presetClientId: 'c3',
      },
    })
    expect(wrapper.find('[data-test="task-project"]').text()).toContain('No project')
    await wrapper.find('[data-test="task-title-input"]').setValue('Call back')
    await wrapper.find('[data-test="task-create"]').trigger('click')
    expect(wrapper.emitted('create')?.[0]?.[0]).toEqual({
      projectId: defaultProjectId('c3'),
      title: 'Call back',
      taskType: 'timed',
    })
  })

  it('offers "No project" first beside a client’s projects, keeping the first one picked', async () => {
    const wrapper = mountAttached(TaskModal, {
      props: { clients, projects, workspaces, presetWorkspaceId: 'w1', presetClientId: 'c1' },
    })
    expect(wrapper.find('[data-test="task-project"]').text()).toContain('Alpha')
    await wrapper.find('[data-test="task-project"]').trigger('click')
    await flushPromises() // the popover renders its content a tick later
    const opts = page()
      .findAll('[data-test="task-project-opt"]')
      .map((o) => o.text())
    expect(opts.slice(0, 3)).toEqual(['No project', 'Alpha', 'Beta'])
  })

  it('lists an existing no-project project once, as "No project"', async () => {
    const own = { ...project(defaultProjectId('c1'), 'Ohne Projekt', 'c1') }
    const wrapper = mountAttached(TaskModal, {
      props: { clients, projects: [...projects, own], workspaces, presetClientId: 'c1' },
    })
    await wrapper.find('[data-test="task-project"]').trigger('click')
    const opts = page()
      .findAll('[data-test="task-project-opt"]')
      .map((o) => o.text())
    expect(opts.filter((o) => o.includes('project') || o.includes('Projekt'))).toEqual([
      'No project',
      '＋ New project',
    ])
  })

  it('finds the client from a "no project" preset alone', async () => {
    const wrapper = mountAttached(TaskModal, {
      props: { clients, projects, workspaces, presetProjectId: defaultProjectId('c2') },
    })
    expect(wrapper.find('[data-test="task-client"]').text()).toContain('Globex')
    expect(wrapper.find('[data-test="task-project"]').text()).toContain('No project')
  })

  it('still preselects a preset client that already has projects', async () => {
    const wrapper = mountAttached(TaskModal, {
      props: { clients, projects, workspaces, presetWorkspaceId: 'w1', presetClientId: 'c2' },
    })
    expect(wrapper.find('[data-test="task-client"]').text()).toContain('Globex')
    expect(wrapper.find('[data-test="task-project"]').text()).toContain('Gamma')
  })

  it('defaults to the first client and their first project', async () => {
    const wrapper = mountAttached(TaskModal, {
      props: { clients, projects, workspaces, presetWorkspaceId: 'w1' },
    })
    expect(wrapper.find('[data-test="task-client"]').text()).toContain('Acme')
    expect(wrapper.find('[data-test="task-project"]').text()).toContain('Alpha')
  })

  it('switching client jumps to that client’s first project', async () => {
    const wrapper = mountAttached(TaskModal, {
      props: { clients, projects, workspaces, presetWorkspaceId: 'w1', presetClientId: 'c1' },
    })
    expect(wrapper.find('[data-test="task-project"]').text()).toContain('Alpha')

    await wrapper.find('[data-test="task-client"]').trigger('click')
    const opts = page().findAll('[data-test="task-client-opt"]')
    await opts.find((o) => o.text().includes('Globex'))!.trigger('click')
    await flushPromises()

    expect(wrapper.find('[data-test="task-client"]').text()).toContain('Globex')
    expect(wrapper.find('[data-test="task-project"]').text()).toContain('Gamma')
  })

  describe('task type', () => {
    const todoProjects = [
      project('p1', 'Alpha', 'c1'),
      { ...project('p2', 'Beta', 'c1'), defaultTaskType: 'todo' },
      project('p3', 'Gamma', 'c2'),
    ]
    const checked = (w: ReturnType<typeof mountAttached>) =>
      (w.find('input[name="task-type"]:checked').element as HTMLInputElement).value

    it('starts at the project’s default type', () => {
      const wrapper = mountAttached(TaskModal, {
        props: {
          clients,
          projects: todoProjects,
          workspaces,
          presetClientId: 'c1',
          presetProjectId: 'p2',
        },
      })
      expect(checked(wrapper)).toBe('todo')
    })

    it('resets the type when the project changes', async () => {
      const wrapper = mountAttached(TaskModal, {
        props: {
          clients,
          projects: [...todoProjects, project('p4', 'Delta', 'c1')],
          workspaces,
          presetClientId: 'c1',
          presetProjectId: 'p1',
        },
      })
      await wrapper.find('input[name="task-type"][value="todo"]').setValue(true)
      expect(checked(wrapper)).toBe('todo')
      // Delta is timed: the flip belonged to Alpha
      await wrapper.find('[data-test="task-project"]').trigger('click')
      await page()
        .findAll('[data-test="task-project-opt"]')
        .find((o) => o.text() === 'Delta')!
        .trigger('click')
      await flushPromises()
      expect(checked(wrapper)).toBe('timed')
      // and Beta's own default is to-do
      await wrapper.find('[data-test="task-project"]').trigger('click')
      await page()
        .findAll('[data-test="task-project-opt"]')
        .find((o) => o.text() === 'Beta')!
        .trigger('click')
      await flushPromises()
      expect(checked(wrapper)).toBe('todo')
    })

    it('emits the chosen type', async () => {
      const wrapper = mountAttached(TaskModal, {
        props: { clients, projects, workspaces, presetClientId: 'c1', presetProjectId: 'p1' },
      })
      await wrapper.find('input[name="task-type"][value="todo"]').setValue(true)
      await wrapper.find('[data-test="task-title-input"]').setValue('Buy milk')
      await wrapper.find('[data-test="task-create"]').trigger('click')
      expect(wrapper.emitted('create')?.[0]?.[0]).toMatchObject({ taskType: 'todo' })
    })

    it('offers no choice, and creates timed, when only timed tasks make sense', async () => {
      const wrapper = mountAttached(TaskModal, {
        props: {
          clients,
          projects: todoProjects,
          workspaces,
          presetClientId: 'c1',
          presetProjectId: 'p2',
          timedOnly: true,
        },
      })
      expect(wrapper.find('input[name="task-type"]').exists()).toBe(false)
      await wrapper.find('[data-test="task-title-input"]').setValue('Sweep')
      await wrapper.find('[data-test="task-create"]').trigger('click')
      expect(wrapper.emitted('create')?.[0]?.[0]).toMatchObject({ taskType: 'timed' })
    })
  })

  describe('"Create more"', () => {
    const createMore = (w: ReturnType<typeof mountAttached>) =>
      w.get('[data-test="task-create-more"]')

    it("sits right before Create, at the footer's right end", () => {
      const wrapper = mountAttached(TaskModal, {
        props: { clients, projects, workspaces, presetClientId: 'c1', presetProjectId: 'p1' },
      })
      // one group at the footer's end, so a wrap moves both together
      const group = wrapper.get('.footer').element.lastElementChild
      expect(group?.classList.contains('actions')).toBe(true)
      expect(
        group?.firstElementChild?.querySelector('[data-test="task-create-more"]'),
      ).not.toBeNull()
      expect(group?.lastElementChild?.getAttribute('data-test')).toBe('task-create')
    })

    it('is a small switch, off at first, and the create says so', async () => {
      const wrapper = mountAttached(TaskModal, {
        props: { clients, projects, workspaces, presetClientId: 'c1', presetProjectId: 'p1' },
      })
      expect(createMore(wrapper).attributes('role')).toBe('switch')
      expect(createMore(wrapper).attributes('aria-checked')).toBe('false')
      await wrapper.find('[data-test="task-title-input"]').setValue('One')
      await wrapper.find('[data-test="task-create"]').trigger('click')
      expect(wrapper.emitted('create')?.[0]?.[1]).toEqual({ more: false })
    })

    it('is left out when the host always closes the dialog', async () => {
      const wrapper = mountAttached(TaskModal, {
        props: {
          clients,
          projects,
          workspaces,
          presetClientId: 'c1',
          presetProjectId: 'p1',
          hideCreateMore: true,
        },
      })
      expect(wrapper.find('[data-test="task-create-more"]').exists()).toBe(false)
      await wrapper.find('[data-test="task-title-input"]').setValue('One')
      await wrapper.find('[data-test="task-create"]').trigger('click')
      expect(wrapper.emitted('create')?.[0]?.[1]).toEqual({ more: false })
    })

    it('switched on, asks to stay open for the next task', async () => {
      const wrapper = mountAttached(TaskModal, {
        props: { clients, projects, workspaces, presetClientId: 'c1', presetProjectId: 'p1' },
      })
      await createMore(wrapper).trigger('click')
      await wrapper.find('[data-test="task-title-input"]').setValue('One')
      await wrapper.find('[data-test="task-create"]').trigger('click')
      expect(wrapper.emitted('create')?.[0]?.[1]).toEqual({ more: true })
    })

    it('startNext() empties the title and keeps the project and type', async () => {
      const wrapper = mountAttached(TaskModal, {
        props: { clients, projects, workspaces, presetClientId: 'c1', presetProjectId: 'p2' },
      })
      await wrapper.find('input[name="task-type"][value="todo"]').setValue(true)
      await wrapper.find('[data-test="task-title-input"]').setValue('One')
      ;(wrapper.vm as unknown as { startNext: () => void }).startNext()
      await settle()
      const input = wrapper.get('[data-test="task-title-input"]')
      expect((input.element as HTMLTextAreaElement).value).toBe('')
      expect(document.activeElement).toBe(input.element)
      await input.setValue('Two')
      await wrapper.find('[data-test="task-create"]').trigger('click')
      expect(wrapper.emitted('create')?.[0]?.[0]).toMatchObject({
        projectId: 'p2',
        title: 'Two',
        taskType: 'todo',
      })
    })

    it('is not offered where the new task is picked for time right away', () => {
      const wrapper = mountAttached(TaskModal, {
        props: { clients, projects, workspaces, presetClientId: 'c1', timedOnly: true },
      })
      expect(wrapper.find('[data-test="task-create-more"]').exists()).toBe(false)
    })
  })

  it('Shift+Enter breaks the line; Enter creates with the breaks kept', async () => {
    const wrapper = mountAttached(TaskModal, {
      props: { clients, projects, workspaces, presetClientId: 'c1', presetProjectId: 'p1' },
    })
    const input = wrapper.find('[data-test="task-title-input"]')
    await input.setValue('Build')
    await input.trigger('keydown', { key: 'Enter', shiftKey: true })
    expect(wrapper.emitted('create')).toBeUndefined()

    await input.setValue('Build\nv2')
    await input.trigger('keydown', { key: 'Enter' })
    expect(wrapper.emitted('create')?.[0]?.[0]).toMatchObject({ title: 'Build\nv2' })
  })

  it('does not emit create for a blank title', async () => {
    const wrapper = mountAttached(TaskModal, {
      props: { clients, projects, workspaces, presetWorkspaceId: 'w1' },
    })
    await wrapper.find('[data-test="task-create"]').trigger('click')
    expect(wrapper.emitted('create')).toBeUndefined()
  })

  it('emits close via the close button', async () => {
    const wrapper = mountAttached(TaskModal, {
      props: { clients, projects, workspaces, presetWorkspaceId: 'w1' },
    })
    await wrapper.find('[data-test="task-close"]').trigger('click')
    expect(wrapper.emitted('close')).toHaveLength(1)
  })

  it('hides the client pill in a project without a client, and creates there', async () => {
    const loose = project('p4', 'Freelance', null)
    const wrapper = mountAttached(TaskModal, {
      props: {
        clients,
        projects: [...projects, loose],
        workspaces,
        presetWorkspaceId: 'w1',
        presetProjectId: 'p4',
      },
    })
    // "No client" with "＋ New client" has nothing to offer a task that stays
    // among the projects without one
    expect(wrapper.find('[data-test="task-client"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="task-project"]').text()).toContain('Freelance')

    await wrapper.find('[data-test="task-title-input"]').setValue('Loose task')
    await wrapper.find('[data-test="task-create"]').trigger('click')

    expect(wrapper.emitted('create')?.[0]?.[0]).toEqual({
      projectId: 'p4',
      title: 'Loose task',
      taskType: 'timed',
    })
  })

  it('always lists a "no client" bucket in the client picker (with or without loose projects)', async () => {
    const noneWrapper = mountAttached(TaskModal, {
      props: { clients, projects, workspaces, presetWorkspaceId: 'w1' },
    })
    await noneWrapper.find('[data-test="task-client"]').trigger('click')
    expect(
      page()
        .findAll('[data-test="task-client-opt"]')
        .some((o) => o.text().includes('No client')),
    ).toBe(true)
    noneWrapper.unmount() // its list would be on the page beside the next one's

    const loose = project('p4', 'Freelance', null)
    const withLoose = mountAttached(TaskModal, {
      props: { clients, projects: [...projects, loose], workspaces, presetWorkspaceId: 'w1' },
    })
    await withLoose.find('[data-test="task-client"]').trigger('click')
    const opts = page().findAll('[data-test="task-client-opt"]')
    expect(opts.some((o) => o.text().includes('No client'))).toBe(true)

    await opts.find((o) => o.text().includes('No client'))!.trigger('click')
    await flushPromises()
    expect(withLoose.find('[data-test="task-project"]').text()).toContain('Freelance')
  })

  it('scopes the client pill to the selected workspace', async () => {
    const scopedWorkspaces = [workspace('w1', 'WS1'), workspace('w2', 'WS2')]
    const scopedClients = [...clients, client('c3', 'Zeta', 'w2')]
    const scopedProjects = [...projects, project('p5', 'Delta', 'c3', 'w2')]
    const wrapper = mountAttached(TaskModal, {
      props: {
        clients: scopedClients,
        projects: scopedProjects,
        workspaces: scopedWorkspaces,
        presetWorkspaceId: 'w1',
      },
    })
    await wrapper.find('[data-test="task-client"]').trigger('click')
    const clientOpts = page()
      .findAll('[data-test="task-client-opt"]')
      .map((n) => n.text())
    expect(clientOpts).toContain('Acme')
    expect(clientOpts).not.toContain('Zeta')
  })
})

// Inline create hits the real stores (memory adapter), so the modal's props
// must stay reactive to store.items — a small wrapper component mirrors how
// the real page binds `:clients="clients.items"` etc.
type CreatedPayload = { projectId: string; title: string }

function mountWithStores(presets: {
  presetWorkspaceId?: string
  presetClientId?: string
  presetProjectId?: string
}) {
  const created: CreatedPayload[] = []
  const Wrapper = defineComponent({
    setup() {
      const clientsStore = useClientsStore()
      const projectsStore = useProjectsStore()
      const workspacesStore = useWorkspacesStore()
      return () =>
        h(TaskModal, {
          clients: clientsStore.items,
          projects: projectsStore.items,
          workspaces: workspacesStore.items,
          ...presets,
          onCreate: (payload: CreatedPayload) => created.push(payload),
          onClose: () => {},
        })
    },
  })
  const wrapper = mountAttached(Wrapper)
  return { wrapper, created }
}

describe('TaskModal inline create', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    __setRepository(createMemoryAdapter())
  })

  it('creates a client inline and selects it', async () => {
    const ws = await useWorkspacesStore().create({ name: 'WS', color: '#3257e8' })
    const { wrapper } = mountWithStores({ presetWorkspaceId: ws.id })

    await wrapper.find('[data-test="task-client"]').trigger('click')
    const opts = page().findAll('[data-test="task-client-opt"]')
    await opts.find((o) => o.text().includes('New client'))!.trigger('click')

    const input = wrapper.find('[data-test="task-new-name"]')
    expect(input.exists()).toBe(true)
    await input.setValue('Nova')
    await input.trigger('keydown.enter')
    await flushPromises()

    const stored = useClientsStore().items.find((c) => c.name === 'Nova')
    expect(stored).toBeTruthy()
    expect(stored?.workspaceId).toBe(ws.id)
    expect(wrapper.find('[data-test="task-client"]').text()).toContain('Nova')

    // client→project handoff: a brand-new client has no projects yet, so the
    // project pill flips straight into create mode instead of an extra click
    expect(wrapper.find('[data-test="task-new-name"]').exists()).toBe(true)
  })

  it('puts the cursor in the name field of a new client', async () => {
    const ws = await useWorkspacesStore().create({ name: 'WS', color: '#3257e8' })
    const { wrapper } = mountWithStores({ presetWorkspaceId: ws.id })
    const focus = vi.spyOn(HTMLInputElement.prototype, 'focus')

    await wrapper.find('[data-test="task-client"]').trigger('click')
    const opts = page().findAll('[data-test="task-client-opt"]')
    await opts.find((o) => o.text().includes('New client'))!.trigger('click')
    await flushPromises()

    const input = wrapper.find('[data-test="task-new-name"]').element
    expect(focus.mock.contexts).toContain(input)
    focus.mockRestore()
  })

  it('keeps the project draft open when the client name field blurs on its way out', async () => {
    const ws = await useWorkspacesStore().create({ name: 'WS', color: '#3257e8' })
    const { wrapper } = mountWithStores({ presetWorkspaceId: ws.id })
    await wrapper.find('[data-test="task-client"]').trigger('click')
    const opts = page().findAll('[data-test="task-client-opt"]')
    await opts.find((o) => o.text().includes('New client'))!.trigger('click')

    const clientInput = wrapper.find('[data-test="task-new-name"]')
    await clientInput.setValue('Nova')
    await clientInput.trigger('keydown.enter')
    await flushPromises()
    // A browser blurs a focused field as it leaves the page — here, once the
    // project draft has taken over and emptied the shared name.
    clientInput.element.dispatchEvent(new FocusEvent('blur'))
    await flushPromises()

    const projectInput = wrapper.find('[data-test="task-new-name"]')
    expect(projectInput.exists()).toBe(true)
    await projectInput.setValue('Website')
    await projectInput.trigger('keydown.enter')
    await flushPromises()
    expect(wrapper.find('[data-test="task-project"]').text()).toContain('Website')
  })

  it('creates a project inline under the selected client', async () => {
    const ws = await useWorkspacesStore().create({ name: 'WS', color: '#3257e8' })
    const acme = await useClientsStore().create({
      name: 'Acme',
      color: '#3257e8',
      workspaceId: ws.id,
    })
    const { wrapper, created } = mountWithStores({
      presetWorkspaceId: ws.id,
      presetClientId: acme.id,
    })
    expect(wrapper.find('[data-test="task-client"]').text()).toContain('Acme')

    await wrapper.find('[data-test="task-project"]').trigger('click')
    const opts = page().findAll('[data-test="task-project-opt"]')
    await opts.find((o) => o.text().includes('New project'))!.trigger('click')

    const input = wrapper.find('[data-test="task-new-name"]')
    expect(input.exists()).toBe(true)
    await input.setValue('Site')
    await input.trigger('keydown.enter')
    await flushPromises()

    const stored = useProjectsStore().items.find((p) => p.name === 'Site')
    expect(stored).toBeTruthy()
    expect(stored?.clientId).toBe(acme.id)
    expect(stored?.workspaceId).toBe(ws.id)
    expect(wrapper.find('[data-test="task-project"]').text()).toContain('Site')

    await wrapper.find('[data-test="task-title-input"]').setValue('Do work')
    await wrapper.find('[data-test="task-create"]').trigger('click')
    expect(created).toHaveLength(1)
    expect(created[0].projectId).toBe(stored!.id)
    expect(created[0].projectId).not.toBe('__new_project__')
  })

  it('creates a loose project under "No client" (clientId: null)', async () => {
    const ws = await useWorkspacesStore().create({ name: 'WS', color: '#3257e8' })
    const { wrapper } = mountWithStores({ presetWorkspaceId: ws.id })

    await wrapper.find('[data-test="task-client"]').trigger('click')
    const clientOpts = page().findAll('[data-test="task-client-opt"]')
    await clientOpts.find((o) => o.text().includes('No client'))!.trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-test="task-client"]').text()).toContain('No client')

    await wrapper.find('[data-test="task-project"]').trigger('click')
    const projectOpts = page().findAll('[data-test="task-project-opt"]')
    await projectOpts.find((o) => o.text().includes('New project'))!.trigger('click')

    const input = wrapper.find('[data-test="task-new-name"]')
    await input.setValue('Loose')
    await input.trigger('keydown.enter')
    await flushPromises()

    const stored = useProjectsStore().items.find((p) => p.name === 'Loose')
    expect(stored).toBeTruthy()
    expect(stored?.clientId).toBeNull()
    expect(stored?.workspaceId).toBe(ws.id)
    expect(wrapper.find('[data-test="task-project"]').text()).toContain('Loose')
  })

  it('never leaks a sentinel id as the emitted projectId, even mid-create', async () => {
    const ws = await useWorkspacesStore().create({ name: 'WS', color: '#3257e8' })
    const { wrapper, created } = mountWithStores({ presetWorkspaceId: ws.id })

    // pick "new project" but abandon it empty — Create must stay disabled and
    // no sentinel should ever reach the emitted payload.
    await wrapper.find('[data-test="task-client"]').trigger('click')
    const clientOpts = page().findAll('[data-test="task-client-opt"]')
    await clientOpts.find((o) => o.text().includes('No client'))!.trigger('click')
    await flushPromises()

    await wrapper.find('[data-test="task-project"]').trigger('click')
    const projectOpts = page().findAll('[data-test="task-project-opt"]')
    await projectOpts.find((o) => o.text().includes('New project'))!.trigger('click')
    await wrapper.find('[data-test="task-new-name"]').trigger('keydown.escape')

    await wrapper.find('[data-test="task-title-input"]').setValue('Whatever')
    await wrapper.find('[data-test="task-create"]').trigger('click')
    expect(created).toHaveLength(0)
  })

  it('inline creates are mutually exclusive — opening project-create abandons an open client draft', async () => {
    const ws = await useWorkspacesStore().create({ name: 'WS', color: '#3257e8' })
    const { wrapper } = mountWithStores({ presetWorkspaceId: ws.id })

    await wrapper.find('[data-test="task-client"]').trigger('click')
    const clientOpts = page().findAll('[data-test="task-client-opt"]')
    await clientOpts.find((o) => o.text().includes('New client'))!.trigger('click')
    await wrapper.find('[data-test="task-new-name"]').setValue('Draft client')
    expect(wrapper.findAll('[data-test="task-new-name"]')).toHaveLength(1)

    await wrapper.find('[data-test="task-project"]').trigger('click')
    const projectOpts = page().findAll('[data-test="task-project-opt"]')
    await projectOpts.find((o) => o.text().includes('New project'))!.trigger('click')

    // exactly one input exists — the client draft was abandoned, not left open
    // behind the project one
    const inputs = wrapper.findAll('[data-test="task-new-name"]')
    expect(inputs).toHaveLength(1)
    expect((inputs[0].element as HTMLInputElement).value).toBe('')
    // the client pill is back to a normal pill (not stuck in input mode)
    expect(wrapper.find('[data-test="task-client"]').exists()).toBe(true)
    expect(useClientsStore().items.some((c) => c.name === 'Draft client')).toBe(false)
  })

  it('exits inline-create on a store error without adding a client or emitting create', async () => {
    const ws = await useWorkspacesStore().create({ name: 'WS', color: '#3257e8' })
    const { wrapper, created } = mountWithStores({ presetWorkspaceId: ws.id })
    vi.spyOn(useClientsStore(), 'create').mockRejectedValueOnce(new Error('boom'))

    await wrapper.find('[data-test="task-client"]').trigger('click')
    const opts = page().findAll('[data-test="task-client-opt"]')
    await opts.find((o) => o.text().includes('New client'))!.trigger('click')

    const input = wrapper.find('[data-test="task-new-name"]')
    await input.setValue('Boom Co')
    await input.trigger('keydown.enter')
    await flushPromises()

    expect(wrapper.find('[data-test="task-new-name"]').exists()).toBe(false)
    expect(useClientsStore().items.some((c) => c.name === 'Boom Co')).toBe(false)
    expect(created).toHaveLength(0)
  })
})

// ---- the `#` lookup under the title ----

function issue(over: Partial<ExternalIssue> = {}): ExternalIssue {
  return {
    source: 'linear',
    externalId: 'uuid-1',
    identifier: 'ENG-555',
    title: 'Fix the thing',
    url: 'https://linear.app/x/issue/ENG-555',
    stateName: 'Todo',
    status: null,
    kind: 'issue',
    ...over,
  }
}

function provider(id: IssueProvider['id'], over: Partial<IssueProvider> = {}): IssueProvider {
  return {
    id,
    configuration: async () => 'ready',
    search: async () => [],
    suggest: async () => [],
    get: async () => null,
    resolve: async () => [],
    ...over,
  }
}

describe('TaskModal issue lookup', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    __setRepository(createMemoryAdapter())
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  })
  afterEach(() => vi.useRealTimers())

  function mountWith(providers: Record<'linear' | 'github', IssueProvider>) {
    return mountAttached(TaskModal, {
      props: { clients, projects, workspaces, presetClientId: 'c1', presetProjectId: 'p1' },
      global: { provide: { [issueProvidersKey as symbol]: providers } },
    })
  }

  /** Types `title` and lets the lookup settle. */
  async function type(wrapper: ReturnType<typeof mountWith>, title: string) {
    await wrapper.find('[data-test="task-title-input"]').setValue(title)
    await vi.advanceTimersByTimeAsync(LOOKUP_DEBOUNCE_MS)
    await flushPromises()
  }

  const linearWith = (found: ExternalIssue[]) => ({
    linear: provider('linear', { resolve: async () => found }),
    github: provider('github'),
  })

  it('shows nothing for a plain title', async () => {
    const wrapper = mountWith({ linear: provider('linear'), github: provider('github') })
    await type(wrapper, 'Just words')
    expect(wrapper.find('[data-test="task-issue-lookup"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="task-title-ghost"]').exists()).toBe(false)
  })

  it('looks the reference up while typing and shows the badge the card will carry', async () => {
    const resolve = vi.fn(async () => [issue()])
    const wrapper = mountWith({
      linear: provider('linear', { resolve }),
      github: provider('github'),
    })

    await wrapper.find('[data-test="task-title-input"]').setValue('Ship #ENG-555')
    expect(wrapper.find('[data-test="task-issue-searching"]').exists()).toBe(true)
    await vi.advanceTimersByTimeAsync(LOOKUP_DEBOUNCE_MS)
    await flushPromises()

    expect(resolve).toHaveBeenCalledWith('ENG-555', expect.any(AbortSignal))
    const badge = wrapper.find('[data-test="task-issue-match"] [data-test="task-link-badge"]')
    expect(badge.text()).toBe('ENG-555')
    expect(badge.find('[data-test="linear-logo"]').exists()).toBe(true)
    // with words of its own the title is not completed
    expect(wrapper.find('[data-test="task-title-ghost"]').exists()).toBe(false)

    await wrapper.find('[data-test="task-create"]').trigger('click')
    const payload = wrapper.emitted('create')?.[0]?.[0] as { title: string; issue?: ExternalIssue }
    expect(payload.issue?.externalId).toBe('uuid-1')
    expect(payload.title).toBe('Ship') // the reference lives on the badge instead
  })

  it('ghosts the issue title behind a title that is only the reference, and Tab takes it', async () => {
    const wrapper = mountWith(linearWith([issue()]))
    await type(wrapper, '#ENG-555')

    const ghost = wrapper.find('[data-test="task-title-ghost"]')
    expect(ghost.find('.ghost-hint').text()).toBe('Fix the thing')

    const input = wrapper.find('[data-test="task-title-input"]')
    await input.trigger('keydown', { key: 'Tab' })
    await flushPromises()
    expect((input.element as HTMLTextAreaElement).value).toBe('Fix the thing')
    expect(wrapper.find('[data-test="task-title-ghost"]').exists()).toBe(false)
    // the badge stays although the reference left the title
    expect(wrapper.find('[data-test="task-issue-match"]').exists()).toBe(true)

    await input.trigger('keydown', { key: 'Enter' })
    const payload = wrapper.emitted('create')?.[0]?.[0] as { title: string; issue?: ExternalIssue }
    expect(payload).toMatchObject({ title: 'Fix the thing' })
    expect(payload.issue?.externalId).toBe('uuid-1')
  })

  it('Enter on an un-taken ghost still creates, with the issue title', async () => {
    const wrapper = mountWith(linearWith([issue()]))
    await type(wrapper, '#ENG-555')
    await wrapper.find('[data-test="task-title-input"]').trigger('keydown', { key: 'Enter' })
    expect((wrapper.emitted('create')?.[0]?.[0] as { title: string }).title).toBe('Fix the thing')
  })

  it('clicking the badge creates the task right away', async () => {
    const wrapper = mountWith(linearWith([issue()]))
    await type(wrapper, 'Ship #ENG-555')
    await wrapper.find('[data-test="task-issue-match"]').trigger('click')
    const payload = wrapper.emitted('create')?.[0]?.[0] as { title: string; issue?: ExternalIssue }
    expect(payload.title).toBe('Ship')
    expect(payload.issue?.externalId).toBe('uuid-1')
  })

  it('keeps the reference in the title when the setting says so', async () => {
    useSettingsStore().stripIssueReference = false
    const wrapper = mountWith(linearWith([issue()]))
    await type(wrapper, 'Ship #ENG-555')
    await wrapper.find('[data-test="task-create"]').trigger('click')
    expect((wrapper.emitted('create')?.[0]?.[0] as { title: string }).title).toBe('Ship #ENG-555')
  })

  it('lets the user drop the match and create a plain task', async () => {
    const wrapper = mountWith(linearWith([issue()]))
    await type(wrapper, 'Ship #ENG-555')
    await wrapper.find('[data-test="task-issue-dismiss"]').trigger('click')
    expect(wrapper.find('[data-test="task-issue-lookup"]').exists()).toBe(false)

    await wrapper.find('[data-test="task-create"]').trigger('click')
    const payload = wrapper.emitted('create')?.[0]?.[0] as { title: string; issue?: ExternalIssue }
    expect(payload.issue).toBeUndefined()
    expect(payload.title).toBe('Ship #ENG-555')
  })

  it('asks which one when several GitHub issues share the number, and a click creates', async () => {
    const a = issue({ source: 'github', externalId: 'g1', identifier: 'web#2343', title: 'Web' })
    const b = issue({ source: 'github', externalId: 'g2', identifier: 'api#2343', title: 'Api' })
    const wrapper = mountWith({
      linear: provider('linear'),
      github: provider('github', { resolve: async () => [a, b] }),
    })
    await type(wrapper, 'Look at #2343')
    const choices = wrapper.findAll('[data-test="task-issue-choice"]')
    expect(choices).toHaveLength(2)
    expect(choices[0].text()).toContain('web#2343')
    expect(choices[1].text()).toContain('api#2343')

    await choices[1].trigger('click')
    const payload = wrapper.emitted('create')?.[0]?.[0] as { title: string; issue?: ExternalIssue }
    expect(payload.issue?.externalId).toBe('g2')
    expect(payload.title).toBe('Look at')
  })

  it('says so when the provider is not connected or knows no such issue', async () => {
    const unset = mountWith({
      linear: provider('linear', { configuration: async () => 'noToken' }),
      github: provider('github'),
    })
    await type(unset, '#ENG-1')
    expect(unset.find('[data-test="task-issue-note"]').text()).toContain('Connect Linear')

    const missing = mountWith({ linear: provider('linear'), github: provider('github') })
    await type(missing, '#ENG-1')
    expect(missing.find('[data-test="task-issue-note"]').text()).toContain('no issue #ENG-1')
    // still a valid plain task
    await missing.find('[data-test="task-create"]').trigger('click')
    expect(missing.emitted('create')).toHaveLength(1)
  })
})

describe('TaskModal, keyboard', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    __setRepository(createMemoryAdapter())
  })

  async function openFrom(opener: HTMLElement) {
    document.body.appendChild(opener)
    opener.focus()
    const wrapper = mountAttached(TaskModal, {
      props: { clients, projects, workspaces, presetClientId: 'c1', presetProjectId: 'p2' },
      attachTo: document.body,
    })
    await settle()
    return wrapper
  }

  it('is a dialog named "New task", with the cursor in the title', async () => {
    const wrapper = await openFrom(document.createElement('button'))
    const dlg = wrapper.get('[data-test="task-modal"]').element
    expect(dlg.getAttribute('role')).toBe('dialog')
    expect(document.getElementById(dlg.getAttribute('aria-labelledby')!)?.textContent).toBe(
      'New task',
    )
    expect(document.activeElement).toBe(wrapper.get('[data-test="task-title-input"]').element)
    wrapper.unmount()
  })

  it('blurs the page behind it', async () => {
    const wrapper = await openFrom(document.createElement('button'))
    const overlay = wrapper.get('[data-test="task-modal"]').element.parentElement
    expect(overlay?.classList.contains('app-dialog-overlay')).toBe(true)
    expect(overlay?.classList.contains('blurred')).toBe(true)
    wrapper.unmount()
  })

  it('keeps Tab inside: back from the first pill it goes to the last control', async () => {
    const wrapper = await openFrom(document.createElement('button'))
    const first = wrapper.get('[data-test="task-workspace"]').element as HTMLElement
    first.focus()
    pressTab(first, { shift: true })
    expect(document.activeElement).not.toBe(first)
    expect(wrapper.get('[data-test="task-modal"]').element.contains(document.activeElement)).toBe(
      true,
    )
    wrapper.unmount()
  })

  it('closes on Escape in the title and gives the focus back to what opened it', async () => {
    const opener = document.createElement('button')
    const wrapper = await openFrom(opener)
    pressEscape(wrapper.get('[data-test="task-title-input"]').element)
    await settle()
    expect(wrapper.emitted('close')).toHaveLength(1)
    wrapper.unmount()
    expect(document.activeElement).toBe(opener)
  })

  it('Escape in the new-client name cancels that, and leaves the dialog open', async () => {
    const wrapper = await openFrom(document.createElement('button'))
    await wrapper.find('[data-test="task-client"]').trigger('click')
    const opts = page().findAll('[data-test="task-client-opt"]')
    await opts.find((o) => o.text().includes('New client'))!.trigger('click')
    await flushPromises()
    const input = wrapper.get('[data-test="task-new-name"]')
    pressEscape(input.element)
    await settle()
    expect(wrapper.find('[data-test="task-new-name"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="task-client"]').exists()).toBe(true)
    expect(wrapper.emitted('close')).toBeUndefined()
    wrapper.unmount()
  })

  it('Escape in an open pill closes its list alone, the focus back on the pill', async () => {
    const wrapper = await openFrom(document.createElement('button'))
    const pill = wrapper.get('[data-test="task-client"]')
    ;(pill.element as HTMLElement).focus()
    await pill.trigger('click')
    await settle()
    expect(page().find('[data-test="task-client-opt"]').exists()).toBe(true)

    pressEscape(document.activeElement!)
    await settle()

    expect(page().find('[data-test="task-client-opt"]').exists()).toBe(false)
    expect(wrapper.emitted('close')).toBeUndefined()
    expect(document.activeElement).toBe(pill.element)
    wrapper.unmount()
  })
})
