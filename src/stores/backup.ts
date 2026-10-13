import { defineStore } from 'pinia'
import { computed, ref, watch } from 'vue'
import { getRepository, isTauri } from '@/storage'
import { settingsPersistence } from '@/utils/settingsPersistence'
import { useSettingsStore } from '@/stores/settings'
import { useUiStore } from '@/stores/ui'
import { i18n } from '@/i18n'
import { isOwnBackupFile, selectBackupFilesToDelete } from '@/utils/backupFile'
import { DEFAULT_BACKUP_STRATEGY_ID, resolveBackupStrategy } from '@/utils/backupStrategies'
import {
  deleteBackupFiles,
  listBackupFiles,
  writeBackupBytes,
  writeBackupFile,
} from '@/utils/backupFs'
import { settingKey } from '@/config/app'

const ENABLED_KEY = settingKey('backup.enabled')
const FOLDER_KEY = settingKey('backup.folder')
const INTERVAL_KEY = settingKey('backup.intervalMinutes')
const LAST_AT_KEY = settingKey('backup.lastBackupAt')
// Not the earlier `backup.strategyId`: that one was written for every user
// while only one format existed, so it says nothing about a choice. Reading a
// new key lets everyone start on the complete backup.
const STRATEGY_KEY = settingKey('backup.format')

/** The intervals offered in Settings, in minutes. */
export const BACKUP_INTERVALS = [5, 30, 60] as const
export type BackupInterval = (typeof BACKUP_INTERVALS)[number]

/** What one scheduler tick did: nothing was due, a backup ran, or it failed. */
export type BackupTickResult = 'skipped' | 'saved' | 'failed'

const isInterval = (v: unknown): v is BackupInterval =>
  BACKUP_INTERVALS.includes(v as BackupInterval)

