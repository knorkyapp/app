import { isTauri } from '@/storage'
import { createLogger } from '@/utils/log'

const log = createLogger('quit')

/**
 * Desktop: quits the whole app, whatever the window's X does. The desktop asks
 * the window to save its notes first (`tray::quit`), so nobody waits for them
 * here. Does nothing on the web.
 */
export async function quitApp(): Promise<void> {
  if (!isTauri()) return
  const { invoke } = await import('@tauri-apps/api/core')
  await invoke('quit_app').catch((e: unknown) => log.error('could not quit', e))
}
