import { describe, expect, it, vi } from 'vitest'
import { createRateGate } from '@/integrations/lexware/gate'
import { providerRequest, type ApiConfig } from './http'
import { InvoiceApiError } from './types'

function response(status: number, body: unknown = {}) {
  return {
    status,
    ok: status >= 200 && status < 300,
    headers: { get: () => null },
    json: async () => body,
  }
}

const config: ApiConfig = {
  name: 'Testbill',
  base: 'https://api.testbill.example/v2',
  account: 'testbill',
  minGapMs: 0,
  authHeader: (token) => `Token ${token}`,
  readIssues: (body) => [String((body as { message?: string }).message ?? '')].filter(Boolean),
}

const deps = (transport: unknown) => ({
  transport: transport as never,
  gate: createRateGate(0, { now: () => 0, sleep: async () => undefined }),
  sleep: async () => undefined,
  getKey: async () => 'key-9',
})

describe('providerRequest', () => {
  it("calls the provider's own host with its own authorization header", async () => {
    const transport = vi.fn().mockResolvedValue(response(200, { ok: true }))
    await providerRequest(config, '/customers', { method: 'GET' }, deps(transport))
    const [url, init] = transport.mock.calls[0]
    expect(url).toBe('https://api.testbill.example/v2/customers')
    expect(init.headers.Authorization).toBe('Token key-9')
  })

  it('names the provider and keeps its explanation when it refuses', async () => {
    const transport = vi.fn().mockResolvedValue(response(422, { message: 'customer missing' }))
    const err = (await providerRequest(
      config,
      '/documents',
      { method: 'POST', body: {} },
      deps(transport),
    ).catch((e: unknown) => e)) as InvoiceApiError
    expect(err).toBeInstanceOf(InvoiceApiError)
    expect(err.kind).toBe('badRequest')
    expect(err.message).toBe('Testbill returned 422: customer missing')
    expect(err.issues).toEqual(['customer missing'])
  })

  it('adds extra headers the provider asks for', async () => {
    const transport = vi.fn().mockResolvedValue(response(200))
    await providerRequest(
      { ...config, headers: { 'User-Agent': 'x' } },
      '/a',
      { method: 'GET' },
      deps(transport),
    )
    expect(transport.mock.calls[0][1].headers['User-Agent']).toBe('x')
  })
})
