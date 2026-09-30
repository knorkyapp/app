// The set of formats a backup can be written in.
//
// One strategy is registered today, but the backup store selects it by id and
// persists that choice, so adding a second format is additive: implement the
// interface, register it here, and surface a picker in Settings. Nothing in the
// store, the scheduler, the filesystem seam or rotation needs to change.
//
// File naming and rotation deliberately live outside this interface (see
// backupFile.ts). A backup folder should age by one consistent set of rules
// regardless of which strategy produced any given file in it.

import type { Repository } from '@/storage/Repository'
import { backupFileName } from './backupFile'
import { createSuperProductivityBackup } from './superProductivityExport'

export interface BackupStrategy {
  /** Stable across releases: it is persisted in the user's settings. */
  id: string
  /** Name of the file a backup taken at `now` should be written to. */
  fileName(now: Date): string
  /** The backup document itself, ready to be serialized as JSON. */
  build(repo: Repository, now: Date, locale: string): Promise<unknown>
}

/**
 * A JSON document holding every workspace's clients, projects, tasks and
 * tracked time. Its layout matches the one the importer in
 * superProductivityImport.ts reads, so a file written here can be read straight
 * back in — see superProductivityExport.ts for the mapping.
 */
const jsonStrategy: BackupStrategy = {
  id: 'json-v1',
  fileName: (now) => backupFileName(now),
  build: (repo, now, locale) => createSuperProductivityBackup(repo, now, locale),
}

export const BACKUP_STRATEGIES: readonly BackupStrategy[] = [jsonStrategy]

export const DEFAULT_BACKUP_STRATEGY_ID = jsonStrategy.id

/** The strategy with this id, falling back to the default for an unknown one. */
export function resolveBackupStrategy(id: string | null | undefined): BackupStrategy {
  return BACKUP_STRATEGIES.find((s) => s.id === id) ?? jsonStrategy
}
