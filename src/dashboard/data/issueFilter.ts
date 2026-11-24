import type { TimeEntry } from '@/domain/types'
import type { TaskLink } from '@/storage/Repository'

/**
 * The entries a widget's `hasIssue` filter keeps: with `true`, the time on
 * tasks linked to a Linear or GitHub issue; with `false`, the time on tasks
 * linked to none; without it, every entry.
 */
export function filterByIssue(
  entries: readonly TimeEntry[],
  links: ReadonlyMap<string, readonly TaskLink[]>,
  hasIssue: boolean | undefined,
): TimeEntry[] {
  if (hasIssue === undefined) return [...entries]
  return entries.filter((e) => (links.get(e.taskId)?.length ?? 0) > 0 === hasIssue)
}
