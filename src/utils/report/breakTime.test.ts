// @vitest-environment node
import { describe, it, expect } from 'vitest'
import type { Break } from '@/domain/types'
import { breakMsInRange } from './breakTime'

const MIN = 60_000
const FROM = '2026-10-09T00:00:00.000Z'
const TO = '2026-10-10T00:00:00.000Z'
const NOW = Date.parse('2026-10-09T18:00:00.000Z')

function brk(start: string, end: string | null): Break {
  return {
    id: start,
    startTime: `2026-10-09T${start}:00.000Z`,
    endTime: end && `2026-10-09T${end}:00.000Z`,
    note: '',
    ownerDeviceId: 'd',
    createdAt: '',
    updatedAt: '',
    deletedAt: null,
  }
}

describe('breakMsInRange', () => {
  it('adds up separate breaks', () => {
    expect(breakMsInRange([brk('10:00', '10:15'), brk('12:00', '12:30')], FROM, TO, NOW)).toBe(
      45 * MIN,
    )
  })

  it('counts overlapping breaks once', () => {
    // two devices both recorded lunch
    expect(breakMsInRange([brk('12:00', '12:30'), brk('12:20', '12:40')], FROM, TO, NOW)).toBe(
      40 * MIN,
    )
  })

  it('cuts a break at the edges of the range', () => {
    const from = '2026-10-09T12:10:00.000Z'
    const to = '2026-10-09T12:20:00.000Z'
    expect(breakMsInRange([brk('12:00', '12:30')], from, to, NOW)).toBe(10 * MIN)
  })

  it('counts a running break up to now, never past it', () => {
    expect(breakMsInRange([brk('17:30', null)], FROM, TO, NOW)).toBe(30 * MIN)
  })

  it('is zero with no breaks', () => {
    expect(breakMsInRange([], FROM, TO, NOW)).toBe(0)
  })
})
