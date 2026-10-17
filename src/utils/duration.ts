// The app's duration formatting.

import type { DurationFormat } from '@/utils/formatLocale'
import { readDuration } from '@/utils/durationInput'
import { clockNow } from '@/utils/clock'

export interface TimeBreakdown {
  hours: number
  minutes: number
  seconds: number
  milliseconds: number
  totalMinutes: number
  totalSeconds: number
  totalMilliseconds: number
}

/** Splits ms into h/m/s/ms plus totals. Negatives clamp to 0 (the app assumes non-negative). */
export function millisecondsToTimeBreakdown(ms: number): TimeBreakdown {
  const total = Math.max(0, Math.floor(ms))
  const hours = Math.floor(total / 3_600_000)
  const minutes = Math.floor((total % 3_600_000) / 60_000)
  const seconds = Math.floor((total % 60_000) / 1000)
  const totalMinutes = hours * 60 + minutes
  return {
    hours,
    minutes,
    seconds,
    milliseconds: total % 1000,
    totalMinutes,
    totalSeconds: totalMinutes * 60 + seconds,
    totalMilliseconds: total,
  }
}

const pad = (num: number, size = 2): string => String(num).padStart(size, '0')

/** Live clock display: "MM:SS" under an hour, "H:MM:SS" once it reaches an hour. */
export function formatClock(ms: number): string {
  const { hours, minutes, seconds } = millisecondsToTimeBreakdown(ms)
  if (hours > 0) return `${hours}:${pad(minutes)}:${pad(seconds)}`
  return `${pad(minutes)}:${pad(seconds)}`
}

/**
 * Live running clock, hours and minutes only: "1:05". The colon shows for the
 * first half of each second and is a space for the second half, so it blinks.
 * Callers show their own reading under a minute.
 */
export function formatBlinkingClock(ms: number): string {
  const { hours, minutes, milliseconds } = millisecondsToTimeBreakdown(ms)
  const colon = milliseconds <= 500 ? ':' : ' '
  return `${hours}${colon}${pad(minutes)}`
}

/** Compact total for lists/summaries: "1h 1m" / "2m" / "45s" / "0m". */
export function formatHoursMinutes(ms: number): string {
  const { hours, minutes, seconds } = millisecondsToTimeBreakdown(ms)
  if (hours > 0) return `${hours}h ${minutes}m`
  if (minutes > 0) return `${minutes}m`
  if (seconds > 0) return `${seconds}s`
  return '0m'
}

/** Exact total for detail views, seconds never dropped: "1h 1m 1s" / "2m 0s" / "45s". */
export function formatHoursMinutesSeconds(ms: number): string {
  const { hours, minutes, seconds } = millisecondsToTimeBreakdown(ms)
  if (hours > 0) return `${hours}h ${minutes}m ${seconds}s`
  if (minutes > 0) return `${minutes}m ${seconds}s`
  return `${seconds}s`
}

/** Hours:minutes summary, minutes zero-padded: "3:50" / "0:05". */
export function formatClockHM(ms: number): string {
  const { hours, minutes } = millisecondsToTimeBreakdown(ms)
  return `${hours}:${pad(minutes)}`
}

/** Decimal hours, locale-formatted to 2 places: "3,83" (de) / "3.83" (en). */
export function formatDecimalHours(ms: number, locale = 'en'): string {
  const hours = Math.max(0, ms) / 3_600_000
  return new Intl.NumberFormat(locale, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(hours)
}

export interface DurationOptions {
  style: DurationFormat
  /** Keep seconds (exact entry lengths). Totals leave them off. */
  seconds?: boolean
  /** Number locale for the decimal style; ignored by the other two. */
  locale?: string
  /** hm only: a whole hour reads "80h", not "80h 0m". */
  dropZeroMinutes?: boolean
}

/**
 * One duration formatter behind the user's "show durations as" setting.
 * hm: "1h 5m" / "1h 5m 30s" · clock: "1:05" / "1:05:30" · decimal: "1.09".
 * Live stopwatches do not go through here — see formatClock.
 */
export function formatDuration(ms: number, opts: DurationOptions): string {
  switch (opts.style) {
    case 'clock': {
      const { hours, minutes, seconds } = millisecondsToTimeBreakdown(ms)
      const hm = `${hours}:${pad(minutes)}`
      return opts.seconds ? `${hm}:${pad(seconds)}` : hm
    }
    case 'decimal':
      return formatDecimalHours(ms, opts.locale ?? 'en-US')
    case 'hm':
    default: {
      if (opts.seconds) return formatHoursMinutesSeconds(ms)
      const { hours, minutes } = millisecondsToTimeBreakdown(ms)
      if (opts.dropZeroMinutes && hours > 0 && minutes === 0) return `${hours}h`
      return formatHoursMinutes(ms)
    }
  }
}

/** Count-up elapsed from an authoritative start timestamp, clamped at 0. */
export function calcElapsedMs(startMs: number, nowMs: number = clockNow()): number {
  return Math.max(0, nowMs - startMs)
}

/**
 * Read a duration a user typed (see readDuration for every form it takes):
 * its length, or null when it is empty or not one.
 */
export function parseDurationInput(text: string): number | null {
  const reading = readDuration(text)
  return reading.kind === 'ok' ? reading.ms : null
}
