// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { buildCalendarEvents, groupIntoBlocks, buildDayCountEvents } from './calendarEvents'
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

const MIN = 60_000
const opts = { minMs: 25 * MIN, gapMs: 10 * MIN }
const at = (hhmm: string) => `2026-07-13T${hhmm}`
const blocksOf = (entries: TimeEntry[]) =>
  groupIntoBlocks(
    buildCalendarEvents(entries, () => true, titleOf),
    countLabel,
    opts,
  )

describe('groupIntoBlocks', () => {
  it('collapses parallel sessions into one block, titled with the task count', () => {
    const blocks = blocksOf([entry('t1', at('09:00'), 2), entry('t2', at('09:00'), 2)])
    expect(blocks).toHaveLength(1)
    expect(blocks[0].start.getHours()).toBe(9)
    expect(blocks[0].end.getHours()).toBe(11)
    expect(blocks[0].title).toBe('2')
    expect(blocks[0].taskId).toBe('') // several tasks: no one task to open
    expect(blocks[0].tasks.map((t) => t.taskId).sort()).toEqual(['t1', 't2'])
  })

  it('merges overlapping and touching ranges but keeps a real gap separate', () => {
    const blocks = blocksOf([
      entry('t1', at('09:00'), 1), // 09–10
      entry('t2', at('10:00'), 1), // 10–11, touches
      entry('t1', at('09:30'), 1), // 09:30–10:30, overlaps
      entry('t1', at('14:00'), 1), // 14–15, after a gap
    ])
    expect(blocks).toHaveLength(2)
    expect(blocks[0].end.getHours()).toBe(11)
    expect(blocks[0].title).toBe('2')
    expect(blocks[1].start.getHours()).toBe(14)
    expect(blocks[1].title).toBe('Build') // one task keeps its name
    expect(blocks[1].taskId).toBe('t1') // and opens it
  })

  it('joins a task carrying on after a short pause, but not after a long one', () => {
    const blocks = blocksOf([
      entry('t1', at('13:00'), 0.5), // 13:00–13:30
      entry('t1', at('13:38'), 0.5), // 8 min pause: same block
      entry('t1', at('14:30'), 0.5), // 22 min pause: a block of its own
    ])
    expect(blocks).toHaveLength(2)
    expect(blocks[0].title).toBe('Build')
    expect(blocks[0].end.toISOString()).toBe(new Date(at('14:08')).toISOString())
    expect(blocks[0].tasks[0].ms).toBe(60 * MIN) // the work, not the pause
  })

  it('does not join another task after a pause', () => {
    const blocks = blocksOf([entry('t1', at('13:00'), 0.5), entry('t2', at('13:38'), 0.5)])
    expect(blocks.map((b) => b.title)).toEqual(['Build', 'Design'])
  })

  it('takes what starts inside a short block in, so no block is drawn over another', () => {
    const blocks = blocksOf([
      entry('t1', at('10:00'), 5 / 60), // 10:00–10:05, drawn as 25 min
      entry('t2', at('10:12'), 1), // starts inside that drawn block
      entry('t1', at('11:40'), 1), // 28 min after: free
    ])
    expect(blocks).toHaveLength(2)
    expect(blocks[0].title).toBe('2')
    expect(blocks[0].tasks.map((t) => t.taskId)).toEqual(['t2', 't1']) // longest first
  })

  it('keeps days apart', () => {
    const blocks = blocksOf([
      entry('t1', '2026-07-13T23:30', 0.5),
      entry('t1', '2026-07-14T00:00', 0.5),
    ])
    expect(blocks).toHaveLength(2)
  })

  it('gives a block the colour its tasks share, and none when they differ', () => {
    const color = (id: string) => ({ t1: '#f00', t2: '#00f' })[id]
    const events = buildCalendarEvents(
      [entry('t1', at('09:00'), 1), entry('t2', at('09:00'), 1), entry('t1', at('14:00'), 1)],
      () => true,
      titleOf,
      color,
    )
    const blocks = groupIntoBlocks(events, countLabel, opts)
    expect(blocks[0].color).toBeUndefined()
    expect(blocks[1].color).toBe('#f00')
  })

  it('returns [] for no events', () => {
    expect(groupIntoBlocks([], countLabel, opts)).toEqual([])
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
