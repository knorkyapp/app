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
// Our server, as the account's key store answers it.
let connected = false
const send = vi.fn(async (_path: string, init: RequestInit) => {
  if (init.method === 'GET') return JSON.stringify({ available: true, connected })
  if (init.method === 'PUT') return JSON.stringify({ name: '' })
  return ''
})
vi.mock('@/integrations/accountApi', () => ({ accountApi: async () => ({ send }) }))

const { aiKeyVault, findAiKey } = await import('./aiKeys')

const accepts = async (): Promise<TokenCheck> => ({ ok: true })

describe('the AI chat keys', () => {
  beforeEach(() => {
    desktop = false
    connected = false
    getSecret.mockReset()
    send.mockClear()
  })

  it('in the browser, keeps a key in the account, like the other integrations', async () => {
    const vault = aiKeyVault('anthropic', accepts)
    expect(vault.offersChoice).toBeUndefined()
    expect(await vault.save('sk-a')).toEqual({ ok: true, name: '' })
    const put = send.mock.calls.find(([, init]) => init.method === 'PUT')!
    expect(put[0]).toBe('/integrations/anthropic/key')
    expect(JSON.parse(put[1].body as string)).toEqual({ key: 'sk-a' })
    expect(getSecret).not.toHaveBeenCalled()
  })

  it('on the desktop, offers this device or the account', async () => {
    desktop = true
    const vault = aiKeyVault('openai', accepts)
    expect(await vault.offersChoice?.()).toBe(true)
    getSecret.mockResolvedValue(null)
    connected = true
    expect(await vault.place?.()).toBe('account')
  })

  it('finds the key on this device first, then in the account', async () => {
    desktop = true
    getSecret.mockResolvedValue('sk-device')
    expect(await findAiKey('anthropic')).toEqual({ kind: 'device', key: 'sk-device' })
    expect(getSecret).toHaveBeenCalledWith('ai-chat-anthropic')

    getSecret.mockResolvedValue(null)
    connected = true
    expect(await findAiKey('anthropic')).toEqual({ kind: 'account' })
    connected = false
    expect(await findAiKey('anthropic')).toBeNull()
  })

  it('in the browser, finds only the account key and never asks a keychain', async () => {
    expect(await findAiKey('google')).toBeNull()
    connected = true
    expect(await findAiKey('google')).toEqual({ kind: 'account' })
    expect(send.mock.calls[0][0]).toBe('/integrations/google')
    expect(getSecret).not.toHaveBeenCalled()
  })
})
