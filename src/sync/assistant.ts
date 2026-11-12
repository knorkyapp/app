import type { TimeEntry } from '@/domain/types'

// The pseudo-device the server's MCP endpoint writes as: it owns the timers an
// AI assistant starts and signs the change-log rows it makes. Must match
// `ASSISTANT_DEVICE_ID` in `server/src/ops/mod.rs`
// (server/tests/assistant_device_id.rs fails when the two drift apart).
export const ASSISTANT_DEVICE_ID = 'ai-assistant'

// The pseudo-device the server's REST API writes as, like the assistant's.
// Must match `API_DEVICE_ID` in `server/src/ops/mod.rs` (same test).
export const API_DEVICE_ID = 'api'

// The pseudo-device a guest's project link writes as: the to-dos a guest adds
// and ticks. Must match `GUEST_DEVICE_ID` in `server/src/ops/mod.rs` (same test).
export const GUEST_DEVICE_ID = 'guest-link'

/** The label key for a timer this device does not own. */
export function elsewhereLabelKey(
  e: Pick<TimeEntry, 'ownerDeviceId'>,
): 'timer.runningViaAssistant' | 'timer.runningViaApi' | 'timer.runningElsewhere' {
  if (e.ownerDeviceId === ASSISTANT_DEVICE_ID) return 'timer.runningViaAssistant'
  if (e.ownerDeviceId === API_DEVICE_ID) return 'timer.runningViaApi'
  return 'timer.runningElsewhere'
}

/** The label key for who made a change, seen from `thisDevice`. */
export function changeAuthorKey(
  deviceId: string,
  thisDevice: string | null,
):
  | 'changeHistory.thisDevice'
  | 'changeHistory.assistant'
  | 'changeHistory.api'
  | 'changeHistory.guest'
  | 'changeHistory.otherDevice' {
  if (deviceId === thisDevice) return 'changeHistory.thisDevice'
  if (deviceId === ASSISTANT_DEVICE_ID) return 'changeHistory.assistant'
  if (deviceId === API_DEVICE_ID) return 'changeHistory.api'
  if (deviceId === GUEST_DEVICE_ID) return 'changeHistory.guest'
  return 'changeHistory.otherDevice'
}
