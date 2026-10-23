import type { IdleReturn } from './useIdleWatcher'

/**
 * Fold a fresh away episode into one the user has not answered yet.
 *
 * The prompt is an in-app overlay, so while the window sits in the tray several
 * episodes can pile up unseen. Replacing the pending one would report only the
 * last (usually shortest) stretch and silently keep all the away time before it.
 * The episodes are disjoint, so the away totals add up and the roll-back point
 * is the earliest of the two starts.
 */
export function mergeAway(pending: IdleReturn, next: IdleReturn): IdleReturn {
  const start = Math.min(Date.parse(pending.idleStartIso), Date.parse(next.idleStartIso))
  return {
    idleStartIso: new Date(start).toISOString(),
    awaySeconds: pending.awaySeconds + next.awaySeconds,
  }
}

/**
 * Activity shorter than this between two absences is a stray input (a nudged
 * mouse), not a return: the watcher opens an absence only after this long
 * without input, so the next one starts at most this long after the input.
 */
export const STRAY_INPUT_MS = 60_000

/** When an away report ends: the input that ended it. */
export function awayEndMs(e: IdleReturn): number {
  return Date.parse(e.idleStartIso) + e.awaySeconds * 1000
}

/** Whether `next` continues an absence that ended at `endMs`, after a stray input. */
export function continuesAway(endMs: number, next: IdleReturn): boolean {
  const gap = Date.parse(next.idleStartIso) - endMs
  return gap >= 0 && gap < STRAY_INPUT_MS
}

/** Whether the away duration warrants prompting the user. */
export function shouldPrompt(awaySeconds: number, thresholdMinutes: number): boolean {
  return awaySeconds >= thresholdMinutes * 60
}

/** Away this long or longer, the user most likely stopped working: it is the suggested answer. */
export const LONG_AWAY_SECONDS = 4 * 3600

/**
 * The calendar day of `ms` as a word: "today", "yesterday" in the locale, or
 * a short date further back. Lower case where the language writes it so; the
 * dialog capitalises the start of its line.
 */
export function dayWord(ms: number, nowMs: number, locale: string): string {
  const day = (t: number) => {
    const d = new Date(t)
    return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86_400_000
  }
  const daysAgo = day(nowMs) - day(ms)
  if (daysAgo === 0 || daysAgo === 1) {
    return new Intl.RelativeTimeFormat(locale, { numeric: 'auto' }).format(-daysAgo, 'day')
  }
  return new Intl.DateTimeFormat(locale, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  }).format(ms)
}
