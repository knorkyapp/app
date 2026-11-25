// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'

vi.mock('@/integrations/accountApi', () => ({ accountApi: async () => null }))

const { AiServerRefusal } = await import('./aiFetch')
const { chatErrorKey } = await import('./chatError')
const { checkAiKey } = await import('./checkKey')

describe('our server refusing an AI request', () => {
  it('is worded as our refusal, not as the service refusing the key', () => {
    expect(chatErrorKey(new AiServerRefusal(403, 'not on the plan'))).toBe('aiChat.errors.plan')
    expect(chatErrorKey(new AiServerRefusal(404, 'no key stored'))).toBe('aiChat.errors.noKey')
    expect(chatErrorKey(new AiServerRefusal(429, 'too many'))).toBe('aiChat.errors.busy')
    expect(chatErrorKey(new AiServerRefusal(401, 'signed out'))).toBe('aiChat.errors.signedOut')
  })

  it('says nothing about the key in its check', async () => {
    const refusing = () => Promise.reject(new AiServerRefusal(403, 'not on the plan'))
    expect(await checkAiKey('openai', refusing)).toEqual({ ok: false, reason: 'unexpected' })
  })
})
