// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { createRateGate } from '@/integrations/lexware/gate'
import type { InvoiceDraft } from '@/integrations/invoicing/types'
import { providerFor } from '@/integrations/invoicing/registry'
import {
  createSevdeskDraft,
  searchSevdeskContacts,
  sevdeskInvoiceStatus,
  sevdeskProvider,
  verifySevdeskToken,
} from './provider'
import { SEVDESK_API } from './api'

function response(status: number, body: unknown = {}) {
  return {
    status,
    ok: status >= 200 && status < 300,
    headers: { get: () => null },
    json: async () => body,
  }
}

/** A fake sevDesk answering by path; every request is kept for asserting. */
function fakeSevdesk(routes: Record<string, () => ReturnType<typeof response>>) {
  const calls: { url: string; method: string; body: unknown; headers: Record<string, string> }[] =
    []
  const transport = vi.fn(
    async (
      url: string,
      init: { method: string; body?: string; headers: Record<string, string> },
    ) => {
      calls.push({
        url,
        method: init.method,
        body: init.body ? JSON.parse(init.body) : undefined,
        headers: init.headers,
      })
      const path = url.slice(SEVDESK_API.base.length).split('?')[0]
      const route = routes[`${init.method} ${path}`]
      if (!route) throw new Error(`unexpected ${init.method} ${path}`)
      return route()
    },
  )
  const deps = {
    transport: transport as never,
    gate: createRateGate(0, { now: () => 0, sleep: async () => undefined }),
    sleep: async () => undefined,
    getKey: async () => 'token-1',
  }
  return { calls, transport, deps }
}

const draft = (over: Partial<InvoiceDraft> = {}): InvoiceDraft => ({
  contactId: '777',
  invoiceDate: '2026-10-31',
  serviceStart: '2026-10-01',
  serviceEnd: '2026-10-31',
  title: 'Rechnung',
  introduction: 'Leistungen im Oktober',
  unitName: 'Stunde',
  currency: 'EUR',
  taxType: 'net',
  taxRatePercentage: 19,
  lines: [{ name: 'ENG-1', description: 'Login', hours: 2.5, unitPriceCents: 8000 }],
  ...over,
})

const saved = () =>
  response(201, { objects: { invoice: { id: 4242, objectName: 'Invoice' }, invoicePos: [] } })
const draftRoutes = (over: Record<string, () => ReturnType<typeof response>> = {}) => ({
  'GET /SevUser': () => response(200, { objects: [{ id: '55', objectName: 'SevUser' }] }),
  'GET /Unity': () =>
    response(200, {
      objects: [
        { id: '1', name: 'Stk' },
        { id: '9', name: 'Std' },
      ],
    }),
  'POST /Invoice/Factory/saveInvoice': saved,
  ...over,
})

describe('sevDesk token check', () => {
  it('verifies a token through the bookkeeping version', async () => {
    const { transport, calls } = fakeSevdesk({
      'GET /Tools/bookkeepingSystemVersion': () => response(200, { objects: { version: '2.0' } }),
    })
    await expect(verifySevdeskToken('cand', transport as never)).resolves.toEqual({ ok: true })
    expect(calls[0].headers.Authorization).toBe('cand')
  })

  it('refuses an account on sevdesk Update 1.0', async () => {
    const { transport } = fakeSevdesk({
      'GET /Tools/bookkeepingSystemVersion': () => response(200, { objects: { version: '1.0' } }),
    })
    await expect(verifySevdeskToken('cand', transport as never)).resolves.toEqual({
      ok: false,
      reason: 'outdatedAccount',
    })
  })

  it('reports a rejected token', async () => {
    const { transport } = fakeSevdesk({
      'GET /Tools/bookkeepingSystemVersion': () => response(401),
    })
    await expect(verifySevdeskToken('cand', transport as never)).resolves.toEqual({
      ok: false,
      reason: 'rejected',
    })
  })
})

describe('sevDesk contacts', () => {
  it('searches contacts by name, organizations and persons', async () => {
    const { deps, calls } = fakeSevdesk({
      'GET /Contact': () =>
        response(200, {
          objects: [
            { id: '1', name: 'Acme GmbH', customerNumber: '1001' },
            { id: '2', surename: 'Ada', familyname: 'Lovelace', customerNumber: null },
          ],
        }),
    })
    const found = await searchSevdeskContacts('Acme', deps)
    expect(calls[0].url).toBe(`${SEVDESK_API.base}/Contact?depth=1&name=Acme&limit=25`)
    expect(found).toEqual([
      { id: '1', label: 'Acme GmbH', customerNumber: '1001' },
      { id: '2', label: 'Ada Lovelace', customerNumber: null },
    ])
  })
})

