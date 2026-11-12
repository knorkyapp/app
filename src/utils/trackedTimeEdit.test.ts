// @vitest-environment node
import { describe, it, expect } from 'vitest'
import type { TimeEntry } from '@/domain/types'
import { planTrackedTimeEdit } from './trackedTimeEdit'

const HOUR = 3_600_000

/** Finished entry of `ms`, ending at `endIso`. */
function entry(id: string, endIso: string, ms: number): TimeEntry {
  const end = Date.parse(endIso)
  const startTime = new Date(end - ms).toISOString()
  return {
    id,
    taskId: 't1',
    note: '',
    startTime,
    endTime: new Date(end).toISOString(),
    durationMs: ms,
    createdAt: startTime,
    updatedAt: startTime,
    deletedAt: null,
    ownerDeviceId: null,
    heartbeatAt: null,
  }
}

describe('planTrackedTimeEdit', () => {
  it('does nothing when the total already matches', () => {
    const e = entry('a', '2026-07-01T10:00:00.000Z', HOUR)
    expect(planTrackedTimeEdit([e], HOUR)).toEqual([])
  })

  it('extends the newest entry to add time, keeping its start', () => {
    const e = entry('a', '2026-07-01T10:00:00.000Z', HOUR)
    expect(planTrackedTimeEdit([e], 1.5 * HOUR)).toEqual([
      {
        kind: 'update',
        id: 'a',
        startTime: '2026-07-01T09:00:00.000Z',
        endTime: '2026-07-01T10:30:00.000Z',
      },
    ])
  })

  it('shrinks the newest entry to take time away', () => {
    const e = entry('a', '2026-07-01T10:00:00.000Z', HOUR)
    expect(planTrackedTimeEdit([e], 0.25 * HOUR)).toEqual([
      {
        kind: 'update',
        id: 'a',
        startTime: '2026-07-01T09:00:00.000Z',
        endTime: '2026-07-01T09:15:00.000Z',
      },
    ])
  })

  it('eats backwards across a day, dropping entries that reach zero', () => {
    const newest = entry('b', '2026-07-01T16:00:00.000Z', HOUR)
    const older = entry('a', '2026-07-01T10:00:00.000Z', 2 * HOUR)

    // 3h down to 1h30m: the newest hour goes, the older one gives 30 minutes
    expect(planTrackedTimeEdit([newest, older], 1.5 * HOUR)).toEqual([
      { kind: 'delete', id: 'b' },
      {
        kind: 'update',
        id: 'a',
        startTime: '2026-07-01T08:00:00.000Z',
        endTime: '2026-07-01T09:30:00.000Z',
      },
    ])
  })

  it('deletes every entry when the total is set to zero', () => {
    const newest = entry('b', '2026-07-01T16:00:00.000Z', HOUR)
    const older = entry('a', '2026-07-01T10:00:00.000Z', HOUR)
    expect(planTrackedTimeEdit([newest, older], 0)).toEqual([
      { kind: 'delete', id: 'b' },
      { kind: 'delete', id: 'a' },
    ])
  })

  it('ignores running entries and refuses a row with nothing finished', () => {
    const running = { ...entry('r', '2026-07-01T10:00:00.000Z', HOUR), endTime: null }
    expect(planTrackedTimeEdit([running], HOUR)).toEqual([])

    const finished = entry('a', '2026-07-01T10:00:00.000Z', HOUR)
    expect(planTrackedTimeEdit([running, finished], 2 * HOUR)).toEqual([
      {
        kind: 'update',
        id: 'a',
        startTime: '2026-07-01T09:00:00.000Z',
        endTime: '2026-07-01T11:00:00.000Z',
      },
    ])
  })

  it('treats a negative target as zero', () => {
    const e = entry('a', '2026-07-01T10:00:00.000Z', HOUR)
    expect(planTrackedTimeEdit([e], -HOUR)).toEqual([{ kind: 'delete', id: 'a' }])
  })

  // Two timers ran side by side for an hour: the task holds 30 minutes of it.
  const shared = () => ({ ...entry('a', '2026-07-01T10:00:00.000Z', HOUR), durationMs: 0.5 * HOUR })

  it('counts what an entry credits, not its clock time', () => {
    expect(planTrackedTimeEdit([shared()], 0.5 * HOUR)).toEqual([])
  })

  it('gives a shared entry the length typed, no longer divided', () => {
    // 30 credited minutes up to 45: the entry now lasts 45 minutes on its own
    expect(planTrackedTimeEdit([shared()], 0.75 * HOUR)).toEqual([
      {
        kind: 'update',
        id: 'a',
        startTime: '2026-07-01T09:00:00.000Z',
        endTime: '2026-07-01T09:45:00.000Z',
      },
    ])
    // and down to 20
    expect(planTrackedTimeEdit([shared()], HOUR / 3)).toEqual([
      {
        kind: 'update',
        id: 'a',
        startTime: '2026-07-01T09:00:00.000Z',
        endTime: '2026-07-01T09:20:00.000Z',
      },
    ])
  })

  it('eats a day backwards by what each entry credits', () => {
    const older = entry('b', '2026-07-01T08:00:00.000Z', HOUR)
    // 1h 30m credited down to 1h: the shared newest half hour goes, the older hour stays
    expect(planTrackedTimeEdit([shared(), older], HOUR)).toEqual([{ kind: 'delete', id: 'a' }])
  })
})
