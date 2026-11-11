import { describe, it, expect, beforeEach, vi } from 'vitest'
import { mount as baseMount, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { i18n } from '@/i18n'
import { createMemoryAdapter, type MemoryRepository } from '@/storage/memoryAdapter'
import { __setRepository } from '@/storage'
import { useProjectsStore } from '@/stores/projects'
import { useTaskFieldsStore } from '@/stores/taskFields'
import { useToastsStore } from '@/stores/toasts'
import type { Task } from '@/domain/types'
import TaskFieldsSection from './TaskFieldsSection.vue'
import { withTestRouter } from '@/components/ui/routerTesting'

// what it renders asks for a router; a test that needs routes brings its own
const mount = withTestRouter(baseMount)

let repo: MemoryRepository

async function seed(withFields: boolean) {
  const ws = await repo.createWorkspace({ name: 'W', color: '#000000' })
  const project = await repo.createProject({ workspaceId: ws.id, name: 'P', color: '#000000' })
  const task = await repo.createTask({ projectId: project.id, title: 'T' })
  if (withFields) {
    const ticket = await repo.createTaskField({ workspaceId: ws.id, label: 'Ticket', type: 'text' })
    const notes = await repo.createTaskField({
      workspaceId: ws.id,
      label: 'Notes',
      type: 'textarea',
    })
    await repo.createTaskField({ workspaceId: ws.id, label: 'Other', type: 'text' })
    await repo.setTaskFieldValue(task.id, ticket.id, 'ABC-1')
    await repo.setTaskFieldValue(task.id, notes.id, 'Call back')
  }
  await useProjectsStore().loadAll()
  await useTaskFieldsStore().loadAll()
  return task
}

async function mountFor(task: Task) {
  const w = mount(TaskFieldsSection, { props: { task }, global: { plugins: [i18n] } })
  await flushPromises()
  return w
}

describe('TaskFieldsSection', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    repo = createMemoryAdapter()
    __setRepository(repo)
  })

  it('is closed at first, and its toggle counts the fields that hold a value', async () => {
    const w = await mountFor(await seed(true))
    const toggle = w.find('[data-test="task-fields-toggle"]')
    expect(toggle.attributes('aria-expanded')).toBe('false')
    expect(toggle.text()).toBe('Fields · 2')
  })

  it("counts its project's and client's fields, not another project's", async () => {
    const ws = await repo.createWorkspace({ name: 'W', color: '#000000' })
    const client = await repo.createClient({ workspaceId: ws.id, name: 'C', color: '#000000' })
    const project = await repo.createProject({
      workspaceId: ws.id,
      clientId: client.id,
      name: 'P',
      color: '#000000',
    })
    const other = await repo.createProject({ workspaceId: ws.id, name: 'Q', color: '#000000' })
    const task = await repo.createTask({ projectId: project.id, title: 'T' })
    const field = (label: string, place: object) =>
      repo.createTaskField({ workspaceId: ws.id, label, type: 'text', ...place })
    const guest = await field('Guest', { projectId: project.id })
    const po = await field('PO', { clientId: client.id })
    const elsewhere = await field('Elsewhere', { projectId: other.id })
    for (const f of [guest, po, elsewhere]) await repo.setTaskFieldValue(task.id, f.id, 'x')
    await useProjectsStore().loadAll()
    await useTaskFieldsStore().loadAll()

    const w = await mountFor(task)
    expect(w.find('[data-test="task-fields-toggle"]').text()).toBe('Fields · 2')
  })

  it('names no count when no field holds a value', async () => {
    const w = await mountFor(await seed(false))
    expect(w.find('[data-test="task-fields-toggle"]').text()).toBe('Fields')
  })

  it("shows the rate and the workspace's fields in their order when opened", async () => {
    const w = await mountFor(await seed(true))
    await w.find('[data-test="task-fields-toggle"]').trigger('click')
    expect(w.find('[data-test="task-rate"]').exists()).toBe(true)
    expect(w.findAll('.custom-field label').map((l) => l.text())).toEqual([
      'Ticket',
      'Notes',
      'Other',
    ])
  })

  it('offers to set up task fields when the workspace has none, and says nothing else', async () => {
    const w = await mountFor(await seed(false))
    await w.find('[data-test="task-fields-toggle"]').trigger('click')
    expect(w.find('[data-test="task-fields-set-up"]').text()).toBe('Set up task fields')
    expect(w.findAll('.custom-field')).toHaveLength(0)
  })

  it('saves a changed value and counts it', async () => {
    const task = await seed(true)
    const w = await mountFor(task)
    await w.find('[data-test="task-fields-toggle"]').trigger('click')
    const other = w.findAll('.custom-field input').at(-1)!
    await other.setValue('more')
    await other.trigger('blur')
    await flushPromises()
    expect(w.find('[data-test="task-fields-toggle"]').text()).toBe('Fields · 3')
  })

  it('says so and shows the stored value again when a save fails', async () => {
    const task = await seed(true)
    const w = await mountFor(task)
    await w.find('[data-test="task-fields-toggle"]').trigger('click')
    vi.spyOn(repo, 'setTaskFieldValue').mockRejectedValue(new Error('disk full'))
    const ticket = w.find<HTMLInputElement>('.custom-field input')
    await ticket.setValue('ABC-2')
    await ticket.trigger('blur')
    await flushPromises()
    expect(useToastsStore().items.map((t) => t.message)).toEqual([
      'Could not save the field: disk full',
    ])
    expect(w.find<HTMLInputElement>('.custom-field input').element.value).toBe('ABC-1')
  })

  it('loads the field definitions itself, whichever page opened it', async () => {
    const task = await seed(true)
    setActivePinia(createPinia()) // a page that never loaded them
    await useProjectsStore().loadAll()
    const w = await mountFor(task)
    expect(w.find('[data-test="task-fields-toggle"]').text()).toBe('Fields · 2')
  })
})
