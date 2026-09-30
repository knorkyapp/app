// How the live running clocks are drawn — the day's total in the top pill, the
// per-timer rows in its popup, and the session clock on a task's player. The
// choice is purely visual: every style shows the same reading.

export const CLOCK_STYLES = ['segment', 'plain'] as const
export type ClockStyle = (typeof CLOCK_STYLES)[number]

export const DEFAULT_CLOCK_STYLE: ClockStyle = 'segment'

export function isClockStyle(v: unknown): v is ClockStyle {
  return typeof v === 'string' && (CLOCK_STYLES as readonly string[]).includes(v)
}
