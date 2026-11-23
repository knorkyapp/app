// The named features an account's capabilities may list (docs/capabilities.md,
// "The document"): the same names the server knows (`KNOWN_FEATURES` in
// server/src/capabilities/mod.rs).
import type { AccountAnswer } from './accountAnswer'

export const KNOWN_FEATURES = ['client-share', 'api', 'ai-chat'] as const

export type Feature = (typeof KNOWN_FEATURES)[number]

/**
 * Whether the account may use `feature`. Without an answer (signed out, not
 * asked yet, or an answer this build cannot read) nothing is limited, the
 * same rule the plan's limits follow and the server's own default for an
 * account without a document: every known feature.
 */
export function hasFeature(answer: AccountAnswer | null, feature: Feature): boolean {
  return answer === null || answer.capabilities.features.includes(feature)
}
