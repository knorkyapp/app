// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { createDraftInvoice, invoiceStatus, invoiceUrl } from './invoices'
import { createRateGate } from './gate'
import { InvoiceApiError } from '@/integrations/invoicing/types'
import type { LexwareInvoiceDraft } from './types'

function response(status: number, body: unknown) {
  return {
    status,
    ok: status >= 200 && status < 300,
    headers: { get: () => null },
    json: async () => body,
  }
}

const deps = (transport: unknown) => ({
  transport: transport as never,
  gate: createRateGate(0, { now: () => 0, sleep: async () => undefined }),
  sleep: async () => undefined,
  getKey: async () => 'key-1',
})

const draft: LexwareInvoiceDraft = {
  voucherDate: '2026-09-30T00:00:00.000+02:00',
  address: { contactId: 'c1' },
  lineItems: [],
  totalPrice: { currency: 'EUR' },
  taxConditions: { taxType: 'net' },
  shippingConditions: {
    shippingType: 'serviceperiod',
    shippingDate: '2026-09-01T00:00:00.000+02:00',
    shippingEndDate: '2026-09-30T00:00:00.000+02:00',
  },
  title: 'Rechnung',
  introduction: 'Leistungen im September 2026',
}

describe('createDraftInvoice', () => {
  it('posts to /v1/invoices with no finalize flag', async () => {
    const transport = vi
      .fn()
      .mockResolvedValue(
        response(201, { id: 'i1', resourceUri: 'https://api.lexware.io/v1/invoices/i1' }),
      )
    const created = await createDraftInvoice(draft, deps(transport))
    const [url, init] = transport.mock.calls[0]
    expect(url).toBe('https://api.lexware.io/v1/invoices')
    expect(url).not.toContain('finalize')
    expect(init.method).toBe('POST')
    expect(JSON.parse(init.body)).toEqual(draft)
    expect(created.id).toBe('i1')
  })

  it('rejects a response with no invoice id rather than inventing one', async () => {
    const transport = vi.fn().mockResolvedValue(response(201, { resourceUri: 'x' }))
    await expect(createDraftInvoice(draft, deps(transport))).rejects.toThrow()
  })

  it('accepts a created invoice that carries no resourceUri', async () => {
    // Nothing reads `resourceUri`. Requiring it would turn a harmless shape
    // surprise into a "the send failed" message for an invoice that exists,
    // and the next press of the button would create a second one.
    const transport = vi.fn().mockResolvedValue(response(201, { id: 'i1' }))
    await expect(createDraftInvoice(draft, deps(transport))).resolves.toMatchObject({ id: 'i1' })
  })

  it('reports an unrecognisable 2xx body as created-but-unverifiable, not as a failure', async () => {
    const transport = vi.fn().mockResolvedValue(response(201, { unexpected: true }))
    const error = await createDraftInvoice(draft, deps(transport)).catch((e) => e)
    expect(error).toBeInstanceOf(InvoiceApiError)
    expect((error as InvoiceApiError).kind).toBe('createdUnverifiable')
    // No id may be invented: the point is that we cannot say which invoice it is.
    expect((error as { id?: unknown }).id).toBeUndefined()
  })

  it('reports a 2xx whose body cannot be read as created-but-unverifiable', async () => {
    const transport = vi.fn().mockResolvedValue({
      status: 201,
      ok: true,
      headers: { get: () => null },
      json: async () => {
        throw new SyntaxError('Unexpected end of JSON input')
      },
    })
    const error = await createDraftInvoice(draft, deps(transport)).catch((e) => e)
    expect(error).toBeInstanceOf(InvoiceApiError)
    expect((error as InvoiceApiError).kind).toBe('createdUnverifiable')
  })
})

describe('invoiceUrl', () => {
  it('builds the web permalink, not the API resource uri', () => {
    expect(invoiceUrl('i1')).toBe('https://app.lexware.de/permalink/invoices/view/i1')
  })
})

describe('invoiceStatus', () => {
  const answering = (status: number) => deps(vi.fn(async () => response(status, {})))

  it('tells a deleted invoice from one it could not look up', async () => {
    expect(await invoiceStatus('i1', answering(200))).toBe('exists')
    expect(await invoiceStatus('i1', answering(404))).toBe('deleted')
    expect(await invoiceStatus('i1', answering(500))).toBe('unknown')
    expect(await invoiceStatus('i1', answering(401))).toBe('unknown')
  })
})
