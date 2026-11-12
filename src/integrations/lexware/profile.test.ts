// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { createRateGate } from './gate'
import { fetchTaxRequirement, refusedBy, taxRequirementOf } from './profile'

const deps = (answer: () => Promise<unknown>) => ({
  transport: vi.fn(async () => ({
    status: 200,
    ok: true,
    headers: { get: () => null },
    json: answer,
  })) as never,
  gate: createRateGate(0, { now: () => 0, sleep: async () => undefined }),
  sleep: async () => undefined,
  getKey: async () => 'key-1',
})

describe('taxRequirementOf', () => {
  /** Lexware's own example: a small business whose default pricing says gross. */
  it('requires VAT-free for a small business, whatever its taxType says', () => {
    expect(taxRequirementOf({ smallBusiness: true, taxType: 'gross' })).toEqual({
      taxType: 'vatfree',
      reason: 'smallBusiness',
    })
  })

  it('treats a VAT-free account like a small business', () => {
    expect(taxRequirementOf({ smallBusiness: false, taxType: 'vatfree' })?.reason).toBe(
      'smallBusiness',
    )
  })

  it("suggests the account's own pricing otherwise", () => {
    expect(taxRequirementOf({ smallBusiness: false, taxType: 'gross' })).toEqual({
      taxType: 'gross',
      reason: 'account',
    })
  })

  it('says nothing when the profile says nothing', () => {
    expect(taxRequirementOf({})).toBeNull()
  })
})

describe('refusedBy', () => {
  it('refuses a taxed client only for a small business', () => {
    const small = { taxType: 'vatfree' as const, reason: 'smallBusiness' as const }
    expect(refusedBy(small, 'net')).toBe(true)
    expect(refusedBy(small, 'vatfree')).toBe(false)
    expect(refusedBy({ taxType: 'net', reason: 'account' }, 'gross')).toBe(false)
    expect(refusedBy(null, 'net')).toBe(false)
  })
})

describe('fetchTaxRequirement', () => {
  it('reads the profile', async () => {
    const result = await fetchTaxRequirement(
      deps(async () => ({ id: 'x', organizationName: 'T', smallBusiness: true, taxType: 'net' })),
    )
    expect(result).toEqual({ taxType: 'vatfree', reason: 'smallBusiness' })
  })

  it('answers null rather than throwing when the profile cannot be had', async () => {
    expect(await fetchTaxRequirement({ ...deps(async () => ({})), getKey: async () => null })).toBe(
      null,
    )
    expect(await fetchTaxRequirement(deps(async () => ({ taxType: 'weird' })))).toBeNull()
  })
})
