import type { GroupDimension, TimeEntry } from '@/domain/types'
import { localDateKey } from '@/utils/contributions'
import type { WeekStart } from '@/utils/formatLocale'
import { startOfWeek } from '@/utils/week'
import type { EntryMeta } from './types'

export interface Bucket {
  key: string
  label: string
  color: string | null
}

/** Sentinel keys. The UI translates these; the engine never renders text. */
export const NO_GROUP = 'none'
export const UNTAGGED = 'untagged'

/** First day of the entry's local week, as a YYYY-MM-DD key. */
function weekKey(startIso: string, weekStart: WeekStart): string {
  return localDateKey(startOfWeek(new Date(startIso), weekStart))
}

/**
 * Which groups an entry belongs to at one level.
 *
 * Every dimension except `tag` partitions: exactly one bucket per entry. A task
 * may carry several tags, so `tag` fans out — an entry appears under each of
 * its tags, and group subtotals may therefore sum to MORE than the report
 * total. buildReport computes totals from the deduplicated entry set for
 * exactly this reason; never sum the groups.
 */
export function bucketsFor(
  entry: TimeEntry,
  meta: EntryMeta,
  dimension: GroupDimension,
  weekStart: WeekStart = 'monday',
): Bucket[] {
  switch (dimension) {
    case 'client':
      return meta.client
        ? [{ key: meta.client.id, label: meta.client.name, color: meta.client.color }]
        : [{ key: NO_GROUP, label: NO_GROUP, color: null }]
    case 'project':
      return meta.project
        ? [{ key: meta.project.id, label: meta.project.name, color: meta.project.color }]
        : [{ key: NO_GROUP, label: NO_GROUP, color: null }]
    case 'task':
      return [{ key: meta.task.id, label: meta.task.title, color: null }]
    case 'tag':
      return meta.tags.length > 0
        ? meta.tags.map((t) => ({ key: t.id, label: t.name, color: t.color }))
        : [{ key: UNTAGGED, label: UNTAGGED, color: null }]
    case 'date': {
      const key = localDateKey(new Date(entry.startTime))
      return [{ key, label: key, color: null }]
    }
    case 'week': {
      const key = weekKey(entry.startTime, weekStart)
      return [{ key, label: key, color: null }]
    }
    case 'month': {
      const key = localDateKey(new Date(entry.startTime)).slice(0, 7)
      return [{ key, label: key, color: null }]
    }
  }
}
