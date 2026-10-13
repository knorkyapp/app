import { describe, it, expect } from 'vitest'
import { manualEntryRange } from './manualEntry'

const H = 3_600_000
/** Local wall clock, so the tests never depend on the runner's time zone. */
const local = (d: number, h: number, min = 0) => new Date(2026, 9, d, h, min).toISOString()
const NOW = new Date(2026, 9, 13, 15, 0).getTime() // 13 Oct 2026, 15:00

describe('manualEntryRange', () => {
  it('puts time on another day from 09:00', () => {
    expect(manualEntryRange('2026-10-05', 2 * H, NOW)).toEqual({
      startTime: local(5, 9),
      endTime: local(5, 11),
    })
  })

  it('moves a long entry earlier so it ends that day', () => {
    expect(manualEntryRange('2026-10-05', 20 * H, NOW)).toEqual({
      startTime: local(5, 4),
      endTime: local(6, 0),
    })
  })

  it('ends today at the present, not in the future, when it fits', () => {
    expect(manualEntryRange('2026-10-13', 8 * H, NOW)).toEqual({
      startTime: local(13, 7),
      endTime: local(13, 15),
    })
  })

  it('starts today at midnight when more time is added than has passed', () => {
    expect(manualEntryRange('2026-10-13', 16 * H, NOW)).toEqual({
      startTime: local(13, 0),
      endTime: local(13, 16),
    })
  })

  it('refuses no time, more than a day, and a day it cannot read', () => {
    expect(manualEntryRange('2026-10-05', 0, NOW)).toBeNull()
    expect(manualEntryRange('2026-10-05', 25 * H, NOW)).toBeNull()
    expect(manualEntryRange('', H, NOW)).toBeNull()
  })
})
