import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mount, flushPromises, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia, type Pinia } from 'pinia'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import { __setRepository, getRepository } from '@/storage'
import { useTimerStore } from '@/stores/timer'
import { useTasksStore } from '@/stores/tasks'
import { useProjectsStore } from '@/stores/projects'
import { useClientsStore } from '@/stores/clients'
import type { Task } from '@/domain/types'
import TaskPlayer from './TaskPlayer.vue'

let pinia: Pinia
let task: Task
let other: Task

/** Load the stores the player reads from, then mount it for `t`. */
async function mountFor(t: Task): Promise<VueWrapper> {
  const tasks = useTasksStore()
  const projects = useProjectsStore()
  const clients = useClientsStore()
  await Promise.all([tasks.loadAll(), tasks.loadTotals(), projects.loadAll(), clients.loadAll()])
  const wrapper = mount(TaskPlayer, { props: { task: t }, global: { plugins: [pinia] } })
  await flushPromises()
  return wrapper
}

describe('TaskPlayer', () => {
  beforeEach(async () => {
    pinia = createPinia()
    setActivePinia(pinia)
    __setRepository(createMemoryAdapter())
    localStorage.clear()
    const repo = await getRepository()
    const c = await repo.createClient({ name: 'Acme', color: '#ff0000', workspaceId: 'w1' })
    const p = await repo.createProject({
      name: 'Website',
      color: '#00ff00',
      clientId: c.id,
      workspaceId: 'w1',
    })
    task = await repo.createTask({ projectId: p.id, title: 'Build login page' })
    other = await repo.createTask({ projectId: p.id, title: 'Fix navbar' })
  })

  afterEach(async () => {
    vi.useRealTimers()
    setActivePinia(pinia)
    await useTimerStore().stopAll()
    __setRepository(null)
  })

  it('shows the task title and the client · project artist line', async () => {
    const wrapper = await mountFor(task)
    expect(wrapper.find('[data-test="player-title"]').text()).toBe('Build login page')
    expect(wrapper.find('[data-test="player-artist"]').text()).toBe('Acme · Website')
  })

  it('starts this task on play, stopping whatever else was running', async () => {
    const timer = useTimerStore()
    await timer.start(other.id, '')
    const wrapper = await mountFor(task)

    await wrapper.find('[data-test="player-toggle"]').trigger('click')
    await flushPromises()

    expect(timer.runningEntries.map((e) => e.taskId)).toEqual([task.id])
  })

  it('stops the task when it is already running', async () => {
    const timer = useTimerStore()
    await timer.start(task.id, '')
    const wrapper = await mountFor(task)
    const stopIcon = () => wrapper.find('[data-test="player-toggle"] [data-test="stop-icon"]')
    expect(stopIcon().exists()).toBe(true)

    await wrapper.find('[data-test="player-toggle"]').trigger('click')
    await flushPromises()

    expect(timer.runningEntries).toHaveLength(0)
    expect(stopIcon().exists()).toBe(false)
  })

  it('task page player has no controls for a todo', async () => {
    await useTimerStore().start(other.id, '') // another task runs: alongside would show
    const wrapper = await mountFor({ ...task, taskType: 'todo' })

    expect(wrapper.find('[data-test="player-toggle"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="player-alongside"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="player-session"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="player-total"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="player-title"]').text()).toBe('Build login page')
  })

  it('a done todo can still be reopened from its page', async () => {
    const wrapper = await mountFor({ ...task, taskType: 'todo', done: true })
    expect(wrapper.find('[data-test="player-reopen"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="player-toggle"]').exists()).toBe(false)
  })

  it('hides track-alongside unless another task is running', async () => {
    const wrapper = await mountFor(task)
    expect(wrapper.find('[data-test="player-alongside"]').exists()).toBe(false)
  })

  it('hides track-alongside while this task is the running one', async () => {
    await useTimerStore().start(task.id, '')
    const wrapper = await mountFor(task)
    expect(wrapper.find('[data-test="player-alongside"]').exists()).toBe(false)
  })

  it('names track-alongside and play by aria-label, with no title', async () => {
    await useTimerStore().start(other.id, '')
    const wrapper = await mountFor(task)
    const alongside = wrapper.get('[data-test="player-alongside"]')
    expect(alongside.attributes('aria-label')).toBe('Track alongside')
    expect(alongside.attributes('title')).toBeUndefined()
    const play = wrapper.get('[data-test="player-toggle"]')
    expect(play.attributes('aria-label')).toBe('Start timer for Build login page')
    expect(play.attributes('title')).toBeUndefined()
  })

  it('tracks alongside without stopping the other task', async () => {
    const timer = useTimerStore()
    await timer.start(other.id, '')
    const wrapper = await mountFor(task)

    await wrapper.find('[data-test="player-alongside"]').trigger('click')
    await flushPromises()

    expect(timer.runningEntries.map((e) => e.taskId).sort()).toEqual([other.id, task.id].sort())
  })

  it('shows the credited session time and the lifetime total', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const timer = useTimerStore()
    const tasks = useTasksStore()
    const entry = await timer.start(task.id, '')
    vi.setSystemTime(Date.now() + 5_000) // five seconds into the session
    const wrapper = await mountFor(task)
    tasks.totals = new Map([[task.id, 3600]]) // 1h of finished entries
    await flushPromises()

    // credited, not wall-clock: under a minute BlinkingClock renders "NNs"
    const now = Date.now()
    const credited = timer.liveCreditedFor(entry.id, now)
    expect(wrapper.find('[data-test="player-session"]').text()).toBe(
      `${Math.floor(credited / 1000)}s`,
    )
    expect(wrapper.find('[data-test="player-session"]').attributes('title')).toContain(
      'This session',
    )
    expect(wrapper.find('[data-test="player-total"]').text()).toContain('1h')
  })

  it('renames the task from its name', async () => {
    const wrapper = await mountFor(task)
    await wrapper.find('[data-test="player-title"]').trigger('click')
    const field = wrapper.find('[data-test="player-title"]')
    expect(field.element.tagName).toBe('TEXTAREA')
    await field.setValue('Renamed')
    await field.trigger('blur')
    await flushPromises()

    const repo = await getRepository()
    expect((await repo.listTasks()).find((t) => t.id === task.id)?.title).toBe('Renamed')
  })

  it('shows no session clock when the task is not running', async () => {
    const wrapper = await mountFor(task)
    expect(wrapper.find('[data-test="player-session"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="player-total"]').exists()).toBe(true)
  })

  it('offers reopen instead of play while the task is done', async () => {
    const repo = await getRepository()
    const done = await repo.updateTask({ ...task, done: true }, task)
    const wrapper = await mountFor(done)

    expect(wrapper.find('[data-test="player-reopen"]').exists()).toBe(true)
    const reopen = wrapper.get('[data-test="player-reopen"]')
    expect(reopen.attributes('aria-label')).toBe('Mark not done')
    expect(reopen.attributes('title')).toBeUndefined()
    expect(wrapper.find('[data-test="player-toggle"]').exists()).toBe(false)
  })

  it('reopens the task without starting the timer', async () => {
    const repo = await getRepository()
    const done = await repo.updateTask({ ...task, done: true }, task)
    const timer = useTimerStore()
    const tasks = useTasksStore()
    const wrapper = await mountFor(done)

    await wrapper.find('[data-test="player-reopen"]').trigger('click')
    await flushPromises()

    expect(tasks.lookup.get(task.id)?.done).toBe(false)
    expect(timer.runningEntries).toHaveLength(0)
  })

  it('shows play once the task is open again', async () => {
    const repo = await getRepository()
    const done = await repo.updateTask({ ...task, done: true }, task)
    const wrapper = await mountFor(done)

    await wrapper.setProps({ task: { ...done, done: false } })
    await flushPromises()

    expect(wrapper.find('[data-test="player-toggle"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="player-reopen"]').exists()).toBe(false)
  })

  it('hides track-alongside on a done task, even while another one runs', async () => {
    const repo = await getRepository()
    const done = await repo.updateTask({ ...task, done: true }, task)
    await useTimerStore().start(other.id, '')
    const wrapper = await mountFor(done)

    expect(wrapper.find('[data-test="player-alongside"]').exists()).toBe(false)
  })

  it('marks the session as running on another device', async () => {
    const repo = await getRepository()
    const timer = useTimerStore()
    await repo.startTimer(task.id, '', 'device-b') // running elsewhere, not started here
    await timer.init()
    const wrapper = await mountFor(task)

    const marker = wrapper.find('[data-test="running-elsewhere"]')
    expect(marker.exists()).toBe(true)
    expect(marker.attributes('aria-label')).toBe('Running on another device')
  })

  it('says the AI assistant started the session', async () => {
    const repo = await getRepository()
    const timer = useTimerStore()
    await repo.startTimer(task.id, '', 'ai-assistant') // started through the MCP server
    await timer.init()
    const wrapper = await mountFor(task)

    const marker = wrapper.find('[data-test="running-elsewhere"]')
    expect(marker.attributes('aria-label')).toBe('Started by your AI assistant')
    expect(marker.attributes('title')).toBe('Started by your AI assistant')
    // an icon, not the words: they are long and crowd the player
    expect(marker.text()).toBe('')
    expect(marker.find('svg').exists()).toBe(true)
  })

  it('does not mark the session when this device owns it', async () => {
    const timer = useTimerStore()
    await timer.start(task.id, '')
    const wrapper = await mountFor(task)

    expect(wrapper.find('[data-test="running-elsewhere"]').exists()).toBe(false)
  })
})
