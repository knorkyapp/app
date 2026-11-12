// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { manualEntryRange, manualEntryRangeAt, readWholeNumber } from './manualEntry'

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

describe('manualEntryRangeAt', () => {
  it('starts at the given time of that day', () => {
    expect(manualEntryRangeAt('2026-10-05', 14 * 60 + 30, 90 * 60_000)).toEqual({
      startTime: local(5, 14, 30),
      endTime: local(5, 16),
    })
  })

  it('may end exactly at midnight', () => {
    expect(manualEntryRangeAt('2026-10-05', 22 * 60, 2 * H)).toEqual({
      startTime: local(5, 22),
      endTime: local(6, 0),
    })
  })

  it('refuses work that would run into the next day', () => {
    expect(manualEntryRangeAt('2026-10-05', 23 * 60, 2 * H)).toBeNull()
  })

  it('refuses no time, a time the day does not have, and a day it cannot read', () => {
    expect(manualEntryRangeAt('2026-10-05', 9 * 60, 0)).toBeNull()
    expect(manualEntryRangeAt('2026-10-05', -1, H)).toBeNull()
    expect(manualEntryRangeAt('2026-10-05', 24 * 60, H)).toBeNull()
    expect(manualEntryRangeAt('', 9 * 60, H)).toBeNull()
  })
})

describe('readWholeNumber', () => {
  it('reads a whole number up to the limit, and an empty field as 0', () => {
    expect(readWholeNumber(7, 23)).toBe(7)
    expect(readWholeNumber('45', 59)).toBe(45)
    expect(readWholeNumber('', 59)).toBe(0)
  })

  it('refuses what is past the limit, negative, or not whole', () => {
    expect(readWholeNumber(24, 23)).toBeNull()
    expect(readWholeNumber(-1, 59)).toBeNull()
    expect(readWholeNumber(1.5, 59)).toBeNull()
    expect(readWholeNumber('abc', 59)).toBeNull()
  })
})
