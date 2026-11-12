// @vitest-environment node
import { describe, it, expect } from 'vitest'
import {
  breakEditSchema,
  newWorkspaceSchema,
  newClientSchema,
  newProjectSchema,
  newTaskSchema,
  entryEditSchema,
  newTagSchema,
  entryQuerySchema,
  groupDimensionSchema,
  newSavedViewSchema,
  savedViewGroupBySchema,
} from './schemas'
import { APP_NAME } from '@/config/app'

describe('newWorkspaceSchema', () => {
  it('accepts a valid workspace and defaults currency, sortOrder, organizationId', () => {
    const parsed = newWorkspaceSchema.parse({ name: 'Acme', color: '#ff0000' })
    expect(parsed.currency).toBe('EUR')
    expect(parsed.sortOrder).toBe(0)
    expect(parsed.organizationId).toBeNull()
    expect(parsed.hourlyRateCents).toBeNull()
    expect(parsed.icon).toBe('')
  })

  it('rejects an empty name', () => {
    expect(() => newWorkspaceSchema.parse({ name: '', color: '#fff' })).toThrow()
  })

  it('rejects a missing color', () => {
    expect(() => newWorkspaceSchema.parse({ name: 'Acme' })).toThrow()
  })

  it('rejects a non-hex color', () => {
    expect(() => newWorkspaceSchema.parse({ name: 'Acme', color: 'red' })).toThrow()
  })
})

describe('newClientSchema', () => {
  it('accepts a valid client and defaults currency to EUR', () => {
    const parsed = newClientSchema.parse({ workspaceId: 'w1', name: 'Acme', color: '#ff0000' })
    expect(parsed.currency).toBe('EUR')
    expect(parsed.hourlyRateCents).toBeNull()
  })

  it('rejects a missing workspaceId', () => {
    expect(() => newClientSchema.parse({ name: 'Acme', color: '#ff0000' })).toThrow()
  })

  it('rejects an empty name', () => {
    expect(() => newClientSchema.parse({ workspaceId: 'w1', name: '', color: '#fff' })).toThrow()
  })

  it('rejects a non-hex color', () => {
    expect(() => newClientSchema.parse({ workspaceId: 'w1', name: 'Acme', color: 'red' })).toThrow()
  })

  it('rejects a negative rate', () => {
    expect(() =>
      newClientSchema.parse({
        workspaceId: 'w1',
        name: 'Acme',
        color: '#fff',
        hourlyRateCents: -1,
      }),
    ).toThrow()
  })

  it('defaults the goal list to empty when omitted', () => {
    const parsed = newClientSchema.parse({ workspaceId: 'w1', name: 'Acme', color: '#ff0000' })
    expect(parsed.goals).toEqual([])
  })

  it('accepts a list of goals of any length', () => {
    const parsed = newClientSchema.parse({
      workspaceId: 'w1',
      name: 'Acme',
      color: '#ff0000',
      goals: [
        { label: 'Minimum', minutes: 3600 },
        { label: '', minutes: 4800 },
        { label: 'Stretch', minutes: 6000 },
      ],
    })
    expect(parsed.goals).toHaveLength(3)
    expect(parsed.goals[1].label).toBe('')
    expect(parsed.goals[2].minutes).toBe(6000)
  })

  it('rejects a goal of zero or negative minutes', () => {
    const bad = (minutes: number) => () =>
      newClientSchema.parse({
        workspaceId: 'w1',
        name: 'Acme',
        color: '#ff0000',
        goals: [{ minutes }],
      })
    expect(bad(0)).toThrow()
    expect(bad(-60)).toThrow()
  })
})

describe('newProjectSchema', () => {
  it('defaults clientId and rate to null', () => {
    const parsed = newProjectSchema.parse({ workspaceId: 'w1', name: 'Website', color: '#00ff00' })
    expect(parsed.clientId).toBeNull()
    expect(parsed.hourlyRateCents).toBeNull()
  })

  it('rejects a missing workspaceId', () => {
    expect(() => newProjectSchema.parse({ name: 'Website', color: '#00ff00' })).toThrow()
  })
})

describe('newTaskSchema', () => {
  it('defaults billable to true and notes to empty', () => {
    const parsed = newTaskSchema.parse({ projectId: 'p1', title: 'Build' })
    expect(parsed.billable).toBe(true)
    expect(parsed.notes).toBe('')
  })

  it('rejects an empty title', () => {
    expect(() => newTaskSchema.parse({ projectId: 'p1', title: '' })).toThrow()
  })
})

describe('entryEditSchema', () => {
  it('rejects when endTime is before startTime', () => {
    expect(() =>
      entryEditSchema.parse({
        startTime: '2026-06-04T10:00:00.000Z',
        endTime: '2026-06-04T09:00:00.000Z',
        note: '',
      }),
    ).toThrow()
  })

  it('accepts a null endTime (running entry)', () => {
    const parsed = entryEditSchema.parse({
      startTime: '2026-06-04T10:00:00.000Z',
      endTime: null,
      note: 'work',
    })
    expect(parsed.endTime).toBeNull()
  })
})

describe('newTagSchema', () => {
  it('accepts a minimal tag and trims the name', () => {
    const parsed = newTagSchema.parse({ workspaceId: 'w1', name: '  urgent ', color: '#ff0000' })
    expect(parsed).toEqual({ workspaceId: 'w1', name: 'urgent', color: '#ff0000' })
  })

  it('rejects an empty name and a non-hex colour', () => {
    expect(() => newTagSchema.parse({ workspaceId: 'w1', name: '  ', color: '#ff0000' })).toThrow()
    expect(() => newTagSchema.parse({ workspaceId: 'w1', name: 'x', color: 'red' })).toThrow()
  })
})

