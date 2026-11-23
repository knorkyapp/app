import type { GroupDimension } from '@/domain/types'
import type { ReportResult } from '@/utils/report/types'
import type { Measure } from '../catalog/props'
import { mainCurrency, valueOf } from './series'

const TIME_DIMENSIONS: ReadonlySet<GroupDimension> = new Set(['date', 'week', 'month'])

export interface TableRow {
  key: string
  label: string
  color: string | null
  value: number
}

export interface TableData {
  rows: TableRow[]
  /** The measure over every row, the ones past the limit included. */
  total: number
  /** Rows past the limit, left out. */
  more: number
  currency: string | null
}

/**
 * The report's top level as a ranked list: largest first by the measure, a
 * time dimension oldest first; rows worth nothing are left out, then the
 * first `limit` kept.
 */
export function toTableData(
  result: ReportResult,
  dimension: GroupDimension,
  measure: Measure,
  limit: number,
): TableData {
  const currency = measure === 'amount' ? mainCurrency(result.totals) : null
  const all = result.groups
    .map((g) => ({
      key: g.key,
      label: g.label,
      color: g.color,
      value: valueOf(g, measure, currency),
    }))
    .filter((row) => row.value > 0)
  const sorted = TIME_DIMENSIONS.has(dimension)
    ? all.sort((a, b) => a.key.localeCompare(b.key))
    : all.sort((a, b) => b.value - a.value || a.label.localeCompare(b.label))
  return {
    rows: sorted.slice(0, limit),
    total: valueOf(result.totals, measure, currency),
    more: Math.max(0, sorted.length - limit),
    currency,
  }
}
