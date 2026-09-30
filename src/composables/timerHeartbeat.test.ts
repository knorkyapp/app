import { describe, it, expect, beforeEach } from 'vitest'
import {
  CLOSED_GAP_THRESHOLD_SECONDS,
  clearHeartbeat,
  detectClosedGap,
  readHeartbeat,
  writeHeartbeat,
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
