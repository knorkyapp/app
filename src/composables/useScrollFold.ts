import { ref, type Ref } from 'vue'
import { useEventListener } from '@vueuse/core'

/** How far a scroll must travel, in px, before the player folds. */
export const FOLD_DISTANCE = 24
/** A scroll this slow (px per ms) or slower folds in `FOLD_MAX_MS`. */
export const FOLD_MIN_SPEED = 0.2
/** A scroll this fast or faster folds in `FOLD_MIN_MS`. */
export const FOLD_MAX_SPEED = 3
export const FOLD_MIN_MS = 120
export const FOLD_MAX_MS = 600
/** Unfolding is a tap, not a scroll: one steady pace. */
export const UNFOLD_MS = 260
/** A pause this long (ms) between scroll events starts a new scroll. */
const GESTURE_GAP_MS = 150

/**
 * How long the fold takes for a scroll at `speed` px per ms: the faster the
 * scroll, the faster the fold, between `FOLD_MAX_MS` for a slow scroll and
 * `FOLD_MIN_MS` for a flick, and linear in between.
 */
export function foldDuration(speed: number): number {
  const t = (speed - FOLD_MIN_SPEED) / (FOLD_MAX_SPEED - FOLD_MIN_SPEED)
  const clamped = Math.min(1, Math.max(0, t))
  return Math.round(FOLD_MAX_MS - clamped * (FOLD_MAX_MS - FOLD_MIN_MS))
}

const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false

/**
 * Folds the phone's floating player when the page scrolls, at the pace of
 * the scroll that folded it: any scrolling element counts (the page scrolls
 * in `.page-scroll`, not the window), except those `ignore` says are the
 * player's own. It stays folded until `unfold()`.
 */
export function useScrollFold(ignore: (target: Element) => boolean): {
  folded: Ref<boolean>
  durationMs: Ref<number>
  unfold: () => void
} {
  const folded = ref(false)
  const durationMs = ref(UNFOLD_MS)

  // the scroll under way: where and when it started, and where it was last seen
  let target: Element | null = null
  let startTop = 0
  let startTime = 0
  let lastTime = 0

  useEventListener(
    document,
    'scroll',
    (e: Event) => {
      const el = e.target
      if (!(el instanceof Element) || ignore(el)) return
      const now = performance.now()
      if (el !== target || now - lastTime > GESTURE_GAP_MS) {
        target = el
        startTop = el.scrollTop
        startTime = now
      }
      lastTime = now
      if (folded.value) return
      const distance = Math.abs(el.scrollTop - startTop)
      if (distance < FOLD_DISTANCE) return
      // the scroll's first stretch sets the pace; a frame is the shortest it can take
      const speed = distance / Math.max(now - startTime, 16)
      durationMs.value = reducedMotion() ? 0 : foldDuration(speed)
      folded.value = true
    },
    // scroll does not bubble, so catch it on the way down
    { capture: true, passive: true },
  )

  function unfold() {
    durationMs.value = reducedMotion() ? 0 : UNFOLD_MS
    folded.value = false
  }

  return { folded, durationMs, unfold }
}
