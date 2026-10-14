import { describe, it, expect, beforeEach, vi } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import { __setRepository, getRepository } from '@/storage'
import { useClientsStore } from './clients'
import { useProjectsStore } from './projects'
import { useTasksStore } from './tasks'
import { useTimerStore } from './timer'
import { useOfferedTask } from '@/composables/useOfferedTask'
import { useTimerControls } from '@/composables/useTimerControls'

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
  // as the app does at launch: the player reads both lookups
  await Promise.all([useProjectsStore().loadAll(), useClientsStore().loadAll()])
  const timer = useTimerStore()
  await timer.start(theirs.id, '')
  await timer.startAlongside(mine.id, '')
  return { clientId: c.id, projectId: p.id, theirs: theirs.id, mine: mine.id, timer }
}

const running = () => useTimerStore().runningEntries.map((e) => e.taskId)

describe('archiving stops the work under it', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    __setRepository(createMemoryAdapter())
    localStorage.clear()
  })

  it('a client: its timer stops, its task stays open but is not offered; others run on', async () => {
    const s = await seed()
    await useClientsStore().archive(s.clientId)
    expect(running()).toEqual([s.mine])
    const tasks = useTasksStore()
    await tasks.loadAll()
    expect(tasks.lookup.get(s.theirs)?.done).toBe(false)
    const offered = useOfferedTask()
    expect(offered(s.theirs)).toBe(false)
    expect(offered(s.mine)).toBe(true)
  })

  it('a project: the same, for that project', async () => {
    const s = await seed()
    await useProjectsStore().archive(s.projectId)
    expect(running()).toEqual([s.mine])
    await useTasksStore().loadAll()
    expect(useTasksStore().lookup.get(s.theirs)?.done).toBe(false)
    expect(useOfferedTask()(s.theirs)).toBe(false)
  })

  it('the player does not offer to resume the archived client’s task', async () => {
    const s = await seed()
    const timer = useTimerStore()
    await timer.stop(timer.runningEntries.find((e) => e.taskId === s.mine)!.id)
    await useClientsStore().archive(s.clientId)
    await useTasksStore().loadAll()
    const controls = useTimerControls()
    expect(controls.anyRunning.value).toBe(false)
    // it was the last task started, so Play would pick it without the filter
    expect(useTimerStore().lastTaskId).toBe(s.theirs)
    expect(controls.startId.value).not.toBe(s.theirs)
    expect(controls.displayId.value).not.toBe(s.theirs)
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
