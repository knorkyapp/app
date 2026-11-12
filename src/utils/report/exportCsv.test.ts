// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { toOverviewCsv, toDetailedCsv, reportFileName } from './exportCsv'
import { buildMetaIndex } from './meta'
import { NO_GROUP, UNTAGGED } from './group'
import { localDateKey } from '@/utils/contributions'
import type { Client, Project, Task, TimeEntry, Workspace } from '@/domain/types'
import type { ReportGroup, ReportResult } from './types'
import { APP_SLUG } from '@/config/app'

// Mirrors the page's real `groupLabel`: translates the engine's sentinel
// keys, otherwise passes the group's own label through untouched.
const groupLabel = (g: ReportGroup): string =>
  g.key === NO_GROUP ? 'Unassigned' : g.key === UNTAGGED ? 'Untagged' : g.label

const labels = {
  group: 'Group',
  hours: 'Hours',
  billableHours: 'Billable',
  amount: 'Amount',
  date: 'Date',
  client: 'Client',
  project: 'Project',
  task: 'Task',
  identifier: 'Identifier',
  note: 'Note',
}

describe('toOverviewCsv', () => {
  it('writes a header, one row per group and indents children', () => {
    const result: ReportResult = {
      groups: [
        {
          key: 'c1',
          label: 'Acme, Inc',
          color: null,
          ms: 3_600_000,
          billableMs: 3_600_000,
          amounts: [{ currency: 'EUR', cents: 10_000 }],
          entryCount: 1,
          children: [
            {
              key: 't1',
              label: 'Build',
              color: null,
              ms: 3_600_000,
              billableMs: 3_600_000,
              amounts: [{ currency: 'EUR', cents: 10_000 }],
              entryCount: 1,
              children: [],
            },
          ],
        },
      ],
      totals: {
        ms: 3_600_000,
        billableMs: 3_600_000,
        amounts: [{ currency: 'EUR', cents: 10_000 }],
        entryCount: 1,
      },
      unresolvedCount: 0,
    }
    const csv = toOverviewCsv(result, labels, groupLabel)
    const lines = csv.split('\r\n')
    expect(lines[0]).toBe('Group,Hours,Billable,Amount')
    // a comma in a label must be quoted, per RFC 4180
    expect(lines[1]).toContain('"Acme, Inc"')
    expect(lines[2]).toContain('Build')
  })

  it('formats totals over 1000 hours as plain dot-decimal, not grouped', () => {
    // Intl.NumberFormat('en') inserts a grouping comma at 1000; a naive
    // single-replace(',', '.') would turn "1,500.00" into "1.500.00", which
    // no spreadsheet can parse as a number.
    const result: ReportResult = {
      groups: [],
      totals: {
        ms: 1_500 * 3_600_000,
        billableMs: 0,
        amounts: [],
        entryCount: 0,
      },
      unresolvedCount: 0,
    }
    const lines = toOverviewCsv(result, labels, groupLabel).split('\r\n')
    const hoursCell = lines[1].split(',')[1]
    expect(hoursCell).toBe('1500.00')
  })

  it('exports a sentinel group under its translated label, not the engine key', () => {
    // group.ts sets `label` to the literal engine sentinels 'none'/'untagged'
    // for these buckets; the page translates them via groupLabel before
    // rendering, and export must go through the same function rather than
    // writing the raw internal key.
    const result: ReportResult = {
      groups: [
        {
          key: UNTAGGED,
          label: UNTAGGED,
          color: null,
          ms: 3_600_000,
          billableMs: 0,
          amounts: [],
          entryCount: 1,
          children: [],
        },
        {
          key: NO_GROUP,
          label: NO_GROUP,
          color: null,
          ms: 3_600_000,
          billableMs: 0,
          amounts: [],
          entryCount: 1,
          children: [],
        },
      ],
      totals: { ms: 7_200_000, billableMs: 0, amounts: [], entryCount: 2 },
      unresolvedCount: 0,
    }
    const lines = toOverviewCsv(result, labels, groupLabel).split('\r\n')
    expect(lines[1]).toContain('Untagged')
    expect(lines[1]).not.toContain(UNTAGGED)
    expect(lines[2]).toContain('Unassigned')
    expect(lines[2]).not.toBe('none,2.00,0.00,')
  })
})

