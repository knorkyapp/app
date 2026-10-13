import { describe, it, expect } from 'vitest'
import {
  BACKUP_FILENAME_PREFIX,
  DEFAULT_MAX_BACKUP_FILES,
  KEEP_RECENT_BACKUP_FILES,
  backupFileName,
  backupTimestamp,
  isOwnBackupFile,
  normalizeBackupFileCountLimit,
  selectBackupFilesToDelete,
  type BackupFileMeta,
} from './backupFile'
import { APP_SLUG } from '@/config/app'

/** A backup written on `day` at `hour`, with an mtime to match. */
function file(day: string, hour: number): BackupFileMeta {
  const d = new Date(`${day}T${String(hour).padStart(2, '0')}:00:00`)
  return { fileName: backupFileName(d), mtime: d.getTime() }
}

describe('backup file names', () => {
  it('formats timestamps in local time', () => {
    // constructed without a Z so it is local time, which is what the name uses
    expect(backupTimestamp(new Date(2026, 5, 18, 11, 45, 46))).toBe('2026-06-18_114546')
    expect(backupFileName(new Date(2026, 5, 18, 11, 45, 46))).toBe(
      `${APP_SLUG}-backup_2026-06-18_114546.json`,
    )
  })

  it('names the complete backup .json.gz', () => {
    expect(backupFileName(new Date(2026, 5, 18, 11, 45, 46), '.json.gz')).toBe(
      `${APP_SLUG}-backup_2026-06-18_114546.json.gz`,
    )
  })

  it('pads single-digit parts', () => {
    expect(backupTimestamp(new Date(2026, 0, 2, 3, 4, 5))).toBe('2026-01-02_030405')
  })

  it('recognises only its own names, so foreign files are never rotated', () => {
    expect(isOwnBackupFile(`${APP_SLUG}-backup_2026-06-18_114546.json`)).toBe(true)
    expect(isOwnBackupFile(`${APP_SLUG}-backup_2026-06-18_114546.json.gz`)).toBe(true)
    // a date with no time, a bare timestamp, and a name another tool might write
    expect(isOwnBackupFile(`${APP_SLUG}-backup_2026-06-18.json`)).toBe(false)
    expect(isOwnBackupFile('2026-06-18_114546.json')).toBe(false)
    expect(isOwnBackupFile('sp-backup_2026-06-18_114546.json')).toBe(false)
    expect(isOwnBackupFile('notes.json')).toBe(false)
    expect(isOwnBackupFile(`${APP_SLUG}-backup_2026-06-18_114546.json.bak`)).toBe(false)
    expect(isOwnBackupFile(`${APP_SLUG}-backup_2026-06-18_114546.json.gz.part`)).toBe(false)
    expect(isOwnBackupFile(`${APP_SLUG}-backup_2026-06-18_114546.gz`)).toBe(false)
  })
})

describe('normalizeBackupFileCountLimit', () => {
  it('defaults when the limit is absent or not a number', () => {
    expect(normalizeBackupFileCountLimit(null)).toBe(DEFAULT_MAX_BACKUP_FILES)
    expect(normalizeBackupFileCountLimit(undefined)).toBe(DEFAULT_MAX_BACKUP_FILES)
    expect(normalizeBackupFileCountLimit(NaN)).toBe(DEFAULT_MAX_BACKUP_FILES)
  })

  it('clamps to the supported range', () => {
    expect(normalizeBackupFileCountLimit(0)).toBe(1)
    expect(normalizeBackupFileCountLimit(-5)).toBe(1)
    expect(normalizeBackupFileCountLimit(9999)).toBe(DEFAULT_MAX_BACKUP_FILES)
    expect(normalizeBackupFileCountLimit(10.7)).toBe(10)
  })
})

describe('selectBackupFilesToDelete', () => {
  const now = new Date(2026, 5, 18, 12, 0, 0)

  it('deletes nothing while under the recent-files floor', () => {
    const files = Array.from({ length: KEEP_RECENT_BACKUP_FILES }, (_, i) => file('2026-06-18', i))
    expect(selectBackupFilesToDelete(files, null, now)).toEqual([])
  })

  it('keeps the newest 30 regardless of age', () => {
    // 40 backups all on one old day: 30 survive on recency alone, plus that
    // day's newest is already among them, so exactly 10 go.
    const files = Array.from({ length: 40 }, (_, i) => ({
      fileName: backupFileName(new Date(2026, 0, 1, 0, i, 0)),
      mtime: new Date(2026, 0, 1, 0, i, 0).getTime(),
    }))
    const deleted = selectBackupFilesToDelete(files, null, now)
    expect(deleted).toHaveLength(10)
    // the 10 oldest by mtime
    const deletedMtimes = deleted.map((f) => f.mtime).sort((a, b) => a - b)
    const oldest = files
      .map((f) => f.mtime)
      .sort((a, b) => a - b)
      .slice(0, 10)
    expect(deletedMtimes).toEqual(oldest)
  })

  it('keeps one file per day for the last three weeks', () => {
    // 5 backups a day for 25 days. Days 0-20 keep a daily; days 21-24 are
    // outside the daily window and only survive via the newest-30 rule.
    const at = (daysBack: number, hour: number): Date =>
      new Date(2026, 5, 18 - daysBack, hour, 0, 0) // rolls back into May past the 18th
    const files: BackupFileMeta[] = []
    for (let d = 0; d < 25; d++) {
      for (const hour of [8, 10, 12, 14, 16]) {
        files.push({ fileName: backupFileName(at(d, hour)), mtime: at(d, hour).getTime() })
      }
    }
    const deleted = selectBackupFilesToDelete(files, null, now)
    const kept = files.filter((f) => !deleted.some((d) => d.fileName === f.fileName))

    // 30 newest (6 days x 5) + one daily for each of the other 15 in-window days
    expect(kept).toHaveLength(KEEP_RECENT_BACKUP_FILES + 15)

    // every one of the last 21 days still has at least one backup
    for (let d = 0; d < 21; d++) {
      const marker = backupFileName(at(d, 0)).slice(0, BACKUP_FILENAME_PREFIX.length + 11)
      expect(
        kept.some((f) => f.fileName.startsWith(marker)),
        `day -${d} lost`,
      ).toBe(true)
    }
  })

  it('falls back to plain newest-N below the default limit', () => {
    const files = Array.from({ length: 12 }, (_, i) => file('2026-06-18', i))
    const deleted = selectBackupFilesToDelete(files, 5, now)
    expect(deleted).toHaveLength(7)
    const keptMtimes = files
      .filter((f) => !deleted.some((d) => d.fileName === f.fileName))
      .map((f) => f.mtime)
    expect(Math.min(...keptMtimes)).toBeGreaterThan(Math.max(...deleted.map((d) => d.mtime)))
  })

  it('does not mutate its input', () => {
    const files = Array.from({ length: 40 }, (_, i) => file('2026-01-01', i % 24))
    const before = files.map((f) => f.fileName)
    selectBackupFilesToDelete(files, null, now)
    expect(files.map((f) => f.fileName)).toEqual(before)
  })
})
