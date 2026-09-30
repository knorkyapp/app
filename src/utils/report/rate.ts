import type { EntryMeta } from './types'

const DEFAULT_CURRENCY = 'EUR'

/**
 * Hourly rate in cents: task → project → client → workspace, first non-null
 * wins, 0 if none defines one.
 *
 * `??` rather than `||` is load-bearing: a deliberate 0 rate ("this level is
 * free") must win over an inherited rate instead of falling through it.
 */
export function effectiveRateCents(meta: EntryMeta): number {
  return (
    meta.task.hourlyRateCents ??
    meta.project?.hourlyRateCents ??
    meta.client?.hourlyRateCents ??
    meta.workspace?.hourlyRateCents ??
    0
  )
}

/** Currency: client → workspace, defaulting to EUR when neither is resolvable. */
export function effectiveCurrency(meta: Pick<EntryMeta, 'client' | 'workspace'>): string {
  return meta.client?.currency ?? meta.workspace?.currency ?? DEFAULT_CURRENCY
}
