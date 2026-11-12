// @vitest-environment node
import { describe, expect, it, afterEach } from 'vitest'
import { i18n } from '@/i18n'
import { InvoiceApiError } from '@/integrations/invoicing/types'
import { describeSendError, explainIssue } from './invoiceSendError'

const t = (key: string, named?: Record<string, unknown>) => i18n.global.t(key, named ?? {})

describe('describeSendError', () => {
  afterEach(() => {
    i18n.global.locale.value = 'en'
  })

  /** What the user hit: Lexware's English, turned into German with the way out. */
  it('explains a refused tax type in the user’s language', () => {
    i18n.global.locale.value = 'de'
    const err = new InvoiceApiError('notAllowed', 'Lexware returned 406', 406, [
      "Tax type 'net' not allowed for this organization",
    ])

    const shown = describeSendError(err, t, 'Lexware Office')

    expect(shown.kind).toBe('notAllowed')
    expect(shown.explained).toHaveLength(1)
    expect(shown.explained[0]).toContain('Netto zzgl. USt.')
    expect(shown.explained[0]).not.toContain('not allowed')
    expect(shown.unexplained).toEqual([])
  })

  it('keeps what it does not understand, in Lexware’s words', () => {
    const err = new InvoiceApiError('badRequest', 'x', 400, ['lineItems[0].name: too long'])

    expect(describeSendError(err, t, 'Lexware Office')).toMatchObject({
      explained: [],
      unexplained: ['lineItems[0].name: too long'],
    })
  })

  it('describes a failure that is not Lexware’s as unknown', () => {
    const shown = describeSendError(new Error('boom'), t, 'Lexware Office')
    expect(shown.kind).toBe('unknown')
    expect(shown.message).toBe(t('invoice.errors.unknown', { provider: 'Lexware Office' }))
  })
})

describe('explainIssue', () => {
  it('names a missing field', () => {
    expect(explainIssue('shippingConditions: missing_entity', t)).toContain('shippingConditions')
  })

  it('passes an unknown tax type through as it is', () => {
    expect(explainIssue("Tax type 'odd' not allowed for this organization", t)).toContain('odd')
  })

  it('knows nothing about other lines', () => {
    expect(explainIssue('something else entirely', t)).toBeNull()
  })
})

describe('describeSendError, the missing-field line', () => {
  it('names the tool that misses the field', () => {
    i18n.global.locale.value = 'en'
    const err = new InvoiceApiError('notAllowed', 'x', 406, ['shippingConditions: missing_entity'])
    expect(describeSendError(err, t, 'Lexware Office').explained).toEqual([
      'Lexware Office is missing “shippingConditions”.',
    ])
  })
})
