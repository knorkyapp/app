import { onScopeDispose, watch, type Ref } from 'vue'
import { isTauri } from '@/storage'
import { createLogger } from '@/utils/log'

export const NOTE_IDLE_LOCK_MS = 5 * 60_000
/** How often the idle time is looked at: timers stop while a laptop sleeps. */
const IDLE_CHECK_MS = 10_000
/**
 * Sent by the desktop shell (`lib.rs`) when the window goes to the tray or is
 * minimised, which may not change the page's visibility.
 */
export const NOTE_WINDOW_HIDDEN = 'note-window-hidden'

const log = createLogger('notes')

/** Calls `onHidden` whenever the page goes out of sight or is being left. */
export function usePageHidden(onHidden: () => void): void {
  const onVisibility = () => {
    if (document.visibilityState === 'hidden') onHidden()
  }
  document.addEventListener('visibilitychange', onVisibility)
  window.addEventListener('pagehide', onHidden)

  let disposed = false
  let unlisten: (() => void) | null = null
  async function listenToWindow(): Promise<void> {
    const { listen } = await import('@tauri-apps/api/event')
    const stop = await listen(NOTE_WINDOW_HIDDEN, () => {
      if (!disposed) onHidden()
    })
    if (disposed) stop()
    else unlisten = stop
  }
  if (isTauri()) listenToWindow().catch((e) => log.error('could not watch the window', e))

  onScopeDispose(() => {
    disposed = true
    document.removeEventListener('visibilitychange', onVisibility)
    window.removeEventListener('pagehide', onHidden)
    unlisten?.()
  })
}

// Scrolling a long note is input too: by wheel, or by a finger that moved
// after its pointerdown.
const ACTIVITY = ['keydown', 'pointerdown', 'input', 'wheel', 'touchmove'] as const
const WAKE = ['focus', 'pageshow'] as const

/**
 * Locks while `active`: at once when the page is hidden, and after five
 * minutes without input.
 */
export function useAutoLock(active: Ref<boolean>, lock: () => void): void {
  let lastInput = 0
  let timer: ReturnType<typeof setTimeout> | undefined

  /** Locks when the time is up; otherwise looks again later. */
  function check(): void {
    clearTimeout(timer)
    if (!active.value) return
    const now = Date.now()
    lastInput = Math.min(lastInput, now) // the clock was set back
    const left = lastInput + NOTE_IDLE_LOCK_MS - now
    if (left <= 0) lock()
    else timer = setTimeout(check, Math.min(left, IDLE_CHECK_MS))
  }

  function onActivity(): void {
    // The first key after a sleep comes before any timer: it must not count
    // as input in time.
    check()
    lastInput = Date.now()
  }

  function onVisible(): void {
    if (document.visibilityState === 'visible') check()
  }

  // On the window and capturing: before the editor sees the event.
  for (const name of ACTIVITY) window.addEventListener(name, onActivity, true)
  for (const name of WAKE) window.addEventListener(name, check)
  document.addEventListener('visibilitychange', onVisible)

  watch(
    active,
    () => {
      lastInput = Date.now()
      check()
    },
    { immediate: true, flush: 'sync' },
  )

  usePageHidden(() => {
    if (active.value) lock()
  })

  onScopeDispose(() => {
    clearTimeout(timer)
    for (const name of ACTIVITY) window.removeEventListener(name, onActivity, true)
    for (const name of WAKE) window.removeEventListener(name, check)
    document.removeEventListener('visibilitychange', onVisible)
  })
}
