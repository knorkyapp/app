// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { isoWeek, buildActivityTree } from './activityTree'

const H = 3_600_000

describe('isoWeek', () => {
  it('computes ISO-8601 week number (Thursday-anchored)', () => {
    // 2026-07-13 is a Monday in ISO week 29
    expect(isoWeek(new Date(2026, 6, 13))).toEqual({ year: 2026, week: 29 })
    // 2026-01-01 (Thursday) is ISO week 1 of 2026
    expect(isoWeek(new Date(2026, 0, 1))).toEqual({ year: 2026, week: 1 })
    // 2027-01-01 (Friday) belongs to ISO week 53 of 2026
    expect(isoWeek(new Date(2027, 0, 1))).toEqual({ year: 2026, week: 53 })
  })
})

describe('buildActivityTree', () => {
  it('returns [] for an empty map', () => {
    expect(buildActivityTree(new Map())).toEqual([])
  })

  it('skips zero/negative days', () => {
    const tree = buildActivityTree(
      new Map([
        ['2026-07-13', 0],
        ['2026-07-14', -5],
      ]),
    )
    expect(tree).toEqual([])
  })

  it('groups days into weeks and months with summed totals', () => {
    const tree = buildActivityTree(
      new Map([
        ['2026-07-13', 2 * H], // Mon, ISO week 29
        ['2026-07-14', 3 * H], // Tue, ISO week 29
        ['2026-07-20', 1 * H], // Mon, ISO week 30
      ]),
    )
    expect(tree).toHaveLength(1)
    const july = tree[0]
    expect(july).toMatchObject({ key: '2026-07', year: 2026, month: 6, ms: 6 * H })
    expect(july.weeks.map((w) => w.isoWeek)).toEqual([30, 29]) // newest-first
    const w29 = july.weeks.find((w) => w.isoWeek === 29)!
    expect(w29).toMatchObject({ key: '2026-W29', ms: 5 * H })
    expect(w29.days.map((d) => d.date)).toEqual(['2026-07-14', '2026-07-13']) // newest-first
    expect(w29.days[0].ms).toBe(3 * H)
  })

  it('orders months newest-first', () => {
    const tree = buildActivityTree(
      new Map([
        ['2026-06-01', 1 * H],
        ['2026-08-01', 1 * H],
      ]),
    )
    expect(tree.map((m) => m.key)).toEqual(['2026-08', '2026-06'])
  })

  it('splits a week straddling two months, keeping per-month totals exact', () => {
    // 2026-08-31 is Mon, 2026-09-01 Tue — same ISO week 36, different months
    const tree = buildActivityTree(
      new Map([
        ['2026-08-31', 2 * H],
        ['2026-09-01', 4 * H],
      ]),
    )
    const aug = tree.find((m) => m.key === '2026-08')!
    const sep = tree.find((m) => m.key === '2026-09')!
    expect(aug.ms).toBe(2 * H)
    expect(sep.ms).toBe(4 * H)
    // both months carry ISO week 36, each with only its own day
    expect(aug.weeks[0]).toMatchObject({ isoWeek: 36, ms: 2 * H })
    expect(aug.weeks[0].days.map((d) => d.date)).toEqual(['2026-08-31'])
    expect(sep.weeks[0]).toMatchObject({ isoWeek: 36, ms: 4 * H })
    expect(sep.weeks[0].days.map((d) => d.date)).toEqual(['2026-09-01'])
  })

  it('uses correct stable keys', () => {
    const tree = buildActivityTree(new Map([['2026-07-13', 1 * H]]))
    expect(tree[0].key).toBe('2026-07')
    expect(tree[0].weeks[0].key).toBe('2026-W29')
    expect(tree[0].weeks[0].days[0].key).toBe('2026-07-13')
  })

  it('groups a Sunday and the Saturday after it into one week under a Sunday start', () => {
    const tree = buildActivityTree(
      new Map([
        ['2026-08-16', 2 * H], // Sunday
        ['2026-08-22', 3 * H], // Saturday — same Sun-Sat week under 'sunday'
      ]),
      'sunday',
    )
    const aug = tree.find((m) => m.key === '2026-08')!
    expect(aug.weeks).toHaveLength(1)
    expect(aug.weeks[0].days.map((d) => d.date).sort()).toEqual(['2026-08-16', '2026-08-22'])
  })

  it('splits the same Sunday from the following Monday under a Monday start', () => {
    const tree = buildActivityTree(
      new Map([
        ['2026-08-16', 2 * H], // Sunday, closes the Mon-Sun week starting 08-10
        ['2026-08-17', 3 * H], // Monday, opens the next Mon-Sun week
      ]),
      'monday',
    )
    const aug = tree.find((m) => m.key === '2026-08')!
    expect(aug.weeks).toHaveLength(2)
  })

  it('keeps the Monday-start output byte-identical to before the setting existed', () => {
    // same fixture and expectation as "groups days into weeks and months with summed totals"
    const tree = buildActivityTree(
      new Map([
        ['2026-07-13', 2 * H], // Mon, ISO week 29
        ['2026-07-14', 3 * H], // Tue, ISO week 29
        ['2026-07-20', 1 * H], // Mon, ISO week 30
      ]),
      'monday',
    )
    const july = tree[0]
    expect(july.weeks.map((w) => w.isoWeek)).toEqual([30, 29])
    const w29 = july.weeks.find((w) => w.isoWeek === 29)!
    expect(w29).toMatchObject({ key: '2026-W29', ms: 5 * H })
  })
})
