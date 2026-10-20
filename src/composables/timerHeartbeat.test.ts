import { describe, it, expect, beforeEach } from 'vitest'
import { settingKey } from '@/config/app'
import {
  CLOSED_GAP_THRESHOLD_SECONDS,
  clearHeartbeat,
  detectClosedGap,
  readHeartbeat,
  writeHeartbeat,
  readPendingGap,
  writePendingGap,
  clearPendingGap,
  gapAtLaunch,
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

  const START = '2026-10-16T10:17:00.000Z'

  it('round-trips through storage and can be cleared', () => {
    expect(readPendingGap()).toBeNull()
    writePendingGap({ idleStartIso: START, uncreditedMs: 5000 })
    expect(readPendingGap()).toEqual({ idleStartIso: START, uncreditedMs: 5000 })
    clearPendingGap()
    expect(readPendingGap()).toBeNull()
  })

  it('ignores what it cannot read', () => {
    for (const raw of ['not json', `"${START}"`, '{"idleStartIso":"nope"}']) {
      localStorage.setItem(settingKey('timerGapPending'), raw)
      expect(readPendingGap()).toBeNull()
    }
  })
})

describe('gapAtLaunch', () => {
  const at = (iso: string) => Date.parse(iso)
  const MIN = 60_000

  it('without a pending question: the time since the last beat, none of it held', () => {
    expect(gapAtLaunch(null, '2026-10-09T09:10:00.000Z', at('2026-10-09T12:00:00.000Z'))).toEqual({
      lastSeenIso: '2026-10-09T09:10:00.000Z',
      awaySeconds: 170 * 60,
      uncreditedMs: 170 * MIN,
    })
    expect(gapAtLaunch(null, '2026-10-09T11:59:30.000Z', at('2026-10-09T12:00:00.000Z'))).toBeNull()
    expect(gapAtLaunch(null, null, at('2026-10-09T12:00:00.000Z'))).toBeNull()
  })

  it('with a pending question: from its start, held only while the app ran', () => {
    // asked at 12:00 about a closed gap from 09:10, app ran to 12:05, reopened 12:10
    const pending = { idleStartIso: '2026-10-09T09:10:00.000Z', uncreditedMs: 170 * MIN }
    expect(
      gapAtLaunch(pending, '2026-10-09T12:05:00.000Z', at('2026-10-09T12:10:00.000Z')),
    ).toEqual({
      lastSeenIso: '2026-10-09T09:10:00.000Z',
      awaySeconds: 180 * 60,
      uncreditedMs: 175 * MIN,
    })
  })

  it('a quick reload still asks about the pending gap', () => {
    const pending = { idleStartIso: '2026-10-09T09:20:00.000Z', uncreditedMs: 0 }
    expect(
      gapAtLaunch(pending, '2026-10-09T10:00:00.000Z', at('2026-10-09T10:00:05.000Z')),
    ).toEqual({
      lastSeenIso: '2026-10-09T09:20:00.000Z',
      awaySeconds: 40 * 60 + 5,
      uncreditedMs: 5000,
    })
  })

  it('a pending question newer than the last beat is ignored', () => {
    const pending = { idleStartIso: '2026-10-09T12:00:00.000Z', uncreditedMs: 0 }
    expect(
      gapAtLaunch(pending, '2026-10-09T09:10:00.000Z', at('2026-10-09T12:10:00.000Z')),
    ).toEqual({
      lastSeenIso: '2026-10-09T09:10:00.000Z',
      awaySeconds: 180 * 60,
      uncreditedMs: 180 * MIN,
    })
  })
})
