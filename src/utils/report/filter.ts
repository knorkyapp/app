import type { EntryQuery, TimeEntry } from '@/domain/types'
import type { MetaIndex } from './meta'

const has = (list: string[] | undefined, value: string | null | undefined): boolean =>
  !list || list.length === 0 || (value !== null && value !== undefined && list.includes(value))

/**
 * Apply an EntryQuery to an entry array.
 *
 * This function is the specification of what a query means. Adapters may narrow
 * ahead of it as an optimisation, but every result passes through here, so a
 * superset from an adapter is corrected and a subset is silently wrong.
 *
 * Entries whose task cannot be resolved are dropped here and counted separately
 * by buildReport — a billing report must not quietly lose rows.
 */
export function filterEntries(
  entries: TimeEntry[],
  query: EntryQuery,
  index: MetaIndex,
): TimeEntry[] {
  const text = (query.text ?? '').trim().toLowerCase()
  const includeArchived = query.includeArchived ?? false

  return entries.filter((entry) => {
    if (entry.endTime === null) return false // running: duration not yet banked
    if (entry.startTime < query.from || entry.startTime >= query.to) return false

    const meta = index.of(entry.taskId)
    if (!meta) return false

    if (!includeArchived && (meta.client?.archived || meta.project?.archived)) return false
    if (!has(query.workspaceIds, meta.workspace?.id)) return false
    if (!has(query.clientIds, meta.client?.id)) return false
    if (!has(query.projectIds, meta.project?.id)) return false
    if (!has(query.taskIds, meta.task.id)) return false

    if (query.tagIds && query.tagIds.length > 0) {
      const carried = new Set(meta.tags.map((t) => t.id))
      if (!query.tagIds.some((id) => carried.has(id))) return false
    }

    if (query.billable !== undefined && meta.billable !== query.billable) return false

    if (text) {
      const haystack = `${entry.note} ${meta.task.title}`.toLowerCase()
      if (!haystack.includes(text)) return false
    }

    return true
  })
}
