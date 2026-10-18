import { onScopeDispose, watch } from 'vue'
import { useAccountStore } from '@/stores/account'
import { clockReaderFor, measureOffset, nextOffset, type ReadServerClock } from '@/sync/serverClock'
import { clockOffsetMs, setClockOffset } from '@/utils/clock'
import { createLogger } from '@/utils/log'

const log = createLogger('server clock')

/** How often the offset is measured again while the app is open. */
export const REMEASURE_MS = 30 * 60_000
/** Coming back to the window measures again, but not more often than this. */
export const VISIBLE_MIN_GAP_MS = 60_000

/**
 * Keeps the app's clock (`src/utils/clock.ts`) on the data server's time while
 * signed in: measures on sign-in and when the data server changes, every
 * `REMEASURE_MS`, and when the window becomes visible again (a laptop that
 * slept may have had its clock changed). Signed out, the device's own clock
 * is used as it is.
 */
export function useServerClock(
  readerFor: (apiUrl: string) => ReadServerClock = clockReaderFor,
): void {
  const account = useAccountStore()
  let apiUrl = ''
  let lastRunAt = -Infinity
  let running = false
  let again = false

  // A failed measurement keeps the previous correction: a clock's error
  // changes slowly, and a failed reading says nothing about it. A result for
  // an address that is no longer configured is dropped.
  async function run(url: string): Promise<void> {
    const offset = await measureOffset(readerFor(url))
    if (offset !== null && url === apiUrl) setClockOffset(nextOffset(clockOffsetMs(), offset))
  }

  function measure(): void {
    if (apiUrl === '') return
    if (running) {
      again = true
      return
    }
    running = true
    lastRunAt = Date.now()
    run(apiUrl)
      .catch((err) => log.warn('measuring failed', err))
      .finally(() => {
        running = false
        if (again) {
          again = false
          measure()
        }
      })
  }

  // Only a signed-in device shares its times with others, so only it needs the
  // server's clock; a local-only install never calls the server. Nothing
  // happens before the account is loaded: the remembered offset holds until then.
  watch(
    () => (!account.loaded ? null : account.signedIn ? account.effective.apiUrl : ''),
    (next) => {
      if (next === null) return
      apiUrl = next
      if (next === '') setClockOffset(0)
      else measure()
    },
    { immediate: true },
  )

  const timer = setInterval(measure, REMEASURE_MS)

  function onVisibility(): void {
    if (document.visibilityState !== 'visible') return
    if (Date.now() - lastRunAt >= VISIBLE_MIN_GAP_MS) measure()
  }
  document.addEventListener('visibilitychange', onVisibility)

  onScopeDispose(() => {
    clearInterval(timer)
    document.removeEventListener('visibilitychange', onVisibility)
  })
}
