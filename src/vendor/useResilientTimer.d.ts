// Type declarations for the vendored useResilientTimer.js (verbatim copy of the
// soon-to-be npm package). Only the surface the app relies on is typed precisely;
// the rest is declared loosely. Delete this file and re-point imports at the
// package once it is published.

export interface TimeBreakdown {
  hours: number
  minutes: number
  seconds: number
  milliseconds: number
  totalMinutes: number
  totalSeconds: number
  totalMilliseconds: number
}

export interface FormatConfig {
  showHours?: boolean
  showMinutes?: boolean
  showSeconds?: boolean
  showMilliseconds?: boolean | number
  blink?: boolean
  hoursPad?: number
  minutesPad?: number
  secondsPad?: number
}

export function getTimestamp(): number
export function millisecondsToTimeBreakdown(ms: number): TimeBreakdown
// Upstream returns the bare second count (a number) when under a minute with
// seconds hidden; a formatted string otherwise.
export function formatTimeBreakdown(
  timeBreakdown: TimeBreakdown,
  formatConfig?: FormatConfig,
): string | number
export function strToFormat(format?: string): FormatConfig
export function valueToMillis(value: number, unit?: string): number
export function calcDuration(
  startTime: number,
  duration: number,
  countsUp?: boolean,
  speed?: number,
): number
export function toMillis(
  timestamp: number | { seconds: number; nanoseconds: number } | null,
): number | null
export function timerState(state?: Record<string, unknown>): Record<string, unknown>
// The Vue composable; loosely typed (Knorky doesn't consume it yet).
export function useTimer(...args: unknown[]): Record<string, unknown>
