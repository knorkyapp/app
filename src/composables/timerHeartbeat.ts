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
 * A gap the user has been asked about and has not answered yet: where it
 * starts, and how much of it no timer holds (all of an app-closed gap, none of
 * an idle one, which the timers ran through). The heartbeat runs on while the
 * question is open, so without this a reload would ask only about the time
 * since the question was put, and the gap before it would silently count as
 * worked.
 */
export interface PendingGap {
  idleStartIso: string
  uncreditedMs: number
}

export function readPendingGap(): PendingGap | null {
  try {
    const v = JSON.parse(localStorage.getItem(PENDING_GAP_KEY) ?? 'null')
    if (typeof v?.idleStartIso !== 'string' || Number.isNaN(Date.parse(v.idleStartIso))) return null
    const uncreditedMs = Number.isFinite(v.uncreditedMs) ? Math.max(0, v.uncreditedMs) : 0
    return { idleStartIso: v.idleStartIso, uncreditedMs }
  } catch {
    return null
  }
}

export function writePendingGap(gap: PendingGap): void {
  try {
    localStorage.setItem(PENDING_GAP_KEY, JSON.stringify(gap))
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

/** A gap to ask about at launch, and how much of it no timer holds. */
export interface LaunchGap extends ClosedGap {
  uncreditedMs: number
}

/**
 * The gap to ask about at launch. Normally the time since the previous
 * session's last beat, none of which a timer holds. If that session had put a
 * question it never got answered, the gap starts where that question's did;
 * the app ran between the question and its last beat, so its timers hold that
 * part, and only the question's own uncredited time and the time since the
 * last beat are not held.
 */
export function gapAtLaunch(
  pending: PendingGap | null,
  lastSeenIso: string | null,
  now: number,
): LaunchGap | null {
  const last = lastSeenIso ? Date.parse(lastSeenIso) : NaN
  const start = pending ? Date.parse(pending.idleStartIso) : NaN
  if (pending && !(start > last)) {
    const gap = detectClosedGap(pending.idleStartIso, now)
    if (!gap) return null
    const sinceBeatMs = Number.isNaN(last) ? 0 : Math.max(0, now - last)
    const uncreditedMs = Math.min(gap.awaySeconds * 1000, pending.uncreditedMs + sinceBeatMs)
    return { ...gap, uncreditedMs }
  }
  const gap = detectClosedGap(lastSeenIso, now)
  return gap && { ...gap, uncreditedMs: gap.awaySeconds * 1000 }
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
