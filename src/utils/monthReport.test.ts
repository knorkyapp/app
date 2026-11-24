// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { buildMonthReport, type TaskMeta } from './monthReport'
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

// t1,t2 -> client A (100 €/h); t3 -> client B (200 €/h)
const META: Record<string, TaskMeta> = {
  t1: {
    clientId: 'A',
    clientName: 'Acme',
    clientColor: '#f00',
    projectName: 'Web',
    title: 'Build',
    identifier: 'ENG-42',
    rateCents: 10_000,
    currency: 'EUR',
  },
  t2: {
    clientId: 'A',
    clientName: 'Acme',
    clientColor: '#f00',
    projectName: 'App',
    title: 'Design',
    rateCents: 10_000,
    currency: 'EUR',
  },
  t3: {
    clientId: 'B',
    clientName: 'Globex',
    clientColor: '#00f',
    projectName: 'API',
    title: 'Deploy',
    rateCents: 20_000,
    currency: 'USD',
  },
}
const metaOf = (id: string): TaskMeta | undefined => META[id]

describe('buildMonthReport', () => {
  it('groups tasks per client, aggregated, first-started first', () => {
    const entries = [
      entry('t2', '2026-07-05T09:00', 5 * H), // t2 first started 07-05
      entry('t1', '2026-07-03T09:00', 1 * H), // t1 first started 07-03 (earlier)
      entry('t1', '2026-07-10T09:00', 2 * H), // t1 -> 3h total
    ]
    const report = buildMonthReport(entries, '2026-07', metaOf, null)
    expect(report).toHaveLength(1)
    expect(report[0]).toMatchObject({ clientId: 'A', clientName: 'Acme', ms: 8 * H })
    // 8h at 100 €/h = 800.00 -> 80000 cents, currency from the client
    expect(report[0]).toMatchObject({ earnedCents: 80_000, currency: 'EUR' })
    // t1 started earlier than t2, so it comes first despite less total time
    expect(report[0].tasks.map((t) => t.taskId)).toEqual(['t1', 't2'])
    expect(report[0].tasks[0]).toMatchObject({ title: 'Build', projectName: 'Web', ms: 3 * H })
    // per-task money: t1 = 3h @ 100 €/h = 300.00, t2 = 5h @ 100 €/h = 500.00
    expect(report[0].tasks[0].earnedCents).toBe(30_000)
    expect(report[0].tasks[1].earnedCents).toBe(50_000)
  })

  it("orders by the task's earliest start, not the entry order", () => {
    const entries = [
      entry('t2', '2026-07-02T09:00', 1 * H), // t2 first started 07-02
      entry('t1', '2026-07-08T09:00', 1 * H), // t1 first started 07-08
      entry('t1', '2026-07-01T09:00', 1 * H), // ...but t1 also has an earlier 07-01 entry
    ]
    const report = buildMonthReport(entries, '2026-07', metaOf, null)
    expect(report[0].tasks.map((t) => t.taskId)).toEqual(['t1', 't2']) // t1's earliest (07-01) wins
  })

  it('orders clients by total worked, descending', () => {
    const entries = [
      entry('t1', '2026-07-03T09:00', 2 * H), // A -> 2h
      entry('t3', '2026-07-03T09:00', 6 * H), // B -> 6h
    ]
    const report = buildMonthReport(entries, '2026-07', metaOf, null)
    expect(report.map((c) => c.clientId)).toEqual(['B', 'A'])
  })

  it('filters to a single client when scoped', () => {
    const entries = [
      entry('t1', '2026-07-03T09:00', 2 * H), // A
      entry('t3', '2026-07-03T09:00', 6 * H), // B
    ]
    const report = buildMonthReport(entries, '2026-07', metaOf, 'A')
    expect(report.map((c) => c.clientId)).toEqual(['A'])
  })

  it('excludes other months and running entries', () => {
    const entries = [
      entry('t1', '2026-07-03T09:00', 2 * H),
      entry('t1', '2026-06-30T09:00', 4 * H), // other month
      entry('t2', '2026-07-04T09:00', 1 * H, false), // running
    ]
    const report = buildMonthReport(entries, '2026-07', metaOf, null)
    expect(report).toHaveLength(1)
    expect(report[0].ms).toBe(2 * H)
    expect(report[0].tasks).toHaveLength(1)
  })

  it("carries the task's external issue identifier, null when it has none", () => {
    const entries = [
      entry('t1', '2026-07-03T09:00', 1 * H), // t1 is linked to ENG-42
      entry('t2', '2026-07-04T09:00', 1 * H), // t2 has no linked issue
    ]
    const report = buildMonthReport(entries, '2026-07', metaOf, null)
    expect(report[0].tasks.map((t) => t.identifier)).toEqual(['ENG-42', null])
  })

  it('skips tasks that cannot be resolved', () => {
    const entries = [entry('ghost', '2026-07-03T09:00', 2 * H)]
    expect(buildMonthReport(entries, '2026-07', metaOf, null)).toEqual([])
  })

  it('carries the effective hourly rate on each task row', () => {
    const report = buildMonthReport(
      [entry('t1', '2026-09-03T09:00', 2 * H)],
      '2026-09',
      () => ({
        clientId: 'c1',
        clientName: 'Acme',
        clientColor: '#3257e8',
        projectName: 'P',
        title: 'Task',
        identifier: null,
        rateCents: 9500,
        currency: 'EUR',
      }),
      null,
    )
    expect(report[0].tasks[0].rateCents).toBe(9500)
  })
})

describe('buildMonthReport, non-billable tasks', () => {
  it('shows their time but earns nothing for them', () => {
    const meta = (id: string): TaskMeta | undefined =>
      id === 't1' ? { ...META.t1, billable: false } : META[id]
    const report = buildMonthReport(
      [entry('t1', '2026-07-03T09:00', 2 * H), entry('t2', '2026-07-04T09:00', 1 * H)],
      '2026-07',
      meta,
      null,
    )
    expect(report[0].ms).toBe(3 * H)
    expect(report[0].tasks[0]).toMatchObject({ taskId: 't1', billable: false, earnedCents: 0 })
    expect(report[0].earnedCents).toBe(report[0].tasks[1].earnedCents)
  })
})
