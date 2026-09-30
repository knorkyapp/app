// Filesystem seam for backups. The @tauri-apps/plugin-fs scope is pinned to
// $APPCONFIG/keymap.json (see src-tauri/capabilities/default.json) and the
// backup folder is chosen at runtime, so these go through Rust commands
// instead — which also keeps the delete guard (plain .json names only, no
// traversal) on the side of the process that owns the disk.

import { isTauri } from '@/storage'
import type { BackupFileMeta } from './backupFile'

async function invoker() {
  const { invoke } = await import('@tauri-apps/api/core')
  return invoke
}

/** Backups already in `folder`, newest-first ordering left to the caller. */
export async function listBackupFiles(folder: string): Promise<BackupFileMeta[]> {
  if (!isTauri()) return []
  return (await invoker())<BackupFileMeta[]>('list_backup_files', { folder })
}

/** Write `contents` as `fileName` in `folder`; returns the full path written. */
export async function writeBackupFile(
  folder: string,
  fileName: string,
  contents: string,
): Promise<string> {
  if (!isTauri()) throw new Error('Backups are only available in the desktop app.')
  return (await invoker())<string>('write_backup_file', { folder, fileName, contents })
}

/** Delete named backups from `folder`; returns how many were removed. */
export async function deleteBackupFiles(folder: string, fileNames: string[]): Promise<number> {
  if (!isTauri() || fileNames.length === 0) return 0
  return (await invoker())<number>('delete_backup_files', { folder, fileNames })
}
