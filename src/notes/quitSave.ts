import { onScopeDispose } from 'vue'
import { isTauri } from '@/storage'
import { createLogger } from '@/utils/log'
import { flushAllNotes } from './pendingBodies'

/** The longest a quit or a sign-out waits for the notes; the desktop shell waits as long. */
export const NOTE_QUIT_WAIT_MS = 3_000
/** Sent by the desktop shell (`tray.rs`) before it quits; answered with `notes_saved_for_quit`. */
export const APP_QUIT_REQUESTED = 'app-quit-requested'

const log = createLogger('notes')

/**
 * Saves what the open notes hold, for at most 3 s, before quitting or signing
 * out. A save still running then stays waiting. Never rejects.
 */
export async function saveNotesInTime(): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<void>((resolve) => (timer = setTimeout(resolve, NOTE_QUIT_WAIT_MS)))
  await Promise.race([flushAllNotes(), late])
  clearTimeout(timer)
}

/**
 * Desktop: the tray's Quit and the install of an update at quit ask the
 * window first. It saves the notes, then answers, so the shell exits.
 */
export function useSaveNotesOnQuit(): void {
  if (!isTauri()) return
  let disposed = false
  let unlisten: (() => void) | null = null

  async function answer(): Promise<void> {
    await saveNotesInTime()
    const { invoke } = await import('@tauri-apps/api/core')
    await invoke('notes_saved_for_quit')
  }

  async function listenForQuit(): Promise<void> {
    const { listen } = await import('@tauri-apps/api/event')
    const stop = await listen(APP_QUIT_REQUESTED, () => {
      answer().catch((e) => log.error('could not answer the quit', e))
    })
    if (disposed) stop()
    else unlisten = stop
  }
  listenForQuit().catch((e) => log.error('could not watch for quitting', e))

  onScopeDispose(() => {
    disposed = true
    unlisten?.()
  })
}
