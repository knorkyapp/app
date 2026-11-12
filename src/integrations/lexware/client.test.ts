// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { LEXWARE_BASE, lexwareConfiguration, lexwareRequest, verifyToken } from './client'
import { InvoiceApiError } from '@/integrations/invoicing/types'
import { createRateGate } from './gate'

function response(status: number, body: unknown = {}) {
  return {
    status,
    ok: status >= 200 && status < 300,
    headers: { get: () => null },
    json: async () => body,
  }
}

/** A gate with a clock that never waits, so tests are instant. */
const instantGate = () => createRateGate(0, { now: () => 0, sleep: async () => undefined })

const deps = (transport: unknown, over: Record<string, unknown> = {}) => ({
  transport: transport as never,
  gate: instantGate(),
  sleep: async () => undefined,
  getKey: async () => 'key-1',
  ...over,
})

describe('lexwareRequest', () => {
  it('attaches the bearer key and hits api.lexware.io', async () => {
    const transport = vi.fn().mockResolvedValue(response(200, { ok: true }))
    await lexwareRequest('/v1/profile', { method: 'GET' }, deps(transport))
    const [url, init] = transport.mock.calls[0]
    expect(url).toBe(`${LEXWARE_BASE}/v1/profile`)
    expect(init.headers.Authorization).toBe('Bearer key-1')
    expect(init.body).toBeUndefined()
  })

  it('refuses before sending when no key is stored', async () => {
    const transport = vi.fn()
    await expect(
      lexwareRequest(
        '/v1/profile',
        { method: 'GET' },
        deps(transport, { getKey: async () => null }),
      ),
    ).rejects.toMatchObject({ kind: 'notConfigured' })
    expect(transport).not.toHaveBeenCalled()
  })

  it('serialises a body and sets the content type on a write', async () => {
    const transport = vi.fn().mockResolvedValue(response(201, { id: 'i1' }))
    await lexwareRequest('/v1/invoices', { method: 'POST', body: { a: 1 } }, deps(transport))
    const [, init] = transport.mock.calls[0]
    expect(init.body).toBe('{"a":1}')
    expect(init.headers['Content-Type']).toBe('application/json')
  })

  it('retries a 429 with backoff, then succeeds', async () => {
    const waits: number[] = []
    const transport = vi
      .fn()
      .mockResolvedValueOnce(response(429))
      .mockResolvedValueOnce(response(429))
      .mockResolvedValueOnce(response(200, { ok: true }))
    await lexwareRequest(
      '/v1/profile',
      { method: 'GET' },
      deps(transport, { sleep: async (ms: number) => void waits.push(ms) }),
    )
    expect(waits).toEqual([1000, 2000])
    expect(transport).toHaveBeenCalledTimes(3)
  })

  it('gives up on a persistent 429 as rateLimited', async () => {
    const transport = vi.fn().mockResolvedValue(response(429))
    await expect(
      lexwareRequest('/v1/profile', { method: 'GET' }, deps(transport)),
    ).rejects.toMatchObject({ kind: 'rateLimited' })
    expect(transport).toHaveBeenCalledTimes(4) // first try + 3 retries
  })

  it.each([
    [400, 'badRequest'],
    [401, 'unauthorized'],
    [403, 'unauthorized'],
    [404, 'notFound'],
    [406, 'notAllowed'],
    [409, 'notAllowed'],
    [500, 'server'],
    [503, 'server'],
  ])('maps %i to %s', async (status, kind) => {
    const transport = vi.fn().mockResolvedValue(response(status))
    await expect(
      lexwareRequest('/v1/profile', { method: 'GET' }, deps(transport)),
    ).rejects.toMatchObject({ kind, status })
  })

  /** The 406 the invoice export hit: the field Lexware wants must reach the user. */
  it("keeps Lexware's own explanation of a refusal", async () => {
    const transport = vi.fn().mockResolvedValue(
      response(406, {
        IssueList: [
          { i18nKey: 'missing_entity', source: 'shippingConditions', type: 'validation_failure' },
        ],
      }),
    )
    const err = (await lexwareRequest(
      '/v1/invoices',
      { method: 'POST', body: {} },
      deps(transport),
    ).catch((e: unknown) => e)) as InvoiceApiError

    expect(err.kind).toBe('notAllowed')
    expect(err.issues).toEqual(['shippingConditions: missing_entity'])
  })

  it('still classifies a refusal whose body cannot be read', async () => {
    const transport = vi.fn().mockResolvedValue({
      ...response(406),
      json: async () => {
        throw new Error('not json')
      },
    })
    await expect(
      lexwareRequest('/v1/invoices', { method: 'POST', body: {} }, deps(transport)),
    ).rejects.toMatchObject({ kind: 'notAllowed', issues: [] })
  })

  it('reports a thrown transport as a network failure', async () => {
    const transport = vi.fn().mockRejectedValue(new Error('offline'))
    const err = (await lexwareRequest('/v1/profile', { method: 'GET' }, deps(transport)).catch(
      (e: unknown) => e,
    )) as InvoiceApiError
    expect(err).toBeInstanceOf(InvoiceApiError)
    expect(err.kind).toBe('network')
  })
})

describe('verifyToken', () => {
  it('accepts any 2xx without reading the body', async () => {
    const transport = vi.fn().mockResolvedValue({
      status: 200,
      ok: true,
      headers: { get: () => null },
      json: async () => {
        throw new Error('body must not be read')
      },
    })
    await expect(verifyToken('k', transport as never)).resolves.toEqual({ ok: true })
  })

  it('reports a rejected key without throwing', async () => {
    const transport = vi.fn().mockResolvedValue(response(401))
    const check = await verifyToken('k', transport as never)
    expect(check).toEqual({ ok: false, reason: 'rejected' })
  })

  it('checks the candidate key, not the stored one', async () => {
    const transport = vi.fn().mockResolvedValue(response(200))
    await verifyToken('candidate', transport as never)
    expect(transport.mock.calls[0][1].headers.Authorization).toBe('Bearer candidate')
  })
})

describe('lexwareConfiguration', () => {
  it('is ready with a key and noToken without one', async () => {
    await expect(lexwareConfiguration({ getKey: async () => 'k' })).resolves.toBe('ready')
    await expect(lexwareConfiguration({ getKey: async () => null })).resolves.toBe('noToken')
  })
})
