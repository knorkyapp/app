// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { TokenCheck } from '@/integrations/issues/types'

let desktop = false
vi.mock('@/storage', () => ({ isTauri: () => desktop }))
const getSecret = vi.fn<(account: string) => Promise<string | null>>()
vi.mock('@/integrations/secrets', () => ({
  getSecret: (a: string) => getSecret(a),
  setSecret: vi.fn(),
  deleteSecret: vi.fn(),
}))

const { __forgetAiKeys, aiKeyVault, memoryVault, readAiKey } = await import('./aiKeys')

const accepts = async (): Promise<TokenCheck> => ({ ok: true })
const refuses = async (): Promise<TokenCheck> => ({ ok: false, reason: 'rejected' })

describe('the AI chat keys', () => {
  beforeEach(() => {
    desktop = false
    getSecret.mockReset()
    __forgetAiKeys()
  })

  it('keeps an accepted key in memory, per service, until removed', async () => {
    const vault = memoryVault('anthropic', accepts)
    expect(await vault.has()).toBe(false)
    expect(await vault.save('sk-a')).toEqual({ ok: true })
    expect(await vault.has()).toBe(true)
    expect(await readAiKey('anthropic')).toBe('sk-a')
    expect(await readAiKey('openai')).toBeNull()
    await vault.remove()
    expect(await readAiKey('anthropic')).toBeNull()
  })

  it('keeps no key the service refused', async () => {
    const vault = memoryVault('openai', refuses)
    expect(await vault.save('bad')).toEqual({ ok: false, reason: 'rejected' })
    expect(await vault.has()).toBe(false)
    expect(await vault.test()).toBeNull()
  })

  it('reads the keychain on the desktop, never the memory', async () => {
    await memoryVault('anthropic', accepts).save('sk-memory')
    desktop = true
    getSecret.mockResolvedValue('sk-keychain')
    expect(await readAiKey('anthropic')).toBe('sk-keychain')
    expect(getSecret).toHaveBeenCalledWith('ai-chat-anthropic')
    getSecret.mockResolvedValue(null)
    expect(await aiKeyVault('anthropic', accepts).has()).toBe(false)
  })
})
