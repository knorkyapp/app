// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { readIssues } from './issues'

describe('readIssues', () => {
  it('reads the IssueList shape', () => {
    expect(
      readIssues({
        IssueList: [
          { i18nKey: 'missing_entity', source: 'shippingConditions', type: 'validation_failure' },
          { i18nKey: 'invalid_value', source: 'lineItems[0].unitPrice' },
        ],
      }),
    ).toEqual(['shippingConditions: missing_entity', 'lineItems[0].unitPrice: invalid_value'])
  })

  it('reads the details shape', () => {
    expect(
      readIssues({
        message: 'Validation failed for request.',
        details: [
          { violation: 'NOTNULL', field: 'lineItems[0].name', message: 'Darf nicht leer sein.' },
        ],
      }),
    ).toEqual(['lineItems[0].name: Darf nicht leer sein.'])
  })

  it('falls back to the message when nothing names a field', () => {
    expect(readIssues({ message: 'Invoice cannot be created.' })).toEqual([
      'Invoice cannot be created.',
    ])
  })

  it('reads nothing from a body that is not an object', () => {
    expect(readIssues(null)).toEqual([])
    expect(readIssues('<html>')).toEqual([])
    expect(readIssues({ IssueList: 'nope', details: [1, null] })).toEqual([])
  })

  it('keeps what it shows short', () => {
    const many = Array.from({ length: 9 }, (_, i) => ({
      source: `f${i}`,
      i18nKey: 'x'.repeat(400),
    }))
    const lines = readIssues({ IssueList: many })
    expect(lines).toHaveLength(5)
    expect(lines.every((l) => l.length <= 160)).toBe(true)
  })
})
