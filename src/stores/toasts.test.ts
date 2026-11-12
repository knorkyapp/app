// @vitest-environment node
import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useToastsStore } from './toasts'

describe('toasts store', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.useFakeTimers()
  })
  afterEach(() => vi.useRealTimers())

  it('shows and auto-dismisses after the duration', () => {
    const toasts = useToastsStore()
    toasts.show({ message: 'Hi' }, 1000)
    expect(toasts.items).toHaveLength(1)
    vi.advanceTimersByTime(1000)
    expect(toasts.items).toHaveLength(0)
  })

  it('does not auto-dismiss when duration is 0', () => {
    const toasts = useToastsStore()
    toasts.show({ message: 'Sticky' }, 0)
    vi.advanceTimersByTime(60_000)
    expect(toasts.items).toHaveLength(1)
  })

  it('runAction invokes the callback then dismisses', () => {
    const toasts = useToastsStore()
    const onAction = vi.fn()
    const id = toasts.show({ message: 'Undo me', actionLabel: 'Undo', onAction }, 0)
    toasts.runAction(id)
    expect(onAction).toHaveBeenCalledOnce()
    expect(toasts.items).toHaveLength(0)
  })

  it('dismiss removes a specific toast and clears its timer', () => {
    const toasts = useToastsStore()
    const id = toasts.show({ message: 'A' }, 1000)
    toasts.show({ message: 'B' }, 1000)
    toasts.dismiss(id)
    expect(toasts.items.map((t) => t.message)).toEqual(['B'])
  })

  it('defaults to a 5s duration exposed on the toast', () => {
    const toasts = useToastsStore()
    toasts.show({ message: 'Hi' })
    expect(toasts.items[0].duration).toBe(5000)
  })

  it('pause halts auto-dismiss; resume finishes the remaining time', () => {
    const toasts = useToastsStore()
    const id = toasts.show({ message: 'x' }, 1000)
    vi.advanceTimersByTime(400)
    toasts.pause(id)
    vi.advanceTimersByTime(5000) // paused -> nothing happens
    expect(toasts.items).toHaveLength(1)
    toasts.resume(id)
    vi.advanceTimersByTime(600) // ~600ms remained
    expect(toasts.items).toHaveLength(0)
  })
})
