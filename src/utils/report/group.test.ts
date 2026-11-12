// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { bucketsFor } from './group'
import { buildMetaIndex } from './meta'
import { localDateKey } from '@/utils/contributions'
import type { Client, Project, Tag, Task, TimeEntry, Workspace } from '@/domain/types'

const ws = { id: 'w1', name: 'WS', currency: 'EUR', hourlyRateCents: null } as Workspace
const acme = { id: 'c1', workspaceId: 'w1', name: 'Acme', color: '#aa0000' } as Client
const site = {
  id: 'p1',
  workspaceId: 'w1',
  clientId: 'c1',
  name: 'Site',
  color: '#00aa00',
} as Project
const twoTags = {
  id: 't1',
  projectId: 'p1',
  title: 'Build',
  billable: true,
  tagIds: ['g1', 'g2'],
} as Task
const noTags = {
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
  tasks: [twoTags, noTags],
  tags: [urgent, later],
})

// 2026-08-12 is a Wednesday; its ISO week starts Monday 2026-08-10
const entry = { id: 'e1', taskId: 't1', startTime: '2026-08-12T09:00:00.000Z' } as TimeEntry
const plain = { id: 'e2', taskId: 't2', startTime: '2026-08-12T09:00:00.000Z' } as TimeEntry

describe('bucketsFor', () => {
  it('puts an entry in exactly one bucket for the partitioning dimensions', () => {
    expect(bucketsFor(entry, index.of('t1')!, 'client')).toEqual([
      { key: 'c1', label: 'Acme', color: '#aa0000' },
    ])
    expect(bucketsFor(entry, index.of('t1')!, 'project')).toHaveLength(1)
    expect(bucketsFor(entry, index.of('t1')!, 'task')).toHaveLength(1)
    expect(bucketsFor(entry, index.of('t1')!, 'date')).toHaveLength(1)
  })

  it('fans a multi-tagged entry out across every tag', () => {
    const buckets = bucketsFor(entry, index.of('t1')!, 'tag')
    expect(buckets.map((b) => b.label)).toEqual(['urgent', 'later'])
  })

  it('puts an untagged entry in a single "untagged" bucket so nothing vanishes', () => {
    const buckets = bucketsFor(plain, index.of('t2')!, 'tag')
    expect(buckets).toEqual([{ key: 'untagged', label: 'untagged', color: null }])
  })

  it('buckets date, week and month by local day', () => {
    // Derived from the entry's own local day rather than hardcoded literals:
    // '2026-08-12T09:00:00.000Z' is only 12 August in zones no more than 9
    // hours behind UTC. A raw '2026-08-12' expectation would be wrong in any
    // more-negative offset (e.g. UTC-10), where 09:00Z is still 11 August
    // locally.
    const localDate = new Date(entry.startTime)
    const localDay = localDateKey(localDate)
    const day = (localDate.getDay() + 6) % 7 // Monday = 0
    const monday = new Date(localDate)
    monday.setDate(localDate.getDate() - day)

    expect(bucketsFor(entry, index.of('t1')!, 'date')[0].key).toBe(localDay)
    expect(bucketsFor(entry, index.of('t1')!, 'week')[0].key).toBe(localDateKey(monday))
    expect(bucketsFor(entry, index.of('t1')!, 'month')[0].key).toBe(localDay.slice(0, 7))
  })

  it('buckets a Sunday entry into the preceding Monday, not the same day', () => {
    // 2026-08-16 is a Sunday; naive getDay()-based math (Sunday = 0) would
    // treat it as its own week start instead of walking back 6 days.
    // Built from local wall-clock fields (not a UTC literal) so the weekday
    // under test never depends on the runner's timezone offset from UTC.
    const sunday = {
      id: 'e4',
      taskId: 't1',
      startTime: new Date(2026, 7, 16, 9).toISOString(),
    } as TimeEntry
    const sundayLocal = new Date(sunday.startTime)
    const precedingMonday = new Date(
      sundayLocal.getFullYear(),
      sundayLocal.getMonth(),
      sundayLocal.getDate() - 6,
    )
    expect(bucketsFor(sunday, index.of('t1')!, 'week')[0].key).toBe(localDateKey(precedingMonday))
  })

  it("buckets by the week's first day under a Sunday start", () => {
    // 2026-08-16 is a Sunday: it opens its own week when weeks start on Sunday.
    // Built from local wall-clock fields (not a UTC literal) so the weekday
    // under test never depends on the runner's timezone offset from UTC.
    const sunday = {
      id: 'e5',
      taskId: 't1',
      startTime: new Date(2026, 7, 16, 9).toISOString(),
    } as TimeEntry
    const local = new Date(sunday.startTime)
    const sameDay = new Date(local.getFullYear(), local.getMonth(), local.getDate())
    expect(bucketsFor(sunday, index.of('t1')!, 'week', 'sunday')[0].key).toBe(localDateKey(sameDay))
    // and the Saturday before it belongs to the week that began six days earlier
    const saturday = {
      id: 'e6',
      taskId: 't1',
      startTime: new Date(2026, 7, 15, 9).toISOString(),
    } as TimeEntry
    const satLocal = new Date(saturday.startTime)
    const priorSunday = new Date(
      satLocal.getFullYear(),
      satLocal.getMonth(),
      satLocal.getDate() - 6,
    )
    expect(bucketsFor(saturday, index.of('t1')!, 'week', 'sunday')[0].key).toBe(
      localDateKey(priorSunday),
    )
  })

  it('labels a project with no client rather than dropping the entry', () => {
    const loose = buildMetaIndex({
      workspaces: [ws],
      clients: [],
      projects: [{ ...site, clientId: null }],
      tasks: [twoTags],
      tags: [],
    })
    expect(bucketsFor(entry, loose.of('t1')!, 'client')).toEqual([
      { key: 'none', label: 'none', color: null },
    ])
  })

  it('buckets by local day across a DST change and a month boundary', () => {
    const dst = { id: 'e3', taskId: 't1', startTime: '2026-10-25T23:30:00.000Z' } as TimeEntry
    const localDay = localDateKey(new Date(dst.startTime))
    expect(bucketsFor(dst, index.of('t1')!, 'date')[0].key).toBe(localDay)
    expect(bucketsFor(dst, index.of('t1')!, 'month')[0].key).toBe(localDay.slice(0, 7))
  })
})
