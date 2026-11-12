// @vitest-environment node
import { describe, it, expect, vi } from 'vitest'
import {
  healthUrl,
  measureOffset,
  nextOffset,
  offsetFrom,
  serverTimeFrom,
  webClockReader,
  MAX_ROUND_TRIP_MS,
  TOLERANCE_MS,
  type ClockSample,
} from './serverClock'

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }))

const sample = (sentAt: number, serverTime: number, receivedAt: number): ClockSample => ({
  sentAt,
  serverTime,
  receivedAt,
})

describe('offsetFrom', () => {
  it('assumes the server stamped its time halfway through the round trip', () => {
    // Sent at 1000, answered at 1200: the midpoint is 1100, the server said 61100.
    expect(offsetFrom([sample(1000, 61_100, 1200)])).toBe(60_000)
    expect(offsetFrom([sample(100_000, 100_100 - 30_000, 100_200)])).toBe(-30_000)
  })

  it('trusts the reading with the shortest round trip', () => {
    const slow = sample(0, 10_000, 2000) // midpoint 1000 -> 9000
    const fast = sample(5000, 5050 + 8000, 5100) // midpoint 5050 -> 8000
    expect(offsetFrom([slow, fast])).toBe(8000)
    expect(offsetFrom([fast, slow])).toBe(8000)
  })

  it('has no answer without a usable reading', () => {
    expect(offsetFrom([])).toBeNull()
    expect(offsetFrom([sample(0, 1000, MAX_ROUND_TRIP_MS + 1)])).toBeNull() // too slow
    expect(offsetFrom([sample(1000, 1000, 900)])).toBeNull() // clock stepped back mid-read
    expect(offsetFrom([sample(0, 0, 10)])).toBeNull()
    expect(offsetFrom([sample(0, Number.NaN, 10)])).toBeNull()
  })
})

describe('nextOffset', () => {
  it('leaves a clock within the tolerance alone', () => {
    expect(nextOffset(0, 0)).toBe(0)
    expect(nextOffset(0, TOLERANCE_MS - 1)).toBe(0)
    expect(nextOffset(0, -(TOLERANCE_MS - 1))).toBe(0)
  })

  it('corrects a clock off by the tolerance or more', () => {
    expect(nextOffset(0, TOLERANCE_MS)).toBe(TOLERANCE_MS)
    expect(nextOffset(0, -120_000)).toBe(-120_000)
  })

  it('does not flip a clock about the tolerance off with every measurement', () => {
    // Applied 2100 earlier; noise now reads 1900: stay, do not drop to 0.
    expect(nextOffset(2100, 1900)).toBe(2100)
    expect(nextOffset(2100, 2300)).toBe(2100)
  })

  it('follows a real change, including back to a correct clock', () => {
    expect(nextOffset(120_000, 60_000)).toBe(60_000)
    expect(nextOffset(120_000, 0)).toBe(0)
  })
})

describe('measureOffset', () => {
  it('takes three readings and uses the best', async () => {
    const readings = [sample(0, 5000 + 400, 800), sample(0, 5000 + 50, 100), sample(0, 9999, 3000)]
    const read = vi.fn(async () => readings.shift() as ClockSample)
    expect(await measureOffset(read)).toBe(5000)
    expect(read).toHaveBeenCalledTimes(3)
  })

  it('skips readings that fail', async () => {
    let n = 0
    const read = vi.fn(async () => {
      n++
      if (n < 3) throw new Error('offline')
      return sample(0, 4050, 100)
    })
    expect(await measureOffset(read)).toBe(4000)
  })

  it('has no answer, and says why, when every reading fails', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(await measureOffset(() => Promise.reject(new Error('offline')))).toBeNull()
    expect(warn).toHaveBeenCalledOnce()
    warn.mockRestore()
  })
})

describe('healthUrl', () => {
  it('sits under the data server address', () => {
    expect(healthUrl('https://api.example.com')).toBe('https://api.example.com/health')
    expect(healthUrl('https://api.example.com/')).toBe('https://api.example.com/health')
    expect(healthUrl(' http://127.0.0.1:8080/api/?x=1 ')).toBe('http://127.0.0.1:8080/api/health')
  })

  it('refuses something that is not an address', () => {
    expect(() => healthUrl('not a url')).toThrow()
  })
})

describe('serverTimeFrom', () => {
  it('reads serverTime', () => {
    expect(serverTimeFrom({ status: 'ok', serverTime: 1_760_000_000_000 })).toBe(1_760_000_000_000)
  })

  it('refuses an answer without a usable time', () => {
    for (const body of [null, {}, { status: 'ok' }, { serverTime: '1' }, { serverTime: 0 }]) {
      expect(() => serverTimeFrom(body)).toThrow(/does not report its time/)
    }
  })
})

describe('webClockReader', () => {
  it('reads /health and brackets the server time with this device’s clock', async () => {
    vi.useFakeTimers({ now: 1000 })
    const fetcher = vi.fn(async () => {
      vi.setSystemTime(1100)
      return new Response(JSON.stringify({ status: 'ok', serverTime: 99_000 }))
    })
    const read = webClockReader('https://api.example.com', fetcher as unknown as typeof fetch)
    expect(await read()).toEqual({ sentAt: 1000, serverTime: 99_000, receivedAt: 1100 })
    expect(fetcher).toHaveBeenCalledWith(
      'https://api.example.com/health',
      expect.objectContaining({ method: 'GET', cache: 'no-store' }),
    )
    vi.useRealTimers()
  })

  it('still reads the time from a server whose database is down', async () => {
    const fetcher = async () =>
      new Response(JSON.stringify({ status: 'unavailable', serverTime: 42 }), { status: 503 })
    const read = webClockReader('https://api.example.com', fetcher as unknown as typeof fetch)
    expect((await read()).serverTime).toBe(42)
  })
})
