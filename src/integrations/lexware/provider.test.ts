// @vitest-environment node
import { describe, expect, it } from 'vitest'
import type { InvoiceDraft } from '@/integrations/invoicing/types'
import { offeredProviders, providerFor } from '@/integrations/invoicing/registry'
import { dayIso, monthEndIso, monthStartIso } from '@/utils/report/toInvoiceDraft'
import { lexwareProvider, toLexwareDraft } from './provider'

const draft = (over: Partial<InvoiceDraft> = {}): InvoiceDraft => ({
  contactId: 'lex-1',
  invoiceDate: '2026-10-05',
  serviceStart: '2026-09-01',
  serviceEnd: '2026-09-30',
  title: 'Rechnung',
  introduction: 'Leistungen',
  unitName: 'Stunde',
  currency: 'EUR',
  taxType: 'net',
  taxRatePercentage: 19,
  lines: [{ name: 'ENG-42', description: 'Fix login', hours: 2, unitPriceCents: 9500 }],
  ...over,
})

describe('toLexwareDraft', () => {
  it('maps a net draft to the request Lexware got before', () => {
    expect(toLexwareDraft(draft())).toEqual({
      voucherDate: dayIso('2026-10-05'),
      address: { contactId: 'lex-1' },
      lineItems: [
        {
          type: 'custom',
          name: 'ENG-42',
          description: 'Fix login',
          quantity: 2,
          unitName: 'Stunde',
          unitPrice: { currency: 'EUR', netAmount: 95, taxRatePercentage: 19 },
        },
      ],
      totalPrice: { currency: 'EUR' },
      taxConditions: { taxType: 'net' },
      shippingConditions: {
        shippingType: 'serviceperiod',
        shippingDate: monthStartIso('2026-09'),
        shippingEndDate: monthEndIso('2026-09'),
      },
      title: 'Rechnung',
      introduction: 'Leistungen',
    })
  })

  it('leads with the gross amount for a gross client', () => {
    const lexware = toLexwareDraft(draft({ taxType: 'gross' }))
    expect(lexware.lineItems[0].unitPrice).toEqual({
      currency: 'EUR',
      grossAmount: 95,
      taxRatePercentage: 19,
    })
    expect(lexware.taxConditions).toEqual({ taxType: 'gross' })
  })

  it('leaves out an empty description', () => {
    const lexware = toLexwareDraft(
      draft({ lines: [{ name: 'Fix login', hours: 1, unitPriceCents: 9500 }] }),
    )
    expect('description' in lexware.lineItems[0]).toBe(false)
  })
})

describe('lexwareProvider', () => {
  it('is the registered provider for Lexware Office', () => {
    expect(providerFor('lexware')).toBe(lexwareProvider)
    expect(offeredProviders().map((p) => p.id)).toContain('lexware')
    expect(lexwareProvider).toMatchObject({
      name: 'Lexware Office',
      account: 'lexware',
      contactField: 'lexwareContactId',
      currencies: 'EUR',
    })
    expect(lexwareProvider.invoiceUrl('abc')).toBe(
      'https://app.lexware.de/permalink/invoices/view/abc',
    )
  })
})
