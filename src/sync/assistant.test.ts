// @vitest-environment node
import { describe, expect, it } from 'vitest'
import {
  API_DEVICE_ID,
  ASSISTANT_DEVICE_ID,
  GUEST_DEVICE_ID,
  changeAuthorKey,
  elsewhereLabelKey,
} from './assistant'

describe('assistant labels', () => {
  it('names a timer the AI assistant started', () => {
    expect(elsewhereLabelKey({ ownerDeviceId: ASSISTANT_DEVICE_ID })).toBe(
      'timer.runningViaAssistant',
    )
    expect(elsewhereLabelKey({ ownerDeviceId: 'laptop' })).toBe('timer.runningElsewhere')
    expect(elsewhereLabelKey({ ownerDeviceId: null })).toBe('timer.runningElsewhere')
  })
  it('names who made a change', () => {
    expect(changeAuthorKey('me', 'me')).toBe('changeHistory.thisDevice')
    expect(changeAuthorKey(ASSISTANT_DEVICE_ID, 'me')).toBe('changeHistory.assistant')
    expect(changeAuthorKey('laptop', 'me')).toBe('changeHistory.otherDevice')
  })
  it('names a timer and a change made through the API', () => {
    expect(elsewhereLabelKey({ ownerDeviceId: API_DEVICE_ID })).toBe('timer.runningViaApi')
    expect(changeAuthorKey(API_DEVICE_ID, 'me')).toBe('changeHistory.api')
  })
  it('names a change a guest link made', () => {
    expect(changeAuthorKey(GUEST_DEVICE_ID, 'me')).toBe('changeHistory.guest')
  })
})
