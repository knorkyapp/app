import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { useLongPress, LONG_PRESS_MS } from './useLongPress'

// jsdom has no PointerEvent; a MouseEvent carries the button and coordinates
const pointer = (x = 0, y = 0, button = 0) =>
  new MouseEvent('pointerdown', { clientX: x, clientY: y, button }) as PointerEvent

function setup() {
  const press = vi.fn()
  const tap = vi.fn()
  return { press, tap, h: useLongPress(press, tap) }
}

describe('useLongPress', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('taps on a short press', () => {
    const { press, tap, h } = setup()
    h.onPointerdown(pointer())
    vi.advanceTimersByTime(LONG_PRESS_MS - 1)
    h.onPointerup()
    h.onClick()
    expect(tap).toHaveBeenCalledOnce()
    expect(press).not.toHaveBeenCalled()
  })

  it('long-presses on a held press, and swallows the click that follows', () => {
    const { press, tap, h } = setup()
    h.onPointerdown(pointer())
    vi.advanceTimersByTime(LONG_PRESS_MS)
    expect(press).toHaveBeenCalledOnce()
    h.onPointerup()
    h.onClick()
    expect(tap).not.toHaveBeenCalled()
  })

  it('does not swallow the next tap when no click followed the long press', () => {
    const { tap, h } = setup()
    h.onPointerdown(pointer())
    vi.advanceTimersByTime(LONG_PRESS_MS)
    h.onPointerup()
    h.onPointerdown(pointer())
    h.onPointerup()
    h.onClick()
    expect(tap).toHaveBeenCalledOnce()
  })

  it('lets a finger that moves (a swipe) go without a long press', () => {
    const { press, h } = setup()
    h.onPointerdown(pointer(0, 0))
    h.onPointermove(pointer(30, 0))
    vi.advanceTimersByTime(LONG_PRESS_MS)
    expect(press).not.toHaveBeenCalled()
  })

  it('long-presses on a right-click, without the browser menu', () => {
    const { press, tap, h } = setup()
    h.onPointerdown(pointer(0, 0, 2))
    const menu = new MouseEvent('contextmenu', { cancelable: true })
    h.onContextmenu(menu)
    expect(menu.defaultPrevented).toBe(true)
    expect(press).toHaveBeenCalledOnce()
    expect(tap).not.toHaveBeenCalled()
  })

  it('opens once when the browser also sends its menu for a held finger', () => {
    const { press, h } = setup()
    h.onPointerdown(pointer())
    vi.advanceTimersByTime(LONG_PRESS_MS)
    h.onContextmenu(new MouseEvent('contextmenu', { cancelable: true }))
    expect(press).toHaveBeenCalledOnce()
  })

  it('opens again on a second context-menu key, with no press between', () => {
    const { press, h } = setup()
    h.onContextmenu(new MouseEvent('contextmenu', { cancelable: true }))
    h.onContextmenu(new MouseEvent('contextmenu', { cancelable: true }))
    expect(press).toHaveBeenCalledTimes(2)
  })
})
