// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { accumulate } from './totals'
import { buildMetaIndex } from './meta'
import type { Client, Project, Task, TimeEntry, Workspace } from '@/domain/types'

const ws = { id: 'w1', name: 'WS', currency: 'EUR', hourlyRateCents: null } as Workspace
const eur = {
  id: 'c1',
  workspaceId: 'w1',
  name: 'EU',
  currency: 'EUR',
  hourlyRateCents: 10_000,
} as Client
const usd = {
  id: 'c2',
  workspaceId: 'w1',
  name: 'US',
  currency: 'USD',
  hourlyRateCents: 20_000,
} as Client
const pEur = { id: 'p1', workspaceId: 'w1', clientId: 'c1' } as Project
const pUsd = { id: 'p2', workspaceId: 'w1', clientId: 'c2' } as Project
const billed = {
  id: 't1',
  projectId: 'p1',
  title: 'B',
  billable: true,
  tagIds: [] as string[],
} as Task
const free = {
  id: 't2',
  projectId: 'p1',
  title: 'F',
  billable: false,
  tagIds: [] as string[],
} as Task
const dollars = {
  id: 't3',
  projectId: 'p2',
  title: 'D',
  billable: true,
  tagIds: [] as string[],
} as Task

const index = buildMetaIndex({
  workspaces: [ws],
  clients: [eur, usd],
  projects: [pEur, pUsd],
  tasks: [billed, free, dollars],
  tags: [],
})

const hour = (id: string, taskId: string): TimeEntry =>
  ({ id, taskId, durationMs: 3_600_000, startTime: '2026-08-10T09:00:00.000Z' }) as TimeEntry

describe('accumulate', () => {
  it('sums time and bills only the billable share', () => {
    const totals = accumulate([hour('e1', 't1'), hour('e2', 't2')], index)
    expect(totals.ms).toBe(7_200_000)
    expect(totals.billableMs).toBe(3_600_000)
    expect(totals.entryCount).toBe(2)
    expect(totals.amounts).toEqual([{ currency: 'EUR', cents: 10_000 }])
  })

  it('keeps currencies apart instead of summing them', () => {
    const totals = accumulate([hour('e1', 't1'), hour('e3', 't3')], index)
    expect(totals.amounts).toEqual([
      { currency: 'EUR', cents: 10_000 },
      { currency: 'USD', cents: 20_000 },
    ])
  })

  it('is empty-safe', () => {
    expect(accumulate([], index)).toEqual({
      ms: 0,
      billableMs: 0,
      amounts: [],
      entryCount: 0,
    })
  })

  it('bills the combined duration once instead of rounding each entry apart', () => {
    // Two 18m20s slices on the same task at 10_000 cents/h.
    // Combined: 2_200_000 ms = 0.6111 h -> rounds to 0.61 h -> 6100 cents.
    // Per-entry, which this keying avoids: 1_100_000 ms = 0.3056 h each
    // -> rounds to 0.31 h each -> 3100 cents each -> 6200 cents summed.
    const slice = (id: string): TimeEntry =>
      ({
        id,
        taskId: 't1',
        durationMs: 1_100_000,
        startTime: '2026-08-10T09:00:00.000Z',
      }) as TimeEntry
    const totals = accumulate([slice('e1'), slice('e2')], index)
    expect(totals.amounts).toEqual([{ currency: 'EUR', cents: 6100 }])
  })
})
