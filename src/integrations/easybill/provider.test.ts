import { describe, expect, it, vi } from 'vitest'
import { createRateGate } from '@/integrations/lexware/gate'
import type { InvoiceDraft } from '@/integrations/invoicing/types'
import { providerFor } from '@/integrations/invoicing/registry'
import {
  createEasybillDraft,
  EasybillContacts,
  easybillInvoiceStatus,
  easybillProvider,
  verifyEasybillToken,
} from './provider'
import { EASYBILL_API } from './api'

function response(status: number, body: unknown = {}) {
  return {
    status,
    ok: status >= 200 && status < 300,
    headers: { get: () => null },
    json: async () => body,
  }
}

type Init = { method: string; body?: string; headers: Record<string, string> }

function fakeEasybill(routes: Record<string, () => ReturnType<typeof response>>) {
  const calls: { url: string; method: string; body: unknown }[] = []
  const transport = vi.fn(async (url: string, init: Init) => {
    calls.push({ url, method: init.method, body: init.body ? JSON.parse(init.body) : undefined })
    const path = url.slice(EASYBILL_API.base.length).split('?')[0]
    const route = routes[`${init.method} ${path}`]
    if (!route) throw new Error(`unexpected ${init.method} ${path}`)
    return route()
  })
  const deps = {
    transport: transport as never,
    gate: createRateGate(0, { now: () => 0, sleep: async () => undefined }),
    sleep: async () => undefined,
    getKey: async () => 'token-1',
  }
  return { calls, transport, deps }
}

const draft = (over: Partial<InvoiceDraft> = {}): InvoiceDraft => ({
  contactId: '31',
  invoiceDate: '2026-10-31',
  serviceStart: '2026-10-01',
  serviceEnd: '2026-10-31',
  title: 'Rechnung',
  introduction: 'Leistungen im Oktober',
  unitName: 'Std.',
  currency: 'EUR',
  taxType: 'net',
  taxRatePercentage: 19,
  lines: [{ name: 'ENG-1', description: 'Login', hours: 2.5, unitPriceCents: 8000 }],
  ...over,
})

const created = () => response(201, { id: 9001, is_draft: true })

describe('easybill token check', () => {
  it('verifies a token with one customer request', async () => {
    const { transport, calls } = fakeEasybill({
      'GET /customers': () => response(200, { items: [] }),
    })
    await expect(verifyEasybillToken('cand', transport as never)).resolves.toEqual({ ok: true })
    expect(calls[0].url).toBe(`${EASYBILL_API.base}/customers?limit=1`)
  })

  it('reports a rejected token', async () => {
    const { transport } = fakeEasybill({ 'GET /customers': () => response(401) })
    await expect(verifyEasybillToken('cand', transport as never)).resolves.toEqual({
      ok: false,
      reason: 'rejected',
    })
  })
})

describe('easybill customers', () => {
  it('finds customers in one list, filtered here', async () => {
    const { deps, calls } = fakeEasybill({
      'GET /customers': () =>
        response(200, {
          items: [
            { id: 31, company_name: 'Acme GmbH', display_name: 'Acme GmbH', number: '1001' },
            {
              id: 32,
              company_name: '',
              first_name: 'Ada',
              last_name: 'Lovelace',
              display_name: 'Ada Lovelace',
              number: '1002',
            },
            { id: 33, company_name: 'Other', display_name: 'Other', number: '2000' },
          ],
        }),
    })
    const contacts = new EasybillContacts(deps)
    expect(await contacts.search('acm')).toEqual([
      { id: '31', label: 'Acme GmbH', customerNumber: '1001' },
    ])
    expect(await contacts.search('love')).toEqual([
      { id: '32', label: 'Ada Lovelace', customerNumber: '1002' },
    ])
    expect(await contacts.search('200')).toEqual([
      { id: '33', label: 'Other', customerNumber: '2000' },
    ])
    expect(calls).toHaveLength(1)
    expect(calls[0].url).toBe(`${EASYBILL_API.base}/customers?limit=1000`)
  })

  it('reads the list again a minute later, so new customers and another account show', async () => {
    let now = 0
    const { deps, calls } = fakeEasybill({ 'GET /customers': () => response(200, { items: [] }) })
    const contacts = new EasybillContacts(deps, () => now)
    await contacts.search('a')
    now = 30_000
    await contacts.search('b')
    expect(calls).toHaveLength(1)
    now = 61_000
    await contacts.search('c')
    expect(calls).toHaveLength(2)
  })
})

