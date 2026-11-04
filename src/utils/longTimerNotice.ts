import { settingKey } from '@/config/app'
import type { TimeEntry } from '@/domain/types'

const NOTIFIED_KEY = settingKey('longTimerNotified')
const MS_PER_HOUR = 3_600_000

/** A whole number of hours from 1 up: what the setting accepts. */
export function isLongTimerHours(value: unknown): value is number {
  return Number.isInteger(value) && (value as number) >= 1
}

/** The running timers that have reached the limit and got no message yet. */
export function timersDueForNotice(
  running: readonly TimeEntry[],
  nowMs: number,
  hours: number,
  notified: ReadonlySet<string>,
): TimeEntry[] {
  const limitMs = hours * MS_PER_HOUR
  return running.filter(
    (entry) => !notified.has(entry.id) && nowMs - Date.parse(entry.startTime) >= limitMs,
  )
}

/** Which timers got their message, kept so a restart does not repeat it. */
export function readNotifiedTimers(): Set<string> {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(NOTIFIED_KEY) ?? '[]')
    if (!Array.isArray(stored)) return new Set()
    return new Set(stored.filter((id): id is string => typeof id === 'string'))
  } catch {
    return new Set()
  }
}

export function writeNotifiedTimers(ids: ReadonlySet<string>): void {
  try {
    localStorage.setItem(NOTIFIED_KEY, JSON.stringify([...ids]))
  } catch {
    /* storage unavailable: at worst a restart repeats the message */
  }
}
