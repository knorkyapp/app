import { settingKey } from '@/config/app'
import { clockNowIso } from '@/utils/clock'
/**
 * Timer heartbeat: while a timer is running we persist a "last seen alive"
 * timestamp. If the app is killed (crash, quit-from-tray, power loss) the
 * heartbeat freezes; on the next launch we can tell how long the app was closed
 * while the timer kept running, and let the user account for that offline gap.
 *
 * This module holds the pure (DOM-free) helpers so they are easy to unit test.
 * The browser wiring (interval + lifecycle listeners) lives in useTimerHeartbeat.
 */

const HEARTBEAT_KEY = settingKey('timerHeartbeat')
const PENDING_GAP_KEY = settingKey('timerGapPending')

/** Only prompt when the app was closed for at least this long (avoids quick restarts). */
export const CLOSED_GAP_THRESHOLD_SECONDS = 60

export interface ClosedGap {
  /** ISO time of the last confirmed heartbeat before the app closed. */
  lastSeenIso: string
  /** How long the app was closed (seconds) while the timer kept running. */
  awaySeconds: number
}

export function readHeartbeat(): string | null {
  try {
    return localStorage.getItem(HEARTBEAT_KEY)
  } catch {
    return null
  }
}

export function writeHeartbeat(iso: string = clockNowIso()): void {
  try {
    localStorage.setItem(HEARTBEAT_KEY, iso)
  } catch {
    /* storage unavailable (private mode / quota) — heartbeat is best-effort */
  }
}

export function clearHeartbeat(): void {
  try {
    localStorage.removeItem(HEARTBEAT_KEY)
  } catch {
    /* ignore */
  }
}

/**
 * The start of a gap the user has been asked about and has not answered yet.
 * The heartbeat runs on while the question is open, so without this a reload
 * would ask only about the time since the question was put, and the gap
 * before it would silently count as worked.
 */
export function readPendingGap(): string | null {
  try {
    return localStorage.getItem(PENDING_GAP_KEY)
  } catch {
    return null
  }
}

export function writePendingGap(idleStartIso: string): void {
  try {
    localStorage.setItem(PENDING_GAP_KEY, idleStartIso)
  } catch {
    /* storage unavailable: the question is lost with the page, as before */
  }
}

export function clearPendingGap(): void {
  try {
    localStorage.removeItem(PENDING_GAP_KEY)
  } catch {
    /* ignore */
  }
}

/** The earlier of the two, or whichever one there is. */
export function earliestIso(a: string | null, b: string | null): string | null {
  if (!a || !b) return a ?? b
  const ta = Date.parse(a)
  const tb = Date.parse(b)
  if (Number.isNaN(ta)) return b
  if (Number.isNaN(tb)) return a
  return ta <= tb ? a : b
}

/**
 * Given the heartbeat captured at boot, decide whether the app was closed long
 * enough (while a timer ran) to warrant prompting. Returns null when there is
 * no heartbeat, it is unparseable, or the gap is below the threshold.
 */
export function detectClosedGap(
  lastSeenIso: string | null,
  now: number,
  thresholdSeconds: number = CLOSED_GAP_THRESHOLD_SECONDS,
): ClosedGap | null {
  if (!lastSeenIso) return null
  const last = Date.parse(lastSeenIso)
  if (Number.isNaN(last)) return null
  const awaySeconds = Math.floor((now - last) / 1000)
  if (awaySeconds < thresholdSeconds) return null
  return { lastSeenIso, awaySeconds }
}
