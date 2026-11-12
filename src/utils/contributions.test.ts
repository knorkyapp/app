// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { localDateKey, contributionLevel, dailyTotalsMs, buildWeeks } from './contributions'
import type { TimeEntry } from '@/domain/types'

function entry(taskId: string, startLocal: string, hours: number): TimeEntry {
  const start = new Date(startLocal)
  const end = new Date(start.getTime() + hours * 60 * 60 * 1000)
  return {
    id: Math.random().toString(36),
    taskId,
    note: '',
    startTime: start.toISOString(),
    endTime: hours > 0 ? end.toISOString() : null,
    durationMs: hours * 3_600_000,
    createdAt: start.toISOString(),
    updatedAt: start.toISOString(),
    deletedAt: null,
    ownerDeviceId: null,
    heartbeatAt: null,
  }
}

describe('contributionLevel', () => {
  it('buckets hours into 0..4', () => {
    expect(contributionLevel(0)).toBe(0)
    expect(contributionLevel(1 * 3_600_000)).toBe(1)
    expect(contributionLevel(3 * 3_600_000)).toBe(2)
    expect(contributionLevel(5 * 3_600_000)).toBe(3)
    expect(contributionLevel(8 * 3_600_000)).toBe(4)
  })
})

describe('dailyTotalsMs', () => {
  it('sums finished durations per local day for kept tasks', () => {
    const entries = [
      entry('t1', '2026-06-10T09:00', 1),
      entry('t1', '2026-06-10T14:00', 2), // same day -> 3h
      entry('t2', '2026-06-11T09:00', 1), // other task (filtered out)
      entry('t1', '2026-06-12T09:00', 0), // running -> excluded
    ]
    const totals = dailyTotalsMs(entries, (id) => id === 't1')
    expect(totals.get('2026-06-10')).toBe(3 * 3_600_000)
    expect(totals.has('2026-06-11')).toBe(false) // t2 not kept
    expect(totals.has('2026-06-12')).toBe(false) // running not counted
  })

  it('uses stored durationMs, not wall-clock, for divided entries', () => {
    const dividedEntries: TimeEntry[] = [
      {
        id: 'e1',
        taskId: 't1',
        note: '',
        startTime: new Date('2026-06-10T09:00:00').toISOString(),
        endTime: new Date('2026-06-10T10:00:00').toISOString(), // 60 min wall-clock
        durationMs: 1_800_000, // 30 min credited
        createdAt: '',
        updatedAt: '',
        deletedAt: null,
        ownerDeviceId: null,
        heartbeatAt: null,
      },
    ]
    const totals = dailyTotalsMs(dividedEntries, () => true)
    expect(totals.get('2026-06-10')).toBe(1_800_000)
  })
})

describe('buildWeeks', () => {
  it('builds N columns of 7 days ending in the current week, marking future days', () => {
    const end = new Date('2026-06-15T12:00:00') // a Monday
    const daily = new Map<string, number>([[localDateKey(end), 8 * 3_600_000]])
    const cols = buildWeeks(daily, end, 5)

    expect(cols).toHaveLength(5)
    cols.forEach((c) => expect(c).toHaveLength(7))
    // each column starts on a Sunday
    expect(new Date(cols[0][0].date + 'T00:00').getDay()).toBe(0)
    // today is present with its level
    const today = cols.flat().find((d) => d.date === localDateKey(end))!
    expect(today.level).toBe(4)
    // days after today (this week) are marked future
    expect(cols.flat().some((d) => d.future)).toBe(true)
  })

  it('starts each column on Monday when asked to', () => {
    const end = new Date('2026-06-15T12:00:00') // a Monday
    const cols = buildWeeks(new Map(), end, 3, 'monday')
    cols.forEach((c) => expect(new Date(c[0].date + 'T00:00').getDay()).toBe(1))
    expect(cols[2][0].date).toBe(localDateKey(end))
  })
})
