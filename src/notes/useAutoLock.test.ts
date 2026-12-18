import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope, ref, type EffectScope } from 'vue'
import { setVisibility } from './testing/noteHarness'
import { NOTE_IDLE_LOCK_MS, NOTE_WINDOW_HIDDEN, useAutoLock } from './useAutoLock'

const desktop = vi.hoisted(() => ({
  on: false,
  handlers: new Map<string, () => void>(),
  ready: Promise.resolve(),
}))
vi.mock('@/storage', async (original) => ({
  ...(await original<typeof import('@/storage')>()),
  isTauri: () => desktop.on,
}))
vi.mock('@tauri-apps/api/event', () => ({
  listen: async (name: string, handler: () => void) => {
    await desktop.ready
    desktop.handlers.set(name, handler)
    return () => desktop.handlers.delete(name)
  },
}))

const MINUTE = 60_000

describe('useAutoLock', () => {
  const active = ref(true)
  const lock = vi.fn(() => {
    active.value = false
  })
  let scope: EffectScope

  function start() {
    scope = effectScope()
    scope.run(() => useAutoLock(active, lock))
  }

  beforeEach(() => {
    vi.useFakeTimers()
    setVisibility('visible')
    active.value = true
    lock.mockClear()
    desktop.on = false
    desktop.ready = Promise.resolve()
    desktop.handlers.clear()
  })
  afterEach(() => {
    scope.stop()
    vi.useRealTimers()
  })

  it('locks after 5 minutes without input, also when the timer slept', () => {
    start()
    vi.advanceTimersByTime(NOTE_IDLE_LOCK_MS - 1)
    expect(lock).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(lock).toHaveBeenCalledOnce()

    // asleep: the clock moves on, no timer runs
    active.value = true
    vi.setSystemTime(Date.now() + 60 * MINUTE)
    window.dispatchEvent(new Event('focus'))
    expect(lock).toHaveBeenCalledTimes(2)

    // awake again without any event: the next look at the clock finds out
    active.value = true
    vi.setSystemTime(Date.now() + 60 * MINUTE)
    vi.advanceTimersByTime(10_000)
    expect(lock).toHaveBeenCalledTimes(3)
  })

  it('the first key after a sleep locks instead of counting as input', () => {
    start()
    vi.setSystemTime(Date.now() + 60 * MINUTE)
    document.body.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true }))
    expect(lock).toHaveBeenCalledOnce()
  })

  it.each(['keydown', 'pointerdown', 'input', 'wheel', 'touchmove'])(
    'input after 4 minutes starts the 5 minutes again (%s)',
    (name) => {
      start()
      vi.advanceTimersByTime(4 * MINUTE)
      document.body.dispatchEvent(new Event(name, { bubbles: true }))
      vi.advanceTimersByTime(5 * MINUTE - 1)
      expect(lock).not.toHaveBeenCalled()
      vi.advanceTimersByTime(1)
      expect(lock).toHaveBeenCalledOnce()
    },
  )

  it('locks when the page is hidden or left, but only while active', () => {
    start()
    setVisibility('hidden')
    expect(lock).toHaveBeenCalledOnce()
    window.dispatchEvent(new Event('pagehide'))
    expect(lock).toHaveBeenCalledOnce()
    active.value = true
    window.dispatchEvent(new Event('pagehide'))
    expect(lock).toHaveBeenCalledTimes(2)
  })

  it('locks when the desktop window goes to the tray', async () => {
    desktop.on = true
    start()
    await vi.waitFor(() => expect(desktop.handlers.has(NOTE_WINDOW_HIDDEN)).toBe(true))
    desktop.handlers.get(NOTE_WINDOW_HIDDEN)!()
    expect(lock).toHaveBeenCalledOnce()
    scope.stop()
    expect(desktop.handlers.size).toBe(0)
  })

  it('stops listening when it ended while the listener was being set up', async () => {
    desktop.on = true
    let ready = () => {}
    desktop.ready = new Promise((resolve) => (ready = resolve))
    const set = vi.spyOn(desktop.handlers, 'set')
    start()
    scope.stop()
    ready()
    await vi.waitFor(() => expect(set).toHaveBeenCalledOnce())
    await vi.waitFor(() => expect(desktop.handlers.size).toBe(0))
  })

  it('leaves no timer and no listener behind', () => {
    start()
    scope.stop()
    expect(vi.getTimerCount()).toBe(0)
    setVisibility('hidden')
    window.dispatchEvent(new Event('pagehide'))
    expect(lock).not.toHaveBeenCalled()
  })
})
