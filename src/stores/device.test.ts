import { describe, it, expect, beforeEach, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { settingKey } from '@/config/app'

let answer: string | null = 'device-abc'
vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn(async (cmd: string) => {
    if (cmd === 'device_id') return answer
    throw new Error(`unexpected command: ${cmd}`)
  }),
}))

describe('device store', () => {
  beforeEach(async () => {
    setActivePinia(createPinia())
    answer = 'device-abc'
    localStorage.clear()
    // The mock is module-scoped, not per-test; without this the call count
    // the idempotency test asserts on would include every earlier test's call.
    const { invoke } = await import('@tauri-apps/api/core')
    vi.mocked(invoke).mockClear()
  })

  it('hands out a real id or none: never a shared empty one', async () => {
    const { useDeviceStore } = await import('./device')
    const device = useDeviceStore()
    expect(await device.requireId()).toBe('device-abc')

    setActivePinia(createPinia())
    const unloaded = useDeviceStore()
    vi.spyOn(unloaded, 'load').mockResolvedValue()
    await expect(unloaded.requireId()).rejects.toThrow(/device id/i)
  })

  it('loads this machine’s id', async () => {
    const { useDeviceStore } = await import('./device')
    const device = useDeviceStore()

    await device.load()

    expect(device.id).toBe('device-abc')
  })

  it('falls back to a generated, persisted id when the command answers with nothing, rather than going null', async () => {
    // A NULL owner_device_id is deliberately unclaimed, not "mine" — so `id`
    // must never itself be null in practice, or every device would treat a
    // browser session's timers as its own to bank. There is no real command
    // that answers this way (device_id returns a plain String), but the
    // fallback covers it the same as the no-bridge-at-all case below.
    answer = null
    const { useDeviceStore } = await import('./device')
    const device = useDeviceStore()

    await device.load()

    expect(device.id).toEqual(expect.any(String))
    expect(device.id).not.toBeNull()
    expect(localStorage.getItem(settingKey('browserDeviceId'))).toBe(device.id)
  })

  it('falls back to a generated, persisted id when there is no Tauri bridge at all', async () => {
    const { invoke } = await import('@tauri-apps/api/core')
    vi.mocked(invoke).mockRejectedValueOnce(new Error('no tauri context'))
    const { useDeviceStore } = await import('./device')
    const device = useDeviceStore()

    await device.load()

    expect(device.id).toEqual(expect.any(String))
    expect(localStorage.getItem(settingKey('browserDeviceId'))).toBe(device.id)
  })

  it('a second load (a fresh session) returns the same fallback id', async () => {
    answer = null
    const { useDeviceStore } = await import('./device')
    const first = useDeviceStore()
    await first.load()
    const firstId = first.id

    // A later session (new pinia instance, as a page reload would produce)
    // must recover the same id from localStorage rather than minting a new
    // one — otherwise a browser tab's own running entries look foreign to it
    // after every reload.
    setActivePinia(createPinia())
    const second = useDeviceStore()
    await second.load()

    expect(second.id).toBe(firstId)
  })

  it('is idempotent, so two concurrent callers share one lookup', async () => {
    // The timer store and the device-aware components all call load(); each
    // firing its own invoke would be harmless but noisy, and a second call
    // resolving after the first must not reset the id.
    const { invoke } = await import('@tauri-apps/api/core')
    const { useDeviceStore } = await import('./device')
    const device = useDeviceStore()

    await Promise.all([device.load(), device.load()])

    expect(device.id).toBe('device-abc')
    expect(vi.mocked(invoke)).toHaveBeenCalledTimes(1)
  })
})
