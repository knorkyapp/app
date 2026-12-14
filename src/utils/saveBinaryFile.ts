import { isTauri } from '@/storage'

/** What kind of file is saved: the save dialog's filter and the download's type. */
export interface FileKind {
  /** the filter's name in the save dialog, e.g. "Excel" */
  name: string
  extension: string
  mime: string
}

/**
 * Save bytes to a user-chosen file. Returns false when the user cancels.
 *
 * Desktop goes through the Tauri dialog and fs plugins, as saveTextFile does;
 * the browser downloads the file.
 */
export async function saveBinaryFile(
  bytes: Uint8Array,
  suggestedName: string,
  kind: FileKind,
): Promise<boolean> {
  if (isTauri()) {
    const { save } = await import('@tauri-apps/plugin-dialog')
    const path = await save({
      defaultPath: suggestedName,
      filters: [{ name: kind.name, extensions: [kind.extension] }],
    })
    if (typeof path !== 'string') return false
    const { writeFile } = await import('@tauri-apps/plugin-fs')
    await writeFile(path, bytes)
    return true
  }

  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: kind.mime }))
  try {
    const link = document.createElement('a')
    link.href = url
    link.download = suggestedName
    link.click()
    return true
  } finally {
    URL.revokeObjectURL(url)
  }
}
