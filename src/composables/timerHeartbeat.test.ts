import { describe, it, expect, beforeEach } from 'vitest'
import {
  CLOSED_GAP_THRESHOLD_SECONDS,
  clearHeartbeat,
  detectClosedGap,
  readHeartbeat,
  writeHeartbeat,
  readPendingGap,
  writePendingGap,
  clearPendingGap,
  earliestIso,
} from './timerHeartbeat'

describe('timerHeartbeat helpers', () => {
  beforeEach(() => localStorage.clear())

  it('round-trips the heartbeat through storage', () => {
    expect(readHeartbeat()).toBeNull()
    writeHeartbeat('2026-06-14T10:00:00.000Z')
    expect(readHeartbeat()).toBe('2026-06-14T10:00:00.000Z')
    clearHeartbeat()
    expect(readHeartbeat()).toBeNull()
  })

  it('writeHeartbeat defaults to now (ISO)', () => {
    writeHeartbeat()
    const v = readHeartbeat()
    expect(v).toMatch(/^\d{4}-\d{2}-\d{2}T/)
  })

  describe('detectClosedGap', () => {
    const base = Date.parse('2026-06-14T10:00:00.000Z')

    it('returns null without a heartbeat', () => {
      expect(detectClosedGap(null, base)).toBeNull()
    })

    it('returns null for an unparseable timestamp', () => {
      expect(detectClosedGap('not-a-date', base)).toBeNull()
    })

    it('returns null when the gap is below the threshold', () => {
      const lastSeen = new Date(base - 30_000).toISOString() // 30s ago
      expect(detectClosedGap(lastSeen, base)).toBeNull()
    })

    it('reports the gap when the app was closed past the threshold', () => {
      const lastSeen = new Date(base - 20 * 60_000).toISOString() // 20 min ago
      const gap = detectClosedGap(lastSeen, base)
      expect(gap).toEqual({ lastSeenIso: lastSeen, awaySeconds: 20 * 60 })
    })

    it('honors a custom threshold', () => {
      const lastSeen = new Date(base - 90_000).toISOString() // 90s ago
      expect(detectClosedGap(lastSeen, base, 120)).toBeNull()
      expect(detectClosedGap(lastSeen, base, 60)).not.toBeNull()
    })

    it('uses a sane default threshold', () => {
      expect(CLOSED_GAP_THRESHOLD_SECONDS).toBeGreaterThan(0)
    })
  })
})

describe('an unanswered gap question', () => {
  beforeEach(() => localStorage.clear())

  it('round-trips through storage and can be cleared', () => {
    expect(readPendingGap()).toBeNull()
    writePendingGap('2026-10-16T10:17:00.000Z')
    expect(readPendingGap()).toBe('2026-10-16T10:17:00.000Z')
    clearPendingGap()
    expect(readPendingGap()).toBeNull()
  })

  it('earliestIso picks the earlier instant, or whichever one there is', () => {
    expect(earliestIso(null, null)).toBeNull()
    expect(earliestIso('2026-10-16T10:17:00.000Z', null)).toBe('2026-10-16T10:17:00.000Z')
    expect(earliestIso(null, '2026-10-19T09:59:00.000Z')).toBe('2026-10-19T09:59:00.000Z')
    expect(earliestIso('2026-10-19T09:59:00.000Z', '2026-10-16T10:17:00.000Z')).toBe(
      '2026-10-16T10:17:00.000Z',
    )
    expect(earliestIso('not a date', '2026-10-16T10:17:00.000Z')).toBe('2026-10-16T10:17:00.000Z')
  })
})
