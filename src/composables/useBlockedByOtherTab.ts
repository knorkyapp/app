import { onUnmounted, ref, type Ref } from 'vue'
import { isTauri } from '@/storage'
import { DATABASE_FILE_LOCK } from '@/sync/web/databaseFile'

const CHECK_EVERY_MS = 2_000
/** A handover takes moments: this long means no one is answering. */
export const BLOCKED_AFTER_MS = 8_000

/**
 * True while this tab has been waiting long for the database file: a tab the
 * phone has stopped holds it and cannot be asked to let go. Only the user can
 * wake or close that tab, so the page says so instead of loading without end.
 */
export function useBlockedByOtherTab(): Ref<boolean> {
  const blocked = ref(false)
  if (isTauri() || typeof navigator === 'undefined' || !navigator.locks) return blocked

  let waitingSince: number | null = null
  async function check(): Promise<void> {
    const { pending = [] } = await navigator.locks.query()
    if (!pending.some((lock) => lock.name === DATABASE_FILE_LOCK)) {
      waitingSince = null
      blocked.value = false
      return
    }
    waitingSince ??= Date.now()
    blocked.value = Date.now() - waitingSince >= BLOCKED_AFTER_MS
  }

  const timer = setInterval(() => void check().catch(() => {}), CHECK_EVERY_MS)
  onUnmounted(() => clearInterval(timer))
  return blocked
}
