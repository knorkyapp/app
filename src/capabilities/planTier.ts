// How far a plan goes, for the colour of its badge. Read from what the plan
// allows, never from its name: each server names its own plans.
import type { Capabilities } from './accountAnswer'

export type PlanTier = 'limited' | 'full' | 'sharing'

/** `sharing` gives clients their own page; `limited` holds only so much; `full` is between. */
export function planTier({ limits, features }: Capabilities): PlanTier {
  if (features.includes('client-share')) return 'sharing'
  return Object.values(limits).some((limit) => limit !== null) ? 'limited' : 'full'
}
