import { onUnmounted } from 'vue'
import { useTimerStore } from '@/stores/timer'
import { useTimerHeartbeat } from '@/composables/useTimerHeartbeat'
import { useRemoteTimerDiscovery } from '@/composables/useRemoteTimerDiscovery'
import { restingInBackground } from '@/sync/web/tabHandover'

/**
 * Keeps running time safe across crashes, closes and other devices.
 */
export function useTimerSafety(): void {
  const timer = useTimerStore()
  const running = () => timer.runningEntries.length > 0

  // A "last seen alive" heartbeat while a timer runs (powers the closed-gap
  // detection), banking running durations on each beat so a crash loses at
  // most one interval of time.
  // A tab resting in the background banked when it was hidden, and banks again
  // at the next beat after it is back.
  useTimerHeartbeat(running, () => (restingInBackground() ? undefined : timer.persistRunning()))

  // Notices another device's timer while this one has none running. The
  // heartbeat above only beats while something runs here.
  useRemoteTimerDiscovery(running, () => timer.discover())

  // Best-effort persist on app-hide / tab-close so the bank is fresh at the
  // gap edge.
  function onAppHide(): void {
    if (running()) timer.persistRunning().catch(() => {})
  }
  window.addEventListener('pagehide', onAppHide)
  document.addEventListener('visibilitychange', onAppHide)
  onUnmounted(() => {
    window.removeEventListener('pagehide', onAppHide)
    document.removeEventListener('visibilitychange', onAppHide)
  })
}
