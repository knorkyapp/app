import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import { __setRepository, getRepository } from '@/storage'
import { useTimerStore } from '@/stores/timer'
import { useTasksStore } from '@/stores/tasks'
import { useDeviceStore } from '@/stores/device'
import { useGroupTimer } from './useGroupTimer'

let head: string
let first: string
let second: string
let other: string

beforeEach(async () => {
  setActivePinia(createPinia())
  __setRepository(createMemoryAdapter())
  localStorage.clear()
  const repo = await getRepository()
  const client = await repo.createClient({ name: 'Acme', color: '#ff0000', workspaceId: 'w1' })
  const p = await repo.createProject({
    name: 'Website',
    color: '#00ff00',
    clientId: client.id,
    workspaceId: 'w1',
  })
  const create = async (title: string) => (await repo.createTask({ projectId: p.id, title })).id
  head = await create('Launch')
  first = await create('Brief')
  second = await create('Designs')
  other = await create('Footer')
  const tasks = useTasksStore()
  await tasks.loadAll()
  await tasks.move(first, head, 'group')
  await tasks.move(second, head, 'group')
  await tasks.loadAll()
  await useDeviceStore().load()
})

afterEach(async () => {
  const timer = useTimerStore()
  if (timer.runningEntries.length > 0) await timer.stopAll()
})

const running = () =>
  useTimerStore()
    .runningEntries.map((e) => e.taskId)
    .sort()

describe('useGroupTimer', () => {
  it('starts the head and every open task in its group, and only those', async () => {
    const timer = useTimerStore()
    await timer.start(other, '') // a switch, like any start: the other one stops
    const group = useGroupTimer(async () => {})

    await group.playGroup(head)

    expect(running()).toEqual([head, first, second].sort())
    expect(group.isGroupRunning(head)).toBe(true)
  })

  it('leaves a done task in the group alone', async () => {
    await useTasksStore().toggleDone(second, true)
    await useTasksStore().loadAll()
    const group = useGroupTimer(async () => {})

    await group.playGroup(head)

    expect(running()).toEqual([head, first].sort())
    expect(useTasksStore().lookup.get(second)?.done).toBe(true)
  })

  it('stops the group once all of it runs, and keeps other timers going', async () => {
    const group = useGroupTimer(async () => {})
    await group.playGroup(head)
    await useTimerStore().startAlongside(other, '')

    await group.playGroup(head)

    expect(running()).toEqual([other])
    expect(group.isGroupRunning(head)).toBe(false)
  })

  it('a group with only some tasks running starts the rest', async () => {
    await useTimerStore().start(first, '')
    const group = useGroupTimer(async () => {})
    expect(group.isGroupRunning(head)).toBe(false)

    await group.playGroup(head)

    expect(running()).toEqual([head, first, second].sort())
  })

  it('reloads the totals after either', async () => {
    const reload = vi.fn(async () => {})
    const group = useGroupTimer(reload)
    await group.playGroup(head)
    await group.playGroup(head)
    expect(reload).toHaveBeenCalledTimes(2)
  })
})
