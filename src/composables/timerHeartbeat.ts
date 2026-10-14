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
