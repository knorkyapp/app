import { onMounted, onUnmounted } from 'vue'
import { isTauri } from '@/storage'
import { clockOffsetMs } from '@/utils/clock'

export interface IdleReturn {
  idleStartIso: string
  awaySeconds: number
}

/**
 * Desktop-only: listen for the Rust `idle-ended` event and invoke `onReturn`
 * with the idle-start time (ISO) and away duration. No-op in the browser/tests.
 */
export function useIdleWatcher(onReturn: (e: IdleReturn) => void): void {
  let unlisten: (() => void) | null = null

  onMounted(async () => {
    if (!isTauri()) return
    const { listen } = await import('@tauri-apps/api/event')
    unlisten = await listen<{ idleStartMs: number; awaySeconds: number }>('idle-ended', (ev) => {
      onReturn({
        // Rust stamps the idle start with this device's own clock; the timers
        // it stops run on the corrected one (src/utils/clock.ts).
        idleStartIso: new Date(ev.payload.idleStartMs + clockOffsetMs()).toISOString(),
        awaySeconds: ev.payload.awaySeconds,
      })
    })
  })

  onUnmounted(() => {
    if (unlisten) unlisten()
  })
}
