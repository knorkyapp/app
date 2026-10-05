import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mount, flushPromises, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createRouter, createMemoryHistory } from 'vue-router'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import { __setRepository, getRepository } from '@/storage'
import { useTimerStore } from '@/stores/timer'
import { useTasksStore } from '@/stores/tasks'
import { useViewStore } from '@/stores/view'
import { useDeviceStore } from '@/stores/device'
import { useProjectsStore } from '@/stores/projects'
import FloatingPlayer from './FloatingPlayer.vue'

const router = createRouter({
  history: createMemoryHistory(),
  routes: [
    { path: '/', component: { template: '<div />' } },
    { path: '/dashboard', component: { template: '<div />' } },
  ],
})

let pinia: ReturnType<typeof createPinia>
let alpha: string
let clientId: string
let wrapper: VueWrapper | null = null

async function mountIt() {
  wrapper = mount(FloatingPlayer, { global: { plugins: [pinia, router] } })
  // what the app has loaded before this bar ever shows
  await Promise.all([useTasksStore().loadAll(), useProjectsStore().load(), useDeviceStore().load()])
  await flushPromises()
  return wrapper
}

describe('FloatingPlayer', () => {
  beforeEach(async () => {
    pinia = createPinia()
    setActivePinia(pinia)
    __setRepository(createMemoryAdapter())
    localStorage.clear()
    const repo = await getRepository()
    const client = await repo.createClient({ name: 'Acme', color: '#ff0000', workspaceId: 'w1' })
    clientId = client.id
    const p = await repo.createProject({
      name: 'Website',
      color: '#00ff00',
      clientId,
      workspaceId: 'w1',
    })
    alpha = (await repo.createTask({ projectId: p.id, title: 'Alpha' })).id
  })
  afterEach(async () => {
    setActivePinia(pinia)
    const timer = useTimerStore()
    if (timer.runningEntries.length > 0) await timer.stopAll()
    wrapper?.unmount()
    wrapper = null
  })

  it('shows nothing while there is no task to play', async () => {
    const w = await mountIt()
    expect(w.find('[data-test="floating-player"]').exists()).toBe(false)
  })

  it('offers to play the last task, and starts it', async () => {
    useTimerStore().lastTaskId = alpha
    const w = await mountIt()

    expect(w.find('[data-test="floating-player-name"]').text()).toBe('Alpha')
    await w.find('[data-test="floating-player-toggle"]').trigger('click')
    await flushPromises()

    expect(useTimerStore().runningEntries.map((e) => e.taskId)).toEqual([alpha])
    expect(w.find('[data-test="floating-player"]').classes()).toContain('running')
  })

  /** Pause, not stop: the bar keeps the task, and the same button resumes it. */
  it('offers to pause the running task, and shows no clock', async () => {
    await useDeviceStore().load()
    await useTimerStore().start(alpha, '')
    const w = await mountIt()

    const toggle = w.find('[data-test="floating-player-toggle"]')
    expect(toggle.attributes('aria-label')).toBe('Pause timer')
    expect(w.find('[data-test="floating-player-pause"]').exists()).toBe(true)
    expect(w.find('.clock').exists()).toBe(false)
  })

  it('pauses the running task, keeping it ready to resume', async () => {
    await useDeviceStore().load()
    await useTimerStore().start(alpha, '')
    const w = await mountIt()

    await w.find('[data-test="floating-player-toggle"]').trigger('click')
    await flushPromises()

    expect(useTimerStore().runningEntries).toHaveLength(0)
    expect(w.find('[data-test="floating-player-name"]').text()).toBe('Alpha')
    expect(w.find('[data-test="floating-player-toggle"]').attributes('aria-label')).toBe(
      'Start timer',
    )
  })

  it('opens the task when its name is tapped', async () => {
    await router.push('/dashboard')
    await useDeviceStore().load()
    await useTimerStore().start(alpha, '')
    const w = await mountIt()

    await w.find('[data-test="floating-player-name"]').trigger('click')
    await flushPromises()

    expect(router.currentRoute.value.path).toBe('/')
    expect(useViewStore().selectedClientId).toBe(clientId)
  })
})
