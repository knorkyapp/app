import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { flushPromises, enableAutoUnmount } from '@vue/test-utils'
import { createPinia, setActivePinia, type Pinia } from 'pinia'
import { useClientsStore } from '@/stores/clients'
import { useProjectsStore } from '@/stores/projects'
import { useTasksStore } from '@/stores/tasks'
import { useTagsStore } from '@/stores/tags'
import ReportFilterBar from './ReportFilterBar.vue'
import type { Client, EntryQuery, Project, Tag, Task } from '@/domain/types'
import { mountAttached } from '@/components/ui/dialogTesting'

// A dialog left mounted would still answer Escape and hold the focus.
enableAutoUnmount(afterEach)

function client(id: string, name: string): Client {
  return {
    id,
    workspaceId: 'w1',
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
function project(id: string, name: string, clientId: string): Project {
  return {
    id,
    workspaceId: 'w1',
    clientId,
    name,
    color: '#1f9d57',
    hourlyRateCents: null,
    defaultTaskType: 'timed',
    archived: false,
    createdAt: '',
    updatedAt: '',
    deletedAt: null,
  }
}
function task(id: string, projectId: string, title: string): Task {
  return {
    id,
    projectId,
    parentId: null,
    title,
    estimateMinutes: null,
    billable: true,
    done: false,
    taskType: 'timed',
    dueDate: null,
    starred: false,
    myDay: null,
    notes: '',
    tagIds: [] as string[],
    sortOrder: 0,
    hourlyRateCents: null,
    createdAt: '',
    updatedAt: '',
    deletedAt: null,
  }
}
function tag(id: string, name: string): Tag {
  return {
    id,
    workspaceId: 'w1',
    name,
    color: '#e83257',
    archived: false,
    createdAt: '',
    updatedAt: '',
    deletedAt: null,
  }
}

const fixtureClient = client('c1', 'Acme')
const fixtureProject = project('p1', 'Website', 'c1')
const fixtureTask = task('t1', 'p1', 'Build')
// a second task so the picker's filtering can be observed rather than inferred
// from an empty list
const fixtureTask2 = task('t2', 'p1', 'Deploy the thing')
const fixtureTag = tag('g1', 'Urgent')

function seedStores(): Pinia {
  const pinia = createPinia()
  setActivePinia(pinia)

  // The report page only ever calls `loadAll()`, which populates `lookup` (not
  // `items`/`allItems`) — seed the same field the component actually reads.
  const clients = useClientsStore()
  clients.lookup = new Map([[fixtureClient.id, fixtureClient]])

  const projects = useProjectsStore()
  projects.lookup = new Map([[fixtureProject.id, fixtureProject]])

  const tasks = useTasksStore()
  tasks.lookup = new Map([
    [fixtureTask.id, fixtureTask],
    [fixtureTask2.id, fixtureTask2],
  ])

  const tags = useTagsStore()
  tags.lookup = new Map([[fixtureTag.id, fixtureTag]])

  return pinia
}

function baseQuery(): EntryQuery {
  return { from: '2026-08-01T00:00:00.000Z', to: '2026-09-01T00:00:00.000Z' }
}

function mountFilterBar(overrides: { query?: Partial<EntryQuery> } = {}) {
  const pinia = seedStores()
  return mountAttached(ReportFilterBar, {
    props: { query: { ...baseQuery(), ...overrides.query } },
    global: { plugins: [pinia] },
  })
}

beforeEach(() => setActivePinia(createPinia()))

describe('ReportFilterBar', () => {
  it('emits a query with the chosen client added', async () => {
    const wrapper = mountFilterBar()
    await wrapper.find('[data-test="filter-client"]').setValue('c1')
    expect(wrapper.emitted('update:query')?.at(-1)?.[0]).toMatchObject({ clientIds: ['c1'] })
  })

  it('emits a query with the filter removed when its chip is dismissed', async () => {
    const wrapper = mountFilterBar({ query: { clientIds: ['c1'] } })
    await wrapper.find('[data-test="chip-remove-client-c1"]').trigger('click')
    expect(wrapper.emitted('update:query')?.at(-1)?.[0]).toMatchObject({ clientIds: [] })
  })

  it('cycles billable through both / billable only / non-billable only', async () => {
    const wrapper = mountFilterBar()
    await wrapper.find('[data-test="filter-billable"]').setValue('true')
    expect(wrapper.emitted('update:query')?.at(-1)?.[0]).toMatchObject({ billable: true })
    await wrapper.find('[data-test="filter-billable"]').setValue('')
    const emitted = wrapper.emitted('update:query')?.at(-1)?.[0] as EntryQuery
    expect(emitted.billable).toBeUndefined()
  })

  it('never mutates the query it was given', async () => {
    const query = { clientIds: ['c1'] }
    const wrapper = mountFilterBar({ query })
    await wrapper.find('[data-test="chip-remove-client-c1"]').trigger('click')
    expect(query.clientIds).toEqual(['c1'])
  })

  // A burst of keystrokes must not fire a URL write (and so a report
  // reload) per keystroke — the text filter's emit is debounced.
  describe('text filter debouncing', () => {
    beforeEach(() => vi.useFakeTimers())
    afterEach(() => vi.useRealTimers())

    it('does not emit immediately on each keystroke', async () => {
      const wrapper = mountFilterBar()
      const input = wrapper.find('[data-test="filter-text"]')
      await input.setValue('p')
      await input.setValue('pa')
      await input.setValue('par')
      expect(wrapper.emitted('update:query')).toBeUndefined()
    })

    it('emits once, with the final value, after the debounce settles', async () => {
      const wrapper = mountFilterBar()
      const input = wrapper.find('[data-test="filter-text"]')
      await input.setValue('p')
      await input.setValue('pa')
      await input.setValue('parser')

      vi.advanceTimersByTime(300)
      await wrapper.vm.$nextTick()

      const emissions = wrapper.emitted('update:query') ?? []
      expect(emissions).toHaveLength(1)
      expect(emissions[0][0]).toMatchObject({ text: 'parser' })
    })
  })
})

// The task filter is a search modal, not a <select>: option width follows the
// longest title, and one long task name would stretch the whole row (which
// also has to fit a 380px side panel).
describe('ReportFilterBar task picker', () => {
  it('opens the picker instead of rendering a dropdown of every task', async () => {
    const wrapper = mountFilterBar()
    expect(wrapper.find('[data-test="task-picker"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="filter-task"]').element.tagName).toBe('BUTTON')

    await wrapper.find('[data-test="filter-task"]').trigger('click')
    await flushPromises()

    expect(wrapper.find('[data-test="task-picker"]').exists()).toBe(true)
  })

  it('emits the query with the picked task and closes', async () => {
    const wrapper = mountFilterBar()
    await wrapper.find('[data-test="filter-task"]').trigger('click')
    await flushPromises()

    await wrapper.find('[data-test="task-picker-result"]').trigger('click')
    await flushPromises()

    expect(wrapper.emitted('update:query')?.at(-1)?.[0]).toMatchObject({ taskIds: ['t1'] })
    expect(wrapper.find('[data-test="task-picker"]').exists()).toBe(false)
  })

  it('does not offer a task that is already filtered on', async () => {
    const wrapper = mountFilterBar({ query: { taskIds: ['t1'] } })
    await wrapper.find('[data-test="filter-task"]').trigger('click')
    await flushPromises()

    // the other task is still offered, so this proves filtering rather than an
    // empty picker
    const rows = wrapper.findAll('[data-test="task-picker-result"]')
    expect(rows).toHaveLength(1)
    expect(rows[0].text()).toContain('Deploy the thing')
    expect(rows[0].text()).not.toContain('Build')
  })

  it('narrows the list as you type', async () => {
    const wrapper = mountFilterBar()
    await wrapper.find('[data-test="filter-task"]').trigger('click')
    await flushPromises()
    expect(wrapper.findAll('[data-test="task-picker-result"]')).toHaveLength(2)

    await wrapper.find('[data-test="task-picker-input"]').setValue('deploy')
    await flushPromises()

    const rows = wrapper.findAll('[data-test="task-picker-result"]')
    expect(rows).toHaveLength(1)
    expect(rows[0].text()).toContain('Deploy the thing')
  })
})
