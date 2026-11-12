// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { queryFromRoute, routeQueryFrom, presetRange, REPORT_QUERY_KEYS } from './useReportQuery'
import { localDateKey } from '@/utils/contributions'

const now = new Date('2026-08-12T09:00:00.000Z')

describe('presetRange', () => {
  it('builds an exclusive-end month range around now', () => {
    const range = presetRange('thisMonth', now)
    expect(localDateKey(new Date(range.from))).toBe('2026-08-01')
    expect(localDateKey(new Date(range.to))).toBe('2026-09-01')
  })

  it('builds last-7-days ending tomorrow so today is included', () => {
    const range = presetRange('last7Days', now)
    expect(localDateKey(new Date(range.from))).toBe('2026-08-06')
    expect(localDateKey(new Date(range.to))).toBe('2026-08-13')
  })

  it('starts this-week on the preceding Monday when now is a Sunday', () => {
    // 2026-08-09 is a Sunday. The week it ends must start on the Monday
    // before it (2026-08-03), not roll forward to the next Monday — this is
    // exactly the case `(getDay() + 6) % 7` exists for.
    const sunday = new Date('2026-08-09T09:00:00.000Z')
    const range = presetRange('thisWeek', sunday)
    expect(localDateKey(new Date(range.from))).toBe('2026-08-03')
    expect(localDateKey(new Date(range.to))).toBe('2026-08-10')
  })

  it('starts this-week on the same day when now is already a Monday', () => {
    const monday = new Date('2026-08-10T09:00:00.000Z')
    const range = presetRange('thisWeek', monday)
    expect(localDateKey(new Date(range.from))).toBe('2026-08-10')
    expect(localDateKey(new Date(range.to))).toBe('2026-08-17')
  })

  it('spans exactly 7 local days for this-week, to exclusive', () => {
    const range = presetRange('thisWeek', now)
    const days = Math.round((Date.parse(range.to) - Date.parse(range.from)) / 86_400_000)
    expect(days).toBe(7)
  })

  it('thisWeek starts on Sunday when asked to', () => {
    const wed = new Date(2026, 8, 23, 12, 0) // Wednesday
    const range = presetRange('thisWeek', wed, 'sunday')
    expect(range.from).toBe(new Date(2026, 8, 20).toISOString())
    expect(range.to).toBe(new Date(2026, 8, 27).toISOString())
  })
})

describe('queryFromRoute', () => {
  it('falls back to this month when the route carries nothing', () => {
    const { query, dimensions, mode } = queryFromRoute({}, now)
    expect(localDateKey(new Date(query.from))).toBe('2026-08-01')
    expect(dimensions).toEqual(['client'])
    expect(mode).toBe('overview')
  })

  it('falls back to this month when the range is malformed rather than throwing', () => {
    const { query } = queryFromRoute({ from: 'not-a-date', to: 'also-not' }, now)
    expect(localDateKey(new Date(query.from))).toBe('2026-08-01')
  })

  it('falls back when from is not before to', () => {
    const { query } = queryFromRoute(
      { from: '2026-09-01T00:00:00.000Z', to: '2026-08-01T00:00:00.000Z' },
      now,
    )
    expect(localDateKey(new Date(query.from))).toBe('2026-08-01')
  })

  it('reads filters, grouping and mode out of the route', () => {
    const { query, dimensions, mode } = queryFromRoute(
      {
        from: '2026-07-01T00:00:00.000Z',
        to: '2026-08-01T00:00:00.000Z',
        clients: 'c1,c2',
        tags: 'g1',
        billable: 'true',
        text: 'parser',
        group: 'client,task',
        mode: 'detailed',
      },
      now,
    )
    expect(query.clientIds).toEqual(['c1', 'c2'])
    expect(query.tagIds).toEqual(['g1'])
    expect(query.billable).toBe(true)
    expect(query.text).toBe('parser')
    expect(dimensions).toEqual(['client', 'task'])
    expect(mode).toBe('detailed')
  })

  it('ignores an unknown grouping dimension instead of rendering nothing', () => {
    const { dimensions } = queryFromRoute({ group: 'client,bogus' }, now)
    expect(dimensions).toEqual(['client'])
  })
})

describe('routeQueryFrom', () => {
  it('round-trips through queryFromRoute', () => {
    const original = queryFromRoute(
      {
        from: '2026-07-01T00:00:00.000Z',
        to: '2026-08-01T00:00:00.000Z',
        clients: 'c1',
        group: 'project,date',
      },
      now,
    )
    const round = queryFromRoute(
      routeQueryFrom(original.query, original.dimensions, original.mode),
      now,
    )
    expect(round.query).toEqual(original.query)
    expect(round.dimensions).toEqual(original.dimensions)
  })

  it('round-trips every field, including billable: false distinct from omitted', () => {
    const original = queryFromRoute(
      {
        from: '2026-07-01T00:00:00.000Z',
        to: '2026-08-01T00:00:00.000Z',
        workspaces: 'w1,w2',
        clients: 'c1',
        projects: 'p1,p2',
        tasks: 't1',
        tags: 'g1,g2',
        billable: 'false',
        text: 'parser',
        archived: 'true',
        group: 'project,date',
        mode: 'detailed',
      },
      now,
    )
    expect(original.query.billable).toBe(false)

    const route = routeQueryFrom(original.query, original.dimensions, original.mode)
    // pins the encode step directly: a bug conflating false with undefined
    // would omit this key rather than write the literal string.
    expect(route.billable).toBe('false')

    const round = queryFromRoute(route, now)
    expect(round.query).toEqual(original.query)
    expect(round.query.billable).toBe(false)
    expect(round.dimensions).toEqual(original.dimensions)
    expect(round.mode).toBe('detailed')
  })

  it('omits empty filters so a default URL stays short', () => {
    const { query, dimensions } = queryFromRoute({}, now)
    const route = routeQueryFrom(query, dimensions, 'overview')
    expect(route.clients).toBeUndefined()
    expect(route.text).toBeUndefined()
  })
})

describe('REPORT_QUERY_KEYS', () => {
  // apply() clears exactly these before merging the new state in, so a key
  // routeQueryFrom can emit but the list forgets would never be cleared —
  // dropping that filter in the UI would leave it stuck in the URL.
  it('covers every key routeQueryFrom can emit', () => {
    const everything = queryFromRoute(
      {
        from: '2026-07-01T00:00:00.000Z',
        to: '2026-08-01T00:00:00.000Z',
        workspaces: 'w1',
        clients: 'c1',
        projects: 'p1',
        tasks: 't1',
        tags: 'g1',
        billable: 'false',
        text: 'parser',
        archived: 'true',
        group: 'project,date',
        mode: 'detailed',
      },
      now,
    )
    const emitted = Object.keys(
      routeQueryFrom(everything.query, everything.dimensions, everything.mode),
    )
    expect(emitted.length).toBeGreaterThan(0)
    for (const key of emitted) expect(REPORT_QUERY_KEYS).toContain(key)
  })
})
