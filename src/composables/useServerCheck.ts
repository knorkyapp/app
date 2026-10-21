import { ref } from 'vue'
import { useAccountStore } from '@/stores/account'
import { clockReaderFor, offsetFrom, type ReadServerClock } from '@/sync/serverClock'
import { clockOffsetMs } from '@/utils/clock'
import { createLogger } from '@/utils/log'

const log = createLogger('sync')

/** What one check of the data server found. */
export type ServerCheck =
  | {
      reachable: true
      /** How long the answer took. */
      roundTripMs: number
      /** How far this device's clock is off the server's, as measured now. */
      offsetMs: number | null
      /** The offset the app's clock uses (`utils/clock.ts`). */
      appliedOffsetMs: number
      checkedAt: string
    }
  | { reachable: false; message: string; checkedAt: string }

/**
 * "Test connection": one request to the data server's `/health`, which needs
 * no sign-in, timed. `read` is swapped in tests.
 */
export function useServerCheck(read?: (apiUrl: string) => ReadServerClock) {
  const account = useAccountStore()
  const result = ref<ServerCheck | null>(null)
  const checking = ref(false)

  async function check(): Promise<void> {
    // signed out, the app contacts no data server at all
    if (!account.signedIn) return
    const apiUrl = account.effective.apiUrl
    checking.value = true
    try {
      const sample = await (read ?? clockReaderFor)(apiUrl)()
      result.value = {
        reachable: true,
        roundTripMs: Math.max(0, sample.receivedAt - sample.sentAt),
        offsetMs: offsetFrom([sample]),
        appliedOffsetMs: clockOffsetMs(),
        checkedAt: new Date().toISOString(),
      }
    } catch (err) {
      log.warn('the data server did not answer the check', err)
      const message = err instanceof Error ? err.message : String(err)
      result.value = { reachable: false, message, checkedAt: new Date().toISOString() }
    } finally {
      checking.value = false
    }
  }

  return { result, checking, check }
}