export const useBackupStore = defineStore('backup', () => {
  const enabled = ref(false)
  const folder = ref<string | null>(null)
  const intervalMinutes = ref<BackupInterval>(30)
  const lastBackupAt = ref<number | null>(null)
  const lastFile = ref<string | null>(null)
  const lastError = ref<string | null>(null)
  const running = ref(false)
  // Which format backups are written in (Settings → Backup's picker).
  const strategyId = ref<string>(DEFAULT_BACKUP_STRATEGY_ID)
  let loaded = false

  // Whether we are in the desktop shell cannot change while the app runs, so it
  // is read once here rather than called inside the computed below — where it
  // would look reactive and silently never be re-evaluated.
  const desktop = isTauri()

  /** Scheduled backups need both a folder and the desktop filesystem. */
  const canRun = computed(() => desktop && !!folder.value)
  const active = computed(() => enabled.value && canRun.value)

  watch(enabled, (v) => {
    if (loaded) void settingsPersistence.set(ENABLED_KEY, v)
  })
  watch(folder, (v) => {
    if (loaded) void settingsPersistence.set(FOLDER_KEY, v)
  })
  watch(intervalMinutes, (v) => {
    if (loaded) void settingsPersistence.set(INTERVAL_KEY, v)
  })
  watch(strategyId, (v) => {
    if (loaded) void settingsPersistence.set(STRATEGY_KEY, v)
  })

  async function load(): Promise<void> {
    if (loaded) return
    const en = await settingsPersistence.get<boolean>(ENABLED_KEY)
    if (typeof en === 'boolean') enabled.value = en
    const fo = await settingsPersistence.get<string>(FOLDER_KEY)
    if (typeof fo === 'string' && fo) folder.value = fo
    const iv = await settingsPersistence.get<number>(INTERVAL_KEY)
    if (isInterval(iv)) intervalMinutes.value = iv
    const at = await settingsPersistence.get<number>(LAST_AT_KEY)
    if (typeof at === 'number' && Number.isFinite(at)) lastBackupAt.value = at
    // Normalized rather than trusted: a strategy that has been removed since
    // must fall back to the default, not break every backup from here on.
    const sid = await settingsPersistence.get<string>(STRATEGY_KEY)
    strategyId.value = resolveBackupStrategy(sid).id
    loaded = true
  }

  /**
   * Delete backups this app wrote that rotation no longer wants. Foreign files
   * in the folder are left alone — the user picked the folder and it may hold
   * anything, including other tools' exports.
   */
  async function rotate(dir: string, now: Date): Promise<void> {
    const files = (await listBackupFiles(dir)).filter((f) => isOwnBackupFile(f.fileName))
    const stale = selectBackupFilesToDelete(files, null, now)
    if (stale.length)
      await deleteBackupFiles(
        dir,
        stale.map((f) => f.fileName),
      )
  }

  /** The backup being written, for `settle`. */
  let inFlight: Promise<boolean> | null = null

  /** Resolves once no backup is being written. */
  async function settle(): Promise<void> {
    while (inFlight) await inFlight
  }

  /**
   * Write one backup now. Resolves silently when there is nothing to write to;
   * a failure is recorded in `lastError` rather than thrown, because the
   * scheduler's caller has nowhere to report it.
   *
   * `formatId` overrides the chosen format for this one backup: a restore
   * saves the current data as a complete backup first, whatever is chosen.
   *
   * The status-bar flash is raised here rather than at the call sites so every
   * trigger reports identically — the scheduler and the "Back up now" button
   * cannot drift apart, and a trigger added later gets it for free.
   */
  function runBackup(
    now: Date = new Date(),
    formatId: string = strategyId.value,
  ): Promise<boolean> {
    if (!folder.value || !desktop || running.value) return Promise.resolve(false)
    const run = writeOne(folder.value, now, formatId).finally(() => {
      if (inFlight === run) inFlight = null
    })
    inFlight = run
    return run
  }

  async function writeOne(dir: string, now: Date, formatId: string): Promise<boolean> {
    running.value = true
    lastError.value = null
    try {
      const repo = await getRepository()
      const strategy = resolveBackupStrategy(formatId)
      const contents = await strategy.build(repo, now, useSettingsStore().locale)
      const fileName = strategy.fileName(now)
      if (typeof contents === 'string') await writeBackupFile(dir, fileName, contents)
      else await writeBackupBytes(dir, fileName, contents)
      lastFile.value = fileName
      lastBackupAt.value = now.getTime()
      await settingsPersistence.set(LAST_AT_KEY, lastBackupAt.value)
      // Rotation failing must not invalidate a backup that is already on disk,
      // so the flash still reports success — the file the user asked for exists.
      // The rotation error stays visible in Settings.
      try {
        await rotate(dir, now)
      } catch (e) {
        lastError.value = String(e)
      }
      useUiStore().flashStatus(i18n.global.t('settings.backupSaved'))
      return true
    } catch (e) {
      lastError.value = (e as Error).message ?? String(e)
      useUiStore().flashStatus(i18n.global.t('settings.backupFailedShort'), 'error')
      return false
    } finally {
      running.value = false
    }
  }

  /** True when the interval has elapsed since the last successful backup. */
  function isDue(nowMs: number): boolean {
    if (!active.value || running.value) return false
    if (lastBackupAt.value === null) return true
    return nowMs - lastBackupAt.value >= intervalMinutes.value * 60_000
  }

  /**
   * One scheduler tick: back up if the interval has elapsed. Reports the three
   * outcomes separately rather than as a boolean — the scheduler has to tell a
   * quiet "nothing was due" apart from a backup that actually failed, so it can
   * stay silent for the first and speak up for the second.
   */
  async function tick(now: Date = new Date()): Promise<BackupTickResult> {
    if (!isDue(now.getTime())) return 'skipped'
    return (await runBackup(now)) ? 'saved' : 'failed'
  }

  return {
    enabled,
    folder,
    intervalMinutes,
    lastBackupAt,
    lastFile,
    lastError,
    running,
    strategyId,
    canRun,
    active,
    load,
    runBackup,
    settle,
    isDue,
    tick,
  }
})
