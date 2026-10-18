import { ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { getRepository } from '@/storage'
import { useAccountStore } from '@/stores/account'
import { useBackupStore } from '@/stores/backup'
import { useTimerStore } from '@/stores/timer'
import {
  BackupFileError,
  decodeCompleteBackup,
  prepareForRestore,
  summarize,
  type BackupFileProblem,
  type BackupSummary,
  type CompleteBackup,
} from '@/backup/completeBackup'
import {
  BACKUP_UNAVAILABLE,
  BROKEN_REFERENCES,
  NEWER_BACKUP,
  SYNC_ACTIVE_RESTORE,
} from '@/storage/sql/tableDump'
import { createLogger } from '@/utils/log'

const log = createLogger('backup')

/** The format a restore saves the current data in first: the one that loses nothing. */
const SAFETY_FORMAT = 'complete-v1'

export type RestorePhase = 'idle' | 'reading' | 'confirm' | 'restoring' | 'done'

const PROBLEM_KEYS: Record<BackupFileProblem, string> = {
  'not-a-backup': 'settings.restoreNotABackup',
  'super-productivity': 'settings.restoreSuperProductivity',
  'newer-version': 'settings.restoreNewer',
  damaged: 'settings.restoreDamaged',
  'too-large': 'settings.restoreTooLarge',
}

/** The refusals the database gives, by the prefix it starts them with. */
const REFUSAL_KEYS: [prefix: string, key: string][] = [
  [SYNC_ACTIVE_RESTORE.split(':')[0], 'settings.restoreSyncActive'],
  [NEWER_BACKUP, 'settings.restoreNewer'],
  [BROKEN_REFERENCES, 'settings.restoreDamaged'],
  [BACKUP_UNAVAILABLE.split(':')[0], 'settings.restoreUnavailable'],
]

/**
 * Restoring a complete backup from a file the user picks: read and check it,
 * show what it holds, and on confirmation save the current data as a backup
 * (when a backup folder is set) and then replace all data with the file's.
 * The app reloads afterwards, so every screen starts from the restored data.
 */
export function useBackupRestore(reload: () => void = () => window.location.reload()) {
  const { t } = useI18n()
  const backup = useBackupStore()
  const account = useAccountStore()
  const phase = ref<RestorePhase>('idle')
  const summary = ref<BackupSummary | null>(null)
  const fileName = ref<string | null>(null)
  const error = ref<string | null>(null)
  let chosen: CompleteBackup | null = null

  async function choose(file: File): Promise<void> {
    reset()
    fileName.value = file.name
    phase.value = 'reading'
    try {
      chosen = await decodeCompleteBackup(new Uint8Array(await file.arrayBuffer()))
      summary.value = summarize(chosen)
      phase.value = 'confirm'
    } catch (err) {
      fail(err)
    }
  }

  async function confirm(): Promise<void> {
    if (phase.value !== 'confirm' || !chosen) return
    phase.value = 'restoring'
    error.value = null
    let thaw: (() => void) | null = null
    try {
      // The database refuses too; asking first spares a pointless safety backup.
      if (account.signedIn) throw new Error(SYNC_ACTIVE_RESTORE)
      // No timer write may land between the safety backup and the reload: a
      // beat after the commit would write live time into a restored entry.
      thaw = await useTimerStore().freezeWrites()
      // A scheduled backup still writing would make this one return early.
      await backup.settle()
      if (backup.canRun && !(await backup.runBackup(new Date(), SAFETY_FORMAT))) {
        throw new SafetyBackupFailed()
      }
      await (await getRepository()).restoreTables(prepareForRestore(chosen))
      phase.value = 'done'
      reload()
    } catch (err) {
      thaw?.()
      fail(err)
    }
  }

  function cancel(): void {
    reset()
  }

  function reset(): void {
    chosen = null
    summary.value = null
    fileName.value = null
    error.value = null
    phase.value = 'idle'
  }

  function fail(err: unknown): void {
    chosen = null
    summary.value = null
    phase.value = 'idle'
    error.value = messageFor(err)
    log.error('could not restore the backup', err)
  }

  function messageFor(err: unknown): string {
    if (err instanceof BackupFileError) return t(PROBLEM_KEYS[err.problem])
    if (err instanceof SafetyBackupFailed) {
      return t('settings.restoreSafetyFailed', { error: backup.lastError ?? '' })
    }
    const message = err instanceof Error ? err.message : String(err)
    const refusal = REFUSAL_KEYS.find(([prefix]) => message.startsWith(prefix))
    return refusal ? t(refusal[1]) : t('settings.restoreFailed', { error: message })
  }

  return { phase, summary, fileName, error, choose, confirm, cancel }
}

class SafetyBackupFailed extends Error {
  constructor() {
    super('the backup of the current data failed')
  }
}
