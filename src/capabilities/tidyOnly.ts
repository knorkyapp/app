// The changes the server lets through on a read-only row, so an account over
// its plan can still tidy up (docs/capabilities.md, "Limits in practice").
// The repository writes only the fields that differ from the baseline, so
// those fields are what the server sees.

const TIDY_FIELDS: ReadonlySet<string> = new Set([
  'archived',
  'inDailyTotal',
  'deletedAt',
  'updatedAt',
])

/** Whether `next` differs from `baseline` only in fields a read-only row may still change. */
export function onlyTidies(next: object, baseline: object): boolean {
  const a = next as Record<string, unknown>
  const b = baseline as Record<string, unknown>
  const keys = new Set([...Object.keys(a), ...Object.keys(b)])
  return [...keys].every((key) => TIDY_FIELDS.has(key) || Object.is(a[key], b[key]))
}
