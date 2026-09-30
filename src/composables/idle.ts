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

/** Whether the away duration warrants prompting the user. */
export function shouldPrompt(awaySeconds: number, thresholdMinutes: number): boolean {
  return awaySeconds >= thresholdMinutes * 60
}

/** Human "N minute(s)" (rounded, min 1). */
export function formatAway(awaySeconds: number): string {
  const mins = Math.max(1, Math.round(awaySeconds / 60))
  return `${mins} minute${mins === 1 ? '' : 's'}`
}
