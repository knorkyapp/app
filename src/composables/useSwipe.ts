import { computed, onMounted, toValue, watch, type MaybeRefOrGetter, type Ref } from 'vue'
import { useEventListener, usePointerSwipe } from '@vueuse/core'

export type SwipeDirection = 'left' | 'right' | 'up' | 'down'

/** How far a finger must travel, in px, for a slow drag to count as a swipe. */
export const SWIPE_DISTANCE = 40
/** A flick this fast (px per ms) counts once it has moved `FLICK_MIN` px. */
const FLICK_SPEED = 0.5
/** Below this a press is a tap, not a swipe; also VueUse's swipe threshold. */
const FLICK_MIN = 16

export type SwipeActions = Partial<Record<SwipeDirection, () => void>>

export interface SwipeOptions {
  /** How far the element follows the finger, in px (visual feedback only). */
  follow?: number
  /** A slow drag must travel this far to count. */
  distance?: number
  /** Off, the element is left alone: no listeners, no `touch-action`. */
  enabled?: MaybeRefOrGetter<boolean>
}

/**
 * Swipes on an element, detected by VueUse's `usePointerSwipe`: each
 * direction in `actions` (read afresh on every swipe) fires its function on a long enough drag or a quick
 * flick. While the finger moves a direction that has an action, `offset`
 * follows it (capped at `follow`). A swipe swallows the click that follows,
 * so a swipe that starts on a button does not also press it.
 */
export function useSwipe(
  target: Ref<HTMLElement | null>,
  actions: MaybeRefOrGetter<SwipeActions>,
  { follow = 24, distance = SWIPE_DISTANCE, enabled = true }: SwipeOptions = {},
) {
  const el = computed(() => (toValue(enabled) ? target.value : null))
  let startT = 0
  let swiped = false

  const swipe = usePointerSwipe(el, {
    threshold: FLICK_MIN,
    onSwipeStart(e) {
      startT = e.timeStamp
      swiped = false
    },
    onSwipeEnd(e, direction) {
      swiped = true
      const action = direction === 'none' ? undefined : toValue(actions)[direction]
      if (!action) return
      const travel = Math.max(Math.abs(swipe.distanceX.value), Math.abs(swipe.distanceY.value))
      const speed = travel / Math.max(1, e.timeStamp - startT)
      if (travel >= distance || speed >= FLICK_SPEED) action()
    },
  })

  /** Where the element is pulled to, along the swipe's own axis. */
  const offset = computed(() => {
    const direction = swipe.direction.value
    if (!swipe.isSwiping.value || direction === 'none' || !toValue(actions)[direction]) {
      return { x: 0, y: 0 }
    }
    const clamp = (v: number) => Math.max(-follow, Math.min(follow, v))
    const horizontal = direction === 'left' || direction === 'right'
    return horizontal
      ? { x: clamp(-swipe.distanceX.value), y: 0 }
      : { x: 0, y: clamp(-swipe.distanceY.value) }
  })

  useEventListener(
    el,
    'click',
    (e: MouseEvent) => {
      if (!swiped) return
      swiped = false
      e.stopPropagation()
      e.preventDefault()
    },
    { capture: true },
  )

  // VueUse sets `pan-y`, right for a sideways swipe only. A vertical swipe
  // must not be taken by the page's scroll instead.
  const vertical = computed(() => Boolean(toValue(actions).up || toValue(actions).down))
  const applyTouchAction = () =>
    el.value?.style.setProperty('touch-action', vertical.value ? 'none' : 'pan-y')
  onMounted(applyTouchAction)
  watch([el, vertical], applyTouchAction, { flush: 'post' })

  return { offset, isSwiping: swipe.isSwiping }
}
