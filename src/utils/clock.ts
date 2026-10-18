// The app's clock: this device's clock, corrected by how far it is off the
// data server's clock. `src/sync/serverClock.ts` measures that offset; until it
// has, or with no data server at all, the offset is zero and `clockNow()` is
// `Date.now()`.
//
// Every time the app stores or measures (a timer's start and stop, its
// heartbeat, the live elapsed time, today's total) reads `clockNow()`, so a device
// whose clock is wrong still records the right times.
//
// The last measured offset is kept in localStorage and used from the start, so
// the first seconds after launch (and a launch with no network) are corrected
// too: a clock's error changes slowly.

import { settingKey } from '@/config/app'
import { createLogger } from '@/utils/log'

const log = createLogger('clock')

const OFFSET_KEY = settingKey('clockOffsetMs')

function readStoredOffset(): number {
  try {
    const stored = Number(localStorage.getItem(OFFSET_KEY))
    return Number.isFinite(stored) ? Math.round(stored) : 0
  } catch {
    return 0
  }
}

let offsetMs = readStoredOffset()

type OffsetListener = (deltaMs: number) => void
const listeners = new Set<OffsetListener>()

/**
 * Calls `listener` with the change (new offset minus old) whenever the offset
 * changes. A running timer needs it: `clockNow()` jumps by that much, and time
 * it measures from an earlier `clockNow()` would jump with it. Returns the
 * unsubscribe.
 */
export function onClockOffsetChange(listener: OffsetListener): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** The current time in Unix milliseconds, corrected to the data server's clock. */
export function clockNow(): number {
  return Date.now() + offsetMs
}

/** `clockNow()` as an ISO string, the format the database stores. */
export function clockNowIso(): string {
  return new Date(clockNow()).toISOString()
}

/** How far `clockNow()` is ahead of this device's own clock, in milliseconds. */
export function clockOffsetMs(): number {
  return offsetMs
}

/** Sets the correction `clockNow()` applies. A value that is not a finite number resets it to zero. */
export function setClockOffset(ms: number): void {
  const previous = offsetMs
  offsetMs = Number.isFinite(ms) ? Math.round(ms) : 0
  try {
    if (offsetMs === 0) localStorage.removeItem(OFFSET_KEY)
    else localStorage.setItem(OFFSET_KEY, String(offsetMs))
  } catch {
    // No storage (private mode): the offset holds until the app closes.
  }
  const delta = offsetMs - previous
  if (delta === 0) return
  for (const listener of [...listeners]) {
    try {
      listener(delta)
    } catch (err) {
      log.error('an offset listener failed', err)
    }
  }
}
