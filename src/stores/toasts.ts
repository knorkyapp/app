import { defineStore } from 'pinia'
import { ref } from 'vue'

export interface Toast {
  id: number
  message: string
  /** Optional action button (e.g. "Undo"). */
  actionLabel?: string
  onAction?: () => void
  /** Auto-dismiss delay in ms (0 = sticky). Drives the countdown indicator. */
  duration: number
}

const DEFAULT_DURATION = 5000

interface TimerState {
  handle: ReturnType<typeof setTimeout>
  remaining: number
  startedAt: number
}

export const useToastsStore = defineStore('toasts', () => {
  const items = ref<Toast[]>([])
  let seq = 0
  const timers = new Map<number, TimerState>()

  function dismiss(id: number) {
    items.value = items.value.filter((t) => t.id !== id)
    const t = timers.get(id)
    if (t) {
      clearTimeout(t.handle)
      timers.delete(id)
    }
  }

  function arm(id: number, ms: number) {
    timers.set(id, {
      handle: setTimeout(() => dismiss(id), ms),
      remaining: ms,
      startedAt: Date.now(),
    })
  }

  /** Show a toast; auto-dismisses after `duration` ms (0 = sticky). Returns its id. */
  function show(toast: Omit<Toast, 'id' | 'duration'>, duration = DEFAULT_DURATION): number {
    const id = ++seq
    items.value = [...items.value, { ...toast, id, duration }]
    if (duration > 0) arm(id, duration)
    return id
  }

  /** Pause the auto-dismiss countdown (e.g. while hovered), banking the time left. */
  function pause(id: number) {
    const t = timers.get(id)
    if (!t) return
    clearTimeout(t.handle)
    t.remaining = Math.max(0, t.remaining - (Date.now() - t.startedAt))
  }

  /** Resume a paused countdown from the remaining time. */
  function resume(id: number) {
    const t = timers.get(id)
    if (!t) return
    if (t.remaining <= 0) {
      dismiss(id)
      return
    }
    arm(id, t.remaining)
  }

  /** Run a toast's action then dismiss it. */
  function runAction(id: number) {
    const t = items.value.find((x) => x.id === id)
    t?.onAction?.()
    dismiss(id)
  }

  return { items, show, dismiss, runAction, pause, resume }
})