describe('easybill drafts', () => {
  it('creates a draft invoice and never finishes it', async () => {
    const { deps, calls } = fakeEasybill({ 'POST /documents': created })
    await expect(createEasybillDraft(draft(), deps)).resolves.toEqual({ id: '9001' })
    expect(calls).toHaveLength(1)
    expect(calls[0].body).toEqual({
      type: 'INVOICE',
      customer_id: 31,
      title: 'Rechnung',
      text_prefix: 'Leistungen im Oktober',
      document_date: '2026-10-31',
      currency: 'EUR',
      calc_vat_from: 0,
      vat_option: null,
      service_date: { type: 'SERVICE', date_from: '2026-10-01', date_to: '2026-10-31' },
      items: [
        {
          type: 'POSITION',
          number: 'ENG-1',
          description: 'Login',
          quantity: 2.5,
          unit: 'Std.',
          single_price_net: 8000,
          vat_percent: 19,
        },
      ],
    })
  })

  it('names a line by its task when it has no issue', async () => {
    const { deps, calls } = fakeEasybill({ 'POST /documents': created })
    await createEasybillDraft(
      draft({ lines: [{ name: 'Login', hours: 1, unitPriceCents: 8000 }] }),
      deps,
    )
    const item = (calls[0].body as { items: Record<string, unknown>[] }).items[0]
    expect(item.description).toBe('Login')
    expect('number' in item).toBe(false)
  })

  it('puts a gross client on gross prices', async () => {
    const { deps, calls } = fakeEasybill({ 'POST /documents': created })
    await createEasybillDraft(draft({ taxType: 'gross' }), deps)
    const body = calls[0].body as { calc_vat_from: number; items: Record<string, unknown>[] }
    expect(body.calc_vat_from).toBe(1)
    expect(body.items[0]).toMatchObject({ single_price_gross: 8000 })
    expect('single_price_net' in body.items[0]).toBe(false)
  })

  it('bills a vat-free client as a small business, with no tax', async () => {
    const { deps, calls } = fakeEasybill({ 'POST /documents': created })
    await createEasybillDraft(draft({ taxType: 'vatfree', taxRatePercentage: 0 }), deps)
    const body = calls[0].body as { vat_option: string; items: { vat_percent: number }[] }
    expect(body.vat_option).toBe('smallBusiness')
    expect(body.items[0].vat_percent).toBe(0)
  })

  it('reports a created invoice it cannot read as created, not failed', async () => {
    const { deps } = fakeEasybill({ 'POST /documents': () => response(201, {}) })
    await expect(createEasybillDraft(draft(), deps)).rejects.toMatchObject({
      kind: 'createdUnverifiable',
    })
  })
})

describe('easybill rate limit', () => {
  it('spaces requests six seconds apart and retries a 429', async () => {
    let now = 0
    const waits: number[] = []
    const gate = createRateGate(EASYBILL_API.minGapMs, {
      now: () => now,
      sleep: async (ms) => {
        waits.push(ms)
        now += ms
      },
    })
    const backoff: number[] = []
    const transport = vi
      .fn()
      .mockResolvedValueOnce(response(200, { items: [] }))
      .mockResolvedValueOnce(response(429))
      .mockResolvedValueOnce(created())
    const deps = {
      transport: transport as never,
      gate,
      sleep: async (ms: number) => void backoff.push(ms),
      getKey: async () => 'token-1',
    }
    await new EasybillContacts(deps).search('x')
    await expect(createEasybillDraft(draft(), deps)).resolves.toEqual({ id: '9001' })
    expect(EASYBILL_API.minGapMs).toBe(6000)
    expect(waits).toContain(6000)
    expect(backoff).toEqual([1000])
    expect(transport).toHaveBeenCalledTimes(3)
  })
})

describe('easybill invoice status', () => {
  it.each([
    [200, 'exists'],
    [404, 'deleted'],
    [500, 'unknown'],
  ])("reads %i as '%s'", async (status, expected) => {
    const { deps } = fakeEasybill({ 'GET /documents/9001': () => response(status, {}) })
    await expect(easybillInvoiceStatus('9001', deps)).resolves.toBe(expected)
  })
})

describe('easybillProvider', () => {
  it('is registered with its own keychain account and contact field', () => {
    expect(providerFor('easybill')).toBe(easybillProvider)
    expect(easybillProvider).toMatchObject({
      name: 'easybill',
      account: 'easybill',
      contactField: 'easybillCustomerId',
      currencies: 'any',
    })
    expect(easybillProvider.invoiceUrl('9001')).toBe('https://www.easybill.de/')
  })
})
