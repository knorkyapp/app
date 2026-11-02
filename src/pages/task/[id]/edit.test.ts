import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { flushPromises, enableAutoUnmount } from '@vue/test-utils'
import { mountAttached } from '@/components/ui/dialogTesting'
import { createPinia, setActivePinia, type Pinia } from 'pinia'
import { createRouter, createMemoryHistory, type Router } from 'vue-router'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import { __setRepository, getRepository } from '@/storage'
import { useBreadcrumbsStore } from '@/stores/breadcrumbs'
import EditTask from './edit.vue'

// A dialog left mounted would still answer Escape and hold the focus.
enableAutoUnmount(afterEach)

const router: Router = createRouter({
  history: createMemoryHistory(),
  routes: [
    { path: '/', component: { template: '<div />' } },
    { path: '/clients', component: { template: '<div />' } },
    { path: '/task/:id/edit', component: EditTask },
  ],
})

async function mountAt(id: string, pinia: Pinia) {
  await router.push(`/task/${id}/edit`)
  await router.isReady()
  const wrapper = mountAttached(EditTask, { global: { plugins: [pinia, router] } })
  await flushPromises()
  return wrapper
}

describe('Edit task page', () => {
  let pinia: Pinia
  let taskId: string

  beforeEach(async () => {
    pinia = createPinia()
    setActivePinia(pinia)
    __setRepository(createMemoryAdapter())
    const repo = await getRepository()
    const c = await repo.createClient({ name: 'Acme', color: '#ff0000', workspaceId: 'w1' })
    const p = await repo.createProject({
      name: 'Website',
      color: '#00ff00',
      clientId: c.id,
      workspaceId: 'w1',
    })
    taskId = (await repo.createTask({ projectId: p.id, title: 'Build login' })).id
  })
  afterEach(() => __setRepository(null))

  it('renders the task details and breadcrumbs for a valid id', async () => {
    const wrapper = await mountAt(taskId, pinia)
    expect(useBreadcrumbsStore().items.map((c) => c.label)).toContain('Acme')
    // the player names the task; the details card below does not repeat it
    expect(wrapper.find('[data-test="player-title"]').text()).toBe('Build login')
    expect(wrapper.find('[data-test="drawer-title"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="task-description"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="task-missing"]').exists()).toBe(false)
  })

  it('shows a not-found card for an unknown id', async () => {
    const wrapper = await mountAt('nope', pinia)
    expect(wrapper.find('[data-test="task-missing"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="drawer-title"]').exists()).toBe(false)
  })

  it('renders the transport player above the details card', async () => {
    const wrapper = await mountAt(taskId, pinia)
    const player = wrapper.find('[data-test="task-player"]')
    expect(player.exists()).toBe(true)
    expect(player.find('[data-test="player-title"]').text()).toBe('Build login')

    const html = wrapper.html()
    expect(html.indexOf('task-player')).toBeLessThan(html.indexOf('task-description'))
  })

  it('requires reopening a done task before it can be played', async () => {
    const repo = await getRepository()
    await repo.setTaskDone(taskId, true)
    const wrapper = await mountAt(taskId, pinia)

    expect(wrapper.find('[data-test="player-toggle"]').exists()).toBe(false)

    await wrapper.find('[data-test="player-reopen"]').trigger('click')
    await flushPromises()

    expect(wrapper.find('[data-test="player-reopen"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="player-toggle"]').exists()).toBe(true)
  })

  it('does not render the player for an unknown id', async () => {
    const wrapper = await mountAt('nope', pinia)
    expect(wrapper.find('[data-test="task-player"]').exists()).toBe(false)
  })

  it('leaves for the tasks page once the task is deleted from its details', async () => {
    const wrapper = await mountAt(taskId, pinia)
    await wrapper.get('[data-test="task-delete"]').trigger('click')
    await wrapper.get('[data-test="confirm-ok"]').trigger('click')
    await flushPromises()

    expect(router.currentRoute.value.path).toBe('/')
    expect((await (await getRepository()).listTasks()).some((t) => t.id === taskId)).toBe(false)
  })
})
