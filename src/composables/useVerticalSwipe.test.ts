import { describe, it, expect, vi } from 'vitest'
import { useVerticalSwipe, SWIPE_DISTANCE } from './useVerticalSwipe'

// jsdom has no PointerEvent; the handlers read only clientY and timeStamp
const at = (clientY: number, timeStamp = 0) => {
  const e = new MouseEvent('pointer', { clientY })
  Object.defineProperty(e, 'timeStamp', { value: timeStamp })
  return e as unknown as PointerEvent
}

/** A drag from `from` to `to` taking `ms` (slow by default: no flick). */
function drag(s: ReturnType<typeof useVerticalSwipe>, from: number, to: number, ms = 1000) {
  s.handlers.pointerdown(at(from, 0))
  s.handlers.pointermove(at(to, ms / 2))
  s.handlers.pointerup(at(to, ms))
}

describe('useVerticalSwipe', () => {
  it('fires on a drag of the swipe distance the right way only', () => {
    const onSwipe = vi.fn()
    const s = useVerticalSwipe('up', onSwipe)
    drag(s, 500, 500 - SWIPE_DISTANCE + 1)
    drag(s, 500, 600) // down
    expect(onSwipe).not.toHaveBeenCalled()
    drag(s, 500, 500 - SWIPE_DISTANCE)
    expect(onSwipe).toHaveBeenCalledTimes(1)
  })

  it('fires on a short quick flick, but not on a short slow one', () => {
    const onSwipe = vi.fn()
    const s = useVerticalSwipe('up', onSwipe)
    drag(s, 500, 480, 1000) // 20px in a second
    expect(onSwipe).not.toHaveBeenCalled()
    drag(s, 500, 480, 30) // 20px in 30ms
    expect(onSwipe).toHaveBeenCalledTimes(1)
  })

  it('follows the finger a little while dragging, and lets go on release', () => {
    const s = useVerticalSwipe('down', () => {})
    s.handlers.pointerdown(at(100))
    s.handlers.pointermove(at(110))
    expect(s.offset.value).toBe(10)
    s.handlers.pointermove(at(400))
    expect(s.offset.value).toBe(24) // capped
    s.handlers.pointerup(at(400))
    expect(s.offset.value).toBe(0)
  })

  it('swallows the click after a drag, but not after a tap', () => {
    const s = useVerticalSwipe('up', () => {})
    const click = () => {
      const e = new MouseEvent('click', { cancelable: true })
      s.onClickCapture(e)
      return e.defaultPrevented
    }
    drag(s, 500, 480)
    expect(click()).toBe(true)
    drag(s, 500, 497) // a tap, give or take a wobble
    expect(click()).toBe(false)
  })
})
