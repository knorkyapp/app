/**
 * Measures how far this device's clock is off the data server's clock, for
 * the app's clock (`src/utils/clock.ts`).
 *
 * One reading asks `GET /health` for `serverTime` and notes this device's
 * clock just before sending and just after the answer. Assuming the server
 * stamped its time halfway through, the offset is
 * `serverTime - (sentAt + receivedAt) / 2`. The reading with the shortest
 * round trip wins: it leaves the least room for that assumption to be wrong.
 *
 * A measurement within `TOLERANCE_MS` of the offset in use is network noise,
 * not a change, and is not applied (`nextOffset`).
 * `useServerClock` decides when to measure and applies the result.
 */

import { invoke } from '@tauri-apps/api/core'
import { isTauri } from '@/storage'
import { createLogger } from '@/utils/log'

const log = createLogger('server clock')

/** Measurements this close to the offset in use change nothing. */
export const TOLERANCE_MS = 2_000
/** A reading whose round trip took longer than this is too uncertain to use. */
export const MAX_ROUND_TRIP_MS = 5_000
/** Readings per measurement. */
const READINGS = 3
/** How long one reading may take in the web app. */
const READ_TIMEOUT_MS = 10_000

/** One reading, all in Unix milliseconds. `sentAt` and `receivedAt` are this
 *  device's own clock (`Date.now()`), `serverTime` the server's. */
export interface ClockSample {
  sentAt: number
  serverTime: number
  receivedAt: number
}

export type ReadServerClock = () => Promise<ClockSample>

/** The offset from the best usable reading, or `null` when none is usable. */
export function offsetFrom(samples: readonly ClockSample[]): number | null {
  const usable = samples.filter((s) => {
    const roundTrip = s.receivedAt - s.sentAt
    return (
      [s.sentAt, s.serverTime, s.receivedAt].every(Number.isFinite) &&
      s.serverTime > 0 &&
      roundTrip >= 0 &&
      roundTrip <= MAX_ROUND_TRIP_MS
    )
  })
  if (usable.length === 0) return null
  const best = usable.reduce((a, b) => (b.receivedAt - b.sentAt < a.receivedAt - a.sentAt ? b : a))
  return Math.round(best.serverTime - (best.sentAt + best.receivedAt) / 2)
}

/**
 * The offset to use after measuring `measuredMs`: the measurement, unless it
 * is within `TOLERANCE_MS` of the offset in use. That keeps a correct clock
 * exactly the device's own (the offset starts at zero), and keeps a clock that
 * is about `TOLERANCE_MS` off from flipping between corrected and not with
 * every measurement's network noise.
 */
export function nextOffset(currentMs: number, measuredMs: number): number {
  return Math.abs(measuredMs - currentMs) < TOLERANCE_MS ? currentMs : measuredMs
}

/**
 * Takes `READINGS` readings one after another and returns the measured
 * offset, or `null` when every reading failed or was unusable. Readings that
 * fail are skipped; the error of the last one is logged if none succeeded.
 */
export async function measureOffset(read: ReadServerClock): Promise<number | null> {
  const samples: ClockSample[] = []
  let lastError: unknown = null
  for (let i = 0; i < READINGS; i++) {
    try {
      samples.push(await read())
    } catch (err) {
      lastError = err
    }
  }
  const offset = offsetFrom(samples)
  if (offset === null && lastError !== null) {
    log.warn('could not read the data server’s time', lastError)
  }
  return offset
}

/** `<apiUrl>/health`. */
export function healthUrl(apiUrl: string): string {
  const base = new URL(apiUrl.trim())
  base.pathname = `${base.pathname.replace(/\/+$/, '')}/health`
  base.search = ''
  base.hash = ''
  return base.toString()
}

/** `serverTime` from a `/health` answer, or an error when it has none. */
export function serverTimeFrom(body: unknown): number {
  const time = (body as { serverTime?: unknown } | null)?.serverTime
  if (typeof time !== 'number' || !Number.isFinite(time) || time <= 0) {
    throw new Error('the data server does not report its time; it may need an update')
  }
  return time
}

/** A reader for the web app: `fetch`. `/health` answers 503 when its
 *  database is down, and its clock is still right then. */
export function webClockReader(apiUrl: string, fetcher: typeof fetch = fetch): ReadServerClock {
  const url = healthUrl(apiUrl)
  return async () => {
    const sentAt = Date.now()
    const response = await fetcher(url, {
      method: 'GET',
      cache: 'no-store',
      signal: AbortSignal.timeout(READ_TIMEOUT_MS),
    })
    const body: unknown = await response.json()
    const receivedAt = Date.now()
    return { sentAt, serverTime: serverTimeFrom(body), receivedAt }
  }
}

/** A reader for the desktop: Rust reads the clock (`server_clock_sample`),
 *  so CORS never applies and the times are taken right around the request. */
export function desktopClockReader(apiUrl: string): ReadServerClock {
  return () => invoke<ClockSample>('server_clock_sample', { apiUrl })
}

/** The reader for this platform. */
export function clockReaderFor(apiUrl: string): ReadServerClock {
  return isTauri() ? desktopClockReader(apiUrl) : webClockReader(apiUrl)
}
