import { describe, it, expect } from 'vitest'
import {
  buildCalendarEvents,
  mergeOverlappingEvents,
  buildDayCountEvents,
  totalMsBetween,
} from './calendarEvents'
import type { TimeEntry } from '@/domain/types'

function entry(taskId: string, startLocal: string, hours: number, finished = true): TimeEntry {
  const start = new Date(startLocal)
  const end = new Date(start.getTime() + hours * 3_600_000)
  return {
    id: Math.random().toString(36),
    taskId,
    note: '',
    startTime: start.toISOString(),
    endTime: finished ? end.toISOString() : null,
    durationMs: hours * 3_600_000,
    createdAt: start.toISOString(),
    updatedAt: start.toISOString(),
    deletedAt: null,
    ownerDeviceId: null,
    heartbeatAt: null,
  }
}

const titleOf = (id: string) => ({ t1: 'Build', t2: 'Design' })[id] ?? 'Task'

describe('buildCalendarEvents', () => {
  it('maps finished entries to events with Date start/end and resolved titles', () => {
    const events = buildCalendarEvents([entry('t1', '2026-07-13T09:00', 2)], () => true, titleOf)
    expect(events).toHaveLength(1)
    expect(events[0].taskId).toBe('t1')
    expect(events[0].title).toBe('Build')
    expect(events[0].start).toBeInstanceOf(Date)
    expect(events[0].end.getTime() - events[0].start.getTime()).toBe(2 * 3_600_000)
  })

  it('excludes running entries', () => {
    const events = buildCalendarEvents(
      [entry('t1', '2026-07-13T09:00', 1, false)],
      () => true,
      titleOf,
    )
    expect(events).toEqual([])
  })

  it('ends a block where its credited time ends when the clock ran on without it', () => {
    // a timer found still running on Monday, stopped then: 3 h credited, not the weekend
    const e = entry('t1', '2026-10-16T11:29', 3)
    e.endTime = new Date('2026-10-19T11:59').toISOString()
    const [block] = buildCalendarEvents(
      [e, entry('t2', '2026-10-19T09:00', 1)],
      () => true,
      titleOf,
    )
    expect(block.start).toEqual(new Date('2026-10-16T11:29'))
    expect(block.end).toEqual(new Date('2026-10-16T14:29'))
  })

  it('keeps the clock span of an entry that ran beside another timer', () => {
    // two timers from 9 to 11, each credited half of it
    const a = entry('t1', '2026-10-16T09:00', 2)
    const b = entry('t2', '2026-10-16T09:00', 2)
    a.durationMs = b.durationMs = 3_600_000
    const events = buildCalendarEvents([a, b], () => true, titleOf)
    expect(events.map((e) => e.end)).toEqual([
      new Date('2026-10-16T11:00'),
      new Date('2026-10-16T11:00'),
    ])
  })

  it('finds a timer beside it that started long before, in any order', () => {
    // b ran 13–14 beside a timer that ran all day; entries arrive newest first
    const allDay = entry('t2', '2026-10-16T06:00', 12)
    const b = entry('t1', '2026-10-16T13:00', 1)
    b.durationMs = 1_800_000
    const later = entry('t2', '2026-10-17T09:00', 1)
    const events = buildCalendarEvents([later, b, allDay], (id) => id === 't1', titleOf)
    expect(events.map((e) => e.end)).toEqual([new Date('2026-10-16T14:00')])
  })

  it('keeps the clock span of an entry credited nothing', () => {
    const e = entry('t1', '2026-10-16T09:00', 1)
    e.durationMs = 0
    const [block] = buildCalendarEvents([e], () => true, titleOf)
    expect(block.end).toEqual(new Date('2026-10-16T10:00'))
  })

  it('applies the keep (client scope) filter', () => {
    const events = buildCalendarEvents(
      [entry('t1', '2026-07-13T09:00', 1), entry('t2', '2026-07-13T11:00', 1)],
      (id) => id === 't1',
      titleOf,
    )
    expect(events.map((e) => e.taskId)).toEqual(['t1'])
  })
})

