import type { GroupDimension, TimeEntry } from '@/domain/types'
import type { WeekStart } from '@/utils/formatLocale'
import { bucketsFor } from './group'
import type { MetaIndex } from './meta'

// Two reasons a report's rows can sum to more than its total. The report says
// so under the table, but only when the reason can actually apply to the
// entries on screen. `kept` is the filtered set the rows were built from.

/**
 * Grouping by tag fans an entry out across every tag its task carries, so the
 * rows can sum to more than the total: the tag dimension is active AND some
 * task in the set carries more than one tag.
 */
export function tagsFanOut(
  kept: TimeEntry[],
  index: MetaIndex,
  dimensions: GroupDimension[],
): boolean {
  if (!dimensions.includes('tag')) return false
  return kept.some((e) => (index.of(e.taskId)?.tags.length ?? 0) > 1)
}

const TEMPORAL_DIMENSIONS = ['date', 'week', 'month'] as const

/**
 * Money is rounded once per group and once more for the totals row (see the
 * comment on accumulate() in totals.ts), so when one task's entries are split
 * across groups the amounts can sum to more than the total. Only a temporal
 * dimension (date/week/month) splits a task like that: client, project and
 * task each put all of a task's entries in one bucket.
 */
export function taskSpansGroups(
  kept: TimeEntry[],
  index: MetaIndex,
  dimensions: GroupDimension[],
  weekStart: WeekStart,
): boolean {
  const temporal = dimensions.filter((d): d is (typeof TEMPORAL_DIMENSIONS)[number] =>
    (TEMPORAL_DIMENSIONS as readonly GroupDimension[]).includes(d),
  )
  return temporal.some((dim) => {
    const firstBucketOf = new Map<string, string>() // taskId -> first bucket key seen
    for (const entry of kept) {
      const meta = index.of(entry.taskId)
      if (!meta) continue
      const key = bucketsFor(entry, meta, dim, weekStart)[0].key
      const prior = firstBucketOf.get(entry.taskId)
      if (prior !== undefined && prior !== key) return true
      firstBucketOf.set(entry.taskId, key)
    }
    return false
  })
}
