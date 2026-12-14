// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { buildTimesheet, sheetRows } from './timesheet'
import type { TaskMeta } from './monthReport'
import type { TimeEntry } from '@/domain/types'

const H = 3_600_000
const M = 60_000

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

const meta = (clientId: string, title: string): TaskMeta => ({
  clientId,
  clientName: clientId === 'A' ? 'Acme' : 'Other',
  clientColor: '#f00',
  projectName: 'Web',
  title,
  rateCents: 10_000,
  currency: 'EUR',
})
const META: Record<string, TaskMeta> = {
  t1: meta('A', 'Build'),
  t2: meta('A', 'Design'),
  t3: meta('B', 'Elsewhere'),
}
const metaOf = (id: string) => META[id]

describe('buildTimesheet', () => {
  it('has one row per day of the month, empty days included', () => {
    const sheet = buildTimesheet([], '2027-02', 'A', metaOf)
    expect(sheet.days).toHaveLength(28)
    expect(sheet.days[0]).toMatchObject({
      date: '2027-02-01',
      weekday: 1,
      start: null,
      workedMs: 0,
    })
    expect(sheet.workedMs).toBe(0)
  })

  it('a day runs from the first start to the last end; the gaps are the break', () => {
    const morning = entry('t1', '2027-03-03T08:00:00', 4 * H)
    const afternoon = entry('t2', '2027-03-03T12:30:00', 4 * H)
    const sheet = buildTimesheet([afternoon, morning], '2027-03', 'A', metaOf)
    const day = sheet.days[2]
    expect(day.start).toBe(morning.startTime)
    expect(day.end).toBe(afternoon.endTime)
    expect(day.workedMs).toBe(8 * H)
    expect(day.breakMs).toBe(30 * M)
    // in the order first started, each task once
    expect(day.tasks).toEqual(['Build', 'Design'])
    expect(sheet.clientName).toBe('Acme')
    expect(sheet.workedMs).toBe(8 * H)
  })

  it('a task worked twice in a day is listed once', () => {
    const sheet = buildTimesheet(
      [entry('t1', '2027-03-03T08:00:00', H), entry('t1', '2027-03-03T10:00:00', H)],
      '2027-03',
      'A',
      metaOf,
    )
    expect(sheet.days[2].tasks).toEqual(['Build'])
    expect(sheet.days[2].breakMs).toBe(H)
  })

  it('split time (parallel timers) counts its credited part and never a negative break', () => {
    // two timers side by side for an hour: each credited half an hour
    const a = { ...entry('t1', '2027-03-03T09:00:00', H), durationMs: 30 * M }
    const b = { ...entry('t2', '2027-03-03T09:00:00', H), durationMs: 30 * M }
    const day = buildTimesheet([a, b], '2027-03', 'A', metaOf).days[2]
    expect(day.workedMs).toBe(H)
    expect(day.breakMs).toBe(0)
  })

  it('leaves out other clients, running and deleted entries, and other months', () => {
    const sheet = buildTimesheet(
      [
        entry('t3', '2027-03-03T08:00:00', H),
        entry('t1', '2027-03-04T08:00:00', H, false),
        { ...entry('t1', '2027-03-05T08:00:00', H), deletedAt: '2027-03-06T00:00:00Z' },
        entry('t1', '2027-04-01T08:00:00', H),
        entry('unknown', '2027-03-07T08:00:00', H),
      ],
      '2027-03',
      'A',
      metaOf,
    )
    expect(sheet.workedMs).toBe(0)
  })

  it('an entry past midnight counts on the day it started', () => {
    const night = entry('t1', '2027-03-10T22:00:00', 3 * H)
    const sheet = buildTimesheet([night], '2027-03', 'A', metaOf)
    expect(sheet.days[9].workedMs).toBe(3 * H)
    expect(sheet.days[9].end).toBe(night.endTime)
    expect(sheet.days[10].workedMs).toBe(0)
  })
})

describe('sheetRows', () => {
  it('rounds to whole minutes so end − start − break is the time worked', () => {
    const a = entry('t1', '2027-03-03T08:00:20', 4 * H + 10_000)
    const b = entry('t2', '2027-03-03T12:31:00', 3 * H + 59 * M + 40_000)
    const row = sheetRows(buildTimesheet([a, b], '2027-03', 'A', metaOf))[2]
    expect(row.startMin).toBe(8 * 60)
    expect(row.endMin).toBe(16 * 60 + 31)
    expect(row.endMin! - row.startMin! - row.breakMin).toBe(row.workedMin)
    expect(row.workedMin).toBe(8 * 60)
  })

  it('marks weekends and leaves empty days empty', () => {
    const rows = sheetRows(buildTimesheet([], '2027-03', 'A', metaOf))
    // 6 March 2027 is a Saturday
    expect(rows[5]).toMatchObject({ weekend: true, startMin: null, workedMin: 0 })
    expect(rows[0].weekend).toBe(false)
  })

  it('a shift past midnight ends after 24:00', () => {
    const row = sheetRows(
      buildTimesheet([entry('t1', '2027-03-10T22:00:00', 3 * H)], '2027-03', 'A', metaOf),
    )[9]
    expect(row.endMin).toBe(25 * 60)
    expect(row.workedMin).toBe(3 * 60)
  })
})
