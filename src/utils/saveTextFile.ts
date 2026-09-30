import { isTauri } from '@/storage'

/**
 * Save text to a user-chosen file. Returns false when the user cancels.
 *
 * Desktop goes through the Tauri dialog + fs plugins (both already
 * dependencies); the browser falls back to an object-URL download so the report
 * still exports during `vite dev`.
 */
export async function saveTextFile(text: string, suggestedName: string): Promise<boolean> {
  if (isTauri()) {
    const { save } = await import('@tauri-apps/plugin-dialog')
    const path = await save({
      defaultPath: suggestedName,
      filters: [{ name: 'CSV', extensions: ['csv'] }],
    })
    if (typeof path !== 'string') return false
    const { writeTextFile } = await import('@tauri-apps/plugin-fs')
    await writeTextFile(path, text)
    return true
  }

  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }))
  try {
    const link = document.createElement('a')
    link.href = url
    link.download = suggestedName
    link.click()
    return true
  } finally {
    URL.revokeObjectURL(url) // always release, even if click() throws
  }
}
