import type { DateRange, GroupDimension } from '@/domain/types'
import type { Amount, ReportGroup, ReportResult, ReportTotals } from '@/utils/report/types'
import type { Measure } from '../catalog/props'

const HOUR_MS = 3_600_000
const TIME_DIMENSIONS: ReadonlySet<GroupDimension> = new Set(['date', 'week', 'month'])

/**
 * The currency a money widget shows: the one with the most money in it. A
 * report spanning currencies never adds them up (`report/types.ts`); showing
 * the others is for later.
 */
export function mainCurrency(totals: ReportTotals): string | null {
  const top = [...totals.amounts].sort((a, b) => b.cents - a.cents)[0]
  return top?.currency ?? null
}

const centsIn = (amounts: Amount[], currency: string | null): number =>
  amounts.find((a) => a.currency === currency)?.cents ?? 0

/** One group's value, in the unit the chart draws: hours, money or a count. */
export function valueOf(
  group: Pick<ReportGroup, 'ms' | 'billableMs' | 'amounts' | 'entryCount'>,
  measure: Measure,
  currency: string | null,
): number {
  switch (measure) {
    case 'hours':
      return group.ms / HOUR_MS
    case 'billableHours':
      return group.billableMs / HOUR_MS
    case 'amount':
      return centsIn(group.amounts, currency) / 100
    case 'entries':
      return group.entryCount
  }
}

/** Every month key ("YYYY-MM") from the range's first to its last day. */
function monthsOf(range: DateRange): string[] {
  const out: string[] = []
  const from = new Date(range.from)
  const last = new Date(Date.parse(range.to) - 1)
  const cursor = new Date(from.getFullYear(), from.getMonth(), 1)
  while (cursor <= last) {
    out.push(`${cursor.getFullYear()}-${String(cursor.getMonth() + 1).padStart(2, '0')}`)
    cursor.setMonth(cursor.getMonth() + 1)
  }
  return out
}

export interface Series {
  key: string
  label: string
  color: string | null
  values: number[]
}

export interface ChartData {
  /** Axis categories (or pie slices), in display order. */
  categories: { key: string; label: string; color: string | null }[]
  series: Series[]
  currency: string | null
}

/**
 * The report as a chart reads it. A time dimension runs oldest first, with
 * empty months filled in; any other runs largest first, as the report does.
 */
export function toChartData(
  result: ReportResult,
  dimensions: readonly GroupDimension[],
  measure: Measure,
  range: DateRange,
): ChartData {
  const currency = measure === 'amount' ? mainCurrency(result.totals) : null
  let groups = result.groups
  if (TIME_DIMENSIONS.has(dimensions[0])) {
    groups = [...groups].sort((a, b) => a.key.localeCompare(b.key))
    if (dimensions[0] === 'month') {
      const byKey = new Map(groups.map((g) => [g.key, g]))
      const empty = { ms: 0, billableMs: 0, amounts: [], entryCount: 0, children: [] }
      groups = monthsOf(range).map(
        (key) => byKey.get(key) ?? { key, label: key, color: null, ...empty },
      )
    }
  }
  const categories = groups.map((g) => ({ key: g.key, label: g.label, color: g.color }))

  if (dimensions.length === 1) {
    const values = groups.map((g) => valueOf(g, measure, currency))
    return { categories, series: [{ key: 'total', label: '', color: null, values }], currency }
  }

  // second dimension: one series per inner group, in the order of their totals
  const inner = new Map<string, Series & { sum: number }>()
  groups.forEach((g, i) => {
    for (const child of g.children) {
      let s = inner.get(child.key)
      if (!s) {
        s = { key: child.key, label: child.label, color: child.color, values: [], sum: 0 }
        s.values = new Array(groups.length).fill(0)
        inner.set(child.key, s)
      }
      const v = valueOf(child, measure, currency)
      s.values[i] = v
      s.sum += v
    }
  })
  const series = [...inner.values()]
    .sort((a, b) => b.sum - a.sum)
    .map(({ key, label, color, values }) => ({ key, label, color, values }))
  return { categories, series, currency }
}
