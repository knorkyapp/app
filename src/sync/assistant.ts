import type { TimeEntry } from '@/domain/types'

// The pseudo-device the server's MCP endpoint writes as: it owns the timers an
// AI assistant starts and signs the change-log rows it makes. Must match
// `ASSISTANT_DEVICE_ID` in `server/src/ops/mod.rs`
// (server/tests/assistant_device_id.rs fails when the two drift apart).
export const ASSISTANT_DEVICE_ID = 'ai-assistant'

// The pseudo-device the server's REST API writes as, like the assistant's.
// Must match `API_DEVICE_ID` in `server/src/ops/mod.rs` (same test).
export const API_DEVICE_ID = 'api'

/** The label key for a timer this device does not own. */
export function elsewhereLabelKey(
  e: Pick<TimeEntry, 'ownerDeviceId'>,
): 'timer.runningViaAssistant' | 'timer.runningElsewhere' {
  return e.ownerDeviceId === ASSISTANT_DEVICE_ID
    ? 'timer.runningViaAssistant'
    : 'timer.runningElsewhere'
}

/** The label key for who made a change, seen from `thisDevice`. */
export function changeAuthorKey(
  deviceId: string,
  thisDevice: string | null,
): 'changeHistory.thisDevice' | 'changeHistory.assistant' | 'changeHistory.otherDevice' {
  if (deviceId === thisDevice) return 'changeHistory.thisDevice'
  if (deviceId === ASSISTANT_DEVICE_ID) return 'changeHistory.assistant'
  return 'changeHistory.otherDevice'
}
