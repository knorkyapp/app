import { isTauri } from '@/storage'

/**
 * True in the desktop app on Windows, for the few things only Windows has: its
 * emoji panel opens from a button, which no other system can do for us.
 */
export function isWindowsDesktop(): boolean {
  return isTauri() && /Windows/i.test(navigator.userAgent)
}
