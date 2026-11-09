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
  return [...keys].every((key) => TIDY_FIELDS.has(key) || sameField(key, a[key], b[key]))
}

interface GoalLike {
  id?: string
  label: string
  minutes: number
}

/**
 * Whether a field holds the same value on both sides. A save hands in fresh
 * arrays and objects, so they are compared by value. Goals are compared as the
 * repository compares them: by id, label and minutes, in any order; a goal the
 * form hands back carries no `clientId`, the loaded one does.
 */
function sameField(key: string, a: unknown, b: unknown): boolean {
  if (key === 'goals' && Array.isArray(a) && Array.isArray(b)) return sameGoals(a, b)
  return sameValue(a, b)
}

function sameGoals(a: GoalLike[], b: GoalLike[]): boolean {
  if (a.length !== b.length) return false
  const keyOf = (g: GoalLike) => `${g.id || ''}\u0000${g.minutes}\u0000${g.label}`
  const left = a.map(keyOf).sort()
  const right = b.map(keyOf).sort()
  return left.every((k, i) => k === right[i])
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && Object.getPrototypeOf(v) === Object.prototype
}

/** Structural equality for arrays and plain objects, `Object.is` for the rest. */
function sameValue(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((v, i) => sameValue(v, b[i]))
  }
  if (isPlainObject(a) && isPlainObject(b)) {
    const keys = new Set([...Object.keys(a), ...Object.keys(b)])
    return [...keys].every((k) => sameValue(a[k], b[k]))
  }
  return false
}
