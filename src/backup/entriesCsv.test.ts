// @vitest-environment node
import { describe, it, expect } from 'vitest'
import type { Client, Project, Tag, Task, TimeEntry } from '@/domain/types'
import { createTestSqlRepository } from '@/storage/sql/testing/testRepository'
import {
  buildEntriesCsv,
  clockDuration,
  ENTRIES_CSV_HEADERS,
  loadEntriesCsvData,
  safeText,
} from './entriesCsv'

const client = { id: 'c1', name: 'Acme, Inc.' } as Client
const project = { id: 'p1', name: 'Website', clientId: 'c1' } as Project
const internal = { id: 'p2', name: 'Internal', clientId: null } as Project
const tags = [
  { id: 'g1', name: 'urgent' },
  { id: 'g2', name: 'design' },
] as Tag[]
const task = {
  id: 't1',
  projectId: 'p1',
  title: 'Landing "hero"',
  billable: true,
  tagIds: ['g1', 'g2'],
} as Task
const chores = {
  id: 't2',
  projectId: 'p2',
  title: 'Chores',
  billable: false,
  tagIds: [],
} as unknown as Task

/** Local time, as a user's entry would be stored from it. */
const at = (y: number, mo: number, d: number, h: number, mi: number, s = 0): string =>
  new Date(y, mo - 1, d, h, mi, s).toISOString()

function entry(over: Partial<TimeEntry>): TimeEntry {
  return {
    id: 'e',
    taskId: 't1',
    note: '',
    startTime: at(2026, 3, 2, 9, 0),
    endTime: at(2026, 3, 2, 10, 30),
    durationMs: 5_400_000,
    ...over,
  } as TimeEntry
}

const lines = (csv: string) => csv.split('\r\n')

describe('the time entries CSV', () => {
  it('has Toggl- and Clockify-style English headers', () => {
    const csv = buildEntriesCsv({ entries: [], tasks: [], projects: [], clients: [], tags: [] })
    expect(lines(csv)).toEqual([ENTRIES_CSV_HEADERS.join(',')])
    expect(ENTRIES_CSV_HEADERS).toContain('Start date')
    expect(ENTRIES_CSV_HEADERS).toContain('Duration')
  })

  it('writes one row per finished entry, oldest first, in local time', () => {
    const csv = buildEntriesCsv({
      entries: [
        entry({
          id: 'later',
          taskId: 't2',
          startTime: at(2026, 3, 3, 23, 30),
          endTime: at(2026, 3, 4, 0, 15),
          durationMs: 2_700_000,
        }),
        entry({ id: 'first', note: 'Header, footer' }),
        entry({ id: 'running', endTime: null }),
      ],
      tasks: [task, chores],
      projects: [project, internal],
      clients: [client],
      tags,
    })
    expect(lines(csv).slice(1)).toEqual([
      '"Acme, Inc.",Website,"Landing ""hero""","Header, footer",Yes,"urgent, design",2026-03-02,09:00:00,2026-03-02,10:30:00,1:30:00,1.50',
      ',Internal,Chores,,No,,2026-03-03,23:30:00,2026-03-04,00:15:00,0:45:00,0.75',
    ])
  })

  it('uses the credited duration, not the span, for parallel timers', () => {
    const csv = buildEntriesCsv({
      entries: [entry({ durationMs: 2_700_000 })], // 90 min span, half credited
      tasks: [task],
      projects: [project],
      clients: [client],
      tags,
    })
    expect(lines(csv)[1]).toContain(',0:45:00,0.75')
  })

  it('leaves the names empty for a task that is gone', () => {
    const csv = buildEntriesCsv({
      entries: [entry({ taskId: 'deleted' })],
      tasks: [],
      projects: [],
      clients: [],
      tags: [],
    })
    expect(lines(csv)[1].startsWith(',,,,Yes,,')).toBe(true)
  })

  it('keeps text from running as a spreadsheet formula', () => {
    expect(safeText('=HYPERLINK("http://evil")')).toBe(`'=HYPERLINK("http://evil")`)
    expect(safeText('@SUM(A1)')).toBe(`'@SUM(A1)`)
    expect(safeText('\tx')).toBe(`'\tx`)
    expect(safeText('-5 min fix')).toBe('-5 min fix')
    expect(safeText('+1 call')).toBe('+1 call')
    expect(safeText('Plain')).toBe('Plain')

    const csv = buildEntriesCsv({
      entries: [entry({ note: '=1+1' })],
      tasks: [task],
      projects: [project],
      clients: [client],
      tags,
    })
    expect(lines(csv)[1]).toContain(`,'=1+1,`)
  })

  it('formats long durations without wrapping the hours', () => {
    expect(clockDuration(0)).toBe('0:00:00')
    expect(clockDuration(59_499)).toBe('0:00:59')
    expect(clockDuration(30 * 3_600_000 + 61_000)).toBe('30:01:01')
  })

  it('loads archived clients and done tasks from the repository too', async () => {
    const repo = createTestSqlRepository()
    const ws = await repo.createWorkspace({ name: 'W', color: '#112233' })
    const c = await repo.createClient({ workspaceId: ws.id, name: 'Old client', color: '#112233' })
    const p = await repo.createProject({
      workspaceId: ws.id,
      clientId: c.id,
      name: 'P',
      color: '#112233',
    })
    const t = await repo.createTask({ projectId: p.id, title: 'Done task' })
    await repo.createEntry({
      taskId: t.id,
      startTime: '2025-01-01T09:00:00.000Z',
      endTime: '2025-01-01T10:00:00.000Z',
      note: '',
    })
    await repo.setTaskDone(t.id, true)
    await repo.archiveClient(c.id)

    const csv = buildEntriesCsv(await loadEntriesCsvData(repo))
    expect(lines(csv)[1].startsWith('Old client,P,Done task,')).toBe(true)
  })
})
