// @vitest-environment node
import { describe, expect, it } from 'vitest'
import type { ReportGroup, ReportResult } from '@/utils/report/types'
import { toChartData } from './series'

const H = 3_600_000
const group = (
  key: string,
  ms: number,
  eur: number,
  children: ReportGroup[] = [],
): ReportGroup => ({
  key,
  label: key,
  color: null,
  ms,
  billableMs: ms,
  amounts: [{ currency: 'EUR', cents: eur }],
  entryCount: 1,
  children,
})
const result = (groups: ReportGroup[]): ReportResult => ({
  groups,
  totals: { ms: 0, billableMs: 0, amounts: [{ currency: 'EUR', cents: 1 }], entryCount: 0 },
  unresolvedCount: 0,
})
const range = { from: new Date(2026, 0, 1).toISOString(), to: new Date(2026, 3, 1).toISOString() }

describe('toChartData', () => {
  it('runs months oldest first and fills the empty ones', () => {
    const data = toChartData(
      result([group('2026-03', 2 * H, 300), group('2026-01', H, 100)]),
      ['month'],
      'hours',
      range,
    )
    expect(data.categories.map((c) => c.key)).toEqual(['2026-01', '2026-02', '2026-03'])
    expect(data.series[0].values).toEqual([1, 0, 2])
  })

  it('makes one series per inner group, largest first, in money', () => {
    const data = toChartData(
      result([
        group('2026-01', H, 0, [group('a', H, 100), group('b', H, 500)]),
        group('2026-02', H, 0, [group('a', H, 200)]),
      ]),
      ['month', 'client'],
      'amount',
      range,
    )
    expect(data.currency).toBe('EUR')
    expect(data.series.map((s) => [s.key, s.values])).toEqual([
      ['b', [5, 0, 0]],
      ['a', [1, 2, 0]],
    ])
  })
})
