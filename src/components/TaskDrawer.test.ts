import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { flushPromises, enableAutoUnmount } from '@vue/test-utils'
import { mountAttached } from '@/components/ui/dialogTesting'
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
    notes: 'hello',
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
