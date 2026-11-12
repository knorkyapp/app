// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { filterEntries } from './filter'
import { buildMetaIndex } from './meta'
import type { Client, Project, Tag, Task, TimeEntry, Workspace } from '@/domain/types'

const ws = { id: 'w1', name: 'WS', currency: 'EUR', hourlyRateCents: null } as Workspace
const acme = { id: 'c1', workspaceId: 'w1', name: 'Acme', archived: false } as Client
const gone = { id: 'c2', workspaceId: 'w1', name: 'Gone', archived: true } as Client
const site = {
  id: 'p1',
  workspaceId: 'w1',
  clientId: 'c1',
  name: 'Site',
  archived: false,
} as Project
const old = { id: 'p2', workspaceId: 'w1', clientId: 'c2', name: 'Old', archived: false } as Project
const build = { id: 't1', projectId: 'p1', title: 'Build', billable: true, tagIds: ['g1'] } as Task
const admin = {
  id: 't2',
  projectId: 'p1',
  title: 'Admin',
  billable: false,
  tagIds: [] as string[],
} as Task
const legacy = {
  id: 't3',
  projectId: 'p2',
  title: 'Legacy',
  billable: true,
  tagIds: [] as string[],
} as Task
const urgent = { id: 'g1', workspaceId: 'w1', name: 'urgent', color: '#ff0000' } as Tag

const index = buildMetaIndex({
  workspaces: [ws],
  clients: [acme, gone],
  projects: [site, old],
  tasks: [build, admin, legacy],
  tags: [urgent],
})

const entry = (id: string, taskId: string, start: string, note = ''): TimeEntry =>
  ({
    id,
    taskId,
    note,
    startTime: start,
    endTime: '2026-08-10T10:00:00.000Z',
    durationMs: 3_600_000,
    deletedAt: null,
  }) as TimeEntry

const entries = [
  entry('e1', 't1', '2026-08-10T09:00:00.000Z', 'wrote the parser'),
  entry('e2', 't2', '2026-08-11T09:00:00.000Z', 'invoices'),
  entry('e3', 't3', '2026-08-12T09:00:00.000Z', ''),
  { ...entry('e4', 't1', '2026-08-13T09:00:00.000Z'), endTime: null } as TimeEntry,
]

const range = { from: '2026-08-01T00:00:00.000Z', to: '2026-09-01T00:00:00.000Z' }
const ids = (rows: TimeEntry[]) => rows.map((r) => r.id)

describe('filterEntries', () => {
  it('keeps finished entries in range and drops the running one', () => {
    expect(ids(filterEntries(entries, range, index))).toEqual(['e1', 'e2'])
  })

  it('excludes entries under an archived client unless asked for', () => {
    expect(ids(filterEntries(entries, range, index))).not.toContain('e3')
    expect(ids(filterEntries(entries, { ...range, includeArchived: true }, index))).toContain('e3')
  })

  it('filters by client, project, task and tag', () => {
    expect(ids(filterEntries(entries, { ...range, clientIds: ['c1'] }, index))).toEqual([
      'e1',
      'e2',
    ])
    expect(ids(filterEntries(entries, { ...range, projectIds: ['p1'] }, index))).toEqual([
      'e1',
      'e2',
    ])
    expect(ids(filterEntries(entries, { ...range, taskIds: ['t2'] }, index))).toEqual(['e2'])
    expect(ids(filterEntries(entries, { ...range, tagIds: ['g1'] }, index))).toEqual(['e1'])
  })

  it('treats an omitted billable flag as both', () => {
    expect(ids(filterEntries(entries, { ...range, billable: true }, index))).toEqual(['e1'])
    expect(ids(filterEntries(entries, { ...range, billable: false }, index))).toEqual(['e2'])
    expect(ids(filterEntries(entries, range, index))).toEqual(['e1', 'e2'])
  })

  it('matches text case-insensitively against the note and the task title', () => {
    expect(ids(filterEntries(entries, { ...range, text: 'PARSER' }, index))).toEqual(['e1'])
    expect(ids(filterEntries(entries, { ...range, text: 'admin' }, index))).toEqual(['e2'])
    expect(ids(filterEntries(entries, { ...range, text: 'nothing' }, index))).toEqual([])
  })

  it('respects the range bounds: from inclusive, to exclusive', () => {
    const tight = { from: '2026-08-10T09:00:00.000Z', to: '2026-08-11T09:00:00.000Z' }
    expect(ids(filterEntries(entries, tight, index))).toEqual(['e1'])
  })

  it('drops an entry whose task cannot be resolved', () => {
    const orphan = entry('e9', 'missing', '2026-08-10T09:00:00.000Z')
    expect(ids(filterEntries([orphan], range, index))).toEqual([])
  })
})
