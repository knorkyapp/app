import { z } from 'zod'
import { TAX_TYPES, type TaxType } from '@/domain/types'
import { lexwareRequest, type LexwareDeps } from './client'

/**
 * The two fields of `GET /v1/profile` that decide how an invoice may be taxed.
 * Everything else in the profile is ignored, and both are optional: a profile
 * without them still means a working key, it just says nothing about tax.
 */
const profileSchema = z.object({
  smallBusiness: z.boolean().optional(),
  taxType: z.enum(TAX_TYPES).optional(),
})

export type LexwareProfile = z.infer<typeof profileSchema>

/** The tax type the Lexware account asks for, and why. */
export interface TaxRequirement {
  taxType: TaxType
  /**
   * `smallBusiness`: a Kleinunternehmer, whose invoices Lexware only accepts
   * VAT-free — a rule. `account`: the account's own default pricing — a
   * starting point the user may still change.
   */
  reason: 'smallBusiness' | 'account'
}

/**
 * What a profile says about tax. A small business wins over `taxType`:
 * Lexware's own example profile is a small business with `taxType: "gross"`,
 * and it still refuses anything but a VAT-free invoice from it.
 */
export function taxRequirementOf(profile: LexwareProfile): TaxRequirement | null {
  if (profile.smallBusiness || profile.taxType === 'vatfree') {
    return { taxType: 'vatfree', reason: 'smallBusiness' }
  }
  return profile.taxType ? { taxType: profile.taxType, reason: 'account' } : null
}

/**
 * The account's tax requirement, or null when it cannot be learnt (no key,
 * offline, an unexpected profile). Never throws: this only ever helps, and an
 * unanswered question must not block what worked without it.
 */
export async function fetchTaxRequirement(deps: LexwareDeps = {}): Promise<TaxRequirement | null> {
  try {
    const parsed = profileSchema.safeParse(
      await lexwareRequest('/v1/profile', { method: 'GET' }, deps),
    )
    return parsed.success ? taxRequirementOf(parsed.data) : null
  } catch {
    return null
  }
}

/** Whether invoices for a client taxed `taxType` would be refused by this account. */
export function refusedBy(requirement: TaxRequirement | null, taxType: TaxType): boolean {
  return requirement?.reason === 'smallBusiness' && taxType !== 'vatfree'
}
