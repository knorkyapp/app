import type { Break } from '@/domain/types'

/**
 * Break time inside `[fromIso, toIso)`, a running break counted up to `nowMs`.
 * Overlapping breaks count once: two devices can both record the same lunch.
 */
export function breakMsInRange(
  breaks: readonly Break[],
  fromIso: string,
  toIso: string,
  nowMs: number,
): number {
  const from = Date.parse(fromIso)
  const to = Math.min(Date.parse(toIso), nowMs)
  const spans = breaks
    .map((b) => [
      Math.max(from, Date.parse(b.startTime)),
      Math.min(to, b.endTime ? Date.parse(b.endTime) : nowMs),
    ])
    .filter(([s, e]) => e > s)
    .sort((a, b) => a[0] - b[0])
  let total = 0
  let reached = -Infinity
  for (const [s, e] of spans) {
    if (e <= reached) continue
    total += e - Math.max(s, reached)
    reached = e
  }
  return total
}
