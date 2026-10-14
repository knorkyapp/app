import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import { __setRepository, getRepository } from '@/storage'
import { useTimerStore } from './timer'

// A restore freezes timer writes: a heartbeat landing after the restore's
// commit would write live time into a restored, finished entry.

vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn(async (cmd: string) => {
    if (cmd === 'device_id') return 'this-device'
    throw new Error(`unexpected command: ${cmd}`)
  }),
}))

describe('freezing timer writes', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    __setRepository(createMemoryAdapter())
    localStorage.clear()
  })
  afterEach(() => vi.useRealTimers())

  async function runningTimer() {
    const repo = await getRepository()
    const p = await repo.createProject({ workspaceId: 'w1', name: 'P', color: '#00ff00' })
    const t = await repo.createTask({ projectId: p.id, title: 'T' })
    const timer = useTimerStore()
    await timer.init()
    await timer.start(t.id, '')
    return { repo, timer }
  }

  it('banks nothing while frozen, and again once thawed', async () => {
    const { repo, timer } = await runningTimer()
    const bank = vi.spyOn(repo, 'setEntryDuration')

    const thaw = await timer.freezeWrites()
    await timer.persistRunning()
    expect(bank).not.toHaveBeenCalled()

    thaw()
    await timer.persistRunning()
    expect(bank).toHaveBeenCalled()
  })

  it('waits for a beat already writing before it returns', async () => {
    const { repo, timer } = await runningTimer()
    let release: () => void = () => {}
    const gate = new Promise<void>((resolve) => (release = resolve))
    const original = repo.setEntryDuration.bind(repo)
    vi.spyOn(repo, 'setEntryDuration').mockImplementation(async (...args) => {
      await gate
      return original(...args)
    })

    const beat = timer.persistRunning()
    await new Promise((r) => setTimeout(r, 0)) // the beat is held in its write
    let frozen = false
    const freezing = timer.freezeWrites().then(() => (frozen = true))
    await new Promise((r) => setTimeout(r, 0))
    expect(frozen).toBe(false) // still waiting for the beat

    release()
    await Promise.all([beat, freezing])
    expect(frozen).toBe(true)
  })
})
