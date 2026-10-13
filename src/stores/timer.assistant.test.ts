import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import { __setRepository } from '@/storage'
import { ASSISTANT_DEVICE_ID } from '@/sync/assistant'
import { useTimerStore } from './timer'

// This device's id, as the mocked Tauri command answers it.
vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn(async (cmd: string) => {
    if (cmd === 'device_id') return 'device-a'
    throw new Error(`unexpected command: ${cmd}`)
  }),
}))

/**
 * Timers an AI assistant started through the server's MCP endpoint. They are
 * owned by the `ai-assistant` pseudo-device, which the server banks. Pressing
 * Play in an app switches away from them, like from one of this device's own
 * timers; idle handling never touches them, like a timer on another device.
 */
describe('timer store — timers started by an AI assistant', () => {
  const BASE = Date.parse('2026-10-10T12:00:00.000Z')
  let repo: ReturnType<typeof createMemoryAdapter>
  let setNow: (t: number) => void
  let restoreNow: () => void

  beforeEach(() => {
    const nowSpy = vi.spyOn(Date, 'now').mockReturnValue(BASE)
    setNow = (t) => void nowSpy.mockReturnValue(t)
    restoreNow = () => void nowSpy.mockRestore()
    repo = createMemoryAdapter({ clock: { nowIso: () => new Date(Date.now()).toISOString() } })
    __setRepository(repo)
    localStorage.clear()
    setActivePinia(createPinia())
  })
  afterEach(() => restoreNow())

  async function seedTwoTasks(): Promise<[string, string]> {
    const p = await repo.createProject({ workspaceId: 'w1', name: 'Website', color: '#00ff00' })
    const a = await repo.createTask({ projectId: p.id, title: 'A' })
    const b = await repo.createTask({ projectId: p.id, title: 'B' })
    return [a.id, b.id]
  }

  /** The assistant's timer on `taskId`: started at BASE, banked by the server
   *  to 10 s at BASE + 20 s. */
  async function assistantTimer(taskId: string) {
    const entry = await repo.startTimer(taskId, '', ASSISTANT_DEVICE_ID)
    setNow(BASE + 20_000)
    await repo.setEntryDuration(entry.id, 10_000, ASSISTANT_DEVICE_ID)
    return entry
  }

  it("pressing Play stops the assistant's timer, credited from the server's last beat", async () => {
    const [a, b] = await seedTwoTasks()
    const ai = await assistantTimer(b)
    setNow(BASE + 30_000)
    const timer = useTimerStore()
    await timer.init()

    setNow(BASE + 40_000)
    await timer.start(a, '')

    const running = await repo.getRunningEntries()
    expect(running.map((e) => e.taskId)).toEqual([a])
    const stopped = (
      await repo.listEntries({ from: '2000-01-01T00:00:00.000Z', to: '2100-01-01T00:00:00.000Z' })
    ).find((e) => e.id === ai.id)!
    expect(stopped.endTime).not.toBeNull()
    // the foreign-entry rule: 10 s banked + (40 s − 20 s heartbeat) × speed 1
    expect(stopped.durationMs).toBe(30_000)
    expect(timer.runningEntries.map((e) => e.taskId)).toEqual([a])
  })

  it("pressing Play switches away from another device's timer too", async () => {
    const [a, b] = await seedTwoTasks()
    await repo.startTimer(b, '', 'device-b')
    const timer = useTimerStore()
    await timer.init()

    await timer.start(a, '')

    const running = await repo.getRunningEntries()
    expect(running.map((e) => [e.taskId, e.ownerDeviceId])).toEqual([[a, 'device-a']])
  })

  it("going idle leaves the assistant's timer running", async () => {
    const [a, b] = await seedTwoTasks()
    const timer = useTimerStore()
    await timer.start(a, '')
    const ai = await assistantTimer(b)
    await timer.init()

    await timer.stopAllAt(new Date(Date.now() + 1_000).toISOString())

    const running = await repo.getRunningEntries()
    expect(running.map((e) => e.id)).toEqual([ai.id])
    expect(running[0].ownerDeviceId).toBe(ASSISTANT_DEVICE_ID)
  })
})
