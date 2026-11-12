// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { effectiveRateCents, effectiveCurrency } from './rate'
import type { EntryMeta } from './types'
import type { Client, Project, Task, Workspace } from '@/domain/types'

const meta = (over: Partial<Record<'task' | 'project' | 'client' | 'workspace', number | null>>) =>
  ({
    task: { hourlyRateCents: over.task ?? null },
    project: 'project' in over ? { hourlyRateCents: over.project } : null,
    client: 'client' in over ? { hourlyRateCents: over.client, currency: 'USD' } : null,
    workspace: { hourlyRateCents: over.workspace ?? null, currency: 'EUR' },
  }) as unknown as EntryMeta

describe('effectiveRateCents', () => {
  it('prefers the task rate over every other level', () => {
    expect(effectiveRateCents(meta({ task: 1, project: 2, client: 3, workspace: 4 }))).toBe(1)
  })

  it('falls back to the project rate when the task has none', () => {
    expect(effectiveRateCents(meta({ task: null, project: 2, client: 3, workspace: 4 }))).toBe(2)
  })

  it('falls back to the client rate, then the workspace rate', () => {
    expect(effectiveRateCents(meta({ task: null, project: null, client: 3, workspace: 4 }))).toBe(3)
    expect(
      effectiveRateCents(meta({ task: null, project: null, client: null, workspace: 4 })),
    ).toBe(4)
  })

  it('is 0 when no level defines a rate', () => {
    expect(
      effectiveRateCents(meta({ task: null, project: null, client: null, workspace: null })),
    ).toBe(0)
  })

  it('treats an explicit 0 as a real rate, not as absent', () => {
    expect(effectiveRateCents(meta({ task: 0, project: 2, client: 3, workspace: 4 }))).toBe(0)
  })
})

describe('effectiveCurrency', () => {
  it('prefers the client currency and falls back to the workspace', () => {
    expect(effectiveCurrency(meta({ client: 3 }))).toBe('USD')
    expect(effectiveCurrency(meta({}))).toBe('EUR')
  })
})

// Whole-entry fixtures: rate and currency resolved from a fully populated
// `EntryMeta`. Amounts are out of scope here; this module only resolves the
// rate and currency they are computed from.
describe('rate and currency for a whole entry', () => {
  it('resolves the project rate over the client rate when both are set', () => {
    const entryMeta = {
      task: { hourlyRateCents: null } as Task,
      project: { hourlyRateCents: 9000 } as Project,
      client: { hourlyRateCents: 6000, currency: 'EUR' } as Client,
      workspace: { hourlyRateCents: null, currency: 'EUR' } as Workspace,
      tags: [],
      billable: true,
      identifier: null,
    } as EntryMeta
    expect(effectiveRateCents(entryMeta)).toBe(9000)
    expect(effectiveCurrency(entryMeta)).toBe('EUR')
  })

  it('still resolves the client rate on a non-billable task', () => {
    // Rate resolution ignores the billable flag; zeroing non-billable amounts
    // is done afterwards, in totals.ts.
    const entryMeta = {
      task: { hourlyRateCents: null } as Task,
      project: { hourlyRateCents: null } as Project,
      client: { hourlyRateCents: 6000, currency: 'EUR' } as Client,
      workspace: { hourlyRateCents: null, currency: 'EUR' } as Workspace,
      tags: [],
      billable: false,
      identifier: null,
    } as EntryMeta
    expect(effectiveRateCents(entryMeta)).toBe(6000)
  })

  it('falls back to the workspace rate and currency when there is no client', () => {
    const entryMeta = {
      task: { hourlyRateCents: null } as Task,
      project: { hourlyRateCents: null } as Project,
      client: null,
      workspace: { hourlyRateCents: 4500, currency: 'USD' } as Workspace,
      tags: [],
      billable: true,
      identifier: null,
    } as EntryMeta
    expect(effectiveRateCents(entryMeta)).toBe(4500)
    expect(effectiveCurrency(entryMeta)).toBe('USD')
  })
})
