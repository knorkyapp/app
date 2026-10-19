import { isTauri } from '@/storage'
import { createLogger } from '@/utils/log'

const log = createLogger('update')

/** An install longer ago than this was not this launch's restart. */
export const UPDATE_MARKER_MAX_AGE_SECONDS = 600
/** A clock set back a little during the restart still counts. */
const CLOCK_SLACK_SECONDS = 60

/** Whether the update marker (an ISO time) says this launch is an update's restart. */
export function isFreshUpdateMarker(markerIso: string | null, now: number): boolean {
  if (!markerIso) return false
  const at = Date.parse(markerIso)
  if (Number.isNaN(at)) return false
  const ageSeconds = (now - at) / 1000
  return ageSeconds >= -CLOCK_SLACK_SECONDS && ageSeconds < UPDATE_MARKER_MAX_AGE_SECONDS
}

/**
 * Desktop only: takes the marker Rust wrote just before installing an update
 * (it is deleted on reading) and says whether this launch is that restart.
 */
export async function tookFreshUpdateMarker(): Promise<boolean> {
  if (!isTauri()) return false
  try {
    const { invoke } = await import('@tauri-apps/api/core')
    // Rust stamped the marker with the device clock, so compare with the device clock
    return isFreshUpdateMarker(await invoke<string | null>('take_update_marker'), Date.now())
  } catch (e) {
    log.warn('could not read the update marker', e)
    return false
  }
}
