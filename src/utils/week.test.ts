// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { weekdayIndex, startOfWeek } from './week'

// 2026-09-23 is a Wednesday; 2026-09-20 a Sunday; 2026-09-21 a Monday
const wed = new Date(2026, 8, 23, 15, 30)
const sun = new Date(2026, 8, 20, 15, 30)
const mon = new Date(2026, 8, 21, 0, 0)

describe('weekdayIndex', () => {
  it('counts from Monday or from Sunday', () => {
    expect(weekdayIndex(mon, 'monday')).toBe(0)
    expect(weekdayIndex(sun, 'monday')).toBe(6)
    expect(weekdayIndex(sun, 'sunday')).toBe(0)
    expect(weekdayIndex(mon, 'sunday')).toBe(1)
    expect(weekdayIndex(wed, 'monday')).toBe(2)
    expect(weekdayIndex(wed, 'sunday')).toBe(3)
  })
})

describe('startOfWeek', () => {
  it("walks back to the week's first day at local midnight", () => {
    expect(startOfWeek(wed, 'monday')).toEqual(new Date(2026, 8, 21))
    expect(startOfWeek(wed, 'sunday')).toEqual(new Date(2026, 8, 20))
  })

  it('treats the first day itself as its own week start', () => {
    expect(startOfWeek(mon, 'monday')).toEqual(new Date(2026, 8, 21))
    expect(startOfWeek(sun, 'sunday')).toEqual(new Date(2026, 8, 20))
    // a Sunday under Monday-start belongs to the week that began six days earlier
    expect(startOfWeek(sun, 'monday')).toEqual(new Date(2026, 8, 14))
  })

  it('lands on midnight across a DST change', () => {
    // 2026-03-29 is the EU spring-forward Sunday; the Tuesday after it
    const tue = new Date(2026, 2, 31, 12, 0)
    const start = startOfWeek(tue, 'sunday')
    expect(start.getDate()).toBe(29)
    expect(start.getHours()).toBe(0)
    expect(start.getMinutes()).toBe(0)
  })
})
