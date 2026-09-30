import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { defineComponent } from 'vue'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { useBackupStore, type BackupTickResult } from '@/stores/backup'
import { BACKUP_TICK_MS, useBackupScheduler } from './useBackupScheduler'

// This composable only drives the clock — reporting the outcome belongs to the
// store, so that it is identical for the scheduler and the manual button (see
// stores/backup.test.ts). Here `tick` is stubbed and only the cadence matters.
let tickResult: BackupTickResult = 'skipped'
let tickCalls = 0

/** Mount a host component so the composable gets a real effect scope to dispose. */
function mountHost() {
  const backup = useBackupStore()
  vi.spyOn(backup, 'load').mockResolvedValue(undefined)
  vi.spyOn(backup, 'tick').mockImplementation(async () => {
    tickCalls++
    return tickResult
  })
  const Host = defineComponent({
    setup: () => {
      useBackupScheduler()
      return () => null
    },
  })
  return mount(Host)
}

/**
 * Settle the `load()` promise without moving the clock, so the tick it triggers
 * is counted on its own. Running pending timers instead would also fire the
 * interval and conflate the two.
 */
const flushLoad = () => vi.advanceTimersByTimeAsync(0)

describe('useBackupScheduler', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.useFakeTimers()
    tickResult = 'skipped'
    tickCalls = 0
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.useRealTimers()
  })

  it('ticks once the persisted settings have loaded', async () => {
    const w = mountHost()
    expect(tickCalls).toBe(0) // nothing before load() settles

    await flushLoad()
    expect(tickCalls).toBe(1)
    w.unmount()
  })

  it('keeps ticking on the interval', async () => {
    const w = mountHost()
    await flushLoad()

    await vi.advanceTimersByTimeAsync(BACKUP_TICK_MS * 3)
    expect(tickCalls).toBe(4) // the load tick plus one per interval
    w.unmount()
  })

  it('stops ticking once its scope is torn down', async () => {
    const w = mountHost()
    await flushLoad()
    const before = tickCalls

    w.unmount()
    await vi.advanceTimersByTimeAsync(BACKUP_TICK_MS * 3)
    expect(tickCalls).toBe(before)
  })
})
