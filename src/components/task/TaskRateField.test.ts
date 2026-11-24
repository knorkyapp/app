import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import { __setRepository, getRepository } from '@/storage'
import { useTasksStore } from '@/stores/tasks'
import { useToastsStore } from '@/stores/toasts'
import { useProjectsStore } from '@/stores/projects'
import { useClientsStore } from '@/stores/clients'
import { useWorkspacesStore } from '@/stores/workspaces'
import type { Client, Project, Task, Workspace } from '@/domain/types'
import TaskRateField from './TaskRateField.vue'

function makeTask(over: Partial<Task> = {}): Task {
  return {
    id: 't1',
    projectId: 'p1',
    parentId: null,
    title: 'Build',
    estimateMinutes: null,
    billable: true,
    done: false,
    taskType: 'timed',
    dueDate: null,
    starred: false,
    myDay: null,
    notes: '',
    tagIds: [],
    sortOrder: 0,
    hourlyRateCents: null,
    createdAt: '2026-06-09T10:00:00.000Z',
    updatedAt: '2026-06-09T10:00:00.000Z',
    deletedAt: null,
    ...over,
  }
}

interface Rates {
  project?: number | null
  client?: number | null
  workspace?: number | null
}

/** Stores holding one project under one client and workspace, at these rates. */
function seed({ project = null, client = null, workspace = null }: Rates = {}) {
  useProjectsStore().lookup = new Map([
    ['p1', { id: 'p1', workspaceId: 'w1', clientId: 'c1', hourlyRateCents: project } as Project],
  ])
  useClientsStore().lookup = new Map([
    ['c1', { id: 'c1', currency: 'EUR', hourlyRateCents: client } as Client],
  ])
  useWorkspacesStore().lookup = new Map([
    ['w1', { id: 'w1', currency: 'EUR', hourlyRateCents: workspace } as Workspace],
  ])
}

