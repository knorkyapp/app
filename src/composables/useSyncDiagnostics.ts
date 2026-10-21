import { onBeforeUnmount, ref, watch } from 'vue'
import { useSyncStore, type SyncDiagnostics } from '@/stores/sync'
import { createLogger } from '@/utils/log'

const log = createLogger('sync')

/** How often the expert view reads the details again while it is open. */
export const DIAGNOSTICS_REFRESH_MS = 3_000

/**
 * The sync details for the expert view, read again every
 * `DIAGNOSTICS_REFRESH_MS` and whenever the status changes, while the
 * component that uses this is mounted.
 */
export function useSyncDiagnostics() {
  const sync = useSyncStore()
  const details = ref<SyncDiagnostics | null>(null)
  /** Why the last read failed; null once one works. */
  const failure = ref<string | null>(null)
  const loaded = ref(false)
  let reading = false

  async function refresh(): Promise<void> {
    if (reading) return
    reading = true
    try {
      details.value = await sync.diagnostics()
      failure.value = null
    } catch (err) {
      log.warn('could not read the sync details', err)
      failure.value = err instanceof Error ? err.message : String(err)
    } finally {
      reading = false
      loaded.value = true
    }
  }

  const timer = setInterval(() => void refresh(), DIAGNOSTICS_REFRESH_MS)
  const stop = watch(
    () => sync.status,
    () => void refresh(),
  )
  void refresh()
  onBeforeUnmount(() => {
    clearInterval(timer)
    stop()
  })

  return { details, failure, loaded, refresh }
}
