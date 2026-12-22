import { describe, it, expect, beforeEach, afterEach, onTestFinished } from 'vitest'
import { flushPromises, enableAutoUnmount } from '@vue/test-utils'
import { mountAttached, pressEscape, pressTab, settle } from '@/components/ui/dialogTesting'
import { createPinia, setActivePinia } from 'pinia'
import { createRouter, createMemoryHistory, type Router } from 'vue-router'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import { __setRepository } from '@/storage'
import TaskDrawer from './TaskDrawer.vue'
import type { Task } from '@/domain/types'

// A dialog left mounted would still answer Escape and hold the focus.
enableAutoUnmount(afterEach)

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
    tagIds: [],
    sortOrder: 0,
    hourlyRateCents: null,
    createdAt: '2026-06-09T10:00:00.000Z',
    updatedAt: '2026-06-09T10:00:00.000Z',
    deletedAt: null,
    ...over,
  }
}

const router: Router = createRouter({
  history: createMemoryHistory(),
  routes: [
    { path: '/', component: { template: '<div />' } },
    { path: '/task/:id/edit', component: { template: '<div />' } },
  ],
})

function mountDrawer(task: Task) {
  const pinia = createPinia()
  setActivePinia(pinia)
  return mountAttached(TaskDrawer, { props: { task }, global: { plugins: [pinia, router] } })
}

describe('TaskDrawer', () => {
  beforeEach(() => setActivePinia(createPinia()))

  it('edits the tracked time from inside the drawer', async () => {
    __setRepository(createMemoryAdapter())
    const wrapper = mountDrawer(makeTask())
    await flushPromises()

    await wrapper.find('[data-test="task-total"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-test="edit-time-modal"]').exists()).toBe(true)
    __setRepository(null)
  })

  it('renders the task details content', () => {
    const wrapper = mountDrawer(makeTask())
    expect(wrapper.find('[data-test="task-drawer"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="drawer-title"]').text()).toBe('Build')
  })

  it('emits close from the close button', async () => {
    const wrapper = mountDrawer(makeTask())
    await wrapper.find('[data-test="drawer-close"]').trigger('click')
    expect(wrapper.emitted('close')).toHaveLength(1)
  })

  it('closes on Back instead of leaving the page under it', async () => {
    const wrapper = mountDrawer(makeTask())
    const popped = new Promise((r) => window.addEventListener('popstate', r, { once: true }))
    window.history.back()
    await popped
    expect(wrapper.emitted('close')).toHaveLength(1)
  })

  it('navigates to the full edit page and closes on the open-full button', async () => {
    const wrapper = mountDrawer(makeTask({ id: 't42' }))
    await wrapper.find('[data-test="drawer-open-full"]').trigger('click')
    await flushPromises()
    expect(wrapper.emitted('close')).toHaveLength(1)
    expect(router.currentRoute.value.path).toBe('/task/t42/edit')
  })
})

describe('TaskDrawer, the keyboard', () => {
  beforeEach(() => setActivePinia(createPinia()))

  // the task's row, which opened the drawer
  async function openFromRow(task = makeTask()) {
    const row = document.createElement('button')
    document.body.appendChild(row)
    onTestFinished(() => row.remove())
    row.focus()
    const wrapper = mountDrawer(task)
    await settle()
    return { wrapper, row, drawer: wrapper.get('[data-test="task-drawer"]').element }
  }

  it('is a modal dialog named by its task', async () => {
    const { drawer } = await openFromRow(makeTask({ title: 'Write the report' }))
    expect(drawer.getAttribute('role')).toBe('dialog')
    expect(drawer.getAttribute('aria-modal')).toBe('true')
    const title = document.getElementById(drawer.getAttribute('aria-labelledby')!)
    expect(title?.textContent).toBe('Write the report')
  })

  it('takes the focus and keeps Tab inside', async () => {
    const { wrapper, drawer } = await openFromRow()
    const first = wrapper.get<HTMLElement>('[data-test="drawer-open-full"]').element
    expect(document.activeElement).toBe(first)
    pressTab(first, { shift: true })
    expect(drawer.contains(document.activeElement)).toBe(true)
    expect(document.activeElement).not.toBe(first)
    pressTab(document.activeElement!)
    expect(document.activeElement).toBe(first)
  })

  it('closes on Escape and gives the focus back to the row', async () => {
    const { wrapper, row } = await openFromRow()
    pressEscape(document.activeElement!)
    await settle()
    expect(wrapper.emitted('close')).toHaveLength(1)
    // the parent removes it on close
    wrapper.unmount()
    await settle()
    expect(document.activeElement).toBe(row)
  })

  it('closes on a click on the backdrop, not on one inside', async () => {
    const { wrapper, drawer } = await openFromRow()
    await wrapper.get('[data-test="drawer-title"]').trigger('click')
    expect(wrapper.emitted('close')).toBeUndefined()
    drawer.parentElement!.click()
    expect(wrapper.emitted('close')).toHaveLength(1)
  })

  it('closes only the time dialog opened from it on Escape', async () => {
    __setRepository(createMemoryAdapter())
    const { wrapper } = await openFromRow()
    await wrapper.get('[data-test="task-total"]').trigger('click')
    await settle()
    expect(wrapper.find('[data-test="edit-time-modal"]').exists()).toBe(true)
    pressEscape(document.activeElement!)
    await settle()
    expect(wrapper.find('[data-test="edit-time-modal"]').exists()).toBe(false)
    expect(wrapper.emitted('close')).toBeUndefined()
    __setRepository(null)
  })

  it('leaves Escape to the name being edited: it keeps the old name, the drawer stays', async () => {
    const { wrapper } = await openFromRow()
    await wrapper.get('[data-test="drawer-title"]').trigger('click')
    const input = wrapper.get<HTMLTextAreaElement>('textarea[data-test="drawer-title"]')
    await input.setValue('Renamed')
    pressEscape(input.element)
    await settle()
    expect(wrapper.find('textarea[data-test="drawer-title"]').exists()).toBe(false)
    expect(wrapper.get('[data-test="drawer-title"]').text()).toBe('Build')
    expect(wrapper.emitted('close')).toBeUndefined()
  })

  it('leaves Escape to the description being edited: it puts the text back, the drawer stays', async () => {
    const repo = createMemoryAdapter()
    __setRepository(repo)
    const { id: projectId } = await repo.createProject({
      name: 'P',
      color: '#00ff00',
      workspaceId: 'w1',
    })
    const { wrapper } = await openFromRow(
      await repo.createTask({ projectId, title: 'Build', notes: 'hello' }),
    )
    await wrapper.get('[data-test="md-view"]').trigger('click')
    const input = wrapper.get<HTMLTextAreaElement>('[data-test="md-input"]')
    await input.setValue('scribbled over')
    pressEscape(input.element)
    await settle()
    expect(wrapper.find('[data-test="md-input"]').exists()).toBe(false)
    expect(wrapper.get('[data-test="md-view"]').text()).toBe('hello')
    expect(wrapper.emitted('close')).toBeUndefined()
  })
})

describe('TaskDrawer, deleting the task', () => {
  it('closes once the task is deleted', async () => {
    __setRepository(createMemoryAdapter())
    const wrapper = mountDrawer(makeTask())
    await flushPromises()
    wrapper.findComponent({ name: 'TaskDetails' }).vm.$emit('deleted')
    expect(wrapper.emitted('close')).toHaveLength(1)
    __setRepository(null)
  })
})
