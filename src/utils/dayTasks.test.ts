// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { dayTaskTotals } from './dayTasks'
import type { TimeEntry } from '@/domain/types'

const H = 3_600_000

function entry(taskId: string, startLocal: string, ms: number, finished = true): TimeEntry {
  const start = new Date(startLocal)
  return {
    id: Math.random().toString(36),
    taskId,
    note: '',
    startTime: start.toISOString(),
    endTime: finished ? new Date(start.getTime() + ms).toISOString() : null,
    durationMs: ms,
    createdAt: start.toISOString(),
    updatedAt: start.toISOString(),
    deletedAt: null,
    ownerDeviceId: null,
    heartbeatAt: null,
  }
}

describe('dayTaskTotals', () => {
  it("groups a day's finished entries by task, summed, longest-first", () => {
    const entries = [
      entry('t1', '2026-07-13T09:00', 1 * H),
      entry('t1', '2026-07-13T14:00', 2 * H), // same task, same day -> 3h
      entry('t2', '2026-07-13T11:00', 5 * H),
      entry('t1', '2026-07-14T09:00', 4 * H), // other day -> excluded
    ]
    const rows = dayTaskTotals(entries, '2026-07-13', () => true)
    expect(rows).toEqual([
      { taskId: 't2', ms: 5 * H }, // longest first
      { taskId: 't1', ms: 3 * H },
    ])
  })

  it('excludes running (unfinished) entries', () => {
    const entries = [
      entry('t1', '2026-07-13T09:00', 1 * H, false), // running
      entry('t2', '2026-07-13T09:00', 2 * H),
    ]
    const rows = dayTaskTotals(entries, '2026-07-13', () => true)
    expect(rows).toEqual([{ taskId: 't2', ms: 2 * H }])
  })

  it('honors the keep filter (client scope)', () => {
    const entries = [entry('t1', '2026-07-13T09:00', 1 * H), entry('t2', '2026-07-13T09:00', 2 * H)]
    const rows = dayTaskTotals(entries, '2026-07-13', (id) => id === 't1')
    expect(rows).toEqual([{ taskId: 't1', ms: 1 * H }])
  })

  it('uses the stored durationMs (divided entries), and handles sub-hour totals', () => {
    const entries: TimeEntry[] = [
      {
        id: 'e1',
        taskId: 't1',
        note: '',
        startTime: new Date('2026-07-13T09:00:00').toISOString(),
        endTime: new Date('2026-07-13T10:00:00').toISOString(), // 60 min wall-clock
        durationMs: 1_800_000, // 30 min credited
        createdAt: '',
        updatedAt: '',
        deletedAt: null,
        ownerDeviceId: null,
        heartbeatAt: null,
      },
    ]
    const rows = dayTaskTotals(entries, '2026-07-13', () => true)
    expect(rows).toEqual([{ taskId: 't1', ms: 1_800_000 }])
  })

  it('returns [] when nothing matches the day', () => {
    const entries = [entry('t1', '2026-07-13T09:00', 1 * H)]
    expect(dayTaskTotals(entries, '2026-07-20', () => true)).toEqual([])
  })
})
