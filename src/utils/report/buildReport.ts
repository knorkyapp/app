import type { EntryQuery, GroupDimension, TimeEntry } from '@/domain/types'
import type { WeekStart } from '@/utils/formatLocale'
import { filterEntries } from './filter'
import { bucketsFor, type Bucket } from './group'
import type { MetaIndex } from './meta'
import { accumulate } from './totals'
import type { ReportGroup, ReportResult } from './types'

export interface BuildReportInput {
  entries: TimeEntry[]
  query: EntryQuery
  /** One or two dimensions; the second nests inside the first. */
  dimensions: GroupDimension[]
  index: MetaIndex
  weekStart?: WeekStart
}

/** Bucket a set of entries one level deep, preserving bucket identity. */
function level(
  entries: TimeEntry[],
  dimension: GroupDimension,
  index: MetaIndex,
  weekStart: WeekStart,
): Map<string, { bucket: Bucket; entries: TimeEntry[] }> {
  const out = new Map<string, { bucket: Bucket; entries: TimeEntry[] }>()
  for (const entry of entries) {
    const meta = index.of(entry.taskId)
    if (!meta) continue
    for (const bucket of bucketsFor(entry, meta, dimension, weekStart)) {
      const existing = out.get(bucket.key)
      if (existing) existing.entries.push(entry)
      else out.set(bucket.key, { bucket, entries: [entry] })
    }
  }
  return out
}

const byTimeDesc = (a: ReportGroup, b: ReportGroup): number =>
  b.ms - a.ms || a.label.localeCompare(b.label)

/**
 * Filter, group and total a set of entries.
 *
 * Totals come from the deduplicated filtered set, never from summing the
 * groups: grouping by tag fans one entry out across every tag its task carries,
 * so the group subtotals legitimately exceed the total.
 */
export function buildReport({
  entries,
  query,
  dimensions,
  index,
  weekStart = 'monday',
}: BuildReportInput): ReportResult {
  const kept = filterEntries(entries, query, index)

  // an entry in range whose task is gone was dropped by the filter; surface it
  const unresolvedCount = entries.filter(
    (e) =>
      e.endTime !== null &&
      e.startTime >= query.from &&
      e.startTime < query.to &&
      !index.of(e.taskId),
  ).length

  const [first, second] = dimensions
  const groups: ReportGroup[] = []

  for (const { bucket, entries: outer } of level(kept, first, index, weekStart).values()) {
    const children = second
      ? [...level(outer, second, index, weekStart).values()]
          .map(({ bucket: inner, entries: innerEntries }) => ({
            ...inner,
            ...accumulate(innerEntries, index),
            children: [],
          }))
          .sort(byTimeDesc)
      : []
    groups.push({ ...bucket, ...accumulate(outer, index), children })
  }

  return {
    groups: groups.sort(byTimeDesc),
    totals: accumulate(kept, index),
    unresolvedCount,
  }
}
