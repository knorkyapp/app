import { onScopeDispose, readonly, ref } from 'vue'
import { isTauri } from '@/storage'
import { createLogger } from '@/utils/log'

const log = createLogger('window')

/**
 * Whether the desktop window is maximized. It asks the window itself after
 * every resize, so it is also right after a double click on the title bar, a
 * snap key, or a start with the window already maximized. Always false on web.
 */
export function useWindowMaximized() {
  const maximized = ref(false)
  let disposed = false
  let unlisten: (() => void) | undefined

  async function follow() {
    const { getCurrentWindow } = await import('@tauri-apps/api/window')
    const appWindow = getCurrentWindow()
    const read = async () => {
      try {
        maximized.value = await appWindow.isMaximized()
      } catch (err) {
        log.warn('could not read whether the window is maximized', err)
      }
    }
    const stop = await appWindow.onResized(read)
    // unmounted while the listener was being set up
    if (disposed) return stop()
    unlisten = stop
    await read()
  }

  if (isTauri()) follow().catch((err) => log.warn('could not follow the window size', err))
  onScopeDispose(() => {
    disposed = true
    unlisten?.()
  })

  return readonly(maximized)
}
