// @vitest-environment node
import { describe, it, expect, vi } from 'vitest'
import { accountVault, eitherVault, type TokenVault } from './tokenVault'

function memoryVault(stored: string | null = null): TokenVault & { stored: string | null } {
  const vault = {
    stored,
    has: async () => vault.stored !== null,
    save: vi.fn(async (token: string) => {
      vault.stored = token
      return { ok: true, name: 'Ada' }
    }),
    test: async () => (vault.stored === null ? null : { ok: true, name: vault.stored }),
    remove: vi.fn(async () => {
      vault.stored = null
    }),
  }
  return vault
}

describe('eitherVault', () => {
  it('saves where the user picked, this device when nothing was asked', async () => {
    const device = memoryVault()
    const account = memoryVault()
    const vault = eitherVault(device, account, async () => true)

    await vault.save('one', 'account')
    expect(account.stored).toBe('one')
    expect(device.stored).toBeNull()

    await vault.save('two')
    expect(device.stored).toBe('two')
  })

  it("says where the token is, this device's first", async () => {
    const device = memoryVault()
    const account = memoryVault('in-account')
    const vault = eitherVault(device, account, async () => true)

    expect(await vault.place?.()).toBe('account')
    device.stored = 'here'
    expect(await vault.place?.()).toBe('device')
    expect(await vault.test()).toEqual({ ok: true, name: 'here' })
  })

  it('removes the token that is used here, and no other', async () => {
    const device = memoryVault('here')
    const account = memoryVault('in-account')
    const vault = eitherVault(device, account, async () => true)

    await vault.remove()

    expect(device.remove).toHaveBeenCalled()
    expect(account.remove).not.toHaveBeenCalled()
    expect(await vault.place?.()).toBe('account')
  })

  it('is empty when neither place holds a token', async () => {
    const vault = eitherVault(memoryVault(), memoryVault(), async () => false)
    expect(await vault.has()).toBe(false)
    expect(await vault.test()).toBeNull()
    expect(await vault.offersChoice?.()).toBe(false)
  })
})

describe('accountVault', () => {
  it('tests the stored token through the server, as a check', async () => {
    const keys = {
      hasKey: async () => true,
      available: async () => true,
      saveKey: vi.fn(),
      deleteKey: vi.fn(),
    }
    const vault = accountVault(keys, async () => {
      throw new Error('GitHub could not be reached')
    })

    expect(await vault.test()).toEqual({ ok: false, message: 'GitHub could not be reached' })
  })
})
