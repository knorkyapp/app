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
 *
 * Every device with the client open reads the same change and stores it, so
 * the log can hold one change several times over: shown once.
 */
export function linkStatusRecords(
  records: ChangeRecord[],
  source: IssueSource,
  label: StateLabel,
): ChangeRecord[] {
  const out: ChangeRecord[] = []
  let last: string | null = null
  // oldest first, so the change kept is the one that happened first
  for (const r of [...records].sort((a, b) => a.seq - b.seq)) {
    const changed = asObject(r.changed)
    if (!('status' in changed) && !('status_name' in changed)) continue
    const previous = asObject(r.previous)
    const words = (row: Record<string, unknown>) =>
      label(source, text(row.status_name), text(row.status) as IssueStatus | null)
    const to = words(changed)
    if (to === null) continue
    // a link made with its state already known has no "before"
    const from = r.previous === null ? null : words(previous)
    // another device storing the change already made: the server logs the
    // row as it then was, so before and after read the same
    if (from === to) continue
    const key = JSON.stringify([from, to])
    // the same step again, with nothing in between, is another device's copy
    if (key === last) continue
    last = key
    out.push({
      ...r,
      changed: { status: to },
      previous: r.previous === null ? null : { status: from },
    })
  }
  return out.reverse()
}
