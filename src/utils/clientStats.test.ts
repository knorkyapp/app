// @vitest-environment node
import { describe, it, expect } from 'vitest'
import {
  centsForHours,
  computeDashboardTotals,
  computeEarnedCents,
  type EntryOwner,
} from './clientStats'
import type { TimeEntry } from '@/domain/types'

function entry(over: Partial<TimeEntry> & { taskId: string; startTime: string }): TimeEntry {
  return {
    id: Math.random().toString(36),
    note: '',
    endTime: null,
    durationMs: 0,
    createdAt: over.startTime,
    updatedAt: over.startTime,
    deletedAt: null,
    ownerDeviceId: null,
    heartbeatAt: null,
    ...over,
  }
}

describe('computeEarnedCents', () => {
  it('multiplies tracked hours by the hourly rate (cents)', () => {
    expect(computeEarnedCents(3_600_000, 5000)).toBe(5000) // 1h * 50.00
    expect(computeEarnedCents(1_800_000, 5000)).toBe(2500) // 30m * 50.00
    expect(computeEarnedCents(3_600_000, 0)).toBe(0)
  })

  it('rounds time to 1/100 h before billing, matching the decimal hours shown', () => {
    // 10.2146225 h at 80.00/h: decimal display rounds to 10.21 -> 816.80, not 817.17
    expect(computeEarnedCents(36_772_641, 8000)).toBe(81_680)
  })
})

describe('computeDashboardTotals', () => {
  const now = new Date('2026-06-15T12:00:00')
  // t1 -> client A @ 50.00/h, t2 -> client B @ 100.00/h
  const ownerOf = (taskId: string): EntryOwner | undefined =>
    taskId === 't1'
      ? { clientId: 'A', rateCents: 5000 }
      : taskId === 't2'
        ? { clientId: 'B', rateCents: 10000 }
        : undefined

  const entries = [
    entry({
      taskId: 't1',
      startTime: '2026-06-10T09:00:00',
      endTime: '2026-06-10T10:00:00',
      durationMs: 3_600_000,
    }), // A 1h @50
    entry({ taskId: 't1', startTime: '2026-06-12T09:00:00', durationMs: 0 }), // A running (new day, no total)
    entry({
      taskId: 't2',
      startTime: '2026-06-11T09:00:00',
      endTime: '2026-06-11T10:30:00',
      durationMs: 5_400_000,
    }), // B 1.5h @100
    entry({
      taskId: 't2',
      startTime: '2026-05-30T09:00:00',
      endTime: '2026-05-30T10:00:00',
      durationMs: 3_600_000,
    }), // B 1h @100 last month
  ]

  const all = () => true
  const onlyClient = (id: string) => (taskId: string) => ownerOf(taskId)?.clientId === id

  it('aggregates everything the scope keeps', () => {
    const s = computeDashboardTotals(entries, ownerOf, all, now)
    expect(s.totalMs).toBe(3.5 * 3_600_000) // 1h + 1.5h + 1h
    expect(s.daysThisMonth).toBe(3) // Jun 10, 11, 12 (May excluded)
    expect(s.earnedCents).toBe(5000 + 15000 + 10000) // 300.00
  })

  it('counts only what the scope keeps', () => {
    const s = computeDashboardTotals(entries, ownerOf, onlyClient('A'), now)
    expect(s.totalMs).toBe(1 * 3_600_000) // only A's finished hour
    expect(s.daysThisMonth).toBe(2) // Jun 10 + Jun 12 (running counts)
    expect(s.earnedCents).toBe(5000) // 50.00
  })

  it('returns zeros for a client with no entries', () => {
    expect(computeDashboardTotals(entries, ownerOf, onlyClient('Z'), now)).toEqual({
      totalMs: 0,
      daysThisMonth: 0,
      earnedCents: 0,
    })
  })

  it('uses stored durationMs, not wall-clock, for divided entries', () => {
    const dividedEntries = [
      {
        id: 'e1',
        taskId: 't1',
        note: '',
        durationMs: 1_800_000, // 30 min credited
        startTime: '2026-06-01T08:00:00.000Z',
        endTime: '2026-06-01T09:00:00.000Z', // 60 min wall-clock
        createdAt: '',
        updatedAt: '',
        deletedAt: null,
      },
    ] as TimeEntry[]
    const owner = () => ({ clientId: 'c1', rateCents: 6000 })
    const totals = computeDashboardTotals(
      dividedEntries,
      owner,
      () => true,
      new Date('2026-06-01T10:00:00.000Z'),
    )
    expect(totals.totalMs).toBe(1_800_000)
    expect(totals.earnedCents).toBe(3000) // 0.5h * 6000
  })
})

describe('centsForHours', () => {
  it('rounds an exact half cent up, which the float product missed', () => {
    // 0.29 h at 65.50 = 18.995: half up is 19.00, the float product gave 18.99
    expect(centsForHours(0.29, 6550)).toBe(1900)
    expect(centsForHours(0.41, 150)).toBe(62) // 0.615
    expect(centsForHours(0.35, 11150)).toBe(3903) // 39.025
  })

  it('bills tracked time the same way', () => {
    expect(computeEarnedCents(0.29 * 3_600_000, 6550)).toBe(1900)
  })
})
