/**
 * Bookkeeping for one live timer in a parallel set. `bankedMs` is credited time
 * frozen at previous speeds; the current segment accrues from `segmentStartMs`
 * at `speed` (1/N where N = concurrently-running live timers).
 */
export interface RunningSegment {
  bankedMs: number
  segmentStartMs: number
  speed: number
}

/** Equal split of one wall-clock instant among `count` concurrent live timers. */
export function speedFor(count: number): number {
  return count <= 1 ? 1 : 1 / count
}

/** Credited milliseconds for a running segment as of `now` (epoch ms). */
export function liveCreditedMs(seg: RunningSegment, now: number): number {
  const elapsed = Math.max(0, now - seg.segmentStartMs)
  return seg.bankedMs + elapsed * seg.speed
}