describe('sevDesk drafts', () => {
  it('creates a draft invoice', async () => {
    const { deps, calls } = fakeSevdesk(draftRoutes())
    await expect(createSevdeskDraft(draft(), deps)).resolves.toEqual({ id: '4242' })
    const post = calls.find((c) => c.method === 'POST')!
    expect(post.url).toBe(`${SEVDESK_API.base}/Invoice/Factory/saveInvoice`)
    expect(post.body).toEqual({
      invoice: {
        objectName: 'Invoice',
        mapAll: true,
        contact: { id: '777', objectName: 'Contact' },
        contactPerson: { id: '55', objectName: 'SevUser' },
        invoiceDate: '31.10.2026',
        deliveryDate: '01.10.2026',
        deliveryDateUntil: new Date(2026, 9, 31).getTime() / 1000,
        header: 'Rechnung',
        headText: 'Leistungen im Oktober',
        status: '100',
        invoiceType: 'RE',
        currency: 'EUR',
        discount: 0,
        showNet: true,
        taxRule: { id: '1', objectName: 'TaxRule' },
        taxRate: 0,
        taxText: '',
        taxType: 'default',
        addressCountry: { id: 1, objectName: 'StaticCountry' },
      },
      invoicePosSave: [
        {
          objectName: 'InvoicePos',
          mapAll: true,
          quantity: 2.5,
          price: 80,
          name: 'ENG-1',
          text: 'Login',
          unity: { id: '9', objectName: 'Unity' },
          taxRate: 19,
        },
      ],
    })
  })

  it('puts a gross client on gross prices', async () => {
    const { deps, calls } = fakeSevdesk(draftRoutes())
    await createSevdeskDraft(draft({ taxType: 'gross' }), deps)
    const body = calls.find((c) => c.method === 'POST')!.body as {
      invoice: { showNet: boolean }
      invoicePosSave: Record<string, unknown>[]
    }
    expect(body.invoice.showNet).toBe(false)
    expect(body.invoicePosSave[0]).toMatchObject({ priceGross: 80 })
    expect('price' in body.invoicePosSave[0]).toBe(false)
  })

  it('bills a vat-free client under §19 with no tax', async () => {
    const { deps, calls } = fakeSevdesk(draftRoutes())
    await createSevdeskDraft(draft({ taxType: 'vatfree', taxRatePercentage: 0 }), deps)
    const body = calls.find((c) => c.method === 'POST')!.body as {
      invoice: { taxRule: unknown }
      invoicePosSave: { taxRate: number }[]
    }
    expect(body.invoice.taxRule).toEqual({ id: '11', objectName: 'TaxRule' })
    expect(body.invoicePosSave[0].taxRate).toBe(0)
  })

  it('falls back to the piece unit when the account has no hour unit', async () => {
    const { deps, calls } = fakeSevdesk(
      draftRoutes({ 'GET /Unity': () => response(200, { objects: [{ id: '1', name: 'Stk' }] }) }),
    )
    await createSevdeskDraft(draft(), deps)
    const body = calls.find((c) => c.method === 'POST')!.body as {
      invoicePosSave: { unity: unknown }[]
    }
    expect(body.invoicePosSave[0].unity).toEqual({ id: '1', objectName: 'Unity' })
  })

  it('reports a created invoice it cannot read as created, not failed', async () => {
    const { deps } = fakeSevdesk(
      draftRoutes({ 'POST /Invoice/Factory/saveInvoice': () => response(201, { objects: {} }) }),
    )
    await expect(createSevdeskDraft(draft(), deps)).rejects.toMatchObject({
      kind: 'createdUnverifiable',
    })
  })

  it("reads sevDesk's error message", async () => {
    const { deps } = fakeSevdesk(
      draftRoutes({
        'POST /Invoice/Factory/saveInvoice': () =>
          response(400, { error: { message: 'contact not found' } }),
      }),
    )
    await expect(createSevdeskDraft(draft(), deps)).rejects.toMatchObject({
      kind: 'badRequest',
      issues: ['contact not found'],
    })
  })
})

describe('sevDesk invoice status', () => {
  it.each([
    [200, 'exists'],
    [404, 'deleted'],
    [400, 'deleted'],
    [500, 'unknown'],
  ])("reads %i as '%s'", async (status, expected) => {
    const { deps } = fakeSevdesk({ 'GET /Invoice/4242': () => response(status, { objects: [] }) })
    await expect(sevdeskInvoiceStatus('4242', deps)).resolves.toBe(expected)
  })
})

describe('sevdeskProvider', () => {
  it('is registered with its own keychain account and contact field', () => {
    expect(providerFor('sevdesk')).toBe(sevdeskProvider)
    expect(sevdeskProvider).toMatchObject({
      name: 'sevDesk',
      account: 'sevdesk',
      contactField: 'sevdeskContactId',
      currencies: 'any',
    })
    expect(sevdeskProvider.invoiceUrl('4242')).toBe('https://my.sevdesk.de/')
  })
})
