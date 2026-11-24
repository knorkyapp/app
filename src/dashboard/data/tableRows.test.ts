// @vitest-environment node
import { describe, expect, it } from 'vitest'
import type { ReportGroup, ReportResult } from '@/utils/report/types'
import { toTableData } from './tableRows'

const H = 3_600_000
const group = (key: string, hours: number, euros = 0): ReportGroup => ({
  key,
  label: key.toUpperCase(),
  color: null,
  ms: hours * H,
  billableMs: hours * H,
  amounts: euros ? [{ currency: 'EUR', cents: euros * 100 }] : [],
  entryCount: 1,
  children: [],
})
const result = (groups: ReportGroup[]): ReportResult => ({
  groups,
  totals: {
    ms: groups.reduce((n, g) => n + g.ms, 0),
    billableMs: groups.reduce((n, g) => n + g.billableMs, 0),
    amounts: [
      { currency: 'EUR', cents: groups.reduce((n, g) => n + (g.amounts[0]?.cents ?? 0), 0) },
    ],
    entryCount: groups.length,
  },
  unresolvedCount: 0,
})

describe('a table widget’s rows', () => {
  it('lists the largest first, up to the limit, and counts the rest', () => {
    const data = toTableData(
      result([group('a', 1), group('b', 5), group('c', 3)]),
      'task',
      'hours',
      2,
    )
    expect(data.rows.map((r) => [r.key, r.value])).toEqual([
      ['b', 5],
      ['c', 3],
    ])
    expect(data.more).toBe(1)
    expect(data.total).toBe(9)
  })

  it('ranks by the measure asked for, money here', () => {
    const data = toTableData(
      result([group('long', 9, 100), group('paid', 2, 500)]),
      'client',
      'amount',
      10,
    )
    expect(data.rows.map((r) => r.key)).toEqual(['paid', 'long'])
    expect(data.currency).toBe('EUR')
  })

  it('leaves out rows worth nothing', () => {
    const data = toTableData(result([group('a', 2), group('b', 0)]), 'task', 'hours', 10)
    expect(data.rows.map((r) => r.key)).toEqual(['a'])
    expect(data.more).toBe(0)
  })

  it('runs a time dimension oldest first', () => {
    const data = toTableData(
      result([group('2026-11', 1), group('2026-09', 4), group('2026-10', 2)]),
      'month',
      'hours',
      10,
    )
    expect(data.rows.map((r) => r.key)).toEqual(['2026-09', '2026-10', '2026-11'])
  })
})
