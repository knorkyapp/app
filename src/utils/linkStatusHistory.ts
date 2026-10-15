import type { ChangeRecord } from '@/sync/api'
import type { IssueSource, IssueStatus } from '@/storage/Repository'

type StateLabel = (
  source: IssueSource,
  stateName: string | null,
  status: IssueStatus | null,
) => string | null

function asObject(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}

const text = (v: unknown): string | null => (typeof v === 'string' && v ? v : null)

/**
 * A link row's change log, as the task's: only the edits a status sync made,
 * each as one `status` change in words — the tracker's name where there is
 * one, else the category's. Its other columns (made once, when the task was
 * linked) say nothing the task's own history does not.
 */
export function linkStatusRecords(
  records: ChangeRecord[],
  source: IssueSource,
  label: StateLabel,
): ChangeRecord[] {
  const out: ChangeRecord[] = []
  for (const r of records) {
    const changed = asObject(r.changed)
    if (!('status' in changed) && !('status_name' in changed)) continue
    const previous = asObject(r.previous)
    const words = (row: Record<string, unknown>) =>
      label(source, text(row.status_name), text(row.status) as IssueStatus | null)
    const to = words(changed)
    if (to === null) continue
    out.push({
      ...r,
      changed: { status: to },
      // a link made with its state already known has no "before"
      previous: r.previous === null ? null : { status: words(previous) },
    })
  }
  return out
}