describe('TaskRateField', () => {
  let update: ReturnType<typeof vi.fn>

  beforeEach(() => {
    setActivePinia(createPinia())
    update = vi.fn().mockResolvedValue(undefined)
    useTasksStore().update = update as never
  })

  const mountField = (task: Task) => mount(TaskRateField, { props: { task } })
  const input = (w: ReturnType<typeof mountField>) =>
    w.find<HTMLInputElement>('[data-test="task-rate-input"]')
  const hint = (w: ReturnType<typeof mountField>) => w.find('[data-test="task-rate-hint"]').text()

  it("shows the task's own rate and where the default comes from", () => {
    seed({ client: 8000 })
    const w = mountField(makeTask({ hourlyRateCents: 9500 }))
    expect(input(w).element.value).toBe('95')
    expect(w.text()).toContain('EUR / h')
    expect(hint(w)).toMatch(/Client rate: .*80[.,]00/)
  })

  it('names the nearest level that has a rate: project before client before workspace', () => {
    seed({ project: 7000, client: 8000, workspace: 9000 })
    expect(hint(mountField(makeTask()))).toMatch(/Project rate: .*70[.,]00/)
    seed({ client: null, workspace: 9000 })
    expect(hint(mountField(makeTask()))).toMatch(/Workspace rate: .*90[.,]00/)
  })

  it('says so when no level has a rate', () => {
    seed()
    expect(hint(mountField(makeTask()))).toBe(
      'No rate is set for the project, client or workspace.',
    )
  })

  it('shows the default as the placeholder of an empty field', () => {
    seed({ client: 8000 })
    const w = mountField(makeTask())
    expect(input(w).element.value).toBe('')
    expect(input(w).attributes('placeholder')).toBe('80')
  })

  it('saves a new rate in cents', async () => {
    seed({ client: 8000 })
    const task = makeTask({ hourlyRateCents: 8000 })
    const w = mountField(task)
    await input(w).setValue('112.5')
    await input(w).trigger('change')
    expect(update).toHaveBeenCalledWith({ ...task, hourlyRateCents: 11250 }, task)
  })

  it('keeps 0 as a rate: work that is not charged', async () => {
    seed({ client: 8000 })
    const task = makeTask({ hourlyRateCents: 8000 })
    const w = mountField(task)
    await input(w).setValue('0')
    await input(w).trigger('change')
    expect(update).toHaveBeenCalledWith({ ...task, hourlyRateCents: 0 }, task)
  })

  it('clears the rate when the field is emptied', async () => {
    seed({ client: 8000 })
    const task = makeTask({ hourlyRateCents: 9500 })
    const w = mountField(task)
    await input(w).setValue('')
    await input(w).trigger('change')
    expect(update).toHaveBeenCalledWith({ ...task, hourlyRateCents: null }, task)
  })

  it('does not save an unchanged rate', async () => {
    seed({ client: 8000 })
    const w = mountField(makeTask({ hourlyRateCents: 9500 }))
    await input(w).setValue('95')
    await input(w).trigger('change')
    expect(update).not.toHaveBeenCalled()
  })

  it('puts the stored rate back for a negative one', async () => {
    seed({ client: 8000 })
    const w = mountField(makeTask({ hourlyRateCents: 9500 }))
    await input(w).setValue('-5')
    await input(w).trigger('change')
    expect(update).not.toHaveBeenCalled()
    expect(input(w).element.value).toBe('95')
  })

  it('offers the default only when the own rate differs from it', async () => {
    seed({ client: 8000 })
    const task = makeTask({ hourlyRateCents: 9500 })
    const w = mountField(task)
    await w.find('[data-test="task-rate-use-default"]').trigger('click')
    expect(update).toHaveBeenCalledWith({ ...task, hourlyRateCents: 8000 }, task)

    const same = mountField(makeTask({ hourlyRateCents: 8000 }))
    expect(same.find('[data-test="task-rate-use-default"]').exists()).toBe(false)
    const empty = mountField(makeTask())
    expect(empty.find('[data-test="task-rate-use-default"]').exists()).toBe(false)
  })

  it('follows a rate changed elsewhere', async () => {
    seed({ client: 8000 })
    const w = mountField(makeTask({ hourlyRateCents: 9500 }))
    await w.setProps({ task: makeTask({ hourlyRateCents: 6000 }) })
    expect(input(w).element.value).toBe('60')
  })

  it('says why a save failed and shows the stored rate again', async () => {
    seed({ client: 8000 })
    update.mockRejectedValue(new Error('disk full'))
    const show = vi.spyOn(useToastsStore(), 'show')
    const w = mountField(makeTask({ hourlyRateCents: 9500 }))
    await input(w).setValue('120')
    await input(w).trigger('change')
    await flushPromises()
    expect(show).toHaveBeenCalledWith({ message: 'Could not save the rate: disk full' })
    expect(input(w).element.value).toBe('95')
  })
})

describe('TaskRateField, stored', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    __setRepository(createMemoryAdapter())
  })
  afterEach(() => __setRepository(null))

  it('overrides the rate a task took from its client, and keeps it', async () => {
    const repo = await getRepository()
    const ws = await repo.createWorkspace({ name: 'W', color: '#000000' })
    const client = await repo.createClient({
      workspaceId: ws.id,
      name: 'Acme',
      color: '#000000',
      hourlyRateCents: 8000,
    })
    const project = await repo.createProject({
      workspaceId: ws.id,
      clientId: client.id,
      name: 'Site',
      color: '#000000',
    })
    const task = await repo.createTask({ projectId: project.id, title: 'Build' })
    expect(task.hourlyRateCents).toBe(8000) // taken from the client when created

    await Promise.all([
      useProjectsStore().loadAll(),
      useClientsStore().loadAll(),
      useWorkspacesStore().loadAll(),
    ])
    const w = mount(TaskRateField, { props: { task } })
    await w.find('[data-test="task-rate-input"]').setValue('95')
    await w.find('[data-test="task-rate-input"]').trigger('change')
    await flushPromises()

    const stored = (await repo.listTasks()).find((t) => t.id === task.id)
    expect(stored?.hourlyRateCents).toBe(9500)
  })
})
