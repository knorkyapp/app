import { isTauri } from '@/storage'

export type ResizeDir =
  | 'East'
  | 'North'
  | 'NorthEast'
  | 'NorthWest'
  | 'South'
  | 'SouthEast'
  | 'SouthWest'
  | 'West'

async function win() {
  const { getCurrentWindow } = await import('@tauri-apps/api/window')
  return getCurrentWindow()
}

/** Desktop window controls for the custom (borderless) title bar. No-ops on web. */
export function useWindowControls() {
  const desktop = isTauri()
  const minimize = async () => {
    if (desktop) (await win()).minimize().catch(() => {})
  }
  const toggleMaximize = async () => {
    if (desktop) (await win()).toggleMaximize().catch(() => {})
  }
  const close = async () => {
    if (desktop) (await win()).close().catch(() => {})
  }
  // borderless windows lose native resize borders — drive resizing from edge grips
  const startResize = async (dir: ResizeDir) => {
    if (desktop) (await win()).startResizeDragging(dir).catch(() => {})
  }
  return { desktop, minimize, toggleMaximize, close, startResize }
}