describe('entryQuerySchema', () => {
  it('defaults the optional fields so a bare range is a valid query', () => {
    const parsed = entryQuerySchema.parse({
      from: '2026-08-01T00:00:00.000Z',
      to: '2026-09-01T00:00:00.000Z',
    })
    expect(parsed.clientIds).toEqual([])
    expect(parsed.tagIds).toEqual([])
    expect(parsed.billable).toBeUndefined()
    expect(parsed.text).toBe('')
    expect(parsed.includeArchived).toBe(false)
  })

  it('rejects a range whose end is not after its start', () => {
    expect(() =>
      entryQuerySchema.parse({
        from: '2026-09-01T00:00:00.000Z',
        to: '2026-08-01T00:00:00.000Z',
      }),
    ).toThrow()
  })

  it('keeps query fields it does not know about', () => {
    const fromANewerApp = {
      // full instants: `isoDateTime` is `z.string().datetime()`, so '2026-09-01'
      // is rejected and the test would throw a ZodError whether or not unknown
      // keys survive.
      from: '2026-09-01T00:00:00.000Z',
      to: '2026-10-01T00:00:00.000Z',
      // a filter a future version added; this app has never heard of it
      invoiceState: 'unbilled',
    }

    const parsed = entryQuerySchema.parse(fromANewerApp)

    expect(parsed).toMatchObject({
      from: '2026-09-01T00:00:00.000Z',
      to: '2026-10-01T00:00:00.000Z',
    })
    expect((parsed as Record<string, unknown>).invoiceState).toBe('unbilled')
  })
})

describe('groupDimensionSchema', () => {
  it('accepts every known dimension and rejects anything else', () => {
    for (const d of ['client', 'project', 'task', 'tag', 'date', 'week', 'month'])
      expect(groupDimensionSchema.parse(d)).toBe(d)
    expect(() => groupDimensionSchema.parse('member')).toThrow()
  })
})

describe('savedViewGroupBySchema', () => {
  it('accepts one or two dimensions and rejects three', () => {
    expect(savedViewGroupBySchema.parse(['client'])).toEqual(['client'])
    expect(savedViewGroupBySchema.parse(['client', 'task'])).toEqual(['client', 'task'])
    expect(() => savedViewGroupBySchema.parse(['client', 'task', 'date'])).toThrow()
    expect(() => savedViewGroupBySchema.parse([])).toThrow()
  })
})

describe('newSavedViewSchema', () => {
  it('accepts a complete view', () => {
    const parsed = newSavedViewSchema.parse({
      workspaceId: 'w1',
      name: ' August retainer ',
      query: { from: '2026-08-01T00:00:00.000Z', to: '2026-09-01T00:00:00.000Z' },
      groupBy: ['client', 'task'],
      mode: 'detailed',
    })
    expect(parsed.name).toBe('August retainer')
    expect(parsed.groupBy).toEqual(['client', 'task'])
    expect(parsed.mode).toBe('detailed')
  })

  // Required rather than defaulted: a view is opened from surfaces that have
  // no report on screen to inherit a mode from, so a missing one is a caller
  // bug, not something to paper over with 'overview'.
  it('rejects a view with no mode, or an unknown one', () => {
    const base = {
      workspaceId: 'w1',
      name: 'August retainer',
      query: { from: '2026-08-01T00:00:00.000Z', to: '2026-09-01T00:00:00.000Z' },
      groupBy: ['client'],
    }
    expect(() => newSavedViewSchema.parse(base)).toThrow()
    expect(() => newSavedViewSchema.parse({ ...base, mode: 'weekly' })).toThrow()
  })
})

describe('newClientSchema tax fields', () => {
  const base = { workspaceId: 'w1', name: 'Acme', color: '#3257e8' }

  it('defaults to a net German client with no Lexware contact', () => {
    const v = newClientSchema.parse(base)
    expect(v.lexwareContactId).toBeNull()
    expect(v.taxType).toBe('net')
    expect(v.taxRatePercentage).toBe(19)
  })

  it('accepts the three supported tax types', () => {
    for (const taxType of ['net', 'gross', 'vatfree'] as const) {
      expect(newClientSchema.parse({ ...base, taxType }).taxType).toBe(taxType)
    }
  })

  it(`rejects a tax type ${APP_NAME} does not offer`, () => {
    expect(() => newClientSchema.parse({ ...base, taxType: 'intraCommunitySupply' })).toThrow()
  })

  it('rejects a tax rate outside 0..100', () => {
    expect(() => newClientSchema.parse({ ...base, taxRatePercentage: -1 })).toThrow()
    expect(() => newClientSchema.parse({ ...base, taxRatePercentage: 101 })).toThrow()
  })

  it('rejects an empty contact id rather than storing a blank one', () => {
    expect(() => newClientSchema.parse({ ...base, lexwareContactId: '' })).toThrow()
  })
})

describe('breakEditSchema', () => {
  const start = '2026-10-09T12:00:00.000Z'

  it('accepts a finished break and a running one', () => {
    const end = '2026-10-09T12:30:00.000Z'
    expect(breakEditSchema.parse({ startTime: start, endTime: end, note: '' }).endTime).toBe(end)
    expect(breakEditSchema.parse({ startTime: start, endTime: null }).note).toBe('')
  })

  it('refuses an end that is not after the start', () => {
    expect(() => breakEditSchema.parse({ startTime: start, endTime: start, note: '' })).toThrow(
      'endTime must be after startTime',
    )
  })

  it('refuses a time that is not ISO-8601 UTC', () => {
    expect(() => breakEditSchema.parse({ startTime: '12:00', endTime: null, note: '' })).toThrow()
  })
})
