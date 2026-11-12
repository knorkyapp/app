// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { buildReport } from './buildReport'
import { buildMetaIndex } from './meta'
import type { Client, Project, Tag, Task, TimeEntry, Workspace } from '@/domain/types'

const ws = { id: 'w1', name: 'WS', currency: 'EUR', hourlyRateCents: null } as Workspace
const acme = {
  id: 'c1',
  workspaceId: 'w1',
  name: 'Acme',
  color: '#aa0000',
  currency: 'EUR',
  hourlyRateCents: 10_000,
} as Client
const site = {
  id: 'p1',
  workspaceId: 'w1',
  clientId: 'c1',
  name: 'Site',
  color: '#00aa00',
} as Project
const build = {
  id: 't1',
  projectId: 'p1',
  title: 'Build',
  billable: true,
  tagIds: ['g1', 'g2'],
} as Task
const admin = {
  id: 't2',
  projectId: 'p1',
  title: 'Admin',
  billable: true,
  tagIds: [] as string[],
} as Task
const urgent = { id: 'g1', workspaceId: 'w1', name: 'urgent', color: '#ff0000' } as Tag
const later = { id: 'g2', workspaceId: 'w1', name: 'later', color: '#0000ff' } as Tag

const index = buildMetaIndex({
  workspaces: [ws],
  clients: [acme],
  projects: [site],
  tasks: [build, admin],
  tags: [urgent, later],
})

const entry = (id: string, taskId: string): TimeEntry =>
  ({
    id,
    taskId,
    note: '',
    startTime: '2026-08-12T09:00:00.000Z',
    endTime: '2026-08-12T10:00:00.000Z',
    durationMs: 3_600_000,
    deletedAt: null,
  }) as TimeEntry

const query = { from: '2026-08-01T00:00:00.000Z', to: '2026-09-01T00:00:00.000Z' }

describe('buildReport', () => {
  it('groups at one level with per-group totals', () => {
    const result = buildReport({
      entries: [entry('e1', 't1'), entry('e2', 't2')],
      query,
      dimensions: ['client'],
      index,
    })
    expect(result.groups).toHaveLength(1)
    expect(result.groups[0].label).toBe('Acme')
    expect(result.groups[0].ms).toBe(7_200_000)
    expect(result.totals.ms).toBe(7_200_000)
  })

  it('nests a second dimension inside the first', () => {
    const result = buildReport({
      entries: [entry('e1', 't1'), entry('e2', 't2')],
      query,
      dimensions: ['client', 'task'],
      index,
    })
    expect(result.groups[0].children.map((c) => c.label).sort()).toEqual(['Admin', 'Build'])
    expect(result.groups[0].children[0].children).toEqual([])
  })

  it('does not double-count a multi-tagged entry in the totals', () => {
    const result = buildReport({
      entries: [entry('e1', 't1')],
      query,
      dimensions: ['tag'],
      index,
    })
    // the entry appears under both of its tags...
    expect(result.groups.map((g) => g.label).sort()).toEqual(['later', 'urgent'])
    expect(result.groups.reduce((sum, g) => sum + g.ms, 0)).toBe(7_200_000)
    // ...but the report total counts it once
    expect(result.totals.ms).toBe(3_600_000)
    expect(result.totals.entryCount).toBe(1)
  })

  it('counts entries whose task cannot be resolved instead of dropping them silently', () => {
    const orphan = { ...entry('e9', 'missing') }
    const result = buildReport({
      entries: [entry('e1', 't1'), orphan],
      query,
      dimensions: ['client'],
      index,
    })
    expect(result.unresolvedCount).toBe(1)
    expect(result.totals.entryCount).toBe(1)
  })

  it('sorts groups by tracked time, descending', () => {
    const result = buildReport({
      entries: [entry('e1', 't1'), entry('e2', 't2'), entry('e3', 't2')],
      query,
      dimensions: ['task'],
      index,
    })
    expect(result.groups.map((g) => g.label)).toEqual(['Admin', 'Build'])
  })

  it('breaks a tie on tracked time by label, in order', () => {
    // both tags on t1 carry the same single entry, so their ms ties exactly
    const result = buildReport({
      entries: [entry('e1', 't1')],
      query,
      dimensions: ['tag'],
      index,
    })
    expect(result.groups.map((g) => g.label)).toEqual(['later', 'urgent'])
  })

  it('does not count an unresolvable entry that is still running or out of range', () => {
    const running = { ...entry('e5', 'missing'), endTime: null }
    const outOfRange = {
      ...entry('e6', 'missing'),
      startTime: '2026-07-01T09:00:00.000Z',
      endTime: '2026-07-01T10:00:00.000Z',
    }
    const result = buildReport({
      entries: [running, outOfRange],
      query,
      dimensions: ['client'],
      index,
    })
    expect(result.unresolvedCount).toBe(0)
  })

  it('counts an entry under a deleted client as unresolved, not in the totals', () => {
    const orphanedIndex = buildMetaIndex({
      workspaces: [ws],
      clients: [],
      projects: [site],
      tasks: [build],
      tags: [],
    })
    const result = buildReport({
      entries: [entry('e1', 't1')],
      query,
      dimensions: ['client'],
      index: orphanedIndex,
    })
    expect(result.totals.ms).toBe(0)
    expect(result.unresolvedCount).toBe(1)
  })

  it('returns empty groups and zero totals for an empty range', () => {
    const result = buildReport({ entries: [], query, dimensions: ['client'], index })
    expect(result.groups).toEqual([])
    expect(result.totals.ms).toBe(0)
    expect(result.unresolvedCount).toBe(0)
  })

  // The group-vs-total rounding gap is intended; see the worked example on
  // accumulate() in totals.ts. Rounding once per row always matches the hours
  // displayed on screen, so a task split across several rows can make the
  // rows sum to more than the total.
  it('does not sum group amounts to the total when one task spans several date groups (worked example)', () => {
    const acmeHourly: Client = { ...acme, hourlyRateCents: 10_000 }
    const dailyIndex = buildMetaIndex({
      workspaces: [ws],
      clients: [acmeHourly],
      projects: [site],
      tasks: [build],
      tags: [],
    })
    // 18m20s = 1,100,000 ms, worked on three different days
    const slice = (id: string, day: string): TimeEntry =>
      ({
        id,
        taskId: 't1',
        note: '',
        startTime: `2026-08-${day}T09:00:00.000Z`,
        endTime: `2026-08-${day}T09:18:20.000Z`,
        durationMs: 1_100_000,
        deletedAt: null,
      }) as TimeEntry

    const result = buildReport({
      entries: [slice('e1', '10'), slice('e2', '11'), slice('e3', '12')],
      query,
      dimensions: ['date'],
      index: dailyIndex,
    })

    expect(result.groups).toHaveLength(3)
    const rowSumCents = result.groups.reduce((sum, g) => sum + (g.amounts[0]?.cents ?? 0), 0)
    expect(rowSumCents).toBe(9_300) // 3 x EUR 31.00, each day rounded on its own
    expect(result.totals.amounts).toEqual([{ currency: 'EUR', cents: 9_200 }]) // EUR 92.00 combined
    expect(rowSumCents).not.toBe(result.totals.amounts[0].cents)
  })
})
