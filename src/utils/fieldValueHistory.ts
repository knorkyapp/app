import type { ChangeRecord } from '@/sync/api'
import { parseTaskFieldValue } from '@/domain/schemas'

/** One line of the change history, already in words. */
export interface HistoryLine {
  field: string
  from: string | null
  to: string
}

/** A change record that carries its line ready-made, not columns to read. */
export type LinedRecord = ChangeRecord & { line: HistoryLine }

function asObject(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}

/** A stored value (JSON text) as the text or option id it holds; null for none. */
function stored(raw: unknown): string | null {
  return typeof raw === 'string' ? parseTaskFieldValue(raw) : null
}

/**
 * A task field value row's change log, as the task's: one line per change,
 * named by the field and in words (`show` turns an option id into its label,
 * and null into the empty word). A cleared value's row is deleted, which here
 * reads as the value emptied, not as something deleted. Records that changed
 * no value, or that the server ignored, are left out.
 */
export function fieldValueRecords(
  records: ChangeRecord[],
  name: string,
  show: (value: string | null) => string,
): LinedRecord[] {
  return records.flatMap((r) => {
    if (r.status !== 'applied') return []
    const changed = asObject(r.changed)
    const previous = asObject(r.previous)
    const cleared = r.operation === 'DELETE'
    if (!cleared && !('value' in changed)) return []
    const before = r.previous === null ? null : show(stored(previous.value))
    const after = show(cleared ? null : stored(changed.value))
    if (before === after) return []
    return [{ ...r, operation: 'PATCH', line: { field: name, from: before, to: after } }]
  })
}
