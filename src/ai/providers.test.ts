// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { APICallError } from 'ai'
import { chatErrorKey } from './chatError'
import { checkAiKey } from './checkKey'
import { AI_PROVIDER_IDS, AI_PROVIDERS, isAiProviderId, keyHeaders } from './providers'
import { systemPrompt } from './systemPrompt'

const answering = (status: number) =>
  vi.fn(async () => new Response('{}', { status })) as unknown as typeof fetch

describe('providers', () => {
  it('keeps each key under its own keychain account', () => {
    const accounts = AI_PROVIDER_IDS.map((id) => AI_PROVIDERS[id].keyAccount)
    expect(new Set(accounts).size).toBe(AI_PROVIDER_IDS.length)
  })

  it('puts the key in the header each service reads', () => {
    expect(keyHeaders('anthropic', 'k')).toMatchObject({ 'x-api-key': 'k' })
    expect(keyHeaders('openai', 'k')).toEqual({ Authorization: 'Bearer k' })
    expect(keyHeaders('google', 'k')).toEqual({ 'x-goog-api-key': 'k' })
  })

  it('knows only its own ids', () => {
    expect(isAiProviderId('openai')).toBe(true)
    expect(isAiProviderId('mistral')).toBe(false)
    expect(isAiProviderId(undefined)).toBe(false)
  })
})

describe('checkAiKey', () => {
  it('asks the service with the trimmed key', async () => {
    const fetch = answering(200)
    expect(await checkAiKey('openai', ' sk-1 ', fetch)).toEqual({ ok: true })
    expect(fetch).toHaveBeenCalledWith(AI_PROVIDERS.openai.checkUrl, {
      method: 'GET',
      headers: { Authorization: 'Bearer sk-1' },
    })
  })

  it('blames the key only for a refusal', async () => {
    expect(await checkAiKey('anthropic', 'k', answering(401))).toEqual({
      ok: false,
      reason: 'rejected',
    })
    expect(await checkAiKey('anthropic', 'k', answering(500))).toEqual({
      ok: false,
      reason: 'unexpected',
    })
  })
})

describe('chatErrorKey', () => {
  const apiError = (statusCode: number) =>
    new APICallError({ message: 'x', url: 'u', requestBodyValues: {}, statusCode })

  it('names what went wrong by the service answer', () => {
    expect(chatErrorKey(apiError(401))).toBe('aiChat.errors.key')
    expect(chatErrorKey(apiError(404))).toBe('aiChat.errors.model')
    expect(chatErrorKey(apiError(429))).toBe('aiChat.errors.rateLimit')
    expect(chatErrorKey(apiError(503))).toBe('aiChat.errors.service')
    expect(chatErrorKey(new TypeError('fetch failed'))).toBe('aiChat.errors.network')
    expect(chatErrorKey(new Error('?'))).toBe('aiChat.errors.unknown')
  })

  it('says nothing when the user stopped the answer', () => {
    expect(chatErrorKey(new DOMException('stopped', 'AbortError'))).toBeNull()
  })
})

describe('systemPrompt', () => {
  it('gives the catalog schema, the day and the language', () => {
    const prompt = systemPrompt('2026-11-22', 'de')
    expect(prompt).toContain('Today is 2026-11-22')
    expect(prompt).toContain('in German')
    expect(prompt).toContain('"GoalCard"')
    expect(prompt).toContain('draft 2020-12')
  })
})
