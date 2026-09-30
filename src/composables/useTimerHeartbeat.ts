import { onUnmounted, watch } from 'vue'
import { clearHeartbeat, writeHeartbeat } from './timerHeartbeat'

/** How often to refresh the heartbeat while a timer is running. */
const HEARTBEAT_INTERVAL_MS = 15_000

/**
 * Persist a "last seen alive" timestamp while a timer is running, so the next
 * launch can detect how long the app was closed (see timerHeartbeat.ts).
 *
 * Uses setInterval — NOT requestAnimationFrame — on purpose: rAF is paused while
 * the window is hidden/minimized/in the tray, which is exactly when a long-running
 * timer most needs a fresh heartbeat. Background setInterval keeps firing (merely
 * throttled), so the heartbeat stays current right up until the process dies.
 *
 * @param isRunning  Predicate returning true while at least one timer is active.
 * @param onBeat     Optional callback invoked on each interval tick (after the
 *                   heartbeat timestamp is written). Use it to bank running
 *                   durations so a crash loses at most one interval of time.
 */
export function useTimerHeartbeat(
  isRunning: () => boolean,
  onBeat?: () => void | Promise<void>,
): void {
  let intervalId: ReturnType<typeof setInterval> | null = null

  function startTicking(): void {
    if (intervalId !== null) return
    intervalId = setInterval(() => {
      writeHeartbeat()
      onBeat?.()
    }, HEARTBEAT_INTERVAL_MS)
  }
  function stopTicking(): void {
    if (intervalId !== null) {
      clearInterval(intervalId)
      intervalId = null
    }
  }
  // capture the exact moment the app is being hidden/closed (most precise gap edge)
  function onHide(): void {
    if (isRunning()) writeHeartbeat()
  }

  watch(
    isRunning,
    (running, wasRunning) => {
      if (running) {
        writeHeartbeat() // mark immediately, then keep refreshing
        startTicking()
      } else if (wasRunning) {
        // genuine running -> stopped transition: clear so no false prompt next boot.
        // (wasRunning guard avoids wiping a boot heartbeat before the timer loads.)
        stopTicking()
        clearHeartbeat()
      }
    },
    { immediate: true },
  )

  if (typeof window !== 'undefined') {
    window.addEventListener('pagehide', onHide)
    document.addEventListener('visibilitychange', onHide)
  }

  onUnmounted(() => {
    stopTicking()
    if (typeof window !== 'undefined') {
      window.removeEventListener('pagehide', onHide)
      document.removeEventListener('visibilitychange', onHide)
    }
  })
}
