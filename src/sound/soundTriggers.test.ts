// Which user actions sound: starting a timer and marking a task done.
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import { __setRepository, getRepository } from '@/storage'
import { useTimerStore } from '@/stores/timer'
import { useTasksStore } from '@/stores/tasks'
import { playSoundEffect } from './soundEffects'

vi.mock('./soundEffects', () => ({ playSoundEffect: vi.fn() }))
vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(async () => 'device-xyz') }))

async function seedTwoTasks(): Promise<[string, string]> {
  const repo = await getRepository()
  const p = await repo.createProject({ workspaceId: 'w1', name: 'Website', color: '#00ff00' })
  const a = await repo.createTask({ projectId: p.id, title: 'A' })
  const b = await repo.createTask({ projectId: p.id, title: 'B' })
  return [a.id, b.id]
}

describe('sound triggers', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    localStorage.clear()
    __setRepository(createMemoryAdapter())
    vi.mocked(playSoundEffect).mockClear()
  })

  // the start of work sounds, not every change to what runs
  it('sounds the start of a timer when nothing ran', async () => {
    const [a] = await seedTwoTasks()
    await useTimerStore().start(a, '')
    expect(vi.mocked(playSoundEffect).mock.calls).toEqual([['start']])
  })

  it('sounds a start alongside when nothing ran', async () => {
    const [a] = await seedTwoTasks()
    await useTimerStore().startAlongside(a, '')
    expect(vi.mocked(playSoundEffect).mock.calls).toEqual([['start']])
  })

  it('does not sound a task joining one already running', async () => {
    const [a, b] = await seedTwoTasks()
    const timer = useTimerStore()
    await timer.start(a, '')
    vi.mocked(playSoundEffect).mockClear()
    await timer.startAlongside(b, '')
    expect(playSoundEffect).not.toHaveBeenCalled()
  })

  it('does not sound a switch from a running task to another', async () => {
    const [a, b] = await seedTwoTasks()
    const timer = useTimerStore()
    await timer.start(a, '')
    vi.mocked(playSoundEffect).mockClear()
    await timer.start(b, '')
    expect(playSoundEffect).not.toHaveBeenCalled()
  })

  it('does not sound a stop', async () => {
    const [a] = await seedTwoTasks()
    const timer = useTimerStore()
    const entry = await timer.start(a, '')
    vi.mocked(playSoundEffect).mockClear()
    await timer.stop(entry.id)
    expect(playSoundEffect).not.toHaveBeenCalled()
  })

  it('sounds a task marked done, not one reopened', async () => {
    const [a] = await seedTwoTasks()
    const tasks = useTasksStore()
    await tasks.toggleDone(a, true)
    expect(vi.mocked(playSoundEffect).mock.calls).toEqual([['done']])
    vi.mocked(playSoundEffect).mockClear()
    await tasks.toggleDone(a, false)
    expect(playSoundEffect).not.toHaveBeenCalled()
  })

  it('does not sound a start that failed', async () => {
    const timer = useTimerStore()
    await expect(timer.start('no-such-task', '')).rejects.toThrow()
    expect(playSoundEffect).not.toHaveBeenCalled()
  })
})
