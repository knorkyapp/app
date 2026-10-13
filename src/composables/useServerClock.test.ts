import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { effectScope, nextTick, reactive } from 'vue'
import type { ClockSample, ReadServerClock } from '@/sync/serverClock'
import { clockOffsetMs, onClockOffsetChange, setClockOffset } from '@/utils/clock'
import { REMEASURE_MS, VISIBLE_MIN_GAP_MS, useServerClock } from './useServerClock'

const account = reactive({ loaded: true, signedIn: true, effective: { apiUrl: '' } })
vi.mock('@/stores/account', () => ({ useAccountStore: () => account }))
vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }))

/** A server whose clock is `offset` ahead of this device's, answering at once. */
function serverAhead(offset: number): ReadServerClock {
  return async (): Promise<ClockSample> => {
    const t = Date.now()
    return { sentAt: t, serverTime: t + offset, receivedAt: t }
  }
}

/** Lets the measurement's promise chain finish. */
async function settle(): Promise<void> {
  for (let i = 0; i < 10; i++) await Promise.resolve()
}

function setVisibility(state: 'visible' | 'hidden'): void {
  Object.defineProperty(document, 'visibilityState', { value: state, configurable: true })
  document.dispatchEvent(new Event('visibilitychange'))
}

describe('useServerClock', () => {
  let scope: ReturnType<typeof effectScope>

  beforeEach(() => {
    vi.useFakeTimers({ now: Date.parse('2026-01-01T10:00:00Z') })
    account.loaded = true
    account.signedIn = true
    account.effective.apiUrl = ''
    setClockOffset(0)
    scope = effectScope()
  })

  afterEach(() => {
    scope.stop()
    setClockOffset(0)
    vi.useRealTimers()
  })

  function start(readerFor: (url: string) => ReadServerClock): void {
    scope.run(() => useServerClock(readerFor))
  }

  it('measures as soon as a data server is configured, and applies the offset', async () => {
    account.effective.apiUrl = 'https://api.example.com'
    const readerFor = vi.fn(() => serverAhead(120_000))
    start(readerFor)
    await settle()
    expect(readerFor).toHaveBeenCalledWith('https://api.example.com')
    expect(clockOffsetMs()).toBe(120_000)
  })

  it('leaves a clock that is about right alone', async () => {
    account.effective.apiUrl = 'https://api.example.com'
    start(() => serverAhead(800))
    await settle()
    expect(clockOffsetMs()).toBe(0)
  })

  it('does nothing without a data server, and drops the offset when it goes', async () => {
    setClockOffset(60_000) // remembered from an earlier launch
    const readerFor = vi.fn(() => serverAhead(1))
    start(readerFor)
    await settle()
    expect(readerFor).not.toHaveBeenCalled()
    expect(clockOffsetMs()).toBe(0)
  })

  it('keeps the previous offset when the server cannot be reached', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    setClockOffset(60_000)
    account.effective.apiUrl = 'https://api.example.com'
    start(() => () => Promise.reject(new Error('offline')))
    await settle()
    expect(clockOffsetMs()).toBe(60_000)
  })

  it('drops a result for a server that is no longer configured, and measures the new one', async () => {
    account.effective.apiUrl = 'https://old.example.com'
    let releaseOld: () => void = () => {}
    const gate = new Promise<void>((resolve) => (releaseOld = resolve))
    const readerFor = vi.fn((url: string) =>
      url === 'https://old.example.com'
        ? async () => {
            await gate
            return serverAhead(999_000)()
          }
        : serverAhead(30_000),
    )
    const applied: number[] = []
    const stop = onClockOffsetChange(() => applied.push(clockOffsetMs()))
    start(readerFor)
    account.effective.apiUrl = 'https://new.example.com'
    await nextTick()
    releaseOld()
    await settle()
    await settle()
    stop()
    expect(readerFor).toHaveBeenLastCalledWith('https://new.example.com')
    expect(applied).toEqual([30_000]) // the old server's 999 000 never applied
  })

  it('waits for the account to load, keeping the remembered offset meanwhile', async () => {
    account.loaded = false
    account.signedIn = false
    account.effective.apiUrl = 'https://api.example.com'
    setClockOffset(60_000)
    const readerFor = vi.fn(() => serverAhead(90_000))
    start(readerFor)
    await settle()
    expect(readerFor).not.toHaveBeenCalled()
    expect(clockOffsetMs()).toBe(60_000)

    account.loaded = true
    account.signedIn = true
    await nextTick()
    await settle()
    expect(clockOffsetMs()).toBe(90_000)
  })

  it('never calls the server while signed out', async () => {
    account.signedIn = false
    account.effective.apiUrl = 'https://api.example.com'
    setClockOffset(60_000)
    const readerFor = vi.fn(() => serverAhead(90_000))
    start(readerFor)
    await settle()
    expect(readerFor).not.toHaveBeenCalled()
    expect(clockOffsetMs()).toBe(0)
  })

  it('measures again on a schedule, and when the window comes back', async () => {
    account.effective.apiUrl = 'https://api.example.com'
    const readerFor = vi.fn(() => serverAhead(5_000))
    start(readerFor)
    await settle()
    expect(readerFor).toHaveBeenCalledTimes(1)

    vi.advanceTimersByTime(REMEASURE_MS)
    await settle()
    expect(readerFor).toHaveBeenCalledTimes(2)

    // Too soon after the last measurement: no new one.
    setVisibility('visible')
    await settle()
    expect(readerFor).toHaveBeenCalledTimes(2)

    vi.advanceTimersByTime(VISIBLE_MIN_GAP_MS)
    setVisibility('hidden')
    setVisibility('visible')
    await settle()
    expect(readerFor).toHaveBeenCalledTimes(3)
  })
})
