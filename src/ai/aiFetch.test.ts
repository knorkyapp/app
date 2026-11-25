// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '@/sync/apiClient'

const send = vi.fn<(path: string, init: RequestInit, timeoutMs?: number) => Promise<string>>()
let signedIn = true
vi.mock('@/integrations/accountApi', () => ({
  accountApi: async () => (signedIn ? { send } : null),
}))

const { aiFetch, AiServerRefusal, AI_REQUEST_TIMEOUT_MS } = await import('./aiFetch')

const sent = () => JSON.parse(send.mock.calls[0][1].body as string) as Record<string, unknown>

describe('aiFetch', () => {
  beforeEach(() => {
    send.mockReset()
    signedIn = true
  })

  it('sends the request to our server, with the key, never to the service', async () => {
    send.mockResolvedValue(
      JSON.stringify({ status: 200, headers: { 'retry-after': '3' }, body: { id: 'msg' } }),
    )
    const response = await aiFetch('anthropic', ' sk-1 ')('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'x-api-key': 'sent-by-the-server' },
      body: JSON.stringify({ model: 'claude-x' }),
    })
    expect(send).toHaveBeenCalledTimes(1)
    const [path, init, timeout] = send.mock.calls[0]
    expect(path).toBe('/integrations/ai/anthropic')
    expect(init.method).toBe('POST')
    expect(timeout).toBe(AI_REQUEST_TIMEOUT_MS)
    expect(sent()).toEqual({
      key: 'sk-1',
      method: 'POST',
      path: '/v1/messages',
      body: { model: 'claude-x' },
    })
    // the SDK sees the service's own answer
    expect(response.status).toBe(200)
    expect(response.headers.get('retry-after')).toBe('3')
    expect(await response.json()).toEqual({ id: 'msg' })
  })

  it('sends no key when the account keeps it: the server takes that one', async () => {
    send.mockResolvedValue(JSON.stringify({ status: 200, body: {} }))
    await aiFetch('anthropic', null)('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      body: '{}',
    })
    expect(sent()).not.toHaveProperty('key')
  })

  it('keeps the query of the key check, and sends no body for it', async () => {
    send.mockResolvedValue(JSON.stringify({ status: 401, body: { error: 'invalid' } }))
    const response = await aiFetch('google', 'k')(
      'https://generativelanguage.googleapis.com/v1beta/models?pageSize=1',
      { method: 'GET' },
    )
    expect(sent()).toMatchObject({ method: 'GET', path: '/v1beta/models?pageSize=1' })
    expect(sent().body).toBeUndefined()
    expect(response.status).toBe(401)
  })

  it('refuses any address but the service the fetch is for', async () => {
    await expect(
      aiFetch('anthropic', 'k')('https://api.openai.com/v1/responses', { method: 'POST' }),
    ).rejects.toThrow(/not the anthropic address/)
    expect(send).not.toHaveBeenCalled()
  })

  it('passes our server refusal on as ours, not as the service answer', async () => {
    send.mockRejectedValue(new ApiError('retryable', 'too many AI requests at once', 429))
    const call = aiFetch('openai', 'k')('https://api.openai.com/v1/responses', {
      method: 'POST',
      body: '{}',
    })
    await expect(call).rejects.toBeInstanceOf(AiServerRefusal)
    await expect(call).rejects.toMatchObject({ status: 429 })
  })

  it('reaches nothing while signed out', async () => {
    signedIn = false
    const call = aiFetch('openai', 'k')('https://api.openai.com/v1/models', { method: 'GET' })
    await expect(call).rejects.toMatchObject({ status: 401 })
    expect(send).not.toHaveBeenCalled()
  })
})
