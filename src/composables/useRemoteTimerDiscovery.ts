import { onUnmounted } from 'vue'
import { createLogger } from '@/utils/log'
import { restingInBackground } from '@/sync/web/tabHandover'

const log = createLogger('timer')

/** Same cadence as the heartbeat, so "within one beat" means the same thing. */
export const DISCOVERY_INTERVAL_MS = 15_000

/**
 * Re-read the running set every beat while nothing runs on this device.
 *
 * `useTimerHeartbeat` only ticks while something is running here, so it cannot
 * be the thing that notices another device's timer. This beat covers exactly
 * the gap it leaves and stands down otherwise: two re-reads per beat would
 * race on the timer store's local-revision guard for no gain.
 *
 * setInterval, not rAF, for the heartbeat's reason: rAF stops while the
 * window sits in the tray, which is when a remote timer is most likely to
 * start unnoticed.
 */
export function useRemoteTimerDiscovery(
  isRunning: () => boolean,
  discover: () => Promise<void>,
): void {
  function beat(): void {
    if (isRunning() || restingInBackground()) return
    discover().catch((e) => log.error('remote timer discovery failed', e))
  }
  function onVisible(): void {
    if (document.visibilityState === 'visible') beat()
  }

  beat()
  const id = setInterval(beat, DISCOVERY_INTERVAL_MS)
  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisible)

  onUnmounted(() => {
    clearInterval(id)
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisible)
  })
}