// test labeler: just render the distinct-task count as a plain number
const countLabel = (n: number) => String(n)

describe('mergeOverlappingEvents', () => {
  it('collapses parallel (overlapping) sessions into a single block, titled with the task count', () => {
    const events = buildCalendarEvents(
      [
        entry('t1', '2026-07-13T09:00', 2), // 09:00–11:00
        entry('t2', '2026-07-13T09:00', 2), // 09:00–11:00 in parallel
      ],
      () => true,
      titleOf,
    )
    const merged = mergeOverlappingEvents(events, countLabel)
    expect(merged).toHaveLength(1)
    expect(merged[0].start.getHours()).toBe(9)
    expect(merged[0].end.getHours()).toBe(11)
    expect(merged[0].title).toBe('2') // 2 distinct tasks
  })

  it('merges overlapping and touching ranges but keeps gaps separate', () => {
    const events = buildCalendarEvents(
      [
        entry('t1', '2026-07-13T09:00', 1), // 09–10
        entry('t2', '2026-07-13T10:00', 1), // 10–11 (touches -> merges)
        entry('t1', '2026-07-13T09:30', 1), // 09:30–10:30 (overlaps -> merges)
        entry('t1', '2026-07-13T14:00', 1), // 14–15 (gap -> separate)
      ],
      () => true,
      titleOf,
    )
    const merged = mergeOverlappingEvents(events, countLabel)
    expect(merged).toHaveLength(2)
    expect(merged[0].end.getHours()).toBe(11) // 09–11 continuous
    expect(merged[0].title).toBe('2') // t1 + t2 distinct -> count
    expect(merged[0].taskId).toBe('') // multi-task -> not clickable
    expect(merged[1].start.getHours()).toBe(14)
    expect(merged[1].title).toBe('Build') // single task -> keeps its name
    expect(merged[1].taskId).toBe('t1') // single task -> clickable
  })

  it('returns [] for no events', () => {
    expect(mergeOverlappingEvents([], countLabel)).toEqual([])
  })
})

describe('buildDayCountEvents', () => {
  it('yields one labeled all-day event per day (distinct-task count)', () => {
    const events = buildCalendarEvents(
      [
        entry('t1', '2026-07-13T09:00', 1),
        entry('t1', '2026-07-13T14:00', 1), // same task+day
        entry('t2', '2026-07-13T11:00', 1), // 2nd distinct task that day
        entry('t1', '2026-07-14T09:00', 1), // other day
      ],
      () => true,
      titleOf,
    )
    const days = buildDayCountEvents(events, (n) => `${n} tasks`)
    expect(days).toHaveLength(2) // 13th and 14th
    const d13 = days.find((d) => d.start.getDate() === 13)!
    expect(d13.title).toBe('2 tasks') // t1 + t2 distinct
    const d14 = days.find((d) => d.start.getDate() === 14)!
    expect(d14.title).toBe('1 tasks')
  })
})

describe('totalMsBetween', () => {
  const daily = new Map([
    ['2026-10-18', 5_000],
    ['2026-10-19', 1_000],
    ['2026-10-21', 2_000],
    ['2026-10-25', 4_000],
    ['2026-10-26', 8_000],
  ])

  it('sums the days from the first to the last, both included', () => {
    // vue-cal's week runs from Monday 00:00 to Sunday 23:59:59
    const from = new Date(2026, 9, 19, 0, 0)
    const to = new Date(2026, 9, 25, 23, 59, 59)
    expect(totalMsBetween(daily, from, to)).toBe(7_000)
  })

  it('takes a single day when both ends fall on it', () => {
    const day = new Date(2026, 9, 21, 12, 0)
    expect(totalMsBetween(daily, day, day)).toBe(2_000)
  })
})
