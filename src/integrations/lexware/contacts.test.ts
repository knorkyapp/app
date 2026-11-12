// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { searchContacts } from './contacts'
import { createRateGate } from './gate'

function response(body: unknown) {
  return { status: 200, ok: true, headers: { get: () => null }, json: async () => body }
}

const deps = (transport: unknown) => ({
  transport: transport as never,
  gate: createRateGate(0, { now: () => 0, sleep: async () => undefined }),
  sleep: async () => undefined,
  getKey: async () => 'key-1',
})

describe('searchContacts', () => {
  it('asks only for customers, by name, and reads the page content', async () => {
    const transport = vi.fn().mockResolvedValue(
      response({
        content: [
          { id: 'c1', company: { name: 'Acme GmbH' }, roles: { customer: { number: 10001 } } },
        ],
      }),
    )
    const found = await searchContacts('Acme', deps(transport))
    const url = new URL(transport.mock.calls[0][0])
    expect(url.host).toBe('api.lexware.io')
    expect(url.pathname).toBe('/v1/contacts')
    expect(url.searchParams.get('customer')).toBe('true')
    expect(url.searchParams.get('name')).toBe('Acme')
    expect(found).toEqual([{ id: 'c1', label: 'Acme GmbH', customerNumber: '10001' }])
  })

  it('labels a private person from their name', async () => {
    const transport = vi
      .fn()
      .mockResolvedValue(
        response({ content: [{ id: 'c2', person: { firstName: 'Ada', lastName: 'Lovelace' } }] }),
      )
    const found = await searchContacts('Lovelace', deps(transport))
    expect(found[0]).toEqual({ id: 'c2', label: 'Ada Lovelace', customerNumber: null })
  })

  it('does not call the API for a term the API would reject', async () => {
    const transport = vi.fn()
    expect(await searchContacts('ac', deps(transport))).toEqual([])
    expect(await searchContacts('   ', deps(transport))).toEqual([])
    expect(transport).not.toHaveBeenCalled()
  })

  it('trims the term before measuring and sending it', async () => {
    const transport = vi.fn().mockResolvedValue(response({ content: [] }))
    await searchContacts('  Acme  ', deps(transport))
    expect(new URL(transport.mock.calls[0][0]).searchParams.get('name')).toBe('Acme')
  })

  it('rejects a response that is not a contact page', async () => {
    const transport = vi.fn().mockResolvedValue(response({ nope: true }))
    await expect(searchContacts('Acme', deps(transport))).rejects.toThrow()
  })
})
