import { APP_SLUG } from '@/config/app'
// Backup file naming and rotation. Deliberately format-agnostic: every backup
// strategy (see backupStrategies.ts) writes through this, so one folder ages by
// one set of rules no matter which strategy produced a given file.
//
// The prefix exists because the user picks the folder and it may hold anything
// else; rotation only ever considers files matching our own name pattern. The
// cost is that the daily-keep pass below has to look for the date *after* the
// prefix rather than at the start of the name.

export const BACKUP_FILENAME_PREFIX = `${APP_SLUG}-backup`

/** Newest N files are always kept, whatever their age. */
export const KEEP_RECENT_BACKUP_FILES = 30
/** Plus the newest file from each of the last N days. */
export const KEEP_DAILY_BACKUP_DAYS = 21
export const DEFAULT_MAX_BACKUP_FILES = KEEP_RECENT_BACKUP_FILES + KEEP_DAILY_BACKUP_DAYS
export const MIN_BACKUP_FILES = 1

const pad = (n: number): string => String(n).padStart(2, '0')

/** Local-time `YYYY-MM-DD` — the date half of a backup filename. */
export function backupDatePart(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

/** `YYYY-MM-DD_HHmmss`, in local time — sorts chronologically as a string. */
export function backupTimestamp(d: Date): string {
  return `${backupDatePart(d)}_${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`
}

/** The extensions backups are written with: plain JSON, and the complete backup's. */
export type BackupExtension = '.json' | '.json.gz'

export function backupFileName(d: Date, extension: BackupExtension = '.json'): string {
  return `${BACKUP_FILENAME_PREFIX}_${backupTimestamp(d)}${extension}`
}

/** True for a name this app wrote, so rotation never touches a foreign file. */
export function isOwnBackupFile(fileName: string): boolean {
  return new RegExp(`^${BACKUP_FILENAME_PREFIX}_\\d{4}-\\d{2}-\\d{2}_\\d{6}\\.json(\\.gz)?$`).test(
    fileName,
  )
}

export interface BackupFileMeta {
  fileName: string
  /** Epoch ms. */
  mtime: number
}

export function normalizeBackupFileCountLimit(maxBackupFiles?: number | null): number {
  if (typeof maxBackupFiles !== 'number' || !Number.isFinite(maxBackupFiles)) {
    return DEFAULT_MAX_BACKUP_FILES
  }
  return Math.min(DEFAULT_MAX_BACKUP_FILES, Math.max(MIN_BACKUP_FILES, Math.floor(maxBackupFiles)))
}

/**
 * Which files rotation should delete: keep the newest KEEP_RECENT_BACKUP_FILES
 * unconditionally, plus one file per day for the last KEEP_DAILY_BACKUP_DAYS,
 * so recent history stays dense while older history thins out to daily. Below
 * the default limit it degrades to a plain "keep the newest N".
 *
 * Pure and total: callers pass the directory listing, so this is unit-testable
 * without touching a disk.
 */
export function selectBackupFilesToDelete<T extends BackupFileMeta>(
  files: T[],
  maxBackupFiles?: number | null,
  now: Date = new Date(),
): T[] {
  const limit = normalizeBackupFileCountLimit(maxBackupFiles)

  const newestFirst = [...files].sort(
    (a, b) => b.mtime - a.mtime || b.fileName.localeCompare(a.fileName),
  )

  if (limit < DEFAULT_MAX_BACKUP_FILES) {
    if (newestFirst.length <= limit) return []
    const keep = new Set(newestFirst.slice(0, limit).map((f) => f.fileName))
    return newestFirst.filter((f) => !keep.has(f.fileName))
  }

  if (newestFirst.length <= KEEP_RECENT_BACKUP_FILES) return []

  const keep = new Set<string>()
  for (const f of newestFirst.slice(0, KEEP_RECENT_BACKUP_FILES)) keep.add(f.fileName)

  for (let d = 0; d < KEEP_DAILY_BACKUP_DAYS; d++) {
    const date = new Date(now)
    date.setDate(date.getDate() - d)
    // the date sits after the prefix, so the marker has to include it
    const marker = `${BACKUP_FILENAME_PREFIX}_${backupDatePart(date)}`
    const dayBackup = newestFirst.find((f) => f.fileName.startsWith(marker))
    if (dayBackup) keep.add(dayBackup.fileName)
  }

  return newestFirst.filter((f) => !keep.has(f.fileName))
}
