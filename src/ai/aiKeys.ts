// Where the chat's keys are kept. On the desktop: the OS keychain, under the
// service's `keyAccount`. In the browser there is no safe place to keep one
// yet (issue #136), so a key lives in this page's memory only: it is never
// written anywhere, and a reload or a closed tab forgets it.
import { getSecret } from '@/integrations/secrets'
import { keychainVault, type TokenVault } from '@/integrations/tokenVault'
import type { TokenCheck } from '@/integrations/issues/types'
import { isTauri } from '@/storage'
import { AI_PROVIDERS, type AiProviderId } from './providers'

const inMemory = new Map<AiProviderId, string>()

/** The key in this page's memory, for the settings field. */
export function memoryVault(
  provider: AiProviderId,
  verify: (key: string) => Promise<TokenCheck>,
): TokenVault {
  return {
    has: async () => inMemory.has(provider),
    async save(key) {
      const check = await verify(key)
      if (check.ok) inMemory.set(provider, key)
      return check
    },
    async test() {
      const key = inMemory.get(provider)
      return key === undefined ? null : verify(key)
    },
    remove: async () => {
      inMemory.delete(provider)
    },
  }
}

/** The settings field's vault: the keychain on the desktop, memory in the browser. */
export function aiKeyVault(
  provider: AiProviderId,
  verify: (key: string) => Promise<TokenCheck>,
): TokenVault {
  return isTauri()
    ? keychainVault(AI_PROVIDERS[provider].keyAccount, verify)
    : memoryVault(provider, verify)
}

/** The key a chat turn sends, or null when there is none. */
export async function readAiKey(provider: AiProviderId): Promise<string | null> {
  if (isTauri()) return getSecret(AI_PROVIDERS[provider].keyAccount)
  return inMemory.get(provider) ?? null
}

/** Tests only: forget every key held in memory. */
export function __forgetAiKeys(): void {
  inMemory.clear()
}
