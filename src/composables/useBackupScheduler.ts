import { onScopeDispose } from 'vue'
import { useBackupStore } from '@/stores/backup'

/** How often the scheduler asks the store whether a backup is due. */
export const BACKUP_TICK_MS = 60_000

/**
 * Drives automatic backups while the app is open.
 *
 * A fixed one-minute tick that asks "is one due?" rather than a setInterval
 * sized to the chosen interval: the due check compares against the persisted
 * lastBackupAt, so changing the interval, or closing and reopening the app,
 * takes effect immediately instead of restarting a long timer from zero.
 * Install once, in App.vue.
 *
 * Reporting the outcome is not this composable's job — the store flashes the
 * status bar for every backup it writes, however it was triggered.
 */
export function useBackupScheduler(tickMs = BACKUP_TICK_MS): void {
  const backup = useBackupStore()

  void backup.load().then(() => backup.tick())

  const timer = setInterval(() => {
    void backup.tick()
  }, tickMs)

  onScopeDispose(() => clearInterval(timer))
}
