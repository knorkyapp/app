// The set of formats a backup can be written in. The backup store selects one
// by id and persists that choice; Settings → Backup offers the picker.
//
// File naming and rotation deliberately live outside this interface (see
// backupFile.ts). A backup folder should age by one consistent set of rules
// regardless of which strategy produced any given file in it.

import type { Repository } from '@/storage/Repository'
import { buildCompleteBackup, encodeCompleteBackup } from '@/backup/completeBackup'
import { backupFileName } from './backupFile'
import { createSuperProductivityBackup } from './superProductivityExport'

export interface BackupStrategy {
  /** Stable across releases: it is persisted in the user's settings. */
  id: string
  /** The i18n key of its name in the format picker. */
  labelKey: string
  /** Name of the file a backup taken at `now` should be written to. */
  fileName(now: Date): string
  /** The file's contents: text, or bytes for a compressed format. */
  build(repo: Repository, now: Date, locale: string): Promise<string | Uint8Array>
}

/**
 * Every row of every table, exactly as stored, gzip-compressed
 * (src/backup/completeBackup.ts). Nothing is lost, so it is what a restore
 * reads, and the default.
 */
const completeStrategy: BackupStrategy = {
  id: 'complete-v1',
  labelKey: 'settings.backupFormatComplete',
  fileName: (now) => backupFileName(now, '.json.gz'),
  build: async (repo, now) =>
    encodeCompleteBackup(buildCompleteBackup(await repo.dumpTables(), now)),
}

/**
 * A Super Productivity backup holding every workspace's clients, projects,
 * tasks and tracked time per day. Its layout matches the one the importer in
 * superProductivityImport.ts reads, so a file written here can be read straight
 * back in — see superProductivityExport.ts for the mapping. It keeps less than
 * the complete backup (no start and end times, no notes per entry), but Super
 * Productivity can open it.
 */
const superProductivityStrategy: BackupStrategy = {
  id: 'json-v1',
  labelKey: 'settings.backupFormatSuperProductivity',
  fileName: (now) => backupFileName(now),
  build: async (repo, now, locale) =>
    JSON.stringify(await createSuperProductivityBackup(repo, now, locale)),
}

export const BACKUP_STRATEGIES: readonly BackupStrategy[] = [
  completeStrategy,
  superProductivityStrategy,
]

export const DEFAULT_BACKUP_STRATEGY_ID = completeStrategy.id

/** The strategy with this id, falling back to the default for an unknown one. */
export function resolveBackupStrategy(id: string | null | undefined): BackupStrategy {
  return BACKUP_STRATEGIES.find((s) => s.id === id) ?? completeStrategy
}
