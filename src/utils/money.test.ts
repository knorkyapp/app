// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { formatMoney } from './money'

describe('formatMoney', () => {
  it('formats cents as a currency amount', () => {
    expect(formatMoney(123456, 'EUR')).toMatch(/1.234[.,]56/)
    expect(formatMoney(0, 'EUR')).toMatch(/0[.,]00/)
  })

  it('falls back to a plain amount for invalid currency codes', () => {
    expect(formatMoney(500, 'ABCD')).toContain('ABCD')
    expect(formatMoney(500, 'ABCD')).toContain('5.00')
  })

  it('uses the given locale for separators and symbol placement', () => {
    // eslint-disable-next-line no-irregular-whitespace
    expect(formatMoney(123456, 'EUR', 'de-DE')).toBe('1.234,56 €')
    expect(formatMoney(123456, 'EUR', 'en-US')).toBe('€1,234.56')
    // eslint-disable-next-line no-irregular-whitespace
    expect(formatMoney(123456, 'CHF', 'de-CH')).toMatch(/^CHF 1.234\.56$/)
  })

  it('keeps the plain fallback for an unknown currency regardless of locale', () => {
    expect(formatMoney(500, 'ABCD', 'de-DE')).toBe('5.00 ABCD')
  })
})