describe('toDetailedCsv', () => {
  it('writes one row per entry with its resolved chain', () => {
    const ws = { id: 'w1', name: 'WS', currency: 'EUR', hourlyRateCents: null } as Workspace
    const acme = { id: 'c1', workspaceId: 'w1', name: 'Acme' } as Client
    const site = { id: 'p1', workspaceId: 'w1', clientId: 'c1', name: 'Site' } as Project
    const task = {
      id: 't1',
      projectId: 'p1',
      title: 'Build',
      billable: true,
      tagIds: [] as string[],
    } as Task
    const index = buildMetaIndex({
      workspaces: [ws],
      clients: [acme],
      projects: [site],
      tasks: [task],
      tags: [],
    })
    const entry = {
      id: 'e1',
      taskId: 't1',
      note: 'wrote the parser',
      startTime: '2026-08-12T09:00:00.000Z',
      endTime: '2026-08-12T10:00:00.000Z',
      durationMs: 3_600_000,
    } as TimeEntry

    const lines = toDetailedCsv([entry], index, labels).split('\r\n')
    expect(lines[0]).toBe('Date,Client,Project,Task,Identifier,Note,Hours')
    expect(lines[1]).toContain('Acme')
    expect(lines[1]).toContain('wrote the parser')
    // no taskLinks were passed to buildMetaIndex, so the identifier column
    // for this task is empty
    expect(lines[1].split(',')).toEqual([
      '2026-08-12',
      'Acme',
      'Site',
      'Build',
      '',
      'wrote the parser',
      '1.00',
    ])
  })

  // The linked issue's identifier doubles as the invoice item number, which
  // the invoice export (this report engine's downstream consumer) needs — so
  // the Detailed CSV must carry it.
  it('exports the linked issue identifier for a task that has one, and an empty cell for one that does not', () => {
    const ws = { id: 'w1', name: 'WS', currency: 'EUR', hourlyRateCents: null } as Workspace
    const acme = { id: 'c1', workspaceId: 'w1', name: 'Acme' } as Client
    const site = { id: 'p1', workspaceId: 'w1', clientId: 'c1', name: 'Site' } as Project
    const linked = {
      id: 't1',
      projectId: 'p1',
      title: 'Fix the bug',
      billable: true,
      tagIds: [] as string[],
    } as Task
    const unlinked = {
      id: 't2',
      projectId: 'p1',
      title: 'Unlinked work',
      billable: true,
      tagIds: [] as string[],
    } as Task
    const index = buildMetaIndex({
      workspaces: [ws],
      clients: [acme],
      projects: [site],
      tasks: [linked, unlinked],
      tags: [],
      taskLinks: [
        {
          id: 'link-1',
          taskId: 't1',
          source: 'linear',
          externalId: 'ext-1',
          identifier: 'ENG-123',
          url: 'https://linear.app/issue/ENG-123',
          linkedAt: '2026-01-01T00:00:00.000Z',
          status: null,
          statusName: null,
        },
      ],
    })
    const entryFor = (id: string, taskId: string): TimeEntry =>
      ({
        id,
        taskId,
        note: '',
        startTime: '2026-08-12T09:00:00.000Z',
        endTime: '2026-08-12T10:00:00.000Z',
        durationMs: 3_600_000,
      }) as TimeEntry

    const lines = toDetailedCsv([entryFor('e1', 't1'), entryFor('e2', 't2')], index, labels).split(
      '\r\n',
    )
    const identifierColumn = 4
    expect(lines[1].split(',')[identifierColumn]).toBe('ENG-123')
    expect(lines[2].split(',')[identifierColumn]).toBe('')
  })

  it('skips an entry whose task cannot be resolved, rather than emitting a blank row', () => {
    const index = buildMetaIndex({ workspaces: [], clients: [], projects: [], tasks: [], tags: [] })
    const entry = {
      id: 'e1',
      taskId: 'missing-task',
      note: 'orphaned',
      startTime: '2026-08-12T09:00:00.000Z',
      endTime: '2026-08-12T10:00:00.000Z',
      durationMs: 3_600_000,
    } as TimeEntry

    const lines = toDetailedCsv([entry], index, labels).split('\r\n')
    expect(lines).toEqual(['Date,Client,Project,Task,Identifier,Note,Hours'])
  })
})

describe('reportFileName', () => {
  it('carries the range so a saved file is self-describing', () => {
    // The expected string is derived through localDateKey, exactly like
    // reportFileName itself, rather than hardcoded — '2026-08-01T00:00:00.000Z'
    // is only 1 August locally in zones no more than 0 hours behind UTC; in
    // any negative offset it is still 31 July there, and a hardcoded
    // '2026-08-01' expectation would be wrong on such a machine.
    const from = '2026-08-01T00:00:00.000Z'
    const to = '2026-09-01T00:00:00.000Z'
    const lastIncluded = new Date(to)
    lastIncluded.setDate(lastIncluded.getDate() - 1)
    const expected = `${APP_SLUG}-report_${localDateKey(new Date(from))}_${localDateKey(lastIncluded)}.csv`

    expect(reportFileName({ from, to })).toBe(expected)
  })

  it('derives the start day the same way as the end day (local calendar day)', () => {
    // Built from local midnight, like the app's own EntryQuery boundaries
    // (see localDateStartToIso / todayRange in utils/datetime.ts) — not from a
    // UTC-midnight literal, which would pass even if the start day were read in UTC.
    const from = new Date(2026, 7, 1).toISOString() // 1 Aug, local midnight
    const to = new Date(2026, 8, 1).toISOString() // 1 Sep, local midnight (exclusive)
    const lastIncluded = new Date(to)
    lastIncluded.setDate(lastIncluded.getDate() - 1)
    const expected = `${APP_SLUG}-report_${localDateKey(new Date(from))}_${localDateKey(lastIncluded)}.csv`

    expect(reportFileName({ from, to })).toBe(expected)
  })
})
