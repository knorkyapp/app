import { describe, it, expect, beforeEach, vi } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import { __setRepository, getRepository } from '@/storage'
import { useClientsStore } from './clients'
import { useProjectsStore } from './projects'
import { useTasksStore } from './tasks'
import { useTimerStore } from './timer'

vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn(async (cmd: string) => {
    if (cmd === 'device_id') return 'device-xyz'
    throw new Error(`unexpected command: ${cmd}`)
  }),
}))

/** A client with one task, and a task of no client's, both running. */
async function seed() {
  const repo = await getRepository()
  const c = await repo.createClient({ workspaceId: 'w1', name: 'Acme', color: '#ff0000' })
  const p = await repo.createProject({
    workspaceId: 'w1',
    name: 'Site',
    color: '#00ff00',
    clientId: c.id,
  })
  const own = await repo.createProject({ workspaceId: 'w1', name: 'Own', color: '#0000ff' })
  const theirs = await repo.createTask({ projectId: p.id, title: 'Theirs' })
  const mine = await repo.createTask({ projectId: own.id, title: 'Mine' })
  const timer = useTimerStore()
  await timer.start(theirs.id, '')
  await timer.startAlongside(mine.id, '')
  return { clientId: c.id, projectId: p.id, theirs: theirs.id, mine: mine.id, timer }
}

const running = () => useTimerStore().runningEntries.map((e) => e.taskId)

describe('archiving ends the work under it', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    __setRepository(createMemoryAdapter())
    localStorage.clear()
  })

  it('a client: its timer stops and its task is done; other timers run on', async () => {
    const s = await seed()
    await useClientsStore().archive(s.clientId)
    expect(running()).toEqual([s.mine])
    const tasks = useTasksStore()
    expect(tasks.lookup.get(s.theirs)?.done).toBe(true)
    expect(tasks.lookup.get(s.mine)?.done).toBe(false)
  })

  it('a project: the same, for that project', async () => {
    const s = await seed()
    await useProjectsStore().archive(s.projectId)
    expect(running()).toEqual([s.mine])
    expect(useTasksStore().lookup.get(s.theirs)?.done).toBe(true)
  })

  it('stops a timer another device runs for the client', async () => {
    const repo = await getRepository()
    const c = await repo.createClient({ workspaceId: 'w1', name: 'Acme', color: '#ff0000' })
    const p = await repo.createProject({
      workspaceId: 'w1',
      name: 'Site',
      color: '#00ff00',
      clientId: c.id,
    })
    const t = await repo.createTask({ projectId: p.id, title: 'Theirs' })
    await repo.startTimer(t.id, '', 'other-device')
    await useTimerStore().init()
    expect(running()).toEqual([t.id])
    await useClientsStore().archive(c.id)
    expect(running()).toEqual([])
    expect(await repo.getRunningEntries()).toEqual([])
  })
})
